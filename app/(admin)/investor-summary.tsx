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
  type InvestorCategoryExpenseRow,
  type InvestorPeriodMode,
  type InvestorRealtimeDashboardData,
} from '../../src/utils/investorDividendRules';
import { getExpenseCategoryMeta } from '../../src/utils/systemExpenseRules';

export default function InvestorIncomeExpenseSummaryScreen() {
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
        setErrorMsg(err?.message || 'ไม่สามารถโหลดสรุปรายรับ-รายจ่ายได้');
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

  const summary = data?.summary;
  const policy = data?.policy;
  const shareholder = data?.shareholder;
  const categories = data?.expense_by_category || [];

  if (adminAccessLoading || !isAuthorizedInvestorView) {
    return null;
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="สรุปรายรับ-รายจ่าย"
          pageSubtitle={
            previewUserId
              ? `โหมดตัวอย่างผู้ถือหุ้น #${previewUserId} • อ่านอย่างเดียว`
              : 'ข้อมูลงบจริงระบบ • อ่านอย่างเดียว'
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
        <TouchableOpacity
          style={styles.subNavPill}
          onPress={() => router.replace(`/(admin)/investor-daily${previewQuery}` as any)}
        >
          <Text style={styles.subNavPillText}>📆 รายวัน</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.subNavPill, styles.subNavPillActive]} disabled>
          <Text style={[styles.subNavPillText, styles.subNavPillTextActive]}>
            📑 สรุปรายรับ-รายจ่าย
          </Text>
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
        <View style={styles.readOnlyPill}>
          <Text style={styles.readOnlyText}>
            🔒 มุมมองอ่านอย่างเดียว • แสดงรายจ่ายแยกตามหมวดหมู่เพื่อความโปร่งใสและความเป็นส่วนตัว
          </Text>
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
            <Text style={styles.loadingText}>กำลังสรุปรายรับ-รายจ่ายจริง...</Text>
          </View>
        ) : errorMsg ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>ไม่สามารถโหลดข้อมูลได้</Text>
            <Text style={styles.emptySub}>{errorMsg}</Text>
          </View>
        ) : data && summary && policy && shareholder ? (
          <>
            {/* Income Card */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>🟢 สรุปรายรับแพลตฟอร์ม</Text>
              <View style={styles.rowList}>
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabel}>รายได้ค่า GP ร้านค้า</Text>
                  <Text style={styles.rowVal}>{formatBaht(summary.gp_revenue)}</Text>
                </View>
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabel}>ค่าบริการระบบจากลูกค้า</Text>
                  <Text style={styles.rowVal}>{formatBaht(summary.customer_platform_fee)}</Text>
                </View>
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabel}>ค่าบริการระบบจากร้านค้า</Text>
                  <Text style={styles.rowVal}>{formatBaht(summary.merchant_platform_fee)}</Text>
                </View>
                <View style={styles.divider} />
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabelBold}>รวมรายรับก่อนแยก VAT</Text>
                  <Text style={styles.rowValBold}>{formatBaht(summary.gross_revenue)}</Text>
                </View>
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabel}>
                    หัก VAT {policy.vat_rate_percent}% ({policy.vat_mode === 'inclusive' ? 'แยกในตัว' : 'หักตรง'})
                  </Text>
                  <Text style={[styles.rowVal, { color: '#DC2626' }]}>
                    -{formatBaht(summary.vat_amount)}
                  </Text>
                </View>
                <View style={styles.highlightGreen}>
                  <Text style={styles.highlightGreenLabel}>รายรับสุทธิหลัง VAT</Text>
                  <Text style={styles.highlightGreenVal}>{formatBaht(summary.revenue_ex_vat)}</Text>
                </View>
              </View>
            </View>

            {/* Operating Expenses by Category Card */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>🔴 สรุปรายจ่ายระบบแยกตามหมวดหมู่</Text>
              {categories.length === 0 ? (
                <Text style={styles.emptySub}>ยังไม่มีรายจ่ายระบบที่บันทึกในช่วงเวลานี้</Text>
              ) : (
                <View style={styles.rowList}>
                  {categories.map((c: InvestorCategoryExpenseRow) => {
                    const meta = getExpenseCategoryMeta(c.category);
                    return (
                      <View key={c.category} style={styles.catRow}>
                        <View style={styles.catLeft}>
                          <Text style={{ fontSize: 18 }}>{meta.icon}</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.catLabel}>{meta.label}</Text>
                            <Text style={styles.catCount}>{c.items_count} รายการ</Text>
                          </View>
                        </View>
                        <Text style={styles.catAmount}>-{formatBaht(c.total_amount)}</Text>
                      </View>
                    );
                  })}
                </View>
              )}
              <View style={styles.highlightRed}>
                <Text style={styles.highlightRedLabel}>รวมรายจ่ายระบบที่บันทึกจริง</Text>
                <Text style={styles.highlightRedVal}>-{formatBaht(summary.operating_expenses)}</Text>
              </View>
            </View>

            {/* Net Profit & Allocation Recap */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>🏦 สรุปกำไรและส่วนแบ่งปันผลของคุณ</Text>
              <View style={styles.rowList}>
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabelBold}>กำไรสุทธิก่อนสำรอง</Text>
                  <Text
                    style={[
                      styles.rowValBold,
                      {
                        color: summary.net_profit_before_reserve >= 0 ? '#15803D' : '#DC2626',
                      },
                    ]}
                  >
                    {formatBaht(summary.net_profit_before_reserve)}
                  </Text>
                </View>
                {policy.enable_legal_reserve && (
                  <View style={styles.rowItem}>
                    <Text style={styles.rowLabel}>
                      กันสำรองตามกฎหมาย ({policy.legal_reserve_percent}%)
                    </Text>
                    <Text style={[styles.rowVal, { color: '#DC2626' }]}>
                      -{formatBaht(summary.legal_reserve_amount)}
                    </Text>
                  </View>
                )}
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabel}>
                    เงินหมุนเวียนบริษัท ({policy.working_capital_percent}%)
                  </Text>
                  <Text style={styles.rowVal}>{formatBaht(summary.working_capital_amount)}</Text>
                </View>
                <View style={styles.rowItem}>
                  <Text style={styles.rowLabel}>
                    กองเงินปันผลรวม ({policy.dividend_pool_percent}%)
                  </Text>
                  <Text style={styles.rowValBold}>{formatBaht(summary.dividend_pool_amount)}</Text>
                </View>
                {policy.enable_withholding_tax && (
                  <View style={styles.rowItem}>
                    <Text style={styles.rowLabel}>
                      ภาษี ณ ที่จ่าย ({policy.withholding_tax_percent}%) ของส่วนแบ่งคุณ
                    </Text>
                    <Text style={[styles.rowVal, { color: '#DC2626' }]}>
                      -{formatBaht(summary.investor_wht_amount)}
                    </Text>
                  </View>
                )}
                <View style={styles.highlightGold}>
                  <Text style={styles.highlightGoldLabel}>
                    ยอดสุทธิของคุณ ({shareholder.share_percent}%)
                  </Text>
                  <Text style={styles.highlightGoldVal}>
                    {formatBaht(summary.investor_net_dividend)}
                  </Text>
                </View>
              </View>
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
  readOnlyPill: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  readOnlyText: {
    color: '#1E40AF',
    fontSize: 11.5,
    fontWeight: '700',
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
    padding: 24,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
  },
  emptySub: {
    color: '#64748B',
    fontSize: 12.5,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  cardTitle: {
    color: '#0F172A',
    fontSize: 15.5,
    fontWeight: '900',
  },
  rowList: {
    gap: 8,
  },
  rowItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  rowLabel: {
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    color: '#334155',
    fontSize: 12.5,
    fontWeight: '600',
  },
  rowLabelBold: {
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  rowVal: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 0,
  },
  rowValBold: {
    color: '#0F172A',
    fontSize: 13.5,
    fontWeight: '900',
    flexShrink: 0,
  },
  divider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 2,
  },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 10,
  },
  catLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  catLabel: {
    color: '#0F172A',
    fontSize: 12.5,
    fontWeight: '700',
  },
  catCount: {
    color: '#64748B',
    fontSize: 11,
  },
  catAmount: {
    color: '#DC2626',
    fontSize: 13.5,
    fontWeight: '800',
    flexShrink: 0,
  },
  highlightGreen: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 4,
  },
  highlightGreenLabel: {
    color: '#065F46',
    fontSize: 13,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  highlightGreenVal: {
    color: '#047857',
    fontSize: 14.5,
    fontWeight: '900',
    flexShrink: 0,
  },
  highlightRed: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 4,
  },
  highlightRedLabel: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  highlightRedVal: {
    color: '#DC2626',
    fontSize: 14.5,
    fontWeight: '900',
    flexShrink: 0,
  },
  highlightGold: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0F172A',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 4,
  },
  highlightGoldLabel: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  highlightGoldVal: {
    color: '#F5B800',
    fontSize: 17,
    fontWeight: '900',
    flexShrink: 0,
  },
});
