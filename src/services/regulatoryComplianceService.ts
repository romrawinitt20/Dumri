import { Platform, Share } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  buildRegulatoryPrintableHtml,
  buildRegulatoryReconciliationCsv,
  computeCoinLiabilitySummary,
  computeEPaymentReconciliation,
  evaluateStatutoryThresholds,
  type CoinLiabilitySummary,
  type EPaymentReconciliationSummary,
  type ReconciliationOrderInput,
  type StatutoryThresholdRadar,
  type TariffAuditRow,
} from '../utils/regulatoryCompliance';

export interface ApiBudgetLogRow {
  id: number;
  period_month: string;
  provider: string;
  sku_name: string;
  tier_category: string;
  free_monthly_cap: number;
  used_calls: number;
  estimated_cost_thb: number;
  budget_alert_thb: number;
  notes: string;
}

export interface LegalConsentRow {
  id: number;
  user_id: number;
  user_role: string;
  document_type: string;
  document_version: string;
  clause_summary: string;
  accepted_at: string;
}

export interface RegulatoryEvidenceSnapshot {
  periodLabel: string;
  reconciliation: EPaymentReconciliationSummary;
  orders: ReconciliationOrderInput[];
  radar: StatutoryThresholdRadar;
  coinSummary: CoinLiabilitySummary;
  tariffLogs: TariffAuditRow[];
  apiBudgets: ApiBudgetLogRow[];
  consents: LegalConsentRow[];
  consentCount: number;
  payoutSlipsCount: number;
}

export const CURRENT_AGENCY_POLICY_VERSION = '2026.12.v1';

