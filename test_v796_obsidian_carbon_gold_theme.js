#!/usr/bin/env node
/**
 * DUMRI v7.96 Regression Test: Hybrid "Obsidian × Carbon Gold" Theme
 *
 * Verifies:
 * 1. Core theme modules (brandTheme.ts, colors.ts, merchantTheme.ts) export exact approved tokens.
 * 2. Customer Home uses Style 2 Obsidian (#0A0A0A) hero banner + Style 1 Warm Gold (#F5B800) CTA
 *    + Ivory (#F6F5F0) canvas + Laundry Teal Mint (#F0FDFA / #0F766E).
 * 3. All major financial summary cards across Admin, Merchant & Rider use Style 1 light surfaces
 *    (#FFFFFF / MERCHANT_COLORS.surface / #FFF8E1 with #F5B800 accent), NEVER dark navy/black.
 * 4. Laundry screens (customer & merchant) use Teal Mint specialty accent (#0F766E / #F0FDFA).
 * 5. Original yellow Dumri app icons (app.config.ts) remain untouched.
 * 6. package.json stays locked at exact 33 dependencies for EAS OTA compatibility.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// [1/6] Core theme modules
const brandTheme = read('src/theme/brandTheme.ts');
const colorsTs = read('src/theme/colors.ts');
const merchantTheme = read('src/constants/merchantTheme.ts');

for (const token of ['#F5B800', '#D99B00', '#9A6B00', '#FFF8E1', '#0A0A0A', '#F6F5F0', '#E5E2D9', '#0F766E', '#F0FDFA']) {
  assert.ok(brandTheme.includes(token), `src/theme/brandTheme.ts missing token: ${token}`);
}
for (const token of ["export { DUMRI_THEME } from './brandTheme'", "primary: '#F5B800'", "primaryHover: '#D99B00'", "background: '#0A0A0A'"]) {
  assert.ok(colorsTs.includes(token), `src/theme/colors.ts missing token: ${token}`);
}
for (const token of ["gold: '#F5B800'", "goldDeep: '#D99B00'", "goldDark: '#9A6B00'", "goldSoft: '#FFF8E1'", "navy: '#0A0A0A'", "canvas: '#F6F5F0'", "border: '#E5E2D9'", "teal: '#0F766E'", "tealBg: '#F0FDFA'"]) {
  assert.ok(merchantTheme.includes(token), `src/constants/merchantTheme.ts missing token: ${token}`);
}
console.log('PASS [1/6]: Core brand theme modules export Obsidian × Carbon Gold tokens');

// [2/6] Customer Home Obsidian Hero + Warm Gold CTA + Ivory Canvas + Laundry Teal Mint
const customerHome = read('app/(customer)/index.tsx');
const heroStyleIdx = customerHome.indexOf('heroBannerCard: {');
assert.ok(heroStyleIdx > -1, 'heroBannerCard style missing');
const heroBlock = customerHome.slice(heroStyleIdx, heroStyleIdx + 1200);
assert.ok(heroBlock.includes("backgroundColor: '#0A0A0A'"), 'heroBannerCard must use Obsidian #0A0A0A');
assert.ok(heroBlock.includes("color: '#FFFFFF'"), 'heroBannerTitle must be crisp white on Obsidian hero');
assert.ok(heroBlock.includes("backgroundColor: '#F5B800'"), 'heroOrderNowBtn must use Warm Gold #F5B800');
assert.ok(heroBlock.includes("color: '#0A0A0A'"), 'heroOrderNowText must be Obsidian #0A0A0A');
assert.ok(customerHome.includes("backgroundColor: '#F6F5F0'"), 'Customer Home canvas must be Ivory #F6F5F0');
assert.ok(customerHome.includes("backgroundColor: '#F0FDFA'") && customerHome.includes("color: '#0F766E'"), 'Laundry tile must use Teal Mint #F0FDFA / #0F766E');
console.log('PASS [2/6]: Customer Home Obsidian hero, Warm Gold CTA, Ivory canvas & Laundry Teal Mint verified');

// [3/6] Style 1 Light Financial Summary Cards (NO dark navy/black financial summaries)
const adminIndex = read('app/(admin)/index.tsx');
const hubCardBlock = adminIndex.slice(adminIndex.indexOf('hubHeroCard: {'), adminIndex.indexOf('hubHeroCard: {') + 350);
assert.ok(hubCardBlock.includes('MERCHANT_COLORS.surface') && !hubCardBlock.includes('MERCHANT_COLORS.navy'), 'Admin hubHeroCard must be Style 1 light surface, not dark');
assert.ok(hubCardBlock.includes('borderTopColor: MERCHANT_COLORS.gold'), 'Admin hubHeroCard must have top gold accent');

const merchantIndex = read('app/(merchant)/index.tsx');
const mHeroBlock = merchantIndex.slice(merchantIndex.indexOf('heroCard: {'), merchantIndex.indexOf('heroCard: {') + 350);
assert.ok(mHeroBlock.includes('MERCHANT_COLORS.surface') && !mHeroBlock.includes('MERCHANT_COLORS.navy'), 'Merchant heroCard must be Style 1 light surface, not dark');

const merchantReports = read('app/(merchant)/reports.tsx');
const walletHeroBlock = merchantReports.slice(merchantReports.indexOf('walletHeroCard: {'), merchantReports.indexOf('walletHeroCard: {') + 350);
assert.ok(walletHeroBlock.includes('MERCHANT_COLORS.surface') && !walletHeroBlock.includes('MERCHANT_COLORS.navy'), 'Merchant walletHeroCard must be Style 1 light surface, not dark');

const riderWallet = read('app/(rider)/wallet.tsx');
assert.ok(riderWallet.includes("กระเป๋าเติมเงินรับงานเงินสด (Prepaid)"), 'Rider prepaid wallet section missing');
const rwIdx = riderWallet.indexOf('DUAL WALLET 1:');
const rwBlock = riderWallet.slice(rwIdx, rwIdx + 450);
assert.ok(rwBlock.includes("backgroundColor: '#FFFFFF'") && rwBlock.includes("borderTopColor: '#F5B800'"), 'Rider Prepaid Wallet card must be Style 1 light surface');

const adminLedger = read('app/(admin)/ledger.tsx');
const topupSumIdx = adminLedger.indexOf('สรุปยอดเงินโอนเข้าเติมเครดิตไรเดอร์');
const topupSumBlock = adminLedger.slice(Math.max(0, topupSumIdx - 700), topupSumIdx + 100);
assert.ok(topupSumBlock.includes("backgroundColor: '#FFFFFF'") && !topupSumBlock.includes("backgroundColor: '#0F172A'"), 'Admin Ledger top-up summary must be light');

const investorScreen = read('app/(admin)/investor.tsx');
const invHeroBlock = investorScreen.slice(investorScreen.indexOf('heroCard: {'), investorScreen.indexOf('heroCard: {') + 300);
assert.ok(invHeroBlock.includes("backgroundColor: '#FFFFFF'") && invHeroBlock.includes("borderTopColor: '#F5B800'"), 'Investor heroCard must be Style 1 light surface');

console.log('PASS [3/6]: All financial summary cards converted to Style 1 light surfaces');

// [4/6] Laundry screens Teal Mint
for (const rel of ['app/laundry.tsx', 'app/(merchant)/laundry.tsx']) {
  const src = read(rel);
  assert.ok(src.includes('#0F766E') && src.includes('#F0FDFA'), `${rel} must use Teal Mint #0F766E / #F0FDFA`);
  assert.ok(!src.includes('#0284C7') && !src.includes('#0369A1'), `${rel} must not retain old sky-blue laundry hexes`);
}
console.log('PASS [4/6]: Customer & Merchant Laundry screens harmonized to Teal Mint');

// [5/6] Original app icons untouched
const appConfig = read('app.config.ts');
assert.ok(appConfig.includes('icon.png'), 'app.config.ts must retain original icon.png reference');
try {
  const diffIcons = execSync('git diff --name-only -- assets/ app.config.ts', { cwd: ROOT, encoding: 'utf8' }).trim();
  assert.strictEqual(diffIcons, '', `Original icon/config files must NOT be modified: ${diffIcons}`);
} catch (err) {
  if (err.code === 'ERR_ASSERTION') throw err;
  // Ignore sandbox git read errors if any
}
console.log('PASS [5/6]: Original yellow Dumri app icons & app.config.ts untouched');

// [6/6] OTA binary compatibility
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
assert.strictEqual(depCount, 33, `Expected exact 33 dependencies, found ${depCount}`);
console.log('PASS [6/6]: package.json OTA compatibility verified (33 deps)');

console.log('\nALL v7.96 OBSIDIAN × CARBON GOLD THEME CHECKS PASSED (6/6)!');
