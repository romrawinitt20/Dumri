/**
 * executiveVoiceChatService.ts
 * บริการระบบแชทและคุยเสียงโต้ตอบอัจฉริยะระหว่างท่าน CEO กับทีมบริหารทั้ง 6 แผนก
 * รองรับ:
 * 1. แชทข้อความสองทางแบบเรียลไทม์ พร้อมบุคลิกเฉพาะตัวของแต่ละฝ่าย
 * 2. เสียงพากย์ภาษาไทยอัตโนมัติ (Web Speech API / Expo Speech TTS)
 * 3. ถอดเสียงจากไมโครโฟนของ CEO (Web Speech-to-Text / webkitSpeechRecognition)
 * 4. ระบบจำลองการโทรสายตรงเสมือนจริง (Web Audio API Ringing, Connected Chimes)
 */

import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { invokeDumriAutonomousHQ } from './cloudAutonomousClient';
import { getExpoSpeechThaiLanguage } from '../utils/speechLocale';

export type DepartmentKey = 'cto' | 'cfo' | 'coo' | 'cmo' | 'cx' | 'legal';

export interface ChatMessage {
  id: string;
  sender: 'ceo' | 'executive';
  senderName: string;
  senderRole?: string;
  senderAvatar?: string;
  text: string;
  spokenText?: string;
  timestamp: string;
  isAudioAvailable?: boolean;
  taskId?: string;
  taskStatus?: 'queued' | 'acknowledged' | 'in_progress' | 'completed' | 'blocked' | 'needs_ceo_approval';
  blockers?: string;
  actionsExecuted?: string[];
  brochureSvg?: string;
  brochureTitle?: string;
  sources?: Array<{ title: string; url: string }>;
  aiModel?: string;
}

export interface ExecutivePersona {
  key: DepartmentKey;
  name: string;
  roleTitle: string;
  departmentName: string;
  avatar: string;
  badgeColor: string;
  phoneNumber: string;
  gender: 'female' | 'male';
  greetingText: string;
  quickPrompts: string[];
}

export const EXECUTIVE_PERSONAS: Record<DepartmentKey, ExecutivePersona> = {
  cfo: {
    key: 'cfo',
    name: 'คุณพิมพ์ใจ',
    roleTitle: 'Chief Financial Officer (ฝ่ายการเงิน)',
    departmentName: 'การเงิน บัญชี และโครงสร้างรายได้',
    avatar: '💰',
    badgeColor: '#10B981',
    phoneNumber: '081-222-0002',
    gender: 'female',
    greetingText:
      'สวัสดีค่ะท่าน CEO พิมพ์ใจฝ่ายการเงินรับสายค่ะ ยืนยันเรื่องการล็อก GP ร้านค้าใหม่ 5% และระบบกระเป๋าเงินไรเดอร์ 0฿ ค่าระบบเรียบร้อยค่ะ ท่าน CEO ต้องการตรวจสอบตัวเลขจุดไหนเป็นพิเศษไหมคะ?',
    quickPrompts: [
      'วิเคราะห์จุดอ่อนระบบการเงินและเสนอทางเลือกพัฒนา',
      'สรุปโครงสร้างรายได้ GP 5% และค่ารถเริ่ม 20฿ / 35฿',
      'วิเคราะห์ความเสี่ยงงานเงินสด 500฿ และการคืนทุนไรเดอร์',
      'รอบถอนเงินยอดวันนี้ถอนพรุ่งนี้มีข้อดี-ข้อเสียอย่างไร?',
    ],
  },
  cto: {
    key: 'cto',
    name: 'คุณก้องภพ',
    roleTitle: 'Chief Technology Officer (ฝ่ายเทคโนโลยี)',
    departmentName: 'สถาปัตยกรรมระบบ แอปพลิเคชัน และ GPS นำทาง',
    avatar: '💻',
    badgeColor: '#3B82F6',
    phoneNumber: '081-111-0001',
    gender: 'male',
    greetingText:
      'สวัสดีครับท่าน CEO ก้องภพฝ่ายเทคโนโลยีรับสายครับ ระบบนำทาง GPS 1 วินาที การล็อกอิน OTP แบบจำถาวร และความพร้อมขึ้น Google Play Store เดือนธันวาคม 2569 พร้อมวิเคราะห์และเสนอทางเลือกพัฒนาให้ท่าน CEO ทุกจุดครับ!',
    quickPrompts: [
      'วิเคราะห์จุดอ่อนทางเทคนิคและเสนอแผนพัฒนาก่อนขึ้น Store',
      'ระบบนำทาง GPS 1s และหมุด Google Maps แม่นยำแค่ไหน?',
      'แผนเตรียมขึ้น Google Play Store ธันวาคม 2569',
      'ระบบล็อกอิน OTP แบบจำถาวรมีจุดต้องระวังอะไรบ้าง?',
    ],
  },
  coo: {
    key: 'coo',
    name: 'คุณธีรพงษ์',
    roleTitle: 'Chief Operating Officer (ฝ่ายปฏิบัติการ)',
    departmentName: 'บริหารกองยานไรเดอร์และการกระจายงาน',
    avatar: '🛵',
    badgeColor: '#F59E0B',
    phoneNumber: '081-333-0003',
    gender: 'male',
    greetingText:
      'ฮัลโหลครับท่าน CEO ธีรพงษ์ฝ่ายปฏิบัติการพร้อมรายงานและช่วยคิดวิเคราะห์ครับ ทั้งแผนบุก อ.ศรีธาตุ และ อ.ท่าคันโท กฎโทร 3 สายรอ 10 นาที และกฎถ่ายรูปส่งงานทุกออเดอร์ อยากให้ผมวิเคราะห์จุดไหนสั่งได้เลยครับ!',
    quickPrompts: [
      'วิเคราะห์ปัญหาหน้างานไรเดอร์ใน อ.ศรีธาตุ & อ.ท่าคันโท พร้อมทางแก้',
      'วิเคราะห์จุดอ่อนกฎโทร 3 สาย รอ 10 นาที คืนของร้าน',
      'แนวทางป้องกันไรเดอร์โกงในงานฝากซื้อของตลาด (Mart)',
      'แผนคัดเลือกและฝึกอบรมไรเดอร์คนในพื้นที่',
    ],
  },
  cmo: {
    key: 'cmo',
    name: 'คุณศศิธร',
    roleTitle: 'Chief Marketing Officer (ฝ่ายการตลาด)',
    departmentName: 'การตลาด การเติบโต และพันธมิตรร้านค้า',
    avatar: '📢',
    badgeColor: '#EC4899',
    phoneNumber: '081-444-0004',
    gender: 'female',
    greetingText:
      'สวัสดีค่ะท่าน CEO ศศิธรฝ่ายการตลาดรับสายค่ะ พร้อมช่วยท่าน CEO คิดวิเคราะห์กลยุทธ์บุก อ.ศรีธาตุ และ อ.ท่าคันโท แบบไม่ใช้โค้ดส่วนลด/ไม่เผาเงิน แต่เติบโตด้วยจุดขาย GP 5% และเหรียญทองดำริค่ะ!',
    quickPrompts: [
      'วิเคราะห์กลยุทธ์บุก อ.ศรีธาตุ & อ.ท่าคันโท ให้คนใช้ทุกวันใน 1 ปี',
      'ไม่ใช้โค้ดส่วนลด/ไม่มีส่งฟรี จะดึงลูกค้าด้วยวิธีไหนดีที่สุด?',
      'เสนอแนวทางใช้เหรียญดำริ (จำกัด 1 ล้านเหรียญ) กระตุ้นยอดซื้อซ้ำ',
      'แผนดึงร้านค้าท้องถิ่นเข้าแอปด้วยจุดขาย GP 5%',
    ],
  },
  cx: {
    key: 'cx',
    name: 'คุณวาสนา',
    roleTitle: 'Head of Customer & Rider Experience (ฝ่ายบริการลูกค้า)',
    departmentName: 'คะแนนความพึงพอใจและเสียงแนะนำนำทาง',
    avatar: '⭐',
    badgeColor: '#8B5CF6',
    phoneNumber: '081-555-0005',
    gender: 'female',
    greetingText:
      'สวัสดีค่ะท่าน CEO วาสนารับสายค่ะ พร้อมช่วยวิเคราะห์ปัญหาของลูกค้า ร้านค้า และไรเดอร์ เพื่ออุดช่องโหว่ความขัดแย้งและเสนอแนวทางยกระดับบริการให้ประทับใจที่สุดค่ะ!',
    quickPrompts: [
      'วิเคราะห์ข้อร้องเรียนที่พบบ่อยและเสนอแนวทางป้องกันล่วงหน้า',
      'วิธีดูแลลูกค้าใหม่ที่ถูกบังคับจ่ายพร้อมเพย์ QR ไม่ให้เปลี่ยนใจ',
      'การตรวจสอบหลักฐานรูปถ่ายส่งงานทุกออเดอร์เมื่อเกิดข้อพิพาท',
      'ยกระดับเสียงนำทางภาษาไทยและการแจ้งเตือนให้ใช้ง่ายขึ้น',
    ],
  },
  legal: {
    key: 'legal',
    name: 'ทนายกฤษดา',
    roleTitle: 'Head of Legal & Compliance (ฝ่ายกฎหมาย)',
    departmentName: 'กฎหมายคุ้มครองข้อมูลส่วนบุคคลและระเบียบสโตร์',
    avatar: '⚖️',
    badgeColor: '#6366F1',
    phoneNumber: '081-666-0006',
    gender: 'male',
    greetingText:
      'สวัสดีครับท่าน CEO กฤษดาฝ่ายกฎหมายรับสายครับ พร้อมช่วยท่าน CEO วิเคราะห์ช่องโหว่ทางกฎหมาย สัญญาร้านค้า-ไรเดอร์ กฎหมายเหรียญดำริ และเกณฑ์ Google Play Store อย่างรัดกุมครับ',
    quickPrompts: [
      'วิเคราะห์ความเสี่ยงกฎหมายและช่องโหว่สัญญาร้านค้า-ไรเดอร์',
      'ตรวจสอบกฎเหรียญดำริ 1 ล้านเหรียญให้ปลอดภัยต่อกฎหมาย & Play Store',
      'ขั้นตอนดำเนินคดีเมื่อไรเดอร์โกงหรือลูกค้าสั่งเล่นแล้วไม่รับของ',
      'ความพร้อมเอกสาร PDPA และ Google Play Data Safety',
    ],
  },
};

