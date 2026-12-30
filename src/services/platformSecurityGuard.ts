import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { MerchantProfileService } from './merchantProfileService';

export const STORAGE_KEY_BANNED_PHONES = 'dumri_banned_customer_phones_v1';
export const STORAGE_KEY_WARNING_PHONES = 'dumri_warning_phones_v1';
export const STORAGE_KEY_BAN_AUDIT = 'dumri_banned_phone_audit_v1';
export const STORAGE_KEY_CASH_RESTRICTED_PHONES = 'dumri_cash_restricted_phones_v1';
export const STORAGE_KEY_USED_SLIPS = 'dumri_used_payment_slips_v1';

export interface BannedPhoneRecord {
  phone: string;
  normalizedPhone: string;
  orderNo: string;
  bannedAt: string;
  reason: string;
  bannedBy?: string;
  banCount?: number;
  consecutiveNoShows?: number;
}

export interface WarningPhoneRecord {
  phone: string;
  normalizedPhone: string;
  orderNo: string;
  lastNoShowAt: string;
  reason: string;
  consecutiveNoShows: number;
}

export interface BannedPhoneAuditEntry {
  id: string;
  action: 'ban' | 'unban' | 'clear_cash_restriction' | 'no_show_warning';
  phone: string;
  normalizedPhone: string;
  orderNo?: string;
  reason: string;
  requirePromptPayOnly?: boolean;
  actedByAdminId?: number | null;
  actedByAdminName: string;
  actedAt: string;
}

export interface CashRestrictedPhoneRecord {
  phone: string;
  normalizedPhone: string;
  reason: string;
  restrictedAt: string;
  actedByAdminName: string;
  consecutiveNoShows?: number;
}

export interface ActingAdminContext {
  user_id?: number;
  full_name?: string;
  sub_role?: string;
  is_active?: boolean;
  permissions?: Record<string, any> | null;
}

export interface UsedSlipRecord {
  fingerprint: string;
  contentHash?: string;
  bankTransRef?: string;
  orderId: number;
  amount?: number;
  submittedAt: string;
}

export interface TPlusOneSummary {
  totalBalance: number;
  withdrawableAmount: number;
  lockedTodayAmount: number;
  todayOrderCount: number;
  nextUnlockLabel: string;
}

export interface GpsIntegrityResult {
  isSuspicious: boolean;
  isMocked: boolean;
  isTeleport: boolean;
  estimatedSpeedKmh: number | null;
  hasAccurateFix: boolean;
  reason: string | null;
}

const THAI_NUMERALS_MAP: Record<string, string> = {
  '๐': '0',
  '๑': '1',
  '๒': '2',
  '๓': '3',
  '๔': '4',
  '๕': '5',
  '๖': '6',
  '๗': '7',
  '๘': '8',
  '๙': '9',
};

/**
 * Normalize ALL Thai phone numbers (mobile 06x/08x/09x, landline 02/03x/04x/05x/07x,
 * +66, +660 typo, 0066, omitted leading 0, dashes/spaces, and Thai numerals ๐-๙)
 * so users cannot evade bans or break matching with alternate formatting.
 */
export function normalizeThaiPhone(phone?: string | null): string {
  const arabic = String(phone || '').replace(
    /[๐-๙]/g,
    (ch) => THAI_NUMERALS_MAP[ch] || ch
  );
  let digits = arabic.replace(/[^0-9]/g, '');
  if (!digits) return '';

  // Strip international exit prefix "0066..." -> "66..."
  if (digits.startsWith('0066') && digits.length >= 12) {
    digits = digits.slice(2);
  }

  // Handle "+66 0xx..." / "660..." (user kept leading 0 after +66)
  // Mobile: 660612345678 (12 digits) -> 0612345678 (10 digits)
  // Landline: 66042123456 (11 digits) -> 042123456 (9 digits)
  if (digits.startsWith('660') && (digits.length === 11 || digits.length === 12)) {
    return digits.slice(2);
  }

  // Handle "+66..." / "66..." without leading 0
  if (digits.startsWith('66')) {
    const rest = digits.slice(2);
    // Mobile 06x / 08x / 09x (66 + 9 digits = 11 digits)
    if (rest.length === 9 && /^[689]/.test(rest)) {
      return '0' + rest;
    }
    // Landline 02 / 03x / 04x / 05x / 07x (66 + 8 digits = 10 digits)
    if (rest.length === 8 && /^[23457]/.test(rest)) {
      return '0' + rest;
    }
    if (digits.length === 10 || digits.length === 11) {
      return '0' + rest;
    }
  }

  // Omitted leading 0 on Thai mobile (9 digits starting with 6, 8, or 9 — including 066)
  if (digits.length === 9 && /^[689]/.test(digits)) {
    return '0' + digits;
  }

  // Omitted leading 0 on Thai landline (8 digits starting with 2, 3, 4, 5, or 7)
  if (digits.length === 8 && /^[23457]/.test(digits)) {
    return '0' + digits;
  }

  return digits;
}

/**
 * Validate whether a phone matches official NBTC Thai phone formats:
 * - Mobile (10 digits): 06x, 08x, 09x
 * - Landline (9 digits): 02, 03x, 04x (e.g. 042 อุดรธานี, 043 กาฬสินธุ์), 05x, 07x
 */
export function isValidThaiPhone(phone?: string | null): boolean {
  const normalized = normalizeThaiPhone(phone);
  return /^0[689]\d{8}$/.test(normalized) || /^0[23457]\d{7}$/.test(normalized);
}

