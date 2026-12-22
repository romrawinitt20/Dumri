export type OperatingExpenseCategory =
  | 'staff_salary'
  | 'cloud_server'
  | 'maps_billing'
  | 'app_store_fee'
  | 'sms_otp'
  | 'payment_gateway'
  | 'domain_hosting'
  | 'ai_api'
  | 'marketing_ops'
  | 'legal_tax'
  | 'other_ops';

export type OperatingExpenseBillingCycle =
  | 'one_time'
  | 'monthly'
  | 'yearly'
  | 'usage_based';

export type OperatingExpenseStatus = 'paid' | 'pending' | 'planned';

export type SystemExpensePeriod = 'today' | '7days' | 'month' | 'all';

export interface SystemOperatingExpenseRecord {
  id: number;
  title: string;
  category: OperatingExpenseCategory;
  amount: number;
  billing_cycle: OperatingExpenseBillingCycle;
  status: OperatingExpenseStatus;
  expense_date: string;
  vendor: string | null;
  reference_no: string | null;
  detail: string | null;
  created_at: string;
  updated_at: string;
}

export interface SystemOperatingExpenseInput {
  title: string;
  category: string;
  amount: number | string;
  billing_cycle: string;
  status: string;
  expense_date: string;
  vendor?: string | null;
  reference_no?: string | null;
  detail?: string | null;
}

export interface ExpenseCategoryMeta {
  value: OperatingExpenseCategory;
  label: string;
  shortLabel: string;
  icon: string;
}

export const SYSTEM_EXPENSE_CATEGORIES: ReadonlyArray<ExpenseCategoryMeta> = [
  {
    value: 'staff_salary',
    label: 'เงินเดือนพนักงาน / แอดมิน / ค่าจ้างบุคลากร',
    shortLabel: 'เงินเดือนพนักงาน',
    icon: '👔',
  },
  {
    value: 'cloud_server',
    label: 'ค่าคลาวด์ / เซิร์ฟเวอร์ / ฐานข้อมูล',
    shortLabel: 'คลาวด์ & เซิร์ฟเวอร์',
    icon: '☁️',
  },
  {
    value: 'maps_billing',
    label: 'ค่าบริการแผนที่ (Google Maps Platform)',
    shortLabel: 'Google Maps',
    icon: '🗺️',
  },
  {
    value: 'app_store_fee',
    label: 'ค่าธรรมเนียม Store / Developer (Google Play / Apple)',
    shortLabel: 'Store / Developer',
    icon: '📱',
  },
  {
    value: 'sms_otp',
    label: 'ค่าบริการ SMS OTP ยืนยันตัวตน',
    shortLabel: 'SMS OTP',
    icon: '💬',
  },
  {
    value: 'payment_gateway',
    label: 'ค่าธรรมเนียมรับชำระเงิน / Gateway / สลิป',
    shortLabel: 'Payment Gateway',
    icon: '💳',
  },
  {
    value: 'domain_hosting',
    label: 'ค่าโดเมน / เว็บไซต์ / อีเมลองค์กร',
    shortLabel: 'โดเมน & เว็บ',
    icon: '🌐',
  },
  {
    value: 'ai_api',
    label: 'ค่าบริการ AI API (เช่น Gemini API)',
    shortLabel: 'AI API',
    icon: '🤖',
  },
  {
    value: 'marketing_ops',
    label: 'ค่าป้าย / สื่อประชาสัมพันธ์ / เปิดตัวพื้นที่',
    shortLabel: 'สื่อ & การตลาด',
    icon: '📣',
  },
  {
    value: 'legal_tax',
    label: 'ค่าจดทะเบียน / ภาษี / ใบอนุญาต',
    shortLabel: 'กฎหมาย & ภาษี',
    icon: '⚖️',
  },
  {
    value: 'other_ops',
    label: 'รายจ่ายระบบและปฏิบัติการอื่นๆ',
    shortLabel: 'รายจ่ายอื่นๆ',
    icon: '🧾',
  },
] as const;

export const SYSTEM_EXPENSE_CATEGORY_DROPDOWN_OPTIONS = SYSTEM_EXPENSE_CATEGORIES.map((c) => ({
  label: c.label,
  value: c.value,
  icon: c.icon,
  sublabel: c.shortLabel,
}));

