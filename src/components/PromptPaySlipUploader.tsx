import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ActivityIndicator,
} from 'react-native';
import { useLanguage } from '../context/LanguageContext';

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
  disabledLabel,
  helperText = '',
  theme = 'light',
  statusBanner = null,
}: PromptPaySlipUploaderProps) {
  const { tr } = useLanguage();
  const isDark = theme === 'dark';
  const resolvedDisabledLabel =
    disabledLabel || tr('เลือกสลิปเพื่อยืนยัน', 'Select slip to confirm');

  return (
    <View style={[styles.wrapper, isDark && styles.wrapperDark]}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, isDark && styles.titleDark]}>
          {tr('แนบสลิปโอนเงิน', 'Transfer Slip')}
        </Text>
        <View style={styles.autoPill}>
          <Text style={styles.autoPillText}>{tr('ตรวจอัตโนมัติ', 'Auto-verify')}</Text>
        </View>
      </View>

      {helperText ? (
        <Text style={[styles.helperText, isDark && styles.helperTextDark]}>
          {helperText}
        </Text>
      ) : null}

      {selectedSlipUri ? (
        <View style={[styles.previewCard, isDark && styles.previewCardDark]}>
          <Image
            source={{ uri: selectedSlipUri }}
            style={styles.previewImage}
            resizeMode="contain"
          />
          <View style={styles.previewFooterRow}>
            <Text style={styles.attachedText}>
              {tr('✓ แนบสลิปแล้ว', '✓ Slip attached')}
            </Text>
            <TouchableOpacity
              style={styles.changeBtn}
              onPress={onPickSlip}
              disabled={submitting}
              activeOpacity={0.8}
            >
              <Text style={styles.changeBtnText}>
                {tr('เปลี่ยนรูป', 'Change')}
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
          <Text style={styles.pickIcon}>📷</Text>
          <Text style={styles.pickTitle}>
            {tr('เลือกรูปสลิปโอนเงิน', 'Choose Slip Photo')}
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
          !selectedSlipUri && styles.submitBtnDisabled,
          submitting && { opacity: 0.75 },
        ]}
        onPress={onSubmitSlip}
        disabled={!selectedSlipUri || submitting}
        activeOpacity={0.9}
      >
        {submitting ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color="#FFFFFF" size="small" />
            <Text style={styles.submitBtnText}>
              {tr('กำลังตรวจสลิป...', 'Verifying slip...')}
            </Text>
          </View>
        ) : (
          <Text
            style={[
              styles.submitBtnText,
              !selectedSlipUri && styles.submitBtnTextDisabled,
            ]}
          >
            {selectedSlipUri ? submitLabel : resolvedDisabledLabel}
          </Text>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginTop: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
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
    marginBottom: 8,
    gap: 8,
  },
  title: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
    flex: 1,
  },
  titleDark: {
    color: '#0F172A',
  },
  autoPill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  autoPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#047857',
  },
  helperText: {
    fontSize: 11.5,
    color: '#475569',
    lineHeight: 16,
    marginBottom: 8,
  },
  helperTextDark: {
    color: '#334155',
  },
  pickBox: {
    flexDirection: 'row',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#EAB308',
    backgroundColor: '#FEFCE8',
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pickBoxDark: {
    backgroundColor: '#F8FAFC',
    borderColor: '#FACC15',
  },
  pickIcon: {
    fontSize: 18,
  },
  pickTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#854D0E',
  },
  previewCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 8,
    gap: 6,
  },
  previewCardDark: {
    backgroundColor: '#F8FAFC',
    borderColor: '#CBD5E1',
  },
  previewImage: {
    width: '100%',
    height: 132,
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
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  changeBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  changeBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  statusBox: {
    marginTop: 8,
    borderRadius: 10,
    padding: 9,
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
    fontSize: 12.5,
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
    fontSize: 11.5,
    color: '#334155',
    marginTop: 2,
    lineHeight: 16,
  },
  submitBtn: {
    marginTop: 10,
    backgroundColor: '#16A34A',
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnDisabled: {
    backgroundColor: '#E2E8F0',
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
});
