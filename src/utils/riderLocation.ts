import { useState, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { approximateDistrict, LocationCoords } from './userLocation';
import { FleetService } from '../services/fleetService';
import { evaluateGpsIntegrity } from '../services/platformSecurityGuard';

export const STORAGE_KEY_RIDER_LOCATION = 'dumri_rider_location_name';
export const STORAGE_KEY_RIDER_COORDS = 'dumri_rider_location_coords';
export const STORAGE_KEY_RIDER_IS_ONLINE = 'dumri_rider_is_online';
export const STORAGE_KEY_RIDER_TRACKING_ACTIVE = 'dumri_rider_tracking_active';
export const STORAGE_KEY_LAST_GPS_SYNC = 'dumri_rider_last_gps_sync';
export const STORAGE_KEY_NEXT_GPS_SYNC = 'dumri_rider_next_gps_sync';

// Interval: 5 minutes (300,000 ms) - Background periodic fleet sync
export const GPS_SYNC_INTERVAL_MS = 5 * 60 * 1000;
// Real-time live GPS interval during navigation: 1 second (1000ms) for exact turn-by-turn tracking
export const ACTIVE_GPS_INTERVAL_MS = 1000;

export interface RiderLocationState {
  locationName: string;
  coords: LocationCoords;
  accuracy: number | null;
  isGpsActive: boolean;
  hasLiveGpsFix: boolean;
  isMockLocation?: boolean;
  isGpsSuspicious?: boolean;
  gpsSuspicionReason?: string | null;
  speedKmh?: number | null;
  heading?: number | null;
}

export const RIDER_DEFAULT_LOCATION: RiderLocationState = {
  locationName: 'อ.ศรีธาตุ, จ.อุดรธานี',
  coords: { lat: 16.9688, lng: 103.2185 },
  accuracy: null,
  isGpsActive: false,
  hasLiveGpsFix: false,
  isMockLocation: false,
  isGpsSuspicious: false,
  gpsSuspicionReason: null,
};

/**
 * Auto-detect current rider GPS position from device satellite/sensor
 */
export async function detectRiderLocation(): Promise<RiderLocationState> {
  try {
    // 1. Web Geolocation API
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          timeout: 10000,
          enableHighAccuracy: true,
          maximumAge: 2000,
        });
      });

      const { latitude, longitude, accuracy, speed, heading } = position.coords;
      let detectedName = approximateDistrict(latitude, longitude);

      // Try reverse geocoding via expo-location if available
      try {
        const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
        if (rev && rev[0]) {
          const item = rev[0];
          const parts = [item.district || item.subregion || item.city, item.region || item.country].filter(Boolean);
          if (parts.length > 0) {
            detectedName = parts.join(', ');
          }
        }
      } catch {}

      const coords: LocationCoords = {
        lat: Number(latitude.toFixed(6)),
        lng: Number(longitude.toFixed(6)),
      };

      const result: RiderLocationState = {
        locationName: detectedName,
        coords,
        accuracy: Math.round(accuracy || 10),
        isGpsActive: true,
        hasLiveGpsFix: true,
        isMockLocation: false,
        isGpsSuspicious: false,
        gpsSuspicionReason: null,
        speedKmh: typeof speed === 'number' && speed >= 0 ? Math.round(speed * 3.6) : null,
        heading: typeof heading === 'number' && !isNaN(heading) ? heading : null,
      };

      await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      return result;
    }

    // 2. Native Expo Location
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.BestForNavigation,
      });
      const { latitude, longitude, accuracy, speed, heading } = loc.coords;
      let detectedName = approximateDistrict(latitude, longitude);

      try {
        const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
        if (rev && rev[0]) {
          const item = rev[0];
          const parts = [item.district || item.subregion || item.city, item.region || item.country].filter(Boolean);
          if (parts.length > 0) {
            detectedName = parts.join(', ');
          }
        }
      } catch {}

      const coords: LocationCoords = {
        lat: Number(latitude.toFixed(6)),
        lng: Number(longitude.toFixed(6)),
      };

      const isMocked = Boolean((loc as any)?.mocked);
      const result: RiderLocationState = {
        locationName: detectedName,
        coords,
        accuracy: Math.round(accuracy || 10),
        isGpsActive: true,
        hasLiveGpsFix: !isMocked,
        isMockLocation: isMocked,
        isGpsSuspicious: isMocked,
        gpsSuspicionReason: isMocked
          ? 'ตรวจพบการใช้แอปจำลองตำแหน่ง (Mock / Fake GPS) กรุณาปิดโปรแกรมปลอมพิกัด'
          : null,
        speedKmh: typeof speed === 'number' && speed >= 0 ? Math.round(speed * 3.6) : null,
        heading: typeof heading === 'number' && !isNaN(heading) ? heading : null,
      };

      // NEVER persist spoofed / mock GPS coordinates into local storage!
      if (!isMocked) {
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, detectedName);
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      }
      return result;
    }
  } catch (err) {
    console.warn('Auto GPS detection fallback:', err);
  }

  // Fallback to stored location or default (NOT a live GPS fix — prevents GPS-off bypass)
  try {
    const savedName = await AsyncStorage.getItem(STORAGE_KEY_RIDER_LOCATION);
    const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_COORDS);
    if (savedName && savedCoordsRaw) {
      return {
        locationName: savedName,
        coords: JSON.parse(savedCoordsRaw),
        accuracy: 20,
        isGpsActive: false,
        hasLiveGpsFix: false,
        isMockLocation: false,
        isGpsSuspicious: false,
        gpsSuspicionReason: null,
      };
    }
  } catch {}

  return RIDER_DEFAULT_LOCATION;
}

