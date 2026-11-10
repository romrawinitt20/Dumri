import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  SafeAreaView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { DemoStore } from '../../src/services/demoStore';
import { showAlert } from '../../src/utils/alert';
import type { AppRole } from '../../src/types/database.types';

export default function LoginScreen() {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState<AppRole | null>(null);
  const [simulating, setSimulating] = useState(false);
  const router = useRouter();
  const { loginAsDemo } = useAuth();

  const handleClearData = async () => {
    try {
      await DemoStore.clearAllData();
      showAlert('สำเร็จ', 'ล้างข้อมูลทั้งหมดเรียบร้อยแล้ว (ออเดอร์: 0, รีวิว: 0, กระเป๋าไรเดอร์: 0 บาท)');
    } catch (e: any) {
      showAlert('ข้อผิดพลาด', e.message);
    }
  };

  const handleRunSimulation = async () => {
    setSimulating(true);
    try {
      const { order, review } = await DemoStore.runFullSimulation();
      showAlert(
        '🎉 จำลองโฟลว์สดสำเร็จ 100%!',
        `ขั้นตอนที่เชื่อมโยงอัตโนมัติ:\n\n` +
        `1. ลูกค้าสั่งอาหาร: #${order.order_no} ยอด ${order.total_amount}฿ (ค่าส่ง ${order.delivery_fee}฿ ตามระยะ 2.2 กม.)\n` +
        `2. ร้านค้ารับออเดอร์ & ปรุงเสร็จ -> ส่งต่องานให้ไรเดอร์\n` +
        `3. ไรเดอร์รับงาน & นำส่งสำเร็จ -> ค่าส่ง ${order.rider_payout}฿ เข้ากระเป๋าไรเดอร์ 100%\n` +
        `4. ลูกค้ารีวิว 5 ดาว: "${review.comment}"\n` +
        `5. หน้ารายงานร้านค้าคำนวณยอดขาย ${order.subtotal}฿, GP 7% (${order.gp_amount}฿), กำไรสุทธิ ${order.merchant_payout}฿ และจัดอันดับเมนูขายดีอัตโนมัติ!`,
        [
          {
            text: '🏪 ไปดูหน้าร้านค้า (รายงาน & รีวิว)',
            onPress: () => handleDemoLogin('merchant'),
          },
          {
            text: '🛵 ไปดูหน้าไรเดอร์ (กระเป๋าเงิน)',
            onPress: () => handleDemoLogin('rider'),
          },
          {
            text: '🍽️ ไปดูหน้าลูกค้า',
            onPress: () => handleDemoLogin('customer'),
          },
        ]
      );
    } catch (e: any) {
      showAlert('ข้อผิดพลาด', e.message);
    } finally {
      setSimulating(false);
    }
  };

  const formatPhoneNumber = (text: string) => {
    return text.replace(/[^0-9]/g, '');
  };

  const handleDemoLogin = async (role: AppRole) => {
    try {
      setDemoLoading(role);
      await loginAsDemo(role);
      switch (role) {
        case 'merchant':
          router.replace('/(merchant)');
          break;
        case 'rider':
          router.replace('/(rider)');
          break;
        case 'admin':
          router.replace('/(admin)');
          break;
        case 'customer':
        default:
          router.replace('/(customer)');
          break;
      }
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message || 'ไม่สามารถเข้าสู่ระบบทดสอบได้');
    } finally {
      setDemoLoading(null);
    }
  };

  const handleRequestOtp = async () => {
    const cleanedPhone = formatPhoneNumber(phone);
    if (cleanedPhone.length < 9 || cleanedPhone.length > 10) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุหมายเลขโทรศัพท์ 10 หลัก');
      return;
    }

    let formattedPhone = cleanedPhone;
    if (formattedPhone.startsWith('0')) {
      formattedPhone = '+66' + formattedPhone.slice(1);
    } else if (!formattedPhone.startsWith('+')) {
      formattedPhone = '+66' + formattedPhone;
    }

    setLoading(true);
    try {
      await supabase.auth.signInWithOtp({
        phone: formattedPhone,
      });
    } catch (err: any) {
      console.warn('SMS OTP notification fallback:', err);
    } finally {
      setLoading(false);
      // Route smoothly to verify-otp
      router.push({
        pathname: '/(auth)/verify-otp',
        params: { phone: formattedPhone, mock: 'true' },
      });
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.container}>
          {/* Logo & Branding */}
          <View style={styles.headerBox}>
            <View style={styles.logoSquare}>
              <Text style={styles.logoText}>D</Text>
            </View>
            <Text style={styles.brandName}>DUM—RI</Text>
            <Text style={styles.subtitle}>แอปพลิเคชันส่งอาหารที่เป็นธรรมสำหรับทุกคน</Text>
          </View>

          {/* Quick Demo Login Section */}
          <View style={styles.demoCard}>
            <View style={styles.demoHeader}>
              <Text style={styles.demoBadge}>⚡ โหมดทดสอบด่วน</Text>
              <Text style={styles.demoTitle}>เลือกบทบาทเพื่อเข้าชมหน้าแอปทันที</Text>
            </View>

            <View style={styles.demoGrid}>
              {/* Customer */}
              <TouchableOpacity
                style={[styles.demoBtn, demoLoading === 'customer' && styles.demoBtnActive]}
                onPress={() => handleDemoLogin('customer')}
                disabled={demoLoading !== null}
                activeOpacity={0.8}
              >
                <View style={styles.demoBtnLeft}>
                  <Text style={styles.demoIcon}>🍽️</Text>
                  <View>
                    <Text style={styles.demoRoleTitle}>ลูกค้า (Customer)</Text>
                    <Text style={styles.demoRoleSub}>ดูร้านค้า เมนูอาหาร ตะกร้า สั่งซื้อ</Text>
                  </View>
                </View>
                {demoLoading === 'customer' ? (
                  <ActivityIndicator color="#FACC15" size="small" />
                ) : (
                  <Text style={styles.arrowIcon}>→</Text>
                )}
              </TouchableOpacity>

              {/* Merchant */}
              <TouchableOpacity
                style={[styles.demoBtn, demoLoading === 'merchant' && styles.demoBtnActive]}
                onPress={() => handleDemoLogin('merchant')}
                disabled={demoLoading !== null}
                activeOpacity={0.8}
              >
                <View style={styles.demoBtnLeft}>
                  <Text style={styles.demoIcon}>🏪</Text>
                  <View>
                    <Text style={styles.demoRoleTitle}>ร้านค้า (Merchant)</Text>
                    <Text style={styles.demoRoleSub}>เปิด/ปิดร้าน รับออเดอร์ จัดการเมนู GP 7%</Text>
                  </View>
                </View>
                {demoLoading === 'merchant' ? (
                  <ActivityIndicator color="#FACC15" size="small" />
                ) : (
                  <Text style={styles.arrowIcon}>→</Text>
                )}
              </TouchableOpacity>

              {/* Rider */}
              <TouchableOpacity
                style={[styles.demoBtn, demoLoading === 'rider' && styles.demoBtnActive]}
                onPress={() => handleDemoLogin('rider')}
                disabled={demoLoading !== null}
                activeOpacity={0.8}
              >
                <View style={styles.demoBtnLeft}>
                  <Text style={styles.demoIcon}>🛵</Text>
                  <View>
                    <Text style={styles.demoRoleTitle}>ไรเดอร์ (Rider)</Text>
                    <Text style={styles.demoRoleSub}>สลับออนไลน์ รับงาน วิ่งส่ง ค่ารอบ 100%</Text>
                  </View>
                </View>
                {demoLoading === 'rider' ? (
                  <ActivityIndicator color="#FACC15" size="small" />
                ) : (
                  <Text style={styles.arrowIcon}>→</Text>
                )}
              </TouchableOpacity>

              {/* Admin */}
              <TouchableOpacity
                style={[styles.demoBtn, demoLoading === 'admin' && styles.demoBtnActive]}
                onPress={() => handleDemoLogin('admin')}
                disabled={demoLoading !== null}
                activeOpacity={0.8}
              >
                <View style={styles.demoBtnLeft}>
                  <Text style={styles.demoIcon}>👑</Text>
                  <View>
                    <Text style={styles.demoRoleTitle}>ผู้ดูแลระบบ (Admin)</Text>
                    <Text style={styles.demoRoleSub}>ตรวจสลิป อนุมัติร้าน/ไรเดอร์ บัญชีแพลตฟอร์ม</Text>
                  </View>
                </View>
                {demoLoading === 'admin' ? (
                  <ActivityIndicator color="#FACC15" size="small" />
                ) : (
                  <Text style={styles.arrowIcon}>→</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Simulation & Reset Action Buttons */}
            <View style={styles.simActionsRow}>
              <TouchableOpacity
                style={styles.simBtnReset}
                onPress={handleClearData}
                disabled={simulating || demoLoading !== null}
                activeOpacity={0.8}
              >
                <Text style={styles.simBtnResetText}>🗑️ ล้างข้อมูลทั้งหมด (เป็น 0)</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.simBtnRun}
                onPress={handleRunSimulation}
                disabled={simulating || demoLoading !== null}
                activeOpacity={0.85}
              >
                {simulating ? (
                  <ActivityIndicator color="#000000" size="small" />
                ) : (
                  <Text style={styles.simBtnRunText}>🚀 จำลองโฟลว์สด (ครบวงจร)</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* Divider */}
          <View style={styles.dividerBox}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>หรือเข้าสู่ระบบด้วยเบอร์โทรศัพท์</Text>
            <View style={styles.dividerLine} />
          </View>

          {/* Regular Phone Login Form */}
          <View style={styles.formBox}>
            <Text style={styles.label}>เบอร์โทรศัพท์มือถือ</Text>
            <View style={styles.inputWrapper}>
              <Text style={styles.countryCode}>🇹🇭 +66</Text>
              <TextInput
                style={styles.input}
                placeholder="0812345678"
                placeholderTextColor="#71717A"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
                maxLength={10}
                editable={!loading && demoLoading === null}
              />
            </View>

            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={handleRequestOtp}
              disabled={loading || demoLoading !== null}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#000000" />
              ) : (
                <Text style={styles.buttonText}>ขอรหัส OTP ทาง SMS</Text>
              )}
            </TouchableOpacity>

            <View style={styles.securityNotice}>
              <Text style={styles.securityText}>
                🔒 รองรับการทดสอบรหัส OTP ทดสอบคือ 123456
              </Text>
            </View>

            {/* Direct Register Link Box */}
            <View style={styles.registerPromptBox}>
              <Text style={styles.registerPromptTitle}>ต้องการสมัครบัญชีผู้ใช้งานใหม่?</Text>
              <Text style={styles.registerPromptSub}>
                เลือกลงทะเบียนได้ทั้ง ลูกค้า, ร้านค้า (เปิดร้าน), หรือ ไรเดอร์ (วิ่งส่งงาน)
              </Text>
              <TouchableOpacity
                style={styles.registerPromptBtn}
                onPress={() => router.push({ pathname: '/(auth)/register', params: { phone } })}
                activeOpacity={0.8}
              >
                <Text style={styles.registerPromptBtnText}>📝 สมัครสมาชิกใหม่ที่นี่ →</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  keyboardContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  container: {
    flexGrow: 1,
    padding: 24,
    justifyContent: 'center',
    maxWidth: 540,
    width: '100%',
    alignSelf: 'center',
  },
  headerBox: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logoSquare: {
    width: 68,
    height: 68,
    borderRadius: 16,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    elevation: 6,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  logoText: {
    color: '#000000',
    fontSize: 42,
    fontWeight: '900',
  },
  brandName: {
    fontSize: 26,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 2,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    color: '#A1A1AA',
    textAlign: 'center',
    lineHeight: 18,
  },
  demoCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#2A2A2E',
    marginBottom: 24,
  },
  demoHeader: {
    marginBottom: 14,
  },
  demoBadge: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FACC15',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 4,
  },
  demoTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  demoGrid: {
    gap: 10,
  },
  demoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1A1A1D',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2B2B30',
  },
  demoBtnActive: {
    borderColor: '#FACC15',
    backgroundColor: '#262214',
  },
  demoBtnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  demoIcon: {
    fontSize: 24,
    marginRight: 12,
  },
  demoRoleTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  demoRoleSub: {
    fontSize: 11,
    color: '#9CA3AF',
  },
  arrowIcon: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FACC15',
    marginLeft: 8,
  },
  simActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  simBtnReset: {
    flex: 1,
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  simBtnResetText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  simBtnRun: {
    flex: 1.3,
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  simBtnRunText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#000000',
  },
  dividerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#27272A',
  },
  dividerText: {
    fontSize: 11,
    color: '#71717A',
    paddingHorizontal: 10,
    fontWeight: '600',
  },
  formBox: {
    width: '100%',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D4D4D8',
    marginBottom: 8,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    backgroundColor: '#121214',
    paddingHorizontal: 14,
    marginBottom: 16,
  },
  countryCode: {
    fontSize: 15,
    fontWeight: '700',
    color: '#E4E4E7',
    marginRight: 10,
  },
  input: {
    flex: 1,
    height: 50,
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  button: {
    height: 50,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  buttonDisabled: {
    backgroundColor: '#786510',
  },
  buttonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  securityNotice: {
    marginTop: 16,
    padding: 12,
    backgroundColor: '#121214',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#222225',
  },
  securityText: {
    fontSize: 11,
    color: '#A1A1AA',
    textAlign: 'center',
    lineHeight: 16,
  },
  registerPromptBox: {
    marginTop: 20,
    padding: 16,
    borderRadius: 12,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
  },
  registerPromptTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  registerPromptSub: {
    fontSize: 12,
    color: '#71717A',
    textAlign: 'center',
    lineHeight: 16,
    marginBottom: 12,
  },
  registerPromptBtn: {
    backgroundColor: '#27272A',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  registerPromptBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
  },
});
