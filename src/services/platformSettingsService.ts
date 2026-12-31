import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { RegulatoryComplianceService } from './regulatoryComplianceService';
import type { AdminAccountRecord } from '../types/database.types';

export const STORAGE_KEY_PLATFORM_SETTINGS = 'dumri_platform_finance_settings_v1';
const CLOUD_SETTING_KEY = 'platform_finance_settings_v1';

export interface PlatformFinancialSettings {
  /** ค่า GP มาตรฐานที่เรียกเก็บจากร้านค้า (%) เช่น 7 */
  gp_percent: number;

  /** ขั้นบันได GP ร้านค้าตามจำนวนออเดอร์สะสมต่อเดือน (Tiered GP) */
  /** ขั้นที่ 1: เพดานออเดอร์ร้านใหม่ (ออเดอร์/เดือน) ค่าเริ่มต้น: 500 (0-499 ออเดอร์) */
  gp_tier_1_max_orders: number;
  /** ขั้นที่ 1: อัตรา GP ร้านใหม่ (%) ค่าเริ่มต้น: 3.0% */
  gp_tier_1_percent: number;

  /** ขั้นที่ 2: เพดานออเดอร์ร้านทั่วไป (ออเดอร์/เดือน) ค่าเริ่มต้น: 1000 (500-999 ออเดอร์) */
  gp_tier_2_max_orders: number;
  /** ขั้นที่ 2: อัตรา GP ร้านทั่วไป (%) ค่าเริ่มต้น: 7.0% */
  gp_tier_2_percent: number;

  /** ขั้นที่ 3: อัตรา GP ร้านยอดนิยม (>= gp_tier_2_max_orders) (%) ค่าเริ่มต้น: 10.0% */
  gp_tier_3_percent: number;

  /** เปิด/ปิด การเก็บค่าธรรมเนียมระบบจากฝั่งลูกค้า */
  customer_fee_enabled: boolean;
  /** รูปแบบค่าธรรมเนียมลูกค้า: 'flat' (คงที่) หรือ 'free' (ไม่เก็บ) */
  customer_fee_type: 'flat' | 'free';
  /** จำนวนเงินค่าธรรมเนียมระบบที่ลูกค้าต้องจ่าย (บาท/ออเดอร์) เช่น 2 */
  customer_fee_amount: number;

  /** เปิด/ปิด การเก็บค่าธรรมเนียมระบบจากฝั่งร้านค้า */
  merchant_fee_enabled: boolean;
  /** รูปแบบค่าธรรมเนียมร้านค้า: 'tiered' (ตามขั้นบันได), 'flat' (คงที่), 'none' (ไม่เก็บ) */
  merchant_fee_type: 'tiered' | 'flat' | 'none';
  /** ค่าบริการคงที่กรณีเลือกแบบ flat (บาท) */
  merchant_flat_fee: number;

  /** ขั้นบันได 1: ยอดขายต่ำกว่า (บาท) */
  merchant_tier_1_max: number;
  /** ขั้นบันได 1: ค่าบริการระบบร้านค้า (บาท) เช่น 2 */
  merchant_tier_1_fee: number;

  /** ขั้นบันได 2: ยอดขายต่ำกว่า (บาท) */
  merchant_tier_2_max: number;
  /** ขั้นบันได 2: ค่าบริการระบบร้านค้า (บาท) เช่น 5 */
  merchant_tier_2_fee: number;

  /** ขั้นบันได 3: ค่าบริการระบบร้านค้าสำหรับยอดตั้งแต่ขั้น 2 ขึ้นไป (บาท) เช่น 7 */
  merchant_tier_3_fee: number;

  /** ผู้รับผิดชอบค่าจัดส่ง (ลูกค้า 100% ให้ไรเดอร์) */
  delivery_fee_payer: 'customer';

  /** ค่าบริการระบบเรียกรถรับ-ส่งผู้โดยสาร (บาท/เที่ยว) ที่ Super Admin ปรับเปลี่ยนได้ */
  ride_fee_enabled: boolean;
  ride_platform_fee: number;
  ride_bike_base_fare: number;
  ride_bike_km_rate: number;
  ride_car_base_fare: number;
  ride_car_km_rate: number;
  driver_credit_limit: number;

