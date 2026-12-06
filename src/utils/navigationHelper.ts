import { Linking, Platform, Alert } from 'react-native';

export interface GpsNavigationDestination {
  name?: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
}

export interface GpsNavigationOrigin {
  lat?: number | null;
  lng?: number | null;
  address?: string | null;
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
  if (typeof dest.lat === 'number' && typeof dest.lng === 'number' && Number.isFinite(dest.lat) && Number.isFinite(dest.lng) && (dest.lat !== 0 || dest.lng !== 0)) {
    destStr = `${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`;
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
  if (typeof origin?.lat === 'number' && typeof origin?.lng === 'number' && Number.isFinite(origin.lat) && Number.isFinite(origin.lng) && (origin.lat !== 0 || origin.lng !== 0)) {
    originParam = `&origin=${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`;
  } else if (origin?.address && origin.address.trim()) {
    originParam = `&origin=${encodeURIComponent(origin.address.trim())}`;
  }

  // Android Google Maps Navigation Intent:
  // mode=l -> Two-wheeler (มอเตอร์ไซค์ — หลีกเลี่ยงทางด่วน/สะพานห้ามมอเตอร์ไซค์)
  // mode=d -> Driving (รถยนต์)
  const androidModeFlag = vehicleMode === 'car' ? 'd' : 'l';
  const androidIntentUrl = `google.navigation:q=${nativeDestParam}&mode=${androidModeFlag}&hl=th`;
  const androidDrivingFallbackUrl = `google.navigation:q=${nativeDestParam}&mode=d&hl=th`;

  // Universal Web / App Link (dir_action=navigate launches active turn-by-turn navigation in Thai)
  const universalUrl = `https://www.google.com/maps/dir/?api=1${originParam}&destination=${nativeDestParam}&travelmode=driving&dir_action=navigate&hl=th`;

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
    try {
      const canOpen = await Linking.canOpenURL(androidIntentUrl);
      if (canOpen) {
        await Linking.openURL(androidIntentUrl);
        return;
      }
      if (androidIntentUrl !== androidDrivingFallbackUrl) {
        const canOpenDrive = await Linking.canOpenURL(androidDrivingFallbackUrl);
        if (canOpenDrive) {
          await Linking.openURL(androidDrivingFallbackUrl);
          return;
        }
      }
    } catch {}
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