/**
 * Forced Real-Time Live GPS tracking hook for Rider
 * - Captures GPS immediately when opening for jobs (isOnline = true)
 * - In active navigation (highFrequencyNav = true): samples high-accuracy GPS every 1 second (1000ms)
 *   for turn-by-turn snapping and live trailing route erasure
 * - Periodically transmits fleet sync every 5 minutes (GPS_SYNC_INTERVAL_MS)
 * - Shuts down tracking and clears location transmission immediately when rider goes offline
 */
export function useRiderLocation(isOnline = true, highFrequencyNav = false) {
  const [locationState, setLocationState] = useState<RiderLocationState>(RIDER_DEFAULT_LOCATION);
  const [detecting, setDetecting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [nextSyncAt, setNextSyncAt] = useState<Date | null>(null);
  const [countdownMinutes, setCountdownMinutes] = useState<number>(5);

  const hourlyTimerRef = useRef<any>(null);
  const countdownTimerRef = useRef<any>(null);
  const navPollTimerRef = useRef<any>(null);
  const navPollInFlightRef = useRef<boolean>(false);
  const lastPersistAtRef = useRef<number>(0);
  const watchIdRef = useRef<number | null>(null);
  const nativeSubRef = useRef<Location.LocationSubscription | null>(null);
  const lastVerifiedFixRef = useRef<{ coords: LocationCoords; timestampMs: number } | null>(null);

  const applyNewCoords = async (
    lat: number,
    lng: number,
    acc: number | null,
    speedMps?: number | null,
    headingDeg?: number | null,
    isLiveSensor: boolean = true,
    mockedFlag: boolean = false
  ) => {
    const name = approximateDistrict(lat, lng);
    const coords = {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    };
    const nowMs = Date.now();

    // Anti-Fake-GPS Lock: ALWAYS surface mocked GPS immediately and NEVER persist spoofed coordinates!
    if (mockedFlag) {
      setLocationState((prev) => ({
        ...prev,
        isGpsActive: true,
        hasLiveGpsFix: false,
        isMockLocation: true,
        isGpsSuspicious: true,
        gpsSuspicionReason: 'ตรวจพบการใช้แอปจำลองตำแหน่ง (Mock / Fake GPS) กรุณาปิดโปรแกรมปลอมพิกัด',
      }));
      return;
    }

    // Never overwrite live GPS integrity state with unverified cached/fallback coordinates
    if (!isLiveSensor) return;

    const integrity = evaluateGpsIntegrity({
      prevCoords: lastVerifiedFixRef.current?.coords || null,
      prevTimestampMs: lastVerifiedFixRef.current?.timestampMs || null,
      nextCoords: coords,
      nextTimestampMs: nowMs,
      mockedFlag: false,
      accuracyMeters: acc,
    });

    if (!integrity.isSuspicious && integrity.hasAccurateFix) {
      lastVerifiedFixRef.current = { coords, timestampMs: nowMs };
    }

    const speedKmh =
      typeof speedMps === 'number' && !isNaN(speedMps) && speedMps >= 0
        ? Math.round(speedMps * 3.6)
        : null;
    const heading =
      typeof headingDeg === 'number' && !isNaN(headingDeg) && headingDeg >= 0
        ? Math.round(headingDeg)
        : null;

    let coordsChanged = false;
    setLocationState((prev) => {
      const nextHasLive = !integrity.isSuspicious && integrity.hasAccurateFix;
      if (
        prev &&
        prev.coords.lat === coords.lat &&
        prev.coords.lng === coords.lng &&
        prev.locationName === name &&
        prev.speedKmh === speedKmh &&
        prev.heading === heading &&
        prev.hasLiveGpsFix === nextHasLive &&
        prev.isGpsSuspicious === integrity.isSuspicious
      ) {
        return prev;
      }
      coordsChanged = true;
      return {
        locationName: name,
        coords: integrity.isSuspicious ? prev.coords : coords,
        accuracy: acc ? Math.round(acc) : 10,
        isGpsActive: true,
        hasLiveGpsFix: nextHasLive,
        isMockLocation: integrity.isMocked,
        isGpsSuspicious: integrity.isSuspicious,
        gpsSuspicionReason: integrity.reason,
        speedKmh,
        heading,
      };
    });

    if (coordsChanged) {
      setLastUpdated(new Date(nowMs));
    }

    // Only persist verified, non-suspicious live coordinates (never persist spoofed/teleported coords!)
    if (!integrity.isSuspicious && integrity.hasAccurateFix && nowMs - lastPersistAtRef.current >= 3000) {
      lastPersistAtRef.current = nowMs;
      try {
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, name);
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
        const activeProfileRaw = await AsyncStorage.getItem('dumri_active_profile');
        const activeProfile = activeProfileRaw ? JSON.parse(activeProfileRaw) : null;
        if (activeProfile?.role === 'rider' && Number(activeProfile?.id) > 0) {
          await FleetService.updateRiderLocation(Number(activeProfile.id), coords.lat, coords.lng, name);
        }
      } catch {}
    }
  };

  /**
   * Capture and transmit live GPS coordinates (Runs initially and every 5 minutes)
   */
  const triggerHourlyGpsSync = async () => {
    setDetecting(true);
    try {
      const loc = await detectRiderLocation();
      await applyNewCoords(
        loc.coords.lat,
        loc.coords.lng,
        loc.accuracy,
        null,
        null,
        Boolean(loc.isGpsActive),
        Boolean(loc.isMockLocation)
      );
      const now = new Date();
      const next = new Date(now.getTime() + GPS_SYNC_INTERVAL_MS);
      setLastUpdated(now);
      setNextSyncAt(next);
      setCountdownMinutes(5);

      await AsyncStorage.setItem(STORAGE_KEY_LAST_GPS_SYNC, now.toISOString());
      await AsyncStorage.setItem(STORAGE_KEY_NEXT_GPS_SYNC, next.toISOString());
      if (loc.hasLiveGpsFix && !loc.isMockLocation && !loc.isGpsSuspicious) {
        const activeProfileRaw = await AsyncStorage.getItem('dumri_active_profile');
        const activeProfile = activeProfileRaw ? JSON.parse(activeProfileRaw) : null;
        if (activeProfile?.role === 'rider' && Number(activeProfile?.id) > 0) {
          await FleetService.updateRiderLocation(Number(activeProfile.id), loc.coords.lat, loc.coords.lng, loc.locationName);
        }
      }
      return loc;
    } finally {
      setDetecting(false);
    }
  };

  const refreshLocation = async () => {
    return triggerHourlyGpsSync();
  };

  const forceSyncLocation = async () => {
    return triggerHourlyGpsSync();
  };

  // Initial load from storage
  useEffect(() => {
    AsyncStorage.multiGet([
      STORAGE_KEY_RIDER_LOCATION,
      STORAGE_KEY_RIDER_COORDS,
      STORAGE_KEY_LAST_GPS_SYNC,
      STORAGE_KEY_NEXT_GPS_SYNC,
    ]).then(([namePair, coordsPair, lastSyncPair, nextSyncPair]) => {
      if (namePair[1] && coordsPair[1]) {
        try {
          setLocationState({
            locationName: namePair[1],
            coords: JSON.parse(coordsPair[1]),
            accuracy: 15,
            isGpsActive: false,
            hasLiveGpsFix: false,
            isMockLocation: false,
            isGpsSuspicious: false,
            gpsSuspicionReason: null,
          });
        } catch {}
      }
      if (lastSyncPair[1]) {
        try {
          setLastUpdated(new Date(lastSyncPair[1]));
        } catch {}
      }
      if (nextSyncPair[1] && isOnline) {
        try {
          const nextDate = new Date(nextSyncPair[1]);
          setNextSyncAt(nextDate);
          const diffMs = nextDate.getTime() - Date.now();
          if (diffMs > 0) {
            setCountdownMinutes(Math.max(1, Math.round(diffMs / 60000)));
          }
        } catch {}
      }
    });
  }, []);

  // Main lifecycle reacting to isOnline (จับตำแหน่งเมื่อเปิดรับงาน / ส่งทุก 5 นาที / ปิดตำแหน่งเมื่อปิดรับงาน)
  useEffect(() => {
    // 🔴 1. IF RIDER TURNS OFF (ปิดรับงาน): SHUT DOWN TRACKING IMMEDIATELY
    if (!isOnline) {
      if (hourlyTimerRef.current) {
        clearInterval(hourlyTimerRef.current);
        hourlyTimerRef.current = null;
      }
      if (countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      if (navPollTimerRef.current) {
        clearInterval(navPollTimerRef.current);
        navPollTimerRef.current = null;
      }
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (nativeSubRef.current) {
        nativeSubRef.current.remove();
        nativeSubRef.current = null;
      }

      setNextSyncAt(null);
      setCountdownMinutes(0);

      // Do not forcibly overwrite rider online status from tracking hook — online toggle is controlled solely by the rider dashboard switch
      AsyncStorage.setItem(STORAGE_KEY_RIDER_TRACKING_ACTIVE, 'false').catch(() => {});
      return;
    }

    // 🟢 2. Tracking active: capture live GPS without forcing an offline rider back online
    AsyncStorage.setItem(STORAGE_KEY_RIDER_TRACKING_ACTIVE, 'true').catch(() => {});

    // A) Immediately capture and transmit GPS position on job open
    triggerHourlyGpsSync();

    // B) Recurring 5-minute interval for automated real-time transmission
    hourlyTimerRef.current = setInterval(() => {
      triggerHourlyGpsSync();
    }, GPS_SYNC_INTERVAL_MS);

    // C) Minute-by-minute countdown updater for UI
    countdownTimerRef.current = setInterval(() => {
      setNextSyncAt((prevNext) => {
        if (prevNext) {
          const diffMs = prevNext.getTime() - Date.now();
          if (diffMs > 0) {
            setCountdownMinutes(Math.max(1, Math.round(diffMs / 60000)));
          } else {
            setCountdownMinutes(5);
          }
        }
        return prevNext;
      });
    }, 30000);

    // D) Live Geolocation Watch every 1 second for turn-by-turn motion accuracy while online
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        watchIdRef.current = navigator.geolocation.watchPosition(
          (pos) => {
            applyNewCoords(
              pos.coords.latitude,
              pos.coords.longitude,
              pos.coords.accuracy,
              pos.coords.speed,
              pos.coords.heading
            );
          },
          (err) => console.warn('Web live GPS watch error:', err),
          {
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: 4000,
          }
        );

        // During active navigation, also run a guaranteed 1-second (1000ms) GPS check
        // so browser watchPosition throttling never delays turn-by-turn updates
        if (highFrequencyNav) {
          navPollTimerRef.current = setInterval(() => {
            if (navPollInFlightRef.current) return;
            navPollInFlightRef.current = true;
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                navPollInFlightRef.current = false;
                applyNewCoords(
                  pos.coords.latitude,
                  pos.coords.longitude,
                  pos.coords.accuracy,
                  pos.coords.speed,
                  pos.coords.heading
                );
              },
              () => {
                navPollInFlightRef.current = false;
              },
              {
                enableHighAccuracy: true,
                maximumAge: 500,
                timeout: 2000,
              }
            );
          }, ACTIVE_GPS_INTERVAL_MS);
        }
      } catch (err) {
        console.warn('Unable to start web geolocation watch:', err);
      }
    }

    let isNativeWatchCancelled = false;
    if (Platform.OS !== 'web') {
      Location.requestForegroundPermissionsAsync().then(({ status }) => {
        if (isNativeWatchCancelled) return;
        if (status === 'granted') {
          Location.watchPositionAsync(
            {
              accuracy: highFrequencyNav ? Location.Accuracy.BestForNavigation : Location.Accuracy.High,
              timeInterval: ACTIVE_GPS_INTERVAL_MS,
              distanceInterval: 0,
            },
            (loc) => {
              if (isNativeWatchCancelled) return;
              applyNewCoords(
                loc.coords.latitude,
                loc.coords.longitude,
                loc.coords.accuracy,
                loc.coords.speed,
                loc.coords.heading,
                true,
                Boolean((loc as any)?.mocked)
              );
            }
          ).then((sub) => {
            if (isNativeWatchCancelled) {
              sub.remove();
            } else {
              nativeSubRef.current = sub;
            }
          }).catch((err) => {
            console.warn('Native GPS watch error:', err);
          });
        }
      });
    }

    return () => {
      isNativeWatchCancelled = true;
      if (hourlyTimerRef.current) {
        clearInterval(hourlyTimerRef.current);
        hourlyTimerRef.current = null;
      }
      if (countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      if (navPollTimerRef.current) {
        clearInterval(navPollTimerRef.current);
        navPollTimerRef.current = null;
      }
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (nativeSubRef.current) {
        nativeSubRef.current.remove();
        nativeSubRef.current = null;
      }
    };
  }, [isOnline, highFrequencyNav]);

  return {
    locationName: isOnline ? locationState.locationName : 'ปิดรับงาน (ไม่แชร์ตำแหน่ง GPS)',
    coords: locationState.coords,
    accuracy: isOnline ? locationState.accuracy : null,
    speedKmh: isOnline ? (locationState.speedKmh ?? null) : null,
    heading: isOnline ? (locationState.heading ?? null) : null,
    isGpsActive: isOnline && locationState.isGpsActive,
    hasLiveGpsFix: isOnline && Boolean(locationState.hasLiveGpsFix),
    isMockLocation: Boolean(locationState.isMockLocation),
    isGpsSuspicious: Boolean(locationState.isGpsSuspicious),
    gpsSuspicionReason: locationState.gpsSuspicionReason ?? null,
    detecting,
    lastUpdated,
    nextSyncAt,
    countdownMinutes,
    refreshLocation,
    forceSyncLocation,
    trackingStatus: isOnline ? ('active' as const) : ('stopped' as const),
    syncIntervalLabel: highFrequencyNav ? 'จับตำแหน่งเรียลไทม์ทุก 1 วินาที' : 'ส่งตำแหน่งเรียลไทม์ทุก 5 นาที',
  };
}
