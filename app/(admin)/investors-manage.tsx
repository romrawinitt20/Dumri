import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import {
  ProvinceMultiSelectDropdown,
  DistrictMultiSelectDropdown,
} from '../../src/components/GeoScopeSelectDropdown';
import { InvestorPeriodBar } from '../../src/components/InvestorPeriodBar';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { InvestorDividendService } from '../../src/services/investorDividendService';
import { showAlert } from '../../src/utils/alert';
import {
  buildAreaScopeFromSelection,
  formatAdminAreaScope,
  getProvinceByCode,
  MAX_ADMIN_PROVINCES,
  validateAdminAreaScope,
} from '../../src/constants/thaiGeography';
import {
  calculateDividendWaterfall,
  DEFAULT_DIVIDEND_POLICY,
  DEFAULT_INVESTOR_DELEGATED_PERMISSIONS,
  formatBaht,
  normalizeInvestorDelegatedPermissions,
  validateShareAllocation,
  type DividendVatMode,
  type InvestorPeriodMode,
  type InvestorRealtimeDashboardData,
  type InvestorShareholderRecord,
} from '../../src/utils/investorDividendRules';
import { getExpenseCategoryMeta } from '../../src/utils/systemExpenseRules';
import type { AdminAccessAuditEntry, AdminAreaScope } from '../../src/types/database.types';

