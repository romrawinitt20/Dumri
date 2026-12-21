#!/usr/bin/env node
/**
 * Deploy the 7 hardened DUMRI Edge Functions to live Supabase project `yenzejmpdxbocgqpvogu`
 * preserving exact `verify_jwt` settings.
 *
 * Prerequisite (one-time on this machine):
 *   npx supabase login
 *   (or set SUPABASE_ACCESS_TOKEN in your environment)
 *
 * Usage:
 *   node scripts/deploy-edge-functions.mjs                 # deploy all 6
 *   node scripts/deploy-edge-functions.mjs --yes           # non-interactive confirmed deploy
 *   node scripts/deploy-edge-functions.mjs sos-ai-triage   # deploy specific slug(s)
 *   node scripts/deploy-edge-functions.mjs --dry-run       # print commands without running
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const PROJECT_REF = 'yenzejmpdxbocgqpvogu';

const FUNCTIONS = [
  { slug: 'dumri-account-wallet', verifyJwt: false },
  { slug: 'dumri-admin-auth', verifyJwt: false },
  { slug: 'dumri-autonomous-hq', verifyJwt: false },
  { slug: 'dumri-pos-gateway', verifyJwt: false },
  { slug: 'auto-verify-slip', verifyJwt: false },
  { slug: 'dumri-daily-cleanup', verifyJwt: false },
  { slug: 'dumri-send-push', verifyJwt: false },
  { slug: 'dumri-promptpay-qr', verifyJwt: false },
  { slug: 'dumri-google-route', verifyJwt: false },
  { slug: 'sos-ai-triage', verifyJwt: false },
  { slug: 'dumri-cfo-daily-email', verifyJwt: false },
];

const rawArgs = process.argv.slice(2);
const dryRun = rawArgs.includes('--dry-run');
const autoYes = rawArgs.includes('--yes');
const requestedSlugs = rawArgs.filter((a) => !a.startsWith('-'));

const targets =
  requestedSlugs.length > 0
    ? FUNCTIONS.filter((f) => requestedSlugs.includes(f.slug))
    : FUNCTIONS;

if (targets.length === 0) {
  console.error(
    `No matching Edge Function slug(s): ${requestedSlugs.join(', ')}.\nValid slugs: ${FUNCTIONS.map((f) => f.slug).join(', ')}`
  );
  process.exit(1);
}

for (const fn of targets) {
  const entryPath = path.join(ROOT, 'supabase', 'functions', fn.slug, 'index.ts');
  if (!fs.existsSync(entryPath)) {
    console.error(`Missing entrypoint: ${entryPath}`);
    process.exit(1);
  }
  const size = fs.statSync(entryPath).size;
  if (size < 100) {
    console.error(`Entrypoint unexpectedly small (${size} bytes): ${entryPath}`);
    process.exit(1);
  }

  const cliArgs = [
    '--yes',
    'supabase@latest',
    'functions',
    'deploy',
    fn.slug,
    '--project-ref',
    PROJECT_REF,
  ];
  if (!fn.verifyJwt) {
    cliArgs.push('--no-verify-jwt');
  }
  if (autoYes) {
    cliArgs.push('--yes');
  }

  const cmdPreview = `npx ${cliArgs.join(' ')}`;
  if (dryRun) {
    console.log(`[dry-run] (${size} B, verify_jwt=${fn.verifyJwt}) ${cmdPreview}`);
    continue;
  }

  console.log(`\n==> Deploying ${fn.slug} (${size} B, verify_jwt=${fn.verifyJwt})...`);
  const result = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', cliArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  if (result.status !== 0) {
    console.error(`\nFAILED deploying ${fn.slug} (exit ${result.status ?? 'unknown'}).`);
    process.exit(result.status || 1);
  }
}

console.log(
  dryRun
    ? `\nDry-run OK: ${targets.length} Edge Function(s) validated.`
    : `\nSuccessfully deployed ${targets.length} Edge Function(s) to ${PROJECT_REF}.`
);
