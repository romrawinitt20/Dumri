import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as Speech from 'expo-speech';
import { AppState, Platform, Vibration } from 'react-native';
import { scheduleLocalNotificationSafe } from './notificationService';
import { setupSosEmergencyChannels } from './sosAlertSoundService';
import { supabase } from '../lib/supabase';
import { playNativeAudio, stopNativeAudio } from './nativeAudioBridge';
import { getExpoSpeechThaiLanguage, resolveBestThaiSpeechVoice } from '../utils/speechLocale';
import {
  DUMRI_HUMAN_ORDER_VOICE_URI,
  DUMRI_RIDER_ORDER_READY_VOICE_URI,
} from '../assets/sounds/orderVoiceAudio';

/**
 * Audio Alert Service - Safe for Expo Go, Web, and Native APK
 * Uses expo-speech for native TTS, Web Speech API / HTML5 Audio for Web.
 * Does not import or require 'expo-av' to prevent 'ExponentAV native module missing' in Expo Go.
 */

export const ALERT_VOICE_TEXT = 'ออเดอดำริมาแล้วนะครับ';
export const ALERT_RIDER_READY_VOICE_TEXT = 'ออเดอร์ทำเสร็จแล้วครับ';
export const ALERT_RIDE_REQUEST_VOICE_TEXT = 'ออเดอดำริมาแล้วนะครับ';
export const ALERT_REPEAT_COUNT = 5;
export const ALERT_REPEAT_INTERVAL_MS = 2000;
export const RIDER_READY_REPEAT_COUNT = 1;
export const STORAGE_KEY_MERCHANT_IS_OPEN = 'dumri_merchant_is_open';
export const STORAGE_KEY_MERCHANT_VOICE_ENABLED = 'dumri_merchant_voice_enabled_v1';
export const STORAGE_KEY_RIDER_IS_ONLINE = 'dumri_rider_is_online';
export const STORAGE_KEY_ALERT_VOLUME = 'dumri_order_alert_volume_v1';

export const ORDER_ALERT_CHANNEL_ID = 'dumri-orders-alert-v4';
export const ORDER_ALERT_WAKEUP_CHANNEL_ID = 'dumri-orders-alert-v4-voice';
export const CHAT_ALERT_CHANNEL_ID = 'dumri-chat-alert-v2';

let verifiedAndroidCustomVoiceSound = false;
let cachedMerchantOpenMem: boolean | null = null;
let cachedRiderOnlineMem: boolean | null = null;
let cachedMerchantVoiceEnabledMem: boolean | null = null;

export function hasNativeOrderAlertSound(): boolean {
  return Boolean((Constants.expoConfig?.extra as Record<string, any> | undefined)?.hasNativeOrderAlertSound);
}

/**
 * On Android, confirms at runtime that the installed APK actually contains res/raw/dumri_order_alert.wav
 * (so OTA updates running on older APKs never register a silent/poisoned custom-sound channel).
 */
export function hasVerifiedNativeOrderAlertSound(): boolean {
  if (Platform.OS === 'android') {
    return hasNativeOrderAlertSound() && verifiedAndroidCustomVoiceSound;
  }
  return hasNativeOrderAlertSound();
}

export function getActiveOrderAlertChannelConfig(): { channelId: string; sound: string | boolean } {
  if (hasVerifiedNativeOrderAlertSound()) {
    return {
      channelId: ORDER_ALERT_WAKEUP_CHANNEL_ID,
      sound: 'dumri_order_alert.wav',
    };
  }
  return {
    channelId: ORDER_ALERT_CHANNEL_ID,
    sound: true,
  };
}

// Set of recently alerted order keys to prevent duplicate sounds within a short time window
const recentAlertedOrders = new Map<string, number>();
const RECENT_ALERT_TTL_MS = 45000; // 45 seconds (prevents dup across Realtime + notifications + polling)
const recentChatAlertKeys = new Map<string, number>();
const RECENT_CHAT_ALERT_TTL_MS = 30000; // 30 seconds (prevents double-ding across chat room & notif listener)

let isAudioConfigured = false;
let webAudioContext: any = null;

/**
 * Configure audio mode to stay active in background / screen off
 * and set up high-priority notification channel for Android.
 */
