import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Linking,
  Platform,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../src/lib/supabase';
import { useAuth } from '../src/context/AuthContext';
import { useLanguage } from '../src/context/LanguageContext';
import { useUserLocation } from '../src/utils/userLocation';
import { calculateDistanceKm, LAUNCH_HUB_COORDINATES } from '../src/utils/pricing';
import { calculateRideFare, getRideVehicleOptions } from '../src/utils/ridePricing';
import { PlatformSettingsService } from '../src/services/platformSettingsService';
import { uploadPaymentSlip } from '../src/services/orderService';
import { SlipAutoVerifyService } from '../src/services/slipAutoVerifyService';
import { PlatformSecurityGuard } from '../src/services/platformSecurityGuard';
import { CleanLineIcon, ServiceTileSvgIcon } from '../src/components/CustomerGrabIcons';
import { CompactSelectDropdown, type SelectOption } from '../src/components/CompactSelectDropdown';
import { CustomerGoogleMapPinPicker } from '../src/components/CustomerGoogleMapPinPicker';
import { PromptPayQRCodeCard } from '../src/components/PromptPayQRCodeCard';
import { BankLogo } from '../src/components/BankLogo';
import { PromptPaySlipUploader, SlipStatusBanner } from '../src/components/PromptPaySlipUploader';
import { pickSlipImageAsset, prepareSlipPayload } from '../src/utils/slipImageHelper';
import {
  buildTypedShopMarket,
  parseMartPickupLabel,
  type MartOrderedPlace,
} from '../src/utils/martPlacesHelper';
import { searchNearbyPlaces } from '../src/services/nearbyPlaceSearchService';
import {
  formatPlaceDistance,
  resolveMartSearchAnchor,
  type RankedPlaceResult,
} from '../src/utils/nearbyPlaceSearch';
import {
  searchMartItemSuggestions,
  type MartItemSuggestion,
  type MartRecentItem,
} from '../src/utils/martItemSearch';
import { makeFontStyle } from '../src/theme/typography';
import { showAlert } from '../src/utils/alert';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';

interface MarketOption {
  id: string;
  name: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
}

const MART_SAVED_DELIVERY_PIN_KEY = 'dumri_mart_saved_delivery_pin_v1';
const MART_RECENT_ITEMS_KEY = 'dumri_mart_recent_items_v1';

const LANDMARK_QUICK_TAGS = [
  { th: 'แผงผักสดในตลาด', en: 'Fresh veggie stall in market' },
  { th: 'แผงเนื้อหมู/ไก่', en: 'Pork / chicken stall' },
  { th: 'โซนของสดท้ายตลาด', en: 'Fresh produce zone (back)' },
  { th: 'หน้าทางเข้าตลาด', en: 'Market front entrance' },
  { th: 'ตรงข้ามที่จอดรถ', en: 'Opposite parking lot' },
];

const WEIGHT_PRESETS = [5, 10, 15, 20, 25, 30];
/** v7.41: Must match server cap in fn_place_service_order (max 200 kg). */
const MAX_PARCEL_WEIGHT_KG = 200;

