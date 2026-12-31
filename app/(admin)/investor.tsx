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
import { AdminManagementService } from '../../src/services/adminManagementService';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import {
  formatBaht,
  type InvestorPeriodMode,
  type InvestorRealtimeDashboardData,
} from '../../src/utils/investorDividendRules';

export default function InvestorDividendHomeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ previewUserId?: string }>();
  const { adminAccess, adminAccessLoading, signOut } = useAuth();
  const isAuthorizedInvestorView =
    adminAccess?.sub_role === 'investor' || adminAccess?.sub_role === 'super_admin';
  const canAppUsage = AdminManagementService.hasCapability(adminAccess, 'view_app_usage');
  const canVerify = AdminManagementService.hasCapability(adminAccess, 'verify_entities');
  const canComplaints = AdminManagementService.hasCapability(adminAccess, 'handle_complaints');

  useEffect(() => {
    if (!adminAccessLoading && !isAuthorizedInvestorView) {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  }, [adminAccess, adminAccessLoading, isAuthorizedInvestorView, router]);

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const rawPreviewUserId = Array.isArray(params.previewUserId)
    ? params.previewUserId[0]
    : params.previewUserId;
  const parsedPreviewUserId = rawPreviewUserId ? Number(rawPreviewUserId) : NaN;
  const previewTargetId =
    isSuperAdmin && Number.isInteger(parsedPreviewUserId) && parsedPreviewUserId > 0
      ? parsedPreviewUserId
      : null;

  const now = new Date();
  const [period, setPeriod] = useState<InvestorPeriodMode>('monthly');
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [data, setData] = useState<InvestorRealtimeDashboardData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadDashboard = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const res = await InvestorDividendService.getRealtimeDashboard({
          period,
          year,
          month,
          targetUserId: previewTargetId,
        });
        setData(res);
      } catch (err: any) {
        setErrorMsg(err?.message || 'ไม่สามารถโหลดข้อมูลปันผลแบบเรียลไทม์ได้');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [period, year, month, previewTargetId]
  );

  useEffect(() => {
    loadDashboard();
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      loadDashboard(true);
    }, 30000);
    return () => clearInterval(timer);
  }, [loadDashboard]);

  const summary = data?.summary;
  const policy = data?.policy;
  const shareholder = data?.shareholder;

  if (adminAccessLoading || !isAuthorizedInvestorView) {
    return null;
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {/* Clean Top Header */}
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="ปันผลของฉัน"
          pageSubtitle="พอร์ตผู้ลงทุน • เรียลไทม์"
          style={{ flex: 1, minWidth: 0 }}
        />
        <View style={styles.headerActions}>
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>เรียลไทม์</Text>
          </View>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => {
              setRefreshing(true);
              loadDashboard(true);
            }}
            activeOpacity={0.8}
          >
            <WhiteRefreshIcon size={16} color="#0F172A" />
          </TouchableOpacity>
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
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadDashboard(true);
            }}
            tintColor="#FACC15"
          />
        }
      >
        {isSuperAdmin && (
          <View style={styles.previewBanner}>
            <Text style={styles.previewBannerText}>
              {previewTargetId
                ? `👁️ กำลังจำลองมุมมองของ: ${shareholder?.display_name || 'ผู้ลงทุน'}`
                : '👁️ มุมมองตัวอย่างสัดส่วนผู้ก่อตั้ง (จัดการผู้ถือหุ้นและเงื่อนไขได้ที่แท็บ รายงานผู้ถือหุ้น)'}
            </Text>
            <TouchableOpacity
              style={styles.previewBackBtn}
              onPress={() => router.push('/(admin)/investors-manage' as any)}
            >
              <Text style={styles.previewBackBtnText}>รายงานผู้ถือหุ้น ›</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.quickLinksRow}>
          <TouchableOpacity
            style={styles.quickLinkChip}
            onPress={() =>
              router.push(
                (previewTargetId
                  ? `/(admin)/investor-daily?previewUserId=${previewTargetId}`
                  : '/(admin)/investor-daily') as any
              )
            }
            activeOpacity={0.82}
          >
            <Text style={styles.quickLinkChipText}>📅 รายได้รายวัน</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.quickLinkChip}
            onPress={() =>
              router.push(
                (previewTargetId
                  ? `/(admin)/investor-summary?previewUserId=${previewTargetId}`
                  : '/(admin)/investor-summary') as any
              )
            }
            activeOpacity={0.82}
          >
            <Text style={styles.quickLinkChipText}>📈 สรุปรายรับ-รายจ่าย</Text>
          </TouchableOpacity>
          {canAppUsage && (
            <TouchableOpacity
              style={[styles.quickLinkChip, styles.quickLinkChipBlue]}
              onPress={() => router.push('/(admin)/app-usage' as any)}
              activeOpacity={0.82}
            >
              <Text style={[styles.quickLinkChipText, styles.quickLinkChipBlueText]}>📊 คนใช้ 3 แอป</Text>
            </TouchableOpacity>
          )}
          {canVerify && (
            <TouchableOpacity
              style={[styles.quickLinkChip, styles.quickLinkChipGreen]}
              onPress={() => router.push('/(admin)/verify' as any)}
              activeOpacity={0.82}
            >
              <Text style={[styles.quickLinkChipText, styles.quickLinkChipGreenText]}>✅ ตรวจอนุมัติ</Text>
            </TouchableOpacity>
          )}
          {canComplaints && (
            <TouchableOpacity
              style={[styles.quickLinkChip, styles.quickLinkChipRed]}
              onPress={() => router.push('/(admin)/complaints' as any)}
              activeOpacity={0.82}
            >
              <Text style={[styles.quickLinkChipText, styles.quickLinkChipRedText]}>🎧 ร้องเรียน</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.quickLinkChip, styles.quickLinkChipBlue]}
            onPress={() => router.push('/(admin)/policy-guide' as any)}
            activeOpacity={0.82}
          >
            <Text style={[styles.quickLinkChipText, styles.quickLinkChipBlueText]}>
              📖 คู่มือกฎ & เคลม
            </Text>
          </TouchableOpacity>
        </View>

        <InvestorPeriodBar
          period={period}
          year={year}
          month={month}
          onChangePeriod={setPeriod}
          onChangeYear={setYear}
          onChangeMonth={setMonth}
        />

        {loading && !data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#FACC15" />
            <Text style={styles.loadingText}>กำลังคำนวณยอดปันผลแบบเรียลไทม์...</Text>
          </View>
        ) : errorMsg ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>ไม่สามารถแสดงข้อมูลปันผลได้</Text>
            <Text style={styles.errorSub}>{errorMsg}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={() => loadDashboard()}>
              <Text style={styles.retryBtnText}>ลองใหม่อีกครั้ง</Text>
            </TouchableOpacity>
          </View>
        ) : data && summary && policy && shareholder ? (
          <>
            {/* Navy + Gold Hero Dividend Card */}
            <View style={styles.heroCard}>
              <View style={styles.heroTopRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.heroEyebrow}>บัญชีผู้ถือหุ้น / ผู้ลงทุน</Text>
                  <Text style={styles.heroName} numberOfLines={1}>
                    {shareholder.display_name}
                  </Text>
                </View>
                <View style={styles.shareBadge}>
                  <Text style={styles.shareBadgeText}>
                    ถือหุ้น {Number(shareholder.share_percent).toLocaleString('en-US')}%
                  </Text>
                </View>
              </View>

              <Text style={styles.heroLabel}>
                {'ยอดเงินปันผลสุทธิเบื้องต้น\n(ยังไม่โอนจ่ายทันที • รายวัน / รายเดือน / รายปี)'}
              </Text>
              <Text style={styles.heroAmount}>{formatBaht(summary.investor_net_dividend)}</Text>
              <Text style={styles.heroDateRange}>
                ช่วงข้อมูล: {data.period.start_date} ถึง {data.period.end_date}
                {shareholder.invested_capital_baht > 0
                  ? ` • ทุนที่ลงไว้ ${formatBaht(shareholder.invested_capital_baht)}`
                  : ''}
              </Text>

              <View style={styles.heroMetricsRow}>
                <View style={styles.heroMetricItem}>
                  <Text
                    style={styles.heroMetricLabel}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    ออเดอร์สำเร็จ
                  </Text>
                  <Text
                    style={styles.heroMetricValue}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    {Number(summary.orders_count || 0).toLocaleString('en-US')} งาน
                  </Text>
                </View>
                <View style={styles.heroMetricDivider} />
                <View style={styles.heroMetricItem}>
                  <Text
                    style={styles.heroMetricLabel}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    รายรับหลัง VAT
                  </Text>
                  <Text
                    style={styles.heroMetricValue}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    {formatBaht(summary.revenue_ex_vat)}
                  </Text>
                </View>
                <View style={styles.heroMetricDivider} />
                <View style={styles.heroMetricItem}>
                  <Text
                    style={styles.heroMetricLabel}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    รายจ่ายระบบจริง
                  </Text>
                  <Text
                    style={styles.heroMetricValue}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    {formatBaht(summary.operating_expenses)}
                  </Text>
                </View>
              </View>
            </View>

            {/* Step-by-step Waterfall Card */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>📐 ลำดับการคำนวณยอดปันผลจริง</Text>
              <Text style={styles.cardSub}>
                คำนวณสดจากออเดอร์ที่ส่งสำเร็จและรายจ่ายระบบที่บันทึกจริงในฐานข้อมูล
              </Text>

              <View style={styles.waterfallList}>
                <View style={styles.wfRow}>
                  <Text style={styles.wfLabel}>1. รายรับแพลตฟอร์มรวม (GP + ค่าบริการ)</Text>
                  <Text style={styles.wfVal}>{formatBaht(summary.gross_revenue)}</Text>
                </View>
                <View style={styles.wfRow}>
                  <Text style={styles.wfLabel}>
                    2. หัก VAT {policy.vat_rate_percent}% (
                    {policy.vat_mode === 'inclusive'
                      ? `แยกออก ÷ ${(1 + policy.vat_rate_percent / 100).toFixed(2)}`
                      : 'หักตรง'}
                    )
                  </Text>
                  <Text style={styles.wfValNeg}>-{formatBaht(summary.vat_amount)}</Text>
                </View>
                <View style={styles.wfRow}>
                  <Text style={styles.wfLabel}>3. รายรับสุทธิหลัง VAT</Text>
                  <Text style={styles.wfValStrong}>{formatBaht(summary.revenue_ex_vat)}</Text>
                </View>
                <View style={styles.wfRow}>
                  <Text style={styles.wfLabel}>4. หัก รายจ่ายระบบจริงทั้งช่วงเวลา</Text>
                  <Text style={styles.wfValNeg}>-{formatBaht(summary.operating_expenses)}</Text>
                </View>

                <View style={styles.wfDivider} />

                <View style={styles.wfRow}>
                  <Text style={styles.wfLabelBold}>5. กำไรสุทธิก่อนจัดสรร</Text>
                  <Text
                    style={[
                      styles.wfValStrong,
                      { color: summary.net_profit_before_reserve >= 0 ? '#15803D' : '#DC2626' },
                    ]}
                  >
                    {formatBaht(summary.net_profit_before_reserve)}
                  </Text>
                </View>

                {policy.enable_legal_reserve && (
                  <View style={styles.wfRow}>
                    <Text style={styles.wfLabel}>
                      6. หัก เงินสำรองตามกฎหมาย ({policy.legal_reserve_percent}%)
                    </Text>
                    <Text style={styles.wfValNeg}>-{formatBaht(summary.legal_reserve_amount)}</Text>
                  </View>
                )}

                <View style={styles.wfRow}>
                  <Text style={styles.wfLabel}>กำไรคงเหลือหลังสำรอง (พร้อมจัดสรร)</Text>
                  <Text style={styles.wfValStrong}>{formatBaht(summary.distributable_profit)}</Text>
                </View>

                <View style={styles.wfRow}>
                  <Text style={styles.wfLabel}>
                    7a. เงินหมุนเวียนบริษัท ({policy.working_capital_percent}%)
                  </Text>
                  <Text style={styles.wfVal}>{formatBaht(summary.working_capital_amount)}</Text>
                </View>

                <View style={styles.wfRow}>
                  <Text style={styles.wfLabelBold}>
                    7b. กองเงินปันผลรวมผู้ถือหุ้น ({policy.dividend_pool_percent}%)
                  </Text>
                  <Text style={styles.wfValStrong}>{formatBaht(summary.dividend_pool_amount)}</Text>
                </View>

                <View style={styles.wfDivider} />

                <View style={styles.wfRow}>
                  <Text style={styles.wfLabel}>
                    8. ส่วนแบ่งตามหุ้นของคุณ ({shareholder.share_percent}%)
                  </Text>
                  <Text style={styles.wfValStrong}>{formatBaht(summary.investor_gross_dividend)}</Text>
                </View>

                {policy.enable_withholding_tax && (
                  <View style={styles.wfRow}>
                    <Text style={styles.wfLabel}>
                      9. หัก ภาษี ณ ที่จ่ายเงินปันผล ({policy.withholding_tax_percent}%)
                    </Text>
                    <Text style={styles.wfValNeg}>-{formatBaht(summary.investor_wht_amount)}</Text>
                  </View>
                )}

                <View style={styles.netBanner}>
                  <Text style={styles.netBannerLabel}>ยอดเงินปันผลสุทธิเบื้องต้นส่วนของคุณ</Text>
                  <Text style={styles.netBannerVal}>{formatBaht(summary.investor_net_dividend)}</Text>
                </View>
              </View>
            </View>

            {/* Legal / Policy Note */}
            <View style={styles.noteCard}>
              <Text style={styles.noteTitle}>📌 เงื่อนไขและหมายเหตุทางบัญชี</Text>
              <Text style={styles.noteBody}>{policy.policy_note}</Text>
              <Text style={[styles.noteBody, { marginTop: 6 }]}>
                • ข้อมูลนี้แสดงรายรับ-รายจ่ายและยอดปันผลเบื้องต้นแบบเรียลไทม์เพื่อความโปร่งใส ยังไม่ใช่การโอนจ่ายทันที การจ่ายปันผลจริงอิงตามรอบปิดบัญชีและมติบริษัท
              </Text>
              <Text style={styles.noteTimestamp}>
                อัปเดตข้อมูลล่าสุด:{' '}
                {data.generated_at ? new Date(data.generated_at).toLocaleString('th-TH') : '-'}
              </Text>
            </View>
          </>
        ) : null}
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
    gap: 6,
    flexShrink: 0,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  liveText: {
    color: '#065F46',
    fontSize: 11,
    fontWeight: '800',
  },
  iconBtn: {
    padding: 7,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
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
  previewBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  previewBannerText: {
    flex: 1,
    color: '#713F12',
    fontSize: 12,
    fontWeight: '700',
  },
  previewBackBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  previewBackBtnText: {
    color: '#FACC15',
    fontSize: 11.5,
    fontWeight: '800',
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
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    padding: 18,
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: {
    color: '#991B1B',
    fontSize: 15,
    fontWeight: '800',
  },
  errorSub: {
    color: '#B91C1C',
    fontSize: 12.5,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 6,
    backgroundColor: '#0F172A',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
  },
  retryBtnText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  heroCard: {
    backgroundColor: '#0F172A',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#1E293B',
    gap: 8,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroEyebrow: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  heroName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 1,
  },
  shareBadge: {
    backgroundColor: '#F5B800',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  shareBadgeText: {
    color: '#0F172A',
    fontSize: 12.5,
    fontWeight: '900',
  },
  heroLabel: {
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    marginTop: 6,
  },
  heroAmount: {
    color: '#F5B800',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  heroDateRange: {
    color: '#94A3B8',
    fontSize: 11.5,
  },
  heroMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
    marginTop: 6,
  },
  heroMetricItem: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 4,
    alignItems: 'center',
    gap: 2,
  },
  heroMetricDivider: {
    width: 1,
    height: 26,
    backgroundColor: '#334155',
  },
  heroMetricLabel: {
    color: '#94A3B8',
    fontSize: 10.5,
    fontWeight: '600',
  },
  heroMetricValue: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    gap: 6,
  },
  cardTitle: {
    color: '#0F172A',
    fontSize: 15.5,
    fontWeight: '900',
  },
  cardSub: {
    color: '#64748B',
    fontSize: 11.5,
    marginBottom: 6,
  },
  waterfallList: {
    gap: 8,
  },
  wfRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  wfLabel: {
    flex: 1,
    color: '#334155',
    fontSize: 12.5,
    fontWeight: '600',
  },
  wfLabelBold: {
    flex: 1,
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  wfVal: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  wfValStrong: {
    color: '#0F172A',
    fontSize: 13.5,
    fontWeight: '900',
  },
  wfValNeg: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '700',
  },
  wfDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 4,
  },
  netBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ECFDF5',
    borderWidth: 1.5,
    borderColor: '#10B981',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 6,
  },
  netBannerLabel: {
    color: '#065F46',
    fontSize: 13.5,
    fontWeight: '900',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  netBannerVal: {
    color: '#047857',
    fontSize: 18,
    fontWeight: '900',
    flexShrink: 0,
  },
  noteCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  noteTitle: {
    color: '#92400E',
    fontSize: 12.5,
    fontWeight: '800',
  },
  noteBody: {
    color: '#78350F',
    fontSize: 12,
    lineHeight: 18,
  },
  noteTimestamp: {
    color: '#A16207',
    fontSize: 11,
    marginTop: 4,
  },
  quickLinksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickLinkChip: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  quickLinkChipText: {
    color: '#854D0E',
    fontSize: 12,
    fontWeight: '800',
  },
  quickLinkChipBlue: {
    backgroundColor: '#DBEAFE',
    borderColor: '#93C5FD',
  },
  quickLinkChipBlueText: {
    color: '#1D4ED8',
  },
  quickLinkChipGreen: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  quickLinkChipGreenText: {
    color: '#047857',
  },
  quickLinkChipRed: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  quickLinkChipRedText: {
    color: '#B91C1C',
  },
});
