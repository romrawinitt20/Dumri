#!/usr/bin/env node
/**
 * DUMRI v7.61 Verification Suite:
 * 1. SOS remains fail-closed / hidden (`SOS_ACCIDENT_MODULE.is_enabled === false`) per founder instruction.
 * 2. Native SOS siren plugin (`plugins/withDumriSosSiren.js`) builds valid Linear PCM WAV (<30s, Hi-Lo siren)
 *    with Play-safe permissions and scopes strictly to `customer` & `admin` in `app.config.ts`
 *    without altering `includeOrderWakeupPlugin` on `merchant` & `rider`.
 * 3. `sosAlertSoundService.ts` isolates emergency channels (`dumri-sos-emergency-v1`/`v2`) and
 *    siren WAV (`dumri_sos_siren.wav`, `playChime: false`) completely from order chime/voice.
 * 4. `dumri-send-push/index.ts` sends `isSosAlert` with `time-sensitive`, `ttl: 120`, and SOS channels
 *    while preserving all v7.31/v7.35 order invariants.
 * 5. `resolveCustomerNotificationRoute` deep-links `sos_nearby_alert` -> `/community-profile` and
 *    `sos_status_update` -> `/sos` (never falling through to `/(customer)/orders`).
 * 6. Prominent red `SosHeaderButton` / `SosHomeEmergencyBar` do not crowd Customer Home top bar,
 *    and both Admin (`community-sos.tsx`) and Rescue Volunteer (`community-profile.tsx`) fetch
 *    the freshest 5s GPS point via `resolveLatestIncidentNavPoint` before launching Google Maps
 *    (with volunteer `bike` / `car` vehicle mode toggle).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadTsExports(relPath, extraGlobals = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'expo-notifications') {
      return {
        AndroidImportance: { MAX: 5 },
        AndroidNotificationVisibility: { PUBLIC: 1 },
        AndroidNotificationPriority: { MAX: 'max', HIGH: 'high' },
        setNotificationChannelAsync: async () => {},
      };
    }
    if (id === 'expo-constants') return { expoConfig: { extra: {} } };
    if (id === 'expo-speech') return { speak: () => {}, stop: () => {}, getAvailableVoicesAsync: async () => [] };
    if (id === '@react-native-async-storage/async-storage') {
      return { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
    }
    if (id === 'react-native') {
      return { Platform: { OS: 'android' }, Vibration: { vibrate: () => {} } };
    }
    if (id === './nativeAudioBridge') {
      return { playNativeAudio: async () => ({ played: true }), stopNativeAudio: () => {} };
    }
    if (id === './notificationService') {
      return { scheduleLocalNotificationSafe: async () => 'id' };
    }
    if (id === '../utils/speechLocale') {
      return { getExpoSpeechThaiLanguage: () => 'th-TH', resolveBestThaiSpeechVoice: () => undefined };
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', 'process', '__dirname', transpiled);
  fn(customRequire, mod, mod.exports, extraGlobals.process || process, path.dirname(fullPath));
  return mod.exports;
}

// [1/6] Feature flag remains hidden (false) + fail-closed UI components
const flagEval = loadTsExports('src/utils/featureFlagEvaluator.ts');
assert.strictEqual(
  flagEval.DEFAULT_FEATURE_FLAGS.SOS_ACCIDENT_MODULE.is_enabled,
  false,
  'SOS_ACCIDENT_MODULE default MUST stay false (hidden until founder enables)'
);
const sosBtnSrc = read('src/components/SosHeaderButton.tsx');
const guardMatches = sosBtnSrc.match(/if\s*\(!sosEnabled\)\s*return\s*null;/g) || [];
assert.strictEqual(
  guardMatches.length,
  2,
  'Both SosHeaderButton and SosHomeEmergencyBar must return null when SOS_ACCIDENT_MODULE is disabled'
);
assert.ok(sosBtnSrc.includes('height: 38') && sosBtnSrc.includes('minHeight: 48'));
assert.ok(sosBtnSrc.includes('SosHomeEmergencyBar'));
console.log('PASS [1/6]: SOS stays fail-closed hidden while red button/bar design is upgraded');

// [2/6] Native SOS Siren Plugin & app.config.ts variant scoping
const sosPlugin = require('./plugins/withDumriSosSiren.js');
const sirenBuf = sosPlugin.buildSosSirenWavBuffer();
assert.strictEqual(sirenBuf.toString('ascii', 0, 4), 'RIFF');
assert.strictEqual(sirenBuf.toString('ascii', 8, 12), 'WAVE');
assert.strictEqual(sirenBuf.readUInt16LE(20), 1, 'SOS siren WAV must be Linear PCM (format=1)');
assert.strictEqual(sirenBuf.readUInt16LE(22), 1, 'SOS siren WAV must be mono');
const sampleRate = sirenBuf.readUInt32LE(24);
const byteRate = sirenBuf.readUInt32LE(28);
const sirenDurationSec = (sirenBuf.length - 44) / byteRate;
assert.strictEqual(sampleRate, 8000);
assert.ok(sirenDurationSec >= 1.5 && sirenDurationSec < 30, `Siren duration ${sirenDurationSec}s must be in [1.5, 30)`);
assert.ok(sosPlugin.SOS_SIREN_PERMISSIONS.includes('android.permission.VIBRATE'));
assert.ok(sosPlugin.SOS_SIREN_PERMISSIONS.includes('android.permission.RECEIVE_BOOT_COMPLETED'));
assert.ok(!sosPlugin.SOS_SIREN_PERMISSIONS.includes('android.permission.USE_FULL_SCREEN_INTENT'));
assert.ok(!sosPlugin.SOS_SIREN_PERMISSIONS.includes('android.permission.SYSTEM_ALERT_WINDOW'));

const appConfigSrc = read('app.config.ts');
assert.strictEqual(
  (appConfigSrc.match(/includeOrderWakeupPlugin:\s*true/g) || []).length,
  2,
  'merchant & rider must keep includeOrderWakeupPlugin: true'
);
assert.strictEqual(
  (appConfigSrc.match(/includeOrderWakeupPlugin:\s*false/g) || []).length,
  2,
  'customer & admin must keep includeOrderWakeupPlugin: false'
);
assert.strictEqual(
  (appConfigSrc.match(/includeSosSirenPlugin:\s*true/g) || []).length,
  2,
  'customer & admin must enable includeSosSirenPlugin: true'
);
assert.strictEqual(
  (appConfigSrc.match(/includeSosSirenPlugin:\s*false/g) || []).length,
  2,
  'merchant & rider must keep includeSosSirenPlugin: false'
);

for (const variant of ['customer', 'rider', 'merchant', 'admin']) {
  const cfg = loadTsExports('app.config.ts', {
    process: { ...process, env: { ...process.env, APP_VARIANT: variant, EXPO_PUBLIC_APP_VARIANT: variant } },
  }).default({ config: {} });
  assert.ok(
    Array.isArray(cfg.ios.infoPlist.UIBackgroundModes) &&
      cfg.ios.infoPlist.UIBackgroundModes.includes('remote-notification'),
    `${variant} must enable UIBackgroundModes: ['remote-notification'] on iOS`
  );
  const pluginNames = (cfg.plugins || []).map((p) => (Array.isArray(p) ? p[0] : p));
  if (variant === 'customer' || variant === 'admin') {
    assert.ok(pluginNames.includes('./plugins/withDumriSosSiren'), `${variant} must include withDumriSosSiren`);
    assert.ok(!pluginNames.includes('./plugins/withDumriOrderWakeup'), `${variant} must not include withDumriOrderWakeup`);
  } else {
    assert.ok(pluginNames.includes('./plugins/withDumriOrderWakeup'), `${variant} must include withDumriOrderWakeup`);
    assert.ok(!pluginNames.includes('./plugins/withDumriSosSiren'), `${variant} must not include withDumriSosSiren`);
  }
}
console.log(`PASS [2/6]: withDumriSosSiren (${sirenBuf.length}B, ${sirenDurationSec.toFixed(2)}s PCM) & app.config.ts verified across 4 apps`);

// [3/6] Isolated SOS Siren Sound Service (no order marimba chime)
const sosSoundSrc = read('src/services/sosAlertSoundService.ts');
assert.ok(sosSoundSrc.includes("export const SOS_ALERT_CHANNEL_ID = 'dumri-sos-emergency-v1';"));
assert.ok(sosSoundSrc.includes("export const SOS_ALERT_SIREN_CHANNEL_ID = 'dumri-sos-emergency-v2';"));
assert.ok(sosSoundSrc.includes("export const SOS_SIREN_FILENAME = 'dumri_sos_siren.wav';"));
assert.ok(sosSoundSrc.includes('bypassDnd: true'));
assert.ok(sosSoundSrc.includes('playChime: false'), 'SOS siren MUST disable order chime (playChime: false)');
assert.ok(!sosSoundSrc.includes('playWebAudioChime'), 'SOS sound service must NEVER call order marimba chime');
assert.ok(!sosSoundSrc.includes('dumri_order_alert.wav'), 'SOS sound service must NEVER reference order WAV');

const sosSoundMod = loadTsExports('src/services/sosAlertSoundService.ts');
const jsWav = sosSoundMod.buildSosSirenWavBytes();
assert.deepStrictEqual(
  Buffer.from(jsWav),
  sirenBuf,
  'JS runtime siren WAV bytes must match native plugin WAV byte-for-byte'
);
assert.ok(sosSoundMod.getSosSirenDataUri().startsWith('data:audio/wav;base64,'));

assert.ok(read('src/services/orderVoiceAlertService.ts').includes('setupSosEmergencyChannels()'));
const pushTokenSrc = read('src/services/pushTokenService.ts');
assert.ok(
  pushTokenSrc.includes('hasVerifiedNativeOrderAlertSound()') &&
    pushTokenSrc.includes('hasNativeOrderAlertSound()') &&
    pushTokenSrc.includes('hasNativeSosAlertSound()')
);
const notifSvcSrc = read('src/services/notificationService.ts');
assert.ok(notifSvcSrc.includes("channelId === 'dumri-orders-alert-v3'"));
assert.ok(notifSvcSrc.includes('SOS_ALERT_SIREN_CHANNEL_ID') && notifSvcSrc.includes('isSosAlert'));
console.log('PASS [3/6]: Dedicated Hi-Lo SOS siren service & channels isolated from order sounds');

// [4/6] Edge Function dumri-send-push priority + channels
const pushFnSrc = read('supabase/functions/dumri-send-push/index.ts');
assert.ok(pushFnSrc.includes('isSosAlert'));
assert.ok(pushFnSrc.includes('dumri-sos-emergency-v1'));
assert.ok(pushFnSrc.includes('dumri-sos-emergency-v2'));
assert.ok(pushFnSrc.includes('dumri_sos_siren.wav'));
assert.ok(pushFnSrc.includes('ttl: isSosAlert || isOrderAlert ? 120 : 3600'));
assert.ok(
  pushFnSrc.includes('interruptionLevel: isSosAlert || isOrderAlert || isChatAlert ? "time-sensitive" : "active"') ||
    pushFnSrc.includes('interruptionLevel: isSosAlert || isOrderAlert ? "time-sensitive" : "active"')
);
assert.ok(pushFnSrc.includes('NON_SIREN_EVENTS') && pushFnSrc.includes('dumri-orders-alert-v3'));
console.log('PASS [4/6]: dumri-send-push escalates SOS alerts with time-sensitive, ttl=120 & siren channels');

// [5/6] Deep-link routing + cross-tab siren in Customer & Admin layouts
const deepLinkMod = loadTsExports('src/utils/notificationDeepLink.ts');
assert.strictEqual(
  deepLinkMod.resolveCustomerNotificationRoute({ event: 'sos_nearby_alert', incident_id: 42 }),
  '/community-profile?incidentId=42'
);
assert.strictEqual(
  deepLinkMod.resolveCustomerNotificationRoute({ event: 'sos_status_update', incident_id: 99 }),
  '/sos?incidentId=99'
);
assert.strictEqual(
  deepLinkMod.resolveCustomerNotificationRoute({ type: 'sos' }),
  '/sos'
);
assert.strictEqual(
  deepLinkMod.resolveCustomerNotificationRoute({ event: 'order_chat_message', order_id: 7, target: 'rider' }),
  '/chat?orderId=7&target=rider'
);
assert.strictEqual(
  deepLinkMod.resolveCustomerNotificationRoute({ order_id: 15 }),
  '/order?id=15'
);
assert.strictEqual(
  deepLinkMod.resolveCustomerNotificationRoute({ laundry_order_id: 8 }),
  '/laundry-order?id=8'
);
assert.strictEqual(
  deepLinkMod.resolveCustomerNotificationRoute({}),
  '/(customer)/orders'
);

const customerLayoutSrc = read('app/(customer)/_layout.tsx');
assert.ok(customerLayoutSrc.includes('resolveCustomerNotificationRoute'));
assert.ok(customerLayoutSrc.includes('SosAlertSoundService.triggerSosEmergencyAlert'));
assert.ok(customerLayoutSrc.includes("backgroundColor: '#7F1D1D'"));

const adminLayoutSrc = read('app/(admin)/_layout.tsx');
assert.ok(adminLayoutSrc.includes('SosAlertSoundService.triggerSosEmergencyAlert'));
assert.ok(adminLayoutSrc.includes("backgroundColor: '#7F1D1D'"));
console.log('PASS [5/6]: SOS tap deep-links & cross-tab siren banners wired in Customer and Admin layouts');

// [6/6] Home bar separation + Fresh 5s GPS Google Maps nav for Admin & Rescue Volunteers
const customerHomeSrc = read('app/(customer)/index.tsx');
assert.ok(customerHomeSrc.includes('<SosHomeEmergencyBar />'));
const topBarStart = customerHomeSrc.indexOf('styles.topBarRightActions');
const topBarSlice = customerHomeSrc.slice(topBarStart, topBarStart + 400);
assert.ok(!topBarSlice.includes('SosHeaderButton'), 'Customer Home topBarRightActions must NOT crowd SosHeaderButton');

const sosSvcSrc = read('src/services/sosService.ts');
assert.ok(sosSvcSrc.includes('async resolveLatestIncidentNavPoint('));
assert.ok(sosSvcSrc.includes('SosAlertSoundService.playSosSirenAndSpeak'));
assert.ok(!sosSvcSrc.includes('playWebAudioChime'));

const adminSosSrc = read('app/(admin)/community-sos.tsx');
assert.ok(adminSosSrc.includes('resolveLatestIncidentNavPoint'));
assert.ok(adminSosSrc.includes('launchGoogleMapsGpsNavigation'));
assert.ok(adminSosSrc.includes('พิกัด GPS สด:'));
assert.ok(adminSosSrc.includes('นำทาง Google Maps'));
assert.ok(adminSosSrc.includes('callPhoneNumber'));

const volunteerSrc = read('app/community-profile.tsx');
assert.ok(volunteerSrc.includes('dumri_sos_volunteer_nav_mode_v1'));
assert.ok(volunteerSrc.includes('resolveLatestIncidentNavPoint'));
assert.ok(volunteerSrc.includes('launchGoogleMapsGpsNavigation'));
assert.ok(volunteerSrc.includes('sosNavMode'));
assert.ok(volunteerSrc.includes('มอเตอร์ไซค์') && volunteerSrc.includes('รถยนต์/กู้ชีพ'));
assert.ok(volunteerSrc.includes('newestOpen.id'));
console.log('PASS [6/6]: Prominent SOS Home bar + fresh 5s GPS Google Maps nav (Admin & Volunteer bike/car) verified');

console.log('V761_ASSERTIONS_PASSED (6/6)');
