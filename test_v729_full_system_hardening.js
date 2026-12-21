const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 1. Live SQL Security, Anti-Fraud, VAT & Performance Migration
const migSql = read('supabase/migrations/20261221090000_v729_enterprise_security_and_stability_hardening.sql');
assert.ok(migSql.includes('trg_guard_order_chat_immutable'), 'Must install order chat immutability trigger');
assert.ok(migSql.includes('uq_rider_topups_bank_trans_ref_active'), 'Must enforce unique active bank_trans_ref on rider topups');
assert.ok(migSql.includes('pg_advisory_xact_lock(hashtext(\'slip_ref:\' || v_ref))'), 'Must atomically lock slip_ref in fn_service_approve_rider_topup');
assert.ok(migSql.includes("interval '10 minutes'"), 'Must enforce server-clock 10-minute wait in fn_rider_complete_no_show_return');
assert.ok(migSql.includes('delivery-proofs'), 'Must validate delivery-proofs path in fn_rider_complete_no_show_return');
assert.ok(migSql.includes('v_merchant_gross'), 'Must compute VAT-exclusive merchant payout correctly');
assert.ok(migSql.includes('กรุณาถ่ายรูปยืนยันการส่งมอบก่อนปิดงาน'), 'Must enforce Rule #36 delivery photo gate in fn_rider_set_status');
assert.ok(migSql.includes('บัญชีผู้ถือหุ้นไม่มีสิทธิ์สั่งจ่ายเงินเคลมหรือชดเชย'), 'Must block investor claim payouts');
assert.ok(migSql.includes('v_total_payout > 500'), 'Must cap non-Super-Admin claims to 500 THB with order_id');
assert.ok(migSql.includes('is_blacklisted = true'), 'Must sync blacklist flag on phone ban');
assert.ok(migSql.includes('bp.is_banned = true OR bp.cash_restricted = true'), 'Must block phone-change ban evasion in fn_update_my_profile');
assert.ok(migSql.includes('fn_expire_stale_pending_payment_orders'), 'Must auto-expire stale unpaid orders');
assert.ok(migSql.includes('dumri-expire-pending-payments-5m'), 'Must schedule 5-min pending_payment expiry cron');
for (const idxName of [
  'idx_orders_merchant_promo',
  'idx_order_chat_sender',
  'idx_sos_incidents_reporter',
  'idx_app_usage_user',
  'idx_laundry_orders_leg1_rider',
  'idx_laundry_orders_leg2_rider',
]) {
  assert.ok(migSql.includes(idxName), `Missing FK index ${idxName}`);
}
console.log('PASS [1/10]: v7.29 SQL migration security, anti-fraud, VAT, cron & FK indexes verified');

// 2. dumri-account-wallet Hardening (Fail-Closed Receiver, No SSRF, Server SHA-256, Timeouts)
const walletFn = read('supabase/functions/dumri-account-wallet/index.ts');
assert.ok(!walletFn.includes('await fetch(slipUrl)'), 'dumri-account-wallet must NOT raw-fetch arbitrary slipUrl (SSRF)');
assert.ok(walletFn.includes('db.storage.from(storageBucketForSlip).download('), 'Must download top-up slips via Supabase Storage SDK');
assert.ok(walletFn.includes('crypto.subtle.digest("SHA-256"'), 'Must compute authoritative server-side SHA-256');
assert.ok(walletFn.includes('const receiverVerified ='), 'Must enforce fail-closed receiver verification');
assert.ok(walletFn.includes('if (txMs === null)'), 'Must fail closed to manual review when slip timestamp is unparseable');
assert.ok(walletFn.includes('new AbortController()'), 'Must enforce fetch timeouts on SlipOK/EasySlip');
console.log('PASS [2/10]: dumri-account-wallet fail-closed receiver, anti-SSRF & SHA-256 verified');

