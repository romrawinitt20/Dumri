/**
 * Zero-Cost Thai Bank Slip Mini-QR Parser & Validator (BOT / EMVCo TLV Standard)
 *
 * Parses the small square QR code on Thai mobile banking e-slips to extract:
 *  - sendingBankCode (3-digit BOT code, e.g., 004 = KBANK, 014 = SCB)
 *  - transRef (unique bank transaction reference ID)
 *  - countryCode ('TH')
 *  - CRC-16/CCITT-FALSE integrity checksum verification
 *
 * Used as a FREE pre-filter BEFORE spending any SlipOK / EasySlip verification quota.
 */

export const THAI_BOT_BANK_CODES: Record<string, string> = {
  '002': 'ธนาคารกรุงเทพ (BBL)',
  '004': 'ธนาคารกสิกรไทย (KBANK)',
  '006': 'ธนาคารกรุงไทย (KTB)',
  '011': 'ธนาคารทหารไทยธนชาต (TTB)',
  '014': 'ธนาคารไทยพาณิชย์ (SCB)',
  '022': 'ธนาคารซีไอเอ็มบี ไทย (CIMB)',
  '024': 'ธนาคารยูโอบี (UOB)',
  '025': 'ธนาคารกรุงศรีอยุธยา (BAY)',
  '030': 'ธนาคารออมสิน (GSB)',
  '033': 'ธนาคารอาคารสงเคราะห์ (GHB)',
  '034': 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร (BAAC)',
  '066': 'ธนาคารอิสลามแห่งประเทศไทย (ISBT)',
  '067': 'ธนาคารทิสโก้ (TISCO)',
  '069': 'ธนาคารเกียรตินาคินภัทร (KKP)',
  '070': 'ธนาคารไอซีบีซี (ไทย) (ICBC)',
  '071': 'ธนาคารไทยเครดิต (TCRB)',
  '073': 'ธนาคารแลนด์ แอนด์ เฮ้าส์ (LHBANK)',
};

export interface ParsedThaiSlipMiniQr {
  isValid: boolean;
  rawPayload: string;
  sendingBankCode: string | null;
  sendingBankName: string | null;
  transRef: string | null;
  countryCode: string | null;
  crcValid: boolean;
  errorMessage: string | null;
}

export interface SlipBusinessValidationInput {
  expectedAmount: number;
  orderPlacedAtIso?: string | null;
  expectedReceiverAccountDigits?: string | null;
  expectedReceiverNameHint?: string | null;
  slipAmount: number;
  slipTransRef: string;
  slipTransDate?: string | null; // e.g. '20261124' or ISO
  slipTransTime?: string | null; // e.g. '10:15:07'
  slipTransTimestampIso?: string | null;
  slipReceiverAccount?: string | null; // e.g. 'xxx-x-x3109-x'
  slipReceiverName?: string | null;
  slipReceiverDisplayName?: string | null;
}

export interface SlipBusinessValidationResult {
  ok: boolean;
  code:
    | 'OK'
    | 'INVALID_TRANS_REF'
    | 'AMOUNT_MISMATCH'
    | 'RECEIVER_MISMATCH'
    | 'SLIP_TOO_OLD';
  reason: string | null;
}

/**
 * Standard CRC-16/CCITT-FALSE (poly 0x1021, initial 0xFFFF) used by BOT Thai QR / Mini-QR.
 */
export function computeCrc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function parseTlvMap(payload: string): Record<string, string> | null {
  const map: Record<string, string> = {};
  let i = 0;
  while (i < payload.length) {
    if (i + 4 > payload.length) return null;
    const tag = payload.slice(i, i + 2);
    const lenStr = payload.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(lenStr)) return null;
    const len = parseInt(lenStr, 10);
    const valueStart = i + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > payload.length) return null;
    map[tag] = payload.slice(valueStart, valueEnd);
    i = valueEnd;
  }
  return map;
}

/**
 * Parse and CRC-verify a BOT Thai Bank Slip Mini-QR payload string (free, zero API cost).
 * Example payload: 004000060000010103002021900021231231212000115102TH91049C30
 */
