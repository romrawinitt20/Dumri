import { Platform } from 'react-native';
import * as Updates from 'expo-updates';

const MIN_CHECK_INTERVAL_MS = 5 * 60 * 1000;

let inFlightCheck = false;
let lastCheckedAt = 0;

export interface OtaCheckSummary {
  checked: boolean;
  fetched: boolean;
}

/**
 * Checks EAS Update in the background for the current app variant's channel + runtimeVersion.
 * Downloads updates silently for the next cold launch and NEVER forces an in-session reload
 * so active checkouts, PromptPay uploads, or rider deliveries are never interrupted.
 */
export async function checkAndFetchOtaUpdateSilently(): Promise<OtaCheckSummary> {
  if (__DEV__ || Platform.OS === 'web' || !Updates.isEnabled) {
    return { checked: false, fetched: false };
  }

  const now = Date.now();
  if (inFlightCheck || now - lastCheckedAt < MIN_CHECK_INTERVAL_MS) {
    return { checked: false, fetched: false };
  }

  inFlightCheck = true;
  lastCheckedAt = now;

  try {
    const checkResult = await Updates.checkForUpdateAsync();
    if (!checkResult.isAvailable) {
      return { checked: true, fetched: false };
    }

    await Updates.fetchUpdateAsync();
    return { checked: true, fetched: true };
  } catch (err) {
    console.warn('OTA background check skipped:', err instanceof Error ? err.message : String(err));
    return { checked: false, fetched: false };
  } finally {
    inFlightCheck = false;
  }
}

/**
 * Checks and applies an EAS Update immediately before login in DUMRI BACK so outdated
 * bundles pull critical RBAC and UI updates right away without requiring another restart.
 * Protected by timeouts so connectivity issues never block sign-in.
 */
export async function checkAndApplyUpdateBeforeLogin(
  timeoutMs = 6000
): Promise<{ checked: boolean; updated: boolean }> {
  if (__DEV__ || Platform.OS === 'web' || !Updates.isEnabled) {
    return { checked: false, updated: false };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const checkResult = await Promise.race([
      Updates.checkForUpdateAsync(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Pre-login OTA check timed out')), timeoutMs);
      }),
    ]);

    if (!checkResult?.isAvailable) {
      return { checked: true, updated: false };
    }

    if (timer) clearTimeout(timer);
    await Promise.race([
      Updates.fetchUpdateAsync(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Pre-login OTA fetch timed out')), timeoutMs * 2);
      }),
    ]);

    await Updates.reloadAsync();
    return { checked: true, updated: true };
  } catch (err) {
    console.warn(
      'Pre-login OTA check skipped:',
      err instanceof Error ? err.message : String(err)
    );
    return { checked: false, updated: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
