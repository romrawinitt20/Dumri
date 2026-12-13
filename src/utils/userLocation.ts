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

export interface UseUserLocationOptions {
  autoDetect?: boolean;
}

// Default initial state anchored to DUMRI Launch Hub (อ.ศรีธาตุ, จ.อุดรธานี) while waiting for 1-shot GPS lock
export const DEFAULT_LOCATION: UserLocationState = {
  locationName: 'อ.ศรีธาตุ, จ.อุดรธานี',
  coords: { lat: 16.9688, lng: 103.2185 },
  accuracy: null,
};

// Monotonic lock version prevents any in-flight GPS or reverse-geocode call
// from ever overwriting a manually confirmed customer pin.
let manualLockVersion = 0;

// Session-level GPS cache (Option 1): capture once on app open and reuse across all screens
// until the customer explicitly refreshes GPS or moves the pin.
let sessionLocationCache: {
  state: UserLocationState;
  isManual: boolean;
  capturedAtMs: number;
} | null = null;
let inFlightSessionDetect: Promise<UserLocationState> | null = null;

type SessionLocationListener = (payload: {
  state: UserLocationState;
  isManual: boolean;
  lockVersion: number;
}) => void;

const sessionListeners = new Set<SessionLocationListener>();

function notifySessionListeners(state: UserLocationState, isManual: boolean, lockVersion: number) {
  sessionListeners.forEach((listener) => {
    try {
      listener({ state, isManual, lockVersion });
    } catch {}
  });

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('dumri_user_location_sync', {
        detail: {
          locationName: state.locationName,
          coords: state.coords,
          accuracy: state.accuracy ?? null,
          isManual,
          lockVersion,
        },
      })
    );
  }
}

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
 * Fetches a fresh 1-shot high-accuracy hardware/browser GPS position WITHOUT modifying
 * the user's global manual-pin lock state or session cache. Ideal for Checkout "Current Location",
 * Merchant registration/shop relocate, or Address forms.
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

async function readStoredFallbackLocation(): Promise<{
  state: UserLocationState;
  isManual: boolean;
}> {
  try {
    const [savedName, savedCoordsRaw, savedAccRaw, isManualRaw] = await Promise.all([
      AsyncStorage.getItem(STORAGE_KEY_LOCATION),
      AsyncStorage.getItem(STORAGE_KEY_COORDS),
      AsyncStorage.getItem(STORAGE_KEY_ACCURACY),
      AsyncStorage.getItem(STORAGE_KEY_IS_MANUAL),
    ]);
    if (savedName && !savedName.includes('กำลังจับพิกัด') && savedCoordsRaw) {
      const parsed = JSON.parse(savedCoordsRaw);
      if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number') {
        return {
          state: {
            locationName: savedName,
            coords: { lat: roundCoord(parsed.lat), lng: roundCoord(parsed.lng) },
            accuracy: savedAccRaw ? Number(savedAccRaw) : null,
          },
          isManual: isManualRaw === 'true',
        };
      }
    }
  } catch {}
  return { state: DEFAULT_LOCATION, isManual: false };
}

/**
 * 1-shot location resolver with session-level cache (Option 1):
 * - Reuses sessionLocationCache across screens without re-polling GPS
 * - Deduplicates simultaneous mount calls via inFlightSessionDetect
 * - Only pulls fresh hardware GPS on first cold-start open or explicit force = true
 */