/**
 * Web Audio Synthesizer สำหรับเสียงสัญญาณโทรศัพท์จริง
 */
class TelephonyAudioEngine {
  private ctx: any = null;
  private ringOsc1: any = null;
  private ringOsc2: any = null;
  private ringGain: any = null;
  private isRingingActive: boolean = false;

  private getContext() {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (AudioContext) {
        this.ctx = new AudioContext();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  startRinging() {
    const ctx = this.getContext();
    if (!ctx) return;
    this.stopRinging();
    this.isRingingActive = true;

    try {
      const ringCycle = () => {
        if (!this.isRingingActive) return;
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();

        // US/Thai Ringback standard 440Hz + 480Hz
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(440, now);
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(480, now);

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.08, now + 0.05);
        gain.gain.setValueAtTime(0.08, now + 1.6);
        gain.gain.linearRampToValueAtTime(0, now + 1.8);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 1.85);
        osc2.stop(now + 1.85);

        this.ringOsc1 = osc1;
        this.ringOsc2 = osc2;
        this.ringGain = gain;

        if (this.isRingingActive) {
          setTimeout(ringCycle, 3600); // 1.8s ring + 1.8s pause
        }
      };
      ringCycle();
    } catch (e) {
      console.warn('Telephony ring tone error:', e);
    }
  }

  stopRinging() {
    this.isRingingActive = false;
    try {
      if (this.ringOsc1) {
        this.ringOsc1.stop();
        this.ringOsc1 = null;
      }
      if (this.ringOsc2) {
        this.ringOsc2.stop();
        this.ringOsc2 = null;
      }
    } catch (e) {}
  }

  playConnectedChime() {
    this.stopRinging();
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99]; // C5, E5, G5 major chord
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.08, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.4);
      });
    } catch (e) {}
  }

  playEndCallChime() {
    this.stopRinging();
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(310, now + 0.12);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.4);
    } catch (e) {}
  }
}

export const telephonyAudio = new TelephonyAudioEngine();

let activeThaiAudioEl: any = null;
let activeSpeechSessionId = 0;

