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
