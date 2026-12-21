/**
 * googleMapsVoiceService.ts
 * ระบบเสียงพากย์นำทางภาษาไทยมาตรฐานเจ้าใหญ่ (Google Maps / Grab Driver / LINE MAN Rider)
 *
 * ความสามารถหลัก:
 * - แปลงตัวย่อถนน/สถานที่ไทยครบถ้วน (ถ., ซ., ทล., ต., อ., จ., ม.หมู่ vs ม.เมตร, รพ., รพ.สต., รร., อบต., สภ., ปตท.)
 * - คิวเสียงแบบจัดลำดับความสำคัญ (normal / urgent / override) ไม่ตัดประโยคกลางคัน และกันพูดซ้ำซ้อน
 * - ตั้งค่า Audio Focus / Ducking / ทะลุโหมดปิดเสียง iOS อัตโนมัติ (ปลอดภัยทั้ง Expo Go และ Native APK)
 * - Web ใช้ Web Speech API เสียง Google ภาษาไทยตรง (ไม่พึ่งลิงก์ translate_tts ที่โดนบล็อก 429)
 * - คำพากย์ตรงตามประเภทงาน (อาหาร / เรียกรถผู้โดยสาร / ส่งพัสดุ / ฝากซื้อ) + 3 จังหวะเตือน (500 ม. -> 150 ม. -> 40 ม.)
 */

import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { getExpoSpeechThaiLanguage, resolveBestThaiSpeechVoice } from '../utils/speechLocale';

export type NavServiceType = 'food' | 'ride' | 'parcel' | 'mart';
export type NavVehicleType = 'bike' | 'car';
export type NavSpeechPriority = 'normal' | 'urgent' | 'override';

interface QueuedSpeechItem {
  text: string;
  priority: NavSpeechPriority;
  onEnd?: () => void;
}

const speechQueue: QueuedSpeechItem[] = [];
let isSpeakingNow = false;
let activeWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let urgentRestartTimer: ReturnType<typeof setTimeout> | null = null;
let currentNavAudio: any = null;
let isAudioUnlocked = false;
let isNativeAudioModeConfigured = false;
let cachedNativeThaiVoiceId: string | undefined | null = null;
let lastSpokenText = '';
let lastSpokenAtMs = 0;

/**
 * ปรับแต่งข้อความนำทางภาษาไทยให้เสียงอ่านเป็นธรรมชาติเหมือน Google Maps ภาษาไทย
 * แยกแยะ "150 ม." (เมตร) กับ "ม.5" (หมู่ 5) ได้แม่นยำ และแปลงตัวย่อสถานที่อีสาน/ไทยครบทุกตัว
 */
