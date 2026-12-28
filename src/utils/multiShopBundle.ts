import * as PricingMod from './pricing';
const { calculateDistanceKm, calculateFoodDeliveryFee } = PricingMod;

export const MAX_BUNDLE_SHOPS = 5;
export const MAX_INTER_SHOP_RADIUS_KM = 5.0;
export const MAX_BUNDLE_CUSTOMER_DISTANCE_KM = 25.0;

export interface BundleShopCoordinateInput {
  merchantId: number;
  merchantName: string;
  lat: number;
  lng: number;
}

export interface OrderedBundleStop extends BundleShopCoordinateInput {
  sequence: number;
  distToCustomerKm: number;
  hopDistanceKm: number;
  hopFee: number;
  deliveryFeeShare: number;
  exceedsInterShopRadius: boolean;
  exceedsCustomerRadius: boolean;
}

export interface MultiShopBundleQuote {
  shopCount: number;
  isMultiShop: boolean;
  orderedStops: OrderedBundleStop[];
  baseDistanceKm: number;
  baseDeliveryFee: number;
  extraStopsFee: number;
  totalDeliveryFee: number;
  platformFee: number;
  riderBonusImmediate: number;
  hasInterShopOutOfRange: boolean;
  hasCustomerOutOfRange: boolean;
}

/**
 * Option 1 Smooth Inter-Shop Hop Fee:
 * - <= 1.0 km between consecutive shops -> +5 THB
 * - > 1.0 km between consecutive shops  -> 5 THB + 5 THB per extra km (rounded up)
 */
export function calculateBundleHopFee(hopDistanceKm: number): number {
  const hopCfg =
    typeof PricingMod.getBundleHopPricingConfig === 'function'
      ? PricingMod.getBundleHopPricingConfig()
      : { baseFee: 5, perKmRate: 5 };
  const safeKm = Number.isFinite(hopDistanceKm) ? Math.max(0, Number(hopDistanceKm.toFixed(3))) : 0;
  if (safeKm <= 1.0) {
    return hopCfg.baseFee;
  }
  const extraKm = Math.max(1, Math.ceil(Number((safeKm - 1.0).toFixed(3))));
  return hopCfg.baseFee + extraKm * hopCfg.perKmRate;
}

/**
 * Deterministic Optimal Route Sequencer (matches SQL fn_place_multi_shop_food_order):
 * Starts at the shop farthest from the customer drop-off, then sweeps via nearest next shop
 * toward the customer so the rider never backtracks.
 */
export function sequenceBundleShopsOptimalRoute(
  shops: BundleShopCoordinateInput[],
  dropCoords: { lat: number; lng: number }
): BundleShopCoordinateInput[] {
  if (!Array.isArray(shops) || shops.length <= 1) {
    return Array.isArray(shops) ? [...shops] : [];
  }

  const withDist = shops.map((s, origIdx) => ({
    shop: s,
    origIdx,
    custKm: calculateDistanceKm(s.lat, s.lng, dropCoords.lat, dropCoords.lng),
  }));

  withDist.sort((a, b) => {
    if (b.custKm !== a.custKm) return b.custKm - a.custKm;
    return a.origIdx - b.origIdx;
  });

  const ordered: BundleShopCoordinateInput[] = [withDist[0].shop];
  const visited = new Set<number>([withDist[0].shop.merchantId]);
  let cur = withDist[0].shop;

  while (ordered.length < withDist.length) {
    let best: (typeof withDist)[number] | null = null;
    let bestHopKm = Infinity;

    for (const cand of withDist) {
      if (visited.has(cand.shop.merchantId)) continue;
      const hopKm = calculateDistanceKm(cur.lat, cur.lng, cand.shop.lat, cand.shop.lng);
      if (
        best === null ||
        hopKm < bestHopKm ||
        (hopKm === bestHopKm && cand.custKm > best.custKm) ||
        (hopKm === bestHopKm && cand.custKm === best.custKm && cand.origIdx < best.origIdx)
      ) {
        best = cand;
        bestHopKm = hopKm;
      }
    }

    if (!best) break;
    ordered.push(best.shop);
    visited.add(best.shop.merchantId);
    cur = best.shop;
  }

  return ordered;
}

