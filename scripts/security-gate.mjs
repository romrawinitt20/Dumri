#!/usr/bin/env node
/**
 * DUMRI Mandatory 4-Pillar Automated Security & Founder-Rule Gate (v7.55)
 *
 * Designed after Stripe / Grab pre-release gates so regressions and cross-feature
 * seams are blocked BEFORE `git push` (.git/hooks/pre-push) and BEFORE every OTA update.
 *
 * Pillars:
 *  1. DB Functions Gate      : SECURITY DEFINER must revoke PUBLIC/anon; fn_admin_* must assert RBAC.
 *  2. Tables & Numeric Gate  : New tables must enable RLS; new financial NUMERIC cols must guard NaN & >= 0.
 *  3. Edge Functions Gate    : User-callable Edge Functions must check active/banned status AND rate-limit (429).
 *  4. Cross-Feature Fraud Co-Change Gate : Modifying money/bonus/discount/coin/wallet/slip/laundry code or
 *                              migrations requires adding/updating a `test_v7*.js` suite in the same round.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFounderReleaseUnlocked,
  getFounderReleaseLockStatus,
} from './founder-release-lock.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

export const ALLOWED_ANON_SECDEF = new Set(['fn_auth_login_v3', 'fn_auth_register']);

export const INTERNAL_EDGE_FUNCTIONS = new Set([
  'dumri-cfo-daily-email',
  'dumri-daily-cleanup',
  'dumri-send-push',
  'dumri-autonomous-hq',
]);

const ADMIN_RBAC_PATTERN =
  /fn_assert_admin|fn_assert_owner|fn_assert_admin_permission|fn_is_admin|fn_is_non_investor_admin|fn_has_admin_permission|fn_can_admin_read_orders|fn_can_manage_phone_bans/;

const FIN_COL_RE =
  /\b([a-z0-9_]*(?:amount|balance|fee|price|payout|discount|subtotal|total|fare)[a-z0-9_]*)\s+numeric\b/gi;

const SENSITIVE_MONEY_FILE_RE =
  /^(?:src\/services\/(?:orderService|dumriCoinService|laundryService|riderCreditWalletService|withdrawalService|platformSettingsService|slipAutoVerifyService)\.ts|src\/utils\/(?:pricing|laundryPricing)\.ts|supabase\/functions\/(?:auto-verify-slip|dumri-account-wallet)\/.*)$/;

const SENSITIVE_SQL_TABLE_RE =
  /\b(?:orders|payments|laundry_orders|rider_wallet|rider_bonus|dumri_coin|merchant_promotions|refund_requests|withdrawal_requests)\b/i;

/**
 * Strip single-line SQL comments while keeping `-- signed-ledger-delta` marker check on raw SQL.
 */
function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => {
      const idx = line.indexOf('--');
      return idx >= 0 ? line.slice(0, idx) : line;
    })
    .join('\n');
}

/**
 * Evaluates a SQL migration string against Pillar 1 (DB functions) and Pillar 2 (RLS + financial NUMERIC guards).
 * @param {string} filename
 * @param {string} rawSql
 * @param {{ enforcePillar2?: boolean }} [opts]
 * @returns {string[]} array of violation messages (empty = pass)
 */
