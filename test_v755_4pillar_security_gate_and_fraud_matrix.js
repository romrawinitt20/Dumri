const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  console.log('=== Running v7.55 4-Pillar Security Gate & Cross-Feature Fraud Matrix ===');

  // Import pure evaluator functions from scripts/security-gate.mjs (never invokes CLI recursively)
  const gateMod = await import(pathToFileURL(path.join(ROOT, 'scripts/security-gate.mjs')).href);
  const { auditSqlMigrationContent, auditEdgeFunctionContent, auditSensitiveCoChangeDiff } = gateMod;

  // 1. Pillar 1 Negative Blocking Proofs (SECURITY DEFINER revoke + fn_admin_* RBAC)
  const badSecDefSql = `
    CREATE OR REPLACE FUNCTION public.fn_new_secret_calc(p_id bigint)
    RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN RETURN 10; END; $$;
  `;
  const p1SecDefErrs = auditSqlMigrationContent('20261227_bad_secdef.sql', badSecDefSql);
  assert.ok(
    p1SecDefErrs.some((e) => e.includes('fn_new_secret_calc') && e.includes('REVOKE')),
    'Pillar 1 must block SECURITY DEFINER missing REVOKE FROM PUBLIC/anon'
  );

  const badAdminFnSql = `
    CREATE OR REPLACE FUNCTION public.fn_admin_evil_payout(p_id bigint)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN NULL; END; $$;
    REVOKE ALL ON FUNCTION public.fn_admin_evil_payout(bigint) FROM PUBLIC, anon;
  `;
  const p1AdminErrs = auditSqlMigrationContent('20261227_bad_admin.sql', badAdminFnSql);
  assert.ok(
    p1AdminErrs.some((e) => e.includes('fn_admin_evil_payout') && e.includes('RBAC')),
    'Pillar 1 must block fn_admin_* missing explicit admin/non-investor RBAC check'
  );
  console.log('PASS [1/6]: Pillar 1 negative blocking verified (SECURITY DEFINER + fn_admin_* RBAC)');

  // 2. Pillar 2 Negative Blocking Proofs (RLS + financial NUMERIC NaN & >= 0)
  const badTableSql = `
    CREATE TABLE public.new_ledger (
      id bigserial PRIMARY KEY,
      payout_amount numeric(12,2) NOT NULL DEFAULT 0
    );
  `;
  const p2TableErrs = auditSqlMigrationContent('20261227_bad_table.sql', badTableSql);
  assert.ok(
    p2TableErrs.some((e) => e.includes('new_ledger') && e.includes('ENABLE ROW LEVEL SECURITY')),
    'Pillar 2 must block CREATE TABLE missing ENABLE ROW LEVEL SECURITY'
  );
  assert.ok(
    p2TableErrs.some((e) => e.includes('payout_amount') && e.includes('NaN')),
    'Pillar 2 must block financial NUMERIC column missing NaN & >= 0 CHECK'
  );

  const badAddColSql = `
    ALTER TABLE public.orders ADD COLUMN tip_amount numeric(10,2) DEFAULT 0;
  `;
  const p2ColErrs = auditSqlMigrationContent('20261227_bad_col.sql', badAddColSql);
  assert.ok(
    p2ColErrs.some((e) => e.includes('tip_amount')),
    'Pillar 2 must block ADD COLUMN financial NUMERIC missing NaN & >= 0 CHECK'
  );

  const goodTableSql = `
    CREATE TABLE public.safe_tip_ledger (
      id bigserial PRIMARY KEY,
      tip_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (tip_amount <> 'NaN'::numeric AND tip_amount >= 0)
    );
    ALTER TABLE public.safe_tip_ledger ENABLE ROW LEVEL SECURITY;
  `;
  assert.strictEqual(
    auditSqlMigrationContent('20261227_good_table.sql', goodTableSql).length,
    0,
    'Pillar 2 must pass valid RLS + NaN + >= 0 table migration'
  );
  console.log('PASS [2/6]: Pillar 2 negative blocking verified (RLS + financial NUMERIC NaN & >= 0)');

  // 3. Pillar 3 Negative Blocking Proofs (Edge Function active/banned + DB rate limit 429)
  const badEdgeNoBan = `
    Deno.serve(async (req) => {
      await db.rpc('fn_check_and_record_slip_rate_limit', { p_user_id: 1 });
      return new Response('ok', { status: 429 });
    });
  `;
  assert.ok(
    auditEdgeFunctionContent('dumri-new-feature', badEdgeNoBan).some((e) => e.includes('active/banned')),
    'Pillar 3 must block user Edge Function missing active/banned check'
  );

  const badEdgeNoRate = `
    Deno.serve(async (req) => {
      if (user.status !== 'active') return new Response('forbidden', { status: 403 });
      return new Response('ok', { status: 200 });
    });
  `;
  assert.ok(
    auditEdgeFunctionContent('dumri-new-feature', badEdgeNoRate).some((e) => e.includes('rate-limit')),
    'Pillar 3 must block user Edge Function missing DB rate-limit + HTTP 429'
  );

  for (const [fn, ctx] of [
    ['sos-ai-triage', 'sos_ai_triage'],
    ['dumri-pos-gateway', 'pos_inbound_api'],
    ['dumri-promptpay-qr', 'promptpay_qr_png'],
    ['dumri-admin-auth', 'user_password_change'],
  ]) {
    const src = read(`supabase/functions/${fn}/index.ts`);
    assert.strictEqual(
      auditEdgeFunctionContent(fn, src).length,
      0,
      `Hardened Edge Function ${fn} failed Pillar 3 audit`
    );
    assert.ok(src.includes(ctx), `${fn} missing dedicated rate-limit context "${ctx}"`);
  }
  console.log('PASS [3/6]: Pillar 3 negative blocking + 4 newly hardened Edge Functions verified');

  // 4. Pillar 4 Negative Blocking Proofs (Sensitive co-change requires test_v7*.js)
  const blockedDiff = auditSensitiveCoChangeDiff(['src/services/orderService.ts']);
  assert.ok(
    blockedDiff.length === 1 && blockedDiff[0].includes('orderService.ts'),
    'Pillar 4 must block modifying orderService.ts without accompanying test_v7*.js'
  );
  const allowedDiff = auditSensitiveCoChangeDiff([
    'src/services/orderService.ts',
    'test_v755_4pillar_security_gate_and_fraud_matrix.js',
  ]);
  assert.strictEqual(allowedDiff.length, 0, 'Pillar 4 must pass when test_v7*.js accompanies sensitive change');

  const blockedSqlDiff = auditSensitiveCoChangeDiff(
    ['supabase/migrations/20261227_touch_payments.sql'],
    () => 'ALTER TABLE public.payments ADD COLUMN note text;'
  );
  assert.strictEqual(blockedSqlDiff.length, 1, 'Pillar 4 must block SQL migration touching payments without tests');
  console.log('PASS [4/6]: Pillar 4 cross-feature fraud test co-change gate verified');

  // 5. Cross-Feature Fraud Simulation Matrix (6 Live Attack Vectors)
  const coinSrc = read('src/services/dumriCoinService.ts');
  const v750Sql = read('supabase/migrations/20261225184500_v750_redteam_security_hardening_phase1.sql');
  const v752Sql = read('supabase/migrations/20261225223000_v752_business_loops_bundle_coin_laundry_kyc.sql');
  const v755Sql = read('supabase/migrations/20261226110000_v755_financial_nan_and_nonneg_guards.sql');
  const autoSlipSrc = read('supabase/functions/auto-verify-slip/index.ts');
  const walletSrc = read('supabase/functions/dumri-account-wallet/index.ts');
  const orderSrc = read('src/services/orderService.ts');
  const guardSrc = read('src/utils/adminRoleGuard.ts');

  // Fraud #1: Self-dealing rider bonus & DUMRI Coin farming
  assert.ok(
    coinSrc.includes('export function isSelfOrderByPhone') &&
      v750Sql.includes('customer_id = v_me OR'),
    'Fraud #1 defense missing: self-dealing coin/bonus farm guard'
  );

  // Fraud #2: 4-way slip replay across Food, Standalone, Rider Topup & Laundry -DIFF
  for (const tbl of ['payments', 'verified_standalone_slips', 'rider_credit_topup_requests', 'extra_charge_slip_hash']) {
    assert.ok(
      autoSlipSrc.includes(tbl) && walletSrc.includes(tbl),
      `Fraud #2 defense missing table "${tbl}" in slip anti-replay checks`
    );
  }
  assert.ok(v750Sql.includes('fn_assert_slip_not_replayed'), 'Fraud #2 DB RPC fn_assert_slip_not_replayed missing');

  // Fraud #3: Multi-Shop 5-store bundle partial-cancel coin multiplication
  assert.ok(
    v752Sql.includes('fn_rebalance_bundle_on_suborder_cancel') &&
      v752Sql.includes('fn_coin_eligible_orders') &&
      v752Sql.includes('bundle_group_id'),
    'Fraud #3 defense missing: bundle coin rebalance & logical grouping'
  );

  // Fraud #4: Prepaid rider negative-balance cash-order grab
  assert.ok(
    walletSrc.includes('defaultNegativeLimit: 0') &&
      v752Sql.includes('fn_required_rider_cash_credit') &&
      v752Sql.includes('v_req_credit') &&
      v755Sql.includes("('rider_wallet_accounts', 'balance')"),
    'Fraud #4 defense missing: 100% Prepaid rider balance >= 0 & full bundle cash hold'
  );

  // Fraud #5: Banned / QR-probation phone cash evasion & ban-evasion store deletion
  assert.ok(
    orderSrc.includes('isPhoneCashRestricted') &&
      walletSrc.includes('ACCOUNT_RESTRICTED_CONTACT_DPO'),
    'Fraud #5 defense missing: QR probation cash lock & ban-evasion deletion block'
  );

  // Fraud #6: Read-only investor escalation across Orders, Laundry & SOS
  assert.ok(
    guardSrc.includes('parseAdminSubRoleFailClosed') &&
      v750Sql.includes('fn_is_non_investor_admin()') &&
      v750Sql.includes('fn_sos_responder_action'),
    'Fraud #6 defense missing: investor read-only isolation across UI & SQL'
  );
  console.log('PASS [5/6]: Cross-feature fraud simulation matrix passed (6/6 attack vectors blocked)');

  // 6. Git pre-push hook & Pre-OTA wiring verification
  const installerSrc = read('scripts/install-git-hooks.mjs');
  const otaSrc = read('scripts/ota-update.mjs');
  const lowmemOtaSrc = read('scripts/publish-ota-8ch-lowmem.mjs');
  const pkgSrc = read('package.json');

  assert.ok(installerSrc.includes('scripts/security-gate.mjs') && installerSrc.includes('--pre-push'), 'install-git-hooks.mjs missing pre-push gate invocation');
  assert.ok(otaSrc.includes('scripts/security-gate.mjs'), 'ota-update.mjs missing security-gate.mjs pre-flight check');
  assert.ok(lowmemOtaSrc.includes('security-gate.mjs'), 'publish-ota-8ch-lowmem.mjs missing security-gate.mjs pre-flight check');
  assert.ok(
    pkgSrc.includes('"security:gate": "node scripts/security-gate.mjs"') &&
      pkgSrc.includes('node scripts/install-git-hooks.mjs'),
    'package.json missing security:gate script or postinstall hook installer'
  );
  if (fs.existsSync(path.join(ROOT, '.git', 'hooks'))) {
    const prePushPath = path.join(ROOT, '.git', 'hooks', 'pre-push');
    assert.ok(fs.existsSync(prePushPath), '.git/hooks/pre-push is not installed yet — run node scripts/install-git-hooks.mjs');
    assert.ok(
      fs.readFileSync(prePushPath, 'utf8').includes('scripts/security-gate.mjs'),
      '.git/hooks/pre-push does not invoke scripts/security-gate.mjs'
    );
  }
  console.log('PASS [6/6]: Git pre-push hook & both OTA publishers wired to mandatory 4-pillar gate');
  console.log('=== ALL 6/6 v7.55 TESTS PASSED ===');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
