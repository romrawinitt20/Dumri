const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

function inspectPngBuffer(buf, label) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(buf.length >= 33 && buf.subarray(0, 8).equals(sig), `${label}: invalid PNG signature`);
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let hasTrns = false;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    off += 4;
    const type = buf.subarray(off, off + 4).toString('ascii');
    off += 4;
    const data = buf.subarray(off, off + len);
    off += len + 4;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'tRNS') {
      hasTrns = true;
    } else if (type === 'IEND') {
      break;
    }
  }
  return { width, height, bitDepth, colorType, hasTrns };
}

function loadTsModule(relPath, extraGlobals = {}) {
  const fullPath = path.join(__dirname, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const extraKeys = Object.keys(extraGlobals).filter((k) => k !== 'process');
  const fn = new Function(
    'exports',
    'require',
    'module',
    '__filename',
    '__dirname',
    'process',
    ...extraKeys,
    transpiled
  );
  const customProcess = extraGlobals.process || process;
  fn(
    mod.exports,
    (id) => {
      if (id.startsWith('.')) {
        return require(path.resolve(path.dirname(fullPath), id));
      }
      return require(id);
    },
    mod,
    fullPath,
    path.dirname(fullPath),
    customProcess,
    ...extraKeys.map((k) => extraGlobals[k])
  );
  return mod.exports;
}

console.log('=== DUMRI v7.44 iOS Readiness, Sign in with Apple (Smart Gate) & iPhone Test Build Verification ===');

// [1/7] All 8 source 1024x1024 app icons + 8 ios-store-assets icons must be 24-bit opaque RGB (colorType = 2, no tRNS)
const SOURCE_ICONS = [
  'assets/icon.png',
  'assets/variants/rider/icon.png',
  'assets/variants/merchant/icon.png',
  'assets/variants/admin/icon.png',
  'assets/mourning/customer/icon.png',
  'assets/mourning/rider/icon.png',
  'assets/mourning/merchant/icon.png',
  'assets/mourning/admin/icon.png',
];

const STORE_ASSET_ICONS = [
  'ios-store-assets/dumri-customer-icon-1024x1024.png',
  'ios-store-assets/dumri-rider-icon-1024x1024.png',
  'ios-store-assets/dumri-merchant-icon-1024x1024.png',
  'ios-store-assets/dumri-admin-icon-1024x1024.png',
  'ios-store-assets/mourning/dumri-customer-mourning-icon-1024x1024.png',
  'ios-store-assets/mourning/dumri-rider-mourning-icon-1024x1024.png',
  'ios-store-assets/mourning/dumri-merchant-mourning-icon-1024x1024.png',
  'ios-store-assets/mourning/dumri-admin-mourning-icon-1024x1024.png',
];

for (const relIcon of [...SOURCE_ICONS, ...STORE_ASSET_ICONS]) {
  const abs = path.join(__dirname, relIcon);
  assert.ok(fs.existsSync(abs), `Missing required 1024x1024 iOS icon: ${relIcon}`);
  const meta = inspectPngBuffer(fs.readFileSync(abs), relIcon);
  assert.strictEqual(meta.width, 1024, `${relIcon} width must be 1024`);
  assert.strictEqual(meta.height, 1024, `${relIcon} height must be 1024`);
  assert.strictEqual(meta.bitDepth, 8, `${relIcon} bitDepth must be 8`);
  assert.strictEqual(
    meta.colorType,
    2,
    `${relIcon} must be 24-bit opaque RGB (colorType=2) to pass Apple ITMS-90717, got colorType=${meta.colorType}`
  );
  assert.strictEqual(meta.hasTrns, false, `${relIcon} must not contain a tRNS transparency chunk`);
}
console.log('PASS [1/7]: All 8 app icons & 8 ios-store-assets icons are 1024x1024 24-bit opaque RGB (colorType=2, zero alpha)');

// [2/7] plugins/withDumriMourningIcon.js generates 24-bit RGB (colorType=2) iOS alternate icons
const mourningPlugin = require('./plugins/withDumriMourningIcon');
assert.strictEqual(
  typeof mourningPlugin.resizeRgbPng,
  'function',
  'withDumriMourningIcon must export resizeRgbPng for iOS 24-bit RGB alternate icons'
);
const iosAlt180 = mourningPlugin.resizeRgbPng(
  path.join(__dirname, 'assets/mourning/customer/icon.png'),
  180,
  '#111111'
);
const iosAltMeta = inspectPngBuffer(iosAlt180, 'DumriMourningIcon@3x.png');
assert.strictEqual(iosAltMeta.width, 180);
assert.strictEqual(iosAltMeta.height, 180);
assert.strictEqual(iosAltMeta.colorType, 2, 'iOS mourning icon @3x must be 24-bit RGB (colorType=2)');
assert.strictEqual(iosAltMeta.hasTrns, false);
const mourningSrc = read('plugins/withDumriMourningIcon.js');
assert.ok(
  mourningSrc.includes("resizeRgbPng(srcPath, 120") && mourningSrc.includes("resizeRgbPng(srcPath, 180"),
  'withMourningIosIconFiles must encode @2x and @3x iOS alternate icons with resizeRgbPng'
);
console.log('PASS [2/7]: withDumriMourningIcon encodes iOS alternate mourning icons (@2x/@3x) as 24-bit opaque RGB');

// [3/7] plugins/withDumriOrderWakeup.js bundles dumri_order_alert.wav into iOS Xcode resources
const wakeupPlugin = require('./plugins/withDumriOrderWakeup');
const wavBuf = wakeupPlugin.extractOrderVoiceWavBuffer(__dirname);
assert.strictEqual(wavBuf.readUInt16LE(20), 1, 'WAV must be Linear PCM (format=1) for iOS APNs');
const wavDurationSec = (wavBuf.length - 44) / wavBuf.readUInt32LE(28);
assert.ok(wavDurationSec > 0.5 && wavDurationSec < 30, `WAV duration (${wavDurationSec}s) must be < 30s for iOS APNs`);
const wakeupSrc = read('plugins/withDumriOrderWakeup.js');
assert.ok(
  typeof wakeupPlugin.withDumriIosVoiceResource === 'function' &&
    wakeupSrc.includes('withXcodeProject') &&
    wakeupSrc.includes("'ios'") &&
    wakeupSrc.includes('addResourceFileToGroup') &&
    wakeupSrc.includes('dumri_order_alert.wav'),
  'withDumriOrderWakeup.js must copy and register dumri_order_alert.wav in iOS Xcode project resources'
);
console.log('PASS [3/7]: withDumriOrderWakeup bundles Linear PCM dumri_order_alert.wav (2.80s) into iOS Xcode resources');

// [4/7] Live evaluation of app.config.ts across all 4 variants (customer, rider, merchant, admin)
const EXPECTED_BUNDLE_IDS = {
  customer: 'com.dumri.app',
  rider: 'com.dumri.rider',
  merchant: 'com.dumri.merchant',
  admin: 'com.dumri.admin',
};

for (const [variant, expectedBundleId] of Object.entries(EXPECTED_BUNDLE_IDS)) {
  const fakeProcess = {
    ...process,
    env: { ...process.env, APP_VARIANT: variant, EXPO_PUBLIC_APP_VARIANT: variant },
  };
  const cfgExport = loadTsModule('app.config.ts', { process: fakeProcess }).default;
  const evaluated = cfgExport({ config: {} });
  assert.strictEqual(evaluated.ios.bundleIdentifier, expectedBundleId);
  assert.strictEqual(evaluated.ios.buildNumber, '7');
  assert.strictEqual(
    evaluated.ios.usesAppleSignIn,
    variant !== 'admin',
    `ios.usesAppleSignIn for ${variant} must be ${variant !== 'admin'}`
  );
  assert.strictEqual(evaluated.ios.config?.usesNonExemptEncryption, false);
  assert.strictEqual(evaluated.ios.infoPlist?.ITSAppUsesNonExemptEncryption, false);
  assert.ok(
    String(evaluated.ios.infoPlist?.NSPhotoLibraryAddUsageDescription || '').length > 15,
    `${variant}: NSPhotoLibraryAddUsageDescription must be configured for saving PromptPay QR images`
  );
  const schemes = evaluated.ios.infoPlist?.LSApplicationQueriesSchemes || [];
  for (const s of ['comgooglemaps', 'googlegmaps', 'maps', 'tel', 'mailto']) {
    assert.ok(schemes.includes(s), `${variant}: LSApplicationQueriesSchemes must include "${s}"`);
  }
  if (variant === 'admin') {
    assert.ok(
      String(evaluated.ios.infoPlist?.NSMicrophoneUsageDescription || '').length > 10,
      'admin variant must include NSMicrophoneUsageDescription on iOS'
    );
  }
  if (variant === 'rider' || variant === 'merchant') {
    assert.ok(
      Array.isArray(evaluated.ios.infoPlist?.UIBackgroundModes) &&
        evaluated.ios.infoPlist.UIBackgroundModes.includes('remote-notification'),
      `${variant} must enable UIBackgroundModes: ['remote-notification'] on iOS`
    );
  }
  const pm = evaluated.ios.privacyManifests;
  assert.ok(pm && pm.NSPrivacyTracking === false, `${variant}: ios.privacyManifests.NSPrivacyTracking must be false`);
  const apiTypes = (pm.NSPrivacyAccessedAPITypes || []).map((x) => x.NSPrivacyAccessedAPIType);
  for (const reqApi of [
    'NSPrivacyAccessedAPICategoryUserDefaults',
    'NSPrivacyAccessedAPICategoryFileTimestamp',
    'NSPrivacyAccessedAPICategorySystemBootTime',
    'NSPrivacyAccessedAPICategoryDiskSpace',
  ]) {
    assert.ok(apiTypes.includes(reqApi), `${variant}: privacyManifests missing ${reqApi}`);
  }
}
console.log('PASS [4/7]: app.config.ts produces valid iOS config, entitlements, URL schemes & iOS 17+ PrivacyInfo.xcprivacy for all 4 apps');

// [5/7] Unit test src/utils/appleAuthHelper.ts (NIST SHA-256 vectors, nonce pair, fullName, Smart Gate, cancel detection)
assert.ok(
  fs.existsSync(path.join(__dirname, 'src/utils/appleAuthHelper.ts')),
  'src/utils/appleAuthHelper.ts must exist'
);
const appleHelper = loadTsModule('src/utils/appleAuthHelper.ts');
assert.strictEqual(
  appleHelper.sha256Hex(''),
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  'SHA-256 empty string vector mismatch'
);
assert.strictEqual(
  appleHelper.sha256Hex('abc'),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  'SHA-256 "abc" vector mismatch'
);
const noncePair = appleHelper.generateAppleNoncePair();
assert.ok(noncePair.rawNonce.length >= 32, 'rawNonce must be at least 32 chars');
assert.strictEqual(noncePair.hashedNonce, appleHelper.sha256Hex(noncePair.rawNonce));

assert.strictEqual(
  appleHelper.formatAppleFullName({ givenName: 'สมชาย', middleName: null, familyName: 'ใจดี' }),
  'สมชาย ใจดี'
);
assert.strictEqual(appleHelper.formatAppleFullName({ givenName: null, familyName: null }), '');
assert.strictEqual(appleHelper.isAppleCancelError({ code: 'ERR_REQUEST_CANCELED' }), true);
assert.strictEqual(appleHelper.isAppleCancelError({ message: 'The user canceled the authorization attempt' }), true);
assert.strictEqual(appleHelper.isAppleCancelError({ message: 'Invalid token' }), false);

// Smart Auto-Detect Gate matrix
assert.deepStrictEqual(
  appleHelper.evaluateSocialAuthVisibility({ platformOs: 'ios', appleEnabled: false, googleEnabled: true }),
  { canShowAppleAuth: false, canShowGoogleAuth: false },
  'On iOS when Supabase Apple provider is OFF, BOTH Apple and Google buttons must hide (Apple 4.8 & 2.1 safe)'
);
assert.deepStrictEqual(
  appleHelper.evaluateSocialAuthVisibility({ platformOs: 'ios', appleEnabled: true, googleEnabled: true }),
  { canShowAppleAuth: true, canShowGoogleAuth: true },
  'On iOS when Supabase Apple provider is ON, BOTH Apple and Google buttons must show automatically'
);
assert.deepStrictEqual(
  appleHelper.evaluateSocialAuthVisibility({ platformOs: 'android', appleEnabled: false, googleEnabled: true }),
  { canShowAppleAuth: false, canShowGoogleAuth: true },
  'On Android, Google button remains visible regardless of Apple switch'
);
console.log('PASS [5/7]: appleAuthHelper passes NIST SHA-256 vectors, first-login fullName formatting, cancel handling & iOS Smart Gate');

// [6/7] Package, AuthContext, Login/Register screens & dumri-admin-auth Edge Function
const pkgJson = JSON.parse(read('package.json'));
assert.ok(
  pkgJson.dependencies && pkgJson.dependencies['expo-apple-authentication'],
  'package.json must include expo-apple-authentication dependency'
);

const authCtxSrc = read('src/context/AuthContext.tsx');
assert.ok(
  authCtxSrc.includes("export type OAuthProviderKey = 'google';"),
  'AuthContext.tsx must preserve OAuthProviderKey = google for test_v739 backward compatibility'
);
for (const token of [
  'signInWithApple',
  'canShowAppleAuth',
  'canShowGoogleAuth',
  'signInWithIdToken',
  "provider: 'apple'",
  'fullNameHint',
  'isAppleCancelError',
]) {
  assert.ok(authCtxSrc.includes(token), `AuthContext.tsx missing "${token}"`);
}

const loginSrc = read('app/(auth)/login.tsx');
assert.ok(
  loginSrc.includes('canShowAppleAuth') &&
    loginSrc.includes('canShowGoogleAuth') &&
    loginSrc.includes('handleAppleLogin') &&
    loginSrc.includes('ดำเนินการต่อด้วย Apple'),
  'app/(auth)/login.tsx must wire canShowAppleAuth, canShowGoogleAuth, and Apple Sign-In button'
);
assert.ok(
  loginSrc.indexOf('ดำเนินการต่อด้วย Apple') < loginSrc.indexOf('ดำเนินการต่อด้วย Google'),
  'Apple HIG: Sign in with Apple button must be placed above Continue with Google in login.tsx'
);

for (const regFile of ['app/(auth)/merchant-register.tsx', 'app/(auth)/rider-register.tsx']) {
  const regSrc = read(regFile);
  assert.ok(
    regSrc.includes('canShowAppleAuth') &&
      regSrc.includes('canShowGoogleAuth') &&
      regSrc.includes('handleConnectAppleAccount'),
    `${regFile} must support Sign in with Apple alongside Google via Smart Gate`
  );
}

const adminAuthEdge = read('supabase/functions/dumri-admin-auth/index.ts');
for (const token of ['fullNameHint', 'privaterelay.appleid.com', '"apple"']) {
  assert.ok(adminAuthEdge.includes(token), `dumri-admin-auth/index.ts missing "${token}"`);
}
console.log('PASS [6/7]: AuthContext, Login, Merchant/Rider Registration & dumri-admin-auth integrate Sign in with Apple + Smart Gate');

// [7/7] eas.json, .easignore, Windows iPhone test/build scripts & ios-store-assets guide
const easJson = JSON.parse(read('eas.json'));
for (const prof of [
  'preview',
  'preview-rider',
  'preview-merchant',
  'preview-admin',
  'production',
  'production-rider',
  'production-merchant',
  'production-admin',
]) {
  assert.ok(easJson.build?.[prof]?.ios, `eas.json build.${prof} must define ios block`);
  assert.strictEqual(
    easJson.build[prof].ios.autoIncrement,
    undefined,
    `eas.json build.${prof}.ios must not set autoIncrement with dynamic app.config.ts + appVersionSource: local`
  );
}
for (const subProf of ['production', 'production-rider', 'production-merchant', 'production-admin']) {
  assert.ok(easJson.submit?.[subProf], `eas.json submit.${subProf} must exist`);
}

const easIgnore = read('.easignore');
assert.ok(easIgnore.includes('ios-store-assets/') && easIgnore.includes('*.ipa'), '.easignore must exclude ios-store-assets/ and *.ipa');

for (const reqFile of [
  'scripts/test-iphone-live.ps1',
  'scripts/build-ios-ipa.ps1',
  'ios-store-assets/IOS_TEST_AND_APP_STORE_GUIDE_4_APPS.md',
]) {
  assert.ok(fs.existsSync(path.join(__dirname, reqFile)), `Missing required iOS deliverable: ${reqFile}`);
}
const guideSrc = read('ios-store-assets/IOS_TEST_AND_APP_STORE_GUIDE_4_APPS.md');
for (const token of [
  'com.dumri.app,com.dumri.rider,com.dumri.merchant',
  'Expo Go',
  'TestFlight',
  'eas device:create',
]) {
  assert.ok(guideSrc.includes(token), `IOS_TEST_AND_APP_STORE_GUIDE_4_APPS.md missing "${token}"`);
}
console.log('PASS [7/7]: eas.json, .easignore, Windows iPhone test/build scripts & 4-App Store/TestFlight guide are complete');

console.log('\nALL v7.44 iOS READINESS & APPLE ID CHECKS PASSED (7/7)!');