/**
 * Haversine distance in kilometers between two GPS points.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Pure anti-Fake-GPS / anti-teleport evaluator.
 * Blocks Android/iOS mock location flag AND impossible velocity jumps (> 140 km/h over > 500m).
 */
export function evaluateGpsIntegrity(params: {
  prevCoords?: { lat: number; lng: number } | null;
  prevTimestampMs?: number | null;
  nextCoords: { lat: number; lng: number };
  nextTimestampMs: number;
  mockedFlag?: boolean;
  accuracyMeters?: number | null;
}): GpsIntegrityResult {
  const {
    prevCoords,
    prevTimestampMs,
    nextCoords,
    nextTimestampMs,
    mockedFlag,
    accuracyMeters,
  } = params;

  const hasAccurateFix =
    Number.isFinite(nextCoords.lat) &&
    Number.isFinite(nextCoords.lng) &&
    typeof accuracyMeters === 'number' &&
    Number.isFinite(accuracyMeters) &&
    accuracyMeters > 0 &&
    accuracyMeters <= 50;

  if (mockedFlag === true) {
    return {
      isSuspicious: true,
      isMocked: true,
      isTeleport: false,
      estimatedSpeedKmh: null,
      hasAccurateFix: false,
      reason:
        'ตรวจพบการใช้แอปจำลองตำแหน่ง (Mock / Fake GPS) ระบบระงับการยืนยันพิกัดและสิทธิ์คืนเงินชั่วคราว',
    };
  }

  let estimatedSpeedKmh: number | null = null;
  let isTeleport = false;

  if (
    prevCoords &&
    prevTimestampMs &&
    nextTimestampMs > prevTimestampMs &&
    Number.isFinite(prevCoords.lat) &&
    Number.isFinite(prevCoords.lng)
  ) {
    const dtSeconds = (nextTimestampMs - prevTimestampMs) / 1000;
    const distKm = haversineDistanceKm(
      prevCoords.lat,
      prevCoords.lng,
      nextCoords.lat,
      nextCoords.lng
    );

    // Detect impossible jump: either > 80m within <= 3 seconds (joystick/teleport step) OR > 500m at > 140 km/h
    const isShortWindowJump = dtSeconds > 0 && dtSeconds <= 3 && distKm > 0.08;
    const isHighSpeedJump = dtSeconds > 0 && dtSeconds <= 600 && distKm > 0.5;
    if (isShortWindowJump || isHighSpeedJump) {
      estimatedSpeedKmh = Math.round((distKm / (dtSeconds / 3600)) * 10) / 10;
      if (estimatedSpeedKmh > 140 || isShortWindowJump) {
        isTeleport = true;
      }
    }
  }

  if (isTeleport) {
    return {
      isSuspicious: true,
      isMocked: false,
      isTeleport: true,
      estimatedSpeedKmh,
      hasAccurateFix: false,
      reason: `ตรวจพบพิกัด GPS กระโดดผิดปกติ (ความเร็วคำนวณได้ ${estimatedSpeedKmh} กม./ชม.) กรุณาปิดโปรแกรมปลอมพิกัดและเปิด GPS จริงของเครื่อง`,
    };
  }

  return {
    isSuspicious: false,
    isMocked: false,
    isTeleport: false,
    estimatedSpeedKmh,
    hasAccurateFix,
    reason: null,
  };
}

/**
 * Strict proximity check — NEVER allows null/offline GPS or suspicious/mocked GPS to pass.
 */
export function verifyStrictGpsProximity(params: {
  hasLiveGpsFix: boolean;
  distanceKm: number | null;
  maxRadiusKm?: number;
  isGpsSuspicious?: boolean;
  gpsSuspicionReason?: string | null;
}): { ok: boolean; errorMessage: string | null } {
  const maxRadiusKm = params.maxRadiusKm ?? 0.15;

  if (params.isGpsSuspicious) {
    return {
      ok: false,
      errorMessage:
        params.gpsSuspicionReason ||
        'ตรวจพบสัญญาณ GPS ผิดปกติหรือใช้โปรแกรมจำลองพิกัด ไม่สามารถยืนยันตำแหน่งได้',
    };
  }

  if (!params.hasLiveGpsFix || params.distanceKm === null || !Number.isFinite(params.distanceKm)) {
    return {
      ok: false,
      errorMessage:
        'ยังไม่พบสัญญาณ GPS จริงจากเครื่องของคุณ กรุณาเปิดบริการตำแหน่ง (Location/GPS) แล้วลองใหม่อีกครั้ง',
    };
  }

  if (params.distanceKm > maxRadiusKm) {
    const meters = Math.round(params.maxRadiusKm ? params.maxRadiusKm * 1000 : 150);
    return {
      ok: false,
      errorMessage: `พิกัด GPS ยังอยู่นอกรัศมี ${meters} เมตร (ปัจจุบันห่าง ${params.distanceKm} กม.) กรุณาเดินทางไปถึงจุดหมายจริงก่อน`,
    };
  }

  return { ok: true, errorMessage: null };
}

/**
 * Pure T+1 Settlement Calculator (Founder Rule #24):
 * "ถอนได้ตลอดเวลาในยอดก่อนสรุปรายวัน (ยอดของวันนี้จะถอนได้ในวันพรุ่งนี้)"
 */
