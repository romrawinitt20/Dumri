import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { inferStoreCategoryGroup, type StoreCategoryFilterId } from '../constants/storeCategories';
import type { StorePromotion } from '../types/database.types';
import { computeShopRankingScore } from '../utils/shopRanking';
import { sanitizeRemoteImageUrl } from '../utils/safeImageUrl';
import { DemoStore } from './demoStore';
import { MerchantProfileService } from './merchantProfileService';
import { PromotionService } from './promotionService';
import { MerchantStaffService } from './merchantStaffService';
import {
  MerchantHoursService,
  getTodaySchedule,
  type MerchantDaySchedule,
} from './merchantHoursService';
import { MerchantScheduleService } from './merchantScheduleService';
import { MenuService } from './menuService';
import {
  PlatformSettingsService,
  type MerchantEffectiveTierInfo,
} from './platformSettingsService';
import { LaundryService } from './laundryService';
import {
  clampMerchantPrepMinutes,
  computeMerchantPrepSlaStats,
  computeMerchantQualityScore,
  type MerchantPrepSlaStats,
} from '../utils/merchantPrepSla';

export interface PreloadedRestaurantCardItem {
  id: string;
  numericId: number;
  name: string;
  thaiName?: string;
  category: string;
  cuisineTag: StoreCategoryFilterId;
  description: string;
  addressText?: string;
  rating: string;
  ratingAvg?: number;
  reviewCount: number;
  reviewCountText: string;
  prepTime: string;
  distanceFallback: string;
  deliveryFeeFallback: string;
  promoBadge?: string;
  promotions?: StorePromotion[];
  highlightTag?: string;
  isOpen: boolean;
  isVerified: boolean;
  zoneId?: number | null;
  image: string;
  lat?: number;
  lng?: number;
}

export interface PreloadedMerchantHomeSnapshot {
  shopName: string;
  businessType: 'food' | 'laundry';
  isOpen: boolean | null;
  statusPillText: string;
  isWithinScheduledHours: boolean;
  deviceTimeLabel: string;
  todayHours: MerchantDaySchedule | null;
  todaySales: number;
  todayNet: number;
  todayOrderCount: number;
  pendingOrders: any[];
  qualityScore: number;
  avgRating: number;
  reviewCount: number;
  cancelledCount: number;
  prepSlaStats: MerchantPrepSlaStats;
  lowStockCount: number;
  outOfStockCount: number;
  effectiveTier: MerchantEffectiveTierInfo;
}

const ACTIVE_ORDER_STATUSES = [
  'placed',
  'pending_payment',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivering',
];

const ACCEPTED_SALE_STATUSES = new Set([
  'merchant_confirmed',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivering',
  'delivered',
]);

function isConfirmedMerchantSale(o: any): boolean {
  return (
    ACCEPTED_SALE_STATUSES.has(String(o?.status || '')) &&
    (o?.payment_method === 'cash' || o?.payment_status === 'paid')
  );
}

// Customer module-level SWR preload caches
let cachedCustomerRestaurants: PreloadedRestaurantCardItem[] | null = null;
let cachedCustomerCatalogAt = 0;
let cachedCustomerActiveOrder: { customerId: number; order: any | null; at: number } | null = null;
let cachedFavoriteShopIds: Set<string> | null = null;
let inFlightCustomerCatalog: Promise<PreloadedRestaurantCardItem[] | null> | null = null;
let inFlightCustomerPreload: Promise<void> | null = null;
let inFlightCustomerActiveOrder: { customerId: number; promise: Promise<any | null> } | null = null;

// Merchant module-level SWR preload caches
const merchantHomeCache = new Map<number, { snap: PreloadedMerchantHomeSnapshot; at: number }>();
const inFlightMerchantPreload = new Map<number, Promise<PreloadedMerchantHomeSnapshot | null>>();

