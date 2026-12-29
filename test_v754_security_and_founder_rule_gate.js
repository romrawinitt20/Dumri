const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function walk(dir, exts, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (['node_modules', '.git', 'dist', '.expo', '.spannercg'].includes(ent.name)) continue;
      walk(full, exts, acc);
    } else if (exts.test(ent.name)) {
      acc.push(full);
    }
  }
  return acc;
}

console.log('=== Running v7.54 Cross-System Security & Founder-Rule Invariant Gate ===');

const codeFiles = [
  ...walk(path.join(ROOT, 'app'), /\.(ts|tsx)$/),
  ...walk(path.join(ROOT, 'src'), /\.(ts|tsx)$/),
];

// 1. Founder Business & Pricing Rules Intact
const settingsSrc = read('src/services/platformSettingsService.ts');
const expectedDefaults = [
  /gp_percent:\s*3\b/,
  /gp_tier_1_percent:\s*3\b/,
  /gp_tier_2_percent:\s*7\b/,
  /gp_tier_3_percent:\s*10\b/,
  /customer_fee_amount:\s*2\b/,
  /merchant_flat_fee:\s*2\b/,
  /ride_bike_base_fare:\s*20\b/,
  /ride_bike_km_rate:\s*5\b/,
  /ride_car_base_fare:\s*35\b/,
  /ride_car_km_rate:\s*10\b/,
  /laundry_wash_dry_fee:\s*25\b/,
  /laundry_wash_dry_fold_fee:\s*35\b/,
  /laundry_platform_fee:\s*2\b/,
  /laundry_overweight_per_kg:\s*5\b/,
];
for (const re of expectedDefaults) {
  assert.ok(re.test(settingsSrc), `DEFAULT_PLATFORM_SETTINGS violated Founder rule: ${re}`);
}

const pricingSrc = read('src/utils/pricing.ts');
assert.ok(
  pricingSrc.includes('baseFare: 15') && pricingSrc.includes('if (d <= 1.0) {\n    return 15;') ||
    pricingSrc.includes('if (d <= 1.0) {\r\n    return 15;'),
  'pricing.ts must preserve 15 THB base food delivery fee'
);
assert.ok(pricingSrc.includes('CUSTOMER_PLATFORM_FEE = 2'), 'pricing.ts must preserve 2 THB customer fee constant');

const orderSvcSrc = read('src/services/orderService.ts');
assert.ok(
  orderSvcSrc.includes("effectiveMethod === 'cash' && netTotalAmount > 500"),
  'orderService.ts must preserve 500 THB COD limit for food delivery'
);

const coinSvcSrc = read('src/services/dumriCoinService.ts');
assert.ok(
  coinSvcSrc.includes('MAX_SYSTEM_DUMRI_COINS = 1_000_000'),
  'dumriCoinService.ts must preserve 1,000,000 DUMRI Coin cap'
);
for (const coinUiRel of [
  'app/(customer)/index.tsx',
  'app/(customer)/profile.tsx',
  'src/services/dumriCoinService.ts',
]) {
  const uiSrc = read(coinUiRel);
  const coinLines = uiSrc.split(/\r?\n/).filter((l) => /coin|เหรียญดำริ|dumri\s*coin/i.test(l));
  for (const line of coinLines) {
    assert.ok(
      !line.includes('หุ้น') || /ไม่.*หุ้น/.test(line),
      `${coinUiRel} must NEVER claim DUMRI Coin is equity/stock ("หุ้น"): ${line.trim()}`
    );
  }
}

const walletFnSrc = read('supabase/functions/dumri-account-wallet/index.ts');
assert.ok(
  walletFnSrc.includes('defaultNegativeLimit: 0') && walletFnSrc.includes('trustedNegativeLimit: 0'),
  'dumri-account-wallet must preserve 100% Prepaid rider wallet (0 THB emergency negative credit)'
);
console.log('PASS [1/8]: Founder business, pricing, 500 THB COD, 1M Coin & Prepaid Rider rules intact');