export function computeTPlusOneSummary(params: {
  totalBalance: number;
  orders: Array<{
    status?: string;
    completed_at?: string;
    placed_at?: string;
    rider_id?: number | null;
    merchant_id?: number;
    payment_method?: string;
    payment_status?: string;
    delivery_mode?: string;
    rider_payout?: number;
    merchant_payout?: number;
    returned_to_shop?: boolean;
    rider_payout_paid?: number;
    rider_food_cost_reimbursed?: number;
  }>;
  requesterType: 'rider' | 'merchant';
  requesterId: number;
  now?: Date;
}): TPlusOneSummary {
  const now = params.now || new Date();
  // Authoritative Bangkok UTC+7 daily settlement cutoff (matches Postgres AT TIME ZONE 'Asia/Bangkok')
  const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
  const bkkNow = new Date(now.getTime() + BANGKOK_OFFSET_MS);
  const startOfTodayMs =
    Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), bkkNow.getUTCDate(), 0, 0, 0, 0) -
    BANGKOK_OFFSET_MS;

  const safeBalance = Number.isFinite(params.totalBalance)
    ? Math.max(0, Number(params.totalBalance.toFixed(2)))
    : 0;

  let todayUnsettledRaw = 0;
  let todayOrderCount = 0;

  for (const o of params.orders || []) {
    const tsStr = o.completed_at || o.placed_at;
    if (!tsStr) continue;
    const tsMs = new Date(tsStr).getTime();
    if (!Number.isFinite(tsMs) || tsMs < startOfTodayMs) continue;

    if (params.requesterType === 'rider') {
      const isMine = Number(o.rider_id) === Number(params.requesterId);
      if (!isMine || o.delivery_mode === 'pickup') continue;

      if (
        o.status === 'delivered' &&
        o.payment_method !== 'cash' &&
        o.payment_status === 'paid'
      ) {
        const payout = Number(o.rider_payout || 0);
        if (payout > 0) {
          todayUnsettledRaw += payout;
          todayOrderCount += 1;
        }
      } else if (o.status === 'cancelled' && o.returned_to_shop) {
        const reimb =
          Number(o.rider_payout_paid || 0) +
          Number(o.rider_food_cost_reimbursed || 0);
        if (reimb > 0) {
          todayUnsettledRaw += reimb;
          todayOrderCount += 1;
        }
      }
    } else {
      if (Number(o.merchant_id) !== Number(params.requesterId)) continue;
      // Cash FOOD orders are settled cashless at the shop via Rider Credit Wallet and paid out to merchants T+1
      const svcType = String((o as any).service_type || (o as any).order_type || 'food').toLowerCase();
      if (
        o.status === 'delivered' &&
        (o.payment_method !== 'cash' || svcType === 'food') &&
        o.payment_status === 'paid'
      ) {
        const mPayout = Number(o.merchant_payout || 0);
        if (mPayout > 0) {
          todayUnsettledRaw += mPayout;
          todayOrderCount += 1;
        }
      }
    }
  }

  const todayUnsettled = Number(todayUnsettledRaw.toFixed(2));
  const withdrawableAmount = Math.max(
    0,
    Number((safeBalance - todayUnsettled).toFixed(2))
  );
  const lockedTodayAmount = Math.max(
    0,
    Number((safeBalance - withdrawableAmount).toFixed(2))
  );

  return {
    totalBalance: safeBalance,
    withdrawableAmount,
    lockedTodayAmount,
    todayOrderCount,
    nextUnlockLabel: 'พรุ่งนี้หลัง 00:00 น.',
  };
}

/**
 * Pure deterministic fingerprint for PromptPay slip replay prevention.
 */
export function computeSlipFingerprint(slipUri: string, contentHash?: string): string {
  const cleanHash = String(contentHash || '').trim();
  if (cleanHash) return `hash:${cleanHash}`;

  const trimmed = String(slipUri || '').trim();
  if (!trimmed) return '';

  // For base64/data URLs, capture length + head + mid + tail sample to detect exact image reuse
  if (trimmed.startsWith('data:') || trimmed.length > 200) {
    const len = trimmed.length;
    const mid = Math.floor(len / 2);
    const sample = `${trimmed.slice(0, 64)}|${trimmed.slice(mid, mid + 64)}|${trimmed.slice(-64)}|len:${len}`;
    let h = 5381;
    for (let i = 0; i < sample.length; i++) {
      h = ((h << 5) + h + sample.charCodeAt(i)) >>> 0;
    }
    return `data:${h.toString(16)}:${len}`;
  }

  // Strip query parameters like ?t=12345 that could bypass naive string comparisons
  const normalized = trimmed.split('?')[0].toLowerCase();
  return `uri:${normalized}`;
}

/**
 * Pure check for Founder Rule #25 & #26 (Option C):
 * Has this customer completed at least 1 delivered order previously?
 */
export function hasCustomerCompletedOrder(
  orders: Array<{
    status?: string;
    order_type?: string;
    customer_id?: number;
    customer_phone?: string;
    contact_phone?: string;
  }>,
  customerId?: number | null,
  customerPhone?: string | null
): boolean {
  const normPhone = normalizeThaiPhone(customerPhone);
  return (orders || []).some((o) => {
    if (o.status !== 'delivered') return false;
    // Rule #25: Require at least 1 completed FOOD delivery order before unlocking cash food orders
    if (o.order_type && o.order_type !== 'food') return false;
    if (customerId && Number(o.customer_id) === Number(customerId)) return true;
    const oPhone = normalizeThaiPhone(o.customer_phone || o.contact_phone);
    if (normPhone && oPhone && oPhone === normPhone) return true;
    return false;
  });
}

export class PlatformSecurityGuard {
  private static banListeners: Set<() => void> = new Set();

