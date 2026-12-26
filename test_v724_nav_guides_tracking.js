const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(require, mod, mod.exports);
  return mod.exports;
}

// 1. Knowledge base: admin rules A-01 / A-02 & strict audience isolation
const guide = loadTsModule('src/constants/partnerHelpGuide.ts');
const adminRules = guide.getHelpGuideRulesByAudience('admin');
assert.ok(adminRules.some((r) => r.id === 'A-01'), 'Expected A-01 admin financial rule');
assert.ok(adminRules.some((r) => r.id === 'A-02'), 'Expected A-02 admin claim/ledger rule');

const cashQueries = ['รับงานเงินสด', 'เติมเงิน', 'เติมเงินล่วงหน้า', 'ไม่มีเครดิตฉุกเฉิน'];
for (const q of cashQueries) {
  const adminHits = guide.searchHelpGuide(q, 'admin');
  assert.ok(adminHits.length > 0 && adminHits[0].rule.id === 'A-01', `Expected A-01 top hit for admin query "${q}"`);
  const allHits = guide.searchHelpGuide(q, 'all');
  assert.ok(
    allHits.some((h) => h.rule.id === 'A-01' || h.rule.id === 'R-07'),
    `Expected A-01 or R-07 for all query "${q}"`
  );
}

const merchantHits = guide.searchHelpGuide('เงินสด', 'merchant');
assert.ok(
  merchantHits.every((h) => h.rule.id !== 'A-01' && h.rule.id !== 'A-02'),
  'Admin rules must NOT leak into merchant search'
);
const riderHits = guide.searchHelpGuide('รับงานเงินสด', 'rider');
assert.ok(
  riderHits.every((h) => h.rule.id !== 'A-01' && h.rule.id !== 'A-02'),
  'Admin rules must NOT leak into rider search'
);
assert.ok(riderHits.some((h) => h.rule.id === 'R-07'), 'Rider search must surface R-07');
console.log('PASS [1/6]: partnerHelpGuide A-01/A-02 + audience isolation');

// 2. InAppNavigationMap: no leaflet-rotate, strict dead-center camera, resize + fullscreen + maxZoom cap
const navSrc = read('src/components/InAppNavigationMap.tsx');
assert.ok(!navSrc.includes('leaflet-rotate'), 'leaflet-rotate must be removed to prevent blank Android WebView map');
assert.ok(navSrc.includes('center: [riderLat, riderLng]'), 'Map must initialize centered on rider');
assert.ok(!navSrc.includes('aheadM'), 'Look-ahead offset must be removed so rider stays dead center');
assert.ok(navSrc.includes("msg.type === 'RESIZE_MAP'"), 'Map must handle RESIZE_MAP');
assert.ok(navSrc.includes('invalidateSize'), 'Map must call invalidateSize');
assert.ok(navSrc.includes('onFullscreenChange'), 'Map must expose onFullscreenChange callback');
assert.ok(navSrc.includes('maxZoom: 17'), 'fitBounds must cap maxZoom to 17');
console.log('PASS [2/6]: InAppNavigationMap blank-map fix, centered camera & fullscreen');

// 3. RealTimeRiderMap: Round 2 Google callout, yellow polyline, Thai tiles, live reroute, both pins, controls
const trackSrc = read('src/components/RealTimeRiderMap.tsx');
assert.ok(trackSrc.includes('&hl=th'), 'Customer map must request Thai Google Maps tiles');
assert.ok(trackSrc.includes('gmap-route-callout'), 'Customer map must include Round 2 Google route callout');
assert.ok(trackSrc.includes('เส้นทางสั้นที่สุด'), 'Customer callout must include shortest route text');
assert.ok(trackSrc.includes('#10B981') && trackSrc.includes('#059669'), 'Customer route must keep Grab-style emerald palette (updated v7.58)');
assert.ok(trackSrc.includes('drawShortestRoad(true)'), 'Live UPDATE_RIDER_POS must trigger route redraw');
assert.ok(trackSrc.includes('RECENTER_RIDER') && trackSrc.includes('FIT_ALL'), 'Customer map must support recenter and fit-all');
assert.ok(trackSrc.includes('isExpanded'), 'Customer map must support expand toggle');
console.log('PASS [3/6]: RealTimeRiderMap Round 2 spec & live route redraw');

