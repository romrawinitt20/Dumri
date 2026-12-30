import React, { useEffect, useState } from 'react';
import {
  AppState,
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  RefreshControl,
  Platform,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { useCart } from '../../src/context/CartContext';
import { useUserLocation, isLocatingPlaceholder } from '../../src/utils/userLocation';
import { LAUNCH_HUB_COORDINATES, resolveFoodDeliveryDistanceAndFee } from '../../src/utils/pricing';
import { PlatformSettingsService } from '../../src/services/platformSettingsService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { PromotionService } from '../../src/services/promotionService';
import { HomePreloadService } from '../../src/services/homePreloadService';
import {
  compareRankedShops,
  computeShopRankingScore,
  splitOpenAndClosedShops,
} from '../../src/utils/shopRanking';
import type { StorePromotion } from '../../src/types/database.types';
import { DemoStore } from '../../src/services/demoStore';
import { CustomerNotificationService, CustomerToastPayload } from '../../src/services/customerNotificationService';
import {
  getUserNotifications,
  markSingleUserNotificationRead,
  markUserNotificationsRead,
  subscribeToUserNotifications,
} from '../../src/services/notificationService';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import {
  AnimatedBellBadge,
  AnimatedHeartLikeButton,
} from '../../src/components/DumriNumberMotions';
import {
  DumriLogoWordmark,
  ServiceTileSvgIcon,
  CuisineSvgIcon,
  GiftBox3DSvg,
  CleanLineIcon,
} from '../../src/components/CustomerGrabIcons';
import { HeroFood3DFloatingDishes } from '../../src/components/HeroFood3DFloatingDishes';
import { CustomerGoogleMapPinPicker } from '../../src/components/CustomerGoogleMapPinPicker';
import { getOrderDisplayMeta } from '../../src/utils/orderDisplayHelper';
import { SafeRemoteImage } from '../../src/components/SafeRemoteImage';
import { sanitizeRemoteImageUrl } from '../../src/utils/safeImageUrl';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { useFeatureFlag } from '../../src/hooks/useFeatureFlag';
import { SosHeaderButton, SosHomeEmergencyBar } from '../../src/components/SosHeaderButton';
import { useLanguage } from '../../src/context/LanguageContext';
import { LanguageTogglePill } from '../../src/components/LanguageTogglePill';
import { isSingleRoleApp } from '../../src/config/appVariant';
import { resolveCustomerNotificationRoute } from '../../src/utils/notificationDeepLink';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';

interface RestaurantCardItem {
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

const SHOWCASE_RESTAURANTS: RestaurantCardItem[] = [];

// Module-level SWR caches for 0 ms return visits (active order strictly keyed by customerId)
let cachedHomeRestaurants: RestaurantCardItem[] | null = null;
let cachedHomeActiveOrderByCustomer: { customerId: number; order: any | null } | null = null;
let cachedFavoriteShopIds: Set<string> | null = null;

registerScreenCacheClearer('customer:home', () => {
  cachedHomeRestaurants = null;
  cachedHomeActiveOrderByCustomer = null;
  cachedFavoriteShopIds = null;
});

import {
  CUSTOMER_SHOP_CATEGORY_FILTERS,
  inferStoreCategoryGroup,
  type StoreCategoryFilterId,
} from '../../src/constants/storeCategories';

export interface CustomerNotificationItem {
  id: string;
  title: string;
  message: string;
  time: string;
  type: 'order' | 'coin' | 'promo' | 'system';
  rawType?: string;
  data?: Record<string, any>;
  is_read: boolean;
  orderId?: number | string;
}

function formatCustomerNotifTime(iso?: string, lang: 'th' | 'en' = 'th'): string {
  if (!iso) return lang === 'en' ? 'Just now' : 'เมื่อสักครู่';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return lang === 'en' ? 'Just now' : 'เมื่อสักครู่';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (diffMin < 1) return lang === 'en' ? 'Just now' : 'เมื่อสักครู่';
  if (diffMin < 60) return lang === 'en' ? `${diffMin}m ago` : `${diffMin} นาทีที่แล้ว`;
  return d.toLocaleString(lang === 'en' ? 'en-US' : 'th-TH', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CustomerHomeScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { profile } = useAuth();
  const { itemCount, subtotal, deliveryMode, setDeliveryMode, orderScheduleMode, setOrderSchedule } = useCart();
  const { locationName, coords, refreshLocation, setManualLocation } = useUserLocation();
  const { enabled: rideEnabled } = useFeatureFlag('RIDE_SERVICE_ENABLED', {
    addressText: locationName,
    lat: coords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: coords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng,
  });
  const { enabled: communityEnabled } = useFeatureFlag('COMMUNITY_SERVICE_ENABLED', {
    addressText: locationName,
    lat: coords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: coords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng,
  });
  const sheetBottomPad = useSafeSheetPadding(16);
  const [showHomeMapPin, setShowHomeMapPin] = useState(false);

  const currentCustomerId = Number(profile?.id || 0);
  const latestCustomerIdRef = React.useRef<number>(currentCustomerId);
  latestCustomerIdRef.current = currentCustomerId;
  const initialPreloadedFavs = cachedFavoriteShopIds || HomePreloadService.getCachedFavoriteShopIdsSync();
  const initialPreloadedRestaurants =
    cachedHomeRestaurants ?? HomePreloadService.getCachedCustomerRestaurantsSync();
  const initialPreloadedActiveOrder =
    currentCustomerId > 0
      ? cachedHomeActiveOrderByCustomer?.customerId === currentCustomerId
        ? { found: true, order: cachedHomeActiveOrderByCustomer.order }
        : HomePreloadService.getCachedCustomerActiveOrderSync(currentCustomerId)
      : { found: false, order: null };
  const favShopIdsLoadedForRef = React.useRef<string | null>(
    initialPreloadedFavs ? `loaded_${currentCustomerId}` : null
  );

  const [viewMode, setViewMode] = useState<'home' | 'food'>('home');
  const [selectedCuisine, setSelectedCuisine] = useState<StoreCategoryFilterId>('All');
  const [activeFilterChip, setActiveFilterChip] = useState<'all' | 'open' | 'fast' | 'near' | 'rating' | 'favorites'>('all');
  const [favoriteShopIds, setFavoriteShopIds] = useState<Set<string>>(
    () => (initialPreloadedFavs ? new Set(initialPreloadedFavs) : new Set())
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [activeOngoingOrder, setActiveOngoingOrder] = useState<any>(() =>
    initialPreloadedActiveOrder.found ? initialPreloadedActiveOrder.order : null
  );
  const [restaurants, setRestaurants] = useState<RestaurantCardItem[]>(
    () => initialPreloadedRestaurants ?? SHOWCASE_RESTAURANTS
  );
  const [merchantsLoading, setMerchantsLoading] = useState<boolean>(
    () => initialPreloadedRestaurants === null
  );

  // Sync active order cache cleanly if user switches accounts or signs out
  useEffect(() => {
    if (currentCustomerId > 0) {
      if (cachedHomeActiveOrderByCustomer?.customerId === currentCustomerId) {
        setActiveOngoingOrder(cachedHomeActiveOrderByCustomer.order);
      } else {
        const pre = HomePreloadService.getCachedCustomerActiveOrderSync(currentCustomerId);
        setActiveOngoingOrder(pre.found ? pre.order : null);
      }
    } else {
      setActiveOngoingOrder(null);
    }
  }, [currentCustomerId]);

  // Notifications State & Logic (100% real Supabase notifications, zero fake welcome items)
  const [notifications, setNotifications] = useState<CustomerNotificationItem[]>([]);
  const [notifModalVisible, setNotifModalVisible] = useState(false);
  const lastNotifFetchAtRef = React.useRef<number>(0);

  const loadFavoriteShopIds = React.useCallback(async (force = false) => {
    const loadKey = `loaded_${latestCustomerIdRef.current}`;
    const preloadedFavs = cachedFavoriteShopIds || HomePreloadService.getCachedFavoriteShopIdsSync();
    if (!force && favShopIdsLoadedForRef.current === loadKey && preloadedFavs) {
      cachedFavoriteShopIds = new Set(preloadedFavs);
      setFavoriteShopIds(new Set(preloadedFavs));
      return;
    }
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
      HomePreloadService.setCachedFavoriteShopIdsSync(favSet);
      favShopIdsLoadedForRef.current = loadKey;
      setFavoriteShopIds(new Set(favSet));
    } catch {}
  }, []);

  const loadRealCustomerNotifications = React.useCallback(async (force = false) => {
    const uid = Number(profile?.id || 0);
    if (!Number.isFinite(uid) || uid <= 0) {
      setNotifications([]);
      return;
    }
    const now = Date.now();
    if (!force && now - lastNotifFetchAtRef.current < 1500) {
      return;
    }
    lastNotifFetchAtRef.current = now;
    try {
      const rows = await getUserNotifications(uid);
      const mapped: CustomerNotificationItem[] = rows.map((r) => {
        const rawType = String(r.type || '').toLowerCase();
        const mappedType: CustomerNotificationItem['type'] = rawType.includes('order') || rawType.includes('delivery')
          ? 'order'
          : rawType.includes('coin')
            ? 'coin'
            : rawType.includes('promo')
              ? 'promo'
              : 'system';
        return {
          id: String(r.id),
          title: r.title,
          message: r.body,
          time: formatCustomerNotifTime(r.created_at, language),
          type: mappedType,
          rawType: String(r.type || ''),
          data: r.data && typeof r.data === 'object' ? r.data : undefined,
          is_read: Boolean(r.is_read),
          orderId: r.data?.order_id ?? r.data?.orderId ?? undefined,
        };
      });
      setNotifications(mapped);
    } catch {}
  }, [profile?.id, language]);

  useFocusEffect(
    React.useCallback(() => {
      void loadFavoriteShopIds();
      void loadRealCustomerNotifications();
      if (viewMode === 'home' && itemCount === 0 && deliveryMode === 'pickup') {
        setDeliveryMode('delivery');
      }
      if (itemCount === 0 && orderScheduleMode === 'scheduled') {
        setOrderSchedule('now', null);
      }
    }, [
      loadFavoriteShopIds,
      loadRealCustomerNotifications,
      viewMode,
      itemCount,
      deliveryMode,
      setDeliveryMode,
      orderScheduleMode,
      setOrderSchedule,
    ])
  );

  // Subscribe to live Supabase & in-app real-time notifications
  useEffect(() => {
    void loadRealCustomerNotifications();
    const uid = Number(profile?.id || 0);
    const unsubDbNotifs =
      Number.isFinite(uid) && uid > 0
        ? subscribeToUserNotifications(
            uid,
            () => {
              void loadRealCustomerNotifications(true);
            },
            { skipLocalNotification: true }
          )
        : () => {};

    const unsubCustomerNotification = CustomerNotificationService.subscribe((toast: CustomerToastPayload) => {
      const incoming: CustomerNotificationItem = {
        id: toast.id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        title: toast.title,
        message: toast.message,
        time: tr('เมื่อสักครู่', 'Just now'),
        type: 'order',
        is_read: false,
        orderId: toast.orderId,
      };
      setNotifications((prev) => [incoming, ...prev.filter((item) => item.id !== incoming.id)]);
    });

    const handleWebToast = (evt: any) => {
      const detail: CustomerToastPayload = evt?.detail;
      if (!detail) return;
      const incoming: CustomerNotificationItem = {
        id: detail.id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        title: detail.title,
        message: detail.message,
        time: tr('เมื่อสักครู่', 'Just now'),
        type: 'order',
        is_read: false,
        orderId: detail.orderId,
      };
      setNotifications((prev) => [incoming, ...prev.filter((item) => item.id !== incoming.id)]);
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('dumri_customer_toast', handleWebToast);
    }

    return () => {
      unsubDbNotifs();
      unsubCustomerNotification();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('dumri_customer_toast', handleWebToast);
      }
    };
  }, [profile?.id, loadRealCustomerNotifications]);

  const visibleNotifications = notifications.filter((n) => n.id !== 'notif_mart');
  const unreadNotifsCount = visibleNotifications.filter((n) => !n.is_read).length;

  const markAllAsRead = async () => {
    const updated = notifications.map((n) => ({ ...n, is_read: true }));
    setNotifications(updated);
    const uid = Number(profile?.id || 0);
    if (Number.isFinite(uid) && uid > 0) {
      await markUserNotificationsRead(uid);
    }
  };

  const handleTapNotification = async (item: CustomerNotificationItem) => {
    const updated = notifications.map((n) => (n.id === item.id ? { ...n, is_read: true } : n));
    setNotifications(updated);
    const uid = Number(profile?.id || 0);
    if (Number.isFinite(uid) && uid > 0) {
      await markSingleUserNotificationRead(uid, item.id);
    }

    const payload: Record<string, any> = {
      ...(item.data || {}),
      type: item.data?.type || item.rawType || item.type,
      ...(item.orderId ? { order_id: item.data?.order_id ?? item.data?.orderId ?? item.orderId } : {}),
    };
    const tag = String(payload.event || payload.type || payload.client_type || '').toLowerCase();
    const hasDeepLinkTarget =
      Boolean(
        payload.order_id ||
          payload.orderId ||
          payload.laundry_order_id ||
          payload.laundryOrderId ||
          payload.incident_id ||
          payload.incidentId
      ) ||
      item.type === 'order' ||
      tag.includes('chat') ||
      tag.includes('laundry') ||
      tag.includes('sos');

    setNotifModalVisible(false);
    if (hasDeepLinkTarget) {
      const targetRoute = resolveCustomerNotificationRoute(payload);
      router.push(targetRoute as any);
    }
  };

  const clearAllNotifications = async () => {
    await markAllAsRead();
    setNotifications([]);
  };

  const loadLiveMerchantsAndOrders = async (force = false) => {
    const activeStatuses = [
      'placed',
      'pending_payment',
      'merchant_accepted',
      'preparing',
      'ready_for_pickup',
      'rider_assigned',
      'picked_up',
      'delivering',
    ];
    const requestedCustomerId = Number(profile?.id || 0);

    if (!force) {
      const pendingPreload = HomePreloadService.getInFlightCustomerPreload();
      if (pendingPreload) {
        await pendingPreload.catch(() => {});
      }
      const freshPreloaded = HomePreloadService.getCachedCustomerRestaurantsSync();
      if (freshPreloaded !== null && HomePreloadService.isCustomerCatalogFresh(8000)) {
        cachedHomeRestaurants = freshPreloaded;
        setRestaurants(freshPreloaded);
        const preFavs = HomePreloadService.getCachedFavoriteShopIdsSync();
        if (preFavs) {
          cachedFavoriteShopIds = new Set(preFavs);
          setFavoriteShopIds(new Set(preFavs));
        }
        const preOrder = HomePreloadService.getCachedCustomerActiveOrderSync(requestedCustomerId);
        if (preOrder.found && latestCustomerIdRef.current === requestedCustomerId) {
          cachedHomeActiveOrderByCustomer = {
            customerId: requestedCustomerId,
            order: preOrder.order,
          };
          setActiveOngoingOrder(preOrder.order);
        }
        setMerchantsLoading(false);
        return;
      }
    }

    // Run active-order lookup, public merchants RPC, and promotions map in parallel
    const activeOrderPromise = (async (): Promise<any | null> => {
      if (!requestedCustomerId) return null;
      try {
        const { data: liveOrders, error: liveOrdersError } = await supabase
          .from('orders')
          .select('id, order_no, status, service_type, vehicle_type, delivery_mode, pickup_address, drop_address, total_amount, placed_at')
          .eq('customer_id', requestedCustomerId)
          .in('status', activeStatuses)
          .order('placed_at', { ascending: false })
          .limit(1);

        if (liveOrdersError) {
          const orders = await DemoStore.getOrders();
          const active = orders.find(
            (o) => Number(o.customer_id) === requestedCustomerId && activeStatuses.includes(o.status)
          );
          return active || null;
        }
        if (Array.isArray(liveOrders) && liveOrders.length > 0) {
          const ord = liveOrders[0];
          return {
            ...ord,
            order_type: ord.service_type || 'food',
            shop_name: ord.pickup_address || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant'),
          };
        }
        return null;
      } catch {
        return null;
      }
    })();

    const [resolvedActiveOrder, merchantsRes, promosMap] = await Promise.all([
      activeOrderPromise,
      supabase.rpc('fn_list_public_merchants', {
        p_limit: 50,
        p_only_open: false,
      }),
      PromotionService.getAllActivePromotionsMap().catch(
        () => ({} as Record<number, StorePromotion[]>)
      ),
    ]);

    if (latestCustomerIdRef.current === requestedCustomerId) {
      if (requestedCustomerId > 0) {
        cachedHomeActiveOrderByCustomer = {
          customerId: requestedCustomerId,
          order: resolvedActiveOrder,
        };
        HomePreloadService.setCachedCustomerActiveOrderSync(
          requestedCustomerId,
          resolvedActiveOrder
        );
      }
      setActiveOngoingOrder(resolvedActiveOrder);
    }

    // Build verified public merchant cards via RLS-safe RPC `fn_list_public_merchants`
    const liveMerchants: RestaurantCardItem[] = [];
    let merchantsFetchSucceeded = false;
    try {
      const { data, error } = merchantsRes;
      if (!error && Array.isArray(data)) {
        merchantsFetchSucceeded = true;
        if (data.length > 0) {
          MerchantProfileService.primePublicMerchantCache(data);
        }
        for (const m of data) {
          if (!m || !m.shop_name || m.shop_name === '[ร้านค้าถูกลบแล้ว]') continue;
          const uid = Number(m.user_id);
          if (!Number.isFinite(uid) || uid <= 0) continue;
          const exists = liveMerchants.some((item) => item.numericId === uid);
          if (exists) continue;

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
      }
    } catch (e) {
      console.warn('fn_list_public_merchants load warning:', e);
    }

    if (merchantsFetchSucceeded) {
      cachedHomeRestaurants = liveMerchants;
      HomePreloadService.setCachedCustomerRestaurantsSync(liveMerchants);
      setRestaurants(liveMerchants);
    }
    setMerchantsLoading(false);
  };

  useEffect(() => {
    void loadLiveMerchantsAndOrders(false);
    const unsub = DemoStore.subscribeOrders(() => {
      void loadLiveMerchantsAndOrders(true);
    });
    const unsubSettings = PlatformSettingsService.subscribe(() => {
      setSettingsVersion((v) => v + 1);
    });
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void loadLiveMerchantsAndOrders(true);
      }
    });
    return () => {
      unsub();
      unsubSettings();
      appStateSub.remove();
    };
  }, [profile?.id]);

  const onRefresh = () => {
    setRefreshing(true);
    Promise.all([refreshLocation(), loadLiveMerchantsAndOrders(true), loadFavoriteShopIds(true)]).finally(() =>
      setRefreshing(false)
    );
  };

  const currentCoords = coords || LAUNCH_HUB_COORDINATES.siThat;

  const computedRestaurants = restaurants.map((shop) => {
    const sCoords =
      typeof shop.lat === 'number' && typeof shop.lng === 'number'
        ? { lat: shop.lat, lng: shop.lng }
        : LAUNCH_HUB_COORDINATES.siThat;
    const distQuote = resolveFoodDeliveryDistanceAndFee(sCoords, currentCoords, deliveryMode);
    const localizedRank = computeShopRankingScore(
      {
        isOpen: shop.isOpen,
        distanceKm: distQuote.distanceKm,
        ratingAvg: shop.ratingAvg ?? 0,
        reviewCount: shop.reviewCount,
        promotions: shop.promotions || [],
      },
      Date.now(),
      language
    );
    return {
      ...shop,
      promoBadge: localizedRank.bestPromoBadge || undefined,
      distanceKm: distQuote.distanceKm,
      deliveryFee: String(distQuote.realDeliveryFee),
      isOutOfRange: distQuote.isOutOfRange,
      outOfRangeMessage: distQuote.outOfRangeMessage,
      _settingsVersion: settingsVersion,
    };
  }).sort(compareRankedShops);

  const filteredRestaurants = computedRestaurants.filter((shop) => {
    const matchesCuisine =
      selectedCuisine === 'All' || shop.cuisineTag === selectedCuisine;

    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      shop.name.toLowerCase().includes(q) ||
      (shop.thaiName && shop.thaiName.toLowerCase().includes(q)) ||
      shop.category.toLowerCase().includes(q) ||
      shop.description.toLowerCase().includes(q) ||
      (shop.addressText && shop.addressText.toLowerCase().includes(q));

    if (activeFilterChip === 'favorites') {
      return matchesCuisine && matchesSearch && (favoriteShopIds.has(String(shop.id)) || favoriteShopIds.has(String(shop.numericId)));
    }
    if (activeFilterChip === 'open') {
      return matchesCuisine && matchesSearch && shop.isOpen;
    }
    if (activeFilterChip === 'fast') {
      return matchesCuisine && matchesSearch && parseInt(shop.prepTime, 10) <= 25;
    }
    if (activeFilterChip === 'near') {
      return matchesCuisine && matchesSearch && shop.distanceKm <= 2.5;
    }
    if (activeFilterChip === 'rating') {
      return matchesCuisine && matchesSearch && shop.reviewCount > 0 && parseFloat(shop.rating) >= 4.5;
    }
    return matchesCuisine && matchesSearch;
  });

  const {
    openShops: openFilteredShops,
    closedShops: closedFilteredShops,
    homeHighlightShops,
  } = splitOpenAndClosedShops(filteredRestaurants);

  /* ==================== FOOD CATEGORY SUB-VIEW ==================== */
  if (viewMode === 'food') {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={styles.foodSubHeader}>
          <TouchableOpacity
            style={styles.headerCircleBtn}
            onPress={() => {
              if (itemCount === 0 && deliveryMode === 'pickup') {
                setDeliveryMode('delivery');
              }
              setViewMode('home');
              setSelectedCuisine('All');
            }}
            activeOpacity={0.75}
          >
            <CleanLineIcon name="arrow-left" size={22} color="#111827" />
          </TouchableOpacity>

          <Text style={styles.foodSubHeaderTitle}>{tr('สั่งอาหาร', 'Order Food')}</Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <ScreenGuideHelpButton app="customer" topic="customer_home" compact />
            <SosHeaderButton />
            <AnimatedHeartLikeButton
              active={activeFilterChip === 'favorites'}
              size={21}
              inactiveColor="#111827"
              activeColor="#DC2626"
              containerStyle={[
                styles.headerCircleBtn,
                activeFilterChip === 'favorites' && {
                  backgroundColor: '#FEE2E2',
                  borderColor: '#EF4444',
                },
              ]}
              onPress={() => {
                void loadFavoriteShopIds(true);
                setActiveFilterChip((prev) => (prev === 'favorites' ? 'all' : 'favorites'));
              }}
              accessibilityLabel={tr('ร้านโปรดของฉัน', 'My favorite shops')}
            />
          </View>
        </View>

        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F5B800" />}
        >
          {/* Search Bar */}
          <View style={styles.searchBarContainer}>
            <View style={{ marginRight: 10 }}>
              <CleanLineIcon name="search" size={18} color="#6B7280" />
            </View>
            <TextInput
              style={styles.searchInput}
              placeholder={tr('ค้นหาร้านอาหาร ของสด ของชำ หรือวัสดุอุปกรณ์...', 'Search food, fresh produce, groceries or hardware...')}
              placeholderTextColor="#9CA3AF"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Text style={styles.clearSearchText}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Grab-style Delivery vs Pick-up Mode Switcher (Select Restaurant Screen) */}
          <View style={styles.deliveryModeToggleRow}>
            <TouchableOpacity
              style={[styles.deliveryModeBtn, deliveryMode === 'delivery' && styles.deliveryModeBtnActive]}
              onPress={() => setDeliveryMode('delivery')}
              activeOpacity={0.85}
            >
              <Text style={[styles.deliveryModeBtnText, deliveryMode === 'delivery' && styles.deliveryModeBtnTextActive]}>
                {tr('🛵 เดลิเวอรี', '🛵 Delivery')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.deliveryModeBtn, deliveryMode === 'pickup' && styles.deliveryModeBtnActive]}
              onPress={() => setDeliveryMode('pickup')}
              activeOpacity={0.85}
            >
              <Text style={[styles.deliveryModeBtnText, deliveryMode === 'pickup' && styles.deliveryModeBtnTextActive]}>
                {tr('🛍️ รับเองที่ร้าน (Pick-up)', '🛍️ Self Pick-up')}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Compact Store & Food Category Dropdown (Rule #53: >= 5 options) */}
          <View style={{ marginBottom: 12 }}>
            <CompactSelectDropdown
              label={tr('หมวดหมู่ร้านค้า & อาหาร', 'Store & Food Category')}
              title={tr('เลือกหมวดหมู่ร้านค้า', 'Select Store Category')}
              value={selectedCuisine}
              options={CUSTOMER_SHOP_CATEGORY_FILTERS.map((cat) => ({
                value: cat.id,
                label: language === 'en' ? cat.labelEn : cat.labelTh,
              }))}
              onSelect={(val) => setSelectedCuisine(val as StoreCategoryFilterId)}
            />
          </View>

          {/* Compact Restaurant Filter Dropdown (Rule #53: >= 5 options) */}
          <View style={{ marginBottom: 14 }}>
            <CompactSelectDropdown
              label={tr('ตัวกรองร้านค้า', 'Filter Restaurants')}
              title={tr('เลือกตัวกรองร้านอาหาร', 'Filter Restaurants')}
              value={activeFilterChip}
              options={[
                { value: 'all', label: tr('ร้านอาหารทั้งหมด', 'All Restaurants') },
                { value: 'open', label: tr('🟢 เปิดอยู่ตอนนี้', '🟢 Open Now') },
                {
                  value: 'favorites',
                  label: tr(
                    `❤️ ร้านโปรดของฉัน (${favoriteShopIds.size})`,
                    `❤️ My Favorites (${favoriteShopIds.size})`
                  ),
                },
                { value: 'fast', label: tr('⚡ ทำเร็ว (≤25 นาที)', '⚡ Fast Prep (≤25 min)') },
                { value: 'near', label: tr('📍 ใกล้ฉัน (≤2.5 กม.)', '📍 Nearby (≤2.5 km)') },
                { value: 'rating', label: tr('⭐ คะแนน 4.5+ ดาว', '⭐ Rated 4.5+') },
              ]}
              onSelect={(val) =>
                setActiveFilterChip(
                  val as 'all' | 'open' | 'fast' | 'near' | 'rating' | 'favorites'
                )
              }
            />
          </View>

          {/* Restaurant List or Clean Empty State */}
          {merchantsLoading && filteredRestaurants.length === 0 ? (
            <View style={styles.cleanEmptyStoreCard}>
              <ActivityIndicator size="small" color="#EAB308" style={{ marginBottom: 10 }} />
              <Text style={styles.cleanEmptyStoreTitle}>
                {tr('กำลังโหลดร้านค้าใกล้คุณ...', 'Loading nearby stores...')}
              </Text>
              <Text style={styles.cleanEmptyStoreSub}>
                {tr('รอสักครู่ ระบบกำลังดึงร้านที่เปิดให้บริการล่าสุด', 'Fetching the latest open restaurants near you.')}
              </Text>
            </View>
          ) : filteredRestaurants.length === 0 ? (
            <View style={styles.cleanEmptyStoreCard}>
              <View style={styles.cleanEmptyStoreIconBox}>
                <Text style={{ fontSize: 36 }}>🍽️</Text>
              </View>
              <Text style={styles.cleanEmptyStoreTitle}>
                {searchQuery
                  ? tr(`ไม่พบร้านหรือเมนู "${searchQuery}"`, `No stores or dishes matching "${searchQuery}"`)
                  : tr('ยังไม่มีร้านค้าในตัวกรองนี้', 'No restaurants match this filter')}
              </Text>
              <Text style={styles.cleanEmptyStoreSub}>
                {searchQuery
                  ? tr(
                      'ลองค้นหาด้วยคำอื่น หรือกดล้างคำค้นหาเพื่อดูร้านอาหารทั้งหมดในพื้นที่',
                      'Try a different search term or clear filters to see all nearby restaurants.'
                    )
                  : tr(
                      'เลือกร้านอาหารใกล้คุณ หรือสมัครเปิดร้านอาหารกับเรา',
                      'Browse restaurants near you or register your restaurant on Dumri.'
                    )}
              </Text>
              {(Boolean(searchQuery) || selectedCuisine !== 'All' || activeFilterChip !== 'all') && (
                <TouchableOpacity
                  style={{
                    marginTop: 10,
                    marginBottom: 10,
                    paddingVertical: 10,
                    paddingHorizontal: 20,
                    backgroundColor: '#FEF08A',
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: '#FACC15',
                  }}
                  onPress={() => {
                    setSearchQuery('');
                    setSelectedCuisine('All');
                    setActiveFilterChip('all');
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={{ color: '#854D0E', fontWeight: '800', fontSize: 13.5 }}>
                    {tr('✕ ล้างคำค้นหาและตัวกรอง', '✕ Clear search & filters')}
                  </Text>
                </TouchableOpacity>
              )}
              {!isSingleRoleApp && (
                <TouchableOpacity
                  style={styles.openShopNowBtn}
                  onPress={() => router.push('/(auth)/merchant-register')}
                  activeOpacity={0.88}
                >
                  <Text style={styles.openShopNowBtnText}>
                    {tr('＋ สมัครเปิดร้านค้ากับ DUMRI', '＋ Become a DUMRI Merchant')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <>
              {/* Popular Restaurants Horizontal Cards */}
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>{tr('ร้านยอดนิยม', 'Popular')}</Text>
                <TouchableOpacity onPress={() => setSelectedCuisine('All')}>
                  <Text style={styles.seeAllText}>{tr('ดูทั้งหมด ›', 'See all ›')}</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalCardsRow}
              >
                {homeHighlightShops.slice(0, 4).map((shop) => (
                  <TouchableOpacity
                    key={`pop-${shop.id}`}
                    style={[styles.popularLargeCard, !shop.isOpen && { opacity: 0.65 }]}
                    onPress={() => router.push(`/shop?id=${shop.id}`)}
                    activeOpacity={0.88}
                  >
                    <View style={styles.popularLargeImgWrap}>
                      <SafeRemoteImage
                        uri={shop.image}
                        style={styles.popularLargeImg}
                        fallbackEmoji="🍽️"
                        fallbackEmojiSize={34}
                      />
                      {shop.isOpen && shop.promoBadge ? (
                        <View style={styles.discountBadge}>
                          <Text style={styles.discountBadgeText}>{shop.promoBadge}</Text>
                        </View>
                      ) : null}
                      {!shop.isOpen ? (
                        <View style={styles.closedCoverOverlay}>
                          <View style={styles.closedStampPill}>
                            <Text style={styles.closedStampText}>{tr('ปิด', 'Closed')}</Text>
                          </View>
                        </View>
                      ) : null}
                      {shop.isOpen ? (
                        <View style={styles.topRatedOverlayPill}>
                          <Text style={styles.topRatedOverlayText}>
                            {tr('★ ร้านยอดนิยม', '★ Popular')}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <View style={styles.popularLargeBody}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 4 }}>
                        <Text style={[styles.popularCardTitle, { flex: 1, marginBottom: 0 }]} numberOfLines={1}>
                          {shop.name}
                        </Text>
                        {!shop.isOpen ? (
                          <View style={styles.closedInlinePill}>
                            <Text style={styles.closedInlineText}>{tr('ปิด', 'Closed')}</Text>
                          </View>
                        ) : null}
                      </View>
                      <View style={styles.ratingMetaRow}>
                        <Text style={styles.starIcon}>★</Text>
                        <Text style={styles.ratingBoldText}>
                          {shop.rating === 'ใหม่' ? tr('ใหม่', 'New') : shop.rating}
                        </Text>
                        <Text style={styles.reviewCountText}>
                          ({shop.reviewCount > 0 ? tr(`${shop.reviewCount} รีวิว`, `${shop.reviewCount} reviews`) : tr('ร้านใหม่', 'New store')})
                        </Text>
                      </View>
                      <Text style={styles.timeFeeMetaText}>
                        🕒 {language === 'en' ? shop.prepTime.replace('นาที', 'min') : shop.prepTime}
                      </Text>
                      <View style={styles.distanceFeePill}>
                        <Text style={styles.distanceFeePillText} numberOfLines={1}>
                          {deliveryMode === 'pickup'
                            ? tr(`📍 ${shop.distanceKm} กม. • รับเอง ฟรี ฿0`, `📍 ${shop.distanceKm} km • Pick-up Free ฿0`)
                            : tr(`📍 ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`, `📍 ${shop.distanceKm} km • Fee ฿${shop.deliveryFee}`)}
                        </Text>
                      </View>
                      {shop.isOutOfRange && (
                        <View style={{ marginTop: 4, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                          <Text style={{ fontSize: 10.5, color: '#B91C1C', ...makeFontStyle('800') }} numberOfLines={1}>
                            {tr('⚠️ อยู่นอกพื้นที่ส่ง (เกิน 25 กม.)', '⚠️ Out of range (> 25 km)')}
                          </Text>
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Nearby You Vertical List */}
              <View style={[styles.sectionHeaderRow, { marginTop: 22 }]}>
                <Text style={styles.sectionTitle}>{tr('ร้านอาหารใกล้คุณ', 'Nearby Restaurants')}</Text>
                <TouchableOpacity onPress={() => setSelectedCuisine('All')}>
                  <Text style={styles.seeAllText}>{tr('ดูทั้งหมด ›', 'See all ›')}</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.verticalListContainer}>
                {[
                  ...openFilteredShops.map((s) => ({ kind: 'shop' as const, shop: s })),
                  ...(closedFilteredShops.length > 0
                    ? [
                        { kind: 'closed-header' as const, count: closedFilteredShops.length },
                        ...closedFilteredShops.map((s) => ({ kind: 'shop' as const, shop: s })),
                      ]
                    : []),
                ].map((entry) => {
                  if (entry.kind === 'closed-header') {
                    return (
                      <View
                        key="closed-divider"
                        style={{
                          paddingVertical: 8,
                          paddingHorizontal: 10,
                          borderRadius: 10,
                          backgroundColor: '#F1F5F9',
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                          marginTop: 6,
                        }}
                      >
                        <Text style={{ fontSize: 12.5, color: '#475569', ...makeFontStyle('800') }}>
                          {tr(
                            `ร้านที่ปิดอยู่ขณะนี้ (${entry.count})`,
                            `Currently closed stores (${entry.count})`
                          )}
                        </Text>
                      </View>
                    );
                  }
                  const { shop } = entry;
                  return (
                    <TouchableOpacity
                      key={`list-${shop.id}`}
                      style={[styles.verticalRestaurantRow, !shop.isOpen && { opacity: 0.65 }]}
                      onPress={() => router.push(`/shop?id=${shop.id}`)}
                      activeOpacity={0.85}
                    >
                      <View style={{ position: 'relative', width: 78, height: 78, borderRadius: 14, overflow: 'hidden' }}>
                        <SafeRemoteImage
                          uri={shop.image}
                          style={styles.verticalRowThumb}
                          fallbackEmoji="🍽️"
                          fallbackEmojiSize={26}
                        />
                        {!shop.isOpen ? (
                          <View style={styles.closedCoverOverlay}>
                            <View style={[styles.closedStampPill, { paddingHorizontal: 8, paddingVertical: 2 }]}>
                              <Text style={[styles.closedStampText, { fontSize: 11 }]}>{tr('ปิด', 'Closed')}</Text>
                            </View>
                          </View>
                        ) : null}
                      </View>
                      <View style={styles.verticalRowInfo}>
                        <Text style={styles.verticalRowTitle} numberOfLines={1}>
                          {shop.name}
                        </Text>
                        <View style={styles.ratingMetaRow}>
                          <Text style={styles.starIcon}>★</Text>
                          <Text style={styles.ratingBoldText}>
                            {shop.rating === 'ใหม่' ? tr('ใหม่', 'New') : shop.rating}
                          </Text>
                          <Text style={styles.reviewCountText}>
                            ({shop.reviewCount > 0 ? tr(`${shop.reviewCount} รีวิว`, `${shop.reviewCount} reviews`) : tr('ร้านใหม่', 'New store')})
                          </Text>
                        </View>
                        <Text style={styles.timeFeeMetaText}>
                          🕒 {language === 'en' ? shop.prepTime.replace('นาที', 'min') : shop.prepTime}
                        </Text>
                        <View style={styles.distanceFeePill}>
                          <Text style={styles.distanceFeePillText} numberOfLines={1}>
                            {deliveryMode === 'pickup'
                              ? tr(`📍 ระยะห่าง ${shop.distanceKm} กม. • รับเอง ฟรี ฿0`, `📍 ${shop.distanceKm} km away • Pick-up Free ฿0`)
                              : tr(`📍 ระยะห่าง ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`, `📍 ${shop.distanceKm} km away • Fee ฿${shop.deliveryFee}`)}
                          </Text>
                        </View>
                        {shop.isOutOfRange && (
                          <View style={{ marginTop: 4, alignSelf: 'flex-start', backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 }}>
                            <Text style={{ fontSize: 10.5, color: '#B91C1C', ...makeFontStyle('800') }}>
                              {tr('⚠️ อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม.)', '⚠️ Out of store delivery range (> 25 km)')}
                            </Text>
                          </View>
                        )}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                          {shop.isOpen && shop.promoBadge && (
                            <View style={{ backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 }}>
                              <Text style={{ fontSize: 10.5, color: '#DC2626', ...makeFontStyle('800') }}>
                                {shop.promoBadge}
                              </Text>
                            </View>
                          )}
                          {shop.highlightTag && (
                            <View
                              style={[
                                styles.inlineHighlightPill,
                                { marginTop: 0 },
                                !shop.isOpen && styles.closedInlinePill,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.inlineHighlightText,
                                  !shop.isOpen && styles.closedInlineText,
                                ]}
                              >
                                {shop.isOpen
                                  ? tr('★ ร้านพาร์ทเนอร์', '★ Partner Store')
                                  : tr('ปิด', 'Closed')}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>
                      <CleanLineIcon name="chevron-right" size={18} color="#6B7280" />
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}
        </ScrollView>

        {/* Sticky Bottom Cart Bar in Food Sub-View when items are in cart */}
        {itemCount > 0 && (
          <View style={styles.floatingCartWrap}>
            <TouchableOpacity
              style={styles.floatingCartBar}
              onPress={() => router.push('/cart')}
              activeOpacity={0.9}
            >
              <View style={styles.floatingCartLeft}>
                <View style={styles.cartBadgeCircle}>
                  <Text style={styles.cartBadgeCount}>{itemCount}</Text>
                </View>
                <Text style={styles.floatingCartPrice}>฿{subtotal}</Text>
              </View>
              <View
                style={[
                  styles.viewCartPillBtn,
                  Platform.OS === 'web' &&
                    ({
                      backgroundImage:
                        'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
                    } as any),
                ]}
              >
                <Text style={styles.viewCartPillText}>{tr('ดูตะกร้าสินค้า', 'View Cart')}</Text>
              </View>
            </TouchableOpacity>
          </View>
        )}
      </SafeAreaView>
    );
  }

  /* ==================== MAIN HOME SCREEN ==================== */
  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      {/* Top Brand Wordmark & Bell Icon Bar */}
      <View style={styles.homeTopBar}>
        <DumriLogoWordmark size={36} />

        <View style={styles.topBarRightActions}>
          <ScreenGuideHelpButton app="customer" mode="hub" compact />
          <LanguageTogglePill compact />
          {/* Shopping Cart Button */}
          <TouchableOpacity
            style={styles.cartButton}
            onPress={() => router.push('/cart')}
            activeOpacity={0.75}
            accessibilityLabel={tr('ตะกร้าสินค้า', 'Shopping cart')}
          >
            {Platform.OS === 'web' ? (
              <svg width={25} height={25} viewBox="0 0 24 24" fill="none">
                <circle cx="8" cy="21" r="1.5" fill="#111827" />
                <circle cx="19" cy="21" r="1.5" fill="#111827" />
                <path
                  d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"
                  stroke="#111827"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <Text style={{ fontSize: 21 }}>🛒</Text>
            )}
            {itemCount > 0 && (
              <View style={styles.cartBadgeDot}>
                <Text style={styles.cartBadgeText}>{itemCount > 99 ? '99+' : itemCount}</Text>
              </View>
            )}
          </TouchableOpacity>

          {/* Top Bell Notification Icon */}
          <TouchableOpacity
            style={styles.bellButton}
            onPress={() => setNotifModalVisible(true)}
            activeOpacity={0.75}
            accessibilityLabel={tr('กล่องแจ้งเตือน', 'Notifications')}
          >
            <AnimatedBellBadge count={unreadNotifsCount} size={24} bellColor="#111827" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F5B800" />}
      >
        <SosHomeEmergencyBar />
        {/* Auto-Detected Real GPS Location Row + Interactive Google Maps Pin Check */}
        <View style={[styles.locationSelectorRow, { justifyContent: 'space-between', gap: 8 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
            <View style={{ marginRight: 6, flexShrink: 0 }}>
              <CleanLineIcon name="pin" size={18} color="#111827" />
            </View>
            <Text style={styles.locationCityText} numberOfLines={1}>
              {isLocatingPlaceholder(locationName)
                ? tr('กำลังจับพิกัดตำแหน่งปัจจุบัน...', 'Locating your current GPS...')
                : locationName}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setShowHomeMapPin(!showHomeMapPin)}
            style={{
              backgroundColor: '#FFFFFF',
              borderWidth: 1,
              borderColor: '#E5E2D9',
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 14,
              flexShrink: 0,
            }}
            activeOpacity={0.8}
          >
            <Text style={{ fontSize: 11.5, color: '#0A0A0A', ...makeFontStyle('700') }}>
              {showHomeMapPin ? tr('🗺️ ซ่อนแมพ', '🗺️ Hide map') : tr('🗺️ ดูแมพ / ขยับหมุด', '🗺️ Map / Pin')}
            </Text>
          </TouchableOpacity>
        </View>

        {showHomeMapPin && (
          <View style={{ marginBottom: 14 }}>
            <CustomerGoogleMapPinPicker
              lat={currentCoords.lat}
              lng={currentCoords.lng}
              addressLabel={locationName}
              height={205}
              onPinChange={({ lat, lng, addressText, isGpsRecenter }) => {
                if (isGpsRecenter) {
                  refreshLocation(true);
                } else {
                  setManualLocation(addressText, { lat, lng });
                }
              }}
            />
          </View>
        )}

        {/* Search Input Bar */}
        <View style={styles.searchBarContainer}>
          <View style={{ marginRight: 10 }}>
            <CleanLineIcon name="search" size={18} color="#6B7280" />
          </View>
          <TextInput
            style={styles.searchInput}
            placeholder={tr('ค้นหาร้านอาหาร ของสด ของชำ หรือวัสดุอุปกรณ์...', 'Search food, fresh produce, groceries or hardware...')}
            placeholderTextColor="#9CA3AF"
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={() => {
              if (searchQuery.trim().length > 0) {
                setViewMode('food');
              }
            }}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Text style={styles.clearSearchText}>✕</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Active Ongoing Order Shortcut Banner */}
        {activeOngoingOrder && activeOngoingOrder.id && (
          <TouchableOpacity
            style={[
              styles.liveOrderBanner,
              Platform.OS === 'web' && ({ cursor: 'pointer' } as any),
            ]}
            onPress={() => {
              router.push(`/order?id=${activeOngoingOrder.id}`);
            }}
            activeOpacity={0.88}
          >
            <View style={styles.liveOrderIconCircle} pointerEvents="none">
              <ServiceTileSvgIcon
                type={
                  activeOngoingOrder.delivery_mode === 'pickup'
                    ? 'food'
                    : getOrderDisplayMeta(activeOngoingOrder, language).vehicleTileType
                }
                size={24}
              />
            </View>
            <View style={{ flex: 1 }} pointerEvents="none">
              <Text style={styles.liveOrderBannerTitle}>
                {tr(
                  `ออเดอร์ #${activeOngoingOrder.order_no || activeOngoingOrder.id} • ติดตามสถานะสด`,
                  `Order #${activeOngoingOrder.order_no || activeOngoingOrder.id} • Live Tracking`
                )}
              </Text>
              <Text style={styles.liveOrderBannerSub} numberOfLines={1}>
                {activeOngoingOrder.shop_name || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant')} •{' '}
                {activeOngoingOrder.delivery_mode === 'pickup'
                  ? tr('รับเองที่ร้าน • แตะเพื่อดูสถานะอาหาร', 'Self Pick-up • Tap to view order status')
                  : tr('แตะเพื่อดูตำแหน่งไรเดอร์บนแมพ', 'Tap to view rider on map')}
              </Text>
            </View>
            <View style={styles.liveOrderTrackPill} pointerEvents="none">
              <Text style={styles.liveOrderTrackText}>{tr('ดูสถานะ ›', 'Track ›')}</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* Hero Promo Banner — Style 2 Obsidian Black × Style 1 Warm Gold CTA */}
        <TouchableOpacity
          style={[
            styles.heroBannerCard,
            Platform.OS === 'web' &&
              ({
                backgroundImage:
                  'linear-gradient(135deg, #0A0A0A 0%, #1C1B18 100%)',
              } as any),
          ]}
          onPress={() => setViewMode('food')}
          activeOpacity={0.92}
        >
          <View style={styles.heroBannerLeft}>
            <Text style={styles.heroBannerTitle}>
              {tr('อาหารอร่อยร้อนๆ\nส่งตรงถึงหน้าบ้านคุณ', 'Hot & delicious food\ndelivered to your door')}
            </Text>
            <Text style={styles.heroBannerSubtitle}>{tr('ส่งไว • สดใหม่ • พร้อมเสิร์ฟ', 'Fast • Fresh • Fair Prices')}</Text>
            <View style={styles.heroOrderNowBtn}>
              <Text style={styles.heroOrderNowText}>{tr('สั่งเลยตอนนี้  ›', 'Order now  ›')}</Text>
            </View>
          </View>
          <View style={styles.heroBannerRight}>
            <HeroFood3DFloatingDishes />
          </View>
        </TouchableOpacity>

        {/* 6 Custom Vector Service Tiles */}
        <View style={styles.servicesRow}>
          <TouchableOpacity
            style={styles.serviceItem}
            onPress={() => setViewMode('food')}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.serviceIconTile,
                styles.serviceIconTileActive,
                Platform.OS === 'web' &&
                  ({
                    backgroundImage: 'radial-gradient(circle, #F5B800 10%, #FDE047 95%)',
                  } as any),
              ]}
            >
              <ServiceTileSvgIcon type="food" size={28} />
            </View>
            <Text style={[styles.serviceLabel, styles.serviceLabelActive]} numberOfLines={1}>
              {tr('สั่งอาหาร', 'Food')}
            </Text>
            <View style={styles.serviceActiveBar} />
          </TouchableOpacity>

          {rideEnabled && (
            <TouchableOpacity
              style={styles.serviceItem}
              onPress={() => router.push('/ride')}
              activeOpacity={0.8}
            >
              <View style={styles.serviceIconTile}>
                <ServiceTileSvgIcon type="ride" size={30} />
              </View>
              <Text style={styles.serviceLabel} numberOfLines={1}>{tr('เรียกรถ', 'Transport')}</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.serviceItem}
            onPress={() => router.push('/ride?service=parcel')}
            activeOpacity={0.8}
          >
            <View style={styles.serviceIconTile}>
              <ServiceTileSvgIcon type="express" size={28} />
            </View>
            <Text style={styles.serviceLabel} numberOfLines={1}>{tr('ส่งพัสดุ', 'Express')}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.serviceItem}
            onPress={() => router.push('/laundry')}
            activeOpacity={0.8}
          >
            <View style={[styles.serviceIconTile, { backgroundColor: '#F0FDFA', borderColor: '#99F6E4' }]}>
              <ServiceTileSvgIcon type="laundry" size={28} />
            </View>
            <Text style={[styles.serviceLabel, { color: '#0F766E' }]} numberOfLines={1}>
              {tr('ซัก-อบผ้า', 'Laundry')}
            </Text>
          </TouchableOpacity>

          {communityEnabled && (
            <TouchableOpacity
              style={styles.serviceItem}
              onPress={() => router.push('/community' as any)}
              activeOpacity={0.8}
            >
              <View style={[styles.serviceIconTile, { backgroundColor: '#FEF9C3' }]}>
                <ServiceTileSvgIcon type="community" size={28} />
              </View>
              <Text style={styles.serviceLabel} numberOfLines={1}>{tr('บริการชุมชน', 'Community')}</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Popular Near You Section */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>
            {filteredRestaurants.length > 0 || merchantsLoading
              ? tr('ร้านยอดนิยมใกล้คุณ', 'Popular Near You')
              : tr('ร้านอาหารในพื้นที่', 'Local Restaurants')}
          </Text>
          {filteredRestaurants.length > 0 && (
            <TouchableOpacity onPress={() => setViewMode('food')} activeOpacity={0.7}>
              <Text style={styles.seeAllText}>{tr('ดูทั้งหมด  ›', 'See all  ›')}</Text>
            </TouchableOpacity>
          )}
        </View>

        {merchantsLoading && filteredRestaurants.length === 0 ? (
          <View style={styles.cleanEmptyStoreCard}>
            <ActivityIndicator size="small" color="#EAB308" style={{ marginBottom: 10 }} />
            <Text style={styles.cleanEmptyStoreTitle}>
              {tr('กำลังโหลดร้านค้าใกล้คุณ...', 'Loading nearby stores...')}
            </Text>
            <Text style={styles.cleanEmptyStoreSub}>
              {tr('รอสักครู่ ระบบกำลังดึงร้านที่เปิดให้บริการล่าสุด', 'Fetching the latest open restaurants near you.')}
            </Text>
          </View>
        ) : filteredRestaurants.length === 0 ? (
          <View style={styles.cleanEmptyStoreCard}>
            <View style={styles.cleanEmptyStoreIconBox}>
              <Text style={{ fontSize: 36 }}>🏪</Text>
            </View>
            <Text style={styles.cleanEmptyStoreTitle}>
              {searchQuery
                ? tr(`ไม่พบร้านหรือเมนู "${searchQuery}"`, `No stores or dishes matching "${searchQuery}"`)
                : tr('พร้อมต้อนรับร้านอาหารของคุณ', 'Ready to welcome local restaurants')}
            </Text>
            <Text style={styles.cleanEmptyStoreSub}>
              {searchQuery
                ? tr(
                    'ลองค้นหาด้วยชื่ออื่น หรือกดล้างคำค้นหาเพื่อดูร้านอาหารทั้งหมด',
                    'Try another keyword or clear search to browse all stores.'
                  )
                : tr(
                    'ยังไม่มีร้านอาหารเปิดให้บริการในพื้นที่นี้ในขณะนี้ หากคุณเป็นเจ้าของร้านสามารถสมัครเปิดร้านได้ทันที',
                    'No restaurants are open in this area yet. If you own a restaurant, register anytime.'
                  )}
            </Text>
            {Boolean(searchQuery) && (
              <TouchableOpacity
                style={{
                  marginTop: 10,
                  marginBottom: 10,
                  paddingVertical: 10,
                  paddingHorizontal: 20,
                  backgroundColor: '#FEF08A',
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: '#FACC15',
                }}
                onPress={() => setSearchQuery('')}
                activeOpacity={0.85}
              >
                <Text style={{ color: '#854D0E', fontWeight: '800', fontSize: 13.5 }}>
                  {tr('✕ ล้างคำค้นหา', '✕ Clear search')}
                </Text>
              </TouchableOpacity>
            )}
            {!isSingleRoleApp && (
              <TouchableOpacity
                style={styles.openShopNowBtn}
                onPress={() => router.push('/(auth)/merchant-register')}
                activeOpacity={0.88}
              >
                <Text style={styles.openShopNowBtnText}>
                  {tr('＋ สมัครเปิดร้านค้ากับ DUMRI', '＋ Become a DUMRI Merchant')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.horizontalCardsRow}
          >
            {homeHighlightShops.slice(0, 5).map((shop) => (
              <TouchableOpacity
                key={shop.id}
                style={[styles.restaurantCard, !shop.isOpen && { opacity: 0.65 }]}
                onPress={() => router.push(`/shop?id=${shop.id}`)}
                activeOpacity={0.88}
              >
                <View style={styles.cardImageWrap}>
                  <SafeRemoteImage
                    uri={shop.image}
                    style={styles.cardImage}
                    fallbackEmoji="🍽️"
                    fallbackEmojiSize={32}
                  />
                  {shop.isOpen && shop.promoBadge && (
                    <View style={styles.discountBadge}>
                      <Text style={styles.discountBadgeText}>{shop.promoBadge}</Text>
                    </View>
                  )}
                  {!shop.isOpen && (
                    <View style={styles.closedCoverOverlay}>
                      <View style={styles.closedStampPill}>
                        <Text style={styles.closedStampText}>{tr('ปิด', 'Closed')}</Text>
                      </View>
                    </View>
                  )}
                </View>
                <View style={styles.cardInfoBody}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 4 }}>
                    <Text style={[styles.cardShopTitle, { flex: 1, marginBottom: 0 }]} numberOfLines={1}>
                      {shop.name}
                    </Text>
                    {!shop.isOpen && (
                      <View style={styles.closedInlinePill}>
                        <Text style={styles.closedInlineText}>{tr('ปิด', 'Closed')}</Text>
                      </View>
                    )}
                  </View>
                  <View style={styles.ratingMetaRow}>
                    <Text style={styles.starIcon}>★</Text>
                    <Text style={styles.ratingBoldText}>
                      {shop.rating === 'ใหม่' ? tr('ใหม่', 'New') : shop.rating}
                    </Text>
                    <Text style={styles.reviewCountText}>
                      ({shop.reviewCount > 0 ? tr(`${shop.reviewCount} รีวิว`, `${shop.reviewCount} reviews`) : tr('ร้านใหม่', 'New store')})
                    </Text>
                  </View>
                  <View style={styles.timeFeeRow}>
                    <View style={{ marginRight: 4 }}>
                      <CleanLineIcon name="clock" size={12} color="#6B7280" />
                    </View>
                    <Text style={styles.timeFeeMetaText}>
                      {language === 'en' ? shop.prepTime.replace('นาที', 'min') : shop.prepTime}
                    </Text>
                  </View>
                  <View style={styles.distanceFeePill}>
                    <Text style={styles.distanceFeePillText} numberOfLines={1}>
                      {deliveryMode === 'pickup'
                        ? tr(`📍 ${shop.distanceKm} กม. • รับเอง ฿0`, `📍 ${shop.distanceKm} km • Pick-up ฿0`)
                        : tr(`📍 ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`, `📍 ${shop.distanceKm} km • Fee ฿${shop.deliveryFee}`)}
                    </Text>
                  </View>
                  {shop.isOutOfRange && (
                    <View style={{ marginTop: 4, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                      <Text style={{ fontSize: 10, color: '#B91C1C', ...makeFontStyle('800') }} numberOfLines={1}>
                        {tr('⚠️ นอกเขตส่ง (>25 กม.)', '⚠️ Out of range (>25 km)')}
                      </Text>
                    </View>
                  )}
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {filteredRestaurants.length > 0 && (
          <>
            {/* Promo Banner with Custom 3D Gift Box SVG */}
            <TouchableOpacity
              style={[
                styles.promoGiftBanner,
                Platform.OS === 'web' &&
                  ({
                    backgroundImage:
                      'linear-gradient(105deg, #FFFBEB 0%, #FEF3C7 55%, #FDE68A 100%)',
                    cursor: 'pointer',
                  } as any),
              ]}
              onPress={() => router.push('/promotions')}
              activeOpacity={0.88}
            >
              <View style={styles.promoGiftLeft}>
                <Text style={styles.promoGiftTitle}>
                  {tr('ร้านพาร์ทเนอร์ราคาจริงใกล้คุณ', 'Fair-price partner stores near you')}
                </Text>
                <Text style={styles.promoGiftSub}>
                  {tr('ราคาเท่าหน้าร้าน ไม่บวกเพิ่ม', 'Dine-in prices with zero markup')}
                </Text>
                <View style={styles.promoOrderPill}>
                  <Text style={styles.promoOrderPillText}>{tr('ดูรายละเอียด  ›', 'Learn more  ›')}</Text>
                </View>
              </View>
              <View style={styles.promoGiftRight}>
                <GiftBox3DSvg size={68} />
              </View>
            </TouchableOpacity>

            {/* Recommended for you Section */}
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>{tr('ร้านแนะนำสำหรับคุณ', 'Recommended for You')}</Text>
              <TouchableOpacity onPress={() => setViewMode('food')} activeOpacity={0.7}>
                <Text style={styles.seeAllText}>{tr('ดูทั้งหมด  ›', 'See all  ›')}</Text>
              </TouchableOpacity>
            </View>

            <View style={{ position: 'relative' }}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalCardsRow}
              >
                {homeHighlightShops.map((shop, idx) => (
                  <TouchableOpacity
                    key={`rec-${shop.id}-${idx}`}
                    style={[styles.restaurantCard, !shop.isOpen && { opacity: 0.65 }]}
                    onPress={() => router.push(`/shop?id=${shop.id}`)}
                    activeOpacity={0.88}
                  >
                    <View style={styles.cardImageWrap}>
                      {shop.image ? (
                        <Image source={{ uri: shop.image }} style={styles.cardImage} />
                      ) : (
                        <View style={[styles.cardImage, { backgroundColor: '#FEF9C3', alignItems: 'center', justifyContent: 'center' }]}>
                          <Text style={{ fontSize: 32 }}>🍽️</Text>
                        </View>
                      )}
                      {shop.isOpen && shop.promoBadge ? (
                        <View style={styles.discountBadge}>
                          <Text style={styles.discountBadgeText}>{shop.promoBadge}</Text>
                        </View>
                      ) : null}
                      {!shop.isOpen ? (
                        <View style={styles.closedCoverOverlay}>
                          <View style={styles.closedStampPill}>
                            <Text style={styles.closedStampText}>{tr('ปิด', 'Closed')}</Text>
                          </View>
                        </View>
                      ) : null}
                    </View>
                    <View style={styles.cardInfoBody}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 4 }}>
                        <Text style={[styles.cardShopTitle, { flex: 1, marginBottom: 0 }]} numberOfLines={1}>
                          {shop.name}
                        </Text>
                        {!shop.isOpen ? (
                          <View style={styles.closedInlinePill}>
                            <Text style={styles.closedInlineText}>{tr('ปิด', 'Closed')}</Text>
                          </View>
                        ) : null}
                      </View>
                      <View style={styles.ratingMetaRow}>
                        <Text style={styles.starIcon}>★</Text>
                        <Text style={styles.ratingBoldText}>
                          {shop.rating === 'ใหม่' ? tr('ใหม่', 'New') : shop.rating}
                        </Text>
                        <Text style={styles.reviewCountText}>
                          ({shop.reviewCount > 0 ? tr(`${shop.reviewCount} รีวิว`, `${shop.reviewCount} reviews`) : tr('ร้านใหม่', 'New store')})
                        </Text>
                      </View>
                      <View style={styles.timeFeeRow}>
                        <View style={{ marginRight: 4 }}>
                          <CleanLineIcon name="clock" size={12} color="#6B7280" />
                        </View>
                        <Text style={styles.timeFeeMetaText}>
                          {language === 'en' ? shop.prepTime.replace('นาที', 'min') : shop.prepTime}
                        </Text>
                      </View>
                      <View style={styles.distanceFeePill}>
                        <Text style={styles.distanceFeePillText} numberOfLines={1}>
                          {deliveryMode === 'pickup'
                            ? tr(`📍 ${shop.distanceKm} กม. • รับเอง ฿0`, `📍 ${shop.distanceKm} km • Pick-up ฿0`)
                            : tr(`📍 ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`, `📍 ${shop.distanceKm} km • Fee ฿${shop.deliveryFee}`)}
                        </Text>
                      </View>
                      {shop.isOutOfRange && (
                        <View style={{ marginTop: 4, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                          <Text style={{ fontSize: 10, color: '#B91C1C', ...makeFontStyle('800') }} numberOfLines={1}>
                            {tr('⚠️ นอกเขตส่ง (>25 กม.)', '⚠️ Out of range (>25 km)')}
                          </Text>
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <TouchableOpacity
                style={styles.floatingNextCircleBtn}
                onPress={() => setViewMode('food')}
                activeOpacity={0.85}
              >
                <CleanLineIcon name="chevron-right" size={20} color="#111827" />
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>

      {/* Sticky Bottom Cart Bar when items are in cart */}
      {itemCount > 0 && (
        <View style={styles.floatingCartWrap}>
          <TouchableOpacity
            style={styles.floatingCartBar}
            onPress={() => router.push('/cart')}
            activeOpacity={0.9}
          >
            <View style={styles.floatingCartLeft}>
              <View style={styles.cartBadgeCircle}>
                <Text style={styles.cartBadgeCount}>{itemCount}</Text>
              </View>
              <Text style={styles.floatingCartPrice}>฿{subtotal}</Text>
            </View>
            <View
              style={[
                styles.viewCartPillBtn,
                Platform.OS === 'web' &&
                  ({
                    backgroundImage: 'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
                  } as any),
              ]}
            >
              <Text style={styles.viewCartPillText}>{tr('ดูตะกร้าสินค้า', 'View Cart')}</Text>
            </View>
          </TouchableOpacity>
        </View>
      )}

      {/* Customer Notification Center Modal */}
      <Modal
        visible={notifModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setNotifModalVisible(false)}
      >
        <View style={styles.notifBackdrop}>
          <View style={styles.notifModalCard}>
            {/* Header */}
            <View style={styles.notifModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={styles.notifHeaderBellCircle}>
                  <Text style={{ fontSize: 18 }}>🔔</Text>
                </View>
                <View>
                  <Text style={styles.notifModalTitle}>{tr('การแจ้งเตือน', 'Notifications')}</Text>
                  <Text style={styles.notifModalSubtitle}>
                    {unreadNotifsCount > 0
                      ? tr(`มี ${unreadNotifsCount} ข้อความที่ยังไม่ได้อ่าน`, `${unreadNotifsCount} unread notifications`)
                      : tr('คุณอ่านการแจ้งเตือนครบทั้งหมดแล้ว', "You're all caught up!")}
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.notifCloseButton}
                onPress={() => setNotifModalVisible(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={styles.notifCloseIcon}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Action Bar (Mark all read / Clear) */}
            <View style={styles.notifActionBar}>
              {unreadNotifsCount > 0 ? (
                <TouchableOpacity
                  style={styles.markAllReadBtn}
                  onPress={markAllAsRead}
                  activeOpacity={0.75}
                >
                  <Text style={styles.markAllReadBtnText}>
                    {tr(`✓ อ่านทั้งหมด (${unreadNotifsCount})`, `✓ Mark all read (${unreadNotifsCount})`)}
                  </Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.allReadPill}>
                  <Text style={styles.allReadPillText}>
                    {tr('✓ อ่านหมดแล้ว (จุดแดงหายไปแล้ว)', '✓ All read')}
                  </Text>
                </View>
              )}

              {notifications.length > 0 && (
                <TouchableOpacity
                  style={styles.clearNotifsBtn}
                  onPress={clearAllNotifications}
                  activeOpacity={0.7}
                >
                  <Text style={styles.clearNotifsBtnText}>{tr('ล้างการแจ้งเตือน', 'Clear all')}</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Notifications List */}
            <ScrollView
              style={styles.notifScrollList}
              contentContainerStyle={styles.notifScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {notifications.length === 0 ? (
                <View style={styles.notifEmptyState}>
                  <Text style={{ fontSize: 36, marginBottom: 8 }}>🔕</Text>
                  <Text style={styles.notifEmptyTitle}>{tr('ไม่มีการแจ้งเตือนในขณะนี้', 'No notifications')}</Text>
                  <Text style={styles.notifEmptySub}>
                    {tr(
                      'เมื่อมีออเดอร์ใหม่ ข้อมูลคนขับ หรือโปรโมชั่น จะแสดงขึ้นที่นี่',
                      'Order updates, rider alerts, and news will appear here.'
                    )}
                  </Text>
                </View>
              ) : (
                visibleNotifications.map((item) => {
                  const localizedTitle =
                    item.id === 'notif_welcome'
                      ? tr('🎉 ยินดีต้อนรับสู่ Dumri Delivery!', '🎉 Welcome to Dumri Delivery!')
                      : item.id === 'notif_coin'
                        ? tr('🪙 เหรียญดำริ (Dumri Coin)', '🪙 DUMRI Coin Rewards')
                        : item.title;
                  const localizedMsg =
                    item.id === 'notif_welcome'
                      ? tr(
                          'สั่งอาหาร ของสด ของชำ หรือวัสดุอุปกรณ์ราคาเท่าหน้าร้านจริง ค่าส่งเริ่ม 15฿ (ส่งพัสดุเริ่ม 15฿) ใกล้บ้านคุณ',
                          'Order food, fresh produce, groceries or hardware at store prices. Delivery starts at ฿15 nearby.'
                        )
                      : item.id === 'notif_coin'
                        ? tr(
                            'ใช้เหรียญดำริเป็นส่วนลดค่าอาหาร/ค่าส่ง และรับสิทธิพิเศษสำหรับผู้ถือเหรียญ',
                            'Use DUMRI Coins for food & delivery discounts and member perks.'
                          )
                        : item.message;
                  const localizedTime =
                    item.time === 'วันนี้'
                      ? tr('วันนี้', 'Today')
                      : item.time === 'เมื่อสักครู่'
                        ? tr('เมื่อสักครู่', 'Just now')
                        : item.time === '1 ชั่วโมงที่แล้ว'
                          ? tr('1 ชั่วโมงที่แล้ว', '1 hr ago')
                          : item.time;
                  return (
                  <TouchableOpacity
                    key={item.id}
                    style={[
                      styles.notifItemCard,
                      !item.is_read && styles.notifItemCardUnread,
                    ]}
                    onPress={() => handleTapNotification(item)}
                    activeOpacity={0.8}
                  >
                    <View style={styles.notifItemIconWrap}>
                      <Text style={{ fontSize: 22 }}>
                        {item.type === 'order'
                          ? '🛵'
                          : item.type === 'coin'
                          ? '🪙'
                          : item.type === 'promo'
                          ? '🎁'
                          : '📢'}
                      </Text>
                    </View>
                    <View style={styles.notifItemBody}>
                      <View style={styles.notifItemTopRow}>
                        <Text
                          style={[
                            styles.notifItemTitle,
                            !item.is_read && styles.notifItemTitleUnread,
                          ]}
                          numberOfLines={1}
                        >
                          {localizedTitle}
                        </Text>
                        {!item.is_read && <View style={styles.unreadIndicatorDot} />}
                      </View>
                      <Text style={styles.notifItemMessage} numberOfLines={2}>
                        {localizedMsg}
                      </Text>
                      <View style={styles.notifItemFooter}>
                        <Text style={styles.notifItemTime}>{localizedTime}</Text>
                        {item.type === 'order' && (
                          <Text style={styles.notifItemActionHint}>{tr('แตะเพื่อดูออเดอร์ ›', 'Tap to track ›')}</Text>
                        )}
                      </View>
                    </View>
                  </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>

            {/* Footer Close */}
            <View style={[styles.notifModalFooter, { paddingBottom: sheetBottomPad }]}>
              <TouchableOpacity
                style={styles.notifModalCloseBtn}
                onPress={() => setNotifModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.notifModalCloseBtnText}>{tr('ปิดหน้าต่าง', 'Close')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  cleanEmptyStoreCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    marginVertical: 12,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 2px 10px rgba(10, 10, 10, 0.04)',
        } as any)
      : {
          elevation: 2,
        }),
  },
  cleanEmptyStoreIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FFF8E1',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  cleanEmptyStoreTitle: {
    fontSize: 16,
    color: '#0A0A0A',
    marginBottom: 6,
    ...makeFontStyle('700'),
    textAlign: 'center',
  },
  cleanEmptyStoreSub: {
    fontSize: 13,
    color: '#52524C',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
    maxWidth: 380,
  },
  openShopNowBtn: {
    backgroundColor: '#F5B800',
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 24,
  },
  openShopNowBtnText: {
    fontSize: 13,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  homeTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingTop: Platform.OS === 'web' ? 14 : 8,
    paddingBottom: 6,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E2D9',
  },
  topBarRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cartButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cartBadgeDot: {
    position: 'absolute',
    top: 4,
    right: 2,
    minWidth: 17,
    height: 17,
    borderRadius: 8.5,
    backgroundColor: '#F5B800',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  cartBadgeText: {
    color: '#0A0A0A',
    fontSize: 9.5,
    ...makeFontStyle('900'),
    lineHeight: 11,
  },
  bellButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bellRedDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  scrollArea: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  scrollContent: {
    paddingHorizontal: 15,
    paddingBottom: 116,
  },
  locationSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 12,
  },
  locationCityText: {
    fontSize: 15.5,
    color: '#0A0A0A',
    flex: 1,
    flexShrink: 1,
    ...makeFontStyle('700'),
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderRadius: 24,
    paddingHorizontal: 16,
    height: 46,
    marginBottom: 18,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0A0A0A',
    ...makeFontStyle('500'),
  },
  clearSearchText: {
    fontSize: 14,
    color: '#52524C',
    paddingHorizontal: 6,
  },
  deliveryModeToggleRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  deliveryModeBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E5E2D9',
  },
  deliveryModeBtnActive: {
    backgroundColor: '#F5B800',
    borderColor: '#D99B00',
  },
  deliveryModeBtnText: {
    fontSize: 13,
    color: '#52524C',
    ...makeFontStyle('700'),
  },
  deliveryModeBtnTextActive: {
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  liveOrderBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF8E1',
    borderWidth: 1.5,
    borderColor: '#F5B800',
    borderRadius: 16,
    padding: 12,
    marginBottom: 16,
    gap: 12,
  },
  liveOrderIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F5B800',
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveOrderBannerTitle: {
    fontSize: 14,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  liveOrderBannerSub: {
    fontSize: 12,
    color: '#52524C',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  liveOrderTrackPill: {
    backgroundColor: '#0A0A0A',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  liveOrderTrackText: {
    color: '#F5B800',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  heroBannerCard: {
    flexDirection: 'row',
    backgroundColor: '#0A0A0A',
    borderRadius: 22,
    paddingLeft: 18,
    paddingRight: 6,
    paddingVertical: 14,
    marginBottom: 22,
    overflow: 'hidden',
    alignItems: 'center',
    minHeight: 172,
    shadowColor: '#0A0A0A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 5,
  },
  heroBannerLeft: {
    flex: 1,
    minWidth: 0,
    zIndex: 2,
    paddingRight: 6,
  },
  heroBannerTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  heroBannerSubtitle: {
    fontSize: 12.5,
    color: '#D6D3D1',
    marginTop: 6,
    marginBottom: 14,
    ...makeFontStyle('600'),
  },
  heroOrderNowBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#F5B800',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  heroOrderNowText: {
    color: '#0A0A0A',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  heroBannerRight: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
    marginRight: 0,
    overflow: 'hidden',
  },
  servicesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  serviceItem: {
    alignItems: 'center',
    flex: 1,
  },
  serviceIconTile: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  serviceIconTileActive: {
    backgroundColor: '#F5B800',
    borderColor: '#F5B800',
    shadowColor: '#F5B800',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 3,
  },
  serviceLabel: {
    fontSize: 11.5,
    color: '#52524C',
    textAlign: 'center',
    ...makeFontStyle('600'),
  },
  serviceLabelActive: {
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  serviceSubRateText: {
    fontSize: 9.5,
    color: '#B45309',
    marginTop: 2,
    ...makeFontStyle('700'),
  },
  rateRulesBanner: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 20,
    marginTop: -6,
  },
  rateRulePill: {
    flex: 1,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  rateRuleTitle: {
    fontSize: 12.5,
    color: '#111827',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  rateRuleDesc: {
    fontSize: 11,
    color: '#92400E',
    ...makeFontStyle('700'),
  },
  serviceActiveBar: {
    width: 44,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: '#F5B800',
    marginTop: 5,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 19,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  seeAllText: {
    fontSize: 14,
    color: '#52524C',
    ...makeFontStyle('600'),
  },
  horizontalCardsRow: {
    paddingBottom: 8,
    gap: 14,
  },
  restaurantCard: {
    width: 168,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    overflow: 'hidden',
    shadowColor: '#0A0A0A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardImageWrap: {
    width: '100%',
    height: 112,
    position: 'relative',
    backgroundColor: '#F3F4F6',
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  discountBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: '#FACC15',
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 10,
  },
  discountBadgeText: {
    fontSize: 11.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  cardInfoBody: {
    padding: 10,
  },
  cardShopTitle: {
    fontSize: 15,
    color: '#111827',
    marginBottom: 4,
    ...makeFontStyle('800'),
  },
  ratingMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  starIcon: {
    fontSize: 13.5,
    color: '#FACC15',
    marginRight: 4,
  },
  ratingBoldText: {
    fontSize: 12.5,
    color: '#111827',
    marginRight: 3,
    ...makeFontStyle('700'),
  },
  reviewCountText: {
    fontSize: 12,
    color: '#6B7280',
    ...makeFontStyle('500'),
  },
  timeFeeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeFeeMetaText: {
    fontSize: 12,
    color: '#4B5563',
    ...makeFontStyle('500'),
  },
  distanceFeePill: {
    marginTop: 5,
    alignSelf: 'flex-start',
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  distanceFeePillText: {
    fontSize: 11.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  promoGiftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF9C3',
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 16,
    marginTop: 18,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#FEF08A',
  },
  promoGiftLeft: {
    flex: 1,
  },
  promoGiftTitle: {
    fontSize: 20,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  promoGiftSub: {
    fontSize: 13,
    color: '#374151',
    marginTop: 2,
    marginBottom: 10,
    ...makeFontStyle('500'),
  },
  promoOrderPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#18181B',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
  },
  promoOrderPillText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    ...makeFontStyle('700'),
  },
  promoGiftRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  floatingNextCircleBtn: {
    position: 'absolute',
    right: -4,
    top: -12,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 5,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  /* Food Sub-View Styles */
  foodSubHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
  },
  headerCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foodSubHeaderTitle: {
    fontSize: 19,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  cuisineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  cuisineItem: {
    alignItems: 'center',
    flex: 1,
  },
  cuisineCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  cuisineCircleActive: {
    backgroundColor: '#FACC15',
  },
  cuisineLabel: {
    fontSize: 12,
    color: '#4B5563',
    ...makeFontStyle('600'),
  },
  cuisineLabelActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  filterChipsScroll: {
    gap: 8,
    paddingBottom: 18,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  filterChipActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  filterChipText: {
    fontSize: 12.5,
    color: '#374151',
    ...makeFontStyle('600'),
  },
  filterChipTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  popularLargeCard: {
    width: 210,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  popularLargeImgWrap: {
    width: '100%',
    height: 135,
    position: 'relative',
  },
  popularLargeImg: {
    width: '100%',
    height: '100%',
  },
  topRatedOverlayPill: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: '#FACC15',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  topRatedOverlayText: {
    fontSize: 11,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  popularLargeBody: {
    padding: 12,
  },
  popularCardTitle: {
    fontSize: 16,
    color: '#111827',
    marginBottom: 4,
    ...makeFontStyle('800'),
  },
  verticalListContainer: {
    gap: 14,
  },
  verticalRestaurantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 10,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  verticalRowThumb: {
    width: 78,
    height: 78,
    borderRadius: 14,
    backgroundColor: '#F3F4F6',
  },
  verticalRowInfo: {
    flex: 1,
    marginLeft: 14,
  },
  verticalRowTitle: {
    fontSize: 15.5,
    color: '#111827',
    marginBottom: 3,
    ...makeFontStyle('800'),
  },
  inlineHighlightPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 8,
    marginTop: 5,
  },
  inlineHighlightText: {
    fontSize: 10.5,
    color: '#92400E',
    ...makeFontStyle('700'),
  },
  floatingCartWrap: {
    position: 'absolute',
    bottom: 14,
    left: 15,
    right: 15,
  },
  floatingCartBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 32,
    paddingVertical: 10,
    paddingHorizontal: 18,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 8,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  floatingCartLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cartBadgeCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBadgeCount: {
    color: '#FFFFFF',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  floatingCartPrice: {
    fontSize: 18,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  viewCartPillBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 26,
    paddingVertical: 12,
    borderRadius: 24,
  },
  viewCartPillText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 20,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  modalCloseIcon: {
    fontSize: 18,
    color: '#6B7280',
    padding: 4,
  },
  locationOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    marginBottom: 8,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  locationOptionRowActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  locationOptionText: {
    fontSize: 14,
    color: '#374151',
    ...makeFontStyle('600'),
  },
  locationOptionTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  detectGpsBtn: {
    marginTop: 8,
    backgroundColor: '#FACC15',
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
  },
  detectGpsBtnText: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('800'),
  },

  /* Notification Center Modal Styles */
  notifBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  notifModalCard: {
    width: '100%',
    maxWidth: 440,
    height: '78%',
    maxHeight: '85%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 10,
  },
  notifModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
    backgroundColor: '#FAFAFA',
  },
  notifHeaderBellCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifModalTitle: {
    fontSize: 17,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  notifModalSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 1,
    ...makeFontStyle('500'),
  },
  notifCloseButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifCloseIcon: {
    fontSize: 14,
    color: '#4B5563',
    ...makeFontStyle('700'),
  },
  notifActionBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  markAllReadBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  markAllReadBtnText: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  allReadPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  allReadPillText: {
    fontSize: 12,
    color: '#15803D',
    ...makeFontStyle('600'),
  },
  clearNotifsBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  clearNotifsBtnText: {
    fontSize: 12,
    color: '#94A3B8',
    ...makeFontStyle('500'),
  },
  notifScrollList: {
    flex: 1,
  },
  notifScrollContent: {
    padding: 16,
    gap: 10,
  },
  notifItemCard: {
    flexDirection: 'row',
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  notifItemCardUnread: {
    backgroundColor: '#FEFCE8',
    borderColor: '#FDE047',
  },
  notifItemIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  notifItemBody: {
    flex: 1,
  },
  notifItemTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  notifItemTitle: {
    fontSize: 14,
    color: '#334155',
    flex: 1,
    marginRight: 6,
    ...makeFontStyle('600'),
  },
  notifItemTitleUnread: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  unreadIndicatorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  notifItemMessage: {
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 18,
    ...makeFontStyle('400'),
  },
  notifItemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
  },
  notifItemTime: {
    fontSize: 11,
    color: '#94A3B8',
    ...makeFontStyle('400'),
  },
  notifItemActionHint: {
    fontSize: 11,
    color: '#D97706',
    ...makeFontStyle('600'),
  },
  notifEmptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
  },
  notifEmptyTitle: {
    fontSize: 16,
    color: '#1E293B',
    marginBottom: 4,
    ...makeFontStyle('700'),
  },
  notifEmptySub: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    paddingHorizontal: 20,
    ...makeFontStyle('400'),
  },
  notifModalFooter: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FAFAFA',
  },
  notifModalCloseBtn: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifModalCloseBtnText: {
    fontSize: 14,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  closedCoverOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closedStampPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderWidth: 1.5,
    borderColor: '#DC2626',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 3,
  },
  closedStampText: {
    fontSize: 13,
    color: '#DC2626',
    ...makeFontStyle('900'),
  },
  closedInlinePill: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  closedInlineText: {
    fontSize: 10.5,
    color: '#DC2626',
    ...makeFontStyle('800'),
  },
});