  static subscribeBannedPhones(listener: () => void): () => void {
    this.banListeners.add(listener);
    let handleStorage: any = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (
          e.key === STORAGE_KEY_BANNED_PHONES ||
          e.key === STORAGE_KEY_WARNING_PHONES ||
          e.key === STORAGE_KEY_BAN_AUDIT ||
          e.key === STORAGE_KEY_CASH_RESTRICTED_PHONES
        ) {
          try {
            listener();
          } catch {}
        }
      };
      window.addEventListener('storage', handleStorage);
    }
    return () => {
      this.banListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined' && handleStorage) {
        window.removeEventListener('storage', handleStorage);
      }
    };
  }

  private static notifyBannedPhonesChanged(): void {
    this.banListeners.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  }

  private static assertCanManagePhoneBans(actingAdmin?: ActingAdminContext | null): {
    adminId: number | null;
    adminName: string;
  } {
    if (!actingAdmin || !actingAdmin.is_active) {
      throw new Error('ไม่มีสิทธิ์ปลดแบนเบอร์โทร (ต้องเป็นบัญชีแอดมินที่เปิดใช้งานอยู่เท่านั้น)');
    }
    const role = String(actingAdmin.sub_role || '');
    const perms = (actingAdmin as any)?.permissions;
    const hasExplicitComplaintsPerm =
      Boolean(perms?.['complaints.manage']) || Boolean(perms?.complaints?.manage);
    const hasExplicitComplaintsDeny = perms?.['complaints.manage'] === false;
    const hasComplaintsPerm =
      role === 'super_admin' ||
      (role !== 'investor' &&
        (hasExplicitComplaintsPerm ||
          (!hasExplicitComplaintsDeny && (role === 'support' || role === 'area_supervisor'))));
    if (!hasComplaintsPerm) {
      throw new Error('เฉพาะ Super Admin หรือแอดมินที่ได้รับสิทธิ์ดูแลเรื่องร้องเรียนเท่านั้นที่สามารถจัดการแบน/ปลดแบนเบอร์ได้');
    }
    return {
      adminId: typeof actingAdmin.user_id === 'number' ? actingAdmin.user_id : null,
      adminName:
        actingAdmin.full_name?.trim() ||
        (role === 'super_admin' ? 'Super Admin' : 'Support Admin'),
    };
  }

  private static async fetchServerBanSnapshot(limit: number = 100): Promise<{
    banned_phones: BannedPhoneRecord[];
    warning_phones: WarningPhoneRecord[];
    cash_restricted_phones: CashRestrictedPhoneRecord[];
    audit_logs: BannedPhoneAuditEntry[];
  } | null> {
    try {
      const { data, error } = await supabase.rpc('fn_admin_list_banned_phones', {
        p_audit_limit: Math.max(1, Math.min(300, limit)),
      });
      if (error || !data || typeof data !== 'object') return null;
      const payload = data as any;
      const banned: BannedPhoneRecord[] = Array.isArray(payload.banned_phones)
        ? payload.banned_phones.map((item: any) => ({
            phone: String(item.phone || ''),
            normalizedPhone:
              item.normalizedPhone || normalizeThaiPhone(item.phone),
            orderNo: String(item.orderNo || '-'),
            bannedAt: String(item.bannedAt || new Date().toISOString()),
            reason: String(item.reason || 'ไม่รับสินค้าติดต่อกันครบ 3 ครั้ง'),
            bannedBy: item.bannedBy ? String(item.bannedBy) : 'ระบบอัตโนมัติ',
            banCount: Number.isFinite(Number(item.banCount)) ? Number(item.banCount) : 1,
            consecutiveNoShows: Number.isFinite(Number(item.consecutiveNoShows))
              ? Number(item.consecutiveNoShows)
              : 0,
          }))
        : [];
      const warnings: WarningPhoneRecord[] = Array.isArray(payload.warning_phones)
        ? payload.warning_phones.map((item: any) => ({
            phone: String(item.phone || ''),
            normalizedPhone:
              item.normalizedPhone || normalizeThaiPhone(item.phone),
            orderNo: String(item.orderNo || '-'),
            lastNoShowAt: String(item.lastNoShowAt || new Date().toISOString()),
            reason: String(item.reason || 'ไม่รับสาย/ไม่มารับสินค้า ณ จุดส่ง'),
            consecutiveNoShows: Number.isFinite(Number(item.consecutiveNoShows))
              ? Number(item.consecutiveNoShows)
              : 0,
          }))
        : [];
      const restricted: CashRestrictedPhoneRecord[] = Array.isArray(payload.cash_restricted_phones)
        ? payload.cash_restricted_phones.map((item: any) => ({
            phone: String(item.phone || ''),
            normalizedPhone:
              item.normalizedPhone || normalizeThaiPhone(item.phone),
            reason: String(item.reason || 'ปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น'),
            restrictedAt: String(item.restrictedAt || new Date().toISOString()),
            actedByAdminName: String(item.actedByAdminName || 'Admin'),
            consecutiveNoShows: Number.isFinite(Number(item.consecutiveNoShows))
              ? Number(item.consecutiveNoShows)
              : 0,
          }))
        : [];
      const logs: BannedPhoneAuditEntry[] = Array.isArray(payload.audit_logs)
        ? payload.audit_logs.map((item: any) => ({
            id: String(item.id || `BANLOG-${Date.now()}`),
            action:
              item.action === 'unban' ||
              item.action === 'clear_cash_restriction' ||
              item.action === 'no_show_warning'
                ? item.action
                : 'ban',
            phone: String(item.phone || ''),
            normalizedPhone: item.normalizedPhone || normalizeThaiPhone(item.phone),
            orderNo: item.orderNo ? String(item.orderNo) : undefined,
            reason: String(item.reason || '-'),
            requirePromptPayOnly:
              typeof item.requirePromptPayOnly === 'boolean' ? item.requirePromptPayOnly : undefined,
            actedByAdminId: typeof item.actedByAdminId === 'number' ? item.actedByAdminId : null,
            actedByAdminName: String(item.actedByAdminName || 'Admin'),
            actedAt: String(item.actedAt || new Date().toISOString()),
          }))
        : [];
      await Promise.all([
        AsyncStorage.setItem(STORAGE_KEY_BANNED_PHONES, JSON.stringify(banned)),
        AsyncStorage.setItem(STORAGE_KEY_WARNING_PHONES, JSON.stringify(warnings)),
        AsyncStorage.setItem(STORAGE_KEY_CASH_RESTRICTED_PHONES, JSON.stringify(restricted)),
        AsyncStorage.setItem(STORAGE_KEY_BAN_AUDIT, JSON.stringify(logs)),
      ]).catch(() => {});
      return {
        banned_phones: banned,
        warning_phones: warnings,
        cash_restricted_phones: restricted,
        audit_logs: logs,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetch banned phones, warnings, cash restrictions, and audit logs in a single RPC call
   * (with local AsyncStorage fallback if offline/error).
   */
  static async getModerationDashboardSnapshot(logLimit: number = 50): Promise<{
    banned: BannedPhoneRecord[];
    warnings: WarningPhoneRecord[];
    restricted: CashRestrictedPhoneRecord[];
    logs: BannedPhoneAuditEntry[];
  }> {
    const safeLimit = Math.max(1, logLimit);
    const remote = await this.fetchServerBanSnapshot(safeLimit);
    if (remote) {
      return {
        banned: remote.banned_phones,
        warnings: remote.warning_phones,
        restricted: remote.cash_restricted_phones,
        logs: remote.audit_logs.slice(0, safeLimit),
      };
    }
    try {
      const [rawBanned, rawWarnings, rawRestricted, rawLogs] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEY_BANNED_PHONES),
        AsyncStorage.getItem(STORAGE_KEY_WARNING_PHONES),
        AsyncStorage.getItem(STORAGE_KEY_CASH_RESTRICTED_PHONES),
        AsyncStorage.getItem(STORAGE_KEY_BAN_AUDIT),
      ]);
      const parsedBanned = rawBanned ? JSON.parse(rawBanned) : [];
      const parsedWarnings = rawWarnings ? JSON.parse(rawWarnings) : [];
      const parsedRestricted = rawRestricted ? JSON.parse(rawRestricted) : [];
      const parsedLogs = rawLogs ? JSON.parse(rawLogs) : [];

      const banned: BannedPhoneRecord[] = Array.isArray(parsedBanned)
        ? parsedBanned.map((item: any) => ({
            phone: String(item.phone || ''),
            normalizedPhone:
              item.normalizedPhone || normalizeThaiPhone(item.phone),
            orderNo: String(item.orderNo || ''),
            bannedAt: String(item.bannedAt || new Date().toISOString()),
            reason: String(item.reason || 'ไม่รับสายครบ 3 สายและไม่มารับสินค้า ณ จุดส่ง'),
            bannedBy: item.bannedBy ? String(item.bannedBy) : 'ระบบอัตโนมัติ',
            banCount: Number.isFinite(Number(item.banCount)) ? Number(item.banCount) : 1,
          }))
        : [];
      const warnings: WarningPhoneRecord[] = Array.isArray(parsedWarnings)
        ? parsedWarnings.map((item: any) => ({
            phone: String(item.phone || ''),
            normalizedPhone:
              item.normalizedPhone || normalizeThaiPhone(item.phone),
            orderNo: String(item.orderNo || '-'),
            lastNoShowAt: String(item.lastNoShowAt || new Date().toISOString()),
            reason: String(item.reason || 'ไม่รับสาย/ไม่มารับสินค้า ณ จุดส่ง'),
            consecutiveNoShows: Number.isFinite(Number(item.consecutiveNoShows))
              ? Number(item.consecutiveNoShows)
              : 0,
          }))
        : [];
      const restricted: CashRestrictedPhoneRecord[] = Array.isArray(parsedRestricted)
        ? parsedRestricted
        : [];
      const logs: BannedPhoneAuditEntry[] = Array.isArray(parsedLogs)
        ? parsedLogs.slice(0, safeLimit)
        : [];
      return { banned, warnings, restricted, logs };
    } catch {
      return { banned: [], warnings: [], restricted: [], logs: [] };
    }
  }

  /**
   * Retrieve phones with 1/3 – 2/3 consecutive no-show warnings (Supabase DB-first).
   */
  static async getWarningPhones(): Promise<WarningPhoneRecord[]> {
    const remote = await this.fetchServerBanSnapshot(100);
    if (remote) {
      return remote.warning_phones;
    }
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_WARNING_PHONES);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item: any) => ({
        phone: String(item.phone || ''),
        normalizedPhone:
          item.normalizedPhone || normalizeThaiPhone(item.phone),
        orderNo: String(item.orderNo || '-'),
        lastNoShowAt: String(item.lastNoShowAt || new Date().toISOString()),
        reason: String(item.reason || 'ไม่รับสาย/ไม่มารับสินค้า ณ จุดส่ง'),
        consecutiveNoShows: Number.isFinite(Number(item.consecutiveNoShows))
          ? Number(item.consecutiveNoShows)
          : 0,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Retrieve ban/unban audit history (newest first — Supabase DB-first).
   */
  static async getBanAuditLogs(limit: number = 60): Promise<BannedPhoneAuditEntry[]> {
    const remote = await this.fetchServerBanSnapshot(limit);
    if (remote) {
      return remote.audit_logs.slice(0, Math.max(1, limit));
    }
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_BAN_AUDIT);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.slice(0, Math.max(1, limit));
    } catch {
      return [];
    }
  }

  private static async appendBanAudit(entry: Omit<BannedPhoneAuditEntry, 'id' | 'actedAt'>): Promise<BannedPhoneAuditEntry> {
    const existing = await this.getBanAuditLogs(200);
    const full: BannedPhoneAuditEntry = {
      ...entry,
      id: `BANLOG-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
      actedAt: new Date().toISOString(),
    };
    await AsyncStorage.setItem(
      STORAGE_KEY_BAN_AUDIT,
      JSON.stringify([full, ...existing].slice(0, 200))
    );
    return full;
  }

  /**
   * Retrieve phones currently under PromptPay-only probation (Supabase DB-first).
   */
  static async getCashRestrictedPhones(): Promise<CashRestrictedPhoneRecord[]> {
    const remote = await this.fetchServerBanSnapshot(100);
    if (remote) {
      return remote.cash_restricted_phones;
    }
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_CASH_RESTRICTED_PHONES);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * Check whether a phone is currently restricted to PromptPay QR only (Supabase fn_check_phone_status first).
   */
  static async isPhoneCashRestricted(phone?: string | null): Promise<CashRestrictedPhoneRecord | null> {
    const normalized = normalizeThaiPhone(phone);
    if (!normalized || normalized.length < 9) return null;
    try {
      const { data, error } = await supabase.rpc('fn_check_phone_status', {
        p_phone: normalized,
      });
      if (!error && data && typeof data === 'object') {
        const statusRow = data as any;
        if (Boolean(statusRow.cash_restricted)) {
          return {
            phone: String(phone || normalized),
            normalizedPhone: normalized,
            reason: String(statusRow.last_reason || 'ปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น'),
            restrictedAt: new Date().toISOString(),
            actedByAdminName: 'Admin',
          };
        }
        return null;
      }
    } catch {}
    const list = await this.getCashRestrictedPhones();
    return list.find((r) => r.normalizedPhone === normalized) || null;
  }

  /**
   * Retrieve all permanently banned no-show customer phone records (Supabase DB-first).
   */
  static async getBannedPhones(): Promise<BannedPhoneRecord[]> {
    const remote = await this.fetchServerBanSnapshot(100);
    if (remote) {
      return remote.banned_phones;
    }
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_BANNED_PHONES);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item: any) => ({
        phone: String(item.phone || ''),
        normalizedPhone:
          item.normalizedPhone || normalizeThaiPhone(item.phone),
        orderNo: String(item.orderNo || ''),
        bannedAt: String(item.bannedAt || new Date().toISOString()),
        reason: String(item.reason || 'ไม่รับสายครบ 3 สายและไม่มารับสินค้า ณ จุดส่ง'),
        bannedBy: item.bannedBy ? String(item.bannedBy) : 'ระบบอัตโนมัติ',
        banCount: Number.isFinite(Number(item.banCount)) ? Number(item.banCount) : 1,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Ban a customer phone number (deduplicated by normalized phone + records audit log).
   */
  static async banCustomerPhone(params: {
    phone: string;
    orderNo: string;
    orderId?: number | null;
    reason: string;
    actedByAdmin?: ActingAdminContext | null;
  }): Promise<BannedPhoneRecord> {
    const normalizedPhone = normalizeThaiPhone(params.phone);
    if (!normalizedPhone || normalizedPhone.length < 9) {
      throw new Error('กรุณาระบุเบอร์โทรศัพท์ให้ถูกต้อง (อย่างน้อย 9–10 หลัก)');
    }
    const cleanReason = String(params.reason || '').trim();
    if (cleanReason.length < 3) {
      throw new Error('กรุณาระบุเหตุผลการแบนอย่างน้อย 3 ตัวอักษร');
    }

    const [list, auditLogs] = await Promise.all([
      this.getBannedPhones(),
      this.getBanAuditLogs(200),
    ]);
    const priorBanCount = auditLogs.filter(
      (a) => a.action === 'ban' && a.normalizedPhone === normalizedPhone
    ).length;

    const actorName = params.actedByAdmin?.full_name?.trim() || 'ระบบอัตโนมัติ';
    const record: BannedPhoneRecord = {
      phone: params.phone.trim(),
      normalizedPhone,
      orderNo: params.orderNo.trim() || '-',
      bannedAt: new Date().toISOString(),
      reason: cleanReason,
      bannedBy: actorName,
      banCount: priorBanCount + 1,
    };
    const filtered = list.filter((b) => b.normalizedPhone !== normalizedPhone);
    filtered.unshift(record);
    await AsyncStorage.setItem(STORAGE_KEY_BANNED_PHONES, JSON.stringify(filtered));
    await this.appendBanAudit({
      action: 'ban',
      phone: record.phone,
      normalizedPhone,
      orderNo: record.orderNo,
      reason: cleanReason,
      actedByAdminId: params.actedByAdmin?.user_id ?? null,
      actedByAdminName: actorName,
    });

    // Sync to PostgreSQL public.banned_phones (passes actual orderId so rider IDOR guard verifies assignment!)
    try {
      const { error: banRpcError } = await supabase.rpc('fn_ban_customer_phone', {
        p_phone: record.phone,
        p_order_no: record.orderNo,
        p_reason: cleanReason,
        p_order_id: params.orderId ?? null,
      });
      if (banRpcError) {
        console.warn('[PlatformSecurityGuard] fn_ban_customer_phone warning:', banRpcError.message);
      }
    } catch (e: any) {
      console.warn('[PlatformSecurityGuard] fn_ban_customer_phone error:', e?.message);
    }

    this.notifyBannedPhonesChanged();
    return record;
  }

  /**
   * Admin Unban: Allows an active Super Admin or Support Admin to unban a phone with mandatory reason & audit trail.
   * By default (requirePromptPayOnly = true), unbanned phones are placed on PromptPay-QR-only probation for Food/Parcel
   * to prevent repeat cash no-show fraud, unless Admin explicitly grants full unban.
   */
  static async unbanCustomerPhone(params: {
    phone: string;
    reason: string;
    actingAdmin?: ActingAdminContext | null;
    requirePromptPayOnly?: boolean;
  }): Promise<{
    unbannedRecord: BannedPhoneRecord;
    auditEntry: BannedPhoneAuditEntry;
    requirePromptPayOnly: boolean;
  }> {
    const { adminId, adminName } = this.assertCanManagePhoneBans(params.actingAdmin);

    const normalizedPhone = normalizeThaiPhone(params.phone);
    if (!normalizedPhone || normalizedPhone.length < 9) {
      throw new Error('เบอร์โทรศัพท์ไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
    }

    const cleanReason = String(params.reason || '').trim();
    if (cleanReason.length < 3) {
      throw new Error('กรุณาระบุเหตุผลการปลดแบนอย่างน้อย 3 ตัวอักษรเพื่อบันทึกประวัติตรวจสอบ');
    }

    const requirePromptPayOnly = params.requirePromptPayOnly !== false;

    // Authoritative server unban first (works across devices even when local AsyncStorage had no entry!)
    const { error: unbanRpcErr } = await supabase.rpc('fn_admin_unban_phone', {
      p_phone: params.phone.trim(),
      p_reason: cleanReason,
      p_require_promptpay_only: requirePromptPayOnly,
    });
    if (unbanRpcErr) {
      throw new Error(unbanRpcErr.message || 'ไม่สามารถปลดแบนเบอร์โทรศัพท์บนเซิร์ฟเวอร์ได้');
    }

    const list = await this.getBannedPhones();
    const target: BannedPhoneRecord =
      list.find((b) => b.normalizedPhone === normalizedPhone) || {
        phone: params.phone.trim(),
        normalizedPhone,
        orderNo: '-',
        bannedAt: new Date().toISOString(),
        reason: cleanReason,
        bannedBy: adminName,
        banCount: 1,
      };

    const remaining = list.filter((b) => b.normalizedPhone !== normalizedPhone);
    await AsyncStorage.setItem(STORAGE_KEY_BANNED_PHONES, JSON.stringify(remaining));

    const cashList = await this.getCashRestrictedPhones();
    const filteredCash = cashList.filter((r) => r.normalizedPhone !== normalizedPhone);
    if (requirePromptPayOnly) {
      filteredCash.unshift({
        phone: target.phone,
        normalizedPhone,
        reason: `ปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น (${cleanReason})`,
        restrictedAt: new Date().toISOString(),
        actedByAdminName: adminName,
      });
    }
    await AsyncStorage.setItem(STORAGE_KEY_CASH_RESTRICTED_PHONES, JSON.stringify(filteredCash));

    const auditEntry = await this.appendBanAudit({
      action: 'unban',
      phone: target.phone,
      normalizedPhone,
      orderNo: target.orderNo,
      reason: cleanReason,
      requirePromptPayOnly,
      actedByAdminId: adminId,
      actedByAdminName: adminName,
    });

    this.notifyBannedPhonesChanged();
    return { unbannedRecord: target, auditEntry, requirePromptPayOnly };
  }

  /**
   * Admin removes PromptPay-only probation from a previously unbanned phone so they can use Cash again.
   */
  static async clearCashRestriction(params: {
    phone: string;
    reason?: string;
    actingAdmin?: ActingAdminContext | null;
  }): Promise<void> {
    const { adminId, adminName } = this.assertCanManagePhoneBans(params.actingAdmin);
    const normalizedPhone = normalizeThaiPhone(params.phone);
    if (!normalizedPhone || normalizedPhone.length < 9) {
      throw new Error('เบอร์โทรศัพท์ไม่ถูกต้อง');
    }
    const cleanReason = params.reason?.trim() || 'แอดมินปลดล็อกสิทธิ์ชำระเงินสดคืนให้ตามปกติ';

    // 1. Server-first: clear cash restriction in PostgreSQL so customer apps across devices unlock immediately
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData?.session?.user) {
      const { error: rpcError } = await supabase.rpc('fn_admin_clear_cash_restriction', {
        p_phone: params.phone.trim(),
        p_reason: cleanReason,
      });
      if (rpcError) {
        throw new Error(rpcError.message || 'ไม่สามารถปลดล็อกสิทธิ์ชำระเงินสดบนเซิร์ฟเวอร์ได้');
      }
    }

    const cashList = await this.getCashRestrictedPhones();
    const existing = cashList.find((r) => r.normalizedPhone === normalizedPhone);
    const updated = cashList.filter((r) => r.normalizedPhone !== normalizedPhone);
    await AsyncStorage.setItem(STORAGE_KEY_CASH_RESTRICTED_PHONES, JSON.stringify(updated));
    await this.appendBanAudit({
      action: 'clear_cash_restriction',
      phone: existing?.phone || params.phone.trim(),
      normalizedPhone,
      reason: cleanReason,
      requirePromptPayOnly: false,
      actedByAdminId: adminId,
      actedByAdminName: adminName,
    });

    this.notifyBannedPhonesChanged();
  }

  /**
   * Check whether a customer phone number is currently banned.
   */
  static async isPhoneBanned(phone?: string | null): Promise<BannedPhoneRecord | null> {
    const normalized = normalizeThaiPhone(phone);
    if (!normalized || normalized.length < 9) return null;
    const list = await this.getBannedPhones();
    return list.find((b) => b.normalizedPhone === normalized) || null;
  }

  /**
   * Throw a clear Thai blocking error if the phone is banned (checks local cache + live Supabase RPC).
   */
  static async assertCustomerNotBanned(phone?: string | null): Promise<void> {
    const banned = await this.isPhoneBanned(phone);
    if (banned) {
      throw new Error(
        `เบอร์โทรศัพท์ ${banned.phone} ถูกระงับการใช้งานเนื่องจากประวัติไม่มารับสินค้า/ไม่รับสาย (ออเดอร์ #${banned.orderNo}) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI`
      );
    }

    // Cross-device server check via Supabase fn_check_phone_status (short 1s timeout so offline mode never stalls)
    const normalized = normalizeThaiPhone(phone);
    if (normalized.length >= 9) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const rpcPromise = supabase.rpc('fn_check_phone_status', { p_phone: normalized });
        const timeoutPromise = new Promise<any>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 1000);
        });
        const { data, error }: any = await Promise.race([rpcPromise, timeoutPromise]);
        if (!error && data && data.is_banned === true) {
          throw new Error(
            `เบอร์โทรศัพท์ ${data.normalized_phone || phone} ถูกระงับการใช้งานเนื่องจากประวัติไม่มารับสินค้า/ไม่รับสาย (ออเดอร์ #${data.last_order_no || '-'}) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI`
          );
        }
      } catch (err: any) {
        if (err?.message && /ถูกระงับการใช้งาน/.test(err.message)) {
          throw err;
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  }

  /**
   * Prevent PromptPay slip replay attacks across different orders (by image hash AND bank transRef).
   */
  static async checkAndRegisterSlipProof(params: {
    orderId: number;
    slipUri: string;
    amount?: number;
    contentHash?: string;
    bankTransRef?: string;
  }): Promise<{ ok: true; fingerprint: string }> {
    const fingerprint = computeSlipFingerprint(params.slipUri, params.contentHash);
    const cleanTransRef = String(params.bankTransRef || '').trim();
    if (!fingerprint) {
      throw new Error('ไฟล์หลักฐานการโอนเงินไม่ถูกต้อง กรุณาเลือกรูปสลิปใหม่อีกครั้ง');
    }

    let usedList: UsedSlipRecord[] = [];
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_USED_SLIPS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) usedList = parsed;
      }
    } catch {}

    const duplicate = usedList.find(
      (rec) =>
        (rec.fingerprint === fingerprint ||
          (params.contentHash && rec.contentHash === params.contentHash) ||
          (cleanTransRef && rec.bankTransRef && rec.bankTransRef === cleanTransRef)) &&
        Number(rec.orderId) !== Number(params.orderId)
    );

    if (duplicate) {
      throw new Error(
        `ตรวจพบการใช้รูปสลิปซ้ำกับคำสั่งซื้ออื่น (#${duplicate.orderId}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ กรุณาแนบสลิปการโอนเงินฉบับจริงของคำสั่งซื้อนี้`
      );
    }

    const updated = [
      {
        fingerprint,
        contentHash: params.contentHash,
        bankTransRef: cleanTransRef || undefined,
        orderId: Number(params.orderId),
        amount: params.amount,
        submittedAt: new Date().toISOString(),
      },
      ...usedList.filter((rec) => Number(rec.orderId) !== Number(params.orderId)),
    ].slice(0, 500);

    await AsyncStorage.setItem(STORAGE_KEY_USED_SLIPS, JSON.stringify(updated));
    return { ok: true, fingerprint };
  }

  /**
   * Check whether a merchant shop is currently open (prevents stale-cart orders into closed shops).
   * Online-first against live Supabase via MerchantProfileService.getPublicMerchant 60s cache + dedup; local storage is strictly offline fallback.
   */
  static async isMerchantOpen(merchantId: number): Promise<boolean> {
    const safeId = Number(merchantId);
    if (!Number.isFinite(safeId) || safeId <= 0) return true;
    const scopedKey = `dumri_merchant_is_open_${safeId}`;

    // 1. Authoritative online-first check reusing MerchantProfileService (60s cache + in-flight dedup)
    try {
      const row = await MerchantProfileService.getPublicMerchant(safeId);
      if (row && typeof row.is_open === 'boolean') {
        const liveOpen = Boolean(row.is_open);
        const boolStr = liveOpen ? 'true' : 'false';
        try {
          await AsyncStorage.setItem(scopedKey, boolStr);
          if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem(scopedKey, boolStr);
          }
        } catch {}
        return liveOpen;
      }
    } catch {}

    // 2. Offline fallback only when Supabase is unreachable
    try {
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
        const webVal = window.localStorage.getItem(scopedKey);
        if (webVal === 'false') return false;
        if (webVal === 'true') return true;
      }
      const asyncVal = await AsyncStorage.getItem(scopedKey);
      if (asyncVal === 'false') return false;
      if (asyncVal === 'true') return true;
    } catch {}
    return true;
  }
}
