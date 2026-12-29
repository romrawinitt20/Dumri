const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== DUMRI v7.41 Round 2: Mart / Ride / Parcel, Vehicle Separation & DUMRI Coin Ledger ===');

// 1. SQL migration
const migPath = 'supabase/migrations/20261222220000_v741_service_orders_mart_rule29_vehicle_filter_and_coin_ledger.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);
for (const token of [
  'trg_zero_merchant_fee_for_non_merchant_orders',
  'merchant_platform_fee := 0',
  "'RIDE_SERVICE_ENABLED'",
  "'PARCEL_SERVICE_ENABLED'",
  'ride_bike_base_fare',
  'ride_car_base_fare',
  'cash_restricted',
  'fn_rider_active_vehicle',
  'fn_rider_available_jobs',
  'fn_rider_accept_job',
  'fn_laundry_rider_accept_leg',
  'fn_rider_set_status',
  'order_chat_messages',
  'shopping_items',
  'fn_order_detail',
  'coin_discount_amount',
  'fn_trg_mint_dumri_coins',
  '1000000',
  'fn_customer_redeem_coins_on_order',
  'fn_customer_coin_ledger',
  'fn_customer_coin_summary',
  'system_operating_expenses',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.41 SQL migration`);
}
console.log('PASS [1/6]: v7.41 SQL covers zero merchant fee, flags, rates, vehicle filter, Mart Rule #29 gate & coin ledger');

// 2. Rider active-job classifies service_type correctly and hides shop controls when no merchant
const activeJob = read('app/(rider)/active-job.tsx');
assert.ok(activeJob.includes("service_type === 'ride'") && activeJob.includes("service_type === 'parcel'"),
  'active-job.tsx must classify ride/parcel via service_type');
assert.ok(!activeJob.includes("service_type === 'mart'") && activeJob.includes('shopping_items'),
  'active-job.tsx must retire Mart while preserving shopping_items fallback');
assert.ok(activeJob.includes('hasMerchantParty'), 'active-job.tsx must hide shop chat/call when merchant_id is null');
console.log('PASS [2/6]: Rider active-job service classification, Mart retired & no-merchant controls');

// 3. Chat live-camera-only rider drop-off evidence (Mart retired in v7.80)
const chat = read('app/chat.tsx');
assert.ok(!chat.includes("service_type === 'mart'"), 'chat.tsx must retire Mart detection');
assert.ok(chat.includes('cameraOnly') || chat.includes('launchCameraAsync'), 'chat.tsx must force live camera for rider drop-off evidence');
console.log('PASS [3/6]: Chat live-camera-only rider drop-off evidence (Mart retired)');

// 4. Customer ride/mart screens
const ride = read('app/ride.tsx');
assert.ok(!ride.includes('const isCashProbationLocked = isParcel && isPhoneQrProbation;'),
  'ride.tsx must apply QR-probation cash lock to rides too');
assert.ok(ride.includes('PARCEL_SERVICE_ENABLED'), 'ride.tsx must gate parcel with PARCEL_SERVICE_ENABLED');
assert.ok(!ride.includes('กำลังจับคู่คนขับออนไลน์จริงใกล้พิกัดของคุณ'), 'ride.tsx must remove fake driver-matching banner');
const evaluator = read('src/utils/featureFlagEvaluator.ts');
assert.ok(evaluator.includes('PARCEL_SERVICE_ENABLED'), 'featureFlagEvaluator must know PARCEL_SERVICE_ENABLED');
const order = read('app/order.tsx');
assert.ok(order.includes('coin_discount_amount'), 'order.tsx must show coin discount line');
assert.ok(order.includes('hasMerchantParty'), 'order.tsx must hide shop chat/call on non-merchant orders');
console.log('PASS [4/6]: Ride/Parcel flags, QR-probation, honest UI & order detail lines');

// 5. Coin client
const coinSvc = read('src/services/dumriCoinService.ts');
assert.ok(coinSvc.includes('fn_customer_redeem_coins_on_order') && coinSvc.includes('fn_customer_coin_ledger'),
  'dumriCoinService must call redeem + ledger RPCs');
const checkout = read('app/checkout.tsx');
assert.ok(checkout.includes('redeemCoinsOnOrder') && checkout.includes('useCoin'),
  'checkout.tsx must offer coin redemption toggle and redeem after placing order');
const profile = read('app/(customer)/profile.tsx');
assert.ok(profile.includes('coinLedger'), 'customer profile must show coin history');
console.log('PASS [5/6]: Coin redemption toggle, history & ledger-backed balance');

// 6. Rider home job filter
const riderIdx = read('app/(rider)/index.tsx');
assert.ok(riderIdx.includes("'parcel'") && !riderIdx.includes("'mart'"), 'rider index isJobForMe must handle parcel and retire mart');
console.log('PASS [6/6]: Rider home vehicle-aware job filter covers parcel (mart retired)');

console.log('\nALL v7.41 ROUND 2 CHECKS PASSED (6/6)!');
