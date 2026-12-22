import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { resolveGeographyFromInput } from '../constants/thaiGeography';
import type { AdminAccountRecord } from '../types/database.types';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAG_KEYS,
  evaluateFeatureFlag,
  normalizeDistrictCode,
  normalizeStringArray,
  type FeatureFlagAuditLog,
  type FeatureFlagKey,
  type FeatureFlagLocationContext,
  type FeatureFlagRolloutScope,
  type SystemFeatureFlagRecord,
} from '../utils/featureFlagEvaluator';

const STORAGE_KEY_SYSTEM_FLAGS = 'dumri_system_feature_flags_v1';
const CACHE_TTL_MS = 30_000;

export type FeatureFlagListener = (flags: Record<FeatureFlagKey, SystemFeatureFlagRecord>) => void;

export interface UpdateFeatureFlagPatch {
  is_enabled?: boolean;
  rollout_scope?: FeatureFlagRolloutScope;
  allowed_provinces?: string[];
  allowed_districts?: string[];
}

function cloneDefaultFlags(): Record<FeatureFlagKey, SystemFeatureFlagRecord> {
  return {
    RIDE_SERVICE_ENABLED: {
      ...DEFAULT_FEATURE_FLAGS.RIDE_SERVICE_ENABLED,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.RIDE_SERVICE_ENABLED.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.RIDE_SERVICE_ENABLED.allowed_districts],
    },
    MART_SERVICE_ENABLED: {
      ...DEFAULT_FEATURE_FLAGS.MART_SERVICE_ENABLED,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.MART_SERVICE_ENABLED.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.MART_SERVICE_ENABLED.allowed_districts],
    },
    PARCEL_SERVICE_ENABLED: {
      ...DEFAULT_FEATURE_FLAGS.PARCEL_SERVICE_ENABLED,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.PARCEL_SERVICE_ENABLED.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.PARCEL_SERVICE_ENABLED.allowed_districts],
    },
    LAUNDRY_SERVICE_ENABLED: {
      ...DEFAULT_FEATURE_FLAGS.LAUNDRY_SERVICE_ENABLED,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.LAUNDRY_SERVICE_ENABLED.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.LAUNDRY_SERVICE_ENABLED.allowed_districts],
    },
    COMMUNITY_SERVICE_ENABLED: {
      ...DEFAULT_FEATURE_FLAGS.COMMUNITY_SERVICE_ENABLED,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.COMMUNITY_SERVICE_ENABLED.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.COMMUNITY_SERVICE_ENABLED.allowed_districts],
    },
    SOS_ACCIDENT_MODULE: {
      ...DEFAULT_FEATURE_FLAGS.SOS_ACCIDENT_MODULE,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.SOS_ACCIDENT_MODULE.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.SOS_ACCIDENT_MODULE.allowed_districts],
    },
    SOS_CRIME_POLICE: {
      ...DEFAULT_FEATURE_FLAGS.SOS_CRIME_POLICE,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.SOS_CRIME_POLICE.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.SOS_CRIME_POLICE.allowed_districts],
    },
    MOURNING_LOGO_MODE: {
      ...DEFAULT_FEATURE_FLAGS.MOURNING_LOGO_MODE,
      allowed_provinces: [...DEFAULT_FEATURE_FLAGS.MOURNING_LOGO_MODE.allowed_provinces],
      allowed_districts: [...DEFAULT_FEATURE_FLAGS.MOURNING_LOGO_MODE.allowed_districts],
    },
  };
}

function sanitizeDbFlagRow(row: any): SystemFeatureFlagRecord | null {
  const key = String(row?.flag_key || '') as FeatureFlagKey;
  if (!FEATURE_FLAG_KEYS.includes(key)) return null;
  const fallback = DEFAULT_FEATURE_FLAGS[key];
  const scope: FeatureFlagRolloutScope = row?.rollout_scope === 'global' ? 'global' : 'regional';
  return {
    flag_key: key,
    title_th: String(row?.title_th || fallback.title_th),
    description_th: String(row?.description_th || fallback.description_th),
    is_enabled: row?.is_enabled === true,
    rollout_scope: scope,
    allowed_provinces: normalizeStringArray(row?.allowed_provinces),
    allowed_districts: normalizeStringArray(row?.allowed_districts).map((d) => normalizeDistrictCode(d)),
    updated_by: typeof row?.updated_by === 'number' ? row.updated_by : null,
    updated_at: row?.updated_at ? String(row.updated_at) : null,
  };
}

