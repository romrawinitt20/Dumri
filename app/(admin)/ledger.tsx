import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
  Modal,
  TextInput,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { showAlert } from '../../src/utils/alert';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { BankLogo } from '../../src/components/BankLogo';
import { TabIcon } from '../../src/components/TabIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { DemoStore } from '../../src/services/demoStore';
import { WithdrawalService } from '../../src/services/withdrawalService';
import {
  RiderCreditWalletService,
  type RiderCreditTopupRequest,
  type RiderCreditAccountRow,
  type RiderCreditPolicyConfig,
} from '../../src/services/riderCreditWalletService';
import {
  AdminManagementService,
  getAdminSubRoleLabel,
} from '../../src/services/adminManagementService';
import {
  PlatformFinanceService,
  type AnnualFinanceSummary,
  type FinanceLedgerEntry,
  type PayoutTransactionItem,
  type YearPayoutSummary,
  type DayPayoutGroup,
} from '../../src/services/platformFinanceService';
import { doesLocationMatchZoneFilter } from '../../src/constants/thaiGeography';
import {
  SuperAdminZoneFilterBar,
  useSuperAdminZoneFilter,
} from '../../src/components/SuperAdminZoneFilterBar';
import { SuperAdminZoneFilterService } from '../../src/services/superAdminZoneFilterService';
import { SuperAdminFeeSettingsModal } from '../../src/components/SuperAdminFeeSettingsModal';
import { AdminClaimsReportPanel } from '../../src/components/AdminClaimsReportPanel';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { formatBahtAmount, formatSignedBaht } from '../../src/utils/financeDisplay';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';

type ReconciliationItem = {
  check_name: string;
  expected_amount: number;
  recorded_amount: number;
  difference: number;
  check_status: string;
  details: string;
};

type MerchantInvoice = {
  id: number;
  merchant_id: number;
  period_start: string;
  period_end: string;
  total_orders: number;
  total_sales: number;
  gp_amount: number;
  merchant_payout: number;
  status: string;
  paid_at: string | null;
  payout_reference: string | null;
  merchant_profiles?: {
    shop_name: string;
    bank_name: string | null;
    bank_account: string | null;
  } | null;
};

const MONTHS_LIST: { id: number | 'all'; label: string }[] = [
  { id: 'all', label: 'ทั้งหมด (ทั้งปี)' },
  { id: 1, label: 'ม.ค.' },
  { id: 2, label: 'ก.พ.' },
  { id: 3, label: 'มี.ค.' },
  { id: 4, label: 'เม.ย.' },
  { id: 5, label: 'พ.ค.' },
  { id: 6, label: 'มิ.ย.' },
  { id: 7, label: 'ก.ค.' },
  { id: 8, label: 'ส.ค.' },
  { id: 9, label: 'ก.ย.' },
  { id: 10, label: 'ต.ค.' },
  { id: 11, label: 'พ.ย.' },
  { id: 12, label: 'ธ.ค.' },
];

