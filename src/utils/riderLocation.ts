import { useState, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { approximateDistrict, LocationCoords } from './userLocation';
import { FleetService } from '../services/fleetService';

export const STORAGE_KEY_RIDER_LOCATION = 'dumri_rider_location_name';
export const STORAGE_KEY_RIDER_COORDS = 'dumri_rider_location_coords';
export const STORAGE_KEY_RIDER_IS_ONLINE = 'dumri_rider_is_online';
export const STORAGE_KEY_RIDER_TRACKING_ACTIVE = 'dumri_rider_tracking_active';
export const STORAGE_KEY_LAST_GPS_SYNC = 'dumri_rider_last_gps_sync';
export const STORAGE_KEY_NEXT_GPS_SYNC = 'dumri_rider_next_gps_sync';

// Interval: 1 hour (3,600,000 ms)
export const GPS_SYNC_INTERVAL_MS = 60 * 60 * 1000;

export interface RiderLocationState {
  locationName: string;
  coords: LocationCoords;
  accuracy: number | null;
  isGpsActive: boolean;
}

export const RIDER_DEFAULT_LOCATION: RiderLocationState = {
  locationName: 'อารีย์, กรุงเทพฯ',
  coords: { lat: 13.7797, lng: 100.5447 },
  accuracy: 10,
  isGpsActive: true,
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
          maximumAge: 1000,
        });
      });

      const { latitude, longitude, accuracy } = position.coords;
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
        lat: Number(latitude.toFixed(4)),
        lng: Number(longitude.toFixed(4)),
      };

      const result: RiderLocationState = {
        locationName: detectedName,
        coords,
        accuracy: Math.round(accuracy || 10),
        isGpsActive: true,
      };

      await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      return result;
    }

    // 2. Native Expo Location
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const { latitude, longitude, accuracy } = loc.coords;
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
        lat: Number(latitude.toFixed(4)),
        lng: Number(longitude.toFixed(4)),
      };

      const result: RiderLocationState = {
        locationName: detectedName,
        coords,
        accuracy: Math.round(accuracy || 10),
        isGpsActive: true,
      };

      await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      return result;
    }
  } catch (err) {
    console.warn('Auto GPS detection fallback:', err);
  }

  // Fallback to stored location or default
  try {
    const savedName = await AsyncStorage.getItem(STORAGE_KEY_RIDER_LOCATION);
    const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_COORDS);
    if (savedName && savedCoordsRaw) {
      return {
        locationName: savedName,
        coords: JSON.parse(savedCoordsRaw),
        accuracy: 20,
        isGpsActive: true,
      };
    }
  } catch {}

  return RIDER_DEFAULT_LOCATION;
}

/**
 * Forced Real-Time Live GPS tracking hook for Rider
 * - Captures GPS immediately when opening for jobs (isOnline = true)
 * - Periodically transmits live GPS coordinates every 1 hour (GPS_SYNC_INTERVAL_MS)
 * - Shuts down tracking and clears location transmission immediately when rider goes offline
 */
