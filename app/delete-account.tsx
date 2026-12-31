import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { AccountDeletionService } from '../src/services/accountDeletionService';
import {
  AccountDeletionModal,
  type DeletableAccountRole,
} from '../src/components/AccountDeletionModal';
import { DumriHeaderLogo } from '../src/components/DumriBrandHeader';
import { showAlert } from '../src/utils/alert';

/**
 * Public Web Account Deletion Page (`/delete-account`)
 * Required by Google Play Store Account Deletion Policy & Thai PDPA (พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล).
 */
export default function PublicDeleteAccountScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();

  const [role, setRole] = useState<DeletableAccountRole>('customer');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const isSubmittingPublicRef = useRef(false);
  const [submittedCode, setSubmittedCode] = useState<string | null>(null);
  const [slaText, setSlaText] = useState<string>('');
  const [directModalVisible, setDirectModalVisible] = useState(false);

  const canDeleteDirectly =
    Boolean(profile?.id) &&
    profile?.role !== 'admin' &&
    ['customer', 'rider', 'merchant'].includes(String(profile?.role || ''));

  const handleSubmitPublicForm = async () => {
    if (isSubmittingPublicRef.current) return;
    const cleanPhone = phone.replace(/[^0-9+]/g, '').trim();
    const cleanEmail = email.trim();
    if (cleanPhone.length < 9 && !cleanEmail.includes('@')) {
      showAlert(
        'กรุณาระบุข้อมูลบัญชี',
        'กรุณากรอกเบอร์โทรศัพท์ (อย่างน้อย 9 หลัก) หรืออีเมลที่ใช้สมัครบัญชี DUMRI'
      );
      return;
    }

    isSubmittingPublicRef.current = true;
    try {
      setSubmitting(true);
      const res = await AccountDeletionService.submitPublicDeletionRequest({
        phone: cleanPhone,
        email: cleanEmail,
        role,
        reason: reason.trim(),
      });
      setSubmittedCode(res.requestCode);
      setSlaText(res.slaText);
    } catch (err: any) {
      showAlert('ส่งคำขอไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      isSubmittingPublicRef.current = false;
      setSubmitting(false);
    }
  };

  const handleConfirmDirectDelete = async (delReason: string) => {
    if (!profile?.id) return;
    try {
      await AccountDeletionService.deleteCurrentAccount({
        userId: profile.id,
        role: profile.role as DeletableAccountRole,
        reason: delReason,
      });
      setDirectModalVisible(false);
      await signOut();
      showAlert(
        'ลบบัญชีเรียบร้อยแล้ว',
        'ข้อมูลส่วนบุคคลและบัญชีของคุณถูกลบออกจากระบบ DUMRI ถาวรตามมาตรฐาน PDPA แล้วครับ'
      );
      router.replace('/(auth)/login');
    } catch (err: any) {
      showAlert('ไม่สามารถลบบัญชีได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <View style={styles.navbar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(auth)/login'))}
          activeOpacity={0.8}
        >
          <Text style={styles.backBtnText}>← กลับ</Text>
        </TouchableOpacity>
        <DumriHeaderLogo
          pageTitle="ขอลบบัญชี & ข้อมูลส่วนบุคคล"
          pageSubtitle="DUMRI PDPA & Google Play Account Deletion"
          style={{ flex: 1, minWidth: 0 }}
        />
        <View style={{ width: 8 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>PDPA & Google Play Data Safety</Text>
          </View>
          <Text style={styles.heading}>คำขอลบบัญชีผู้ใช้งาน DUMRI (ดำริ) ถาวร</Text>
          <Text style={styles.desc}>
            ผู้ใช้งานทุกประเภท (ลูกค้า, ไรเดอร์ และพาร์ทเนอร์ร้านค้า) สามารถขอลบบัญชีและข้อมูลส่วนบุคคลออกจากระบบ DUMRI ได้ตลอดเวลา ทั้งจากภายในแอปและผ่านหน้าเว็บสาธารณะนี้
          </Text>

          <View style={styles.policyBox}>
            <Text style={styles.policyTitle}>รายละเอียดข้อมูลที่จะถูกลบ vs. ข้อมูลที่ต้องคงไว้ตามกฎหมาย</Text>
            <Text style={styles.policyItem}>
              • <Text style={styles.bold}>ข้อมูลที่ลบทันที/ถาวร:</Text> บัญชีเข้าสู่ระบบ (Auth), ชื่อ-นามสกุล, เบอร์โทร, อีเมล, รูปโปรไฟล์, ที่อยู่จัดส่ง, ข้อมูลบัตร ปชช./ใบขับขี่/สมุดบัญชีธนาคาร, รายการเมนูร้านค้า
            </Text>
            <Text style={styles.policyItem}>
              • <Text style={styles.bold}>เงื่อนไขก่อนลบ:</Text> ต้องไม่มีออเดอร์กำลังจัดส่ง, ไม่มีคำขอถอนเงินรอโอน T+1 และไม่มียอดเงินคงเหลือในกระเป๋าเติมเงินรับงานไรเดอร์ (Prepaid) หรือกระเป๋ารายได้ &gt; 0฿ (เหรียญ DUMRI คงเหลือจะถูกยกเลิกถาวร)
            </Text>
            <Text style={styles.policyItem}>
              • <Text style={styles.bold}>ข้อมูลที่กฎหมายกำหนดให้คงไว้:</Text> บันทึกตัวเลขใบเสร็จ/ภาษีตามกฎหมายบัญชีไทย (5–7 ปี แบบไม่ระบุตัวตน) และประวัติแบนป้องกันการทุจริต
            </Text>
            <Text style={styles.policyItem}>
              • <Text style={styles.bold}>ติดต่อเจ้าหน้าที่คุ้มครองข้อมูล (DPO):</Text> โทร 063-724-9191 | อีเมล dumri.co.ltd@gmail.com
            </Text>
          </View>

          {canDeleteDirectly && (
            <View style={styles.directCard}>
              <Text style={styles.directTitle}>
                คุณเข้าสู่ระบบอยู่แล้ว ({profile?.full_name || profile?.phone})
              </Text>
              <Text style={styles.directSub}>
                สามารถกดยืนยันลบบัญชีของคุณได้ทันทีโดยไม่ต้องรอเจ้าหน้าที่
              </Text>
              <TouchableOpacity
                style={styles.directBtn}
                onPress={() => setDirectModalVisible(true)}
                activeOpacity={0.85}
              >
                <Text style={styles.directBtnText}>ลบบัญชีปัจจุบันทันที</Text>
              </TouchableOpacity>
            </View>
          )}

          {submittedCode ? (
            <View style={styles.successBox}>
              <Text style={styles.successTitle}>✅ รับคำขอลบบัญชีเรียบร้อยแล้ว</Text>
              <Text style={styles.successCode}>รหัสอ้างอิงคำขอ: {submittedCode}</Text>
              <Text style={styles.successDesc}>{slaText}</Text>
            </View>
          ) : (
            <View style={styles.formSection}>
              <Text style={styles.formTitle}>ส่งคำขอลบบัญชีผ่านเว็บ (กรณีลบแอปออกไปแล้ว)</Text>

              <Text style={styles.label}>ประเภทบัญชีของคุณ</Text>
              <View style={styles.roleRow}>
                {(
                  [
                    { key: 'customer', label: 'ลูกค้า' },
                    { key: 'rider', label: 'ไรเดอร์' },
                    { key: 'merchant', label: 'ร้านค้า' },
                  ] as Array<{ key: DeletableAccountRole; label: string }>
                ).map((item) => {
                  const active = role === item.key;
                  return (
                    <TouchableOpacity
                      key={item.key}
                      style={[styles.rolePill, active && styles.rolePillActive]}
                      onPress={() => setRole(item.key)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.rolePillText, active && styles.rolePillTextActive]}>
                        {item.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>เบอร์โทรศัพท์ที่ใช้สมัครบัญชี</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 0812345678"
                placeholderTextColor="#94A3B8"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
              />

              <Text style={styles.label}>หรือ อีเมลที่ใช้สมัคร (ถ้ามี)</Text>
              <TextInput
                style={styles.input}
                placeholder="example@email.com"
                placeholderTextColor="#94A3B8"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />

              <Text style={styles.label}>เหตุผลเพิ่มเติม (ไม่บังคับ)</Text>
              <TextInput
                style={[styles.input, { height: 76, textAlignVertical: 'top', paddingTop: 10 }]}
                placeholder="ระบุเหตุผลในการขอลบบัญชี..."
                placeholderTextColor="#94A3B8"
                multiline
                value={reason}
                onChangeText={setReason}
              />

              <TouchableOpacity
                style={[styles.submitBtn, submitting && { opacity: 0.7 }]}
                onPress={handleSubmitPublicForm}
                disabled={submitting}
                activeOpacity={0.85}
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.submitBtnText}>ส่งคำขอลบบัญชีและข้อมูลส่วนบุคคล</Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </ScrollView>
      </KeyboardAvoidingView>

      {canDeleteDirectly && profile?.id && (
        <AccountDeletionModal
          visible={directModalVisible}
          role={profile.role as DeletableAccountRole}
          accountLabel={profile.full_name || profile.phone || `ผู้ใช้ #${profile.id}`}
          onClose={() => setDirectModalVisible(false)}
          onConfirmDelete={handleConfirmDirectDelete}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  navbar: {
    height: 60,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  backBtnText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  scrollContent: { padding: 16, alignItems: 'center' },
  card: {
    width: '100%',
    maxWidth: 640,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 10,
  },
  badgeText: { fontSize: 11.5, fontWeight: '800', color: '#B91C1C' },
  heading: { fontSize: 20, fontWeight: '900', color: '#0F172A', marginBottom: 6 },
  desc: { fontSize: 13.5, color: '#475569', lineHeight: 20, marginBottom: 14 },
  policyBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    gap: 6,
    marginBottom: 16,
  },
  policyTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A', marginBottom: 2 },
  policyItem: { fontSize: 12.5, color: '#334155', lineHeight: 18.5 },
  bold: { fontWeight: '800', color: '#0F172A' },
  directCard: {
    backgroundColor: '#FFF5F5',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  directTitle: { fontSize: 14, fontWeight: '800', color: '#991B1B' },
  directSub: { fontSize: 12.5, color: '#7F1D1D', marginTop: 2, marginBottom: 10 },
  directBtn: {
    height: 42,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  directBtnText: { fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' },
  formSection: { marginTop: 4 },
  formTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 12 },
  label: { fontSize: 12.5, fontWeight: '700', color: '#334155', marginBottom: 6 },
  roleRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  rolePill: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rolePillActive: { borderColor: '#0F172A', backgroundColor: '#FACC15' },
  rolePillText: { fontSize: 13, fontWeight: '700', color: '#475569' },
  rolePillTextActive: { color: '#0F172A', fontWeight: '800' },
  input: {
    height: 46,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
    marginBottom: 12,
  },
  submitBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  submitBtnText: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
  successBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 16,
  },
  successTitle: { fontSize: 15, fontWeight: '900', color: '#065F46', marginBottom: 4 },
  successCode: { fontSize: 13.5, fontWeight: '800', color: '#047857', marginBottom: 6 },
  successDesc: { fontSize: 13, color: '#065F46', lineHeight: 19 },
});
