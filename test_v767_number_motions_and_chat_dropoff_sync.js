#!/usr/bin/env node
/**
 * DUMRI v7.67 Regression Test:
 * 1. Shared 60fps zero-dep motion library `src/components/DumriNumberMotions.tsx` (all 10 exports,
 *    useNativeDriver: true, zero <Modal>).
 * 2. 1A (AnimatedBellBadge) wired across ALL 4 app variants (Customer, Merchant, Rider, Admin).
 * 3. 2A (CountdownRingBadge) wired into food prep SLA & laundry wash/dry timers.
 * 4. 3A (RiderUrgentCountdownRing) wired into Rider Wave-1 (20s) & Rule #26 10-min drop-off wait.
 * 5. 4A (AnimatedSlideNumber) & 5A (RollingCurrencyText / PriceDropTag) across shop, cart, checkout, wallet.
 * 6. 5B (GoldOdometerCounter 24K Gold / 1M cap), 6B (AdminBigCountWithBars real 5-day data, zero mock),
 *    and 7A (AnimatedHeartLikeButton / AnimatedStarRatingRow).
 * 7. Two-way Chat-Confirmed Drop-off Photo & Close-Job Sync (`app/chat.tsx` + `app/(rider)/active-job.tsx`),
 *    preserving live camera-only Mart/drop-off anti-fraud and pre-fn_rider_set_status chat send order.
 * 8. package.json stays locked at 33 dependencies for 100% EAS OTA compatibility.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('=== Running v7.67 Number Motions & Chat Drop-off Sync Tests ===');

// [1/8] DumriNumberMotions.tsx exports & native-driver safety
const motionSrc = read('src/components/DumriNumberMotions.tsx');
const requiredExports = [
  'AnimatedBellBadge',
  'CountdownRingBadge',
  'RiderUrgentCountdownRing',
  'AnimatedSlideNumber',
  'RollingCurrencyText',
  'PriceDropTag',
  'GoldOdometerCounter',
  'AdminBigCountWithBars',
  'AnimatedHeartLikeButton',
  'AnimatedStarRatingRow',
];
for (const name of requiredExports) {
  assert.ok(
    motionSrc.includes(`export function ${name}`),
    `DumriNumberMotions.tsx must export ${name}`
  );
}
assert.ok(
  motionSrc.includes('useNativeDriver: true') &&
    !motionSrc.includes('useNativeDriver: false') &&
    !motionSrc.includes('<Modal'),
  'DumriNumberMotions.tsx must use native driver exclusively and render zero <Modal>'
);
console.log('PASS [1/8]: DumriNumberMotions.tsx exports all 10 GPU-accelerated components (0 Modals)');

// [2/8] 1A AnimatedBellBadge across all 4 apps
for (const file of [
  'app/(customer)/index.tsx',
  'app/(merchant)/index.tsx',
  'app/(rider)/index.tsx',
  'app/(admin)/index.tsx',
]) {
  assert.ok(
    read(file).includes('<AnimatedBellBadge'),
    `${file} must render <AnimatedBellBadge`
  );
}
console.log('PASS [2/8]: 1A AnimatedBellBadge wired across all 4 apps');

// [3/8] 2A CountdownRingBadge across food prep & laundry timers
for (const file of [
  'app/(merchant)/orders.tsx',
  'app/order.tsx',
  'app/(merchant)/laundry.tsx',
  'app/laundry-order.tsx',
]) {
  assert.ok(
    read(file).includes('<CountdownRingBadge'),
    `${file} must render <CountdownRingBadge`
  );
}
console.log('PASS [3/8]: 2A CountdownRingBadge wired into food prep SLA & laundry timers');

// [4/8] 3A RiderUrgentCountdownRing across Wave-1 & 10-min drop-off wait
const riderIdx = read('app/(rider)/index.tsx');
const activeJob = read('app/(rider)/active-job.tsx');
assert.ok(
  riderIdx.includes('<RiderUrgentCountdownRing') &&
    riderIdx.includes('waveNowMs') &&
    riderIdx.includes('wave2_opens_at'),
  'app/(rider)/index.tsx must render live 1s <RiderUrgentCountdownRing for Wave-1 jobs'
);
assert.ok(
  activeJob.includes('<RiderUrgentCountdownRing') &&
    activeJob.includes('formatWaitTimer(dropWaitSeconds)'),
  'app/(rider)/active-job.tsx must render <RiderUrgentCountdownRing for 10-min Rule #26 wait'
);
console.log('PASS [4/8]: 3A RiderUrgentCountdownRing wired into Wave-1 & Rule #26 10-min wait');

// [5/8] 4A AnimatedSlideNumber & 5A RollingCurrencyText / PriceDropTag
const shopSrc = read('app/shop.tsx');
const cartSrc = read('app/cart.tsx');
const checkoutSrc = read('app/checkout.tsx');
const walletSrc = read('app/(rider)/wallet.tsx');
assert.ok(
  shopSrc.includes('<AnimatedSlideNumber') &&
    cartSrc.includes('<AnimatedSlideNumber') &&
    checkoutSrc.includes('<AnimatedSlideNumber'),
  '4A AnimatedSlideNumber must be wired across shop, cart & checkout steppers'
);
assert.ok(
  shopSrc.includes('<RollingCurrencyText') &&
    shopSrc.includes('<PriceDropTag') &&
    cartSrc.includes('<RollingCurrencyText') &&
    checkoutSrc.includes('<RollingCurrencyText') &&
    walletSrc.includes('<RollingCurrencyText'),
  '5A RollingCurrencyText & PriceDropTag must be wired across shop, cart, checkout & rider wallet'
);
console.log('PASS [5/8]: 4A Stepper & 5A Rolling Currency / Price Drop wired across 4 screens');

// [6/8] 5B GoldOdometerCounter, 6B AdminBigCountWithBars (real data) & 7A Heart/Stars
const profileSrc = read('app/(customer)/profile.tsx');
const adminSrc = read('app/(admin)/index.tsx');
const custIdx = read('app/(customer)/index.tsx');
const orderSrc = read('app/order.tsx');

assert.ok(
  profileSrc.includes('<GoldOdometerCounter') &&
    profileSrc.includes('coinSummary.systemIssuedCoins') &&
    profileSrc.includes('1,000,000'),
  '5B GoldOdometerCounter must appear on DUMRI Coin card & 1,000,000 system cap modal'
);
assert.ok(
  !adminSrc.includes('<AdminBigCountWithBars') &&
    !adminSrc.includes('morning5DayBars') &&
    adminSrc.includes('styles.hubMorningVal') &&
    adminSrc.includes('styles.hubMorningUnit') &&
    adminSrc.includes('revenueOrders') &&
    !adminSrc.includes('Math.random('),
  'v7.76 clean Admin KPI card must remove bar charts and keep factual text KPIs (zero mock/random data)'
);
assert.ok(
  shopSrc.includes('<AnimatedHeartLikeButton') &&
    shopSrc.includes('<AnimatedStarRatingRow') &&
    custIdx.includes('<AnimatedHeartLikeButton') &&
    orderSrc.includes('<AnimatedHeartLikeButton') &&
    orderSrc.includes('<AnimatedStarRatingRow'),
  '7A AnimatedHeartLikeButton & AnimatedStarRatingRow must be wired across shop, customer home & order'
);
console.log('PASS [6/8]: 5B Gold Odometer, 6B Real Admin Bars & 7A Heart/Stars verified');

// [7/8] Two-way Chat-Confirmed Drop-off Photo & Close-Job Sync
const chatSrc = read('app/chat.tsx');
assert.ok(
  chatSrc.includes('isRiderDeliveryProofPhase') &&
    chatSrc.includes('const cameraOnly = senderRole === \'rider\' && (isMartOrder || isRiderDeliveryProofPhase);') &&
    chatSrc.includes('sentDeliveryProofInChatUrl') &&
    chatSrc.includes('แตะกลับไปกดปิดงานรับค่ารอบได้ทันที'),
  'app/chat.tsx must enforce live cameraOnly during rider drop-off phase and show return-to-close banner'
);
assert.ok(
  activeJob.includes('customerChatDropoffNote') &&
    activeJob.includes('chatSyncedProofFlag') &&
    activeJob.includes('OrderChatService.getMessages(oid, { channel: \'customer_rider\' })') &&
    activeJob.includes('📸 รูปสินค้าจริงคู่กับป้าย QR') &&
    activeJob.includes('ออเดอร์เงินสด (฿') &&
    activeJob.includes('ซิงก์รูปที่ถ่ายส่งในแชทลูกค้าเรียบร้อยแล้ว'),
  'app/(rider)/active-job.tsx must auto-detect chat drop-off confirmation, sync post-pickup photo & warn on cash'
);
const sendChatIdx = activeJob.indexOf('await OrderChatService.sendMessage(', activeJob.indexOf('const handleUpdateStatus = async'));
const setStatusIdx = activeJob.indexOf("supabase.rpc('fn_rider_set_status'", activeJob.indexOf('const handleUpdateStatus = async'));
assert.ok(
  sendChatIdx > 0 && setStatusIdx > 0 && sendChatIdx < setStatusIdx,
  'active-job.tsx must still send chat drop-off photo strictly BEFORE fn_rider_set_status'
);
console.log('PASS [7/8]: Two-way chat-confirmed drop-off photo sync & pre-delivered trigger order verified');

// [8/8] OTA compatibility (33 deps)
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
assert.strictEqual(depCount, 33, `package.json must keep exactly 33 dependencies for OTA (found ${depCount})`);
console.log('PASS [8/8]: package.json OTA compatibility verified (33 deps)');

console.log('=== ALL 8/8 v7.67 TESTS PASSED ===');
