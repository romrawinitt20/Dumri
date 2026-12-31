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
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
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

console.log('=== v7.32 Direct Google Maps Nav, Clean Rider Wallet & Customer Delivered Alert Tests ===');

const navHelper = loadTsModule('src/utils/navigationHelper.ts', {
  'react-native': {
    Platform: { OS: 'android' },
    Linking: { openURL: async () => {}, canOpenURL: async () => false },
    Alert: { alert: () => {} },
  },
});

test('1. buildGpsNavigationUrls generates clean Android Google Maps intents (mode=l bike / mode=d car) & universal URLs', () => {
  const bike = navHelper.buildGpsNavigationUrls(
    { lat: 16.25182, lng: 103.25892, name: 'DUMRI Coffee' },
    { lat: 16.25, lng: 103.25 },
    'bike'
  );
  assert.strictEqual(bike.androidIntentUrl, 'google.navigation:q=16.251820,103.258920&mode=l');
  assert.strictEqual(bike.androidDrivingFallbackUrl, 'google.navigation:q=16.251820,103.258920&mode=d');
  assert.ok(!bike.androidIntentUrl.includes('&hl=th'), 'google.navigation: URI must not append non-standard &hl=th');
  assert.ok(bike.universalUrl.includes('travelmode=two-wheeler'));
  assert.ok(bike.universalUrl.includes('dir_action=navigate&hl=th'));

  const car = navHelper.buildGpsNavigationUrls(
    { lat: 16.25182, lng: 103.25892, name: 'Customer' },
    null,
    'car'
  );
  assert.strictEqual(car.androidIntentUrl, 'google.navigation:q=16.251820,103.258920&mode=d');
  assert.ok(car.universalUrl.includes('travelmode=driving'));
});

test('2. resolveVerifiedNavCoords accepts real coords and rejects zero/invalid coords', () => {
  const valid = navHelper.resolveVerifiedNavCoords({
    lat: '16.25182',
    lng: '103.25892',
    name: 'DUMRI Coffee',
    address: 'ถ.ศรีสวัสดิ์ดำเนิน',
  });
  assert.strictEqual(valid.hasExactCoords, true);
  assert.strictEqual(valid.lat, 16.25182);
  assert.strictEqual(valid.lng, 103.25892);
  assert.ok(valid.label.includes('DUMRI Coffee'));

  const missing = navHelper.resolveVerifiedNavCoords({
    lat: 0,
    lng: null,
    name: 'บ้านลูกค้า',
  });
  assert.strictEqual(missing.hasExactCoords, false);
  assert.strictEqual(missing.lat, null);
  assert.strictEqual(missing.lng, null);
});

test('3. navigationHelper.ts launches Android google.navigation: directly without Android 11+ canOpenURL blocker', () => {
  const src = read('src/utils/navigationHelper.ts');
  const androidBlock = src
    .slice(src.indexOf("if (Platform.OS === 'android')"), src.indexOf("else if (Platform.OS === 'ios')"))
    .replace(/\/\/[^\n]*/g, '');
  assert.ok(androidBlock.includes('await Linking.openURL(androidIntentUrl)'), 'Must open androidIntentUrl directly');
  assert.ok(!androidBlock.includes('Linking.canOpenURL'), 'Must NOT gate Android 11+ google.navigation: on canOpenURL');
});

test('4. app/(rider)/active-job.tsx removes InAppNavigationMap & isFullscreenNav, uses direct Google Maps launch & preserves live GPS broadcast', () => {
  const activeJob = read('app/(rider)/active-job.tsx');
  assert.ok(!activeJob.includes('<InAppNavigationMap'), 'Must remove <InAppNavigationMap WebView from active-job.tsx');
  assert.ok(!activeJob.includes('isFullscreenNav'), 'Must remove isFullscreenNav stuck-screen state');
  assert.ok(activeJob.includes('launchGoogleMapsGpsNavigation'), 'Must launch Google Maps directly');
  assert.ok(activeJob.includes('resolveVerifiedNavCoords'), 'Must verify destination coordinates before launching Google Maps');
  assert.ok(activeJob.includes('gmapsHubCard'), 'Must render compact Google Maps Navigation Hub card');
  assert.ok(activeJob.includes('useRiderLiveNavigationGps'), 'Must preserve live rider GPS hook for customer proximity map');
  const gpsSrc = read('src/utils/riderNavigationGps.ts');
  assert.ok(gpsSrc.includes('order_track_'), 'riderNavigationGps must preserve live order_track_ Broadcast');
  assert.ok(gpsSrc.includes('rider_locations'), 'riderNavigationGps must preserve rider_locations DB checkpoints');
});

test('5. Rider wallet & rider home remove กันคิวงานเงินสดอยู่ and รับงานเงินสดได้อีก boxes', () => {
  const wallet = read('app/(rider)/wallet.tsx');
  assert.ok(!wallet.includes('กันคิวงานเงินสดอยู่'), 'wallet.tsx must remove กันคิวงานเงินสดอยู่ box');
  assert.ok(!wallet.includes('รับงานเงินสดได้อีก'), 'wallet.tsx must remove รับงานเงินสดได้อีก box');
  assert.ok(wallet.includes('กระเป๋าเติมเงินรับงานเงินสด (Prepaid)'), 'wallet.tsx must keep clean balance card');

  const riderIndex = read('app/(rider)/index.tsx');
  assert.ok(!riderIndex.includes('รับงานเงินสดได้อีก'), 'rider index.tsx banner must remove รับงานเงินสดได้อีก text');
});

test('6. SQL migration & dumri-send-push deliver typed customer order_delivered notification on default channel', () => {
  const sql = read('supabase/migrations/20261221110000_v732_customer_delivered_notification.sql');
  assert.ok(sql.includes("'order_delivered'"));
  assert.ok(sql.includes("'target_app_variant', 'customer'"));
  assert.ok(sql.includes("'order'::public.notif_type"));
  assert.ok(sql.includes('จัดส่งสำเร็จแล้ว!'));
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_rider_set_status(bigint, public.order_status, text) FROM PUBLIC, anon;'));

  const pushFn = read('supabase/functions/dumri-send-push/index.ts');
  assert.ok(pushFn.includes('const isPartnerVariant = tokenVariant === "merchant" || tokenVariant === "rider"'));
  assert.ok(
    pushFn.includes('const tokenChannelId = isChatAlert') &&
      pushFn.includes(': !isPartnerVariant') &&
      pushFn.includes(': "default"'),
    'dumri-send-push must isolate chat alerts to dumri-chat-alert-v1 and non-partner order_delivered to default'
  );
});

test('7. Customer layout handles order_delivered Realtime + orders UPDATE fallback + warm & cold-start tap deep link', () => {
  const custLayout = read('app/(customer)/_layout.tsx');
  assert.ok(custLayout.includes('deliveredNotifiedOrderIdsRef'));
  assert.ok(custLayout.includes('triggerDeliveredAlert'));
  assert.ok(custLayout.includes("nd.event === 'order_delivered'"));
  assert.ok(custLayout.includes("nextRow?.status === 'delivered' && prevRow?.status !== 'delivered'"));
  assert.ok(custLayout.includes("CustomerNotificationService.playAlertSound('delivered')"));
  assert.ok(custLayout.includes("consumeColdStartNotificationResponse('customer'"));
  assert.ok(custLayout.includes('addNotificationResponseReceivedListener'));
});

console.log(`\nALL ${passed} v7.32 TESTS PASSED!`);
