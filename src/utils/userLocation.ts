import { useState, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';

const STORAGE_KEY_LOCATION = 'dumri_user_location_name';
const STORAGE_KEY_COORDS = 'dumri_user_location_coords';
const STORAGE_KEY_IS_MANUAL = 'dumri_user_location_is_manual';
const STORAGE_KEY_ACCURACY = 'dumri_user_location_accuracy';

export interface LocationCoords {
  lat: number;
  lng: number;
}

export interface UserLocationState {
  locationName: string;
  coords: LocationCoords;
  accuracy?: number | null;
}

// Default initial state anchored to DUMRI Launch Hub (อ.ศรีธาตุ, จ.อุดรธานี) while waiting for GPS lock
export const DEFAULT_LOCATION: UserLocationState = {
  locationName: 'อ.ศรีธาตุ, จ.อุดรธานี',
  coords: { lat: 16.9688, lng: 103.2185 },
  accuracy: null,
};

// Monotonic lock version prevents any in-flight GPS or reverse-geocode call
// from ever overwriting a manually confirmed customer pin.
let manualLockVersion = 0;

function roundCoord(val: number): number {
  return Number(Number(val).toFixed(6));
}

export async function isLocationManuallyLocked(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(STORAGE_KEY_IS_MANUAL);
    return val === 'true';
  } catch {
    return false;
  }
}

export async function getSavedManualLocation(): Promise<UserLocationState | null> {
  try {
    const isManual = await AsyncStorage.getItem(STORAGE_KEY_IS_MANUAL);
    if (isManual !== 'true') return null;
    const savedName = await AsyncStorage.getItem(STORAGE_KEY_LOCATION);
    const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_COORDS);
    if (savedName && savedCoordsRaw) {
      const parsed = JSON.parse(savedCoordsRaw);
      if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number') {
        return {
          locationName: savedName,
          coords: {
            lat: roundCoord(parsed.lat),
            lng: roundCoord(parsed.lng),
          },
          accuracy: null,
        };
      }
    }
  } catch {}
  return null;
}

/**
 * Reverse geocode real GPS coordinates into Thai subdistrict / district / province name
 */
