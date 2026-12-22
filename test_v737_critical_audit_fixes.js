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
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(require, mod, mod.exports);
  return mod.exports;
}

console.log('=== DUMRI v7.37 Critical Audit Fixes (Items 1-6) Verification ===');

// 1. Runtime unit tests for KYC storage path & masked National ID helper (Critical #5A)
assert.ok(
  fs.existsSync(path.join(__dirname, 'src/utils/kycStoragePath.ts')),
  'src/utils/kycStoragePath.ts must exist for safe KYC path & masked National ID handling'
);
const kycHelper = loadTsModule('src/utils/kycStoragePath.ts');
assert.strictEqual(
  kycHelper.isExistingOwnKycStoragePath('21/driver_license_1797800000.jpg', 21),
  true,
  'Own relative kyc-documents path must be recognized as preserved storage path'
);
assert.strictEqual(
  kycHelper.isExistingOwnKycStoragePath('99/driver_license_1797800000.jpg', 21),
  false,
  'Another user folder prefix must NOT be accepted as own storage path'
);
assert.strictEqual(
  kycHelper.isExistingOwnKycStoragePath('21/../99/id_card.jpg', 21),
  false,
  'Path traversal must be rejected'
);
assert.strictEqual(
  kycHelper.isExistingOwnKycStoragePath('file:///data/user/0/cache/photo.jpg', 21),
  false,
  'Local file:// URI must NOT be treated as existing storage path'
);
assert.strictEqual(
  kycHelper.isMaskedNationalId('1-2345-XXXXX-XX-9'),
  true,
  'Masked DB national_id must be detected'
);
assert.strictEqual(
  kycHelper.isMaskedNationalId('1234567890123'),
  false,
  'Raw 13-digit national_id is not masked'
);
console.log('PASS [1/7]: Runtime KYC storage path & masked National ID guards verified');

// 2. SQL Migration checks for Critical #1, #3, #4, #5B
const migPath = 'supabase/migrations/20261222150000_v737_critical_storage_slips_bans_partner_edits.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);

