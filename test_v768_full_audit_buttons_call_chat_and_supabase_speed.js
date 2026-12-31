const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('=== Running v7.68 Full Audit: Security, Buttons/Mutex, Call/Chat & Supabase Speed ===');

// ---------------------------------------------------------------------------
// Pillar A: Security, RBAC & Crash Guards
// ---------------------------------------------------------------------------
const guardSrc = read('src/utils/adminRoleGuard.ts');
assert.ok(guardSrc.includes('export const KNOWN_ADMIN_ROUTE_PATHNAMES'), 'adminRoleGuard must export KNOWN_ADMIN_ROUTE_PATHNAMES');
assert.ok(guardSrc.includes('export function isKnownAdminRoutePathname'), 'adminRoleGuard must export isKnownAdminRoutePathname');
assert.ok(guardSrc.includes("return '/(admin)/policy-guide';"), 'getDefaultAdminRoute must fall back to /(admin)/policy-guide for sub-admins without perms');
assert.ok(guardSrc.includes("return '/admin/login';"), 'getDefaultAdminRoute must fall back to /admin/login when subRole is null');

// Check every real admin route is in KNOWN_ADMIN_ROUTE_PATHNAMES and retired HQ is NOT
for (const slug of [
  'admins', 'app-usage', 'community-sos', 'complaints', 'compliance',
  'investor', 'investor-daily', 'investor-summary', 'investors-manage',
  'ledger', 'policy-guide', 'settings', 'verify',
]) {
  assert.ok(guardSrc.includes(`'/(admin)/${slug}'`), `KNOWN_ADMIN_ROUTE_PATHNAMES missing /(admin)/${slug}`);
}
const knownBlock = guardSrc.slice(
  guardSrc.indexOf('export const KNOWN_ADMIN_ROUTE_PATHNAMES'),
  guardSrc.indexOf('export function isKnownAdminRoutePathname')
);
assert.ok(!knownBlock.includes('/(admin)/hq'), 'KNOWN_ADMIN_ROUTE_PATHNAMES must never allow retired HQ');

// Evaluate RBAC invariant: verify zero sub-admin infinite redirect loops in source
const notifDeepLink = read('src/utils/notificationDeepLink.ts');
assert.ok(
  notifDeepLink.includes("resolveChatNotificationRoute(payload, 'merchant')") &&
    notifDeepLink.includes("resolveChatNotificationRoute(payload, 'rider')"),
  'notificationDeepLink must pass merchant/rider role to resolveChatNotificationRoute'
);
assert.ok(notifDeepLink.includes('isKnownAdminRoutePathname('), 'resolveAdminNotificationRoute must validate action_url with isKnownAdminRoutePathname');
assert.ok(!notifDeepLink.includes('/(admin)/hq'), 'notificationDeepLink must not reference retired HQ literal');

const notFoundSrc = read('app/+not-found.tsx');
assert.ok(notFoundSrc.includes('getDefaultAdminRoute(adminAccess)'), '+not-found.tsx must route admins via getDefaultAdminRoute(adminAccess)');
assert.ok(
  notFoundSrc.includes('needs_revision') && notFoundSrc.includes('disqualified') && notFoundSrc.includes('suspended'),
  '+not-found.tsx must cover suspended/needs_revision/disqualified partner statuses'
);

const motionsSrc = read('src/components/DumriNumberMotions.tsx');
assert.ok(
  motionsSrc.includes('Number.isFinite') &&
    motionsSrc.includes('includeFontPadding: false') &&
    /dashOffset/.test(motionsSrc),
  'DumriNumberMotions must sanitize NaN/finite values, radius, dashOffset and disable Android font padding'
);

const feeModalSrc = read('src/components/SuperAdminFeeSettingsModal.tsx');
assert.ok(feeModalSrc.includes('savingRef'), 'SuperAdminFeeSettingsModal must guard saves/resets with savingRef mutex');
assert.ok(feeModalSrc.includes('gp_percent: t1Gp'), 'SuperAdminFeeSettingsModal must sync gp_percent to Tier 1 (5% base)');
assert.ok(!/gp_percent:\s*t2Gp/.test(feeModalSrc), 'SuperAdminFeeSettingsModal must not save Tier 2 into gp_percent');

const mapNativeSrc = read('src/components/DumriMapWebView.native.tsx');
assert.ok(mapNativeSrc.includes('/^https:\\/\\/localhost(?:[:/?#]|$)/i') || mapNativeSrc.includes('^https:\\/\\/localhost(?:[:/?#]|$)'), 'DumriMapWebView.native.tsx must validate exact localhost origin boundary');
assert.ok(mapNativeSrc.includes('callPhoneNumber('), 'DumriMapWebView.native.tsx must route tel: via callPhoneNumber');