export default function InvestorsManageScreen() {
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ tab?: string }>();
  const { adminAccess } = useAuth();
  const handledExpensesTabParamRef = React.useRef<string | null>(null);
  const rawRouteTab = Array.isArray(routeParams.tab) ? routeParams.tab[0] : routeParams.tab;
  useEffect(() => {
    if (rawRouteTab !== 'expenses') {
      handledExpensesTabParamRef.current = null;
      return;
    }
    if (handledExpensesTabParamRef.current === 'expenses') return;
    handledExpensesTabParamRef.current = 'expenses';
    router.replace('/(admin)/verify?tab=expenses' as any);
  }, [rawRouteTab, router]);
  const safeBottom = useSafeSheetPadding(16);
  const { height: winHeight } = useWindowDimensions();

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin' && Boolean(adminAccess?.is_active);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [investors, setInvestors] = useState<InvestorShareholderRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAccessAuditEntry[]>([]);

  // Executive Shareholder Report States
  const initNow = useMemo(() => new Date(), []);
  const [reportPeriod, setReportPeriod] = useState<InvestorPeriodMode>('monthly');
  const [reportYear, setReportYear] = useState<number>(initNow.getFullYear());
  const [reportMonth, setReportMonth] = useState<number>(initNow.getMonth() + 1);
  const [liveReport, setLiveReport] = useState<InvestorRealtimeDashboardData | null>(null);
  const [loadingReport, setLoadingReport] = useState<boolean>(true);

  // Policy Form States
  const [vatMode, setVatMode] = useState<DividendVatMode>('inclusive');
  const [vatRateText, setVatRateText] = useState('7');
  const [workingCapText, setWorkingCapText] = useState('50');
  const [divPoolText, setDivPoolText] = useState('50');
  const [founderShareText, setFounderShareText] = useState('60');
  const [enableLegalReserve, setEnableLegalReserve] = useState(true);
  const [legalReserveText, setLegalReserveText] = useState('5');
  const [enableWithholdingTax, setEnableWithholdingTax] = useState(true);
  const [whtText, setWhtText] = useState('10');
  const [policyNote, setPolicyNote] = useState(DEFAULT_DIVIDEND_POLICY.policy_note);

  // Investor Modal States
  const [modalVisible, setModalVisible] = useState(false);
  const [editingInvestor, setEditingInvestor] = useState<InvestorShareholderRecord | null>(null);
  const [invName, setInvName] = useState('');
  const [invPhone, setInvPhone] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invPassword, setInvPassword] = useState('');
  const [invShareText, setInvShareText] = useState('');
  const [invCapitalText, setInvCapitalText] = useState('');
  const [invNote, setInvNote] = useState('');
  const [invActive, setInvActive] = useState(true);
  const [invPermUsage, setInvPermUsage] = useState(DEFAULT_INVESTOR_DELEGATED_PERMISSIONS['usage.read']);
  const [invPermVerify, setInvPermVerify] = useState(DEFAULT_INVESTOR_DELEGATED_PERMISSIONS['users.verify']);
  const [invPermComplaints, setInvPermComplaints] = useState(DEFAULT_INVESTOR_DELEGATED_PERMISSIONS['complaints.manage']);
  const [invScopeMode, setInvScopeMode] = useState<'all' | 'province' | 'districts'>('all');
  const [invProvinceCodes, setInvProvinceCodes] = useState<string[]>([]);
  const [invDistrictCodes, setInvDistrictCodes] = useState<string[]>([]);
  const [savingInvestor, setSavingInvestor] = useState(false);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);

  const loadLiveReport = useCallback(
    async (silent = false) => {
      if (!isSuperAdmin) {
        setLoadingReport(false);
        return;
      }
      if (!silent) setLoadingReport(true);
      try {
        const rep = await InvestorDividendService.getRealtimeDashboard({
          period: reportPeriod,
          year: reportYear,
          month: reportMonth,
        });
        setLiveReport(rep);
      } catch {
        // Keep previous liveReport if transient network error occurs
      } finally {
        setLoadingReport(false);
      }
    },
    [isSuperAdmin, reportPeriod, reportYear, reportMonth]
  );

  const loadAll = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      setLoadingReport(false);
      setRefreshing(false);
      return;
    }
    try {
      const [pol, list, rep] = await Promise.all([
        InvestorDividendService.getDividendPolicy(),
        InvestorDividendService.listInvestors(),
        InvestorDividendService.getRealtimeDashboard({
          period: reportPeriod,
          year: reportYear,
          month: reportMonth,
        }).catch(() => null),
      ]);
      setVatMode(pol.vat_mode);
      setVatRateText(String(pol.vat_rate_percent));
      setWorkingCapText(String(pol.working_capital_percent));
      setDivPoolText(String(pol.dividend_pool_percent));
      setFounderShareText(String(pol.founder_share_percent));
      setEnableLegalReserve(pol.enable_legal_reserve);
      setLegalReserveText(String(pol.legal_reserve_percent));
      setEnableWithholdingTax(pol.enable_withholding_tax);
      setWhtText(String(pol.withholding_tax_percent));
      setPolicyNote(pol.policy_note);
      setInvestors(list);
      if (rep) setLiveReport(rep);
      const logs = await InvestorDividendService.listPermissionAuditLogs(
        list.map((i) => i.user_id)
      ).catch(() => []);
      setAuditLogs(logs);
    } catch (err: any) {
      showAlert('โหลดข้อมูลไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setLoading(false);
      setLoadingReport(false);
      setRefreshing(false);
    }
  }, [isSuperAdmin, reportPeriod, reportYear, reportMonth]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    loadLiveReport(Boolean(liveReport));
  }, [reportPeriod, reportYear, reportMonth]);

  const activeInvestorsSum = useMemo(
    () =>
      Math.round(
        investors
          .filter((i) => i.is_active)
          .reduce((acc, i) => acc + Number(i.share_percent || 0), 0) * 1000
      ) / 1000,
    [investors]
  );

  const founderNum = Number(founderShareText) || 0;
  const totalAllocatedPercent = Math.round((founderNum + activeInvestorsSum) * 1000) / 1000;
  const remainingPercent = Math.max(0, Math.round((100 - totalAllocatedPercent) * 1000) / 1000);

  const handleSavePolicy = async () => {
    if (savingPolicy) return;
    try {
      setSavingPolicy(true);
      await InvestorDividendService.updateDividendPolicy({
        vat_mode: vatMode,
        vat_rate_percent: Number(vatRateText),
        working_capital_percent: Number(workingCapText),
        dividend_pool_percent: Number(divPoolText),
        enable_legal_reserve: enableLegalReserve,
        legal_reserve_percent: Number(legalReserveText),
        enable_withholding_tax: enableWithholdingTax,
        withholding_tax_percent: Number(whtText),
        founder_share_percent: Number(founderShareText),
        policy_note: policyNote,
        activeInvestorsSum,
      });
      await loadAll();
      showAlert('บันทึกเงื่อนไขปันผลสำเร็จ ✅', 'ระบบอัปเดตสูตรคำนวณปันผลแบบเรียลไทม์เรียบร้อยแล้ว');
    } catch (err: any) {
      showAlert('ไม่สามารถบันทึกเงื่อนไขได้', err?.message || 'กรุณาตรวจสอบตัวเลขสัดส่วนอีกครั้ง');
    } finally {
      setSavingPolicy(false);
    }
  };

  const openCreateModal = () => {
    setEditingInvestor(null);
    setInvName('');
    setInvPhone('');
    setInvEmail('');
    setInvPassword('');
    setInvShareText(remainingPercent > 0 ? String(Math.min(10, remainingPercent)) : '');
    setInvCapitalText('');
    setInvNote('');
    setInvActive(true);
    setInvPermUsage(true);
    setInvPermVerify(false);
    setInvPermComplaints(false);
    setInvScopeMode('all');
    setInvProvinceCodes([]);
    setInvDistrictCodes([]);
    setModalVisible(true);
  };

  const openEditModal = (inv: InvestorShareholderRecord) => {
    const perms = normalizeInvestorDelegatedPermissions(inv.permissions);
    const scope = inv.area_scope;
    const rawMode =
      scope?.mode === 'province' || scope?.mode === 'districts' ? scope.mode : 'all';
    const provCodes =
      scope?.province_codes && scope.province_codes.length > 0
        ? scope.province_codes
        : scope?.province_code
          ? [scope.province_code]
          : [];
    const distCodes = scope?.district_codes ? [...scope.district_codes] : [];
    setEditingInvestor(inv);
    setInvName(inv.full_name);
    setInvPhone(inv.phone);
    setInvEmail(inv.email);
    setInvPassword('');
    setInvShareText(String(inv.share_percent));
    setInvCapitalText(inv.invested_capital_baht > 0 ? String(inv.invested_capital_baht) : '');
    setInvNote(inv.note || '');
    setInvActive(inv.is_active);
    setInvPermUsage(perms['usage.read']);
    setInvPermVerify(perms['users.verify']);
    setInvPermComplaints(perms['complaints.manage']);
    setInvScopeMode(rawMode);
    setInvProvinceCodes(provCodes);
    setInvDistrictCodes(distCodes);
    setModalVisible(true);
  };

  const selectedInvProvinces = useMemo(
    () =>
      invProvinceCodes
        .map((code) => getProvinceByCode(code))
        .filter((p): p is NonNullable<ReturnType<typeof getProvinceByCode>> => Boolean(p)),
    [invProvinceCodes]
  );

  const previewInvScopeLabel = useMemo(() => {
    if (invScopeMode === 'all') return 'ทั้งประเทศ (ทุกโซน)';
    try {
      const scope = buildAreaScopeFromSelection({
        subRole: 'investor',
        mode: invScopeMode,
        provinceCodes: invProvinceCodes,
        districtCodes: invScopeMode === 'districts' ? invDistrictCodes : [],
      });
      return formatAdminAreaScope(scope);
    } catch {
      return 'กรุณาเลือกจังหวัด / อำเภอ';
    }
  }, [invScopeMode, invProvinceCodes, invDistrictCodes]);

  const handleInvToggleProvince = (code: string) => {
    const prov = getProvinceByCode(code);
    if (!prov) return;
    setInvProvinceCodes((prev) => {
      if (prev.includes(code)) {
        const provDistrictSet = new Set(prov.districts.map((d) => d.code));
        setInvDistrictCodes((curr) => curr.filter((dc) => !provDistrictSet.has(dc)));
        return prev.filter((c) => c !== code);
      }
      if (prev.length >= MAX_ADMIN_PROVINCES) {
        showAlert('จำกัดจำนวนจังหวัด', `เลือกได้สูงสุด ${MAX_ADMIN_PROVINCES} จังหวัดต่อบัญชี`);
        return prev;
      }
      const next = [...prev, code];
      if (invScopeMode === 'districts' && prov.districts[0]) {
        setInvDistrictCodes((curr) =>
          curr.includes(prov.districts[0].code) ? curr : [...curr, prov.districts[0].code]
        );
      }
      return next;
    });
  };

  const handleInvToggleDistrict = (dCode: string) => {
    setInvDistrictCodes((prev) =>
      prev.includes(dCode) ? prev.filter((c) => c !== dCode) : [...prev, dCode]
    );
  };

  const handleInvSetDistrictsForProvince = (pCode: string, nextCodes: string[]) => {
    const prov = getProvinceByCode(pCode);
    if (!prov) return;
    const provDistrictSet = new Set(prov.districts.map((d) => d.code));
    setInvDistrictCodes((prev) => [
      ...prev.filter((d) => !provDistrictSet.has(d)),
      ...nextCodes,
    ]);
  };

  const handleSaveInvestor = async () => {
    if (savingInvestor) return;
    const shareNum = Number(invShareText);
    const otherActiveSum = investors
      .filter((i) => i.is_active && i.user_id !== editingInvestor?.user_id)
      .reduce((acc, i) => acc + Number(i.share_percent || 0), 0);

    const shareCheck = validateShareAllocation({
      founderSharePercent: founderNum,
      existingActiveInvestorsSum: otherActiveSum,
      proposedSharePercent: shareNum,
      isActive: invActive,
    });
    if (!shareCheck.valid) {
      showAlert('สัดส่วนหุ้นเกินกำหนด', shareCheck.error || '');
      return;
    }

    let builtAreaScope: AdminAreaScope;
    try {
      builtAreaScope = buildAreaScopeFromSelection({
        subRole: 'investor',
        mode: invScopeMode,
        provinceCodes: invScopeMode === 'all' ? [] : invProvinceCodes,
        districtCodes: invScopeMode === 'districts' ? invDistrictCodes : [],
      });
      validateAdminAreaScope('investor', builtAreaScope);
    } catch (scopeErr: any) {
      showAlert('พื้นที่รับผิดชอบไม่ครบถ้วน', scopeErr?.message || 'กรุณาเลือกจังหวัด/อำเภอให้ถูกต้อง');
      return;
    }

    const delegatedPermissions = normalizeInvestorDelegatedPermissions({
      'investor.read': true,
      'usage.read': invPermUsage,
      'users.verify': invPermVerify,
      'complaints.manage': invPermComplaints,
    });

    try {
      setSavingInvestor(true);
      if (editingInvestor) {
        await InvestorDividendService.updateInvestor({
          targetUserId: editingInvestor.user_id,
          fullName: invName,
          phone: invPhone,
          email: invEmail,
          password: invPassword,
          sharePercent: shareNum,
          investedCapitalBaht: Number(invCapitalText || 0),
          isActive: invActive,
          note: invNote,
          permissions: delegatedPermissions,
          areaScope: builtAreaScope,
        });
        showAlert('อัปเดตผู้ลงทุนสำเร็จ ✅', `แก้ไขข้อมูลและสิทธิ์ของ "${invName}" (${shareNum}%) แล้ว`);
      } else {
        await InvestorDividendService.createInvestor({
          fullName: invName,
          phone: invPhone,
          email: invEmail,
          password: invPassword,
          sharePercent: shareNum,
          investedCapitalBaht: Number(invCapitalText || 0),
          note: invNote,
          permissions: delegatedPermissions,
          areaScope: builtAreaScope,
        });
        showAlert(
          'สร้างบัญชีผู้ลงทุนสำเร็จ ✅',
          `สร้างบัญชีให้ "${invName}" (${shareNum}%) พร้อมตั้งค่าสิทธิ์และพื้นที่รับผิดชอบแล้ว สามารถเข้าแอป DUMRI BACK ได้ทันที`
        );
      }
      setModalVisible(false);
      await loadAll();
    } catch (err: any) {
      showAlert('ไม่สามารถบันทึกบัญชีผู้ลงทุนได้', err?.message || 'กรุณาตรวจสอบข้อมูลอีกครั้ง');
    } finally {
      setSavingInvestor(false);
    }
  };

  const handleToggleInvestor = async (inv: InvestorShareholderRecord) => {
    if (busyUserId === inv.user_id) return;
    try {
      setBusyUserId(inv.user_id);
      await InvestorDividendService.toggleInvestorActive(inv.user_id);
      await loadAll();
    } catch (err: any) {
      showAlert('เปลี่ยนสถานะไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteInvestor = (inv: InvestorShareholderRecord) => {
    if (busyUserId === inv.user_id) return;
    const runDelete = async () => {
      try {
        setBusyUserId(inv.user_id);
        await InvestorDividendService.deleteInvestor(inv.user_id);
        await loadAll();
        showAlert('ลบบัญชีผู้ลงทุนแล้ว 🗑️', `ลบบัญชี "${inv.full_name}" และคืนหุ้น ${inv.share_percent}% แล้ว`);
      } catch (err: any) {
        showAlert('ลบบัญชีไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
      } finally {
        setBusyUserId(null);
      }
    };

    const msg = `ต้องการลบบัญชีผู้ลงทุน "${inv.full_name}" (${inv.share_percent}%) ถาวรหรือไม่?`;
    showAlert('ยืนยันการลบบัญชีผู้ลงทุน', msg, [
      { text: 'ยกเลิก', style: 'cancel' },
      { text: 'ลบถาวร', style: 'destructive', onPress: () => runDelete() },
    ]);
  };

  if (!isSuperAdmin) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace(getDefaultAdminRoute(adminAccess) as any);
              }
            }}
          >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>ผู้ลงทุน & เงื่อนไขปันผล</Text>
        </View>
        <View style={styles.centerBox}>
          <Text style={styles.deniedText}>สงวนสิทธิ์เฉพาะ Super Admin (เจ้าของระบบ) เท่านั้น</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace(getDefaultAdminRoute(adminAccess) as any);
            }
          }}
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>รายงานผู้ถือหุ้น</Text>
          <Text style={styles.headerSub}>สรุปรายรับ-รายจ่ายเรียลไทม์, สัดส่วนหุ้น และบัญชีผู้ลงทุน</Text>
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={() => {
            setRefreshing(true);
            loadAll();
          }}
        >
          <WhiteRefreshIcon size={16} color="#0F172A" />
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
              loadAll();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#FACC15" />
          </View>
        ) : (
          <>
            {/* Card 0: Real-time Executive Shareholder Report */}
            <View style={styles.card}>
              <View style={styles.reportHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>📊 รายงานรายรับ-รายจ่าย & ปันผลผู้ถือหุ้น (เรียลไทม์)</Text>
                  <Text style={styles.cardSub}>
                    คำนวณจากยอดขายจริงหลัง VAT หักรายจ่ายระบบ (รวมเงินเดือนพนักงาน) และปันผลตามสัดส่วนหุ้นอัตโนมัติ
                  </Text>
                </View>
                <View style={styles.liveChip}>
                  <View style={styles.liveDot} />
                  <Text style={styles.liveChipText}>เรียลไทม์</Text>
                </View>
              </View>

              <InvestorPeriodBar
                period={reportPeriod}
                year={reportYear}
                month={reportMonth}
                onChangePeriod={setReportPeriod}
                onChangeYear={setReportYear}
                onChangeMonth={setReportMonth}
              />

              {loadingReport && !liveReport ? (
                <View style={{ paddingVertical: 18, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color="#FACC15" />
                </View>
              ) : liveReport ? (
                (() => {
                  const repSum = liveReport.summary;
                  const repPol = liveReport.policy;
                  const activeInvestorsList = investors.filter((i) => i.is_active);
                  const shareholderRows: Array<{
                    key: string;
                    name: string;
                    sharePercent: number;
                    isFounder: boolean;
                    userId?: number;
                  }> = [
                    {
                      key: 'founder',
                      name: 'ผู้ก่อตั้ง (Super Admin)',
                      sharePercent: founderNum,
                      isFounder: true,
                    },
                    ...activeInvestorsList.map((inv) => ({
                      key: `inv-${inv.user_id}`,
                      name: inv.full_name,
                      sharePercent: Number(inv.share_percent || 0),
                      isFounder: false,
                      userId: inv.user_id,
                    })),
                  ];

                  return (
                    <>
                      <View style={styles.reportKpiGrid}>
                        <View style={styles.reportKpiBox}>
                          <Text style={styles.reportKpiLabel}>🟢 รายรับแพลตฟอร์ม</Text>
                          <Text style={styles.reportKpiVal}>
                            {formatBaht(repSum.gross_revenue)}
                          </Text>
                          <Text style={styles.reportKpiSub}>
                            หลังแยก VAT: {formatBaht(repSum.revenue_ex_vat)}
                          </Text>
                        </View>

                        <TouchableOpacity
                          style={[styles.reportKpiBox, styles.reportKpiBoxExpense]}
                          onPress={() => router.push('/(admin)/verify?tab=expenses' as any)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.reportKpiLabel}>👔 รายจ่ายระบบรวมเงินเดือน</Text>
                          <Text style={[styles.reportKpiVal, { color: '#DC2626' }]}>
                            -{formatBaht(repSum.operating_expenses)}
                          </Text>
                          <Text style={[styles.reportKpiSub, { color: '#B45309', fontWeight: '800' }]}>
                            + เพิ่มเงินเดือน / รายจ่าย ›
                          </Text>
                        </TouchableOpacity>

                        <View style={styles.reportKpiBox}>
                          <Text style={styles.reportKpiLabel}>⚖️ กำไรสุทธิหลังหักรายจ่าย</Text>
                          <Text
                            style={[
                              styles.reportKpiVal,
                              {
                                color:
                                  repSum.net_profit_before_reserve < 0 ? '#DC2626' : '#047857',
                              },
                            ]}
                          >
                            {formatBaht(repSum.net_profit_before_reserve)}
                          </Text>
                          <Text style={styles.reportKpiSub}>
                            หมุนเวียน {repPol.working_capital_percent}%:{' '}
                            {formatBaht(repSum.working_capital_amount)}
                          </Text>
                        </View>

                        <View style={[styles.reportKpiBox, styles.reportKpiBoxNavy]}>
                          <Text style={styles.reportKpiLabelGold}>
                            💎 กองปันผลรวม ({repPol.dividend_pool_percent}%)
                          </Text>
                          <Text style={styles.reportKpiValGold}>
                            {formatBaht(repSum.dividend_pool_amount)}
                          </Text>
                          <Text style={styles.reportKpiSubGold}>
                            {repSum.orders_count} ออเดอร์สำเร็จ
                          </Text>
                        </View>
                      </View>

                      {/* Operating expense breakdown including staff_salary */}
                      {liveReport.expense_by_category.length > 0 ? (
                        <View style={styles.expBreakdownBox}>
                          <Text style={styles.expBreakdownTitle}>
                            หมวดรายจ่ายระบบที่หักคำนวณช่วงนี้:
                          </Text>
                          {liveReport.expense_by_category.map((cat) => {
                            const meta = getExpenseCategoryMeta(cat.category);
                            return (
                              <View key={cat.category} style={styles.expBreakdownRow}>
                                <Text style={styles.expBreakdownLabel}>
                                  {meta.icon} {meta.shortLabel} ({cat.items_count} รายการ)
                                </Text>
                                <Text style={styles.expBreakdownAmt}>
                                  -{formatBaht(cat.total_amount)}
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      ) : (
                        <Text style={styles.expEmptyHint}>
                          💡 ยังไม่มีรายจ่ายระบบหรือเงินเดือนพนักงานในช่วงเวลานี้ — หากเพิ่มรายการในแท็บ &quot;ตรวจ &amp; โอน&quot; ระบบจะนำมาหักคำนวณอัตโนมัติทันที
                        </Text>
                      )}

                      {/* Live Per-Shareholder Dividend Table */}
                      <View style={styles.shareholderTable}>
                        <Text style={styles.shareholderTableTitle}>
                          ตารางสรุปปันผลตามสัดส่วนผู้ถือหุ้น (Real-time)
                        </Text>
                        {shareholderRows.map((row) => {
                          const wf = calculateDividendWaterfall({
                            grossRevenue: repSum.gross_revenue,
                            operatingExpenses: repSum.operating_expenses,
                            vatMode: repPol.vat_mode,
                            vatRatePercent: repPol.vat_rate_percent,
                            workingCapitalPercent: repPol.working_capital_percent,
                            dividendPoolPercent: repPol.dividend_pool_percent,
                            enableLegalReserve: repPol.enable_legal_reserve,
                            legalReservePercent: repPol.legal_reserve_percent,
                            enableWithholdingTax: repPol.enable_withholding_tax,
                            withholdingTaxPercent: repPol.withholding_tax_percent,
                            sharePercent: row.sharePercent,
                          });
                          return (
                            <TouchableOpacity
                              key={row.key}
                              style={styles.shareholderRow}
                              activeOpacity={0.78}
                              onPress={() =>
                                router.push(
                                  (row.userId
                                    ? `/(admin)/investor?previewUserId=${row.userId}`
                                    : '/(admin)/investor') as any
                                )
                              }
                            >
                              <View style={{ flex: 1 }}>
                                <Text style={styles.shareholderName}>{row.name}</Text>
                                <Text style={styles.shareholderMeta}>
                                  ถือหุ้น {row.sharePercent}% • ก่อนภาษี{' '}
                                  {formatBaht(wf.investorGrossDividend)}
                                  {repPol.enable_withholding_tax
                                    ? ` (หัก ณ ที่จ่าย ${formatBaht(wf.investorWhtAmount)})`
                                    : ''}
                                </Text>
                              </View>
                              <View style={{ alignItems: 'flex-end' }}>
                                <Text style={styles.shareholderNet}>
                                  {formatBaht(wf.investorNetDividend)}
                                </Text>
                                <Text style={styles.shareholderPreviewLink}>ดูมุมมอง ›</Text>
                              </View>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <View style={styles.reportQuickNavRow}>
                        <TouchableOpacity
                          style={styles.reportQuickNavBtn}
                          onPress={() => router.push('/(admin)/investor' as any)}
                        >
                          <Text style={styles.reportQuickNavText}>ปันผลของฉัน ›</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.reportQuickNavBtn}
                          onPress={() => router.push('/(admin)/investor-daily' as any)}
                        >
                          <Text style={styles.reportQuickNavText}>รายได้รายวัน ›</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.reportQuickNavBtn}
                          onPress={() => router.push('/(admin)/investor-summary' as any)}
                        >
                          <Text style={styles.reportQuickNavText}>รายรับ-รายจ่าย ›</Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  );
                })()
              ) : (
                <Text style={styles.expEmptyHint}>
                  ไม่สามารถโหลดตัวเลขสรุปช่วงเวลานี้ได้ ลองลากลงเพื่อรีเฟรชอีกครั้งครับ
                </Text>
              )}
            </View>

            {/* Card 1: Company Dividend Policy Settings */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>⚙️ ตั้งค่าเงื่อนไขปันผลบริษัท (Real-time Formula)</Text>
              <Text style={styles.cardSub}>
                ปรับเงื่อนไขได้ตลอดเวลา ระบบจะคำนวณยอดปันผลของหุ้นส่วนทุกคนตามสูตรนี้ทันที
              </Text>

              <Text style={styles.fieldLabel}>รูปแบบแยกภาษี VAT</Text>
              <View style={styles.pillRow}>
                {[
                  { key: 'inclusive' as const, label: 'แยก VAT ในตัว (÷ 1.07)' },
                  { key: 'exclusive' as const, label: 'หัก VAT ตรง' },
                ].map((opt) => {
                  const active = vatMode === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[styles.pillBtn, active && styles.pillBtnActive]}
                      onPress={() => setVatMode(opt.key)}
                    >
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.twoColRow}>
                <View style={styles.halfCol}>
                  <Text style={styles.fieldLabel}>อัตรา VAT (%)</Text>
                  <TextInput
                    style={styles.input}
                    value={vatRateText}
                    onChangeText={setVatRateText}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={styles.halfCol}>
                  <Text style={styles.fieldLabel}>% หุ้นผู้ก่อตั้ง (ส่วนของท่าน)</Text>
                  <TextInput
                    style={styles.input}
                    value={founderShareText}
                    onChangeText={setFounderShareText}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>

              <View style={styles.twoColRow}>
                <View style={styles.halfCol}>
                  <Text style={styles.fieldLabel}>เงินหมุนเวียนบริษัท (%)</Text>
                  <TextInput
                    style={styles.input}
                    value={workingCapText}
                    onChangeText={setWorkingCapText}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={styles.halfCol}>
                  <Text style={styles.fieldLabel}>กองเงินปันผล (%)</Text>
                  <TextInput
                    style={styles.input}
                    value={divPoolText}
                    onChangeText={setDivPoolText}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>

              {/* Legal reserve switch */}
              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchTitle}>หักเงินสำรองตามกฎหมาย</Text>
                  <Text style={styles.switchSub}>กันสำรองก่อนแบ่งกองปันผล (ค่าเริ่มต้น 5% ตาม ป.พ.พ.)</Text>
                </View>
                <DumriSwitch value={enableLegalReserve} onValueChange={setEnableLegalReserve} />
              </View>
              {enableLegalReserve && (
                <View style={styles.inlinePercentRow}>
                  <Text style={styles.fieldLabel}>อัตราสำรองตามกฎหมาย (%):</Text>
                  <TextInput
                    style={[styles.input, { width: 90, textAlign: 'center' }]}
                    value={legalReserveText}
                    onChangeText={setLegalReserveText}
                    keyboardType="decimal-pad"
                  />
                </View>
              )}

              {/* WHT 10% switch */}
              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchTitle}>หักภาษี ณ ที่จ่ายเงินปันผล</Text>
                  <Text style={styles.switchSub}>แสดงยอดปันผลสุทธิหลังหักภาษีตามกฎหมาย (ค่าเริ่มต้น 10%)</Text>
                </View>
                <DumriSwitch value={enableWithholdingTax} onValueChange={setEnableWithholdingTax} />
              </View>
              {enableWithholdingTax && (
                <View style={styles.inlinePercentRow}>
                  <Text style={styles.fieldLabel}>อัตราภาษี ณ ที่จ่ายปันผล (%):</Text>
                  <TextInput
                    style={[styles.input, { width: 90, textAlign: 'center' }]}
                    value={whtText}
                    onChangeText={setWhtText}
                    keyboardType="decimal-pad"
                  />
                </View>
              )}

              <Text style={styles.fieldLabel}>หมายเหตุที่แสดงในหน้าผู้ลงทุน</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                value={policyNote}
                onChangeText={setPolicyNote}
                multiline
              />

              <TouchableOpacity
                style={styles.savePolicyBtn}
                onPress={handleSavePolicy}
                disabled={savingPolicy}
                activeOpacity={0.85}
              >
                {savingPolicy ? (
                  <ActivityIndicator size="small" color="#0F172A" />
                ) : (
                  <Text style={styles.savePolicyBtnText}>💾 บันทึกเงื่อนไขปันผล</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Card 2: Share Cap Overview + Investor List */}
            <View style={styles.card}>
              <View style={styles.listHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>👥 สัดส่วนหุ้น & บัญชีผู้ลงทุน</Text>
                  <Text style={styles.cardSub}>
                    ผู้ก่อตั้ง {founderNum}% + ผู้ลงทุนที่เปิดใช้งาน {activeInvestorsSum}% ={' '}
                    <Text style={{ fontWeight: '900', color: totalAllocatedPercent > 100 ? '#DC2626' : '#0F172A' }}>
                      {totalAllocatedPercent}% / 100%
                    </Text>{' '}
                    (คงเหลือ {remainingPercent}%)
                  </Text>
                </View>
                <TouchableOpacity style={styles.addBtn} onPress={openCreateModal} activeOpacity={0.85}>
                  <Text style={styles.addBtnText}>+ สร้างบัญชีผู้ลงทุน</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.capTrack}>
                <View
                  style={[
                    styles.capFillFounder,
                    { width: `${Math.min(100, Math.max(0, founderNum))}%` as any },
                  ]}
                />
                <View
                  style={[
                    styles.capFillInvestors,
                    {
                      width: `${Math.min(100 - Math.min(100, founderNum), Math.max(0, activeInvestorsSum))}%` as any,
                    },
                  ]}
                />
              </View>

              <TouchableOpacity
                style={styles.previewFounderBtn}
                onPress={() => router.push('/(admin)/investor' as any)}
                activeOpacity={0.8}
              >
                <Text style={styles.previewFounderBtnText}>
                  👁️ ดูตัวอย่างหน้าปันผลส่วนผู้ก่อตั้ง ({founderNum}%)
                </Text>
              </TouchableOpacity>

              {investors.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>ยังไม่มีบัญชีผู้ลงทุนในระบบ</Text>
                  <Text style={styles.emptySub}>
                    กดปุ่ม &quot;+ สร้างบัญชีผู้ลงทุน&quot; เพื่อกำหนด % หุ้นและอีเมล/รหัสผ่านให้หุ้นส่วนเข้าดูยอดปันผลแบบเรียลไทม์
                  </Text>
                </View>
              ) : (
                investors.map((inv) => {
                  const isBusy = busyUserId === inv.user_id;
                  return (
                    <View
                      key={inv.user_id}
                      style={[styles.invCard, !inv.is_active && styles.invCardSuspended]}
                    >
                      <View style={styles.invTopRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.invName}>{inv.full_name}</Text>
                          <Text style={styles.invMeta}>
                            📧 {inv.email} • 📞 {inv.phone}
                          </Text>
                          {inv.invested_capital_baht > 0 && (
                            <Text style={styles.invMeta}>
                              ทุนที่ลง: {formatBaht(inv.invested_capital_baht)}
                            </Text>
                          )}
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 4 }}>
                          <View style={styles.invSharePill}>
                            <Text style={styles.invShareText}>หุ้น {inv.share_percent}%</Text>
                          </View>
                          <Text
                            style={[
                              styles.invStatusText,
                              { color: inv.is_active ? '#047857' : '#DC2626' },
                            ]}
                          >
                            {inv.is_active ? '● เปิดใช้งาน' : '● ระงับชั่วคราว'}
                          </Text>
                        </View>
                      </View>

                      {inv.note ? <Text style={styles.invNote}>หมายเหตุ: {inv.note}</Text> : null}

                      {/* Active Delegated Permission & Zone Scope Pills */}
                      {(() => {
                        const p = normalizeInvestorDelegatedPermissions(inv.permissions);
                        const scopeLabel =
                          !inv.area_scope || inv.area_scope.mode === 'all'
                            ? '🇹🇭 ทั้งประเทศ'
                            : `📍 ${formatAdminAreaScope(inv.area_scope)}`;
                        return (
                          <View style={styles.permPillRow}>
                            {p['usage.read'] && (
                              <View style={[styles.permPill, styles.permPillBlue]}>
                                <Text style={[styles.permPillText, styles.permPillBlueText]}>
                                  📊 คนใช้ 3 แอป
                                </Text>
                              </View>
                            )}
                            {p['users.verify'] && (
                              <View style={[styles.permPill, styles.permPillGreen]}>
                                <Text style={[styles.permPillText, styles.permPillGreenText]}>
                                  ✅ ตรวจอนุมัติ
                                </Text>
                              </View>
                            )}
                            {p['complaints.manage'] && (
                              <View style={[styles.permPill, styles.permPillRed]}>
                                <Text style={[styles.permPillText, styles.permPillRedText]}>
                                  🎧 ร้องเรียน
                                </Text>
                              </View>
                            )}
                            <View style={[styles.permPill, styles.permPillSlate]}>
                              <Text style={[styles.permPillText, styles.permPillSlateText]}>
                                {scopeLabel}
                              </Text>
                            </View>
                          </View>
                        );
                      })()}

                      <View style={styles.invActionRow}>
                        <TouchableOpacity
                          style={styles.actPreview}
                          onPress={() =>
                            router.push(`/(admin)/investor?previewUserId=${inv.user_id}` as any)
                          }
                          disabled={isBusy}
                        >
                          <Text style={styles.actPreviewText}>👁️ ดูมุมมอง</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actEdit}
                          onPress={() => openEditModal(inv)}
                          disabled={isBusy}
                        >
                          <Text style={styles.actEditText}>✏️ แก้ไข</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actToggle}
                          onPress={() => handleToggleInvestor(inv)}
                          disabled={isBusy}
                        >
                          <Text style={styles.actToggleText}>
                            {inv.is_active ? '⏸️ ระงับ' : '▶️ เปิด'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actDelete}
                          onPress={() => handleDeleteInvestor(inv)}
                          disabled={isBusy}
                        >
                          <Text style={styles.actDeleteText}>🗑️ ลบ</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </View>

            {/* Card 3: Permission Change Audit Log */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>📜 ประวัติการปรับสิทธิ์ผู้ถือหุ้น (Audit Log)</Text>
              <Text style={styles.cardSub}>
                บันทึกทุกครั้งที่ Super Admin เปิด-ปิดสิทธิ์หรือปรับพื้นที่รับผิดชอบของผู้ถือหุ้นจากฐานข้อมูลจริง
              </Text>
              {auditLogs.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptySub}>ยังไม่มีประวัติการปรับสิทธิ์ผู้ถือหุ้นในระบบ</Text>
                </View>
              ) : (
                auditLogs.slice(0, 15).map((log) => {
                  const ts = log.created_at
                    ? new Date(log.created_at).toLocaleString('th-TH', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })
                    : '-';
                  let newPerms = log.new_permissions as Record<string, any> | null | undefined;
                  if (!newPerms && typeof log.new_summary === 'string' && log.new_summary.trim().startsWith('{')) {
                    try {
                      newPerms = JSON.parse(log.new_summary);
                    } catch {
                      newPerms = null;
                    }
                  }
                  const permSummary = newPerms
                    ? [
                        newPerms['usage.read'] !== false ? 'คนใช้ 3 แอป' : null,
                        newPerms['users.verify'] === true ? 'ตรวจอนุมัติ' : null,
                        newPerms['complaints.manage'] === true ? 'ร้องเรียน' : null,
                      ]
                        .filter(Boolean)
                        .join(', ') || 'ดูปันผลอย่างเดียว'
                    : log.new_summary || '-';
                  return (
                    <View key={log.id} style={styles.auditRow}>
                      <View style={styles.auditTopRow}>
                        <Text style={styles.auditActor}>
                          {log.actor_name} → {log.target_name || `ID #${log.target_user_id}`}
                        </Text>
                        <Text style={styles.auditTime}>{ts}</Text>
                      </View>
                      <Text style={styles.auditDetail}>
                        {log.action} • สิทธิ์ใหม่: {permSummary}
                      </Text>
                    </View>
                  );
                })
              )}
            </View>
          </>
        )}
      </ScrollView>

      {/* Create / Edit Investor Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setModalVisible(false)} />
          <View
            style={[
              styles.modalCard,
              { maxHeight: Math.max(460, Math.round(winHeight * 0.9)) },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingInvestor ? '✏️ แก้ไขบัญชีผู้ลงทุน' : '➕ สร้างบัญชีผู้ลงทุนใหม่'}
              </Text>
              <TouchableOpacity style={styles.closeBtn} onPress={() => setModalVisible(false)}>
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              style={{ flexGrow: 0 }}
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.fieldLabel}>ชื่อ-นามสกุลผู้ลงทุน *</Text>
              <TextInput
                style={styles.input}
                value={invName}
                onChangeText={setInvName}
                placeholder="เช่น หุ้นส่วนคนที่ 1"
                placeholderTextColor="#94A3B8"
              />

              <View style={styles.twoColRow}>
                <View style={styles.halfCol}>
                  <Text style={styles.fieldLabel}>เบอร์โทรศัพท์ (9-10 หลัก) *</Text>
                  <TextInput
                    style={styles.input}
                    value={invPhone}
                    onChangeText={setInvPhone}
                    keyboardType="phone-pad"
                    placeholder="0812345678"
                    placeholderTextColor="#94A3B8"
                  />
                </View>
                <View style={styles.halfCol}>
                  <Text style={styles.fieldLabel}>สัดส่วนหุ้น (%) *</Text>
                  <TextInput
                    style={styles.input}
                    value={invShareText}
                    onChangeText={setInvShareText}
                    keyboardType="decimal-pad"
                    placeholder="เช่น 30"
                    placeholderTextColor="#94A3B8"
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>อีเมลเข้าสู่ระบบ DUMRI BACK *</Text>
              <TextInput
                style={styles.input}
                value={invEmail}
                onChangeText={setInvEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                placeholder="investor1@dumri.app"
                placeholderTextColor="#94A3B8"
              />

              <Text style={styles.fieldLabel}>
                รหัสผ่านเข้าสู่ระบบ (อย่างน้อย 6 ตัว{editingInvestor ? ' — เว้นว่างถ้าไม่เปลี่ยน' : ' *'})
              </Text>
              <TextInput
                style={styles.input}
                value={invPassword}
                onChangeText={setInvPassword}
                secureTextEntry
                placeholder={editingInvestor ? '•••••• (เว้นว่างหากใช้รหัสเดิม)' : 'อย่างน้อย 6 ตัวอักษร'}
                placeholderTextColor="#94A3B8"
              />

              <Text style={styles.fieldLabel}>ยอดเงินลงทุนตั้งต้น (บาท — ไม่บังคับ)</Text>
              <TextInput
                style={styles.input}
                value={invCapitalText}
                onChangeText={setInvCapitalText}
                keyboardType="decimal-pad"
                placeholder="0.00"
                placeholderTextColor="#94A3B8"
              />

              <Text style={styles.fieldLabel}>หมายเหตุ</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                value={invNote}
                onChangeText={setInvNote}
                placeholder="รายละเอียดสัญญาหรือวันที่เข้าลงทุน..."
                placeholderTextColor="#94A3B8"
                multiline
              />

              {/* Delegated Permissions & Zone Scope Section */}
              <View style={styles.delegationSection}>
                <Text style={styles.delegationTitle}>🔐 สิทธิ์หน้าที่ & พื้นที่รับผิดชอบ</Text>
                <Text style={styles.delegationSub}>
                  ผู้ถือหุ้นจะเข้าถึงได้เฉพาะหน้าที่ที่เปิดสวิตช์ด้านล่าง (ไม่สามารถดูยอดถอนเงิน สลิป รายจ่ายระบบ หรือตั้งค่าแอดมินได้เด็ดขาด)
                </Text>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={styles.switchTitle}>📊 ดูรายงานคนเข้าใช้งาน 3 แอป</Text>
                    <Text style={styles.switchSub}>ค่าเริ่มต้น: เปิด (ดูรายวัน/เดือน/ปี แยกลูกค้า ไรเดอร์ ร้านค้า)</Text>
                  </View>
                  <DumriSwitch value={invPermUsage} onValueChange={setInvPermUsage} />
                </View>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={styles.switchTitle}>✅ ตรวจอนุมัติการสมัครร้านค้า & ไรเดอร์</Text>
                    <Text style={styles.switchSub}>ค่าเริ่มต้น: ปิด (เปิดแล้วขึ้นแท็บตรวจอนุมัติ — ไม่เห็นถอนเงิน/สลิป/รายจ่าย)</Text>
                  </View>
                  <DumriSwitch value={invPermVerify} onValueChange={setInvPermVerify} />
                </View>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={styles.switchTitle}>🎧 ช่วยจัดการเรื่องร้องเรียน</Text>
                    <Text style={styles.switchSub}>ค่าเริ่มต้น: ปิด (เผื่อมอบหมายให้หุ้นส่วนช่วยประสานงานลูกค้า)</Text>
                  </View>
                  <DumriSwitch value={invPermComplaints} onValueChange={setInvPermComplaints} />
                </View>

                <Text style={styles.fieldLabel}>พื้นที่รับผิดชอบ (สำหรับงานตรวจอนุมัติ / ร้องเรียน)</Text>
                <View style={styles.pillRow}>
                  <TouchableOpacity
                    style={[styles.pillBtn, invScopeMode === 'all' && styles.pillBtnActive]}
                    onPress={() => {
                      setInvScopeMode('all');
                      setInvProvinceCodes([]);
                      setInvDistrictCodes([]);
                    }}
                  >
                    <Text style={[styles.pillText, invScopeMode === 'all' && styles.pillTextActive]}>
                      ทั้งประเทศ
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.pillBtn, invScopeMode === 'province' && styles.pillBtnActive]}
                    onPress={() => {
                      setInvScopeMode('province');
                      setInvDistrictCodes([]);
                    }}
                  >
                    <Text style={[styles.pillText, invScopeMode === 'province' && styles.pillTextActive]}>
                      รายจังหวัด
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.pillBtn, invScopeMode === 'districts' && styles.pillBtnActive]}
                    onPress={() => setInvScopeMode('districts')}
                  >
                    <Text style={[styles.pillText, invScopeMode === 'districts' && styles.pillTextActive]}>
                      รายอำเภอ
                    </Text>
                  </TouchableOpacity>
                </View>

                {invScopeMode !== 'all' && (
                  <View style={{ gap: 8, marginTop: 4 }}>
                    <ProvinceMultiSelectDropdown
                      inlineMode
                      selectedCodes={invProvinceCodes}
                      maxProvinces={MAX_ADMIN_PROVINCES}
                      onToggleProvince={handleInvToggleProvince}
                      label={`เลือกจังหวัด (สูงสุด ${MAX_ADMIN_PROVINCES} จังหวัด)`}
                    />
                    {invScopeMode === 'districts' &&
                      selectedInvProvinces.map((prov) => (
                        <DistrictMultiSelectDropdown
                          inlineMode
                          key={prov.code}
                          provinceCode={prov.code}
                          selectedDistrictCodes={invDistrictCodes}
                          onToggleDistrict={handleInvToggleDistrict}
                          onSetDistrictsForProvince={handleInvSetDistrictsForProvince}
                        />
                      ))}
                  </View>
                )}

                <View style={styles.scopePreviewBox}>
                  <Text style={styles.scopePreviewText}>
                    📍 ขอบเขตปัจจุบัน: {previewInvScopeLabel}
                  </Text>
                </View>
              </View>
            </ScrollView>

            <View style={[styles.modalFooter, { paddingBottom: safeBottom }]}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setModalVisible(false)}
                disabled={savingInvestor}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveModalBtn}
                onPress={handleSaveInvestor}
                disabled={savingInvestor}
              >
                {savingInvestor ? (
                  <ActivityIndicator size="small" color="#0F172A" />
                ) : (
                  <Text style={styles.saveModalBtnText}>
                    {editingInvestor ? 'บันทึกการแก้ไข' : 'สร้างบัญชีผู้ลงทุน'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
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
  backText: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '900',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 16.5,
    fontWeight: '900',
  },
  headerSub: {
    color: '#64748B',
    fontSize: 11.5,
  },
  refreshBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 32,
    gap: 14,
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  deniedText: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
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
  cardSub: {
    color: '#64748B',
    fontSize: 12,
    lineHeight: 17,
  },
  fieldLabel: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
    marginTop: 2,
  },
  pillRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pillBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  pillBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  pillText: {
    color: '#334155',
    fontSize: 12.5,
    fontWeight: '700',
  },
  pillTextActive: {
    color: '#FACC15',
    fontWeight: '900',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  halfCol: {
    flex: 1,
    gap: 4,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#0F172A',
    fontSize: 14,
  },
  textArea: {
    minHeight: 68,
    textAlignVertical: 'top',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  switchTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  switchSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  inlinePercentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  savePolicyBtn: {
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#EAB308',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  savePolicyBtnText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '900',
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  addBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  addBtnText: {
    color: '#FACC15',
    fontSize: 12.5,
    fontWeight: '900',
  },
  capTrack: {
    height: 10,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    flexDirection: 'row',
    overflow: 'hidden',
  },
  capFillFounder: {
    height: '100%',
    backgroundColor: '#0F172A',
  },
  capFillInvestors: {
    height: '100%',
    backgroundColor: '#FACC15',
  },
  previewFounderBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  previewFounderBtnText: {
    color: '#1E40AF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  emptyBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    gap: 4,
  },
  emptyTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  emptySub: {
    color: '#64748B',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  invCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  invCardSuspended: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    opacity: 0.85,
  },
  invTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  invName: {
    color: '#0F172A',
    fontSize: 14.5,
    fontWeight: '900',
  },
  invMeta: {
    color: '#475569',
    fontSize: 12,
    marginTop: 2,
  },
  invSharePill: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  invShareText: {
    color: '#854D0E',
    fontSize: 12,
    fontWeight: '900',
  },
  invStatusText: {
    fontSize: 11,
    fontWeight: '800',
  },
  invNote: {
    color: '#475569',
    fontSize: 11.5,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  invActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  actPreview: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  actPreviewText: {
    color: '#1D4ED8',
    fontSize: 11.5,
    fontWeight: '800',
  },
  actEdit: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  actEditText: {
    color: '#0F172A',
    fontSize: 11.5,
    fontWeight: '800',
  },
  actToggle: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  actToggleText: {
    color: '#334155',
    fontSize: 11.5,
    fontWeight: '800',
  },
  actDelete: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  actDeleteText: {
    color: '#DC2626',
    fontSize: 11.5,
    fontWeight: '800',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  modalScrollContent: {
    padding: 18,
    gap: 10,
  },
  modalFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#334155',
    fontSize: 14,
    fontWeight: '800',
  },
  saveModalBtn: {
    flex: 2,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#EAB308',
    alignItems: 'center',
  },
  saveModalBtnText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '900',
  },
  reportHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  liveChipText: {
    color: '#047857',
    fontSize: 11,
    fontWeight: '800',
  },
  reportKpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  reportKpiBox: {
    width: '48.5%',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 11,
    gap: 3,
  },
  reportKpiBoxExpense: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  reportKpiBoxNavy: {
    backgroundColor: '#FFF8E1',
    borderColor: '#F5B800',
    borderTopWidth: 3,
    borderTopColor: '#F5B800',
  },
  reportKpiLabel: {
    color: '#52524C',
    fontSize: 11,
    fontWeight: '800',
  },
  reportKpiVal: {
    color: '#0A0A0A',
    fontSize: 16,
    fontWeight: '900',
  },
  reportKpiSub: {
    color: '#52524C',
    fontSize: 10.5,
  },
  reportKpiLabelGold: {
    color: '#0A0A0A',
    fontSize: 11,
    fontWeight: '800',
  },
  reportKpiValGold: {
    color: '#9A6B00',
    fontSize: 16,
    fontWeight: '900',
  },
  reportKpiSubGold: {
    color: '#52524C',
    fontSize: 10.5,
  },
  expBreakdownBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  expBreakdownTitle: {
    color: '#334155',
    fontSize: 11.5,
    fontWeight: '800',
  },
  expBreakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  expBreakdownLabel: {
    color: '#475569',
    fontSize: 11.5,
    fontWeight: '600',
  },
  expBreakdownAmt: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '800',
  },
  expEmptyHint: {
    color: '#64748B',
    fontSize: 11.5,
    lineHeight: 16,
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  shareholderTable: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    overflow: 'hidden',
  },
  shareholderTableTitle: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#0F172A',
    fontSize: 12.5,
    fontWeight: '900',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  shareholderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
    gap: 8,
  },
  shareholderName: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  shareholderMeta: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  shareholderNet: {
    color: '#047857',
    fontSize: 14,
    fontWeight: '900',
  },
  shareholderPreviewLink: {
    color: '#1D4ED8',
    fontSize: 10.5,
    fontWeight: '800',
    marginTop: 1,
  },
  reportQuickNavRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  reportQuickNavBtn: {
    flex: 1,
    minWidth: 96,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  reportQuickNavText: {
    color: '#854D0E',
    fontSize: 11.5,
    fontWeight: '900',
  },
  permPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  permPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  permPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  permPillBlue: {
    backgroundColor: '#DBEAFE',
    borderColor: '#93C5FD',
  },
  permPillBlueText: {
    color: '#1D4ED8',
  },
  permPillGreen: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  permPillGreenText: {
    color: '#047857',
  },
  permPillRed: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  permPillRedText: {
    color: '#B91C1C',
  },
  permPillSlate: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  permPillSlateText: {
    color: '#334155',
  },
  delegationSection: {
    marginTop: 8,
    padding: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    gap: 8,
  },
  delegationTitle: {
    color: '#0F172A',
    fontSize: 13.5,
    fontWeight: '900',
  },
  delegationSub: {
    color: '#64748B',
    fontSize: 11.5,
    lineHeight: 16,
  },
  scopePreviewBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  scopePreviewText: {
    color: '#1E40AF',
    fontSize: 12,
    fontWeight: '800',
  },
  auditRow: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  auditTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  auditActor: {
    flex: 1,
    color: '#0F172A',
    fontSize: 12.5,
    fontWeight: '800',
  },
  auditTime: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
  },
  auditDetail: {
    color: '#475569',
    fontSize: 11.5,
    lineHeight: 16,
  },
});
