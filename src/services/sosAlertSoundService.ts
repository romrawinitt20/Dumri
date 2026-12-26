import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as Speech from 'expo-speech';
import { Platform, Vibration } from 'react-native';
import { playNativeAudio, stopNativeAudio } from './nativeAudioBridge';
import { scheduleLocalNotificationSafe } from './notificationService';
import { getExpoSpeechThaiLanguage, resolveBestThaiSpeechVoice } from '../utils/speechLocale';

/**
 * DUMRI Dedicated SOS Emergency Siren & Voice Service
 *
 * Completely isolated from the regular food/order marimba chime and order voice WAV.
 * Uses a 2-tone Hi-Lo rescue siren (960 Hz <-> 720 Hz, 2.10s) followed by urgent Thai
 * spoken summary so rescue volunteers and admins can immediately distinguish a life-safety
 * SOS incident from normal order traffic.
 */

export const SOS_ALERT_CHANNEL_ID = 'dumri-sos-emergency-v1';
export const SOS_ALERT_SIREN_CHANNEL_ID = 'dumri-sos-emergency-v2';
export const SOS_SIREN_FILENAME = 'dumri_sos_siren.wav';

const SOS_VIBRATION_PATTERN = [0, 450, 150, 450, 150, 600];
const SOS_DEDUP_TTL_MS = 35_000;
const recentSosAlerts = new Map<string, number>();

let webSosAudioCtx: any = null;
let cachedSirenDataUri: string | null = null;
let sosChannelsReady = false;

export function hasNativeSosAlertSound(): boolean {
  return Boolean(
    (Constants.expoConfig?.extra as Record<string, any> | undefined)?.hasNativeSosAlertSound
  );
}

export function getActiveSosAlertChannelConfig(): { channelId: string; sound: string } {
  if (hasNativeSosAlertSound()) {
    return {
      channelId: SOS_ALERT_SIREN_CHANNEL_ID,
      sound: SOS_SIREN_FILENAME,
    };
  }
  return {
    channelId: SOS_ALERT_CHANNEL_ID,
    sound: 'default',
  };
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Synthesizes a deterministic 2.10s RIFF/WAVE 16-bit Linear PCM mono 8kHz Hi-Lo emergency siren
 * (960 Hz alternating with 720 Hz across 3 cycles = 33,644 bytes).
 */
export function buildSosSirenWavBytes(): Uint8Array {
  const sampleRate = 8000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const cycleSeconds = 0.7;
  const cycles = 3;
  const numSamples = Math.round(sampleRate * cycleSeconds * cycles);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;

  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let phase = 0;
  const halfCycleSamples = Math.round(sampleRate * (cycleSeconds / 2));
  const fadeSamples = Math.round(sampleRate * 0.015);
  const endFadeSamples = Math.round(sampleRate * 0.06);

  for (let i = 0; i < numSamples; i++) {
    const posInCycle = i % (halfCycleSamples * 2);
    const freq = posInCycle < halfCycleSamples ? 960 : 720;
    phase += (2 * Math.PI * freq) / sampleRate;

    const raw =
      0.72 * Math.sin(phase) +
      0.18 * Math.sin(2 * phase) +
      0.1 * Math.sin(3 * phase);

    const posInHalf = posInCycle % halfCycleSamples;
    let env = 1.0;
    if (posInHalf < fadeSamples) {
      env = posInHalf / fadeSamples;
    } else if (posInHalf > halfCycleSamples - fadeSamples) {
      env = (halfCycleSamples - posInHalf) / fadeSamples;
    }
    if (i < fadeSamples) {
      env *= i / fadeSamples;
    } else if (i > numSamples - endFadeSamples) {
      env *= (numSamples - i) / endFadeSamples;
    }

    const sample = Math.max(-1, Math.min(1, raw * env * 0.88));
    view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
  }

  return bytes;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeBase64Pure(bytes: Uint8Array): string {
  if (typeof globalThis !== 'undefined' && typeof (globalThis as any).btoa === 'function') {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return (globalThis as any).btoa(bin);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triple >> 18) & 63];
    out += B64_CHARS[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triple & 63] : '=';
  }
  return out;
}