export function parseThaiSlipMiniQr(rawInput?: string | null): ParsedThaiSlipMiniQr {
  const rawPayload = String(rawInput || '').trim();
  if (rawPayload.length < 24) {
    return {
      isValid: false,
      rawPayload,
      sendingBankCode: null,
      sendingBankName: null,
      transRef: null,
      countryCode: null,
      crcValid: false,
      errorMessage: 'รูปแบบ Mini QR บนสลิปสั้นเกินไปหรือไม่ถูกต้อง',
    };
  }

  const root = parseTlvMap(rawPayload);
  if (!root || !root['00'] || !root['91']) {
    return {
      isValid: false,
      rawPayload,
      sendingBankCode: null,
      sendingBankName: null,
      transRef: null,
      countryCode: root?.['51'] || null,
      crcValid: false,
      errorMessage: 'ไม่พบโครงสร้าง Mini QR มาตรฐานธนาคารแห่งประเทศไทย (Tag 00/91)',
    };
  }

  const crcIdx = rawPayload.lastIndexOf('9104');
  if (crcIdx < 0 || crcIdx + 8 !== rawPayload.length) {
    return {
      isValid: false,
      rawPayload,
      sendingBankCode: null,
      sendingBankName: null,
      transRef: null,
      countryCode: root['51'] || null,
      crcValid: false,
      errorMessage: 'ตำแหน่งรหัสตรวจสอบ CRC-16 ใน Mini QR ไม่ถูกต้อง',
    };
  }

  const declaredCrc = rawPayload.slice(crcIdx + 4).toUpperCase();
  const computedCrc = computeCrc16Ccitt(rawPayload.slice(0, crcIdx + 4));
  const crcValid = declaredCrc === computedCrc;
  if (!crcValid) {
    return {
      isValid: false,
      rawPayload,
      sendingBankCode: null,
      sendingBankName: null,
      transRef: null,
      countryCode: root['51'] || null,
      crcValid: false,
      errorMessage: 'รหัสตรวจสอบ CRC-16 ของ Mini QR ไม่ผ่าน (QR อาจถูกแก้ไขหรือเสียหาย)',
    };
  }

  const nested = parseTlvMap(root['00']);
  const sendingBankCode = nested?.['01'] || null;
  const transRef = nested?.['02'] || null;
  const countryCode = root['51'] || null;

  if (!sendingBankCode || !/^\d{3}$/.test(sendingBankCode) || !transRef || transRef.length < 8) {
    return {
      isValid: false,
      rawPayload,
      sendingBankCode,
      sendingBankName: sendingBankCode ? THAI_BOT_BANK_CODES[sendingBankCode] || `ธนาคารรหัส ${sendingBankCode}` : null,
      transRef,
      countryCode,
      crcValid: true,
      errorMessage: 'ไม่พบรหัสธนาคารหรือรหัสอ้างอิงธุรกรรม (transRef) ใน Mini QR',
    };
  }

  if (countryCode && countryCode.toUpperCase() !== 'TH') {
    return {
      isValid: false,
      rawPayload,
      sendingBankCode,
      sendingBankName: THAI_BOT_BANK_CODES[sendingBankCode] || `ธนาคารรหัส ${sendingBankCode}`,
      transRef,
      countryCode,
      crcValid: true,
      errorMessage: 'รองรับเฉพาะสลิปโอนเงินของธนาคารในประเทศไทย (TH) เท่านั้น',
    };
  }

  return {
    isValid: true,
    rawPayload,
    sendingBankCode,
    sendingBankName: THAI_BOT_BANK_CODES[sendingBankCode] || `ธนาคารรหัส ${sendingBankCode}`,
    transRef,
    countryCode: countryCode || 'TH',
    crcValid: true,
    errorMessage: null,
  };
}

/**
 * Parse SlipOK transDate ('YYYYMMDD') + transTime ('HH:mm:ss') in Asia/Bangkok (+07:00) into epoch ms.
 */