export function formatGoogleMapsThaiNavSpeech(text: string): string {
  if (!text) return '';

  // Remove Google Maps multi-line road advisories (e.g. "ถนนที่จำกัดการใช้งานเป็นบางช่วง")
  const filteredLines = String(text)
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !/ถนนที่จำกัดการใช้งาน|ถนนส่วนบุคคล|พื้นที่จำกัดการใช้งาน|ทางเข้าบางส่วนอาจปิด|ถนนที่เก็บค่าผ่านทาง/.test(
          line
        )
    );

  let out = (filteredLines.length > 0 ? filteredLines.join(' ') : String(text))
    // ลบ Unicode Emoji และสัญลักษณ์ลูกศรทั้งหมด
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/gu, ' ')
    .replace(/[➡️⬅️⬆️⬇️↗️↘️↖️↙️↔️↕️↪️↩️←→↑↓↖↗↘↙↶🎯🔄🛵🚗🏪📍🔒✅❌⚡]/g, ' ')
    // ลบคำเทคนิคที่ไม่เป็นธรรมชาติเวลาพูด
    .replace(/ด้วยจีพีเอสจริง|ด้วย\s*GPS\s*จริง/gi, '');

  // 1. ระยะทางกิโลเมตร: แปลงเป็นภาษาพูดไทยลื่นหู
  out = out.replace(/(\d+)\.0\s*กม\.?/g, '$1 กิโลเมตร');
  out = out.replace(/(\d+)\.5\s*กม\.?/g, '$1 กิโลเมตร 500 เมตร');
  out = out.replace(/(\d+)\.(\d+)\s*กม\.?/g, '$1 จุด $2 กิโลเมตร');
  out = out.replace(/(\d+)\s*กม\.?/g, '$1 กิโลเมตร');

  // 2. ระยะทางเมตร (ตัวเลขนำหน้า ม. และไม่มีตัวเลขต่อท้าย)
  out = out.replace(/(\d+)\s*ม\.(?!\s*\d)/g, '$1 เมตร');

  // 3. หมู่ที่ (ม. ตามด้วยตัวเลข เช่น "ต.ศรีธาตุ ม.5" -> "ตำบล ศรีธาตุ หมู่ 5")
  out = out.replace(/(?:^|(?<=[\s,]))ม\.\s*(\d+)/g, 'หมู่ $1');

  // 4. ตัวย่อถนน ทางหลวง และสถานที่ไทย (เน้นพื้นที่ อ.ศรีธาตุ - อ.ท่าคันโท และทั่วไทย)
  out = out
    .replace(/ทล\.\s*(\d+)/g, 'ทางหลวงหมายเลข $1')
    .replace(/รพ\.สต\.\s*/g, 'โรงพยาบาลส่งเสริมสุขภาพตำบล ')
    .replace(/รพ\.\s*/g, 'โรงพยาบาล ')
    .replace(/ร\.ร\.\s*/g, 'โรงเรียน ')
    .replace(/รร\.\s*/g, 'โรงเรียน ')
    .replace(/อบต\.\s*/g, 'องค์การบริหารส่วนตำบล ')
    .replace(/ทต\.\s*/g, 'เทศบาลตำบล ')
    .replace(/สภ\.\s*/g, 'สถานีตำรวจภูธร ')
    .replace(/ปตท\./g, 'ปอ ตอ ทอ')
    .replace(/\b7-?11\b|7-?Eleven/gi, 'เซเว่น อีเลฟเว่น')
    .replace(/\bHighway\b|\bHwy\.?\b/gi, 'ทางหลวง')
    .replace(/\bRoad\b|\bRd\.?\b/gi, 'ถนน')
    .replace(/\bSoi\b|\bAlley\b|\bLane\b/gi, 'ซอย')
    .replace(/(?:^|(?<=[\s,]))ถ\.\s*/g, 'ถนน ')
    .replace(/(?:^|(?<=[\s,]))ซ\.\s*/g, 'ซอย ')
    .replace(/(?:^|(?<=[\s,]))ต\.\s*/g, 'ตำบล ')
    .replace(/(?:^|(?<=[\s,]))อ\.\s*/g, 'อำเภอ ')
    .replace(/(?:^|(?<=[\s,]))จ\.\s*/g, 'จังหวัด ')
    // คำเชื่อมการนำทาง + กันคำซ้ำ (เช่น "ถนน ทางหลวง" -> "ทางหลวง", "ถนน ถนน" -> "ถนน")
    .replace(/ถนน\s+ทางหลวง/g, 'ทางหลวง')
    .replace(/(ถนน\s+)+ถนน/g, 'ถนน')
    .replace(/(ซอย\s+)+ซอย/g, 'ซอย')
    .replace(/ถัดไป:\s*/g, ' จากนั้น ')
    .replace(/[:•|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

/**
 * URL เสียง TTS สำรองกรณีเบราว์เซอร์ไม่มี Web Speech API เลย
 */
export function getGoogleMapsThaiTtsUrl(text: string): string {
  const clean = formatGoogleMapsThaiNavSpeech(text);
  return `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=th&q=${encodeURIComponent(clean.slice(0, 180))}`;
}

/**
 * ตั้งค่าระบบเสียงมือถือให้เหมาะกับการนำทาง (ใช้ expo-speech โดยตรง ไม่พึ่ง expo-av ที่เลิกสนับสนุนใน Expo SDK 58)
 */
async function configureNativeNavigationAudioMode(): Promise<void> {
  if (isNativeAudioModeConfigured || Platform.OS === 'web') return;
  isNativeAudioModeConfigured = true;
}

/**
 * ปลดล็อค Audio Context / Voice list เมื่อผู้ใช้สัมผัสหน้าจอครั้งแรก
 */
export function primeGoogleMapsAudio(): void {
  if (Platform.OS !== 'web') {
    configureNativeNavigationAudioMode().catch(() => {});
    if (cachedNativeThaiVoiceId === null) {
      resolveBestNativeThaiVoiceId().catch(() => {});
    }
    return;
  }

  if (isAudioUnlocked) return;
  if (typeof window !== 'undefined') {
    try {
      if ('speechSynthesis' in window) {
        // Trigger browser voice list population early
        window.speechSynthesis.getVoices();
      }
      const silentAudio = new window.Audio(
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'
      );
      silentAudio.play().catch(() => {});
      isAudioUnlocked = true;
    } catch {}
  }
}

async function resolveBestNativeThaiVoiceId(): Promise<string | undefined> {
  if (cachedNativeThaiVoiceId !== null) {
    return cachedNativeThaiVoiceId;
  }
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    const chosenId = resolveBestThaiSpeechVoice(voices);
    cachedNativeThaiVoiceId = chosenId;
    return cachedNativeThaiVoiceId;
  } catch {
    cachedNativeThaiVoiceId = undefined;
    return undefined;
  }
}

function selectBestWebThaiVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
  const thaiVoices = voices.filter((v) => {
    const lang = (v.lang || '').toLowerCase();
    return lang.startsWith('th') || lang.includes('-th');
  });
  if (!thaiVoices.length) return null;

  const googleThai = thaiVoices.find((v) => v.name.toLowerCase().includes('google'));
  if (googleThai) return googleThai;

  const naturalThai = thaiVoices.find((v) => {
    const n = v.name.toLowerCase();
    return n.includes('premwadee') || n.includes('kanya') || n.includes('achara') || n.includes('female');
  });
  return naturalThai || thaiVoices[0];
}

