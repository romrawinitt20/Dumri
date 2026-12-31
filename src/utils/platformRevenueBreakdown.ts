/**
 * Platform Revenue Breakdown Engine (DUMRI)
 *
 * Computes 100% real, non-hardcoded platform revenue from live orders:
 *  - Total Platform Revenue = GP Revenue (grouped by exact GP% tier) + System Fee Revenue (split by Customer vs Merchant)
 *  - Zero hardcoded "GP 7%" assumptions; preserves exact 0% GP and 0 THB fees cleanly
 *  - Excludes cancelled, merchant_rejected, and unpaid pending_payment orders
 *  - Uses Bangkok (UTC+7) calendar boundaries for today / month / year filtering
 */

export type RevenuePeriodFilter = 'today' | 'month' | 'year' | 'all';

export interface RevenueOrderInput {
  id: number | string;
  order_no?: string | null;
  merchant_id?: number | null;
  merchant_name?: string | null;
  shop_name?: string | null;
  order_type?: string | null;
  status?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  gp_excluded?: boolean | null;
  gp_exclusion_reason?: string | null;
  vat_enabled?: boolean | null;
  vat_mode?: string | null;
  vat_amount?: number | null;
  subtotal?: number | null;
  delivery_fee?: number | null;
  platform_fee?: number | null;
  merchant_platform_fee?: number | null;
  gp_percent?: number | null;
  gp_amount?: number | null;
  merchant_payout?: number | null;
  total_amount?: number | null;
  delivered_at?: string | null;
  completed_at?: string | null;
  placed_at?: string | null;
  created_at?: string | null;
}

export interface GpRateBucket {
  gpPercent: number;
  label: string;
  ordersCount: number;
  shopCount: number;
  gmv: number;
  foodSales: number;
  gpAmount: number;
  shareOfGpPercent: number;
  shareOfTotalPercent: number;
}

export interface FeeAmountBucket {
  feePerOrder: number;
  ordersCount: number;
  totalAmount: number;
}

export interface ShopRevenueDetail {
  merchantId: number;
  shopName: string;
  ordersCount: number;
  gmv: number;
  foodSales: number;
  gpRatesUsed: number[];
  gpAmount: number;
  customerSystemFee: number;
  merchantSystemFee: number;
  totalSystemFee: number;
  totalPlatformRevenue: number;
  netMerchantPayout: number;
}

export interface PlatformRevenueBreakdownReport {
  period: RevenuePeriodFilter;
  totalOrders: number;
  totalGmv: number;
  totalFoodSales: number;
  totalGp: number;
  customerSystemFee: number;
  merchantSystemFee: number;
  totalSystemFee: number;
  totalPlatformRevenue: number;
  gpSharePercent: number;
  systemFeeSharePercent: number;
  gpByRate: GpRateBucket[];
  systemFeeByPayer: {
    customer: {
      totalAmount: number;
      ordersCount: number;
      shareOfSystemFeePercent: number;
      byOrderType: {
        food: { amount: number; ordersCount: number };
        ride: { amount: number; ordersCount: number };
        other: { amount: number; ordersCount: number };
      };
      byFeeAmount: FeeAmountBucket[];
    };
    merchant: {
      totalAmount: number;
      ordersCount: number;
      shareOfSystemFeePercent: number;
      byFeeAmount: FeeAmountBucket[];
    };
  };
  byShop: ShopRevenueDetail[];
}

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

function toBangkokDateParts(dateMs: number): { year: number; month: number; day: number } {
  const shifted = new Date(dateMs + BANGKOK_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
  };
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(2));
}

