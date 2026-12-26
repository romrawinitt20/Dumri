import React, { useEffect, useState, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, AppState, Platform } from 'react-native';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import { supabase } from '../lib/supabase';
import { calculateDistanceKm, LAUNCH_HUB_COORDINATES } from '../utils/pricing';
import { makeFontStyle } from '../theme/typography';
import { showAlert } from '../utils/alert';
import { DumriMapWebView } from './DumriMapWebView';
import { useLanguage } from '../context/LanguageContext';
import {
  evaluateCustomerMapReveal,
  CUSTOMER_MAP_REVEAL_DISTANCE_M,
  CUSTOMER_MAP_REVEAL_ETA_MIN,
} from '../utils/customerMapProximity';

function toValidCoord(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(n) || n === 0) return null;
  return n;
}

export interface RealTimeRiderMapProps {
  orderId?: number | string | null;
  status: string;
  vehicleType?: 'bike' | 'car';
  riderId?: number;
  isRideOrder?: boolean;
  serviceType?: string;
  isApproaching?: boolean;
  pickupLat?: number | string | null;
  pickupLng?: number | string | null;
  pickupAddress?: string;
  dropLat?: number | string | null;
  dropLng?: number | string | null;
  dropAddress?: string;
  shopLat?: number | string | null;
  shopLng?: number | string | null;
  destLat?: number | string | null;
  destLng?: number | string | null;
  etaMinutesText?: string;
  distanceKm?: number;
  placedAt?: string | null;
  acceptedAt?: string | null;
  prepTimeMin?: number;
  orderNo?: string;
  dropNote?: string | null;
  onProgressChange?: (
    progress: number,
    remainingKm: number,
    remainingMin: number,
    phase: 'to_pickup' | 'to_dropoff' | 'arrived'
  ) => void;
  onProximityStateChange?: (state: {
    showLiveMap: boolean;
    straightDistM: number | null;
    etaMin: number | null;
    shouldTrack: boolean;
  }) => void;
}