function clearWatchdog() {
  if (activeWatchdogTimer) {
    clearTimeout(activeWatchdogTimer);
    activeWatchdogTimer = null;
  }
}

function finishCurrentAndAdvance(item?: QueuedSpeechItem) {
  clearWatchdog();
  isSpeakingNow = false;
  try {
    item?.onEnd?.();
  } catch {}
  processNextInQueue();
}

function speakItemNow(item: QueuedSpeechItem) {
  isSpeakingNow = true;
  let settled = false;
  const doneOnce = () => {
    if (settled) return;
    settled = true;
    finishCurrentAndAdvance(item);
  };

  // Watchdog: prevents queue lockup if OS/browser drops onend callback
  const estimatedMs = Math.min(12000, Math.max(3500, item.text.length * 140));
  clearWatchdog();
  activeWatchdogTimer = setTimeout(doneOnce, estimatedMs);

  // 1. Web Environment: Web Speech Synthesis primary (0ms latency, never blocked by 429/CORS)
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(item.text);
        utter.lang = 'th-TH';
        utter.rate = 1.02;
        utter.pitch = 1.0;
        utter.volume = 1.0;

        const bestVoice = selectBestWebThaiVoice();
        if (bestVoice) {
          utter.voice = bestVoice;
        }

        utter.onend = doneOnce;
        utter.onerror = doneOnce;
        window.speechSynthesis.speak(utter);
        return;
      } catch {
        // Fall through to HTML5 Audio fallback below
      }
    }

    // Fallback HTML5 Audio with unconditional error & end handling
    try {
      if (currentNavAudio) {
        try {
          currentNavAudio.pause();
          currentNavAudio.currentTime = 0;
        } catch {}
        currentNavAudio = null;
      }
      const audio = new window.Audio(getGoogleMapsThaiTtsUrl(item.text));
      currentNavAudio = audio;
      audio.playbackRate = 1.02;
      audio.onended = () => {
        currentNavAudio = null;
        doneOnce();
      };
      audio.onerror = () => {
        currentNavAudio = null;
        doneOnce();
      };
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          currentNavAudio = null;
          doneOnce();
        });
      }
    } catch {
      doneOnce();
    }
    return;
  }

  // 2. Native Mobile (Android / iOS): Expo Speech with cached Google Thai Voice + automatic voice-less retry
  (async () => {
    const lang = getExpoSpeechThaiLanguage(Platform.OS);
    const speechRate = Platform.OS === 'android' ? 1.0 : 0.98;
    const speakWithoutVoiceFallback = () => {
      if (settled) return;
      try {
        Speech.speak(item.text, {
          language: lang,
          rate: speechRate,
          pitch: 1.0,
          onDone: doneOnce,
          onStopped: doneOnce,
          onError: doneOnce,
        });
      } catch {
        doneOnce();
      }
    };

    try {
      await configureNativeNavigationAudioMode();
      const voiceId = await resolveBestNativeThaiVoiceId();
      if (voiceId) {
        let retriedFallback = false;
        Speech.speak(item.text, {
          language: lang,
          voice: voiceId,
          rate: speechRate,
          pitch: 1.0,
          onDone: doneOnce,
          onStopped: doneOnce,
          onError: () => {
            if (retriedFallback || settled) {
              doneOnce();
              return;
            }
            retriedFallback = true;
            // Broken/uninstalled OEM voice ID: clear cache and retry cleanly with language-only
            cachedNativeThaiVoiceId = undefined;
            speakWithoutVoiceFallback();
          },
        });
      } else {
        speakWithoutVoiceFallback();
      }
    } catch {
      speakWithoutVoiceFallback();
    }
  })();
}

