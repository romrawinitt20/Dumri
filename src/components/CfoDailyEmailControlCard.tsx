import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { supabase } from '../lib/supabase';
import { formatThaiDateLabel, formatThb, getYesterdayBangkokDate } from '../utils/dailyEarningsEmail';

const FALLBACK_SUPABASE_URL = 'https://yenzejmpdxbocgqpvogu.supabase.co';
const FALLBACK_ANON_KEY = 'sb_publishable_SgkI9eW5A5VxcR4BrG9Wwg_oCaccrNi';

function getCfoEmailEdgeUrl(): string {
  const base = (process.env.EXPO_PUBLIC_SUPABASE_URL || FALLBACK_SUPABASE_URL).replace(/\/$/, '');
  return `${base}/functions/v1/dumri-cfo-daily-email`;
}

async function invokeCfoEmailGateway<T = any>(payload: Record<string, any>): Promise<{ ok: boolean; data: T | null; error: string | null }> {
  try {
    const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || FALLBACK_ANON_KEY;
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    const authHeader = accessToken ? `Bearer ${accessToken}` : `Bearer ${anonKey}`;

    const resp = await fetch(getCfoEmailEdgeUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: authHeader,
      },
      body: JSON.stringify(payload),
    });

    const parsed = await resp.json().catch(() => null);
    if (!resp.ok) {
      return { ok: false, data: parsed, error: parsed?.error || `HTTP ${resp.status}` };
    }
    return { ok: true, data: parsed, error: null };
  } catch (err: any) {
    return { ok: false, data: null, error: err?.message || 'เชื่อมต่อฟังก์ชัน CFO Email ไม่สำเร็จ' };
  }
}

interface StatementRow {
  id: string;
  recipient_type: 'merchant' | 'rider' | 'ceo';
  recipient_id: number;
  recipient_name: string;
  recipient_email: string | null;
  report_date: string;
  orders_completed: number;
  net_payout: number;
  reconciliation_status: 'verified' | 'anomaly_held';
  anomaly_reason?: string | null;
  email_status: string;
  email_provider: string;
  error_message?: string | null;
  sent_at?: string | null;
}

