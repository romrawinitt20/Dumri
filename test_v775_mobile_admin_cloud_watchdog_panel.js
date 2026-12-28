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

const migSql = read('supabase/migrations/20261228233000_v775_mobile_watchdog_trigger_and_suspend_actions.sql');
const svcSrc = read('src/services/cloudWatchdogService.ts');
const adminIdx = read('app/(admin)/index.tsx');
const pkg = JSON.parse(read('package.json'));

test('1. v775 SQL migration enforces Super Admin RBAC, REVOKE PUBLIC/anon, 10s throttle & audit logs', () => {
  for (const fn of [
    'fn_admin_get_cloud_watchdog_status',
    'fn_admin_trigger_cloud_watchdog_now',
    'fn_admin_resolve_watchdog_suspended_user',
  ]) {
    const re = new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\s*\\([^;]*FROM\\s+PUBLIC,\\s*anon`, 'i');
    assert(re.test(migSql), `Missing REVOKE FROM PUBLIC, anon on public.${fn}`);
  }
  assert(
    migSql.includes("interval '10 seconds'") && migSql.includes("'throttled'"),
    'Missing 10s anti-spam throttle on manual trigger'
  );
  assert(
    migSql.includes("v_user.role = 'admin'::public.user_role"),
    'Missing admin self-protection guard in resolver'
  );
  assert(
    migSql.includes("'WATCHDOG_ADMIN_RESTORE_USER'") &&
      migSql.includes("'WATCHDOG_ADMIN_BAN_USER'") &&
      migSql.includes("DELETE FROM public.security_rate_limit_blocks"),
    'Missing audit log actions or burst-window reset on restore'
  );
});

test('2. cloudWatchdogService.ts wraps all 3 RPCs cleanly with zero retired HQ refs', () => {
  assert(svcSrc.includes("'fn_admin_get_cloud_watchdog_status'"), 'Missing getStatus RPC');
  assert(svcSrc.includes("'fn_admin_trigger_cloud_watchdog_now'"), 'Missing triggerNow RPC');
  assert(svcSrc.includes("'fn_admin_resolve_watchdog_suspended_user'"), 'Missing resolveSuspendedUser RPC');
  assert(!/hq_|cloudAutonomousClient/i.test(svcSrc), 'Retired Dumri HQ ref found (Rule #52)');
  assert(!/service_role|SUPABASE_SERVICE_ROLE/i.test(svcSrc), 'Service role secret leaked in client service');
});

test('3. app/(admin)/index.tsx gates Watchdog strip/modal strictly to Super Admin with mutex & zero nested modals', () => {
  assert(adminIdx.includes('const watchdogActionLockRef = useRef(false);'), 'Missing watchdogActionLockRef mutex');
  assert(adminIdx.includes('visible={showWatchdogModal && isSuperAdmin}'), 'Watchdog modal must be gated on isSuperAdmin');
  assert(adminIdx.includes('activeAdmin.sub_role === \'super_admin\'\n            ? CloudWatchdogService.getStatus()') || adminIdx.includes('CloudWatchdogService.getStatus().catch(() => null)'), 'Missing super_admin-only status fetch');
  assert(adminIdx.includes('ยอดเข้าใช้งานวันนี้') && adminIdx.includes('ยอดจบงานวันนี้') && adminIdx.includes('รายได้แพลตฟอร์มวันนี้'), 'Morning 3 KPIs disturbed');

  const wdStart = adminIdx.indexOf('visible={showWatchdogModal && isSuperAdmin}');
  assert(wdStart > 0, 'showWatchdogModal not found');
  const wdEnd = adminIdx.indexOf('</Modal>', wdStart);
  assert(wdEnd > wdStart, 'showWatchdogModal closing tag not found');
  assert(!adminIdx.slice(wdStart, wdEnd).includes('<Modal'), 'Nested <Modal> inside showWatchdogModal!');
});

test('4. package.json stays locked at exact 33 dependencies for OTA compatibility', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

if (!process.exitCode) {
  console.log(`\n🎉 test_v775_mobile_admin_cloud_watchdog_panel: ${passed}/4 ALL PASS`);
}