export const SYSTEM_EXPENSE_BILLING_CYCLES: ReadonlyArray<{
  value: OperatingExpenseBillingCycle;
  label: string;
}> = [
  { value: 'one_time', label: 'จ่ายครั้งเดียว' },
  { value: 'monthly', label: 'รายเดือน' },
  { value: 'yearly', label: 'รายปี' },
  { value: 'usage_based', label: 'ตามการใช้งาน' },
] as const;

export const SYSTEM_EXPENSE_STATUSES: ReadonlyArray<{
  value: OperatingExpenseStatus;
  label: string;
}> = [
  { value: 'paid', label: 'จ่ายจริงแล้ว' },
  { value: 'pending', label: 'มีบิลรอจ่าย' },
  { value: 'planned', label: 'แผนงบยังไม่จ่าย' },
] as const;

export interface ExpenseTemplateMeta {
  value: string;
  label: string;
  sublabel: string;
  defaultTitle: string;
  defaultCategory: OperatingExpenseCategory;
  defaultBillingCycle: OperatingExpenseBillingCycle;
  defaultVendor: string;
  defaultDetail: string;
}

export const SYSTEM_EXPENSE_TEMPLATES: ReadonlyArray<ExpenseTemplateMeta> = [
  {
    value: 'custom',
    label: 'กำหนดเอง (กรอกรายละเอียดเองทั้งหมด)',
    sublabel: 'ระบุชื่อรายการและจำนวนเงินที่จ่ายจริงด้วยตนเอง',
    defaultTitle: '',
    defaultCategory: 'other_ops',
    defaultBillingCycle: 'one_time',
    defaultVendor: '',
    defaultDetail: '',
  },
  {
    value: 'staff_salary_monthly',
    label: 'เงินเดือนพนักงาน / แอดมินประจำเดือน',
    sublabel: 'บันทึกเงินเดือนทีมงาน/แอดมิน เพื่อหักคำนวณกำไรและปันผลอัตโนมัติ',
    defaultTitle: 'เงินเดือนพนักงาน / แอดมินประจำเดือน',
    defaultCategory: 'staff_salary',
    defaultBillingCycle: 'monthly',
    defaultVendor: 'ฝ่ายบุคคล / พนักงานประจำ',
    defaultDetail: 'เงินเดือนพนักงานประจำตามรอบจ่ายจริง (หักคำนวณรายรับ-รายจ่ายและยอดปันผลอัตโนมัติ)',
  },
  {
    value: 'staff_wage_parttime',
    label: 'ค่าจ้างทีมงานเสริม / ฟรีแลนซ์ / พาร์ทไทม์',
    sublabel: 'ค่าจ้างงานเฉพาะกิจหรือบุคลากรชั่วคราวตามจริง',
    defaultTitle: 'ค่าจ้างทีมงานเสริม / พาร์ทไทม์',
    defaultCategory: 'staff_salary',
    defaultBillingCycle: 'one_time',
    defaultVendor: 'ผู้รับจ้าง / พาร์ทไทม์',
    defaultDetail: 'ค่าจ้างงานบุคลากรชั่วคราวตามใบสำคัญรับเงินจริง',
  },
  {
    value: 'supabase',
    label: 'Supabase Database & Edge Hosting',
    sublabel: 'คลาวด์ฐานข้อมูล, สตอเรจรูปภาพ และ Edge Functions',
    defaultTitle: 'Supabase Database & Edge Hosting',
    defaultCategory: 'cloud_server',
    defaultBillingCycle: 'monthly',
    defaultVendor: 'Supabase Inc.',
    defaultDetail: 'ค่าบริการโฮสติ้งฐานข้อมูล สตอเรจไฟล์ และระบบเรียลไทม์ตามบิลจริง',
  },
  {
    value: 'google_play',
    label: 'Google Play Console Developer Account',
    sublabel: 'ค่าสมัครบัญชีนักพัฒนา Android ($25 จ่ายครั้งเดียว)',
    defaultTitle: 'Google Play Console Developer Account',
    defaultCategory: 'app_store_fee',
    defaultBillingCycle: 'one_time',
    defaultVendor: 'Google Play',
    defaultDetail: 'ค่าลงทะเบียนบัญชีนักพัฒนา Google Play Console สำหรับเผยแพร่แอป Android',
  },
  {
    value: 'apple_dev',
    label: 'App Store Developer Program (iOS)',
    sublabel: 'ค่าสมาชิกนักพัฒนา iOS ($99/ปี เมื่อเปิดเฟส iOS)',
    defaultTitle: 'App Store Developer Program (iOS)',
    defaultCategory: 'app_store_fee',
    defaultBillingCycle: 'yearly',
    defaultVendor: 'Apple Inc.',
    defaultDetail: 'ค่าสมาชิกรายปีสำหรับเผยแพร่แอปพลิเคชันบน App Store',
  },
  {
    value: 'google_maps',
    label: 'Google Maps Platform (Maps / Geocoding / Places)',
    sublabel: 'บิลค่าเรียกใช้แผนที่และการปักหมุดรายเดือนตามจริง',
    defaultTitle: 'Google Maps Platform API',
    defaultCategory: 'maps_billing',
    defaultBillingCycle: 'monthly',
    defaultVendor: 'Google Cloud',
    defaultDetail: 'ค่าใช้จ่าย API แผนที่และการแปลงพิกัดตามใบแจ้งหนี้รายเดือนจริง',
  },
  {
    value: 'sms_otp',
    label: 'แพ็กเกจ SMS OTP ยืนยันตัวตนเบอร์ไทย',
    sublabel: 'เติมเครดิตส่งรหัส OTP เข้าระบบล็อกอินผู้ใช้',
    defaultTitle: 'แพ็กเกจ SMS OTP ยืนยันตัวตนเบอร์ไทย',
    defaultCategory: 'sms_otp',
    defaultBillingCycle: 'one_time',
    defaultVendor: 'ผู้ให้บริการ SMS OTP',
    defaultDetail: 'ค่าเติมเครดิตแพ็กเกจ SMS OTP ตามใบเสร็จจริง',
  },
  {
    value: 'domain_web',
    label: 'ค่าโดเมน & โฮสติ้งหน้าเอกสารกฎหมาย (PDPA)',
    sublabel: 'โดเมนเว็บไซต์และความเป็นส่วนตัวสำหรับส่ง Store',
    defaultTitle: 'ค่าโดเมนและโฮสติ้งเว็บไซต์ DUMRI',
    defaultCategory: 'domain_hosting',
    defaultBillingCycle: 'yearly',
    defaultVendor: 'Domain Registrar / Cloud',
    defaultDetail: 'ค่าจดโดเมนและโฮสติ้งหน้า Privacy Policy / ลบบัญชีตาม Play Store',
  },
  {
    value: 'gemini_ai',
    label: 'Google Gemini API (คัดกรอง AI / HQ)',
    sublabel: 'ค่าบริการประมวลผล AI ตามการใช้งานจริงรายเดือน',
    defaultTitle: 'Google Gemini API Usage',
    defaultCategory: 'ai_api',
    defaultBillingCycle: 'usage_based',
    defaultVendor: 'Google AI',
    defaultDetail: 'ค่าใช้จ่าย API ปัญญาประดิษฐ์ตามใบแจ้งหนี้จริง',
  },
] as const;

