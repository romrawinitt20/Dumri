const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = __dirname;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadTsModule(relPath) {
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
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(require, mod, mod.exports);
  return mod.exports;
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const geo = loadTsModule('src/constants/thaiGeography.ts');
const fleetSrc = read('src/services/fleetService.ts');
const adminIdxSrc = read('app/(admin)/index.tsx');
const pkg = JSON.parse(read('package.json'));

check('thaiGeography.ts covers all 77 provinces and computes valid nationwide/region/province/district bounds', () => {
  assert.strictEqual(geo.THAI_PROVINCES.length, 77, 'THAI_PROVINCES must contain all 77 provinces');
  assert.deepStrictEqual(geo.THAILAND_NATIONWIDE_BOUNDS, [[5.61, 97.34], [20.46, 105.64]]);

  const allVp = geo.resolveFleetMapScopeViewport('all_thailand');
  assert.strictEqual(allVp.mode, 'all_thailand');
  assert.strictEqual(allVp.zoom, 6);
  assert.ok(allVp.bounds && allVp.bounds.length === 2);

  const unlockedVp = geo.resolveFleetMapScopeViewport('unlocked_zones', ['4611', '4109']);
  assert.strictEqual(unlockedVp.mode, 'unlocked_zones');
  assert.ok(unlockedVp.centerLat > 16.5 && unlockedVp.centerLat < 17.5);

  const neVp = geo.resolveFleetMapScopeViewport('region:northeast');
  assert.strictEqual(neVp.mode, 'region');
  assert.strictEqual(neVp.zoom, 7);

  for (const prov of geo.THAI_PROVINCES) {
    const vp = geo.resolveFleetMapScopeViewport(`province:${prov.code}`);
    assert.strictEqual(vp.mode, 'province', `Province ${prov.code} must resolve to province mode`);
    assert.ok(Number.isFinite(vp.centerLat) && vp.centerLat > 5 && vp.centerLat < 21, `Invalid centerLat for ${prov.code}`);
    assert.ok(Number.isFinite(vp.centerLng) && vp.centerLng > 97 && vp.centerLng < 106, `Invalid centerLng for ${prov.code}`);
    assert.ok(Array.isArray(vp.bounds) && vp.bounds.length === 2, `Missing bounds for province ${prov.code}`);
  }

  const siThatVp = geo.resolveFleetMapScopeViewport('district:4109');
  assert.strictEqual(siThatVp.mode, 'district');
  assert.strictEqual(siThatVp.zoom, 13);
});

check('doesLocationMatchFleetMapScope filters all_thailand, unlocked_zones, region, province & district accurately', () => {
  const bkkLoc = { lat: 13.7563, lng: 100.5018, address: 'กรุงเทพมหานคร' };
  const cnxLoc = { lat: 18.7883, lng: 98.9853, address: 'อ.เมืองเชียงใหม่ จ.เชียงใหม่' };
  const udonLoc = { lat: 17.1856, lng: 103.0234, address: 'อ.ศรีธาตุ จ.อุดรธานี' };
  const kalasinLoc = { lat: 16.9405, lng: 103.2458, address: 'อ.ท่าคันโท จ.กาฬสินธุ์' };

  assert.strictEqual(geo.doesLocationMatchFleetMapScope('all_thailand', bkkLoc), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('all_thailand', cnxLoc), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('all_thailand', udonLoc), true);

  assert.strictEqual(geo.doesLocationMatchFleetMapScope('unlocked_zones', udonLoc, ['4611', '4109']), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('unlocked_zones', kalasinLoc, ['4611', '4109']), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('unlocked_zones', bkkLoc, ['4611', '4109']), false);

  assert.strictEqual(geo.doesLocationMatchFleetMapScope('region:northeast', udonLoc), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('region:northeast', cnxLoc), false);

  assert.strictEqual(geo.doesLocationMatchFleetMapScope('province:50', cnxLoc), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('province:50', udonLoc), false);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('province:10', bkkLoc), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('province:41', udonLoc), true);

  assert.strictEqual(geo.doesLocationMatchFleetMapScope('district:4109', udonLoc), true);
  assert.strictEqual(geo.doesLocationMatchFleetMapScope('district:4109', kalasinLoc), false);
});

