import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLanguage } from '../context/LanguageContext';

export type DeletableAccountRole = 'customer' | 'rider' | 'merchant';

export interface AccountDeletionModalProps {
  visible: boolean;
  role: DeletableAccountRole;
  accountLabel: string;
  onClose: () => void;
  onConfirmDelete: (reason: string) => Promise<void>;
}

const ROLE_COPY: Record<
  DeletableAccountRole,
  {
    title: string;
    confirmKeyword: string;
    confirmButtonText: string;
    reasonPlaceholder: string;
    impacts: string[];
  }
> = {
  customer: {
    title: 'ยืนยันการลบบัญชีลูกค้าถาวร',
    confirmKeyword: 'ลบบัญชี',
    confirmButtonText: 'ยืนยันลบบัญชีถาวร',
    reasonPlaceholder: 'เช่น ไม่ได้ใช้งานแล้ว หรือเปลี่ยนเบอร์โทรศัพท์',
    impacts: [
      '• ลบข้อมูลส่วนตัว (ชื่อ เบอร์โทร อีเมล รูปโปรไฟล์ และที่อยู่จัดส่งทั้งหมด) ออกจากระบบถาวร',
      '• เหรียญ DUMRI คงเหลือในบัญชีจะถูกยกเลิกถาวรและไม่สามารถกู้คืนได้',
      '• ระบบไม่อนุญาตให้ลบหากยังมีออเดอร์ที่กำลังจัดส่งค้างอยู่',
      '• หากเคยมีประวัติสั่งซื้อ ระบบจะเก็บเฉพาะเลขบิลตามกฎหมายบัญชี และยังคงประวัติแบนเบอร์ป้องกันทุจริต (กฎข้อ 26)',
    ],
  },
  rider: {
    title: 'ยืนยันการลบบัญชีไรเดอร์ถาวร',
    confirmKeyword: 'ลบบัญชี',
    confirmButtonText: 'ยืนยันลบบัญชีถาวร',
    reasonPlaceholder: 'เช่น ยุติการวิ่งงาน หรือเปลี่ยนอาชีพ',
    impacts: [
      '• ลบ/ปิดทับข้อมูลส่วนตัว เลขบัตร ปชช. ใบขับขี่ รูปถ่ายรถ เลขบัญชีธนาคาร และหยุดรับงานทันที',
      '• ระบบไม่อนุญาตให้ลบหากยังมีออเดอร์กำลังส่ง คำขอถอนเงินรอโอน หรือยอดเงินคงเหลือในกระเป๋าเติมเงินรับงานไรเดอร์ (Prepaid) หรือกระเป๋ารายได้ > 0฿',
      '• ออกจากระบบถาวรและไม่สามารถกู้คืนบัญชีเดิมได้',
      '• ประวัติบิลธุรกรรมจะถูกเก็บตามกฎหมายบัญชี และคงประวัติการแบนป้องกันทุจริตตามกฎข้อ 26',
    ],
  },
  merchant: {
    title: 'ยืนยันการลบร้านค้าและบัญชีถาวร',
    confirmKeyword: 'ลบร้านค้า',
    confirmButtonText: 'ยืนยันลบร้านค้าถาวร',
    reasonPlaceholder: 'เช่น ปิดกิจการชั่วคราว/ถาวร หรือย้ายสถานที่',
    impacts: [
      '• ลบโปรไฟล์ร้านค้า เมนูอาหาร หมวดหมู่ เวลาเปิด-ปิด รูปหน้าร้าน และข้อมูลส่วนตัว/บัญชีธนาคารออกจากระบบ',
      '• ระบบไม่อนุญาตให้ลบหากยังมีออเดอร์กำลังจัดส่ง หรือคำขอถอนเงินรอโอนค้างอยู่',
      '• ออกจากระบบทันทีและลูกค้าจะไม่เห็นร้านค้านี้อีกต่อไป (ไม่สามารถกู้คืนได้)',
      '• หากเคยมีประวัติขาย ระบบจะคงเฉพาะตัวเลขบิลตามกฎหมายบัญชีและประวัติป้องกันทุจริต',
    ],
  },
};

