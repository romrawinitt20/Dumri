const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

console.log('=== Running v7.63 Grab-Pro 3D Yellow-Black Rider Icon & Yellow Route Tests ===');

const mapSrc = read('src/components/RealTimeRiderMap.tsx');

// [1/5] Center-on-road pivot & smooth rotation
assert.ok(
  mapSrc.includes('transform: translate(-50%, -50%);') && !mapSrc.includes('translate(-50%, -86%)'),
  '.rider-live-wrap must be center-anchored at translate(-50%, -50%) without old -86% bubble offset'
);
assert.ok(
  mapSrc.includes('width: 50px; height: 50px;') && mapSrc.includes('transition: transform 0.24s linear;'),
  '.topdown-rotator must be 50x50 with smooth linear transform transition'
);
assert.ok(
  mapSrc.includes("backgroundColor: '#FEF9C3'") && mapSrc.includes("borderColor: '#FACC15'"),
  'customerMapBtnActive must match DUMRI yellow theme'
);
console.log('PASS [1/5]: Center-on-road pivot, 50x50 smooth rotator & active yellow button verified');

// [2/5] DUMRI Yellow route polyline inside renderCustomerPolyline
const polyFnStart = mapSrc.indexOf('function renderCustomerPolyline(');
const polyFnEnd = mapSrc.indexOf('function fetchOsrmCustomerRoute(', polyFnStart);
assert.ok(polyFnStart > 0 && polyFnEnd > polyFnStart, 'renderCustomerPolyline must exist');
const polyFn = mapSrc.slice(polyFnStart, polyFnEnd);
assert.ok(
  polyFn.includes("activeRouteBorder = L.polyline(roadWaypoints, { color: '#B45309', weight: 9.5, opacity: 0.88"),
  'activeRouteBorder must use DUMRI amber border #B45309 (weight 9.5, opacity 0.88)'
);
assert.ok(
  polyFn.includes("activeRouteLine = L.polyline(roadWaypoints, { color: '#FACC15', weight: 5.5, opacity: 1"),
  'activeRouteLine must use DUMRI yellow core #FACC15 (weight 5.5, opacity 1)'
);
assert.ok(
  mapSrc.includes('projectOntoCustomerRoute') && mapSrc.includes('trimPassedCustomerTrail'),
  'Road snapping and live passed-trail trimming must stay wired'
);
console.log('PASS [2/5]: DUMRI yellow route polyline (#B45309 border + #FACC15 core) & trail trimming verified');

// [3/5] Style 1 (Grab-Pro 3D) yellow-black rider-on-scooter + matching 3D yellow-black car SVG
const svgFnStart = mapSrc.indexOf('function getTopDownVehicleSvg(angleDeg)');
const svgFnEnd = mapSrc.indexOf('function buildRiderHtml(', svgFnStart);
assert.ok(svgFnStart > 0 && svgFnEnd > svgFnStart, 'getTopDownVehicleSvg must exist');
const svgFn = mapSrc.slice(svgFnStart, svgFnEnd);
for (const token of [
  'dmr-ybody',
  'dmr-yhelm',
  'dmr-bbox',
  'dmr-sh',
  'dmr-cbody',
  'stroke="#FFFFFF"',
  'fill-rule="evenodd"',
  'width="50" height="50" viewBox="0 0 64 64"',
  'class="topdown-rotator"',
]) {
  assert.ok(svgFn.includes(token), `getTopDownVehicleSvg missing required 3D SVG token: ${token}`);
}
assert.ok(!svgFn.includes('<feMorphology'), 'Must use pure vector white contour underlayer instead of feMorphology filter');
assert.ok(!svgFn.includes('<text'), 'Must render D monogram via vector path, not tiny SVG <text>');
console.log('PASS [3/5]: Style 1 Grab-Pro 3D yellow-black rider & car SVGs verified (pure vector contour, D path)');

// [4/5] WebView JavaScript syntax integrity via new Function()
const scriptTagStart = mapSrc.indexOf('<script>', mapSrc.indexOf('const googleMapHtml'));
const scriptTagEnd = mapSrc.indexOf('</script>', scriptTagStart);
assert.ok(scriptTagStart > 0 && scriptTagEnd > scriptTagStart, 'googleMapHtml <script> block must exist');
const rawScript = mapSrc.slice(scriptTagStart + '<script>'.length, scriptTagEnd);
// Replace JS template interpolations `${...}` safely with valid literals for syntax check
let sanitized = '';
let i = 0;
while (i < rawScript.length) {
  if (rawScript[i] === '$' && rawScript[i + 1] === '{') {
    let depth = 1;
    i += 2;
    while (i < rawScript.length && depth > 0) {
      if (rawScript[i] === '{') depth += 1;
      else if (rawScript[i] === '}') depth -= 1;
      i += 1;
    }
    sanitized += '0';
  } else {
    sanitized += rawScript[i];
    i += 1;
  }
}
assert.doesNotThrow(() => new Function(sanitized), 'googleMapHtml inline WebView JavaScript must compile cleanly with zero syntax errors');
console.log('PASS [4/5]: WebView inline JavaScript compiled cleanly (0 syntax/quote errors)');

// [5/5] Cross-system & OTA invariants
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
assert.strictEqual(depCount, 33, `package.json must keep exactly 33 dependencies for OTA (found ${depCount})`);
assert.ok(
  mapSrc.includes('CUSTOMER_MAP_REVEAL_DISTANCE_M') && mapSrc.includes('CUSTOMER_MAP_REVEAL_ETA_MIN'),
  'Customer proximity map reveal gate must remain intact'
);
const secretPattern = new RegExp('AIza' + 'Sy');
assert.ok(!secretPattern.test(mapSrc), 'RealTimeRiderMap.tsx must never embed Google API keys');
assert.ok(mapSrc.includes('#059669') && mapSrc.includes('#10B981'), 'Status card emerald progress bar tokens must remain intact');
console.log('PASS [5/5]: Proximity gate, zero API keys, emerald status bar & 33 OTA dependencies verified');

console.log('=== ALL 5/5 v7.63 TESTS PASSED ===');
