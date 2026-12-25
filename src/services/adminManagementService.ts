import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  buildAreaScopeFromSelection,
  formatAdminAreaScope,
  isAreaScopeSubsetOf,
  isLocationInAdminScope,
  normalizeAdminAreaScope,
  validateAdminAreaScope,
} from '../constants/thaiGeography';
import type {
  AdminAccessAuditEntry,
  AdminAccountRecord,
  AdminCapability,
  AdminPermissionFlags,
  AdminSubRole,
  OwnerPersonalBankConfig,
  UserProfile,
} from '../types/database.types';
import { parseAdminSubRoleFailClosed } from '../utils/adminRoleGuard';

export type { OwnerPersonalBankConfig };

const STORAGE_KEY_ADMINS_CACHE = 'dumri_admin_accounts_cache_v2';
const STORAGE_KEY_OWNER_BANK_CACHE = 'dumri_owner_personal_bank_cache_v2';

export type AdminEventListener = () => void;
const adminListeners: Set<AdminEventListener> = new Set();

export function getPermissionsForSubRole(subRole: AdminSubRole): AdminPermissionFlags {
  if (subRole === 'super_admin') {
    return {
      all: true,
      'users.verify': true,
      'payments.verify': true,
      'complaints.manage': true,
      'orders.view': true,
      'orders.cancel': true,
      'refunds.view': true,
      'refunds.resolve': true,
      'finance.read': true,
      'withdrawals.approve': true,
      'admins.manage': true,
      'investor.read': true,
      'usage.read': true,
    };
  }
  if (subRole === 'investor') {
    return {
      all: false,
      'users.verify': false,
      'payments.verify': false,
      'complaints.manage': false,
      'orders.view': false,
      'orders.cancel': false,
      'refunds.view': false,
      'refunds.resolve': false,
      'finance.read': false,
      'withdrawals.approve': false,
      'admins.manage': false,
      'investor.read': true,
      'usage.read': true,
    };
  }
  if (subRole === 'area_supervisor') {
    return {
      all: false,
      'admins.manage_area': true,
      'users.verify': true,
      'payments.verify': false,
      'complaints.manage': true,
      'orders.view': false,
      'orders.cancel': false,
      'refunds.view': false,
      'refunds.resolve': false,
      'finance.read': false,
      'withdrawals.approve': false,
      'admins.manage': false,
      'usage.read': true,
    };
  }
  if (subRole === 'verifier') {
    return {
      all: false,
      'users.verify': true,
      'payments.verify': false,
      'complaints.manage': false,
      'orders.view': false,
      'orders.cancel': false,
      'refunds.view': false,
      'refunds.resolve': false,
      'finance.read': false,
      'withdrawals.approve': false,
      'admins.manage': false,
      'admins.manage_area': false,
      'usage.read': false,
    };
  }
  return {
    all: false,
    'users.verify': false,
    'payments.verify': false,
    'complaints.manage': true,
    'orders.view': true,
    'orders.cancel': false,
    'refunds.view': false,
    'refunds.resolve': false,
    'finance.read': false,
    'withdrawals.approve': false,
    'admins.manage': false,
    'admins.manage_area': false,
    'usage.read': false,
  };
}

export function getAdminSubRoleLabel(subRole: AdminSubRole): string {
  switch (subRole) {
    case 'super_admin':
      return 'Super Admin (เจ้าของระบบ)';
    case 'area_supervisor':
      return 'Support Super-Admin (หัวหน้าแอดมินพื้นที่)';
    case 'investor':
      return 'ผู้ลงทุน / หุ้นส่วน (ดูปันผลอย่างเดียว)';
    case 'verifier':
      return 'แอดมินตรวจสอบ (สมัครร้านค้า & ไรเดอร์)';
    case 'support':
      return 'แอดมินรับเรื่องร้องเรียน & ประสานงาน';
    default:
      return 'ผู้ดูแลระบบ';
  }
}

export const DEFAULT_OWNER_PERSONAL_BANK: OwnerPersonalBankConfig = {
  bank_name: 'ธนาคารกสิกรไทย (KBank)',
  account_number: '',
  account_holder_name: 'กรุณาตั้งค่าบัญชีรับเงิน Super Admin',
  promptpay_id: '',
  note: 'ช่วงเริ่มต้น: รายรับ/เงินหมุนเวียนและยอดโอนจ่ายร้านค้า-ไรเดอร์ดำเนินการผ่านบัญชีส่วนตัวของ Super Admin พร้อมแนบหลักฐานทุกครั้ง',
  updated_at: '2026-11-26T00:00:00.000Z',
  updated_by_name: 'เจ้าของระบบ (Super Admin)',
};

