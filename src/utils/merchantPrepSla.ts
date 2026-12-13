export const DEFAULT_MERCHANT_PREP_MIN = 10;
export const MIN_MERCHANT_PREP_MIN = 5;
export const MAX_MERCHANT_PREP_MIN = 30;
export const BASE_PREP_ITEM_THRESHOLD = 2;
export const EXTRA_PREP_MIN_PER_ITEM = 2;
export const MAX_ORDER_PREP_MIN = 40;
export const PREP_WARNING_THRESHOLD_SEC = 120;
export const MIN_ORDERS_FOR_PREP_PENALTY = 5;
export const MAX_PREP_SCORE_PENALTY = 20;
const MAX_VALID_ACTUAL_PREP_MIN = 360;

export interface PrepOrderItemLike {
  quantity?: number | null;
}

export interface PrepOrderRecordLike {
  service_type?: string | null;
  order_type?: string | null;
  status?: string | null;
  accepted_at?: string | null;
  ready_at?: string | null;
  picked_up_at?: string | null;
  delivered_at?: string | null;
  completed_at?: string | null;
  order_items?: PrepOrderItemLike[] | null;
  items?: PrepOrderItemLike[] | null;
}

export interface OrderPrepCountdownResult {
  state: 'waiting' | 'normal' | 'warning' | 'overdue';
  remainingSec: number;
  elapsedSec: number;
  formattedClock: string;
}

export interface SingleOrderPrepEvaluation {
  evaluated: boolean;
  targetMinutes: number;
  actualMinutes: number | null;
  isOnTime: boolean;
  itemCount: number;
}

export interface MerchantPrepSlaStats {
  evaluatedPrepOrders: number;
  onTimePrepCount: number;
  onTimePrepRate: number | null;
  avgPrepMinutes: number | null;
  prepPenalty: number;
  basePrepMinutes: number;
}

/**
 * Clamps a merchant's configurable base prep time into the safe store window [5, 30] minutes.
 * Returns `DEFAULT_MERCHANT_PREP_MIN` (10) when missing or invalid.
 */
export function clampMerchantPrepMinutes(raw?: number | string | null): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return DEFAULT_MERCHANT_PREP_MIN;
  }
  const rounded = Math.round(num);
  return Math.min(MAX_MERCHANT_PREP_MIN, Math.max(MIN_MERCHANT_PREP_MIN, rounded));
}

/**
 * Counts total dish/drink pieces in an order (always at least 1).
 */
export function countOrderTotalItems(
  order?: { order_items?: PrepOrderItemLike[] | null; items?: PrepOrderItemLike[] | null } | null
): number {
  const list = Array.isArray(order?.order_items)
    ? order.order_items
    : Array.isArray(order?.items)
    ? order.items
    : [];
  if (list.length === 0) return 1;
  const total = list.reduce((sum, item) => {
    const qty = Number(item?.quantity);
    return sum + (Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1);
  }, 0);
  return Math.max(1, total);
}

/**
 * Option 1 continuous target prep time:
 * - 1–2 items: merchant's base prep time (clamped 5..30, default 10)
 * - 3+ items: +2 minutes per item above 2
 * - Hard capped at 40 minutes maximum per order
 */
export function calculateOrderPrepTargetMinutes(
  totalItems: number,
  merchantBaseMinutes?: number | null
): number {
  const baseMin = clampMerchantPrepMinutes(merchantBaseMinutes);
  const safeItems = Number.isFinite(totalItems) && totalItems > 0 ? Math.floor(totalItems) : 1;
  const extraItems = Math.max(0, safeItems - BASE_PREP_ITEM_THRESHOLD);
  const rawTotal = baseMin + extraItems * EXTRA_PREP_MIN_PER_ITEM;
  return Math.min(MAX_ORDER_PREP_MIN, rawTotal);
}

function formatClockMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Evaluates a live countdown starting from the order's `accepted_at` timestamp.
 */
export function evaluateOrderPrepCountdown(
  acceptedAtIso: string | null | undefined,
  targetMinutes: number,
  nowMs: number = Date.now()
): OrderPrepCountdownResult {
  const safeTargetSec = Math.max(1, Math.round(targetMinutes)) * 60;
  if (!acceptedAtIso) {
    return {
      state: 'waiting',
      remainingSec: safeTargetSec,
      elapsedSec: 0,
      formattedClock: formatClockMMSS(safeTargetSec),
    };
  }

  const startMs = new Date(acceptedAtIso).getTime();
  if (Number.isNaN(startMs)) {
    return {
      state: 'waiting',
      remainingSec: safeTargetSec,
      elapsedSec: 0,
      formattedClock: formatClockMMSS(safeTargetSec),
    };
  }

  const elapsedSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const remainingSec = safeTargetSec - elapsedSec;

  if (remainingSec <= 0) {
    return {
      state: 'overdue',
      remainingSec,
      elapsedSec,
      formattedClock: `+${formatClockMMSS(Math.abs(remainingSec))}`,
    };
  }

  if (remainingSec <= PREP_WARNING_THRESHOLD_SEC) {
    return {
      state: 'warning',
      remainingSec,
      elapsedSec,
      formattedClock: formatClockMMSS(remainingSec),
    };
  }

  return {
    state: 'normal',
    remainingSec,
    elapsedSec,
    formattedClock: formatClockMMSS(remainingSec),
  };
}

