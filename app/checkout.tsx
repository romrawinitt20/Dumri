import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  TextInput,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { showAlert } from '../src/utils/alert';
import { useCart } from '../src/context/CartContext';
import { useAuth } from '../src/context/AuthContext';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import {
  getCachedUserAddressesSync,
  getUserAddresses,
  saveAddress,
  upsertSpecialAddress,
  type Address,
} from '../src/services/addressService';
import {
  quoteOrder,
  placeOrder,
  placeMultiShopBundleOrder,
  type OrderQuote,
} from '../src/services/orderService';
import {
  AnimatedSlideNumber,
  RollingCurrencyText,
} from '../src/components/DumriNumberMotions';
import {
  PlatformSecurityGuard,
} from '../src/services/platformSecurityGuard';
import {
  calculatePlatformFee,
  getShopCoordinates,
  LAUNCH_HUB_COORDINATES,
  MAX_FOOD_DELIVERY_DISTANCE_KM,
  resolveFoodDeliveryDistanceAndFee,
} from '../src/utils/pricing';
import {
  detectCurrentLocation,
  getFreshDeviceGps,
  approximateDistrict,
  reverseGeocodeThai,
  useUserLocation,
} from '../src/utils/userLocation';
import { PromotionService } from '../src/services/promotionService';
import {
  DumriCoinService,
  MAX_COINS_PER_ORDER,
  MIN_ORDER_AMOUNT_FOR_REDEEM,
  DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN,
  previewCoinDiscount,
} from '../src/services/dumriCoinService';
import { MerchantProfileService } from '../src/services/merchantProfileService';
import {
  calculateFoodVat,
  DEFAULT_MERCHANT_VAT_CONFIG,
  type MerchantVatConfig,
} from '../src/utils/vat';
import { CleanLineIcon, ServiceTileSvgIcon } from '../src/components/CustomerGrabIcons';
import { BankLogo } from '../src/components/BankLogo';
import { CustomerGoogleMapPinPicker } from '../src/components/CustomerGoogleMapPinPicker';
import { CompactSelectDropdown } from '../src/components/CompactSelectDropdown';
import {
  MultiShopAddOnBanner,
  MultiShopAddOnModal,
} from '../src/components/MultiShopAddOnModal';
import {
  calculateMultiShopBundlePricing,
  MAX_INTER_SHOP_RADIUS_KM,
  type BundleShopCoordinateInput,
} from '../src/utils/multiShopBundle';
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
  validateScheduledOrderTime,
} from '../src/utils/scheduledOrder';
import { makeFontStyle } from '../src/theme/typography';
import { Platform } from 'react-native';
import type { PaymentMethod, StorePromotion } from '../src/types/database.types';
import { useLanguage } from '../src/context/LanguageContext';
import { isValidThaiPhone, normalizeThaiPhone } from '../src/utils/phoneUtils';

