#!/usr/bin/env node
/**
 * DUMRI Unified Pre-Release Verification Runner
 * Runs TypeScript typecheck (`npx tsc --noEmit`) + every `test_v7*.js` suite in sorted order.
 * Exits non-zero immediately if any check fails.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

console.log('=== DUMRI Unified Verification Suite (Rule #55 Cross-System Gate) ===');
console.log('[1/2] Running TypeScript typecheck (npx tsc --noEmit)...');

const tscRes =
  process.platform === 'win32'
    ? spawnSync('npx tsc --noEmit', { cwd: ROOT, stdio: 'inherit', shell: true })
    : spawnSync('npx', ['tsc', '--noEmit'], { cwd: ROOT, stdio: 'inherit', shell: false });

if (tscRes.status !== 0) {
  console.error('FAILED: TypeScript typecheck failed.');
  process.exit(tscRes.status ?? 1);
}
console.log('PASS: TypeScript typecheck (0 errors)\n');

const testFiles = fs
  .readdirSync(ROOT)
  .filter((name) => /^test_v[78].*\.js$/.test(name))
  .sort();

console.log(`[2/3] Running ${testFiles.length} test suites...`);
let passed = 0;

for (const file of testFiles) {
  console.log(`\n--- RUN ${file} ---`);
  const res = spawnSync(process.execPath, [path.join(ROOT, file)], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.error(`\nFAILED: ${file} exited with code ${res.status ?? 1}`);
    process.exit(res.status ?? 1);
  }
  passed += 1;
}

console.log('\n[3/3] Running Permanent 6-Pillar QA Invariants Gate (scripts/qa-invariants-gate.mjs)...');
const qaRes = spawnSync(process.execPath, [path.join(ROOT, 'scripts/qa-invariants-gate.mjs')], {
  cwd: ROOT,
  stdio: 'inherit',
});
if (qaRes.status !== 0) {
  console.error(`\nFAILED: qa-invariants-gate.mjs exited with code ${qaRes.status ?? 1}`);
  process.exit(qaRes.status ?? 1);
}

console.log(`\n=== ALL ${passed}/${testFiles.length} TEST SUITES + 6/6 QA PILLARS PASSED + TypeScript 0 errors ===`);
