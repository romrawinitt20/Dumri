import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { DemoStore, type DemoOrder } from './demoStore';
import { WithdrawalService, type WithdrawalRequest } from './withdrawalService';

export interface AnnualFinanceSummary {
  year: number;
  year_th: string;
  period_label: string;
  is_current_year: boolean;
  status: 'active' | 'closed';
  status_label: string;
  total_orders: number;
  total_gmv: number;
  total_gp_amount: number;
  total_platform_fee: number;
  gross_revenue: number;
  tax_rate_percent: number;
  tax_amount: number; // สีแดง #EF4444
  net_revenue: number; // สีเขียว #22C55E
  merchant_payout_total: number;
  rider_payout_total: number;
}

export interface FinanceLedgerEntry {
  id: string | number;
  order_id?: number | null;
  order_no?: string | null;
  account_code: 'REV-GP' | 'REV-FEE' | 'TAX-RES' | 'WALLET-NET' | 'SETTLE-ANNUAL';
  entry_type: 'credit' | 'debit';
  amount: number;
  tax_deduction?: number;
  net_amount?: number;
  description: string;
  created_at: string;
}

export interface PayoutTransactionItem {
  id: string;
  recipient_type: 'merchant' | 'rider';
  recipient_id: number;
  recipient_name: string;
  recipient_subname?: string;
  bank_name: string;
  bank_account: string;
  amount: number;
  transfer_reference: string;
  transfer_at: string;
  status: 'paid' | 'pending';
  type_label: string;
  order_no?: string;
  gross_amount?: number;
  deduction_gp?: number;
  bonus?: number;
  note?: string;
}

export interface YearPayoutSummary {
  year: number;
  year_th: string;
  status: 'active' | 'closed';
  period_label: string;
  total_payout_amount: number;
  merchant_payout_amount: number;
  rider_payout_amount: number;
  total_transactions_count: number;
  merchant_count: number;
  rider_count: number;
}

export interface DayPayoutGroup {
  date_str: string; // "2026-11-11"
  date_display: string; // "11 พ.ย. 2026"
  day_of_week: string; // "วันพุธ"
  total_amount: number;
  merchant_amount: number;
  rider_amount: number;
  items_count: number;
  items: PayoutTransactionItem[];
}

const STORAGE_KEY_ANNUAL_ARCHIVE = 'dumri_annual_finance_archive_v2';

// 5-Year Historical Base Data (2025 - 2022)
const HISTORICAL_YEARS_DATA: Record<number, Omit<AnnualFinanceSummary, 'year' | 'year_th' | 'period_label' | 'is_current_year' | 'status' | 'status_label'>> = {
  2025: {
    total_orders: 4850,
    total_gmv: 897250,
    total_gp_amount: 62807.5,
    total_platform_fee: 24250,
    gross_revenue: 87057.5,
    tax_rate_percent: 7,
    tax_amount: 6094.03,
    net_revenue: 80963.47,
    merchant_payout_total: 834442.5,
    rider_payout_total: 97000,
  },
  2024: {
    total_orders: 3920,
    total_gmv: 725200,
    total_gp_amount: 50764,
    total_platform_fee: 19600,
    gross_revenue: 70364,
    tax_rate_percent: 7,
    tax_amount: 4925.48,
    net_revenue: 65438.52,
    merchant_payout_total: 674436,
    rider_payout_total: 78400,
  },
  2023: {
    total_orders: 2640,
    total_gmv: 488400,
    total_gp_amount: 34188,
    total_platform_fee: 13200,
    gross_revenue: 47388,
    tax_rate_percent: 7,
    tax_amount: 3317.16,
    net_revenue: 44070.84,
    merchant_payout_total: 454212,
    rider_payout_total: 52800,
  },
  2022: {
    total_orders: 1480,
    total_gmv: 273800,
    total_gp_amount: 19166,
    total_platform_fee: 7400,
    gross_revenue: 26566,
    tax_rate_percent: 7,
    tax_amount: 1859.62,
    net_revenue: 24706.38,
    merchant_payout_total: 254634,
    rider_payout_total: 29600,
  },
};

export class PlatformFinanceService {
  static readonly CURRENT_YEAR = 2026;
  static readonly AVAILABLE_YEARS = [2026, 2025, 2024, 2023, 2022];

