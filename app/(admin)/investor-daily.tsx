import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { InvestorPeriodBar } from '../../src/components/InvestorPeriodBar';
import { TabIcon } from '../../src/components/TabIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { InvestorDividendService } from '../../src/services/investorDividendService';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import {
  formatBaht,
  type InvestorDailyRow,
  type InvestorPeriodMode,
  type InvestorRealtimeDashboardData,
} from '../../src/utils/investorDividendRules';

export default function InvestorDailyReportScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ previewUserId?: string }>();
  const { adminAccess, adminAccessLoading, signOut } = useAuth();
  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const rawPreviewId = Array.isArray(params.previewUserId)
    ? params.previewUserId[0]
    : params.previewUserId;
  const parsedPreviewId = rawPreviewId ? Number(rawPreviewId) : NaN;
  const previewUserId =
    isSuperAdmin && Number.isInteger(parsedPreviewId) && parsedPreviewId > 0
      ? parsedPreviewId
      : undefined;
  const previewQuery = previewUserId ? `?previewUserId=${previewUserId}` : '';

  const isAuthorizedInvestorView =
    adminAccess?.sub_role === 'investor' || isSuperAdmin;

  useEffect(() => {
    if (!adminAccessLoading && !isAuthorizedInvestorView) {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  }, [adminAccess, adminAccessLoading, isAuthorizedInvestorView, router]);

  const now = new Date();
  const [period, setPeriod] = useState<InvestorPeriodMode>('monthly');
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [data, setData] = useState<InvestorRealtimeDashboardData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const res = await InvestorDividendService.getRealtimeDashboard({
          period,
          year,
          month,
          targetUserId: previewUserId,
        });
        setData(res);
      } catch (err: any) {
        setErrorMsg(err?.message || 'ไม่สามารถโหลดรายงานรายได้รายวันได้');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [period, year, month, previewUserId]
  );

  useEffect(() => {
    loadData();
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      loadData(true);
    }, 30000);
    return () => clearInterval(timer);
  }, [loadData]);

  const dailyRows = data?.daily_series || [];
  const summary = data?.summary;
  const sharePercent = data?.shareholder?.share_percent ?? 0;

  if (adminAccessLoading || !isAuthorizedInvestorView) {
    return null;
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="รายงานรายได้รายวัน"
          pageSubtitle={
            previewUserId
              ? `โหมดตัวอย่างผู้ถือหุ้น #${previewUserId} • คำนวณสด`
              : 'มุมมองอ่านอย่างเดียว • คำนวณสด'
          }
          style={{ flex: 1, minWidth: 0 }}
        />
        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.replace(`/(admin)/investor${previewQuery}` as any)}
            activeOpacity={0.8}
          >
            <Text style={styles.backBtnText}>← กลับ</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => {
              setRefreshing(true);
              loadData(true);
            }}
            activeOpacity={0.8}
          >
            <WhiteRefreshIcon size={16} color="#0F172A" />
          </TouchableOpacity>
          {isSuperAdmin && previewUserId ? (
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => router.replace('/(admin)/investors-manage' as any)}
              activeOpacity={0.8}
            >
              <Text style={styles.backBtnText}>ผู้ถือหุ้นทั้งหมด</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.logoutBtn}
              onPress={() => {
                void signOut().finally(() => router.replace('/admin/login' as any));
              }}
              activeOpacity={0.8}
            >
              <TabIcon name="logOut" size={14} color="#DC2626" />
              <Text style={styles.logoutText}>ออก</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <View style={styles.subNavRow}>
        <TouchableOpacity
          style={styles.subNavPill}
          onPress={() => router.replace(`/(admin)/investor${previewQuery}` as any)}
        >
          <Text style={styles.subNavPillText}>📊 แดชบอร์ดปันผล</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.subNavPill, styles.subNavPillActive]} disabled>
          <Text style={[styles.subNavPillText, styles.subNavPillTextActive]}>📆 รายวัน</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.subNavPill}
          onPress={() => router.replace(`/(admin)/investor-summary${previewQuery}` as any)}
        >
          <Text style={styles.subNavPillText}>📑 สรุปรายรับ-รายจ่าย</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadData(true);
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

        {summary && (
          <View style={styles.stripCard}>
            <View style={styles.stripCell}>
              <Text style={styles.stripLabel}>วันที่มีข้อมูล</Text>
              <Text style={styles.stripVal}>{dailyRows.length} วัน</Text>
            </View>
            <View style={styles.stripDivider} />
            <View style={styles.stripCell}>
              <Text style={styles.stripLabel}>ออเดอร์สำเร็จรวม</Text>
              <Text style={styles.stripVal}>
                {Number(summary.orders_count || 0).toLocaleString('en-US')}
              </Text>
            </View>
            <View style={styles.stripDivider} />
            <View style={styles.stripCell}>
              <Text style={styles.stripLabel}>ปันผลของคุณ ({sharePercent}%)</Text>
              <Text style={[styles.stripVal, { color: '#047857' }]}>
                {formatBaht(summary.investor_net_dividend)}
              </Text>
            </View>
          </View>
        )}

        {loading && !data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#FACC15" />
            <Text style={styles.loadingText}>กำลังโหลดรายงานรายได้รายวัน...</Text>
          </View>
        ) : errorMsg ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>เกิดข้อผิดพลาด</Text>
            <Text style={styles.emptySub}>{errorMsg}</Text>
          </View>
        ) : dailyRows.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={{ fontSize: 36 }}>📅</Text>
            <Text style={styles.emptyTitle}>ยังไม่มีรายการรายได้หรือรายจ่ายในช่วงเวลานี้</Text>
            <Text style={styles.emptySub}>
              เมื่อมีออเดอร์จัดส่งสำเร็จหรือรายจ่ายระบบในวันที่เลือก ข้อมูลรายวันจะปรากฏที่นี่แบบเรียลไทม์
            </Text>
          </View>
        ) : (
          dailyRows.map((row: InvestorDailyRow) => {
            const isPositive = Number(row.net_profit_before_reserve) >= 0;
            return (
              <View key={row.date} style={styles.dayCard}>
                <View style={styles.dayHeader}>
                  <Text style={styles.dayDate}>📆 {row.date}</Text>
                  <View style={styles.ordersPill}>
                    <Text style={styles.ordersPillText}>
                      {Number(row.orders_count || 0).toLocaleString('en-US')} ออเดอร์
                    </Text>
                  </View>
                </View>

                <View style={styles.metricsGrid}>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>รายรับแพลตฟอร์ม</Text>
                    <Text
                      style={styles.metricVal}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      {formatBaht(row.gross_revenue)}
                    </Text>
                  </View>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>รายรับหลัง VAT</Text>
                    <Text
                      style={styles.metricVal}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      {formatBaht(row.revenue_ex_vat)}
                    </Text>
                  </View>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>รายจ่ายระบบ</Text>
                    <Text
                      style={[styles.metricVal, { color: '#DC2626' }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      -{formatBaht(row.operating_expenses)}
                    </Text>
                  </View>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>กำไรสุทธิ</Text>
                    <Text
                      style={[
                        styles.metricVal,
                        { color: isPositive ? '#15803D' : '#DC2626' },
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      {formatBaht(row.net_profit_before_reserve)}
                    </Text>
                  </View>
                </View>

                <View style={styles.dayDividendBar}>
                  <Text style={styles.dayDividendLabel}>
                    ปันผลสุทธิส่วนของคุณ ({sharePercent}%)
                  </Text>
                  <Text style={styles.dayDividendVal}>
                    {formatBaht(row.investor_net_dividend)}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  iconBtn: {
    padding: 7,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  backBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  subNavRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  subNavPill: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 9,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  subNavPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  subNavPillText: {
    color: '#475569',
    fontSize: 11.5,
    fontWeight: '800',
  },
  subNavPillTextActive: {
    color: '#0F172A',
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  logoutText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '800',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 28,
    gap: 12,
  },
  stripCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  stripCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  stripDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
  },
  stripLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
  },
  stripVal: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '900',
  },
  centerBox: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '600',
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptySub: {
    color: '#64748B',
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  dayCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dayDate: {
    color: '#0F172A',
    fontSize: 14.5,
    fontWeight: '900',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  ordersPill: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  ordersPillText: {
    color: '#854D0E',
    fontSize: 11.5,
    fontWeight: '800',
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metricBox: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 9,
    gap: 2,
  },
  metricLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
  },
  metricVal: {
    color: '#0F172A',
    fontSize: 13.5,
    fontWeight: '800',
  },
  dayDividendBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  dayDividendLabel: {
    color: '#065F46',
    fontSize: 12.5,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  dayDividendVal: {
    color: '#047857',
    fontSize: 15,
    fontWeight: '900',
    flexShrink: 0,
  },
});