export function calculateMultiShopBundlePricing(
  shops: BundleShopCoordinateInput[],
  dropCoords: { lat: number; lng: number },
  deliveryMode: 'delivery' | 'pickup' = 'delivery'
): MultiShopBundleQuote {
  const validShops = Array.isArray(shops) ? shops.slice(0, MAX_BUNDLE_SHOPS) : [];
  if (validShops.length === 0) {
    return {
      shopCount: 0,
      isMultiShop: false,
      orderedStops: [],
      baseDistanceKm: 0,
      baseDeliveryFee: 0,
      extraStopsFee: 0,
      totalDeliveryFee: 0,
      platformFee: 0,
      riderBonusImmediate: 0,
      hasInterShopOutOfRange: false,
      hasCustomerOutOfRange: false,
    };
  }

  if (deliveryMode === 'pickup' && validShops.length === 1) {
    return {
      shopCount: 1,
      isMultiShop: false,
      orderedStops: [
        {
          ...validShops[0],
          sequence: 1,
          distToCustomerKm: 0,
          hopDistanceKm: 0,
          hopFee: 0,
          deliveryFeeShare: 0,
          exceedsInterShopRadius: false,
          exceedsCustomerRadius: false,
        },
      ],
      baseDistanceKm: 0,
      baseDeliveryFee: 0,
      extraStopsFee: 0,
      totalDeliveryFee: 0,
      platformFee: 2,
      riderBonusImmediate: 0,
      hasInterShopOutOfRange: false,
      hasCustomerOutOfRange: false,
    };
  }

  const sequenced = sequenceBundleShopsOptimalRoute(validShops, dropCoords);
  const firstStop = sequenced[0];
  const lastStop = sequenced[sequenced.length - 1];
  const firstDist = calculateDistanceKm(firstStop.lat, firstStop.lng, dropCoords.lat, dropCoords.lng);
  const lastDist = calculateDistanceKm(lastStop.lat, lastStop.lng, dropCoords.lat, dropCoords.lng);
  const baseDistanceKm = Math.max(firstDist, lastDist);
  const baseDeliveryFee = calculateFoodDeliveryFee(baseDistanceKm);

  let extraStopsFee = 0;
  let hasInterShopOutOfRange = false;
  let hasCustomerOutOfRange = false;

  const orderedStops: OrderedBundleStop[] = sequenced.map((stop, idx) => {
    const distToCustomerKm = calculateDistanceKm(stop.lat, stop.lng, dropCoords.lat, dropCoords.lng);
    const exceedsCustomerRadius = distToCustomerKm > MAX_BUNDLE_CUSTOMER_DISTANCE_KM;
    if (exceedsCustomerRadius) {
      hasCustomerOutOfRange = true;
    }

    if (idx === 0) {
      return {
        ...stop,
        sequence: 1,
        distToCustomerKm,
        hopDistanceKm: 0,
        hopFee: 0,
        deliveryFeeShare: baseDeliveryFee,
        exceedsInterShopRadius: false,
        exceedsCustomerRadius,
      };
    }

    const prev = sequenced[idx - 1];
    const hopDistanceKm = calculateDistanceKm(prev.lat, prev.lng, stop.lat, stop.lng);
    const exceedsInterShopRadius = hopDistanceKm > MAX_INTER_SHOP_RADIUS_KM;
    if (exceedsInterShopRadius) {
      hasInterShopOutOfRange = true;
    }
    const hopFee = calculateBundleHopFee(hopDistanceKm);
    extraStopsFee += hopFee;

    return {
      ...stop,
      sequence: idx + 1,
      distToCustomerKm,
      hopDistanceKm,
      hopFee,
      deliveryFeeShare: hopFee,
      exceedsInterShopRadius,
      exceedsCustomerRadius,
    };
  });

  const isMultiShop = orderedStops.length >= 2;

  return {
    shopCount: orderedStops.length,
    isMultiShop,
    orderedStops,
    baseDistanceKm,
    baseDeliveryFee,
    extraStopsFee,
    totalDeliveryFee: baseDeliveryFee + extraStopsFee,
    platformFee: 2,
    riderBonusImmediate: isMultiShop ? 1 : 0,
    hasInterShopOutOfRange,
    hasCustomerOutOfRange,
  };
}

/**
 * Computes the live "+฿5" / "+฿10" add-on delivery fee badge shown on every restaurant card
 * in the Add-On Shop Picker screen.
 */
export function previewAddOnShopHopFee(
  existingShops: Array<{ lat: number; lng: number }>,
  candidateCoords: { lat: number; lng: number }
): {
  minHopDistanceKm: number;
  addOnFee: number;
  withinRadius: boolean;
} {
  if (!Array.isArray(existingShops) || existingShops.length === 0) {
    return {
      minHopDistanceKm: 0,
      addOnFee: 5,
      withinRadius: true,
    };
  }

  let minHop = Infinity;
  for (const s of existingShops) {
    const d = calculateDistanceKm(s.lat, s.lng, candidateCoords.lat, candidateCoords.lng);
    if (d < minHop) {
      minHop = d;
    }
  }
  const safeMinHop = Number.isFinite(minHop) ? minHop : 0;
  return {
    minHopDistanceKm: safeMinHop,
    addOnFee: calculateBundleHopFee(safeMinHop),
    withinRadius: safeMinHop <= MAX_INTER_SHOP_RADIUS_KM,
  };
}
