import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';
import {
  getActiveOrderAlertChannelConfig,
  hasNativeOrderAlertSound,
  setupBackgroundAudioAndChannel,
} from './orderVoiceAlertService';
import { registerDevicePushToken, STORAGE_KEY_PUSH_TOKEN } from './pushTokenService';

export type ReadinessRole = 'merchant' | 'rider';

export interface WorkReadinessGateEvaluation {
  isReadyToWork: boolean;
  mustOpenHardGate: boolean;
  showBatteryReminder: boolean;
  blockingReason: 'none' | 'permission_missing' | 'channel_muted';
}

export interface AlertReadinessState extends WorkReadinessGateEvaluation {
  notificationStatus: 'granted' | 'denied' | 'undetermined';
  canAskNotificationAgain: boolean;
  channelHealthy: boolean;
  batteryPromptAcknowledged: boolean;
  hasNativeCustomVoiceBuild: boolean;
  hasPushTokenRegistered: boolean;
  checkedAt: number;
}

const LEGACY_STORAGE_KEY_PUSH_TOKEN = 'dumri_registered_push_token_v1';

function batteryAckStorageKey(role: ReadinessRole, userId: number): string {
  return `dumri_battery_ack_${role}_${userId}`;
}

/**
 * Pure evaluator (unit-testable) for whether a Merchant or Rider is allowed
 * to open shop / go online without missing incoming order alerts.
 */
export function evaluateWorkReadinessGate(input: {
  platformOs: string;
  notificationStatus: string;
  channelHealthy: boolean;
  batteryPromptAcknowledged: boolean;
}): WorkReadinessGateEvaluation {
  const os = String(input.platformOs || '').toLowerCase();
  if (os === 'web') {
    return {
      isReadyToWork: true,
      mustOpenHardGate: false,
      showBatteryReminder: false,
      blockingReason: 'none',
    };
  }

  const permGranted = input.notificationStatus === 'granted';
  if (!permGranted) {
    return {
      isReadyToWork: false,
      mustOpenHardGate: true,
      showBatteryReminder: os === 'android' && !input.batteryPromptAcknowledged,
      blockingReason: 'permission_missing',
    };
  }

  if (!input.channelHealthy) {
    return {
      isReadyToWork: false,
      mustOpenHardGate: true,
      showBatteryReminder: os === 'android' && !input.batteryPromptAcknowledged,
      blockingReason: 'channel_muted',
    };
  }

  return {
    isReadyToWork: true,
    mustOpenHardGate: false,
    showBatteryReminder: os === 'android' && !input.batteryPromptAcknowledged,
    blockingReason: 'none',
  };
}