export const AccountDeletionModal: React.FC<AccountDeletionModalProps> = ({
  visible,
  role,
  accountLabel,
  onClose,
  onConfirmDelete,
}) => {
  const { language, tr } = useLanguage();
  const baseCopy = ROLE_COPY[role];
  const copy =
    language === 'en'
      ? role === 'customer'
        ? {
            title: 'Confirm Permanent Account Deletion',
            confirmKeyword: 'DELETE',
            confirmButtonText: 'Delete Account Forever',
            reasonPlaceholder: 'e.g. No longer using the app or changing phone number',
            impacts: [
              '• Permanently removes personal data (name, phone, email, avatar, and saved addresses).',
              '• Any remaining DUMRI Coins will be forfeited permanently and cannot be restored.',
              '• Deletion is blocked while any active order is still in progress.',
              '• Completed order numbers are retained as required by accounting law along with anti-fraud ban records (Rule #26).',
            ],
          }
        : role === 'rider'
          ? {
              title: 'Confirm Permanent Rider Deletion',
              confirmKeyword: 'DELETE',
              confirmButtonText: 'Delete Account Forever',
              reasonPlaceholder: 'e.g. Stopping deliveries or changing jobs',
              impacts: [
                '• Removes/masks personal data, ID card, license, vehicle photos, and bank account; stops dispatching immediately.',
                '• Deletion is blocked while active deliveries, pending payouts, or Prepaid/earnings balances > ฿0 remain.',
                '• Signs you out permanently; this account cannot be recovered.',
                '• Transaction records are retained for accounting law along with anti-fraud ban history (Rule #26).',
              ],
            }
          : {
              title: 'Confirm Permanent Store Deletion',
              confirmKeyword: 'DELETE STORE',
              confirmButtonText: 'Delete Store Forever',
              reasonPlaceholder: 'e.g. Closing business or relocating',
              impacts: [
                '• Removes store profile, menu items, categories, hours, photos, and personal/bank details.',
                '• Deletion is blocked while active orders or pending payout requests remain.',
                '• Signs you out immediately and hides the store from customers permanently.',
                '• Completed order totals are retained for accounting law and anti-fraud compliance.',
              ],
            }
      : baseCopy;
  const [reason, setReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canConfirm = confirmText.trim() === copy.confirmKeyword && !submitting;

  const handleClose = () => {
    if (submitting) return;
    setReason('');
    setConfirmText('');
    onClose();
  };

  const handleConfirm = async () => {
    if (!canConfirm) return;
    try {
      setSubmitting(true);
      await onConfirmDelete(reason.trim());
      setReason('');
      setConfirmText('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.box}>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>{copy.title}</Text>
            <Text style={styles.subtitle}>
              {tr('คุณกำลังจะลบบัญชี', 'You are about to permanently delete')}{' '}
              <Text style={styles.accountName}>"{accountLabel}"</Text>{' '}
              {tr('ออกจากระบบ Dumri อย่างถาวร การดำเนินการนี้ไม่สามารถย้อนกลับได้', 'from DUMRI. This action cannot be undone.')}
            </Text>

            <View style={styles.impactBox}>
              {copy.impacts.map((line, i) => (
                <Text key={i} style={styles.impactItem}>
                  {line}
                </Text>
              ))}
            </View>

            <Text style={styles.label}>{tr('เหตุผลในการลบบัญชี (ไม่บังคับ)', 'Reason for deleting (optional)')}</Text>
            <TextInput
              style={styles.input}
              placeholder={copy.reasonPlaceholder}
              placeholderTextColor="#94A3B8"
              value={reason}
              onChangeText={setReason}
              editable={!submitting}
            />

            <Text style={styles.label}>
              {tr('พิมพ์คำว่า', 'Type')}{' '}
              <Text style={styles.keywordHighlight}>{copy.confirmKeyword}</Text>{' '}
              {tr('เพื่อยืนยัน', 'to confirm')}
            </Text>
            <TextInput
              style={[styles.input, styles.confirmInput]}
              placeholder={tr(`พิมพ์คำว่า ${copy.confirmKeyword}`, `Type ${copy.confirmKeyword}`)}
              placeholderTextColor="#94A3B8"
              value={confirmText}
              onChangeText={setConfirmText}
              editable={!submitting}
              autoCapitalize="none"
            />

            <View style={styles.actions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={handleClose}
                disabled={submitting}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelText}>{tr('ยกเลิก', 'Cancel')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.confirmBtn, !canConfirm && styles.confirmBtnDisabled]}
                onPress={handleConfirm}
                disabled={!canConfirm}
                activeOpacity={0.85}
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.confirmText}>{copy.confirmButtonText}</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  box: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  title: {
    fontSize: 17,
    fontWeight: '900',
    color: '#B91C1C',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 19,
    marginBottom: 12,
  },
  accountName: {
    fontWeight: '800',
    color: '#0F172A',
  },
  impactBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    gap: 4,
    marginBottom: 12,
  },
  impactItem: {
    fontSize: 12,
    color: '#7F1D1D',
    lineHeight: 17,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 6,
  },
  keywordHighlight: {
    color: '#DC2626',
    fontWeight: '900',
  },
  input: {
    height: 44,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
    marginBottom: 12,
  },
  confirmInput: {
    borderColor: '#FCA5A5',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
  },
  confirmBtn: {
    flex: 1.3,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnDisabled: {
    backgroundColor: '#FCA5A5',
  },
  confirmText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