export function getSosSirenDataUri(): string {
  if (cachedSirenDataUri) return cachedSirenDataUri;
  const wavBytes = buildSosSirenWavBytes();
  cachedSirenDataUri = `data:audio/wav;base64,${encodeBase64Pure(wavBytes)}`;
  return cachedSirenDataUri;
}

function isDuplicateSosAlert(dedupKey?: string): boolean {
  if (!dedupKey) return false;
  const now = Date.now();
  const prev = recentSosAlerts.get(dedupKey);
  if (prev && now - prev < SOS_DEDUP_TTL_MS) {
    return true;
  }
  recentSosAlerts.set(dedupKey, now);
  if (recentSosAlerts.size > 120) {
    for (const [k, ts] of recentSosAlerts.entries()) {
      if (now - ts > SOS_DEDUP_TTL_MS * 2) {
        recentSosAlerts.delete(k);
      }
    }
  }
  return false;
}

/**
 * Registers Android MAX-importance emergency SOS notification channels (`bypassDnd: true`).
 */
export async function setupSosEmergencyChannels(): Promise<void> {
  if (sosChannelsReady || Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(SOS_ALERT_CHANNEL_ID, {
      name: 'แจ้งเตือนฉุกเฉิน SOS ดำริ (ปลุกด่วน & ข้ามโหมดเงียบ)',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: SOS_VIBRATION_PATTERN,
      lightColor: '#DC2626',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: true,
      sound: 'default',
      enableVibrate: true,
      showBadge: true,
    });
    if (hasNativeSosAlertSound()) {
      await Notifications.setNotificationChannelAsync(SOS_ALERT_SIREN_CHANNEL_ID, {
        name: 'แจ้งเตือนฉุกเฉิน SOS ดำริ (เสียงไซเรนกู้ชีพ)',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: SOS_VIBRATION_PATTERN,
        lightColor: '#DC2626',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: true,
        sound: SOS_SIREN_FILENAME,
        enableVibrate: true,
        showBadge: true,
      });
    }
    sosChannelsReady = true;
  } catch (err: any) {
    console.warn('setupSosEmergencyChannels note:', err?.message);
  }
}

/**
 * Plays the dedicated 2-tone Hi-Lo emergency siren (NO order chime mixed in).
 */
export async function playSosSirenOnce(): Promise<boolean> {
  if (Platform.OS !== 'web') {
    try {
      Vibration.vibrate(SOS_VIBRATION_PATTERN);
    } catch {}
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return false;
      if (!webSosAudioCtx || webSosAudioCtx.state === 'closed') {
        webSosAudioCtx = new AudioCtx();
      }
      if (webSosAudioCtx.state === 'suspended') {
        await webSosAudioCtx.resume().catch(() => {});
      }
      const start = webSosAudioCtx.currentTime;
      const osc = webSosAudioCtx.createOscillator();
      const gain = webSosAudioCtx.createGain();
      osc.type = 'sawtooth';

      // 3 cycles of Hi (960 Hz) -> Lo (720 Hz), 0.35s per step = 2.10s
      for (let i = 0; i < 6; i++) {
        const freq = i % 2 === 0 ? 960 : 720;
        osc.frequency.setValueAtTime(freq, start + i * 0.35);
      }

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.28, start + 0.04);
      gain.gain.setValueAtTime(0.28, start + 2.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 2.1);

      osc.connect(gain);
      gain.connect(webSosAudioCtx.destination);
      osc.start(start);
      osc.stop(start + 2.12);
      await new Promise((r) => setTimeout(r, 2150));
      return true;
    } catch (err: any) {
      console.warn('web playSosSirenOnce note:', err?.message);
      return false;
    }
  }

  // Native iOS / Android: route through DumriNativeAudioHost with playChime: false
  try {
    const res = await playNativeAudio({
      uri: getSosSirenDataUri(),
      playChime: false,
      timeoutMs: 4500,
    });
    return res.played;
  } catch {
    return false;
  }
}