export function auditSqlMigrationContent(filename, rawSql, opts = {}) {
  const errors = [];
  const cleanSql = stripSqlComments(rawSql);
  const enforcePillar2 = opts.enforcePillar2 !== false;
  const allowSignedDelta = /--\s*signed-ledger-delta\b/i.test(rawSql);

  // Pillar 1: SECURITY DEFINER revoke & fn_admin_* RBAC enforcement
  const fnBlocks = cleanSql.split(/(?=CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.)/i);
  for (const block of fnBlocks) {
    const fm = block.match(/^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-zA-Z0-9_]+)/i);
    if (!fm) continue;
    const fnName = fm[1];
    const fnLower = fnName.toLowerCase();

    if (/SECURITY\s+DEFINER/i.test(block) && !ALLOWED_ANON_SECDEF.has(fnLower)) {
      const revokeRe = new RegExp(
        `REVOKE\\s+(?:ALL|EXECUTE)\\s+ON\\s+FUNCTION\\s+public\\.${fnName}\\s*\\([^;]*FROM\\s+[^;]*(PUBLIC|anon)`,
        'i'
      );
      if (!revokeRe.test(cleanSql)) {
        errors.push(
          `[Pillar 1] ${filename}: SECURITY DEFINER function public.${fnName} missing REVOKE ... FROM PUBLIC/anon`
        );
      }
    }

    if (fnLower.startsWith('fn_admin_') && !ADMIN_RBAC_PATTERN.test(block)) {
      errors.push(
        `[Pillar 1] ${filename}: Admin function public.${fnName} missing explicit admin/non-investor RBAC check`
      );
    }
  }

  if (enforcePillar2) {
    // Pillar 2A: Every CREATE TABLE public.<tbl> must enable RLS in same migration
    const createTableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi;
    let tm;
    while ((tm = createTableRe.exec(cleanSql)) !== null) {
      const tbl = tm[1];
      const rlsRe = new RegExp(
        `ALTER\\s+TABLE\\s+(?:ONLY\\s+)?public\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`,
        'i'
      );
      if (!rlsRe.test(cleanSql)) {
        errors.push(
          `[Pillar 2] ${filename}: Table public.${tbl} created without ENABLE ROW LEVEL SECURITY`
        );
      }
    }

    // Pillar 2B: Every newly created/added financial NUMERIC column must guard NaN and >= 0 (unless signed-ledger-delta)
    const ddlSlices = [];
    const createTblBlockRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.[a-zA-Z0-9_]+\s*\(([\s\S]*?)\)\s*;/gi;
    let cbm;
    while ((cbm = createTblBlockRe.exec(cleanSql)) !== null) {
      ddlSlices.push(cbm[1]);
    }
    const addColRe = /ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([^,;]+(?:numeric[^,;]*))/gi;
    let acm;
    while ((acm = addColRe.exec(cleanSql)) !== null) {
      ddlSlices.push(acm[1]);
    }

    const flaggedCols = new Set();
    for (const slice of ddlSlices) {
      FIN_COL_RE.lastIndex = 0;
      let fm;
      while ((fm = FIN_COL_RE.exec(slice)) !== null) {
        const colName = fm[1];
        if (flaggedCols.has(colName.toLowerCase())) continue;
        flaggedCols.add(colName.toLowerCase());

        const hasNanGuard = new RegExp(`CHECK[\\s\\S]{0,180}\\b${colName}\\b[\\s\\S]{0,100}NaN`, 'i').test(cleanSql) ||
          new RegExp(`\\b${colName}\\b[\\s\\S]{0,60}<>\\s*'NaN'::numeric`, 'i').test(cleanSql);
        const hasNonNegGuard =
          allowSignedDelta ||
          new RegExp(`CHECK[\\s\\S]{0,180}\\b${colName}\\b[\\s\\S]{0,120}(?:>=\\s*0|>\\s*0)`, 'i').test(cleanSql) ||
          new RegExp(`\\b${colName}\\b[\\s\\S]{0,80}(?:>=\\s*0|>\\s*0)`, 'i').test(cleanSql);

        if (!hasNanGuard || !hasNonNegGuard) {
          errors.push(
            `[Pillar 2] ${filename}: Financial NUMERIC column "${colName}" missing ${
              !hasNanGuard ? 'NaN check' : ''
            }${!hasNanGuard && !hasNonNegGuard ? ' and ' : ''}${
              !hasNonNegGuard ? '>= 0 / > 0 check (or -- signed-ledger-delta)' : ''
            }`
          );
        }
      }
    }
  }

  return errors;
}

/**
 * Evaluates an Edge Function `index.ts` source string against Pillar 3.
 * @param {string} fnName
 * @param {string} src
 * @returns {string[]} array of violation messages (empty = pass)
 */