function mergeFlagsWithDefaults(rows: any[]): Record<FeatureFlagKey, SystemFeatureFlagRecord> {
  const merged = cloneDefaultFlags();
  for (const row of rows) {
    const parsed = sanitizeDbFlagRow(row);
    if (parsed) {
      merged[parsed.flag_key] = parsed;
    }
  }
  return merged;
}

const listeners = new Set<FeatureFlagListener>();
let cachedFlags: Record<FeatureFlagKey, SystemFeatureFlagRecord> = cloneDefaultFlags();
let lastFetchedAt = 0;
let storageHydrated = false;
let inFlightFetch: Promise<Record<FeatureFlagKey, SystemFeatureFlagRecord>> | null = null;

function notifyListeners() {
  const snapshot = { ...cachedFlags };
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

async function hydrateFromStorageOnce(): Promise<void> {
  if (storageHydrated) return;
  storageHydrated = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY_SYSTEM_FLAGS);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      cachedFlags = mergeFlagsWithDefaults(Object.values(parsed));
    }
  } catch {
    cachedFlags = cloneDefaultFlags();
  }
}

function resolveLocationContext(location?: FeatureFlagLocationContext | null): FeatureFlagLocationContext {
  if (!location) return {};
  if (location.districtCode || location.provinceCode) {
    return location;
  }
  if (!location.addressText && typeof location.lat !== 'number' && typeof location.lng !== 'number') {
    return {};
  }
  try {
    const resolved = resolveGeographyFromInput({
      address: location.addressText,
      lat: location.lat,
      lng: location.lng,
    });
    return {
      ...location,
      provinceCode: resolved.province_code,
      districtCode: resolved.district_code,
    };
  } catch {
    return location;
  }
}

export class FeatureFlagService {
  static getCachedFlags(): Record<FeatureFlagKey, SystemFeatureFlagRecord> {
    return cachedFlags;
  }