export async function detectCurrentLocation(force = false): Promise<UserLocationState> {
  if (!force) {
    if (sessionLocationCache !== null) {
      return sessionLocationCache.state;
    }
    const locked = await getSavedManualLocation();
    if (locked) {
      sessionLocationCache = {
        state: locked,
        isManual: true,
        capturedAtMs: Date.now(),
      };
      return locked;
    }
    if (inFlightSessionDetect !== null) {
      return inFlightSessionDetect;
    }
  } else {
    manualLockVersion += 1;
    await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'false');
  }

  const fetchVersion = manualLockVersion;

  const detectPromise = (async (): Promise<UserLocationState> => {
    try {
      // 1. Browser navigator.geolocation on Web (1-shot only)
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

        if (manualLockVersion !== fetchVersion || (!force && (await isLocationManuallyLocked()))) {
          const lockedNow = await getSavedManualLocation();
          if (lockedNow) {
            sessionLocationCache = { state: lockedNow, isManual: true, capturedAtMs: Date.now() };
            return lockedNow;
          }
        }

        const { latitude, longitude, accuracy } = position.coords;
        const detectedName = await reverseGeocodeThai(latitude, longitude);

        if (manualLockVersion !== fetchVersion || (!force && (await isLocationManuallyLocked()))) {
          const lockedNow = await getSavedManualLocation();
          if (lockedNow) {
            sessionLocationCache = { state: lockedNow, isManual: true, capturedAtMs: Date.now() };
            return lockedNow;
          }
        }

        const coords: LocationCoords = {
          lat: roundCoord(latitude),
          lng: roundCoord(longitude),
        };
        const roundedAcc =
          typeof accuracy === 'number' && !isNaN(accuracy) ? Math.round(accuracy) : null;
        const resultState: UserLocationState = {
          locationName: detectedName,
          coords,
          accuracy: roundedAcc,
        };

        await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
        await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(coords));
        await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'false');
        if (roundedAcc !== null) {
          await AsyncStorage.setItem(STORAGE_KEY_ACCURACY, String(roundedAcc));
        }

        sessionLocationCache = {
          state: resultState,
          isManual: false,
          capturedAtMs: Date.now(),
        };
        notifySessionListeners(resultState, false, fetchVersion);
        return resultState;
      }

      // 2. Native expo-location with Highest accuracy (1-shot only, foreground permission)
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const loc = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Highest,
        });

        if (manualLockVersion !== fetchVersion || (!force && (await isLocationManuallyLocked()))) {
          const lockedNow = await getSavedManualLocation();
          if (lockedNow) {
            sessionLocationCache = { state: lockedNow, isManual: true, capturedAtMs: Date.now() };
            return lockedNow;
          }
        }

        const { latitude, longitude, accuracy } = loc.coords;
        const detectedName = await reverseGeocodeThai(latitude, longitude);

        if (manualLockVersion !== fetchVersion || (!force && (await isLocationManuallyLocked()))) {
          const lockedNow = await getSavedManualLocation();
          if (lockedNow) {
            sessionLocationCache = { state: lockedNow, isManual: true, capturedAtMs: Date.now() };
            return lockedNow;
          }
        }

        const coords: LocationCoords = {
          lat: roundCoord(latitude),
          lng: roundCoord(longitude),
        };
        const roundedAcc =
          typeof accuracy === 'number' && !isNaN(accuracy) ? Math.round(accuracy) : null;
        const resultState: UserLocationState = {
          locationName: detectedName,
          coords,
          accuracy: roundedAcc,
        };

        await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
        await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(coords));
        await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'false');
        if (roundedAcc !== null) {
          await AsyncStorage.setItem(STORAGE_KEY_ACCURACY, String(roundedAcc));
        }

        sessionLocationCache = {
          state: resultState,
          isManual: false,
          capturedAtMs: Date.now(),
        };
        notifySessionListeners(resultState, false, fetchVersion);
        return resultState;
      }
    } catch {
      // Fallback if permission dismissed or GPS unavailable
    }

    const fallback = await readStoredFallbackLocation();
    sessionLocationCache = {
      state: fallback.state,
      isManual: fallback.isManual,
      capturedAtMs: Date.now(),
    };
    notifySessionListeners(fallback.state, fallback.isManual, fetchVersion);
    return fallback.state;
  })();

  if (!force) {
    inFlightSessionDetect = detectPromise;
  }

  try {
    return await detectPromise;
  } finally {
    if (inFlightSessionDetect === detectPromise) {
      inFlightSessionDetect = null;
    }
  }
}

export function useUserLocation(options?: UseUserLocationOptions) {
  const autoDetect = options?.autoDetect !== false;
  const [locationState, setLocationState] = useState<UserLocationState>(
    () => sessionLocationCache?.state ?? DEFAULT_LOCATION
  );
  const [loading, setLoading] = useState(() => (sessionLocationCache ? false : autoDetect));
  const [isPinnedManually, setIsPinnedManually] = useState(
    () => sessionLocationCache?.isManual ?? false
  );
  const isPinnedManuallyRef = useRef(sessionLocationCache?.isManual ?? false);

  const refreshLocation = async (forceGps = false): Promise<UserLocationState> => {
    setLoading(true);
    if (forceGps) {
      // Customer explicitly requested GPS refresh -> unlock manual pin & re-detect live 1-shot GPS
      isPinnedManuallyRef.current = false;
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
        sessionLocationCache = { state: locked, isManual: true, capturedAtMs: Date.now() };
        setLocationState(locked);
        setLoading(false);
        return locked;
      }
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
    sessionLocationCache = {
      state: newState,
      isManual: true,
      capturedAtMs: Date.now(),
    };
    setIsPinnedManually(true);
    setLocationState(newState);
    setLoading(false);

    await AsyncStorage.setItem(STORAGE_KEY_IS_MANUAL, 'true');
    await AsyncStorage.setItem(STORAGE_KEY_LOCATION, cleanName);
    await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(cleanCoords));

    notifySessionListeners(newState, true, lockVersion);
  };

  useEffect(() => {
    let isMounted = true;

    const handleSessionSync: SessionLocationListener = ({ state, isManual, lockVersion }) => {
      if (!isMounted) return;
      if (!isManual && lockVersion < manualLockVersion && isPinnedManuallyRef.current) {
        return;
      }
      isPinnedManuallyRef.current = isManual;
      setIsPinnedManually(isManual);
      setLocationState(state);
      setLoading(false);
    };

    sessionListeners.add(handleSessionSync);

    (async () => {
      if (sessionLocationCache !== null) {
        if (!isMounted) return;
        isPinnedManuallyRef.current = sessionLocationCache.isManual;
        setIsPinnedManually(sessionLocationCache.isManual);
        setLocationState(sessionLocationCache.state);
        setLoading(false);
        return;
      }

      if (!autoDetect) {
        const fallback = await readStoredFallbackLocation();
        if (!isMounted) return;
        isPinnedManuallyRef.current = fallback.isManual;
        setIsPinnedManually(fallback.isManual);
        setLocationState(fallback.state);
        setLoading(false);
        return;
      }

      // Single 1-shot GPS capture on cold start (zero continuous watchPosition!)
      await refreshLocation(false);
    })();

    return () => {
      isMounted = false;
      sessionListeners.delete(handleSessionSync);
    };
  }, [autoDetect]);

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
