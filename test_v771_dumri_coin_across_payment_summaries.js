const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const cartSrc = read('app/cart.tsx');
const checkoutSrc = read('app/checkout.tsx');
const orderSrc = read('app/order.tsx');
const rideSrc = read('app/ride.tsx');
const pkg = JSON.parse(read('package.json'));

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

check('app/cart.tsx loads DUMRI Coin balance and previews max food/delivery discount in summary', () => {
  assert.ok(cartSrc.includes('DumriCoinService.getCoinSummary'), 'cart.tsx must load coin summary');
  assert.ok(cartSrc.includes('previewCoinDiscount'), 'cart.tsx must preview coin discount');
  assert.ok(cartSrc.includes('มีเหรียญดำริ') && cartSrc.includes('ลดค่าอาหาร/ค่าส่ง'), 'cart.tsx must show food/delivery discount preview');
});

check('app/checkout.tsx upgrades coin toggle, multi-shop bundle floor & summary card 1-tap apply', () => {
  assert.ok(checkoutSrc.includes('minRemainingAfterCoin = isMultiShop ? Math.max(1, shopCount) : 1'), 'Must respect multi-shop bundle floor');
  assert.ok(checkoutSrc.includes('calcCheckoutCoinDiscount'), 'Must compute consistent checkout coin discount');
  assert.ok(checkoutSrc.includes('ใช้เหรียญดำริลดค่าอาหาร / ค่าจัดส่ง'), 'Must label food & delivery usage clearly');
  assert.ok(checkoutSrc.includes('maxPossibleCoinDiscount') && checkoutSrc.includes("tr('ใช้ส่วนลด', 'Apply')"), 'Summary card must offer 1-tap apply');
  assert.ok(checkoutSrc.includes('setUseCoin(false);') && checkoutSrc.includes('redeemCoinsOnOrder'), 'Must clear coin on cash switch & keep redeemCoinsOnOrder');
});

check('app/order.tsx supports live post-order DUMRI Coin redemption with mutex & Rule #53 dropdown', () => {
  assert.ok(orderSrc.includes('DumriCoinService.redeemCoinsOnOrder'), 'order.tsx must call redeemCoinsOnOrder');
  assert.ok(orderSrc.includes('isRedeemingOrderCoinRef'), 'order.tsx must guard coin redemption with a synchronous ref mutex');
  assert.ok(orderSrc.includes('canRedeemCoinsOnOrder'), 'order.tsx must restrict redemption to unpaid placed/pending_payment orders without slips');
  assert.ok(orderSrc.includes('coin_discount_amount'), 'order.tsx must preserve read-only coin_discount_amount display');
  assert.ok(orderSrc.includes('maxOrderCoinsUsable >= 5') && orderSrc.includes('CompactSelectDropdown'), 'order.tsx must use dropdown for >= 5 coins (Rule #53)');
  assert.ok(orderSrc.includes("tr('ใช้เหรียญ', 'Apply')"), 'order.tsx summary card must offer 1-tap coin apply');
});

check('app/ride.tsx supports DUMRI Coin delivery discount for Express Parcel / Ride orders', () => {
  assert.ok(rideSrc.includes('DumriCoinService.getCoinSummary'), 'ride.tsx must load coin summary');
  assert.ok(rideSrc.includes('DumriCoinService.redeemCoinsOnOrder'), 'ride.tsx must redeem coins on created PromptPay order');
  assert.ok(rideSrc.includes('netRideTotalToPay'), 'ride.tsx CTA must reflect net discounted total');
  assert.ok(rideSrc.includes('totalAmount: finalQrAmount'), 'ride.tsx PromptPay QR modal must display discounted amount');
  assert.ok(rideSrc.includes('setUseRideCoin(false);'), 'ride.tsx must clear coin when switching to cash');
});

check('package.json retains exact 33 approved OTA dependencies', () => {
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must stay at 33 deps');
});

console.log(`\nALL PASS (${passed}/5) — test_v771_dumri_coin_across_payment_summaries.js`);
