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
  .filter((name) => /^test_v7.*\.js$/.test(name))
  .sort();

console.log(`[2/2] Running ${testFiles.length} test suites...`);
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

console.log(`\n=== ALL ${passed}/${testFiles.length} TEST SUITES PASSED + TypeScript 0 errors ===`);
