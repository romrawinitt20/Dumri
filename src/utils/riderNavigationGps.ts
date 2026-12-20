import { useEffect, useRef, useState } from 'react';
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
const MAX_ACCEPTED_ACCURACY_M = 60;

/**
 * Play-Store-safe Foreground-only 1-second High-Accuracy GPS stream for active 2D navigation.
 *
 * - Runs ONLY while `enabled` is true AND app is in foreground (`AppState === 'active'`).
 * - Automatically pauses watcher on background/inactive and resumes when returning to app.
 * - Sends rider live telemetry over Supabase Realtime Broadcast (`order_track_${orderId}`)
 *   throttled to every 1.5s — ZERO Postgres database writes!
 */
export function useRiderLiveNavigationGps(params: {
  enabled: boolean;
  orderId?: number | null;
  riderId?: number | null;
}): LiveNavigationGpsState {
  const { enabled, orderId, riderId } = params;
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
  const channelRef = useRef<RealtimeChannel | null>(null);
  const hasGoodFixRef = useRef(false);
  const lastBroadcastAtRef = useRef(0);
  const riderIdRef = useRef<number>(Number(riderId || 0));
  riderIdRef.current = Number(riderId || 0);

  // Track foreground / background transitions strictly
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setAppState(next);
    });
    return () => {
      sub.remove();
    };
  }, []);

  // Manage 0-DB-write Supabase Realtime Broadcast channel per active order
  useEffect(() => {
    const validOrderId = Number(orderId || 0);
    if (!enabled || !Number.isFinite(validOrderId) || validOrderId <= 0) {
      if (channelRef.current) {
        void supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      return;
    }

    const channel = supabase.channel(`order_track_${validOrderId}`, {
      config: { broadcast: { self: false } },
    });
    channel.subscribe();
    channelRef.current = channel;

    return () => {
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [enabled, orderId]);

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
      const heading =
        fix.headingDeg !== null && Number.isFinite(fix.headingDeg) && fix.headingDeg >= 0
          ? Math.round(fix.headingDeg)
          : null;
      const accuracy =
        fix.accuracy !== null && Number.isFinite(fix.accuracy)
          ? Math.round(fix.accuracy)
          : null;
      const nowMs = Date.now();

      setState({
        coords: { lat, lng },
        speedKmh,
        heading,
        accuracy,
        hasLiveFix: true,
        isMockLocation: false,
        lastFixAt: nowMs,
      });

      // Throttled 0-DB-write broadcast to Customer Live Map
      if (channelRef.current && nowMs - lastBroadcastAtRef.current >= BROADCAST_THROTTLE_MS) {
        lastBroadcastAtRef.current = nowMs;
        void channelRef.current
          .send({
            type: 'broadcast',
            event: 'rider_pos',
            payload: {
              rider_id: riderIdRef.current,
              lat,
              lng,
              heading,
              speedKmh,
              accuracy,
              ts: nowMs,
            },
          })
          .catch(() => {});
      }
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