export function auditEdgeFunctionContent(fnName, src) {
  const errors = [];
  if (INTERNAL_EDGE_FUNCTIONS.has(fnName)) {
    const hasInternalGuard =
      /verifyVaultCron|verifySuperAdmin|SUPABASE_SERVICE_ROLE_KEY|retired:\s*true/i.test(src);
    if (!hasInternalGuard) {
      errors.push(`[Pillar 3] Edge Function "${fnName}" (internal) missing cron/super-admin/retired guard`);
    }
    return errors;
  }

  const hasBanOrActiveCheck =
    /status[\s\S]{0,40}!==\s*["']active["']|status\s*===\s*["'](?:banned|suspended)["']|banned|suspended/i.test(src);
  if (!hasBanOrActiveCheck) {
    errors.push(
      `[Pillar 3] Edge Function "${fnName}" missing active/banned/suspended account check`
    );
  }

  const hasRateLimitRpc = /fn_check_and_record_slip_rate_limit/.test(src);
  const hasHttp429 = /\b429\b/.test(src);
  if (!hasRateLimitRpc || !hasHttp429) {
    errors.push(
      `[Pillar 3] Edge Function "${fnName}" missing DB rate-limit (fn_check_and_record_slip_rate_limit + HTTP 429)`
    );
  }

  return errors;
}

/**
 * Evaluates changed file paths (+ optional SQL file content lookup) against Pillar 4.
 * @param {string[]} changedFiles repository-relative POSIX paths
 * @param {(relPath: string) => string} [readFileFn]
 * @returns {string[]} array of violation messages (empty = pass)
 */
export function auditSensitiveCoChangeDiff(changedFiles, readFileFn) {
  const normFiles = Array.from(
    new Set(
      (changedFiles || [])
        .map((f) => String(f || '').trim().replace(/\\/g, '/'))
        .filter(Boolean)
    )
  );
  if (normFiles.length === 0) return [];

  const hasTestSuiteChange = normFiles.some((f) => /^test_v[78].*\.js$/.test(path.basename(f)));
  const triggered = [];

  for (const rel of normFiles) {
    if (SENSITIVE_MONEY_FILE_RE.test(rel)) {
      triggered.push(rel);
      continue;
    }
    if (/^supabase\/migrations\/.*\.sql$/.test(rel)) {
      let sql = '';
      if (typeof readFileFn === 'function') {
        try {
          sql = readFileFn(rel) || '';
        } catch {}
      }
      if (!sql || SENSITIVE_SQL_TABLE_RE.test(sql)) {
        triggered.push(rel);
      }
    }
  }

  if (triggered.length > 0 && !hasTestSuiteChange) {
    return [
      `[Pillar 4] Sensitive financial/coin/bonus/slip/laundry change detected (${triggered.join(
        ', '
      )}) without an accompanying test_v7*.js cross-feature fraud simulation test in the same round!`,
    ];
  }

  return [];
}

function runGitLines(args) {
  const res = spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: false,
  });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function collectChangedFiles(isPrePush) {
  const files = new Set([
    ...runGitLines(['diff', '--name-only']),
    ...runGitLines(['diff', '--cached', '--name-only']),
  ]);

  if (isPrePush) {
    const ahead = runGitLines(['diff', '--name-only', 'origin/main..HEAD']);
    if (ahead.length > 0) {
      ahead.forEach((f) => files.add(f));
    } else {
      runGitLines(['diff', '--name-only', 'HEAD~1..HEAD']).forEach((f) => files.add(f));
    }
  }
  return Array.from(files);
}

