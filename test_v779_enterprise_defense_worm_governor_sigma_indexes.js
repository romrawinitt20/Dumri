#!/usr/bin/env node
/**
 * DUMRI v7.79 Verification Suite
 * Enterprise 4-Pillar Security & Speed Upgrade (Pure SQL — 0 OTA, 0 extra cost)
 *
 * Checks:
 *  1. Pillar 1: WORM append-only triggers, linear SHA-256 hash chain, ON DELETE SET NULL FK, 90-day CCA Sec. 26 retention
 *  2. Pillar 2: Flash Crowd & Inventory-Lock DoS Governor in BOTH fn_place_food_order_v2 & fn_place_multi_shop_food_order
 *  3. Pillar 3: Sigma S1-S5 rules in Watchdog, WORM-safe restore cutoff, S3/S4 alert-only (no auto-suspend), additive mobile status
 *  4. Pillar 4: All 12 _v779 partial & composite indexes present
 *  5. Security Gate: auditSqlMigrationContent 0 violations, REVOKE PUBLIC/anon on every SECURITY DEFINER, zero retired HQ refs
 *  6. OTA Lock: package.json remains at exact 33 dependencies
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditSqlMigrationContent } from './scripts/security-gate.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIG_NAME = '20261229090000_v779_enterprise_defense_worm_governor_sigma_indexes.sql';
const sql = fs.readFileSync(path.join(__dirname, 'supabase', 'migrations', MIG_NAME), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}/6] ${name}`);
}

check('Pillar 1: WORM triggers, SHA-256 hash-chain, 90d security log guard & 90-day retention', () => {
  assert.match(sql, /pg_catalog\.sha256\(/i, 'Must use native pg_catalog.sha256');
  assert.match(sql, /ALTER TABLE public\.audit_logs[\s\S]*ALTER COLUMN admin_id DROP NOT NULL/i, 'Must allow Watchdog NULL admin_id in audit_logs');
  assert.match(sql, /dumri_hash_chain_audit_logs/, 'Must serialize audit_logs hash-chain inserts');
  assert.match(sql, /dumri_hash_chain_admin_audit_logs/, 'Must serialize admin_audit_logs hash-chain inserts');
  assert.match(sql, /nextval\('public\.audit_logs_id_seq'::regclass\)/i, 'Must draw audit_logs ID inside advisory lock');
  assert.match(sql, /nextval\('public\.admin_audit_logs_id_seq'::regclass\)/i, 'Must draw admin_audit_logs ID inside advisory lock');
  assert.match(sql, /CREATE OR REPLACE TRIGGER trg_hash_chain_audit_logs[\s\S]*BEFORE INSERT ON public\.audit_logs/i);
  assert.match(sql, /CREATE OR REPLACE TRIGGER trg_worm_audit_logs[\s\S]*BEFORE UPDATE OR DELETE ON public\.audit_logs/i);
  assert.match(sql, /CREATE OR REPLACE TRIGGER trg_hash_chain_admin_audit_logs[\s\S]*BEFORE INSERT ON public\.admin_audit_logs/i);
  assert.match(sql, /CREATE OR REPLACE TRIGGER trg_worm_admin_audit_logs[\s\S]*BEFORE UPDATE OR DELETE ON public\.admin_audit_logs/i);
  assert.match(sql, /CREATE OR REPLACE TRIGGER trg_worm_security_rate_limit_blocks[\s\S]*BEFORE UPDATE OR DELETE ON public\.security_rate_limit_blocks/i);
  assert.match(sql, /OLD\.created_at >= now\(\) - interval '90 days'/i, '90-day WORM guard must block deleting security log rows younger than 90 days');
  assert.doesNotMatch(sql, /^\s*DROP\s+(?:TRIGGER|CONSTRAINT)\b/im, 'Must stay 100% non-destructive (no top-level DROP)');
  assert.match(sql, /DELETE FROM public\.auth_login_attempts[\s\S]*interval '90 days'/i, 'auth_login_attempts retention must be 90 days');
  assert.match(sql, /DELETE FROM public\.security_rate_limit_blocks WHERE created_at < now\(\) - interval '90 days'/i, 'security_rate_limit_blocks retention must be 90 days');
  assert.doesNotMatch(sql, /DELETE FROM public\.security_rate_limit_blocks WHERE created_at < now\(\) - interval '30 days'/i, 'Must not prune security_rate_limit_blocks after 30 days');
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.fn_verify_audit_hash_chain/i);
});

check('Pillar 2: Order burst & unpaid inventory-lock governor in both single and multi-shop RPCs', () => {
  const burstLocks = sql.match(/hashtext\('order_burst:' \|\| v_cust::text\)/g) || [];
  assert.equal(burstLocks.length, 2, 'Both food order RPCs must lock order_burst:<cust>');

  const sessionCounts = sql.match(/COUNT\(DISTINCT COALESCE\(o\.bundle_group_id, o\.id::text\)\)/g) || [];
  assert.ok(sessionCounts.length >= 5, 'Single, multi-shop, and S1 must count bundles as 1 session');

  assert.match(sql, /v_unpaid_sessions >= 3/, 'Must cap concurrent unpaid sessions at 3');
  assert.match(sql, /v_recent_order_burst >= 5/, 'Must cap burst at <5 in 2 minutes');
  // Ensure v7.77 merchant_hours fix is preserved verbatim inside fn_place_food_order_v2
  assert.match(sql, /FROM public\.merchant_hours mh/i, 'Must preserve v7.77 merchant_hours lookup');
  assert.doesNotMatch(sql, /\bm\.open_time\b/i, 'Must not regress m.open_time bug');
  assert.doesNotMatch(sql, /\bm\.close_time\b/i, 'Must not regress m.close_time bug');
});

check('Pillar 3: Sigma S1-S5 rules, WORM-safe restore cutoff & non-destructive resolver', () => {
  for (const tag of [
    'sigma_s1_inventory_dos',
    'sigma_s2_auth_bruteforce',
    'sigma_s3_wash_trading',
    'sigma_s4_subadmin_burst',
    'sigma_audit_hash_tamper',
  ]) {
    assert.ok(sql.includes(tag), `Missing Sigma rule marker: ${tag}`);
  }
  assert.match(sql, /WATCHDOG_ADMIN_RESTORE_USER/, 'Must use restore audit timestamp cutoff');
  assert.match(sql, /'hash_chain_integrity',\s*v_hash_integrity/, 'Must expose hash_chain_integrity in status RPC');
  // Ensure non-destructive restore in fn_admin_resolve_watchdog_suspended_user
  const resolverStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_admin_resolve_watchdog_suspended_user');
  const resolverEnd = sql.indexOf('$function$;', resolverStart);
  const resolverBody = sql.slice(resolverStart, resolverEnd);
  assert.doesNotMatch(resolverBody, /DELETE FROM public\.security_rate_limit_blocks/i, 'Resolver must not delete WORM security logs');

  // Ensure S3 & S4 do NOT auto-suspend merchants/riders/admins
  const s3Start = sql.indexOf('-- [SIGMA S3]');
  const s5Start = sql.indexOf('-- [SIGMA S5]');
  const s3AndS4Body = sql.slice(s3Start, s5Start);
  assert.doesNotMatch(s3AndS4Body, /UPDATE public\.users/i, 'Sigma S3/S4 must be alert-only (no auto-suspend)');
});

check('Pillar 4: All 12 _v779 partial & composite indexes exist', () => {
  const expectedIndexes = [
    'idx_orders_customer_pending_payment_v779',
    'idx_orders_active_inflight_v779',
    'idx_orders_delivered_pair_sigma_v779',
    'idx_orders_bundle_wave_heal_v779',
    'idx_payments_pending_slip_watch_v779',
    'idx_rider_topup_pending_v779',
    'idx_withdrawal_pending_v779',
    'idx_sos_incidents_open_v779',
    'idx_audit_logs_target_action_time_v779',
    'idx_audit_logs_created_v779',
    'idx_admin_audit_logs_admin_time_v779',
    'idx_auth_login_attempts_recent_fail_v779',
  ];
  for (const idx of expectedIndexes) {
    assert.ok(sql.includes(`CREATE INDEX IF NOT EXISTS ${idx}`), `Missing index ${idx}`);
  }
});

check('Security Gate: 0 violations, REVOKE PUBLIC/anon & zero retired Dumri HQ refs', () => {
  const gateErrors = auditSqlMigrationContent(MIG_NAME, sql);
  assert.deepEqual(gateErrors, [], `Security gate violations: ${gateErrors.join('; ')}`);
  assert.doesNotMatch(sql, /\bhq_[a-z_]+/i, 'Must not reference retired Dumri HQ tables (Rule #52)');
  for (const fn of [
    'fn_compute_audit_entry_hash',
    'fn_trg_audit_logs_hash_chain',
    'fn_trg_admin_audit_logs_hash_chain',
    'fn_trg_enforce_audit_worm',
    'fn_trg_enforce_90d_security_log_worm',
    'fn_verify_audit_hash_chain',
    'fn_run_daily_db_maintenance',
    'fn_admin_resolve_watchdog_suspended_user',
    'fn_place_food_order_v2',
    'fn_place_multi_shop_food_order',
    'fn_run_cloud_watchdog_5m',
    'fn_admin_get_cloud_watchdog_status',
  ]) {
    const re = new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\s*\\([^;]*FROM\\s+PUBLIC,\\s*anon`, 'i');
    assert.match(sql, re, `Missing REVOKE ... FROM PUBLIC, anon on public.${fn}`);
  }
});

check('OTA Lock: package.json stays at exact 33 dependencies', () => {
  assert.equal(Object.keys(pkg.dependencies || {}).length, 33);
});

console.log(`\nALL ${passed}/6 v7.79 CHECKS PASSED`);