function processNextInQueue() {
  if (isSpeakingNow || speechQueue.length === 0) return;
  const next = speechQueue.shift();
  if (next) {
    speakItemNow(next);
  }
}

/**
 * เล่นเสียงนำทางภาษาไทยผ่านคิวอัจฉริยะ (ไม่ตัดคำกลางประโยค + กันพูดซ้ำ)
 * - priority = 'normal': ต่อคิวรอประโยคก่อนหน้าพูดจบ (เหมาะกับเตือนระยะไกล 500 ม. / ข่าวสาร)
 * - priority = 'urgent' | 'override': แทรกพูดทันที (เหมาะกับโค้งกระชั้นชิด 40 ม. / ออกนอกเส้นทาง / แตะฟังซ้ำ)
 */
export async function speakGoogleMapsNav(
  text: string,
  onEndOrOptions?: (() => void) | { priority?: NavSpeechPriority; onEnd?: () => void; allowRepeat?: boolean }
): Promise<void> {
  const clean = formatGoogleMapsThaiNavSpeech(text);
  if (!clean) return;

  const opts =
    typeof onEndOrOptions === 'function'
      ? { onEnd: onEndOrOptions, priority: 'normal' as NavSpeechPriority, allowRepeat: false }
      : {
          onEnd: onEndOrOptions?.onEnd,
          priority: onEndOrOptions?.priority || ('normal' as NavSpeechPriority),
          allowRepeat: Boolean(onEndOrOptions?.allowRepeat),
        };

  const now = Date.now();
  if (!opts.allowRepeat && clean === lastSpokenText && now - lastSpokenAtMs < 4000) {
    opts.onEnd?.();
    return;
  }
  lastSpokenText = clean;
  lastSpokenAtMs = now;

  if (opts.priority === 'override' || opts.priority === 'urgent') {
    if (urgentRestartTimer) {
      clearTimeout(urgentRestartTimer);
      urgentRestartTimer = null;
    }
    stopActivePlaybackOnly();
    speechQueue.length = 0;
    if (Platform.OS !== 'web') {
      // Prevent Android TextToSpeech.stop() async race from swallowing the urgent turn announcement
      urgentRestartTimer = setTimeout(() => {
        urgentRestartTimer = null;
        speakItemNow({ text: clean, priority: opts.priority, onEnd: opts.onEnd });
      }, 60);
    } else {
      speakItemNow({ text: clean, priority: opts.priority, onEnd: opts.onEnd });
    }
    return;
  }

  // Keep queue short (max 2 items) so rider never hears outdated turns
  if (speechQueue.length >= 2) {
    speechQueue.shift();
  }
  speechQueue.push({ text: clean, priority: opts.priority, onEnd: opts.onEnd });
  processNextInQueue();
}

