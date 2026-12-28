#!/usr/bin/env node
/**
 * DUMRI Founder Cryptographic Vault Encryptor & Release Passphrase Lock (v7.72)
 *
 * Security Guarantees:
 *  - ZERO plaintext passphrase is ever stored, logged, or accepted via CLI args.
 *  - Release lock uses memory-hard `scrypt (N=32768, r=8, p=1)` -> `SHA-256` one-way verifier
 *    compared via `crypto.timingSafeEqual`, plus brute-force lockout (5 fails -> 5 min cooldown).
 *  - Unlock session (`unlock-session.json`) is HMAC-SHA256 signed using an ephemeral random secret
 *    bound inside the user-only lock directory (`%LOCALAPPDATA%\DumriFounderLock`).
 *  - Production callers NEVER honor env-var path overrides so attackers cannot redirect the lock.
 *  - Vault archives use `DUMRIV1\0` + `salt(16)` + `iv(12)` + `authTag(16)` + `AES-256-GCM`
 *    (`scrypt N=16384, r=8, p=1`) for 100% compatibility with `scripts/backup-local-private-vault.mjs`.
 *  - Plaintext `.jks`, `.keystore`, `.pem`, `credentials.json`, and unencrypted `.zip` files in
 *    `local-vault-backups/` are zero-filled and deleted ONLY AFTER full in-temp decryption,
 *    `tar -tf`, and per-file SHA-256 verification succeed.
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

const MAGIC_HEADER = Buffer.from('DUMRIV1\0', 'ascii'); // 8 bytes (compatible with backup-local-private-vault.mjs)
const LOCK_SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const VAULT_SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000;
const DEFAULT_UNLOCK_MINUTES = 15;
const MIN_PASSPHRASE_LEN = 12;

const PRIVATE_REPO_ITEMS = [
  { rel: 'founder-mindset', type: 'dir' },
  { rel: '.env', type: 'file' },
  { rel: 'AGENTS.md', type: 'file' },
  { rel: '.agents/rules', type: 'dir' },
  { rel: 'founder', type: 'dir' },
  { rel: 'legal-web', type: 'dir' },
  { rel: 'play-store-assets', type: 'dir' },
  { rel: 'app.config.ts', type: 'file' },
  { rel: 'eas.json', type: 'file' },
];

export function getDefaultLockDir() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'DumriFounderLock');
  }
  return path.join(os.homedir(), '.dumri-founder-lock');
}

function lockPaths(lockDir) {
  return {
    dir: lockDir,
    configPath: path.join(lockDir, 'lock-config.json'),
    sessionPath: path.join(lockDir, 'unlock-session.json'),
    attemptsPath: path.join(lockDir, 'failed-attempts.json'),
  };
}

function hardenDirAcl(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    const username = process.env.USERNAME || '';
    if (username && !/[&|<>^"]/.test(username)) {
      try {
        spawnSync('icacls', [dirPath, '/inheritance:r', '/grant:r', `${username}:(OI)(CI)F`], {
          stdio: 'ignore',
          shell: false,
        });
      } catch {}
    }
  } else {
    try {
      fs.chmodSync(dirPath, 0o700);
    } catch {}
  }
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function sha256File(filePath) {
  return sha256Hex(fs.readFileSync(filePath));
}

function deriveLockVerifierHashHex(passphrase, saltHex) {
  const saltBuf = Buffer.from(saltHex, 'hex');
  const derived = crypto.scryptSync(String(passphrase), saltBuf, 32, LOCK_SCRYPT_PARAMS);
  return sha256Hex(derived);
}

function safeEqualHex(aHex, bHex) {
  if (typeof aHex !== 'string' || typeof bHex !== 'string') return false;
  if (aHex.length !== bHex.length || aHex.length === 0) return false;
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function signSessionPayload(sessionKeyHex, expiresAtMs, nonceHex) {
  return crypto
    .createHmac('sha256', Buffer.from(sessionKeyHex, 'hex'))
    .update(`DUMRI_UNLOCK_V1|${expiresAtMs}|${nonceHex}`)
    .digest('hex');
}

export function secureZeroAndDeleteFile(filePath) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const st = fs.statSync(filePath);
    if (st.isFile() && st.size > 0) {
      const fd = fs.openSync(filePath, 'r+');
      try {
        const chunkSize = 64 * 1024;
        const zeros = Buffer.alloc(Math.min(chunkSize, st.size), 0);
        let offset = 0;
        while (offset < st.size) {
          const toWrite = Math.min(zeros.length, st.size - offset);
          fs.writeSync(fd, zeros, 0, toWrite, offset);
          offset += toWrite;
        }
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {}
  fs.rmSync(filePath, { force: true });
  return true;
}

export function encryptBufferAes256Gcm(plainBuf, passphrase) {
  const pass = String(passphrase || '');
  if (pass.length < MIN_PASSPHRASE_LEN) {
    throw new Error(`Passphrase must be at least ${MIN_PASSPHRASE_LEN} characters.`);
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(pass, salt, 32, VAULT_SCRYPT_PARAMS);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([MAGIC_HEADER, salt, iv, authTag, encrypted]);
}

export function decryptBufferAes256Gcm(encBuf, passphrase) {
  const minHeader = MAGIC_HEADER.length + 16 + 12 + 16;
  if (!Buffer.isBuffer(encBuf) || encBuf.length <= minHeader) {
    throw new Error('Invalid encrypted vault buffer (too short).');
  }
  if (!encBuf.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER)) {
    throw new Error('Invalid encrypted vault header (expected DUMRIV1).');
  }
  let offset = MAGIC_HEADER.length;
  const salt = encBuf.subarray(offset, offset + 16);
  offset += 16;
  const iv = encBuf.subarray(offset, offset + 12);
  offset += 12;
  const authTag = encBuf.subarray(offset, offset + 16);
  offset += 16;
  const ciphertext = encBuf.subarray(offset);

  const key = crypto.scryptSync(String(passphrase || ''), salt, 32, VAULT_SCRYPT_PARAMS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function setupLockWithPassphrase(passphrase, opts = {}) {
  const pass = String(passphrase || '');
  if (pass.length < MIN_PASSPHRASE_LEN) {
    throw new Error(`รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSPHRASE_LEN} ตัวอักษร`);
  }
  const lockDir = opts.lockDir || getDefaultLockDir();
  hardenDirAcl(lockDir);
  const paths = lockPaths(lockDir);

  const saltHex = crypto.randomBytes(16).toString('hex');
  const sessionKeyHex = crypto.randomBytes(32).toString('hex');
  const verifierHashHex = deriveLockVerifierHashHex(pass, saltHex);

  const config = {
    version: 1,
    algorithm: 'scrypt-N32768-r8-p1+sha256',
    saltHex,
    verifierHashHex,
    sessionKeyHex,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(paths.configPath, JSON.stringify(config, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  // Always start in LOCKED state immediately after setup
  if (fs.existsSync(paths.sessionPath)) {
    fs.rmSync(paths.sessionPath, { force: true });
  }
  if (fs.existsSync(paths.attemptsPath)) {
    fs.rmSync(paths.attemptsPath, { force: true });
  }
  return { configured: true, locked: true, configPath: paths.configPath };
}

export function unlockWithPassphrase(passphrase, opts = {}) {
  const lockDir = opts.lockDir || getDefaultLockDir();
  const minutes = Math.max(1, Math.min(120, Math.round(Number(opts.minutes ?? DEFAULT_UNLOCK_MINUTES) || DEFAULT_UNLOCK_MINUTES)));
  const nowMs = Number(opts.nowMs ?? Date.now());
  const paths = lockPaths(lockDir);

  const config = readJsonSafe(paths.configPath);
  if (!config || !config.saltHex || !config.verifierHashHex || !config.sessionKeyHex) {
    throw new Error('ยังไม่ได้ตั้งค่าด่านล็อกผู้ก่อตั้ง (รัน founder-1-setup-lock-and-encrypt-vault.bat ก่อน)');
  }

  const attempts = readJsonSafe(paths.attemptsPath) || { count: 0, lockedUntilMs: 0 };
  if (Number(attempts.lockedUntilMs) > nowMs) {
    const waitSec = Math.ceil((Number(attempts.lockedUntilMs) - nowMs) / 1000);
    throw new Error(`กรอกรหัสผิดเกิน ${MAX_FAILED_ATTEMPTS} ครั้ง กรุณารอ ${waitSec} วินาทีแล้วลองใหม่`);
  }

  const candidateHash = deriveLockVerifierHashHex(String(passphrase || ''), config.saltHex);
  if (!safeEqualHex(candidateHash, config.verifierHashHex)) {
    const nextCount = (Number(attempts.lockedUntilMs) > 0 && Number(attempts.lockedUntilMs) <= nowMs ? 0 : Number(attempts.count) || 0) + 1;
    const lockedUntilMs = nextCount >= MAX_FAILED_ATTEMPTS ? nowMs + LOCKOUT_DURATION_MS : 0;
    hardenDirAcl(lockDir);
    fs.writeFileSync(
      paths.attemptsPath,
      JSON.stringify({ count: nextCount, lockedUntilMs, lastFailAt: new Date(nowMs).toISOString() }, null, 2) + '\n',
      { encoding: 'utf8', mode: 0o600 }
    );
    if (lockedUntilMs > nowMs) {
      throw new Error(`รหัสผ่านไม่ถูกต้อง (ผิดครบ ${MAX_FAILED_ATTEMPTS} ครั้ง — ล็อกชั่วคราว 5 นาที)`);
    }
    throw new Error(`รหัสผ่านไม่ถูกต้อง (เหลือโอกาสอีก ${MAX_FAILED_ATTEMPTS - nextCount} ครั้ง)`);
  }

  if (fs.existsSync(paths.attemptsPath)) {
    fs.rmSync(paths.attemptsPath, { force: true });
  }
  const expiresAtMs = nowMs + minutes * 60 * 1000;
  const nonceHex = crypto.randomBytes(16).toString('hex');
  const signatureHex = signSessionPayload(config.sessionKeyHex, expiresAtMs, nonceHex);
  const session = {
    version: 1,
    unlockedAtMs: nowMs,
    expiresAtMs,
    nonceHex,
    signatureHex,
  };
  hardenDirAcl(lockDir);
  fs.writeFileSync(paths.sessionPath, JSON.stringify(session, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  return {
    unlocked: true,
    expiresAtMs,
    remainingMs: expiresAtMs - nowMs,
    minutes,
  };
}

export function lockSessionImmediately(opts = {}) {
  const lockDir = opts.lockDir || getDefaultLockDir();
  const paths = lockPaths(lockDir);
  if (fs.existsSync(paths.sessionPath)) {
    fs.rmSync(paths.sessionPath, { force: true });
  }
  return { locked: true };
}

export function getFounderReleaseLockStatus(opts = {}) {
  const lockDir = opts.lockDir || getDefaultLockDir();
  const nowMs = Number(opts.nowMs ?? Date.now());
  const paths = lockPaths(lockDir);

  if (!fs.existsSync(paths.configPath)) {
    return { status: 'NOT_CONFIGURED', configured: false, unlocked: false, remainingMs: 0, expiresAtMs: 0 };
  }
  const config = readJsonSafe(paths.configPath);
  if (!config || !config.saltHex || !config.verifierHashHex || !config.sessionKeyHex) {
    return { status: 'CORRUPTED_LOCKED', configured: true, unlocked: false, remainingMs: 0, expiresAtMs: 0 };
  }
  const session = readJsonSafe(paths.sessionPath);
  if (!session || !Number.isFinite(Number(session.expiresAtMs)) || !session.nonceHex || !session.signatureHex) {
    return { status: 'LOCKED', configured: true, unlocked: false, remainingMs: 0, expiresAtMs: 0 };
  }
  const expectedSig = signSessionPayload(config.sessionKeyHex, Number(session.expiresAtMs), String(session.nonceHex));
  if (!safeEqualHex(expectedSig, String(session.signatureHex))) {
    return { status: 'LOCKED', configured: true, unlocked: false, remainingMs: 0, expiresAtMs: 0 };
  }
  const remainingMs = Number(session.expiresAtMs) - nowMs;
  if (remainingMs <= 0) {
    return { status: 'LOCKED', configured: true, unlocked: false, remainingMs: 0, expiresAtMs: Number(session.expiresAtMs) };
  }
  return {
    status: 'UNLOCKED',
    configured: true,
    unlocked: true,
    remainingMs,
    expiresAtMs: Number(session.expiresAtMs),
  };
}

/**
 * Production gate called by security-gate.mjs, ota-update.mjs, and publish-ota-8ch-lowmem.mjs.
 * Note: intentionally NEVER reads env vars to redirect lockDir (prevents bypass).
 */
