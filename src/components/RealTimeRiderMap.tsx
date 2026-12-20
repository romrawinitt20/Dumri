import React, { useEffect, useState, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { supabase } from '../lib/supabase';
import { FleetService } from '../services/fleetService';
import { calculateDistanceKm, LAUNCH_HUB_COORDINATES } from '../utils/pricing';
import { makeFontStyle } from '../theme/typography';
import { showAlert } from '../utils/alert';
import { DumriMapWebView } from './DumriMapWebView';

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
  onProgressChange?: (
    progress: number,
    remainingKm: number,
    remainingMin: number,
    phase: 'to_pickup' | 'to_dropoff' | 'arrived'
  ) => void;
}

export function RealTimeRiderMap({
  orderId,
  status,
  vehicleType = 'bike',
  riderId,
  isRideOrder = false,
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
  onProgressChange,
}: RealTimeRiderMapProps) {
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
  const mapWebViewRef = useRef<any>(null);
  const lastBroadcastAtRef = useRef<number>(0);
  const initialRiderPosRef = useRef<{ lat: number; lng: number; heading: number }>({
    lat: toValidCoord(pickupLat) ?? toValidCoord(shopLat) ?? LAUNCH_HUB_COORDINATES.siThat.lat,
    lng: toValidCoord(pickupLng) ?? toValidCoord(shopLng) ?? LAUNCH_HUB_COORDINATES.siThat.lng,
    heading: 0,
  });

  // 1. Determine active phase based on status and order type
  const activePhase: 'to_pickup' | 'to_dropoff' | 'arrived' = useMemo(() => {
    if (status === 'delivered') return 'arrived';
    if (status === 'delivering' || status === 'picked_up') return 'to_dropoff';
    return 'to_pickup';
  }, [status]);

  // 2. Smooth 0-DB-write Supabase Realtime Broadcast receiver (updates marker via postMessage, zero WebView reload!)
  useEffect(() => {
    const validOrderId = Number(orderId || 0);
    if (!Number.isFinite(validOrderId) || validOrderId <= 0) return;

    const channel = supabase
      .channel(`order_track_${validOrderId}`)
      .on('broadcast', { event: 'rider_pos' }, (msg: any) => {
        const p = msg?.payload || msg;
        const lat = toValidCoord(p?.lat);
        const lng = toValidCoord(p?.lng);
        if (lat === null || lng === null) return;
        const heading =
          typeof p?.heading === 'number' && Number.isFinite(p.heading) ? p.heading : 0;
        const accuracy =
          typeof p?.accuracy === 'number' && Number.isFinite(p.accuracy) ? p.accuracy : null;
        lastBroadcastAtRef.current = Date.now();
        initialRiderPosRef.current = { lat, lng, heading };
        setDeviceGps({ lat, lng, heading, accuracy });
        try {
          mapWebViewRef.current?.postMessage({
            type: 'UPDATE_RIDER_POS',
            lat,
            lng,
            heading,
          });
        } catch {}
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [orderId]);

  // 2b. Fallback poll from FleetService when no fresh broadcast arrived within 8s
  useEffect(() => {
    let active = true;
    const pollRiderCoords = async () => {
      if (Date.now() - lastBroadcastAtRef.current < 8000) return;
      try {
        const list = await FleetService.getOnlineRiders();
        if (!active || list.length === 0) return;
        const targetRiderId = Number(riderId);
        const matched =
          Number.isFinite(targetRiderId) && targetRiderId > 0
            ? list.find(
                (r) =>
                  Number(r.id) === targetRiderId &&
                  Number.isFinite(r.lat) &&
                  Number.isFinite(r.lng)
              )
            : list.find((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
        if (matched) {
          initialRiderPosRef.current = {
            lat: matched.lat,
            lng: matched.lng,
            heading: initialRiderPosRef.current.heading,
          };
          setDeviceGps((prev) => ({
            ...prev,
            lat: matched.lat,
            lng: matched.lng,
          }));
          try {
            mapWebViewRef.current?.postMessage({
              type: 'UPDATE_RIDER_POS',
              lat: matched.lat,
              lng: matched.lng,
              heading: initialRiderPosRef.current.heading,
            });
          } catch {}
        }
      } catch {}
    };

    pollRiderCoords();
    const timer = setInterval(pollRiderCoords, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [riderId]);

  // 3. Resolve active origin and target coordinates dynamically (Launch hub map-center fallback: อ.ศรีธาตุ)
  const resolvedPickupLat = toValidCoord(pickupLat) ?? toValidCoord(shopLat) ?? LAUNCH_HUB_COORDINATES.siThat.lat;
  const resolvedPickupLng = toValidCoord(pickupLng) ?? toValidCoord(shopLng) ?? LAUNCH_HUB_COORDINATES.siThat.lng;
  const resolvedDropLat = toValidCoord(dropLat) ?? toValidCoord(destLat) ?? resolvedPickupLat;
  const resolvedDropLng = toValidCoord(dropLng) ?? toValidCoord(destLng) ?? resolvedPickupLng;

  const targetCoords = useMemo(() => {
    if (activePhase === 'to_pickup') {
      return {
        lat: resolvedPickupLat,
        lng: resolvedPickupLng,
        label: isRideOrder ? 'จุดรับคุณ (รอขึ้นรถ)' : 'ร้านอาหาร',
      };
    }
    return {
      lat: resolvedDropLat,
      lng: resolvedDropLng,
      label: isRideOrder ? 'จุดหมายปลายทาง' : 'ที่อยู่จัดส่ง',
    };
  }, [activePhase, resolvedPickupLat, resolvedPickupLng, resolvedDropLat, resolvedDropLng, isRideOrder]);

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

  // 5. Generate high-fidelity Interactive Google Maps HTML with dynamic Grab-style 2-phase UI
  const googleMapHtml = useMemo(() => {
    const isCar = vehicleType === 'car';
    const safePickupText = (pickupAddress || 'จุดรับผู้โดยสาร').replace(/'/g, "\\'");
    const safeDropText = (dropAddress || 'จุดหมายปลายทาง').replace(/'/g, "\\'");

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
      position: absolute; top: 12px; left: 50%; transform: translateX(-50%);
      z-index: 999;
      background: rgba(17, 24, 39, 0.92);
      backdrop-filter: blur(8px);
      padding: 7px 16px; border-radius: 20px;
      display: flex; align-items: center; gap: 8px;
      box-shadow: 0 4px 14px rgba(0,0,0,0.25);
      border: 1px solid rgba(250, 204, 21, 0.4);
      color: #FFFFFF; font-size: 11.5px; font-weight: 800;
      white-space: nowrap; pointer-events: none;
    }
    .phase-indicator-dot {
      width: 8px; height: 8px; border-radius: 4px;
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <div class="map-top-banner">
    <div class="phase-indicator-dot" style="background: ${
      activePhase === 'to_pickup' ? '#3B82F6' : activePhase === 'to_dropoff' ? '#FACC15' : '#22C55E'
    };"></div>
    <span>${
      activePhase === 'to_pickup'
        ? (isRideOrder ? '🛵 คนขับกำลังเดินทางมารับคุณ (ช่วงที่ 1/2)' : '🛵 ไรเดอร์กำลังไปรับอาหารที่ร้าน')
        : activePhase === 'to_dropoff'
        ? (isRideOrder ? '🚗 ขึ้นรถแล้ว • กำลังมุ่งหน้าสู่ปลายทาง (ช่วงที่ 2/2)' : '🚀 กำลังนำส่งอาหารให้คุณ')
        : '🏁 เดินทางถึงจุดหมายเรียบร้อยแล้ว'
    }</span>
  </div>

  <script>
    var realRider = [${initialRiderPosRef.current.lat}, ${initialRiderPosRef.current.lng}];
    var pickupPoint = [${resolvedPickupLat}, ${resolvedPickupLng}];
    var dropPoint = [${resolvedDropLat}, ${resolvedDropLng}];
    var activePhase = '${activePhase}';
    var isRide = ${isRideOrder ? 'true' : 'false'};
    var isCarMode = ${isCar ? 'true' : 'false'};

    var activeTarget = activePhase === 'to_pickup' ? pickupPoint : dropPoint;

    var map = L.map('map', { zoomControl: false }).setView(realRider, 16);

    // Genuine Google Maps Roadmap Tile Layer
    L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps'
    }).addTo(map);

    var routeLayer = L.layerGroup().addTo(map);
    var targetMarkerLayer = L.layerGroup().addTo(map);

    function renderTargetMarkers() {
      targetMarkerLayer.clearLayers();

      if (activePhase === 'to_pickup') {
        // Phase 1: Show Pickup Pin (Clean pin without text badge)
        var pickupHtml = '<div class="pickup-pin-wrap">' +
          '<div class="pickup-core">' +
            (isRide ? '👤' : '🏪') +
            '<div class="pickup-pulse"></div>' +
          '</div>' +
        '</div>';

        L.marker(pickupPoint, {
          icon: L.divIcon({
            className: '',
            html: pickupHtml,
            iconSize: [40, 60],
            iconAnchor: [20, 60]
          })
        }).addTo(targetMarkerLayer);

      } else {
        // Phase 2: Show Destination Pin (Clean pin without text badge)
        var dropHtml = '<div class="drop-pin-wrap">' +
          '<div class="drop-core">' +
            '🏠' +
            '<div class="drop-pulse"></div>' +
          '</div>' +
        '</div>';

        L.marker(dropPoint, {
          icon: L.divIcon({
            className: '',
            html: dropHtml,
            iconSize: [42, 62],
            iconAnchor: [21, 62]
          })
        }).addTo(targetMarkerLayer);

        // Also add small subtle indicator at boarded pickup point
        var boardedHtml = '<div class="boarded-pin-wrap">' +
          '<div class="boarded-core">📍</div>' +
        '</div>';

        L.marker(pickupPoint, {
          icon: L.divIcon({
            className: '',
            html: boardedHtml,
            iconSize: [30, 40],
            iconAnchor: [15, 40]
          })
        }).addTo(targetMarkerLayer);
      }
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
      zIndexOffset: 1000
    }).addTo(map);

    function drawShortestRoad() {
      var destCoords = activePhase === 'to_pickup' ? pickupPoint : dropPoint;
      var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' +
        realRider[1] + ',' + realRider[0] + ';' + destCoords[1] + ',' + destCoords[0] +
        '?overview=full&geometries=geojson&alternatives=true';

      fetch(osrmUrl)
        .then(function(r) { return r.json(); })
        .then(function(data) {
          routeLayer.clearLayers();
          var roadWaypoints = [realRider, destCoords];
          if (data && data.routes && data.routes.length > 0) {
            var shortest = data.routes[0];
            for (var i = 1; i < data.routes.length; i++) {
              if (data.routes[i].distance < shortest.distance) {
                shortest = data.routes[i];
              }
            }
            roadWaypoints = shortest.geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
          }
          L.polyline(roadWaypoints, { color: '#B45309', weight: 9, opacity: 0.85, lineCap: 'round', lineJoin: 'round' }).addTo(routeLayer);
          L.polyline(roadWaypoints, { color: '#FACC15', weight: 5.5, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(routeLayer);
          try { map.fitBounds(roadWaypoints, { padding: [55, 55], maxZoom: 16 }); } catch(e) {}
        })
        .catch(function() {
          routeLayer.clearLayers();
          var fallback = [realRider, destCoords];
          L.polyline(fallback, { color: '#FACC15', weight: 5, opacity: 0.9 }).addTo(routeLayer);
          try { map.fitBounds(fallback, { padding: [55, 55], maxZoom: 16 }); } catch(e) {}
        });
    }

    drawShortestRoad();

    // Smooth 60fps marker interpolation & heading rotation from Supabase Realtime Broadcast
    var liveAnimFrame = null;
    function smoothMoveRider(nextLat, nextLng, nextHeading) {
      if (liveAnimFrame) {
        cancelAnimationFrame(liveAnimFrame);
        liveAnimFrame = null;
      }
      var cur = riderMarker.getLatLng();
      var startLat = cur.lat;
      var startLng = cur.lng;
      var angle = (typeof nextHeading === 'number' && !isNaN(nextHeading)) ? Math.round(nextHeading) : 0;
      var rotator = document.querySelector('.topdown-rotator');
      if (rotator && typeof nextHeading === 'number' && !isNaN(nextHeading)) {
        rotator.style.transform = 'rotate(' + angle + 'deg)';
      }
      var dLat = nextLat - startLat;
      var dLng = nextLng - startLng;
      if (Math.abs(dLat) < 0.000002 && Math.abs(dLng) < 0.000002) {
        return;
      }
      if (Math.abs(dLat) > 0.05 || Math.abs(dLng) > 0.05 || typeof requestAnimationFrame !== 'function') {
        riderMarker.setLatLng([nextLat, nextLng]);
        realRider = [nextLat, nextLng];
        return;
      }
      var t0 = Date.now();
      var dur = 600;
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
        }
      }
      liveAnimFrame = requestAnimationFrame(frame);
    }

    window.addEventListener('message', function(e) {
      var msg = e && e.data;
      if (!msg) return;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch (err) { return; }
      }
      if (msg && msg.type === 'UPDATE_RIDER_POS' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
        smoothMoveRider(msg.lat, msg.lng, msg.heading);
      }
    });

    // Map automatically fits bounds to rider and destination
  </script>
</body>
</html>`;
  }, [
    activePhase,
    isRideOrder,
    resolvedPickupLat,
    resolvedPickupLng,
    resolvedDropLat,
    resolvedDropLng,
    pickupAddress,
    dropAddress,
    vehicleType,
  ]);

  return (
    <View style={styles.mapContainer}>
      <DumriMapWebView
        ref={mapWebViewRef}
        title="Google Maps Real Device GPS Rider"
        html={googleMapHtml}
        style={{ width: '100%', height: '100%' }}
      />

      {/* Floating GPS Info Badge */}
      <TouchableOpacity
        style={styles.liveGpsPill}
        activeOpacity={0.85}
        onPress={() => {
          showAlert(
            'พิกัด GPS สดจากระบบ',
            `ละติจูด: ${deviceGps.lat.toFixed(6)}\nลองจิจูด: ${deviceGps.lng.toFixed(6)}${
              deviceGps.accuracy ? `\nความแม่นยำ: ±${deviceGps.accuracy} เมตร` : ''
            }`
          );
        }}
      >
        <View style={styles.livePulseDot} />
        <Text style={styles.liveGpsText}>
          GPS เครื่องจริง: {deviceGps.lat.toFixed(5)}, {deviceGps.lng.toFixed(5)}
          {deviceGps.accuracy ? ` (±${deviceGps.accuracy}m)` : ''}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  mapContainer: {
    height: 315,
    backgroundColor: '#ECEFF4',
    position: 'relative',
    overflow: 'hidden',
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
});
