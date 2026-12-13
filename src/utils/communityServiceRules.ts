/**
 * Pure business-logic domain rules for DUMRI Community Services (บริการชุมชน)
 * Zero UI/React Native/Expo dependencies so unit tests execute natively in Node.js.
 */

export type CommunityCategoryId =
  | 'auto_emergency'
  | 'home_repair'
  | 'ac_appliance'
  | 'agriculture_urgent'
  | 'tech_it'
  | 'general_labor';

export type CommunityProviderKind = 'technician' | 'rescue_volunteer' | 'both';
export type CommunityAvailabilityStatus = 'available' | 'busy';

export interface CommunityCategoryMeta {
  id: CommunityCategoryId;
  labelTh: string;
  shortLabelTh: string;
  icon: string;
  requiresTrainingCert: boolean;
  exampleSkills: string[];
}

export const COMMUNITY_CATEGORIES: readonly CommunityCategoryMeta[] = [
  {
    id: 'auto_emergency',
    labelTh: 'ยานยนต์ฉุกเฉิน (ปะยาง / จั๊มแบต / รถเสีย)',
    shortLabelTh: 'ยานยนต์ฉุกเฉิน',
    icon: '🔧',
    requiresTrainingCert: true,
    exampleSkills: ['ปะยางนอกสถานที่', 'จั๊มแบตรถยนต์', 'ซ่อมมอเตอร์ไซค์ฉุกเฉิน'],
  },
  {
    id: 'home_repair',
    labelTh: 'ซ่อมแซมดูแลบ้าน (ประปา / ไฟฟ้าเบื้องต้น)',
    shortLabelTh: 'ซ่อมบ้าน ประปา ไฟ',
    icon: '🧰',
    requiresTrainingCert: false,
    exampleSkills: ['ซ่อมท่อแตก', 'เปลี่ยนก๊อก/ปั๊มน้ำ', 'ซ่อมปลั๊ก/หลอดไฟ'],
  },
  {
    id: 'ac_appliance',
    labelTh: 'ล้างแอร์ & เครื่องใช้ไฟฟ้า',
    shortLabelTh: 'แอร์ & เครื่องใช้ไฟฟ้า',
    icon: '❄️',
    requiresTrainingCert: true,
    exampleSkills: ['ล้างแอร์บ้าน', 'เติมน้ำยาแอร์', 'ซ่อมเครื่องซักผ้า/ตู้เย็น'],
  },
  {
    id: 'agriculture_urgent',
    labelTh: 'งานเกษตรด่วน & ปั๊มน้ำ/เครื่องตัดหญ้า',
    shortLabelTh: 'งานเกษตรด่วน',
    icon: '🌾',
    requiresTrainingCert: false,
    exampleSkills: ['ซ่อมเครื่องตัดหญ้า', 'เดินท่อเกษตร/ซ่อมปั๊มโซลาร์', 'ซ่อมรถไถเล็ก'],
  },
  {
    id: 'tech_it',
    labelTh: 'เทคนิค ไอที & กล้องวงจรปิด',
    shortLabelTh: 'ไอที & กล้องวงจรปิด',
    icon: '💻',
    requiresTrainingCert: false,
    exampleSkills: ['ติดตั้งกล้อง CCTV', 'เดินสาย Wi-Fi/เราเตอร์', 'แก้ปัญหามือถือ/คอมพิวเตอร์'],
  },
  {
    id: 'general_labor',
    labelTh: 'แรงงานทั่วไป / ขนย้าย / ตัดแต่งกิ่งไม้',
    shortLabelTh: 'แรงงานทั่วไป',
    icon: '🪴',
    requiresTrainingCert: false,
    exampleSkills: ['ช่วยขนของย้ายบ้าน', 'ตัดหญ้าทำความสะอาด', 'ตัดแต่งกิ่งไม้รอบบ้าน'],
  },
] as const;

export const COMMUNITY_CATEGORY_DROPDOWN_OPTIONS = [
  { label: 'ทุกหมวดบริการชุมชน (6 หมวดหลัก)', value: 'all', icon: '🏘️' },
  ...COMMUNITY_CATEGORIES.map((c) => ({
    label: c.labelTh,
    value: c.id,
    icon: c.icon,
    sublabel: c.requiresTrainingCert ? 'งานเฉพาะทาง • มีใบรับรอง/อบรม' : 'งานบริการทั่วไปในชุมชน',
  })),
] as const;

export const COMMUNITY_NO_DEPOSIT_BANNER_TH =
  '⚠️ กฎเหล็ก DUMRI (ข้อ 24): เป็นตัวกลางฟรี 0 บาท ห้ามโอนเงินมัดจำล่วงหน้าให้ช่างเด็ดขาด จ่ายค่าจ้างตามตกลงกันเองเมื่อเสร็จงานเท่านั้น หากพบผู้เรียกเก็บมัดจำกรุณากดแจ้งรายงาน ระบบจะลบบัญชีถาวรทันที';

export const COMMUNITY_PROVIDER_PLEDGE_TH =
  'ข้าพเจ้าขอให้คำมั่นว่าจะไม่เรียกเก็บเงินมัดจำหรือโอนล่วงหน้าจากลูกค้าก่อนเริ่มงาน หากฝ่าฝืนยินยอมให้ DUMRI ลบบัญชีผู้ให้บริการทันที';

