import { supabase } from '../lib/supabase';

export interface CloudWatchdogLatestRun {
  id: number;
  ran_at: string;
  status: 'healthy' | 'healed' | 'warning' | 'critical';
  auto_healed_count: number;
  threats_blocked_count: number;
  alerts_sent_count: number;
  db_size_mb: number;
  storage_size_mb: number;
  summary?: Record<string, any>;
}

export interface CloudWatchdog24hSummary {
  runs: number;
  total_auto_heals: number;
  total_threats_blocked: number;
  total_alerts_sent: number;
  critical_runs: number;
  warning_runs: number;
}

export interface CloudWatchdogQueues {
  open_sos: number;
  pending_slips: number;
  pending_topups: number;
  pending_refunds: number;
  pending_withdrawals: number;
  failed_crons_24h: number;
}

export interface CloudWatchdogSecurityBlock {
  id: number;
  user_id: number | null;
  user_name?: string | null;
  user_phone?: string | null;
  user_role?: string | null;
  user_status?: string | null;
  signal_type: string;
  context: string;
  meta?: Record<string, any>;
  created_at: string;
}

export interface CloudWatchdogSuspendedAccount {
  user_id: number;
  full_name: string;
  phone?: string | null;
  role: string;
  updated_at: string;
  suspend_audit?: {
    action?: string;
    reason?: string;
    blocks_10m?: number;
    blocks_15m?: number;
    slip_calls_15m?: number;
    created_at?: string;
  } | null;
}

export interface CloudWatchdogStatus {
  watchdog_cron_active: boolean;
  latest_run: CloudWatchdogLatestRun | null;
  last_24h_summary: CloudWatchdog24hSummary;
  recent_security_blocks: CloudWatchdogSecurityBlock[];
  suspended_accounts: CloudWatchdogSuspendedAccount[];
  live_queues: CloudWatchdogQueues;
  db_size_mb: number;
  storage_size_mb: number;
  throttled?: boolean;
  triggered_now?: boolean;
}

function safeNum(val: any, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function normalizeStatusPayload(raw: any): CloudWatchdogStatus {
  const src = raw && typeof raw === 'object' ? raw : {};
  const lr = src.latest_run && typeof src.latest_run === 'object' ? src.latest_run : null;
  const s24 = src.last_24h_summary && typeof src.last_24h_summary === 'object' ? src.last_24h_summary : {};
  const q = src.live_queues && typeof src.live_queues === 'object' ? src.live_queues : {};
  const lrStatus = String(lr?.status || 'healthy');
  const normalizedRunStatus: CloudWatchdogLatestRun['status'] =
    lrStatus === 'critical' || lrStatus === 'warning' || lrStatus === 'healed'
      ? lrStatus
      : 'healthy';

  return {
    watchdog_cron_active: Boolean(src.watchdog_cron_active),
    latest_run: lr
      ? {
          id: safeNum(lr.id),
          ran_at: String(lr.ran_at || ''),
          status: normalizedRunStatus,
          auto_healed_count: safeNum(lr.auto_healed_count),
          threats_blocked_count: safeNum(lr.threats_blocked_count),
          alerts_sent_count: safeNum(lr.alerts_sent_count),
          db_size_mb: safeNum(lr.db_size_mb),
          storage_size_mb: safeNum(lr.storage_size_mb),
          summary: lr.summary && typeof lr.summary === 'object' ? lr.summary : {},
        }
      : null,
    last_24h_summary: {
      runs: safeNum(s24.runs),
      total_auto_heals: safeNum(s24.total_auto_heals),
      total_threats_blocked: safeNum(s24.total_threats_blocked),
      total_alerts_sent: safeNum(s24.total_alerts_sent),
      critical_runs: safeNum(s24.critical_runs),
      warning_runs: safeNum(s24.warning_runs),
    },
    recent_security_blocks: Array.isArray(src.recent_security_blocks)
      ? src.recent_security_blocks.map((b: any) => ({
          id: safeNum(b?.id),
          user_id: b?.user_id != null ? safeNum(b.user_id) : null,
          user_name: b?.user_name || null,
          user_phone: b?.user_phone || null,
          user_role: b?.user_role || null,
          user_status: b?.user_status || null,
          signal_type: String(b?.signal_type || 'rate_limit_429'),
          context: String(b?.context || '-'),
          meta: b?.meta && typeof b.meta === 'object' ? b.meta : {},
          created_at: String(b?.created_at || ''),
        }))
      : [],
    suspended_accounts: Array.isArray(src.suspended_accounts)
      ? src.suspended_accounts.map((u: any) => ({
          user_id: safeNum(u?.user_id),
          full_name: String(u?.full_name || `ผู้ใช้ #${u?.user_id ?? ''}`),
          phone: u?.phone || null,
          role: String(u?.role || 'customer'),
          updated_at: String(u?.updated_at || ''),
          suspend_audit: u?.suspend_audit && typeof u.suspend_audit === 'object' ? u.suspend_audit : null,
        }))
      : [],
    live_queues: {
      open_sos: safeNum(q.open_sos),
      pending_slips: safeNum(q.pending_slips),
      pending_topups: safeNum(q.pending_topups),
      pending_refunds: safeNum(q.pending_refunds),
      pending_withdrawals: safeNum(q.pending_withdrawals),
      failed_crons_24h: safeNum(q.failed_crons_24h),
    },
    db_size_mb: safeNum(src.db_size_mb),
    storage_size_mb: safeNum(src.storage_size_mb),
    throttled: typeof src.throttled === 'boolean' ? src.throttled : undefined,
    triggered_now: typeof src.triggered_now === 'boolean' ? src.triggered_now : undefined,
  };
}

export const CloudWatchdogService = {
  async getStatus(): Promise<CloudWatchdogStatus> {
    const { data, error } = await supabase.rpc('fn_admin_get_cloud_watchdog_status');
    if (error) {
      throw new Error(error.message || 'ไม่สามารถดึงสถานะยามเฝ้าระบบ 24 ชม. ได้');
    }
    return normalizeStatusPayload(data);
  },

  async triggerNow(): Promise<CloudWatchdogStatus> {
    const { data, error } = await supabase.rpc('fn_admin_trigger_cloud_watchdog_now');
    if (error) {
      throw new Error(error.message || 'ไม่สามารถสั่งตรวจระบบสดได้');
    }
    return normalizeStatusPayload(data);
  },

  async resolveSuspendedUser(
    targetUserId: number,
    decision: 'restore_active' | 'ban_permanent',
    note?: string
  ): Promise<{ ok: boolean; user_id: number; decision: string; new_status: string }> {
    const { data, error } = await supabase.rpc('fn_admin_resolve_watchdog_suspended_user', {
      p_target_user_id: targetUserId,
      p_decision: decision,
      p_note: String(note || '').trim(),
    });
    if (error) {
      throw new Error(error.message || 'ไม่สามารถอัปเดตสถานะบัญชีได้');
    }
    return {
      ok: Boolean((data as any)?.ok),
      user_id: safeNum((data as any)?.user_id, targetUserId),
      decision: String((data as any)?.decision || decision),
      new_status: String((data as any)?.new_status || ''),
    };
  },
};