export async function reverseGeocodeThai(latitude: number, longitude: number): Promise<string> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=18&accept-language=th`
    );
    if (res.ok) {
      const data = await res.json();
      const addr = data?.address || {};
      const locality =
        addr.road ||
        addr.amenity ||
        addr.building ||
        addr.neighbourhood ||
        addr.suburb ||
        addr.village ||
        addr.hamlet ||
        addr.town ||
        '';
      const district =
        addr.city_district ||
        addr.district ||
        addr.county ||
        addr.city ||
        addr.municipality ||
        '';
      const province = addr.state || addr.province || '';
      const parts = [locality, district, province].filter(Boolean);
      // Deduplicate adjacent identical names
      const uniqueParts = parts.filter((item, idx) => parts.indexOf(item) === idx);
      if (uniqueParts.length > 0) {
        return uniqueParts.slice(0, 3).join(', ');
      }
      if (data?.display_name) {
        return data.display_name.split(',').slice(0, 3).join(', ').trim();
      }
    }
  } catch {}

  try {
    const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
    if (rev && rev[0]) {
      const item = rev[0];
      const parts = [
        item.street,
        item.subregion || item.district,
        item.city || item.region,
      ].filter(Boolean);
      if (parts.length > 0) {
        return parts.join(', ');
      }
    }
  } catch {}

  return approximateDistrict(latitude, longitude);
}

/**
 * Approximate district reverse geocoding for Bangkok / Thailand coordinates
 */
export function approximateDistrict(lat: number, lng: number): string {
  // Launch Area: อ.ศรีธาตุ (อุดรธานี) & อ.ท่าคันโท (กาฬสินธุ์)
  if (lat >= 16.95 && lat <= 17.06 && lng >= 103.14 && lng <= 103.24) {
    return 'อ.ศรีธาตุ, จ.อุดรธานี';
  }
  if (lat >= 16.86 && lat < 16.96 && lng >= 103.20 && lng <= 103.33) {
    return 'อ.ท่าคันโท, จ.กาฬสินธุ์';
  }
  // Ari / Phaya Thai ~ (13.765-13.805, 100.525-100.555)
  if (lat >= 13.765 && lat <= 13.805 && lng >= 100.525 && lng <= 100.555) {
    return 'อารีย์, กรุงเทพฯ';
  }
  // Chatuchak / Saphan Khwai ~ (13.79-13.84, 100.54-100.58)
  if (lat > 13.785 && lat <= 13.85 && lng >= 100.54 && lng <= 100.58) {
    return 'สะพานควาย - จตุจักร, กรุงเทพฯ';
  }
  // Siam / Ratchathewi ~ (13.735-13.765, 100.52-100.55)
  if (lat >= 13.735 && lat < 13.765 && lng >= 100.52 && lng <= 100.55) {
    return 'สยาม, ราชเทวี';
  }
  // Sukhumvit / Watthana ~ (13.71-13.75, 100.55-100.61)
  if (lat >= 13.71 && lat <= 13.75 && lng > 100.55 && lng <= 100.61) {
    return 'สุขุมวิท, วัฒนา';
  }
  // Silom / Bang Rak ~ (13.71-13.74, 100.51-100.54)
  if (lat >= 13.71 && lat <= 13.74 && lng >= 100.51 && lng <= 100.54) {
    return 'สีลม, บางรัก';
  }
  // General Bangkok
  if (lat >= 13.5 && lat <= 14.1 && lng >= 100.3 && lng <= 100.9) {
    return 'กรุงเทพมหานคร';
  }
  // Maha Sarakham / Kalasin / Roi Et (~15.8-16.5, 103.0-103.8)
  if (lat >= 15.8 && lat <= 16.5 && lng >= 103.0 && lng <= 103.8) {
    return 'เมืองมหาสารคาม, มหาสารคาม';
  }
  // Khon Kaen (~16.2-16.6, 102.6-103.0)
  if (lat >= 16.2 && lat <= 16.6 && lng >= 102.6 && lng < 103.0) {
    return 'เมืองขอนแก่น, ขอนแก่น';
  }
  // Chiang Mai (~18.6-19.1, 98.8-99.2)
  if (lat >= 18.6 && lat <= 19.1 && lng >= 98.8 && lng <= 99.2) {
    return 'เมืองเชียงใหม่, เชียงใหม่';
  }
  // Chonburi / Pattaya (~12.8-13.4, 100.8-101.2)
  if (lat >= 12.8 && lat <= 13.4 && lng >= 100.8 && lng <= 101.2) {
    return 'พัทยา - บางแสน, ชลบุรี';
  }
  // Nakhon Ratchasima (Korat) (~14.8-15.2, 101.9-102.3)
  if (lat >= 14.8 && lat <= 15.2 && lng >= 101.9 && lng <= 102.3) {
    return 'เมืองนครราชสีมา, นครราชสีมา';
  }
  // Phuket (~7.8-8.2, 98.2-98.5)
  if (lat >= 7.8 && lat <= 8.2 && lng >= 98.2 && lng <= 98.5) {
    return 'เมืองภูเก็ต, ภูเก็ต';
  }
  return `ตำแหน่ง GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
}

/**
 * Fetches a fresh high-accuracy hardware/browser GPS position WITHOUT modifying
 * the user's global manual-pin lock state. Useful when opening "Add New Address"
 * or clicking "Refresh GPS" inside an isolated address form.
 */
export async function getFreshDeviceGps(): Promise<UserLocationState | null> {
  try {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      let position: GeolocationPosition;
      try {
        position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            timeout: 12000,
            enableHighAccuracy: true,
            maximumAge: 0,
          });
        });
      } catch {
        position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            timeout: 8000,
            enableHighAccuracy: false,
            maximumAge: 30000,
          });
        });
      }

      const lat = roundCoord(position.coords.latitude);
      const lng = roundCoord(position.coords.longitude);
      const accuracy =
        typeof position.coords.accuracy === 'number' && !isNaN(position.coords.accuracy)
          ? Math.round(position.coords.accuracy)
          : null;
      const locationName = await reverseGeocodeThai(lat, lng);
      return { locationName, coords: { lat, lng }, accuracy };
    }

    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Highest,
      });
      const lat = roundCoord(loc.coords.latitude);
      const lng = roundCoord(loc.coords.longitude);
      const accuracy =
        typeof loc.coords.accuracy === 'number' && !isNaN(loc.coords.accuracy)
          ? Math.round(loc.coords.accuracy)
          : null;
      const locationName = await reverseGeocodeThai(lat, lng);
      return { locationName, coords: { lat, lng }, accuracy };
    }
  } catch {}
  return null;
}

