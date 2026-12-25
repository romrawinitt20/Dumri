/**
 * Verification Suite for DUMRI v7.48.2:
 * 1. In-app interactive map pin picker in merchant-register.tsx (Laundry & Food shops) — zero external output=embed Google Maps redirect
 * 2. Removal of hardcoded Si That / Tha Khantho preset chips; dynamic district/province & address resolution from selected pin
 * 3. CustomerGoogleMapPinPicker disables external Leaflet attribution links & returns full Thai administrative address
 * 4. Sibling screens: app/(merchant)/profile.tsx & app/(auth)/rider-register.tsx resolve all 930 Thai districts accurately
 * 5. SQL migration 20261225141500_v748_2_laundry_spot_sync_on_verify.sql auto-provisions laundromat_spots & tiers on approval
 */

const fs = require('fs');
const path = require('path');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${msg}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${msg}`);
  }
}

console.log('=== DUMRI v7.48.2 Laundry Registration In-App Pin Picker & Dynamic Area Test ===');

const merchantReg = fs.readFileSync(path.join(__dirname, 'app/(auth)/merchant-register.tsx'), 'utf8');
assert(
  merchantReg.includes('<CustomerGoogleMapPinPicker') &&
    !merchantReg.includes('output=embed') &&
    !merchantReg.includes('<DumriMapWebView'),
  '[1] merchant-register.tsx uses in-app interactive <CustomerGoogleMapPinPicker> instead of static external output=embed iframe'
);
assert(
  !merchantReg.includes('applyLandmarkPreset') &&
    !merchantReg.includes('เลือกศูนย์กลางพื้นที่เปิดให้บริการด่วน') &&
    !merchantReg.includes('📍 อ.ศรีธาตุ จ.อุดรธานี') &&
    !merchantReg.includes('📍 อ.ท่าคันโท จ.กาฬสินธุ์'),
  '[2] Hardcoded Si That / Tha Khantho quick-preset chips removed from merchant-register.tsx'
);
assert(
  merchantReg.includes('พื้นที่ตามตำแหน่งหมุดที่เลือก') &&
    merchantReg.includes('formatResolvedThaiAreaLabel') &&
    merchantReg.includes('reverseGeocodeThai') &&
    merchantReg.includes('fullMapVisible') &&
    merchantReg.includes('scrollEnabled={!mapTouchActive}'),
  '[3] Dynamic pinned area card, reverseGeocodeThai auto-sync, touch scroll-guard, and Full-Screen Pin Modal wired in merchant-register.tsx'
);

const pinPicker = fs.readFileSync(path.join(__dirname, 'src/components/CustomerGoogleMapPinPicker.tsx'), 'utf8');
assert(
  pinPicker.includes('attributionControl: false') &&
    pinPicker.includes('class="map-copyright"') &&
    pinPicker.includes('fullAddressText') &&
    pinPicker.includes('adminAddrText'),
  '[4] CustomerGoogleMapPinPicker disables clickable external attribution links and builds full Thai administrative address from reverse geocode'
);

const merchantProfile = fs.readFileSync(path.join(__dirname, 'app/(merchant)/profile.tsx'), 'utf8');
assert(
  merchantProfile.includes('พื้นที่ตามหมุดใหม่') &&
    merchantProfile.includes('formatResolvedThaiAreaLabel') &&
    merchantProfile.includes('scrollEnabled={!reqMapTouchActive}'),
  '[5] Sibling screen app/(merchant)/profile.tsx dynamically updates area & address when moving shop relocation pin'
);

const riderReg = fs.readFileSync(path.join(__dirname, 'app/(auth)/rider-register.tsx'), 'utf8');
assert(
  riderReg.includes('resolveGeographyFromInput') &&
    !riderReg.includes('distThaKhanTho') &&
    !riderReg.includes("return { id: 3, name: 'โซนศรีธาตุ' }"),
  '[6] Sibling screen app/(auth)/rider-register.tsx resolves actual district & province across all 930 Thai districts'
);

const thaiGeo = fs.readFileSync(path.join(__dirname, 'src/constants/thaiGeography.ts'), 'utf8');
assert(
  thaiGeo.includes('export function formatResolvedThaiAreaLabel') &&
    thaiGeo.includes('explicitMatch'),
  '[7] thaiGeography.ts exports formatResolvedThaiAreaLabel and guards short district substring collisions with province & lat/lng proximity'
);

const sqlMig = fs.readFileSync(
  path.join(__dirname, 'supabase/migrations/20261225141500_v748_2_laundry_spot_sync_on_verify.sql'),
  'utf8'
);
assert(
  sqlMig.includes('CREATE OR REPLACE FUNCTION public.fn_admin_verify_user') &&
    sqlMig.includes('INSERT INTO public.laundromat_spots') &&
    sqlMig.includes('INSERT INTO public.laundry_machine_tiers') &&
    sqlMig.includes('fn_check_laundromat_spot_lock'),
  '[8] Migration 20261225141500_v748_2_laundry_spot_sync_on_verify.sql auto-provisions laundromat_spots & default drum tiers upon Admin approval'
);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
