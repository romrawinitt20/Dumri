#!/usr/bin/env node
/**
 * DUMRI v7.59 Regression Test:
 * 1. No floating HTML mode switcher / clipped search panel over Google Maps canvas
 *    in app/ride.tsx or src/utils/googleMapsRideHtml.ts; compact pin callouts (<= min(172px, 46vw))
 * 2. Clean 4-zone proportional layout in app/ride.tsx (screenHeaderBar above map,
 *    mapExpandPill, pinModeSegmentRow outside map; removed colliding mapTopBar/mapBottomFloatingBar/pinYellowCircleBtn/chooseDestHeroCard)
 * 3. Top-level Native Place Search Modal (placeSearchModalVisible + searchNearbyPlaces + KeyboardAvoidingView, 0 nested <Modal>)
 * 4. Parcel UX fixes (!isParcel quietRideBar, parcelReceiverNote, QR parcel CTA) & preserved security/pricing contracts
 * 5. OTA native dependency lock preserved (33 package.json deps)
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const rideSrc = read('app/ride.tsx');
const gmapsHtmlSrc = read('src/utils/googleMapsRideHtml.ts');

// [1/5] WebView map HTML free of overlapping toolbar & clipped search panel
for (const [name, src] of [
  ['app/ride.tsx', rideSrc],
  ['src/utils/googleMapsRideHtml.ts', gmapsHtmlSrc],
]) {
  assert.ok(
    !src.includes('pin-mode-switcher-container'),
    `${name} must NOT render floating .pin-mode-switcher-container over the map`
  );
  assert.ok(
    !src.includes('id="map-search-panel"'),
    `${name} must NOT render in-WebView #map-search-panel over the map`
  );
  assert.ok(
    src.includes('max-width: min(172px, 46vw)'),
    `${name} must constrain pin callout cards with max-width: min(172px, 46vw)`
  );
}
assert.ok(
  gmapsHtmlSrc.includes("d.type === 'DUMRI_HOST_RESIZE_MAP'") &&
    rideSrc.includes("d.type === 'DUMRI_HOST_RESIZE_MAP'"),
  'Both map HTML templates must handle DUMRI_HOST_RESIZE_MAP'
);
console.log('PASS [1/5]: Clean map HTML (no overlapping toolbars/search panels) & compact callouts verified');

// [2/5] Dedicated header, segmented pin bar outside map & colliding styles removed
for (const token of ['screenHeaderBar', 'pinModeSegmentRow', 'mapExpandPill', 'mapModeHintChip']) {
  assert.ok(rideSrc.includes(token), `app/ride.tsx missing clean layout token: ${token}`);
}
for (const removed of [
  'styles.mapTopBar',
  'styles.mapBottomFloatingBar',
  'styles.pinYellowCircleBtn',
  'styles.chooseDestHeroCard',
]) {
  assert.ok(!rideSrc.includes(removed), `app/ride.tsx must remove overlapping element: ${removed}`);
}
console.log('PASS [2/5]: 4-zone proportional layout & removal of colliding map overlays verified');

// [3/5] Native place search modal wired cleanly with zero nested <Modal>
assert.ok(
  rideSrc.includes('placeSearchModalVisible') &&
    rideSrc.includes('searchNearbyPlaces') &&
    rideSrc.includes('<KeyboardAvoidingView'),
  'app/ride.tsx must use native place search Modal with searchNearbyPlaces and KeyboardAvoidingView'
);

// Verify zero nested <Modal> tags inside app/ride.tsx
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
console.log('PASS [3/5]: Native place search modal & 0 nested <Modal> verified');

// [4/5] Parcel UX fixes & preserved business/security invariants
assert.ok(
  rideSrc.includes('{!isParcel && (') &&
    rideSrc.includes('parcelReceiverNote') &&
    rideSrc.includes('สแกนจ่าย QR ส่งพัสดุ'),
  'app/ride.tsx must hide quietRideBar for parcel, capture parcelReceiverNote & label QR parcel CTA'
);
for (const invariant of [
  'PARCEL_SERVICE_ENABLED',
  'isPhoneCashRestricted',
  '<CompactSelectDropdown',
  'bankId="PROMPTPAY"',
  "pathname: '/order'",
]) {
  assert.ok(rideSrc.includes(invariant), `app/ride.tsx missing required invariant: ${invariant}`);
}
console.log('PASS [4/5]: Parcel UX fixes & all security/pricing/routing invariants preserved');

// [5/5] OTA native dependency lock preserved
const pkg = JSON.parse(read('package.json'));
assert.strictEqual(
  Object.keys(pkg.dependencies || {}).length,
  33,
  'package.json must stay at 33 approved dependencies for OTA compatibility'
);
console.log('PASS [5/5]: package.json OTA compatibility preserved (33 deps)');

console.log('\nALL v7.59 IPHONE PARCEL/RIDE CLEAN LAYOUT CHECKS PASSED (5/5)!');
