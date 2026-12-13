/**
 * Pure domain rules & A4 HTML evidence generator for DUMRI Smart Staged SOS
 * Zero React Native / Expo runtime imports so tests execute directly in Node.js.
 */

export const SOS_HOTLINES = [
  { number: '1669', labelTh: 'โทร 1669 กู้ชีพ-การแพทย์ฉุกเฉิน', color: '#DC2626' },
  { number: '191', labelTh: 'โทร 191 เหตุด่วน-เหตุร้ายตำรวจ', color: '#0F172A' },
] as const;

export const SOS_EXPAND_RADIUS_DELAY_MS = 120_000; // 2 minutes (Rule 33)
export const SOS_INITIAL_RADIUS_METERS = 10_000;
export const SOS_EXPANDED_RADIUS_METERS = 30_000;
export const SOS_GPS_INTERVAL_MS = 5_000; // Continuous foreground GPS ping every 5s (Rule 45)
export const SOS_PDPA_RETENTION_DAYS = 90; // 90-day auto purge unless legal_hold (Rule 46)

/** Rule #53 Dropdown Options (>= 5 items) for Optional Major Accident Info (Rule 34) */
export const SOS_VEHICLE_COUNT_OPTIONS = [
  { label: 'ไม่ระบุจำนวนรถ (ข้ามได้)', value: 0, icon: '🚘' },
  { label: 'รถเกี่ยวข้อง 1 คัน', value: 1, icon: '🚗' },
  { label: 'รถเกี่ยวข้อง 2 คัน', value: 2, icon: '🚙' },
  { label: 'รถเกี่ยวข้อง 3 คัน', value: 3, icon: '🚐' },
  { label: 'รถเกี่ยวข้อง 4 คัน', value: 4, icon: '🚚' },
  { label: 'อุบัติเหตุใหญ่ 5 คันขึ้นไป', value: 5, icon: '🚨' },
] as const;

export const SOS_INJURED_COUNT_OPTIONS = [
  { label: 'ไม่ระบุจำนวนผู้บาดเจ็บ (ข้ามได้)', value: 0, icon: '🩹' },
  { label: 'ผู้บาดเจ็บ 1 ราย', value: 1, icon: '🧑' },
  { label: 'ผู้บาดเจ็บ 2 ราย', value: 2, icon: '👥' },
  { label: 'ผู้บาดเจ็บ 3 ราย', value: 3, icon: '🚑' },
  { label: 'ผู้บาดเจ็บ 4 ราย', value: 4, icon: '🏥' },
  { label: 'ผู้บาดเจ็บหลายราย (5+ ราย)', value: 5, icon: '🆘' },
] as const;

export interface SosSubmissionValidationInput {
  description?: string | null;
  photoPath?: string | null;
  confirmed: boolean;
}

/** Rules 31 & 34: Minimum requirement is text description OR photo, plus explicit confirmation before dispatch. */
export function validateSosSubmissionInput(
  input: SosSubmissionValidationInput
): { ok: boolean; error?: string } {
  const hasDesc = Boolean(String(input.description || '').trim());
  const hasPhoto = Boolean(String(input.photoPath || '').trim());
  if (!hasDesc && !hasPhoto) {
    return {
      ok: false,
      error: 'กรุณาระบุรายละเอียดเหตุการณ์ หรือถ่ายภาพเหตุการณ์อย่างน้อย 1 อย่างก่อนแจ้งเหตุ (กฎข้อ 31/34)',
    };
  }
  if (!input.confirmed) {
    return {
      ok: false,
      error: 'กรุณากดยืนยันก่อนส่งสัญญาณ SOS ถึงอาสาสมัครในพื้นที่',
    };
  }
  return { ok: true };
}

/** Rule 31: If an SOS case is already accepted/arrived, reporter MUST call the responder directly before cancelling. */
export function canCancelSosIncident(
  status: string,
  calledResponderDirectly: boolean
): { allowed: boolean; error?: string } {
  if (['resolved', 'cancelled', 'false_alarm'].includes(status)) {
    return { allowed: false, error: 'เคสนี้ปิดดำเนินการแล้ว' };
  }
  if (['accepted', 'arrived'].includes(status) && !calledResponderDirectly) {
    return {
      allowed: false,
      error: 'มีอาสาสมัครกำลังเข้าช่วยเหลือแล้ว กรุณากด "โทรตรงติดต่อผู้รับเคส" ก่อนยืนยันยกเลิก (กฎข้อ 31)',
    };
  }
  return { allowed: true };
}

