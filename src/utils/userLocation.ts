import { useState, useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';

const STORAGE_KEY_LOCATION = 'dumri_user_location_name';

/**
 * Approximate district reverse geocoding for Bangkok / Thailand coordinates
 */
function approximateDistrict(lat: number, lng: number): string {
  // Ari / Phaya Thai ~ (13.77-13.80, 100.53-100.55)
  if (lat >= 13.765 && lat <= 13.805 && lng >= 100.525 && lng <= 100.555) {
    return 'อารีย์, พญาไท';
  }
  // Chatuchak ~ (13.80-13.84, 100.54-100.58)
  if (lat > 13.805 && lat <= 13.85 && lng >= 100.53 && lng <= 100.58) {
    return 'จตุจักร, กรุงเทพฯ';
  }
  // Siam / Ratchathewi ~ (13.74-13.765, 100.52-100.55)
  if (lat >= 13.735 && lat < 13.765 && lng >= 100.52 && lng <= 100.55) {
    return 'สยาม, ราชเทวี';
  }
  // Sukhumvit / Watthana ~ (13.72-13.75, 100.55-100.60)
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
  return `ตำแหน่งปัจจุบัน (${lat.toFixed(2)}, ${lng.toFixed(2)})`;
}

export async function detectCurrentLocation(): Promise<string> {
  try {
    // 1. Try browser navigator.geolocation on Web
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          timeout: 5000,
          enableHighAccuracy: true,
        });
      });

      const { latitude, longitude } = position.coords;
      const detectedName = approximateDistrict(latitude, longitude);
      await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
      return detectedName;
    }

    // 2. Try expo-location on Native
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude } = loc.coords;
      const detectedName = approximateDistrict(latitude, longitude);
      await AsyncStorage.setItem(STORAGE_KEY_LOCATION, detectedName);
      return detectedName;
    }
  } catch (e) {
    // Fallback or permission dismissed
  }

  // Check saved or default to "ตำแหน่งปัจจุบัน"
  const saved = await AsyncStorage.getItem(STORAGE_KEY_LOCATION);
  return saved || 'ตำแหน่งปัจจุบัน';
}

export function useUserLocation() {
  const [locationName, setLocationName] = useState<string>('กำลังระบุตำแหน่ง...');
  const [loading, setLoading] = useState(true);

  const refreshLocation = async () => {
    setLoading(true);
    const loc = await detectCurrentLocation();
    setLocationName(loc);
    setLoading(false);
  };

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY_LOCATION).then((saved) => {
      if (saved) setLocationName(saved);
      refreshLocation();
    });
  }, []);

  return {
    locationName,
    loading,
    refreshLocation,
  };
}
