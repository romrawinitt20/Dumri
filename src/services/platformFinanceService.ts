import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  doesLocationMatchZoneFilter,
  doesOrderMatchZoneFilter,
} from '../constants/thaiGeography';
import { supabase } from '../lib/supabase';
import type { SuperAdminZoneFilter } from '../types/database.types';
import { DemoStore, type DemoOrder } from './demoStore';
import {
  DEFAULT_DIVIDEND_POLICY,
  type DividendVatMode,
  roundBaht,
} from '../utils/investorDividendRules';
import { WithdrawalService, type WithdrawalRequest } from './withdrawalService';

export interface MonthlyFinanceRow {
  month: number;
  orders_count: number;
  gross_revenue: number;
  tax_amount: number;
  revenue_ex_vat: number;
  operating_expenses_total: number;
  claims_loss_total: number;
  net_profit_before_reserve: number;
}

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
  customer_platform_fee: number;
  merchant_platform_fee: number;
  total_platform_fee: number;
  gross_revenue: number;
  vat_mode?: DividendVatMode;
  tax_rate_percent: number;
  tax_amount: number; // สีแดง #EF4444
  net_revenue: number; // สีเขียว #22C55E (revenue_ex_vat)
  operating_expenses_total: number; // ค่าใช้จ่ายระบบจริง (status = 'paid')
  claims_loss_total?: number; // ยอดเคลมที่แอปแบกรับสุทธิ
  net_after_claims?: number; // คงเหลือหลังหักภาษีและเคลม (ก่อนรายจ่ายระบบ)
  net_profit_before_reserve: number; // กำไร/ขาดทุนสุทธิจริง = round2(revenue_ex_vat - operating_expenses_total - claims_loss_total)
  monthly_rows?: MonthlyFinanceRow[];
  merchant_payout_total: number;
  rider_payout_total: number;
}

export type FinanceSummary = AnnualFinanceSummary;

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
  status: 'paid' | 'pending' | 'accrued_wallet' | 'settled_cash';
  type_label: string;
  order_no?: string;
  gross_amount?: number;
  deduction_gp?: number;
  deduction_fee?: number;
  bonus?: number;
  note?: string;
  transfer_slip_url?: string;
  sender_bank_name?: string;
  sender_account_number?: string;
  approved_by_name?: string;
  requester_zone_name?: string;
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

export const DUMRI_START_YEAR_CE = 2026; // พ.ศ. 2569 — ปีที่เปิดใช้งานระบบจริงและมีออเดอร์จริง
export const DUMRI_START_YEAR_BE = 2569;

const systemNowYear = new Date().getFullYear();
const activeFiscalYear = Math.max(DUMRI_START_YEAR_CE, systemNowYear);

// Available fiscal years: Starts strictly at 2026 (พ.ศ. 2569) upwards
const operationalYears: number[] = [];
for (let y = activeFiscalYear; y >= DUMRI_START_YEAR_CE; y--) {
  operationalYears.push(y);
}
if (operationalYears.length === 0) operationalYears.push(DUMRI_START_YEAR_CE);

