import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Pressable,
  Modal,
  StyleSheet,
  ScrollView,
  TextInput,
  StyleProp,
  ViewStyle,
  useWindowDimensions,
} from 'react-native';
import { TabIcon } from './TabIcon';
import {
  DEFAULT_MERCHANT_PREP_MIN,
  MAX_MERCHANT_PREP_MIN,
  MIN_MERCHANT_PREP_MIN,
  clampMerchantPrepMinutes,
} from '../utils/merchantPrepSla';

export interface PrepTimeOption {
  minutes: number;
  label: string;
  sublabel?: string;
}

const PRESET_OPTIONS: PrepTimeOption[] = [
  { minutes: 5, label: '5 นาที', sublabel: 'อาหารจานด่วน / เครื่องดื่มชงเร็ว' },
  { minutes: 10, label: '10 นาที', sublabel: 'มาตรฐาน DUMRI (1–2 ชิ้น • แนะนำ)' },
  { minutes: 15, label: '15 นาที', sublabel: 'เมนูผัดทอด / ปรุงสดตามสั่ง' },
  { minutes: 20, label: '20 นาที', sublabel: 'ปรุงหลายขั้นตอน / รอคิวเตา' },
  { minutes: 25, label: '25 นาที', sublabel: 'เมนูส้มตำ ยำ ปิ้งย่างหลายชุด' },
  { minutes: 30, label: '30 นาที', sublabel: 'สูงสุดที่กำหนดได้ (1–2 ชิ้น)' },
];

interface Props {
  value: number; // minutes
  onChange: (minutes: number) => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
}

