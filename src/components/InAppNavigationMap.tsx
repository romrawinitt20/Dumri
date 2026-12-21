import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
  Linking,
  useWindowDimensions,
} from 'react-native';
import { DumriMapWebView } from './DumriMapWebView';
import { showAlert } from '../utils/alert';
import {
  speakGoogleMapsNav,
  stopGoogleMapsNav,
  primeGoogleMapsAudio,
  buildTargetIntroSpeech,
  buildTurnStageSpeech,
  buildArrivalSpeech,
  buildConfirmArrivedSpeech,
  buildReroutingSpeech,
  buildRerouteReadySpeech,
  buildGoogleMapsLaunchSpeech,
  NavServiceType,
  NavVehicleType,
} from '../services/googleMapsVoiceService';
import { launchGoogleMapsGpsNavigation } from '../utils/navigationHelper';
import {
  activateNavigationWakeLock,
  deactivateNavigationWakeLock,
} from '../utils/navigationWakeLock';
import {
  GoogleRouteService,
  haversineMeters,
  ARRIVAL_SHORTCIRCUIT_METERS,
} from '../services/googleRouteService';

function safeInlineJson(val: unknown): string {
  return JSON.stringify(val)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export interface NavigationPoint {
  title: string;
  name: string;
  address: string;
  lat?: number | string | null;
  lng?: number | string | null;
  phone?: string;
}

export function parseCoordNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(n) || n === 0) return null;
  return n;
}

export interface InAppNavigationMapProps {
  riderCoords?: { lat: number; lng: number } | null;
  riderLocationName?: string;
  riderSpeedKmh?: number | null;
  riderHeading?: number | null;
  shopPoint: NavigationPoint;
  customerPoint: NavigationPoint;
  activeTarget: 'shop' | 'customer';
  onSelectTarget: (target: 'shop' | 'customer') => void;
  onRefreshGps?: () => void;
  isGpsDetecting?: boolean;
  distanceKm?: number;
  orderNo?: string;
  isNavigating?: boolean;
  onToggleNavigation?: (navigating: boolean) => void;
  orderStatus?: string;
  /** Service category so Thai voice announcements match Food / Ride / Parcel / Mart */
  serviceType?: NavServiceType;
  /** Vehicle mode so Google Maps launches Motorcycle (mode=l) vs Car (mode=d) accurately */
  vehicleType?: NavVehicleType;
  /** Called when the rider taps "ถึงแล้ว" (Grab-style "I've arrived") near or at the current target */
  onArrived?: (target: 'shop' | 'customer') => void;
  /** Called when navigation map enters or leaves expanded fullscreen mode */
  onFullscreenChange?: (isFullscreen: boolean) => void;
}

export interface NavStep {
  maneuver: string; // 'depart' | 'turn' | 'new name' | 'arrive'
  modifier?: string; // 'left' | 'right' | 'slight left' | 'slight right' | 'straight' | 'uturn'
  name: string;
  distanceM: number;
  durationS: number;
  location: [number, number]; // [lat, lng]
}

/**
 * Opens Google Maps Navigation directly like major delivery/ride apps (Grab, LINE MAN)
 * Automatically triggers Turn-by-Turn GPS Navigation in Thai with Motorcycle (mode=l) vs Car (mode=d).
 */
export function openGoogleMapsAppNavigation(
  destLat: number,
  destLng: number,
  destName: string,
  originCoords?: { lat: number; lng: number } | null,
  vehicleType: NavVehicleType = 'bike'
) {
  launchGoogleMapsGpsNavigation(
    { lat: destLat, lng: destLng, name: destName },
    originCoords ? { lat: originCoords.lat, lng: originCoords.lng } : null,
    vehicleType
  ).catch(() => {});
}

/**
 * Resolves real pickup/dropoff coordinates safely:
 * - ALWAYS preserves real Thailand coordinates (even 40–150 km inter-district trips across อ.ศรีธาตุ / อ.ท่าคันโท / อุดรธานี!)
 * - Only adapts legacy mock Bangkok Ari demo coords (13.77-13.79, 100.54-100.55) when the rider is > 300 km away,
 *   or when point coordinates are completely missing.
 */
export function resolveSmartCoords(
  point: NavigationPoint,
  riderCoords: { lat: number; lng: number } | null | undefined,
  _offset?: { lat: number; lng: number }
): { lat: number; lng: number; isAdapted: boolean; isValid: boolean } {
  const lat = parseCoordNumber(point.lat);
  const lng = parseCoordNumber(point.lng);

  if (lat !== null && lng !== null) {
    const isLegacyMockBangkok =
      lat >= 13.76 &&
      lat <= 13.80 &&
      lng >= 100.53 &&
      lng <= 100.56;

    if (
      isLegacyMockBangkok &&
      riderCoords &&
      Number.isFinite(riderCoords.lat) &&
      Number.isFinite(riderCoords.lng)
    ) {
      const dLat = Math.abs(lat - riderCoords.lat);
      const dLng = Math.abs(lng - riderCoords.lng);
      if (dLat > 2.5 || dLng > 2.5) {
        return {
          lat: Number(riderCoords.lat.toFixed(6)),
          lng: Number(riderCoords.lng.toFixed(6)),
          isAdapted: true,
          isValid: false,
        };
      }
    }
    return { lat, lng, isAdapted: false, isValid: true };
  }

  // Never fabricate a fake offset pin in a paddy field when coords are missing
  if (riderCoords && Number.isFinite(riderCoords.lat) && Number.isFinite(riderCoords.lng)) {
    return {
      lat: Number(riderCoords.lat.toFixed(6)),
      lng: Number(riderCoords.lng.toFixed(6)),
      isAdapted: true,
      isValid: false,
    };
  }

  // Fallback center: อ.ศรีธาตุ จ.อุดรธานี
  return {
    lat: 16.9685,
    lng: 103.2089,
    isAdapted: true,
    isValid: false,
  };
}

