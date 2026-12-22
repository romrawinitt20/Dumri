const fs = require('fs');
const path = require('path');
const {
  IOSConfig,
  withAndroidManifest,
  withDangerousMod,
  withXcodeProject,
} = require('expo/config-plugins');

/**
 * DUMRI Expo Config Plugin: Native Android Order Wake-Up & Custom Thai Voice Alert Sound (v8+ Prep)
 *
 * Scoped STRICTLY to `merchant` and `rider` build variants (never `customer` or `admin`).
 * Capabilities enabled on native v8+ builds (once `google-services.json` is added):
 *  1. Extracts `DUMRI_HUMAN_ORDER_VOICE_BASE64` from `src/assets/sounds/orderVoiceAudio.ts`
 *     into `android/app/src/main/res/raw/dumri_order_alert.wav` so Android OS plays the
 *     real Thai voice alert even when the app is minimized or screen is locked.
 *  2. Declares Google Play-compliant Android permissions for order alerts:
 *     WAKE_LOCK, VIBRATE, RECEIVE_BOOT_COMPLETED (NO USE_FULL_SCREEN_INTENT or SYSTEM_ALERT_WINDOW,
 *     which Google Play restricts on Android 14+ to alarm/phone-call apps).
 *  3. Marks `MainActivity` with `android:showWhenLocked="true"` and `android:turnScreenOn="true"`.
 *  4. Sets `extra.hasNativeOrderAlertSound = true` so JS runtime upgrades channel to v3 safely
 *     without breaking legacy v7 OTA builds.
 */

const WAKEUP_PERMISSIONS = [
  'android.permission.WAKE_LOCK',
  'android.permission.VIBRATE',
  'android.permission.RECEIVE_BOOT_COMPLETED',
];

function ensureUsesPermission(manifest, name) {
  manifest['uses-permission'] = manifest['uses-permission'] || [];
  const existing = manifest['uses-permission'].find(
    (item) => item?.$?.['android:name'] === name
  );
  if (!existing) {
    manifest['uses-permission'].push({
      $: { 'android:name': name },
    });
  }
}

/**
 * Extracts and validates the RIFF/WAVE binary buffer from `src/assets/sounds/orderVoiceAudio.ts`.
 */
function extractOrderVoiceWavBuffer(projectRoot) {
  const voiceFile = path.join(projectRoot, 'src', 'assets', 'sounds', 'orderVoiceAudio.ts');
  if (!fs.existsSync(voiceFile)) {
    throw new Error(`[withDumriOrderWakeup] Missing voice source file: ${voiceFile}`);
  }
  const src = fs.readFileSync(voiceFile, 'utf8');
  const match = src.match(
    /export\s+const\s+DUMRI_HUMAN_ORDER_VOICE_BASE64\s*=\s*['"]([A-Za-z0-9+/=\s]+)['"]/
  );
  if (!match || !match[1]) {
    throw new Error(
      '[withDumriOrderWakeup] Could not extract DUMRI_HUMAN_ORDER_VOICE_BASE64 from orderVoiceAudio.ts'
    );
  }
  const cleanB64 = match[1].replace(/\s+/g, '');
  const buf = Buffer.from(cleanB64, 'base64');
  if (
    buf.length < 44 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    throw new Error('[withDumriOrderWakeup] Decoded audio buffer is not a valid RIFF/WAVE file');
  }
  return buf;
}

function withDumriWakeupManifest(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;

    for (const perm of WAKEUP_PERMISSIONS) {
      ensureUsesPermission(manifest, perm);
    }

    const appNode = (manifest.application || [])[0];
    if (appNode && Array.isArray(appNode.activity)) {
      const mainActivity = appNode.activity.find((act) => {
        const name = String(act?.$?.['android:name'] || '');
        return name === '.MainActivity' || name.endsWith('.MainActivity');
      });
      if (mainActivity && mainActivity.$) {
        mainActivity.$['android:showWhenLocked'] = 'true';
        mainActivity.$['android:turnScreenOn'] = 'true';
      }
    }

    return mod;
  });
}

function withDumriRawVoiceResource(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const wavBuffer = extractOrderVoiceWavBuffer(projectRoot);
      const rawDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'raw'
      );
      fs.mkdirSync(rawDir, { recursive: true });
      fs.writeFileSync(path.join(rawDir, 'dumri_order_alert.wav'), wavBuffer);
      return mod;
    },
  ]);
}

/**
 * Bundles `dumri_order_alert.wav` (2.80s 16-bit Linear PCM) directly into the iOS Main App Bundle
 * so APNs push notifications (`sound: "dumri_order_alert.wav"`) play the real Thai voice alert
 * on iPhone lockscreen and background states.
 */
function withDumriIosVoiceResource(config) {
  config = withDangerousMod(config, [
    'ios',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const wavBuffer = extractOrderVoiceWavBuffer(projectRoot);
      const projectName = IOSConfig.XcodeUtils.getHackyProjectName(projectRoot, mod);
      const targetDir = path.join(mod.modRequest.platformProjectRoot, projectName);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'dumri_order_alert.wav'), wavBuffer);
      return mod;
    },
  ]);

  config = withXcodeProject(config, (mod) => {
    const projectName = IOSConfig.XcodeUtils.getHackyProjectName(mod.modRequest.projectRoot, mod);
    IOSConfig.XcodeUtils.addResourceFileToGroup({
      filepath: path.join(projectName, 'dumri_order_alert.wav'),
      groupName: projectName,
      project: mod.modResults,
      isBuildFile: true,
    });
    return mod;
  });

  return config;
}

function withDumriOrderWakeup(config) {
  config.extra = {
    ...(config.extra || {}),
    hasNativeOrderAlertSound: true,
  };
  config = withDumriWakeupManifest(config);
  config = withDumriRawVoiceResource(config);
  config = withDumriIosVoiceResource(config);
  return config;
}

withDumriOrderWakeup.extractOrderVoiceWavBuffer = extractOrderVoiceWavBuffer;
withDumriOrderWakeup.withDumriIosVoiceResource = withDumriIosVoiceResource;
withDumriOrderWakeup.WAKEUP_PERMISSIONS = WAKEUP_PERMISSIONS;

module.exports = withDumriOrderWakeup;
