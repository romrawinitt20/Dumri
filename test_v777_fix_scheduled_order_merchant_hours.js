#!/usr/bin/env node
/**
 * DUMRI v7.77 Verification Suite
 * Hotfix: `record "m" has no field "open_time"` in public.fn_place_food_order_v2
 *
 * Tests:
 *  1. Migration eliminates broken m.open_time / m.close_time references and queries public.merchant_hours
 *  2. Scheduled validation covers day-off, 55-min lead time, past closing time, overnight, 24h, and 08:00-21:00 fallback
 *  3. Cross-feature security invariants (REVOKE PUBLIC/anon, AND NOT v_is_scheduled, 500 THB cash cap, promo guard, auditSqlMigrationContent)
 *  4. OTA lock: package.json remains at exactly 33 dependencies
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditSqlMigrationContent } from './scripts/security-gate.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIGRATION_FILE = '20261229080000_v777_fix_scheduled_order_merchant_hours_sql.sql';
const migrationPath = path.join(__dirname, 'supabase', 'migrations', MIGRATION_FILE);
const sql = fs.readFileSync(migrationPath, 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const schedClientSrc = fs.readFileSync(path.join(__dirname, 'src', 'utils', 'scheduledOrder.ts'), 'utf8');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}/4] ${name}`);
}

check('No broken m.open_time / m.close_time & reads public.merchant_hours', () => {
  const codeOnly = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.ok(!/\bm\.open_time\b/i.test(codeOnly), 'Must not reference m.open_time');
  assert.ok(!/\bm\.close_time\b/i.test(codeOnly), 'Must not reference m.close_time');
  assert.match(codeOnly, /FROM\s+public\.merchant_hours\s+mh/i, 'Must query public.merchant_hours');
  assert.match(codeOnly, /mh\.merchant_id\s*=\s*p_merchant_id/i, 'Must filter by p_merchant_id');
  assert.match(codeOnly, /mh\.weekday\s*=\s*v_sched_dow/i, 'Must filter by Bangkok weekday');
  assert.match(codeOnly, /timezone\('Asia\/Bangkok',\s*p_scheduled_for\)/i, 'Must evaluate schedule in Asia/Bangkok');
});

check('Handles 55m lead time, past-close, day-off, overnight, 24h & default 08:00-21:00 parity', () => {
  assert.match(sql, /NOT\s+COALESCE\(v_mh_is_open,\s*true\)/i, 'Must guard day-off rows');
  assert.match(sql, /v_open_min\s*=\s*v_close_min/i, 'Must allow 24h shops');
  assert.match(sql, /v_sched_min\s*<\s*\(v_open_min\s*\+\s*55\)/i, 'Must enforce 55-min lead time after open');
  assert.match(sql, /v_sched_min\s*>\s*v_close_min/i, 'Must reject slots past closing time');
  assert.match(sql, /fn_eval_merchant_schedule_bkk\(p_merchant_id,\s*v_merchant_alert_at\)/i, 'Must validate alert timestamp for overnight/day-off spillover');
  assert.match(sql, /fn_eval_merchant_schedule_bkk\(p_merchant_id,\s*p_scheduled_for\s*-\s*INTERVAL\s*'1 minute'\)/i, 'Must validate pickup timestamp for overnight/day-off spillover');
  assert.match(sql, /8\s*\*\s*60\s*\+\s*55/i, 'Fallback must match 08:00 + 55m');
  assert.match(sql, /21\s*\*\s*60/i, 'Fallback must match 21:00 close');
  assert.match(schedClientSrc, /parseMinutesOfDay\(daySched\.open_time,\s*8\s*\*\s*60\)/, 'Client fallback open matches 08:00');
  assert.match(schedClientSrc, /parseMinutesOfDay\(daySched\.close_time,\s*21\s*\*\s*60\)/, 'Client fallback close matches 21:00');
});

check('Security Gate & cross-feature business invariants intact', () => {
  const gateErrors = auditSqlMigrationContent(MIGRATION_FILE, sql);
  assert.deepEqual(gateErrors, [], `Security gate violations: ${gateErrors.join('; ')}`);
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_place_food_order_v2[\s\S]*FROM\s+PUBLIC,\s*anon;/i, 'Must revoke PUBLIC and anon');
  assert.match(sql, /AND\s+NOT\s+v_is_scheduled/i, 'Must allow scheduled orders while shop is currently closed');
  assert.match(sql, /v_total\s*>\s*500/i, 'Must preserve 500 THB cash cap');
  assert.match(sql, /bp\.cash_restricted\s*=\s*true/i, 'Must preserve cash-restricted unban rule');
  assert.match(sql, /fn_deduct_menu_item_stock/i, 'Must preserve stock deduction');
  assert.match(sql, /fn_calc_merchant_promo_discount/i, 'Must preserve merchant promo calculation');
  assert.match(sql, /dumri\.allow_promo_counter_update/i, 'Must preserve promo counter guard');
  assert.match(sql, /merchant_new_order_scheduled_booked/i, 'Must preserve scheduled merchant notification');
});

check('package.json remains locked at 33 dependencies', () => {
  const depCount = Object.keys(pkg.dependencies || {}).length;
  assert.equal(depCount, 33, `Expected 33 dependencies, got ${depCount}`);
});

console.log(`\nALL ${passed}/4 v7.77 CHECKS PASSED`);
