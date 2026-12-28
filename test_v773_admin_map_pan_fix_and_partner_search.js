const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ PASS: ${name}`);
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n   ${err.message}`);
    process.exitCode = 1;
  }
}

const fleetService = read('src/services/fleetService.ts');
const adminIndex = read('app/(admin)/index.tsx');
const mapNative = read('src/components/DumriMapWebView.native.tsx');
const mapWeb = read('src/components/DumriMapWebView.tsx');
const realtimeMap = read('src/components/RealTimeRiderMap.tsx');
const rideScreen = read('app/ride.tsx');
const googleRideHtml = read('src/utils/googleMapsRideHtml.ts');
const orderScreen = read('app/order.tsx');
const pkg = JSON.parse(read('package.json'));

test('1. fleetService.ts enables smooth 1-finger Leaflet panning & viewport lock', () => {
  assert(
    fleetService.includes('content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"'),
    'Missing locked viewport meta in fleetService.ts'
  );
  assert(
    fleetService.includes('touch-action: none;'),
    'Missing touch-action: none in fleetService.ts'
  );
  assert(
    fleetService.includes('dragging: true') && fleetService.includes('tap: false') && fleetService.includes('inertia: true'),
    'Missing Leaflet dragging/tap:false/inertia config in fleetService.ts'
  );
  assert(
    fleetService.includes('L.DomEvent.disableClickPropagation(layerControlsEl)') &&
      fleetService.includes('L.DomEvent.disableScrollPropagation(layerControlsEl)'),
    'Missing DomEvent propagation guards on layer-controls'
  );
  assert(
    fleetService.includes("payload.type === 'INVALIDATE_SIZE'") &&
      fleetService.includes("payload.type === 'PAN_BY'"),
    'Missing INVALIDATE_SIZE / PAN_BY host handlers in fleetService.ts'
  );
});

test('2. DumriMapWebView native & web forward touch callbacks while preserving v746 security', () => {
  for (const [label, src] of [
    ['DumriMapWebView.native.tsx', mapNative],
    ['DumriMapWebView.tsx', mapWeb],
  ]) {
    assert(src.includes('onTouchStart?: () => void;'), `${label} missing onTouchStart prop`);
    assert(src.includes('onTouchEnd?: () => void;'), `${label} missing onTouchEnd prop`);
    assert(src.includes('onTouchCancel?: () => void;'), `${label} missing onTouchCancel prop`);
    assert(src.includes('onTouchStart={onTouchStart}'), `${label} does not forward onTouchStart`);
  }
  assert(mapNative.includes('nestedScrollEnabled={true}'), 'Missing nestedScrollEnabled={true}');
  assert(mapNative.includes('bounces={false}'), 'Missing bounces={false}');
  assert(mapNative.includes('overScrollMode="never"'), 'Missing overScrollMode="never"');
  assert(
    mapNative.includes('width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no') &&
      mapNative.includes('touch-action:none;'),
    'safeEmbedHtml missing viewport lock / touch-action:none'
  );
  // v746 security invariants
  assert(mapNative.includes("originWhitelist={['https://localhost*', 'about:blank']}"), 'originWhitelist mutated');
  assert(mapNative.includes('domStorageEnabled={false}'), 'domStorageEnabled mutated');
  assert(mapNative.includes('allowFileAccess={false}'), 'allowFileAccess mutated');
  assert(mapNative.includes('allowUniversalAccessFromFileURLs={false}'), 'allowUniversalAccessFromFileURLs mutated');
  assert(mapNative.includes('setSupportMultipleWindows={false}'), 'setSupportMultipleWindows mutated');
  assert(mapNative.includes('mixedContentMode="never"'), 'mixedContentMode mutated');
  assert(mapNative.includes('onShouldStartLoadWithRequest='), 'onShouldStartLoadWithRequest missing');
  assert(mapNative.includes("location.origin !== 'https://localhost'"), 'postMessage origin check missing');
});