export async function detectCurrentLocation(force = false): Promise<UserLocationState> {
  // If not explicitly forcing GPS refresh, ALWAYS respect the customer's confirmed manual pin
  if (!force) {
    const locked = await getSavedManualLocation();
    if (locked) return locked;
  } else {
    manualLockVersion += 1;
    await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'false');
  }

  const fetchVersion = manualLockVersion;

  try {
    // 1. Browser navigator.geolocation on Web (High Accuracy with generous timeout first)
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      let position: GeolocationPosition;
      try {
        position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            timeout: 12000,
            enableHighAccuracy: true,
            maximumAge: 0,
          });
        });
      } catch {
        position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            timeout: 8000,
            enableHighAccuracy: false,
            maximumAge: 30000,
          });
        });
      }

      // Guard AFTER awaiting GPS: if customer manually confirmed a pin in the meantime, abort!
      if (manualLockVersion !== fetchVersion) {
        const lockedNow = await getSavedManualLocation();
        if (lockedNow) return lockedNow;
      }
      if (!force && (await isLocationManuallyLocked())) {
        const lockedNow = await getSavedManualLocation();
        if (lockedNow) return lockedNow;
      }

      const { latitude, longitude, accuracy } = position.coords;
      const detectedName = await reverseGeocodeThai(latitude, longitude);

      // Guard AFTER awaiting reverse geocode too!
      if (manualLockVersion !== fetchVersion) {
        const lockedNow = await getSavedManualLocation();
        if (lockedNow) return lockedNow;
      }
      if (!force && (await isLocationManuallyLocked())) {
        const lockedNow = await getSavedManualLocation();
        if (lockedNow) return lockedNow;
      }

      const coords: LocationCoords = {
        lat: roundCoord(latitude),
        lng: roundCoord(longitude),
      };
      const roundedAcc = typeof accuracy === 'number' && !isNaN(accuracy) ? Math.round(accuracy) : null;

      await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(coords));
      await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'false');
      if (roundedAcc !== null) {
        await AsyncStorage.setItem(STORAGE_KEY_ACCURACY, String(roundedAcc));
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('dumri_user_location_sync', {
            detail: {
              locationName: detectedName,
              coords,
              accuracy: roundedAcc,
              isManual: false,
              lockVersion: fetchVersion,
            },
          })
        );
      }
      return { locationName: detectedName, coords, accuracy: roundedAcc };
    }

    // 2. Native expo-location with Highest accuracy
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Highest,
      });

      if (manualLockVersion !== fetchVersion || (!force && (await isLocationManuallyLocked()))) {
        const lockedNow = await getSavedManualLocation();
        if (lockedNow) return lockedNow;
      }

      const { latitude, longitude, accuracy } = loc.coords;
      const detectedName = await reverseGeocodeThai(latitude, longitude);

      if (manualLockVersion !== fetchVersion || (!force && (await isLocationManuallyLocked()))) {
        const lockedNow = await getSavedManualLocation();
        if (lockedNow) return lockedNow;
      }

      const coords: LocationCoords = {
        lat: roundCoord(latitude),
        lng: roundCoord(longitude),
      };
      const roundedAcc = typeof accuracy === 'number' && !isNaN(accuracy) ? Math.round(accuracy) : null;

      await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(coords));
      await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'false');
      if (roundedAcc !== null) {
        await AsyncStorage.setItem(STORAGE_KEY_ACCURACY, String(roundedAcc));
      }
      return { locationName: detectedName, coords, accuracy: roundedAcc };
    }
  } catch {
    // Fallback if permission dismissed or GPS unavailable
  }

  try {
    const savedName = await AsyncStorage.getItem(STORAGE_KEY_LOCATION);
    const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_COORDS);
    const savedAccRaw = await AsyncStorage.getItem(STORAGE_KEY_ACCURACY);
    if (savedName && !savedName.includes('กำลังจับพิกัด') && savedCoordsRaw) {
      return {
        locationName: savedName,
        coords: JSON.parse(savedCoordsRaw),
        accuracy: savedAccRaw ? Number(savedAccRaw) : null,
      };
    }
  } catch {}

  return DEFAULT_LOCATION;
}