export const HomePreloadService = {
  getCachedCustomerRestaurantsSync(): PreloadedRestaurantCardItem[] | null {
    return cachedCustomerRestaurants;
  },

  setCachedCustomerRestaurantsSync(list: PreloadedRestaurantCardItem[]): void {
    cachedCustomerRestaurants = list;
    cachedCustomerCatalogAt = Date.now();
  },

  isCustomerCatalogFresh(maxAgeMs = 8000): boolean {
    return cachedCustomerRestaurants !== null && Date.now() - cachedCustomerCatalogAt <= maxAgeMs;
  },

  getCachedCustomerActiveOrderSync(customerId: number): { found: boolean; order: any | null } {
    const cid = Number(customerId || 0);
    if (cid > 0 && cachedCustomerActiveOrder && cachedCustomerActiveOrder.customerId === cid) {
      return { found: true, order: cachedCustomerActiveOrder.order };
    }
    return { found: false, order: null };
  },

  setCachedCustomerActiveOrderSync(customerId: number, order: any | null): void {
    const cid = Number(customerId || 0);
    if (cid <= 0) return;
    cachedCustomerActiveOrder = { customerId: cid, order, at: Date.now() };
  },

  getCachedFavoriteShopIdsSync(): Set<string> | null {
    return cachedFavoriteShopIds ? new Set(cachedFavoriteShopIds) : null;
  },

  setCachedFavoriteShopIdsSync(ids: Set<string>): void {
    cachedFavoriteShopIds = new Set(ids);
  },

  getInFlightCustomerPreload(): Promise<void> | null {
    return inFlightCustomerPreload;
  },

  getCachedMerchantHomeSnapshotSync(merchantId: number): PreloadedMerchantHomeSnapshot | null {
    const mid = Number(merchantId || 0);
    if (mid <= 0) return null;
    return merchantHomeCache.get(mid)?.snap ?? null;
  },

  setCachedMerchantHomeSnapshotSync(merchantId: number, snap: PreloadedMerchantHomeSnapshot): void {
    const mid = Number(merchantId || 0);
    if (mid <= 0) return;
    merchantHomeCache.set(mid, { snap, at: Date.now() });
  },

  isMerchantHomeSnapshotFresh(merchantId: number, maxAgeMs = 8000): boolean {
    const mid = Number(merchantId || 0);
    if (mid <= 0) return false;
    const entry = merchantHomeCache.get(mid);
    return Boolean(entry && Date.now() - entry.at <= maxAgeMs);
  },

  getInFlightMerchantPreload(merchantId: number): Promise<PreloadedMerchantHomeSnapshot | null> | null {
    const mid = Number(merchantId || 0);
    if (mid <= 0) return null;
    return inFlightMerchantPreload.get(mid) ?? null;
  },

  async preloadCustomerPublicCatalog(): Promise<PreloadedRestaurantCardItem[] | null> {
    if (inFlightCustomerCatalog) return inFlightCustomerCatalog;

    const loader = (async (): Promise<PreloadedRestaurantCardItem[] | null> => {
      try {
        const favPromise = (async () => {
          try {
            const keys = await AsyncStorage.getAllKeys();
            const favKeys = keys.filter((k) => k.startsWith('dumri_fav_shop_'));
            const favSet = new Set<string>();
            if (favKeys.length > 0) {
              const pairs = await AsyncStorage.multiGet(favKeys);
              for (const [k, v] of pairs) {
                if (v === '1' || v === 'true') {
                  favSet.add(k.replace('dumri_fav_shop_', ''));
                }
              }
            }
            cachedFavoriteShopIds = favSet;
          } catch {}
        })();

        const [merchantsRes, promosMap] = await Promise.all([
          supabase.rpc('fn_list_public_merchants', {
            p_limit: 50,
            p_only_open: false,
          }),
          PromotionService.getAllActivePromotionsMap().catch(
            () => ({} as Record<number, StorePromotion[]>)
          ),
          favPromise,
        ]);

        const { data, error } = merchantsRes;
        if (error || !Array.isArray(data)) {
          return cachedCustomerRestaurants;
        }

        if (data.length > 0) {
          MerchantProfileService.primePublicMerchantCache(data);
        }

        const liveMerchants: PreloadedRestaurantCardItem[] = [];
        for (const m of data) {
          if (!m || !m.shop_name || m.shop_name === '[ร้านค้าถูกลบแล้ว]') continue;
          const uid = Number(m.user_id);
          if (!Number.isFinite(uid) || uid <= 0) continue;
          if (liveMerchants.some((item) => item.numericId === uid)) continue;

          const mLat = Number(m.lat);
          const mLng = Number(m.lng);
          const hasLatLng =
            Number.isFinite(mLat) && mLat !== 0 && Number.isFinite(mLng) && mLng !== 0;
          if (hasLatLng) {
            MerchantProfileService.primeMerchantCoordinatesCache(uid, mLat, mLng);
          }

          const reviewCount = Number(m.rating_count ?? m.review_count ?? 0);
          const ratingAvg = Number(m.rating_avg ?? 0);
          const merchantPromos = promosMap[uid] || [];
          const rankingPreview = computeShopRankingScore({
            isOpen: m.is_open !== false,
            distanceKm: 0,
            ratingAvg,
            reviewCount,
            promotions: merchantPromos,
          });

          liveMerchants.push({
            id: String(uid),
            numericId: uid,
            name: String(m.shop_name),
            thaiName: String(m.shop_name),
            category: String(m.category || 'อาหารไทย • ร้านพาร์ทเนอร์'),
            cuisineTag: inferStoreCategoryGroup(m.category, m.description, m.shop_name),
            description: String(m.description || 'ร้านอาหารพาร์ทเนอร์ Dumri Delivery'),
            addressText: String(m.address_text || ''),
            rating: reviewCount > 0 && ratingAvg > 0 ? ratingAvg.toFixed(1) : 'ใหม่',
            ratingAvg,
            reviewCount,
            reviewCountText: reviewCount > 0 ? `${reviewCount} รีวิว` : 'ร้านใหม่',
            prepTime: `${Number(m.prep_time_min) || 15} นาที`,
            distanceFallback: '1.0',
            deliveryFeeFallback: '15',
            promoBadge: rankingPreview.bestPromoBadge || undefined,
            promotions: merchantPromos,
            highlightTag: m.is_open === false ? 'ปิดชั่วคราว' : '★ ร้านพาร์ทเนอร์',
            isOpen: m.is_open !== false,
            isVerified: Boolean(m.is_verified),
            zoneId: m.zone_id ?? null,
            image:
              sanitizeRemoteImageUrl(m.cover_url) ||
              sanitizeRemoteImageUrl(m.storefront_image_url) ||
              '',
            lat: hasLatLng ? mLat : undefined,
            lng: hasLatLng ? mLng : undefined,
          });
        }

        cachedCustomerRestaurants = liveMerchants;
        cachedCustomerCatalogAt = Date.now();
        return liveMerchants;
      } catch {
        return cachedCustomerRestaurants;
      }
    })();

    inFlightCustomerCatalog = loader;
    try {
      return await loader;
    } finally {
      inFlightCustomerCatalog = null;
    }
  },

  async preloadCustomerHome(customerId?: number): Promise<void> {
    const cid = Number(customerId || 0);
    const run = (async () => {
      const activeOrderPromise =
        cid > 0
          ? inFlightCustomerActiveOrder && inFlightCustomerActiveOrder.customerId === cid
            ? inFlightCustomerActiveOrder.promise
            : (() => {
                const p = (async () => {
                  try {
                    const { data: liveOrders, error } = await supabase
                      .from('orders')
                      .select(
                        'id, order_no, status, service_type, vehicle_type, delivery_mode, pickup_address, drop_address, total_amount, placed_at'
                      )
                      .eq('customer_id', cid)
                      .in('status', ACTIVE_ORDER_STATUSES)
                      .order('placed_at', { ascending: false })
                      .limit(1);
                    if (error) {
                      const orders = await DemoStore.getOrders();
                      const active = orders.find(
                        (o) =>
                          Number(o.customer_id) === cid && ACTIVE_ORDER_STATUSES.includes(o.status)
                      );
                      const resolved = active || null;
                      cachedCustomerActiveOrder = {
                        customerId: cid,
                        order: resolved,
                        at: Date.now(),
                      };
                      return resolved;
                    }
                    const resolved =
                      Array.isArray(liveOrders) && liveOrders.length > 0
                        ? {
                            ...liveOrders[0],
                            order_type: liveOrders[0].service_type || 'food',
                            shop_name: liveOrders[0].pickup_address || 'ร้านอาหารพาร์ทเนอร์',
                          }
                        : null;
                    cachedCustomerActiveOrder = {
                      customerId: cid,
                      order: resolved,
                      at: Date.now(),
                    };
                    return resolved;
                  } catch {
                    return null;
                  } finally {
                    if (inFlightCustomerActiveOrder?.customerId === cid) {
                      inFlightCustomerActiveOrder = null;
                    }
                  }
                })();
                inFlightCustomerActiveOrder = { customerId: cid, promise: p };
                return p;
              })()
          : Promise.resolve(null);

      await Promise.all([this.preloadCustomerPublicCatalog(), activeOrderPromise]);
    })();

    inFlightCustomerPreload = run;
    try {
      await run;
    } finally {
      if (inFlightCustomerPreload === run) {
        inFlightCustomerPreload = null;
      }
    }
  },

  async preloadMerchantHome(
    merchantId: number,
    ownerName = 'เจ้าของร้าน'
  ): Promise<PreloadedMerchantHomeSnapshot | null> {
    const mid = Number(merchantId || 0);
    if (!Number.isFinite(mid) || mid <= 0) return null;

    const existingInFlight = inFlightMerchantPreload.get(mid);
    if (existingInFlight) return existingInFlight;

    const loader = (async (): Promise<PreloadedMerchantHomeSnapshot | null> => {
      try {
        const now = new Date();
        const startOfToday = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate()
        ).getTime();
        const startOfTodayIso = new Date(startOfToday).toISOString();
        const knownBizType =
          merchantHomeCache.get(mid)?.snap?.businessType ||
          MerchantStaffService.getCachedBusinessTypeSync(mid) ||
          MerchantProfileService.getCachedMerchantProfileSync(mid)?.profile?.business_type;
        const skipStockAlerts = knownBizType === 'laundry';

        const [, hours, mProfRes, stockAlerts, resolvedTier, liveOrdersRes, claimRes] =
          await Promise.all([
            MerchantStaffService.preloadActiveSession(mid, ownerName).catch(() => null),
            MerchantHoursService.getHours(mid),
            supabase
              .from('merchant_profiles')
              .select(
                'shop_name, is_open, manual_override_state, manual_override_window_key, rating_avg, rating_count, business_type, prep_time_min'
              )
              .eq('user_id', mid)
              .maybeSingle(),
            skipStockAlerts
              ? Promise.resolve({ lowStockCount: 0, outOfStockCount: 0 })
              : MenuService.getMenuStockAlertCounts(mid).catch(() => ({
                  lowStockCount: 0,
                  outOfStockCount: 0,
                })),
            PlatformSettingsService.resolveMerchantEffectiveTier(mid),
            supabase
              .from('orders')
              .select(
                'id, order_no, merchant_id, status, service_type, payment_method, payment_status, subtotal, merchant_payout, gp_percent, is_scheduled, merchant_alert_at, placed_at, accepted_at, ready_at, picked_up_at, delivered_at, order_items(quantity)'
              )
              .eq('merchant_id', mid)
              .order('placed_at', { ascending: false })
              .limit(120),
            supabase
              .from('platform_claim_payouts')
              .select('id, order_id, status, merchant_food_payout_comp, created_at')
              .eq('merchant_id', mid)
              .gte('created_at', startOfTodayIso),
          ]);

        const mProf = mProfRes?.data || null;
        const nextTodayHours = getTodaySchedule(hours);
        const serverOverride = mProf
          ? {
              state:
                mProf.manual_override_state === 'open' || mProf.manual_override_state === 'closed'
                  ? (mProf.manual_override_state as 'open' | 'closed')
                  : null,
              windowKey: mProf.manual_override_window_key || null,
              isOpen: typeof mProf.is_open === 'boolean' ? mProf.is_open : null,
            }
          : undefined;

        const evalStatus = await MerchantScheduleService.evaluateStatus(
          mid,
          undefined,
          hours,
          serverOverride
        );

        const nextShopName = mProf?.shop_name
          ? String(mProf.shop_name).trim()
          : MerchantStaffService.getCachedShopNameSync(mid) || 'ร้านค้า DUMRI';
        const resolvedBizType: 'food' | 'laundry' =
          mProf?.business_type === 'laundry' ? 'laundry' : 'food';
        if (mProf?.shop_name) {
          MerchantStaffService.setCachedShopNameSync(mid, nextShopName);
        }
        if (mProf?.business_type) {
          MerchantStaffService.setCachedBusinessTypeSync(mid, resolvedBizType);
        }

        const resolvedBasePrepMin = clampMerchantPrepMinutes(Number(mProf?.prep_time_min));
        const resolvedReviewCount =
          mProf && Number(mProf.rating_count) > 0 ? Number(mProf.rating_count) : 0;
        const resolvedAvg =
          mProf && typeof mProf.rating_avg === 'number' && resolvedReviewCount > 0
            ? Number(Number(mProf.rating_avg).toFixed(1))
            : 0;

        let myOrders: any[] = [];
        if (!liveOrdersRes?.error && Array.isArray(liveOrdersRes?.data)) {
          myOrders = liveOrdersRes.data;
        } else {
          myOrders = await DemoStore.getOrders().then((all) =>
            all.filter((o) => Number(o.merchant_id) === mid)
          );
        }

        let nextTodaySales = 0;
        let nextTodayNet = 0;
        let nextTodayOrderCount = 0;
        let nextPendingOrders: any[] = [];
        let nextCancelledCount = 0;

        if (resolvedBizType === 'laundry') {
          const laundryOrders = await LaundryService.listMerchantOrders(mid);
          const todayLaundry = laundryOrders.filter((o) => {
            const t = o.created_at ? new Date(o.created_at).getTime() : 0;
            return t >= startOfToday && o.status !== 'cancelled';
          });
          const grossL = todayLaundry.reduce(
            (sum, o) =>
              sum +
              Number(o.wash_coin_fee || 0) +
              Number(o.dry_coin_fee || 0) +
              Number(o.sachet_total || 0) +
              Number(o.service_fee || 0),
            0
          );
          const netL = todayLaundry.reduce(
            (sum, o) =>
              sum +
              (o.merchant_payout != null && Number.isFinite(Number(o.merchant_payout))
                ? Number(o.merchant_payout)
                : 0),
            0
          );
          nextTodaySales = Number(grossL.toFixed(2));
          nextTodayNet = Number(netL.toFixed(2));
          nextTodayOrderCount = todayLaundry.length;
          nextPendingOrders = laundryOrders
            .filter((o) => o.status === 'pending_washer')
            .map((o) => ({
              ...o,
              subtotal:
                Number(o.wash_coin_fee || 0) +
                Number(o.dry_coin_fee || 0) +
                Number(o.sachet_total || 0) +
                Number(o.service_fee || 0),
            }));
          nextCancelledCount = laundryOrders.filter((o) => o.status === 'cancelled').length;
        } else {
          const todayList = myOrders.filter((o) => {
            const t = o.placed_at ? new Date(o.placed_at).getTime() : 0;
            return t >= startOfToday;
          });
          const validToday = todayList.filter((o) => isConfirmedMerchantSale(o));
          const gross = validToday.reduce((sum, o) => sum + Number(o.subtotal || 0), 0);
          const net = validToday.reduce((sum, o) => {
            if (o.merchant_payout != null && Number.isFinite(Number(o.merchant_payout))) {
              return sum + Number(o.merchant_payout);
            }
            const sub = Number(o.subtotal || 0);
            const gp = (sub * resolvedTier.gpPercent) / 100;
            const fee = resolvedTier.merchantFeeAmount;
            return sum + Math.max(0, sub - gp - fee);
          }, 0);

          let todayClaimGrossComp = 0;
          let todayClaimNetComp = 0;
          let todayClaimCount = 0;
          const claimRows = !claimRes?.error && Array.isArray(claimRes?.data) ? claimRes.data : [];
          if (claimRows.length > 0) {
            const countedOrderIds = new Set(validToday.map((o) => Number(o.id)));
            for (const cr of claimRows) {
              const st = String(cr?.status || 'credited').toLowerCase();
              if (st === 'rejected' || st === 'cancelled') continue;
              const comp = Number(cr?.merchant_food_payout_comp ?? 0);
              if (Number.isFinite(comp) && comp > 0) {
                const oid = Number(cr?.order_id || 0);
                if (oid > 0 && countedOrderIds.has(oid)) continue;
                todayClaimNetComp += comp;
                const matchedOrder = myOrders.find((o) => Number(o.id) === oid);
                todayClaimGrossComp += matchedOrder
                  ? Number(matchedOrder.subtotal ?? comp)
                  : comp;
                todayClaimCount += 1;
              }
            }
          }

          nextTodaySales = Number((gross + todayClaimGrossComp).toFixed(2));
          nextTodayNet = Number((net + todayClaimNetComp).toFixed(2));
          nextTodayOrderCount = validToday.length + todayClaimCount;
          nextPendingOrders = myOrders.filter(
            (o) =>
              o.status === 'placed' &&
              (o.payment_method === 'cash' || o.payment_status === 'paid') &&
              (!o.is_scheduled ||
                !o.merchant_alert_at ||
                new Date(o.merchant_alert_at).getTime() <= Date.now())
          );
          nextCancelledCount = myOrders.filter((o) => o.status === 'merchant_rejected').length;
        }

        const computedPrepStats: MerchantPrepSlaStats =
          resolvedBizType === 'laundry'
            ? {
                evaluatedPrepOrders: 0,
                onTimePrepCount: 0,
                onTimePrepRate: null,
                avgPrepMinutes: null,
                prepPenalty: 0,
                basePrepMinutes: resolvedBasePrepMin,
              }
            : computeMerchantPrepSlaStats(myOrders, resolvedBasePrepMin);

        const rejected = myOrders.filter((o) => o.status === 'merchant_rejected').length;
        const { score } = computeMerchantQualityScore({
          totalOrders: myOrders.length,
          rejectedOrders: rejected,
          reviewCount: resolvedReviewCount,
          avgRating: resolvedAvg,
          prepStats: computedPrepStats,
        });

        const snap: PreloadedMerchantHomeSnapshot = {
          shopName: nextShopName,
          businessType: resolvedBizType,
          isOpen: evalStatus.isOpen,
          statusPillText: evalStatus.statusLabel,
          isWithinScheduledHours: evalStatus.isWithinScheduledHours,
          deviceTimeLabel: evalStatus.deviceTimeHHMM,
          todayHours: nextTodayHours,
          todaySales: nextTodaySales,
          todayNet: nextTodayNet,
          todayOrderCount: nextTodayOrderCount,
          pendingOrders: nextPendingOrders,
          qualityScore: score,
          avgRating: resolvedAvg,
          reviewCount: resolvedReviewCount,
          cancelledCount: nextCancelledCount,
          prepSlaStats: computedPrepStats,
          lowStockCount: resolvedBizType === 'laundry' ? 0 : stockAlerts.lowStockCount,
          outOfStockCount: resolvedBizType === 'laundry' ? 0 : stockAlerts.outOfStockCount,
          effectiveTier: resolvedTier,
        };

        merchantHomeCache.set(mid, { snap, at: Date.now() });
        return snap;
      } catch {
        return merchantHomeCache.get(mid)?.snap ?? null;
      }
    })();

    inFlightMerchantPreload.set(mid, loader);
    try {
      return await loader;
    } finally {
      inFlightMerchantPreload.delete(mid);
    }
  },

  async waitForDestinationPreload(
    destination: string,
    maxWaitMs = 650,
    userId?: number
  ): Promise<void> {
    let pending: Promise<unknown> | null = null;
    if (destination === '/(customer)') {
      if (inFlightCustomerPreload) {
        pending = inFlightCustomerPreload;
      } else if (inFlightCustomerCatalog) {
        pending = inFlightCustomerCatalog;
      } else if (cachedCustomerRestaurants === null) {
        pending = this.preloadCustomerHome(userId);
      }
    } else if (destination === '/(merchant)') {
      const mid = Number(userId || 0);
      if (mid > 0) {
        const existing = inFlightMerchantPreload.get(mid);
        if (existing) {
          pending = existing;
        } else if (!merchantHomeCache.has(mid)) {
          pending = this.preloadMerchantHome(mid);
        }
      }
    }

    if (!pending) return;

    try {
      await Promise.race([
        pending.catch(() => undefined),
        new Promise<void>((resolve) => {
          setTimeout(resolve, maxWaitMs);
        }),
      ]);
    } catch {}
  },

  clearMemoryCache(): void {
    cachedCustomerRestaurants = null;
    cachedCustomerCatalogAt = 0;
    cachedCustomerActiveOrder = null;
    cachedFavoriteShopIds = null;
    inFlightCustomerCatalog = null;
    inFlightCustomerPreload = null;
    inFlightCustomerActiveOrder = null;
    merchantHomeCache.clear();
    inFlightMerchantPreload.clear();
  },
};
