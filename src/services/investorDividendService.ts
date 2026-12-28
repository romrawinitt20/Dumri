import { supabase } from '../lib/supabase';
import { PlatformFinanceService } from './platformFinanceService';
import {
  DEFAULT_DIVIDEND_POLICY,
  DEFAULT_INVESTOR_DELEGATED_PERMISSIONS,
  normalizeInvestorDelegatedPermissions,
  validateDividendPolicyInput,
  type DividendPolicyConfig,
  type InvestorDelegatedPermissions,
  type InvestorPeriodMode,
  type InvestorRealtimeDashboardData,
  type InvestorShareholderRecord,
} from '../utils/investorDividendRules';
import { normalizeAdminAreaScope } from '../constants/thaiGeography';
import type { AdminAccessAuditEntry, AdminAreaScope } from '../types/database.types';

async function invokeOwnerAdminAuth<T = any>(payload: Record<string, unknown>): Promise<T> {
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
    let message = error.message || 'ไม่สามารถติดต่อระบบจัดการผู้ลงทุนได้';
    try {
      const ctxBody = await (error as any)?.context?.json?.();
      if (ctxBody?.error) message = ctxBody.error;
    } catch {}
    throw new Error(message);
  }
  if (!data?.ok) {
    throw new Error(data?.error || 'การดำเนินการไม่สำเร็จ');
  }
  return data as T;
}

export class InvestorDividendService {
  static async getRealtimeDashboard(params: {
    period: InvestorPeriodMode;
    year: number;
    month: number;
    targetUserId?: number | null;
  }): Promise<InvestorRealtimeDashboardData> {
    const { data, error } = await supabase.rpc('fn_get_investor_realtime_dashboard', {
      p_period: params.period,
      p_year: params.year,
      p_month: params.month,
      p_target_user_id: params.targetUserId ?? null,
    });

    if (error || !data) {
      throw new Error(error?.message || 'ไม่สามารถโหลดข้อมูลปันผลแบบเรียลไทม์ได้');
    }

    return data as InvestorRealtimeDashboardData;
  }

  static async getDividendPolicy(): Promise<DividendPolicyConfig> {
    const { data, error } = await supabase
      .from('dividend_policy_settings')
      .select(
        'vat_mode, vat_rate_percent, working_capital_percent, dividend_pool_percent, enable_legal_reserve, legal_reserve_percent, enable_withholding_tax, withholding_tax_percent, founder_share_percent, policy_note'
      )
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      throw new Error(error.message || 'ไม่สามารถโหลดเงื่อนไขปันผลได้');
    }
    if (!data) {
      return DEFAULT_DIVIDEND_POLICY;
    }