export const CfoDailyEmailControlCard: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'dispatch' | 'ceo' | string | null>(null);
  const [reportDate, setReportDate] = useState(getYesterdayBangkokDate());
  const [ceoOverrideEmail, setCeoOverrideEmail] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [providerInfo, setProviderInfo] = useState<{
    activeProvider: string;
    resendConfigured: boolean;
    brevoConfigured: boolean;
    emailFrom: string;
  } | null>(null);
  const [summary, setSummary] = useState({
    totalStatements: 0,
    sentCount: 0,
    inAppFallbackCount: 0,
    heldAnomalyCount: 0,
    failedCount: 0,
  });
  const [statements, setStatements] = useState<StatementRow[]>([]);

  const showNotice = (title: string, msg: string) => {
    setStatusMessage(`${title}: ${msg}`);
    if (Platform.OS === 'web') {
      // Keep non-blocking banner on web
    } else {
      Alert.alert(title, msg);
    }
  };

  const loadLogs = async () => {
    setLoading(true);
    const res = await invokeCfoEmailGateway({ action: 'get_daily_earnings_dispatch_logs', limit: 25 });
    if (res.ok && res.data) {
      setProviderInfo(res.data.provider || null);
      if (res.data.summary) setSummary(res.data.summary);
      setStatements(Array.isArray(res.data.statements) ? res.data.statements : []);
      if (res.data.defaultReportDate) setReportDate(res.data.defaultReportDate);
    } else if (res.error) {
      setStatusMessage(`โหลดประวัติไม่สำเร็จ: ${res.error}`);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadLogs();
  }, []);

  const handleRunCfoDispatch = async () => {
    setBusyAction('dispatch');
    setStatusMessage(null);
    const res = await invokeCfoEmailGateway({
      action: 'run_daily_earnings_dispatch',
      reportDate,
      trigger: 'manual_ceo_hq',
    });
    if (res.ok && res.data) {
      showNotice('CFO พิมพ์ใจดำเนินการแล้ว', res.data.message || 'ตัดยอดและส่งรายงานประจำวันเรียบร้อยแล้ว');
      await loadLogs();
    } else {
      showNotice('ไม่สามารถสั่งส่งได้', res.error || 'กรุณาตรวจสอบสิทธิ์ Super Admin');
    }
    setBusyAction(null);
  };

  const handleRunCeoBrief = async () => {
    setBusyAction('ceo');
    setStatusMessage(null);
    const res = await invokeCfoEmailGateway({
      action: 'run_ceo_morning_brief',
      reportDate,
      overrideEmail: ceoOverrideEmail.trim() || undefined,
      trigger: 'manual_ceo_hq',
    });
    if (res.ok && res.data) {
      const st = res.data.emailStatus === 'sent'
        ? `ส่งอีเมลไปที่ ${res.data.recipientEmail} สำเร็จ`
        : res.data.errorMessage || `บันทึกใบสรุปและแจ้งเตือนในแอปแล้ว (${res.data.emailStatus})`;
      showNotice('สรุป 3 ตัวเลขเช้า CEO', st);
      await loadLogs();
    } else {
      showNotice('ส่งสรุป CEO ไม่สำเร็จ', res.error || 'เกิดข้อผิดพลาด');
    }
    setBusyAction(null);
  };

  const handleResend = async (st: StatementRow) => {
    setBusyAction(st.id);
    const res = await invokeCfoEmailGateway({
      action: 'resend_daily_statement',
      statementId: st.id,
      overrideEmail: st.recipient_type === 'ceo' && ceoOverrideEmail.trim() ? ceoOverrideEmail.trim() : undefined,
    });
    if (res.ok) {
      showNotice('ส่งอีเมลซ้ำสำเร็จ', `ส่งถึง ${st.recipient_name} เรียบร้อยแล้ว`);
      await loadLogs();
    } else {
      showNotice('ส่งซ้ำไม่สำเร็จ', res.data?.error || res.error || 'กรุณาตรวจสอบคีย์ Resend/Brevo และอีเมลผู้รับ');
    }
    setBusyAction(null);
  };

  const providerLabel = providerInfo?.resendConfigured
    ? 'Resend API พร้อมส่งจริง'
    : providerInfo?.brevoConfigured
      ? 'Brevo API พร้อมส่งจริง'
      : 'โหมดแจ้งเตือนในแอป (รอวางคีย์ RESEND_API_KEY / BREVO_API_KEY)';

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>📧 ศูนย์ส่งอีเมลสรุปรายได้รายวันอัตโนมัติ (CFO พิมพ์ใจ)</Text>
          <Text style={styles.subtitle}>
            ตัดยอดจาก SQL จริง 100% (00:00–23:59 น.) • ส่งอัตโนมัติ 06:00 น. (ร้านค้า/ไรเดอร์) และ 07:00 น. (CEO 3 ตัวเลข) • Vault pg_cron ออนไลน์
          </Text>
        </View>
        <TouchableOpacity style={styles.refreshBtn} onPress={loadLogs} disabled={loading}>
          <Text style={styles.refreshBtnText}>{loading ? '...' : '🔄 รีเฟรช'}</Text>
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.providerBadge,
          providerInfo?.resendConfigured || providerInfo?.brevoConfigured
            ? styles.providerBadgeActive
            : styles.providerBadgeFallback,
        ]}
      >
        <Text style={styles.providerBadgeText}>สถานะตัวส่งอีเมล: {providerLabel}</Text>
      </View>

      <View style={styles.kpiRow}>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLabel}>ส่งอีเมลสำเร็จ</Text>
          <Text style={[styles.kpiVal, { color: '#047857' }]}>{summary.sentCount}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLabel}>แจ้งเตือนในแอป</Text>
          <Text style={[styles.kpiVal, { color: '#0369A1' }]}>{summary.inAppFallbackCount}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLabel}>ระงับตรวจผิดปกติ</Text>
          <Text style={[styles.kpiVal, { color: '#B45309' }]}>{summary.heldAnomalyCount}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLabel}>ส่งล้มเหลว</Text>
          <Text style={[styles.kpiVal, { color: '#B91C1C' }]}>{summary.failedCount}</Text>
        </View>
      </View>

      <View style={styles.controlsRow}>
        <View style={{ flex: 1, minWidth: 140 }}>
          <Text style={styles.inputLabel}>วันที่ตัดยอด (YYYY-MM-DD)</Text>
          <TextInput
            style={styles.input}
            value={reportDate}
            onChangeText={setReportDate}
            placeholder="2026-11-26"
            placeholderTextColor="#94A3B8"
          />
        </View>
        <View style={{ flex: 1.4, minWidth: 180 }}>
          <Text style={styles.inputLabel}>อีเมลรับสรุป CEO (ไม่บังคับ / แทนค่าเริ่มต้น)</Text>
          <TextInput
            style={styles.input}
            value={ceoOverrideEmail}
            onChangeText={setCeoOverrideEmail}
            placeholder="founder@gmail.com"
            placeholderTextColor="#94A3B8"
            keyboardType="email-address"
            autoCapitalize="none"
          />
        </View>
      </View>

      <View style={styles.btnRow}>
        <TouchableOpacity
          style={[styles.primaryBtn, busyAction !== null && { opacity: 0.6 }]}
          onPress={handleRunCfoDispatch}
          disabled={busyAction !== null}
        >
          {busyAction === 'dispatch' ? (
            <ActivityIndicator size="small" color="#0F172A" />
          ) : (
            <Text style={styles.primaryBtnText}>📊 สั่ง CFO ตัดยอด & ส่งรายวันทันที</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.secondaryBtn, busyAction !== null && { opacity: 0.6 }]}
          onPress={handleRunCeoBrief}
          disabled={busyAction !== null}
        >
          {busyAction === 'ceo' ? (
            <ActivityIndicator size="small" color="#0F172A" />
          ) : (
            <Text style={styles.secondaryBtnText}>☀️ ส่งสรุป 3 ตัวเลข CEO</Text>
          )}
        </TouchableOpacity>
      </View>

      {statusMessage && (
        <View style={styles.statusBanner}>
          <Text style={styles.statusBannerText}>{statusMessage}</Text>
        </View>
      )}

      <View style={styles.listSection}>
        <Text style={styles.listHeading}>ประวัติใบสรุปรายวันจริงในระบบ ({statements.length} รายการล่าสุด)</Text>
        {loading ? (
          <ActivityIndicator size="small" color="#0F172A" style={{ marginVertical: 14 }} />
        ) : statements.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              ยังไม่มีรายการใบสรุปรายได้ในระบบจริง (0 รายการ) — CFO พิมพ์ใจจะสร้างและส่งให้อัตโนมัติเมื่อมีออเดอร์จบงานจริง หรือเมื่อกดทดสอบสรุป CEO ด้านบน
            </Text>
          </View>
        ) : (
          statements.slice(0, 10).map((st) => {
            const typeBadge =
              st.recipient_type === 'merchant'
                ? '🏪 ร้านค้า'
                : st.recipient_type === 'rider'
                  ? '🛵 ไรเดอร์'
                  : '👑 CEO';
            const statusText =
              st.email_status === 'sent'
                ? '✅ ส่งอีเมลแล้ว'
                : st.email_status === 'held_anomaly'
                  ? '⛔ ระงับตรวจยอด'
                  : st.email_status === 'skipped_no_provider'
                    ? '📱 เข้าแอป (รอคีย์เมล)'
                    : st.email_status === 'skipped_no_email'
                      ? '📱 เข้าแอป (ไม่มีอีเมล)'
                      : st.email_status === 'skipped_opted_out'
                        ? '🔕 ปิดรับอีเมล'
                        : '⚠️ ส่งไม่สำเร็จ';

            return (
              <View key={st.id} style={styles.statementRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.statementTitle}>
                    {typeBadge} • {st.recipient_name} ({formatThaiDateLabel(st.report_date)})
                  </Text>
                  <Text style={styles.statementMeta}>
                    {statusText} • ยอดสุทธิ ฿{formatThb(st.net_payout)} • {st.orders_completed} งาน
                    {st.recipient_email ? ` • ${st.recipient_email}` : ''}
                  </Text>
                  {st.anomaly_reason ? (
                    <Text style={styles.anomalyText}>เหตุผลระงับ: {st.anomaly_reason}</Text>
                  ) : null}
                </View>

                {st.reconciliation_status !== 'anomaly_held' && (
                  <TouchableOpacity
                    style={styles.resendBtn}
                    onPress={() => handleResend(st)}
                    disabled={busyAction !== null}
                  >
                    <Text style={styles.resendBtnText}>{busyAction === st.id ? '...' : 'ส่งซ้ำ'}</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#475569',
    marginTop: 3,
    lineHeight: 17,
  },
  refreshBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  refreshBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  providerBadge: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  providerBadgeActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#6EE7B7',
  },
  providerBadgeFallback: {
    backgroundColor: '#FEFCE8',
    borderColor: '#FDE047',
  },
  providerBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  kpiRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  kpiBox: {
    flex: 1,
    minWidth: 100,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
  },
  kpiLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '700',
  },
  kpiVal: {
    fontSize: 20,
    fontWeight: '900',
    marginTop: 2,
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  inputLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 4,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },
  btnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  primaryBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#0F172A',
  },
  secondaryBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  statusBanner: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
  },
  statusBannerText: {
    fontSize: 12.5,
    color: '#1E3A8A',
    fontWeight: '700',
  },
  listSection: {
    gap: 8,
    marginTop: 4,
  },
  listHeading: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  emptyBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
  },
  emptyText: {
    fontSize: 12,
    color: '#64748B',
    lineHeight: 18,
  },
  statementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statementTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  statementMeta: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 2,
  },
  anomalyText: {
    fontSize: 11.5,
    color: '#B91C1C',
    fontWeight: '700',
    marginTop: 3,
  },
  resendBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  resendBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
});