export function buildLocalFallbackSosTriage(params: {
  description?: string | null;
  vehicleCountEstimate?: number | null;
  injuredCountEstimate?: number | null;
  isBystander?: boolean;
  addressText?: string | null;
  hasPhoto?: boolean;
}): {
  ai_triage_status: 'fallback_direct';
  ai_severity: 'critical' | 'high';
  ai_summary_th: string;
  voice_brief_th: string;
} {
  const desc = String(params.description || '').trim();
  const vehicles = Number(params.vehicleCountEstimate || 0);
  const injured = Number(params.injuredCountEstimate || 0);
  const criticalRe = /หมดสติ|ไม่หายใจ|เสียเลือดมาก|ไฟไหม้|ติดในรถ|สาหัส|ชนประสานงา/;
  const severity: 'critical' | 'high' = injured >= 2 || criticalRe.test(desc) ? 'critical' : 'high';

  const pieces: string[] = [];
  if (params.isBystander) pieces.push('พลเมืองดีแจ้งเหตุแทน');
  if (vehicles > 0) pieces.push(`รถ ${vehicles} คัน`);
  if (injured > 0) pieces.push(`บาดเจ็บ ${injured} ราย`);
  if (desc) pieces.push(desc.slice(0, 120));
  else if (params.hasPhoto) pieces.push('แนบภาพจากจุดเกิดเหตุ');

  const area = String(params.addressText || '').trim() || 'พิกัด GPS ปัจจุบัน';
  const voiceBrief = `แจ้งเตือนเหตุฉุกเฉินดำริ ${
    severity === 'critical' ? 'ระดับวิกฤต' : 'ด่วน'
  } บริเวณ ${area} ${injured > 0 ? `ผู้บาดเจ็บประมาณ ${injured} ราย ` : ''}${
    desc ? desc.slice(0, 80) : 'โปรดตรวจสอบพิกัดและภาพบนหน้าจอ'
  }`;

  return {
    ai_triage_status: 'fallback_direct',
    ai_severity: severity,
    ai_summary_th: pieces.join(' • ') || 'แจ้งเหตุฉุกเฉินขอความช่วยเหลือด่วน',
    voice_brief_th: voiceBrief,
  };
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface SosEvidenceReportPayload {
  incidentCode: string;
  createdAt: string;
  status: string;
  reporterPhone?: string | null;
  deviceId?: string | null;
  addressText?: string | null;
  description?: string | null;
  acceptedAt?: string | null;
  arrivedAt?: string | null;
  resolvedAt?: string | null;
  responseSeconds?: number | null;
  legalHold?: boolean;
  tracks: Array<{ lat: number; lng: number; recorded_at: string }>;
}

/** Rule 43: Printable Police/Legal Evidence Report HTML for False-Alarm / Incident Documentation. */
export function buildSosEvidenceReportHtml(data: SosEvidenceReportPayload): string {
  const rows = (data.tracks || [])
    .slice(0, 30)
    .map(
      (t, idx) =>
        `<tr><td>${idx + 1}</td><td>${escapeHtml(t.recorded_at)}</td><td>${Number(t.lat).toFixed(6)}, ${Number(
          t.lng
        ).toFixed(6)}</td></tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>DUMRI SOS Evidence - ${escapeHtml(data.incidentCode)}</title>
<style>
  body { font-family: "Noto Sans Thai", Arial, sans-serif; color: #0F172A; margin: 20px; }
  h1 { font-size: 18px; margin-bottom: 4px; }
  .meta { font-size: 13px; color: #334155; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
  th, td { border: 1px solid #CBD5E1; padding: 6px 8px; text-align: left; }
  th { background: #F8FAFC; }
</style>
</head>
<body>
  <h1>รายงานหลักฐานระบบแจ้งเหตุฉุกเฉิน DUMRI (พ.ร.บ. คอมพิวเตอร์ฯ &amp; PDPA)</h1>
  <div class="meta">
    <div><strong>รหัสเคส:</strong> ${escapeHtml(data.incidentCode)} | <strong>สถานะ:</strong> ${escapeHtml(
    data.status
  )} | <strong>Legal Hold:</strong> ${data.legalHold ? 'ล็อกหลักฐานถาวร' : 'เก็บตามรอบ 90 วัน'}</div>
    <div><strong>เวลาแจ้งเหตุ:</strong> ${escapeHtml(data.createdAt)} | <strong>เบอร์ผู้แจ้ง:</strong> ${escapeHtml(
    data.reporterPhone || '-'
  )}</div>
    <div><strong>รหัสอุปกรณ์ (Device ID):</strong> ${escapeHtml(data.deviceId || '-')}</div>
    <div><strong>สถานที่เกิดเหตุ:</strong> ${escapeHtml(data.addressText || '-')}</div>
    <div><strong>รายละเอียด:</strong> ${escapeHtml(data.description || '-')}</div>
    <div><strong>เวลารับเคส:</strong> ${escapeHtml(data.acceptedAt || '-')} | <strong>เวลาถึงจุดเกิดเหตุ:</strong> ${escapeHtml(
    data.arrivedAt || '-'
  )} | <strong>เวลาตอบสนอง:</strong> ${data.responseSeconds ?? '-'} วินาที</div>
  </div>
  <table>
    <thead><tr><th>#</th><th>เวลาบันทึกพิกัด</th><th>ละติจูด / ลองจิจูด (GPS 5 วิ)</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="3">ไม่มีบันทึกพิกัดย้อนหลังเพิ่มเติม</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}