check('FleetService reads cached GPS last_lat/last_lng, laundry orders & upgrades Google Maps live tiles/traffic', () => {
  assert.ok(fleetSrc.includes('last_lat, last_lng, last_location_at'), 'Must select cached GPS columns');
  assert.ok(fleetSrc.includes('.limit(1000)'), 'Must support nationwide rider cap');
  assert.ok(fleetSrc.includes("from('laundry_orders')"), 'Must track active laundry rider orders');
  assert.ok(fleetSrc.includes('p_limit: 500'), 'Must raise partner shop cap to 500');
  assert.ok(fleetSrc.includes('&hl=th&gl=TH&scale=2&x={x}&y={y}&z={z}&ts='), 'Must serve fresh Thai Retina Google tiles');
  assert.ok(fleetSrc.includes("buildGoogleUrl('m,traffic'"), 'Must include live Google Traffic layer');
  assert.ok(fleetSrc.includes('60000'), 'Must auto-refresh Google traffic tiles every 60s');
  assert.ok(fleetSrc.includes('UPDATE_FLEET_DATA'), 'Must support zero-flicker live marker updates');
  assert.ok(fleetSrc.includes('SET_VIEWPORT_BOUNDS'), 'Must support dynamic province/country viewport bounds');
  assert.ok(fleetSrc.includes('REFRESH_GOOGLE_TILES'), 'Must support manual Google tile cache refresh');
  assert.ok(fleetSrc.includes('window.ReactNativeWebView.postMessage'), 'sendToHost must support native WebView');
  assert.ok(fleetSrc.includes('CALL_SHOP'), 'Must preserve CALL_SHOP popup action');
  assert.ok(fleetSrc.includes('fn_admin_send_rider_dispatch'), 'Must preserve dispatch RPC');
  assert.ok(fleetSrc.includes('openAreaInGoogleMaps'), 'Must export openAreaInGoogleMaps helper');
});

check('Admin map modal wires inlineMode dropdowns, live Realtime GPS sync, cross-platform refs & zero raw message listeners', () => {
  assert.ok(adminIdxSrc.includes('all_thailand'), 'Must support all_thailand scope');
  assert.ok(adminIdxSrc.includes('unlocked_zones'), 'Must support unlocked_zones scope');
  assert.ok(adminIdxSrc.includes('mapPrimaryScopeOptions'), 'Must build primary 77-province dropdown options');
  assert.ok(adminIdxSrc.includes('mapDistrictScopeOptions'), 'Must build secondary district drill-down dropdown');
  assert.ok(adminIdxSrc.includes("channel('admin-live-fleet-gps')"), 'Must subscribe to live Supabase Realtime fleet channel');
  assert.ok(adminIdxSrc.includes("table: 'rider_profiles'") && adminIdxSrc.includes("table: 'merchant_profiles'"), 'Must watch rider & merchant profiles');
  assert.ok(adminIdxSrc.includes("type: 'REFRESH_GOOGLE_TILES'"), 'Must wire manual live Google tile refresh button');
  assert.ok(adminIdxSrc.includes("type: 'UPDATE_FLEET_DATA'"), 'Must push live GPS data via ref without reloading WebView');
  assert.ok(adminIdxSrc.includes("type: 'SET_VIEWPORT_BOUNDS'"), 'Must push viewport updates via ref');
  assert.ok(!adminIdxSrc.includes("document.getElementById('fleet-map-iframe')"), 'Must replace web-only getElementById iframe calls with cross-platform fleetMapRef');
  assert.ok(!adminIdxSrc.includes("window.addEventListener('message', handleWindowMessage)"), 'Must not attach unverified window message listener');
  assert.ok(
    adminIdxSrc.includes("type: 'SET_MAP_LAYER'") &&
      adminIdxSrc.includes('mapLayerMode') &&
      fleetSrc.includes("buildGoogleUrl('y', tileBucket)") &&
      !adminIdxSrc.includes('output=embed'),
    'v7.76 unified Google Maps must use Thai hybrid satellite tile layer (lyrs=y) instead of mismatched output=embed iframe'
  );
});

check('Zero Google Maps API key leakage and package.json stays at exact 33 dependencies', () => {
  const secretRe = new RegExp('AIza' + 'Sy');
  assert.ok(!secretRe.test(fleetSrc), 'No AIzaSy key in fleetService.ts');
  assert.ok(!secretRe.test(adminIdxSrc), 'No AIzaSy key in app/(admin)/index.tsx');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json dependencies must remain 33');
});

console.log(`\nALL PASS (${passed}/5) — test_v770_admin_fleet_map_provinces_and_google_sync.js`);
