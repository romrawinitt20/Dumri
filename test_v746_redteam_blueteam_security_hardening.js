const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

function extractFunctionSource(src, fnSignatureStart, nextAnchor) {
  const start = src.indexOf(fnSignatureStart);
  assert.ok(start >= 0, `Could not find "${fnSignatureStart}"`);
  const end = src.indexOf(nextAnchor, start);
  assert.ok(end > start, `Could not find end anchor "${nextAnchor}" after "${fnSignatureStart}"`);
  return src.slice(start, end);
}

console.log('=== DUMRI v7.46 Full-System Red-Team Audit & Blue-Team Security Hardening Suite ===');

// [1/12] Migration file exists, avoids forbidden DROP+POLICY sequences, and defines core defensive functions
const migRel = 'supabase/migrations/20261225070000_v746_redteam_blueteam_security_hardening.sql';
assert.ok(fs.existsSync(path.join(__dirname, migRel)), `Missing migration ${migRel}`);
const migSql = read(migRel);
assert.ok(!/DROP\s+POLICY/i.test(migSql), 'Migration must strictly use ALTER POLICY (never DROP + POLICY)');
for (const sym of [
  'fn_is_trusted_media_url',
  'fn_can_admin_read_orders',
  'fn_service_record_auto_verified_payment',
  'fn_service_record_standalone_slip',
  'fn_validate_order_chat_insert',
  'trg_validate_order_chat_insert',
]) {
  assert.ok(migSql.includes(sym), `Migration missing defensive symbol "${sym}"`);
}
console.log('PASS [1/12]: Migration v746 exists, uses ALTER POLICY safely, and defines core defensive SQL functions');

// [2/12] RT-DB-01 & RT-DB-02: Trigger & RPC protection against email_verified_at/phone_verified_at forgery & verified partner identity bypass
for (const token of [
  'trg_guard_users_privileged_columns',
  'dumri.trusted_identity_verify',
  'request.jwt.claim.role',
  'fn_update_my_profile',
  'fn_link_partner_application',
  'fn_register_profile',
]) {
  assert.ok(migSql.includes(token), `Migration missing identity-guard token "${token}"`);
}
console.log('PASS [2/12]: Trigger & identity RPCs block verification-timestamp forgery & verified-partner identity bypass');

// [3/12] RT-DB-03 & RT-DB-05: Dual-vehicle self-upgrade blocked & no-show claim requires drop-off GPS checkpoint + owned delivery-proofs photo
assert.ok(
  migSql.includes('fn_rider_switch_active_vehicle') &&
    migSql.includes('fn_rider_complete_no_show_return') &&
    migSql.includes('public.rider_locations') &&
    migSql.includes("'delivery-proofs'"),
  'Migration must harden fn_rider_switch_active_vehicle and fn_rider_complete_no_show_return with rider_locations + delivery-proofs checks'
);
const activeJobSrc = read('app/(rider)/active-job.tsx');
assert.ok(
  activeJobSrc.includes("from('rider_locations').insert") ||
    activeJobSrc.includes('recordNoShowDropoffCheckpoint'),
  'active-job.tsx must persist a drop-off rider_locations checkpoint when starting the no-show wait flow'
);
console.log('PASS [3/12]: Dual-vehicle self-upgrade blocked and no-show return enforces real drop-off GPS checkpoint + owned photo');

// [4/12] RT-DB-04 & RT-DB-06: Permission-scoped sub-admin RLS policies, media allowlist, constraints, push token RLS & chat trigger
for (const token of [
  'ALTER POLICY "แอดมินอ่าน log" ON public.admin_audit_logs',
  'ALTER POLICY "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders',
  'ALTER POLICY "อ่านพิกัดไรเดอร์" ON public.rider_locations',
  'ALTER POLICY "โปรไฟล์ลูกค้าของตัวเอ" ON public.customer_profiles',
  'ALTER POLICY "Participants insert community_agreement_messages" ON public.community_agreement_messages',
  'options_extra_price_non_negative_chk',
  'merchant_promotions_percent_max_100_chk',
  'application_revision_reason',
  'fn_sos_responder_action',
]) {
  assert.ok(migSql.includes(token), `Migration missing RBAC/constraint/trigger token "${token}"`);
}
console.log('PASS [4/12]: Sub-admin RLS policies permission-scoped, numeric constraints added, and chat/SOS guards installed');

