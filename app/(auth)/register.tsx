import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  SafeAreaView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { showAlert } from '../../src/utils/alert';
import type { AppRole } from '../../src/types/database.types';

export default function RegisterScreen() {
  const params = useLocalSearchParams<{ phone?: string }>();
  const [phone, setPhone] = useState(params.phone || '');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AppRole>('customer');
  const [shopName, setShopName] = useState('');
  const [vehicleInfo, setVehicleInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const { registerCustomUser } = useAuth();

  const handleRegister = async () => {
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุลของคุณ');
      return;
    }

    const cleanPhone = phone.trim().replace(/[^0-9+]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุหมายเลขโทรศัพท์ 10 หลัก');
      return;
    }

    if (role === 'merchant' && !shopName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อร้านค้าของคุณ');
      return;
    }

    setLoading(true);
    try {
      const newProf = await registerCustomUser({
        fullName: fullName.trim(),
        phone: cleanPhone,
        role,
        email: email.trim() || undefined,
        shopName: role === 'merchant' ? shopName.trim() : undefined,
      });

      showAlert(
        '🎉 สมัครสมาชิกสำเร็จ!',
        `ยินดีต้อนรับคุณ ${newProf.full_name} เข้าสู่ระบบ Dumri ในบทบาท ${
          role === 'customer' ? '🍽️ ลูกค้า' : role === 'merchant' ? '🏪 ร้านค้า' : '🛵 ไรเดอร์'
        }\nระบบเปิดให้เข้าใช้งานได้ทันทีครับ!`,
        [
          {
            text: 'เริ่มต้นใช้งานทันที →',
            onPress: () => {
              if (role === 'customer') {
                router.replace('/(customer)');
              } else if (role === 'merchant') {
                router.replace('/(merchant)');
              } else if (role === 'rider') {
                router.replace('/(rider)');
              }
            },
          },
        ]
      );
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลงทะเบียนได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.container}>
          {/* Header */}
          <View style={styles.headerBox}>
            <View style={styles.logoSquare}>
              <Text style={styles.logoText}>D</Text>
            </View>
            <Text style={styles.title}>สร้างบัญชีผู้ใช้งานใหม่</Text>
            <Text style={styles.subtitle}>กรอกข้อมูลเพื่อเริ่มต้นใช้งาน ดำริ (Dum-Ri) ทุกบทบาท</Text>
          </View>

          {/* Form */}
          <View style={styles.formCard}>
            <Text style={styles.label}>ชื่อ - นามสกุล *</Text>
            <TextInput
              style={styles.input}
              placeholder="สมชาย รักดี"
              placeholderTextColor="#71717A"
              value={fullName}
              onChangeText={setFullName}
              editable={!loading}
            />

            <Text style={styles.label}>เบอร์โทรศัพท์มือถือ *</Text>
            <TextInput
              style={styles.input}
              placeholder="0812345678"
              placeholderTextColor="#71717A"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
              maxLength={10}
              editable={!loading}
            />

            <Text style={styles.label}>อีเมล (ไม่บังคับ)</Text>
            <TextInput
              style={styles.input}
              placeholder="somchai@example.com"
              placeholderTextColor="#71717A"
              keyboardType="email-address"
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
              editable={!loading}
            />

            <Text style={styles.label}>เลือกบทบาทที่ต้องการสมัคร *</Text>
            <View style={styles.roleContainer}>
              <TouchableOpacity
                style={[styles.roleCard, role === 'customer' && styles.roleCardActive]}
                onPress={() => setRole('customer')}
                activeOpacity={0.8}
              >
                <Text style={styles.roleIcon}>🍽️</Text>
                <Text style={[styles.roleTitle, role === 'customer' && styles.roleTitleActive]}>
                  ลูกค้า
                </Text>
                <Text style={styles.roleDesc}>สั่งอาหารส่งถึงที่</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.roleCard, role === 'merchant' && styles.roleCardActive]}
                onPress={() => setRole('merchant')}
                activeOpacity={0.8}
              >
                <Text style={styles.roleIcon}>🏪</Text>
                <Text style={[styles.roleTitle, role === 'merchant' && styles.roleTitleActive]}>
                  ร้านค้า
                </Text>
                <Text style={styles.roleDesc}>ขายอาหาร GP 7%</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.roleCard, role === 'rider' && styles.roleCardActive]}
                onPress={() => setRole('rider')}
                activeOpacity={0.8}
              >
                <Text style={styles.roleIcon}>🛵</Text>
                <Text style={[styles.roleTitle, role === 'rider' && styles.roleTitleActive]}>
                  ไรเดอร์
                </Text>
                <Text style={styles.roleDesc}>รับค่ารอบ 100%</Text>
              </TouchableOpacity>
            </View>

            {/* Merchant-Specific Field */}
            {role === 'merchant' && (
              <View style={styles.extraBox}>
                <Text style={styles.label}>ชื่อร้านค้าของคุณ *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="เช่น ข้าวมันไก่ ประตูน้ำ หรือ ร้านก๋วยเตี๋ยวต้มยำ"
                  placeholderTextColor="#71717A"
                  value={shopName}
                  onChangeText={setShopName}
                  editable={!loading}
                />
              </View>
            )}

            {/* Rider-Specific Field */}
            {role === 'rider' && (
              <View style={styles.extraBox}>
                <Text style={styles.label}>รุ่นรถจักรยานยนต์ / ป้ายทะเบียน</Text>
                <TextInput
                  style={styles.input}
                  placeholder="เช่น Honda Wave 110i (1กข 9999 กทม.)"
                  placeholderTextColor="#71717A"
                  value={vehicleInfo}
                  onChangeText={setVehicleInfo}
                  editable={!loading}
                />
              </View>
            )}

            {/* Submit Button */}
            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={handleRegister}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#000000" />
              ) : (
                <Text style={styles.buttonText}>ยืนยันและเริ่มต้นใช้งานทันที →</Text>
              )}
            </TouchableOpacity>

            {/* Back to Login Link */}
            <View style={styles.loginLinkRow}>
              <Text style={styles.loginLinkMuted}>มีบัญชีอยู่แล้ว?</Text>
              <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                <Text style={styles.loginLinkBold}>เข้าสู่ระบบที่นี่</Text>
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
    padding: 24,
    backgroundColor: '#050505',
    flexGrow: 1,
    maxWidth: 540,
    width: '100%',
    alignSelf: 'center',
    justifyContent: 'center',
  },
  headerBox: {
    alignItems: 'center',
    marginBottom: 20,
  },
  logoSquare: {
    width: 60,
    height: 60,
    borderRadius: 14,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    elevation: 6,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  logoText: {
    color: '#000000',
    fontSize: 36,
    fontWeight: '900',
  },
  title: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    color: '#A1A1AA',
    textAlign: 'center',
  },
  formCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1.5,
    borderColor: '#2A2A2E',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D4D4D8',
    marginBottom: 8,
  },
  input: {
    height: 50,
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#FFFFFF',
    backgroundColor: '#18181B',
    marginBottom: 16,
  },
  roleContainer: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 20,
  },
  roleCard: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    backgroundColor: '#18181B',
  },
  roleCardActive: {
    borderColor: '#FACC15',
    backgroundColor: 'rgba(250, 204, 21, 0.12)',
  },
  roleIcon: {
    fontSize: 26,
    marginBottom: 6,
  },
  roleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#A1A1AA',
    marginBottom: 2,
  },
  roleTitleActive: {
    color: '#FACC15',
    fontWeight: '900',
  },
  roleDesc: {
    fontSize: 10,
    color: '#71717A',
    textAlign: 'center',
  },
  extraBox: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#2A2A2E',
    marginBottom: 16,
  },
  button: {
    height: 52,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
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
  loginLinkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: 18,
  },
  loginLinkMuted: {
    color: '#71717A',
    fontSize: 13,
  },
  loginLinkBold: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
    textDecorationLine: 'underline',
  },
});
