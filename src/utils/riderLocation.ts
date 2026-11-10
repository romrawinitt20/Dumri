import { useState, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { approximateDistrict, LocationCoords } from './userLocation';

const STORAGE_KEY_RIDER_LOCATION = 'dumri_rider_location_name';
const STORAGE_KEY_RIDER_COORDS = 'dumri_rider_location_coords';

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
 * Continuously tracks and streams real-time satellite coordinates without manual override
 */
export function useRiderLocation(isOnline = true) {
  const [locationState, setLocationState] = useState<RiderLocationState>(RIDER_DEFAULT_LOCATION);
  const [detecting, setDetecting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const timerRef = useRef<any>(null);
  const watchIdRef = useRef<number | null>(null);
  const nativeSubRef = useRef<Location.LocationSubscription | null>(null);

  const applyNewCoords = (lat: number, lng: number, acc: number | null) => {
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

    AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, name).catch(() => {});
    AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords)).catch(() => {});
  };

  const refreshLocation = async () => {
    setDetecting(true);
    try {
      const loc = await detectRiderLocation();
      setLocationState(loc);
      setLastUpdated(new Date());
    } finally {
      setDetecting(false);
    }
  };

  // Initial load from storage and trigger immediate auto-detect
  useEffect(() => {
    AsyncStorage.multiGet([STORAGE_KEY_RIDER_LOCATION, STORAGE_KEY_RIDER_COORDS]).then(([namePair, coordsPair]) => {
      if (namePair[1] && coordsPair[1]) {
        try {
          setLocationState({
            locationName: namePair[1],
            coords: JSON.parse(coordsPair[1]),
            accuracy: 15,
            isGpsActive: true,
          });
        } catch {}
      }
      refreshLocation();
    });
  }, []);

  // Continuous real-time GPS stream (WatchPosition)
  useEffect(() => {
    if (!isOnline) {
      if (timerRef.current) clearInterval(timerRef.current);
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (nativeSubRef.current) {
        nativeSubRef.current.remove();
        nativeSubRef.current = null;
      }
      return;
    }

    // 1. Web Live Watch Position
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        watchIdRef.current = navigator.geolocation.watchPosition(
          (pos) => {
            applyNewCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
          },
          (err) => console.warn('Web live GPS watch error:', err),
          {
            enableHighAccuracy: true,
            maximumAge: 1000,
            timeout: 10000,
          }
        );
      } catch (err) {
        console.warn('Unable to start web geolocation watch:', err);
      }
    }

    // 2. Native Expo Live Location Watch
    if (Platform.OS !== 'web') {
      Location.requestForegroundPermissionsAsync().then(({ status }) => {
        if (status === 'granted') {
          Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              timeInterval: 4000,
              distanceInterval: 4,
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

    // 3. Periodic Auto-sync fallback (every 15s)
    timerRef.current = setInterval(() => {
      detectRiderLocation().then((loc) => {
        setLocationState(loc);
        setLastUpdated(new Date());
      });
    }, 15000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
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
    locationName: locationState.locationName,
    coords: locationState.coords,
    accuracy: locationState.accuracy,
    isGpsActive: locationState.isGpsActive,
    detecting,
    lastUpdated,
    refreshLocation,
  };
}