export default function CustomerCheckoutScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { user, profile, updateProfile } = useAuth();
  const {
    items,
    subtotal,
    merchantId,
    merchantName,
    shopBuckets,
    shopCount,
    isMultiShop,
    setCartMerchant,
    toDBPayload,
    toBundleDBPayload,
    clearCart,
    deliveryMode,
    setDeliveryMode,
    orderNote,
    setOrderNote,
    requestCutlery,
    orderScheduleMode,
    scheduledForIso,
    setOrderSchedule,
  } = useCart();
  const { coords: liveUserCoords, locationName: liveUserLocName } = useUserLocation();
  const sheetBottomPad = useSafeSheetPadding(18);

  const cachedInitialAddresses = getCachedUserAddressesSync();
  const [addresses, setAddresses] = useState<Address[]>(() => cachedInitialAddresses ?? []);
  const [selectedAddress, setSelectedAddress] = useState<Address | null>(
    () => cachedInitialAddresses?.[0] ?? null
  );
  const [loadingAddresses, setLoadingAddresses] = useState(
    () => !(cachedInitialAddresses && cachedInitialAddresses.length > 0)
  );
  const userSelectedAddressManuallyRef = useRef(false);

  const [showAddressModal, setShowAddressModal] = useState(false);
  const [showMultiShopModal, setShowMultiShopModal] = useState(false);
  const [multiCoordsMap, setMultiCoordsMap] = useState<Record<number, { lat: number; lng: number }>>({});
  const [multiPromosMap, setMultiPromosMap] = useState<Record<number, StorePromotion[]>>({});
  const [multiVatMap, setMultiVatMap] = useState<Record<number, MerchantVatConfig>>({});

  const [newLabel, setNewLabel] = useState('บ้าน / ที่พัก');
  const [newAddressText, setNewAddressText] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newPinCoords, setNewPinCoords] = useState<{ lat: number; lng: number }>({
    lat: LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: LAUNCH_HUB_COORDINATES.siThat.lng,
  });
  const [roadDistanceKm, setRoadDistanceKm] = useState<number | null>(null);
  const [savingAddress, setSavingAddress] = useState(false);
  const [dropoffMode, setDropoffMode] = useState<'current_gps' | 'custom_recipient'>('current_gps');
  const [handoverMode, setHandoverMode] = useState<'hand' | 'dropoff_chat'>('hand');
  const [dropoffSpotNote, setDropoffSpotNote] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [contactPhoneInput, setContactPhoneInput] = useState(() =>
    isValidThaiPhone(profile?.phone) ? normalizeThaiPhone(profile?.phone) : ''
  );
  const [refreshingDropoffGps, setRefreshingDropoffGps] = useState(false);
  const [checkoutMapSyncVersion, setCheckoutMapSyncVersion] = useState(0);
  const isSavingAddressRef = useRef(false);

  useEffect(() => {
    if (isValidThaiPhone(profile?.phone)) {
      setContactPhoneInput(normalizeThaiPhone(profile?.phone));
    }
  }, [profile?.phone]);

  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [isCashRestrictedAfterUnban, setIsCashRestrictedAfterUnban] = useState<boolean>(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('promptpay');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  // v7.41 / v7.94 DUMRI Coin redemption (4-layer budget control, PromptPay QR only)
  const [coinBalance, setCoinBalance] = useState<number>(0);
  const [coinBahtPerCoin, setCoinBahtPerCoin] = useState<number>(DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN);
  const [coinMaxPerOrder, setCoinMaxPerOrder] = useState<number>(MAX_COINS_PER_ORDER);
  const [coinMinRedeem, setCoinMinRedeem] = useState<number>(MIN_ORDER_AMOUNT_FOR_REDEEM);
  const [coinMonthlyRemaining, setCoinMonthlyRemaining] = useState<number | null>(null);
  const [useCoin, setUseCoin] = useState<boolean>(false);
  const [coinCount, setCoinCount] = useState<number>(1);
  const isSubmittingOrderRef = useRef(false);
  const didSubmitOrderRef = useRef(false);
  const quoteReqIdRef = useRef(0);

  // Guard against direct/stale entry with an empty cart (prevents showing ฿2 ghost platform fee)
  useEffect(() => {
    if (didSubmitOrderRef.current || submittingOrder) return;
    if (items.length === 0 || shopBuckets.length === 0) {
      router.replace('/(customer)');
    }
  }, [items.length, shopBuckets.length, submittingOrder, router]);
  const [shopPromos, setShopPromos] = useState<StorePromotion[]>([]);
  const [appliedPromoCode, setAppliedPromoCode] = useState('');
  const [merchantVat, setMerchantVat] = useState<MerchantVatConfig>(DEFAULT_MERCHANT_VAT_CONFIG);
  const [merchantHours, setMerchantHours] = useState<MerchantDaySchedule[]>([]);
  const [merchantIsOpen, setMerchantIsOpen] = useState<boolean | null>(null);
  const [merchantHoursLoadedId, setMerchantHoursLoadedId] = useState<number | null>(null);
  const [scheduleDayOffset, setScheduleDayOffset] = useState<0 | 1>(() => {
    if (!scheduledForIso) return 0;
    const d = new Date(scheduledForIso);
    const now = new Date();
    const diffDays = Math.round(
      (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
        new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
        86_400_000
    );
    return diffDays >= 1 ? 1 : 0;
  });
  const [shopCoords, setShopCoords] = useState<{ lat: number; lng: number }>(
    () =>
      (merchantId && merchantId > 0
        ? MerchantProfileService.getCachedMerchantCoordinates(merchantId)
        : null) || LAUNCH_HUB_COORDINATES.siThat
  );

  useEffect(() => {
    if (!merchantId || merchantId <= 0) {
      setMerchantIsOpen(null);
      setMerchantHoursLoadedId(null);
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
    Promise.all([
      MerchantHoursService.getHours(merchantId).catch(() => [] as MerchantDaySchedule[]),
      PlatformSecurityGuard.isMerchantOpen(merchantId).catch(() => true),
    ]).then(([hrs, isOpen]) => {
      if (!active) return;
      setMerchantHours(hrs);
      setMerchantIsOpen(Boolean(isOpen));
      setMerchantHoursLoadedId(merchantId);
    });
    return () => {
      active = false;
    };
  }, [merchantId]);

  // Auto-switch closed single-store checkout to scheduled pre-order mode with earliest open slot
  useEffect(() => {
    if (isMultiShop || !merchantId || merchantHoursLoadedId !== merchantId) return;
    if (merchantIsOpen === false && orderScheduleMode === 'now') {
      const picked = pickEarliestScheduledSlot({
        schedules: merchantHours,
        lang: language,
        preferredIso: scheduledForIso,
      });
      setScheduleDayOffset(picked.dayOffset);
      setOrderSchedule('scheduled', picked.slotIso);
    } else if (orderScheduleMode === 'scheduled' && !scheduledForIso) {
      const picked = pickEarliestScheduledSlot({
        schedules: merchantHours,
        lang: language,
      });
      if (picked.slotIso) {
        setScheduleDayOffset(picked.dayOffset);
        setOrderSchedule('scheduled', picked.slotIso);
      }
    }
  }, [
    merchantId,
    merchantIsOpen,
    merchantHoursLoadedId,
    isMultiShop,
    orderScheduleMode,
    scheduledForIso,
    merchantHours,
    language,
  ]);

  // Rule #26 (Unban Probation): Check if phone number is restricted to PromptPay QR only (new customers can pay cash up to ฿500)
  useEffect(() => {
    let active = true;
    const customerPhoneRaw = profile?.phone || user?.phone || selectedAddress?.contact_phone || '';
    PlatformSecurityGuard.isPhoneCashRestricted(customerPhoneRaw)
      .then((cashRestricted) => {
        if (!active) return;
        setIsCashRestrictedAfterUnban(Boolean(cashRestricted));
      })
      .catch(() => {
        if (active) {
          setIsCashRestrictedAfterUnban(false);
        }
      });
    return () => {
      active = false;
    };
  }, [profile?.phone, user?.phone, selectedAddress?.contact_phone]);

  useEffect(() => {
    if (merchantId) {
      PromotionService.getActivePromotions(merchantId).then((promos) => {
        setShopPromos(promos);
      });
    }
  }, [merchantId]);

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

  // Auto-apply best merchant-funded promotion (mirrors server fn_place_food_order_v2; no promo codes per Rule #30)
  const promoResult = PromotionService.calculateDiscount({
    subtotal,
    items,
    promotions: shopPromos,
  });

  const safeLiveLat = Number.isFinite(liveUserCoords?.lat) ? liveUserCoords.lat : LAUNCH_HUB_COORDINATES.siThat.lat;
  const safeLiveLng = Number.isFinite(liveUserCoords?.lng) ? liveUserCoords.lng : LAUNCH_HUB_COORDINATES.siThat.lng;
  const userLat = typeof selectedAddress?.lat === 'number' && Number.isFinite(selectedAddress.lat) ? selectedAddress.lat : safeLiveLat;
  const userLng = typeof selectedAddress?.lng === 'number' && Number.isFinite(selectedAddress.lng) ? selectedAddress.lng : safeLiveLng;

  const multiBundleCalc = React.useMemo(() => {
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
    const bundleQuote = calculateMultiShopBundlePricing(
      coordInputs,
      { lat: userLat, lng: userLng },
      'delivery'
    );
    let totalDiscount = 0;
    let totalVat = 0;
    let totalFoodWithVat = 0;
    for (const b of shopBuckets) {
      const pr = PromotionService.calculateDiscount({
        subtotal: b.subtotal,
        items: b.items,
        promotions: multiPromosMap[b.merchantId] || [],
      });
      totalDiscount = Number((totalDiscount + pr.discountAmount).toFixed(2));
      const vc = calculateFoodVat(
        pr.netSubtotal,
        multiVatMap[b.merchantId] || DEFAULT_MERCHANT_VAT_CONFIG
      );
      totalVat = Number((totalVat + vc.vatAmount).toFixed(2));
      totalFoodWithVat = Number((totalFoodWithVat + vc.foodTotalWithVat).toFixed(2));
    }
    return {
      bundleQuote,
      totalDiscount,
      totalVat,
      totalFoodWithVat,
      grandTotal: Number(
        (totalFoodWithVat + bundleQuote.totalDeliveryFee + bundleQuote.platformFee).toFixed(2)
      ),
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
  const distanceKm = distQuote.distanceKm;
  const deliveryFee = distQuote.deliveryFee;
  void roadDistanceKm;
  const vatBreakdown = calculateFoodVat(netSubtotal, merchantVat);
  const hasPromoDiscount = discountAmount > 0;
  const effectiveVatMode = quote?.vat_mode ?? vatBreakdown.vatMode;
  const displayVatEnabled = multiBundleCalc
    ? multiBundleCalc.totalVat > 0
    : Boolean(
        (hasPromoDiscount ? vatBreakdown.vatEnabled : (quote?.vat_enabled ?? vatBreakdown.vatEnabled)) &&
          Number(hasPromoDiscount ? vatBreakdown.vatAmount : (quote?.vat_amount ?? vatBreakdown.vatAmount)) > 0
      );
  const displayVatRate = hasPromoDiscount ? vatBreakdown.vatRate : (quote?.vat_rate ?? vatBreakdown.vatRate);
  const displayVatAmount = multiBundleCalc
    ? multiBundleCalc.totalVat
    : displayVatEnabled
    ? Number(hasPromoDiscount ? vatBreakdown.vatAmount : (quote?.vat_amount ?? vatBreakdown.vatAmount))
    : 0;
  const displayFoodTotalWithVat = multiBundleCalc
    ? multiBundleCalc.totalFoodWithVat
    : displayVatEnabled && effectiveVatMode === 'exclusive'
    ? Number((netSubtotal + displayVatAmount).toFixed(2))
    : netSubtotal;
  const platformFee = calculatePlatformFee(vatBreakdown.preVatAmount);
  const displayDistanceKm = isPickup
    ? 0
    : multiBundleCalc
    ? multiBundleCalc.bundleQuote.baseDistanceKm
    : quote
    ? quote.distance_km
    : distanceKm;
  const displayDeliveryFee = isPickup
    ? 0
    : multiBundleCalc
    ? multiBundleCalc.bundleQuote.totalDeliveryFee
    : quote
    ? quote.delivery_fee
    : deliveryFee;
  const isInterShopOutOfRange = Boolean(multiBundleCalc?.bundleQuote.hasInterShopOutOfRange);
  const isOutOfRange = multiBundleCalc
    ? multiBundleCalc.bundleQuote.hasCustomerOutOfRange || isInterShopOutOfRange
    : !isPickup && displayDistanceKm > MAX_FOOD_DELIVERY_DISTANCE_KM;
  const displayPlatformFee = multiBundleCalc
    ? multiBundleCalc.bundleQuote.platformFee
    : hasPromoDiscount
    ? platformFee
    : quote
    ? quote.platform_fee
    : platformFee;
  const estimatedTotal = multiBundleCalc
    ? multiBundleCalc.grandTotal
    : Number((displayFoodTotalWithVat + displayDeliveryFee + displayPlatformFee).toFixed(2));
  const isOverCashLimit = estimatedTotal > 500;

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

  const maxCoinsUsable = Math.max(0, Math.min(coinMaxPerOrder, coinBalance));
  const safeCoinCount = Math.max(1, Math.min(coinCount, Math.max(1, maxCoinsUsable)));
  const isCashDisabled = isPickup || isOverCashLimit || isCashRestrictedAfterUnban;

  // Enforce online system payment (PromptPay QR) when in pickup mode, total > 500 THB, or phone is restricted after unbanning
  useEffect(() => {
    if (isCashDisabled && paymentMethod === 'cash') {
      setPaymentMethod('promptpay');
    }
  }, [isCashDisabled, paymentMethod]);

  const minRemainingAfterCoin = isMultiShop ? Math.max(1, shopCount) : 1;
  const coinBelowMinOrder = coinMinRedeem > 0 && estimatedTotal < coinMinRedeem;
  const coinBudgetExhausted = coinMonthlyRemaining != null && coinMonthlyRemaining <= 0;
  const calcCheckoutCoinDiscount = (coins: number) => {
    if (coinBelowMinOrder || coinBudgetExhausted) return 0;
    let d = Math.max(
      0,
      Math.min(
        Math.max(0, Math.min(coinMaxPerOrder, Math.floor(Number(coins) || 0))) *
          Math.max(0, coinBahtPerCoin),
        Math.max(0, estimatedTotal - minRemainingAfterCoin)
      )
    );
    if (coinMonthlyRemaining != null && Number.isFinite(coinMonthlyRemaining)) {
      d = Math.min(d, Math.max(0, coinMonthlyRemaining));
    }
    return Number(d.toFixed(2));
  };
  const coinPaymentEligible = (isCashDisabled ? 'promptpay' : paymentMethod) !== 'cash';
  const coinActive =
    useCoin &&
    coinPaymentEligible &&
    maxCoinsUsable > 0 &&
    coinBahtPerCoin > 0 &&
    !coinBelowMinOrder &&
    !coinBudgetExhausted;
  const coinPreviewDiscount = coinActive ? calcCheckoutCoinDiscount(safeCoinCount) : 0;
  const maxPossibleCoinDiscount =
    maxCoinsUsable > 0 && coinBahtPerCoin > 0 && !coinBelowMinOrder && !coinBudgetExhausted
      ? calcCheckoutCoinDiscount(maxCoinsUsable)
      : 0;

  useEffect(() => {
    loadAddresses();
  }, []);

  const loadAddresses = async () => {
    try {
      const hasCached = Boolean(getCachedUserAddressesSync()?.length);
      if (!hasCached) {
        setLoadingAddresses(true);
      }

      const cleanAddressList = (list: Address[]) =>
        list.map((a) => ({
          ...a,
          address_text:
            a.address_text && a.address_text.includes('กำลังจับพิกัด')
              ? approximateDistrict(
                  a.lat || LAUNCH_HUB_COORDINATES.siThat.lat,
                  a.lng || LAUNCH_HUB_COORDINATES.siThat.lng
                )
              : a.address_text,
        }));

      // Kick off saved addresses and GPS detection in parallel so saved addresses & fn_quote_order settle right away
      const savedAddressesPromise = getUserAddresses()
        .then((list) => {
          const cleaned = cleanAddressList(list);
          if (cleaned.length > 0) {
            setAddresses((prev) => {
              const gpsPin = prev.find((a) => a.id === 999999);
              return gpsPin ? [gpsPin, ...cleaned.filter((a) => a.id !== 999999)] : cleaned;
            });
            setSelectedAddress((prev) => prev || cleaned[0]);
            setLoadingAddresses(false);
          }
          return cleaned;
        })
        .catch(() => [] as Address[]);

      const gpsPromise = (async (): Promise<Address | null> => {
        try {
          const detectedLoc = await detectCurrentLocation();
          let cleanAreaName = detectedLoc.locationName;
          if (!cleanAreaName || cleanAreaName.includes('กำลังจับพิกัด')) {
            cleanAreaName = await reverseGeocodeThai(detectedLoc.coords.lat, detectedLoc.coords.lng);
          }
          if (!cleanAreaName || cleanAreaName.includes('กำลังจับพิกัด')) {
            cleanAreaName = approximateDistrict(detectedLoc.coords.lat, detectedLoc.coords.lng);
          }
          const addr: Address = {
            id: 999999,
            label: tr('บ้าน / ที่พัก (หมุด GPS)', 'Home / Place (GPS Pin)'),
            address_text: cleanAreaName,
            detail: tr(
              `พิกัด Google Maps (${detectedLoc.coords.lat.toFixed(5)}, ${detectedLoc.coords.lng.toFixed(5)})`,
              `Google Maps (${detectedLoc.coords.lat.toFixed(5)}, ${detectedLoc.coords.lng.toFixed(5)})`
            ),
            contact_name: profile?.full_name || tr('ลูกค้า DUMRI', 'DUMRI Customer'),
            contact_phone: profile?.phone || user?.phone || '',
            lat: detectedLoc.coords.lat,
            lng: detectedLoc.coords.lng,
            is_default: true,
          };
          setNewPinCoords({ lat: detectedLoc.coords.lat, lng: detectedLoc.coords.lng });
          setNewAddressText(cleanAreaName);
          await upsertSpecialAddress(addr);
          return addr;
        } catch {
          return null;
        }
      })();

      const [cleanedList, detectedGpsAddr] = await Promise.all([
        savedAddressesPromise,
        gpsPromise,
      ]);

      const mergedList = detectedGpsAddr
        ? [detectedGpsAddr, ...cleanedList.filter((a) => a.id !== 999999)]
        : cleanedList;

      if (mergedList.length > 0) {
        setAddresses(mergedList);
        if (!userSelectedAddressManuallyRef.current) {
          setSelectedAddress(mergedList[0]);
        }
      }
    } catch {
      const fallback: Address = {
        id: 999999,
        label: tr('บ้าน / ที่พัก', 'Home / Place'),
        address_text: liveUserLocName || 'อ.ศรีธาตุ, จ.อุดรธานี',
        detail: '',
        contact_name: profile?.full_name || tr('ลูกค้า DUMRI', 'DUMRI Customer'),
        contact_phone: profile?.phone || user?.phone || '',
        lat: liveUserCoords.lat,
        lng: liveUserCoords.lng,
        is_default: true,
      };
      setAddresses([fallback]);
      setSelectedAddress(fallback);
    } finally {
      setLoadingAddresses(false);
    }
  };

  const handleSnapDropoffToCurrentGps = async () => {
    userSelectedAddressManuallyRef.current = true;
    setDropoffMode('current_gps');
    setRefreshingDropoffGps(true);
    try {
      const fresh = await getFreshDeviceGps();
      const targetCoords = fresh?.coords || { lat: safeLiveLat, lng: safeLiveLng };
      const targetName =
        fresh?.locationName ||
        (liveUserLocName && !liveUserLocName.includes('กำลังจับพิกัด')
          ? liveUserLocName
          : approximateDistrict(targetCoords.lat, targetCoords.lng));
      const gpsAddr: Address = {
        id: 999999,
        label: tr('ตำแหน่งปัจจุบันของฉัน (GPS)', 'My Current Location (GPS)'),
        address_text: targetName,
        detail: tr(
          `พิกัด (${targetCoords.lat.toFixed(5)}, ${targetCoords.lng.toFixed(5)})`,
          `Coords (${targetCoords.lat.toFixed(5)}, ${targetCoords.lng.toFixed(5)})`
        ),
        contact_name: profile?.full_name || tr('ลูกค้า DUMRI', 'DUMRI Customer'),
        contact_phone: profile?.phone || user?.phone || '',
        lat: targetCoords.lat,
        lng: targetCoords.lng,
        is_default: true,
      };
      setNewPinCoords(targetCoords);
      setNewAddressText(targetName);
      setSelectedAddress(gpsAddr);
      setAddresses((prev) => {
        const exists = prev.some((a) => a.id === 999999);
        if (exists) {
          return prev.map((a) => (a.id === 999999 ? gpsAddr : a));
        }
        return [gpsAddr, ...prev];
      });
      setCheckoutMapSyncVersion((v) => v + 1);
      await upsertSpecialAddress(gpsAddr);
    } catch {
      showAlert(
        tr('ไม่สามารถจับพิกัดใหม่ได้', 'Unable to refresh GPS'),
        tr('กรุณาเปิด GPS หรือเลือกปักหมุดจุดส่งเองบนแผนที่', 'Please enable GPS or pick your drop-off pin manually on the map.')
      );
    } finally {
      setRefreshingDropoffGps(false);
    }
  };

  const handleGoogleMapPinMoved = async (pin: {
    lat: number;
    lng: number;
    addressText: string;
    roadDistanceKm?: number;
  }) => {
    if (typeof pin.roadDistanceKm === 'number' && !isNaN(pin.roadDistanceKm)) {
      setRoadDistanceKm(pin.roadDistanceKm);
    }
    userSelectedAddressManuallyRef.current = true;
    setDropoffMode('custom_recipient');
    setNewPinCoords({ lat: pin.lat, lng: pin.lng });
    setNewAddressText(pin.addressText);

    const updatedPinAddr: Address = {
      id: 999999,
      label:
        dropoffMode === 'custom_recipient' && recipientName.trim()
          ? tr(`จุดส่ง: ${recipientName.trim()}`, `Drop-off: ${recipientName.trim()}`)
          : tr('จุดส่งที่ปักหมุดเอง (Google Maps)', 'Custom Map Pin (Google Maps)'),
      address_text: pin.addressText,
      detail: tr(
        `พิกัด (${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)})`,
        `Coords (${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)})`
      ),
      contact_name: recipientName.trim() || profile?.full_name || tr('ลูกค้า DUMRI', 'DUMRI Customer'),
      contact_phone: recipientPhone.trim() || profile?.phone || user?.phone || '',
      lat: pin.lat,
      lng: pin.lng,
      is_default: true,
    };
    setSelectedAddress(updatedPinAddr);
    setAddresses((prev) => {
      const exists = prev.some((a) => a.id === updatedPinAddr.id);
      if (exists) {
        return prev.map((a) => (a.id === updatedPinAddr.id ? updatedPinAddr : a));
      }
      return [updatedPinAddr, ...prev];
    });
    await upsertSpecialAddress(updatedPinAddr);
  };

  useEffect(() => {
    if (selectedAddress && merchantId && items.length > 0) {
      const reqId = ++quoteReqIdRef.current;
      quoteOrder(merchantId, selectedAddress.id, toDBPayload(), deliveryMode, {
        lat: userLat,
        lng: userLng,
      })
        .then((q) => {
          if (reqId === quoteReqIdRef.current) {
            setQuote(q);
          }
        })
        .catch(() => {
          if (reqId === quoteReqIdRef.current) {
            setQuote(null);
          }
        });
    } else {
      setQuote(null);
    }
  }, [selectedAddress, merchantId, items, deliveryMode, userLat, userLng]);

  const handleSaveAddress = async () => {
    if (isSavingAddressRef.current) return;
    if (!newAddressText.trim()) {
      showAlert(
        tr('ข้อมูลไม่ครบถ้วน', 'Missing Information'),
        tr('กรุณาระบุที่อยู่สำหรับจัดส่ง', 'Please enter a delivery address')
      );
      return;
    }

    isSavingAddressRef.current = true;
    try {
      setSavingAddress(true);
      const created = await saveAddress({
        label: newLabel || tr('บ้าน / ที่พัก', 'Home / Place'),
        address_text: newAddressText.trim(),
        detail:
          newDetail.trim() ||
          tr(
            `พิกัด (${newPinCoords.lat.toFixed(5)}, ${newPinCoords.lng.toFixed(5)})`,
            `Coords (${newPinCoords.lat.toFixed(5)}, ${newPinCoords.lng.toFixed(5)})`
          ),
        contact_name: profile?.full_name || tr('ลูกค้า DUMRI', 'DUMRI Customer'),
        contact_phone: profile?.phone || user?.phone || '',
        lat: newPinCoords.lat,
        lng: newPinCoords.lng,
        is_default: addresses.length === 0,
      });

      if (created) {
        userSelectedAddressManuallyRef.current = true;
        setAddresses([created, ...addresses]);
        setSelectedAddress(created);
        setNewAddressText('');
        setNewDetail('');
        setShowAddressModal(false);
      }
    } catch (err: any) {
      showAlert(tr('เกิดข้อผิดพลาด', 'Error'), err.message);
    } finally {
      isSavingAddressRef.current = false;
      setSavingAddress(false);
    }
  };

  const handleConfirmOrder = async () => {
    if (isSubmittingOrderRef.current) return;
    if (items.length === 0) {
      showAlert(
        tr('ตะกร้าสินค้าว่างเปล่า', 'Cart is Empty'),
        tr('กรุณาเลือกอาหารหรือสินค้าก่อนยืนยันคำสั่งซื้อ', 'Please add items before placing an order.')
      );
      return;
    }
    const activeAddress = selectedAddress || addresses[0];
    if (!isPickup && !activeAddress) {
      showAlert(
        tr('กรุณาเลือกที่อยู่', 'Address Required'),
        tr('กรุณาเลือกที่อยู่สำหรับจัดส่งก่อนยืนยันคำสั่งซื้อ', 'Please select a delivery address before placing your order.')
      );
      return;
    }
    if (isOutOfRange) {
      if (isInterShopOutOfRange) {
        showAlert(
          tr(`ร้านค้าอยู่ห่างกันเกิน ${MAX_INTER_SHOP_RADIUS_KM} กม.`, `Stores Exceed ${MAX_INTER_SHOP_RADIUS_KM} km Radius`),
          tr(
            `การสั่งพ่วงหลายร้านจำกัดระยะห่างระหว่างร้านไม่เกิน ${MAX_INTER_SHOP_RADIUS_KM} กม. กรุณากลับไปที่ตะกร้าเพื่อลบร้านที่อยู่ไกลออกก่อนครับ`,
            `Multi-shop bundles require stores to be within ${MAX_INTER_SHOP_RADIUS_KM} km of each other.`
          )
        );
        return;
      }
      showAlert(
        tr('อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม.)', 'Outside Delivery Range (> 25 km)'),
        tr(
          `ระยะทางจริงจากร้านคือ ${displayDistanceKm} กม. (ค่าส่ง ฿${displayDeliveryFee}) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นโหมดรับเองที่ร้าน`,
          `Distance from the store is ${displayDistanceKm} km (fee ฿${displayDeliveryFee}). Move your pin within 25 km or switch to Self Pick-up.`
        )
      );
      return;
    }

    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Sign In Required'),
        tr('กรุณาเข้าสู่ระบบก่อนยืนยันคำสั่งซื้อ', 'Please sign in before placing your order.')
      );
      return;
    }
    const needsReachablePhone = !isValidThaiPhone(profile?.phone);
    const normalizedEnteredPhone = normalizeThaiPhone(contactPhoneInput);
    if (needsReachablePhone && !isValidThaiPhone(normalizedEnteredPhone)) {
      showAlert(
        tr('กรุณาระบุเบอร์โทรศัพท์ติดต่อ', 'Contact Phone Required'),
        tr(
          'กรุณากรอกเบอร์โทรศัพท์มือถือไทยที่ไรเดอร์ติดต่อได้จริง (9–10 หลัก เช่น 0812345678) ก่อนยืนยันคำสั่งซื้อ',
          'Please enter a valid 9–10 digit Thai phone number so the rider can contact you.'
        )
      );
      return;
    }
    if (!merchantId || merchantId <= 0) {
      showAlert(
        tr('ไม่พบข้อมูลร้านค้า', 'Store Not Found'),
        tr('กรุณาเลือกร้านอาหารใหม่อีกครั้ง', 'Please select the restaurant again.')
      );
      return;
    }

    if (orderScheduleMode === 'scheduled') {
      const schedValidation = validateScheduledOrderTime(scheduledForIso);
      if (!schedValidation.valid) {
        showAlert(
          tr('กรุณาเลือกเวลาสั่งล่วงหน้า', 'Select Scheduled Time'),
          schedValidation.error ||
            tr('กรุณาเลือกเวลารับอาหารล่วงหน้าอย่างน้อย 60 นาที', 'Please choose a receive time at least 60 minutes from now.')
        );
        return;
      }
    }

    const activeMerchantId = merchantId;
    const effectivePaymentMethod: PaymentMethod = isCashDisabled ? 'promptpay' : paymentMethod;

    const cleanedRecipientPhone = recipientPhone.replace(/[^0-9+]/g, '').trim();
    const unattendedSpotTag =
      !isPickup && handoverMode === 'dropoff_chat'
        ? `[ฝากวาง-ส่งรูปแชท: ${dropoffSpotNote.trim() || 'จุดนัดรับ'}]`
        : '';
    const baseDropDetail =
      dropoffMode === 'custom_recipient' && recipientName.trim()
        ? [`ผู้รับ: ${recipientName.trim()}`, activeAddress?.detail].filter(Boolean).join(' • ')
        : activeAddress?.detail || undefined;
    const resolvedDropDetail =
      [unattendedSpotTag, baseDropDetail].filter(Boolean).join(' • ') || undefined;
    const resolvedContactPhone =
      dropoffMode === 'custom_recipient' && isValidThaiPhone(cleanedRecipientPhone)
        ? normalizeThaiPhone(cleanedRecipientPhone)
        : needsReachablePhone
        ? normalizedEnteredPhone
        : isValidThaiPhone(activeAddress?.contact_phone)
        ? normalizeThaiPhone(activeAddress?.contact_phone)
        : normalizeThaiPhone(profile?.phone || user?.phone || '');

    try {
      isSubmittingOrderRef.current = true;
      setSubmittingOrder(true);
      if (needsReachablePhone && isValidThaiPhone(normalizedEnteredPhone)) {
        try {
          await updateProfile({ phone: normalizedEnteredPhone });
        } catch {}
      }
      const cutleryPrefix = requestCutlery ? '[ขอรับช้อนส้อม]' : '[ไม่รับช้อนส้อม]';
      const composedOrderNote = [cutleryPrefix, unattendedSpotTag, orderNote.trim()]
        .filter(Boolean)
        .join(' ');
      let orderId: number;
      if (isMultiShop && shopBuckets.length >= 2) {
        const bundleRes = await placeMultiShopBundleOrder({
          shops: toBundleDBPayload(composedOrderNote || undefined),
          addressId: activeAddress?.id ?? 999999,
          paymentMethod: effectivePaymentMethod,
          note: composedOrderNote || undefined,
          customerCoords: { lat: userLat, lng: userLng },
          dropAddress: activeAddress?.address_text || liveUserLocName || undefined,
          dropDetail: resolvedDropDetail,
          contactPhone: resolvedContactPhone,
        });
        orderId = bundleRes.primaryOrderId;
      } else {
        orderId = await placeOrder(
          activeMerchantId,
          activeAddress?.id ?? 999999,
          toDBPayload(),
          effectivePaymentMethod,
          composedOrderNote || undefined,
          deliveryMode,
          {
            discountAmount,
            merchantName: merchantName || undefined,
            customerCoords: { lat: userLat, lng: userLng },
            dropAddress: activeAddress?.address_text || liveUserLocName || undefined,
            dropDetail: resolvedDropDetail,
            contactPhone: resolvedContactPhone,
            scheduledFor: orderScheduleMode === 'scheduled' ? scheduledForIso : null,
          }
        );
      }

      // v7.41: redeem DUMRI Coins BEFORE navigating to the order / QR screen (PromptPay only).
      if (coinActive && coinPreviewDiscount > 0 && effectivePaymentMethod !== 'cash' && safeCoinCount > 0 && orderId) {
        try {
          const res = await DumriCoinService.redeemCoinsOnOrder(Number(orderId), safeCoinCount);
          setCoinBalance(res.balance_after);
        } catch (coinErr: any) {
          // Non-blocking: the order stays valid, just without the coin discount.
          showAlert(
            tr('ใช้เหรียญดำริไม่สำเร็จ', 'Coin discount not applied'),
            tr(
              `${coinErr?.message || 'ระบบไม่สามารถหักเหรียญได้'}\nออเดอร์ของคุณยังสร้างสำเร็จตามปกติ (ไม่มีส่วนลดเหรียญ)`,
              `${coinErr?.message || 'Could not redeem coins'}\nYour order was still placed (without coin discount).`
            )
          );
        }
      }

      didSubmitOrderRef.current = true;
      clearCart();
      router.replace(`/order?id=${orderId}` as any);
    } catch (err: any) {
      showAlert(
        tr('สั่งซื้อไม่สำเร็จ', 'Order Failed'),
        err.message || tr('ไม่สามารถสร้างคำสั่งซื้อได้', 'Could not create order')
      );
    } finally {
      isSubmittingOrderRef.current = false;
      setSubmittingOrder(false);
    }
  };

  const finalTotal = estimatedTotal;

  if (!didSubmitOrderRef.current && (items.length === 0 || shopBuckets.length === 0)) {
    return (
      <SafeAreaView edges={['top']} style={[styles.safeContainer, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator size="large" color="#FACC15" />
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
            else router.replace('/cart');
          }}
          style={styles.headerIconBtn}
          activeOpacity={0.75}
        >
          <CleanLineIcon name="arrow-left" size={22} color="#111827" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{tr('ยืนยันคำสั่งซื้อ', 'Checkout')}</Text>
        <ScreenGuideHelpButton app="customer" topic="customer_checkout" compact />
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
        {!isValidThaiPhone(profile?.phone) && (
          <View
            style={{
              backgroundColor: '#FFFBEB',
              borderWidth: 1.5,
              borderColor: '#F59E0B',
              borderRadius: 14,
              padding: 12,
              marginBottom: 14,
              gap: 6,
            }}
          >
            <Text style={{ fontSize: 13.5, color: '#92400E', ...makeFontStyle('800') }}>
              {tr('เบอร์โทรศัพท์ติดต่อไรเดอร์ *', 'Rider Contact Phone *')}
            </Text>
            <Text style={{ fontSize: 11.5, color: '#78350F', ...makeFontStyle('500') }}>
              {tr(
                'กรุณากรอกเบอร์มือถือไทยที่ติดต่อได้จริง (ใช้บันทึกไว้ในโปรไฟล์สำหรับออเดอร์นี้และครั้งถัดไป)',
                'Enter a reachable Thai mobile number (saved to your profile for this and future orders).'
              )}
            </Text>
            <TextInput
              style={{
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: isValidThaiPhone(contactPhoneInput) ? '#16A34A' : '#D97706',
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 14.5,
                color: '#0F172A',
                ...makeFontStyle('600'),
              }}
              keyboardType="phone-pad"
              maxLength={12}
              placeholder="08X-XXX-XXXX"
              placeholderTextColor="#9CA3AF"
              value={contactPhoneInput}
              onChangeText={setContactPhoneInput}
            />
          </View>
        )}
        {/* Multi-Shop Add-On Banner (Order up to 5 open shops in one delivery!) */}
        {!isPickup && orderScheduleMode === 'now' && (
          <MultiShopAddOnBanner
            onPressAddShop={() => setShowMultiShopModal(true)}
            onPressSelectExistingShop={(mid) => router.push(`/shop?id=${mid}` as any)}
            compact
          />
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
            style={[
              styles.deliveryModeBtn,
              deliveryMode === 'pickup' && styles.deliveryModeBtnActive,
              isMultiShop && { opacity: 0.55 },
            ]}
            onPress={() => {
              if (isMultiShop) {
                setDeliveryMode('pickup');
                return;
              }
              setDeliveryMode('pickup');
              setPaymentMethod('promptpay');
            }}
            activeOpacity={0.85}
          >
            <Text style={[styles.deliveryModeBtnText, deliveryMode === 'pickup' && styles.deliveryModeBtnTextActive]}>
              {tr('🛍️ รับเองที่ร้าน (Pick-up)', '🛍️ Self Pick-up')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Order Timing: Immediate vs Scheduled Pre-order */}
        {(() => {
          const slotOptions = buildScheduledTimeSlots({
            dayOffset: scheduleDayOffset,
            schedules: merchantHours,
            lang: language,
          });
          const schedMeta = scheduledForIso ? computeScheduledOrderTimestamps(scheduledForIso) : null;
          const toggleMode = (nextMode: 'now' | 'scheduled') => {
            if (nextMode === 'now') {
              if (!isMultiShop && merchantIsOpen === false) {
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
            const picked = pickEarliestScheduledSlot({
              schedules: merchantHours,
              lang: language,
              preferredIso: scheduledForIso,
            });
            setScheduleDayOffset(picked.dayOffset);
            setOrderSchedule('scheduled', picked.slotIso);
          };

          return (
            <View style={styles.scheduleCard}>
              <Text style={styles.scheduleCardTitle}>{tr('⏰ เวลารับอาหาร', '⏰ Receive Time')}</Text>
              {!isMultiShop && merchantIsOpen === false && (
                <View
                  style={{
                    backgroundColor: '#FEF2F2',
                    borderWidth: 1,
                    borderColor: '#FCA5A5',
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, color: '#DC2626', ...makeFontStyle('800') }}>
                    {tr(
                      '🔴 ร้านปิดให้บริการขณะนี้ • ระบบสลับเป็น "สั่งล่วงหน้า" ให้อัตโนมัติ',
                      '🔴 Store is currently closed • Switched to "Pre-order" automatically'
                    )}
                  </Text>
                </View>
              )}
              <View style={styles.scheduleModeRow}>
                <TouchableOpacity
                  style={[
                    styles.scheduleModeBtn,
                    orderScheduleMode === 'now' && styles.scheduleModeBtnActive,
                    !isMultiShop && merchantIsOpen === false && { opacity: 0.45 },
                  ]}
                  onPress={() => toggleMode('now')}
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
                    isMultiShop && { opacity: 0.55 },
                  ]}
                  onPress={() => toggleMode('scheduled')}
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
                <View style={styles.scheduleBody}>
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
                          onPress={() => {
                            setScheduleDayOffset(d.day);
                            const nextSlots = buildScheduledTimeSlots({
                              dayOffset: d.day,
                              schedules: merchantHours,
                              lang: language,
                            });
                            setOrderSchedule('scheduled', nextSlots[0]?.value || null);
                          }}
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
                    label={tr('เลือกเวลานัดรับ *', 'Select Scheduled Time *')}
                    title={tr('เลือกเวลานัดรับล่วงหน้า', 'Choose Pre-order Time')}
                    placeholder={
                      slotOptions.length > 0
                        ? tr('เลือกเวลานัดรับ...', 'Select time slot...')
                        : tr('ไม่มีรอบเวลาวันนี้ (ลองเลือกพรุ่งนี้)', 'No slots left today (try Tomorrow)')
                    }
                    options={slotOptions.map((s) => ({
                      value: s.value,
                      label: s.label,
                      sublabel: s.sublabel,
                    }))}
                    value={scheduledForIso || ''}
                    onSelect={(val) => setOrderSchedule('scheduled', String(val))}
                    disabled={slotOptions.length === 0}
                  />

                  {schedMeta ? (
                    <View style={styles.scheduleTimelineBox}>
                      <Text style={styles.scheduleTimelineLine}>
                        {tr(
                          `📅 เวลานัดรับของลูกค้า: ${formatScheduledTimeThai(schedMeta.scheduledForIso, new Date(), 'th')}`,
                          `📅 Customer Receive Time: ${formatScheduledTimeThai(schedMeta.scheduledForIso, new Date(), 'en')}`
                        )}
                      </Text>
                      <Text style={styles.scheduleTimelineSub}>
                        {tr(
                          `• แจ้งเข้าระบบร้านล่วงหน้า: ${formatClockHHMM(schedMeta.merchantAlertAtIso)} น. (ก่อนไรเดอร์เข้ารับ 15 นาที)`,
                          `• Store prep alert: ${formatClockHHMM(schedMeta.merchantAlertAtIso)} (15 min before rider dispatch)`
                        )}
                      </Text>
                      {!isPickup && (
                        <Text style={styles.scheduleTimelineSub}>
                          {tr(
                            `• เรียกไรเดอร์เข้ารับที่ร้าน: ${formatClockHHMM(schedMeta.riderDispatchAtIso)} น. (ก่อนเวลานัดรับ 40 นาที)`,
                            `• Rider pickup at store: ${formatClockHHMM(schedMeta.riderDispatchAtIso)} (40 min before receive time)`
                          )}
                        </Text>
                      )}
                    </View>
                  ) : null}
                </View>
              )}
            </View>
          );
        })()}

        {/* 1. Address Section OR Restaurant Pickup Highlight Card */}
        {isPickup ? (
          <View style={styles.pickupHighlightCard}>
            <View style={styles.pickupHighlightHeader}>
              <View style={styles.pickupHighlightIconBox}>
                <Text style={{ fontSize: 24 }}>🛍️</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.pickupHighlightTitle}>
                  {tr('รับอาหารเองที่ร้าน: ', 'Self Pick-up at: ')}
                  {merchantName || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant')}
                </Text>
                <Text style={styles.pickupHighlightSub}>
                  {tr(
                    `📍 พิกัดร้าน: ${shopCoords.lat.toFixed(5)}, ${shopCoords.lng.toFixed(5)} • ระยะห่าง ~${distanceKm} กม.`,
                    `📍 Store coords: ${shopCoords.lat.toFixed(5)}, ${shopCoords.lng.toFixed(5)} • ~${distanceKm} km away`
                  )}
                </Text>
              </View>
              <View style={styles.freeFeeBadge}>
                <Text style={styles.freeFeeBadgeText}>{tr('ฟรีค่าส่ง ฿0', 'Free ฿0')}</Text>
              </View>
            </View>

            <View style={styles.pickupNoticeBox}>
              <Text style={styles.pickupNoticeItem}>
                {tr(
                  'ชำระพร้อมเพย์ QR ล่วงหน้า และรับอาหารที่หน้าร้านเมื่อปรุงเสร็จ',
                  'Pay PromptPay QR in advance and pick up directly at the store when ready.'
                )}
              </Text>
            </View>
          </View>
        ) : (
          <>
            <Text style={styles.sectionHeading}>
              {tr('ที่อยู่จัดส่ง', 'Delivery Address')}
            </Text>
            <View style={styles.dropoffModeRow}>
              <TouchableOpacity
                style={[
                  styles.dropoffModePill,
                  dropoffMode === 'current_gps' && styles.dropoffModePillActive,
                ]}
                onPress={handleSnapDropoffToCurrentGps}
                disabled={refreshingDropoffGps}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.dropoffModeText,
                    dropoffMode === 'current_gps' && styles.dropoffModeTextActive,
                  ]}
                >
                  {refreshingDropoffGps
                    ? tr('⏳ กำลังจับตำแหน่ง...', '⏳ Locating GPS...')
                    : tr('📍 ตำแหน่งปัจจุบัน', '📍 Current GPS')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.dropoffModePill,
                  dropoffMode === 'custom_recipient' && styles.dropoffModePillActive,
                ]}
                onPress={() => setDropoffMode('custom_recipient')}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.dropoffModeText,
                    dropoffMode === 'custom_recipient' && styles.dropoffModeTextActive,
                  ]}
                >
                  {tr('🎁 ส่งให้คนอื่น / ปักหมุดเอง', '🎁 Custom Pin / Others')}
                </Text>
              </TouchableOpacity>
            </View>

            {dropoffMode === 'custom_recipient' && (
              <View style={styles.recipientCard}>
                <Text style={styles.recipientCardTitle}>
                  {tr(
                    'ข้อมูลผู้รับปลายทาง (กรณีสั่งแทนเพื่อน/ครอบครัว — ไม่บังคับ)',
                    'Recipient Info (optional if ordering for someone else)'
                  )}
                </Text>
                <TextInput
                  style={styles.recipientInput}
                  placeholder={tr(
                    'ชื่อผู้รับ (เช่น คุณแม่, ป้าพร — ถ้าเว้นว่างใช้ชื่อผู้สั่ง)',
                    'Recipient name (leave blank to use your name)'
                  )}
                  placeholderTextColor="#9CA3AF"
                  value={recipientName}
                  onChangeText={setRecipientName}
                />
                <TextInput
                  style={[styles.recipientInput, { marginBottom: 0 }]}
                  placeholder={tr(
                    'เบอร์โทรผู้รับให้ไรเดอร์ติดต่อเมื่อถึงจุดส่ง (ไม่บังคับ)',
                    'Recipient phone for rider upon arrival (optional)'
                  )}
                  placeholderTextColor="#9CA3AF"
                  keyboardType="phone-pad"
                  value={recipientPhone}
                  onChangeText={setRecipientPhone}
                />
              </View>
            )}

            <TouchableOpacity
              style={styles.optionCardRow}
              onPress={() => setShowAddressModal(true)}
              activeOpacity={0.85}
            >
              <View style={styles.leftIconCircle}>
                <CleanLineIcon name="pin" size={20} color="#111827" />
              </View>
              <View style={styles.optionMiddle}>
                <Text style={styles.optionPrimaryTitle}>
                  {selectedAddress?.label || tr('บ้าน / ที่พัก', 'Home / Place')}
                </Text>
                <Text style={styles.optionSubText} numberOfLines={2}>
                  {selectedAddress?.address_text || liveUserLocName || 'อ.ศรีธาตุ, จ.อุดรธานี'}
                </Text>
              </View>
              <Text style={styles.changeLinkText}>{tr('เปลี่ยน ›', 'Change ›')}</Text>
            </TouchableOpacity>

            <View style={{ marginTop: 10, marginBottom: 4 }}>
              <CustomerGoogleMapPinPicker
                lat={selectedAddress?.lat || liveUserCoords.lat}
                lng={selectedAddress?.lng || liveUserCoords.lng}
                addressLabel={selectedAddress?.address_text || liveUserLocName}
                height={215}
                shopLat={shopCoords.lat}
                shopLng={shopCoords.lng}
                shopName={merchantName || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant')}
                syncVersion={checkoutMapSyncVersion}
                isRefreshingGps={refreshingDropoffGps}
                onRequestGpsRefresh={handleSnapDropoffToCurrentGps}
                onPinChange={handleGoogleMapPinMoved}
              />
            </View>
          </>
        )}

        <View style={styles.sectionDivider} />

        {/* 2. Payment Method — Clean 1-Tap Inline Cards (Grab / LINE MAN style) */}
        <Text style={styles.sectionHeading}>{tr('วิธีชำระเงิน', 'Payment')}</Text>
        <View style={styles.paymentInlineRow}>
          <TouchableOpacity
            style={[
              styles.paymentInlineCard,
              (isPickup || paymentMethod !== 'cash') && styles.paymentInlineCardActive,
            ]}
            onPress={() => setPaymentMethod('promptpay')}
            activeOpacity={0.85}
          >
            <BankLogo bankId="PROMPTPAY" size={28} style={{ borderRadius: 14 }} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.paymentInlineTitle} numberOfLines={1}>
                {tr('พร้อมเพย์ QR', 'PromptPay QR')}
              </Text>
              <Text style={styles.paymentInlineSub} numberOfLines={1}>
                {isPickup
                  ? tr('รับที่ร้าน', 'Pick-up')
                  : tr('สแกนจ่ายอัตโนมัติ', 'Auto-verify')}
              </Text>
            </View>
            {(isPickup || paymentMethod !== 'cash') ? (
              <Text style={styles.paymentInlineCheck}>✓</Text>
            ) : null}
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.paymentInlineCard,
              paymentMethod === 'cash' && !isCashDisabled && styles.paymentInlineCardActive,
              isCashDisabled && { opacity: 0.45, backgroundColor: '#F3F4F6', borderColor: '#E5E7EB' },
            ]}
            onPress={() => {
              if (isCashDisabled) {
                showAlert(
                  tr('ไม่สามารถเลือกเงินสดได้', 'Cash Unavailable'),
                  isPickup
                    ? tr('ออเดอร์รับเองที่ร้านชำระด้วยพร้อมเพย์ QR เท่านั้น', 'Self Pick-up requires PromptPay QR.')
                    : isCashRestrictedAfterUnban
                    ? tr('เบอร์นี้จำกัดให้ชำระพร้อมเพย์ QR เท่านั้น', 'This phone number is restricted to PromptPay QR.')
                    : tr('ยอดเกิน ฿500 ใช้พร้อมเพย์ QR เท่านั้น', 'Orders over ฿500 require PromptPay QR.')
                );
                return;
              }
              setUseCoin(false);
              setPaymentMethod('cash');
            }}
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 21 }}>💵</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.paymentInlineTitle} numberOfLines={1}>
                {tr('เงินสด', 'Cash')}
              </Text>
              <Text style={styles.paymentInlineSub} numberOfLines={1}>
                {isPickup
                  ? tr('งดรับที่ร้าน', 'No pick-up cash')
                  : isCashRestrictedAfterUnban
                  ? tr('เฉพาะ QR', 'QR only')
                  : isOverCashLimit
                  ? tr('ยอดเกิน ฿500', 'Over ฿500')
                  : tr('ไม่เกิน ฿500', 'Up to ฿500')}
              </Text>
            </View>
            {paymentMethod === 'cash' && !isCashDisabled ? (
              <Text style={styles.paymentInlineCheck}>✓</Text>
            ) : null}
          </TouchableOpacity>
        </View>

        {/* v7.41 DUMRI Coin redemption toggle (shown only when the customer holds coins) */}
        {coinBalance > 0 && (
          <View
            style={{
              marginTop: 10,
              borderWidth: 1,
              borderColor: coinActive ? '#D4AF37' : '#E5E7EB',
              backgroundColor: coinActive ? '#FFFBEB' : '#FFFFFF',
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
            }}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={coinBelowMinOrder || coinBudgetExhausted}
              onPress={() => {
                if (coinBelowMinOrder || coinBudgetExhausted) return;
                if (coinActive) {
                  setUseCoin(false);
                } else {
                  if (paymentMethod === 'cash') setPaymentMethod('promptpay');
                  setUseCoin(true);
                }
              }}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
            >
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={{ fontSize: 13, color: '#0F172A', ...makeFontStyle('800') }}>
                  {tr('🪙 ใช้เหรียญดำริลดค่าอาหาร / ค่าจัดส่ง', '🪙 Use DUMRI Coins on Food & Delivery')}
                </Text>
                <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2, ...makeFontStyle('600') }}>
                  {tr(
                    `คงเหลือ ${coinBalance} เหรียญ • สูงสุด ${coinMaxPerOrder}/บิล • ลด ฿${coinBahtPerCoin}/เหรียญ${coinMinRedeem > 0 ? ` • ยอด ≥ ฿${coinMinRedeem}` : ''}`,
                    `${coinBalance} left • Max ${coinMaxPerOrder}/order • ฿${coinBahtPerCoin}/coin${coinMinRedeem > 0 ? ` • Min ฿${coinMinRedeem}` : ''}`
                  )}
                </Text>
              </View>
              <View
                style={{
                  width: 44,
                  height: 26,
                  borderRadius: 13,
                  padding: 3,
                  backgroundColor: coinActive ? '#D4AF37' : '#CBD5E1',
                  alignItems: coinActive ? 'flex-end' : 'flex-start',
                }}
              >
                <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF' }} />
              </View>
            </TouchableOpacity>

            {coinBudgetExhausted ? (
              <Text style={{ fontSize: 11.5, color: '#B45309', marginTop: 6, ...makeFontStyle('700') }}>
                {tr(
                  'งบส่วนลดเหรียญดำริประจำเดือนนี้เต็มแล้ว เหรียญของคุณยังอยู่ครบ สามารถใช้ได้เดือนถัดไปครับ',
                  'Monthly coin discount budget is reached. Your coins stay safe for next month.'
                )}
              </Text>
            ) : coinBelowMinOrder ? (
              <Text style={{ fontSize: 11.5, color: '#B45309', marginTop: 6, ...makeFontStyle('700') }}>
                {tr(
                  `สั่งเพิ่มอีก ฿${Math.ceil(coinMinRedeem - estimatedTotal)} (ยอดครบ ฿${coinMinRedeem}) เพื่อใช้ส่วนลดเหรียญดำริ`,
                  `Add ฿${Math.ceil(coinMinRedeem - estimatedTotal)} more (min ฿${coinMinRedeem}) to redeem coins`
                )}
              </Text>
            ) : !coinPaymentEligible ? (
              <Text style={{ fontSize: 11.5, color: '#B45309', marginTop: 6, ...makeFontStyle('700') }}>
                {tr(
                  'แตะเปิดเพื่อสลับเป็นพร้อมเพย์ QR และใช้ส่วนลดเหรียญดำริทันที',
                  'Tap to switch to PromptPay QR and apply your coin discount'
                )}
              </Text>
            ) : coinActive ? (
              <View style={{ marginTop: 8 }}>
                {maxCoinsUsable >= 5 ? (
                  <CompactSelectDropdown
                    label={tr('จำนวนเหรียญที่ใช้', 'Coins to use')}
                    title={tr('เลือกจำนวนเหรียญดำริ', 'Choose number of coins')}
                    options={Array.from({ length: maxCoinsUsable }, (_, i) => ({
                      value: i + 1,
                      label: tr(`${i + 1} เหรียญ`, `${i + 1} coin(s)`),
                      sublabel: tr(
                        `ลดสูงสุด ฿${calcCheckoutCoinDiscount(i + 1)}`,
                        `Up to ฿${calcCheckoutCoinDiscount(i + 1)} off`
                      ),
                    }))}
                    value={safeCoinCount}
                    onSelect={(val) => setCoinCount(Number(val))}
                  />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') }}>
                      {tr('จำนวนเหรียญที่ใช้', 'Coins to use')}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <TouchableOpacity
                        onPress={() => setCoinCount(Math.max(1, safeCoinCount - 1))}
                        disabled={safeCoinCount <= 1}
                        style={{ width: 30, height: 30, borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', justifyContent: 'center', opacity: safeCoinCount <= 1 ? 0.4 : 1 }}
                      >
                        <Text style={{ fontSize: 16, color: '#0F172A', ...makeFontStyle('800') }}>−</Text>
                      </TouchableOpacity>
                      <AnimatedSlideNumber
                        value={safeCoinCount}
                        textStyle={{ minWidth: 34, textAlign: 'center', fontSize: 14, color: '#0F172A', ...makeFontStyle('800') }}
                      />
                      <TouchableOpacity
                        onPress={() => setCoinCount(Math.min(maxCoinsUsable, safeCoinCount + 1))}
                        disabled={safeCoinCount >= maxCoinsUsable}
                        style={{ width: 30, height: 30, borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', justifyContent: 'center', opacity: safeCoinCount >= maxCoinsUsable ? 0.4 : 1 }}
                      >
                        <Text style={{ fontSize: 16, color: '#0F172A', ...makeFontStyle('800') }}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </View>
            ) : null}
          </View>
        )}

        {/* Handover Mode (Direct vs Leave at Spot with Rider Chat Photo) */}
        {!isPickup && (
          <View style={styles.handoverCard}>
            <Text style={styles.handoverTitle}>
              {tr('วิธีรับอาหาร', 'Drop-off')}
            </Text>
            <View style={styles.dropoffModeRow}>
              <TouchableOpacity
                style={[
                  styles.dropoffModePill,
                  handoverMode === 'hand' && styles.dropoffModePillActive,
                ]}
                onPress={() => setHandoverMode('hand')}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.dropoffModeText,
                    handoverMode === 'hand' && styles.dropoffModeTextActive,
                  ]}
                >
                  {tr('รับกับมือ', 'Hand to me')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.dropoffModePill,
                  handoverMode === 'dropoff_chat' && styles.dropoffModePillActive,
                ]}
                onPress={() => setHandoverMode('dropoff_chat')}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.dropoffModeText,
                    handoverMode === 'dropoff_chat' && styles.dropoffModeTextActive,
                  ]}
                >
                  {tr('ฝากวางไว้ (ส่งรูปแชท)', 'Leave at spot (photo)')}
                </Text>
              </TouchableOpacity>
            </View>

            {handoverMode === 'dropoff_chat' && (
              <View style={styles.handoverBody}>
                <View style={styles.handoverChipsWrap}>
                  {[
                    tr('วางไว้ที่โต๊ะ/กล่องใต้ตึก', 'Table / box downstairs'),
                    tr('แขวนไว้ที่รั้ว/ประตูหน้าบ้าน', 'Hang at front gate'),
                    tr('ฝากไว้ที่ป้อม รปภ./ประชาสัมพันธ์', 'Security / reception desk'),
                    tr('วางไว้หน้าห้อง', 'Leave at door'),
                  ].map((chip) => {
                    const active = dropoffSpotNote.trim() === chip;
                    return (
                      <TouchableOpacity
                        key={chip}
                        style={[styles.handoverChip, active && styles.handoverChipActive]}
                        onPress={() => setDropoffSpotNote(chip)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.handoverChipText,
                            active && styles.handoverChipTextActive,
                          ]}
                        >
                          {chip}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <TextInput
                  style={styles.recipientInput}
                  placeholder={tr(
                    'ระบุจุดวางของ เช่น ตึก D กล่องรับอาหารใต้ตึก...',
                    'Specify drop-off spot (e.g. Building D lobby table)...'
                  )}
                  placeholderTextColor="#9CA3AF"
                  value={dropoffSpotNote}
                  onChangeText={setDropoffSpotNote}
                  maxLength={140}
                />
              </View>
            )}
          </View>
        )}

        {/* Note for Rider / Restaurant + Cutlery Preference Badge */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: requestCutlery ? '#FEFCE8' : '#F0FDF4',
            borderWidth: 1,
            borderColor: requestCutlery ? '#FDE047' : '#BBF7D0',
            borderRadius: 10,
            paddingHorizontal: 12,
            paddingVertical: 8,
            marginTop: 10,
            marginBottom: 4,
          }}
        >
          <Text style={{ fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') }}>
            {requestCutlery
              ? tr('🍴 ขอรับช้อนส้อมพลาสติก', '🍴 Request plastic cutlery')
              : tr('🌿 ไม่รับช้อนส้อม (ช่วยลดขยะพลาสติก)', '🌿 No plastic cutlery')}
          </Text>
          <TouchableOpacity onPress={() => router.push('/cart' as any)} activeOpacity={0.75}>
            <Text style={{ fontSize: 12, color: '#B45309', ...makeFontStyle('800') }}>
              {tr('แก้ในตะกร้า ›', 'Edit in cart ›')}
            </Text>
          </TouchableOpacity>
        </View>
        <View style={styles.noteInputWrap}>
          <TextInput
            style={styles.noteInput}
            placeholder={
              isPickup
                ? tr('ฝากข้อความถึงร้านค้า (เช่น ขอซอสเพิ่ม, ไม่ใส่ผัก)...', 'Note to restaurant (e.g. extra sauce, no veggies)...')
                : tr('ฝากข้อความถึงร้านค้าหรือไรเดอร์ (เช่น ฝากไว้ที่ล็อบบี้)...', 'Note to restaurant or rider (e.g. leave at lobby)...')
            }
            placeholderTextColor="#9CA3AF"
            value={orderNote}
            onChangeText={setOrderNote}
          />
        </View>

        <View style={styles.sectionDivider} />

        {/* 4. Order Summary Breakdown */}
        <View style={styles.summaryBlock}>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>
              {displayVatEnabled
                ? (quote?.vat_mode ?? merchantVat.vatMode) === 'inclusive'
                  ? tr('ค่าอาหาร (รวม VAT แล้ว)', 'Subtotal (incl. VAT)')
                  : tr('ค่าอาหาร (ก่อน VAT)', 'Subtotal (excl. VAT)')
                : tr('ค่าอาหารรวม', 'Subtotal')}
            </Text>
            <Text style={styles.summaryVal}>
              ฿{displayVatEnabled && (quote?.vat_mode ?? merchantVat.vatMode) === 'inclusive'
                ? hasPromoDiscount
                  ? vatBreakdown.preVatAmount.toFixed(2)
                  : Number(quote?.pre_vat_subtotal ?? vatBreakdown.preVatAmount).toFixed(2)
                : subtotal}
            </Text>
          </View>

          {displayVatEnabled && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>
                {tr(`ภาษีมูลค่าเพิ่มร้านค้า (VAT ${displayVatRate}%)`, `Merchant VAT (${displayVatRate}%)`)}
              </Text>
              <Text style={styles.summaryVal}>฿{displayVatAmount.toFixed(2)}</Text>
            </View>
          )}

          {discountAmount > 0 && (
            <View style={styles.summaryRow}>
              <Text style={[styles.summaryLabel, { color: '#16A34A', flex: 1, marginRight: 8 }]} numberOfLines={1}>
                {appliedPromotion
                  ? tr(
                      `ส่วนลดโปรโมชั่นร้านค้า (${appliedPromotion.title})`,
                      `Store Promo (${appliedPromotion.title})`
                    )
                  : tr('ส่วนลดโปรโมชั่นร้านค้า', 'Store Promotion Discount')}
              </Text>
              <Text style={[styles.summaryVal, { color: '#16A34A' }]}>-฿{discountAmount}</Text>
            </View>
          )}

          {freeGiftText ? (
            <View style={styles.summaryRow}>
              <Text style={[styles.summaryLabel, { color: '#15803D', flex: 1, marginRight: 8 }]} numberOfLines={1}>
                {tr(`🎁 แถมฟรีจากร้าน: ${freeGiftText}`, `🎁 Free gift: ${freeGiftText}`)}
              </Text>
              <Text style={[styles.summaryVal, { color: '#15803D' }]}>{tr('ฟรี', 'Free')}</Text>
            </View>
          ) : null}

          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>
              {isPickup
                ? tr('ค่าจัดส่ง (รับเองที่ร้าน ฟรีค่าส่ง)', 'Delivery Fee (Self Pick-up Free)')
                : multiBundleCalc
                ? tr(
                    `ค่าจัดส่งรวม ${shopCount} ร้าน (ไรเดอร์รับ 100%)`,
                    `Multi-Shop Delivery (${shopCount} stores • 100% to rider)`
                  )
                : tr(`ค่าจัดส่ง (${displayDistanceKm} กม.)`, `Delivery Fee (${displayDistanceKm} km)`)}
            </Text>
            <Text
              style={[
                styles.summaryVal,
                isPickup && { color: '#16A34A', ...makeFontStyle('800') },
              ]}
            >
              {isPickup ? tr('ฟรี ฿0', 'Free ฿0') : `฿${displayDeliveryFee}`}
            </Text>
          </View>

          {multiBundleCalc && (
            <View
              style={{
                backgroundColor: '#F7F7F5',
                borderRadius: 10,
                padding: 10,
                marginVertical: 4,
                borderWidth: 1,
                borderColor: '#E5E2D9',
                gap: 4,
              }}
            >
              {multiBundleCalc.bundleQuote.orderedStops.map((st) => (
                <View
                  key={`chk-stop-${st.merchantId}`}
                  style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}
                >
                  <Text style={{ flex: 1, fontSize: 11.5, color: '#52524C' }} numberOfLines={1}>
                    {st.sequence === 1
                      ? `1. ${st.merchantName} (ค่าส่งหลัก ${multiBundleCalc.bundleQuote.baseDistanceKm} กม.)`
                      : `${st.sequence}. แวะ ${st.merchantName} (ห่าง ${st.hopDistanceKm} กม.)`}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: '#0A0A0A', ...makeFontStyle('700') }}>
                    {st.sequence === 1 ? `฿${st.deliveryFeeShare}` : `+฿${st.hopFee}`}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {displayPlatformFee > 0 && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>
                {tr('ค่าระบบ', 'Platform Fee')}
              </Text>
              <Text style={styles.summaryVal}>฿{displayPlatformFee}</Text>
            </View>
          )}

          {coinActive && coinPreviewDiscount > 0 ? (
            <View style={[styles.summaryRow, { alignItems: 'center' }]}>
              <Text style={[styles.summaryLabel, { color: '#B45309', flex: 1, marginRight: 8 }]} numberOfLines={2}>
                {tr(
                  `🪙 ส่วนลดเหรียญดำริ (${safeCoinCount} เหรียญ • ลดค่าอาหาร/ค่าส่ง)`,
                  `🪙 DUMRI Coins (${safeCoinCount} • Food/Delivery)`
                )}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.summaryVal, { color: '#B45309' }]}>-฿{coinPreviewDiscount}</Text>
                <TouchableOpacity
                  onPress={() => setUseCoin(false)}
                  activeOpacity={0.75}
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 6,
                    backgroundColor: '#FEF3C7',
                    borderWidth: 1,
                    borderColor: '#F59E0B',
                  }}
                >
                  <Text style={{ fontSize: 10.5, color: '#92400E', ...makeFontStyle('800') }}>
                    {tr('ไม่ใช้', 'Remove')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : coinBalance > 0 && coinBahtPerCoin > 0 && maxPossibleCoinDiscount > 0 ? (
            <View
              style={[
                styles.summaryRow,
                {
                  alignItems: 'center',
                  backgroundColor: '#FFF8E1',
                  borderWidth: 1,
                  borderColor: '#F5D35C',
                  borderRadius: 10,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  marginVertical: 4,
                  gap: 8,
                },
              ]}
            >
              <Text
                style={{ flex: 1, fontSize: 12, color: '#9A6B00', lineHeight: 16, ...makeFontStyle('700') }}
              >
                {tr(
                  `🪙 มีเหรียญดำริ ${coinBalance} เหรียญ (ลดค่าอาหาร/ค่าส่งสูงสุด -฿${maxPossibleCoinDiscount})`,
                  `🪙 ${coinBalance} DUMRI Coin(s) available (save up to -฿${maxPossibleCoinDiscount})`
                )}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  if (paymentMethod === 'cash') setPaymentMethod('promptpay');
                  setUseCoin(true);
                }}
                activeOpacity={0.8}
                style={{
                  backgroundColor: '#F5B800',
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  flexShrink: 0,
                }}
              >
                <Text style={{ fontSize: 11.5, color: '#0A0A0A', ...makeFontStyle('800') }}>
                  {tr('ใช้ส่วนลด', 'Apply')}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={[styles.summaryRow, { marginTop: 8 }]}>
            <Text style={styles.totalLabel}>{tr('ยอดสุทธิ', 'Total')}</Text>
            <RollingCurrencyText
              amount={Number((finalTotal - coinPreviewDiscount).toFixed(2))}
              prefix="฿"
              textStyle={styles.totalVal}
            />
          </View>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>

      {/* Bottom Sticky Place Order Button */}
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
              {tr(
                `⚠️ อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม.) — ระยะจริง ${displayDistanceKm} กม. (ค่าส่ง ฿${displayDeliveryFee})`,
                `⚠️ Out of range (>25 km) — distance ${displayDistanceKm} km (fee ฿${displayDeliveryFee})`
              )}
            </Text>
            <Text style={{ fontSize: 11.5, color: '#7F1D1D', marginTop: 2 }}>
              {tr(
                'แตะเปลี่ยนที่อยู่เพื่อปักหมุดภายในระยะ 25 กม. หรือสลับเป็นโหมดรับเองที่ร้านด้านบน',
                'Tap address to move pin within 25 km or switch to Self Pick-up above.'
              )}
            </Text>
          </View>
        )}
        <TouchableOpacity
          style={[
            styles.placeOrderBtn,
            Platform.OS === 'web' &&
              !isOutOfRange &&
              ({
                backgroundImage:
                  'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
              } as any),
            (submittingOrder || isOutOfRange) && { opacity: 0.65, backgroundColor: '#E2E8F0' },
          ]}
          onPress={handleConfirmOrder}
          disabled={submittingOrder || isOutOfRange}
          activeOpacity={0.9}
        >
          {submittingOrder ? (
            <ActivityIndicator color="#111827" />
          ) : (
            <Text style={[styles.placeOrderBtnText, isOutOfRange && { color: '#64748B' }]}>
              {isOutOfRange
                ? tr(`นอกพื้นที่ส่ง (>25 กม.) • ฿${Number((finalTotal - coinPreviewDiscount).toFixed(2))}`, `Out of range (>25 km) • ฿${Number((finalTotal - coinPreviewDiscount).toFixed(2))}`)
                : isPickup
                  ? tr(`สั่งรับที่ร้าน • ฿${Number((finalTotal - coinPreviewDiscount).toFixed(2))}`, `Order Pick-up • ฿${Number((finalTotal - coinPreviewDiscount).toFixed(2))}`)
                  : tr(`สั่งซื้อ • ฿${Number((finalTotal - coinPreviewDiscount).toFixed(2))}`, `Place Order • ฿${Number((finalTotal - coinPreviewDiscount).toFixed(2))}`)}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Address Selection & Pin Modal */}
      <Modal
        visible={showAddressModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowAddressModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>{tr('เลือกที่อยู่จัดส่ง', 'Select Delivery Address')}</Text>
              <TouchableOpacity onPress={() => setShowAddressModal(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 480 }} showsVerticalScrollIndicator={false}>
              <Text style={[styles.subSectionLabel, { marginTop: 0, marginBottom: 8 }]}>
                {tr(
                  '🗺️ เลื่อนหมุดหรือแตะบน Google Maps เพื่อระบุตำแหน่งจัดส่งให้ตรงจุด',
                  '🗺️ Drag pin or tap on Google Maps to set your exact drop-off point'
                )}
              </Text>
              <View style={{ marginBottom: 12 }}>
                <CustomerGoogleMapPinPicker
                  lat={selectedAddress?.lat || liveUserCoords.lat}
                  lng={selectedAddress?.lng || liveUserCoords.lng}
                  addressLabel={selectedAddress?.address_text || liveUserLocName}
                  height={250}
                  shopLat={shopCoords.lat}
                  shopLng={shopCoords.lng}
                  shopName={merchantName || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant')}
                  syncVersion={checkoutMapSyncVersion}
                  isRefreshingGps={refreshingDropoffGps}
                  onRequestGpsRefresh={handleSnapDropoffToCurrentGps}
                  onPinChange={handleGoogleMapPinMoved}
                />
              </View>

              {addresses.map((addr) => {
                const isSelected = selectedAddress?.id === addr.id;
                return (
                  <TouchableOpacity
                    key={addr.id}
                    style={[styles.modalOptionCard, isSelected && styles.modalOptionCardActive]}
                    onPress={() => {
                      setDropoffMode(addr.id === 999999 ? 'current_gps' : 'custom_recipient');
                      userSelectedAddressManuallyRef.current = true;
                      setSelectedAddress(addr);
                      setCheckoutMapSyncVersion((v) => v + 1);
                      setShowAddressModal(false);
                    }}
                  >
                    <Text style={styles.modalOptionTitle}>📍 {addr.label}</Text>
                    <Text style={styles.modalOptionSub}>{addr.address_text}</Text>
                    <Text style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                      {tr(
                        `พิกัด: ${Number(addr.lat ?? safeLiveLat).toFixed(5)}, ${Number(addr.lng ?? safeLiveLng).toFixed(5)}`,
                        `Coords: ${Number(addr.lat ?? safeLiveLat).toFixed(5)}, ${Number(addr.lng ?? safeLiveLng).toFixed(5)}`
                      )}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <Text style={styles.subSectionLabel}>
                {tr('รายละเอียดที่อยู่จากหมุด Google Maps / เพิ่มจุดสังเกต', 'Address details & landmark')}
              </Text>
              <TextInput
                style={styles.modalInput}
                placeholder={tr('ชื่อสถานที่ (เช่น บ้าน, ที่ทำงาน)', 'Label (e.g. Home, Office)')}
                placeholderTextColor="#9CA3AF"
                value={newLabel}
                onChangeText={setNewLabel}
              />
              <TextInput
                style={styles.modalInput}
                placeholder={tr('ที่อยู่ตามหมุด Google Maps (แก้ไขหรือเพิ่มเติมบ้านเลขที่ได้)...', 'Street address / house no...')}
                placeholderTextColor="#9CA3AF"
                value={newAddressText}
                onChangeText={setNewAddressText}
              />
              <TextInput
                style={styles.modalInput}
                placeholder={tr('จุดสังเกตเพิ่มเติม (เช่น รั้วสีขาว, ฝากไว้ที่ป้อมยาม)...', 'Landmark / instructions (e.g. white gate)...')}
                placeholderTextColor="#9CA3AF"
                value={newDetail}
                onChangeText={setNewDetail}
              />
              <TouchableOpacity
                style={styles.modalSaveYellowBtn}
                onPress={handleSaveAddress}
                disabled={savingAddress}
              >
                <Text style={styles.modalSaveYellowText}>
                  {savingAddress ? tr('กำลังบันทึก...', 'Saving...') : tr('ยืนยันใช้ตำแหน่งหมุดนี้', 'Confirm This Pin')}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>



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
    borderBottomColor: '#E5E2D9',
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBackArrow: {
    fontSize: 22,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  headerTitle: {
    fontSize: 19,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 120,
  },
  sectionHeading: {
    fontSize: 15.5,
    color: '#111827',
    marginBottom: 12,
    ...makeFontStyle('800'),
  },
  optionCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
  },
  leftIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  optionMiddle: {
    flex: 1,
    marginRight: 10,
  },
  optionPrimaryTitle: {
    fontSize: 15,
    color: '#111827',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  optionSubText: {
    fontSize: 12.5,
    color: '#6B7280',
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  changeLinkText: {
    fontSize: 13.5,
    color: '#374151',
    ...makeFontStyle('700'),
  },
  singleDeliveryBadge: {
    backgroundColor: '#FEF08A',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  singleDeliveryBadgeText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  sectionDivider: {
    height: 1,
    backgroundColor: '#ECEAE3',
    marginVertical: 18,
  },
  paymentInlineRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 4,
  },
  paymentInlineCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  paymentInlineCardActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEFCE8',
  },
  paymentInlineTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  paymentInlineSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
    ...makeFontStyle('600'),
  },
  paymentInlineCheck: {
    fontSize: 14,
    color: '#B45309',
    ...makeFontStyle('900'),
  },
  addPaymentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    paddingVertical: 6,
  },
  addPaymentIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    marginLeft: 8,
  },
  addPaymentLabel: {
    fontSize: 13.5,
    color: '#374151',
    ...makeFontStyle('600'),
  },
  noteInputWrap: {
    marginTop: 14,
  },
  noteInput: {
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#111827',
  },
  summaryBlock: {
    gap: 10,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 14.5,
    color: '#4B5563',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('500'),
  },
  summaryVal: {
    fontSize: 15,
    color: '#111827',
    flexShrink: 0,
    ...makeFontStyle('700'),
  },
  totalLabel: {
    fontSize: 16,
    color: '#111827',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('800'),
  },
  totalVal: {
    fontSize: 22,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  placeOrderBtn: {
    backgroundColor: '#F5B800',
    borderRadius: 28,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#D99B00',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 10,
    elevation: 4,
  },
  placeOrderBtnText: {
    fontSize: 16.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    color: '#111827',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('800'),
  },
  modalCloseText: {
    fontSize: 18,
    color: '#6B7280',
    padding: 4,
  },
  modalOptionCard: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 10,
  },
  modalOptionCardActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  modalOptionTitle: {
    fontSize: 15,
    color: '#111827',
    marginBottom: 3,
    ...makeFontStyle('800'),
  },
  modalOptionSub: {
    fontSize: 12.5,
    color: '#4B5563',
    ...makeFontStyle('500'),
  },
  subSectionLabel: {
    fontSize: 13.5,
    color: '#6B7280',
    marginTop: 12,
    marginBottom: 8,
    ...makeFontStyle('700'),
  },
  presetRow: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    marginBottom: 6,
  },
  presetRowText: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('600'),
  },
  modalInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
    marginBottom: 8,
  },
  modalSaveYellowBtn: {
    backgroundColor: '#F5B800',
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 12,
  },
  modalSaveYellowText: {
    fontSize: 14.5,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  recommendedBadge: {
    backgroundColor: '#FFF8E1',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#F5B800',
  },
  recommendedBadgeText: {
    fontSize: 11,
    color: '#9A6B00',
    ...makeFontStyle('800'),
  },
  deliveryModeToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderRadius: 24,
    padding: 4,
    marginBottom: 16,
  },
  deliveryModeBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  deliveryModeBtnActive: {
    backgroundColor: '#F5B800',
    shadowColor: '#0A0A0A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  deliveryModeBtnText: {
    fontSize: 13.5,
    color: '#52524C',
    ...makeFontStyle('700'),
  },
  deliveryModeBtnTextActive: {
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  pickupHighlightCard: {
    backgroundColor: '#FFF8E1',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#F5B800',
    padding: 14,
    marginBottom: 6,
  },
  pickupHighlightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  pickupHighlightIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  pickupHighlightTitle: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  pickupHighlightSub: {
    fontSize: 12,
    color: '#78350F',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  freeFeeBadge: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  freeFeeBadgeText: {
    fontSize: 11.5,
    color: '#15803D',
    ...makeFontStyle('800'),
  },
  pickupNoticeBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  pickupNoticeTitle: {
    fontSize: 12.5,
    color: '#92400E',
    marginBottom: 4,
    ...makeFontStyle('800'),
  },
  pickupNoticeItem: {
    fontSize: 12,
    color: '#4B5563',
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  dropoffModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  dropoffModePill: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropoffModePillActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  dropoffModeText: {
    fontSize: 12,
    color: '#475569',
    textAlign: 'center',
    ...makeFontStyle('700'),
  },
  dropoffModeTextActive: {
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  recipientCard: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  recipientCardTitle: {
    fontSize: 12,
    color: '#92400E',
    marginBottom: 8,
    ...makeFontStyle('800'),
  },
  recipientInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    color: '#0F172A',
    marginBottom: 8,
    ...makeFontStyle('500'),
  },
  scheduleCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 14,
    gap: 8,
  },
  scheduleCardTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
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
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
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
  scheduleBody: {
    gap: 8,
    paddingTop: 2,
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
  scheduleTimelineBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  scheduleTimelineLine: {
    fontSize: 12.5,
    color: '#1E3A8A',
    ...makeFontStyle('800'),
  },
  scheduleTimelineSub: {
    fontSize: 11.5,
    color: '#1E40AF',
    lineHeight: 16,
    ...makeFontStyle('500'),
  },
  handoverCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginTop: 10,
    marginBottom: 4,
    gap: 8,
  },
  handoverTitle: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  handoverBody: {
    gap: 8,
  },
  handoverHint: {
    fontSize: 11.5,
    color: '#64748B',
    lineHeight: 16,
    ...makeFontStyle('500'),
  },
  handoverChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  handoverChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  handoverChipActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  handoverChipText: {
    fontSize: 11.5,
    color: '#334155',
    ...makeFontStyle('600'),
  },
  handoverChipTextActive: {
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
});