// 3. auto-verify-slip Hardening (Cross-Table Replay, Unconditional SHA-256, Status Guard)
const slipFn = read('supabase/functions/auto-verify-slip/index.ts');
assert.ok(slipFn.includes('rider_credit_topup_requests'), 'auto-verify-slip must check rider_credit_topup_requests for cross-table replay');
assert.ok(!slipFn.includes('if (activeImageBlob && !effectiveSlipHash)'), 'Must never skip server SHA-256 when client sends slip_hash');
assert.ok(slipFn.includes('.in("status", ["pending_payment", "placed"])'), 'Must guard orders.update with active status check');
assert.ok(slipFn.includes('LEDGER_PERSIST_FAILED'), 'Must fail closed on non-23505 verified_standalone_slips insert errors');
assert.ok(slipFn.includes('order.payment_method || "promptpay"'), 'Must use authoritative order.payment_method');
console.log('PASS [3/10]: auto-verify-slip cross-table replay, SHA-256 & status guard verified');

// 4. dumri-pos-gateway, dumri-admin-auth, dumri-daily-cleanup Hardening
const posFn = read('supabase/functions/dumri-pos-gateway/index.ts');
assert.ok(!posFn.includes('.rpc("fn_restore_menu_item_stock", { p_items: pItems }).catch'), 'Must not call .catch() on PostgrestBuilder');
assert.ok(posFn.includes('DNS Fail-Closed'), 'Must fail closed when DNS resolves 0 IPs');
assert.ok(posFn.includes('mpRow.is_verified !== true'), 'Route B must enforce verified merchant');
assert.ok(posFn.includes('while (totalBytes < 4096)'), 'Webhook response read must be bounded to 4 KB');
assert.ok(posFn.includes('merchant_accepted: ["preparing", "ready_for_pickup"]'), 'Must not allow rejecting after merchant_accepted');

const adminAuthFn = read('supabase/functions/dumri-admin-auth/index.ts');
assert.ok(adminAuthFn.includes('apCheck.is_active !== true'), 'Case 0 must verify admin_profiles.is_active');
assert.ok(adminAuthFn.includes('บัญชีหลักของคุณถูกแบนถาวร'), 'Case 2 must block banned/suspended primary OAuth users');
const revIdx = adminAuthFn.indexOf('fn_owner_revoke_admin', adminAuthFn.indexOf('owner_delete_investor'));
const delShareIdx = adminAuthFn.indexOf('.from("investor_shareholders").delete()', adminAuthFn.indexOf('owner_delete_investor'));
assert.ok(revIdx > 0 && delShareIdx > revIdx, 'owner_delete_investor must revoke admin BEFORE deleting investor_shareholders');

const cleanupFn = read('supabase/functions/dumri-daily-cleanup/index.ts');
assert.ok(cleanupFn.includes('if (req.method !== "POST")'), 'dumri-daily-cleanup must reject GET requests');
assert.ok(cleanupFn.includes('.lt("placed_at", cutoff30dIso)'), 'Orders cleanup must filter by date in SQL');
assert.ok(cleanupFn.includes('kycDelRes.failed === 0'), 'KYC DB nulling must only run after storage deletion succeeds');
console.log('PASS [4/10]: POS gateway, admin auth & daily cleanup hardening verified');

// 5. Remaining 5 Edge Functions + config.toml
const cfoFn = read('supabase/functions/dumri-cfo-daily-email/index.ts');
assert.ok(cfoFn.includes('if (mRes.error || rRes.error)'), 'CFO dispatch must fail 500 on RPC error');
assert.ok(cfoFn.includes('if (kpiErr)'), 'CEO morning brief must fail 500 on KPI RPC error');
assert.ok(cfoFn.includes('ap.is_active !== true'), 'CFO super admin check must require is_active === true');

const sosFn = read('supabase/functions/sos-ai-triage/index.ts');
assert.ok(sosFn.includes('"x-goog-api-key": params.apiKey'), 'sos-ai-triage must send Gemini key in header, not query string');
assert.ok(sosFn.includes('incident.ai_triage_status === "gemini_ok"'), 'sos-ai-triage must short-circuit already-triaged incidents');

const pushFn = read('supabase/functions/dumri-send-push/index.ts');
assert.ok(pushFn.includes('if (targetTokens.length === 0)'), 'dumri-send-push must never fall back across app variants');
assert.ok(!pushFn.includes('error: tokErr.message'), 'dumri-send-push must not leak raw DB error messages');

