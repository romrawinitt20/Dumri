#!/usr/bin/env node
/**
 * DUMRI Local Private Vault Packager & AES-256-GCM Helper
 *
 * Packages all non-GitHub local private assets (founder-mindset, .env, AGENTS.md,
 * .agents/rules, founder, legal-web, play-store-assets, app.config.ts, eas.json,
 * and downloaded Android keystores) into a strictly gitignored ZIP archive ready
 * for upload to 2FA-protected Google Drive.
 *
 * Security rule: NEVER logs or prints .env values, keystore secrets, or passphrases.
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const MAGIC_HEADER = Buffer.from('DUMRIV1\0', 'ascii'); // 8 bytes

const KEYSTORE_VARIANTS = [
  { variant: 'customer', appName: 'Dumri', androidPackage: 'com.dumri.app', keystoreId: 'EAq-iBHKZd', profile: 'preview' },
  { variant: 'rider', appName: 'Dumri Rider', androidPackage: 'com.dumri.rider', keystoreId: '3MuZtpI_6E', profile: 'preview-rider' },
  { variant: 'merchant', appName: 'Dumri Merchant', androidPackage: 'com.dumri.merchant', keystoreId: 'o1jlpc1ZwL', profile: 'preview-merchant' },
  { variant: 'admin', appName: 'DUMRI BACK', androidPackage: 'com.dumri.admin', keystoreId: 'd8vLjlO1op', profile: 'preview-admin' },
];

const PRIVATE_ITEMS = [
  { rel: 'founder-mindset', type: 'dir', required: true },
  { rel: '.env', type: 'file', required: false },
  { rel: 'AGENTS.md', type: 'file', required: false },
  { rel: '.agents/rules', type: 'dir', required: false },
  { rel: 'founder', type: 'dir', required: false },
  { rel: 'legal-web', type: 'dir', required: false },
  { rel: 'play-store-assets', type: 'dir', required: false },
  { rel: 'app.config.ts', type: 'file', required: true },
  { rel: 'eas.json', type: 'file', required: true },
];

function printHelp(exitCode = 0) {
  console.log(`
DUMRI Local Private Vault Packager

Usage:
  Create SHA-256 verified vault ZIP (default -> local-vault-backups/):
    node scripts/backup-local-private-vault.mjs

  Create encrypted .zip.enc using an env passphrase:
    node scripts/backup-local-private-vault.mjs --encrypt-env VAULT_KEY [--wipe-plain]

  Decrypt and verify an encrypted .zip.enc back to .zip:
    node scripts/backup-local-private-vault.mjs --decrypt-file <path.zip.enc> --key-env VAULT_KEY --out-file <out.zip>

Options:
  --out-dir <dir>         Output directory (default: local-vault-backups)
  --encrypt-env <ENV>     Encrypt output ZIP with AES-256-GCM using passphrase in env <ENV>
  --wipe-plain            Delete plaintext .zip after encrypted .zip.enc is verified
  --decrypt-file <path>   Decrypt an encrypted vault (.zip.enc)
  --key-env <ENV>         Env var containing decryption passphrase
  --out-file <path>       Destination .zip path when decrypting
  --help, -h              Show this help
`);
  process.exit(exitCode);
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function ensureKeystoresStructure(keystoresDir) {
  fs.mkdirSync(keystoresDir, { recursive: true });
  for (const item of KEYSTORE_VARIANTS) {
    fs.mkdirSync(path.join(keystoresDir, item.variant), { recursive: true });
  }
  const readmePath = path.join(keystoresDir, 'README-KEYSTORES.txt');
  const lines = [
    'DUMRI 4-App Android Signing Keystores Backup Guide',
    '===================================================',
    '',
    'Direct Expo Credentials Dashboard:',
    'https://expo.dev/accounts/dumris-team/projects/dumri/credentials?platform=android',
    '',
    'Save each downloaded .jks/.keystore file + Keystore Password + Key Alias + Key Password into its subfolder:',
    ...KEYSTORE_VARIANTS.map(
      (v, idx) =>
        `${idx + 1}. [${v.variant}] ${v.appName} | Package: ${v.androidPackage} | EAS Profile: ${v.profile} | Keystore ID: ${v.keystoreId}`
    ),
    '',
    'CLI Alternative (handles all 4 variants automatically):',
    '  npm run backup:keystores',
    '',
    'After placing keystores into subfolders, run:',
    '  npm run backup:vault',
    '',
    'SECURITY WARNING: NEVER upload keystores or passwords to GitHub. Store only in 2FA Google Drive / offline USB.',
    '',
  ];
  fs.writeFileSync(readmePath, lines.join('\n'), 'utf8');
}

function collectFilesRecursive(dirPath, baseRel, outList) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    const rel = path.posix.join(baseRel, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(abs, rel, outList);
    } else if (entry.isFile()) {
      outList.push({ abs, rel });
    }
  }
}

function encryptZipFile(zipPath, encPath, passphrase) {
  const plainBuf = fs.readFileSync(zipPath);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload = Buffer.concat([MAGIC_HEADER, salt, iv, authTag, encrypted]);
  fs.writeFileSync(encPath, payload);
}

function decryptVaultFile(encPath, outPath, passphrase) {
  if (!fs.existsSync(encPath)) {
    throw new Error(`Encrypted vault file not found: ${encPath}`);
  }
  const buf = fs.readFileSync(encPath);
  const minHeader = MAGIC_HEADER.length + 16 + 12 + 16;
  if (buf.length <= minHeader || !buf.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER)) {
    throw new Error('Invalid encrypted vault header (expected DUMRIV1).');
  }
  let offset = MAGIC_HEADER.length;
  const salt = buf.subarray(offset, offset + 16);
  offset += 16;
  const iv = buf.subarray(offset, offset + 12);
  offset += 12;
  const authTag = buf.subarray(offset, offset + 16);
  offset += 16;
  const ciphertext = buf.subarray(offset);

  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, decrypted);
  return sha256File(outPath);
}

function formatStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  printHelp(0);
}

let outDirArg = '';
let encryptEnv = '';
let wipePlain = false;
let decryptFile = '';
let keyEnv = '';
let outFile = '';

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--out-dir') outDirArg = String(args[++i] || '').trim();
  else if (a.startsWith('--out-dir=')) outDirArg = a.slice('--out-dir='.length).trim();
  else if (a === '--encrypt-env') encryptEnv = String(args[++i] || '').trim();
  else if (a.startsWith('--encrypt-env=')) encryptEnv = a.slice('--encrypt-env='.length).trim();
  else if (a === '--wipe-plain') wipePlain = true;
  else if (a === '--decrypt-file') decryptFile = String(args[++i] || '').trim();
  else if (a.startsWith('--decrypt-file=')) decryptFile = a.slice('--decrypt-file='.length).trim();
  else if (a === '--key-env') keyEnv = String(args[++i] || '').trim();
  else if (a.startsWith('--key-env=')) keyEnv = a.slice('--key-env='.length).trim();
  else if (a === '--out-file') outFile = String(args[++i] || '').trim();
  else if (a.startsWith('--out-file=')) outFile = a.slice('--out-file='.length).trim();
  else {
    console.error(`Unknown argument: ${a}`);
    printHelp(1);
  }
}

if (decryptFile) {
  if (!keyEnv || !outFile) {
    console.error('Error: --decrypt-file requires both --key-env <ENV> and --out-file <path>.');
    process.exit(1);
  }
  const pass = process.env[keyEnv] || '';
  if (!pass) {
    console.error(`Error: Environment variable ${keyEnv} is not set.`);
    process.exit(1);
  }
  const digest = decryptVaultFile(path.resolve(decryptFile), path.resolve(outFile), pass);
  const verifyTar = spawnSync('tar', ['-tf', path.resolve(outFile)], { encoding: 'utf8' });
  if (verifyTar.error || verifyTar.status !== 0) {
    console.error('Error: Decrypted archive failed tar -tf integrity verification.');
    process.exit(1);
  }
  console.log(`[DUMRI VAULT DECRYPTED] file=${path.resolve(outFile)} sha256=${digest}`);
  process.exit(0);
}

const outDir = outDirArg ? path.resolve(outDirArg) : path.join(REPO_ROOT, 'local-vault-backups');
const keystoresDir = path.join(outDir, 'keystores');
ensureKeystoresStructure(keystoresDir);

const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dumri-vault-'));

try {
  const copiedFiles = [];

  for (const item of PRIVATE_ITEMS) {
    const src = path.join(REPO_ROOT, item.rel);
    if (!fs.existsSync(src)) {
      if (item.required) {
        throw new Error(`Required local asset missing: ${item.rel}`);
      }
      continue;
    }
    const dest = path.join(stagingDir, item.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (item.type === 'dir') {
      fs.cpSync(src, dest, { recursive: true });
      collectFilesRecursive(src, item.rel, copiedFiles);
    } else {
      fs.copyFileSync(src, dest);
      copiedFiles.push({ abs: src, rel: item.rel });
    }
  }

  // Include keystores placed under <outDir>/keystores (excluding README-KEYSTORES.txt from keystore count)
  const keystoreEntries = [];
  if (fs.existsSync(keystoresDir)) {
    const ksAll = [];
    collectFilesRecursive(keystoresDir, 'keystores', ksAll);
    for (const ksFile of ksAll) {
      const dest = path.join(stagingDir, ksFile.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(ksFile.abs, dest);
      copiedFiles.push({ abs: ksFile.abs, rel: ksFile.rel });
      if (path.basename(ksFile.rel) !== 'README-KEYSTORES.txt' && fs.statSync(ksFile.abs).size > 0) {
        keystoreEntries.push(ksFile.rel);
      }
    }
  }

  const manifestEntries = copiedFiles.map((f) => ({
    path: f.rel,
    bytes: fs.statSync(f.abs).size,
    sha256: sha256File(f.abs),
  }));

  const manifest = {
    project: 'dumri',
    created_utc: new Date().toISOString(),
    file_count: manifestEntries.length,
    keystores_included: keystoreEntries.length,
    keystore_files: keystoreEntries,
    files: manifestEntries,
  };

  fs.writeFileSync(
    path.join(stagingDir, 'VAULT_MANIFEST.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );

  const stamp = formatStamp();
  const zipName = `dumri-private-vault-${stamp}.zip`;
  const zipPath = path.join(outDir, zipName);
  fs.mkdirSync(outDir, { recursive: true });

  const tarCreate = spawnSync('tar', ['-a', '-cf', zipPath, '-C', stagingDir, '.'], {
    encoding: 'utf8',
  });
  if (tarCreate.error || tarCreate.status !== 0 || !fs.existsSync(zipPath)) {
    throw new Error(`Failed to build ZIP archive via tar: ${tarCreate.stderr || tarCreate.error?.message}`);
  }

  const tarList = spawnSync('tar', ['-tf', zipPath], { encoding: 'utf8' });
  if (tarList.error || tarList.status !== 0) {
    throw new Error(`ZIP integrity check failed (tar -tf): ${tarList.stderr || tarList.error?.message}`);
  }

  const zipBytes = fs.statSync(zipPath).size;
  const zipSha = sha256File(zipPath);
  const shaLines = [`${zipSha}  ${zipName}`];

  let encPath = '';
  if (encryptEnv) {
    const pass = process.env[encryptEnv] || '';
    if (!pass || pass.length < 12) {
      throw new Error(`Environment variable ${encryptEnv} must be set (>= 12 chars) for --encrypt-env.`);
    }
    encPath = `${zipPath}.enc`;
    encryptZipFile(zipPath, encPath, pass);
    const encSha = sha256File(encPath);
    shaLines.push(`${encSha}  ${path.basename(encPath)}`);
    if (wipePlain) {
      fs.rmSync(zipPath, { force: true });
    }
  }

  fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), shaLines.join('\n') + '\n', 'utf8');

  console.log('[DUMRI PRIVATE VAULT READY]');
  if (!wipePlain) {
    console.log(`- zip: ${zipPath}`);
    console.log(`- zip_bytes: ${zipBytes}`);
    console.log(`- zip_sha256: ${zipSha}`);
  }
  if (encPath) {
    console.log(`- enc: ${encPath}`);
    console.log(`- enc_bytes: ${fs.statSync(encPath).size}`);
  }
  console.log(`- files_archived: ${manifest.file_count} (+ VAULT_MANIFEST.json)`);
  console.log(`- keystores_included: ${manifest.keystores_included}`);
  console.log(`- sha256_manifest: ${path.join(outDir, 'SHA256SUMS.txt')}`);
} finally {
  if (fs.existsSync(stagingDir)) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}
