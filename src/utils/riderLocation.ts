import { useState, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { approximateDistrict, LocationCoords, DEFAULT_LOCATION } from './userLocation';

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
  accuracy: 15,
  isGpsActive: true,
};

export const PRESET_RIDER_LOCATIONS = [
  { name: 'อารีย์ (พญาไท)', coords: { lat: 13.7797, lng: 100.5447 }, desc: 'จุดศูนย์กลางร้านอาหารหนาแน่น' },
  { name: 'สะพานควาย - จตุจักร', coords: { lat: 13.7925, lng: 100.5498 }, desc: 'โซนประดิพัทธ์ / ตลาดนัดจตุจักร' },
  { name: 'สยาม - ปทุมวัน', coords: { lat: 13.7460, lng: 100.5348 }, desc: 'ศูนย์การค้าสยามพารากอน' },
  { name: 'อนุสาวรีย์ชัยสมรภูมิ', coords: { lat: 13.7649, lng: 100.5383 }, desc: 'จุดเชื่อมต่อการเดินทางหลัก' },
  { name: 'ลาดพร้าว - รัชดา', coords: { lat: 13.8035, lng: 100.5742 }, desc: 'แยกลาดพร้าว / MRT พหลโยธิน' },
];

/**
 * Auto-detect current rider GPS position
 */
export async function detectRiderLocation(): Promise<RiderLocationState> {
  try {
    // 1. Web Geolocation API
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          timeout: 8000,
          enableHighAccuracy: true,
          maximumAge: 5000,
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

export function useRiderLocation(isOnline = true) {
  const [locationState, setLocationState] = useState<RiderLocationState>(RIDER_DEFAULT_LOCATION);
  const [detecting, setDetecting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const timerRef = useRef<any>(null);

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

  const setManualLocation = async (name: string, coords: LocationCoords) => {
    const newState: RiderLocationState = {
      locationName: name,
      coords,
      accuracy: 10,
      isGpsActive: true,
    };
    setLocationState(newState);
    setLastUpdated(new Date());
    await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, name);
    await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
  };

  useEffect(() => {
    // Initial auto-detect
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

  // Periodic auto GPS tracking when rider is online (every 45s)
  useEffect(() => {
    if (!isOnline) {
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }

    timerRef.current = setInterval(() => {
      detectRiderLocation().then((loc) => {
        setLocationState(loc);
        setLastUpdated(new Date());
      });
    }, 45000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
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
    setManualLocation,
  };
}