export const RegulatoryComplianceService = {
  /**
   * Loads 100% live regulatory & tax audit evidence directly from Supabase (Rule #52: Zero Mock).
   */
  async loadLiveEvidence(yearFilter?: number): Promise<RegulatoryEvidenceSnapshot> {
    const now = new Date();
    const targetYear = yearFilter || now.getFullYear();
    const periodLabel = `ปี ค.ศ. ${targetYear} (พ.ศ. ${targetYear + 543})`;
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const [
      ordersRes,
      tariffRes,
      coinRes,
      apiRes,
      consentsRes,
      withdrawalsRes,
      usersCountRes,
    ] = await Promise.all([
      supabase
        .from('orders')
        .select(
          'id, order_no, status, payment_method, payment_status, subtotal, delivery_fee, platform_fee, gp_amount, merchant_platform_fee, merchant_payout, rider_payout, total_amount, placed_at'
        )
        .eq('status', 'delivered')
        .order('placed_at', { ascending: false })
        .limit(2000),
      supabase
        .from('platform_tariff_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('dumri_coin_policy_and_ledger')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500),
      supabase
        .from('api_usage_budget_logs')
        .select('*')
        .eq('period_month', currentMonth)
        .order('id', { ascending: true }),
      supabase
        .from('user_legal_consents')
        .select('*')
        .order('accepted_at', { ascending: false })
        .limit(100),
      supabase
        .from('withdrawal_requests')
        .select('id, status, transfer_reference')
        .eq('status', 'completed')
        .limit(1000),
      supabase.from('users').select('id', { count: 'exact', head: true }).eq('status', 'active'),
    ]);

    const rawOrders = (ordersRes.data || []) as ReconciliationOrderInput[];
    const yearOrders = rawOrders.filter((o) => {
      if (!o.placed_at) return true;
      const y = new Date(o.placed_at).getFullYear();
      return !yearFilter || y === targetYear;
    });

    const reconciliation = computeEPaymentReconciliation(yearOrders);
    const activeUsersCount = Number(usersCountRes.count || 0);

    const radar = evaluateStatutoryThresholds({
      annualRealPlatformRevenue: reconciliation.totalAllPlatformRevenue,
      annualPromptPayTxCount: reconciliation.promptpayOrderCount,
      annualPromptPayInflow: reconciliation.grossPromptPayInflow,
      monthlyActiveUsers: activeUsersCount,
    });

    const coinRows = (coinRes.data || []) as any[];
    const policyRow = coinRows.find((r) => r.entry_type === 'policy_baseline');
    const maxCapThb = Number(policyRow?.max_redemption_baht_per_coin || 15);
    const issuedCoins = coinRows
      .filter((r) => r.entry_type === 'issue')
      .reduce((sum, r) => sum + Math.max(0, Number(r.coins_delta || 0)), 0);
    const redeemedCoins = coinRows
      .filter((r) => r.entry_type === 'redeem')
      .reduce((sum, r) => sum + Math.abs(Number(r.coins_delta || 0)), 0);

    const coinSummary = computeCoinLiabilitySummary({
      issuedCoins,
      redeemedCoins,
      maxRedemptionCapThb: maxCapThb,
    });

    const tariffLogs: TariffAuditRow[] = (tariffRes.data || []).map((t: any) => ({
      id: t.id,
      gp_tier_1_percent: Number(t.gp_tier_1_percent || 3),
      gp_tier_2_percent: Number(t.gp_tier_2_percent || 5),
      gp_tier_3_percent: Number(t.gp_tier_3_percent || 7),
      customer_fee_amount: Number(t.customer_fee_amount || 2),
      merchant_fee_type: String(t.merchant_fee_type || 'tiered'),
      merchant_flat_fee: Number(t.merchant_flat_fee || 2),
      effective_from: String(t.effective_from || t.created_at || ''),
      change_reason: String(t.change_reason || ''),
      changed_by_name: String(t.changed_by_name || 'Super Admin'),
    }));

    const consents = (consentsRes.data || []) as LegalConsentRow[];
    const apiBudgets = (apiRes.data || []) as ApiBudgetLogRow[];
    const payoutSlipsCount = (withdrawalsRes.data || []).length;

    return {
      periodLabel,
      reconciliation,
      orders: yearOrders,
      radar,
      coinSummary,
      tariffLogs,
      apiBudgets,
      consents,
      consentCount: consents.length,
      payoutSlipsCount,
    };
  },

  /**
   * Records verifiable user consent to the Payment Collection Agency & Closed-Loop Coin Terms.
   */
  async recordLegalConsent(params: {
    userId: number;
    userRole: string;
    documentType?: string;
    documentVersion?: string;
  }): Promise<boolean> {
    if (!params.userId || params.userId <= 0) return false;
    try {
      const { error } = await supabase.from('user_legal_consents').insert({
        user_id: params.userId,
        user_role: params.userRole || 'customer',
        document_type: params.documentType || 'payment_agency_and_tos',
        document_version: params.documentVersion || CURRENT_AGENCY_POLICY_VERSION,
        clause_summary:
          'ยินยอมข้อกำหนดการใช้บริการ สัญญาแต่งตั้งบริษัท ดำริ แพลตฟอร์ม จำกัด เป็นตัวแทนรับชำระเงินแทน (แยกเงินผ่านมือ) และเงื่อนไขเหรียญ DUMRI ระบบปิด',
        metadata: { platform: Platform.OS },
      });
      return !error;
    } catch {
      return false;
    }
  },

  /**
   * Appends an immutable GP / Platform Fee tariff audit log row whenever rates change.
   */
  async recordTariffChange(params: {
    gpTier1: number;
    gpTier2: number;
    gpTier3: number;
    customerFeeAmount: number;
    merchantFeeType: string;
    merchantFlatFee: number;
    ridePlatformFee: number;
    changeReason: string;
    changedByUserId?: number | null;
    changedByName: string;
    previousSnapshot?: Record<string, unknown> | null;
    newSnapshot: Record<string, unknown>;
  }): Promise<boolean> {
    try {
      const { error } = await supabase.from('platform_tariff_audit_logs').insert({
        gp_tier_1_percent: params.gpTier1,
        gp_tier_2_percent: params.gpTier2,
        gp_tier_3_percent: params.gpTier3,
        customer_fee_amount: params.customerFeeAmount,
        merchant_fee_type: params.merchantFeeType,
        merchant_flat_fee: params.merchantFlatFee,
        ride_platform_fee: params.ridePlatformFee,
        change_reason: params.changeReason || 'ปรับปรุงอัตราค่าบริการผ่านศูนย์ควบคุม Super Admin',
        changed_by_user_id: params.changedByUserId ?? null,
        changed_by_name: params.changedByName || 'Super Admin',
        previous_snapshot: params.previousSnapshot ?? null,
        new_snapshot: params.newSnapshot,
      });
      return !error;
    } catch {
      return false;
    }
  },

  /**
   * Updates the DUMRI Coin maximum redemption cap per coin (strictly bounded 1–50 THB, default 15 THB).
   */
  async updateCoinRedemptionCap(maxBahtPerCoin: number, note: string, actorId?: number): Promise<boolean> {
    const cleanCap = Math.max(1, Math.min(50, Math.round(Number(maxBahtPerCoin) * 100) / 100));
    const { error } = await supabase.from('dumri_coin_policy_and_ledger').insert({
      entry_type: 'policy_baseline',
      coins_delta: 0,
      max_system_coins: 1_000_000,
      max_redemption_baht_per_coin: cleanCap,
      liability_delta_thb: 0,
      legal_classification: 'closed_loop_loyalty_points_non_cashable',
      note:
        note.trim() ||
        `ปรับเพดานส่วนลดสูงสุดต่อ 1 เหรียญ DUMRI เป็น ${cleanCap} บาท (แต้มสะสมระบบปิด แลกเงินสดไม่ได้)`,
      created_by: actorId ?? null,
    });
    return !error;
  },

  /**
   * Updates monthly Google Maps / API usage & estimated spend for budget cap monitoring.
   */
  async updateApiUsageBudget(
    rowId: number,
    usedCalls: number,
    estimatedCostThb: number
  ): Promise<boolean> {
    const { error } = await supabase
      .from('api_usage_budget_logs')
      .update({
        used_calls: Math.max(0, Math.floor(usedCalls)),
        estimated_cost_thb: Math.max(0, Number(estimatedCostThb) || 0),
        updated_at: new Date().toISOString(),
      })
      .eq('id', rowId);
    return !error;
  },

  /**
   * Exports UTF-8 BOM CSV Reconciliation Pack (direct file download on Web, Share sheet on Native).
   */
  async exportReconciliationCsv(snapshot: RegulatoryEvidenceSnapshot): Promise<string> {
    const csv = buildRegulatoryReconciliationCsv({
      periodLabel: snapshot.periodLabel,
      summary: snapshot.reconciliation,
      orders: snapshot.orders,
    });
    if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `DUMRI_Tax_Reconciliation_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return 'ดาวน์โหลดไฟล์ CSV งบกระทบยอดสรรพากรเรียบร้อยแล้ว';
    }
    await Share.share({
      title: `งบกระทบยอดสรรพากร DUMRI (${snapshot.periodLabel})`,
      message: csv.slice(0, 8000),
    });
    return 'เปิดหน้าต่างแชร์ไฟล์ CSV เรียบร้อยแล้ว';
  },

  /**
   * Opens Printable HTML / Save-as-PDF Regulatory Audit Report.
   */
  async exportPrintableAuditReport(snapshot: RegulatoryEvidenceSnapshot): Promise<string> {
    const html = buildRegulatoryPrintableHtml({
      companyName: 'บริษัท ดำริ แพลตฟอร์ม จำกัด',
      periodLabel: snapshot.periodLabel,
      summary: snapshot.reconciliation,
      radar: snapshot.radar,
      coinSummary: snapshot.coinSummary,
      tariffLogs: snapshot.tariffLogs,
      consentCount: snapshot.consentCount,
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const win = window.open('', '_blank', 'width=920,height=780');
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
        return 'เปิดเอกสารรายงานยื่นหน่วยงานรัฐพร้อมพิมพ์ / บันทึก PDF แล้ว';
      }
    }

    await Share.share({
      title: `ชุดหลักฐานหน่วยงานรัฐ DUMRI (${snapshot.periodLabel})`,
      message: [
        `ชุดหลักฐานหน่วยงานรัฐ DUMRI (${snapshot.periodLabel})`,
        `ยอดเงินเข้าพร้อมเพย์รวม: ${snapshot.reconciliation.grossPromptPayInflow.toFixed(2)} ฿`,
        `เงินผ่านมือร้านค้า: ${snapshot.reconciliation.merchantPassThrough.toFixed(2)} ฿`,
        `เงินผ่านมือไรเดอร์: ${snapshot.reconciliation.riderPassThrough.toFixed(2)} ฿`,
        `รายได้ค่าบริการจริง DUMRI: ${snapshot.reconciliation.totalAllPlatformRevenue.toFixed(2)} ฿`,
        `เหรียญ DUMRI คงค้าง: ${snapshot.coinSummary.activeOutstandingCoins} เหรียญ (สำรอง ${snapshot.coinSummary.deferredLiabilityThb.toFixed(2)} ฿)`,
      ].join('\n'),
    });
    return 'เปิดหน้าต่างแชร์สรุปรายงานหลักฐานแล้ว';
  },
};