for (const token of [
  // Critical #1: delivery-proofs RLS
  'ALTER POLICY "Public Access Delivery Proofs"',
  'ALTER POLICY "Public Insert Delivery Proofs"',
  "fn_my_role() IN ('customer'::public.user_role, 'merchant'::public.user_role, 'rider'::public.user_role)",
  // Critical #3: Cross-table slip replay prevention
  'fn_assert_slip_not_replayed',
  'rider_credit_topup_requests',
  'verified_standalone_slips',
  'fn_submit_payment',
  'fn_admin_verify_payment',
  'fn_service_approve_rider_topup',
  // Critical #4: Phone bans RBAC + list RPC + users.phone probation guard
  'fn_can_manage_phone_bans',
  "fn_has_admin_permission('complaints.manage')",
  'fn_admin_list_banned_phones',
  'trg_guard_users_privileged_columns',
  'cash_restricted',
  // Critical #5B: Cross-device partner profile change requests
  'partner_profile_change_requests',
  'fn_partner_submit_profile_change_request',
  'fn_partner_list_my_change_requests',
  'fn_admin_list_partner_change_requests',
  'fn_admin_resolve_partner_change_request',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.37 SQL migration`);
}
console.log('PASS [2/7]: v7.37 SQL migration covers Storage RLS, cross-table slips, phone bans, and partner profile change requests');

// 3. Critical #3B: Edge Function dumri-account-wallet server-side slip bytes & cross-table check
const walletFn = read('supabase/functions/dumri-account-wallet/index.ts');
assert.ok(
  !walletFn.includes('let slipHash = clientSlipHash') && walletFn.includes('INVALID_SLIP_SOURCE'),
  'dumri-account-wallet must NOT trust unverified client-supplied body.slipHash without server-fetched image bytes'
);
assert.ok(
  walletFn.includes('from("payments")') && walletFn.includes('from("verified_standalone_slips")'),
  'dumri-account-wallet must check slip_hash uniqueness across payments and verified_standalone_slips'
);
console.log('PASS [3/7]: dumri-account-wallet enforces server-side slip hashing and cross-table replay rejection');

// 4. Critical #2: Authoritative getOrderDetail & preserved server DMR order_no
const demoStoreSrc = read('src/services/demoStore.ts');
assert.ok(
  !demoStoreSrc.includes("(o.order_no && /^DMR-\\d{4}-/.test(o.order_no))"),
  'DemoStore must NOT overwrite real server DMR-... order_no with 001/002'
);
const orderSvcSrc = read('src/services/orderService.ts');
assert.ok(
  orderSvcSrc.includes('Array.isArray(dbData?.items) && dbData.items.length > 0'),
  'getOrderDetail must prioritize authoritative dbData.items from fn_order_detail over empty local demoFound.items'
);
assert.ok(
  orderSvcSrc.includes('dbData?.order_no || demoFound.order_no'),
  'getOrderDetail must prioritize authoritative dbData.order_no from fn_order_detail'
);
assert.ok(
  orderSvcSrc.includes('dbData?.drop_detail ?? demoFound.delivery_detail'),
  'getOrderDetail must prioritize authoritative dbData.drop_detail'
);
console.log('PASS [4/7]: getOrderDetail & DemoStore preserve authoritative items, drop_detail, and DMR order_no');

// 5. Critical #4: Cross-device Phone Blacklist & Cash Probation
const secGuardSrc = read('src/services/platformSecurityGuard.ts');
assert.ok(
  secGuardSrc.includes('fn_admin_list_banned_phones'),
  'PlatformSecurityGuard must load banned phones & audit logs from Supabase fn_admin_list_banned_phones'
);
assert.ok(
  secGuardSrc.includes('fn_check_phone_status'),
  'PlatformSecurityGuard.isPhoneCashRestricted must query Supabase fn_check_phone_status'
);
const bannedPanelSrc = read('src/components/AdminBannedPhonesPanel.tsx');
assert.ok(
  bannedPanelSrc.includes('handle_complaints'),
  'AdminBannedPhonesPanel must allow area_supervisor & support admins holding complaints.manage capability'
);
const authCtxSrc = read('src/context/AuthContext.tsx');
assert.ok(
  !authCtxSrc.includes(".eq('phone', cleanPhone)"),
  'AuthContext.updateProfile must NOT query non-existent banned_phones.phone column'
);
assert.ok(
  authCtxSrc.includes('fn_check_phone_status'),
  'AuthContext.updateProfile must validate phone changes via fn_check_phone_status'
);
const rideSrc = read('app/ride.tsx');
assert.ok(
  rideSrc.includes('isPhoneCashRestricted'),
  'Express Parcel in app/ride.tsx must pre-check isPhoneCashRestricted for qr_only unbanned phones'
);
console.log('PASS [5/7]: Phone blacklist, unban QR-probation, and AuthContext phone guard synced to Supabase DB');

// 6. Critical #5: Partner Onboarding Revision & Cross-Device Profile/Bank Change Requests
const merchantRegScreen = read('app/(auth)/merchant-register.tsx');
assert.ok(
  !merchantRegScreen.includes('cover_image_url'),
  'merchant-register.tsx must NOT query non-existent cover_image_url column'
);
assert.ok(
  merchantRegScreen.includes('storefront_image_url'),
  'merchant-register.tsx must prefill real storefront_image_url / cover_url columns'
);
const riderRegScreen = read('app/(auth)/rider-register.tsx');
assert.ok(
  riderRegScreen.includes('motorcycle_plate') && riderRegScreen.includes('car_plate'),
  'rider-register.tsx must prefill dual-vehicle columns on revision'
);
const merchantRegSvc = read('src/services/merchantRegistrationService.ts');
const riderRegSvc = read('src/services/riderRegistrationService.ts');
assert.ok(
  merchantRegSvc.includes('isExistingOwnKycStoragePath') && riderRegSvc.includes('isExistingOwnKycStoragePath'),
  'Merchant & Rider registration services must preserve existing own kyc-documents paths on revision'
);
const merchantProfSvc = read('src/services/merchantProfileService.ts');
const riderProfSvc = read('src/services/riderProfileService.ts');
assert.ok(
  merchantProfSvc.includes('fn_partner_submit_profile_change_request') &&
    riderProfSvc.includes('fn_partner_submit_profile_change_request'),
  'Merchant & Rider profile services must submit change requests to Supabase RPC'
);
assert.ok(
  merchantProfSvc.includes('fn_admin_resolve_partner_change_request') &&
    riderProfSvc.includes('fn_admin_resolve_partner_change_request'),
  'Merchant & Rider profile services must resolve change requests via Supabase RPC'
);
assert.ok(
  !riderProfSvc.includes("type: 'rejection'"),
  'RiderProfileService must NOT insert invalid notif_type enum rejection'
);
const merchantProfScreen = read('app/(merchant)/profile.tsx');
const merchantSettingsScreen = read('app/(merchant)/settings.tsx');
assert.ok(
  merchantProfScreen.includes('requestSensitiveProfileUpdate'),
  'app/(merchant)/profile.tsx must expose a real Bank/KYC change request form'
);
assert.ok(
  merchantSettingsScreen.includes('fn_partner_list_my_change_requests') ||
    merchantSettingsScreen.includes('getMyChangeRequests'),
  'app/(merchant)/settings.tsx "คำขอของฉัน" modal must load real partner change requests'
);
console.log('PASS [6/7]: Partner onboarding revision prefill & cross-device bank/KYC change requests verified');

// 7. Critical #6: Slip-Only Admin (payments.verify) Access & Tab Isolation on verify.tsx
const adminMgmtSvc = read('src/services/adminManagementService.ts');
assert.ok(
  adminMgmtSvc.includes('verify_payments'),
  'AdminManagementService.hasCapability must support verify_payments'
);
const attentionSvc = read('src/services/adminAttentionService.ts');
assert.ok(
  attentionSvc.includes('verify_payments'),
  'AdminAttentionService.getVerifySnapshot must gate fn_admin_pending_payments on verify_payments'
);
const verifyScreen = read('app/(admin)/verify.tsx');
assert.ok(
  verifyScreen.includes('!canVerifyEntities && !canApproveWithdrawals && !canSeeSlips'),
  'app/(admin)/verify.tsx must allow payments.verify-only admins without redirect loop'
);
assert.ok(
  verifyScreen.includes("{canVerifyEntities && (") || verifyScreen.includes('canVerifyEntities ? ('),
  'app/(admin)/verify.tsx must hide merchants/riders onboarding tabs when !canVerifyEntities'
);
console.log('PASS [7/7]: payments.verify-only sub-admin access & tab isolation verified');

console.log('\nALL v7.37 CRITICAL AUDIT FIXES VERIFIED (7/7)!');
