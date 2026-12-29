const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = __dirname;
let passed = 0;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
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

function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}/7]: ${name}`);
}

const guide = loadTsModule('src/constants/appVisualUserGuide.ts');
const svgSrc = read('src/components/VisualGuideIllustrationSvg.tsx');
const viewSrc = read('src/components/VisualUserGuideView.tsx');
const btnSrc = read('src/components/ScreenGuideHelpButton.tsx');
const routeSrc = read('app/user-guide.tsx');
const rootLayoutSrc = read('app/_layout.tsx');
const riderGuideSrc = read('app/(rider)/guide.tsx');
const riderActiveJobSrc = read('app/(rider)/active-job.tsx');
const pkg = JSON.parse(read('package.json'));

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

check('Dataset completeness: 28 screen guides (12 customer, 9 rider, 7 merchant) + Rule #53 categories + search', () => {
  const all = guide.VISUAL_GUIDE_TOPICS;
  assert.strictEqual(all.length, 28, `Expected 28 topics, got ${all.length}`);

  const cust = guide.getVisualGuideTopicsByApp('customer');
  const rider = guide.getVisualGuideTopicsByApp('rider');
  const merch = guide.getVisualGuideTopicsByApp('merchant');
  assert.strictEqual(cust.length, 12, `Expected 12 customer topics, got ${cust.length}`);
  assert.strictEqual(rider.length, 9, `Expected 9 rider topics, got ${rider.length}`);
  assert.strictEqual(merch.length, 7, `Expected 7 merchant topics, got ${merch.length}`);

  const seenIds = new Set();
  for (const t of all) {
    assert.ok(!seenIds.has(t.id), `Duplicate topic id: ${t.id}`);
    seenIds.add(t.id);
    assert.ok(t.screenNameTh && t.screenNameEn, `Missing titles on ${t.id}`);
    assert.ok(t.summaryTh && t.summaryEn, `Missing summaries on ${t.id}`);
    assert.strictEqual(t.callouts.length, 4, `Topic ${t.id} must have exactly 4 callouts`);
    t.callouts.forEach((c, idx) => {
      assert.strictEqual(c.step, idx + 1, `Invalid callout step order on ${t.id}`);
      assert.ok(['①', '②', '③', '④'].includes(c.badge), `Invalid badge on ${t.id}`);
      assert.ok(c.titleTh && c.detailTh && c.titleEn && c.detailEn, `Incomplete callout on ${t.id}`);
    });
    assert.ok(Array.isArray(t.proTipsTh) && t.proTipsTh.length >= 1, `Missing proTipsTh on ${t.id}`);
    assert.ok(Array.isArray(t.keywords) && t.keywords.length >= 3, `Missing keywords on ${t.id}`);
  }

  for (const app of ['customer', 'rider', 'merchant']) {
    const cats = guide.getVisualGuideCategoriesByApp(app, 'th');
    assert.ok(cats.length >= 5, `Expected >= 5 category options for ${app}, got ${cats.length}`);
    assert.strictEqual(cats[0].value, 'all', `First category option for ${app} must be 'all'`);
  }

  assert.ok(guide.searchVisualGuideTopics('customer', 'พ่วง 5 ร้าน').some((t) => t.id === 'customer_cart_multishop'));
  assert.ok(guide.searchVisualGuideTopics('rider', 'กฎข้อ 26').some((t) => t.id === 'rider_unreachable_rule26'));
  assert.ok(guide.searchVisualGuideTopics('merchant', 'PIN').some((t) => t.id === 'merchant_staff_rbac'));
  assert.ok(guide.searchVisualGuideTopics('customer', 'ของสด', 'home_shop').some((t) => t.id === 'customer_home'));
});

check('Business rules accuracy (v7.80) & Stay-Dead Guard (zero Mart / Dumri HQ)', () => {
  const combinedGuideText = JSON.stringify(guide.VISUAL_GUIDE_TOPICS);
  for (const required of [
    '15',
    '5 ร้าน',
    '5 กม.',
    '500',
    '1,000,000',
    '3%',
    '7%',
    '10%',
    '2฿',
    '3 สาย',
    '10 นาที',
    '-DIFF',
    'PIN 4 หลัก',
    'Smart Wave',
    'Prepaid',
  ]) {
    assert.ok(combinedGuideText.includes(required), `Missing required business rule term: ${required}`);
  }

  const bannedTerms = ['ฝากซื้อ', 'MART_SERVICE_ENABLED', 'martPlacesHelper', '/mart', 'Dumri HQ', 'hq_'];
  const allNewSources = [
    read('src/constants/appVisualUserGuide.ts'),
    svgSrc,
    viewSrc,
    btnSrc,
    routeSrc,
  ].join('\n');

  for (const banned of bannedTerms) {
    assert.ok(!allNewSources.includes(banned), `Banned retired term found in v7.81 files: ${banned}`);
  }
});

check('Vector SVG illustrator covers all 28 unique topic IDs with zero <Modal> tags', () => {
  assert.ok(svgSrc.includes("from 'react-native-svg'"), 'Must use react-native-svg');
  assert.ok(!svgSrc.includes('<Modal'), 'VisualGuideIllustrationSvg must NOT render any <Modal>');
  assert.ok(svgSrc.includes('onSelectStep'), 'VisualGuideIllustrationSvg must support interactive pin selection');

  for (const t of guide.VISUAL_GUIDE_TOPICS) {
    assert.ok(
      svgSrc.includes(`case '${t.id}':`),
      `VisualGuideIllustrationSvg missing SVG composition for ${t.id}`
    );
    assert.ok(
      svgSrc.includes(`${t.id}: [`),
      `VisualGuideIllustrationSvg missing PIN_POSITIONS for ${t.id}`
    );
  }
});

check('Strict Admin exclusion across types, button, route, and app/(admin)/*', () => {
  const guideSrc = read('src/constants/appVisualUserGuide.ts');
  assert.ok(
    guideSrc.includes("export type VisualGuideAppId = 'customer' | 'rider' | 'merchant';"),
    'VisualGuideAppId must strictly exclude admin'
  );
  assert.ok(
    btnSrc.includes("APP_VARIANT === 'admin' || profile?.role === 'admin'") && btnSrc.includes('return null;'),
    'ScreenGuideHelpButton must return null for admin variant/role'
  );
  assert.ok(
    routeSrc.includes("APP_VARIANT === 'admin' || profile?.role === 'admin'") && routeSrc.includes('<Redirect href="/(admin)" />'),
    'app/user-guide.tsx must redirect admin users away'
  );

  const adminFiles = [
    ...walkFiles(path.join(ROOT, 'app', '(admin)')),
    ...walkFiles(path.join(ROOT, 'app', 'admin')),
  ];
  for (const file of adminFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const forbidden of ['ScreenGuideHelpButton', 'VisualUserGuideView', 'appVisualUserGuide', '/user-guide']) {
      assert.ok(
        !content.includes(forbidden),
        `Admin file ${path.relative(ROOT, file)} must NOT reference ${forbidden}`
      );
    }
  }
});

check('Rule #53 dropdown compliance, SafeAreaView source, route registration, and exact Modal counts', () => {
  assert.strictEqual(
    (viewSrc.match(/<CompactSelectDropdown\b/g) || []).length,
    2,
    'VisualUserGuideView must use 2 CompactSelectDropdown controls (Category + Topic)'
  );
  assert.ok(!/<Modal\b/.test(viewSrc), 'VisualUserGuideView must NOT add raw <Modal> tags');
  assert.ok(!/<Modal\b/.test(btnSrc), 'ScreenGuideHelpButton must NOT add raw <Modal> tags');
  assert.ok(!/<Modal\b/.test(routeSrc), 'app/user-guide.tsx must NOT add raw <Modal> tags');
  assert.ok(
    routeSrc.includes("from 'react-native-safe-area-context'"),
    'app/user-guide.tsx must import SafeAreaView from react-native-safe-area-context'
  );
  assert.ok(
    rootLayoutSrc.includes('name="user-guide"'),
    'app/_layout.tsx must register user-guide stack screen'
  );

  assert.strictEqual((read('app/shop.tsx').match(/<Modal\b/g) || []).length, 2, 'app/shop.tsx modal count must stay 2');
  assert.strictEqual((read('app/checkout.tsx').match(/<Modal\b/g) || []).length, 1, 'app/checkout.tsx modal count must stay 1');
  assert.strictEqual((read('app/cart.tsx').match(/<Modal\b/g) || []).length, 0, 'app/cart.tsx modal count must stay 0');
});

check('Hub & contextual ? คู่มือ wiring across all 3 apps + test_v724 invariants preserved', () => {
  const wiredFiles = [
    ['app/(customer)/index.tsx', 'ScreenGuideHelpButton'],
    ['app/(customer)/index.tsx', '/user-guide?app=customer'],
    ['app/(customer)/profile.tsx', '/user-guide?app=customer'],
    ['app/(customer)/support.tsx', '/user-guide?app=customer'],
    ['app/shop.tsx', 'customer_shop'],
    ['app/cart.tsx', 'customer_cart_multishop'],
    ['app/checkout.tsx', 'customer_checkout'],
    ['app/order.tsx', 'customer_order_tracking'],
    ['app/ride.tsx', 'customer_ride_parcel'],
    ['app/laundry.tsx', 'customer_laundry'],
    ['app/laundry-order.tsx', 'customer_laundry'],
    ['app/(rider)/index.tsx', 'rider_job_board'],
    ['app/(rider)/wallet.tsx', 'rider_wallets'],
    ['app/(rider)/active-job.tsx', 'rider_dropoff_chat'],
    ['app/(rider)/profile.tsx', 'rider_profile_kyc'],
    ['app/(merchant)/index.tsx', 'merchant_hub'],
    ['app/(merchant)/index.tsx', '/user-guide?app=merchant'],
    ['app/(merchant)/orders.tsx', 'merchant_orders'],
    ['app/(merchant)/menu.tsx', 'merchant_menu_stock'],
    ['app/(merchant)/laundry.tsx', 'merchant_laundry'],
    ['app/(merchant)/reports.tsx', 'merchant_wallet_insights'],
    ['app/(merchant)/profile.tsx', 'merchant_profile_pos'],
    ['app/(merchant)/profile.tsx', '/user-guide?app=merchant'],
    ['app/(merchant)/settings.tsx', '/user-guide?app=merchant'],
    ['app/(merchant)/staff.tsx', 'merchant_staff_rbac'],
  ];
  for (const [file, token] of wiredFiles) {
    assert.ok(read(file).includes(token), `Expected ${file} to include ${token}`);
  }

  // test_v724 invariants preserved
  assert.ok(riderGuideSrc.includes("searchHelpGuide(query, 'rider'"), 'Rider guide must retain searchHelpGuide');
  assert.ok(riderGuideSrc.includes('CompactSelectDropdown'), 'Rider guide must retain CompactSelectDropdown');
  assert.ok(riderGuideSrc.includes('VisualUserGuideView'), 'Rider guide must embed VisualUserGuideView');
  assert.ok(riderActiveJobSrc.includes('คู่มือ</Text>'), 'active-job.tsx must retain existing คู่มือ button');
});

check('OTA native lock: package.json remains at exact 33 dependencies', () => {
  const depCount = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(depCount, 33, `Expected 33 dependencies, got ${depCount}`);
});

console.log(`\nALL ${passed}/7 v7.81 CHECKS PASSED`);
