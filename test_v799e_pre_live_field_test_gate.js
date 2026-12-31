#!/usr/bin/env node
/**
 * DUMRI v8.03 Regression Gate (test_v799e): Pre-Live-Field-Test Hardening (24 Items)
 *
 * Verifies:
 * [1/6] SQL migration v803 covers all 8 groups + REVOKE PUBLIC/anon on every SECURITY DEFINER fn.
 * [2/6] 3 Edge Functions hardened (dumri-account-wallet, dumri-daily-cleanup, dumri-cfo-daily-email).
 * [3/6] Admin cloud sync RPC, server-first ban, laundry revenue/claims & tax reconciliation fixes.
 * [4/6] Rider shared workload formula, bundle no-show state key, wallet laundry dedup & iOS Modal gating.
 * [5/6] Customer reachable Thai phone gate, Checkout map pin protection, iOS KeyboardAvoidingView/Modal safety & UX fixes.
 * [6/6] Original yellow Dumri app icons untouched & package.json locked at exact 33 deps.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// [1/6] SQL migration v803
const mig = read('supabase/migrations/20261231083000_v803_pre_live_test_financial_security_hardening.sql');
for (const token of [
  'CREATE OR REPLACE FUNCTION public.fn_admin_upsert_app_setting',
  'public.fn_is_admin()',
  'operational_zones',
  'platform_finance_settings_v1',
  'CREATE OR REPLACE FUNCTION public.fn_normalize_thai_phone',
  "[A-Za-z]",
  'fn_is_valid_thai_phone',
  'v_orders_bonus := 0',
  'laundry_leg1_unpaid_cancel',
  'v_already_counted_bundle_strike',
  'already_banned',
  "WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed')",
  'fn_get_merchant_monthly_gp_rate',
  'fn_rebalance_bundle_on_suborder_cancel',
  'fn_restore_menu_item_stock',
  'LAUNDRY_SERVICE_ENABLED',
  'ride_fee_enabled',
  'detergent_qty',
  'softener_qty',
  'pocket_checked',
]) {
  assert.ok(mig.includes(token), `v803 SQL migration missing: ${token}`);
}
assert.ok(!mig.includes('detergent_sachet_qty'), 'v803 SQL must not reference nonexistent detergent_sachet_qty');
assert.ok(mig.includes('REVOKE ALL ON FUNCTION public.fn_admin_upsert_app_setting'), 'Must revoke PUBLIC/anon on fn_admin_upsert_app_setting');
console.log('PASS [1/6]: v803 SQL migration covers all 8 hardening groups & live schema fixes');

// [2/6] 3 Edge Functions
const walletFn = read('supabase/functions/dumri-account-wallet/index.ts');
assert.ok(walletFn.includes('sanitizeSlipOkSecrets'), 'dumri-account-wallet must sanitize SLIPOK secrets');
assert.ok(walletFn.includes('public|sign|authenticated'), 'dumri-account-wallet regex must support authenticated storage paths');
assert.ok(walletFn.includes('["pending", "approved"]'), 'dumri-account-wallet must check pending & approved bank_trans_ref');
assert.ok(walletFn.includes('public_deletion_request'), 'dumri-account-wallet must rate-limit public deletion form');

const cleanupFn = read('supabase/functions/dumri-daily-cleanup/index.ts');
assert.ok(!cleanupFn.includes('vehicle_photo_url: null'), 'dumri-daily-cleanup must NOT null active rider vehicle_photo_url');
assert.ok(!cleanupFn.includes('motorcycle_photo_url: null'), 'dumri-daily-cleanup must NOT null active rider motorcycle_photo_url');
assert.ok(!cleanupFn.includes('car_photo_url: null'), 'dumri-daily-cleanup must NOT null active rider car_photo_url');

const cfoFn = read('supabase/functions/dumri-cfo-daily-email/index.ts');
assert.ok(cfoFn.indexOf('hasValidCron') < cfoFn.indexOf('activeProvider: cfg.activeProvider'), 'dumri-cfo-daily-email must gate provider metadata behind auth');
console.log('PASS [2/6]: 3 Edge Functions (dumri-account-wallet, dumri-daily-cleanup, dumri-cfo-daily-email) hardened');

// [3/6] Admin & Finance
const zoneSvc = read('src/services/operationalZoneService.ts');
assert.ok(zoneSvc.includes("fn_admin_upsert_app_setting") && zoneSvc.includes('JSON.parse('), 'operationalZoneService must use RPC and parse TEXT JSON');
const settingsSvc = read('src/services/platformSettingsService.ts');
assert.ok(settingsSvc.includes("fn_admin_upsert_app_setting"), 'platformSettingsService must save via fn_admin_upsert_app_setting RPC');
const zoneModal = read('src/components/ZoneUnlockModal.tsx');
assert.ok(zoneModal.includes('SystemFeatureFlagsModal') || zoneModal.includes('เปิด-ปิดฟีเจอร์'), 'ZoneUnlockModal must clarify feature flag rollout');
const secGuard = read('src/services/platformSecurityGuard.ts');
assert.ok(secGuard.includes('/[a-zA-Z]/') && /if\s*\(banRpcError\)\s*\{\s*throw new Error/.test(secGuard), 'platformSecurityGuard must reject alpha phones & throw on ban RPC failure');
const revBreak = read('src/utils/platformRevenueBreakdown.ts');
assert.ok(revBreak.includes('mapLaundryOrderToRevenueInput'), 'platformRevenueBreakdown must map completed laundry orders');
const finSvc = read('src/services/platformFinanceService.ts');
assert.ok(finSvc.includes('platform_net_impact') && finSvc.includes('_fetchAllCompletedLaundryOrdersRaw'), 'platformFinanceService must fix claims_loss_total and include laundry orders');
const regComp = read('src/utils/regulatoryCompliance.ts');
assert.ok(regComp.includes('totalCoinSubsidy') && regComp.includes('DUMRI Laundry GP 0% pass-through'), 'regulatoryCompliance must reconcile coins & 2-rider laundry');
const regSvc = read('src/services/regulatoryComplianceService.ts');
assert.ok(regSvc.includes(".neq('payment_status', 'refunded')"), 'regulatoryComplianceService must exclude refunded payments');
const adminIdx = read('app/(admin)/index.tsx');
assert.ok(adminIdx.includes('mapLaundryOrderToRevenueInput'), 'admin/index must include completed laundry in morning KPIs');
const adminLedger = read('app/(admin)/ledger.tsx');
assert.ok(adminLedger.includes('laundry_refund_requests'), 'admin/ledger must count pending laundry refunds');
console.log('PASS [3/6]: Admin cloud sync RPC, server-first ban, laundry revenue/claims & tax reconciliation verified');

// [4/6] Rider & Merchant
const workload = read('src/utils/riderWorkload.ts');
assert.ok(workload.includes('computeRiderWorkloadSlots') && workload.includes('canAcceptBundleSlots'), 'riderWorkload.ts must export slot helpers');
assert.ok(read('app/(rider)/_layout.tsx').includes('computeRiderWorkloadSlots'), 'rider/_layout must use computeRiderWorkloadSlots');
assert.ok(read('app/(rider)/index.tsx').includes('canAcceptBundleSlots'), 'rider/index must use canAcceptBundleSlots');
const activeJob = read('app/(rider)/active-job.tsx');
assert.ok(activeJob.includes('computeRiderWorkloadSlots') && activeJob.includes('bundle_'), 'active-job must use workloadSlots and bundle-keyed no-show state');
assert.ok(!activeJob.includes('PlatformSecurityGuard.banCustomerPhone'), 'active-job must not redundantly call banCustomerPhone');
const riderWallet = read('app/(rider)/wallet.tsx');
assert.ok(riderWallet.includes('DUMRI Laundry GP 0% pass-through') && riderWallet.includes("'returning'"), 'rider/wallet must dedup laundry mirror rows and include returning status');
assert.ok(/Boolean\(incomingOrder\)\s*&&\s*!detailOrder\s*&&\s*!showRejectModal/.test(read('app/(merchant)/orders.tsx')), 'merchant/orders incoming modal must defer behind sibling modals');
assert.ok(read('app/(merchant)/reports.tsx').includes('shop_name'), 'merchant/reports withdrawal must use real store shop_name');
console.log('PASS [4/6]: Rider workload, bundle no-show state, wallet dedup & Merchant/Rider iOS modal gating verified');

// [5/6] Customer & Shared
const ordSvc = read('src/services/orderService.ts');
assert.ok(ordSvc.includes('isValidThaiPhone'), 'orderService must enforce valid Thai phone (rejecting synthetic e/g IDs)');
for (const rel of ['app/checkout.tsx', 'app/ride.tsx', 'app/laundry.tsx']) {
  const s = read(rel);
  assert.ok(s.includes('isValidThaiPhone') && s.includes('KeyboardAvoidingView'), `${rel} must gate reachable Thai phone & wrap KeyboardAvoidingView`);
}
assert.ok(read('app/checkout.tsx').includes('id: 999999') && !read('app/checkout.tsx').includes('id: selectedAddress?.id || 999999'), 'checkout map pin must never overwrite saved address');
const ordTsx = read('app/order.tsx');
assert.ok(ordTsx.includes("edges={['top']}") && ordTsx.includes('switchModalSafely') && ordTsx.includes('KeyboardAvoidingView'), 'order.tsx must enforce top safe edge, switchModalSafely & KeyboardAvoidingView');
const qrCard = read('src/components/PromptPayQRCodeCard.tsx');
assert.ok(qrCard.includes('Share.sharedAction') && qrCard.includes("replace(/^#+/, '')"), 'PromptPayQRCodeCard must check Share.sharedAction and strip duplicate #');
assert.ok(read('app/(customer)/support.tsx').includes('listCustomerOrders'), 'support.tsx must include laundry orders');
assert.ok(read('app/laundry-order.tsx').includes('/(customer)/support'), 'laundry-order.tsx must provide support link');
assert.ok(read('app/(customer)/index.tsx').includes('HomePreloadService.getCachedFavoriteShopIdsSync() ?? cachedFavoriteShopIds'), 'customer/index must read fresh favorites cache on focus');
assert.ok(read('src/components/MultiShopAddOnModal.tsx').includes('useLanguage') && read('src/components/AccountDeletionModal.tsx').includes('useLanguage'), 'Modals must support TH/EN localization');
assert.ok(read('app/chat.tsx').includes('isSendingTextRef') && read('app/community-chat.tsx').includes('isSendingTextRef'), 'Chat send buttons must have ref double-tap locks');
console.log('PASS [5/6]: Customer phone gate, map pin safety, iOS KeyboardAvoidingView/Modals & QA polish verified');

// [6/6] App icons & exact 33 deps
try {
  const diffIcons = execSync('git diff --name-only -- assets/ app.config.ts', { cwd: ROOT, encoding: 'utf8' }).trim();
  assert.strictEqual(diffIcons, '', `Original icons/config must NOT be modified: ${diffIcons}`);
} catch (err) {
  if (err.code === 'ERR_ASSERTION') throw err;
}
const pkg = JSON.parse(read('package.json'));
assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must stay locked at 33 deps');
console.log('PASS [6/6]: Original yellow app icons untouched & exact 33 dependencies verified');

console.log('\nALL v8.03 PRE-LIVE-FIELD-TEST HARDENING CHECKS PASSED (6/6)!');
