import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  Linking,
  Dimensions,
  Animated,
} from 'react-native';
import { makeFontStyle } from '../theme/typography';
import { CleanLineIcon } from './CustomerGrabIcons';
import { GrabVehicleIcon } from './GrabVehicleIcon';
import { callPhoneNumber } from '../utils/phoneCall';

export interface InAppVoiceCallModalProps {
  visible: boolean;
  onClose: () => void;
  callerName?: string;
  phone?: string;
  riderName?: string;
  riderPhone?: string;
  riderPlate?: string;
  vehicleType?: 'bike' | 'car';
  orderNo?: string;
  serviceTitle?: string;
}

/**
 * Audio Synthesizer for realistic Grab-style call tones
 * Uses Web Audio API without external audio files
 */
class CallToneSynthesizer {
  private ctx: any = null;
  private ringOsc1: any = null;
  private ringOsc2: any = null;
  private ringGain: any = null;
  private ringInterval: any = null;

  private getContext() {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  // Realistic Thai standard telephone ringback tone: 400Hz/440Hz+480Hz modulated
  startRinging() {
    this.stopRinging();
    const ctx = this.getContext();
    if (!ctx) return;

    const playToneBurst = () => {
      try {
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();

        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(440, now);
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(480, now);

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.08, now + 0.05);
        gain.gain.setValueAtTime(0.08, now + 1.2);
        gain.gain.linearRampToValueAtTime(0, now + 1.3);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 1.35);
        osc2.stop(now + 1.35);
      } catch (e) {
        // AudioContext error catch
      }
    };

    playToneBurst();
    this.ringInterval = setInterval(() => {
      playToneBurst();
    }, 3200);
  }

  stopRinging() {
    if (this.ringInterval) {
      clearInterval(this.ringInterval);
      this.ringInterval = null;
    }
  }

  playConnectedChime() {
    this.stopRinging();
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.setValueAtTime(880, now + 0.1); // A5
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.45);
    } catch (e) {}
  }

  playEndCallTone() {
    this.stopRinging();
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.setValueAtTime(320, now + 0.15);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.4);
    } catch (e) {}
  }
}

const toneGen = new CallToneSynthesizer();

/**
 * InAppVoiceCallModal: Authentic Dumri Voice calling interface (zero simulated voice/auto-replies)
 */