export const PlatformFinanceService = {
  CURRENT_YEAR: activeFiscalYear,
  AVAILABLE_YEARS: operationalYears,
  _vatPolicyCache: null as { vat_mode: DividendVatMode; vat_rate_percent: number; fetchedAt: number } | null,
  _inFlightVatPolicy: null as Promise<{ vat_mode: DividendVatMode; vat_rate_percent: number }> | null,
  _completedOrdersCache: null as { orders: DemoOrder[]; fetchedAt: number } | null,
  _inFlightCompletedOrders: null as Promise<{ orders: DemoOrder[]; fetchedFromCloud: boolean }> | null,
  _completedLaundryOrdersCache: null as { orders: DemoOrder[]; fetchedAt: number } | null,
  _inFlightCompletedLaundryOrders: null as Promise<{ orders: DemoOrder[]; fetchedFromCloud: boolean }> | null,
  _claimsCache: null as { rows: any[]; fetchedAt: number } | null,
  _inFlightClaims: null as Promise<any[] | null> | null,

  invalidateCache(): void {
    this._vatPolicyCache = null;
    this._completedOrdersCache = null;
    this._completedLaundryOrdersCache = null;
    this._claimsCache = null;
  },

  async _fetchAllCompletedOrdersRaw(): Promise<{ orders: DemoOrder[]; fetchedFromCloud: boolean }> {
    const now = Date.now();
    if (this._completedOrdersCache && now - this._completedOrdersCache.fetchedAt < 10_000) {
      return { orders: this._completedOrdersCache.orders, fetchedFromCloud: true };
    }
    if (this._inFlightCompletedOrders) {
      return this._inFlightCompletedOrders;
    }

    const flight = (async () => {
      let fetchedFromCloud = false;
      try {
        const pageSize = 1000;
        const maxRows = 25000;
        const allDbOrders: any[] = [];
        let offset = 0;

        while (offset < maxRows) {
          const { data: pageRows, error: dbErr } = await supabase
            .from('orders')
            .select('*')
            .eq('status', 'delivered')
            .neq('payment_status', 'refunded')
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1);

          if (dbErr) {
            throw dbErr;
          }
          fetchedFromCloud = true;
          if (!Array.isArray(pageRows) || pageRows.length === 0) {
            break;
          }
          allDbOrders.push(...pageRows);
          if (pageRows.length < pageSize) {
            break;
          }
          offset += pageSize;
        }

        if (fetchedFromCloud) {
          const mapped = allDbOrders
            .filter((dbo: any) => {
              if (dbo.gp_excluded === true) return false;
              if (dbo.gp_exclusion_reason === 'DUMRI Laundry GP 0% pass-through') return false;
              if (dbo.payment_status === 'refunded') return false;
              if (dbo.payment_method !== 'cash' && dbo.payment_status && dbo.payment_status !== 'paid') {
                return false;
              }
              return true;
            })
            .map((dbo: any) => {
              const svcType = dbo.service_type || 'food';
              const isFood = svcType === 'food';
              const sub = Number(dbo.subtotal) || 0;
              const gpPct =
                dbo.gp_percent !== null && dbo.gp_percent !== undefined
                  ? Number(dbo.gp_percent)
                  : isFood
                    ? 3
                    : 0;
              const gpAmt =
                dbo.gp_amount !== null && dbo.gp_amount !== undefined
                  ? Number(dbo.gp_amount)
                  : Number(((sub * gpPct) / 100).toFixed(2));
              const cFee =
                dbo.platform_fee !== null && dbo.platform_fee !== undefined
                  ? Number(dbo.platform_fee)
                  : isFood
                    ? 2
                    : 0;
              const mFee =
                dbo.merchant_platform_fee !== null && dbo.merchant_platform_fee !== undefined
                  ? Number(dbo.merchant_platform_fee)
                  : isFood
                    ? 2
                    : 0;
              const mPay =
                dbo.merchant_payout !== null && dbo.merchant_payout !== undefined
                  ? Number(dbo.merchant_payout)
                  : Math.max(0, Number((sub - gpAmt - mFee).toFixed(2)));
              return {
                id: dbo.id,
                order_no: dbo.order_no || `DMR-${this.CURRENT_YEAR}-${dbo.id}`,
                customer_id: dbo.customer_id,
                merchant_id: dbo.merchant_id,
                rider_id: dbo.rider_id,
                order_type: svcType,
                delivery_mode: dbo.delivery_mode === 'pickup' ? 'pickup' : 'delivery',
                shop_name: dbo.pickup_address || 'ร้านอาหารพาร์ทเนอร์',
                shop_address: dbo.pickup_address || 'ที่อยู่ร้านค้า',
                customer_name: dbo.drop_detail || 'ลูกค้า Dumri',
                customer_phone: dbo.contact_phone || '-',
                status: dbo.status,
                delivery_address: dbo.drop_address || 'ที่อยู่จัดส่งลูกค้า',
                distance_km: Number(dbo.distance_km) || 0,
                subtotal: sub,
                delivery_fee: dbo.delivery_fee !== null && dbo.delivery_fee !== undefined ? Number(dbo.delivery_fee) : 0,
                platform_fee: cFee,
                merchant_platform_fee: mFee,
                total_amount: Number(dbo.total_amount) || 0,
                gp_percent: gpPct,
                gp_amount: gpAmt,
                merchant_payout: mPay,
                rider_payout: dbo.rider_payout !== null && dbo.rider_payout !== undefined ? Number(dbo.rider_payout) : (Number(dbo.delivery_fee) || 0),
                vat_enabled: Boolean(dbo.vat_enabled),
                vat_mode: dbo.vat_mode || 'exclusive',
                vat_amount: Number(dbo.vat_amount) || 0,
                payment_method: dbo.payment_method || 'promptpay',
                payment_status: dbo.payment_status || 'paid',
                items: [],
                placed_at: dbo.placed_at || dbo.created_at || new Date().toISOString(),
                completed_at: dbo.delivered_at || new Date().toISOString(),
              } as DemoOrder;
            });
          this._completedOrdersCache = { orders: mapped, fetchedAt: Date.now() };
          return { orders: mapped, fetchedFromCloud: true };
        }
      } catch (err: any) {
        console.warn('Supabase completed orders fetch error:', err?.message);
      }
      return { orders: [], fetchedFromCloud: false };
    })().finally(() => {
      this._inFlightCompletedOrders = null;
    });
    this._inFlightCompletedOrders = flight;
    return flight;
  },

  async _fetchAllCompletedLaundryOrdersRaw(): Promise<{ orders: DemoOrder[]; fetchedFromCloud: boolean }> {
    const now = Date.now();
    if (this._completedLaundryOrdersCache && now - this._completedLaundryOrdersCache.fetchedAt < 10_000) {
      return { orders: this._completedLaundryOrdersCache.orders, fetchedFromCloud: true };
    }
    if (this._inFlightCompletedLaundryOrders) {
      return this._inFlightCompletedLaundryOrders;
    }

    const flight = (async () => {
      let fetchedFromCloud = false;
      try {
        const pageSize = 1000;
        const maxRows = 10000;
        const allLaundry: any[] = [];
        let offset = 0;

        while (offset < maxRows) {
          const { data: pageRows, error: dbErr } = await supabase
            .from('laundry_orders')
            .select(
              'id, order_no, customer_id, merchant_id, customer_name, customer_phone, pickup_address, pickup_lat, pickup_lng, shop_name, shop_address, distance_km, leg1_delivery_fee, leg2_delivery_fee, customer_platform_fee, merchant_platform_fee, merchant_payout, total_amount, payment_method, payment_status, status, leg1_rider_id, leg2_rider_id, created_at, updated_at, completed_at'
            )
            .eq('status', 'completed')
            .eq('payment_status', 'paid')
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1);

          if (dbErr) {
            throw dbErr;
          }
          fetchedFromCloud = true;
          if (!Array.isArray(pageRows) || pageRows.length === 0) {
            break;
          }
          allLaundry.push(...pageRows);
          if (pageRows.length < pageSize) {
            break;
          }
          offset += pageSize;
        }

        if (fetchedFromCloud) {
          const mapped = allLaundry.map((lo: any) => {
            const leg1 = Number(lo.leg1_delivery_fee) || 0;
            const leg2 = Number(lo.leg2_delivery_fee) || 0;
            const deliveryFee = Number((leg1 + leg2).toFixed(2));
            const cFee =
              lo.customer_platform_fee !== null && lo.customer_platform_fee !== undefined
                ? Number(lo.customer_platform_fee)
                : 2;
            const mFee =
              lo.merchant_platform_fee !== null && lo.merchant_platform_fee !== undefined
                ? Number(lo.merchant_platform_fee)
                : 2;
            const totalAmt = Number(lo.total_amount) || 0;
            const sub = Math.max(0, Number((totalAmt - deliveryFee - cFee).toFixed(2)));
            const mPay =
              lo.merchant_payout !== null && lo.merchant_payout !== undefined
                ? Number(lo.merchant_payout)
                : Math.max(0, Number((sub - mFee).toFixed(2)));
            return {
              id: Number(lo.id),
              order_no: lo.order_no || `LD-${lo.id}`,
              customer_id: lo.customer_id,
              merchant_id: lo.merchant_id,
              rider_id: lo.leg2_rider_id || lo.leg1_rider_id || null,
              order_type: 'laundry',
              delivery_mode: 'delivery',
              shop_name: lo.shop_name || 'บริการซัก-อบผ้า DUMRI',
              shop_address: lo.shop_address || lo.pickup_address || '',
              customer_name: lo.customer_name || 'ลูกค้า Dumri',
              customer_phone: lo.customer_phone || '-',
              status: 'delivered',
              delivery_address: lo.pickup_address || '',
              pickup_lat: lo.pickup_lat,
              pickup_lng: lo.pickup_lng,
              distance_km: Number(lo.distance_km) || 0,
              subtotal: sub,
              delivery_fee: deliveryFee,
              platform_fee: cFee,
              merchant_platform_fee: mFee,
              total_amount: totalAmt,
              gp_percent: 0,
              gp_amount: 0,
              merchant_payout: mPay,
              rider_payout: deliveryFee,
              payment_method: lo.payment_method || 'promptpay',
              payment_status: 'paid',
              items: [],
              placed_at: lo.created_at || new Date().toISOString(),
              completed_at: lo.completed_at || lo.updated_at || lo.created_at || new Date().toISOString(),
            } as unknown as DemoOrder;
          });
          this._completedLaundryOrdersCache = { orders: mapped, fetchedAt: Date.now() };
          return { orders: mapped, fetchedFromCloud: true };
        }
      } catch (err: any) {
        console.warn('Supabase completed laundry orders fetch error:', err?.message);
      }
      return { orders: [], fetchedFromCloud: false };
    })().finally(() => {
      this._inFlightCompletedLaundryOrders = null;
    });
    this._inFlightCompletedLaundryOrders = flight;
    return flight;
  },

  async _fetchCreditedClaimPayoutsRaw(): Promise<any[] | null> {
    const now = Date.now();
    if (this._claimsCache && now - this._claimsCache.fetchedAt < 10_000) {
      return this._claimsCache.rows;
    }
    if (this._inFlightClaims) {
      return this._inFlightClaims;
    }
    const flight = (async () => {
      try {
        const { data: claimRows, error: claimRowsErr } = await supabase
          .from('platform_claim_payouts')
          .select('*')
          .eq('status', 'credited');
        if (!claimRowsErr && Array.isArray(claimRows)) {
          this._claimsCache = { rows: claimRows, fetchedAt: Date.now() };
          return claimRows;
        }
      } catch {}
      return null;
    })().finally(() => {
      this._inFlightClaims = null;
    });
    this._inFlightClaims = flight;
    return flight;
  },

  async getVatPolicy(): Promise<{ vat_mode: DividendVatMode; vat_rate_percent: number }> {
    const now = Date.now();
    if (this._vatPolicyCache && now - this._vatPolicyCache.fetchedAt < 10_000) {
      return {
        vat_mode: this._vatPolicyCache.vat_mode,
        vat_rate_percent: this._vatPolicyCache.vat_rate_percent,
      };
    }
    if (this._inFlightVatPolicy) {
      return this._inFlightVatPolicy;
    }
    const flight = (async () => {
      try {
        const { data } = await supabase
          .from('dividend_policy_settings')
          .select('vat_mode, vat_rate_percent')
          .eq('id', 1)
          .maybeSingle();
        if (data) {
          const mode: DividendVatMode = data.vat_mode === 'exclusive' ? 'exclusive' : 'inclusive';
          const rate =
            data.vat_rate_percent !== null && data.vat_rate_percent !== undefined
              ? Math.max(0, Number(data.vat_rate_percent) || 0)
              : DEFAULT_DIVIDEND_POLICY.vat_rate_percent;
          this._vatPolicyCache = { vat_mode: mode, vat_rate_percent: rate, fetchedAt: Date.now() };
          return { vat_mode: mode, vat_rate_percent: rate };
        }
      } catch {}
      return {
        vat_mode: DEFAULT_DIVIDEND_POLICY.vat_mode,
        vat_rate_percent: DEFAULT_DIVIDEND_POLICY.vat_rate_percent,
      };
    })().finally(() => {
      this._inFlightVatPolicy = null;
    });
    this._inFlightVatPolicy = flight;
    return flight;
  },

  computeVatSplit(
    grossRevenue: number,
    vatMode: DividendVatMode,
    vatRatePercent: number
  ): { tax_amount: number; net_revenue: number } {
    const gross = Math.max(0, roundBaht(grossRevenue));
    const rate = Math.max(0, Number(vatRatePercent) || 0);
    if (vatMode === 'inclusive') {
      const net = roundBaht(gross / (1 + rate / 100));
      const tax = roundBaht(gross - net);
      return { tax_amount: tax, net_revenue: net };
    }
    const tax = roundBaht(gross * (rate / 100));
    const net = roundBaht(gross - tax);
    return { tax_amount: tax, net_revenue: net };
  },

  getBangkokYear(isoOrTs?: string | number | null): number {
    const ms = isoOrTs ? new Date(isoOrTs).getTime() : Date.now();
    const validMs = Number.isFinite(ms) ? ms : Date.now();
    return new Date(validMs + 7 * 3600 * 1000).getUTCFullYear();
  },

  /**
   * Get list of fiscal years available for audit (starts from 2569 upwards)
   */
  getAvailableYears(): number[] {
    return this.AVAILABLE_YEARS;
  },

  /**
   * Get financial summary for a specific year (100% real data only — Rule #52)
   */
  async getAnnualSummary(
    year: number,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<AnnualFinanceSummary> {
    return this.computeSummaryForYear(year, zoneFilter);
  },

  /**
   * Authoritative fetch of live completed orders from Supabase (Rule #52).
   * Eliminates ghost mock orders and ensures real financials.
   */
  async getLiveCompletedOrders(
    year?: number,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<DemoOrder[]> {
    let completedOrders: DemoOrder[] = [];

    // 1. Cached + in-flight deduplicated authoritative cloud scan (shared across all years)
    const [
      { orders: allCloudOrders, fetchedFromCloud },
      { orders: allCloudLaundryOrders, fetchedFromCloud: laundryFetched },
    ] = await Promise.all([
      this._fetchAllCompletedOrdersRaw(),
      this._fetchAllCompletedLaundryOrdersRaw(),
    ]);
    if (fetchedFromCloud || laundryFetched) {
      const merged = [
        ...(fetchedFromCloud ? allCloudOrders : []),
        ...(laundryFetched ? allCloudLaundryOrders : []),
      ];
      completedOrders = year
        ? merged.filter(
            (o) => this.getBangkokYear(o.completed_at || o.placed_at) === year
          )
        : merged;
    }

    // 2. Offline fallback only if Supabase was completely unreachable
    if (!fetchedFromCloud && completedOrders.length === 0) {
      try {
        const demoOrders = await DemoStore.getOrders();
        completedOrders = demoOrders.filter(
          (o) =>
            o.status === 'delivered' &&
            o.payment_status !== 'refunded' &&
            (o.payment_status === 'paid' || o.payment_method === 'cash') &&
            (!year || this.getBangkokYear(o.completed_at || o.placed_at) === year)
        );
      } catch {}
    }

    // 3. Zone filter matching
    if (zoneFilter && zoneFilter.mode !== 'all') {
      completedOrders = completedOrders.filter((o) => doesOrderMatchZoneFilter(zoneFilter, o));
    }

    return completedOrders;
  },

  /**
   * Dynamically calculate summary for a specific fiscal year from live completed orders
   */
  async computeCurrentYearSummary(
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<AnnualFinanceSummary> {
    return this.computeSummaryForYear(this.CURRENT_YEAR, zoneFilter);
  },

  async computeSummaryForYear(
    year: number,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<AnnualFinanceSummary> {
    const isAll = !zoneFilter || zoneFilter.mode === 'all';
    const completedOrders = await this.getLiveCompletedOrders(year, zoneFilter);

    // Calculate aggregated metrics (separating Customer System Fee vs Merchant System Fee accurately!)
    const total_orders = completedOrders.length;
    let total_gmv = 0;
    let total_gp_amount = 0;
    let customer_platform_fee = 0;
    let merchant_platform_fee = 0;
    let total_platform_fee = 0;
    let merchant_payout_total = 0;
    let rider_payout_total = 0;

    const monthlyOrdersCount = new Array<number>(12).fill(0);
    const monthlyGrossRev = new Array<number>(12).fill(0);

    completedOrders.forEach((o) => {
      const isPickup = o.delivery_mode === 'pickup';
      const isRide = o.order_type === 'ride';
      const exclusiveVat =
        (o as any).vat_enabled && (o as any).vat_mode === 'exclusive'
          ? Math.max(0, Number((o as any).vat_amount) || 0)
          : 0;
      const gmv = isRide ? 0 : (Number(o.subtotal) || 0) + exclusiveVat;
      const gpPct = o.gp_percent !== null && o.gp_percent !== undefined ? Number(o.gp_percent) : (isRide ? 0 : 3);
      const gp = o.gp_amount !== null && o.gp_amount !== undefined
        ? Number(o.gp_amount)
        : Number(((gmv * gpPct) / 100).toFixed(2));
      const customerFee = o.platform_fee !== null && o.platform_fee !== undefined ? Number(o.platform_fee) : 0;
      const merchantFee = isRide
        ? 0
        : o.merchant_platform_fee !== null && o.merchant_platform_fee !== undefined
          ? Number(o.merchant_platform_fee)
          : 0;
      const fee = customerFee + merchantFee;
      const mPayout = isRide
        ? 0
        : (o.merchant_payout !== null && o.merchant_payout !== undefined && Number.isFinite(Number(o.merchant_payout))
            ? Number(o.merchant_payout)
            : Math.max(0, Number((gmv - gp - merchantFee).toFixed(2))));
      const rPayout = isPickup
        ? 0
        : (o.rider_payout !== null && o.rider_payout !== undefined && Number.isFinite(Number(o.rider_payout))
            ? Number(o.rider_payout)
            : (Number(o.delivery_fee) || 0));

      total_gmv += gmv;
      total_gp_amount += gp;
      customer_platform_fee += customerFee;
      merchant_platform_fee += merchantFee;
      total_platform_fee += fee;
      merchant_payout_total += mPayout;
      rider_payout_total += rPayout;

      const tsMs = new Date(o.completed_at || o.placed_at || Date.now()).getTime();
      if (Number.isFinite(tsMs)) {
        const mIdx = new Date(tsMs + 7 * 3600 * 1000).getUTCMonth();
        if (mIdx >= 0 && mIdx < 12) {
          monthlyOrdersCount[mIdx] += 1;
          monthlyGrossRev[mIdx] += gp + fee;
        }
      }
    });

    // Gross revenue = GP + Customer System Fee + Merchant System Fee
    const gross_revenue = Number((total_gp_amount + total_platform_fee).toFixed(2));
    const vatPolicy = await this.getVatPolicy();
    const tax_rate_percent = vatPolicy.vat_rate_percent;
    const { tax_amount, net_revenue } = this.computeVatSplit(
      gross_revenue,
      vatPolicy.vat_mode,
      tax_rate_percent
    );

    // Realized corporate operating expenses (`system_operating_expenses` where status = 'paid').
    // Platform-wide corporate expenses are deducted only when viewing all zones (`isAll`).
    let operating_expenses_total = 0;
    const monthlyOpEx = new Array<number>(12).fill(0);
    if (isAll) {
      try {
        const { data: opExRows } = await supabase
          .from('system_operating_expenses')
          .select('amount, status, expense_date')
          .eq('status', 'paid')
          .gte('expense_date', `${year}-01-01`)
          .lte('expense_date', `${year}-12-31`);
        if (Array.isArray(opExRows)) {
          opExRows.forEach((row: any) => {
            const amt = Math.max(0, Number(row.amount) || 0);
            operating_expenses_total += amt;
            const mNum = Number(String(row.expense_date || '').slice(5, 7));
            if (mNum >= 1 && mNum <= 12) {
              monthlyOpEx[mNum - 1] += amt;
            }
          });
        }
      } catch {}
    }
    operating_expenses_total = roundBaht(operating_expenses_total);

    let claims_loss_total = 0;
    const monthlyClaims = new Array<number>(12).fill(0);
    try {
      const claimRows = await this._fetchCreditedClaimPayoutsRaw();

      if (Array.isArray(claimRows)) {
        let yearClaims = claimRows.filter(
          (c: any) => this.getBangkokYear(c.claim_date || c.created_at) === year
        );
        if (!isAll && yearClaims.length > 0) {
          const matchedOrderIds = new Set<number>(
            completedOrders
              .filter((o) => String(o.order_type || '') !== 'laundry')
              .map((o) => Number(o.id))
          );
          const extraOrderIds = Array.from(
            new Set(
              yearClaims
                .map((c: any) => Number(c.order_id))
                .filter((id) => Number.isFinite(id) && id > 0 && !matchedOrderIds.has(id))
            )
          );
          if (extraOrderIds.length > 0) {
            const { data: claimOrderRows } = await supabase
              .from('orders')
              .select('id, pickup_address, drop_address, pickup_lat, pickup_lng')
              .in('id', extraOrderIds);
            if (Array.isArray(claimOrderRows)) {
              claimOrderRows.forEach((co: any) => {
                if (
                  doesOrderMatchZoneFilter(zoneFilter!, {
                    ...co,
                    shop_address: co.pickup_address || '',
                    delivery_address: co.drop_address || '',
                  } as any)
                ) {
                  matchedOrderIds.add(Number(co.id));
                }
              });
            }
          }
          yearClaims = yearClaims.filter((c: any) => matchedOrderIds.has(Number(c.order_id)));
        }
        yearClaims.forEach((c: any) => {
          const amt = Math.abs(Math.min(0, Number(c.platform_net_impact) || 0));
          claims_loss_total += amt;
          const tsMs = new Date(c.claim_date || c.created_at || Date.now()).getTime();
          if (Number.isFinite(tsMs)) {
            const mIdx = new Date(tsMs + 7 * 3600 * 1000).getUTCMonth();
            if (mIdx >= 0 && mIdx < 12) {
              monthlyClaims[mIdx] += amt;
            }
          }
        });
      } else if (isAll) {
        const { data: claimRep } = await supabase.rpc('fn_admin_claims_report', {
          p_period: 'yearly',
          p_year: year,
          p_month: 1,
        });
        if (claimRep && typeof claimRep === 'object') {
          claims_loss_total = Number((claimRep as any).summary?.platform_absorbed_loss || 0);
        }
      }
    } catch {}
    claims_loss_total = roundBaht(claims_loss_total);

    const net_after_claims = roundBaht(net_revenue - claims_loss_total);
    const net_profit_before_reserve = roundBaht(
      net_revenue - operating_expenses_total - claims_loss_total
    );

    const monthly_rows: MonthlyFinanceRow[] = Array.from({ length: 12 }, (_, idx) => {
      const mGross = roundBaht(monthlyGrossRev[idx]);
      const mSplit = this.computeVatSplit(mGross, vatPolicy.vat_mode, tax_rate_percent);
      const mOpEx = roundBaht(monthlyOpEx[idx]);
      const mClaims = roundBaht(monthlyClaims[idx]);
      return {
        month: idx + 1,
        orders_count: monthlyOrdersCount[idx],
        gross_revenue: mGross,
        tax_amount: mSplit.tax_amount,
        revenue_ex_vat: mSplit.net_revenue,
        operating_expenses_total: mOpEx,
        claims_loss_total: mClaims,
        net_profit_before_reserve: roundBaht(mSplit.net_revenue - mOpEx - mClaims),
      };
    });

    const isCurrentYear = year === this.CURRENT_YEAR;
    const thYear = year + 543;
    return {
      year,
      year_th: isCurrentYear ? `${thYear} (ปีปัจจุบัน)` : `${thYear}`,
      period_label: `1 ม.ค. – 31 ธ.ค. ${year} (พ.ศ. ${thYear})`,
      is_current_year: isCurrentYear,
      status: isCurrentYear ? 'active' : 'closed',
      status_label: isCurrentYear ? 'กำลังสะสม (Active Period)' : `ปิดรอบบัญชีปี ${thYear}`,
      total_orders,
      total_gmv: Number(total_gmv.toFixed(2)),
      total_gp_amount: Number(total_gp_amount.toFixed(2)),
      customer_platform_fee: Number(customer_platform_fee.toFixed(2)),
      merchant_platform_fee: Number(merchant_platform_fee.toFixed(2)),
      total_platform_fee: Number(total_platform_fee.toFixed(2)),
      gross_revenue,
      vat_mode: vatPolicy.vat_mode,
      tax_rate_percent,
      tax_amount,
      net_revenue,
      operating_expenses_total,
      claims_loss_total,
      net_after_claims,
      net_profit_before_reserve,
      monthly_rows,
      merchant_payout_total: Number(merchant_payout_total.toFixed(2)),
      rider_payout_total: Number(rider_payout_total.toFixed(2)),
    };
  },

  /**
   * Get all 5 years summary for comparative table
   */
  async getAllYearsSummary(
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<AnnualFinanceSummary[]> {
    // Prime shared caches once so all years reuse the single dataset fetch
    await Promise.all([
      this._fetchAllCompletedOrdersRaw(),
      this._fetchAllCompletedLaundryOrdersRaw(),
      this._fetchCreditedClaimPayoutsRaw(),
      this.getVatPolicy(),
    ]);
    const list: AnnualFinanceSummary[] = [];
    for (const yr of this.AVAILABLE_YEARS) {
      const s = await this.getAnnualSummary(yr, zoneFilter);
      list.push(s);
    }
    return list;
  },

  /**
   * Get ledger transaction entries for a specific year
   */
  async getYearLedgerEntries(
    year: number,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<FinanceLedgerEntry[]> {
    const completedOrders = await this.getLiveCompletedOrders(year, zoneFilter);
    if (completedOrders.length === 0) return [];

    const vatPolicy = await this.getVatPolicy();
    const entries: FinanceLedgerEntry[] = [];
    completedOrders.forEach((o, index) => {
      const isLaundry = String(o.order_type || '') === 'laundry';
      const keyPrefix = isLaundry ? 'laundry_' : '';
      const isRide = o.order_type === 'ride';
      const exclusiveVat =
        (o as any).vat_enabled && (o as any).vat_mode === 'exclusive'
          ? Math.max(0, Number((o as any).vat_amount) || 0)
          : 0;
      const gmv = isRide ? 0 : (Number(o.subtotal) || 0) + exclusiveVat;
      const gpPct = o.gp_percent !== null && o.gp_percent !== undefined ? Number(o.gp_percent) : (isRide ? 0 : 3);
      const gp = o.gp_amount !== null && o.gp_amount !== undefined
        ? Number(o.gp_amount)
        : Number(((gmv * gpPct) / 100).toFixed(2));
      const customerFee = o.platform_fee !== null && o.platform_fee !== undefined ? Number(o.platform_fee) : 0;
      const merchantFee = isRide
        ? 0
        : o.merchant_platform_fee !== null && o.merchant_platform_fee !== undefined
          ? Number(o.merchant_platform_fee)
          : 0;
      const fee = customerFee + merchantFee;
      const gross = Number((gp + fee).toFixed(2));
      const { tax_amount: tax, net_revenue: net } = this.computeVatSplit(
        gross,
        vatPolicy.vat_mode,
        vatPolicy.vat_rate_percent
      );
      const time = o.completed_at || o.placed_at || new Date().toISOString();

      // 1. App Revenue Entry
      entries.push({
        id: `${keyPrefix}rev_${o.id || index}_1`,
        order_id: o.id,
        order_no: o.order_no,
        account_code: 'REV-GP',
        entry_type: 'credit',
        amount: gross,
        tax_deduction: tax,
        net_amount: net,
        description: `รายได้ค่า GP (${gp.toFixed(2)}฿) + ค่าบริการระบบ (${fee.toFixed(2)}฿) ออเดอร์ #${o.order_no || o.id}`,
        created_at: time,
      });

      // 2. Tax Reserve Entry (7% Tax)
      entries.push({
        id: `${keyPrefix}tax_${o.id || index}_2`,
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
        id: `${keyPrefix}net_${o.id || index}_3`,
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
  },

  /**
   * Helper: Split a total into 12 monthly amounts with zero rounding drift
   */
  splitExact12(total: number): number[] {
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
  },

  /**
   * Get Payout Summary for a specific year
   */
  async getYearPayoutSummary(
    year: number,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<YearPayoutSummary> {
    const transactions = await this.getPayoutTransactions(year, 'all', 'all', zoneFilter);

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
  },

  /**
   * Get all 5 years payout summary for comparative table
   */
  async getAllYearsPayoutSummary(
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<YearPayoutSummary[]> {
    await Promise.all([
      this._fetchAllCompletedOrdersRaw(),
      this._fetchAllCompletedLaundryOrdersRaw(),
    ]);
    const list: YearPayoutSummary[] = [];
    for (const yr of this.AVAILABLE_YEARS) {
      const s = await this.getYearPayoutSummary(yr, zoneFilter);
      list.push(s);
    }
    return list;
  },

  /**
   * Get detailed Payout Transactions with filters for Year, Month, Recipient Type, and Zone
   */
  async getPayoutTransactions(
    year: number,
    month: number | 'all' = 'all',
    recipientType: 'all' | 'merchant' | 'rider' = 'all',
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<PayoutTransactionItem[]> {
    let allTransactions: PayoutTransactionItem[] =
      await this.generateCurrentYearPayouts(zoneFilter, year);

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
  },

  /**
   * Generate live payout transactions for current fiscal year based on completed orders & live DB profiles
   */
  async generateCurrentYearPayouts(
    zoneFilter?: SuperAdminZoneFilter | null,
    targetYear?: number
  ): Promise<PayoutTransactionItem[]> {
    const completedOrders = await this.getLiveCompletedOrders(
      targetYear || this.CURRENT_YEAR,
      zoneFilter
    );
    const list: PayoutTransactionItem[] = [];
    if (completedOrders.length === 0) return list;

    const merchantIds = Array.from(
      new Set(
        completedOrders
          .map((o) => Number(o.merchant_id))
          .filter((id) => Number.isFinite(id) && id > 0)
      )
    );
    const riderIds = Array.from(
      new Set(
        completedOrders
          .map((o) => Number(o.rider_id))
          .filter((id) => Number.isFinite(id) && id > 0)
      )
    );

    const liveMerchantMap = new Map<number, { shop_name: string; bank: string; acc: string }>();
    const liveRiderMap = new Map<number, { name: string; bank: string; acc: string; vehicle: string }>();

    try {
      if (merchantIds.length > 0) {
        const { data: mRows } = await supabase
          .from('merchant_profiles')
          .select('user_id, shop_name, bank_name, bank_account')
          .in('user_id', merchantIds);
        if (Array.isArray(mRows)) {
          mRows.forEach((m: any) => {
            const uid = Number(m.user_id);
            if (uid > 0) {
              liveMerchantMap.set(uid, {
                shop_name: String(m.shop_name || ''),
                bank: String(m.bank_name || ''),
                acc: String(m.bank_account || ''),
              });
            }
          });
        }
      }

      if (riderIds.length > 0) {
        const [{ data: rRows }, { data: uRows }] = await Promise.all([
          supabase
            .from('rider_profiles')
            .select('user_id, bank_name, bank_account, vehicle_plate')
            .in('user_id', riderIds),
          supabase.from('users').select('id, full_name').in('id', riderIds),
        ]);
        const userNameMap = new Map<number, string>();
        if (Array.isArray(uRows)) {
          uRows.forEach((u: any) => {
            const uid = Number(u.id);
            if (uid > 0 && u.full_name) userNameMap.set(uid, String(u.full_name));
          });
        }
        if (Array.isArray(rRows)) {
          rRows.forEach((r: any) => {
            const uid = Number(r.user_id);
            if (uid > 0) {
              liveRiderMap.set(uid, {
                name: userNameMap.get(uid) || '',
                bank: String(r.bank_name || ''),
                acc: String(r.bank_account || ''),
                vehicle: String(r.vehicle_plate || ''),
              });
            }
          });
        }
        userNameMap.forEach((name, uid) => {
          if (!liveRiderMap.has(uid)) {
            liveRiderMap.set(uid, { name, bank: '', acc: '', vehicle: '' });
          }
        });
      }
    } catch (e) {
      console.warn('PlatformFinance live payout profile fetch warning:', e);
    }

    const remainingTransferredPool = new Map<string, number>();
    try {
      const allWithdrawals = await WithdrawalService.getAllRequests();
      allWithdrawals
        .filter((w) => w.status === 'completed')
        .forEach((w) => {
          const key = `${w.requester_type}:${w.requester_id}`;
          remainingTransferredPool.set(
            key,
            Number(((remainingTransferredPool.get(key) || 0) + (Number(w.amount) || 0)).toFixed(2))
          );
        });
    } catch {}

    const consumeTransferredStatus = (
      type: 'merchant' | 'rider',
      recipientId: number,
      amount: number
    ): 'paid' | 'accrued_wallet' => {
      if (recipientId <= 0 || amount <= 0) return 'accrued_wallet';
      const key = `${type}:${recipientId}`;
      const avail = remainingTransferredPool.get(key) || 0;
      if (avail + 0.01 >= amount) {
        remainingTransferredPool.set(key, Math.max(0, Number((avail - amount).toFixed(2))));
        return 'paid';
      }
      return 'accrued_wallet';
    };

    completedOrders.forEach((o) => {
      const isPickup = o.delivery_mode === 'pickup';
      const isLaundry = String((o as any).order_type || '') === 'laundry';
      const isRide = (o as any).order_type === 'ride';
      const isCashOrder = o.payment_method === 'cash';
      const exclusiveVat =
        (o as any).vat_enabled && (o as any).vat_mode === 'exclusive'
          ? Math.max(0, Number((o as any).vat_amount) || 0)
          : 0;
      const gmv = isRide ? 0 : (Number(o.subtotal) || 0) + exclusiveVat;
      const gpPct =
        o.gp_percent !== null && o.gp_percent !== undefined
          ? Number(o.gp_percent)
          : isRide
            ? 0
            : 3;
      const gp =
        o.gp_amount !== null && o.gp_amount !== undefined
          ? Number(o.gp_amount)
          : Number(((gmv * gpPct) / 100).toFixed(2));
      const mFee = isRide
        ? 0
        : o.merchant_platform_fee !== null && o.merchant_platform_fee !== undefined
          ? Number(o.merchant_platform_fee)
          : 0;
      const mPayout = isRide
        ? 0
        : o.merchant_payout !== null &&
            o.merchant_payout !== undefined &&
            Number.isFinite(Number(o.merchant_payout))
          ? Number(o.merchant_payout)
          : Number(Math.max(0, gmv - gp - mFee).toFixed(2));
      const rPayout = isPickup
        ? 0
        : o.rider_payout !== null &&
            o.rider_payout !== undefined &&
            Number.isFinite(Number(o.rider_payout))
          ? Number(o.rider_payout)
          : Number(o.delivery_fee) || 0;
      const time = o.completed_at || o.placed_at || new Date().toISOString();

      const mId = Number(o.merchant_id) || 0;
      const rId = Number(o.rider_id) || 0;
      const mBank = mId > 0 ? liveMerchantMap.get(mId) : undefined;
      const rProfile = rId > 0 ? liveRiderMap.get(rId) : undefined;

      // 1. Exact Merchant Payout Item (only for orders with a merchant)
      if (!isRide && (mId > 0 || gmv > 0)) {
        const merchantStatus = consumeTransferredStatus('merchant', mId, mPayout);
        list.push({
          id: isLaundry ? `live_laundry_m_${o.id}` : `live_order_m_${o.id}`,
          recipient_type: 'merchant',
          recipient_id: mId,
          recipient_name: mBank?.shop_name || o.shop_name || 'ร้านค้าพาร์ทเนอร์',
          recipient_subname: mId > 0 ? `ร้านค้าพาร์ทเนอร์ ID #${mId}` : 'ร้านค้าพาร์ทเนอร์',
          bank_name: mBank?.bank || '',
          bank_account: mBank?.acc || '',
          amount: Number(mPayout.toFixed(2)),
          gross_amount: Number(gmv.toFixed(2)),
          deduction_gp: Number(gp.toFixed(2)),
          deduction_fee: Number(mFee.toFixed(2)),
          transfer_reference: `ORD-${this.CURRENT_YEAR}-${isLaundry ? 'LD' : ''}M${o.id}-${o.order_no || String(o.id)}`,
          transfer_at: time,
          status: merchantStatus,
          type_label: isLaundry
            ? `ค่าบริการซัก-อบสุทธิ (GP 0% & ค่าระบบร้านค้า ${mFee}฿)`
            : `ค่าอาหารสุทธิ (หัก GP ${gpPct}% & ค่าระบบร้านค้า ${mFee}฿)`,
          order_no: o.order_no,
          note:
            merchantStatus === 'paid'
              ? `โอนเงินเข้าบัญชีตามคำขอถอนแล้ว ออเดอร์ #${o.order_no || o.id} ยอดขาย ${gmv.toLocaleString()} ฿ (หัก GP ${gp} ฿ และค่าระบบร้านค้า ${mFee} ฿)`
              : `ยอดสุทธิสะสมเข้ากระเป๋าร้านค้า (รอแจ้งถอนตามรอบ T+1) ออเดอร์ #${o.order_no || o.id} ยอดขาย ${gmv.toLocaleString()} ฿`,
        });
      }

      // 2. Exact Rider Payout Item (skip self-pickup orders where no rider delivered)
      if (!isPickup && rPayout > 0) {
        const riderDisplayName = rProfile?.name || (rId > 0 ? `ไรเดอร์ #${rId}` : '');
        const riderSub = rId > 0
          ? rProfile?.vehicle
            ? `ไรเดอร์ ID #${rId} (${rProfile.vehicle})`
            : `ไรเดอร์ ID #${rId}`
          : '';
        const riderStatus = isCashOrder
          ? 'settled_cash'
          : consumeTransferredStatus('rider', rId, rPayout);
        list.push({
          id: isLaundry ? `live_laundry_r_${o.id}` : `live_order_r_${o.id}`,
          recipient_type: 'rider',
          recipient_id: rId,
          recipient_name: riderDisplayName,
          recipient_subname: riderSub,
          bank_name: rProfile?.bank || '',
          bank_account: rProfile?.acc || '',
          amount: Number(rPayout.toFixed(2)),
          gross_amount: Number(rPayout.toFixed(2)),
          deduction_gp: 0,
          bonus: 0,
          transfer_reference: `ORD-${this.CURRENT_YEAR}-${isLaundry ? 'LD' : ''}R${o.id}-${o.order_no || String(o.id)}`,
          transfer_at: time,
          status: riderStatus,
          type_label: isLaundry
            ? 'ค่าจัดส่งรับ-ส่งผ้า (100% เต็ม ไม่หัก GP)'
            : isRide
              ? 'ค่าโดยสารรับ-ส่ง (100% เต็ม ไม่หัก GP)'
              : 'ค่าจัดส่งอาหาร (100% เต็ม ไม่หัก GP)',
          order_no: o.order_no,
          note: isCashOrder
            ? `ไรเดอร์รับค่าส่งเงินสดหน้างานครบ 100% แล้ว ออเดอร์ #${o.order_no || o.id} (${o.distance_km} กม.)`
            : riderStatus === 'paid'
              ? `โอนเงินเข้าบัญชีตามคำขอถอนแล้ว ออเดอร์ #${o.order_no || o.id} (${o.distance_km} กม.)`
              : `ยอดค่าส่งสะสมเข้ากระเป๋ารายได้ไรเดอร์ (รอแจ้งถอนหรือโยกเข้ากระเป๋าเติมเงิน) ออเดอร์ #${o.order_no || o.id}`,
        });
      }
    });

    return list;
  },

  /**
   * Get Completed On-Demand Withdrawal Receipts (with slip & transfer proof)
   */
  async getCompletedWithdrawalReceipts(
    year: number,
    month: number | 'all' = 'all',
    recipientType: 'all' | 'merchant' | 'rider' = 'all',
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<PayoutTransactionItem[]> {
    const allReqs: WithdrawalRequest[] = await WithdrawalService.getAllRequests();
    let completed = allReqs.filter((w) => {
      if (w.status !== 'completed') return false;
      const d = new Date(w.completed_at || w.created_at);
      if (d.getFullYear() !== year) return false;
      if (month !== 'all' && d.getMonth() + 1 !== month) return false;
      if (recipientType !== 'all' && w.requester_type !== recipientType) return false;
      return true;
    });

    if (zoneFilter && zoneFilter.mode !== 'all') {
      completed = completed.filter((w) => {
        return doesLocationMatchZoneFilter(zoneFilter, {
          zone_id: w.requester_zone_id,
          address: `${w.requester_zone_name || ''} ${w.shop_name || ''} ${w.vehicle_plate || ''}`,
        });
      });
    }

    return completed
      .map(
        (w): PayoutTransactionItem => ({
          id: `wd_receipt_${w.id}`,
          recipient_type: w.requester_type,
          recipient_id: w.requester_id,
          recipient_name: w.requester_name,
          recipient_subname: w.requester_zone_name
            ? `คำขอถอน #${w.id} • โซน ${w.requester_zone_name}`
            : `คำขอถอนเงิน On-Demand #${w.id}`,
          bank_name: w.bank_name,
          bank_account: w.account_number,
          amount: Number(w.amount || 0),
          gross_amount: Number(w.amount || 0),
          deduction_gp: 0,
          bonus: 0,
          transfer_reference: w.transfer_ref || `TRF-${w.id}`,
          transfer_at: w.completed_at || w.created_at,
          status: 'paid',
          type_label: w.sender_bank_name
            ? `โอนผ่านบัญชีส่วนตัวเจ้าของระบบ (${w.sender_bank_name})`
            : 'โอนตามคำขอถอนเงิน (บัญชีส่วนตัว Super Admin)',
          note: w.admin_note,
          transfer_slip_url: w.transfer_slip_url,
          sender_bank_name: w.sender_bank_name,
          sender_account_number: w.sender_account_number,
          approved_by_name: w.approved_by_name,
          requester_zone_name: w.requester_zone_name || undefined,
        })
      )
      .sort((a, b) => new Date(b.transfer_at).getTime() - new Date(a.transfer_at).getTime());
  },

  /**
   * Rule #52: Never fabricate historical payouts for years before platform launch.
   */
  generateHistoricalYearPayouts(_year: number): PayoutTransactionItem[] {
    return [];
  },

  /**
   * Group payout transactions by Day (YYYY-MM-DD) with daily summaries
   */
  groupPayoutsByDay(transactions: PayoutTransactionItem[]): DayPayoutGroup[] {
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
      'วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์',
    ];

    const result: DayPayoutGroup[] = [];

    Array.from(groupsMap.keys())
      .sort((a, b) => b.localeCompare(a))
      .forEach((dateKey) => {
        const items = groupsMap.get(dateKey)!;
        const [yearStr, monthStr, dayStr] = dateKey.split('-');
        const dObj = new Date(Number(yearStr), Number(monthStr) - 1, Number(dayStr));

        const dayNum = parseInt(dayStr, 10);
        const monthIndex = parseInt(monthStr, 10) - 1;
        const yearTh = parseInt(yearStr, 10) + 543;
        const dayOfWeek = thaiDays[dObj.getDay()] || 'วัน';
        const date_display = `${dayNum} ${thaiMonths[monthIndex]} ${yearTh}`;

        const merchant_amount = Number(
          items
            .filter((i) => i.recipient_type === 'merchant')
            .reduce((sum, i) => sum + i.amount, 0)
            .toFixed(2)
        );
        const rider_amount = Number(
          items
            .filter((i) => i.recipient_type === 'rider')
            .reduce((sum, i) => sum + i.amount, 0)
            .toFixed(2)
        );
        const total_amount = Number((merchant_amount + rider_amount).toFixed(2));

        result.push({
          date_str: dateKey,
          date_display,
          day_of_week: dayOfWeek,
          total_amount,
          merchant_amount,
          rider_amount,
          items_count: items.length,
          items,
        });
      });

    return result;
  },
};