export function InAppNavigationMap({
  riderCoords,
  riderLocationName,
  riderSpeedKmh = null,
  riderHeading = null,
  shopPoint,
  customerPoint,
  activeTarget,
  onSelectTarget,
  onRefreshGps,
  isGpsDetecting = false,
  distanceKm = 1.2,
  orderNo,
  isNavigating = false,
  onToggleNavigation,
  orderStatus,
  serviceType = 'food',
  vehicleType = 'bike',
  onArrived,
  onFullscreenChange,
}: InAppNavigationMapProps) {
  const { height: winHeight } = useWindowDimensions();
  const [isDrivingMode, setIsDrivingMode] = useState(false);
  const [isRerouting, setIsRerouting] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isCenterLocked, setIsCenterLocked] = useState(true);
  const [arrivalConfirmed, setArrivalConfirmed] = useState(false);
  const [lastLiveSyncTime, setLastLiveSyncTime] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(
      now.getSeconds()
    ).padStart(2, '0')}`;
  });
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [mapLayerStyle, setMapLayerStyle] = useState<'road' | 'satellite'>('road');
  const mapWebViewRef = useRef<any>(null);
  const onFullscreenChangeRef = useRef(onFullscreenChange);
  onFullscreenChangeRef.current = onFullscreenChange;

  const setExpandedWithNotify = useCallback((next: boolean) => {
    setIsExpanded(next);
    onFullscreenChangeRef.current?.(next);
  }, []);

  // Re-measure Leaflet map size whenever expanded/inline viewport changes
  useEffect(() => {
    const t1 = setTimeout(() => {
      try {
        mapWebViewRef.current?.postMessage({ type: 'RESIZE_MAP' });
      } catch {}
    }, 180);
    const t2 = setTimeout(() => {
      try {
        mapWebViewRef.current?.postMessage({ type: 'RESIZE_MAP' });
      } catch {}
    }, 450);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [isExpanded, winHeight]);

  // Ensure parent leaves fullscreen if this component unmounts
  useEffect(() => {
    return () => {
      onFullscreenChangeRef.current?.(false);
    };
  }, []);

  // Live Navigation State synced every second from REAL hardware GPS
  const [liveNavState, setLiveNavState] = useState<{
    stepIndex: number;
    totalSteps: number;
    maneuverIcon: string;
    maneuverArrow: string;
    maneuverDesc: string;
    nextManeuverText: string | null;
    distanceM: number;
    totalRemainingM: number;
    totalRemainingS: number;
    speedKmh: number;
    lanes: { arrow: string; valid: boolean }[] | null;
    approaching: boolean;
    hasArrived: boolean;
    destinationSide: 'left' | 'right' | null;
  }>({
    stepIndex: 0,
    totalSteps: 1,
    maneuverIcon: '⬆️',
    maneuverArrow: 'กำลังคำนวณเส้นทาง GPS จริง...',
    maneuverDesc: `มุ่งหน้าไปยัง ${shopPoint.name || 'จุดรับงาน'}`,
    nextManeuverText: null,
    distanceM: 0,
    totalRemainingM: Math.round((distanceKm || 1.2) * 1000),
    totalRemainingS: Math.max(60, Math.round((distanceKm || 1.2) * 150)),
    speedKmh: 0,
    lanes: null,
    approaching: false,
    hasArrived: false,
    destinationSide: null,
  });

  // Track 3-stage major-platform voice alerts per maneuver (500m -> 150m -> 40m)
  const spokenStagesRef = useRef<Record<string, { far: boolean; medium: boolean; immediate: boolean }>>({});

  // Status check: Has pickup completed (food picked up / passenger on board / parcel collected)?
  const isFoodPickedUp = orderStatus === 'picked_up' || orderStatus === 'delivering' || orderStatus === 'delivered';
  const effectiveTarget = isFoodPickedUp ? activeTarget : 'shop';
  const currentTargetPoint = effectiveTarget === 'shop' ? shopPoint : customerPoint;

  const serviceLabels = useMemo(() => {
    if (serviceType === 'ride') {
      return {
        pickupTitle: 'จุดรับผู้โดยสาร',
        dropoffTitle: 'จุดส่งผู้โดยสาร',
        pickupDoneLabel: 'รับผู้โดยสารแล้ว',
        pickupWaitAlert: 'กรุณารับผู้โดยสารขึ้นรถก่อน จึงจะเปิดการนำทางไปส่งปลายทางได้',
        pickupHint: 'กรุณาตรวจชื่อผู้โดยสารและยืนยันรับขึ้นรถ',
        dropoffHint: 'ถึงจุดหมายผู้โดยสารแล้ว กรุณาตรวจสอบสัมภาระก่อนจบงาน',
      };
    }
    if (serviceType === 'parcel') {
      return {
        pickupTitle: 'จุดรับพัสดุ',
        dropoffTitle: 'จุดส่งพัสดุ',
        pickupDoneLabel: 'รับพัสดุแล้ว',
        pickupWaitAlert: 'กรุณารับพัสดุและถ่ายรูปยืนยันก่อน จึงจะเปิดการนำทางไปส่งผู้รับได้',
        pickupHint: 'กรุณาตรวจสอบสภาพพัสดุและถ่ายรูปยืนยันการรับ',
        dropoffHint: 'กรุณาติดต่อผู้รับและถ่ายรูปยืนยันการส่งมอบพัสดุ',
      };
    }
    if (serviceType === 'mart') {
      return {
        pickupTitle: 'ร้านฝากซื้อ',
        dropoffTitle: 'จุดส่งลูกค้า',
        pickupDoneLabel: 'ซื้อของครบแล้ว',
        pickupWaitAlert: 'กรุณาซื้อของและยืนยันที่ร้านก่อน จึงจะเปิดการนำทางไปส่งลูกค้าได้',
        pickupHint: 'กรุณาถ่ายรูปสินค้าคู่ป้ายพร้อมเพย์หน้าร้านส่งให้ลูกค้าในแชท',
        dropoffHint: 'กรุณาโทรติดต่อลูกค้าเพื่อส่งมอบสินค้าฝากซื้อ',
      };
    }
    return {
      pickupTitle: 'ร้านอาหาร',
      dropoffTitle: 'ลูกค้า',
      pickupDoneLabel: 'รับอาหารแล้ว',
      pickupWaitAlert: 'กรุณารับอาหารจากร้านค้าและถ่ายรูปยืนยันก่อน จึงจะเปิดการนำทางไปส่งลูกค้าได้',
      pickupHint: 'กรุณาแจ้งหมายเลขคำสั่งซื้อและตรวจรับอาหารครบถ้วน',
      dropoffHint: 'กรุณาโทรติดต่อลูกค้าเพื่อส่งมอบอาหาร',
    };
  }, [serviceType]);

  // Anchor ONLY real, validated coordinates so missing coords never lock a fallback pin
  const anchoredTargetsRef = useRef<Record<string, { lat: number; lng: number; isValid: boolean }>>({});

  // 1. Resolve Shop Coordinates (Pickup Point 1)
  const resolvedShopCoords = useMemo(() => {
    const pLat = parseCoordNumber(shopPoint.lat);
    const pLng = parseCoordNumber(shopPoint.lng);
    const anchorKey = `${orderNo || 'default'}|shop|${pLat ?? ''}|${pLng ?? ''}`;
    if (anchoredTargetsRef.current[anchorKey]?.isValid) {
      return anchoredTargetsRef.current[anchorKey];
    }
    const res = resolveSmartCoords(shopPoint, riderCoords);
    if (res.isValid && !res.isAdapted) {
      anchoredTargetsRef.current[anchorKey] = res;
    }
    return res;
  }, [orderNo, shopPoint.name, shopPoint.lat, shopPoint.lng, riderCoords]);

  // 2. Resolve Customer Coordinates (Dropoff Point 2)
  const resolvedCustomerCoords = useMemo(() => {
    const cLat = parseCoordNumber(customerPoint.lat);
    const cLng = parseCoordNumber(customerPoint.lng);
    const anchorKey = `${orderNo || 'default'}|customer|${cLat ?? ''}|${cLng ?? ''}`;
    if (anchoredTargetsRef.current[anchorKey]?.isValid) {
      return anchoredTargetsRef.current[anchorKey];
    }
    const baseCoords = resolvedShopCoords?.isValid ? resolvedShopCoords : riderCoords;
    const res = resolveSmartCoords(customerPoint, baseCoords);
    if (res.isValid && !res.isAdapted) {
      anchoredTargetsRef.current[anchorKey] = res;
    }
    return res;
  }, [orderNo, customerPoint.name, customerPoint.lat, customerPoint.lng, resolvedShopCoords, riderCoords]);

  // Initial rider coords snapshot for Leaflet map bootstrap
  const initialRiderCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  if (!initialRiderCoordsRef.current && riderCoords?.lat && riderCoords?.lng) {
    initialRiderCoordsRef.current = { lat: riderCoords.lat, lng: riderCoords.lng };
  }

  // 3. Current Delivery Leg Start (Origin):
  // Always prefer LIVE rider hardware GPS when available; fall back to shop coords on customer leg or อ.ศรีธาตุ
  const resolvedStartCoords = useMemo(() => {
    if (riderCoords?.lat && riderCoords?.lng) {
      return { lat: riderCoords.lat, lng: riderCoords.lng };
    }
    if (effectiveTarget === 'customer') {
      return {
        lat: resolvedShopCoords.lat,
        lng: resolvedShopCoords.lng,
      };
    }
    return {
      lat: initialRiderCoordsRef.current?.lat || 16.9685,
      lng: initialRiderCoordsRef.current?.lng || 103.2089,
    };
  }, [effectiveTarget, resolvedShopCoords, riderCoords?.lat, riderCoords?.lng]);

  // 4. Current Delivery Leg Destination (Target)
  const resolvedTargetCoords = useMemo(() => {
    if (effectiveTarget === 'customer') {
      return resolvedCustomerCoords;
    }
    return resolvedShopCoords;
  }, [effectiveTarget, resolvedCustomerCoords, resolvedShopCoords]);

  // Keep latest rider telemetry in ref for 1-second push loop without recreating timers
  const latestRiderRef = useRef<{
    lat?: number;
    lng?: number;
    speedKmh: number | null;
    heading: number | null;
  }>({
    lat: riderCoords?.lat,
    lng: riderCoords?.lng,
    speedKmh: riderSpeedKmh,
    heading: riderHeading,
  });
  latestRiderRef.current = {
    lat: riderCoords?.lat,
    lng: riderCoords?.lng,
    speedKmh: riderSpeedKmh,
    heading: riderHeading,
  };

  const originStr = useMemo(() => {
    return `${resolvedStartCoords.lat.toFixed(5)},${resolvedStartCoords.lng.toFixed(5)}`;
  }, [resolvedStartCoords.lat, resolvedStartCoords.lng]);

  const destStr = useMemo(() => {
    return `${resolvedTargetCoords.lat.toFixed(5)},${resolvedTargetCoords.lng.toFixed(5)}`;
  }, [resolvedTargetCoords.lat, resolvedTargetCoords.lng]);

  // Real Haversine distance from current live origin to destination
  const realDistanceKm = useMemo(() => {
    const origin = resolvedStartCoords;
    const dest = resolvedTargetCoords;
    if (origin?.lat && origin?.lng && dest?.lat && dest?.lng) {
      const R = 6371;
      const dLat = ((dest.lat - origin.lat) * Math.PI) / 180;
      const dLon = ((dest.lng - origin.lng) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((origin.lat * Math.PI) / 180) *
          Math.cos((dest.lat * Math.PI) / 180) *
          Math.sin(dLon / 2) *
          Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return Math.max(0.1, Math.round(R * c * 10) / 10);
    }
    return distanceKm || (effectiveTarget === 'shop' ? 1.1 : 1.8);
  }, [resolvedStartCoords, resolvedTargetCoords, distanceKm, effectiveTarget]);

  const realDistanceKmRef = useRef<number>(realDistanceKm);
  realDistanceKmRef.current = realDistanceKm;

  // Keep screen awake whenever live in-app driving mode is active (like Grab / Google Maps)
  useEffect(() => {
    if (isDrivingMode) {
      activateNavigationWakeLock().catch(() => {});
    } else {
      deactivateNavigationWakeLock().catch(() => {});
    }
  }, [isDrivingMode]);

  const lastSentGpsRef = useRef<{ lat: number; lng: number; speedKmh: number; ts: number } | null>(null);
  const isFetchingGoogleRouteRef = useRef<boolean>(false);

  // Fetch official Google Routes API v2 (TWO_WHEELER / DRIVE in Thai) via hardened Edge Function
  const fetchAndInjectGoogleRoute = useCallback(
    async (forceReroute = false, overrideOrigin?: { lat: number; lng: number }) => {
      if (isFetchingGoogleRouteRef.current) return;
      const origin = overrideOrigin || latestRiderRef.current;
      const dest = resolvedTargetCoords;
      if (!origin?.lat || !origin?.lng || !dest?.lat || !dest?.lng) return;

      const straightDist = haversineMeters(origin.lat, origin.lng, dest.lat, dest.lng);
      if (straightDist <= ARRIVAL_SHORTCIRCUIT_METERS) {
        try {
          mapWebViewRef.current?.postMessage({
            type: 'INJECT_GOOGLE_ROUTE',
            provider: 'arrived_shortcircuit',
            distanceMeters: Math.round(straightDist),
            durationSeconds: 0,
            coords: [
              [origin.lat, origin.lng],
              [dest.lat, dest.lng],
            ],
            steps: [],
            isReroute: forceReroute,
          });
        } catch {}
        return;
      }

      isFetchingGoogleRouteRef.current = true;
      try {
        const res = await GoogleRouteService.fetchRiderRoute({
          originLat: origin.lat,
          originLng: origin.lng,
          destLat: dest.lat,
          destLng: dest.lng,
          vehicleType,
          forceReroute,
        });
        if (res && mapWebViewRef.current) {
          mapWebViewRef.current.postMessage({
            type: 'INJECT_GOOGLE_ROUTE',
            provider: res.provider,
            distanceMeters: res.distanceMeters,
            durationSeconds: res.durationSeconds,
            coords: res.coords,
            steps: res.steps,
            isReroute: forceReroute,
          });
        } else if (mapWebViewRef.current) {
          mapWebViewRef.current.postMessage({
            type: 'FALLBACK_OPEN_ROUTE',
            isReroute: forceReroute,
          });
        }
      } catch {
        try {
          mapWebViewRef.current?.postMessage({
            type: 'FALLBACK_OPEN_ROUTE',
            isReroute: forceReroute,
          });
        } catch {}
      } finally {
        isFetchingGoogleRouteRef.current = false;
      }
    },
    [resolvedTargetCoords.lat, resolvedTargetCoords.lng, vehicleType]
  );

  const fetchAndInjectGoogleRouteRef = useRef(fetchAndInjectGoogleRoute);
  fetchAndInjectGoogleRouteRef.current = fetchAndInjectGoogleRoute;

  // 1-Second Clock Sync ONLY (eliminates redundant UPDATE_RIDER_COORDS jitter spam when stationary)
  useEffect(() => {
    const clockInterval = setInterval(() => {
      const now = new Date();
      setLastLiveSyncTime(
        `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(
          now.getSeconds()
        ).padStart(2, '0')}`
      );
    }, 1000);

    return () => clearInterval(clockInterval);
  }, [effectiveTarget]);

  // Smart Stationary-Filtered Live GPS transmitter (posts to WebView ONLY on meaningful movement >= 4m or speed >= 5 km/h)
  useEffect(() => {
    if (!riderCoords?.lat || !riderCoords?.lng || !mapWebViewRef.current) return;
    const nowMs = Date.now();
    const speedVal = typeof riderSpeedKmh === 'number' && Number.isFinite(riderSpeedKmh) ? riderSpeedKmh : 0;
    const prev = lastSentGpsRef.current;
    const movedM = prev ? haversineMeters(prev.lat, prev.lng, riderCoords.lat, riderCoords.lng) : Infinity;
    const shouldSend =
      !prev ||
      movedM >= 4 ||
      (speedVal >= 5 && nowMs - prev.ts >= 900);

    if (!shouldSend) return;

    lastSentGpsRef.current = {
      lat: riderCoords.lat,
      lng: riderCoords.lng,
      speedKmh: speedVal,
      ts: nowMs,
    };

    try {
      mapWebViewRef.current.postMessage({
        type: 'UPDATE_RIDER_COORDS',
        lat: riderCoords.lat,
        lng: riderCoords.lng,
        speedKmh: riderSpeedKmh,
        heading: riderHeading,
        timestamp: nowMs,
      });
    } catch {}
  }, [riderCoords?.lat, riderCoords?.lng, riderSpeedKmh, riderHeading, effectiveTarget]);

  // Official Google-Style Thai Navigation Voice helper with Priority Queue
  const speakNav = useCallback(
    (text: string, priority: 'normal' | 'urgent' | 'override' = 'normal', allowRepeat = false) => {
      if (!voiceEnabled) return;
      try {
        speakGoogleMapsNav(text, { priority, allowRepeat });
      } catch (err) {
        console.warn('Thai Nav Voice error:', err);
      }
    },
    [voiceEnabled]
  );

  const voiceEnabledRef = useRef<boolean>(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const speakNavRef = useRef(speakNav);
  speakNavRef.current = speakNav;
  const targetNameRef = useRef<string>(currentTargetPoint.name || 'จุดรับส่ง');
  targetNameRef.current = currentTargetPoint.name || 'จุดรับส่ง';
  const serviceTypeRef = useRef<NavServiceType>(serviceType);
  serviceTypeRef.current = serviceType;
  const effectiveTargetRef = useRef<'shop' | 'customer'>(effectiveTarget);
  effectiveTargetRef.current = effectiveTarget;

  // Announce once when target or order changes using accurate service-type Thai phrasing
  useEffect(() => {
    spokenStagesRef.current = {};
    if (voiceEnabledRef.current) {
      const distKm = realDistanceKmRef.current;
      const intro = buildTargetIntroSpeech(
        serviceType,
        effectiveTarget,
        currentTargetPoint.name || '',
        distKm
      );
      speakNavRef.current(intro, 'normal');
    }
  }, [effectiveTarget, orderNo, serviceType, shopPoint.name, customerPoint.name]);

  // Handle messages from interactive map WebView (Google Routes v2 + 3-Stage Voice Alerts + Reroute + Arrival Side)
  const handleMapMessage = useCallback((msg: any) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'MAP_READY') {
      lastSentGpsRef.current = null;
      fetchAndInjectGoogleRouteRef.current(false);
      return;
    }

    if (msg.type === 'REQUEST_GOOGLE_REROUTE') {
      setIsRerouting(true);
      spokenStagesRef.current = {};
      if (voiceEnabledRef.current) {
        speakNavRef.current(buildReroutingSpeech(), 'urgent', true);
      }
      const overrideOrigin =
        typeof msg.lat === 'number' && typeof msg.lng === 'number'
          ? { lat: msg.lat, lng: msg.lng }
          : undefined;
      fetchAndInjectGoogleRouteRef.current(true, overrideOrigin);
      return;
    }

    if (msg.type === 'NAV_REROUTING') {
      setIsRerouting(true);
      spokenStagesRef.current = {};
      if (voiceEnabledRef.current) {
        speakNavRef.current(buildReroutingSpeech(), 'urgent', true);
      }
      return;
    }

    if (msg.type === 'NAV_REROUTE_READY') {
      setIsRerouting(false);
      if (voiceEnabledRef.current) {
        speakNavRef.current(buildRerouteReadySpeech(), 'normal');
      }
      return;
    }

    if (msg.type === 'NAV_PROGRESS') {
      setIsRerouting(false);
      setLiveNavState((prev) => {
        const nextDistanceM = Math.round(msg.distanceM || 0);
        const nextTotalRemainingM = Math.round(msg.totalRemainingM || 0);
        const nextTotalRemainingS = Math.round(msg.totalRemainingS || 0);
        const nextSpeedKmh = Math.round(msg.speedKmh || 0);
        const nextHasArrived = Boolean(msg.hasArrived);
        const nextApproaching = Boolean(msg.approaching) || nextHasArrived;
        const nextDestSide: 'left' | 'right' | null =
          msg.destinationSide === 'left' || msg.destinationSide === 'right'
            ? msg.destinationSide
            : prev.destinationSide;
        const nextLanes: { arrow: string; valid: boolean }[] | null = Array.isArray(msg.lanes) ? msg.lanes : null;
        const lanesKey = nextLanes ? nextLanes.map((l) => l.arrow + (l.valid ? '1' : '0')).join('') : '';
        const prevLanesKey = prev.lanes ? prev.lanes.map((l) => l.arrow + (l.valid ? '1' : '0')).join('') : '';
        if (
          prev.stepIndex === (msg.stepIndex || 0) &&
          prev.maneuverArrow === (msg.maneuverArrow || 'ตรงไป') &&
          prev.maneuverDesc === (msg.maneuverDesc || '') &&
          prev.distanceM === nextDistanceM &&
          prev.totalRemainingM === nextTotalRemainingM &&
          prev.totalRemainingS === nextTotalRemainingS &&
          prev.hasArrived === nextHasArrived &&
          prev.approaching === nextApproaching &&
          prev.destinationSide === nextDestSide &&
          prevLanesKey === lanesKey
        ) {
          return prev;
        }
        return {
          stepIndex: msg.stepIndex || 0,
          totalSteps: msg.totalSteps || 1,
          maneuverIcon: msg.maneuverIcon || '⬆️',
          maneuverArrow: msg.maneuverArrow || 'ตรงไป',
          maneuverDesc: msg.maneuverDesc || '',
          nextManeuverText: msg.nextManeuverText || null,
          distanceM: nextDistanceM,
          totalRemainingM: nextTotalRemainingM,
          totalRemainingS: nextTotalRemainingS,
          speedKmh: nextSpeedKmh,
          lanes: nextLanes,
          approaching: nextApproaching,
          hasArrived: nextHasArrived,
          destinationSide: nextDestSide,
        };
      });

      // Major-Platform 3-Stage Thai Voice Alerts (500m -> 150m -> 40m + Roundabout exit + Chained turn)
      const maneuverKey = msg.maneuverId || `${msg.maneuverIcon}|${msg.maneuverDesc}`;
      const turnDistM = Math.round(msg.distanceM || 0);
      if (
        voiceEnabledRef.current &&
        !msg.hasArrived &&
        !msg.isDirectFallback &&
        maneuverKey &&
        msg.shortAction &&
        msg.shortAction !== 'ถึงจุดหมาย'
      ) {
        if (!spokenStagesRef.current[maneuverKey]) {
          spokenStagesRef.current[maneuverKey] = { far: false, medium: false, immediate: false };
        }
        const st = spokenStagesRef.current[maneuverKey];

        // Stage 3 (Urgent Immediate Turn <= 85m): speak Google Thai instruction verbatim when available
        if (turnDistM <= 85 && turnDistM > 6 && !st.immediate) {
          st.immediate = true;
          st.medium = true;
          st.far = true;
          const phrase = buildTurnStageSpeech({
            stage: 'immediate',
            distanceM: turnDistM,
            shortAction: msg.shortAction,
            roadName: msg.roadName,
            googleInstruction: msg.googleInstruction || null,
            roundaboutExit: msg.roundaboutExit,
            nextShortAction: msg.nextShortAction,
            nextDistanceM: msg.nextDistanceM,
          });
          speakNavRef.current(phrase, 'urgent');
        }
        // Stage 2 (Medium Prep 86m–240m): "อีก 150 เมตร ..."
        else if (turnDistM <= 240 && turnDistM > 85 && !st.medium) {
          st.medium = true;
          st.far = true;
          const phrase = buildTurnStageSpeech({
            stage: 'medium',
            distanceM: turnDistM,
            shortAction: msg.shortAction,
            roadName: msg.roadName,
            googleInstruction: msg.googleInstruction || null,
            roundaboutExit: msg.roundaboutExit,
          });
          speakNavRef.current(phrase, 'normal');
        }
        // Stage 1 (Far Preview 241m–550m): "อีก 400 เมตร ..."
        else if (turnDistM <= 550 && turnDistM > 240 && !st.far) {
          st.far = true;
          const phrase = buildTurnStageSpeech({
            stage: 'far',
            distanceM: turnDistM,
            shortAction: msg.shortAction,
            roadName: msg.roadName,
            googleInstruction: msg.googleInstruction || null,
            roundaboutExit: msg.roundaboutExit,
          });
          speakNavRef.current(phrase, 'normal');
        }
      }
    } else if (msg.type === 'NAV_ARRIVED') {
      const destSide: 'left' | 'right' | null =
        msg.destinationSide === 'left' || msg.destinationSide === 'right' ? msg.destinationSide : null;
      const sideBadge =
        destSide === 'left' ? ' (อยู่ทางซ้ายมือ)' : destSide === 'right' ? ' (อยู่ทางขวามือ)' : '';
      setLiveNavState((prev) => ({
        ...prev,
        maneuverIcon: '🎯',
        maneuverArrow: `ถึงจุดหมายแล้ว: ${targetNameRef.current}`,
        maneuverDesc: `ถึง ${targetNameRef.current} เรียบร้อยแล้ว${sideBadge}`,
        nextManeuverText: null,
        distanceM: 0,
        totalRemainingM: 0,
        totalRemainingS: 0,
        lanes: null,
        approaching: true,
        hasArrived: true,
        destinationSide: destSide,
      }));
      setIsDrivingMode(false);
      setExpandedWithNotify(false);
      onToggleNavigation?.(false);
      if (voiceEnabledRef.current) {
        speakNavRef.current(
          buildArrivalSpeech(
            serviceTypeRef.current,
            effectiveTargetRef.current,
            targetNameRef.current,
            destSide
          ),
          'urgent',
          true
        );
      }
    } else if (msg.type === 'NAV_FOLLOW_CHANGED') {
      setIsCenterLocked(Boolean(msg.autoFollow));
    }
  }, [onToggleNavigation, setExpandedWithNotify]);

  // Reset arrival confirmation & voice stages whenever the destination / order changes
  useEffect(() => {
    setArrivalConfirmed(false);
    spokenStagesRef.current = {};
  }, [effectiveTarget, orderNo]);

  // Sync live 2D driving camera + wake lock + expanded viewport when parent triggers navigation
  useEffect(() => {
    if (isNavigating && !isDrivingMode) {
      primeGoogleMapsAudio();
      setIsDrivingMode(true);
      setIsCenterLocked(true);
      setExpandedWithNotify(true);
      if (mapWebViewRef.current) {
        try {
          mapWebViewRef.current.postMessage({ type: 'START_LIVE_GPS_NAV' });
        } catch {}
      }
    }
  }, [isNavigating]);

  // Stop voice TTS and release wake lock cleanly when unmounting navigation view
  useEffect(() => {
    return () => {
      try {
        stopGoogleMapsNav();
        deactivateNavigationWakeLock().catch(() => {});
      } catch {}
    };
  }, []);

  // Grab-style "ถึงแล้ว" (I've arrived) confirmation with service-type-accurate Thai speech
  const handleConfirmArrived = () => {
    setArrivalConfirmed(true);
    setIsDrivingMode(false);
    setExpandedWithNotify(false);
    onToggleNavigation?.(false);
    speakNav(buildConfirmArrivedSpeech(serviceType, effectiveTarget), 'override', true);
    onArrived?.(effectiveTarget);
  };

  // Grab-style route overview (whole remaining route, north-up)
  const handleRouteOverview = () => {
    setIsCenterLocked(false);
    try {
      mapWebViewRef.current?.postMessage({ type: 'OVERVIEW' });
    } catch {}
  };

  // Estimated arrival clock time (Grab shows "ถึงประมาณ HH:MM")
  const etaClockText = useMemo(() => {
    const eta = new Date(Date.now() + Math.max(0, liveNavState.totalRemainingS) * 1000);
    return `${String(eta.getHours()).padStart(2, '0')}:${String(eta.getMinutes()).padStart(2, '0')}`;
  }, [liveNavState.totalRemainingS]);

  // Start 100% REAL GPS Live In-App Navigation (NO fake simulation; locks screen awake + auto-expands!)
  const handleStartInAppNavigation = () => {
    primeGoogleMapsAudio();
    setIsDrivingMode(true);
    setIsCenterLocked(true);
    setExpandedWithNotify(true);
    onToggleNavigation?.(true);
    setLiveNavState((prev) => ({ ...prev, hasArrived: false, approaching: false }));
    setArrivalConfirmed(false);
    spokenStagesRef.current = {};
    speakNav(
      buildTargetIntroSpeech(
        serviceType,
        effectiveTarget,
        currentTargetPoint.name || 'จุดหมาย',
        realDistanceKmRef.current
      ),
      'override',
      true
    );
    if (mapWebViewRef.current) {
      try {
        mapWebViewRef.current.postMessage({ type: 'START_LIVE_GPS_NAV' });
      } catch {}
    }
    onRefreshGps?.();
  };

  const handleStopDriving = () => {
    setIsDrivingMode(false);
    setExpandedWithNotify(false);
    onToggleNavigation?.(false);
    stopGoogleMapsNav();
    if (mapWebViewRef.current) {
      try {
        mapWebViewRef.current.postMessage({ type: 'STOP_LIVE_GPS_NAV' });
      } catch {}
    }
  };

  const handleRepeatVoice = () => {
    primeGoogleMapsAudio();
    const spoken = `${liveNavState.maneuverArrow} ${liveNavState.maneuverDesc || ''}`.trim();
    speakNav(spoken, 'override', true);
  };

  // Launch Native Google Maps App directly with Motorcycle (mode=l) vs Car (mode=d)
  const handleLaunchGoogleMapsApp = () => {
    primeGoogleMapsAudio();
    speakNav(buildGoogleMapsLaunchSpeech(serviceType, effectiveTarget, vehicleType), 'override', true);
    openGoogleMapsAppNavigation(
      resolvedTargetCoords.lat,
      resolvedTargetCoords.lng,
      currentTargetPoint.name,
      resolvedStartCoords,
      vehicleType
    );
  };

  const handleCall = () => {
    const rawPhone = String(currentTargetPoint.phone || '').replace(/[^0-9+]/g, '');
    if (!rawPhone) {
      showAlert('ไม่พบเบอร์โทรศัพท์', 'ไม่มีข้อมูลเบอร์โทรศัพท์ติดต่อสำหรับจุดหมายนี้');
      return;
    }
    Linking.openURL(`tel:${rawPhone}`).catch(() => {
      showAlert('ไม่สามารถโทรออกได้', `เบอร์โทรศัพท์: ${rawPhone}`);
    });
  };

  const handleRecenter = () => {
    setIsCenterLocked(true);
    if (mapWebViewRef.current) {
      try {
        mapWebViewRef.current.postMessage({ type: 'RECENTER' });
      } catch {}
    }
  };

  // Fallback Google Maps Directions Embed URL
  const embedUrl = useMemo(() => {
    const encodedOrigin = encodeURIComponent(originStr);
    const encodedDest = encodeURIComponent(destStr);
    return `https://maps.google.com/maps?saddr=${encodedOrigin}&daddr=${encodedDest}&dirflg=d&output=embed&hl=th`;
  }, [originStr, destStr]);

  // High-performance Real-GPS Interactive Leaflet Map HTML (Play Store-Safe OSM Tiles + Thai Turn-by-Turn)
  const interactiveMapHtml = useMemo(() => {
    const startLat = Number.isFinite(resolvedStartCoords.lat) ? resolvedStartCoords.lat : 16.9685;
    const startLng = Number.isFinite(resolvedStartCoords.lng) ? resolvedStartCoords.lng : 103.2089;
    const targetLat = Number.isFinite(resolvedTargetCoords.lat) ? resolvedTargetCoords.lat : 16.9685;
    const targetLng = Number.isFinite(resolvedTargetCoords.lng) ? resolvedTargetCoords.lng : 103.2089;
    const isShop = effectiveTarget === 'shop';
    const targetTitle = isShop
      ? shopPoint.name || serviceLabels.pickupTitle
      : customerPoint.name || serviceLabels.dropoffTitle;
    const targetIcon = isShop
      ? serviceType === 'ride'
        ? '🙋'
        : serviceType === 'parcel'
        ? '📦'
        : serviceType === 'mart'
        ? '🛒'
        : '🏪'
      : '📍';
    const targetColor = isShop ? '#F59E0B' : '#EF4444';
    const vehicleIcon = vehicleType === 'car' ? '🚗' : '🛵';
    const shopLat = Number.isFinite(resolvedShopCoords.lat) ? resolvedShopCoords.lat : 16.9685;
    const shopLng = Number.isFinite(resolvedShopCoords.lng) ? resolvedShopCoords.lng : 103.2089;
    const initialOriginLat = Number.isFinite(initialRiderCoordsRef.current?.lat)
      ? initialRiderCoordsRef.current!.lat
      : 16.9685;
    const initialOriginLng = Number.isFinite(initialRiderCoordsRef.current?.lng)
      ? initialRiderCoordsRef.current!.lng
      : 103.2089;
    const targetTitleJson = safeInlineJson(targetTitle);

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map { width: 100%; height: 100%; background: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    
    /* Rider Animated Marker with 3D Heading Rotation */
    .rider-container {
      position: relative;
      width: 48px;
      height: 48px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .rider-pulse {
      position: absolute;
      width: 44px;
      height: 44px;
      border-radius: 50%;
      background: rgba(37, 99, 235, 0.2);
      border: 1.5px solid rgba(37, 99, 235, 0.55);
      animation: riderPulseAnim 2s infinite ease-out;
    }
    .rider-badge {
      width: 56px;
      height: 56px;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      z-index: 2;
      transform-origin: 50% 50%;
      will-change: transform;
    }
    @keyframes riderPulseAnim {
      0% { transform: scale(0.6); opacity: 1; }
      100% { transform: scale(1.4); opacity: 0; }
    }

    /* Target Pin Marker */
    .target-container {
      display: flex;
      flex-direction: column;
      align-items: center;
      transform: translate(-50%, -100%);
    }
    .target-bubble {
      background: #0F172A;
      color: #FFFFFF;
      font-size: 11px;
      font-weight: 800;
      padding: 4px 8px;
      border-radius: 8px;
      white-space: nowrap;
      box-shadow: 0 4px 12px rgba(0,0,0,0.25);
      margin-bottom: 4px;
      border: 1.5px solid #FFFFFF;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .target-pin {
      width: 34px;
      height: 34px;
      border-radius: 17px;
      background: ${targetColor};
      border: 2.5px solid #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.25);
    }

    /* Upcoming Turn Point Marker (Highlights exact turn intersection ahead) */
    .next-turn-marker {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #FACC15;
      border: 3px solid #0F172A;
      box-shadow: 0 0 0 5px rgba(250, 204, 21, 0.45), 0 2px 8px rgba(0, 0, 0, 0.35);
      animation: turnPulseAnim 1.5s infinite ease-in-out;
    }
    @keyframes turnPulseAnim {
      0% { transform: scale(0.92); box-shadow: 0 0 0 3px rgba(250, 204, 21, 0.55); }
      50% { transform: scale(1.12); box-shadow: 0 0 0 8px rgba(250, 204, 21, 0.15); }
      100% { transform: scale(0.92); box-shadow: 0 0 0 3px rgba(250, 204, 21, 0.55); }
    }

    /* Grab Speedometer & 1s GPS Floating Overlay */
    .speedometer-badge {
      position: absolute;
      bottom: 12px;
      left: 12px;
      background: rgba(15, 23, 42, 0.92);
      backdrop-filter: blur(8px);
      color: #FFFFFF;
      padding: 6px 12px;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.2);
      font-size: 13px;
      font-weight: 900;
      box-shadow: 0 4px 12px rgba(0,0,0,0.25);
      z-index: 1000;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .speedometer-pulse {
      width: 8px;
      height: 8px;
      border-radius: 4px;
      background: #22C55E;
      animation: gpsBlink 1s infinite;
    }
    @keyframes gpsBlink {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.8); }
    }
    .live-gps-pill-map {
      position: absolute;
      bottom: 12px;
      right: 12px;
      background: rgba(15, 23, 42, 0.88);
      backdrop-filter: blur(6px);
      color: #FFFFFF;
      padding: 5px 10px;
      border-radius: 10px;
      border: 1px solid rgba(34, 197, 94, 0.45);
      font-size: 11px;
      font-weight: 800;
      box-shadow: 0 3px 10px rgba(0,0,0,0.22);
      z-index: 1000;
      display: flex;
      align-items: center;
      gap: 5px;
    }

    .leaflet-control-zoom {
      border: none !important;
      box-shadow: 0 2px 8px rgba(0,0,0,0.12) !important;
      border-radius: 10px !important;
      overflow: hidden;
    }
    .leaflet-control-zoom a {
      background: #FFFFFF !important;
      color: #0F172A !important;
      border: 1px solid #E2E8F0 !important;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div id="speedometer" class="speedometer-badge" style="display: none;">
    <div class="speedometer-pulse"></div>
    <span id="speed-val">35</span> กม./ชม.
  </div>
  <div id="live-gps-chip" class="live-gps-pill-map">
    <div class="speedometer-pulse"></div>
    <span id="gps-chip-text">GPS สดทุก 1 วิ</span>
  </div>

  <script>
    var riderLat = ${startLat};
    var riderLng = ${startLng};
    var initialStartLat = ${startLat};
    var initialStartLng = ${startLng};
    var targetLat = ${targetLat};
    var targetLng = ${targetLng};
    var targetTitle = ${targetTitleJson};
    var isCustomerStage = ${!isShop};
    var isMotorcycleMode = ${vehicleType !== 'car' ? 'true' : 'false'};
    var shopLat = ${shopLat};
    var shopLng = ${shopLng};
    var initialRiderDeskLat = ${initialOriginLat};
    var initialRiderDeskLng = ${initialOriginLng};

    var map = L.map('map', {
      center: [riderLat, riderLng],
      zoom: 17,
      maxZoom: 19,
      zoomControl: true,
      attributionControl: false
    });

    // Google Maps Thai Road tiles (default, matches Customer app) + Satellite hybrid + OSM error fallback
    var roadLayer = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=th', {
      subdomains: ['0', '1', '2', '3'],
      maxZoom: 19
    });
    var satelliteLayer = L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=th', {
      subdomains: ['0', '1', '2', '3'],
      maxZoom: 19
    });
    var osmFallbackLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19
    });
    var googleTileErrCount = 0;
    var usingOsmFallback = false;
    roadLayer.on('tileerror', function() {
      googleTileErrCount += 1;
      if (!usingOsmFallback && googleTileErrCount > 4) {
        usingOsmFallback = true;
        try {
          if (map.hasLayer(roadLayer)) map.removeLayer(roadLayer);
          osmFallbackLayer.addTo(map);
        } catch (e) {}
      }
    });
    roadLayer.addTo(map);

    map.whenReady(function() {
      setTimeout(function() {
        try {
          map.invalidateSize(false);
          map.setView(currentDisplayPos, 17, { animate: false });
        } catch (e) {}
      }, 150);
    });

    window.addEventListener('resize', function() {
      try {
        map.invalidateSize(false);
        if (autoFollow && !isOverviewMode) {
          map.setView(currentDisplayPos, Math.min(18, Math.max(16, map.getZoom() || 17)), { animate: false });
        }
      } catch (e) {}
    });

    // Pause autoFollow if rider drags the map manually; Recenter button re-enables it
    map.on('dragstart', function() {
      autoFollow = false;
      sendToParent({ type: 'NAV_FOLLOW_CHANGED', autoFollow: false });
    });

    // Crisp 2D Google Maps-style Directional Navigation Arrow Puck (white ring + #2563EB chevron + heading beam cone)
    var puckSvg = '<svg width="56" height="56" viewBox="0 0 56 56" fill="none">' +
      '<defs><linearGradient id="beam" x1="28" y1="28" x2="28" y2="2" gradientUnits="userSpaceOnUse">' +
      '<stop offset="0%" stop-color="#2563EB" stop-opacity="0.34"/>' +
      '<stop offset="100%" stop-color="#2563EB" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      '<path d="M28 28 L12 4 A28 28 0 0 1 44 4 Z" fill="url(#beam)"/>' +
      '<circle cx="28" cy="28" r="15" fill="#FFFFFF" stroke="rgba(15,23,42,0.16)" stroke-width="1.5"/>' +
      '<circle cx="28" cy="28" r="12" fill="#2563EB"/>' +
      '<path d="M28 19 L34 33 L28 30 L22 33 Z" fill="#FFFFFF"/>' +
      '</svg>';
    var riderIcon = L.divIcon({
      className: '',
      html: '<div class="rider-container"><div class="rider-pulse"></div><div id="rider-badge" class="rider-badge">' + puckSvg + '</div></div>',
      iconSize: [56, 56],
      iconAnchor: [28, 28]
    });
    var riderMarker = L.marker([riderLat, riderLng], { icon: riderIcon, zIndexOffset: 1000 }).addTo(map);
    var riderAnimFrame = null;
    function animateRiderMarkerTo(nextLat, nextLng, durationMs) {
      if (riderAnimFrame) {
        cancelAnimationFrame(riderAnimFrame);
        riderAnimFrame = null;
      }
      var cur = riderMarker.getLatLng();
      var startLat = cur.lat;
      var startLng = cur.lng;
      var moveDist = calculateDistanceM(startLat, startLng, nextLat, nextLng);
      if (moveDist < 0.3 || moveDist > 500 || typeof requestAnimationFrame !== 'function') {
        riderMarker.setLatLng([nextLat, nextLng]);
        return;
      }
      var dur = durationMs || 550;
      var t0 = Date.now();
      function step() {
        var p = Math.min(1, (Date.now() - t0) / dur);
        var e = 1 - Math.pow(1 - p, 3);
        riderMarker.setLatLng([
          startLat + (nextLat - startLat) * e,
          startLng + (nextLng - startLng) * e
        ]);
        if (p < 1) {
          riderAnimFrame = requestAnimationFrame(step);
        } else {
          riderAnimFrame = null;
        }
      }
      riderAnimFrame = requestAnimationFrame(step);
    }

    // Target Custom Icon (Clean pin without text bubble)
    var targetIcon = L.divIcon({
      className: '',
      html: '<div class="target-container"><div class="target-pin">${targetIcon}</div></div>',
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    var targetMarker = L.marker([targetLat, targetLng], { icon: targetIcon }).addTo(map);

    // In customer stage (pickup completed): also display the pickup pin
    if (isCustomerStage) {
      var shopIcon = L.divIcon({
        className: '',
        html: '<div class="target-container"><div class="target-pin" style="background:#059669;">🏪</div></div>',
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      L.marker([shopLat, shopLng], { icon: shopIcon, zIndexOffset: 500 }).addTo(map);
    }

    // Upcoming Turn Highlight Marker
    var nextTurnIcon = L.divIcon({
      className: '',
      html: '<div class="next-turn-marker"></div>',
      iconSize: [18, 18],
      iconAnchor: [9, 9]
    });
    var nextTurnMarker = null;

    // Route polyline layers & cumulative geometry metadata
    var borderLine = null;
    var routeLine = null;
    var fullRouteCoords = [];
    var cumDistAtVertex = [];
    var totalRouteDistM = 0;
    var routeSteps = [];
    var totalDistanceM = 1100;
    var totalDurationS = 180;
    var arriveModifier = '';
    var isDirectFallback = false;
    var routeRetryTimer = null;

    // 100% Real-GPS Live Tracking Engine State (NO fake simulation)
    var isLiveNavActive = false;
    var lastSnappedSegIndex = 0;
    var currentDisplayPos = [riderLat, riderLng];
    var autoFollow = true;
    var hasSentArrived = false;

    // Crisp 2D North-Up map: latest vehicle heading (deg clockwise from north) rotates the SVG arrow puck
    var lastVehicleHeading = 0;
    var isOverviewMode = false;

    // Live GPS history, Stationary Deadband & off-route detection (eliminates indoor GPS jitter)
    var STATIONARY_SPEED_KMH = 5;
    var STATIONARY_DRIFT_M = 6;
    var CAMERA_MOVE_THRESHOLD_M = 6;
    var ARRIVAL_GUARD_M = 40;
    var lastProcessedGpsLat = riderLat;
    var lastProcessedGpsLng = riderLng;
    var lastProcessedGpsTime = Date.now();
    var lastAnchoredLat = riderLat;
    var lastAnchoredLng = riderLng;
    var lastCameraLat = riderLat;
    var lastCameraLng = riderLng;
    var smoothedHeading = 0;
    var lastRerouteAt = 0;
    var isFetchingRoute = false;
    var googleRouteBootTimer = null;
    var activeRouteProvider = 'pending';

    function sendToParent(data) {
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(data));
        } else if (window.parent && window.parent.postMessage) {
          window.parent.postMessage(data, '*');
        }
      } catch (e) {}
    }

    function calculateBearing(lat1, lon1, lat2, lon2) {
      var dLon = ((lon2 - lon1) * Math.PI) / 180;
      var y = Math.sin(dLon) * Math.cos((lat2 * Math.PI) / 180);
      var x =
        Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
        Math.sin((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.cos(dLon);
      var brng = (Math.atan2(y, x) * 180) / Math.PI;
      return (brng + 360) % 360;
    }

    function calculateDistanceM(lat1, lon1, lat2, lon2) {
      var R = 6371e3;
      var phi1 = (lat1 * Math.PI) / 180;
      var phi2 = (lat2 * Math.PI) / 180;
      var dPhi = ((lat2 - lat1) * Math.PI) / 180;
      var dLam = ((lon2 - lon1) * Math.PI) / 180;
      var a = Math.sin(dPhi/2)*Math.sin(dPhi/2) + Math.cos(phi1)*Math.cos(phi2)*Math.sin(dLam/2)*Math.sin(dLam/2);
      var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
      return R * c;
    }

    function formatDistThai(meters) {
      var m = Math.max(0, Math.round(meters));
      if (m >= 1000) {
        return (m / 1000).toFixed(1) + ' กม.';
      }
      if (m >= 100) {
        return (Math.round(m / 10) * 10) + ' ม.';
      }
      if (m > 0) {
        return Math.max(5, Math.round(m / 5) * 5) + ' ม.';
      }
      return '0 ม.';
    }

    function rotateRiderBadge(bearingDeg) {
      if (typeof bearingDeg === 'number' && !isNaN(bearingDeg)) {
        lastVehicleHeading = bearingDeg;
      }
      var badge = document.getElementById('rider-badge');
      if (badge && typeof bearingDeg === 'number' && !isNaN(bearingDeg)) {
        badge.style.transform = 'rotate(' + Math.round(bearingDeg) + 'deg)';
      }
    }

    function zoomForSpeed(speedKmh) {
      if (speedKmh >= 45) return 16;
      if (speedKmh >= 20) return 17;
      return 17;
    }

    // Strict dead-center 2D rider follow camera (no look-ahead offset, pure 2D tile pane)
    function applyDrivingCamera(pos, headingDeg, speedKmh, durationSec) {
      if (!autoFollow || isOverviewMode || !pos) return;
      var heading = typeof headingDeg === 'number' && !isNaN(headingDeg) ? headingDeg : lastVehicleHeading;
      var zoom = zoomForSpeed(speedKmh || 0);
      rotateRiderBadge(heading);
      map.setView([pos[0], pos[1]], zoom, {
        animate: true,
        duration: typeof durationSec === 'number' ? durationSec : 0.45
      });
    }

    function resetCameraNorthUp() {
      rotateRiderBadge(lastVehicleHeading);
    }

    // Map OSRM lane indications to compact arrows for the lane-guidance strip
    function laneArrow(indications) {
      var ind = (indications && indications[0]) || 'straight';
      switch (ind) {
        case 'left': return '←';
        case 'slight left': return '↖';
        case 'sharp left': return '↙';
        case 'right': return '→';
        case 'slight right': return '↗';
        case 'sharp right': return '↘';
        case 'uturn': return '↶';
        default: return '↑';
      }
    }

    function parseManeuver(type, modifier, roadName, exitNum) {
      var arrow = '⬆️';
      var shortAction = 'ตรงไป';
      var mod = (modifier || '').toLowerCase();
      var t = (type || '').toLowerCase();

      if (t === 'arrive') {
        arrow = '🎯';
        shortAction = 'ถึงจุดหมาย';
      } else if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn') {
        arrow = '🔄';
        shortAction = (exitNum && exitNum > 0)
          ? ('เข้าวงเวียน ใช้ทางออกที่ ' + exitNum)
          : 'เข้าวงเวียน';
      } else if (t === 'exit roundabout' || t === 'exit rotary') {
        arrow = '↗️';
        shortAction = 'ออกจากวงเวียน';
      } else if (t === 'fork') {
        if (mod.indexOf('left') !== -1) {
          arrow = '↖️';
          shortAction = 'เบี่ยงซ้ายที่ทางแยก';
        } else if (mod.indexOf('right') !== -1) {
          arrow = '↗️';
          shortAction = 'เบี่ยงขวาที่ทางแยก';
        } else {
          arrow = '⬆️';
          shortAction = 'ตรงไปตามทางแยก';
        }
      } else if (t === 'merge') {
        arrow = mod.indexOf('left') !== -1 ? '↖️' : mod.indexOf('right') !== -1 ? '↗️' : '⬆️';
        shortAction = 'เชื่อมเข้าสู่ถนน';
      } else if (t === 'off ramp' || t === 'on ramp') {
        arrow = mod.indexOf('left') !== -1 ? '↖️' : '↗️';
        shortAction = t === 'off ramp' ? 'ออกทางลาด' : 'ขึ้นทางลาด';
      } else if (mod.indexOf('uturn') !== -1) {
        arrow = '↩️';
        shortAction = 'กลับรถ';
      } else if (mod.indexOf('sharp left') !== -1) {
        arrow = '↙️';
        shortAction = 'เลี้ยวซ้ายหักศอก';
      } else if (mod.indexOf('slight left') !== -1) {
        arrow = '↖️';
        shortAction = 'เบี่ยงซ้าย';
      } else if (mod.indexOf('left') !== -1) {
        arrow = '⬅️';
        shortAction = 'เลี้ยวซ้าย';
      } else if (mod.indexOf('sharp right') !== -1) {
        arrow = '↘️';
        shortAction = 'เลี้ยวขวาหักศอก';
      } else if (mod.indexOf('slight right') !== -1) {
        arrow = '↗️';
        shortAction = 'เบี่ยงขวา';
      } else if (mod.indexOf('right') !== -1) {
        arrow = '➡️';
        shortAction = 'เลี้ยวขวา';
      }

      var text = shortAction + (roadName ? ' เข้าสู่ ' + roadName : '');
      if (t === 'arrive') {
        text = 'ถึงจุดหมายแล้ว: ' + targetTitle;
      }
      return { arrow: arrow, shortAction: shortAction, text: text };
    }

    // Determine whether destination pin lies on the rider's left or right side on approach
    function computeDestinationSide() {
      var mod = (arriveModifier || '').toLowerCase();
      if (mod.indexOf('left') !== -1) return 'left';
      if (mod.indexOf('right') !== -1) return 'right';
      if (isDirectFallback || fullRouteCoords.length < 2) return null;

      var endPt = fullRouteCoords[fullRouteCoords.length - 1];
      var prevIdx = fullRouteCoords.length - 2;
      // Walk back until we have at least an 8-meter final approach vector
      while (prevIdx > 0 && calculateDistanceM(fullRouteCoords[prevIdx][0], fullRouteCoords[prevIdx][1], endPt[0], endPt[1]) < 8) {
        prevIdx--;
      }
      var prevPt = fullRouteCoords[prevIdx];
      var cosLat = Math.cos((endPt[0] * Math.PI) / 180);
      var kx = 111320 * cosLat;
      var ky = 110540;
      var fx = (endPt[1] - prevPt[1]) * kx;
      var fy = (endPt[0] - prevPt[0]) * ky;
      var segLen = Math.sqrt(fx * fx + fy * fy);
      if (segLen < 3) return null;

      var tx = (targetLng - prevPt[1]) * kx;
      var ty = (targetLat - prevPt[0]) * ky;
      var cross = fx * ty - fy * tx;
      var perpOffsetM = cross / segLen;
      if (perpOffsetM >= 4) return 'left';
      if (perpOffsetM <= -4) return 'right';
      return null;
    }

    // Precompute exact cumulative distances for vertices and map every turn step monotonically along the route
    function prepareRouteMetadata() {
      cumDistAtVertex = [0];
      var acc = 0;
      for (var i = 1; i < fullRouteCoords.length; i++) {
        acc += calculateDistanceM(
          fullRouteCoords[i - 1][0],
          fullRouteCoords[i - 1][1],
          fullRouteCoords[i][0],
          fullRouteCoords[i][1]
        );
        cumDistAtVertex.push(acc);
      }
      totalRouteDistM = acc;

      var searchStart = 0;
      for (var s = 0; s < routeSteps.length; s++) {
        var step = routeSteps[s];
        if (step.maneuverType === 'arrive' || s === routeSteps.length - 1) {
          step.vertexIndex = Math.max(0, fullRouteCoords.length - 1);
          step.cumDistM = totalRouteDistM;
          continue;
        }
        var bestIdx = searchStart;
        var bestDist = Infinity;
        for (var v = searchStart; v < fullRouteCoords.length; v++) {
          var d = calculateDistanceM(
            fullRouteCoords[v][0],
            fullRouteCoords[v][1],
            step.location[0],
            step.location[1]
          );
          if (d < bestDist) {
            bestDist = d;
            bestIdx = v;
          }
          // Stop scanning far past an exact match (< 15m)
          if (bestDist < 15 && d > 60) {
            break;
          }
        }
        step.vertexIndex = bestIdx;
        step.cumDistM = cumDistAtVertex[bestIdx] || 0;
        searchStart = bestIdx;
      }

      lastSnappedSegIndex = 0;
      hasSentArrived = false;
    }

    // Exact perpendicular point-to-segment projection onto fullRouteCoords (smooth meter-by-meter road snapping)
    function projectPointOntoRoute(lat, lng) {
      if (fullRouteCoords.length < 2) {
        var directRem = calculateDistanceM(lat, lng, targetLat, targetLng);
        return {
          segIndex: 0,
          t: 0,
          snappedLat: lat,
          snappedLng: lng,
          perpDistM: 0,
          traveledM: 0,
          remainingM: directRem,
          bearing: calculateBearing(lat, lng, targetLat, targetLng)
        };
      }

      var cosLat = Math.cos((lat * Math.PI) / 180);
      var kx = 111320 * cosLat;
      var ky = 110540;

      var bestScore = Infinity;
      var bestResult = null;

      for (var i = 0; i < fullRouteCoords.length - 1; i++) {
        var a = fullRouteCoords[i];
        var b = fullRouteCoords[i + 1];

        var ax = a[1] * kx;
        var ay = a[0] * ky;
        var bx = b[1] * kx;
        var by = b[0] * ky;
        var px = lng * kx;
        var py = lat * ky;

        var abx = bx - ax;
        var aby = by - ay;
        var abLenSq = abx * abx + aby * aby;
        var t = 0;
        if (abLenSq > 0.0001) {
          t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
          if (t < 0) t = 0;
          if (t > 1) t = 1;
        }

        var projLat = a[0] + t * (b[0] - a[0]);
        var projLng = a[1] + t * (b[1] - a[1]);
        var perpDistM = calculateDistanceM(lat, lng, projLat, projLng);

        // Mild forward preference around lastSnappedSegIndex so overlapping intersections don't jump backward
        var forwardBias = 0;
        if (i < lastSnappedSegIndex - 1) {
          forwardBias = 12;
        } else if (i > lastSnappedSegIndex + 15) {
          forwardBias = 8;
        }
        var score = perpDistM + forwardBias;

        if (score < bestScore) {
          bestScore = score;
          var segLen = (cumDistAtVertex[i + 1] || 0) - (cumDistAtVertex[i] || 0);
          var traveledM = (cumDistAtVertex[i] || 0) + t * segLen;
          var remainingM = Math.max(0, totalRouteDistM - traveledM);
          bestResult = {
            segIndex: i,
            t: t,
            snappedLat: projLat,
            snappedLng: projLng,
            perpDistM: perpDistM,
            traveledM: traveledM,
            remainingM: remainingM,
            bearing: calculateBearing(a[0], a[1], b[0], b[1])
          };
        }
      }

      return bestResult;
    }

    // CORE FEATURE: Dynamically trim/erase the route polyline behind the rider's vehicle in real time
    // Only the remaining route IN FRONT of the vehicle is displayed; passed route disappears completely!
    function updateRouteTrail(posLat, posLng, segIndex, remainingM) {
      if (!fullRouteCoords.length) return;

      if (remainingM <= 20 || segIndex >= fullRouteCoords.length - 1) {
        if (borderLine) borderLine.setLatLngs([]);
        if (routeLine) routeLine.setLatLngs([]);
        if (nextTurnMarker) {
          map.removeLayer(nextTurnMarker);
          nextTurnMarker = null;
        }
        return;
      }

      var remainingCoords = [[posLat, posLng]].concat(fullRouteCoords.slice(segIndex + 1));
      if (borderLine) borderLine.setLatLngs(remainingCoords);
      if (routeLine) routeLine.setLatLngs(remainingCoords);
    }

    // Compute exact upcoming turn instruction, roundabout exit, chained next turn, ETA, and notify React Native
    function updateProgressAtDistance(traveledM, remainingM, segIndex, speedKmh) {
      if (!fullRouteCoords.length) return;
      var remM = Math.max(0, Math.round(remainingM));
      var effectiveMps = speedKmh > 5 ? (speedKmh / 3.6) : 8.5; // ~30 km/h local road avg
      var timeRem = remM <= 25 ? 0 : Math.max(15, Math.round(remM / effectiveMps));
      var destSide = computeDestinationSide();

      // Update live GPS chip on map
      var chipEl = document.getElementById('gps-chip-text');
      if (chipEl) {
        chipEl.innerText = remM <= 25
          ? 'ถึงจุดหมายแล้ว (0 ม.)'
          : (isDirectFallback ? 'GPS ตรง • เหลือ ' : 'GPS จริง • เหลือ ') + formatDistThai(remM);
      }

      if (remM <= 25) {
        if (nextTurnMarker) {
          map.removeLayer(nextTurnMarker);
          nextTurnMarker = null;
        }
        sendToParent({
          type: 'NAV_PROGRESS',
          stepIndex: fullRouteCoords.length - 1,
          totalSteps: fullRouteCoords.length,
          maneuverId: 'arrive',
          shortAction: 'ถึงจุดหมาย',
          roadName: '',
          roundaboutExit: null,
          nextShortAction: null,
          nextDistanceM: null,
          destinationSide: destSide,
          isDirectFallback: isDirectFallback,
          maneuverIcon: '🎯',
          maneuverArrow: 'ถึงจุดหมายแล้ว: ' + targetTitle,
          maneuverDesc: 'ถึงจุดหมายปลายทางเรียบร้อยแล้ว',
          nextManeuverText: null,
          distanceM: 0,
          totalRemainingM: 0,
          totalRemainingS: 0,
          speedKmh: 0,
          hasArrived: true
        });
        return;
      }

      // Honest direct-line GPS guidance when OSRM is temporarily unreachable (never announces fake streets!)
      if (isDirectFallback) {
        if (nextTurnMarker) {
          map.removeLayer(nextTurnMarker);
          nextTurnMarker = null;
        }
        sendToParent({
          type: 'NAV_PROGRESS',
          stepIndex: segIndex,
          totalSteps: fullRouteCoords.length,
          maneuverId: 'direct-gps',
          shortAction: 'ตรงไป',
          roadName: '',
          roundaboutExit: null,
          nextShortAction: null,
          nextDistanceM: null,
          destinationSide: null,
          isDirectFallback: true,
          maneuverIcon: '🧭',
          maneuverArrow: 'มุ่งหน้าสู่จุดหมาย อีก ' + formatDistThai(remM),
          maneuverDesc: 'กำลังเชื่อมแผนที่ถนนจริงอัตโนมัติ • นำทางตามพิกัด GPS สด',
          nextManeuverText: null,
          distanceM: remM,
          totalRemainingM: remM,
          totalRemainingS: timeRem,
          speedKmh: Math.round(speedKmh || 0),
          lanes: null,
          approaching: remM <= 150,
          hasArrived: false
        });
        return;
      }

      // Find the strictly upcoming turn step ahead of current traveledM
      var upcomingIdx = -1;
      for (var s = 0; s < routeSteps.length; s++) {
        var st = routeSteps[s];
        if (s === 0 && st.maneuverType === 'depart' && routeSteps.length > 1) continue;
        if (st.cumDistM > traveledM + 12) {
          upcomingIdx = s;
          break;
        }
      }
      if (upcomingIdx === -1) {
        upcomingIdx = Math.max(0, routeSteps.length - 1);
      }

      var upcomingStep = routeSteps[upcomingIdx] || {
        maneuverIcon: '⬆️',
        shortAction: 'ตรงไป',
        roadName: '',
        roundaboutExit: null,
        maneuverType: 'arrive',
        cumDistM: totalRouteDistM,
        location: [targetLat, targetLng]
      };
      var afterStep = routeSteps[upcomingIdx + 1] || null;

      var distToTurnM = Math.max(0, Math.round(upcomingStep.cumDistM - traveledM));
      var distTurnText = formatDistThai(distToTurnM);
      var nextDistM = afterStep
        ? Math.max(0, Math.round((afterStep.cumDistM || 0) - (upcomingStep.cumDistM || 0)))
        : null;

      var hudIcon = upcomingStep.maneuverIcon || '⬆️';
      var cleanGoogleHud = (upcomingStep.googleInstruction || '').split(/\r?\n/)[0].trim();
      var hudArrow = upcomingStep.maneuverType === 'arrive'
        ? 'ตรงไปอีก ' + distTurnText + ' ถึงจุดหมาย'
        : 'อีก ' + distTurnText + ' ' + upcomingStep.shortAction;
      var hudDesc = cleanGoogleHud
        ? cleanGoogleHud
        : (upcomingStep.roadName
            ? 'เข้าสู่ ' + upcomingStep.roadName
            : 'มุ่งหน้าสู่ ' + targetTitle);
      var nextPreview = afterStep
        ? afterStep.maneuverIcon + ' ' + (afterStep.shortAction || '') + (afterStep.roadName ? ' ' + afterStep.roadName : '')
        : null;

      // Place glowing turn indicator dot at upcoming intersection (skip for final arrive pin)
      if (upcomingStep.maneuverType !== 'arrive' && upcomingStep.location) {
        if (!nextTurnMarker) {
          nextTurnMarker = L.marker(upcomingStep.location, { icon: nextTurnIcon, zIndexOffset: 600 }).addTo(map);
        } else {
          nextTurnMarker.setLatLng(upcomingStep.location);
        }
      } else if (nextTurnMarker) {
        map.removeLayer(nextTurnMarker);
        nextTurnMarker = null;
      }

      sendToParent({
        type: 'NAV_PROGRESS',
        stepIndex: segIndex,
        totalSteps: fullRouteCoords.length,
        maneuverId: upcomingIdx + ':' + upcomingStep.shortAction + ':' + (cleanGoogleHud || upcomingStep.roadName || ''),
        shortAction: upcomingStep.shortAction,
        roadName: upcomingStep.roadName || '',
        googleInstruction: upcomingStep.googleInstruction || '',
        roundaboutExit: upcomingStep.roundaboutExit || null,
        nextShortAction: afterStep && afterStep.maneuverType !== 'arrive' ? afterStep.shortAction : null,
        nextDistanceM: nextDistM,
        destinationSide: destSide,
        isDirectFallback: false,
        maneuverIcon: hudIcon,
        maneuverArrow: hudArrow,
        maneuverDesc: hudDesc,
        nextManeuverText: nextPreview,
        distanceM: distToTurnM,
        totalRemainingM: remM,
        totalRemainingS: timeRem,
        speedKmh: Math.round(speedKmh || 0),
        lanes: distToTurnM <= 300 && upcomingStep.lanes ? upcomingStep.lanes : null,
        approaching: remM <= 150,
        hasArrived: false
      });
    }

    // Decode Valhalla polyline6 shape into Leaflet [lat, lng] array
    function decodePolyline6(encoded) {
      var pts = [];
      var idx = 0, lat = 0, lng = 0;
      while (idx < encoded.length) {
        var b, shift = 0, result = 0;
        do {
          b = encoded.charCodeAt(idx++) - 63;
          result |= (b & 0x1f) << shift;
          shift += 5;
        } while (b >= 0x20 && idx < encoded.length);
        lat += (result & 1) ? ~(result >> 1) : (result >> 1);
        shift = 0; result = 0;
        do {
          b = encoded.charCodeAt(idx++) - 63;
          result |= (b & 0x1f) << shift;
          shift += 5;
        } while (b >= 0x20 && idx < encoded.length);
        lng += (result & 1) ? ~(result >> 1) : (result >> 1);
        pts.push([lat / 1e6, lng / 1e6]);
      }
      return pts;
    }

    function parseValhallaManeuver(vType, roadName, exitNum) {
      var t = 'straight';
      var mod = '';
      if (vType === 4 || vType === 5 || vType === 6) {
        t = 'arrive';
        if (vType === 5) mod = 'right';
        if (vType === 6) mod = 'left';
      } else if (vType === 1 || vType === 2 || vType === 3) {
        t = 'depart';
      } else if (vType === 26 || vType === 27) {
        t = 'roundabout';
      } else if (vType === 15) {
        t = 'turn'; mod = 'left';
      } else if (vType === 14) {
        t = 'turn'; mod = 'sharp left';
      } else if (vType === 16 || vType === 18) {
        t = 'turn'; mod = 'slight left';
      } else if (vType === 10) {
        t = 'turn'; mod = 'right';
      } else if (vType === 11) {
        t = 'turn'; mod = 'sharp right';
      } else if (vType === 9 || vType === 19) {
        t = 'turn'; mod = 'slight right';
      } else if (vType === 12 || vType === 13) {
        t = 'turn'; mod = 'uturn';
      } else if (vType === 20 || vType === 21) {
        t = 'off ramp'; mod = vType === 21 ? 'left' : 'right';
      } else if (vType === 23 || vType === 24) {
        t = 'fork'; mod = vType === 24 ? 'left' : 'right';
      } else if (vType === 25) {
        t = 'merge';
      }
      var p = parseManeuver(t, mod, roadName, exitNum);
      return { maneuverType: t, maneuverModifier: mod, arrow: p.arrow, shortAction: p.shortAction, text: p.text };
    }

    function formatThaiRoadLabel(rawName) {
      var clean = (rawName || '').trim();
      if (!clean) return '';
      var hasPrefix = /^(ถนน|ถ\.|ซอย|ซ\.|ทางหลวง|ทล\.|สะพาน)/.test(clean);
      return hasPrefix ? clean : ('ถนน ' + clean);
    }

    function parseGoogleManeuverCode(code) {
      var c = String(code || 'STRAIGHT').toUpperCase();
      switch (c) {
        case 'TURN_LEFT': return { arrow: '⬅️', shortAction: 'เลี้ยวซ้าย', type: 'turn', mod: 'left' };
        case 'TURN_SLIGHT_LEFT': return { arrow: '↖️', shortAction: 'เบี่ยงซ้าย', type: 'turn', mod: 'slight left' };
        case 'TURN_SHARP_LEFT': return { arrow: '↙️', shortAction: 'เลี้ยวซ้ายหักศอก', type: 'turn', mod: 'sharp left' };
        case 'TURN_RIGHT': return { arrow: '➡️', shortAction: 'เลี้ยวขวา', type: 'turn', mod: 'right' };
        case 'TURN_SLIGHT_RIGHT': return { arrow: '↗️', shortAction: 'เบี่ยงขวา', type: 'turn', mod: 'slight right' };
        case 'TURN_SHARP_RIGHT': return { arrow: '↘️', shortAction: 'เลี้ยวขวาหักศอก', type: 'turn', mod: 'sharp right' };
        case 'UTURN_LEFT':
        case 'UTURN_RIGHT': return { arrow: '↩️', shortAction: 'กลับรถ', type: 'turn', mod: 'uturn' };
        case 'ROUNDABOUT_LEFT':
        case 'ROUNDABOUT_RIGHT': return { arrow: '🔄', shortAction: 'เข้าวงเวียน', type: 'roundabout', mod: '' };
        case 'FORK_LEFT': return { arrow: '↖️', shortAction: 'เบี่ยงซ้ายที่ทางแยก', type: 'fork', mod: 'left' };
        case 'FORK_RIGHT': return { arrow: '↗️', shortAction: 'เบี่ยงขวาที่ทางแยก', type: 'fork', mod: 'right' };
        case 'RAMP_LEFT': return { arrow: '↖️', shortAction: 'ออกทางลาดซ้าย', type: 'off ramp', mod: 'left' };
        case 'RAMP_RIGHT': return { arrow: '↗️', shortAction: 'ออกทางลาดขวา', type: 'off ramp', mod: 'right' };
        case 'MERGE': return { arrow: '⬆️', shortAction: 'เชื่อมเข้าสู่ถนน', type: 'merge', mod: '' };
        case 'DEPART': return { arrow: '⬆️', shortAction: 'มุ่งหน้าไป', type: 'depart', mod: '' };
        default: return { arrow: '⬆️', shortAction: 'ตรงไป', type: 'straight', mod: '' };
      }
    }

    // <= 40m Instant Arrival Guard (prevents 2.5km campus U-turn detours when already at shop/customer!)
    function applyImmediateArrivalState(straightDistM) {
      if (googleRouteBootTimer) { clearTimeout(googleRouteBootTimer); googleRouteBootTimer = null; }
      if (routeRetryTimer) { clearTimeout(routeRetryTimer); routeRetryTimer = null; }
      isFetchingRoute = false;
      isDirectFallback = false;
      activeRouteProvider = 'arrived_shortcircuit';
      totalDistanceM = Math.max(0, Math.round(straightDistM || 0));
      totalDurationS = 0;
      fullRouteCoords = [[riderLat, riderLng], [targetLat, targetLng]];
      routeSteps = [];

      if (borderLine) { map.removeLayer(borderLine); borderLine = null; }
      if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
      if (nextTurnMarker) { map.removeLayer(nextTurnMarker); nextTurnMarker = null; }

      routeLine = L.polyline(fullRouteCoords, {
        color: '#137333',
        weight: 5,
        opacity: 0.9,
        dashArray: '6, 8'
      }).addTo(map);

      currentDisplayPos = [riderLat, riderLng];
      riderMarker.setLatLng(currentDisplayPos);
      lastCameraLat = riderLat;
      lastCameraLng = riderLng;
      map.setView(currentDisplayPos, 17, { animate: false });

      var chipEl = document.getElementById('gps-chip-text');
      if (chipEl) chipEl.innerText = 'ถึงจุดหมายแล้ว (0 ม.)';
      var spdEl = document.getElementById('speedometer');
      if (spdEl) spdEl.style.display = 'none';

      sendToParent({
        type: 'NAV_PROGRESS',
        stepIndex: 0,
        totalSteps: 1,
        maneuverId: 'arrive',
        shortAction: 'ถึงจุดหมาย',
        roadName: '',
        googleInstruction: '',
        roundaboutExit: null,
        nextShortAction: null,
        nextDistanceM: null,
        destinationSide: null,
        isDirectFallback: false,
        maneuverIcon: '🎯',
        maneuverArrow: 'ถึงจุดหมายแล้ว: ' + targetTitle,
        maneuverDesc: 'ถึงจุดหมายปลายทางเรียบร้อยแล้ว',
        nextManeuverText: null,
        distanceM: 0,
        totalRemainingM: 0,
        totalRemainingS: 0,
        speedKmh: 0,
        hasArrived: true
      });
      if (!hasSentArrived) {
        hasSentArrived = true;
        sendToParent({ type: 'NAV_ARRIVED', destinationSide: null });
      }
    }

    function applyInjectedGoogleRoute(msg) {
      if (googleRouteBootTimer) { clearTimeout(googleRouteBootTimer); googleRouteBootTimer = null; }
      if (routeRetryTimer) { clearTimeout(routeRetryTimer); routeRetryTimer = null; }
      var straightDist = calculateDistanceM(riderLat, riderLng, targetLat, targetLng);
      if (msg.provider === 'arrived_shortcircuit' || straightDist <= ARRIVAL_GUARD_M) {
        applyImmediateArrivalState(straightDist);
        return;
      }
      var coords = Array.isArray(msg.coords) ? msg.coords : [];
      if (coords.length < 2) {
        fetchAndDrawRoute(Boolean(msg.isReroute));
        return;
      }

      isFetchingRoute = false;
      isDirectFallback = false;
      activeRouteProvider = 'google_routes_v2';
      arriveModifier = '';
      totalDistanceM = Number(msg.distanceMeters || 0);
      totalDurationS = Number(msg.durationSeconds || 0);
      fullRouteCoords = coords;

      var rawSteps = Array.isArray(msg.steps) ? msg.steps : [];
      routeSteps = rawSteps.map(function(s, idx) {
        var parsed = parseGoogleManeuverCode(s.maneuver);
        var inst = String(s.instruction || '').trim();
        if (inst.indexOf('อยู่ทางซ้าย') !== -1) arriveModifier = 'left';
        else if (inst.indexOf('อยู่ทางขวา') !== -1) arriveModifier = 'right';
        var firstLine = inst.split(/\r?\n/)[0].trim();
        var loc = (typeof s.lat === 'number' && typeof s.lng === 'number')
          ? [s.lat, s.lng]
          : coords[Math.min(coords.length - 1, idx)];
        return {
          maneuverType: parsed.type,
          maneuverModifier: parsed.mod,
          roundaboutExit: null,
          maneuverIcon: parsed.arrow,
          shortAction: parsed.shortAction,
          maneuverArrow: firstLine || parsed.shortAction,
          roadName: '',
          googleInstruction: inst,
          maneuverDesc: firstLine || ('มุ่งหน้าสู่ ' + targetTitle),
          distanceM: Math.round(Number(s.distanceMeters || 0)),
          durationS: Math.round(Number(s.durationSeconds || 0)),
          lanes: null,
          location: loc
        };
      });

      routeSteps.push({
        maneuverType: 'arrive',
        maneuverModifier: arriveModifier,
        roundaboutExit: null,
        maneuverIcon: '🎯',
        shortAction: 'ถึงจุดหมาย',
        maneuverArrow: 'ถึงจุดหมายแล้ว: ' + targetTitle,
        roadName: '',
        googleInstruction: '',
        maneuverDesc: 'ถึงจุดหมายปลายทางเรียบร้อยแล้ว',
        distanceM: 0,
        durationS: 0,
        lanes: null,
        location: [targetLat, targetLng]
      });

      renderPolylines(fullRouteCoords, Boolean(msg.isReroute));
      if (msg.isReroute) {
        sendToParent({ type: 'NAV_REROUTE_READY' });
      }
    }

    // Fallback open-source routing (Valhalla avoids highways/tolls; Car & fallback use OSRM)
    function fetchAndDrawRoute(isReroute) {
      var straightDist = calculateDistanceM(riderLat, riderLng, targetLat, targetLng);
      if (straightDist <= ARRIVAL_GUARD_M) {
        applyImmediateArrivalState(straightDist);
        return;
      }
      if (isFetchingRoute) return;
      isFetchingRoute = true;
      if (isMotorcycleMode) {
        fetchValhallaMotorcycleRoute(isReroute);
      } else {
        fetchOsrmRoute(isReroute);
      }
    }

    function fetchValhallaMotorcycleRoute(isReroute) {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timeoutId = setTimeout(function() {
        try { if (controller) controller.abort(); } catch (e) {}
      }, 5500);
      var payload = {
        locations: [
          { lat: riderLat, lon: riderLng },
          { lat: targetLat, lon: targetLng }
        ],
        costing: 'motorcycle',
        costing_options: {
          motorcycle: {
            use_highways: 0.0,
            use_tolls: 0.0,
            use_tracks: 0.25
          }
        },
        directions_options: { language: 'th-TH', units: 'kilometers' }
      };

      fetch('https://valhalla1.openstreetmap.de/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      })
        .then(function(res) {
          if (!res.ok) throw new Error('valhalla_http_' + res.status);
          return res.json();
        })
        .then(function(json) {
          clearTimeout(timeoutId);
          var leg = json && json.trip && json.trip.legs && json.trip.legs[0];
          if (!leg || !leg.shape) throw new Error('valhalla_empty');
          var coords = decodePolyline6(leg.shape);
          if (!coords || coords.length < 2) throw new Error('valhalla_short');

          if (routeRetryTimer) {
            clearTimeout(routeRetryTimer);
            routeRetryTimer = null;
          }
          isFetchingRoute = false;
          isDirectFallback = false;
          arriveModifier = '';
          totalDistanceM = (leg.summary && leg.summary.length ? leg.summary.length * 1000 : 0);
          totalDurationS = (leg.summary && leg.summary.time ? leg.summary.time : 0);
          fullRouteCoords = coords;

          var maneuvers = Array.isArray(leg.maneuvers) ? leg.maneuvers : [];
          routeSteps = maneuvers.map(function(m) {
            var streetArr = Array.isArray(m.street_names) ? m.street_names : [];
            var roadName = formatThaiRoadLabel(streetArr[0] || '');
            var exitNum = typeof m.roundabout_exit_count === 'number' ? m.roundabout_exit_count : null;
            var vType = typeof m.type === 'number' ? m.type : 0;
            var p = parseValhallaManeuver(vType, roadName, exitNum);
            if (p.maneuverType === 'arrive' && p.maneuverModifier) {
              arriveModifier = p.maneuverModifier;
            }
            var idx = Math.max(0, Math.min(coords.length - 1, Math.round(m.begin_shape_index || 0)));
            return {
              maneuverType: p.maneuverType,
              maneuverModifier: p.maneuverModifier,
              roundaboutExit: exitNum,
              maneuverIcon: p.arrow,
              shortAction: p.shortAction,
              maneuverArrow: p.text,
              roadName: roadName,
              maneuverDesc: roadName || ('มุ่งหน้าสู่ ' + targetTitle),
              distanceM: Math.round((m.length || 0) * 1000),
              durationS: Math.round(m.time || 0),
              lanes: null,
              location: coords[idx]
            };
          });

          renderPolylines(fullRouteCoords, Boolean(isReroute));
          if (isReroute) {
            sendToParent({ type: 'NAV_REROUTE_READY' });
          }
        })
        .catch(function() {
          clearTimeout(timeoutId);
          fetchOsrmRoute(isReroute);
        });
    }

    // Fallback street routing from OSRM (with roundabout exit + arrival side + auto-reroute signal)
    function fetchOsrmRoute(isReroute) {
      var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' + riderLng + ',' + riderLat + ';' + targetLng + ',' + targetLat + '?overview=full&geometries=geojson&steps=true';
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timeoutId = setTimeout(function() {
        try { if (controller) controller.abort(); } catch (e) {}
      }, 7000);

      fetch(osrmUrl, controller ? { signal: controller.signal } : undefined)
        .then(function(res) { return res.json(); })
        .then(function(json) {
          clearTimeout(timeoutId);
          isFetchingRoute = false;
          if (json && json.code === 'Ok' && json.routes && json.routes[0]) {
            if (routeRetryTimer) {
              clearTimeout(routeRetryTimer);
              routeRetryTimer = null;
            }
            isDirectFallback = false;
            arriveModifier = '';

            var route = json.routes[0];
            totalDistanceM = route.distance;
            totalDurationS = route.duration;
            var coords = route.geometry.coordinates.map(function(c) {
              return [c[1], c[0]]; // OSRM gives [lng, lat], Leaflet wants [lat, lng]
            });
            fullRouteCoords = coords;

            // Extract real road steps with Thai maneuvers + roundabout exit numbers
            if (route.legs && route.legs[0] && route.legs[0].steps) {
              routeSteps = route.legs[0].steps.map(function(s) {
                var roadName = formatThaiRoadLabel(s.name || '');
                var exitNum = s.maneuver && typeof s.maneuver.exit === 'number' ? s.maneuver.exit : null;
                if (s.maneuver && s.maneuver.type === 'arrive' && s.maneuver.modifier) {
                  arriveModifier = String(s.maneuver.modifier);
                }
                var p = parseManeuver(s.maneuver.type, s.maneuver.modifier, roadName, exitNum);
                var maneuverIntersection = (s.intersections && s.intersections[0]) || null;
                var lanes = maneuverIntersection && Array.isArray(maneuverIntersection.lanes) && maneuverIntersection.lanes.length > 1
                  ? maneuverIntersection.lanes.map(function(ln) {
                      return { arrow: laneArrow(ln.indications), valid: Boolean(ln.valid) };
                    })
                  : null;
                return {
                  maneuverType: s.maneuver.type || '',
                  maneuverModifier: s.maneuver.modifier || '',
                  roundaboutExit: exitNum,
                  maneuverIcon: p.arrow,
                  shortAction: p.shortAction,
                  maneuverArrow: p.text,
                  roadName: roadName,
                  maneuverDesc: roadName || ('มุ่งหน้าสู่ ' + targetTitle),
                  distanceM: s.distance,
                  durationS: s.duration,
                  lanes: lanes,
                  location: [s.maneuver.location[1], s.maneuver.location[0]]
                };
              });
            }
            renderPolylines(fullRouteCoords, Boolean(isReroute));
            if (isReroute) {
              sendToParent({ type: 'NAV_REROUTE_READY' });
            }
          } else {
            fallbackRoute(Boolean(isReroute));
          }
        })
        .catch(function() {
          clearTimeout(timeoutId);
          isFetchingRoute = false;
          fallbackRoute(Boolean(isReroute));
        });
    }

    // Honest direct GPS fallback when OSRM is temporarily unreachable (ZERO fake streets/turns; auto-retries every 8s)
    function fallbackRoute(isReroute) {
      isDirectFallback = true;
      arriveModifier = '';
      var directDist = Math.max(10, Math.round(calculateDistanceM(riderLat, riderLng, targetLat, targetLng)));
      totalDistanceM = directDist;
      totalDurationS = Math.max(30, Math.round(directDist / 8.5));
      fullRouteCoords = [
        [riderLat, riderLng],
        [targetLat, targetLng]
      ];
      routeSteps = [
        {
          maneuverType: 'arrive',
          maneuverModifier: '',
          roundaboutExit: null,
          maneuverIcon: '🧭',
          shortAction: 'ตรงไป',
          roadName: '',
          maneuverArrow: 'มุ่งหน้าสู่ ' + targetTitle,
          maneuverDesc: 'กำลังเชื่อมแผนที่ถนนจริงอัตโนมัติ',
          distanceM: directDist,
          durationS: totalDurationS,
          lanes: null,
          location: [targetLat, targetLng]
        }
      ];
      renderPolylines(fullRouteCoords, Boolean(isReroute));
      if (routeRetryTimer) clearTimeout(routeRetryTimer);
      routeRetryTimer = setTimeout(function() {
        routeRetryTimer = null;
        if (isDirectFallback && !hasSentArrived) {
          fetchAndDrawRoute(Boolean(isReroute));
        }
      }, 8000);
    }

    function renderPolylines(coords, isReroute) {
      if (borderLine) map.removeLayer(borderLine);
      if (routeLine) map.removeLayer(routeLine);

      prepareRouteMetadata();

      // Google Maps Navigation Blue outer casing (#1967D2)
      borderLine = L.polyline(coords, {
        color: isDirectFallback ? '#FFFFFF' : '#1967D2',
        weight: isDirectFallback ? 8 : 11,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
        dashArray: isDirectFallback ? '10, 8' : undefined
      }).addTo(map);

      // Google Maps Navigation Blue inner route stroke (#4285F4)
      routeLine = L.polyline(coords, {
        color: isDirectFallback ? '#F59E0B' : '#4285F4',
        weight: isDirectFallback ? 6 : 7,
        opacity: 1.0,
        lineCap: 'round',
        lineJoin: 'round',
        dashArray: isDirectFallback ? '10, 8' : undefined
      }).addTo(map);

      // Project initial/current rider coordinates immediately
      var proj = projectPointOntoRoute(riderLat, riderLng);
      if (!proj) return;
      currentDisplayPos = [proj.snappedLat, proj.snappedLng];
      riderMarker.setLatLng(currentDisplayPos);
      rotateRiderBadge(proj.bearing);
      updateRouteTrail(proj.snappedLat, proj.snappedLng, proj.segIndex, proj.remainingM);
      updateProgressAtDistance(proj.traveledM, proj.remainingM, proj.segIndex, 0);

      if (!isReroute) {
        if (isLiveNavActive || autoFollow || totalRouteDistM < 80) {
          map.setView(currentDisplayPos, zoomForSpeed(0), { animate: false });
        } else {
          var bounds = L.latLngBounds(coords);
          bounds.extend([riderLat, riderLng]);
          bounds.extend([targetLat, targetLng]);
          map.fitBounds(bounds, { padding: [55, 55], maxZoom: 17 });
        }
      }
    }

    // 100% Real-Time Stationary-Locked GPS Handler:
    // Enforces strict Stationary Deadband (< 5 km/h & < 6m drift = rock-solid still camera & puck)
    // and smoothly glides + updates Google Routes v2 off-route (> 45m, 15s cooldown) only when moving!
    function handleLiveGpsUpdate(lat, lng, sensorSpeedKmh, sensorHeading) {
      var movedM = calculateDistanceM(lastProcessedGpsLat, lastProcessedGpsLng, lat, lng);
      var distFromAnchor = calculateDistanceM(lastAnchoredLat, lastAnchoredLng, lat, lng);
      var nowMs = Date.now();
      var dtSec = Math.max(0.5, (nowMs - lastProcessedGpsTime) / 1000);
      var computedSpeedKmh = (typeof sensorSpeedKmh === 'number' && !isNaN(sensorSpeedKmh) && sensorSpeedKmh >= 0)
        ? sensorSpeedKmh
        : (movedM > 3 ? Math.min(110, Math.round((movedM / dtSec) * 3.6)) : 0);

      // Strict Stationary Deadband: completely freeze camera, puck & arrow when standing still (eliminates indoor jitter!)
      var spdEl = document.getElementById('speedometer');
      if (computedSpeedKmh < STATIONARY_SPEED_KMH && distFromAnchor < STATIONARY_DRIFT_M) {
        if (spdEl && computedSpeedKmh < 4) {
          spdEl.style.display = 'none';
        }
        var straightNow = calculateDistanceM(lat, lng, targetLat, targetLng);
        if (straightNow <= ARRIVAL_GUARD_M && !hasSentArrived) {
          riderLat = lat;
          riderLng = lng;
          applyImmediateArrivalState(straightNow);
        }
        return;
      }

      var computedBearing = (typeof sensorHeading === 'number' && !isNaN(sensorHeading) && sensorHeading >= 0 && computedSpeedKmh >= STATIONARY_SPEED_KMH)
        ? sensorHeading
        : (distFromAnchor >= STATIONARY_DRIFT_M ? calculateBearing(lastAnchoredLat, lastAnchoredLng, lat, lng) : null);

      lastProcessedGpsLat = lat;
      lastProcessedGpsLng = lng;
      lastProcessedGpsTime = nowMs;
      lastAnchoredLat = lat;
      lastAnchoredLng = lng;
      riderLat = lat;
      riderLng = lng;

      // Instant <= 40m arrival guard
      var straightDist = calculateDistanceM(lat, lng, targetLat, targetLng);
      if (straightDist <= ARRIVAL_GUARD_M) {
        applyImmediateArrivalState(straightDist);
        return;
      }

      if (fullRouteCoords.length < 2) {
        currentDisplayPos = [lat, lng];
        animateRiderMarkerTo(lat, lng, 600);
        if (computedBearing !== null && computedSpeedKmh >= STATIONARY_SPEED_KMH) {
          var deltaDirect = ((computedBearing - smoothedHeading + 540) % 360) - 180;
          if (Math.abs(deltaDirect) >= 12) {
            smoothedHeading = (smoothedHeading + deltaDirect * 0.35 + 360) % 360;
            rotateRiderBadge(smoothedHeading);
          }
        }
        return;
      }

      var proj = projectPointOntoRoute(lat, lng);
      if (!proj) return;

      // Off-route detection (> 45 meters from road, 15s cooldown to protect Google Routes quota)
      if (!isDirectFallback && proj.perpDistM > 45 && nowMs - lastRerouteAt > 15000 && !isFetchingRoute) {
        lastRerouteAt = nowMs;
        sendToParent({ type: 'REQUEST_GOOGLE_REROUTE', lat: lat, lng: lng });
        return;
      }

      // Snap vehicle smoothly onto the road polyline when within 35m (like Google Maps / Grab)
      var dispLat = !isDirectFallback && proj.perpDistM <= 35 ? proj.snappedLat : lat;
      var dispLng = !isDirectFallback && proj.perpDistM <= 35 ? proj.snappedLng : lng;
      currentDisplayPos = [dispLat, dispLng];
      lastSnappedSegIndex = proj.segIndex;

      animateRiderMarkerTo(dispLat, dispLng, 600);
      var targetHeading = computedBearing !== null ? computedBearing : proj.bearing;
      if (computedSpeedKmh >= STATIONARY_SPEED_KMH && typeof targetHeading === 'number' && !isNaN(targetHeading)) {
        var deltaH = ((targetHeading - smoothedHeading + 540) % 360) - 180;
        if (Math.abs(deltaH) >= 12) {
          smoothedHeading = (smoothedHeading + deltaH * 0.35 + 360) % 360;
          rotateRiderBadge(smoothedHeading);
        }
      }

      // Erase passed route line behind the vehicle immediately
      updateRouteTrail(dispLat, dispLng, proj.segIndex, proj.remainingM);

      // Show speedometer only when genuinely moving (>= 4 km/h)
      if (spdEl) {
        if (computedSpeedKmh >= 4) {
          spdEl.style.display = 'flex';
          document.getElementById('speed-val').innerText = Math.round(computedSpeedKmh);
        } else {
          spdEl.style.display = 'none';
        }
      }

      // Smooth dead-center follow camera ONLY when rider moved >= 6m from last camera center
      var distFromCamera = calculateDistanceM(lastCameraLat, lastCameraLng, dispLat, dispLng);
      if (autoFollow && !isOverviewMode && distFromCamera >= CAMERA_MOVE_THRESHOLD_M) {
        lastCameraLat = dispLat;
        lastCameraLng = dispLng;
        applyDrivingCamera(currentDisplayPos, smoothedHeading, computedSpeedKmh, 0.6);
      }

      // Update turn-by-turn HUD & 3-stage Thai voice alerts
      updateProgressAtDistance(proj.traveledM, proj.remainingM, proj.segIndex, computedSpeedKmh);

      // Arrival check (<= 40m straight-line OR <= 25m remaining on route)
      if ((proj.remainingM <= 25 || straightDist <= ARRIVAL_GUARD_M) && !hasSentArrived) {
        hasSentArrived = true;
        updateRouteTrail(targetLat, targetLng, fullRouteCoords.length - 1, 0);
        sendToParent({
          type: 'NAV_ARRIVED',
          destinationSide: computeDestinationSide()
        });
      }
    }

    // Listen for real-GPS navigation commands from React Native
    window.addEventListener('message', function(e) {
      if (!e.data) return;
      var msg = e.data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch(err) { return; }
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'START_LIVE_GPS_NAV') {
        isLiveNavActive = true;
        isOverviewMode = false;
        autoFollow = true;
        hasSentArrived = false;
        sendToParent({ type: 'NAV_FOLLOW_CHANGED', autoFollow: true });
        try { map.invalidateSize(false); } catch (err) {}
        applyDrivingCamera(currentDisplayPos, lastVehicleHeading, 0, 0.4);
        if (isDirectFallback && !isFetchingRoute) {
          fetchAndDrawRoute(false);
        }
      } else if (msg.type === 'STOP_LIVE_GPS_NAV') {
        isLiveNavActive = false;
        isOverviewMode = true;
        autoFollow = false;
        sendToParent({ type: 'NAV_FOLLOW_CHANGED', autoFollow: false });
        resetCameraNorthUp();
        var remStop = routeLine ? routeLine.getLatLngs() : [];
        var stopBounds = L.latLngBounds(remStop.length ? remStop : [currentDisplayPos]);
        stopBounds.extend(currentDisplayPos);
        stopBounds.extend([targetLat, targetLng]);
        map.fitBounds(stopBounds, { padding: [55, 55], maxZoom: 17, animate: true });
      } else if (msg.type === 'RECENTER') {
        isOverviewMode = false;
        autoFollow = true;
        sendToParent({ type: 'NAV_FOLLOW_CHANGED', autoFollow: true });
        applyDrivingCamera(currentDisplayPos, lastVehicleHeading, 0, 0.4);
      } else if (msg.type === 'OVERVIEW') {
        isOverviewMode = true;
        autoFollow = false;
        sendToParent({ type: 'NAV_FOLLOW_CHANGED', autoFollow: false });
        resetCameraNorthUp();
        var remaining = routeLine ? routeLine.getLatLngs() : [];
        var ovBounds = L.latLngBounds(remaining.length ? remaining : [currentDisplayPos]);
        ovBounds.extend(currentDisplayPos);
        ovBounds.extend([targetLat, targetLng]);
        map.fitBounds(ovBounds, { padding: [55, 55], maxZoom: 17, animate: true });
      } else if (msg.type === 'RESIZE_MAP') {
        try {
          map.invalidateSize(false);
          if (autoFollow && !isOverviewMode) {
            map.setView(currentDisplayPos, Math.min(18, Math.max(16, map.getZoom() || 17)), { animate: false });
          }
        } catch (err) {}
      } else if (msg.type === 'SET_MAP_STYLE') {
        if (msg.style === 'satellite') {
          try {
            if (map.hasLayer(roadLayer)) map.removeLayer(roadLayer);
            if (map.hasLayer(osmFallbackLayer)) map.removeLayer(osmFallbackLayer);
            if (!map.hasLayer(satelliteLayer)) satelliteLayer.addTo(map);
          } catch (err) {}
        } else {
          try {
            if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
            var baseLayer = usingOsmFallback ? osmFallbackLayer : roadLayer;
            if (!map.hasLayer(baseLayer)) baseLayer.addTo(map);
          } catch (err) {}
        }
      } else if (msg.type === 'INJECT_GOOGLE_ROUTE') {
        applyInjectedGoogleRoute(msg);
      } else if (msg.type === 'FALLBACK_OPEN_ROUTE') {
        if (googleRouteBootTimer) { clearTimeout(googleRouteBootTimer); googleRouteBootTimer = null; }
        fetchAndDrawRoute(Boolean(msg.isReroute));
      } else if (msg.type === 'UPDATE_RIDER_COORDS') {
        if (msg.lat && msg.lng) {
          handleLiveGpsUpdate(msg.lat, msg.lng, msg.speedKmh, msg.heading);
        }
      }
    });

    // Expose read-only inspection helper for diagnostics
    window.__dumriNavState = function() {
      var remainingPts = routeLine ? routeLine.getLatLngs().length : 0;
      return {
        fullPoints: fullRouteCoords.length,
        remainingPoints: remainingPts,
        totalRouteDistM: Math.round(totalRouteDistM),
        activeRouteProvider: activeRouteProvider,
        isLiveNavActive: isLiveNavActive,
        isDirectFallback: isDirectFallback,
        hasSentArrived: hasSentArrived,
        destinationSide: computeDestinationSide(),
        vehicleHeadingDeg: Math.round(lastVehicleHeading),
        autoFollow: autoFollow,
        zoom: map.getZoom(),
        currentPos: currentDisplayPos
      };
    };

    // Request official Google Routes API v2 route from React Native first (or immediate arrival if <= 40m)
    var initStraightDist = calculateDistanceM(riderLat, riderLng, targetLat, targetLng);
    if (initStraightDist <= ARRIVAL_GUARD_M) {
      applyImmediateArrivalState(initStraightDist);
    } else {
      sendToParent({ type: 'MAP_READY' });
      googleRouteBootTimer = setTimeout(function() {
        googleRouteBootTimer = null;
        if (activeRouteProvider === 'pending' && !isFetchingRoute) {
          fetchAndDrawRoute(false);
        }
      }, 4000);
    }
  </script>
</body>
</html>`;
  }, [
    effectiveTarget,
    resolvedTargetCoords.lat,
    resolvedTargetCoords.lng,
    shopPoint.name,
    customerPoint.name,
    serviceType,
    vehicleType,
    serviceLabels.pickupTitle,
    serviceLabels.dropoffTitle,
  ]);

  const inlineMapHeight = Math.max(440, Math.round(winHeight * 0.48));
  const fullscreenMapHeight = Math.max(480, Math.round(winHeight - (Platform.OS === 'android' ? 285 : 270)));

  return (
    <View style={[styles.container, isExpanded && styles.containerFullscreen]}>
      {/* 1. TOP BAR: LIVE GPS SATELLITE STATUS (hidden in fullscreen navigation for maximum map area) */}
      {!isExpanded && (
      <View style={styles.headerBar}>
        <View style={styles.headerLeft}>
          <View style={styles.liveGpsBadge}>
            <View style={styles.gpsPulseDot} />
            <Text style={styles.gpsPulseText}>GPS คนขับเรียลไทม์ (จับตำแหน่งทุก 1 วินาที)</Text>
          </View>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {riderLocationName || 'พิกัดดาวเทียมแม่นยำ'} ({originStr}) • ซิงก์ล่าสุด {lastLiveSyncTime}
          </Text>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity
            style={[styles.refreshGpsBtn, isGpsDetecting && styles.refreshGpsBtnDisabled]}
            onPress={onRefreshGps}
            disabled={isGpsDetecting}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชพิกัดดาวเทียม"
          >
            {isGpsDetecting ? (
              <ActivityIndicator size="small" color="#16A34A" />
            ) : (
              <Text style={styles.refreshGpsText}>🔄 รีเฟรชพิกัด</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
      )}

      {/* 2. SEQUENTIAL DESTINATION TABS (hidden in fullscreen navigation) */}
      {!isExpanded && (
      <View style={styles.targetTabsRow}>
        <TouchableOpacity
          style={[styles.tabBtn, effectiveTarget === 'shop' && styles.tabBtnActiveShop]}
          onPress={() => onSelectTarget('shop')}
          activeOpacity={0.85}
        >
          <Text style={{ fontSize: 18, marginRight: 8 }}>
            {serviceType === 'ride' ? '🙋' : serviceType === 'parcel' ? '📦' : serviceType === 'mart' ? '🛒' : '🏪'}
          </Text>
          <View style={{ flexShrink: 1 }}>
            <Text style={[styles.tabBtnLabel, effectiveTarget === 'shop' && styles.tabBtnLabelActive]}>
              จุดรับ 1: {serviceLabels.pickupTitle}{' '}
              {!isFoodPickedUp ? '(กำลังนำทาง)' : `(✓ ${serviceLabels.pickupDoneLabel})`}
            </Text>
            <Text
              style={[styles.tabBtnSub, effectiveTarget === 'shop' && styles.tabBtnSubActive]}
              numberOfLines={1}
            >
              {shopPoint.name || serviceLabels.pickupTitle}
            </Text>
          </View>
          {effectiveTarget === 'shop' && <View style={styles.activeDot} />}
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.tabBtn,
            effectiveTarget === 'customer' && styles.tabBtnActiveCustomer,
            !isFoodPickedUp && styles.tabBtnDisabled,
          ]}
          onPress={() => {
            if (!isFoodPickedUp) {
              showAlert(`กรุณา${serviceLabels.pickupDoneLabel}ก่อน`, `⚠️ ${serviceLabels.pickupWaitAlert}`);
              return;
            }
            onSelectTarget('customer');
          }}
          activeOpacity={isFoodPickedUp ? 0.85 : 1}
        >
          <Text style={{ fontSize: 18, marginRight: 8 }}>{isFoodPickedUp ? '📍' : '🔒'}</Text>
          <View style={{ flexShrink: 1 }}>
            <Text
              style={[
                styles.tabBtnLabel,
                effectiveTarget === 'customer' && styles.tabBtnLabelActive,
                !isFoodPickedUp && { color: '#94A3B8' },
              ]}
            >
              {!isFoodPickedUp ? 'จุดส่ง 2: รอยืนยันจุดรับก่อน' : `จุดส่ง 2: ${serviceLabels.dropoffTitle}`}
            </Text>
            <Text
              style={[styles.tabBtnSub, effectiveTarget === 'customer' && styles.tabBtnSubActive]}
              numberOfLines={1}
            >
              {!isFoodPickedUp
                ? `นำทางไป${serviceLabels.pickupTitle}ก่อน`
                : customerPoint.name || serviceLabels.dropoffTitle}
            </Text>
          </View>
          {effectiveTarget === 'customer' && <View style={styles.activeDot} />}
        </TouchableOpacity>
      </View>
      )}

      {/* 3. GRAB DRIVER TURN-BY-TURN TOP INSTRUCTION BANNER (HUD - แตะเพื่อฟังเสียงนำทางภาษาไทยซ้ำ) */}
      <TouchableOpacity
        style={[styles.turnByTurnBanner, isExpanded && styles.turnByTurnBannerExpanded]}
        activeOpacity={0.9}
        onPress={handleRepeatVoice}
        accessibilityLabel="แตะเพื่อฟังเสียงนำทางภาษาไทยซ้ำ"
      >
        <View style={styles.maneuverIconBox}>
          <Text style={styles.maneuverArrow}>{liveNavState.maneuverIcon}</Text>
        </View>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={styles.maneuverDistance}>{liveNavState.maneuverArrow}</Text>
          <Text style={styles.maneuverDesc} numberOfLines={1}>
            {liveNavState.maneuverDesc}
          </Text>
          {liveNavState.nextManeuverText && (
            <View style={styles.nextManeuverRow}>
              <Text style={styles.nextManeuverTag}>ถัดไป:</Text>
              <Text style={styles.nextManeuverText} numberOfLines={1}>
                {liveNavState.nextManeuverText}
              </Text>
            </View>
          )}
          {/* Lane guidance (shown within 300 m of a turn when road data has lane info) */}
          {liveNavState.lanes && liveNavState.lanes.length > 1 && !liveNavState.hasArrived && (
            <View style={styles.laneStrip} accessibilityLabel="ช่องจราจรที่แนะนำ">
              {liveNavState.lanes.map((lane, idx) => (
                <View key={idx} style={[styles.laneBox, lane.valid && styles.laneBoxActive]}>
                  <Text style={[styles.laneArrow, lane.valid && styles.laneArrowActive]}>{lane.arrow}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <View style={styles.etaBox}>
            <Text style={styles.etaText}>
              {liveNavState.hasArrived || liveNavState.totalRemainingM <= 25
                ? 'ถึงแล้ว'
                : `${Math.max(1, Math.round(liveNavState.totalRemainingS / 60))} นาที`}
            </Text>
            <Text style={styles.distanceText}>
              {liveNavState.totalRemainingM >= 1000
                ? `${(liveNavState.totalRemainingM / 1000).toFixed(1)} กม.`
                : `${liveNavState.totalRemainingM} ม.`}
            </Text>
            {!liveNavState.hasArrived && liveNavState.totalRemainingM > 25 && (
              <Text style={styles.etaClockText}>ถึง ~{etaClockText} น.</Text>
            )}
          </View>
          {isExpanded && (
            <TouchableOpacity
              style={styles.collapseHudPill}
              onPress={() => setExpandedWithNotify(false)}
              activeOpacity={0.85}
              accessibilityLabel="ย่อจอนำทางกลับไปดูรายละเอียดงาน"
            >
              <Text style={styles.collapseHudPillText}>↙ ย่อจอ</Text>
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>

      {/* Rerouting Alert Strip */}
      {isRerouting && (
        <View style={styles.reroutingBanner}>
          <ActivityIndicator size="small" color="#92400E" />
          <Text style={styles.reroutingText}>ออกนอกเส้นทาง — กำลังคำนวณเส้นทางใหม่...</Text>
        </View>
      )}

      {/* 4. MAP VIEW CONTAINER (Large Interactive 2D Google Maps + Strict Dead-Center Rider Camera) */}
      <View style={[styles.mapWrapper, { height: isExpanded ? fullscreenMapHeight : inlineMapHeight }]}>
        <DumriMapWebView
          ref={mapWebViewRef}
          key={`interactive-${effectiveTarget}-${vehicleType}-${resolvedTargetCoords.lat.toFixed(5)}-${resolvedTargetCoords.lng.toFixed(5)}`}
          title="Live Real-GPS Driver Map"
          html={interactiveMapHtml}
          style={{ width: '100%', height: '100%' }}
          onMessage={handleMapMessage}
        />

        {/* STREAMLINED FLOATING ACTION OVERLAYS (5 Clean Buttons) */}
        <View style={styles.floatingControlsColumn}>
          {/* 1. Center-Lock Rider GPS Button */}
          <TouchableOpacity
            style={[styles.floatingBtn, isCenterLocked && styles.floatingBtnActive]}
            onPress={handleRecenter}
            activeOpacity={0.8}
            accessibilityLabel="ล็อกกึ่งกลางไรเดอร์"
          >
            <Text style={{ fontSize: 17 }}>🎯</Text>
          </TouchableOpacity>

          {/* 2. Voice Guidance Toggle (Thai Voice Navigation) */}
          <TouchableOpacity
            style={[styles.floatingBtn, voiceEnabled && styles.floatingBtnActive]}
            onPress={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (next) {
                primeGoogleMapsAudio();
                speakNav('เปิดเสียงนำทางภาษาไทยแล้วค่ะ', 'override', true);
              } else {
                stopGoogleMapsNav();
              }
            }}
            activeOpacity={0.8}
            accessibilityLabel="เปิด/ปิดเสียงนำทางภาษาไทย"
          >
            <Text style={{ fontSize: 16 }}>{voiceEnabled ? '🔊' : '🔇'}</Text>
          </TouchableOpacity>

          {/* 3. Google Maps Road / Satellite Toggle */}
          <TouchableOpacity
            style={[styles.floatingBtn, mapLayerStyle === 'satellite' && styles.floatingBtnActive]}
            onPress={() => {
              const next = mapLayerStyle === 'road' ? 'satellite' : 'road';
              setMapLayerStyle(next);
              try {
                mapWebViewRef.current?.postMessage({ type: 'SET_MAP_STYLE', style: next });
              } catch {}
            }}
            activeOpacity={0.8}
            accessibilityLabel="สลับมุมมองแผนที่ถนน/ดาวเทียม"
          >
            <Text style={{ fontSize: 15 }}>{mapLayerStyle === 'satellite' ? '🗺️' : '🛰️'}</Text>
          </TouchableOpacity>

          {/* 4. Route Overview */}
          <TouchableOpacity
            style={styles.floatingBtn}
            onPress={handleRouteOverview}
            activeOpacity={0.8}
            accessibilityLabel="ดูภาพรวมเส้นทาง"
          >
            <Text style={{ fontSize: 15 }}>🛣️</Text>
          </TouchableOpacity>

          {/* 5. Fullscreen Expand / Collapse Toggle */}
          <TouchableOpacity
            style={[styles.floatingBtn, isExpanded && styles.floatingBtnActive]}
            onPress={() => setExpandedWithNotify(!isExpanded)}
            activeOpacity={0.8}
            accessibilityLabel={isExpanded ? 'ย่อแผนที่' : 'ขยายแผนที่เต็มจอ'}
          >
            <Text style={{ fontSize: 15 }}>{isExpanded ? '↙' : '⛶'}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 5. COMPACT DRIVING FOOTER (expanded) OR FULL SUMMARY CARD (inline) */}
      {isExpanded ? (
        <View style={styles.compactDrivingFooter}>
          <View style={styles.compactFooterTopRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.targetRoleTag} numberOfLines={1}>
                {effectiveTarget === 'shop' ? `จุดรับ: ${serviceLabels.pickupTitle}` : `จุดส่ง: ${serviceLabels.dropoffTitle}`} • {isCenterLocked ? '🎯 ล็อกศูนย์กลาง' : 'เลื่อนดูอิสระ'}
              </Text>
              <Text style={styles.compactTargetName} numberOfLines={1}>
                {currentTargetPoint.name}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.compactCallBtn}
              onPress={handleCall}
              activeOpacity={0.85}
            >
              <Text style={styles.quickCallText}>📞 โทร</Text>
            </TouchableOpacity>
            {(liveNavState.approaching || liveNavState.hasArrived) && !arrivalConfirmed && (
              <TouchableOpacity
                style={styles.compactArrivedBtn}
                onPress={handleConfirmArrived}
                activeOpacity={0.85}
              >
                <Text style={styles.arrivedBtnText}>✓ ถึงแล้ว</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.cockpitControlsRow}>
            <TouchableOpacity
              style={[styles.cockpitControlBtn, { backgroundColor: '#16A34A' }]}
              onPress={handleRepeatVoice}
              activeOpacity={0.85}
            >
              <Text style={styles.cockpitControlText}>🔊 ฟังซ้ำ</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.cockpitControlBtn, { backgroundColor: '#FACC15' }]}
              onPress={handleLaunchGoogleMapsApp}
              activeOpacity={0.85}
            >
              <Text style={[styles.cockpitControlText, { color: '#0F172A' }]}>↗ Google Maps</Text>
            </TouchableOpacity>

            {isDrivingMode ? (
              <TouchableOpacity
                style={[styles.cockpitControlBtn, { backgroundColor: '#EF4444' }]}
                onPress={handleStopDriving}
                activeOpacity={0.85}
              >
                <Text style={styles.cockpitControlText}>⏹️ หยุดนำทาง</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.cockpitControlBtn, { backgroundColor: '#0F172A' }]}
                onPress={handleStartInAppNavigation}
                activeOpacity={0.85}
              >
                <Text style={styles.cockpitControlText}>▶ เริ่มเสียงนำทาง</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      ) : (
      <View style={styles.driverBottomCard}>
        {/* Target Info Row */}
        <View style={styles.targetInfoRow}>
          <View style={styles.targetIconCircle}>
            <Text style={{ fontSize: 20 }}>
              {effectiveTarget === 'shop'
                ? serviceType === 'ride'
                  ? '🙋'
                  : serviceType === 'parcel'
                  ? '📦'
                  : serviceType === 'mart'
                  ? '🛒'
                  : '🏪'
                : '📍'}
            </Text>
          </View>
          <View style={{ flex: 1, marginRight: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
              <Text style={styles.targetRoleTag}>
                {effectiveTarget === 'shop'
                  ? `จุดรับ: ${serviceLabels.pickupTitle}`
                  : `จุดส่ง: ${serviceLabels.dropoffTitle}`}
              </Text>
              <View style={styles.livePulsePill}>
                <View style={styles.miniGreenDot} />
                <Text style={styles.livePulsePillText}>
                  {isDrivingMode ? '☀️ จอติดตลอด • GPS จริง' : 'GPS จริง 1s'}
                </Text>
              </View>
            </View>
            <Text style={styles.targetMainName} numberOfLines={1}>
              {currentTargetPoint.name}
            </Text>
            <Text style={styles.targetMainAddress} numberOfLines={1}>
              {currentTargetPoint.address}
            </Text>
          </View>

          {/* Quick Call Action */}
          <TouchableOpacity
            style={styles.quickCallBtn}
            onPress={handleCall}
            activeOpacity={0.85}
            accessibilityLabel="โทรติดต่อ"
          >
            <Text style={{ fontSize: 18 }}>📞</Text>
            <Text style={styles.quickCallText}>โทร</Text>
          </TouchableOpacity>
        </View>

        {/* 6. GRAB-STYLE ARRIVAL: approaching geofence (≤150 m) + "ถึงแล้ว" confirmation */}
        {(liveNavState.approaching || liveNavState.hasArrived) && (
          <View style={[styles.arrivalCard, !liveNavState.hasArrived && styles.approachingCard]}>
            <Text style={{ fontSize: 22, marginRight: 10 }}>
              {arrivalConfirmed ? '✅' : liveNavState.hasArrived ? '🎉' : '📍'}
            </Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.arrivalTitle}>
                {arrivalConfirmed
                  ? effectiveTarget === 'shop'
                    ? `ยืนยันถึง${serviceLabels.pickupTitle}แล้ว`
                    : `ยืนยันถึง${serviceLabels.dropoffTitle}แล้ว`
                  : liveNavState.hasArrived
                  ? effectiveTarget === 'shop'
                    ? `✓ ถึง${serviceLabels.pickupTitle}แล้ว!${
                        liveNavState.destinationSide === 'left'
                          ? ' (ซ้ายมือ)'
                          : liveNavState.destinationSide === 'right'
                          ? ' (ขวามือ)'
                          : ''
                      }`
                    : `✓ ถึง${serviceLabels.dropoffTitle}แล้ว!${
                        liveNavState.destinationSide === 'left'
                          ? ' (ซ้ายมือ)'
                          : liveNavState.destinationSide === 'right'
                          ? ' (ขวามือ)'
                          : ''
                      }`
                  : `ใกล้ถึงแล้ว • อีก ${liveNavState.totalRemainingM} ม.${
                      liveNavState.destinationSide === 'left'
                        ? ' • ซ้ายมือ'
                        : liveNavState.destinationSide === 'right'
                        ? ' • ขวามือ'
                        : ''
                    }`}
              </Text>
              <Text style={styles.arrivalDesc}>
                {effectiveTarget === 'shop' ? serviceLabels.pickupHint : serviceLabels.dropoffHint}
              </Text>
            </View>
            {!arrivalConfirmed && (
              <TouchableOpacity
                style={styles.arrivedBtn}
                onPress={handleConfirmArrived}
                activeOpacity={0.85}
                accessibilityLabel="ยืนยันว่าถึงแล้ว"
              >
                <Text style={styles.arrivedBtnText}>ถึงแล้ว</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* 7. DUAL ACTION BUTTONS: REAL-GPS IN-APP NAVIGATION VS GOOGLE MAPS APP (BIKE/CAR) */}
        <View style={{ gap: 10 }}>
          {/* Action A: 100% Real-GPS In-App Navigation with 3-Stage Thai Voice + Keep Awake */}
          {!isDrivingMode ? (
            <TouchableOpacity
              style={styles.inAppCockpitBtn}
              onPress={handleStartInAppNavigation}
              activeOpacity={0.85}
              accessibilityLabel="เริ่มการนำทางด้วย GPS จริงในแอป"
            >
              <Text style={{ fontSize: 22, marginRight: 10 }}>{vehicleType === 'car' ? '🚗' : '🛵'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.inAppCockpitBtnTitle}>
                  เริ่มนำทางในแอป (Google Maps ไทย • เสียงพูด)
                </Text>
                <Text style={styles.inAppCockpitBtnSub}>
                  เส้นทางมอเตอร์ไซค์จาก Google • ล็อกศูนย์กลางนิ่งสนิท • จอติดตลอด
                </Text>
              </View>
              <View style={styles.cockpitPlayBadge}>
                <Text style={styles.cockpitPlayText}>▶</Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View style={styles.cockpitControlsRow}>
              <TouchableOpacity
                style={[styles.cockpitControlBtn, { backgroundColor: '#16A34A' }]}
                onPress={handleRepeatVoice}
                activeOpacity={0.85}
              >
                <Text style={styles.cockpitControlText}>🔊 ฟังซ้ำ</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.cockpitControlBtn, { backgroundColor: '#0F172A' }]}
                onPress={() => setExpandedWithNotify(true)}
                activeOpacity={0.85}
              >
                <Text style={styles.cockpitControlText}>⛶ ขยายเต็มจอ</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.cockpitControlBtn, { backgroundColor: '#EF4444' }]}
                onPress={handleStopDriving}
                activeOpacity={0.85}
              >
                <Text style={styles.cockpitControlText}>⏹️ หยุดนำทาง</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Action B: Direct Google Maps App Launch Button (Vehicle-Matched: Motorcycle mode=l vs Car mode=d) */}
          <TouchableOpacity
            style={styles.launchGoogleMapsBtn}
            onPress={handleLaunchGoogleMapsApp}
            activeOpacity={0.85}
            accessibilityLabel="เปิด Google Maps นำทางต่อ"
          >
            <Text style={{ fontSize: 24, marginRight: 12 }}>{vehicleType === 'car' ? '🚗' : '🛵'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.launchGoogleMapsBtnTitle}>
                {vehicleType === 'car'
                  ? 'นำทางด้วย Google Maps (โหมดรถยนต์ • เสียงไทยสด)'
                  : 'นำทางด้วย Google Maps (โหมดมอเตอร์ไซค์ • เสียงไทยสด)'}
              </Text>
              <Text style={styles.launchGoogleMapsBtnSub}>
                {effectiveTarget === 'customer'
                  ? `เปิด Google Maps แท้ไป${serviceLabels.dropoffTitle} (${customerPoint.name || serviceLabels.dropoffTitle}) พร้อมเสียงไทย สภาพจราจรสด และนำทางเบื้องหลังฟรี`
                  : `เปิด Google Maps แท้โหมด${vehicleType === 'car' ? 'รถยนต์' : 'มอเตอร์ไซค์'} พร้อมเสียงไทย สภาพจราจรสด และนำทางเบื้องหลังฟรี`}
              </Text>
            </View>
            <View style={styles.launchArrowBadge}>
              <Text style={styles.launchArrowText}>↗</Text>
            </View>
          </TouchableOpacity>
        </View>
      </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    marginTop: 14,
    marginBottom: 16,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 3,
  },
  containerFullscreen: {
    marginTop: 0,
    marginBottom: 0,
    borderRadius: 0,
    borderWidth: 0,
    elevation: 0,
  },
  turnByTurnBannerExpanded: {
    paddingTop: Platform.OS === 'android' ? 38 : 14,
  },
  collapseHudPill: {
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  collapseHudPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  compactDrivingFooter: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'android' ? 14 : 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 8,
  },
  compactFooterTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  compactTargetName: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '900',
  },
  compactCallBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  compactArrivedBtn: {
    backgroundColor: '#16A34A',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },

  /* 1. Header Bar */
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerLeft: {
    flex: 1,
    marginRight: 10,
  },
  liveGpsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
  },
  gpsPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#16A34A',
  },
  gpsPulseText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '800',
  },
  headerSubtitle: {
    color: '#64748B',
    fontSize: 12,
  },
  headerRight: {},
  refreshGpsBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  refreshGpsBtnDisabled: {
    opacity: 0.6,
  },
  refreshGpsText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },

  /* 2. Destination Tabs */
  targetTabsRow: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    padding: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
  },
  tabBtnActiveShop: {
    borderColor: '#FACC15',
    backgroundColor: '#FEF9C3',
  },
  tabBtnActiveCustomer: {
    borderColor: '#16A34A',
    backgroundColor: '#F0FDF4',
  },
  tabBtnDisabled: {
    opacity: 0.65,
    backgroundColor: '#F1F5F9',
  },
  tabBtnLabel: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
  },
  tabBtnLabelActive: {
    color: '#0F172A',
    fontWeight: '900',
  },
  tabBtnSub: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 2,
  },
  tabBtnSubActive: {
    color: '#0F172A',
    fontWeight: '700',
  },
  activeDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#16A34A',
  },

  /* 3. Google Maps Emerald Turn-by-Turn Banner (HUD) */
  turnByTurnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#137333',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  reroutingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF3C7',
    borderBottomWidth: 1,
    borderBottomColor: '#F59E0B',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
  },
  reroutingText: {
    color: '#92400E',
    fontSize: 12.5,
    fontWeight: '800',
  },
  maneuverIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverArrow: {
    fontSize: 24,
  },
  maneuverDistance: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
  },
  maneuverDesc: {
    color: '#DCFCE7',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 1,
  },
  nextManeuverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    backgroundColor: '#0D5A27',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  nextManeuverTag: {
    color: '#FEF08A',
    fontSize: 10,
    fontWeight: '800',
  },
  nextManeuverText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  etaBox: {
    alignItems: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.15)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  etaText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  distanceText: {
    color: '#DCFCE7',
    fontSize: 11,
    fontWeight: '700',
  },
  etaClockText: {
    color: '#FEF08A',
    fontSize: 10,
    fontWeight: '800',
    marginTop: 1,
  },
  laneStrip: {
    flexDirection: 'row',
    gap: 3,
    marginTop: 5,
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
    padding: 3,
    borderRadius: 6,
  },
  laneBox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  laneBoxActive: {
    backgroundColor: '#FFFFFF',
  },
  laneArrow: {
    color: 'rgba(255, 255, 255, 0.45)',
    fontSize: 13,
    fontWeight: '900',
  },
  laneArrowActive: {
    color: '#15803D',
  },

  /* 4. Map Container */
  mapWrapper: {
    width: '100%',
    position: 'relative',
    backgroundColor: '#F8FAFC',
  },
  floatingControlsColumn: {
    position: 'absolute',
    right: 12,
    top: 12,
    gap: 8,
    zIndex: 10,
  },
  floatingBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 4,
  },
  floatingBtnActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },

  /* 5. Driver Bottom Card */
  driverBottomCard: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    gap: 14,
  },
  targetInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  targetIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  targetRoleTag: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  livePulsePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    gap: 4,
  },
  miniGreenDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#16A34A',
  },
  livePulsePillText: {
    color: '#15803D',
    fontSize: 10,
    fontWeight: '800',
  },
  targetMainName: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 2,
  },
  targetMainAddress: {
    color: '#64748B',
    fontSize: 12,
  },
  quickCallBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  quickCallText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
  },

  /* 6. Arrival Card */
  arrivalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    borderWidth: 1.5,
    borderColor: '#22C55E',
    borderRadius: 14,
    padding: 12,
  },
  arrivalTitle: {
    color: '#15803D',
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 2,
  },
  arrivalDesc: {
    color: '#166534',
    fontSize: 12,
    fontWeight: '600',
  },
  approachingCard: {
    backgroundColor: '#FEFCE8',
    borderColor: '#FACC15',
  },
  arrivedBtn: {
    backgroundColor: '#16A34A',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    marginLeft: 10,
  },
  arrivedBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },

  /* 7. Action Buttons */
  inAppCockpitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#16A34A',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    shadowColor: '#16A34A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  inAppCockpitBtnTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
    marginBottom: 2,
  },
  inAppCockpitBtnSub: {
    color: '#DCFCE7',
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 16,
  },
  cockpitPlayBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  cockpitPlayText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },

  cockpitControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cockpitControlBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
  cockpitControlText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '900',
  },

  launchGoogleMapsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FACC15',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: '#EAB308',
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  launchGoogleMapsBtnTitle: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
    marginBottom: 2,
  },
  launchGoogleMapsBtnSub: {
    color: '#713F12',
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 16,
  },
  launchArrowBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  launchArrowText: {
    color: '#000000',
    fontSize: 18,
    fontWeight: '900',
  },
});
