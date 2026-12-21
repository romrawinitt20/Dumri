const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = __dirname;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function walkFiles(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.temp') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, results);
    } else if (/\.(ts|tsx|js|mjs|cjs|json)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function loadTsModule(relPath, customRequire) {
  const fullPath = path.join(ROOT, relPath);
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
  const req = customRequire || require;
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(req, mod, mod.exports);
  return mod.exports;
}

// 1. ZERO Secret Leakage across all tracked source directories
const secretPattern = new RegExp('AIza' + 'Sy');
const scanTargets = ['app', 'src', 'plugins', 'supabase', 'scripts'].map((d) => path.join(ROOT, d));
const filesToScan = [path.join(ROOT, 'app.config.ts')];
for (const dir of scanTargets) walkFiles(dir, filesToScan);
for (const file of filesToScan) {
  const content = fs.readFileSync(file, 'utf8');
  assert.ok(!secretPattern.test(content), `Google Maps API key MUST NOT appear in ${file}`);
}
console.log(`PASS [1/7]: Zero Google API key leakage across ${filesToScan.length} source files`);

// 2. Google Route Edge Function & Client Polyline Decoder
const edgeSrc = read('supabase/functions/dumri-google-route/index.ts');
assert.ok(edgeSrc.includes('directions/v2:computeRoutes'), 'Must call Google Routes API v2');
assert.ok(edgeSrc.includes('TWO_WHEELER'), 'Must support TWO_WHEELER motorcycle routing');
assert.ok(edgeSrc.includes('TRAFFIC_UNAWARE'), 'Must use TRAFFIC_UNAWARE Essentials free tier');
assert.ok(edgeSrc.includes('languageCode: "th"'), 'Must request Thai instructions');
assert.ok(edgeSrc.includes('ARRIVAL_SHORTCIRCUIT_METERS = 40'), 'Must short-circuit <= 40m');
assert.ok(edgeSrc.includes('role !== "rider" && role !== "admin"'), 'Must restrict to active rider/admin JWT');
assert.ok(edgeSrc.includes('GOOGLE_MAPS_API_KEY'), 'Must read key from Deno.env');

const routeSvc = loadTsModule('src/services/googleRouteService.ts', (id) => {
  if (id === '../lib/supabase') {
    return {
      supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'anon',
    };
  }
  return require(id);
});
// Classic Google polyline test vector: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" -> (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
const decoded = routeSvc.decodeGooglePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
assert.strictEqual(decoded.length, 3, 'Expected 3 decoded points');
assert.ok(Math.abs(decoded[0][0] - 38.5) < 1e-4 && Math.abs(decoded[0][1] - -120.2) < 1e-4);
assert.ok(Math.abs(decoded[2][0] - 43.252) < 1e-4 && Math.abs(decoded[2][1] - -126.453) < 1e-4);
console.log('PASS [2/7]: dumri-google-route hardened + decodeGooglePolyline verified');

// 3. InAppNavigationMap: Stationary Deadband + <= 40m Arrival Guard + Google Routes v2 + Google Maps Colors + v7.24 Invariants
const navSrc = read('src/components/InAppNavigationMap.tsx');
assert.ok(navSrc.includes('STATIONARY_SPEED_KMH = 5'), 'Missing STATIONARY_SPEED_KMH deadband');
assert.ok(navSrc.includes('STATIONARY_DRIFT_M = 6'), 'Missing STATIONARY_DRIFT_M deadband');
assert.ok(navSrc.includes('ARRIVAL_GUARD_M = 40'), 'Missing <= 40m arrival guard');
assert.ok(navSrc.includes("msg.type === 'INJECT_GOOGLE_ROUTE'"), 'Missing INJECT_GOOGLE_ROUTE WebView handler');
assert.ok(navSrc.includes('#137333'), 'Missing Google Maps emerald HUD #137333');
assert.ok(navSrc.includes('#4285F4') && navSrc.includes('#1967D2'), 'Missing Google Blue route styling');
assert.ok(!navSrc.includes('leaflet-rotate'), 'v7.24 invariant: no leaflet-rotate');
assert.ok(navSrc.includes('center: [riderLat, riderLng]'), 'v7.24 invariant: rider dead center');
assert.ok(!navSrc.includes('aheadM'), 'v7.24 invariant: no look-ahead offset');
assert.ok(!navSrc.includes('เริ่มการนำทางด้วยจีพีเอสจริง'), 'Technical phrase must be stripped from intro speech');
console.log('PASS [3/7]: InAppNavigationMap stationary lock, <=40m guard & Google Maps HUD verified');

// 4. Google Thai Voice Priority & Speech Cleaning
const speechLocale = loadTsModule('src/utils/speechLocale.ts');
const chosenNeural = speechLocale.resolveBestThaiSpeechVoice([
  { identifier: 'com.samsung.SMT-th-TH-female', name: 'Samsung Thai', language: 'th-TH' },
  { identifier: 'th-th-x-mol-local', name: 'Google Thai Local', language: 'th-TH' },
  { identifier: 'th-th-x-mol-network', name: 'Google Thai Neural', language: 'th-TH' },
]);
assert.strictEqual(chosenNeural, 'th-th-x-mol-network', 'Must strictly rank Google Neural Thai #1');
const chosenLocal = speechLocale.resolveBestThaiSpeechVoice([
  { identifier: 'com.samsung.SMT-th-TH-female', name: 'Samsung Thai', language: 'th-TH' },
  { identifier: 'th-th-x-mol-local', name: 'Google Thai Local', language: 'th-TH' },
]);
assert.strictEqual(chosenLocal, 'th-th-x-mol-local', 'Must rank Google Local Thai above Samsung TTS');

const voiceSvc = loadTsModule('src/services/googleMapsVoiceService.ts', (id) => {
  if (id === 'react-native') return { Platform: { OS: 'android' } };
  if (id === 'expo-speech') return { speak: () => {}, stop: () => {}, getAvailableVoicesAsync: async () => [] };
  if (id === '../utils/speechLocale') return speechLocale;
  return require(id);
});
const cleaned = voiceSvc.formatGoogleMapsThaiNavSpeech(
  'เลี้ยวซ้าย เข้าสู่ ถ. มหาวิทยาลัยมหาสารคาม\nถนนที่จำกัดการใช้งานเป็นบางช่วง\nปลายทางจะอยู่ทางซ้าย'
);
assert.ok(!cleaned.includes('ถนนที่จำกัดการใช้งาน'), 'Must strip Google restriction advisory line from voice');
assert.ok(cleaned.includes('ถนน มหาวิทยาลัยมหาสารคาม'), 'Must expand ถ. to ถนน');
const cleanedEng = voiceSvc.formatGoogleMapsThaiNavSpeech('เลี้ยวขวา Mahasarakham University Road');
assert.ok(cleanedEng.includes('ถนน') && !/\bRoad\b/.test(cleanedEng), 'Must normalize English Road to ถนน');
const googleTurn = voiceSvc.buildTurnStageSpeech({
  stage: 'medium',
  distanceM: 150,
  shortAction: 'เลี้ยวซ้าย',
  googleInstruction: 'เลี้ยวซ้าย เข้าสู่ ถ. มหาวิทยาลัยมหาสารคาม',
});
assert.ok(googleTurn.includes('อีก 150 ม.') && googleTurn.includes('เลี้ยวซ้าย'), 'Must use Google Thai turn text');
console.log('PASS [4/7]: Google Thai Neural voice priority & speech formatter verified');

// 5. Global QuickToastHost & Blocking OK Popups Removed
const rootLayoutSrc = read('app/_layout.tsx');
assert.ok(rootLayoutSrc.includes('<QuickToastHost />'), 'Root layout must mount QuickToastHost');
const ordersSrc = read('app/(merchant)/orders.tsx');
assert.ok(!ordersSrc.includes("showAlert('อัปเดตสำเร็จ'"), 'orders.tsx must remove blocking อัปเดตสำเร็จ alert');
assert.ok(ordersSrc.includes('showQuickToast('), 'orders.tsx must use showQuickToast');
const laundrySrc = read('app/(merchant)/laundry.tsx');
assert.ok(!laundrySrc.includes("showAlert('ส่งแจ้งเตือน QR แล้ว'"), 'laundry.tsx must remove blocking QR alert');
assert.ok(!laundrySrc.includes("showAlert('พร้อมส่งคืนแล้ว'"), 'laundry.tsx must remove blocking ready alert');
assert.ok(laundrySrc.includes('showQuickToast('), 'laundry.tsx must use showQuickToast');
const merchantIndexSrc = read('app/(merchant)/index.tsx');
assert.ok(!merchantIndexSrc.includes("next ? 'เปิดรับออเดอร์แล้ว' : 'ปิดรับออเดอร์ชั่วคราว'"), 'merchant index.tsx must remove blocking open/close alert');
assert.ok(merchantIndexSrc.includes('showQuickToast('), 'merchant index.tsx must use showQuickToast');
const activeJobSrc = read('app/(rider)/active-job.tsx');
assert.ok(!activeJobSrc.includes("showAlert('บันทึกรูปรับอาหารสำเร็จ!"), 'active-job.tsx must remove blocking pickup photo alert');
assert.ok(!activeJobSrc.includes("showAlert(\n        '🔔 ส่งแจ้งเตือนเรียบร้อยแล้ว!'"), 'active-job.tsx must remove blocking approaching alert');
assert.ok(activeJobSrc.includes('showQuickToast('), 'active-job.tsx must use showQuickToast');
console.log('PASS [5/7]: QuickToastHost mounted & blocking OK popups replaced across 4 screens');

// 6. Auto-Pop Orders/Jobs + Notification Tap Listener + Rider 15s Chat Leak Fix
const merchantLayoutSrc = read('app/(merchant)/_layout.tsx');
assert.ok(merchantLayoutSrc.includes('autoPopMerchantOrdersIfNeeded'), 'Merchant layout must auto-pop orders across tabs');
assert.ok(merchantLayoutSrc.includes('addNotificationResponseReceivedListener'), 'Merchant layout must handle OS notification tap');
const riderLayoutSrc = read('app/(rider)/_layout.tsx');
assert.ok(riderLayoutSrc.includes('isOnNonJobTab'), 'Rider layout must auto-pop job queue across non-job tabs');
assert.ok(riderLayoutSrc.includes('addNotificationResponseReceivedListener'), 'Rider layout must handle OS notification tap');
const subscribeGlobalCount = (riderLayoutSrc.match(/OrderChatService\.subscribeGlobal\(/g) || []).length;
assert.strictEqual(subscribeGlobalCount, 1, `Expected exactly 1 OrderChatService.subscribeGlobal call in rider layout, got ${subscribeGlobalCount}`);
console.log('PASS [6/7]: Auto-pop navigation, notification tap listeners & rider chat leak fix verified');

// 7. Native v8 Wake-Up Plugin (Scoped ONLY to Merchant & Rider + Valid RIFF/WAVE Extraction)
const appConfigSrc = read('app.config.ts');
assert.ok(appConfigSrc.includes('./plugins/withDumriOrderWakeup'), 'app.config.ts must wire withDumriOrderWakeup');
const wakeupTrueMatches = (appConfigSrc.match(/includeOrderWakeupPlugin:\s*true/g) || []).length;
const wakeupFalseMatches = (appConfigSrc.match(/includeOrderWakeupPlugin:\s*false/g) || []).length;
assert.strictEqual(wakeupTrueMatches, 2, 'Only merchant & rider may enable includeOrderWakeupPlugin');
assert.strictEqual(wakeupFalseMatches, 2, 'customer & admin MUST disable includeOrderWakeupPlugin');

const wakeupPlugin = require('./plugins/withDumriOrderWakeup.js');
assert.ok(wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.WAKE_LOCK'));
assert.ok(wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.VIBRATE'));
assert.ok(wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.RECEIVE_BOOT_COMPLETED'));
assert.ok(!wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.USE_FULL_SCREEN_INTENT'), 'Must not request Play-restricted USE_FULL_SCREEN_INTENT');
assert.ok(!wakeupPlugin.WAKEUP_PERMISSIONS.includes('android.permission.SYSTEM_ALERT_WINDOW'), 'Must not request Play-restricted SYSTEM_ALERT_WINDOW');
const wakeupSrc = read('plugins/withDumriOrderWakeup.js');
assert.ok(wakeupSrc.includes('android:showWhenLocked') && wakeupSrc.includes('android:turnScreenOn'));
const wavBuf = wakeupPlugin.extractOrderVoiceWavBuffer(ROOT);
assert.ok(wavBuf.length > 1000, `Expected real WAV voice buffer, got ${wavBuf.length} bytes`);
assert.strictEqual(wavBuf.toString('ascii', 0, 4), 'RIFF');
assert.strictEqual(wavBuf.toString('ascii', 8, 12), 'WAVE');
const voiceAlertSrc = read('src/services/orderVoiceAlertService.ts');
assert.ok(voiceAlertSrc.includes('ORDER_ALERT_WAKEUP_CHANNEL_ID') && voiceAlertSrc.includes('dumri_order_alert.wav'));
console.log(`PASS [7/7]: withDumriOrderWakeup plugin scoped & WAV extracted (${wavBuf.length} bytes)`);

console.log('V727_ASSERTIONS_PASSED (7/7)');