function safeNonNegative(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function normalizeRate(raw: number): number {
  return Number(raw.toFixed(2));
}

export function isOrderEligibleForRevenue(o: RevenueOrderInput): boolean {
  if (!o) return false;
  if (o.gp_excluded === true || o.gp_exclusion_reason === 'DUMRI Laundry GP 0% pass-through') {
    return false;
  }
  if (o.payment_method !== 'cash' && o.payment_status && o.payment_status !== 'paid') {
    return false;
  }
  return o.status === 'delivered' && o.payment_status !== 'refunded';
}

export function mapLaundryOrderToRevenueInput(lo: any): RevenueOrderInput | null {
  if (!lo || lo.status !== 'completed' || lo.payment_status !== 'paid') return null;
  const leg1 = safeNonNegative(lo.leg1_delivery_fee, 0);
  const leg2 = safeNonNegative(lo.leg2_delivery_fee, 0);
  const deliveryFee = round2(leg1 + leg2);
  const custFee =
    lo.customer_platform_fee !== null && lo.customer_platform_fee !== undefined
      ? safeNonNegative(lo.customer_platform_fee, 2)
      : 2;
  const merchFee =
    lo.merchant_platform_fee !== null && lo.merchant_platform_fee !== undefined
      ? safeNonNegative(lo.merchant_platform_fee, 2)
      : 2;
  const totalAmount = safeNonNegative(lo.total_amount, 0);
  const subtotal = round2(Math.max(0, totalAmount - deliveryFee - custFee));
  const merchantPayout =
    lo.merchant_payout !== null && lo.merchant_payout !== undefined
      ? safeNonNegative(lo.merchant_payout, 0)
      : round2(Math.max(0, subtotal - merchFee));

  return {
    id: `laundry-${lo.id}`,
    order_no: lo.order_no || `LD-${lo.id}`,
    merchant_id: lo.merchant_id ?? null,
    shop_name: lo.shop_name || 'บริการซัก-อบผ้า DUMRI',
    order_type: 'laundry',
    status: 'delivered',
    payment_method: lo.payment_method || 'promptpay',
    payment_status: 'paid',
    gp_excluded: false,
    gp_exclusion_reason: null,
    subtotal,
    delivery_fee: deliveryFee,
    platform_fee: custFee,
    merchant_platform_fee: merchFee,
    gp_percent: 0,
    gp_amount: 0,
    merchant_payout: merchantPayout,
    total_amount: totalAmount,
    delivered_at: lo.completed_at || lo.updated_at || lo.created_at || null,
    completed_at: lo.completed_at || lo.updated_at || lo.created_at || null,
    placed_at: lo.created_at || null,
    created_at: lo.created_at || null,
  };
}

export function matchesRevenuePeriod(
  timestampIso: string | null | undefined,
  period: RevenuePeriodFilter,
  now: Date = new Date()
): boolean {
  if (period === 'all') return true;
  if (!timestampIso) return false;
  const tsMs = new Date(timestampIso).getTime();
  if (!Number.isFinite(tsMs)) return false;

  const orderParts = toBangkokDateParts(tsMs);
  const nowParts = toBangkokDateParts(now.getTime());

  if (period === 'today') {
    return (
      orderParts.year === nowParts.year &&
      orderParts.month === nowParts.month &&
      orderParts.day === nowParts.day
    );
  }
  if (period === 'month') {
    return orderParts.year === nowParts.year && orderParts.month === nowParts.month;
  }
  if (period === 'year') {
    return orderParts.year === nowParts.year;
  }
  return true;
}

export function calculatePlatformRevenueBreakdown(
  orders: RevenueOrderInput[],
  period: RevenuePeriodFilter = 'today',
  now: Date = new Date()
): PlatformRevenueBreakdownReport {
  let totalOrders = 0;
  let totalGmv = 0;
  let totalFoodSales = 0;
  let totalGp = 0;
  let customerSystemFee = 0;
  let merchantSystemFee = 0;

  let customerFeeOrdersCount = 0;
  let merchantFeeOrdersCount = 0;
  const customerByType = {
    food: { amount: 0, ordersCount: 0 },
    ride: { amount: 0, ordersCount: 0 },
    other: { amount: 0, ordersCount: 0 },
  };
  const customerFeeAmountMap = new Map<number, { ordersCount: number; totalAmount: number }>();
  const merchantFeeAmountMap = new Map<number, { ordersCount: number; totalAmount: number }>();

  const gpRateMap = new Map<
    number,
    { ordersCount: number; shopIds: Set<number>; gmv: number; foodSales: number; gpAmount: number }
  >();

  const shopMap = new Map<
    number,
    {
      merchantId: number;
      shopName: string;
      ordersCount: number;
      gmv: number;
      foodSales: number;
      gpRates: Set<number>;
      gpAmount: number;
      customerSystemFee: number;
      merchantSystemFee: number;
      netMerchantPayout: number;
    }
  >();

  for (const order of orders || []) {
    if (!isOrderEligibleForRevenue(order)) continue;
    const ts = order.delivered_at || order.completed_at || order.placed_at || order.created_at;
    if (!matchesRevenuePeriod(ts, period, now)) continue;

    totalOrders += 1;
    const orderType = String(order.order_type || 'food').toLowerCase();
    const isNonMerchant = orderType === 'ride' || orderType === 'parcel';

    const subtotal = isNonMerchant ? 0 : safeNonNegative(order.subtotal, 0);
    const deliveryFee = safeNonNegative(order.delivery_fee, 0);
    const custFee = safeNonNegative(order.platform_fee, 0);
    const merchFee = isNonMerchant ? 0 : safeNonNegative(order.merchant_platform_fee, 0);
    const gmv = safeNonNegative(order.total_amount, subtotal + deliveryFee + custFee);

    let gpPercent = 0;
    if (!isNonMerchant) {
      if (order.gp_percent !== null && order.gp_percent !== undefined && Number.isFinite(Number(order.gp_percent))) {
        gpPercent = normalizeRate(Math.max(0, Number(order.gp_percent)));
      } else if (subtotal > 0 && order.gp_amount !== null && order.gp_amount !== undefined && Number.isFinite(Number(order.gp_amount))) {
        gpPercent = normalizeRate((Math.max(0, Number(order.gp_amount)) / subtotal) * 100);
      }
    }

    const gpAmount = isNonMerchant
      ? 0
      : order.gp_amount !== null && order.gp_amount !== undefined && Number.isFinite(Number(order.gp_amount))
      ? round2(Math.max(0, Number(order.gp_amount)))
      : round2((subtotal * gpPercent) / 100);

    const netMerchantPayout = isNonMerchant
      ? 0
      : order.merchant_payout !== null && order.merchant_payout !== undefined && Number.isFinite(Number(order.merchant_payout))
      ? round2(Math.max(0, Number(order.merchant_payout)))
      : round2(Math.max(0, subtotal - gpAmount - merchFee));

    totalGmv += gmv;
    totalFoodSales += subtotal;
    totalGp += gpAmount;
    customerSystemFee += custFee;
    merchantSystemFee += merchFee;

    // Customer system fee buckets
    if (custFee > 0) {
      customerFeeOrdersCount += 1;
      if (orderType === 'ride') {
        customerByType.ride.amount += custFee;
        customerByType.ride.ordersCount += 1;
      } else if (orderType === 'food' || !order.order_type) {
        customerByType.food.amount += custFee;
        customerByType.food.ordersCount += 1;
      } else {
        customerByType.other.amount += custFee;
        customerByType.other.ordersCount += 1;
      }
      const feeKey = round2(custFee);
      const prev = customerFeeAmountMap.get(feeKey) || { ordersCount: 0, totalAmount: 0 };
      prev.ordersCount += 1;
      prev.totalAmount += custFee;
      customerFeeAmountMap.set(feeKey, prev);
    }

    // Merchant system fee buckets
    if (merchFee > 0) {
      merchantFeeOrdersCount += 1;
      const mFeeKey = round2(merchFee);
      const prevM = merchantFeeAmountMap.get(mFeeKey) || { ordersCount: 0, totalAmount: 0 };
      prevM.ordersCount += 1;
      prevM.totalAmount += merchFee;
      merchantFeeAmountMap.set(mFeeKey, prevM);
    }

    // GP rate buckets
    const gpEntry = gpRateMap.get(gpPercent) || {
      ordersCount: 0,
      shopIds: new Set<number>(),
      gmv: 0,
      foodSales: 0,
      gpAmount: 0,
    };
    gpEntry.ordersCount += 1;
    if (order.merchant_id && Number(order.merchant_id) > 0) {
      gpEntry.shopIds.add(Number(order.merchant_id));
    }
    gpEntry.gmv += gmv;
    gpEntry.foodSales += subtotal;
    gpEntry.gpAmount += gpAmount;
    gpRateMap.set(gpPercent, gpEntry);

    // Per-shop breakdown
    const mId = Number(order.merchant_id || 0);
    const shopKey = mId > 0 ? mId : orderType === 'ride' ? -1 : -2;
    const defaultName =
      orderType === 'ride'
        ? 'บริการเรียกรถรับ-ส่ง (Ride)'
        : orderType === 'parcel'
        ? 'บริการส่งพัสดุด่วน (Express)'
        : `ร้านค้า #${mId}`;
    const resolvedShopName = String(order.shop_name || order.merchant_name || defaultName).trim() || defaultName;
    const sEntry = shopMap.get(shopKey) || {
      merchantId: mId,
      shopName: resolvedShopName,
      ordersCount: 0,
      gmv: 0,
      foodSales: 0,
      gpRates: new Set<number>(),
      gpAmount: 0,
      customerSystemFee: 0,
      merchantSystemFee: 0,
      netMerchantPayout: 0,
    };
    sEntry.ordersCount += 1;
    sEntry.gmv += gmv;
    sEntry.foodSales += subtotal;
    sEntry.gpRates.add(gpPercent);
    sEntry.gpAmount += gpAmount;
    sEntry.customerSystemFee += custFee;
    sEntry.merchantSystemFee += merchFee;
    sEntry.netMerchantPayout += netMerchantPayout;
    shopMap.set(shopKey, sEntry);
  }

  const rTotalGmv = round2(totalGmv);
  const rTotalFoodSales = round2(totalFoodSales);
  const rTotalGp = round2(totalGp);
  const rCustomerFee = round2(customerSystemFee);
  const rMerchantFee = round2(merchantSystemFee);
  const rTotalSystemFee = round2(rCustomerFee + rMerchantFee);
  const rTotalPlatformRevenue = round2(rTotalGp + rTotalSystemFee);

  const gpSharePercent =
    rTotalPlatformRevenue > 0 ? round2((rTotalGp / rTotalPlatformRevenue) * 100) : 0;
  const systemFeeSharePercent =
    rTotalPlatformRevenue > 0 ? round2((rTotalSystemFee / rTotalPlatformRevenue) * 100) : 0;

  const gpByRate: GpRateBucket[] = Array.from(gpRateMap.entries())
    .map(([gpPercent, bucket]) => {
      const amt = round2(bucket.gpAmount);
      return {
        gpPercent,
        label: gpPercent === 0 ? 'GP 0% (ยกเว้น / เรียกรถ / พัสดุ)' : `GP ${gpPercent}%`,
        ordersCount: bucket.ordersCount,
        shopCount: bucket.shopIds.size,
        gmv: round2(bucket.gmv),
        foodSales: round2(bucket.foodSales),
        gpAmount: amt,
        shareOfGpPercent: rTotalGp > 0 ? round2((amt / rTotalGp) * 100) : 0,
        shareOfTotalPercent: rTotalPlatformRevenue > 0 ? round2((amt / rTotalPlatformRevenue) * 100) : 0,
      };
    })
    .sort((a, b) => b.gpAmount - a.gpAmount || a.gpPercent - b.gpPercent);

  const toFeeBuckets = (map: Map<number, { ordersCount: number; totalAmount: number }>): FeeAmountBucket[] =>
    Array.from(map.entries())
      .map(([feePerOrder, v]) => ({
        feePerOrder,
        ordersCount: v.ordersCount,
        totalAmount: round2(v.totalAmount),
      }))
      .sort((a, b) => b.totalAmount - a.totalAmount || a.feePerOrder - b.feePerOrder);

  const byShop: ShopRevenueDetail[] = Array.from(shopMap.values())
    .map((s) => {
      const gpAmt = round2(s.gpAmount);
      const custF = round2(s.customerSystemFee);
      const merchF = round2(s.merchantSystemFee);
      const totSys = round2(custF + merchF);
      return {
        merchantId: s.merchantId,
        shopName: s.shopName,
        ordersCount: s.ordersCount,
        gmv: round2(s.gmv),
        foodSales: round2(s.foodSales),
        gpRatesUsed: Array.from(s.gpRates).sort((a, b) => a - b),
        gpAmount: gpAmt,
        customerSystemFee: custF,
        merchantSystemFee: merchF,
        totalSystemFee: totSys,
        totalPlatformRevenue: round2(gpAmt + totSys),
        netMerchantPayout: round2(s.netMerchantPayout),
      };
    })
    .sort((a, b) => b.totalPlatformRevenue - a.totalPlatformRevenue || b.gmv - a.gmv);

  return {
    period,
    totalOrders,
    totalGmv: rTotalGmv,
    totalFoodSales: rTotalFoodSales,
    totalGp: rTotalGp,
    customerSystemFee: rCustomerFee,
    merchantSystemFee: rMerchantFee,
    totalSystemFee: rTotalSystemFee,
    totalPlatformRevenue: rTotalPlatformRevenue,
    gpSharePercent,
    systemFeeSharePercent,
    gpByRate,
    systemFeeByPayer: {
      customer: {
        totalAmount: rCustomerFee,
        ordersCount: customerFeeOrdersCount,
        shareOfSystemFeePercent:
          rTotalSystemFee > 0 ? round2((rCustomerFee / rTotalSystemFee) * 100) : 0,
        byOrderType: {
          food: { amount: round2(customerByType.food.amount), ordersCount: customerByType.food.ordersCount },
          ride: { amount: round2(customerByType.ride.amount), ordersCount: customerByType.ride.ordersCount },
          other: { amount: round2(customerByType.other.amount), ordersCount: customerByType.other.ordersCount },
        },
        byFeeAmount: toFeeBuckets(customerFeeAmountMap),
      },
      merchant: {
        totalAmount: rMerchantFee,
        ordersCount: merchantFeeOrdersCount,
        shareOfSystemFeePercent:
          rTotalSystemFee > 0 ? round2((rMerchantFee / rTotalSystemFee) * 100) : 0,
        byFeeAmount: toFeeBuckets(merchantFeeAmountMap),
      },
    },
    byShop,
  };
}