export function parseSlipBangkokTimestampMs(params: {
  transTimestampIso?: string | null;
  transDate?: string | null;
  transTime?: string | null;
}): number | null {
  if (params.transTimestampIso) {
    const ms = new Date(params.transTimestampIso).getTime();
    if (Number.isFinite(ms)) return ms;
  }

  const d = String(params.transDate || '').replace(/[^0-9]/g, '');
  const t = String(params.transTime || '').trim();
  if (d.length === 8) {
    const yyyy = d.slice(0, 4);
    const mm = d.slice(4, 6);
    const dd = d.slice(6, 8);
    const hhmmss = /^\d{2}:\d{2}(:\d{2})?$/.test(t)
      ? t.length === 5
        ? `${t}:00`
        : t
      : '00:00:00';
    const iso = `${yyyy}-${mm}-${dd}T${hhmmss}+07:00`;
    const ms = new Date(iso).getTime();
    if (Number.isFinite(ms)) return ms;
  }

  return null;
}

/**
 * 5-Layer Business Rule Verification on Bank-Confirmed Slip Data
 * (Prevents 1-baht photoshop fraud, wrong-account transfers, and old slip reuse)
 */
export function validateBankVerifiedSlip(
  input: SlipBusinessValidationInput
): SlipBusinessValidationResult {
  if (!input.slipTransRef || input.slipTransRef.trim().length < 6) {
    return {
      ok: false,
      code: 'INVALID_TRANS_REF',
      reason: 'ไม่พบรหัสอ้างอิงธนาคาร (transRef) ที่ถูกต้องบนสลิป',
    };
  }

  // 1. Exact amount match (blocks 1-baht real transfer edited to 300 baht)
  const expectedAmt = Number(input.expectedAmount);
  const actualAmt = Number(input.slipAmount);
  if (!Number.isFinite(actualAmt) || !Number.isFinite(expectedAmt) || actualAmt + 0.005 < expectedAmt) {
    return {
      ok: false,
      code: 'AMOUNT_MISMATCH',
      reason: `ยอดโอนจริงในระบบธนาคาร (฿${actualAmt.toFixed(2)}) น้อยกว่ายอดที่ต้องชำระ (฿${expectedAmt.toFixed(2)})`,
    };
  }

  // 2. Receiver account / name verification (blocks transferring to friend's account)
  const expectedDigits = String(input.expectedReceiverAccountDigits || '').replace(/[^0-9]/g, '');
  const expectedNameHint = String(input.expectedReceiverNameHint || '').trim().toLowerCase();
  if (expectedDigits.length >= 4 || expectedNameHint.length >= 2) {
    const recvAcctDigits = String(input.slipReceiverAccount || '').replace(/[^0-9]/g, '');
    const recvNames = `${input.slipReceiverDisplayName || ''} ${input.slipReceiverName || ''}`.toLowerCase();

    // Masked bank accounts typically expose 3–4 visible digits (e.g. xxx-x-x3109-x -> '3109')
    const accountMatches =
      expectedDigits.length >= 4 &&
      recvAcctDigits.length >= 3 &&
      expectedDigits.includes(recvAcctDigits);
    const nameMatches =
      expectedNameHint.length >= 2 &&
      recvNames.includes(expectedNameHint);

    if (!accountMatches && !nameMatches) {
      return {
        ok: false,
        code: 'RECEIVER_MISMATCH',
        reason: 'บัญชีผู้รับเงินในสลิปไม่ตรงกับบัญชีรับชำระของแพลตฟอร์ม DUMRI กรุณาตรวจสอบก่อนโอน',
      };
    }
  }

  // 3. Timestamp check: Slip transfer time must NOT be older than order placement (with 5-min clock skew grace)
  if (input.orderPlacedAtIso) {
    const orderMs = new Date(input.orderPlacedAtIso).getTime();
    const slipMs = parseSlipBangkokTimestampMs({
      transTimestampIso: input.slipTransTimestampIso,
      transDate: input.slipTransDate,
      transTime: input.slipTransTime,
    });
    if (Number.isFinite(orderMs) && slipMs !== null) {
      const fiveMinMs = 5 * 60 * 1000;
      if (slipMs < orderMs - fiveMinMs) {
        return {
          ok: false,
          code: 'SLIP_TOO_OLD',
          reason: 'วัน-เวลาโอนบนสลิปเก่ากว่าเวลาที่สร้างคำสั่งซื้อ ไม่สามารถนำสลิปเก่ามาใช้ชำระได้',
        };
      }
    }
  }

  return { ok: true, code: 'OK', reason: null };
}