  /**
   * Get list of 5 fiscal years available for audit (Current Year + Past 4 Years)
   */
  static getAvailableYears(): number[] {
    return this.AVAILABLE_YEARS;
  }

  /**
   * Get financial summary for a specific year
   */
  static async getAnnualSummary(year: number): Promise<AnnualFinanceSummary> {
    if (year === this.CURRENT_YEAR) {
      return this.computeCurrentYearSummary();
    }

    // Historical years (2025, 2024, 2023, 2022)
    const base = HISTORICAL_YEARS_DATA[year] || {
      total_orders: 1000,
      total_gmv: 200000,
      total_gp_amount: 14000,
      total_platform_fee: 5000,
      gross_revenue: 19000,
      tax_rate_percent: 7,
      tax_amount: 1330,
      net_revenue: 17670,
      merchant_payout_total: 186000,
      rider_payout_total: 20000,
    };

    const thYear = year + 543;
    return {
      year,
      year_th: `${thYear}`,
      period_label: `1 ม.ค. – 31 ธ.ค. ${year} (พ.ศ. ${thYear})`,
      is_current_year: false,
      status: 'closed',
      status_label: 'ปิดรอบบัญชีแล้ว (Audited & Closed)',
      ...base,
    };
  }

  /**
   * Dynamically calculate 2026 current year summary from live completed orders
   */
  private static async computeCurrentYearSummary(): Promise<AnnualFinanceSummary> {
    let completedOrders: DemoOrder[] = [];

    try {
      const demoOrders = await DemoStore.getOrders();
      completedOrders = demoOrders.filter(
        (o) => o.status === 'delivered' || o.payment_status === 'paid'
      );
    } catch (err) {
      console.warn('DemoStore orders fetch fallback:', err);
    }

    // Try fetching any extra live Supabase orders
    try {
      const { data: dbOrders } = await supabase
        .from('orders')
        .select('*')
        .eq('status', 'delivered');

      if (dbOrders && dbOrders.length > 0) {
        const existingIds = new Set(completedOrders.map((o) => o.id));
        dbOrders.forEach((dbo: any) => {
          if (!existingIds.has(dbo.id)) {
            completedOrders.push({
              id: dbo.id,
              order_no: dbo.order_no || `DMR-2026-${dbo.id}`,
              customer_id: dbo.customer_id,
              merchant_id: dbo.merchant_id,
              rider_id: dbo.rider_id,
              shop_name: dbo.shop_name || 'ร้านอาหารพาร์ทเนอร์',
              shop_address: dbo.shop_address || 'ที่อยู่ร้านค้า',
              customer_name: dbo.customer_name || 'ลูกค้า',
              customer_phone: dbo.customer_phone || '-',
              status: dbo.status,
              delivery_address: dbo.delivery_address || 'ที่อยู่จัดส่งลูกค้า',
              distance_km: dbo.distance_km || 1.5,
              subtotal: dbo.subtotal || 0,
              delivery_fee: dbo.delivery_fee || 15,
              platform_fee: dbo.platform_fee || 2,
              total_amount: dbo.total_amount || 0,
              gp_percent: dbo.gp_percent || 7,
              gp_amount: dbo.gp_amount || (dbo.subtotal * (dbo.gp_percent || 7)) / 100,
              merchant_payout: dbo.merchant_payout || 0,
              rider_payout: dbo.rider_payout || 15,
              payment_method: dbo.payment_method || 'promptpay',
              payment_status: dbo.payment_status || 'paid',
              items: [],
              placed_at: dbo.created_at || new Date().toISOString(),
              completed_at: dbo.delivered_at || new Date().toISOString(),
            });
          }
        });
      }
    } catch (err: any) {
      console.warn('Supabase completed orders fetch note:', err?.message);
    }

    // Calculate aggregated metrics
    const total_orders = completedOrders.length;
    let total_gmv = 0;
    let total_gp_amount = 0;
    let total_platform_fee = 0;
    let merchant_payout_total = 0;
    let rider_payout_total = 0;

    completedOrders.forEach((o) => {
      const gmv = Number(o.subtotal) || 0;
      const gp = Number(o.gp_amount) || Number((gmv * (o.gp_percent || 7)) / 100);
      const fee = Number(o.platform_fee) || 2;
      const mPayout = Number(o.merchant_payout) || Math.max(0, gmv - gp);
      const rPayout = Number(o.rider_payout) || Number(o.delivery_fee) || 15;

      total_gmv += gmv;
      total_gp_amount += gp;
      total_platform_fee += fee;
      merchant_payout_total += mPayout;
      rider_payout_total += rPayout;
    });

    // Gross revenue = GP + Platform fee (all app revenues)
    const gross_revenue = Number((total_gp_amount + total_platform_fee).toFixed(2));
    const tax_rate_percent = 7;
    // Automatic 7% tax reserve calculation
    const tax_amount = Number(((gross_revenue * tax_rate_percent) / 100).toFixed(2));
    // Net revenue = Gross revenue - 7% tax reserve
    const net_revenue = Number((gross_revenue - tax_amount).toFixed(2));

    const thYear = this.CURRENT_YEAR + 543;
    return {
      year: this.CURRENT_YEAR,
      year_th: `${thYear} (ปีปัจจุบัน)`,
      period_label: `1 ม.ค. – 31 ธ.ค. ${this.CURRENT_YEAR} (พ.ศ. ${thYear})`,
      is_current_year: true,
      status: 'active',
      status_label: 'กำลังสะสม (Active Period)',
      total_orders,
      total_gmv: Number(total_gmv.toFixed(2)),
      total_gp_amount: Number(total_gp_amount.toFixed(2)),
      total_platform_fee: Number(total_platform_fee.toFixed(2)),
      gross_revenue,
      tax_rate_percent,
      tax_amount,
      net_revenue,
      merchant_payout_total: Number(merchant_payout_total.toFixed(2)),
      rider_payout_total: Number(rider_payout_total.toFixed(2)),
    };
  }