export function useRiderLocation(isOnline = true) {
  const [locationState, setLocationState] = useState<RiderLocationState>(RIDER_DEFAULT_LOCATION);
  const [detecting, setDetecting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [nextSyncAt, setNextSyncAt] = useState<Date | null>(null);
  const [countdownMinutes, setCountdownMinutes] = useState<number>(60);

  const hourlyTimerRef = useRef<any>(null);
  const countdownTimerRef = useRef<any>(null);
  const watchIdRef = useRef<number | null>(null);
  const nativeSubRef = useRef<Location.LocationSubscription | null>(null);

  const applyNewCoords = async (lat: number, lng: number, acc: number | null) => {
    const name = approximateDistrict(lat, lng);
    const coords = {
      lat: Number(lat.toFixed(4)),
      lng: Number(lng.toFixed(4)),
    };
    setLocationState({
      locationName: name,
      coords,
      accuracy: acc ? Math.round(acc) : 10,
      isGpsActive: true,
    });
    setLastUpdated(new Date());

    try {
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, name);
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      await FleetService.updateRiderLocation(1, coords.lat, coords.lng, name);
    } catch {}
  };

  /**
   * Capture and transmit live GPS coordinates (Runs initially and every 1 hour)
   */
  const triggerHourlyGpsSync = async () => {
    setDetecting(true);
    try {
      const loc = await detectRiderLocation();
      await applyNewCoords(loc.coords.lat, loc.coords.lng, loc.accuracy);
      const now = new Date();
      const next = new Date(now.getTime() + GPS_SYNC_INTERVAL_MS);
      setLastUpdated(now);
      setNextSyncAt(next);
      setCountdownMinutes(60);

      await AsyncStorage.setItem(STORAGE_KEY_LAST_GPS_SYNC, now.toISOString());
      await AsyncStorage.setItem(STORAGE_KEY_NEXT_GPS_SYNC, next.toISOString());
      await FleetService.updateRiderLocation(1, loc.coords.lat, loc.coords.lng, loc.locationName);
      await FleetService.setRiderOnlineStatus(1, true);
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
            isGpsActive: isOnline,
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

  // Main lifecycle reacting to isOnline (จับตำแหน่งเมื่อเปิดรับงาน / ส่งทุก 1 ชม. / ปิดตำแหน่งเมื่อปิดรับงาน)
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

      // Persist offline status to storage and FleetService
      AsyncStorage.multiSet([
        [STORAGE_KEY_RIDER_IS_ONLINE, 'false'],
        [STORAGE_KEY_RIDER_TRACKING_ACTIVE, 'false'],
      ]).catch(() => {});
      FleetService.setRiderOnlineStatus(1, false).catch(() => {});
      return;
    }

    // 🟢 2. IF RIDER TURNS ON (เปิดรับงาน): START TRACKING & SEND EVERY 1 HOUR
    AsyncStorage.multiSet([
      [STORAGE_KEY_RIDER_IS_ONLINE, 'true'],
      [STORAGE_KEY_RIDER_TRACKING_ACTIVE, 'true'],
    ]).catch(() => {});
    FleetService.setRiderOnlineStatus(1, true).catch(() => {});

    // A) Immediately capture and transmit GPS position on job open
    triggerHourlyGpsSync();

    // B) Recurring 1-hour interval for automated real-time transmission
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
            setCountdownMinutes(60);
          }
        }
        return prevNext;
      });
    }, 30000);

    // D) Live Geolocation Watch for motion accuracy while online
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        watchIdRef.current = navigator.geolocation.watchPosition(
          (pos) => {
            applyNewCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
          },
          (err) => console.warn('Web live GPS watch error:', err),
          {
            enableHighAccuracy: true,
            maximumAge: 5000,
            timeout: 10000,
          }
        );
      } catch (err) {
        console.warn('Unable to start web geolocation watch:', err);
      }
    } else if (Platform.OS !== 'web') {
      Location.requestForegroundPermissionsAsync().then(({ status }) => {
        if (status === 'granted') {
          Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              timeInterval: 10000,
              distanceInterval: 10,
            },
            (loc) => {
              applyNewCoords(loc.coords.latitude, loc.coords.longitude, loc.coords.accuracy);
            }
          ).then((sub) => {
            nativeSubRef.current = sub;
          }).catch((err) => {
            console.warn('Native GPS watch error:', err);
          });
        }
      });
    }

    return () => {
      if (hourlyTimerRef.current) {
        clearInterval(hourlyTimerRef.current);
        hourlyTimerRef.current = null;
      }
      if (countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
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
  }, [isOnline]);

  return {
    locationName: isOnline ? locationState.locationName : 'ปิดรับงาน (ไม่แชร์ตำแหน่ง GPS)',
    coords: locationState.coords,
    accuracy: isOnline ? locationState.accuracy : null,
    isGpsActive: isOnline && locationState.isGpsActive,
    detecting,
    lastUpdated,
    nextSyncAt,
    countdownMinutes,
    refreshLocation,
    forceSyncLocation,
    trackingStatus: isOnline ? ('active' as const) : ('stopped' as const),
    syncIntervalLabel: 'ส่งตำแหน่งเรียลไทม์ทุก 1 ชั่วโมง',
  };
}
