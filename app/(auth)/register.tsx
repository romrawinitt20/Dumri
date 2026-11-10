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
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { showAlert } from '../../src/utils/alert';
import type { AppRole } from '../../src/types/database.types';

export default function RegisterScreen() {
  const router = useRouter();
  const [registerRole, setRegisterRole] = useState<'customer' | 'merchant' | 'rider'>('customer');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [shopName, setShopName] = useState('');
  const [loading, setLoading] = useState(false);

  const { registerCustomUser } = useAuth();

  const handleRegister = async () => {
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }

    const cleanPhone = phone.trim().replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์มือถือ 10 หลัก เช่น 08xxxxxxxx');
      return;
    }

    setLoading(true);
    try {
      const newProf = await registerCustomUser({
        fullName: fullName.trim(),
        phone: cleanPhone,
        role: registerRole,
        email: email.trim() || undefined,
        shopName: registerRole === 'merchant' ? (shopName.trim() || fullName.trim()) : undefined,
      });

      showAlert(
        '🎉 สมัครสมาชิกสำเร็จ!',
        `ยินดีต้อนรับคุณ ${newProf.full_name} เข้าสู่ระบบ Dumri ในบทบาท ${
          registerRole === 'customer' ? 'ลูกค้า' : registerRole === 'merchant' ? 'ร้านค้า' : 'ไรเดอร์'
        }!`,
        [
          {
            text: 'เริ่มต้นใช้งานทันที →',
            onPress: () => {
              if (registerRole === 'merchant') {
                router.replace('/(merchant)');
              } else if (registerRole === 'rider') {
                router.replace('/(rider)');
              } else {
                router.replace('/(customer)');
              }
            },
          },
        ]
      );
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลงทะเบียนได้');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Navbar matching Image 1 & 2 */}
      <View style={styles.navbar}>
        {/* Left: Brand Logo */}
        <TouchableOpacity
          style={styles.navBrand}
          onPress={() => router.replace('/(customer)')}
          activeOpacity={0.8}
        >
          <View style={styles.navLogoSquare}>
            <Text style={styles.navLogoText}>D</Text>
          </View>
          <Text style={styles.navBrandName}>DUM—RI</Text>
        </TouchableOpacity>

        {/* Right: Location, History, Auth link */}
        <View style={styles.navRight}>
          <View style={styles.navLocation}>
            <Text style={styles.navLocationPin}>📍</Text>
            <Text style={styles.navLocationText}>อารีย์, กรุงเทพฯ</Text>
          </View>

          <TouchableOpacity
            style={styles.navIconBtn}
            onPress={() => router.push('/(customer)/orders')}
            activeOpacity={0.7}
          >
            <Text style={styles.navHistoryIcon}>🕒</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => router.replace('/(auth)/login')}
            activeOpacity={0.7}
          >
            <Text style={styles.navAuthLink}>เข้าสู่ระบบ</Text>
          </TouchableOpacity>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Text style={styles.title}>สมัครสมาชิก</Text>

            {/* 3 Role Selection Pills */}
            <View style={styles.roleTabsRow}>
              <TouchableOpacity
                style={[styles.roleTab, registerRole === 'customer' && styles.roleTabActive]}
                onPress={() => setRegisterRole('customer')}
                activeOpacity={0.8}
              >
                <Text style={[styles.roleTabText, registerRole === 'customer' && styles.roleTabTextActive]}>
                  ลูกค้า
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.roleTab, registerRole === 'merchant' && styles.roleTabActive]}
                onPress={() => setRegisterRole('merchant')}
                activeOpacity={0.8}
              >
                <Text style={[styles.roleTabText, registerRole === 'merchant' && styles.roleTabTextActive]}>
                  ร้านค้า
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.roleTab, registerRole === 'rider' && styles.roleTabActive]}
                onPress={() => setRegisterRole('rider')}
                activeOpacity={0.8}
              >
                <Text style={[styles.roleTabText, registerRole === 'rider' && styles.roleTabTextActive]}>
                  ไรเดอร์
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>ชื่อ-นามสกุล</Text>
              <TextInput
                style={styles.input}
                placeholder=""
                placeholderTextColor="#52525B"
                value={fullName}
                onChangeText={setFullName}
                editable={!loading}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>เบอร์โทร</Text>
              <TextInput
                style={styles.input}
                placeholder="08xxxxxxxx"
                placeholderTextColor="#52525B"
                keyboardType="phone-pad"
                maxLength={10}
                value={phone}
                onChangeText={setPhone}
                editable={!loading}
              />
            </View>

            {registerRole === 'merchant' && (
              <View style={styles.inputGroup}>
                <Text style={styles.label}>ชื่อร้านค้าของคุณ</Text>
                <TextInput
                  style={styles.input}
                  placeholder="เช่น ข้าวมันไก่ ประตูน้ำ หรือ ครัวตามสั่ง"
                  placeholderTextColor="#52525B"
                  value={shopName}
                  onChangeText={setShopName}
                  editable={!loading}
                />
              </View>
            )}

            <View style={styles.inputGroup}>
              <Text style={styles.label}>อีเมล</Text>
              <TextInput
                style={styles.input}
                placeholder=""
                placeholderTextColor="#52525B"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
                editable={!loading}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>รหัสผ่าน</Text>
              <TextInput
                style={styles.input}
                placeholder=""
                placeholderTextColor="#52525B"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
                editable={!loading}
              />
            </View>

            <TouchableOpacity
              style={[styles.submitButton, loading && styles.submitButtonDisabled]}
              onPress={handleRegister}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#000000" />
              ) : (
                <Text style={styles.submitButtonText}>สมัครสมาชิก</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.switchModeRow}
              onPress={() => router.replace('/(auth)/login')}
              activeOpacity={0.7}
            >
              <Text style={styles.switchModeText}>มีบัญชีแล้ว? เข้าสู่ระบบ</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#000000',
  },
  navbar: {
    height: 60,
    backgroundColor: '#000000',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#121214',
  },
  navBrand: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  navLogoSquare: {
    width: 32,
    height: 32,
    borderRadius: 6,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  navLogoText: {
    fontSize: 20,
    fontWeight: '900',
    color: '#000000',
  },
  navBrandName: {
    fontSize: 17,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 1.5,
  },
  navRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  navLocation: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  navLocationPin: {
    fontSize: 13,
  },
  navLocationText: {
    fontSize: 13,
    color: '#D4D4D8',
    fontWeight: '600',
  },
  navIconBtn: {
    padding: 4,
  },
  navHistoryIcon: {
    fontSize: 14,
    color: '#A1A1AA',
  },
  navAuthLink: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 36,
    paddingHorizontal: 20,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  title: {
    fontSize: 28,
    fontWeight: '900',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 24,
  },
  roleTabsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 22,
    width: '100%',
  },
  roleTab: {
    flex: 1,
    height: 44,
    borderRadius: 8,
    backgroundColor: '#1C1C1F',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  roleTabActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  roleTabText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  roleTabTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#E4E4E7',
    marginBottom: 8,
  },
  input: {
    height: 48,
    backgroundColor: '#080809',
    borderWidth: 1,
    borderColor: '#242428',
    borderRadius: 8,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#FFFFFF',
  },
  submitButton: {
    height: 48,
    backgroundColor: '#FACC15',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    elevation: 3,
  },
  submitButtonDisabled: {
    backgroundColor: '#786510',
  },
  submitButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  switchModeRow: {
    marginTop: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchModeText: {
    color: '#8A8A93',
    fontSize: 13,
    fontWeight: '500',
    textDecorationLine: 'underline',
  },
});
