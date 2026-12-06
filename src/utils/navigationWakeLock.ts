import { Platform } from 'react-native';

const NAV_KEEP_AWAKE_TAG = 'dumri-active-navigation';
let webWakeLockSentinel: any = null;

/**
 * Keeps the rider's mobile or web screen awake while active turn-by-turn navigation is running
 * (matches Google Maps / Grab Driver behavior so screen never locks mid-ride).
 */
export async function activateNavigationWakeLock(): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && (navigator as any).wakeLock?.request) {
      try {
        if (!webWakeLockSentinel || webWakeLockSentinel.released) {
          webWakeLockSentinel = await (navigator as any).wakeLock.request('screen');
        }
      } catch {}
    }
    return;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const KeepAwake = require('expo-keep-awake');
    if (typeof KeepAwake?.activateKeepAwakeAsync === 'function') {
      await KeepAwake.activateKeepAwakeAsync(NAV_KEEP_AWAKE_TAG);
    } else if (typeof KeepAwake?.activateKeepAwake === 'function') {
      KeepAwake.activateKeepAwake(NAV_KEEP_AWAKE_TAG);
    }
  } catch (err) {
    console.warn('Navigation wake lock activation note:', err);
  }
}

/**
 * Releases screen wake lock cleanly when navigation ends or screen unmounts.
 */
export async function deactivateNavigationWakeLock(): Promise<void> {
  if (Platform.OS === 'web') {
    if (webWakeLockSentinel) {
      try {
        await webWakeLockSentinel.release();
      } catch {}
      webWakeLockSentinel = null;
    }
    return;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const KeepAwake = require('expo-keep-awake');
    if (typeof KeepAwake?.deactivateKeepAwake === 'function') {
      await KeepAwake.deactivateKeepAwake(NAV_KEEP_AWAKE_TAG);
    }
  } catch (err) {
    console.warn('Navigation wake lock release note:', err);
  }
}