export function PrepTimeSelectDropdown({
  value,
  onChange,
  label = 'ระยะเวลาเตรียมอาหารเฉลี่ย',
  style,
}: Props) {
  const { height: winHeight } = useWindowDimensions();
  const modalCardMaxHeight = Math.max(380, Math.round(winHeight * 0.82));
  const listMaxHeight = Math.max(220, Math.round(winHeight * 0.44));
  const safeValue = clampMerchantPrepMinutes(value);
  const [modalVisible, setModalVisible] = useState(false);
  const [inputValue, setInputValue] = useState(String(safeValue));

  useEffect(() => {
    setInputValue(String(clampMerchantPrepMinutes(value)));
  }, [value]);

  const handleSelectPreset = (mins: number) => {
    const clamped = clampMerchantPrepMinutes(mins);
    onChange(clamped);
    setInputValue(String(clamped));
    setModalVisible(false);
  };

  const handleDirectInput = (text: string) => {
    const clean = text.replace(/[^0-9]/g, '');
    setInputValue(clean);
    if (clean.length > 0) {
      const num = parseInt(clean, 10);
      if (!Number.isNaN(num) && num > 0) {
        const clamped = Math.min(Math.max(num, MIN_MERCHANT_PREP_MIN), MAX_MERCHANT_PREP_MIN);
        if (num > MAX_MERCHANT_PREP_MIN) {
          setInputValue(String(MAX_MERCHANT_PREP_MIN));
        }
        onChange(clamped);
      }
    }
  };

  const handleBlur = () => {
    const num = parseInt(inputValue, 10);
    const resolved = !inputValue || Number.isNaN(num) || num < 1
      ? DEFAULT_MERCHANT_PREP_MIN
      : clampMerchantPrepMinutes(num);
    setInputValue(String(resolved));
    onChange(resolved);
  };

  const handleStep = (delta: number) => {
    const curr = clampMerchantPrepMinutes(parseInt(inputValue, 10) || safeValue);
    const next = Math.min(Math.max(curr + delta, MIN_MERCHANT_PREP_MIN), MAX_MERCHANT_PREP_MIN);
    setInputValue(String(next));
    onChange(next);
  };

  const currentPresetMatch = useMemo(() => {
    return PRESET_OPTIONS.find((o) => o.minutes === safeValue);
  }, [safeValue]);

  return (
    <View style={[styles.container, style]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      {/* Main Control Row: Dropdown on Left + Custom Number Input on Right */}
      <View style={styles.controlRow}>
        {/* Dropdown Trigger */}
        <TouchableOpacity
          style={styles.dropdownTrigger}
          onPress={() => setModalVisible(true)}
          activeOpacity={0.8}
        >
          <View style={styles.triggerLeft}>
            <Text style={styles.timerIcon}>⏱️</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.triggerValueText} numberOfLines={1}>
                {safeValue} นาที
              </Text>
              <Text style={styles.triggerSubText} numberOfLines={1}>
                {currentPresetMatch ? currentPresetMatch.sublabel?.split('/')[0] : 'เวลาที่ระบุเอง'}
              </Text>
            </View>
          </View>
          <Text style={styles.chevron}>▾</Text>
        </TouchableOpacity>

        {/* Custom Numeric Input Box */}
        <View style={styles.customInputBox}>
          <TouchableOpacity
            style={styles.stepBtn}
            onPress={() => handleStep(-1)}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Text style={styles.stepBtnText}>−</Text>
          </TouchableOpacity>

          <View style={styles.inputInnerWrap}>
            <TextInput
              style={styles.numericTextInput}
              value={inputValue}
              onChangeText={handleDirectInput}
              onBlur={handleBlur}
              keyboardType="number-pad"
              maxLength={2}
              placeholder="10"
              placeholderTextColor="#94A3B8"
              selectTextOnFocus
            />
            <Text style={styles.minuteUnitText}>นาที</Text>
          </View>

          <TouchableOpacity
            style={styles.stepBtn}
            onPress={() => handleStep(1)}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Text style={styles.stepBtnText}>+</Text>
          </TouchableOpacity>
        </View>
      </View>

      <Text style={styles.helperText}>
        💡 ตั้งเวลาพื้นฐาน 1–2 ชิ้น ({MIN_MERCHANT_PREP_MIN}–{MAX_MERCHANT_PREP_MIN} นาที) • ชิ้นที่ 3+ บวกอัตโนมัติชิ้นละ 2 นาที (สูงสุด 40 นาที)
      </Text>

      {/* Modal Dropdown Picker */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModalVisible(false)}
          />
          <View style={[styles.modalCard, { maxHeight: modalCardMaxHeight }]}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>ระยะเวลาเตรียมอาหารเฉลี่ย</Text>
                <Text style={styles.modalSub}>
                  เลือกเวลาสำเร็จรูป หรือระบุตัวเลขเองตามความเหมาะสมของร้าน
                </Text>
              </View>
              <TouchableOpacity
                style={styles.closeBtn}
                onPress={() => setModalVisible(false)}
                activeOpacity={0.7}
              >
                <TabIcon name="close" size={16} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Custom Input Box inside Modal */}
            <View style={styles.modalCustomSection}>
              <Text style={styles.modalCustomLabel}>✏️ หรือพิมพ์ตัวเลขระบุเองโดยตรง:</Text>
              <View style={styles.modalCustomRow}>
                <TouchableOpacity
                  style={styles.modalStepBtn}
                  onPress={() => handleStep(-5)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.modalStepBtnText}>−5</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.modalStepBtn}
                  onPress={() => handleStep(-1)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.modalStepBtnText}>−1</Text>
                </TouchableOpacity>

                <View style={styles.modalInputWrapper}>
                  <TextInput
                    style={styles.modalTextInput}
                    value={inputValue}
                    onChangeText={handleDirectInput}
                    onBlur={handleBlur}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                  <Text style={styles.modalInputUnit}>นาที</Text>
                </View>

                <TouchableOpacity
                  style={styles.modalStepBtn}
                  onPress={() => handleStep(1)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.modalStepBtnText}>+1</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.modalStepBtn}
                  onPress={() => handleStep(5)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.modalStepBtnText}>+5</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Presets List */}
            <Text style={styles.presetsListTitle}>เลือกระยะเวลาสำเร็จรูป (Presets):</Text>
            <ScrollView
              style={[styles.optionsList, { maxHeight: listMaxHeight }]}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {PRESET_OPTIONS.map((opt) => {
                const isSelected = opt.minutes === safeValue;
                return (
                  <TouchableOpacity
                    key={opt.minutes}
                    style={[styles.optionRow, isSelected && styles.optionRowActive]}
                    onPress={() => handleSelectPreset(opt.minutes)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.optionLeft}>
                      <View style={[styles.minuteBadge, isSelected && styles.minuteBadgeActive]}>
                        <Text style={[styles.minuteBadgeText, isSelected && styles.minuteBadgeTextActive]}>
                          {opt.minutes}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionTitle, isSelected && styles.optionTitleActive]}>
                          {opt.label}
                        </Text>
                        {opt.sublabel && (
                          <Text style={styles.optionSub}>{opt.sublabel}</Text>
                        )}
                      </View>
                    </View>

                    {isSelected && (
                      <View style={styles.checkBadge}>
                        <TabIcon name="check" size={13} color="#FFFFFF" />
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Modal Footer */}
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalDoneBtn}
                onPress={() => setModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalDoneBtnText}>ตกลง ({safeValue} นาที)</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dropdownTrigger: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: '#000000',
    shadowOpacity: 0.03,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  triggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  timerIcon: {
    fontSize: 16,
  },
  triggerValueText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  triggerSubText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  chevron: {
    fontSize: 14,
    fontWeight: '800',
    color: '#64748B',
    marginLeft: 6,
  },
  customInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 6,
    gap: 4,
  },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#334155',
    lineHeight: 18,
  },
  inputInnerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    minWidth: 58,
    justifyContent: 'center',
  },
  numericTextInput: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
    minWidth: 26,
    padding: 0,
  },
  minuteUnitText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    marginLeft: 3,
  },
  helperText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '80%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  modalCustomSection: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    backgroundColor: '#FFFBEB',
    borderBottomWidth: 1,
    borderBottomColor: '#FEF3C7',
  },
  modalCustomLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 8,
  },
  modalCustomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  modalStepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 8,
  },
  modalStepBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#854D0E',
  },
  modalInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  modalTextInput: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    minWidth: 36,
    textAlign: 'center',
    padding: 0,
  },
  modalInputUnit: {
    fontSize: 13,
    fontWeight: '700',
    color: '#854D0E',
    marginLeft: 4,
  },
  presetsListTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 4,
  },
  optionsList: {
    flexGrow: 0,
    flexShrink: 1,
    paddingHorizontal: 18,
    paddingVertical: 4,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
    marginBottom: 6,
  },
  optionRowActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  optionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  minuteBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  minuteBadgeActive: {
    backgroundColor: '#EAB308',
  },
  minuteBadgeText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#475569',
  },
  minuteBadgeTextActive: {
    color: '#000000',
  },
  optionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  optionTitleActive: {
    color: '#854D0E',
    fontWeight: '800',
  },
  optionSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  checkBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#D97706',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalFooter: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
  },
  modalDoneBtn: {
    backgroundColor: '#F59E0B',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDoneBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#000000',
  },
});