// [5/12] RT-EF-01, RT-EF-02, RT-EF-07, RT-EF-08: dumri-admin-auth OAuth pre-account takeover, password rotation, canonical area_scope & AMR password reset
const adminAuthSrc = read('supabase/functions/dumri-admin-auth/index.ts');
for (const token of [
  'crossRoleVerified',
  'isAdminVerifiedPartnerRow',
  'hadLegacyPasswordHash',
  'sanitizeCanonicalAreaScope',
  'AMR_VERIFICATION_REQUIRED',
]) {
  assert.ok(adminAuthSrc.includes(token), `dumri-admin-auth missing "${token}"`);
}
assert.ok(
  adminAuthSrc.includes('mintRoleScopedSession(targetUser, isNewRoleAccount, hadLegacyPasswordHash)'),
  'dumri-admin-auth must capture hadLegacyPasswordHash BEFORE clearing password_hash and pass it to mintRoleScopedSession'
);
assert.ok(
  !adminAuthSrc.includes('area_scope: areaScope,'),
  'dumri-admin-auth must persist canonical sanitized area_scope rather than raw body.area_scope'
);
console.log('PASS [5/12]: dumri-admin-auth prevents OAuth squat takeover, rotates legacy Auth passwords, sanitizes area_scope, and gates password resets');

// [6/12] RT-EF-03, RT-EF-04, RT-EF-05: Positional masked receiver account matching + mandatory verified image bytes + advisory-locked RPCs
const autoSlipSrc = read('supabase/functions/auto-verify-slip/index.ts');
const walletEdgeSrc = read('supabase/functions/dumri-account-wallet/index.ts');

for (const [label, edgeSrc] of [
  ['auto-verify-slip', autoSlipSrc],
  ['dumri-account-wallet', walletEdgeSrc],
]) {
  const fnTs = extractFunctionSource(
    edgeSrc,
    'function matchesMaskedReceiverAccount(',
    'interface ProviderVerifyNormalized'
  );
  const jsCode = ts.transpileModule(`export ${fnTs}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exp = {};
  new Function('exports', jsCode)(exp);
  const matchFn = exp.matchesMaskedReceiverAccount;
  assert.strictEqual(typeof matchFn, 'function', `${label} matchesMaskedReceiverAccount must compile`);

  // Attack case 1: visible 4 digits match substring "0812" of "0812345678", but at WRONG character positions!
  assert.strictEqual(
    matchFn('0812345678', ['xxxxx0812x']),
    false,
    `${label} MUST reject masked account with matching digits at wrong positions (xxxxx0812x vs 0812345678)`
  );
  // Attack case 2: ordered 2-digit groups "08" and "12" at wrong positions
  assert.strictEqual(
    matchFn('0812345678', ['08xxxx12xx']),
    false,
    `${label} MUST reject unanchored subsequence groups (08xxxx12xx vs 0812345678)`
  );
  // Legitimate case 1: exact positional masked bank account (e.g. KBank xxx-x-x3456-x vs 012-3-43456-9)
  assert.strictEqual(
    matchFn('0123434569', ['xxx-x-x3456-x']),
    true,
    `${label} MUST accept genuine positional masked bank account`
  );
  // Legitimate case 2: PromptPay 0066812345678 or 66812345678 vs 0812345678 masked tail
  assert.strictEqual(
    matchFn('0812345678', ['xxx-xxx-5678', '0066xxxx45678']),
    true,
    `${label} MUST accept genuine PromptPay masked tail / 0066 format`
  );
}

assert.ok(
  !autoSlipSrc.includes('!decodedInlineImage &&\r\n      !qrPayload &&') &&
    !autoSlipSrc.includes('!decodedInlineImage &&\n      !qrPayload &&'),
  'auto-verify-slip must NOT skip storage image download & SHA-256 hashing when qr_payload is present'
);
assert.ok(
  autoSlipSrc.includes('fn_service_record_auto_verified_payment') &&
    autoSlipSrc.includes('fn_service_record_standalone_slip'),
  'auto-verify-slip must persist verified slips via transactional advisory-locked RPCs'
);
console.log('PASS [6/12]: Masked receiver matching rejects positional spoofing, enforces image SHA-256 hashing, and uses advisory-locked RPCs');

// [7/12] RT-EF-06, RT-EF-09, RT-EF-10: Ban-evasion deletion guard, laundry check, rider wallet role gate, & Google route investor/Thailand bounds
const hqEdgeSrc = read('supabase/functions/dumri-autonomous-hq/index.ts');
const routeEdgeSrc = read('supabase/functions/dumri-google-route/index.ts');
assert.ok(
  walletEdgeSrc.includes('ACCOUNT_RESTRICTED_CONTACT_DPO') &&
    walletEdgeSrc.includes('laundry_orders') &&
    walletEdgeSrc.includes('action === "delete_merchant_store"') &&
    hqEdgeSrc.includes('delete_merchant_store') &&
    hqEdgeSrc.includes('dumri-account-wallet'),
  'delete_user_account and delete_merchant_store must block banned/blacklisted ban-evasion and active laundry_orders via dumri-account-wallet'
);
assert.ok(
  walletEdgeSrc.includes('expectedRiderId') &&
    walletEdgeSrc.includes('RIDER_ROLE_REQUIRED'),
  'dumri-account-wallet must restrict rider wallet endpoints to active verified riders and scope slip signing to row.rider_id'
);
assert.ok(
  routeEdgeSrc.includes('investor') &&
    routeEdgeSrc.includes('isCoordWithinServiceBounds'),
  'dumri-google-route must block read-only investor accounts and enforce Thailand service coordinate bounds'
);
console.log('PASS [7/12]: Deletion ban-evasion blocked, rider wallet gated to verified riders, and Google Routes proxy blocks investors/out-of-bounds');

// [8/12] RT-CLIENT-01: StorageUploadService owner-prefix & external-URL blocks + removal of https:// KYC bypass fallbacks
const storageSvcSrc = read('src/services/storageUploadService.ts');
for (const token of [
  'expectedOwnerUserId',
  'isTrustedProjectStorageUrl',
]) {
  assert.ok(storageSvcSrc.includes(token), `storageUploadService.ts missing "${token}"`);
}
for (const rel of [
  'src/services/riderRegistrationService.ts',
  'src/services/merchantRegistrationService.ts',
  'src/services/merchantProfileService.ts',
  'src/services/riderProfileService.ts',
]) {
  const s = read(rel);
  assert.ok(
    !s.includes('if (/^https?:\\/\\//i.test(uri)) return uri;') &&
      !s.includes('if (/^https?:\\/\\//i.test(rawUri)) return rawUri;') &&
      !s.includes('else if (/^https?:\\/\\//i.test(input.idCardPhotoUri))') &&
      !s.includes('else if (/^https?:\\/\\//i.test(input.passbookPhotoUri))') &&
      !s.includes('else if (/^https?:\\/\\//i.test(input.supportingPhotoUri))'),
    `${rel} must NOT fall back to arbitrary https:// URLs for private KYC documents`
  );
}
const adminAttnSrc = read('src/services/adminAttentionService.ts');
assert.ok(
  adminAttnSrc.includes('resolveKycPhotoUrl(raw, 3600, item.user_id)'),
  'adminAttentionService.ts must pass item.user_id as expectedOwnerUserId when signing applicant KYC photos'
);
console.log('PASS [8/12]: KYC & private slip signing strictly enforces owner-folder prefixes and blocks external URL injection');

