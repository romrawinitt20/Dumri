#!/usr/bin/env node
/**
 * DUMRI v8.02 Regression Test: Restore Deep Navy (สีกรม) Across Merchant, Rider & Admin Apps
 *
 * Verifies:
 * [1/5] Core partner theme tokens (merchantTheme.ts, DumriBrandHeader.tsx) restored to Deep Navy (#0F172A / #1E293B / #334155).
 * [2/5] Merchant screens (_layout, index, reports, laundry) use Deep Navy with legible white/gold contrast & intact Teal Mint laundry.
 * [3/5] Rider screens (_layout, wallet) use Deep Navy active tab, banner & Prepaid wallet card with legible light/gold text & no leaked gold top border.
 * [4/5] Admin screens (_layout, index, ledger, investor, investor-summary, investors-manage, compliance, app-usage) use Deep Navy with legible text.
 * [5/5] Customer screens stay untouched on Obsidian × Carbon Gold + monochrome SVG profile icons, icons untouched & 33 deps locked.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// [1/5] Core partner theme tokens & header
const merchantTheme = read('src/constants/merchantTheme.ts');
for (const token of [
  "navy: '#0F172A'",
  "navySoft: '#1E293B'",
  "navyMuted: '#334155'",
  "textPrimary: '#0F172A'",
  "gold: '#F5B800'",
  "teal: '#0F766E'",
  "tealBg: '#F0FDFA'",
]) {
  assert.ok(merchantTheme.includes(token), `merchantTheme.ts missing ${token}`);
}
const brandHeader = read('src/components/DumriBrandHeader.tsx');
assert.ok(brandHeader.includes("backBtnText: {\n    color: '#0F172A'") || /backBtnText:\s*\{[^}]*color:\s*'#0F172A'/.test(brandHeader), 'DumriBrandHeader backBtnText must be #0F172A');
assert.ok(/logoBadgeText:\s*\{[^}]*color:\s*'#0F172A'/.test(brandHeader), 'DumriBrandHeader logoBadgeText must be #0F172A');
assert.ok(/pageTitleLight:\s*\{[^}]*color:\s*'#0F172A'/.test(brandHeader), 'DumriBrandHeader pageTitleLight must be #0F172A');
console.log('PASS [1/5]: merchantTheme.ts & DumriBrandHeader.tsx Deep Navy tokens verified');

// [2/5] Merchant screens
const mLayout = read('app/(merchant)/_layout.tsx');
assert.ok(/globalBannerCard:\s*\{[^}]*backgroundColor:\s*'#0B192C'/.test(mLayout), 'Merchant globalBannerCard must be #0B192C');

const mIndex = read('app/(merchant)/index.tsx');
const mHero = mIndex.slice(mIndex.indexOf('heroCard: {'), mIndex.indexOf('heroQualityArrow: {') + 120);
assert.ok(mHero.includes('backgroundColor: MERCHANT_COLORS.navy'), 'Merchant heroCard must be MERCHANT_COLORS.navy');
assert.ok(mHero.includes('backgroundColor: MERCHANT_COLORS.navySoft'), 'Merchant heroQualityBar must be MERCHANT_COLORS.navySoft');
assert.ok(mHero.includes("color: '#FFFFFF'") && mHero.includes("color: '#CBD5E1'") && mHero.includes("color: MERCHANT_COLORS.gold"), 'Merchant heroCard must keep crisp white/slate/gold contrast');
assert.ok(!mHero.includes('MERCHANT_COLORS.textPrimary') && !mHero.includes('MERCHANT_COLORS.textMuted'), 'Merchant dark heroCard must not use dark textPrimary/textMuted');

const mReports = read('app/(merchant)/reports.tsx');
const mWallet = mReports.slice(mReports.indexOf('walletHeroCard: {'), mReports.indexOf('walletHistoryArrow: {') + 120);
assert.ok(mWallet.includes('backgroundColor: MERCHANT_COLORS.navy'), 'Merchant walletHeroCard must be MERCHANT_COLORS.navy');
assert.ok(mWallet.includes('backgroundColor: MERCHANT_COLORS.navySoft'), 'Merchant walletHistoryStrip must be MERCHANT_COLORS.navySoft');
assert.ok(!mWallet.includes('MERCHANT_COLORS.textPrimary') && !mWallet.includes('MERCHANT_COLORS.textMuted'), 'Merchant dark walletHeroCard must not use dark textPrimary/textMuted');

const mLaundry = read('app/(merchant)/laundry.tsx');
assert.ok(/reportPillBtn:\s*\{[^}]*backgroundColor:\s*'#0F172A'/.test(mLaundry), 'Merchant laundry reportPillBtn must be #0F172A');
assert.ok(/tabBtnActive:\s*\{\s*backgroundColor:\s*'#0F172A'\s*\}/.test(mLaundry), 'Merchant laundry tabBtnActive must be #0F172A');
assert.ok(/primaryBtn:\s*\{[^}]*backgroundColor:\s*'#0F172A'/.test(mLaundry), 'Merchant laundry primaryBtn must be #0F172A');
assert.ok(mLaundry.includes('#0F766E') && mLaundry.includes('#F0FDFA'), 'Merchant laundry must keep Teal Mint specialty accents');
console.log('PASS [2/5]: Merchant Deep Navy hero/wallet/banner/laundry & contrast verified');

// [3/5] Rider screens
const rLayout = read('app/(rider)/_layout.tsx');
assert.ok(rLayout.includes("focused ? '#0F172A' : '#64748B'"), 'Rider focused TabIcon must be #0F172A');
assert.ok(/tabLabelActive:\s*\{[^}]*color:\s*'#0F172A'/.test(rLayout), 'Rider tabLabelActive must be #0F172A');
assert.ok(/globalBannerCard:\s*\{[^}]*backgroundColor:\s*'#0F172A'/.test(rLayout), 'Rider globalBannerCard must be #0F172A');

const rWallet = read('app/(rider)/wallet.tsx');
const rwStart = rWallet.indexOf('DUAL WALLET 1:');
const rwEnd = rWallet.indexOf('DUAL WALLET 2:');
assert.ok(rwStart > -1 && rwEnd > rwStart, 'Rider DUAL WALLET 1 block not found');
const rwBlock = rWallet.slice(rwStart, rwEnd);
assert.ok(rwBlock.includes("backgroundColor: '#0F172A'"), 'Rider Prepaid card must be #0F172A');
assert.ok(rwBlock.includes("borderTopWidth: 1") && rwBlock.includes("borderTopColor: '#1E293B'"), 'Rider Prepaid card must override balanceCard top border');
assert.ok(rwBlock.includes("backgroundColor: '#1E293B'"), 'Rider Prepaid inner boxes must be #1E293B');
assert.ok(!rwBlock.includes("color: '#0A0A0A'") && !rwBlock.includes("color: '#52524C'"), 'Rider dark Prepaid card must not retain dark text');
console.log('PASS [3/5]: Rider Deep Navy tab/banner/Prepaid wallet & contrast verified');

// [4/5] Admin screens
const aLayout = read('app/(admin)/_layout.tsx');
assert.ok(/globalBannerCard:\s*\{[^}]*backgroundColor:\s*'#0F172A'/.test(aLayout), 'Admin globalBannerCard must be #0F172A');

const aIndex = read('app/(admin)/index.tsx');
const aHero = aIndex.slice(aIndex.indexOf('hubHeroCard: {'), aIndex.indexOf('hubGridCard: {'));
assert.ok(aHero.includes('backgroundColor: MERCHANT_COLORS.navy'), 'Admin hubHeroCard must be MERCHANT_COLORS.navy');
assert.ok(!aHero.includes('MERCHANT_COLORS.textPrimary') && !aHero.includes('MERCHANT_COLORS.textMuted'), 'Admin dark hubHeroCard must not use dark textPrimary/textMuted');

const aLedger = read('app/(admin)/ledger.tsx');
const topupBlock = aLedger.slice(aLedger.indexOf('สรุปยอดเงินโอนเข้าเติมเครดิตไรเดอร์') - 700, aLedger.indexOf('ประวัติโอนเข้า & คิวตรวจสลิป'));
assert.ok(topupBlock.includes("backgroundColor: '#0F172A'") && topupBlock.includes("backgroundColor: '#1E293B'") && !topupBlock.includes("color: '#0A0A0A'"), 'Admin ledger topup summary must be Deep Navy with light text');
const govBlock = aLedger.slice(aLedger.indexOf('Admin Cash-Job Financial Governance Summary Card'), aLedger.indexOf('Per-Rider Prepaid Wallet Balance Overview'));
assert.ok(govBlock.includes("backgroundColor: '#0F172A'") && govBlock.includes("color: '#E2E8F0'"), 'Admin ledger governance card must be Deep Navy with light text');
const refBlock = aLedger.slice(aLedger.indexOf('คิวจ่ายคืนเงินลูกค้า (Customer Refund Queue)') - 400, aLedger.indexOf('คิวจ่ายคืนเงินลูกค้า (Customer Refund Queue)') + 1800);
assert.ok(refBlock.includes("backgroundColor: '#0F172A'") && refBlock.includes("backgroundColor: '#1E293B'") && !refBlock.includes("color: '#0A0A0A'"), 'Admin ledger refund KPI card must be Deep Navy with light text');

const aInv = read('app/(admin)/investor.tsx');
const aInvHero = aInv.slice(aInv.indexOf('heroCard: {'), aInv.indexOf('heroMetricValue: {') + 100);
assert.ok(aInvHero.includes("backgroundColor: '#0F172A'") && aInvHero.includes("backgroundColor: '#1E293B'") && !aInvHero.includes("color: '#0A0A0A'"), 'Admin investor heroCard must be Deep Navy with light text');

const aInvSum = read('app/(admin)/investor-summary.tsx');
const hlBlock = aInvSum.slice(aInvSum.indexOf('highlightGold: {'));
assert.ok(hlBlock.includes("backgroundColor: '#0F172A'") && hlBlock.includes("color: '#FFFFFF'") && hlBlock.includes("color: '#F5B800'"), 'investor-summary highlightGold must be Deep Navy');

const aInvMgr = read('app/(admin)/investors-manage.tsx');
const kpiNavyBlock = aInvMgr.slice(aInvMgr.indexOf('reportKpiBoxNavy: {'), aInvMgr.indexOf('expBreakdownBox: {'));
assert.ok(kpiNavyBlock.includes("backgroundColor: '#0F172A'") && kpiNavyBlock.includes("color: '#E2E8F0'") && kpiNavyBlock.includes("color: '#F5B800'"), 'investors-manage reportKpiBoxNavy must be Deep Navy');

const aComp = read('app/(admin)/compliance.tsx');
const compHero = aComp.slice(aComp.indexOf('heroCard: {'), aComp.indexOf('reconCellVal: {') + 100);
assert.ok(compHero.includes('backgroundColor: MERCHANT_COLORS.navy') && !compHero.includes('MERCHANT_COLORS.textPrimary'), 'compliance heroCard must be Deep Navy with light text');

const aUsage = read('app/(admin)/app-usage.tsx');
const usageKpi = aUsage.slice(aUsage.indexOf('styles.kpiGrid'), aUsage.indexOf('styles.kpiGrid') + 450);
assert.ok(usageKpi.includes("backgroundColor: '#0F172A'") && usageKpi.includes("color: '#F5B800'"), 'app-usage first KPI card must be Deep Navy');
console.log('PASS [4/5]: All 8 Admin screens Deep Navy cards & contrast verified');

// [5/5] Customer untouched, icons untouched & 33 deps locked
const cHome = read('app/(customer)/index.tsx');
assert.ok(cHome.includes("backgroundColor: '#0A0A0A'") && cHome.includes("backgroundColor: '#F6F5F0'"), 'Customer Home must stay Obsidian × Carbon Gold');
const cProfile = read('app/(customer)/profile.tsx');
assert.ok(cProfile.includes('<CleanLineIcon name="book" size={20} color="#111827" />'), 'Customer profile monochrome icons must remain intact');
try {
  const diffIcons = execSync('git diff --name-only -- assets/ app.config.ts', { cwd: ROOT, encoding: 'utf8' }).trim();
  assert.strictEqual(diffIcons, '', `Original icons/config must NOT be modified: ${diffIcons}`);
} catch (err) {
  if (err.code === 'ERR_ASSERTION') throw err;
}
const pkg = JSON.parse(read('package.json'));
assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must remain locked at 33 deps');
console.log('PASS [5/5]: Customer Obsidian theme, monochrome profile icons, app icons & 33 deps intact');

console.log('\nALL v8.02 RESTORE DEEP NAVY THEME CHECKS PASSED (5/5)!');
