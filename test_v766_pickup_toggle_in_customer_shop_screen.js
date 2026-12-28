#!/usr/bin/env node
/**
 * DUMRI v7.66 Regression Test:
 * 1. Adds Delivery vs Self Pick-up switcher directly inside customer shop screen (`app/shop.tsx`)
 *    right above `deliveryClarityCard` using `setDeliveryMode` from `useCart()`.
 * 2. Keeps scheduled pre-order timeline text, >25 km out-of-range recovery shortcut, and `about` tab
 *    consistent with `deliveryMode === 'pickup'`.
 * 3. Preserves `v7.64` rules in `app/(customer)/index.tsx` AND resets empty-cart pickup -> delivery
 *    inside `useFocusEffect` when returning to Main Home Screen (`viewMode === 'home'`).
 * 4. Keeps downstream Self Pick-up & Multi-Shop guards intact across CartContext, shop, cart & checkout.
 * 5. Preserves 33 approved dependencies in package.json for 100% EAS OTA compatibility.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('=== Running v7.66 Self-Pickup Toggle in Customer Shop Screen Tests ===');

const shopSrc = read('app/shop.tsx');
const homeSrc = read('app/(customer)/index.tsx');

// [1/5] app/shop.tsx destructures setDeliveryMode and renders toggle above deliveryClarityCard
assert.ok(
  shopSrc.includes('setDeliveryMode,') &&
    shopSrc.includes('<View style={styles.deliveryModeToggleRow}>') &&
    shopSrc.includes("setDeliveryMode('delivery')") &&
    shopSrc.includes("setDeliveryMode('pickup')") &&
    shopSrc.includes('รับเองที่ร้าน (Pick-up)'),
  'app/shop.tsx must destructure setDeliveryMode and render Delivery vs Self Pick-up toggle'
);
const toggleIdx = shopSrc.indexOf('<View style={styles.deliveryModeToggleRow}>');
const clarityIdx = shopSrc.indexOf('<View style={styles.deliveryClarityCard}>');
assert.ok(
  toggleIdx > 0 && clarityIdx > toggleIdx,
  'Self Pick-up switcher in app/shop.tsx must appear inside contentSheet above deliveryClarityCard'
);
assert.ok(
  shopSrc.includes('deliveryModeToggleRow: {') &&
    shopSrc.includes('deliveryModeBtnActive: {'),
  'app/shop.tsx StyleSheet must define deliveryModeToggleRow & deliveryModeBtnActive styles'
);
console.log('PASS [1/5]: app/shop.tsx renders Self Pick-up switcher above deliveryClarityCard with flush styles');

// [2/5] Pre-order note, >25 km shortcut & about tab respect deliveryMode === 'pickup'
assert.ok(
  shopSrc.includes('นัดรับเองที่ร้าน') &&
    shopSrc.includes('แจ้งเตือนร้านค้าเตรียมอาหารล่วงหน้าตามเวลานัดรับของคุณ'),
  'app/shop.tsx scheduleTimelineNote must omit rider pickup wording in Self Pick-up mode'
);
assert.ok(
  shopSrc.includes('{!isMultiShop && (') &&
    shopSrc.includes('เปลี่ยนเป็นรับเองที่ร้าน (ฟรี ฿0)'),
  'app/shop.tsx out-of-range warning card must offer 1-tap Self Pick-up switch when !isMultiShop'
);
assert.ok(
  shopSrc.includes('รับเองที่ร้าน: ฟรี ฿0'),
  'app/shop.tsx about tab must display Self Pick-up free fee label when pickup mode is active'
);
console.log('PASS [2/5]: Pre-order wording, >25 km 1-tap switch & about tab match Self Pick-up mode');

// [3/5] app/(customer)/index.tsx keeps v7.64 rules + adds empty-cart focus reset for Main Home Screen
const foodMarker = '/* ==================== FOOD CATEGORY SUB-VIEW ==================== */';
const mainMarker = '/* ==================== MAIN HOME SCREEN ==================== */';
const stylesMarker = 'const styles = StyleSheet.create';
const foodIdx = homeSrc.indexOf(foodMarker);
const mainIdx = homeSrc.indexOf(mainMarker);
const stylesIdx = homeSrc.indexOf(stylesMarker);
assert.ok(foodIdx > 0 && mainIdx > foodIdx && stylesIdx > mainIdx, 'Expected markers must exist in app/(customer)/index.tsx');

const foodBlock = homeSrc.slice(foodIdx, mainIdx);
const mainBlock = homeSrc.slice(mainIdx, stylesIdx);
const preFoodBlock = homeSrc.slice(0, foodIdx);

assert.ok(
  foodBlock.includes('<View style={styles.deliveryModeToggleRow}>') &&
    !mainBlock.includes('deliveryModeToggleRow') &&
    !mainBlock.includes('setDeliveryMode('),
  'Main Home Screen must remain free of Self Pick-up switcher while Food sub-view keeps it'
);
assert.ok(
  preFoodBlock.includes("if (viewMode === 'home' && itemCount === 0 && deliveryMode === 'pickup')") &&
    preFoodBlock.includes("setDeliveryMode('delivery');"),
  'app/(customer)/index.tsx useFocusEffect must reset empty-cart pickup -> delivery on Main Home Screen'
);
console.log('PASS [3/5]: Customer Home preserves v7.64 and resets empty-cart pickup on focus return');

// [4/5] Downstream Self Pick-up & Multi-Shop guards remain intact
assert.ok(
  shopSrc.includes('deliveryMode !== \'pickup\' && orderScheduleMode === \'now\'') &&
    shopSrc.includes('<MultiShopAddOnBanner'),
  'app/shop.tsx must keep MultiShopAddOnBanner gated by deliveryMode !== pickup'
);
assert.ok(
  read('src/context/CartContext.tsx').includes("if (isMultiShop && mode === 'pickup')") &&
    read('app/cart.tsx').includes("setDeliveryMode('pickup')") &&
    read('app/checkout.tsx').includes("setDeliveryMode('pickup')"),
  'CartContext, cart.tsx & checkout.tsx Self Pick-up / multi-shop guards must remain intact'
);
console.log('PASS [4/5]: Downstream Self Pick-up & multi-shop bundle guards intact');

// [5/5] OTA compatibility (33 deps)
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
assert.strictEqual(depCount, 33, `package.json must keep exactly 33 dependencies for OTA (found ${depCount})`);
console.log('PASS [5/5]: package.json OTA compatibility verified (33 deps)');

console.log('=== ALL 5/5 v7.66 TESTS PASSED ===');
