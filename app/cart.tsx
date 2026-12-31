import React, { useEffect, useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Image,
  Switch,
  TextInput,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { showAlert } from '../src/utils/alert';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useCart } from '../src/context/CartContext';
import {
  calculatePlatformFee,
  getShopCoordinates,
  LAUNCH_HUB_COORDINATES,
  resolveFoodDeliveryDistanceAndFee,
} from '../src/utils/pricing';
import { useUserLocation, isLocatingPlaceholder } from '../src/utils/userLocation';
import { CleanLineIcon, ServiceTileSvgIcon } from '../src/components/CustomerGrabIcons';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { SafeRemoteImage } from '../src/components/SafeRemoteImage';
import { makeFontStyle } from '../src/theme/typography';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { MerchantProfileService } from '../src/services/merchantProfileService';
import {
  calculateFoodVat,
  DEFAULT_MERCHANT_VAT_CONFIG,
  type MerchantVatConfig,
} from '../src/utils/vat';
import { MenuService } from '../src/services/menuService';
import { getMaxOrderableQuantity, isMenuItemSoldOut } from '../src/utils/menuStock';
import type { MenuItem } from '../src/types/database.types';
import { useLanguage } from '../src/context/LanguageContext';
import { useAuth } from '../src/context/AuthContext';
import {
  DumriCoinService,
  MAX_COINS_PER_ORDER,
  MIN_ORDER_AMOUNT_FOR_REDEEM,
  previewCoinDiscount,
} from '../src/services/dumriCoinService';
import {
  PromotionService,
  getItemPromoShortBadge,
} from '../src/services/promotionService';
import { translateFoodOptionText } from '../src/utils/foodOptionTranslator';
import {
  MultiShopAddOnBanner,
  MultiShopAddOnModal,
} from '../src/components/MultiShopAddOnModal';
import {
  AnimatedSlideNumber,
  RollingCurrencyText,
} from '../src/components/DumriNumberMotions';
import {
  calculateMultiShopBundlePricing,
  MAX_INTER_SHOP_RADIUS_KM,
  type BundleShopCoordinateInput,
} from '../src/utils/multiShopBundle';
import { formatScheduledTimeThai } from '../src/utils/scheduledOrder';
import type { StorePromotion } from '../src/types/database.types';

