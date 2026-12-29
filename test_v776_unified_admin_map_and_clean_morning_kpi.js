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

const adminIdx = read('app/(admin)/index.tsx');
const fleetSvc = read('src/services/fleetService.ts');
const pkg = JSON.parse(read('package.json'));

test('1. Admin Home Hero Card restores clean pre-bar-chart 3 Morning KPI layout', () => {
  assert(!adminIdx.includes('AdminBigCountWithBars'), 'AdminBigCountWithBars must be removed from app/(admin)/index.tsx');
  assert(!adminIdx.includes('morning5DayBars'), 'morning5DayBars must be removed from app/(admin)/index.tsx');
  assert(adminIdx.includes('styles.hubMorningVal'), 'hubMorningVal missing');
  assert(adminIdx.includes('styles.hubMorningUnit'), 'hubMorningUnit missing');
  assert(adminIdx.includes('ยอดเข้าใช้งานวันนี้'), 'Morning KPI #1 missing');
  assert(adminIdx.includes('ยอดจบงานวันนี้'), 'Morning KPI #2 missing');
  assert(adminIdx.includes('รายได้แพลตฟอร์มวันนี้'), 'Morning KPI #3 missing');
});

test('2. Admin Fleet Map unifies Roadmap / Traffic / Satellite onto one live multi-marker engine', () => {
  assert(!adminIdx.includes('output=embed'), 'Mismatched bare Google Maps single iframe must be removed');
  assert(!adminIdx.includes('mapViewMode'), 'Legacy split mapViewMode state must be removed');
  assert(adminIdx.includes('mapLayerMode'), 'Unified mapLayerMode state missing');
  assert(adminIdx.includes("type: 'SET_MAP_LAYER'"), 'Missing SET_MAP_LAYER sync message');
  assert(adminIdx.includes("msgData.type === 'LAYER_CHANGED'"), 'Missing LAYER_CHANGED listener');
  assert(adminIdx.includes('🗺️ Google ถนนสด') && adminIdx.includes('🚦 จราจรสด') && adminIdx.includes('🛰️ Google ดาวเทียม'), 'Missing unified layer buttons');
  assert(adminIdx.includes('html={multiMarkerHtml}'), 'Unified multiMarkerHtml map missing');
});

test('3. fleetService.ts fixes pill overlap, popup link contrast, offline coordinates & 2-way layer sync', () => {
  assert(
    fleetSvc.includes('bottom: 10px;') && fleetSvc.includes('z-index: 450;'),
    '.scope-status-pill must sit at bottom-left below popup z-index'
  );
  assert(
    fleetSvc.includes('.leaflet-container a.popup-gmap-btn') && fleetSvc.includes('color: #FFFFFF !important;'),
    'Popup Google Maps button must force white text over Leaflet link styles'
  );
  assert(
    fleetSvc.includes('พิกัดล่าสุด:') && !fleetSvc.includes('ปิดการแชร์พิกัด'),
    'Offline rider popup coordinates must stay consistent with map header & satellite view'
  );
  assert(
    fleetSvc.includes("payload.type === 'SET_MAP_LAYER'") && fleetSvc.includes("sendToHost({ type: 'LAYER_CHANGED'"),
    '2-way layer sync missing in fleetService.ts'
  );
});

test('4. package.json stays locked at exact 33 dependencies for OTA safety', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

if (!process.exitCode) {
  console.log(`\n🎉 test_v776_unified_admin_map_and_clean_morning_kpi: ${passed}/4 ALL PASS`);
}
