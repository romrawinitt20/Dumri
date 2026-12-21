import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import * as Location from 'expo-location';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export interface LiveNavigationGpsState {
  coords: { lat: number; lng: number } | null;
  speedKmh: number | null;
  heading: number | null;
  accuracy: number | null;
  hasLiveFix: boolean;
  isMockLocation: boolean;
  lastFixAt: number | null;
}

const BROADCAST_THROTTLE_MS = 1500;
const STATIONARY_HEARTBEAT_MS = 5000;
const DB_CHECKPOINT_MIN_INTERVAL_MS = 12_000;
const DB_CHECKPOINT_MAX_INTERVAL_MS = 30_000;
const DB_CHECKPOINT_MIN_MOVE_M = 25;
const MAX_ACCEPTED_ACCURACY_M = 60;

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLon = toRad(lng2 - lng1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/**
 * Play-Store-safe Foreground-only 1-second High-Accuracy GPS stream for active rider navigation
 * & ultra-smooth customer live tracking (zero Google API cost).
 *
 * - Runs ONLY while `enabled` is true AND app is in foreground (`AppState === 'active'`).
 * - Broadcasts live telemetry over Supabase Realtime Broadcast (`order_track_${oid}`) for ALL active orders
 *   every 1.5s + replies instantaneously to customer `request_pos` handshakes + 5s stationary heartbeat.
 * - Persists a throttled order-scoped checkpoint row to `rider_locations` (every >=12s & >=25m moved, or 30s)
 *   so customers can always read the true last rider position via RLS even if WebSocket/external Maps intervenes.
 */
export function useRiderLiveNavigationGps(params: {
  enabled: boolean;
  orderId?: number | null;
  orderIds?: number[];
  riderId?: number | null;
}): LiveNavigationGpsState {
  const { enabled, orderId, orderIds, riderId } = params;
  const [state, setState] = useState<LiveNavigationGpsState>({
    coords: null,
    speedKmh: null,
    heading: null,
    accuracy: null,
    hasLiveFix: false,
    isMockLocation: false,
    lastFixAt: null,
  });

  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus) || 'active'
  );

  // Deduplicate active order IDs into a stable sorted key
  const activeOrderIdsKey = useMemo(() => {
    const idSet = new Set<number>();
    const single = Number(orderId || 0);
    if (Number.isInteger(single) && single > 0) idSet.add(single);
    if (Array.isArray(orderIds)) {
      for (const raw of orderIds) {
        const n = Number(raw || 0);
        if (Number.isInteger(n) && n > 0) idSet.add(n);
      }
    }
    return Array.from(idSet)
      .sort((a, b) => a - b)
      .join(',');
  }, [orderId, orderIds]);

  const activeOrderIds = useMemo(
    () =>
      activeOrderIdsKey
        ? activeOrderIdsKey
            .split(',')
            .map((s) => Number(s))
            .filter((n) => Number.isInteger(n) && n > 0)
        : [],
    [activeOrderIdsKey]
  );

  const channelsMapRef = useRef<Map<number, RealtimeChannel>>(new Map());
  const activeOrderIdsRef = useRef<number[]>(activeOrderIds);
  activeOrderIdsRef.current = activeOrderIds;

  const hasGoodFixRef = useRef(false);
  const lastBroadcastAtRef = useRef(0);
  const lastDbWriteRef = useRef<{ ts: number; lat: number; lng: number; ordersKey: string } | null>(
    null
  );
  const lastValidFixRef = useRef<{
    lat: number;
    lng: number;
    heading: number | null;
    speedKmh: number | null;
    accuracy: number | null;
    ts: number;
  } | null>(null);
  const lastHeadingRef = useRef<number | null>(null);
  const riderIdRef = useRef<number>(Number(riderId || 0));
  riderIdRef.current = Number(riderId || 0);

  const broadcastFixToChannel = (ch: RealtimeChannel, fix: NonNullable<typeof lastValidFixRef.current>) => {
    void ch
      .send({
        type: 'broadcast',
        event: 'rider_pos',
        payload: {
          rider_id: riderIdRef.current,
          lat: fix.lat,
          lng: fix.lng,
          heading: fix.heading,
          speedKmh: fix.speedKmh,
          accuracy: fix.accuracy,
          ts: Date.now(),
        },
      })
      .catch(() => {});
  };

  const persistOrderLocationCheckpoints = (
    lat: number,
    lng: number,
    nowMs: number
  ) => {
    const rid = riderIdRef.current;
    const oids = activeOrderIdsRef.current;
    if (!Number.isInteger(rid) || rid <= 0 || oids.length === 0) return;

    const ordersKey = oids.join(',');
    const prev = lastDbWriteRef.current;
    const isNewOrderSet = !prev || prev.ordersKey !== ordersKey;
    const elapsed = prev ? nowMs - prev.ts : Infinity;
    const movedM = prev ? haversineMeters(prev.lat, prev.lng, lat, lng) : Infinity;

    const shouldWrite =
      isNewOrderSet ||
      (elapsed >= DB_CHECKPOINT_MIN_INTERVAL_MS && movedM >= DB_CHECKPOINT_MIN_MOVE_M) ||
      elapsed >= DB_CHECKPOINT_MAX_INTERVAL_MS;

    if (!shouldWrite) return;

    lastDbWriteRef.current = { ts: nowMs, lat, lng, ordersKey };
    const rows = oids.map((oid) => ({
      rider_id: rid,
      order_id: oid,
      lat,
      lng,
    }));

    void Promise.resolve(supabase.from('rider_locations').insert(rows)).catch(() => {});
  };

  // Track foreground / background transitions strictly
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setAppState(next);
    });
    return () => {
      sub.remove();
    };
  }, []);

  // Manage 0-DB-write Supabase Realtime Broadcast channels for ALL active orders + `request_pos` handshake
  useEffect(() => {
    const map = channelsMapRef.current;
    if (!enabled || activeOrderIds.length === 0) {
      map.forEach((ch) => {
        void supabase.removeChannel(ch);
      });
      map.clear();
      return;
    }

    const desiredSet = new Set(activeOrderIds);
    // Remove stale order channels
    for (const [oid, ch] of map.entries()) {
      if (!desiredSet.has(oid)) {
        void supabase.removeChannel(ch);
        map.delete(oid);
      }
    }

    // Subscribe to new active order channels
    for (const oid of activeOrderIds) {
      if (map.has(oid)) continue;
      const channel = supabase
        .channel(`order_track_${oid}`, {
          config: { broadcast: { self: false } },
        })
        .on('broadcast', { event: 'request_pos' }, () => {
          const latest = lastValidFixRef.current;
          if (latest) {
            broadcastFixToChannel(channel, latest);
          }
        });
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED' && lastValidFixRef.current) {
          broadcastFixToChannel(channel, lastValidFixRef.current);
        }
      });
      map.set(oid, channel);
    }

    return () => {
      if (!enabled) {
        map.forEach((ch) => {
          void supabase.removeChannel(ch);
        });
        map.clear();
      }
    };
  }, [enabled, activeOrderIdsKey]);

  // Clean up all channels on unmount
  useEffect(() => {
    return () => {
      channelsMapRef.current.forEach((ch) => {
        void supabase.removeChannel(ch);
      });
      channelsMapRef.current.clear();
    };
  }, []);

  // 5-second stationary heartbeat broadcast (0 DB writes — ensures newly opened customer screens lock on fast)
  useEffect(() => {
    if (!enabled || appState !== 'active' || activeOrderIds.length === 0) return;
    const heartbeat = setInterval(() => {
      const latest = lastValidFixRef.current;
      const nowMs = Date.now();
      if (!latest || channelsMapRef.current.size === 0) return;
      if (nowMs - lastBroadcastAtRef.current < STATIONARY_HEARTBEAT_MS - 500) return;
      lastBroadcastAtRef.current = nowMs;
      channelsMapRef.current.forEach((ch) => {
        broadcastFixToChannel(ch, latest);
      });
    }, STATIONARY_HEARTBEAT_MS);

    return () => clearInterval(heartbeat);
  }, [enabled, appState, activeOrderIdsKey]);

  // High-accuracy foreground GPS watcher (1s / 2m)
  useEffect(() => {
    const shouldRun = Boolean(enabled) && appState === 'active';
    if (!shouldRun) {
      return;
    }

    let cancelled = false;
    let nativeSub: Location.LocationSubscription | null = null;
    let webWatchId: number | null = null;

    const handleRawFix = (fix: {
      lat: number;
      lng: number;
      accuracy: number | null;
      speedMps: number | null;
      headingDeg: number | null;
      mocked: boolean;
    }) => {
      if (cancelled) return;

      if (fix.mocked) {
        setState((prev) => ({
          ...prev,
          hasLiveFix: false,
          isMockLocation: true,
        }));
        return;
      }

      if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng) || (fix.lat === 0 && fix.lng === 0)) {
        return;
      }

      // Drop extreme GPS drift spikes once a clean fix has already been acquired
      if (
        hasGoodFixRef.current &&
        fix.accuracy !== null &&
        Number.isFinite(fix.accuracy) &&
        fix.accuracy > MAX_ACCEPTED_ACCURACY_M
      ) {
        return;
      }

      if (fix.accuracy === null || fix.accuracy <= MAX_ACCEPTED_ACCURACY_M) {
        hasGoodFixRef.current = true;
      }

      const lat = Number(fix.lat.toFixed(6));
      const lng = Number(fix.lng.toFixed(6));
      const speedKmh =
        fix.speedMps !== null && Number.isFinite(fix.speedMps) && fix.speedMps >= 0
          ? Math.round(fix.speedMps * 3.6)
          : null;

      // Resolve true compass heading: prefer OS heading, else compute from movement >= 5m
      let heading: number | null =
        fix.headingDeg !== null && Number.isFinite(fix.headingDeg) && fix.headingDeg >= 0
          ? Math.round(fix.headingDeg)
          : null;
      if (heading === null && lastValidFixRef.current) {
        const moved = haversineMeters(
          lastValidFixRef.current.lat,
          lastValidFixRef.current.lng,
          lat,
          lng
        );
        if (moved >= 5) {
          heading = computeBearingDeg(
            lastValidFixRef.current.lat,
            lastValidFixRef.current.lng,
            lat,
            lng
          );
        } else {
          heading = lastHeadingRef.current;
        }
      }
      if (heading !== null) {
        lastHeadingRef.current = heading;
      }

      const accuracy =
        fix.accuracy !== null && Number.isFinite(fix.accuracy)
          ? Math.round(fix.accuracy)
          : null;
      const nowMs = Date.now();

      const snapshot = { lat, lng, heading, speedKmh, accuracy, ts: nowMs };
      lastValidFixRef.current = snapshot;

      setState({
        coords: { lat, lng },
        speedKmh,
        heading,
        accuracy,
        hasLiveFix: true,
        isMockLocation: false,
        lastFixAt: nowMs,
      });

      // Throttled 0-DB-write broadcast to Customer Live Maps across all active orders
      if (channelsMapRef.current.size > 0 && nowMs - lastBroadcastAtRef.current >= BROADCAST_THROTTLE_MS) {
        lastBroadcastAtRef.current = nowMs;
        channelsMapRef.current.forEach((ch) => {
          broadcastFixToChannel(ch, snapshot);
        });
      }

      // Throttled RLS-safe DB checkpoint with order_id (every >=12s & >=25m moved, or 30s)
      persistOrderLocationCheckpoints(lat, lng, nowMs);
    };

    const start = async () => {
      if (Platform.OS === 'web') {
        if (typeof navigator === 'undefined' || !navigator.geolocation) return;
        webWatchId = navigator.geolocation.watchPosition(
          (pos) => {
            handleRawFix({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null,
              speedMps: typeof pos.coords.speed === 'number' ? pos.coords.speed : null,
              headingDeg: typeof pos.coords.heading === 'number' ? pos.coords.heading : null,
              mocked: false,
            });
          },
          () => {},
          {
            enableHighAccuracy: true,
            maximumAge: 1000,
            timeout: 10000,
          }
        );
        return;
      }

      try {
        let { status } = await Location.getForegroundPermissionsAsync();
        if (status !== 'granted') {
          const req = await Location.requestForegroundPermissionsAsync();
          status = req.status;
        }
        if (status !== 'granted' || cancelled) return;

        nativeSub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.BestForNavigation,
            timeInterval: 1000,
            distanceInterval: 2,
          },
          (loc) => {
            handleRawFix({
              lat: loc.coords.latitude,
              lng: loc.coords.longitude,
              accuracy: typeof loc.coords.accuracy === 'number' ? loc.coords.accuracy : null,
              speedMps: typeof loc.coords.speed === 'number' ? loc.coords.speed : null,
              headingDeg: typeof loc.coords.heading === 'number' ? loc.coords.heading : null,
              mocked: Boolean((loc as any).mocked || (loc.coords as any).mocked),
            });
          }
        );
      } catch (err: any) {
        console.warn('[RiderNavGPS] watchPositionAsync warning:', err?.message);
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (nativeSub) {
        try {
          nativeSub.remove();
        } catch {}
      }
      if (webWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        try {
          navigator.geolocation.clearWatch(webWatchId);
        } catch {}
      }
    };
  }, [enabled, appState]);

  return state;
}