export async function setupBackgroundAudioAndChannel(): Promise<void> {
  if (isAudioConfigured) return;

  // 1. Configure Android Notification Channels with native AUDIO_ATTRIBUTES_DEFAULT
  //    (NEVER pass `sound: 'default'` without `audioAttributes`, which wipes AudioAttributes to null in expo-notifications!)
  try {
    if (Platform.OS === 'android') {
      // Remove legacy channels poisoned by null AudioAttributes / missing raw WAV on older APKs
      for (const oldCh of ['dumri-orders-alert-v2', 'dumri-orders-alert-v3', 'dumri-chat-alert-v1']) {
        Notifications.deleteNotificationChannelAsync(oldCh).catch(() => {});
      }

      await Notifications.setNotificationChannelAsync(ORDER_ALERT_CHANNEL_ID, {
        name: 'แจ้งเตือนออเดอร์ใหม่ ดำริ (ปลุกหน้าจอ & เสียงแจ้งเตือน)',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 500, 200, 500, 200, 500],
        lightColor: '#FACC15',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: true,
        enableVibrate: true,
        showBadge: true,
      });
      await Notifications.setNotificationChannelAsync(CHAT_ALERT_CHANNEL_ID, {
        name: 'ข้อความแชทออเดอร์ ดำริ (เสียงและสั่น)',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 220, 110, 240],
        lightColor: '#FACC15',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: true,
        enableVibrate: true,
        showBadge: true,
      });
      if (hasNativeOrderAlertSound()) {
        const voiceCh = await Notifications.setNotificationChannelAsync(
          ORDER_ALERT_WAKEUP_CHANNEL_ID,
          {
            name: 'แจ้งเตือนออเดอร์ใหม่ ดำริ (เสียงพูดไทยเต็มรูปแบบ)',
            importance: Notifications.AndroidImportance.MAX,
            vibrationPattern: [0, 500, 200, 500, 200, 500],
            lightColor: '#FACC15',
            lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
            bypassDnd: true,
            sound: 'dumri_order_alert.wav',
            audioAttributes: {
              usage: Notifications.AndroidAudioUsage.NOTIFICATION,
              contentType: Notifications.AndroidAudioContentType.SONIFICATION,
            },
            enableVibrate: true,
            showBadge: true,
          }
        );
        verifiedAndroidCustomVoiceSound = voiceCh?.sound === 'custom';
        if (!verifiedAndroidCustomVoiceSound) {
          Notifications.deleteNotificationChannelAsync(ORDER_ALERT_WAKEUP_CHANNEL_ID).catch(() => {});
        }
      }
    }
  } catch (err: any) {
    console.warn('setNotificationChannelAsync note:', err?.message);
  }

  // Prime in-memory flags so alert dispatch fires OS notifications synchronously on tick 0
  void OrderVoiceAlertService.isMerchantOpen();
  void OrderVoiceAlertService.isRiderOnline();
  void OrderVoiceAlertService.isMerchantVoiceEnabled();

  await setupSosEmergencyChannels();

  // 3. Ensure foreground notification handler shows alerts with sound
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
  } catch {}

  isAudioConfigured = true;
}

/**
 * Web Audio API synthesize a playful, cheerful marimba-like 4-tone chime
 * C5 -> E5 -> G5 -> C6 with bright harmonic overtones.
 */
export function playWebAudioChime(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;

  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;

    if (!webAudioContext || webAudioContext.state === 'closed') {
      webAudioContext = new AudioCtx();
    }
    if (webAudioContext.state === 'suspended') {
      webAudioContext.resume().catch(() => {});
    }

    const now = webAudioContext.currentTime;
    const notes = [
      { freq: 523.25, time: now + 0.0, dur: 0.28 }, // C5
      { freq: 659.25, time: now + 0.1, dur: 0.28 }, // E5
      { freq: 783.99, time: now + 0.2, dur: 0.32 }, // G5
      { freq: 1046.5, time: now + 0.32, dur: 0.55 }, // C6
    ];

    notes.forEach((n) => {
      const osc = webAudioContext.createOscillator();
      const gain = webAudioContext.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, n.time);

      gain.gain.setValueAtTime(0.001, n.time);
      gain.gain.exponentialRampToValueAtTime(0.45, n.time + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, n.time + n.dur);

      osc.connect(gain);
      gain.connect(webAudioContext.destination);

      osc.start(n.time);
      osc.stop(n.time + n.dur);
    });
  } catch (err: any) {
    console.warn('playWebAudioChime note:', err?.message);
  }
}

/**
 * Web Audio API crisp 2-note chat notification bell (G5 -> D6)
 */
export function playWebChatDing(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    if (!webAudioContext || webAudioContext.state === 'closed') {
      webAudioContext = new AudioCtx();
    }
    if (webAudioContext.state === 'suspended') {
      webAudioContext.resume().catch(() => {});
    }
    const now = webAudioContext.currentTime;
    const notes = [
      { freq: 783.99, time: now + 0.0, dur: 0.14 },
      { freq: 1174.66, time: now + 0.11, dur: 0.28 },
    ];
    notes.forEach((n) => {
      const osc = webAudioContext.createOscillator();
      const gain = webAudioContext.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, n.time);
      gain.gain.setValueAtTime(0.001, n.time);
      gain.gain.exponentialRampToValueAtTime(0.55, n.time + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, n.time + n.dur);
      osc.connect(gain);
      gain.connect(webAudioContext.destination);
      osc.start(n.time);
      osc.stop(n.time + n.dur);
    });
  } catch (err: any) {
    console.warn('playWebChatDing note:', err?.message);
  }
}

let activeAlertAbortId = 0;
let currentPlayingAudio: any = null;
let currentNativeSound: any = null;

/**
 * Stop any active repeating alert sequence immediately
 */
export function stopAlertSequence(): void {
  activeAlertAbortId++;
  stopNativeAudio();
  if (Platform.OS !== 'web') {
    try {
      Speech.stop().catch(() => {});
    } catch {}
  }
  if (currentPlayingAudio) {
    try {
      currentPlayingAudio.pause();
      currentPlayingAudio.currentTime = 0;
    } catch {}
    currentPlayingAudio = null;
  }
  if (currentNativeSound) {
    try {
      currentNativeSound.stopAsync().catch(() => {});
      currentNativeSound.unloadAsync().catch(() => {});
    } catch {}
    currentNativeSound = null;
  }
}

/**
 * Play an audio URI once and resolve whether audio played cleanly
 */
