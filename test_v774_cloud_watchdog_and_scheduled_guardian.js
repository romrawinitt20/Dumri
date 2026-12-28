const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ PASS: ${name}`);
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n   ${err.message}`);
    process.exitCode = 1;
  }
}

const migRel = 'supabase/migrations/20261228230000_v774_cloud_watchdog_24x7_and_threat_guard.sql';
const migSql = read(migRel);
const pkg = JSON.parse(read('package.json'));

test('1. Watchdog SQL migration enables RLS on all 3 new tables and revokes PUBLIC/anon on all SECURITY DEFINER RPCs', () => {
  for (const tbl of ['security_rate_limit_blocks', 'cloud_watchdog_runs', 'security_watchdog_alerts']) {
    assert(
      migSql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`),
      `Missing table public.${tbl}`
    );
    assert(
      migSql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`),
      `RLS not enabled on public.${tbl}`
    );
  }
  for (const fn of [
    'fn_record_security_signal',
    'fn_check_and_record_slip_rate_limit',
    'fn_watchdog_emit_deduped_admin_alert',
    'fn_run_cloud_watchdog_5m',
    'fn_admin_get_cloud_watchdog_status',
  ]) {
    const re = new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\s*\\([^;]*FROM\\s+PUBLIC,\\s*anon`, 'i');
    assert(re.test(migSql), `Missing REVOKE ... FROM PUBLIC, anon on public.${fn}`);
  }
  assert(
    migSql.includes("db_size_mb <> 'NaN'::numeric AND db_size_mb >= 0") &&
      migSql.includes("storage_size_mb <> 'NaN'::numeric AND storage_size_mb >= 0"),
    'Missing NaN / non-negative guards on capacity numeric columns'
  );
});

test('2. Watchdog implements all 3 safe auto-heal rules without touching pricing, balances, or retired Dumri HQ', () => {
  assert(migSql.includes("UPDATE public.community_providers cp"), 'Missing stuck community_providers unlock');
  assert(migSql.includes("rider_wave1_started_at = now()"), 'Missing stalled bundle wave dispatch heal');
  assert(migSql.includes("UPDATE public.rider_profiles rp"), 'Missing stale ghost-online rider cleanup');
  assert(!/hq_/i.test(migSql), 'Retired Dumri HQ reference found (Rule #52)');
  assert(!/\b(gp_amount|merchant_payout|rider_payout|coin_redeemed)\s*=/i.test(migSql), 'Watchdog must never mutate money/coin balances');
});

test('3. Threat defense logs 429 rate-limit blocks, auto-suspends non-admin abusers, audits & push-alerts admins', () => {
  assert(
    migSql.includes("PERFORM public.fn_record_security_signal(\n      p_user_id,\n      'rate_limit_429'") ||
      migSql.includes("'rate_limit_429'"),
    'fn_check_and_record_slip_rate_limit must record rate_limit_429 blocks'
  );
  assert(
    migSql.includes("u.role <> 'admin'::public.user_role") &&
      migSql.includes("AND role <> 'admin'::public.user_role"),
    'Auto-suspend must strictly exclude admin accounts'
  );
  assert(
    migSql.includes("'WATCHDOG_AUTO_SUSPEND_ABUSE'") &&
      migSql.includes('INSERT INTO public.audit_logs'),
    'Auto-suspend must write immutable audit_logs entry'
  );
  assert(
    migSql.includes('public.fn_notify_active_admins(') &&
      migSql.includes('public.fn_watchdog_emit_deduped_admin_alert('),
    'Watchdog alerts must route through deduplicated fn_notify_active_admins'
  );
});

test('4. Watchdog pg_cron (*/5 * * * *) and Super Admin RBAC status RPC configured', () => {
  assert(
    migSql.includes("'dumri-cloud-watchdog-5m'") &&
      migSql.includes("'*/5 * * * *'") &&
      migSql.includes('SELECT public.fn_run_cloud_watchdog_5m();'),
    'Missing 5-minute pg_cron job schedule'
  );
  assert(
    migSql.includes('NOT public.fn_is_admin()') &&
      migSql.includes("RAISE EXCEPTION 'Unauthorized: Super Admin required'"),
    'fn_admin_get_cloud_watchdog_status missing strict Super Admin guard'
  );
});

test('5. package.json remains locked at exact 33 dependencies', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

if (!process.exitCode) {
  console.log(`\n🎉 test_v774_cloud_watchdog_and_scheduled_guardian: ${passed}/5 ALL PASS`);
}