export const SYSTEM_EXPENSE_TEMPLATE_DROPDOWN_OPTIONS = SYSTEM_EXPENSE_TEMPLATES.map((t) => ({
  label: t.label,
  value: t.value,
  sublabel: t.sublabel,
}));

const VALID_CATEGORY_SET = new Set<string>(SYSTEM_EXPENSE_CATEGORIES.map((c) => c.value));
const VALID_CYCLE_SET = new Set<string>(SYSTEM_EXPENSE_BILLING_CYCLES.map((b) => b.value));
const VALID_STATUS_SET = new Set<string>(SYSTEM_EXPENSE_STATUSES.map((s) => s.value));

export function getExpenseCategoryMeta(cat: string): ExpenseCategoryMeta {
  return (
    SYSTEM_EXPENSE_CATEGORIES.find((c) => c.value === cat) ||
    SYSTEM_EXPENSE_CATEGORIES[SYSTEM_EXPENSE_CATEGORIES.length - 1]
  );
}

export function getExpenseBillingCycleLabel(cycle: string): string {
  return SYSTEM_EXPENSE_BILLING_CYCLES.find((b) => b.value === cycle)?.label || 'จ่ายครั้งเดียว';
}

export function getExpenseStatusLabel(status: string): string {
  return SYSTEM_EXPENSE_STATUSES.find((s) => s.value === status)?.label || 'จ่ายจริงแล้ว';
}

