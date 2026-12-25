/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`PASS [${passed + failed}]: ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL [${passed + failed}]: ${label}`);
  }
}

function readRel(relPath) {
  const full = path.join(__dirname, relPath);
  if (!fs.existsSync(full)) return '';
  return fs.readFileSync(full, 'utf8');
}

function loadTsModule(relPath, mockMap = {}) {
  const src = readRel(relPath);
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mockMap, id)) {
      return mockMap[id];
    }
    throw new Error(`Unexpected require: ${id}`);
  };
  const fn = vm.runInNewContext(
    `(function(require, module, exports) {\n${transpiled}\n})`,
    { console, Date, Math, Set, Map, Promise }
  );
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

console.log('=== DUMRI v7.47 Smart Wave Rider Dispatch (2-Wave Radius + Performance + Low-End Device Shield) ===');

const migPath = 'supabase/migrations/20261225090000_v747_smart_wave_rider_dispatch.sql';
const sql = readRel(migPath);
const gpsPolicySrc = readRel('src/utils/gpsTrackingPolicy.ts');
const riderHomeSrc = readRel('app/(rider)/index.tsx');
const laundrySvcSrc = readRel('src/services/laundryService.ts');

// 1. Migration existence, denormalized rider GPS cache & partial indexes
assert(
  sql.length > 5000 &&
    sql.includes('ADD COLUMN IF NOT EXISTS last_lat') &&
    sql.includes('ADD COLUMN IF NOT EXISTS last_lng') &&
    sql.includes('ADD COLUMN IF NOT EXISTS last_location_at') &&
    sql.includes('trg_sync_rider_last_location') &&
    sql.includes('idx_rider_profiles_online_dispatch') &&
    sql.includes('idx_orders_pending_wave2_dispatch') &&
    !sql.includes('DROP' + ' POLICY'),
  'Migration adds denormalized last_lat/last_lng/last_location_at cache, sync trigger, and RAM partial indexes'
);

// 2. Wave 1 (20s, <= 3 km, Top 5) & Wave 2 (<= 15 km + stale-GPS >15m local district fallback)
assert(
  sql.includes('ADD COLUMN IF NOT EXISTS rider_wave1_started_at') &&
    sql.includes('ADD COLUMN IF NOT EXISTS rider_wave2_at') &&
    sql.includes('ADD COLUMN IF NOT EXISTS rider_wave2_notified') &&
    sql.includes('ADD COLUMN IF NOT EXISTS rider_wave1_rider_ids') &&
    sql.includes("interval '20 seconds'") &&
    sql.includes('<= 3.0') &&
    sql.includes('LIMIT 5') &&
    sql.includes('<= 15.0') &&
    sql.includes("interval '15 minutes'"),
  'SQL enforces Wave 1 (20s, <= 3 km, Top 5) and Wave 2 (<= 15 km + >15 min stale-GPS local district fallback)'
);

// 3. Fixes all 4 dispatch flaws: distance ordering (no ORDER BY u.id LIMIT 30), laundry workload < 3, no cash push on shortfall
assert(
  sql.includes('fn_rider_total_active_workload') &&
    sql.includes('fn_dispatch_order_smart_wave') &&
    sql.includes('fn_dispatch_rider_wave2_expansions') &&
    !sql.includes('ORDER BY u.id ASC\n      LIMIT 30') &&
    sql.includes('effective_available_credit') &&
    sql.includes('fn_required_rider_cash_credit'),
  'Dispatch sorts by nearest distance, counts orders + laundry_orders < 3, and suppresses cash push when credit insufficient'
);

// 4. Server-side enforcement in fn_rider_available_jobs_v2 & fn_rider_available_jobs + fn_rider_accept_job + privilege lockdown
assert(
  sql.includes('CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs_v2()') &&
    sql.includes('CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs()') &&
    !sql.includes('DROP FUNCTION') &&
    sql.includes('rider_to_shop_km') &&
    sql.includes('dispatch_wave') &&
    sql.includes('wave2_opens_at') &&
    sql.includes('fn_rider_accept_job') &&
    sql.includes('rider_wave1_rider_ids') &&
    sql.includes('REVOKE ALL ON FUNCTION public.fn_rider_available_jobs_v2() FROM PUBLIC, anon;') &&
    sql.includes('REVOKE ALL ON FUNCTION public.fn_rider_available_jobs() FROM PUBLIC, anon;') &&
    sql.includes('REVOKE ALL ON FUNCTION public.fn_dispatch_order_smart_wave') &&
    sql.includes('REVOKE ALL ON FUNCTION public.fn_dispatch_rider_wave2_expansions'),
  'fn_rider_available_jobs_v2 & fn_rider_accept_job enforce Wave-1/Wave-2 radius + nearest-first sort + strict anon revoke'
);

