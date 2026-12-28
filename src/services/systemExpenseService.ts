import { supabase } from '../lib/supabase';
import { PlatformFinanceService } from './platformFinanceService';
import { DemoStore } from './demoStore';
import { WithdrawalService, WithdrawalRequest } from './withdrawalService';
import { calculateDeliveryFee } from '../utils/pricing';
import {
  computeSystemExpenseTotals,
  getExpenseBillingCycleLabel,
  getExpenseCategoryMeta,
  getExpenseStatusLabel,
  isDateInExpensePeriod,
  validateSystemExpenseInput,
  type OperatingExpenseBillingCycle,
  type OperatingExpenseCategory,
  type OperatingExpenseStatus,
  type SystemExpensePeriod,
  type SystemOperatingExpenseInput,
  type SystemOperatingExpenseRecord,
} from '../utils/systemExpenseRules';

export interface SystemExpenseItem {
  id: string;
  dbId?: number;
  source: 'manual_operating' | 'auto_order' | 'auto_withdrawal';
  editable: boolean;
  countsInTotal: boolean;
  timestamp: string;
  expenseDate?: string;
  category: OperatingExpenseCategory | 'rider_payout' | 'merchant_payout' | 'withdrawal';
  categoryLabel: string;
  categoryIcon: string;
  title: string;
  detail: string;
  amount: number;
  billingCycle?: OperatingExpenseBillingCycle;
  billingCycleLabel?: string;
  vendor?: string;
  referenceNo?: string;
  status: OperatingExpenseStatus | 'paid' | 'pending';
  statusLabel: string;
  orderNo?: string;
  recipientName?: string;
  rawOperatingRecord?: SystemOperatingExpenseRecord;
}

export interface SystemFinancialSummary {
  totalSystemExpenses: number;
  totalRiderPayouts: number;
  totalMerchantPayouts: number;
  totalWithdrawalsPaid: number;
  totalOperatingBilledCosts: number;
  totalPlannedOperatingCosts: number;
  editableOperatingCount: number;

  totalPlatformRevenue: number;
  totalGpRevenue: number;
  totalCustomerPlatformFees: number;
  totalMerchantPlatformFees: number;

  netOperatingBalance: number;
  totalCompletedOrders: number;
  items: SystemExpenseItem[];
}

function mapDbRowToRecord(row: any): SystemOperatingExpenseRecord {
  return {
    id: Number(row.id),
    title: String(row.title || ''),
    category: row.category as OperatingExpenseCategory,
    amount: Number(row.amount || 0),
    billing_cycle: row.billing_cycle as OperatingExpenseBillingCycle,
    status: row.status as OperatingExpenseStatus,
    expense_date: String(row.expense_date || ''),
    vendor: row.vendor ? String(row.vendor) : null,
    reference_no: row.reference_no ? String(row.reference_no) : null,
    detail: row.detail ? String(row.detail) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || row.created_at || ''),
  };
}

function mapDbError(err: any, fallback: string): Error {
  const msg = String(err?.message || err?.details || '').trim();
  if (/row-level security|permission denied|insufficient_privilege/i.test(msg)) {
    return new Error('เฉพาะ Super Admin / Admin ที่มีสิทธิ์เท่านั้นที่สามารถเพิ่ม แก้ไข หรือลบรายจ่ายระบบได้');
  }
  return new Error(msg || fallback);
}

export class SystemExpenseService {
  static async listOperatingExpenses(): Promise<SystemOperatingExpenseRecord[]> {
    const { data, error } = await supabase
      .from('system_operating_expenses')
      .select(
        'id, title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail, created_at, updated_at'
      )
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      throw mapDbError(error, 'ไม่สามารถโหลดรายการรายจ่ายระบบได้');
    }