  static subscribe(listener: FeatureFlagListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  static async fetchFlags(forceRefresh = false): Promise<Record<FeatureFlagKey, SystemFeatureFlagRecord>> {
    await hydrateFromStorageOnce();

    const now = Date.now();
    if (!forceRefresh && lastFetchedAt > 0 && now - lastFetchedAt < CACHE_TTL_MS) {
      return cachedFlags;
    }

    if (inFlightFetch && !forceRefresh) {
      return inFlightFetch;
    }

    const request = (async () => {
      try {
        const { data, error } = await supabase
          .from('system_feature_flags')
          .select('flag_key, title_th, description_th, is_enabled, rollout_scope, allowed_provinces, allowed_districts, updated_by, updated_at');

        if (error) {
          throw error;
        }

        if (Array.isArray(data) && data.length > 0) {
          cachedFlags = mergeFlagsWithDefaults(data);
          lastFetchedAt = Date.now();
          await AsyncStorage.setItem(STORAGE_KEY_SYSTEM_FLAGS, JSON.stringify(cachedFlags)).catch(() => {});
          notifyListeners();
        }
      } catch {
        // Keep fail-closed cached/default values if offline
      } finally {
        inFlightFetch = null;
      }
      return cachedFlags;
    })();

    inFlightFetch = request;
    return request;
  }

  static isFeatureEnabled(
    flagKey: FeatureFlagKey,
    location?: FeatureFlagLocationContext | null
  ): boolean {
    const flag = cachedFlags[flagKey] || DEFAULT_FEATURE_FLAGS[flagKey];
    const resolved = resolveLocationContext(location);
    return evaluateFeatureFlag(flag, resolved);
  }

  static async updateFlag(
    flagKey: FeatureFlagKey,
    patch: UpdateFeatureFlagPatch,
    adminAccess: AdminAccountRecord | null | undefined,
    reason?: string
  ): Promise<SystemFeatureFlagRecord> {
    if (!adminAccess || adminAccess.sub_role !== 'super_admin' || !adminAccess.is_active) {
      throw new Error('เฉพาะผู้ดูแลระบบสูงสุด (Super Admin) เท่านั้นที่ปรับสวิตช์ฟีเจอร์ระบบได้');
    }

    const prev = cachedFlags[flagKey] || DEFAULT_FEATURE_FLAGS[flagKey];
    const nextEnabled = typeof patch.is_enabled === 'boolean' ? patch.is_enabled : prev.is_enabled;
    const nextScope: FeatureFlagRolloutScope =
      patch.rollout_scope === 'global' || patch.rollout_scope === 'regional'
        ? patch.rollout_scope
        : prev.rollout_scope;
    const nextProvinces =
      patch.allowed_provinces !== undefined
        ? normalizeStringArray(patch.allowed_provinces)
        : prev.allowed_provinces;
    const nextDistricts =
      patch.allowed_districts !== undefined
        ? normalizeStringArray(patch.allowed_districts).map((d) => normalizeDistrictCode(d))
        : prev.allowed_districts;

    const nowIso = new Date().toISOString();
    const payload = {
      flag_key: flagKey,
      title_th: prev.title_th,
      description_th: prev.description_th,
      is_enabled: nextEnabled,
      rollout_scope: nextScope,
      allowed_provinces: nextProvinces,
      allowed_districts: nextDistricts,
      updated_by: adminAccess.user_id || null,
      updated_at: nowIso,
    };

    const { data, error } = await supabase
      .from('system_feature_flags')
      .upsert(payload, { onConflict: 'flag_key' })
      .select('flag_key, title_th, description_th, is_enabled, rollout_scope, allowed_provinces, allowed_districts, updated_by, updated_at')
      .single();

    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกการตั้งค่า Feature Flag ลงฐานข้อมูลได้');
    }

    const savedRecord = sanitizeDbFlagRow(data) || { ...prev, ...payload };

    const { error: auditError } = await supabase.from('system_feature_flag_audit_logs').insert({
      flag_key: flagKey,
      previous_enabled: prev.is_enabled,
      new_enabled: savedRecord.is_enabled,
      previous_scope: prev.rollout_scope,
      new_scope: savedRecord.rollout_scope,
      allowed_provinces: savedRecord.allowed_provinces,
      allowed_districts: savedRecord.allowed_districts,
      changed_by: adminAccess.user_id || null,
      changed_by_name: adminAccess.full_name || 'Super Admin',
      reason: String(reason || '').trim() || 'ปรับตั้งค่าสวิตช์ฟีเจอร์จาก DUMRI BACK',
    });

    if (auditError) {
      throw new Error(auditError.message || 'บันทึกสวิตช์แล้ว แต่บันทึก Audit Log ไม่สำเร็จ');
    }

    cachedFlags = {
      ...cachedFlags,
      [flagKey]: savedRecord,
    };
    lastFetchedAt = Date.now();
    await AsyncStorage.setItem(STORAGE_KEY_SYSTEM_FLAGS, JSON.stringify(cachedFlags)).catch(() => {});
    notifyListeners();

    return savedRecord;
  }

  static async listAuditLogs(flagKey?: FeatureFlagKey, limit = 20): Promise<FeatureFlagAuditLog[]> {
    let query = supabase
      .from('system_feature_flag_audit_logs')
      .select('id, flag_key, previous_enabled, new_enabled, previous_scope, new_scope, allowed_provinces, allowed_districts, changed_by, changed_by_name, reason, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (flagKey) {
      query = query.eq('flag_key', flagKey);
    }

    const { data, error } = await query;
    if (error || !Array.isArray(data)) {
      return [];
    }

    return data.map((row: any) => ({
      id: Number(row.id),
      flag_key: row.flag_key as FeatureFlagKey,
      previous_enabled: typeof row.previous_enabled === 'boolean' ? row.previous_enabled : null,
      new_enabled: row.new_enabled === true,
      previous_scope: row.previous_scope || null,
      new_scope: row.new_scope === 'global' ? 'global' : 'regional',
      allowed_provinces: normalizeStringArray(row.allowed_provinces),
      allowed_districts: normalizeStringArray(row.allowed_districts),
      changed_by: typeof row.changed_by === 'number' ? row.changed_by : null,
      changed_by_name: row.changed_by_name || null,
      reason: row.reason || null,
      created_at: String(row.created_at || ''),
    }));
  }
}