  /** ค่าบริการรับซัก-อบผ้า (DUMRI Laundry) ที่ Super Admin ปรับได้ */
  laundry_wash_dry_fee?: number;
  laundry_wash_dry_fold_fee?: number;
  laundry_platform_fee?: number;
  laundry_overweight_per_kg?: number;

  /** ค่าส่งอาหาร 7 ช่วงไหลลื่น (Plan A — ซิงก์ลง public.pricing_tiers อัตโนมัติ) */
  food_base_fare?: number;
  food_tier2_per_km?: number;
  food_tier3_per_km?: number;
  food_tier4_per_km?: number;
  food_tier5_per_km?: number;
  food_tier6_per_km?: number;
  food_tier7_per_km?: number;

  /** ค่าแวะร้านพ่วง 2–5 ร้าน (Multi-shop bundle hop fee) */
  bundle_hop_base_fee?: number;
  bundle_hop_per_km_rate?: number;

  /** ค่าส่งพัสดุ (Express Parcel) — มอไซค์อิงเรตอาหาร 7 ช่วง + น้ำหนัก, รถยนต์แยกเรตได้ */
  parcel_free_weight_kg?: number;
  parcel_overweight_per_kg?: number;
  parcel_car_base_fare?: number;
  parcel_car_km_rate?: number;

  /** บันทึกเวลาที่อัปเดตล่าสุด */
  updated_at: string;
  /** ผู้ที่อัปเดตล่าสุด */
  updated_by: string;
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformFinancialSettings = {
  gp_percent: 3,
  gp_tier_1_max_orders: 500,
  gp_tier_1_percent: 3,
  gp_tier_2_max_orders: 1000,
  gp_tier_2_percent: 7,
  gp_tier_3_percent: 10,
  customer_fee_enabled: true,
  customer_fee_type: 'flat',
  customer_fee_amount: 2,
  merchant_fee_enabled: true,
  merchant_fee_type: 'flat',
  merchant_flat_fee: 2,
  merchant_tier_1_max: 200,
  merchant_tier_1_fee: 2,
  merchant_tier_2_max: 500,
  merchant_tier_2_fee: 5,
  merchant_tier_3_fee: 7,
  delivery_fee_payer: 'customer',
  ride_fee_enabled: true,
  ride_platform_fee: 2,
  ride_bike_base_fare: 20,
  ride_bike_km_rate: 5,
  ride_car_base_fare: 35,
  ride_car_km_rate: 10,
  driver_credit_limit: 100,
  laundry_wash_dry_fee: 25,
  laundry_wash_dry_fold_fee: 35,
  laundry_platform_fee: 2,
  laundry_overweight_per_kg: 5,
  food_base_fare: 15,
  food_tier2_per_km: 10,
  food_tier3_per_km: 5,
  food_tier4_per_km: 2,
  food_tier5_per_km: 5,
  food_tier6_per_km: 7,
  food_tier7_per_km: 10,
  bundle_hop_base_fee: 5,
  bundle_hop_per_km_rate: 5,
  parcel_free_weight_kg: 20,
  parcel_overweight_per_kg: 5,
  parcel_car_base_fare: 35,
  parcel_car_km_rate: 10,
  updated_at: new Date().toISOString(),
  updated_by: 'Super Admin',
};

function sanitizeNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// In-memory cache for synchronous calculation helpers
let cachedSettings: PlatformFinancialSettings = { ...DEFAULT_PLATFORM_SETTINGS };
let settingsFetchedAt = 0;
let inFlightGetSettings: Promise<PlatformFinancialSettings> | null = null;
const SETTINGS_CACHE_TTL_MS = 60_000;

const EFFECTIVE_TIER_CACHE_TTL_MS = 30_000;
const effectiveTierCache = new Map<
  number,
  { data: MerchantEffectiveTierInfo; fetchedAt: number }
>();
const inFlightEffectiveTier = new Map<number, Promise<MerchantEffectiveTierInfo>>();
let effectiveTierCacheEpoch = 0;

export type PlatformSettingsListener = (settings: PlatformFinancialSettings) => void;
const listeners: Set<PlatformSettingsListener> = new Set();


export interface MerchantGpTierInfo {
  tier: 1 | 2 | 3;
  tierName: string;
  gpPercent: number;
  monthlyOrders: number;
  ordersToNextTier: number;
  nextTierName: string | null;
  nextTierGpPercent: number | null;
}

export interface MerchantEffectiveTierInfo extends MerchantGpTierInfo {
  source: 'assigned_tier' | 'monthly_orders';
  merchantFeeAmount: number;
  tierLadder: Array<{
    tier: 1 | 2 | 3;
    label: string;
    rangeText: string;
    gpPercent: number;
    isCurrent: boolean;
  }>;
}

export class PlatformSettingsService {
  static clearMemoryCache(): void {
    settingsFetchedAt = 0;
    inFlightGetSettings = null;
    effectiveTierCacheEpoch += 1;
    effectiveTierCache.clear();
    inFlightEffectiveTier.clear();
  }

