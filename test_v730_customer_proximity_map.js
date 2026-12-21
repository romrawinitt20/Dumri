const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, relPath);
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
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`,
    { filename: fullPath }
  );
  fn(mod.exports, require, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const proximity = loadTsModule('src/utils/customerMapProximity.ts');

const {
  CUSTOMER_MAP_REVEAL_DISTANCE_M,
  CUSTOMER_MAP_REVEAL_ETA_MIN,
  haversineDistanceMeters,
  estimateRiderEtaMinutes,
  shouldTrackRiderProximity,
  evaluateCustomerMapReveal,
} = proximity;

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== v7.30 ShopeeFood-Style Proximity Customer Live Map Tests ===');

// Base coordinates in Si That / Maha Sarakham
const TARGET_LAT = 16.25182;
const TARGET_LNG = 103.25892;

// Offset helper (~111,111 m per degree latitude)
function offsetNorthMeters(lat, meters) {
  return lat + meters / 111111;
}

test('1. Constants match founder specification (300m / 2 min)', () => {
  assert.strictEqual(CUSTOMER_MAP_REVEAL_DISTANCE_M, 300);
  assert.strictEqual(CUSTOMER_MAP_REVEAL_ETA_MIN, 2);
});

test('2. Food order preparing / rider_assigned keeps tracking & map completely OFF', () => {
  for (const st of ['pending_payment', 'placed', 'merchant_accepted', 'preparing', 'ready_for_pickup', 'rider_assigned']) {
    const r = evaluateCustomerMapReveal({
      status: st,
      riderId: 42,
      isPassengerRide: false,
      hasRealRiderGps: true,
      riderLat: offsetNorthMeters(TARGET_LAT, 100),
      riderLng: TARGET_LNG,
      targetLat: TARGET_LAT,
      targetLng: TARGET_LNG,
      vehicleType: 'bike',
    });
    assert.strictEqual(r.shouldTrack, false, `Expected shouldTrack=false for food status=${st}`);
    assert.strictEqual(r.showLiveMap, false, `Expected showLiveMap=false for food status=${st}`);
    assert.strictEqual(r.reason, 'awaiting_delivery');
  }
});

test('3. Passenger ride rider_assigned tracks rider: hidden at ~2 km, revealed at <= 300m or <= 2 min', () => {
  const farRes = evaluateCustomerMapReveal({
    status: 'rider_assigned',
    riderId: 42,
    isPassengerRide: true,
    hasRealRiderGps: true,
    riderLat: offsetNorthMeters(TARGET_LAT, 2000),
    riderLng: TARGET_LNG,
    riderSpeedKmh: 22,
    targetLat: TARGET_LAT,
    targetLng: TARGET_LNG,
    vehicleType: 'bike',
  });
  assert.strictEqual(farRes.shouldTrack, true);
  assert.strictEqual(farRes.showLiveMap, false);
  assert.strictEqual(farRes.reason, 'far_away');
  assert.ok(farRes.straightDistM > 1900 && farRes.straightDistM < 2100);

  const nearRes = evaluateCustomerMapReveal({
    status: 'rider_assigned',
    riderId: 42,
    isPassengerRide: true,
    hasRealRiderGps: true,
    riderLat: offsetNorthMeters(TARGET_LAT, 220),
    riderLng: TARGET_LNG,
    riderSpeedKmh: 22,
    targetLat: TARGET_LAT,
    targetLng: TARGET_LNG,
    vehicleType: 'bike',
  });
  assert.strictEqual(nearRes.shouldTrack, true);
  assert.strictEqual(nearRes.showLiveMap, true);
  assert.strictEqual(nearRes.reason, 'within_300m');
});

test('4. Food delivering at ~2.5 km (22 km/h) tracks proximity but keeps live map hidden', () => {
  const res = evaluateCustomerMapReveal({
    status: 'delivering',
    riderId: 12,
    isPassengerRide: false,
    hasRealRiderGps: true,
    riderLat: offsetNorthMeters(TARGET_LAT, 2500),
    riderLng: TARGET_LNG,
    riderSpeedKmh: 22,
    targetLat: TARGET_LAT,
    targetLng: TARGET_LNG,
    vehicleType: 'bike',
  });
  assert.strictEqual(res.shouldTrack, true);
  assert.strictEqual(res.showLiveMap, false);
  assert.strictEqual(res.reason, 'far_away');
  assert.ok(res.etaMin > 2, `Expected etaMin > 2, got ${res.etaMin}`);
});

test('5. Food delivering at ~250 m auto-reveals map via within_300m', () => {
  const res = evaluateCustomerMapReveal({
    status: 'delivering',
    riderId: 12,
    isPassengerRide: false,
    hasRealRiderGps: true,
    riderLat: offsetNorthMeters(TARGET_LAT, 250),
    riderLng: TARGET_LNG,
    riderSpeedKmh: 12,
    targetLat: TARGET_LAT,
    targetLng: TARGET_LNG,
    vehicleType: 'bike',
  });
  assert.strictEqual(res.shouldTrack, true);
  assert.strictEqual(res.showLiveMap, true);
  assert.strictEqual(res.shouldLatchUnlock, true);
  assert.strictEqual(res.reason, 'within_300m');
});

test('6. Food delivering at ~520 m (24 km/h, ~1.7 min) auto-reveals map via within_2min', () => {
  const res = evaluateCustomerMapReveal({
    status: 'delivering',
    riderId: 12,
    isPassengerRide: false,
    hasRealRiderGps: true,
    riderLat: offsetNorthMeters(TARGET_LAT, 520),
    riderLng: TARGET_LNG,
    riderSpeedKmh: 24,
    targetLat: TARGET_LAT,
    targetLng: TARGET_LNG,
    vehicleType: 'bike',
  });
  assert.strictEqual(res.shouldTrack, true);
  assert.strictEqual(res.showLiveMap, true);
  assert.strictEqual(res.shouldLatchUnlock, true);
  assert.strictEqual(res.reason, 'within_2min');
  assert.ok(res.straightDistM > 300, 'Distance should be > 300m so ETA rule triggers');
  assert.ok(res.etaMin <= 2, `Expected etaMin <= 2, got ${res.etaMin}`);
});

test('7. Hysteresis latch keeps live map open even if GPS briefly drifts back to ~400 m', () => {
  const res = evaluateCustomerMapReveal({
    status: 'delivering',
    riderId: 12,
    isPassengerRide: false,
    hasRealRiderGps: true,
    riderLat: offsetNorthMeters(TARGET_LAT, 400),
    riderLng: TARGET_LNG,
    riderSpeedKmh: 10,
    targetLat: TARGET_LAT,
    targetLng: TARGET_LNG,
    vehicleType: 'bike',
    alreadyUnlocked: true,
  });
  assert.strictEqual(res.shouldTrack, true);
  assert.strictEqual(res.showLiveMap, true);
  assert.strictEqual(res.reason, 'latched');
});

test('8. Server/rider approaching flag unlocks map immediately during delivery', () => {
  const res = evaluateCustomerMapReveal({
    status: 'delivering',
    riderId: 12,
    isPassengerRide: false,
    hasRealRiderGps: false,
    targetLat: TARGET_LAT,
    targetLng: TARGET_LNG,
    isApproachingFlag: true,
  });
  assert.strictEqual(res.shouldTrack, true);
  assert.strictEqual(res.showLiveMap, true);
  assert.strictEqual(res.shouldLatchUnlock, true);
  assert.strictEqual(res.reason, 'approaching_flag');
});

test('9. Terminal statuses (delivered, cancelled, merchant_rejected) stop tracking and hide map', () => {
  for (const st of ['delivered', 'cancelled', 'merchant_rejected']) {
    const res = evaluateCustomerMapReveal({
      status: st,
      riderId: 12,
      isPassengerRide: false,
      hasRealRiderGps: true,
      riderLat: TARGET_LAT,
      riderLng: TARGET_LNG,
      targetLat: TARGET_LAT,
      targetLng: TARGET_LNG,
      alreadyUnlocked: true,
      isApproachingFlag: true,
    });
    assert.strictEqual(res.shouldTrack, false, `Expected shouldTrack=false for ${st}`);
    assert.strictEqual(res.showLiveMap, false, `Expected showLiveMap=false for ${st}`);
    assert.strictEqual(res.reason, 'terminal');
  }
});

test('10. Haversine & ETA helpers handle zero/arrival guard cleanly', () => {
  const d0 = haversineDistanceMeters(TARGET_LAT, TARGET_LNG, TARGET_LAT, TARGET_LNG);
  assert.strictEqual(Math.round(d0), 0);
  assert.strictEqual(estimateRiderEtaMinutes(30, 20, 'bike'), 0);
  assert.strictEqual(shouldTrackRiderProximity({ status: 'delivering', riderId: 0 }), false);
});

test('11. RealTimeRiderMap.tsx gates Broadcast, rider_locations polling, and DumriMapWebView on revealState', () => {
  const mapSrc = fs.readFileSync(
    path.join(__dirname, 'src/components/RealTimeRiderMap.tsx'),
    'utf8'
  );
  assert.ok(
    mapSrc.includes("from '../utils/customerMapProximity'"),
    'RealTimeRiderMap must import customerMapProximity'
  );
  assert.ok(
    mapSrc.includes('!revealState.shouldTrack) return;'),
    'Realtime Broadcast and rider_locations polling must be gated by !revealState.shouldTrack'
  );
  const gateOccurrences = (mapSrc.match(/!revealState\.shouldTrack\) return;/g) || []).length;
  assert.ok(
    gateOccurrences >= 2,
    `Expected at least 2 shouldTrack gates (Broadcast + polling), found ${gateOccurrences}`
  );
  assert.ok(
    mapSrc.includes('if (!revealState.showLiveMap)'),
    'RealTimeRiderMap must return ShopeeFood-style status card when !revealState.showLiveMap'
  );
  assert.ok(
    mapSrc.includes('proximityStatusCard'),
    'RealTimeRiderMap must define proximityStatusCard UI'
  );
  assert.ok(
    mapSrc.includes('hasUnlockedLiveMap'),
    'RealTimeRiderMap must latch hasUnlockedLiveMap to prevent flicker'
  );
  assert.ok(
    mapSrc.includes('onProximityStateChange'),
    'RealTimeRiderMap must notify parent via onProximityStateChange'
  );
});

test('12. app/order.tsx hides map block on terminal/unpaid statuses and wires proximity state', () => {
  const orderSrc = fs.readFileSync(path.join(__dirname, 'app/order.tsx'), 'utf8');
  assert.ok(
    orderSrc.includes("!['cancelled', 'merchant_rejected', 'delivered', 'pending_payment'].includes(orderStatus)"),
    'order.tsx must hide map container on cancelled/merchant_rejected/delivered/pending_payment'
  );
  assert.ok(
    orderSrc.includes('mapProximityState'),
    'order.tsx must track mapProximityState'
  );
  assert.ok(
    orderSrc.includes('onProximityStateChange={setMapProximityState}'),
    'order.tsx must pass onProximityStateChange to RealTimeRiderMap'
  );
  assert.ok(
    orderSrc.includes('serviceType={meta.serviceType}'),
    'order.tsx must pass serviceType to RealTimeRiderMap'
  );
  assert.ok(
    orderSrc.includes('isApproaching={Boolean(o.is_approaching)}'),
    'order.tsx must pass isApproaching to RealTimeRiderMap'
  );
  assert.ok(
    orderSrc.includes("!mapProximityState.showLiveMap && { height: undefined, backgroundColor: '#FFFFFF' }"),
    'order.tsx must collapse fixed mapFrame height when live map is hidden'
  );
});

console.log(`\nALL ${passed} v7.30 TESTS PASSED!`);
