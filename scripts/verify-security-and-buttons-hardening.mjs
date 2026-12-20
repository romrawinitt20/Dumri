#!/usr/bin/env node
/**
 * Verification Suite: Full 4-Layer Security Hardening & Broken-Button Repair
 * Checks Phase 1 migration, Phase 2 Edge Function guards & deploy script,
 * Phase 3 client services & storage, and Phase 4 UI buttons/routes/alerts/guards.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function assert(cond, label, detail = '') {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function read(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8');
}

function hasValidTsSyntax(src, name) {
  const sf = ts.createSourceFile(name, src, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  return (sf.parseDiagnostics || []).length === 0;
}

console.log('=== Phase 1: Migration File ===');
const mig = read('supabase/migrations/20261220103000_full_security_audit_hardening.sql');
assert(Boolean(mig), 'Migration file exists');
if (mig) {
  assert(mig.includes('fn_compute_rider_earnings_summary'), 'Defines fn_compute_rider_earnings_summary');
  assert(mig.includes('order_chat_messages'), 'Creates order_chat_messages table');
  assert(mig.includes('password_hash'), 'Revokes password_hash column access');
  assert(mig.includes('fn_place_order'), 'Revokes legacy fn_place_order');
  assert(mig.includes('trg_guard_order_checkout'), 'Updates trg_guard_order_checkout');
  assert(mig.includes('trg_guard_rider_delivery_transition'), 'Updates trg_guard_rider_delivery_transition');
  assert(mig.includes('uq_community_strikes_agreement_id'), 'Adds uq_community_strikes_agreement_id');
}

console.log('\n=== Phase 2: 6 Edge Functions & Deploy Script ===');
const walletFn = read('supabase/functions/dumri-account-wallet/index.ts');
assert(Boolean(walletFn) && hasValidTsSyntax(walletFn, 'dumri-account-wallet.ts'), 'dumri-account-wallet TS syntax valid');
assert(walletFn?.includes('String(adminRow.sub_role || "") !== "investor"'), 'wallet excludes investor from isActiveAdmin');
assert(walletFn?.includes('caller.userRow?.status !== "active"'), 'wallet enforces active rider status');
assert(walletFn?.includes('verified_standalone_slips') && walletFn?.includes('.from("payments")'), 'wallet checks cross-table slip_hash uniqueness');

const authFn = read('supabase/functions/dumri-admin-auth/index.ts');
assert(Boolean(authFn) && hasValidTsSyntax(authFn, 'dumri-admin-auth.ts'), 'dumri-admin-auth TS syntax valid');
assert((authFn?.match(/=== "suspended"/g) || []).length >= 4, 'admin-auth blocks suspended in Cases 0-3');
assert(authFn?.includes('hadLegacyPasswordHash') && authFn?.includes('updateUserById'), 'admin-auth rotates legacy password_hash');

const hqFn = read('supabase/functions/dumri-autonomous-hq/index.ts');
assert(Boolean(hqFn) && hasValidTsSyntax(hqFn, 'dumri-autonomous-hq.ts'), 'dumri-autonomous-hq TS syntax valid');
assert(hqFn?.includes('String(adminProfile.sub_role || "") !== "investor"'), 'autonomous-hq excludes investor');
assert(hqFn?.includes('adminPermissions?.["complaints.manage"] === true'), 'autonomous-hq checks complaints.manage for support_ai_reply');
assert(hqFn?.includes('/functions/v1/dumri-admin-auth'), 'autonomous-hq delegates sync_oauth_user to dumri-admin-auth');

const posFn = read('supabase/functions/dumri-pos-gateway/index.ts');
assert(Boolean(posFn) && hasValidTsSyntax(posFn, 'dumri-pos-gateway.ts'), 'dumri-pos-gateway TS syntax valid');
assert(posFn?.includes('mpRow.is_verified !== true') && posFn?.includes('userRow.status !== "active"'), 'pos-gateway checks active & verified merchant');
assert(posFn?.includes('fn_restore_menu_item_stock') && posFn?.includes('item_id, quantity'), 'pos-gateway restores stock & rejects pending payments on merchant_rejected');

const sosFn = read('supabase/functions/sos-ai-triage/index.ts');
assert(Boolean(sosFn) && hasValidTsSyntax(sosFn, 'sos-ai-triage.ts'), 'sos-ai-triage TS syntax valid');
assert(sosFn?.includes('dbUser.status !== "active"') && sosFn?.includes('perms["complaints.manage"] === true'), 'sos-ai-triage enforces active user & complaints.manage');

const slipFn = read('supabase/functions/auto-verify-slip/index.ts');
assert(Boolean(slipFn) && hasValidTsSyntax(slipFn, 'auto-verify-slip.ts'), 'auto-verify-slip TS syntax valid');
assert(slipFn?.includes('CASH_ORDER_NOT_ELIGIBLE'), 'auto-verify-slip rejects cash orders');
assert(slipFn?.includes('effectiveSlipHash') && slipFn?.includes('crypto.subtle.digest("SHA-256"'), 'auto-verify-slip computes server-side SHA-256 slip hash');

const deployDry = execFileSync(process.execPath, [path.join(ROOT, 'scripts/deploy-edge-functions.mjs'), '--dry-run'], { encoding: 'utf8' });
assert(deployDry.includes('Dry-run OK: 7 Edge Function(s) validated.'), 'deploy-edge-functions.mjs passes --dry-run');
assert(deployDry.includes('sos-ai-triage --project-ref yenzejmpdxbocgqpvogu\n'), 'sos-ai-triage keeps verify_jwt=true');
assert((deployDry.match(/--no-verify-jwt/g) || []).length === 6, 'Exactly 6 functions use --no-verify-jwt');

console.log('\n=== Phase 3: Client Services & Secure Storage ===');
const supaLib = read('src/lib/supabase.ts');
assert(supaLib?.includes('secureSaved') && supaLib?.includes('await AsyncStorage.removeItem(key);'), 'supabase.ts wipes plaintext copy when SecureStore succeeds');

const wdSvc = read('src/services/withdrawalService.ts');
assert(Boolean(wdSvc) && !wdSvc.includes('p_decision'), 'withdrawalService has no p_decision param');
assert(wdSvc?.includes('p_action:'), 'withdrawalService uses p_action');
assert(!wdSvc?.includes('DemoStore.withdrawRiderWallet') && !wdSvc?.includes('DemoStore.addRiderEarnings'), 'withdrawalService removes shadow DemoStore wallet mutations');
assert(wdSvc?.includes('fn_get_t_plus_one_summary') && wdSvc?.includes('fn_request_withdrawal'), 'withdrawalService calls authoritative RPCs');

const orderSvc = read('src/services/orderService.ts');
assert(Boolean(orderSvc) && !/\bfn_place_order\b/.test(orderSvc), 'orderService removes legacy fn_place_order');
assert(!orderSvc?.includes('DemoStore.addOrder('), 'orderService removes silent DemoStore.addOrder fallback');
const restoreMatches = (orderSvc?.slice(orderSvc.indexOf('export async function placeOrder'), orderSvc.indexOf('export async function submitPayment')).match(/MenuService\.restoreStockForOrder/g) || []).length;
assert(restoreMatches === 1, 'orderService placeOrder restores stock exactly once', `count=${restoreMatches}`);

const laundrySvc = read('src/services/laundryService.ts');
assert(laundrySvc?.includes('wash_price: Math.max(0,') && laundrySvc?.includes('dry_price: Math.max(0,'), 'laundryService clamps wash_price & dry_price');

const mReg = read('src/services/merchantRegistrationService.ts');
assert(mReg?.includes('KycTokenService.maskNationalId') && mReg?.includes('maskedBankAccount'), 'merchantRegistrationService masks national_id & bank_account in AsyncStorage');

const authCtx = read('src/context/AuthContext.tsx');
assert(Boolean(authCtx) && !authCtx.includes('fn_auth_reset_password'), 'AuthContext removes revoked fn_auth_reset_password');
assert(authCtx?.includes('dumri_pending_merchants_prod_v1') && authCtx?.includes('dumri_merchant_contract'), 'AuthContext signOut clears merchant PII keys');

const chatSvc = read('src/services/orderChatService.ts');
assert(chatSvc?.includes('order_chat_messages') && chatSvc?.includes('postgres_changes') && chatSvc?.includes('markAsRead'), 'orderChatService wired to live DB + Realtime + markAsRead');

const notifSvc = read('src/services/adminNotificationService.ts');
assert(notifSvc?.includes('tab=riders') && !notifSvc?.includes('category=riders'), 'adminNotificationService uses tab=riders');

const rbac = read('src/utils/merchantStaffRbac.ts');
assert(rbac?.includes('v2:') && rbac?.includes('PIN_KDF_ROUNDS') && rbac?.includes('isLegacyStaffPinHash'), 'merchantStaffRbac upgraded to salted iterated SHA-256 v2');

console.log('\n=== Phase 4: Buttons, Routes, Alerts & UI Guards ===');
const chatScreen = read('app/chat.tsx');
assert(Boolean(chatScreen) && chatScreen.includes('OrderChatService') && chatScreen.includes('ฝากซื้อของ Mart'), 'app/chat.tsx exists with live OrderChatService & Rule #29 banner');

const rootLayout = read('app/_layout.tsx');
assert(rootLayout?.includes('name="chat"'), 'app/_layout.tsx registers chat route');

const alertTargets = [
  'app/(rider)/active-job.tsx',
  'app/(customer)/support.tsx',
  'app/(rider)/index.tsx',
  'app/(rider)/wallet.tsx',
  'app/(admin)/ledger.tsx',
  'app/(admin)/verify.tsx',
  'app/cart.tsx',
  'app/chat.tsx',
];
for (const rel of alertTargets) {
  const src = read(rel);
  assert(Boolean(src) && !src.includes('Alert.alert('), `Zero raw Alert.alert in ${rel}`);
}

const activeJob = read('app/(rider)/active-job.tsx');
assert(activeJob?.includes('/chat?orderId=${activeOrder.id}&martPhoto=1') && activeJob?.includes('แชทลูกค้า'), 'active-job.tsx links Mart photo & non-Mart chat to /chat');

const support = read('app/(customer)/support.tsx');
assert(support?.includes('autoOpenedOrderIdRef') && support?.includes('markAsRead') && support?.includes('previewChatImageUrl'), 'support.tsx auto-opens chat, marks read, previews images');

const verify = read('app/(admin)/verify.tsx');
assert(verify?.includes('params.category') && verify?.includes('ยืนยันปฏิเสธคำขอถอนเงิน') && verify?.includes('ยืนยันปฏิเสธสลิปชำระเงิน'), 'verify.tsx handles params.category and confirms destructive actions');

const adminIdx = read('app/(admin)/index.tsx');
assert(Boolean(adminIdx) && !adminIdx.includes('showWithdrawalModal'), 'admin/index.tsx removes dead showWithdrawalModal');

const commSos = read('app/(admin)/community-sos.tsx');
assert(commSos?.includes('ไม่มีสิทธิ์เข้าถึงหน้านี้') && commSos?.includes('ยืนยันล้างข้อมูล PDPA 90 วัน'), 'community-sos.tsx fail-closed guard & confirm dialogs');

for (const invFile of ['app/(admin)/investor.tsx', 'app/(admin)/investor-daily.tsx', 'app/(admin)/investor-summary.tsx']) {
  const src = read(invFile);
  assert(Boolean(src) && src.includes('isAuthorizedInvestorView') && src.includes('getDefaultAdminRoute'), `${invFile} guards investor access`);
}

const mProf = read('app/(merchant)/profile.tsx');
assert(mProf?.includes('จำกัดสิทธิ์เฉพาะเจ้าของร้าน') && mProf?.includes('แก้ผ่านคำขอ KYC เท่านั้น'), 'merchant/profile.tsx enforces isOwner & read-only bankName');

const mLaundry = read('app/(merchant)/laundry.tsx');
assert(mLaundry?.includes('useMerchantStaffSession') && mLaundry?.includes('ยืนยันปฏิเสธงานซัก-อบผ้า') && mLaundry?.includes('router.canGoBack()'), 'merchant/laundry.tsx enforces staff perms, confirm & safe back');

const mMenu = read('app/(merchant)/menu.tsx');
assert(mMenu?.includes('ยืนยันลบเมนู') && mMenu?.includes('ยืนยันลบกลุ่มตัวเลือก') && mMenu?.includes('ยืนยันลบหมวดหมู่'), 'merchant/menu.tsx confirms all 3 delete actions');

const mStaff = read('app/(merchant)/staff.tsx');
assert(mStaff?.includes('ยืนยันลบพนักงาน'), 'merchant/staff.tsx confirms delete');

for (const safeBackFile of [
  'app/(admin)/investors-manage.tsx',
  'app/laundry-order.tsx',
  'app/laundry.tsx',
  'app/community.tsx',
  'app/community-chat.tsx',
  'app/community-profile.tsx',
  'app/sos.tsx',
]) {
  const src = read(safeBackFile);
  assert(Boolean(src) && src.includes('router.canGoBack()'), `${safeBackFile} has router.canGoBack() fallback`);
}

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