  /**
   * Initializes / loads settings from AsyncStorage into memory cache (60s TTL + in-flight dedup).
   */
  static async getSettings(): Promise<PlatformFinancialSettings> {
    if (settingsFetchedAt > 0 && Date.now() - settingsFetchedAt < SETTINGS_CACHE_TTL_MS) {
      return cachedSettings;
    }
    if (inFlightGetSettings) {
      return inFlightGetSettings;
    }
    inFlightGetSettings = (async () => {
      // 1. Try syncing authoritative settings from Supabase Cloud (public.app_settings)
      try {
        const { data } = await supabase
          .from('app_settings')
          .select('value')
          .eq('key', CLOUD_SETTING_KEY)
          .maybeSingle();
        if (data?.value) {
          const parsed =
            typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
          cachedSettings = {
            ...DEFAULT_PLATFORM_SETTINGS,
            ...parsed,
          };
          settingsFetchedAt = Date.now();
          await AsyncStorage.setItem(STORAGE_KEY_PLATFORM_SETTINGS, JSON.stringify(cachedSettings)).catch(() => {});
          return cachedSettings;
        }
      } catch {}

      // 2. Local offline fallback cache
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY_PLATFORM_SETTINGS);
        if (raw) {
          const parsed = JSON.parse(raw);
          cachedSettings = {
            ...DEFAULT_PLATFORM_SETTINGS,
            ...parsed,
          };
        } else {
          cachedSettings = { ...DEFAULT_PLATFORM_SETTINGS };
        }
      } catch {
        cachedSettings = { ...DEFAULT_PLATFORM_SETTINGS };
      }
      settingsFetchedAt = Date.now();
      return cachedSettings;
    })().finally(() => {
      inFlightGetSettings = null;
    });
    return inFlightGetSettings;
  }

  /**
   * Returns in-memory cached settings synchronously for immediate calculations.
   */
  static getSettingsSync(): PlatformFinancialSettings {
    return cachedSettings;
  }

  /**
   * คำนวณและประเมินระดับขั้นบันได GP ของร้านค้าจากยอดออเดอร์สะสมต่อเดือน
   * ขั้นบันได Dumri:
   * • Tier 1 (ร้านใหม่): 0 - 499 ออเดอร์ -> GP 3.0%
   * • Tier 2 (ร้านทั่วไป): 500 - 999 ออเดอร์ -> GP 7.0%
   * • Tier 3 (ร้านยอดนิยม): 1,000 ออเดอร์ขึ้นไป -> GP 10.0%
   */
  static getMerchantGpTier(monthlyOrders: number = 0): MerchantGpTierInfo {
    const s = cachedSettings;
    const t1Max = sanitizeNumber(s.gp_tier_1_max_orders, 500, 1, 1000000);
    const t1Rate = sanitizeNumber(s.gp_tier_1_percent, 3, 0, 100);
    const t2Max = Math.max(t1Max + 1, sanitizeNumber(s.gp_tier_2_max_orders, 1000, 2, 1000000));
    const fallbackBaseGp = sanitizeNumber(s.gp_percent, 7, 0, 100);
    const t2Rate = sanitizeNumber(s.gp_tier_2_percent, fallbackBaseGp, 0, 100);
    const t3Rate = sanitizeNumber(s.gp_tier_3_percent, 10, 0, 100);
    const safeOrders = Math.max(0, Number.isFinite(Number(monthlyOrders)) ? Number(monthlyOrders) : 0);

    if (safeOrders < t1Max) {
      return {
        tier: 1,
        tierName: 'ร้านใหม่',
        gpPercent: t1Rate,
        monthlyOrders: safeOrders,
        ordersToNextTier: Math.max(0, t1Max - safeOrders),
        nextTierName: 'ร้านทั่วไป',
        nextTierGpPercent: t2Rate,
      };
    } else if (safeOrders < t2Max) {
      return {
        tier: 2,
        tierName: 'ร้านทั่วไป',
        gpPercent: t2Rate,
        monthlyOrders: safeOrders,
        ordersToNextTier: Math.max(0, t2Max - safeOrders),
        nextTierName: 'ร้านยอดนิยม',
        nextTierGpPercent: t3Rate,
      };
    } else {
      return {
        tier: 3,
        tierName: 'ร้านยอดนิยม',
        gpPercent: t3Rate,
        monthlyOrders: safeOrders,
        ordersToNextTier: 0,
        nextTierName: null,
        nextTierGpPercent: null,
      };
    }
  }

  /**
   * Resolves the exact effective GP tier & platform fee for a specific merchant
   * from merchant_profiles.gp_tier_id -> gp_tiers, or monthly order volume + live platform_settings.
   */
  static async resolveMerchantEffectiveTier(
    merchantId?: number | null
  ): Promise<MerchantEffectiveTierInfo> {
    const mId = merchantId && Number(merchantId) > 0 ? Number(merchantId) : 0;
    const cached = effectiveTierCache.get(mId);
    if (cached && Date.now() - cached.fetchedAt < EFFECTIVE_TIER_CACHE_TTL_MS) {
      return cached.data;
    }
    const inFlight = inFlightEffectiveTier.get(mId);
    if (inFlight) {
      return inFlight;
    }

    const startEpoch = effectiveTierCacheEpoch;
    const flight = (async (): Promise<MerchantEffectiveTierInfo> => {
      const settings = await this.getSettings();
      const t1Max = sanitizeNumber(settings.gp_tier_1_max_orders, 500, 1, 1000000);
      const t2Max = Math.max(t1Max + 1, sanitizeNumber(settings.gp_tier_2_max_orders, 1000, 2, 1000000));
      const merchantFeeAmount =
        settings.merchant_fee_enabled && settings.merchant_fee_type !== 'none'
          ? this.calculateMerchantPlatformFee(100)
          : 0;

      let monthlyOrders = 0;
      let assignedTierRow: {
        id: number;
        name: string;
        min_monthly_orders: number;
        gp_percent: number;
      } | null = null;

      if (mId > 0) {
        try {
          const startOfMonth = new Date();
          startOfMonth.setDate(1);
          startOfMonth.setHours(0, 0, 0, 0);

          const [profRes, ordersRes] = await Promise.all([
            supabase
              .from('merchant_profiles')
              .select('gp_tier_id')
              .eq('user_id', mId)
              .maybeSingle(),
            supabase
              .from('orders')
              .select('id', { count: 'exact', head: true })
              .eq('merchant_id', mId)
              .gte('placed_at', startOfMonth.toISOString())
              .not('status', 'in', '(pending_payment,cancelled,merchant_rejected)'),
          ]);

          if (typeof ordersRes.count === 'number') {
            monthlyOrders = Math.max(0, ordersRes.count);
          }

          const tierId = Number(profRes.data?.gp_tier_id || 0);
          if (tierId > 0) {
            const { data: tierData } = await supabase
              .from('gp_tiers')
              .select('id, name, min_monthly_orders, gp_percent')
              .eq('id', tierId)
              .maybeSingle();
            if (tierData) {
              assignedTierRow = {
                id: Number(tierData.id),
                name: String(tierData.name || 'ระดับที่กำหนด'),
                min_monthly_orders: Number(tierData.min_monthly_orders || 0),
                gp_percent: Number(tierData.gp_percent ?? settings.gp_tier_1_percent ?? 3),
              };
            }
          }
        } catch {
          // Fallback cleanly to cached live platform settings
        }
      }

      const baseTier = this.getMerchantGpTier(monthlyOrders);
      let activeTierNum: 1 | 2 | 3 = baseTier.tier;
      let tierName = baseTier.tierName;
      let gpPercent = baseTier.gpPercent;
      let source: 'assigned_tier' | 'monthly_orders' = 'monthly_orders';

      if (assignedTierRow) {
        source = 'assigned_tier';
        tierName = assignedTierRow.name;
        gpPercent = assignedTierRow.gp_percent;
        if (assignedTierRow.min_monthly_orders >= t2Max || tierName.includes('ยอดนิยม')) {
          activeTierNum = 3;
        } else if (assignedTierRow.min_monthly_orders >= t1Max || tierName.includes('ทั่วไป')) {
          activeTierNum = 2;
        } else {
          activeTierNum = 1;
        }
      }

      const tierLadder = [
        {
          tier: 1 as const,
          label: 'ขั้น 1: ร้านใหม่',
          rangeText: `0 - ${t1Max - 1} ออเดอร์/เดือน`,
          gpPercent: sanitizeNumber(settings.gp_tier_1_percent, 3, 0, 100),
          isCurrent: activeTierNum === 1,
        },
        {
          tier: 2 as const,
          label: 'ขั้น 2: ร้านทั่วไป',
          rangeText: `${t1Max} - ${t2Max - 1} ออเดอร์/เดือน`,
          gpPercent: sanitizeNumber(settings.gp_tier_2_percent, 7, 0, 100),
          isCurrent: activeTierNum === 2,
        },
        {
          tier: 3 as const,
          label: 'ขั้น 3: ร้านยอดนิยม',
          rangeText: `${t2Max}+ ออเดอร์/เดือน`,
          gpPercent: sanitizeNumber(settings.gp_tier_3_percent, 10, 0, 100),
          isCurrent: activeTierNum === 3,
        },
      ];

      const result: MerchantEffectiveTierInfo = {
        ...baseTier,
        tier: activeTierNum,
        tierName,
        gpPercent,
        monthlyOrders,
        source,
        merchantFeeAmount,
        tierLadder,
      };
      if (effectiveTierCacheEpoch === startEpoch) {
        effectiveTierCache.set(mId, { data: result, fetchedAt: Date.now() });
      }
      return result;
    })().finally(() => {
      if (inFlightEffectiveTier.get(mId) === flight) {
        inFlightEffectiveTier.delete(mId);
      }
    });
    inFlightEffectiveTier.set(mId, flight);
    return flight;
  }


  /**
   * Updates platform financial settings. Only Super Admin is permitted.
   */
  static async updateSettings(
    admin: AdminAccountRecord | null | undefined,
    patch: Partial<PlatformFinancialSettings>
  ): Promise<PlatformFinancialSettings> {
    if (!admin || admin.sub_role !== 'super_admin') {
      throw new Error('เฉพาะ Super Admin เจ้าของระบบเท่านั้นที่มีสิทธิ์แก้ไขค่า GP และโครงสร้างค่าธรรมเนียมระบบ');
    }

    const current = await this.getSettings();
    const safeT1Max = sanitizeNumber(patch.gp_tier_1_max_orders ?? current.gp_tier_1_max_orders, 500, 1, 1000000);
    const safeM1Max = sanitizeNumber(patch.merchant_tier_1_max ?? current.merchant_tier_1_max, 200, 1, 1000000);
    const updated: PlatformFinancialSettings = {
      ...current,
      ...patch,
      gp_percent: sanitizeNumber(patch.gp_percent ?? current.gp_percent, 3, 0, 100),
      gp_tier_1_max_orders: safeT1Max,
      gp_tier_1_percent: sanitizeNumber(patch.gp_tier_1_percent ?? current.gp_tier_1_percent, 3, 0, 100),
      gp_tier_2_max_orders: Math.max(
        safeT1Max + 1,
        sanitizeNumber(patch.gp_tier_2_max_orders ?? current.gp_tier_2_max_orders, 1000, 2, 1000000)
      ),
      gp_tier_2_percent: sanitizeNumber(
        patch.gp_tier_2_percent ?? patch.gp_percent ?? current.gp_tier_2_percent,
        7,
        0,
        100
      ),
      gp_tier_3_percent: sanitizeNumber(patch.gp_tier_3_percent ?? current.gp_tier_3_percent, 10, 0, 100),
      customer_fee_amount: sanitizeNumber(patch.customer_fee_amount ?? current.customer_fee_amount, 2, 0, 10000),
      merchant_flat_fee: sanitizeNumber(patch.merchant_flat_fee ?? current.merchant_flat_fee, 2, 0, 10000),
      merchant_tier_1_max: safeM1Max,
      merchant_tier_1_fee: sanitizeNumber(patch.merchant_tier_1_fee ?? current.merchant_tier_1_fee, 2, 0, 10000),
      merchant_tier_2_max: Math.max(
        safeM1Max + 1,
        sanitizeNumber(patch.merchant_tier_2_max ?? current.merchant_tier_2_max, 500, 2, 1000000)
      ),
      merchant_tier_2_fee: sanitizeNumber(patch.merchant_tier_2_fee ?? current.merchant_tier_2_fee, 5, 0, 10000),
      merchant_tier_3_fee: sanitizeNumber(patch.merchant_tier_3_fee ?? current.merchant_tier_3_fee, 7, 0, 10000),
      ride_bike_base_fare: sanitizeNumber(patch.ride_bike_base_fare ?? current.ride_bike_base_fare, 20, 0, 10000),
      ride_bike_km_rate: sanitizeNumber(patch.ride_bike_km_rate ?? current.ride_bike_km_rate, 5, 0, 1000),
      ride_car_base_fare: sanitizeNumber(patch.ride_car_base_fare ?? current.ride_car_base_fare, 35, 0, 10000),
      ride_car_km_rate: sanitizeNumber(patch.ride_car_km_rate ?? current.ride_car_km_rate, 10, 0, 1000),
      ride_platform_fee: sanitizeNumber(patch.ride_platform_fee ?? current.ride_platform_fee, 2, 0, 10000),
      driver_credit_limit: sanitizeNumber(patch.driver_credit_limit ?? current.driver_credit_limit, 100, 0, 100000),
      laundry_wash_dry_fee: sanitizeNumber(patch.laundry_wash_dry_fee ?? current.laundry_wash_dry_fee, 25, 0, 1000),
      laundry_wash_dry_fold_fee: sanitizeNumber(patch.laundry_wash_dry_fold_fee ?? current.laundry_wash_dry_fold_fee, 35, 0, 1000),
      laundry_platform_fee: sanitizeNumber(patch.laundry_platform_fee ?? current.laundry_platform_fee, 2, 0, 500),
      laundry_overweight_per_kg: sanitizeNumber(patch.laundry_overweight_per_kg ?? current.laundry_overweight_per_kg, 5, 0, 500),
      food_base_fare: Math.round(sanitizeNumber(patch.food_base_fare ?? current.food_base_fare, 15, 0, 1000)),
      food_tier2_per_km: sanitizeNumber(patch.food_tier2_per_km ?? current.food_tier2_per_km, 10, 0, 500),
      food_tier3_per_km: sanitizeNumber(patch.food_tier3_per_km ?? current.food_tier3_per_km, 5, 0, 500),
      food_tier4_per_km: sanitizeNumber(patch.food_tier4_per_km ?? current.food_tier4_per_km, 2, 0, 500),
      food_tier5_per_km: sanitizeNumber(patch.food_tier5_per_km ?? current.food_tier5_per_km, 5, 0, 500),
      food_tier6_per_km: sanitizeNumber(patch.food_tier6_per_km ?? current.food_tier6_per_km, 7, 0, 500),
      food_tier7_per_km: sanitizeNumber(patch.food_tier7_per_km ?? current.food_tier7_per_km, 10, 0, 500),
      bundle_hop_base_fee: Math.round(sanitizeNumber(patch.bundle_hop_base_fee ?? current.bundle_hop_base_fee, 5, 0, 1000)),
      bundle_hop_per_km_rate: Math.round(sanitizeNumber(patch.bundle_hop_per_km_rate ?? current.bundle_hop_per_km_rate, 5, 0, 500)),
      parcel_free_weight_kg: sanitizeNumber(patch.parcel_free_weight_kg ?? current.parcel_free_weight_kg, 20, 0, 200),
      parcel_overweight_per_kg: Math.round(sanitizeNumber(patch.parcel_overweight_per_kg ?? current.parcel_overweight_per_kg, 5, 0, 500)),
      parcel_car_base_fare: Math.round(sanitizeNumber(patch.parcel_car_base_fare ?? current.parcel_car_base_fare, 35, 0, 10000)),
      parcel_car_km_rate: Math.round(sanitizeNumber(patch.parcel_car_km_rate ?? current.parcel_car_km_rate, 10, 0, 1000)),
      updated_at: new Date().toISOString(),
      updated_by: admin.full_name || 'Super Admin',
    };

    // Sync to Supabase Cloud FIRST via SECURITY DEFINER RPC so every device uses the exact same GP & fees
    const { error } = await supabase.rpc('fn_admin_upsert_app_setting', {
      p_key: CLOUD_SETTING_KEY,
      p_value: JSON.stringify(updated),
      p_description: 'Platform GP and delivery fee settings',
    });
    if (error) {
      throw new Error(error.message || 'บันทึกการตั้งค่าลงคลาวด์ไม่สำเร็จ');
    }

    await AsyncStorage.setItem(STORAGE_KEY_PLATFORM_SETTINGS, JSON.stringify(updated));
    cachedSettings = updated;
    settingsFetchedAt = Date.now();
    effectiveTierCacheEpoch += 1;
    effectiveTierCache.clear();
    inFlightEffectiveTier.clear();

    // Record immutable OTCC/ETDA Tariff Audit Log whenever GP or Platform Fee changes
    RegulatoryComplianceService.recordTariffChange({
      gpTier1: updated.gp_tier_1_percent,
      gpTier2: updated.gp_tier_2_percent,
      gpTier3: updated.gp_tier_3_percent,
      customerFeeAmount: updated.customer_fee_amount,
      merchantFeeType: updated.merchant_fee_type,
      merchantFlatFee: updated.merchant_flat_fee,
      ridePlatformFee: updated.ride_platform_fee,
      changeReason: `ปรับอัตรา GP ขั้นบันได (${current.gp_tier_1_percent}/${current.gp_tier_2_percent}/${current.gp_tier_3_percent}% → ${updated.gp_tier_1_percent}/${updated.gp_tier_2_percent}/${updated.gp_tier_3_percent}%) และค่าระบบ`,
      changedByUserId: admin.user_id,
      changedByName: admin.full_name || 'Super Admin',
      previousSnapshot: current as unknown as Record<string, unknown>,
      newSnapshot: updated as unknown as Record<string, unknown>,
    }).catch(() => {});

    this.notifyChange(updated);
    return updated;
  }

  /**
   * Resets platform settings back to platform standard defaults and syncs to cloud.
   */
  static async resetToDefaults(
    admin: AdminAccountRecord | null | undefined
  ): Promise<PlatformFinancialSettings> {
    if (!admin || admin.sub_role !== 'super_admin') {
      throw new Error('เฉพาะ Super Admin เจ้าของระบบเท่านั้นที่สามารถคืนค่าเริ่มต้นระบบได้');
    }
    const reset = {
      ...DEFAULT_PLATFORM_SETTINGS,
      updated_at: new Date().toISOString(),
      updated_by: admin.full_name || 'Super Admin',
    };
    const { error } = await supabase.rpc('fn_admin_upsert_app_setting', {
      p_key: CLOUD_SETTING_KEY,
      p_value: JSON.stringify(reset),
      p_description: 'Platform GP and delivery fee settings',
    });
    if (error) {
      throw new Error(error.message || 'บันทึกการตั้งค่าลงคลาวด์ไม่สำเร็จ');
    }
    await AsyncStorage.setItem(STORAGE_KEY_PLATFORM_SETTINGS, JSON.stringify(reset));
    cachedSettings = reset;
    settingsFetchedAt = Date.now();
    effectiveTierCacheEpoch += 1;
    effectiveTierCache.clear();
    inFlightEffectiveTier.clear();
    this.notifyChange(reset);
    return reset;
  }

  /**
   * Calculates Customer Platform Fee based on live Super Admin settings.
   */
  static calculateCustomerPlatformFee(subtotal: number): number {
    if (subtotal <= 0) return 0;
    const settings = cachedSettings;
    if (!settings.customer_fee_enabled || settings.customer_fee_type === 'free') {
      return 0;
    }
    return Number(settings.customer_fee_amount) || 0;
  }

  /**
   * Calculates Merchant Platform Fee based on live Super Admin settings.
   */
  static calculateMerchantPlatformFee(subtotal: number): number {
    if (subtotal <= 0) return 0;
    const settings = cachedSettings;
    if (!settings.merchant_fee_enabled || settings.merchant_fee_type === 'none') {
      return 0;
    }
    if (settings.merchant_fee_type === 'flat') {
      return Number(settings.merchant_flat_fee) || 0;
    }
    // Tiered calculation
    if (subtotal < settings.merchant_tier_1_max) {
      return Number(settings.merchant_tier_1_fee) || 0;
    }
    if (subtotal < settings.merchant_tier_2_max) {
      return Number(settings.merchant_tier_2_fee) || 0;
    }
    return Number(settings.merchant_tier_3_fee) || 0;
  }

  /**
   * Calculates Net Merchant Payout after deducting live GP and live Merchant Platform Fee.
   */
    static calculateMerchantPayout(
    subtotal: number,
    monthlyOrdersOrCustomGp?: number
  ): {
    gpPercent: number;
    gpAmount: number;
    merchantPlatformFee: number;
    merchantPayout: number;
    tierInfo?: MerchantGpTierInfo;
  } {
    const safeSubtotal = Math.max(0, Number(subtotal) || 0);
    let effectiveGpPercent: number;
    let tierInfo: MerchantGpTierInfo | undefined;

    if (
      typeof monthlyOrdersOrCustomGp === 'number' &&
      monthlyOrdersOrCustomGp >= 0 &&
      monthlyOrdersOrCustomGp <= 100 &&
      monthlyOrdersOrCustomGp % 1 !== 0
    ) {
      // Direct GP percentage e.g. 5.5%
      effectiveGpPercent = monthlyOrdersOrCustomGp;
      tierInfo = this.getMerchantGpTier(0);
    } else {
      // Monthly order count passed
      const count = typeof monthlyOrdersOrCustomGp === 'number' ? monthlyOrdersOrCustomGp : 0;
      tierInfo = this.getMerchantGpTier(count);
      effectiveGpPercent = tierInfo.gpPercent;
    }

    const gpAmount = Number(((safeSubtotal * effectiveGpPercent) / 100).toFixed(2));
    const merchantPlatformFee = this.calculateMerchantPlatformFee(safeSubtotal);
    const merchantPayout = Number(
      Math.max(0, safeSubtotal - gpAmount - merchantPlatformFee).toFixed(2)
    );
    return {
      gpPercent: effectiveGpPercent,
      gpAmount,
      merchantPlatformFee,
      merchantPayout,
      tierInfo,
    };
  }

  /**
   * Subscribes to changes in financial settings.
   */
  static subscribe(listener: PlatformSettingsListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  private static notifyChange(settings: PlatformFinancialSettings) {
    listeners.forEach((fn) => {
      try {
        fn(settings);
      } catch {}
    });
  }
}

// Auto-initialize on import
PlatformSettingsService.getSettings().catch(() => {});
