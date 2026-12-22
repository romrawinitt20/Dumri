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
  const stubRequire = (id) => {
    if (id === '@react-native-async-storage/async-storage') {
      return { default: { getItem: async () => null, setItem: async () => {} } };
    }
    if (id === 'expo-notifications') return {};
    if (id === 'react-native') return { Platform: { OS: 'android' } };
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(stubRequire, mod, mod.exports);
  return mod.exports;
}

// 1. Runtime tests for resolveAdminNotificationRoute
const deepLink = loadTsModule('src/utils/notificationDeepLink.ts');
assert.strictEqual(typeof deepLink.resolveAdminNotificationRoute, 'function', 'resolveAdminNotificationRoute must be exported');

assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ event: 'rider_credit_topup_pending' }),
  '/(admin)/ledger?tab=rider_topups',
  'Pending rider topup should route to ledger?tab=rider_topups'
);
assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ event: 'rider_credit_topup_auto_approved' }),
  '/(admin)/ledger?tab=rider_topups',
  'Auto-approved rider topup should route to ledger?tab=rider_topups'
);
assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ event: 'refund_requested' }),
  '/(admin)/ledger?tab=refunds',
  'Refund request should route to ledger?tab=refunds'
);
assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ event: 'sos_created' }),
  '/(admin)/community-sos?tab=sos',
  'SOS alert should route to community-sos?tab=sos'
);
assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ event: 'complaint_created' }),
  '/(admin)/complaints',
  'Complaint event should route to complaints'
);
assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ event: 'merchant_application_submitted' }),
  '/(admin)/verify?tab=merchants',
  'Merchant onboarding event should route to verify?tab=merchants'
);
assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ event: 'rider_application_submitted' }),
  '/(admin)/verify?tab=riders',
  'Rider onboarding event should route to verify?tab=riders'
);
assert.strictEqual(
  deepLink.resolveAdminNotificationRoute({ action_url: '/(admin)/ledger?tab=refunds', event: 'other' }),
  '/(admin)/ledger?tab=refunds',
  'Explicit action_url should take precedence'
);
console.log('PASS [1/7]: resolveAdminNotificationRoute runtime routing checks passed');