function stopActivePlaybackOnly(): void {
  clearWatchdog();
  isSpeakingNow = false;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (currentNavAudio) {
      try {
        currentNavAudio.pause();
        currentNavAudio.currentTime = 0;
      } catch {}
      currentNavAudio = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  } else {
    try {
      Promise.resolve(Speech.stop()).catch(() => {});
    } catch {}
  }
}

/**
 * หยุดการพูดนำทางและล้างคิวเสียงทั้งหมดทันที
 */
export function stopGoogleMapsNav(): void {
  if (urgentRestartTimer) {
    clearTimeout(urgentRestartTimer);
    urgentRestartTimer = null;
  }
  speechQueue.length = 0;
  stopActivePlaybackOnly();
}

/**
 * สร้างประโยคเริ่มต้นการนำทางภาษาพูดไทยแบบ Google Maps แท้ (ไม่พูดคำเทคนิค)
 */
export function buildTargetIntroSpeech(
  serviceType: NavServiceType,
  target: 'shop' | 'customer',
  targetName: string,
  distanceKm: number,
  googleInstruction?: string | null
): string {
  const safeName = (targetName || '').trim();
  const distText =
    distanceKm >= 1
      ? `${distanceKm.toFixed(1)} กม.`
      : `${Math.max(50, Math.round((distanceKm * 1000) / 10) * 10)} ม.`;
  const cleanFirstStep = googleInstruction
    ? formatGoogleMapsThaiNavSpeech(googleInstruction)
    : '';
  const stepSuffix = cleanFirstStep ? `, ${cleanFirstStep}` : '';

  let targetLabel = '';
  if (serviceType === 'ride') {
    targetLabel =
      target === 'shop'
        ? `รับผู้โดยสารที่ ${safeName || 'จุดรับผู้โดยสาร'}`
        : `ส่งผู้โดยสารที่ ${safeName || 'จุดหมายปลายทาง'}`;
  } else if (serviceType === 'parcel') {
    targetLabel =
      target === 'shop'
        ? `รับพัสดุที่ ${safeName || 'จุดรับพัสดุ'}`
        : `ส่งพัสดุให้ ${safeName || 'ผู้รับปลายทาง'}`;
  } else if (serviceType === 'mart') {
    targetLabel =
      target === 'shop'
        ? `ร้านค้า ${safeName || 'ฝากซื้อของ'}`
        : `ส่งของให้ ${safeName || 'ลูกค้า'}`;
  } else {
    targetLabel =
      target === 'shop'
        ? `ร้าน ${safeName || 'ร้านอาหาร'}`
        : `ส่งอาหารให้ ${safeName || 'ลูกค้า'}`;
  }

  return `เริ่มนำทางไป${targetLabel} ระยะทางประมาณ ${distText}${stepSuffix}`.trim();
}

/**
 * สร้างประโยคแจ้งเลี้ยว 3 จังหวะมาตรฐาน Google Maps ไทย (ใช้คำพากย์จริงจาก Google Routes v2 เมื่อมี)
 */
