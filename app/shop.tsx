import React, { useState, useEffect, useRef } from 'react';
import {
  AppState,
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  KeyboardAvoidingView,
  Modal,
  TextInput,
  Platform,
  Share,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../src/lib/supabase';
import { useCart, type CartItemOption } from '../src/context/CartContext';
import type { MenuItem, MenuItemOption, MenuItemOptionGroup, StorePromotion } from '../src/types/database.types';
import {
  normalizeItemOptionGroups,
  toggleOptionInGroup,
  validateRequiredOptionGroups,
  flattenSelectedGroupOptions,
} from '../src/utils/menuOptionGroups';
import { useUserLocation } from '../src/utils/userLocation';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import {
  LAUNCH_HUB_COORDINATES,
  resolveFoodDeliveryDistanceAndFee,
} from '../src/utils/pricing';
import { PlatformSettingsService } from '../src/services/platformSettingsService';
import { MerchantProfileService } from '../src/services/merchantProfileService';
import { DEFAULT_MERCHANT_VAT_CONFIG, type MerchantVatConfig } from '../src/utils/vat';
import { showAlert } from '../src/utils/alert';
import { MenuService } from '../src/services/menuService';
import {
  getMaxOrderableQuantity,
  isMenuItemSoldOut,
  normalizeMenuStock,
  CRITICAL_STOCK_THRESHOLD,
} from '../src/utils/menuStock';
import {
  PromotionService,
  getItemPromoDiscountAmount,
  getItemPromoShortBadge,
  getPromotionSummaryText,
  getPromotionTypeLabel,
} from '../src/services/promotionService';
import { DemoStore } from '../src/services/demoStore';
import { HomePreloadService } from '../src/services/homePreloadService';
import { CleanLineIcon } from '../src/components/CustomerGrabIcons';
import { makeFontStyle } from '../src/theme/typography';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { SafeRemoteImage } from '../src/components/SafeRemoteImage';
import { sanitizeRemoteImageUrl } from '../src/utils/safeImageUrl';
import { CompactSelectDropdown } from '../src/components/CompactSelectDropdown';
import {
  AnimatedHeartLikeButton,
  AnimatedSlideNumber,
  AnimatedStarRatingRow,
  PriceDropTag,
  RollingCurrencyText,
} from '../src/components/DumriNumberMotions';
import {
  MultiShopAddOnBanner,
  MultiShopAddOnModal,
} from '../src/components/MultiShopAddOnModal';
import {
  MerchantHoursService,
  type MerchantDaySchedule,
} from '../src/services/merchantHoursService';
import {
  buildScheduledTimeSlots,
  computeScheduledOrderTimestamps,
  formatClockHHMM,
  formatScheduledTimeThai,
  pickEarliestScheduledSlot,
  resolveClosedShopScheduleAction,
} from '../src/utils/scheduledOrder';
import { useLanguage } from '../src/context/LanguageContext';
import type { AppLanguage } from '../src/i18n/customerTranslations';
import { translateFoodOptionText } from '../src/utils/foodOptionTranslator';

interface LiveShopInfo {
  id: number;
  name: string;
  category: string;
  description: string;
  address: string;
  prepTime: string;
  rating: string;
  reviewCount: number;
  isOpen: boolean;
  isVerified: boolean;
  coverImage: string;
  lat?: number;
  lng?: number;
}

interface LiveShopReview {
  id: number;
  customerName: string;
  rating: number;
  comment: string;
  tags: string[];
  createdAt: string;
}

function formatReviewDateThai(dateStr?: string, lang: AppLanguage = 'th'): string {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(lang === 'en' ? 'en-US' : 'th-TH', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function mapPublicMerchantRowToLiveShop(row: any): { shop: LiveShopInfo; vat: MerchantVatConfig } | null {
  if (!row || !row.shop_name || row.shop_name === '[ร้านค้าถูกลบแล้ว]') return null;
  const uid = Number(row.user_id);
  if (!Number.isFinite(uid) || uid <= 0) return null;
  const mLat = Number(row.lat);
  const mLng = Number(row.lng);
  const hasLatLng =
    Number.isFinite(mLat) && mLat !== 0 && Number.isFinite(mLng) && mLng !== 0;
  const reviewCount = Number(row.rating_count ?? row.review_count ?? 0);
  const ratingNum = Number(row.rating_avg ?? 0);
  return {
    shop: {
      id: uid,
      name: String(row.shop_name),
      category: String(row.category || 'ร้านอาหารพาร์ทเนอร์ DUMRI'),
      description: String(row.description || ''),
      address: String(row.address_text || ''),
      prepTime: `${Number(row.prep_time_min) || 15} นาที`,
      rating: reviewCount > 0 && ratingNum > 0 ? ratingNum.toFixed(1) : 'ใหม่',
      reviewCount,
      isOpen: row.is_open !== false,
      isVerified: Boolean(row.is_verified),
      coverImage:
        sanitizeRemoteImageUrl(row.cover_url) ||
        sanitizeRemoteImageUrl(row.storefront_image_url) ||
        '',
      lat: hasLatLng ? mLat : undefined,
      lng: hasLatLng ? mLng : undefined,
    },
    vat: {
      vatEnabled: Boolean(row.vat_enabled),
      vatRate: Number(row.vat_rate) || 7,
      vatMode: row.vat_mode === 'inclusive' ? 'inclusive' : 'exclusive',
      taxId: String(row.tax_id || ''),
      taxRegisteredName: String(row.tax_registered_name || ''),
      taxBranchCode: String(row.tax_branch_code || 'สำนักงานใหญ่'),
    },
  };
}

export default function ShopDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const numericShopId = Number(id);
  const hasValidShopId = Number.isFinite(numericShopId) && numericShopId > 0;

  const initialSeededShop = hasValidShopId
    ? mapPublicMerchantRowToLiveShop(MerchantProfileService.getCachedPublicMerchantSync(numericShopId))
    : null;

  const [liveMerchant, setLiveMerchant] = useState<LiveShopInfo | null>(
    () => initialSeededShop?.shop ?? null
  );
  const [loadingShop, setLoadingShop] = useState<boolean>(
    () => hasValidShopId && !initialSeededShop
  );
  const [activeTab, setActiveTab] = useState<'menu' | 'reviews' | 'about'>('menu');
  const [reviews, setReviews] = useState<LiveShopReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState<boolean>(false);
  const reviewsLoadedShopIdRef = useRef<number | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [shopRefreshTick, setShopRefreshTick] = useState(0);
  const loadedShopIdRef = useRef<number | null>(initialSeededShop ? numericShopId : null);
  const [merchantVat, setMerchantVat] = useState<MerchantVatConfig>(
    () => initialSeededShop?.vat ?? DEFAULT_MERCHANT_VAT_CONFIG
  );
  const [merchantHours, setMerchantHours] = useState<MerchantDaySchedule[]>([]);
  const [hoursLoadedShopId, setHoursLoadedShopId] = useState<number | null>(null);
  const autoScheduleAppliedKeyRef = useRef<string>('');
  const sheetBottomPad = useSafeSheetPadding(16);

  useEffect(() => {
    const unsub = PlatformSettingsService.subscribe(() => setSettingsVersion((v) => v + 1));
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setShopRefreshTick((t) => t + 1);
      }
    });
    return () => {
      unsub();
      appStateSub.remove();
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    if (!hasValidShopId) {
      setLiveMerchant(null);
      setHoursLoadedShopId(null);
      setLoadingShop(false);
      loadedShopIdRef.current = null;
      return;
    }

    if (loadedShopIdRef.current !== numericShopId) {
      const cachedMapped = mapPublicMerchantRowToLiveShop(
        MerchantProfileService.getCachedPublicMerchantSync(numericShopId)
      );
      if (cachedMapped) {
        setLiveMerchant(cachedMapped.shop);
        setMerchantVat(cachedMapped.vat);
        setLoadingShop(false);
        loadedShopIdRef.current = numericShopId;
      } else {
        setLoadingShop(true);
      }
    }

    (async () => {
      try {
        const [hrsResult, merchantRowResult] = await Promise.all([
          MerchantHoursService.getHours(numericShopId).catch(() => null),
          MerchantProfileService.getPublicMerchant(numericShopId).catch(() => null),
        ]);
        if (!mounted) return;

        if (hrsResult) {
          setMerchantHours(hrsResult);
        }
        setHoursLoadedShopId(numericShopId);

        if (merchantRowResult) {
          MerchantProfileService.primePublicMerchantCache([merchantRowResult]);
        }
        const mapped = mapPublicMerchantRowToLiveShop(merchantRowResult);
        if (mapped) {
          setLiveMerchant(mapped.shop);
          setMerchantVat(mapped.vat);
          loadedShopIdRef.current = numericShopId;
        } else if (!loadedShopIdRef.current || loadedShopIdRef.current !== numericShopId) {
          setLiveMerchant(null);
        }
      } catch {
        if (mounted && loadedShopIdRef.current !== numericShopId) {
          setLiveMerchant(null);
        }
      } finally {
        if (mounted) setLoadingShop(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [hasValidShopId, numericShopId, shopRefreshTick]);

  // Reset cached reviews when switching shops
  useEffect(() => {
    reviewsLoadedShopIdRef.current = null;
    setReviews([]);
  }, [numericShopId]);

  // Lazy-load live reviews from Supabase only when the Reviews tab is opened
  useEffect(() => {
    let mounted = true;
    if (!hasValidShopId) {
      setReviews([]);
      reviewsLoadedShopIdRef.current = null;
      return;
    }
    if (activeTab !== 'reviews') {
      return;
    }
    if (reviewsLoadedShopIdRef.current === numericShopId) {
      return;
    }

    setLoadingReviews(true);
    (async () => {
      try {
        const { data: rpcRows, error: rpcErr } = await supabase.rpc('fn_reviews_list', {
          p_target_type: 'merchant',
          p_target_id: numericShopId,
          p_limit: 50,
        });

        if (mounted && !rpcErr && Array.isArray(rpcRows)) {
          setReviews(
            rpcRows.map((r: any) => ({
              id: Number(r.id),
              customerName: String(r.customer_name || 'ลูกค้า DUMRI'),
              rating: Number(r.rating || 5),
              comment: String(r.comment || ''),
              tags: Array.isArray(r.tags) ? r.tags : [],
              createdAt: String(r.created_at || ''),
            }))
          );
          reviewsLoadedShopIdRef.current = numericShopId;
          setLoadingReviews(false);
          return;
        }

        const { data: tableRows, error: tableErr } = await supabase
          .from('reviews')
          .select('id, rating, comment, tags, created_at')
          .eq('target_type', 'merchant')
          .eq('target_id', numericShopId)
          .eq('is_hidden', false)
          .order('created_at', { ascending: false })
          .limit(50);

        if (mounted && !tableErr && Array.isArray(tableRows)) {
          setReviews(
            tableRows.map((r: any) => ({
              id: Number(r.id),
              customerName: 'ลูกค้า DUMRI',
              rating: Number(r.rating || 5),
              comment: String(r.comment || ''),
              tags: Array.isArray(r.tags) ? r.tags : [],
              createdAt: String(r.created_at || ''),
            }))
          );
          reviewsLoadedShopIdRef.current = numericShopId;
        } else if (mounted) {
          setReviews([]);
        }
      } catch {
        if (mounted) setReviews([]);
      } finally {
        if (mounted) setLoadingReviews(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [hasValidShopId, numericShopId, activeTab]);

  const { language, tr } = useLanguage();
  const {
    addItem,
    items: cartItems,
    itemCount,
    subtotal,
    merchantId: cartMerchantId,
    shopBuckets,
    shopCount,
    isMultiShop,
    setCartMerchant,
    deliveryMode,
    setDeliveryMode,
    orderScheduleMode,
    scheduledForIso,
    setOrderSchedule,
  } = useCart();
  const { coords } = useUserLocation();
  const [scheduleDayOffset, setScheduleDayOffset] = useState<0 | 1>(() => {
    if (!scheduledForIso) return 0;
    const d = new Date(scheduledForIso);
    if (Number.isNaN(d.getTime())) return 0;
    const now = new Date();
    const diffDays = Math.round(
      (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
        new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
        86_400_000
    );
    return diffDays >= 1 ? 1 : 0;
  });

  useEffect(() => {
    if (!scheduledForIso) {
      setScheduleDayOffset(0);
      return;
    }
    const d = new Date(scheduledForIso);
    if (Number.isNaN(d.getTime())) return;
    const now = new Date();
    const diffDays = Math.round(
      (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
        new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
        86_400_000
    );
    setScheduleDayOffset(diffDays >= 1 ? 1 : 0);
  }, [scheduledForIso]);

  const currentCoords = coords || LAUNCH_HUB_COORDINATES.siThat;
  const shopCoords =
    typeof liveMerchant?.lat === 'number' && typeof liveMerchant?.lng === 'number'
      ? { lat: liveMerchant.lat, lng: liveMerchant.lng }
      : (hasValidShopId ? MerchantProfileService.getCachedMerchantCoordinates(numericShopId) : null) ||
        LAUNCH_HUB_COORDINATES.siThat;
  const distQuote = resolveFoodDeliveryDistanceAndFee(shopCoords, currentCoords, deliveryMode);
  const realDistanceKm = distQuote.distanceKm;
  const realDeliveryFee = distQuote.realDeliveryFee;

  const scheduleSlotOptions = buildScheduledTimeSlots({
    dayOffset: scheduleDayOffset,
    schedules: merchantHours,
    lang: language,
  });
  const selectedScheduleMeta = scheduledForIso ? computeScheduledOrderTimestamps(scheduledForIso) : null;
  const hasOtherShopInCart = Boolean(
    liveMerchant && shopBuckets.some((b) => b.merchantId !== liveMerchant.id)
  );

  // Auto-switch closed stores into scheduled pre-order mode once hours + open state load
  useEffect(() => {
    if (!liveMerchant || hoursLoadedShopId !== liveMerchant.id) return;
    const stateKey = `${liveMerchant.id}:${liveMerchant.isOpen ? 'open' : 'closed'}:${hasOtherShopInCart ? 'other' : 'solo'}`;
    if (autoScheduleAppliedKeyRef.current === stateKey) return;
    const decision = resolveClosedShopScheduleAction({
      merchantId: liveMerchant.id,
      isMerchantOpen: liveMerchant.isOpen,
      shopBuckets,
      currentMode: orderScheduleMode,
      preferredIso: scheduledForIso,
      schedules: merchantHours,
      lang: language,
    });
    autoScheduleAppliedKeyRef.current = stateKey;
    if (decision.action === 'auto_scheduled') {
      setScheduleDayOffset(decision.dayOffset);
      setOrderSchedule('scheduled', decision.slotIso);
    } else if (decision.action === 'reset_to_now') {
      setOrderSchedule('now', null);
    }
  }, [
    liveMerchant?.id,
    liveMerchant?.isOpen,
    hoursLoadedShopId,
    hasOtherShopInCart,
    shopBuckets.length,
    merchantHours,
    orderScheduleMode,
    scheduledForIso,
    language,
  ]);

  const handleToggleOrderTiming = (nextMode: 'now' | 'scheduled') => {
    if (nextMode === 'now') {
      if (liveMerchant && !liveMerchant.isOpen) {
        showAlert(
          tr('ร้านปิดให้บริการขณะนี้', 'Store is Currently Closed'),
          tr(
            'ร้านค้านี้ปิดอยู่ ไม่สามารถสั่งทันทีได้ กรุณาเลือกเวลานัดรับในโหมด "สั่งล่วงหน้า" ด้านล่างครับ',
            'This store is currently closed for immediate orders. Please pick a receive time in "Pre-order" mode below.'
          )
        );
        return;
      }
      setOrderSchedule('now', null);
      return;
    }
    if (hasOtherShopInCart) {
      showAlert(
        tr('มีสินค้าจากร้านอื่นอยู่ในตะกร้า', 'Items From Another Store in Cart'),
        tr(
          'การสั่งล่วงหน้าใช้ได้ครั้งละ 1 ร้านค้า กรุณาชำระเงินหรือล้างตะกร้าปัจจุบันก่อนตั้งเวลาสั่งล่วงหน้าสำหรับร้านนี้ครับ',
          'Pre-order applies to one store at a time. Please complete or clear your current cart before scheduling this store.'
        )
      );
      return;
    }
    const picked = pickEarliestScheduledSlot({
      schedules: merchantHours,
      lang: language,
      preferredIso: scheduledForIso,
    });
    setScheduleDayOffset(picked.dayOffset);
    setOrderSchedule('scheduled', picked.slotIso);
  };

  const handleChangeScheduleDay = (nextDay: 0 | 1) => {
    setScheduleDayOffset(nextDay);
    const nextSlots = buildScheduledTimeSlots({ dayOffset: nextDay, schedules: merchantHours, lang: language });
    setOrderSchedule('scheduled', nextSlots[0]?.value || null);
  };
  const isOutOfRange = distQuote.isOutOfRange;
  void settingsVersion;

  const [isFavorite, setIsFavorite] = useState(false);

  useEffect(() => {
    if (!hasValidShopId) return;
    AsyncStorage.getItem(`dumri_fav_shop_${numericShopId}`).then((val) => {
      setIsFavorite(val === 'true' || val === '1');
    }).catch(() => {});
  }, [hasValidShopId, numericShopId]);

  const toggleFavorite = async () => {
    if (!liveMerchant) return;
    const next = !isFavorite;
    setIsFavorite(next);
    try {
      await AsyncStorage.setItem(`dumri_fav_shop_${liveMerchant.id}`, next ? 'true' : 'false');
      const existingFavs = HomePreloadService.getCachedFavoriteShopIdsSync() ?? new Set<string>();
      const nextFavs = new Set(existingFavs);
      if (next) {
        nextFavs.add(String(liveMerchant.id));
      } else {
        nextFavs.delete(String(liveMerchant.id));
      }
      HomePreloadService.setCachedFavoriteShopIdsSync(nextFavs);
    } catch {}
  };

  const handleShareShop = async () => {
    if (!liveMerchant) return;
    try {
      await Share.share({
        message: tr(
          `สั่งอาหารจาก "${liveMerchant.name}" (${liveMerchant.category}) บนแอป DUMRI ดำริ ค่าส่งเริ่มต้น 15 บาท ยุติธรรม ไม่บวกราคาเพิ่ม!`,
          `Order food from "${liveMerchant.name}" (${liveMerchant.category}) on DUMRI! Fair delivery starting at ฿15 with zero menu markup.`
        ),
        title: liveMerchant.name,
      });
    } catch {
      showAlert(
        tr('แชร์ร้านค้า', 'Share Restaurant'),
        `${tr('ร้าน', 'Store')} ${liveMerchant.name}${liveMerchant.address ? `\n${liveMerchant.address}` : ''}`
      );
    }
  };
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [selectedOptions, setSelectedOptions] = useState<CartItemOption[]>([]);
  const [selectedOptionsByGroup, setSelectedOptionsByGroup] = useState<Record<number, CartItemOption[]>>({});
  const [itemNote, setItemNote] = useState('');
  const [menuItems, setMenuItems] = useState<MenuItem[]>(
    () => (hasValidShopId ? MenuService.getCachedMenuItemsSync(numericShopId) ?? [] : [])
  );
  const [loadingMenu, setLoadingMenu] = useState<boolean>(
    () => hasValidShopId && !MenuService.getCachedMenuItemsSync(numericShopId)
  );
  const [activePromotions, setActivePromotions] = useState<StorePromotion[]>([]);
  const [selectedPromo, setSelectedPromo] = useState<StorePromotion | null>(null);
  const [shopSearch, setShopSearch] = useState('');
  const [menuFilter, setMenuFilter] = useState<'all' | 'recommended' | 'main' | 'drink'>('all');
  const [showMultiShopModal, setShowMultiShopModal] = useState(false);

  useEffect(() => {
    if (!hasValidShopId) {
      setActivePromotions([]);
      return;
    }
    let isMounted = true;
    PromotionService.getActivePromotions(numericShopId).then((promos: StorePromotion[]) => {
      if (isMounted) setActivePromotions(promos);
    }).catch(() => {});

    const unsub = PromotionService.subscribe((all: StorePromotion[], updatedMerchantId?: number) => {
      if (isMounted && (!updatedMerchantId || updatedMerchantId === numericShopId)) {
        setActivePromotions(
          all.filter((p: StorePromotion) => p.is_active && p.merchant_id === numericShopId)
        );
      }
    });

    return () => {
      isMounted = false;
      unsub();
    };
  }, [hasValidShopId, numericShopId]);

  useEffect(() => {
    if (liveMerchant?.id) {
      DemoStore.recordShopView(liveMerchant.id);
    }
  }, [liveMerchant?.id]);

  // Load live menu_items directly from Supabase (zero mock catalog fallback)
  useEffect(() => {
    let isMounted = true;
    if (!hasValidShopId) {
      setMenuItems([]);
      setLoadingMenu(false);
      return;
    }

    const cachedMenu = MenuService.getCachedMenuItemsSync(numericShopId);
    if (cachedMenu) {
      setMenuItems(cachedMenu);
      setLoadingMenu(false);
    } else {
      setMenuItems([]);
      setLoadingMenu(true);
    }

    (async () => {
      try {
        const { data, error } = await supabase
          .from('menu_items')
          .select('*, option_groups(*, options(*))')
          .eq('merchant_id', numericShopId)
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true });

        if (!isMounted) return;
        if (!error && Array.isArray(data)) {
          const mapped: MenuItem[] = data.map((item: any) => {
            const opts: MenuItemOption[] = [];
            const groupIds: number[] = [];
            const normalizedGroups = normalizeItemOptionGroups(item.option_groups);
            normalizedGroups.forEach((g) => {
              groupIds.push(g.id);
              g.options.forEach((o) => {
                opts.push(o);
              });
            });
            const stockNorm = normalizeMenuStock(item.track_stock, item.stock_quantity);
            return {
              id: Number(item.id),
              merchant_id: Number(item.merchant_id),
              category_id: item.category_id ?? 1,
              category_name: item.category_name || undefined,
              name: item.name,
              description: item.description,
              price: Number(item.price),
              image_url: item.image_url || null,
              is_available: item.is_available !== false,
              track_stock: stockNorm.track_stock,
              stock_quantity: stockNorm.stock_quantity,
              sort_order: item.sort_order || 1,
              option_group_ids: groupIds,
              option_groups: normalizedGroups,
              options: opts.length > 0 ? opts : undefined,
            };
          });
          setMenuItems(mapped);
        } else {
          setMenuItems([]);
        }
      } catch {
        if (isMounted) setMenuItems([]);
      } finally {
        if (isMounted) setLoadingMenu(false);
      }
    })();

    const unsubscribe = MenuService.subscribe((updated: MenuItem[], updatedMerchantId?: number) => {
      if (isMounted && updated && updatedMerchantId === numericShopId) {
        setMenuItems(updated);
        setLoadingMenu(false);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [hasValidShopId, numericShopId]);

  const getQtyInCartForItem = (menuItemId: number) =>
    cartItems.filter((ci) => ci.item.id === menuItemId).reduce((sum, ci) => sum + ci.quantity, 0);

  const openItemModal = (item: MenuItem) => {
    if (!liveMerchant) return;
    if (isMenuItemSoldOut(item)) {
      showAlert(
        tr('สินค้าหมดชั่วคราว', 'Temporarily Out of Stock'),
        tr(`เมนู "${item.name}" หมดสต็อกแล้วในขณะนี้`, `"${item.name}" is currently sold out.`)
      );
      return;
    }
    const maxCanAdd = getMaxOrderableQuantity(item, getQtyInCartForItem(item.id));
    if (maxCanAdd <= 0) {
      showAlert(
        tr('เกินจำนวนสต็อกคงเหลือ', 'Stock Limit Reached'),
        tr(
          `คุณเพิ่มเมนู "${item.name}" ครบตามสต็อกคงเหลือ (${item.stock_quantity ?? 0} ชิ้น) ในตะกร้าแล้ว`,
          `You already have the maximum available stock (${item.stock_quantity ?? 0}) for "${item.name}" in your cart.`
        )
      );
      return;
    }

    const itemPromo = activePromotions.find(
      (p) =>
        p.promo_type === 'item_special_price' &&
        p.target_menu_ids &&
        p.target_menu_ids.includes(item.id)
    );

    if (itemPromo) {
      void PromotionService.trackPromotionView(itemPromo.id);
      const badgeTxt = getItemPromoShortBadge(itemPromo, 'th');
      setSelectedItem({
        ...item,
        promotion_label: tr(
          `${badgeTxt} ตอนเช็กเอาต์`,
          itemPromo.discount_unit === 'percent'
            ? `${itemPromo.discount_value}% off at checkout`
            : `฿${itemPromo.discount_value} off at checkout`
        ),
      });
    } else {
      setSelectedItem(item);
    }

    setQuantity(1);
    setSelectedOptions([]);
    setSelectedOptionsByGroup({});
    setItemNote('');
    setModalVisible(true);
  };

  const quickAddItem = (item: MenuItem) => {
    if (!liveMerchant) return;
    if (
      shopCount >= 1 &&
      !shopBuckets.some((b) => b.merchantId === liveMerchant.id) &&
      !liveMerchant.isOpen
    ) {
      showAlert(
        tr('สั่งพ่วงได้เฉพาะร้านที่เปิดอยู่', 'Open Stores Only for Multi-Shop'),
        tr(
          'การเลือกซื้อพ่วงหลายร้านในครั้งเดียว รองรับเฉพาะร้านค้าที่เปิดให้บริการอยู่ในขณะนี้ครับ',
          'Multi-shop bundle ordering is available only for currently open stores.'
        )
      );
      return;
    }
    if (!liveMerchant.isOpen && orderScheduleMode === 'now') {
      showAlert(
        tr('ร้านปิดให้บริการขณะนี้', 'Store is Currently Closed'),
        tr(
          'ร้านค้านี้ปิดอยู่ ไม่สามารถสั่งทันทีได้ กรุณาเปลี่ยนเป็น "สั่งล่วงหน้า" หรือเลือกร้านที่เปิดอยู่',
          'This store is closed for immediate orders. Please switch to "Pre-order" or choose an open store.'
        )
      );
      return;
    }
    if (isMenuItemSoldOut(item)) {
      showAlert(
        tr('สินค้าหมดชั่วคราว', 'Temporarily Out of Stock'),
        tr(`เมนู "${item.name}" หมดสต็อกแล้วในขณะนี้`, `"${item.name}" is currently sold out.`)
      );
      return;
    }
    const maxCanAdd = getMaxOrderableQuantity(item, getQtyInCartForItem(item.id));
    if (maxCanAdd <= 0) {
      showAlert(
        tr('เกินจำนวนสต็อกคงเหลือ', 'Stock Limit Reached'),
        tr(`เมนู "${item.name}" คงเหลือเพียง ${item.stock_quantity ?? 0} ชิ้น`, `Only ${item.stock_quantity ?? 0} left for "${item.name}".`)
      );
      return;
    }
    if (item.option_groups?.some((g) => g.is_required || g.min_select > 0)) {
      openItemModal(item);
      return;
    }
    if (cartMerchantId !== liveMerchant.id) {
      setCartMerchant(liveMerchant.id, liveMerchant.name);
    }
    addItem(item, 1, [], '', liveMerchant.name);
  };

  const toggleOption = (option: CartItemOption) => {
    setSelectedOptions((prev) => {
      const exists = prev.find((o) => o.id === option.id);
      if (exists) {
        return prev.filter((o) => o.id !== option.id);
      }
      return [...prev, option];
    });
  };

  const selectedGroupsList: MenuItemOptionGroup[] = selectedItem?.option_groups || [];
  const activeSelectedOptions: CartItemOption[] =
    selectedGroupsList.length > 0
      ? flattenSelectedGroupOptions(selectedGroupsList, selectedOptionsByGroup)
      : selectedOptions;

  const handleConfirmAddToCart = () => {
    if (!selectedItem || !liveMerchant) return;
    if (
      shopCount >= 1 &&
      !shopBuckets.some((b) => b.merchantId === liveMerchant.id) &&
      !liveMerchant.isOpen
    ) {
      showAlert(
        tr('สั่งพ่วงได้เฉพาะร้านที่เปิดอยู่', 'Open Stores Only for Multi-Shop'),
        tr(
          'การเลือกซื้อพ่วงหลายร้านในครั้งเดียว รองรับเฉพาะร้านค้าที่เปิดให้บริการอยู่ในขณะนี้ครับ',
          'Multi-shop bundle ordering is available only for currently open stores.'
        )
      );
      return;
    }
    if (!liveMerchant.isOpen && orderScheduleMode === 'now') {
      showAlert(
        tr('ร้านปิดให้บริการขณะนี้', 'Store is Currently Closed'),
        tr(
          'ร้านค้านี้ปิดอยู่ ไม่สามารถสั่งทันทีได้ กรุณาเปลี่ยนเป็น "สั่งล่วงหน้า" หรือเลือกร้านที่เปิดอยู่',
          'This store is closed for immediate orders. Please switch to "Pre-order" or choose an open store.'
        )
      );
      return;
    }
    const maxCanAdd = getMaxOrderableQuantity(selectedItem, getQtyInCartForItem(selectedItem.id));
    if (quantity > maxCanAdd) {
      showAlert(
        tr('เกินจำนวนสต็อกคงเหลือ', 'Stock Limit Reached'),
        tr(
          `เมนู "${selectedItem.name}" สามารถเพิ่มได้อีกสูงสุด ${maxCanAdd} ชิ้น`,
          `You can add at most ${maxCanAdd} more of "${selectedItem.name}".`
        )
      );
      return;
    }
    if (selectedGroupsList.length > 0) {
      const validation = validateRequiredOptionGroups(selectedGroupsList, selectedOptionsByGroup);
      if (!validation.ok) {
        const missingDisplay = validation.missingGroupNames.map((n) =>
          translateFoodOptionText(n, language)
        );
        showAlert(
          tr('กรุณาเลือกตัวเลือกบังคับ', 'Required Options Missing'),
          tr(`กรุณาเลือก: ${missingDisplay.join(', ')}`, `Please select: ${missingDisplay.join(', ')}`)
        );
        return;
      }
    }
    if (cartMerchantId !== liveMerchant.id) {
      setCartMerchant(liveMerchant.id, liveMerchant.name);
    }
    addItem(selectedItem, quantity, activeSelectedOptions, itemNote.trim(), liveMerchant.name);
    setModalVisible(false);
  };

  const selectedItemPromo = selectedItem
    ? activePromotions.find(
        (p) =>
          p.promo_type === 'item_special_price' &&
          Array.isArray(p.target_menu_ids) &&
          p.target_menu_ids.includes(selectedItem.id)
      )
    : undefined;
  const modalUnitDiscount =
    selectedItem && selectedItemPromo
      ? getItemPromoDiscountAmount(selectedItem.price, selectedItemPromo)
      : 0;
  const modalOptionsTotal = activeSelectedOptions.reduce((sum, o) => sum + Number(o.extra_price || 0), 0);
  const modalLineTotal = selectedItem ? (selectedItem.price + modalOptionsTotal) * quantity : 0;
  const modalDiscountedTotal = Math.max(
    0,
    Number((modalLineTotal - modalUnitDiscount * quantity).toFixed(2))
  );
  const currentShopCartItems = liveMerchant
    ? cartItems.filter(
        (ci) => Number(ci.merchantId || ci.item?.merchant_id || 0) === Number(liveMerchant.id)
      )
    : [];
  const currentShopCartSubtotal = Number(
    currentShopCartItems.reduce((sum, ci) => sum + Number(ci.lineTotal || 0), 0).toFixed(2)
  );
  const singleShopPromoResult =
    liveMerchant && currentShopCartItems.length > 0
      ? PromotionService.calculateDiscount({
          subtotal: isMultiShop ? currentShopCartSubtotal : subtotal,
          items: isMultiShop ? currentShopCartItems : cartItems,
          promotions: activePromotions,
        })
      : null;
  const shopCartPromoResult = singleShopPromoResult
    ? {
        ...singleShopPromoResult,
        netSubtotal: Math.max(
          0,
          Number((subtotal - Number(singleShopPromoResult.discountAmount || 0)).toFixed(2))
        ),
      }
    : {
        discountAmount: 0,
        netSubtotal: subtotal,
        appliedPromotion: null,
        freeGiftText: null,
      };

  const filteredMenuItems = menuItems.filter((item) => {
    if (item.is_available === false && item.track_stock !== true) return false;
    if (shopSearch.trim()) {
      const q = shopSearch.toLowerCase();
      const matchName = item.name.toLowerCase().includes(q);
      const matchDesc = item.description ? item.description.toLowerCase().includes(q) : false;
      if (!matchName && !matchDesc) return false;
    }
    if (menuFilter === 'recommended') {
      return item.sort_order === 1 || item.price >= 100;
    }
    if (menuFilter === 'main') {
      return (
        item.category_id === 1 ||
        item.name.includes('ข้าว') ||
        item.name.includes('ผัด') ||
        item.name.includes('ต้ม') ||
        item.name.includes('แกง') ||
        item.name.includes('ส้มตำ') ||
        item.name.includes('พิซซ่า') ||
        item.name.includes('เบอร์เกอร์') ||
        item.name.includes('ซูชิ')
      );
    }
    if (menuFilter === 'drink') {
      return (
        item.category_id === 2 ||
        item.category_id === 3 ||
        item.name.includes('ชา') ||
        item.name.includes('น้ำ') ||
        item.name.includes('หวาน') ||
        item.name.includes('มัทฉะ') ||
        item.name.includes('ไข่มุก') ||
        item.name.includes('เปี๊ยะ')
      );
    }
    return true;
  });

  if (loadingShop) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={{ fontSize: 14, color: '#6B7280', ...makeFontStyle('600') }}>
            {tr('กำลังโหลดข้อมูลร้านค้า...', 'Loading store details...')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!liveMerchant) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={{ paddingHorizontal: 18, paddingTop: 14 }}>
          <TouchableOpacity
            style={styles.floatingCircleBtn}
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace('/(customer)');
            }}
            activeOpacity={0.8}
          >
            <CleanLineIcon name="arrow-left" size={20} color="#111827" />
          </TouchableOpacity>
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 10 }}>
          <Text style={{ fontSize: 44 }}>🏪</Text>
          <Text style={{ fontSize: 18, color: '#111827', ...makeFontStyle('800'), textAlign: 'center' }}>
            {tr('ไม่พบข้อมูลร้านค้านี้', 'Store Not Found')}
          </Text>
          <Text style={{ fontSize: 13.5, color: '#6B7280', textAlign: 'center', lineHeight: 20 }}>
            {tr(
              'ร้านค้านี้อาจยังไม่เปิดให้บริการ หรืออยู่ระหว่างรอการตรวจสอบอนุมัติจากระบบ DUMRI',
              'This store may not be open yet or is pending approval on DUMRI.'
            )}
          </Text>
          <TouchableOpacity
            style={[styles.viewCartYellowBtn, { marginTop: 10, paddingHorizontal: 28 }]}
            onPress={() => router.replace('/(customer)')}
            activeOpacity={0.85}
          >
            <Text style={styles.viewCartBtnLabel}>{tr('กลับหน้าแรก', 'Back to Home')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const shop = liveMerchant;
  const heroCoverUri = shop.coverImage || menuItems[0]?.image_url || '';

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Hero Cover Image with Floating Action Buttons */}
        <View style={styles.heroImageContainer}>
          <SafeRemoteImage
            uri={heroCoverUri}
            style={styles.heroCoverImg}
            fallbackEmoji="🍽️"
            fallbackEmojiSize={56}
          />
          {!shop.isOpen && (
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: 'rgba(15, 23, 42, 0.36)',
                  alignItems: 'center',
                  justifyContent: 'center',
                },
              ]}
              pointerEvents="none"
            >
              <View
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.96)',
                  borderWidth: 2,
                  borderColor: '#DC2626',
                  paddingHorizontal: 20,
                  paddingVertical: 7,
                  borderRadius: 999,
                  shadowColor: '#000000',
                  shadowOffset: { width: 0, height: 3 },
                  shadowOpacity: 0.2,
                  shadowRadius: 6,
                  elevation: 4,
                }}
              >
                <Text style={{ fontSize: 18, color: '#DC2626', ...makeFontStyle('900') }}>
                  {tr('ปิด', 'Closed')}
                </Text>
              </View>
            </View>
          )}
          <View style={styles.heroOverlayTopBar}>
            <TouchableOpacity
              style={styles.floatingCircleBtn}
              onPress={() => {
                if (router.canGoBack()) router.back();
                else router.replace('/(customer)');
              }}
              activeOpacity={0.8}
            >
              <CleanLineIcon name="arrow-left" size={20} color="#111827" />
            </TouchableOpacity>

            <View style={styles.heroTopRightGroup}>
              <ScreenGuideHelpButton
                app="customer"
                topic="customer_shop"
                variantStyle="floatingCircle"
              />
              <AnimatedHeartLikeButton
                active={isFavorite}
                size={20}
                activeColor="#EF4444"
                inactiveColor="#111827"
                containerStyle={styles.floatingCircleBtn}
                onPress={toggleFavorite}
                accessibilityLabel={tr('บันทึกร้านโปรด', 'Save favourite restaurant')}
              />

              <TouchableOpacity
                style={styles.floatingCircleBtn}
                onPress={handleShareShop}
                activeOpacity={0.8}
                accessibilityLabel={tr('แชร์ร้านค้านี้', 'Share restaurant')}
              >
                <CleanLineIcon name="share" size={19} color="#111827" />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Overlapping White Rounded Content Sheet */}
        <View style={styles.contentSheet}>
          {/* Shop Name & Rating */}
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <Text style={styles.shopTitle}>{shop.name}</Text>
            {!shop.isOpen && (
              <View
                style={{
                  backgroundColor: '#FEF2F2',
                  borderWidth: 1.5,
                  borderColor: '#DC2626',
                  paddingHorizontal: 10,
                  paddingVertical: 3,
                  borderRadius: 999,
                }}
              >
                <Text style={{ color: '#DC2626', fontSize: 13, ...makeFontStyle('900') }}>
                  {tr('ปิด', 'Closed')}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.ratingRow}>
            {shop.reviewCount > 0 && Number(shop.rating) > 0 ? (
              <View style={{ marginRight: 6 }}>
                <AnimatedStarRatingRow rating={shop.rating} size={14} gap={1} />
              </View>
            ) : (
              <Text style={styles.starYellow}>★</Text>
            )}
            <Text style={styles.ratingScoreText}>{shop.rating === 'ใหม่' ? tr('ใหม่', 'New') : shop.rating}</Text>
            <Text style={styles.ratingReviewsText}>
              ({shop.reviewCount > 0 ? tr(`${shop.reviewCount} รีวิว`, `${shop.reviewCount} reviews`) : tr('ยังไม่มีรีวิว', 'No reviews yet')})
            </Text>
          </View>

          {!shop.isOpen && (
            <View
              style={{
                backgroundColor: '#FEF2F2',
                borderWidth: 1,
                borderColor: '#FCA5A5',
                borderRadius: 12,
                padding: 12,
                marginTop: 10,
                marginBottom: 4,
              }}
            >
              <Text style={{ fontSize: 13.5, color: '#DC2626', ...makeFontStyle('800') }}>
                {tr('ร้านปิดให้บริการขณะนี้', 'Store is Currently Closed')}
              </Text>
              <Text style={{ fontSize: 12, color: '#991B1B', lineHeight: 17, marginTop: 2 }}>
                {hasOtherShopInCart
                  ? tr(
                      'ไม่สามารถสั่งพ่วงกับร้านที่เปิดอยู่ในตะกร้าได้ หากต้องการสั่งล่วงหน้าร้านนี้ กรุณาเคลียร์ตะกร้าก่อน',
                      'Cannot bundle a closed store with open stores in your cart. Clear your cart first to pre-order from this store.'
                    )
                  : orderScheduleMode === 'scheduled'
                  ? tr(
                      'ระบบสลับเป็นโหมด "สั่งล่วงหน้า" ให้อัตโนมัติแล้ว เลือกเวลานัดรับตอนร้านเปิดด้านล่างและกดเพิ่มเมนูได้เลย',
                      'Automatically switched to "Pre-order" mode. Pick an open-hours receive time below and add items right away.'
                    )
                  : tr(
                      'ไม่สามารถสั่งทันทีได้ในขณะนี้ แต่สามารถเลือก "สั่งล่วงหน้า" เพื่อจองเวลาตอนร้านเปิดได้',
                      'Immediate ordering is unavailable right now. You can switch to "Pre-order" to schedule for when the store opens.'
                    )}
              </Text>
            </View>
          )}

          {merchantVat.vatEnabled && (
            <View
              style={{
                alignSelf: 'flex-start',
                marginTop: 6,
                marginBottom: 4,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 8,
                backgroundColor: '#EFF6FF',
                borderWidth: 1,
                borderColor: '#BFDBFE',
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#1E3A8A' }}>
                {tr(`🧾 ร้านจดทะเบียน VAT ${merchantVat.vatRate}% (`, `🧾 VAT Registered (${merchantVat.vatRate}% • `)}
                {merchantVat.vatMode === 'inclusive'
                  ? tr('ราคารวม VAT แล้ว', 'VAT inclusive')
                  : tr('บวกเพิ่มในหน้าชำระเงิน', 'added at checkout')}
                {tr(') • ออกใบกำกับภาษีอย่างย่อ (ABB) ได้', ') • Abbreviated tax invoice (ABB) available')}
              </Text>
            </View>
          )}

          {/* Grab-style Delivery vs Self Pick-up Switcher (Customer Shop Screen) */}
          <View style={styles.deliveryModeToggleRow}>
            <TouchableOpacity
              style={[
                styles.deliveryModeBtn,
                deliveryMode === 'delivery' && styles.deliveryModeBtnActive,
              ]}
              onPress={() => setDeliveryMode('delivery')}
              activeOpacity={0.85}
              accessibilityLabel={tr('เลือกจัดส่งเดลิเวอรี', 'Select delivery mode')}
            >
              <Text
                style={[
                  styles.deliveryModeBtnText,
                  deliveryMode === 'delivery' && styles.deliveryModeBtnTextActive,
                ]}
              >
                {tr('🛵 เดลิเวอรี (ส่งถึงที่)', '🛵 Delivery')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.deliveryModeBtn,
                deliveryMode === 'pickup' && styles.deliveryModeBtnActive,
              ]}
              onPress={() => setDeliveryMode('pickup')}
              activeOpacity={0.85}
              accessibilityLabel={tr('เลือกรับเองที่ร้าน', 'Select self pick-up at store')}
            >
              <Text
                style={[
                  styles.deliveryModeBtnText,
                  deliveryMode === 'pickup' && styles.deliveryModeBtnTextActive,
                ]}
              >
                {tr('🛍️ รับเองที่ร้าน (Pick-up)', '🛍️ Self Pick-up')}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Crystal-Clear Customer ↔ Shop Distance & Delivery Fee Clarity Card */}
          <View style={styles.deliveryClarityCard}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={styles.deliveryClarityDist}>
                {tr(`📍 ระยะห่างร้านค้าจากคุณ: ${realDistanceKm} กม.`, `📍 Distance from you: ${realDistanceKm} km`)}
              </Text>
              {deliveryMode === 'pickup' && (
                <Text style={styles.deliveryClarityRule}>
                  {tr('🛍️ โหมดรับเองที่ร้าน • ไม่มีค่าจัดส่ง', '🛍️ Self Pick-up mode • No delivery fee')}
                </Text>
              )}
              <Text style={styles.deliveryClarityMeta}>
                {tr('🕒 เตรียมอาหาร ~', '🕒 Prep time ~')}
                {language === 'en' ? shop.prepTime.replace('นาที', 'min') : shop.prepTime}
              </Text>
            </View>
            <View
              style={[
                styles.deliveryClarityFeeBox,
                deliveryMode === 'pickup' && { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' },
              ]}
            >
              <Text style={styles.deliveryClarityFeeLabel}>
                {deliveryMode === 'pickup' ? tr('รับเองที่ร้าน', 'Self Pick-up') : tr('ค่าส่งระยะนี้', 'Delivery Fee')}
              </Text>
              <Text
                style={[
                  styles.deliveryClarityFeeVal,
                  deliveryMode === 'pickup' && { color: '#15803D' },
                ]}
              >
                {deliveryMode === 'pickup' ? tr('ฟรี ฿0', 'Free ฿0') : `฿${realDeliveryFee}`}
              </Text>
            </View>
          </View>

          {/* Pre-order / Immediate Toggle Card */}
          <View style={styles.scheduleBox}>
            <View style={styles.scheduleModeRow}>
              <TouchableOpacity
                style={[
                  styles.scheduleModeBtn,
                  orderScheduleMode === 'now' && styles.scheduleModeBtnActive,
                  !shop.isOpen && { opacity: 0.45 },
                ]}
                onPress={() => handleToggleOrderTiming('now')}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.scheduleModeText,
                    orderScheduleMode === 'now' && styles.scheduleModeTextActive,
                  ]}
                >
                  {tr('⚡ สั่งทันที', '⚡ Order Now')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.scheduleModeBtn,
                  orderScheduleMode === 'scheduled' && styles.scheduleModeBtnActive,
                ]}
                onPress={() => handleToggleOrderTiming('scheduled')}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.scheduleModeText,
                    orderScheduleMode === 'scheduled' && styles.scheduleModeTextActive,
                  ]}
                >
                  {tr('📅 สั่งล่วงหน้า', '📅 Pre-order')}
                </Text>
              </TouchableOpacity>
            </View>

            {orderScheduleMode === 'scheduled' && (
              <View style={styles.scheduleDetailWrap}>
                <View style={styles.scheduleDayRow}>
                  {([
                    { day: 0 as const, label: tr('วันนี้', 'Today') },
                    { day: 1 as const, label: tr('พรุ่งนี้', 'Tomorrow') },
                  ]).map((d) => {
                    const active = scheduleDayOffset === d.day;
                    return (
                      <TouchableOpacity
                        key={d.day}
                        style={[styles.scheduleDayPill, active && styles.scheduleDayPillActive]}
                        onPress={() => handleChangeScheduleDay(d.day)}
                        activeOpacity={0.85}
                      >
                        <Text
                          style={[
                            styles.scheduleDayText,
                            active && styles.scheduleDayTextActive,
                          ]}
                        >
                          {d.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <CompactSelectDropdown
                  label={tr('เลือกเวลาที่ต้องการรับอาหาร', 'Select target receive time')}
                  title={tr('เลือกเวลานัดรับล่วงหน้า', 'Choose Pre-order Time')}
                  placeholder={
                    scheduleSlotOptions.length > 0
                      ? tr('เลือกเวลานัดรับ...', 'Select time slot...')
                      : tr('ไม่มีรอบเวลาวันนี้ (ลองเลือกพรุ่งนี้)', 'No slots left today (try Tomorrow)')
                  }
                  options={scheduleSlotOptions.map((s) => ({
                    value: s.value,
                    label: s.label,
                    sublabel: s.sublabel,
                  }))}
                  value={scheduledForIso || ''}
                  onSelect={(val) => setOrderSchedule('scheduled', String(val))}
                  disabled={scheduleSlotOptions.length === 0}
                />

                {selectedScheduleMeta ? (
                  <Text style={styles.scheduleTimelineNote}>
                    {deliveryMode === 'pickup'
                      ? tr(
                          `📅 นัดรับเองที่ร้าน ${formatScheduledTimeThai(selectedScheduleMeta.scheduledForIso, new Date(), 'th')} • แจ้งร้านเตรียมอาหาร ${formatClockHHMM(selectedScheduleMeta.merchantAlertAtIso)} น. (ไม่มีค่าจัดส่ง ฿0)`,
                          `📅 Self pick-up ${formatScheduledTimeThai(selectedScheduleMeta.scheduledForIso, new Date(), 'en')} • Store alert ${formatClockHHMM(selectedScheduleMeta.merchantAlertAtIso)} (฿0 delivery fee)`
                        )
                      : tr(
                          `📅 นัดรับ ${formatScheduledTimeThai(selectedScheduleMeta.scheduledForIso, new Date(), 'th')} • แจ้งร้านทำอาหาร ${formatClockHHMM(selectedScheduleMeta.merchantAlertAtIso)} น. • ไรเดอร์เข้ารับ ${formatClockHHMM(selectedScheduleMeta.riderDispatchAtIso)} น. (ก่อน 40 นาที)`,
                          `📅 Scheduled ${formatScheduledTimeThai(selectedScheduleMeta.scheduledForIso, new Date(), 'en')} • Store alert ${formatClockHHMM(selectedScheduleMeta.merchantAlertAtIso)} • Rider pickup ${formatClockHHMM(selectedScheduleMeta.riderDispatchAtIso)} (40 min prior)`
                        )}
                  </Text>
                ) : (
                  <Text style={styles.scheduleTimelineNote}>
                    {deliveryMode === 'pickup'
                      ? tr(
                          '🛍️ ระบบจะแจ้งเตือนร้านค้าเตรียมอาหารล่วงหน้าตามเวลานัดรับของคุณ',
                          '🛍️ Store is alerted ahead of your scheduled self pick-up time.'
                        )
                      : tr(
                          '⏰ ระบบจะแจ้งเตือนร้านค้าก่อนเวลาไรเดอร์เข้ารับ (40 นาทีก่อนเวลานัดรับ)',
                          '⏰ Store is alerted right before rider dispatch (40 min before receive time).'
                        )}
                  </Text>
                )}
              </View>
            )}
          </View>

          {isOutOfRange && (
            <View
              style={{
                marginTop: 8,
                padding: 12,
                borderRadius: 12,
                backgroundColor: '#FEF2F2',
                borderWidth: 1,
                borderColor: '#FCA5A5',
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 13, color: '#B91C1C', ...makeFontStyle('900') }}>
                {tr('⚠️ อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม.)', '⚠️ Out of store delivery range (> 25 km)')}
              </Text>
              <Text style={{ fontSize: 12, color: '#7F1D1D', lineHeight: 17 }}>
                {tr(
                  `ระยะทางจริงจากตำแหน่งของคุณคือ ${realDistanceKm} กม. (ค่าส่งระยะนี้ ฿${realDeliveryFee}) — ปิดการสั่งจัดส่งชั่วคราว กรุณาปักหมุดภายในระยะ 25 กม. ในหน้าแรก หรือเปลี่ยนเป็นโหมดรับเองที่ร้าน`,
                  `Distance from your pin is ${realDistanceKm} km (fee ฿${realDeliveryFee}). Move your pin within 25 km on Home or switch to Self Pick-up.`
                )}
              </Text>
              {!isMultiShop && (
                <TouchableOpacity
                  style={{
                    alignSelf: 'flex-start',
                    marginTop: 4,
                    backgroundColor: '#FACC15',
                    borderRadius: 999,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                  }}
                  onPress={() => setDeliveryMode('pickup')}
                  activeOpacity={0.85}
                >
                  <Text style={{ fontSize: 12, color: '#111827', ...makeFontStyle('800') }}>
                    {tr('🛍️ เปลี่ยนเป็นรับเองที่ร้าน (ฟรี ฿0)', '🛍️ Switch to Self Pick-up (฿0)')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Merchant Active Promotions Strip (Live Supabase + View Tracking) */}
          {activePromotions.length > 0 && (
            <View style={styles.promoStripWrap}>
              <Text style={styles.promoStripTitle}>
                {tr(`🔥 โปรโมชั่นจากร้าน (${activePromotions.length})`, `🔥 Store Promotions (${activePromotions.length})`)}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.promoStripRow}
              >
                {activePromotions.map((promo) => (
                  <TouchableOpacity
                    key={`shop-promo-${promo.id}`}
                    style={styles.promoPillCard}
                    activeOpacity={0.85}
                    onPress={() => {
                      setSelectedPromo(promo);
                      void PromotionService.trackPromotionView(promo.id);
                    }}
                  >
                    <View style={styles.promoPillBadge}>
                      <Text style={styles.promoPillBadgeText}>
                        {getPromotionTypeLabel(promo.promo_type, language)}
                      </Text>
                    </View>
                    <Text style={styles.promoPillTitle} numberOfLines={1}>
                      {promo.title}
                    </Text>
                    <Text style={styles.promoPillSub} numberOfLines={1}>
                      {getPromotionSummaryText(promo, language)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Multi-Shop Add-On Banner (Order from up to 5 open shops within <= 5 km in one trip!) */}
          {(shop.isOpen || shopCount > 0) && deliveryMode !== 'pickup' && orderScheduleMode === 'now' && (
            <MultiShopAddOnBanner
              currentViewingMerchantId={shop.id}
              onPressAddShop={() => setShowMultiShopModal(true)}
              onPressSelectExistingShop={(mid) => {
                if (mid !== shop.id) {
                  router.push(`/shop?id=${mid}` as any);
                }
              }}
              compact
            />
          )}

          {/* 3 Section Tabs: เมนูอาหาร | รีวิวร้านค้า | ข้อมูลร้าน */}
          <View style={styles.tabsBar}>
            <TouchableOpacity
              style={styles.tabButton}
              onPress={() => setActiveTab('menu')}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabButtonText, activeTab === 'menu' && styles.tabButtonTextActive]}>
                {tr('เมนูอาหาร', 'Menu')}
              </Text>
              {activeTab === 'menu' && <View style={styles.tabYellowUnderline} />}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.tabButton}
              onPress={() => setActiveTab('reviews')}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabButtonText, activeTab === 'reviews' && styles.tabButtonTextActive]}>
                {tr('รีวิวร้านค้า', 'Reviews')}
              </Text>
              {activeTab === 'reviews' && <View style={styles.tabYellowUnderline} />}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.tabButton}
              onPress={() => setActiveTab('about')}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabButtonText, activeTab === 'about' && styles.tabButtonTextActive]}>
                {tr('ข้อมูลร้าน', 'Info')}
              </Text>
              {activeTab === 'about' && <View style={styles.tabYellowUnderline} />}
            </TouchableOpacity>
          </View>

          {activeTab === 'menu' && (
            <>
              {/* Grab-style Shop Search */}
              <View style={styles.shopSearchWrap}>
                <CleanLineIcon name="search" size={16} color="#9CA3AF" />
                <TextInput
                  style={styles.shopSearchInput}
                  placeholder={tr('ค้นหาเมนูในร้านนี้...', 'Search menu in this store...')}
                  placeholderTextColor="#9CA3AF"
                  value={shopSearch}
                  onChangeText={setShopSearch}
                />
                {shopSearch ? (
                  <TouchableOpacity onPress={() => setShopSearch('')}>
                    <Text style={{ color: '#9CA3AF', fontSize: 13, ...makeFontStyle('700') }}>✕</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              {/* Category Filter Pills */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.categoryPillsRow}
              >
                {[
                  { key: 'all', label: tr('ทั้งหมด', 'All') },
                  { key: 'recommended', label: tr('⭐ เมนูแนะนำ', '⭐ Recommended') },
                  { key: 'main', label: tr('🍲 อาหารจานหลัก', '🍲 Main Dishes') },
                  { key: 'drink', label: tr('🥤 เครื่องดื่ม & ทานเล่น', '🥤 Drinks & Snacks') },
                ].map((cat) => (
                  <TouchableOpacity
                    key={cat.key}
                    style={[styles.catPill, menuFilter === cat.key && styles.catPillActive]}
                    onPress={() => setMenuFilter(cat.key as any)}
                  >
                    <Text style={[styles.catPillText, menuFilter === cat.key && styles.catPillTextActive]}>
                      {cat.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Menu Items List */}
              <View style={styles.menuListWrap}>
                {loadingMenu && menuItems.length === 0 ? (
                  <View style={{ paddingVertical: 28, alignItems: 'center', gap: 8 }}>
                    <ActivityIndicator size="small" color="#FACC15" />
                    <Text style={{ fontSize: 14, color: '#6B7280' }}>
                      {tr('กำลังโหลดรายการเมนู...', 'Loading menu items...')}
                    </Text>
                  </View>
                ) : filteredMenuItems.length === 0 ? (
                  <View style={{ paddingVertical: 28, alignItems: 'center' }}>
                    <Text style={{ fontSize: 14, color: '#6B7280' }}>
                      {tr('ไม่พบรายการอาหารที่ตรงกับคำค้นหา', 'No matching menu items found')}
                    </Text>
                  </View>
                ) : (
                  filteredMenuItems.map((item) => {
                    const soldOut = isMenuItemSoldOut(item);
                    const tracked = item.track_stock === true;
                    const stockQty = Math.max(0, Math.floor(Number(item.stock_quantity ?? 0)));
                    const itemPromo = activePromotions.find(
                      (p) =>
                        p.promo_type === 'item_special_price' &&
                        Array.isArray(p.target_menu_ids) &&
                        p.target_menu_ids.includes(item.id)
                    );
                    return (
                    <View
                      key={item.id}
                      style={[styles.menuItemRow, soldOut && { opacity: 0.52 }]}
                    >
                      <TouchableOpacity
                        style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                        onPress={() => openItemModal(item)}
                        activeOpacity={soldOut ? 1 : 0.85}
                      >
                        <SafeRemoteImage
                          uri={item.image_url}
                          style={styles.menuItemPhoto}
                          fallbackEmoji="🍲"
                          fallbackEmojiSize={24}
                        />

                        <View style={styles.menuItemCenter}>
                          <Text style={styles.menuItemTitle} numberOfLines={1}>
                            {item.name}
                          </Text>
                          {item.description ? (
                            <Text style={styles.menuItemDesc} numberOfLines={1}>
                              {item.description}
                            </Text>
                          ) : null}
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                            {itemPromo && !soldOut ? (
                              (() => {
                                const discAmt = getItemPromoDiscountAmount(item.price, itemPromo);
                                const discountedPrice = Math.max(0, Number((item.price - discAmt).toFixed(2)));
                                return (
                                  <>
                                    <PriceDropTag
                                      originalPrice={item.price}
                                      discountedPrice={discountedPrice}
                                      newStyle={[styles.menuItemPrice, { color: '#15803D' }]}
                                    />
                                    <View style={styles.menuPromoBadge}>
                                      <Text style={styles.menuPromoBadgeText}>
                                        {`🔥 ${getItemPromoShortBadge(itemPromo, language)}`}
                                      </Text>
                                    </View>
                                  </>
                                );
                              })()
                            ) : (
                              <Text style={styles.menuItemPrice}>฿{item.price}</Text>
                            )}
                            {soldOut ? (
                              <Text style={{ fontSize: 11, color: '#DC2626', ...makeFontStyle('800') }}>
                                {tr('หมดสต็อก', 'Sold out')}
                              </Text>
                            ) : tracked ? (
                              <Text
                                style={{
                                  fontSize: 11,
                                  color: stockQty <= CRITICAL_STOCK_THRESHOLD ? '#DC2626' : '#64748B',
                                  ...makeFontStyle('700'),
                                }}
                              >
                                {tr(`คงเหลือ ${stockQty}`, `${stockQty} left`)}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.yellowPlusCircleBtn,
                          soldOut && { backgroundColor: '#E2E8F0' },
                        ]}
                        onPress={() => quickAddItem(item)}
                        activeOpacity={soldOut ? 1 : 0.8}
                        disabled={soldOut}
                      >
                        <Text style={[styles.yellowPlusText, soldOut && { color: '#94A3B8', fontSize: 12 }]}>
                          {soldOut ? tr('หมด', 'Out') : '+'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                    );
                  })
                )}
              </View>
            </>
          )}

          {activeTab === 'reviews' && (
            <View style={styles.tabPanelBox}>
              {loadingReviews ? (
                <View style={{ paddingVertical: 24, alignItems: 'center', gap: 8 }}>
                  <ActivityIndicator size="small" color="#FACC15" />
                  <Text style={{ fontSize: 13, color: '#6B7280' }}>
                    {tr('กำลังโหลดรีวิวจากลูกค้าจริง...', 'Loading verified reviews...')}
                  </Text>
                </View>
              ) : reviews.length === 0 ? (
                <View style={{ paddingVertical: 32, alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 32 }}>⭐</Text>
                  <Text style={{ fontSize: 15, color: '#111827', ...makeFontStyle('700') }}>
                    {tr('ยังไม่มีรีวิวสำหรับร้านนี้', 'No reviews yet')}
                  </Text>
                  <Text style={{ fontSize: 13, color: '#6B7280', textAlign: 'center' }}>
                    {tr(
                      'สั่งอาหารและรับออเดอร์สำเร็จเพื่อเป็นคนแรกที่รีวิวให้กำลังใจร้านค้า',
                      'Complete an order to be the first to review this restaurant!'
                    )}
                  </Text>
                </View>
              ) : (
                reviews.map((rev) => (
                  <View key={rev.id} style={styles.reviewCard}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={styles.reviewUser}>{rev.customerName}</Text>
                      <Text style={styles.reviewRating}>★ {rev.rating.toFixed(1)}</Text>
                    </View>
                    {rev.comment ? (
                      <Text style={styles.reviewComment}>{rev.comment}</Text>
                    ) : null}
                    {rev.createdAt ? (
                      <Text style={styles.reviewDate}>{formatReviewDateThai(rev.createdAt, language)}</Text>
                    ) : null}
                  </View>
                ))
              )}
            </View>
          )}

          {activeTab === 'about' && (
            <View style={styles.tabPanelBox}>
              <Text style={styles.aboutText}>
                {shop.description || tr('ร้านอาหารพาร์ทเนอร์ DUMRI ราคาเท่าหน้าร้านจริง', 'DUMRI partner restaurant with true dine-in menu pricing.')}
              </Text>
              {shop.address ? (
                <Text style={styles.aboutMeta}>{tr(`🏠 ที่ตั้งร้าน: ${shop.address}`, `🏠 Address: ${shop.address}`)}</Text>
              ) : null}
              <Text style={styles.aboutMeta}>
                {deliveryMode === 'pickup'
                  ? tr(
                      `📍 ระยะทางจากคุณ: ${realDistanceKm} กม. • รับเองที่ร้าน: ฟรี ฿0`,
                      `📍 Distance: ${realDistanceKm} km • Self Pick-up: Free ฿0`
                    )
                  : tr(
                      `📍 ระยะทางจากคุณ: ${realDistanceKm} กม. • ค่าส่ง: ฿${realDeliveryFee}`,
                      `📍 Distance: ${realDistanceKm} km • Delivery fee: ฿${realDeliveryFee}`
                    )}
              </Text>
              <Text style={styles.aboutMeta}>
                {tr('🕒 เวลาเตรียมอาหารโดยประมาณ: ', '🕒 Estimated prep time: ')}
                {language === 'en' ? shop.prepTime.replace('นาที', 'min') : shop.prepTime}
              </Text>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Sticky Bottom Cart Bar */}
      <View style={[styles.bottomCartBar, { paddingBottom: sheetBottomPad }]}>
        <TouchableOpacity
          style={styles.bottomCartLeft}
          onPress={() => {
            if (itemCount > 0) router.push('/cart');
          }}
          activeOpacity={0.85}
        >
          <View style={styles.cartIconWrap}>
            <Text style={{ fontSize: 24 }}>🛒</Text>
            {itemCount > 0 && (
              <View style={styles.cartRedBadge}>
                <Text style={styles.cartRedBadgeText}>{itemCount}</Text>
              </View>
            )}
          </View>
          <View style={{ justifyContent: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <RollingCurrencyText
                amount={shopCartPromoResult.netSubtotal}
                prefix="฿"
                textStyle={styles.bottomTotalText}
              />
              {isMultiShop && (
                <View
                  style={{
                    backgroundColor: '#0F172A',
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 999,
                  }}
                >
                  <Text style={{ fontSize: 10.5, color: '#FACC15', ...makeFontStyle('800') }}>
                    {tr(`🛍️ ${shopCount} ร้าน`, `🛍️ ${shopCount} shops`)}
                  </Text>
                </View>
              )}
              {shopCartPromoResult.discountAmount > 0 && (
                <Text
                  style={{
                    fontSize: 12.5,
                    color: '#9CA3AF',
                    textDecorationLine: 'line-through',
                  }}
                >
                  ฿{subtotal}
                </Text>
              )}
            </View>
            {shopCartPromoResult.discountAmount > 0 ? (
              <Text style={{ fontSize: 11, color: '#15803D', ...makeFontStyle('800') }}>
                {tr(
                  `ลดทันที -฿${shopCartPromoResult.discountAmount}`,
                  `Saved -฿${shopCartPromoResult.discountAmount}`
                )}
              </Text>
            ) : shopCartPromoResult.freeGiftText ? (
              <Text style={{ fontSize: 11, color: '#15803D', ...makeFontStyle('800') }} numberOfLines={1}>
                {tr(`🎁 แถม ${shopCartPromoResult.freeGiftText}`, `🎁 Free ${shopCartPromoResult.freeGiftText}`)}
              </Text>
            ) : null}
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.viewCartYellowBtn,
            Platform.OS === 'web' &&
              !isOutOfRange &&
              ({
                backgroundImage:
                  'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
              } as any),
            (itemCount === 0 || isOutOfRange) && styles.viewCartYellowBtnDisabled,
          ]}
          onPress={() => {
            if (isOutOfRange) {
              showAlert(
                tr('อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม.)', 'Outside Delivery Range (> 25 km)'),
                tr(
                  `ระยะทางจริงจากตำแหน่งของคุณคือ ${realDistanceKm} กม. (ค่าส่ง ฿${realDeliveryFee}) กรุณาปักหมุดภายในระยะ 25 กม. จากร้าน หรือเลือกโหมดรับเองที่ร้าน`,
                  `Distance is ${realDistanceKm} km (fee ฿${realDeliveryFee}). Move your pin within 25 km or choose Self Pick-up.`
                )
              );
              return;
            }
            if (itemCount > 0) {
              router.push('/cart');
            } else {
              showAlert(
                tr('ตะกร้าสินค้าว่างเปล่า', 'Cart is Empty'),
                tr('กรุณาแตะปุ่ม + หรือเลือกเมนูอาหารที่ต้องการก่อนดูตะกร้า', 'Please select dishes using + before viewing your cart.')
              );
            }
          }}
          activeOpacity={0.88}
        >
          <Text style={styles.viewCartBtnLabel}>
            {isOutOfRange ? tr('อยู่นอกพื้นที่ส่ง (>25 กม.)', 'Out of range (>25 km)') : tr('ดูตะกร้าสินค้า', 'View Cart')}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Dish Customization Modal */}
      <Modal
        visible={modalVisible}
        transparent
        statusBarTranslucent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPad }]}>
            {selectedItem && (
              <>
                <View
                  style={{
                    width: 44,
                    height: 5,
                    borderRadius: 3,
                    backgroundColor: '#CBD5E1',
                    alignSelf: 'center',
                    marginBottom: 12,
                  }}
                />
                <View style={styles.modalHeaderRow}>
                  <Text style={styles.modalDishTitle} numberOfLines={1}>
                    {selectedItem.name}
                  </Text>
                  <TouchableOpacity onPress={() => setModalVisible(false)} style={styles.modalCloseBtn}>
                    <Text style={styles.modalCloseText}>✕</Text>
                  </TouchableOpacity>
                </View>

                <ScrollView
                  style={{ flex: 1 }}
                  contentContainerStyle={{ paddingBottom: 16 }}
                  showsVerticalScrollIndicator={false}
                >
                  <SafeRemoteImage
                    uri={selectedItem.image_url}
                    style={styles.modalDishImg}
                    fallbackEmoji="🍲"
                    fallbackEmojiSize={40}
                  />
                  <Text style={styles.modalDishDesc}>{selectedItem.description}</Text>

                  {selectedItem.option_groups && selectedItem.option_groups.length > 0 ? (
                    selectedItem.option_groups.map((group) => {
                      const isSingle = group.max_select === 1;
                      const isReq = group.is_required || group.min_select > 0;
                      const currentGroupSelected = selectedOptionsByGroup[group.id] || [];
                      const ruleText = isReq
                        ? isSingle
                          ? tr('บังคับเลือก 1 อย่าง', 'Required • Pick 1')
                          : tr(`บังคับเลือกอย่างน้อย ${Math.max(1, group.min_select)} อย่าง`, `Required • Pick at least ${Math.max(1, group.min_select)}`)
                        : isSingle
                          ? tr('เลือกได้ 1 อย่าง • ไม่บังคับ', 'Optional • Pick 1')
                          : tr(`เลือกได้สูงสุด ${group.max_select} อย่าง • ไม่บังคับ`, `Optional • Up to ${group.max_select}`);

                      return (
                        <View key={group.id} style={{ marginBottom: 8 }}>
                          <Text style={styles.optionsSectionHeader}>
                            {translateFoodOptionText(group.name, language)} ({ruleText})
                          </Text>
                          {group.options.map((opt) => {
                            const checked = currentGroupSelected.some((o) => o.id === opt.id);
                            return (
                              <TouchableOpacity
                                key={opt.id}
                                style={[styles.optionRow, checked && styles.optionRowActive]}
                                onPress={() =>
                                  setSelectedOptionsByGroup((prev) =>
                                    toggleOptionInGroup(prev, group, opt)
                                  )
                                }
                                activeOpacity={0.8}
                              >
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                  {isSingle ? (
                                    <View style={[styles.radioCircle, checked && styles.radioCircleActive]}>
                                      {checked && <View style={styles.radioDot} />}
                                    </View>
                                  ) : (
                                    <View style={[styles.checkboxBox, checked && styles.checkboxBoxActive]}>
                                      {checked && (
                                        <Text style={{ color: '#111827', fontSize: 11, ...makeFontStyle('900') }}>
                                          ✓
                                        </Text>
                                      )}
                                    </View>
                                  )}
                                  <Text style={styles.optionName}>{translateFoodOptionText(opt.name, language)}</Text>
                                </View>
                                <Text style={styles.optionPrice}>+฿{opt.extra_price}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      );
                    })
                  ) : Array.isArray(selectedItem.options) && selectedItem.options.length > 0 ? (
                    <>
                      <Text style={styles.optionsSectionHeader}>{tr('ตัวเลือกเสริม (ไม่บังคับ)', 'Add-ons (Optional)')}</Text>
                      {selectedItem.options.map((opt: CartItemOption) => {
                        const checked = selectedOptions.some((o) => o.id === opt.id);
                        return (
                          <TouchableOpacity
                            key={opt.id}
                            style={[styles.optionRow, checked && styles.optionRowActive]}
                            onPress={() => toggleOption(opt)}
                            activeOpacity={0.8}
                          >
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                              <View style={[styles.checkboxBox, checked && styles.checkboxBoxActive]}>
                                {checked && <Text style={{ color: '#111827', fontSize: 11, ...makeFontStyle('900') }}>✓</Text>}
                              </View>
                              <Text style={styles.optionName}>{translateFoodOptionText(opt.name, language)}</Text>
                            </View>
                            <Text style={styles.optionPrice}>+฿{opt.extra_price}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </>
                  ) : null}

                  <Text style={styles.optionsSectionHeader}>{tr('หมายเหตุถึงร้านค้า', 'Note to Restaurant')}</Text>
                  <TextInput
                    style={styles.noteInput}
                    placeholder={tr('เช่น แยกน้ำแข็ง, ไม่ใส่ผักชี, แยกน้ำซุป...', 'e.g. Separate ice, no coriander...')}
                    placeholderTextColor="#9CA3AF"
                    value={itemNote}
                    onChangeText={setItemNote}
                  />
                </ScrollView>

                <View style={styles.modalBottomBar}>
                  <View style={styles.qtyStepper}>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => setQuantity(Math.max(1, quantity - 1))}
                    >
                      <Text style={styles.qtyBtnLabel}>−</Text>
                    </TouchableOpacity>
                    <AnimatedSlideNumber value={quantity} textStyle={styles.qtyValueText} />
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => {
                        if (!selectedItem) return;
                        const maxCanAdd = getMaxOrderableQuantity(
                          selectedItem,
                          getQtyInCartForItem(selectedItem.id)
                        );
                        if (quantity >= maxCanAdd) {
                          showAlert(
                            tr('เกินจำนวนสต็อกคงเหลือ', 'Stock Limit Reached'),
                            tr(`เมนู "${selectedItem.name}" สั่งได้สูงสุด ${maxCanAdd} ชิ้น`, `Max ${maxCanAdd} available for "${selectedItem.name}".`)
                          );
                          return;
                        }
                        setQuantity(quantity + 1);
                      }}
                    >
                      <Text style={styles.qtyBtnLabel}>+</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    style={styles.modalAddCartBtn}
                    onPress={handleConfirmAddToCart}
                    activeOpacity={0.9}
                  >
                    <Text style={styles.modalAddCartText}>
                      {tr(
                        `เพิ่มลงตะกร้า • ฿${modalDiscountedTotal}`,
                        `Add to Cart • ฿${modalDiscountedTotal}`
                      )}
                      {modalUnitDiscount > 0
                        ? tr(` (ประหยัด ฿${Number((modalUnitDiscount * quantity).toFixed(2))})`, ` (Save ฿${Number((modalUnitDiscount * quantity).toFixed(2))})`)
                        : ''}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Merchant Promotion Detail Modal */}
      <Modal
        visible={Boolean(selectedPromo)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedPromo(null)}
      >
        <View style={styles.promoModalBackdrop}>
          <View style={styles.promoModalCard}>
            {selectedPromo && (
              <>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <View style={styles.promoModalTypePill}>
                    <Text style={styles.promoModalTypeText}>
                      🔥 {getPromotionTypeLabel(selectedPromo.promo_type, language)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setSelectedPromo(null)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Text style={{ fontSize: 18, color: '#64748B', ...makeFontStyle('700') }}>✕</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.promoModalTitle}>{selectedPromo.title}</Text>
                <Text style={styles.promoModalRule}>{getPromotionSummaryText(selectedPromo, language)}</Text>
                {selectedPromo.description ? (
                  <Text style={styles.promoModalDesc}>{selectedPromo.description}</Text>
                ) : null}

                {selectedPromo.promo_type === 'item_special_price' &&
                  Array.isArray(selectedPromo.target_menu_ids) &&
                  selectedPromo.target_menu_ids.length > 0 && (
                    <View style={styles.promoModalItemsWrap}>
                      <Text style={styles.promoModalSectionLabel}>
                        {tr('เมนูที่ร่วมรายการ', 'Eligible Menu Items')}
                      </Text>
                      {menuItems
                        .filter((m) => selectedPromo.target_menu_ids?.includes(m.id))
                        .slice(0, 6)
                        .map((m) => {
                          const savedAmt = getItemPromoDiscountAmount(Number(m.price || 0), selectedPromo);
                          const discountDesc =
                            selectedPromo.discount_unit === 'percent'
                              ? tr(`ลด ${selectedPromo.discount_value}% (-฿${savedAmt})`, `${selectedPromo.discount_value}% off (-฿${savedAmt})`)
                              : tr(`ลด ฿${savedAmt}`, `฿${savedAmt} off`);
                          return (
                            <Text key={`promo-elig-${m.id}`} style={styles.promoModalMeta}>
                              • {m.name} (฿{m.price} → {discountDesc})
                            </Text>
                          );
                        })}
                    </View>
                  )}

                {selectedPromo.ends_at ? (
                  <Text style={styles.promoModalMeta}>
                    {tr(
                      `ใช้ได้ถึง ${new Date(selectedPromo.ends_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })}`,
                      `Valid until ${new Date(selectedPromo.ends_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
                    )}
                  </Text>
                ) : (
                  <Text style={styles.promoModalMeta}>
                    {tr('ใช้ได้จนกว่าร้านจะปิดโปรโมชั่น', 'Available until ended by the store')}
                  </Text>
                )}

                <Text style={styles.promoModalHint}>
                  {tr(
                    'ส่วนลดจากร้านค้าจะถูกหักให้อัตโนมัติตอนชำระเงิน ไม่ต้องกรอกโค้ด (ค่าส่งไรเดอร์ได้รับเต็ม 100%)',
                    'Discount applies automatically at checkout with no promo code (rider receives 100% delivery fee).'
                  )}
                </Text>

                <TouchableOpacity
                  style={styles.promoModalCtaBtn}
                  activeOpacity={0.88}
                  onPress={() => {
                    setSelectedPromo(null);
                    setActiveTab('menu');
                  }}
                >
                  <Text style={styles.promoModalCtaText}>
                    {tr('เลือกเมนูเลย', 'Browse Menu')}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
      {/* Multi-Shop Add-On Picker Modal (up to 5 open shops within <= 5 km, live +฿5 / +฿... badge) */}
      <MultiShopAddOnModal
        visible={showMultiShopModal}
        onClose={() => setShowMultiShopModal(false)}
        anchorCoords={shopCoords}
        onSelectShop={(targetMid, targetShopName) => {
          setShowMultiShopModal(false);
          setCartMerchant(targetMid, targetShopName);
          if (targetMid !== shop.id) {
            router.push(`/shop?id=${targetMid}` as any);
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  scrollView: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollContent: {
    paddingBottom: 110,
  },
  heroImageContainer: {
    width: '100%',
    height: 235,
    position: 'relative',
    backgroundColor: '#E5E7EB',
  },
  heroCoverImg: {
    width: '100%',
    height: '100%',
  },
  heroOverlayTopBar: {
    position: 'absolute',
    top: Platform.OS === 'web' ? 18 : 14,
    left: 18,
    right: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroTopRightGroup: {
    flexDirection: 'row',
    gap: 10,
  },
  floatingCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
  },
  floatingBtnIconText: {
    fontSize: 19,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  contentSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    marginTop: -24,
    paddingHorizontal: 20,
    paddingTop: 22,
  },
  shopTitle: {
    fontSize: 24,
    color: '#111827',
    marginBottom: 6,
    ...makeFontStyle('900'),
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  deliveryModeToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 24,
    padding: 4,
    marginTop: 4,
    marginBottom: 12,
  },
  deliveryModeBtn: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  deliveryModeBtnActive: {
    backgroundColor: '#FACC15',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  deliveryModeBtnText: {
    fontSize: 13,
    color: '#6B7280',
    ...makeFontStyle('700'),
  },
  deliveryModeBtnTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  deliveryClarityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  deliveryClarityDist: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  deliveryClarityRule: {
    fontSize: 12,
    color: '#92400E',
    marginTop: 3,
    ...makeFontStyle('700'),
  },
  deliveryClarityMeta: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 3,
    ...makeFontStyle('500'),
  },
  deliveryClarityFeeBox: {
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#EAB308',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    minWidth: 84,
  },
  deliveryClarityFeeLabel: {
    fontSize: 10.5,
    color: '#1E293B',
    ...makeFontStyle('700'),
  },
  deliveryClarityFeeVal: {
    fontSize: 20,
    color: '#0F172A',
    marginTop: 1,
    ...makeFontStyle('900'),
  },
  starYellow: {
    fontSize: 16,
    color: '#FACC15',
    marginRight: 5,
  },
  ratingScoreText: {
    fontSize: 14,
    color: '#111827',
    marginRight: 5,
    ...makeFontStyle('800'),
  },
  ratingReviewsText: {
    fontSize: 13.5,
    color: '#6B7280',
    ...makeFontStyle('500'),
  },
  deliveryMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  metaBadgeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaEmoji: {
    fontSize: 14,
  },
  metaLabelText: {
    fontSize: 13,
    color: '#374151',
    ...makeFontStyle('600'),
  },
  tabsBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginTop: 6,
    marginBottom: 18,
    gap: 28,
  },
  tabButton: {
    paddingVertical: 10,
    position: 'relative',
  },
  tabButtonText: {
    fontSize: 14.5,
    color: '#6B7280',
    ...makeFontStyle('600'),
  },
  tabButtonTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  tabYellowUnderline: {
    position: 'absolute',
    bottom: -1,
    left: 0,
    right: 0,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: '#FACC15',
  },
  recommendedHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  recommendedTitle: {
    fontSize: 18,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  seeAllSmallText: {
    fontSize: 13,
    color: '#6B7280',
    ...makeFontStyle('600'),
  },
  menuListWrap: {
    gap: 14,
  },
  menuItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  menuItemPhoto: {
    width: 72,
    height: 72,
    borderRadius: 14,
    backgroundColor: '#F3F4F6',
  },
  menuItemCenter: {
    flex: 1,
    marginLeft: 14,
    marginRight: 10,
  },
  menuItemTitle: {
    fontSize: 15.5,
    color: '#111827',
    marginBottom: 3,
    ...makeFontStyle('700'),
  },
  menuItemDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 5,
    ...makeFontStyle('400'),
  },
  menuItemPrice: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  yellowPlusCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 2,
  },
  yellowPlusText: {
    fontSize: 20,
    color: '#111827',
    marginTop: -1,
    ...makeFontStyle('800'),
  },
  tabPanelBox: {
    paddingVertical: 12,
    gap: 12,
  },
  reviewCard: {
    backgroundColor: '#F9FAFB',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  reviewUser: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  reviewRating: {
    fontSize: 13,
    color: '#D97706',
    ...makeFontStyle('800'),
  },
  reviewComment: {
    fontSize: 13,
    color: '#374151',
    marginTop: 6,
  },
  reviewDate: {
    fontSize: 11,
    color: '#9CA3AF',
    marginTop: 4,
  },
  aboutText: {
    fontSize: 14,
    color: '#374151',
    lineHeight: 22,
  },
  aboutMeta: {
    fontSize: 13,
    color: '#4B5563',
    ...makeFontStyle('600'),
  },
  bottomCartBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingHorizontal: 20,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 10,
  },
  bottomCartLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cartIconWrap: {
    position: 'relative',
    padding: 4,
  },
  cartRedBadge: {
    position: 'absolute',
    top: -2,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  cartRedBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    ...makeFontStyle('800'),
  },
  bottomTotalText: {
    fontSize: 20,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  viewCartYellowBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 38,
    paddingVertical: 14,
    borderRadius: 28,
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 3,
  },
  viewCartYellowBtnDisabled: {
    opacity: 0.9,
  },
  viewCartBtnLabel: {
    fontSize: 15.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    height: '78%',
    maxHeight: '88%',
    overflow: 'hidden',
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalDishTitle: {
    fontSize: 18,
    color: '#111827',
    flex: 1,
    ...makeFontStyle('800'),
  },
  modalCloseBtn: {
    padding: 6,
  },
  modalCloseText: {
    fontSize: 18,
    color: '#6B7280',
  },
  modalDishImg: {
    width: '100%',
    height: 200,
    borderRadius: 16,
    marginBottom: 10,
  },
  modalDishDesc: {
    fontSize: 13,
    color: '#4B5563',
    marginBottom: 14,
  },
  optionsSectionHeader: {
    fontSize: 14,
    color: '#111827',
    marginTop: 8,
    marginBottom: 8,
    ...makeFontStyle('800'),
  },
  optionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#F9FAFB',
    marginBottom: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  optionRowActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  optionName: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('600'),
  },
  optionPrice: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  noteInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#111827',
    marginBottom: 14,
  },
  modalBottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 10,
  },
  qtyStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 24,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  qtyBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnLabel: {
    fontSize: 18,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  qtyValueText: {
    fontSize: 15,
    color: '#111827',
    paddingHorizontal: 12,
    ...makeFontStyle('800'),
  },
  modalAddCartBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    paddingVertical: 14,
    borderRadius: 24,
    alignItems: 'center',
  },
  modalAddCartText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  shopSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginHorizontal: 18,
    marginTop: 14,
    marginBottom: 10,
    gap: 8,
  },
  shopSearchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#111827',
    padding: 0,
  },
  categoryPillsRow: {
    paddingHorizontal: 18,
    gap: 8,
    paddingBottom: 12,
  },
  catPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#F3F4F6',
  },
  catPillActive: {
    backgroundColor: '#FDE047',
  },
  catPillText: {
    fontSize: 12.5,
    color: '#4B5563',
    ...makeFontStyle('600'),
  },
  catPillTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#9CA3AF',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  radioCircleActive: {
    borderColor: '#EAB308',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#EAB308',
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.8,
    borderColor: '#9CA3AF',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkboxBoxActive: {
    backgroundColor: '#FDE047',
    borderColor: '#EAB308',
  },
  scheduleBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 10,
    marginBottom: 14,
    gap: 8,
  },
  scheduleModeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  scheduleModeBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
  },
  scheduleModeBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  scheduleModeText: {
    fontSize: 12.5,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  scheduleModeTextActive: {
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  scheduleDetailWrap: {
    gap: 8,
    paddingTop: 4,
  },
  scheduleDayRow: {
    flexDirection: 'row',
    gap: 8,
  },
  scheduleDayPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  scheduleDayPillActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  scheduleDayText: {
    fontSize: 12,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  scheduleDayTextActive: {
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  scheduleTimelineNote: {
    fontSize: 11.5,
    color: '#334155',
    lineHeight: 17,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    ...makeFontStyle('600'),
  },
  promoStripWrap: {
    marginTop: 10,
    marginBottom: 4,
    gap: 6,
  },
  promoStripTitle: {
    fontSize: 12.5,
    color: '#9A3412',
    ...makeFontStyle('800'),
  },
  promoStripRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  promoPillCard: {
    minWidth: 168,
    maxWidth: 220,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  promoPillBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF3C7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    marginBottom: 2,
  },
  promoPillBadgeText: {
    fontSize: 10,
    color: '#B45309',
    ...makeFontStyle('800'),
  },
  promoPillTitle: {
    fontSize: 12.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  promoPillSub: {
    fontSize: 11,
    color: '#15803D',
    ...makeFontStyle('700'),
  },
  menuPromoBadge: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  menuPromoBadgeText: {
    fontSize: 10.5,
    color: '#15803D',
    ...makeFontStyle('800'),
  },
  promoModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  promoModalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    gap: 8,
  },
  promoModalTypePill: {
    backgroundColor: '#FEF3C7',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  promoModalTypeText: {
    fontSize: 11.5,
    color: '#B45309',
    ...makeFontStyle('800'),
  },
  promoModalTitle: {
    fontSize: 17,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  promoModalRule: {
    fontSize: 14,
    color: '#15803D',
    ...makeFontStyle('800'),
  },
  promoModalDesc: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 19,
  },
  promoModalItemsWrap: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    gap: 3,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  promoModalSectionLabel: {
    fontSize: 12,
    color: '#1E293B',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  promoModalMeta: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 17,
  },
  promoModalHint: {
    fontSize: 11.5,
    color: '#065F46',
    backgroundColor: '#ECFDF5',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    lineHeight: 16,
  },
  promoModalCtaBtn: {
    marginTop: 4,
    backgroundColor: '#111827',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  promoModalCtaText: {
    fontSize: 14,
    color: '#FACC15',
    ...makeFontStyle('900'),
  },
});
