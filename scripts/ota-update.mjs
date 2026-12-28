#!/usr/bin/env node
/**
 * DUMRI Strict Variant-Isolated EAS OTA Update Publisher
 *
 * Prevents cross-app JS bundle contamination across all 4 standalone DUMRI apps:
 *  - customer -> channel: preview-customer / production-customer (runtimeVersion: 1.0.0-customer)
 *  - rider    -> channel: preview-rider    / production-rider    (runtimeVersion: 1.0.0-rider)
 *  - merchant -> channel: preview-merchant / production-merchant (runtimeVersion: 1.0.0-merchant)
 *  - admin    -> channel: preview-admin    / production-admin (runtimeVersion: 1.0.0-admin)
 */

import { spawnSync } from 'node:child_process';
import { assertFounderReleaseUnlocked } from './founder-release-lock.mjs';

const CHANNEL_MAP = {
  preview: {
    customer: 'preview-customer',
    rider: 'preview-rider',
    merchant: 'preview-merchant',
    admin: 'preview-admin',
  },
  production: {
    customer: 'production-customer',
    rider: 'production-rider',
    merchant: 'production-merchant',
    admin: 'production-admin',
  },
};

function printUsage(exitCode = 1) {
  console.error(`
Usage:
  node scripts/ota-update.mjs <customer|rider|merchant|admin|all> [--env preview|production] [--message "..."] [--dry-run] [--skip-gate]

Examples:
  npm run ota:customer -- --message "Fix laundry slip preview"
  npm run ota:all -- --message "Hotfix pricing table"
  node scripts/ota-update.mjs merchant --env production --message "v1.0.0 hotfix" --dry-run
`);
  process.exit(exitCode);
}

const rawArgs = process.argv.slice(2);
if (rawArgs.length === 0 || rawArgs.includes('--help') || rawArgs.includes('-h')) {
  printUsage(0);
}

let target = '';
let envName = 'preview';
let customMessage = '';
let dryRun = false;
let skipGate = false;

for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i];
  if (arg === '--dry-run') {
    dryRun = true;
  } else if (arg === '--skip-gate') {
    skipGate = true;
  } else if (arg === '--env') {
    envName = String(rawArgs[++i] || '').trim().toLowerCase();
  } else if (arg.startsWith('--env=')) {
    envName = arg.slice('--env='.length).trim().toLowerCase();
  } else if (arg === '--message' || arg === '-m') {
    customMessage = String(rawArgs[++i] || '').trim();
  } else if (arg.startsWith('--message=')) {
    customMessage = arg.slice('--message='.length).trim();
  } else if (!arg.startsWith('-') && !target) {
    target = arg.trim().toLowerCase();
  } else {
    console.error(`Unknown or duplicate argument: ${arg}`);
    printUsage(1);
  }
}

if (!CHANNEL_MAP[envName]) {
  console.error(`Invalid --env "${envName}". Allowed: preview, production`);
  process.exit(1);
}

const envChannels = CHANNEL_MAP[envName];
const validTargets = new Set([...Object.keys(CHANNEL_MAP.preview), 'all']);
if (!target || !validTargets.has(target)) {
  console.error(`Invalid variant "${target}". Allowed: customer, rider, merchant, admin, all`);
  printUsage(1);
}

const variantsToPublish = target === 'all' ? Object.keys(envChannels) : [target];

if (!dryRun) {
  // Always enforce Founder Release Lock unconditionally (even when --skip-gate is passed!)
  try {
    assertFounderReleaseUnlocked('EAS OTA Publish');
  } catch (err) {
    console.error(`\n${err?.message || err}`);
    process.exit(1);
  }
}

if (!dryRun && !skipGate) {
  console.log('\n[DUMRI OTA] Running mandatory 4-Pillar Security & Founder-Rule Gate (scripts/security-gate.mjs)...');
  const gateRes = spawnSync(process.execPath, ['scripts/security-gate.mjs', '--require-founder-unlock'], {
    stdio: 'inherit',
  });
  if (gateRes.status !== 0) {
    console.error(
      '\n[DUMRI OTA] BLOCKED: 4-Pillar Security & Founder-Rule Gate failed. Fix violations or escalate Rule conflicts to Founder before publishing OTA.'
    );
    process.exit(1);
  }
}

for (const variant of variantsToPublish) {
  const channel = envChannels[variant];
  if (!channel) {
    console.error(
      `Blocked: variant "${variant}" has no EAS update channel in "${envName}" environment.`
    );
    process.exit(1);
  }

  const runtimeVersion = `1.0.0-${variant}`;
  const message = customMessage || `DUMRI OTA update (${variant} -> ${channel})`;
  const easArgs = [
    'update',
    '--channel',
    channel,
    '--environment',
    envName,
    '--message',
    message,
    '--non-interactive',
  ];

  console.log(
    `\n[DUMRI OTA] variant=${variant} | env=${envName} | channel=${channel} | runtimeVersion=${runtimeVersion}`
  );
  console.log(`[DUMRI OTA] cmd: eas ${easArgs.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`);

  if (dryRun) {
    console.log(
      `[DUMRI OTA][DRY-RUN] env: APP_VARIANT=${variant} EXPO_PUBLIC_APP_VARIANT=${variant}`
    );
    continue;
  }

  const spawnEnv = {
    ...process.env,
    APP_VARIANT: variant,
    EXPO_PUBLIC_APP_VARIANT: variant,
  };
  const result =
    process.platform === 'win32'
      ? spawnSync(
          [
            'eas.cmd',
            ...easArgs.map((a) => (/[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)),
          ].join(' '),
          {
            stdio: 'inherit',
            shell: true,
            env: spawnEnv,
          }
        )
      : spawnSync('eas', easArgs, {
          stdio: 'inherit',
          shell: false,
          env: spawnEnv,
        });

  if (result.error) {
    console.error('[DUMRI OTA] Failed to launch EAS CLI:', result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[DUMRI OTA] Failed for variant=${variant} with exit code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

console.log(`\n[DUMRI OTA] Completed (${variantsToPublish.join(', ')})`);