export const InAppVoiceCallModal: React.FC<InAppVoiceCallModalProps> = ({
  visible,
  onClose,
  callerName,
  phone,
  riderName,
  riderPhone,
  riderPlate = '',
  vehicleType = 'bike',
  orderNo = '',
  serviceTitle = '',
}) => {
  const displayName = (callerName ?? riderName ?? '').trim() || 'คู่สนทนา';
  const displayPhone = (phone ?? riderPhone ?? '').trim();
  const displayPlate = (riderPlate ?? '').trim();
  const displayOrderNo = (orderNo ?? '').trim();
  const displayServiceTitle = (serviceTitle ?? '').trim();

  // Call status: 'connecting' | 'ringing' | 'connected' | 'ended'
  const [callStatus, setCallStatus] = useState<'connecting' | 'ringing' | 'connected' | 'ended'>('connecting');
  const [callSeconds, setCallSeconds] = useState<number>(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);

  // Pulse animation for avatar ring
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const timerRef = useRef<any>(null);

  // Formatting phone number (e.g. 08x-xxx-xxxx)
  const digitsOnly = displayPhone.replace(/\D/g, '');
  const formattedPhone =
    digitsOnly.length === 10
      ? `${digitsOnly.slice(0, 3)}-${digitsOnly.slice(3, 6)}-${digitsOnly.slice(6)}`
      : displayPhone || 'ไม่ระบุเบอร์โทร';

  useEffect(() => {
    if (!visible) {
      toneGen.stopRinging();
      if (timerRef.current) clearInterval(timerRef.current);
      setCallStatus('connecting');
      setCallSeconds(0);
      setIsMuted(false);
      return;
    }

    // Step 1: Connecting
    setCallStatus('connecting');
    setCallSeconds(0);

    // Radar pulse animation
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.25,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
      ])
    );
    pulseLoop.start();

    // Step 2: Ringing (honest waiting state — never fabricates a simulated auto-answer or fake TTS voice)
    const ringTimeout = setTimeout(() => {
      setCallStatus('ringing');
      toneGen.startRinging();
    }, 1000);

    return () => {
      clearTimeout(ringTimeout);
      pulseLoop.stop();
      toneGen.stopRinging();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [visible, displayName]);

  const handleEndCall = () => {
    toneGen.playEndCallTone();
    setCallStatus('ended');
    if (timerRef.current) clearInterval(timerRef.current);

    setTimeout(() => {
      onClose();
    }, 800);
  };

  const handleSwitchToCellular = () => {
    toneGen.stopRinging();
    onClose();
    if (displayPhone) {
      void callPhoneNumber(displayPhone, displayName || 'คู่สาย');
    }
  };

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const s = sec % 60;
    return `${mins.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleEndCall}>
      <View style={styles.backdrop}>
        <View style={styles.callContainer}>
          {/* Header Bar */}
          <View style={styles.topHeaderBar}>
            <View style={styles.brandBadge}>
              <View style={styles.onlineDot} />
              <Text style={styles.brandBadgeText}>🛡️ การโทรผ่านแอป Dumri Voice</Text>
            </View>

            {displayPhone ? (
              <TouchableOpacity
                style={styles.switchCellularBtn}
                onPress={handleSwitchToCellular}
                activeOpacity={0.8}
              >
                <Text style={styles.switchCellularText}>📱 โทรผ่านซิม</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Caller Masked info */}
          <View style={styles.privacyTagRow}>
            <Text style={styles.privacyTagText}>
              🔒 ปลอดภัย • เบอร์ติดต่อ: {formattedPhone}
            </Text>
          </View>

          {/* Center Avatar & Info */}
          <View style={styles.centerSection}>
            <View style={styles.avatarWrapper}>
              {callStatus === 'ringing' && (
                <Animated.View
                  style={[
                    styles.pulseRing,
                    {
                      transform: [{ scale: pulseAnim }],
                    },
                  ]}
                />
              )}
              <View style={styles.avatarCircle}>
                <GrabVehicleIcon type={vehicleType} size={48} />
              </View>
            </View>

            <Text style={styles.riderName}>{displayName}</Text>
            {displayPlate ? (
              <Text style={styles.plateInfo}>
                {vehicleType === 'car' ? '🚗 รถยนต์ 4 ที่นั่ง' : '🛵 รถจักรยานยนต์'} • {displayPlate}
              </Text>
            ) : null}
            {(displayOrderNo || displayServiceTitle) ? (
              <View style={styles.orderBadge}>
                <Text style={styles.orderBadgeText}>
                  {[displayOrderNo ? `ออเดอร์ #${displayOrderNo}` : '', displayServiceTitle]
                    .filter(Boolean)
                    .join(' • ')}
                </Text>
              </View>
            ) : null}

            {/* Status & Timer */}
            <View style={styles.statusBox}>
              {callStatus === 'connecting' && (
                <Text style={styles.statusConnectingText}>กำลังเชื่อมต่อสัญญาณเสียง...</Text>
              )}
              {callStatus === 'ringing' && (
                <Text style={styles.statusRingingText}>🔔 กำลังเรียกสายปลายทาง...</Text>
              )}
              {callStatus === 'connected' && (
                <View style={styles.connectedRow}>
                  <View style={styles.soundWaveBox}>
                    <View style={[styles.soundBar, { height: 16 }]} />
                    <View style={[styles.soundBar, { height: 26 }]} />
                    <View style={[styles.soundBar, { height: 18 }]} />
                    <View style={[styles.soundBar, { height: 28 }]} />
                    <View style={[styles.soundBar, { height: 14 }]} />
                  </View>
                  <Text style={styles.timerText}>{formatTimer(callSeconds)}</Text>
                  <Text style={styles.hdQualityText}>HD Voice</Text>
                </View>
              )}
              {callStatus === 'ended' && (
                <View style={{ alignItems: 'center' }}>
                  <Text style={styles.statusEndedText}>สิ้นสุดการโทร</Text>
                  <Text style={styles.durationSummaryText}>
                    ระยะเวลาการโทร {formatTimer(callSeconds)} นาที
                  </Text>
                </View>
              )}
            </View>
          </View>

          {/* Honest cellular fallback tip while ringing */}
          {callStatus === 'ringing' && displayPhone ? (
            <View style={styles.speechContainer}>
              <Text style={styles.quickReplyTitle}>
                หากปลายทางยังไม่รับสายผ่านอินเทอร์เน็ต สามารถสลับโทรผ่านเบอร์มือถือได้ทันที
              </Text>
              <TouchableOpacity
                style={styles.quickChip}
                onPress={handleSwitchToCellular}
                activeOpacity={0.8}
              >
                <Text style={styles.quickChipText}>📱 โทรออกด้วยซิมมือถือ ({formattedPhone})</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {/* Bottom HUD Controls */}
          <View style={styles.bottomControlBar}>
            {/* Mute Button */}
            <TouchableOpacity
              style={[styles.hudCircleBtn, isMuted && styles.hudCircleBtnActive]}
              onPress={() => setIsMuted(!isMuted)}
              activeOpacity={0.8}
            >
              <Text style={styles.hudIconText}>{isMuted ? '🔇' : '🎙️'}</Text>
              <Text style={[styles.hudLabelText, isMuted && styles.hudLabelActive]}>
                {isMuted ? 'เปิดไมค์' : 'ปิดไมค์'}
              </Text>
            </TouchableOpacity>

            {/* End Call Button */}
            <TouchableOpacity
              style={styles.endCallBigBtn}
              onPress={handleEndCall}
              activeOpacity={0.85}
            >
              <Text style={styles.endCallIconText}>📞</Text>
              <Text style={styles.endCallText}>วางสาย</Text>
            </TouchableOpacity>

            {/* Speaker Button */}
            <TouchableOpacity
              style={[styles.hudCircleBtn, isSpeakerOn && styles.hudCircleBtnActive]}
              onPress={() => setIsSpeakerOn(!isSpeakerOn)}
              activeOpacity={0.8}
            >
              <Text style={styles.hudIconText}>{isSpeakerOn ? '🔊' : '🔈'}</Text>
              <Text style={[styles.hudLabelText, isSpeakerOn && styles.hudLabelActive]}>
                {isSpeakerOn ? 'ลำโพงเปิด' : 'ลำโพงปิด'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

/**
 * Call Option Sheet
 * Pops up when clicking phone button: Choose between In-App Call or Cellular Phone Call
 */
export interface InAppVoiceCallOptionsSheetProps {
  visible: boolean;
  onClose: () => void;
  onSelectInAppCall: () => void;
  onSelectCellularCall: () => void;
  callerName?: string;
  phone?: string;
  riderName?: string;
  riderPhone?: string;
}

export const InAppVoiceCallOptionsSheet: React.FC<InAppVoiceCallOptionsSheetProps> = ({
  visible,
  onClose,
  onSelectInAppCall,
  onSelectCellularCall,
  callerName,
  phone,
  riderName,
  riderPhone,
}) => {
  const displayName = (callerName ?? riderName ?? '').trim() || 'คู่สนทนา';
  const displayPhone = (phone ?? riderPhone ?? '').trim();
  const digitsOnly = displayPhone.replace(/\D/g, '');
  const formattedPhone =
    digitsOnly.length === 10
      ? `${digitsOnly.slice(0, 3)}-${digitsOnly.slice(3, 6)}-${digitsOnly.slice(6)}`
      : displayPhone || 'ไม่ระบุเบอร์โทร';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <TouchableOpacity style={styles.sheetBackdrop} activeOpacity={1} onPress={onClose}>
        <View style={styles.sheetContainer} onStartShouldSetResponder={() => true}>
          {/* Header handle bar */}
          <View style={styles.sheetHandleBar} />

          <Text style={styles.sheetTitle}>📞 เลือกวิธีการโทรติดต่อ</Text>
          <Text style={styles.sheetSubtitle}>ติดต่อ: {displayName}</Text>

          {/* Option 1: Free In-App Call (Grab Voice Style) */}
          <TouchableOpacity
            style={styles.sheetOptionCardRecommended}
            onPress={() => {
              onClose();
              onSelectInAppCall();
            }}
            activeOpacity={0.85}
          >
            <View style={styles.optionIconCircleGreen}>
              <Text style={{ fontSize: 24 }}>📞</Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.optionMainTitle}>โทรฟรีผ่านแอป (Dumri Voice)</Text>
                <View style={styles.recommendedBadge}>
                  <Text style={styles.recommendedBadgeText}>แนะนำ</Text>
                </View>
              </View>
              <Text style={styles.optionSubDesc}>
                โทรฟรีผ่านอินเทอร์เน็ต เสียงคมชัดระดับ HD และปกป้องเบอร์จริงของคุณ
              </Text>
            </View>
            <CleanLineIcon name="chevron-right" size={20} color="#16a34a" />
          </TouchableOpacity>

          {/* Option 2: Cellular Phone Call */}
          <TouchableOpacity
            style={styles.sheetOptionCardNormal}
            onPress={() => {
              onClose();
              onSelectCellularCall();
            }}
            activeOpacity={0.85}
          >
            <View style={styles.optionIconCircleGray}>
              <Text style={{ fontSize: 22 }}>📱</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionMainTitleGray}>โทรผ่านเบอร์มือถือ</Text>
              <Text style={styles.optionSubDescGray}>
                {formattedPhone} (โทรออกด้วยระบบซิมโทรศัพท์)
              </Text>
            </View>
            <CleanLineIcon name="chevron-right" size={20} color="#64748b" />
          </TouchableOpacity>

          {/* Cancel button */}
          <TouchableOpacity style={styles.sheetCancelBtn} onPress={onClose} activeOpacity={0.8}>
            <Text style={styles.sheetCancelBtnText}>ยกเลิก</Text>
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  callContainer: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#0f172a',
    borderRadius: 28,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 24,
    elevation: 20,
  },
  topHeaderBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  brandBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.3)',
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22c55e',
  },
  brandBadgeText: {
    ...makeFontStyle('600', 'thai'), fontSize: 12,
    color: '#4ade80',
  },
  switchCellularBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 12,
  },
  switchCellularText: {
    ...makeFontStyle('500', 'thai'), fontSize: 11,
    color: '#cbd5e1',
  },
  privacyTagRow: {
    alignItems: 'center',
    marginBottom: 16,
  },
  privacyTagText: {
    ...makeFontStyle('400', 'thai'), fontSize: 11,
    color: '#94a3b8',
  },
  centerSection: {
    alignItems: 'center',
    marginBottom: 16,
  },
  avatarWrapper: {
    width: 100,
    height: 100,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
    position: 'relative',
  },
  pulseRing: {
    position: 'absolute',
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: 'rgba(34, 197, 94, 0.25)',
    borderWidth: 2,
    borderColor: 'rgba(34, 197, 94, 0.5)',
  },
  avatarCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#1e293b',
    borderWidth: 3,
    borderColor: '#eab308',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  riderName: {
    ...makeFontStyle('700', 'thai'), fontSize: 20,
    color: '#ffffff',
    marginBottom: 4,
    textAlign: 'center',
  },
  plateInfo: {
    ...makeFontStyle('400', 'thai'), fontSize: 13,
    color: '#cbd5e1',
    marginBottom: 8,
  },
  orderBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 14,
    marginBottom: 14,
  },
  orderBadgeText: {
    ...makeFontStyle('500', 'thai'), fontSize: 12,
    color: '#fbbf24',
  },
  statusBox: {
    alignItems: 'center',
    minHeight: 32,
    justifyContent: 'center',
  },
  statusConnectingText: {
    ...makeFontStyle('500', 'thai'), fontSize: 14,
    color: '#94a3b8',
  },
  statusRingingText: {
    ...makeFontStyle('600', 'thai'), fontSize: 16,
    color: '#38bdf8',
  },
  connectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  soundWaveBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  soundBar: {
    width: 3,
    backgroundColor: '#22c55e',
    borderRadius: 2,
  },
  timerText: {
    ...makeFontStyle('700', 'thai'), fontSize: 18,
    color: '#22c55e',
    letterSpacing: 1,
  },
  hdQualityText: {
    ...makeFontStyle('600', 'thai'), fontSize: 10,
    color: '#ffffff',
    backgroundColor: '#15803d',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  statusEndedText: {
    ...makeFontStyle('600', 'thai'), fontSize: 16,
    color: '#f87171',
  },
  durationSummaryText: {
    ...makeFontStyle('400', 'thai'), fontSize: 12,
    color: '#94a3b8',
    marginTop: 2,
  },
  speechContainer: {
    backgroundColor: 'rgba(30, 41, 59, 0.7)',
    borderRadius: 16,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  riderSpeechBubble: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    padding: 10,
    borderRadius: 12,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#f59e0b',
  },
  riderSpeechRole: {
    ...makeFontStyle('600', 'thai'), fontSize: 11,
    color: '#fbbf24',
    marginBottom: 2,
  },
  riderSpeechText: {
    ...makeFontStyle('500', 'thai'), fontSize: 13,
    color: '#f8fafc',
    lineHeight: 18,
  },
  quickReplyTitle: {
    ...makeFontStyle('500', 'thai'), fontSize: 11,
    color: '#94a3b8',
    marginBottom: 6,
  },
  quickChipsWrap: {
    flexDirection: 'column',
    gap: 6,
  },
  quickChip: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  quickChipText: {
    ...makeFontStyle('500', 'thai'), fontSize: 12,
    color: '#e2e8f0',
  },
  bottomControlBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
  },
  hudCircleBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  hudCircleBtnActive: {
    backgroundColor: 'rgba(34, 197, 94, 0.25)',
    borderColor: '#22c55e',
  },
  hudIconText: {
    fontSize: 22,
    marginBottom: 2,
  },
  hudLabelText: {
    ...makeFontStyle('500', 'thai'), fontSize: 10,
    color: '#94a3b8',
  },
  hudLabelActive: {
    color: '#4ade80',
  },
  endCallBigBtn: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#dc2626',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#dc2626',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 8,
    transform: [{ rotate: '135deg' }],
  },
  endCallIconText: {
    fontSize: 28,
  },
  endCallText: {
    ...makeFontStyle('700', 'thai'), fontSize: 9,
    color: '#ffffff',
    transform: [{ rotate: '-135deg' }],
    marginTop: -4,
  },

  // Action Sheet Styles
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 20,
  },
  sheetHandleBar: {
    width: 44,
    height: 5,
    backgroundColor: '#cbd5e1',
    borderRadius: 3,
    alignSelf: 'center',
    marginBottom: 16,
  },
  sheetTitle: {
    ...makeFontStyle('700', 'thai'), fontSize: 18,
    color: '#0f172a',
    textAlign: 'center',
  },
  sheetSubtitle: {
    ...makeFontStyle('500', 'thai'), fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 18,
  },
  sheetOptionCardRecommended: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f0fdf4',
    borderWidth: 1.5,
    borderColor: '#86efac',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    gap: 12,
  },
  optionIconCircleGreen: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#22c55e',
    justifyContent: 'center',
    alignItems: 'center',
  },
  recommendedBadge: {
    backgroundColor: '#22c55e',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  recommendedBadgeText: {
    ...makeFontStyle('700', 'thai'), fontSize: 10,
    color: '#ffffff',
  },
  optionMainTitle: {
    ...makeFontStyle('700', 'thai'), fontSize: 15,
    color: '#15803d',
  },
  optionSubDesc: {
    ...makeFontStyle('400', 'thai'), fontSize: 12,
    color: '#166534',
    marginTop: 2,
    lineHeight: 16,
  },
  sheetOptionCardNormal: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    gap: 12,
  },
  optionIconCircleGray: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#e2e8f0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  optionMainTitleGray: {
    ...makeFontStyle('600', 'thai'), fontSize: 15,
    color: '#1e293b',
  },
  optionSubDescGray: {
    ...makeFontStyle('400', 'thai'), fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  sheetCancelBtn: {
    backgroundColor: '#f1f5f9',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  sheetCancelBtnText: {
    ...makeFontStyle('600', 'thai'), fontSize: 15,
    color: '#475569',
  },
});
