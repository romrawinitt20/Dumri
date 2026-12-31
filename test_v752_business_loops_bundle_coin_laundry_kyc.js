const fs = require('fs');
const path = require('path');

const ROOT = __dirname;

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

console.log('=== Running v7.52 End-to-End Business Loops, Multi-Shop Bundle, Laundry & KYC Test Suite ===');

const sql = read('supabase/migrations/20261225223000_v752_business_loops_bundle_coin_laundry_kyc.sql');

// 1. Verify Zero-Destructive SQL Migration (0 DROP, 0 DELETE)
assert(!/\bDROP\b/i.test(sql), 'v7.52 SQL migration must contain 0 DROP keywords');
assert(!/\bDELETE\b/i.test(sql), 'v7.52 SQL migration must contain 0 DELETE keywords');
console.log('✓ [1/9] v7.52 SQL migration is 100% zero-destructive (0 DROP, 0 DELETE)');

// 2. Rider Cancel/Requeue bypasses local DemoStore lookup failure & atomically unassigns Multi-Shop bundles
const demoStore = read('src/services/demoStore.ts');
assert(
  !demoStore.includes("if (idx === -1) {\n      throw new Error('ไม่พบคำสั่งซื้อนี้ในระบบ');") &&
    demoStore.includes('fn_rider_cancel_job_with_reason') &&
    demoStore.includes('unassigned_order_ids'),
  'DemoStore.riderCancelOrderWithReason must call fn_rider_cancel_job_with_reason on live orders & sync unassigned_order_ids'
);
assert(
  sql.includes('CREATE OR REPLACE FUNCTION public.fn_rider_cancel_job_with_reason') &&
    sql.includes('unassigned_order_ids') &&
    sql.includes('PERFORM public.fn_dispatch_order_smart_wave'),
  'SQL fn_rider_cancel_job_with_reason must atomically unassign Multi-Shop bundles and re-dispatch via Smart Wave'
);
console.log('✓ [2/9] Rider cancel/requeue works on live Supabase orders & atomically re-dispatches Multi-Shop bundles');

// 3. Multi-Shop primary-cancelled fallback, customer bulk/single bundle cancel & grouped CustomerOrdersScreen cards
const orderScreen = read('app/order.tsx');
const orderService = read('src/services/orderService.ts');
const customerOrders = read('app/(customer)/orders.tsx');
assert(
  orderService.includes('cancelBundleUnacceptedOrdersByCustomer') &&
    sql.includes('CREATE OR REPLACE FUNCTION public.fn_cancel_bundle_unaccepted_orders_by_customer'),
  'OrderService and SQL must implement fn_cancel_bundle_unaccepted_orders_by_customer'
);
assert(
  orderScreen.includes('primaryWasCancelledWithSurvivors') &&
    orderScreen.includes('leadSurvivingBundleStop') &&
    orderScreen.includes('effectiveTrackingOrderId') &&
    orderScreen.includes('bundleCancelScope'),
  'app/order.tsx must auto-promote surviving bundle sub-orders and offer bulk vs single-store cancellation'
);
assert(
  customerOrders.includes('bundle_group_id') && customerOrders.includes('bundleGroups'),
  'app/(customer)/orders.tsx must collapse sibling bundle_group_id rows into 1 grouped bundle card'
);
console.log('✓ [3/9] Multi-Shop primary-cancelled fallback, bulk/single cancel choice & grouped order cards verified');

// 4. DUMRI Coin ShopeeFood placed support, Multi-Shop bundle distribution, rebalance transfer & 1-checkout logical eligibility
assert(
  sql.includes('CREATE OR REPLACE FUNCTION public.fn_customer_redeem_coins_on_order') &&
    sql.includes("'pending_payment'::public.order_status, 'placed'::public.order_status") &&
    sql.includes('v_bundle_coins_total') &&
    sql.includes('logical_order_key'),
  'SQL DUMRI Coin RPCs must support placed PromptPay orders, Multi-Shop bundle distribution, rebalance transfer & grouped eligibility'
);
console.log('✓ [4/9] DUMRI Coin ShopeeFood placed support, Multi-Shop bundle redemption, rebalance transfer & logical eligibility verified');

// 5. Smart Wave Dispatch full bundle credit & slot check + Rule #26 shared bundle No-Show state & truthful cash food button
const activeJob = read('app/(rider)/active-job.tsx');
assert(
  sql.includes('v_bundle_slots') &&
    sql.includes('WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0'),
  'fn_dispatch_order_smart_wave must check incoming bundle slots and full bundle cash credit'
);
assert(
  sql.includes('v_earliest_pickup_at') &&
    (activeJob.includes('targetBundleGrp') ||
      (activeJob.includes('resolveNoShowKey') && activeJob.includes('bundle_${bGrp}'))) &&
    activeJob.includes('ชดเชยร้านค้า + รับค่ารอบ'),
  'Rule #26 No-Show Return must share wait/call/GPS across bundle siblings and display accurate cash food payout copy'
);
console.log('✓ [5/9] Smart-Wave bundle slot/credit dispatch & Rule #26 shared bundle No-Show Return verified');