// 4. Rider Guide screen & prominent entry points across all 4 rider screens
const guideScreenSrc = read('app/(rider)/guide.tsx');
assert.ok(guideScreenSrc.includes("searchHelpGuide(query, 'rider'"), 'Rider guide must search rider rules');
assert.ok(guideScreenSrc.includes('CompactSelectDropdown'), 'Rider guide must use CompactSelectDropdown');

const riderLayoutSrc = read('app/(rider)/_layout.tsx');
assert.ok(riderLayoutSrc.includes('name="guide"'), 'guide route must be registered in rider layout');

const riderIndexSrc = read('app/(rider)/index.tsx');
assert.ok(riderIndexSrc.includes('/(rider)/guide'), 'Rider home must link to /(rider)/guide');

const riderWalletSrc = read('app/(rider)/wallet.tsx');
assert.ok(riderWalletSrc.includes('/(rider)/guide'), 'Rider wallet must link to /(rider)/guide');

const riderProfileSrc = read('app/(rider)/profile.tsx');
assert.ok(riderProfileSrc.includes('/(rider)/guide'), 'Rider profile must link to /(rider)/guide');

const activeJobSrc = read('app/(rider)/active-job.tsx');
assert.ok(activeJobSrc.includes('คู่มือ</Text>'), 'Active job header must have labeled คู่มือ button');
assert.ok(activeJobSrc.includes('fn_get_orders_participant_meta'), 'Active job must enrich shop meta via RPC');
assert.ok(activeJobSrc.includes('launchGoogleMapsGpsNavigation'), 'Active job must launch Google Maps directly (v7.32)');
assert.ok(activeJobSrc.includes('<WhiteHomeIcon size={18} color="#0F172A"'), 'Home icon must be dark #0F172A on light bg');
assert.ok(activeJobSrc.includes('<WhiteRefreshIcon size={18} color="#0F172A"'), 'Refresh icon must be dark #0F172A on light bg');
console.log('PASS [4/6]: Rider guide screen, layout & all 4 rider entry points');

// 5. Admin policy-guide & ledger cash-job financial rules (Rule #53 dropdown compliance)
const adminGuideSrc = read('app/(admin)/policy-guide.tsx');
assert.ok(adminGuideSrc.includes('CompactSelectDropdown<AudienceFilter>'), 'Admin policy-guide must use dropdown for 5 audiences');
assert.ok(adminGuideSrc.includes('cashPolicyBanner'), 'Admin policy-guide must display pinned cash-job financial summary');
assert.ok(adminGuideSrc.includes("admin: {"), 'AUDIENCE_META must define admin badge');

const adminLedgerSrc = read('app/(admin)/ledger.tsx');
assert.ok(adminLedgerSrc.includes('กฎการเงินรับงานเงินสดสำหรับแอดมิน'), 'Admin ledger must include cash-job financial rule summary');
assert.ok(adminLedgerSrc.includes('/(admin)/policy-guide?audience=admin'), 'Admin ledger must link to admin policy-guide');
console.log('PASS [5/6]: Admin policy-guide dropdown & ledger cash-job financial rules');

// 6. Customer order.tsx padding & props
const orderSrc = read('app/order.tsx');
assert.ok(orderSrc.includes('sheetBottomPad + 64'), 'order.tsx must add +64 bottom padding for Samsung taskbar');
assert.ok(orderSrc.includes('shopLat={o.pickup_lat}'), 'order.tsx must pass shopLat into RealTimeRiderMap');
assert.ok(orderSrc.includes('shopLng={o.pickup_lng}'), 'order.tsx must pass shopLng into RealTimeRiderMap');
console.log('PASS [6/6]: order.tsx taskbar clearance & tracking props');

console.log('V724_ASSERTIONS_PASSED (6/6)');