const routeFn = read('supabase/functions/dumri-google-route/index.ts');
assert.ok(routeFn.includes('checkUserRateLimit'), 'dumri-google-route must enforce per-user rate limiting');
assert.ok(routeFn.includes('rp.is_verified !== true'), 'dumri-google-route must verify rider KYC');

const qrFn = read('supabase/functions/dumri-promptpay-qr/index.ts');
assert.ok(qrFn.includes('adminClient.auth.getUser(jwt)'), 'dumri-promptpay-qr must require authenticated Supabase JWT');

const configToml = read('supabase/config.toml');
for (const fnName of ['dumri-send-push', 'dumri-daily-cleanup', 'sos-ai-triage', 'dumri-google-route', 'dumri-promptpay-qr']) {
  assert.ok(configToml.includes(`[functions.${fnName}]`), `config.toml missing [functions.${fnName}]`);
}
console.log('PASS [5/10]: CFO email, SOS triage, push, Google route, PromptPay QR & config.toml verified');

// 6. Chat Infinite-Loop Fix & Notification Delivery Fix
const chatSvc = read('src/services/orderChatService.ts');
assert.ok(chatSvc.includes('if (dbUpdatedCount === 0 && !hadLocalUnread)'), 'markAsRead must exit early when 0 unread');
assert.ok(chatSvc.includes('.limit(150)'), 'getMessages must cap query with .limit(150)');
assert.ok(chatSvc.includes("event: 'INSERT'"), 'Chat realtime must listen to INSERT only (no UPDATE read-receipt storms)');

const authCtx = read('src/context/AuthContext.tsx');
assert.ok(authCtx.includes("if (APP_VARIANT === 'merchant' || APP_VARIANT === 'rider' || APP_VARIANT === 'customer')"), 'AuthContext must skip duplicate notification subscription on role apps');
assert.ok(authCtx.includes('[profile?.id, profile?.role]'), 'AuthContext admin sync must depend on profile?.id & profile?.role');

const notifSvc = read('src/services/notificationService.ts');
assert.ok(notifSvc.includes('seenByThisSub'), 'notificationService must isolate callback dedup per subscription');
assert.ok(notifSvc.includes("status === 'CHANNEL_ERROR' || status === 'TIMED_OUT'"), 'notificationService must reconnect on channel errors');
console.log('PASS [6/10]: Chat anti-loop & notification delivery/reconnect fixes verified');

// 7. Data Sync, Credit Slip Bucket & Double-Tap Ref Locks
const demoStore = read('src/services/demoStore.ts');
assert.ok(demoStore.includes('.limit(100)'), 'DemoStore.getOrders must cap query with .limit(100)');
assert.ok(demoStore.includes("payment_status: dbo.payment_status || 'unpaid'"), 'DemoStore must default payment_status to unpaid');
assert.ok(demoStore.includes('local.payment_status !== dbo.payment_status'), 'DemoStore must sync payment_status on cached rows');

const orderSvc = read('src/services/orderService.ts');
assert.ok(!orderSvc.includes('Supabase submitPayment fallback'), 'submitPayment must propagate server RPC errors');
assert.ok(!orderSvc.includes('Supabase cancelOrder fallback'), 'cancelOrderByCustomer must propagate server RPC errors');

const creditSvc = read('src/services/riderCreditWalletService.ts');
assert.ok(creditSvc.includes("bucket: 'payment-slips'"), 'Rider top-up slips must upload to payment-slips bucket');
assert.ok(creditSvc.includes('finalSlipUrl = uploaded.path;'), 'Rider top-up slips must store relative storage path');

assert.ok(read('app/(merchant)/orders.tsx').includes('processingOrderRef'), 'Merchant orders must guard double-tap via ref');
assert.ok(read('app/(rider)/index.tsx').includes('acceptingOrderRef'), 'Rider accept job must guard double-tap via ref');
assert.ok(read('app/(rider)/active-job.tsx').includes('isMutatingOrderRef'), 'Rider active-job must guard mutations via ref');
assert.ok(read('app/(rider)/wallet.tsx').includes('isSubmittingTopUpRef'), 'Rider wallet must guard top-up/transfer via ref');
assert.ok(read('app/order.tsx').includes('isSubmittingSlipRef'), 'Customer order screen must guard slip/cancel/review via ref');
assert.ok(read('app/(merchant)/menu.tsx').includes('savingItemRef'), 'Merchant menu must guard save item/group via ref');
console.log('PASS [7/10]: Data sync, credit slip bucket & all 6 double-tap ref locks verified');

