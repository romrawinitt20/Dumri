#!/usr/bin/env node
/**
 * DUMRI Mourning Monochrome Asset Generator (True Grayscale R=G=B)
 *
 * Generates monochrome logos (in-app) and 4-app launcher icons (Home Screen)
 * without altering any non-logo UI assets. Zero native dependencies (pure Node + zlib).
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// -------------------- Pure Node PNG Decoder / Encoder + Bilinear Resize --------------------

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePngRgba(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error(`Invalid PNG signature: ${filePath}`);
  }
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  let palette = null;
  let trns = null;

  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    off += 4;
    const type = buf.subarray(off, off + 4).toString('ascii');
    off += 4;
    const data = buf.subarray(off, off + len);
    off += len;
    off += 4; // skip CRC
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8) {
        throw new Error(`Unsupported bitDepth=${bitDepth} in ${filePath}`);
      }
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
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

export function encodePngRgba(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0; // filter None for clean deterministic output
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function resizeRgbaBilinear(srcRgba, srcW, srcH, dstW, dstH) {
  const out = Buffer.alloc(dstW * dstH * 4);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const sy = Math.min(srcH - 1, Math.max(0, (dy + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;

    for (let dx = 0; dx < dstW; dx++) {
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

      const di = (dy * dstW + dx) * 4;
      for (let c = 0; c < 4; c++) {
        out[di + c] = Math.round(
          srcRgba[i00 + c] * w00 +
            srcRgba[i10 + c] * w10 +
            srcRgba[i01 + c] * w01 +
            srcRgba[i11 + c] * w11
        );
      }
    }
  }
  return out;
}

// -------------------- Exact Brand Color Decomposition -> Pure Grayscale --------------------

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const clamp255 = (x) => Math.max(0, Math.min(255, Math.round(x)));

// 3 Official Brand Anchors: Navy (#0B192C), Gold (#FACC15), White (#FFFFFF)
const C_NAVY = [11, 25, 44];
const C_GOLD = [250, 204, 21];
const C_WHITE = [255, 255, 255];

// Least-squares basis for (C - C_WHITE) = wN * (C_NAVY - C_WHITE) + wG * (C_GOLD - C_WHITE)
const V1 = [C_NAVY[0] - C_WHITE[0], C_NAVY[1] - C_WHITE[1], C_NAVY[2] - C_WHITE[2]];
const V2 = [C_GOLD[0] - C_WHITE[0], C_GOLD[1] - C_WHITE[1], C_GOLD[2] - C_WHITE[2]];
const DOT11 = V1[0] * V1[0] + V1[1] * V1[1] + V1[2] * V1[2];
const DOT12 = V1[0] * V2[0] + V1[1] * V2[1] + V1[2] * V2[2];
const DOT22 = V2[0] * V2[0] + V2[1] * V2[1] + V2[2] * V2[2];
const DET = DOT11 * DOT22 - DOT12 * DOT12;

function decomposeBrandWeights(r, g, b) {
  const dx = r - C_WHITE[0];
  const dy = g - C_WHITE[1];
  const dz = b - C_WHITE[2];
  const rhs1 = V1[0] * dx + V1[1] * dy + V1[2] * dz;
  const rhs2 = V2[0] * dx + V2[1] * dy + V2[2] * dz;
  let wN = (rhs1 * DOT22 - rhs2 * DOT12) / DET;
  let wG = (DOT11 * rhs2 - DOT12 * rhs1) / DET;
  let wW = 1 - wN - wG;

  // Clamp cleanly to barycentric simplex [0, 1]
  wN = Math.max(0, wN);
  wG = Math.max(0, wG);
  wW = Math.max(0, wW);
  const sum = wN + wG + wW || 1;
  return [wN / sum, wG / sum, wW / sum];
}

function transformImage(srcRel, dstRel, pixelFn) {
  const srcPath = path.join(ROOT, srcRel);
  const dstPath = path.join(ROOT, dstRel);
  const { width, height, rgba } = decodePngRgba(srcPath);
  const out = Buffer.alloc(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b, a] = pixelFn(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = a;
  }
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  fs.writeFileSync(dstPath, encodePngRgba(width, height, out));
  console.log(`Generated ${dstRel} (${width}x${height})`);
  return { width, height, rgba: out };
}

function writeResizedPng(srcObj, dstSize, dstRel) {
  const resized = resizeRgbaBilinear(srcObj.rgba, srcObj.width, srcObj.height, dstSize, dstSize);
  // Enforce exact R=G=B after bilinear interpolation
  for (let i = 0; i < resized.length; i += 4) {
    const v = clamp255((resized[i] + resized[i + 1] + resized[i + 2]) / 3);
    resized[i] = v;
    resized[i + 1] = v;
    resized[i + 2] = v;
  }
  const dstPath = path.join(ROOT, dstRel);
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  fs.writeFileSync(dstPath, encodePngRgba(dstSize, dstSize, resized));
  console.log(`Generated ${dstRel} (${dstSize}x${dstSize})`);
}

// 1. In-App Monochrome Logos (Navy -> #111111, Gold -> #737373, White -> #FFFFFF)
transformImage('assets/images/dumri-logo.png', 'assets/images/dumri-logo-bw.png', (r, g, b, a) => {
  if (a === 0) return [0, 0, 0, 0];
  const yellow = clamp01(((r + g) * 0.5 - b) / 140);
  const v = clamp255(17 + (115 - 17) * yellow);
  return [v, v, v, a];
});

transformImage(
  'assets/images/dumri-logo-splash.png',
  'assets/images/dumri-logo-splash-bw.png',
  (r, g, b, a) => {
    if (a === 0) return [0, 0, 0, 0];
    const w = clamp01((r + g + b - 80) / (3 * 255 - 80));
    const v = clamp255(17 + (255 - 17) * w);
    return [v, v, v, a];
  }
);

transformImage(
  'assets/images/splash/glyph-dot-gold.png',
  'assets/images/splash/glyph-dot-bw.png',
  (r, g, b, a) => {
    if (a === 0) return [0, 0, 0, 0];
    const [wN, wG, wW] = decomposeBrandWeights(r, g, b);
    const v = clamp255(wN * 68 + wG * 150 + wW * 220);
    return [v, v, v, a];
  }
);

// 2. 4-App Home Screen Monochrome Icons (1024x1024 RGBA)
const mapWithTargets = (tNavy, tGold, tWhite) => (r, g, b, a) => {
  if (a === 0) return [0, 0, 0, 0];
  const [wN, wG, wW] = decomposeBrandWeights(r, g, b);
  const v = clamp255(wN * tNavy + wG * tGold + wW * tWhite);
  return [v, v, v, a];
};

// Customer: bg matte black (#111111), letters crisp white (#FFFFFF), dot silver (#BDBDBD)
const customerIcon = transformImage(
  'assets/icon.png',
  'assets/mourning/customer/icon.png',
  mapWithTargets(255, 17, 189)
);
transformImage(
  'assets/adaptive-icon.png',
  'assets/mourning/customer/adaptive-icon.png',
  mapWithTargets(255, 189, 189)
);

// Rider: bg crisp white (#FFFFFF), letters black (#111111), dot charcoal (#737373)
const riderIcon = transformImage(
  'assets/variants/rider/icon.png',
  'assets/mourning/rider/icon.png',
  mapWithTargets(17, 115, 255)
);
transformImage(
  'assets/variants/rider/adaptive-icon.png',
  'assets/mourning/rider/adaptive-icon.png',
  mapWithTargets(17, 115, 255)
);

// Merchant: bg matte black (#111111), letters white (#FFFFFF), dot silver (#BDBDBD)
const merchantIcon = transformImage(
  'assets/variants/merchant/icon.png',
  'assets/mourning/merchant/icon.png',
  mapWithTargets(17, 189, 255)
);
transformImage(
  'assets/variants/merchant/adaptive-icon.png',
  'assets/mourning/merchant/adaptive-icon.png',
  mapWithTargets(17, 189, 255)
);

// Admin (DUMRI BACK): bg matte black (#111111), 'Dumri' white (#FFFFFF), 'BACK'+dot silver (#BDBDBD)
const adminIcon = transformImage(
  'assets/variants/admin/icon.png',
  'assets/mourning/admin/icon.png',
  mapWithTargets(17, 189, 255)
);
transformImage(
  'assets/variants/admin/adaptive-icon.png',
  'assets/mourning/admin/adaptive-icon.png',
  mapWithTargets(17, 189, 255)
);

// 3. Play Store 512x512 Store-Listing Monochrome Icons
writeResizedPng(customerIcon, 512, 'play-store-assets/mourning/dumri-customer-icon-bw-512x512.png');
writeResizedPng(riderIcon, 512, 'play-store-assets/mourning/dumri-rider-icon-bw-512x512.png');
writeResizedPng(merchantIcon, 512, 'play-store-assets/mourning/dumri-merchant-icon-bw-512x512.png');
writeResizedPng(adminIcon, 512, 'play-store-assets/mourning/dumri-admin-icon-bw-512x512.png');

console.log('ALL 15 monochrome assets generated cleanly.');
