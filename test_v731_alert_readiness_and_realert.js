const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const ROOT = __dirname;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    return require(id);
  };
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`,
    { filename: fullPath }
  );
  fn(mod.exports, customRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== v7.31 Notification/Battery Gate, Cold-Start Deep Link & 45s Server Re-Alert Tests ===');

const readinessMod = loadTsModule('src/services/alertReadinessService.ts', {
  '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
  'expo-constants': { default: { expoConfig: { android: { package: 'com.dumri.merchant' }, extra: {} } } },
  'expo-notifications': { AndroidImportance: { NONE: 0, HIGH: 4, MAX: 5 } },
  'react-native': { Platform: { OS: 'android' }, Linking: { openSettings: async () => {} } },
  './orderVoiceAlertService': {
    getActiveOrderAlertChannelConfig: () => ({ channelId: 'dumri-orders-alert-v2', sound: 'default' }),
    hasNativeOrderAlertSound: () => false,
    setupBackgroundAudioAndChannel: async () => {},
  },
  './pushTokenService': { registerDevicePushToken: async () => null },
});

const deepLinkMod = loadTsModule('src/utils/notificationDeepLink.ts', {
  '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
  'expo-notifications': {},
  'react-native': { Platform: { OS: 'android' } },
});

test('1. evaluateWorkReadinessGate enforces hard gate on missing permission & muted channel', () => {
  const denied = readinessMod.evaluateWorkReadinessGate({
    platformOs: 'android',
    notificationStatus: 'denied',
    channelHealthy: true,
    batteryPromptAcknowledged: false,
  });
  assert.strictEqual(denied.isReadyToWork, false);
  assert.strictEqual(denied.mustOpenHardGate, true);
  assert.strictEqual(denied.blockingReason, 'permission_missing');
  assert.strictEqual(denied.showBatteryReminder, true);

  const muted = readinessMod.evaluateWorkReadinessGate({
    platformOs: 'android',
    notificationStatus: 'granted',
    channelHealthy: false,
    batteryPromptAcknowledged: true,
  });
  assert.strictEqual(muted.isReadyToWork, false);
  assert.strictEqual(muted.mustOpenHardGate, true);
  assert.strictEqual(muted.blockingReason, 'channel_muted');

  const readyNeedBattery = readinessMod.evaluateWorkReadinessGate({
    platformOs: 'android',
    notificationStatus: 'granted',
    channelHealthy: true,
    batteryPromptAcknowledged: false,
  });
  assert.strictEqual(readyNeedBattery.isReadyToWork, true);
  assert.strictEqual(readyNeedBattery.mustOpenHardGate, false);
  assert.strictEqual(readyNeedBattery.showBatteryReminder, true);
  assert.strictEqual(readyNeedBattery.blockingReason, 'none');

  const readyAllSet = readinessMod.evaluateWorkReadinessGate({
    platformOs: 'android',
    notificationStatus: 'granted',
    channelHealthy: true,
    batteryPromptAcknowledged: true,
  });
  assert.strictEqual(readyAllSet.isReadyToWork, true);
  assert.strictEqual(readyAllSet.showBatteryReminder, false);

  const webBypass = readinessMod.evaluateWorkReadinessGate({
    platformOs: 'web',
    notificationStatus: 'denied',
    channelHealthy: false,
    batteryPromptAcknowledged: false,
  });
  assert.strictEqual(webBypass.isReadyToWork, true);
  assert.strictEqual(webBypass.mustOpenHardGate, false);
});

test('2. Cold-start & warm notification route resolvers map merchant/rider events accurately', () => {
  assert.strictEqual(
    deepLinkMod.resolveMerchantNotificationRoute({ event: 'merchant_order_realert' }, 'food'),
    '/(merchant)/orders'
  );
  assert.strictEqual(
    deepLinkMod.resolveMerchantNotificationRoute({ event: 'laundry_new_order' }, 'food'),
    '/(merchant)/laundry'
  );
  assert.strictEqual(
    deepLinkMod.resolveMerchantNotificationRoute({ event: 'merchant_new_order_paid' }, 'laundry'),
    '/(merchant)/laundry'
  );
  assert.strictEqual(
    deepLinkMod.resolveRiderNotificationRoute({ event: 'rider_new_job' }),
    '/(rider)'
  );
  assert.strictEqual(
    deepLinkMod.resolveRiderNotificationRoute({ event: 'rider_food_ready' }),
    '/(rider)/active-job'
  );
  assert.strictEqual(
    deepLinkMod.resolveRiderNotificationRoute({ type: 'order_chat' }),
    '/(rider)/active-job'
  );
});

test('3. SQL migration configures supports_custom_sound, 45s x2 Server Re-Alert & 30s pg_cron', () => {
  const sql = read('supabase/migrations/20261221100000_v731_server_realert_and_custom_voice_push.sql');
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS supports_custom_sound BOOLEAN NOT NULL DEFAULT false'));
  assert.ok(sql.includes('DROP FUNCTION IF EXISTS public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT);'));
  assert.ok(sql.includes('p_supports_custom_sound BOOLEAN DEFAULT false'));
  assert.ok(sql.includes('merchant_realert_count SMALLINT NOT NULL DEFAULT 0'));
  assert.ok(sql.includes('idx_orders_pending_merchant_realert'));
  assert.ok(sql.includes("interval '45 seconds'"));
  assert.ok(sql.includes('o.merchant_realert_count < 2'));
  assert.ok(sql.includes('pg_try_advisory_xact_lock(73145001)'));
  assert.ok(sql.includes("'event', 'merchant_order_realert'"));
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_dispatch_pending_merchant_realerts() FROM PUBLIC, anon, authenticated;'));
  assert.ok(sql.includes("'dumri-merchant-order-realert'"));
  assert.ok(sql.includes("'30 seconds'"));
});

test('4. dumri-send-push supports dumri_order_alert.wav (dumri-orders-alert-v3) per-token safely', () => {
  const fnSrc = read('supabase/functions/dumri-send-push/index.ts');
  assert.ok(fnSrc.includes('supports_custom_sound'));
  assert.ok(fnSrc.includes('dumri-orders-alert-v3'));
  assert.ok(fnSrc.includes('dumri_order_alert.wav'));
  assert.ok(fnSrc.includes('dumri-orders-alert-v2'));
  assert.ok(fnSrc.includes('eventName !== "rider_food_ready"'));
  assert.ok(fnSrc.includes('if (targetTokens.length === 0)'));
});

test('5. pushTokenService, notificationService & orderVoiceAlertService upgraded for v3 + Re-Alert', () => {
  const pushSrc = read('src/services/pushTokenService.ts');
  assert.ok(pushSrc.includes('p_supports_custom_sound: supportsCustomSound'));
  assert.ok(pushSrc.includes('hasNativeOrderAlertSound()'));

  const notifSrc = read('src/services/notificationService.ts');
  assert.ok(notifSrc.includes("channelId === 'dumri-orders-alert-v3'"));

  const voiceSrc = read('src/services/orderVoiceAlertService.ts');
  assert.ok(voiceSrc.includes('bypassDedup?: boolean'));
  assert.ok(voiceSrc.includes('alertKeySuffix?: string'));
});

test('6. AlertReadinessGateModal & alertReadinessService are 100% OTA-safe (zero expo-intent-launcher)', () => {
  const svcSrc = read('src/services/alertReadinessService.ts');
  const modalSrc = read('src/components/AlertReadinessGateModal.tsx');
  const pkgJson = read('package.json');
  assert.ok(!svcSrc.includes('expo-intent-launcher'), 'Must NOT import uncompiled expo-intent-launcher');
  assert.ok(!pkgJson.includes('expo-intent-launcher'), 'Must NOT add native packages breaking v7 OTA');
  assert.ok(svcSrc.includes('IGNORE_BATTERY_OPTIMIZATION_SETTINGS'));
  assert.ok(svcSrc.includes('APP_NOTIFICATION_SETTINGS'));
  assert.ok(svcSrc.includes('Linking.openSettings()'));
  assert.ok(modalSrc.includes('OrderVoiceAlertService.testSingleVoiceAlert()'));
  assert.ok(modalSrc.includes('openAndroidBatteryOptimizationSettings'));
  assert.ok(modalSrc.includes('openDeviceAppNotificationSettings'));
  assert.ok(modalSrc.includes("AppState.addEventListener('change'"));
});

test('7. Merchant layout, home toggle & settings integrate Gate, Cold-Start Deep Link & Re-Alert', () => {
  const mLayout = read('app/(merchant)/_layout.tsx');
  assert.ok(mLayout.includes('consumeColdStartNotificationResponse'));
  assert.ok(mLayout.includes('AlertReadinessGateModal'));
  assert.ok(mLayout.includes("nd.event === 'merchant_order_realert'"));
  assert.ok(mLayout.includes('bypassDedup: true'));
  assert.ok(mLayout.includes('addNotificationResponseReceivedListener'));

  const mIndex = read('app/(merchant)/index.tsx');
  assert.ok(mIndex.includes('checkAlertReadiness'));
  assert.ok(mIndex.includes('AlertReadinessGateModal'));
  assert.ok(mIndex.includes('mode="blocking_toggle"'));

  const mSettings = read('app/(merchant)/settings.tsx');
  assert.ok(mSettings.includes('openDeviceAppNotificationSettings'));
  assert.ok(mSettings.includes('openAndroidBatteryOptimizationSettings'));
});

test('8. Rider layout, home toggle & profile integrate Gate & Cold-Start Deep Link', () => {
  const rLayout = read('app/(rider)/_layout.tsx');
  assert.ok(rLayout.includes('consumeColdStartNotificationResponse'));
  assert.ok(rLayout.includes('AlertReadinessGateModal'));
  assert.ok(rLayout.includes('addNotificationResponseReceivedListener'));
  assert.strictEqual(
    (rLayout.match(/OrderChatService\.subscribeGlobal\(/g) || []).length,
    1,
    'Must preserve exactly 1 OrderChatService.subscribeGlobal call'
  );

  const rIndex = read('app/(rider)/index.tsx');
  assert.ok(rIndex.includes('checkAlertReadiness'));
  assert.ok(rIndex.includes('AlertReadinessGateModal'));
  assert.ok(rIndex.includes('mode="blocking_toggle"'));

  const rProfile = read('app/(rider)/profile.tsx');
  assert.ok(rProfile.includes('AlertReadinessGateModal'));
  assert.ok(rProfile.includes('เช็กความพร้อมแจ้งเตือน / แบตเตอรี่ & ทดสอบเสียง'));
});

test('9. notificationDeepLink.ts uses getLastNotificationResponseAsync with AsyncStorage dedup', () => {
  const dlSrc = read('src/utils/notificationDeepLink.ts');
  assert.ok(dlSrc.includes('getLastNotificationResponseAsync'));
  assert.ok(dlSrc.includes('dumri_last_handled_notif_id_'));
  assert.ok(dlSrc.includes('clearLastNotificationResponseAsync'));
});

console.log(`\nALL ${passed} v7.31 TESTS PASSED!`);