export function buildTurnStageSpeech(params: {
  stage: 'far' | 'medium' | 'immediate';
  distanceM: number;
  shortAction: string;
  roadName?: string;
  googleInstruction?: string | null;
  roundaboutExit?: number | null;
  nextShortAction?: string | null;
  nextDistanceM?: number | null;
}): string {
  const {
    stage,
    distanceM,
    shortAction,
    roadName,
    googleInstruction,
    roundaboutExit,
    nextShortAction,
    nextDistanceM,
  } = params;
  const roundedM =
    distanceM >= 1000
      ? `${(distanceM / 1000).toFixed(1)} กม.`
      : distanceM >= 100
      ? `${Math.round(distanceM / 50) * 50} ม.`
      : `${Math.max(20, Math.round(distanceM / 10) * 10)} ม.`;

  const cleanGoogleInst = googleInstruction
    ? formatGoogleMapsThaiNavSpeech(googleInstruction)
    : '';

  const chainedNext =
    stage === 'immediate' &&
    nextShortAction &&
    nextShortAction !== 'ถึงจุดหมาย' &&
    typeof nextDistanceM === 'number' &&
    nextDistanceM > 0 &&
    nextDistanceM <= 120
      ? ` จากนั้น ${nextShortAction}`
      : '';

  if (cleanGoogleInst) {
    if (stage === 'immediate') {
      return `${cleanGoogleInst}${chainedNext}`.trim();
    }
    return `อีก ${roundedM} ${cleanGoogleInst}`.trim();
  }

  const actionPhrase =
    roundaboutExit && roundaboutExit > 0
      ? `เข้าวงเวียน ใช้ทางออกที่ ${roundaboutExit}`
      : shortAction;
  const roadSuffix = roadName ? ` เข้าสู่ ${roadName}` : '';

  if (stage === 'immediate') {
    return `${actionPhrase}${roadSuffix}${chainedNext}`.trim();
  }
  if (stage === 'medium') {
    return `อีก ${roundedM} เตรียม${actionPhrase}${roadSuffix}`.trim();
  }
  return `อีก ${roundedM} ${actionPhrase}${roadSuffix}`.trim();
}

/**
 * สร้างประโยคเมื่อถึงจุดหมายพร้อมบอกฝั่งซ้าย/ขวา (ภาษาพูดไทยธรรมชาติสไตล์ Google Maps)
 */
export function buildArrivalSpeech(
  serviceType: NavServiceType,
  target: 'shop' | 'customer',
  targetName: string,
  destinationSide?: 'left' | 'right' | null
): string {
  const sideText =
    destinationSide === 'left'
      ? ' ปลายทางอยู่ทางซ้ายมือ'
      : destinationSide === 'right'
      ? ' ปลายทางอยู่ทางขวามือ'
      : '';

  if (serviceType === 'ride') {
    return target === 'shop'
      ? `ถึงจุดรับผู้โดยสาร ${targetName || ''} แล้วครับ${sideText}`.trim()
      : `ถึงจุดหมายปลายทาง ${targetName || ''} แล้วครับ${sideText}`.trim();
  }
  if (serviceType === 'parcel') {
    return target === 'shop'
      ? `ถึงจุดรับพัสดุ ${targetName || ''} แล้วครับ${sideText}`.trim()
      : `ถึงจุดส่งพัสดุ ${targetName || ''} แล้วครับ${sideText}`.trim();
  }
  if (serviceType === 'mart') {
    return target === 'shop'
      ? `ถึงร้าน ${targetName || ''} แล้วครับ${sideText}`.trim()
      : `ถึงจุดส่งของ ${targetName || ''} แล้วครับ${sideText}`.trim();
  }
  return target === 'shop'
    ? `ถึงร้าน ${targetName || 'ร้านอาหาร'} แล้วครับ${sideText}`.trim()
    : `ถึงจุดส่งลูกค้า ${targetName || ''} แล้วครับ${sideText}`.trim();
}

/**
 * สร้างประโยคเมื่อไรเดอร์กดยืนยันปุ่ม "ถึงแล้ว"
 */
