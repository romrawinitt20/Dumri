import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { APP_VARIANT } from '../config/appVariant';
import { registerForPushNotificationsAsync } from './notificationService';
import {
  hasNativeOrderAlertSound,
  hasVerifiedNativeOrderAlertSound,
  setupBackgroundAudioAndChannel,
} from './orderVoiceAlertService';
import { hasNativeSosAlertSound } from './sosAlertSoundService';

export type PushAppVariant = 'customer' | 'merchant' | 'rider' | 'admin';

export const STORAGE_KEY_PUSH_TOKEN = 'dumri_registered_push_token_v2';
const FALLBACK_EAS_PROJECT_ID = '9afbeb83-b530-4abb-9ea3-c221d06dbe2d';
const registeredThisBootSet = new Set<string>();

type CachedPushToken = {
  userId: number;
  token: string;
  appVariant: PushAppVariant;
  supportsCustomSound?: boolean;
  updatedAt: number;
};

let lastRegisterAttemptKey = '';
let lastRegisterAttemptAt = 0;

/**
 * Ensures Android MAX-importance channels & runtime POST_NOTIFICATIONS permission,
 * then silently requests & registers an Expo Push Token (FCM/APNs) when native config exists.
 *
 * Safe on legacy APK/AAB builds without google-services.json: catches Firebase initialization
 * errors silently without disrupting UI or runtime flows.
 */
export async function registerDevicePushToken(
  userId: number,
  appVariant: PushAppVariant
): Promise<string | null> {
  if (!Number.isFinite(userId) || userId <= 0) return null;

  const attemptKey = `${userId}:${appVariant}`;
  const now = Date.now();
  if (lastRegisterAttemptKey === attemptKey && now - lastRegisterAttemptAt < 10_000) {
    return null;
  }
  lastRegisterAttemptKey = attemptKey;
  lastRegisterAttemptAt = now;

  // 1. Always set up MAX-priority Android notification channel & request POST_NOTIFICATIONS
  try {
    await setupBackgroundAudioAndChannel();
  } catch {}

  const permStatus = await registerForPushNotificationsAsync();
  if (permStatus !== 'granted') {
    return null;
  }

  // 2. Remote push tokens are native-only (Android FCM / iOS APNs)
  if (Platform.OS === 'web') {
    return null;
  }

  // 3. Resolve Expo Push Token (gracefully skips on older APKs without google-services.json)
  let expoPushToken = '';
  try {
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ||
      (Constants as any)?.easConfig?.projectId ||
      FALLBACK_EAS_PROJECT_ID;

    const tokenResp = await Notifications.getExpoPushTokenAsync({
      projectId: String(projectId),
    });
    expoPushToken = String(tokenResp?.data || '').trim();
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    console.info('[PushToken] Remote push unavailable on this build yet:', msg.slice(0, 140));
    return null;
  }

  if (
    !expoPushToken ||
    !(expoPushToken.startsWith('ExponentPushToken[') || expoPushToken.startsWith('ExpoPushToken['))
  ) {
    return null;
  }

  const supportsCustomSound =
    (Platform.OS === 'android'
      ? hasVerifiedNativeOrderAlertSound()
      : hasNativeOrderAlertSound()) || hasNativeSosAlertSound();

  // 4. Register on Supabase via RPC (always refresh once per boot so deactivated multi-app tokens self-heal immediately)
  try {
    const rawCached = await AsyncStorage.getItem(STORAGE_KEY_PUSH_TOKEN);
    const cached: CachedPushToken | null = rawCached ? JSON.parse(rawCached) : null;
    const isFreshSame =
      registeredThisBootSet.has(attemptKey) &&
      cached &&
      Number(cached.userId) === Number(userId) &&
      cached.token === expoPushToken &&
      cached.appVariant === appVariant &&
      Boolean(cached.supportsCustomSound) === supportsCustomSound &&
      now - Number(cached.updatedAt || 0) < 30 * 60 * 1000;

    if (isFreshSame) {
      return expoPushToken;
    }
  } catch {}

  try {
    const deviceName =
      String(Constants.deviceName || `${Platform.OS}-${appVariant}`).trim().slice(0, 120) || null;
    const { data, error } = await supabase.rpc('fn_register_push_token', {
      p_token: expoPushToken,
      p_app_variant: appVariant,
      p_platform: Platform.OS === 'ios' ? 'ios' : 'android',
      p_device_name: deviceName,
      p_supports_custom_sound: supportsCustomSound,
    });

    if (error) {
      console.warn('[PushToken] fn_register_push_token error:', error.message);
      return null;
    }

    if (data !== false) {
      registeredThisBootSet.add(attemptKey);
      const payload: CachedPushToken = {
        userId: Number(userId),
        token: expoPushToken,
        appVariant,
        supportsCustomSound,
        updatedAt: now,
      };
      await AsyncStorage.setItem(STORAGE_KEY_PUSH_TOKEN, JSON.stringify(payload)).catch(() => {});
      return expoPushToken;
    }
  } catch (err: any) {
    console.warn('[PushToken] Register RPC exception:', err?.message);
  }

  return null;
}

/**
 * Deactivate this device's push token on logout so the next user never receives old pushes.
 */
export async function unregisterDevicePushToken(): Promise<void> {
  let cachedToken: string | null = null;
  let cachedVariant: PushAppVariant | null = APP_VARIANT !== 'all' ? APP_VARIANT : null;
  try {
    const rawCached = await AsyncStorage.getItem(STORAGE_KEY_PUSH_TOKEN);
    if (rawCached) {
      const parsed = JSON.parse(rawCached) as Partial<CachedPushToken>;
      if (parsed?.token) cachedToken = String(parsed.token);
      if (
        parsed?.appVariant === 'customer' ||
        parsed?.appVariant === 'merchant' ||
        parsed?.appVariant === 'rider' ||
        parsed?.appVariant === 'admin'
      ) {
        cachedVariant = parsed.appVariant;
      }
    }
  } catch {}

  try {
    await supabase.rpc('fn_unregister_push_token', {
      p_token: cachedToken,
      p_app_variant: cachedVariant,
    });
  } catch {}

  try {
    await AsyncStorage.removeItem(STORAGE_KEY_PUSH_TOKEN);
  } catch {}
  registeredThisBootSet.clear();
  lastRegisterAttemptKey = '';
  lastRegisterAttemptAt = 0;
}
