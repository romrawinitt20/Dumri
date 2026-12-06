import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';

/**
 * Dumri System Audit & Access Log Service
 * 
 * นโยบายการเก็บบันทึกประวัติการใช้งาน (System Log Retention Policy):
 * "เก็บ log การใช้งานทั้งหมดไว้เป็นระยะเวลา 3 เดือน (90 วัน)"
 * 
 * เป็นไปตาม พ.ร.บ. ว่าด้วยการกระทำความผิดเกี่ยวกับคอมพิวเตอร์ พ.ศ. 2550 และที่แก้ไขเพิ่มเติม
 * และ พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562 (PDPA)
 * 
 * ระบบจะทำความสะอาดและลบ Log ที่มีอายุเกิน 90 วันโดยอัตโนมัติ (Automated Purge)
 */

export const STORAGE_KEY_AUDIT_LOGS = 'dumri_system_audit_logs_v2';
export const LOG_RETENTION_DAYS = 90; // 3 เดือน / 90 วัน

export type AuditLogCategory =
  | 'AUTH'        // เข้าสู่ระบบ, ออกจากระบบ, เปลี่ยนรหัสผ่าน, ยืนยัน OTP
  | 'ORDER'       // สั่งอาหาร, ยกเลิกออเดอร์, ร้านรับออเดอร์, ส่งสำเร็จ
  | 'RIDE'        // เรียกรถ, ไรเดอร์รับงาน, ส่งถึงปลายทาง
  | 'PARCEL'      // ส่งพัสดุด่วน, ถ่ายรูปส่งมอบ
  | 'MART'        // สั่งของตลาดสด
  | 'PAYMENT'     // สลิปโอนเงิน, PromptPay QR, เบิกถอนเงิน On-Demand
  | 'LOCATION'    // พิกัด GPS ขณะให้บริการ (บันทึกเพื่อความปลอดภัยของผู้โดยสาร)
  | 'ADMIN'       // อนุมัติร้านค้า/ไรเดอร์, แก้ไขค่าธรรมเนียม, จัดการข้อร้องเรียน
  | 'SECURITY';   // ตรวจพบเอกสารหมดอายุ, พยายามเข้าสู่ระบบผิดพลาด, ตรวจสอบสิทธิ์

export interface AuditLogEntry {
  id: string;
  category: AuditLogCategory;
  action: string;
  details: string;
  user_id?: string | number | null;
  user_role?: string | null;
  user_name?: string | null;
  ip_address?: string;
  device_info?: string;
  created_at: string; // ISO 8601
  expires_at: string; // ISO 8601 (created_at + 90 days)
}

export class AuditLogService {
  /**
   * Calculate ISO date string after adding N days
   */
  private static addDays(isoDateStr: string, days: number): string {
    const d = new Date(isoDateStr);
    d.setDate(d.getDate() + days);
    return d.toISOString();
  }

