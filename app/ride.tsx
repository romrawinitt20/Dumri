import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Image,
  Linking,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, { Path, Circle } from 'react-native-svg';
import { DumriMapWebView } from '../src/components/DumriMapWebView';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '../src/lib/supabase';
import { useAuth } from '../src/context/AuthContext';
import { useLanguage } from '../src/context/LanguageContext';
import { useUserLocation, getFreshDeviceGps } from '../src/utils/userLocation';
import {
  calculateRideFare,
  getServiceVehicleOptions,
} from '../src/utils/ridePricing';
import { PlatformSettingsService } from '../src/services/platformSettingsService';
import { PlatformSecurityGuard } from '../src/services/platformSecurityGuard';
import { calculateDistanceKm, LAUNCH_HUB_COORDINATES } from '../src/utils/pricing';
import { PromptPayQRCodeCard } from '../src/components/PromptPayQRCodeCard';
import { BankLogo } from '../src/components/BankLogo';
import { PromptPaySlipUploader, SlipStatusBanner } from '../src/components/PromptPaySlipUploader';
import { SlipAutoVerifyService } from '../src/services/slipAutoVerifyService';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { uploadPaymentSlip } from '../src/services/orderService';
import { pickSlipImageAsset, prepareSlipPayload } from '../src/utils/slipImageHelper';
import { showAlert } from '../src/utils/alert';
import {
  ServiceTileSvgIcon,
  CleanLineIcon,
} from '../src/components/CustomerGrabIcons';
import { CompactSelectDropdown } from '../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import {
  DumriCoinService,
  MAX_COINS_PER_ORDER,
  MIN_ORDER_AMOUNT_FOR_REDEEM,
  previewCoinDiscount,
} from '../src/services/dumriCoinService';
import { makeFontStyle } from '../src/theme/typography';
import { getGoogleMapsApiKey } from '../src/utils/googleMapsConfig';
import { buildNativeGoogleRideMapHtml } from '../src/utils/googleMapsRideHtml';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';
import { searchNearbyPlaces } from '../src/services/nearbyPlaceSearchService';
import { formatPlaceDistance, type RankedPlaceResult } from '../src/utils/nearbyPlaceSearch';
import { isValidThaiPhone, normalizeThaiPhone } from '../src/utils/phoneUtils';

const RIDE_MAP_HTML_VERSION = 'v8-grab-yellow-3step';
const RECENT_SERVICE_PLACES_KEY = 'dumri_recent_service_places_v1';

type FlowStep = 'hub' | 'map_picker' | 'confirm';

interface RecentServicePlace {
  name: string;
  address: string;
  lat: number;
  lng: number;
  savedAt: number;
}

interface PickerNearbyPoi {
  name: string;
  sub: string;
  lat: number;
  lng: number;
  distKm: number;
}

interface PickerResolvedState {
  lat: number;
  lng: number;
  name: string;
  sub: string;
  distKm: number;
  nearby: PickerNearbyPoi[];
}

function TeardropPinSvg({ color = '#EF4444', size = 20 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 2C7.86 2 4.5 5.36 4.5 9.5C4.5 14.9 12 22 12 22C12 22 19.5 14.9 19.5 9.5C19.5 5.36 16.14 2 12 2Z"
        fill={color}
      />
      <Circle cx="12" cy="9.5" r="3" fill="#FFFFFF" />
    </Svg>
  );
}

function FoldedMapSvg({ color = '#0F172A', size = 16 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 6.5L9 4L15 6.5L21 4V17.5L15 20L9 17.5L3 20V6.5Z"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path d="M9 4V17.5M15 6.5V20" stroke={color} strokeWidth={2} />
    </Svg>
  );
}

