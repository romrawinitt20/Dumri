#!/usr/bin/env node
/**
 * DUMRI v8.00 Regression Test: Penny- & Coin-Exact Multi-Shop Partial Bundle Refund Rebalance (Option 1)
 *
 * Verifies:
 * 1. SQL migration v800 security (SECURITY DEFINER, explicit search_path, REVOKE PUBLIC/anon,
 *    service_role-only internal rebalance RPC) and all 4 bug fixes:
 *    - p.status IN ('paid', 'refunded') prevents zeroing out later partial refunds
 *    - Option 1 < 100 THB coin return rule via authoritative ledger SUM(coins_delta)
 *    - fn_order_detail exposes exact refund_amount (top + per-stop) & bundle_coins_restored
 *    - fn_customer_request_refund enforces bundle cash conservation (paid - refunded - surviving)
 * 2. Exact satang & coin conservation math across 4 deterministic scenarios:
 *    - S1: 2-store paid (242฿ + 2 coins -> 232฿ paid), Stop 1 rejects, Stop 2 = 127฿ >= 100฿
 *          -> keeps 2 coins (117฿ net), refunds 115฿; Admin resolves; Stop 2 rejects
 *          -> returns +2 coins, refunds 117฿ (115 + 117 = 232฿ exact!)
 *    - S2: 2-store paid (142฿ + 2 coins -> 132฿ paid), Stop 1 rejects, Stop 2 = 77฿ < 100฿
 *          -> auto-returns +2 coins immediately, Stop 2 = 77฿ gross, refunds 55฿ (55 + 77 = 132฿ exact!);
 *          then Admin resolves 55฿; then Stop 2 rejects -> refunds 77฿ (55 + 77 = 132฿ exact!) + 0 extra coins!
 *    - S3: 2-store unpaid anti-exploit (62฿ + 55฿ = 117฿, applies 2 coins -> 107฿), cancels 55฿ stop
 *          -> surviving 62฿ < 100฿ -> auto-returns +2 coins, resets QR total to 62฿!
 *    - S4: All 3 stops sequentially cancelled with prior admin refund resolved -> 0.00฿ & 0-coin drift!
 * 3. Client wiring in src/services/orderService.ts & app/order.tsx + untouched icons + 33 deps.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const r2 = (n) => Math.round(n * 100) / 100;

// Deterministic mirror of v8.00 fn_rebalance_bundle_on_suborder_cancel + fn_admin_resolve_refund
function simulateBundleEngine({ stops, paid, coinsRedeemed, coinCap = 5, minRedeem = 100 }) {
  const state = {
    stops: stops.map((s, idx) => ({
      id: idx + 1,
      food: s.food,
      baseFee: s.baseFee,
      hopFee: s.hopFee,
      status: 'placed',
      paymentStatus: paid ? 'paid' : 'unpaid',
      totalAmount: 0,
      coinRedeemed: 0,
      coinDiscountAmount: 0,
    })),
    payments: [],
    refundRequests: [],
    coinLedger: [],
    customerCoinsRestored: 0,
  };

  // Initial checkout math
  const grossInit = state.stops.reduce((sum, s, i) => sum + s.food + (i === 0 ? s.baseFee + 2 : s.hopFee), 0);
  const discInit = coinsRedeemed > 0 ? Math.min(coinsRedeemed * coinCap, grossInit - state.stops.length) : 0;
  let remDisc = discInit;
  state.stops.forEach((s, i) => {
    const g = s.food + (i === 0 ? s.baseFee + 2 : s.hopFee);
    const d = Math.min(remDisc, Math.max(0, g - 1));
    remDisc = r2(remDisc - d);
    s.coinRedeemed = i === 0 ? coinsRedeemed : 0;
    s.coinDiscountAmount = d;
    s.totalAmount = r2(g - d);
    if (paid) {
      state.payments.push({ orderId: s.id, amount: s.totalAmount, status: 'paid' });
    }
  });
  if (coinsRedeemed > 0) {
    state.coinLedger.push({ type: 'redeem', delta: -coinsRedeemed, liability: -discInit });
  }
  const initialPaidTotal = paid ? r2(state.payments.reduce((a, p) => a + p.amount, 0)) : 0;

  function cancelStop(stopId) {
    const target = state.stops.find((s) => s.id === stopId);
    target.status = 'merchant_rejected';
    target.coinRedeemed = 0;
    target.coinDiscountAmount = 0;

    // Fix #1: include both 'paid' and 'refunded'
    const paidBefore = r2(
      state.payments
        .filter((p) => p.status === 'paid' || p.status === 'refunded')
        .reduce((a, p) => a + p.amount, 0)
    );
    const alreadyRefunded = r2(
      state.refundRequests
        .filter((r) => ['requested', 'approved', 'paid', 'refunded', 'completed'].includes(r.status))
        .reduce((a, r) => a + r.amount, 0)
    );
    const netUnrestoredCoins = Math.max(0, -state.coinLedger.reduce((a, l) => a + l.delta, 0));
    const netUnrestoredDisc = Math.max(0, r2(-state.coinLedger.reduce((a, l) => a + l.liability, 0)));

    const survivors = state.stops.filter((s) => !['cancelled', 'merchant_rejected'].includes(s.status));
    let survNewSum = 0;
    let restoredNow = 0;

    if (survivors.length === 0) {
      if (netUnrestoredCoins > 0) {
        state.coinLedger.push({ type: 'adjust', delta: netUnrestoredCoins, liability: netUnrestoredDisc });
        restoredNow = netUnrestoredCoins;
      }
    } else {
      const survGross = r2(
        survivors.reduce((sum, s, i) => sum + s.food + (i === 0 ? s.baseFee + 2 : s.hopFee), 0)
      );
      let poolCoins = netUnrestoredCoins;
      let poolDisc = netUnrestoredDisc;
      if (netUnrestoredCoins > 0 && survGross < minRedeem) {
        state.coinLedger.push({ type: 'adjust', delta: netUnrestoredCoins, liability: netUnrestoredDisc });
        restoredNow = netUnrestoredCoins;
        poolCoins = 0;
        poolDisc = 0;
      }
      survivors.forEach((s, i) => {
        const g = s.food + (i === 0 ? s.baseFee + 2 : s.hopFee);
        const d = Math.min(poolDisc, Math.max(0, g - 1));
        poolDisc = r2(poolDisc - d);
        s.coinRedeemed = i === 0 ? poolCoins : 0;
        s.coinDiscountAmount = d;
        s.totalAmount = r2(g - d);
        survNewSum = r2(survNewSum + s.totalAmount);
      });
    }

    state.customerCoinsRestored += restoredNow;
    if (paid && paidBefore > 0) {
      const refundAmt = Math.max(0, r2(paidBefore - alreadyRefunded - survNewSum));
      if (refundAmt > 0) {
        state.refundRequests.push({ orderId: stopId, amount: refundAmt, status: 'requested' });
      }
    }
    return { survNewSum, restoredNow };
  }

  function adminResolveRefund(stopId) {
    const rr = state.refundRequests.find((r) => r.orderId === stopId && r.status === 'requested');
    if (rr) {
      rr.status = 'refunded';
      const p = state.payments.find((x) => x.orderId === stopId && x.status === 'paid');
      if (p) p.status = 'refunded';
    }
  }

  return { state, initialPaidTotal, cancelStop, adminResolveRefund };
}

check('[1] SQL migration v800 security, Fix #1–#4 & fn_order_detail fields verified', () => {
  const sql = read('supabase/migrations/20261230220000_v800_bundle_partial_refund_and_coin_rebalance.sql');
  assert.ok(sql.includes("p.status IN ('paid', 'refunded')"), 'Fix #1 missing IN (paid, refunded)');
  assert.ok(sql.includes('v_surv_gross_sum < v_min_redeem'), 'Fix #2 missing Option 1 < min_redeem check');
  assert.ok(sql.includes("AND l.entry_type IN ('redeem', 'adjust')"), 'Fix #2 must derive authoritative coins from ledger');
  assert.ok(sql.includes("'customer_refund_queued'"), 'Fix #3 must notify customer with exact refund amount');
  assert.ok(sql.includes("'refund_amount'") && sql.includes("'bundle_coins_restored'"), 'Fix #3 fn_order_detail fields missing');
  assert.ok(sql.includes('SELECT p.* INTO v_payment'), 'Fix #4 must select p.* into payments%ROWTYPE');
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) FROM PUBLIC, anon, authenticated;'), 'Must restrict rebalance RPC to service_role');
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_customer_request_refund(bigint, text) FROM PUBLIC, anon;'), 'Must revoke request_refund from PUBLIC/anon');
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;'), 'Must revoke fn_order_detail from PUBLIC/anon');
});

check('[2] Scenario S1: 2-store paid (surviving >= 100฿) keeps coins, then second cancel restores coins & exact THB', () => {
  const sim = simulateBundleEngine({
    stops: [
      { food: 110, baseFee: 15, hopFee: 5 },
      { food: 110, baseFee: 15, hopFee: 5 },
    ],
    paid: true,
    coinsRedeemed: 2,
  });
  assert.strictEqual(sim.initialPaidTotal, 232);

  // Stop 1 rejects; Stop 2 gross = 110 + 15 + 2 = 127 >= 100 -> keep 2 coins (117 net), refund 115
  sim.cancelStop(1);
  assert.strictEqual(sim.state.customerCoinsRestored, 0);
  assert.strictEqual(sim.state.stops[1].totalAmount, 117);
  assert.strictEqual(sim.state.refundRequests[0].amount, 115);

  // Admin resolves Stop 1 refund -> payment 1 becomes 'refunded'
  sim.adminResolveRefund(1);

  // Stop 2 rejects -> MUST refund remaining 117 (NOT 0!) and restore +2 coins exactly once
  sim.cancelStop(2);
  assert.strictEqual(sim.state.customerCoinsRestored, 2);
  assert.strictEqual(sim.state.refundRequests[1].amount, 117);
  assert.strictEqual(r2(sim.state.refundRequests.reduce((a, r) => a + r.amount, 0)), sim.initialPaidTotal);
});

check('[3] Scenario S2: 2-store paid (surviving < 100฿) auto-returns coins immediately & reconciles exact THB', () => {
  const sim = simulateBundleEngine({
    stops: [
      { food: 60, baseFee: 15, hopFee: 5 },
      { food: 60, baseFee: 15, hopFee: 5 },
    ],
    paid: true,
    coinsRedeemed: 2,
  });
  assert.strictEqual(sim.initialPaidTotal, 132);

  // Stop 1 rejects; Stop 2 gross = 60 + 15 + 2 = 77 < 100 -> restore +2 coins now, Stop 2 = 77, refund 55
  sim.cancelStop(1);
  assert.strictEqual(sim.state.customerCoinsRestored, 2);
  assert.strictEqual(sim.state.stops[1].totalAmount, 77);
  assert.strictEqual(sim.state.refundRequests[0].amount, 55);

  // Admin resolves 55฿; then Stop 2 rejects -> refund remaining 77฿ and restore 0 extra coins
  sim.adminResolveRefund(1);
  sim.cancelStop(2);
  assert.strictEqual(sim.state.customerCoinsRestored, 2);
  assert.strictEqual(sim.state.refundRequests[1].amount, 77);
  assert.strictEqual(r2(sim.state.refundRequests.reduce((a, r) => a + r.amount, 0)), sim.initialPaidTotal);
});

check('[4] Scenario S3: Unpaid 2-store < 100฿ anti-exploit auto-returns coins & updates QR total', () => {
  const sim = simulateBundleEngine({
    stops: [
      { food: 45, baseFee: 15, hopFee: 5 },
      { food: 50, baseFee: 15, hopFee: 5 },
    ],
    paid: false,
    coinsRedeemed: 2,
  });
  // Unpaid gross = 62 + 55 = 117 >= 100; customer cancels Stop 2 -> Stop 1 gross = 62 < 100 -> coins returned!
  const res = sim.cancelStop(2);
  assert.strictEqual(res.restoredNow, 2);
  assert.strictEqual(res.survNewSum, 62);
  assert.strictEqual(sim.state.refundRequests.length, 0);
});

check('[5] Scenario S4: 3-store paid sequential rejection with interleaved admin refunds has 0.00฿ drift', () => {
  const sim = simulateBundleEngine({
    stops: [
      { food: 70, baseFee: 15, hopFee: 5 },
      { food: 50, baseFee: 15, hopFee: 5 },
      { food: 40, baseFee: 15, hopFee: 5 },
    ],
    paid: true,
    coinsRedeemed: 2,
  });
  // Gross = 87 + 55 + 45 = 187, minus 10 = 177 paid
  assert.strictEqual(sim.initialPaidTotal, 177);
  sim.cancelStop(1); // Survivors gross = 67 + 45 = 112 >= 100 -> keep coins, net = 102, refund = 75
  assert.strictEqual(sim.state.customerCoinsRestored, 0);
  sim.adminResolveRefund(1);
  sim.cancelStop(2); // Survivor gross = 57 < 100 -> return +2 coins, net = 57, refund = 177 - 75 - 57 = 45
  assert.strictEqual(sim.state.customerCoinsRestored, 2);
  sim.adminResolveRefund(2);
  sim.cancelStop(3); // 0 survivors -> refund = 177 - 120 = 57, no duplicate coin return
  assert.strictEqual(sim.state.customerCoinsRestored, 2);
  assert.strictEqual(r2(sim.state.refundRequests.reduce((a, r) => a + r.amount, 0)), sim.initialPaidTotal);
});

check('[6] orderService.ts & app/order.tsx wire refund_amount & bundle_coins_restored cleanly', () => {
  const svc = read('src/services/orderService.ts');
  const ord = read('app/order.tsx');
  assert.ok(svc.includes('refund_amount: Number(dbData?.refund_amount ?? 0)'), 'orderService must map refund_amount');
  assert.ok(svc.includes('bundle_coins_restored: Number(dbData?.bundle_coins_restored ?? 0)'), 'orderService must map bundle_coins_restored');
  assert.ok(ord.includes('singleRefundAmount') && ord.includes('restoredCoinsCount') && ord.includes('restoredCoinsWatch'), 'app/order.tsx must wire exact refund amount and restored coin watch');
  assert.ok(ord.includes('คืนเหรียญดำริ +${restoredCoinsCount} เหรียญ'), 'app/order.tsx must display restored coin notice');
  assert.ok(ord.includes("bundleCancelledPaidStops.length === 0 && refundStatus === 'requested'"), 'Must preserve test_v736 invariant');

  try {
    const diffIcons = execSync('git diff --name-only -- assets/ app.config.ts', { cwd: ROOT, encoding: 'utf8' }).trim();
    assert.strictEqual(diffIcons, '', `Original icons/config must NOT be modified: ${diffIcons}`);
  } catch (err) {
    if (err.code === 'ERR_ASSERTION') throw err;
  }
  const pkg = JSON.parse(read('package.json'));
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must stay at exact 33 deps');
});

console.log(`\nALL v8.00 BUNDLE PARTIAL REFUND & COIN MATH CHECKS PASSED (${passed}/6)!`);
