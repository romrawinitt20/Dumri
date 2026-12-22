export type FeatureFlagKey =
  | 'RIDE_SERVICE_ENABLED'
  | 'MART_SERVICE_ENABLED'
  | 'PARCEL_SERVICE_ENABLED'
  | 'LAUNDRY_SERVICE_ENABLED'
  | 'COMMUNITY_SERVICE_ENABLED'
  | 'SOS_ACCIDENT_MODULE'
  | 'SOS_CRIME_POLICE'
  | 'MOURNING_LOGO_MODE';

export type FeatureFlagRolloutScope = 'global' | 'regional';

export interface SystemFeatureFlagRecord {
  flag_key: FeatureFlagKey;
  title_th: string;
  description_th: string;
  is_enabled: boolean;
  rollout_scope: FeatureFlagRolloutScope;
  allowed_provinces: string[];
  allowed_districts: string[];
  updated_by?: number | null;
  updated_at?: string | null;
}

export interface FeatureFlagAuditLog {
  id: number;
  flag_key: FeatureFlagKey;
  previous_enabled: boolean | null;
  new_enabled: boolean;
  previous_scope: string | null;
  new_scope: FeatureFlagRolloutScope;
  allowed_provinces: string[];
  allowed_districts: string[];
  changed_by?: number | null;
  changed_by_name?: string | null;
  reason?: string | null;
  created_at: string;
}

