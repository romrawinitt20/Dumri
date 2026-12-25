import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { CompactSelectDropdown } from './CompactSelectDropdown';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';
import { SystemExpenseService } from '../services/systemExpenseService';
import { showAlert } from '../utils/alert';
import {
  getTodayExpenseDateString,
  SYSTEM_EXPENSE_BILLING_CYCLES,
  SYSTEM_EXPENSE_CATEGORY_DROPDOWN_OPTIONS,
  SYSTEM_EXPENSE_STATUSES,
  SYSTEM_EXPENSE_TEMPLATE_DROPDOWN_OPTIONS,
  SYSTEM_EXPENSE_TEMPLATES,
  validateSystemExpenseInput,
  type OperatingExpenseBillingCycle,
  type OperatingExpenseCategory,
  type OperatingExpenseStatus,
  type SystemOperatingExpenseRecord,
} from '../utils/systemExpenseRules';

export interface SystemExpenseEditorModalProps {
  visible: boolean;
  initialExpense?: SystemOperatingExpenseRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  onDeleted?: () => Promise<void> | void;
}

export const SystemExpenseEditorModal: React.FC<SystemExpenseEditorModalProps> = ({
  visible,
  initialExpense,
  onClose,
  onSaved,
  onDeleted,
}) => {
  const { height: winHeight } = useWindowDimensions();
  const safeBottom = useSafeSheetPadding(16);
  const isEditing = Boolean(initialExpense?.id);

  const [selectedTemplate, setSelectedTemplate] = useState<string>('custom');
  const [title, setTitle] = useState<string>('');
  const [category, setCategory] = useState<OperatingExpenseCategory>('cloud_server');
  const [amountText, setAmountText] = useState<string>('');
  const [billingCycle, setBillingCycle] = useState<OperatingExpenseBillingCycle>('one_time');
  const [status, setStatus] = useState<OperatingExpenseStatus>('paid');
  const [expenseDate, setExpenseDate] = useState<string>(getTodayExpenseDateString());
  const [vendor, setVendor] = useState<string>('');
  const [referenceNo, setReferenceNo] = useState<string>('');
  const [detail, setDetail] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);

  useEffect(() => {
    if (!visible) return;
    setFormError(null);
    if (initialExpense) {
      setSelectedTemplate('custom');
      setTitle(initialExpense.title || '');
      setCategory(initialExpense.category || 'other_ops');
      setAmountText(String(initialExpense.amount ?? ''));
      setBillingCycle(initialExpense.billing_cycle || 'one_time');
      setStatus(initialExpense.status || 'paid');
      setExpenseDate(initialExpense.expense_date || getTodayExpenseDateString());
      setVendor(initialExpense.vendor || '');
      setReferenceNo(initialExpense.reference_no || '');
      setDetail(initialExpense.detail || '');
    } else {
      setSelectedTemplate('custom');
      setTitle('');
      setCategory('cloud_server');
      setAmountText('');
      setBillingCycle('one_time');
      setStatus('paid');
      setExpenseDate(getTodayExpenseDateString());
      setVendor('');
      setReferenceNo('');
      setDetail('');
    }
  }, [visible, initialExpense]);

  const handleSelectTemplate = (templateKey: string) => {
    setSelectedTemplate(templateKey);
    setFormError(null);
    const tpl = SYSTEM_EXPENSE_TEMPLATES.find((t) => t.value === templateKey);
    if (!tpl || tpl.value === 'custom') return;
    setTitle(tpl.defaultTitle);
    setCategory(tpl.defaultCategory);
    setBillingCycle(tpl.defaultBillingCycle);
    setVendor(tpl.defaultVendor);
    setDetail(tpl.defaultDetail);
  };

  const handleSave = async () => {
    if (saving || deleting) return;
    const payload = {
      title,
      category,
      amount: amountText,
      billing_cycle: billingCycle,
      status,
      expense_date: expenseDate,
      vendor,
      reference_no: referenceNo,
      detail,
    };

    const validation = validateSystemExpenseInput(payload);
    if (!validation.valid) {
      setFormError(validation.error || 'กรุณาตรวจสอบข้อมูลให้ครบถ้วน');
      return;
    }

    try {
      setSaving(true);
      setFormError(null);
      if (isEditing && initialExpense?.id) {
        await SystemExpenseService.updateOperatingExpense(initialExpense.id, payload);
        showAlert('อัปเดตสำเร็จ ✅', `แก้ไขรายการ "${validation.normalized?.title}" เรียบร้อยแล้ว`);
      } else {
        await SystemExpenseService.createOperatingExpense(payload);
        showAlert('บันทึกสำเร็จ ✅', `เพิ่มรายจ่าย "${validation.normalized?.title}" ลงระบบแล้ว`);
      }
      await onSaved();
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'ไม่สามารถบันทึกรายจ่ายได้ กรุณาลองใหม่';
      setFormError(msg);
      showAlert('บันทึกรายจ่ายไม่สำเร็จ', msg);
    } finally {
      setSaving(false);
    }
  };

  const performDelete = async () => {
    if (!initialExpense?.id || saving || deleting) return;
    try {
      setDeleting(true);
      setFormError(null);
      await SystemExpenseService.deleteOperatingExpense(initialExpense.id);
      if (onDeleted) {
        await onDeleted();
      } else {
        await onSaved();
      }
      showAlert('ลบรายการแล้ว 🗑️', `ลบรายจ่าย "${initialExpense.title}" เรียบร้อยแล้ว`);
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'ไม่สามารถลบรายการได้';
      setFormError(msg);
      showAlert('ลบรายการไม่สำเร็จ', msg);
    } finally {
      setDeleting(false);
    }
  };

  const handleRequestDelete = () => {
    if (!initialExpense?.id || saving || deleting) return;
    const msg = `ต้องการลบรายการ "${initialExpense.title}" (-฿${Number(initialExpense.amount || 0).toFixed(2)}) ใช่หรือไม่?`;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (window.confirm(msg)) {
        performDelete();
      }
      return;
    }
    Alert.alert('ยืนยันการลบรายจ่ายระบบ', msg, [
      { text: 'ยกเลิก', style: 'cancel' },
      { text: 'ลบถาวร', style: 'destructive', onPress: () => performDelete() },
    ]);
  };

  const cardMaxHeight = Math.max(460, Math.round(winHeight * 0.9));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheetCard, { maxHeight: cardMaxHeight }]}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>
                {isEditing ? '✏️ แก้ไขรายจ่ายระบบ' : '➕ เพิ่มรายจ่ายระบบจริง'}
              </Text>
              <Text style={styles.headerSub}>
                บันทึกลงฐานข้อมูล Supabase และหักคำนวณรายรับ-รายจ่ายและรายงานผู้ถือหุ้นอัตโนมัติ
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.75}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
            {!isEditing && (
              <CompactSelectDropdown
                inlineMode
                label="เลือกเทมเพลตตั้งต้น (ไม่บังคับ — กรอกตัวเลขจริงเอง)"
                title="เลือกหัวข้อรายจ่ายมาตรฐาน"
                options={SYSTEM_EXPENSE_TEMPLATE_DROPDOWN_OPTIONS}
                value={selectedTemplate}
                onSelect={(val) => handleSelectTemplate(String(val))}
              />
            )}

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>ชื่อรายการรายจ่าย *</Text>
              <TextInput
                style={styles.input}
                value={title}
                onChangeText={setTitle}
                placeholder="เช่น เงินเดือนแอดมินประจำเดือน, ค่าเช่าเซิร์ฟเวอร์ Supabase..."
                placeholderTextColor="#94A3B8"
                maxLength={200}
              />
            </View>

            <CompactSelectDropdown
              inlineMode
              label="หมวดหมู่รายจ่าย *"
              title="เลือกหมวดหมู่รายจ่ายระบบ"
              options={SYSTEM_EXPENSE_CATEGORY_DROPDOWN_OPTIONS}
              value={category}
              onSelect={(val) => setCategory(val as OperatingExpenseCategory)}
            />

            <View style={styles.twoColRow}>
              <View style={[styles.fieldGroup, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>จำนวนเงินจริง (บาท) *</Text>
                <TextInput
                  style={styles.input}
                  value={amountText}
                  onChangeText={setAmountText}
                  placeholder="0.00"
                  placeholderTextColor="#94A3B8"
                  keyboardType="decimal-pad"
                />
                <Text style={styles.helperText}>ใส่ 0 ได้หากอยู่ในโควตาฟรีจริง</Text>
              </View>

              <View style={[styles.fieldGroup, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>วันที่จ่าย (YYYY-MM-DD) *</Text>
                <TextInput
                  style={styles.input}
                  value={expenseDate}
                  onChangeText={setExpenseDate}
                  placeholder="2026-12-13"
                  placeholderTextColor="#94A3B8"
                  maxLength={10}
                />
                <Text style={styles.helperText}>ใช้กรองช่วงเวลาและออกงบ</Text>
              </View>
            </View>

            {/* Billing cycle pills (4 compact choices) */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>รอบการชำระ</Text>
              <View style={styles.pillRow}>
                {SYSTEM_EXPENSE_BILLING_CYCLES.map((cycle) => {
                  const active = billingCycle === cycle.value;
                  return (
                    <TouchableOpacity
                      key={cycle.value}
                      style={[styles.pillBtn, active && styles.pillBtnActive]}
                      onPress={() => setBillingCycle(cycle.value)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        {cycle.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Status pills (3 compact choices) */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>สถานะการจ่ายเงิน</Text>
              <View style={styles.pillRow}>
                {SYSTEM_EXPENSE_STATUSES.map((st) => {
                  const active = status === st.value;
                  return (
                    <TouchableOpacity
                      key={st.value}
                      style={[styles.pillBtn, active && styles.pillBtnActive]}
                      onPress={() => setStatus(st.value)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        {st.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {status === 'planned' && (
                <Text style={styles.plannedHint}>
                  💡 รายการ &quot;แผนงบยังไม่จ่าย&quot; จะแสดงแยกไว้ให้ติดตาม และยังไม่หักออกจากกำไรสุทธิระบบจนกว่าจะเปลี่ยนสถานะเป็นจ่ายจริง/รอจ่าย
                </Text>
              )}
            </View>

            <View style={styles.twoColRow}>
              <View style={[styles.fieldGroup, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>ผู้รับเงิน / ผู้ให้บริการ (Vendor)</Text>
                <TextInput
                  style={styles.input}
                  value={vendor}
                  onChangeText={setVendor}
                  placeholder="เช่น ชื่อพนักงาน/แอดมิน, Supabase, Google Cloud"
                  placeholderTextColor="#94A3B8"
                  maxLength={200}
                />
              </View>

              <View style={[styles.fieldGroup, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>เลขที่ใบเสร็จ / อ้างอิง</Text>
                <TextInput
                  style={styles.input}
                  value={referenceNo}
                  onChangeText={setReferenceNo}
                  placeholder="เช่น INV-2026-12"
                  placeholderTextColor="#94A3B8"
                  maxLength={120}
                />
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>รายละเอียด / หมายเหตุเพิ่มเติม</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                value={detail}
                onChangeText={setDetail}
                placeholder="ระบุตำแหน่ง/ชื่อพนักงาน บัญชีที่โอน หรือรายละเอียดการใช้งานจริง..."
                placeholderTextColor="#94A3B8"
                multiline
                maxLength={2000}
              />
            </View>

            {formError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>⚠️ {formError}</Text>
              </View>
            ) : null}
          </ScrollView>

          {/* Footer Action Row */}
          <View style={[styles.footer, { paddingBottom: safeBottom }]}>
            {isEditing ? (
              <TouchableOpacity
                style={styles.deleteBtn}
                onPress={handleRequestDelete}
                disabled={saving || deleting}
                activeOpacity={0.8}
              >
                {deleting ? (
                  <ActivityIndicator size="small" color="#DC2626" />
                ) : (
                  <Text style={styles.deleteBtnText}>🗑️ ลบรายการนี้</Text>
                )}
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={onClose}
                disabled={saving || deleting}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.saveBtn}
              onPress={handleSave}
              disabled={saving || deleting}
              activeOpacity={0.85}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#0F172A" />
              ) : (
                <Text style={styles.saveBtnText}>
                  {isEditing ? 'บันทึกการแก้ไข' : 'บันทึกรายจ่ายจริง'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  headerSub: {
    color: '#475569',
    fontSize: 11,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 12,
  },
  fieldGroup: {
    gap: 5,
  },
  fieldLabel: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  helperText: {
    color: '#64748B',
    fontSize: 11,
  },
  plannedHint: {
    color: '#475569',
    fontSize: 11,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 4,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#0F172A',
    fontSize: 14,
  },
  textArea: {
    minHeight: 74,
    textAlignVertical: 'top',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  pillBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  pillText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  pillTextActive: {
    color: '#0F172A',
    fontWeight: '900',
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '700',
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    color: '#334155',
    fontSize: 14,
    fontWeight: '800',
  },
  deleteBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtnText: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '800',
  },
  saveBtn: {
    flex: 2,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#EAB308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '900',
  },
});