// 2. Retired Dumri HQ Stay-Dead Guard (Rule #52)
const retiredHqFiles = [
  'app/(admin)/hq.tsx',
  'src/components/DumriHQLiveCommandCenter.tsx',
  'src/components/DumriOffice25DRpgView.tsx',
  'src/components/ExecutiveVoiceChatView.tsx',
  'src/utils/dumriOfficeEngine.ts',
  'src/services/productionAutonomousEnterpriseDaemon.ts',
  'src/services/autonomousWorkerEngine.ts',
  'src/services/ceoRealCommandEngine.ts',
  'src/services/dailyWorkReportService.ts',
  'src/services/departmentLearningService.ts',
  'src/services/executiveVoiceChatService.ts',
  'src/services/cloudAutonomousClient.ts',
  'src/assets/dumri-hq-office-25d.jpg',
  'src/assets/dumri-hq-office.jpg',
];
for (const rel of retiredHqFiles) {
  assert.strictEqual(exists(rel), false, `Retired Dumri HQ file resurrected: ${rel}`);
}
const forbiddenHqRefs = [
  'cloudAutonomousClient',
  'ceoRealCommandEngine',
  'productionAutonomousEnterpriseDaemon',
  '/(admin)/hq',
];
for (const f of codeFiles) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const src = fs.readFileSync(f, 'utf8');
  for (const ref of forbiddenHqRefs) {
    if (rel === 'src/utils/adminRoleGuard.ts' && ref === '/(admin)/hq') continue;
    assert.ok(!src.includes(ref), `Forbidden retired HQ reference "${ref}" found in ${rel}`);
  }
}
console.log('PASS [2/8]: Retired Dumri HQ stays completely removed (Rule #52)');

// 2b. Retired standalone Mart Stay-Dead Guard (v7.80)
for (const rel of [
  'app/mart.tsx',
  'src/utils/martPlacesHelper.ts',
  'src/utils/martItemSearch.ts',
]) {
  assert.strictEqual(exists(rel), false, `Retired Mart file resurrected: ${rel}`);
}
for (const f of codeFiles) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const src = fs.readFileSync(f, 'utf8');
  assert.ok(!src.includes('MART_SERVICE_ENABLED'), `Retired MART_SERVICE_ENABLED found in ${rel}`);
}

// 3. Cross-Platform iOS & Android UI Invariants (Rule #53 & Native Safety)
const rnSafeAreaViolations = [];
const rawTelViolations = [];
const nestedModalViolations = [];
const unInlinedDropdownViolations = [];
const dropdownRe = /<(CompactSelectDropdown|BankSelectDropdown|TimeSelectDropdown|PrepTimeSelectDropdown|GeoScopeSelectDropdown|ProvinceMultiSelectDropdown|DistrictMultiSelectDropdown)\b/;