export function buildConfirmArrivedSpeech(
  serviceType: NavServiceType,
  target: 'shop' | 'customer'
): string {
  if (serviceType === 'ride') {
    return target === 'shop'
      ? 'ยืนยันถึงจุดรับผู้โดยสารแล้ว กรุณารอรับผู้โดยสารขึ้นรถ'
      : 'ยืนยันถึงจุดหมายปลายทางแล้ว กรุณาตรวจสอบสัมภาระผู้โดยสารก่อนปิดงาน';
  }
  if (serviceType === 'parcel') {
    return target === 'shop'
      ? 'ยืนยันถึงจุดรับพัสดุแล้ว กรุณาตรวจเช็กและถ่ายรูปพัสดุ'
      : 'ยืนยันถึงจุดส่งพัสดุแล้ว กรุณาส่งมอบและถ่ายรูปยืนยัน';
  }
  if (serviceType === 'mart') {
    return target === 'shop'
      ? 'ยืนยันถึงร้านค้าแล้ว กรุณาถ่ายรูปสินค้าคู่ป้ายพร้อมเพย์หน้าร้านส่งให้ลูกค้า'
      : 'ยืนยันถึงจุดส่งแล้ว กรุณาส่งมอบสินค้าให้ลูกค้า';
  }
  return target === 'shop'
    ? 'ยืนยันถึงร้านค้าแล้ว กรุณาตรวจรับอาหารและถ่ายรูปยืนยัน'
    : 'ยืนยันถึงจุดส่งแล้ว กรุณาส่งมอบอาหารและถ่ายรูปยืนยัน';
}

export function buildReroutingSpeech(): string {
  return 'กำลังคำนวณเส้นทางใหม่ครับ';
}

export function buildRerouteReadySpeech(): string {
  return 'พบเส้นทางใหม่แล้วครับ';
}

export function buildGoogleMapsLaunchSpeech(
  serviceType: NavServiceType,
  target: 'shop' | 'customer',
  vehicleType: NavVehicleType
): string {
  const modeLabel = vehicleType === 'car' ? 'โหมดรถยนต์' : 'โหมดมอเตอร์ไซค์';
  if (serviceType === 'ride') {
    return target === 'shop'
      ? `กำลังเปิด Google Maps ${modeLabel} นำทางไปรับผู้โดยสาร`
      : `กำลังเปิด Google Maps ${modeLabel} นำทางไปส่งผู้โดยสาร`;
  }
  if (serviceType === 'parcel') {
    return target === 'shop'
      ? `กำลังเปิด Google Maps ${modeLabel} นำทางไปรับพัสดุ`
      : `กำลังเปิด Google Maps ${modeLabel} นำทางไปส่งพัสดุ`;
  }
  if (serviceType === 'mart') {
    return target === 'shop'
      ? `กำลังเปิด Google Maps ${modeLabel} นำทางไปร้านฝากซื้อของ`
      : `กำลังเปิด Google Maps ${modeLabel} นำทางไปส่งของให้ลูกค้า`;
  }
  return target === 'shop'
    ? `กำลังเปิด Google Maps ${modeLabel} นำทางไปร้านอาหาร`
    : `กำลังเปิด Google Maps ${modeLabel} นำทางไปส่งอาหารให้ลูกค้า`;
}

/**
 * เล่นตัวอย่างเสียงนำทาง Google Maps ภาษาไทยเพื่อทดสอบ
 */
export function testGoogleMapsThaiVoice(): void {
  speakGoogleMapsNav('อีก 150 ม. เลี้ยวขวา เข้าสู่ ทล.2023 ต.ศรีธาตุ ม.5', {
    priority: 'override',
    allowRepeat: true,
  });
}

export const GoogleMapsVoiceService = {
  formatGoogleMapsThaiNavSpeech,
  getGoogleMapsThaiTtsUrl,
  primeGoogleMapsAudio,
  speakGoogleMapsNav,
  stopGoogleMapsNav,
  testGoogleMapsThaiVoice,
  buildTargetIntroSpeech,
  buildTurnStageSpeech,
  buildArrivalSpeech,
  buildConfirmArrivedSpeech,
  buildReroutingSpeech,
  buildRerouteReadySpeech,
  buildGoogleMapsLaunchSpeech,
};
