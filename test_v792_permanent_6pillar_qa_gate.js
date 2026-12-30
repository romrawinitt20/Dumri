const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = __dirname;

console.log('=== Running v7.92 Permanent 6-Pillar QA Invariants Gate Test ===');

(async () => {
  const gate = await import('./scripts/qa-invariants-gate.mjs');

  // Negative Test 1 — DB Column & RPC Schema Match
  const fakeSchema = {
    tables: new Map([['orders', new Set(['id', 'placed_at'])]]),
    rpcs: new Set(['fn_list_public_merchants']),
  };
  const p1Bad = gate.auditDbSchemaUsage(
    [{
      rel: 'test.tsx',
      src: `supabase.from('orders').select('id, created_at, shop_name'); supabase.rpc('fn_missing_rpc');`,
    }],
    fakeSchema
  );
  assert.ok(p1Bad.some((e) => e.includes('orders.created_at')), 'Pillar 1 must catch orders.created_at');
  assert.ok(p1Bad.some((e) => e.includes('orders.shop_name')), 'Pillar 1 must catch orders.shop_name');
  assert.ok(p1Bad.some((e) => e.includes('fn_missing_rpc')), 'Pillar 1 must catch unknown RPC');
  console.log('PASS [1/6]: Negative test — DB column & RPC schema guard catches invalid columns/RPCs');

  // Negative Test 2 — Expo Router v58 Layouts
  const p2Bad = gate.auditExpoRouterLayouts(
    [{
      rel: 'app/(rider)/_layout.tsx',
      src: `<Tabs><Tabs.Screen name="guide" options={{ href: null }} /></Tabs>`,
    }],
    { rider: ['guide', 'index'] }
  );
  assert.ok(p2Bad.some((e) => e.includes('href: null')), 'Pillar 2 must catch href: null');
  assert.ok(p2Bad.some((e) => e.includes('backBehavior="history"')), 'Pillar 2 must catch missing backBehavior');
  assert.ok(p2Bad.some((e) => e.includes('index.tsx')), 'Pillar 2 must catch undeclared screen file');
  console.log('PASS [2/6]: Negative test — Expo Router v58 guard catches href:null, missing backBehavior, undeclared route');

  // Negative Test 3 — Sign-out Cache Isolation
  const p3Bad = gate.auditScreenCacheIsolation(
    [{
      rel: 'app/(customer)/orders.tsx',
      src: `let customerOrdersScreenCache = null;`,
    }],
    `export function signOut() {}`
  );
  assert.ok(p3Bad.some((e) => e.includes('clearAllRegisteredScreenCaches')), 'Pillar 3 must check AuthContext');
  assert.ok(p3Bad.some((e) => e.includes('customerOrdersScreenCache')), 'Pillar 3 must catch unregistered screen cache');
  console.log('PASS [3/6]: Negative test — Sign-out cache isolation catches unregistered module cache');

  // Negative Test 4 — iOS Modal Transition Safety
  const p4Bad = gate.auditModalSafety([{
    rel: 'app/(merchant)/menu.tsx',
    src: `<Modal visible={a}>\n  <Modal visible={b}></Modal>\n</Modal>\nconst fn = () => {\n  setFirstModal(false);\n  setSecondModal(true);\n};`,
  }]);
  assert.ok(p4Bad.some((e) => e.includes('Nested <Modal>')), 'Pillar 4 must catch nested <Modal>');
  assert.ok(p4Bad.some((e) => e.includes('Synchronous dual-Modal swap')), 'Pillar 4 must catch synchronous dual-Modal swap');
  console.log('PASS [4/6]: Negative test — iOS Modal guard catches nested Modal & synchronous swap');

  // Negative Test 5 — Rule #52 & GP 3/7/10% & Rule #26
  const p5Bad = gate.auditBusinessTruthfulness(
    [{
      rel: 'app/(merchant)/orders.tsx',
      src: `const gp = settings.gp_percent ?? 5;\nconst w = star === 5 ? '100%' : '0%';`,
    }],
    { rule26Sql: 'CREATE FUNCTION x()', activeJobSrc: 'banCustomerPhone()' }
  );
  assert.ok(p5Bad.some((e) => e.includes('?? 5')), 'Pillar 5 must catch gp_percent ?? 5');
  assert.ok(p5Bad.some((e) => e.includes('100% 5-star')), 'Pillar 5 must catch fake 100% 5-star bar');
  assert.ok(p5Bad.some((e) => e.includes('Rule #26 3-consecutive')), 'Pillar 5 must check Rule #26 SQL');
  assert.ok(p5Bad.some((e) => e.includes('claimRes.phone_banned === true')), 'Pillar 5 must check active-job guard');
  console.log('PASS [5/6]: Negative test — Rule #52, GP 3/7/10%, and Rule #26 guards catch violations');

  // Negative Test 6 — Route Target Integrity
  const p6Bad = gate.auditRouteTargets(
    [{
      rel: 'app/(customer)/index.tsx',
      src: `router.push('/(admin)/does-not-exist');`,
    }],
    new Set(['/(customer)', '/'])
  );
  assert.ok(p6Bad.some((e) => e.includes('/(admin)/does-not-exist')), 'Pillar 6 must catch broken route target');
  console.log('PASS [6/6]: Negative test — Route target guard catches broken routes');

  console.log('=== ALL 6/6 v7.92 QA GATE NEGATIVE UNIT TESTS PASSED ===');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
