/**
 * PromptPay EMVCo Standard Dynamic QR Code Generator
 * Conforms to Bank of Thailand & EMVCo QR Code Specification for PromptPay.
 *
 * Supports:
 * - Mobile Numbers (10 digits starting with 0 -> converted to 0066...)
 * - National ID / Tax ID (13 digits)
 * - Bank Account / E-Wallet (15 digits)
 * - Exact Amount Binding (Tag 54)
 * - Pure TypeScript / Zero-Native-Dependency Vector SVG & Data URI Generator
 */

const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

/**
 * Format an EMVCo TLV (Tag-Length-Value) field
 */
function formatField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return id + len + value;
}

/**
 * Calculate standard CRC-16 / CCITT-FALSE (poly 0x1021, init 0xFFFF)
 */
export function calculateCRC16(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Generate official PromptPay EMVCo Payload string
 * @param target Phone number (e.g. '0800000000'), National ID ('1234567890123'), or E-wallet ID
 * @param amount Exact payable amount (e.g. 187.50)
 */
export function generatePromptPayPayload(target: string, amount?: number | null): string {
  const cleanTarget = (target || '').replace(/[^0-9]/g, '');
  let formattedTarget = '';
  let subTag = '01';

  if (cleanTarget.length === 13 && cleanTarget.startsWith('0066')) {
    // Already-formatted Thai international mobile number (0066 + 9 digits)
    formattedTarget = cleanTarget;
    subTag = '01';
  } else if (cleanTarget.length === 10 && cleanTarget.startsWith('0')) {
    // Mobile number: prefix 0066 and omit leading 0
    formattedTarget = '0066' + cleanTarget.substring(1);
    subTag = '01';
  } else if (cleanTarget.length === 13) {
    // National ID or Tax ID
    formattedTarget = cleanTarget;
    subTag = '02';
  } else if (cleanTarget.length === 15) {
    // E-Wallet ID
    formattedTarget = cleanTarget;
    subTag = '03';
  } else {
    // Fallback: pad to 10-digit mobile
    const fallbackDigits = cleanTarget || '0800000000';
    formattedTarget = '0066' + fallbackDigits.padStart(9, '0').slice(-9);
    subTag = '01';
  }

  // Tag 29: Merchant Account Info (PromptPay AID: A000000677010111)
  const tag29Value =
    formatField('00', 'A000000677010111') + formatField(subTag, formattedTarget);

  let payload = '';
  // Tag 00: Payload Format Indicator (01)
  payload += formatField('00', '01');
  // Tag 01: Point of Initiation (12 = Dynamic with Amount, 11 = Static)
  // Guard finite, positive (>= 0.01 THB / 1 satang), and within EMVCo Tag 54 max (13 chars)
  const numericAmount = typeof amount === 'number' ? amount : NaN;
  const roundedAmount = Number.isFinite(numericAmount) ? Math.round(numericAmount * 100) / 100 : 0;
  const hasAmount = Number.isFinite(roundedAmount) && roundedAmount >= 0.01 && roundedAmount <= 9999999999.99;
  payload += formatField('01', hasAmount ? '12' : '11');
  // Tag 29: PromptPay Info
  payload += formatField('29', tag29Value);
  // Tag 53: Transaction Currency (764 = THB)
  payload += formatField('53', '764');
  // Tag 54: Transaction Amount (if specified)
  if (hasAmount) {
    payload += formatField('54', roundedAmount.toFixed(2));
  }
  // Tag 58: Country Code (TH)
  payload += formatField('58', 'TH');
  // Tag 63: CRC placeholder
  payload += '6304';

  const checksum = calculateCRC16(payload);
  return payload + checksum;
}

/**
 * Generate 2D boolean matrix of QR modules
 */
export function generateQRCodeMatrix(text: string): boolean[][] {
  try {
    const qr = new QRCode(-1, QRErrorCorrectLevel.M);
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const matrix: boolean[][] = [];
    for (let r = 0; r < count; r++) {
      const row: boolean[] = [];
      for (let c = 0; c < count; c++) {
        row.push(qr.isDark(r, c));
      }
      matrix.push(row);
    }
    return matrix;
  } catch (err) {
    console.warn('QR Code generation error:', err);
    return [];
  }
}

/**
 * Generate SVG markup string representing the QR Code
 */
export function generateQRCodeSvg(text: string, size = 220, margin = 4): string {
  const matrix = generateQRCodeMatrix(text);
  const count = matrix.length;
  if (count === 0) return '';

  const cellSize = (size - 2 * margin) / count;
  let path = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c]) {
        const x = Number((margin + c * cellSize).toFixed(2));
        const y = Number((margin + r * cellSize).toFixed(2));
        const w = Number(cellSize.toFixed(2));
        path += `M${x},${y}h${w}v${w}h-${w}z `;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><rect width="${size}" height="${size}" fill="#FFFFFF" rx="8"/><path d="${path.trim()}" fill="#0A0A0C"/></svg>`;
}

/**
 * Generate high-res Data URI (SVG or PNG base64) suitable for <Image source={{ uri }} />
 */
export function generateQRCodeDataUri(text: string, size = 260): string {
  const svg = generateQRCodeSvg(text, size, 8);
  if (!svg) return '';
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
