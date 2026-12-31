/**
 * v8.04 Regression Test: iPhone & Mobile (~375–430pt iOS Yoga & Thai Typography) Layout Hardening
 *
 * Verifies:
 * [1/6] DumriBrandHeader.tsx stacks logo + title cleanly on width < 430 while keeping #FFFFFF/#0F172A invariants
 * [2/6] SuperAdminZoneFilterBar.tsx & CompactSelectDropdown.tsx prevent right-edge clipping & mid-year truncation
 * [3/6] app/(admin)/ledger.tsx prevents right-edge ฿ clipping & removes hardcoded 2+2=4฿ fee label
 * [4/6] app/(admin)/index.tsx fits 3 Morning KPIs on 1 line, stops bottom-bar overlap, and stacks Watchdog strip
 * [5/6] Investor, Verify, Merchant, Rider & Customer financial/header rows enforce flex: 1 / flexShrink: 1
 * [6/6] package.json maintains exact 33 runtime deps & original yellow app icons stay untouched
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function extractStyleBlock(src, name) {
  const re = new RegExp(`\\b${name}\\s*:\\s*\\{([^{}]*)\\}`);
  const m = src.match(re);
  assert.ok(m, `Style block "${name}" not found`);
  return m[1];
}

// [1/6] DumriBrandHeader.tsx responsive compact stack
const brandHeader = read('src/components/DumriBrandHeader.tsx');
assert.ok(brandHeader.includes('useWindowDimensions'), 'DumriBrandHeader must read window width');
assert.ok(brandHeader.includes('width < 430'), 'DumriBrandHeader must activate compact stack below 430pt');
assert.ok(brandHeader.includes('brandContainerStacked'), 'DumriBrandHeader missing stacked container style');
assert.ok(brandHeader.includes('Math.min(badgeSize, 22)'), 'DumriBrandHeader must scale logo down to <=22px in compact stack');
assert.ok(brandHeader.includes("backgroundColor: '#FFFFFF'"), 'DumriBrandHeader must keep #FFFFFF headerBar background');
assert.ok(/pageTitleLight:\s*\{[^}]*color:\s*'#0F172A'/.test(brandHeader), 'DumriBrandHeader must keep #0F172A pageTitleLight');
console.log('PASS [1/6]: DumriBrandHeader responsive compact stack & navy theme invariants verified');

// [2/6] SuperAdminZoneFilterBar & CompactSelectDropdown
const zoneBar = read('src/components/SuperAdminZoneFilterBar.tsx');
assert.ok(zoneBar.includes('leftInfoBlockCompact'), 'SuperAdminZoneFilterBar must wrap scope label full-width on compact mobile');
assert.ok(zoneBar.includes('rightActionsRowCompact'), 'SuperAdminZoneFilterBar must put dropdown + unlock row on full width');
assert.ok(/unlockBtn:\s*\{[^}]*flexShrink:\s*0/.test(zoneBar), 'SuperAdminZoneFilterBar unlockBtn must not shrink/clip');
assert.ok(/dropdownBtn:\s*\{[^}]*minWidth:\s*0/.test(zoneBar), 'SuperAdminZoneFilterBar dropdownBtn must allow shrinking via minWidth: 0');

const dropdown = read('src/components/CompactSelectDropdown.tsx');
assert.ok(/triggerLeft:\s*\{[^}]*minWidth:\s*0/.test(dropdown), 'CompactSelectDropdown triggerLeft must have minWidth: 0');
assert.ok(
  dropdown.includes('adjustsFontSizeToFit') && dropdown.includes('minimumFontScale={0.84}'),
  'CompactSelectDropdown triggerText must auto-fit Thai year labels cleanly'
);
console.log('PASS [2/6]: SuperAdminZoneFilterBar & CompactSelectDropdown iPhone fit verified');

// [3/6] Admin Ledger right-edge amount clipping & dynamic fee label
const ledger = read('app/(admin)/ledger.tsx');
assert.ok(
  ledger.includes('<DumriHeaderLogo pageTitle="บัญชี & การเงิน" style={{ flex: 1, minWidth: 0 }} />'),
  'ledger.tsx header must constrain DumriHeaderLogo width'
);
assert.ok(
  !ledger.includes('ลูกค้า 2฿ + ร้านค้า 2฿ = 4฿/ออเดอร์') &&
    ledger.includes('• ค่าธรรมเนียมระบบรวม (ลูกค้า + ร้านค้า):'),
  'ledger.tsx must replace hardcoded 2+2=4฿ fee copy with dynamic label'
);
for (const lbl of ['summaryLabel', 'grossLabel', 'yearSelectorTitle', 'payoutGrandTitle', 'payoutModalLbl', 'payoutModalTotalLbl']) {
  const blk = extractStyleBlock(ledger, lbl);
  assert.ok(blk.includes('flex: 1') && blk.includes('flexShrink: 1'), `ledger.tsx ${lbl} must have flex: 1 & flexShrink: 1`);
}
for (const val of ['summaryVal', 'grossVal', 'summaryValTaxRed', 'summaryValNetGreen', 'payoutModalVal', 'payoutModalValBold', 'payoutModalTotalVal']) {
  const blk = extractStyleBlock(ledger, val);
  assert.ok(blk.includes('flexShrink: 0'), `ledger.tsx ${val} must have flexShrink: 0`);
}
console.log('PASS [3/6]: Admin Ledger row flex isolation & dynamic fee label verified');

// [4/6] Admin Home Morning 3 KPIs, bottom status bar & 2-row Watchdog strip
const adminIdx = read('app/(admin)/index.tsx');
assert.ok(
  adminIdx.includes('ยอดเข้าใช้งานวันนี้') &&
    adminIdx.includes('ยอดจบงานวันนี้') &&
    adminIdx.includes('รายได้แพลตฟอร์มวันนี้'),
  'admin/index.tsx must preserve all 3 Morning KPI labels'
);
assert.ok(
  extractStyleBlock(adminIdx, 'hubMorningCol').includes('minWidth: 0'),
  'admin/index.tsx hubMorningCol must have minWidth: 0'
);
assert.ok(
  extractStyleBlock(adminIdx, 'hubHeroBottomText').includes('flexShrink: 1') &&
    extractStyleBlock(adminIdx, 'hubHeroBottomAction').includes('flexShrink: 0'),
  'admin/index.tsx hubHeroBottomBar must prevent overlap between status label and action text'
);
assert.ok(
  extractStyleBlock(adminIdx, 'watchdogStripCard').includes("flexDirection: 'column'"),
  'admin/index.tsx watchdogStripCard must stack title/actions and summary cleanly in 2 rows'
);
assert.ok(
  adminIdx.includes('`เปิด ${openShopsCount} ร้าน\\nออนไลน์ ${onlineRidersCount} ไรเดอร์ ›`'),
  'admin/index.tsx Col 1 hint must use clean 2-line break'
);
console.log('PASS [4/6]: Admin Home 3 KPIs, hero footer & Watchdog 2-row layout verified');

// [5/6] Cross-app sweep: Investor, Verify, Merchant, Rider & Customer
const investor = read('app/(admin)/investor.tsx');
assert.ok(
  investor.includes('ยอดเงินปันผลสุทธิเบื้องต้น\\n(ยังไม่โอนจ่ายทันที • รายวัน / รายเดือน / รายปี)'),
  'investor.tsx heroLabel must break cleanly between lines'
);
assert.ok(extractStyleBlock(investor, 'netBannerLabel').includes('flex: 1'), 'investor.tsx netBannerLabel must have flex: 1');
assert.ok(extractStyleBlock(investor, 'heroMetricItem').includes('minWidth: 0'), 'investor.tsx heroMetricItem must have minWidth: 0');

const verify = read('app/(admin)/verify.tsx');
assert.ok(extractStyleBlock(verify, 'wdAmountLabel').includes('flexShrink: 1'), 'verify.tsx wdAmountLabel must shrink');

const mOrders = read('app/(merchant)/orders.tsx');
assert.ok(
  extractStyleBlock(mOrders, 'summaryLabel').includes('flex: 1') &&
    extractStyleBlock(mOrders, 'summaryValue').includes('flexShrink: 0'),
  'merchant/orders.tsx summary row must isolate label & baht value'
);

const mReports = read('app/(merchant)/reports.tsx');
assert.ok(
  extractStyleBlock(mReports, 'walletHeroAmount').includes('flex: 1') &&
    mReports.includes('minimumFontScale={0.72}'),
  'merchant/reports.tsx walletHeroAmount must scale cleanly next to withdraw button'
);

const rActive = read('app/(rider)/active-job.tsx');
assert.ok(
  extractStyleBlock(rActive, 'riderPaymentCollectTitle').includes('flex: 1') &&
    extractStyleBlock(rActive, 'riderPaymentCollectAmount').includes('flexShrink: 0'),
  'rider/active-job.tsx payment collect row must isolate label & amount'
);

const rWallet = read('app/(rider)/wallet.tsx');
assert.ok(
  extractStyleBlock(rWallet, 'withdrawalAmtText').includes('flexShrink: 0') &&
    extractStyleBlock(rWallet, 'withdrawalAccountText').includes('flex: 1'),
  'rider/wallet.tsx withdrawal card body must not collide'
);

for (const [rel, lbl, val] of [
  ['app/cart.tsx', 'summaryLabel', 'summaryValue'],
  ['app/checkout.tsx', 'summaryLabel', 'summaryVal'],
  ['app/order.tsx', 'priceLabel', 'priceVal'],
]) {
  const s = read(rel);
  assert.ok(
    extractStyleBlock(s, lbl).includes('flex: 1') &&
      extractStyleBlock(s, val).includes('flexShrink: 0'),
    `${rel} ${lbl}/${val} must isolate label & price`
  );
}

const delAcc = read('app/delete-account.tsx');
assert.ok(!delAcc.includes('width: 58'), 'delete-account.tsx must not crush header with 58px spacer');

const hero = read('src/components/UnifiedOrderStatusHero.tsx');
assert.ok(
  extractStyleBlock(hero, 'modePill').includes('flexShrink: 1') &&
    extractStyleBlock(hero, 'timeText').includes('flexShrink: 0'),
  'UnifiedOrderStatusHero topRow must prevent pill/time collision'
);
console.log('PASS [5/6]: Cross-app Investor, Verify, Merchant, Rider & Customer responsive fixes verified');

// [6/6] Package dependency count & original yellow app icon guard
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
assert.strictEqual(depCount, 33, `Expected exact 33 runtime dependencies, got ${depCount}`);
assert.ok(fs.existsSync(path.join(ROOT, 'assets/images/dumri-logo.png')), 'Official Dumri logo asset must remain intact');
console.log('PASS [6/6]: Exact 33 dependencies & official app logo intact');

console.log('\nALL v8.04 IPHONE RESPONSIVE TYPOGRAPHY & LAYOUT CHECKS PASSED (6/6)!');