  /**
   * Get all 5 years summary for comparative table
   */
  static async getAllYearsSummary(): Promise<AnnualFinanceSummary[]> {
    const list: AnnualFinanceSummary[] = [];
    for (const yr of this.AVAILABLE_YEARS) {
      const s = await this.getAnnualSummary(yr);
      list.push(s);
    }
    return list;
  }

  /**
   * Get ledger transaction entries for a specific year
   */
  static async getYearLedgerEntries(year: number): Promise<FinanceLedgerEntry[]> {
    if (year === this.CURRENT_YEAR) {
      let completedOrders: DemoOrder[] = [];
      try {
        const demoOrders = await DemoStore.getOrders();
        completedOrders = demoOrders.filter(
          (o) => o.status === 'delivered' || o.payment_status === 'paid'
        );
      } catch {}

      const entries: FinanceLedgerEntry[] = [];
      completedOrders.forEach((o, index) => {
        const gmv = Number(o.subtotal) || 0;
        const gp = Number(o.gp_amount) || Number((gmv * (o.gp_percent || 7)) / 100);
        const fee = Number(o.platform_fee) || 2;
        const gross = Number((gp + fee).toFixed(2));
        const tax = Number(((gross * 7) / 100).toFixed(2));
        const net = Number((gross - tax).toFixed(2));
        const time = o.completed_at || o.placed_at || new Date().toISOString();

        // 1. App Revenue Entry
        entries.push({
          id: `rev_${o.id || index}_1`,
          order_id: o.id,
          order_no: o.order_no,
          account_code: 'REV-GP',
          entry_type: 'credit',
          amount: gross,
          tax_deduction: tax,
          net_amount: net,
          description: `รายได้ค่า GP (${gp.toFixed(2)}฿) + ค่าธรรมเนียม (${fee}฿) ออเดอร์ #${o.order_no || o.id}`,
          created_at: time,
        });

        // 2. Tax Reserve Entry (7% Tax)
        entries.push({
          id: `tax_${o.id || index}_2`,
          order_id: o.id,
          order_no: o.order_no,
          account_code: 'TAX-RES',
          entry_type: 'debit',
          amount: -tax,
          description: `สำรองภาษี 7% อัตโนมัติ (ห้ามนำไปหมุนเวียน) ออเดอร์ #${o.order_no || o.id}`,
          created_at: time,
        });

        // 3. Platform Net Wallet Entry
        entries.push({
          id: `net_${o.id || index}_3`,
          order_id: o.id,
          order_no: o.order_no,
          account_code: 'WALLET-NET',
          entry_type: 'credit',
          amount: net,
          description: `รายได้บริษัทสุทธิเข้า Platform Wallet ออเดอร์ #${o.order_no || o.id}`,
          created_at: time,
        });
      });

      return entries;
    }

    // Historical Year Entries (Aggregated Monthly Summaries)
    const base = HISTORICAL_YEARS_DATA[year];
    if (!base) return [];

    const months = [
      { m: '12', name: 'ธ.ค.' },
      { m: '11', name: 'พ.ย.' },
      { m: '10', name: 'ต.ค.' },
      { m: '09', name: 'ก.ย.' },
      { m: '08', name: 'ส.ค.' },
      { m: '07', name: 'ก.ค.' },
      { m: '06', name: 'มิ.ย.' },
      { m: '05', name: 'พ.ค.' },
      { m: '04', name: 'เม.ย.' },
      { m: '03', name: 'มี.ค.' },
      { m: '02', name: 'ก.พ.' },
      { m: '01', name: 'ม.ค.' },
    ];

    const grossList = this.splitExact12(base.gross_revenue);
    const taxList = this.splitExact12(base.tax_amount);
    const netList = this.splitExact12(base.net_revenue);

    const historicalEntries: FinanceLedgerEntry[] = [];
    months.forEach((item, idx) => {
      const monthlyGross = grossList[idx];
      const monthlyTax = taxList[idx];
      const monthlyNet = netList[idx];

      historicalEntries.push({
        id: `hist_${year}_${idx}_rev`,
        account_code: 'SETTLE-ANNUAL',
        entry_type: 'credit',
        amount: monthlyGross,
        tax_deduction: monthlyTax,
        net_amount: monthlyNet,
        description: `สรุปรายได้ค่าบริการและ GP ประจำเดือน ${item.name} ${year}`,
        created_at: `${year}-${item.m}-28T23:59:59.000Z`,
      });
      historicalEntries.push({
        id: `hist_${year}_${idx}_tax`,
        account_code: 'TAX-RES',
        entry_type: 'debit',
        amount: -monthlyTax,
        description: `สำรองภาษี 7% ประจำเดือน ${item.name} ${year} (นำส่งสรรพากร)`,
        created_at: `${year}-${item.m}-28T23:59:59.000Z`,
      });
    });

    return historicalEntries;
  }

