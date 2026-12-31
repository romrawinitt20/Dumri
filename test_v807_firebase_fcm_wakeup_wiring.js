'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.resolve(__dirname);
const EXPECTED_PACKAGES = [
  'com.dumri.app',
  'com.dumri.rider',
  'com.dumri.merchant',
  'com.dumri.admin',
];

function loadAppConfigForVariant(variant, extraEnv = {}) {
  const srcPath = path.join(ROOT, 'app.config.ts');
  const src = fs.readFileSync(srcPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: srcPath,
  }).outputText;

  const savedEnv = {};
  const keys = ['APP_VARIANT', 'EXPO_PUBLIC_APP_VARIANT', 'GOOGLE_SERVICES_JSON', 'GOOGLE_SERVICE_INFO_PLIST'];
  for (const k of keys) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  process.env.APP_VARIANT = variant;
  process.env.EXPO_PUBLIC_APP_VARIANT = variant;
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }

  try {
    const mod = { exports: {} };
    const sandbox = {
      module: mod,
      exports: mod.exports,
      require,
      __dirname: ROOT,
      __filename: srcPath,
      process,
      console,
    };
    vm.runInNewContext(transpiled, sandbox, { filename: srcPath });
    const fn = mod.exports.default || mod.exports;
    assert.equal(typeof fn, 'function', 'app.config.ts must export a default factory function');
    return fn({ config: {} });
  } finally {
    for (const k of keys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('=== test_v807_firebase_fcm_wakeup_wiring.js ===');

test('1. .gitignore blocks all Firebase configs and service account keys', () => {
  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  for (const entry of [
    'google-services.json',
    'google-services-*.json',
    'GoogleService-Info.plist',
    'GoogleService-Info-*.plist',
    'firebase/',
    'credentials/',
    '*firebase-adminsdk*.json',
  ]) {
    assert.ok(gi.includes(entry), `.gitignore missing required entry: ${entry}`);
  }
});

test('2. All 4 variants expose versionCode 8, buildNumber "8", runtimeVersion, and expo-notifications defaultChannel', () => {
  const expectations = {
    customer: { pkg: 'com.dumri.app', channel: 'dumri-orders-alert-v4', color: '#EAB308', wakeup: false },
    rider: { pkg: 'com.dumri.rider', channel: 'dumri-orders-alert-v4-voice', color: '#0F172A', wakeup: true },
    merchant: { pkg: 'com.dumri.merchant', channel: 'dumri-orders-alert-v4-voice', color: '#0F172A', wakeup: true },
    admin: { pkg: 'com.dumri.admin', channel: 'dumri-orders-alert-v4', color: '#0F172A', wakeup: false },
  };

  for (const [variant, exp] of Object.entries(expectations)) {
    const cfg = loadAppConfigForVariant(variant);
    assert.equal(cfg.android.package, exp.pkg, `${variant}: package mismatch`);
    assert.equal(cfg.android.versionCode, 8, `${variant}: versionCode must be 8`);
    assert.equal(cfg.ios.buildNumber, '8', `${variant}: ios.buildNumber must be "8"`);
    assert.equal(cfg.runtimeVersion, `1.0.0-${variant}`, `${variant}: runtimeVersion mismatch`);

    const notifPlugin = (cfg.plugins || []).find(
      (p) => Array.isArray(p) && p[0] === 'expo-notifications'
    );
    assert.ok(notifPlugin, `${variant}: missing expo-notifications config plugin`);
    assert.equal(notifPlugin[1].defaultChannel, exp.channel, `${variant}: defaultChannel mismatch`);
    assert.equal(notifPlugin[1].color, exp.color, `${variant}: notification color mismatch`);

    const hasWakeupPlugin = (cfg.plugins || []).includes('./plugins/withDumriOrderWakeup');
    assert.equal(hasWakeupPlugin, exp.wakeup, `${variant}: wakeup plugin mismatch`);
  }
});

test('3. withDumriOrderWakeup sets extra.hasNativeOrderAlertSound and extracts valid RIFF/WAVE voice buffer', () => {
  const plugin = require(path.join(ROOT, 'plugins', 'withDumriOrderWakeup.js'));
  const wavBuf = plugin.extractOrderVoiceWavBuffer(ROOT);
  assert.ok(Buffer.isBuffer(wavBuf) && wavBuf.length > 44, 'WAV buffer must exceed 44-byte header');
  assert.equal(wavBuf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wavBuf.toString('ascii', 8, 12), 'WAVE');

  const outCfg = plugin({ name: 'test', slug: 'dumri', extra: {} });
  assert.equal(outCfg.extra.hasNativeOrderAlertSound, true);
});

test('4. android.googleServicesFile resolves both local workspace file and external GOOGLE_SERVICES_JSON env path', () => {
  const tmpFile = path.join(os.tmpdir(), `dumri-gs-test-${process.pid}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify({ project_info: { project_id: 'dumri-platform' }, client: [] }), 'utf8');
  try {
    const extCfg = loadAppConfigForVariant('merchant', { GOOGLE_SERVICES_JSON: tmpFile });
    assert.equal(extCfg.android.googleServicesFile, path.resolve(tmpFile));
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }

  const localGsPath = path.join(ROOT, 'google-services.json');
  if (fs.existsSync(localGsPath)) {
    const localCfg = loadAppConfigForVariant('merchant');
    assert.equal(localCfg.android.googleServicesFile, './google-services.json');
  }
});

test('5. Local google-services.json (when present) contains all 4 DUMRI Android packages', () => {
  const localGsPath = path.join(ROOT, 'google-services.json');
  if (!fs.existsSync(localGsPath)) {
    console.log('  INFO: google-services.json not present in this checkout (CI fallback)');
    return;
  }
  const gs = JSON.parse(fs.readFileSync(localGsPath, 'utf8'));
  const pkgs = (gs.client || [])
    .map((c) => c?.client_info?.android_client_info?.package_name)
    .filter(Boolean);
  for (const expected of EXPECTED_PACKAGES) {
    assert.ok(pkgs.includes(expected), `google-services.json missing client package: ${expected}`);
  }
});

test('6. Git working tree never tracks or exposes google-services.json or credentials/firebase-service-account.json', () => {
  const statusOut = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  assert.ok(!statusOut.includes('google-services.json'), 'google-services.json leaked into git status!');
  assert.ok(!statusOut.includes('firebase-service-account.json'), 'firebase-service-account.json leaked into git status!');
  assert.ok(!statusOut.includes('credentials/'), 'credentials/ leaked into git status!');
});

test('7. GitHub Actions Android build workflow uses official eas env:pull and ignores .eas/', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-android-apks.yml'), 'utf8');
  assert.ok(yml.includes('Materialize google-services.json from EAS Environment'), 'Missing EAS env fetch step');
  assert.ok(yml.includes('eas env:pull'), 'Workflow must use official eas env:pull command');
  assert.ok(!yml.includes('eas-cli", "build"'), 'Workflow must NOT import private eas-cli/build internals');
  assert.ok(yml.includes('GOOGLE_SERVICES_JSON'), 'Workflow must read GOOGLE_SERVICES_JSON');
  assert.ok(yml.includes('fs.copyFileSync(gsSrc, "google-services.json")'), 'Workflow must copy pulled file to google-services.json');
  assert.ok(yml.includes('fs.rmSync(".eas", { recursive: true, force: true })'), 'Workflow must clean up .eas temp dir');

  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  const ei = fs.readFileSync(path.join(ROOT, '.easignore'), 'utf8');
  assert.ok(gi.includes('.eas/'), '.gitignore must include .eas/');
  assert.ok(ei.includes('.eas/'), '.easignore must include .eas/');
});

console.log(`\nALL ${passed}/${passed} assertions passed in test_v807_firebase_fcm_wakeup_wiring.js`);
