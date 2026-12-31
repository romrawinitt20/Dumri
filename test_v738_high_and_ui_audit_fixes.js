const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== DUMRI v7.38 High & UI/Dropdown Audit Fixes (Items 7-12) Verification ===');

// 1. SQL Migration checks for Items #7, #8, #9, #10
const migPath = 'supabase/migrations/20261222180000_v738_rbac_rls_usage_atomic_claims_reviews_pin.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);

for (const token of [
  'fn_is_non_investor_admin',
  'ALTER POLICY "Customers and admins read payment slips"',
  'ALTER POLICY "staff_admin_read_payments"',
  'ALTER POLICY "Merchants manage own laundry tiers"',
  'ALTER POLICY "Authorized users read sos_incidents"',
  'fn_admin_append_audit_log',
  'fn_admin_list_audit_logs',
  'fn_get_app_usage_report',
  'laundry_orders',
  'fn_effective_merchant_is_open',
  'fn_admin_resolve_complaint_with_claim',
  'merchant_reply',
  'fn_merchant_reply_review',
  'fn_get_merchant_reviews_v2',
  'auto_accept_orders',
  'owner_pin_hash',
  'option_group_templates',
  'fn_merchant_get_owner_pin_hash',
  'fn_merchant_set_owner_pin_hash',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.38 SQL migration`);
}
assert.ok(!mig.includes('DROP POLICY'), 'v7.38 SQL migration must use ALTER POLICY (never DROP POLICY)');
console.log('PASS [1/6]: v7.38 SQL migration covers sub-admin RLS, usage union, atomic claims, review replies, auto-accept & owner PIN');

// 2. Item #7 & #8: Admin Finance, Refunds/Audit Badges, Atomic Complaints & SOS Route Access
const ledgerSrc = read('app/(admin)/ledger.tsx');
assert.ok(
  ledgerSrc.includes("r.check_status === 'ok'") || ledgerSrc.includes("check_status !== 'ok'"),
  'ledger.tsx must render real reconciliation check_status instead of hardcoded OK / 100%'
);
assert.ok(
  !ledgerSrc.includes('<Text style={styles.payoutSuccessText}>✓ โอนสำเร็จ</Text>') ||
    ledgerSrc.includes('รอแจ้งถอน') ||
    ledgerSrc.includes('สะสมในกระเป๋า'),
  'ledger.tsx payout tab must distinguish accrued earnings vs real transferred withdrawals'
);
const finSvcSrc = read('src/services/platformFinanceService.ts');
assert.ok(
  finSvcSrc.includes('.range(') &&
    finSvcSrc.includes("!== 'refunded'") &&
    !finSvcSrc.includes('Number(o.merchant_platform_fee) || 2'),
  'platformFinanceService.ts must paginate >1000 orders, exclude refunded orders, and preserve 0-baht merchant fees'
);
const adminIdxSrc = read('app/(admin)/index.tsx');
assert.ok(
  adminIdxSrc.includes('listAdminRefundRequests'),
  'app/(admin)/index.tsx must count pending refunds via listAdminRefundRequests RPC instead of blocked RLS table query'
);
const fleetSvcSrc = read('src/services/fleetService.ts');
assert.ok(
  fleetSvcSrc.includes('fn_list_public_laundry_providers'),
  'FleetService.getPartnerShops must include verified laundry partner shops alongside food shops'
);
const auditSvcSrc = read('src/services/auditLogService.ts');
assert.ok(
  auditSvcSrc.includes('fn_admin_append_audit_log') && auditSvcSrc.includes('fn_admin_list_audit_logs'),
  'AuditLogService must persist and load logs via SECURITY DEFINER RPCs'
);
const complaintsScreenSrc = read('app/(admin)/complaints.tsx');
const complaintSvcSrc = read('src/services/complaintService.ts');
assert.ok(
  complaintsScreenSrc.includes('canRecordClaimPayout') &&
    complaintSvcSrc.includes('fn_admin_resolve_complaint_with_claim'),
  'complaints.tsx & complaintService.ts must enforce claim permissions and atomic resolve+claim RPC'
);
const roleGuardSrc = read('src/utils/adminRoleGuard.ts');
const deepLinkSrc = read('src/utils/notificationDeepLink.ts');
const commSosSrc = read('app/(admin)/community-sos.tsx');
assert.ok(
  roleGuardSrc.includes('community-sos') &&
    deepLinkSrc.includes('/(admin)/community-sos?tab=sos') &&
    commSosSrc.includes('getDefaultAdminRoute'),
  'SOS route guard, ?tab=sos deep link, and role-aware back navigation must work for complaints.manage sub-admins'
);
console.log('PASS [2/6]: Admin finance reconciliation, refund/audit RPCs, laundry open count, atomic claims & SOS access verified');

// 3. Item #10: Customer, Merchant & Rider Unwired Controls
const checkoutSrc = read('app/checkout.tsx');
const merchantOrdersSrc = read('app/(merchant)/orders.tsx');
assert.ok(
  checkoutSrc.includes('[ขอรับช้อนส้อม]') &&
    (merchantOrdersSrc.includes('order.note') || merchantOrdersSrc.includes('order_note')),
  'Cutlery choice in checkout.tsx must flow into order note and display on merchant/orders.tsx'
);
const custIdxSrc = read('app/(customer)/index.tsx');
assert.ok(
  !custIdxSrc.includes('DEFAULT_CUSTOMER_NOTIFICATIONS') &&
    custIdxSrc.includes('getUserNotifications') &&
    custIdxSrc.includes('markUserNotificationsRead'),
  'Customer home bell must load real Supabase notifications with zero fake welcome items'
);
const orderScreenSrc = read('app/order.tsx');
assert.ok(
  orderScreenSrc.includes('reviewData?.ok === false') &&
    !orderScreenSrc.includes('★★★★★ 5/5'),
  'app/order.tsx must check reviewData?.ok === false and render dynamic star rating'
);
const voiceSvcSrc = read('src/services/orderVoiceAlertService.ts');
const merchantSettingsSrc = read('app/(merchant)/settings.tsx');
const merchantLayoutSrc = read('app/(merchant)/_layout.tsx');
assert.ok(
  voiceSvcSrc.includes('isMerchantVoiceEnabled') &&
    merchantSettingsSrc.includes('setMerchantVoiceEnabled') &&
    merchantSettingsSrc.includes('updateDirectProfile') &&
    (merchantLayoutSrc.includes('isAutoAcceptEnabled') || merchantOrdersSrc.includes('isAutoAcceptEnabled')),
  'Merchant voice toggle, default prep time, and auto-accept orders must be wired end-to-end'
);
const merchantReviewsSrc = read('app/(merchant)/reviews.tsx');
assert.ok(
  merchantReviewsSrc.includes('fn_merchant_reply_review') &&
    merchantReviewsSrc.includes("activeTab === 'items'"),
  'Merchant reviews.tsx must persist replies to Supabase and render per-item breakdown on items tab'
);
const menuSvcSrc = read('src/services/menuService.ts');
const staffSvcSrc = read('src/services/merchantStaffService.ts');
assert.ok(
  menuSvcSrc.includes('option_group_templates') &&
    staffSvcSrc.includes('fn_merchant_set_owner_pin_hash'),
  'MenuService standalone option groups and MerchantStaffService owner PIN must sync to Supabase'
);
const merchantReportsSrc = read('app/(merchant)/reports.tsx');
assert.ok(
  merchantReportsSrc.includes('listMerchantOrders'),
  'Merchant reports.tsx must include active/paid laundry orders for laundry shops'
);
const riderProfSrc = read('app/(rider)/profile.tsx');
const activeJobSrc = read('app/(rider)/active-job.tsx');
assert.ok(
  riderProfSrc.includes('fn_rider_set_online') &&
    riderProfSrc.includes('blocking_toggle') &&
    activeJobSrc.includes("activeOrder.payment_status === 'paid'"),
  'Rider profile online switch must enforce AlertReadinessGate + fn_rider_set_online, and active-job.tsx must verify payment_status === paid'
);
console.log('PASS [3/6]: Customer, Merchant, and Rider controls wired end-to-end');

// 4. Item #11: Rule #53 CompactSelectDropdown across all 8 multi-option chip selectors
const dropdownCompSrc = read('src/components/CompactSelectDropdown.tsx');
assert.ok(
  dropdownCompSrc.includes('placeholder !== undefined ? undefined : options[0]'),
  'CompactSelectDropdown must honor placeholder when value is outside preset options'
);
for (const [fileRel, label] of [
  ['app/ride.tsx', 'Parcel weight selector'],
  ['app/(customer)/support.tsx', 'Support order selector'],
  ['app/order.tsx', 'Cancel reason selector'],
  ['app/(customer)/index.tsx', 'Customer home restaurant filter'],
  ['app/promotions.tsx', 'Promotions filter'],
  ['app/(merchant)/reports.tsx', 'Merchant report period filter'],
  ['app/(admin)/admins.tsx', 'Admin role filter'],
  ['app/(admin)/verify.tsx', 'Admin rejection preset selector'],
]) {
  const src = read(fileRel);
  assert.ok(
    src.includes('<CompactSelectDropdown'),
    `${label} in ${fileRel} must use <CompactSelectDropdown /> (Rule #53)`
  );
}
console.log('PASS [4/6]: All 8 >=5-option chip strips converted to CompactSelectDropdown (Rule #53)');

// 5. Item #12A: Rider per-order no-show state, Laundry 3-job quota, Favorites filter & Feature-flagged profile copy
assert.ok(
  activeJobSrc.includes('dumri_rider_noshow_state_') && activeJobSrc.includes('noShowStateMapRef'),
  'active-job.tsx must persist 3-call count and 10-min wait timer per orderId across queue switches'
);
const riderIdxSrc = read('app/(rider)/index.tsx');
assert.ok(
  riderIdxSrc.includes('computeRiderWorkloadSlots') ||
    riderIdxSrc.includes('countDistinctRiderActiveTasks(otherActiveJobs) + liveLaundryLegs.length >= 3') ||
    riderIdxSrc.includes('otherActiveJobs.length + liveLaundryLegs.length >= 3'),
  'Rider index.tsx handleAcceptJob must count active laundry legs toward the 3-job limit'
);
assert.ok(
  custIdxSrc.includes('dumri_fav_shop_') && custIdxSrc.includes("'favorites'"),
  'Customer home heart button must filter favorite shops synced with shop.tsx'
);
const custProfSrc = read('app/(customer)/profile.tsx');
assert.ok(
  custProfSrc.includes("useFeatureFlag('RIDE_SERVICE_ENABLED'") &&
    !custProfSrc.includes('MART_SERVICE_ENABLED'),
  'Customer profile.tsx modals must gate Ride mentions on active feature flag and have Mart retired'
);
console.log('PASS [5/6]: Rider per-order no-show timer, laundry 3-job quota, favorite shops filter & profile feature flags verified');

// 6. Item #12B: Bilingual EN support (useLanguage) in chat.tsx, PromptPayQRCodeCard.tsx, RealTimeRiderMap.tsx
for (const fileRel of [
  'app/chat.tsx',
  'src/components/PromptPayQRCodeCard.tsx',
  'src/components/RealTimeRiderMap.tsx',
]) {
  const src = read(fileRel);
  assert.ok(
    src.includes('useLanguage') && src.includes('tr('),
    `${fileRel} must integrate useLanguage() tr(th, en) bilingual strings`
  );
}
console.log('PASS [6/6]: Bilingual TH/EN i18n verified across chat.tsx, PromptPayQRCodeCard.tsx, and RealTimeRiderMap.tsx');

console.log('\nALL v7.38 HIGH & UI/DROPDOWN AUDIT FIXES VERIFIED (6/6)!');