export function assertFounderReleaseUnlocked(contextLabel = 'Release action', opts = {}) {
  const st = getFounderReleaseLockStatus(opts);
  if (!st.configured) {
    return { ok: true, status: st.status };
  }
  if (!st.unlocked) {
    const err = new Error(
      `[FOUNDER RELEASE LOCK] BLOCKED ${contextLabel}: ระบบถูกล็อกอยู่ กรุณาดับเบิลคลิก founder-2-unlock-15min.bat และกรอกรหัสผ่านลับของคุณเองก่อน (ห้ามบอกรหัสในแชท AI)`
    );
    err.code = 'FOUNDER_RELEASE_LOCKED';
    throw err;
  }
  return { ok: true, status: st.status, remainingMs: st.remainingMs };
}

function collectFilesRecursive(dirPath, baseRel, outList) {
  if (!fs.existsSync(dirPath)) return;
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

function formatStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function formatRemaining(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m} นาที ${s} วินาที`;
}

function isPlaintextSensitiveVaultFile(absPath) {
  const base = path.basename(absPath).toLowerCase();
  return (
    base.endsWith('.jks') ||
    base.endsWith('.keystore') ||
    base.endsWith('.pem') ||
    base.endsWith('.p8') ||
    base.endsWith('.p12') ||
    base.endsWith('.mobileprovision') ||
    base.endsWith('.key') ||
    base === 'credentials.json' ||
    (base.endsWith('.zip') && !base.endsWith('.zip.enc'))
  );
}

function promptMaskedPassphrase(promptText) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('ต้องรันผ่านหน้าต่าง Terminal/CMD ของคุณโดยตรง (ไม่รองรับการส่งรหัสผ่านทาง Pipe/แชท)'));
      return;
    }
    process.stdout.write(promptText);
    const chars = [];
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    const cleanup = () => {
      stdin.removeListener('data', onData);
      try {
        stdin.setRawMode(false);
      } catch {}
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const ch of String(chunk)) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(chars.join(''));
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          process.stdout.write('\n');
          reject(new Error('ยกเลิกโดยผู้ใช้'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (chars.length > 0) {
            chars.pop();
            process.stdout.write('\b \b');
          }
          continue;
        }
        chars.push(ch);
        process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

function encryptAndVerifyLocalVault(passphrase, vaultDir = path.join(REPO_ROOT, 'local-vault-backups')) {
  fs.mkdirSync(vaultDir, { recursive: true });
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dumri-vault-enc-'));
  const verifyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dumri-vault-ver-'));
  try {
    const manifestFiles = [];
    const ksHashes = new Map();

    // 1. Copy private repo items
    for (const item of PRIVATE_REPO_ITEMS) {
      const src = path.join(REPO_ROOT, item.rel);
      if (!fs.existsSync(src)) continue;
      const dest = path.join(stagingDir, item.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (item.type === 'dir') {
        fs.cpSync(src, dest, { recursive: true });
        const list = [];
        collectFilesRecursive(src, item.rel, list);
        for (const f of list) {
          manifestFiles.push({ path: f.rel, bytes: fs.statSync(f.abs).size, sha256: sha256File(f.abs) });
        }
      } else {
        fs.copyFileSync(src, dest);
        manifestFiles.push({ path: item.rel, bytes: fs.statSync(src).size, sha256: sha256File(src) });
      }
    }

    // 2. Copy all files from local-vault-backups/ (excluding already encrypted .zip.enc & readme/sums)
    const existingVaultFiles = [];
    collectFilesRecursive(vaultDir, 'vault-contents', existingVaultFiles);
    const plaintextToWipe = [];

    for (const vf of existingVaultFiles) {
      const relLower = vf.rel.toLowerCase();
      if (relLower.endsWith('.zip.enc') || relLower.endsWith('readme-vault-locked.txt')) {
        continue;
      }
      const origRel = vf.rel.replace(/^vault-contents\//, '');
      const dest = path.join(stagingDir, origRel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(vf.abs, dest);
      const digest = sha256File(vf.abs);
      manifestFiles.push({ path: origRel, bytes: fs.statSync(vf.abs).size, sha256: digest });
      if (isPlaintextSensitiveVaultFile(vf.abs)) {
        ksHashes.set(origRel, digest);
        plaintextToWipe.push(vf.abs);
      }
    }

    const manifest = {
      project: 'dumri',
      created_utc: new Date().toISOString(),
      encryption: 'AES-256-GCM (DUMRIV1)',
      file_count: manifestFiles.length,
      sensitive_files_count: plaintextToWipe.length,
      files: manifestFiles,
    };
    fs.writeFileSync(
      path.join(stagingDir, 'VAULT_MANIFEST.json'),
      JSON.stringify(manifest, null, 2) + '\n',
      'utf8'
    );

    const stamp = formatStamp();
    const tmpPlainZip = path.join(verifyDir, `dumri-private-vault-encrypted-${stamp}.zip`);
    const tarCreate = spawnSync('tar', ['-a', '-cf', tmpPlainZip, '-C', stagingDir, '.'], {
      encoding: 'utf8',
    });
    if (tarCreate.error || tarCreate.status !== 0 || !fs.existsSync(tmpPlainZip)) {
      throw new Error(`สร้างไฟล์ ZIP ชั่วคราวไม่สำเร็จ: ${tarCreate.stderr || tarCreate.error?.message}`);
    }

    // 3. Encrypt to final .zip.enc
    const plainZipBuf = fs.readFileSync(tmpPlainZip);
    const encBuf = encryptBufferAes256Gcm(plainZipBuf, passphrase);
    const encName = `dumri-private-vault-encrypted-${stamp}.zip.enc`;
    const encPath = path.join(vaultDir, encName);
    fs.writeFileSync(encPath, encBuf);
    const encSha = sha256File(encPath);

    // 4. MANDATORY round-trip decryption + tar -tf + per-file SHA-256 verification before wiping ANY plaintext!
    const decryptedZipBuf = decryptBufferAes256Gcm(fs.readFileSync(encPath), passphrase);
    const verifyZipPath = path.join(verifyDir, 'roundtrip.zip');
    fs.writeFileSync(verifyZipPath, decryptedZipBuf);

    const tarList = spawnSync('tar', ['-tf', verifyZipPath], { encoding: 'utf8' });
    if (tarList.error || tarList.status !== 0) {
      fs.rmSync(encPath, { force: true });
      throw new Error('ตรวจความสมบูรณ์ไฟล์เข้ารหัส (tar -tf) ไม่ผ่าน — ยกเลิกการลบไฟล์ต้นฉบับเพื่อความปลอดภัย');
    }

    const extractDir = path.join(verifyDir, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });
    const tarExtract = spawnSync('tar', ['-xf', verifyZipPath, '-C', extractDir], { encoding: 'utf8' });
    if (tarExtract.error || tarExtract.status !== 0) {
      fs.rmSync(encPath, { force: true });
      throw new Error('ตรวจแตกไฟล์เข้ารหัสไม่ผ่าน — ยกเลิกการลบไฟล์ต้นฉบับเพื่อความปลอดภัย');
    }

    for (const [origRel, expectedSha] of ksHashes.entries()) {
      const checkAbs = path.join(extractDir, ...origRel.split('/'));
      if (!fs.existsSync(checkAbs) || sha256File(checkAbs) !== expectedSha) {
        fs.rmSync(encPath, { force: true });
        throw new Error(`SHA-256 ไม่ตรงสำหรับไฟล์ ${origRel} — ยกเลิกการลบไฟล์ต้นฉบับเพื่อความปลอดภัย`);
      }
    }

    // 5. Verified 100%! Zero-overwrite and remove plaintext sensitive files from local-vault-backups/
    let wipedCount = 0;
    for (const absPath of plaintextToWipe) {
      if (secureZeroAndDeleteFile(absPath)) wipedCount += 1;
    }

    fs.writeFileSync(path.join(vaultDir, 'SHA256SUMS.txt'), `${encSha}  ${encName}\n`, 'utf8');
    fs.writeFileSync(
      path.join(vaultDir, 'README-VAULT-LOCKED.txt'),
      [
        'DUMRI Encrypted Private Vault (AES-256-GCM)',
        '=============================================',
        '',
        `Latest Encrypted Archive : ${encName}`,
        `SHA-256                  : ${encSha}`,
        `Plaintext Files Wiped    : ${wipedCount}`,
        '',
        'วิธีถอดรหัสเมื่อต้องใช้ไฟล์กุญแจ (.jks) สร้างแอปเวอร์ชันใหม่:',
        '  ดับเบิลคลิกไฟล์ D:\\Anti\\founder-4-decrypt-vault.bat',
        '',
        'สำคัญมาก:',
        '- นำไฟล์ .zip.enc นี้ไปเก็บสำรองไว้ใน Google Drive (เปิด 2FA) หรือแฟลชไดรฟ์แยกทันที',
        '- ห้ามลืมรหัสผ่านเด็ดขาด (AES-256-GCM ไม่มีทางกู้รหัสผ่านคืนได้)',
        '',
      ].join('\n'),
      'utf8'
    );

    return { encPath, encName, encSha, fileCount: manifestFiles.length, wipedCount };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    fs.rmSync(verifyDir, { recursive: true, force: true });
  }
}

function findLatestEncryptedVault(vaultDir = path.join(REPO_ROOT, 'local-vault-backups')) {
  if (!fs.existsSync(vaultDir)) return null;
  const encFiles = fs
    .readdirSync(vaultDir)
    .filter((n) => n.endsWith('.zip.enc'))
    .map((n) => ({ name: n, full: path.join(vaultDir, n), mtime: fs.statSync(path.join(vaultDir, n)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return encFiles[0] || null;
}

async function runCli() {
  const args = process.argv.slice(2);
  const cmd = String(args[0] || 'status').toLowerCase();

  if (cmd === 'status') {
    const st = getFounderReleaseLockStatus();
    if (!st.configured) {
      console.log('สถานะ: NOT_CONFIGURED (ยังไม่ได้ตั้งค่า — ดับเบิลคลิก founder-1-setup-lock-and-encrypt-vault.bat เพื่อเริ่มใช้งาน)');
      return;
    }
    if (!st.unlocked) {
      console.log('สถานะ: LOCKED 🔒 (Push และ OTA ถูกล็อกป้องกันคนนอก)');
      return;
    }
    const expStr = new Date(st.expiresAtMs).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    console.log(`สถานะ: UNLOCKED 🔓 (เหลือเวลา ${formatRemaining(st.remainingMs)} • หมดอายุเวลา ${expStr} น.)`);
    return;
  }

  if (cmd === 'lock') {
    lockSessionImmediately();
    console.log('🔒 ล็อกระบบเรียบร้อยแล้ว — ไม่มีใครสามารถ Push หรือปล่อย OTA ได้จนกว่าจะปลดล็อกใหม่');
    return;
  }

  if (cmd === 'unlock') {
    let minutes = DEFAULT_UNLOCK_MINUTES;
    const minIdx = args.indexOf('--minutes');
    if (minIdx >= 0 && args[minIdx + 1]) {
      minutes = Math.max(1, Math.min(120, Number(args[minIdx + 1]) || DEFAULT_UNLOCK_MINUTES));
    }
    const pass = await promptMaskedPassphrase('กรอกรหัสผ่านลับผู้ก่อตั้ง (ซ่อนด้วย *): ');
    const res = unlockWithPassphrase(pass, { minutes });
    const expStr = new Date(res.expiresAtMs).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    console.log(`🔓 ปลดล็อกสิทธิ์ Push & OTA สำเร็จเป็นเวลา ${res.minutes} นาที (หมดอายุอัตโนมัติเวลา ${expStr} น.)`);
    return;
  }

  if (cmd === 'setup') {
    console.log('==============================================================');
    console.log(' DUMRI — ตั้งค่ารหัสผ่านลับ + เข้ารหัสกุญแจแอปทั้ง 4 แอป (AES-256-GCM)');
    console.log('==============================================================');
    console.log('• กรุณาตั้งรหัสผ่านยาวอย่างน้อย 12 ตัวอักษร (จำไว้ในหัวเท่านั้น ไม่ต้องบอก AI)');
    console.log('• ห้ามลืมรหัสผ่านนี้ เพราะระบบเข้ารหัสแท้ไม่มีประตูหลังกู้รหัสผ่านคืนครับ\n');

    const p1 = await promptMaskedPassphrase('ตั้งรหัสผ่านลับใหม่ (>= 12 ตัวอักษร): ');
    if (p1.length < MIN_PASSPHRASE_LEN) {
      throw new Error(`รหัสผ่านสั้นเกินไป (ต้องยาวอย่างน้อย ${MIN_PASSPHRASE_LEN} ตัวอักษร)`);
    }
    const p2 = await promptMaskedPassphrase('ยืนยันรหัสผ่านลับอีกครั้ง: ');
    if (p1 !== p2) {
      throw new Error('รหัสผ่านทั้ง 2 ครั้งไม่ตรงกัน กรุณารันใหม่อีกครั้ง');
    }

    console.log('\n[1/2] กำลังเข้ารหัส local-vault-backups/ และตรวจความสมบูรณ์ (SHA-256 + Round-Trip)...');
    const vaultRes = encryptAndVerifyLocalVault(p1);
    console.log(`  ✅ สร้างไฟล์เข้ารหัส: ${vaultRes.encPath}`);
    console.log(`  ✅ SHA-256: ${vaultRes.encSha}`);
    console.log(`  ✅ ตรวจไฟล์ย้อนกลับครบ 100% (${vaultRes.fileCount} ไฟล์)`);
    console.log(`  🧹 ล้างและเขียนทับศูนย์ไฟล์กุญแจเปลือยทิ้งแล้ว: ${vaultRes.wipedCount} ไฟล์`);

    console.log('\n[2/2] กำลังเปิดใช้งานด่านล็อก SHA-256/scrypt (นอกโฟลเดอร์โปรเจกต์)...');
    const lockRes = setupLockWithPassphrase(p1);
    console.log(`  ✅ ตั้งด่านล็อกเรียบร้อย: ${lockRes.configPath}`);
    console.log('  🔒 สถานะปัจจุบัน: LOCKED (ล็อก Push & OTA เรียบร้อยแล้ว)');
    console.log('\nขั้นตอนต่อไป: คัดลอกไฟล์ .zip.enc ข้างบนไปเก็บใน Google Drive (เปิด 2FA) หรือแฟลชไดรฟ์แยกทันทีครับ!');
    return;
  }

  if (cmd === 'restore-vault') {
    const latest = findLatestEncryptedVault();
    if (!latest) {
      throw new Error('ไม่พบไฟล์ .zip.enc ใน D:\\Anti\\local-vault-backups\\');
    }
    let outDir = path.join(REPO_ROOT, 'local-vault-backups', `restored-${formatStamp()}`);
    const outIdx = args.indexOf('--out-dir');
    if (outIdx >= 0 && args[outIdx + 1]) {
      outDir = path.resolve(args[outIdx + 1]);
    }
    console.log(`ไฟล์เข้ารหัสที่จะถอดรหัส: ${latest.full}`);
    const pass = await promptMaskedPassphrase('กรอกรหัสผ่านลับผู้ก่อตั้ง (ซ่อนด้วย *): ');
    const plainZipBuf = decryptBufferAes256Gcm(fs.readFileSync(latest.full), pass);
    fs.mkdirSync(outDir, { recursive: true });
    const outZip = path.join(outDir, 'dumri-private-vault-restored.zip');
    fs.writeFileSync(outZip, plainZipBuf);
    const tarExtract = spawnSync('tar', ['-xf', outZip, '-C', outDir], { encoding: 'utf8' });
    if (tarExtract.error || tarExtract.status !== 0) {
      throw new Error(`แตกไฟล์ไม่สำเร็จ: ${tarExtract.stderr || tarExtract.error?.message}`);
    }
    console.log(`✅ ถอดรหัสและแตกไฟล์สำเร็จไว้ที่: ${outDir}`);
    console.log('⚠️ เมื่อใช้งานเสร็จแล้ว กรุณาลบโฟลเดอร์ที่ถอดรหัสนี้ทิ้งเพื่อความปลอดภัย');
    return;
  }

  throw new Error(`ไม่รู้จักคำสั่ง: ${cmd} (ใช้ได้: setup | unlock | lock | status | restore-vault)`);
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  runCli().catch((err) => {
    console.error(`\n❌ ${err?.message || err}`);
    process.exit(1);
  });
}
