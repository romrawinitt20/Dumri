const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== DUMRI v7.39 Security Hardening & Remove Facebook Login Verification ===');

// 1. SQL Migration checks: email_verified_at/phone_verified_at, trigger guard, RPC revokes & storage listing hardening
const migPath = 'supabase/migrations/20261222200000_v739_security_hardening_oauth_and_rpc_lockdown.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);

for (const token of [
  'email_verified_at',
  'phone_verified_at',
  'trg_guard_users_privileged_columns',
  'REVOKE ALL ON FUNCTION public.fn_phone_exists(character varying) FROM PUBLIC, anon, authenticated',
  'REVOKE ALL ON FUNCTION public.fn_auth_login_v2(text, text) FROM PUBLIC, anon, authenticated',
  'REVOKE ALL ON FUNCTION public.fn_guard_order_chat_immutable() FROM PUBLIC, anon, authenticated',
  'REVOKE ALL ON FUNCTION public.fn_get_popular_mart_places(integer) FROM PUBLIC, anon',
  'ALTER POLICY "Public read avatars"',
  'ALTER POLICY "Public read review photos"',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.39 SQL migration`);
}
assert.ok(!mig.includes('DROP POLICY'), 'v7.39 SQL migration must use ALTER POLICY');
console.log('PASS [1/4]: v7.39 SQL migration locks down unverified email/phone flags, unused/anon RPCs & bucket listing');

// 2. Edge Function dumri-admin-auth: OAuth Pre-Account Takeover fix + Facebook OAuth rejection + underscore email fix
const adminAuthSrc = read('supabase/functions/dumri-admin-auth/index.ts');
assert.ok(
  adminAuthSrc.includes('FACEBOOK_AUTH_DISABLED'),
  'dumri-admin-auth must explicitly reject Facebook OAuth tokens at server boundary'
);
assert.ok(
  !adminAuthSrc.includes('!email.includes("_")'),
  'dumri-admin-auth must allow valid verified emails containing underscores'
);
assert.ok(
  adminAuthSrc.includes('email_verified_at') &&
    adminAuthSrc.includes('isRowEmailVerified') &&
    adminAuthSrc.includes('existingHasExternalOAuth'),
  'dumri-admin-auth must prevent OAuth Pre-Account Takeover on unverified email rows and block password overwrite on OAuth auth.users'
);
console.log('PASS [2/4]: dumri-admin-auth closes OAuth Pre-Account Takeover and rejects Facebook OAuth server-side');

// 3. .easignore excludes local-vault-backups, signing keystores (.jks/.keystore) & credentials.json
const easIgnoreSrc = read('.easignore');
for (const pattern of [
  'local-vault-backups/',
  '*.jks',
  '*.keystore',
  '*.p8',
  '*.p12',
  '*.key',
  '*.mobileprovision',
  '*.tar.gz.enc',
  '*.zip.enc',
  'credentials.json',
  'credentials/',
]) {
  assert.ok(easIgnoreSrc.includes(pattern), `.easignore must exclude "${pattern}" from EAS Cloud Build archives`);
}
console.log('PASS [3/4]: .easignore excludes local-vault-backups, Android/iOS signing keys, and credentials.json');

// 4. Complete Facebook Login removal & Phone/Email/Google-only login across Customer, Merchant & Rider
const authCtxSrc = read('src/context/AuthContext.tsx');
assert.ok(
  authCtxSrc.includes("export type OAuthProviderKey = 'google';") &&
    !authCtxSrc.includes('signInWithFacebook') &&
    !authCtxSrc.includes("provider === 'facebook'"),
  'AuthContext.tsx must restrict OAuthProviderKey to google and remove signInWithFacebook'
);

const loginSrc = read('app/(auth)/login.tsx');
assert.ok(
  !loginSrc.includes("handleOAuthLogin('facebook')") &&
    !loginSrc.includes('FacebookIcon') &&
    !loginSrc.includes('ดำเนินการต่อด้วย Facebook') &&
    !loginSrc.includes('สมัครด่วนด้วย Facebook') &&
    !loginSrc.includes('login-icon-facebook.png'),
  'app/(auth)/login.tsx must completely remove Facebook login and signup buttons/icons'
);
assert.ok(
  loginSrc.includes('handlePhoneOtpLogin') &&
    loginSrc.includes("handleOAuthLogin('google')") &&
    loginSrc.includes("setLoginMethod(loginMethod === 'phone' ? 'email' : 'phone')"),
  'app/(auth)/login.tsx must preserve Phone (Password & OTP), Email, and Google login for Merchant, Rider & Customer'
);

for (const partnerRegFile of ['app/(auth)/merchant-register.tsx', 'app/(auth)/rider-register.tsx']) {
  const src = read(partnerRegFile);
  assert.ok(
    !src.includes("handleConnectSocialAccount('facebook')") &&
      !src.includes('เชื่อม Facebook') &&
      !src.includes('Google/Facebook') &&
      !src.includes('Google หรือ Facebook') &&
      src.includes("handleConnectSocialAccount('google')"),
    `${partnerRegFile} must remove Facebook linking and retain Google + Phone/Email`
  );
}
console.log('PASS [4/4]: Facebook Login completely removed; Login & Partner Registration keep only Phone, Email & Google');

console.log('\nALL v7.39 SECURITY HARDENING & LOGIN CLEANUP CHECKS PASSED (4/4)!');