export function stopSosAlertSound(): void {
  stopNativeAudio();
  if (Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  } else {
    try {
      Promise.resolve(Speech.stop()).catch(() => {});
    } catch {}
  }
}

async function speakUrgentThaiSummary(text: string): Promise<boolean> {
  const clean = String(text || '').trim();
  if (!clean) return false;

  if (Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = 'th-TH';
      utter.rate = 0.98;
      utter.pitch = 1.02;
      utter.volume = 1.0;
      window.speechSynthesis.speak(utter);
      return true;
    } catch {
      return false;
    }
  }

  try {
    const voices = await Promise.race<Speech.Voice[]>([
      Speech.getAvailableVoicesAsync().catch(() => []),
      new Promise<Speech.Voice[]>((resolve) => setTimeout(() => resolve([]), 1000)),
    ]);
    const thaiVoiceId = resolveBestThaiSpeechVoice(voices);
    Speech.stop();
    Speech.speak(clean, {
      language: getExpoSpeechThaiLanguage(Platform.OS),
      ...(thaiVoiceId ? { voice: thaiVoiceId } : {}),
      rate: 0.98,
      pitch: 1.02,
      volume: 1.0,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays the dedicated Hi-Lo SOS siren FIRST, then speaks the Thai emergency brief.
 * Deduplicates across layout Realtime listeners and screen pollers via `dedupKey`.
 */
export async function playSosSirenAndSpeak(
  briefText: string,
  dedupKey?: string
): Promise<boolean> {
  if (isDuplicateSosAlert(dedupKey)) {
    return false;
  }
  await playSosSirenOnce();
  await speakUrgentThaiSummary(briefText);
  return true;
}

export interface TriggerSosEmergencyAlertParams {
  incidentId?: number | null;
  dedupKey?: string;
  title?: string | null;
  body?: string | null;
  voiceBrief?: string | null;
  data?: Record<string, any>;
  scheduleLocalBanner?: boolean;
}

/**
 * Triggers a full SOS emergency alert: dedicated Hi-Lo siren + Thai spoken summary
 * + optional high-priority OS notification banner on the dedicated SOS emergency channel.
 */
export async function triggerSosEmergencyAlert(
  params: TriggerSosEmergencyAlertParams
): Promise<{ alerted: boolean }> {
  const key =
    params.dedupKey ||
    (params.incidentId ? `sos_inc_${params.incidentId}` : undefined);
  if (isDuplicateSosAlert(key)) {
    return { alerted: false };
  }

  await setupSosEmergencyChannels();

  if (params.scheduleLocalBanner) {
    const sosCh = getActiveSosAlertChannelConfig();
    try {
      await scheduleLocalNotificationSafe({
        content: {
          title: params.title || '🚨 แจ้งเหตุฉุกเฉิน SOS ดำริ',
          body: params.body || 'มีเหตุฉุกเฉินต้องการความช่วยเหลือด่วน แตะเพื่อเปิดพิกัดทันที',
          data: {
            ...(params.data || {}),
            channel_id: sosCh.channelId,
          },
          sound: sosCh.sound,
          priority: Notifications.AndroidNotificationPriority.MAX,
          vibrate: SOS_VIBRATION_PATTERN,
        },
        trigger: Platform.OS === 'android' ? { channelId: sosCh.channelId } : null,
      });
    } catch {}
  }

  const spoken =
    String(params.voiceBrief || '').trim() ||
    String(params.body || params.title || 'แจ้งเตือนเหตุฉุกเฉินดำริ').trim();
  await playSosSirenOnce();
  await speakUrgentThaiSummary(spoken);
  return { alerted: true };
}

export const SosAlertSoundService = {
  SOS_ALERT_CHANNEL_ID,
  SOS_ALERT_SIREN_CHANNEL_ID,
  SOS_SIREN_FILENAME,
  hasNativeSosAlertSound,
  getActiveSosAlertChannelConfig,
  buildSosSirenWavBytes,
  getSosSirenDataUri,
  setupSosEmergencyChannels,
  playSosSirenOnce,
  playSosSirenAndSpeak,
  triggerSosEmergencyAlert,
  stopSosAlertSound,
};
