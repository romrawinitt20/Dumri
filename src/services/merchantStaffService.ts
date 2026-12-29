import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  clampMerchantPrepMinutes,
  DEFAULT_MERCHANT_PREP_MIN,
} from '../utils/merchantPrepSla';
import {
  createLockedStaffSession,
  createOwnerSession,
  createStaffSession,
  hashStaffPin,
  isLegacyStaffPinHash,
  sanitizeStaffPermissions,
  verifyStaffPin,
  canAccessBranch,
  type MerchantActiveSession,
  type MerchantBranch,
  type MerchantBranchScope,
  type MerchantStaffMember,
  type MerchantStaffPermissions,
  type MerchantStaffRolePreset,
  type MerchantStaffStatus,
} from '../utils/merchantStaffRbac';

const KEY_BRANCHES = (mId: number) => `dumri_merchant_branches_v1_${mId}`;
const KEY_STAFF = (mId: number) => `dumri_merchant_staff_v1_${mId}`;
const KEY_SESSION = (mId: number) => `dumri_merchant_active_session_v1_${mId}`;
const KEY_OWNER_PIN = (mId: number) => `dumri_merchant_owner_pin_v1_${mId}`;

type SessionListener = (session: MerchantActiveSession) => void;
const sessionListeners = new Set<SessionListener>();
const inFlightBranches = new Map<number, Promise<MerchantBranch[]>>();
const activeSessionMemoryCache = new Map<number, MerchantActiveSession>();
const inFlightActiveSession = new Map<number, Promise<MerchantActiveSession>>();
const inFlightPreloadSession = new Map<number, Promise<MerchantActiveSession>>();
const shopNameMemoryCache = new Map<number, string>();
const businessTypeMemoryCache = new Map<number, 'food' | 'laundry'>();
const webOwnerPinMemoryCache = new Map<number, string>();

async function writeOwnerPinHashSecurely(safeId: number, pinHash: string): Promise<void> {
  const key = KEY_OWNER_PIN(safeId);
  if (Platform.OS === 'web') {
    webOwnerPinMemoryCache.set(safeId, pinHash);
    await AsyncStorage.removeItem(key).catch(() => {});
    return;
  }
  try {
    await SecureStore.setItemAsync(key, pinHash);
    await AsyncStorage.removeItem(key).catch(() => {});
  } catch {
    webOwnerPinMemoryCache.set(safeId, pinHash);
  }
}

async function readOwnerPinHashSecurely(safeId: number): Promise<string> {
  const key = KEY_OWNER_PIN(safeId);
  if (Platform.OS === 'web') {
    const mem = webOwnerPinMemoryCache.get(safeId);
    if (mem) return mem;
    try {
      const legacy = await AsyncStorage.getItem(key);
      if (legacy) {
        webOwnerPinMemoryCache.set(safeId, legacy);
        await AsyncStorage.removeItem(key).catch(() => {});
        return legacy;
      }
    } catch {}
    return '';
  }
  try {
    const secureVal = await SecureStore.getItemAsync(key);
    if (secureVal) return secureVal;
  } catch {}
  try {
    const legacy = await AsyncStorage.getItem(key);
    if (legacy) {
      await SecureStore.setItemAsync(key, legacy).catch(() => {});
      await AsyncStorage.removeItem(key).catch(() => {});
      return legacy;
    }
  } catch {}
  return webOwnerPinMemoryCache.get(safeId) || '';
}

function normalizePhone(phone: string): string {
  return String(phone || '').replace(/\D/g, '').slice(0, 10);
}

function requireMerchantId(ownerMerchantId: number): number {
  const safeId = Number(ownerMerchantId);
  if (!Number.isFinite(safeId) || safeId <= 0) {
    throw new Error('ไม่พบรหัสร้านค้าที่ยืนยันตัวตนแล้ว');
  }
  return safeId;
}