export async function checkAlertReadiness(
  role: ReadinessRole,
  userId: number
): Promise<AlertReadinessState> {
  const hasNativeCustomVoiceBuild = hasNativeOrderAlertSound();

  if (Platform.OS === 'web') {
    let webStatus: 'granted' | 'denied' | 'undetermined' = 'granted';
    if (typeof window !== 'undefined' && 'Notification' in window) {
      const p = Notification.permission;
      webStatus = p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'undetermined';
    }
    const evalRes = evaluateWorkReadinessGate({
      platformOs: 'web',
      notificationStatus: webStatus,
      channelHealthy: true,
      batteryPromptAcknowledged: true,
    });
    return {
      ...evalRes,
      notificationStatus: webStatus,
      canAskNotificationAgain: webStatus === 'undetermined',
      channelHealthy: true,
      batteryPromptAcknowledged: true,
      hasNativeCustomVoiceBuild,
      hasPushTokenRegistered: false,
      checkedAt: Date.now(),
    };
  }

  let notificationStatus: 'granted' | 'denied' | 'undetermined' = 'undetermined';
  let canAskNotificationAgain = true;
  let channelHealthy = true;

  try {
    const perm = await Notifications.getPermissionsAsync();
    if (perm?.granted || perm?.status === 'granted') {
      notificationStatus = 'granted';
    } else if (perm?.status === 'denied') {
      notificationStatus = 'denied';
    } else {
      notificationStatus = 'undetermined';
    }
    if (typeof perm?.canAskAgain === 'boolean') {
      canAskNotificationAgain = perm.canAskAgain;
    }
  } catch (err: any) {
    console.warn('[AlertReadiness] getPermissionsAsync note:', err?.message);
  }

  if (notificationStatus === 'granted' && Platform.OS === 'android') {
    try {
      await setupBackgroundAudioAndChannel();
      const chCfg = getActiveOrderAlertChannelConfig();
      if (typeof Notifications.getNotificationChannelAsync === 'function') {
        const ch = await Notifications.getNotificationChannelAsync(chCfg.channelId);
        if (ch && typeof ch.importance === 'number') {
          channelHealthy =
            ch.importance !== Notifications.AndroidImportance.NONE &&
            ch.importance >= Notifications.AndroidImportance.HIGH;
        }
      }
    } catch (err: any) {
      console.warn('[AlertReadiness] channel check note:', err?.message);
      channelHealthy = true;
    }
  }

  let batteryPromptAcknowledged = Platform.OS !== 'android';
  if (Platform.OS === 'android' && userId > 0) {
    try {
      const ack = await AsyncStorage.getItem(batteryAckStorageKey(role, userId));
      batteryPromptAcknowledged = ack === '1';
    } catch {}
  }

  let hasPushTokenRegistered = false;
  try {
    const rawTok =
      (await AsyncStorage.getItem(STORAGE_KEY_PUSH_TOKEN)) ||
      (await AsyncStorage.getItem(LEGACY_STORAGE_KEY_PUSH_TOKEN));
    if (rawTok) {
      const parsed = JSON.parse(rawTok);
      if (Number(parsed?.userId) === Number(userId) && parsed?.token) {
        hasPushTokenRegistered = true;
      }
    }
  } catch {}

  const evalRes = evaluateWorkReadinessGate({
    platformOs: Platform.OS,
    notificationStatus,
    channelHealthy,
    batteryPromptAcknowledged,
  });

  return {
    ...evalRes,
    notificationStatus,
    canAskNotificationAgain,
    channelHealthy,
    batteryPromptAcknowledged,
    hasNativeCustomVoiceBuild,
    hasPushTokenRegistered,
    checkedAt: Date.now(),
  };
}

export async function requestNotificationPermissionForWork(
  role: ReadinessRole,
  userId: number
): Promise<AlertReadinessState> {
  if (Platform.OS !== 'web') {
    try {
      await setupBackgroundAudioAndChannel();
      const req = await Notifications.requestPermissionsAsync();
      if (req?.granted || req?.status === 'granted') {
        void registerDevicePushToken(userId, role);
      }
    } catch (err: any) {
      console.warn('[AlertReadiness] requestPermissionsAsync note:', err?.message);
    }
  } else if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      await Notification.requestPermission();
    } catch {}
  }
  return checkAlertReadiness(role, userId);
}

/**
 * Open this app's native OS Notification Settings screen (with safe fallback to App Info).
 * Uses React Native built-in Linking APIs only (100% OTA-safe on existing v7 builds).
 */
export async function openDeviceAppNotificationSettings(
  role?: ReadinessRole
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    if (Platform.OS === 'android' && typeof (Linking as any).sendIntent === 'function') {
      const pkg =
        Constants.expoConfig?.android?.package ||
        (role === 'merchant' ? 'com.dumri.merchant' : 'com.dumri.rider');
      try {
        await (Linking as any).sendIntent('android.settings.APP_NOTIFICATION_SETTINGS', [
          { key: 'android.provider.extra.APP_PACKAGE', value: pkg },
        ]);
        return true;
      } catch {}
    }
    await Linking.openSettings();
    return true;
  } catch (err: any) {
    console.warn('[AlertReadiness] openDeviceAppNotificationSettings note:', err?.message);
    return false;
  }
}

/**
 * Open Android Battery Optimization settings ("ไม่จำกัด / Unrestricted") directly,
 * with automatic fallback to native App Info screen on restrictive OEM ROMs.
 */
export async function openAndroidBatteryOptimizationSettings(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    if (Platform.OS === 'android' && typeof (Linking as any).sendIntent === 'function') {
      try {
        await (Linking as any).sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS');
        return true;
      } catch {}
    }
    await Linking.openSettings();
    return true;
  } catch (err: any) {
    console.warn('[AlertReadiness] openAndroidBatteryOptimizationSettings note:', err?.message);
    return false;
  }
}

export async function markBatteryGuidanceAcknowledged(
  role: ReadinessRole,
  userId: number
): Promise<void> {
  if (!userId || userId <= 0) return;
  try {
    await AsyncStorage.setItem(batteryAckStorageKey(role, userId), '1');
  } catch {}
}