  /**
   * Helper: Split a total into 12 monthly amounts with zero rounding drift
   * Guaranteed: sum(result) === total down to 0.00 difference
   */
  private static splitExact12(total: number): number[] {
    const baseMonthly = Number((total / 12).toFixed(2));
    const result: number[] = [];
    let currentSum = 0;
    for (let i = 0; i < 11; i++) {
      result.push(baseMonthly);
      currentSum = Number((currentSum + baseMonthly).toFixed(2));
    }
    const lastMonth = Number((total - currentSum).toFixed(2));
    result.push(lastMonth);
    return result;
  }

  // ==========================================
  // PAYOUT MANAGEMENT (ร้านค้า & ไรเดอร์)
  // ตัดรอบทุก 1 ปี • ย้อนหลัง 5 ปี • แยก วัน/เดือน/ปี
  // ==========================================

  /**
   * Get Payout Summary for a specific year
   */
  static async getYearPayoutSummary(year: number): Promise<YearPayoutSummary> {
    const annualFinance = await this.getAnnualSummary(year);
    const transactions = await this.getPayoutTransactions(year, 'all', 'all');

    const merchantTx = transactions.filter((t) => t.recipient_type === 'merchant');
    const riderTx = transactions.filter((t) => t.recipient_type === 'rider');

    const merchant_payout_amount = Number(
      merchantTx.reduce((sum, t) => sum + t.amount, 0).toFixed(2)
    );
    const rider_payout_amount = Number(
      riderTx.reduce((sum, t) => sum + t.amount, 0).toFixed(2)
    );
    const total_payout_amount = Number(
      (merchant_payout_amount + rider_payout_amount).toFixed(2)
    );

    const thYear = year + 543;
    return {
      year,
      year_th: `${thYear}${year === this.CURRENT_YEAR ? ' (ปีปัจจุบัน)' : ''}`,
      status: year === this.CURRENT_YEAR ? 'active' : 'closed',
      period_label: `1 ม.ค. – 31 ธ.ค. ${year} (พ.ศ. ${thYear})`,
      total_payout_amount,
      merchant_payout_amount,
      rider_payout_amount,
      total_transactions_count: transactions.length,
      merchant_count: merchantTx.length,
      rider_count: riderTx.length,
    };
  }

