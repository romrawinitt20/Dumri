import type { AdminAreaScope } from '../types/database.types';

export type DividendVatMode = 'inclusive' | 'exclusive';

export type InvestorPeriodMode = 'daily' | 'monthly' | 'yearly';

export interface InvestorDelegatedPermissions {
  'usage.read': boolean;
  'users.verify': boolean;
  'complaints.manage': boolean;
}

export const DEFAULT_INVESTOR_DELEGATED_PERMISSIONS: InvestorDelegatedPermissions = {
  'usage.read': true,
  'users.verify': false,
  'complaints.manage': false,
};

export function normalizeInvestorDelegatedPermissions(
  raw?: Record<string, any> | null
): InvestorDelegatedPermissions {
  return {
    'usage.read': raw && typeof raw === 'object' && 'usage.read' in raw ? raw['usage.read'] !== false : true,
    'users.verify': raw && typeof raw === 'object' ? raw['users.verify'] === true : false,
    'complaints.manage': raw && typeof raw === 'object' ? raw['complaints.manage'] === true : false,
  };
}

export interface DividendPolicyConfig {
  vat_mode: DividendVatMode;
  vat_rate_percent: number;
  working_capital_percent: number;
  dividend_pool_percent: number;
  enable_legal_reserve: boolean;
  legal_reserve_percent: number;
  enable_withholding_tax: boolean;
  withholding_tax_percent: number;
  founder_share_percent: number;
  policy_note: string;
}

export interface InvestorShareholderRecord {
  user_id: number;
  display_name: string;
  full_name: string;
  phone: string;
  email: string;
  share_percent: number;
  invested_capital_baht: number;
  is_active: boolean;
  account_status: string;
  note: string | null;
  permissions?: InvestorDelegatedPermissions;
  area_scope?: AdminAreaScope;
  created_at: string;
  updated_at: string;
}

export interface DividendWaterfallResult {
  grossRevenue: number;
  vatAmount: number;
  revenueExVat: number;
  operatingExpenses: number;
  netProfitBeforeReserve: number;
  legalReserveAmount: number;
  distributableProfit: number;
  workingCapitalAmount: number;
  dividendPoolAmount: number;
  investorGrossDividend: number;
  investorWhtAmount: number;
  investorNetDividend: number;
}

export interface InvestorDailyRow {
  date: string;
  orders_count: number;
  gross_revenue: number;
  revenue_ex_vat: number;
  operating_expenses: number;
  net_profit_before_reserve: number;
  investor_net_dividend: number;
}

export interface InvestorCategoryExpenseRow {
  category: string;
  total_amount: number;
  items_count: number;
}

export interface InvestorRealtimeDashboardData {
  policy: DividendPolicyConfig;
  shareholder: {
    user_id: number;
    display_name: string;
    share_percent: number;
    invested_capital_baht: number;
    is_founder_preview: boolean;
  };
  period: {
    mode: InvestorPeriodMode;
    year: number;
    month: number;
    start_date: string;
    end_date: string;
  };
  summary: {
    orders_count: number;
    gp_revenue: number;
    customer_platform_fee: number;
    merchant_platform_fee: number;
    gross_revenue: number;
    vat_amount: number;
    revenue_ex_vat: number;
    operating_expenses: number;
    net_profit_before_reserve: number;
    legal_reserve_amount: number;
    distributable_profit: number;
    working_capital_amount: number;
    dividend_pool_amount: number;
    investor_gross_dividend: number;
    investor_wht_amount: number;
    investor_net_dividend: number;
  };
  expense_by_category: InvestorCategoryExpenseRow[];
  daily_series: InvestorDailyRow[];
  generated_at: string;
}

