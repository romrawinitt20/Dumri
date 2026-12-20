import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import type { InvestorPeriodMode } from '../utils/investorDividendRules';

export interface AppUsageBreakdown {
  total: number;
  customer: number;
  rider: number;
  merchant: number;
}

export interface AppUsageSeriesPoint {
  bucket_key: string;
  label: string;
  customer_active: number;
  rider_active: number;
  merchant_active: number;
  total_active: number;
  customer_new: number;
  rider_new: number;
  merchant_new: number;
  total_new: number;
  total_opens: number;
}

export interface AppUsageReportData {
  period: {
    mode: InvestorPeriodMode;
    year: number;
    month: number;
    start_date: string;
    end_date: string;
  };
  summary: {
    total_registered: AppUsageBreakdown;
    period_active_users: AppUsageBreakdown;
    period_new_signups: AppUsageBreakdown;
    period_total_opens: AppUsageBreakdown;
    today_dau: AppUsageBreakdown;
    online_now: {
      riders_online: number;
      open_merchants: number;
    };
    pending_unverified?: {
      total: number;
      rider: number;
      merchant: number;
    };
  };
  series: AppUsageSeriesPoint[];
  generated_at: string;
}

const TEN_MINUTES_MS = 10 * 60 * 1000;
const lastPingByKey = new Map<string, number>();

function getBangkokDateKey(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value || '';
    const m = parts.find((p) => p.type === 'month')?.value || '';
    const d = parts.find((p) => p.type === 'day')?.value || '';
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function toBreakdown(raw: any): AppUsageBreakdown {
  return {
    total: Number(raw?.total || 0),
    customer: Number(raw?.customer || 0),
    rider: Number(raw?.rider || 0),
    merchant: Number(raw?.merchant || 0),
  };
}

export class AppUsageService {
  /**
   * Record real app-open telemetry for Customer / Rider / Merchant apps.
   * Throttled to max 1 ping per 10 minutes per (userId, Bangkok day).
   */
  static async recordAppUsagePing(userId: number | null | undefined, role?: string | null): Promise<void> {
    if (!userId || userId <= 0) return;
    if (role !== 'customer' && role !== 'rider' && role !== 'merchant') return;

    const todayKey = `${userId}:${role}:${getBangkokDateKey()}`;
    const lastTs = lastPingByKey.get(todayKey) || 0;
    const now = Date.now();
    if (lastTs > 0 && now - lastTs < TEN_MINUTES_MS) {
      return;
    }
    lastPingByKey.set(todayKey, now);

    try {
      const { error } = await supabase.rpc('fn_record_app_usage_ping', {
        p_app_type: role,
        p_platform: Platform.OS || 'unknown',
      });
      if (error) {
        lastPingByKey.delete(todayKey);
      }
    } catch {
      lastPingByKey.delete(todayKey);
    }
  }

  static async getAppUsageReport(params: {
    period: InvestorPeriodMode;
    year: number;
    month: number;
  }): Promise<AppUsageReportData> {
    const { data, error } = await supabase.rpc('fn_get_app_usage_report', {
      p_period: params.period,
      p_year: params.year,
      p_month: params.month,
    });

    if (error || !data) {
      throw new Error(error?.message || 'ไม่สามารถโหลดรายงานคนเข้าใช้งาน 3 แอปได้');
    }

    const d = data as Record<string, any>;
    const summary = d.summary || {};
    const period = d.period || {};
    return {
      period: {
        mode: period.mode === 'daily' || period.mode === 'yearly' ? period.mode : 'monthly',
        year: Number(period.year || params.year),
        month: Number(period.month || params.month),
        start_date: String(period.start_date || ''),
        end_date: String(period.end_date || ''),
      },
      summary: {
        total_registered: toBreakdown(summary.total_registered),
        period_active_users: toBreakdown(summary.period_active_users),
        period_new_signups: toBreakdown(summary.period_new_signups),
        period_total_opens: toBreakdown(summary.period_total_opens),
        today_dau: toBreakdown(summary.today_dau),
        online_now: {
          riders_online: Number(summary.online_now?.riders_online || 0),
          open_merchants: Number(summary.online_now?.open_merchants || 0),
        },
        pending_unverified: summary.pending_unverified
          ? {
              total: Number(summary.pending_unverified.total || 0),
              rider: Number(summary.pending_unverified.rider || 0),
              merchant: Number(summary.pending_unverified.merchant || 0),
            }
          : undefined,
      },
      series: Array.isArray(d.series)
        ? d.series.map((row: any) => ({
            bucket_key: String(row.bucket_key || ''),
            label: String(row.label || ''),
            customer_active: Number(row.customer_active || 0),
            rider_active: Number(row.rider_active || 0),
            merchant_active: Number(row.merchant_active || 0),
            total_active: Number(row.total_active || 0),
            customer_new: Number(row.customer_new || 0),
            rider_new: Number(row.rider_new || 0),
            merchant_new: Number(row.merchant_new || 0),
            total_new: Number(row.total_new || 0),
            total_opens: Number(row.total_opens || 0),
          }))
        : [],
      generated_at: String(d.generated_at || new Date().toISOString()),
    };
  }
}
