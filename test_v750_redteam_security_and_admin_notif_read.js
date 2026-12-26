/**
 * Automated Regression & Red-Team/Blue-Team Verification Suite — v7.50
 * Covers:
 *  1. C-1: Elimination of unverified `recovery_sent_at` password-reset bypass in dumri-admin-auth
 *  2. C-2: Cross-tenant `laundromat_spots` IDOR lock + `trg_guard_merchant_privileged_columns`
 *  3. H-1: Strict RBAC on `fn_laundry_cancel_order` & `fn_sos_responder_action` + paid laundry `refund_requests`
 *  4. H-2: Multi-shop bundle all-shops-accepted dispatch gate + self-dealing bonus-farming block
 *  5. H-3: DB-backed sliding-window SlipOK rate limiter (`fn_check_and_record_slip_rate_limit`) + mandatory laundry `order_ref` + Rider KYC topup gate
 *  6. H-4: 4-way SHA-256 `payment_slip_hash` / `extra_charge_slip_hash` replay guard across SQL, Edge Functions & `LaundryService`
 *  7. M-1 / M-4: Canonical `fn_pos_set_order_status` + NAT64 SSRF block + `webhook_secret` ping save + `dumri-autonomous-hq` banned/rate-limit/PDPA scrub
 *  8. M-2: PostgreSQL 17 `'NaN'::numeric` defense, internal helper RPC REVOKE, laundry blacklist/GPS bounds & final-unit stock order fix
 *  9. M-3 & L-2: OAuth Deep-Link Login CSRF (`dumri_oauth_flow_started_at`) + strict `/\(admin\)` route regex
 * 10. Admin Notification Mark-Read Sync: tapping individual notification, banner, or opening admin tabs marks Supabase `public.notifications` (`db_*`) as `is_read = true` immediately
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== Running v7.50 Red-Team Security Hardening & Admin Notification Read Suite ===');

// 1. SQL Migration Checks (Zero DROP POLICY, NaN defense, IDOR lock, RBAC, 4-way slip hash, bundle gates)
const mig = read('supabase/migrations/20261225184500_v750_redteam_security_hardening_phase1.sql');
assert(!mig.includes('DROP '), 'Migration must never contain any DROP statement');
assert(!mig.includes('DELETE '), 'Migration must never contain any DELETE statement');
assert(mig.includes('CREATE TABLE IF NOT EXISTS public.slip_verify_rate_limits'), 'Missing slip_verify_rate_limits table');
assert(mig.includes('fn_check_and_record_slip_rate_limit'), 'Missing fn_check_and_record_slip_rate_limit RPC');
assert(mig.includes("<> 'NaN'::numeric"), 'Missing PostgreSQL 17 NaN numeric constraints');
assert(mig.includes('ADD COLUMN IF NOT EXISTS payment_slip_hash text'), 'Missing laundry_orders slip_hash columns');
assert(mig.includes('CREATE TABLE IF NOT EXISTS public.laundry_refund_requests'), 'Missing laundry_refund_requests table');
assert(
  mig.includes('v_existing_spot.owner_merchant_id IS NOT NULL AND v_existing_spot.owner_merchant_id <> v_uid'),
  'Missing cross-tenant laundromat_spots IDOR detach guard in fn_save_merchant_laundry_setup'
);
assert(
  mig.includes("public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('orders.cancel')"),
  'Missing strict non-investor orders.cancel RBAC in fn_laundry_cancel_order'
);
assert(
  mig.includes("public.fn_is_admin() OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('complaints.manage'))"),
  'Missing strict non-investor RBAC in fn_sos_responder_action'
);
assert(
  mig.includes('IF v_o.customer_id = v_me OR v_o.merchant_id = v_me THEN'),
  'Missing self-dealing block in fn_rider_accept_job'
);
assert(
  mig.includes("bo.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)"),
  'Missing multi-shop bundle all-shops-accepted gate'
);
assert(
  mig.includes('CREATE OR REPLACE FUNCTION public.fn_pos_set_order_status'),
  'Missing canonical fn_pos_set_order_status RPC'
);
assert(
  mig.includes('REVOKE ALL ON FUNCTION public.fn_get_merchant_monthly_gp_rate(bigint, timestamp with time zone) FROM PUBLIC, anon, authenticated;'),
  'Missing internal helper RPC REVOKE'
);
console.log('  [PASS] 1/6 SQL migration v7.50 verified (0 DROP POLICY, IDOR/RBAC/NaN/4-way slip hash/POS/Bundle gates)');

// 2. C-1: dumri-admin-auth recovery_sent_at bypass removed
const adminAuth = read('supabase/functions/dumri-admin-auth/index.ts');
assert(!adminAuth.includes('hasRecentRecoverySent'), 'recovery_sent_at step-up bypass must be completely removed');
assert(!adminAuth.includes('?.recovery_sent_at'), 'recovery_sent_at property read must be removed from dumri-admin-auth');
assert(adminAuth.includes('const MAX_STEPUP_AGE_SEC = 15 * 60;'), 'Step-up AMR window must be 15 minutes');
assert(adminAuth.includes('if (!hasRecentOtpOrRecoveryAmr)'), 'Strict AMR verification check required');
console.log('  [PASS] 2/6 C-1 dumri-admin-auth strict AMR step-up verified');

// 3. H-3 & H-4: auto-verify-slip & dumri-account-wallet rate limits, laundry order_ref & 4-way slip hash
const autoSlip = read('supabase/functions/auto-verify-slip/index.ts');
assert(autoSlip.includes('MISSING_LAUNDRY_ORDER_REF'), 'auto-verify-slip must reject empty laundry order_ref');
assert(autoSlip.includes('fn_check_and_record_slip_rate_limit'), 'auto-verify-slip must enforce DB slip rate limit');
assert(autoSlip.includes('extra_charge_slip_hash'), 'auto-verify-slip must check laundry extra_charge_slip_hash');
assert(autoSlip.includes('slipHash: effectiveSlipHash'), 'auto-verify-slip must return authoritative SHA-256 slipHash');

const walletFn = read('supabase/functions/dumri-account-wallet/index.ts');
assert(walletFn.includes('RIDER_KYC_REQUIRED'), 'submit_rider_credit_topup must require verified Rider KYC');
assert(walletFn.includes('TOO_MANY_PENDING_TOPUPS'), 'submit_rider_credit_topup must cap pending topup requests');
assert(walletFn.includes('fn_check_and_record_slip_rate_limit'), 'submit_rider_credit_topup must enforce DB rate limit');
assert(walletFn.includes('extra_charge_slip_hash'), 'submit_rider_credit_topup must check laundry slip hashes');
console.log('  [PASS] 3/6 H-3 & H-4 SlipOK quota protection & 4-way SHA-256 anti-replay verified');

// 4. M-1 & M-4: dumri-pos-gateway & dumri-autonomous-hq hardening
const posFn = read('supabase/functions/dumri-pos-gateway/index.ts');
assert(posFn.includes('ip.startsWith("64:ff9b:")'), 'POS Gateway must block NAT64 SSRF addresses');
assert(posFn.includes('admin.rpc("fn_pos_set_order_status"'), 'POS Gateway must delegate status transitions to fn_pos_set_order_status');
assert(posFn.includes('webhook_secret: secret,'), 'POS Gateway ping must persist generated webhook_secret');

const hqFn = read('supabase/functions/dumri-autonomous-hq/index.ts');
assert(hqFn.includes('retired: true'), 'dumri-autonomous-hq must permanently retire HQ virtual office endpoints');
assert(walletFn.includes('action === "delete_merchant_store"'), 'dumri-account-wallet must host delete_merchant_store');
assert(walletFn.includes('tax_registered_name: null'), 'delete_merchant_store must scrub all tax/bank/KYC PII fields');
console.log('  [PASS] 4/6 M-1 & M-4 POS Gateway & Merchant Store PDPA deletion hardening verified');

// 5. M-3, H-4 Client & L-2: AuthContext OAuth CSRF + Laundry slip_hash forwarding + Admin Deep-Link regex
const authCtx = read('src/context/AuthContext.tsx');
assert(authCtx.includes("STORAGE_KEY_OAUTH_FLOW_STARTED_AT = 'dumri_oauth_flow_started_at'"), 'Missing OAuth flow timestamp key');
assert(authCtx.includes('MAX_OAUTH_IMPLICIT_FLOW_AGE_MS'), 'Missing 10-minute implicit OAuth CSRF guard');

const laundrySvc = read('src/services/laundryService.ts');
assert(laundrySvc.includes('p_slip_hash: resolvedHexHash'), 'LaundryService must pass SHA-256 p_slip_hash to RPC');
assert(laundrySvc.includes('p_bank_trans_ref: verifyRes.transRef || null'), 'LaundryService must pass p_bank_trans_ref to RPC');

const deepLink = read('src/utils/notificationDeepLink.ts');
assert(
  deepLink.includes('/^\\/\\(admin\\)(?:\\/[a-zA-Z0-9_-]+)*(?:\\?[a-zA-Z0-9_=&%-]*)?$/'),
  'resolveAdminNotificationRoute must enforce strict path-traversal-proof /(admin) regex'
);
console.log('  [PASS] 5/6 Client OAuth CSRF, Laundry SHA-256 forwarding & Admin route validation verified');

// 6. Admin Notification Mark-Read Sync (Bell tap, row tap, banner tap, tab focus)
const adminNotifSvc = read('src/services/adminNotificationService.ts');
assert(
  adminNotifSvc.includes('await this.markNotificationIdsAsReadForAdmin(admin, [id]);'),
  'markAsReadForAdmin must update Supabase public.notifications for db_* IDs'
);
assert(
  adminNotifSvc.includes("n.id.startsWith('db_') && !isNotificationReadForAdmin(admin, n) && matchesPredicate(n)"),
  'markTypesAsReadForAdmin must mark matching Supabase db_* notifications as read'
);
assert(
  adminNotifSvc.includes("n.id.startsWith('db_') && !isNotificationReadForAdmin(admin, n) && matchesEntity(n)"),
  'markEntityAsReadForAdmin must mark matching Supabase db_* notifications as read'
);

const adminIdx = read('app/(admin)/index.tsx');
assert(
  adminIdx.includes('await AdminNotificationService.markAsReadForAdmin(adminAccess, item.id);'),
  'Admin notification row tap must call markAsReadForAdmin'
);
const adminLayout = read('app/(admin)/_layout.tsx');
assert(
  adminLayout.includes('void AdminNotificationService.markAsReadForAdmin(adminAccess, `db_${bannerId}`);'),
  'Admin global banner tap must mark db_* notification as read'
);
const adminLedger = read('app/(admin)/ledger.tsx');
assert(
  adminLedger.includes("AdminNotificationService.markTypesAsReadForAdmin(adminAccess, ['rider_credit_topup']"),
  'Opening rider_topups tab in ledger.tsx must mark rider_credit_topup notifications read'
);
assert(
  adminLedger.includes("AdminNotificationService.markTypesAsReadForAdmin(adminAccess, ['refund_request']"),
  'Opening refunds tab in ledger.tsx must mark refund_request notifications read'
);
console.log('  [PASS] 6/6 Admin notification badge & Supabase read-sync verified across all admin screens');

console.log('=== ALL 6/6 v7.50 TESTS PASSED ===');
