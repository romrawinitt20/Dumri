#!/usr/bin/env node
/**
 * v8.05 Regression Test:
 * Background order/job alerts, multi-app iOS push token isolation,
 * unassigned rider re-alerts, cash credit shortfall alert, and
 * chat sound/vibration across Customer, Merchant, and Rider apps.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
let passed = 0;
let failed = 0;

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function check(label, cond, detail) {
  if (cond) {
    passed += 1;
    console.log(`PASS: ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${label}${detail ? ` (${detail})` : ''}`);
  }
}

// 1. SQL Migration invariants
const mig = read('supabase/migrations/20261231134000_v805_push_multiapp_isolation_and_rider_realert.sql');
check(
  'SQL swaps UNIQUE constraint to (user_id, app_variant, expo_push_token)',
  mig.includes('DROP CONSTRAINT IF EXISTS user_push_tokens_user_id_expo_push_token_key') &&
    mig.includes('UNIQUE (user_id, app_variant, expo_push_token)')
);
check(
  'SQL fn_register_push_token scopes deactivation by app_variant and upserts on 3 columns',
  mig.includes('AND app_variant = v_variant') &&
    mig.includes('AND user_id <> v_uid') &&
    mig.includes('ON CONFLICT (user_id, app_variant, expo_push_token)') &&
    mig.includes('REVOKE ALL ON FUNCTION public.fn_register_push_token(text, text, text, text, boolean) FROM PUBLIC, anon;')
);
check(
  'SQL fn_unregister_push_token supports variant scoping and drops legacy 1-arg overload',
  mig.includes('DROP FUNCTION IF EXISTS public.fn_unregister_push_token(text);') &&
    mig.includes('p_app_variant text DEFAULT NULL::text') &&
    mig.includes('(v_variant IS NULL OR app_variant = v_variant)') &&
    mig.includes('REVOKE ALL ON FUNCTION public.fn_unregister_push_token(text, text) FROM PUBLIC, anon;')
);
check(
  'SQL fn_trg_order_chat_notify emits dumri-chat-alert-v1 and message_id',
  mig.includes("'channel_id', 'dumri-chat-alert-v1'") &&
    mig.includes("'message_id', NEW.id") &&
    mig.includes('REVOKE ALL ON FUNCTION public.fn_trg_order_chat_notify() FROM PUBLIC, anon;')
);
check(
  'SQL fn_dispatch_rider_wave2_expansions includes merchant_accepted and skips pickup',
  mig.includes("COALESCE(o.delivery_mode, 'delivery') <> 'pickup'") &&
    mig.includes("'merchant_accepted'::public.order_status") &&
    mig.includes('REVOKE ALL ON FUNCTION public.fn_dispatch_rider_wave2_expansions() FROM PUBLIC, anon, authenticated;')
);
check(
  'SQL fn_dispatch_order_smart_wave emits deduplicated rider_cash_job_shortfall alert',
  mig.includes("'event', 'rider_cash_job_shortfall'") &&
    mig.includes('COALESCE(pol.effective_available_credit, 0) < v_req_credit') &&
    mig.includes("n.data->>'event' IN ('rider_cash_job_shortfall', 'rider_new_job')") &&
    mig.includes('REVOKE ALL ON FUNCTION public.fn_dispatch_order_smart_wave(bigint, bigint, boolean) FROM PUBLIC, anon, authenticated;')
);
check(
  'SQL adds unassigned rider re-alert columns, function, and 30s pg_cron schedule',
  mig.includes('ADD COLUMN IF NOT EXISTS rider_realert_count SMALLINT NOT NULL DEFAULT 0') &&
    mig.includes('CREATE OR REPLACE FUNCTION public.fn_dispatch_pending_rider_realerts()') &&
    mig.includes("cron.schedule(") &&
    mig.includes("'dumri-rider-unassigned-realert'") &&
    mig.includes("'30 seconds'") &&
    mig.includes('REVOKE ALL ON FUNCTION public.fn_dispatch_pending_rider_realerts() FROM PUBLIC, anon, authenticated;')
);

// 2. Edge Function dumri-send-push
const pushFn = read('supabase/functions/dumri-send-push/index.ts');
check(
  'dumri-send-push routes chat alerts to dumri-chat-alert-v2 with time-sensitive interruptionLevel',
  pushFn.includes('const isChatAlert =') &&
    pushFn.includes('"dumri-chat-alert-v2"') &&
    pushFn.includes('isSosAlert || isOrderAlert || isChatAlert ? "time-sensitive" : "active"')
);
check(
  'dumri-send-push isolates merchant_new_review & rider_new_review from voice siren and supports v4 channels',
  pushFn.includes('"merchant_new_review"') &&
    pushFn.includes('"rider_new_review"') &&
    pushFn.includes('"dumri-orders-alert-v4-voice"') &&
    pushFn.includes('"dumri-orders-alert-v4"')
);
check(
  'dumri-send-push deactivates DeviceNotRegistered by token row id (not shared expo_push_token)',
  pushFn.includes('tokenRowId: Number(row.id)') &&
    pushFn.includes('const deadTokenIds: number[] = [];') &&
    pushFn.includes('.in("id", deadTokenIds)') &&
    !pushFn.includes('.in("expo_push_token", deadTokens)')
);
check(
  'dumri-send-push excludes rider_cash_job_shortfall from custom voice WAV requirement',
  pushFn.includes('eventName !== "rider_cash_job_shortfall"')
);

// 3. Native Audio Host & Voice Alert Service
const bridge = read('src/services/nativeAudioBridge.ts');
check(
  'nativeAudioBridge supports mode and interruptCurrent',
  bridge.includes("mode?: 'order' | 'chat_ding' | 'status_ding'") &&
    bridge.includes('interruptCurrent?: boolean') &&
    bridge.includes('interruptCurrent: req.interruptCurrent !== false')
);

const host = read('src/components/DumriNativeAudioHost.tsx');
check(
  'DumriNativeAudioHost adds non-interrupting playChatDing bell chime',
  host.includes('function playChatDing(ctx)') &&
    host.includes("mode === 'chat_ding' || mode === 'status_ding'") &&
    host.includes('if (shouldInterrupt || (!activeSource && !activeHtmlAudio))')
);

const voice = read('src/services/orderVoiceAlertService.ts');
check(
  'orderVoiceAlertService defines unpoisoned v4/v2 channels (no sound key on default channels) and explicit audioAttributes on v4-voice',
  voice.includes("export const ORDER_ALERT_CHANNEL_ID = 'dumri-orders-alert-v4';") &&
    voice.includes("export const ORDER_ALERT_WAKEUP_CHANNEL_ID = 'dumri-orders-alert-v4-voice';") &&
    voice.includes("export const CHAT_ALERT_CHANNEL_ID = 'dumri-chat-alert-v2';") &&
    voice.includes('Notifications.deleteNotificationChannelAsync(oldCh)') &&
    voice.includes('usage: Notifications.AndroidAudioUsage.NOTIFICATION') &&
    voice.includes('contentType: Notifications.AndroidAudioContentType.SONIFICATION') &&
    voice.includes("verifiedAndroidCustomVoiceSound = voiceCh?.sound === 'custom';") &&
    voice.includes('await Notifications.setNotificationChannelAsync(CHAT_ALERT_CHANNEL_ID,') &&
    voice.includes('static async triggerChatIncomingAlert(') &&
    voice.includes('Vibration.vibrate([0, 180, 90, 200]);') &&
    voice.includes('static async playChatDingSound()') &&
    voice.includes('if (isAudioConfigured)') &&
    voice.includes('sound: true,')
);
check(
  'orderVoiceAlertService bypasses throttled WebView wait when backgrounded',
  voice.includes("const isAppActive = AppState.currentState === 'active';") &&
    voice.includes('if (!isAppActive)') &&
    voice.includes('const spoke = await speakOriginalVoice(fallbackText);')
);
check(
  'orderVoiceAlertService triggers Vibration & OS notification before voice in merchant/rider/ready/ride alerts',
  (voice.match(/Vibration\.vibrate\(\[0, 500, 200, 500, 200, 500\]\)/g) || []).length >= 4 &&
    voice.includes('bypassDedup?: boolean;') &&
    voice.includes('alertKeySuffix?: string;')
);
check(
  'orderVoiceAlertService triggerCustomerNotificationAlert vibrates, plays ding, and uses MAX priority',
  voice.includes('Vibration.vibrate([0, 200, 100, 200]);') &&
    voice.includes('const targetChannel = isChat ? CHAT_ALERT_CHANNEL_ID : ') &&
    voice.includes('priority: Notifications.AndroidNotificationPriority.MAX,')
);

// 4. notificationService & pushTokenService & alertReadinessService
const notifSvc = read('src/services/notificationService.ts');
check(
  'notificationService routes chat events to CHAT_ALERT_CHANNEL_ID (dumri-chat-alert-v2) and checks verified WAV sound',
  notifSvc.includes("const isChatAlertChannel =") &&
    notifSvc.includes('? CHAT_ALERT_CHANNEL_ID') &&
    notifSvc.includes('hasVerifiedNativeOrderAlertSound()') &&
    notifSvc.includes('isSosAlert || isOrderAlertChannel || isChatAlertChannel')
);

const pushSvc = read('src/services/pushTokenService.ts');
check(
  'pushTokenService v2 cache self-heals once per boot and unregisters scoped by app_variant',
  pushSvc.includes("export const STORAGE_KEY_PUSH_TOKEN = 'dumri_registered_push_token_v2';") &&
    pushSvc.includes('const registeredThisBootSet = new Set<string>();') &&
    pushSvc.includes('30 * 60 * 1000') &&
    pushSvc.includes('p_app_variant: cachedVariant,')
);

const readiness = read('src/services/alertReadinessService.ts');
check(
  'alertReadinessService checks STORAGE_KEY_PUSH_TOKEN v2 with v1 fallback',
  readiness.includes("import { registerDevicePushToken, STORAGE_KEY_PUSH_TOKEN } from './pushTokenService';") &&
    readiness.includes("const LEGACY_STORAGE_KEY_PUSH_TOKEN = 'dumri_registered_push_token_v1';") &&
    readiness.includes('AsyncStorage.getItem(LEGACY_STORAGE_KEY_PUSH_TOKEN)')
);

// 5. Layouts (Merchant, Rider, Customer, Admin)
const merchantLayout = read('app/(merchant)/_layout.tsx');
check(
  'MerchantTabsLayout rings chat alerts, routes reviews cleanly, never poisons unpaid placed orders, and keeps 15s background polling alive',
  merchantLayout.includes('OrderVoiceAlertService.triggerChatIncomingAlert(') &&
    merchantLayout.includes("eventName === 'merchant_new_review'") &&
    merchantLayout.includes("'/(merchant)/reviews'") &&
    merchantLayout.includes("if (row.status !== 'placed' && row.status !== 'pending_payment')") &&
    merchantLayout.includes('if (AppState.currentState !== \'active\') {\n            void scheduleLocalNotificationSafe(') ||
    (merchantLayout.includes("if (AppState.currentState !== 'active')") && merchantLayout.includes('scheduleLocalNotificationSafe({')) &&
    !/const pollInterval = setInterval\(\(\) => \{\s*if \(AppState\.currentState !== 'active'\) return;/.test(merchantLayout) &&
    merchantLayout.includes("void registerDevicePushToken(currentMerchantId, 'merchant');")
);

const deepLink = read('src/utils/notificationDeepLink.ts');
check(
  'notificationDeepLink routes merchant_new_review to reviews and rider_new_review to profile',
  deepLink.includes("if (eventStr === 'merchant_new_review' || tag.includes('review'))") &&
    deepLink.includes("return '/(merchant)/reviews';") &&
    deepLink.includes("if (tag === 'rider_new_review' || tag.includes('review'))")
);

const v806Mig = read('supabase/migrations/20261231140500_v806_review_event_tag_and_unpoisoned_channels.sql');
check(
  'v8.06 SQL migration tags reviews cleanly and updates chat channel to dumri-chat-alert-v2 with REVOKE ALL',
  v806Mig.includes("'event', 'merchant_new_review'") &&
    v806Mig.includes("'event', 'rider_new_review'") &&
    v806Mig.includes("'channel_id', 'dumri-chat-alert-v2'") &&
    v806Mig.includes('REVOKE ALL ON FUNCTION public.fn_submit_review(') &&
    v806Mig.includes('REVOKE ALL ON FUNCTION public.fn_submit_review_v2(')
);

const riderLayout = read('app/(rider)/_layout.tsx');
check(
  'RiderTabsLayout handles chat alerts, rider_cash_job_shortfall, accepted_at fallback, realert bypass, and background 15s polling',
  riderLayout.includes('OrderVoiceAlertService.triggerChatIncomingAlert(') &&
    riderLayout.includes("else if (nd.event === 'rider_cash_job_shortfall')") &&
    riderLayout.includes('job?.ready_at || job?.accepted_at || job?.placed_at || 0') &&
    riderLayout.includes('bypassDedup: Number(nd.realert_attempt || 0) > 0') &&
    !/const pollInterval = setInterval\(\(\) => \{\s*if \(AppState\.currentState !== 'active'\) return;/.test(riderLayout) &&
    riderLayout.includes("void registerDevicePushToken(riderId, 'rider');")
);

const customerLayout = read('app/(customer)/_layout.tsx');
check(
  'CustomerTabsLayout triggers chat ding+vibration and re-registers push token on resume',
  customerLayout.includes('OrderVoiceAlertService.triggerChatIncomingAlert(') &&
    customerLayout.includes("void registerDevicePushToken(customerId, 'customer');")
);

const adminLayout = read('app/(admin)/_layout.tsx');
check(
  'AdminTabsLayout re-registers push token on resume',
  adminLayout.includes("void registerDevicePushToken(profile.id, 'admin');")
);

// 6. Live chat rooms
const chatScreen = read('app/chat.tsx');
check(
  'app/chat.tsx triggers OrderVoiceAlertService.triggerChatIncomingAlert on unseen incoming replies',
  chatScreen.includes('seenMsgIdsRef = useRef<Set<string>>(new Set());') &&
    chatScreen.includes('initialMsgsLoadedRef = useRef(false);') &&
    chatScreen.includes('OrderVoiceAlertService.triggerChatIncomingAlert(') &&
    chatScreen.includes('messageKey: `chat_msg_${mid}`')
);

const supportScreen = read('app/(customer)/support.tsx');
check(
  'app/(customer)/support.tsx triggers OrderVoiceAlertService.triggerChatIncomingAlert in rider chat modal',
  supportScreen.includes('seenRiderChatMsgIdsRef = useRef<Set<string>>(new Set());') &&
    supportScreen.includes('riderChatInitialLoadedRef = useRef(false);') &&
    supportScreen.includes('OrderVoiceAlertService.triggerChatIncomingAlert(') &&
    supportScreen.includes('messageKey: `chat_msg_${mid}`')
);

// 7. Package dependency count lock (33 deps — OTA safe)
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
check(`package.json dependencies locked at 33 (actual: ${depCount})`, depCount === 33);

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
