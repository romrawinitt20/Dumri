const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {
  AndroidConfig,
  IOSConfig,
  withAndroidColors,
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
  withXcodeProject,
} = require('expo/config-plugins');

const { Colors, Manifest } = AndroidConfig;

const ANDROID_RES_PATH = 'android/app/src/main/res/';
const LEGACY_BASELINE_PX = 48;
const ADAPTIVE_BASELINE_PX = 108;
const DPI_VALUES = {
  mdpi: { folderName: 'mipmap-mdpi', scale: 1 },
  hdpi: { folderName: 'mipmap-hdpi', scale: 1.5 },
  xhdpi: { folderName: 'mipmap-xhdpi', scale: 2 },
  xxhdpi: { folderName: 'mipmap-xxhdpi', scale: 3 },
  xxxhdpi: { folderName: 'mipmap-xxxhdpi', scale: 4 },
};

const MOURNING_BACKGROUND_COLOR_NAME = 'iconBackgroundMourning';
const MOURNING_LAUNCHER_XML = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/${MOURNING_BACKGROUND_COLOR_NAME}"/>
    <foreground android:drawable="@mipmap/ic_launcher_mourning_foreground"/>
</adaptive-icon>
`;

// -------------------- Self-Contained Pure Node PNG Resizer (for Node 18..27+) --------------------

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePngRgba(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error(`Invalid PNG file: ${filePath}`);
  }
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  let palette = null;
  let trns = null;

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
      colorType = data[9];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);
  let rOff = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[rOff++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rOff++];
      const a = x >= bpp ? recon[rowStart + x - bpp] : 0;
      const b = y > 0 ? recon[rowStart - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[rowStart - stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + Math.floor((a + b) / 2)) & 0xff;
      else if (filter === 4) out = (val + paethPredictor(a, b, c)) & 0xff;
      recon[rowStart + x] = out;
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (colorType === 6) {
      rgba[i * 4] = recon[i * 4];
      rgba[i * 4 + 1] = recon[i * 4 + 1];
      rgba[i * 4 + 2] = recon[i * 4 + 2];
      rgba[i * 4 + 3] = recon[i * 4 + 3];
    } else if (colorType === 2) {
      rgba[i * 4] = recon[i * 3];
      rgba[i * 4 + 1] = recon[i * 3 + 1];
      rgba[i * 4 + 2] = recon[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    } else if (colorType === 4) {
      rgba[i * 4] = recon[i * 2];
      rgba[i * 4 + 1] = recon[i * 2];
      rgba[i * 4 + 2] = recon[i * 2];
      rgba[i * 4 + 3] = recon[i * 2 + 1];
    } else if (colorType === 0) {
      rgba[i * 4] = recon[i];
      rgba[i * 4 + 1] = recon[i];
      rgba[i * 4 + 2] = recon[i];
      rgba[i * 4 + 3] = 255;
    } else if (colorType === 3 && palette) {
      const idx = recon[i];
      rgba[i * 4] = palette[idx * 3];
      rgba[i * 4 + 1] = palette[idx * 3 + 1];
      rgba[i * 4 + 2] = palette[idx * 3 + 2];
      rgba[i * 4 + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }
  return { width, height, rgba };
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function parseHexRgb(hex, fallback = [255, 255, 255]) {
  const clean = String(hex || '')
    .trim()
    .replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return fallback;
}

/**
 * Encodes RGBA pixel buffer into a 24-bit opaque RGB PNG (colorType = 2, no alpha channel).
 * Required by Apple App Store Connect (ITMS-90717 rejects icons with colorType 6 / alpha channel).
 */
function encodePngRgb(width, height, rgba, bgHex = '#FFFFFF') {
  const [bgR, bgG, bgB] = parseHexRgb(bgHex);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // 24-bit Truecolor RGB (no alpha)
  const stride = width * 3;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = rowStart + 1 + x * 3;
      const a = rgba[si + 3] / 255;
      if (a >= 1) {
        raw[di] = rgba[si];
        raw[di + 1] = rgba[si + 1];
        raw[di + 2] = rgba[si + 2];
      } else if (a <= 0) {
        raw[di] = bgR;
        raw[di + 1] = bgG;
        raw[di + 2] = bgB;
      } else {
        raw[di] = Math.round(rgba[si] * a + bgR * (1 - a));
        raw[di + 1] = Math.round(rgba[si + 1] * a + bgG * (1 - a));
        raw[di + 2] = Math.round(rgba[si + 2] * a + bgB * (1 - a));
      }
    }
  }
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sampleResizeRgbaBuffer(srcPath, sizePx, { round = false } = {}) {
  const { width: srcW, height: srcH, rgba: src } = decodePngRgba(srcPath);
  const out = Buffer.alloc(sizePx * sizePx * 4);
  const xRatio = srcW / sizePx;
  const yRatio = srcH / sizePx;
  const center = sizePx / 2;
  const radius = sizePx / 2;

  for (let dy = 0; dy < sizePx; dy++) {
    const sy = Math.min(srcH - 1, Math.max(0, (dy + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;

    for (let dx = 0; dx < sizePx; dx++) {
      const sx = Math.min(srcW - 1, Math.max(0, (dx + 0.5) * xRatio - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const di = (dy * sizePx + dx) * 4;
      for (let c = 0; c < 4; c++) {
        out[di + c] = Math.round(
          src[i00 + c] * w00 + src[i10 + c] * w10 + src[i01 + c] * w01 + src[i11 + c] * w11
        );
      }
      if (round) {
        const dist = Math.hypot(dx + 0.5 - center, dy + 0.5 - center);
        if (dist >= radius) {
          out[di + 3] = 0;
        } else if (radius - dist < 1) {
          out[di + 3] = Math.round(out[di + 3] * (radius - dist));
        }
      }
    }
  }
  return out;
}

function resizeRgbaPng(srcPath, sizePx, { round = false } = {}) {
  return encodePngRgba(sizePx, sizePx, sampleResizeRgbaBuffer(srcPath, sizePx, { round }));
}

function resizeRgbPng(srcPath, sizePx, bgHex = '#111111') {
  return encodePngRgb(sizePx, sizePx, sampleResizeRgbaBuffer(srcPath, sizePx, { round: false }), bgHex);
}

// -------------------- Android Manifest Alias Helpers --------------------

function hasMainLauncherIntentFilter(filter) {
  const actions = (filter?.action || []).map((a) => a?.$?.['android:name']);
  const categories = (filter?.category || []).map((c) => c?.$?.['android:name']);
  return (
    actions.includes('android.intent.action.MAIN') &&
    categories.includes('android.intent.category.LAUNCHER')
  );
}

function buildMainLauncherIntentFilters() {
  return [
    {
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    },
  ];
}

function upsertActivityAlias(aliases, attrs) {
  const filtered = (aliases || []).filter(
    (entry) => entry?.$?.['android:name'] !== attrs['android:name']
  );
  filtered.push({
    $: attrs,
    'intent-filter': buildMainLauncherIntentFilters(),
  });
  return filtered;
}

function applyMourningManifestAliases(manifest) {
  const application = Manifest.getMainApplicationOrThrow(manifest);
  const mainActivity = Manifest.getMainActivityOrThrow(manifest);

  mainActivity.$ = mainActivity.$ || {};
  mainActivity.$['android:exported'] = 'true';

  const existingFilters = Array.isArray(mainActivity['intent-filter'])
    ? mainActivity['intent-filter']
    : [];
  const retainedFilters = [];
  for (const f of existingFilters) {
    if (!hasMainLauncherIntentFilter(f)) {
      retainedFilters.push(f);
      continue;
    }
    // Preserve deep-link filters if they ever shared a block with MAIN/LAUNCHER
    if (Array.isArray(f.data) && f.data.length > 0) {
      const cleaned = { ...f };
      cleaned.action = (f.action || []).filter(
        (a) => a?.$?.['android:name'] !== 'android.intent.action.MAIN'
      );
      cleaned.category = (f.category || []).filter(
        (c) => c?.$?.['android:name'] !== 'android.intent.category.LAUNCHER'
      );
      retainedFilters.push(cleaned);
    }
  }
  if (retainedFilters.length > 0) {
    mainActivity['intent-filter'] = retainedFilters;
  } else {
    delete mainActivity['intent-filter'];
  }

  const labelAttr = mainActivity.$['android:label'] || '@string/app_name';
  let aliases = Array.isArray(application['activity-alias'])
    ? application['activity-alias']
    : [];

  aliases = upsertActivityAlias(aliases, {
    'android:name': '.MainActivityDefault',
    'android:label': labelAttr,
    'android:enabled': 'true',
    'android:exported': 'true',
    'android:icon': '@mipmap/ic_launcher',
    'android:roundIcon': '@mipmap/ic_launcher_round',
    'android:targetActivity': '.MainActivity',
  });

  aliases = upsertActivityAlias(aliases, {
    'android:name': '.MainActivityMourning',
    'android:label': labelAttr,
    'android:enabled': 'false',
    'android:exported': 'true',
    'android:icon': '@mipmap/ic_launcher_mourning',
    'android:roundIcon': '@mipmap/ic_launcher_mourning_round',
    'android:targetActivity': '.MainActivity',
  });

  application['activity-alias'] = aliases;
  return manifest;
}

// -------------------- Plugin Entrypoint --------------------

function withMourningColors(config, backgroundColor) {
  return withAndroidColors(config, (mod) => {
    mod.modResults = Colors.assignColorValue(mod.modResults, {
      name: MOURNING_BACKGROUND_COLOR_NAME,
      value: backgroundColor || '#111111',
    });
    return mod;
  });
}

function withMourningAndroidManifest(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults = applyMourningManifestAliases(mod.modResults);
    return mod;
  });
}

function withMourningAndroidIcons(config, { icon, foregroundImage }) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const legacySrc = path.resolve(projectRoot, icon);
      const fgSrc = path.resolve(projectRoot, foregroundImage || icon);

      if (!fs.existsSync(legacySrc)) {
        throw new Error(`withDumriMourningIcon: Missing mourning icon at ${legacySrc}`);
      }
      if (!fs.existsSync(fgSrc)) {
        throw new Error(`withDumriMourningIcon: Missing mourning foreground icon at ${fgSrc}`);
      }

      for (const { folderName, scale } of Object.values(DPI_VALUES)) {
        const dpiDir = path.resolve(projectRoot, ANDROID_RES_PATH, folderName);
        fs.mkdirSync(dpiDir, { recursive: true });
        const legacyPx = Math.round(LEGACY_BASELINE_PX * scale);
        const adaptivePx = Math.round(ADAPTIVE_BASELINE_PX * scale);

        fs.writeFileSync(
          path.join(dpiDir, 'ic_launcher_mourning.png'),
          resizeRgbaPng(legacySrc, legacyPx, { round: false })
        );
        fs.writeFileSync(
          path.join(dpiDir, 'ic_launcher_mourning_round.png'),
          resizeRgbaPng(legacySrc, legacyPx, { round: true })
        );
        fs.writeFileSync(
          path.join(dpiDir, 'ic_launcher_mourning_foreground.png'),
          resizeRgbaPng(fgSrc, adaptivePx, { round: false })
        );
      }

      const anyDpiDir = path.resolve(projectRoot, ANDROID_RES_PATH, 'mipmap-anydpi-v26');
      fs.mkdirSync(anyDpiDir, { recursive: true });
      fs.writeFileSync(path.join(anyDpiDir, 'ic_launcher_mourning.xml'), MOURNING_LAUNCHER_XML, 'utf8');
      fs.writeFileSync(
        path.join(anyDpiDir, 'ic_launcher_mourning_round.xml'),
        MOURNING_LAUNCHER_XML,
        'utf8'
      );

      return mod;
    },
  ]);
}

function withMourningIosInfoPlist(config) {
  return withInfoPlist(config, (mod) => {
    const mourningEntry = {
      CFBundleIconFiles: ['DumriMourningIcon'],
      UIPrerenderedIcon: true,
    };
    for (const key of ['CFBundleIcons', 'CFBundleIcons~ipad']) {
      const existing = mod.modResults[key] || {};
      const existingAlternates = existing.CFBundleAlternateIcons || {};
      mod.modResults[key] = {
        ...existing,
        CFBundleAlternateIcons: {
          ...existingAlternates,
          mourning: mourningEntry,
        },
      };
    }
    return mod;
  });
}

function withMourningIosIconFiles(config, { icon, backgroundColor = '#111111' }) {
  config = withDangerousMod(config, [
    'ios',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const srcPath = path.resolve(projectRoot, icon);
      if (!fs.existsSync(srcPath)) {
        throw new Error(`withDumriMourningIcon: Missing iOS mourning icon at ${srcPath}`);
      }
      const projectName = IOSConfig.XcodeUtils.getHackyProjectName(projectRoot, mod);
      const targetDir = path.join(mod.modRequest.platformProjectRoot, projectName);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(
        path.join(targetDir, 'DumriMourningIcon@2x.png'),
        resizeRgbPng(srcPath, 120, backgroundColor)
      );
      fs.writeFileSync(
        path.join(targetDir, 'DumriMourningIcon@3x.png'),
        resizeRgbPng(srcPath, 180, backgroundColor)
      );
      return mod;
    },
  ]);

  config = withXcodeProject(config, (mod) => {
    const projectName = IOSConfig.XcodeUtils.getHackyProjectName(mod.modRequest.projectRoot, mod);
    for (const fileName of ['DumriMourningIcon@2x.png', 'DumriMourningIcon@3x.png']) {
      IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath: path.join(projectName, fileName),
        groupName: projectName,
        project: mod.modResults,
        isBuildFile: true,
      });
    }
    return mod;
  });

  return config;
}

function withDumriMourningIcon(config, options = {}) {
  const icon = options.icon || './assets/mourning/customer/icon.png';
  const foregroundImage = options.foregroundImage || icon;
  const backgroundColor = options.backgroundColor || '#111111';

  config = withMourningColors(config, backgroundColor);
  config = withMourningAndroidManifest(config);
  config = withMourningAndroidIcons(config, { icon, foregroundImage });
  config = withMourningIosInfoPlist(config);
  config = withMourningIosIconFiles(config, { icon, backgroundColor });
  return config;
}

module.exports = withDumriMourningIcon;
module.exports.applyMourningManifestAliases = applyMourningManifestAliases;
module.exports.hasMainLauncherIntentFilter = hasMainLauncherIntentFilter;
module.exports.decodePngRgba = decodePngRgba;
module.exports.encodePngRgb = encodePngRgb;
module.exports.resizeRgbPng = resizeRgbPng;