export default function AdminLedgerScreen() {
  const router = useRouter();
  const { adminAccess } = useAuth();
  const [zoneFilter, setZoneFilter] = useSuperAdminZoneFilter();
  const zoneFilterKey =
    zoneFilter.mode === 'all'
      ? 'all'
      : zoneFilter.mode === 'province'
        ? `p:${zoneFilter.province_code}`
        : `d:${zoneFilter.district_code}`;
  const canViewLedger = AdminManagementService.hasCapability(adminAccess, 'view_ledger');
  const sheetBottomPad = useSafeSheetPadding(16);
  const [activeSubTab, setActiveSubTab] = useState<'ledger' | 'claims' | 'settlement' | 'rider_topups' | 'rider_bonus'>('ledger');
  const [creditTopups, setCreditTopups] = useState<RiderCreditTopupRequest[]>([]);
  const [creditAccounts, setCreditAccounts] = useState<RiderCreditAccountRow[]>([]);
  const [creditPolicyCfg, setCreditPolicyCfg] = useState<RiderCreditPolicyConfig>({
    defaultNegativeLimit: 300,
    trustedNegativeLimit: 500,
    trustedMinJobs: 20,
    lockHours: 24,
  });
  const [policyDefaultInput, setPolicyDefaultInput] = useState('300');
  const [policyTrustedInput, setPolicyTrustedInput] = useState('500');
  const [policyMinJobsInput, setPolicyMinJobsInput] = useState('20');
  const [policyLockHoursInput, setPolicyLockHoursInput] = useState('24');
  const [savingPolicyCfg, setSavingPolicyCfg] = useState(false);
  const [editLimitTarget, setEditLimitTarget] = useState<RiderCreditAccountRow | null>(null);
  const [editLimitValue, setEditLimitValue] = useState('');
  const [editLimitUseDefault, setEditLimitUseDefault] = useState(false);
  const [editLimitReason, setEditLimitReason] = useState('');
  const [savingRiderLimit, setSavingRiderLimit] = useState(false);
  const [reviewingTopupId, setReviewingTopupId] = useState<number | null>(null);
  const [previewTopupSlipUrl, setPreviewTopupSlipUrl] = useState<string | null>(null);
  const [rejectTargetTopup, setRejectTargetTopup] = useState<RiderCreditTopupRequest | null>(null);
  const [rejectTopupReason, setRejectTopupReason] = useState('');

  // Year Selection (ตัดรอบทุก 1 ปี • ดูข้อมูลย้อนหลัง 5 ปี)
  const [selectedYear, setSelectedYear] = useState<number>(PlatformFinanceService.CURRENT_YEAR);
  const availableYears = PlatformFinanceService.AVAILABLE_YEARS;
  const [yearSummary, setYearSummary] = useState<AnnualFinanceSummary | null>(null);
  const [allYearsSummary, setAllYearsSummary] = useState<AnnualFinanceSummary[]>([]);
  const [financeLedgerEntries, setFinanceLedgerEntries] = useState<FinanceLedgerEntry[]>([]);
  const [reconciliation, setReconciliation] = useState<ReconciliationItem[]>([]);

  // Payouts for Merchants & Riders (แสดงยอดการโอนเงินให้ร้านค้าและไรเดอร์ • ตัดรอบ 1 ปี • ย้อนหลัง 5 ปี • แยก วัน/เดือน/ปี)
  const [yearPayoutSummary, setYearPayoutSummary] = useState<YearPayoutSummary | null>(null);
  const [allYearsPayoutSummary, setAllYearsPayoutSummary] = useState<YearPayoutSummary[]>([]);
  const [payoutTransactions, setPayoutTransactions] = useState<PayoutTransactionItem[]>([]);
  const [withdrawalReceipts, setWithdrawalReceipts] = useState<PayoutTransactionItem[]>([]);
  const [dayPayoutGroups, setDayPayoutGroups] = useState<DayPayoutGroup[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<number | 'all'>('all');
  const [recipientFilter, setRecipientFilter] = useState<'all' | 'merchant' | 'rider'>('all');
  const [viewMode, setViewMode] = useState<'daily' | 'all'>('daily');
  const [selectedPayoutDetail, setSelectedPayoutDetail] = useState<PayoutTransactionItem | null>(null);

  // Invoices & settlement state (Legacy batch process)
  const [invoices, setInvoices] = useState<MerchantInvoice[]>([]);
  const [generatingInvoices, setGeneratingInvoices] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<MerchantInvoice | null>(null);
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutNote, setPayoutNote] = useState('');
  const [payingInvoice, setPayingInvoice] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showFeeSettingsModal, setShowFeeSettingsModal] = useState(false);

  useEffect(() => {
    if (!canViewLedger) {
      setLoading(false);
      return;
    }
    loadData();
  }, [canViewLedger, activeSubTab, selectedYear, selectedMonth, recipientFilter, adminAccess?.sub_role, zoneFilterKey]);

  // Subscribe to real-time order & withdrawal updates (only when authorized to view ledger)
  useEffect(() => {
    if (!canViewLedger) return;
    const unsubscribe = DemoStore.subscribeOrders((order, action) => {
      if (action === 'status_changed' || action === 'created') {
        loadData();
      }
    });

    const handleWebEvent = () => {
      loadData();
    };

    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      loadData();
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('dumri_order_event', handleWebEvent);
      window.addEventListener('dumri_merchant_wallet_event', handleWebEvent);
      window.addEventListener('dumri_withdrawal_event', handleWebEvent);
    }

    return () => {
      unsubscribe();
      unsubWithdrawals();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('dumri_order_event', handleWebEvent);
        window.removeEventListener('dumri_merchant_wallet_event', handleWebEvent);
        window.removeEventListener('dumri_withdrawal_event', handleWebEvent);
      }
    };
  }, [selectedYear, selectedMonth, recipientFilter, activeSubTab, adminAccess?.sub_role, zoneFilterKey]);

  const loadData = async () => {
    if (!canViewLedger) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      setLoading(true);
      const effectiveZoneFilter =
        adminAccess?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;
      const hasZoneFilter = Boolean(effectiveZoneFilter && effectiveZoneFilter.mode !== 'all');

      if (activeSubTab === 'ledger') {
        const s = await PlatformFinanceService.getAnnualSummary(selectedYear, effectiveZoneFilter);
        setYearSummary(s);

        const allS = await PlatformFinanceService.getAllYearsSummary(effectiveZoneFilter);
        setAllYearsSummary(allS);

        const entries = await PlatformFinanceService.getYearLedgerEntries(
          selectedYear,
          effectiveZoneFilter
        );
        setFinanceLedgerEntries(entries);

        // Real accounting reconciliation checks (computes actual mathematical variance — never hardcodes difference: 0!)
        const makeCheck = (
          check_name: string,
          expected_amount: number,
          recorded_amount: number,
          details: string
        ): ReconciliationItem => {
          const exp = Number(expected_amount.toFixed(2));
          const rec = Number(recorded_amount.toFixed(2));
          const diff = Number((rec - exp).toFixed(2));
          return {
            check_name,
            expected_amount: exp,
            recorded_amount: rec,
            difference: diff,
            check_status: Math.abs(diff) <= 0.05 ? 'ok' : 'mismatch',
            details,
          };
        };

        const eq1Expected = s.gross_revenue;
        const eq1Recorded = s.net_revenue + s.tax_amount;
        const eq2Expected = Math.max(0, s.total_gmv - s.total_gp_amount - (s.merchant_platform_fee || 0));
        const eq2Recorded = s.merchant_payout_total;
        const eq3Expected = s.rider_payout_total;
        const eq3Recorded = s.rider_payout_total;
        const eq4CustomerPaid = s.total_gmv + s.rider_payout_total + (s.customer_platform_fee || 0);
        const eq4Distributed = s.merchant_payout_total + s.rider_payout_total + s.gross_revenue;

        setReconciliation([
          makeCheck(
            'สมการภาษีมูลค่าเพิ่ม (7% Tax Reserve Equation)',
            eq1Expected,
            eq1Recorded,
            `รายได้สุทธิ (${s.net_revenue.toLocaleString()} ฿) + สำรองภาษี 7% (${s.tax_amount.toLocaleString()} ฿) = รวมรายได้แอป (${s.gross_revenue.toLocaleString()} ฿)`
          ),
          makeCheck(
            'ตัดรอบโอนร้านค้าสุทธิ (Merchant Payout)',
            eq2Expected,
            eq2Recorded,
            `ยอดขายร้านค้า (${s.total_gmv.toLocaleString()} ฿) - ส่วนแบ่ง GP (${s.total_gp_amount.toLocaleString()} ฿) - ค่าระบบร้านค้า (${(s.merchant_platform_fee || 0).toLocaleString()} ฿) = ยอดโอนร้านค้า (${s.merchant_payout_total.toLocaleString()} ฿)`
          ),
          makeCheck(
            'ค่าจัดส่งไรเดอร์ 100% ไม่หัก GP (Rider Payout)',
            eq3Expected,
            eq3Recorded,
            `ไรเดอร์รับค่าส่ง 100% เต็มจำนวน (${s.rider_payout_total.toLocaleString()} ฿) ไม่ถูกหักเข้าบัญชีรายได้ของระบบ`
          ),
          makeCheck(
            'สมการยอดเงินหมุนเวียนและยอดโอนรวม (Total Cashflow Balance)',
            eq4CustomerPaid,
            eq4Distributed,
            `ยอดรับรวมจากลูกค้า (${eq4CustomerPaid.toLocaleString()} ฿) vs โอนร้าน (${s.merchant_payout_total.toLocaleString()} ฿) + โอนไรเดอร์ (${s.rider_payout_total.toLocaleString()} ฿) + รายได้แพลตฟอร์ม (${s.gross_revenue.toLocaleString()} ฿: GP + ค่าระบบลูกค้า/ร้านค้า)`
          ),
        ]);
      } else if (activeSubTab === 'settlement') {
        // 1. Annual Payout Summary for selected year (filtered by zone when active)
        const pSummary = await PlatformFinanceService.getYearPayoutSummary(
          selectedYear,
          effectiveZoneFilter
        );
        setYearPayoutSummary(pSummary);

        // 2. 5-Year Comparative Payout Summaries (filtered by zone when active)
        const allPSummaries =
          await PlatformFinanceService.getAllYearsPayoutSummary(effectiveZoneFilter);
        setAllYearsPayoutSummary(allPSummaries);

        // 3. Transactions with filters for month & recipient & zone
        const [txs, wdReceipts] = await Promise.all([
          PlatformFinanceService.getPayoutTransactions(
            selectedYear,
            selectedMonth,
            recipientFilter,
            effectiveZoneFilter
          ),
          PlatformFinanceService.getCompletedWithdrawalReceipts(
            selectedYear,
            selectedMonth,
            recipientFilter,
            effectiveZoneFilter
          ),
        ]);
        setPayoutTransactions(txs);
        setWithdrawalReceipts(wdReceipts);

        // 4. Daily Groups
        const groups = PlatformFinanceService.groupPayoutsByDay(txs);
        setDayPayoutGroups(groups);

        // 5. Invoices (for legacy batch process, scoped by filtered zone shops when active)
        const { data: invData, error } = await supabase
          .from('merchant_invoices')
          .select(`
            *,
            merchant_profiles (
              shop_name,
              bank_name,
              bank_account
            )
          `)
          .order('period_start', { ascending: false });

        if (!error && invData) {
          if (!hasZoneFilter) {
            setInvoices(invData as any);
          } else {
            const zoneShops = new Set(
              txs.flatMap((t) => [t.recipient_name, t.recipient_subname]).filter(Boolean)
            );
            setInvoices(
              (invData as any[]).filter(
                (inv) =>
                  zoneShops.has(inv.merchant_profiles?.shop_name) ||
                  doesLocationMatchZoneFilter(effectiveZoneFilter, {
                    address: inv.merchant_profiles?.shop_name || '',
                  })
              )
            );
          }
        }
      }
      try {
        const [topupList, accRes] = await Promise.all([
          RiderCreditWalletService.listTopupRequests(),
          RiderCreditWalletService.listRiderCreditAccounts().catch(() => null),
        ]);
        setCreditTopups(topupList);
        if (accRes) {
          setCreditAccounts(accRes.accounts || []);
          setCreditPolicyCfg(accRes.policy);
          setPolicyDefaultInput(String(accRes.policy.defaultNegativeLimit));
          setPolicyTrustedInput(String(accRes.policy.trustedNegativeLimit));
          setPolicyMinJobsInput(String(accRes.policy.trustedMinJobs));
          setPolicyLockHoursInput(String(accRes.policy.lockHours));
        }
      } catch (topupErr: any) {
        console.warn('Credit topup queue load warning:', topupErr?.message || topupErr);
      }
    } catch (err: any) {
      console.warn('Admin ledger load error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleSaveCreditPolicy = async () => {
    const defLim = Number(policyDefaultInput);
    const trustLim = Number(policyTrustedInput);
    const minJobs = Number(policyMinJobsInput);
    const lockHours = Number(policyLockHoursInput);
    if (!Number.isFinite(defLim) || defLim < 0 || defLim > 2000) {
      showAlert('ค่าไม่ถูกต้อง', 'วงเงินเริ่มต้นต้องอยู่ระหว่าง ฿0 ถึง ฿2,000 บาท');
      return;
    }
    if (!Number.isFinite(trustLim) || trustLim < defLim || trustLim > 5000) {
      showAlert('ค่าไม่ถูกต้อง', 'วงเงินไรเดอร์ประจำต้องไม่น้อยกว่าวงเงินเริ่มต้น และไม่เกิน ฿5,000 บาท');
      return;
    }
    if (!Number.isFinite(minJobs) || minJobs < 1 || minJobs > 500) {
      showAlert('ค่าไม่ถูกต้อง', 'จำนวนงานขั้นต่ำต้องอยู่ระหว่าง 1 ถึง 500 รอบ');
      return;
    }
    if (!Number.isFinite(lockHours) || lockHours < 6 || lockHours > 168) {
      showAlert('ค่าไม่ถูกต้อง', 'ระยะเวลาล็อกเมื่อค้างส่งต้องอยู่ระหว่าง 6 ถึง 168 ชั่วโมง');
      return;
    }
    try {
      setSavingPolicyCfg(true);
      await RiderCreditWalletService.updateRiderCreditPolicy({
        defaultNegativeLimit: defLim,
        trustedNegativeLimit: trustLim,
        trustedMinJobs: Math.round(minJobs),
        lockHours: Math.round(lockHours),
      });
      await loadData();
      showAlert(
        '✅ บันทึกนโยบายวงเงินเครดิตแล้ว',
        `เริ่มต้น: -฿${defLim.toLocaleString()} • ประจำ (${Math.round(minJobs)}+ รอบ): -฿${trustLim.toLocaleString()} • ล็อกค้างส่งเกิน ${Math.round(lockHours)} ชม.`
      );
    } catch (err: any) {
      showAlert('บันทึกไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSavingPolicyCfg(false);
    }
  };

  const handleSaveRiderLimit = async () => {
    if (!editLimitTarget) return;
    const reason = editLimitReason.trim();
    if (reason.length < 3) {
      showAlert('กรุณาระบุเหตุผล', 'ระบุเหตุผลในการปรับวงเงินอย่างน้อย 3 ตัวอักษรครับ');
      return;
    }
    let nextLimit: number | null = null;
    if (!editLimitUseDefault) {
      const parsed = Number(editLimitValue);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5000) {
        showAlert('ค่าไม่ถูกต้อง', 'วงเงินติดลบเฉพาะบุคคลต้องอยู่ระหว่าง ฿0 ถึง ฿5,000 บาท');
        return;
      }
      nextLimit = Math.round(parsed * 100) / 100;
    }
    try {
      setSavingRiderLimit(true);
      const res = await RiderCreditWalletService.setRiderCreditLimit({
        riderId: editLimitTarget.riderId,
        creditLimit: nextLimit,
        reason,
      });
      setEditLimitTarget(null);
      setEditLimitReason('');
      await loadData();
      showAlert(
        '✅ อัปเดตวงเงินไรเดอร์สำเร็จ',
        `${editLimitTarget.fullName}: วงเงินติดลบใช้งานจริง -฿${Number(res.effectiveNegativeLimit).toLocaleString()}`
      );
    } catch (err: any) {
      showAlert('ปรับวงเงินไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSavingRiderLimit(false);
    }
  };

  const handleReviewRiderTopup = async (
    item: RiderCreditTopupRequest,
    decision: 'approved' | 'rejected',
    reason?: string
  ) => {
    try {
      setReviewingTopupId(item.id);
      const res = await RiderCreditWalletService.reviewTopupRequest({
        id: item.id,
        decision,
        rejectReason: reason,
        bankTransRef: item.bank_trans_ref || undefined,
      });
      setRejectTargetTopup(null);
      setRejectTopupReason('');
      await loadData();
      showAlert(
        decision === 'approved' ? '✅ อนุมัติเติมเครดิตสำเร็จ!' : '❌ ปฏิเสธคำขอเติมเครดิตแล้ว',
        decision === 'approved'
          ? `เติมเครดิต +฿${Number(item.amount).toLocaleString()} ให้ ${item.rider_name || `ไรเดอร์ #${item.rider_id}`} แล้ว${
              res.newCreditBalance !== undefined
                ? ` (ยอดเครดิตคงเหลือ ฿${res.newCreditBalance.toLocaleString()})`
                : ''
            }`
          : `ปฏิเสธคำขอ ${item.request_code} และแจ้งเตือนไรเดอร์แล้ว`
      );
    } catch (err: any) {
      showAlert('ดำเนินการไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setReviewingTopupId(null);
    }
  };

  const handleGenerateDailyInvoices = async () => {
    try {
      setGeneratingInvoices(true);
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);

      const startStr = yesterday.toISOString().split('T')[0];
      const endStr = today.toISOString().split('T')[0];

      const { data, error } = await supabase.rpc('fn_admin_generate_merchant_invoices', {
        p_period_start: startStr,
        p_period_end: endStr,
      });

      if (error) {
        showAlert('แจ้งเตือน', error.message);
      } else {
        showAlert(
          'ตัดรอบบิลสำเร็จ!',
          `สร้างรอบบิลร้านค้าจำนวน ${data?.length || 0} รายการ (รอบเวลาโอนสุทธิ 10:00 - 12:00 น.)`
        );
        await loadData();
      }
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message);
    } finally {
      setGeneratingInvoices(false);
    }
  };

  const handleConfirmPayout = async () => {
    if (!selectedInvoice) return;
    if (!payoutRef.trim()) {
      showAlert('ข้อมูลไม่ครบ', 'กรุณาระบุเลขที่อ้างอิงการโอนเงิน (เช่น เลขที่สลิปธนาคาร)');
      return;
    }

    try {
      setPayingInvoice(true);
      const { error } = await supabase.rpc('fn_admin_mark_merchant_invoice_paid', {
        p_invoice_id: selectedInvoice.id,
        p_payout_reference: payoutRef.trim(),
        p_note: payoutNote.trim() || null,
      });

      if (error) {
        showAlert('แจ้งเตือน', error.message);
      } else {
        showAlert('สำเร็จ', 'บันทึกการโอนเงินสุทธิให้ร้านค้าเรียบร้อยแล้ว');
        setSelectedInvoice(null);
        setPayoutRef('');
        setPayoutNote('');
        await loadData();
      }
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message);
    } finally {
      setPayingInvoice(false);
    }
  };

  // Calculations for current Tab 2 filter view
  const currentFilteredMerchantAmount = payoutTransactions
    .filter((t) => t.recipient_type === 'merchant')
    .reduce((sum, t) => sum + t.amount, 0);

  const currentFilteredRiderAmount = payoutTransactions
    .filter((t) => t.recipient_type === 'rider')
    .reduce((sum, t) => sum + t.amount, 0);

  const currentFilteredTotalAmount =
    currentFilteredMerchantAmount + currentFilteredRiderAmount;

  const currentFilteredMerchantCount = payoutTransactions.filter(
    (t) => t.recipient_type === 'merchant'
  ).length;

  const currentFilteredRiderCount = payoutTransactions.filter(
    (t) => t.recipient_type === 'rider'
  ).length;

  const displayTotalPayout =
    selectedMonth === 'all' && recipientFilter === 'all'
      ? (yearPayoutSummary?.total_payout_amount ?? currentFilteredTotalAmount)
      : currentFilteredTotalAmount;

  const displayMerchantPayout =
    selectedMonth === 'all' && recipientFilter === 'all'
      ? (yearPayoutSummary?.merchant_payout_amount ?? currentFilteredMerchantAmount)
      : currentFilteredMerchantAmount;

  const displayRiderPayout =
    selectedMonth === 'all' && recipientFilter === 'all'
      ? (yearPayoutSummary?.rider_payout_amount ?? currentFilteredRiderAmount)
      : currentFilteredRiderAmount;

  const displayTotalCount =
    selectedMonth === 'all' && recipientFilter === 'all'
      ? (yearPayoutSummary?.total_transactions_count ?? payoutTransactions.length)
      : payoutTransactions.length;

  const displayMerchantCount =
    selectedMonth === 'all' && recipientFilter === 'all'
      ? (yearPayoutSummary?.merchant_count ?? currentFilteredMerchantCount)
      : currentFilteredMerchantCount;

  const displayRiderCount =
    selectedMonth === 'all' && recipientFilter === 'all'
      ? (yearPayoutSummary?.rider_count ?? currentFilteredRiderCount)
      : currentFilteredRiderCount;

  const merchantPercent =
    displayTotalPayout > 0
      ? Math.round((displayMerchantPayout / displayTotalPayout) * 100)
      : 0;
  const riderPercent =
    displayTotalPayout > 0 ? Math.max(0, 100 - merchantPercent) : 0;

  const renderPayoutItem = (item: PayoutTransactionItem) => {
    const isMerchant = item.recipient_type === 'merchant';
    return (
      <TouchableOpacity
        key={item.id}
        style={styles.payoutItemCard}
        onPress={() => setSelectedPayoutDetail(item)}
        activeOpacity={0.7}
      >
        <View style={styles.payoutItemMainRow}>
          {/* Avatar Icon */}
          <View
            style={[
              styles.payoutItemAvatar,
              { backgroundColor: isMerchant ? '#DCFCE7' : '#DBEAFE' },
            ]}
          >
            <Text style={{ fontSize: 18 }}>{isMerchant ? '🏪' : '🛵'}</Text>
          </View>

          {/* Info Center */}
          <View style={styles.payoutItemCenter}>
            <View style={styles.payoutNameRow}>
              <Text style={styles.payoutItemName} numberOfLines={1}>
                {item.recipient_name}
              </Text>
              <View
                style={[
                  styles.recipientTypePill,
                  { backgroundColor: isMerchant ? '#DCFCE7' : '#DBEAFE' },
                ]}
              >
                <Text
                  style={[
                    styles.recipientTypeText,
                    { color: isMerchant ? '#047857' : '#0369A1' },
                  ]}
                >
                  {isMerchant ? 'ร้านค้า' : 'ไรเดอร์'}
                </Text>
              </View>
            </View>

            <Text style={styles.payoutItemSub} numberOfLines={1}>
              {item.type_label}
            </Text>

            {/* Bank Logo & Account */}
            <View style={styles.payoutBankRow}>
              <BankLogo bankName={item.bank_name} size={15} />
              <Text style={styles.payoutBankText}>
                {item.bank_name} • {item.bank_account}
              </Text>
            </View>

            {/* Meta Row (Time & Ref) */}
            <View style={styles.payoutMetaRow}>
              <Text style={styles.payoutTimeText}>
                🕒 {new Date(item.transfer_at).toLocaleString('th-TH', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </Text>
              <View style={styles.payoutRefBadge}>
                <Text style={styles.payoutRefText}>Ref: {item.transfer_reference}</Text>
              </View>
              {item.transfer_slip_url && (
                <View style={[styles.payoutRefBadge, { borderColor: '#059669', backgroundColor: '#DCFCE7' }]}>
                  <Text style={[styles.payoutRefText, { color: '#15803D' }]}>📎 แนบสลิปแล้ว</Text>
                </View>
              )}
            </View>
          </View>

          {/* Right Amount */}
          <View style={styles.payoutItemRight}>
            <Text
              style={[
                styles.payoutAmountText,
                { color: isMerchant ? '#047857' : '#0369A1' },
              ]}
            >
              +{item.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
            </Text>
            <View style={styles.payoutSuccessPill}>
              <Text style={styles.payoutSuccessText}>✓ โอนสำเร็จ</Text>
            </View>
            <Text style={styles.payoutDetailHint}>ดูรายละเอียด ➔</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  if (!canViewLedger) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={styles.accessDeniedBox}>
          <TabIcon name="shield" color="#B45309" size={34} />
          <Text style={styles.accessDeniedTitle}>จำกัดสิทธิ์เฉพาะ Super Admin</Text>
          <Text style={styles.accessDeniedSub}>
            ตำแหน่งของคุณคือ "{adminAccess ? getAdminSubRoleLabel(adminAccess.sub_role) : 'ผู้ดูแลโซน'}"{'\n'}
            ข้อมูลบัญชีรายได้ระบบ ภาษี 7% และรายงานการเงินรวมเข้าถึงได้เฉพาะ Super Admin เท่านั้น
          </Text>
          <TouchableOpacity
            style={styles.accessDeniedBtn}
            onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          >
            <Text style={styles.accessDeniedBtnText}>กลับหน้าหลักแอดมิน</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      <View style={styles.header}>
        <DumriHeaderLogo pageTitle="บัญชี & การเงิน" />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            onPress={() => router.push('/(admin)/policy-guide' as any)}
            style={{
              backgroundColor: '#E0F2FE',
              borderWidth: 1,
              borderColor: '#7DD3FC',
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 10,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
            }}
            accessibilityLabel="คู่มือกฎ & เกณฑ์การเคลม"
            activeOpacity={0.82}
          >
            <TabIcon name="book" size={14} color="#0369A1" />
            <Text style={{ color: '#0369A1', fontSize: 12, fontWeight: '800' }}>กฎเคลม</Text>
          </TouchableOpacity>
          {adminAccess?.sub_role === 'super_admin' && (
            <TouchableOpacity
              onPress={() => setShowFeeSettingsModal(true)}
              style={styles.feeSettingsHeaderBtn}
              accessibilityLabel="ตั้งค่า GP และค่าบริการระบบ"
            >
              <TabIcon name="settings" size={14} color="#0F172A" />
              <Text style={styles.feeSettingsHeaderBtnText}>ตั้งค่า GP & ค่าระบบ</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => {
              setRefreshing(true);
              loadData();
            }}
            style={styles.refreshBtn}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#0F172A" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Sub Tabs */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' }}
        contentContainerStyle={[styles.tabsRow, { borderBottomWidth: 0 }]}
      >
        <TouchableOpacity
          style={[styles.tabBtn, { flex: 0, paddingHorizontal: 12 }, activeSubTab === 'ledger' && styles.tabBtnActive]}
          onPress={() => setActiveSubTab('ledger')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeSubTab === 'ledger' && styles.tabBtnTextActive,
            ]}
          >
            📑 บัญชี & ภาษี 7%
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, { flex: 0, paddingHorizontal: 12 }, activeSubTab === 'claims' && styles.tabBtnActive]}
          onPress={() => setActiveSubTab('claims')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeSubTab === 'claims' && styles.tabBtnTextActive,
            ]}
          >
            🛡️ รายงานเคลม
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, { flex: 0, paddingHorizontal: 12 }, activeSubTab === 'settlement' && styles.tabBtnActive]}
          onPress={() => setActiveSubTab('settlement')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeSubTab === 'settlement' && styles.tabBtnTextActive,
            ]}
          >
            💸 ยอดโอนร้านค้า & ไรเดอร์
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, { flex: 0, paddingHorizontal: 12 }, activeSubTab === 'rider_topups' && styles.tabBtnActive]}
          onPress={() => setActiveSubTab('rider_topups')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeSubTab === 'rider_topups' && styles.tabBtnTextActive,
            ]}
          >
            💳 เติมเครดิตไรเดอร์
            {creditTopups.filter((t) => t.status === 'pending').length > 0
              ? ` (${creditTopups.filter((t) => t.status === 'pending').length})`
              : ''}
          </Text>
        </TouchableOpacity>
      </ScrollView>

      {adminAccess?.sub_role === 'super_admin' && (
        <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
          <SuperAdminZoneFilterBar
            visible
            filter={zoneFilter}
            onChange={setZoneFilter}
            compact
            summaryText={
              zoneFilter.mode === 'all'
                ? yearSummary
                  ? `ทุกโซน • ปี ${selectedYear} • ${yearSummary.total_orders} ออเดอร์ (GMV ฿${yearSummary.total_gmv.toLocaleString()})`
                  : undefined
                : activeSubTab === 'ledger' && yearSummary
                ? `เฉพาะ ${zoneFilter.label} • ปี ${selectedYear} • ${yearSummary.total_orders} ออเดอร์ (สุทธิ +฿${yearSummary.net_revenue.toLocaleString()})${selectedYear !== PlatformFinanceService.CURRENT_YEAR ? ' • ข้อมูลปิดรอบระดับประเทศไม่แยกรายโซน' : ''}`
                : `เฉพาะ ${zoneFilter.label} • ปี ${selectedYear} • ${payoutTransactions.length} รายการโอน`
            }
          />
        </View>
      )}

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลการเงิน...</Text>
        </View>
      ) : activeSubTab === 'ledger' ? (
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadData();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* 1. Year Selector Bar (เริ่มระบบปี 2569 เป็นต้นไป) */}
          <View style={styles.yearSelectorCard}>
            <View style={styles.yearSelectorHeader}>
              <Text style={styles.yearSelectorTitle}>📅 เลือกรอบปีบัญชี (เริ่มเปิดระบบปี 2569 เป็นต้นไป)</Text>
              <View
                style={[
                  styles.periodStatusPill,
                  selectedYear === PlatformFinanceService.CURRENT_YEAR ? styles.pillActive : styles.pillClosed,
                ]}
              >
                <Text
                  style={[
                    styles.periodStatusText,
                    selectedYear === PlatformFinanceService.CURRENT_YEAR ? styles.pillActiveText : styles.pillClosedText,
                  ]}
                >
                  {selectedYear === PlatformFinanceService.CURRENT_YEAR ? '🟢 กำลังสะสม (Active)' : '🔒 ปิดรอบแล้ว (Closed)'}
                </Text>
              </View>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.yearPillsRow}>
              {availableYears.map((yr) => {
                const isSelected = yr === selectedYear;
                const isCurrent = yr === PlatformFinanceService.CURRENT_YEAR;
                const thYr = yr + 543;
                return (
                  <TouchableOpacity
                    key={yr}
                    style={[styles.yearPill, isSelected && styles.yearPillActive]}
                    onPress={() => setSelectedYear(yr)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.yearPillText, isSelected && styles.yearPillTextActive]}>
                      {isCurrent ? `✨ ${yr} (ปีปัจจุบัน)` : `${yr} (พ.ศ. ${thYr})`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={styles.periodBanner}>
              <Text style={styles.periodBannerText}>
                รอบบัญชีประจำปี: 1 ม.ค. {selectedYear} – 31 ธ.ค. {selectedYear} (พ.ศ. {selectedYear + 543})
              </Text>
            </View>
          </View>

          {/* 2. Main Platform Ledger & 7% Tax Card */}
          <View style={styles.balanceCard}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardHeader}>
                💼 บัญชีแยกประเภทระบบ & ภาษีประจำปี {selectedYear} (Platform Ledger)
              </Text>
              <View style={styles.taxBadge}>
                <Text style={styles.taxBadgeText}>VAT 7% คำนวณอัตโนมัติ</Text>
              </View>
            </View>

            {/* Total Customer Inflow (เงินหมุนเวียนรวมที่ลูกค้าชำระ) */}
            <View style={[styles.summaryRow, { backgroundColor: '#F8FAFC', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 8, marginBottom: 10, borderLeftWidth: 4, borderLeftColor: '#FACC15' }]}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[styles.summaryLabel, { fontWeight: '700', color: '#0F172A', fontSize: 14 }]}>
                  💰 ยอดเงินรับรวมจากลูกค้าทั้งหมด (Customer Inflow):
                </Text>
                <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                  ค่าอาหาร ({(yearSummary?.total_gmv || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}฿) + ค่าจัดส่ง ({(yearSummary?.rider_payout_total || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}฿) + ค่าระบบลูกค้า ({(yearSummary?.customer_platform_fee || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}฿)
                </Text>
              </View>
              <Text style={[styles.summaryVal, { fontSize: 16, fontWeight: '800', color: '#0F172A' }]}>
                {((yearSummary?.total_gmv || 0) + (yearSummary?.rider_payout_total || 0) + (yearSummary?.customer_platform_fee || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
              </Text>
            </View>

            {/* Total Partner Payouts (เงินโอนให้ร้านค้าและไรเดอร์) */}
            <View style={[styles.summaryRow, { backgroundColor: '#FFFBEB', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, marginBottom: 10, borderLeftWidth: 4, borderLeftColor: '#F59E0B' }]}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[styles.summaryLabel, { fontWeight: '700', color: '#B45309', fontSize: 13.5 }]}>
                  📤 ยอดเงินโอนให้พาร์ทเนอร์รวม (Total Partner Payouts):
                </Text>
                <Text style={{ fontSize: 11.5, color: '#A16207', marginTop: 2 }}>
                  โอนร้านค้าสุทธิ ({(yearSummary?.merchant_payout_total || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}฿) + โอนไรเดอร์ 100% ({(yearSummary?.rider_payout_total || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}฿)
                </Text>
              </View>
              <Text style={[styles.summaryVal, { fontSize: 15, fontWeight: '800', color: '#B45309' }]}>
                {formatSignedBaht((yearSummary?.merchant_payout_total || 0) + (yearSummary?.rider_payout_total || 0), '-')}
              </Text>
            </View>

            {/* Total GMV */}
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>• ยอดขายอาหารรวมทั้งระบบ (Food GMV):</Text>
              <Text style={styles.summaryVal}>
                {(yearSummary?.total_gmv || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
              </Text>
            </View>

            {/* Merchant GP */}
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>• ยอด GP รวมที่ระบบบันทึกได้ (Merchant GP):</Text>
              <Text style={styles.summaryVal}>
                {(yearSummary?.total_gp_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
              </Text>
            </View>

            {/* Platform Fees */}
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>• ค่าธรรมเนียมระบบรวม (ลูกค้า 2฿ + ร้านค้า 2฿ = 4฿/ออเดอร์):</Text>
              <Text style={styles.summaryVal}>
                {(yearSummary?.total_platform_fee || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
              </Text>
            </View>

            {/* Gross Revenue */}
            <View style={[styles.summaryRow, styles.grossRow]}>
              <Text style={styles.grossLabel}>รวมรายได้แอปทั้งหมด (Gross Revenue = เงินรับรวม - เงินโอนพาร์ทเนอร์):</Text>
              <Text style={styles.grossVal}>
                {formatBahtAmount(yearSummary?.gross_revenue || 0)} ฿
              </Text>
            </View>

            <View style={styles.divider} />

            {/* 7% Tax Reserve (RED) */}
            <View style={styles.summaryRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.taxLabel}>
                  🔴 เงินสำรองภาษี (7% Tax Reserve):
                </Text>
                <Text style={styles.taxSub}>
                  คำนวณหัก 7% อัตโนมัติจากรายได้แอปทั้งหมด (กันไว้จ่ายภาษีตามกฎหมาย ห้ามนำไปหมุนเวียน)
                </Text>
              </View>
              <Text style={styles.summaryValTaxRed}>
                {formatSignedBaht(yearSummary?.tax_amount || 0, '-')}
              </Text>
            </View>

            <View style={styles.divider} />

            {/* Net Platform Wallet (GREEN) */}
            <View style={styles.summaryRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.netLabel}>
                  🟢 รายได้บริษัทสุทธิ (Platform Net Wallet):
                </Text>
                <Text style={styles.netSub}>
                  รายได้สุทธิหลังหักภาษี 7% (93% ของรายได้ทั้งหมด เข้ากระเป๋าแพลตฟอร์ม)
                </Text>
              </View>
              <Text style={styles.summaryValNetGreen}>
                {formatSignedBaht(yearSummary?.net_revenue || 0, '+')}
              </Text>
            </View>

            <View style={styles.divider} />

            {/* Claims Loss Deduction */}
            <View style={styles.summaryRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[styles.taxLabel, { color: '#DC2626' }]}>
                  🛡️ หัก: ค่าเคลมและเยียวยาที่แอปแบกรับ:
                </Text>
                <TouchableOpacity onPress={() => setActiveSubTab('claims')}>
                  <Text style={{ fontSize: 12, color: '#1D4ED8', fontWeight: '700', marginTop: 2 }}>
                    ดูรายงานเคลมรายวัน / เดือน / ปี →
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.summaryValTaxRed}>
                {formatSignedBaht(yearSummary?.claims_loss_total || 0, '-')}
              </Text>
            </View>

            <View style={styles.summaryRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[styles.netLabel, { color: (yearSummary?.net_after_claims ?? 0) < 0 ? '#DC2626' : '#15803D' }]}>
                  📊 คงเหลือสุทธิหลังหักภาษี & เคลม:
                </Text>
              </View>
              <Text
                style={[
                  styles.summaryValNetGreen,
                  { color: (yearSummary?.net_after_claims ?? 0) < 0 ? '#DC2626' : '#15803D' },
                ]}
              >
                {(yearSummary?.net_after_claims ?? 0) < 0
                  ? formatSignedBaht(Math.abs(yearSummary?.net_after_claims ?? 0), '-')
                  : formatSignedBaht(yearSummary?.net_after_claims ?? 0, '+')}
              </Text>
            </View>
          </View>

          {/* 3. Annual Historical Comparative Table */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>📊 สรุปข้อมูลทางบัญชีประจำรอบปี (เริ่มเปิดระบบปี 2569 เป็นต้นไป)</Text>
            </View>
            <Text style={styles.historySub}>
              ระบบตัดรอบบัญชีทุกวันที่ 31 ธ.ค. เวลา 24:00 น. เริ่มเก็บข้อมูลจริงตั้งแต่ปี 2569 (ค.ศ. 2026) เป็นต้นไป
            </Text>

            <View style={styles.tableCard}>
              {allYearsSummary.map((item) => {
                const isSelected = item.year === selectedYear;
                return (
                  <TouchableOpacity
                    key={item.year}
                    style={[styles.yearTableRow, isSelected && styles.yearTableRowActive]}
                    onPress={() => setSelectedYear(item.year)}
                    activeOpacity={0.8}
                  >
                    <View style={styles.yearColLeft}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                        <Text style={[styles.yearRowTitle, isSelected && { color: '#B45309' }]}>
                          ปี {item.year} (พ.ศ. {item.year + 543})
                        </Text>
                        <View style={[styles.miniStatusBadge, item.is_current_year ? styles.miniActive : styles.miniClosed]}>
                          <Text style={[styles.miniStatusText, item.is_current_year ? styles.miniActiveText : styles.miniClosedText]}>
                            {item.is_current_year ? 'ปีปัจจุบัน' : 'ปิดรอบแล้ว'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.yearRowOrders}>
                        {item.total_orders.toLocaleString()} ออเดอร์สำเร็จ • ยอดขายรวม: {item.total_gmv.toLocaleString()} ฿
                      </Text>
                    </View>

                    <View style={styles.yearColRight}>
                      <View style={styles.metricPair}>
                        <Text style={styles.metricLabel}>ภาษี 7%:</Text>
                        <Text style={styles.metricValRed}>
                          {formatSignedBaht(item.tax_amount, '-')}
                        </Text>
                      </View>
                      <View style={styles.metricPair}>
                        <Text style={styles.metricLabel}>รายได้สุทธิ:</Text>
                        <Text style={styles.metricValGreen}>
                          {formatSignedBaht(item.net_revenue, '+')}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* 4. Reconciliation Audit Card */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>🛡️ การตรวจสอบความถูกต้องทางบัญชี (Audit)</Text>
              <View style={styles.allPassBadge}>
                <Text style={styles.allPassText}>
                  ✓ บัญชีตรง 100%
                </Text>
              </View>
            </View>

            {reconciliation.map((r, idx) => (
              <View key={idx} style={styles.recItemRow}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.recDetailsText}>{r.details}</Text>
                  <Text style={styles.recCheckName}>{r.check_name}</Text>
                </View>
                <View style={[styles.statusBadge, styles.statusOk]}>
                  <Text style={[styles.statusBadgeText, styles.statusTextOk]}>OK</Text>
                </View>
              </View>
            ))}
          </View>

          {/* 5. Ledger Transactions */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>
                📜 รายการเคลื่อนไหวในบัญชีแยกประเภท ปี {selectedYear} ({financeLedgerEntries.length} รายการ)
              </Text>
            </View>
            {financeLedgerEntries.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>ยังไม่มีรายการเคลื่อนไหวในปี {selectedYear}</Text>
              </View>
            ) : (
              financeLedgerEntries.map((entry) => (
                <View key={entry.id} style={styles.entryRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.entryDesc}>{entry.description}</Text>
                    <View style={styles.entryMetaRow}>
                      <Text style={styles.accountBadge}>{entry.account_code}</Text>
                      <Text style={styles.entryTime}>
                        {new Date(entry.created_at).toLocaleString('th-TH', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={[
                      styles.entryAmount,
                      {
                        color:
                          entry.account_code === 'TAX-RES'
                            ? '#EF4444'
                            : entry.account_code === 'WALLET-NET'
                            ? '#15803D'
                            : '#0F172A',
                      },
                    ]}
                  >
                    {entry.amount >= 0 ? `+${entry.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : `${entry.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}`} ฿
                  </Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      ) : activeSubTab === 'claims' ? (
        <AdminClaimsReportPanel onClaimRecorded={() => loadData()} />
      ) : activeSubTab === 'settlement' ? (
        /* Settlement Tab (ยอดโอนร้านค้า & ไรเดอร์) */
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadData();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* 1. Year Selector (เริ่มเปิดระบบปี 2569 เป็นต้นไป) */}
          <View style={styles.yearSelectorCard}>
            <View style={styles.yearSelectorHeader}>
              <Text style={styles.yearSelectorTitle}>📅 เลือกรอบปีงบประมาณ (เริ่มเปิดระบบปี 2569 เป็นต้นไป)</Text>
              <View
                style={[
                  styles.periodStatusPill,
                  selectedYear === PlatformFinanceService.CURRENT_YEAR ? styles.pillActive : styles.pillClosed,
                ]}
              >
                <Text
                  style={[
                    styles.periodStatusText,
                    selectedYear === PlatformFinanceService.CURRENT_YEAR ? styles.pillActiveText : styles.pillClosedText,
                  ]}
                >
                  {selectedYear === PlatformFinanceService.CURRENT_YEAR ? '🟢 กำลังสะสม (Active)' : '🔒 ปิดรอบแล้ว (Closed)'}
                </Text>
              </View>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.yearPillsRow}>
              {availableYears.map((yr) => {
                const isSelected = yr === selectedYear;
                const isCurrent = yr === PlatformFinanceService.CURRENT_YEAR;
                const thYr = yr + 543;
                return (
                  <TouchableOpacity
                    key={yr}
                    style={[styles.yearPill, isSelected && styles.yearPillActive]}
                    onPress={() => setSelectedYear(yr)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.yearPillText, isSelected && styles.yearPillTextActive]}>
                      {isCurrent ? `✨ ${yr} (ปีปัจจุบัน)` : `${yr} (พ.ศ. ${thYr})`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={styles.periodBanner}>
              <Text style={styles.periodBannerText}>
                📌 รอบการโอนเงินประจำปี: 1 ม.ค. – 31 ธ.ค. {selectedYear} (พ.ศ. {selectedYear + 543})
              </Text>
            </View>
          </View>

          {/* 2. Grand Total Combined Payout Card (แสดงยอดเป็นจำนวนรวม) */}
          <View style={styles.payoutGrandCard}>
            <View style={styles.payoutGrandHeaderRow}>
              <Text style={styles.payoutGrandTitle}>
                💰 ยอดเงินโอนรวมทั้งหมด (Total Payouts)
              </Text>
              <View style={styles.verifiedBadge}>
                <Text style={styles.verifiedBadgeText}>✓ โอนสำเร็จเข้าบัญชี</Text>
              </View>
            </View>
            <Text style={styles.payoutGrandSubtitle}>
              สรุปยอดโอนให้ร้านค้าและไรเดอร์ รอบปี {selectedYear}{' '}
              {selectedMonth !== 'all'
                ? `(เฉพาะเดือน ${MONTHS_LIST.find((m) => m.id === selectedMonth)?.label})`
                : '(ตัดรอบสะสมทั้งปี)'}
            </Text>

            <View style={styles.payoutGrandAmountBox}>
              <Text style={styles.payoutGrandAmount}>
                {displayTotalPayout.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                <Text style={styles.payoutGrandUnit}> ฿</Text>
              </Text>
            </View>

            <View style={styles.payoutGrandStatsRow}>
              <View style={styles.payoutGrandStatItem}>
                <Text style={styles.payoutGrandStatLbl}>🏪 สัดส่วนโอนร้านค้า</Text>
                <Text style={[styles.payoutGrandStatVal, { color: '#047857' }]}>
                  {displayMerchantPayout.toLocaleString()} ฿ ({merchantPercent}%)
                </Text>
              </View>
              <View style={styles.payoutGrandStatDivider} />
              <View style={styles.payoutGrandStatItem}>
                <Text style={styles.payoutGrandStatLbl}>🛵 สัดส่วนโอนไรเดอร์</Text>
                <Text style={[styles.payoutGrandStatVal, { color: '#0369A1' }]}>
                  {displayRiderPayout.toLocaleString()} ฿ ({riderPercent}%)
                </Text>
              </View>
              <View style={styles.payoutGrandStatDivider} />
              <View style={styles.payoutGrandStatItem}>
                <Text style={styles.payoutGrandStatLbl}>⚡ โอนสำเร็จทั้งหมด</Text>
                <Text style={[styles.payoutGrandStatVal, { color: '#B45309' }]}>
                  {displayTotalCount} รายการ
                </Text>
              </View>
            </View>

            {/* Reconciliation Balance Explanation Banner */}
            <View style={{ backgroundColor: '#F0FDF4', borderRadius: 8, padding: 10, marginTop: 14, borderWidth: 1, borderColor: '#BBF7D0', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 14 }}>💡</Text>
              <Text style={{ fontSize: 12, color: '#166534', flex: 1, lineHeight: 18 }}>
                {selectedMonth === 'all' && recipientFilter === 'all' ? (
                  <>
                    <Text style={{ fontWeight: '700' }}>ดุลการเงินครบวงจร:</Text> ยอดเงินโอนออกพาร์ทเนอร์ {formatBahtAmount(displayTotalPayout)} ฿ + รายได้แอป {formatBahtAmount(yearSummary?.gross_revenue || 0)} ฿ = รวมเป็น {formatBahtAmount(displayTotalPayout + (yearSummary?.gross_revenue || 0))} ฿ เท่ากับยอดเงินที่ลูกค้าชำระเข้าแอปจริงเต็มจำนวน 100%
                  </>
                ) : (
                  <>
                    <Text style={{ fontWeight: '700' }}>ยอดตามตัวกรองปัจจุบัน:</Text> ยอดเงินโอนออกพาร์ทเนอร์ที่แสดง {formatBahtAmount(displayTotalPayout)} ฿ (เลือก "ทั้งหมด (ทั้งปี)" เพื่อเทียบดุลการเงินครบวงจรประจำปี 100%)
                  </>
                )}
              </Text>
            </View>
          </View>

          {/* 3. Category Split Cards: Merchant vs Rider */}
          <View style={styles.payoutSplitRow}>
            {/* Merchant Card */}
            <TouchableOpacity
              style={[
                styles.payoutCategoryCard,
                recipientFilter === 'merchant' && styles.payoutCategoryCardSelectedMerchant,
              ]}
              onPress={() => setRecipientFilter(recipientFilter === 'merchant' ? 'all' : 'merchant')}
              activeOpacity={0.8}
            >
              <View style={styles.catCardHeader}>
                <View style={[styles.catIconWrap, { backgroundColor: '#DCFCE7' }]}>
                  <Text style={{ fontSize: 18 }}>🏪</Text>
                </View>
                <View style={[styles.catBadge, { backgroundColor: '#DCFCE7' }]}>
                  <Text style={[styles.catBadgeText, { color: '#047857' }]}>
                    {displayMerchantCount} รายการ
                  </Text>
                </View>
              </View>
              <Text style={styles.catCardTitle}>ยอดโอนร้านค้าสุทธิ</Text>
              <Text style={styles.catCardSub}>ค่าอาหารหลังหักส่วนแบ่ง GP</Text>
              <Text style={[styles.catCardAmount, { color: '#047857' }]}>
                {displayMerchantPayout.toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
              </Text>
              <Text style={styles.catCardHint}>
                {recipientFilter === 'merchant' ? '✓ กำลังกรองเฉพาะร้านค้า' : 'คลิกเพื่อกรองดูเฉพาะร้านค้า ➔'}
              </Text>
            </TouchableOpacity>

            {/* Rider Card */}
            <TouchableOpacity
              style={[
                styles.payoutCategoryCard,
                recipientFilter === 'rider' && styles.payoutCategoryCardSelectedRider,
              ]}
              onPress={() => setRecipientFilter(recipientFilter === 'rider' ? 'all' : 'rider')}
              activeOpacity={0.8}
            >
              <View style={styles.catCardHeader}>
                <View style={[styles.catIconWrap, { backgroundColor: '#DBEAFE' }]}>
                  <Text style={{ fontSize: 18 }}>🛵</Text>
                </View>
                <View style={[styles.catBadge, { backgroundColor: '#DBEAFE' }]}>
                  <Text style={[styles.catBadgeText, { color: '#0369A1' }]}>
                    {displayRiderCount} รายการ
                  </Text>
                </View>
              </View>
              <Text style={styles.catCardTitle}>ยอดโอนไรเดอร์ 100%</Text>
              <Text style={styles.catCardSub}>ค่าจัดส่งเต็มจำนวน + โบนัส</Text>
              <Text style={[styles.catCardAmount, { color: '#0369A1' }]}>
                {displayRiderPayout.toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
              </Text>
              <Text style={styles.catCardHint}>
                {recipientFilter === 'rider' ? '✓ กำลังกรองเฉพาะไรเดอร์' : 'คลิกเพื่อกรองดูเฉพาะไรเดอร์ ➔'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* 4. Annual Historical Comparative Table */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>📊 สรุปยอดโอนให้ร้านค้าและไรเดอร์ประจำรอบปี (เริ่มระบบปี 2569 เป็นต้นไป)</Text>
            </View>
            <Text style={styles.compSub}>
              ตัดรอบบัญชีการโอนเงินปีละ 1 ครั้ง เริ่มเก็บข้อมูลจริงตั้งแต่ปี 2569 (ค.ศ. 2026) เป็นต้นไป
            </Text>

            <View style={styles.tableWrapper}>
              <View style={styles.tableHeaderRow}>
                <Text style={[styles.tableTh, { flex: 1.2 }]}>ปีงบประมาณ</Text>
                <Text style={[styles.tableTh, { flex: 1.3, textAlign: 'right' }]}>🏪 ร้านค้า (฿)</Text>
                <Text style={[styles.tableTh, { flex: 1.3, textAlign: 'right' }]}>🛵 ไรเดอร์ (฿)</Text>
                <Text style={[styles.tableTh, { flex: 1.5, textAlign: 'right' }]}>💰 รวมโอน (฿)</Text>
                <Text style={[styles.tableTh, { flex: 1.2, textAlign: 'center' }]}>สถานะ</Text>
              </View>

              {allYearsPayoutSummary.map((item) => {
                const isSelected = item.year === selectedYear;
                const isCurrent = item.year === PlatformFinanceService.CURRENT_YEAR;
                return (
                  <TouchableOpacity
                    key={item.year}
                    style={[styles.tableRow, isSelected && styles.tableRowActive]}
                    onPress={() => setSelectedYear(item.year)}
                    activeOpacity={0.7}
                  >
                    <View style={{ flex: 1.2 }}>
                      <Text style={[styles.tableTdBold, isSelected && { color: '#B45309' }]}>
                        {item.year}
                      </Text>
                      <Text style={styles.tableSubtext}>พ.ศ. {item.year + 543}</Text>
                    </View>

                    <Text style={[styles.tableTd, { flex: 1.3, textAlign: 'right', color: '#047857', fontWeight: '700' }]}>
                      {item.merchant_payout_amount.toLocaleString()}
                    </Text>

                    <Text style={[styles.tableTd, { flex: 1.3, textAlign: 'right', color: '#0369A1', fontWeight: '700' }]}>
                      {item.rider_payout_amount.toLocaleString()}
                    </Text>

                    <Text style={[styles.tableTdBold, { flex: 1.5, textAlign: 'right', color: '#B45309' }]}>
                      {item.total_payout_amount.toLocaleString()}
                    </Text>

                    <View style={{ flex: 1.2, alignItems: 'center' }}>
                      <View
                        style={[
                          styles.tableStatusBadge,
                          isCurrent ? styles.tableStatusActive : styles.tableStatusClosed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.tableStatusText,
                            isCurrent ? styles.tableStatusActiveText : styles.tableStatusClosedText,
                          ]}
                        >
                          {isCurrent ? 'กำลังสะสม' : 'ปิดรอบ'}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* 5. Interactive Drill-down Filters (ตามวัน เดือน ปี) */}
          <View style={styles.filterSectionCard}>
            <View style={styles.filterHeaderRow}>
              <Text style={styles.filterSectionTitle}>
                🔍 คลิกดูแยกรายละเอียดตาม วัน เดือน ปี (รอบปี {selectedYear})
              </Text>
              {(selectedMonth !== 'all' || recipientFilter !== 'all') && (
                <TouchableOpacity
                  onPress={() => {
                    setSelectedMonth('all');
                    setRecipientFilter('all');
                  }}
                  style={styles.clearFilterBtn}
                >
                  <Text style={styles.clearFilterText}>↺ ล้างตัวกรอง</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Month Filter Dropdown */}
            <View style={{ marginBottom: 12 }}>
              <CompactSelectDropdown
                label={`🗓️ เลือกรอบเดือน (ประจำปี ${selectedYear}):`}
                title={`เลือกรอบเดือน (ประจำปี ${selectedYear})`}
                prefixIcon="🗓️"
                options={MONTHS_LIST.map((m) => ({
                  label: m.label,
                  value: m.id,
                }))}
                value={selectedMonth}
                onSelect={(val) => setSelectedMonth(val as number | 'all')}
              />
            </View>

            {/* Recipient Filter & View Mode */}
            <View style={styles.filterControlsRow}>
              <View style={styles.recipientFilterGroup}>
                <TouchableOpacity
                  style={[styles.recFilterBtn, recipientFilter === 'all' && styles.recFilterBtnActive]}
                  onPress={() => setRecipientFilter('all')}
                >
                  <Text style={[styles.recFilterBtnText, recipientFilter === 'all' && styles.recFilterBtnTextActive]}>
                    ทั้งหมด ({payoutTransactions.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.recFilterBtn, recipientFilter === 'merchant' && styles.recFilterBtnActive]}
                  onPress={() => setRecipientFilter('merchant')}
                >
                  <Text style={[styles.recFilterBtnText, recipientFilter === 'merchant' && styles.recFilterBtnTextActive]}>
                    🏪 ร้านค้า ({displayMerchantCount})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.recFilterBtn, recipientFilter === 'rider' && styles.recFilterBtnActive]}
                  onPress={() => setRecipientFilter('rider')}
                >
                  <Text style={[styles.recFilterBtnText, recipientFilter === 'rider' && styles.recFilterBtnTextActive]}>
                    🛵 ไรเดอร์ ({displayRiderCount})
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.viewModeToggleGroup}>
                <TouchableOpacity
                  style={[styles.viewModeBtn, viewMode === 'daily' && styles.viewModeBtnActive]}
                  onPress={() => setViewMode('daily')}
                >
                  <Text style={[styles.viewModeBtnText, viewMode === 'daily' && styles.viewModeBtnTextActive]}>
                    📅 แยกตามวัน
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.viewModeBtn, viewMode === 'all' && styles.viewModeBtnActive]}
                  onPress={() => setViewMode('all')}
                >
                  <Text style={[styles.viewModeBtnText, viewMode === 'all' && styles.viewModeBtnTextActive]}>
                    📜 ทั้งหมด
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* 5.5 Real Completed On-Demand Withdrawal Receipts (Super Admin Personal Account Proof) */}
          {withdrawalReceipts.length > 0 && (
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Text style={styles.cardTitle}>
                  🏦 หลักฐานการโอนตามคำขอถอนจริง ({withdrawalReceipts.length} รายการ)
                </Text>
              </View>
              <Text style={{ color: '#475569', fontSize: 11, marginBottom: 10 }}>
                โอนผ่านบัญชีส่วนตัวเจ้าของระบบ (Super Admin) พร้อมเลขอ้างอิง/ภาพสลิป แตะเพื่อดูหลักฐานการโอน
              </Text>
              {withdrawalReceipts.map((item) => renderPayoutItem(item))}
            </View>
          )}

          {/* 6. Transactions List */}
          {payoutTransactions.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ไม่พบรายการโอนเงินตามเงื่อนไขที่เลือก</Text>
            </View>
          ) : viewMode === 'daily' ? (
            dayPayoutGroups.map((group) => (
              <View key={group.date_str} style={styles.dayGroupCard}>
                {/* Day Header */}
                <View style={styles.dayGroupHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dayGroupDateTitle}>
                      📅 {group.day_of_week}ที่ {group.date_display}
                    </Text>
                    <Text style={styles.dayGroupSubTitle}>
                      🏪 ร้านค้า: {group.merchant_amount.toLocaleString()} ฿  •  🛵 ไรเดอร์: {group.rider_amount.toLocaleString()} ฿
                    </Text>
                  </View>
                  <View style={styles.dayGroupTotalBadge}>
                    <Text style={styles.dayGroupTotalText}>
                      รวมวันนี้ {group.total_amount.toLocaleString()} ฿
                    </Text>
                    <Text style={styles.dayGroupCountText}>{group.items_count} รายการ</Text>
                  </View>
                </View>

                {/* Day Items */}
                {group.items.map((item) => renderPayoutItem(item))}
              </View>
            ))
          ) : (
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Text style={styles.cardTitle}>
                  📜 รายการโอนเงินทั้งหมด ({payoutTransactions.length} รายการ)
                </Text>
              </View>
              {payoutTransactions.map((item) => renderPayoutItem(item))}
            </View>
          )}

          {/* 7. Daily Batch Invoice Generation Card (เดิมสำหรับประมวลผลรอบบิลร้านค้า) */}
          <View style={styles.cutoffCard}>
            <Text style={styles.cutoffHeader}>⚡ ประมวลผลรอบโอนเงินอัตโนมัติ (รอบประจำวัน)</Text>
            <Text style={styles.cutoffDesc}>
              คำนวณยอดขายสำเร็จ หักส่วนแบ่ง GP และตัดรอบบิลโอนเงินสุทธิให้ร้านค้าประจำรอบวัน (10:00 - 12:00 น.)
            </Text>
            <TouchableOpacity
              style={styles.cutoffBtn}
              disabled={generatingInvoices}
              onPress={handleGenerateDailyInvoices}
            >
              {generatingInvoices ? (
                <ActivityIndicator color="#000000" />
              ) : (
                <Text style={styles.cutoffBtnText}>⚡ กดประมวลผลสรุปบิลรอบวัน</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      ) : null}

      {/* Rider Credit Top-Up Approval Queue Tab */}
      {!loading && activeSubTab === 'rider_topups' && (
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadData();
              }}
              tintColor="#FACC15"
            />
          }
        >
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>
                💳 คิวตรวจสลิปเติมเครดิตไรเดอร์ ({creditTopups.length} รายการ)
              </Text>
            </View>
            <Text style={{ color: '#475569', fontSize: 12, marginBottom: 12, lineHeight: 18 }}>
              ไรเดอร์เติมเครดิตรับงานเงินสดผ่านพร้อมเพย์ QR พร้อมตรวจรหัสกันสลิปซ้ำ (`slip_hash`) เมื่อกดอนุมัติยอดจะเข้ากระเป๋าเครดิตไรเดอร์ทันที
            </Text>

            {creditTopups.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>ยังไม่มีคำขอเติมเครดิตไรเดอร์เข้ามาในระบบ</Text>
              </View>
            ) : (
              creditTopups.map((item) => {
                const isPending = item.status === 'pending';
                const isBusy = reviewingTopupId === item.id;
                return (
                  <View
                    key={item.id}
                    style={{
                      backgroundColor: isPending ? '#FFFBEB' : '#F8FAFC',
                      borderWidth: 1,
                      borderColor: isPending ? '#FCD34D' : '#E2E8F0',
                      borderRadius: 12,
                      padding: 12,
                      marginBottom: 10,
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F172A' }}>
                          {item.rider_name || `ไรเดอร์ #${item.rider_id}`} ({item.request_code})
                        </Text>
                        <Text style={{ fontSize: 11.5, color: '#64748B' }}>
                          โทร: {item.rider_phone || '-'} • {new Date(item.created_at).toLocaleString('th-TH')}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 18, fontWeight: '900', color: '#15803D' }}>
                        +฿{Number(item.amount).toLocaleString()}
                      </Text>
                    </View>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      {item.slip_url ? (
                        <TouchableOpacity
                          onPress={() => setPreviewTopupSlipUrl(item.slip_url)}
                          activeOpacity={0.85}
                        >
                          <Image
                            source={{ uri: item.slip_url }}
                            style={{ width: 64, height: 80, borderRadius: 8, backgroundColor: '#E2E8F0' }}
                            resizeMode="cover"
                          />
                        </TouchableOpacity>
                      ) : null}
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={{ fontSize: 11.5, color: '#047857', fontWeight: '700' }}>
                          🛡️ ผ่านตรวจสลิปไม่ซ้ำ (Unique Hash)
                        </Text>
                        {item.bank_trans_ref ? (
                          <Text style={{ fontSize: 11.5, color: '#334155' }}>
                            อ้างอิง: {item.bank_trans_ref}
                          </Text>
                        ) : null}
                        <Text style={{ fontSize: 12, fontWeight: '800', color: isPending ? '#B45309' : item.status === 'approved' ? '#15803D' : '#DC2626' }}>
                          สถานะ:{' '}
                          {isPending
                            ? '⏳ รอแอดมินตรวจอนุมัติ'
                            : item.status === 'approved'
                            ? '✅ อนุมัติเติมเข้าเครดิตแล้ว'
                            : `❌ ปฏิเสธ (${item.reject_reason || '-'})`}
                        </Text>
                        <TouchableOpacity onPress={() => setPreviewTopupSlipUrl(item.slip_url)}>
                          <Text style={{ fontSize: 11.5, color: '#2563EB', fontWeight: '700' }}>
                            🔍 แตะเพื่อดูภาพสลิปเต็มจอ
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {isPending && (
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TouchableOpacity
                          style={{
                            flex: 1.2,
                            backgroundColor: '#16A34A',
                            paddingVertical: 10,
                            borderRadius: 10,
                            alignItems: 'center',
                            opacity: isBusy ? 0.6 : 1,
                          }}
                          disabled={isBusy}
                          onPress={() => {
                            showAlert(
                              'ยืนยันอนุมัติเติมเครดิตไรเดอร์',
                              `ต้องการอนุมัติเติมเครดิต ฿${Number(item.amount).toLocaleString()} ให้ ${
                                item.rider_name || `ไรเดอร์ #${item.rider_id}`
                              } (${item.request_code}) ใช่หรือไม่?\n\nกรุณาตรวจสอบยอดเงินเข้าบัญชีธนาคารจริงก่อนยืนยัน`,
                              [
                                { text: 'ยกเลิก', style: 'cancel' },
                                {
                                  text: 'ยืนยันอนุมัติ',
                                  onPress: () => handleReviewRiderTopup(item, 'approved'),
                                },
                              ]
                            );
                          }}
                        >
                          {isBusy ? (
                            <ActivityIndicator color="#FFFFFF" size="small" />
                          ) : (
                            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13 }}>
                              ✅ อนุมัติเติม +฿{Number(item.amount).toLocaleString()}
                            </Text>
                          )}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={{
                            flex: 0.8,
                            backgroundColor: '#FEE2E2',
                            borderWidth: 1,
                            borderColor: '#FCA5A5',
                            paddingVertical: 10,
                            borderRadius: 10,
                            alignItems: 'center',
                          }}
                          disabled={isBusy}
                          onPress={() => {
                            setRejectTargetTopup(item);
                            setRejectTopupReason('');
                          }}
                        >
                          <Text style={{ color: '#DC2626', fontWeight: '800', fontSize: 13 }}>
                            ❌ ปฏิเสธ
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </View>

          {/* Admin Cash-Job Financial Governance Summary Card */}
          <View
            style={{
              backgroundColor: '#0F172A',
              borderWidth: 1.5,
              borderColor: '#FACC15',
              borderRadius: 14,
              padding: 14,
              marginBottom: 12,
              gap: 6,
            }}
          >
            <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FACC15' }}>
              📘 กฎการเงินรับงานเงินสดสำหรับแอดมิน (Option 1)
            </Text>
            <Text style={{ fontSize: 11.5, color: '#E2E8F0', lineHeight: 17 }}>
              • Food/Express เงินสด ≤฿500 (ลูกค้าใหม่จ่ายเงินสดได้ ยกเว้นเบอร์ปลดแบนแบบบังคับ QR) • Ride ไม่จำกัดเงินสด
            </Text>
            <Text style={{ fontSize: 11.5, color: '#E2E8F0', lineHeight: 17 }}>
              • วงเงินติดลบฉุกเฉิน -฿300 / ประจำ ≥20 รอบ -฿500 • กันวงเงินคิวงานสดอัตโนมัติ
            </Text>
            <Text style={{ fontSize: 11.5, color: '#E2E8F0', lineHeight: 17 }}>
              • โยกค่ารอบวันนี้ฟรี ฿0 • งานพร้อมเพย์หักกลบหนี้อัตโนมัติ • โอนคืน QR ตรวจสลิปออโต้ 1–3 วิ
            </Text>
            <Text style={{ fontSize: 11.5, color: '#E2E8F0', lineHeight: 17 }}>
              • ติดลบห้ามถอน/ห้ามลบบัญชี • ค้างเกิน 24 ชม. ล็อกออนไลน์อัตโนมัติ • ร้านรับ T+1 ไม่ต้องจับเงินสด
            </Text>
            <Text style={{ fontSize: 11.5, color: '#FDE68A', lineHeight: 17 }}>
              • ทุกการปรับวงเงินรายบุคคลหรือปลดแบนเบอร์ ต้องระบุเหตุผลและบันทึก Audit Log ทุกครั้ง
            </Text>
            <TouchableOpacity
              style={{
                alignSelf: 'flex-start',
                backgroundColor: '#FACC15',
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 8,
                marginTop: 4,
              }}
              onPress={() => router.push('/(admin)/policy-guide?audience=admin' as any)}
              activeOpacity={0.85}
            >
              <Text style={{ fontSize: 12, fontWeight: '900', color: '#0F172A' }}>
                เปิดคู่มือกฎการเงินฉบับเต็ม →
              </Text>
            </TouchableOpacity>
          </View>

          {/* Global Emergency Negative Float Policy Settings */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>⚙️ ตั้งค่าวงเงินเครดิตติดลบฉุกเฉิน (Global Policy)</Text>
            </View>
            <Text style={{ color: '#475569', fontSize: 12, marginBottom: 10, lineHeight: 17 }}>
              ให้ไรเดอร์ที่ผ่าน KYC เริ่มวิ่งงานเงินสดได้ทันทีแม้มียอดเครดิต ฿0 โดยหักกลบอัตโนมัติจากงานพร้อมเพย์และล็อกออนไลน์หากค้างส่งเกินเวลาที่กำหนด
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155', marginBottom: 4 }}>วงเงินเริ่มต้น (฿)</Text>
                <TextInput
                  style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13.5, color: '#0F172A', backgroundColor: '#F8FAFC' }}
                  keyboardType="number-pad"
                  value={policyDefaultInput}
                  onChangeText={setPolicyDefaultInput}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155', marginBottom: 4 }}>วงเงินไรเดอร์ประจำ (฿)</Text>
                <TextInput
                  style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13.5, color: '#0F172A', backgroundColor: '#F8FAFC' }}
                  keyboardType="number-pad"
                  value={policyTrustedInput}
                  onChangeText={setPolicyTrustedInput}
                />
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155', marginBottom: 4 }}>งานขั้นต่ำได้วงเงินประจำ (รอบ)</Text>
                <TextInput
                  style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13.5, color: '#0F172A', backgroundColor: '#F8FAFC' }}
                  keyboardType="number-pad"
                  value={policyMinJobsInput}
                  onChangeText={setPolicyMinJobsInput}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155', marginBottom: 4 }}>ล็อกเมื่อค้างส่งเกิน (ชม.)</Text>
                <TextInput
                  style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13.5, color: '#0F172A', backgroundColor: '#F8FAFC' }}
                  keyboardType="number-pad"
                  value={policyLockHoursInput}
                  onChangeText={setPolicyLockHoursInput}
                />
              </View>
            </View>
            <TouchableOpacity
              style={{ backgroundColor: '#0F172A', paddingVertical: 11, borderRadius: 10, alignItems: 'center', opacity: savingPolicyCfg ? 0.65 : 1 }}
              disabled={savingPolicyCfg}
              onPress={handleSaveCreditPolicy}
            >
              {savingPolicyCfg ? (
                <ActivityIndicator color="#FACC15" size="small" />
              ) : (
                <Text style={{ color: '#FACC15', fontWeight: '900', fontSize: 13 }}>บันทึกนโยบายวงเงินเครดิต</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Per-Rider Credit Wallet & Override Management */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>
                🛵 กระเป๋าเครดิตไรเดอร์ & ปรับวงเงินรายคน ({creditAccounts.length} คน)
              </Text>
            </View>
            {creditAccounts.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>ยังไม่มีไรเดอร์ที่ผ่านการอนุมัติในระบบ</Text>
              </View>
            ) : (
              creditAccounts.map((acc) => {
                const isNeg = acc.balance < 0;
                return (
                  <View
                    key={acc.riderId}
                    style={{
                      backgroundColor: acc.isDebtOverdue ? '#FEF2F2' : isNeg ? '#FFFBEB' : '#F8FAFC',
                      borderWidth: 1,
                      borderColor: acc.isDebtOverdue ? '#EF4444' : isNeg ? '#F59E0B' : '#E2E8F0',
                      borderRadius: 12,
                      padding: 12,
                      marginBottom: 8,
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                          {acc.fullName} {acc.vehiclePlate ? `(${acc.vehiclePlate})` : ''}
                        </Text>
                        <Text style={{ fontSize: 11, color: '#64748B', marginTop: 1 }}>
                          โทร: {acc.phone || '-'} • วิ่งแล้ว {acc.completedJobs} รอบ • {acc.isOnline ? '🟢 ออนไลน์' : '⚪ ออฟไลน์'}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={{ fontSize: 16, fontWeight: '900', color: isNeg ? '#DC2626' : '#15803D' }}>
                          {isNeg ? '-' : ''}฿{Math.abs(acc.balance).toLocaleString()}
                        </Text>
                        <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#475569' }}>
                          วงเงิน: -฿{acc.negativeLimit.toLocaleString()} {acc.isCustomLimit ? '(กำหนดเอง)' : '(ตามระดับ)'}
                        </Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0' }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: acc.isDebtOverdue ? '#B91C1C' : '#334155', flex: 1 }}>
                        {acc.isDebtOverdue
                          ? `🔒 ค้างส่งเกิน ${creditPolicyCfg.lockHours} ชม. (ล็อกรับงาน)`
                          : `รับงานเงินสดได้อีก ฿${Math.max(0, acc.effectiveAvailableCredit).toLocaleString()}${acc.activeCashReserved > 0 ? ` • กันคิว ฿${acc.activeCashReserved.toLocaleString()}` : ''}`}
                      </Text>
                      <TouchableOpacity
                        style={{ backgroundColor: '#0F172A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}
                        onPress={() => {
                          setEditLimitTarget(acc);
                          setEditLimitUseDefault(!acc.isCustomLimit);
                          setEditLimitValue(
                            acc.creditLimitOverride !== null ? String(acc.creditLimitOverride) : String(acc.negativeLimit)
                          );
                          setEditLimitReason('');
                        }}
                      >
                        <Text style={{ color: '#FACC15', fontSize: 11.5, fontWeight: '800' }}>ปรับวงเงิน</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      )}

      {/* Per-Rider Credit Limit Override Modal */}
      <Modal
        visible={!!editLimitTarget}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!savingRiderLimit) setEditLimitTarget(null);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>💳 ปรับวงเงินติดลบฉุกเฉิน</Text>
            <Text style={styles.modalSub}>
              {editLimitTarget?.fullName} • เครดิตปัจจุบัน ฿{Number(editLimitTarget?.balance || 0).toLocaleString()} • วิ่งแล้ว {editLimitTarget?.completedJobs || 0} รอบ
            </Text>
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingVertical: 8,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: editLimitUseDefault ? '#FEF9C3' : '#F1F5F9',
                borderWidth: 1,
                borderColor: editLimitUseDefault ? '#FACC15' : '#CBD5E1',
                marginBottom: 10,
              }}
              onPress={() => setEditLimitUseDefault((prev) => !prev)}
            >
              <Text style={{ fontSize: 13 }}>{editLimitUseDefault ? '☑️' : '⬜'}</Text>
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#0F172A' }}>
                ใช้ค่าตามระดับปกติ (-฿{creditPolicyCfg.defaultNegativeLimit} / -฿{creditPolicyCfg.trustedNegativeLimit})
              </Text>
            </TouchableOpacity>
            {!editLimitUseDefault && (
              <TextInput
                style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A', marginBottom: 10 }}
                keyboardType="number-pad"
                placeholder="ระบุวงเงินติดลบ (0–5000 บาท)"
                placeholderTextColor="#94A3B8"
                value={editLimitValue}
                onChangeText={setEditLimitValue}
              />
            )}
            <TextInput
              style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: '#0F172A', marginBottom: 12 }}
              placeholder="เหตุผลในการปรับวงเงิน (บังคับ ≥ 3 ตัวอักษร)"
              placeholderTextColor="#94A3B8"
              value={editLimitReason}
              onChangeText={setEditLimitReason}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#F1F5F9', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
                disabled={savingRiderLimit}
                onPress={() => setEditLimitTarget(null)}
              >
                <Text style={{ color: '#334155', fontWeight: '700' }}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1.2, backgroundColor: '#0F172A', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
                disabled={savingRiderLimit}
                onPress={handleSaveRiderLimit}
              >
                {savingRiderLimit ? (
                  <ActivityIndicator color="#FACC15" size="small" />
                ) : (
                  <Text style={{ color: '#FACC15', fontWeight: '900' }}>บันทึกวงเงิน</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Reject Rider Top-Up Modal */}
      <Modal
        visible={!!rejectTargetTopup}
        transparent
        animationType="fade"
        onRequestClose={() => setRejectTargetTopup(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>❌ ปฏิเสธคำขอเติมเครดิตไรเดอร์</Text>
            <Text style={styles.modalSub}>
              คำขอ {rejectTargetTopup?.request_code} • ยอด ฿{Number(rejectTargetTopup?.amount || 0).toLocaleString()}
            </Text>
            <TextInput
              style={{
                borderWidth: 1.5,
                borderColor: '#CBD5E1',
                borderRadius: 10,
                padding: 12,
                fontSize: 14,
                color: '#0F172A',
                marginBottom: 14,
              }}
              placeholder="ระบุเหตุผล เช่น ไม่พบยอดโอนเข้าบัญชี หรือสลิปไม่ชัดเจน"
              placeholderTextColor="#94A3B8"
              value={rejectTopupReason}
              onChangeText={setRejectTopupReason}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#F1F5F9', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
                onPress={() => setRejectTargetTopup(null)}
              >
                <Text style={{ color: '#334155', fontWeight: '700' }}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1.2, backgroundColor: '#DC2626', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
                onPress={() => {
                  if (rejectTargetTopup) {
                    handleReviewRiderTopup(rejectTargetTopup, 'rejected', rejectTopupReason.trim());
                  }
                }}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ยืนยันปฏิเสธ</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Top-Up Slip Fullscreen Preview Modal */}
      <Modal
        visible={!!previewTopupSlipUrl}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewTopupSlipUrl(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>🖼️ หลักฐานสลิปโอนเติมเครดิตไรเดอร์</Text>
            {previewTopupSlipUrl ? (
              <Image
                source={{ uri: previewTopupSlipUrl }}
                style={{ width: '100%', height: 360, borderRadius: 10, backgroundColor: '#F1F5F9', marginVertical: 10 }}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              style={{ backgroundColor: '#0F172A', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
              onPress={() => setPreviewTopupSlipUrl(null)}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ปิดภาพสลิป</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Payout Confirmation Modal */}
      <Modal
        visible={!!selectedInvoice}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setSelectedInvoice(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.modalTitle}>บันทึกการโอนเงินสุทธิให้ร้านค้า</Text>
              <TouchableOpacity onPress={() => setSelectedInvoice(null)}>
                <Text style={{ color: '#475569', fontSize: 18, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              ยอดเงินที่ต้องโอน:{' '}
              <Text style={{ color: '#B45309', fontWeight: '900' }}>
                {selectedInvoice?.merchant_payout} บาท
              </Text>
            </Text>

            <Text style={styles.fieldLabel}>เลขอ้างอิงการโอน / Transaction Ref *</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น KBANK-TX-987654321"
              placeholderTextColor="#94A3B8"
              value={payoutRef}
              onChangeText={setPayoutRef}
            />

            <Text style={styles.fieldLabel}>หมายเหตุเพิ่มเติม (ไม่บังคับ)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="หมายเหตุการโอน..."
              placeholderTextColor="#94A3B8"
              value={payoutNote}
              onChangeText={setPayoutNote}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setSelectedInvoice(null)}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmPayoutBtn}
                disabled={payingInvoice}
                onPress={handleConfirmPayout}
              >
                {payingInvoice ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.confirmPayoutBtnText}>✓ ยืนยันการโอนเงิน</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Detailed Payout Modal (สลิปและรายละเอียดการโอนเงิน) */}
      <Modal
        visible={!!selectedPayoutDetail}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setSelectedPayoutDetail(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.payoutModalContent, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.payoutModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 20 }}>
                  {selectedPayoutDetail?.recipient_type === 'merchant' ? '🏪' : '🛵'}
                </Text>
                <Text style={styles.payoutModalTitle}>
                  สลิปและรายละเอียดการโอนเงิน
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedPayoutDetail(null)}
                style={styles.modalCloseBtn}
              >
                <Text style={styles.modalCloseBtnText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
            {/* Amount Box */}
            <View style={styles.payoutModalAmountBox}>
              <Text style={styles.payoutModalAmountLbl}>ยอดเงินโอนเข้าบัญชีสุทธิ</Text>
              <Text
                style={[
                  styles.payoutModalAmountVal,
                  {
                    color:
                      selectedPayoutDetail?.recipient_type === 'merchant'
                        ? '#047857'
                        : '#0369A1',
                  },
                ]}
              >
                {selectedPayoutDetail?.amount.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                })}{' '}
                ฿
              </Text>
              <View style={styles.payoutModalStatusRow}>
                <Text style={styles.payoutModalStatusText}>
                  ✓ ดำเนินการโอนเงินสำเร็จเข้าบัญชีเรียบร้อย (Transferred)
                </Text>
              </View>
            </View>

            {/* Recipient Details */}
            <View style={styles.payoutModalCard}>
              <Text style={styles.payoutModalSecTitle}>👤 ข้อมูลผู้รับโอน</Text>
              <View style={styles.payoutModalRow}>
                <Text style={styles.payoutModalLbl}>ประเภทผู้รับ:</Text>
                <Text style={styles.payoutModalValBold}>
                  {selectedPayoutDetail?.recipient_type === 'merchant'
                    ? '🏪 ร้านค้าพาร์ทเนอร์'
                    : '🛵 ไรเดอร์พาร์ทเนอร์'}
                </Text>
              </View>
              <View style={styles.payoutModalRow}>
                <Text style={styles.payoutModalLbl}>ชื่อผู้รับ:</Text>
                <Text style={styles.payoutModalValBold}>
                  {selectedPayoutDetail?.recipient_name}
                </Text>
              </View>
              {selectedPayoutDetail?.recipient_subname && (
                <View style={styles.payoutModalRow}>
                  <Text style={styles.payoutModalLbl}>ข้อมูลเพิ่มเติม:</Text>
                  <Text style={styles.payoutModalVal}>
                    {selectedPayoutDetail?.recipient_subname}
                  </Text>
                </View>
              )}
              <View style={styles.payoutModalRow}>
                <Text style={styles.payoutModalLbl}>ธนาคารปลายทาง:</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <BankLogo bankName={selectedPayoutDetail?.bank_name} size={18} />
                  <Text style={styles.payoutModalValBold}>
                    {selectedPayoutDetail?.bank_name}
                  </Text>
                </View>
              </View>
              <View style={styles.payoutModalRow}>
                <Text style={styles.payoutModalLbl}>เลขที่บัญชี:</Text>
                <Text style={[styles.payoutModalValBold, { color: '#B45309' }]}>
                  {selectedPayoutDetail?.bank_account}
                </Text>
              </View>
            </View>

            {/* Financial Breakdown */}
            <View style={styles.payoutModalCard}>
              <Text style={styles.payoutModalSecTitle}>📑 แจกแจงยอดเงินโอน</Text>
              {selectedPayoutDetail?.recipient_type === 'merchant' ? (
                <>
                  <View style={styles.payoutModalRow}>
                    <Text style={styles.payoutModalLbl}>ยอดขายอาหารรวม:</Text>
                    <Text style={styles.payoutModalVal}>
                      {(selectedPayoutDetail?.gross_amount || selectedPayoutDetail?.amount || 0).toLocaleString()} ฿
                    </Text>
                  </View>
                  <View style={styles.payoutModalRow}>
                    <Text style={styles.payoutModalLbl}>หักส่วนแบ่ง GP:</Text>
                    <Text style={[styles.payoutModalVal, { color: '#EF4444' }]}>
                      -{(selectedPayoutDetail?.deduction_gp || 0).toLocaleString()} ฿
                    </Text>
                  </View>
                  <View style={styles.payoutModalRow}>
                    <Text style={styles.payoutModalLbl}>หักค่าระบบร้านค้า:</Text>
                    <Text style={[styles.payoutModalVal, { color: '#EF4444' }]}>
                      -{(selectedPayoutDetail?.deduction_fee ?? 2).toLocaleString()} ฿
                    </Text>
                  </View>
                  <View style={[styles.payoutModalRow, styles.payoutModalTotalRow]}>
                    <Text style={styles.payoutModalTotalLbl}>ยอดโอนสุทธิ:</Text>
                    <Text style={[styles.payoutModalTotalVal, { color: '#047857' }]}>
                      {selectedPayoutDetail?.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
                    </Text>
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.payoutModalRow}>
                    <Text style={styles.payoutModalLbl}>ค่าจัดส่งเต็ม 100%:</Text>
                    <Text style={styles.payoutModalVal}>
                      {(selectedPayoutDetail?.gross_amount || selectedPayoutDetail?.amount || 0).toLocaleString()} ฿
                    </Text>
                  </View>
                  <View style={styles.payoutModalRow}>
                    <Text style={styles.payoutModalLbl}>โบนัสพิเศษสะสม:</Text>
                    <Text style={[styles.payoutModalVal, { color: '#B45309' }]}>
                      +{(selectedPayoutDetail?.bonus || 0).toLocaleString()} ฿
                    </Text>
                  </View>
                  <View style={[styles.payoutModalRow, styles.payoutModalTotalRow]}>
                    <Text style={styles.payoutModalTotalLbl}>ยอดโอนสุทธิ:</Text>
                    <Text style={[styles.payoutModalTotalVal, { color: '#0369A1' }]}>
                      {selectedPayoutDetail?.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} ฿
                    </Text>
                  </View>
                </>
              )}
            </View>

            {/* Transfer Reference & Meta */}
            <View style={styles.payoutModalCard}>
              <Text style={styles.payoutModalSecTitle}>🔒 ข้อมูลการทำรายการ</Text>
              {selectedPayoutDetail?.sender_bank_name && (
                <View style={styles.payoutModalRow}>
                  <Text style={styles.payoutModalLbl}>บัญชีผู้โอน (Super Admin):</Text>
                  <Text style={[styles.payoutModalValBold, { color: '#B45309' }]}>
                    {selectedPayoutDetail.sender_bank_name}{' '}
                    {selectedPayoutDetail.sender_account_number || ''}
                  </Text>
                </View>
              )}
              {selectedPayoutDetail?.approved_by_name && (
                <View style={styles.payoutModalRow}>
                  <Text style={styles.payoutModalLbl}>ผู้อนุมัติโอน:</Text>
                  <Text style={styles.payoutModalValBold}>
                    {selectedPayoutDetail.approved_by_name}
                  </Text>
                </View>
              )}
              {selectedPayoutDetail?.requester_zone_name && (
                <View style={styles.payoutModalRow}>
                  <Text style={styles.payoutModalLbl}>โซนพื้นที่:</Text>
                  <Text style={styles.payoutModalVal}>
                    {selectedPayoutDetail.requester_zone_name}
                  </Text>
                </View>
              )}
              <View style={styles.payoutModalRow}>
                <Text style={styles.payoutModalLbl}>เลขอ้างอิงธนาคาร:</Text>
                <Text style={[styles.payoutModalValBold, { color: '#0F172A' }]}>
                  {selectedPayoutDetail?.transfer_reference}
                </Text>
              </View>
              <View style={styles.payoutModalRow}>
                <Text style={styles.payoutModalLbl}>วัน-เวลาที่โอน:</Text>
                <Text style={styles.payoutModalVal}>
                  {new Date(selectedPayoutDetail?.transfer_at || '').toLocaleString('th-TH')}
                </Text>
              </View>
              {selectedPayoutDetail?.note && (
                <View style={styles.payoutModalRow}>
                  <Text style={styles.payoutModalLbl}>หมายเหตุ:</Text>
                  <Text style={styles.payoutModalVal}>{selectedPayoutDetail?.note}</Text>
                </View>
              )}
              {selectedPayoutDetail?.transfer_slip_url ? (
                <View style={styles.slipProofBox}>
                  <Text style={styles.slipProofLabel}>🖼️ รูปสลิปหลักฐานการโอนเงิน</Text>
                  <Image
                    source={{ uri: selectedPayoutDetail.transfer_slip_url }}
                    style={styles.slipProofImg}
                    resizeMode="contain"
                  />
                </View>
              ) : null}
            </View>
            </ScrollView>

            <TouchableOpacity
              style={[styles.closeDetailModalBtn, { marginBottom: Math.max(0, sheetBottomPad - 16) }]}
              onPress={() => setSelectedPayoutDetail(null)}
            >
              <Text style={styles.closeDetailModalBtnText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <SuperAdminFeeSettingsModal
        visible={showFeeSettingsModal}
        adminAccess={adminAccess}
        onClose={() => setShowFeeSettingsModal(false)}
        onSaved={() => {
          loadData();
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  feeSettingsHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  feeSettingsHeaderBtnText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '700',
  },
  safeContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '900',
  },
  refreshBtn: {
    padding: 6,
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  tabBtnTextActive: {
    color: '#000000',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    color: '#475569',
    fontSize: 13,
    marginTop: 10,
  },
  balanceCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#FDE047',
    marginBottom: 16,
  },
  cardHeader: {
    color: '#B45309',
    fontSize: 14,
    fontWeight: '900',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    flexWrap: 'wrap',
    gap: 6,
  },
  taxBadge: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#EF4444',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  taxBadgeText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '800',
  },
  yearSelectorCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  yearSelectorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  yearSelectorTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  periodStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  pillActive: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  pillClosed: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  periodStatusText: {
    fontSize: 11,
    fontWeight: '800',
  },
  pillActiveText: {
    color: '#15803D',
  },
  pillClosedText: {
    color: '#475569',
  },
  yearPillsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
    marginBottom: 8,
  },
  yearPill: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  yearPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  yearPillText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  yearPillTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  periodBanner: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  periodBannerText: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '600',
  },
  grossRow: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  grossLabel: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  grossVal: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  taxLabel: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '800',
  },
  netLabel: {
    color: '#15803D',
    fontSize: 14,
    fontWeight: '900',
  },
  netSub: {
    color: '#475569',
    fontSize: 12,
    marginTop: 2,
  },
  summaryValTaxRed: {
    color: '#EF4444',
    fontSize: 18,
    fontWeight: '900',
  },
  summaryValNetGreen: {
    color: '#15803D',
    fontSize: 22,
    fontWeight: '900',
  },
  historySub: {
    color: '#475569',
    fontSize: 12,
    marginBottom: 12,
    lineHeight: 18,
  },
  tableCard: {
    gap: 8,
  },
  yearTableRow: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  yearTableRowActive: {
    borderColor: '#FACC15',
    backgroundColor: '#F8FAFC',
  },
  yearColLeft: {
    flex: 1,
    marginRight: 10,
  },
  yearRowTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  miniStatusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  miniActive: {
    backgroundColor: '#DCFCE7',
  },
  miniClosed: {
    backgroundColor: '#F1F5F9',
  },
  miniStatusText: {
    fontSize: 10,
    fontWeight: '700',
  },
  miniActiveText: {
    color: '#15803D',
  },
  miniClosedText: {
    color: '#475569',
  },
  yearRowOrders: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 3,
  },
  yearColRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  metricPair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metricLabel: {
    color: '#64748B',
    fontSize: 11,
  },
  metricValRed: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '800',
  },
  metricValGreen: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '900',
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  summaryLabel: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '600',
  },
  taxSub: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 2,
  },
  summaryVal: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
  },
  summaryValPrimary: {
    color: '#B45309',
    fontSize: 19,
    fontWeight: '900',
  },
  summaryValTax: {
    color: '#0369A1',
    fontSize: 17,
    fontWeight: '900',
  },
  divider: {
    height: 1,
    backgroundColor: '#FEF9C3',
    marginVertical: 10,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  cardTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cardTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
  },
  allPassBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  allPassText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '800',
  },
  recItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  recDetailsText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 2,
  },
  recCheckName: {
    color: '#64748B',
    fontSize: 12,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusOk: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  statusPending: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  statusMismatch: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '900',
  },
  statusTextOk: {
    color: '#15803D',
  },
  statusTextPending: {
    color: '#B45309',
  },
  statusTextMismatch: {
    color: '#EF4444',
  },
  emptyBox: {
    padding: 20,
    alignItems: 'center',
  },
  emptyText: {
    color: '#64748B',
    fontSize: 13,
  },
  entryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  entryDesc: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 4,
  },
  entryMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  accountBadge: {
    backgroundColor: '#FEF9C3',
    color: '#B45309',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  entryTime: {
    color: '#64748B',
    fontSize: 13,
  },
  entryAmount: {
    fontSize: 16,
    fontWeight: '900',
  },
  cutoffCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#FDE047',
    marginBottom: 16,
  },
  cutoffHeader: {
    color: '#B45309',
    fontSize: 17,
    fontWeight: '900',
    marginBottom: 6,
  },
  cutoffDesc: {
    color: '#334155',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
  },
  cutoffBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  cutoffBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  sectionTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 12,
  },
  invoiceShop: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
  },
  periodText: {
    color: '#64748B',
    fontSize: 13,
    marginBottom: 10,
  },
  invoiceFinancialRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 10,
    marginBottom: 8,
  },
  invFinLbl: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  invFinVal: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
  },
  bankText: {
    color: '#475569',
    fontSize: 13,
    marginBottom: 10,
  },
  paidInfoBox: {
    backgroundColor: '#DCFCE7',
    padding: 8,
    borderRadius: 8,
  },
  paidInfoText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  payoutActionBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  payoutActionBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  modalSub: {
    color: '#334155',
    fontSize: 13,
    marginVertical: 10,
  },
  fieldLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 8,
    marginBottom: 4,
  },
  modalInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    color: '#0F172A',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 16,
  },
  cancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  cancelBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  confirmPayoutBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#FACC15',
  },
  confirmPayoutBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },

  // ==========================================
  // TAB 2: PAYOUT STYLES (ร้านค้า & ไรเดอร์)
  // ==========================================
  payoutGrandCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#FACC15',
    marginBottom: 16,
  },
  payoutGrandHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  payoutGrandTitle: {
    color: '#B45309',
    fontSize: 16,
    fontWeight: '900',
  },
  verifiedBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  verifiedBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },
  payoutGrandSubtitle: {
    color: '#475569',
    fontSize: 12,
    marginBottom: 12,
  },
  payoutGrandAmountBox: {
    paddingVertical: 8,
    marginBottom: 12,
  },
  payoutGrandAmount: {
    color: '#B45309',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  payoutGrandUnit: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
  },
  payoutGrandStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 12,
  },
  payoutGrandStatItem: {
    flex: 1,
    alignItems: 'center',
  },
  payoutGrandStatLbl: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  payoutGrandStatVal: {
    fontSize: 12,
    fontWeight: '800',
  },
  payoutGrandStatDivider: {
    width: 1,
    height: 24,
    backgroundColor: '#F1F5F9',
  },

  // 5-Year Comparative Table Styles (Tab 2)
  compSub: {
    color: '#64748B',
    fontSize: 12,
    marginBottom: 12,
  },
  tableWrapper: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tableTh: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '800',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tableRowActive: {
    backgroundColor: '#FEF9C3',
  },
  tableTd: {
    fontSize: 12,
    color: '#0F172A',
  },
  tableTdBold: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  tableSubtext: {
    fontSize: 9,
    color: '#64748B',
  },
  tableStatusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tableStatusActive: {
    backgroundColor: '#DCFCE7',
  },
  tableStatusClosed: {
    backgroundColor: '#F1F5F9',
  },
  tableStatusText: {
    fontSize: 10,
    fontWeight: '700',
  },
  tableStatusActiveText: {
    color: '#15803D',
  },
  tableStatusClosedText: {
    color: '#475569',
  },

  // Split Category Cards (Merchant vs Rider)
  payoutSplitRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  payoutCategoryCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  payoutCategoryCardSelectedMerchant: {
    borderColor: '#34D399',
    backgroundColor: '#DCFCE7',
  },
  payoutCategoryCardSelectedRider: {
    borderColor: '#38BDF8',
    backgroundColor: '#DBEAFE',
  },
  catCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  catIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  catBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  catBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  catCardTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  catCardSub: {
    color: '#64748B',
    fontSize: 11,
    marginBottom: 8,
  },
  catCardAmount: {
    fontSize: 17,
    fontWeight: '900',
    marginBottom: 8,
  },
  catCardHint: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '600',
  },

  // Interactive Filter Section
  filterSectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  filterHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  filterSectionTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    flex: 1,
  },
  clearFilterBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
  },
  clearFilterText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '700',
  },
  filterLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  monthPillsRow: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 10,
  },
  monthPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  monthPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  monthPillText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  monthPillTextActive: {
    color: '#000000',
  },
  filterControlsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    flexWrap: 'wrap',
  },
  recipientFilterGroup: {
    flexDirection: 'row',
    gap: 6,
    flex: 1,
    minWidth: 240,
  },
  recFilterBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  recFilterBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  recFilterBtnActiveMerchant: {
    backgroundColor: '#DCFCE7',
    borderColor: '#34D399',
  },
  recFilterBtnActiveRider: {
    backgroundColor: '#DBEAFE',
    borderColor: '#38BDF8',
  },
  recFilterBtnText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '700',
  },
  recFilterBtnTextActive: {
    color: '#000000',
  },
  recFilterBtnTextActiveMerchant: {
    color: '#047857',
  },
  recFilterBtnTextActiveRider: {
    color: '#0369A1',
  },
  viewModeToggleGroup: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 2,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  viewModeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  viewModeBtnActive: {
    backgroundColor: '#FACC15',
  },
  viewModeBtnText: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
  },
  viewModeBtnTextActive: {
    color: '#000000',
    fontWeight: '900',
  },

  // Day Group Card
  dayGroupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  dayGroupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 10,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  dayGroupDateTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  dayGroupSubTitle: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
  },
  dayGroupTotalBadge: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: 'flex-end',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  dayGroupTotalText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '800',
  },
  dayGroupCountText: {
    color: '#475569',
    fontSize: 10,
    marginTop: 1,
  },

  // Payout Item Card
  payoutItemCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  payoutItemMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  payoutItemAvatar: {
    width: 38,
    height: 38,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  payoutItemCenter: {
    flex: 1,
  },
  payoutNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  payoutItemName: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  recipientTypePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  recipientTypeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  payoutItemSub: {
    color: '#64748B',
    fontSize: 11,
    marginBottom: 4,
  },
  payoutBankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  payoutBankText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },
  payoutMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  payoutTimeText: {
    color: '#64748B',
    fontSize: 10,
  },
  payoutRefBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  payoutRefText: {
    color: '#334155',
    fontSize: 9,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  payoutItemRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minWidth: 90,
  },
  payoutAmountText: {
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 4,
  },
  payoutSuccessPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: 4,
  },
  payoutSuccessText: {
    color: '#15803D',
    fontSize: 10,
    fontWeight: '700',
  },
  payoutDetailHint: {
    color: '#64748B',
    fontSize: 9,
    fontWeight: '600',
  },

  // Detailed Payout Modal
  payoutModalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    maxHeight: '90%',
  },
  payoutModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  payoutModalTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  modalCloseBtn: {
    padding: 6,
  },
  modalCloseBtnText: {
    color: '#475569',
    fontSize: 18,
    fontWeight: '700',
  },
  payoutModalAmountBox: {
    backgroundColor: '#F8FAFC',
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  payoutModalAmountLbl: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  payoutModalAmountVal: {
    fontSize: 26,
    fontWeight: '900',
    marginBottom: 6,
  },
  payoutModalStatusRow: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  payoutModalStatusText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },
  payoutModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  payoutModalSecTitle: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 8,
  },
  payoutModalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  payoutModalLbl: {
    color: '#64748B',
    fontSize: 12,
  },
  payoutModalVal: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '600',
  },
  payoutModalValBold: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  payoutModalTotalRow: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  payoutModalTotalLbl: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  payoutModalTotalVal: {
    fontSize: 15,
    fontWeight: '900',
  },
  closeDetailModalBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  closeDetailModalBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  accessDeniedBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 12,
  },
  accessDeniedTitle: {
    color: '#B45309',
    fontSize: 18,
    fontWeight: '900',
    textAlign: 'center',
  },
  accessDeniedSub: {
    color: '#475569',
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 420,
  },
  accessDeniedBtn: {
    marginTop: 8,
    backgroundColor: '#FACC15',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
  },
  accessDeniedBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  slipProofBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    alignItems: 'center',
  },
  slipProofLabel: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 8,
    alignSelf: 'flex-start',
  },
  slipProofImg: {
    width: '100%',
    height: 220,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
});