test('3. Sibling inline HTML maps lock viewport & touch-action (Rule #43) and order.tsx locks ScrollView', () => {
  for (const [label, src] of [
    ['RealTimeRiderMap.tsx', realtimeMap],
    ['app/ride.tsx', rideScreen],
    ['googleMapsRideHtml.ts', googleRideHtml],
  ]) {
    assert(
      src.includes('content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"'),
      `${label} missing maximum-scale=1.0, user-scalable=no`
    );
    assert(src.includes('touch-action: none;'), `${label} missing touch-action: none`);
  }
  assert(
    orderScreen.includes('const [riderMapTouchActive, setRiderMapTouchActive] = useState(false);'),
    'order.tsx missing riderMapTouchActive state'
  );
  assert(
    orderScreen.includes('scrollEnabled={!riderMapTouchActive}'),
    'order.tsx ScrollView missing scrollEnabled={!riderMapTouchActive}'
  );
  assert(
    orderScreen.includes('if (mapProximityState.showLiveMap) setRiderMapTouchActive(true);'),
    'order.tsx missing live map touch lock activation'
  );
});

test('4. Admin Fleet Map locks parent ScrollView, supports expand toggle, and enables cross-scope search', () => {
  assert(
    adminIndex.includes('scrollEnabled={!fleetMapTouchActive}'),
    'Admin map ScrollView missing scrollEnabled={!fleetMapTouchActive}'
  );
  assert(
    adminIndex.includes('keyboardShouldPersistTaps="handled"'),
    'Admin map ScrollView missing keyboardShouldPersistTaps="handled"'
  );
  assert(
    adminIndex.includes('fleetMapExpanded ? 520 : 360') &&
      adminIndex.includes("type: 'INVALIDATE_SIZE'"),
    'Admin map missing expandable height / INVALIDATE_SIZE'
  );
  assert(
    adminIndex.includes('const [fleetPartnerSearch, setFleetPartnerSearch] = useState<string>(\'\');'),
    'Missing fleetPartnerSearch state'
  );
  assert(
    adminIndex.includes('allScopedRiders.filter(matchesFleetRider)') &&
      adminIndex.includes('allScopedShops.filter(matchesFleetShop)'),
    'Search must match across allScopedRiders and allScopedShops'
  );
  assert(
    adminIndex.includes('handleQuickJumpToPartner') &&
      adminIndex.includes('handleFocusRider(item.rider)') &&
      adminIndex.includes('handleFocusShop(item.shop)') &&
      adminIndex.includes('skipNextViewportFitRef.current = true'),
    'Missing 1-tap quick jump with skipNextViewportFitRef race guard'
  );
  assert(
    !adminIndex.includes("window.addEventListener('message'"),
    'v746 invariant broken: window.addEventListener(message) found in app/(admin)/index.tsx'
  );

  // Verify every CompactSelectDropdown inside modals keeps inlineMode (boolean shorthand or ={true})
  const ddMatches = [...adminIndex.matchAll(/<CompactSelectDropdown\s*\r?\n\s*([^\r\n]+)/g)];
  assert(ddMatches.length >= 4, `Expected at least 4 CompactSelectDropdowns in admin index, got ${ddMatches.length}`);
  for (const m of ddMatches) {
    assert(
      /\binlineMode(?:=\{true\})?\b/.test(m[1]),
      `CompactSelectDropdown missing inlineMode: ${m[0]}`
    );
  }
  const mapModalStart = adminIndex.indexOf('visible={showMapModal}');
  assert(mapModalStart > 0, 'showMapModal not found');
  const mapModalEnd = adminIndex.indexOf('</Modal>', mapModalStart);
  assert(mapModalEnd > mapModalStart, 'showMapModal closing tag not found');
  const mapModalSlice = adminIndex.slice(mapModalStart, mapModalEnd);
  assert(!mapModalSlice.includes('<Modal'), 'Nested <Modal> detected inside showMapModal!');
});

test('5. package.json stays locked at exact 33 dependencies for OTA safety', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

if (!process.exitCode) {
  console.log(`\n🎉 test_v773_admin_map_pan_fix_and_partner_search: ${passed}/5 ALL PASS`);
}
