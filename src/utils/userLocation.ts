import { useState, useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';

const STORAGE_KEY_LOCATION = 'dumri_user_location_name';
const STORAGE_KEY_COORDS = 'dumri_user_location_coords';

export interface LocationCoords {
  lat: number;
  lng: number;
}

export interface UserLocationState {
  locationName: string;
  coords: LocationCoords;
}

// Default fallback location: Ari Soi 1 (Phaya Thai, Bangkok)
export const DEFAULT_LOCATION: UserLocationState = {
  locationName: 'อารีย์, กรุงเทพฯ',
  coords: { lat: 13.7797, lng: 100.5447 },
};

/**
 * Approximate district reverse geocoding for Bangkok / Thailand coordinates
 */
export function approximateDistrict(lat: number, lng: number): string {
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
  return `ตำแหน่ง GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
}

export async function detectCurrentLocation(): Promise<UserLocationState> {
  try {
    // 1. Try browser navigator.geolocation on Web
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          timeout: 6000,
          enableHighAccuracy: true,
        });
      });

      const { latitude, longitude } = position.coords;
      const detectedName = approximateDistrict(latitude, longitude);
      const coords: LocationCoords = {
        lat: Number(latitude.toFixed(4)),
        lng: Number(longitude.toFixed(4)),
      };
      await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(coords));
      return { locationName: detectedName, coords };
    }

    // 2. Try expo-location on Native
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude } = loc.coords;
      const detectedName = approximateDistrict(latitude, longitude);
      const coords: LocationCoords = {
        lat: Number(latitude.toFixed(4)),
        lng: Number(longitude.toFixed(4)),
      };
      await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(coords));
      return { locationName: detectedName, coords };
    }
  } catch (e) {
    // Fallback or permission dismissed
  }

  // Check saved or default
  try {
    const savedName = await AsyncStorage.getItem(STORAGE_KEY_LOCATION);
    const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_COORDS);
    if (savedName && savedCoordsRaw) {
      return {
        locationName: savedName,
        coords: JSON.parse(savedCoordsRaw),
      };
    }
  } catch {}

  return DEFAULT_LOCATION;
}

export function useUserLocation() {
  const [locationState, setLocationState] = useState<UserLocationState>(DEFAULT_LOCATION);
  const [loading, setLoading] = useState(true);

  const refreshLocation = async () => {
    setLoading(true);
    const loc = await detectCurrentLocation();
    setLocationState(loc);
    setLoading(false);
  };

  const setManualLocation = async (name: string, coords: LocationCoords) => {
    const newState: UserLocationState = { locationName: name, coords };
    setLocationState(newState);
    await AsyncStorage.setItem(STORAGE_KEY_LOCATION, name);
    await AsyncStorage.setItem(STORAGE_KEY_COORDS, JSON.stringify(coords));
  };

  useEffect(() => {
    // Load saved first, then attempt live detect
    AsyncStorage.multiGet([STORAGE_KEY_LOCATION, STORAGE_KEY_COORDS]).then(([namePair, coordsPair]) => {
      if (namePair[1] && coordsPair[1]) {
        try {
          setLocationState({
            locationName: namePair[1],
            coords: JSON.parse(coordsPair[1]),
          });
        } catch {}
      }
      refreshLocation();
    });
  }, []);

  return {
    locationName: locationState.locationName,
    coords: locationState.coords,
    loading,
    refreshLocation,
    setManualLocation,
  };
}