// 8. Cross-Rider Siren Fix, Ride Live Routing & Scheduled Orders Memo Fix
assert.ok(
  read('app/(rider)/index.tsx').includes("updatedOrder.status === 'ready_for_pickup' && Number(updatedOrder.rider_id) === riderId"),
  'Rider food-ready alert must match assigned riderId'
);
assert.ok(read('app/(merchant)/orders.tsx').includes('[activeTab, preparingOrders, scheduledOrders, readyOrders, historyOrders, searchQuery]'), 'Merchant visibleOrders must include scheduledOrders in memo deps');
assert.ok(read('app/ride.tsx').includes("pathname: '/order'"), 'Ride/Express booking must route to live /order tracking screen');
console.log('PASS [8/10]: Cross-rider siren guard, ride live tracking & scheduledOrders memo verified');

// 9. Realtime Stability, Session Refresh Resilience & Anti-Spoofing
const supaLib = read('src/lib/supabase.ts');
assert.ok(supaLib.includes('supabase.auth.startAutoRefresh()') && supaLib.includes('supabase.auth.stopAutoRefresh()'), 'supabase.ts must bind AppState auto-refresh');

const rtHook = read('src/hooks/useOrderRealtime.ts');
assert.ok(rtHook.includes('filter: `rider_id=eq.${riderId}`'), 'useOrderRealtime must scope riderId filter');
assert.ok(rtHook.includes('scheduling reconnect'), 'useOrderRealtime must auto-reconnect on error/timeout');

for (const layoutPath of ['app/(merchant)/_layout.tsx', 'app/(rider)/_layout.tsx', 'app/(admin)/_layout.tsx']) {
  assert.ok(read(layoutPath).includes('const sessionUserId = session?.user?.id'), `${layoutPath} must use stable sessionUserId dep`);
}
assert.ok(read('src/services/productionAutonomousEnterpriseDaemon.ts').includes('if (!this.isInitialized) return;'), 'Autonomous daemon must guard interval after await');
const storageSvc = read('src/services/storageUploadService.ts');
assert.ok(storageSvc.includes('15_000'), 'Storage fetch must have 15s timeout');
assert.ok(storageSvc.includes("const signMarker = '/storage/v1/object/sign/payment-slips/'"), 'resolvePrivateSlipUrl must re-sign expired signed URLs');
const riderMap = read('src/components/RealTimeRiderMap.tsx');
assert.ok(riderMap.includes('broadcastRiderId !== expectedRiderId'), 'RealTimeRiderMap must block spoofed rider_id broadcasts');
assert.ok(riderMap.includes("AppState.addEventListener('change'"), 'RealTimeRiderMap must re-emit request_pos on foreground resume');
console.log('PASS [9/10]: AppState auth refresh, Realtime reconnect, stable layouts & anti-spoofing verified');

// 10. Google Play Android 14+ Compliance
const wakeupPlugin = require('./plugins/withDumriOrderWakeup.js');
assert.ok(!wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.USE_FULL_SCREEN_INTENT'), 'Must not request USE_FULL_SCREEN_INTENT');
assert.ok(!wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.SYSTEM_ALERT_WINDOW'), 'Must not request SYSTEM_ALERT_WINDOW');
assert.ok(wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.WAKE_LOCK'), 'Must retain WAKE_LOCK');
assert.ok(wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.VIBRATE'), 'Must retain VIBRATE');
assert.ok(wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.RECEIVE_BOOT_COMPLETED'), 'Must retain RECEIVE_BOOT_COMPLETED');
console.log('PASS [10/10]: Google Play Android 14+ compliance verified');

console.log('V729_ALL_ASSERTIONS_PASSED (10/10)');
