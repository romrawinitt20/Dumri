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
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../../src/context/AuthContext';
import { DemoStore } from '../../src/services/demoStore';
import { showAlert } from '../../src/utils/alert';
import type { AppRole } from '../../src/types/database.types';

export default function LoginScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: 'login' | 'register'; phone?: string }>();
  const [mode, setMode] = useState<'login' | 'register'>(params.mode === 'register' ? 'register' : 'login');

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loading, setLoading] = useState(false);

  // Register form state
  const [registerRole, setRegisterRole] = useState<'customer' | 'merchant' | 'rider'>('customer');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState(params.phone || '');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [shopName, setShopName] = useState('');

  const { loginAsDemo, registerCustomUser } = useAuth();

  const handleLogin = async () => {
    setLoading(true);
    try {
      const emailLower = loginEmail.trim().toLowerCase();

      // Check if this matches a saved custom user
      try {
        const savedCustomProfile = await AsyncStorage.getItem('dumri_active_profile');
        if (savedCustomProfile) {
          const p = JSON.parse(savedCustomProfile);
          if (
            (p.email && p.email.toLowerCase() === emailLower) ||
            (p.phone && p.phone === emailLower)
          ) {
            await registerCustomUser({
              fullName: p.full_name,
              phone: p.phone,
              role: p.role,
              email: p.email,
            });
            if (p.role === 'merchant') router.replace('/(merchant)');
            else if (p.role === 'rider') router.replace('/(rider)');
            else if (p.role === 'admin') router.replace('/(admin)');
            else router.replace('/(customer)');
            return;
          }
        }
      } catch {}

      // Fallback: determine role from email or default to customer
      let role: AppRole = 'customer';
      if (emailLower.includes('merchant') || emailLower.includes('shop') || emailLower.includes('store')) {
        role = 'merchant';
      } else if (emailLower.includes('rider') || emailLower.includes('driver')) {
        role = 'rider';
      } else if (emailLower.includes('admin')) {
        role = 'admin';
      }

      await loginAsDemo(role);

      if (role === 'merchant') {
        router.replace('/(merchant)');
      } else if (role === 'rider') {
        router.replace('/(rider)');
      } else if (role === 'admin') {
        router.replace('/(admin)');
      } else {
        router.replace('/(customer)');
      }
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message || 'ไม่สามารถเข้าสู่ระบบได้');
    } finally {
      setLoading(false);
    }
  };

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
        email: regEmail.trim() || undefined,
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

  const handleQuickDemo = async (role: AppRole) => {
    setLoading(true);
    try {
      await loginAsDemo(role);
      if (role === 'merchant') router.replace('/(merchant)');
      else if (role === 'rider') router.replace('/(rider)');
      else if (role === 'admin') router.replace('/(admin)');
      else router.replace('/(customer)');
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
            onPress={() => setMode(mode === 'login' ? 'register' : 'login')}
            activeOpacity={0.7}
          >
            <Text style={styles.navAuthLink}>
              {mode === 'login' ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            {mode === 'login' ? (
              /* ==================== LOGIN VIEW (Image 1) ==================== */
              <View style={styles.formSection}>
                <Text style={styles.title}>เข้าสู่ระบบ</Text>

                <View style={styles.inputGroup}>
                  <Text style={styles.label}>อีเมล</Text>
                  <TextInput
                    style={styles.input}
                    placeholder=""
                    placeholderTextColor="#52525B"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    value={loginEmail}
                    onChangeText={setLoginEmail}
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
                    value={loginPassword}
                    onChangeText={setLoginPassword}
                    editable={!loading}
                  />
                </View>

                <TouchableOpacity
                  style={[styles.submitButton, loading && styles.submitButtonDisabled]}
                  onPress={handleLogin}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  {loading ? (
                    <ActivityIndicator color="#000000" />
                  ) : (
                    <Text style={styles.submitButtonText}>เข้าสู่ระบบ</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.switchModeRow}
                  onPress={() => setMode('register')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.switchModeText}>ยังไม่มีบัญชี? สมัครสมาชิก</Text>
                </TouchableOpacity>
              </View>
            ) : (
              /* ==================== REGISTER VIEW (Image 2) ==================== */
              <View style={styles.formSection}>
                <Text style={styles.title}>สมัครสมาชิก</Text>

                {/* 3 Role Selection Pills */}
                <View style={styles.roleTabsRow}>
                  <TouchableOpacity
                    style={[styles.roleTab, registerRole === 'customer' && styles.roleTabActive]}
                    onPress={() => setRoleSafe('customer')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.roleTabText, registerRole === 'customer' && styles.roleTabTextActive]}>
                      ลูกค้า
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.roleTab, registerRole === 'merchant' && styles.roleTabActive]}
                    onPress={() => setRoleSafe('merchant')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.roleTabText, registerRole === 'merchant' && styles.roleTabTextActive]}>
                      ร้านค้า
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.roleTab, registerRole === 'rider' && styles.roleTabActive]}
                    onPress={() => setRoleSafe('rider')}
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
                    value={regEmail}
                    onChangeText={setRegEmail}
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
                    value={regPassword}
                    onChangeText={setRegPassword}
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
                  onPress={() => setMode('login')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.switchModeText}>มีบัญชีแล้ว? เข้าสู่ระบบ</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Quick Demo Tester Floating Pill (Discreet for fast testing) */}
            <View style={styles.quickDemoBar}>
              <Text style={styles.quickDemoLabel}>⚡ ทดสอบด่วนคลิกเดียว:</Text>
              <View style={styles.quickDemoButtons}>
                <TouchableOpacity
                  style={styles.demoPill}
                  onPress={() => handleQuickDemo('customer')}
                >
                  <Text style={styles.demoPillText}>🍽️ ลูกค้า</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.demoPill, { borderColor: '#FACC15' }]}
                  onPress={() => handleQuickDemo('merchant')}
                >
                  <Text style={[styles.demoPillText, { color: '#FACC15' }]}>🏪 ร้านค้า</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.demoPill, { borderColor: '#FACC15' }]}
                  onPress={() => handleQuickDemo('rider')}
                >
                  <Text style={[styles.demoPillText, { color: '#FACC15' }]}>🛵 ไรเดอร์</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.demoPill}
                  onPress={() => handleQuickDemo('admin')}
                >
                  <Text style={styles.demoPillText}>👑 แอดมิน</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );

  function setRoleSafe(role: 'customer' | 'merchant' | 'rider') {
    setRegisterRole(role);
  }
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#000000',
  },
  /* Top Navbar matching Image 1 & 2 */
  navbar: {
    height: 56,
    backgroundColor: '#000000',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
  },
  navBrand: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  navLogoSquare: {
    width: 30,
    height: 30,
    borderRadius: 6,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  navLogoText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#000000',
  },
  navBrandName: {
    fontSize: 18,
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
    gap: 6,
  },
  navLocationPin: {
    fontSize: 13,
  },
  navLocationText: {
    fontSize: 13,
    color: '#EAB308',
    fontWeight: '500',
  },
  navIconBtn: {
    padding: 4,
  },
  navHistoryIcon: {
    fontSize: 14,
    color: '#A1A1AA',
  },
  navAuthLink: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  /* Container & Scroll */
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
    maxWidth: 400,
    alignSelf: 'center',
  },
  formSection: {
    width: '100%',
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'left',
    marginBottom: 24,
  },

  /* Role Tabs in Register View (Image 2) */
  roleTabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 20,
    width: '100%',
  },
  roleTab: {
    flex: 1,
    height: 42,
    borderRadius: 8,
    backgroundColor: '#1C1C1E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleTabActive: {
    backgroundColor: '#FACC15',
  },
  roleTabText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#A1A1AA',
  },
  roleTabTextActive: {
    color: '#000000',
    fontWeight: '800',
  },

  /* Input Fields matching Image 1 & 2 */
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    color: '#E4E4E7',
    marginBottom: 8,
  },
  input: {
    height: 46,
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#FFFFFF',
  },

  /* Submit Button matching Image 1 & 2 */
  submitButton: {
    height: 46,
    backgroundColor: '#FACC15',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: {
    backgroundColor: '#786510',
  },
  submitButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },

  /* Switch Mode Link matching Image 1 & 2 */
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

  /* Quick Demo Helper Bar (Clean & Discreet) */
  quickDemoBar: {
    marginTop: 40,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: '#18181B',
    alignItems: 'center',
  },
  quickDemoLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#71717A',
    marginBottom: 10,
  },
  quickDemoButtons: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  demoPill: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  demoPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D4D4D8',
  },
});
