import { Linking, Platform, Alert } from 'react-native';

export interface GpsNavigationDestination {
  name?: string;
  address?: string;
  lat?: number | string | null;
  lng?: number | string | null;
}

export interface GpsNavigationOrigin {
  lat?: number | string | null;
  lng?: number | string | null;
  address?: string | null;
}

export function parseValidCoord(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(n) || n === 0) return null;
  return n;
}

export function resolveVerifiedNavCoords(
  point: GpsNavigationDestination,
  fallbackAddress?: string
): {
  lat: number | null;
  lng: number | null;
  hasExactCoords: boolean;
  label: string;
} {
  const lat = parseValidCoord(point.lat);
  const lng = parseValidCoord(point.lng);
  const hasExactCoords =
    lat !== null &&
    lng !== null &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;
  const label =
    [point.name, point.address || fallbackAddress].filter(Boolean).join(' • ') ||
    'จุดหมายปลายทาง';
  return {
    lat: hasExactCoords ? lat : null,
    lng: hasExactCoords ? lng : null,
    hasExactCoords,
    label,
  };
}

export type NavigationVehicleMode = 'bike' | 'car';

/**
 * Builds Google Maps turn-by-turn live GPS navigation URLs.
 * - Android supports Google Maps Two-Wheeler / Motorcycle mode (`mode=l`) vs Car (`mode=d`) in Thailand
 * - Automatically sets Thai language (`hl=th`) and active GPS turn-by-turn (`dir_action=navigate`)
 */
export function buildGpsNavigationUrls(
  dest: GpsNavigationDestination,
  origin?: GpsNavigationOrigin | null,
  vehicleMode: NavigationVehicleMode = 'bike'
) {
  let destStr = '';
  let isCoordDest = false;
  const destLat = parseValidCoord(dest.lat);
  const destLng = parseValidCoord(dest.lng);
  if (destLat !== null && destLng !== null) {
    destStr = `${destLat.toFixed(6)},${destLng.toFixed(6)}`;
    isCoordDest = true;
  } else {
    destStr = [dest.name, dest.address].filter(Boolean).join(' ') || 'อำเภอศรีธาตุ อุดรธานี';
  }

  // Android/iOS native map intents expect raw "lat,lng" (unencoded comma) for coordinates,
  // and URL-encoded text only when navigating by place name/address.
  const encodedDest = encodeURIComponent(destStr);
  const nativeDestParam = isCoordDest ? destStr : encodedDest;

  // If origin is provided and valid, include it for web preview; Android intent always starts from live GPS
  let originParam = '';
  const originLat = parseValidCoord(origin?.lat);
  const originLng = parseValidCoord(origin?.lng);
  if (originLat !== null && originLng !== null) {
    originParam = `&origin=${originLat.toFixed(6)},${originLng.toFixed(6)}`;
  } else if (origin?.address && origin.address.trim()) {
    originParam = `&origin=${encodeURIComponent(origin.address.trim())}`;
  }

  // Android Google Maps Navigation Intent (official spec: q + mode only so mode=l parses reliably):
  // mode=l -> Two-wheeler (มอเตอร์ไซค์ — หลีกเลี่ยงทางด่วน/สะพานห้ามมอเตอร์ไซค์)
  // mode=d -> Driving (รถยนต์)
  const androidModeFlag = vehicleMode === 'car' ? 'd' : 'l';
  const androidIntentUrl = `google.navigation:q=${nativeDestParam}&mode=${androidModeFlag}`;
  const androidDrivingFallbackUrl = `google.navigation:q=${nativeDestParam}&mode=d`;

  // Universal Web / App Link (dir_action=navigate launches active turn-by-turn navigation in Thai)
  const webTravelMode = vehicleMode === 'car' ? 'driving' : 'two-wheeler';
  const universalUrl = `https://www.google.com/maps/dir/?api=1${originParam}&destination=${nativeDestParam}&travelmode=${webTravelMode}&dir_action=navigate&hl=th`;

  // iOS Native Google Maps URL scheme (Thai language)
  const iosAppUrl = `comgooglemaps://?daddr=${nativeDestParam}&directionsmode=driving&hl=th`;

  // Apple Maps fallback (if Google Maps app is not installed on iOS)
  const appleMapsUrl = `maps://?daddr=${nativeDestParam}&dirflg=d`;

  return {
    destStr,
    encodedDest,
    vehicleMode,
    androidModeFlag,
    universalUrl,
    androidIntentUrl,
    androidDrivingFallbackUrl,
    iosAppUrl,
    appleMapsUrl,
  };
}

/**
 * Launches live GPS turn-by-turn navigation in Google Maps directly with Thai voice guidance
 * and vehicle-specific routing (Motorcycle `mode=l` vs Car `mode=d`).
 */
export async function launchGoogleMapsGpsNavigation(
  dest: GpsNavigationDestination,
  origin?: GpsNavigationOrigin | null,
  vehicleMode: NavigationVehicleMode = 'bike'
): Promise<void> {
  const {
    destStr,
    universalUrl,
    androidIntentUrl,
    androidDrivingFallbackUrl,
    iosAppUrl,
    appleMapsUrl,
  } = buildGpsNavigationUrls(dest, origin, vehicleMode);

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(universalUrl, '_blank', 'noopener,noreferrer');
    return;
  }

  if (Platform.OS === 'android') {
    // On Android 11+ (API 30+), Linking.canOpenURL('google.navigation:...') returns false
    // unless <queries> is in the compiled manifest. Call Linking.openURL directly inside try/catch!
    try {
      await Linking.openURL(androidIntentUrl);
      return;
    } catch {}
    if (androidIntentUrl !== androidDrivingFallbackUrl) {
      try {
        await Linking.openURL(androidDrivingFallbackUrl);
        return;
      } catch {}
    }
  } else if (Platform.OS === 'ios') {
    try {
      const canOpenGoogle = await Linking.canOpenURL(iosAppUrl);
      if (canOpenGoogle) {
        await Linking.openURL(iosAppUrl);
        return;
      }
      const canOpenApple = await Linking.canOpenURL(appleMapsUrl);
      if (canOpenApple) {
        await Linking.openURL(appleMapsUrl);
        return;
      }
    } catch {}
  }

  try {
    await Linking.openURL(universalUrl);
  } catch {
    Alert.alert(
      'เปิดระบบนำทาง GPS',
      `ไม่สามารถเปิดแอปนำทางได้ กรุณาค้นหาปลายทางใน Google Maps: ${destStr}`
    );
  }
}
