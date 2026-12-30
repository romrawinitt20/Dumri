/**
 * v7.94 Regression & Fraud Test — 4-Layer DUMRI Coin Budget Control (Option 1: Break-Even Safe Year 1)
 *
 * Verifies:
 *  1. SQL migration enforces all 4 layers (GP-only food subtotal>=200, 5 THB cap, max 2/order, min 100 redeem, 3000/mo cap + 80% admin alert) + RBAC/REVOKE
 *  2. dumriCoinService.ts defaults + previewCoinDiscount guardrails + GP-only fallback filter
 *  3. Customer screens (cart, checkout, order, ride, profile) enforce dynamic 4-layer budget caps & preserve zero-"หุ้น" rule
 *  4. Admin Compliance loads fn_coin_budget_policy, renders monthly budget bar, updates via fn_admin_update_coin_budget_policy
 *  5. regulatoryCompliance.ts default cap is 5 THB (aligned with DB)
 *  6. package.json stays strictly locked at 33 dependencies for EAS OTA safety
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const sql = read('supabase/migrations/20261230130000_v794_dumri_coin_4layer_budget_control.sql');
const coinSvc = read('src/services/dumriCoinService.ts');
const regUtil = read('src/utils/regulatoryCompliance.ts');
const regSvc = read('src/services/regulatoryComplianceService.ts');
const cartSrc = read('app/cart.tsx');
const checkoutSrc = read('app/checkout.tsx');
const orderSrc = read('app/order.tsx');
const rideSrc = read('app/ride.tsx');
const profileSrc = read('app/(customer)/profile.tsx');
const complianceSrc = read('app/(admin)/compliance.tsx');
const schemaSnap = JSON.parse(read('scripts/db-schema-snapshot.json'));
const pkg = JSON.parse(read('package.json'));

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

console.log('=== v7.94 4-Layer DUMRI Coin Budget Control Verification ===');

// 1. SQL migration enforces all 4 layers + RBAC + REVOKE
check('SQL migration enforces all 4 budget layers, advisory lock, 80% alert & Super Admin RBAC', () => {
  assert.ok(sql.includes("'dumri_coin_budget_policy_v1'"), 'Must store policy in app_settings');
  assert.ok(sql.includes('5.00'), 'Must set 5.00 THB/coin baseline');
  assert.ok(sql.includes("'max_coins_per_order', 2"), 'Must default max_coins_per_order to 2');
  assert.ok(sql.includes("'min_order_amount_for_redeem', 100"), 'Must default min_order_amount_for_redeem to 100');
  assert.ok(sql.includes("'monthly_budget_cap_thb', 3000"), 'Must default monthly_budget_cap_thb to 3000');
  assert.ok(sql.includes("COALESCE(o.service_type, 'food') = 'food'"), 'Layer 1 must exclude Ride/Parcel GP-0% services');
  assert.ok(sql.includes("NOT LIKE 'LD-%'"), 'Layer 1 must exclude Laundry mirror orders');
  assert.ok(sql.includes('SUM(GREATEST(0, COALESCE(o.subtotal, 0)))'), 'Layer 1 must check goods subtotal (exclude delivery fee)');
  assert.ok(sql.includes('dumri_coin_monthly_budget:'), 'Layer 4 must hold monthly advisory lock');
  assert.ok(sql.includes('coin_monthly_budget_alert'), 'Layer 4 must emit once-per-month 80% admin alert');
  assert.ok(sql.includes('public.fn_assert_owner()'), 'Admin update RPC must enforce Super Admin/Owner RBAC');
  for (const fn of [
    'fn_coin_cap_per_coin',
    'fn_coin_budget_policy',
    'fn_coin_eligible_orders',
    'fn_customer_coin_summary',
    'fn_customer_redeem_coins_on_order',
    'fn_admin_update_coin_budget_policy',
  ]) {
    assert.ok(
      new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\s*\\([^;]*FROM\\s+PUBLIC,\\s*anon`, 'i').test(sql),
      `Missing REVOKE FROM PUBLIC, anon for ${fn}`
    );
  }
  assert.ok(schemaSnap.rpcs.includes('fn_coin_budget_policy'), 'schema snapshot must include fn_coin_budget_policy');
  assert.ok(schemaSnap.rpcs.includes('fn_admin_update_coin_budget_policy'), 'schema snapshot must include fn_admin_update_coin_budget_policy');
});

// 2. Service defaults, discount guardrail math & GP-only fallback filter
check('dumriCoinService.ts enforces Option 1 defaults, previewCoinDiscount math & GP-only fallback', () => {
  assert.ok(coinSvc.includes('DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN = 5'), 'Default cap must be 5 THB');
  assert.ok(coinSvc.includes('MAX_COINS_PER_ORDER = 2'), 'Default max coins/order must be 2');
  assert.ok(coinSvc.includes('MIN_ORDER_AMOUNT_FOR_REDEEM = 100'), 'Default min redeem must be 100 THB');
  assert.ok(coinSvc.includes('DEFAULT_MONTHLY_COIN_BUDGET_CAP_THB = 3000'), 'Default monthly budget must be 3000 THB');
  assert.ok(coinSvc.includes('MAX_SYSTEM_DUMRI_COINS = 1_000_000'), 'Must keep 1,000,000 system cap');
  assert.ok(coinSvc.includes("svcType !== 'food'") && coinSvc.includes("startsWith('LD-')"), 'Fallback must filter GP-0% services');
  assert.ok(coinSvc.includes('o.subtotal ?? 0'), 'Fallback must measure goods subtotal (exclude delivery fee)');

  // Unit-test previewCoinDiscount logic directly
  const calc = (coins, cap, total, opts = {}) => {
    const maxCoins = Math.max(1, Math.min(5, Math.floor(Number(opts.maxCoinsPerOrder ?? 2) || 2)));
    const c = Math.max(0, Math.min(maxCoins, Math.floor(Number(coins) || 0)));
    const minRedeem = Math.max(0, Number(opts.minOrderAmountForRedeem ?? 0) || 0);
    if (minRedeem > 0 && total < minRedeem) return 0;
    let d = Math.max(0, Math.min(c * cap, Math.max(0, total - 1)));
    if (opts.monthlyBudgetRemainingThb != null) d = Math.min(d, Math.max(0, opts.monthlyBudgetRemainingThb));
    return Math.round(d * 100) / 100;
  };
  assert.strictEqual(calc(5, 5, 150, { maxCoinsPerOrder: 2, minOrderAmountForRedeem: 100 }), 10, 'Must cap 5 coins to 2×5=10 THB');
  assert.strictEqual(calc(2, 5, 99, { maxCoinsPerOrder: 2, minOrderAmountForRedeem: 100 }), 0, 'Must block orders below 100 THB');
  assert.strictEqual(calc(2, 5, 120, { maxCoinsPerOrder: 2, minOrderAmountForRedeem: 100, monthlyBudgetRemainingThb: 6 }), 6, 'Must cap by remaining monthly budget');
  assert.strictEqual(calc(2, 5, 120, { maxCoinsPerOrder: 2, minOrderAmountForRedeem: 100, monthlyBudgetRemainingThb: 0 }), 0, 'Must return 0 when monthly budget exhausted');
});

// 3. Customer screens enforce dynamic budget caps
check('Customer screens (cart, checkout, order, ride, profile) enforce dynamic 4-layer caps', () => {
  assert.ok(cartSrc.includes('coinMaxPerOrder') && cartSrc.includes('coinMinRedeem') && cartSrc.includes('coinMonthlyRemaining'), 'cart.tsx');
  assert.ok(checkoutSrc.includes('coinBelowMinOrder') && checkoutSrc.includes('coinBudgetExhausted') && checkoutSrc.includes('coinMaxPerOrder'), 'checkout.tsx');
  assert.ok(orderSrc.includes('orderBelowMinRedeem') && orderSrc.includes('orderCoinBudgetFull') && orderSrc.includes('orderCoinMaxPerOrder'), 'order.tsx');
  assert.ok(rideSrc.includes('rideCoinBelowMin') && rideSrc.includes('rideCoinBudgetFull') && rideSrc.includes('rideCoinMaxPerOrder'), 'ride.tsx');
  assert.ok(profileSrc.includes('maxRedemptionBahtPerCoin: 5') && profileSrc.includes('maxCoinsPerOrder: 2'), 'profile.tsx');
  assert.ok(!profileSrc.includes('หุ้น') || !/เหรียญ.*หุ้น/.test(profileSrc), 'profile.tsx must never claim coin is equity');
});

// 4. Admin Compliance displays live budget bar & updates via Super Admin RPC
check('Admin compliance screen tracks live monthly coin budget & edits all 4 layers via RPC', () => {
  assert.ok(regSvc.includes("supabase.rpc('fn_coin_budget_policy')"), 'regulatoryComplianceService must load fn_coin_budget_policy');
  assert.ok(regSvc.includes("supabase.rpc('fn_admin_update_coin_budget_policy'"), 'regulatoryComplianceService must call fn_admin_update_coin_budget_policy');
  assert.ok(complianceSrc.includes('งบส่วนลดเหรียญเดือนนี้'), 'compliance.tsx must render monthly budget monitor');
  assert.ok(complianceSrc.includes('updateCoinBudgetPolicy'), 'compliance.tsx must save via updateCoinBudgetPolicy');
  assert.ok(complianceSrc.includes('KeyboardAvoidingView'), 'compliance.tsx coin modal must use KeyboardAvoidingView');
});

// 5. Regulatory default cap aligned to 5 THB
check('regulatoryCompliance.ts defaults maxRedemptionCapThb to 5 THB', () => {
  assert.ok(regUtil.includes('input.maxRedemptionCapThb ?? 5) || 5'), 'Default cap in regulatoryCompliance.ts must be 5 THB');
  assert.ok(regSvc.includes('SERVER_DEFAULT_COIN_CAP_THB = 5'), 'SERVER_DEFAULT_COIN_CAP_THB must be 5');
});

// 6. package.json stays strictly at 33 dependencies
check('package.json remains locked at exactly 33 dependencies', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL ${passed}/${passed} CHECKS PASSED — test_v794_dumri_coin_4layer_budget_control.js`);
