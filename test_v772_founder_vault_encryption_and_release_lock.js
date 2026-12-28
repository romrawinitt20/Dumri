const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  console.log('=== Running v7.72 Founder Vault Encryption & Release Lock Tests ===');

  const lockMod = await import(pathToFileURL(path.join(ROOT, 'scripts/founder-release-lock.mjs')).href);
  const {
    encryptBufferAes256Gcm,
    decryptBufferAes256Gcm,
    secureZeroAndDeleteFile,
    setupLockWithPassphrase,
    unlockWithPassphrase,
    lockSessionImmediately,
    getFounderReleaseLockStatus,
    assertFounderReleaseUnlocked,
  } = lockMod;

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'dumri-v772-test-'));
  const tmpLockDir = path.join(tmpBase, 'lock');

  try {
    // 1. AES-256-GCM round-trip + wrong-key rejection + DUMRIV1 compatibility
    const samplePass = 'Dumri-Test-Passphrase-987654!';
    const plainPayload = Buffer.from('SECRET_KEYSTORE_BINARY_DATA_CHECK_12345', 'utf8');
    const encBuf = encryptBufferAes256Gcm(plainPayload, samplePass);
    assert.strictEqual(encBuf.subarray(0, 8).toString('ascii'), 'DUMRIV1\0', 'Encrypted buffer must use DUMRIV1 header');
    const decBuf = decryptBufferAes256Gcm(encBuf, samplePass);
    assert.ok(decBuf.equals(plainPayload), 'Decrypted buffer must match original plaintext byte-for-byte');
    assert.throws(
      () => decryptBufferAes256Gcm(encBuf, 'Wrong-Passphrase-000000!'),
      'Wrong passphrase must fail AES-256-GCM auth tag verification'
    );
    const wipeTarget = path.join(tmpBase, 'secret.jks');
    fs.writeFileSync(wipeTarget, crypto.randomBytes(4096));
    assert.strictEqual(secureZeroAndDeleteFile(wipeTarget), true, 'secureZeroAndDeleteFile must return true');
    assert.strictEqual(fs.existsSync(wipeTarget), false, 'Wiped file must be removed');
    console.log('PASS [1/5]: AES-256-GCM DUMRIV1 round-trip, wrong-key auth-tag reject & zero-fill wipe verified');

    // 2. Setup stores only scrypt+SHA-256 verifier (zero plaintext) & starts LOCKED
    const notCfg = getFounderReleaseLockStatus({ lockDir: tmpLockDir });
    assert.strictEqual(notCfg.status, 'NOT_CONFIGURED');
    assert.strictEqual(assertFounderReleaseUnlocked('test', { lockDir: tmpLockDir }).ok, true);

    const setupRes = setupLockWithPassphrase(samplePass, { lockDir: tmpLockDir });
    assert.strictEqual(setupRes.locked, true, 'Must start LOCKED right after setup');
    const configRaw = fs.readFileSync(path.join(tmpLockDir, 'lock-config.json'), 'utf8');
    assert.ok(!configRaw.includes(samplePass), 'Plaintext passphrase MUST NEVER appear in lock-config.json');
    assert.throws(
      () => assertFounderReleaseUnlocked('git push', { lockDir: tmpLockDir }),
      /FOUNDER RELEASE LOCK/,
      'Armed lock must block release action while LOCKED'
    );
    console.log('PASS [2/5]: One-way scrypt+SHA-256 setup stores zero plaintext and defaults to LOCKED');

    // 3. Brute-force lockout after 5 wrong attempts
    const t0 = 1_800_000_000_000;
    for (let i = 0; i < 4; i += 1) {
      assert.throws(() => unlockWithPassphrase('Bad-Password-9999', { lockDir: tmpLockDir, nowMs: t0 + i * 1000 }));
    }
    assert.throws(
      () => unlockWithPassphrase('Bad-Password-9999', { lockDir: tmpLockDir, nowMs: t0 + 4000 }),
      /5 นาที/,
      '5th wrong attempt must trigger 5-minute cooldown'
    );
    assert.throws(
      () => unlockWithPassphrase(samplePass, { lockDir: tmpLockDir, nowMs: t0 + 10_000 }),
      /กรุณารอ/,
      'Even correct passphrase must be rejected during active cooldown'
    );
    console.log('PASS [3/5]: Wrong-passphrase rejection and 5-attempt brute-force cooldown verified');

    // 4. Successful unlock (15 min), tamper rejection, expiry & immediate re-lock
    const afterCooldown = t0 + 6 * 60 * 1000;
    const unlockRes = unlockWithPassphrase(samplePass, { lockDir: tmpLockDir, minutes: 15, nowMs: afterCooldown });
    assert.strictEqual(unlockRes.unlocked, true);
    assert.strictEqual(
      assertFounderReleaseUnlocked('OTA', { lockDir: tmpLockDir, nowMs: afterCooldown + 60_000 }).ok,
      true,
      'Unlocked session must pass within 15 minutes'
    );
    assert.throws(
      () => assertFounderReleaseUnlocked('OTA', { lockDir: tmpLockDir, nowMs: afterCooldown + 16 * 60 * 1000 }),
      /FOUNDER RELEASE LOCK/,
      'Expired session (>15 min) must immediately re-lock'
    );
    // Tampered session signature must fail closed
    const sessPath = path.join(tmpLockDir, 'unlock-session.json');
    const sessObj = JSON.parse(fs.readFileSync(sessPath, 'utf8'));
    sessObj.expiresAtMs = afterCooldown + 999_999_999;
    fs.writeFileSync(sessPath, JSON.stringify(sessObj));
    assert.throws(
      () => assertFounderReleaseUnlocked('OTA', { lockDir: tmpLockDir, nowMs: afterCooldown + 60_000 }),
      /FOUNDER RELEASE LOCK/,
      'Tampered unlock-session.json signature must fail closed'
    );
    // Re-unlock then lock immediately
    unlockWithPassphrase(samplePass, { lockDir: tmpLockDir, minutes: 15, nowMs: afterCooldown + 20_000 });
    lockSessionImmediately({ lockDir: tmpLockDir });
    assert.throws(
      () => assertFounderReleaseUnlocked('git push', { lockDir: tmpLockDir, nowMs: afterCooldown + 21_000 }),
      /FOUNDER RELEASE LOCK/,
      'lockSessionImmediately must block immediately'
    );
    console.log('PASS [4/5]: 15-min HMAC unlock, expiry, tamper fail-closed & immediate re-lock verified');

    // 5. Wiring across security-gate, both OTA scripts, 4 .bat launchers, .easignore, Rule #56 & package.json
    const gateSrc = read('scripts/security-gate.mjs');
    const otaLowSrc = read('scripts/publish-ota-8ch-lowmem.mjs');
    const otaStdSrc = read('scripts/ota-update.mjs');
    const easIgnoreSrc = read('.easignore');
    const agentsSrc = read('AGENTS.md');
    const pkg = JSON.parse(read('package.json'));

    assert.ok(gateSrc.includes('assertFounderReleaseUnlocked') && gateSrc.includes('--require-founder-unlock'), 'security-gate.mjs must enforce Founder Release Lock');
    assert.ok(
      otaLowSrc.includes('assertFounderReleaseUnlocked') &&
        otaLowSrc.indexOf('assertFounderReleaseUnlocked') < otaLowSrc.indexOf('!skipGate'),
      'publish-ota-8ch-lowmem.mjs must enforce lock unconditionally before --skip-gate check'
    );
    assert.ok(
      otaStdSrc.includes('assertFounderReleaseUnlocked') &&
        otaStdSrc.indexOf('assertFounderReleaseUnlocked') < otaStdSrc.indexOf('!skipGate'),
      'ota-update.mjs must enforce lock unconditionally before --skip-gate check'
    );
    for (const bat of [
      'founder-1-setup-lock-and-encrypt-vault.bat',
      'founder-2-unlock-15min.bat',
      'founder-3-lock-now.bat',
      'founder-4-decrypt-vault.bat',
    ]) {
      assert.ok(fs.existsSync(path.join(ROOT, bat)), `Missing launcher ${bat}`);
    }
    assert.ok(easIgnoreSrc.includes('founder-*.bat'), '.easignore must exclude founder-*.bat');
    assert.ok(agentsSrc.includes('ข้อ 56'), 'AGENTS.md must include Rule #56');
    assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must retain 33 deps');
    console.log('PASS [5/5]: Gate/OTA unconditional lock wiring, 4 .bat launchers, Rule #56 & 33 deps verified');

    console.log('\nALL PASS (5/5) — test_v772_founder_vault_encryption_and_release_lock.js');
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