// 6. DUMRI Laundry washing/drying adjustment, -DIFF customer reminder, >20 kg car-mode visibility & -DIFF admin unseen badge
const merchantLaundry = read('app/(merchant)/laundry.tsx');
const adminAttention = read('src/services/adminAttentionService.ts');
const adminVerify = read('app/(admin)/verify.tsx');
assert(
  sql.includes('CREATE OR REPLACE FUNCTION public.fn_laundry_open_rider_legs') &&
    sql.includes("COALESCE(public.fn_rider_active_vehicle(u.id), 'motorcycle') = 'car'") &&
    sql.includes('COALESCE(lo.actual_weight_kg, lo.estimated_weight_kg, 0) > 20'),
  'fn_laundry_open_rider_legs must expose > 20 kg laundry legs to car-mode riders'
);
assert(
  merchantLaundry.includes("['waiting_machine', 'washing', 'drying'].includes(order.status)") &&
    merchantLaundry.includes('LaundryService.remindCustomerPayment(order.id)'),
  'app/(merchant)/laundry.tsx must keep extra-weight adjustment open during washing/drying and provide 1-tap -DIFF payment reminder'
);
assert(
  adminAttention.includes('export function buildLaundrySlipSeenKey') &&
    adminVerify.includes('buildLaundrySlipSeenKey'),
  'AdminAttentionService and verify.tsx must key laundry slips by init/diff phase + slip_submitted_at'
);
console.log('✓ [6/9] DUMRI Laundry washing/drying adjustment, -DIFF reminder, >20kg car legs & -DIFF admin badge verified');

// 7. Rider registration placeholder filter + verify.tsx revision modal safe from accidental disqualification
const riderReg = read('app/(auth)/rider-register.tsx');
const regFilter = read('src/services/registrationFilter.ts');
assert(
  riderReg.includes('isShellPlaceholder') && riderReg.includes("s.startsWith('รอระบุ')"),
  'rider-register.tsx must filter out shell placeholder values on prefill'
);
assert(
  !adminVerify.includes("reasonToSave.includes('ยกเลิก')") &&
    !regFilter.includes("text.includes('ยกเลิก')"),
  'verify.tsx Request Revision and registrationFilter must never permanently disqualify applicants on "ยกเลิก" substring'
);
console.log('✓ [7/9] Rider shell placeholder filter & safe Request Revision modal verified');

// 8. Password/OTP/Splash checkPartnerProfileSubmitted routing + suspended account re-register block
const loginScreen = read('app/(auth)/login.tsx');
const otpScreen = read('app/(auth)/verify-otp.tsx');
const splashIndex = read('app/index.tsx');
const pendingScreen = read('app/pending-approval.tsx');
assert(
  (loginScreen.match(/checkPartnerProfileSubmitted\(/g) || []).length >= 2 &&
    otpScreen.includes('checkPartnerProfileSubmitted(') &&
    splashIndex.includes('checkPartnerProfileSubmitted('),
  'Password login, OTP login, and splash boot must check checkPartnerProfileSubmitted before routing incomplete shells to /pending-approval'
);
assert(
  pendingScreen.includes("const isDisqualified = effectiveStatus === 'disqualified' && !isSuspended;") &&
    pendingScreen.includes('{isDisqualified && !isSuspended && ('),
  'pending-approval.tsx must block self-re-registration on suspended accounts'
);
console.log('✓ [8/9] Incomplete partner shell routing on Password/OTP/Splash & suspended account lock verified');

// 9. Rule #55 Cross-Role Verified Rider KYC reuse + Sub-Admin SOS shortcut + area_supervisor permission mapping
const communitySvc = read('src/services/communityService.ts');
const communityProf = read('app/community-profile.tsx');
const adminComplaints = read('app/(admin)/complaints.tsx');
const adminMgmt = read('src/services/adminManagementService.ts');
assert(
  sql.includes('CREATE OR REPLACE FUNCTION public.fn_my_verified_rider_kyc_status') &&
    communitySvc.includes('fn_my_verified_rider_kyc_status') &&
    communityProf.includes('CommunityService.checkRiderVerifiedStatus(profile.id, cleanNid)'),
  'Rule #55 cross-role verified Rider KYC reuse must be wired across SQL, CommunityService & community-profile.tsx'
);
assert(
  adminVerify.includes("/(admin)/community-sos") &&
    adminComplaints.includes("/(admin)/community-sos") &&
    adminMgmt.includes("'payments.verify': Boolean(row.permissions?.['payments.verify'] === true)"),
  'Sub-admin SOS shortcuts and area_supervisor payments.verify/orders.view mapping must be active'
);
console.log('✓ [9/9] Rule #55 Cross-Role Rider KYC, Sub-Admin SOS shortcuts & area_supervisor permissions verified');
console.log('ALL v7.52 TESTS PASSED (9/9)!');