for (const f of codeFiles) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const src = fs.readFileSync(f, 'utf8');

  const rnImports = src.match(/import\s*\{[^}]*\}\s*from\s*['"]react-native['"]/gs) || [];
  for (const imp of rnImports) {
    if (/\bSafeAreaView\b/.test(imp)) rnSafeAreaViolations.push(rel);
  }

  if (rel !== 'src/utils/phoneCall.ts' && /Linking\.(openURL|canOpenURL)\s*\(\s*[`'"]tel:/m.test(src)) {
    rawTelViolations.push(rel);
  }

  if (src.includes('<Modal')) {
    const lines = src.split(/\r?\n/);
    let modalDepth = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('{/*') || trimmed.startsWith('*')) continue;

      const opens = (line.match(/<Modal\b/g) || []).length;
      const selfCloses = (line.match(/<Modal\b[^>]*\/>/g) || []).length;
      const closes = (line.match(/<\/Modal>/g) || []).length;

      if (opens > selfCloses) {
        if (modalDepth > 0) nestedModalViolations.push(`${rel}:${i + 1}`);
        modalDepth += opens - selfCloses;
      }

      if (modalDepth > 0 && dropdownRe.test(line)) {
        const windowText = lines.slice(i, Math.min(lines.length, i + 25)).join('\n');
        const endIdx = windowText.indexOf('/>');
        const tagBlock = endIdx >= 0 ? windowText.slice(0, endIdx + 2) : windowText;
        if (!/\binlineMode\b/.test(tagBlock)) {
          unInlinedDropdownViolations.push(`${rel}:${i + 1}`);
        }
      }

      if (closes > 0) modalDepth = Math.max(0, modalDepth - closes);
    }
  }
}
assert.strictEqual(rnSafeAreaViolations.length, 0, `Deprecated RN SafeAreaView imports: ${rnSafeAreaViolations.join(', ')}`);
assert.strictEqual(rawTelViolations.length, 0, `Raw Linking tel: calls outside phoneCall.ts: ${rawTelViolations.join(', ')}`);
assert.strictEqual(nestedModalViolations.length, 0, `Nested <Modal> tags: ${nestedModalViolations.join(', ')}`);
assert.strictEqual(unInlinedDropdownViolations.length, 0, `Un-inlined dropdowns inside <Modal>: ${unInlinedDropdownViolations.join(', ')}`);
console.log('PASS [3/8]: iOS/Android UI invariants verified (SafeAreaView, callPhoneNumber, 0 nested Modals, 0 un-inlined dropdowns)');

// 4. Edge Functions Security, Zero Client Secrets & 4-Way Slip Anti-Replay
const secretLeaks = [];
for (const f of codeFiles) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const src = fs.readFileSync(f, 'utf8');
  if (/AIzaSy[A-Za-z0-9_-]{20,}/.test(src)) secretLeaks.push(`${rel} (Google API key)`);
  if (/SUPABASE_SERVICE_ROLE_KEY|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(src)) {
    if (/service_role/i.test(src) || /SUPABASE_SERVICE_ROLE_KEY/.test(src)) {
      secretLeaks.push(`${rel} (service_role leak)`);
    }
  }
}
assert.strictEqual(secretLeaks.length, 0, `Client secret leak detected: ${secretLeaks.join(', ')}`);

const autoSlipSrc = read('supabase/functions/auto-verify-slip/index.ts');
for (const [fnLabel, fnSrc] of [
  ['auto-verify-slip', autoSlipSrc],
  ['dumri-account-wallet', walletFnSrc],
]) {
  for (const sym of [
    'payments',
    'verified_standalone_slips',
    'rider_credit_topup_requests',
    'laundry_orders',
    'extra_charge_slip_hash',
    'fn_check_and_record_slip_rate_limit',
  ]) {
    assert.ok(fnSrc.includes(sym), `${fnLabel} missing 4-way slip anti-replay / rate-limit guard: ${sym}`);
  }
}

const fnDirs = fs
  .readdirSync(path.join(ROOT, 'supabase/functions'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
const authCheckRe = /auth\.getUser|verifyCaller|verifyVaultCron|verifySuperAdmin|x-dumri-cron-key|webhook_secret|hmac|isVerifiedSuperAdmin/i;
for (const fnName of fnDirs) {
  const entry = path.join(ROOT, 'supabase/functions', fnName, 'index.ts');
  if (!fs.existsSync(entry)) continue;
  const fnSrc = fs.readFileSync(entry, 'utf8');
  assert.ok(authCheckRe.test(fnSrc), `Edge Function "${fnName}" lacks explicit caller/cron/webhook authentication check`);
}
console.log(`PASS [4/8]: Zero client secrets, 4-way slip anti-replay + rate-limit verified, and auth present across all ${fnDirs.length} Edge Functions`);

// 5. Future SQL Migration Hard Gate (20261226+)
const migDir = path.join(ROOT, 'supabase/migrations');
const futureMigrations = fs
  .readdirSync(migDir)
  .filter((name) => {
    const m = name.match(/^(\d{8})/);
    return m && Number(m[1]) >= 20261226 && name.endsWith('.sql');
  })
  .sort();

const ALLOWED_ANON_SECDEF = new Set(['fn_auth_login_v3', 'fn_auth_register']);
for (const migName of futureMigrations) {
  const sql = fs.readFileSync(path.join(migDir, migName), 'utf8');

  const createTableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi;
  let tm;
  while ((tm = createTableRe.exec(sql)) !== null) {
    const tbl = tm[1];
    const rlsRe = new RegExp(`ALTER\\s+TABLE\\s+(?:ONLY\\s+)?public\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i');
    assert.ok(rlsRe.test(sql), `Migration ${migName} creates public.${tbl} without ENABLE ROW LEVEL SECURITY`);
  }

  const fnBlocks = sql.split(/(?=CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.)/i);
  for (const block of fnBlocks) {
    const fm = block.match(/^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-zA-Z0-9_]+)/i);
    if (!fm) continue;
    const fnName = fm[1];
    if (ALLOWED_ANON_SECDEF.has(fnName.toLowerCase())) continue;
    if (/SECURITY\s+DEFINER/i.test(block)) {
      const revokeRe = new RegExp(
        `REVOKE\\s+(?:ALL|EXECUTE)\\s+ON\\s+FUNCTION\\s+public\\.${fnName}\\s*\\([^;]*FROM\\s+[^;]*(PUBLIC|anon)`,
        'i'
      );
      assert.ok(
        revokeRe.test(sql),
        `Migration ${migName} defines SECURITY DEFINER public.${fnName} without REVOKE ... FROM PUBLIC/anon`
      );
    }
  }
}
console.log(`PASS [5/8]: SQL Migration Hard Gate verified (${futureMigrations.length} migration(s) >= 20261226)`);