// 5. Cron Wave-2 10-second expander + laundry distance-sorted dispatch
assert(
  sql.includes('dumri-rider-wave2-dispatch-10s') &&
    sql.includes("'10 seconds'") &&
    sql.includes('fn_laundry_notify_online_motorcycle_riders') &&
    sql.includes('fn_laundry_open_rider_legs'),
  'pg_cron 10s Wave-2 expander scheduled and 2-leg laundry dispatch upgraded to distance-sorted <= 15 km local radius'
);

// 6. GPS tracking policy keeps active idle riders fresh (< 15 min) for Wave-1 eligibility
assert(
  gpsPolicySrc.includes('ONLINE_IDLE: 12') && gpsPolicySrc.includes('ONLINE_BACKGROUND: 15'),
  'gpsTrackingPolicy keeps active online rider GPS fresh every 12m (15m background) for Wave-1 <= 15m window'
);

if (gpsPolicySrc.includes('ONLINE_IDLE: 12')) {
  const gpsMod = loadTsModule('src/utils/gpsTrackingPolicy.ts');
  const idleSched = gpsMod.resolveRiderGpsSchedule({ isOnline: true, jobPhase: 'idle', appState: 'active' });
  const bgSched = gpsMod.resolveRiderGpsSchedule({ isOnline: true, jobPhase: 'idle', appState: 'background' });
  const offSched = gpsMod.resolveRiderGpsSchedule({ isOnline: false, jobPhase: 'idle', appState: 'active' });
  assert(
    idleSched.intervalMinutes === 12 &&
      bgSched.intervalMinutes === 15 &&
      offSched.intervalMinutes === 0 &&
      offSched.intervalMs === null,
    'Runtime gpsTrackingPolicy resolves 12m idle, 15m background, and 0% tracking when offline'
  );
} else {
  assert(false, 'Runtime gpsTrackingPolicy resolves 12m idle, 15m background, and 0% tracking when offline');
}

// 7. Rider Home Screen optimizations for low-end phones + nearest-shop-first sorting + Wave-1 badge
assert(
  /useOrderRealtime\(\{\s*riderId:\s*riderId\s*\|\|\s*undefined/.test(riderHomeSrc) &&
    riderHomeSrc.includes("supabase.rpc('fn_rider_available_jobs_v2')") &&
    riderHomeSrc.includes('subscribeToUserNotifications') &&
    riderHomeSrc.includes('dispatch_wave') &&
    riderHomeSrc.includes('สิทธิ์ใกล้ร้าน') &&
    riderHomeSrc.includes('aDist - bDist'),
  'Rider Home filters orders WebSocket by riderId, calls fn_rider_available_jobs_v2, sorts nearest-first, and shows Wave-1 badge'
);

// 8. LaundryService uses fn_laundry_open_rider_legs RPC with clean fallback
assert(
  laundrySvcSrc.includes('fn_laundry_open_rider_legs'),
  'LaundryService.listOpenRiderLegJobs uses server-filtered fn_laundry_open_rider_legs RPC'
);

// 9. SpannerCG code graph index enabled + npm graph scripts + git auto-sync hooks wired
const pkgSrc = readRel('package.json');
assert(
  pkgSrc.includes('"graph:index": "spannercg index ."') &&
    pkgSrc.includes('"graph:sync": "spannercg sync ."') &&
    pkgSrc.includes('"graph:status": "spannercg status ."') &&
    fs.existsSync(path.join(__dirname, '.spannercg', 'spannercg.db')) &&
    fs.existsSync(path.join(__dirname, '.git', 'hooks', 'post-commit')) &&
    fs.existsSync(path.join(__dirname, '.git', 'hooks', 'post-merge')),
  'SpannerCG code graph index enabled with graph:index/graph:sync scripts and Git auto-sync hooks'
);

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