export const DEFAULT_DIVIDEND_POLICY: DividendPolicyConfig = {
  vat_mode: 'inclusive',
  vat_rate_percent: 7,
  working_capital_percent: 50,
  dividend_pool_percent: 50,
  enable_legal_reserve: true,
  legal_reserve_percent: 5,
  enable_withholding_tax: true,
  withholding_tax_percent: 10,
  founder_share_percent: 60,
  policy_note:
    'ยอดปันผลแบบเรียลไทม์เป็นการประมาณการจากรายรับและรายจ่ายจริงในระบบ การจ่ายจริงอิงรอบปิดบัญชีประจำปีและข้อกำหนดทางกฎหมาย',
};

export function roundBaht(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function formatBaht(amount: number): string {
  const n = roundBaht(amount);
  const absFormatted = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `-฿${absFormatted}` : `฿${absFormatted}`;
}

export function formatSignedBaht(amount: number): string {
  return formatBaht(amount);
}

/**
 * Pure waterfall calculation strictly mirroring PostgreSQL `fn_get_investor_realtime_dashboard`.
 * When `netProfitBeforeReserve <= 0`, reserves and dividends always clamp cleanly to `0`.
 */
export function calculateDividendWaterfall(params: {
  grossRevenue: number;
  operatingExpenses: number;
  vatMode: DividendVatMode;
  vatRatePercent: number;
  workingCapitalPercent: number;
  dividendPoolPercent: number;
  enableLegalReserve: boolean;
  legalReservePercent: number;
  enableWithholdingTax: boolean;
  withholdingTaxPercent: number;
  sharePercent: number;
}): DividendWaterfallResult {
  const grossRevenue = Math.max(0, roundBaht(params.grossRevenue));
  const operatingExpenses = Math.max(0, roundBaht(params.operatingExpenses));
  const vatRate = Math.max(0, Number(params.vatRatePercent) || 0);

  let revenueExVat = 0;
  let vatAmount = 0;
  if (params.vatMode === 'inclusive') {
    revenueExVat = roundBaht(grossRevenue / (1 + vatRate / 100));
    vatAmount = roundBaht(grossRevenue - revenueExVat);
  } else {
    vatAmount = roundBaht(grossRevenue * (vatRate / 100));
    revenueExVat = roundBaht(grossRevenue - vatAmount);
  }

  const netProfitBeforeReserve = roundBaht(revenueExVat - operatingExpenses);
  let legalReserveAmount = 0;
  let distributableProfit = 0;
  let workingCapitalAmount = 0;
  let dividendPoolAmount = 0;
  let investorGrossDividend = 0;
  let investorWhtAmount = 0;
  let investorNetDividend = 0;

  if (netProfitBeforeReserve > 0) {
    if (params.enableLegalReserve) {
      legalReserveAmount = roundBaht(
        netProfitBeforeReserve * ((Number(params.legalReservePercent) || 0) / 100)
      );
    }
    distributableProfit = roundBaht(Math.max(0, netProfitBeforeReserve - legalReserveAmount));
    workingCapitalAmount = roundBaht(
      distributableProfit * ((Number(params.workingCapitalPercent) || 0) / 100)
    );
    dividendPoolAmount = roundBaht(
      distributableProfit * ((Number(params.dividendPoolPercent) || 0) / 100)
    );
    investorGrossDividend = roundBaht(
      dividendPoolAmount * ((Number(params.sharePercent) || 0) / 100)
    );
    if (params.enableWithholdingTax) {
      investorWhtAmount = roundBaht(
        investorGrossDividend * ((Number(params.withholdingTaxPercent) || 0) / 100)
      );
    }
    investorNetDividend = roundBaht(Math.max(0, investorGrossDividend - investorWhtAmount));
  }

  return {
    grossRevenue,
    vatAmount,
    revenueExVat,
    operatingExpenses,
    netProfitBeforeReserve,
    legalReserveAmount,
    distributableProfit,
    workingCapitalAmount,
    dividendPoolAmount,
    investorGrossDividend,
    investorWhtAmount,
    investorNetDividend,
  };
}

export function validateShareAllocation(params: {
  founderSharePercent: number;
  existingActiveInvestorsSum: number;
  proposedSharePercent: number;
  isActive?: boolean;
}): { valid: boolean; error?: string; totalPercent: number; remainingPercent: number } {
  const founder = Number(params.founderSharePercent);
  const existing = Number(params.existingActiveInvestorsSum);
  const proposed = Number(params.proposedSharePercent);
  const active = params.isActive !== false;

  if (!Number.isFinite(proposed) || proposed <= 0 || proposed > 100) {
    return {
      valid: false,
      error: 'สัดส่วนหุ้นผู้ลงทุนต้องมากกว่า 0% และไม่เกิน 100%',
      totalPercent: founder + existing,
      remainingPercent: Math.max(0, 100 - founder - existing),
    };
  }

  const total = Math.round((founder + existing + (active ? proposed : 0)) * 1000) / 1000;
  const remaining = Math.round((100 - total) * 1000) / 1000;
  if (total > 100) {
    return {
      valid: false,
      error: `สัดส่วนหุ้นรวมทั้งหมด (${total}%) เกิน 100% ไม่ได้ (คงเหลือจัดสรรได้ ${Math.max(0, Math.round((100 - founder - existing) * 1000) / 1000)}%)`,
      totalPercent: total,
      remainingPercent: remaining,
    };
  }

  return {
    valid: true,
    totalPercent: total,
    remainingPercent: Math.max(0, remaining),
  };
}

export function validateDividendPolicyInput(
  input: Partial<DividendPolicyConfig> & { activeInvestorsSum?: number }
): { valid: boolean; error?: string; normalized?: DividendPolicyConfig } {
  const vatMode: DividendVatMode =
    input.vat_mode === 'exclusive' ? 'exclusive' : input.vat_mode === 'inclusive' ? 'inclusive' : 'inclusive';
  if (input.vat_mode && input.vat_mode !== 'inclusive' && input.vat_mode !== 'exclusive') {
    return { valid: false, error: 'รูปแบบคำนวณ VAT ไม่ถูกต้อง' };
  }

  const vatRate = Number(input.vat_rate_percent ?? 7);
  const workingCap = Number(input.working_capital_percent ?? 50);
  const divPool = Number(input.dividend_pool_percent ?? 50);
  const legalReserve = Number(input.legal_reserve_percent ?? 5);
  const wht = Number(input.withholding_tax_percent ?? 10);
  const founderShare = Number(input.founder_share_percent ?? 60);

  if (!Number.isFinite(vatRate) || vatRate < 0 || vatRate > 30) {
    return { valid: false, error: 'อัตรา VAT ต้องอยู่ระหว่าง 0% ถึง 30%' };
  }
  if (!Number.isFinite(workingCap) || workingCap < 0 || workingCap > 100) {
    return { valid: false, error: 'สัดส่วนเงินหมุนเวียนต้องอยู่ระหว่าง 0% ถึง 100%' };
  }
  if (!Number.isFinite(divPool) || divPool < 0 || divPool > 100) {
    return { valid: false, error: 'สัดส่วนกองปันผลต้องอยู่ระหว่าง 0% ถึง 100%' };
  }
  if (Math.round((workingCap + divPool) * 100) / 100 > 100) {
    return { valid: false, error: 'ผลรวม % เงินหมุนเวียนและ % กองปันผลต้องไม่เกิน 100%' };
  }
  if (!Number.isFinite(legalReserve) || legalReserve < 0 || legalReserve > 50) {
    return { valid: false, error: 'สำรองตามกฎหมายต้องอยู่ระหว่าง 0% ถึง 50%' };
  }
  if (!Number.isFinite(wht) || wht < 0 || wht > 50) {
    return { valid: false, error: 'หัก ณ ที่จ่ายปันผลต้องอยู่ระหว่าง 0% ถึง 50%' };
  }
  if (!Number.isFinite(founderShare) || founderShare < 0 || founderShare > 100) {
    return { valid: false, error: 'สัดส่วนหุ้นผู้ก่อตั้งต้องอยู่ระหว่าง 0% ถึง 100%' };
  }

  const activeInvestorsSum = Number(input.activeInvestorsSum ?? 0);
  if (Math.round((founderShare + activeInvestorsSum) * 1000) / 1000 > 100) {
    return {
      valid: false,
      error: `สัดส่วนหุ้นผู้ก่อตั้ง (${founderShare}%) รวมกับผู้ลงทุน (${activeInvestorsSum}%) เกิน 100% ไม่ได้`,
    };
  }

  return {
    valid: true,
    normalized: {
      vat_mode: vatMode,
      vat_rate_percent: Math.round(vatRate * 100) / 100,
      working_capital_percent: Math.round(workingCap * 100) / 100,
      dividend_pool_percent: Math.round(divPool * 100) / 100,
      enable_legal_reserve: Boolean(input.enable_legal_reserve),
      legal_reserve_percent: Math.round(legalReserve * 100) / 100,
      enable_withholding_tax: Boolean(input.enable_withholding_tax),
      withholding_tax_percent: Math.round(wht * 100) / 100,
      founder_share_percent: Math.round(founderShare * 1000) / 1000,
      policy_note: String(input.policy_note || DEFAULT_DIVIDEND_POLICY.policy_note).trim(),
    },
  };
}

export const THAI_MONTHS_SHORT: ReadonlyArray<{ value: number; label: string; sublabel: string }> = [
  { value: 1, label: 'มกราคม (ม.ค.)', sublabel: 'เดือนที่ 1' },
  { value: 2, label: 'กุมภาพันธ์ (ก.พ.)', sublabel: 'เดือนที่ 2' },
  { value: 3, label: 'มีนาคม (มี.ค.)', sublabel: 'เดือนที่ 3' },
  { value: 4, label: 'เมษายน (เม.ย.)', sublabel: 'เดือนที่ 4' },
  { value: 5, label: 'พฤษภาคม (พ.ค.)', sublabel: 'เดือนที่ 5' },
  { value: 6, label: 'มิถุนายน (มิ.ย.)', sublabel: 'เดือนที่ 6' },
  { value: 7, label: 'กรกฎาคม (ก.ค.)', sublabel: 'เดือนที่ 7' },
  { value: 8, label: 'สิงหาคม (ส.ค.)', sublabel: 'เดือนที่ 8' },
  { value: 9, label: 'กันยายน (ก.ย.)', sublabel: 'เดือนที่ 9' },
  { value: 10, label: 'ตุลาคม (ต.ค.)', sublabel: 'เดือนที่ 10' },
  { value: 11, label: 'พฤศจิกายน (พ.ย.)', sublabel: 'เดือนที่ 11' },
  { value: 12, label: 'ธันวาคม (ธ.ค.)', sublabel: 'เดือนที่ 12' },
];

export function buildMonthDropdownOptions() {
  return THAI_MONTHS_SHORT.map((m) => ({
    label: m.label,
    value: m.value,
    sublabel: m.sublabel,
  }));
}

export function buildYearDropdownOptions(startYear = 2027) {
  const nowYear = new Date().getFullYear();
  const minYear = Math.min(startYear, nowYear);
  const maxYear = Math.max(startYear + 4, nowYear + 3);
  const list: Array<{ label: string; value: number; sublabel: string }> = [];
  for (let y = maxYear; y >= minYear; y--) {
    list.push({
      label: `พ.ศ. ${y + 543} (${y})`,
      value: y,
      sublabel: y === nowYear ? 'ปีปฏิทินปัจจุบัน' : y === startYear ? 'ปีเริ่มเปิดระบบ' : `รอบบัญชี ${y}`,
    });
  }
  return list;
}