export const COMMUNITY_SAME_DAY_NOTICE_TH =
  'งานบริการชุมชนเน้นงานขนาดเล็ก–กลางที่ทำจบได้ในวันเดียว (สามารถนัดวันล่วงหน้ากับช่างในแชทได้) และยอดใช้จ่ายในบริการนี้ไม่นับรวมในระบบสะสมเหรียญดำริ';

export const COMMUNITY_SEARCH_RADIUS_METERS = 15_000;
export const COMMUNITY_NOMINEE_MIN_DISTANCE_METERS = 200;
export const COMMUNITY_NO_SHOW_BAN_STRIKE_LIMIT = 3;
export const COMMUNITY_NO_SHOW_BAN_MONTHS = 3;

export function getCommunityCategoryMeta(category: string): CommunityCategoryMeta {
  return COMMUNITY_CATEGORIES.find((c) => c.id === category) || COMMUNITY_CATEGORIES[1];
}

export function requiresTrainingCertificate(
  category: CommunityCategoryId | 'rescue_volunteer',
  providerKind: CommunityProviderKind
): boolean {
  if (providerKind === 'rescue_volunteer' || providerKind === 'both' || category === 'rescue_volunteer') {
    return true;
  }
  const meta = COMMUNITY_CATEGORIES.find((c) => c.id === category);
  return Boolean(meta?.requiresTrainingCert);
}

export interface ProviderRegistrationValidationInput {
  providerKind: CommunityProviderKind;
  category: CommunityCategoryId | 'rescue_volunteer';
  displayName: string;
  phone: string;
  nationalId?: string | null;
  noDepositPledgeAccepted: boolean;
  reusedRiderKyc: boolean;
  idCardPhotoPath?: string | null;
  selfiePhotoPath?: string | null;
  trainingCertPath?: string | null;
  baseLat?: number | null;
  baseLng?: number | null;
}

export function validateProviderRegistrationInput(
  input: ProviderRegistrationValidationInput
): { ok: boolean; error?: string } {
  if (!String(input.displayName || '').trim()) {
    return { ok: false, error: 'กรุณาระบุชื่อแสดงในหน้าสาธารณะ (เช่น ช่างสมชาย ศรีธาตุ)' };
  }
  const phoneDigits = String(input.phone || '').replace(/\D/g, '');
  if (phoneDigits.length < 9 || phoneDigits.length > 10) {
    return { ok: false, error: 'กรุณาระบุเบอร์โทรศัพท์ติดต่อที่ถูกต้อง' };
  }
  if (!input.noDepositPledgeAccepted) {
    return { ok: false, error: 'กรุณาติ๊กยอมรับกฎเหล็กห้ามเรียกเก็บเงินมัดจำ (ข้อ 24)' };
  }
  if (
    typeof input.baseLat !== 'number' ||
    typeof input.baseLng !== 'number' ||
    Math.abs(input.baseLat) < 0.01 ||
    Math.abs(input.baseLng) < 0.01
  ) {
    return { ok: false, error: 'กรุณาปักหมุดพิกัดฐานปฏิบัติงานบนแผนที่ (ข้อ 18)' };
  }
  if (!input.reusedRiderKyc) {
    if (!String(input.idCardPhotoPath || '').trim() || !String(input.selfiePhotoPath || '').trim()) {
      return { ok: false, error: 'กรุณาถ่ายรูปบัตรประชาชน และถ่ายเซลฟี่ใบหน้าตรง (ไม่ต้องถือบัตร ข้อ 15)' };
    }
  }
  if (requiresTrainingCertificate(input.category, input.providerKind)) {
    if (!String(input.trainingCertPath || '').trim()) {
      return { ok: false, error: 'หมวดงานเฉพาะทางหรืออาสาสมัครกู้ชีพ ต้องแนบใบอบรมหรือหนังสือรับรองการทำงาน (ข้อ 10)' };
    }
  }
  return { ok: true };
}

/** Rule 17: Block / flag same-category online providers operating < 200m apart. */
export function isNomineeCollision(
  distanceMeters: number,
  categoryA: string,
  categoryB: string
): boolean {
  if (!categoryA || categoryA !== categoryB) return false;
  return Number.isFinite(distanceMeters) && distanceMeters < COMMUNITY_NOMINEE_MIN_DISTANCE_METERS;
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Rule 25: Over 3 confirmed no-show strikes -> 3-month Community suspension. */
export function computeNoShowBanDecision(
  strikeCount: number
): { shouldBan: boolean; banMonths: number } {
  const count = Math.max(0, Math.floor(Number(strikeCount) || 0));
  if (count >= COMMUNITY_NO_SHOW_BAN_STRIKE_LIMIT) {
    return { shouldBan: true, banMonths: COMMUNITY_NO_SHOW_BAN_MONTHS };
  }
  return { shouldBan: false, banMonths: 0 };
}

/** Rule 30: Blind dual review hides counterpart review until both sides have reviewed. */
export function computeBlindReviewVisibility(
  customerReviewed: boolean,
  providerReviewed: boolean
): { canSeePartnerReview: boolean } {
  return { canSeePartnerReview: Boolean(customerReviewed && providerReviewed) };
}
