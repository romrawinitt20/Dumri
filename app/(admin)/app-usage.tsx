import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { InvestorPeriodBar } from '../../src/components/InvestorPeriodBar';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { AdminManagementService } from '../../src/services/adminManagementService';
import {
  AppUsageService,
  type AppUsageReportData,
} from '../../src/services/appUsageService';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import type { InvestorPeriodMode } from '../../src/utils/investorDividendRules';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';

const APP_CARDS = [
  { key: 'customer' as const, emoji: '🛍️', label: 'แอปลูกค้า (Dumri)', color: '#FACC15', bg: '#FEF9C3', text: '#854D0E' },
  { key: 'rider' as const, emoji: '🛵', label: 'แอปไรเดอร์ (Dumri Rider)', color: '#10B981', bg: '#DCFCE7', text: '#065F46' },
  { key: 'merchant' as const, emoji: '🏪', label: 'แอปร้านค้า (Dumri Merchant)', color: '#3B82F6', bg: '#DBEAFE', text: '#1E40AF' },
];

export default function AppUsageReportScreen() {
  const router = useRouter();
  const { adminAccess, adminAccessLoading, signOut } = useAuth();
  const bottomPad = useSafeSheetPadding(20);

  const canViewUsage = AdminManagementService.hasCapability(adminAccess, 'view_app_usage');

  const now = new Date();
  const [period, setPeriod] = useState<InvestorPeriodMode>('monthly');
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [data, setData] = useState<AppUsageReportData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!adminAccessLoading && !canViewUsage) {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  }, [adminAccess, adminAccessLoading, canViewUsage, router]);

  const loadReport = useCallback(
    async (silent = false) => {
      if (!canViewUsage) {
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const res = await AppUsageService.getAppUsageReport({ period, year, month });
        setData(res);
      } catch (err: any) {
        setErrorMsg(err?.message || 'ไม่สามารถโหลดรายงานคนเข้าใช้งาน 3 แอปได้');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [canViewUsage, period, year, month]
  );

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  if (adminAccessLoading || !canViewUsage) {
    return null;
  }

  const summary = data?.summary;
  const activeTotal = summary?.period_active_users.total || 0;
  const series = data?.series || [];

  const isOwnHomeRoute = getDefaultAdminRoute(adminAccess) === '/(admin)/app-usage';

  const goBackSafely = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {/* Header */}
      <View style={styles.header}>
        {isOwnHomeRoute ? (
          <TouchableOpacity
            style={[styles.backBtn, { backgroundColor: '#FEF2F2', width: 'auto', paddingHorizontal: 10 }]}
            onPress={async () => {
              await signOut();
              router.replace('/admin/login');
            }}
            activeOpacity={0.8}
          >
            <Text style={{ color: '#DC2626', fontSize: 11.5, fontWeight: '800' }}>ออก</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.backBtn} onPress={goBackSafely} activeOpacity={0.8}>
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
        )}
        <View style={{ flex: 1 }}>
          <DumriHeaderLogo
            pageTitle="รายงานคนเข้าใช้งาน 3 แอป"
            pageSubtitle="ข้อมูลจริงจากระบบ • ลูกค้า / ไรเดอร์ / ร้านค้า"
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <TouchableOpacity
            style={{
              backgroundColor: '#E0F2FE',
              borderWidth: 1,
              borderColor: '#7DD3FC',
              paddingHorizontal: 9,
              paddingVertical: 7,
              borderRadius: 10,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
            }}
            onPress={() => router.push('/(admin)/policy-guide' as any)}
            accessibilityLabel="คู่มือกฎ & เกณฑ์การเคลม"
            activeOpacity={0.82}
          >
            <TabIcon name="book" size={14} color="#0369A1" />
            <Text style={{ color: '#0369A1', fontSize: 12, ...makeFontStyle('800') }}>กฎเคลม</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => {
              setRefreshing(true);
              loadReport(true);
            }}
            activeOpacity={0.8}
          >
            <WhiteRefreshIcon size={16} color="#0F172A" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: bottomPad }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadReport(true);
            }}
            tintColor="#FACC15"
          />
        }
      >
        <InvestorPeriodBar
          period={period}
          year={year}
          month={month}
          onChangePeriod={setPeriod}
          onChangeYear={setYear}
          onChangeMonth={setMonth}
        />

        {/* Real-time online pulse */}
        <View style={styles.liveRow}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>
            ออนไลน์ตอนนี้: ไรเดอร์ {summary?.online_now.riders_online ?? 0} คน • ร้านเปิดรับออเดอร์{' '}
            {summary?.online_now.open_merchants ?? 0} ร้าน
          </Text>
        </View>

        {loading && !data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#FACC15" />
            <Text style={styles.muted}>กำลังดึงสถิติคนเข้าใช้งานจริงจาก Supabase...</Text>
          </View>
        ) : errorMsg ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>โหลดรายงานไม่สำเร็จ</Text>
            <Text style={styles.errorSub}>{errorMsg}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={() => loadReport()}>
              <Text style={styles.retryText}>ลองใหม่อีกครั้ง</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Top 4 KPI Summary Cards */}
            <View style={styles.kpiGrid}>
              <View style={[styles.kpiCard, { borderTopWidth: 3, borderTopColor: '#F5B800', borderColor: '#E5E2D9' }]}>
                <Text style={[styles.kpiLabel, { color: '#52524C' }]}>ผู้ใช้งานจริงรวม</Text>
                <Text style={[styles.kpiValue, { color: '#0A0A0A' }]}>
                  {activeTotal.toLocaleString()}
                </Text>
                <Text style={[styles.kpiSub, { color: '#52524C' }]}>
                  รวมสะสม {summary?.total_registered.total.toLocaleString() ?? 0} บัญชี
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>ใช้งานวันนี้ (DAU)</Text>
                <Text style={styles.kpiValue}>
                  {summary?.today_dau.total.toLocaleString() ?? 0}
                </Text>
                <Text style={styles.kpiSub}>
                  ล. {summary?.today_dau.customer ?? 0} • ร. {summary?.today_dau.rider ?? 0} • ร้าน {summary?.today_dau.merchant ?? 0}
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>สมัครใหม่</Text>
                <Text style={[styles.kpiValue, { color: '#047857' }]}>
                  +{summary?.period_new_signups.total.toLocaleString() ?? 0}
                </Text>
                <Text style={styles.kpiSub}>บัญชีใหม่ทั้งหมด 3 แอป</Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>ยอดเปิดใช้งาน (ครั้ง)</Text>
                <Text style={[styles.kpiValue, { color: '#1D4ED8' }]}>
                  {summary?.period_total_opens.total.toLocaleString() ?? 0}
                </Text>
                <Text style={styles.kpiSub}>นับตามการเปิดจริง (ไม่ซ้ำทุก 10 นาที)</Text>
              </View>
            </View>

            {/* 3-App Breakdown Cards */}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>แยกตาม 3 แอปหลัก</Text>
              <Text style={styles.sectionSub}>
                ช่วงข้อมูล: {data?.period.start_date} ถึง {data?.period.end_date}
              </Text>
              <View style={{ gap: 10, marginTop: 10 }}>
                {APP_CARDS.map((app) => {
                  const act = summary?.period_active_users[app.key] || 0;
                  const reg = summary?.total_registered[app.key] || 0;
                  const sgn = summary?.period_new_signups[app.key] || 0;
                  const opens = summary?.period_total_opens[app.key] || 0;
                  const share = activeTotal > 0 ? Math.round((act / activeTotal) * 100) : 0;
                  return (
                    <View key={app.key} style={styles.appBox}>
                      <View style={styles.appTop}>
                        <View style={[styles.appBadge, { backgroundColor: app.bg }]}>
                          <Text style={[styles.appBadgeText, { color: app.text }]}>
                            {app.emoji} {app.label}
                          </Text>
                        </View>
                        <Text style={styles.appShare}>{share}%</Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            { width: `${Math.min(100, Math.max(0, share))}%` as any, backgroundColor: app.color },
                          ]}
                        />
                      </View>
                      <View style={styles.appStatsRow}>
                        <Text style={styles.appStat}>Active: <Text style={styles.bold}>{act.toLocaleString()}</Text></Text>
                        <Text style={styles.appStat}>ใหม่: <Text style={styles.bold}>+{sgn.toLocaleString()}</Text></Text>
                        <Text style={styles.appStat}>สะสม: <Text style={styles.bold}>{reg.toLocaleString()}</Text></Text>
                        <Text style={styles.appStat}>เปิด: <Text style={styles.bold}>{opens.toLocaleString()}</Text></Text>
                      </View>
                    </View>
                  );
                })}
              </View>
              {(summary?.pending_unverified?.total ?? 0) > 0 && (
                <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 10, lineHeight: 17 }}>
                  ℹ️ แสดงเฉพาะบัญชีที่ยืนยันและใช้งานได้จริง (ไม่นับรวมบัญชีสมัครค้าง/รออนุมัติ: ไรเดอร์{' '}
                  {summary?.pending_unverified?.rider ?? 0} • ร้านค้า{' '}
                  {summary?.pending_unverified?.merchant ?? 0})
                </Text>
              )}
            </View>

            {/* Period Timeline Table */}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>
                {period === 'yearly' ? 'ตารางรายเดือน (12 เดือน)' : 'ตารางรายวัน'}
              </Text>
              {series.length === 0 || series.every((r) => r.total_active === 0 && r.total_new === 0) ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>
                    ยังไม่มีข้อมูลการเข้าใช้งานจริงในช่วงเวลาที่เลือก
                  </Text>
                </View>
              ) : (
                <View style={{ marginTop: 8 }}>
                  <View style={styles.tableHeader}>
                    <Text style={[styles.th, { flex: 1.3 }]}>{period === 'yearly' ? 'เดือน' : 'วันที่'}</Text>
                    <Text style={styles.th}>ลูกค้า</Text>
                    <Text style={styles.th}>ไรเดอร์</Text>
                    <Text style={styles.th}>ร้านค้า</Text>
                    <Text style={styles.th}>รวม</Text>
                  </View>
                  {series.map((row) => (
                    <View key={row.bucket_key} style={styles.tableRow}>
                      <Text style={[styles.td, { flex: 1.3, textAlign: 'left', ...makeFontStyle('700') }]}>
                        {row.label}
                      </Text>
                      <Text style={styles.td}>
                        {row.customer_active}
                        {row.customer_new > 0 ? <Text style={styles.newTag}> +{row.customer_new}</Text> : null}
                      </Text>
                      <Text style={styles.td}>
                        {row.rider_active}
                        {row.rider_new > 0 ? <Text style={styles.newTag}> +{row.rider_new}</Text> : null}
                      </Text>
                      <Text style={styles.td}>
                        {row.merchant_active}
                        {row.merchant_new > 0 ? <Text style={styles.newTag}> +{row.merchant_new}</Text> : null}
                      </Text>
                      <Text style={[styles.td, { color: '#0F172A', ...makeFontStyle('900') }]}>
                        {row.total_active}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { fontSize: 18, color: '#0F172A', ...makeFontStyle('900') },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flex: 1 },
  content: { padding: 14, gap: 12 },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10B981' },
  liveText: { color: '#065F46', fontSize: 12.5, ...makeFontStyle('700'), flex: 1 },
  centerBox: { padding: 36, alignItems: 'center', gap: 10 },
  muted: { color: '#64748B', fontSize: 13 },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  errorTitle: { color: '#991B1B', fontSize: 15, ...makeFontStyle('800') },
  errorSub: { color: '#B91C1C', fontSize: 12.5 },
  retryBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
    backgroundColor: '#0F172A',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryText: { color: '#FACC15', fontSize: 12.5, ...makeFontStyle('800') },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpiCard: {
    width: '48.2%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    gap: 3,
  },
  kpiLabel: { fontSize: 11.5, color: '#64748B', ...makeFontStyle('700') },
  kpiValue: { fontSize: 26, color: '#0F172A', ...makeFontStyle('900') },
  kpiSub: { fontSize: 11, color: '#94A3B8' },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
  },
  sectionTitle: { fontSize: 15, color: '#0F172A', ...makeFontStyle('900') },
  sectionSub: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  appBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 8,
  },
  appTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  appBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  appBadgeText: { fontSize: 12, ...makeFontStyle('800') },
  appShare: { fontSize: 13, color: '#0F172A', ...makeFontStyle('900') },
  barTrack: { height: 7, backgroundColor: '#E2E8F0', borderRadius: 999, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999 },
  appStatsRow: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  appStat: { fontSize: 11.5, color: '#475569' },
  bold: { color: '#0F172A', ...makeFontStyle('800') },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  th: { flex: 1, fontSize: 11, color: '#475569', textAlign: 'center', ...makeFontStyle('800') },
  tableRow: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  td: { flex: 1, fontSize: 11.5, color: '#334155', textAlign: 'center' },
  newTag: { fontSize: 10, color: '#059669', ...makeFontStyle('700') },
  emptyBox: { paddingVertical: 24, alignItems: 'center' },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center' },
});