// 6. Admin & Investor Fail-Closed RBAC Invariant
const guardSrc = read('src/utils/adminRoleGuard.ts');
const fnStart = guardSrc.indexOf('export function parseAdminSubRoleFailClosed');
assert.ok(fnStart >= 0, 'Missing parseAdminSubRoleFailClosed in adminRoleGuard.ts');
const fnEnd = guardSrc.indexOf('function normalizeAdminPathname', fnStart);
const fnBody = guardSrc.slice(fnStart, fnEnd > fnStart ? fnEnd : fnStart + 900);
assert.ok(
  /return\s+null\s*;/.test(fnBody) && !/:\s*['"]verifier['"]/.test(fnBody),
  'parseAdminSubRoleFailClosed must return null for unknown sub_role (fail-closed)'
);
assert.ok(
  guardSrc.includes("normalized === '/(admin)/hq' || normalized === '/hq'"),
  'adminRoleGuard.ts must explicitly block retired /(admin)/hq route'
);
console.log('PASS [6/8]: Admin & Investor fail-closed RBAC invariant verified');

// 7. OTA Native-Dependency Safety Lock
const pkg = JSON.parse(read('package.json'));
const APPROVED_DEPS = new Set([
  '@expo-google-fonts/inter',
  '@expo-google-fonts/noto-sans-thai',
  '@expo-google-fonts/prompt',
  '@expo/metro-runtime',
  '@react-native-async-storage/async-storage',
  '@supabase/supabase-js',
  'expo',
  'expo-apple-authentication',
  'expo-camera',
  'expo-constants',
  'expo-font',
  'expo-image-picker',
  'expo-linking',
  'expo-location',
  'expo-network',
  'expo-notifications',
  'expo-router',
  'expo-secure-store',
  'expo-speech',
  'expo-status-bar',
  'expo-updates',
  'expo-web-browser',
  'qrcode-terminal',
  'query-string',
  'react',
  'react-dom',
  'react-native',
  'react-native-safe-area-context',
  'react-native-screens',
  'react-native-svg',
  'react-native-web',
  'react-native-webview',
  'thai-banks-logo',
]);
const currentDeps = Object.keys(pkg.dependencies || {});
const unapproved = currentDeps.filter((d) => !APPROVED_DEPS.has(d));
assert.strictEqual(
  unapproved.length,
  0,
  `Unapproved dependency added (${unapproved.join(', ')}) — ask Founder to approve a new APK/AAB/IPA binary build before updating OTA!`
);
console.log(`PASS [7/8]: OTA native-dependency lock verified (${currentDeps.length} approved packages)`);

// 8. Always-On Workspace Rule Integrity
if (exists('AGENTS.md')) {
  const agentsSrc = read('AGENTS.md');
  for (const ruleNo of ['ข้อ 51', 'ข้อ 52', 'ข้อ 53', 'ข้อ 54', 'ข้อ 55']) {
    assert.ok(agentsSrc.includes(ruleNo), `AGENTS.md missing mandatory rule marker: ${ruleNo}`);
  }
  console.log('PASS [8/8]: AGENTS.md always-on rules verified (ข้อ 51–55 intact)');
} else {
  console.log('PASS [8/8]: AGENTS.md not present in CI checkout — skipped cleanly');
}

console.log('=== ALL 8/8 v7.54 SECURITY & FOUNDER-RULE GATE CHECKS PASSED ===');