    return (data || []).map(mapDbRowToRecord);
  }

  static async createOperatingExpense(
    input: SystemOperatingExpenseInput
  ): Promise<SystemOperatingExpenseRecord> {
    const check = validateSystemExpenseInput(input);
    if (!check.valid || !check.normalized) {
      throw new Error(check.error || 'ข้อมูลรายจ่ายไม่ถูกต้อง');
    }

    const { data, error } = await supabase
      .from('system_operating_expenses')
      .insert(check.normalized)
      .select(
        'id, title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail, created_at, updated_at'
      )
      .single();

    if (error || !data) {
      throw mapDbError(error, 'ไม่สามารถบันทึกรายจ่ายระบบได้');
    }

    PlatformFinanceService.invalidateCache();
    return mapDbRowToRecord(data);
  }

  static async updateOperatingExpense(
    id: number,
    input: SystemOperatingExpenseInput
  ): Promise<SystemOperatingExpenseRecord> {
    if (!Number.isFinite(id) || id <= 0) {
      throw new Error('รหัสรายการไม่ถูกต้อง');
    }

    const check = validateSystemExpenseInput(input);
    if (!check.valid || !check.normalized) {
      throw new Error(check.error || 'ข้อมูลรายจ่ายไม่ถูกต้อง');
    }

    const { data, error } = await supabase
      .from('system_operating_expenses')
      .update(check.normalized)
      .eq('id', id)
      .select(
        'id, title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail, created_at, updated_at'
      )
      .single();

    if (error || !data) {
      throw mapDbError(error, 'ไม่สามารถแก้ไขรายการรายจ่ายระบบได้');
    }

    PlatformFinanceService.invalidateCache();
    return mapDbRowToRecord(data);
  }

  static async deleteOperatingExpense(id: number): Promise<void> {
    if (!Number.isFinite(id) || id <= 0) {
      throw new Error('รหัสรายการไม่ถูกต้อง');
    }

    const { error } = await supabase
      .from('system_operating_expenses')
      .delete()
      .eq('id', id);

    if (error) {
      throw mapDbError(error, 'ไม่สามารถลบรายการรายจ่ายระบบได้');
    }
    PlatformFinanceService.invalidateCache();
  }

  /**
   * Fetches actual system expenses from live Supabase orders, withdrawals,
   * and Super Admin-managed rows in system_operating_expenses (zero hardcoded costs).
   */
  static async getRealSystemExpenses(
    period: SystemExpensePeriod = 'all'
  ): Promise<SystemFinancialSummary> {
    try {
      const [orders, withdrawalsResult, operatingResult] = await Promise.all([
        DemoStore.getOrders(),
        WithdrawalService.getAllRequests().catch(() => [] as WithdrawalRequest[]),
        this.listOperatingExpenses().catch((err) => {
          console.warn('listOperatingExpenses note:', err?.message || err);
          return [] as SystemOperatingExpenseRecord[];
        }),
      ]);

      const now = new Date();
      const filteredOrders = orders.filter((o) =>
        isDateInExpensePeriod(String(o.placed_at || o.completed_at || ''), period, now)
      );

      const expenseItems: SystemExpenseItem[] = [];
      let totalRiderPayouts = 0;
      let totalMerchantPayouts = 0;
      let totalCustomerFees = 0;
      let totalMerchantFees = 0;
      let totalGpRevenue = 0;
      let completedOrdersCount = 0;

      // 1. Live delivered orders (rider + merchant payouts)
      filteredOrders.forEach((o) => {
        if (o.status !== 'delivered') return;

        const isPickup = o.delivery_mode === 'pickup';
        const isRide = o.order_type === 'ride';
        const isMart = o.order_type === 'mart';
        const dist = Number.isFinite(Number(o.distance_km)) ? Number(o.distance_km) : 1.5;

        const riderPayout = isPickup
          ? 0
          : o.rider_payout !== null &&
              o.rider_payout !== undefined &&
              Number.isFinite(Number(o.rider_payout))
            ? Number(o.rider_payout)
            : Number(o.delivery_fee) ||
              calculateDeliveryFee(
                dist,
                o.vehicle_type === 'car' ? 'car' : 'bike',
                0,
                (o.order_type || 'food') as 'food' | 'ride' | 'mart' | 'parcel'
              );

        const merchantFee =
          isRide || isMart
            ? 0
            : o.merchant_platform_fee !== null &&
                o.merchant_platform_fee !== undefined &&
                Number.isFinite(Number(o.merchant_platform_fee))
              ? Number(o.merchant_platform_fee)
              : 0;

        const customerFee =
          o.platform_fee !== null &&
          o.platform_fee !== undefined &&
          Number.isFinite(Number(o.platform_fee))
            ? Number(o.platform_fee)
            : 0;

        const gpAmount = isRide || isMart ? 0 : Number(o.gp_amount) || 0;
        const merchantPayout =
          isRide || isMart
            ? 0
            : o.merchant_payout !== null &&
                o.merchant_payout !== undefined &&
                Number.isFinite(Number(o.merchant_payout))
              ? Number(o.merchant_payout)
              : Math.max(0, (Number(o.subtotal) || 0) - gpAmount - merchantFee);

        completedOrdersCount++;
        totalRiderPayouts += riderPayout;
        totalMerchantPayouts += merchantPayout;
        totalCustomerFees += customerFee;
        totalMerchantFees += merchantFee;
        totalGpRevenue += gpAmount;

        if (!isPickup && riderPayout > 0) {
          expenseItems.push({
            id: `exp-rider-${o.id}`,
            source: 'auto_order',
            editable: false,
            countsInTotal: true,
            timestamp: o.completed_at || o.placed_at || now.toISOString(),
            category: 'rider_payout',
            categoryLabel: 'ค่ารอบไรเดอร์ (100%)',
            categoryIcon: '🛵',
            title: `ค่ารอบจัดส่ง #${o.order_no || o.id}`,
            detail: `ระยะทาง ${dist.toFixed(1)} กม. • ไรเดอร์ส่งมอบสำเร็จ`,
            amount: riderPayout,
            status: 'paid',
            statusLabel: 'โอนเข้ากระเป๋าไรเดอร์แล้ว',
            orderNo: o.order_no || `DMR-${o.id}`,
            recipientName: o.shop_name,
          });
        }

        if (!isRide && !isMart && merchantPayout > 0) {
          expenseItems.push({
            id: `exp-merch-${o.id}`,
            source: 'auto_order',
            editable: false,
            countsInTotal: true,
            timestamp: o.completed_at || o.placed_at || now.toISOString(),
            category: 'merchant_payout',
            categoryLabel: 'รายได้สุทธิร้านค้า',
            categoryIcon: '🏪',
            title: `ยอดค่าอาหาร #${o.order_no || o.id}`,
            detail: `ร้าน: ${o.shop_name} • ยอดอาหาร ฿${o.subtotal} (หัก GP ฿${gpAmount})`,
            amount: merchantPayout,
            status: 'paid',
            statusLabel: 'โอนให้ร้านค้าเรียบร้อย',
            orderNo: o.order_no || `DMR-${o.id}`,
            recipientName: o.shop_name,
          });
        }
      });

      // 2. Live completed withdrawals (tracked separately; not double-counted into order payouts)
      let totalWithdrawalsPaid = 0;
      withdrawalsResult
        .filter(
          (w) =>
            w.status === 'completed' &&
            isDateInExpensePeriod(String(w.completed_at || w.created_at || ''), period, now)
        )
        .forEach((w) => {
          totalWithdrawalsPaid += w.amount || 0;
          expenseItems.push({
            id: `exp-wd-${w.id}`,
            source: 'auto_withdrawal',
            editable: false,
            countsInTotal: false,
            timestamp: w.completed_at || w.created_at || now.toISOString(),
            category: 'withdrawal',
            categoryLabel: 'เงินโอนถอนออกจากระบบ',
            categoryIcon: '🏦',
            title: `โอนเงินตามคำขอถอนเงิน #${w.id}`,
            detail: `โอนเข้าบัญชี: ${w.bank_name || 'ธนาคาร'} (${w.account_number || '-'})`,
            amount: w.amount,
            status: 'paid',
            statusLabel: 'โอนสำเร็จ',
            recipientName: w.account_holder_name || w.requester_name,
          });
        });

      // 3. Real editable operating expenses from Supabase
      const filteredOperating = operatingResult.filter((exp) =>
        isDateInExpensePeriod(exp.expense_date, period, now)
      );

      filteredOperating.forEach((exp) => {
        const meta = getExpenseCategoryMeta(exp.category);
        const detailParts = [
          exp.detail || '',
          exp.vendor ? `ผู้ให้บริการ: ${exp.vendor}` : '',
          exp.reference_no ? `อ้างอิง: ${exp.reference_no}` : '',
        ].filter(Boolean);

        expenseItems.push({
          id: `exp-op-${exp.id}`,
          dbId: exp.id,
          source: 'manual_operating',
          editable: true,
          countsInTotal: exp.status !== 'planned',
          timestamp: `${exp.expense_date}T12:00:00.000Z`,
          expenseDate: exp.expense_date,
          category: exp.category,
          categoryLabel: meta.label,
          categoryIcon: meta.icon,
          title: exp.title,
          detail: detailParts.join(' • ') || 'บันทึกรายจ่ายระบบโดยผู้ดูแลระบบ',
          amount: exp.amount,
          billingCycle: exp.billing_cycle,
          billingCycleLabel: getExpenseBillingCycleLabel(exp.billing_cycle),
          vendor: exp.vendor || undefined,
          referenceNo: exp.reference_no || undefined,
          status: exp.status,
          statusLabel: getExpenseStatusLabel(exp.status),
          recipientName: exp.vendor || undefined,
          rawOperatingRecord: exp,
        });
      });

      const totalPlatformRevenue = totalCustomerFees + totalMerchantFees + totalGpRevenue;
      const totals = computeSystemExpenseTotals({
        riderPayouts: totalRiderPayouts,
        merchantPayouts: totalMerchantPayouts,
        withdrawalsPaid: totalWithdrawalsPaid,
        platformRevenue: totalPlatformRevenue,
        gpRevenue: totalGpRevenue,
        customerFees: totalCustomerFees,
        merchantFees: totalMerchantFees,
        operatingExpenses: filteredOperating,
      });

      expenseItems.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

      return {
        ...totals,
        editableOperatingCount: filteredOperating.length,
        totalCompletedOrders: completedOrdersCount,
        items: expenseItems,
      };
    } catch (err) {
      console.error('getRealSystemExpenses error:', err);
      return {
        totalSystemExpenses: 0,
        totalRiderPayouts: 0,
        totalMerchantPayouts: 0,
        totalWithdrawalsPaid: 0,
        totalOperatingBilledCosts: 0,
        totalPlannedOperatingCosts: 0,
        editableOperatingCount: 0,
        totalPlatformRevenue: 0,
        totalGpRevenue: 0,
        totalCustomerPlatformFees: 0,
        totalMerchantPlatformFees: 0,
        netOperatingBalance: 0,
        totalCompletedOrders: 0,
        items: [],
      };
    }
  }
}