export function RealTimeRiderMap({
  orderId,
  status,
  vehicleType = 'bike',
  riderId,
  isRideOrder = false,
  serviceType,
  isApproaching = false,
  pickupLat,
  pickupLng,
  pickupAddress,
  dropLat,
  dropLng,
  dropAddress,
  shopLat,
  shopLng,
  destLat,
  destLng,
  distanceKm = 0,
  placedAt,
  acceptedAt,
  prepTimeMin = 15,
  orderNo,
  dropNote,
  onProgressChange,
  onProximityStateChange,
}: RealTimeRiderMapProps) {
  const { language, tr } = useLanguage();
  const [deviceGps, setDeviceGps] = useState<{
    lat: number;
    lng: number;
    heading: number;
    accuracy: number | null;
  }>({
    lat: toValidCoord(pickupLat) ?? toValidCoord(shopLat) ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: toValidCoord(pickupLng) ?? toValidCoord(shopLng) ?? LAUNCH_HUB_COORDINATES.siThat.lng,
    heading: 0,
    accuracy: null,
  });
  const [isExpanded, setIsExpanded] = useState(false);
  const [followRider, setFollowRider] = useState(true);
  const [hasRealRiderGps, setHasRealRiderGps] = useState(false);
  const [riderSpeedKmh, setRiderSpeedKmh] = useState<number>(0);
  const [hasUnlockedLiveMap, setHasUnlockedLiveMap] = useState(false);
  const [liveMetrics, setLiveMetrics] = useState<{
    distM: number | null;
    etaMin: number | null;
    lastUpdatedAt: number | null;
  }>({ distM: null, etaMin: null, lastUpdatedAt: null });
  const mapWebViewRef = useRef<any>(null);
  const lastBroadcastAtRef = useRef<number>(0);
  const hasRealRiderGpsRef = useRef<boolean>(false);
  const initialRiderPosRef = useRef<{ lat: number; lng: number; heading: number; speedKmh: number }>({
    lat: toValidCoord(pickupLat) ?? toValidCoord(shopLat) ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: toValidCoord(pickupLng) ?? toValidCoord(shopLng) ?? LAUNCH_HUB_COORDINATES.siThat.lng,
    heading: 0,
    speedKmh: 0,
  });
  const hasRiderAssigned = Boolean(Number(riderId) > 0 || hasRealRiderGps);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        mapWebViewRef.current?.postMessage({ type: 'RESIZE_MAP' });
      } catch {}
    }, 180);
    return () => clearTimeout(t);
  }, [isExpanded]);

  // 1. Determine active phase & coordinates before gating Realtime/WebView
  const activePhase: 'to_pickup' | 'to_dropoff' | 'arrived' = useMemo(() => {
    if (status === 'delivered') return 'arrived';
    if (status === 'delivering' || status === 'picked_up') return 'to_dropoff';
    return 'to_pickup';
  }, [status]);

  const resolvedPickupLat = toValidCoord(pickupLat) ?? toValidCoord(shopLat) ?? LAUNCH_HUB_COORDINATES.siThat.lat;
  const resolvedPickupLng = toValidCoord(pickupLng) ?? toValidCoord(shopLng) ?? LAUNCH_HUB_COORDINATES.siThat.lng;
  const resolvedDropLat = toValidCoord(dropLat) ?? toValidCoord(destLat) ?? resolvedPickupLat;
  const resolvedDropLng = toValidCoord(dropLng) ?? toValidCoord(destLng) ?? resolvedPickupLng;

  const isPassengerRide = Boolean(isRideOrder && serviceType !== 'parcel');

  const targetCoords = useMemo(() => {
    if (activePhase === 'to_pickup') {
      return {
        lat: resolvedPickupLat,
        lng: resolvedPickupLng,
        label: isRideOrder ? tr('จุดรับคุณ (รอขึ้นรถ)', 'Pick-up Point') : tr('ร้านอาหาร', 'Restaurant'),
      };
    }
    return {
      lat: resolvedDropLat,
      lng: resolvedDropLng,
      label: isRideOrder ? tr('จุดหมายปลายทาง', 'Destination') : tr('ที่อยู่จัดส่ง', 'Drop-off Address'),
    };
  }, [activePhase, resolvedPickupLat, resolvedPickupLng, resolvedDropLat, resolvedDropLng, isRideOrder, tr]);

  useEffect(() => {
    setHasUnlockedLiveMap(false);
    setHasRealRiderGps(false);
    hasRealRiderGpsRef.current = false;
    setRiderSpeedKmh(0);
    lastBroadcastAtRef.current = 0;
    initialRiderPosRef.current = {
      lat: resolvedPickupLat,
      lng: resolvedPickupLng,
      heading: 0,
      speedKmh: 0,
    };
    setDeviceGps({
      lat: resolvedPickupLat,
      lng: resolvedPickupLng,
      heading: 0,
      accuracy: null,
    });
  }, [orderId]);

  const revealState = useMemo(
    () =>
      evaluateCustomerMapReveal({
        status,
        riderId,
        isPassengerRide,
        hasRealRiderGps,
        riderLat: hasRealRiderGps ? deviceGps.lat : null,
        riderLng: hasRealRiderGps ? deviceGps.lng : null,
        riderSpeedKmh,
        targetLat: targetCoords.lat,
        targetLng: targetCoords.lng,
        vehicleType,
        alreadyUnlocked: hasUnlockedLiveMap,
        isApproachingFlag: Boolean(isApproaching),
      }),
    [
      status,
      riderId,
      isPassengerRide,
      hasRealRiderGps,
      deviceGps.lat,
      deviceGps.lng,
      riderSpeedKmh,
      targetCoords.lat,
      targetCoords.lng,
      vehicleType,
      hasUnlockedLiveMap,
      isApproaching,
    ]
  );

  useEffect(() => {
    if (revealState.shouldLatchUnlock && !hasUnlockedLiveMap) {
      setHasUnlockedLiveMap(true);
    }
  }, [revealState.shouldLatchUnlock, hasUnlockedLiveMap]);

  useEffect(() => {
    if (onProximityStateChange) {
      onProximityStateChange({
        showLiveMap: revealState.showLiveMap,
        straightDistM: revealState.straightDistM,
        etaMin: revealState.etaMin,
        shouldTrack: revealState.shouldTrack,
      });
    }
  }, [
    onProximityStateChange,
    revealState.showLiveMap,
    revealState.straightDistM,
    revealState.etaMin,
    revealState.shouldTrack,
  ]);

  // 2. Smooth 0-DB-write Supabase Realtime Broadcast receiver (ONLY active when rider is en-route to customer)
  useEffect(() => {
    const validOrderId = Number(orderId || 0);
    if (!Number.isFinite(validOrderId) || validOrderId <= 0 || !revealState.shouldTrack) return;

    let retryHandshakeTimer: ReturnType<typeof setTimeout> | null = null;

    const sendPosHandshake = (ch: any) => {
      try {
        void ch
          .send({
            type: 'broadcast',
            event: 'request_pos',
            payload: { order_id: validOrderId, ts: Date.now() },
          })
          .catch(() => {});
      } catch {}
    };

    const channel = supabase
      .channel(`order_track_${validOrderId}`)
      .on('broadcast', { event: 'rider_pos' }, (msg: any) => {
        const p = msg?.payload || msg;
        // Anti-spoofing: ignore broadcasts if no rider is assigned or broadcast rider_id doesn't match assigned riderId
        const expectedRiderId = Number(riderId || 0);
        const broadcastRiderId = Number(p?.rider_id || 0);
        if (!expectedRiderId || (broadcastRiderId > 0 && broadcastRiderId !== expectedRiderId)) {
          return;
        }
        const lat = toValidCoord(p?.lat);
        const lng = toValidCoord(p?.lng);
        if (lat === null || lng === null) return;
        const heading =
          typeof p?.heading === 'number' && Number.isFinite(p.heading) ? p.heading : null;
        const speedKmh =
          typeof p?.speedKmh === 'number' && Number.isFinite(p.speedKmh) ? p.speedKmh : 0;
        const accuracy =
          typeof p?.accuracy === 'number' && Number.isFinite(p.accuracy) ? p.accuracy : null;
        const resolvedHeading = heading ?? initialRiderPosRef.current.heading;

        lastBroadcastAtRef.current = Date.now();
        hasRealRiderGpsRef.current = true;
        setHasRealRiderGps(true);
        setRiderSpeedKmh(speedKmh);
        initialRiderPosRef.current = { lat, lng, heading: resolvedHeading, speedKmh };
        setDeviceGps({ lat, lng, heading: resolvedHeading, accuracy });
        setLiveMetrics((prev) => ({ ...prev, lastUpdatedAt: Date.now() }));
        try {
          mapWebViewRef.current?.postMessage({
            type: 'UPDATE_RIDER_POS',
            lat,
            lng,
            heading,
            speedKmh,
            isRealGps: true,
          });
        } catch {}
      })
      .subscribe((subStatus) => {
        if (subStatus === 'SUBSCRIBED') {
          sendPosHandshake(channel);
          retryHandshakeTimer = setTimeout(() => {
            if (!hasRealRiderGpsRef.current) {
              sendPosHandshake(channel);
            }
          }, 2500);
        }
      });

    const appStateSub =
      Platform.OS !== 'web'
        ? AppState.addEventListener('change', (nextState) => {
            if (nextState === 'active') {
              sendPosHandshake(channel);
            }
          })
        : null;

    return () => {
      if (retryHandshakeTimer) clearTimeout(retryHandshakeTimer);
      appStateSub?.remove();
      void supabase.removeChannel(channel);
    };
  }, [orderId, riderId, revealState.shouldTrack]);

  // 2b. RLS-Safe direct `rider_locations` query by `order_id` (ONLY active while tracking proximity/live map)
  useEffect(() => {
    const validOrderId = Number(orderId || 0);
    if (!Number.isFinite(validOrderId) || validOrderId <= 0 || !revealState.shouldTrack) return;

    let active = true;
    const pollOrderRiderLocation = async (forceInitial = false) => {
      if (!forceInitial && Date.now() - lastBroadcastAtRef.current < 6000) return;
      try {
        const expectedRiderId = Number(riderId || 0);
        let locQuery = supabase
          .from('rider_locations')
          .select('lat, lng, recorded_at, rider_id')
          .eq('order_id', validOrderId);
        if (Number.isFinite(expectedRiderId) && expectedRiderId > 0) {
          locQuery = locQuery.eq('rider_id', expectedRiderId);
        }
        const { data, error } = await locQuery
          .order('recorded_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!active || error || !data) return;
        const lat = toValidCoord((data as any).lat);
        const lng = toValidCoord((data as any).lng);
        if (lat === null || lng === null) return;

        // Do not overwrite a fresher live broadcast with an older DB checkpoint
        const recMs = (data as any).recorded_at ? new Date((data as any).recorded_at).getTime() : 0;
        if (!forceInitial && lastBroadcastAtRef.current > 0 && recMs > 0 && recMs < lastBroadcastAtRef.current - 2000) {
          return;
        }

        hasRealRiderGpsRef.current = true;
        setHasRealRiderGps(true);
        initialRiderPosRef.current = {
          lat,
          lng,
          heading: initialRiderPosRef.current.heading,
          speedKmh: 0,
        };
        setDeviceGps((prev) => ({
          ...prev,
          lat,
          lng,
        }));
        setLiveMetrics((prev) => ({ ...prev, lastUpdatedAt: recMs || Date.now() }));
        try {
          mapWebViewRef.current?.postMessage({
            type: 'UPDATE_RIDER_POS',
            lat,
            lng,
            heading: null,
            speedKmh: 0,
            isRealGps: true,
          });
        } catch {}
      } catch {}
    };

    void pollOrderRiderLocation(true);
    const pollIntervalMs = revealState.showLiveMap ? 6000 : 10000;
    const timer = setInterval(() => {
      void pollOrderRiderLocation(false);
    }, pollIntervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [orderId, riderId, revealState.shouldTrack, revealState.showLiveMap]);

  // 4. Calculate Distance & Remaining ETA to current active target
  useEffect(() => {
    const remKm = calculateDistanceKm(deviceGps.lat, deviceGps.lng, targetCoords.lat, targetCoords.lng);
    const remMin = Math.max(1, Math.ceil(remKm * 2.5));
    const effectiveBaseKm = Math.max(0.5, distanceKm);
    let prog = 0.2;
    if (activePhase === 'to_pickup') {
      // Phase 1 progress: from 0.1 to 0.45
      prog = Math.max(0.1, Math.min(0.48, 0.48 - (remKm / effectiveBaseKm) * 0.3));
    } else if (activePhase === 'to_dropoff') {
      // Phase 2 progress: from 0.5 to 0.95
      prog = Math.max(0.5, Math.min(0.95, 1 - (remKm / effectiveBaseKm) * 0.45));
    } else {
      prog = 1.0;
    }

    if (onProgressChange) {
      onProgressChange(prog, Number(remKm.toFixed(1)), remMin, activePhase);
    }
  }, [deviceGps.lat, deviceGps.lng, targetCoords.lat, targetCoords.lng, activePhase, distanceKm]);

  // 5. Generate high-fidelity Interactive Google Maps HTML with Round 2 shortest-route callout & dynamic updates
  const googleMapHtml = useMemo(() => {
    const isCar = vehicleType === 'car';
    const esc = (raw: string) =>
      String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    const shortLabel = (raw: string, fallback: string) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) return fallback;
      return cleaned.length > 22 ? cleaned.slice(0, 20) + '…' : cleaned;
    };
    const pickupLabelJson = JSON.stringify(
      esc(
        shortLabel(
          pickupAddress || '',
          isRideOrder ? tr('จุดรับ', 'Pick-up') : tr('ร้านค้า', 'Restaurant')
        )
      )
    );
    const dropLabelJson = JSON.stringify(
      esc(
        shortLabel(
          dropAddress || '',
          isRideOrder ? tr('ปลายทาง', 'Drop-off') : tr('จุดส่งของคุณ', 'Your Pin')
        )
      )
    );
    const cleanDropNote = String(dropNote || '')
      .replace(/\[(?:ขอรับช้อนส้อม|ไม่รับช้อนส้อม)\]/g, '')
      .replace(/\[ฝากวาง-ส่งรูปแชท:\s*([^\]]*)\]/g, '$1')
      .trim();
    const dropSpeechText =
      cleanDropNote.length > 0
        ? cleanDropNote.length > 34
          ? cleanDropNote.slice(0, 32) + '…'
          : cleanDropNote
        : String(dropAddress || '').trim().length > 34
          ? String(dropAddress || '').trim().slice(0, 32) + '…'
          : String(dropAddress || '').trim();
    const dropSpeechJson = JSON.stringify(esc(dropSpeechText));
    const isEn = language === 'en';

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map { width: 100%; height: 100%; background: #ECEFF4; font-family: system-ui, -apple-system, sans-serif; }
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.7; }

    /* Pickup Target Pin (Phase 1) */
    .pickup-pin-wrap {
      display: flex; flex-direction: column; align-items: center;
      transform: translate(-50%, -100%);
      pointer-events: auto;
    }
    .pickup-badge {
      background: #2563EB; color: #FFFFFF; font-size: 11px; font-weight: 800;
      padding: 4px 10px; border-radius: 12px; white-space: nowrap;
      box-shadow: 0 4px 12px rgba(37,99,235,0.35); margin-bottom: 4px;
      border: 1.5px solid #FFFFFF;
    }
    .pickup-core {
      width: 38px; height: 38px; border-radius: 50%;
      background: #1E40AF; border: 3px solid #FFFFFF;
      display: flex; align-items: center; justify-content: center;
      font-size: 18px; color: #FFFFFF;
      box-shadow: 0 6px 16px rgba(0,0,0,0.3);
      position: relative;
    }
    .pickup-pulse {
      position: absolute; width: 52px; height: 52px; border-radius: 50%;
      border: 2px solid #3B82F6; opacity: 0.75;
      animation: pulseAnim 2s infinite ease-out;
      pointer-events: none;
    }

    /* Drop-off Destination Pin (Phase 2) */
    .drop-pin-wrap {
      display: flex; flex-direction: column; align-items: center;
      transform: translate(-50%, -100%);
      pointer-events: auto;
    }
    .drop-badge {
      background: #DC2626; color: #FFFFFF; font-size: 11px; font-weight: 800;
      padding: 4px 10px; border-radius: 12px; white-space: nowrap;
      box-shadow: 0 4px 12px rgba(220,38,38,0.35); margin-bottom: 4px;
      border: 1.5px solid #FFFFFF;
    }
    .drop-core {
      width: 40px; height: 40px; border-radius: 50%;
      background: #991B1B; border: 3px solid #FFFFFF;
      display: flex; align-items: center; justify-content: center;
      font-size: 20px; color: #FFFFFF;
      box-shadow: 0 6px 16px rgba(0,0,0,0.35);
      position: relative;
    }
    .drop-pulse {
      position: absolute; width: 56px; height: 56px; border-radius: 50%;
      border: 2.5px solid #EF4444; opacity: 0.75;
      animation: pulseAnim 2s infinite ease-out;
      pointer-events: none;
    }

    /* Small Pin for Boarded Pickup Point in Phase 2 */
    .boarded-pin-wrap {
      display: flex; flex-direction: column; align-items: center;
      transform: translate(-50%, -100%); opacity: 0.85;
    }
    .boarded-badge {
      background: #4B5563; color: #FFFFFF; font-size: 9px; font-weight: 700;
      padding: 2px 7px; border-radius: 8px; white-space: nowrap; margin-bottom: 2px;
    }
    .boarded-core {
      width: 24px; height: 24px; border-radius: 50%;
      background: #6B7280; border: 2px solid #FFFFFF;
      display: flex; align-items: center; justify-content: center; font-size: 12px;
    }

    @keyframes pulseAnim {
      0% { transform: scale(0.85); opacity: 0.9; }
      100% { transform: scale(1.4); opacity: 0; }
    }

    /* Live Rider Marker & Bubble */
    .rider-live-wrap {
      display: flex; flex-direction: column; align-items: center;
      transform: translate(-50%, -86%);
      pointer-events: none;
    }
    .rider-eta-bubble {
      background: #FFFFFF; padding: 5px 12px; border-radius: 14px;
      box-shadow: 0 6px 18px rgba(0,0,0,0.18);
      text-align: center; margin-bottom: 4px; white-space: nowrap;
      border: 2px solid #FACC15;
    }
    .rider-phase-tag { font-size: 10px; font-weight: 800; }
    .tag-pickup { color: #2563EB; }
    .tag-dropoff { color: #EA580C; }
    .tag-arrived { color: #16A34A; }
    .rider-coords-text { font-size: 11px; color: #111827; font-weight: 900; }

    .topdown-rotator {
      width: 44px; height: 44px;
      display: flex; align-items: center; justify-content: center;
      filter: drop-shadow(0 4px 10px rgba(0,0,0,0.35));
    }

    /* Phase Banner at Top of Map */
    .map-top-banner {
      position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
      z-index: 999;
      background: rgba(17, 24, 39, 0.92);
      backdrop-filter: blur(8px);
      padding: 6px 14px; border-radius: 20px;
      display: flex; align-items: center; gap: 7px;
      box-shadow: 0 4px 14px rgba(0,0,0,0.25);
      border: 1px solid rgba(250, 204, 21, 0.45);
      color: #FFFFFF; font-size: 11px; font-weight: 800;
      white-space: nowrap; pointer-events: none;
    }
    .phase-indicator-dot {
      width: 8px; height: 8px; border-radius: 4px;
    }

    /* Round 2 Google Maps-style White Shortest-Route Callout Bubble */
    .gmap-route-callout {
      position: relative;
      background: #FFFFFF;
      border-radius: 10px;
      padding: 6px 10px;
      border: 1.5px solid #E2E8F0;
      box-shadow: 0 6px 16px rgba(15, 23, 42, 0.22);
      white-space: nowrap;
      text-align: center;
      transform: translate(-50%, -115%);
      pointer-events: none;
    }
    .gmap-route-callout::after {
      content: '';
      position: absolute;
      left: 50%;
      bottom: -7px;
      transform: translateX(-50%);
      width: 0;
      height: 0;
      border-left: 7px solid transparent;
      border-right: 7px solid transparent;
      border-top: 7px solid #FFFFFF;
    }
    .gmap-route-top {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
    }
    .gmap-route-time {
      color: #188038;
      font-size: 12.5px;
      font-weight: 900;
      line-height: 15px;
    }
    .gmap-route-meta {
      color: #475569;
      font-size: 10px;
      font-weight: 700;
      line-height: 13px;
      margin-top: 1px;
    }
    .gmap-floating-eta {
      position: absolute;
      top: 46px;
      left: 10px;
      z-index: 998;
      background: #FFFFFF;
      border-radius: 10px;
      padding: 6px 10px;
      border: 1.5px solid #E2E8F0;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.16);
      pointer-events: none;
      display: none;
    }
    .pin-label-pill {
      padding: 2px 7px;
      border-radius: 8px;
      font-size: 10px;
      font-weight: 800;
      white-space: nowrap;
      margin-bottom: 3px;
      border: 1.5px solid #FFFFFF;
      box-shadow: 0 3px 8px rgba(0,0,0,0.22);
    }
    .drop-speech-bubble {
      position: relative;
      background: #FFFFFF;
      color: #0F172A;
      font-size: 11px;
      font-weight: 800;
      padding: 6px 11px;
      border-radius: 12px;
      white-space: nowrap;
      max-width: 210px;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-bottom: 6px;
      border: 1px solid #E2E8F0;
      box-shadow: 0 6px 16px rgba(15,23,42,0.18);
    }
    .drop-speech-bubble::after {
      content: '';
      position: absolute;
      bottom: -6px;
      left: 50%;
      transform: translateX(-50%);
      width: 0;
      height: 0;
      border-left: 6px solid transparent;
      border-right: 6px solid transparent;
      border-top: 6px solid #FFFFFF;
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <div class="map-top-banner">
    <div class="phase-indicator-dot" style="background: ${
      !hasRiderAssigned && activePhase === 'to_pickup'
        ? '#94A3B8'
        : activePhase === 'to_pickup'
        ? '#3B82F6'
        : activePhase === 'to_dropoff'
        ? '#FACC15'
        : '#22C55E'
    };"></div>
    <span id="top-phase-text">${
      !hasRiderAssigned && activePhase === 'to_pickup'
        ? tr('🔎 กำลังจัดสรรไรเดอร์ใกล้ร้าน...', '🔎 Assigning a nearby rider...')
        : activePhase === 'to_pickup'
        ? isRideOrder
          ? tr('🛵 คนขับกำลังเดินทางมารับคุณ (ช่วงที่ 1/2)', '🛵 Driver is heading to pick you up (1/2)')
          : tr('🛵 ไรเดอร์กำลังไปรับอาหารที่ร้าน', '🛵 Rider is heading to the restaurant')
        : activePhase === 'to_dropoff'
        ? isRideOrder
          ? tr('🚗 ขึ้นรถแล้ว • กำลังมุ่งหน้าสู่ปลายทาง (ช่วงที่ 2/2)', '🚗 On board • Heading to destination (2/2)')
          : tr('🚀 กำลังนำส่งอาหารให้คุณ', '🚀 Rider is delivering your order')
        : tr('🏁 เดินทางถึงจุดหมายเรียบร้อยแล้ว', '🏁 Arrived at destination')
    }</span>
  </div>
  <div id="floating-eta" class="gmap-floating-eta"></div>

  <script>
    var realRider = [${initialRiderPosRef.current.lat}, ${initialRiderPosRef.current.lng}];
    var pickupPoint = [${resolvedPickupLat}, ${resolvedPickupLng}];
    var dropPoint = [${resolvedDropLat}, ${resolvedDropLng}];
    var activePhase = '${activePhase}';
    var isRide = ${isRideOrder ? 'true' : 'false'};
    var isCarMode = ${isCar ? 'true' : 'false'};
    var isEnLang = ${isEn ? 'true' : 'false'};
    var hasRiderAssigned = ${hasRiderAssigned ? 'true' : 'false'};
    var pickupLabelText = ${pickupLabelJson};
    var dropLabelText = ${dropLabelJson};
    var dropSpeechText = ${dropSpeechJson};
    var followRider = true;
    var hasRoutedRealRider = ${hasRealRiderGpsRef.current ? 'true' : 'false'};
    var CUSTOMER_DRIFT_DEADBAND_M = 4;
    var ARRIVAL_GUARD_M = 40;
    var lastRoutedLat = realRider[0];
    var lastRoutedLng = realRider[1];
    var lastRoutedAt = 0;
    var lastStableHeading = ${initialRiderPosRef.current.heading || 0};
    var activeRoadCoords = [];
    var activeRouteBorder = null;
    var activeRouteLine = null;
    var activeTotalDistM = 0;
    var activeTotalDurS = 0;
    var isRoutingInFlight = false;

    function sendToParent(data) {
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(data));
        } else if (window.parent && window.parent.postMessage) {
          window.parent.postMessage(data, '*');
        }
      } catch (e) {}
    }

    function haversineM(lat1, lng1, lat2, lng2) {
      var R = 6371e3;
      var p1 = (lat1 * Math.PI) / 180;
      var p2 = (lat2 * Math.PI) / 180;
      var dp = ((lat2 - lat1) * Math.PI) / 180;
      var dl = ((lng2 - lng1) * Math.PI) / 180;
      var a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    var activeTarget = activePhase === 'to_pickup' ? pickupPoint : dropPoint;

    var map = L.map('map', { zoomControl: false, maxZoom: 19 }).setView(realRider, 16);

    // Genuine Google Maps Thai Roadmap Tile Layer + automatic OSM error fallback
    var googleTiles = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}' + (isEnLang ? '&hl=en' : '&hl=th'), {
      maxZoom: 19,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps'
    });
    var osmFallback = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19
    });
    var tileErrCount = 0;
    var usingOsm = false;
    googleTiles.on('tileerror', function() {
      tileErrCount += 1;
      if (!usingOsm && tileErrCount > 4) {
        usingOsm = true;
        try {
          if (map.hasLayer(googleTiles)) map.removeLayer(googleTiles);
          osmFallback.addTo(map);
        } catch (e) {}
      }
    });
    googleTiles.addTo(map);

    map.on('dragstart', function() {
      followRider = false;
      sendToParent({ type: 'TRACK_FOLLOW_CHANGED', followRider: false });
    });

    var previewRouteLayer = L.layerGroup().addTo(map);
    var routeLayer = L.layerGroup().addTo(map);
    var calloutLayer = L.layerGroup().addTo(map);
    var targetMarkerLayer = L.layerGroup().addTo(map);

    function renderTargetMarkers() {
      targetMarkerLayer.clearLayers();
      var pickupActive = activePhase === 'to_pickup';

      // Pickup Pin (Always visible with clear label)
      var pickupHtml = '<div class="pickup-pin-wrap" style="opacity:' + (pickupActive ? '1' : '0.88') + ';">' +
        '<div class="pin-label-pill" style="background:' + (pickupActive ? '#1E40AF' : '#475569') + ';color:#FFFFFF;">' +
          pickupLabelText +
        '</div>' +
        '<div class="pickup-core" style="width:' + (pickupActive ? '38' : '28') + 'px;height:' + (pickupActive ? '38' : '28') + 'px;font-size:' + (pickupActive ? '18' : '14') + 'px;background:' + (pickupActive ? '#1E40AF' : '#64748B') + ';">' +
          (isRide ? '👤' : '🏪') +
          (pickupActive ? '<div class="pickup-pulse"></div>' : '') +
        '</div>' +
      '</div>';

      L.marker(pickupPoint, {
        icon: L.divIcon({
          className: '',
          html: pickupHtml,
          iconSize: [0, 0],
          iconAnchor: [0, 0]
        }),
        zIndexOffset: pickupActive ? 600 : 400
      }).addTo(targetMarkerLayer);

      // Drop-off Destination Pin (Always visible so customer sees Shop + Rider + Home together)
      var dropActive = activePhase === 'to_dropoff';
      var sameSpot = haversineM(pickupPoint[0], pickupPoint[1], dropPoint[0], dropPoint[1]) < 15;
      var dropHtml = '<div class="drop-pin-wrap" style="opacity:' + (dropActive ? '1' : '0.9') + (sameSpot && pickupActive ? ';margin-left:44px;' : '') + ';">' +
        (dropSpeechText
          ? '<div class="drop-speech-bubble">' + dropSpeechText + '</div>'
          : '<div class="pin-label-pill" style="background:' + (dropActive ? '#DC2626' : '#991B1B') + ';color:#FFFFFF;">' + dropLabelText + '</div>') +
        '<div class="drop-core" style="width:' + (dropActive ? '40' : '30') + 'px;height:' + (dropActive ? '40' : '30') + 'px;font-size:' + (dropActive ? '19' : '14') + 'px;">' +
          '🏠' +
          (dropActive ? '<div class="drop-pulse"></div>' : '') +
        '</div>' +
      '</div>';

      L.marker(dropPoint, {
        icon: L.divIcon({
          className: '',
          html: dropHtml,
          iconSize: [0, 0],
          iconAnchor: [0, 0]
        }),
        zIndexOffset: dropActive ? 650 : 450
      }).addTo(targetMarkerLayer);
    }

    renderTargetMarkers();

    function getTopDownVehicleSvg(angleDeg) {
      if (isCarMode) {
        return '<div class="topdown-rotator" style="transform: rotate(' + angleDeg + 'deg);">' +
          '<svg width="40" height="40" viewBox="0 0 40 40" fill="none">' +
            '<rect x="11" y="4" width="18" height="32" rx="7" fill="#FFFFFF" stroke="#111827" stroke-width="2.2"/>' +
            '<rect x="13" y="10" width="14" height="16" rx="3" fill="#18181B"/>' +
            '<path d="M13 11L20 9L27 11V15H13V11Z" fill="#FFFFFF"/>' +
            '<circle cx="15" cy="33" r="2" fill="#EF4444"/>' +
            '<circle cx="25" cy="33" r="2" fill="#EF4444"/>' +
          '</svg>' +
        '</div>';
      }
      return '<div class="topdown-rotator" style="transform: rotate(' + angleDeg + 'deg);">' +
        '<svg width="40" height="40" viewBox="0 0 40 40" fill="none">' +
          '<circle cx="20" cy="20" r="16" fill="#FFFFFF" stroke="#FACC15" stroke-width="2.5"/>' +
          '<rect x="17" y="6" width="6" height="26" rx="3" fill="#111827"/>' +
          '<line x1="12" y1="13" x2="28" y2="13" stroke="#111827" stroke-width="2.5" stroke-linecap="round"/>' +
          '<circle cx="20" cy="18" r="5" fill="#FACC15" stroke="#111827" stroke-width="1.8"/>' +
          '<rect x="15" y="24" width="10" height="8" rx="2" fill="#FACC15" stroke="#111827" stroke-width="1.8"/>' +
        '</svg>' +
      '</div>';
    }

    function buildRiderHtml(lat, lng, angleDeg) {
      return '<div class="rider-live-wrap">' +
        getTopDownVehicleSvg(angleDeg) +
      '</div>';
    }

    var riderMarker = L.marker(realRider, {
      icon: L.divIcon({
        className: '',
        html: buildRiderHtml(realRider[0], realRider[1], ${initialRiderPosRef.current.heading || 0}),
        iconSize: [1, 1],
        iconAnchor: [0, 0]
      }),
      opacity: hasRiderAssigned ? 1 : 0,
      zIndexOffset: 1000
    }).addTo(map);

    function calcBearingDeg(lat1, lng1, lat2, lng2) {
      var dLon = ((lng2 - lng1) * Math.PI) / 180;
      var y = Math.sin(dLon) * Math.cos((lat2 * Math.PI) / 180);
      var x =
        Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
        Math.sin((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.cos(dLon);
      return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    }

    function applySmoothRotation(targetDeg) {
      if (typeof targetDeg !== 'number' || isNaN(targetDeg)) return;
      var delta = ((targetDeg - lastStableHeading + 540) % 360) - 180;
      if (Math.abs(delta) < 6) return;
      lastStableHeading = (lastStableHeading + delta * 0.55 + 360) % 360;
      var rotator = document.querySelector('.topdown-rotator');
      if (rotator) {
        rotator.style.transform = 'rotate(' + Math.round(lastStableHeading) + 'deg)';
      }
    }

    function decodeValhallaPolyline6(encoded) {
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

    // Snap rider marker cleanly onto active road polyline & compute remaining trail distance (0 extra API calls!)
    function projectOntoCustomerRoute(lat, lng) {
      if (!activeRoadCoords || activeRoadCoords.length < 2) return null;
      var cosLat = Math.cos((lat * Math.PI) / 180);
      var kx = 111320 * cosLat;
      var ky = 110540;
      var bestDist = Infinity;
      var best = null;
      for (var i = 0; i < activeRoadCoords.length - 1; i++) {
        var a = activeRoadCoords[i];
        var b = activeRoadCoords[i + 1];
        var ax = a[1] * kx, ay = a[0] * ky;
        var bx = b[1] * kx, by = b[0] * ky;
        var px = lng * kx, py = lat * ky;
        var abx = bx - ax, aby = by - ay;
        var abLenSq = abx * abx + aby * aby;
        var t = 0;
        if (abLenSq > 0.0001) {
          t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
          if (t < 0) t = 0;
          if (t > 1) t = 1;
        }
        var sLat = a[0] + t * (b[0] - a[0]);
        var sLng = a[1] + t * (b[1] - a[1]);
        var perpM = haversineM(lat, lng, sLat, sLng);
        if (perpM < bestDist) {
          bestDist = perpM;
          best = {
            segIndex: i,
            snappedLat: sLat,
            snappedLng: sLng,
            perpDistM: perpM,
            bearing: calcBearingDeg(a[0], a[1], b[0], b[1])
          };
        }
      }
      if (!best) return null;
      var remM = haversineM(best.snappedLat, best.snappedLng, activeRoadCoords[best.segIndex + 1][0], activeRoadCoords[best.segIndex + 1][1]);
      for (var k = best.segIndex + 1; k < activeRoadCoords.length - 1; k++) {
        remM += haversineM(activeRoadCoords[k][0], activeRoadCoords[k][1], activeRoadCoords[k + 1][0], activeRoadCoords[k + 1][1]);
      }
      best.remainingM = remM;
      return best;
    }

    function trimPassedCustomerTrail(snappedLat, snappedLng, segIndex, remainingM) {
      if (!activeRouteBorder || !activeRouteLine || activeRoadCoords.length < 2) return;
      if (remainingM <= ARRIVAL_GUARD_M || segIndex >= activeRoadCoords.length - 1) {
        activeRouteBorder.setLatLngs([]);
        activeRouteLine.setLatLngs([]);
        return;
      }
      var remainingPts = [[snappedLat, snappedLng]].concat(activeRoadCoords.slice(segIndex + 1));
      activeRouteBorder.setLatLngs(remainingPts);
      activeRouteLine.setLatLngs(remainingPts);
    }

    function buildVehicleCalloutSvg() {
      if (isCarMode) {
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="#188038"><path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/></svg>';
      }
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="#188038"><path d="M19.44 9.03L15.41 5H11v2h3.59l2 2H5c-2.8 0-5 2.2-5 5s2.2 5 5 5c2.46 0 4.45-1.69 4.9-4h1.65l2.77-2.77c-.21.54-.32 1.14-.32 1.77 0 2.8 2.2 5 5 5s5-2.2 5-5c0-2.65-1.97-4.77-4.56-4.97zM7.82 15C7.4 16.15 6.28 17 5 17c-1.63 0-3-1.37-3-3s1.37-3 3-3c1.28 0 2.4.85 2.82 2H5v2h2.82zM19 17c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"/></svg>';
    }

    function updateRouteCallout(roadWaypoints, distM, durS) {
      calloutLayer.clearLayers();
      var floatingEl = document.getElementById('floating-eta');
      var safeDistM = Math.max(0, Math.round(distM || 0));
      var distKmText = (safeDistM / 1000).toFixed(safeDistM >= 1000 ? 1 : 2);
      var etaMin = safeDistM <= 40 ? 0 : Math.max(1, Math.round((durS || safeDistM / 7.5) / 60));
      var durText = activePhase === 'arrived'
        ? (isEnLang ? 'Arrived' : 'ถึงจุดหมายแล้ว')
        : safeDistM <= 40
        ? (isEnLang ? 'Almost here' : 'อยู่ใกล้จุดหมายแล้ว')
        : etaMin >= 60
        ? (isEnLang
            ? Math.floor(etaMin / 60) + ' hr' + (etaMin % 60 > 0 ? ' ' + (etaMin % 60) + ' min' : '')
            : Math.floor(etaMin / 60) + ' ชม.' + (etaMin % 60 > 0 ? ' ' + (etaMin % 60) + ' นาที' : ''))
        : (isEnLang ? etaMin + ' min' : etaMin + ' นาที');
      var innerHtml = '<div class="gmap-route-top">' + buildVehicleCalloutSvg() +
        '<span class="gmap-route-time">' + durText + '</span></div>' +
        '<div class="gmap-route-meta">' + distKmText + (isEnLang ? ' km • Shortest route' : ' กม. • เส้นทางสั้นที่สุด') + '</div>';

      if (safeDistM >= 60 && roadWaypoints && roadWaypoints.length >= 2) {
        if (floatingEl) floatingEl.style.display = 'none';
        var midIdx = Math.floor(roadWaypoints.length / 2);
        var midPt = roadWaypoints[midIdx];
        L.marker(midPt, {
          icon: L.divIcon({
            className: '',
            html: '<div class="gmap-route-callout">' + innerHtml + '</div>',
            iconSize: [0, 0],
            iconAnchor: [0, 0]
          }),
          interactive: false,
          zIndexOffset: 900
        }).addTo(calloutLayer);
      } else if (floatingEl) {
        floatingEl.innerHTML = innerHtml;
        floatingEl.style.display = 'block';
      }

      sendToParent({
        type: 'TRACK_METRICS',
        distM: safeDistM,
        etaMin: etaMin
      });
    }

    function drawPreviewLegIfNeeded() {
      previewRouteLayer.clearLayers();
      if (activePhase === 'to_pickup' && haversineM(pickupPoint[0], pickupPoint[1], dropPoint[0], dropPoint[1]) > 30) {
        L.polyline([pickupPoint, dropPoint], {
          color: '#64748B',
          weight: 4,
          opacity: 0.6,
          dashArray: '6, 8',
          lineCap: 'round'
        }).addTo(previewRouteLayer);
      }
    }

    function renderCustomerPolyline(roadWaypoints, bestDistM, bestDurS, skipFitBounds) {
      routeLayer.clearLayers();
      activeRoadCoords = roadWaypoints;
      activeTotalDistM = bestDistM;
      activeTotalDurS = bestDurS;
      activeRouteBorder = L.polyline(roadWaypoints, { color: '#059669', weight: 9, opacity: 0.32, lineCap: 'round', lineJoin: 'round' }).addTo(routeLayer);
      activeRouteLine = L.polyline(roadWaypoints, { color: '#10B981', weight: 5.5, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(routeLayer);
      updateRouteCallout(roadWaypoints, bestDistM, bestDurS);
      if (!skipFitBounds) {
        try {
          var b = L.latLngBounds(roadWaypoints);
          b.extend(pickupPoint);
          b.extend(dropPoint);
          map.fitBounds(b, { padding: [55, 55], maxZoom: 17 });
        } catch (e) {}
      }
    }

    function fetchOsrmCustomerRoute(destCoords, straightM, skipFitBounds) {
      var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' +
        realRider[1] + ',' + realRider[0] + ';' + destCoords[1] + ',' + destCoords[0] +
        '?overview=full&geometries=geojson&alternatives=true';

      fetch(osrmUrl)
        .then(function(r) { return r.json(); })
        .then(function(data) {
          isRoutingInFlight = false;
          var roadWaypoints = [realRider, destCoords];
          var bestDistM = straightM;
          var bestDurS = Math.max(60, straightM / 7.5);
          if (data && data.routes && data.routes.length > 0) {
            var shortest = data.routes[0];
            for (var i = 1; i < data.routes.length; i++) {
              if (data.routes[i].distance < shortest.distance) {
                shortest = data.routes[i];
              }
            }
            roadWaypoints = shortest.geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
            bestDistM = shortest.distance || straightM;
            bestDurS = shortest.duration || bestDurS;
          }
          renderCustomerPolyline(roadWaypoints, bestDistM, bestDurS, skipFitBounds);
        })
        .catch(function() {
          isRoutingInFlight = false;
          renderCustomerPolyline([realRider, destCoords], straightM, Math.max(60, straightM / 7.5), skipFitBounds);
        });
    }

    function drawShortestRoad(skipFitBounds) {
      drawPreviewLegIfNeeded();

      // Before a rider is assigned, show clean Shop -> Customer overview without a fake motorcycle route
      if (!hasRiderAssigned && activePhase === 'to_pickup') {
        routeLayer.clearLayers();
        calloutLayer.clearLayers();
        activeRoadCoords = [];
        activeRouteBorder = null;
        activeRouteLine = null;
        if (!skipFitBounds) {
          try {
            var waitBounds = L.latLngBounds([pickupPoint, dropPoint]);
            map.fitBounds(waitBounds, { padding: [60, 60], maxZoom: 17 });
          } catch (e) {}
        }
        return;
      }

      var destCoords = activePhase === 'to_pickup' ? pickupPoint : dropPoint;
      var straightM = haversineM(realRider[0], realRider[1], destCoords[0], destCoords[1]);
      lastRoutedLat = realRider[0];
      lastRoutedLng = realRider[1];
      lastRoutedAt = Date.now();

      // <= 40m Arrival Guard: never draw a 2.5km campus U-turn loop when rider is right next to destination
      if (straightM <= ARRIVAL_GUARD_M) {
        routeLayer.clearLayers();
        activeRoadCoords = [realRider, destCoords];
        activeRouteBorder = null;
        activeRouteLine = null;
        updateRouteCallout([realRider, destCoords], straightM, 0);
        if (!skipFitBounds) {
          var nearBounds = L.latLngBounds([realRider, pickupPoint, dropPoint]);
          try { map.fitBounds(nearBounds, { padding: [55, 55], maxZoom: 17 }); } catch (e) {}
        }
        return;
      }

      if (isRoutingInFlight) return;
      isRoutingInFlight = true;

      // Zero-cost accurate Motorcycle routing (Valhalla avoids highways/tolls) with automatic OSRM fallback
      if (!isCarMode) {
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timeoutId = setTimeout(function() {
          try { if (controller) controller.abort(); } catch (e) {}
        }, 4500);
        fetch('https://valhalla1.openstreetmap.de/route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            locations: [
              { lat: realRider[0], lon: realRider[1] },
              { lat: destCoords[0], lon: destCoords[1] }
            ],
            costing: 'motorcycle',
            costing_options: { motorcycle: { use_highways: 0.0, use_tolls: 0.0, use_tracks: 0.25 } },
            directions_options: { language: 'th-TH', units: 'kilometers' }
          }),
          signal: controller ? controller.signal : undefined
        })
          .then(function(r) {
            if (!r.ok) throw new Error('valhalla_http_' + r.status);
            return r.json();
          })
          .then(function(json) {
            clearTimeout(timeoutId);
            var leg = json && json.trip && json.trip.legs && json.trip.legs[0];
            if (!leg || !leg.shape) throw new Error('valhalla_empty');
            var pts = decodeValhallaPolyline6(leg.shape);
            if (!pts || pts.length < 2) throw new Error('valhalla_short');
            isRoutingInFlight = false;
            var distM = leg.summary && leg.summary.length ? leg.summary.length * 1000 : straightM;
            var durS = leg.summary && leg.summary.time ? leg.summary.time : Math.max(60, straightM / 7.5);
            renderCustomerPolyline(pts, distM, durS, skipFitBounds);
          })
          .catch(function() {
            clearTimeout(timeoutId);
            fetchOsrmCustomerRoute(destCoords, straightM, skipFitBounds);
          });
        return;
      }

      fetchOsrmCustomerRoute(destCoords, straightM, skipFitBounds);
    }

    drawShortestRoad(false);

    // Smooth 60fps road-snapped marker interpolation, real-time passed-trail trimming & stationary deadband
    var liveAnimFrame = null;
    function smoothMoveRider(nextLat, nextLng, nextHeading, isRealGps, speedKmh) {
      if (isRealGps && !hasRiderAssigned) {
        hasRiderAssigned = true;
        riderMarker.setOpacity(1);
      }

      var cur = riderMarker.getLatLng();
      var startLat = cur.lat;
      var startLng = cur.lng;
      var movedM = haversineM(startLat, startLng, nextLat, nextLng);
      var safeSpeed = typeof speedKmh === 'number' && !isNaN(speedKmh) ? speedKmh : 0;

      // Stationary Deadband: ignore tiny indoor GPS drift (< 4m while stationary) after first real fix
      if (hasRoutedRealRider && movedM < CUSTOMER_DRIFT_DEADBAND_M && safeSpeed < 4) {
        return;
      }

      if (liveAnimFrame) {
        cancelAnimationFrame(liveAnimFrame);
        liveAnimFrame = null;
      }

      // Snap visually onto active road polyline if within 35m and trim passed yellow trail in real time!
      var proj = projectOntoCustomerRoute(nextLat, nextLng);
      var targetLatDisp = (proj && proj.perpDistM <= 35) ? proj.snappedLat : nextLat;
      var targetLngDisp = (proj && proj.perpDistM <= 35) ? proj.snappedLng : nextLng;

      var resolvedHeading = (typeof nextHeading === 'number' && !isNaN(nextHeading))
        ? nextHeading
        : (movedM >= 4 ? calcBearingDeg(startLat, startLng, targetLatDisp, targetLngDisp) : (proj ? proj.bearing : null));
      if (resolvedHeading !== null) {
        applySmoothRotation(resolvedHeading);
      }

      var shouldReroute = false;
      var movedFromRouteM = haversineM(lastRoutedLat, lastRoutedLng, nextLat, nextLng);
      var nowMs = Date.now();
      if (isRealGps && !hasRoutedRealRider) {
        hasRoutedRealRider = true;
        shouldReroute = true;
      } else if (proj && proj.perpDistM > 35 && nowMs - lastRoutedAt >= 8000) {
        shouldReroute = true;
      } else if (movedFromRouteM >= 35 && nowMs - lastRoutedAt >= 12000) {
        shouldReroute = true;
      }

      if (proj && proj.perpDistM <= 35 && activeRoadCoords.length >= 2) {
        trimPassedCustomerTrail(proj.snappedLat, proj.snappedLng, proj.segIndex, proj.remainingM);
        var speedMps = safeSpeed >= 6 ? (safeSpeed / 3.6) : 7.5;
        var estDurS = proj.remainingM <= ARRIVAL_GUARD_M ? 0 : Math.max(30, Math.round(proj.remainingM / speedMps));
        var remainingPts = [[proj.snappedLat, proj.snappedLng]].concat(activeRoadCoords.slice(proj.segIndex + 1));
        updateRouteCallout(remainingPts, proj.remainingM, estDurS);
      }

      var dLat = targetLatDisp - startLat;
      var dLng = targetLngDisp - startLng;
      if (Math.abs(dLat) < 0.000002 && Math.abs(dLng) < 0.000002) {
        if (shouldReroute) drawShortestRoad(true);
        return;
      }
      if (Math.abs(dLat) > 0.05 || Math.abs(dLng) > 0.05 || typeof requestAnimationFrame !== 'function') {
        riderMarker.setLatLng([targetLatDisp, targetLngDisp]);
        realRider = [targetLatDisp, targetLngDisp];
        if (followRider) map.panTo(realRider, { animate: true });
        if (shouldReroute) drawShortestRoad(!followRider);
        return;
      }
      var t0 = Date.now();
      var dur = 650;
      function frame() {
        var p = Math.min(1, (Date.now() - t0) / dur);
        var e = 1 - Math.pow(1 - p, 3);
        var lat = startLat + dLat * e;
        var lng = startLng + dLng * e;
        riderMarker.setLatLng([lat, lng]);
        realRider = [lat, lng];
        if (p < 1) {
          liveAnimFrame = requestAnimationFrame(frame);
        } else {
          liveAnimFrame = null;
          if (followRider) map.panTo(realRider, { animate: true, duration: 0.35 });
        }
      }
      liveAnimFrame = requestAnimationFrame(frame);
      if (shouldReroute) {
        realRider = [nextLat, nextLng];
        drawShortestRoad(true);
      }
    }

    window.addEventListener('message', function(e) {
      var msg = e && e.data;
      if (!msg) return;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch (err) { return; }
      }
      if (!msg) return;
      if (msg.type === 'UPDATE_RIDER_POS' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
        smoothMoveRider(msg.lat, msg.lng, msg.heading, Boolean(msg.isRealGps), msg.speedKmh);
      } else if (msg.type === 'RECENTER_RIDER') {
        followRider = true;
        sendToParent({ type: 'TRACK_FOLLOW_CHANGED', followRider: true });
        map.setView(realRider, 17, { animate: true });
      } else if (msg.type === 'FIT_ALL') {
        followRider = false;
        sendToParent({ type: 'TRACK_FOLLOW_CHANGED', followRider: false });
        try {
          var allBounds = L.latLngBounds([realRider, pickupPoint, dropPoint]);
          map.fitBounds(allBounds, { padding: [55, 55], maxZoom: 17, animate: true });
        } catch (err) {}
      } else if (msg.type === 'RESIZE_MAP') {
        try {
          map.invalidateSize(false);
          if (followRider) {
            map.setView(realRider, Math.min(17, Math.max(15, map.getZoom() || 16)), { animate: false });
          }
        } catch (err) {}
      }
    });

    // Notify React Native that WebView is mounted so any pre-fetched rider GPS syncs immediately
    sendToParent({ type: 'MAP_READY' });
  </script>