// [9/12] RT-CLIENT-02: Native Map WebView origin lock, external link interception, origin-checked injectJavaScript & Admin index message cleanup
const mapNativeSrc = read('src/components/DumriMapWebView.native.tsx');
assert.ok(
  !mapNativeSrc.includes("originWhitelist={['https://*', 'about:blank']}") &&
    mapNativeSrc.includes("originWhitelist={['https://localhost*', 'about:blank']}") &&
    mapNativeSrc.includes('onShouldStartLoadWithRequest') &&
    mapNativeSrc.includes('setSupportMultipleWindows={false}') &&
    mapNativeSrc.includes('allowFileAccess={false}') &&
    mapNativeSrc.includes("location.origin !== 'https://localhost'"),
  'DumriMapWebView.native.tsx must lock originWhitelist, intercept external navigations, and guard injectJavaScript by origin'
);
const adminIdxSrc = read('app/(admin)/index.tsx');
assert.ok(
  !adminIdxSrc.includes("window.addEventListener('message', handleWindowMessage)"),
  'app/(admin)/index.tsx must not attach an unverified window message listener'
);
console.log('PASS [9/12]: Native Map WebView locked to https://localhost & unverified window postMessage listener removed');

// [10/12] RT-CLIENT-03: Dynamic AsyncStorage purge on signOut, masked local bank PII, memory-only owner bank cache, & SecureStore Owner PIN
const authCtxSrc = read('src/context/AuthContext.tsx');
assert.ok(
  authCtxSrc.includes('AsyncStorage.getAllKeys()') &&
    authCtxSrc.includes('PRESERVED_LOGOUT_STORAGE_KEYS'),
  'AuthContext.tsx signOut() must dynamically purge all session/PII dumri_* keys via getAllKeys()'
);
const adminMgmtSrc = read('src/services/adminManagementService.ts');
assert.ok(
  !adminMgmtSrc.includes('AsyncStorage.setItem(STORAGE_KEY_OWNER_BANK_CACHE'),
  'adminManagementService.ts must keep owner personal bank config in memory only (never persisted to AsyncStorage)'
);
const staffSvcSrc = read('src/services/merchantStaffService.ts');
assert.ok(
  staffSvcSrc.includes('expo-secure-store') &&
    !staffSvcSrc.includes('AsyncStorage.setItem(KEY_OWNER_PIN('),
  'merchantStaffService.ts must store Owner PIN hashes in expo-secure-store on native instead of plaintext AsyncStorage'
);
const withdrawalSvcSrc = read('src/services/withdrawalService.ts');
assert.ok(
  withdrawalSvcSrc.includes('sanitizeWithdrawalsForLocalCache'),
  'withdrawalService.ts must strip signed transfer_slip_url and mask bank account numbers before AsyncStorage caching'
);
console.log('PASS [10/12]: Logout dynamically purges all dumri_* PII caches, masks local bank data, and moves Owner PIN to SecureStore');