export function cleanTextForThaiSpeech(raw: string): string {
  return (raw || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/[*_`#>~|[\]]/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/฿/g, ' บาท ')
    .replace(/%/g, ' เปอร์เซ็นต์ ')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function speakViaWebSpeechFallback(clean: string, sessionId: number, onEnd?: () => void) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    if (onEnd) onEnd();
    return;
  }
  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const runSpeak = () => {
      if (sessionId !== activeSpeechSessionId) return;
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = 'th-TH';
      utterance.rate = 1.02;
      utterance.pitch = 1.0;

      const voices = synth.getVoices ? synth.getVoices() : [];
      const thaiVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith('th') && v.name.toLowerCase().includes('google')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('th') || v.lang.toLowerCase().includes('thai'));
      if (thaiVoice) {
        utterance.voice = thaiVoice;
      }

      if (onEnd) {
        utterance.onend = () => onEnd();
        utterance.onerror = () => onEnd();
      }
      synth.speak(utterance);
    };

    const existingVoices = synth.getVoices ? synth.getVoices() : [];
    if (existingVoices.length > 0) {
      runSpeak();
    } else {
      let triggered = false;
      const triggerOnce = () => {
        if (triggered) return;
        triggered = true;
        runSpeak();
      };
      synth.onvoiceschanged = triggerOnce;
      setTimeout(triggerOnce, 250);
    }
  } catch (err) {
    console.warn('Web SpeechSynthesis fallback warning:', err);
    if (onEnd) onEnd();
  }
}

/**
 * ฟังก์ชันพากย์เสียงภาษาไทย (Cloud MP3 Thai TTS + Web Speech + Native Expo Speech)
 * แก้ปัญหาเสียงไทยเงียบหายบน Windows/Chrome และตัดอีโมจิ/อักขระพิเศษอัตโนมัติ
 */
export function speakThaiVoice(text: string, onEnd?: () => void) {
  const clean = cleanTextForThaiSpeech(text);
  if (!clean) {
    if (onEnd) onEnd();
    return;
  }

  stopThaiVoice();
  const sessionId = ++activeSpeechSessionId;

  // 1. Web: ใช้ Cloud Thai MP3 TTS ผ่าน Supabase Edge Function (เสียงไทยแท้ชัดเจนทุกเครื่อง) พร้อม fallback เป็น Web Speech API
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    (async () => {
      try {
        const res = await invokeDumriAutonomousHQ<{ ok?: boolean; audioChunks?: string[] }>(
          { action: 'tts_thai', text: clean },
          10000
        );
        if (sessionId !== activeSpeechSessionId) return;

        const chunks = res?.audioChunks || [];
        if (chunks.length > 0 && typeof window.Audio !== 'undefined') {
          for (const dataUri of chunks) {
            if (sessionId !== activeSpeechSessionId) return;
            await new Promise<void>((resolve, reject) => {
              const audio = new window.Audio(dataUri);
              activeThaiAudioEl = audio;
              audio.volume = 1.0;
              audio.playbackRate = 1.04;
              audio.onended = () => {
                if (activeThaiAudioEl === audio) activeThaiAudioEl = null;
                resolve();
              };
              audio.onerror = () => {
                if (activeThaiAudioEl === audio) activeThaiAudioEl = null;
                reject(new Error('Audio element error'));
              };
              const p = audio.play();
              if (p && typeof p.catch === 'function') {
                p.catch((playErr: any) => {
                  if (activeThaiAudioEl === audio) activeThaiAudioEl = null;
                  reject(playErr);
                });
              }
            });
          }
          if (sessionId === activeSpeechSessionId && onEnd) onEnd();
          return;
        }
      } catch (err) {
        console.warn('Cloud Thai TTS note, using Web Speech fallback:', err);
      }

      if (sessionId === activeSpeechSessionId) {
        speakViaWebSpeechFallback(clean, sessionId, onEnd);
      }
    })();
    return;
  }

  // 2. Native iOS / Android: ใช้ Expo Speech โดยค้นหาเสียงภาษาไทยในระบบเครื่อง
  (async () => {
    try {
      await Speech.stop().catch(() => {});
      if (sessionId !== activeSpeechSessionId) return;
      const voices = await Speech.getAvailableVoicesAsync().catch(() => []);
      const thaiVoice =
        voices.find(
          (v) =>
            (v.language?.toLowerCase().startsWith('th') || v.language?.toLowerCase() === 'th-th') &&
            (v.name?.toLowerCase().includes('google') || v.name?.toLowerCase().includes('kanya') || v.name?.toLowerCase().includes('narisa'))
        ) || voices.find((v) => v.language?.toLowerCase().startsWith('th'));

      Speech.speak(clean, {
        language: getExpoSpeechThaiLanguage(Platform.OS),
        voice: thaiVoice?.identifier,
        rate: 1.02,
        pitch: 1.0,
        onDone: onEnd,
        onError: onEnd,
      });
    } catch (err) {
      console.warn('Native Thai TTS warning:', err);
      if (onEnd) onEnd();
    }
  })();
}

/**
 * หยุดการพากย์เสียงทุกชนิด
 */
export function stopThaiVoice() {
  activeSpeechSessionId++;
  if (activeThaiAudioEl) {
    try {
      activeThaiAudioEl.pause();
      activeThaiAudioEl.currentTime = 0;
    } catch {}
    activeThaiAudioEl = null;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (e) {}
  }
  Speech.stop().catch(() => {});
}

/**
 * ฟังก์ชันสร้างคำตอบวิเคราะห์เชิงลึกและเสนอแนวทางพัฒนา/แก้ปัญหาเสมือนคนจริง (Human Executive Co-Thinker)
 * ยึดกฎผู้ก่อตั้งข้อ 41, 42, 44, 47, 50:
 * 1. วิเคราะห์จุดอ่อน/ความเสี่ยง (Root Cause & Risk Analysis)
 * 2. เทียบเคียงแนวคิดธุรกิจที่ประสบความสำเร็จ (Proven Case Study)
 * 3. เสนอทางเลือกในการพัฒนา/แก้ไขปัญหา (ทางเลือก A / ทางเลือก B) สั้นกระชับ ตรงจุด
 */
export function generateExecutiveReply(
  deptKey: DepartmentKey,
  ceoMessage: string
): { replyText: string; spokenText: string } {
  const query = ceoMessage.toLowerCase();

  // 1. CTO (ก้องภพ - เทคโนโลยี, แก้ปัญหาวิกฤตระบบออนไลน์จริง, แผนที่ Google Maps, GPS 1s, การขึ้น Play Store ธ.ค. 2569)
  if (deptKey === 'cto') {
    // กรณีที่ 1: วิกฤตจุดอับสัญญาณเน็ต 3G/Offline + พิกัด GPS แกว่ง ขณะโทร 3 สาย รอ 10 นาที + ถ่ายรูปคืนอาหาร
    if (
      query.includes('อับสัญญาณ') ||
      query.includes('เน็ตหลุด') ||
      query.includes('เน็ตช้า') ||
      query.includes('offline') ||
      query.includes('3g') ||
      query.includes('แกว่ง') ||
      (query.includes('10 นาที') && query.includes('gps'))
    ) {
      const text =
        `💻 [คุณก้องภพ CTO — วิเคราะห์และแก้ปัญหาวิกฤต: จุดอับสัญญาณเน็ต & GPS แกว่งหน้างานจริง]:\n` +
        `• โจทย์ทดสอบ: "${ceoMessage}"\n\n` +
        `🔍 1. วิเคราะห์ต้นตอและผลกระทบถ้าไม่แก้ (Root Cause & Impact):\n` +
        `   • ในหมู่บ้านรอบนอกของ อ.ศรีธาตุ และ อ.ท่าคันโท สัญญาณมือถืออาจดรอปเป็น 3G/Edge ทำให้ค่าความคลาดเคลื่อน GPS (Accuracy Radius) กว้างขึ้นเป็น 150–250 เมตร และอัปโหลดรูปถ่ายขนาดใหญ่ (3–5 MB) ค้างจนแอปหมุนไม่หยุด\n` +
        `   • ผลกระทบ: ไรเดอร์ที่โทรครบ 3 สายและรอครบ 10 นาทีจริง จะกดยืนยันหรือส่งรูปคืนอาหารไม่ได้ ทำให้ไรเดอร์เสียเวลาวิ่งงานถัดไปและเกิดข้อพิพาทเรื่องเงินสำรองจ่าย\n\n` +
        `🌏 2. แนวทางวิศวกรรมระดับโลก (Grab / Uber Offline-First Telemetry):\n` +
        `   • ใช้ระบบ "Offline-First Signed Proof Queue" คู่กับ "Adaptive GPS Accuracy Buffer" และบีบอัดรูปภาพในเครื่องเหลือไม่เกิน 180 KB ก่อนส่ง\n\n` +
        `💡 3. ทางเลือกในการแก้ไขและพัฒนา (Actionable Options):\n` +
        `   • ทางเลือก A (แนะนำ — ปลอดภัยและไม่ติดขัดหน้างาน): บีบอัดรูปถ่ายอัตโนมัติเหลือ 180 KB (ส่งผ่านเน็ตขีดเดียวได้ใน 1.2 วินาที) + หากสัญญาณเน็ตหลุดขณะอยู่หน้าบ้านลูกค้าหรือหน้าร้าน ให้บันทึก "พิกัด GPS + เวลาโทรครบ 3 สาย + เวลาครบ 10 นาที + รูปถ่าย" ลงคิวหน่วยความจำเครื่องไรเดอร์แบบเข้ารหัสเวลาจริง (Cryptographic Timestamp) แล้วซิงค์ขึ้นเซิร์ฟเวอร์อัตโนมัติทันทีที่สัญญาณกลับมา\n` +
        `   • ทางเลือก B: ขยายรัศมีตรวจจับ GPS หน้าบ้านจาก 150 ม. เป็น 300 ม. เฉพาะเมื่อค่าความแม่นยำดาวเทียม (GPS Accuracy) แย่กว่า 100 เมตร`;
      return {
        replyText: text,
        spokenText:
          'เรียนท่าน CEO ก้องภพวิเคราะห์ปัญหาจุดอับสัญญาณเน็ตและจีพีเอสแกว่งในศรีธาตุและท่าคันโทแล้ว ขอเสนอทางเลือกเอ คือบีบอัดรูปถ่ายเหลือ 180 กิโลไบต์ และบันทึกหลักฐานการโทร 3 สาย รอ 10 นาทีพร้อมพิกัดลงเครื่องแบบเข้ารหัสเวลา เพื่อซิงค์อัตโนมัติทันทีที่มีสัญญาณครับ',
      };
    }

    // กรณีที่ 2: วิกฤตไรเดอร์/มิจฉาชีพใช้แอป Fake GPS (Mock Location) หลอกพิกัดเพื่อโกงเงินคืนค่าอาหาร
    if (
      query.includes('fake gps') ||
      query.includes('หลอกพิกัด') ||
      query.includes('ปลอมพิกัด') ||
      query.includes('mock location') ||
      query.includes('ฮั้ว') ||
      query.includes('โกง')
    ) {
      const text =
        `💻 [คุณก้องภพ CTO — วิเคราะห์และแก้ปัญหาวิกฤต: ป้องกันแอปปลอมพิกัด (Fake GPS) ฮั้วโกงเงินคืนค่าอาหาร]:\n` +
        `• โจทย์ทดสอบ: "${ceoMessage}"\n\n` +
        `🔍 1. วิเคราะห์ช่องโหว่และผลกระทบถ้าไม่แก้ (Vulnerability & Financial Risk):\n` +
        `   • แพลตฟอร์มจะคืนเงินต้นทุนค่าอาหาร (สูงสุด 500฿) + ค่ารอบให้ไรเดอร์เมื่อมีพิกัด GPS ไปบ้านลูกค้าและกลับมาที่ร้าน หากมิจฉาชีพใช้แอป Fake GPS วาร์ปพิกัดไปหน้าบ้านลูกค้าแล้ววาร์ปกลับมาหน้าร้านโดยไม่ได้ขี่รถจริง แพลตฟอร์มที่มีกำไรน้อย (GP 5% + ค่าระบบ 2฿) จะขาดทุนหนักทันที\n\n` +
        `🌏 2. แนวทางวิศวกรรมระดับโลก (Grab Anti-Spoofing & Teleport Detection):\n` +
        `   • ตรวจสอบ 3 ชั้นพร้อมกัน: (1) เช็กสถานะ mocked=true จากระบบปฏิบัติการ Android/iOS (2) คำนวณความเร็วการเคลื่อนที่ระหว่างจุด (Velocity & Road Teleport Check: หากพิกัดกระโดดเกิน 120 กม./ชม. หรือไม่ขยับตามเส้นทางถนนจริง จะล็อกทันที) และ (3) บังคับถ่ายรูปคืนอาหารสดจากกล้อง (Live Camera Stream) ห้ามเลือกรูปเก่าจากอัลบั้ม\n\n` +
        `💡 3. ทางเลือกในการแก้ไขและพัฒนา (Actionable Options):\n` +
        `   • ทางเลือก A (แนะนำ — ป้องกันโกงได้ 100%): เปิดระบบตรวจจับ Fake GPS + คำนวณความเร็วเดินทางจริง (Velocity Guard) + บังคับให้ร้านค้ากดปุ่ม "ยืนยันรับอาหารคืนแล้ว" ในแอปของร้านค้าควบคู่กับรูปถ่ายของไรเดอร์ ก่อนที่ระบบจะโอนเงินต้นทุนค่าอาหารคืนให้ไรเดอร์\n` +
        `   • ทางเลือก B: ตรวจจับเฉพาะสถานะ Mock Location และล็อกการเบิกเงินไว้รอแอดมินตรวจสอบในรอบถอนเงินวันถัดไป (ยอดวันนี้ถอนได้พรุ่งนี้)`;
      return {
        replyText: text,
        spokenText:
          'เรียนท่าน CEO ก้องภพวิเคราะห์ช่องโหว่การใช้แอปปลอมพิกัดเพื่อโกงเงินชดเชยค่าอาหารแล้ว ขอเสนอทางเลือกเอ คือตรวจจับความเร็วการเคลื่อนที่จริง ห้ามวาร์ปพิกัด บังคับถ่ายรูปสดจากกล้อง และให้ร้านค้ากดรับรองว่าได้รับอาหารคืนจริงก่อนโอนเงินคืนไรเดอร์ครับ',
      };
    }

    // กรณีที่ 3: วิกฤตออเดอร์ทะลักช่วงเที่ยง ไรเดอร์ 5 คนกดแย่งรับงานเดียวกันพร้อมกัน (Race Condition) + โควตา Google Maps พุ่ง
    if (
      query.includes('แย่งกด') ||
      query.includes('พร้อมกัน') ||
      query.includes('race condition') ||
      query.includes('ออเดอร์ทะลัก') ||
      query.includes('โควตา') ||
      query.includes('เที่ยง') ||
      query.includes('ชนกัน')
    ) {
      const text =
        `💻 [คุณก้องภพ CTO — วิเคราะห์และแก้ปัญหาวิกฤต: ไรเดอร์แย่งกดรับงานพร้อมกัน (Race Condition) & คุมค่าใช้จ่าย Google Maps API]:\n` +
        `• โจทย์ทดสอบ: "${ceoMessage}"\n\n` +
        `🔍 1. วิเคราะห์ต้นตอและผลกระทบถ้าไม่แก้:\n` +
        `   • (1) ช่วงพีค 12:00 น. หากไรเดอร์ 5 คนกดปุ่ม "รับงาน" ออเดอร์เดียวกันในเสี้ยววินาที ถ้าเช็กแค่ฝั่งหน้าแอป จะเกิดอาการ "รับงานชนกัน 2 คน" แล้ววิ่งไปรับอาหารซ้ำร้านเดียวกัน\n` +
        `   • (2) หากลูกค้า 100 คนพิมพ์ค้นหาชื่อร้านในศรีธาตุ-ท่าคันโทรัวๆ โดยไม่แคช จะกินโควตา Google Maps Places API ฟรี $200/เดือนหมดเร็วกว่ากำหนด\n\n` +
        `🌏 2. แนวทางวิศวกรรมระดับโลก (Database Atomic Row Locking & Local Place Cache):\n` +
        `   • ใช้คำสั่งฐานข้อมูล PostgreSQL "FOR UPDATE SKIP LOCKED" ในฟังก์ชันรับงาน และสร้างตารางแคชพิกัดสถานที่ท้องถิ่น (Local Landmark Cache)\n\n` +
        `💡 3. ทางเลือกในการแก้ไขและพัฒนา (Actionable Options):\n` +
        `   • ทางเลือก A (แนะนำ — ล็อกงานแม่นยำ 100% + ประหยัดเงินสูงสุด): ล็อกการรับงานระดับฐานข้อมูล (Atomic Transaction) ให้ไรเดอร์คนที่คำสั่งมาถึงเสี้ยววินาทีแรกและมีงานค้าง < 3 งานได้งานไปคนเดียวทันที ส่วนคนที่กดช้ากว่า 0.01 วินาทีจะขึ้นป๊อปอัปแจ้งว่า "มีไรเดอร์ท่านอื่นรับงานนี้แล้ว" พร้อมบันทึกชื่อร้าน/สถานที่ที่ค้นหาจาก Google Maps ลงฐานข้อมูลของเราอัตโนมัติ (ค้นหาครั้งต่อไปดึงจากฐานข้อมูลเราฟรี 0 บาท ลดค่า API ลง 85%)\n` +
        `   • ทางเลือก B: เปลี่ยนจากระบบกดแย่งกัน เป็นระบบจ่ายงานเจาะจงให้ไรเดอร์ที่อยู่ใกล้ร้านที่สุดทีละคน (มีเวลากดรับ 20 วินาที)`;
      return {
        replyText: text,
        spokenText:
          'เรียนท่าน CEO ก้องภพวิเคราะห์ปัญหาไรเดอร์แย่งกดรับงานพร้อมกันช่วงเที่ยงและโควตา Google Maps แล้ว ขอเสนอทางเลือกเอ คือใช้ระบบล็อกแถวข้อมูลระดับฐานข้อมูลป้องกันการรับงานซ้ำร้อยเปอร์เซ็นต์ และบันทึกสถานที่ที่เคยค้นหาลงฐานข้อมูลเราเพื่อลดค่าเอพีไอลง 85 เปอร์เซ็นต์ครับ',
      };
    }

    if (query.includes('gps') || query.includes('นำทาง') || query.includes('grab') || query.includes('แผนที่') || query.includes('หมุด')) {
      const text =
        `💻 [คุณก้องภพ CTO — วิเคราะห์ระบบแผนที่ & นำทาง GPS 1s]:\n\n` +
        `🔍 1. วิเคราะห์จุดอ่อน/ความเสี่ยง:\n` +
        `   • ในพื้นที่ อ.ศรีธาตุ และ อ.ท่าคันโท บางจุดสัญญาณมือถืออาจสลับ 4G/3G หากพึ่งพาการดึงแผนที่ออนไลน์อย่างเดียว อาจทำให้หมุดค้างเวลาไรเดอร์วิ่งเข้าซอยลึก\n\n` +
        `🌏 2. แนวคิดจากแพลตฟอร์มระดับโลก (Grab / Uber):\n` +
        `   • ใช้ระบบแคชเส้นทางล่วงหน้า (Route Geometry Caching) คู่กับ GPS เครื่องจริงทุก 1 วินาที ต่อให้เน็ตสะดุดกลางทาง เส้นสีเหลืองและเสียงบอกทางภาษาไทยก็ยังทำงานต่อได้ไม่หลุด\n\n` +
        `💡 3. ข้อเสนอแนวทางพัฒนา:\n` +
        `   • ทางเลือก A (แนะนำ): เปิดใช้ Google Maps Places API แท้คู่กับระบบจำเส้นทางออฟไลน์ชั่วคราวในเครื่องไรเดอร์ (แม่นยำ 100% และประหยัดโควตา Google Maps ฟรี $200/เดือน)\n` +
        `   • ทางเลือก B: ดึงพิกัดใหม่ทุกครั้งที่ขยับ (แม่นยำแต่เปลืองโควตา API กว่า 3 เท่า)`;
      return {
        replyText: text,
        spokenText: 'เรียนท่าน CEO ก้องภพวิเคราะห์ระบบแผนที่แล้ว แนะนำให้เปิดใช้ Google Maps แท้คู่กับระบบแคชเส้นทางในเครื่องไรเดอร์ เพื่อป้องกันสัญญาณเน็ตสะดุดในพื้นที่ศรีธาตุและท่าคันโทครับ',
      };
    }
    if (query.includes('store') || query.includes('สโตร์') || query.includes('ธันวา') || query.includes('play')) {
      const text =
        `💻 [คุณก้องภพ CTO — วิเคราะห์แผนนำแอปขึ้น Google Play Store ธ.ค. 2569]:\n\n` +
        `🔍 1. วิเคราะห์จุดอ่อน/สิ่งที่ต้องระวัง:\n` +
        `   • บัญชี Google Play Developer บุคคลธรรมดาบังคับให้มีผู้ทดสอบ 12 คน ทดสอบต่อเนื่อง 14 วันก่อนปล่อยแอปจริง หากเริ่มช้ากว่าต้นเดือน พ.ย. 2569 จะเปิดไม่ทันธันวาคม\n\n` +
        `💡 2. ข้อเสนอแผนปฏิบัติการ:\n` +
        `   • ทางเลือก A (แนะนำ): เปิดบัญชีนักพัฒนาและอัปโหลดไฟล์ AAB รอบ Closed Testing ตั้งแต่ต้นเดือน พ.ย. 2569 โดยใช้เครื่องไรเดอร์นำร่องในศรีธาตุ-ท่าคันโท 12 เครื่องช่วยกดทดสอบครบ 14 วัน\n` +
        `   • ทางเลือก B: จดทะเบียนนิติบุคคล (ไม่ต้องรอ 14 วัน แต่ต้องรอรหัส DUNS ประมาณ 30 วัน)`;
      return {
        replyText: text,
        spokenText: 'ก้องภพวิเคราะห์แผนขึ้น Play Store เดือนธันวาคม 2569 แล้ว แนะนำให้เริ่มส่งแอปทดสอบ Closed Testing 14 วันตั้งแต่ต้นเดือนพฤศจิกายน เพื่อให้เปิดใช้งานจริงทันธันวาคมแน่นอนครับ',
      };
    }
    const text =
      `💻 [คุณก้องภพ CTO — วิเคราะห์และเสนอแนวทางพัฒนาทางเทคนิค]:\n` +
      `• โจทย์ที่ได้รับ: "${ceoMessage}"\n` +
      `🔍 1. จุดอ่อน/ความเสี่ยงที่ตรวจพบ: หากระบบขยายจาก 2 อำเภอ (ศรีธาตุ-ท่าคันโท) ไปทั่วภาคอีสาน การล็อกอิน OTP แบบจำถาวรและการซิงค์ออเดอร์เรียลไทม์ต้องมีระบบตัดการเชื่อมต่อซ้ำซ้อนเพื่อไม่ให้เซิร์ฟเวอร์หน่วง\n` +
      `💡 2. ข้อเสนอแนวทางแก้ไข:\n` +
      `   • ทางเลือก A (แนะนำ): ใช้ระบบเชื่อมตรง Supabase Realtime เฉพาะออเดอร์ในรัศมีอำเภอของไรเดอร์ (เร็วขึ้น 4 เท่าและประหยัดค่าเซิร์ฟเวอร์)\n` +
      `   • ทางเลือก B: เพิ่มการแจ้งเตือน Push Notification สำรองเมื่อแอปพับหน้าจอ`;
    return {
      replyText: text,
      spokenText: `ก้องภพวิเคราะห์โจทย์ ${ceoMessage} แล้ว ขอเสนอทางเลือกใช้ระบบกรองออเดอร์เฉพาะรัศมีอำเภอของไรเดอร์ เพื่อให้แอปทำงานเร็วและเสถียรที่สุดครับ`,
    };
  }

  // 2. CFO (พิมพ์ใจ - การเงิน, GP 5%, รอบถอนเงินวันนี้ถอนพรุ่งนี้, งานเงินสด 500฿)
  if (deptKey === 'cfo') {
    const text =
      `💰 [คุณพิมพ์ใจ CFO — วิเคราะห์การเงินและความเสี่ยงสภาพคล่อง]:\n` +
      `• ประเด็นวิเคราะห์: "${ceoMessage}"\n\n` +
      `🔍 1. วิเคราะห์จุดอ่อน/ช่องโหว่ทางการเงิน:\n` +
      `   • กฎของเราคือ "กำไรน้อยเติบโตตามการใช้งานจริง (GP 5% + ค่าระบบ 2฿)" หากมีกรณีลูกค้าเทงานเงินสดแล้วแพลตฟอร์มต้องควักเนื้อคืนทุนค่าอาหารให้ไรเดอร์บ่อยๆ จะกินกำไรสะสมของแพลตฟอร์มทันที (คืนค่าอาหาร 1 ออเดอร์ = ต้องวิ่งชดเชยประมาณ 18 ออเดอร์)\n\n` +
      `🌏 2. แนวคิดจากธุรกิจที่ประสบความสำเร็จ (DoorDash / Grab):\n` +
      `   • ใช้ระบบ "Trust Tier" คือลูกค้าใหม่บังคับจ่ายพร้อมเพย์ QR 100% และระบบรอบถอนเงิน "ยอดวันนี้ถอนได้พรุ่งนี้" เพื่อให้แพลตฟอร์มมีเวลาตรวจสอบความถูกต้องของรูปถ่ายคืนอาหารและพิกัด GPS ก่อนโอนเงินออก\n\n` +
      `💡 3. ข้อเสนอแนวทางพัฒนา:\n` +
      `   • ทางเลือก A (แนะนำ): ตั้งกองทุนสำรองความเสี่ยง 1 บาทจากค่าระบบแยกไว้ในบัญชี และล็อกให้ลูกค้าที่มีประวัติสั่งสำเร็จเกิน 1 ครั้งเท่านั้นที่สั่งเงินสด (ไม่เกิน 500฿) ได้\n` +
      `   • ทางเลือก B: จำกัดวงเงินสดสำหรับลูกค้าที่สั่งครั้งที่ 2 ไว้ไม่เกิน 250 บาทก่อน แล้วค่อยขยายเป็น 500 บาทเมื่อสั่งครบ 3 ครั้ง`;
    return {
      replyText: text,
      spokenText:
        'พิมพ์ใจวิเคราะห์ด้านการเงินแล้วค่ะ จุดที่ต้องระวังคือการควักเนื้อคืนค่าอาหารกรณีลูกค้าเทงานเงินสด จึงขอเสนอให้ค่อยๆ ปลดล็อกเพดานเงินสดตามประวัติการรับของของลูกค้า เพื่อปกป้องกำไรของแพลตฟอร์มค่ะ',
    };
  }

  // 3. COO (ธีรพงษ์ - ปฏิบัติการ, ไรเดอร์ศรีธาตุ-ท่าคันโท, กฎโทร 3 สายรอ 10 นาที, Mart)
  if (deptKey === 'coo') {
    const text =
      `🛵 [คุณธีรพงษ์ COO — วิเคราะห์หน้างานไรเดอร์ อ.ศรีธาตุ & อ.ท่าคันโท]:\n` +
      `• ประเด็นวิเคราะห์: "${ceoMessage}"\n\n` +
      `🔍 1. วิเคราะห์จุดอ่อน/ปัญหาหน้างานจริง:\n` +
      `   • ในพื้นที่อำเภอศรีธาตุและท่าคันโท ช่วงพักเที่ยง (11:30–13:00 น.) และช่วงฝนตก ออเดอร์จะกระจุกตัวที่ตลาดสดและหน้าโรงเรียน หากไรเดอร์ไปรอคิวร้านตามสั่งนานเกิน 15 นาที งานในคิวที่ 2-3 จะส่งช้าตามไปด้วย\n\n` +
      `🌏 2. แนวคิดจากแพลตฟอร์มระดับโลก (Meituan Hyperlocal):\n` +
      `   • แยกการจ่ายงานให้ไรเดอร์กดรับหลังร้านกด "เริ่มทำอาหาร" แล้ว 5 นาที เพื่อลดเวลาไรเดอร์ไปยืนรอหน้าร้านเฉยๆ\n\n` +
      `💡 3. ข้อเสนอแนวทางแก้ไขและพัฒนา:\n` +
      `   • ทางเลือก A (แนะนำ): ให้ร้านค้ากดระบุเวลาเตรียมอาหารจริง (10/15 นาที) แล้วระบบแจ้งเตือนไรเดอร์ให้เข้าไปรับเมื่ออาหารใกล้เสร็จ พร้อมบังคับถ่ายรูปรับ-ส่งทุกออเดอร์\n` +
      `   • ทางเลือก B: จัดจุดสแตนด์บายไรเดอร์ประจำตลาดสดเทศบาลศรีธาตุและตลาดท่าคันโท จุดละ 3–5 คันในช่วงเวลาเร่งด่วน`;
    return {
      replyText: text,
      spokenText:
        'ธีรพงษ์วิเคราะห์หน้างานไรเดอร์ในศรีธาตุและท่าคันโทแล้วครับ จุดที่เป็นคอขวดคือการรออาหารหน้าร้านช่วงเที่ยง ขอเสนอให้จัดจุดสแตนด์บายไรเดอร์ที่ตลาดสดและแจ้งเตือนเมื่อร้านปรุงใกล้เสร็จครับ',
    };
  }

  // 4. CMO (ศศิธร - การตลาดแบบไม่ใช้โค้ดส่วนลด/ไม่เผาเงิน, เหรียญทองดำริ 1 ล้านเหรียญ)
  if (deptKey === 'cmo') {
    const text =
      `📢 [คุณศศิธร CMO — วิเคราะห์กลยุทธ์การตลาดแบบไม่เผาเงินโปรโมชัน]:\n` +
      `• ประเด็นวิเคราะห์: "${ceoMessage}"\n\n` +
      `🔍 1. วิเคราะห์จุดอ่อน/ความท้าทาย:\n` +
      `   • เนื่องจากนโยบายเหล็กของเราคือ "ไม่มีโค้ดส่วนลดและไม่มีส่งฟรี" ช่วงเปิดตัววันแรก ลูกค้าอาจยังไม่เห็นความต่างหากเราไม่ชูเรื่อง "ราคาอาหารในแอปเท่าหน้าร้านจริง + สะสมเหรียญทองดำริจำกัด 1 ล้านเหรียญ"\n\n` +
      `🌏 2. แนวคิดจากธุรกิจที่ประสบความสำเร็จ (Local Community Flywheel):\n` +
      `   • ใช้แม่ค้าและไรเดอร์คนในพื้นที่เป็นกระบอกเสียง เพราะเมื่อร้านเสีย GP แค่ 5% ร้านจะไม่บวกราคาอาหารเพิ่ม ทำให้ลูกค้าจ่ายถูกกว่าแอปเจ้าใหญ่ที่บวกค่าอาหาร 30% โดยอัตโนมัติ\n\n` +
      `💡 3. ข้อเสนอแนวทางพัฒนาการตลาด:\n` +
      `   • ทางเลือก A (แนะนำ): ติดป้ายหน้าร้านพาร์ทเนอร์ในศรีธาตุ-ท่าคันโทว่า "สั่งผ่าน DUMRI ราคาเท่าหน้าร้าน + สะสมเหรียญทองดำริแลกส่วนลดและสิทธิพิเศษ (มีจำกัด 1 ล้านเหรียญ)"\n` +
      `   • ทางเลือก B: ทำคลิปสั้น TikTok แนะนำร้านเด็ดประจำอำเภอศรีธาตุและท่าคันโทสัปดาห์ละ 3 ร้านฟรี เพื่อดึงลูกค้าในพื้นที่ให้โหลดแอป`;
    return {
      replyText: text,
      spokenText:
        'ศศิธรวิเคราะห์กลยุทธ์การตลาดแบบไม่ใช้โค้ดส่วนลดแล้วค่ะ จุดขายที่ทรงพลังที่สุดคือ ราคาอาหารเท่าหน้าร้านจริงเพราะ GP ต่ำเพียง 5% คู่กับการสะสมเหรียญทองดำริที่มีจำกัดแค่ 1 ล้านเหรียญค่ะ',
    };
  }

  // 5. Head of CX/RX (วาสนา - ประสบการณ์ผู้ใช้และการแก้ปัญหาข้อพิพาท)
  if (deptKey === 'cx') {
    const text =
      `⭐ [คุณวาสนา Head of CX/RX — วิเคราะห์ประสบการณ์ผู้ใช้ & การป้องกันข้อพิพาท]:\n` +
      `• ประเด็นวิเคราะห์: "${ceoMessage}"\n\n` +
      `🔍 1. วิเคราะห์จุดอ่อนที่อาจทำให้ลูกค้าหรือไรเดอร์หงุดหงิด:\n` +
      `   • ลูกค้าใหม่ที่ยังไม่เคยสั่งสำเร็จ เมื่อถูกบังคับจ่ายพร้อมเพย์ QR อาจลังเลว่าถ้าโอนแล้วร้านไม่รับออเดอร์จะได้เงินคืนอย่างไร ส่วนงาน Mart ลูกค้าอาจกลัวโอนผิดบัญชี\n\n` +
      `💡 2. ข้อเสนอแนวทางพัฒนาและแก้ไข:\n` +
      `   • ทางเลือก A (แนะนำ): แสดงข้อความรับประกันชัดเจนหน้าสแกน QR ว่า "หากร้านไม่รับออเดอร์ สามารถกดยกเลิกได้ฟรีทันที" และในแชท Mart ให้ขึ้นกรอบสีแดงเตือนให้เช็กชื่อบัญชีตรงกับชื่อร้านค้าทุกครั้ง\n` +
      `   • ทางเลือก B: เพิ่มปุ่มแชทด่วนสำเร็จรูปให้ไรเดอร์ส่งรูปจุดวางของและรูปป้าย QR ร้านค้าได้ในคลิกเดียว`;
    return {
      replyText: text,
      spokenText:
        'วาสนาวิเคราะห์จุดที่ลูกค้าใหม่อาจกังวลเวลาโอนพร้อมเพย์แล้วค่ะ ขอเสนอให้แสดงข้อความรับประกันการยกเลิกฟรีก่อนร้านรับออเดอร์ เพื่อให้ลูกค้าใหม่กล้าโอนเงินสั่งครั้งแรกได้ง่ายขึ้นค่ะ',
    };
  }

  // 6. Head of Legal (ทนายกฤษดา - กฎหมาย, สัญญาร้านค้า-ไรเดอร์, กฎ Play Store)
  if (deptKey === 'legal') {
    const text =
      `⚖️ [ทนายกฤษดา Head of Legal — วิเคราะห์ความเสี่ยงทางกฎหมาย & กฎ Play Store]:\n` +
      `• ประเด็นวิเคราะห์: "${ceoMessage}"\n\n` +
      `🔍 1. วิเคราะห์ช่องโหว่ทางกฎหมายที่ต้องระวัง:\n` +
      `   • (1) เหรียญดำริ 1 ล้านเหรียญ: การตัดคำว่า "หุ้น" ออกและใช้คำว่า "ใช้เป็นส่วนลดและรับสิทธิพิเศษสำหรับผู้ถือเหรียญ" ช่วยปิดความเสี่ยง พ.ร.บ. หลักทรัพย์ฯ (ก.ล.ต.) และผ่านเกณฑ์ Google Play 100%\n` +
      `   • (2) กรณีไรเดอร์โกงค่าของ Mart หรือฮั้วกับลูกค้าเทงานเงินสด: ต้องมีหลักฐานดิจิทัล (รูปถ่ายคู่ป้าย QR, พิกัด GPS หน้าบ้าน, ประวัติโทร 3 สายรอ 10 นาที และรูปคืนอาหารที่ร้าน) เก็บไว้ในระบบ 90 วันเพื่อใช้แจ้งความดำเนินคดีได้ทันที\n\n` +
      `💡 2. ข้อเสนอแนวทางป้องกัน:\n` +
      `   • ทางเลือก A (แนะนำ): บังคับให้ร้านค้าและไรเดอร์กดติ๊กยอมรับสัญญา 5–6 ข้อในหน้าสมัคร (ดำเนินการบรรจุลงระบบแล้ว) พร้อมบันทึกเวลาและเลขเครื่องที่กดยอมรับเป็นหลักฐานทางกฎหมาย\n` +
      `   • ทางเลือก B: เพิ่มปุ่ม "พิมพ์ใบสรุปหลักฐานแจ้งความ (PDF/รายงาน)" สำหรับแอดมินเมื่อพบไรเดอร์หรือลูกค้าทุจริต`;
    return {
      replyText: text,
      spokenText:
        'ทนายกฤษดาวิเคราะห์ข้อกฎหมายแล้วครับ การระบุว่าเหรียญดำริใช้เป็นส่วนลดและรับสิทธิพิเศษโดยไม่ใช้คำว่าหุ้น ช่วยให้ปลอดภัยต่อกฎหมายร้อยเปอร์เซ็นต์ และเสนอให้มีระบบออกรายงานหลักฐานดิจิทัลเมื่อต้องดำเนินคดีผู้ทุจริตครับ',
    };
  }

  return {
    replyText: `วิเคราะห์คำสั่ง "${ceoMessage}" เรียบร้อยครับ/ค่ะ พร้อมเสนอทางเลือกและลงมือปฏิบัติทันที!`,
    spokenText: `วิเคราะห์คำสั่งเรียบร้อยค่ะ พร้อมเสนอทางเลือกและปฏิบัติการทันทีค่ะ`,
  };
}