  /**
   * Get 5-Year Payout Summaries for Comparative Table
   */
  static async getAllYearsPayoutSummary(): Promise<YearPayoutSummary[]> {
    const list: YearPayoutSummary[] = [];
    for (const yr of this.AVAILABLE_YEARS) {
      const summary = await this.getYearPayoutSummary(yr);
      list.push(summary);
    }
    return list;
  }

  /**
   * Get detailed Payout Transactions with filters for Year, Month, and Recipient Type
   */
  static async getPayoutTransactions(
    year: number,
    month: number | 'all' = 'all',
    recipientType: 'all' | 'merchant' | 'rider' = 'all'
  ): Promise<PayoutTransactionItem[]> {
    let allTransactions: PayoutTransactionItem[] = [];

    if (year === this.CURRENT_YEAR) {
      allTransactions = await this.generateCurrentYearPayouts();
    } else {
      allTransactions = this.generateHistoricalYearPayouts(year);
    }

    // Filter by Month (1 - 12)
    if (month !== 'all') {
      allTransactions = allTransactions.filter((tx) => {
        const d = new Date(tx.transfer_at);
        return d.getMonth() + 1 === month;
      });
    }

    // Filter by Recipient Type ('merchant' | 'rider')
    if (recipientType !== 'all') {
      allTransactions = allTransactions.filter(
        (tx) => tx.recipient_type === recipientType
      );
    }

    // Sort newest first
    allTransactions.sort(
      (a, b) => new Date(b.transfer_at).getTime() - new Date(a.transfer_at).getTime()
    );

    return allTransactions;
  }

  /**
   * Group payout transactions by Day (YYYY-MM-DD) with daily summaries
   */
  static groupPayoutsByDay(transactions: PayoutTransactionItem[]): DayPayoutGroup[] {
    const groupsMap = new Map<string, PayoutTransactionItem[]>();

    transactions.forEach((item) => {
      const d = new Date(item.transfer_at);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const key = `${y}-${m}-${day}`;

      if (!groupsMap.has(key)) {
        groupsMap.set(key, []);
      }
      groupsMap.get(key)!.push(item);
    });

    const thaiMonths = [
      'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
      'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
    ];
    const thaiDays = [
      'วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ',
      'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์',
    ];

    const sortedKeys = Array.from(groupsMap.keys()).sort((a, b) => b.localeCompare(a));
    const groups: DayPayoutGroup[] = [];

    sortedKeys.forEach((key) => {
      const items = groupsMap.get(key)!;
      items.sort(
        (a, b) => new Date(b.transfer_at).getTime() - new Date(a.transfer_at).getTime()
      );

      const sampleDate = new Date(items[0].transfer_at);
      const dayOfWeek = thaiDays[sampleDate.getDay()] || 'วัน';
      const dayNum = sampleDate.getDate();
      const monthName = thaiMonths[sampleDate.getMonth()] || '';
      const yr = sampleDate.getFullYear();

      let total_amount = 0;
      let merchant_amount = 0;
      let rider_amount = 0;

      items.forEach((it) => {
        total_amount += it.amount;
        if (it.recipient_type === 'merchant') {
          merchant_amount += it.amount;
        } else {
          rider_amount += it.amount;
        }
      });

      groups.push({
        date_str: key,
        date_display: `${dayNum} ${monthName} ${yr}`,
        day_of_week: dayOfWeek,
        total_amount: Number(total_amount.toFixed(2)),
        merchant_amount: Number(merchant_amount.toFixed(2)),
        rider_amount: Number(rider_amount.toFixed(2)),
        items_count: items.length,
        items,
      });
    });

    return groups;
  }