export default function CustomerMartScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { language, tr } = useLanguage();
  const { coords: userCoords, locationName: userLocName } = useUserLocation();
  const { enabled: martEnabled, loading: martFlagLoading } = useFeatureFlag('MART_SERVICE_ENABLED', {
    addressText: userLocName,
    lat: userCoords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: userCoords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng,
  });
  const sheetBottomPad = useSafeSheetPadding(16);

  const [selectedMarket, setSelectedMarket] = useState<MarketOption | null>(null);
  const [orderedMarkets, setOrderedMarkets] = useState<MartOrderedPlace[]>([]);
  const [customMarketName, setCustomMarketName] = useState('');
  const [storeLandmark, setStoreLandmark] = useState('');
  const [activePinTarget, setActivePinTarget] = useState<'shop' | 'customer'>('shop');
  const [searchShopQuery, setSearchShopQuery] = useState('');
  const [shopSearchResults, setShopSearchResults] = useState<RankedPlaceResult[]>([]);
  const [searchEngineUsed, setSearchEngineUsed] = useState<'google_maps' | 'pin_bounded_map'>('pin_bounded_map');
  const [isSearchingShop, setIsSearchingShop] = useState(false);
  const [showShopSearchDropdown, setShowShopSearchDropdown] = useState(false);

  const [shoppingItems, setShoppingItems] = useState<Array<{ id: number; name: string; quantity: string }>>([]);
  const [newItemName, setNewItemName] = useState('');
  const [newItemQty, setNewItemQty] = useState(tr('1 กิโล', '1 kg'));
  const [recentMartItems, setRecentMartItems] = useState<MartRecentItem[]>([]);
  const [showItemSuggestions, setShowItemSuggestions] = useState(false);
  const [isQtyCustomEdited, setIsQtyCustomEdited] = useState(false);
  const [orderNote, setOrderNote] = useState('');
  const [parcelWeightKg, setParcelWeightKg] = useState<number>(5);
  const [customWeightInput, setCustomWeightInput] = useState<string>('5');
  const [selectedVehicle, setSelectedVehicle] = useState<'bike' | 'car'>('bike');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'promptpay'>('promptpay');
  const [isCashRestricted, setIsCashRestricted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingMartOrder, setPendingMartOrder] = useState<{
    orderId: number;
    orderNo: string;
    totalAmount: number;
    placedAt: string;
  } | null>(null);
  const [showMartPromptPayModal, setShowMartPromptPayModal] = useState(false);
  const [martSlipUri, setMartSlipUri] = useState<string | null>(null);
  const [martSlipBase64, setMartSlipBase64] = useState<string | null>(null);
  const [martSlipExt, setMartSlipExt] = useState<'png' | 'jpg' | 'webp'>('jpg');
  const [verifyingMartSlip, setVerifyingMartSlip] = useState(false);
  const [martSlipStatus, setMartSlipStatus] = useState<SlipStatusBanner | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const isSubmittingRef = useRef(false);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchReqIdRef = useRef(0);

  useEffect(() => {
    const unsub = PlatformSettingsService.subscribe(() => setSettingsVersion((v) => v + 1));
    return () => {
      unsub();
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  useEffect(() => {
    setNewItemQty((prev) => {
      if (language === 'en' && prev === '1 กิโล') return '1 kg';
      if (language === 'th' && prev === '1 kg') return '1 กิโล';
      return prev;
    });
  }, [language]);

  useEffect(() => {
    if (profile?.phone) {
      PlatformSecurityGuard.isPhoneCashRestricted(profile.phone)
        .then((restricted) => setIsCashRestricted(Boolean(restricted)))
        .catch(() => {});
    }
  }, [profile?.phone]);

  const vehicleOptions = useMemo(() => getRideVehicleOptions(), [settingsVersion]);
  const bikeRateOpt = vehicleOptions.find((v) => v.id === 'bike') || vehicleOptions[0];
  const carRateOpt = vehicleOptions.find((v) => v.id === 'car') || vehicleOptions[1];

  // Customer delivery destination pin & address
  const [deliveryPin, setDeliveryPin] = useState<{
    lat: number;
    lng: number;
    addressText: string;
  } | null>(null);
  const [isShopPinned, setIsShopPinned] = useState<boolean>(false);
  const [roadDistanceKm, setRoadDistanceKm] = useState<number | null>(null);
  const [showMap, setShowMap] = useState<boolean>(true);

  // Restore remembered Home Delivery Pin & load organic ordered Mart places from Supabase
  const loadOrderedMarkets = async () => {
    try {
      const { data, error } = await supabase.rpc('fn_get_popular_mart_places', {
        p_limit: 12,
      });
      if (!error && Array.isArray(data)) {
        const mapped: MartOrderedPlace[] = data
          .filter((row: any) => row?.name && Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lng)))
          .map((row: any, idx: number) => {
            const parsed = parseMartPickupLabel(String(row.name || ''));
            return {
              id: String(row.place_key || `ordered-${idx}`),
              name: parsed.name || String(row.name).trim(),
              address: String(row.address || parsed.address || tr('พื้นที่ให้บริการ DUMRI', 'DUMRI service area')).trim(),
              lat: Number(row.lat),
              lng: Number(row.lng),
              orderCount: Math.max(1, Number(row.order_count || 1)),
            };
          });
        setOrderedMarkets(mapped);
        return;
      }
      setOrderedMarkets([]);
    } catch {
      setOrderedMarkets([]);
    }
  };

  useEffect(() => {
    let active = true;
    loadOrderedMarkets();
    (async () => {
      try {
        const [savedDeliveryRaw, savedRecentRaw] = await Promise.all([
          AsyncStorage.getItem(MART_SAVED_DELIVERY_PIN_KEY),
          AsyncStorage.getItem(MART_RECENT_ITEMS_KEY),
        ]);
        if (!active) return;
        if (savedDeliveryRaw) {
          const parsedDel = JSON.parse(savedDeliveryRaw);
          if (parsedDel && typeof parsedDel.lat === 'number' && typeof parsedDel.lng === 'number') {
            setDeliveryPin({
              lat: parsedDel.lat,
              lng: parsedDel.lng,
              addressText: parsedDel.addressText || `${parsedDel.lat.toFixed(5)}, ${parsedDel.lng.toFixed(5)}`,
            });
          }
        }
        if (savedRecentRaw) {
          const parsedRecent = JSON.parse(savedRecentRaw);
          if (Array.isArray(parsedRecent)) {
            setRecentMartItems(
              parsedRecent.filter((it) => it && typeof it.name === 'string' && it.name.trim().length > 0)
            );
          }
        }
      } catch {}
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistShopPin = (_market: MarketOption, _customName: string) => {
    setIsShopPinned(true);
  };

  const persistDeliveryPin = (pin: { lat: number; lng: number; addressText: string }) => {
    AsyncStorage.setItem(MART_SAVED_DELIVERY_PIN_KEY, JSON.stringify(pin)).catch(() => {});
  };

  const rememberRecentMartItem = (name: string, quantity: string) => {
    const cleanName = name.trim();
    if (!cleanName) return;
    setRecentMartItems((prev) => {
      const next: MartRecentItem[] = [
        { name: cleanName, quantity: quantity.trim() || tr('1 หน่วย', '1 unit'), usedAt: Date.now() },
        ...prev.filter((it) => it.name.trim().toLowerCase() !== cleanName.toLowerCase()),
      ].slice(0, 25);
      AsyncStorage.setItem(MART_RECENT_ITEMS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  // Default district coordinates (Launch hub: Si That, Udon Thani)
  const defaultDistrictCoords = useMemo(
    () => ({
      lat: LAUNCH_HUB_COORDINATES.siThat.lat,
      lng: LAUNCH_HUB_COORDINATES.siThat.lng,
      addressText: tr('อ.ศรีธาตุ จ.อุดรธานี', 'Si That, Udon Thani'),
    }),
    [tr]
  );

  const refOriginForCustomer = selectedMarket ?? defaultDistrictCoords;
  const customerLat = deliveryPin?.lat ?? (
    userCoords && calculateDistanceKm(refOriginForCustomer.lat, refOriginForCustomer.lng, userCoords.lat, userCoords.lng) <= 45
      ? userCoords.lat
      : defaultDistrictCoords.lat
  );

  const customerLng = deliveryPin?.lng ?? (
    userCoords && calculateDistanceKm(refOriginForCustomer.lat, refOriginForCustomer.lng, userCoords.lat, userCoords.lng) <= 45
      ? userCoords.lng
      : defaultDistrictCoords.lng
  );

  const customerAddress = deliveryPin?.addressText ?? (
    userCoords && calculateDistanceKm(refOriginForCustomer.lat, refOriginForCustomer.lng, userCoords.lat, userCoords.lng) <= 45
      ? (userLocName || tr('บ้านของคุณ (พิกัด GPS)', 'Your home (GPS pin)'))
      : defaultDistrictCoords.addressText
  );

  // Proactive real road route calculation between Selected Market and Customer Home (only after shop selected)
  useEffect(() => {
    if (!selectedMarket) {
      setRoadDistanceKm(null);
      return;
    }
    let isCancelled = false;
    const fetchRealRoadRoute = async () => {
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${selectedMarket.lng},${selectedMarket.lat};${customerLng},${customerLat}?overview=false&alternatives=true`;
        const res = await fetch(url);
        const data = await res.json();
        if (!isCancelled && data?.routes && data.routes.length > 0) {
          let shortest = data.routes[0];
          for (let i = 1; i < data.routes.length; i++) {
            if (data.routes[i].distance < shortest.distance) {
              shortest = data.routes[i];
            }
          }
          const dMeters = shortest.distance;
          const dKm = Number((dMeters / 1000).toFixed(1));
          setRoadDistanceKm(Math.max(0.5, dKm));
        } else {
          const straight = calculateDistanceKm(selectedMarket.lat, selectedMarket.lng, customerLat, customerLng);
          setRoadDistanceKm(Number((straight * 1.25).toFixed(1)));
        }
      } catch {
        const straight = calculateDistanceKm(selectedMarket.lat, selectedMarket.lng, customerLat, customerLng);
        setRoadDistanceKm(Number((straight * 1.25).toFixed(1)));
      }
    };
    fetchRealRoadRoute();
    return () => {
      isCancelled = true;
    };
  }, [selectedMarket?.lat, selectedMarket?.lng, customerLat, customerLng]);

  // Actual Distance (km) — null until customer chooses/pins a store
  const distanceKm = useMemo(() => {
    if (!selectedMarket) return null;
    if (typeof roadDistanceKm === 'number' && roadDistanceKm > 0) {
      return roadDistanceKm;
    }
    const straight = calculateDistanceKm(selectedMarket.lat, selectedMarket.lng, customerLat, customerLng);
    return Number((straight * 1.25).toFixed(1));
  }, [roadDistanceKm, selectedMarket, customerLat, customerLng]);

  // Delivery fee strictly follows unified ride model including parcel/groceries weight
  const deliveryFare = useMemo(() => {
    if (distanceKm === null) return null;
    return calculateRideFare(distanceKm, selectedVehicle, parcelWeightKg);
  }, [distanceKm, selectedVehicle, parcelWeightKg]);

  const isOverCashLimit = Boolean(deliveryFare && deliveryFare.totalAmountToPay > 500);
  const isCashDisabled = isOverCashLimit || isCashRestricted;
  const effectivePaymentMethod: 'cash' | 'promptpay' = isCashDisabled ? 'promptpay' : paymentMethod;

  const searchAnchor = useMemo(
    () =>
      resolveMartSearchAnchor({
        selectedMarket,
        deliveryPin,
        userCoords,
        defaultCoords: defaultDistrictCoords,
      }),
    [selectedMarket, deliveryPin, userCoords, defaultDistrictCoords]
  );

  const landmarkDropdownOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: '', label: tr('เลือกจุดสังเกตด่วน (ไม่บังคับ)...', 'Quick landmark tag (optional)...'), icon: '🏷️' },
      ...LANDMARK_QUICK_TAGS.map((tag) => ({
        value: tr(tag.th, tag.en),
        label: tr(tag.th, tag.en),
        icon: '📌',
      })),
    ],
    [tr]
  );

  const itemSuggestions = useMemo<MartItemSuggestion[]>(
    () =>
      searchMartItemSuggestions(newItemName, {
        language,
        recentItems: recentMartItems,
        excludeNames: shoppingItems.map((it) => it.name),
        limit: 8,
      }),
    [newItemName, language, recentMartItems, shoppingItems]
  );

  const weightDropdownOptions = useMemo<SelectOption<number>[]>(() => {
    const kgUnit = tr('กก.', 'kg');
    const base = WEIGHT_PRESETS.map((w) => ({
      value: w,
      label: w > 20 ? `${w} ${kgUnit} (+${Math.ceil(w - 20) * 5}฿)` : `${w} ${kgUnit}`,
      sublabel: w > 20
        ? tr('น้ำหนักเกิน 20 กก. (แนะนำรถยนต์)', 'Over 20 kg (Car recommended)')
        : tr('ฟรีค่าน้ำหนัก', 'Free weight allowance'),
      icon: w > 20 ? '🚗' : '📦',
    }));
    if (parcelWeightKg >= 0 && !WEIGHT_PRESETS.includes(parcelWeightKg)) {
      return [
        {
          value: parcelWeightKg,
          label:
            parcelWeightKg > 20
              ? `${parcelWeightKg} ${kgUnit} (+${Math.ceil(parcelWeightKg - 20) * 5}฿)`
              : `${parcelWeightKg} ${kgUnit} (${tr('กำหนดเอง', 'custom')})`,
          icon: '⚖️',
        },
        ...base,
      ];
    }
    return base;
  }, [parcelWeightKg, tr]);

  const handleSearchShopPlace = (queryText: string) => {
    setSearchShopQuery(queryText);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    const trimmed = queryText.trim();
    if (!trimmed || trimmed.length < 2) {
      searchReqIdRef.current++;
      setShopSearchResults([]);
      setShowShopSearchDropdown(false);
      setIsSearchingShop(false);
      return;
    }

    // Direct coordinate entry (e.g. "16.9688, 103.2185")
    const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]+\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const pLat = parseFloat(coordMatch[1]);
      const pLng = parseFloat(coordMatch[2]);
      if (Number.isFinite(pLat) && Number.isFinite(pLng) && Math.abs(pLat) <= 90 && Math.abs(pLng) <= 180) {
        searchReqIdRef.current++;
        setShopSearchResults([
          {
            name: `${pLat.toFixed(5)}, ${pLng.toFixed(5)}`,
            address: tr('พิกัดที่พิมพ์ตรง (แตะเพื่อปักหมุดร้านที่จุดนี้)', 'Direct coordinates (tap to pin store here)'),
            lat: pLat,
            lng: pLng,
            source: 'ordered',
            distanceKm: Number(calculateDistanceKm(searchAnchor.lat, searchAnchor.lng, pLat, pLng).toFixed(2)),
            similarityScore: 1,
            matchKind: 'exact',
          },
        ]);
        setShowShopSearchDropdown(true);
        setIsSearchingShop(false);
        return;
      }
    }

    setIsSearchingShop(true);
    setShowShopSearchDropdown(true);
    const reqId = ++searchReqIdRef.current;

    searchDebounceRef.current = setTimeout(async () => {
      try {
        const res = await searchNearbyPlaces({
          query: trimmed,
          refLat: searchAnchor.lat,
          refLng: searchAnchor.lng,
          orderedPlaces: orderedMarkets,
          maxRadiusKm: 35,
          limit: 10,
        });

        if (reqId !== searchReqIdRef.current) return;
        setSearchEngineUsed(res.engineUsed);
        setShopSearchResults(res.results);
      } catch {
        if (reqId === searchReqIdRef.current) {
          setShopSearchResults([]);
        }
      } finally {
        if (reqId === searchReqIdRef.current) {
          setIsSearchingShop(false);
        }
      }
    }, 260);
  };

  const handleSelectSearchedShop = (place: { name: string; address: string; lat: number; lng: number }) => {
    const nextMarket: MarketOption = {
      id: `place-${Date.now()}`,
      name: place.name,
      category: tr('ร้านค้าจากการค้นหาแผนที่', 'Map search store'),
      address: place.address,
      lat: place.lat,
      lng: place.lng,
    };
    setSelectedMarket(nextMarket);
    setCustomMarketName(place.name);
    persistShopPin(nextMarket, place.name);
    setShowShopSearchDropdown(false);
  };

  const handleUseTypedShopName = () => {
    const typed = searchShopQuery.trim();
    if (!typed) return;
    const targetCoords = selectedMarket
      ? { lat: selectedMarket.lat, lng: selectedMarket.lng }
      : { lat: searchAnchor.lat, lng: searchAnchor.lng };
    const built = buildTypedShopMarket(
      typed,
      targetCoords,
      selectedMarket?.address
    );
    setSelectedMarket(built);
    setCustomMarketName(built.name);
    setIsShopPinned(true);
    setActivePinTarget('shop');
    setShowShopSearchDropdown(false);
  };

  const handleAddItem = () => {
    const trimmedName = newItemName.trim();
    if (!trimmedName) {
      showAlert(
        tr('กรุณาระบุชื่อสินค้า', 'Enter item name'),
        tr('พิมพ์ชื่อสินค้าที่ต้องการให้ไรเดอร์ซื้อ', 'Please enter the item you want the rider to buy')
      );
      return;
    }
    const qtyText = newItemQty.trim() || tr('1 หน่วย', '1 unit');
    const newId = Date.now() + Math.random();
    setShoppingItems((prev) => [
      ...prev,
      { id: newId, name: trimmedName, quantity: qtyText },
    ]);
    rememberRecentMartItem(trimmedName, qtyText);
    setNewItemName('');
    setNewItemQty(tr('1 กิโล', '1 kg'));
    setIsQtyCustomEdited(false);
    setShowItemSuggestions(false);
  };

  const handleSelectItemSuggestion = (sug: MartItemSuggestion) => {
    const displayName = language === 'en' ? sug.nameEn : sug.name;
    const defaultQty = language === 'en' ? sug.quantityEn : sug.quantity;
    const finalQty = isQtyCustomEdited && newItemQty.trim() ? newItemQty.trim() : defaultQty;
    const exists = shoppingItems.some(
      (it) =>
        it.name.trim().toLowerCase() === displayName.trim().toLowerCase() ||
        it.name.trim().toLowerCase() === sug.name.trim().toLowerCase()
    );
    if (exists) {
      showAlert(
        tr('มีรายการนี้แล้ว', 'Already added'),
        tr(`"${displayName}" อยู่ในรายการซื้อแล้ว`, `"${displayName}" is already in your shopping list`)
      );
      return;
    }
    setShoppingItems((prev) => [
      ...prev,
      { id: Date.now() + Math.random(), name: displayName, quantity: finalQty },
    ]);
    rememberRecentMartItem(displayName, finalQty);
    setNewItemName('');
    setNewItemQty(tr('1 กิโล', '1 kg'));
    setIsQtyCustomEdited(false);
    setShowItemSuggestions(false);
  };

  const handleRemoveItem = (id: number) => {
    setShoppingItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handlePickMartSlip = async () => {
    const picked = await pickSlipImageAsset();
    if (!picked) return;
    setMartSlipUri(picked.uri);
    setMartSlipBase64(picked.base64);
    setMartSlipExt(picked.ext);
    setMartSlipStatus(null);
  };

  const handleVerifyMartSlip = async () => {
    if (!pendingMartOrder || verifyingMartSlip) return;
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Please sign in'),
        tr('กรุณาเข้าสู่ระบบก่อนตรวจสอบสลิปการโอนเงิน', 'Please sign in before verifying your transfer slip')
      );
      return;
    }
    if (!martSlipUri) {
      showAlert(
        tr('กรุณาแนบสลิปโอนเงิน', 'Please attach slip'),
        tr('กรุณาแนบภาพสลิปโอนเงินจริงก่อนกดยืนยัน', 'Please attach a valid transfer slip image before confirming')
      );
      return;
    }

    try {
      setVerifyingMartSlip(true);
      setMartSlipStatus(null);
      const prepared = await prepareSlipPayload(martSlipUri, martSlipBase64);
      const ext = martSlipExt === 'png' || prepared.ext === 'png' ? 'png' : 'jpg';
      const uploadedSlipPath = await uploadPaymentSlip(
        profile.id,
        pendingMartOrder.orderId,
        martSlipUri,
        ext
      );

      // Server Edge Function `auto-verify-slip` verifies & marks orders.payment_status='paid' atomically!
      const verifyResult = await SlipAutoVerifyService.verifyAndSubmitSlip({
        orderId: pendingMartOrder.orderId,
        paymentMethod: 'promptpay',
        uploadedSlipPath,
        slipContentHash: prepared.slipContentHash,
        slipBase64: prepared.base64,
        expectedAmount: pendingMartOrder.totalAmount,
        placedAt: pendingMartOrder.placedAt,
      });

      const isAutoApproved = verifyResult.mode === 'auto_approved';
      setMartSlipStatus({
        tone: isAutoApproved ? 'success' : 'warning',
        title: isAutoApproved
          ? tr('✅ ยืนยันสลิปอัตโนมัติสำเร็จ!', '✅ Slip auto-verified!')
          : tr('⏳ ส่งสลิปเรียบร้อยแล้ว (รอแอดมินตรวจสอบ)', '⏳ Slip submitted (awaiting admin review)'),
        detail: verifyResult.message,
      });

      const targetOrderId = pendingMartOrder.orderId;
      setShowMartPromptPayModal(false);
      setPendingMartOrder(null);
      setMartSlipUri(null);
      setMartSlipBase64(null);

      showAlert(
        isAutoApproved
          ? tr('✅ ยืนยันสลิปอัตโนมัติสำเร็จ!', '✅ Slip auto-verified!')
          : tr('⏳ ส่งสลิปเรียบร้อยแล้ว', '⏳ Slip submitted'),
        verifyResult.message
      );
      router.replace(`/order?id=${targetOrderId}`);
    } catch (err: any) {
      const errMsg = err?.message || tr('สลิปไม่ผ่านการตรวจสอบ กรุณาแนบสลิปฉบับจริง', 'Slip verification failed. Please attach a genuine transfer slip');
      setMartSlipStatus({
        tone: 'error',
        title: tr('❌ สลิปไม่ผ่านการตรวจสอบ', '❌ Slip verification failed'),
        detail: errMsg,
      });
      showAlert(tr('ไม่สามารถยืนยันสลิปได้', 'Unable to verify slip'), errMsg);
    } finally {
      setVerifyingMartSlip(false);
    }
  };

  const handleConfirmMartOrder = async () => {
    if (isSubmittingRef.current) return;
    if (!martEnabled) {
      showAlert(
        tr('ปิดให้บริการชั่วคราว', 'Temporarily Unavailable'),
        tr(
          'บริการฝากซื้อของ (Mart) ปิดให้บริการชั่วคราว คุณสามารถสั่งอาหาร ส่งพัสดุ หรือซัก-อบผ้าได้ตามปกติ',
          'Fresh Mart service is temporarily paused. You can still use Food Delivery, Express Parcel, and Laundry.'
        )
      );
      return;
    }
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Please sign in'),
        tr('กรุณาเข้าสู่ระบบก่อนใช้บริการฝากซื้อของ', 'Please sign in before placing a Mart order')
      );
      return;
    }
    if (!selectedMarket || !deliveryFare || distanceKm === null) {
      showAlert(
        tr('กรุณาเลือกร้านค้าหรือตลาด', 'Select a store or market'),
        tr(
          'พิมพ์ค้นหาชื่อร้าน พิมพ์ชื่อร้านเอง หรือแตะปักหมุดตำแหน่งร้านบนแผนที่ก่อนสั่งซื้อ',
          'Search for a store, enter a custom store name, or pin the store on the map before ordering'
        )
      );
      return;
    }
    if (shoppingItems.length === 0) {
      showAlert(
        tr('ไม่มีรายการสินค้า', 'Shopping list is empty'),
        tr('กรุณาระบุสินค้าที่ต้องการให้ไรเดอร์ไปซื้ออย่างน้อย 1 รายการ', 'Please add at least 1 item for the rider to purchase')
      );
      return;
    }

    try {
      // Security Check #1 (Anti-Ghost-Ban): Permanently block banned no-show phones (Rule #26)
      if (profile.phone) {
        await PlatformSecurityGuard.assertCustomerNotBanned(profile.phone);
      }

      isSubmittingRef.current = true;
      setIsSubmitting(true);
      const activeShopName = customMarketName.trim()
        ? `บริการฝากซื้อของ (${customMarketName.trim()})`
        : `บริการฝากซื้อของ (${selectedMarket.name})`;

      const finalShopAddress = storeLandmark.trim()
        ? `${selectedMarket.address} (จุดสังเกต/แผง: ${storeLandmark.trim()})`
        : selectedMarket.address;

      const resolvedDropAddress =
        customerAddress || userLocName || tr('พิกัด GPS ปัจจุบัน', 'Current GPS location');

      // Always create service order FIRST via server-authoritative RPC `fn_place_service_order`
      // (For PromptPay, order starts in `pending_payment` / unpaid; server Edge Function `auto-verify-slip` marks paid atomically)
      const { data: rpcData, error: rpcError } = await supabase.rpc('fn_place_service_order', {
        p_service_type: 'mart',
        p_vehicle_type: selectedVehicle === 'car' ? 'car' : 'motorcycle',
        p_pickup_lat: selectedMarket.lat,
        p_pickup_lng: selectedMarket.lng,
        p_pickup_address: `${activeShopName} — ${finalShopAddress}`,
        p_drop_lat: customerLat,
        p_drop_lng: customerLng,
        p_drop_address: resolvedDropAddress,
        p_drop_detail: storeLandmark.trim() || null,
        p_contact_phone: profile.phone || null,
        p_payment_method: effectivePaymentMethod,
        p_distance_km: distanceKm,
        p_parcel_weight_kg: parcelWeightKg,
        p_shopping_items: shoppingItems.map((item) => ({
          name: item.name,
          quantity: item.quantity,
        })),
        p_note: orderNote.trim() || null,
      });

      if (rpcError) {
        throw new Error(rpcError.message || tr('ไม่สามารถสร้างรายการฝากซื้อของบนฐานข้อมูลกลางได้', 'Unable to create mart order on server'));
      }

      const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      const serverOrderId = Number(row?.order_id || 0);
      if (!Number.isFinite(serverOrderId) || serverOrderId <= 0) {
        throw new Error(tr('ระบบไม่ได้ส่งคืนหมายเลขคำสั่งซื้อจากฐานข้อมูลกลาง', 'Order ID was not returned by server'));
      }
      const serverOrderNo = String(row?.order_no || `DMR-${serverOrderId}`);
      const serverTotalAmount = Number(row?.total_amount ?? deliveryFare.totalAmountToPay);

      void loadOrderedMarkets();

      if (effectivePaymentMethod === 'promptpay') {
        setPendingMartOrder({
          orderId: serverOrderId,
          orderNo: serverOrderNo,
          totalAmount: serverTotalAmount,
          placedAt: new Date().toISOString(),
        });
        setMartSlipUri(null);
        setMartSlipBase64(null);
        setMartSlipStatus(null);
        setShowMartPromptPayModal(true);
        return;
      }

      // Cash order is placed cleanly on server (rider_id starts null until a real rider accepts)
      router.replace(`/order?id=${serverOrderId}`);
    } catch (err: any) {
      showAlert(
        tr('เกิดข้อผิดพลาด', 'Error'),
        err.message || tr('ไม่สามารถสร้างรายการฝากซื้อของได้', 'Unable to create mart order')
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (!martEnabled) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.martGateSafe}>
        <View style={styles.martGateCard}>
          <View style={styles.martGateBadgeBox}>
            <Text style={styles.martGateBadge}>{tr('ปิดให้บริการชั่วคราว', 'Temporarily Unavailable')}</Text>
          </View>
          <Text style={styles.martGateTitle}>
            {tr('บริการฝากซื้อของ (Mart) ปิดให้บริการชั่วคราว', 'Fresh Mart Service Temporarily Paused')}
          </Text>
          <Text style={styles.martGateBody}>
            {martFlagLoading
              ? tr('กำลังตรวจสอบสถานะการเปิดให้บริการในพื้นที่ของคุณ...', 'Checking service availability in your area...')
              : tr(
                  'ดำริขอปิดบริการฝากซื้อของชั่วคราวเพื่อพัฒนาประสบการณ์การใช้งานให้ดียิ่งขึ้น คุณยังสามารถสั่งอาหาร ส่งพัสดุ (Express) และซัก-อบผ้าได้ครบตามปกติครับ',
                  'Dumri Fresh Mart is temporarily paused while we improve the experience. You can still use Food Delivery, Express Parcel, and Laundry as usual.'
                )}
          </Text>
          <TouchableOpacity
            style={styles.martGatePrimaryBtn}
            onPress={() => router.replace('/(customer)')}
            activeOpacity={0.85}
          >
            <Text style={styles.martGatePrimaryBtnText}>{tr('สั่งอาหารเลย', 'Order Food Now')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.martGateSecondaryBtn}
            onPress={() => router.replace('/(customer)')}
            activeOpacity={0.8}
          >
            <Text style={styles.martGateSecondaryBtnText}>{tr('กลับหน้าหลัก', 'Back to Home')}</Text>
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
          style={styles.headerBackBtn}
          activeOpacity={0.8}
        >
          <CleanLineIcon name="arrow-left" size={20} color="#111827" />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>{tr('ฝากซื้อของสด (มาร์ท)', 'Fresh Market & Errands (Mart)')}</Text>
          <Text style={styles.headerSubtitle}>{tr('ฝากซื้อ • จ่ายตามจริง', 'Personal Shopper • Pay Actual Cost')}</Text>
        </View>
        <View style={styles.headerBackBtn} />
      </View>

      <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {/* Compact Rule #29 Notice Strip */}
        <View style={styles.infoBannerCard}>
          <Text style={styles.infoBannerCompactText}>
            {tr(
              '📹 วิดีโอคอลเช็คของจริง • โอนค่าของตรงร้าน • จ่ายค่าส่งไรเดอร์',
              '📹 Video call item check • Pay store directly • Pay rider delivery fee'
            )}
          </Text>
        </View>

        {/* 1. Step 1: Select Market / Store */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeading}>{tr('1. ร้านค้า / ตลาด', '1. Store / Market')}</Text>
          <Text style={styles.anchorBadgeText}>📍 {tr('ใกล้', 'Near ')}{searchAnchor.anchorLabel}</Text>
        </View>

        {/* Pin-Scoped Google Maps & Nearby Place Search Bar */}
        <View style={styles.shopSearchContainer}>
          <View style={styles.shopSearchInputWrapper}>
            <CleanLineIcon name="search" size={18} color="#D97706" />
            <TextInput
              style={styles.shopSearchInput}
              placeholder={tr('ค้นหาร้าน / ตลาดใกล้หมุด...', 'Search stores / markets near pin...')}
              placeholderTextColor="#9CA3AF"
              value={searchShopQuery}
              onChangeText={handleSearchShopPlace}
              onSubmitEditing={() => {
                if (shopSearchResults.length > 0) {
                  handleSelectSearchedShop(shopSearchResults[0]);
                } else {
                  handleUseTypedShopName();
                }
              }}
              onFocus={() => {
                if (searchShopQuery.trim().length > 0 || shopSearchResults.length > 0) {
                  setShowShopSearchDropdown(true);
                }
              }}
            />
            {isSearchingShop && (
              <Text style={{ fontSize: 12, color: '#D97706', marginRight: 4 }}>{tr('ค้นหา...', 'Searching...')}</Text>
            )}
            {searchShopQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  setSearchShopQuery('');
                  setShopSearchResults([]);
                  setShowShopSearchDropdown(false);
                }}
                style={styles.clearSearchBtn}
              >
                <Text style={{ color: '#6B7280', fontSize: 13, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Pin-Scoped Autocomplete Results + Similar Names + Free-Typed Shop */}
          {showShopSearchDropdown && (shopSearchResults.length > 0 || searchShopQuery.trim().length > 0) && (
            <View style={styles.shopSearchResultsDropdown}>
              <View style={styles.searchDropdownMetaRow}>
                <Text style={styles.searchDropdownMetaText}>
                  📍 {tr(`ใกล้${searchAnchor.anchorLabel} (35 กม.)`, `Near ${searchAnchor.anchorLabel} (35 km)`)}
                </Text>
                <View style={styles.searchEngineBadge}>
                  <Text style={styles.searchEngineBadgeText}>
                    {searchEngineUsed === 'google_maps' ? 'Google Maps' : tr('ชื่อใกล้เคียง', 'Similar names')}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                style={[styles.shopSearchResultItem, { backgroundColor: '#FEFCE8' }]}
                onPress={handleUseTypedShopName}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 16, marginRight: 8 }}>✏️</Text>
                <Text style={[styles.shopResultName, { color: '#854D0E', flex: 1, marginBottom: 0 }]} numberOfLines={1}>
                  {tr(`ใช้ชื่อที่พิมพ์เอง: "${searchShopQuery.trim()}"`, `Use typed name: "${searchShopQuery.trim()}"`)}
                </Text>
              </TouchableOpacity>

              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 215 }}>
              {shopSearchResults.map((place, pIdx) => (
                <TouchableOpacity
                  key={`${place.name}-${pIdx}`}
                  style={styles.shopSearchResultItem}
                  onPress={() => handleSelectSearchedShop(place)}
                  activeOpacity={0.8}
                >
                  <Text style={{ fontSize: 16, marginRight: 8 }}>{place.icon || '🏪'}</Text>
                  <View style={{ flex: 1 }}>
                    <View style={styles.shopResultTopRow}>
                      <Text style={styles.shopResultName} numberOfLines={1}>
                        {place.name}
                      </Text>
                      <View style={styles.shopResultRightTags}>
                        {place.matchKind === 'similar' && (
                          <View style={styles.similarTag}>
                            <Text style={styles.similarTagText}>{tr('ใกล้เคียง', 'Similar')}</Text>
                          </View>
                        )}
                        <View style={styles.distBadgePill}>
                          <Text style={styles.distBadgePillText}>
                            {formatPlaceDistance(place.distanceKm)}
                          </Text>
                        </View>
                      </View>
                    </View>
                    <Text style={styles.shopResultAddr} numberOfLines={1}>
                      {place.address}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
              </ScrollView>

              {!isSearchingShop && shopSearchResults.length === 0 && searchShopQuery.trim().length >= 2 && (
                <View style={styles.emptySearchFallbackBox}>
                  <Text style={styles.emptySearchFallbackText}>
                    {tr('ไม่พบใน 35 กม. — กดใช้ชื่อที่พิมพ์ หรือปักหมุดบนแผนที่', 'Not found within 35 km — use typed name or pin on the map')}
                  </Text>
                  <TouchableOpacity
                    style={styles.googleMapsFallbackBtn}
                    onPress={() => {
                      const q = encodeURIComponent(searchShopQuery.trim());
                      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${q}`).catch(() => {});
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.googleMapsFallbackBtnText}>{tr('เปิดค้นหาใน Google Maps ↗', 'Search on Google Maps ↗')}</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </View>

        {/* Active Selected Store Card (Shown cleanly only once a shop/pin is chosen) */}
        {selectedMarket && (
          <View style={styles.activeStoreInfoCard}>
            <View style={styles.activeStoreIconWrap}>
              <Text style={{ fontSize: 20 }}>🏪</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.activeStoreName} numberOfLines={1}>
                {customMarketName || selectedMarket.name}
              </Text>
              <Text style={styles.activeStoreAddress} numberOfLines={1}>
                📍 {selectedMarket.address}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                setSelectedMarket(null);
                setCustomMarketName('');
                setIsShopPinned(false);
                setRoadDistanceKm(null);
                setActivePinTarget('shop');
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: '#FEE2E2',
              }}
            >
              <Text style={{ fontSize: 11, color: '#B91C1C', ...makeFontStyle('800') }}>{tr('ล้าง', 'Clear')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Organic Ordered Mart Places Strip (Only visible once real orders exist in DB) */}
        {orderedMarkets.length > 0 && (
          <>
            <Text style={styles.subSectionTitle}>{tr('ร้านที่เคยสั่งในพื้นที่:', 'Previously ordered stores nearby:')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.marketScrollRow}>
              {orderedMarkets.map((market) => {
                const isSelected = selectedMarket?.id === market.id;
                return (
                  <TouchableOpacity
                    key={market.id}
                    style={[styles.marketCard, isSelected && styles.marketCardActive, { padding: 12 }]}
                    onPress={() => {
                      const nextOpt: MarketOption = {
                        id: market.id,
                        name: market.name,
                        category: tr('ร้านที่เคยมีคำสั่งซื้อจริงในพื้นที่', 'Verified local store'),
                        address: market.address,
                        lat: market.lat,
                        lng: market.lng,
                      };
                      setSelectedMarket(nextOpt);
                      setCustomMarketName(market.name);
                      persistShopPin(nextOpt, market.name);
                      setSearchShopQuery('');
                      setShowShopSearchDropdown(false);
                    }}
                    activeOpacity={0.85}
                  >
                    {isSelected && (
                      <View style={styles.marketCheckBadge}>
                        <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '900' }}>✓</Text>
                      </View>
                    )}
                    <Text style={{ fontSize: 20, marginBottom: 4 }}>🏪</Text>
                    <Text style={styles.marketCardTitle} numberOfLines={1}>
                      {market.name}
                    </Text>
                    <Text style={styles.marketCardSub} numberOfLines={1}>
                      📍 {market.address}
                    </Text>
                    <Text style={styles.marketCardDist}>{tr(`สั่งแล้ว ${market.orderCount} ครั้ง`, `Ordered ${market.orderCount}x`)}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </>
        )}

        {/* Compact Optional Landmark / Stall Input + Rule #53 Dropdown */}
        <View style={styles.storeLandmarkCard}>
          <Text style={styles.compactCardLabel}>{tr('จุดสังเกต / ชื่อแผง (ไม่บังคับ)', 'Landmark / Stall Name (optional)')}</Text>
          <TextInput
            style={styles.storeLandmarkInput}
            placeholder={tr('เช่น แผงผักป้าแดง ซอย 2', 'e.g. Stall #4 near entrance')}
            placeholderTextColor="#9CA3AF"
            value={storeLandmark}
            onChangeText={setStoreLandmark}
          />
          <View style={{ marginTop: 8 }}>
            <CompactSelectDropdown
              options={landmarkDropdownOptions}
              value=""
              title={tr('เลือกจุดสังเกตด่วน', 'Select quick landmark')}
              onSelect={(tag) => {
                if (tag) {
                  setStoreLandmark((prev) => (prev ? `${prev}, ${tag}` : tag));
                }
              }}
            />
          </View>
        </View>

        {/* 2. Step 2: Shopping List (Type-to-Search + Fuzzy Similar-Word Autocomplete) */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeading}>{tr(`2. รายการสินค้า (${shoppingItems.length})`, `2. Shopping List (${shoppingItems.length})`)}</Text>
        </View>

        {/* Shopping Items List & Inline Search/Add Row */}
        <View style={styles.itemsListCard}>
          {shoppingItems.map((item, index) => (
            <View key={item.id} style={styles.itemRow}>
              <View style={styles.itemIndexCircle}>
                <Text style={styles.itemIndexText}>{index + 1}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemTitleText}>{item.name}</Text>
                <Text style={styles.itemSubText}>{item.quantity}</Text>
              </View>
              <TouchableOpacity
                style={styles.itemDeleteBtn}
                onPress={() => handleRemoveItem(item.id)}
                activeOpacity={0.6}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                accessibilityLabel={tr(`ลบรายการ ${item.name}`, `Remove item ${item.name}`)}
              >
                <Text style={styles.itemDeleteText}>✕</Text>
              </TouchableOpacity>
            </View>
          ))}

          <View style={[styles.addItemInputRow, shoppingItems.length === 0 && { marginTop: 0 }]}>
            <View style={styles.addItemSearchBox}>
              <CleanLineIcon name="search" size={16} color="#D97706" />
              <TextInput
                style={styles.addItemNameInput}
                placeholder={tr('พิมพ์ค้นหาสินค้า เช่น มะนาว, หมู, ไข่...', 'Search or type item e.g. limes, pork, eggs...')}
                placeholderTextColor="#9CA3AF"
                value={newItemName}
                onChangeText={(txt) => {
                  setNewItemName(txt);
                  setShowItemSuggestions(txt.trim().length > 0);
                }}
                onFocus={() => {
                  if (newItemName.trim().length > 0) {
                    setShowItemSuggestions(true);
                  }
                }}
                onSubmitEditing={handleAddItem}
              />
              {newItemName.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setNewItemName('');
                    setShowItemSuggestions(false);
                  }}
                  style={styles.clearSearchBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={{ color: '#6B7280', fontSize: 12, fontWeight: '700' }}>✕</Text>
                </TouchableOpacity>
              )}
            </View>
            <TextInput
              style={styles.addItemQtyInput}
              placeholder={tr('1 กิโล', '1 kg')}
              placeholderTextColor="#9CA3AF"
              value={newItemQty}
              onChangeText={(txt) => {
                setNewItemQty(txt);
                setIsQtyCustomEdited(true);
              }}
            />
            <TouchableOpacity style={styles.addItemBtn} onPress={handleAddItem} activeOpacity={0.85}>
              <Text style={styles.addItemBtnText}>{tr('＋ เพิ่ม', '+ Add')}</Text>
            </TouchableOpacity>
          </View>

          {showItemSuggestions && newItemName.trim().length > 0 && (
            <View style={styles.addItemSuggestionsDropdown}>
              <TouchableOpacity
                style={[styles.shopSearchResultItem, { backgroundColor: '#FEFCE8' }]}
                onPress={handleAddItem}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 15, marginRight: 8 }}>✏️</Text>
                <Text style={[styles.shopResultName, { color: '#854D0E', flex: 1, marginBottom: 0 }]} numberOfLines={1}>
                  {tr(
                    `เพิ่มตามที่พิมพ์: "${newItemName.trim()}" (${newItemQty.trim() || '1 หน่วย'})`,
                    `Add typed item: "${newItemName.trim()}" (${newItemQty.trim() || '1 unit'})`
                  )}
                </Text>
              </TouchableOpacity>

              {itemSuggestions.length > 0 && (
                <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 220 }}>
                  {itemSuggestions.map((sug, sIdx) => {
                    const displayName = language === 'en' ? sug.nameEn : sug.name;
                    const displayQty = isQtyCustomEdited && newItemQty.trim()
                      ? newItemQty.trim()
                      : language === 'en'
                      ? sug.quantityEn
                      : sug.quantity;
                    return (
                      <TouchableOpacity
                        key={`${sug.name}-${sIdx}`}
                        style={styles.shopSearchResultItem}
                        onPress={() => handleSelectItemSuggestion(sug)}
                        activeOpacity={0.8}
                      >
                        <Text style={{ fontSize: 16, marginRight: 8 }}>{sug.icon || '🛒'}</Text>
                        <View style={{ flex: 1 }}>
                          <View style={styles.shopResultTopRow}>
                            <Text style={styles.shopResultName} numberOfLines={1}>
                              {displayName}
                            </Text>
                            <View style={styles.shopResultRightTags}>
                              {sug.matchKind === 'recent' && (
                                <View style={styles.recentItemTag}>
                                  <Text style={styles.recentItemTagText}>{tr('เคยสั่ง', 'Recent')}</Text>
                                </View>
                              )}
                              {sug.matchKind === 'similar' && (
                                <View style={styles.similarTag}>
                                  <Text style={styles.similarTagText}>{tr('ใกล้เคียง', 'Similar')}</Text>
                                </View>
                              )}
                              <View style={styles.distBadgePill}>
                                <Text style={styles.distBadgePillText}>{displayQty}</Text>
                              </View>
                              <View style={styles.suggestAddPill}>
                                <Text style={styles.suggestAddPillText}>{tr('+ เพิ่ม', '+ Add')}</Text>
                              </View>
                            </View>
                          </View>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          )}
        </View>

        {/* Compact Note to Rider */}
        <View style={styles.noteBox}>
          <TextInput
            style={styles.noteTextInput}
            placeholder={tr('หมายเหตุถึงไรเดอร์ (ไม่บังคับ)', 'Note for rider (optional)')}
            placeholderTextColor="#9CA3AF"
            value={orderNote}
            onChangeText={setOrderNote}
          />
        </View>

        {/* Parcel / Grocery Weight Card (Rule #53 Dropdown + Inline Kg Input) */}
        <View style={styles.parcelWeightCard}>
          <View style={styles.parcelWeightHeader}>
            <View style={styles.parcelWeightTitleRow}>
              <Text style={styles.parcelWeightIcon}>📦</Text>
              <Text style={styles.parcelWeightTitle}>{tr('น้ำหนักโดยประมาณ', 'Estimated weight')}</Text>
            </View>
            <View
              style={[
                styles.parcelWeightBadge,
                parcelWeightKg > 20 && { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
              ]}
            >
              <Text
                style={[
                  styles.parcelWeightBadgeText,
                  parcelWeightKg > 20 && { color: '#DC2626' },
                ]}
              >
                {parcelWeightKg > 20
                  ? tr(`เกิน 20 กก. (+${Math.ceil(parcelWeightKg - 20) * 5}฿)`, `Over 20 kg (+฿${Math.ceil(parcelWeightKg - 20) * 5})`)
                  : tr('ฟรีค่าน้ำหนัก (≤20 กก.)', 'Free weight (≤20 kg)')}
              </Text>
            </View>
          </View>

          <View style={styles.weightControlRow}>
            <View style={{ flex: 1 }}>
              <CompactSelectDropdown
                options={weightDropdownOptions}
                value={parcelWeightKg}
                title={tr('เลือกน้ำหนักโดยประมาณ', 'Select estimated weight')}
                onSelect={(w) => {
                  setParcelWeightKg(w);
                  setCustomWeightInput(String(w));
                  if (w > 20) {
                    setSelectedVehicle('car');
                  }
                }}
              />
            </View>
            <View style={styles.customWeightInputBox}>
              <TextInput
                style={styles.customWeightInput}
                keyboardType="numeric"
                value={customWeightInput}
                onChangeText={(txt) => {
                  setCustomWeightInput(txt);
                  if (!txt.trim()) {
                    setParcelWeightKg(0);
                    return;
                  }
                  const parsed = parseFloat(txt);
                  if (Number.isFinite(parsed) && parsed >= 0) {
                    // v7.41: Server cap (fn_place_service_order) = 200 kg max
                    const clamped = Math.min(MAX_PARCEL_WEIGHT_KG, parsed);
                    setParcelWeightKg(clamped);
                    if (clamped !== parsed) {
                      setCustomWeightInput(String(clamped));
                    }
                    if (clamped > 20) {
                      setSelectedVehicle('car');
                    }
                  }
                }}
                placeholder="5"
                placeholderTextColor="#9CA3AF"
              />
              <Text style={styles.customWeightUnit}>{tr('กก.', 'kg')}</Text>
            </View>
          </View>
        </View>

        {/* 3. Step 3: Vehicle Selection */}
        <Text style={styles.sectionHeading}>{tr('3. รถขนส่ง', '3. Vehicle Type')}</Text>

        {parcelWeightKg > 20 && (
          <View style={styles.recommendCarBanner}>
            <Text style={styles.recommendCarCompactText}>
              🚗{' '}
              {tr(
                `น้ำหนัก ${parcelWeightKg} กก. (เกิน 20 กก.${deliveryFare?.weightFare ? ` +${deliveryFare.weightFare}฿` : ''}) แนะนำรถยนต์`,
                `Weight ${parcelWeightKg} kg (Over 20 kg${deliveryFare?.weightFare ? ` +฿${deliveryFare.weightFare}` : ''}) — Car recommended`
              )}
            </Text>
          </View>
        )}

        <View style={styles.vehicleRow}>
          <TouchableOpacity
            style={[styles.vehicleOptionCard, selectedVehicle === 'bike' && styles.vehicleOptionCardActive]}
            onPress={() => setSelectedVehicle('bike')}
            activeOpacity={0.85}
          >
            <ServiceTileSvgIcon type="bike" size={30} />
            <Text style={styles.vehicleOptionTitle}>{tr('มอเตอร์ไซค์', 'Motorcycle')}</Text>
            <Text style={styles.vehicleOptionSub}>
              {parcelWeightKg > 20 ? tr('⚠️ ของหนักเกิน 20 กก.', '⚠️ Over 20 kg') : tr('ของสดทั่วไป', 'Standard groceries')}
            </Text>
            <Text style={styles.vehicleOptionPrice}>
              {distanceKm !== null
                ? `฿${calculateRideFare(distanceKm, 'bike', parcelWeightKg).totalAmountToPay}`
                : tr(`เริ่ม ฿${bikeRateOpt.baseFare}`, `From ฿${bikeRateOpt.baseFare}`)}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.vehicleOptionCard, selectedVehicle === 'car' && styles.vehicleOptionCardActive]}
            onPress={() => setSelectedVehicle('car')}
            activeOpacity={0.85}
          >
            <ServiceTileSvgIcon type="car" size={30} />
            <Text style={styles.vehicleOptionTitle}>{tr('รถยนต์ 4 ที่นั่ง', '4-Seat Car')}</Text>
            <Text style={styles.vehicleOptionSub}>
              {parcelWeightKg > 20 ? tr('✅ เหมาะกับของหนัก', '✅ Best for heavy items') : tr('ของเยอะ / ของใหญ่', 'Bulk / large items')}
            </Text>
            <Text style={styles.vehicleOptionPrice}>
              {distanceKm !== null
                ? `฿${calculateRideFare(distanceKm, 'car', parcelWeightKg).totalAmountToPay}`
                : tr(`เริ่ม ฿${carRateOpt.baseFare}`, `From ฿${carRateOpt.baseFare}`)}
            </Text>
          </TouchableOpacity>
        </View>

        {/* 4. Step 4: Map Pin & Real Distance */}
        <View style={styles.mapSectionCard}>
          <View style={styles.mapHeaderRow}>
            <Text style={styles.mapHeaderTitle}>{tr('4. ปักหมุดร้าน & จุดส่ง', '4. Pin Store & Drop-off')}</Text>
            <View style={styles.mapDistPill}>
              <Text style={styles.mapDistPillText}>
                {distanceKm !== null ? `🚗 ${distanceKm} ${tr('กม.', 'km')}` : tr('📍 รอปักหมุด', '📍 Pin store')}
              </Text>
            </View>
          </View>

          <View style={styles.pinTargetToggleRow}>
            <TouchableOpacity
              style={[
                styles.pinTargetToggleBtn,
                activePinTarget === 'shop' && styles.pinTargetToggleBtnActiveShop,
              ]}
              onPress={() => setActivePinTarget('shop')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.pinTargetToggleText,
                  activePinTarget === 'shop' && styles.pinTargetToggleTextActive,
                ]}
              >
                🏪 {tr('หมุดร้าน', 'Store pin')}{isShopPinned ? ' ✓' : ''}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.pinTargetToggleBtn,
                activePinTarget === 'customer' && styles.pinTargetToggleBtnActiveCustomer,
              ]}
              onPress={() => setActivePinTarget('customer')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.pinTargetToggleText,
                  activePinTarget === 'customer' && styles.pinTargetToggleTextActive,
                ]}
              >
                📍 {tr('หมุดส่ง', 'Drop-off')}{deliveryPin ? ' ✓' : ''}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.savedPinsSummaryBox}>
            <TouchableOpacity
              style={[
                styles.savedPinRow,
                activePinTarget === 'shop' && styles.savedPinRowActive,
              ]}
              onPress={() => setActivePinTarget('shop')}
              activeOpacity={0.8}
            >
              <Text style={styles.savedPinLabel}>🏪 {tr('ร้าน:', 'Store:')}</Text>
              <Text style={styles.savedPinValue} numberOfLines={1}>
                {selectedMarket ? customMarketName || selectedMarket.name : tr('แตะบนแผนที่เพื่อปักหมุดร้าน', 'Tap map to pin store')}
              </Text>
              {isShopPinned && selectedMarket && <Text style={styles.savedPinLockedBadge}>{tr('ปักแล้ว', 'Pinned')}</Text>}
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.savedPinRow,
                activePinTarget === 'customer' && styles.savedPinRowActive,
              ]}
              onPress={() => setActivePinTarget('customer')}
              activeOpacity={0.8}
            >
              <Text style={styles.savedPinLabel}>📍 {tr('ส่ง:', 'To:')}</Text>
              <Text style={styles.savedPinValue} numberOfLines={1}>
                {customerAddress.split('(')[0].trim()}
              </Text>
              {deliveryPin && <Text style={styles.savedPinLockedBadge}>{tr('จำหมุด', 'Saved')}</Text>}
            </TouchableOpacity>
          </View>

          <View style={styles.mapContainerWrap}>
            <CustomerGoogleMapPinPicker
              lat={customerLat}
              lng={customerLng}
              addressLabel={customerAddress}
              shopLat={selectedMarket?.lat}
              shopLng={selectedMarket?.lng}
              shopName={selectedMarket ? customMarketName || selectedMarket.name : undefined}
              height={220}
              activePinTarget={activePinTarget}
              onShopPinChange={(pin) => {
                const shortTitle = pin.addressText.split(',')[0].trim();
                setSelectedMarket((prev) => {
                  const nextMarket: MarketOption = {
                    id: prev?.id?.startsWith('custom-') ? prev.id : `custom-${Date.now()}`,
                    name: prev?.name || shortTitle || tr('ร้านที่ปักหมุดบนแผนที่', 'Pinned map store'),
                    category: prev?.category || tr('ร้านค้าที่ลูกค้าปักหมุดบนแผนที่', 'Customer pinned store'),
                    address: pin.addressText,
                    lat: pin.lat,
                    lng: pin.lng,
                  };
                  persistShopPin(nextMarket, prev ? customMarketName || shortTitle || nextMarket.name : nextMarket.name);
                  return nextMarket;
                });
                if (!customMarketName && shortTitle) {
                  setCustomMarketName(shortTitle);
                }
                if (typeof pin.roadDistanceKm === 'number' && !isNaN(pin.roadDistanceKm)) {
                  setRoadDistanceKm(pin.roadDistanceKm);
                }
              }}
              onPinChange={(pin) => {
                const nextDelivery = {
                  lat: pin.lat,
                  lng: pin.lng,
                  addressText: pin.addressText,
                };
                setDeliveryPin(nextDelivery);
                persistDeliveryPin(nextDelivery);
                if (typeof pin.roadDistanceKm === 'number' && !isNaN(pin.roadDistanceKm)) {
                  setRoadDistanceKm(pin.roadDistanceKm);
                }
              }}
            />
          </View>
        </View>

        {/* 5. Fare Summary Card */}
        <View style={styles.fareSummaryCard}>
          <Text style={styles.fareSummaryTitle}>{tr('สรุปค่าจัดส่ง', 'Delivery Summary')}</Text>

          <View style={styles.routeTraceRow}>
            <Text style={[styles.routePointText, { flex: 1 }]} numberOfLines={1}>
              🏪 {selectedMarket ? customMarketName || selectedMarket.name : tr('เลือกร้าน', 'Select store')}
            </Text>
            <Text style={styles.routeArrowText}> ➔ </Text>
            <Text style={[styles.routePointText, { flex: 1, textAlign: 'right' }]} numberOfLines={1}>
              📍 {customerAddress.split('(')[0].trim()}
            </Text>
          </View>

          <View style={styles.fareRow}>
            <Text style={styles.fareLabel}>
              {distanceKm !== null
                ? tr(`ค่าจัดส่ง (${distanceKm} กม.):`, `Delivery fee (${distanceKm} km):`)
                : tr('ค่าจัดส่ง:', 'Delivery fee:')}
            </Text>
            <Text style={styles.fareVal}>
              {deliveryFare ? `฿${deliveryFare.rideFare - (deliveryFare.weightFare ?? 0)}` : tr('รอปักหมุด', 'Pin store')}
            </Text>
          </View>
          {Boolean(deliveryFare?.weightFare && deliveryFare.weightFare > 0) && (
            <View style={styles.fareRow}>
              <Text style={[styles.fareLabel, { color: '#B45309' }]}>
                {tr(`น้ำหนักเกิน 20 กก. (${parcelWeightKg} กก.):`, `Over 20 kg (${parcelWeightKg} kg):`)}
              </Text>
              <Text style={[styles.fareVal, { color: '#B45309', ...makeFontStyle('700') }]}>
                +฿{deliveryFare?.weightFare ?? 0}
              </Text>
            </View>
          )}
          <View style={styles.fareRow}>
            <Text style={styles.fareLabel}>{tr('ค่าบริการระบบ:', 'Platform Fee:')}</Text>
            <Text style={styles.fareVal}>
              ฿{deliveryFare ? deliveryFare.customerPlatformFee : 2}
            </Text>
          </View>

          <View style={styles.fareDivider} />

          <View style={styles.fareTotalRow}>
            <View>
              <Text style={styles.fareTotalLabel}>{tr('รวมค่าจัดส่ง', 'Total Delivery Fee')}</Text>
              <Text style={styles.fareTotalNote}>{tr('จ่ายค่าส่งตรงกับไรเดอร์', 'Pay delivery fee to rider')}</Text>
            </View>
            <Text style={styles.fareTotalVal}>
              {deliveryFare ? `฿${deliveryFare.totalAmountToPay}` : '--'}
            </Text>
          </View>

          {/* Payment Method Selector for Delivery Fee */}
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: 14,
              padding: 12,
              marginTop: 12,
              borderWidth: 1,
              borderColor: '#E5E7EB',
            }}
          >
            <Text style={{ fontSize: 14, color: '#111827', marginBottom: 8, ...makeFontStyle('800') }}>
              {tr('💳 วิธีชำระค่าจัดส่ง', '💳 Delivery Payment Method')}{deliveryFare ? ` (฿${deliveryFare.totalAmountToPay})` : ''}
            </Text>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 10,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: effectivePaymentMethod === 'promptpay' ? '#EAB308' : '#E5E7EB',
                  backgroundColor: effectivePaymentMethod === 'promptpay' ? '#FEFCE8' : '#FAFAFA',
                }}
                onPress={() => setPaymentMethod('promptpay')}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <BankLogo bankId="PROMPTPAY" size={22} style={{ borderRadius: 11 }} />
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#111827', flexShrink: 1 }}>
                    {tr('พร้อมเพย์ QR', 'PromptPay QR')}
                  </Text>
                </View>
                <Text style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                  {tr('สแกนจ่ายในแอป', 'Scan QR in app')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 10,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: effectivePaymentMethod === 'cash' ? '#EAB308' : '#E5E7EB',
                  backgroundColor: isCashDisabled ? '#F3F4F6' : effectivePaymentMethod === 'cash' ? '#FEFCE8' : '#FAFAFA',
                  opacity: isCashDisabled ? 0.5 : 1,
                }}
                disabled={isCashDisabled}
                onPress={() => setPaymentMethod('cash')}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: isCashDisabled ? '#9CA3AF' : '#111827' }}>
                  {tr('💵 เงินสด', '💵 Cash')}
                </Text>
                <Text style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                  {tr('จ่ายเมื่อถึงบ้าน', 'Pay on arrival')}
                </Text>
              </TouchableOpacity>
            </View>

            {isCashDisabled && (
              <Text style={{ fontSize: 11.5, color: '#DC2626', marginTop: 8, ...makeFontStyle('700') }}>
                {isOverCashLimit
                  ? tr('⚠️ ค่าส่งเกิน ฿500 ใช้พร้อมเพย์ QR เท่านั้น', '⚠️ Delivery over ฿500 requires PromptPay QR')
                  : tr('🔒 บัญชีนี้ใช้พร้อมเพย์ QR เท่านั้น', '🔒 Account restricted to PromptPay QR')}
              </Text>
            )}

            {effectivePaymentMethod === 'promptpay' && (
              <View
                style={{
                  marginTop: 8,
                  backgroundColor: '#FFFBEB',
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: '#FDE68A',
                  padding: 9,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <BankLogo bankId="PROMPTPAY" size={20} style={{ borderRadius: 10 }} />
                <Text style={{ fontSize: 11.5, color: '#92400E', flex: 1, ...makeFontStyle('700') }}>
                  {tr('กดยืนยันด้านล่างเพื่อรับ QR พร้อมเพย์และแนบสลิป', 'Tap confirm below to get PromptPay QR and upload slip')}
                </Text>
              </View>
            )}
          </View>

          <View
            style={{
              marginTop: 10,
              backgroundColor: '#FEF2F2',
              borderWidth: 1.5,
              borderColor: '#DC2626',
              borderRadius: 12,
              padding: 10,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                color: '#B91C1C',
                marginBottom: 2,
                ...makeFontStyle('900'),
              }}
            >
              {tr('⚠️ ค่าสินค้าโอนตรงร้านค้าเท่านั้น', '⚠️ Transfer item payment directly to store ONLY')}
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: '#991B1B',
                lineHeight: 17,
                ...makeFontStyle('700'),
              }}
            >
              {tr(
                'เช็กรูปสินค้าคู่ป้าย QR ในแชท ชื่อบัญชีพร้อมเพย์ต้องตรงกับชื่อร้าน ห้ามโอนเข้าบัญชีไรเดอร์ (ค่าส่งจ่ายตอนรับของ)',
                'Check the photo of items & store QR in chat. Account name MUST match the store — NEVER transfer item cost to rider (pay delivery fee on arrival).'
              )}
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Sticky Bottom Order Button */}
      <View style={[styles.bottomBar, { paddingBottom: sheetBottomPad }]}>
        <TouchableOpacity
          style={[
            styles.confirmOrderYellowBtn,
            isSubmitting && { opacity: 0.7 },
            Platform.OS === 'web' &&
              ({
                backgroundImage: 'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
              } as any),
          ]}
          onPress={handleConfirmMartOrder}
          disabled={isSubmitting}
          activeOpacity={0.9}
        >
          <Text style={styles.confirmOrderText}>
            {isSubmitting
              ? tr('กำลังส่งงานให้ไรเดอร์...', 'Dispatching to rider...')
              : !selectedMarket || !deliveryFare || distanceKm === null
              ? tr('📍 ค้นหาหรือปักหมุดร้านค้าก่อน', '📍 Search or pin store first')
              : effectivePaymentMethod === 'promptpay'
              ? tr(
                  `📱 สั่งฝากซื้อ & พร้อมเพย์ (${distanceKm} กม.) • ฿${deliveryFare.totalAmountToPay}`,
                  `📱 Place Mart & PromptPay (${distanceKm} km) • ฿${deliveryFare.totalAmountToPay}`
                )
              : tr(
                  `🛒 สั่งฝากซื้อ (${distanceKm} กม.) • ค่าส่ง ฿${deliveryFare.totalAmountToPay}`,
                  `🛒 Place Mart Order (${distanceKm} km) • Delivery ฿${deliveryFare.totalAmountToPay}`
                )}
          </Text>
        </TouchableOpacity>
      </View>

      {/* PromptPay QR & Slip Verification Modal bound to real server order_id */}
      <Modal
        visible={showMartPromptPayModal && Boolean(pendingMartOrder)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          const targetId = pendingMartOrder?.orderId;
          setShowMartPromptPayModal(false);
          if (targetId) {
            router.replace(`/order?id=${targetId}`);
          }
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15,23,42,0.55)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              paddingBottom: sheetBottomPad,
              maxHeight: '90%',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, color: '#111827', ...makeFontStyle('900') }}>
                  {tr(`📱 ชำระค่าจัดส่งพร้อมเพย์ (${pendingMartOrder?.orderNo})`, `📱 PromptPay Delivery Fee (${pendingMartOrder?.orderNo})`)}
                </Text>
                <Text style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>
                  {tr('สแกนโอนและแนบสลิปเพื่อให้ระบบตรวจอัตโนมัติและยืนยันออเดอร์', 'Scan QR and attach transfer slip for automatic order verification')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  const targetId = pendingMartOrder?.orderId;
                  setShowMartPromptPayModal(false);
                  if (targetId) {
                    router.replace(`/order?id=${targetId}`);
                  }
                }}
                style={{ padding: 6 }}
              >
                <Text style={{ fontSize: 18, color: '#6B7280', fontWeight: '800' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {pendingMartOrder && (
                <>
                  <PromptPayQRCodeCard
                    amount={pendingMartOrder.totalAmount}
                    orderNo={pendingMartOrder.orderNo}
                    showSaveButton={true}
                  />

                  <PromptPaySlipUploader
                    selectedSlipUri={martSlipUri}
                    onPickSlip={handlePickMartSlip}
                    onSubmitSlip={handleVerifyMartSlip}
                    submitting={verifyingMartSlip}
                    submitLabel={tr(
                      `⚡ ตรวจสลิปอัตโนมัติ & ยืนยันงานฝากซื้อ (฿${pendingMartOrder.totalAmount})`,
                      `⚡ Verify Slip & Confirm Mart Order (฿${pendingMartOrder.totalAmount})`
                    )}
                    disabledLabel={tr(
                      `🔒 กรุณาแนบสลิปโอนเงิน ฿${pendingMartOrder.totalAmount} ก่อนยืนยัน`,
                      `🔒 Attach ฿${pendingMartOrder.totalAmount} transfer slip before confirming`
                    )}
                    statusBanner={martSlipStatus}
                    theme="light"
                  />

                  <TouchableOpacity
                    style={{
                      marginTop: 12,
                      paddingVertical: 10,
                      alignItems: 'center',
                      borderRadius: 10,
                      backgroundColor: '#F3F4F6',
                    }}
                    onPress={() => {
                      const targetId = pendingMartOrder.orderId;
                      setShowMartPromptPayModal(false);
                      router.replace(`/order?id=${targetId}`);
                    }}
                  >
                    <Text style={{ fontSize: 13, color: '#4B5563', ...makeFontStyle('700') }}>
                      {tr('ไปหน้าติดตามคำสั่งซื้อ (แนบสลิปภายหลัง) ›', 'Go to order tracking (upload slip later) ›')}
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  headerBackBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#D97706',
    marginTop: 2,
    ...makeFontStyle('700'),
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  infoBannerCard: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  infoBannerCompactText: {
    fontSize: 11.5,
    color: '#854D0E',
    textAlign: 'center',
    ...makeFontStyle('700'),
  },
  sectionHeading: {
    fontSize: 14.5,
    color: '#111827',
    marginBottom: 8,
    ...makeFontStyle('800'),
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 8,
  },
  anchorBadgeText: {
    fontSize: 11,
    color: '#92400E',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    ...makeFontStyle('700'),
  },
  marketScrollRow: {
    gap: 12,
    paddingBottom: 6,
    marginBottom: 10,
  },
  marketCard: {
    width: 175,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  marketCardActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEFCE8',
  },
  marketCardImg: {
    width: '100%',
    height: 90,
  },
  marketCheckBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: '#16A34A',
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  marketCardBody: {
    padding: 10,
  },
  marketCardTitle: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  marketCardSub: {
    fontSize: 10.5,
    color: '#6B7280',
    marginBottom: 4,
  },
  marketCardDist: {
    fontSize: 11,
    color: '#B45309',
    ...makeFontStyle('700'),
  },
  customStoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    marginBottom: 16,
  },
  customStoreInput: {
    flex: 1,
    fontSize: 13,
    color: '#111827',
  },
  itemsListCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    marginBottom: 12,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
    gap: 10,
  },
  itemIndexCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemIndexText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  itemTitleText: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  itemSubText: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  itemDeleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
    ...(Platform.OS === 'web' && ({ cursor: 'pointer' } as any)),
  },
  itemDeleteText: {
    fontSize: 14,
    color: '#EF4444',
    ...makeFontStyle('900'),
    lineHeight: 16,
  },
  addItemInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  addItemSearchBox: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 10,
    gap: 6,
  },
  addItemNameInput: {
    flex: 1,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
  },
  addItemSuggestionsDropdown: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    marginTop: 8,
    overflow: 'hidden',
  },
  recentItemTag: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  recentItemTagText: {
    fontSize: 9.5,
    color: '#047857',
    ...makeFontStyle('700'),
  },
  suggestAddPill: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  suggestAddPillText: {
    fontSize: 10.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  addItemQtyInput: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
    textAlign: 'center',
  },
  addItemBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addItemBtnText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  noteBox: {
    marginBottom: 14,
  },
  noteTextInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#111827',
  },
  vehicleRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  vehicleOptionCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    alignItems: 'center',
  },
  vehicleOptionCardActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEFCE8',
  },
  vehicleOptionTitle: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('800'),
    marginTop: 6,
  },
  vehicleOptionSub: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
    textAlign: 'center',
  },
  vehicleOptionPrice: {
    fontSize: 12,
    color: '#B45309',
    ...makeFontStyle('800'),
    marginTop: 6,
  },
  fareSummaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    marginBottom: 16,
  },
  fareSummaryTitle: {
    fontSize: 13.5,
    color: '#111827',
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  routeTraceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
  },
  routePointText: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  routeArrowText: {
    fontSize: 14,
    color: '#F59E0B',
    fontWeight: '900',
  },
  fareRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  fareLabel: {
    fontSize: 13,
    color: '#4B5563',
  },
  fareVal: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  fareDivider: {
    height: 1,
    backgroundColor: '#F3F4F6',
    marginVertical: 10,
  },
  fareTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fareTotalLabel: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  fareTotalNote: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
  },
  fareTotalVal: {
    fontSize: 18,
    color: '#D97706',
    ...makeFontStyle('900'),
  },
  bottomBar: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  confirmOrderYellowBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  confirmOrderText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  /* Google Maps Pin & Distance Section */
  mapSectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  mapHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  mapHeaderTitle: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  mapHeaderSub: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 1,
  },
  mapDistPill: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  mapDistPillText: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('900'),
  },
  mapContainerWrap: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },

  /* Google Maps Search & Place Autocomplete */
  shopSearchContainer: {
    marginBottom: 12,
    position: 'relative',
    zIndex: 20,
  },
  shopSearchInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  shopSearchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#111827',
    padding: 0,
  },
  clearSearchBtn: {
    padding: 4,
  },
  shopSearchResultsDropdown: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    marginTop: 6,
    maxHeight: 290,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 4,
  },
  searchDropdownMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  searchDropdownMetaText: {
    fontSize: 11,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  searchEngineBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  searchEngineBadgeText: {
    fontSize: 10,
    color: '#92400E',
    ...makeFontStyle('800'),
  },
  shopSearchResultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  shopResultTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  shopResultName: {
    flex: 1,
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  shopResultRightTags: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  similarTag: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  similarTagText: {
    fontSize: 9.5,
    color: '#1D4ED8',
    ...makeFontStyle('700'),
  },
  distBadgePill: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  distBadgePillText: {
    fontSize: 10.5,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  shopResultAddr: {
    fontSize: 11,
    color: '#6B7280',
  },
  emptySearchFallbackBox: {
    padding: 12,
    alignItems: 'center',
    gap: 8,
  },
  emptySearchFallbackText: {
    fontSize: 11.5,
    color: '#64748B',
    textAlign: 'center',
  },
  googleMapsFallbackBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  googleMapsFallbackBtnText: {
    fontSize: 12,
    color: '#1D4ED8',
    ...makeFontStyle('800'),
  },

  /* Active Selected Store Card */
  activeStoreInfoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEFCE8',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 11,
    gap: 10,
    marginBottom: 12,
  },
  activeStoreIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeStoreName: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  activeStoreAddress: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 1,
  },
  subSectionTitle: {
    fontSize: 12.5,
    color: '#4B5563',
    marginBottom: 8,
    ...makeFontStyle('700'),
  },

  /* Store Landmark & Stall Details Card */
  storeLandmarkCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 12,
  },
  compactCardLabel: {
    fontSize: 12.5,
    color: '#374151',
    marginBottom: 6,
    ...makeFontStyle('800'),
  },
  storeLandmarkInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#111827',
  },

  /* Target Pin Selector Buttons */
  pinTargetToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 3,
    gap: 4,
    marginBottom: 10,
  },
  pinTargetToggleBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinTargetToggleBtnActiveShop: {
    backgroundColor: '#FEF08A',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  pinTargetToggleBtnActiveCustomer: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#F87171',
  },
  pinTargetToggleText: {
    fontSize: 12,
    color: '#6B7280',
    ...makeFontStyle('700'),
  },
  pinTargetToggleTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  savedPinsSummaryBox: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    padding: 8,
    gap: 6,
    marginBottom: 10,
  },
  savedPinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  savedPinRowActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEFCE8',
  },
  savedPinLabel: {
    fontSize: 11.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  savedPinValue: {
    flex: 1,
    fontSize: 11.5,
    color: '#374151',
    ...makeFontStyle('500'),
  },
  savedPinLockedBadge: {
    fontSize: 10,
    color: '#15803D',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
    ...makeFontStyle('800'),
  },

  /* Parcel / Grocery Weight Card Styles */
  parcelWeightCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  parcelWeightHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  parcelWeightTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  parcelWeightIcon: {
    fontSize: 16,
  },
  parcelWeightTitle: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  parcelWeightBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  parcelWeightBadgeText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  weightControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  customWeightInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  customWeightInput: {
    width: 44,
    fontSize: 14,
    color: '#111827',
    textAlign: 'center',
    ...makeFontStyle('800'),
  },
  customWeightUnit: {
    fontSize: 12.5,
    color: '#6B7280',
    ...makeFontStyle('700'),
  },
  recommendCarBanner: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  recommendCarCompactText: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  martGateSafe: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    padding: 20,
  },
  martGateCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    gap: 12,
  },
  martGateBadgeBox: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  martGateBadge: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  martGateTitle: {
    fontSize: 18,
    color: '#111827',
    textAlign: 'center',
    ...makeFontStyle('800'),
  },
  martGateBody: {
    fontSize: 13.5,
    color: '#4B5563',
    textAlign: 'center',
    lineHeight: 20,
    ...makeFontStyle('500'),
  },
  martGatePrimaryBtn: {
    width: '100%',
    backgroundColor: '#111827',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 6,
  },
  martGatePrimaryBtnText: {
    fontSize: 14,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  martGateSecondaryBtn: {
    width: '100%',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  martGateSecondaryBtnText: {
    fontSize: 13.5,
    color: '#1F2937',
    ...makeFontStyle('700'),
  },
});
