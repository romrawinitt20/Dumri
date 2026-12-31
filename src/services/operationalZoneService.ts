import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  DistrictEntry,
  ProvinceEntry,
  SYSTEM_ZONES,
  THAI_PROVINCES,
  THAI_REGIONS,
  ThaiRegionEntry,
  getDistrictByCode,
  getProvinceByCode,
} from '../constants/thaiGeography';

export interface UnlockedZoneConfig {
  unlocked_regions: string[]; // Region IDs e.g. ['northeast']
  unlocked_provinces: string[]; // Province codes e.g. ['46', '41']
  unlocked_districts: string[]; // District codes e.g. ['4610', '4119']
  updated_at: string;
  updated_by?: string;
}

const STORAGE_KEY_OPERATIONAL_ZONES = 'dumri_operational_zones_config_v2';
const APP_SETTINGS_KEY = 'operational_zones';

// Default Launch State per Founder Mindset: Strictly Tha Khan Tho (Kalasin) & Si That (Udon Thani)
export const DEFAULT_UNLOCKED_ZONES: UnlockedZoneConfig = {
  unlocked_regions: ['northeast'],
  unlocked_provinces: ['46', '41'],
  unlocked_districts: ['4611', '4109'], // 4611 = ท่าคันโท (โซน #2), 4109 = ศรีธาตุ (โซน #3)
  updated_at: new Date().toISOString(),
  updated_by: 'system_launch_default',
};

function normalizeDistrictCodes(codes: string[]): string[] {
  return Array.from(
    new Set(
      codes.map((c) => {
        if (c === '4610') return '4611';
        if (c === '4119') return '4109';
        return c;
      })
    )
  );
}

export type OperationalZoneListener = (config: UnlockedZoneConfig) => void;
const listeners = new Set<OperationalZoneListener>();

let cachedConfig: UnlockedZoneConfig = DEFAULT_UNLOCKED_ZONES;
let isInitialized = false;

export class OperationalZoneService {
  /**
   * Initialize service and sync from Supabase cloud or local storage
   */
  static async init(): Promise<UnlockedZoneConfig> {
    if (isInitialized) return cachedConfig;

    try {
      // 1. Try local storage first for instant load
      const localRaw = await AsyncStorage.getItem(STORAGE_KEY_OPERATIONAL_ZONES);
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        if (Array.isArray(parsed?.unlocked_districts)) {
          cachedConfig = {
            ...parsed,
            unlocked_districts: normalizeDistrictCodes(parsed.unlocked_districts),
          };
        }
      }

      // 2. Fetch authoritative cloud settings from Supabase app_settings
      try {
        const { data: cloudRow } = await supabase
          .from('app_settings')
          .select('value')
          .eq('key', APP_SETTINGS_KEY)
          .maybeSingle();

        const rawCloudVal = cloudRow?.value;
        const hasNonEmptyCloudValue =
          rawCloudVal !== null &&
          rawCloudVal !== undefined &&
          (typeof rawCloudVal !== 'string' || rawCloudVal.trim() !== '');

        if (hasNonEmptyCloudValue) {
          let parsed: any = null;
          let parseFailed = false;
          try {
            parsed =
              typeof rawCloudVal === 'string' ? JSON.parse(rawCloudVal) : rawCloudVal;
          } catch {
            parseFailed = true;
            console.warn('OperationalZoneService: failed to parse cloud operational_zones JSON; preserving existing cloud row');
          }
          if (!parseFailed && Array.isArray(parsed?.unlocked_districts)) {
            cachedConfig = {
              ...(parsed as UnlockedZoneConfig),
              unlocked_districts: normalizeDistrictCodes(parsed.unlocked_districts),
            };
            await AsyncStorage.setItem(STORAGE_KEY_OPERATIONAL_ZONES, JSON.stringify(cachedConfig));
          }
        } else {
          // If no cloud setting exists yet, attempt to seed launch defaults via admin RPC
          const { error: seedError } = await supabase.rpc('fn_admin_upsert_app_setting', {
            p_key: APP_SETTINGS_KEY,
            p_value: JSON.stringify(DEFAULT_UNLOCKED_ZONES),
            p_description: 'Operational zones unlocked by Super Admin',
          });
          if (seedError) {
            // Non-admin or offline clients cannot seed; silently retain local/launch defaults
          }
        }
      } catch (cloudErr) {
        // Fallback silently if offline or table restricted
      }
    } catch {}