/**
 * Evaluates completed/ready prep duration fairly:
 * uses `ready_at`, or falls back to `picked_up_at` / `delivered_at` if the merchant forgot to tap ready.
 */
export function evaluateSingleOrderPrepResult(
  order: PrepOrderRecordLike | null | undefined,
  merchantBaseMinutes?: number | null
): SingleOrderPrepEvaluation {
  const itemCount = countOrderTotalItems(order);
  const targetMinutes = calculateOrderPrepTargetMinutes(itemCount, merchantBaseMinutes);

  if (!order?.accepted_at) {
    return { evaluated: false, targetMinutes, actualMinutes: null, isOnTime: false, itemCount };
  }

  const endIso = order.ready_at || order.picked_up_at || order.delivered_at || order.completed_at;
  if (!endIso) {
    return { evaluated: false, targetMinutes, actualMinutes: null, isOnTime: false, itemCount };
  }

  const startMs = new Date(order.accepted_at).getTime();
  const endMs = new Date(endIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return { evaluated: false, targetMinutes, actualMinutes: null, isOnTime: false, itemCount };
  }

  const actualMinutes = Number(((endMs - startMs) / 60000).toFixed(1));
  if (actualMinutes > MAX_VALID_ACTUAL_PREP_MIN) {
    return { evaluated: false, targetMinutes, actualMinutes: null, isOnTime: false, itemCount };
  }

  return {
    evaluated: true,
    targetMinutes,
    actualMinutes,
    isOnTime: actualMinutes <= targetMinutes,
    itemCount,
  };
}

/**
 * Computes real food-order prep SLA stats and fairness-gated score penalty.
 */
export function computeMerchantPrepSlaStats(
  orders: PrepOrderRecordLike[],
  merchantBaseMinutes?: number | null
): MerchantPrepSlaStats {
  const basePrepMinutes = clampMerchantPrepMinutes(merchantBaseMinutes);
  let evaluatedPrepOrders = 0;
  let onTimePrepCount = 0;
  let totalActualMinutes = 0;

  for (const order of orders) {
    const kind = String(order?.service_type || order?.order_type || 'food').toLowerCase();
    if (kind !== 'food') continue;

    const status = String(order?.status || '').toLowerCase();
    if (status === 'cancelled' || status === 'merchant_rejected') continue;

    const result = evaluateSingleOrderPrepResult(order, basePrepMinutes);
    if (!result.evaluated || result.actualMinutes === null) continue;

    evaluatedPrepOrders += 1;
    totalActualMinutes += result.actualMinutes;
    if (result.isOnTime) {
      onTimePrepCount += 1;
    }
  }

  if (evaluatedPrepOrders === 0) {
    return {
      evaluatedPrepOrders: 0,
      onTimePrepCount: 0,
      onTimePrepRate: null,
      avgPrepMinutes: null,
      prepPenalty: 0,
      basePrepMinutes,
    };
  }

  const onTimePrepRate = Math.round((onTimePrepCount / evaluatedPrepOrders) * 100);
  const avgPrepMinutes = Number((totalActualMinutes / evaluatedPrepOrders).toFixed(1));
  const prepPenalty =
    evaluatedPrepOrders >= MIN_ORDERS_FOR_PREP_PENALTY
      ? Math.min(
          MAX_PREP_SCORE_PENALTY,
          Math.round(((100 - onTimePrepRate) / 100) * MAX_PREP_SCORE_PENALTY)
        )
      : 0;

  return {
    evaluatedPrepOrders,
    onTimePrepCount,
    onTimePrepRate,
    avgPrepMinutes,
    prepPenalty,
    basePrepMinutes,
  };
}

/**
 * Combines rejection penalty, customer rating adjustment, and prep SLA penalty into a 50–100 score.
 */
export function computeMerchantQualityScore(params: {
  totalOrders: number;
  rejectedOrders: number;
  reviewCount: number;
  avgRating: number;
  prepStats?: MerchantPrepSlaStats | null;
}): { score: number; rejectPenalty: number; ratingBonus: number; prepPenalty: number } {
  const totalEvaluated = Math.max(1, Number(params.totalOrders) || 0);
  const rejected = Math.max(0, Number(params.rejectedOrders) || 0);
  const rejectPenalty =
    params.totalOrders > 0 ? Math.min(30, Math.round((rejected / totalEvaluated) * 100)) : 0;
  const ratingBonus =
    params.reviewCount > 0 ? Math.round(((Number(params.avgRating || 5) - 3) / 2) * 20) : 0;
  const prepPenalty = Math.max(
    0,
    Math.min(MAX_PREP_SCORE_PENALTY, Number(params.prepStats?.prepPenalty || 0))
  );

  const score = Math.max(
    50,
    Math.min(100, 100 - rejectPenalty + Math.min(0, ratingBonus) - prepPenalty)
  );

  return { score, rejectPenalty, ratingBonus, prepPenalty };
}