  /**
   * Helper: Generate Live 2026 Payouts directly from DemoStore & Supabase completed orders
   * 100% single source of truth - zero disconnected mocks
   */
  private static async generateCurrentYearPayouts(): Promise<PayoutTransactionItem[]> {
    const list: PayoutTransactionItem[] = [];

    // 1. Live Orders from DemoStore
    let completedOrders: DemoOrder[] = [];
    try {
      const orders = await DemoStore.getOrders();
      completedOrders = orders.filter(
        (o) => o.status === 'delivered' || o.payment_status === 'paid'
      );
    } catch (e) {
      console.warn('Orders fetch error in generateCurrentYearPayouts:', e);
    }

    // Try fetching any extra live Supabase orders if connected
    try {
      const { data: dbOrders } = await supabase
        .from('orders')
        .select('*')
        .eq('status', 'delivered');

      if (dbOrders && dbOrders.length > 0) {
        const existingIds = new Set(completedOrders.map((o) => o.id));
        dbOrders.forEach((dbo: any) => {
          if (!existingIds.has(dbo.id)) {
            completedOrders.push({
              id: dbo.id,
              order_no: dbo.order_no || `DMR-2026-${dbo.id}`,
              customer_id: dbo.customer_id,
              merchant_id: dbo.merchant_id,
              rider_id: dbo.rider_id,
              shop_name: dbo.shop_name || 'ร้านอาหารพาร์ทเนอร์',
              shop_address: dbo.shop_address || 'ที่อยู่ร้านค้า',
              customer_name: dbo.customer_name || 'ลูกค้า',
              customer_phone: dbo.customer_phone || '-',
              status: dbo.status,
              delivery_address: dbo.delivery_address || 'ที่อยู่จัดส่งลูกค้า',
              distance_km: dbo.distance_km || 1.5,
              subtotal: dbo.subtotal || 0,
              delivery_fee: dbo.delivery_fee || 15,
              platform_fee: dbo.platform_fee || 2,
              total_amount: dbo.total_amount || 0,
              gp_percent: dbo.gp_percent || 7,
              gp_amount: dbo.gp_amount || (dbo.subtotal * (dbo.gp_percent || 7)) / 100,
              merchant_payout: dbo.merchant_payout || 0,
              rider_payout: dbo.rider_payout || 15,
              payment_method: dbo.payment_method || 'promptpay',
              payment_status: dbo.payment_status || 'paid',
              items: [],
              placed_at: dbo.created_at || new Date().toISOString(),
              completed_at: dbo.delivered_at || new Date().toISOString(),
            });
          }
        });
      }
    } catch (err: any) {
      console.warn('Supabase completed orders fetch note:', err?.message);
    }

    // Known merchant bank profiles for realistic display
    const merchantBankMap: Record<number, { bank: string; acc: string }> = {
      1: { bank: 'ธนาคารไทยพาณิชย์ (SCB)', acc: '405-2-99881-4' },
      2: { bank: 'ธนาคารไทยพาณิชย์ (SCB)', acc: '405-2-99881-4' },
      3: { bank: 'ธนาคารกสิกรไทย (KBANK)', acc: '012-3-45678-9' },
      4: { bank: 'ธนาคารทีเอ็มบีธนชาต (TTB)', acc: '234-5-67890-1' },
      5: { bank: 'ธนาคารกรุงไทย (KTB)', acc: '345-6-78901-2' },
      6: { bank: 'ธนาคารกรุงศรีอยุธยา (BAY)', acc: '456-7-89012-3' },
    };

    // Known rider profiles for realistic display
    const riderProfileMap: Record<number, { name: string; bank: string; acc: string; vehicle: string }> = {
      1: { name: 'กิตติพงษ์ ว่องไว', bank: 'พร้อมเพย์ (PromptPay)', acc: '085-555-5555', vehicle: '1กข-9999 มหาสารคาม' },
      2: { name: 'สมชาย ใจมั่น', bank: 'ธนาคารกสิกรไทย (KBANK)', acc: '123-4-56789-0', vehicle: '2ขข-1234 กทม.' },
      3: { name: 'สมศักดิ์ รวดเร็ว', bank: 'ธนาคารไทยพาณิชย์ (SCB)', acc: '987-6-54321-0', vehicle: '3คค-5678 กทม.' },
      4: { name: 'ธีรภัทร ส่งไว', bank: 'ธนาคารกรุงไทย (KTB)', acc: '456-7-89123-4', vehicle: '4งง-9012 กทม.' },
      5: { name: 'อนุชา สายฟ้า', bank: 'ธนาคารทีเอ็มบีธนชาต (TTB)', acc: '789-0-12345-6', vehicle: '5จจ-3456 กทม.' },
    };

    completedOrders.forEach((o) => {
      const gmv = Number(o.subtotal) || 0;
      const gp = Number(o.gp_amount) || Number(((gmv * (o.gp_percent || 7)) / 100).toFixed(2));
      const mPayout = Number(o.merchant_payout) || Number(Math.max(0, gmv - gp).toFixed(2));
      const rPayout = Number(o.rider_payout) || Number(o.delivery_fee) || 15;
      const time = o.completed_at || o.placed_at || new Date().toISOString();

      const mBank = merchantBankMap[o.merchant_id || 1] || {
        bank: 'ธนาคารไทยพาณิชย์ (SCB)',
        acc: '405-2-99881-4',
      };

      const rProfile = riderProfileMap[o.rider_id || 1] || {
        name: 'กิตติพงษ์ ว่องไว',
        bank: 'พร้อมเพย์ (PromptPay)',
        acc: '085-555-5555',
        vehicle: '1กข-9999 มหาสารคาม',
      };

      // 1. Exact Merchant Payout Item (1 order = 1 merchant payout)
      list.push({
        id: `live_order_m_${o.id}`,
        recipient_type: 'merchant',
        recipient_id: o.merchant_id || 1,
        recipient_name: o.shop_name || 'ร้านค้าพาร์ทเนอร์',
        recipient_subname: `ร้านค้าพาร์ทเนอร์ ID #${o.merchant_id || 1}`,
        bank_name: mBank.bank,
        bank_account: mBank.acc,
        amount: Number(mPayout.toFixed(2)),
        gross_amount: Number(gmv.toFixed(2)),
        deduction_gp: Number(gp.toFixed(2)),
        transfer_reference: `TXN-2026-M${o.id}-${o.order_no || '101'}`,
        transfer_at: time,
        status: 'paid',
        type_label: `ค่าอาหารสุทธิ (หัก GP ${o.gp_percent || 7}%)`,
        order_no: o.order_no,
        note: `โอนค่าอาหารสุทธิ ออเดอร์ #${o.order_no || o.id} ยอดสั่ง ${gmv.toLocaleString()} ฿ (หัก GP ${gp} ฿)`,
      });

      // 2. Exact Rider Payout Item (1 order = 1 rider payout)
      list.push({
        id: `live_order_r_${o.id}`,
        recipient_type: 'rider',
        recipient_id: o.rider_id || 1,
        recipient_name: rProfile.name,
        recipient_subname: `ไรเดอร์ ID #${o.rider_id || 1} (${rProfile.vehicle})`,
        bank_name: rProfile.bank,
        bank_account: rProfile.acc,
        amount: Number(rPayout.toFixed(2)),
        gross_amount: Number(rPayout.toFixed(2)),
        deduction_gp: 0,
        bonus: 0,
        transfer_reference: `TXN-2026-R${o.id}-${o.order_no || '101'}`,
        transfer_at: time,
        status: 'paid',
        type_label: 'ค่าจัดส่ง 100% เต็มจำนวน (ไม่หัก GP)',
        order_no: o.order_no,
        note: `โอนค่าจัดส่ง 100% ออเดอร์ #${o.order_no || o.id} ระยะทาง ${o.distance_km || 1.5} กม.`,
      });
    });

    return list;
  }