export const MerchantStaffService = {
  getCachedActiveSessionSync(ownerMerchantId: number): MerchantActiveSession | null {
    const safeId = Number(ownerMerchantId);
    if (!Number.isFinite(safeId) || safeId <= 0) return null;
    return activeSessionMemoryCache.get(safeId) || null;
  },

  getCachedShopNameSync(ownerMerchantId: number): string | null {
    const safeId = Number(ownerMerchantId);
    if (!Number.isFinite(safeId) || safeId <= 0) return null;
    return shopNameMemoryCache.get(safeId) || null;
  },

  setCachedShopNameSync(ownerMerchantId: number, shopName: string): void {
    const safeId = Number(ownerMerchantId);
    const trimmed = String(shopName || '').trim();
    if (!Number.isFinite(safeId) || safeId <= 0 || !trimmed) return;
    shopNameMemoryCache.set(safeId, trimmed);
  },

  getCachedBusinessTypeSync(ownerMerchantId: number): 'food' | 'laundry' | null {
    const safeId = Number(ownerMerchantId);
    if (!Number.isFinite(safeId) || safeId <= 0) return null;
    return businessTypeMemoryCache.get(safeId) || null;
  },

  setCachedBusinessTypeSync(ownerMerchantId: number, bizType: 'food' | 'laundry'): void {
    const safeId = Number(ownerMerchantId);
    if (!Number.isFinite(safeId) || safeId <= 0) return;
    businessTypeMemoryCache.set(safeId, bizType === 'laundry' ? 'laundry' : 'food');
  },

  clearSessionMemoryCache(ownerMerchantId?: number): void {
    if (ownerMerchantId !== undefined) {
      const safeId = Number(ownerMerchantId);
      if (Number.isFinite(safeId) && safeId > 0) {
        activeSessionMemoryCache.delete(safeId);
        inFlightActiveSession.delete(safeId);
        inFlightPreloadSession.delete(safeId);
        shopNameMemoryCache.delete(safeId);
        businessTypeMemoryCache.delete(safeId);
      }
      return;
    }
    activeSessionMemoryCache.clear();
    inFlightActiveSession.clear();
    inFlightPreloadSession.clear();
    shopNameMemoryCache.clear();
    businessTypeMemoryCache.clear();
  },

  subscribeSession(listener: SessionListener) {
    sessionListeners.add(listener);
    return () => {
      sessionListeners.delete(listener);
    };
  },

  notifySession(session: MerchantActiveSession) {
    if (session && Number.isFinite(session.ownerMerchantId) && session.ownerMerchantId > 0) {
      activeSessionMemoryCache.set(session.ownerMerchantId, session);
    }
    sessionListeners.forEach((fn) => {
      try {
        fn(session);
      } catch (e) {
        console.warn('MerchantStaffService notifySession error:', e);
      }
    });
  },

  // ------------------------------------------------------------------
  // Multi-Branch Management (merchant_branches)
  // ------------------------------------------------------------------
  async getBranches(
    ownerMerchantId: number,
    fallbackShopName = 'ร้านค้า DUMRI',
    fallbackAddress = ''
  ): Promise<MerchantBranch[]> {
    const safeId = requireMerchantId(ownerMerchantId);
    const inflight = inFlightBranches.get(safeId);
    if (inflight) return inflight;

    const loader = (async (): Promise<MerchantBranch[]> => {
      try {
        const { data, error } = await supabase
          .from('merchant_branches')
          .select('*')
          .eq('owner_merchant_id', safeId)
          .order('is_primary', { ascending: false })
          .order('id', { ascending: true });

        if (!error && Array.isArray(data) && data.length > 0) {
          const activeRows = data.filter((b: any) => b.status !== 'closed');
          if (activeRows.length > 0) {
            // Deduplicate any legacy duplicate MAIN-01 rows cleanly
            let seenPrimary = false;
            const deduped = activeRows.filter((b: any) => {
              if (b.is_primary || b.branch_code === 'MAIN-01') {
                if (seenPrimary) return false;
                seenPrimary = true;
              }
              return true;
            });

            const mapped: MerchantBranch[] = deduped.map((b: any) => ({
              id: Number(b.id),
              owner_merchant_id: Number(b.owner_merchant_id),
              branch_name: b.branch_name,
              branch_code: b.branch_code,
              address_text: b.address_text,
              phone: b.phone,
              is_primary: Boolean(b.is_primary),
              is_open: b.is_open !== false,
              prep_time_min: clampMerchantPrepMinutes(
                Number(b.prep_time_min) || DEFAULT_MERCHANT_PREP_MIN
              ),
              auto_accept_orders: Boolean(b.auto_accept_orders),
              status: b.status || 'active',
              created_at: b.created_at,
            }));
            await AsyncStorage.setItem(KEY_BRANCHES(safeId), JSON.stringify(mapped)).catch(() => {});
            return mapped;
          }
        }
      } catch {}

      try {
        const cached = await AsyncStorage.getItem(KEY_BRANCHES(safeId));
        if (cached) {
          const parsed = JSON.parse(cached) as MerchantBranch[];
          const activeCached = Array.isArray(parsed)
            ? parsed.filter((b) => b.status !== 'closed')
            : [];
          if (activeCached.length > 0) return activeCached;
        }
      } catch {}

      // Auto-initialize Primary Branch matching the existing merchant store
      const primaryBranch: MerchantBranch = {
        id: safeId * 100 + 1,
        owner_merchant_id: safeId,
        branch_name: fallbackShopName || 'สาขาหลัก',
        branch_code: 'MAIN-01',
        address_text: fallbackAddress || '',
        phone: '',
        is_primary: true,
        is_open: true,
        prep_time_min: DEFAULT_MERCHANT_PREP_MIN,
        auto_accept_orders: false,
        status: 'active',
        created_at: new Date().toISOString(),
      };

      try {
        const { data: inserted } = await supabase
          .from('merchant_branches')
          .insert({
            owner_merchant_id: safeId,
            branch_name: primaryBranch.branch_name,
            branch_code: primaryBranch.branch_code,
            address_text: primaryBranch.address_text,
            is_primary: true,
            is_open: true,
            prep_time_min: DEFAULT_MERCHANT_PREP_MIN,
            auto_accept_orders: false,
            status: 'active',
          })
          .select()
          .single();
        if (inserted?.id) {
          primaryBranch.id = Number(inserted.id);
        }
      } catch {}

      const list = [primaryBranch];
      await AsyncStorage.setItem(KEY_BRANCHES(safeId), JSON.stringify(list)).catch(() => {});
      return list;
    })();

    inFlightBranches.set(safeId, loader);
    try {
      return await loader;
    } finally {
      inFlightBranches.delete(safeId);
    }
  },

  async createBranch(
    ownerMerchantId: number,
    input: {
      branch_name: string;
      address_text?: string;
      phone?: string;
      prep_time_min?: number;
    }
  ): Promise<MerchantBranch> {
    const safeId = requireMerchantId(ownerMerchantId);
    const current = await this.getBranches(safeId);
    const code = `BR-${String(current.length + 1).padStart(2, '0')}`;
    const newBranch: MerchantBranch = {
      id: Date.now(),
      owner_merchant_id: safeId,
      branch_name: input.branch_name.trim(),
      branch_code: code,
      address_text: input.address_text?.trim() || '',
      phone: normalizePhone(input.phone || ''),
      is_primary: false,
      is_open: true,
      prep_time_min: clampMerchantPrepMinutes(
        input.prep_time_min ?? DEFAULT_MERCHANT_PREP_MIN
      ),
      auto_accept_orders: false,
      status: 'active',
      created_at: new Date().toISOString(),
    };

    try {
      const { data: inserted } = await supabase
        .from('merchant_branches')
        .insert({
          owner_merchant_id: safeId,
          branch_name: newBranch.branch_name,
          branch_code: newBranch.branch_code,
          address_text: newBranch.address_text,
          phone: newBranch.phone,
          is_primary: false,
          is_open: true,
          prep_time_min: newBranch.prep_time_min,
          auto_accept_orders: false,
          status: 'active',
        })
        .select()
        .single();
      if (inserted?.id) newBranch.id = Number(inserted.id);
    } catch {}

    const updated = [...current, newBranch];
    await AsyncStorage.setItem(KEY_BRANCHES(safeId), JSON.stringify(updated)).catch(() => {});
    await this.logAction(safeId, 'create_branch', { branch_name: newBranch.branch_name });
    return newBranch;
  },

  async updateBranchOrderSettings(
    ownerMerchantId: number,
    branchId: number,
    patch: { auto_accept_orders?: boolean; prep_time_min?: number }
  ): Promise<MerchantBranch[]> {
    const safeId = requireMerchantId(ownerMerchantId);
    const safePrepMin =
      patch.prep_time_min !== undefined
        ? clampMerchantPrepMinutes(patch.prep_time_min)
        : undefined;
    const current = await this.getBranches(safeId);
    const updated = current.map((b) =>
      b.id === branchId
        ? {
            ...b,
            ...(patch.auto_accept_orders !== undefined
              ? { auto_accept_orders: Boolean(patch.auto_accept_orders) }
              : {}),
            ...(safePrepMin !== undefined ? { prep_time_min: safePrepMin } : {}),
          }
        : b
    );
    await AsyncStorage.setItem(KEY_BRANCHES(safeId), JSON.stringify(updated)).catch(() => {});
    try {
      await supabase
        .from('merchant_branches')
        .update({
          ...(patch.auto_accept_orders !== undefined
            ? { auto_accept_orders: Boolean(patch.auto_accept_orders) }
            : {}),
          ...(safePrepMin !== undefined ? { prep_time_min: safePrepMin } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', branchId)
        .eq('owner_merchant_id', safeId);
    } catch {}
    try {
      const targetBranch = updated.find((b) => b.id === branchId) || updated[0];
      if (!targetBranch || targetBranch.is_primary || updated.length <= 1) {
        await supabase
          .from('merchant_profiles')
          .update({
            ...(patch.auto_accept_orders !== undefined
              ? { auto_accept_orders: Boolean(patch.auto_accept_orders) }
              : {}),
            ...(safePrepMin !== undefined ? { prep_time_min: safePrepMin } : {}),
          })
          .eq('user_id', safeId);
      }
    } catch {}
    return updated;
  },

  async isAutoAcceptEnabled(ownerMerchantId: number): Promise<boolean> {
    const safeId = Number(ownerMerchantId);
    if (!Number.isFinite(safeId) || safeId <= 0) return false;
    try {
      const { data } = await supabase
        .from('merchant_profiles')
        .select('auto_accept_orders')
        .eq('user_id', safeId)
        .maybeSingle();
      if (data && typeof (data as any).auto_accept_orders === 'boolean') {
        return Boolean((data as any).auto_accept_orders);
      }
    } catch {}
    try {
      const branches = await this.getBranches(safeId);
      const primary = branches.find((b) => b.is_primary) || branches[0];
      return Boolean(primary?.auto_accept_orders);
    } catch {
      return false;
    }
  },

  // ------------------------------------------------------------------
  // Store Staff RBAC CRUD (merchant_staff)
  // ------------------------------------------------------------------
  async getStaffList(ownerMerchantId: number): Promise<MerchantStaffMember[]> {
    const safeId = requireMerchantId(ownerMerchantId);

    try {
      const { data, error } = await supabase
        .from('merchant_staff')
        .select('*')
        .eq('owner_merchant_id', safeId)
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const mapped: MerchantStaffMember[] = data.map((s: any) => {
          const role: MerchantStaffRolePreset =
            s.role_preset === 'manager' || s.role_preset === 'supervisor'
              ? s.role_preset
              : 'staff';
          return {
            id: Number(s.id),
            owner_merchant_id: Number(s.owner_merchant_id),
            staff_name: s.staff_name,
            staff_phone: s.staff_phone,
            staff_email: s.staff_email || null,
            pin_hash: s.pin_hash,
            role_preset: role,
            branch_scope: s.branch_scope === 'selected' ? 'selected' : 'all',
            allowed_branch_ids: Array.isArray(s.allowed_branch_ids)
              ? s.allowed_branch_ids.map(Number)
              : [],
            permissions: sanitizeStaffPermissions(role, s.permissions),
            status: s.status === 'suspended' ? 'suspended' : s.status === 'invited' ? 'invited' : 'active',
            created_by_name: s.created_by_name || null,
            created_at: s.created_at,
          };
        });
        await AsyncStorage.setItem(KEY_STAFF(safeId), JSON.stringify(mapped)).catch(() => {});
        return mapped;
      }
    } catch {}

    try {
      const cached = await AsyncStorage.getItem(KEY_STAFF(safeId));
      if (cached) {
        const parsed = JSON.parse(cached) as MerchantStaffMember[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}

    return [];
  },

  async saveStaffMember(
    ownerMerchantId: number,
    input: {
      id?: number;
      staff_name: string;
      staff_phone: string;
      staff_email?: string | null;
      pin?: string;
      role_preset: MerchantStaffRolePreset;
      branch_scope: MerchantBranchScope;
      allowed_branch_ids?: number[];
      permissions?: Partial<MerchantStaffPermissions>;
      status?: MerchantStaffStatus;
      created_by_name?: string;
    }
  ): Promise<MerchantStaffMember> {
    const safeId = requireMerchantId(ownerMerchantId);
    const phone = normalizePhone(input.staff_phone);
    if (!input.staff_name.trim()) {
      throw new Error('กรุณากรอกชื่อ-นามสกุลพนักงาน');
    }
    if (phone.length < 9) {
      throw new Error('กรุณากรอกหมายเลขโทรศัพท์พนักงาน 9–10 หลัก');
    }
    const existingList = await this.getStaffList(safeId);
    const duplicate = existingList.find(
      (s) => normalizePhone(s.staff_phone) === phone && s.id !== input.id
    );
    if (duplicate) {
      throw new Error(`เบอร์โทรศัพท์ ${phone} มีอยู่ในรายชื่อพนักงานร้านนี้แล้ว`);
    }

    const existing = input.id ? existingList.find((s) => s.id === input.id) : undefined;
    const pinClean = String(input.pin || '').replace(/\D/g, '');
    if (!existing && pinClean.length < 4) {
      throw new Error('กรุณากำหนดรหัส PIN พนักงานอย่างน้อย 4 หลัก');
    }
    const pinHash = pinClean.length >= 4 ? hashStaffPin(pinClean) : existing!.pin_hash;

    const safePerms = sanitizeStaffPermissions(input.role_preset, input.permissions);
    const safeBranchIds =
      input.branch_scope === 'selected'
        ? Array.from(new Set((input.allowed_branch_ids || []).map(Number).filter((n) => n > 0)))
        : [];
    if (input.branch_scope === 'selected' && safeBranchIds.length === 0) {
      throw new Error('กรุณาเลือกอย่างน้อย 1 สาขาที่อนุญาตให้พนักงานเข้าถึง');
    }

    let record: MerchantStaffMember = {
      id: existing?.id || Date.now(),
      owner_merchant_id: safeId,
      staff_name: input.staff_name.trim(),
      staff_phone: phone,
      staff_email: input.staff_email?.trim() || null,
      pin_hash: pinHash,
      role_preset: input.role_preset,
      branch_scope: input.branch_scope,
      allowed_branch_ids: safeBranchIds,
      permissions: safePerms,
      status: input.status || existing?.status || 'active',
      created_by_name: input.created_by_name || existing?.created_by_name || 'เจ้าของร้าน',
      created_at: existing?.created_at || new Date().toISOString(),
    };

    try {
      const dbPayload = {
        owner_merchant_id: safeId,
        staff_name: record.staff_name,
        staff_phone: record.staff_phone,
        staff_email: record.staff_email,
        pin_hash: record.pin_hash,
        role_preset: record.role_preset,
        branch_scope: record.branch_scope,
        allowed_branch_ids: record.allowed_branch_ids,
        permissions: record.permissions,
        status: record.status,
        created_by_name: record.created_by_name,
        updated_at: new Date().toISOString(),
      };
      if (existing) {
        await supabase
          .from('merchant_staff')
          .update(dbPayload)
          .eq('id', existing.id)
          .eq('owner_merchant_id', safeId);
      } else {
        const { data: inserted } = await supabase
          .from('merchant_staff')
          .insert(dbPayload)
          .select()
          .single();
        if (inserted?.id) record.id = Number(inserted.id);
      }
    } catch (e) {
      console.warn('Supabase merchant_staff sync note:', e);
    }

    const nextList = existing
      ? existingList.map((s) => (s.id === existing.id ? record : s))
      : [record, ...existingList];
    await AsyncStorage.setItem(KEY_STAFF(safeId), JSON.stringify(nextList)).catch(() => {});
    await this.logAction(safeId, existing ? 'update_staff' : 'add_staff', {
      staff_name: record.staff_name,
      role_preset: record.role_preset,
      branch_scope: record.branch_scope,
    });
    return record;
  },

  async toggleStaffStatus(
    ownerMerchantId: number,
    staffId: number,
    active: boolean
  ): Promise<MerchantStaffMember[]> {
    const safeId = requireMerchantId(ownerMerchantId);
    const status: MerchantStaffStatus = active ? 'active' : 'suspended';
    const current = await this.getStaffList(safeId);
    const updated = current.map((s) => (s.id === staffId ? { ...s, status } : s));
    await AsyncStorage.setItem(KEY_STAFF(safeId), JSON.stringify(updated)).catch(() => {});
    try {
      await supabase
        .from('merchant_staff')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', staffId)
        .eq('owner_merchant_id', safeId);
    } catch {}
    if (!active) {
      const cached = activeSessionMemoryCache.get(safeId);
      if (cached && cached.mode === 'staff' && cached.staffId === staffId) {
        activeSessionMemoryCache.delete(safeId);
      }
    }
    return updated;
  },

  async deleteStaffMember(ownerMerchantId: number, staffId: number): Promise<void> {
    const safeId = requireMerchantId(ownerMerchantId);
    const current = await this.getStaffList(safeId);
    const filtered = current.filter((s) => s.id !== staffId);
    await AsyncStorage.setItem(KEY_STAFF(safeId), JSON.stringify(filtered)).catch(() => {});
    try {
      await supabase
        .from('merchant_staff')
        .delete()
        .eq('id', staffId)
        .eq('owner_merchant_id', safeId);
    } catch {}
    const cached = activeSessionMemoryCache.get(safeId);
    if (cached && cached.mode === 'staff' && cached.staffId === staffId) {
      activeSessionMemoryCache.delete(safeId);
    }
  },

  // ------------------------------------------------------------------
  // Owner PIN + Active Store Session (Owner ↔ Staff + Branch Switch)
  // ------------------------------------------------------------------
  async getOwnerPinHash(ownerMerchantId: number): Promise<string> {
    const safeId = requireMerchantId(ownerMerchantId);
    try {
      const { data, error } = await supabase.rpc('fn_merchant_get_owner_pin_hash', {
        p_merchant_id: safeId,
      });
      if (!error && typeof data === 'string' && data.trim()) {
        await writeOwnerPinHashSecurely(safeId, data.trim());
        return data.trim();
      }
    } catch {}
    const saved = await readOwnerPinHashSecurely(safeId);
    if (saved) return saved;
    return ''; // Fail closed: no default PIN; owner must configure their own PIN
  },

  async setOwnerPin(ownerMerchantId: number, newPin: string): Promise<void> {
    const clean = String(newPin || '').replace(/\D/g, '');
    if (clean.length < 4) {
      throw new Error('กรุณากำหนดรหัส PIN เจ้าของร้านอย่างน้อย 4 หลัก');
    }
    const safeId = requireMerchantId(ownerMerchantId);
    const hashed = hashStaffPin(clean);
    await writeOwnerPinHashSecurely(safeId, hashed);
    try {
      await supabase.rpc('fn_merchant_set_owner_pin_hash', {
        p_merchant_id: safeId,
        p_pin_hash: hashed,
      });
    } catch {}
  },

  async preloadActiveSession(
    ownerMerchantId: number,
    ownerName = 'เจ้าของร้าน'
  ): Promise<MerchantActiveSession> {
    const safeId = requireMerchantId(ownerMerchantId);
    const inflight = inFlightPreloadSession.get(safeId);
    if (inflight) return inflight;

    const loader = (async (): Promise<MerchantActiveSession> => {
      const needProfile =
        !shopNameMemoryCache.has(safeId) || !businessTypeMemoryCache.has(safeId);

      const [mpRes, branches] = await Promise.all([
        needProfile
          ? (async () => {
              try {
                const { data } = await supabase
                  .from('merchant_profiles')
                  .select('shop_name, business_type')
                  .eq('user_id', safeId)
                  .maybeSingle();
                return data || null;
              } catch {
                return null;
              }
            })()
          : Promise.resolve(null),
        this.getBranches(safeId, shopNameMemoryCache.get(safeId) || 'ร้านค้า DUMRI'),
      ]);

      if (mpRes?.shop_name && String(mpRes.shop_name).trim()) {
        this.setCachedShopNameSync(safeId, String(mpRes.shop_name).trim());
      }
      if (mpRes?.business_type) {
        this.setCachedBusinessTypeSync(
          safeId,
          mpRes.business_type === 'laundry' ? 'laundry' : 'food'
        );
      }

      const realShopName = shopNameMemoryCache.get(safeId) || 'ร้านค้า DUMRI';
      return this.getActiveSession(safeId, ownerName, realShopName, branches);
    })();

    inFlightPreloadSession.set(safeId, loader);
    try {
      return await loader;
    } finally {
      inFlightPreloadSession.delete(safeId);
    }
  },

  async getActiveSession(
    ownerMerchantId: number,
    ownerName = 'เจ้าของร้าน',
    defaultBranchName = 'สาขาหลัก',
    prefetchedBranches?: MerchantBranch[]
  ): Promise<MerchantActiveSession> {
    const safeId = requireMerchantId(ownerMerchantId);
    const inflight = inFlightActiveSession.get(safeId);
    if (inflight) return inflight;

    const loader = (async (): Promise<MerchantActiveSession> => {
      const branches =
        Array.isArray(prefetchedBranches) && prefetchedBranches.length > 0
          ? prefetchedBranches
          : await this.getBranches(safeId, defaultBranchName);
      const primary = branches.find((b) => b.is_primary) || branches[0];

      try {
        const raw = await AsyncStorage.getItem(KEY_SESSION(safeId));
        if (raw) {
          const parsed = JSON.parse(raw) as MerchantActiveSession;
          if (parsed && parsed.ownerMerchantId === safeId) {
            // Always re-hydrate live staff permissions so owner revocations apply immediately!
            if (parsed.mode === 'staff' && parsed.staffId) {
              const staffList = await this.getStaffList(safeId);
              const liveStaff = staffList.find((s) => s.id === parsed.staffId);
              if (!liveStaff || liveStaff.status !== 'active') {
                // Fail closed: NEVER escalate a revoked/suspended staff session into an owner session!
                const locked = createLockedStaffSession(
                  safeId,
                  'บัญชีพนักงานถูกระงับสิทธิ์ (กรุณาให้เจ้าของร้านปลดล็อกด้วย PIN)',
                  primary?.id ?? null,
                  primary?.branch_name || defaultBranchName
                );
                await AsyncStorage.setItem(KEY_SESSION(safeId), JSON.stringify(locked)).catch(() => {});
                activeSessionMemoryCache.set(safeId, locked);
                return locked;
              }
              const activeBranch =
                branches.find((b) => b.id === parsed.activeBranchId) ||
                branches.find((b) =>
                  liveStaff.branch_scope === 'all' || liveStaff.allowed_branch_ids.includes(b.id)
                ) ||
                primary;
              const staffSession = createStaffSession(
                liveStaff,
                activeBranch?.id ?? null,
                activeBranch?.branch_name || defaultBranchName
              );
              activeSessionMemoryCache.set(safeId, staffSession);
              return staffSession;
            }

            if (parsed.mode === 'staff' && !parsed.staffId) {
              const locked = createLockedStaffSession(
                safeId,
                parsed.actorName || 'เซสชันพนักงานถูกล็อก',
                primary?.id ?? null,
                primary?.branch_name || defaultBranchName
              );
              activeSessionMemoryCache.set(safeId, locked);
              return locked;
            }

            const activeBranch = branches.find((b) => b.id === parsed.activeBranchId) || primary;
            const ownerSession = createOwnerSession(
              safeId,
              ownerName,
              activeBranch?.id ?? null,
              activeBranch?.branch_name || defaultBranchName
            );
            activeSessionMemoryCache.set(safeId, ownerSession);
            return ownerSession;
          }
        }
      } catch {}

      const initial = createOwnerSession(
        safeId,
        ownerName,
        primary?.id ?? null,
        primary?.branch_name || defaultBranchName
      );
      await AsyncStorage.setItem(KEY_SESSION(safeId), JSON.stringify(initial)).catch(() => {});
      activeSessionMemoryCache.set(safeId, initial);
      return initial;
    })();

    inFlightActiveSession.set(safeId, loader);
    try {
      return await loader;
    } finally {
      inFlightActiveSession.delete(safeId);
    }
  },

  async switchToStaffByPin(
    ownerMerchantId: number,
    staffId: number,
    pin: string
  ): Promise<MerchantActiveSession> {
    const safeId = requireMerchantId(ownerMerchantId);
    const ownerPinHash = await this.getOwnerPinHash(safeId);
    if (!ownerPinHash) {
      throw new Error('กรุณาตั้งรหัส PIN เจ้าของร้านในการตั้งค่าก่อนสลับเข้าโหมดพนักงาน');
    }
    const [staffList, branches] = await Promise.all([
      this.getStaffList(safeId),
      this.getBranches(safeId),
    ]);
    const target = staffList.find((s) => s.id === staffId);
    if (!target) throw new Error('ไม่พบข้อมูลพนักงานในระบบ');
    if (target.status !== 'active') throw new Error('บัญชีพนักงานนี้ถูกระงับการใช้งานชั่วคราว');
    if (!verifyStaffPin(pin, target.pin_hash)) {
      throw new Error('รหัส PIN พนักงานไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง');
    }
    if (isLegacyStaffPinHash(target.pin_hash)) {
      const upgradedHash = hashStaffPin(pin);
      const updatedStaff = staffList.map((s) =>
        s.id === target.id ? { ...s, pin_hash: upgradedHash } : s
      );
      await AsyncStorage.setItem(KEY_STAFF(safeId), JSON.stringify(updatedStaff)).catch(() => {});
      try {
        await supabase
          .from('merchant_staff')
          .update({ pin_hash: upgradedHash, updated_at: new Date().toISOString() })
          .eq('id', target.id)
          .eq('owner_merchant_id', safeId);
      } catch {}
    }
    const allowedBranch =
      branches.find(
        (b) => target.branch_scope === 'all' || target.allowed_branch_ids.includes(b.id)
      ) || branches[0];

    const nextSession = createStaffSession(
      target,
      allowedBranch?.id ?? null,
      allowedBranch?.branch_name || 'สาขาหลัก'
    );
    await AsyncStorage.setItem(KEY_SESSION(safeId), JSON.stringify(nextSession));
    this.notifySession(nextSession);
    await this.logAction(safeId, 'switch_to_staff', {
      staff_id: target.id,
      staff_name: target.staff_name,
      role_preset: target.role_preset,
    });
    return nextSession;
  },

  async switchBackToOwner(
    ownerMerchantId: number,
    ownerPin: string,
    ownerName = 'เจ้าของร้าน'
  ): Promise<MerchantActiveSession> {
    const safeId = requireMerchantId(ownerMerchantId);
    const storedHash = await this.getOwnerPinHash(safeId);
    if (!storedHash) {
      throw new Error('ยังไม่ได้ตั้งรหัส PIN เจ้าของร้าน กรุณาออกจากระบบและเข้าสู่ระบบใหม่ด้วยรหัสผ่านเจ้าของร้าน');
    }
    if (!verifyStaffPin(ownerPin, storedHash)) {
      throw new Error('รหัส PIN เจ้าของร้านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง');
    }
    if (isLegacyStaffPinHash(storedHash)) {
      await writeOwnerPinHashSecurely(safeId, hashStaffPin(ownerPin)).catch(() => {});
    }
    const branches = await this.getBranches(safeId);
    const primary = branches.find((b) => b.is_primary) || branches[0];
    const nextSession = createOwnerSession(
      safeId,
      ownerName,
      primary?.id ?? null,
      primary?.branch_name || 'สาขาหลัก'
    );
    await AsyncStorage.setItem(KEY_SESSION(safeId), JSON.stringify(nextSession));
    this.notifySession(nextSession);
    await this.logAction(safeId, 'switch_to_owner', { owner_name: ownerName });
    return nextSession;
  },

  async switchActiveBranch(
    ownerMerchantId: number,
    branchId: number,
    ownerName = 'เจ้าของร้าน'
  ): Promise<MerchantActiveSession> {
    const safeId = requireMerchantId(ownerMerchantId);
    const [cur, branches] = await Promise.all([
      this.getActiveSession(safeId, ownerName),
      this.getBranches(safeId),
    ]);
    const target = branches.find((b) => b.id === branchId);
    if (!target) throw new Error('ไม่พบสาขาที่เลือก');
    if (!canAccessBranch(cur, branchId)) {
      throw new Error('บัญชีของคุณไม่ได้รับสิทธิ์เข้าถึงสาขานี้');
    }
    const next: MerchantActiveSession = {
      ...cur,
      activeBranchId: target.id,
      activeBranchName: target.branch_name,
    };
    await AsyncStorage.setItem(KEY_SESSION(safeId), JSON.stringify(next));
    this.notifySession(next);
    return next;
  },

  async logAction(
    ownerMerchantId: number,
    action: string,
    details: Record<string, any> = {}
  ): Promise<void> {
    try {
      const safeId = requireMerchantId(ownerMerchantId);
      const raw = await AsyncStorage.getItem(KEY_SESSION(safeId));
      const sess = raw ? (JSON.parse(raw) as MerchantActiveSession) : null;
      await supabase.from('merchant_staff_audit_logs').insert({
        owner_merchant_id: safeId,
        actor_type: sess?.mode === 'staff' ? 'staff' : 'owner',
        actor_staff_id: sess?.mode === 'staff' ? sess.staffId : null,
        actor_name: sess?.actorName || 'เจ้าของร้าน',
        branch_id: sess?.activeBranchId || null,
        action,
        details,
      });
    } catch {}
  },
};