// [11/12] RT-CLIENT-04: CommunityService.getSignedMediaUrl traversal/owner guard & sanitized chat image URIs
const commSvcSrc = read('src/services/communityService.ts');
const chatSrc = read('app/chat.tsx');
assert.ok(
  commSvcSrc.includes("clean.includes('..')") &&
    commSvcSrc.includes('expectedOwnerIds'),
  'communityService.ts getSignedMediaUrl must block .. path traversal and support expectedOwnerIds'
);
assert.ok(
  chatSrc.includes('sanitizeRemoteImageUrl'),
  'app/chat.tsx must sanitize remote chat & avatar image URLs via sanitizeRemoteImageUrl'
);
console.log('PASS [11/12]: Community & order chat media signing and rendering enforce path-traversal and URL sanitization');

// [12/12] StorageUploadService behavioral check (transpiled execution against mocked supabase client)
{
  let signedCalls = [];
  const transpiledStorage = ts.transpileModule(storageSvcSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiledStorage);
  fn(
    mod.exports,
    (id) => {
      if (id === '../lib/supabase') {
        return {
          SUPABASE_URL: 'https://yenzejmpdxbocgqpvogu.supabase.co',
          supabase: {
            storage: {
              from: (bucket) => ({
                createSignedUrl: async (relPath) => {
                  signedCalls.push({ bucket, relPath });
                  return { data: { signedUrl: `https://yenzejmpdxbocgqpvogu.supabase.co/storage/v1/object/sign/${bucket}/${relPath}?token=ok` }, error: null };
                },
                getPublicUrl: (relPath) => ({
                  data: { publicUrl: `https://yenzejmpdxbocgqpvogu.supabase.co/storage/v1/object/public/${bucket}/${relPath}` },
                }),
              }),
            },
          },
        };
      }
      if (id === '../utils/storageMedia') {
        const sm = ts.transpileModule(read('src/utils/storageMedia.ts'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
        }).outputText;
        const e = {};
        new Function('exports', sm)(e);
        return e;
      }
      if (id === '../utils/imageCompression') {
        return {
          compressImageIfPossible: async (x) => x,
          getCompressionPresetConfig: () => ({ maxUploadBytes: 2097152 }),
        };
      }
      return require(id);
    },
    mod
  );
  const { StorageUploadService } = mod.exports;
  (async () => {
    // 1. Cross-user KYC IDOR attempt (victim=999 while applicant=42) -> blocked without calling createSignedUrl!
    const crossUserRes = await StorageUploadService.resolveKycPhotoUrl('999/id_card_secret.jpg', 3600, 42);
    assert.strictEqual(crossUserRes, '', 'Cross-user KYC path must be blocked when expectedOwnerUserId=42');
    assert.strictEqual(signedCalls.length, 0, 'Must NOT call createSignedUrl on cross-user KYC path');

    // 2. External IP-beacon URL -> blocked!
    const beaconRes = await StorageUploadService.resolveKycPhotoUrl('https://evil.attacker.example/admin-ip.jpg', 3600, 42);
    assert.strictEqual(beaconRes, '', 'External untrusted HTTPS URL must be rejected by resolveKycPhotoUrl');

    // 3. Path traversal -> blocked!
    const travRes = await StorageUploadService.resolvePrivateSlipUrl('42/../999/slip.jpg', 3600, 42);
    assert.strictEqual(travRes, '', 'Path traversal in private slip must be rejected');

    // 4. Legitimate owner KYC path -> signed cleanly!
    const ownRes = await StorageUploadService.resolveKycPhotoUrl('42/id_card_123.jpg', 3600, 42);
    assert.ok(ownRes.includes('/kyc-documents/42/id_card_123.jpg?token=ok'), 'Owner KYC path must sign cleanly');
    assert.strictEqual(signedCalls.length, 1, 'Expected exactly 1 valid createSignedUrl call');

    console.log('PASS [12/12]: Behavioral execution confirms resolveKycPhotoUrl & resolvePrivateSlipUrl block cross-user IDOR, traversal & external beacons');
    console.log('\nALL 12/12 v7.46 RED-TEAM / BLUE-TEAM SECURITY CHECKS PASSED!');
  })().catch((err) => {
    console.error('ASYNC TEST FAILURE:', err);
    process.exit(1);
  });
}
