#!/usr/bin/env node
/**
 * DUMRI Low-Memory 2-Phase 8-Channel EAS OTA Publisher
 *
 * Step 0: Runs mandatory 4-Pillar Security & Founder-Rule Gate (`scripts/security-gate.mjs`)
 *         unless `--skip-gate` is explicitly passed.
 * Phase 1: Exports plain Metro JS bundles with `--no-bytecode --no-minify` so Metro exits
 *          completely and frees ~1.5 GB RAM before Hermes compilation.
 * Phase 2: Compiles Android and iOS `.hbc` bytecode sequentially via `hermesc.exe -O`.
 * Phase 3: Publishes both `preview-<variant>` and `production-<variant>` via `eas update --skip-bundler`.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertFounderReleaseUnlocked } from './founder-release-lock.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKDIR = path.resolve(__dirname, '..');
const HERMESC = path.join(
  WORKDIR,
  'node_modules',
  'hermes-compiler',
  'hermesc',
  'win64-bin',
  'hermesc.exe'
);
const VARIANTS = ['customer', 'rider', 'merchant', 'admin'];

const rawArgs = process.argv.slice(2);
const skipGate = rawArgs.includes('--skip-gate');
const dryRun = rawArgs.includes('--dry-run');
const positional = rawArgs.filter((a) => !a.startsWith('--'));
const message = positional[0] || 'DUMRI OTA update';

function runShell(cmd, args, extraEnv = {}) {
  const fullCmd =
    process.platform === 'win32'
      ? [
          cmd,
          ...args.map((a) =>
            /[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a
          ),
        ].join(' ')
      : null;

  const res =
    process.platform === 'win32'
      ? spawnSync(fullCmd, {
          cwd: WORKDIR,
          stdio: 'inherit',
          shell: true,
          env: { ...process.env, ...extraEnv },
        })
      : spawnSync(cmd, args, {
          cwd: WORKDIR,
          stdio: 'inherit',
          shell: false,
          env: { ...process.env, ...extraEnv },
        });

  return res.status === 0;
}

if (!dryRun) {
  // Always enforce Founder Release Lock unconditionally (even when --skip-gate is passed!)
  try {
    assertFounderReleaseUnlocked('8-Channel EAS OTA Publish');
  } catch (err) {
    console.error(`\n${err?.message || err}`);
    process.exit(1);
  }
}

if (!dryRun && !skipGate) {
  console.log('\n[2-PHASE LOW-MEM OTA] Step 0: Running mandatory 4-Pillar Security Gate (scripts/security-gate.mjs)...');
  const gateRes = spawnSync(
    process.execPath,
    [path.join(WORKDIR, 'scripts', 'security-gate.mjs'), '--require-founder-unlock'],
    { cwd: WORKDIR, stdio: 'inherit' }
  );
  if (gateRes.status !== 0) {
    console.error(
      '\n[2-PHASE LOW-MEM OTA] BLOCKED: Security Gate failed. Fix violations before publishing OTA.'
    );
    process.exit(1);
  }
}

if (dryRun) {
  console.log(`[2-PHASE LOW-MEM OTA][DRY-RUN] Ready to export & publish 8 channels with message: "${message}"`);
  process.exit(0);
}

function compileHermesSequential(distDir) {
  if (!fs.existsSync(HERMESC)) {
    throw new Error(`Hermes compiler not found at ${HERMESC}`);
  }
  const metaPath = path.join(distDir, 'metadata.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error(`metadata.json not found at ${metaPath}`);
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));

  for (const plat of ['android', 'ios']) {
    const relBundle = meta?.fileMetadata?.[plat]?.bundle;
    if (!relBundle) {
      throw new Error(`Missing fileMetadata.${plat}.bundle in metadata.json`);
    }
    if (relBundle.endsWith('.hbc')) {
      console.log(`[HERMES] ${plat} already compiled: ${relBundle}`);
      continue;
    }
    const relHbc = relBundle.replace(/\.js$/, '.hbc');
    const absJs = path.join(distDir, ...relBundle.split('/'));
    const absHbc = path.join(distDir, ...relHbc.split('/'));

    if (!fs.existsSync(absJs)) {
      throw new Error(`JS bundle not found for ${plat}: ${absJs}`);
    }

    const rawJs = fs.readFileSync(absJs, 'utf8');
    const adjustedJs = rawJs.replace(
      /^\/\/# (sourceMappingURL)=(.*)$/gm,
      (...props) => {
        if (props[1] === 'sourceMappingURL') {
          return `//# ${props[1]}=${props[2].replace(/\.js\.map$/, '.hbc.map')}`;
        }
        return '';
      }
    );
    if (adjustedJs !== rawJs) {
      fs.writeFileSync(absJs, adjustedJs, 'utf8');
    }

    const t0 = Date.now();
    console.log(
      `[HERMES] Compiling ${plat} (${(fs.statSync(absJs).size / (1024 * 1024)).toFixed(2)} MB JS) -> ${relHbc} (Metro unloaded from RAM)...`
    );

    let res = spawnSync(
      HERMESC,
      ['-emit-binary', '-out', absHbc, absJs, '-O'],
      { cwd: WORKDIR, stdio: 'inherit', shell: false }
    );

    if (res.status !== 0) {
      console.warn(`[HERMES] -O pass returned ${res.status} for ${plat}; retrying once after short pause...`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);
      res = spawnSync(HERMESC, ['-emit-binary', '-out', absHbc, absJs, '-O'], {
        cwd: WORKDIR,
        stdio: 'inherit',
        shell: false,
      });
    }

    if (res.status !== 0) {
      throw new Error(`hermesc.exe failed for ${plat} with status=${res.status}`);
    }
    if (!fs.existsSync(absHbc) || fs.statSync(absHbc).size < 100000) {
      throw new Error(`Invalid .hbc output for ${plat}: ${absHbc}`);
    }

    console.log(
      `[HERMES] Compiled ${plat} -> ${(fs.statSync(absHbc).size / (1024 * 1024)).toFixed(2)} MB HBC in ${((Date.now() - t0) / 1000).toFixed(1)}s`
    );
    fs.unlinkSync(absJs);
    meta.fileMetadata[plat].bundle = relHbc.replace(/\\/g, '/');
  }

  fs.writeFileSync(metaPath, JSON.stringify(meta));
}

const distDir = path.join(WORKDIR, 'dist');

for (const variant of VARIANTS) {
  console.log(`\n================================================================`);
  console.log(
    `[2-PHASE LOW-MEM OTA] Phase 1: Metro JS Export (--no-bytecode --no-minify) for variant=${variant} (1.0.0-${variant})`
  );
  console.log(`================================================================`);

  const variantEnv = {
    APP_VARIANT: variant,
    EXPO_PUBLIC_APP_VARIANT: variant,
    EXPO_NO_BUNDLE_SPLITTING: '1',
    EAS_SKIP_AUTO_FINGERPRINT: '1',
    NODE_OPTIONS: '--max-old-space-size=1536',
  };

  try {
    fs.rmSync(distDir, { recursive: true, force: true });
  } catch {}

  const exportOk = runShell(
    'node',
    [
      'node_modules/expo/bin/cli',
      'export',
      '--no-bytecode',
      '--no-minify',
      '--max-workers',
      '2',
      '--output-dir',
      'dist',
      '--dump-assetmap',
      '--platform',
      'android',
      '--platform',
      'ios',
      '--clear',
    ],
    variantEnv
  );

  if (!exportOk) {
    console.error(`[2-PHASE LOW-MEM OTA] Metro JS export failed for ${variant}`);
    process.exit(1);
  }

  console.log(
    `\n[2-PHASE LOW-MEM OTA] Phase 2: Sequential Hermes Bytecode Compilation for variant=${variant} (0 MB Metro overhead)`
  );
  compileHermesSequential(distDir);

  for (const envName of ['preview', 'production']) {
    const channel = `${envName}-${variant}`;
    console.log(
      `\n[2-PHASE LOW-MEM OTA] Phase 3: Publishing ${channel} (Android + iOS, --skip-bundler)...`
    );
    const ok = runShell(
      process.platform === 'win32' ? 'eas.cmd' : 'eas',
      [
        'update',
        '--skip-bundler',
        '--input-dir',
        'dist',
        '--channel',
        channel,
        '--environment',
        envName,
        '--message',
        message,
        '--non-interactive',
      ],
      variantEnv
    );
    if (!ok) {
      console.error(`[2-PHASE LOW-MEM OTA] Failed publishing ${channel}`);
      process.exit(1);
    }
  }
}

try {
  fs.rmSync(distDir, { recursive: true, force: true });
} catch {}

console.log(
  '\n[2-PHASE LOW-MEM OTA] ALL 8 CHANNELS (preview + production x 4 apps, Android + iOS) PUBLISHED SUCCESSFULLY!'
);
