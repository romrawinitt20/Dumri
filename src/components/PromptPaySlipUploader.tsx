import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ActivityIndicator,
} from 'react-native';

export interface SlipStatusBanner {
  tone: 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}

export interface PromptPaySlipUploaderProps {
  selectedSlipUri: string | null;
  onPickSlip: () => void;
  onSubmitSlip: () => void;
  submitting?: boolean;
  submitLabel: string;
  disabledLabel?: string;
  helperText?: string;
  theme?: 'light' | 'dark';
  statusBanner?: SlipStatusBanner | null;
}

export function PromptPaySlipUploader({
  selectedSlipUri,
  onPickSlip,
  onSubmitSlip,
  submitting = false,
  submitLabel,
  disabledLabel = '🔒 กรุณาแนบภาพสลิปโอนเงินก่อนยืนยัน',
  helperText = '💡 สแกนจ่ายตามยอดจริง แล้วแนบภาพสลิปเต็มใบด้านล่าง (ห้ามตัด QR มุมขวาล่าง) ระบบจะตรวจสอบอัตโนมัติใน 1–3 วินาที',
  theme = 'light',
  statusBanner = null,
}: PromptPaySlipUploaderProps) {
  const isDark = theme === 'dark';

  return (
    <View style={[styles.wrapper, isDark && styles.wrapperDark]}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, isDark && styles.titleDark]}>
          📎 แนบสลิปโอนเงิน (ตรวจอัตโนมัติ 1–3 วิ)
        </Text>
        <View style={styles.requiredPill}>
          <Text style={styles.requiredPillText}>บังคับแนบ</Text>
        </View>
      </View>

      <Text style={[styles.helperText, isDark && styles.helperTextDark]}>
        {helperText}
      </Text>

      {selectedSlipUri ? (
        <View style={[styles.previewCard, isDark && styles.previewCardDark]}>
          <Image
            source={{ uri: selectedSlipUri }}
            style={styles.previewImage}
            resizeMode="contain"
          />
          <View style={styles.previewFooterRow}>
            <Text style={[styles.attachedText, isDark && styles.attachedTextDark]}>
              ✓ แนบรูปสลิปพร้อมตรวจสอบแล้ว
            </Text>
            <TouchableOpacity
              style={[styles.changeBtn, isDark && styles.changeBtnDark]}
              onPress={onPickSlip}
              disabled={submitting}
              activeOpacity={0.8}
            >
              <Text style={[styles.changeBtnText, isDark && styles.changeBtnTextDark]}>
                เปลี่ยนรูป
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <TouchableOpacity
          style={[styles.pickBox, isDark && styles.pickBoxDark]}
          onPress={onPickSlip}
          disabled={submitting}
          activeOpacity={0.85}
        >
          <Text style={styles.pickIcon}>🖼️</Text>
          <Text style={[styles.pickTitle, isDark && styles.pickTitleDark]}>
            แตะที่นี่เพื่อเลือกรูปภาพสลิปโอนเงิน
          </Text>
          <Text style={[styles.pickSub, isDark && styles.pickSubDark]}>
            รองรับสลิปทุกธนาคารไทย (JPG / PNG / WEBP)
          </Text>
        </TouchableOpacity>
      )}

      {statusBanner ? (
        <View
          style={[
            styles.statusBox,
            statusBanner.tone === 'success'
              ? styles.statusSuccess
              : statusBanner.tone === 'warning'
              ? styles.statusWarning
              : styles.statusError,
          ]}
        >
          <Text
            style={[
              styles.statusTitle,
              statusBanner.tone === 'success'
                ? styles.statusTitleSuccess
                : statusBanner.tone === 'warning'
                ? styles.statusTitleWarning
                : styles.statusTitleError,
            ]}
          >
            {statusBanner.title}
          </Text>
          {statusBanner.detail ? (
            <Text style={styles.statusDetail}>{statusBanner.detail}</Text>
          ) : null}
        </View>
      ) : null}

      <TouchableOpacity
        style={[
          styles.submitBtn,
          !selectedSlipUri && (isDark ? styles.submitBtnDisabledDark : styles.submitBtnDisabled),
          submitting && { opacity: 0.75 },
        ]}
        onPress={onSubmitSlip}
        disabled={!selectedSlipUri || submitting}
        activeOpacity={0.9}
      >
        {submitting ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color="#FFFFFF" size="small" />
            <Text style={styles.submitBtnText}>กำลังตรวจสอบสลิปกับธนาคาร (1–3 วิ)...</Text>
          </View>
        ) : (
          <Text
            style={[
              styles.submitBtnText,
              !selectedSlipUri && (isDark ? styles.submitBtnTextDisabledDark : styles.submitBtnTextDisabled),
            ]}
          >
            {selectedSlipUri ? submitLabel : disabledLabel}
          </Text>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginTop: 14,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  wrapperDark: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    gap: 8,
  },
  title: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    flex: 1,
  },
  titleDark: {
    color: '#0F172A',
  },
  requiredPill: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  requiredPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#DC2626',
  },
  helperText: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 18,
    marginBottom: 10,
  },
  helperTextDark: {
    color: '#334155',
  },
  pickBox: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#EAB308',
    backgroundColor: '#FEFCE8',
    borderRadius: 12,
    paddingVertical: 18,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  pickBoxDark: {
    backgroundColor: '#F8FAFC',
    borderColor: '#FACC15',
  },
  pickIcon: {
    fontSize: 26,
  },
  pickTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#854D0E',
    textAlign: 'center',
  },
  pickTitleDark: {
    color: '#B45309',
  },
  pickSub: {
    fontSize: 11.5,
    color: '#713F12',
    textAlign: 'center',
  },
  pickSubDark: {
    color: '#475569',
  },
  previewCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 10,
    gap: 8,
  },
  previewCardDark: {
    backgroundColor: '#F8FAFC',
    borderColor: '#CBD5E1',
  },
  previewImage: {
    width: '100%',
    height: 190,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
  },
  previewFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  attachedText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#15803D',
  },
  attachedTextDark: {
    color: '#15803D',
  },
  changeBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  changeBtnDark: {
    backgroundColor: '#DBEAFE',
    borderColor: '#CBD5E1',
  },
  changeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  changeBtnTextDark: {
    color: '#0F172A',
  },
  statusBox: {
    marginTop: 10,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
  },
  statusSuccess: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
  },
  statusWarning: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  statusError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  statusTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  statusTitleSuccess: {
    color: '#15803D',
  },
  statusTitleWarning: {
    color: '#B45309',
  },
  statusTitleError: {
    color: '#B91C1C',
  },
  statusDetail: {
    fontSize: 12,
    color: '#334155',
    marginTop: 3,
    lineHeight: 17,
  },
  submitBtn: {
    marginTop: 12,
    backgroundColor: '#16A34A',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  submitBtnDisabled: {
    backgroundColor: '#E2E8F0',
    borderColor: '#CBD5E1',
  },
  submitBtnDisabledDark: {
    backgroundColor: '#DBEAFE',
    borderColor: '#CBD5E1',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  submitBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  submitBtnTextDisabled: {
    color: '#64748B',
  },
  submitBtnTextDisabledDark: {
    color: '#475569',
  },
});