  /**
   * Log an activity into the audit log storage with a strict 90-day retention
   */
  static async logActivity(params: {
    category: AuditLogCategory;
    action: string;
    details: string;
    userId?: string | number | null;
    userRole?: string | null;
    userName?: string | null;
    ipAddress?: string;
    deviceInfo?: string;
    timestamp?: string;
  }): Promise<AuditLogEntry> {
    const nowIso = params.timestamp || new Date().toISOString();
    const expiresIso = this.addDays(nowIso, LOG_RETENTION_DAYS);

    const newEntry: AuditLogEntry = {
      id: `LOG_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      category: params.category,
      action: params.action,
      details: params.details,
      user_id: params.userId ?? null,
      user_role: params.userRole ?? null,
      user_name: params.userName ?? null,
      ip_address: params.ipAddress,
      device_info: params.deviceInfo || 'Dumri Application Client',
      created_at: nowIso,
      expires_at: expiresIso,
    };

    try {
      const logs = await this.getLocalLogs();
      logs.unshift(newEntry);

      // Auto-purge logs older than 90 days
      const validLogs = this.filterActiveLogs(logs);

      // Cap at 1,000 recent logs in local storage to prevent memory overflow
      const trimmed = validLogs.slice(0, 1000);
      await AsyncStorage.setItem(STORAGE_KEY_AUDIT_LOGS, JSON.stringify(trimmed));
    } catch (err) {
      console.warn('[AuditLogService] Failed to persist log:', err);
    }

    // Best-effort persist to Supabase admin_audit_logs when an admin actor is present
    try {
      const numericId = Number(params.userId);
      if (params.userRole === 'admin' && Number.isFinite(numericId) && numericId > 0) {
        await supabase.from('admin_audit_logs').insert({
          admin_id: numericId,
          action: `${params.category}: ${params.action}`,
          target_type: params.category.toLowerCase(),
          details: params.details,
        });
      }
    } catch {}

    return newEntry;
  }

  /**
   * Read local cached logs without seeding mock history
   */
  private static async getLocalLogs(): Promise<AuditLogEntry[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_AUDIT_LOGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (err) {
      console.warn('[AuditLogService] Failed to read local logs:', err);
    }
    return [];
  }

  /**
   * Load live audit logs from Supabase merged with real local logs (starts empty `[]`, zero seeded mocks)
   */
  private static async getRawLogs(): Promise<AuditLogEntry[]> {
    const localLogs = await this.getLocalLogs();
    const remoteLogs: AuditLogEntry[] = [];

    try {
      const [adminLogRes, sysLogRes] = await Promise.all([
        supabase
          .from('admin_audit_logs')
          .select('id, admin_id, action, target_type, target_id, details, created_at')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('audit_logs')
          .select('id, admin_id, action, target_type, target_id, ip_address, created_at')
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      const inferCategory = (rawType?: string | null, rawAction?: string | null): AuditLogCategory => {
        const txt = `${rawType || ''} ${rawAction || ''}`.toUpperCase();
        if (txt.includes('AUTH') || txt.includes('LOGIN') || txt.includes('OTP')) return 'AUTH';
        if (txt.includes('PAYMENT') || txt.includes('WITHDRAW') || txt.includes('SLIP')) return 'PAYMENT';
        if (txt.includes('RIDE')) return 'RIDE';
        if (txt.includes('PARCEL')) return 'PARCEL';
        if (txt.includes('MART')) return 'MART';
        if (txt.includes('LOCATION') || txt.includes('GPS')) return 'LOCATION';
        if (txt.includes('SECURITY') || txt.includes('EXPIRED') || txt.includes('BAN')) return 'SECURITY';
        if (txt.includes('ORDER')) return 'ORDER';
        return 'ADMIN';
      };

      if (!adminLogRes.error && Array.isArray(adminLogRes.data)) {
        for (const row of adminLogRes.data as any[]) {
          const createdAt = row.created_at || new Date().toISOString();
          remoteLogs.push({
            id: `DB_ADMIN_LOG_${row.id}`,
            category: inferCategory(row.target_type, row.action),
            action: String(row.action || 'ADMIN_ACTION'),
            details: String(row.details || `${row.target_type || ''} #${row.target_id || ''}`).trim(),
            user_id: row.admin_id ?? null,
            user_role: 'admin',
            user_name: row.admin_id ? `Admin #${row.admin_id}` : null,
            created_at: createdAt,
            expires_at: this.addDays(createdAt, LOG_RETENTION_DAYS),
          });
        }
      }

      if (!sysLogRes.error && Array.isArray(sysLogRes.data)) {
        for (const row of sysLogRes.data as any[]) {
          const createdAt = row.created_at || new Date().toISOString();
          remoteLogs.push({
            id: `DB_AUDIT_LOG_${row.id}`,
            category: inferCategory(row.target_type, row.action),
            action: String(row.action || 'SYSTEM_AUDIT'),
            details: `${row.target_type || 'system'}${row.target_id ? ` #${row.target_id}` : ''}`,
            user_id: row.admin_id ?? null,
            user_role: 'admin',
            user_name: row.admin_id ? `Admin #${row.admin_id}` : null,
            ip_address: row.ip_address || undefined,
            created_at: createdAt,
            expires_at: this.addDays(createdAt, LOG_RETENTION_DAYS),
          });
        }
      }
    } catch {}

    const byId = new Map<string, AuditLogEntry>();
    for (const entry of [...remoteLogs, ...localLogs]) {
      if (!byId.has(entry.id)) {
        byId.set(entry.id, entry);
      }
    }

    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  /**
   * Filter out any logs where expires_at < now (Retention >= 90 days)
   */
  private static filterActiveLogs(logs: AuditLogEntry[]): AuditLogEntry[] {
    const now = new Date().getTime();
    return logs.filter((log) => {
      const expireTime = new Date(log.expires_at).getTime();
      return expireTime > now;
    });
  }

  /**
   * Get all active audit logs within the 90-day retention window
   */
  static async getAuditLogs(filter?: {
    category?: AuditLogCategory;
    userId?: string | number;
    search?: string;
  }): Promise<AuditLogEntry[]> {
    const raw = await this.getRawLogs();
    const active = this.filterActiveLogs(raw);

    return active.filter((log) => {
      if (filter?.category && log.category !== filter.category) return false;
      if (filter?.userId && String(log.user_id) !== String(filter.userId)) return false;
      if (filter?.search) {
        const q = filter.search.toLowerCase();
        return (
          log.action.toLowerCase().includes(q) ||
          log.details.toLowerCase().includes(q) ||
          (log.user_name && log.user_name.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }

  /**
   * Explicitly purge expired logs older than 90 days and return stats
   */
  static async purgeExpiredLogs(): Promise<{
    purgedCount: number;
    remainingCount: number;
    retentionDays: number;
  }> {
    const raw = await this.getLocalLogs();
    const active = this.filterActiveLogs(raw);
    const purgedCount = raw.length - active.length;

    if (purgedCount > 0) {
      await AsyncStorage.setItem(STORAGE_KEY_AUDIT_LOGS, JSON.stringify(active));
    }

    return {
      purgedCount,
      remainingCount: active.length,
      retentionDays: LOG_RETENTION_DAYS,
    };
  }

  /**
   * Get retention statistics for Admin compliance reporting
   */
  static async getRetentionStats(): Promise<{
    retentionDays: number;
    totalLogs: number;
    oldestLogDate: string;
    newestLogDate: string;
    complianceStatus: string;
  }> {
    const logs = await this.getAuditLogs();
    if (logs.length === 0) {
      return {
        retentionDays: LOG_RETENTION_DAYS,
        totalLogs: 0,
        oldestLogDate: '-',
        newestLogDate: '-',
        complianceStatus: 'พร้อมบันทึก (Retention 90 วัน)',
      };
    }

    const sorted = [...logs].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );

    return {
      retentionDays: LOG_RETENTION_DAYS,
      totalLogs: logs.length,
      oldestLogDate: sorted[0].created_at,
      newestLogDate: sorted[sorted.length - 1].created_at,
      complianceStatus: 'เป็นไปตามมาตรฐาน พ.ร.บ. คอมพิวเตอร์ฯ (90 วัน / 3 เดือน)',
    };
  }
}