function main() {
  const isPrePush = process.argv.includes('--pre-push');
  const requireFounderUnlock = process.argv.includes('--require-founder-unlock');
  console.log(
    `=== DUMRI 4-Pillar Automated Security Gate (v7.55${isPrePush ? ' • pre-push' : ''}${requireFounderUnlock ? ' • founder-lock' : ''}) ===`
  );

  // Pillar 0: Cryptographic Founder Release Lock (blocks unauthorized git push / OTA even via AI chat)
  const lockStatus = getFounderReleaseLockStatus();
  if (isPrePush || requireFounderUnlock) {
    try {
      const res = assertFounderReleaseUnlocked(isPrePush ? 'git push' : 'OTA publish');
      console.log(
        `PASS [Founder Lock]: ${res.status}${res.remainingMs ? ` (${Math.ceil(res.remainingMs / 60000)}m remaining)` : ''}`
      );
    } catch (err) {
      console.error(`\n${err?.message || err}`);
      process.exit(1);
    }
  } else {
    console.log(`INFO [Founder Lock]: ${lockStatus.status}`);
  }

  const violations = [];

  // Pillar 1 & 2: SQL Migrations (>= 20261226; historical replaced functions pre-20261226 verified live on Supabase)
  const migDir = path.join(ROOT, 'supabase/migrations');
  const v755MigPath = path.join(migDir, '20261226110000_v755_financial_nan_and_nonneg_guards.sql');
  if (!fs.existsSync(v755MigPath)) {
    violations.push('[Pillar 2] Missing live migration 20261226110000_v755_financial_nan_and_nonneg_guards.sql');
  }

  const migFiles = fs
    .readdirSync(migDir)
    .filter((name) => name.endsWith('.sql') && /^(\d{8})/.test(name))
    .sort();

  let p1Checked = 0;
  let p2Checked = 0;
  for (const name of migFiles) {
    const day = Number(name.slice(0, 8));
    if (day < 20261226) continue;
    const rawSql = fs.readFileSync(path.join(migDir, name), 'utf8');
    p1Checked += 1;
    p2Checked += 1;
    violations.push(...auditSqlMigrationContent(name, rawSql, { enforcePillar2: true }));
  }

  // Pillar 3: ALL Edge Functions
  const fnRoot = path.join(ROOT, 'supabase/functions');
  const fnDirs = fs
    .readdirSync(fnRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const fnName of fnDirs) {
    const entry = path.join(fnRoot, fnName, 'index.ts');
    if (!fs.existsSync(entry)) continue;
    const src = fs.readFileSync(entry, 'utf8');
    violations.push(...auditEdgeFunctionContent(fnName, src));
  }

  // Pillar 4: Cross-Feature Fraud Co-Change Gate
  const changedFiles = collectChangedFiles(isPrePush);
  violations.push(
    ...auditSensitiveCoChangeDiff(changedFiles, (rel) => {
      const full = path.join(ROOT, rel);
      return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
    })
  );

  if (violations.length > 0) {
    console.error('\n[SECURITY GATE BLOCKED] Violations detected:');
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log(
    `PASS [Pillar 1]: ${p1Checked} SQL migrations (>=20261226) checked (SECURITY DEFINER revoke + fn_admin_* RBAC)`
  );
  console.log(
    `PASS [Pillar 2]: ${p2Checked} SQL migrations (>=20261226) + v755 NaN/non-negative financial migration verified`
  );
  console.log(
    `PASS [Pillar 3]: All ${fnDirs.length} Edge Functions verified (banned/active check + DB rate-limit 429)`
  );
  console.log(
    `PASS [Pillar 4]: Cross-feature fraud test co-change gate verified (${changedFiles.length} changed file(s) inspected)`
  );

  // Chain the v7.54 Founder-Rule Gate, v7.55 Fraud Matrix & Negative-Test Suite,
  // and v7.92 Permanent 6-Pillar QA Invariants Gate
  for (const suite of [
    'test_v754_security_and_founder_rule_gate.js',
    'test_v755_4pillar_security_gate_and_fraud_matrix.js',
    'scripts/qa-invariants-gate.mjs',
  ]) {
    console.log(`\n--- Running ${suite} ---`);
    const res = spawnSync(process.execPath, [path.join(ROOT, suite)], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      console.error(`\n[SECURITY GATE BLOCKED] ${suite} failed.`);
      process.exit(res.status ?? 1);
    }
  }

  console.log('\n=== DUMRI 4-PILLAR SECURITY GATE PASSED 100% ===');
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  main();
}