function parseYyyyMmDd(dateStr: string): { year: number; month: number; day: number } | null {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function validateSystemExpenseInput(input: SystemOperatingExpenseInput): {
  valid: boolean;
  error?: string;
  normalized?: {
    title: string;
    category: OperatingExpenseCategory;
    amount: number;
    billing_cycle: OperatingExpenseBillingCycle;
    status: OperatingExpenseStatus;
    expense_date: string;
    vendor: string | null;
    reference_no: string | null;
    detail: string | null;
  };
} {
  const title = String(input.title || '').trim();
  if (title.length < 2 || title.length > 200) {
    return { valid: false, error: 'กรุณากรอกชื่อรายการรายจ่ายความยาว 2–200 ตัวอักษร' };
  }

  const category = String(input.category || '').trim();
  if (!VALID_CATEGORY_SET.has(category)) {
    return { valid: false, error: 'หมวดหมู่รายจ่ายไม่ถูกต้อง' };
  }

  const rawAmountStr =
    typeof input.amount === 'string' ? input.amount.trim().replace(/,/g, '') : String(input.amount ?? '');
  if (!rawAmountStr) {
    return { valid: false, error: 'กรุณากรอกจำนวนเงินจริง (บาท)' };
  }
  const amountNum = Number(rawAmountStr);
  if (!Number.isFinite(amountNum) || amountNum < 0 || amountNum > 100_000_000) {
    return { valid: false, error: 'จำนวนเงินต้องอยู่ระหว่าง 0 ถึง 100,000,000 บาท' };
  }

  const billingCycle = String(input.billing_cycle || '').trim();
  if (!VALID_CYCLE_SET.has(billingCycle)) {
    return { valid: false, error: 'รอบการจ่ายเงินไม่ถูกต้อง' };
  }

  const status = String(input.status || '').trim();
  if (!VALID_STATUS_SET.has(status)) {
    return { valid: false, error: 'สถานะการจ่ายไม่ถูกต้อง' };
  }

  const dateStr = String(input.expense_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !parseYyyyMmDd(dateStr)) {
    return { valid: false, error: 'กรุณาระบุวันที่ในรูปแบบ YYYY-MM-DD ที่ถูกต้อง (เช่น 2026-12-13)' };
  }

  const vendorRaw = String(input.vendor ?? '').trim();
  if (vendorRaw.length > 200) {
    return { valid: false, error: 'ชื่อผู้ให้บริการต้องไม่เกิน 200 ตัวอักษร' };
  }

  const refRaw = String(input.reference_no ?? '').trim();
  if (refRaw.length > 120) {
    return { valid: false, error: 'เลขที่ใบเสร็จ/อ้างอิงต้องไม่เกิน 120 ตัวอักษร' };
  }

  const detailRaw = String(input.detail ?? '').trim();
  if (detailRaw.length > 2000) {
    return { valid: false, error: 'รายละเอียดต้องไม่เกิน 2,000 ตัวอักษร' };
  }

  return {
    valid: true,
    normalized: {
      title,
      category: category as OperatingExpenseCategory,
      amount: Math.round(amountNum * 100) / 100,
      billing_cycle: billingCycle as OperatingExpenseBillingCycle,
      status: status as OperatingExpenseStatus,
      expense_date: dateStr,
      vendor: vendorRaw || null,
      reference_no: refRaw || null,
      detail: detailRaw || null,
    },
  };
}

export function isDateInExpensePeriod(
  isoDateOrTimestamp: string,
  period: SystemExpensePeriod,
  nowDate: Date = new Date()
): boolean {
  if (period === 'all') return true;
  const parsed = parseYyyyMmDd(isoDateOrTimestamp);
  if (!parsed) return false;

  const targetUtc = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
  const refUtc = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const msPerDay = 86_400_000;

  if (period === 'today') {
    return targetUtc === refUtc;
  }
  if (period === '7days') {
    return targetUtc >= refUtc - 6 * msPerDay && targetUtc <= refUtc;
  }
  if (period === 'month') {
    return parsed.year === nowDate.getFullYear() && parsed.month === nowDate.getMonth() + 1;
  }
  return true;
}

export function getTodayExpenseDateString(nowDate: Date = new Date()): string {
  const y = nowDate.getFullYear();
  const m = String(nowDate.getMonth() + 1).padStart(2, '0');
  const d = String(nowDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function roundBaht(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function formatSignedBaht(amount: number): string {
  const n = roundBaht(amount);
  if (Math.abs(n) < 0.005) {
    return '฿0.00';
  }
  const absFormatted = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `-฿${absFormatted}` : `฿${absFormatted}`;
}

export function isOrderCountedInRealizedSystemFinance(order: {
  status?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  gp_excluded?: boolean | null;
  gp_exclusion_reason?: string | null;
}): boolean {
  if (!order) return false;
  if (order.status !== 'delivered') return false;
  if (order.payment_status === 'refunded') return false;
  if (order.payment_method !== 'cash' && order.payment_status && order.payment_status !== 'paid') {
    return false;
  }
  if (
    order.gp_excluded === true ||
    order.gp_exclusion_reason === 'DUMRI Laundry GP 0% pass-through'
  ) {
    return false;
  }
  return true;
}

export function computeSystemExpenseTotals(params: {
  riderPayouts: number;
  merchantPayouts: number;
  withdrawalsPaid: number;
  platformRevenue: number;
  gpRevenue: number;
  customerFees: number;
  merchantFees: number;
  operatingExpenses: ReadonlyArray<{ amount: number; status: OperatingExpenseStatus | string }>;
  vatMode?: 'inclusive' | 'exclusive';
  vatRatePercent?: number;
  claimsLossTotal?: number;
}) {
  let totalPaidOperatingCosts = 0;
  let totalPendingOperatingCosts = 0;
  let totalPlannedOperatingCosts = 0;

  for (const row of params.operatingExpenses) {
    const amt = Math.max(0, Number(row.amount) || 0);
    if (row.status === 'planned') {
      totalPlannedOperatingCosts += amt;
    } else if (row.status === 'pending') {
      totalPendingOperatingCosts += amt;
    } else if (row.status === 'paid') {
      totalPaidOperatingCosts += amt;
    }
  }

  // Deduct ONLY 'paid' operating expenses for realized system expenses & Net Profit
  const totalOperatingBilledCosts = totalPaidOperatingCosts;

  const grossPlatformRevenue = roundBaht(Math.max(0, Number(params.platformRevenue) || 0));
  const hasVatConfig = params.vatRatePercent !== undefined || params.vatMode !== undefined;
  const vatMode: 'inclusive' | 'exclusive' = params.vatMode === 'exclusive' ? 'exclusive' : 'inclusive';
  const vatRate = hasVatConfig ? Math.max(0, Number(params.vatRatePercent ?? 7) || 0) : 0;

  let vatAmount = 0;
  let revenueExVat = grossPlatformRevenue;
  if (hasVatConfig && vatRate > 0 && grossPlatformRevenue > 0) {
    if (vatMode === 'inclusive') {
      revenueExVat = roundBaht(grossPlatformRevenue / (1 + vatRate / 100));
      vatAmount = roundBaht(grossPlatformRevenue - revenueExVat);
    } else {
      vatAmount = roundBaht(grossPlatformRevenue * (vatRate / 100));
      revenueExVat = roundBaht(grossPlatformRevenue - vatAmount);
    }
  }

  const claimsLossTotal = roundBaht(Math.max(0, Number(params.claimsLossTotal) || 0));

  const totalSystemExpenses =
    (Number(params.riderPayouts) || 0) +
    (Number(params.merchantPayouts) || 0) +
    totalPaidOperatingCosts +
    claimsLossTotal;

  const netOperatingBalance = roundBaht(
    revenueExVat - totalPaidOperatingCosts - claimsLossTotal
  );

  return {
    totalSystemExpenses: roundBaht(totalSystemExpenses),
    totalRiderPayouts: roundBaht(params.riderPayouts),
    totalMerchantPayouts: roundBaht(params.merchantPayouts),
    totalWithdrawalsPaid: roundBaht(params.withdrawalsPaid),
    totalOperatingBilledCosts: roundBaht(totalOperatingBilledCosts),
    totalPaidOperatingCosts: roundBaht(totalPaidOperatingCosts),
    totalPendingOperatingCosts: roundBaht(totalPendingOperatingCosts),
    totalPlannedOperatingCosts: roundBaht(totalPlannedOperatingCosts),
    totalPlatformRevenue: grossPlatformRevenue,
    vatAmount,
    revenueExVat,
    claimsLossTotal,
    totalGpRevenue: roundBaht(params.gpRevenue),
    totalCustomerPlatformFees: roundBaht(params.customerFees),
    totalMerchantPlatformFees: roundBaht(params.merchantFees),
    netOperatingBalance,
  };
}
