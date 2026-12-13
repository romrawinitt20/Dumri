import React, { useEffect, useState } from 'react';
import {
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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { useCart } from '../../src/context/CartContext';
import { useUserLocation } from '../../src/utils/userLocation';
import { LAUNCH_HUB_COORDINATES, resolveFoodDeliveryDistanceAndFee } from '../../src/utils/pricing';
import { PlatformSettingsService } from '../../src/services/platformSettingsService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { DemoStore } from '../../src/services/demoStore';
import { CustomerNotificationService, CustomerToastPayload } from '../../src/services/customerNotificationService';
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
import { SosHeaderButton } from '../../src/components/SosHeaderButton';

interface RestaurantCardItem {
  id: string;
  numericId: number;
  name: string;
  thaiName?: string;
  category: string;
  cuisineTag: 'All' | 'Thai' | 'Japanese' | 'Pizza' | 'Dessert';
  description: string;
  addressText?: string;
  rating: string;
  reviewCount: number;
  reviewCountText: string;
  prepTime: string;
  distanceFallback: string;
  deliveryFeeFallback: string;
  promoBadge?: string;
  highlightTag?: string;
  isOpen: boolean;
  isVerified: boolean;
  zoneId?: number | null;
  image: string;
  lat?: number;
  lng?: number;
}

const SHOWCASE_RESTAURANTS: RestaurantCardItem[] = [];

const CUISINE_CATEGORIES: Array<{
  id: 'Thai' | 'Japanese' | 'Pizza' | 'Dessert' | 'All';
  label: string;
}> = [
  { id: 'Thai', label: 'อาหารไทย' },
  { id: 'Japanese', label: 'ญี่ปุ่น' },
  { id: 'Pizza', label: 'พิซซ่า' },
  { id: 'Dessert', label: 'ของหวาน' },
  { id: 'All', label: 'ทั้งหมด' },
];

export interface CustomerNotificationItem {
  id: string;
  title: string;
  message: string;
  time: string;
  type: 'order' | 'coin' | 'promo' | 'system';
  is_read: boolean;
  orderId?: number | string;
}

const DEFAULT_CUSTOMER_NOTIFICATIONS: CustomerNotificationItem[] = [
  {
    id: 'notif_welcome',
    title: '🎉 ยินดีต้อนรับสู่ Dumri Delivery!',
    message: 'สั่งอาหารราคาเท่าหน้าร้านจริง ค่าส่งอาหารเริ่ม 15฿ (ฝากซื้อของ/ส่งพัสดุเริ่ม 20฿) ใกล้บ้านคุณ',
    time: 'วันนี้',
    type: 'system',
    is_read: false,
  },
  {
    id: 'notif_coin',
    title: '🪙 เหรียญดำริ (Dumri Coin)',
    message: 'สะสมครบ 10 ออเดอร์ที่มียอดซื้อ 200฿ ขึ้นไป รับทันที 1 เหรียญดำริ แลกรับสิทธิพิเศษมากมาย',
    time: 'เมื่อสักครู่',
    type: 'coin',
    is_read: false,
  },
  {
    id: 'notif_mart',
    title: '🧺 บริการมาร์ท • ฝากซื้อของสดพร้อมให้บริการ',
    message: 'พิมพ์ค้นหาร้านค้าหรือปักหมุดจุดซื้อเองได้อิสระ ไรเดอร์ถ่ายรูปสินค้าจริงและป้าย QR ส่งตรงถึงมือคุณ',
    time: '1 ชั่วโมงที่แล้ว',
    type: 'system',
    is_read: false,
  },
];

function inferCuisineTag(
  category?: string,
  description?: string,
  name?: string
): 'All' | 'Thai' | 'Japanese' | 'Pizza' | 'Dessert' {
  const combined = `${category || ''} ${description || ''} ${name || ''}`.toLowerCase();
  if (/ญี่ปุ่น|ซูชิ|ราเมน|แซลมอน|japan/i.test(combined)) return 'Japanese';
  if (/พิซซ่า|pizza|เบอร์เกอร์|สปาเก็ตตี้|สเต็ก/i.test(combined)) return 'Pizza';
  if (/หวาน|ของหวาน|ชานม|ชาไข่มุก|กาแฟ|เบเกอรี่|เค้ก|ไอศกรีม|dessert|drink|cafe/i.test(combined)) return 'Dessert';
  return 'Thai';
}

export default function CustomerHomeScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { itemCount, subtotal, deliveryMode, setDeliveryMode } = useCart();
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
  const [showHomeMapPin, setShowHomeMapPin] = useState(true);

  const [viewMode, setViewMode] = useState<'home' | 'food'>('home');
  const [selectedCuisine, setSelectedCuisine] = useState<'All' | 'Thai' | 'Japanese' | 'Pizza' | 'Dessert'>('All');
  const [activeFilterChip, setActiveFilterChip] = useState<'all' | 'open' | 'fast' | 'near' | 'rating'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [activeOngoingOrder, setActiveOngoingOrder] = useState<any>(null);
  const [restaurants, setRestaurants] = useState<RestaurantCardItem[]>(SHOWCASE_RESTAURANTS);

  // Notifications State & Logic
  const [notifications, setNotifications] = useState<CustomerNotificationItem[]>([]);
  const [notifModalVisible, setNotifModalVisible] = useState(false);

  // Load saved notifications on mount
  useEffect(() => {
    const loadSavedNotifications = async () => {
      try {
        const raw = await AsyncStorage.getItem('dumri_customer_notifications_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setNotifications(parsed);
            return;
          }
        }
        setNotifications(DEFAULT_CUSTOMER_NOTIFICATIONS);
        await AsyncStorage.setItem(
          'dumri_customer_notifications_v1',
          JSON.stringify(DEFAULT_CUSTOMER_NOTIFICATIONS)
        );
      } catch {
        setNotifications(DEFAULT_CUSTOMER_NOTIFICATIONS);
      }
    };

    loadSavedNotifications();

    // Subscribe to CustomerNotificationService real-time push events
    const unsubCustomerNotification = CustomerNotificationService.subscribe((toast: CustomerToastPayload) => {
      const incoming: CustomerNotificationItem = {
        id: toast.id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        title: toast.title,
        message: toast.message,
        time: 'เมื่อสักครู่',
        type: 'order',
        is_read: false,
        orderId: toast.orderId,
      };

      setNotifications((prev) => {
        const updated = [incoming, ...prev.filter((item) => item.id !== incoming.id)];
        AsyncStorage.setItem('dumri_customer_notifications_v1', JSON.stringify(updated)).catch(() => {});
        return updated;
      });
    });

    // Also listen to web custom event for cross-tab synchronicity
    const handleWebToast = (evt: any) => {
      const detail: CustomerToastPayload = evt?.detail;
      if (!detail) return;
      const incoming: CustomerNotificationItem = {
        id: detail.id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        title: detail.title,
        message: detail.message,
        time: 'เมื่อสักครู่',
        type: 'order',
        is_read: false,
        orderId: detail.orderId,
      };
      setNotifications((prev) => {
        const updated = [incoming, ...prev.filter((item) => item.id !== incoming.id)];
        AsyncStorage.setItem('dumri_customer_notifications_v1', JSON.stringify(updated)).catch(() => {});
        return updated;
      });
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('dumri_customer_toast', handleWebToast);
    }

    return () => {
      unsubCustomerNotification();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('dumri_customer_toast', handleWebToast);
      }
    };
  }, []);

  const unreadNotifsCount = notifications.filter((n) => !n.is_read).length;

  const markAllAsRead = async () => {
    const updated = notifications.map((n) => ({ ...n, is_read: true }));
    setNotifications(updated);
    try {
      await AsyncStorage.setItem('dumri_customer_notifications_v1', JSON.stringify(updated));
    } catch {}
  };

  const handleTapNotification = async (item: CustomerNotificationItem) => {
    const updated = notifications.map((n) => (n.id === item.id ? { ...n, is_read: true } : n));
    setNotifications(updated);
    try {
      await AsyncStorage.setItem('dumri_customer_notifications_v1', JSON.stringify(updated));
    } catch {}

    if (item.type === 'order') {
      setNotifModalVisible(false);
      router.push('/(customer)/orders');
    }
  };

  const clearAllNotifications = async () => {
    setNotifications([]);
    try {
      await AsyncStorage.setItem('dumri_customer_notifications_v1', JSON.stringify([]));
    } catch {}
  };

  const loadLiveMerchantsAndOrders = async () => {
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

    // 1. Load ongoing order for the authenticated customer from live Supabase
    try {
      if (profile?.id) {
        const { data: liveOrders } = await supabase
          .from('orders')
          .select('id, order_no, status, service_type, vehicle_type, pickup_address, drop_address, total_amount, placed_at')
          .eq('customer_id', profile.id)
          .in('status', activeStatuses)
          .order('placed_at', { ascending: false })
          .limit(1);

        if (Array.isArray(liveOrders) && liveOrders.length > 0) {
          const ord = liveOrders[0];
          setActiveOngoingOrder({
            ...ord,
            order_type: ord.service_type || 'food',
            shop_name: ord.pickup_address || 'ร้านอาหารพาร์ทเนอร์',
          });
        } else {
          const orders = await DemoStore.getOrders();
          const active = orders.find(
            (o) => Number(o.customer_id) === Number(profile.id) && activeStatuses.includes(o.status)
          );
          setActiveOngoingOrder(active || null);
        }
      } else {
        setActiveOngoingOrder(null);
      }
    } catch {
      setActiveOngoingOrder(null);
    }

    // 2. Load verified public merchants via RLS-safe RPC `fn_list_public_merchants`
    const liveMerchants: RestaurantCardItem[] = [];
    try {
      const { data, error } = await supabase.rpc('fn_list_public_merchants', {
        p_limit: 50,
        p_only_open: false,
      });

      if (!error && Array.isArray(data) && data.length > 0) {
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

          liveMerchants.push({
            id: String(uid),
            numericId: uid,
            name: String(m.shop_name),
            thaiName: String(m.shop_name),
            category: String(m.category || 'อาหารไทย • ร้านพาร์ทเนอร์'),
            cuisineTag: inferCuisineTag(m.category, m.description, m.shop_name),
            description: String(m.description || 'ร้านอาหารพาร์ทเนอร์ Dumri Delivery'),
            addressText: String(m.address_text || ''),
            rating: reviewCount > 0 && ratingAvg > 0 ? ratingAvg.toFixed(1) : 'ใหม่',
            reviewCount,
            reviewCountText: reviewCount > 0 ? `${reviewCount} รีวิว` : 'ร้านใหม่',
            prepTime: `${Number(m.prep_time_min) || 15} นาที`,
            distanceFallback: '1.0',
            deliveryFeeFallback: '15',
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

    setRestaurants(liveMerchants);
  };

  useEffect(() => {
    loadLiveMerchantsAndOrders();
    const unsub = DemoStore.subscribeOrders(() => {
      loadLiveMerchantsAndOrders();
    });
    const unsubSettings = PlatformSettingsService.subscribe(() => {
      setSettingsVersion((v) => v + 1);
    });
    return () => {
      unsub();
      unsubSettings();
    };
  }, [profile?.id]);

  const onRefresh = () => {
    setRefreshing(true);
    Promise.all([refreshLocation(), loadLiveMerchantsAndOrders()]).finally(() => setRefreshing(false));
  };

  const currentCoords = coords || LAUNCH_HUB_COORDINATES.siThat;

  const computedRestaurants = restaurants.map((shop) => {
    const sCoords =
      typeof shop.lat === 'number' && typeof shop.lng === 'number'
        ? { lat: shop.lat, lng: shop.lng }
        : LAUNCH_HUB_COORDINATES.siThat;
    const distQuote = resolveFoodDeliveryDistanceAndFee(sCoords, currentCoords, deliveryMode);
    return {
      ...shop,
      distanceKm: distQuote.distanceKm,
      deliveryFee: String(distQuote.realDeliveryFee),
      isOutOfRange: distQuote.isOutOfRange,
      outOfRangeMessage: distQuote.outOfRangeMessage,
      _settingsVersion: settingsVersion,
    };
  }).sort((a, b) => a.distanceKm - b.distanceKm);

  const filteredRestaurants = computedRestaurants.filter((shop) => {
    const matchesCuisine =
      selectedCuisine === 'All' ||
      shop.cuisineTag === selectedCuisine ||
      (selectedCuisine === 'Dessert' && /หวาน|น้ำ|ชา|กาแฟ|เค้ก/i.test(`${shop.category} ${shop.description}`)) ||
      (selectedCuisine === 'Pizza' && /พิซซ่า|เบอร์เกอร์|สเต็ก/i.test(`${shop.category} ${shop.description}`)) ||
      (selectedCuisine === 'Japanese' && /ญี่ปุ่น|ซูชิ|ราเมน/i.test(`${shop.category} ${shop.description}`));

    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      shop.name.toLowerCase().includes(q) ||
      (shop.thaiName && shop.thaiName.toLowerCase().includes(q)) ||
      shop.category.toLowerCase().includes(q) ||
      shop.description.toLowerCase().includes(q) ||
      (shop.addressText && shop.addressText.toLowerCase().includes(q));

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

  /* ==================== FOOD CATEGORY SUB-VIEW ==================== */
  if (viewMode === 'food') {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={styles.foodSubHeader}>
          <TouchableOpacity
            style={styles.headerCircleBtn}
            onPress={() => {
              setViewMode('home');
              setSelectedCuisine('All');
            }}
            activeOpacity={0.75}
          >
            <CleanLineIcon name="arrow-left" size={22} color="#111827" />
          </TouchableOpacity>

          <Text style={styles.foodSubHeaderTitle}>สั่งอาหาร</Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <SosHeaderButton compact />
            <TouchableOpacity
              style={styles.headerCircleBtn}
              onPress={() => router.push('/(customer)/orders')}
              activeOpacity={0.75}
            >
              <CleanLineIcon name="heart" size={22} color="#111827" />
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FACC15" />}
        >
          {/* Search Bar */}
          <View style={styles.searchBarContainer}>
            <View style={{ marginRight: 10 }}>
              <CleanLineIcon name="search" size={18} color="#6B7280" />
            </View>
            <TextInput
              style={styles.searchInput}
              placeholder="ค้นหาร้านอาหาร หรือเมนูอร่อย..."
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

          {/* Cuisine Categories Row */}
          <View style={styles.cuisineRow}>
            {CUISINE_CATEGORIES.map((cat) => {
              const isSelected = selectedCuisine === cat.id;
              return (
                <TouchableOpacity
                  key={cat.label}
                  style={styles.cuisineItem}
                  onPress={() => setSelectedCuisine(cat.id)}
                  activeOpacity={0.8}
                >
                  <View style={[styles.cuisineCircle, isSelected && styles.cuisineCircleActive]}>
                    <CuisineSvgIcon type={cat.id} size={28} />
                  </View>
                  <Text style={[styles.cuisineLabel, isSelected && styles.cuisineLabelActive]}>
                    {cat.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Filter Chips Row */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterChipsScroll}
          >
            <TouchableOpacity
              style={[styles.filterChip, activeFilterChip === 'all' && styles.filterChipActive]}
              onPress={() => setActiveFilterChip('all')}
            >
              <Text style={[styles.filterChipText, activeFilterChip === 'all' && styles.filterChipTextActive]}>
                ทั้งหมด
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.filterChip, activeFilterChip === 'open' && styles.filterChipActive]}
              onPress={() => setActiveFilterChip('open')}
            >
              <Text style={[styles.filterChipText, activeFilterChip === 'open' && styles.filterChipTextActive]}>
                เปิดอยู่ตอนนี้
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.filterChip, activeFilterChip === 'fast' && styles.filterChipActive]}
              onPress={() => setActiveFilterChip('fast')}
            >
              <Text style={[styles.filterChipText, activeFilterChip === 'fast' && styles.filterChipTextActive]}>
                ทำเร็ว (≤25 นาที)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.filterChip, activeFilterChip === 'near' && styles.filterChipActive]}
              onPress={() => setActiveFilterChip('near')}
            >
              <Text style={[styles.filterChipText, activeFilterChip === 'near' && styles.filterChipTextActive]}>
                ใกล้ฉัน (≤2.5 กม.)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.filterChip, activeFilterChip === 'rating' && styles.filterChipActive]}
              onPress={() => setActiveFilterChip('rating')}
            >
              <Text style={[styles.filterChipText, activeFilterChip === 'rating' && styles.filterChipTextActive]}>
                คะแนน 4.5+ ⭐
              </Text>
            </TouchableOpacity>
          </ScrollView>

          {/* Restaurant List or Clean Empty State */}
          {filteredRestaurants.length === 0 ? (
            <View style={styles.cleanEmptyStoreCard}>
              <View style={styles.cleanEmptyStoreIconBox}>
                <Text style={{ fontSize: 36 }}>🍽️</Text>
              </View>
              <Text style={styles.cleanEmptyStoreTitle}>
                {searchQuery ? `ไม่พบร้านหรือเมนู "${searchQuery}"` : 'ยังไม่มีร้านค้าในตัวกรองนี้'}
              </Text>
              <Text style={styles.cleanEmptyStoreSub}>
                {searchQuery
                  ? 'ลองค้นหาด้วยคำอื่น หรือกดล้างคำค้นหาเพื่อดูร้านอาหารทั้งหมดในพื้นที่'
                  : 'เลือกร้านอาหารใกล้คุณ หรือสมัครเปิดร้านอาหารกับเรา'}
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
                  <Text style={{ color: '#854D0E', fontWeight: '800', fontSize: 13.5 }}>✕ ล้างคำค้นหาและตัวกรอง</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.openShopNowBtn}
                onPress={() => router.push('/(auth)/merchant-register')}
                activeOpacity={0.88}
              >
                <Text style={styles.openShopNowBtnText}>＋ สมัครเปิดร้านค้ากับ DUMRI</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {/* Popular Restaurants Horizontal Cards */}
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>ร้านยอดนิยม</Text>
                <TouchableOpacity onPress={() => setSelectedCuisine('All')}>
                  <Text style={styles.seeAllText}>ดูทั้งหมด ›</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalCardsRow}
              >
                {filteredRestaurants.slice(0, 4).map((shop) => (
                  <TouchableOpacity
                    key={`pop-${shop.id}`}
                    style={styles.popularLargeCard}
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
                      <View style={styles.topRatedOverlayPill}>
                        <Text style={styles.topRatedOverlayText}>{shop.highlightTag || '★ ร้านยอดนิยม'}</Text>
                      </View>
                    </View>
                    <View style={styles.popularLargeBody}>
                      <Text style={styles.popularCardTitle} numberOfLines={1}>
                        {shop.name}
                      </Text>
                      <View style={styles.ratingMetaRow}>
                        <Text style={styles.starIcon}>★</Text>
                        <Text style={styles.ratingBoldText}>{shop.rating}</Text>
                        <Text style={styles.reviewCountText}>({shop.reviewCountText})</Text>
                      </View>
                      <Text style={styles.timeFeeMetaText}>
                        🕒 {shop.prepTime}
                      </Text>
                      <View style={styles.distanceFeePill}>
                        <Text style={styles.distanceFeePillText} numberOfLines={1}>
                          {deliveryMode === 'pickup'
                            ? `📍 ${shop.distanceKm} กม. • รับเอง ฟรี ฿0`
                            : `📍 ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`}
                        </Text>
                      </View>
                      {shop.isOutOfRange && (
                        <View style={{ marginTop: 4, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                          <Text style={{ fontSize: 10.5, color: '#B91C1C', ...makeFontStyle('800') }} numberOfLines={1}>
                            ⚠️ อยู่นอกพื้นที่ส่ง (เกิน 25 กม.)
                          </Text>
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Nearby You Vertical List */}
              <View style={[styles.sectionHeaderRow, { marginTop: 22 }]}>
                <Text style={styles.sectionTitle}>ร้านอาหารใกล้คุณ</Text>
                <TouchableOpacity onPress={() => setSelectedCuisine('All')}>
                  <Text style={styles.seeAllText}>ดูทั้งหมด ›</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.verticalListContainer}>
                {filteredRestaurants.map((shop) => (
                  <TouchableOpacity
                    key={`list-${shop.id}`}
                    style={styles.verticalRestaurantRow}
                    onPress={() => router.push(`/shop?id=${shop.id}`)}
                    activeOpacity={0.85}
                  >
                    <SafeRemoteImage
                      uri={shop.image}
                      style={styles.verticalRowThumb}
                      fallbackEmoji="🍽️"
                      fallbackEmojiSize={26}
                    />
                    <View style={styles.verticalRowInfo}>
                      <Text style={styles.verticalRowTitle} numberOfLines={1}>
                        {shop.name}
                      </Text>
                      <View style={styles.ratingMetaRow}>
                        <Text style={styles.starIcon}>★</Text>
                        <Text style={styles.ratingBoldText}>{shop.rating}</Text>
                        <Text style={styles.reviewCountText}>({shop.reviewCountText})</Text>
                      </View>
                      <Text style={styles.timeFeeMetaText}>
                        🕒 {shop.prepTime}
                      </Text>
                      <View style={styles.distanceFeePill}>
                        <Text style={styles.distanceFeePillText} numberOfLines={1}>
                          {deliveryMode === 'pickup'
                            ? `📍 ระยะห่าง ${shop.distanceKm} กม. • รับเอง ฟรี ฿0`
                            : `📍 ระยะห่าง ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`}
                        </Text>
                      </View>
                      {shop.isOutOfRange && (
                        <View style={{ marginTop: 4, alignSelf: 'flex-start', backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 }}>
                          <Text style={{ fontSize: 10.5, color: '#B91C1C', ...makeFontStyle('800') }}>
                            ⚠️ อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม.)
                          </Text>
                        </View>
                      )}
                      {shop.highlightTag && (
                        <View style={styles.inlineHighlightPill}>
                          <Text style={styles.inlineHighlightText}>{shop.highlightTag}</Text>
                        </View>
                      )}
                    </View>
                    <CleanLineIcon name="chevron-right" size={18} color="#6B7280" />
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
        </ScrollView>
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
          <SosHeaderButton compact />
          {/* Shopping Cart Button */}
          <TouchableOpacity
            style={styles.cartButton}
            onPress={() => router.push('/cart')}
            activeOpacity={0.75}
            accessibilityLabel="ตะกร้าสินค้า"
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
            accessibilityLabel="กล่องแจ้งเตือน"
          >
            {Platform.OS === 'web' ? (
              <svg width={25} height={25} viewBox="0 0 24 24" fill="none">
                <path
                  d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"
                  stroke="#111827"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M13.73 21a2 2 0 0 1-3.46 0"
                  stroke="#111827"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <Text style={{ fontSize: 21 }}>🔔</Text>
            )}
            {unreadNotifsCount > 0 && <View style={styles.bellRedDot} />}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FACC15" />}
      >
        {/* Auto-Detected Real GPS Location Row + Interactive Google Maps Pin Check */}
        <View style={[styles.locationSelectorRow, { justifyContent: 'space-between' }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
            <View style={{ marginRight: 6 }}>
              <CleanLineIcon name="pin" size={18} color="#111827" />
            </View>
            <Text style={styles.locationCityText} numberOfLines={1}>
              {locationName}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setShowHomeMapPin(!showHomeMapPin)}
            style={{
              backgroundColor: '#FEF9C3',
              borderWidth: 1,
              borderColor: '#FACC15',
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 14,
            }}
            activeOpacity={0.8}
          >
            <Text style={{ fontSize: 11.5, color: '#854D0E', ...makeFontStyle('800') }}>
              {showHomeMapPin ? '🗺️ ซ่อนแมพ' : '🗺️ ดูแมพ / ขยับหมุด'}
            </Text>
          </TouchableOpacity>
        </View>

        {showHomeMapPin && (
          <View style={{ paddingHorizontal: 20, marginBottom: 12 }}>
            <CustomerGoogleMapPinPicker
              lat={currentCoords.lat}
              lng={currentCoords.lng}
              addressLabel={locationName}
              height={185}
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
            placeholder="ค้นหาร้านอาหาร หรือเมนูอร่อย..."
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

        {/* Grab-style Delivery vs Pick-up Mode Switcher */}
        <View style={styles.deliveryModeToggleRow}>
          <TouchableOpacity
            style={[styles.deliveryModeBtn, deliveryMode === 'delivery' && styles.deliveryModeBtnActive]}
            onPress={() => setDeliveryMode('delivery')}
            activeOpacity={0.85}
          >
            <Text style={[styles.deliveryModeBtnText, deliveryMode === 'delivery' && styles.deliveryModeBtnTextActive]}>
              🛵 เดลิเวอรี
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.deliveryModeBtn, deliveryMode === 'pickup' && styles.deliveryModeBtnActive]}
            onPress={() => setDeliveryMode('pickup')}
            activeOpacity={0.85}
          >
            <Text style={[styles.deliveryModeBtnText, deliveryMode === 'pickup' && styles.deliveryModeBtnTextActive]}>
              🛍️ รับเองที่ร้าน (Pick-up)
            </Text>
          </TouchableOpacity>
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
                type={getOrderDisplayMeta(activeOngoingOrder).vehicleTileType}
                size={24}
              />
            </View>
            <View style={{ flex: 1 }} pointerEvents="none">
              <Text style={styles.liveOrderBannerTitle}>
                ออเดอร์ #{activeOngoingOrder.order_no || activeOngoingOrder.id} • ติดตามสถานะสด
              </Text>
              <Text style={styles.liveOrderBannerSub} numberOfLines={1}>
                {activeOngoingOrder.shop_name || 'ร้านอาหารพาร์ทเนอร์'} • แตะเพื่อดูตำแหน่งไรเดอร์บนแมพ
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.liveOrderTrackPill,
                Platform.OS === 'web' && ({ cursor: 'pointer' } as any),
              ]}
              onPress={() => {
                router.push(`/order?id=${activeOngoingOrder.id}`);
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.liveOrderTrackText}>ดูสถานะ ›</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        )}

        {/* Hero Promo Banner */}
        <TouchableOpacity
          style={[
            styles.heroBannerCard,
            Platform.OS === 'web' &&
              ({
                backgroundImage:
                  'linear-gradient(125deg, #FEF9C3 0%, #FDE047 45%, #FACC15 100%)',
              } as any),
          ]}
          onPress={() => setViewMode('food')}
          activeOpacity={0.92}
        >
          <View style={styles.heroBannerLeft}>
            <Text style={styles.heroBannerTitle}>
              อาหารอร่อยร้อนๆ{'\n'}ส่งตรงถึงหน้าบ้านคุณ
            </Text>
            <Text style={styles.heroBannerSubtitle}>ส่งไว • สดใหม่ • พร้อมเสิร์ฟ</Text>
            <View style={styles.heroOrderNowBtn}>
              <Text style={styles.heroOrderNowText}>สั่งเลยตอนนี้  ›</Text>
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
                    backgroundImage: 'radial-gradient(circle, #FDE047 10%, #FEF08A 95%)',
                  } as any),
              ]}
            >
              <ServiceTileSvgIcon type="food" size={28} />
            </View>
            <Text style={[styles.serviceLabel, styles.serviceLabelActive]} numberOfLines={1}>สั่งอาหาร</Text>
            <View style={styles.serviceActiveBar} />
          </TouchableOpacity>

          {rideEnabled && (
            <>
              <TouchableOpacity
                style={styles.serviceItem}
                onPress={() => router.push('/ride?vehicle=bike')}
                activeOpacity={0.8}
              >
                <View style={styles.serviceIconTile}>
                  <ServiceTileSvgIcon type="bike" size={28} />
                </View>
                <Text style={styles.serviceLabel} numberOfLines={1}>เรียกวิน</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.serviceItem}
                onPress={() => router.push('/ride?vehicle=car')}
                activeOpacity={0.8}
              >
                <View style={styles.serviceIconTile}>
                  <ServiceTileSvgIcon type="car" size={28} />
                </View>
                <Text style={styles.serviceLabel} numberOfLines={1}>เรียกรถยนต์</Text>
              </TouchableOpacity>
            </>
          )}

          <TouchableOpacity
            style={styles.serviceItem}
            onPress={() => router.push('/mart')}
            activeOpacity={0.8}
          >
            <View style={styles.serviceIconTile}>
              <ServiceTileSvgIcon type="mart" size={28} />
            </View>
            <Text style={styles.serviceLabel} numberOfLines={1}>มาร์ท</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.serviceItem}
            onPress={() => router.push('/ride?service=parcel')}
            activeOpacity={0.8}
          >
            <View style={styles.serviceIconTile}>
              <ServiceTileSvgIcon type="express" size={28} />
            </View>
            <Text style={styles.serviceLabel} numberOfLines={1}>ส่งพัสดุ</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.serviceItem}
            onPress={() => router.push('/laundry')}
            activeOpacity={0.8}
          >
            <View style={[styles.serviceIconTile, { backgroundColor: '#E0F2FE' }]}>
              <ServiceTileSvgIcon type="laundry" size={28} />
            </View>
            <Text style={[styles.serviceLabel, { color: '#0369A1' }]} numberOfLines={1}>ซัก-อบผ้า</Text>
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
              <Text style={styles.serviceLabel} numberOfLines={1}>บริการชุมชน</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Popular Near You Section */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>
            {filteredRestaurants.length > 0 ? 'ร้านยอดนิยมใกล้คุณ' : 'ร้านอาหารในพื้นที่'}
          </Text>
          {filteredRestaurants.length > 0 && (
            <TouchableOpacity onPress={() => setViewMode('food')} activeOpacity={0.7}>
              <Text style={styles.seeAllText}>ดูทั้งหมด  ›</Text>
            </TouchableOpacity>
          )}
        </View>

        {filteredRestaurants.length === 0 ? (
          <View style={styles.cleanEmptyStoreCard}>
            <View style={styles.cleanEmptyStoreIconBox}>
              <Text style={{ fontSize: 36 }}>🏪</Text>
            </View>
            <Text style={styles.cleanEmptyStoreTitle}>
              {searchQuery ? `ไม่พบร้านหรือเมนู "${searchQuery}"` : 'พร้อมต้อนรับร้านอาหารของคุณ'}
            </Text>
            <Text style={styles.cleanEmptyStoreSub}>
              {searchQuery
                ? 'ลองค้นหาด้วยชื่ออื่น หรือกดล้างคำค้นหาเพื่อดูร้านอาหารทั้งหมด'
                : 'ยังไม่มีร้านอาหารเปิดให้บริการในพื้นที่นี้ในขณะนี้ หากคุณเป็นเจ้าของร้านสามารถสมัครเปิดร้านได้ทันที'}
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
                <Text style={{ color: '#854D0E', fontWeight: '800', fontSize: 13.5 }}>✕ ล้างคำค้นหา</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.openShopNowBtn}
              onPress={() => router.push('/(auth)/merchant-register')}
              activeOpacity={0.88}
            >
              <Text style={styles.openShopNowBtnText}>＋ สมัครเปิดร้านค้ากับ DUMRI</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.horizontalCardsRow}
          >
            {filteredRestaurants.slice(0, 5).map((shop) => (
              <TouchableOpacity
                key={shop.id}
                style={styles.restaurantCard}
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
                  {shop.promoBadge && (
                    <View style={styles.discountBadge}>
                      <Text style={styles.discountBadgeText}>{shop.promoBadge}</Text>
                    </View>
                  )}
                </View>
                <View style={styles.cardInfoBody}>
                  <Text style={styles.cardShopTitle} numberOfLines={1}>
                    {shop.name}
                  </Text>
                  <View style={styles.ratingMetaRow}>
                    <Text style={styles.starIcon}>★</Text>
                    <Text style={styles.ratingBoldText}>{shop.rating}</Text>
                    <Text style={styles.reviewCountText}>({shop.reviewCountText})</Text>
                  </View>
                  <View style={styles.timeFeeRow}>
                    <View style={{ marginRight: 4 }}>
                      <CleanLineIcon name="clock" size={12} color="#6B7280" />
                    </View>
                    <Text style={styles.timeFeeMetaText}>{shop.prepTime}</Text>
                  </View>
                  <View style={styles.distanceFeePill}>
                    <Text style={styles.distanceFeePillText} numberOfLines={1}>
                      {deliveryMode === 'pickup'
                        ? `📍 ${shop.distanceKm} กม. • รับเอง ฿0`
                        : `📍 ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`}
                    </Text>
                  </View>
                  {shop.isOutOfRange && (
                    <View style={{ marginTop: 4, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                      <Text style={{ fontSize: 10, color: '#B91C1C', ...makeFontStyle('800') }} numberOfLines={1}>
                        ⚠️ นอกเขตส่ง (&gt;25 กม.)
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
                <Text style={styles.promoGiftTitle}>ร้านพาร์ทเนอร์ราคาจริงใกล้คุณ</Text>
                <Text style={styles.promoGiftSub}>ราคาเท่าหน้าร้าน ไม่บวกเพิ่ม</Text>
                <View style={styles.promoOrderPill}>
                  <Text style={styles.promoOrderPillText}>ดูรายละเอียด  ›</Text>
                </View>
              </View>
              <View style={styles.promoGiftRight}>
                <GiftBox3DSvg size={68} />
              </View>
            </TouchableOpacity>

            {/* Recommended for you Section */}
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>ร้านแนะนำสำหรับคุณ</Text>
              <TouchableOpacity onPress={() => setViewMode('food')} activeOpacity={0.7}>
                <Text style={styles.seeAllText}>ดูทั้งหมด  ›</Text>
              </TouchableOpacity>
            </View>

            <View style={{ position: 'relative' }}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalCardsRow}
              >
                {filteredRestaurants.map((shop, idx) => (
                  <TouchableOpacity
                    key={`rec-${shop.id}-${idx}`}
                    style={styles.restaurantCard}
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
                    </View>
                    <View style={styles.cardInfoBody}>
                      <Text style={styles.cardShopTitle} numberOfLines={1}>
                        {shop.name}
                      </Text>
                      <View style={styles.ratingMetaRow}>
                        <Text style={styles.starIcon}>★</Text>
                        <Text style={styles.ratingBoldText}>{shop.rating}</Text>
                        <Text style={styles.reviewCountText}>({shop.reviewCountText})</Text>
                      </View>
                      <View style={styles.timeFeeRow}>
                        <View style={{ marginRight: 4 }}>
                          <CleanLineIcon name="clock" size={12} color="#6B7280" />
                        </View>
                        <Text style={styles.timeFeeMetaText}>{shop.prepTime}</Text>
                      </View>
                      <View style={styles.distanceFeePill}>
                        <Text style={styles.distanceFeePillText} numberOfLines={1}>
                          {deliveryMode === 'pickup'
                            ? `📍 ${shop.distanceKm} กม. • รับเอง ฿0`
                            : `📍 ${shop.distanceKm} กม. • ค่าส่ง ฿${shop.deliveryFee}`}
                        </Text>
                      </View>
                      {shop.isOutOfRange && (
                        <View style={{ marginTop: 4, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                          <Text style={{ fontSize: 10, color: '#B91C1C', ...makeFontStyle('800') }} numberOfLines={1}>
                            ⚠️ นอกเขตส่ง (&gt;25 กม.)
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
              <Text style={styles.viewCartPillText}>ดูตะกร้าสินค้า</Text>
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
                  <Text style={styles.notifModalTitle}>การแจ้งเตือน</Text>
                  <Text style={styles.notifModalSubtitle}>
                    {unreadNotifsCount > 0
                      ? `มี ${unreadNotifsCount} ข้อความที่ยังไม่ได้อ่าน`
                      : 'คุณอ่านการแจ้งเตือนครบทั้งหมดแล้ว'}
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
                  <Text style={styles.markAllReadBtnText}>✓ อ่านทั้งหมด ({unreadNotifsCount})</Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.allReadPill}>
                  <Text style={styles.allReadPillText}>✓ อ่านหมดแล้ว (จุดแดงหายไปแล้ว)</Text>
                </View>
              )}

              {notifications.length > 0 && (
                <TouchableOpacity
                  style={styles.clearNotifsBtn}
                  onPress={clearAllNotifications}
                  activeOpacity={0.7}
                >
                  <Text style={styles.clearNotifsBtnText}>ล้างการแจ้งเตือน</Text>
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
                  <Text style={styles.notifEmptyTitle}>ไม่มีการแจ้งเตือนในขณะนี้</Text>
                  <Text style={styles.notifEmptySub}>
                    เมื่อมีออเดอร์ใหม่ ข้อมูลคนขับ หรือโปรโมชั่น จะแสดงขึ้นที่นี่
                  </Text>
                </View>
              ) : (
                notifications.map((item) => (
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
                          {item.title}
                        </Text>
                        {!item.is_read && <View style={styles.unreadIndicatorDot} />}
                      </View>
                      <Text style={styles.notifItemMessage} numberOfLines={2}>
                        {item.message}
                      </Text>
                      <View style={styles.notifItemFooter}>
                        <Text style={styles.notifItemTime}>{item.time}</Text>
                        {item.type === 'order' && (
                          <Text style={styles.notifItemActionHint}>แตะเพื่อดูออเดอร์ ›</Text>
                        )}
                      </View>
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>

            {/* Footer Close */}
            <View style={[styles.notifModalFooter, { paddingBottom: sheetBottomPad }]}>
              <TouchableOpacity
                style={styles.notifModalCloseBtn}
                onPress={() => setNotifModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.notifModalCloseBtnText}>ปิดหน้าต่าง</Text>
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
    backgroundColor: '#FFFFFF',
  },
  cleanEmptyStoreCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    marginVertical: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 2px 10px rgba(0, 0, 0, 0.04)',
        } as any)
      : {
          elevation: 2,
        }),
  },
  cleanEmptyStoreIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  cleanEmptyStoreTitle: {
    fontSize: 16,
    color: '#111827',
    marginBottom: 6,
    ...makeFontStyle('700'),
    textAlign: 'center',
  },
  cleanEmptyStoreSub: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
    maxWidth: 380,
  },
  openShopNowBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 24,
  },
  openShopNowBtnText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  homeTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'web' ? 14 : 8,
    paddingBottom: 6,
    backgroundColor: '#FFFFFF',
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
    backgroundColor: '#FACC15',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  cartBadgeText: {
    color: '#111827',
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
    backgroundColor: '#FFFFFF',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 116,
  },
  locationSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 12,
  },
  locationCityText: {
    fontSize: 16,
    color: '#111827',
    maxWidth: 260,
    ...makeFontStyle('700'),
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 24,
    paddingHorizontal: 16,
    height: 46,
    marginBottom: 18,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('500'),
  },
  clearSearchText: {
    fontSize: 14,
    color: '#6B7280',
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
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  deliveryModeBtnActive: {
    backgroundColor: '#FDE047',
    borderColor: '#FACC15',
  },
  deliveryModeBtnText: {
    fontSize: 13,
    color: '#4B5563',
    ...makeFontStyle('700'),
  },
  deliveryModeBtnTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  liveOrderBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 12,
    marginBottom: 16,
    gap: 12,
  },
  liveOrderIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveOrderBannerTitle: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  liveOrderBannerSub: {
    fontSize: 12,
    color: '#4B5563',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  liveOrderTrackPill: {
    backgroundColor: '#111827',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  liveOrderTrackText: {
    color: '#FACC15',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  heroBannerCard: {
    flexDirection: 'row',
    backgroundColor: '#FDE047',
    borderRadius: 22,
    paddingLeft: 22,
    paddingRight: 0,
    paddingVertical: 10,
    marginBottom: 22,
    overflow: 'hidden',
    alignItems: 'center',
    minHeight: 184,
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 4,
  },
  heroBannerLeft: {
    flex: 1,
    zIndex: 2,
    paddingRight: 8,
  },
  heroBannerTitle: {
    fontSize: 22,
    lineHeight: 28,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  heroBannerSubtitle: {
    fontSize: 12.5,
    color: '#374151',
    marginTop: 6,
    marginBottom: 14,
    ...makeFontStyle('600'),
  },
  heroOrderNowBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#18181B',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  heroOrderNowText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  heroBannerRight: {
    flex: 1.4,
    alignItems: 'flex-end',
    justifyContent: 'center',
    marginRight: 0,
    overflow: 'visible',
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
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  serviceIconTileActive: {
    backgroundColor: '#FDE047',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 3,
  },
  serviceLabel: {
    fontSize: 11.5,
    color: '#374151',
    textAlign: 'center',
    ...makeFontStyle('600'),
  },
  serviceLabelActive: {
    color: '#111827',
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
    backgroundColor: '#FACC15',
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
    color: '#111827',
    ...makeFontStyle('800'),
  },
  seeAllText: {
    fontSize: 14,
    color: '#4B5563',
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
    borderColor: '#F1F5F9',
    overflow: 'hidden',
    shadowColor: '#000000',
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
    left: 20,
    right: 20,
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
});