export function useUserLocation() {
  const [locationState, setLocationState] = useState<UserLocationState>(DEFAULT_LOCATION);
  const [loading, setLoading] = useState(true);
  const [isPinnedManually, setIsPinnedManually] = useState(false);
  const isPinnedManuallyRef = useRef(false);
  const bestAccuracyRef = useRef<number | null>(null);
  const lastDispatchedCoordsRef = useRef<{ lat: number; lng: number } | null>(null);

  const refreshLocation = async (forceGps = false): Promise<UserLocationState> => {
    setLoading(true);
    if (forceGps) {
      // Customer explicitly clicked GPS refresh -> unlock manual pin & re-detect live GPS
      isPinnedManuallyRef.current = false;
      bestAccuracyRef.current = null;
      setIsPinnedManually(false);
      manualLockVersion += 1;
      await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'false');
    } else {
      const isManual = await isLocationManuallyLocked();
      if (isManual) {
        isPinnedManuallyRef.current = true;
        setIsPinnedManually(true);
      }
    }

    const callVersion = manualLockVersion;
    const loc = await detectCurrentLocation(forceGps);

    // If customer manually confirmed a pin while refreshLocation was in-flight, NEVER overwrite it!
    if (!forceGps && (isPinnedManuallyRef.current || manualLockVersion !== callVersion)) {
      const locked = await getSavedManualLocation();
      if (locked) {
        setLocationState(locked);
        setLoading(false);
        return locked;
      }
    }

    if (typeof loc.accuracy === 'number') {
      bestAccuracyRef.current = loc.accuracy;
    }
    setLocationState(loc);
    setLoading(false);
    return loc;
  };

  const setManualLocation = async (name: string, coords: LocationCoords) => {
    const cleanCoords: LocationCoords = {
      lat: roundCoord(coords.lat),
      lng: roundCoord(coords.lng),
    };
    const cleanName =
      name && !name.includes('กำลังจับพิกัด')
        ? name.trim()
        : approximateDistrict(cleanCoords.lat, cleanCoords.lng);
    const newState: UserLocationState = {
      locationName: cleanName,
      coords: cleanCoords,
      accuracy: null,
    };

    manualLockVersion += 1;
    const lockVersion = manualLockVersion;
    isPinnedManuallyRef.current = true;
    bestAccuracyRef.current = null;
    setIsPinnedManually(true);
    setLocationState(newState);
    setLoading(false);

    await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'true');
    await AsyncStorage.setItem(STORAGE_KEY_LOCATION, cleanName);
    await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(cleanCoords));

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('dumri_user_location_sync', {
          detail: { ...newState, isManual: true, lockVersion },
        })
      );
    }
  };

  useEffect(() => {
    let isMounted = true;
    let watchId: number | null = null;
    let expoSub: Location.LocationSubscription | null = null;

    // Immediately restore cached manual pin synchronously-fast so UI never flashes stale default
    (async () => {
      const locked = await getSavedManualLocation();
      if (!isMounted) return;
      if (locked) {
        isPinnedManuallyRef.current = true;
        setIsPinnedManually(true);
        setLocationState(locked);
        setLoading(false);
        return;
      }
      // No manual pin locked -> detect customer's real device GPS
      await refreshLocation(false);
    })();

    const handleSync = (e: any) => {
      if (!isMounted) return;
      if (e?.detail?.locationName && e?.detail?.coords) {
        if (e.detail.isManual === true) {
          isPinnedManuallyRef.current = true;
          setIsPinnedManually(true);
          setLocationState({
            locationName: e.detail.locationName,
            coords: {
              lat: roundCoord(e.detail.coords.lat),
              lng: roundCoord(e.detail.coords.lng),
            },
            accuracy: null,
          });
          setLoading(false);
        } else if (e.detail.isManual === false) {
          // Only apply GPS sync if customer has NOT locked a newer manual pin
          if (
            typeof e.detail.lockVersion === 'number' &&
            e.detail.lockVersion < manualLockVersion &&
            isPinnedManuallyRef.current
          ) {
            return;
          }
          isPinnedManuallyRef.current = false;
          setIsPinnedManually(false);
          setLocationState({
            locationName: e.detail.locationName,
            coords: {
              lat: roundCoord(e.detail.coords.lat),
              lng: roundCoord(e.detail.coords.lng),
            },
            accuracy: e.detail.accuracy ?? null,
          });
          setLoading(false);
        }
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('dumri_user_location_sync' as any, handleSync);
    }

    const handleIncomingGpsTick = async (rawLat: number, rawLng: number, rawAcc?: number | null) => {
      if (!isMounted || isPinnedManuallyRef.current) return;
      if (await isLocationManuallyLocked()) {
        isPinnedManuallyRef.current = true;
        if (isMounted) setIsPinnedManually(true);
        return;
      }

      const incomingAcc = typeof rawAcc === 'number' && !isNaN(rawAcc) ? Math.round(rawAcc) : null;
      // Reject noisy coarse Wi-Fi/cell jump if we already hold a significantly sharper GPS fix
      if (
        incomingAcc !== null &&
        bestAccuracyRef.current !== null &&
        incomingAcc > Math.max(100, bestAccuracyRef.current * 1.8)
      ) {
        return;
      }

      const latitude = roundCoord(rawLat);
      const longitude = roundCoord(rawLng);

      // Prevent continuous re-render / map refresh jitter if device hasn't moved at least ~15 meters
      if (lastDispatchedCoordsRef.current) {
        const dLat = Math.abs(latitude - lastDispatchedCoordsRef.current.lat);
        const dLng = Math.abs(longitude - lastDispatchedCoordsRef.current.lng);
        if (dLat < 0.00015 && dLng < 0.00015) {
          return;
        }
      }

      const tickVersion = manualLockVersion;
      const detectedName = await reverseGeocodeThai(latitude, longitude);

      // Re-check lock AFTER async reverseGeocodeThai completes!
      if (!isMounted || isPinnedManuallyRef.current || manualLockVersion !== tickVersion) return;
      if (await isLocationManuallyLocked()) {
        isPinnedManuallyRef.current = true;
        if (isMounted) setIsPinnedManually(true);
        return;
      }

      if (incomingAcc !== null) {
        bestAccuracyRef.current =
          bestAccuracyRef.current === null
            ? incomingAcc
            : Math.min(bestAccuracyRef.current, incomingAcc);
      }

      lastDispatchedCoordsRef.current = { lat: latitude, lng: longitude };
      setLocationState({
        locationName: detectedName,
        coords: { lat: latitude, lng: longitude },
        accuracy: incomingAcc,
      });
      setLoading(false);
    };

    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          handleIncomingGpsTick(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
      );
    } else {
      (async () => {
        try {
          const { status } = await Location.requestForegroundPermissionsAsync();
          if (status === 'granted' && isMounted) {
            expoSub = await Location.watchPositionAsync(
              {
                accuracy: Location.Accuracy.Balanced,
                timeInterval: 8000,
                distanceInterval: 15,
              },
              (loc) => {
                handleIncomingGpsTick(
                  loc.coords.latitude,
                  loc.coords.longitude,
                  loc.coords.accuracy
                );
              }
            );
          }
        } catch {}
      })();
    }

    return () => {
      isMounted = false;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('dumri_user_location_sync' as any, handleSync);
      }
      if (watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
      if (expoSub) {
        expoSub.remove();
      }
    };
  }, []);

  return {
    locationName: locationState.locationName,
    coords: locationState.coords,
    accuracy: locationState.accuracy ?? null,
    loading,
    refreshLocation,
    setManualLocation,
    isPinnedManually,
  };
}
