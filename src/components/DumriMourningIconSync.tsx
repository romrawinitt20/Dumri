import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import {
  getCurrentAppIcon,
  isDynamicAppIconSupported,
  setAppIcon,
  type DumriAppIconName,
} from '../../modules/dumri-app-icon';
import { FeatureFlagService } from '../services/featureFlagService';
import { useMourningLogoMode } from '../hooks/useMourningLogoMode';

/**
 * Headless runtime host mounted once in RootLayout.
 * Synchronizes the native Home Screen app icon with MOURNING_LOGO_MODE:
 * - Android: switches activity-alias strictly when moving to 'background'
 *   so active users are never interrupted mid-session.
 * - iOS: applies alternateIconName when active and state differs.
 */
export function DumriMourningIconSync() {
  const mourningMode = useMourningLogoMode();
  const desiredIconRef = useRef<DumriAppIconName>(mourningMode ? 'mourning' : 'default');
  desiredIconRef.current = mourningMode ? 'mourning' : 'default';

  const syncInFlightRef = useRef(false);

  const syncNativeIconSafely = useCallback(async (target: DumriAppIconName) => {
    if (Platform.OS === 'web' || !isDynamicAppIconSupported()) return;
    if (syncInFlightRef.current) return;

    syncInFlightRef.current = true;
    try {
      const current = await getCurrentAppIcon();
      if (current !== target) {
        await setAppIcon(target);
      }
    } catch {
      // Best-effort sync; fail safely without interrupting UX
    } finally {
      syncInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void FeatureFlagService.fetchFlags(false);

    if (Platform.OS === 'ios' && AppState.currentState === 'active') {
      void syncNativeIconSafely(mourningMode ? 'mourning' : 'default');
    }
  }, [mourningMode, syncNativeIconSafely]);

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const handleAppStateChange = (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        void FeatureFlagService.fetchFlags(false).then(() => {
          if (Platform.OS === 'ios') {
            return syncNativeIconSafely(desiredIconRef.current);
          }
          return undefined;
        });
        return;
      }

      if (Platform.OS === 'android' && nextState === 'background') {
        void syncNativeIconSafely(desiredIconRef.current);
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, [syncNativeIconSafely]);

  return null;
}