export interface FeatureFlagLocationContext {
  provinceCode?: string | null;
  districtCode?: string | null;
  addressText?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export const FEATURE_FLAG_KEYS: readonly FeatureFlagKey[] = [
  'RIDE_SERVICE_ENABLED',
  'MART_SERVICE_ENABLED',
  'PARCEL_SERVICE_ENABLED',
  'LAUNDRY_SERVICE_ENABLED',
  'COMMUNITY_SERVICE_ENABLED',
  'SOS_ACCIDENT_MODULE',
  'SOS_CRIME_POLICE',
  'MOURNING_LOGO_MODE',
];

/**
 * Pilot launch rollout scope per founder plan:
 * - District 4109: Si That (Udon Thani)
 * - District 4611: Tha Khantho (Kalasin)
 * - Province 44: Maha Sarakham
 */
export const PILOT_FEATURE_SCOPE = {
  provinces: ['44'] as string[],
  districts: ['4109', '4611'] as string[],
};

export const DEFAULT_FEATURE_FLAGS: Record<FeatureFlagKey, SystemFeatureFlagRecord> = {
  RIDE_SERVICE_ENABLED: {
    flag_key: 'RIDE_SERVICE_ENABLED',
    title_th: 'บริการเรียกรถรับ-ส่งผู้โดยสาร (Ride)',
    description_th: 'ปิดชั่วคราวระหว่างขออนุญาตกรมการขนส่งทางบก (ไม่รวมบริการส่งพัสดุ Express)',
    is_enabled: false,
    rollout_scope: 'regional',
    allowed_provinces: [],
    allowed_districts: [],
  },
  MART_SERVICE_ENABLED: {
    flag_key: 'MART_SERVICE_ENABLED',
    title_th: 'บริการฝากซื้อของตลาดสด (Dumri Mart)',
    description_th: 'ปิดให้บริการชั่วคราวตามคำสั่งผู้ก่อตั้ง (Super Admin เปิดใช้งานใหม่ได้ทั้งประเทศหรือรายพื้นที่ทุกเมื่อ)',
    is_enabled: false,
    rollout_scope: 'global',
    allowed_provinces: [],
    allowed_districts: [],
  },
  // v7.41: Parcel/Express is LIVE by default (server row value TRUE). Default ON if the row is missing
  // so parcel keeps working; Super Admin can pause it any time from the feature-flag panel.
  PARCEL_SERVICE_ENABLED: {
    flag_key: 'PARCEL_SERVICE_ENABLED',
    title_th: 'บริการส่งพัสดุด่วน (Express / Parcel)',
    description_th: 'เปิดให้บริการส่งพัสดุด่วนมอเตอร์ไซค์/รถยนต์ (Super Admin ปิดชั่วคราวได้ทั้งประเทศหรือรายพื้นที่)',
    is_enabled: true,
    rollout_scope: 'global',
    allowed_provinces: [],
    allowed_districts: [],
  },
  LAUNDRY_SERVICE_ENABLED: {
    flag_key: 'LAUNDRY_SERVICE_ENABLED',
    title_th: 'บริการรับซัก-อบผ้า (DUMRI Laundry)',
    description_th: 'บริการรับ-ส่งตะกร้าผ้า 2 ขา GP 0% ค่าเครื่อง/น้ำยา ชำระจริงหลังชั่งหน้าเครื่อง (Super Admin เปิด-ปิดได้ทั้งระบบหรือรายพื้นที่)',
    is_enabled: true,
    rollout_scope: 'global',
    allowed_provinces: [],
    allowed_districts: [],
  },
  COMMUNITY_SERVICE_ENABLED: {
    flag_key: 'COMMUNITY_SERVICE_ENABLED',
    title_th: 'ตลาดบริการชุมชนและช่างประจำถิ่น (จบในวันเดียว)',
    description_th: 'ตัวกลางฟรี 0 บาท ค้นหาช่างประจำถิ่นระยะ 15 กม. สถานะว่าง/ไม่ว่าง ห้ามเรียกเก็บมัดจำเด็ดขาด',
    is_enabled: false,
    rollout_scope: 'regional',
    allowed_provinces: [...PILOT_FEATURE_SCOPE.provinces],
    allowed_districts: [...PILOT_FEATURE_SCOPE.districts],
  },
  SOS_ACCIDENT_MODULE: {
    flag_key: 'SOS_ACCIDENT_MODULE',
    title_th: 'ระบบแจ้งเหตุฉุกเฉินอุบัติเหตุ (SOS กู้ชีพ เฟส 1)',
    description_th: 'ปุ่มแจ้งเหตุฉุกเฉินพร้อม AI คัดกรองและพิกัด GPS ต่อเนื่องทุก 5 วินาทีถึงอาสาสมัครกู้ชีพในพื้นที่',
    is_enabled: false,
    rollout_scope: 'regional',
    allowed_provinces: [...PILOT_FEATURE_SCOPE.provinces],
    allowed_districts: [...PILOT_FEATURE_SCOPE.districts],
  },
  SOS_CRIME_POLICE: {
    flag_key: 'SOS_CRIME_POLICE',
    title_th: 'ระบบแจ้งเหตุร้ายและสายตรวจตำรวจ (SOS ตำรวจ เฟส 2)',
    description_th: 'ซ่อนปุ่มรอเปิดใช้งานจากส่วนกลางหลังประสานข้อตกลงกับสถานีตำรวจในพื้นที่เสร็จสิ้น',
    is_enabled: false,
    rollout_scope: 'regional',
    allowed_provinces: [],
    allowed_districts: [],
  },
  MOURNING_LOGO_MODE: {
    flag_key: 'MOURNING_LOGO_MODE',
    title_th: 'โหมดโลโก้และไอคอนขาว-ดำ (ช่วงไว้ทุกข์)',
    description_th: 'เปลี่ยนเฉพาะไอคอนแอปหน้าโฮมและโลโก้ Dumri เป็นสีขาว-ดำทั่วประเทศ (เนื้อหาและสีในแอปยังคงเดิม)',
    is_enabled: false,
    rollout_scope: 'global',
    allowed_provinces: [],
    allowed_districts: [],
  },
};

/** Normalize legacy Si That (4119 -> 4109) and Tha Khantho (4610 -> 4611) district codes. */
export function normalizeDistrictCode(code?: string | null): string {
  const clean = String(code || '').trim();
  if (clean === '4119') return '4109';
  if (clean === '4610') return '4611';
  return clean;
}

/** Normalize raw DB/JSONB array of province or district codes into deduplicated trimmed strings. */
export function normalizeStringArray(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const seen = new Set<string>();
  for (const item of list) {
    const str = String(item || '').trim();
    if (str) seen.add(str);
  }
  return Array.from(seen);
}

/** Derive 2-digit Thai province code directly or from the prefix of a 4-digit district code. */
export function deriveProvinceCode(location?: FeatureFlagLocationContext | null): string {
  if (!location) return '';
  const direct = String(location.provinceCode || '').trim();
  if (direct) return direct;
  const dist = normalizeDistrictCode(location.districtCode);
  if (/^\d{4}$/.test(dist)) {
    return dist.slice(0, 2);
  }
  return '';
}

/** Fail-closed evaluation of a feature flag for a given resolved Thai province/district context. */
export function evaluateFeatureFlag(
  flag?: Partial<SystemFeatureFlagRecord> | null,
  location?: FeatureFlagLocationContext | null
): boolean {
  if (!flag || flag.is_enabled !== true) {
    return false;
  }
  if (flag.rollout_scope === 'global') {
    return true;
  }

  const provinces = new Set(normalizeStringArray(flag.allowed_provinces));
  const districts = new Set(
    normalizeStringArray(flag.allowed_districts).map((code) => normalizeDistrictCode(code))
  );

  if (provinces.size === 0 && districts.size === 0) {
    return false;
  }

  const normalizedDistrict = normalizeDistrictCode(location?.districtCode);
  if (normalizedDistrict && districts.has(normalizedDistrict)) {
    return true;
  }

  const derivedProvince = deriveProvinceCode(location);
  if (derivedProvince && provinces.has(derivedProvince)) {
    return true;
  }

  return false;
}
