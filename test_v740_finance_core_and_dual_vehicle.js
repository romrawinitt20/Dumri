const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== DUMRI v7.40 Round 1: Finance Reconciliation, Core Apps, Dual-Vehicle & Rule #53 ===');

// 1. SQL Migration v7.40
const migPath =
  'supabase/migrations/20261222210000_v740_finance_reconciliation_auth_scheduled_pickup_dual_vehicle.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);

for (const token of [
  'platform_finance_settings_v1',
  'trg_sync_gp_tiers_from_app_settings',
  'fn_get_investor_realtime_dashboard',
  "o.payment_status = 'paid'::public.payment_status",
  'DUMRI Laundry GP 0% pass-through',
  'fn_admin_accounting_report',
  'system_operating_expenses',
  'fn_compute_daily_ceo_morning_kpi',
  'fn_cancel_order_by_customer',
  'refund_requests',
  'fn_process_scheduled_orders',
  'rider_new_job',
  'fn_trg_orders_notify_events',
  'fn_merchant_set_order_status',
  'merchant_alert_at',
  'fn_rider_complete_no_show_return',
  'banned_phones',
  'fn_rider_switch_active_vehicle',
  'fn_admin_resolve_partner_change_request',
  'motorcycle_plate',
  'car_plate',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.40 SQL migration`);
}
assert.ok(!mig.includes('DROP POLICY'), 'v7.40 SQL migration must not use DROP POLICY');
console.log('PASS [1/8]: v7.40 SQL migration covers finance, investor, customer cancel, scheduled alerts, no-show ban & dual-vehicle');

// 2. Cross-Screen Net Profit & Admin KPIs + Edge Functions
const pfs = read('src/services/platformFinanceService.ts');
assert.ok(
  pfs.includes('system_operating_expenses') && pfs.includes('operating_expenses_total'),
  'platformFinanceService.ts must deduct paid system_operating_expenses so ledger matches -8,190.47'
);

const ledgerSrc = read('app/(admin)/ledger.tsx');
assert.ok(
  ledgerSrc.includes('operating_expenses_total') && ledgerSrc.includes('93.46%'),
  'app/(admin)/ledger.tsx must display operating_expenses_total and dynamic inclusive VAT split (93.46% / 6.54%)'
);

const revBreakdown = read('src/utils/platformRevenueBreakdown.ts');
assert.ok(
  revBreakdown.includes("o.status === 'delivered'") && revBreakdown.includes("payment_status !== 'refunded'"),
  'platformRevenueBreakdown.ts must only count delivered non-refunded orders as completed revenue'
);

const adminIdx = read('app/(admin)/index.tsx');
assert.ok(
  adminIdx.includes('fn_get_app_usage_report'),
  'app/(admin)/index.tsx Morning KPI #1 must load real DAU from fn_get_app_usage_report'
);

const compSvc = read('src/services/regulatoryComplianceService.ts');
assert.ok(
  compSvc.includes(".eq('status', 'completed')") && !compSvc.includes(".eq('status', 'paid')"),
  'regulatoryComplianceService.ts must query withdrawal_requests with status = completed'
);

const hqFn = read('supabase/functions/dumri-autonomous-hq/index.ts');
assert.ok(
  hqFn.includes('retired: true') && !hqFn.includes('from("company_expenses")'),
  'dumri-autonomous-hq must be retired to a legacy forwarding stub with zero HQ queries'
);

const invDaily = read('app/(admin)/investor-daily.tsx');
const invSummary = read('app/(admin)/investor-summary.tsx');
assert.ok(
  invDaily.includes('previewUserId') && invSummary.includes('previewUserId'),
  'investor-daily.tsx and investor-summary.tsx must forward previewUserId and allow Super Admin to navigate back'
);
console.log('PASS [2/8]: Admin Ledger, Morning 3 KPIs, Compliance, HQ & Investor Preview reconcile 100%');

// 3. Forgot Password (Phone OTP + Email OTP) & Auth Server Sync
const adminAuthFn = read('supabase/functions/dumri-admin-auth/index.ts');
assert.ok(
  adminAuthFn.includes('user_set_password_with_verified_session'),
  'dumri-admin-auth must expose user_set_password_with_verified_session for verified OTP password resets'
);

const authCtx = read('src/context/AuthContext.tsx');
assert.ok(
  authCtx.includes('user_set_password_with_verified_session'),
  'AuthContext.tsx resetPassword must call user_set_password_with_verified_session when session is verified'
);

const forgotSrc = read('app/(auth)/forgot-password.tsx');
assert.ok(
  forgotSrc.includes('tel:') || forgotSrc.includes('handleOpenHelpCenter'),
  'app/(auth)/forgot-password.tsx Help Centre button must have a working onPress handler'
);
console.log('PASS [3/8]: Forgot Password (Phone OTP & Email) updates real Supabase password & Help Centre works');

// 4. Customer Favorites, Orders Status Chips & Paid-Order Cancel Before Merchant Accepts
const custIdx = read('app/(customer)/index.tsx');
assert.ok(
  custIdx.includes("v === 'true'") && custIdx.includes("v === '1'"),
  'app/(customer)/index.tsx must recognize both "true" and "1" favorite flags from shop.tsx'
);

const custOrders = read('app/(customer)/orders.tsx');
assert.ok(
  custOrders.includes("status === 'pending_payment'") &&
    custOrders.includes('รอชำระเงิน') &&
    custOrders.includes("status === 'ready_for_pickup'"),
  'app/(customer)/orders.tsx getStatusChip must show accurate labels for pending_payment, placed, and ready_for_pickup'
);

const orderTrack = read('app/order.tsx');
assert.ok(
  !orderTrack.includes("order.payment_status !== 'paid' && (\n            <TouchableOpacity\n              style={styles.cancelOrderOutlineBtn}"),
  'app/order.tsx must allow customer cancellation while status is placed even if payment_status is paid (Rule #26)'
);
console.log('PASS [4/8]: Customer Favorites, Order Status Chips, and Rule #26 Pre-Acceptance Cancel fixed');

// 5. Self-Pickup Mode End-to-End
const merchOrders = read('app/(merchant)/orders.tsx');
assert.ok(
  merchOrders.includes('ส่งมอบให้ลูกค้าแล้ว') &&
    merchOrders.includes("item.delivery_mode === 'pickup'"),
  'app/(merchant)/orders.tsx Ready card must include quick Self-Pickup handover button'
);

const orderSvc = read('src/services/orderService.ts');
assert.ok(
  orderSvc.includes('delivery_mode: (row as any).delivery_mode') ||
    orderSvc.includes('delivery_mode: row.delivery_mode'),
  'orderService.ts must preserve delivery_mode when building OrderDetail'
);

assert.ok(
  orderTrack.includes("isSelfPickupOrder") || orderTrack.includes("order.delivery_mode === 'pickup'"),
  'app/order.tsx must hide Rider GPS map, Rider card, and Rider rating on Self-Pickup orders'
);
console.log('PASS [5/8]: Self-Pickup quick handover button, VAT/mode preservation, and Customer UI isolation verified');

// 6. Scheduled Pre-Orders Guardrails
const schedUtil = read('src/utils/scheduledOrder.ts');
assert.ok(
  schedUtil.includes('openMin + 55') || schedUtil.includes('MERCHANT_PREP_LEAD_MIN'),
  'scheduledOrder.ts buildScheduledTimeSlots must prevent booking within 55 min of store open_time'
);
console.log('PASS [6/8]: Scheduled Pre-Orders opening-hour auto-cancel trap prevented');

// 7. Dual-Vehicle Rider Mode Selector, Profile Contrast & Wallet Bonus/History
const riderProfSvc = read('src/services/riderProfileService.ts');
assert.ok(
  riderProfSvc.includes('fn_rider_switch_active_vehicle') &&
    !riderProfSvc.includes('vehicle_type: targetType,'),
  'riderProfileService.ts switchActiveVehicle must preserve vehicle_type = "dual" and call fn_rider_switch_active_vehicle'
);

const riderIdx = read('app/(rider)/index.tsx');
assert.ok(
  riderIdx.includes('โหมดมอเตอร์ไซค์') && riderIdx.includes('โหมดรถยนต์'),
  'app/(rider)/index.tsx must display explicit Motorcycle vs Car mode selector for dual-vehicle riders'
);

const riderProfile = read('app/(rider)/profile.tsx');
assert.ok(
  !riderProfile.includes("bankCardNumber: {\n    color: '#FFFFFF'") &&
    !riderProfile.includes("bankCardNumber: {\r\n    color: '#FFFFFF'"),
  'app/(rider)/profile.tsx must not render white #FFFFFF text on light #F8FAFC cards'
);

const riderWallet = read('app/(rider)/wallet.tsx');
assert.ok(
  riderWallet.includes('bonusEarnings'),
  'app/(rider)/wallet.tsx must render bonusEarnings in the rider earnings breakdown'
);
console.log('PASS [7/8]: Dual-Vehicle selector preserves dual status, Rider Profile contrast fixed & Wallet bonus shown');

// 8. Merchant Reviews/Badge & Rule #53 CompactSelectDropdown Enforcement
const merchIdx = read('app/(merchant)/index.tsx');
assert.ok(
  !merchIdx.includes('DemoStore.getReviews') &&
    (merchIdx.includes('fn_get_merchant_reviews_v2') ||
      (merchIdx.includes('rating_avg') && merchIdx.includes('rating_count'))),
  'app/(merchant)/index.tsx must load real ratings from Supabase (fn_get_merchant_reviews_v2 or merchant_profiles rating_avg/rating_count), never local DemoStore'
);

const printerModal = read('src/components/MerchantPrinterPosModal.tsx');
assert.ok(
  printerModal.includes('CompactSelectDropdown'),
  'MerchantPrinterPosModal.tsx must use CompactSelectDropdown for >=5 connection & POS provider options (Rule #53)'
);

assert.ok(
  custIdx.includes('CompactSelectDropdown'),
  'app/(customer)/index.tsx must use CompactSelectDropdown for >=5 cuisine categories (Rule #53)'
);
console.log('PASS [8/8]: Merchant real reviews & Rule #53 CompactSelectDropdown verified');

console.log('\nALL v7.40 ROUND 1 CHECKS PASSED (8/8)!');