function ClockIconSvg({ color = '#475569', size = 18 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={2} />
      <Path d="M12 7.5V12L15 14" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export default function CustomerRideScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ vehicle?: 'bike' | 'car'; service?: 'ride' | 'parcel' }>();
  const isParcel = params.service === 'parcel';
  const { profile, updateProfile } = useAuth();
  const [contactPhoneInput, setContactPhoneInput] = useState(() =>
    isValidThaiPhone(profile?.phone) ? normalizeThaiPhone(profile?.phone) : ''
  );

  useEffect(() => {
    if (isValidThaiPhone(profile?.phone)) {
      setContactPhoneInput(normalizeThaiPhone(profile?.phone));
    }
  }, [profile?.phone]);
  const { language, tr } = useLanguage();
  const sheetBottomPad = useSafeSheetPadding(16);
  const { height: winHeight } = useWindowDimensions();

  const {
    locationName: userGpsName,
    coords: userCoords,
    refreshLocation: refreshGps,
  } = useUserLocation();

  const { enabled: rideEnabled, loading: rideFlagLoading } = useFeatureFlag('RIDE_SERVICE_ENABLED', {
    addressText: userGpsName,
    lat: userCoords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: userCoords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng,
  });
  // v7.41: Parcel/Express has its own kill-switch (server enforces PARCEL_SERVICE_ENABLED in fn_place_service_order)
  const { enabled: parcelEnabled, loading: parcelFlagLoading } = useFeatureFlag('PARCEL_SERVICE_ENABLED', {
    addressText: userGpsName,
    lat: userCoords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: userCoords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng,
  });

  // 3-step Grab-style flow with DUMRI Yellow branding
  const [flowStep, setFlowStep] = useState<FlowStep>('hub');
  const prevFlowStepRef = useRef<FlowStep>('hub');
  const [hubEditTarget, setHubEditTarget] = useState<'pickup' | 'destination'>('destination');
  const [pickerTarget, setPickerTarget] = useState<'pickup' | 'destination'>('destination');

  const [selectedVehicle, setSelectedVehicle] = useState<'bike' | 'car'>(
    params.vehicle === 'car' ? 'car' : 'bike'
  );

  // Real device GPS seed (Fallback to launch hub: Si That)
  const [deviceGps, setDeviceGps] = useState<{
    lat: number;
    lng: number;
    heading: number;
    accuracy: number | null;
    updatedAt: string;
  }>({
    lat: userCoords?.lat || LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: userCoords?.lng || LAUNCH_HUB_COORDINATES.siThat.lng,
    heading: 0,
    accuracy: null,
    updatedAt: tr('กำลังจับสัญญาณ GPS...', 'Acquiring GPS...'),
  });

  const [pickupText, setPickupText] = useState(tr('พิกัด GPS เครื่องของคุณ', 'Your device GPS location'));
  const [customPickupCoords, setCustomPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [customDestCoords, setCustomDestCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [customDestName, setCustomDestName] = useState('');

  // Shortest road distance & duration returned by OSRM
  const [roadDistanceKm, setRoadDistanceKm] = useState<number | null>(null);
  const [roadDurationMin, setRoadDurationMin] = useState<number | null>(null);

  // Hub live search + recent places persistence
  const [hubSearchQuery, setHubSearchQuery] = useState('');
  const [hubSearchResults, setHubSearchResults] = useState<RankedPlaceResult[]>([]);
  const [isHubSearching, setIsHubSearching] = useState(false);
  const [recentServicePlaces, setRecentServicePlaces] = useState<RecentServicePlace[]>([]);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchSeqRef = useRef<number>(0);

  // Map picker live resolved state
  const [pickerResolved, setPickerResolved] = useState<PickerResolvedState>({
    lat: userCoords?.lat || LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: userCoords?.lng || LAUNCH_HUB_COORDINATES.siThat.lng,
    name: tr('กำลังอ่านตำแหน่งบนแผนที่...', 'Reading map location...'),
    sub: tr('เลื่อนแผนที่เพื่อปักหมุดให้ตรงจุด', 'Drag map to adjust pin'),
    distKm: 0,
    nearby: [],
  });
  const [isPickerResolving, setIsPickerResolving] = useState(false);

  // Parcel & booking controls
  const [parcelWeightKg, setParcelWeightKg] = useState<number>(5);
  const [customWeightInput, setCustomWeightInput] = useState<string>('5');
  const [parcelReceiverNote, setParcelReceiverNote] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'promptpay'>('promptpay');
  const [rideCoinBalance, setRideCoinBalance] = useState<number>(0);
  const [rideCoinCap, setRideCoinCap] = useState<number>(0);
  const [rideCoinMaxPerOrder, setRideCoinMaxPerOrder] = useState<number>(MAX_COINS_PER_ORDER);
  const [rideCoinMinRedeem, setRideCoinMinRedeem] = useState<number>(MIN_ORDER_AMOUNT_FOR_REDEEM);
  const [rideCoinMonthlyRemaining, setRideCoinMonthlyRemaining] = useState<number | null>(null);
  const [useRideCoin, setUseRideCoin] = useState<boolean>(false);
  const [rideCoinCount, setRideCoinCount] = useState<number>(1);
  const [showFareDetail, setShowFareDetail] = useState(false);

  // PromptPay QR modal & order state
  const [showPromptPayModal, setShowPromptPayModal] = useState(false);
  const [pendingPromptPayOrder, setPendingPromptPayOrder] = useState<{
    orderId: number;
    orderNo: string;
    totalAmount: number;
    placedAt: string;
  } | null>(null);
  const [rideSlipUri, setRideSlipUri] = useState<string | null>(null);
  const [rideSlipBase64, setRideSlipBase64] = useState<string | null>(null);
  const [rideSlipExt, setRideSlipExt] = useState<'png' | 'jpg' | 'webp'>('jpg');
  const [verifyingRideSlip, setVerifyingRideSlip] = useState(false);
  const [rideSlipStatus, setRideSlipStatus] = useState<SlipStatusBanner | null>(null);

  const [driverChatModal, setDriverChatModal] = useState(false);
  const [chatMessageInput, setChatMessageInput] = useState('');
  const [chatHistory, setChatHistory] = useState<Array<{ sender: 'me' | 'driver'; text: string; time: string }>>([]);

  const [settingsVersion, setSettingsVersion] = useState(0);
  const [isSearchingDriver, setIsSearchingDriver] = useState(false);
  const isSubmittingRideRef = useRef(false);
  const isVerifyingRideSlipRef = useRef(false);
  const lastAppliedGpsRef = useRef<{ lat: number; lng: number } | null>(null);
  const [matchedDriver, setMatchedDriver] = useState<any | null>(null);
  const [bookingConfirmed, setBookingConfirmed] = useState(false);
  const [currentRideOrder, setCurrentRideOrder] = useState<{
    id: number;
    orderNo: string;
    totalAmount: number;
    status: string;
  } | null>(null);

  const mapIframeRef = useRef<any>(null);
  const isMapReadyRef = useRef(false);

  useEffect(() => {
    if (params.vehicle === 'car' || params.vehicle === 'bike') {
      setSelectedVehicle(params.vehicle);
    }
  }, [params.vehicle]);

  // Load saved recent destinations on mount
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(RECENT_SERVICE_PLACES_KEY)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (p) =>
              p &&
              typeof p.name === 'string' &&
              p.name.trim().length > 0 &&
              Number.isFinite(Number(p.lat)) &&
              Number.isFinite(Number(p.lng))
          );
          setRecentServicePlaces(valid.slice(0, 8));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const rememberServicePlace = useCallback((place: { name: string; address?: string; lat: number; lng: number }) => {
    const cleanName = place.name.trim();
    if (!cleanName || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return;
    setRecentServicePlaces((prev) => {
      const next: RecentServicePlace[] = [
        {
          name: cleanName,
          address: String(place.address || `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}`).trim(),
          lat: place.lat,
          lng: place.lng,
          savedAt: Date.now(),
        },
        ...prev.filter((ex) => {
          const sameName = ex.name.trim().toLowerCase() === cleanName.toLowerCase();
          const nearM = calculateDistanceKm(ex.lat, ex.lng, place.lat, place.lng) * 1000;
          return !sameName && nearM >= 80;
        }),
      ].slice(0, 8);
      AsyncStorage.setItem(RECENT_SERVICE_PLACES_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  // 1-shot device GPS seed on mount ONLY if session location isn't resolved yet
  useEffect(() => {
    let isUnmounted = false;

    if (!userCoords?.lat || !userCoords?.lng) {
      getFreshDeviceGps()
        .then((fresh) => {
          if (isUnmounted || !fresh) return;
          lastAppliedGpsRef.current = fresh.coords;
          const nowTime = new Date().toLocaleTimeString(language === 'en' ? 'en-US' : 'th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          setDeviceGps({
            lat: fresh.coords.lat,
            lng: fresh.coords.lng,
            heading: 0,
            accuracy: fresh.accuracy ?? null,
            updatedAt: nowTime,
          });
        })
        .catch(() => {});
    }

    const unsubSettings = PlatformSettingsService.subscribe(() => {
      setSettingsVersion((v) => v + 1);
    });

    return () => {
      isUnmounted = true;
      unsubSettings();
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  useEffect(() => {
    if (userCoords?.lat && userCoords?.lng && deviceGps.accuracy === null) {
      setDeviceGps((prev) => ({
        ...prev,
        lat: userCoords.lat,
        lng: userCoords.lng,
      }));
    }
  }, [userCoords]);

  useEffect(() => {
    setPickupText((prev) => {
      if (language === 'en' && prev === 'พิกัด GPS เครื่องของคุณ') return 'Your device GPS location';
      if (language === 'th' && prev === 'Your device GPS location') return 'พิกัด GPS เครื่องของคุณ';
      return prev;
    });
  }, [language]);

  useEffect(() => {
    if (userGpsName && userGpsName !== 'กำลังตรวจจับพิกัด...' && !customPickupCoords) {
      setPickupText(userGpsName);
    }
  }, [userGpsName, customPickupCoords]);

  const pickupCoords = useMemo(() => {
    if (customPickupCoords) return customPickupCoords;
    return {
      lat: deviceGps.lat,
      lng: deviceGps.lng,
    };
  }, [customPickupCoords, deviceGps.lat, deviceGps.lng]);

  const hasSelectedDestination = Boolean(customDestCoords);
  const destCoords = customDestCoords;

  const rawDist = destCoords
    ? calculateDistanceKm(pickupCoords.lat, pickupCoords.lng, destCoords.lat, destCoords.lng)
    : 0;
  const fallbackDist = Math.max(0.5, rawDist);
  const effectiveDistanceKm = hasSelectedDestination
    ? roadDistanceKm !== null
      ? roadDistanceKm
      : fallbackDist
    : 0;

  // Real registered Dumri partner shops via RLS-safe public directory RPC
  const [partnerShops, setPartnerShops] = useState<
    Array<{ name: string; sub: string; lat: number; lng: number; icon: string }>
  >([]);

  useEffect(() => {
    let isCancelled = false;
    const fetchPartnerShops = async () => {
      try {
        const { data, error } = await supabase.rpc('fn_list_public_merchants', {
          p_limit: 200,
          p_only_open: false,
        });
        if (!isCancelled && !error && Array.isArray(data)) {
          const validShops = data
            .filter(
              (m: any) =>
                m &&
                m.shop_name &&
                m.shop_name !== '[ร้านค้าถูกลบแล้ว]' &&
                Number.isFinite(Number(m.lat)) &&
                Number.isFinite(Number(m.lng)) &&
                Number(m.lat) !== 0 &&
                Number(m.lng) !== 0
            )
            .map((m: any) => ({
              name: String(m.shop_name).trim(),
              sub: String(m.address_text || m.category || tr('ร้านค้าพาร์ทเนอร์ Dumri', 'Dumri Partner Store')).trim(),
              lat: Number(m.lat),
              lng: Number(m.lng),
              icon: '📍',
            }));
          setPartnerShops(validShops);
        }
      } catch {}
    };
    fetchPartnerShops();
    return () => {
      isCancelled = true;
    };
  }, []);

  const nearbyPartnerSuggestions = useMemo(() => {
    return [...partnerShops]
      .map((s) => ({
        ...s,
        distanceKm: calculateDistanceKm(pickupCoords.lat, pickupCoords.lng, s.lat, s.lng),
      }))
      .filter(
        (s) =>
          !recentServicePlaces.some(
            (r) =>
              r.name.trim().toLowerCase() === s.name.trim().toLowerCase() ||
              calculateDistanceKm(r.lat, r.lng, s.lat, s.lng) < 0.08
          )
      )
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, Math.max(0, 5 - Math.min(3, recentServicePlaces.length)));
  }, [partnerShops, pickupCoords.lat, pickupCoords.lng, recentServicePlaces]);

  const liveParcelCfg = useMemo(() => {
    const s = PlatformSettingsService.getSettingsSync();
    return {
      freeWeightKg: Number.isFinite(Number(s.parcel_free_weight_kg))
        ? Math.max(0, Math.min(200, Number(s.parcel_free_weight_kg)))
        : 20,
      overweightPerKg: Number.isFinite(Number(s.parcel_overweight_per_kg))
        ? Math.max(0, Math.round(Number(s.parcel_overweight_per_kg)))
        : 5,
    };
  }, [settingsVersion]);
  const parcelWeightSurchargePreview =
    parcelWeightKg > liveParcelCfg.freeWeightKg
      ? Math.ceil(parcelWeightKg - liveParcelCfg.freeWeightKg) * liveParcelCfg.overweightPerKg
      : 0;

  const vehicleOptions = useMemo(
    () => getServiceVehicleOptions(isParcel ? 'parcel' : 'ride'),
    [settingsVersion, isParcel]
  );
  const bikeOption = vehicleOptions.find((v) => v.id === 'bike') || vehicleOptions[0];
  const carOption = vehicleOptions.find((v) => v.id === 'car') || vehicleOptions[1];

  const bikeFare = useMemo(
    () =>
      calculateRideFare(
        effectiveDistanceKm,
        'bike',
        isParcel ? parcelWeightKg : 0,
        isParcel ? 'parcel' : 'ride'
      ),
    [effectiveDistanceKm, settingsVersion, isParcel, parcelWeightKg]
  );
  const carFare = useMemo(
    () =>
      calculateRideFare(
        effectiveDistanceKm,
        'car',
        isParcel ? parcelWeightKg : 0,
        isParcel ? 'parcel' : 'ride'
      ),
    [effectiveDistanceKm, settingsVersion, isParcel, parcelWeightKg]
  );

  const fare = selectedVehicle === 'car' ? carFare : bikeFare;
  const effectiveDurationMin = roadDurationMin !== null ? roadDurationMin : fare.durationMinutes;

  const [isPhoneQrProbation, setIsPhoneQrProbation] = useState(false);

  useEffect(() => {
    let active = true;
    const customerPhone = profile?.phone?.trim();
    if (!customerPhone) {
      setIsPhoneQrProbation(false);
      return;
    }
    PlatformSecurityGuard.isPhoneCashRestricted(customerPhone)
      .then((restricted) => {
        if (active) setIsPhoneQrProbation(Boolean(restricted));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [profile?.phone]);

  // Rule #25: Passenger ride-hailing (!isParcel) has NO cash limit; ฿500 cap applies ONLY to Parcel & Food delivery.
  // v7.41: QR-only probation (banned_phones.cash_restricted) applies to BOTH Ride and Parcel (enforced server-side too).
  const isCashOverLimit = isParcel && hasSelectedDestination && fare.totalAmountToPay > 500;
  const isCashProbationLocked = isPhoneQrProbation;
  const isCashDisabled = isCashOverLimit || isCashProbationLocked;

  useEffect(() => {
    if (isCashDisabled && paymentMethod === 'cash') {
      setPaymentMethod('promptpay');
    }
  }, [isCashDisabled, paymentMethod]);

  useEffect(() => {
    let alive = true;
    if (!profile?.id) {
      setRideCoinBalance(0);
      return;
    }
    DumriCoinService.getCoinSummary(Number(profile.id))
      .then((s) => {
        if (!alive) return;
        const bal = Math.max(0, Math.floor(Number(s.coins) || 0));
        const maxPer = Math.max(1, Math.min(5, Math.floor(Number(s.maxCoinsPerOrder) || MAX_COINS_PER_ORDER)));
        setRideCoinBalance(bal);
        setRideCoinCap(Math.max(0, Number(s.maxRedemptionBahtPerCoin) || 0));
        setRideCoinMaxPerOrder(maxPer);
        setRideCoinMinRedeem(Math.max(0, Number(s.minOrderAmountForRedeem) || 0));
        setRideCoinMonthlyRemaining(s.monthlyBudgetRemainingThb ?? null);
        if (bal > 0) setRideCoinCount(Math.min(maxPer, bal));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [profile?.id]);

  const maxRideCoinsUsable = Math.max(0, Math.min(rideCoinMaxPerOrder, rideCoinBalance));
  const safeRideCoinCount = Math.max(1, Math.min(rideCoinCount, Math.max(1, maxRideCoinsUsable)));
  const rideCoinBelowMin = rideCoinMinRedeem > 0 && fare.totalAmountToPay < rideCoinMinRedeem;
  const rideCoinBudgetFull = rideCoinMonthlyRemaining != null && rideCoinMonthlyRemaining <= 0;
  const rideCoinEligible = (isCashDisabled ? 'promptpay' : paymentMethod) === 'promptpay';
  const rideCoinActive =
    useRideCoin &&
    rideCoinEligible &&
    maxRideCoinsUsable > 0 &&
    rideCoinCap > 0 &&
    !rideCoinBelowMin &&
    !rideCoinBudgetFull;
  const rideCoinOpts = {
    maxCoinsPerOrder: rideCoinMaxPerOrder,
    minOrderAmountForRedeem: rideCoinMinRedeem,
    monthlyBudgetRemainingThb: rideCoinMonthlyRemaining,
  };
  const rideCoinDiscount = rideCoinActive
    ? Number(previewCoinDiscount(safeRideCoinCount, rideCoinCap, fare.totalAmountToPay, rideCoinOpts).toFixed(2))
    : 0;
  const netRideTotalToPay = Number(Math.max(1, fare.totalAmountToPay - rideCoinDiscount).toFixed(2));

  const postToMap = useCallback((msg: any) => {
    try {
      if (mapIframeRef.current?.postMessage) {
        mapIframeRef.current.postMessage(msg);
      } else if (mapIframeRef.current?.contentWindow) {
        mapIframeRef.current.contentWindow.postMessage(msg, '*');
      }
    } catch {}
  }, []);

  // Proactive shortest road route fetch in React to keep fare & ETA exact
  useEffect(() => {
    if (!destCoords) {
      setRoadDistanceKm(null);
      setRoadDurationMin(null);
      return;
    }
    let isCancelled = false;
    const fetchRealRoadRoute = async () => {
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${pickupCoords.lng},${pickupCoords.lat};${destCoords.lng},${destCoords.lat}?overview=false&alternatives=true`;
        const res = await fetch(url);
        const data = await res.json();
        if (!isCancelled && data && data.routes && data.routes.length > 0) {
          let shortest = data.routes[0];
          for (let i = 1; i < data.routes.length; i++) {
            if (data.routes[i].distance < shortest.distance) {
              shortest = data.routes[i];
            }
          }
          const distKm = Number((shortest.distance / 1000).toFixed(1));
          const durMin = Math.max(1, Math.ceil(shortest.duration / 60));
          setRoadDistanceKm(distKm);
          setRoadDurationMin(durMin);
        }
      } catch {}
    };
    fetchRealRoadRoute();
    return () => {
      isCancelled = true;
    };
  }, [pickupCoords.lat, pickupCoords.lng, destCoords?.lat, destCoords?.lng]);

  const syncMapState = useCallback(
    (targetStep?: FlowStep, targetPin?: 'pickup' | 'destination') => {
      const step = targetStep ?? flowStep;
      const pin = targetPin ?? pickerTarget;
      const viewMode = step === 'map_picker' ? 'picker' : 'route';
      const center =
        pin === 'pickup'
          ? pickupCoords
          : destCoords || pickupCoords;

      postToMap({
        type: 'DUMRI_HOST_UPDATE_SHOPS',
        shops: partnerShops,
      });
      postToMap({
        type: 'DUMRI_HOST_UPDATE_PICKUP',
        lat: pickupCoords.lat,
        lng: pickupCoords.lng,
        label: pickupText,
        fitRoute: false,
      });
      if (destCoords) {
        postToMap({
          type: 'DUMRI_HOST_UPDATE_DEST',
          lat: destCoords.lat,
          lng: destCoords.lng,
          label: customDestName,
          fitRoute: viewMode === 'route',
        });
      }
      postToMap({
        type: 'DUMRI_HOST_SET_VIEW_MODE',
        viewMode,
        target: pin,
        centerLat: center.lat,
        centerLng: center.lng,
      });
      setTimeout(() => {
        postToMap({ type: 'DUMRI_HOST_RESIZE_MAP' });
      }, 140);
    },
    [flowStep, pickerTarget, pickupCoords, destCoords, partnerShops, pickupText, customDestName, postToMap]
  );

  // Sync persistent WebView when switching between map_picker and confirm
  useEffect(() => {
    if ((flowStep === 'map_picker' || flowStep === 'confirm') && isMapReadyRef.current) {
      syncMapState(flowStep, pickerTarget);
    }
  }, [flowStep, pickerTarget]);

  const openMapPicker = useCallback(
    (target: 'pickup' | 'destination') => {
      prevFlowStepRef.current = flowStep;
      setPickerTarget(target);
      const center = target === 'pickup' ? pickupCoords : destCoords || pickupCoords;
      setIsPickerResolving(true);
      setPickerResolved({
        lat: center.lat,
        lng: center.lng,
        name:
          target === 'pickup'
            ? pickupText || tr('กำลังอ่านตำแหน่ง...', 'Reading location...')
            : customDestName || tr('กำลังอ่านตำแหน่ง...', 'Reading location...'),
        sub: tr('เลื่อนแผนที่เพื่อปักหมุดให้ตรงจุด', 'Drag map to adjust pin'),
        distKm: Number(calculateDistanceKm(deviceGps.lat, deviceGps.lng, center.lat, center.lng).toFixed(1)),
        nearby: [],
      });
      setFlowStep('map_picker');
    },
    [flowStep, pickupCoords, destCoords, pickupText, customDestName, deviceGps.lat, deviceGps.lng, tr]
  );

  const openHubSearch = useCallback((target: 'pickup' | 'destination') => {
    setHubEditTarget(target);
    setHubSearchQuery('');
    setHubSearchResults([]);
    setIsHubSearching(false);
    setFlowStep('hub');
  }, []);

  const recenterToDeviceGps = useCallback(
    async (panPickerOnly?: boolean) => {
      const refreshed = await refreshGps(true).catch(() => null);
      const targetLat = refreshed?.coords?.lat ?? deviceGps.lat;
      const targetLng = refreshed?.coords?.lng ?? deviceGps.lng;
      const targetLabel =
        refreshed?.locationName && !refreshed.locationName.includes('กำลัง')
          ? refreshed.locationName
          : userGpsName && !userGpsName.includes('กำลัง')
          ? userGpsName
          : tr('พิกัด GPS เครื่องของคุณ', 'Your device GPS location');

      if (refreshed?.coords) {
        setDeviceGps({
          lat: refreshed.coords.lat,
          lng: refreshed.coords.lng,
          heading: 0,
          accuracy: refreshed.accuracy ?? null,
          updatedAt: new Date().toLocaleTimeString(language === 'en' ? 'en-US' : 'th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }),
        });
      }

      if (panPickerOnly) {
        postToMap({ type: 'DUMRI_HOST_PAN_PICKER', lat: targetLat, lng: targetLng });
        return;
      }

      setCustomPickupCoords(null);
      setPickupText(targetLabel);
      postToMap({
        type: 'DUMRI_HOST_UPDATE_PICKUP',
        lat: targetLat,
        lng: targetLng,
        label: targetLabel,
        fitRoute: flowStep === 'confirm' && hasSelectedDestination,
      });
    },
    [deviceGps.lat, deviceGps.lng, userGpsName, refreshGps, language, tr, postToMap, flowStep, hasSelectedDestination]
  );

  const handleHubSearchChange = useCallback(
    (text: string) => {
      setHubSearchQuery(text);
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      const trimmed = text.trim();
      if (!trimmed) {
        searchSeqRef.current += 1;
        setHubSearchResults([]);
        setIsHubSearching(false);
        return;
      }
      const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]+\s*(-?\d+(?:\.\d+)?)$/);
      if (coordMatch) {
        const pLat = parseFloat(coordMatch[1]);
        const pLng = parseFloat(coordMatch[2]);
        if (Number.isFinite(pLat) && Number.isFinite(pLng) && Math.abs(pLat) <= 90 && Math.abs(pLng) <= 180) {
          searchSeqRef.current += 1;
          setIsHubSearching(false);
          setHubSearchResults([
            {
              name: `${pLat.toFixed(5)}, ${pLng.toFixed(5)}`,
              address: tr('พิกัดที่ระบุตรง (แตะเพื่อเลือก)', 'Exact coordinates (tap to select)'),
              lat: pLat,
              lng: pLng,
              distanceKm: calculateDistanceKm(pickupCoords.lat, pickupCoords.lng, pLat, pLng),
              source: 'ordered',
              matchKind: 'exact',
              similarityScore: 1,
              icon: '📍',
            },
          ]);
          return;
        }
      }

      const seq = ++searchSeqRef.current;
      setIsHubSearching(true);
      const anchor = hubEditTarget === 'pickup' ? pickupCoords : destCoords || pickupCoords;
      searchDebounceRef.current = setTimeout(async () => {
        try {
          const resp = await searchNearbyPlaces({
            query: trimmed,
            refLat: anchor.lat,
            refLng: anchor.lng,
            orderedPlaces: partnerShops.map((s) => ({
              name: s.name,
              address: s.sub,
              lat: s.lat,
              lng: s.lng,
            })),
            maxRadiusKm: 35,
            limit: 12,
          });
          if (searchSeqRef.current === seq) {
            setHubSearchResults(resp.results || []);
          }
        } catch {
          if (searchSeqRef.current === seq) {
            setHubSearchResults([]);
          }
        } finally {
          if (searchSeqRef.current === seq) {
            setIsHubSearching(false);
          }
        }
      }, 220);
    },
    [destCoords, hubEditTarget, partnerShops, pickupCoords, tr]
  );

  const handleSelectHubPlace = useCallback(
    (item: { name: string; address?: string; lat: number; lng: number }) => {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
      rememberServicePlace(item);
      setHubSearchQuery('');
      setHubSearchResults([]);

      if (hubEditTarget === 'pickup') {
        setCustomPickupCoords({ lat: item.lat, lng: item.lng });
        setPickupText(item.name);
        if (hasSelectedDestination) {
          setHubEditTarget('destination');
          setFlowStep('confirm');
        } else {
          setHubEditTarget('destination');
        }
      } else {
        setCustomDestCoords({ lat: item.lat, lng: item.lng });
        setCustomDestName(item.name);
        setFlowStep('confirm');
      }
    },
    [hubEditTarget, hasSelectedDestination, rememberServicePlace]
  );

  const handleConfirmPickerPin = useCallback(() => {
    const cleanName =
      pickerResolved.name && !pickerResolved.name.includes('กำลัง')
        ? pickerResolved.name
        : `${pickerResolved.lat.toFixed(5)}, ${pickerResolved.lng.toFixed(5)}`;

    rememberServicePlace({
      name: cleanName,
      address: pickerResolved.sub || '',
      lat: pickerResolved.lat,
      lng: pickerResolved.lng,
    });

    if (pickerTarget === 'pickup') {
      setCustomPickupCoords({ lat: pickerResolved.lat, lng: pickerResolved.lng });
      setPickupText(cleanName);
      if (hasSelectedDestination) {
        setFlowStep('confirm');
      } else {
        setHubEditTarget('destination');
        setFlowStep('hub');
      }
    } else {
      setCustomDestCoords({ lat: pickerResolved.lat, lng: pickerResolved.lng });
      setCustomDestName(cleanName);
      setFlowStep('confirm');
    }
  }, [pickerResolved, pickerTarget, hasSelectedDestination, rememberServicePlace]);

  // Listen to WebView messages (both Google Maps JS & Leaflet fallback)
  const handleRideMapData = useCallback(
    (data: any) => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'DUMRI_MAP_READY') {
        isMapReadyRef.current = true;
        syncMapState(flowStep, pickerTarget);
        return;
      }
      if (data.type === 'DUMRI_PICKER_RESOLVED') {
        const lat = Number(data.lat);
        const lng = Number(data.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          setIsPickerResolving(false);
          setPickerResolved({
            lat,
            lng,
            name: String(data.name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`),
            sub: String(data.sub || ''),
            distKm: Number.isFinite(Number(data.distKm)) ? Number(data.distKm) : 0,
            nearby: Array.isArray(data.nearby) ? data.nearby.slice(0, 4) : [],
          });
        }
        return;
      }
      if (data.type === 'DUMRI_MAP_PILL_TAP') {
        if (data.target === 'pickup' || data.target === 'destination') {
          openMapPicker(data.target);
        }
        return;
      }
      if (data.type === 'DUMRI_GMAPS_AUTH_FAILED') {
        setGmapsFallbackForced(true);
        return;
      }
      if (data.type === 'DUMRI_OSRM_SHORTEST_ROUTE') {
        if (typeof data.distanceKm === 'number' && data.distanceKm > 0) {
          setRoadDistanceKm(Number(data.distanceKm.toFixed(1)));
        }
        if (typeof data.durationMin === 'number' && data.durationMin > 0) {
          setRoadDurationMin(Math.max(1, Math.round(data.durationMin)));
        }
        return;
      }
      if (data.type === 'DUMRI_IFRAME_REAL_GPS') {
        const { lat, lng, heading, accuracy } = data;
        if (typeof lat === 'number' && typeof lng === 'number') {
          if (lastAppliedGpsRef.current) {
            const dLat = Math.abs(lat - lastAppliedGpsRef.current.lat);
            const dLng = Math.abs(lng - lastAppliedGpsRef.current.lng);
            if (dLat < 0.00012 && dLng < 0.00012) return;
          }
          lastAppliedGpsRef.current = { lat, lng };
          setDeviceGps({
            lat,
            lng,
            heading: typeof heading === 'number' && !isNaN(heading) ? heading : 0,
            accuracy: typeof accuracy === 'number' ? Math.round(accuracy) : null,
            updatedAt: new Date().toLocaleTimeString(language === 'en' ? 'en-US' : 'th-TH', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          });
        }
      }
    },
    [flowStep, pickerTarget, syncMapState, openMapPicker, language]
  );

  // Sync pickup/dest/shops to mounted WebView without reloading
  useEffect(() => {
    if (!isMapReadyRef.current) return;
    postToMap({
      type: 'DUMRI_HOST_UPDATE_PICKUP',
      lat: pickupCoords.lat,
      lng: pickupCoords.lng,
      label: pickupText,
      fitRoute: false,
    });
  }, [pickupCoords.lat, pickupCoords.lng, pickupText, postToMap]);

  useEffect(() => {
    if (!isMapReadyRef.current || !destCoords) return;
    postToMap({
      type: 'DUMRI_HOST_UPDATE_DEST',
      lat: destCoords.lat,
      lng: destCoords.lng,
      label: customDestName,
      fitRoute: flowStep === 'confirm',
    });
  }, [destCoords?.lat, destCoords?.lng, customDestName, flowStep, postToMap]);

  useEffect(() => {
    if (!isMapReadyRef.current || partnerShops.length === 0) return;
    postToMap({
      type: 'DUMRI_HOST_UPDATE_SHOPS',
      shops: partnerShops,
    });
  }, [partnerShops, postToMap]);

  const initialPickupLatRef = useRef(Number(pickupCoords.lat) || LAUNCH_HUB_COORDINATES.siThat.lat);
  const initialPickupLngRef = useRef(Number(pickupCoords.lng) || LAUNCH_HUB_COORDINATES.siThat.lng);
  const googleMapsApiKey = getGoogleMapsApiKey();
  const [gmapsFallbackForced, setGmapsFallbackForced] = useState(false);
  const useNativeGoogleMaps = Boolean(googleMapsApiKey && !gmapsFallbackForced);

  // Clean dual-mode Leaflet + Google Thai Tiles fallback HTML (mirrors googleMapsRideHtml.ts 1:1)
  const googleRideMapHtml = useMemo(() => {
    if (useNativeGoogleMaps) {
      return buildNativeGoogleRideMapHtml({
        initialLat: Number(initialPickupLatRef.current) || LAUNCH_HUB_COORDINATES.siThat.lat,
        initialLng: Number(initialPickupLngRef.current) || LAUNCH_HUB_COORDINATES.siThat.lng,
        apiKey: googleMapsApiKey,
      });
    }
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map {
      width: 100%; height: 100%;
      background: #F1F5F9;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      touch-action: none;
      -webkit-user-select: none;
      user-select: none;
    }
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.55; }

    .center-picker-pin {
      position: fixed;
      left: 50%;
      top: 50%;
      z-index: 900;
      pointer-events: none;
      transform: translate(-50%, -100%);
      display: flex;
      flex-direction: column;
      align-items: center;
      transition: transform 0.14s ease-out;
    }
    .center-picker-pin.hidden { display: none; }
    .center-picker-pin.dragging { transform: translate(-50%, calc(-100% - 10px)); }
    .center-pin-shadow {
      width: 14px; height: 5px; border-radius: 50%;
      background: rgba(15, 23, 42, 0.28); margin-top: -3px;
      transition: transform 0.14s ease-out, opacity 0.14s ease-out;
    }
    .center-picker-pin.dragging .center-pin-shadow { transform: scale(0.65); opacity: 0.45; }

    .live-blue-gps-dot {
      position: relative; width: 28px; height: 28px;
      transform: translate(-50%, -50%);
      display: flex; align-items: center; justify-content: center;
      pointer-events: none;
    }
    .live-blue-gps-halo {
      position: absolute; width: 28px; height: 28px; border-radius: 50%;
      background: rgba(37, 99, 235, 0.22);
    }
    .live-blue-gps-core {
      width: 13px; height: 13px; border-radius: 50%;
      background: #2563EB; border: 2.5px solid #FFFFFF;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.45); z-index: 2;
    }

    .picker-poi-chip {
      position: relative; display: inline-flex; align-items: center; gap: 4px;
      transform: translate(-11px, -50%); cursor: pointer; user-select: none;
    }
    .picker-poi-dot {
      width: 22px; height: 22px; border-radius: 50%;
      background: #1E293B; border: 2px solid #FACC15;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.28); flex-shrink: 0;
    }
    .picker-poi-inner { width: 6px; height: 6px; border-radius: 50%; background: #FACC15; }
    .picker-poi-label {
      background: rgba(255, 255, 255, 0.96); color: #0F172A;
      font-size: 10.5px; font-weight: 800; padding: 2px 7px; border-radius: 10px;
      box-shadow: 0 1px 5px rgba(15, 23, 42, 0.16);
      border: 1px solid rgba(15, 23, 42, 0.08);
      max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }

    .route-pin-wrap {
      position: relative; display: inline-flex; align-items: center;
      transform: translate(-15px, -100%); width: max-content;
      cursor: pointer; user-select: none;
    }
    .route-pin-svg { flex-shrink: 0; filter: drop-shadow(0 3px 6px rgba(15, 23, 42, 0.28)); }
    .callout-card {
      background: #FFFFFF; border-radius: 14px;
      padding: 4px 9px; margin-left: 4px; margin-bottom: 10px;
      box-shadow: 0 3px 12px rgba(15, 23, 42, 0.16);
      border: 1px solid #E2E8F0;
      display: inline-flex; align-items: center; gap: 4px;
      max-width: min(172px, 46vw);
    }
    .callout-title {
      font-size: 11px; font-weight: 800; color: #0F172A;
      max-width: 132px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .callout-chev { font-size: 12px; font-weight: 900; color: #64748B; flex-shrink: 0; }
  </style>
</head>
<body>
  <div id="map"></div>

  <div id="center-picker-pin" class="center-picker-pin hidden">
    <svg id="center-pin-svg" width="38" height="48" viewBox="0 0 38 48" fill="none">
      <path d="M19 2C9.61 2 2 9.61 2 19C2 31.25 19 46 19 46C19 46 36 31.25 36 19C36 9.61 28.39 2 19 2Z" fill="#EF4444" stroke="#FFFFFF" stroke-width="2.5"/>
      <circle cx="19" cy="19" r="6.5" fill="#FFFFFF"/>
    </svg>
    <div class="center-pin-shadow"></div>
  </div>

  <script>
    function escapeHtml(val) {
      return String(val == null ? '' : val)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function sendRideMsg(payload) {
      try { if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(JSON.stringify(payload)); } catch(e) {}
      try { if (window.parent && window.parent.postMessage) window.parent.postMessage(payload, '*'); } catch(e) {}
    }
    function haversineMeters(lat1, lng1, lat2, lng2) {
      var R = 6371000;
      var dLat = ((lat2 - lat1) * Math.PI) / 180;
      var dLng = ((lng2 - lng1) * Math.PI) / 180;
      var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
      return R * 2 * Math.atan2(Math.sqrt(Math.min(1, Math.max(0, a))), Math.sqrt(Math.max(0, 1 - Math.min(1, a))));
    }
    function formatCoords(lat, lng) { return Number(lat).toFixed(5) + ', ' + Number(lng).toFixed(5); }
    function fetchJsonTimeout(url, ms) {
      return new Promise(function(resolve) {
        var settled = false;
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var t = setTimeout(function() {
          if (!settled) { settled = true; if (ctrl) { try { ctrl.abort(); } catch(e) {} } resolve(null); }
        }, ms || 3000);
        fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
          .then(function(r) { return r.ok ? r.json() : null; })
          .then(function(d) { if (!settled) { settled = true; clearTimeout(t); resolve(d); } })
          .catch(function() { if (!settled) { settled = true; clearTimeout(t); resolve(null); } });
      });
    }

    var viewMode = 'route';
    var pickerTarget = 'destination';
    var pickup = [${Number(initialPickupLatRef.current) || 16.9688}, ${Number(initialPickupLngRef.current) || 103.2185}];
    var realDeviceRider = pickup.slice();
    var dest = null;
    var pickupLabel = 'ตำแหน่งปัจจุบัน';
    var destLabel = '';
    var partnerShops = [];
    var pickerResolveTimer = null;
    var pickerResolveSeq = 0;

    var map = L.map('map', { zoomControl: false, minZoom: 4, maxZoom: 20 }).setView(pickup, 16);
    L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=th', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps'
    }).addTo(map);

    var routeLayerGroup = L.layerGroup().addTo(map);
    var pickerPoiLayerGroup = L.layerGroup().addTo(map);
    var liveGpsMarker = null;

    function updateCenterPinVisual() {
      var pinEl = document.getElementById('center-picker-pin');
      var svgEl = document.getElementById('center-pin-svg');
      if (!pinEl || !svgEl) return;
      pinEl.classList.toggle('hidden', viewMode !== 'picker');
      var path = svgEl.querySelector('path');
      if (path) path.setAttribute('fill', pickerTarget === 'pickup' ? '#2563EB' : '#EF4444');
    }

    function renderLiveGpsDot() {
      if (viewMode !== 'picker') {
        if (liveGpsMarker) { try { map.removeLayer(liveGpsMarker); } catch(e) {} liveGpsMarker = null; }
        return;
      }
      var html = '<div class="live-blue-gps-dot"><div class="live-blue-gps-halo"></div><div class="live-blue-gps-core"></div></div>';
      if (!liveGpsMarker) {
        liveGpsMarker = L.marker(realDeviceRider, {
          interactive: false,
          icon: L.divIcon({ className: '', html: html, iconSize: [1, 1] }),
          zIndexOffset: 700
        }).addTo(map);
      } else {
        liveGpsMarker.setLatLng(realDeviceRider);
      }
    }

    function buildRoutePinHtml(labelText, color) {
      var disp = String(labelText || '').trim() || (color === '#2563EB' ? 'จุดรับ' : 'จุดส่ง');
      if (disp.length > 26) disp = disp.substring(0, 24) + '...';
      return '<div class="route-pin-wrap">' +
        '<svg class="route-pin-svg" width="30" height="38" viewBox="0 0 38 48" fill="none">' +
          '<path d="M19 2C9.61 2 2 9.61 2 19C2 31.25 19 46 19 46C19 46 36 31.25 36 19C36 9.61 28.39 2 19 2Z" fill="' + color + '" stroke="#FFFFFF" stroke-width="2.5"/>' +
          '<circle cx="19" cy="19" r="6" fill="#FFFFFF"/>' +
        '</svg>' +
        '<div class="callout-card">' +
          '<span class="callout-title">' + escapeHtml(disp) + '</span>' +
          '<span class="callout-chev">›</span>' +
        '</div>' +
      '</div>';
    }

    function fitRouteBounds() {
      if (!pickup || !dest) return;
      try {
        map.fitBounds(L.latLngBounds([pickup, dest]), { padding: [48, 48], maxZoom: 17 });
      } catch(e) {}
    }

    function renderRouteVisuals(shouldFit) {
      routeLayerGroup.clearLayers();
      if (viewMode !== 'route') return;

      var pMarker = L.marker(pickup, {
        icon: L.divIcon({ className: '', html: buildRoutePinHtml(pickupLabel, '#2563EB'), iconSize: [1, 1] }),
        zIndexOffset: 820
      }).addTo(routeLayerGroup);
      pMarker.on('click', function() { sendRideMsg({ type: 'DUMRI_MAP_PILL_TAP', target: 'pickup' }); });

      if (dest) {
        var dMarker = L.marker(dest, {
          icon: L.divIcon({ className: '', html: buildRoutePinHtml(destLabel, '#EF4444'), iconSize: [1, 1] }),
          zIndexOffset: 860
        }).addTo(routeLayerGroup);
        dMarker.on('click', function() { sendRideMsg({ type: 'DUMRI_MAP_PILL_TAP', target: 'destination' }); });

        var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' +
          pickup[1] + ',' + pickup[0] + ';' + dest[1] + ',' + dest[0] +
          '?overview=full&geometries=geojson&alternatives=true';
        fetch(osrmUrl).then(function(r) { return r.json(); }).then(function(data) {
          if (viewMode !== 'route') return;
          if (data && data.routes && data.routes.length > 0) {
            var shortest = data.routes[0];
            for (var i = 1; i < data.routes.length; i++) {
              if (data.routes[i].distance < shortest.distance) shortest = data.routes[i];
            }
            var coords = shortest.geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
            L.polyline(coords, { color: '#B45309', weight: 8.5, opacity: 0.88, lineJoin: 'round', lineCap: 'round' }).addTo(routeLayerGroup);
            L.polyline(coords, { color: '#FACC15', weight: 5, opacity: 1, lineJoin: 'round', lineCap: 'round' }).addTo(routeLayerGroup);
            sendRideMsg({
              type: 'DUMRI_OSRM_SHORTEST_ROUTE',
              distanceKm: Number((shortest.distance / 1000).toFixed(1)),
              durationMin: Math.max(1, Math.ceil(shortest.duration / 60))
            });
          }
          if (shouldFit) fitRouteBounds();
        }).catch(function() { if (shouldFit) fitRouteBounds(); });
      }
    }

    function renderPickerPois(list) {
      pickerPoiLayerGroup.clearLayers();
      if (viewMode !== 'picker') return;
      (list || []).slice(0, 4).forEach(function(item) {
        if (!item || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
        var html = '<div class="picker-poi-chip">' +
          '<div class="picker-poi-dot"><div class="picker-poi-inner"></div></div>' +
          '<span class="picker-poi-label">' + escapeHtml(item.name) + '</span>' +
        '</div>';
        var m = L.marker([item.lat, item.lng], {
          icon: L.divIcon({ className: '', html: html, iconSize: [1, 1] }),
          zIndexOffset: 750
        }).addTo(pickerPoiLayerGroup);
        m.on('click', function() { map.panTo([item.lat, item.lng]); });
      });
    }

    function isNoiseName(n) {
      var s = String(n || '').trim();
      return !s || s.length < 2 || /^(atm|เอทีเอ็ม|ตู้เอทีเอ็ม|thailand|ประเทศไทย|unnamed road)$/i.test(s);
    }

    function resolveCenterForPicker() {
      if (viewMode !== 'picker') return;
      var c = map.getCenter();
      if (!c) return;
      var cLat = c.lat, cLng = c.lng;
      var mySeq = ++pickerResolveSeq;

      var localNearby = [];
      (partnerShops || []).forEach(function(s) {
        if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return;
        var d = haversineMeters(cLat, cLng, s.lat, s.lng);
        if (d <= 250) localNearby.push({ name: s.name, sub: s.sub || 'ร้านค้า DUMRI', lat: s.lat, lng: s.lng, dist: d });
      });

      var delta = 0.0018;
      var ext = (cLng - delta) + ',' + (cLat - delta) + ',' + (cLng + delta) + ',' + (cLat + delta);
      var arcUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?category=POI&location=' +
        cLng + ',' + cLat + '&searchExtent=' + ext + '&outFields=PlaceName,Place_addr,Type&maxLocations=10&f=json&langCode=th';
      var nomUrl = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + cLat + '&lon=' + cLng + '&zoom=18&namedetails=1&addressdetails=1&accept-language=th';
      var phoUrl = 'https://photon.komoot.io/reverse?lat=' + cLat + '&lon=' + cLng + '&limit=5';

      Promise.all([fetchJsonTimeout(arcUrl, 2800), fetchJsonTimeout(nomUrl, 2800), fetchJsonTimeout(phoUrl, 2800)])
        .then(function(res) {
          if (mySeq !== pickerResolveSeq || viewMode !== 'picker') return;
          var merged = localNearby.slice();
          var arc = res[0], nom = res[1], pho = res[2];
          var addrFallback = '';

          if (arc && Array.isArray(arc.candidates)) {
            arc.candidates.forEach(function(cand) {
              if (!cand || !cand.location || !cand.attributes) return;
              var nm = String(cand.attributes.PlaceName || '').trim();
              if (isNoiseName(nm)) return;
              var d = haversineMeters(cLat, cLng, cand.location.y, cand.location.x);
              if (d <= 220 && !merged.some(function(ex) { return ex.name === nm; })) {
                merged.push({ name: nm, sub: String(cand.attributes.Place_addr || ''), lat: cand.location.y, lng: cand.location.x, dist: d });
              }
            });
          }
          if (nom && !nom.error) {
            var a = nom.address || {};
            addrFallback = [a.road, a.suburb || a.village || a.neighbourhood, a.county || a.city_district || a.town, a.state || a.province].filter(Boolean).join(', ');
            var nd = nom.namedetails || {};
            var nName = String(nd['name:th'] || nom.name || '').trim();
            if (!isNoiseName(nName) && !merged.some(function(ex) { return ex.name === nName; })) {
              merged.push({ name: nName, sub: addrFallback, lat: cLat, lng: cLng, dist: 12 });
            }
          }
          if (pho && Array.isArray(pho.features)) {
            pho.features.forEach(function(f) {
              var p = f && f.properties ? f.properties : {};
              var g = f && f.geometry && Array.isArray(f.geometry.coordinates) ? f.geometry.coordinates : null;
              if (!g || isNoiseName(p.name)) return;
              var d = haversineMeters(cLat, cLng, g[1], g[0]);
              if (d <= 150 && !merged.some(function(ex) { return ex.name === p.name; })) {
                merged.push({ name: String(p.name).trim(), sub: [p.street, p.district, p.city].filter(Boolean).join(', '), lat: g[1], lng: g[0], dist: d });
              }
            });
          }

          merged.sort(function(a, b) { return a.dist - b.dist; });
          var primary = merged[0];
          var distKm = Number((haversineMeters(realDeviceRider[0], realDeviceRider[1], cLat, cLng) / 1000).toFixed(1));
          var cleanNearby = merged.slice(0, 4).map(function(it) {
            return {
              name: it.name,
              sub: it.sub || addrFallback || '',
              lat: it.lat,
              lng: it.lng,
              distKm: Number((haversineMeters(realDeviceRider[0], realDeviceRider[1], it.lat, it.lng) / 1000).toFixed(1))
            };
          });
          renderPickerPois(cleanNearby);
          sendRideMsg({
            type: 'DUMRI_PICKER_RESOLVED',
            target: pickerTarget,
            lat: cLat,
            lng: cLng,
            name: primary ? primary.name : (addrFallback ? addrFallback.split(',')[0] : formatCoords(cLat, cLng)),
            sub: (primary && primary.sub) || addrFallback || formatCoords(cLat, cLng),
            distKm: distKm,
            nearby: cleanNearby
          });
        });
    }

    function applyViewMode(nextMode, nextTarget, centerLat, centerLng) {
      viewMode = nextMode === 'picker' ? 'picker' : 'route';
      if (nextTarget === 'pickup' || nextTarget === 'destination') pickerTarget = nextTarget;
      updateCenterPinVisual();
      if (viewMode === 'picker') {
        routeLayerGroup.clearLayers();
        renderLiveGpsDot();
        if (Number.isFinite(centerLat) && Number.isFinite(centerLng)) {
          map.setView([centerLat, centerLng], 17);
        }
        clearTimeout(pickerResolveTimer);
        pickerResolveTimer = setTimeout(resolveCenterForPicker, 180);
      } else {
        pickerPoiLayerGroup.clearLayers();
        renderLiveGpsDot();
        renderRouteVisuals(true);
      }
    }

    var pinEl = document.getElementById('center-picker-pin');
    map.on('dragstart', function() {
      if (pinEl && viewMode === 'picker') pinEl.classList.add('dragging');
    });
    map.on('moveend', function() {
      if (pinEl) pinEl.classList.remove('dragging');
      if (viewMode === 'picker') {
        clearTimeout(pickerResolveTimer);
        pickerResolveTimer = setTimeout(resolveCenterForPicker, 220);
      }
    });
    map.on('click', function(e) {
      if (viewMode === 'picker' && e && e.latlng) {
        map.panTo(e.latlng);
      }
    });

    function handleHostMessageData(d) {
      if (!d) return;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch(err) { return; } }
      if (typeof d !== 'object') return;
      if (d.type === 'DUMRI_HOST_SET_VIEW_MODE') {
        applyViewMode(d.viewMode, d.target, Number(d.centerLat), Number(d.centerLng));
      } else if (d.type === 'DUMRI_HOST_PAN_PICKER' && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng))) {
        map.panTo([Number(d.lat), Number(d.lng)]);
        if (map.getZoom() < 16) map.setZoom(17);
      } else if (d.type === 'DUMRI_HOST_FIT_ROUTE') {
        fitRouteBounds();
      } else if (d.type === 'DUMRI_HOST_RESIZE_MAP') {
        try { map.invalidateSize(); if (viewMode === 'route' && pickup && dest) fitRouteBounds(); } catch(err) {}
      } else if (d.type === 'DUMRI_HOST_UPDATE_PICKUP' && typeof d.lat === 'number') {
        pickup = [d.lat, d.lng];
        if (d.label) pickupLabel = d.label;
        if (viewMode === 'route') renderRouteVisuals(Boolean(d.fitRoute));
      } else if (d.type === 'DUMRI_HOST_UPDATE_DEST' && typeof d.lat === 'number') {
        dest = [d.lat, d.lng];
        if (d.label) destLabel = d.label;
        if (viewMode === 'route') renderRouteVisuals(Boolean(d.fitRoute));
      } else if (d.type === 'DUMRI_HOST_UPDATE_SHOPS' && Array.isArray(d.shops)) {
        partnerShops = d.shops;
      }
    }

    window.addEventListener('message', function(e) { handleHostMessageData(e.data); });
    document.addEventListener('message', function(e) { handleHostMessageData(e.data); });

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(function(pos) {
        var lat = pos.coords.latitude, lng = pos.coords.longitude;
        realDeviceRider = [lat, lng];
        renderLiveGpsDot();
        sendRideMsg({ type: 'DUMRI_IFRAME_REAL_GPS', lat: lat, lng: lng, heading: pos.coords.heading || 0, accuracy: pos.coords.accuracy || null });
      }, function() {}, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
    }

    sendRideMsg({ type: 'DUMRI_MAP_READY' });
  </script>
</body>
</html>`;
  }, [useNativeGoogleMaps, googleMapsApiKey]);

  const handlePickRideSlip = async () => {
    const picked = await pickSlipImageAsset();
    if (!picked) return;
    setRideSlipUri(picked.uri);
    setRideSlipBase64(picked.base64);
    setRideSlipExt(picked.ext);
    setRideSlipStatus(null);
  };

  /**
   * Always creates the service order FIRST via server-authoritative `fn_place_service_order`.
   * - PromptPay: starts in `pending_payment` until Edge Function `auto-verify-slip` verifies & marks paid.
   * - Cash: starts in `placed` with `rider_id = null` until a real rider accepts.
   */
  const createServerServiceOrder = async (
    effectiveMethod: 'cash' | 'promptpay'
  ): Promise<{
    orderId: number;
    orderNo: string;
    totalAmount: number;
    status: string;
    placedAt: string;
  }> => {
    if (!profile?.id) {
      throw new Error(tr('กรุณาเข้าสู่ระบบก่อนเรียกรถหรือส่งพัสดุ', 'Please sign in before booking a ride or Express delivery'));
    }
    const needsReachablePhone = !isValidThaiPhone(profile?.phone);
    const candidatePhone = needsReachablePhone ? contactPhoneInput : profile.phone;
    if (!isValidThaiPhone(candidatePhone)) {
      throw new Error(
        tr(
          'กรุณาระบุเบอร์โทรศัพท์มือถือไทยที่ติดต่อได้จริง (9–10 หลัก เช่น 0812345678)',
          'Please enter a valid 9–10 digit Thai mobile number so the rider can contact you.'
        )
      );
    }
    const normalizedPhone = normalizeThaiPhone(candidatePhone);
    if (needsReachablePhone) {
      try {
        await updateProfile({ phone: normalizedPhone });
      } catch {}
    }
    if (!destCoords || !hasSelectedDestination) {
      throw new Error(tr('กรุณาเลือกจุดส่งปลายทางก่อนดำเนินการ', 'Please select a drop-off destination first'));
    }

    if (normalizedPhone) {
      await PlatformSecurityGuard.assertCustomerNotBanned(normalizedPhone);
      if (effectiveMethod === 'cash') {
        const cashRestricted = await PlatformSecurityGuard.isPhoneCashRestricted(normalizedPhone);
        if (cashRestricted) {
          throw new Error(
            tr(
              'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้นสำหรับงานส่งของ กรุณาเลือกพร้อมเพย์ QR',
              'This phone number is restricted to PromptPay QR payment only for Express parcel orders. Please choose PromptPay QR.'
            )
          );
        }
      }
    }

    const serviceType = isParcel ? 'parcel' : 'ride';
    const cleanParcelNote = isParcel ? parcelReceiverNote.trim().slice(0, 160) : '';
    const noteDetail = [
      isParcel ? `พัสดุ ${parcelWeightKg} กก.` : '',
      cleanParcelNote ? `ผู้รับ/หมายเหตุ: ${cleanParcelNote}` : '',
    ]
      .filter(Boolean)
      .join(' • ');

    const { data: rpcData, error: rpcError } = await supabase.rpc('fn_place_service_order', {
      p_service_type: serviceType,
      p_vehicle_type: selectedVehicle === 'car' ? 'car' : 'motorcycle',
      p_pickup_lat: pickupCoords.lat,
      p_pickup_lng: pickupCoords.lng,
      p_pickup_address: pickupText,
      p_drop_lat: destCoords.lat,
      p_drop_lng: destCoords.lng,
      p_drop_address: customDestName,
      p_drop_detail: null,
      p_contact_phone: normalizedPhone || null,
      p_payment_method: effectiveMethod,
      p_distance_km: effectiveDistanceKm,
      p_parcel_weight_kg: isParcel ? parcelWeightKg : 0,
      p_shopping_items: [],
      p_note: noteDetail || null,
    });

    if (rpcError) {
      throw new Error(rpcError.message || tr('ไม่สามารถสร้างคำสั่งบริการบนฐานข้อมูลกลางได้', 'Unable to create service order on server'));
    }

    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    const serverOrderId = Number(row?.order_id || 0);
    if (!Number.isFinite(serverOrderId) || serverOrderId <= 0) {
      throw new Error(tr('ระบบไม่ได้ส่งคืนหมายเลขคำสั่งซื้อจากฐานข้อมูลกลาง', 'Order ID was not returned by server'));
    }

    return {
      orderId: serverOrderId,
      orderNo: String(row?.order_no || `DMR-${serverOrderId}`),
      totalAmount: Number(row?.total_amount ?? fare.totalAmountToPay),
      status: String(row?.status || (effectiveMethod === 'promptpay' ? 'pending_payment' : 'placed')),
      placedAt: new Date().toISOString(),
    };
  };

  const handleVerifyAndConfirmRideSlip = async () => {
    if (isVerifyingRideSlipRef.current || verifyingRideSlip || isSearchingDriver) return;
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Please sign in'),
        tr('กรุณาเข้าสู่ระบบก่อนตรวจสอบสลิปการโอนเงิน', 'Please sign in before verifying your transfer slip')
      );
      return;
    }
    if (!pendingPromptPayOrder) {
      showAlert(
        tr('ไม่พบคำสั่งซื้อ', 'Order not found'),
        tr('กรุณากดยืนยันคำสั่งซื้อใหม่', 'Please submit again to create a new order')
      );
      return;
    }
    if (!rideSlipUri) {
      showAlert(
        tr('กรุณาแนบสลิปโอนเงิน', 'Please attach slip'),
        tr('กรุณาแนบภาพสลิปโอนเงินจริงก่อนกดยืนยัน', 'Please attach a valid transfer slip image before confirming')
      );
      return;
    }

    isVerifyingRideSlipRef.current = true;
    try {
      setVerifyingRideSlip(true);
      setRideSlipStatus(null);

      const prepared = await prepareSlipPayload(rideSlipUri, rideSlipBase64);
      const ext = rideSlipExt === 'png' || prepared.ext === 'png' ? 'png' : 'jpg';
      const uploadedSlipUrl = await uploadPaymentSlip(
        profile.id,
        pendingPromptPayOrder.orderId,
        rideSlipUri,
        ext
      );

      const verifyRes = await SlipAutoVerifyService.verifyAndSubmitSlip({
        orderId: pendingPromptPayOrder.orderId,
        paymentMethod: 'promptpay',
        uploadedSlipPath: uploadedSlipUrl,
        slipContentHash: prepared.slipContentHash,
        slipBase64: prepared.base64,
        expectedAmount: pendingPromptPayOrder.totalAmount,
        placedAt: pendingPromptPayOrder.placedAt,
      });

      const isAutoApproved = verifyRes.mode === 'auto_approved';
      setRideSlipStatus({
        tone: isAutoApproved ? 'success' : 'warning',
        title: isAutoApproved
          ? tr('✅ ยืนยันสลิปกับธนาคารอัตโนมัติสำเร็จ!', '✅ Bank slip auto-verified!')
          : tr('⏳ แนบสลิปแล้ว (ส่งให้แอดมินยืนยัน)', '⏳ Slip attached (awaiting admin review)'),
        detail: verifyRes.message,
      });

      const confirmedOrder = {
        id: pendingPromptPayOrder.orderId,
        orderNo: pendingPromptPayOrder.orderNo,
        totalAmount: pendingPromptPayOrder.totalAmount,
        status: isAutoApproved ? 'placed' : 'pending_payment',
      };

      setShowPromptPayModal(false);
      setPendingPromptPayOrder(null);
      setCurrentRideOrder(confirmedOrder);
      setMatchedDriver(null);
      setBookingConfirmed(true);
      setRideSlipUri(null);
      setRideSlipBase64(null);

      router.replace({
        pathname: '/order',
        params: { id: String(confirmedOrder.id) },
      });
    } catch (err: any) {
      const errMsg =
        err?.message ||
        tr(
          'สลิปไม่ผ่านการตรวจสอบ กรุณาตรวจสอบยอดโอนและแนบสลิปฉบับจริง',
          'Slip verification failed. Please check the transfer amount and upload a genuine slip'
        );
      setRideSlipStatus({
        tone: 'error',
        title: tr('❌ สลิปไม่ผ่านการตรวจสอบ', '❌ Slip verification failed'),
        detail: errMsg,
      });
      showAlert(tr('สลิปไม่ผ่านการตรวจสอบ', 'Slip verification failed'), errMsg);
    } finally {
      isVerifyingRideSlipRef.current = false;
      setVerifyingRideSlip(false);
    }
  };

  const handleMainActionPress = async () => {
    if (isSubmittingRideRef.current) return;
    if (!isParcel && !rideEnabled) {
      showAlert(
        tr('บริการเรียกรถยังไม่เปิดให้บริการ', 'Ride service unavailable'),
        tr(
          'บริการเรียกรถรับ-ส่งผู้โดยสารกำลังอยู่ระหว่างขั้นตอนขออนุญาตจากกรมการขนส่งทางบกครับ สามารถใช้บริการส่งพัสดุ (Express) ได้ตามปกติ',
          'Passenger rides are pending Department of Land Transport (DLT) licensing. Express parcel delivery is available as usual.'
        )
      );
      return;
    }
    if (isParcel && !parcelEnabled) {
      showAlert(
        tr('ปิดให้บริการชั่วคราว', 'Temporarily Unavailable'),
        tr(
          'บริการส่งพัสดุ (Express) ปิดให้บริการชั่วคราว คุณสามารถสั่งอาหารหรือซัก-อบผ้าได้ตามปกติครับ',
          'Express parcel delivery is temporarily paused. Food delivery and Laundry are available as usual.'
        )
      );
      return;
    }
    if (!destCoords || !hasSelectedDestination) {
      openHubSearch('destination');
      return;
    }
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Please sign in'),
        tr('กรุณาเข้าสู่ระบบก่อนเรียกรถหรือส่งพัสดุ', 'Please sign in before booking a ride or Express delivery')
      );
      return;
    }

    const effectiveMethod: 'cash' | 'promptpay' =
      paymentMethod === 'promptpay' || isCashDisabled ? 'promptpay' : 'cash';

    if (effectiveMethod === 'promptpay' && paymentMethod !== 'promptpay') {
      setPaymentMethod('promptpay');
    }

    isSubmittingRideRef.current = true;
    setIsSearchingDriver(true);
    setMatchedDriver(null);

    try {
      const created = await createServerServiceOrder(effectiveMethod);

      if (effectiveMethod === 'promptpay') {
        let finalQrAmount = created.totalAmount;
        if (rideCoinActive && rideCoinDiscount > 0) {
          try {
            const coinRes = await DumriCoinService.redeemCoinsOnOrder(
              created.orderId,
              safeRideCoinCount
            );
            setRideCoinBalance(coinRes.balance_after);
            setUseRideCoin(false);
            if (Number.isFinite(Number(coinRes.new_total_amount))) {
              finalQrAmount = Number(coinRes.new_total_amount);
            }
          } catch (coinErr: any) {
            showAlert(
              tr('ใช้เหรียญดำริไม่สำเร็จ', 'Coin discount not applied'),
              tr(
                `${coinErr?.message || 'ไม่สามารถหักเหรียญได้'}\nรายการส่งของคุณยังสร้างสำเร็จตามปกติ (ไม่มีส่วนลดเหรียญ)`,
                `${coinErr?.message || 'Could not redeem coins'}\nYour order was created without coin discount.`
              )
            );
          }
        }
        setPendingPromptPayOrder({
          orderId: created.orderId,
          orderNo: created.orderNo,
          totalAmount: finalQrAmount,
          placedAt: created.placedAt,
        });
        setRideSlipUri(null);
        setRideSlipBase64(null);
        setRideSlipStatus(null);
        setShowPromptPayModal(true);
        return;
      }

      setCurrentRideOrder({
        id: created.orderId,
        orderNo: created.orderNo,
        totalAmount: created.totalAmount,
        status: created.status,
      });
      setMatchedDriver(null);
      setBookingConfirmed(true);
      router.replace({
        pathname: '/order',
        params: { id: String(created.orderId) },
      });
    } catch (err: any) {
      showAlert(
        isParcel
          ? tr('ไม่สามารถสร้างคำสั่งส่งพัสดุได้', 'Parcel booking failed')
          : tr('ไม่สามารถเรียกรถได้', 'Booking failed'),
        err?.message || tr('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 'Unable to connect to server. Please try again.')
      );
    } finally {
      isSubmittingRideRef.current = false;
      setIsSearchingDriver(false);
    }
  };

  const handleSendDriverChat = () => {
    if (currentRideOrder?.id) {
      router.push({ pathname: '/chat', params: { orderId: String(currentRideOrder.id) } });
      return;
    }
    if (!chatMessageInput.trim()) return;
    const msg = chatMessageInput.trim();
    setChatHistory((prev) => [
      ...prev,
      { sender: 'me', text: msg, time: tr('เมื่อสักครู่', 'Just now') },
    ]);
    setChatMessageInput('');
  };

  const handleBackNavigation = () => {
    if (bookingConfirmed) {
      setBookingConfirmed(false);
      setMatchedDriver(null);
      return;
    }
    if (flowStep === 'map_picker') {
      if (prevFlowStepRef.current === 'confirm' && hasSelectedDestination) {
        setFlowStep('confirm');
      } else {
        setFlowStep('hub');
      }
      return;
    }
    if (flowStep === 'confirm') {
      setFlowStep('hub');
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(customer)');
    }
  };

  const rideGuideTopic = isParcel ? 'customer_ride_parcel' : 'customer_passenger_ride';

  // Service kill-switch gates (Parcel & Ride) — show neutral loading while feature flags resolve
  if (isParcel ? parcelFlagLoading : rideFlagLoading) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.rideGateSafe}>
        <View style={styles.rideGateCard}>
          <ActivityIndicator size="large" color="#FACC15" style={{ marginBottom: 12 }} />
          <Text style={styles.rideGateBody}>
            {tr('กำลังตรวจสอบสถานะการเปิดให้บริการในพื้นที่ของคุณ...', 'Checking service availability in your area...')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (isParcel && !parcelEnabled) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.rideGateSafe}>
        <View style={styles.rideGateCard}>
          <View style={styles.rideGateBadgeBox}>
            <Text style={styles.rideGateBadge}>{tr('ปิดให้บริการชั่วคราว', 'Temporarily Unavailable')}</Text>
          </View>
          <Text style={styles.rideGateTitle}>
            {tr('บริการส่งพัสดุ (Express) ปิดให้บริการชั่วคราว', 'Express Parcel Service Temporarily Paused')}
          </Text>
          <Text style={styles.rideGateBody}>
            {parcelFlagLoading
              ? tr('กำลังตรวจสอบสถานะการเปิดให้บริการในพื้นที่ของคุณ...', 'Checking service availability in your area...')
              : tr(
                  'ขออภัยในความไม่สะดวกครับ ดำริขอปิดบริการส่งพัสดุชั่วคราว คุณยังสามารถสั่งอาหารและซัก-อบผ้าได้ตามปกติ และจะแจ้งให้ทราบทันทีเมื่อเปิดให้บริการอีกครั้ง',
                  'Sorry for the inconvenience. Express parcel delivery is temporarily paused. Food Delivery and Laundry remain available, and we will let you know as soon as parcel delivery reopens.'
                )}
          </Text>
          <TouchableOpacity
            style={{
              width: '100%',
              backgroundColor: '#FEF9C3',
              borderWidth: 1.2,
              borderColor: '#FACC15',
              borderRadius: 12,
              paddingVertical: 11,
              alignItems: 'center',
              marginBottom: 8,
            }}
            onPress={() =>
              router.push('/user-guide?app=customer&topic=customer_ride_parcel&from=inline' as any)
            }
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 13.5, color: '#854D0E', ...makeFontStyle('800') }}>
              {tr('📖 ดูคู่มือวิธีใช้งานส่งพัสดุ (Express)', '📖 View Express Parcel Visual Guide')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.rideGatePrimaryBtn}
            onPress={() => router.replace('/(customer)')}
            activeOpacity={0.85}
          >
            <Text style={styles.rideGatePrimaryBtnText}>{tr('กลับหน้าหลัก', 'Back to Home')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!isParcel && !rideEnabled) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.rideGateSafe}>
        <View style={styles.rideGateCard}>
          <View style={styles.rideGateBadgeBox}>
            <Text style={styles.rideGateBadge}>{tr('รอใบอนุญาตกรมการขนส่งทางบก (DLT)', 'Pending DLT Operating License')}</Text>
          </View>
          <Text style={styles.rideGateTitle}>
            {tr('บริการเรียกรถรับ-ส่งผู้โดยสารยังไม่เปิดให้บริการ', 'Passenger Ride Service Not Yet Available')}
          </Text>
          <Text style={styles.rideGateBody}>
            {rideFlagLoading
              ? tr('กำลังตรวจสอบสถานะการเปิดให้บริการในพื้นที่ของคุณ...', 'Checking service availability in your area...')
              : tr(
                  'เพื่อความปลอดภัยและถูกต้องตามกฎหมาย ดำริขอปิดเมนูเรียกรถชั่วคราวระหว่างดำเนินการขออนุญาตขนส่ง คุณยังสามารถสั่งอาหาร สินค้าร้านค้า ส่งพัสดุ (Express) และซัก-อบผ้าได้ครบตามปกติครับ',
                  'For regulatory compliance, passenger ride booking is temporarily paused while DLT licensing is processed. You can still use Food & Store Delivery, Express Parcel, and Laundry services as usual.'
                )}
          </Text>
          <TouchableOpacity
            style={{
              width: '100%',
              backgroundColor: '#FEF9C3',
              borderWidth: 1.2,
              borderColor: '#FACC15',
              borderRadius: 12,
              paddingVertical: 11,
              alignItems: 'center',
              marginBottom: 8,
            }}
            onPress={() =>
              router.push('/user-guide?app=customer&topic=customer_passenger_ride&from=inline' as any)
            }
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 13.5, color: '#854D0E', ...makeFontStyle('800') }}>
              {tr('📖 ดูคู่มือวิธีใช้งานเรียกรถรับ-ส่งผู้โดยสาร', '📖 View Passenger Ride Visual Guide')}
            </Text>
          </TouchableOpacity>
          {parcelEnabled && (
            <TouchableOpacity
              style={styles.rideGatePrimaryBtn}
              onPress={() => router.replace('/ride?service=parcel')}
              activeOpacity={0.85}
            >
              <Text style={styles.rideGatePrimaryBtnText}>{tr('ส่งพัสดุ (Express) แทน', 'Use Express Parcel Instead')}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.rideGateSecondaryBtn}
            onPress={() => router.replace('/(customer)')}
            activeOpacity={0.8}
          >
            <Text style={styles.rideGateSecondaryBtnText}>{tr('กลับหน้าหลัก', 'Back to Home')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const confirmMapHeight = Math.min(330, Math.max(225, Math.round(winHeight * 0.39)));

  const ctaLabelText = isParcel
    ? tr(
        `ส่งพัสดุ ${selectedVehicle === 'car' ? 'รถยนต์' : 'มอเตอร์ไซค์'} • ฿${netRideTotalToPay}`,
        `Send Parcel ${selectedVehicle === 'car' ? 'Car' : 'Bike'} • ฿${netRideTotalToPay}`
      )
    : tr(
        `เรียกรถ ${selectedVehicle === 'car' ? 'รถยนต์' : 'มอเตอร์ไซค์'} • ฿${netRideTotalToPay}`,
        `Book ${selectedVehicle === 'car' ? 'Car' : 'Bike'} • ฿${netRideTotalToPay}`
      );

  const showCashOptionLockAlert = () => {
    if (isCashProbationLocked) {
      showAlert(
        tr('จำกัดการจ่ายเงินสด', 'PromptPay QR Required'),
        tr(
          'บัญชีนี้ได้รับสิทธิ์ปลดแบนแบบชำระผ่านพร้อมเพย์ QR เท่านั้น (ใช้กับเรียกรถ ส่งพัสดุ และอาหาร) หากต้องการขอเปิดสิทธิ์เงินสดคืน กรุณาติดต่อแอดมิน DUMRI',
          'This phone number is restricted to PromptPay QR payment (rides, parcels & food). Please contact DUMRI support to restore cash payment.'
        )
      );
    } else {
      showAlert(
        tr('จำกัดการจ่ายเงินสด', 'Cash Limit Exceeded'),
        tr('ยอดรวมเกิน ฿500 กรุณาชำระผ่านระบบพร้อมเพย์ QR', 'Total exceeds ฿500. Please pay via PromptPay QR.')
      );
    }
  };

  return (
    <SafeAreaView
      edges={flowStep === 'hub' ? ['top', 'bottom'] : ['top']}
      style={[
        styles.safeContainer,
        flowStep === 'hub' && { backgroundColor: '#FACC15' },
      ]}
    >
      {/* ==================== STEP 1: GRAB-STYLE YELLOW DESTINATION HUB ==================== */}
      {flowStep === 'hub' && !bookingConfirmed && (
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: '#FFFFFF' }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Warm DUMRI Yellow Hero Header */}
          <View style={styles.hubYellowHeader}>
            <View style={styles.hubTopBar}>
              <TouchableOpacity
                style={styles.hubBackBtn}
                onPress={handleBackNavigation}
                activeOpacity={0.75}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel={tr('ย้อนกลับ', 'Go back')}
              >
                <CleanLineIcon name="arrow-left" size={22} color="#111827" />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.hubPickupTrigger}
                onPress={() => {
                  setHubEditTarget((prev) => (prev === 'pickup' ? 'destination' : 'pickup'));
                  setHubSearchQuery('');
                  setHubSearchResults([]);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.hubPickupCaption}>
                  {isParcel ? tr('รับพัสดุที่', 'Pickup at') : tr('รับ', 'Pickup')}
                </Text>
                <View style={styles.hubPickupNameRow}>
                  <Text style={styles.hubPickupName} numberOfLines={1}>
                    {pickupText}
                  </Text>
                  <CleanLineIcon name="chevron-down" size={14} color="#111827" />
                </View>
              </TouchableOpacity>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <ScreenGuideHelpButton app="customer" topic={rideGuideTopic} variantStyle="light" compact />
                <TouchableOpacity
                  style={styles.hubMapPillBtn}
                  onPress={() => openMapPicker(hubEditTarget)}
                  activeOpacity={0.85}
                >
                  <FoldedMapSvg size={15} color="#111827" />
                  <Text style={styles.hubMapPillText}>{tr('แผนที่', 'Map')}</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Big Elevated Search Input Pill */}
            <View style={styles.hubSearchPill}>
              <TeardropPinSvg
                color={hubEditTarget === 'pickup' ? '#2563EB' : '#EF4444'}
                size={20}
              />
              <TextInput
                style={styles.hubSearchInput}
                value={hubSearchQuery}
                onChangeText={handleHubSearchChange}
                placeholder={
                  hubEditTarget === 'pickup'
                    ? tr('ค้นหาจุดรับต้นทาง...', 'Search pickup point...')
                    : isParcel
                    ? tr('ส่งพัสดุไปที่ไหน?', 'Where is the parcel going?')
                    : tr('ไปที่ไหน?', 'Where to?')
                }
                placeholderTextColor="#64748B"
                returnKeyType="search"
              />
              {hubSearchQuery.length > 0 && (
                <TouchableOpacity
                  onPress={() => handleHubSearchChange('')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.hubSearchClear}>✕</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Curved White Sheet Body */}
          <ScrollView
            style={styles.hubWhiteBody}
            contentContainerStyle={styles.hubWhiteBodyContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {hubEditTarget === 'pickup' && (
              <View style={styles.hubPickupQuickWrap}>
                <TouchableOpacity
                  style={styles.hubListRow}
                  onPress={async () => {
                    await recenterToDeviceGps(false);
                    setHubEditTarget('destination');
                  }}
                  activeOpacity={0.75}
                >
                  <View style={[styles.hubRowIconCircle, { backgroundColor: '#EFF6FF' }]}>
                    <CleanLineIcon name="target" size={18} color="#2563EB" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.hubRowTitle, { color: '#1D4ED8' }]}>
                      {tr('ใช้ตำแหน่งปัจจุบันของฉัน (GPS)', 'Use my current GPS location')}
                    </Text>
                    <Text style={styles.hubRowSub} numberOfLines={1}>
                      {userGpsName || pickupText}
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>
            )}

            {/* Live Search Results */}
            {hubSearchQuery.trim().length > 0 ? (
              <View>
                {isHubSearching && (
                  <View style={styles.hubLoadingRow}>
                    <ActivityIndicator size="small" color="#CA8A04" />
                    <Text style={styles.hubLoadingText}>
                      {tr('กำลังค้นหาสถานที่ใกล้คุณ...', 'Searching nearby places...')}
                    </Text>
                  </View>
                )}

                {hubSearchResults.map((item, idx) => (
                  <TouchableOpacity
                    key={`${item.name}-${item.lat}-${item.lng}-${idx}`}
                    style={styles.hubListRow}
                    onPress={() => handleSelectHubPlace(item)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.hubRowIconCircle}>
                      <TeardropPinSvg
                        color={hubEditTarget === 'pickup' ? '#2563EB' : '#0F172A'}
                        size={17}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.hubRowTitleLine}>
                        <Text style={styles.hubRowTitle} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.hubRowDist}>
                          {formatPlaceDistance(item.distanceKm)}
                        </Text>
                      </View>
                      <Text style={styles.hubRowSub} numberOfLines={1}>
                        {item.address}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}

                {!isHubSearching && hubSearchResults.length === 0 && (
                  <View style={styles.hubEmptySearchBox}>
                    <Text style={styles.hubRowSub}>
                      {tr(
                        'ไม่พบสถานที่ใกล้เคียง ลองแตะเลือกตำแหน่งบนแผนที่แทน',
                        'No places found nearby. Try picking directly on the map.'
                      )}
                    </Text>
                  </View>
                )}

                <TouchableOpacity
                  style={styles.hubListRow}
                  onPress={() => openMapPicker(hubEditTarget)}
                  activeOpacity={0.75}
                >
                  <View style={[styles.hubRowIconCircle, { backgroundColor: '#FEF9C3' }]}>
                    <FoldedMapSvg size={16} color="#111827" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.hubRowTitle}>
                      {tr('เลือกตำแหน่งบนแผนที่', 'Choose location on map')}
                    </Text>
                    <Text style={styles.hubRowSub}>
                      {tr('เลื่อนหมุดให้ตรงหน้าบ้านหรือร้านค้า', 'Drag pin to exact entrance')}
                    </Text>
                  </View>
                </TouchableOpacity>

                {hubSearchQuery.trim().length >= 2 && (
                  <TouchableOpacity
                    style={styles.hubExternalMapBtn}
                    onPress={() => {
                      const q = encodeURIComponent(hubSearchQuery.trim());
                      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${q}`).catch(() => {});
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.hubExternalMapBtnText}>
                      {tr('เปิดค้นหาใน Google Maps ↗', 'Search in Google Maps ↗')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              /* Empty Query: Recent Places + Nearby Partner Places + 2 DUMRI Vehicle Tiles */
              <View>
                {recentServicePlaces.slice(0, 3).map((item, idx) => (
                  <TouchableOpacity
                    key={`recent-${item.name}-${idx}`}
                    style={styles.hubListRow}
                    onPress={() => handleSelectHubPlace(item)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.hubRowIconCircle}>
                      <ClockIconSvg size={17} color="#334155" />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.hubRowTitle} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.hubRowSub} numberOfLines={1}>
                        {item.address}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}

                {nearbyPartnerSuggestions.map((shop, idx) => (
                  <TouchableOpacity
                    key={`shop-${shop.name}-${idx}`}
                    style={styles.hubListRow}
                    onPress={() =>
                      handleSelectHubPlace({
                        name: shop.name,
                        address: shop.sub,
                        lat: shop.lat,
                        lng: shop.lng,
                      })
                    }
                    activeOpacity={0.75}
                  >
                    <View style={styles.hubRowIconCircle}>
                      <TeardropPinSvg color="#0F172A" size={17} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.hubRowTitleLine}>
                        <Text style={styles.hubRowTitle} numberOfLines={1}>
                          {shop.name}
                        </Text>
                        <Text style={styles.hubRowDist}>
                          {formatPlaceDistance(shop.distanceKm)}
                        </Text>
                      </View>
                      <Text style={styles.hubRowSub} numberOfLines={1}>
                        {shop.sub}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}

                <TouchableOpacity
                  style={styles.hubListRow}
                  onPress={() => openMapPicker(hubEditTarget)}
                  activeOpacity={0.75}
                >
                  <View style={[styles.hubRowIconCircle, { backgroundColor: '#FEF9C3' }]}>
                    <FoldedMapSvg size={16} color="#111827" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.hubRowTitle}>
                      {tr('เลือกตำแหน่งบนแผนที่', 'Choose location on map')}
                    </Text>
                    <Text style={styles.hubRowSub}>
                      {hubEditTarget === 'pickup'
                        ? tr('แตะเพื่อเลื่อนหมุดต้นทางบนแผนที่', 'Pin pickup spot directly on map')
                        : tr('แตะเพื่อเลื่อนหมุดปลายทางบนแผนที่', 'Pin drop-off spot directly on map')}
                    </Text>
                  </View>
                </TouchableOpacity>

                {/* 2 Real DUMRI Vehicle Quick-Select Tiles */}
                <Text style={styles.hubSectionHeading}>
                  {isParcel
                    ? tr('เลือกประเภทรถส่งพัสดุ', 'Choose parcel vehicle')
                    : tr('ตัวเลือกการเดินทางของคุณ', 'Choose your vehicle')}
                </Text>

                <View style={styles.hubVehicleGrid}>
                  <TouchableOpacity
                    style={[
                      styles.hubVehicleTile,
                      selectedVehicle === 'bike' && styles.hubVehicleTileActive,
                    ]}
                    onPress={() => {
                      setSelectedVehicle('bike');
                      if (hasSelectedDestination) setFlowStep('confirm');
                    }}
                    activeOpacity={0.85}
                  >
                    <ServiceTileSvgIcon type="bike" size={46} />
                    <Text style={styles.hubVehicleTileTitle}>
                      {tr('มอเตอร์ไซค์', 'Motorcycle')}
                    </Text>
                    <Text style={styles.hubVehicleTilePrice}>
                      {tr(`เริ่ม ฿${bikeOption.baseFare}`, `From ฿${bikeOption.baseFare}`)}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.hubVehicleTile,
                      selectedVehicle === 'car' && styles.hubVehicleTileActive,
                    ]}
                    onPress={() => {
                      setSelectedVehicle('car');
                      if (hasSelectedDestination) setFlowStep('confirm');
                    }}
                    activeOpacity={0.85}
                  >
                    <ServiceTileSvgIcon type="car" size={46} />
                    <Text style={styles.hubVehicleTileTitle}>
                      {tr('รถยนต์ 4 ที่นั่ง', 'Car (4 seats)')}
                    </Text>
                    <Text style={styles.hubVehicleTilePrice}>
                      {tr(`เริ่ม ฿${carOption.baseFare}`, `From ฿${carOption.baseFare}`)}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {/* ==================== SHARED PERSISTENT MAP FOR STEP 2 & STEP 3 ==================== */}
      {(flowStep === 'map_picker' || flowStep === 'confirm' || bookingConfirmed) && (
        <View style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
          <View
            style={[
              styles.mapArea,
              flowStep === 'map_picker' && !bookingConfirmed
                ? { flex: 1 }
                : { height: confirmMapHeight },
            ]}
          >
            <DumriMapWebView
              key={`${RIDE_MAP_HTML_VERSION}-${useNativeGoogleMaps ? 'gmap' : 'leaflet'}`}
              iframeRef={mapIframeRef}
              title="Dumri Google Maps Service Flow"
              html={googleRideMapHtml}
              onMessage={handleRideMapData}
              style={{ width: '100%', height: '100%' }}
            />

            {/* Top-left floating back circle */}
            <TouchableOpacity
              style={styles.mapFloatBackCircle}
              onPress={handleBackNavigation}
              activeOpacity={0.85}
              accessibilityLabel={tr('ย้อนกลับ', 'Go back')}
            >
              <CleanLineIcon
                name={bookingConfirmed ? 'chevron-down' : 'arrow-left'}
                size={20}
                color="#111827"
              />
            </TouchableOpacity>

            {/* Step 2 only: top-right Search pill */}
            {flowStep === 'map_picker' && !bookingConfirmed && (
              <TouchableOpacity
                style={styles.mapFloatSearchPill}
                onPress={() => openHubSearch(pickerTarget)}
                activeOpacity={0.85}
              >
                <CleanLineIcon name="search" size={14} color="#111827" />
                <Text style={styles.mapFloatSearchText}>{tr('ค้นหา', 'Search')}</Text>
              </TouchableOpacity>
            )}

            {/* Bottom-right floating GPS / Fit-route circle */}
            <TouchableOpacity
              style={styles.mapFloatGpsCircle}
              onPress={() => {
                if (flowStep === 'map_picker') {
                  recenterToDeviceGps(true);
                } else {
                  postToMap({ type: 'DUMRI_HOST_FIT_ROUTE' });
                }
              }}
              activeOpacity={0.85}
              accessibilityLabel={tr('กลับพิกัดปัจจุบัน', 'Center map')}
            >
              <CleanLineIcon name="target" size={20} color="#111827" />
            </TouchableOpacity>
          </View>

          {/* ==================== STEP 2 BOTTOM SHEET: MAP PICKER ==================== */}
          {flowStep === 'map_picker' && !bookingConfirmed && (
            <View style={[styles.pickerBottomSheet, { paddingBottom: sheetBottomPad }]}>
              <View style={styles.dragHandleBar} />

              <View style={styles.pickerPrimaryRow}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.pickerPlaceName} numberOfLines={1}>
                    {pickerResolved.name}
                  </Text>
                  <Text style={styles.pickerPlaceSub} numberOfLines={1}>
                    {isPickerResolving
                      ? tr('กำลังอ่านชื่อสถานที่...', 'Finding place name...')
                      : `${pickerResolved.distKm} ${tr('กม.', 'km')} • ${pickerResolved.sub || tr('จุดที่เลือก', 'Selected spot')}`}
                  </Text>
                </View>
              </View>

              {pickerResolved.nearby.length > 0 && (
                <View style={styles.pickerNearbyList}>
                  {pickerResolved.nearby.slice(0, 3).map((poi, idx) => (
                    <TouchableOpacity
                      key={`poi-${poi.name}-${idx}`}
                      style={[
                        styles.pickerNearbyRow,
                        idx === 0 && styles.pickerNearbyRowHighlight,
                      ]}
                      onPress={() => {
                        postToMap({ type: 'DUMRI_HOST_PAN_PICKER', lat: poi.lat, lng: poi.lng });
                        setPickerResolved((prev) => ({
                          ...prev,
                          lat: poi.lat,
                          lng: poi.lng,
                          name: poi.name,
                          sub: poi.sub || prev.sub,
                          distKm: poi.distKm,
                        }));
                      }}
                      activeOpacity={0.75}
                    >
                      <View style={styles.pickerNearbyIcon}>
                        {idx === 0 ? (
                          <ClockIconSvg size={15} color="#1E293B" />
                        ) : (
                          <TeardropPinSvg color="#1E293B" size={16} />
                        )}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.pickerNearbyName} numberOfLines={1}>
                          {poi.name}
                        </Text>
                        <Text style={styles.pickerNearbyDist}>
                          {poi.distKm} {tr('กม.', 'km')}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <TouchableOpacity
                style={styles.yellowPrimaryPillBtn}
                onPress={handleConfirmPickerPin}
                activeOpacity={0.9}
              >
                <Text style={styles.yellowPrimaryPillText}>
                  {pickerTarget === 'pickup'
                    ? tr('เลือกจุดรับต้นทางนี้', 'Choose This Pickup Point')
                    : tr('เลือกจุดหมายปลายทางนี้', 'Choose This Destination')}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ==================== BOOKING CONFIRMED VIEW ==================== */}
          {bookingConfirmed && (
            matchedDriver ? (
              <View style={[styles.confirmBottomSheet, { paddingBottom: sheetBottomPad }]}>
                <View style={styles.dragHandleBar} />
                <ScrollView
                  style={styles.sheetScroll}
                  contentContainerStyle={styles.sheetScrollContent}
                  showsVerticalScrollIndicator={false}
                >
                  <View style={styles.driverOnWayHeaderRow}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.driverOnWayTitle}>{tr('คนขับกำลังเดินทางมารับคุณ', 'Driver is on the way')}</Text>
                      <Text style={styles.driverOnWaySub}>
                        {tr('ติดตามพิกัดไรเดอร์จริงและเวลาถึงได้ที่หน้าติดตามออเดอร์', 'Track the real rider location and ETA on the order screen')}
                      </Text>
                    </View>
                    <ScreenGuideHelpButton app="customer" topic={rideGuideTopic} compact />
                  </View>

                  <View style={styles.driverProfileCard}>
                    <View style={styles.driverTopInfoRow}>
                      <View style={styles.driverAvatarGroup}>
                        {matchedDriver.avatar_url ? (
                          <Image source={{ uri: matchedDriver.avatar_url }} style={styles.driverAvatarImg} />
                        ) : (
                          <View style={[styles.driverAvatarImg, { backgroundColor: '#FEF9C3', alignItems: 'center', justifyContent: 'center' }]}>
                            <CleanLineIcon name="user" size={26} color="#92400E" />
                          </View>
                        )}
                        <View style={styles.driverVehicleOverlapBadge}>
                          <ServiceTileSvgIcon type={selectedVehicle} size={30} />
                        </View>
                      </View>
                      <View style={styles.driverRightMeta}>
                        {matchedDriver.plate ? (
                          <View style={styles.plateHighlightBox}>
                            <Text style={styles.plateNumberText}>
                              {tr('ทะเบียน', 'Plate')} {matchedDriver.plate}
                            </Text>
                          </View>
                        ) : null}
                        <Text style={styles.vehicleModelText}>
                          {matchedDriver.vehicle_model || matchedDriver.model || (selectedVehicle === 'car' ? tr('รถยนต์', 'Car') : tr('รถจักรยานยนต์', 'Motorcycle'))}
                        </Text>
                        <Text style={styles.driverNameBold} numberOfLines={1}>
                          {matchedDriver.name}
                          {matchedDriver.rating ? ` • ${matchedDriver.rating} ★` : ''}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.driverContactRow}>
                      <TouchableOpacity
                        style={styles.chatWithDriverInputBtn}
                        onPress={() => setDriverChatModal(true)}
                        activeOpacity={0.85}
                      >
                        <CleanLineIcon name="chat" size={18} color="#4B5563" />
                        <Text style={styles.chatPlaceholderText}>{tr('แชทพูดคุยกับคนขับ...', 'Chat with driver...')}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.callDriverCircleBtn}
                        onPress={() => callPhoneNumber(matchedDriver.phone, tr('คนขับ', 'Driver'))}
                        activeOpacity={0.85}
                      >
                        <CleanLineIcon name="phone" size={19} color="#111827" />
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.tripSummaryCard}>
                    <View style={styles.tripSummaryHeader}>
                      <Text style={styles.tripSummaryTitle}>
                        {tr(`รายละเอียด (${effectiveDistanceKm} กม.)`, `Summary (${effectiveDistanceKm} km)`)}
                      </Text>
                      <Text style={styles.tripSummaryPrice}>฿{fare.totalAmountToPay}</Text>
                    </View>
                    <Text style={styles.tripSummarySub}>
                      • {pickupText} ➔ {customDestName}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                      <TouchableOpacity
                        style={styles.switchRideBtn}
                        onPress={() => {
                          setBookingConfirmed(false);
                          setMatchedDriver(null);
                        }}
                      >
                        <Text style={styles.switchRideBtnText}>{tr('← เปลี่ยนเส้นทาง', '← Change Route')}</Text>
                      </TouchableOpacity>
                      {currentRideOrder && (
                        <TouchableOpacity
                          style={styles.fullOrderTrackBtn}
                          onPress={() => router.push(`/order?id=${currentRideOrder.id}`)}
                        >
                          <Text style={styles.fullOrderTrackText}>{tr('ดูสถานะออเดอร์ ›', 'Track Order ›')}</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                </ScrollView>
              </View>
            ) : (
              <View style={[styles.confirmBottomSheet, { paddingBottom: sheetBottomPad }]}>
                <View style={styles.dragHandleBar} />
                <View style={{ padding: 24, alignItems: 'center' }}>
                  <ActivityIndicator size="large" color="#EAB308" style={{ marginBottom: 14 }} />
                  <Text style={{ fontSize: 17, fontWeight: '800', color: '#111827', marginBottom: 6 }}>
                    {tr('กำลังส่งงานให้ไรเดอร์ใกล้คุณ...', 'Notifying nearby riders...')}
                  </Text>
                  <Text style={{ fontSize: 13, color: '#6B7280', textAlign: 'center', marginBottom: 18 }}>
                    {tr(
                      `ระบบส่งคำสั่งซื้อ${currentRideOrder?.orderNo ? ` #${currentRideOrder.orderNo}` : ''} ขึ้นระบบกลางแล้ว`,
                      `Order${currentRideOrder?.orderNo ? ` #${currentRideOrder.orderNo}` : ''} has been submitted.`
                    )}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    {currentRideOrder?.id && (
                      <TouchableOpacity
                        style={{ paddingVertical: 10, paddingHorizontal: 18, backgroundColor: '#FACC15', borderRadius: 12 }}
                        onPress={() => router.push(`/order?id=${currentRideOrder.id}`)}
                      >
                        <Text style={{ color: '#111827', fontWeight: '800', fontSize: 14 }}>{tr('ดูสถานะออเดอร์ ›', 'Track Order ›')}</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={{ paddingVertical: 10, paddingHorizontal: 18, backgroundColor: '#FEE2E2', borderRadius: 12 }}
                      onPress={() => {
                        setBookingConfirmed(false);
                        setMatchedDriver(null);
                      }}
                    >
                      <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 14 }}>{tr('ปิดหน้านี้', 'Close')}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            )
          )}

          {/* ==================== STEP 3 BOTTOM SHEET: VEHICLE & CONFIRM ==================== */}
          {flowStep === 'confirm' && !bookingConfirmed && (
            <KeyboardAvoidingView
              style={styles.confirmBottomSheet}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
              <View style={styles.dragHandleBar} />

              {/* Compact 1-Line Editable Route Summary */}
              <View style={styles.confirmRouteBar}>
                <TouchableOpacity
                  style={styles.confirmRouteEndpoint}
                  onPress={() => openMapPicker('pickup')}
                  activeOpacity={0.75}
                >
                  <View style={styles.routeDotBlue} />
                  <Text style={styles.confirmRouteText} numberOfLines={1}>
                    {pickupText}
                  </Text>
                </TouchableOpacity>
                <Text style={styles.confirmRouteArrow}>→</Text>
                <TouchableOpacity
                  style={styles.confirmRouteEndpoint}
                  onPress={() => openMapPicker('destination')}
                  activeOpacity={0.75}
                >
                  <View style={styles.routeDotRed} />
                  <Text style={styles.confirmRouteText} numberOfLines={1}>
                    {customDestName || tr('ปลายทาง', 'Drop-off')}
                  </Text>
                </TouchableOpacity>
                <ScreenGuideHelpButton app="customer" topic={rideGuideTopic} compact />
              </View>

              <ScrollView
                style={styles.sheetScroll}
                contentContainerStyle={styles.sheetScrollContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {!isValidThaiPhone(profile?.phone) && (
                  <View
                    style={{
                      backgroundColor: '#FFFBEB',
                      borderWidth: 1.5,
                      borderColor: '#F59E0B',
                      borderRadius: 12,
                      padding: 10,
                      marginBottom: 10,
                      gap: 5,
                    }}
                  >
                    <Text style={{ fontSize: 12.5, color: '#92400E', ...makeFontStyle('800') }}>
                      {tr('เบอร์โทรศัพท์ติดต่อไรเดอร์ *', 'Rider Contact Phone *')}
                    </Text>
                    <TextInput
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderWidth: 1,
                        borderColor: isValidThaiPhone(contactPhoneInput) ? '#16A34A' : '#D97706',
                        borderRadius: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 9,
                        fontSize: 14,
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
                {/* Parcel Weight & Receiver Note (Parcel Mode Only) */}
                {isParcel && (
                  <View style={styles.parcelWeightCard}>
                    <View style={styles.parcelWeightHeader}>
                      <Text style={styles.parcelWeightTitle}>
                        {tr('น้ำหนักพัสดุ', 'Parcel Weight')}
                      </Text>
                      <View
                        style={[
                          styles.parcelWeightBadge,
                          parcelWeightSurchargePreview > 0 && { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
                        ]}
                      >
                        <Text
                          style={[
                            styles.parcelWeightBadgeText,
                            parcelWeightSurchargePreview > 0 && { color: '#DC2626' },
                          ]}
                        >
                          {parcelWeightSurchargePreview > 0
                            ? tr(
                                `เกิน ${liveParcelCfg.freeWeightKg} กก. (+${parcelWeightSurchargePreview}฿)`,
                                `Over ${liveParcelCfg.freeWeightKg} kg (+฿${parcelWeightSurchargePreview})`
                              )
                            : tr(`ฟรี ≤${liveParcelCfg.freeWeightKg} กก.`, `Free ≤${liveParcelCfg.freeWeightKg} kg`)}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.parcelControlsRow}>
                      <View style={{ flex: 1 }}>
                        <CompactSelectDropdown
                          label={tr('ช่วงน้ำหนัก', 'Weight')}
                          title={tr('เลือกน้ำหนักพัสดุ', 'Select Parcel Weight')}
                          placeholder={`${parcelWeightKg} ${tr('กก.', 'kg')}`}
                          value={parcelWeightKg}
                          options={[5, 10, 15, 20, 25, 30].map((w) => {
                            const extra =
                              w > liveParcelCfg.freeWeightKg
                                ? Math.ceil(w - liveParcelCfg.freeWeightKg) * liveParcelCfg.overweightPerKg
                                : 0;
                            return {
                              value: w,
                              label: `${w} ${tr('กก.', 'kg')}${
                                extra > 0
                                  ? ` (${tr(`+${extra}฿${w > 20 ? ' แนะนำรถยนต์' : ''}`, `+฿${extra}${w > 20 ? ' Car' : ''}`)})`
                                  : ` (${tr('ฟรีค่าน้ำหนัก', 'Free')})`
                              }`,
                            };
                          })}
                          onSelect={(val) => {
                            const w = Number(val) || 0;
                            setParcelWeightKg(w);
                            setCustomWeightInput(String(w));
                            if (w > 20) setSelectedVehicle('car');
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
                              const clamped = Math.min(200, parsed);
                              setParcelWeightKg(clamped);
                              if (clamped !== parsed) setCustomWeightInput(String(clamped));
                              if (clamped > 20) setSelectedVehicle('car');
                            }
                          }}
                          placeholder="5"
                          placeholderTextColor="#9CA3AF"
                        />
                        <Text style={styles.customWeightUnit}>{tr('กก.', 'kg')}</Text>
                      </View>
                    </View>

                    <TextInput
                      style={styles.parcelNoteInput}
                      value={parcelReceiverNote}
                      onChangeText={setParcelReceiverNote}
                      placeholder={tr('ชื่อ-เบอร์ผู้รับ / จุดสังเกตพัสดุ (ไม่บังคับ)', 'Recipient / parcel note (optional)')}
                      placeholderTextColor="#9CA3AF"
                      maxLength={160}
                    />
                  </View>
                )}

                {isParcel && (parcelWeightKg > 20 || parcelWeightSurchargePreview > 0) && (
                  <View style={styles.recommendCarBanner}>
                    <Text style={styles.recommendCarText}>
                      {parcelWeightKg > 20
                        ? tr(
                            `พัสดุหนัก ${parcelWeightKg} กก.${parcelWeightSurchargePreview > 0 ? ` (+${parcelWeightSurchargePreview}฿)` : ''} — ใช้รถยนต์ส่งของเพื่อความปลอดภัย`,
                            `${parcelWeightKg} kg${parcelWeightSurchargePreview > 0 ? ` (+฿${parcelWeightSurchargePreview})` : ''} — Car Express required for safety`
                          )
                        : tr(
                            `พัสดุหนัก ${parcelWeightKg} กก. เกินเกณฑ์ฟรี ${liveParcelCfg.freeWeightKg} กก. (+${parcelWeightSurchargePreview}฿)`,
                            `${parcelWeightKg} kg exceeds ${liveParcelCfg.freeWeightKg} kg free limit (+฿${parcelWeightSurchargePreview})`
                          )}
                    </Text>
                  </View>
                )}

                {/* Vehicle Card 1: Motorcycle (No fake strikethrough price) */}
                <View
                  style={[
                    styles.grabVehicleCard,
                    selectedVehicle === 'bike' && styles.grabVehicleCardSelected,
                    isParcel && parcelWeightKg > 20 && { opacity: 0.48 },
                  ]}
                >
                  <TouchableOpacity
                    style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                    onPress={() => {
                      if (isParcel && parcelWeightKg > 20) {
                        showAlert(
                          tr('พัสดุหนักเกิน 20 กก.', 'Parcel Exceeds 20 kg'),
                          tr(
                            'เพื่อความปลอดภัย พัสดุน้ำหนักเกิน 20 กก. ระบบกำหนดให้ใช้รถยนต์ส่งของครับ',
                            'For safety, parcels heavier than 20 kg require Car Express delivery.'
                          )
                        );
                        setSelectedVehicle('car');
                        return;
                      }
                      setSelectedVehicle('bike');
                    }}
                    activeOpacity={0.9}
                  >
                    <View style={styles.vehicleIllustrationWrap}>
                      <ServiceTileSvgIcon type="bike" size={50} />
                    </View>

                    <View style={styles.vehicleCardMiddle}>
                      <Text style={styles.vehicleCardTitle}>
                        {isParcel ? tr('มอเตอร์ไซค์ส่งของ', 'Bike Express') : tr('มอเตอร์ไซค์', 'Motorcycle')}
                      </Text>
                      <Text style={styles.vehicleEtaRow}>
                        {effectiveDistanceKm} {tr('กม.', 'km')} • ~{effectiveDurationMin} {tr('นาที', 'min')}
                      </Text>
                      <View style={styles.vehicleTagsRow}>
                        <View style={styles.yellowSeaterPill}>
                          <Text style={styles.yellowSeaterText}>
                            {isParcel ? tr('กล่องเล็ก/เอกสาร', 'Small box / Docs') : tr('1 ที่นั่ง', '1 seat')}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </TouchableOpacity>

                  <View style={{ alignItems: 'flex-end', justifyContent: 'center', gap: 4 }}>
                    <Text style={styles.priceMainText}>฿{bikeFare.totalAmountToPay}</Text>
                    <TouchableOpacity
                      onPress={() => {
                        setSelectedVehicle('bike');
                        setShowFareDetail((prev) => (selectedVehicle === 'bike' ? !prev : true));
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel={tr('รายละเอียดค่าบริการ', 'Fare details')}
                    >
                      <Text style={styles.fareInfoIcon}>ⓘ</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Vehicle Card 2: Car (No fake strikethrough price) */}
                <View
                  style={[
                    styles.grabVehicleCard,
                    selectedVehicle === 'car' && styles.grabVehicleCardSelected,
                  ]}
                >
                  <TouchableOpacity
                    style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                    onPress={() => setSelectedVehicle('car')}
                    activeOpacity={0.9}
                  >
                    <View style={styles.vehicleIllustrationWrap}>
                      <ServiceTileSvgIcon type="car" size={50} />
                    </View>

                    <View style={styles.vehicleCardMiddle}>
                      <Text style={styles.vehicleCardTitle}>
                        {isParcel ? tr('รถยนต์ส่งของ', 'Car Express') : tr('รถยนต์ 4 ที่นั่ง', 'Car (4 seats)')}
                      </Text>
                      <Text style={styles.vehicleEtaRow}>
                        {effectiveDistanceKm} {tr('กม.', 'km')} • ~{effectiveDurationMin} {tr('นาที', 'min')}
                      </Text>
                      <View style={styles.vehicleTagsRow}>
                        <View style={styles.yellowSeaterPill}>
                          <Text style={styles.yellowSeaterText}>
                            {isParcel ? tr('กล่องใหญ่/ของเยอะ', 'Large box / Bulk') : tr('4 ที่นั่ง', '4 seats')}
                          </Text>
                        </View>
                        {isParcel && parcelWeightKg > 20 && (
                          <View style={styles.recommendedCarPill}>
                            <Text style={styles.recommendedCarPillText}>
                              {tr('แนะนำ', 'Recommended')}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>
                  </TouchableOpacity>

                  <View style={{ alignItems: 'flex-end', justifyContent: 'center', gap: 4 }}>
                    <Text style={styles.priceMainText}>฿{carFare.totalAmountToPay}</Text>
                    <TouchableOpacity
                      onPress={() => {
                        setSelectedVehicle('car');
                        setShowFareDetail((prev) => (selectedVehicle === 'car' ? !prev : true));
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel={tr('รายละเอียดค่าบริการ', 'Fare details')}
                    >
                      <Text style={styles.fareInfoIcon}>ⓘ</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {showFareDetail && (
                  <View style={styles.fareDetailDrawer}>
                    <Text style={styles.fareDetailTitle}>
                      {selectedVehicle === 'car'
                        ? tr('รายละเอียดค่าบริการ • รถยนต์', 'Fare details • Car')
                        : tr('รายละเอียดค่าบริการ • มอเตอร์ไซค์', 'Fare details • Motorcycle')}
                    </Text>
                    <Text style={styles.fareDetailLine}>
                      {tr(`• ค่าเริ่มต้น (1 กม. แรก) ฿${fare.baseFare}`, `• Base fare (1 km) ฿${fare.baseFare}`)}
                    </Text>
                    <Text style={styles.fareDetailLine}>
                      {tr(`• ค่าระยะทาง ${effectiveDistanceKm} กม. +฿${fare.distanceFare}`, `• Distance ${effectiveDistanceKm} km +฿${fare.distanceFare}`)}
                    </Text>
                    {isParcel && Number(fare.weightFare || 0) > 0 && (
                      <Text style={styles.fareDetailLine}>
                        {tr(
                          `• ค่าน้ำหนักเกิน ${liveParcelCfg.freeWeightKg} กก. +฿${Number(fare.weightFare || 0)}`,
                          `• Over-${liveParcelCfg.freeWeightKg} kg fee +฿${Number(fare.weightFare || 0)}`
                        )}
                      </Text>
                    )}
                    <Text style={styles.fareDetailLine}>
                      {tr(
                        `• ค่าระบบ +฿${Math.max(0, fare.totalAmountToPay - (fare.baseFare + fare.distanceFare + Number(fare.weightFare || 0)))}`,
                        `• Platform fee +฿${Math.max(0, fare.totalAmountToPay - (fare.baseFare + fare.distanceFare + Number(fare.weightFare || 0)))}`
                      )}
                    </Text>
                    {rideCoinDiscount > 0 && (
                      <Text style={[styles.fareDetailLine, { color: '#B45309', ...makeFontStyle('800') }]}>
                        {tr(
                          `• ส่วนลดเหรียญดำริ (${safeRideCoinCount} เหรียญ) -฿${rideCoinDiscount}`,
                          `• DUMRI Coin Discount (${safeRideCoinCount}) -฿${rideCoinDiscount}`
                        )}
                      </Text>
                    )}
                  </View>
                )}
              </ScrollView>

              {/* Minimal Sticky Payment + Yellow CTA Bar */}
              <View style={[styles.stickyFooter, { paddingBottom: sheetBottomPad }]}>
                {rideCoinBalance > 0 && rideCoinCap > 0 && (
                  <View
                    style={{
                      backgroundColor: rideCoinActive ? '#FFFBEB' : '#F8FAFC',
                      borderWidth: 1,
                      borderColor: rideCoinActive ? '#F59E0B' : '#E2E8F0',
                      borderRadius: 12,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      marginBottom: 8,
                      gap: 6,
                    }}
                  >
                    <TouchableOpacity
                      activeOpacity={0.8}
                      disabled={rideCoinBelowMin || rideCoinBudgetFull}
                      onPress={() => {
                        if (rideCoinBelowMin || rideCoinBudgetFull) return;
                        if (useRideCoin && rideCoinEligible) {
                          setUseRideCoin(false);
                        } else {
                          setPaymentMethod('promptpay');
                          setUseRideCoin(true);
                        }
                      }}
                      style={[
                        { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
                        (rideCoinBelowMin || rideCoinBudgetFull) && { opacity: 0.5 },
                      ]}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: 12.5, color: '#0F172A', ...makeFontStyle('800') }} numberOfLines={1}>
                          {tr(`🪙 ใช้เหรียญดำริลดค่าส่ง (${rideCoinBalance} เหรียญ)`, `🪙 Use DUMRI Coins (${rideCoinBalance})`)}
                        </Text>
                        <Text style={{ fontSize: 11, color: '#92400E', ...makeFontStyle('600') }} numberOfLines={1}>
                          {rideCoinBudgetFull
                            ? tr('งบส่วนลดเหรียญเดือนนี้เต็มแล้ว (ใช้เดือนถัดไป)', 'Monthly coin budget reached')
                            : rideCoinBelowMin
                            ? tr(`ยอดขั้นต่ำ ฿${rideCoinMinRedeem} เพื่อใช้เหรียญ`, `Min order ฿${rideCoinMinRedeem} to redeem`)
                            : rideCoinActive && rideCoinDiscount > 0
                            ? tr(`ลด -฿${rideCoinDiscount} (เหลือ ฿${netRideTotalToPay})`, `Save -฿${rideCoinDiscount} (Net ฿${netRideTotalToPay})`)
                            : tr(
                                `ลดสูงสุด -฿${previewCoinDiscount(maxRideCoinsUsable, rideCoinCap, fare.totalAmountToPay, rideCoinOpts)} • พร้อมเพย์ QR`,
                                `Up to -฿${previewCoinDiscount(maxRideCoinsUsable, rideCoinCap, fare.totalAmountToPay, rideCoinOpts)} off • PromptPay QR`
                              )}
                        </Text>
                      </View>
                      <View
                        style={{
                          width: 42,
                          height: 24,
                          borderRadius: 12,
                          padding: 3,
                          backgroundColor: rideCoinActive ? '#D4AF37' : '#CBD5E1',
                          alignItems: rideCoinActive ? 'flex-end' : 'flex-start',
                          flexShrink: 0,
                        }}
                      >
                        <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: '#FFFFFF' }} />
                      </View>
                    </TouchableOpacity>
                    {rideCoinActive && maxRideCoinsUsable > 1 && (
                      maxRideCoinsUsable >= 5 ? (
                        <CompactSelectDropdown
                          label={tr('จำนวนเหรียญที่ใช้', 'Coins to use')}
                          title={tr('เลือกจำนวนเหรียญดำริ', 'Choose number of coins')}
                          options={Array.from({ length: maxRideCoinsUsable }, (_, i) => ({
                            value: i + 1,
                            label: tr(`${i + 1} เหรียญ`, `${i + 1} coin(s)`),
                            sublabel: tr(
                              `ลดสูงสุด ฿${previewCoinDiscount(i + 1, rideCoinCap, fare.totalAmountToPay, rideCoinOpts)}`,
                              `Up to ฿${previewCoinDiscount(i + 1, rideCoinCap, fare.totalAmountToPay, rideCoinOpts)} off`
                            ),
                          }))}
                          value={safeRideCoinCount}
                          onSelect={(val) => setRideCoinCount(Number(val))}
                          buttonStyle={{ paddingVertical: 6, paddingHorizontal: 10 }}
                        />
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={{ fontSize: 12, color: '#0F172A', ...makeFontStyle('700') }}>
                            {tr('จำนวนเหรียญที่ใช้', 'Coins to use')}
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <TouchableOpacity
                              onPress={() => setRideCoinCount(Math.max(1, safeRideCoinCount - 1))}
                              disabled={safeRideCoinCount <= 1}
                              style={{ width: 28, height: 28, borderRadius: 7, borderWidth: 1, borderColor: '#D97706', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', opacity: safeRideCoinCount <= 1 ? 0.4 : 1 }}
                            >
                              <Text style={{ fontSize: 15, color: '#0F172A', ...makeFontStyle('800') }}>−</Text>
                            </TouchableOpacity>
                            <Text style={{ minWidth: 22, textAlign: 'center', fontSize: 13, color: '#0F172A', ...makeFontStyle('800') }}>
                              {safeRideCoinCount}
                            </Text>
                            <TouchableOpacity
                              onPress={() => setRideCoinCount(Math.min(maxRideCoinsUsable, safeRideCoinCount + 1))}
                              disabled={safeRideCoinCount >= maxRideCoinsUsable}
                              style={{ width: 28, height: 28, borderRadius: 7, borderWidth: 1, borderColor: '#D97706', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', opacity: safeRideCoinCount >= maxRideCoinsUsable ? 0.4 : 1 }}
                            >
                              <Text style={{ fontSize: 15, color: '#0F172A', ...makeFontStyle('800') }}>+</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )
                    )}
                  </View>
                )}
                <View style={styles.slimPaymentBar}>
                  <TouchableOpacity
                    style={[
                      styles.slimPayOption,
                      paymentMethod === 'promptpay' && styles.slimPayOptionActive,
                    ]}
                    onPress={() => setPaymentMethod('promptpay')}
                    activeOpacity={0.8}
                  >
                    <BankLogo bankId="PROMPTPAY" size={22} style={{ borderRadius: 11 }} />
                    <Text
                      style={[
                        styles.slimPayText,
                        paymentMethod === 'promptpay' && styles.slimPayTextActive,
                      ]}
                    >
                      {tr('พร้อมเพย์ QR', 'PromptPay QR')}
                    </Text>
                  </TouchableOpacity>

                  <View style={styles.slimPayDivider} />

                  <TouchableOpacity
                    style={[
                      styles.slimPayOption,
                      paymentMethod === 'cash' && !isCashDisabled && styles.slimPayOptionActive,
                      isCashDisabled && { opacity: 0.45 },
                    ]}
                    onPress={() => {
                      if (isCashDisabled) {
                        showCashOptionLockAlert();
                        return;
                      }
                      setUseRideCoin(false);
                      setPaymentMethod('cash');
                    }}
                    activeOpacity={0.8}
                  >
                    <View style={styles.cashBadgeDot}>
                      <Text style={styles.cashBadgeSymbol}>฿</Text>
                    </View>
                    <Text
                      style={[
                        styles.slimPayText,
                        paymentMethod === 'cash' && !isCashDisabled && styles.slimPayTextActive,
                      ]}
                    >
                      {tr('เงินสด', 'Cash')}
                    </Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={[styles.yellowPrimaryPillBtn, isSearchingDriver && { opacity: 0.7 }]}
                  onPress={handleMainActionPress}
                  disabled={isSearchingDriver}
                  activeOpacity={0.9}
                >
                  {isSearchingDriver ? (
                    <ActivityIndicator color="#111827" />
                  ) : (
                    <Text style={styles.yellowPrimaryPillText} numberOfLines={1}>
                      {ctaLabelText}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </KeyboardAvoidingView>
          )}
        </View>
      )}

      {/* Driver Live Chat Modal (Top-level sibling — zero nested Modal) */}
      <Modal
        visible={driverChatModal}
        transparent
        animationType="slide"
        onRequestClose={() => setDriverChatModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>
                {tr(`แชทกับคนขับ (${matchedDriver?.name || 'คนขับ DUMRI'})`, `Chat with ${matchedDriver?.name || 'DUMRI Rider'}`)}
              </Text>
              <TouchableOpacity onPress={() => setDriverChatModal(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 220, marginBottom: 12 }}>
              {chatHistory.map((m, i) => (
                <View
                  key={i}
                  style={[
                    styles.chatBubble,
                    m.sender === 'me' ? styles.chatBubbleMe : styles.chatBubbleDriver,
                  ]}
                >
                  <Text style={styles.chatBubbleText}>{m.text}</Text>
                </View>
              ))}
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                style={[styles.modalInput, { flex: 1, marginBottom: 0 }]}
                placeholder={tr('พิมพ์ข้อความถึงคนขับ...', 'Message driver...')}
                value={chatMessageInput}
                onChangeText={setChatMessageInput}
              />
              <TouchableOpacity
                style={[styles.yellowPrimaryPillBtn, { flex: 0, paddingHorizontal: 20 }]}
                onPress={handleSendDriverChat}
              >
                <Text style={styles.yellowPrimaryPillText}>{tr('ส่ง', 'Send')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* PromptPay QR Code Modal (Top-level sibling — zero nested Modal) */}
      <Modal
        visible={showPromptPayModal && Boolean(pendingPromptPayOrder)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          const targetId = pendingPromptPayOrder?.orderId;
          setShowPromptPayModal(false);
          if (targetId) {
            router.replace(`/order?id=${targetId}`);
          }
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: '90%', paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <BankLogo bankId="PROMPTPAY" size={24} style={{ borderRadius: 12 }} />
                <Text style={styles.modalTitle}>
                  {tr('ชำระพร้อมเพย์ QR', 'PromptPay QR')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  const targetId = pendingPromptPayOrder?.orderId;
                  setShowPromptPayModal(false);
                  if (targetId) {
                    router.replace(`/order?id=${targetId}`);
                  }
                }}
                style={{ padding: 4 }}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {pendingPromptPayOrder && (
                <>
                  <PromptPayQRCodeCard
                    amount={pendingPromptPayOrder.totalAmount}
                    orderNo={pendingPromptPayOrder.orderNo}
                    showSaveButton={true}
                  />

                  <PromptPaySlipUploader
                    selectedSlipUri={rideSlipUri}
                    onPickSlip={handlePickRideSlip}
                    onSubmitSlip={handleVerifyAndConfirmRideSlip}
                    submitting={verifyingRideSlip || isSearchingDriver}
                    submitLabel={tr(
                      `ยืนยันสลิป • ฿${pendingPromptPayOrder.totalAmount}`,
                      `Confirm Slip • ฿${pendingPromptPayOrder.totalAmount}`
                    )}
                    disabledLabel={tr('เลือกสลิปเพื่อยืนยัน', 'Select slip to confirm')}
                    statusBanner={rideSlipStatus}
                    theme="light"
                  />

                  <TouchableOpacity
                    style={{
                      marginTop: 10,
                      alignItems: 'center',
                      paddingVertical: 9,
                      backgroundColor: '#F3F4F6',
                      borderRadius: 10,
                    }}
                    onPress={() => {
                      const targetId = pendingPromptPayOrder.orderId;
                      setShowPromptPayModal(false);
                      router.replace(`/order?id=${targetId}`);
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={{ fontSize: 12.5, color: '#4B5563', fontWeight: '700' }}>
                      {tr('แนบสลิปภายหลัง ›', 'Upload slip later ›')}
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
    backgroundColor: '#FFFFFF',
  },

  /* Step 1: Yellow Destination Hub */
  hubYellowHeader: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 26,
  },
  hubTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  hubBackBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  hubPickupTrigger: {
    flex: 1,
    minWidth: 0,
  },
  hubPickupCaption: {
    fontSize: 11,
    color: '#422006',
    ...makeFontStyle('700'),
  },
  hubPickupNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 1,
  },
  hubPickupName: {
    fontSize: 15,
    color: '#111827',
    flexShrink: 1,
    ...makeFontStyle('800'),
  },
  hubMapPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(17, 24, 39, 0.12)',
    flexShrink: 0,
  },
  hubMapPillText: {
    fontSize: 12.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  hubSearchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    minHeight: 52,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  hubSearchInput: {
    flex: 1,
    fontSize: 16,
    color: '#0F172A',
    paddingVertical: Platform.OS === 'ios' ? 12 : 8,
    ...makeFontStyle('700'),
  },
  hubSearchClear: {
    fontSize: 14,
    color: '#64748B',
    paddingHorizontal: 4,
    ...makeFontStyle('800'),
  },
  hubWhiteBody: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: -12,
  },
  hubWhiteBodyContent: {
    paddingTop: 14,
    paddingHorizontal: 16,
    paddingBottom: 28,
  },
  hubPickupQuickWrap: {
    marginBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingBottom: 4,
  },
  hubListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  hubRowIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  hubRowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  hubRowTitle: {
    flex: 1,
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  hubRowDist: {
    fontSize: 11.5,
    color: '#64748B',
    flexShrink: 0,
    ...makeFontStyle('700'),
  },
  hubRowSub: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  hubLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  hubLoadingText: {
    fontSize: 13,
    color: '#64748B',
    ...makeFontStyle('600'),
  },
  hubEmptySearchBox: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  hubExternalMapBtn: {
    marginTop: 12,
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  hubExternalMapBtnText: {
    fontSize: 13,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  hubSectionHeading: {
    fontSize: 16.5,
    color: '#0F172A',
    marginTop: 20,
    marginBottom: 12,
    ...makeFontStyle('800'),
  },
  hubVehicleGrid: {
    flexDirection: 'row',
    gap: 12,
  },
  hubVehicleTile: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 18,
    paddingVertical: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  hubVehicleTileActive: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FACC15',
  },
  hubVehicleTileTitle: {
    fontSize: 14,
    color: '#0F172A',
    marginTop: 8,
    ...makeFontStyle('800'),
  },
  hubVehicleTilePrice: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('600'),
  },

  /* Shared Map Area (Steps 2 & 3) */
  mapArea: {
    width: '100%',
    backgroundColor: '#F1F5F9',
    position: 'relative',
    overflow: 'hidden',
  },
  mapFloatBackCircle: {
    position: 'absolute',
    top: 12,
    left: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 4,
    zIndex: 10,
  },
  mapFloatSearchPill: {
    position: 'absolute',
    top: 12,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 4,
    zIndex: 10,
  },
  mapFloatSearchText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  mapFloatGpsCircle: {
    position: 'absolute',
    bottom: 24,
    right: 14,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 4,
    zIndex: 10,
  },

  /* Step 2: Map Picker Bottom Sheet */
  pickerBottomSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: -16,
    paddingTop: 10,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 10,
  },
  pickerPrimaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  pickerPlaceName: {
    fontSize: 18,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  pickerPlaceSub: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  pickerNearbyList: {
    marginBottom: 14,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  pickerNearbyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  pickerNearbyRowHighlight: {
    backgroundColor: '#FFFBEB',
  },
  pickerNearbyIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pickerNearbyName: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  pickerNearbyDist: {
    fontSize: 11.5,
    color: '#64748B',
    ...makeFontStyle('500'),
  },

  /* Step 3: Route Confirm Bottom Sheet */
  confirmBottomSheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: -14,
    paddingTop: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 10,
  },
  dragHandleBar: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D1D5DB',
    alignSelf: 'center',
    marginBottom: 10,
  },
  confirmRouteBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  confirmRouteEndpoint: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  confirmRouteText: {
    flex: 1,
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  confirmRouteArrow: {
    fontSize: 13,
    color: '#94A3B8',
    ...makeFontStyle('800'),
  },
  routeDotBlue: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#2563EB',
    flexShrink: 0,
  },
  routeDotRed: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#EF4444',
    flexShrink: 0,
  },
  sheetScroll: {
    flex: 1,
  },
  sheetScrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },

  /* Parcel Weight Card (Step 3, Parcel only) */
  parcelWeightCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  parcelWeightHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  parcelWeightTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  parcelWeightBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  parcelWeightBadgeText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  parcelControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  customWeightInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 44,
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
    fontSize: 12,
    color: '#64748B',
    ...makeFontStyle('700'),
  },
  parcelNoteInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#111827',
  },
  recommendCarBanner: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  recommendCarText: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('700'),
  },

  /* Grab-Style Vehicle Cards */
  grabVehicleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderWidth: 2,
    borderColor: '#F1F5F9',
  },
  grabVehicleCardSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#FFFBEB',
  },
  vehicleIllustrationWrap: {
    width: 56,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  vehicleCardMiddle: {
    flex: 1,
    marginRight: 8,
    minWidth: 0,
  },
  vehicleCardTitle: {
    fontSize: 15.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  vehicleEtaRow: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
    marginBottom: 5,
    ...makeFontStyle('500'),
  },
  vehicleTagsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  yellowSeaterPill: {
    backgroundColor: '#FEF08A',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  yellowSeaterText: {
    fontSize: 10.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  recommendedCarPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  recommendedCarPillText: {
    fontSize: 10.5,
    color: '#15803D',
    ...makeFontStyle('800'),
  },
  fareInfoIcon: {
    fontSize: 14,
    color: '#64748B',
    paddingHorizontal: 2,
  },
  priceMainText: {
    fontSize: 18,
    color: '#0F172A',
    flexShrink: 0,
    ...makeFontStyle('900'),
  },
  fareDetailDrawer: {
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 10,
    marginTop: 2,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  fareDetailTitle: {
    fontSize: 12.5,
    color: '#111827',
    marginBottom: 3,
    ...makeFontStyle('800'),
  },
  fareDetailLine: {
    fontSize: 11.5,
    color: '#475569',
    lineHeight: 17,
    ...makeFontStyle('600'),
  },

  /* Minimal Sticky Payment + Yellow CTA Bar */
  stickyFooter: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: '#FFFFFF',
  },
  slimPaymentBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  slimPayOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
    borderRadius: 12,
  },
  slimPayOptionActive: {
    backgroundColor: '#FEF9C3',
  },
  slimPayDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 8,
  },
  slimPayText: {
    fontSize: 13.5,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  slimPayTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  cashBadgeDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cashBadgeSymbol: {
    fontSize: 12,
    color: '#15803D',
    ...makeFontStyle('900'),
  },
  yellowPrimaryPillBtn: {
    minHeight: 52,
    backgroundColor: '#FACC15',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  yellowPrimaryPillText: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('900'),
  },

  /* Booking Confirmed Driver Card */
  driverOnWayHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  driverOnWayTitle: {
    fontSize: 20,
    color: '#111827',
    marginBottom: 4,
    ...makeFontStyle('900'),
  },
  driverOnWaySub: {
    fontSize: 13,
    color: '#4B5563',
    ...makeFontStyle('500'),
  },
  driverProfileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 12,
  },
  driverTopInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  driverAvatarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 100,
  },
  driverAvatarImg: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#E5E7EB',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  driverVehicleOverlapBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF9C3',
    borderWidth: 2,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -12,
  },
  driverRightMeta: {
    flex: 1,
    alignItems: 'flex-end',
  },
  plateHighlightBox: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8,
    marginBottom: 4,
  },
  plateNumberText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  vehicleModelText: {
    fontSize: 12.5,
    color: '#4B5563',
    marginBottom: 2,
    ...makeFontStyle('500'),
  },
  driverNameBold: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  driverContactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  chatWithDriverInputBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 24,
    paddingHorizontal: 14,
    height: 46,
    gap: 8,
  },
  chatPlaceholderText: {
    fontSize: 13.5,
    color: '#64748B',
    ...makeFontStyle('500'),
  },
  callDriverCircleBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tripSummaryCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  tripSummaryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  tripSummaryTitle: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  tripSummaryPrice: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  tripSummarySub: {
    fontSize: 12,
    color: '#4B5563',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  switchRideBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    alignItems: 'center',
  },
  switchRideBtnText: {
    fontSize: 12.5,
    color: '#374151',
    ...makeFontStyle('700'),
  },
  fullOrderTrackBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: '#FACC15',
    alignItems: 'center',
  },
  fullOrderTrackText: {
    fontSize: 12.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },

  /* Modals */
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  modalCloseText: {
    fontSize: 18,
    color: '#6B7280',
    padding: 4,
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
    marginBottom: 10,
  },
  chatBubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    marginBottom: 8,
    maxWidth: '82%',
  },
  chatBubbleDriver: {
    alignSelf: 'flex-start',
    backgroundColor: '#F3F4F6',
  },
  chatBubbleMe: {
    alignSelf: 'flex-end',
    backgroundColor: '#FEF08A',
  },
  chatBubbleText: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('600'),
  },

  /* Feature Flag Gates */
  rideGateSafe: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    padding: 20,
  },
  rideGateCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    gap: 12,
  },
  rideGateBadgeBox: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  rideGateBadge: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  rideGateTitle: {
    fontSize: 18,
    color: '#111827',
    textAlign: 'center',
    ...makeFontStyle('800'),
  },
  rideGateBody: {
    fontSize: 13.5,
    color: '#4B5563',
    textAlign: 'center',
    lineHeight: 20,
    ...makeFontStyle('500'),
  },
  rideGatePrimaryBtn: {
    width: '100%',
    backgroundColor: '#111827',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 6,
  },
  rideGatePrimaryBtnText: {
    fontSize: 14,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  rideGateSecondaryBtn: {
    width: '100%',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  rideGateSecondaryBtnText: {
    fontSize: 13.5,
    color: '#1F2937',
    ...makeFontStyle('700'),
  },
});