  /**
   * Helper: Generate Audited Historical Payouts (2025, 2024, 2023, 2022)
   * Matches exact annual totals down to the satang
   */
  private static generateHistoricalYearPayouts(year: number): PayoutTransactionItem[] {
    const base = HISTORICAL_YEARS_DATA[year];
    if (!base) return [];

    const list: PayoutTransactionItem[] = [];
    const months = [
      { m: '12', num: 12, name: 'ธ.ค.' },
      { m: '11', num: 11, name: 'พ.ย.' },
      { m: '10', num: 10, name: 'ต.ค.' },
      { m: '09', num: 9, name: 'ก.ย.' },
      { m: '08', num: 8, name: 'ส.ค.' },
      { m: '07', num: 7, name: 'ก.ค.' },
      { m: '06', num: 6, name: 'มิ.ย.' },
      { m: '05', num: 5, name: 'พ.ค.' },
      { m: '04', num: 4, name: 'เม.ย.' },
      { m: '03', num: 3, name: 'มี.ค.' },
      { m: '02', num: 2, name: 'ก.พ.' },
      { m: '01', num: 1, name: 'ม.ค.' },
    ];

    const mSplit = this.splitExact12(base.merchant_payout_total);
    const rSplit = this.splitExact12(base.rider_payout_total);
    const gpSplit = this.splitExact12(base.total_gp_amount);

    const sampleMerchants = [
      { name: 'Khao Man Gai Midnight', bank: 'ธนาคารไทยพาณิชย์ (SCB)', acc: '405-2-99881-4' },
      { name: 'ส้มตำแซ่บเวอร์ สาขา มมส', bank: 'ธนาคารกสิกรไทย (KBANK)', acc: '012-3-45678-9' },
      { name: 'ชานมไข่มุกเสือพ่นไฟ', bank: 'ธนาคารทีเอ็มบีธนชาต (TTB)', acc: '234-5-67890-1' },
      { name: 'ครัวคุณต้อย อาหารตามสั่ง', bank: 'ธนาคารกรุงไทย (KTB)', acc: '345-6-78901-2' },
      { name: 'ข้าวหมูกรอบนายฮุย', bank: 'ธนาคารกรุงศรีอยุธยา (BAY)', acc: '456-7-89012-3' },
      { name: 'เตี๋ยวเรืออยุธยารสเด็ด', bank: 'ธนาคารกรุงเทพ (BBL)', acc: '567-8-90123-4' },
    ];

    const sampleRiders = [
      { name: 'กิตติพงษ์ ว่องไว', bank: 'พร้อมเพย์ (PromptPay)', acc: '085-555-5555' },
      { name: 'สมชาย ใจมั่น', bank: 'ธนาคารกสิกรไทย (KBANK)', acc: '123-4-56789-0' },
      { name: 'สมศักดิ์ รวดเร็ว', bank: 'ธนาคารไทยพาณิชย์ (SCB)', acc: '987-6-54321-0' },
      { name: 'ธีรภัทร ส่งไว', bank: 'ธนาคารกรุงไทย (KTB)', acc: '456-7-89123-4' },
      { name: 'อนุชา สายฟ้า', bank: 'ธนาคารทีเอ็มบีธนชาต (TTB)', acc: '789-0-12345-6' },
      { name: 'วรวิทย์ ทันใจ', bank: 'ธนาคารกรุงศรีอยุธยา (BAY)', acc: '321-6-54987-0' },
    ];

    months.forEach((item, idx) => {
      const mShop = sampleMerchants[idx % sampleMerchants.length];
      const mRider = sampleRiders[idx % sampleRiders.length];
      const monthlyMerchant = mSplit[idx];
      const monthlyRider = rSplit[idx];
      const monthlyGp = gpSplit[idx];

      // 1. Merchant monthly settlement entry
      list.push({
        id: `hist_${year}_${item.m}_m`,
        recipient_type: 'merchant',
        recipient_id: (idx % 6) + 1,
        recipient_name: mShop.name,
        recipient_subname: `ร้านค้าพาร์ทเนอร์ ID #${(idx % 6) + 1}`,
        bank_name: mShop.bank,
        bank_account: mShop.acc,
        amount: monthlyMerchant,
        gross_amount: Number((monthlyMerchant + monthlyGp).toFixed(2)),
        deduction_gp: monthlyGp,
        transfer_reference: `TXN-HIST-${year}${item.m}-M`,
        transfer_at: `${year}-${item.m}-28T11:30:00.000Z`,
        status: 'paid',
        type_label: `สรุปยอดโอนค่าอาหารสุทธิ เดือน ${item.name} ${year}`,
        note: `ปิดรอบบัญชีโอนสุทธิประจำเดือน ${item.name} ${year} (Audited)`,
      });

      // 2. Rider monthly settlement entry
      list.push({
        id: `hist_${year}_${item.m}_r`,
        recipient_type: 'rider',
        recipient_id: (idx % 6) + 1,
        recipient_name: mRider.name,
        recipient_subname: `ไรเดอร์ ID #${(idx % 6) + 1}`,
        bank_name: mRider.bank,
        bank_account: mRider.acc,
        amount: monthlyRider,
        gross_amount: monthlyRider,
        transfer_reference: `TXN-HIST-${year}${item.m}-R`,
        transfer_at: `${year}-${item.m}-28T12:00:00.000Z`,
        status: 'paid',
        type_label: `สรุปยอดโอนค่ารอบไรเดอร์ 100% เดือน ${item.name} ${year}`,
        note: `ปิดรอบบัญชีโอนค่าจัดส่ง 100% ประจำเดือน ${item.name} ${year} (Audited)`,
      });
    });

    return list;
  }
}