export function playVoiceUriOnce(
  uri: string,
  fallbackText: string = ALERT_VOICE_TEXT,
  options?: { playChime?: boolean }
): Promise<boolean> {
  return new Promise((resolve) => {
    // 1. Web Environment: play HTML5 Audio with data URI
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const AudioObj = window.Audio || (window as any).Audio;
        if (AudioObj) {
          const audio = new AudioObj(uri);
          currentPlayingAudio = audio;
          audio.volume = 1.0;
          audio.playbackRate = 1.0;

          let resolved = false;
          const finish = (ok: boolean) => {
            if (!resolved) {
              resolved = true;
              currentPlayingAudio = null;
              resolve(ok);
            }
          };

          audio.onended = () => finish(true);
          audio.onerror = () => {
            speakOriginalVoice(fallbackText).then(finish).catch(() => finish(false));
          };

          const playPromise = audio.play();
          if (playPromise !== undefined) {
            playPromise.catch(() => {
              speakOriginalVoice(fallbackText).then(finish).catch(() => finish(false));
            });
          }

          // Safety timeout (max 4.5s for audio playback)
          setTimeout(() => finish(true), 4500);
          return;
        }
      } catch (e: any) {
        console.warn('HTML5 Audio play warning:', e?.message);
      }
    }

    // 2. Native Environment (iOS/Android): Play real WAV + optional chime via hidden WebView Audio Host, then TTS fallback
    (async () => {
      try {
        const nativeRes = await playNativeAudio({
          uri,
          playChime: options?.playChime ?? false,
          timeoutMs: 6500,
        });
        if (nativeRes.played) {
          resolve(true);
          return;
        }
      } catch {}

      try {
        const spoke = await speakOriginalVoice(fallbackText);
        resolve(spoke);
      } catch (e: any) {
        console.warn('Speech synthesis note:', e?.message);
        resolve(false);
      }
    })();
  });
}

/**
 * Play authentic recorded human voice once, resolving when audio completes
 */
export function playHumanVoiceAlertOnce(): Promise<boolean> {
  return playVoiceUriOnce(DUMRI_HUMAN_ORDER_VOICE_URI, ALERT_VOICE_TEXT);
}

/**
 * Play authentic recorded voice for Rider ready alert: "ออเดอร์ทำเสร็จแล้วครับ"
 */
export function playRiderReadyVoiceAlertOnce(): Promise<boolean> {
  return playVoiceUriOnce(DUMRI_RIDER_ORDER_READY_VOICE_URI, ALERT_RIDER_READY_VOICE_TEXT);
}

/**
 * Play authentic recorded human voice alert (single play alias)
 */
export async function playHumanVoiceAlert(): Promise<boolean> {
  return playHumanVoiceAlertOnce();
}

/**
 * Play repeating alert sequence (5 times, 2 seconds interval between each)
 */
export async function playAlertSequence(
  repeats: number = ALERT_REPEAT_COUNT,
  intervalMs: number = ALERT_REPEAT_INTERVAL_MS,
  onProgress?: (current: number, total: number) => void,
  voiceUri: string = DUMRI_HUMAN_ORDER_VOICE_URI,
  fallbackText: string = ALERT_VOICE_TEXT
): Promise<{ played: boolean; method: 'web_audio' | 'webview_audio' | 'expo_speech' | 'silent' }> {
  stopAlertSequence();
  const sequenceId = ++activeAlertAbortId;
  let anyPlayed = false;
  let lastMethod: 'web_audio' | 'webview_audio' | 'expo_speech' | 'silent' = 'silent';

  for (let i = 1; i <= repeats; i++) {
    if (activeAlertAbortId !== sequenceId) break;

    onProgress?.(i, repeats);

    if (Platform.OS === 'web') {
      // 1. Play cheerful chime
      playWebAudioChime();

      // 2. Short lead-in
      await new Promise((r) => setTimeout(r, 200));
      if (activeAlertAbortId !== sequenceId) break;

      // 3. Play voice and wait for it to complete
      const ok = await playVoiceUriOnce(voiceUri, fallbackText);
      if (ok) {
        anyPlayed = true;
        lastMethod = 'web_audio';
      }
      if (activeAlertAbortId !== sequenceId) break;
    } else {
      const isAppActive = AppState.currentState === 'active';
      if (!isAppActive) {
        // Backgrounded/minimized apps throttle WebView JS; invoke native TTS first with zero 7s stall
        const spoke = await speakOriginalVoice(fallbackText);
        if (spoke) {
          anyPlayed = true;
          lastMethod = 'expo_speech';
        }
      } else {
        // Foreground: Try bundled WAV + marimba chime via hidden WebView audio host first
        const nativeRes = await playNativeAudio({
          uri: voiceUri,
          playChime: true,
          timeoutMs: 4500,
        });
        if (activeAlertAbortId !== sequenceId) break;

        if (nativeRes.played) {
          anyPlayed = true;
          lastMethod = 'webview_audio';
        } else {
          const spoke = await speakOriginalVoice(fallbackText);
          if (spoke) {
            anyPlayed = true;
            lastMethod = 'expo_speech';
          }
        }
      }
      if (activeAlertAbortId !== sequenceId) break;
    }

    // 4. Wait interval (2 seconds) before next repetition
    if (i < repeats) {
      const waitStart = Date.now();
      while (Date.now() - waitStart < intervalMs) {
        if (activeAlertAbortId !== sequenceId) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }

  if (activeAlertAbortId === sequenceId) {
    onProgress?.(0, repeats);
  }

  return { played: anyPlayed, method: lastMethod };
}

/**
 * Play repeating alert sequence for Rider food ready ("ออเดอร์ทำเสร็จแล้วครับ")
 */
export async function playRiderReadyAlertSequence(
  repeats: number = RIDER_READY_REPEAT_COUNT,
  intervalMs: number = ALERT_REPEAT_INTERVAL_MS,
  onProgress?: (current: number, total: number) => void
): Promise<void> {
  await playAlertSequence(
    repeats,
    intervalMs,
    onProgress,
    DUMRI_RIDER_ORDER_READY_VOICE_URI,
    ALERT_RIDER_READY_VOICE_TEXT
  );
}

/**
 * Speak the original Thai female voice: "ออเดอดำริมาแล้วนะครับ"
 */
export async function speakOriginalVoice(text: string = ALERT_VOICE_TEXT): Promise<boolean> {
  // 1. Try Web Speech API with Thai female voice if running on Web
  if (Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      const synth = window.speechSynthesis;
      synth.cancel(); // Stop any pending speech

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'th-TH';
      utterance.pitch = 1.0;
      utterance.rate = 1.0;
      utterance.volume = 1.0;

      const voices = synth.getVoices();
      const thaiVoices = voices.filter((v) => v.lang.startsWith('th') || v.lang.includes('TH'));
      const femaleThai = thaiVoices.find(
        (v) =>
          v.name.toLowerCase().includes('female') ||
          v.name.toLowerCase().includes('premwadee') ||
          v.name.toLowerCase().includes('achara') ||
          v.name.toLowerCase().includes('หญิง') ||
          v.name.toLowerCase().includes('google ภาษาไทย')
      );
      if (femaleThai) {
        utterance.voice = femaleThai;
      } else if (thaiVoices.length > 0) {
        utterance.voice = thaiVoices[0];
      }

      synth.speak(utterance);
      return true;
    } catch (err: any) {
      console.warn('Web SpeechSynthesis warning:', err?.message);
    }
  }

  // 2. Native Expo Speech fallback (with Android-safe locale & selected Thai voice)
  try {
    const voices = await Promise.race<Speech.Voice[]>([
      Speech.getAvailableVoicesAsync().catch(() => []),
      new Promise<Speech.Voice[]>((resolve) => setTimeout(() => resolve([]), 1200)),
    ]);
    const thaiVoiceId = resolveBestThaiSpeechVoice(voices);

    const isSpeaking = await Speech.isSpeakingAsync().catch(() => false);
    if (isSpeaking) {
      await Speech.stop().catch(() => {});
    }

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      const watchdog = setTimeout(() => finish(false), 5000);

      Speech.speak(text, {
        language: getExpoSpeechThaiLanguage(Platform.OS),
        ...(thaiVoiceId ? { voice: thaiVoiceId } : {}),
        pitch: 1.0,
        rate: 1.0,
        volume: 1.0,
        onDone: () => {
          clearTimeout(watchdog);
          finish(true);
        },
        onStopped: () => {
          clearTimeout(watchdog);
          finish(false);
        },
        onError: () => {
          clearTimeout(watchdog);
          finish(false);
        },
      });
    });
  } catch (err: any) {
    console.warn('Expo Speech.speak warning:', err?.message);
    return false;
  }
}