// 2. Canonical SQL Migration checks
const mig = read('supabase/migrations/20261222110000_v736_sprint2_admin_alerts_topup_refund_onboarding_complaints_sos_sla.sql');
for (const token of [
  'application_revision_reason',
  'verification_mode',
  'verified_provider',
  'approaching_at',
  'fn_notify_active_admins',
  'REVOKE ALL ON FUNCTION public.fn_notify_active_admins',
  'fn_my_application_status',
  'fn_admin_request_application_revision',
  'fn_link_partner_application',
  'fn_admin_list_refund_requests_v2',
  'fn_customer_request_refund',
  'fn_admin_resolve_refund',
  'fn_complaint_list',
  'fn_complaint_create',
  'fn_complaint_assign',
  'fn_complaint_reply',
  'fn_complaint_resolve',
  'fn_sos_create_incident',
  'fn_sos_expand_radius_if_due',
  'fn_sos_responder_action',
  'fn_sos_cancel_after_call',
  'fn_rider_notify_approaching',
  'fn_admin_send_rider_dispatch',
  'fn_auto_reassign_stale_rider_orders',
  'dumri-rider-sla-reassign-2m',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.36 migration`);
}
console.log('PASS [2/7]: v7.36 SQL migration contains all RPCs, security revokes, and 2-min SLA cron');

// 3. Edge Functions checks
const walletFn = read('supabase/functions/dumri-account-wallet/index.ts');
assert.ok(walletFn.includes('verification_mode'), 'dumri-account-wallet must stamp verification_mode');
assert.ok(walletFn.includes('admin_rider_topup_approved'), 'dumri-account-wallet must notify admins on auto-approved topup');
assert.ok(walletFn.includes('admin_rider_topup_pending'), 'dumri-account-wallet must notify admins on pending topup');
assert.ok(walletFn.includes('todayAmount'), 'dumri-account-wallet must return bank reconciliation summary KPIs');
assert.ok(walletFn.includes('reviewer_name'), 'dumri-account-wallet must resolve reviewer_name');

const pushFn = read('supabase/functions/dumri-send-push/index.ts');
for (const ev of ['rider_topup_approved', 'rider_topup_rejected', 'rider_sla_reassigned', 'rider_approaching', 'admin_dispatch']) {
  assert.ok(pushFn.includes(ev), `dumri-send-push missing non-siren event "${ev}"`);
}
console.log('PASS [3/7]: Edge Functions (dumri-account-wallet & dumri-send-push) verified');

// 4. Upgraded Core Client Services
const adminNotifSvc = read('src/services/adminNotificationService.ts');
assert.ok(adminNotifSvc.includes('rider_credit_topup'), 'AdminNotificationService must support rider_credit_topup');
assert.ok(adminNotifSvc.includes(".from('notifications')"), 'AdminNotificationService must load real Supabase notifications');

const complaintSvc = read('src/services/complaintService.ts');
for (const rpc of ['fn_complaint_list', 'fn_complaint_create', 'fn_complaint_assign', 'fn_complaint_reply', 'fn_complaint_resolve']) {
  assert.ok(complaintSvc.includes(rpc), `ComplaintService must call ${rpc}`);
}

const fleetSvc = read('src/services/fleetService.ts');
assert.ok(fleetSvc.includes('fn_admin_send_rider_dispatch'), 'FleetService must call fn_admin_send_rider_dispatch');

const orderSvc = read('src/services/orderService.ts');
assert.ok(orderSvc.includes('fn_admin_list_refund_requests_v2'), 'orderService must expose fn_admin_list_refund_requests_v2');
assert.ok(orderSvc.includes('fn_admin_resolve_refund'), 'orderService must expose fn_admin_resolve_refund');

const riderWalletSvc = read('src/services/riderCreditWalletService.ts');
assert.ok(riderWalletSvc.includes('listTopupHistory'), 'RiderCreditWalletService must expose listTopupHistory');

const notifSvc = read('src/services/notificationService.ts');
assert.ok(notifSvc.includes(".from('notifications')"), 'notificationService.getUserNotifications must query Supabase notifications');
console.log('PASS [4/7]: All 6 core client services upgraded to Supabase DB-first');

// 5. Admin Layout, Ledger (Top-Up History + Refund Queue), Dashboard & Community SOS
const adminLayout = read('app/(admin)/_layout.tsx');
assert.ok(adminLayout.includes('resolveAdminNotificationRoute'), 'Admin layout must handle admin notification deep links');
assert.ok(adminLayout.includes('registerDevicePushToken'), 'Admin layout must register push token');
assert.ok(adminLayout.includes('pendingLedgerActionCount'), 'Admin layout must show badge for pending ledger actions');

const adminLedger = read('app/(admin)/ledger.tsx');
assert.ok(adminLedger.includes('useLocalSearchParams'), 'Admin ledger must support ?tab= deep links');
assert.ok(adminLedger.includes("activeSubTab === 'refunds'"), 'Admin ledger must include refunds sub-tab');
assert.ok(adminLedger.includes('listTopupHistory'), 'Admin ledger must load incoming topup transfer history');
assert.ok(adminLedger.includes('resolveAdminRefundRequest'), 'Admin ledger must resolve customer refund requests');
assert.ok(adminLedger.includes('CompactSelectDropdown'), 'Admin ledger must use CompactSelectDropdown for period pickers (Rule #53)');
assert.ok(adminLedger.includes('selectedTopupReceipt'), 'Admin ledger must include topup receipt + slip modal');

const adminIndex = read('app/(admin)/index.tsx');
assert.ok(adminIndex.includes('openSosCount'), 'Admin dashboard must surface live SOS alert banner');
assert.ok(adminIndex.includes('pendingTopupsCount'), 'Admin dashboard must surface pending topup badge');
assert.ok(adminIndex.includes('pendingRefundsCount'), 'Admin dashboard must surface pending refund badge');

const adminSos = read('app/(admin)/community-sos.tsx');
assert.ok(adminSos.includes('handleSosResponderAction'), 'Admin community-sos must expose Accept/Arrive/Resolve controls');
assert.ok(adminSos.includes('previewPhotoUrl'), 'Admin community-sos must preview SOS scene photo');
console.log('PASS [5/7]: Admin central alerts, ledger topup history, refund queue, and SOS controls verified');

// 6. Complaints Evidence, Closed Lock, Dropdowns & Zero Fake Reporter Fallback
const adminComplaints = read('app/(admin)/complaints.tsx');
assert.ok(adminComplaints.includes('previewEvidenceImage'), 'Admin complaints must display evidence photos with zoom');
assert.ok(adminComplaints.includes('CompactSelectDropdown'), 'Admin complaints must use CompactSelectDropdown for category (Rule #53)');

const customerSupport = read('app/(customer)/support.tsx');
assert.ok(customerSupport.includes('handlePickEvidencePhoto'), 'Customer support must allow evidence photo upload');
assert.ok(customerSupport.includes('CompactSelectDropdown'), 'Customer support must use CompactSelectDropdown for 8 categories (Rule #53)');
assert.ok(customerSupport.includes('.filter((m) => !m.is_internal)'), 'Customer support must hide internal admin notes');
assert.ok(customerSupport.includes("['resolved', 'rejected', 'closed'].includes(selectedTicket.status)"), 'Customer support must lock replies on closed tickets');

const reportModal = read('src/components/ReportIssueModal.tsx');
assert.ok(!reportModal.includes("reporterRole === 'merchant' ? 2"), 'ReportIssueModal must not hardcode fake reporterId 2/3/7');
assert.ok(reportModal.includes('CompactSelectDropdown'), 'ReportIssueModal must use CompactSelectDropdown (Rule #53)');
assert.ok(reportModal.includes('handlePickEvidence'), 'ReportIssueModal must allow evidence photo attachment');
console.log('PASS [6/7]: Complaints photo evidence, dropdowns, closed-case lock, and auth guard verified');

// 7. Customer Order Refund Status, Pending Approval + Revision Prefill, Map Isolation, SOS GPS Sync, Rider Approaching/SLA
const orderScreen = read('app/order.tsx');
assert.ok(orderScreen.includes("refundStatus === 'requested'"), 'app/order.tsx must recognize requested refund status');

const pendingApproval = read('app/pending-approval.tsx');
assert.ok(pendingApproval.includes('fn_my_application_status'), 'pending-approval.tsx must call fn_my_application_status');
assert.ok(pendingApproval.includes('registerDevicePushToken'), 'pending-approval.tsx must register push token for approval alerts');

const merchantReg = read('app/(auth)/merchant-register.tsx');
assert.ok(merchantReg.includes('fn_my_application_status'), 'merchant-register.tsx must load revision reason and prefill profile');

const riderReg = read('app/(auth)/rider-register.tsx');
assert.ok(riderReg.includes('fn_my_application_status'), 'rider-register.tsx must load revision reason and prefill profile');

const riderMap = read('src/components/RealTimeRiderMap.tsx');
assert.ok(riderMap.includes(".eq('rider_id', expectedRiderId)"), 'RealTimeRiderMap must filter rider_locations by rider_id');

const sosScreen = read('app/sos.tsx');
assert.ok(sosScreen.includes('hasManuallyMovedPinRef'), 'app/sos.tsx must sync live GPS until user manually drags pin');

const activeJob = read('app/(rider)/active-job.tsx');
assert.ok(activeJob.includes("fn_rider_notify_approaching"), 'active-job.tsx must call fn_rider_notify_approaching');
assert.ok(!activeJob.includes('slaTimeElapsedMinutes'), 'active-job.tsx must remove dead hardcoded slaTimeElapsedMinutes=2.5');
console.log('PASS [7/7]: Order refund status, onboarding revision prefill, map isolation, SOS GPS sync, and rider approaching/SLA verified');

console.log('\nALL v7.36 SPRINT 2 VERIFICATION CHECKS PASSED (7/7)!');