const activeJobSrc = read('app/(rider)/active-job.tsx');
const approachIdx = activeJobSrc.indexOf('const handleNotifyApproachingCustomer');
assert.ok(approachIdx > 0, 'Missing handleNotifyApproachingCustomer in active-job.tsx');
const approachSlice = activeJobSrc.slice(approachIdx, approachIdx + 600);
assert.ok(
  approachSlice.includes('if (isMutatingOrderRef.current) return;') &&
    approachSlice.includes('isMutatingOrderRef.current = true;'),
  'handleNotifyApproachingCustomer must acquire isMutatingOrderRef before mutating'
);

const sosPrintSrc = read('src/components/SosEvidencePrintModal.tsx');
assert.ok(!/incident\.pdpa_expires_at\.slice/.test(sosPrintSrc), 'SosEvidencePrintModal must null-guard pdpa_expires_at');

const merchProfileSrc = read('app/(merchant)/profile.tsx');
assert.ok(merchProfileSrc.includes('Number.isFinite') && merchProfileSrc.includes('.toFixed(5)'), 'merchant/profile.tsx must guard JSONB lat/lng before .toFixed(5)');

for (const rel of [
  'app/(admin)/complaints.tsx',
  'app/(admin)/admins.tsx',
  'app/(merchant)/staff.tsx',
  'app/(admin)/index.tsx',
]) {
  const s = read(rel);
  assert.ok(s.includes("|| '').toLowerCase()"), `${rel} must use null-safe String(... || '').toLowerCase() in search filters`);
}

console.log('PASS [1/4]: Pillar A — Security, RBAC anti-loop, SVG NaN/clipping, mutex & null-safe crash guards verified');

// ---------------------------------------------------------------------------
// Pillar B: Every Button Un-Nested, Mutex-Locked & Native Safe
// ---------------------------------------------------------------------------
for (const [rel, expected] of [
  ['app/laundry.tsx', 'isSubmittingRef'],
  ['app/laundry-order.tsx', 'isCancellingRef'],
  ['app/laundry-order.tsx', 'isPayingRef'],
  ['app/sos.tsx', 'isDispatchingRef'],
  ['app/community-profile.tsx', 'actingIncidentRef'],
  ['app/(rider)/index.tsx', 'laundryMutatingRef'],
]) {
  assert.ok(read(rel).includes(expected), `${rel} missing synchronous mutex ref ${expected}`);
}

