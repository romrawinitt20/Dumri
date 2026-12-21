import React, { useEffect, useState } from 'react';
import {
  AppState,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';
import { makeFontStyle } from '../theme/typography';
import {
  checkAlertReadiness,
  markBatteryGuidanceAcknowledged,
  openAndroidBatteryOptimizationSettings,
  openDeviceAppNotificationSettings,
  requestNotificationPermissionForWork,
  type AlertReadinessState,
  type ReadinessRole,
} from '../services/alertReadinessService';
import { OrderVoiceAlertService } from '../services/orderVoiceAlertService';
import { showAlert } from '../utils/alert';

export interface AlertReadinessGateModalProps {
  visible: boolean;
  role: ReadinessRole;
  userId: number;
  readiness: AlertReadinessState | null;
  mode?: 'startup' | 'blocking_toggle' | 'manual';
  onReadinessChange: (next: AlertReadinessState) => void;
  onReadyContinue: () => void;
  onDismiss?: () => void;
}

export function AlertReadinessGateModal({
  visible,
  role,
  userId,
  readiness,
  mode = 'startup',
  onReadinessChange,
  onReadyContinue,
  onDismiss,
}: AlertReadinessGateModalProps) {
  const sheetBottomPad = useSafeSheetPadding(20);
  const [requestingPerm, setRequestingPerm] = useState(false);
  const [testingSound, setTestingSound] = useState(false);

  const isMerchant = role === 'merchant';
  const roleWorkVerb = isMerchant ? 'เปิดร้านรับออเดอร์' : 'เปิดรับงาน';

  // Auto re-check OS notification permission & channel health whenever user returns from Settings
  useEffect(() => {
    if (!visible || !userId) return;
    let active = true;
    const refresh = () => {
      void checkAlertReadiness(role, userId).then((next) => {
        if (active) onReadinessChange(next);
      });
    };
    refresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [visible, role, userId]);

  const effectiveReady = Boolean(readiness?.isReadyToWork);
  const permGranted = readiness?.notificationStatus === 'granted';
  const channelMuted = permGranted && readiness?.channelHealthy === false;
  const canAskAgain = readiness?.canAskNotificationAgain !== false;
  const batteryAcked = Boolean(readiness?.batteryPromptAcknowledged);

  const handlePermissionPress = async () => {
    if (requestingPerm) return;
    setRequestingPerm(true);
    try {
      if (!permGranted && canAskAgain) {
        const next = await requestNotificationPermissionForWork(role, userId);
        onReadinessChange(next);
        if (next.notificationStatus !== 'granted' && !next.canAskNotificationAgain) {
          await openDeviceAppNotificationSettings(role);
        }
      } else {
        await openDeviceAppNotificationSettings(role);
      }
    } finally {
      setRequestingPerm(false);
    }
  };

  const handleOpenBatterySettings = async () => {
    await openAndroidBatteryOptimizationSettings();
  };

  const handleConfirmBatteryDone = async () => {
    await markBatteryGuidanceAcknowledged(role, userId);
    const next = await checkAlertReadiness(role, userId);
    onReadinessChange(next);
  };

  const handleTestSound = async () => {
    if (testingSound) return;
    setTestingSound(true);
    try {
      const res = await OrderVoiceAlertService.testSingleVoiceAlert();
      if (!res.played) {
        showAlert(
          'ทดสอบเสียงแจ้งเตือน',
          'ส่งสัญญาณแจ้งเตือนแล้ว หากไม่ได้ยินเสียง กรุณาเร่งระดับเสียงสื่อ (Media Volume) และตรวจสอบว่าไม่ได้เปิดโหมดเงียบครับ'
        );
      }
    } catch {
      showAlert(
        'ทดสอบเสียงแจ้งเตือน',
        'กรุณาเร่งระดับเสียงสื่อ (Media Volume) และอนุญาตการแจ้งเตือนของแอปครับ'
      );
    } finally {
      setTimeout(() => setTestingSound(false), 1400);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (effectiveReady) {
          onReadyContinue();
        } else if (onDismiss) {
          onDismiss();
        }
      }}
    >
      <View style={styles.backdrop}>
        <View style={[styles.card, { paddingBottom: sheetBottomPad }]}>
          <View style={styles.headerRow}>
            <View style={styles.headerBadge}>
              <Text style={styles.headerBadgeText}>🔔</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>เช็กความพร้อมแจ้งเตือนออเดอร์</Text>
              <Text style={styles.subtitle}>
                {mode === 'blocking_toggle'
                  ? `กรุณาอนุญาตการแจ้งเตือนให้ครบก่อน${roleWorkVerb} เพื่อไม่พลาดออเดอร์ลูกค้า`
                  : `ตั้งค่าครั้งเดียวเพื่อให้เครื่องดังเตือนทันทีเมื่อมีออเดอร์เข้า`}
              </Text>
            </View>
          </View>

          <ScrollView
            style={{ maxHeight: 420 }}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: 10, paddingVertical: 6 }}
          >
            {/* Step 1: Mandatory Notification Permission & Channel Health */}
            <View
              style={[
                styles.stepBox,
                effectiveReady ? styles.stepBoxReady : styles.stepBoxRequired,
              ]}
            >
              <View style={styles.stepTopRow}>
                <Text style={styles.stepTitle}>1. สิทธิ์แจ้งเตือนออเดอร์ (บังคับ)</Text>
                <View
                  style={[
                    styles.statusPill,
                    effectiveReady ? styles.pillOk : styles.pillDanger,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      effectiveReady ? styles.pillOkText : styles.pillDangerText,
                    ]}
                  >
                    {effectiveReady
                      ? '✓ อนุญาตแล้ว'
                      : channelMuted
                      ? '✕ ช่องแจ้งเตือนถูกปิดเสียง'
                      : '✕ ยังไม่อนุญาต'}
                  </Text>
                </View>
              </View>
              <Text style={styles.stepDesc}>
                {effectiveReady
                  ? 'เครื่องพร้อมรับแจ้งเตือนออเดอร์พร้อมเสียงแล้ว'
                  : channelMuted
                  ? 'ช่องแจ้งเตือนออเดอร์ถูกปิดเสียงหรือตั้งระดับต่ำไว้ กรุณาเปิดเสียงและระดับสูงสุดในหน้าตั้งค่าเครื่อง'
                  : canAskAgain
                  ? 'กดปุ่มด้านล่างเพื่ออนุญาตการแจ้งเตือนจากระบบทันที'
                  : 'เคยกดปฏิเสธไว้ กรุณากดเปิดหน้าตั้งค่าเครื่อง แล้วเปิดสวิตช์ "การแจ้งเตือน" (Notifications)'}
              </Text>
              {!effectiveReady && (
                <TouchableOpacity
                  style={styles.actionPrimaryBtn}
                  activeOpacity={0.85}
                  disabled={requestingPerm}
                  onPress={handlePermissionPress}
                >
                  <Text style={styles.actionPrimaryText}>
                    {requestingPerm
                      ? 'กำลังตรวจสอบ...'
                      : !permGranted && canAskAgain
                      ? 'อนุญาตแจ้งเตือนทันที'
                      : 'เปิดหน้าตั้งค่าเครื่อง (อนุญาตแจ้งเตือน)'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Step 2: Android Unrestricted Battery Guidance */}
            {Platform.OS === 'android' && (
              <View
                style={[
                  styles.stepBox,
                  batteryAcked ? styles.stepBoxReady : styles.stepBoxWarn,
                ]}
              >
                <View style={styles.stepTopRow}>
                  <Text style={styles.stepTitle}>2. ตั้งค่าแบตเตอรี่ "ไม่จำกัด" (Android)</Text>
                  <View
                    style={[
                      styles.statusPill,
                      batteryAcked ? styles.pillOk : styles.pillWarn,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        batteryAcked ? styles.pillOkText : styles.pillWarnText,
                      ]}
                    >
                      {batteryAcked ? '✓ ตั้งค่าแล้ว' : 'แนะนำมาก'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.stepDesc}>
                  กันระบบ Android ปิดแอปตอนพับจอ: เลือกแอป {isMerchant ? 'Dumri Merchant' : 'Dumri Rider'} → แบตเตอรี่ (Battery) → เลือก "ไม่จำกัด" (Unrestricted)
                </Text>
                <View style={styles.rowBtns}>
                  <TouchableOpacity
                    style={[styles.actionOutlineBtn, { flex: 1 }]}
                    activeOpacity={0.82}
                    onPress={handleOpenBatterySettings}
                  >
                    <Text style={styles.actionOutlineText}>⚙️ ตั้งค่าแบตเตอรี่</Text>
                  </TouchableOpacity>
                  {!batteryAcked && (
                    <TouchableOpacity
                      style={styles.actionConfirmBtn}
                      activeOpacity={0.82}
                      onPress={handleConfirmBatteryDone}
                    >
                      <Text style={styles.actionConfirmText}>ตั้งค่าแล้ว ✓</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {/* Step 3: Voice Alert Test */}
            <View style={styles.stepBox}>
              <View style={styles.stepTopRow}>
                <Text style={styles.stepTitle}>
                  {Platform.OS === 'android' ? '3.' : '2.'} ทดสอบเสียงแจ้งเตือนออเดอร์
                </Text>
              </View>
              <Text style={styles.stepDesc}>
                ตรวจสอบเสียงพูดไทย "ออเดอดำริมาแล้วนะครับ" และเปิดระดับเสียงสื่อ (Media Volume) ให้ดังชัดเจน
              </Text>
              <TouchableOpacity
                style={styles.actionDarkBtn}
                activeOpacity={0.85}
                disabled={testingSound}
                onPress={handleTestSound}
              >
                <Text style={styles.actionDarkText}>
                  {testingSound ? '🔊 กำลังเล่นเสียงทดสอบ...' : '🔊 ทดสอบเสียงแจ้งเตือนตอนนี้'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>

          {/* Footer CTA */}
          <View style={styles.footerWrap}>
            <TouchableOpacity
              style={[
                styles.continueBtn,
                !effectiveReady && styles.continueBtnDisabled,
              ]}
              activeOpacity={0.88}
              disabled={!effectiveReady}
              onPress={onReadyContinue}
            >
              <Text
                style={[
                  styles.continueBtnText,
                  !effectiveReady && styles.continueBtnTextDisabled,
                ]}
              >
                {effectiveReady
                  ? mode === 'manual'
                    ? '✓ ปิดหน้าต่าง (พร้อมใช้งานแล้ว)'
                    : `✓ พร้อม${roleWorkVerb}แล้ว`
                  : `กรุณาอนุญาตการแจ้งเตือนก่อน${roleWorkVerb}`}
              </Text>
            </TouchableOpacity>

            {onDismiss && !effectiveReady && (
              <TouchableOpacity
                style={styles.dismissLink}
                activeOpacity={0.7}
                onPress={onDismiss}
              >
                <Text style={styles.dismissLinkText}>
                  {mode === 'manual'
                    ? 'ปิดหน้าต่าง'
                    : `ปิดไว้ก่อน (ยังไม่${roleWorkVerb})`}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 25, 44, 0.62)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 18,
    paddingHorizontal: 18,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 10,
  },
  headerBadge: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#0B192C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBadgeText: {
    fontSize: 21,
  },
  title: {
    fontSize: 16.5,
    color: '#0B192C',
    ...makeFontStyle('800'),
  },
  subtitle: {
    fontSize: 12.5,
    color: '#475569',
    marginTop: 2,
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  stepBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  stepBoxReady: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  stepBoxRequired: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  stepBoxWarn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  stepTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stepTitle: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  stepDesc: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 17.5,
    ...makeFontStyle('500'),
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pillOk: {
    backgroundColor: '#DCFCE7',
  },
  pillOkText: {
    color: '#15803D',
  },
  pillDanger: {
    backgroundColor: '#FEE2E2',
  },
  pillDangerText: {
    color: '#B91C1C',
  },
  pillWarn: {
    backgroundColor: '#FEF3C7',
  },
  pillWarnText: {
    color: '#B45309',
  },
  statusPillText: {
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  actionPrimaryBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 11,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  actionPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  rowBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionOutlineBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#D97706',
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  actionOutlineText: {
    color: '#92400E',
    fontSize: 12.5,
    ...makeFontStyle('800'),
  },
  actionConfirmBtn: {
    backgroundColor: '#15803D',
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  actionConfirmText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    ...makeFontStyle('800'),
  },
  actionDarkBtn: {
    backgroundColor: '#0B192C',
    borderRadius: 11,
    paddingVertical: 10.5,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  actionDarkText: {
    color: '#FACC15',
    fontSize: 12.5,
    ...makeFontStyle('800'),
  },
  footerWrap: {
    marginTop: 12,
    gap: 8,
  },
  continueBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 13,
    paddingVertical: 13.5,
    alignItems: 'center',
  },
  continueBtnDisabled: {
    backgroundColor: '#E2E8F0',
  },
  continueBtnText: {
    color: '#0B192C',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  continueBtnTextDisabled: {
    color: '#64748B',
  },
  dismissLink: {
    paddingVertical: 6,
    alignItems: 'center',
  },
  dismissLinkText: {
    color: '#64748B',
    fontSize: 12.5,
    ...makeFontStyle('600'),
  },
});
