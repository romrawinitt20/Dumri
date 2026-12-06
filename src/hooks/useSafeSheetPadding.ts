import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Returns safe bottom padding for bottom-anchored Modals / Bottom Sheets / Modal Footers
 * so action buttons NEVER get buried behind Android 15 edge-to-edge navigation bars,
 * Samsung Galaxy Tab persistent taskbars, or iOS home indicators.
 */
export function useSafeSheetPadding(extra = 16): number {
  const insets = useSafeAreaInsets();
  if (Platform.OS === 'web') {
    return Math.max(20, extra + 4);
  }
  const minSafeBottom = Platform.OS === 'android' ? 48 : 20;
  return Math.max(insets.bottom || 0, minSafeBottom) + extra;
}

/**
 * Returns safe bottom padding for bottom tab bars so icons and labels stay cleanly
 * above Android 15+ edge-to-edge navigation bars, Samsung One UI persistent taskbars,
 * and iOS home indicators without clipping.
 */
export function getSafeTabBarPaddingBottom(insetsBottom: number): number {
  if (Platform.OS === 'web') {
    return 10;
  }
  const safeBottom = Math.max(0, Number(insetsBottom) || 0);
  if (Platform.OS === 'ios') {
    return Math.max(20, safeBottom);
  }
  return safeBottom > 0 ? safeBottom + 12 : 12;
}