// Aliases for compatibility
export const speakSoftMaleVoice = speakOriginalVoice;
export const speakPlayfulMaleVoice = speakOriginalVoice;

export class OrderVoiceAlertService {
  /**
   * Prime / unlock browser audio and request notification permissions
   */
  static async primeAudioAndPermissions(): Promise<boolean> {
    await setupBackgroundAudioAndChannel();

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          if (!webAudioContext || webAudioContext.state === 'closed') {
            webAudioContext = new AudioCtx();
          }
          if (webAudioContext.state === 'suspended') {
            await webAudioContext.resume().catch(() => {});
          }
        }
      } catch {}

      if ('Notification' in window && Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {}
      }
    } else {
      try {
        await Notifications.requestPermissionsAsync();
      } catch {}
    }

    return true;
  }

  /**
   * Check if merchant shop is currently OPEN
   */
  static async isMerchantOpen(): Promise<boolean> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_MERCHANT_IS_OPEN);
      if (raw !== null) {
        const val = raw === 'true';
        cachedMerchantOpenMem = val;
        return val;
      }
      // Check active profile fallback
      const profRaw = await AsyncStorage.getItem('dumri_active_profile');
      if (profRaw) {
        const p = JSON.parse(profRaw);
        if (p.is_open !== undefined) {
          const val = Boolean(p.is_open);
          cachedMerchantOpenMem = val;
          return val;
        }
      }
      cachedMerchantOpenMem = true;
      return true; // Default open
    } catch {
      cachedMerchantOpenMem = true;
      return true;
    }
  }

  /**
   * Set merchant open status and persist
   */
  static async setMerchantOpen(isOpen: boolean): Promise<void> {
    cachedMerchantOpenMem = Boolean(isOpen);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_IS_OPEN, isOpen ? 'true' : 'false');
      if (isOpen) {
        await this.primeAudioAndPermissions();
      }
    } catch (e) {
      console.warn('Error saving merchant open status:', e);
    }
  }

  /**
   * Check whether merchant spoken voice alert is enabled (defaults to true)
   */
  static async isMerchantVoiceEnabled(): Promise<boolean> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_MERCHANT_VOICE_ENABLED);
      if (raw !== null) {
        const val = raw !== 'false';
        cachedMerchantVoiceEnabledMem = val;
        return val;
      }
      cachedMerchantVoiceEnabledMem = true;
      return true;
    } catch {
      cachedMerchantVoiceEnabledMem = true;
      return true;
    }
  }

  /**
   * Persist merchant spoken voice alert setting and stop active voice playback if muted
   */
  static async setMerchantVoiceEnabled(enabled: boolean): Promise<void> {
    cachedMerchantVoiceEnabledMem = Boolean(enabled);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_VOICE_ENABLED, enabled ? 'true' : 'false');
      if (!enabled) {
        stopAlertSequence();
      } else {
        await this.primeAudioAndPermissions();
      }
    } catch (e) {
      console.warn('Error saving merchant voice setting:', e);
    }
  }

  /**
   * Check if rider is currently ONLINE (เปิดรับงาน)
   */
  static async isRiderOnline(): Promise<boolean> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_IS_ONLINE);
      if (raw !== null) {
        const val = raw === 'true';
        cachedRiderOnlineMem = val;
        return val;
      }
      // Check active profile fallback
      const profRaw = await AsyncStorage.getItem('dumri_active_profile');
      if (profRaw) {
        const p = JSON.parse(profRaw);
        if (p.is_online !== undefined) {
          const val = Boolean(p.is_online);
          cachedRiderOnlineMem = val;
          return val;
        }
      }
      cachedRiderOnlineMem = true;
      return true; // Default online
    } catch {
      cachedRiderOnlineMem = true;
      return true;
    }
  }

  /**
   * Set rider online status and persist
   */
  static async setRiderOnline(isOnline: boolean): Promise<void> {
    cachedRiderOnlineMem = Boolean(isOnline);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_IS_ONLINE, isOnline ? 'true' : 'false');
      if (isOnline) {
        await this.primeAudioAndPermissions();
      }
    } catch (e) {
      console.warn('Error saving rider online status:', e);
    }
  }

  /**
   * Check if order was already alerted recently (de-duplication)
   */
  private static isDuplicateAlert(orderKey: string): boolean {
    const now = Date.now();
    const lastTime = recentAlertedOrders.get(orderKey);
    if (lastTime && now - lastTime < RECENT_ALERT_TTL_MS) {
      return true;
    }
    recentAlertedOrders.set(orderKey, now);

    // Clean old entries
    for (const [key, ts] of recentAlertedOrders.entries()) {
      if (now - ts > RECENT_ALERT_TTL_MS * 2) {
        recentAlertedOrders.delete(key);
      }
    }
    return false;
  }

  /**
   * Authoritatively sync merchant open/close status from Supabase into AsyncStorage.
   */
  static async syncMerchantOpenFromDb(merchantId: number): Promise<boolean> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) {
      return this.isMerchantOpen();
    }
    try {
      const { data, error } = await supabase
        .from('merchant_profiles')
        .select('is_open')
        .eq('user_id', merchantId)
        .maybeSingle();
      if (!error && data && typeof data.is_open === 'boolean') {
        cachedMerchantOpenMem = data.is_open;
        await AsyncStorage.setItem(
          STORAGE_KEY_MERCHANT_IS_OPEN,
          data.is_open ? 'true' : 'false'
        );
        return data.is_open;
      }
    } catch {}
    return this.isMerchantOpen();
  }

  /**
   * Authoritatively sync rider online/offline status from Supabase into AsyncStorage.
   */
  static async syncRiderOnlineFromDb(riderId: number): Promise<boolean> {
    if (!Number.isFinite(riderId) || riderId <= 0) {
      return this.isRiderOnline();
    }
    try {
      const { data, error } = await supabase
        .from('rider_profiles')
        .select('is_online')
        .eq('user_id', riderId)
        .maybeSingle();
      if (!error && data && typeof data.is_online === 'boolean') {
        cachedRiderOnlineMem = data.is_online;
        await AsyncStorage.setItem(
          STORAGE_KEY_RIDER_IS_ONLINE,
          data.is_online ? 'true' : 'false'
        );
        return data.is_online;
      }
    } catch {}
    return this.isRiderOnline();
  }

  private static isDuplicateChatAlert(messageKey: string): boolean {
    const key = String(messageKey || '').trim();
    if (!key) return false;
    const now = Date.now();
    const lastTime = recentChatAlertKeys.get(key);
    if (lastTime && now - lastTime < RECENT_CHAT_ALERT_TTL_MS) {
      return true;
    }
    recentChatAlertKeys.set(key, now);
    if (recentChatAlertKeys.size > 200) {
      for (const [k, ts] of recentChatAlertKeys.entries()) {
        if (now - ts > RECENT_CHAT_ALERT_TTL_MS * 2) {
          recentChatAlertKeys.delete(k);
        }
      }
    }
    return false;
  }

  /**
   * Play a crisp 2-note chat ding without interrupting an active incoming order voice siren.
   */
  static async playChatDingSound(): Promise<void> {
    if (Platform.OS === 'web') {
      playWebChatDing();
      return;
    }
    if (AppState.currentState !== 'active') return;
    try {
      await playNativeAudio({
        mode: 'chat_ding',
        playChime: false,
        interruptCurrent: false,
        timeoutMs: 1500,
      });
    } catch {}
  }

  /**
   * Sound + vibration + background OS notification for incoming chat messages
   * across Customer, Merchant, and Rider apps.
   */
  static async triggerChatIncomingAlert(params: {
    messageKey: string;
    title: string;
    body: string;
    data?: Record<string, any>;
    isViewingSameChatRoom?: boolean;
  }): Promise<{ alerted: boolean }> {
    if (this.isDuplicateChatAlert(params.messageKey)) {
      return { alerted: false };
    }
    const isActive = AppState.currentState === 'active';

    // Always vibrate immediately on native tick 0
    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 180, 90, 200]);
      } catch {}
    }

    const fireLocalNotif = () => {
      void scheduleLocalNotificationSafe({
        content: {
          title: params.title || '💬 ข้อความใหม่',
          body: params.body || 'แตะเพื่อเปิดห้องแชท',
          data: {
            ...(params.data || {}),
            channel_id: CHAT_ALERT_CHANNEL_ID,
          },
          sound: true,
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: [0, 220, 110, 240],
        },
        trigger: Platform.OS === 'android' ? { channelId: CHAT_ALERT_CHANNEL_ID } : null,
      });
    };

    // Fire OS notification synchronously on tick 0 when channels are ready (matches working review path)
    if (isAudioConfigured) {
      if (!params.isViewingSameChatRoom || !isActive) fireLocalNotif();
    } else {
      await setupBackgroundAudioAndChannel();
      if (!params.isViewingSameChatRoom || !isActive) fireLocalNotif();
    }

    // Play crisp bell ding while app is active (Web or Native)
    if (isActive || Platform.OS === 'web') {
      void this.playChatDingSound();
    }

    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      (!params.isViewingSameChatRoom || document.visibilityState !== 'visible')
    ) {
      try {
        new Notification(params.title || '💬 ข้อความใหม่', {
          body: params.body || 'แตะเพื่อเปิดห้องแชท',
          icon: '/favicon.ico',
          tag: params.messageKey,
        });
      } catch {}
    }

    return { alerted: true };
  }

  /**
   * Trigger a sound + vibration + notification banner for customer order/status updates (deduplicated).
   */
  static async triggerCustomerNotificationAlert(notif: {
    id?: number | string;
    title?: string | null;
    body?: string | null;
    data?: Record<string, any>;
  }): Promise<{ alerted: boolean }> {
    const key = `customer_notif_${notif.id ?? `${notif.title}_${Date.now()}`}`;
    if (this.isDuplicateAlert(key)) {
      return { alerted: false };
    }
    const isChat =
      String(notif.data?.event || '').toLowerCase() === 'order_chat_message' ||
      String(notif.data?.type || '').toLowerCase() === 'order_chat';
    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 200, 100, 200]);
      } catch {}
    }
    const title = notif.title || 'อัปเดตคำสั่งซื้อ Dumri';
    const body = notif.body || 'มีข้อมูลใหม่เกี่ยวกับคำสั่งซื้อของคุณ';
    const targetChannel = isChat ? CHAT_ALERT_CHANNEL_ID : 'default';
    const fireLocalNotif = () => {
      void scheduleLocalNotificationSafe({
        content: {
          title,
          body,
          data: { ...(notif.data || {}), channel_id: targetChannel },
          sound: true,
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: [0, 200, 100, 200],
        },
        trigger: Platform.OS === 'android' ? { channelId: targetChannel } : null,
      });
    };
    if (isAudioConfigured) {
      fireLocalNotif();
    } else {
      await setupBackgroundAudioAndChannel();
      fireLocalNotif();
    }
    if (AppState.currentState === 'active' || Platform.OS === 'web') {
      void this.playChatDingSound();
    }
    return { alerted: true };
  }

  /**
   * Trigger order alert for Merchant (verifies DB open status when cache says closed)
   */
  static async triggerMerchantOrderAlert(
    order: {
      id: number | string;
      merchant_id?: number | null;
      order_no?: string | null;
      shop_name?: string | null;
      total_amount?: number | null;
      subtotal?: number | null;
    },
    options?: {
      skipOpenCheck?: boolean;
      bypassDedup?: boolean;
      alertKeySuffix?: string;
    }
  ): Promise<{ alerted: boolean; reason?: string }> {
    if (!options?.skipOpenCheck && cachedMerchantOpenMem !== true) {
      let isOpen = await this.isMerchantOpen();
      if (!isOpen) {
        let mId = Number(order.merchant_id || 0);
        if (!mId) {
          try {
            const profRaw = await AsyncStorage.getItem('dumri_active_profile');
            if (profRaw) {
              const p = JSON.parse(profRaw);
              if (p?.role === 'merchant' && p?.id) mId = Number(p.id);
            }
          } catch {}
        }
        if (mId > 0) {
          isOpen = await this.syncMerchantOpenFromDb(mId);
        }
      }
      if (!isOpen) {
        return { alerted: false, reason: 'ร้านปิดอยู่ (ไม่อนุญาตให้ส่งเสียงแจ้งเตือน)' };
      }
    }

    const orderKey = options?.alertKeySuffix
      ? `merchant_order_${order.id}_${options.alertKeySuffix}`
      : `merchant_order_${order.id}`;
    if (!options?.bypassDedup && this.isDuplicateAlert(orderKey)) {
      return { alerted: false, reason: 'เพิ่งแจ้งเตือนออเดอร์นี้ไปแล้ว' };
    }

    // 1. Vibrate immediately on native tick 0
    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 500, 200, 500, 200, 500]);
      } catch {}
    }

    // 2. Fire MAX-priority local OS notification synchronously on tick 0 (0 awaits when channels ready)
    const orderNo = order.order_no || `#${order.id}`;
    const amountText = order.total_amount ? `฿${order.total_amount.toLocaleString()}` : '';
    const title = '🔔 ออเดอดำริมาแล้วนะครับ!';
    const body = `มีออเดอร์ใหม่ ${orderNo} ${amountText} เข้ามาที่ร้านของคุณ กรุณาเปิดตรวจสอบและเตรียมอาหาร`;

    const fireLocalNotif = () => {
      const ch = getActiveOrderAlertChannelConfig();
      void scheduleLocalNotificationSafe({
        content: {
          title,
          body,
          data: { orderId: order.id, type: 'merchant_new_order' },
          sound: ch.sound,
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: [0, 500, 200, 500],
        },
        trigger: Platform.OS === 'android' ? { channelId: ch.channelId } : null,
      });
    };

    if (isAudioConfigured) {
      fireLocalNotif();
    } else {
      await setupBackgroundAudioAndChannel();
      fireLocalNotif();
    }

    // 3. Play alert sequence (5 times, 2 seconds interval) when voice alert is enabled
    const voiceEnabled =
      cachedMerchantVoiceEnabledMem !== null
        ? cachedMerchantVoiceEnabledMem
        : await this.isMerchantVoiceEnabled();
    if (voiceEnabled) {
      playAlertSequence(ALERT_REPEAT_COUNT, ALERT_REPEAT_INTERVAL_MS).catch(() => {});
    }

    // 4. Trigger Web Notification if tab is backgrounded
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(title, {
          body,
          icon: '/favicon.ico',
          requireInteraction: true,
          tag: orderKey,
        });
      } catch {}
    }

    return { alerted: true };
  }

  /**
   * Trigger order alert for Rider (only if rider is ONLINE / เปิดรับงาน)
   * Uses standard authentic order voice alert ("ออเดอดำริมาแล้วนะครับ") for food delivery and ride requests
   */
  static async triggerRiderJobAlert(
    job: {
      id: number | string;
      order_type?: string | null;
      vehicle_type?: 'bike' | 'car' | string | null;
      order_no?: string | null;
      shop_name?: string | null;
      shop_address?: string | null;
      delivery_address?: string | null;
      rider_payout?: number | null;
      delivery_fee?: number | null;
      distance_km?: number | null;
    },
    options?: {
      bypassDedup?: boolean;
      alertKeySuffix?: string;
    }
  ): Promise<{ alerted: boolean; reason?: string }> {
    // If this is a passenger ride job, route to ride request alert
    if (job.order_type === 'ride') {
      return this.triggerRideRequestAlert({
        id: job.id,
        vehicleType: (job.vehicle_type as any) === 'car' ? 'car' : 'bike',
        pickupName: job.shop_address || job.shop_name || 'จุดรับผู้โดยสาร',
        destinationName: job.delivery_address || 'จุดส่งปลายทาง',
        fare: job.rider_payout || job.delivery_fee || 20,
        distanceKm: job.distance_km || 1,
      });
    }

    if (cachedRiderOnlineMem !== true) {
      const isOnline = await this.isRiderOnline();
      if (!isOnline) {
        return { alerted: false, reason: 'ไรเดอร์ปิดรับงาน/ออฟไลน์อยู่ (ไม่อนุญาตให้ส่งเสียงแจ้งเตือน)' };
      }
    }

    const jobKey = options?.alertKeySuffix
      ? `rider_job_${job.id}_${options.alertKeySuffix}`
      : `rider_job_${job.id}`;
    if (!options?.bypassDedup && this.isDuplicateAlert(jobKey)) {
      return { alerted: false, reason: 'เพิ่งแจ้งเตือนงานนี้ไปแล้ว' };
    }

    // 1. Vibrate immediately on native tick 0
    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 500, 200, 500, 200, 500]);
      } catch {}
    }

    // 2. Fire MAX-priority local OS notification synchronously on tick 0 (0 awaits when channels ready)
    const orderNo = job.order_no || `#${job.id}`;
    const payout = job.rider_payout || job.delivery_fee || 20;
    const title = '🍔 ออเดอดำริมาแล้วนะครับ!';
    const body = `มีงานส่งอาหารใหม่ ${orderNo} ร้าน ${job.shop_name || 'ร้านค้า'} ค่ารอบ ฿${payout} พร้อมให้กดรับงาน`;

    const fireLocalNotif = () => {
      const ch = getActiveOrderAlertChannelConfig();
      void scheduleLocalNotificationSafe({
        content: {
          title,
          body,
          data: { orderId: job.id, type: 'rider_new_job' },
          sound: ch.sound,
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: [0, 500, 200, 500],
        },
        trigger: Platform.OS === 'android' ? { channelId: ch.channelId } : null,
      });
    };

    if (isAudioConfigured) {
      fireLocalNotif();
    } else {
      await setupBackgroundAudioAndChannel();
      fireLocalNotif();
    }

    // 3. Play alert sequence (5 times, 2 seconds interval) when voice alert is enabled
    const voiceEnabled =
      cachedMerchantVoiceEnabledMem !== null
        ? cachedMerchantVoiceEnabledMem
        : await this.isMerchantVoiceEnabled();
    if (voiceEnabled) {
      playAlertSequence(ALERT_REPEAT_COUNT, ALERT_REPEAT_INTERVAL_MS).catch(() => {});
    }

    // 4. Trigger Web Notification if tab is backgrounded
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(title, {
          body,
          icon: '/favicon.ico',
          requireInteraction: true,
          tag: jobKey,
        });
      } catch {}
    }

    return { alerted: true };
  }

  /**
   * Test the voice alert sequence (5 times, 2 seconds interval)
   */
  static async testVoiceAlert(onProgress?: (current: number, total: number) => void): Promise<void> {
    await this.primeAudioAndPermissions();
    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 180, 100, 180]);
      } catch {}
    }
    await playAlertSequence(ALERT_REPEAT_COUNT, ALERT_REPEAT_INTERVAL_MS, onProgress);
  }

  /**
   * Test a single order voice alert (1 chime + human voice, with TTS & notification-tone fallback)
   */
  static async testSingleVoiceAlert(): Promise<{ played: boolean; method: string }> {
    await this.primeAudioAndPermissions();
    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 180, 100, 180]);
      } catch {}
    }

    const seqRes = await playAlertSequence(1, 0);
    if (!seqRes.played && Platform.OS !== 'web') {
      const notifId = await scheduleLocalNotificationSafe({
        content: {
          title: '🔔 ทดสอบเสียงแจ้งเตือน DUMRI',
          body: 'ระบบแจ้งเตือนออเดอร์ทำงานปกติ (หากไม่ได้ยินเสียงพูด กรุณาเปิดระดับเสียงสื่อ Media Volume)',
          data: { type: 'test_voice_alert' },
          sound: true,
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: [0, 300, 150, 300],
        },
        trigger: Platform.OS === 'android' ? { channelId: ORDER_ALERT_CHANNEL_ID } : null,
      });
      return {
        played: Boolean(notifId),
        method: notifId ? 'notification_fallback' : 'silent',
      };
    }

    return seqRes;
  }

  /**
   * Trigger food-ready alert for Rider when Merchant presses "พร้อมส่ง"
   * Speaks: "ออเดอร์ทำเสร็จแล้วครับ" (5 times, 2 seconds interval)
   */
  static async triggerRiderFoodReadyAlert(order: {
    id: number | string;
    order_no?: string | null;
    shop_name?: string | null;
  }): Promise<{ alerted: boolean; reason?: string }> {
    if (cachedRiderOnlineMem !== true) {
      const isOnline = await this.isRiderOnline();
      if (!isOnline) {
        return { alerted: false, reason: 'ไรเดอร์ออฟไลน์อยู่' };
      }
    }

    const alertKey = `rider_food_ready_${order.id}`;
    if (this.isDuplicateAlert(alertKey)) {
      return { alerted: false, reason: 'เพิ่งแจ้งเตือนอาหารเสร็จไปแล้ว' };
    }

    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 500, 200, 500, 200, 500]);
      } catch {}
    }

    // Notification FIRST synchronously on tick 0 so backgrounded devices wake immediately
    const orderNo = order.order_no || `#${order.id}`;
    const title = '📦 ออเดอร์ทำเสร็จแล้วครับ!';
    const body = `อาหารออเดอร์ ${orderNo} ร้าน ${order.shop_name || 'ร้านค้า'} ปรุงเสร็จแล้ว พร้อมให้คุณมารับไปส่งลูกค้า`;

    const fireLocalNotif = () => {
      void scheduleLocalNotificationSafe({
        content: {
          title,
          body,
          data: { orderId: order.id, type: 'rider_food_ready' },
          sound: true,
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: [0, 500, 200, 500],
        },
        trigger: Platform.OS === 'android' ? { channelId: ORDER_ALERT_CHANNEL_ID } : null,
      });
    };
    if (isAudioConfigured) {
      fireLocalNotif();
    } else {
      await setupBackgroundAudioAndChannel();
      fireLocalNotif();
    }

    // Play repeating sequence
    playRiderReadyAlertSequence().catch(() => {});

    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(title, {
          body,
          icon: '/favicon.ico',
          requireInteraction: true,
          tag: alertKey,
        });
      } catch {}
    }

    return { alerted: true };
  }

  /**
   * Test the rider ready voice alert ("ออเดอร์ทำเสร็จแล้วครับ")
   */
  static async testRiderReadyAlert(onProgress?: (current: number, total: number) => void): Promise<void> {
    await this.primeAudioAndPermissions();
    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 180, 100, 180]);
      } catch {}
    }
    await playRiderReadyAlertSequence(RIDER_READY_REPEAT_COUNT, 0, onProgress);
  }

  /**
   * Trigger ride request alert for Rider using standard authentic recorded voice:
   * "ออเดอดำริมาแล้วนะครับ" (Repeats 5 times with marimba chime, identical to merchant and rider orders)
   */
  static async triggerRideRequestAlert(ride: {
    id: number | string;
    vehicleType?: 'bike' | 'car';
    pickupName?: string;
    destinationName?: string;
    fare?: number;
    distanceKm?: number;
  }): Promise<{ alerted: boolean; reason?: string }> {
    if (cachedRiderOnlineMem !== true) {
      const isOnline = await this.isRiderOnline();
      if (!isOnline) {
        return { alerted: false, reason: 'ไรเดอร์ปิดรับงาน/ออฟไลน์อยู่ (ไม่อนุญาตให้ส่งเสียงแจ้งเตือน)' };
      }
    }

    const alertKey = `ride_request_${ride.id}`;
    if (this.isDuplicateAlert(alertKey)) {
      return { alerted: false, reason: 'เพิ่งแจ้งเตือนงานเรียกรถนี้ไปแล้ว' };
    }

    if (Platform.OS !== 'web') {
      try {
        Vibration.vibrate([0, 500, 200, 500, 200, 500]);
      } catch {}
    }

    const vehicleLabel = ride.vehicleType === 'car' ? 'รถยนต์' : 'รถจักรยานยนต์';
    const vehicleIcon = ride.vehicleType === 'car' ? '🚗' : '🛵';
    const title = `${vehicleIcon} งานเรียกรถรับ-ส่งใหม่ (${vehicleLabel}) • ฿${ride.fare || 0}`;
    const body = `จุดรับผู้โดยสาร: ${ride.pickupName || 'ผู้โดยสาร'} -> จุดส่งปลายทาง: ${ride.destinationName || 'ปลายทาง'} (${ride.distanceKm || 0} กม.)`;

    const fireLocalNotif = () => {
      void scheduleLocalNotificationSafe({
        content: {
          title,
          body,
          sound: true,
          data: { type: 'ride_request', rideId: ride.id },
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: [0, 500, 200, 500],
        },
        trigger: Platform.OS === 'android' ? { channelId: ORDER_ALERT_CHANNEL_ID } : null,
      });
    };
    if (isAudioConfigured) {
      fireLocalNotif();
    } else {
      await setupBackgroundAudioAndChannel();
      fireLocalNotif();
    }

    // Play repeating voice using standard authentic order voice alert: "ออเดอดำริมาแล้วนะครับ" (same as merchant and rider)
    playAlertSequence(ALERT_REPEAT_COUNT, ALERT_REPEAT_INTERVAL_MS).catch(() => {});

    // Web Notification for background tab
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(title, {
          body,
          icon: '/favicon.ico',
          requireInteraction: true,
          tag: alertKey,
        });
      } catch {}
    }

    return { alerted: true };
  }

  /**
   * Test the ride request voice alert (uses standard order voice "ออเดอดำริมาแล้วนะครับ")
   */
  static async testRideVoiceAlert(): Promise<boolean> {
    await this.primeAudioAndPermissions();
    return playHumanVoiceAlertOnce();
  }

  /**
   * Stop any active alert sequence immediately
   */
  static stopAlert(): void {
    stopAlertSequence();
  }
}
