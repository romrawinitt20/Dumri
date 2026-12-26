const fs = require('fs');
const path = require('path');
const {
  IOSConfig,
  withAndroidManifest,
  withDangerousMod,
  withXcodeProject,
} = require('expo/config-plugins');

/**
 * DUMRI Expo Config Plugin: Native SOS Emergency Siren & Background Push Alert (v8+ Prep)
 *
 * Scoped STRICTLY to `customer` (includes rescue volunteers) and `admin` build variants.
 * Capabilities enabled on native v8+ builds (once `google-services.json` is added for Android
 * and APNs builds are installed on iOS):
 *  1. Generates deterministic Linear PCM 16-bit mono 8kHz Hi-Lo emergency siren WAV
 *     (`dumri_sos_siren.wav`, 2.1s, <30s iOS APNs compliant) into:
 *     - Android: `android/app/src/main/res/raw/dumri_sos_siren.wav`
 *     - iOS: `ios/<ProjectName>/dumri_sos_siren.wav` + Xcode resource registration
 *  2. Declares Google Play-safe Android permissions (`VIBRATE`, `RECEIVE_BOOT_COMPLETED`) —
 *     deliberately omits restricted `USE_FULL_SCREEN_INTENT` / `SYSTEM_ALERT_WINDOW`.
 *  3. Sets `extra.hasNativeSosAlertSound = true` so JS runtime upgrades channel to
 *     `dumri-sos-emergency-v2` safely without breaking legacy v7 OTA builds.
 */

const SOS_SIREN_PERMISSIONS = [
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
 * Builds a deterministic RIFF/WAVE 16-bit Linear PCM mono 8,000 Hz Hi-Lo emergency siren
 * alternating 960 Hz and 720 Hz across 3 cycles (2.10s total = 33,644 bytes).
 */
function buildSosSirenWavBuffer() {
  const sampleRate = 8000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const cycleSeconds = 0.7; // 0.35s Hi (960 Hz) + 0.35s Lo (720 Hz)
  const cycles = 3;
  const durationSec = cycleSeconds * cycles; // 2.10s
  const numSamples = Math.round(sampleRate * durationSec);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;

  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // AudioFormat = 1 (Linear PCM)
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  let phase = 0;
  const halfCycleSamples = Math.round(sampleRate * (cycleSeconds / 2));
  const fadeSamples = Math.round(sampleRate * 0.015);
  const endFadeSamples = Math.round(sampleRate * 0.06);

  for (let i = 0; i < numSamples; i++) {
    const posInCycle = i % (halfCycleSamples * 2);
    const freq = posInCycle < halfCycleSamples ? 960 : 720;
    phase += (2 * Math.PI * freq) / sampleRate;

    // Fundamental + soft 2nd & 3rd harmonics for unmistakable emergency siren clarity
    const raw =
      0.72 * Math.sin(phase) +
      0.18 * Math.sin(2 * phase) +
      0.1 * Math.sin(3 * phase);

    // Smooth click-free envelope on tone transitions & clip boundaries
    const posInHalf = posInCycle % halfCycleSamples;
    let env = 1.0;
    if (posInHalf < fadeSamples) {
      env = posInHalf / fadeSamples;
    } else if (posInHalf > halfCycleSamples - fadeSamples) {
      env = (halfCycleSamples - posInHalf) / fadeSamples;
    }
    if (i < fadeSamples) {
      env *= i / fadeSamples;
    } else if (i > numSamples - endFadeSamples) {
      env *= (numSamples - i) / endFadeSamples;
    }

    const sample = Math.max(-1, Math.min(1, raw * env * 0.88));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }

  return buf;
}

function withDumriSosManifest(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    for (const perm of SOS_SIREN_PERMISSIONS) {
      ensureUsesPermission(manifest, perm);
    }
    return mod;
  });
}

function withDumriSosAndroidResource(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const wavBuffer = buildSosSirenWavBuffer();
      const rawDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'raw'
      );
      fs.mkdirSync(rawDir, { recursive: true });
      fs.writeFileSync(path.join(rawDir, 'dumri_sos_siren.wav'), wavBuffer);
      return mod;
    },
  ]);
}

function withDumriSosIosResource(config) {
  config = withDangerousMod(config, [
    'ios',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const wavBuffer = buildSosSirenWavBuffer();
      const projectName = IOSConfig.XcodeUtils.getHackyProjectName(projectRoot, mod);
      const targetDir = path.join(mod.modRequest.platformProjectRoot, projectName);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'dumri_sos_siren.wav'), wavBuffer);
      return mod;
    },
  ]);

  config = withXcodeProject(config, (mod) => {
    const projectName = IOSConfig.XcodeUtils.getHackyProjectName(mod.modRequest.projectRoot, mod);
    IOSConfig.XcodeUtils.addResourceFileToGroup({
      filepath: path.join(projectName, 'dumri_sos_siren.wav'),
      groupName: projectName,
      project: mod.modResults,
      isBuildFile: true,
    });
    return mod;
  });

  return config;
}

function withDumriSosSiren(config) {
  config.extra = {
    ...(config.extra || {}),
    hasNativeSosAlertSound: true,
  };
  config = withDumriSosManifest(config);
  config = withDumriSosAndroidResource(config);
  config = withDumriSosIosResource(config);
  return config;
}

withDumriSosSiren.buildSosSirenWavBuffer = buildSosSirenWavBuffer;
withDumriSosSiren.withDumriSosIosResource = withDumriSosIosResource;
withDumriSosSiren.SOS_SIREN_PERMISSIONS = SOS_SIREN_PERMISSIONS;

module.exports = withDumriSosSiren;
