import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import {
  DEFAULT_ALL_ZONE_FILTER,
  SYSTEM_ZONES,
  THAI_PROVINCES,
  type ProvinceEntry,
  getProvinceByCode,
} from '../constants/thaiGeography';
import { OperationalZoneService } from './operationalZoneService';
import type { SuperAdminZoneFilter } from '../types/database.types';

const STORAGE_KEY_SUPER_ADMIN_ZONE_FILTER = 'dumri_super_admin_zone_filter_v1';

export type ZoneFilterListener = (filter: SuperAdminZoneFilter) => void;
const listeners: Set<ZoneFilterListener> = new Set();

let currentCachedFilter: SuperAdminZoneFilter = DEFAULT_ALL_ZONE_FILTER;

function isValidZoneFilter(raw: any): raw is SuperAdminZoneFilter {
  if (!raw || typeof raw !== 'object') return false;
  if (raw.mode === 'all') return typeof raw.label === 'string';
  if (raw.mode === 'province') {
    return typeof raw.province_code === 'string' && typeof raw.province_name === 'string';
  }
  if (raw.mode === 'district') {
    return (
      typeof raw.province_code === 'string' &&
      typeof raw.province_name === 'string' &&
      typeof raw.district_code === 'string' &&
      typeof raw.district_name === 'string'
    );
  }
  return false;
}

export class SuperAdminZoneFilterService {
  static subscribe(listener: ZoneFilterListener): () => void {
    listeners.add(listener);

    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === STORAGE_KEY_SUPER_ADMIN_ZONE_FILTER && e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            if (isValidZoneFilter(parsed)) {
              currentCachedFilter = parsed;
              listener(parsed);
            }
          } catch {}
        }
      };
      handleCustom = (e: any) => {
        if (e.detail && isValidZoneFilter(e.detail)) {
          currentCachedFilter = e.detail;
          listener(e.detail);
        }
      };
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_super_admin_zone_filter_event' as any, handleCustom);
    }

    return () => {
      listeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom)
          window.removeEventListener('dumri_super_admin_zone_filter_event' as any, handleCustom);
      }
    };
  }

  private static emitChange(filter: SuperAdminZoneFilter) {
    currentCachedFilter = filter;
    listeners.forEach((fn) => {
      try {
        fn(filter);
      } catch (err) {
        console.warn('SuperAdminZoneFilter listener error:', err);
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('dumri_super_admin_zone_filter_event', { detail: filter })
        );
      } catch {}
    }
  }

  static getCachedFilter(): SuperAdminZoneFilter {
    return currentCachedFilter;
  }

  static async getFilter(): Promise<SuperAdminZoneFilter> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_SUPER_ADMIN_ZONE_FILTER);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidZoneFilter(parsed)) {
          currentCachedFilter = parsed;
          return parsed;
        }
      }
    } catch {}
    currentCachedFilter = DEFAULT_ALL_ZONE_FILTER;
    return DEFAULT_ALL_ZONE_FILTER;
  }

  static async setFilter(filter: SuperAdminZoneFilter): Promise<SuperAdminZoneFilter> {
    try {
      await AsyncStorage.setItem(STORAGE_KEY_SUPER_ADMIN_ZONE_FILTER, JSON.stringify(filter));
    } catch (e) {
      console.warn('Failed saving SuperAdminZoneFilter:', e);
    }
    this.emitChange(filter);
    return filter;
  }

  static async resetToAll(): Promise<SuperAdminZoneFilter> {
    return this.setFilter(DEFAULT_ALL_ZONE_FILTER);
  }

  static getQuickPresets(): SuperAdminZoneFilter[] {
    const unlockedDistricts = OperationalZoneService.getUnlockedDistricts();
    const unlockedProvinces = OperationalZoneService.getUnlockedProvinces();

    const districtFilters: SuperAdminZoneFilter[] = unlockedDistricts.map((d) => {
      const prov = getProvinceByCode(d.province_code);
      return {
        mode: 'district',
        province_code: d.province_code,
        province_name: prov?.name_th || '',
        district_code: d.code,
        district_name: d.name_th,
        zone_id: d.linked_zone_id,
        label: `${d.name_th} (${prov?.name_th || ''})`,
      };
    });

    const provFilters: SuperAdminZoneFilter[] = unlockedProvinces.map((p) => ({
      mode: 'province',
      province_code: p.code,
      province_name: p.name_th,
      label: `จ.${p.name_th}`,
    }));

    return [DEFAULT_ALL_ZONE_FILTER, ...districtFilters, ...provFilters];
  }

  static getProvinceCatalog(): ProvinceEntry[] {
    return THAI_PROVINCES;
  }
}