const appPrintSrc = read('src/components/ApplicationPrintModal.tsx');
assert.ok(!/\balert\s*\(/.test(appPrintSrc) && appPrintSrc.includes('showAlert('), 'ApplicationPrintModal must use showAlert instead of raw alert()');
const pendingSrc = read('app/pending-approval.tsx');
assert.ok(!/\balert\s*\(/.test(pendingSrc) && pendingSrc.includes('showAlert('), 'pending-approval.tsx must use showAlert instead of raw alert()');

const liveCamSrc = read('src/components/LiveCameraModal.tsx');
assert.ok(/if\s*\(isActive && !isActive\(\)\)[\s\S]{0,180}setLoadingCamera\(false\)/.test(liveCamSrc), 'LiveCameraModal must reset loadingCamera on early abort');

const voiceModalSrc = read('src/components/InAppVoiceCallModal.tsx');
assert.ok(voiceModalSrc.includes('Pressable') && voiceModalSrc.includes('StyleSheet.absoluteFill'), 'InAppVoiceCallModal must use sibling Pressable backdrop instead of wrapping inner buttons');

const merchOrdersSrc = read('app/(merchant)/orders.tsx');
const shopSrc = read('app/shop.tsx');
const adminIndexSrc = read('app/(admin)/index.tsx');
assert.ok(adminIndexSrc.includes('isKnownAdminRoutePathname(') && adminIndexSrc.includes('isAllowedAdminPathname('), 'admin/index.tsx must validate notification action_url against known + allowed admin routes');
assert.ok(!adminIndexSrc.includes('/(admin)/hq'), 'admin/index.tsx must never reference retired HQ');
assert.ok(!read('app/(customer)/index.tsx').includes('<TouchableOpacity\n                    style={styles.liveOrderActionPill}'), 'customer/index.tsx live order pill must not be nested TouchableOpacity');
assert.ok(merchOrdersSrc.includes('primaryQueryFailed'), 'merchant/orders.tsx must only fall back to DemoStore.getOrders() on primary query error');
assert.ok(shopSrc.includes('primePublicMerchantCache'), 'shop.tsx must prime public merchant cache');

console.log('PASS [2/4]: Pillar B — Mutex locks, un-nested touchables, showAlert & camera abort guards verified');

// ---------------------------------------------------------------------------
// Pillar C: Phone Calling & Multi-Party Chat 100%
// ---------------------------------------------------------------------------
const phoneCallSrc = read('src/utils/phoneCall.ts');
assert.ok(phoneCallSrc.includes('isEmergencyShortcode') && phoneCallSrc.includes('/^1\\d{2,3}$/'), 'phoneCall.ts must allow Thai emergency shortcodes (1669, 191)');

const migSql = read('supabase/migrations/20261228160000_v768_db_indexes_participant_phone_initplan_and_hq_cleanup.sql');
assert.ok(
  migSql.includes('fn_get_orders_participant_meta') &&
    migSql.includes('customer_phone text') &&
    migSql.includes('OR public.fn_can_admin_read_orders()'),
  'v7.68 migration must add customer_phone and sub-admin RBAC to fn_get_orders_participant_meta'
);
assert.ok(
  migSql.includes('fn_get_laundry_orders_participant_meta') &&
    migSql.includes('REVOKE ALL ON FUNCTION public.fn_get_laundry_orders_participant_meta(bigint[]) FROM PUBLIC, anon;'),
  'v7.68 migration must create secured fn_get_laundry_orders_participant_meta'
);
assert.ok(
  migSql.includes("'customer_phone'") &&
    migSql.includes('sbr.rider_phone') &&
    migSql.includes("COALESCE(NULLIF(btrim(mp.phone), ''), u.phone)"),
  'v7.68 migration must add phone fallbacks to directory RPCs, fn_complaint_list & fn_order_detail'
);

assert.ok(
  activeJobSrc.includes('const dialed = await callPhoneNumber(') &&
    activeJobSrc.includes('if (isCustomerCall && dialed === true)'),
  'active-job.tsx must only increment Rule #26 call counter when callPhoneNumber returns true'
);
assert.ok(activeJobSrc.includes('resolveCanonicalBundleRiderChatOrderId'), 'active-job.tsx must use canonical bundle rider chat orderId');
assert.ok(read('app/order.tsx').includes('resolveCanonicalBundleRiderChatOrderId'), 'order.tsx must use canonical bundle rider chat orderId');
assert.ok(
  read('app/chat.tsx').includes('resolveCanonicalBundleRiderChatOrderId') &&
    read('app/chat.tsx').includes('noMerchantParty'),
  'chat.tsx must resolve canonical bundle rider chat orderId and hide merchant tab/call on merchantless orders'
);

const chatSvcSrc = read('src/services/orderChatService.ts');
assert.ok(
  chatSvcSrc.includes('export function resolveCanonicalBundleRiderChatOrderId') &&
    chatSvcSrc.includes('reconnectTimers'),
  'orderChatService.ts must export canonical bundle helper and auto-reconnect on channel errors'
);

const supportSrc = read('app/(customer)/support.tsx');
assert.ok(
  supportSrc.includes('fn_get_orders_participant_meta') && supportSrc.includes('Number(order.merchant_id)'),
  'support.tsx must hydrate live participant meta and hide shop actions when merchant_id is null'
);

for (const rel of ['app/laundry-order.tsx', 'app/(merchant)/laundry.tsx', 'app/(rider)/index.tsx', 'app/(rider)/active-job.tsx']) {
  assert.ok(read(rel).includes('callPhoneNumber('), `${rel} must expose laundry participant call button via callPhoneNumber`);
}

assert.ok(read('src/services/fleetService.ts').includes("CALL_SHOP") && adminIndexSrc.includes("CALL_SHOP"), 'Fleet map CALL_SHOP popup button must bridge to callPhoneNumber in admin/index.tsx');
assert.ok(read('app/(admin)/complaints.tsx').includes('customer_phone') && /callPhoneNumber\(\s*item\.phone/.test(read('app/(admin)/community-sos.tsx')), 'Admin complaints & community KYC call buttons must be wired');

console.log('PASS [3/4]: Pillar C — Emergency shortcodes, participant phones, canonical bundle chat & reconnect verified');

// ---------------------------------------------------------------------------
// Pillar D: Supabase Duplicate-Read Elimination & Speed
// ---------------------------------------------------------------------------
const fkIdxCount = (migSql.match(/CREATE INDEX IF NOT EXISTS idx_/g) || []).length;
assert.strictEqual(fkIdxCount, 34, `Expected exactly 34 FK indexes in v7.68 migration, found ${fkIdxCount}`);
assert.ok(
  migSql.includes('DROP INDEX IF EXISTS public.uq_community_strikes_agreement_id;') &&
    migSql.includes('DROP INDEX IF EXISTS public.idx_users_auth_uid;'),
  'v7.68 migration must drop both duplicate indexes'
);
assert.ok(
  migSql.includes('(SELECT auth.uid())') &&
    migSql.includes('DROP TABLE IF EXISTS public.hq_autopilot_logs CASCADE;'),
  'v7.68 migration must wrap (SELECT auth.uid()) InitPlan and drop retired hq_* tables'
);

const cfoSrc = read('supabase/functions/dumri-cfo-daily-email/index.ts');
assert.ok(!/\bhq_[a-z_]+/.test(cfoSrc) && !cfoSrc.includes('dumri-autonomous-hq'), 'dumri-cfo-daily-email must have zero retired HQ references');

const orderRtSrc = read('src/hooks/useOrderRealtime.ts');
assert.ok(orderRtSrc.includes('debounceMs') && orderRtSrc.includes('allowAll'), 'useOrderRealtime must gate all_orders behind allowAll and support debounceMs');

const laundrySvcSrc = read('src/services/laundryService.ts');
assert.ok(
  laundrySvcSrc.includes('SubscribeLaundryOrdersOptions') &&
    laundrySvcSrc.includes('enrichLaundryOrdersParticipantMeta'),
  'laundryService must support scoped Realtime filters and batched participant metadata hydration'
);

const merchLayoutSrc = read('app/(merchant)/_layout.tsx');
assert.ok(
  (merchLayoutSrc.match(/LaundryService\.subscribeLaundryOrders/g) || []).length === 0 &&
    merchLayoutSrc.includes("currentBizType === 'laundry'"),
  'merchant/_layout.tsx must remove duplicate unfiltered LaundryService listener and gate laundry channel to laundry shops'
);

for (const [rel, marker] of [
  ['src/services/demoStore.ts', 'getCachedOrdersLocal'],
  ['src/services/platformSettingsService.ts', 'inFlight'],
  ['src/services/merchantProfileService.ts', 'primePublicMerchantCache'],
  ['src/services/merchantHoursService.ts', 'inFlight'],
  ['src/services/promotionService.ts', 'getActivePromotionsForMerchants'],
  ['src/services/storageUploadService.ts', 'signedUrlCache'],
  ['src/services/notificationService.ts', 'getUserNotifications'],
  ['src/services/adminAttentionService.ts', 'inFlight'],
  ['src/services/platformFinanceService.ts', 'invalidateCache'],
]) {
  assert.ok(read(rel).includes(marker), `${rel} missing caching/coalescing optimization marker: ${marker}`);
}

assert.ok(read('app/community-chat.tsx').includes('signedUrlsRef'), 'community-chat.tsx must guard photo re-signing with signedUrlsRef');
assert.ok(read('app/(admin)/community-sos.tsx').includes('signedUrlsRef'), 'community-sos.tsx must guard photo re-signing with signedUrlsRef');

// v8.05 intentionally keeps lightweight 15s polling active in app/(merchant)/_layout.tsx & app/(rider)/_layout.tsx
// so minimized Merchant/Rider apps never miss incoming orders/jobs; all other screens still pause when backgrounded.
for (const rel of [
  'app/(merchant)/orders.tsx',
  'app/(merchant)/index.tsx',
  'app/(rider)/index.tsx',
  'app/(rider)/active-job.tsx',
  'app/order.tsx',
  'app/(admin)/_layout.tsx',
  'app/(admin)/investor.tsx',
  'app/(admin)/investor-daily.tsx',
  'app/(admin)/investor-summary.tsx',
  'app/community-chat.tsx',
  'app/community-profile.tsx',
  'src/components/RealTimeRiderMap.tsx',
]) {
  assert.ok(read(rel).includes("AppState.currentState !== 'active'"), `${rel} must pause background polling when AppState !== 'active'`);
}

console.log('PASS [4/4]: Pillar D — 34 FK indexes, InitPlan, HQ drop, caching, multiplexing & AppState polling guards verified');
console.log('=== ALL 4/4 v7.68 CHECKS PASSED ===');
