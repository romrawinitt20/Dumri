#!/usr/bin/env node
/**
 * DUMRI v7.60 Regression Test:
 * Grab-Style 3-Step Yellow Flow for Ride & Parcel (Express)
 * 1. Step 1 Yellow Destination Hub (no non-DUMRI bloated promos/tiers/scheduled booking)
 * 2. Step 2 Full-Screen Center-Pin Map Picker (nearby POI resolution & yellow confirm pill)
 * 3. Step 3 Yellow Road Route & 2-Vehicle Confirm Sheet (yellow polyline #FACC15 / #B45309, clickable pills, slim pay bar)
 * 4. iOS/Android & Business Rule invariants (0 nested Modal, KAV, Dropdown, feature flag, COD cap, PromptPay logo)
 * 5. OTA compatibility lock (33 dependencies)
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const rideSrc = read('app/ride.tsx');
const gmapsHtmlSrc = read('src/utils/googleMapsRideHtml.ts');

// [1/5] Step 1 Yellow Destination Hub & zero non-DUMRI bloat
for (const token of [
  "flowStep === 'hub'",
  'ส่งพัสดุไปที่ไหน?',
  'ไปที่ไหน?',
  'แผนที่',
  'dumri_recent_service_places_v1',
  'hubVehicleGrid',
  'มอเตอร์ไซค์',
  'รถยนต์ 4 ที่นั่ง',
]) {
  assert.ok(rideSrc.includes(token), `app/ride.tsx Step 1 Hub missing token: ${token}`);
}
for (const bloat of ["'ภายหลัง'", '>ภายหลัง<', 'PAYWEEK', 'การเดินทางเป็นกลุ่ม', 'จองรถรับสนามบิน']) {
  assert.ok(!rideSrc.includes(bloat), `app/ride.tsx must NOT include non-DUMRI bloat: ${bloat}`);
}
console.log('PASS [1/5]: Step 1 Yellow Destination Hub & zero non-DUMRI bloat verified');

// [2/5] Step 2 Full-Screen Center-Pin Map Picker
for (const token of [
  "flowStep === 'map_picker'",
  'id="center-picker-pin"',
  'DUMRI_PICKER_RESOLVED',
  'เลือกจุดหมายปลายทางนี้',
  'เลือกจุดรับต้นทางนี้',
]) {
  assert.ok(rideSrc.includes(token), `app/ride.tsx Step 2 Map Picker missing token: ${token}`);
}
assert.ok(
  gmapsHtmlSrc.includes('id="center-picker-pin"') && gmapsHtmlSrc.includes('DUMRI_PICKER_RESOLVED'),
  'googleMapsRideHtml.ts must support center-picker-pin and DUMRI_PICKER_RESOLVED'
);
console.log('PASS [2/5]: Step 2 Full-Screen Center-Pin Map Picker verified');

// [3/5] Step 3 Yellow Road Route & 2-Vehicle Confirm Sheet
for (const [name, src] of [
  ['app/ride.tsx', rideSrc],
  ['src/utils/googleMapsRideHtml.ts', gmapsHtmlSrc],
]) {
  assert.ok(
    src.includes('#FACC15') && src.includes('#B45309') && src.includes('DUMRI_MAP_PILL_TAP'),
    `${name} must render DUMRI yellow route (#FACC15/#B45309) and clickable DUMRI_MAP_PILL_TAP pills`
  );
}
for (const token of [
  "flowStep === 'confirm'",
  'slimPaymentBar',
  'yellowPrimaryPillBtn',
  'ส่งพัสดุ ',
  'เรียกรถ ',
  'DUMRI_HOST_FIT_ROUTE',
]) {
  assert.ok(rideSrc.includes(token), `app/ride.tsx Step 3 Confirm missing token: ${token}`);
}
console.log('PASS [3/5]: Step 3 Yellow Route & 2-Vehicle Confirm Sheet verified');

// [4/5] iOS/Android & Business Rule invariants
let modalDepth = 0;
let maxModalDepth = 0;
const modalTagRegex = /<(\/?)Modal\b[^>]*>/g;
let match;
while ((match = modalTagRegex.exec(rideSrc)) !== null) {
  if (match[1] === '/') {
    modalDepth = Math.max(0, modalDepth - 1);
  } else {
    modalDepth += 1;
    if (modalDepth > maxModalDepth) maxModalDepth = modalDepth;
  }
}
assert.strictEqual(maxModalDepth, 1, `app/ride.tsx must have 0 nested <Modal> tags (got depth ${maxModalDepth})`);
for (const invariant of [
  '<KeyboardAvoidingView',
  '<CompactSelectDropdown',
  'PARCEL_SERVICE_ENABLED',
  'isPhoneCashRestricted',
  'bankId="PROMPTPAY"',
  "pathname: '/order'",
  'totalAmountToPay > 500',
]) {
  assert.ok(rideSrc.includes(invariant), `app/ride.tsx missing required invariant: ${invariant}`);
}
console.log('PASS [4/5]: iOS/Android & business/security invariants verified');

// [5/5] OTA compatibility lock (33 dependencies)
const pkg = JSON.parse(read('package.json'));
assert.strictEqual(
  Object.keys(pkg.dependencies || {}).length,
  33,
  'package.json must stay at 33 approved dependencies for OTA compatibility'
);
console.log('PASS [5/5]: package.json OTA compatibility preserved (33 deps)');

console.log('\nALL v7.60 GRAB-STYLE 3-STEP YELLOW RIDE/PARCEL CHECKS PASSED (5/5)!');
