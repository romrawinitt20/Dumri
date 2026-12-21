/**
 * Pure TypeScript, zero-dependency QR Matrix -> PNG Encoder (RGB 8-bit, uncompressed DEFLATE).
 * Runs 100% on-device (Hermes / RN / Web / Node) with zero native modules and zero network calls.
 */

const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[n] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  const MOD = 65521;
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makePngChunk(typeAscii: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  chunk[4] = typeAscii.charCodeAt(0);
  chunk[5] = typeAscii.charCodeAt(1);
  chunk[6] = typeAscii.charCodeAt(2);
  chunk[7] = typeAscii.charCodeAt(3);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

/**
 * Wraps raw scanline bytes into a valid RFC 1950 zlib stream using
 * uncompressed DEFLATE stored blocks (<= 65535 bytes each).
 */
function zlibStore(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const outLen = 2 + numBlocks * 5 + raw.length + 4;
  const out = new Uint8Array(outLen);
  let pos = 0;

  // Zlib header (CMF=0x78, FLG=0x01 -> check bits valid: (0x7801 % 31) === 0)
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  let offset = 0;
  for (let b = 0; b < numBlocks; b++) {
    const remaining = raw.length - offset;
    const len = Math.min(MAX_BLOCK, remaining);
    const isFinal = b === numBlocks - 1 ? 1 : 0;
    const nlen = (~len) & 0xffff;

    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, offset + len), pos);
      pos += len;
      offset += len;
    }
  }

  writeU32BE(out, pos, adler32(raw));
  return out;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function uint8ToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;

    const c0 = b0 >>> 2;
    const c1 = ((b0 & 0x03) << 4) | (b1 >>> 4);
    const c2 = ((b1 & 0x0f) << 2) | (b2 >>> 6);
    const c3 = b2 & 0x3f;

    parts.push(
      BASE64_CHARS[c0] +
        BASE64_CHARS[c1] +
        (has1 ? BASE64_CHARS[c2] : '=') +
        (has2 ? BASE64_CHARS[c3] : '=')
    );
  }
  return parts.join('');
}

export interface QrPngOptions {
  size?: number;
  quietZone?: number;
  darkRgb?: [number, number, number];
  lightRgb?: [number, number, number];
}

export function encodeQrMatrixToPngBytes(
  matrix: boolean[][],
  options: QrPngOptions = {}
): Uint8Array {
  const n = matrix.length;
  if (!n || !Array.isArray(matrix[0]) || matrix[0].length === 0) {
    throw new Error('Invalid QR matrix');
  }

  const size = Math.max(120, Math.min(1024, Math.floor(options.size ?? 480)));
  const quiet = Math.max(12, Math.floor(options.quietZone ?? 36));
  const [dr, dg, db] = options.darkRgb ?? [15, 15, 15];
  const [lr, lg, lb] = options.lightRgb ?? [255, 255, 255];

  const usable = Math.max(n, size - quiet * 2);
  const cellSize = Math.max(1, Math.floor(usable / n));
  const gridPx = cellSize * n;
  const offset = Math.floor((size - gridPx) / 2);

  // Raw PNG scanlines: each row has 1 filter byte (0x00) + size * 3 RGB bytes
  const stride = 1 + size * 3;
  const raw = new Uint8Array(size * stride);

  // Fill entire image with light background color (and filter byte = 0)
  for (let y = 0; y < size; y++) {
    const rowBase = y * stride;
    raw[rowBase] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowBase + 1 + x * 3;
      raw[px] = lr;
      raw[px + 1] = lg;
      raw[px + 2] = lb;
    }
  }

  // Paint dark QR modules
  for (let r = 0; r < n; r++) {
    const row = matrix[r];
    const yStart = offset + r * cellSize;
    for (let c = 0; c < n; c++) {
      if (!row[c]) continue;
      const xStart = offset + c * cellSize;
      for (let dy = 0; dy < cellSize; dy++) {
        const y = yStart + dy;
        if (y < 0 || y >= size) continue;
        const rowBase = y * stride;
        for (let dx = 0; dx < cellSize; dx++) {
          const x = xStart + dx;
          if (x < 0 || x >= size) continue;
          const px = rowBase + 1 + x * 3;
          raw[px] = dr;
          raw[px + 1] = dg;
          raw[px + 2] = db;
        }
      }
    }
  }

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  writeU32BE(ihdrData, 0, size);
  writeU32BE(ihdrData, 4, size);
  ihdrData[8] = 8; // bit depth: 8
  ihdrData[9] = 2; // color type: 2 (Truecolor RGB)
  ihdrData[10] = 0; // compression: deflate
  ihdrData[11] = 0; // filter: adaptive
  ihdrData[12] = 0; // interlace: none

  const ihdr = makePngChunk('IHDR', ihdrData);
  const idat = makePngChunk('IDAT', zlibStore(raw));
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(signature.length + ihdr.length + idat.length + iend.length);
  let pos = 0;
  png.set(signature, pos);
  pos += signature.length;
  png.set(ihdr, pos);
  pos += ihdr.length;
  png.set(idat, pos);
  pos += idat.length;
  png.set(iend, pos);
  return png;
}

export function encodeQrMatrixToPngBase64(
  matrix: boolean[][],
  options: QrPngOptions = {}
): string {
  return uint8ToBase64(encodeQrMatrixToPngBytes(matrix, options));
}