    return {
      vat_mode: data.vat_mode === 'exclusive' ? 'exclusive' : 'inclusive',
      vat_rate_percent: Number(data.vat_rate_percent ?? 7),
      working_capital_percent: Number(data.working_capital_percent ?? 50),
      dividend_pool_percent: Number(data.dividend_pool_percent ?? 50),
      enable_legal_reserve: Boolean(data.enable_legal_reserve),
      legal_reserve_percent: Number(data.legal_reserve_percent ?? 5),
      enable_withholding_tax: Boolean(data.enable_withholding_tax),
      withholding_tax_percent: Number(data.withholding_tax_percent ?? 10),
      founder_share_percent: Number(data.founder_share_percent ?? 60),
      policy_note: String(data.policy_note || DEFAULT_DIVIDEND_POLICY.policy_note),
    };
  }

  static async updateDividendPolicy(
    input: DividendPolicyConfig & { activeInvestorsSum?: number }
  ): Promise<DividendPolicyConfig> {
    const check = validateDividendPolicyInput(input);
    if (!check.valid || !check.normalized) {
      throw new Error(check.error || 'ค่าเงื่อนไขปันผลไม่ถูกต้อง');
    }

    const { data, error } = await supabase
      .from('dividend_policy_settings')
      .update(check.normalized)
      .eq('id', 1)
      .select(
        'vat_mode, vat_rate_percent, working_capital_percent, dividend_pool_percent, enable_legal_reserve, legal_reserve_percent, enable_withholding_tax, withholding_tax_percent, founder_share_percent, policy_note'
      )
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'ไม่สามารถบันทึกเงื่อนไขปันผลได้');
    }

    PlatformFinanceService.invalidateCache();
    return {
      vat_mode: data.vat_mode === 'exclusive' ? 'exclusive' : 'inclusive',
      vat_rate_percent: Number(data.vat_rate_percent),
      working_capital_percent: Number(data.working_capital_percent),
      dividend_pool_percent: Number(data.dividend_pool_percent),
      enable_legal_reserve: Boolean(data.enable_legal_reserve),
      legal_reserve_percent: Number(data.legal_reserve_percent),
      enable_withholding_tax: Boolean(data.enable_withholding_tax),
      withholding_tax_percent: Number(data.withholding_tax_percent),
      founder_share_percent: Number(data.founder_share_percent),
      policy_note: String(data.policy_note || DEFAULT_DIVIDEND_POLICY.policy_note),
    };
  }

  static async listInvestors(): Promise<InvestorShareholderRecord[]> {
    try {
      const { data: rpcRows, error: rpcErr } = await supabase.rpc('fn_owner_list_investors_with_permissions');
      if (!rpcErr && Array.isArray(rpcRows)) {
        return rpcRows.map((row: any) => ({
          user_id: Number(row.user_id),
          display_name: String(row.display_name || row.full_name || 'ผู้ลงทุน'),
          full_name: String(row.full_name || row.display_name || 'ผู้ลงทุน'),
          phone: String(row.phone || ''),
          email: String(row.email || ''),
          share_percent: Number(row.share_percent || 0),
          invested_capital_baht: Number(row.invested_capital_baht || 0),
          is_active: Boolean(row.is_active),
          account_status: String(row.account_status || (row.is_active ? 'active' : 'suspended')),
          note: row.note ? String(row.note) : null,
          permissions: normalizeInvestorDelegatedPermissions(row.permissions),
          area_scope: normalizeAdminAreaScope(row.area_scope) || {
            mode: 'all',
            province_code: null,
            province_name: null,
            province_codes: [],
            province_names: [],
            district_codes: [],
            district_names: [],
            zone_ids: [],
          },
          created_at: String(row.created_at || ''),
          updated_at: String(row.updated_at || ''),
        }));
      }
    } catch {}

    const { data, error } = await supabase
      .from('investor_shareholders')
      .select(
        'user_id, display_name, share_percent, invested_capital_baht, is_active, note, created_at, updated_at, users(id, full_name, phone, email, status)'
      )
      .order('share_percent', { ascending: false })
      .order('user_id', { ascending: true });

    if (error) {
      throw new Error(error.message || 'ไม่สามารถโหลดรายชื่อผู้ลงทุนได้');
    }

    return (data || []).map((row: any) => {
      const u = Array.isArray(row.users) ? row.users[0] : row.users;
      return {
        user_id: Number(row.user_id),
        display_name: String(row.display_name || u?.full_name || 'ผู้ลงทุน'),
        full_name: String(u?.full_name || row.display_name || 'ผู้ลงทุน'),
        phone: String(u?.phone || ''),
        email: String(u?.email || ''),
        share_percent: Number(row.share_percent || 0),
        invested_capital_baht: Number(row.invested_capital_baht || 0),
        is_active: Boolean(row.is_active),
        account_status: String(u?.status || (row.is_active ? 'active' : 'suspended')),
        note: row.note ? String(row.note) : null,
        permissions: { ...DEFAULT_INVESTOR_DELEGATED_PERMISSIONS },
        area_scope: {
          mode: 'all',
          province_code: null,
          province_name: null,
          province_codes: [],
          province_names: [],
          district_codes: [],
          district_names: [],
          zone_ids: [],
        },
        created_at: String(row.created_at || ''),
        updated_at: String(row.updated_at || ''),
      };
    });
  }

  static async updateInvestorPermissions(
    targetUserId: number,
    permissions: Partial<InvestorDelegatedPermissions>,
    areaScope?: AdminAreaScope | null
  ) {
    const sanitized = normalizeInvestorDelegatedPermissions(permissions);
    const { data, error } = await supabase.rpc('fn_owner_update_investor_permissions', {
      p_target_user_id: targetUserId,
      p_permissions: sanitized,
      p_area_scope: areaScope || { mode: 'all' },
    });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถบันทึกสิทธิ์ผู้ถือหุ้นได้');
    }
    return data;
  }

  static async listPermissionAuditLogs(targetUserIds?: number[]): Promise<AdminAccessAuditEntry[]> {
    try {
      const { data, error } = await supabase.rpc('fn_owner_admin_access_audit_v2', {
        p_limit: 40,
      });
      if (error || !Array.isArray(data)) return [];
      const idSet = targetUserIds && targetUserIds.length > 0 ? new Set(targetUserIds.map(Number)) : null;
      return data
        .filter((row: any) => !idSet || idSet.has(Number(row.target_user_id)))
        .map((row: any) => ({
          id: String(row.id || `${row.target_user_id}-${row.created_at}`),
          actor_id: Number(row.actor_id || 0),
          actor_name: String(row.actor_name || 'Super Admin'),
          target_user_id: Number(row.target_user_id || 0),
          target_name: String(row.target_name || ''),
          action: row.action || 'ADMIN_PERMISSIONS_UPDATED',
          old_permissions: row.old_permissions || undefined,
          new_permissions: row.new_permissions || undefined,
          old_summary: row.old_summary ? String(row.old_summary) : undefined,
          new_summary: row.new_summary ? String(row.new_summary) : undefined,
          created_at: String(row.created_at || ''),
        }));
    } catch {
      return [];
    }
  }

  static async createInvestor(input: {
    fullName: string;
    phone: string;
    email: string;
    password: string;
    sharePercent: number;
    investedCapitalBaht?: number;
    note?: string;
    permissions?: InvestorDelegatedPermissions;
    areaScope?: AdminAreaScope;
  }) {
    const cleanPerms = normalizeInvestorDelegatedPermissions(input.permissions);
    const res = await invokeOwnerAdminAuth({
      action: 'owner_create_investor',
      full_name: input.fullName.trim(),
      phone: input.phone.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password.trim(),
      share_percent: Number(input.sharePercent),
      invested_capital_baht: Number(input.investedCapitalBaht || 0),
      note: input.note?.trim() || null,
      permissions: cleanPerms,
      area_scope: input.areaScope || { mode: 'all' },
    });
    if (res?.user_id) {
      await this.updateInvestorPermissions(Number(res.user_id), cleanPerms, input.areaScope || null).catch(() => {});
    }
    return res;
  }

  static async updateInvestor(input: {
    targetUserId: number;
    fullName: string;
    phone: string;
    email: string;
    password?: string;
    sharePercent: number;
    investedCapitalBaht?: number;
    isActive: boolean;
    note?: string;
    permissions?: InvestorDelegatedPermissions;
    areaScope?: AdminAreaScope;
  }) {
    const cleanPerms = input.permissions
      ? normalizeInvestorDelegatedPermissions(input.permissions)
      : undefined;
    const res = await invokeOwnerAdminAuth({
      action: 'owner_update_investor',
      target_user_id: input.targetUserId,
      full_name: input.fullName.trim(),
      phone: input.phone.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password?.trim() || '',
      share_percent: Number(input.sharePercent),
      invested_capital_baht: Number(input.investedCapitalBaht || 0),
      is_active: input.isActive,
      note: input.note?.trim() || null,
      ...(cleanPerms ? { permissions: cleanPerms } : {}),
      ...(input.areaScope ? { area_scope: input.areaScope } : {}),
    });
    if (cleanPerms || input.areaScope) {
      await this.updateInvestorPermissions(
        input.targetUserId,
        cleanPerms || DEFAULT_INVESTOR_DELEGATED_PERMISSIONS,
        input.areaScope || null
      );
    }
    return res;
  }

  static async toggleInvestorActive(targetUserId: number) {
    return invokeOwnerAdminAuth({
      action: 'owner_toggle_investor',
      target_user_id: targetUserId,
    });
  }

  static async deleteInvestor(targetUserId: number) {
    return invokeOwnerAdminAuth({
      action: 'owner_delete_investor',
      target_user_id: targetUserId,
    });
  }
}
