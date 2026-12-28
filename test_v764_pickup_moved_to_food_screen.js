#!/usr/bin/env node
/**
 * DUMRI v7.64 Regression Test:
 * 1. Moves Self Pick-up (`รับเองที่ร้าน`) switcher INTO the Order Food / Select Restaurant
 *    sub-view (`viewMode === 'food'`) right below the search bar, and resets pickup -> delivery
 *    when navigating back to Home with an empty cart.
 * 2. Removes `deliveryModeToggleRow` and `setDeliveryMode(` completely from the Main Home Screen.
 * 3. Preserves downstream Self Pick-up flow across CartContext, shop, cart & checkout.
 * 4. Preserves 33 approved dependencies in package.json for OTA compatibility.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('=== Running v7.64 Self-Pickup Moved to Order Food Screen Tests ===');

const homeSrc = read('app/(customer)/index.tsx');
const foodMarker = '/* ==================== FOOD CATEGORY SUB-VIEW ==================== */';
const mainMarker = '/* ==================== MAIN HOME SCREEN ==================== */';
const stylesMarker = 'const styles = StyleSheet.create';

const foodIdx = homeSrc.indexOf(foodMarker);
const mainIdx = homeSrc.indexOf(mainMarker);
const stylesIdx = homeSrc.indexOf(stylesMarker);

assert.ok(foodIdx > 0 && mainIdx > foodIdx && stylesIdx > mainIdx, 'Expected view markers must exist in app/(customer)/index.tsx');

const foodBlock = homeSrc.slice(foodIdx, mainIdx);
const mainBlock = homeSrc.slice(mainIdx, stylesIdx);

// [1/4] Order Food sub-view has the Delivery vs Self Pick-up toggle & empty-cart back reset
assert.ok(
  foodBlock.includes('<View style={styles.deliveryModeToggleRow}>') &&
    foodBlock.includes("setDeliveryMode('delivery')") &&
    foodBlock.includes("setDeliveryMode('pickup')") &&
    foodBlock.includes('รับเองที่ร้าน (Pick-up)'),
  'FOOD CATEGORY SUB-VIEW must render Delivery vs Self Pick-up switcher'
);
assert.ok(
  foodBlock.includes("if (itemCount === 0 && deliveryMode === 'pickup')") &&
    foodBlock.includes("setDeliveryMode('delivery');"),
  'FOOD CATEGORY SUB-VIEW back button must reset pickup -> delivery when cart is empty'
);
console.log('PASS [1/4]: Order Food / Select Restaurant screen renders Self Pick-up toggle & resets empty cart on back');

// [2/4] Main Home Screen has zero deliveryModeToggleRow / setDeliveryMode(
assert.ok(
  !mainBlock.includes('deliveryModeToggleRow') && !mainBlock.includes('setDeliveryMode('),
  'MAIN HOME SCREEN must NOT render deliveryModeToggleRow or call setDeliveryMode'
);
console.log('PASS [2/4]: Main Home Screen cleanly removed Self Pick-up switcher');

// [3/4] Downstream Self Pick-up flow intact
assert.ok(
  read('src/context/CartContext.tsx').includes("if (isMultiShop && mode === 'pickup')"),
  'CartContext multi-shop guard for pickup must remain intact'
);
assert.ok(
  read('app/shop.tsx').includes("deliveryMode === 'pickup'"),
  'app/shop.tsx must preserve Self Pick-up mode indicator'
);
assert.ok(
  read('app/cart.tsx').includes("setDeliveryMode('pickup')") &&
    read('app/checkout.tsx').includes("setDeliveryMode('pickup')"),
  'app/cart.tsx and app/checkout.tsx must preserve Self Pick-up toggle'
);
console.log('PASS [3/4]: Downstream Self Pick-up flow verified across CartContext, shop, cart & checkout');

// [4/4] OTA compatibility (33 deps)
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
assert.strictEqual(depCount, 33, `package.json must keep exactly 33 dependencies for OTA (found ${depCount})`);
console.log('PASS [4/4]: package.json OTA compatibility verified (33 deps)');

console.log('=== ALL 4/4 v7.64 TESTS PASSED ===');
