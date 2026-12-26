import React, { useEffect, useMemo, useRef, useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { makeFontStyle } from '../theme/typography';
import { DumriMapWebView } from './DumriMapWebView';

export interface CustomerGoogleMapPinPickerProps {
  lat: number;
  lng: number;
  addressLabel?: string;
  height?: number;
  shopLat?: number;
  shopLng?: number;
  shopName?: string;
  activePinTarget?: 'customer' | 'shop';
  /** Whether the currently active pin has already been confirmed & locked by the customer */
  isPinConfirmed?: boolean;
  /** Increment this whenever the parent explicitly resets to GPS or switches to a different saved address */
  syncVersion?: number;
  /** Live device GPS accuracy in meters (if available) so UI can show precision or warn on coarse IP fixes */
  gpsAccuracy?: number | null;
  /** Show built-in status, "Confirm Pin", and "Refresh GPS" bar right below the map */
  showConfirmBar?: boolean;
  /** Whether a GPS refresh is currently in progress */
  isRefreshingGps?: boolean;
  confirmButtonLabel?: string;
  refreshGpsLabel?: string;
  pinLockedSubLabel?: string;
  onPinChange: (newCoords: {
    lat: number;
    lng: number;
    addressText: string;
    fullAddressText?: string;
    roadDistanceKm?: number;
    isGpsRecenter?: boolean;
    gpsAccuracy?: number | null;
  }) => void;
  onConfirmPin?: (confirmed: {
    lat: number;
    lng: number;
    addressText: string;
    fullAddressText?: string;
    target: 'customer' | 'shop';
  }) => void;
  onRequestGpsRefresh?: () => void;
  onShopPinChange?: (newShopCoords: {
    lat: number;
    lng: number;
    addressText: string;
    fullAddressText?: string;
    roadDistanceKm?: number;
  }) => void;
}

function roundCoord(val: number): number {
  return Number(Number(val).toFixed(6));
}

export function CustomerGoogleMapPinPicker({
  lat,
  lng,
  addressLabel = 'หมุดจัดส่งของคุณ',
  height = 210,
  shopLat,
  shopLng,
  shopName = 'ร้านอาหาร',
  activePinTarget = 'customer',
  isPinConfirmed = false,
  syncVersion = 0,
  gpsAccuracy = null,
  showConfirmBar = false,
  isRefreshingGps = false,
  confirmButtonLabel = 'ยืนยันตำแหน่งปักหมุดนี้',
  refreshGpsLabel = 'รีเฟรชพิกัด GPS',
  pinLockedSubLabel = '✓ ล็อกพิกัดจุดส่งแล้ว',
  onPinChange,
  onConfirmPin,
  onRequestGpsRefresh,
  onShopPinChange,
}: CustomerGoogleMapPinPickerProps) {
  const instanceId = useRef(`dumri-pin-map-${Math.random().toString(36).slice(2, 9)}`).current;
  const webViewRef = useRef<any>(null);

  const onPinChangeRef = useRef(onPinChange);
  onPinChangeRef.current = onPinChange;
  const onShopPinChangeRef = useRef(onShopPinChange);
  onShopPinChangeRef.current = onShopPinChange;
  const onRequestGpsRefreshRef = useRef(onRequestGpsRefresh);
  onRequestGpsRefreshRef.current = onRequestGpsRefresh;

  // Freeze initial values for iframe seed ONLY — never reload iframe when pins or activePinTarget change!
  const initialLat = useRef(roundCoord(Number(lat) || 16.9688)).current;
  const initialLng = useRef(roundCoord(Number(lng) || 103.2185)).current;
  const initialShopLat = useRef(typeof shopLat === 'number' ? roundCoord(shopLat) : undefined).current;
  const initialShopLng = useRef(typeof shopLng === 'number' ? roundCoord(shopLng) : undefined).current;
  const initialActiveTarget = useRef(activePinTarget).current;

  const currentCoordsRef = useRef({ lat: initialLat, lng: initialLng });
  const currentShopCoordsRef = useRef<{ lat: number; lng: number } | null>(
    typeof initialShopLat === 'number' && typeof initialShopLng === 'number'
      ? { lat: initialShopLat, lng: initialShopLng }
      : null
  );

  // Prevents any background GPS or stale prop render from snapping back a pin the customer moved!
  const userMovedCustomerPinRef = useRef(false);
  const userMovedShopPinRef = useRef(false);
  const lastSyncVersionRef = useRef(syncVersion);

  const [draftCustomerPin, setDraftCustomerPin] = useState<{
    lat: number;
    lng: number;
    addressText: string;
    fullAddressText?: string;
  } | null>(null);
  const [draftShopPin, setDraftShopPin] = useState<{
    lat: number;
    lng: number;
    addressText: string;
    fullAddressText?: string;
  } | null>(null);
  const [liveIframeAccuracy, setLiveIframeAccuracy] = useState<number | null>(null);

  const latestPropsRef = useRef({
    lat,
    lng,
    addressLabel,
    shopLat,
    shopLng,
    shopName,
    activePinTarget,
    isPinConfirmed,
  });
  latestPropsRef.current = {
    lat,
    lng,
    addressLabel,
    shopLat,
    shopLng,
    shopName,
    activePinTarget,
    isPinConfirmed,
  };

  const postToMap = useCallback((payload: Record<string, any>) => {
    try {
      webViewRef.current?.postMessage(payload);
    } catch {}
  }, []);

  const handleMapData = useCallback(
    (data: any) => {
      if (!data || typeof data !== 'object') return;
      if (data.instanceId !== instanceId) return;

      if (data.type === 'DUMRI_MAP_READY') {
        const latest = latestPropsRef.current;
        postToMap({
          type: 'DUMRI_SET_ACTIVE_TARGET',
          target: latest.activePinTarget || 'customer',
          skipPan: true,
        });
        postToMap({
          type: 'DUMRI_SET_LOCK_STATE',
          isLocked: Boolean(latest.isPinConfirmed),
        });
        if (
          typeof latest.lat === 'number' &&
          typeof latest.lng === 'number' &&
          !isNaN(latest.lat) &&
          !isNaN(latest.lng)
        ) {
          const rLat = roundCoord(latest.lat);
          const rLng = roundCoord(latest.lng);
          currentCoordsRef.current = { lat: rLat, lng: rLng };
          postToMap({
            type: 'DUMRI_SET_PIN_LOCATION',
            lat: rLat,
            lng: rLng,
            addressLabel: latest.addressLabel,
            skipPan: latest.activePinTarget === 'shop',
          });
        }
        if (
          typeof latest.shopLat === 'number' &&
          typeof latest.shopLng === 'number' &&
          !isNaN(latest.shopLat) &&
          !isNaN(latest.shopLng)
        ) {
          const rSLat = roundCoord(latest.shopLat);
          const rSLng = roundCoord(latest.shopLng);
          currentShopCoordsRef.current = { lat: rSLat, lng: rSLng };
          postToMap({
            type: 'DUMRI_SET_SHOP_LOCATION',
            lat: rSLat,
            lng: rSLng,
            shopName: latest.shopName,
            skipPan: latest.activePinTarget !== 'shop',
          });
        }
        return;
      }

      if (data.type === 'DUMRI_REQUEST_GPS_REFRESH') {
        userMovedCustomerPinRef.current = false;
        setDraftCustomerPin(null);
        if (onRequestGpsRefreshRef.current) {
          onRequestGpsRefreshRef.current();
        } else {
          postToMap({ type: 'DUMRI_FORCE_GPS_RECENTER' });
        }
        return;
      }

      const nextLat = roundCoord(Number(data.lat));
      const nextLng = roundCoord(Number(data.lng));
      if (isNaN(nextLat) || isNaN(nextLng)) return;

      const parsedAcc =
        typeof data.gpsAccuracy === 'number' && !isNaN(data.gpsAccuracy)
          ? Math.round(data.gpsAccuracy)
          : null;
      if (parsedAcc !== null) {
        setLiveIframeAccuracy(parsedAcc);
      }

      if (data.type === 'DUMRI_CUSTOMER_PIN_CHANGE') {
        const isRecenter = Boolean(data.isGpsRecenter);
        currentCoordsRef.current = { lat: nextLat, lng: nextLng };
        const resolvedFullAddr =
          typeof data.fullAddressText === 'string' && data.fullAddressText.trim()
            ? data.fullAddressText.trim()
            : undefined;

        if (isRecenter) {
          userMovedCustomerPinRef.current = false;
          setDraftCustomerPin(null);
        } else {
          userMovedCustomerPinRef.current = true;
          setDraftCustomerPin({
            lat: nextLat,
            lng: nextLng,
            addressText: data.addressText || `${nextLat.toFixed(6)}, ${nextLng.toFixed(6)}`,
            fullAddressText: resolvedFullAddr,
          });
        }

        onPinChangeRef.current({
          lat: nextLat,
          lng: nextLng,
          addressText: data.addressText || `${nextLat.toFixed(6)}, ${nextLng.toFixed(6)}`,
          fullAddressText: resolvedFullAddr,
          roadDistanceKm:
            typeof data.roadDistanceKm === 'number' && !isNaN(data.roadDistanceKm)
              ? Number(data.roadDistanceKm.toFixed(1))
              : undefined,
          isGpsRecenter: isRecenter,
          gpsAccuracy: parsedAcc,
        });
      } else if (data.type === 'DUMRI_SHOP_PIN_CHANGE' && onShopPinChangeRef.current) {
        currentShopCoordsRef.current = { lat: nextLat, lng: nextLng };
        userMovedShopPinRef.current = true;
        const resolvedFullShopAddr =
          typeof data.fullAddressText === 'string' && data.fullAddressText.trim()
            ? data.fullAddressText.trim()
            : undefined;
        setDraftShopPin({
          lat: nextLat,
          lng: nextLng,
          addressText: data.addressText || `${nextLat.toFixed(6)}, ${nextLng.toFixed(6)}`,
          fullAddressText: resolvedFullShopAddr,
        });
        onShopPinChangeRef.current({
          lat: nextLat,
          lng: nextLng,
          addressText: data.addressText || `${nextLat.toFixed(6)}, ${nextLng.toFixed(6)}`,
          fullAddressText: resolvedFullShopAddr,
          roadDistanceKm:
            typeof data.roadDistanceKm === 'number' && !isNaN(data.roadDistanceKm)
              ? Number(data.roadDistanceKm.toFixed(1))
              : undefined,
        });
      }
    },
    [instanceId, postToMap]
  );

  // Sync active pin target ('shop' vs 'customer') via postMessage WITHOUT reloading iframe
  useEffect(() => {
    postToMap({
      type: 'DUMRI_SET_ACTIVE_TARGET',
      target: activePinTarget || 'customer',
    });
  }, [activePinTarget, postToMap]);

  // Sync confirmed/locked visual badge inside map WITHOUT reloading iframe
  useEffect(() => {
    postToMap({
      type: 'DUMRI_SET_LOCK_STATE',
      isLocked: Boolean(isPinConfirmed),
    });
  }, [isPinConfirmed, postToMap]);

  // Sync external customer pin coordinate changes without reloading iframe.
  // CRITICAL: Never snap back a pin that the customer just moved unless `syncVersion` explicitly incremented!
  useEffect(() => {
    const nextLat = roundCoord(Number(lat));
    const nextLng = roundCoord(Number(lng));
    if (isNaN(nextLat) || isNaN(nextLng)) return;

    const isForcedSync = syncVersion !== lastSyncVersionRef.current;
    if (isForcedSync) {
      lastSyncVersionRef.current = syncVersion;
      userMovedCustomerPinRef.current = false;
      userMovedShopPinRef.current = false;
      setDraftCustomerPin(null);
      setDraftShopPin(null);
    } else if (userMovedCustomerPinRef.current) {
      // Customer is actively adjusting/confirming a pin — ignore external GPS prop jitter!
      return;
    }

    const diffLat = Math.abs(nextLat - currentCoordsRef.current.lat);
    const diffLng = Math.abs(nextLng - currentCoordsRef.current.lng);
    if (isForcedSync || diffLat > 0.000005 || diffLng > 0.000005) {
      currentCoordsRef.current = { lat: nextLat, lng: nextLng };
      postToMap({
        type: 'DUMRI_SET_PIN_LOCATION',
        lat: nextLat,
        lng: nextLng,
        addressLabel,
        forcePan: isForcedSync,
      });
    }
  }, [lat, lng, addressLabel, syncVersion, postToMap]);

  // Sync external shop pin coordinate/name changes without reloading iframe
  useEffect(() => {
    if (
      typeof shopLat !== 'number' ||
      typeof shopLng !== 'number' ||
      isNaN(shopLat) ||
      isNaN(shopLng)
    ) {
      if (currentShopCoordsRef.current) {
        currentShopCoordsRef.current = null;
        postToMap({ type: 'DUMRI_CLEAR_SHOP_LOCATION' });
      }
      return;
    }

    const nextSLat = roundCoord(shopLat);
    const nextSLng = roundCoord(shopLng);
    const prev = currentShopCoordsRef.current;
    const diffLat = prev ? Math.abs(nextSLat - prev.lat) : 1;
    const diffLng = prev ? Math.abs(nextSLng - prev.lng) : 1;
    if (diffLat > 0.000005 || diffLng > 0.000005) {
      currentShopCoordsRef.current = { lat: nextSLat, lng: nextSLng };
      postToMap({
        type: 'DUMRI_SET_SHOP_LOCATION',
        lat: nextSLat,
        lng: nextSLng,
        shopName,
      });
    } else if (shopName) {
      postToMap({
        type: 'DUMRI_SET_SHOP_LABEL',
        shopName,
      });
    }
  }, [shopLat, shopLng, shopName, postToMap]);

  const hasShop = typeof initialShopLat === 'number' && typeof initialShopLng === 'number';

  const mapHtml = useMemo(() => {
    const safeJsonScript = (val: unknown) =>
      JSON.stringify(val)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
    const cleanLabelJson = safeJsonScript(addressLabel || 'หมุดจัดส่งของคุณ');
    const cleanShopNameJson = safeJsonScript(shopName || 'ร้านอาหาร');
    const instanceIdJson = safeJsonScript(instanceId);
    const activeTargetJson = safeJsonScript(initialActiveTarget || 'customer');
    const pinLockedSubJson = safeJsonScript(pinLockedSubLabel || '✓ ล็อกพิกัดจุดส่งแล้ว');

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map { width: 100%; height: 100%; font-family: system-ui, -apple-system, sans-serif; background: #E5E7EB; }
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.65; }

    /* Zero-offset pixel-perfect anchor root: (0,0) IS the exact WGS-84 lat/lng */
    .pin-anchor-root {
      position: relative;
      width: 0;
      height: 0;
      overflow: visible;
    }
    .pin-ground-dot {
      position: absolute;
      left: 0;
      top: 0;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #EF4444;
      border: 2px solid #FFFFFF;
      box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.30);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }
    .pin-ground-dot.locked {
      background: #16A34A;
      box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.30);
    }
    /* Crisp 36x44 SVG teardrop whose exact pointed tip is at SVG (18, 44) => maps to exact (0,0) */
    .pin-svg-wrap {
      position: absolute;
      left: -18px;
      top: -44px;
      width: 36px;
      height: 44px;
      cursor: grab;
      filter: drop-shadow(0 4px 6px rgba(0,0,0,0.34));
    }
    .pin-svg-wrap:active {
      cursor: grabbing;
    }
    .pin-bubble-float {
      position: absolute;
      left: 0;
      bottom: 48px;
      transform: translateX(-50%);
      background: #FFFFFF;
      border: 2px solid #FACC15;
      border-radius: 11px;
      padding: 4px 9px;
      box-shadow: 0 5px 14px rgba(0,0,0,0.20);
      white-space: nowrap;
      max-width: min(215px, 64vw);
      overflow: hidden;
      text-overflow: ellipsis;
      pointer-events: none;
    }
    .pin-bubble-float.locked {
      border-color: #16A34A;
    }
    .pin-bubble-title {
      font-size: 11px;
      font-weight: 800;
      color: #111827;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pin-bubble-sub {
      font-size: 9.5px;
      font-weight: 700;
      color: #B45309;
    }
    .pin-bubble-sub.locked {
      color: #15803D;
    }

    /* Zero-offset pixel-perfect Shop Pin */
    .shop-anchor-root {
      position: relative;
      width: 0;
      height: 0;
      overflow: visible;
    }
    .shop-ground-dot {
      position: absolute;
      left: 0;
      top: 0;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #18181B;
      border: 2px solid #FACC15;
      transform: translate(-50%, -50%);
      pointer-events: none;
    }
    .shop-svg-wrap {
      position: absolute;
      left: -17px;
      top: -40px;
      width: 34px;
      height: 40px;
      cursor: grab;
      filter: drop-shadow(0 4px 6px rgba(0,0,0,0.32));
    }
    .shop-pill-float {
      position: absolute;
      left: 0;
      bottom: 44px;
      transform: translateX(-50%);
      background: #18181B;
      color: #FACC15;
      font-size: 10px;
      font-weight: 800;
      padding: 4px 9px;
      border-radius: 10px;
      white-space: nowrap;
      max-width: 210px;
      overflow: hidden;
      text-overflow: ellipsis;
      box-shadow: 0 4px 10px rgba(0,0,0,0.28);
      border: 1.5px solid #FACC15;
      pointer-events: none;
    }

    .top-bar {
      position: absolute;
      top: 8px;
      left: 8px;
      right: 8px;
      z-index: 900;
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 6px;
      pointer-events: none;
    }
    .hint-pill {
      position: absolute;
      left: 8px;
      bottom: 20px;
      z-index: 880;
      background: rgba(24,24,27,0.88);
      color: #FEF08A;
      font-size: 10.5px;
      font-weight: 700;
      padding: 4px 9px;
      border-radius: 14px;
      box-shadow: 0 3px 8px rgba(0,0,0,0.2);
      pointer-events: none;
      max-width: calc(100% - 88px);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .gps-btn {
      background: #FFFFFF;
      color: #111827;
      border: 1.5px solid #FACC15;
      font-size: 11px;
      font-weight: 800;
      padding: 5px 10px;
      border-radius: 18px;
      cursor: pointer;
      box-shadow: 0 4px 10px rgba(0,0,0,0.16);
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .gps-btn:active {
      background: #FEF9C3;
    }

    /* Bottom-right Map Controls: Satellite Toggle & Zoom +/- */
    .map-right-controls {
      position: absolute;
      right: 8px;
      bottom: 18px;
      z-index: 900;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 6px;
      pointer-events: none;
    }
    .layer-toggle-btn {
      background: rgba(255,255,255,0.96);
      color: #111827;
      border: 1.5px solid #D1D5DB;
      font-size: 10.5px;
      font-weight: 800;
      padding: 5px 9px;
      border-radius: 14px;
      cursor: pointer;
      box-shadow: 0 3px 8px rgba(0,0,0,0.18);
      pointer-events: auto;
    }
    .layer-toggle-btn.active {
      background: #18181B;
      color: #FACC15;
      border-color: #FACC15;
    }
    .zoom-group {
      display: flex;
      flex-direction: column;
      background: rgba(255,255,255,0.96);
      border-radius: 12px;
      border: 1.5px solid #D1D5DB;
      overflow: hidden;
      box-shadow: 0 3px 8px rgba(0,0,0,0.18);
      pointer-events: auto;
    }
    .zoom-btn {
      width: 30px;
      height: 28px;
      border: none;
      background: transparent;
      color: #111827;
      font-size: 16px;
      font-weight: 800;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .zoom-btn:first-child {
      border-bottom: 1px solid #E5E7EB;
    }
    .zoom-btn:active {
      background: #FEF9C3;
    }
    .map-copyright {
      position: absolute;
      left: 8px;
      bottom: 4px;
      z-index: 800;
      font-size: 9px;
      font-weight: 600;
      color: #374151;
      background: rgba(255,255,255,0.78);
      padding: 1px 5px;
      border-radius: 4px;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div class="top-bar">
    <button class="gps-btn" id="recenterBtn" type="button">🎯 พิกัด GPS ฉัน</button>
  </div>
  <div class="hint-pill" id="hintPill">${
    initialActiveTarget === 'shop'
      ? '🏪 แตะหรือลากหมุดร้านค้า เพื่อปักจุดซื้อของ'
      : '📍 แตะแผนที่หรือลากหมุด ให้ปลายหมุดตรงจุด'
  }</div>
  <div class="map-right-controls">
    <button class="layer-toggle-btn" id="layerToggleBtn" type="button">🛰️ ดาวเทียม</button>
    <div class="zoom-group">
      <button class="zoom-btn" id="zoomInBtn" type="button" title="ซูมเข้า">+</button>
      <button class="zoom-btn" id="zoomOutBtn" type="button" title="ซูมออก">−</button>
    </div>
  </div>
  <div class="map-copyright">© Google Maps</div>
  <div id="map"></div>

  <script>
    var instanceId = ${instanceIdJson};
    var customerPos = [${initialLat}, ${initialLng}];
    var currentLabel = ${cleanLabelJson};
    var currentFullAddr = '';
    var hasShop = ${hasShop ? 'true' : 'false'};
    var shopPos = [${hasShop ? (initialShopLat ?? initialLat) : initialLat}, ${hasShop ? (initialShopLng ?? initialLng) : initialLng}];
    var shopTitle = ${cleanShopNameJson};
    var shopFullAddr = '';
    var activeTarget = ${activeTargetJson};
    var isPinLocked = ${isPinConfirmed ? 'true' : 'false'};
    var lockedSubLabel = ${pinLockedSubJson};
    var latestRoadKm = null;
    var shopMarker = null;
    var customerReqSeq = 0;
    var shopReqSeq = 0;
    var isSatellite = false;

    function escapeHtml(str) {
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function isCoordOnlyStr(str) {
      return /^\\s*-?\\d+\\.\\d+\\s*,\\s*-?\\d+\\.\\d+\\s*$/.test(String(str || ''));
    }

    function buildShopHtml(titleText) {
      var rawTitle = String(titleText || shopTitle || '').trim();
      var pillHtml = rawTitle
        ? '<div class="shop-pill-float">🏪 ' + escapeHtml(rawTitle) + '</div>'
        : '';
      return '<div class="shop-anchor-root">' +
        pillHtml +
        '<div class="shop-ground-dot"></div>' +
        '<div class="shop-svg-wrap">' +
          '<svg width="34" height="40" viewBox="0 0 34 40" fill="none" xmlns="http://www.w3.org/2000/svg">' +
            '<path d="M17 1.5C8.99 1.5 2.5 7.99 2.5 16C2.5 25.8 17 39 17 39C17 39 31.5 25.8 31.5 16C31.5 7.99 25.01 1.5 17 1.5Z" fill="#18181B" stroke="#FACC15" stroke-width="2.5"/>' +
            '<circle cx="17" cy="15.5" r="7.5" fill="#FACC15"/>' +
            '<text x="17" y="19" text-anchor="middle" font-size="10">🏪</text>' +
          '</svg>' +
        '</div>' +
      '</div>';
    }

    function buildPinHtml(titleText, latVal, lngVal) {
      var pinColor = isPinLocked ? '#16A34A' : '#EF4444';
      var lockClass = isPinLocked ? ' locked' : '';
      var rawLabel = String(titleText || currentLabel || (Number(latVal).toFixed(5) + ', ' + Number(lngVal).toFixed(5))).trim();
      var isCoord = isCoordOnlyStr(rawLabel);
      var subText = isPinLocked
        ? lockedSubLabel
        : (isCoord ? 'พิกัดที่ปัก (ลากปรับได้)' : 'จุดที่ปักบนแผนที่ (ลากปรับได้)');

      return '<div class="pin-anchor-root">' +
        '<div class="pin-bubble-float' + lockClass + '">' +
          '<div class="pin-bubble-title">' + escapeHtml(rawLabel) + '</div>' +
          '<div class="pin-bubble-sub' + lockClass + '">' + escapeHtml(subText) + '</div>' +
        '</div>' +
        '<div class="pin-ground-dot' + lockClass + '"></div>' +
        '<div class="pin-svg-wrap">' +
          '<svg width="36" height="44" viewBox="0 0 36 44" fill="none" xmlns="http://www.w3.org/2000/svg">' +
            '<path d="M18 1.5C9.44 1.5 2.5 8.44 2.5 17C2.5 27.9 18 43 18 43C18 43 33.5 27.9 33.5 17C33.5 8.44 26.56 1.5 18 1.5Z" fill="' + pinColor + '" stroke="#FFFFFF" stroke-width="2.6"/>' +
            '<circle cx="18" cy="16.5" r="6" fill="#FFFFFF"/>' +
          '</svg>' +
        '</div>' +
      '</div>';
    }

    function updateHintUI() {
      var el = document.getElementById('hintPill');
      if (!el) return;
      if (activeTarget === 'shop') {
        el.textContent = '🏪 โหมดปักหมุดร้านค้า: แตะหรือลากหมุดร้าน';
      } else {
        el.textContent = '📍 แตะแผนที่หรือลากปลายหมุดให้ตรงจุดจริง';
      }
      if (shopMarker && customerMarker) {
        if (activeTarget === 'shop') {
          shopMarker.setZIndexOffset(1100);
          customerMarker.setZIndexOffset(950);
        } else {
          customerMarker.setZIndexOffset(1100);
          shopMarker.setZIndexOffset(950);
        }
      }
    }

    var map = L.map('map', { zoomControl: false, attributionControl: false, maxZoom: 20 }).setView(
      activeTarget === 'shop' && hasShop ? shopPos : customerPos,
      17
    );

    function offsetPinCamera() {
      try {
        map.panBy([0, -16], { animate: false });
      } catch (e) {}
    }
    offsetPinCamera();

    // Genuine Google Maps Roadmap & Hybrid Satellite Tile Layers (exact WGS-84 in Thailand)
    var roadLayer = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps'
    }).addTo(map);

    var satelliteLayer = L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Satellite'
    });

    var routeGroup = L.layerGroup().addTo(map);

    function refreshCustomerMarkerIcon() {
      customerMarker.setIcon(L.divIcon({
        className: '',
        html: buildPinHtml(currentLabel, customerPos[0], customerPos[1]),
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      }));
    }

    var customerMarker = L.marker(customerPos, {
      draggable: true,
      icon: L.divIcon({
        className: '',
        html: buildPinHtml(currentLabel, customerPos[0], customerPos[1]),
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      }),
      zIndexOffset: 1000
    }).addTo(map);

    function ensureShopMarker(latVal, lngVal, titleVal) {
      hasShop = true;
      var sLat = Number(Number(latVal).toFixed(6));
      var sLng = Number(Number(lngVal).toFixed(6));
      shopPos = [sLat, sLng];
      if (titleVal) shopTitle = String(titleVal);
      if (!shopMarker) {
        shopMarker = L.marker(shopPos, {
          draggable: true,
          icon: L.divIcon({
            className: '',
            html: buildShopHtml(shopTitle),
            iconSize: [0, 0],
            iconAnchor: [0, 0]
          }),
          zIndexOffset: activeTarget === 'shop' ? 1100 : 950
        }).addTo(map);

        shopMarker.on('dragend', function(e) {
          var p = e.target.getLatLng();
          moveShopPinTo(p.lat, p.lng, true, false);
        });
      }
    }

    if (hasShop) {
      ensureShopMarker(shopPos[0], shopPos[1], shopTitle);
    }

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

    function reverseGeocode(latVal, lngVal, cb) {
      var cleanCoords = Number(latVal).toFixed(5) + ', ' + Number(lngVal).toFixed(5);
      var delta = 0.0012;
      var ext = (lngVal - delta) + ',' + (latVal - delta) + ',' + (lngVal + delta) + ',' + (latVal + delta);
      var arcNearbyUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?category=POI&location=' +
        lngVal + ',' + latVal + '&searchExtent=' + ext + '&outFields=PlaceName,Type&maxLocations=15&f=json&langCode=th';
      var arcSingleUrl = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?location=' +
        lngVal + ',' + latVal + '&featureTypes=POI&f=json&langCode=th';
      var nomUrl = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' +
        latVal + '&lon=' + lngVal + '&zoom=18&namedetails=1&addressdetails=1&accept-language=th';
      var phoUrl = 'https://photon.komoot.io/reverse?lat=' + latVal + '&lon=' + lngVal + '&limit=6';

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

        if (arcNearby && Array.isArray(arcNearby.candidates)) {
          arcNearby.candidates.forEach(function(c) {
            if (!c || !c.location || !c.attributes) return;
            var cName = String(c.attributes.PlaceName || '').trim();
            var cType = String(c.attributes.Type || '');
            if (!cName) return;
            var d = haversineMeters(latVal, lngVal, c.location.y, c.location.x);
            if (d <= 105) {
              pushCandidate(cName, cType, d);
            }
          });
        }

        if (arcSingle && arcSingle.address && arcSingle.location && typeof arcSingle.location.y === 'number' && typeof arcSingle.location.x === 'number') {
          var sAddr = arcSingle.address;
          var sName = String(sAddr.PlaceName || '').trim();
          var sType = String(sAddr.Type || '');
          var sAddrType = String(sAddr.Addr_type || '');
          if (sName && (sAddrType === 'POI' || !sAddrType)) {
            var sDist = haversineMeters(latVal, lngVal, arcSingle.location.y, arcSingle.location.x);
            if (sDist <= 105) {
              pushCandidate(sName, sType, sDist);
            }
          }
        }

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
            var nomDist = (Number.isFinite(nLat) && Number.isFinite(nLng)) ? haversineMeters(latVal, lngVal, nLat, nLng) : 0;
            if (nomDist <= 105) {
              pushCandidate(nomName, nomType + ' ' + nomCat, nomDist);
            } else if (Array.isArray(nom.boundingbox) && nom.boundingbox.length === 4) {
              var sLatB = parseFloat(nom.boundingbox[0]);
              var nLatB = parseFloat(nom.boundingbox[1]);
              var wLngB = parseFloat(nom.boundingbox[2]);
              var eLngB = parseFloat(nom.boundingbox[3]);
              var spanM = haversineMeters(sLatB, wLngB, nLatB, eLngB);
              if (latVal >= sLatB && latVal <= nLatB && lngVal >= wLngB && lngVal <= eLngB && spanM <= 300) {
                enclosingAreaList.push({ name: nomName, dist: spanM, tier: 'enclosing_area' });
              }
            }
          }
        }

        if (pho && Array.isArray(pho.features)) {
          var phoAllowed = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'craft', 'healthcare', 'historic', 'club', 'building', 'railway', 'public_transport'];
          pho.features.forEach(function(feat) {
            var props = feat && feat.properties ? feat.properties : {};
            var geom = feat && feat.geometry && Array.isArray(feat.geometry.coordinates) ? feat.geometry.coordinates : null;
            var pName = String(props.name || '').trim();
            var pKey = String(props.osm_key || '').toLowerCase();
            var pVal = String(props.osm_value || '').toLowerCase();
            if (!geom || !pName || phoAllowed.indexOf(pKey) === -1) return;
            var pDist = haversineMeters(latVal, lngVal, geom[1], geom[0]);
            if (pDist <= 65) {
              pushCandidate(pName, pVal + ' ' + pKey, pDist);
            }
          });
        }

        var winner = pickBestCandidate(marketMallList, 45);
        if (!winner) winner = pickBestCandidate(majorVenueList, 40);
        if (!winner) winner = pickBestCandidate(shopList, 12);
        if (!winner) winner = pickBestCandidate(buildingList, 28);
        if (!winner) winner = pickBestCandidate(enclosingAreaList, 300);

        var adminParts = [];
        if (nom && nom.address) {
          var na = nom.address;
          var roadPart = String(na.road || na.residential || na.pedestrian || '').trim();
          var subPart = String(na.suburb || na.tambon || na.quarter || na.village || na.hamlet || na.neighbourhood || na.town || '').trim();
          var distPart = String(na.city_district || na.district || na.county || na.municipality || na.city || '').trim();
          var provPart = String(na.state || na.province || '').trim();
          var rawAdmin = [roadPart, subPart, distPart, provPart];
          var seenNorm = {};
          for (var ai = 0; ai < rawAdmin.length; ai++) {
            var ap = rawAdmin[ai];
            if (!ap) continue;
            var normAp = ap.toLowerCase().replace(/^(ตำบล|ต\.|แขวง|อำเภอ|อ\.|เขต|จังหวัด|จ\.)\s*/g, '').trim();
            if (!normAp || normAp === 'thailand' || normAp === 'ประเทศไทย' || seenNorm[normAp]) continue;
            seenNorm[normAp] = true;
            adminParts.push(ap);
          }
        }
        var adminAddrText = adminParts.join(', ');

        if (winner && winner.name) {
          var combinedFull = adminAddrText
            ? (adminAddrText.indexOf(winner.name) !== -1 ? adminAddrText : (winner.name + ', ' + adminAddrText))
            : winner.name;
          cb(winner.name, combinedFull);
          return;
        }

        if (adminAddrText) {
          cb(adminAddrText, adminAddrText);
          return;
        }

        cb(cleanCoords, '');
      }).catch(function() {
        cb(cleanCoords, '');
      });
    }

    function sendDumriMapMsg(payload) {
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

    function drawRouteAndUpdateDistance(onDone) {
      if (!hasShop) {
        if (onDone) onDone(null);
        return;
      }
      var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' +
        shopPos[1] + ',' + shopPos[0] + ';' + customerPos[1] + ',' + customerPos[0] +
        '?overview=full&geometries=geojson&alternatives=true';

      fetch(osrmUrl)
        .then(function(r) { return r.json(); })
        .then(function(data) {
          routeGroup.clearLayers();
          var pts = [shopPos, customerPos];
          if (data && data.routes && data.routes.length > 0) {
            var shortest = data.routes[0];
            for (var i = 1; i < data.routes.length; i++) {
              if (data.routes[i].distance < shortest.distance) {
                shortest = data.routes[i];
              }
            }
            latestRoadKm = Math.max(0.3, Number((shortest.distance / 1000).toFixed(1)));
            pts = shortest.geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
          }
          L.polyline(pts, { color: '#B45309', weight: 7, opacity: 0.85, lineCap: 'round', lineJoin: 'round' }).addTo(routeGroup);
          L.polyline(pts, { color: '#FACC15', weight: 4.5, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(routeGroup);
          if (onDone) onDone(latestRoadKm);
        })
        .catch(function() {
          routeGroup.clearLayers();
          L.polyline([shopPos, customerPos], { color: '#B45309', weight: 6, opacity: 0.8, dashArray: '6 6' }).addTo(routeGroup);
          if (onDone) onDone(latestRoadKm);
        });
    }

    function moveCustomerPinTo(latVal, lngVal, panMap, skipNotify, customLabel, fromGpsRecenter, gpsAcc) {
      var seq = ++customerReqSeq;
      var seqIsGps = Boolean(fromGpsRecenter);
      var rLat = Number(Number(latVal).toFixed(6));
      var rLng = Number(Number(lngVal).toFixed(6));
      customerPos = [rLat, rLng];
      customerMarker.setLatLng(customerPos);
      if (panMap) {
        map.panTo(customerPos, { animate: true });
      }

      if (!skipNotify && !seqIsGps) {
        isPinLocked = false;
      }

      var immediateLabel = customLabel || (rLat.toFixed(5) + ', ' + rLng.toFixed(5));
      currentLabel = immediateLabel;
      refreshCustomerMarkerIcon();

      // Emit IMMEDIATELY so React locks onto the exact pin with 0ms delay!
      if (!skipNotify) {
        sendDumriMapMsg({
          type: 'DUMRI_CUSTOMER_PIN_CHANGE',
          instanceId: instanceId,
          lat: rLat,
          lng: rLng,
          addressText: immediateLabel,
          isGpsRecenter: seqIsGps,
          gpsAccuracy: typeof gpsAcc === 'number' ? Math.round(gpsAcc) : null
        });
      }

      drawRouteAndUpdateDistance(function(roadKm) {
        if (seq !== customerReqSeq) return;
        if (!skipNotify && typeof roadKm === 'number') {
          sendDumriMapMsg({
            type: 'DUMRI_CUSTOMER_PIN_CHANGE',
            instanceId: instanceId,
            lat: rLat,
            lng: rLng,
            addressText: currentLabel,
            roadDistanceKm: roadKm,
            isGpsRecenter: seqIsGps,
            gpsAccuracy: typeof gpsAcc === 'number' ? Math.round(gpsAcc) : null
          });
        }
      });

      if (!customLabel) {
        reverseGeocode(rLat, rLng, function(addrText, fullAddrText) {
          if (seq !== customerReqSeq) return;
          currentLabel = addrText;
          currentFullAddr = fullAddrText || addrText;
          refreshCustomerMarkerIcon();
          if (!skipNotify) {
            sendDumriMapMsg({
              type: 'DUMRI_CUSTOMER_PIN_CHANGE',
              instanceId: instanceId,
              lat: rLat,
              lng: rLng,
              addressText: addrText,
              fullAddressText: currentFullAddr,
              roadDistanceKm: latestRoadKm,
              isGpsRecenter: seqIsGps,
              gpsAccuracy: typeof gpsAcc === 'number' ? Math.round(gpsAcc) : null
            });
          }
        });
      }
    }

    function moveShopPinTo(latVal, lngVal, panMap, skipNotify, customTitle) {
      if (!hasShop || !shopMarker) return;
      var seq = ++shopReqSeq;
      var rLat = Number(Number(latVal).toFixed(6));
      var rLng = Number(Number(lngVal).toFixed(6));
      shopPos = [rLat, rLng];
      shopMarker.setLatLng(shopPos);
      if (panMap) {
        map.panTo(shopPos, { animate: true });
      }

      var immediateTitle = customTitle || (rLat.toFixed(5) + ', ' + rLng.toFixed(5));
      shopTitle = immediateTitle;
      shopMarker.setIcon(L.divIcon({
        className: '',
        html: buildShopHtml(shopTitle),
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      }));

      if (!skipNotify) {
        sendDumriMapMsg({
          type: 'DUMRI_SHOP_PIN_CHANGE',
          instanceId: instanceId,
          lat: rLat,
          lng: rLng,
          addressText: immediateTitle
        });
      }

      drawRouteAndUpdateDistance(function(roadKm) {
        if (seq !== shopReqSeq) return;
        if (!skipNotify && typeof roadKm === 'number') {
          sendDumriMapMsg({
            type: 'DUMRI_SHOP_PIN_CHANGE',
            instanceId: instanceId,
            lat: rLat,
            lng: rLng,
            addressText: shopTitle,
            roadDistanceKm: roadKm
          });
        }
      });

      if (!customTitle) {
        reverseGeocode(rLat, rLng, function(addrText, fullAddrText) {
          if (seq !== shopReqSeq) return;
          shopTitle = addrText;
          shopFullAddr = fullAddrText || addrText;
          shopMarker.setIcon(L.divIcon({
            className: '',
            html: buildShopHtml(shopTitle),
            iconSize: [0, 0],
            iconAnchor: [0, 0]
          }));
          if (!skipNotify) {
            sendDumriMapMsg({
              type: 'DUMRI_SHOP_PIN_CHANGE',
              instanceId: instanceId,
              lat: rLat,
              lng: rLng,
              addressText: addrText,
              fullAddressText: shopFullAddr,
              roadDistanceKm: latestRoadKm
            });
          }
        });
      }
    }

    customerMarker.on('dragend', function(e) {
      var p = e.target.getLatLng();
      moveCustomerPinTo(p.lat, p.lng, true, false, null, false, null);
    });

    map.on('click', function(e) {
      if (activeTarget === 'shop') {
        ensureShopMarker(e.latlng.lat, e.latlng.lng, shopTitle);
        moveShopPinTo(e.latlng.lat, e.latlng.lng, true, false);
      } else {
        moveCustomerPinTo(e.latlng.lat, e.latlng.lng, true, false, null, false, null);
      }
    });

    function lockLiveGps() {
      if (!navigator.geolocation) return;
      var applyPos = function(pos) {
        var gLat = pos.coords.latitude;
        var gLng = pos.coords.longitude;
        var gAcc = pos.coords.accuracy;
        map.setView([gLat, gLng], Math.max(map.getZoom(), 17));
        offsetPinCamera();
        if (activeTarget === 'shop') {
          ensureShopMarker(gLat, gLng, shopTitle);
          moveShopPinTo(gLat, gLng, false, false);
        } else {
          isPinLocked = false;
          moveCustomerPinTo(gLat, gLng, false, false, null, true, gAcc);
        }
      };
      navigator.geolocation.getCurrentPosition(
        applyPos,
        function() {
          navigator.geolocation.getCurrentPosition(applyPos, function() {}, {
            enableHighAccuracy: false,
            timeout: 8000,
            maximumAge: 30000
          });
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    }

    document.getElementById('recenterBtn').addEventListener('click', function(ev) {
      ev.stopPropagation();
      // Delegate to React parent if available so global GPS refresh & state stay 100% in sync
      sendDumriMapMsg({
        type: 'DUMRI_REQUEST_GPS_REFRESH',
        instanceId: instanceId
      });
    });

    document.getElementById('layerToggleBtn').addEventListener('click', function(ev) {
      ev.stopPropagation();
      isSatellite = !isSatellite;
      var btn = document.getElementById('layerToggleBtn');
      if (isSatellite) {
        map.removeLayer(roadLayer);
        satelliteLayer.addTo(map);
        btn.textContent = '🗺️ แผนที่ถนน';
        btn.classList.add('active');
      } else {
        map.removeLayer(satelliteLayer);
        roadLayer.addTo(map);
        btn.textContent = '🛰️ ดาวเทียม';
        btn.classList.remove('active');
      }
    });

    document.getElementById('zoomInBtn').addEventListener('click', function(ev) {
      ev.stopPropagation();
      map.zoomIn();
    });

    document.getElementById('zoomOutBtn').addEventListener('click', function(ev) {
      ev.stopPropagation();
      map.zoomOut();
    });

    // Listen for React updates smoothly WITHOUT reloading iframe or resetting pins
    function handleIncomingMsg(ev) {
      var data = ev.data;
      if (!data) return;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch(e) { return; }
      }
      if (!data || typeof data !== 'object') return;

      if (data.type === 'DUMRI_SET_ACTIVE_TARGET') {
        activeTarget = data.target === 'shop' ? 'shop' : 'customer';
        updateHintUI();
        if (!data.skipPan) {
          if (activeTarget === 'shop' && hasShop && shopMarker) {
            map.panTo(shopPos, { animate: true });
          } else {
            map.panTo(customerPos, { animate: true });
          }
        }
      } else if (data.type === 'DUMRI_SET_LOCK_STATE') {
        isPinLocked = Boolean(data.isLocked);
        refreshCustomerMarkerIcon();
      } else if (data.type === 'DUMRI_SET_PIN_LOCATION') {
        var nLat = Number(data.lat);
        var nLng = Number(data.lng);
        if (!isNaN(nLat) && !isNaN(nLng)) {
          var dist = Math.hypot(customerPos[0] - nLat, customerPos[1] - nLng);
          if (data.forcePan || dist > 0.000005) {
            moveCustomerPinTo(nLat, nLng, !data.skipPan, true, data.addressLabel, false, null);
          }
        }
      } else if (data.type === 'DUMRI_SET_SHOP_LOCATION') {
        var sLat = Number(data.lat);
        var sLng = Number(data.lng);
        if (!isNaN(sLat) && !isNaN(sLng)) {
          var wasMissing = !shopMarker;
          ensureShopMarker(sLat, sLng, data.shopName);
          var sDist = Math.hypot(shopPos[0] - sLat, shopPos[1] - sLng);
          if (wasMissing || sDist > 0.000005) {
            moveShopPinTo(sLat, sLng, !data.skipPan, true, data.shopName);
          }
        }
      } else if (data.type === 'DUMRI_CLEAR_SHOP_LOCATION') {
        hasShop = false;
        latestRoadKm = null;
        if (shopMarker) {
          map.removeLayer(shopMarker);
          shopMarker = null;
        }
        routeGroup.clearLayers();
      } else if (data.type === 'DUMRI_SET_SHOP_LABEL' && hasShop && shopMarker && data.shopName) {
        shopTitle = String(data.shopName);
        shopMarker.setIcon(L.divIcon({
          className: '',
          html: buildShopHtml(shopTitle),
          iconSize: [0, 0],
          iconAnchor: [0, 0]
        }));
      } else if (data.type === 'DUMRI_FORCE_GPS_RECENTER') {
        lockLiveGps();
      }
    }

    window.addEventListener('message', handleIncomingMsg);
    document.addEventListener('message', handleIncomingMsg);

    updateHintUI();
    drawRouteAndUpdateDistance(null);
    sendDumriMapMsg({ type: 'DUMRI_MAP_READY', instanceId: instanceId });
  </script>
</body>
</html>`;
  }, [instanceId, hasShop, 'v4-strict-poi-radius']);

  const effectiveAccuracy = gpsAccuracy ?? liveIframeAccuracy;
  const activeDraft = activePinTarget === 'shop' ? draftShopPin : draftCustomerPin;
  const displayLat =
    activePinTarget === 'shop'
      ? (draftShopPin?.lat ?? shopLat ?? lat)
      : (draftCustomerPin?.lat ?? lat);
  const displayLng =
    activePinTarget === 'shop'
      ? (draftShopPin?.lng ?? shopLng ?? lng)
      : (draftCustomerPin?.lng ?? lng);
  const displayAddr =
    activePinTarget === 'shop'
      ? (draftShopPin?.addressText ?? shopName)
      : (draftCustomerPin?.addressText ?? addressLabel);

  const handlePressConfirm = () => {
    const confirmedLat = roundCoord(displayLat);
    const confirmedLng = roundCoord(displayLng);
    const confirmedAddr = displayAddr || `${confirmedLat.toFixed(6)}, ${confirmedLng.toFixed(6)}`;
    const confirmedFullAddr =
      activePinTarget === 'shop'
        ? (draftShopPin?.fullAddressText || confirmedAddr)
        : (draftCustomerPin?.fullAddressText || confirmedAddr);

    if (activePinTarget === 'shop') {
      setDraftShopPin(null);
      userMovedShopPinRef.current = false;
    } else {
      setDraftCustomerPin(null);
      userMovedCustomerPinRef.current = false;
    }

    postToMap({ type: 'DUMRI_SET_LOCK_STATE', isLocked: true });
    onConfirmPin?.({
      lat: confirmedLat,
      lng: confirmedLng,
      addressText: confirmedAddr,
      fullAddressText: confirmedFullAddr,
      target: activePinTarget,
    });
  };

  const handlePressRefreshGps = () => {
    userMovedCustomerPinRef.current = false;
    userMovedShopPinRef.current = false;
    setDraftCustomerPin(null);
    setDraftShopPin(null);
    if (onRequestGpsRefresh) {
      onRequestGpsRefresh();
    } else {
      postToMap({ type: 'DUMRI_FORCE_GPS_RECENTER' });
    }
  };

  const showCoarseAccuracyWarning =
    !isPinConfirmed &&
    !activeDraft &&
    typeof effectiveAccuracy === 'number' &&
    effectiveAccuracy > 150;

  return (
    <View style={styles.outerWrap}>
      <View style={[styles.container, { height }]}>
        <DumriMapWebView
          key={`${instanceId}-v4-strict-poi-radius`}
          ref={webViewRef}
          html={mapHtml}
          title={`Google Maps Customer Pin Picker ${instanceId}`}
          onMessage={handleMapData}
          style={{ width: '100%', height: '100%' }}
        />
      </View>

      {showConfirmBar && (
        <View style={styles.confirmBarCard}>
          <View style={styles.statusRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text
                style={[
                  styles.statusBadgeText,
                  activeDraft
                    ? styles.statusDraft
                    : isPinConfirmed
                    ? styles.statusLocked
                    : styles.statusGps,
                ]}
              >
                {activeDraft
                  ? '📍 เลื่อนหมุดแล้ว — กดยืนยันเพื่อล็อกพิกัดนี้เป็นหลัก'
                  : isPinConfirmed
                  ? '🔒 ยึดหมุดที่ยืนยันแล้ว (ไม่ดีดกลับจนกว่าจะรีเฟรชเอง)'
                  : `📡 ตำแหน่ง GPS เครื่องปัจจุบัน${
                      typeof effectiveAccuracy === 'number' ? ` (±${effectiveAccuracy} ม.)` : ''
                    }`}
              </Text>
              <Text style={styles.coordReadoutText} numberOfLines={1}>
                {displayLat.toFixed(6)}, {displayLng.toFixed(6)} • {displayAddr}
              </Text>
            </View>
          </View>

          {showCoarseAccuracyWarning && (
            <View style={styles.accuracyWarnBox}>
              <Text style={styles.accuracyWarnText}>
                ⚠️ สัญญาณ GPS อุปกรณ์คลาดเคลื่อนราว ±{effectiveAccuracy} ม. แนะนำสลับโหมด "🛰️ ดาวเทียม" แล้วแตะ/ลากปลายหมุดตรงจุดจริง จากนั้นกดยืนยันหมุด
              </Text>
            </View>
          )}

          <View style={styles.actionsRow}>
            {onConfirmPin && (
              <TouchableOpacity
                style={[
                  styles.confirmPinBtn,
                  activeDraft ? styles.confirmPinBtnHighlight : isPinConfirmed ? styles.confirmPinBtnLocked : styles.confirmPinBtnDefault,
                ]}
                onPress={handlePressConfirm}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.confirmPinBtnText,
                    isPinConfirmed && !activeDraft && { color: '#166534' },
                  ]}
                >
                  {activeDraft
                    ? `✅ ${confirmButtonLabel}`
                    : isPinConfirmed
                    ? '🔒 ยืนยันหมุดนี้เป็นหลักแล้ว'
                    : `📍 ${confirmButtonLabel}`}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.refreshGpsBtn}
              onPress={handlePressRefreshGps}
              disabled={isRefreshingGps}
              activeOpacity={0.8}
            >
              {isRefreshingGps ? (
                <ActivityIndicator size="small" color="#111827" />
              ) : (
                <Text style={styles.refreshGpsBtnText}>🔄 {refreshGpsLabel}</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    width: '100%',
  },
  container: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#FDE047',
    backgroundColor: '#E5E7EB',
  },
  confirmBarCard: {
    marginTop: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusBadgeText: {
    fontSize: 11.5,
    ...makeFontStyle('800'),
  },
  statusDraft: {
    color: '#B45309',
  },
  statusLocked: {
    color: '#15803D',
  },
  statusGps: {
    color: '#1D4ED8',
  },
  coordReadoutText: {
    fontSize: 11,
    color: '#4B5563',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  accuracyWarnBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  accuracyWarnText: {
    fontSize: 11,
    color: '#B91C1C',
    lineHeight: 16,
    ...makeFontStyle('600'),
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  confirmPinBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmPinBtnHighlight: {
    backgroundColor: '#FACC15',
    borderWidth: 1.5,
    borderColor: '#CA8A04',
  },
  confirmPinBtnDefault: {
    backgroundColor: '#FEF08A',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  confirmPinBtnLocked: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  confirmPinBtnText: {
    fontSize: 12,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  refreshGpsBtn: {
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshGpsBtnText: {
    fontSize: 11.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
});
