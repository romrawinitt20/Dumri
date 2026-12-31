export type RiderWorkloadOrderLike = {
  id?: number | string | null;
  bundle_group_id?: string | null;
  delivery_mode?: string | null;
  status?: string | null;
};

const TERMINAL_ORDER_STATUSES = new Set(['delivered', 'cancelled', 'merchant_rejected']);

/**
 * Shared rider workload slot calculator matching SQL `fn_rider_total_active_workload` 1:1.
 * - Excludes terminal statuses (`delivered`, `cancelled`, `merchant_rejected`) and `delivery_mode === 'pickup'`.
 * - Single orders without `bundle_group_id` count as `1` slot each.
 * - Multi-shop bundle groups count by active shop count capped at `3` slots
 *   (1 shop -> 1 slot, 2 shops -> 2 slots, >= 3 shops -> 3 slots).
 * - Adds `Math.max(0, activeLaundryLegCount)`.
 */
export function computeRiderWorkloadSlots(
  orders: RiderWorkloadOrderLike[] | null | undefined,
  activeLaundryLegCount: number = 0
): number {
  const safeLaundryLegs = Math.max(0, Math.floor(Number(activeLaundryLegCount) || 0));
  if (!Array.isArray(orders) || orders.length === 0) {
    return safeLaundryLegs;
  }

  const bundleCounts = new Map<string, number>();
  let singleSlots = 0;

  for (const order of orders) {
    if (!order) continue;
    const status = String(order.status || '').trim().toLowerCase();
    if (status && TERMINAL_ORDER_STATUSES.has(status)) continue;

    const deliveryMode = String(order.delivery_mode || 'delivery').trim().toLowerCase();
    if (deliveryMode === 'pickup') continue;

    const bundleId = String(order.bundle_group_id || '').trim();
    if (bundleId) {
      bundleCounts.set(bundleId, (bundleCounts.get(bundleId) || 0) + 1);
    } else {
      singleSlots += 1;
    }
  }

  let bundleSlots = 0;
  bundleCounts.forEach((shopCount) => {
    if (shopCount >= 3) {
      bundleSlots += 3;
    } else if (shopCount === 2) {
      bundleSlots += 2;
    } else {
      bundleSlots += 1;
    }
  });

  return singleSlots + bundleSlots + safeLaundryLegs;
}

/**
 * Checks whether a rider with `currentSlots` active slots may accept an incoming job/bundle
 * containing `incomingBundleShops` shops:
 * - If `incomingBundleShops >= 3`, the rider must have an empty queue (`currentSlots === 0`).
 * - Otherwise, `currentSlots + Math.max(1, incomingBundleShops) <= 3`.
 */
export function canAcceptBundleSlots(
  currentSlots: number,
  incomingBundleShops: number
): boolean {
  const safeCurrent = Math.max(0, Number(currentSlots) || 0);
  const safeIncoming = Math.max(1, Number(incomingBundleShops) || 1);
  if (safeIncoming >= 3) {
    return safeCurrent === 0;
  }
  return safeCurrent + safeIncoming <= 3;
}
