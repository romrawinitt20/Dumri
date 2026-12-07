#!/usr/bin/env node
/**
 * DUMRI Encrypted Supabase Backup Verification & Restore Helper
 *
 * Usage:
 *   Verify archive contents safely (non-destructive):
 *     node scripts/restore-supabase-backup.mjs --file ./dumri-db-*.tar.gz.enc --verify-only
 *
 *   Extract decrypted SQL files into a local directory:
 *     node scripts/restore-supabase-backup.mjs --file ./dumri-db-*.tar.gz.enc --extract-to ./tmp-restore
 *
 *   Restore `public_full.sql` into a target PostgreSQL URL env var (requires explicit --confirm-restore):
 *     node scripts/restore-supabase-backup.mjs --file ./dumri-db-*.tar.gz.enc --restore-db-env TARGET_DB_URL --confirm-restore
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function printUsage(exitCode = 0) {
  console.log(`
DUMRI Encrypted Supabase Backup Helper

Options:
  --file <path>              Path to encrypted .tar.gz.enc backup file (required)
  --key-env <ENV_NAME>       Env var containing BACKUP_ENCRYPTION_KEY (default: BACKUP_ENCRYPTION_KEY)
  --verify-only              Decrypt to temporary folder, print manifest & file sizes, then delete temp files
  --extract-to <dir>         Decrypt & extract SQL dump files to <dir>
  --restore-db-env <ENV>     Restore public_full.sql to PostgreSQL URL stored in env var <ENV>
  --confirm-restore          Required safety flag to allow running psql restore
  --help, -h                 Show help
`);
  process.exit(exitCode);
}

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  printUsage(0);
}

let encFile = '';
let keyEnvName = 'BACKUP_ENCRYPTION_KEY';
let verifyOnly = false;
let extractTo = '';
let restoreDbEnv = '';
let confirmRestore = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--file') encFile = String(args[++i] || '').trim();
  else if (a.startsWith('--file=')) encFile = a.slice('--file='.length).trim();
  else if (a === '--key-env') keyEnvName = String(args[++i] || '').trim();
  else if (a.startsWith('--key-env=')) keyEnvName = a.slice('--key-env='.length).trim();
  else if (a === '--verify-only') verifyOnly = true;
  else if (a === '--extract-to') extractTo = String(args[++i] || '').trim();
  else if (a.startsWith('--extract-to=')) extractTo = a.slice('--extract-to='.length).trim();
  else if (a === '--restore-db-env') restoreDbEnv = String(args[++i] || '').trim();
  else if (a.startsWith('--restore-db-env=')) restoreDbEnv = a.slice('--restore-db-env='.length).trim();
  else if (a === '--confirm-restore') confirmRestore = true;
  else {
    console.error(`Unknown argument: ${a}`);
    printUsage(1);
  }
}

if (!encFile) {
  console.error('Error: --file <path-to-.tar.gz.enc> is required.');
  process.exit(1);
}
if (!fs.existsSync(encFile)) {
  console.error(`Error: Backup file not found: ${encFile}`);
  process.exit(1);
}
if (restoreDbEnv && !confirmRestore) {
  console.error('Blocked: --restore-db-env requires explicit --confirm-restore to prevent accidental DB overwrite.');
  process.exit(1);
}
if (!verifyOnly && !extractTo && !restoreDbEnv) {
  console.error('Specify at least one action: --verify-only, --extract-to <dir>, or --restore-db-env <ENV> --confirm-restore');
  process.exit(1);
}

const encKey = process.env[keyEnvName] || '';
if (!encKey) {
  console.error(`Error: Environment variable ${keyEnvName} is not set.`);
  process.exit(1);
}

const targetDir = extractTo
  ? path.resolve(extractTo)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'dumri-restore-'));
fs.mkdirSync(targetDir, { recursive: true });
const tmpTar = path.join(targetDir, 'archive.tar.gz');

try {
  const dec = spawnSync(
    'openssl',
    ['enc', '-d', '-aes-256-cbc', '-pbkdf2', '-iter', '600000', '-in', encFile, '-out', tmpTar, '-pass', `env:${keyEnvName}`],
    { stdio: 'inherit' }
  );
  if (dec.error || dec.status !== 0) {
    throw new Error(`OpenSSL decryption failed (check ${keyEnvName} or ensure openssl is installed on PATH).`);
  }

  const untar = spawnSync('tar', ['-xzf', tmpTar, '-C', targetDir], { stdio: 'inherit' });
  if (untar.error || untar.status !== 0) {
    throw new Error('Failed to extract decrypted archive.tar.gz (check tar is available).');
  }
  fs.rmSync(tmpTar, { force: true });

  const manifestPath = path.join(targetDir, 'backup_manifest.json');
  const publicSqlPath = path.join(targetDir, 'public_full.sql');
  const authSqlPath = path.join(targetDir, 'auth_storage_data.sql');

  if (!fs.existsSync(publicSqlPath) || !fs.existsSync(authSqlPath)) {
    throw new Error('Decrypted archive is missing public_full.sql or auth_storage_data.sql.');
  }

  console.log('\n[DUMRI BACKUP VERIFIED]');
  if (fs.existsSync(manifestPath)) {
    console.log('Manifest:', fs.readFileSync(manifestPath, 'utf8').trim());
  }
  console.log(`- public_full.sql: ${fs.statSync(publicSqlPath).size} bytes`);
  console.log(`- auth_storage_data.sql: ${fs.statSync(authSqlPath).size} bytes`);

  if (restoreDbEnv) {
    const dbUrl = (process.env[restoreDbEnv] || '').trim();
    if (!dbUrl) {
      throw new Error(`Target DB environment variable ${restoreDbEnv} is empty.`);
    }
    console.log(`\nRestoring public schema via psql using env ${restoreDbEnv}...`);
    const psql = spawnSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-f', publicSqlPath], {
      stdio: 'inherit',
    });
    if (psql.error || psql.status !== 0) {
      throw new Error('psql restore failed (ensure PostgreSQL 17 client tools / psql are installed on PATH).');
    }
    console.log('[DUMRI RESTORE COMPLETE] public_full.sql applied successfully.');
  } else if (extractTo) {
    console.log(`\nExtracted decrypted SQL files to: ${targetDir}`);
    console.log('Remember to delete temporary plaintext SQL files once finished.');
  }
} finally {
  if (!extractTo && fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
}
