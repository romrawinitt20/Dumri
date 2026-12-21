import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';

const CHUNK_SIZE = 1800;

async function readNativeSecureValue(key: string): Promise<string | null> {
  try {
    const chunkCountRaw = await SecureStore.getItemAsync(`${key}__chunks`);
    if (chunkCountRaw) {
      const count = Number(chunkCountRaw);
      if (Number.isInteger(count) && count > 0) {
        const parts: string[] = [];
        for (let i = 0; i < count; i++) {
          const part = await SecureStore.getItemAsync(`${key}__chunk_${i}`);
          if (part === null) {
            parts.length = 0;
            break;
          }
          parts.push(part);
        }
        if (parts.length === count) {
          return parts.join('');
        }
      }
    }
    const single = await SecureStore.getItemAsync(key);
    if (single !== null) return single;
  } catch {}

  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function writeNativeSecureValue(key: string, value: string): Promise<void> {
  // Always clear stale chunks first
  await removeNativeSecureValue(key);

  let secureSaved = false;
  try {
    if (value.length <= CHUNK_SIZE) {
      await SecureStore.setItemAsync(key, value);
    } else {
      const chunks: string[] = [];
      for (let i = 0; i < value.length; i += CHUNK_SIZE) {
        chunks.push(value.slice(i, i + CHUNK_SIZE));
      }
      await SecureStore.setItemAsync(`${key}__chunks`, String(chunks.length));
      for (let i = 0; i < chunks.length; i++) {
        await SecureStore.setItemAsync(`${key}__chunk_${i}`, chunks[i]);
      }
    }
    secureSaved = true;
  } catch {
    // Fallback cleanly to AsyncStorage only if Android Keystore / SecureStore throws
  }

  if (secureSaved) {
    // Wipe any legacy plaintext copy so auth/refresh tokens stay exclusively in encrypted SecureStore
    try {
      await AsyncStorage.removeItem(key);
    } catch {}
    return;
  }

  try {
    await AsyncStorage.setItem(key, value);
  } catch {}
}

async function removeNativeSecureValue(key: string): Promise<void> {
  try {
    const chunkCountRaw = await SecureStore.getItemAsync(`${key}__chunks`);
    if (chunkCountRaw) {
      const count = Number(chunkCountRaw);
      if (Number.isInteger(count) && count > 0) {
        for (let i = 0; i < count; i++) {
          await SecureStore.deleteItemAsync(`${key}__chunk_${i}`).catch(() => {});
        }
      }
      await SecureStore.deleteItemAsync(`${key}__chunks`).catch(() => {});
    }
    await SecureStore.deleteItemAsync(key).catch(() => {});
  } catch {}

  try {
    await AsyncStorage.removeItem(key);
  } catch {}
}

const ExpoSecureStoreAdapter = {
  getItem: (key: string) => {
    if (Platform.OS === 'web') {
      try {
        if (typeof localStorage !== 'undefined') {
          return Promise.resolve(localStorage.getItem(key));
        }
      } catch {
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    }
    return readNativeSecureValue(key);
  },
  setItem: (key: string, value: string) => {
    if (Platform.OS === 'web') {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(key, value);
        }
      } catch {}
      return Promise.resolve();
    }
    return writeNativeSecureValue(key, value);
  },
  removeItem: (key: string) => {
    if (Platform.OS === 'web') {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(key);
        }
      } catch {}
      return Promise.resolve();
    }
    return removeNativeSecureValue(key);
  },
};

export const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://yenzejmpdxbocgqpvogu.supabase.co';
export const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  'sb_publishable_SgkI9eW5A5VxcR4BrG9Wwg_oCaccrNi';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: ExpoSecureStoreAdapter,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === 'web',
    flowType: 'pkce',
  },
});

if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (nextState) => {
    try {
      if (nextState === 'active') {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    } catch {}
  });
}
