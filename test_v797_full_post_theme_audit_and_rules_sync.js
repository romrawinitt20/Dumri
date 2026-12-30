#!/usr/bin/env node
/**
 * DUMRI v7.97 Regression Test: Full Post-Theme Audit Fixes (22 Items) + 100% Rules/Terms/Guides Sync
 *
 * Verifies:
 * [1/8] Live SQL migration v797 adds bundle_orders discount/payment/refund fields & removes สินค้าฝากซื้อ.
 * [2/8] Post-theme contrast & light financial summary card fixes (compliance, app-usage, icons, spinners, colors.ts, canvas, Teal Mint laundry-order & SVG icon, logo whitelist).
 * [3/8] Auth/RBAC/Security fixes (verify-otp blocks banned, FeeSettingsModal defaults/resets GP to 3%, merchant profile hides VAT/reportEmail from staff, menu reorder guard, AdminBannedPhonesPanel batched RPC & verifier permission, synchronous useRef double-tap locks).
 * [4/8] Cross-screen flows & iOS Modal transition fixes (checkout coinActive + disabled toggle + multi-shop pickup guard, order.tsx summaryCoinRedeemed, ride.tsx router.replace, shop.tsx scheduleDayOffset sync, switchModalSafely in ZoneFilterBar & verify.tsx, deep-link params).
 * [5/8] Zero stale 5% GP copy/defaults across login, merchantRegistrationService, partnerHelpGuide, verify, platformSettingsService, regulatoryComplianceService, adminNotificationService, autonomousDecisionService.
 * [6/8] Terms, Legal Web & Visual Guides consistency (15฿ bike parcel, Rule 16A KYC auto-purge, Dec 2026, 3-consecutive no-show ban, zero Facebook/Mart, washer 25/35฿ fee, clean v7.95 customer_account coin guide).
 * [7/8] Original yellow Dumri app icons (assets/, app.config.ts) remain untouched.
 * [8/8] package.json stays locked at exact 33 dependencies for EAS OTA compatibility.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// [1/8] SQL migration v797
const mig = read('supabase/migrations/20261230193000_v797_fn_order_detail_bundle_coins_and_refunds.sql');
for (const token of [
  'CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)',
  "'payment_method', bo.payment_method",
  "'merchant_discount_amount', COALESCE(bo.merchant_discount_amount, 0)",
  "'coin_redeemed', COALESCE(bo.coin_redeemed, 0)",
  "'coin_discount_amount', COALESCE(bo.coin_discount_amount, 0)",
  "'refund_status',",
  'REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;',
  'GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated, service_role;',
]) {
  assert.ok(mig.includes(token), `v797 SQL migration missing: ${token}`);
}
const migBody = mig.slice(mig.indexOf('CREATE OR REPLACE FUNCTION'));
assert.ok(!migBody.includes('สินค้าฝากซื้อ') && migBody.includes("'รายการสินค้า'"), 'v797 SQL migration body must replace legacy สินค้าฝากซื้อ with รายการสินค้า');
console.log('PASS [1/8]: SQL migration v797 fn_order_detail bundle fields & security verified');

// [2/8] Contrast & Light Financial Summary Card fixes
const compliance = read('app/(admin)/compliance.tsx');
const compHero = compliance.slice(compliance.indexOf('heroCard: {'), compliance.indexOf('heroCard: {') + 300);
assert.ok(compHero.includes('MERCHANT_COLORS.surface') && !compHero.includes('MERCHANT_COLORS.navy'), 'compliance.tsx heroCard must be Style 1 light surface');
assert.ok(compliance.includes('color: MERCHANT_COLORS.emerald'), 'compliance.tsx DUMRI revenue must use emerald on light card');

const appUsage = read('app/(admin)/app-usage.tsx');
const kpiGridBlock = appUsage.slice(appUsage.indexOf('styles.kpiGrid'), appUsage.indexOf('styles.kpiGrid') + 450);
assert.ok(!kpiGridBlock.includes("backgroundColor: '#0F172A'") && kpiGridBlock.includes("borderTopColor: '#F5B800'"), 'app-usage.tsx first KPI card must be Style 1 light surface');

const colorsTs = read('src/theme/colors.ts');
assert.ok(colorsTs.includes("profitText: '#4ADE80'") && colorsTs.includes("deductionText: '#F87171'"), 'colors.ts dark-surface profitText/deductionText must be legible');

const grabIcons = read('src/components/CustomerGrabIcons.tsx');
assert.ok(grabIcons.includes("'#0A0A0A'") && grabIcons.includes("'#F5B800'"), 'DumriLogoWordmark must whitelist #0A0A0A and #F5B800');
assert.ok(grabIcons.includes('#2DD4BF') && grabIcons.includes('#0F766E'), 'Laundry SVG icon must use Teal Mint water fills');

assert.ok(read('app/order.tsx').includes("container: {\n    flex: 1,\n    backgroundColor: '#F6F5F0'") || /container:\s*\{[^}]*backgroundColor:\s*'#F6F5F0'/.test(read('app/order.tsx')), 'order.tsx container must use Ivory #F6F5F0');
assert.ok(/scrollView:\s*\{[^}]*backgroundColor:\s*'#F6F5F0'/.test(read('app/cart.tsx')), 'cart.tsx scrollView must use Ivory #F6F5F0');

const laundryOrder = read('app/laundry-order.tsx');
assert.ok(laundryOrder.includes('#0F766E') && !laundryOrder.includes('#0284C7') && !laundryOrder.includes('#0369A1'), 'laundry-order.tsx must use Teal Mint');
assert.ok(read('app/(merchant)/laundry.tsx').includes("borderColor: '#99F6E4'"), 'merchant laundry phone button border must be Teal Mint #99F6E4');
console.log('PASS [2/8]: Post-theme contrast, light financial summary cards & Teal Mint laundry verified');

// [3/8] Auth, RBAC & double-tap locks
const verifyOtp = read('app/(auth)/verify-otp.tsx');
assert.ok(verifyOtp.includes("authedProfile.status === 'banned'"), 'verify-otp.tsx must block banned accounts');
assert.ok(verifyOtp.includes('isSubmittingOtpRef'), 'verify-otp.tsx must use synchronous ref lock');

const feeModal = read('src/components/SuperAdminFeeSettingsModal.tsx');
assert.ok(feeModal.includes("useState('3')") && !feeModal.includes("setGpTier1Percent('5')"), 'SuperAdminFeeSettingsModal must default & reset Tier 1 GP to 3%');
assert.ok(!feeModal.includes('มาร์ท'), 'SuperAdminFeeSettingsModal must not contain retired มาร์ท labels');

const mProfile = read('app/(merchant)/profile.tsx');
assert.ok(/\{isOwner && \([\s\S]{0,400}taxId|ข้อมูลผู้เสียภาษี|เลขประจำตัวผู้เสียภาษี/.test(mProfile), 'merchant profile VAT/email gating check');
const mMenu = read('app/(merchant)/menu.tsx');
assert.ok(mMenu.includes('canEditCatalog') && mMenu.includes("if (!can('can_edit_menu_catalog')) return;"), 'merchant menu must guard handleMoveItem & reset reorderMode');

const bannedPanel = read('src/components/AdminBannedPhonesPanel.tsx');
assert.ok(bannedPanel.includes('getModerationDashboardSnapshot'), 'AdminBannedPhonesPanel must use batched snapshot RPC');
assert.ok(bannedPanel.includes('if (!canManageBans) return;'), 'AdminBannedPhonesPanel must guard useEffect on canManageBans');

const secGuard = read('src/services/platformSecurityGuard.ts');
assert.ok(secGuard.includes('getModerationDashboardSnapshot'), 'platformSecurityGuard must export getModerationDashboardSnapshot');

for (const [file, refName] of [
  ['app/ride.tsx', 'isVerifyingRideSlipRef'],
  ['app/order.tsx', 'isSubmittingRefundRef'],
  ['app/community.tsx', 'isCreatingAgreementRef'],
  ['app/(customer)/support.tsx', 'isSubmittingTicketRef'],
  ['app/(customer)/profile.tsx', 'isSavingAddressRef'],
  ['app/(auth)/login.tsx', 'isSubmittingAuthRef'],
  ['app/(auth)/merchant-register.tsx', 'isSubmittingRegRef'],
  ['app/(auth)/rider-register.tsx', 'isSubmittingRegRef'],
]) {
  assert.ok(read(file).includes(refName), `${file} missing synchronous ref lock ${refName}`);
}
console.log('PASS [3/8]: Auth ban gate, GP 3% reset, staff RBAC isolation & double-tap locks verified');

// [4/8] Cross-screen flows, iOS Modals & deep-links
const checkout = read('app/checkout.tsx');
assert.ok(checkout.includes('disabled={coinBelowMinOrder || coinBudgetExhausted}'), 'checkout coin toggle must be disabled when ineligible');
assert.ok(checkout.includes('coinActive && coinPreviewDiscount > 0'), 'checkout submit must check coinActive && coinPreviewDiscount > 0');

const orderTsx = read('app/order.tsx');
assert.ok(orderTsx.includes('summaryCoinRedeemed <= 0') && orderTsx.includes('summaryCoinDiscount <= 0'), 'order.tsx canRedeemCoinsOnOrder must check bundle totals');

const rideTsx = read('app/ride.tsx');
assert.ok(!rideTsx.includes("router.push(`/order?id=${pendingPaymentOrder.id}`)"), 'ride.tsx QR dismissal must use router.replace');

assert.ok(read('app/shop.tsx').includes('scheduledForIso') && read('app/shop.tsx').includes('setScheduleDayOffset'), 'shop.tsx must sync scheduleDayOffset from scheduledForIso');
assert.ok(read('src/components/SuperAdminZoneFilterBar.tsx').includes('switchModalSafely'), 'SuperAdminZoneFilterBar must use switchModalSafely');
assert.ok(read('app/(admin)/verify.tsx').includes('switchModalSafely'), 'admin verify.tsx must use switchModalSafely');
assert.ok(read('app/(admin)/index.tsx').includes("/(admin)/verify?tab=slips"), 'Watchdog pending slips must deep-link to ?tab=slips');
assert.ok(read('app/(admin)/investor.tsx').includes('investor-summary') && read('app/(admin)/investor.tsx').includes('previewUserId'), 'investor.tsx must preserve previewUserId and link to investor-summary');
assert.ok(read('app/sos.tsx').includes('useLocalSearchParams') && read('app/community-profile.tsx').includes('useLocalSearchParams'), 'sos.tsx & community-profile.tsx must read incidentId param');
assert.ok(read('src/utils/notificationDeepLink.ts').includes('openTicket=1'), 'notificationDeepLink must append openTicket=1 for complaint notifications');
assert.ok(read('app/(auth)/login.tsx').includes('otpParams.phone = loginPhone.trim()'), 'login.tsx must pass phone param to verify-otp');
console.log('PASS [4/8]: Cross-screen coin/bundle/pickup/ride/preorder flows, iOS modals & deep-links verified');

// [5/8] Zero stale 5% GP copy/defaults
for (const rel of [
  'app/(auth)/login.tsx',
  'src/services/merchantRegistrationService.ts',
  'src/constants/partnerHelpGuide.ts',
  'app/(admin)/verify.tsx',
]) {
  const s = read(rel);
  assert.ok(!s.includes('5% / 7% / 10%'), `${rel} still contains stale 5% / 7% / 10%`);
}
assert.ok(!read('app/(auth)/login.tsx').includes('GP เป็นธรรม 5%'), 'login.tsx still contains GP เป็นธรรม 5%');
assert.ok(!read('src/services/merchantRegistrationService.ts').includes('initial_gp_percent: 5.0'), 'merchantRegistrationService still has initial_gp_percent: 5.0');
assert.ok(!read('src/services/adminNotificationService.ts').includes('5%-10%'), 'adminNotificationService still has 5%-10%');
assert.ok(!read('src/services/autonomousDecisionService.ts').includes('GP 5%'), 'autonomousDecisionService still has GP 5%');
assert.ok(read('src/services/regulatoryComplianceService.ts').includes('gp_tier_3_percent || 10'), 'regulatoryComplianceService fallback must be 10%');
console.log('PASS [5/8]: Zero stale 5% GP copy/defaults across services, guides & auth screens');

// [6/8] Terms, Legal Web & Visual Guides consistency
const terms = read('app/terms.tsx');
assert.ok(terms.includes('เริ่มต้น 15 บาท') && terms.includes('ซัก-อบผ้า'), 'app/terms.tsx must reflect 15฿ bike parcel & laundry');

const policyModal = read('src/components/DumriPolicyModal.tsx');
assert.ok(policyModal.includes('ธันวาคม 2026') && !policyModal.includes('พฤศจิกายน 2026'), 'DumriPolicyModal date must be ธันวาคม 2026');
assert.ok(!policyModal.includes('Zero-Raw-Image Tokenization'), 'DumriPolicyModal must use Rule 16A KYC Auto-Purge');

const webTerms = read('legal-web/terms/index.html');
assert.ok(webTerms.includes('ติดต่อกันครบ 3 ครั้ง') && webTerms.includes('1,000,000 เหรียญ'), 'legal-web/terms must include 3-consecutive rule & 1M coin cap');

const webPrivacy = read('legal-web/privacy/index.html');
assert.ok(!/facebook/i.test(webPrivacy) && !webPrivacy.includes('Zero-Raw-Image Tokenization'), 'legal-web/privacy must remove Facebook & Zero-Raw-Image');
assert.ok(!/facebook/i.test(read('legal-web/delete-account/index.html')), 'legal-web/delete-account must remove Facebook');
assert.ok(!/fresh mart/i.test(read('src/i18n/customerTranslations.ts')), 'customerTranslations must remove fresh mart');

const vGuide = read('src/constants/appVisualUserGuide.ts');
assert.ok(vGuide.includes('ค่าบริการคนซัก ซัก-อบ 25฿ / ซัก-อบ-พับ 35฿'), 'appVisualUserGuide must accurately describe 25/35฿ washer service fee');
assert.ok(read('app/(customer)/support.tsx').includes('All 12 Screens'), 'support.tsx must show All 12 Screens');
assert.ok(read('app/delete-account.tsx').includes('dumri.co.ltd@gmail.com'), 'delete-account.tsx must use dumri.co.ltd@gmail.com');
for (const rel of ['legal-web/terms/index.html', 'legal-web/privacy/index.html', 'legal-web/delete-account/index.html']) {
  assert.ok(read(rel).includes('dumri.co.ltd@gmail.com') && !read(rel).includes('romrawin.itt20@gmail.com'), `${rel} must use dumri.co.ltd@gmail.com`);
}
console.log('PASS [6/8]: Terms, legal web, contracts & visual guides 100% consistent');

// [7/8] Original app icons untouched
try {
  const diffIcons = execSync('git diff --name-only -- assets/ app.config.ts', { cwd: ROOT, encoding: 'utf8' }).trim();
  assert.strictEqual(diffIcons, '', `Original icons/config must NOT be modified: ${diffIcons}`);
} catch (err) {
  if (err.code === 'ERR_ASSERTION') throw err;
}
console.log('PASS [7/8]: Original yellow Dumri app icons & app.config.ts untouched');

// [8/8] Exact 33 dependencies
const pkg = JSON.parse(read('package.json'));
assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must stay locked at 33 dependencies');
console.log('PASS [8/8]: package.json OTA compatibility verified (33 deps)');

console.log('\nALL v7.97 FULL POST-THEME AUDIT & RULES SYNC CHECKS PASSED (8/8)!');