</body>
</html>`;
  }, [
    activePhase,
    hasRiderAssigned,
    isRideOrder,
    resolvedPickupLat,
    resolvedPickupLng,
    resolvedDropLat,
    resolvedDropLng,
    pickupAddress,
    dropAddress,
    dropNote,
    vehicleType,
    language,
    tr,
  ]);

  const handleWebViewMessage = (msg: any) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'MAP_READY') {
      if (hasRealRiderGpsRef.current && initialRiderPosRef.current) {
        try {
          mapWebViewRef.current?.postMessage({
            type: 'UPDATE_RIDER_POS',
            lat: initialRiderPosRef.current.lat,
            lng: initialRiderPosRef.current.lng,
            heading: initialRiderPosRef.current.heading,
            speedKmh: initialRiderPosRef.current.speedKmh,
            isRealGps: true,
          });
        } catch {}
      }
      return;
    }
    if (msg.type === 'TRACK_METRICS') {
      setLiveMetrics((prev) => ({
        ...prev,
        distM: typeof msg.distM === 'number' ? msg.distM : prev.distM,
        etaMin: typeof msg.etaMin === 'number' ? msg.etaMin : prev.etaMin,
      }));
    } else if (msg.type === 'TRACK_FOLLOW_CHANGED') {
      setFollowRider(Boolean(msg.followRider));
    }
  };

  const formatClock = (ms: number) => {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const computeEtaWindow = () => {
    const liveMin =
      liveMetrics.etaMin !== null
        ? Math.max(1, Math.round(liveMetrics.etaMin))
        : revealState.etaMin !== null
          ? Math.max(1, Math.ceil(revealState.etaMin))
          : null;
    const travelMin = Math.max(4, Math.ceil(Math.max(0.5, distanceKm || 1.2) * 2.8));
    const safePrep = Math.max(10, Math.min(60, Number(prepTimeMin) || 15));
    const baseMs = (() => {
      const candidate = acceptedAt || placedAt;
      if (candidate) {
        const parsed = new Date(candidate).getTime();
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
      return Date.now();
    })();
    const nowMs = Date.now();
    const stLower = String(status || '').toLowerCase();
    if (stLower === 'delivering' || stLower === 'picked_up') {
      const eta = liveMin ?? Math.max(2, Math.min(travelMin, 15));
      return {
        primary: tr(`จะถึงภายใน ${formatClock(nowMs + eta * 60_000)}`, `Arriving by ${formatClock(nowMs + eta * 60_000)}`),
        isArrivingSingle: true,
      };
    }
    const startMs = Math.max(nowMs + 5 * 60_000, baseMs + (safePrep + travelMin) * 60_000);
    const endMs = startMs + 15 * 60_000;
    return {
      primary: `${formatClock(startMs)} - ${formatClock(endMs)}`,
      isArrivingSingle: false,
    };
  };

  const computeGrabBarProgress = () => {
    const stLower = String(status || '').toLowerCase();
    if (stLower === 'delivered') return 3;
    if (stLower === 'delivering' || stLower === 'picked_up') {
      if (revealState.showLiveMap || (liveMetrics.distM !== null && liveMetrics.distM <= 300)) return 2.72;
      return 2.25;
    }
    if (stLower === 'rider_assigned' || stLower === 'ready_for_pickup') return 1.55;
    if (stLower === 'merchant_accepted' || stLower === 'preparing') return 1.1;
    return 0.35;
  };

  const renderGrabProgressBar = () => {
    const prog = computeGrabBarProgress();
    const segFill = (segIdx: number) => Math.max(0, Math.min(1, prog - segIdx));
    const iconColor = (nodeIdx: number) => (prog >= nodeIdx ? '#059669' : '#94A3B8');
    return (
      <View style={styles.grabProgressRow}>
        {/* Node 0: Dumri D */}
        <View style={[styles.grabNodeD, prog >= 0 && styles.grabNodeDActive]}>
          <Text style={styles.grabNodeDText}>D</Text>
        </View>
        <View style={styles.grabSegTrack}>
          <View style={[styles.grabSegFill, { width: `${Math.round(segFill(0) * 100)}%` }]} />
        </View>
        {/* Node 1: Cooking Pot / Store */}
        <View style={styles.grabNodeIconWrap}>
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Rect x="4" y="10" width="16" height="9" rx="2.5" fill={iconColor(1)} />
            <Path d="M2.5 10h19M9 6.5c0-1 .8-1.8 1.5-1.8M13.5 6.5c0-1 .8-1.8 1.5-1.8" stroke={iconColor(1)} strokeWidth={2} strokeLinecap="round" />
          </Svg>
        </View>
        <View style={styles.grabSegTrack}>
          <View style={[styles.grabSegFill, { width: `${Math.round(segFill(1) * 100)}%` }]} />
        </View>
        {/* Node 2: Scooter / Car */}
        <View style={styles.grabNodeIconWrap}>
          {vehicleType === 'car' ? (
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
              <Path d="M5 11l1.6-4.5A2 2 0 0 1 8.5 5h7a2 2 0 0 1 1.9 1.5L19 11v6a1.5 1.5 0 0 1-1.5 1.5h-.5a1.5 1.5 0 0 1-1.5-1.5v-.5h-7v.5A1.5 1.5 0 0 1 7 18.5h-.5A1.5 1.5 0 0 1 5 17v-6z" fill={iconColor(2)} />
              <Circle cx="8.5" cy="14" r="1.2" fill="#FFFFFF" />
              <Circle cx="15.5" cy="14" r="1.2" fill="#FFFFFF" />
            </Svg>
          ) : (
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
              <Circle cx="6.5" cy="16.5" r="2.7" stroke={iconColor(2)} strokeWidth={2.2} />
              <Circle cx="17.5" cy="16.5" r="2.7" stroke={iconColor(2)} strokeWidth={2.2} />
              <Path d="M9 16.5h4.5l2.5-6h-3l-1.5 3.5H8.5M14.5 7.5h3l1 3" stroke={iconColor(2)} strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
              <Rect x="4.5" y="9" width="4.8" height="4" rx="1" fill={iconColor(2)} />
            </Svg>
          )}
        </View>
        <View style={styles.grabSegTrack}>
          <View style={[styles.grabSegFill, { width: `${Math.round(segFill(2) * 100)}%` }]} />
        </View>
        {/* Node 3: Home Destination */}
        <View style={styles.grabNodeIconWrap}>
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6h-5v6H4a1 1 0 0 1-1-1v-9.5z" fill={iconColor(3)} />
          </Svg>
        </View>
      </View>
    );
  };

  // ShopeeFood-style Proximity Gate + Grab-style Clean Status Card (ZERO WebView/tiles/routing API until <= 2 min or <= 300m)
  if (!revealState.showLiveMap) {
    const stLower = String(status || '').toLowerCase();
    const etaWin = computeEtaWindow();
    const shortOrderCode = orderNo ? String(orderNo).replace(/^DMR-/, '').slice(-8) : '';

    const statusSubDesc =
      stLower === 'delivering' || stLower === 'picked_up'
        ? isRideOrder
          ? tr('คนขับกำลังนำส่งคุณสู่จุดหมาย', 'Driver is taking you to your destination')
          : tr('ไรเดอร์รับอาหารแล้ว กำลังนำส่งให้คุณ', 'Rider picked up your order and is on the way')
        : stLower === 'ready_for_pickup'
        ? tr('อาหารทำเสร็จแล้ว รอไรเดอร์เข้ารับ', 'Food is ready, waiting for rider pick-up')
        : stLower === 'rider_assigned'
        ? isPassengerRide
          ? tr('คนขับรับงานแล้ว กำลังมารับคุณ', 'Driver accepted and is heading to you')
          : tr('ร้านกำลังจัดเตรียมอาหารให้คุณ', 'Restaurant is preparing your order')
        : stLower === 'merchant_accepted' || stLower === 'preparing'
        ? tr('ร้านกำลังจัดเตรียมอาหารให้คุณ', 'Restaurant is preparing your order')
        : tr('ส่งคำสั่งซื้อแล้ว รอร้านค้ายืนยัน', 'Order sent, awaiting store confirmation');

    const driverActionCaption =
      stLower === 'delivering' || stLower === 'picked_up'
        ? tr('คนขับกำลังเดินทางมาส่งคุณ', 'Your rider is on the way to you')
        : stLower === 'rider_assigned'
        ? tr('คนขับกำลังไปที่ร้าน', 'Rider is heading to the restaurant')
        : Number(riderId || 0) > 0
        ? tr('มีคนขับรับออเดอร์นี้แล้ว', 'A rider has been assigned')
        : tr('กำลังจัดหาคนขับในพื้นที่ใกล้ร้าน', 'Looking for a nearby rider');

    const distText =
      revealState.straightDistM !== null
        ? revealState.straightDistM >= 1000
          ? tr(
              `~${(revealState.straightDistM / 1000).toFixed(1)} กม.`,
              `~${(revealState.straightDistM / 1000).toFixed(1)} km`
            )
          : tr(
              `~${Math.round(revealState.straightDistM)} ม.`,
              `~${Math.round(revealState.straightDistM)} m`
            )
        : null;
    const etaText =
      revealState.etaMin !== null
        ? tr(
            `ประมาณ ${Math.max(1, Math.ceil(revealState.etaMin))} นาที`,
            `~${Math.max(1, Math.ceil(revealState.etaMin))} min`
          )
        : null;

    return (
      <View style={styles.proximityStatusCard}>
        <View style={styles.grabHeaderTopRow}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <View style={styles.grabBadgeRow}>
              <View style={styles.grabServicePill}>
                <Text style={styles.grabServicePillText}>
                  {isRideOrder
                    ? tr('เรียกรถ', 'Ride')
                    : serviceType === 'parcel'
                    ? tr('ส่งพัสดุ', 'Express')
                    : tr('ส่งอาหาร', 'Food Delivery')}
                </Text>
              </View>
              {shortOrderCode ? (
                <View style={styles.grabOrderCodePill}>
                  <Text style={styles.grabOrderCodeText}>#{shortOrderCode}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.grabEtaHeadline}>{etaWin.primary}</Text>
            <Text style={styles.grabOnTimeLine}>
              <Text style={styles.grabOnTimeStrong}>{tr('ตรงเวลา', 'On time')}</Text>
              {' · '}
              {statusSubDesc}
            </Text>
          </View>

          <View style={styles.grabIllustCircle}>
            {stLower === 'delivering' || stLower === 'picked_up' ? (
              <Svg width={34} height={34} viewBox="0 0 24 24" fill="none">
                <Circle cx="6.5" cy="16.5" r="2.6" stroke="#0B192C" strokeWidth={2.2} />
                <Circle cx="17.5" cy="16.5" r="2.6" stroke="#0B192C" strokeWidth={2.2} />
                <Path d="M9 16.5h4.5l2.5-6h-3l-1.5 3.5H8.5M14.5 7.5h3l1 3" stroke="#0B192C" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
                <Rect x="4" y="8.5" width="5" height="4.5" rx="1.2" fill="#FACC15" stroke="#0B192C" strokeWidth={1.3} />
              </Svg>
            ) : (
              <Svg width={32} height={32} viewBox="0 0 24 24" fill="none">
                <Rect x="4" y="10" width="16" height="9" rx="2.5" fill="#0B192C" />
                <Path d="M2.5 10h19" stroke="#0B192C" strokeWidth={2.2} strokeLinecap="round" />
                <Path d="M9.5 6.8c0-1.1.8-1.9 1.5-1.9M14 6.8c0-1.1.8-1.9 1.5-1.9" stroke="#CA8A04" strokeWidth={2.2} strokeLinecap="round" />
              </Svg>
            )}
          </View>
        </View>

        {renderGrabProgressBar()}

        <View style={styles.grabCaptionRow}>
          <Text style={styles.grabCaptionText}>{driverActionCaption}</Text>
          {revealState.shouldTrack && distText && etaText ? (
            <View style={styles.proximityMetricBadge}>
              <Text style={styles.proximityMetricText}>
                {tr(`ห่าง ${distText} • ${etaText}`, `${distText} • ${etaText}`)}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.proximityAutoRevealHint}>
          <Text style={styles.proximityAutoRevealHintText}>
            {tr(
              `แผนที่สดจะเด้งแสดงอัตโนมัติเมื่อไรเดอร์เข้าใกล้ ≤ ${CUSTOMER_MAP_REVEAL_ETA_MIN} นาที หรือ ≤ ${CUSTOMER_MAP_REVEAL_DISTANCE_M} เมตร`,
              `Live map auto-opens within ≤ ${CUSTOMER_MAP_REVEAL_ETA_MIN} min or ≤ ${CUSTOMER_MAP_REVEAL_DISTANCE_M} m`
            )}
          </Text>
        </View>
      </View>
    );
  }

  const liveEtaWin = computeEtaWindow();
  const liveShortCode = orderNo ? String(orderNo).replace(/^DMR-/, '').slice(-8) : '';

  return (
    <View style={styles.liveGrabOuter}>
      <View style={[styles.mapContainer, { height: isExpanded ? 460 : 300 }]}>
        <DumriMapWebView
          ref={mapWebViewRef}
          title="Google Maps Real Device GPS Rider"
          html={googleMapHtml}
          style={{ width: '100%', height: '100%' }}
          onMessage={handleWebViewMessage}
        />

        {/* Top-Left Approaching Live Pill */}
        <View style={styles.approachingBadgePill}>
          <View style={styles.livePulseDot} />
          <Text style={styles.approachingBadgeText}>
            {tr('ใกล้ถึงแล้ว • ติดตามสด', 'Approaching • Live')}
          </Text>
        </View>

        {/* Clean Right-Side Map Controls (Follow Rider / Fit All / Expand) */}
        <View style={styles.customerMapControls}>
          <TouchableOpacity
            style={[styles.customerMapBtn, followRider && styles.customerMapBtnActive]}
            onPress={() => {
              setFollowRider(true);
              try {
                mapWebViewRef.current?.postMessage({ type: 'RECENTER_RIDER' });
              } catch {}
            }}
            activeOpacity={0.85}
            accessibilityLabel={tr('ตามตำแหน่งไรเดอร์', 'Follow rider')}
          >
            <Text style={{ fontSize: 15 }}>◎</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.customerMapBtn}
            onPress={() => {
              setFollowRider(false);
              try {
                mapWebViewRef.current?.postMessage({ type: 'FIT_ALL' });
              } catch {}
            }}
            activeOpacity={0.85}
            accessibilityLabel={tr('ดูภาพรวมร้าน-ไรเดอร์-จุดส่ง', 'Fit all pins')}
          >
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>⇔</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.customerMapBtn, isExpanded && styles.customerMapBtnActive]}
            onPress={() => setIsExpanded((prev) => !prev)}
            activeOpacity={0.85}
            accessibilityLabel={
              isExpanded ? tr('ย่อแผนที่', 'Collapse map') : tr('ขยายแผนที่', 'Expand map')
            }
          >
            <Text style={{ fontSize: 14, color: '#0F172A' }}>{isExpanded ? '↙' : '⛶'}</Text>
          </TouchableOpacity>
        </View>

        {/* Friendly Live Status Pill */}
        <TouchableOpacity
          style={styles.liveGpsPill}
          activeOpacity={0.85}
          onPress={() => {
            showAlert(
              tr('พิกัด GPS สดจากระบบ', 'Live Rider GPS Coordinates'),
              `${tr('ละติจูด', 'Latitude')}: ${deviceGps.lat.toFixed(6)}\n${tr('ลองจิจูด', 'Longitude')}: ${deviceGps.lng.toFixed(6)}${
                deviceGps.accuracy
                  ? `\n${tr('ความแม่นยำ', 'Accuracy')}: ±${deviceGps.accuracy} ${tr('เมตร', 'm')}`
                  : ''
              }`
            );
          }}
        >
          <View style={styles.livePulseDot} />
          <Text style={styles.liveGpsText}>
            {activePhase === 'arrived'
              ? tr('ไรเดอร์ถึงจุดหมายแล้ว', 'Rider arrived')
              : !hasRiderAssigned
              ? tr('กำลังรอไรเดอร์รับงาน...', 'Waiting for rider...')
              : liveMetrics.distM !== null && liveMetrics.distM <= 40
              ? tr('ใกล้ถึงจุดหมายแล้ว', 'Almost there')
              : liveMetrics.distM !== null && liveMetrics.etaMin !== null
              ? tr(
                  `เหลือ ${(liveMetrics.distM / 1000).toFixed(liveMetrics.distM >= 1000 ? 1 : 2)} กม. (~${liveMetrics.etaMin} นาที)`,
                  `${(liveMetrics.distM / 1000).toFixed(liveMetrics.distM >= 1000 ? 1 : 2)} km (~${liveMetrics.etaMin} min)`
                )
              : tr('อัปเดตพิกัดไรเดอร์สด', 'Live rider GPS')}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Grab-style floating white status card anchored under the live map */}
      <View style={styles.grabFloatingBottomCard}>
        <View style={styles.grabFloatingHeaderRow}>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={styles.grabFloatingEta}>{liveEtaWin.primary}</Text>
            <Text style={styles.grabOnTimeLine}>
              <Text style={styles.grabOnTimeStrong}>{tr('ตรงเวลา', 'On time')}</Text>
              {' · '}
              {tr('เตรียมรับความอร่อยได้เลย!', 'Get ready to enjoy your order!')}
            </Text>
          </View>
          {liveShortCode ? (
            <View style={styles.grabOrderCodePillBlue}>
              <Text style={styles.grabOrderCodePillBlueText}>{liveShortCode}</Text>
            </View>
          ) : null}
        </View>
        {renderGrabProgressBar()}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mapContainer: {
    height: 350,
    backgroundColor: '#ECEFF4',
    position: 'relative',
    overflow: 'hidden',
  },
  customerMapControls: {
    position: 'absolute',
    right: 10,
    top: 48,
    gap: 7,
    zIndex: 20,
  },
  customerMapBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
    elevation: 4,
  },
  customerMapBtnActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  nativeFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E2E8F0',
  },
  nativeFallbackText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  liveGpsPill: {
    position: 'absolute',
    bottom: 24,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.96)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    gap: 6,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },
  livePulseDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#16A34A',
  },
  liveGpsText: {
    fontSize: 10.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  approachingBadgePill: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.90)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#FACC15',
    zIndex: 20,
  },
  approachingBadgeText: {
    fontSize: 11,
    color: '#FEF08A',
    ...makeFontStyle('800'),
  },
  proximityStatusCard: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  proximityTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  proximityIconBubble: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  proximityHeadline: {
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  proximitySub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  proximityMetricRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 5,
  },
  proximityMetricBadge: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
  },
  proximityMetricText: {
    fontSize: 11.5,
    color: '#065F46',
    ...makeFontStyle('700'),
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginTop: 2,
  },
  stepItem: {
    flex: 1,
    alignItems: 'center',
  },
  stepTrackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    justifyContent: 'center',
    marginBottom: 4,
  },
  stepDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#CBD5E1',
  },
  stepDotDone: {
    backgroundColor: '#16A34A',
  },
  stepDotActive: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#F59E0B',
    borderWidth: 2,
    borderColor: '#FEF08A',
  },
  stepLine: {
    position: 'absolute',
    left: '58%',
    right: '-42%',
    height: 2,
    backgroundColor: '#E2E8F0',
    zIndex: -1,
  },
  stepLineDone: {
    backgroundColor: '#16A34A',
  },
  stepLabel: {
    fontSize: 10,
    color: '#94A3B8',
    textAlign: 'center',
    ...makeFontStyle('600'),
  },
  stepLabelActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  proximityAutoRevealHint: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  proximityAutoRevealHintText: {
    fontSize: 11.5,
    color: '#475569',
    lineHeight: 16,
    ...makeFontStyle('600'),
  },
  grabHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  grabBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  grabServicePill: {
    backgroundColor: '#065F46',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  grabServicePillText: {
    color: '#FFFFFF',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  grabOrderCodePill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  grabOrderCodeText: {
    color: '#334155',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  grabEtaHeadline: {
    fontSize: 23,
    lineHeight: 28,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  grabOnTimeLine: {
    fontSize: 13,
    color: '#334155',
    marginTop: 3,
    ...makeFontStyle('500'),
  },
  grabOnTimeStrong: {
    color: '#059669',
    ...makeFontStyle('800'),
  },
  grabIllustCircle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  grabProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    marginBottom: 4,
    paddingHorizontal: 2,
  },
  grabNodeD: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabNodeDActive: {
    backgroundColor: '#059669',
  },
  grabNodeDText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  grabNodeIconWrap: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabSegTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
    marginHorizontal: 2,
  },
  grabSegFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#10B981',
  },
  grabCaptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  grabCaptionText: {
    fontSize: 13.5,
    color: '#334155',
    ...makeFontStyle('600'),
    flexShrink: 1,
  },
  liveGrabOuter: {
    width: '100%',
    backgroundColor: '#FFFFFF',
  },
  grabFloatingBottomCard: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 6,
  },
  grabFloatingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  grabFloatingEta: {
    fontSize: 20,
    lineHeight: 25,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  grabOrderCodePillBlue: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  grabOrderCodePillBlueText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
});