    isInitialized = true;
    return cachedConfig;
  }

  static getCachedConfig(): UnlockedZoneConfig {
    return cachedConfig;
  }

  static async getConfig(): Promise<UnlockedZoneConfig> {
    if (!isInitialized) {
      return this.init();
    }
    return cachedConfig;
  }

  static subscribe(listener: OperationalZoneListener): () => void {
    listeners.add(listener);
    listener(cachedConfig);

    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === STORAGE_KEY_OPERATIONAL_ZONES && e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            if (Array.isArray(parsed?.unlocked_districts)) {
              cachedConfig = parsed;
              listener(parsed);
            }
          } catch {}
        }
      };
      handleCustom = (e: any) => {
        if (e.detail && Array.isArray(e.detail?.unlocked_districts)) {
          cachedConfig = e.detail;
          listener(e.detail);
        }
      };
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_operational_zones_event' as any, handleCustom);
    }

    return () => {
      listeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) window.removeEventListener('dumri_operational_zones_event' as any, handleCustom);
      }
    };
  }

  private static emitChange(config: UnlockedZoneConfig) {
    cachedConfig = config;
    listeners.forEach((fn) => {
      try {
        fn(config);
      } catch (err) {
        console.warn('OperationalZoneService listener error:', err);
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('dumri_operational_zones_event', { detail: config })
        );
      } catch {}
    }
  }

  static async saveConfig(
    updater: (prev: UnlockedZoneConfig) => UnlockedZoneConfig,
    updatedBy?: string
  ): Promise<UnlockedZoneConfig> {
    const prev = await this.getConfig();
    const updated: UnlockedZoneConfig = {
      ...updater(prev),
      updated_at: new Date().toISOString(),
      ...(updatedBy ? { updated_by: updatedBy } : {}),
    };

    // Persist to Supabase cloud app_settings FIRST via SECURITY DEFINER RPC
    const { error } = await supabase.rpc('fn_admin_upsert_app_setting', {
      p_key: APP_SETTINGS_KEY,
      p_value: JSON.stringify(updated),
      p_description: 'Operational zones unlocked by Super Admin',
    });
    if (error) {
      throw new Error(error.message || 'บันทึกโซนพื้นที่ลงคลาวด์ไม่สำเร็จ');
    }

    // Only update local storage / cache / listeners after confirmed server save
    try {
      await AsyncStorage.setItem(STORAGE_KEY_OPERATIONAL_ZONES, JSON.stringify(updated));
    } catch {}

    this.emitChange(updated);
    return updated;
  }

  // ==================== QUERY HELPERS ====================

  static isDistrictUnlocked(districtCode: string): boolean {
    const target = districtCode === '4610' ? '4611' : districtCode === '4119' ? '4109' : districtCode;
    return (
      cachedConfig.unlocked_districts.includes(target) ||
      cachedConfig.unlocked_districts.includes(districtCode)
    );
  }

  static isProvinceUnlocked(provinceCode: string): boolean {
    return (
      cachedConfig.unlocked_provinces.includes(provinceCode) ||
      cachedConfig.unlocked_districts.some((d) => d.startsWith(provinceCode))
    );
  }

  static isRegionUnlocked(regionId: string): boolean {
    const reg = THAI_REGIONS.find((r) => r.id === regionId);
    if (!reg) return false;
    return reg.province_codes.some((pCode) => this.isProvinceUnlocked(pCode));
  }

  // ==================== UNLOCK / LOCK MUTATIONS ====================

  static async toggleDistrict(districtCode: string, updatedBy?: string): Promise<UnlockedZoneConfig> {
    const targetCode = districtCode === '4610' ? '4611' : districtCode === '4119' ? '4109' : districtCode;
    return this.saveConfig((prev) => {
      const isAlready = prev.unlocked_districts.includes(targetCode);
      const nextDistricts = isAlready
        ? prev.unlocked_districts.filter((c) => c !== targetCode && c !== districtCode)
        : Array.from(new Set([...prev.unlocked_districts, targetCode]));

      // Auto-unlock parent province & region if at least one district is active
      const dist = getDistrictByCode(targetCode);
      const provCode = dist?.province_code || targetCode.slice(0, 2);
      const prov = getProvinceByCode(provCode);
      const regionId = prov?.region_id;

      let nextProvinces = [...prev.unlocked_provinces];
      let nextRegions = [...prev.unlocked_regions];

      if (!isAlready) {
        if (!nextProvinces.includes(provCode)) nextProvinces.push(provCode);
        if (regionId && !nextRegions.includes(regionId)) nextRegions.push(regionId);
      } else {
        // If no districts left in this province, remove province
        const remainingInProv = nextDistricts.filter((c) => c.startsWith(provCode));
        if (remainingInProv.length === 0) {
          nextProvinces = nextProvinces.filter((p) => p !== provCode);
        }
      }

      return {
        ...prev,
        unlocked_districts: nextDistricts,
        unlocked_provinces: nextProvinces,
        unlocked_regions: nextRegions,
      };
    }, updatedBy);
  }

  static async toggleProvince(provinceCode: string, unlockAllDistricts = true, updatedBy?: string): Promise<UnlockedZoneConfig> {
    return this.saveConfig((prev) => {
      const isAlready = prev.unlocked_provinces.includes(provinceCode);
      const prov = getProvinceByCode(provinceCode);
      const regionId = prov?.region_id;
      const distCodes = prov ? prov.districts.map((d) => d.code) : [];

      let nextProvinces = isAlready
        ? prev.unlocked_provinces.filter((p) => p !== provinceCode)
        : Array.from(new Set([...prev.unlocked_provinces, provinceCode]));

      let nextDistricts = [...prev.unlocked_districts];
      if (isAlready) {
        // Remove all districts in this province
        nextDistricts = nextDistricts.filter((d) => !d.startsWith(provinceCode));
      } else if (unlockAllDistricts) {
        // Unlock all districts in this province
        nextDistricts = Array.from(new Set([...nextDistricts, ...distCodes]));
      }

      let nextRegions = [...prev.unlocked_regions];
      if (!isAlready && regionId && !nextRegions.includes(regionId)) {
        nextRegions.push(regionId);
      }

      return {
        ...prev,
        unlocked_districts: nextDistricts,
        unlocked_provinces: nextProvinces,
        unlocked_regions: nextRegions,
      };
    }, updatedBy);
  }

  static async toggleRegion(regionId: string, unlockAll = false, updatedBy?: string): Promise<UnlockedZoneConfig> {
    return this.saveConfig((prev) => {
      const reg = THAI_REGIONS.find((r) => r.id === regionId);
      if (!reg) return prev;

      const isAlready = prev.unlocked_regions.includes(regionId);
      let nextRegions = isAlready
        ? prev.unlocked_regions.filter((r) => r !== regionId)
        : Array.from(new Set([...prev.unlocked_regions, regionId]));

      let nextProvinces = [...prev.unlocked_provinces];
      let nextDistricts = [...prev.unlocked_districts];

      if (isAlready) {
        // Lock all provinces and districts in this region
        const provSet = new Set(reg.province_codes);
        nextProvinces = nextProvinces.filter((p) => !provSet.has(p));
        nextDistricts = nextDistricts.filter((d) => !provSet.has(d.slice(0, 2)));
      } else if (unlockAll) {
        // Unlock all provinces in this region
        nextProvinces = Array.from(new Set([...nextProvinces, ...reg.province_codes]));
        reg.province_codes.forEach((pCode) => {
          const p = getProvinceByCode(pCode);
          if (p) {
            p.districts.forEach((d) => nextDistricts.push(d.code));
          }
        });
        nextDistricts = Array.from(new Set(nextDistricts));
      }

      return {
        ...prev,
        unlocked_districts: nextDistricts,
        unlocked_provinces: nextProvinces,
        unlocked_regions: nextRegions,
      };
    }, updatedBy);
  }

  // ==================== LIST GETTERS FOR UI ====================

  static getUnlockedDistricts(): DistrictEntry[] {
    const result: DistrictEntry[] = [];
    cachedConfig.unlocked_districts.forEach((code) => {
      const dist = getDistrictByCode(code);
      if (dist) result.push(dist);
    });
    return result;
  }

  static getUnlockedProvinces(): ProvinceEntry[] {
    const provCodes = new Set<string>();
    cachedConfig.unlocked_provinces.forEach((p) => provCodes.add(p));
    cachedConfig.unlocked_districts.forEach((d) => provCodes.add(d.slice(0, 2)));

    const result: ProvinceEntry[] = [];
    provCodes.forEach((code) => {
      const p = getProvinceByCode(code);
      if (p) result.push(p);
    });
    return result;
  }
}
