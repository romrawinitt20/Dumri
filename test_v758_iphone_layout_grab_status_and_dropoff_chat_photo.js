#!/usr/bin/env node
/**
 * DUMRI v7.58 Regression Test:
 * 1. Customer iPhone layout overlaps fixed (CustomerGoogleMapPinPicker, HeroFood3DFloatingDishes, customer/index.tsx)
 * 2. Grab-style Customer Order & Rider Status UI (Option 2: preserves <= 2 min / <= 300 m map reveal rule)
 * 3. Unattended drop-off checkout preference + automatic Rider delivery photo sent to customer_rider chat
 *    STRICTLY BEFORE fn_rider_set_status(..., 'delivered')
 * 4. OTA compatibility preserved (33 package.json deps)
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// [1/5] CustomerGoogleMapPinPicker overlap fix
const pinPickerSrc = read('src/components/CustomerGoogleMapPinPicker.tsx');
assert.ok(
  pinPickerSrc.includes('justify-content: flex-end;') &&
    pinPickerSrc.includes('bottom: 20px;') &&
    pinPickerSrc.includes('max-width: min(215px, 64vw);') &&
    pinPickerSrc.includes('function offsetPinCamera()'),
  'CustomerGoogleMapPinPicker must move hintPill to bottom-left, constrain pin bubble, and offset pin camera'
);
console.log('PASS [1/5]: CustomerGoogleMapPinPicker map bubble & hintPill collision fix verified');

// [2/5] HeroFood3DFloatingDishes responsive iPhone layout & customer/index.tsx full-width map
const heroSrc = read('src/components/HeroFood3DFloatingDishes.tsx');
assert.ok(
  heroSrc.includes('useWindowDimensions') &&
    heroSrc.includes('isCompactPhone') &&
    heroSrc.includes('compactStage'),
  'HeroFood3DFloatingDishes must scale down responsively on narrow iPhone viewports'
);
const custIdxSrc = read('app/(customer)/index.tsx');
assert.ok(
  !custIdxSrc.includes('<View style={{ paddingHorizontal: 20, marginBottom: 12 }}>\r\n            <CustomerGoogleMapPinPicker') &&
    !custIdxSrc.includes('<View style={{ paddingHorizontal: 20, marginBottom: 12 }}>\n            <CustomerGoogleMapPinPicker') &&
    !custIdxSrc.includes('maxWidth: 260,'),
  'app/(customer)/index.tsx must remove double map padding and maxWidth: 260 truncation'
);
console.log('PASS [2/5]: HeroFood3DFloatingDishes & customer/index.tsx full-width iPhone layout verified');

// [3/5] Grab-style Customer Order & Rider Status UI + Option 2 (300m / 2 min) preserved
const proxSrc = read('src/utils/customerMapProximity.ts');
assert.ok(
  proxSrc.includes('CUSTOMER_MAP_REVEAL_DISTANCE_M = 300') &&
    proxSrc.includes('CUSTOMER_MAP_REVEAL_ETA_MIN = 2'),
  'Option 2 must keep 300m / 2 min customer live map reveal constants'
);
const riderMapSrc = read('src/components/RealTimeRiderMap.tsx');
for (const token of [
  'renderGrabProgressBar',
  'grabEtaHeadline',
  'grabFloatingBottomCard',
  'drop-speech-bubble',
  'ตรงเวลา',
  '#10B981',
  'proximityStatusCard',
]) {
  assert.ok(riderMapSrc.includes(token), `RealTimeRiderMap.tsx missing Grab-style token: ${token}`);
}
const orderSrc = read('app/order.tsx');
for (const token of [
  'handleToggleFavoriteShop',
  'dumri_fav_shop_',
  'grabCircleBtn',
  'grabFavoriteBox',
  'grabDropNoteBox',
  'dropNote={dropDetail',
]) {
  assert.ok(orderSrc.includes(token), `app/order.tsx missing Grab-style token: ${token}`);
}
console.log('PASS [3/5]: Grab-style order tracking UI & Option 2 proximity gate (<=2m/<=300m) verified');

// [4/5] Checkout unattended drop-off + Rider auto photo-to-chat strictly before fn_rider_set_status
const checkoutSrc = read('app/checkout.tsx');
assert.ok(
  checkoutSrc.includes("handoverMode === 'dropoff_chat'") &&
    checkoutSrc.includes('[ฝากวาง-ส่งรูปแชท:') &&
    checkoutSrc.includes('handoverCard'),
  'app/checkout.tsx must offer unattended drop-off option sending [ฝากวาง-ส่งรูปแชท: ...] tag'
);
const activeJobSrc = read('app/(rider)/active-job.tsx');
const sendChatIdx = activeJobSrc.indexOf('await OrderChatService.sendMessage(', activeJobSrc.indexOf('const handleUpdateStatus = async'));
const setStatusIdx = activeJobSrc.indexOf("supabase.rpc('fn_rider_set_status'", activeJobSrc.indexOf('const handleUpdateStatus = async'));
assert.ok(
  sendChatIdx > 0 && setStatusIdx > 0 && sendChatIdx < setStatusIdx,
  'active-job.tsx must send unattended drop-off photo into customer_rider chat STRICTLY BEFORE fn_rider_set_status'
);
assert.ok(
  activeJobSrc.includes('isUnattendedDropoffOrder') &&
    activeJobSrc.includes('handleSendDropoffPhotoToChatNow') &&
    activeJobSrc.includes('dropoffChatBox') &&
    !activeJobSrc.includes('CustomerNotificationService.notify('),
  'active-job.tsx must wire unattended drop-off toggle without duplicate local customer notif'
);
assert.strictEqual(
  (activeJobSrc.match(/const handleSendDropoffPhotoToChatNow = async/g) || []).length,
  1,
  'handleSendDropoffPhotoToChatNow must be declared exactly once'
);
console.log('PASS [4/5]: Checkout handover choice & Rider drop-off chat photo (pre-delivered trigger order) verified');

// [5/5] OTA native dependency lock preserved
const pkg = JSON.parse(read('package.json'));
assert.strictEqual(
  Object.keys(pkg.dependencies || {}).length,
  33,
  'package.json must stay at 33 approved dependencies for OTA compatibility'
);
console.log('PASS [5/5]: package.json OTA compatibility preserved (33 deps)');

console.log('\nALL v7.58 IPHONE LAYOUT, GRAB TRACKING & DROP-OFF CHAT PHOTO CHECKS PASSED (5/5)!');
