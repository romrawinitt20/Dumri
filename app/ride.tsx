import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Image,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DumriMapWebView } from '../src/components/DumriMapWebView';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '../src/lib/supabase';
import { useAuth } from '../src/context/AuthContext';
import { useLanguage } from '../src/context/LanguageContext';
import { useUserLocation, getFreshDeviceGps } from '../src/utils/userLocation';
import {
  calculateRideFare,
  getRideVehicleOptions,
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
import { makeFontStyle } from '../src/theme/typography';
import { getGoogleMapsApiKey } from '../src/utils/googleMapsConfig';
import { buildNativeGoogleRideMapHtml } from '../src/utils/googleMapsRideHtml';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';

const RIDE_MAP_HTML_VERSION = 'v6-no-preset-landmarks';

export default function CustomerRideScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ vehicle?: 'bike' | 'car'; service?: 'ride' | 'parcel' }>();
  const isParcel = params.service === 'parcel';
  const { profile } = useAuth();
  const { language, tr } = useLanguage();
  const sheetBottomPad = useSafeSheetPadding(16);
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
  const { enabled: martEnabled } = useFeatureFlag('MART_SERVICE_ENABLED', {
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

  const [selectedVehicle, setSelectedVehicle] = useState<'bike' | 'car'>(
    params.vehicle === 'car' ? 'car' : 'bike'
  );

  // Active map click mode: whether tapping on Google Maps moves Origin ('pickup') or Destination ('destination')
  const [mapClickMode, setMapClickMode] = useState<'pickup' | 'destination'>('destination');

  // REAL Hardware/Browser Device GPS State (Fallback to Launch Hub: Si That)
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
    updatedAt: tr('กำลังจับสัญญาณ GPS เครื่องจริง...', 'Acquiring device GPS...'),
  });

  const [pickupText, setPickupText] = useState(tr('พิกัด GPS เครื่องของคุณ', 'Your device GPS location'));
  const [customPickupCoords, setCustomPickupCoords] = useState<{ lat: number; lng: number } | null>(null);

  const [customDestCoords, setCustomDestCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [customDestName, setCustomDestName] = useState('');

  // Real shortest road distance & duration returned by OSRM road router
  const [roadDistanceKm, setRoadDistanceKm] = useState<number | null>(null);
  const [roadDurationMin, setRoadDurationMin] = useState<number | null>(null);

  const [driverChatModal, setDriverChatModal] = useState(false);
  const [chatMessageInput, setChatMessageInput] = useState('');
  const [chatHistory, setChatHistory] = useState<Array<{ sender: 'me' | 'driver'; text: string; time: string }>>([]);

  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'promptpay'>('promptpay');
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
  const [quietRide, setQuietRide] = useState(false);
  const [showFareDetail, setShowFareDetail] = useState(false);
  const [parcelWeightKg, setParcelWeightKg] = useState<number>(5);
  const [customWeightInput, setCustomWeightInput] = useState<string>('5');

  const [settingsVersion, setSettingsVersion] = useState(0);
  const [isSearchingDriver, setIsSearchingDriver] = useState(false);
  const isSubmittingRideRef = useRef(false);
  const lastAppliedGpsRef = useRef<{ lat: number; lng: number } | null>(null);
  const [matchedDriver, setMatchedDriver] = useState<any | null>(null);
  const [bookingConfirmed, setBookingConfirmed] = useState(false);
  const [currentRideOrder, setCurrentRideOrder] = useState<{
    id: number;
    orderNo: string;
    totalAmount: number;
    status: string;
  } | null>(null);

  useEffect(() => {
    if (params.vehicle === 'car' || params.vehicle === 'bike') {
      setSelectedVehicle(params.vehicle);
    }
  }, [params.vehicle]);

  // 1-shot device GPS seed on mount ONLY if session location isn't resolved yet (zero continuous watchers)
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

  // Customer Pickup Coordinates (Defaults to the exact real GPS of the user's device, or wherever the user dragged/clicked the blue pin)
  const pickupCoords = useMemo(() => {
    if (customPickupCoords) return customPickupCoords;
    return {
      lat: deviceGps.lat,
      lng: deviceGps.lng,
    };
  }, [customPickupCoords, deviceGps.lat, deviceGps.lng]);

  // Destination Coordinates: null until user actively clicks or searches destination!
  const hasSelectedDestination = Boolean(customDestCoords);
  const destCoords = customDestCoords;

  const rawDist = destCoords
    ? calculateDistanceKm(
        pickupCoords.lat,
        pickupCoords.lng,
        destCoords.lat,
        destCoords.lng
      )
    : 0;
  const fallbackDist = Math.max(0.5, rawDist);
  const effectiveDistanceKm = hasSelectedDestination
    ? (roadDistanceKm !== null ? roadDistanceKm : fallbackDist)
    : 0;

  // Nearby online riders list (live riders only)
  const [nearbyAvailableRiders] = useState<Array<any>>([]);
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
              icon: '🏪',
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

  // v7.41: Removed fake "driver ETA" computed from the CUSTOMER's own GPS (Rule #52: never fake live data).
  // Real rider position/ETA is shown on the /order tracking screen once a real rider accepts.

  const vehicleOptions = useMemo(() => getRideVehicleOptions(), [settingsVersion]);
  const bikeOption = vehicleOptions.find((v) => v.id === 'bike') || vehicleOptions[0];
  const carOption = vehicleOptions.find((v) => v.id === 'car') || vehicleOptions[1];

  const bikeFare = useMemo(
    () => calculateRideFare(effectiveDistanceKm, 'bike', isParcel ? parcelWeightKg : 0),
    [effectiveDistanceKm, settingsVersion, isParcel, parcelWeightKg]
  );
  const carFare = useMemo(
    () => calculateRideFare(effectiveDistanceKm, 'car', isParcel ? parcelWeightKg : 0),
    [effectiveDistanceKm, settingsVersion, isParcel, parcelWeightKg]
  );

  const fare = selectedVehicle === 'car' ? carFare : bikeFare;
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

  // Rule #25: Passenger ride-hailing (!isParcel) has NO cash payment limit; 500 THB cap applies ONLY to Parcel (isParcel) and Food delivery
  // v7.41: QR-only probation (banned_phones.cash_restricted) applies to BOTH Ride and Parcel (server enforces the same in fn_place_service_order)
  const isCashOverLimit = isParcel && hasSelectedDestination && fare.totalAmountToPay > 500;
  const isCashProbationLocked = isPhoneQrProbation;
  const isCashDisabled = isCashOverLimit || isCashProbationLocked;
  const effectiveDurationMin = roadDurationMin !== null ? roadDurationMin : fare.durationMinutes;

  useEffect(() => {
    if (isCashDisabled && paymentMethod === 'cash') {
      setPaymentMethod('promptpay');
    }
  }, [isCashDisabled, paymentMethod]);

  const mapIframeRef = useRef<any>(null);

  const postToMap = (msg: any) => {
    try {
      if (mapIframeRef.current?.postMessage) {
        mapIframeRef.current.postMessage(msg);
      } else if (mapIframeRef.current?.contentWindow) {
        mapIframeRef.current.contentWindow.postMessage(msg, '*');
      }
    } catch {}
  };

  // Proactive shortest road route fetch in React to guarantee exact road distance & fare sync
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

  const hasAutoCenteredRef = useRef(false);

  // Recenter map immediately to customer's physical device GPS (1-shot)
  const recenterToDeviceGps = useCallback(async () => {
    setCustomPickupCoords(null);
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
    postToMap({
      type: 'DUMRI_HOST_UPDATE_PICKUP',
      lat: targetLat,
      lng: targetLng,
      label: targetLabel,
      forcePan: true,
    });
  }, [deviceGps.lat, deviceGps.lng, userGpsName, refreshGps]);

  // Listen for direct on-map Origin/Destination pin updates & real device GPS updates from Google Maps
  const handleRideMapData = useCallback((data: any) => {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'DUMRI_MAP_READY') {
      postToMap({
        type: 'DUMRI_HOST_UPDATE_PICKUP',
        lat: pickupCoords.lat,
        lng: pickupCoords.lng,
        label: pickupText,
        forcePan: true,
      });
      hasAutoCenteredRef.current = true;
      if (destCoords) {
        postToMap({
          type: 'DUMRI_HOST_UPDATE_DEST',
          lat: destCoords.lat,
          lng: destCoords.lng,
          label: customDestName,
        });
      }
      postToMap({
        type: 'DUMRI_HOST_UPDATE_RIDERS',
        riders: nearbyAvailableRiders,
      });
      postToMap({
        type: 'DUMRI_HOST_UPDATE_SHOPS',
        shops: partnerShops,
      });
      postToMap({
        type: 'DUMRI_HOST_SET_MODE',
        mode: mapClickMode,
      });
      postToMap({
        type: 'DUMRI_HOST_SET_VEHICLE',
        vehicle: selectedVehicle,
      });
      return;
    }
    if (data.type === 'DUMRI_MAP_SET_PICKUP') {
      const { lat, lng, label } = data;
      if (typeof lat === 'number' && typeof lng === 'number') {
        setCustomPickupCoords({ lat, lng });
        setPickupText(label || `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      }
    } else if (data.type === 'DUMRI_MAP_SET_DEST') {
      const { lat, lng, label } = data;
      if (typeof lat === 'number' && typeof lng === 'number') {
        setCustomDestCoords({ lat, lng });
        setCustomDestName(label || `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      }
    } else if (data.type === 'DUMRI_GMAPS_AUTH_FAILED') {
      setGmapsFallbackForced(true);
    } else if (data.type === 'DUMRI_MAP_MODE_CHANGED') {
      if (data.mode === 'pickup' || data.mode === 'destination') {
        setMapClickMode(data.mode);
      }
    } else if (data.type === 'DUMRI_OSRM_SHORTEST_ROUTE') {
      if (typeof data.distanceKm === 'number' && data.distanceKm > 0) {
        setRoadDistanceKm(Number(data.distanceKm.toFixed(1)));
      }
      if (typeof data.durationMin === 'number' && data.durationMin > 0) {
        setRoadDurationMin(Math.max(1, Math.round(data.durationMin)));
      }
    } else if (data.type === 'DUMRI_IFRAME_REAL_GPS') {
      const { lat, lng, heading, accuracy } = data;
      if (typeof lat === 'number' && typeof lng === 'number') {
        if (lastAppliedGpsRef.current) {
          const dLat = Math.abs(lat - lastAppliedGpsRef.current.lat);
          const dLng = Math.abs(lng - lastAppliedGpsRef.current.lng);
          if (dLat < 0.00012 && dLng < 0.00012) {
            return;
          }
        }
        lastAppliedGpsRef.current = { lat, lng };

        const nowTime = new Date().toLocaleTimeString(language === 'en' ? 'en-US' : 'th-TH', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setDeviceGps({
          lat,
          lng,
          heading: typeof heading === 'number' && !isNaN(heading) ? heading : 0,
          accuracy: typeof accuracy === 'number' ? Math.round(accuracy) : null,
          updatedAt: nowTime,
        });
      }
    }
  }, [pickupCoords.lat, pickupCoords.lng, pickupText, destCoords, customDestName, nearbyAvailableRiders, partnerShops, mapClickMode, selectedVehicle]);

  // Keep map synchronized with state updates without reloading iframe or losing zoom
  useEffect(() => {
    const isFirstRealGps = !hasAutoCenteredRef.current && (
      (deviceGps.accuracy !== null && (deviceGps.lat !== LAUNCH_HUB_COORDINATES.siThat.lat || deviceGps.lng !== LAUNCH_HUB_COORDINATES.siThat.lng)) ||
      customPickupCoords !== null
    );
    if (isFirstRealGps) {
      hasAutoCenteredRef.current = true;
    }

    postToMap({
      type: 'DUMRI_HOST_UPDATE_PICKUP',
      lat: pickupCoords.lat,
      lng: pickupCoords.lng,
      label: pickupText,
      forcePan: isFirstRealGps,
    });
  }, [pickupCoords.lat, pickupCoords.lng, pickupText, deviceGps.accuracy, deviceGps.lat, deviceGps.lng, customPickupCoords]);

  useEffect(() => {
    if (destCoords) {
      postToMap({
        type: 'DUMRI_HOST_UPDATE_DEST',
        lat: destCoords.lat,
        lng: destCoords.lng,
        label: customDestName,
      });
    }
  }, [destCoords?.lat, destCoords?.lng, customDestName]);

  useEffect(() => {
    postToMap({
      type: 'DUMRI_HOST_UPDATE_RIDERS',
      riders: nearbyAvailableRiders,
    });
  }, [nearbyAvailableRiders]);

  useEffect(() => {
    if (partnerShops.length > 0) {
      postToMap({
        type: 'DUMRI_HOST_UPDATE_SHOPS',
        shops: partnerShops,
      });
    }
  }, [partnerShops]);

  useEffect(() => {
    postToMap({
      type: 'DUMRI_HOST_SET_MODE',
      mode: mapClickMode,
    });
  }, [mapClickMode]);

  useEffect(() => {
    postToMap({
      type: 'DUMRI_HOST_SET_VEHICLE',
      vehicle: selectedVehicle,
    });
  }, [selectedVehicle]);

  // Freeze initial pickup coordinates for map HTML seed so map NEVER reloads or resets zoom
  const initialPickupLatRef = useRef(Number(pickupCoords.lat) || LAUNCH_HUB_COORDINATES.siThat.lat);
  const initialPickupLngRef = useRef(Number(pickupCoords.lng) || LAUNCH_HUB_COORDINATES.siThat.lng);

  const googleMapsApiKey = getGoogleMapsApiKey();
  const [gmapsFallbackForced, setGmapsFallbackForced] = useState(false);
  const useNativeGoogleMaps = Boolean(googleMapsApiKey && !gmapsFallbackForced);

  // Genuine Google Maps HTML (uses native Google Maps JS + Places API when EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is set,
  // with automatic graceful fallback to Google Maps tiles + multi-source Thai POI resolver)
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
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map {
      width: 100%; height: 100%;
      background: #E5E7EB;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.65; }

    /* Floating On-Map Mode Selector & Search Bar */
    .pin-mode-switcher-container {
      position: absolute;
      top: 10px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 1000;
      display: flex;
      flex-direction: column;
      align-items: center;
      width: calc(100% - 20px);
      max-width: 480px;
      pointer-events: none;
    }
    .pin-mode-switcher {
      display: flex;
      background: rgba(255, 255, 255, 0.98);
      padding: 4px;
      border-radius: 24px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.18);
      border: 1.5px solid #FACC15;
      gap: 3px;
      pointer-events: auto;
    }
    .mode-pill-btn {
      border: none;
      background: transparent;
      padding: 6px 11px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 800;
      color: #4B5563;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
      transition: all 0.2s;
    }
    .mode-pill-btn.active {
      background: #FACC15;
      color: #111827;
      box-shadow: 0 2px 6px rgba(245, 158, 11, 0.35);
    }
    .mode-pill-btn.search-btn {
      background: #111827;
      color: #FFFFFF;
      font-weight: 800;
      box-shadow: 0 2px 6px rgba(0,0,0,0.25);
    }
    .mode-pill-btn.search-btn:hover {
      background: #000000;
      transform: scale(1.02);
    }

    /* Google Maps Search Dropdown Panel */
    .map-search-panel {
      width: 100%;
      margin-top: 8px;
      background: #FFFFFF;
      border-radius: 16px;
      box-shadow: 0 8px 26px rgba(0,0,0,0.25);
      border: 2px solid #FACC15;
      overflow: hidden;
      pointer-events: auto;
      transition: all 0.2s ease-out;
    }
    .map-search-panel.hidden {
      display: none;
    }
    .search-panel-top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px 6px 14px;
      background: #FFFBEB;
      border-bottom: 1px solid #FEF3C7;
    }
    .search-panel-title {
      font-size: 11.5px;
      font-weight: 900;
      color: #92400E;
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .search-panel-close-btn {
      background: transparent;
      border: none;
      font-size: 14px;
      font-weight: 900;
      color: #6B7280;
      cursor: pointer;
      padding: 2px 6px;
      border-radius: 6px;
    }
    .search-panel-close-btn:hover {
      color: #111827;
      background: #FEE2E2;
    }
    .search-input-box {
      display: flex;
      align-items: center;
      background: #F3F4F6;
      border: 1.5px solid #E5E7EB;
      border-radius: 12px;
      margin: 8px 12px 6px 12px;
      padding: 6px 10px;
      gap: 6px;
    }
    .search-input-box:focus-within {
      border-color: #2563EB;
      background: #FFFFFF;
      box-shadow: 0 0 0 3px rgba(37,99,235,0.15);
    }
    .search-input-element {
      flex: 1;
      border: none;
      background: transparent;
      font-size: 13px;
      font-weight: 700;
      color: #111827;
      outline: none;
      padding: 0;
    }
    .search-input-clear {
      background: #E5E7EB;
      border: none;
      color: #4B5563;
      border-radius: 50%;
      width: 18px;
      height: 18px;
      font-size: 10px;
      font-weight: 900;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .search-target-chips-row {
      display: flex;
      align-items: center;
      padding: 0 12px 8px 12px;
      gap: 6px;
    }
    .search-target-label {
      font-size: 10.5px;
      font-weight: 800;
      color: #6B7280;
    }
    .target-pill {
      border: 1px solid #D1D5DB;
      background: #F9FAFB;
      color: #374151;
      font-size: 10.5px;
      font-weight: 800;
      padding: 3px 10px;
      border-radius: 14px;
      cursor: pointer;
      transition: all 0.15s;
    }
    .target-pill.active {
      background: #111827;
      color: #FACC15;
      border-color: #111827;
      box-shadow: 0 2px 4px rgba(0,0,0,0.18);
    }
    .search-results-container {
      max-height: 200px;
      overflow-y: auto;
      border-top: 1px solid #F3F4F6;
      padding: 4px 6px;
    }
    .search-item {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 10px;
      cursor: pointer;
      transition: background 0.15s;
      border-bottom: 1px solid #F9FAFB;
    }
    .search-item:hover {
      background: #FEF9C3;
    }
    .search-item-icon {
      font-size: 16px;
      line-height: 1.2;
      margin-top: 1px;
    }
    .search-item-info {
      flex: 1;
      min-width: 0;
    }
    .search-item-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .search-item-title {
      font-size: 12px;
      font-weight: 800;
      color: #111827;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .search-item-dist {
      font-size: 10px;
      font-weight: 800;
      color: #2563EB;
      background: #EFF6FF;
      padding: 1px 6px;
      border-radius: 8px;
      white-space: nowrap;
    }
    .search-item-sub {
      font-size: 10.5px;
      color: #6B7280;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .google-maps-external-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 8px;
      background: #F0FDF4;
      border-top: 1px solid #BBF7D0;
      color: #15803D;
      font-size: 11px;
      font-weight: 800;
      text-decoration: none;
      cursor: pointer;
    }
    .google-maps-external-btn:hover {
      background: #DCFCE7;
    }

    /* Customer Pickup Callout & Draggable Blue Pin */
    .pickup-wrapper {
      position: relative;
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      width: max-content;
      transform: translate(-50%, -78%);
      cursor: grab;
      user-select: none;
    }
    .callout-card {
      background: #FFFFFF;
      border-radius: 22px;
      padding: 5px 12px 5px 7px;
      box-shadow: 0 5px 16px rgba(0,0,0,0.18);
      white-space: nowrap;
      display: flex;
      align-items: center;
      gap: 7px;
      margin-bottom: 6px;
      border: 2px solid #2563EB;
      pointer-events: auto;
    }
    .callout-thumb {
      width: 28px; height: 28px; border-radius: 50%;
      background: #DBEAFE; border: 1.5px solid #2563EB;
      display: flex; align-items: center; justify-content: center;
      font-size: 13px;
    }
    .callout-title {
      font-size: 11.5px;
      font-weight: 800;
      color: #111827;
      max-width: 245px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .callout-sub {
      font-size: 9.5px;
      font-weight: 700;
      color: #2563EB;
    }
    .blue-halo {
      width: 36px; height: 36px; border-radius: 50%;
      background: rgba(37, 99, 235, 0.22);
      display: flex; align-items: center; justify-content: center;
    }
    .blue-dot {
      width: 16px; height: 16px; border-radius: 50%;
      background: #2563EB; border: 3px solid #FFFFFF;
      box-shadow: 0 2px 6px rgba(37,99,235,0.5);
    }

    /* Destination Draggable Red Pin & Callout */
    .dest-wrapper {
      position: relative;
      display: inline-flex;
      align-items: center;
      width: max-content;
      transform: translate(-17px, -50%);
      cursor: grab;
      user-select: none;
    }
    .red-pin-circle {
      width: 34px; height: 34px; border-radius: 50%;
      background: #EF4444; border: 3px solid #FFFFFF;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 4px 12px rgba(239,68,68,0.45);
      z-index: 2;
    }
    .red-pin-inner {
      width: 10px; height: 10px; border-radius: 50%; background: #FFFFFF;
    }
    .dest-card {
      background: #FFFFFF;
      border-radius: 14px;
      padding: 6px 12px;
      margin-left: -6px;
      padding-left: 14px;
      box-shadow: 0 4px 14px rgba(0,0,0,0.16);
      white-space: nowrap;
      display: flex;
      align-items: center;
      gap: 8px;
      border: 2px solid #FACC15;
      pointer-events: auto;
    }
    .dest-sub {
      font-size: 10px;
      font-weight: 700;
      color: #B45309;
    }

    /* Google Maps Style Shortest Route Callout Bubble (Above Yellow Route Line) */
    .gmap-route-callout {
      position: relative;
      display: inline-flex;
      flex-direction: column;
      width: max-content;
      background: #FFFFFF;
      color: #111827;
      padding: 6px 11px 6px 9px;
      border-radius: 10px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.26), 0 1px 3px rgba(0, 0, 0, 0.14);
      border: 1px solid rgba(60, 64, 67, 0.14);
      white-space: nowrap;
      transform: translate(-50%, calc(-100% - 10px));
      pointer-events: none;
      font-family: 'Roboto', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    .gmap-route-callout::before {
      content: '';
      position: absolute;
      left: 50%;
      bottom: -7px;
      transform: translateX(-50%);
      width: 0;
      height: 0;
      border-left: 7px solid transparent;
      border-right: 7px solid transparent;
      border-top: 7px solid rgba(60, 64, 67, 0.18);
    }
    .gmap-route-callout::after {
      content: '';
      position: absolute;
      left: 50%;
      bottom: -6px;
      transform: translateX(-50%);
      width: 0;
      height: 0;
      border-left: 6px solid transparent;
      border-right: 6px solid transparent;
      border-top: 6px solid #FFFFFF;
    }
    .gmap-route-top {
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .gmap-route-time {
      font-size: 13.5px;
      font-weight: 800;
      color: #188038;
      line-height: 1.15;
      letter-spacing: -0.15px;
    }
    .gmap-route-meta {
      font-size: 11px;
      font-weight: 600;
      color: #3C4043;
      margin-top: 2px;
      line-height: 1.15;
    }

    /* Master Rider Real Device GPS Marker */
    .real-rider-root {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      transform: translate(-50%, -50%);
    }
    .gps-pulse-ring {
      position: absolute;
      top: -6px;
      width: 56px;
      height: 56px;
      border-radius: 50%;
      border: 2.5px solid #FACC15;
      animation: gpsPulse 1.8s infinite ease-out;
      pointer-events: none;
    }
    @keyframes gpsPulse {
      0% { transform: scale(0.65); opacity: 1; }
      100% { transform: scale(1.65); opacity: 0; }
    }
    .search-focus-ring {
      width: 66px;
      height: 66px;
      border-radius: 50%;
      border: 3.5px solid #F59E0B;
      background: rgba(250, 204, 21, 0.22);
      transform: translate(-50%, -50%);
      animation: searchFocusPulse 1.15s ease-out infinite;
      pointer-events: none;
    }
    @keyframes searchFocusPulse {
      0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0.95; }
      100% { transform: translate(-50%, -50%) scale(1.85); opacity: 0; }
    }
    .topdown-vehicle-rotator {
      width: 44px;
      height: 44px;
      display: flex;
      align-items: center;
      justify-content: center;
      filter: drop-shadow(0 4px 10px rgba(0,0,0,0.38));
      z-index: 2;
    }
    .rider-live-label {
      margin-top: 3px;
      background: #111827;
      color: #FACC15;
      font-size: 10px;
      font-weight: 900;
      padding: 3px 8px;
      border-radius: 10px;
      white-space: nowrap;
      border: 1.5px solid #FACC15;
      box-shadow: 0 3px 8px rgba(0,0,0,0.35);
      z-index: 3;
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <div class="pin-mode-switcher-container">
    <div class="pin-mode-switcher">
      <button id="btn-mode-pickup" class="mode-pill-btn" onclick="setPinMode('pickup')">
        🔵 จิ้มจุดรับต้นทาง
      </button>
      <button id="btn-mode-dest" class="mode-pill-btn active" onclick="setPinMode('destination')">
        🔴 แตะเลือกจุดส่งปลายทาง
      </button>
      <button id="btn-mode-search" class="mode-pill-btn search-btn" onclick="toggleSearchBox()" title="ค้นหาสถานที่ผ่านการพิมพ์">
        <span style="font-size: 13px;">🔍</span>
        <span>พิมพ์ค้นหา</span>
      </button>
    </div>

    <!-- Dropdown Interactive Google Maps Search Box -->
    <div id="map-search-panel" class="map-search-panel hidden">
      <div class="search-panel-top-bar">
        <span class="search-panel-title">
          🔍 ค้นหาตำแหน่งและสถานที่ (Google Maps)
        </span>
        <button class="search-panel-close-btn" onclick="closeSearchBox()">✕</button>
      </div>

      <div class="search-input-box">
        <span style="font-size: 14px;">🔍</span>
        <input 
          id="search-input-field" 
          class="search-input-element"
          type="text" 
          placeholder="พิมพ์ชื่อร้าน, คาเฟ่, สถานที่ หรือพิกัด..." 
          autocomplete="off"
          oninput="handleSearchType(this.value)"
          onkeydown="handleSearchKey(event)"
        />
        <button id="search-clear-btn" class="search-input-clear" style="display:none;" onclick="clearSearchText()">✕</button>
      </div>

      <div class="search-target-chips-row">
        <span class="search-target-label">ตั้งหมุดนี้เป็น:</span>
        <button id="target-btn-pickup" class="target-pill" onclick="setSearchTarget('pickup')">
          🔵 จุดรับต้นทาง
        </button>
        <button id="target-btn-dest" class="target-pill active" onclick="setSearchTarget('destination')">
          🔴 จุดส่งปลายทาง
        </button>
      </div>

      <div id="search-results-box" class="search-results-container" style="display:none;">
        <!-- Dynamically populated -->
      </div>
    </div>
  </div>

  <script>
    function escapeHtml(val) {
      return String(val == null ? '' : val)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function sendRideMsg(payload) {
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(payload));
        }
      } catch(e) {}
      try {
        if (window.parent && window.parent.postMessage) {
          window.parent.postMessage(payload, '*');
        }
      } catch(e) {}
    }

    // Real Device GPS Coordinates (Launch Hub fallback: Si That)
    var hasDest = false;
    var safeRiderLat = Number(${initialPickupLatRef.current}) || 16.9688;
    var safeRiderLng = Number(${initialPickupLngRef.current}) || 103.2185;
    var realDeviceRider = [safeRiderLat, safeRiderLng];
    var realDeviceHeading = 0;

    var safePickupLat = Number(${initialPickupLatRef.current}) || 16.9688;
    var safePickupLng = Number(${initialPickupLngRef.current}) || 103.2185;
    var pickup = [safePickupLat, safePickupLng];
    var dest = null;
    var pickupLabel = 'พิกัดของคุณ';
    var destLabel = '';
    var isCarMode = false;
    var isDispatched = false;
    var activePinMode = 'destination';
    var nearbyRiders = [];
    var hasUserPannedMap = false;
    var hasEverCentered = false;
    var customPickupSet = false;

    function setPinMode(mode) {
      activePinMode = mode;
      var btnP = document.getElementById('btn-mode-pickup');
      var btnD = document.getElementById('btn-mode-dest');
      if (btnP && btnD) {
        if (mode === 'pickup') {
          btnP.classList.add('active');
          btnD.classList.remove('active');
        } else {
          btnD.classList.add('active');
          btnP.classList.remove('active');
        }
      }
      sendRideMsg({ type: 'DUMRI_MAP_MODE_CHANGED', mode: mode });
    }

    var map = L.map('map', { zoomControl: false, minZoom: 4, maxZoom: 20 }).setView(pickup, 16);
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    map.on('dragstart', function() {
      hasUserPannedMap = true;
    });

    // Genuine Google Maps Roadmap Tile Layer
    L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps'
    }).addTo(map);

    var routeLayerGroup = L.layerGroup().addTo(map);

    function getTopDownVehicleSvg(angleDeg) {
      if (isCarMode) {
        return '<div class="topdown-vehicle-rotator" style="transform: rotate(' + angleDeg + 'deg);">' +
          '<svg width="38" height="38" viewBox="0 0 40 40" fill="none">' +
            '<rect x="11" y="4" width="18" height="32" rx="7" fill="#FFFFFF" stroke="#111827" stroke-width="2.2"/>' +
            '<rect x="13" y="10" width="14" height="16" rx="3" fill="#18181B"/>' +
            '<path d="M13 11L20 9L27 11V15H13V11Z" fill="#FFFFFF"/>' +
            '<rect x="14" y="5.5" width="4" height="2" rx="1" fill="#FACC15"/>' +
            '<rect x="22" y="5.5" width="4" height="2" rx="1" fill="#FACC15"/>' +
            '<rect x="14" y="32.5" width="4" height="2" rx="1" fill="#EF4444"/>' +
            '<rect x="22" y="32.5" width="4" height="2" rx="1" fill="#EF4444"/>' +
          '</svg>' +
        '</div>';
      }
      return '<div class="topdown-vehicle-rotator" style="transform: rotate(' + angleDeg + 'deg);">' +
        '<svg width="38" height="38" viewBox="0 0 40 40" fill="none">' +
          '<circle cx="20" cy="20" r="16" fill="#FFFFFF" stroke="#FACC15" stroke-width="2.5"/>' +
          '<rect x="17" y="6" width="6" height="26" rx="3" fill="#111827"/>' +
          '<line x1="12" y1="13" x2="28" y2="13" stroke="#111827" stroke-width="2.5" stroke-linecap="round"/>' +
          '<circle cx="20" cy="18" r="5" fill="#FACC15" stroke="#111827" stroke-width="1.8"/>' +
          '<rect x="15" y="24" width="10" height="8" rx="2" fill="#FACC15" stroke="#111827" stroke-width="1.8"/>' +
        '</svg>' +
      '</div>';
    }

    function buildMasterRiderHtml(lat, lng, headingDeg) {
      return '<div class="real-rider-root">' +
        '<div class="gps-pulse-ring"></div>' +
        getTopDownVehicleSvg(headingDeg || 0) +
      '</div>';
    }

    // 1) DISPATCHED RIDER (Only shown when customer booked and driver is on the way!)
    var masterRiderMarker = null;
    if (isDispatched) {
      masterRiderMarker = L.marker(realDeviceRider, {
        icon: L.divIcon({
          className: '',
          html: buildMasterRiderHtml(realDeviceRider[0], realDeviceRider[1], realDeviceHeading),
          iconSize: [1, 1]
        }),
        zIndexOffset: 1000
      }).addTo(map);
    }

    // 1.5) NEARBY AVAILABLE RIDERS (Strictly riders who are available and close to customer)
    var nearbyRiders = [];
    var nearbyRidersLayerGroup = L.layerGroup().addTo(map);

    function renderNearbyAvailableRiders() {
      nearbyRidersLayerGroup.clearLayers();
      if (isDispatched) return;

      if (nearbyRiders && nearbyRiders.length > 0) {
        nearbyRiders.forEach(function(r) {
          if (r.status !== 'available') return;
          var vehSvg = getTopDownVehicleSvg(45);

          var rHtml = '<div class="real-rider-root">' +
            '<div class="gps-pulse-ring" style="border-color: #10B981;"></div>' +
            vehSvg +
          '</div>';

          var m = L.marker([r.lat, r.lng], {
            icon: L.divIcon({ className: '', html: rHtml, iconSize: [1, 1] }),
            zIndexOffset: 700
          });
          nearbyRidersLayerGroup.addLayer(m);
        });
      }
    }
    renderNearbyAvailableRiders();

    var partnerShops = [];
    var pickupLabelMode = 'named';
    var destLabelMode = 'named';
    var pickupResolveSeq = 0;
    var destResolveSeq = 0;
    var isResolvingPickup = false;
    var isResolvingDest = false;
    var lastEmittedPickup = null;
    var lastEmittedDest = null;
    var searchFocusMarker = null;
    var searchFocusTimer = null;

    function isCoordOnlyText(str) {
      return /^\\s*-?\\d+\\.\\d+\\s*,\\s*-?\\d+\\.\\d+\\s*$/.test(String(str || ''));
    }

    function formatCleanCoords(lat, lng) {
      return Number(lat).toFixed(5) + ', ' + Number(lng).toFixed(5);
    }

    function showSearchFocusPulse(lat, lng) {
      try {
        if (searchFocusMarker) {
          map.removeLayer(searchFocusMarker);
          searchFocusMarker = null;
        }
        if (searchFocusTimer) {
          clearTimeout(searchFocusTimer);
          searchFocusTimer = null;
        }
        searchFocusMarker = L.marker([lat, lng], {
          interactive: false,
          icon: L.divIcon({
            className: '',
            html: '<div class="search-focus-ring"></div>',
            iconSize: [1, 1]
          }),
          zIndexOffset: 880
        }).addTo(map);
        searchFocusTimer = setTimeout(function() {
          if (searchFocusMarker) {
            try { map.removeLayer(searchFocusMarker); } catch(e) {}
            searchFocusMarker = null;
          }
        }, 2800);
      } catch(e) {}
    }

    function buildPickupIconHtml(titleText, mode) {
      var rawTitle = String(titleText || pickupLabel || 'จุดรับของคุณ');
      var effMode = mode || (rawTitle.indexOf('กำลังค้นหา') === 0 ? 'loading' : (isCoordOnlyText(rawTitle) ? 'coords' : 'named'));
      var displayTitle = rawTitle;
      if (displayTitle.length > 36) {
        displayTitle = displayTitle.substring(0, 34) + '...';
      }
      var coordHint = (pickup && Number.isFinite(pickup[0]) && Number.isFinite(pickup[1]))
        ? (' • ' + pickup[0].toFixed(5) + ', ' + pickup[1].toFixed(5))
        : '';
      var subText = effMode === 'loading'
        ? 'จุดรับต้นทาง • กำลังตรวจสอบชื่อบนแผนที่'
        : effMode === 'coords'
          ? 'พิกัดจุดรับ (ไม่มีชื่อสถานที่ • ลากปรับได้)'
          : ('จุดรับต้นทาง' + coordHint);
      return '<div class="pickup-wrapper" onclick="setPinMode(&quot;pickup&quot;)">' +
        '<div class="callout-card">' +
          '<div class="callout-thumb">' + (effMode === 'coords' ? '🧭' : '📍') + '</div>' +
          '<div>' +
            '<div class="callout-title">' + escapeHtml(displayTitle) + '</div>' +
            '<div class="callout-sub">' + escapeHtml(subText) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="blue-halo"><div class="blue-dot"></div></div>' +
      '</div>';
    }

    function buildDestIconHtml(titleText, mode) {
      var rawDest = String(titleText || destLabel || 'จุดส่งปลายทาง');
      var effMode = mode || (rawDest.indexOf('กำลังค้นหา') === 0 ? 'loading' : (isCoordOnlyText(rawDest) ? 'coords' : 'named'));
      var displayDest = rawDest;
      if (displayDest.length > 36) {
        displayDest = displayDest.substring(0, 34) + '...';
      }
      var coordHint = (dest && Number.isFinite(dest[0]) && Number.isFinite(dest[1]))
        ? (' • ' + dest[0].toFixed(5) + ', ' + dest[1].toFixed(5))
        : '';
      var subText = effMode === 'loading'
        ? 'จุดส่งปลายทาง • กำลังตรวจสอบชื่อบนแผนที่'
        : effMode === 'coords'
          ? 'พิกัดจุดส่ง (ไม่มีชื่อสถานที่ • แตะเปลี่ยนได้)'
          : ('จุดส่งปลายทาง' + coordHint);
      return '<div class="dest-wrapper" onclick="setPinMode(&quot;destination&quot;)">' +
        '<div class="red-pin-circle"><div class="red-pin-inner"></div></div>' +
        '<div class="dest-card">' +
          '<div>' +
            '<div class="callout-title" style="color:#991B1B;">' + escapeHtml(displayDest) + '</div>' +
            '<div class="dest-sub">' + escapeHtml(subText) + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    }

    // 2) Draggable Customer Pickup Marker
    var pickupMarker = L.marker(pickup, {
      draggable: !isDispatched,
      icon: L.divIcon({
        className: '',
        html: buildPickupIconHtml(pickupLabel, pickupLabelMode),
        iconSize: [1, 1]
      }),
      zIndexOffset: 900
    }).addTo(map);

    // 3) Destination Marker Handler
    var destMarker = null;
    function createOrUpdateDestMarker(pos, lbl, mode) {
      var effectiveLbl = lbl || destLabel || 'จุดส่งปลายทาง';
      var effectiveMode = mode || destLabelMode;
      if (destMarker) {
        destMarker.setLatLng(pos);
        destMarker.setIcon(L.divIcon({ className: '', html: buildDestIconHtml(effectiveLbl, effectiveMode), iconSize: [1, 1] }));
      } else {
        destMarker = L.marker(pos, {
          draggable: !isDispatched,
          icon: L.divIcon({
            className: '',
            html: buildDestIconHtml(effectiveLbl, effectiveMode),
            iconSize: [1, 1]
          }),
          zIndexOffset: 950
        }).addTo(map);

        destMarker.on('dragend', function(e) {
          hasUserPannedMap = true;
          var p = e.target.getLatLng();
          pinDestinationAt(p.lat, p.lng, null);
        });
      }
    }

    if (hasDest && dest) {
      createOrUpdateDestMarker(dest, destLabel, destLabelMode);
    }

    // Haversine distance in meters
    function haversineMeters(lat1, lng1, lat2, lng2) {
      var R = 6371000;
      var dLat = ((lat2 - lat1) * Math.PI) / 180;
      var dLng = ((lng2 - lng1) * Math.PI) / 180;
      var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
      var clampedA = Math.min(1, Math.max(0, a));
      return R * 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
    }

    function fetchJsonTimeout(url, timeoutMs) {
      var ms = timeoutMs || 3200;
      return new Promise(function(resolve) {
        var settled = false;
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var timer = setTimeout(function() {
          if (!settled) {
            settled = true;
            if (ctrl) { try { ctrl.abort(); } catch(e) {} }
            resolve(null);
          }
        }, ms);
        fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
          .then(function(r) { return r.ok ? r.json() : null; })
          .then(function(data) {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(data);
            }
          })
          .catch(function() {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(null);
            }
          });
      });
    }

    function isGenericAdminOrBlankName(name) {
      var s = String(name || '').trim();
      if (!s || s.length < 2) return true;
      if (/^[0-9\\s\\-.,\\/+#]+$/.test(s)) return true;
      var lower = s.toLowerCase();
      if (lower === 'thailand' || s === 'ประเทศไทย' || lower === 'unnamed road') return true;
      if (/^(ตำบล|ต\\.|อำเภอ|อ\\.|จังหวัด|จ\\.|เขต|แขวง|หมู่บ้าน|หมู่\\s*\\d+|ถนน|ถ\\.|ซอย|ซ\\.|ทางหลวง|subdistrict|district|province|changwat|amphoe|tambon)/i.test(s)) {
        return true;
      }
      return false;
    }

    function getPoiIconForType(typeStr) {
      var t = String(typeStr || '').toLowerCase();
      if (/cafe|coffee|bakery|tea|คาเฟ่|กาแฟ|นมสด/.test(t)) return '☕';
      if (/restaurant|food|bar|pub|fast_food|noodle|thai food|อาหาร|ชาบู|หมูกระทะ|ก๋วยเตี๋ยว/.test(t)) return '🍽️';
      if (/hospital|clinic|pharmacy|doctor|dentist|health|พยาบาล|คลินิก/.test(t)) return '🏥';
      if (/school|university|college|education|วิทยาลัย|โรงเรียน|มหาวิทยา/.test(t)) return '🎓';
      if (/temple|wat|worship|church|mosque|วัด|ศาล/.test(t)) return '🛕';
      if (/mall|shopping|department|plaza|complex|ห้าง|คอมเพล็กซ์/.test(t)) return '🏬';
      if (/market|grocery|supermarket|ตลาด|ซุปเปอร์/.test(t)) return '🛒';
      if (/fuel|gas|petrol|ปั๊ม/.test(t)) return '⛽';
      if (/hotel|resort|hostel|motel|guest|apartment|condo|โรงแรม|รีสอร์ท|คอนโด/.test(t)) return '🏨';
      if (/bank|atm|ธนาคาร/.test(t)) return '🏦';
      if (/convenience|shop|store|mart|7-eleven|เซเว่น|ร้าน/.test(t)) return '🏪';
      if (/bus|station|terminal|airport|train|สถานี|ขนส่ง/.test(t)) return '🚌';
      return '📍';
    }

    function isNoisePoi(typeStr, nameStr) {
      var t = String(typeStr || '').toLowerCase();
      var n = String(nameStr || '').trim();
      if (/\\batm\\b|mailbox|parking|restroom|toilet|public restroom|other professional place|point address|street address|postal/.test(t)) {
        return true;
      }
      if (/^(ตู้เอทีเอ็ม|เอทีเอ็ม|atm\\b|ตู้บัตรเติมเงิน|ตู้เติมเงิน|เคาน์เตอร์เซอร์วิส|ตู้ไปรษณีย์)/i.test(n)) {
        return true;
      }
      return false;
    }

    function classifyPoiTier(typeStr, nameStr) {
      var t = String(typeStr || '').toLowerCase();
      var n = String(nameStr || '').trim();
      if (/\\b(market|farmers market|flea market|marketplace|public_market|shopping center|shopping mall|department store|mall|plaza|hypermarket|supermarket)\\b/.test(t) ||
          /^(ตลาด|ห้างสรรพสินค้า|ห้าง|ศูนย์การค้า|บิ๊กซี|โลตัส|แม็คโคร|เซ็นทรัล|โรบินสัน|เสริมไทย|เดอะมอลล์)/i.test(n)) {
        return 'market_mall';
      }
      if (/\\b(hospital|medical center|university|college|school|temple|place of worship|church|mosque|bus station|train station|airport|terminal|government|city hall|police|post office|park|stadium|sports center|museum|monument|tourist attraction|landmark|library)\\b/.test(t) ||
          /^(โรงพยาบาล|รพ\\.|มหาวิทยาลัย|มมส|มรภ|วิทยาลัย|โรงเรียน|คณะ|วัด|ศาลหลักเมือง|สถานีขนส่ง|บขส|สนามบิน|ที่ว่าการ|เทศบาล|ศาลากลาง|สถานีตำรวจ|สวนสาธารณะ|หอนาฬิกา|สนามกีฬา|หอประชุม|ห้องสมุด|ลานศิลปะ)/i.test(n)) {
        return 'major_venue';
      }
      if (/\\b(building|condo|condominium|apartment|residential area|dormitory|hotel|resort|motel|hostel|guest house|civic|hall)\\b/.test(t) ||
          /^(อาคาร|ตึก|คอนโด|หอพัก|โรงแรม|รีสอร์ท|อพาร์ทเม้นท์|แมนชั่น|หมู่บ้านจัดสรร)/i.test(n)) {
        return 'building';
      }
      return 'shop';
    }

    function pickBestCandidate(list, maxDist) {
      var valid = (list || []).filter(function(c) { return c && c.name && c.dist <= maxDist; });
      if (valid.length === 0) return null;
      valid.sort(function(a, b) {
        var aThai = /[\\u0E00-\\u0E7F]/.test(a.name) ? -8 : 0;
        var bThai = /[\\u0E00-\\u0E7F]/.test(b.name) ? -8 : 0;
        return (a.dist + aThai) - (b.dist + bThai);
      });
      return valid[0];
    }

    // Multi-Source Place & Shop Resolver:
    // - Inside/on a Market or Mall (<= 55m) -> prefers Market/Mall name over hidden stalls inside it
    // - Directly on a standalone Shop/Restaurant/Cafe (<= 18m) -> uses that exact shop name
    // - Not directly on a shop -> uses the enclosing Place/Venue/Building name (Market/Hospital/Campus/Condo/etc.)
    // - Truly unnamed spot -> falls back to clean exact coordinates (isNamed: false)
    function resolvePinPlaceName(lat, lng, callback) {
      var coordsFallback = formatCleanCoords(lat, lng);

      // Step 1: Check registered Dumri partner shops (direct tap <= 14m)
      var bestLocal = null;
      var bestLocalDist = 999999;
      (partnerShops || []).forEach(function(shop) {
        if (typeof shop.lat !== 'number' || typeof shop.lng !== 'number') return;
        var d = haversineMeters(lat, lng, shop.lat, shop.lng);
        if (d <= 14 && d < bestLocalDist) {
          bestLocalDist = d;
          bestLocal = shop.name;
        }
      });
      if (bestLocal) {
        callback({ label: bestLocal, isNamed: true });
        return;
      }

      // Step 2: Query ArcGIS Nearby Places/POIs, ArcGIS Single POI, Nominatim jsonv2, and Photon Reverse in parallel
      var delta = 0.0012;
      var ext = (lng - delta) + ',' + (lat - delta) + ',' + (lng + delta) + ',' + (lat + delta);
      var arcNearbyUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?category=POI&location=' +
        lng + ',' + lat + '&searchExtent=' + ext + '&outFields=PlaceName,Type&maxLocations=15&f=json&langCode=th';
      var arcSingleUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?location=' +
        lng + ',' + lat + '&featureTypes=POI&f=json&langCode=th';
      var nomUrl = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' +
        lat + '&lon=' + lng + '&zoom=18&namedetails=1&addressdetails=1&accept-language=th';
      var phoUrl = 'https://photon.komoot.io/reverse?lat=' + lat + '&lon=' + lng + '&limit=6';

      Promise.all([
        fetchJsonTimeout(arcNearbyUrl, 3200),
        fetchJsonTimeout(arcSingleUrl, 3200),
        fetchJsonTimeout(nomUrl, 3200),
        fetchJsonTimeout(phoUrl, 3200)
      ]).then(function(results) {
        var arcNearby = results[0];
        var arcSingle = results[1];
        var nom = results[2];
        var pho = results[3];

        var marketMallList = [];
        var majorVenueList = [];
        var buildingList = [];
        var shopList = [];
        var enclosingAreaList = [];

        function pushCandidate(name, typeStr, dist) {
          var cleanName = String(name || '').trim();
          if (!cleanName || isGenericAdminOrBlankName(cleanName) || isNoisePoi(typeStr, cleanName)) return;
          var tier = classifyPoiTier(typeStr, cleanName);
          var entry = { name: cleanName, dist: dist, tier: tier };
          if (tier === 'market_mall') marketMallList.push(entry);
          else if (tier === 'major_venue') majorVenueList.push(entry);
          else if (tier === 'building') buildingList.push(entry);
          else shopList.push(entry);
        }

        // Source A1: ArcGIS Nearby POIs (sees BOTH markets/malls/venues AND shops simultaneously!)
        if (arcNearby && Array.isArray(arcNearby.candidates)) {
          arcNearby.candidates.forEach(function(c) {
            if (!c || !c.location || !c.attributes) return;
            var cName = String(c.attributes.PlaceName || '').trim();
            var cType = String(c.attributes.Type || '');
            if (!cName) return;
            var d = haversineMeters(lat, lng, c.location.y, c.location.x);
            if (d <= 105) {
              pushCandidate(cName, cType, d);
            }
          });
        }

        // Source A2: ArcGIS Single Reverse POI (catches Residential Area / Condo / Landmark)
        if (arcSingle && arcSingle.address && arcSingle.location && typeof arcSingle.location.y === 'number' && typeof arcSingle.location.x === 'number') {
          var sAddr = arcSingle.address;
          var sName = String(sAddr.PlaceName || '').trim();
          var sType = String(sAddr.Type || '');
          var sAddrType = String(sAddr.Addr_type || '');
          if (sName && (sAddrType === 'POI' || !sAddrType)) {
            var sDist = haversineMeters(lat, lng, arcSingle.location.y, arcSingle.location.x);
            if (sDist <= 105) {
              pushCandidate(sName, sType, sDist);
            }
          }
        }

        // Source B: Nominatim jsonv2 (named POIs + enclosing polygons like campuses/markets/hospitals)
        if (nom && !nom.error) {
          var nd = nom.namedetails || {};
          var nomName = String(nd['name:th'] || nom.name || nd.name || '').trim();
          var nomCat = String(nom.category || nom.class || '').toLowerCase();
          var nomType = String(nom.type || nom.addresstype || '').toLowerCase();
          var allowedCats = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'craft', 'healthcare', 'historic', 'club', 'building', 'railway', 'aeroway', 'public_transport', 'man_made'];
          var blockedTypes = ['road', 'residential', 'unclassified', 'service', 'track', 'path', 'footway', 'highway', 'street', 'suburb', 'quarter', 'neighbourhood', 'village', 'hamlet', 'town', 'city', 'municipality', 'county', 'state_district', 'state', 'province', 'country', 'postcode'];
          var isNamedPoi = allowedCats.indexOf(nomCat) !== -1 && (nomType !== 'yes' || nomName.length > 0);
          if (nomCat === 'highway' || blockedTypes.indexOf(String(nom.addresstype || '').toLowerCase()) !== -1) {
            isNamedPoi = false;
          }
          if (isNamedPoi && nomName && !isGenericAdminOrBlankName(nomName) && !isNoisePoi(nomType + ' ' + nomCat, nomName)) {
            var nLat = parseFloat(nom.lat);
            var nLng = parseFloat(nom.lon);
            var nomDist = (Number.isFinite(nLat) && Number.isFinite(nLng)) ? haversineMeters(lat, lng, nLat, nLng) : 0;
            if (nomDist <= 105) {
              pushCandidate(nomName, nomType + ' ' + nomCat, nomDist);
            } else if (Array.isArray(nom.boundingbox) && nom.boundingbox.length === 4) {
              var sLatB = parseFloat(nom.boundingbox[0]);
              var nLatB = parseFloat(nom.boundingbox[1]);
              var wLngB = parseFloat(nom.boundingbox[2]);
              var eLngB = parseFloat(nom.boundingbox[3]);
              var spanM = haversineMeters(sLatB, wLngB, nLatB, eLngB);
              if (lat >= sLatB && lat <= nLatB && lng >= wLngB && lng <= eLngB && spanM <= 300) {
                enclosingAreaList.push({ name: nomName, dist: spanM, tier: 'enclosing_area' });
              }
            }
          }
        }

        // Source C: Photon Reverse (OSM buildings & venues)
        if (pho && Array.isArray(pho.features)) {
          var phoAllowed = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'craft', 'healthcare', 'historic', 'club', 'building', 'railway', 'public_transport'];
          pho.features.forEach(function(feat) {
            var props = feat && feat.properties ? feat.properties : {};
            var geom = feat && feat.geometry && Array.isArray(feat.geometry.coordinates) ? feat.geometry.coordinates : null;
            var pName = String(props.name || '').trim();
            var pKey = String(props.osm_key || '').toLowerCase();
            var pVal = String(props.osm_value || '').toLowerCase();
            if (!geom || !pName || phoAllowed.indexOf(pKey) === -1) return;
            var pDist = haversineMeters(lat, lng, geom[1], geom[0]);
            if (pDist <= 65) {
              pushCandidate(pName, pVal + ' ' + pKey, pDist);
            }
          });
        }

        // Priority 1: Pin is directly inside a Market or Mall (<= 45m) -> use Market/Mall name (not a stall inside it!)
        var winner = pickBestCandidate(marketMallList, 45);
        // Priority 2: Pin is directly on a Major Public Venue (Hospital/Temple/School/Faculty/Park/Station <= 40m)
        if (!winner) winner = pickBestCandidate(majorVenueList, 40);
        // Priority 3: Pin is directly on a specific standalone Shop/Restaurant/Cafe (strict direct hit <= 12m)
        if (!winner) winner = pickBestCandidate(shopList, 12);
        // Priority 4: Pin is directly on a Condo/Dorm/Building/Hotel (<= 28m) or compact named compound (<= 300m)
        if (!winner) winner = pickBestCandidate(buildingList, 28);
        if (!winner) winner = pickBestCandidate(enclosingAreaList, 300);

        if (winner && winner.name) {
          callback({ label: winner.name, isNamed: true });
          return;
        }

        // Priority 5: Truly unnamed point -> show clean exact coordinates
        callback({ label: coordsFallback, isNamed: false });
      }).catch(function() {
        callback({ label: coordsFallback, isNamed: false });
      });
    }

    function pinPickupAt(lat, lng, explicitName) {
      customPickupSet = true;
      hasUserPannedMap = true;
      pickup = [lat, lng];
      pickupMarker.setLatLng(pickup);
      var mySeq = ++pickupResolveSeq;

      if (explicitName) {
        isResolvingPickup = false;
        pickupLabel = explicitName;
        pickupLabelMode = isCoordOnlyText(explicitName) ? 'coords' : 'named';
        pickupMarker.setIcon(L.divIcon({ className: '', html: buildPickupIconHtml(pickupLabel, pickupLabelMode), iconSize: [1, 1] }));
        lastEmittedPickup = { lat: lat, lng: lng, label: pickupLabel };
        sendRideMsg({ type: 'DUMRI_MAP_SET_PICKUP', lat: lat, lng: lng, label: pickupLabel });
        updateShortestRoadRoute();
        return;
      }

      isResolvingPickup = true;
      pickupLabel = 'กำลังค้นหาชื่อสถานที่...';
      pickupLabelMode = 'loading';
      pickupMarker.setIcon(L.divIcon({ className: '', html: buildPickupIconHtml(pickupLabel, 'loading'), iconSize: [1, 1] }));
      updateShortestRoadRoute();

      resolvePinPlaceName(lat, lng, function(res) {
        if (mySeq !== pickupResolveSeq) return;
        isResolvingPickup = false;
        pickupLabel = res.label;
        pickupLabelMode = res.isNamed ? 'named' : 'coords';
        pickupMarker.setIcon(L.divIcon({ className: '', html: buildPickupIconHtml(pickupLabel, pickupLabelMode), iconSize: [1, 1] }));
        lastEmittedPickup = { lat: lat, lng: lng, label: pickupLabel };
        sendRideMsg({ type: 'DUMRI_MAP_SET_PICKUP', lat: lat, lng: lng, label: pickupLabel });
      });
    }

    function pinDestinationAt(lat, lng, explicitName) {
      hasUserPannedMap = true;
      dest = [lat, lng];
      var mySeq = ++destResolveSeq;

      if (explicitName) {
        isResolvingDest = false;
        destLabel = explicitName;
        destLabelMode = isCoordOnlyText(explicitName) ? 'coords' : 'named';
        createOrUpdateDestMarker(dest, destLabel, destLabelMode);
        lastEmittedDest = { lat: lat, lng: lng, label: destLabel };
        sendRideMsg({ type: 'DUMRI_MAP_SET_DEST', lat: lat, lng: lng, label: destLabel });
        updateShortestRoadRoute();
        return;
      }

      isResolvingDest = true;
      destLabel = 'กำลังค้นหาชื่อสถานที่...';
      destLabelMode = 'loading';
      createOrUpdateDestMarker(dest, destLabel, 'loading');
      updateShortestRoadRoute();

      resolvePinPlaceName(lat, lng, function(res) {
        if (mySeq !== destResolveSeq) return;
        isResolvingDest = false;
        destLabel = res.label;
        destLabelMode = res.isNamed ? 'named' : 'coords';
        createOrUpdateDestMarker(dest, destLabel, destLabelMode);
        lastEmittedDest = { lat: lat, lng: lng, label: destLabel };
        sendRideMsg({ type: 'DUMRI_MAP_SET_DEST', lat: lat, lng: lng, label: destLabel });
      });
    }

    var routeCalloutMarker = null;
    var lastRouteMetrics = null;

    function buildGoogleRouteCalloutHtml(durMin, distKm) {
      var durText = durMin >= 60
        ? Math.floor(durMin / 60) + ' ชม.' + (durMin % 60 > 0 ? ' ' + (durMin % 60) + ' นาที' : '')
        : durMin + ' นาที';
      var vehicleSvg = isCarMode
        ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="#188038" style="flex-shrink:0;">' +
            '<path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/>' +
          '</svg>'
        : '<svg width="15" height="15" viewBox="0 0 24 24" fill="#188038" style="flex-shrink:0;">' +
            '<path d="M19.44 9.03L15.41 5H11v2h3.59l2 2H5c-2.8 0-5 2.2-5 5s2.2 5 5 5c2.46 0 4.45-1.69 4.9-4h1.65l2.77-2.77c-.21.54-.32 1.14-.32 1.77 0 2.8 2.2 5 5 5s5-2.2 5-5c0-2.65-1.97-4.77-4.56-4.97zM7.82 15C7.4 16.15 6.28 17 5 17c-1.63 0-3-1.37-3-3s1.37-3 3-3c1.28 0 2.4.85 2.82 2H5v2h2.82zM19 17c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"/>' +
          '</svg>';
      return '<div class="gmap-route-callout">' +
        '<div class="gmap-route-top">' +
          vehicleSvg +
          '<span class="gmap-route-time">' + durText + '</span>' +
        '</div>' +
        '<div class="gmap-route-meta">' + distKm + ' กม. • เส้นทางสั้นที่สุด</div>' +
      '</div>';
    }

    // Draw OSRM Shortest Road Route (From Pickup -> Destination, plus dashed yellow road line from Real Rider GPS -> Pickup if separated)
    function updateShortestRoadRoute() {
      if (!dest) {
        routeLayerGroup.clearLayers();
        routeCalloutMarker = null;
        lastRouteMetrics = null;
        return;
      }
      var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' +
        pickup[1] + ',' + pickup[0] + ';' + dest[1] + ',' + dest[0] +
        '?overview=full&geometries=geojson&alternatives=true';

      fetch(osrmUrl)
        .then(function(res) { return res.json(); })
        .then(function(data) {
          routeLayerGroup.clearLayers();
          routeCalloutMarker = null;
          if (data && data.routes && data.routes.length > 0) {
            var shortestRoute = data.routes[0];
            for (var i = 1; i < data.routes.length; i++) {
              if (data.routes[i].distance < shortestRoute.distance) {
                shortestRoute = data.routes[i];
              }
            }
            var coords = shortestRoute.geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
            var distKm = Number((shortestRoute.distance / 1000).toFixed(1));
            var durMin = Math.max(1, Math.ceil(shortestRoute.duration / 60));
            lastRouteMetrics = { durMin: durMin, distKm: distKm };

            L.polyline(coords, { color: '#B45309', weight: 9, opacity: 0.85, lineJoin: 'round', lineCap: 'round' }).addTo(routeLayerGroup);
            L.polyline(coords, { color: '#FACC15', weight: 5.5, opacity: 1, lineJoin: 'round', lineCap: 'round' }).addTo(routeLayerGroup);

            var midIdx = Math.floor(coords.length / 2);
            var midPt = coords[midIdx] || pickup;
            routeCalloutMarker = L.marker(midPt, {
              icon: L.divIcon({
                className: '',
                html: buildGoogleRouteCalloutHtml(durMin, distKm),
                iconSize: [1, 1]
              }),
              zIndexOffset: 850
            }).addTo(routeLayerGroup);

            sendRideMsg({
              type: 'DUMRI_OSRM_SHORTEST_ROUTE',
              distanceKm: distKm,
              durationMin: durMin
            });
          }

          // Also if Master Rider (real device GPS) is at a different coordinate from Pickup, draw shortest road path from Rider -> Pickup
          var dRiderToPickup = Math.abs(realDeviceRider[0] - pickup[0]) + Math.abs(realDeviceRider[1] - pickup[1]);
          if (dRiderToPickup > 0.0003) {
            var riderToPickupUrl = 'https://router.project-osrm.org/route/v1/driving/' +
              realDeviceRider[1] + ',' + realDeviceRider[0] + ';' + pickup[1] + ',' + pickup[0] +
              '?overview=full&geometries=geojson';
            fetch(riderToPickupUrl)
              .then(function(r2) { return r2.json(); })
              .then(function(d2) {
                if (d2 && d2.routes && d2.routes.length > 0) {
                  var rCoords = d2.routes[0].geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
                  L.polyline(rCoords, { color: '#111827', weight: 4, dashArray: '6, 6', opacity: 0.75 }).addTo(routeLayerGroup);
                }
              }).catch(function(){});
          }
        });
    }

    // 1-shot GPS capture on map load (no continuous watchPosition)
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        function(pos) {
          var lat = pos.coords.latitude;
          var lng = pos.coords.longitude;
          var hdg = pos.coords.heading || 0;
          var acc = pos.coords.accuracy || null;
          realDeviceRider = [lat, lng];
          realDeviceHeading = hdg;

          if (masterRiderMarker) {
            masterRiderMarker.setLatLng(realDeviceRider);
            masterRiderMarker.setIcon(L.divIcon({
              className: '',
              html: buildMasterRiderHtml(lat, lng, hdg),
              iconSize: [1, 1]
            }));
          }

          // Automatically sync and center pickup marker to real customer GPS if user hasn't placed a custom pickup pin
          if (!customPickupSet) {
            pickup = [lat, lng];
            pickupMarker.setLatLng(pickup);
            if (!hasEverCentered || (!hasUserPannedMap && !dest)) {
              hasEverCentered = true;
              try {
                map.setView(pickup, 16);
              } catch(err) {
                try { map.panTo(pickup); } catch(e) {}
              }
            }
          }

          sendRideMsg({
            type: 'DUMRI_IFRAME_REAL_GPS',
            lat: lat,
            lng: lng,
            heading: hdg,
            accuracy: acc
          });
        },
        function() {},
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    }

    pickupMarker.on('dragend', function(e) {
      var pos = e.target.getLatLng();
      pinPickupAt(pos.lat, pos.lng, null);
    });

    map.on('click', function(e) {
      if (isDispatched) return;
      var lat = e.latlng.lat;
      var lng = e.latlng.lng;

      if (activePinMode === 'pickup') {
        pinPickupAt(lat, lng, null);
      } else {
        pinDestinationAt(lat, lng, null);
      }
    });

    // Handle updates dispatched from parent React window or Native WebView
    function handleHostMessageData(d) {
      if (!d) return;
      if (typeof d === 'string') {
        try { d = JSON.parse(d); } catch(err) { return; }
      }
      if (typeof d !== 'object') return;
      if (d.type === 'DUMRI_HOST_UPDATE_DEST' && typeof d.lat === 'number') {
        var isEchoDest = dest &&
          Math.abs(dest[0] - d.lat) < 0.00005 &&
          Math.abs(dest[1] - d.lng) < 0.00005;
        if (isEchoDest && !d.forcePan) {
          if (!isResolvingDest && d.label && d.label !== destLabel) {
            destLabel = d.label;
            destLabelMode = isCoordOnlyText(destLabel) ? 'coords' : 'named';
            createOrUpdateDestMarker(dest, destLabel, destLabelMode);
          }
          return;
        }
        dest = [d.lat, d.lng];
        if (d.label && !isResolvingDest) {
          destLabel = d.label;
          destLabelMode = isCoordOnlyText(destLabel) ? 'coords' : 'named';
        }
        createOrUpdateDestMarker(dest, destLabel, destLabelMode);
        updateShortestRoadRoute();
        if (d.forcePan) {
          try { map.panTo(dest); } catch(err) {}
        } else if (!hasUserPannedMap && pickup && dest) {
          try {
            map.fitBounds(L.latLngBounds([pickup, dest]), { padding: [50, 50], maxZoom: 17 });
          } catch(err) {}
        }
      } else if (d.type === 'DUMRI_HOST_UPDATE_PICKUP' && typeof d.lat === 'number') {
        var isEchoPickup = pickup &&
          Math.abs(pickup[0] - d.lat) < 0.00005 &&
          Math.abs(pickup[1] - d.lng) < 0.00005;
        if (isEchoPickup && !d.forcePan) {
          if (!isResolvingPickup && d.label && d.label !== pickupLabel && !customPickupSet) {
            pickupLabel = d.label;
            pickupLabelMode = isCoordOnlyText(pickupLabel) ? 'coords' : 'named';
            pickupMarker.setIcon(L.divIcon({ className: '', html: buildPickupIconHtml(pickupLabel, pickupLabelMode), iconSize: [1, 1] }));
          }
          return;
        }
        pickup = [d.lat, d.lng];
        pickupMarker.setLatLng(pickup);
        if (d.label && !isResolvingPickup) {
          pickupLabel = d.label;
          pickupLabelMode = isCoordOnlyText(pickupLabel) ? 'coords' : 'named';
          pickupMarker.setIcon(L.divIcon({ className: '', html: buildPickupIconHtml(pickupLabel, pickupLabelMode), iconSize: [1, 1] }));
        }
        updateShortestRoadRoute();
        if (d.forcePan || !hasEverCentered || (!hasUserPannedMap && !dest)) {
          hasEverCentered = true;
          if (d.forcePan) {
            hasUserPannedMap = false;
            customPickupSet = false;
          }
          try {
            map.setView(pickup, 16);
          } catch(err) {
            try { map.panTo(pickup); } catch(e) {}
          }
        }
      } else if (d.type === 'DUMRI_HOST_SET_MODE') {
        setPinMode(d.mode);
      } else if (d.type === 'DUMRI_HOST_SET_VEHICLE') {
        isCarMode = d.vehicle === 'car';
        renderNearbyAvailableRiders();
        if (routeCalloutMarker && lastRouteMetrics) {
          routeCalloutMarker.setIcon(L.divIcon({
            className: '',
            html: buildGoogleRouteCalloutHtml(lastRouteMetrics.durMin, lastRouteMetrics.distKm),
            iconSize: [1, 1]
          }));
        }
      } else if (d.type === 'DUMRI_HOST_UPDATE_RIDERS' && Array.isArray(d.riders)) {
        nearbyRiders = d.riders;
        renderNearbyAvailableRiders();
      } else if (d.type === 'DUMRI_HOST_UPDATE_SHOPS' && Array.isArray(d.shops)) {
        partnerShops = d.shops;
      } else if (d.type === 'DUMRI_HOST_TRIGGER_SEARCH') {
        toggleSearchBox(true);
      }
    }

    window.addEventListener('message', function(e) {
      handleHostMessageData(e.data);
    });
    document.addEventListener('message', function(e) {
      handleHostMessageData(e.data);
    });

    var activeSearchTarget = activePinMode || 'destination';
    var searchDebounceTimer = null;
    var searchReqSeq = 0;

    function resetSearchResultsBox() {
      var container = document.getElementById('search-results-box');
      if (!container) return;
      container.innerHTML = '';
      container.style.display = 'none';
    }

    function toggleSearchBox(forceOpen) {
      var panel = document.getElementById('map-search-panel');
      if (!panel) return;
      var isHidden = panel.classList.contains('hidden');
      var shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : isHidden;
      if (shouldOpen) {
        panel.classList.remove('hidden');
        setSearchTarget(activePinMode === 'pickup' ? 'pickup' : 'destination');
        var input = document.getElementById('search-input-field');
        if (input) {
          if (!input.value.trim()) {
            resetSearchResultsBox();
          }
          setTimeout(function() { input.focus(); }, 150);
        }
      } else {
        panel.classList.add('hidden');
      }
    }

    function closeSearchBox() {
      var panel = document.getElementById('map-search-panel');
      if (panel) panel.classList.add('hidden');
    }

    function setSearchTarget(target) {
      activeSearchTarget = target;
      var btnP = document.getElementById('target-btn-pickup');
      var btnD = document.getElementById('target-btn-dest');
      if (btnP && btnD) {
        if (target === 'pickup') {
          btnP.classList.add('active');
          btnD.classList.remove('active');
        } else {
          btnD.classList.add('active');
          btnP.classList.remove('active');
        }
      }
    }

    function clearSearchText() {
      var input = document.getElementById('search-input-field');
      var clearBtn = document.getElementById('search-clear-btn');
      if (input) {
        input.value = '';
        input.focus();
      }
      if (clearBtn) clearBtn.style.display = 'none';
      searchReqSeq++;
      resetSearchResultsBox();
    }

    function handleSearchKey(event) {
      if (event.key === 'Enter') {
        var firstItem = document.querySelector('.search-item');
        if (firstItem) firstItem.click();
      } else if (event.key === 'Escape') {
        closeSearchBox();
      }
    }

    function getReferenceCoords() {
      var pinned = (activeSearchTarget === 'pickup' && pickup) ? pickup : (dest || pickup);
      if (pinned && Number.isFinite(pinned[0]) && Number.isFinite(pinned[1])) {
        return pinned;
      }
      if (realDeviceRider && Number.isFinite(realDeviceRider[0]) && Number.isFinite(realDeviceRider[1])) {
        return realDeviceRider;
      }
      return [16.9688, 103.2185];
    }

    function handleSearchType(query) {
      var clearBtn = document.getElementById('search-clear-btn');
      if (clearBtn) {
        clearBtn.style.display = (query && query.length > 0) ? 'flex' : 'none';
      }

      var rawTrimmed = (query || '').trim();
      var q = rawTrimmed.toLowerCase();
      if (!q) {
        searchReqSeq++;
        resetSearchResultsBox();
        return;
      }

      // Direct coordinate search (e.g., "16.9688, 103.2185")
      var coordMatch = rawTrimmed.match(/^(-?\\d+(?:\\.\\d+)?)\\s*[,\\s]+\\s*(-?\\d+(?:\\.\\d+)?)$/);
      if (coordMatch) {
        var pLat = parseFloat(coordMatch[1]);
        var pLng = parseFloat(coordMatch[2]);
        if (Number.isFinite(pLat) && Number.isFinite(pLng) && Math.abs(pLat) <= 90 && Math.abs(pLng) <= 180) {
          searchReqSeq++;
          renderSearchResults([{
            name: formatCleanCoords(pLat, pLng),
            sub: 'ไปยังพิกัดที่ระบุ (ตรวจชื่อร้าน/สถานที่อัตโนมัติ)',
            lat: pLat,
            lng: pLng,
            icon: '🧭',
            isDirectCoord: true
          }], 'พิกัดตรงตามที่พิมพ์', rawTrimmed);
          return;
        }
      }

      var localMatches = (partnerShops || []).filter(function(l) {
        return String(l.name || '').toLowerCase().indexOf(q) !== -1 ||
          String(l.sub || '').toLowerCase().indexOf(q) !== -1;
      });

      renderSearchResults(localMatches, 'กำลังค้นหาร้านค้าและสถานที่ใกล้คุณ...', rawTrimmed);

      clearTimeout(searchDebounceTimer);
      var myReq = ++searchReqSeq;
      searchDebounceTimer = setTimeout(function() {
        var ref = getReferenceCoords();
        var enc = encodeURIComponent(rawTrimmed);
        var latD = 25 / 111;
        var lngD = 25 / (111 * Math.max(0.15, Math.cos((ref[0] * Math.PI) / 180)));
        var ext = (ref[1] - lngD).toFixed(5) + ',' + (ref[0] - latD).toFixed(5) + ',' + (ref[1] + lngD).toFixed(5) + ',' + (ref[0] + latD).toFixed(5);
        var viewbox = (ref[1] - lngD).toFixed(5) + ',' + (ref[0] + latD).toFixed(5) + ',' + (ref[1] + lngD).toFixed(5) + ',' + (ref[0] - latD).toFixed(5);
        var poiLatD = 8 / 111;
        var poiLngD = 8 / (111 * Math.max(0.15, Math.cos((ref[0] * Math.PI) / 180)));
        var poiExt = (ref[1] - poiLngD).toFixed(5) + ',' + (ref[0] - poiLatD).toFixed(5) + ',' + (ref[1] + poiLngD).toFixed(5) + ',' + (ref[0] + poiLatD).toFixed(5);
        var allowFar = /(กรุงเทพ|กทม|เชียงใหม่|เชียงราย|ภูเก็ต|พัทยา|ชลบุรี|ระยอง|ขอนแก่น|โคราช|นครราชสีมา|อุบลราชธานี|อุบล|ยโสธร|มุกดาหาร|ร้อยเอ็ด|สกลนคร|หนองคาย|นครพนม|บึงกาฬ|เลย|หนองบัวลำภู|อำนาจเจริญ|ศรีสะเกษ|สุรินทร์|บุรีรัมย์|ชัยภูมิ|นครสวรรค์|พิษณุโลก|สงขลา|หาดใหญ่|สุราษฎร์|กระบี่|อยุธยา|นนทบุรี|ปทุมธานี|สมุทรปราการ|อุดรธานี|กาฬสินธุ์|มหาสารคาม)/.test(rawTrimmed);

        function getSearchStem(text) {
          var s = String(text || '').trim();
          if (s.indexOf('ตลาดสด') !== -1) return 'ตลาด';
          if (s.indexOf('เซเว่น') !== -1 || s.indexOf('7-11') !== -1) return '7-Eleven';
          if (s.indexOf('ซีเจ') !== -1) return 'CJ';
          if (s.indexOf('โลตัส') !== -1) return "Lotus's";
          if (s.indexOf('บิ๊กซี') !== -1) return 'Big C';
          if (s.indexOf('ปตท') !== -1) return 'PTT';
          var stripped = s.replace(/^(ร้านค้า|ร้าน)\\s*/, '').trim();
          return (stripped && stripped !== s && stripped.length >= 3) ? stripped : '';
        }
        var secondaryStem = getSearchStem(rawTrimmed);

        function computeSimpleSim(nameStr, addrStr) {
          var nLow = String(nameStr || '').toLowerCase().replace(/\\s+/g, '');
          var qLow = q.replace(/\\s+/g, '');
          if (!nLow || !qLow) return 0;
          if (nLow === qLow) return 1.0;
          if (nLow.indexOf(qLow) === 0) return 0.92;
          if (nLow.indexOf(qLow) !== -1 || qLow.indexOf(nLow) !== -1) return 0.82;
          if (secondaryStem) {
            var vLow = secondaryStem.toLowerCase().replace(/\\s+/g, '');
            if (vLow && (nLow.indexOf(vLow) !== -1 || vLow.indexOf(nLow) !== -1)) return 0.68;
          }
          if (String(addrStr || '').toLowerCase().replace(/\\s+/g, '').indexOf(qLow) !== -1) return 0.35;
          return 0.25;
        }

        // 1) ArcGIS Suggest (bounded by searchExtent + distance=25000) -> resolve top 4 via magicKey
        var suggestUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest?text=' +
          enc + '&location=' + ref[1] + ',' + ref[0] + '&searchExtent=' + ext + '&distance=25000&countryCode=THA&maxSuggestions=5&f=json';

        var arcSuggestPromise = fetchJsonTimeout(suggestUrl, 3200).then(function(sData) {
          var sugs = (sData && Array.isArray(sData.suggestions)) ? sData.suggestions.slice(0, 4) : [];
          if (sugs.length === 0) return [];
          return Promise.all(sugs.map(function(s) {
            if (!s || !s.magicKey || !s.text) return Promise.resolve(null);
            var resUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=' +
              encodeURIComponent(s.text) + '&magicKey=' + encodeURIComponent(s.magicKey) +
              '&outFields=PlaceName,Place_addr,Type,Addr_type&f=json&langCode=th';
            return fetchJsonTimeout(resUrl, 2800).then(function(cData) {
              var cand = cData && Array.isArray(cData.candidates) && cData.candidates[0];
              if (!cand || !cand.location) return null;
              var attrs = cand.attributes || {};
              var title = String(attrs.PlaceName || s.text.split(',')[0] || '').trim();
              var addr = String(attrs.Place_addr || cand.address || s.text || 'ประเทศไทย').trim();
              if (!title) return null;
              return {
                name: title,
                sub: addr,
                lat: cand.location.y,
                lng: cand.location.x,
                icon: getPoiIconForType(attrs.Type || title),
                priority: 1
              };
            });
          })).then(function(list) { return list.filter(Boolean); });
        });

        // 2) ArcGIS FindAddressCandidates (bounded by searchExtent + distance=25000)
        var arcFindUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=' +
          enc + '&location=' + ref[1] + ',' + ref[0] + '&searchExtent=' + ext + '&distance=25000&countryCode=THA&outFields=PlaceName,Place_addr,Type,Addr_type&maxLocations=6&f=json&langCode=th';
        var arcFindPromise = fetchJsonTimeout(arcFindUrl, 3200).then(function(data) {
          var cands = (data && Array.isArray(data.candidates)) ? data.candidates : [];
          return cands.map(function(c) {
            if (!c || !c.location) return null;
            var attrs = c.attributes || {};
            var title = String(attrs.PlaceName || (c.address || '').split(',')[0] || '').trim();
            var addr = String(attrs.Place_addr || c.address || 'ประเทศไทย').trim();
            if (!title) return null;
            return {
              name: title,
              sub: addr,
              lat: c.location.y,
              lng: c.location.x,
              icon: getPoiIconForType(attrs.Type || title),
              priority: 2
            };
          }).filter(Boolean);
        });

        // 2b) Nearby POI scan around pin (catches similar-named local markets/shops)
        var arcPoiUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?category=POI&location=' +
          ref[1] + ',' + ref[0] + '&searchExtent=' + poiExt + '&outFields=PlaceName,Place_addr,Type&maxLocations=20&f=json&langCode=th';
        var arcPoiPromise = fetchJsonTimeout(arcPoiUrl, 3200).then(function(data) {
          var cands = (data && Array.isArray(data.candidates)) ? data.candidates : [];
          return cands.map(function(c) {
            if (!c || !c.location) return null;
            var attrs = c.attributes || {};
            var title = String(attrs.PlaceName || '').trim();
            var addr = String(attrs.Place_addr || c.address || 'ใกล้จุดปักหมุด').trim();
            if (!title || computeSimpleSim(title, addr) < 0.35) return null;
            return {
              name: title,
              sub: addr,
              lat: c.location.y,
              lng: c.location.x,
              icon: getPoiIconForType(attrs.Type || title),
              priority: 2
            };
          }).filter(Boolean);
        });

        // 3) Nominatim jsonv2 (bounded viewbox + bounded=1 around pin)
        var nomUrl = 'https://nominatim.openstreetmap.org/search?format=jsonv2&q=' +
          enc + '&countrycodes=th&viewbox=' + viewbox + '&bounded=1&limit=6&namedetails=1&accept-language=th';
        var nomPromise = fetchJsonTimeout(nomUrl, 3200).then(function(data) {
          return (Array.isArray(data) ? data : []).map(function(item) {
            var nd = item.namedetails || {};
            var parts = (item.display_name || '').split(',');
            var title = String(nd['name:th'] || item.name || parts[0] || rawTrimmed).trim();
            var sub = parts.slice(1, 4).join(',').trim() || 'ประเทศไทย';
            var latV = parseFloat(item.lat);
            var lngV = parseFloat(item.lon);
            if (!Number.isFinite(latV) || !Number.isFinite(lngV)) return null;
            return {
              name: title,
              sub: sub,
              lat: latV,
              lng: lngV,
              icon: getPoiIconForType((item.type || '') + ' ' + (item.category || '') + ' ' + title),
              priority: 3
            };
          }).filter(Boolean);
        });

        // Optional secondary Thai stem search on Nominatim bounded viewbox (e.g. "ตลาดสด" -> "ตลาด")
        var stemNomPromise = secondaryStem
          ? fetchJsonTimeout(
              'https://nominatim.openstreetmap.org/search?format=jsonv2&q=' + encodeURIComponent(secondaryStem) +
              '&countrycodes=th&viewbox=' + viewbox + '&bounded=1&limit=5&namedetails=1&accept-language=th',
              3200
            ).then(function(data) {
              return (Array.isArray(data) ? data : []).map(function(item) {
                var nd = item.namedetails || {};
                var parts = (item.display_name || '').split(',');
                var title = String(nd['name:th'] || item.name || parts[0] || secondaryStem).trim();
                var sub = parts.slice(1, 4).join(',').trim() || 'ประเทศไทย';
                var latV = parseFloat(item.lat);
                var lngV = parseFloat(item.lon);
                if (!Number.isFinite(latV) || !Number.isFinite(lngV)) return null;
                return {
                  name: title,
                  sub: sub,
                  lat: latV,
                  lng: lngV,
                  icon: getPoiIconForType((item.type || '') + ' ' + (item.category || '') + ' ' + title),
                  priority: 3
                };
              }).filter(Boolean);
            })
          : Promise.resolve([]);

        // 4) Photon (bounded bbox OSM autocomplete biased to pin)
        var phoUrl = 'https://photon.komoot.io/api/?q=' + enc + '&lat=' + ref[0] + '&lon=' + ref[1] + '&bbox=' + ext + '&limit=6';
        var phoPromise = fetchJsonTimeout(phoUrl, 3200).then(function(data) {
          var feats = (data && Array.isArray(data.features)) ? data.features : [];
          return feats.map(function(f) {
            var p = f && f.properties ? f.properties : {};
            var g = f && f.geometry && Array.isArray(f.geometry.coordinates) ? f.geometry.coordinates : null;
            if (!g || !p.name) return null;
            if (p.countrycode && String(p.countrycode).toUpperCase() !== 'TH') return null;
            var subParts = [p.street, p.district, p.city, p.state].filter(Boolean);
            return {
              name: String(p.name).trim(),
              sub: subParts.join(', ') || 'ประเทศไทย',
              lat: g[1],
              lng: g[0],
              icon: getPoiIconForType((p.osm_value || '') + ' ' + (p.osm_key || '') + ' ' + p.name),
              priority: 3
            };
          }).filter(Boolean);
        });

        Promise.all([arcSuggestPromise, arcFindPromise, arcPoiPromise, nomPromise, stemNomPromise, phoPromise]).then(function(groups) {
          if (myReq !== searchReqSeq) return;
          var merged = localMatches.map(function(m) {
            return { name: m.name, sub: m.sub, lat: m.lat, lng: m.lng, icon: m.icon || '🏪', priority: 0 };
          });
          groups.forEach(function(g) {
            if (Array.isArray(g)) merged = merged.concat(g);
          });

          // Deduplicate by normalized name + nearby coords (< 150m) & drop faraway results (> 35 km)
          var unique = [];
          merged.forEach(function(item) {
            if (!item || !item.name || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
            var distKm = haversineMeters(ref[0], ref[1], item.lat, item.lng) / 1000;
            if (!allowFar && distKm > 35) return;
            var norm = item.name.toLowerCase().replace(/\\s+/g, '');
            var isDup = unique.some(function(ex) {
              var exNorm = ex.name.toLowerCase().replace(/\\s+/g, '');
              var sameCoord = haversineMeters(item.lat, item.lng, ex.lat, ex.lng) < 150;
              return (exNorm === norm && sameCoord) || (exNorm === norm && ex.sub === item.sub);
            });
            if (!isDup) {
              item._distKm = distKm;
              item._sim = computeSimpleSim(item.name, item.sub);
              unique.push(item);
            }
          });

          // Rank by combined name similarity + pin proximity
          unique.sort(function(a, b) {
            var scoreA = a._sim * 10 - Math.min(a._distKm, 35) * 0.25;
            var scoreB = b._sim * 10 - Math.min(b._distKm, 35) * 0.25;
            if (Math.abs(scoreB - scoreA) > 0.05) return scoreB - scoreA;
            return a._distKm - b._distKm;
          });

          renderSearchResults(unique.slice(0, 12), 'สถานที่ใกล้จุดปักหมุด: "' + rawTrimmed + '"', rawTrimmed);
        }).catch(function() {
          if (myReq !== searchReqSeq) return;
          renderSearchResults(localMatches, 'ผลการค้นหา: "' + rawTrimmed + '"', rawTrimmed);
        });
      }, 250);
    }

    function renderSearchResults(items, headerText, currentQuery) {
      var container = document.getElementById('search-results-box');
      if (!container) return;
      container.style.display = 'block';

      var html = '<div style="font-size: 10.5px; font-weight: 800; color: #6B7280; padding: 4px 8px 6px 8px;">' + escapeHtml(headerText) + '</div>';

      if (!items || items.length === 0) {
        html += '<div style="padding: 12px; text-align: center; color: #9CA3AF; font-size: 12px;">ไม่พบสถานที่ใกล้เคียง กรุณาลองพิมพ์ชื่ออื่น หรือพิมพ์พิกัด เช่น 16.9688, 103.2185</div>';
      } else {
        var ref = getReferenceCoords();
        items.forEach(function(item) {
          var distText = '';
          if (ref && Number.isFinite(ref[0]) && Number.isFinite(Number(item.lat))) {
            var dKmNum = haversineMeters(ref[0], ref[1], Number(item.lat), Number(item.lng)) / 1000;
            distText = dKmNum < 1 ? Math.round(dKmNum * 1000) + ' ม.' : dKmNum.toFixed(1) + ' กม.';
          }

          var encName = encodeURIComponent(item.name || '');
          var dispName = escapeHtml(item.name || '');
          var dispSub = escapeHtml(item.sub || '');
          var dispIcon = escapeHtml(item.icon || '📍');
          var safeLat = Number.isFinite(Number(item.lat)) ? Number(item.lat) : 0;
          var safeLng = Number.isFinite(Number(item.lng)) ? Number(item.lng) : 0;
          var directCoordFlag = item.isDirectCoord ? '1' : '0';

          html += '<div class="search-item" data-name="' + escapeHtml(encName) + '" data-lat="' + safeLat + '" data-lng="' + safeLng + '" data-coord="' + directCoordFlag + '" onclick="selectSearchItemEl(this)">' +
            '<span class="search-item-icon">' + dispIcon + '</span>' +
            '<div class="search-item-info">' +
              '<div class="search-item-top">' +
                '<span class="search-item-title">' + dispName + '</span>' +
                (distText ? '<span class="search-item-dist">' + escapeHtml(distText) + '</span>' : '') +
              '</div>' +
              '<div class="search-item-sub">' + dispSub + '</div>' +
            '</div>' +
          '</div>';
        });
      }

      if (currentQuery) {
        var gmapsUrl = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(currentQuery);
        html += '<a class="google-maps-external-btn" href="' + gmapsUrl + '" target="_blank" rel="noopener noreferrer">' +
          '<span>🌐 เปิดค้นหา "' + escapeHtml(currentQuery) + '" บน Google Maps</span>' +
        '</a>';
      }

      container.innerHTML = html;
    }

    function selectSearchItemEl(el) {
      if (!el) return;
      var name = decodeURIComponent(el.getAttribute('data-name') || '');
      var latVal = parseFloat(el.getAttribute('data-lat') || '0');
      var lngVal = parseFloat(el.getAttribute('data-lng') || '0');
      var isDirectCoord = el.getAttribute('data-coord') === '1';
      selectSearchResult(name, latVal, lngVal, isDirectCoord);
    }

    function selectSearchResult(placeName, latVal, lngVal, isDirectCoord) {
      if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) return;
      hasUserPannedMap = true;
      showSearchFocusPulse(latVal, lngVal);

      if (activeSearchTarget === 'pickup') {
        pinPickupAt(latVal, lngVal, isDirectCoord ? null : placeName);
        try { map.flyTo([latVal, lngVal], 17, { duration: 0.75 }); } catch(e) {}
      } else {
        pinDestinationAt(latVal, lngVal, isDirectCoord ? null : placeName);
        try { map.flyTo([latVal, lngVal], 17, { duration: 0.75 }); } catch(e) {}
      }
      closeSearchBox();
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
   * - For PromptPay: order starts in `pending_payment` (unpaid/pending) until server Edge Function `auto-verify-slip` verifies & marks paid atomically.
   * - For Cash: order starts in `placed` (unpaid) with `rider_id = null` until a real rider accepts.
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
    if (!destCoords || !hasSelectedDestination) {
      throw new Error(tr('กรุณาเลือกจุดส่งปลายทางก่อนดำเนินการ', 'Please select a drop-off destination first'));
    }

    if (profile.phone) {
      await PlatformSecurityGuard.assertCustomerNotBanned(profile.phone);
      if (isParcel && effectiveMethod === 'cash') {
        const cashRestricted = await PlatformSecurityGuard.isPhoneCashRestricted(profile.phone);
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
    const noteDetail = [
      isParcel ? `พัสดุ ${parcelWeightKg} กก.` : '',
      quietRide ? '[โหมดงดสนทนา]' : '',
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
      p_contact_phone: profile.phone || null,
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
    if (verifyingRideSlip || isSearchingDriver) return;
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
        tr('กรุณากดยืนยันการเรียกรถใหม่เพื่อสร้างคำสั่งซื้อ', 'Please tap book again to create a new order')
      );
      return;
    }
    if (!rideSlipUri) {
      showAlert(
        tr('กรุณาแนบสลิปโอนเงิน', 'Please attach slip'),
        tr('กรุณาแนบภาพสลิปโอนเงินจริงก่อนกดยืนยันการเรียกรถ', 'Please attach a valid transfer slip image before confirming')
      );
      return;
    }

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

      // Pass REAL server order_id to `auto-verify-slip` so Edge Function verifies & marks paid atomically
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

      // Route to live real-time order tracking & Supabase chat screen (Realtime GPS + rider match)
      router.replace({
        pathname: '/order',
        params: { id: String(confirmedOrder.id) },
      });
    } catch (err: any) {
      const errMsg = err?.message || tr('สลิปไม่ผ่านการตรวจสอบ กรุณาตรวจสอบยอดโอนและแนบสลิปฉบับจริง', 'Slip verification failed. Please check the transfer amount and upload a genuine slip');
      setRideSlipStatus({
        tone: 'error',
        title: tr('❌ สลิปไม่ผ่านการตรวจสอบ', '❌ Slip verification failed'),
        detail: errMsg,
      });
      showAlert(tr('สลิปไม่ผ่านการตรวจสอบ', 'Slip verification failed'), errMsg);
    } finally {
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
      showAlert(
        tr('กรุณาเลือกจุดส่งปลายทาง', 'Select a destination'),
        tr('แตะบนแผนที่หรือพิมพ์ค้นหาสถานที่ปลายทางที่ต้องการไปก่อนเรียกรถ', 'Tap the map or search for your destination before booking')
      );
      postToMap({ type: 'DUMRI_HOST_SET_MODE', mode: 'destination' });
      postToMap({ type: 'DUMRI_HOST_TRIGGER_SEARCH' });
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
        // Order created FIRST on server with status='pending_payment', payment_status='unpaid' (pending)
        setPendingPromptPayOrder({
          orderId: created.orderId,
          orderNo: created.orderNo,
          totalAmount: created.totalAmount,
          placedAt: created.placedAt,
        });
        setRideSlipUri(null);
        setRideSlipBase64(null);
        setRideSlipStatus(null);
        setShowPromptPayModal(true);
        return;
      }

      // Cash: placed cleanly on server with rider_id=null until a real rider accepts
      setCurrentRideOrder({
        id: created.orderId,
        orderNo: created.orderNo,
        totalAmount: created.totalAmount,
        status: created.status,
      });
      setMatchedDriver(null);
      setBookingConfirmed(true);
      // Route straight to live order tracking & Supabase chat so customer sees real-time rider matching
      router.replace({
        pathname: '/order',
        params: { id: String(created.orderId) },
      });
    } catch (err: any) {
      showAlert(
        tr('ไม่สามารถเรียกรถได้', 'Booking failed'),
        err?.message || tr('ไม่สามารถเชื่อมต่อศูนย์เรียกรถได้ กรุณาลองใหม่อีกครั้ง', 'Unable to connect to dispatch server. Please try again.')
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

  if (isParcel && !parcelEnabled) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.rideGateSafe}>
        <View style={styles.rideGateCard}>
          <View style={styles.rideGateBadgeBox}>
            <Text style={styles.rideGateBadge}>{tr('ปิดให้บริการชั่วคราว', 'Temporarily Unavailable')}</Text>
          </View>
          <Text style={styles.rideGateTitle}>{tr('บริการส่งพัสดุ (Express) ปิดให้บริการชั่วคราว', 'Express Parcel Service Temporarily Paused')}</Text>
          <Text style={styles.rideGateBody}>
            {parcelFlagLoading
              ? tr('กำลังตรวจสอบสถานะการเปิดให้บริการในพื้นที่ของคุณ...', 'Checking service availability in your area...')
              : tr(
                  'ขออภัยในความไม่สะดวกครับ ดำริขอปิดบริการส่งพัสดุชั่วคราว คุณยังสามารถสั่งอาหารและซัก-อบผ้าได้ตามปกติ และจะแจ้งให้ทราบทันทีเมื่อเปิดให้บริการอีกครั้ง',
                  'Sorry for the inconvenience. Express parcel delivery is temporarily paused. Food Delivery and Laundry remain available, and we will let you know as soon as parcel delivery reopens.'
                )}
          </Text>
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
          <Text style={styles.rideGateTitle}>{tr('บริการเรียกรถรับ-ส่งผู้โดยสารยังไม่เปิดให้บริการ', 'Passenger Ride Service Not Yet Available')}</Text>
          <Text style={styles.rideGateBody}>
            {rideFlagLoading
              ? tr('กำลังตรวจสอบสถานะการเปิดให้บริการในพื้นที่ของคุณ...', 'Checking service availability in your area...')
              : martEnabled
                ? tr(
                    'เพื่อความปลอดภัยและถูกต้องตามกฎหมาย ดำริขอปิดเมนูเรียกรถชั่วคราวระหว่างดำเนินการขออนุญาตขนส่ง คุณยังสามารถสั่งอาหาร ฝากซื้อของ ส่งพัสดุ (Express) และซัก-อบผ้าได้ครบตามปกติครับ',
                    'For regulatory compliance, passenger ride booking is temporarily paused while DLT licensing is processed. You can still use Food Delivery, Mart, Express Parcel, and Laundry services as usual.'
                  )
                : tr(
                    'เพื่อความปลอดภัยและถูกต้องตามกฎหมาย ดำริขอปิดเมนูเรียกรถชั่วคราวระหว่างดำเนินการขออนุญาตขนส่ง คุณยังสามารถสั่งอาหาร ส่งพัสดุ (Express) และซัก-อบผ้าได้ครบตามปกติครับ',
                    'For regulatory compliance, passenger ride booking is temporarily paused while DLT licensing is processed. You can still use Food Delivery, Express Parcel, and Laundry services as usual.'
                  )}
          </Text>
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

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      {/* Top Half: Genuine Google Maps with 100% Real Device GPS Master Rider */}
      <View style={styles.mapArea}>
        <DumriMapWebView
          key={`${RIDE_MAP_HTML_VERSION}-${useNativeGoogleMaps ? 'gmap' : 'leaflet'}`}
          iframeRef={mapIframeRef}
          title="Dumri Google Maps Real Device GPS Rider"
          html={googleRideMapHtml}
          onMessage={handleRideMapData}
          style={{ width: '100%', height: '100%' }}
        />

        {/* Top Floating Overlay: Back Arrow (Left) & "You ⌄" Pill (Right) */}
        <View style={styles.mapTopBar} pointerEvents="box-none">
          <TouchableOpacity
            style={styles.floatingBackCircle}
            onPress={() => {
              if (bookingConfirmed) {
                setBookingConfirmed(false);
                setMatchedDriver(null);
              } else if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/(customer)');
              }
            }}
            activeOpacity={0.85}
          >
            <CleanLineIcon
              name={bookingConfirmed ? 'chevron-down' : 'arrow-left'}
              size={20}
              color="#111827"
            />
          </TouchableOpacity>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TouchableOpacity
              style={styles.floatingSearchPill}
              onPress={() => postToMap({ type: 'DUMRI_HOST_TRIGGER_SEARCH' })}
              activeOpacity={0.85}
            >
              <CleanLineIcon name="search" size={15} color="#111827" />
              <Text style={styles.floatingSearchPillText}>{tr('ค้นหาตำแหน่ง', 'Search')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.youPillButton}
              onPress={recenterToDeviceGps}
              activeOpacity={0.85}
            >
              <Text style={styles.youPillText}>{tr('GPS เครื่องนี้', 'My GPS')}</Text>
              <CleanLineIcon name="target" size={14} color="#111827" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Bottom Map Floating Controls: Real Device GPS Status Badge (Left) & Recenter GPS (Right) */}
        <View style={styles.mapBottomFloatingBar} pointerEvents="box-none">
          <TouchableOpacity
            style={styles.safetyCenterPill}
            onPress={recenterToDeviceGps}
            activeOpacity={0.8}
          >
            <View style={styles.greenLiveDot} />
            <Text style={styles.safetyCenterText}>
              {tr('GPS เครื่องจริง:', 'Live GPS:')} {deviceGps.lat.toFixed(5)}, {deviceGps.lng.toFixed(5)}
              {deviceGps.accuracy ? ` (±${deviceGps.accuracy}m)` : ''}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.floatingBackCircle}
            onPress={recenterToDeviceGps}
            activeOpacity={0.85}
          >
            <CleanLineIcon name="target" size={20} color="#111827" />
          </TouchableOpacity>
        </View>
      </View>

      {/* ==================== BOTTOM SHEET ==================== */}
      {bookingConfirmed ? (
        matchedDriver ? (
        /* ==================== "DRIVER IS ON THE WAY" VIEW (Real Device Rider) ==================== */
        <View style={[styles.bottomSheet, { paddingBottom: sheetBottomPad }]}>
          <View style={styles.dragHandleBar} />

          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={styles.sheetScrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.driverOnWayHeaderRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.driverOnWayTitle}>{tr('คนขับกำลังเดินทางมารับคุณ', 'Driver is on the way')}</Text>
                <Text style={styles.driverOnWaySub} numberOfLines={2}>
                  {tr('ติดตามพิกัดไรเดอร์จริงและเวลาถึงโดยประมาณได้ที่หน้าติดตามออเดอร์', 'Track the real rider location and ETA on the order tracking screen')}
                </Text>
              </View>
            </View>

            <View style={styles.driverProfileCard}>
              <View style={styles.driverTopInfoRow}>
                <View style={styles.driverAvatarGroup}>
                  {matchedDriver.avatar_url ? (
                    <Image
                      source={{ uri: matchedDriver.avatar_url }}
                      style={styles.driverAvatarImg}
                    />
                  ) : (
                    <View
                      style={[
                        styles.driverAvatarImg,
                        { backgroundColor: '#FEF9C3', alignItems: 'center', justifyContent: 'center' },
                      ]}
                    >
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
                    {selectedVehicle === 'car' ? '🚗' : '🛵'}{' '}
                    {matchedDriver.vehicle_model ||
                      matchedDriver.model ||
                      (selectedVehicle === 'car' ? tr('รถยนต์', 'Car') : tr('รถจักรยานยนต์', 'Motorcycle'))}
                  </Text>
                  <View style={styles.driverNameRatingRow}>
                    <Text style={styles.driverNameBold} numberOfLines={1}>
                      {matchedDriver.name}
                    </Text>
                    {matchedDriver.rating ? (
                      <>
                        <Text style={styles.driverRatingText}> • {matchedDriver.rating} </Text>
                        <Text style={styles.goldStarText}>★</Text>
                      </>
                    ) : null}
                  </View>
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
                  {tr(`รายละเอียดการเดินทาง (${effectiveDistanceKm} กม.)`, `Trip Details (${effectiveDistanceKm} km)`)}
                </Text>
                <Text style={styles.tripSummaryPrice}>฿{fare.totalAmountToPay}</Text>
              </View>
              <Text style={styles.tripSummarySub}>
                {tr(
                  `• ค่าเดินทาง ฿${fare.rideFare} • ค่าบริการระบบ ฿${fare.customerPlatformFee}`,
                  `• Trip fare ฿${fare.rideFare} • Platform fee ฿${fare.customerPlatformFee}`
                )}
              </Text>
              <Text style={styles.tripSummarySub}>
                • {tr('ต้นทาง:', 'Pickup:')} {pickupText} ➔ {tr('ปลายทาง:', 'Drop-off:')} {customDestName}
              </Text>

              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <TouchableOpacity
                  style={styles.switchRideBtn}
                  onPress={() => {
                    setBookingConfirmed(false);
                    setMatchedDriver(null);
                  }}
                >
                  <Text style={styles.switchRideBtnText}>{tr('← เปลี่ยนประเภทรถ / เส้นทาง', '← Change Vehicle / Route')}</Text>
                </TouchableOpacity>

                {currentRideOrder && (
                  <TouchableOpacity
                    style={styles.fullOrderTrackBtn}
                    onPress={() => router.push(`/order?id=${currentRideOrder.id}`)}
                  >
                    <Text style={styles.fullOrderTrackText}>{tr('ดูใบเสร็จ / สถานะ ›', 'Receipt / Status ›')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </ScrollView>
        </View>
        ) : (
          /* ==================== 0 RIDERS: SEARCHING FOR NEARBY DRIVER ==================== */
          <View style={[styles.bottomSheet, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.dragHandleBar} />
            <View style={{ padding: 24, alignItems: 'center' }}>
              <ActivityIndicator size="large" color="#EAB308" style={{ marginBottom: 14 }} />
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#111827', marginBottom: 6 }}>
                {tr('กำลังจัดสรรคนขับที่ใกล้คุณที่สุด...', 'Matching nearest available driver...')}
              </Text>
              <Text style={{ fontSize: 13, color: '#6B7280', textAlign: 'center', marginBottom: 18 }}>
                {tr(
                  `ระบบส่งคำสั่งซื้อ${currentRideOrder?.orderNo ? ` #${currentRideOrder.orderNo}` : ''} ขึ้นระบบกลางแล้ว กำลังแจ้งเตือนคนขับ${selectedVehicle === 'car' ? 'รถยนต์' : 'มอเตอร์ไซค์'}ใกล้คุณ`,
                  `Order${currentRideOrder?.orderNo ? ` #${currentRideOrder.orderNo}` : ''} has been submitted. Notifying nearby ${selectedVehicle === 'car' ? 'car' : 'motorcycle'} riders.`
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
      ) : (
        /* ==================== PRE-BOOKING VEHICLE SELECTION VIEW ==================== */
        <View style={styles.bottomSheet}>
          <View style={styles.dragHandleBar} />

          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={styles.sheetScrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Origin & Destination Route Card with Tap-to-Search */}
            <View style={styles.routePointsCard}>
              <TouchableOpacity
                style={styles.routePointRow}
                onPress={() => {
                  postToMap({ type: 'DUMRI_HOST_SET_MODE', mode: 'pickup' });
                  postToMap({ type: 'DUMRI_HOST_TRIGGER_SEARCH' });
                }}
                activeOpacity={0.75}
              >
                <View style={styles.routeDotBlue} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.routePointLabel}>{tr('จุดรับต้นทาง (แตะเพื่อพิมพ์ค้นหา)', 'Pickup point (tap to search)')}</Text>
                  <Text style={styles.routePointText} numberOfLines={1}>{pickupText}</Text>
                </View>
                <View style={styles.searchPillMini}>
                  <CleanLineIcon name="search" size={13} color="#D97706" />
                  <Text style={styles.searchPillMiniText}>{tr('ค้นหา', 'Search')}</Text>
                </View>
              </TouchableOpacity>

              <View style={styles.routeDividerLine} />

              <TouchableOpacity
                style={styles.routePointRow}
                onPress={() => {
                  postToMap({ type: 'DUMRI_HOST_SET_MODE', mode: 'destination' });
                  postToMap({ type: 'DUMRI_HOST_TRIGGER_SEARCH' });
                }}
                activeOpacity={0.75}
              >
                <View style={styles.routeDotRed} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.routePointLabel}>
                    {tr('จุดส่งปลายทาง', 'Drop-off point')}{' '}
                    {hasSelectedDestination
                      ? tr('(แตะเพื่อพิมพ์ค้นหา)', '(tap to search)')
                      : tr('(ยังไม่ได้เลือกจุดส่ง)', '(not selected yet)')}
                  </Text>
                  <Text
                    style={[
                      styles.routePointText,
                      !hasSelectedDestination && { color: '#DC2626', fontWeight: '700' },
                    ]}
                    numberOfLines={1}
                  >
                    {hasSelectedDestination
                      ? customDestName
                      : tr('🔴 แตะเพื่อเลือกหรือค้นหาจุดส่งปลายทาง', '🔴 Tap to choose or search destination')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.searchPillMini,
                    !hasSelectedDestination && { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
                  ]}
                >
                  <CleanLineIcon
                    name="search"
                    size={13}
                    color={hasSelectedDestination ? '#D97706' : '#DC2626'}
                  />
                  <Text
                    style={[
                      styles.searchPillMiniText,
                      !hasSelectedDestination && { color: '#DC2626', fontWeight: '700' },
                    ]}
                  >
                    {hasSelectedDestination ? tr('ค้นหา', 'Search') : tr('เลือกจุดส่ง', 'Set drop-off')}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            {/* Choose Destination Hero CTA when no destination is chosen yet */}
            {!hasSelectedDestination && (
              <TouchableOpacity
                style={styles.chooseDestHeroCard}
                onPress={() => {
                  postToMap({ type: 'DUMRI_HOST_SET_MODE', mode: 'destination' });
                  postToMap({ type: 'DUMRI_HOST_TRIGGER_SEARCH' });
                }}
                activeOpacity={0.85}
              >
                <View style={styles.chooseDestHeroIconCircle}>
                  <CleanLineIcon name="search" size={20} color="#111827" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.chooseDestHeroTitle}>
                    {isParcel ? tr('ส่งพัสดุไปที่ไหนดี?', 'Where is the parcel going?') : tr('คุณจะเดินทางไปที่ไหน?', 'Where would you like to go?')}
                  </Text>
                  <Text style={styles.chooseDestHeroSub}>
                    {tr('แตะที่นี่เพื่อพิมพ์ค้นหาสถานที่ หรือจิ้มเลือกหมุดแดงบนแผนที่', 'Tap here to search or place the red pin on the map')}
                  </Text>
                </View>
                <View style={styles.chooseDestHeroBtn}>
                  <Text style={styles.chooseDestHeroBtnText}>{tr('เลือกจุดส่ง', 'Select')}</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Service Area Status Banner */}
            <View style={styles.nearbyRidersBadgeRow}>
              <View style={styles.nearbyRidersBadge}>
                <View style={styles.greenPulseDot} />
                <Text style={styles.nearbyRidersBadgeText}>
                  {tr('ระบบจะแจ้งเตือนไรเดอร์ออนไลน์ทันทีหลังยืนยัน', 'Online riders are notified right after you confirm')}
                </Text>
              </View>
            </View>

            {/* Parcel Weight Selector Card (When in Express Parcel Delivery Mode) */}
            {isParcel && (
              <View style={styles.parcelWeightCard}>
                <View style={styles.parcelWeightHeader}>
                  <View style={styles.parcelWeightTitleRow}>
                    <Text style={styles.parcelWeightIcon}>📦</Text>
                    <Text style={styles.parcelWeightTitle}>{tr('น้ำหนักพัสดุ (ส่งของ)', 'Parcel Weight')}</Text>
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

                <Text style={styles.parcelWeightSub}>
                  {tr(
                    'พัสดุไม่เกิน 20 กก. ฟรีค่าน้ำหนัก • ถ้าเกิน 20 กก. คิดเพิ่มกิโลละ 5 บาท',
                    'Free up to 20 kg • +฿5 per kg over 20 kg'
                  )}
                </Text>

                {/* Compact Parcel Weight Dropdown (Rule #53: >= 5 options) */}
                <View style={{ marginTop: 8, marginBottom: 10 }}>
                  <CompactSelectDropdown
                    label={tr('เลือกช่วงน้ำหนักพัสดุมาตรฐาน', 'Standard Parcel Weight')}
                    title={tr('เลือกน้ำหนักพัสดุ', 'Select Parcel Weight')}
                    placeholder={
                      parcelWeightKg > 0
                        ? `${parcelWeightKg} ${tr('กก.', 'kg')}${
                            parcelWeightKg > 20 ? ` (+${(parcelWeightKg - 20) * 5}฿)` : ''
                          }`
                        : tr('แตะเพื่อเลือกน้ำหนักพัสดุ...', 'Tap to select weight...')
                    }
                    value={parcelWeightKg}
                    options={[5, 10, 15, 20, 25, 30].map((w) => ({
                      value: w,
                      label: `${w} ${tr('กก.', 'kg')}${
                        w > 20
                          ? ` (${tr(`+${(w - 20) * 5}฿ แนะนำรถยนต์`, `+฿${(w - 20) * 5} Car recommended`)})`
                          : ` (${tr('ฟรีค่าน้ำหนัก', 'Free weight')})`
                      }`,
                    }))}
                    onSelect={(val) => {
                      const w = Number(val) || 0;
                      setParcelWeightKg(w);
                      setCustomWeightInput(String(w));
                      if (w > 20) {
                        setSelectedVehicle('car');
                      }
                    }}
                  />
                </View>

                {/* Custom Weight Input */}
                <View style={styles.customWeightInputRow}>
                  <Text style={styles.customWeightLabel}>{tr('หรือระบุน้ำหนักพัสดุเอง:', 'Or enter custom weight:')}</Text>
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
                          const clamped = Math.min(200, parsed);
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
            )}

            {/* Car Recommendation Callout Banner when Parcel Weight > 20 kg */}
            {isParcel && parcelWeightKg > 20 && (
              <View style={styles.recommendCarBanner}>
                <View style={styles.recommendCarHeaderRow}>
                  <View style={styles.recommendCarIconCircle}>
                    <Text style={{ fontSize: 24 }}>🚗</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recommendCarTitle}>{tr('แนะนำให้ใช้บริการรถยนต์', 'Car Delivery Recommended')}</Text>
                    <Text style={styles.recommendCarText}>
                      {tr(
                        `พัสดุของคุณหนัก ${parcelWeightKg} กก. (เกิน 20 กก. • คิดเพิ่มกิโลละ 5 บาท = +${Math.ceil(parcelWeightKg - 20) * 5}฿) แนะนำเลือกรถยนต์เพื่อความปลอดภัยในการขับขี่และมีพื้นที่บรรทุกพัสดุชิ้นใหญ่ได้เต็มที่`,
                        `Your parcel weighs ${parcelWeightKg} kg (Over 20 kg • +฿5/kg = +฿${Math.ceil(parcelWeightKg - 20) * 5}). We recommend a Car for safe transport and spacious cargo.`
                      )}
                    </Text>
                  </View>
                </View>
                {selectedVehicle === 'bike' && (
                  <TouchableOpacity
                    style={styles.switchCarBtn}
                    onPress={() => setSelectedVehicle('car')}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.switchCarBtnText}>{tr('🚗 แตะเพื่อเปลี่ยนเป็นรถยนต์ (แนะนำ)', '🚗 Tap to switch to Car (Recommended)')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Vehicle Option 1: Dumri Bike */}
            <TouchableOpacity
              style={[
                styles.grabVehicleCard,
                selectedVehicle === 'bike' && styles.grabVehicleCardSelected,
              ]}
              onPress={() => setSelectedVehicle('bike')}
              activeOpacity={0.9}
            >
              <View style={styles.vehicleIllustrationWrap}>
                <ServiceTileSvgIcon type="bike" size={selectedVehicle === 'bike' ? 54 : 42} />
              </View>

              <View style={styles.vehicleCardMiddle}>
                <Text style={styles.vehicleCardTitle}>
                  {isParcel ? tr('มอเตอร์ไซค์ส่งพัสดุด่วน (Bike Express)', 'Motorcycle Express') : tr('มอเตอร์ไซค์รับ-ส่ง (Bike)', 'Motorcycle Ride (Bike)')}
                </Text>
                <Text style={styles.vehicleEtaRow}>
                  {hasSelectedDestination
                    ? `⚡ ${effectiveDistanceKm} ${tr('กม.', 'km')} (~${effectiveDurationMin} ${tr('นาที', 'min')})`
                    : tr('🟢 เลือกจุดส่งปลายทางเพื่อคำนวณระยะทางและค่าบริการจริง', '🟢 Select drop-off to calculate distance & fare')}
                </Text>
                <View style={styles.vehicleTagsRow}>
                  <View style={styles.yellowSeaterPill}>
                    <Text style={styles.yellowSeaterText}>{isParcel ? tr('กล่องเล็ก/เอกสาร', 'Small box / Docs') : tr('1 ที่นั่ง', '1 Seat')}</Text>
                  </View>
                  {isParcel && parcelWeightKg > 20 && (
                    <View style={styles.overweightWarningPill}>
                      <Text style={styles.overweightWarningText}>
                        ⚠️ {tr(`เกิน 20 กก. (+${Math.ceil(parcelWeightKg - 20) * 5}฿)`, `Over 20 kg (+฿${Math.ceil(parcelWeightKg - 20) * 5})`)}
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              <View style={styles.vehiclePriceRight}>
                <View style={styles.priceTopRow}>
                  <Text style={styles.priceMainText}>
                    {hasSelectedDestination
                      ? `฿${bikeFare.totalAmountToPay}`
                      : tr(`เริ่ม ฿${bikeOption.baseFare}`, `From ฿${bikeOption.baseFare}`)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setSelectedVehicle('bike');
                      setShowFareDetail((prev) => (selectedVehicle === 'bike' ? !prev : true));
                    }}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel={tr('ดูรายละเอียดค่าบริการ', 'View fare details')}
                  >
                    <Text style={styles.priceChevron}>{showFareDetail && selectedVehicle === 'bike' ? '⌃' : '⌄'}</Text>
                  </TouchableOpacity>
                </View>
                {!hasSelectedDestination && (
                  <Text style={styles.priceSubHint}>{tr('แตะเลือกจุดส่ง', 'Set drop-off')}</Text>
                )}
              </View>
            </TouchableOpacity>

            {/* Vehicle Option 2: Dumri Car */}
            <TouchableOpacity
              style={[
                styles.grabVehicleCard,
                selectedVehicle === 'car' && styles.grabVehicleCardSelected,
              ]}
              onPress={() => setSelectedVehicle('car')}
              activeOpacity={0.9}
            >
              <View style={styles.vehicleIllustrationWrap}>
                <ServiceTileSvgIcon type="car" size={selectedVehicle === 'car' ? 54 : 42} />
              </View>

              <View style={styles.vehicleCardMiddle}>
                <Text style={styles.vehicleCardTitle}>
                  {isParcel ? tr('รถยนต์ส่งพัสดุชิ้นใหญ่ (Car Express)', 'Car Express (Large Parcel)') : tr('รถยนต์รับ-ส่ง (4 ที่นั่ง)', 'Car Ride (4 Seats)')}
                </Text>
                <Text style={styles.vehicleEtaRow}>
                  {hasSelectedDestination
                    ? `⚡ ${effectiveDistanceKm} ${tr('กม.', 'km')} (~${effectiveDurationMin} ${tr('นาที', 'min')})`
                    : tr('🟢 เลือกจุดส่งปลายทางเพื่อคำนวณระยะทางและค่าบริการจริง', '🟢 Select drop-off to calculate distance & fare')}
                </Text>
                <View style={styles.vehicleTagsRow}>
                  <View style={styles.yellowSeaterPill}>
                    <Text style={styles.yellowSeaterText}>{isParcel ? tr('กล่องใหญ่/ของเยอะ', 'Large box / Bulk') : tr('4 ที่นั่ง', '4 Seats')}</Text>
                  </View>
                  {isParcel && parcelWeightKg > 20 && (
                    <View style={styles.recommendedCarPill}>
                      <Text style={styles.recommendedCarPillText}>
                        ★ {tr('แนะนำสำหรับพัสดุเกิน 20 กก.', 'Recommended over 20 kg')}
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              <View style={styles.vehiclePriceRight}>
                <View style={styles.priceTopRow}>
                  <Text style={styles.priceMainText}>
                    {hasSelectedDestination
                      ? `฿${carFare.totalAmountToPay}`
                      : tr(`เริ่ม ฿${carOption.baseFare}`, `From ฿${carOption.baseFare}`)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setSelectedVehicle('car');
                      setShowFareDetail((prev) => (selectedVehicle === 'car' ? !prev : true));
                    }}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel={tr('ดูรายละเอียดค่าบริการ', 'View fare details')}
                  >
                    <Text style={styles.priceChevron}>{showFareDetail && selectedVehicle === 'car' ? '⌃' : '⌄'}</Text>
                  </TouchableOpacity>
                </View>
                {!hasSelectedDestination && (
                  <Text style={styles.priceSubHint}>{tr('แตะเลือกจุดส่ง', 'Set drop-off')}</Text>
                )}
              </View>
            </TouchableOpacity>

            {/* v7.41: Fare detail drawer (toggled by the ⌄ chevron on each vehicle card) */}
            {showFareDetail && (
              <View style={styles.fareDetailDrawer}>
                <Text style={styles.fareDetailTitle}>
                  {selectedVehicle === 'car'
                    ? tr('รายละเอียดค่าบริการ • รถยนต์', 'Fare details • Car')
                    : tr('รายละเอียดค่าบริการ • มอเตอร์ไซค์', 'Fare details • Motorcycle')}
                </Text>
                {hasSelectedDestination ? (
                  <>
                    <Text style={styles.fareDetailLine}>
                      {tr(`• ค่าเริ่มต้น (1 กม. แรก) ฿${fare.baseFare}`, `• Base fare (first 1 km) ฿${fare.baseFare}`)}
                    </Text>
                    <Text style={styles.fareDetailLine}>
                      {tr(`• ค่าระยะทาง ${effectiveDistanceKm} กม. +฿${fare.distanceFare}`, `• Distance ${effectiveDistanceKm} km +฿${fare.distanceFare}`)}
                    </Text>
                    {isParcel && Number(fare.weightFare || 0) > 0 && (
                      <Text style={styles.fareDetailLine}>
                        {tr(`• ค่าน้ำหนักเกิน 20 กก. +฿${Number(fare.weightFare || 0)}`, `• Over-20 kg weight fee +฿${Number(fare.weightFare || 0)}`)}
                      </Text>
                    )}
                    <Text style={styles.fareDetailLine}>
                      {tr(
                        `• ค่าระบบ +฿${Math.max(0, fare.totalAmountToPay - (fare.baseFare + fare.distanceFare + Number(fare.weightFare || 0)))}`,
                        `• Platform fee +฿${Math.max(0, fare.totalAmountToPay - (fare.baseFare + fare.distanceFare + Number(fare.weightFare || 0)))}`
                      )}
                    </Text>
                    <Text style={[styles.fareDetailLine, { color: '#111827', fontWeight: '800' }]}>
                      {tr(`รวมที่ต้องชำระ ฿${fare.totalAmountToPay}`, `Total ฿${fare.totalAmountToPay}`)}
                    </Text>
                  </>
                ) : (
                  <Text style={styles.fareDetailLine}>
                    {tr('เลือกจุดส่งปลายทางก่อน ระบบจะคำนวณค่าบริการจริงให้ทันที', 'Select a drop-off to calculate the real fare')}
                  </Text>
                )}
              </View>
            )}

            {/* Quiet Ride Bar */}
            <TouchableOpacity
              style={[styles.quietRideBar, quietRide && styles.quietRideBarActive]}
              onPress={() => setQuietRide(!quietRide)}
              activeOpacity={0.8}
            >
              <Text style={styles.quietRideText}>
                {quietRide
                  ? tr('✓ เปิดโหมดงดสนทนาแล้ว (แจ้งคนขับว่าต้องการความเงียบสงบ)', '✓ Quiet mode ON (driver notified)')
                  : tr('ต้องการความเงียบสงบระหว่างเดินทาง? แตะเพื่อเลือกโหมดงดสนทนา', 'Prefer a quiet ride? Tap to enable Quiet Mode')}
              </Text>
              <Text style={styles.quietRideArrow}>→</Text>
            </TouchableOpacity>
          </ScrollView>

          {/* Sticky Bottom Payment & Book CTA Section */}
          <View style={[styles.stickyFooter, { paddingBottom: sheetBottomPad }]}>
            {/* Quick Trip & Pin Info Bar */}
            <View style={styles.tripQuickInfoBar}>
              <View style={styles.tripDistancePill}>
                <View
                  style={[
                    styles.yellowCheckCircle,
                    !hasSelectedDestination && { backgroundColor: '#10B981' },
                  ]}
                >
                  <Text
                    style={[
                      styles.yellowCheckMark,
                      !hasSelectedDestination && { color: '#FFFFFF' },
                    ]}
                  >
                    {hasSelectedDestination ? '✓' : '●'}
                  </Text>
                </View>
                <Text style={styles.tripDistanceText}>
                  {hasSelectedDestination
                    ? `${effectiveDistanceKm} ${tr('กม.', 'km')} (~${effectiveDurationMin} ${tr('นาที', 'min')})`
                    : tr('เลือกจุดส่งปลายทางเพื่อเริ่มคำนวณค่าบริการ', 'Select drop-off to calculate fare')}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.tripPinSwitchBtn}
                onPress={() => {
                  const nextMode = mapClickMode === 'pickup' ? 'destination' : 'pickup';
                  setMapClickMode(nextMode);
                  postToMap({ type: 'DUMRI_HOST_SET_MODE', mode: nextMode });
                }}
                activeOpacity={0.8}
              >
                <CleanLineIcon name="pin" size={13} color="#111827" />
                <Text style={styles.tripPinSwitchText}>
                  {mapClickMode === 'pickup' ? tr('ปักจุดรับ', 'Pin Pickup') : tr('ปักจุดส่ง', 'Pin Drop-off')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Payment Method Selector (2 Clear Options: Cash vs System QR) */}
            <View style={styles.paymentMethodSelectorWrap}>
              <Text style={styles.paymentMethodLabel}>{tr('💳 เลือกวิธีชำระเงิน:', '💳 Payment Method:')}</Text>
              <View style={styles.paymentMethodRow}>
                {/* Option 1: จ่ายผ่านระบบ QR */}
                <TouchableOpacity
                  style={[
                    styles.paymentMethodCard,
                    paymentMethod === 'promptpay' && styles.paymentMethodCardActive,
                  ]}
                  onPress={() => {
                    setPaymentMethod('promptpay');
                  }}
                  activeOpacity={0.85}
                >
                  <View style={styles.paymentCardHeader}>
                    <BankLogo
                      bankId="PROMPTPAY"
                      size={24}
                      style={{ borderRadius: 12, marginRight: 6 }}
                    />
                    <Text
                      style={[
                        styles.paymentCardTitle,
                        paymentMethod === 'promptpay' && styles.paymentCardTitleActive,
                      ]}
                      numberOfLines={1}
                    >
                      {tr('จ่ายผ่านระบบ (QR)', 'PromptPay (QR)')}
                    </Text>
                    <View
                      style={[
                        styles.paymentRadioOuter,
                        paymentMethod === 'promptpay' && styles.paymentRadioOuterActive,
                      ]}
                    >
                      {paymentMethod === 'promptpay' && <View style={styles.paymentRadioInner} />}
                    </View>
                  </View>
                </TouchableOpacity>

                {/* Option 2: จ่ายตรงที่ไรเดอร์ */}
                <TouchableOpacity
                  style={[
                    styles.paymentMethodCard,
                    paymentMethod === 'cash' && !isCashDisabled && styles.paymentMethodCardActive,
                    isCashDisabled && { opacity: 0.45 },
                  ]}
                  onPress={() => {
                    if (isCashDisabled) {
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
                      return;
                    }
                    setPaymentMethod('cash');
                  }}
                  activeOpacity={0.85}
                >
                  <View style={styles.paymentCardHeader}>
                    <Text style={styles.paymentCardEmoji}>💵</Text>
                    <Text
                      style={[
                        styles.paymentCardTitle,
                        paymentMethod === 'cash' && styles.paymentCardTitleActive,
                      ]}
                      numberOfLines={1}
                    >
                      {tr('จ่ายตรงที่ไรเดอร์', 'Cash to Rider')}
                    </Text>
                    <View
                      style={[
                        styles.paymentRadioOuter,
                        paymentMethod === 'cash' && styles.paymentRadioOuterActive,
                      ]}
                    >
                      {paymentMethod === 'cash' && <View style={styles.paymentRadioInner} />}
                    </View>
                  </View>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.bookActionRow}>
              <TouchableOpacity
                style={styles.pinYellowCircleBtn}
                onPress={() => {
                  const nextMode = mapClickMode === 'pickup' ? 'destination' : 'pickup';
                  setMapClickMode(nextMode);
                  postToMap({ type: 'DUMRI_HOST_SET_MODE', mode: nextMode });
                }}
                activeOpacity={0.8}
              >
                <CleanLineIcon name="pin" size={20} color="#111827" />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.bookYellowPillBtn,
                  !hasSelectedDestination && styles.bookBtnDisabled,
                  Platform.OS === 'web' &&
                    hasSelectedDestination &&
                    paymentMethod === 'cash' &&
                    ({
                      backgroundImage:
                        'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
                    } as any),
                  Platform.OS === 'web' &&
                    hasSelectedDestination &&
                    paymentMethod === 'promptpay' &&
                    ({
                      backgroundImage:
                        'linear-gradient(180deg, #38BDF8 0%, #0284C7 60%, #0369A1 100%)',
                    } as any),
                  isSearchingDriver && { opacity: 0.7 },
                ]}
                onPress={handleMainActionPress}
                disabled={isSearchingDriver}
                activeOpacity={0.9}
              >
                {isSearchingDriver ? (
                  <ActivityIndicator color={paymentMethod === 'promptpay' ? '#FFFFFF' : '#111827'} />
                ) : (
                  <Text
                    style={[
                      styles.bookYellowPillText,
                      !hasSelectedDestination && styles.bookBtnDisabledText,
                      paymentMethod === 'promptpay' && hasSelectedDestination && { color: '#FFFFFF' },
                    ]}
                  >
                    {!hasSelectedDestination
                      ? tr('🔴 กรุณาเลือกจุดส่งปลายทางก่อน', '🔴 Select drop-off destination first')
                      : paymentMethod === 'cash'
                      ? tr(
                          `เรียก${selectedVehicle === 'car' ? 'รถยนต์' : 'ไรเดอร์'}ทันที (จ่ายตรงคนขับ) • ฿${fare.totalAmountToPay}`,
                          `Book ${selectedVehicle === 'car' ? 'Car' : 'Rider'} Now (Cash) • ฿${fare.totalAmountToPay}`
                        )
                      : tr(
                          `📱 สแกนจ่าย QR เพื่อเรียกรถ • ฿${fare.totalAmountToPay}`,
                          `📱 Pay with PromptPay QR • ฿${fare.totalAmountToPay}`
                        )}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {/* Driver Live Chat Modal */}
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
                {tr(`💬 แชทกับคนขับ (${matchedDriver?.name || 'คนขับ DUMRI'})`, `💬 Chat with ${matchedDriver?.name || 'DUMRI Rider'}`)}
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
                style={[styles.bookYellowPillBtn, { flex: 0, paddingHorizontal: 20 }]}
                onPress={handleSendDriverChat}
              >
                <Text style={styles.bookYellowPillText}>{tr('ส่ง', 'Send')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* PromptPay QR Code Modal for Ride (bound to real server order_id) */}
      <Modal
        visible={showPromptPayModal && Boolean(pendingPromptPayOrder)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          const targetId = pendingPromptPayOrder?.orderId;
          setShowPromptPayModal(false);
          if (targetId) {
            router.push(`/order?id=${targetId}`);
          }
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: '90%', paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <BankLogo bankId="PROMPTPAY" size={26} style={{ borderRadius: 13 }} />
                  <Text style={styles.modalTitle}>
                    {tr('ชำระผ่านระบบ (พร้อมเพย์ QR)', 'Pay via PromptPay QR')}
                  </Text>
                </View>
                <Text style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>
                  {tr('กรุณาสแกนชำระเงินและแนบสลิปเพื่อให้ระบบตรวจอัตโนมัติและยืนยันคำสั่งซื้อ', 'Scan QR and attach your transfer slip for automatic verification')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  const targetId = pendingPromptPayOrder?.orderId;
                  setShowPromptPayModal(false);
                  if (targetId) {
                    router.push(`/order?id=${targetId}`);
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
                      `⚡ ตรวจสลิปอัตโนมัติ & ยืนยันเรียก${selectedVehicle === 'car' ? 'รถยนต์' : 'ไรเดอร์'}ทันที (฿${pendingPromptPayOrder.totalAmount})`,
                      `⚡ Verify Slip & Confirm ${selectedVehicle === 'car' ? 'Car' : 'Rider'} (฿${pendingPromptPayOrder.totalAmount})`
                    )}
                    disabledLabel={tr(
                      `🔒 กรุณาแนบสลิปโอนเงิน ฿${pendingPromptPayOrder.totalAmount} ก่อนยืนยัน`,
                      `🔒 Attach ฿${pendingPromptPayOrder.totalAmount} transfer slip before confirming`
                    )}
                    statusBanner={rideSlipStatus}
                    theme="light"
                  />

                  <TouchableOpacity
                    style={{
                      marginTop: 12,
                      alignItems: 'center',
                      paddingVertical: 10,
                      backgroundColor: '#F3F4F6',
                      borderRadius: 10,
                    }}
                    onPress={() => {
                      const targetId = pendingPromptPayOrder.orderId;
                      setShowPromptPayModal(false);
                      router.push(`/order?id=${targetId}`);
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={{ fontSize: 13, color: '#4B5563', fontWeight: '700' }}>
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
    backgroundColor: '#E5E7EB',
  },
  mapArea: {
    height: '46%',
    minHeight: 265,
    backgroundColor: '#E5E7EB',
    position: 'relative',
    overflow: 'hidden',
  },
  nativeMapPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E2E8F0',
  },
  nativeMapText: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  mapTopBar: {
    position: 'absolute',
    top: Platform.OS === 'web' ? 14 : 10,
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
  },
  mapBottomFloatingBar: {
    position: 'absolute',
    bottom: 24,
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
  },
  safetyCenterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.96)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    gap: 6,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
  },
  greenLiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#16A34A',
  },
  safetyCenterText: {
    fontSize: 11.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  floatingBackCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
  },
  youPillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
  },
  youPillText: {
    fontSize: 12.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  floatingSearchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
    borderWidth: 1.5,
    borderColor: '#FACC15',
  },
  floatingSearchPillText: {
    fontSize: 12.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  routePointsCard: {
    backgroundColor: '#F9FAFB',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
  },
  routePointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  routeDotBlue: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#2563EB',
    borderWidth: 2,
    borderColor: '#93C5FD',
  },
  routeDotRed: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#EF4444',
    borderWidth: 2,
    borderColor: '#FCA5A5',
  },
  routePointLabel: {
    fontSize: 10.5,
    color: '#6B7280',
    fontWeight: '700',
  },
  routePointText: {
    fontSize: 13,
    color: '#111827',
    fontWeight: '800',
    marginTop: 1,
  },
  routeDividerLine: {
    height: 1,
    backgroundColor: '#E5E7EB',
    marginVertical: 4,
    marginLeft: 20,
  },
  searchPillMini: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  searchPillMiniText: {
    fontSize: 11,
    color: '#92400E',
    fontWeight: '800',
  },
  bottomSheet: {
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
    marginBottom: 12,
  },
  sheetScroll: {
    flex: 1,
  },
  sheetScrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  driverOnWayHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  driverOnWayTitle: {
    fontSize: 21,
    color: '#111827',
    marginBottom: 4,
    ...makeFontStyle('900'),
  },
  driverOnWaySub: {
    fontSize: 13,
    color: '#4B5563',
    ...makeFontStyle('500'),
  },
  driverEtaBigText: {
    fontSize: 22,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  driverProfileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
    marginBottom: 14,
  },
  driverTopInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  driverAvatarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
    width: 105,
  },
  driverAvatarImg: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#E5E7EB',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  driverVehicleOverlapBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FEF9C3',
    borderWidth: 2,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -14,
  },
  driverRightMeta: {
    flex: 1,
    alignItems: 'flex-end',
  },
  plateHighlightBox: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 4,
  },
  plateNumberText: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  vehicleModelText: {
    fontSize: 12.5,
    color: '#4B5563',
    marginBottom: 4,
    ...makeFontStyle('500'),
  },
  driverNameRatingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  driverNameBold: {
    fontSize: 13.5,
    color: '#111827',
    maxWidth: 160,
    ...makeFontStyle('700'),
  },
  driverRatingText: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  goldStarText: {
    fontSize: 15,
    color: '#FACC15',
  },
  driverContactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  chatWithDriverInputBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 26,
    paddingHorizontal: 16,
    height: 48,
    gap: 10,
  },
  chatPlaceholderText: {
    fontSize: 14,
    color: '#6B7280',
    ...makeFontStyle('500'),
  },
  callDriverCircleBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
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
  grabVehicleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  grabVehicleCardSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#FFFBEB',
  },
  vehicleIllustrationWrap: {
    width: 60,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  vehicleCardMiddle: {
    flex: 1,
    marginRight: 8,
  },
  vehicleCardTitle: {
    fontSize: 16,
    color: '#111827',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  vehicleEtaRow: {
    fontSize: 12.5,
    color: '#4B5563',
    marginBottom: 6,
    ...makeFontStyle('500'),
  },
  vehicleTagsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  yellowSeaterPill: {
    backgroundColor: '#FEF08A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  yellowSeaterText: {
    fontSize: 11,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  rateTagPill: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  rateTagText: {
    fontSize: 10.5,
    color: '#92400E',
    ...makeFontStyle('700'),
  },
  infoCircleIcon: {
    fontSize: 14,
    color: '#6B7280',
    paddingHorizontal: 2,
  },
  vehiclePriceRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  priceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  priceMainText: {
    fontSize: 17,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  priceChevron: {
    fontSize: 14,
    color: '#374151',
    marginTop: -2,
    ...makeFontStyle('700'),
  },
  fareDetailDrawer: {
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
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
    color: '#4B5563',
    lineHeight: 17,
    ...makeFontStyle('600'),
  },
  quietRideBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginTop: 2,
  },
  quietRideBarActive: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  quietRideText: {
    fontSize: 12.5,
    color: '#374151',
    flex: 1,
    ...makeFontStyle('500'),
  },
  quietRideArrow: {
    fontSize: 15,
    color: '#374151',
    marginLeft: 8,
    ...makeFontStyle('700'),
  },
  stickyFooter: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 22 : 14,
    backgroundColor: '#FFFFFF',
  },
  paymentMethodSelectorWrap: {
    marginBottom: 10,
  },
  paymentMethodLabel: {
    fontSize: 12.5,
    color: '#374151',
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  paymentMethodRow: {
    flexDirection: 'row',
    gap: 8,
  },
  paymentMethodCard: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    paddingVertical: 10,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  paymentMethodCardActive: {
    backgroundColor: '#FEFCE8',
    borderColor: '#EAB308',
  },
  paymentCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  paymentCardEmoji: {
    fontSize: 16,
  },
  paymentCardTitle: {
    fontSize: 12.5,
    color: '#374151',
    flex: 1,
    ...makeFontStyle('800'),
  },
  paymentCardTitleActive: {
    color: '#854D0E',
  },
  paymentRadioOuter: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#9CA3AF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  paymentRadioOuterActive: {
    borderColor: '#EAB308',
  },
  paymentRadioInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EAB308',
  },
  tripQuickInfoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tripDistancePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  tripDistanceText: {
    fontSize: 12,
    color: '#1F2937',
    ...makeFontStyle('700'),
  },
  tripPinSwitchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  tripPinSwitchText: {
    fontSize: 11,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  paymentPromoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  paymentSelectorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 8,
  },
  cashIconBox: {
    fontSize: 16,
  },
  paymentSelectorText: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  verticalDivider: {
    width: 1,
    height: 18,
    backgroundColor: '#E5E7EB',
    marginHorizontal: 12,
  },
  promoAppliedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 6,
  },
  yellowCheckCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  yellowCheckMark: {
    color: '#111827',
    fontSize: 11,
    ...makeFontStyle('900'),
  },
  promoAppliedText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('600'),
  },
  moreDotsBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  moreDotsText: {
    fontSize: 16,
    color: '#374151',
    ...makeFontStyle('900'),
  },
  bookActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  pinYellowCircleBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookYellowPillBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 4,
  },
  bookYellowPillText: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  bookBtnDisabled: {
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowOpacity: 0,
    elevation: 0,
  },
  bookBtnDisabledText: {
    color: '#DC2626',
    ...makeFontStyle('800'),
  },
  chooseDestHeroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
    gap: 10,
  },
  chooseDestHeroIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chooseDestHeroTitle: {
    fontSize: 14.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  chooseDestHeroSub: {
    fontSize: 11.5,
    color: '#78350F',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  chooseDestHeroBtn: {
    backgroundColor: '#111827',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  chooseDestHeroBtnText: {
    fontSize: 12,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  nearbyRidersBadgeRow: {
    marginBottom: 10,
  },
  nearbyRidersBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 8,
  },
  greenPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  nearbyRidersBadgeText: {
    fontSize: 12,
    color: '#065F46',
    ...makeFontStyle('700'),
  },
  priceSubHint: {
    fontSize: 10,
    color: '#DC2626',
    marginTop: 1,
    ...makeFontStyle('700'),
  },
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
  parcelWeightCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1.5,
    borderColor: '#FEF08A',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  parcelWeightHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  parcelWeightTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  parcelWeightIcon: {
    fontSize: 18,
  },
  parcelWeightTitle: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  parcelWeightBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  parcelWeightBadgeText: {
    fontSize: 11.5,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  parcelWeightSub: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 10,
    lineHeight: 17,
  },
  weightChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  weightChipBtn: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  weightChipBtnActive: {
    backgroundColor: '#FEF08A',
    borderColor: '#FACC15',
  },
  weightChipBtnOverweight: {
    borderColor: '#FCD34D',
  },
  weightChipBtnOverweightActive: {
    backgroundColor: '#FEF08A',
    borderColor: '#EAB308',
  },
  weightChipText: {
    fontSize: 12.5,
    color: '#374151',
    ...makeFontStyle('700'),
  },
  weightChipTextActive: {
    color: '#111827',
    ...makeFontStyle('900'),
  },
  weightChipTextOverweight: {
    color: '#B45309',
  },
  customWeightInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  customWeightLabel: {
    fontSize: 12.5,
    color: '#4B5563',
    ...makeFontStyle('700'),
  },
  customWeightInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 6,
  },
  customWeightInput: {
    width: 50,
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
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  recommendCarHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  recommendCarIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recommendCarTitle: {
    fontSize: 14.5,
    color: '#854D0E',
    marginBottom: 4,
    ...makeFontStyle('900'),
  },
  recommendCarText: {
    fontSize: 12,
    color: '#713F12',
    lineHeight: 18,
  },
  switchCarBtn: {
    marginTop: 10,
    backgroundColor: '#FACC15',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  switchCarBtnText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  overweightWarningPill: {
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  overweightWarningText: {
    fontSize: 11,
    color: '#DC2626',
    ...makeFontStyle('800'),
  },
  recommendedCarPill: {
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  recommendedCarPillText: {
    fontSize: 11,
    color: '#16A34A',
    ...makeFontStyle('800'),
  },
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