const lastResolvedAdminByUserId = new Map<number, AdminAccountRecord>();
let ownerBankMemoryCache: OwnerPersonalBankConfig | null = null;

function mapDbAdminRow(row: any): AdminAccountRecord | null {
  if (!row || !row.user_id) return null;
  const adminLevel: 'owner' | 'staff' = row.admin_level === 'owner' ? 'owner' : 'staff';
  const subRole = parseAdminSubRoleFailClosed({
    admin_level: row.admin_level,
    sub_role: row.sub_role,
  });
  if (!subRole) {
    return null;
  }

  const normalizedScope =
    normalizeAdminAreaScope(row.area_scope) ||
    buildAreaScopeFromSelection({ subRole, mode: 'all' });

  return {
    user_id: Number(row.user_id),
    full_name: String(row.full_name || 'ผู้ดูแลระบบ'),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    sub_role: subRole,
    admin_level: adminLevel,
    permissions:
      subRole === 'super_admin'
        ? getPermissionsForSubRole('super_admin')
        : subRole === 'investor'
        ? {
            ...getPermissionsForSubRole('investor'),
            'investor.read': true,
            'usage.read':
              row.permissions && typeof row.permissions === 'object' && 'usage.read' in row.permissions
                ? row.permissions['usage.read'] !== false
                : true,
            'users.verify':
              Boolean(row.permissions && typeof row.permissions === 'object' && row.permissions['users.verify'] === true),
            'complaints.manage':
              Boolean(row.permissions && typeof row.permissions === 'object' && row.permissions['complaints.manage'] === true),
          }
        : subRole === 'area_supervisor'
        ? {
            all: false,
            'admins.manage_area': Boolean(row.permissions?.['admins.manage_area'] === true),
            'users.verify': Boolean(row.permissions?.['users.verify'] === true),
            'complaints.manage': Boolean(row.permissions?.['complaints.manage'] === true),
            'usage.read': Boolean(row.permissions?.['usage.read'] === true),
            'payments.verify': Boolean(row.permissions?.['payments.verify'] === true),
            'orders.view': Boolean(row.permissions?.['orders.view'] === true),
            'orders.cancel': false,
            'refunds.view': false,
            'refunds.resolve': false,
            'finance.read': false,
            'withdrawals.approve': false,
            'admins.manage': false,
          }
        : {
            all: false,
            'users.verify': Boolean(row.permissions?.['users.verify'] === true),
            'payments.verify': Boolean(row.permissions?.['payments.verify'] === true),
            'complaints.manage': Boolean(row.permissions?.['complaints.manage'] === true),
            'orders.view': Boolean(row.permissions?.['orders.view'] === true),
            'orders.cancel': Boolean(row.permissions?.['orders.cancel'] === true),
            'refunds.view': Boolean(row.permissions?.['refunds.view'] === true),
            'refunds.resolve': Boolean(row.permissions?.['refunds.resolve'] === true),
            'usage.read': Boolean(row.permissions?.['usage.read'] === true),
            'finance.read': false,
            'withdrawals.approve': false,
            'admins.manage': false,
            'admins.manage_area': false,
          },
    area_scope: normalizedScope,
    is_active: Boolean(row.is_active),
    account_status: (row.account_status as any) || (row.is_active ? 'active' : 'suspended'),
    created_by_id: Number(row.created_by_id || 1),
    created_by_name: row.created_by_name
      ? String(row.created_by_name)
      : adminLevel === 'owner'
      ? 'ระบบหลัก'
      : 'Super Admin',
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

async function invokeAdminAuthEdge<T = any>(payload: Record<string, unknown>): Promise<T> {
  let token: string | null = null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    token = sessionData?.session?.access_token || null;
    if (token && !token.startsWith('token-')) {
      const { data: userData, error: userErr } = await supabase.auth.getUser(token);
      if (userErr || !userData?.user) {
        const { data: refreshed } = await supabase.auth.refreshSession();
        token = refreshed?.session?.access_token || null;
      }
    } else {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed?.session?.access_token && !refreshed.session.access_token.startsWith('token-')) {
        token = refreshed.session.access_token;
      }
    }
  } catch {}

  if (!token || token.startsWith('token-')) {
    throw new Error('เซสชัน Super Admin หมดอายุ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่อีกครั้ง');
  }

  const { data, error } = await supabase.functions.invoke('dumri-admin-auth', {
    body: payload,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (error) {
    let message = error.message || 'ไม่สามารถติดต่อระบบยืนยันตัวตน Supabase ได้';
    try {
      const ctxBody = await (error as any)?.context?.json?.();
      if (ctxBody?.error) message = ctxBody.error;
    } catch {}
    throw new Error(message);
  }
  if (!data?.ok) {
    throw new Error(data?.error || 'การดำเนินการบน Supabase ไม่สำเร็จ');
  }
  return data as T;
}

export class AdminManagementService {
  static subscribe(listener: AdminEventListener): () => void {
    adminListeners.add(listener);
    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync_admins') listener();
      };
      handleCustom = () => listener();
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_admins_event' as any, handleCustom);
    }

    return () => {
      adminListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) window.removeEventListener('dumri_admins_event' as any, handleCustom);
      }
    };
  }

  private static notifyChange() {
    adminListeners.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.warn('Admin listener error:', e);
      }
    });
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('dumri_admins_event'));
        window.localStorage.setItem('dumri_cross_tab_sync_admins', String(Date.now()));
      } catch {}
    }
  }

  /**
   * Load live admin accounts directly from Supabase (`fn_owner_list_admins_v2` / `fn_owner_list_admins`).
   * Never seeds hardcoded passwords or fake staff accounts.
   */
  static async getAllAdmins(): Promise<AdminAccountRecord[]> {
    try {
      const { data: managedData, error: managedErr } = await supabase.rpc('fn_admin_list_managed_admins');
      if (!managedErr && Array.isArray(managedData)) {
        const mapped = managedData
          .map(mapDbAdminRow)
          .filter((r): r is AdminAccountRecord => r !== null);
        await AsyncStorage.setItem(STORAGE_KEY_ADMINS_CACHE, JSON.stringify(mapped)).catch(() => {});
        return mapped;
      }

      const { data, error } = await supabase.rpc('fn_owner_list_admins_v2');
      if (!error && Array.isArray(data) && data.length > 0) {
        const mapped = data
          .map(mapDbAdminRow)
          .filter((r): r is AdminAccountRecord => r !== null);
        await AsyncStorage.setItem(STORAGE_KEY_ADMINS_CACHE, JSON.stringify(mapped)).catch(() => {});
        return mapped;
      }

      // Backward-compatible fallback to v1 RPC if needed
      const { data: v1Data, error: v1Err } = await supabase.rpc('fn_owner_list_admins');
      if (!v1Err && Array.isArray(v1Data) && v1Data.length > 0) {
        const mapped = v1Data
          .map(mapDbAdminRow)
          .filter((r): r is AdminAccountRecord => r !== null);
        await AsyncStorage.setItem(STORAGE_KEY_ADMINS_CACHE, JSON.stringify(mapped)).catch(() => {});
        return mapped;
      }
    } catch (err) {
      console.warn('[AdminManagementService] getAllAdmins live fetch note:', err);
    }

    // Offline read-only cache fallback (never contains passwords)
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ADMINS_CACHE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  }

  private static async syncActiveProfileIfMatches(updatedAdmin: {
    user_id: number;
    full_name: string;
    phone: string;
    email: string;
    account_status?: string;
  }) {
    try {
      const rawActive = await AsyncStorage.getItem('dumri_active_profile');
      if (!rawActive) return;
      const active = JSON.parse(rawActive);
      if (active && active.role === 'admin' && Number(active.id) === Number(updatedAdmin.user_id)) {
        const nextProfile = {
          ...active,
          full_name: updatedAdmin.full_name,
          phone: updatedAdmin.phone,
          email: updatedAdmin.email,
          status: updatedAdmin.account_status || active.status,
        };
        await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(nextProfile));
      }
    } catch {}
  }

  /**
   * Load live admin audit log directly from Supabase (`fn_owner_admin_access_audit_v2`).
   * Zero fabricated seed logs (Rule #52).
   */
  static async getAuditLogs(): Promise<AdminAccessAuditEntry[]> {
    try {
      const { data: managedAudit, error: managedErr } = await supabase.rpc('fn_admin_list_managed_audit', { p_limit: 100 });
      if (!managedErr && Array.isArray(managedAudit)) {
        return managedAudit.map((row: any) => ({
          id: String(row.id),
          actor_id: Number(row.actor_id || 1),
          actor_name: String(row.actor_name || 'Super Admin'),
          target_user_id: Number(row.target_user_id || 1),
          target_name: String(row.target_name || 'ผู้ดูแลระบบ'),
          action: (row.action || 'ADMIN_PERMISSIONS_UPDATED') as any,
          old_summary: row.old_summary ? String(row.old_summary) : null,
          new_summary: String(row.new_summary || '-'),
          created_at: String(row.created_at || new Date().toISOString()),
        }));
      }

      const { data, error } = await supabase.rpc('fn_owner_admin_access_audit_v2', { p_limit: 100 });
      if (!error && Array.isArray(data)) {
        return data.map((row: any) => ({
          id: String(row.id),
          actor_id: Number(row.actor_id || 1),
          actor_name: String(row.actor_name || 'Super Admin'),
          target_user_id: Number(row.target_user_id || 1),
          target_name: String(row.target_name || 'ผู้ดูแลระบบ'),
          action: (row.action || 'ADMIN_PERMISSIONS_UPDATED') as any,
          old_summary: row.old_summary ? String(row.old_summary) : null,
          new_summary: String(row.new_summary || '-'),
          created_at: String(row.created_at || new Date().toISOString()),
        }));
      }
    } catch (err) {
      console.warn('[AdminManagementService] getAuditLogs note:', err);
    }
    return [];
  }

  /**
   * Read live Owner Personal Bank & PromptPay config from Supabase (`fn_get_owner_bank_config`).
   */
  static async getOwnerBankConfig(): Promise<OwnerPersonalBankConfig> {
    try {
      const { data, error } = await supabase.rpc('fn_get_owner_bank_config');
      if (!error && data && typeof data === 'object') {
        const cfg: OwnerPersonalBankConfig = {
          bank_name: String((data as any).bank_name || DEFAULT_OWNER_PERSONAL_BANK.bank_name),
          account_number: String((data as any).account_number || ''),
          account_holder_name: String(
            (data as any).account_holder_name || DEFAULT_OWNER_PERSONAL_BANK.account_holder_name
          ),
          promptpay_id: String((data as any).promptpay_id || ''),
          note: String((data as any).note || DEFAULT_OWNER_PERSONAL_BANK.note),
          updated_at: String((data as any).updated_at || new Date().toISOString()),
          updated_by_name: String((data as any).updated_by_name || 'เจ้าของระบบ (Super Admin)'),
        };
        ownerBankMemoryCache = cfg;
        await AsyncStorage.removeItem(STORAGE_KEY_OWNER_BANK_CACHE).catch(() => {});
        return cfg;
      }
    } catch (err) {
      console.warn('[AdminManagementService] getOwnerBankConfig live fetch note:', err);
    }

    if (ownerBankMemoryCache) {
      return ownerBankMemoryCache;
    }
    return DEFAULT_OWNER_PERSONAL_BANK;
  }

  static async getOwnerPersonalBank(): Promise<OwnerPersonalBankConfig> {
    return this.getOwnerBankConfig();
  }

  /**
   * Persist Owner Personal Bank & PromptPay config directly to Supabase (`fn_owner_update_bank_config`).
   * Throws real error on failure (never silently fakes local save).
   */
  static async updateOwnerBankConfig(
    actor: AdminAccountRecord | null | undefined,
    config: {
      bank_name: string;
      account_number: string;
      account_holder_name: string;
      promptpay_id?: string;
      note?: string;
    }
  ): Promise<OwnerPersonalBankConfig> {
    if (!actor || actor.sub_role !== 'super_admin' || !actor.is_active) {
      throw new Error('เฉพาะ Super Admin เท่านั้นที่สามารถแก้ไขบัญชีรับ-จ่ายเงินได้');
    }
    if (!config.bank_name.trim() || !config.account_number.trim() || !config.account_holder_name.trim()) {
      throw new Error('กรุณากรอกชื่อธนาคาร เลขบัญชี และชื่อบัญชีให้ครบถ้วน');
    }

    const { data, error } = await supabase.rpc('fn_owner_update_bank_config', {
      p_bank_name: config.bank_name.trim(),
      p_account_number: config.account_number.trim(),
      p_account_holder_name: config.account_holder_name.trim(),
      p_promptpay_id: (config.promptpay_id || '').trim(),
      p_note: (config.note || '').trim(),
    });

    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกบัญชีธนาคารขึ้น Supabase ได้ กรุณาล็อกอินใหม่แล้วลองอีกครั้ง');
    }

    const saved: OwnerPersonalBankConfig = {
      bank_name: String((data as any)?.bank_name || config.bank_name.trim()),
      account_number: String((data as any)?.account_number || config.account_number.trim()),
      account_holder_name: String((data as any)?.account_holder_name || config.account_holder_name.trim()),
      promptpay_id: String((data as any)?.promptpay_id || (config.promptpay_id || '').trim()),
      note: String((data as any)?.note || (config.note || '').trim()),
      updated_at: String((data as any)?.updated_at || new Date().toISOString()),
      updated_by_name: String((data as any)?.updated_by_name || actor.full_name),
    };

    ownerBankMemoryCache = saved;
    await AsyncStorage.removeItem(STORAGE_KEY_OWNER_BANK_CACHE).catch(() => {});
    this.notifyChange();
    return saved;
  }

  static hasCapability(
    admin: AdminAccountRecord | null | undefined,
    capability: AdminCapability
  ): boolean {
    if (!admin || !admin.is_active || admin.account_status !== 'active') {
      return false;
    }
    if (admin.sub_role === 'super_admin' || admin.permissions?.all) {
      return true;
    }
    if (admin.sub_role === 'investor') {
      if (capability === 'view_investor_portal') return true;
      if (capability === 'view_app_usage') return admin.permissions?.['usage.read'] !== false;
      if (capability === 'verify_entities') return admin.permissions?.['users.verify'] === true;
      if (capability === 'handle_complaints') return admin.permissions?.['complaints.manage'] === true;
      return false;
    }
    switch (capability) {
      case 'view_overview':
        return false; // Owner / Super Admin exclusive
      case 'view_app_usage':
        return admin.permissions?.['usage.read'] === true;
      case 'verify_entities':
        return admin.permissions?.['users.verify'] === true;
      case 'verify_payments':
        return admin.permissions?.['payments.verify'] === true;
      case 'handle_complaints':
        return admin.permissions?.['complaints.manage'] === true;
      case 'manage_area_admins':
        return admin.sub_role === 'area_supervisor' && admin.permissions?.['admins.manage_area'] === true;
      case 'view_investor_portal':
      case 'approve_withdrawals':
      case 'view_ledger':
      case 'manage_admins':
        return false; // Owner / Super Admin exclusive
      default:
        return false;
    }
  }

  static isEntityInScope(
    admin: AdminAccountRecord | null | undefined,
    location: {
      zone_id?: number | null;
      zone_name?: string | null;
      address?: string | null;
      province_name?: string | null;
      district_name?: string | null;
      lat?: number | null;
      lng?: number | null;
    }
  ): boolean {
    return isLocationInAdminScope(admin, location);
  }

  static getCachedResolvedAdmin(
    userId: number | null | undefined
  ): AdminAccountRecord | null {
    if (!userId) return null;
    return lastResolvedAdminByUserId.get(Number(userId)) ?? null;
  }

  static clearResolvedAdminCache(): void {
    lastResolvedAdminByUserId.clear();
    ownerBankMemoryCache = null;
    AsyncStorage.removeItem(STORAGE_KEY_OWNER_BANK_CACHE).catch(() => {});
  }

  /**
   * Resolve admin access strictly from live Supabase (`fn_my_admin_profile`) first.
   */
  static async resolveAdminByUserProfile(
    profile: UserProfile | null | undefined
  ): Promise<AdminAccountRecord | null> {
    if (!profile || profile.role !== 'admin') return null;

    try {
      const { data, error } = await supabase.rpc('fn_my_admin_profile');
      if (!error && Array.isArray(data) && data.length > 0) {
        const mapped = mapDbAdminRow(data[0]);
        if (mapped) {
          lastResolvedAdminByUserId.set(mapped.user_id, mapped);
          return mapped;
        }
      }
    } catch (err) {
      console.warn('[AdminManagementService] fn_my_admin_profile note:', err);
    }

    lastResolvedAdminByUserId.delete(Number(profile.id));
    // Fail closed: never synthesize access when live Supabase verification fails
    return null;
  }

  /**
   * Public self-registration is strictly prohibited for admins.
   */
  static assertPublicRegistrationBlocked(role: string): void {
    if (role === 'admin') {
      throw new Error(
        'ไม่อนุญาตให้สมัครเป็นผู้ดูแลระบบด้วยตนเอง บัญชีแอดมินต้องสร้างและกำหนดโซนโดย Super Admin เท่านั้น'
      );
    }
  }

  /**
   * Super Admin creates a real zone-scoped Verifier or Support admin in Supabase (Auth + DB).
   */
  static async createAdmin(
    actor: AdminAccountRecord | null | undefined,
    input: {
      fullName: string;
      phone: string;
      email: string;
      password: string;
      subRole: 'area_supervisor' | 'verifier' | 'support';
      scopeMode: 'province' | 'districts';
      provinceCode?: string;
      provinceCodes?: string[];
      districtCodes?: string[];
      permissions?: AdminPermissionFlags;
    }
  ): Promise<AdminAccountRecord> {
    if (!this.hasCapability(actor, 'manage_area_admins') || !actor) {
      throw new Error('เฉพาะ Super Admin หรือ Support Super-Admin เท่านั้นที่สามารถสร้างแอดมินใหม่ได้');
    }
    const isOwner = actor.sub_role === 'super_admin';
    if (!isOwner && input.subRole === 'area_supervisor') {
      throw new Error('หัวหน้าแอดมินพื้นที่ไม่สามารถสร้างหัวหน้าแอดมินพื้นที่เพิ่มได้');
    }
    const cleanPhone = input.phone.trim().replace(/[^0-9]/g, '');
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanPwd = input.password.trim();
    if (!input.fullName.trim()) throw new Error('กรุณากรอกชื่อ-นามสกุลของแอดมิน');
    if (cleanPhone.length < 9 || cleanPhone.length > 10) throw new Error('กรุณากรอกเบอร์โทรศัพท์ 9-10 หลักให้ถูกต้อง');
    if (!cleanEmail.includes('@')) throw new Error('กรุณากรอกอีเมลสำหรับเข้าสู่ระบบให้ถูกต้อง');
    if (cleanPwd.length < 6) throw new Error('กรุณากำหนดรหัสผ่านอย่างน้อย 6 ตัวอักษร');

    const areaScope = buildAreaScopeFromSelection({
      subRole: input.subRole,
      mode: input.scopeMode,
      provinceCode: input.provinceCode,
      provinceCodes: input.provinceCodes,
      districtCodes: input.districtCodes || [],
    });
    validateAdminAreaScope(input.subRole, areaScope);
    if (!isOwner && !isAreaScopeSubsetOf(areaScope, actor.area_scope)) {
      throw new Error('ขอบเขตพื้นที่ของแอดมินใหม่ต้องอยู่ภายในพื้นที่ที่คุณดูแลเท่านั้น');
    }

    const basePerms = input.permissions || getPermissionsForSubRole(input.subRole);
    const effectivePerms: AdminPermissionFlags =
      input.subRole === 'area_supervisor'
        ? {
            'admins.manage_area': true,
            'users.verify': basePerms['users.verify'] === true,
            'complaints.manage': basePerms['complaints.manage'] === true,
            'usage.read': basePerms['usage.read'] === true,
          }
        : isOwner
        ? {
            'users.verify': basePerms['users.verify'] === true,
            'complaints.manage': basePerms['complaints.manage'] === true,
            'usage.read': basePerms['usage.read'] === true,
            'payments.verify': basePerms['payments.verify'] === true,
          }
        : {
            'users.verify': basePerms['users.verify'] === true && actor.permissions?.['users.verify'] === true,
            'complaints.manage':
              basePerms['complaints.manage'] === true && actor.permissions?.['complaints.manage'] === true,
            'usage.read': basePerms['usage.read'] === true && actor.permissions?.['usage.read'] === true,
          };

    const res = await invokeAdminAuthEdge({
      action: 'owner_create_staff_admin',
      full_name: input.fullName.trim(),
      phone: cleanPhone,
      email: cleanEmail,
      password: cleanPwd,
      sub_role: input.subRole,
      area_scope: areaScope,
      permissions: effectivePerms,
    });

    const created: AdminAccountRecord = {
      user_id: Number(res.user_id),
      full_name: input.fullName.trim(),
      phone: cleanPhone,
      email: cleanEmail,
      sub_role: input.subRole,
      admin_level: 'staff',
      permissions: (res.permissions as AdminPermissionFlags) || effectivePerms,
      area_scope: areaScope,
      is_active: true,
      account_status: 'active',
      created_by_id: actor.user_id,
      created_by_name: actor.full_name,
      created_at: res.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    await this.getAllAdmins();
    this.notifyChange();
    return created;
  }

  /**
   * Super Admin or Area Supervisor updates an existing subordinate staff admin in Supabase (Auth + DB).
   */
  static async updateAdminRoleAndScope(
    actor: AdminAccountRecord | null | undefined,
    targetUserId: number,
    patch: {
      fullName?: string;
      phone?: string;
      email?: string;
      password?: string;
      subRole: 'area_supervisor' | 'verifier' | 'support';
      scopeMode: 'province' | 'districts';
      provinceCode?: string;
      provinceCodes?: string[];
      districtCodes?: string[];
      permissions?: AdminPermissionFlags;
      isActive?: boolean;
    }
  ): Promise<AdminAccountRecord> {
    if (!this.hasCapability(actor, 'manage_area_admins') || !actor) {
      throw new Error('เฉพาะ Super Admin หรือ Support Super-Admin เท่านั้นที่สามารถแก้ไขข้อมูล ตำแหน่ง สิทธิ์ หรือโซนแอดมินได้');
    }
    const isOwner = actor.sub_role === 'super_admin';
    if (targetUserId === 1 || targetUserId === actor.user_id) {
      throw new Error('ไม่สามารถลดระดับบัญชีตัวเองผ่านเมนูนี้ได้');
    }
    if (!isOwner && patch.subRole === 'area_supervisor') {
      throw new Error('หัวหน้าแอดมินพื้นที่ไม่สามารถแต่งตั้งหัวหน้าแอดมินพื้นที่เพิ่มได้');
    }

    const nextScope = buildAreaScopeFromSelection({
      subRole: patch.subRole,
      mode: patch.scopeMode,
      provinceCode: patch.provinceCode,
      provinceCodes: patch.provinceCodes,
      districtCodes: patch.districtCodes || [],
    });
    validateAdminAreaScope(patch.subRole, nextScope);
    if (!isOwner && !isAreaScopeSubsetOf(nextScope, actor.area_scope)) {
      throw new Error('ขอบเขตพื้นที่ต้องอยู่ภายในพื้นที่ที่คุณดูแลเท่านั้น');
    }

    const basePerms = patch.permissions || getPermissionsForSubRole(patch.subRole);
    const effectivePerms: AdminPermissionFlags =
      patch.subRole === 'area_supervisor'
        ? {
            'admins.manage_area': true,
            'users.verify': basePerms['users.verify'] === true,
            'complaints.manage': basePerms['complaints.manage'] === true,
            'usage.read': basePerms['usage.read'] === true,
          }
        : isOwner
        ? {
            'users.verify': basePerms['users.verify'] === true,
            'complaints.manage': basePerms['complaints.manage'] === true,
            'usage.read': basePerms['usage.read'] === true,
            'payments.verify': basePerms['payments.verify'] === true,
          }
        : {
            'users.verify': basePerms['users.verify'] === true && actor.permissions?.['users.verify'] === true,
            'complaints.manage':
              basePerms['complaints.manage'] === true && actor.permissions?.['complaints.manage'] === true,
            'usage.read': basePerms['usage.read'] === true && actor.permissions?.['usage.read'] === true,
          };

    await invokeAdminAuthEdge({
      action: 'owner_update_staff_admin',
      target_user_id: targetUserId,
      full_name: patch.fullName?.trim(),
      phone: patch.phone?.trim().replace(/[^0-9]/g, ''),
      email: patch.email?.trim().toLowerCase(),
      password: patch.password?.trim() || '',
      sub_role: patch.subRole,
      area_scope: nextScope,
      permissions: effectivePerms,
      is_active: patch.isActive,
    });

    const refreshed = await this.getAllAdmins();
    const updated = refreshed.find((a) => a.user_id === targetUserId);
    this.notifyChange();
    if (!updated) {
      throw new Error('อัปเดตสำเร็จแล้ว แต่ไม่พบข้อมูลล่าสุด กรุณารีเฟรชหน้าจอ');
    }
    return updated;
  }

  /**
   * Super Admin updates own login credentials (name, phone, email, password) atomically in
   * Supabase Auth (`auth.users`) AND PostgreSQL (`public.users` bcrypt + `admin_access_audit`).
   */
  static async updateSuperAdminCredentials(
    actor: AdminAccountRecord | null | undefined,
    patch: {
      fullName?: string;
      phone?: string;
      email?: string;
      password?: string;
      currentPassword?: string;
    }
  ): Promise<AdminAccountRecord> {
    if (!actor || actor.sub_role !== 'super_admin' || !actor.is_active) {
      throw new Error('เฉพาะ Super Admin ที่ใช้งานอยู่เท่านั้นที่สามารถแก้ไขข้อมูลบัญชีเจ้าของระบบได้');
    }

    const nextName = patch.fullName !== undefined ? patch.fullName.trim() : actor.full_name;
    if (nextName.length < 2) throw new Error('กรุณากรอกชื่อ-นามสกุลอย่างน้อย 2 ตัวอักษร');

    const nextPhone = patch.phone !== undefined ? patch.phone.trim().replace(/[^0-9]/g, '') : actor.phone;
    if (nextPhone.length < 9 || nextPhone.length > 10) {
      throw new Error('กรุณากรอกเบอร์โทรศัพท์ 9-10 หลักให้ถูกต้อง');
    }

    const nextEmail = patch.email !== undefined ? patch.email.trim().toLowerCase() : actor.email.trim().toLowerCase();
    if (!nextEmail.includes('@')) throw new Error('กรุณากรอกอีเมลให้ถูกต้อง');

    const trimmedPwd = patch.password?.trim() || '';
    if (trimmedPwd.length > 0 && trimmedPwd.length < 6) {
      throw new Error('กรุณากำหนดรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร');
    }

    // Persist atomically to BOTH Supabase auth.users & public.users via Edge Function
    const res = await invokeAdminAuthEdge({
      action: 'owner_update_super_admin_credentials',
      full_name: nextName,
      phone: nextPhone,
      email: nextEmail,
      new_password: trimmedPwd || undefined,
      current_password: patch.currentPassword?.trim() || undefined,
    });

    // Silently re-establish fresh JWT session so Super Admin is NOT kicked out after password/email change
    if (trimmedPwd.length >= 6) {
      await supabase.auth.signInWithPassword({ email: nextEmail, password: trimmedPwd }).catch(() => {});
    } else {
      await supabase.auth.refreshSession().catch(() => {});
    }

    const updated: AdminAccountRecord = {
      ...actor,
      full_name: String(res?.profile?.full_name || nextName),
      phone: String(res?.profile?.phone || nextPhone),
      email: String(res?.profile?.email || nextEmail),
      sub_role: 'super_admin',
      admin_level: 'owner',
      area_scope: buildAreaScopeFromSelection({ subRole: 'super_admin', mode: 'all' }),
      updated_at: String(res?.profile?.updated_at || new Date().toISOString()),
    };

    await this.syncActiveProfileIfMatches(updated);
    await this.getAllAdmins();
    this.notifyChange();
    return updated;
  }

  /**
   * Super Admin toggles active/suspended status for a staff admin in Supabase (Auth + DB).
   */
  static async toggleAdminActive(
    actor: AdminAccountRecord | null | undefined,
    targetUserId: number
  ): Promise<AdminAccountRecord> {
    if (!this.hasCapability(actor, 'manage_area_admins') || !actor) {
      throw new Error('เฉพาะ Super Admin หรือ Support Super-Admin เท่านั้นที่สามารถระงับหรือเปิดใช้งานแอดมินได้');
    }
    if (targetUserId === 1 || targetUserId === actor.user_id) {
      throw new Error('ไม่สามารถระงับบัญชีตัวเองหรือ Super Admin เจ้าของระบบได้');
    }

    await invokeAdminAuthEdge({
      action: 'owner_toggle_staff_admin',
      target_user_id: targetUserId,
    });

    const refreshed = await this.getAllAdmins();
    const updated = refreshed.find((a) => a.user_id === targetUserId);
    this.notifyChange();
    if (!updated) throw new Error('อัปเดตสถานะสำเร็จแล้ว กรุณารีเฟรชหน้าจอ');
    return updated;
  }

  /**
   * Super Admin or Area Supervisor permanently revokes & bans a subordinate staff admin in Supabase (Auth + DB).
   */
  static async deleteAdmin(
    actor: AdminAccountRecord | null | undefined,
    targetUserId: number
  ): Promise<void> {
    if (!this.hasCapability(actor, 'manage_area_admins') || !actor) {
      throw new Error('เฉพาะ Super Admin หรือ Support Super-Admin เท่านั้นที่สามารถลบแอดมินได้');
    }
    if (targetUserId === 1 || targetUserId === actor.user_id) {
      throw new Error('ไม่สามารถลบบัญชีตัวเองหรือ Super Admin เจ้าของระบบได้');
    }

    await invokeAdminAuthEdge({
      action: 'owner_delete_staff_admin',
      target_user_id: targetUserId,
    });

    await this.getAllAdmins();
    this.notifyChange();
  }
}