export default function CustomerCartScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { profile } = useAuth();
  const [coinBalance, setCoinBalance] = useState<number>(0);
  const [coinBahtPerCoin, setCoinBahtPerCoin] = useState<number>(0);
  const [coinMaxPerOrder, setCoinMaxPerOrder] = useState<number>(MAX_COINS_PER_ORDER);
  const [coinMinRedeem, setCoinMinRedeem] = useState<number>(MIN_ORDER_AMOUNT_FOR_REDEEM);
  const [coinMonthlyRemaining, setCoinMonthlyRemaining] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    if (!profile?.id) {
      setCoinBalance(0);
      return;
    }
    DumriCoinService.getCoinSummary(Number(profile.id))
      .then((s) => {
        if (!alive) return;
        setCoinBalance(Math.max(0, Math.floor(Number(s.coins) || 0)));
        setCoinBahtPerCoin(Math.max(0, Number(s.maxRedemptionBahtPerCoin) || 0));
        setCoinMaxPerOrder(Math.max(1, Math.min(5, Math.floor(Number(s.maxCoinsPerOrder) || MAX_COINS_PER_ORDER))));
        setCoinMinRedeem(Math.max(0, Number(s.minOrderAmountForRedeem) || 0));
        setCoinMonthlyRemaining(s.monthlyBudgetRemainingThb ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [profile?.id]);
  const {
    items,
    subtotal,
    updateQuantity,
    removeItem,
    removeShopBucket,
    clearCart,
    addItem,
    merchantName,
    merchantId,
    shopBuckets,
    shopCount,
    isMultiShop,
    setCartMerchant,
    deliveryMode,
    setDeliveryMode,
    orderNote,
    setOrderNote,
    requestCutlery,
    setRequestCutlery,
    orderScheduleMode,
    scheduledForIso,
  } = useCart();
  const { locationName, coords } = useUserLocation();
  const sheetBottomPad = useSafeSheetPadding(16);

  const [storeMenu, setStoreMenu] = useState<MenuItem[]>([]);
  const [shopPromos, setShopPromos] = useState<StorePromotion[]>([]);
  const [resolvedShopName, setResolvedShopName] = useState<string>('');
  const [showMultiShopModal, setShowMultiShopModal] = useState(false);
  const [multiCoordsMap, setMultiCoordsMap] = useState<Record<number, { lat: number; lng: number }>>({});
  const [multiPromosMap, setMultiPromosMap] = useState<Record<number, StorePromotion[]>>({});
  const [multiVatMap, setMultiVatMap] = useState<Record<number, MerchantVatConfig>>({});

  useEffect(() => {
    if (!merchantId || merchantId <= 0) {
      setStoreMenu([]);
      return;
    }
    MenuService.getMenuItems(merchantId)
      .then((m) => {
        setStoreMenu(Array.isArray(m) ? m : []);
      })
      .catch(() => setStoreMenu([]));
  }, [merchantId]);

  const recommendedItems = useMemo(() => {
    const inCartIds = new Set(items.map((i) => i.item.id));
    return storeMenu
      .filter((m: MenuItem) => !isMenuItemSoldOut(m) && !inCartIds.has(m.id))
      .slice(0, 6);
  }, [storeMenu, items]);
  const [merchantVat, setMerchantVat] = useState<MerchantVatConfig>(DEFAULT_MERCHANT_VAT_CONFIG);
  const [shopCoords, setShopCoords] = useState<{ lat: number; lng: number }>(
    () =>
      (merchantId && merchantId > 0
        ? MerchantProfileService.getCachedMerchantCoordinates(merchantId)
        : null) || LAUNCH_HUB_COORDINATES.siThat
  );

  useEffect(() => {
    if (!merchantId || merchantId <= 0) {
      setShopPromos([]);
      setResolvedShopName('');
      return;
    }
    let active = true;
    MerchantProfileService.getMerchantVatConfig(merchantId)
      .then((cfg) => {
        if (active) setMerchantVat(cfg);
      })
      .catch(() => {});
    MerchantProfileService.getMerchantCoordinates(merchantId)
      .then((c) => {
        if (active) setShopCoords(c);
      })
      .catch(() => {});
    PromotionService.getActivePromotions(merchantId)
      .then((promos) => {
        if (active) setShopPromos(promos);
      })
      .catch(() => {});
    if (!merchantName || merchantName === 'ร้านอาหาร') {
      MerchantProfileService.getPublicMerchant(merchantId)
        .then((m) => {
          if (active && m?.shop_name) {
            setResolvedShopName(String(m.shop_name));
            if (setCartMerchant) {
              setCartMerchant(merchantId, String(m.shop_name));
            }
          }
        })
        .catch(() => {});
    } else {
      setResolvedShopName(merchantName);
    }
    const unsubPromos = PromotionService.subscribe((all, updatedMerchantId) => {
      if (active && (!updatedMerchantId || updatedMerchantId === merchantId)) {
        setShopPromos(all.filter((p) => p.is_active && p.merchant_id === merchantId));
      }
    });
    return () => {
      active = false;
      unsubPromos();
    };
  }, [merchantId, merchantName]);

  const displayShopName = isMultiShop
    ? tr(`สั่งพ่วง ${shopCount} ร้านค้าในครั้งเดียว`, `Multi-Shop Bundle (${shopCount} Stores)`)
    : (merchantName && merchantName !== 'ร้านอาหาร' ? merchantName : '') ||
      resolvedShopName ||
      tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant');

  useEffect(() => {
    if (!isMultiShop || shopBuckets.length < 2) return;
    let alive = true;
    (async () => {
      const nextCoords: Record<number, { lat: number; lng: number }> = {};
      const nextVat: Record<number, MerchantVatConfig> = {};
      const [batchedPromos] = await Promise.all([
        PromotionService.getActivePromotionsForMerchants(
          shopBuckets.map((b) => b.merchantId)
        ).catch(() => ({} as Record<number, StorePromotion[]>)),
        ...shopBuckets.map(async (b) => {
          const [c, v] = await Promise.all([
            MerchantProfileService.getMerchantCoordinates(b.merchantId).catch(
              () => LAUNCH_HUB_COORDINATES.siThat
            ),
            MerchantProfileService.getMerchantVatConfig(b.merchantId).catch(
              () => DEFAULT_MERCHANT_VAT_CONFIG
            ),
          ]);
          nextCoords[b.merchantId] = c;
          nextVat[b.merchantId] = v;
        }),
      ]);
      if (alive) {
        setMultiCoordsMap(nextCoords);
        setMultiPromosMap(batchedPromos);
        setMultiVatMap(nextVat);
      }
    })();
    return () => {
      alive = false;
    };
  }, [isMultiShop, shopBuckets]);

  const promoResult = PromotionService.calculateDiscount({
    subtotal,
    items,
    promotions: shopPromos,
  });

  const userLat = coords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat;
  const userLng = coords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng;

  const multiBundleCalc = useMemo(() => {
    if (!isMultiShop || shopBuckets.length < 2) return null;
    const coordInputs: BundleShopCoordinateInput[] = shopBuckets.map((b) => {
      const c =
        multiCoordsMap[b.merchantId] ||
        MerchantProfileService.getCachedMerchantCoordinates(b.merchantId) ||
        LAUNCH_HUB_COORDINATES.siThat;
      return {
        merchantId: b.merchantId,
        merchantName: b.merchantName,
        lat: c.lat,
        lng: c.lng,
      };
    });
    const quote = calculateMultiShopBundlePricing(
      coordInputs,
      { lat: userLat, lng: userLng },
      'delivery'
    );
    let totalDiscount = 0;
    let totalVat = 0;
    let totalFoodPayable = 0;
    for (const b of shopBuckets) {
      const promos = multiPromosMap[b.merchantId] || [];
      const pr = PromotionService.calculateDiscount({
        subtotal: b.subtotal,
        items: b.items,
        promotions: promos,
      });
      totalDiscount = Number((totalDiscount + pr.discountAmount).toFixed(2));
      const vc = calculateFoodVat(
        pr.netSubtotal,
        multiVatMap[b.merchantId] || DEFAULT_MERCHANT_VAT_CONFIG
      );
      totalVat = Number((totalVat + vc.vatAmount).toFixed(2));
      totalFoodPayable = Number((totalFoodPayable + vc.foodTotalWithVat).toFixed(2));
    }
    return {
      quote,
      totalDiscount,
      totalVat,
      totalFoodPayable,
      grandTotal: Number((totalFoodPayable + quote.totalDeliveryFee + quote.platformFee).toFixed(2)),
    };
  }, [isMultiShop, shopBuckets, multiCoordsMap, multiPromosMap, multiVatMap, userLat, userLng]);

  const discountAmount = multiBundleCalc ? multiBundleCalc.totalDiscount : promoResult.discountAmount;
  const appliedPromotion = isMultiShop ? null : promoResult.appliedPromotion;
  const freeGiftText = isMultiShop ? null : promoResult.freeGiftText;
  const netSubtotal = multiBundleCalc
    ? Number(Math.max(0, subtotal - multiBundleCalc.totalDiscount).toFixed(2))
    : promoResult.netSubtotal;

  const isPickup = !isMultiShop && deliveryMode === 'pickup';
  const distQuote = resolveFoodDeliveryDistanceAndFee(
    shopCoords,
    { lat: userLat, lng: userLng },
    deliveryMode
  );
  const estimatedDistance = multiBundleCalc
    ? multiBundleCalc.quote.baseDistanceKm
    : distQuote.distanceKm;
  const deliveryFee = multiBundleCalc
    ? multiBundleCalc.quote.totalDeliveryFee
    : distQuote.deliveryFee;
  const isInterShopTooFar = Boolean(multiBundleCalc?.quote.hasInterShopOutOfRange);
  const isOutOfRange = multiBundleCalc
    ? multiBundleCalc.quote.hasCustomerOutOfRange || isInterShopTooFar
    : distQuote.isOutOfRange;
  const vatCalc = calculateFoodVat(netSubtotal, merchantVat);
  const platformFee = multiBundleCalc
    ? multiBundleCalc.quote.platformFee
    : calculatePlatformFee(vatCalc.preVatAmount);
  const totalAmount =
    subtotal > 0
      ? multiBundleCalc
        ? multiBundleCalc.grandTotal
        : Number((vatCalc.foodTotalWithVat + deliveryFee + platformFee).toFixed(2))
      : 0;

  if (items.length === 0) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace('/(customer)');
            }}
            style={styles.headerIconBtn}
          >
            <CleanLineIcon name="arrow-left" size={22} color="#111827" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{tr('ตะกร้าอาหาร', 'Your Cart')}</Text>
          <View style={styles.headerIconBtn} />
        </View>

        <View style={styles.emptyWrap}>
          <View style={styles.emptyCircle}>
            <Text style={{ fontSize: 44 }}>🛒</Text>
          </View>
          <Text style={styles.emptyTitle}>{tr('ยังไม่มีสินค้าในตะกร้า', 'Your cart is empty')}</Text>
          <Text style={styles.emptySub}>
            {tr(
              'เลือกร้านอาหารอร่อยใกล้ตัวคุณและเพิ่มเมนูโปรดลงในตะกร้าได้เลย',
              'Browse delicious restaurants nearby and add your favourite dishes.'
            )}
          </Text>
          <TouchableOpacity
            style={styles.browseYellowBtn}
            onPress={() => router.replace('/(customer)')}
            activeOpacity={0.88}
          >
            <Text style={styles.browseYellowBtnText}>{tr('เลือกดูร้านอาหาร', 'Browse Restaurants')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      {/* Top Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/(customer)');
          }}
          style={styles.headerIconBtn}
          activeOpacity={0.75}
        >
          <CleanLineIcon name="arrow-left" size={22} color="#111827" />
        </TouchableOpacity>

        <View style={{ alignItems: 'center' }}>
          <Text style={styles.headerTitle}>{tr('ตะกร้าอาหาร', 'Your Cart')}</Text>
          <Text style={styles.headerShopSubtitle} numberOfLines={1}>
            {displayShopName}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="customer" topic="customer_cart_multishop" compact />
          <TouchableOpacity
            onPress={clearCart}
            style={styles.headerIconBtn}
            activeOpacity={0.75}
          >
            <CleanLineIcon name="trash" size={20} color="#EF4444" />
          </TouchableOpacity>
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Grab-style Merchant Header & Add More Button */}
        <View style={styles.shopHeaderCard}>
          <View style={styles.shopHeaderLeft}>
            <View style={styles.shopAvatarCircle}>
              <Text style={{ fontSize: 20 }}>🍽️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.shopNameBold} numberOfLines={1}>
                {displayShopName}
              </Text>
              <Text style={styles.shopMetaRow}>
                {tr(`🕒 25-30 นาที • 📍 ${estimatedDistance} กม.`, `🕒 25-30 min • 📍 ${estimatedDistance} km`)}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.addMoreBtn}
            onPress={() => {
              if (isMultiShop) {
                setShowMultiShopModal(true);
              } else if (merchantId) {
                router.push(`/shop?id=${merchantId}`);
              } else {
                router.push('/(customer)');
              }
            }}
            activeOpacity={0.8}
          >
            <Text style={styles.addMoreBtnText}>
              {isMultiShop ? tr('+ เลือกร้านเพิ่ม', '+ Add Store') : tr('+ สั่งเพิ่ม', '+ Add items')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Multi-Shop Add-On Banner (Order up to 5 open shops within <= 5 km) */}
        {!isPickup && orderScheduleMode === 'now' && (
          <MultiShopAddOnBanner
            onPressAddShop={() => setShowMultiShopModal(true)}
            onPressSelectExistingShop={(mid) => router.push(`/shop?id=${mid}` as any)}
            compact
          />
        )}

        {isMultiShop && (
          <View
            style={{
              backgroundColor: '#F8FAFC',
              borderWidth: 1,
              borderColor: '#E2E8F0',
              borderRadius: 14,
              padding: 12,
              marginBottom: 12,
              gap: 8,
            }}
          >
            <Text style={{ fontSize: 13, color: '#0F172A', ...makeFontStyle('800') }}>
              {tr(
                `🛵 ลำดับจุดแวะรับอัตโนมัติ (${shopCount} ร้าน • ไม่ย้อนศร)`,
                `🛵 Optimized Multi-Shop Stops (${shopCount} Stores)`
              )}
            </Text>
            {(multiBundleCalc?.quote.orderedStops || []).map((st) => (
              <View
                key={`cart-stop-${st.merchantId}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <TouchableOpacity
                  style={{ flex: 1 }}
                  onPress={() => router.push(`/shop?id=${st.merchantId}` as any)}
                >
                  <Text style={{ fontSize: 12.5, color: '#1E293B', ...makeFontStyle('700') }} numberOfLines={1}>
                    {st.sequence}. {st.merchantName}
                  </Text>
                  <Text style={{ fontSize: 11, color: st.exceedsInterShopRadius ? '#DC2626' : '#64748B' }}>
                    {st.sequence === 1
                      ? tr(`จุดเริ่มต้น (ห่างจุดส่ง ${st.distToCustomerKm} กม.)`, `Start (${st.distToCustomerKm} km to drop-off)`)
                      : tr(`ห่างจุดก่อนหน้า ${st.hopDistanceKm} กม.`, `${st.hopDistanceKm} km from prev stop`)}
                  </Text>
                </TouchableOpacity>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 12, color: '#15803D', ...makeFontStyle('800') }}>
                    {st.sequence === 1 ? `฿${st.deliveryFeeShare}` : `+฿${st.hopFee}`}
                  </Text>
                  <TouchableOpacity
                    onPress={() => removeShopBucket(st.merchantId)}
                    style={{
                      backgroundColor: '#FEE2E2',
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 8,
                    }}
                  >
                    <Text style={{ fontSize: 11, color: '#B91C1C', ...makeFontStyle('800') }}>
                      {tr('ลบร้าน', 'Remove')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Delivery Mode Toggle: Delivery vs Pick-up */}
        <View style={styles.deliveryModeToggleRow}>
          <TouchableOpacity
            style={[styles.deliveryModeBtn, deliveryMode === 'delivery' && styles.deliveryModeBtnActive]}
            onPress={() => setDeliveryMode('delivery')}
            activeOpacity={0.85}
          >
            <Text style={[styles.deliveryModeBtnText, deliveryMode === 'delivery' && styles.deliveryModeBtnTextActive]}>
              {tr('🛵 เดลิเวอรี (ส่งถึงที่)', '🛵 Delivery')}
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

        {!isMultiShop && orderScheduleMode === 'scheduled' && (
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              backgroundColor: '#FEFCE8',
              borderWidth: 1,
              borderColor: '#FDE047',
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
              marginBottom: 12,
            }}
            onPress={() => router.push('/checkout')}
            activeOpacity={0.85}
          >
            <Text
              style={{ flex: 1, fontSize: 12.5, color: '#854D0E', ...makeFontStyle('800') }}
              numberOfLines={1}
            >
              {scheduledForIso
                ? tr(
                    `📅 โหมดสั่งล่วงหน้า • นัดรับ ${formatScheduledTimeThai(scheduledForIso, new Date(), 'th')}`,
                    `📅 Pre-order • Receive ${formatScheduledTimeThai(scheduledForIso, new Date(), 'en')}`
                  )
                : tr(
                    '📅 โหมดสั่งล่วงหน้า • กรุณาเลือกเวลานัดรับในหน้าชำระเงิน',
                    '📅 Pre-order • Select receive time at checkout'
                  )}
            </Text>
            <Text style={{ fontSize: 12, color: '#B45309', ...makeFontStyle('800') }}>
              {tr('เปลี่ยนเวลา ›', 'Change ›')}
            </Text>
          </TouchableOpacity>
        )}

        {/* Delivery Address Preview Bar OR Pickup Banner */}
        {isPickup ? (
          <View style={styles.pickupBannerCard}>
            <View style={styles.pickupBannerIconCircle}>
              <Text style={{ fontSize: 20 }}>🛍️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.pickupBannerTitle}>
                {tr('รับอาหารเองที่ร้าน (ไม่มีค่าจัดส่ง ฿0)', 'Self Pick-up (฿0 delivery fee)')}
              </Text>
              <Text style={styles.pickupBannerSub}>
                {tr(
                  'ชำระพร้อมเพย์ QR ล่วงหน้า • รับที่หน้าร้านเมื่อปรุงเสร็จ',
                  'Pay PromptPay QR ahead • Pick up when ready'
                )}
              </Text>
            </View>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.deliveryLocationCard}
            onPress={() => router.push('/checkout')}
            activeOpacity={0.85}
          >
            <View style={styles.locIconWrap}>
              <CleanLineIcon name="pin" size={18} color="#111827" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.locLabel}>{tr('จัดส่งไปที่', 'Deliver to')}</Text>
              <Text style={styles.locAddress} numberOfLines={1}>
                {locationName && !isLocatingPlaceholder(locationName)
                  ? locationName
                  : tr('กำลังจับพิกัดตำแหน่งปัจจุบัน...', 'Locating your current GPS...')}
              </Text>
            </View>
            <Text style={styles.locChangeText}>{tr('ตรวจสอบหมุด ›', 'Check pin ›')}</Text>
          </TouchableOpacity>
        )}

        {/* Cart Items Section */}
        <View style={styles.cartItemsSection}>
          <Text style={styles.sectionHeaderTitle}>
            {tr(`รายการอาหารที่เลือก (${items.length} รายการ)`, `Selected Items (${items.length})`)}
          </Text>
          {items.map((cartItem) => (
            <View key={cartItem.id} style={styles.cartItemCard}>
              {cartItem.item.image_url ? (
                <Image
                  source={{ uri: cartItem.item.image_url }}
                  style={styles.itemPhoto}
                />
              ) : (
                <View style={[styles.itemPhoto, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#FEF9C3' }]}>
                  <Text style={{ fontSize: 24 }}>🍲</Text>
                </View>
              )}

              <View style={styles.itemMiddle}>
                {isMultiShop && (
                  <Text
                    style={{
                      fontSize: 11,
                      color: '#B45309',
                      marginBottom: 2,
                      ...makeFontStyle('800'),
                    }}
                    numberOfLines={1}
                  >
                    🏪 {cartItem.merchantName}
                  </Text>
                )}
                <Text style={styles.itemTitle} numberOfLines={1}>
                  {cartItem.item.name}
                </Text>
                {cartItem.options.length > 0 && (
                  <Text style={styles.itemOptionsText} numberOfLines={2}>
                    {cartItem.options.map((o) => `+ ${translateFoodOptionText(o.name, language)}`).join(', ')}
                  </Text>
                )}
                {cartItem.note ? (
                  <Text style={styles.itemNoteText} numberOfLines={1}>
                    📝 {cartItem.note}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text style={styles.itemPriceText}>฿{cartItem.lineTotal}</Text>
                  {(() => {
                    const activeItemPromos = isMultiShop
                      ? multiPromosMap[cartItem.merchantId] || []
                      : shopPromos;
                    const itemPromo = activeItemPromos.find(
                      (p) =>
                        p.promo_type === 'item_special_price' &&
                        Array.isArray(p.target_menu_ids) &&
                        p.target_menu_ids.includes(cartItem.item.id)
                    );
                    if (!itemPromo) return null;
                    return (
                      <View
                        style={{
                          backgroundColor: '#DCFCE7',
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 6,
                        }}
                      >
                        <Text style={{ fontSize: 10.5, color: '#15803D', ...makeFontStyle('800') }}>
                          {`🔥 ${getItemPromoShortBadge(itemPromo, language)}`}
                        </Text>
                      </View>
                    );
                  })()}
                </View>
                {cartItem.item.track_stock === true && (
                  <Text
                    style={{
                      fontSize: 11,
                      color: (cartItem.item.stock_quantity ?? 0) <= 2 ? '#DC2626' : '#64748B',
                      marginBottom: 4,
                      ...makeFontStyle('700'),
                    }}
                  >
                    {tr(`สต็อกคงเหลือ ${Math.max(0, Number(cartItem.item.stock_quantity ?? 0))} ชิ้น`, `Stock left: ${Math.max(0, Number(cartItem.item.stock_quantity ?? 0))}`)}
                  </Text>
                )}

                {/* Quantity Stepper Pill */}
                <View style={styles.stepperPill}>
                  <TouchableOpacity
                    style={styles.stepperBtn}
                    onPress={() => updateQuantity(cartItem.id, cartItem.quantity - 1)}
                  >
                    <Text style={styles.stepperBtnText}>−</Text>
                  </TouchableOpacity>
                  <AnimatedSlideNumber value={cartItem.quantity} textStyle={styles.stepperCount} />
                  <TouchableOpacity
                    style={[
                      styles.stepperBtn,
                      (() => {
                        const liveMenu = storeMenu.find((m) => m.id === cartItem.item.id) || cartItem.item;
                        const totalSameItem = items
                          .filter((ci) => ci.item.id === cartItem.item.id)
                          .reduce((s, ci) => s + ci.quantity, 0);
                        return getMaxOrderableQuantity(liveMenu, totalSameItem) <= 0
                          ? { opacity: 0.35 }
                          : null;
                      })(),
                    ]}
                    onPress={() => {
                      const liveMenu = storeMenu.find((m) => m.id === cartItem.item.id) || cartItem.item;
                      const totalSameItem = items
                        .filter((ci) => ci.item.id === cartItem.item.id)
                        .reduce((s, ci) => s + ci.quantity, 0);
                      if (getMaxOrderableQuantity(liveMenu, totalSameItem) <= 0) {
                        showAlert(
                          tr('เกินจำนวนสต็อกคงเหลือ', 'Stock Limit Reached'),
                          tr(
                            `เมนู "${liveMenu.name}" คงเหลือเพียง ${liveMenu.stock_quantity ?? 0} ชิ้น`,
                            `Only ${liveMenu.stock_quantity ?? 0} left for "${liveMenu.name}".`
                          )
                        );
                        return;
                      }
                      updateQuantity(cartItem.id, cartItem.quantity + 1);
                    }}
                  >
                    <Text style={styles.stepperBtnText}>+</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <TouchableOpacity
                style={styles.itemTrashCircle}
                onPress={() => removeItem(cartItem.id)}
                activeOpacity={0.75}
              >
                <CleanLineIcon name="trash" size={16} color="#6B7280" />
              </TouchableOpacity>
            </View>
          ))}
        </View>

        {/* Grab-Style Cutlery Request Toggle */}
        <View style={styles.cutleryCard}>
          <View style={styles.cutleryLeft}>
            <View style={styles.cutleryIconCircle}>
              <Text style={{ fontSize: 18 }}>🌱</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cutleryTitle}>{tr('ขอรับช้อนส้อมพลาสติก', 'Request plastic cutlery')}</Text>
              <Text style={styles.cutlerySub}>
                {tr(
                  'ร่วมมือลดขยะพลาสติก ร้านค้าจะไม่จัดส่งช้อนส้อมหากปิดตัวเลือกนี้',
                  'Help reduce plastic waste. Turn off if you do not need cutlery.'
                )}
              </Text>
            </View>
          </View>
          <Switch
            value={requestCutlery}
            onValueChange={setRequestCutlery}
            trackColor={{ false: '#E5E7EB', true: '#FDE047' }}
            thumbColor={requestCutlery ? '#CA8A04' : '#FFFFFF'}
          />
        </View>

        {/* Special Instructions Note */}
        <View style={styles.noteSection}>
          <Text style={styles.noteLabel}>{tr('ข้อความหรือคำแนะนำเพิ่มเติมถึงร้านค้า', 'Special instructions for restaurant')}</Text>
          <TextInput
            style={styles.noteInput}
            placeholder={tr('เช่น แยกพริก, ขอจานกระดาษ, วางไว้ที่โต๊ะ...', 'e.g. Chili on the side, paper plates...')}
            placeholderTextColor="#9CA3AF"
            value={orderNote}
            onChangeText={setOrderNote}
          />
        </View>

        {/* Rule #30: Fair Price Policy Notice (No promo codes / no free delivery distortion) */}
        <View style={styles.promoSection}>
          <View style={[styles.promoInputRow, { paddingVertical: 10, paddingHorizontal: 12 }]}>
            <View style={{ marginRight: 10 }}>
              <Text style={{ fontSize: 18 }}>🤝</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13, color: '#111827', ...makeFontStyle('800') }}>
                {tr(
                  'นโยบายราคายุติธรรม DUMRI (ไม่มีโค้ดส่วนลด / ไม่มีส่งฟรี)',
                  'DUMRI Fair Price Policy (No promo markups)'
                )}
              </Text>
              <Text style={{ fontSize: 11.5, color: '#4B5563', marginTop: 2, lineHeight: 16 }}>
                {tr(
                  'ราคาอาหารเท่าหน้าร้านจริง คิดค่าส่งตามระยะทางจริง และร้านค้าไม่ต้องบวกราคาเพิ่ม',
                  'Same price as dine-in menu, transparent distance-based delivery fee.'
                )}
              </Text>
            </View>
          </View>
        </View>

        {/* Upsell Recommendations Carousel from current merchant */}
        {recommendedItems.length > 0 && (
          <>
            <View style={styles.upsellHeaderRow}>
              <Text style={styles.upsellTitle}>{tr('เมนูแนะนำเพิ่มเติมจากร้านนี้', 'Recommended from this store')}</Text>
              <TouchableOpacity
                onPress={() => router.push(merchantId ? `/shop?id=${merchantId}` : '/(customer)')}
                activeOpacity={0.7}
              >
                <Text style={styles.seeAllText}>{tr('ดูทั้งหมด ›', 'See all ›')}</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.upsellScrollRow}
            >
              {recommendedItems.map((rec: MenuItem) => (
                <TouchableOpacity
                  key={rec.id}
                  style={styles.upsellCard}
                  onPress={() => {
                    const hasRequiredOptions = Boolean(
                      rec.option_groups?.some((g) => g.is_required || g.min_select > 0)
                    );
                    if (hasRequiredOptions && merchantId) {
                      router.push(`/shop?id=${merchantId}` as any);
                      return;
                    }
                    addItem(rec, 1, [], '', merchantName || resolvedShopName || undefined);
                  }}
                  activeOpacity={0.85}
                >
                  <SafeRemoteImage
                    uri={rec.image_url}
                    style={styles.upsellImg}
                    fallbackEmoji="🍲"
                    fallbackEmojiSize={24}
                  />
                  <Text style={styles.upsellName} numberOfLines={1}>
                    {rec.name}
                  </Text>
                  <Text style={styles.upsellPrice}>฿{rec.price}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </>
        )}

        {/* Price Breakdown Summary */}
        <View style={styles.summarySection}>
          <Text style={styles.summaryHeading}>{tr('สรุปยอดคำสั่งซื้อ', 'Order Summary')}</Text>

          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>
              {multiBundleCalc
                ? multiBundleCalc.totalVat > 0
                  ? tr('ค่าอาหารรวม (ก่อน VAT)', 'Combined Subtotal (excl. VAT)')
                  : tr('ค่าอาหารรวม', 'Combined Subtotal')
                : vatCalc.vatEnabled
                ? tr('ค่าอาหาร (ก่อน VAT)', 'Subtotal (excl. VAT)')
                : tr('ค่าอาหารรวม', 'Subtotal')}
            </Text>
            <Text style={styles.summaryValue}>
              ฿
              {multiBundleCalc
                ? multiBundleCalc.totalVat > 0
                  ? (multiBundleCalc.totalFoodPayable + multiBundleCalc.totalDiscount - multiBundleCalc.totalVat).toFixed(2)
                  : subtotal
                : vatCalc.vatEnabled
                ? vatCalc.preVatAmount.toFixed(2)
                : subtotal}
            </Text>
          </View>

          {discountAmount > 0 && (
            <View style={styles.summaryRow}>
              <Text
                style={[styles.summaryLabel, { color: '#16A34A', flex: 1, marginRight: 8 }]}
                numberOfLines={1}
              >
                {appliedPromotion
                  ? tr(
                      `🔥 ส่วนลดโปรโมชั่นร้านค้า (${appliedPromotion.title})`,
                      `🔥 Store Promo (${appliedPromotion.title})`
                    )
                  : tr('🔥 ส่วนลดโปรโมชั่นร้านค้า', '🔥 Store Promotion Discount')}
              </Text>
              <Text style={[styles.summaryValue, { color: '#16A34A', ...makeFontStyle('800') }]}>
                -฿{discountAmount}
              </Text>
            </View>
          )}

          {freeGiftText ? (
            <View style={styles.summaryRow}>
              <Text
                style={[styles.summaryLabel, { color: '#15803D', flex: 1, marginRight: 8 }]}
                numberOfLines={1}
              >
                {tr(`🎁 แถมฟรีจากร้าน: ${freeGiftText}`, `🎁 Free gift: ${freeGiftText}`)}
              </Text>
              <Text style={[styles.summaryValue, { color: '#15803D', ...makeFontStyle('800') }]}>
                {tr('ฟรี', 'Free')}
              </Text>
            </View>
          ) : null}

          {multiBundleCalc ? (
            multiBundleCalc.totalVat > 0 && (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>
                  {tr('ภาษีมูลค่าเพิ่มร้านค้ารวม (VAT)', 'Combined Merchant VAT')}
                </Text>
                <Text style={styles.summaryValue}>฿{multiBundleCalc.totalVat.toFixed(2)}</Text>
              </View>
            )
          ) : (
            vatCalc.vatEnabled &&
            vatCalc.vatAmount > 0 && (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>
                  {tr(`ภาษีมูลค่าเพิ่มร้านค้า (VAT ${vatCalc.vatRate}%)`, `Merchant VAT (${vatCalc.vatRate}%)`)}
                </Text>
                <Text style={styles.summaryValue}>฿{vatCalc.vatAmount.toFixed(2)}</Text>
              </View>
            )
          )}

          <View style={styles.summaryRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, paddingRight: 8 }}>
              {isPickup ? (
                <Text style={{ fontSize: 16 }}>🛍️</Text>
              ) : (
                <ServiceTileSvgIcon type="bike" size={20} />
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.summaryLabel}>
                  {isPickup
                    ? tr('ค่าจัดส่ง (รับเองที่ร้าน)', 'Delivery Fee (Self Pick-up)')
                    : multiBundleCalc
                    ? tr(
                        `ค่าจัดส่งรวม ${shopCount} ร้าน (หลัก ฿${multiBundleCalc.quote.baseDeliveryFee} + แวะเพิ่ม ฿${multiBundleCalc.quote.extraStopsFee})`,
                        `Multi-Shop Delivery (${shopCount} stores)`
                      )
                    : tr(`ค่าจัดส่งตามระยะทาง (${estimatedDistance} กม.)`, `Delivery Fee (${estimatedDistance} km)`)}
                </Text>
              </View>
            </View>
            <Text
              style={[
                styles.summaryValue,
                isPickup && { color: '#16A34A', ...makeFontStyle('800') },
              ]}
            >
              {isPickup ? tr('ฟรี ฿0', 'Free ฿0') : `฿${deliveryFee}`}
            </Text>
          </View>

          {platformFee > 0 && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{tr('ค่าระบบ', 'Platform Fee')}</Text>
              <Text style={styles.summaryValue}>฿{platformFee}</Text>
            </View>
          )}

          {coinBalance > 0 && coinBahtPerCoin > 0 && totalAmount > 0 && (() => {
            const cartMaxCoins = Math.min(coinMaxPerOrder, coinBalance);
            const cartEffectiveTotal = Math.max(1, totalAmount - (isMultiShop ? Math.max(0, shopCount - 1) : 0));
            const cartBudgetFull = coinMonthlyRemaining != null && coinMonthlyRemaining <= 0;
            const cartBelowMin = coinMinRedeem > 0 && totalAmount < coinMinRedeem;
            const cartMaxCoinDiscount = previewCoinDiscount(
              cartMaxCoins,
              coinBahtPerCoin,
              cartEffectiveTotal,
              {
                maxCoinsPerOrder: coinMaxPerOrder,
                minOrderAmountForRedeem: coinMinRedeem,
                monthlyBudgetRemainingThb: coinMonthlyRemaining,
              }
            );
            if (!cartBelowMin && !cartBudgetFull && cartMaxCoinDiscount <= 0) return null;
            return (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  backgroundColor: '#FFFBEB',
                  borderWidth: 1,
                  borderColor: '#FCD34D',
                  borderRadius: 10,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  marginVertical: 4,
                }}
              >
                <Text
                  style={{ flex: 1, fontSize: 12, color: '#92400E', lineHeight: 17, ...makeFontStyle('700') }}
                >
                  {cartBudgetFull
                    ? tr(
                        `🪙 มีเหรียญดำริ ${coinBalance} เหรียญ • งบส่วนลดเดือนนี้เต็มแล้ว (ใช้ต่อได้เดือนถัดไป)`,
                        `🪙 ${coinBalance} DUMRI Coin(s) • Monthly coin budget reached (usable next month)`
                      )
                    : cartBelowMin
                    ? tr(
                        `🪙 มีเหรียญดำริ ${coinBalance} เหรียญ • สั่งเพิ่มอีก ฿${Math.ceil(coinMinRedeem - totalAmount)} (ครบ ฿${coinMinRedeem}) เพื่อใช้ลดค่าอาหาร/ค่าส่ง`,
                        `🪙 ${coinBalance} DUMRI Coin(s) • Add ฿${Math.ceil(coinMinRedeem - totalAmount)} more (min ฿${coinMinRedeem}) to redeem`
                      )
                    : tr(
                        `🪙 มีเหรียญดำริ ${coinBalance} เหรียญ • ใช้ลดค่าอาหาร/ค่าส่งหน้าชำระเงินได้สูงสุด -฿${cartMaxCoinDiscount} (${cartMaxCoins} เหรียญ/บิล)`,
                        `🪙 ${coinBalance} DUMRI Coin(s) • Save up to -฿${cartMaxCoinDiscount} at checkout (${cartMaxCoins} max/order)`
                      )}
                </Text>
              </View>
            );
          })()}

          <View style={styles.summaryDivider} />

          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>{tr('ยอดสุทธิ', 'Total')}</Text>
            <Text style={styles.totalValue}>฿{totalAmount}</Text>
          </View>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>

      {/* Bottom Sticky Checkout Button */}
      <View style={[styles.bottomBar, { paddingBottom: sheetBottomPad }]}>
        {isOutOfRange && (
          <View
            style={{
              marginBottom: 8,
              padding: 10,
              borderRadius: 10,
              backgroundColor: '#FEF2F2',
              borderWidth: 1,
              borderColor: '#FCA5A5',
            }}
          >
            <Text style={{ fontSize: 12.5, color: '#B91C1C', ...makeFontStyle('800') }}>
              {isInterShopTooFar
                ? tr(
                    `⚠️ มีร้านค้าในตะกร้าห่างกันเกิน ${MAX_INTER_SHOP_RADIUS_KM} กม. กรุณาลบร้านที่อยู่ไกลออกก่อนสั่งพ่วง`,
                    `⚠️ Some stores are more than ${MAX_INTER_SHOP_RADIUS_KM} km apart. Please remove the distant store.`
                  )
                : tr(
                    `⚠️ อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม.) — ระยะจริง ${estimatedDistance} กม. (ค่าส่ง ฿${distQuote.realDeliveryFee})`,
                    `⚠️ Out of delivery range (>25 km) — actual distance ${estimatedDistance} km (fee ฿${distQuote.realDeliveryFee})`
                  )}
            </Text>
            <Text style={{ fontSize: 11.5, color: '#7F1D1D', marginTop: 2 }}>
              {tr(
                'กรุณาขยับหมุดมาภายใน 25 กม. ในหน้าแรก หรือเปลี่ยนเป็นโหมดรับเองที่ร้านด้านบน',
                'Please move your pin within 25 km on the home screen or switch to Self Pick-up above.'
              )}
            </Text>
          </View>
        )}
        <TouchableOpacity
          style={[
            styles.checkoutYellowPill,
            Platform.OS === 'web' &&
              !isOutOfRange &&
              ({
                backgroundImage:
                  'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
              } as any),
            isOutOfRange && { backgroundColor: '#E2E8F0', opacity: 0.75 },
          ]}
          disabled={isOutOfRange}
          onPress={() => {
            if (!isOutOfRange) router.push('/checkout');
          }}
          activeOpacity={0.9}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Text style={[styles.checkoutYellowText, isOutOfRange && { color: '#64748B' }]}>
              {isOutOfRange
                ? tr('นอกพื้นที่ส่ง (>25 กม.) •', 'Out of range (>25 km) •')
                : isPickup
                  ? tr('ชำระเงินรับที่ร้าน •', 'Pick-up Checkout •')
                  : tr('ไปชำระเงิน •', 'Checkout •')}
            </Text>
            <RollingCurrencyText
              amount={totalAmount}
              prefix="฿"
              textStyle={[styles.checkoutYellowText, isOutOfRange && { color: '#64748B' }]}
            />
          </View>
        </TouchableOpacity>
      </View>
      {/* Multi-Shop Add-On Picker Modal */}
      <MultiShopAddOnModal
        visible={showMultiShopModal}
        onClose={() => setShowMultiShopModal(false)}
        anchorCoords={shopCoords}
        onSelectShop={(targetMid, targetShopName) => {
          setShowMultiShopModal(false);
          setCartMerchant(targetMid, targetShopName);
          router.push(`/shop?id=${targetMid}` as any);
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
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  headerShopSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 1,
    ...makeFontStyle('500'),
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emptyCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  emptyTitle: {
    fontSize: 20,
    color: '#111827',
    marginBottom: 8,
    ...makeFontStyle('800'),
  },
  emptySub: {
    fontSize: 14,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  browseYellowBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 32,
    paddingVertical: 14,
    borderRadius: 28,
  },
  browseYellowBtnText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  scrollView: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 120,
  },
  shopHeaderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  shopHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  shopAvatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  shopNameBold: {
    fontSize: 15.5,
    color: '#111827',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  shopMetaRow: {
    fontSize: 12,
    color: '#6B7280',
  },
  addMoreBtn: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  addMoreBtnText: {
    fontSize: 13,
    color: '#92400E',
    ...makeFontStyle('700'),
  },
  deliveryLocationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  locIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  locLabel: {
    fontSize: 11,
    color: '#6B7280',
    ...makeFontStyle('600'),
  },
  locAddress: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  locChangeText: {
    fontSize: 12,
    color: '#B45309',
    ...makeFontStyle('700'),
    marginLeft: 8,
  },
  cartItemsSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  sectionHeaderTitle: {
    fontSize: 15,
    color: '#111827',
    marginBottom: 12,
    ...makeFontStyle('800'),
  },
  cartItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  itemPhoto: {
    width: 72,
    height: 72,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  itemMiddle: {
    flex: 1,
    marginLeft: 12,
  },
  itemTitle: {
    fontSize: 15,
    color: '#111827',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  itemOptionsText: {
    fontSize: 11.5,
    color: '#6B7280',
    marginBottom: 2,
  },
  itemNoteText: {
    fontSize: 11,
    color: '#B45309',
    marginBottom: 3,
  },
  itemPriceText: {
    fontSize: 14.5,
    color: '#111827',
    marginBottom: 6,
    ...makeFontStyle('800'),
  },
  stepperPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#F3F4F6',
    borderRadius: 18,
    paddingHorizontal: 6,
    paddingVertical: 2,
    gap: 10,
  },
  stepperBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  stepperCount: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  itemTrashCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  cutleryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  cutleryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },
  cutleryIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  cutleryTitle: {
    fontSize: 14,
    color: '#111827',
    marginBottom: 2,
    ...makeFontStyle('700'),
  },
  cutlerySub: {
    fontSize: 11.5,
    color: '#6B7280',
    lineHeight: 16,
  },
  noteSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  noteLabel: {
    fontSize: 13.5,
    color: '#374151',
    marginBottom: 8,
    ...makeFontStyle('700'),
  },
  noteInput: {
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#111827',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  promoSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  promoInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  promoInput: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  promoApplyBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
  },
  promoApplyBtnText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  upsellHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    marginTop: 4,
  },
  upsellTitle: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  seeAllText: {
    fontSize: 13,
    color: '#6B7280',
    ...makeFontStyle('600'),
  },
  upsellScrollRow: {
    gap: 12,
    paddingBottom: 18,
  },
  upsellCard: {
    width: 116,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 8,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  upsellImg: {
    width: 100,
    height: 76,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
    marginBottom: 6,
  },
  upsellName: {
    fontSize: 12.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  upsellPrice: {
    fontSize: 12.5,
    color: '#111827',
    marginTop: 2,
    ...makeFontStyle('800'),
  },
  summarySection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  summaryHeading: {
    fontSize: 15,
    color: '#111827',
    marginBottom: 4,
    ...makeFontStyle('800'),
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 13.5,
    color: '#4B5563',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('500'),
  },
  summaryValue: {
    fontSize: 14.5,
    color: '#111827',
    flexShrink: 0,
    ...makeFontStyle('700'),
  },
  summaryDivider: {
    height: 1,
    backgroundColor: '#F3F4F6',
    marginVertical: 4,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  totalLabel: {
    fontSize: 15.5,
    color: '#111827',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('800'),
  },
  totalValue: {
    fontSize: 20,
    color: '#111827',
    flexShrink: 0,
    ...makeFontStyle('900'),
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 8,
  },
  checkoutYellowPill: {
    backgroundColor: '#FACC15',
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 8,
    elevation: 4,
  },
  checkoutYellowText: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  deliveryModeToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 24,
    padding: 4,
    marginHorizontal: 16,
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
  pickupBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 12,
    marginHorizontal: 16,
    marginBottom: 14,
    gap: 10,
  },
  pickupBannerIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickupBannerTitle: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  pickupBannerSub: {
    fontSize: 11.5,
    color: '#78350F',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
});
