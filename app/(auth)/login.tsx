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
import { useUserLocation } from '../../src/utils/userLocation';
import { showAlert } from '../../src/utils/alert';
import type { AppRole } from '../../src/types/database.types';

export default function LoginScreen({ initialMode }: { initialMode?: 'login' | 'register' } = {}) {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: 'login' | 'register'; phone?: string; role?: string }>();
  const [mode, setMode] = useState<'login' | 'register'>(
    initialMode || (params.mode === 'register' ? 'register' : 'login')
  );

  // Shared selected role for both login and register
  const [selectedRole, setSelectedRole] = useState<'customer' | 'merchant' | 'rider' | 'admin'>(
    (params.role as any) === 'admin' ? 'admin' : 'customer'
  );

  // Login method: email or phone
  const [loginMethod, setLoginMethod] = useState<'email' | 'phone'>('email');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register form state (strictly 4 fields)
  const [fullName, setFullName] = useState('');
  const [regPhone, setRegPhone] = useState(params.phone || '');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const { signInWithCredentials, registerCustomUser } = useAuth();
  const { locationName, refreshLocation } = useUserLocation();

  const handleAutofill = (role: 'customer' | 'merchant' | 'rider' | 'admin') => {
    if (role === 'customer') {
      if (loginMethod === 'email') setLoginEmail('test.customer@dumri.app');
      else setLoginPhone('0812345678');
      setLoginPassword('Dumri#Test2026xQ');
    } else if (role === 'merchant') {
      if (loginMethod === 'email') setLoginEmail('test.merchant@dumri.app');
      else setLoginPhone('0898765432');
      setLoginPassword('Dumri#Test2026xQ');
    } else if (role === 'rider') {
      if (loginMethod === 'email') setLoginEmail('test.rider@dumri.app');
      else setLoginPhone('0855555555');
      setLoginPassword('Dumri#Test2026xQ');
    } else if (role === 'admin') {
      if (loginMethod === 'email') setLoginEmail('test.admin@dumri.app');
      else setLoginPhone('0800000000');
      setLoginPassword('Dumri#Test2026xQ');
    }
  };

  const handleLogin = async () => {
    const identifier = loginMethod === 'email' ? loginEmail.trim() : loginPhone.trim();
    if (!identifier) {
      showAlert(
        'กรุณาระบุข้อมูล',
        loginMethod === 'email' ? 'กรุณาระบุอีเมลเพื่อเข้าสู่ระบบ' : 'กรุณาระบุเบอร์โทรศัพท์เพื่อเข้าสู่ระบบ'
      );
      return;
    }
    if (!loginPassword.trim()) {
      showAlert(
        'กรุณาระบุรหัสผ่าน',
        'กรุณากรอกรหัสผ่านเพื่อเข้าสู่ระบบ (รหัสผ่านสำหรับทดสอบคือ: Dumri#Test2026xQ)'
      );
      return;
    }

    setLoading(true);
    try {
      const authedProfile = await signInWithCredentials({
        identifier,
        password: loginPassword.trim(),
        roleHint: selectedRole,
      });

      if (authedProfile.role === 'merchant') {
        router.replace('/(merchant)');
      } else if (authedProfile.role === 'rider') {
        router.replace('/(rider)');
      } else if (authedProfile.role === 'admin') {
        router.replace('/(admin)');
      } else {
        router.replace('/(customer)');
      }
    } catch (err: any) {
      showAlert('เข้าสู่ระบบไม่สำเร็จ', err.message || 'อีเมล/เบอร์โทร หรือรหัสผ่านไม่ถูกต้อง');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async () => {
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }

    const cleanPhone = regPhone.trim().replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์มือถือ 10 หลัก เช่น 08xxxxxxxx');
      return;
    }

    setLoading(true);
    try {
      const newProf = await registerCustomUser({
        fullName: fullName.trim(),
        phone: cleanPhone,
        role: selectedRole,
        email: regEmail.trim() || undefined,
        shopName: selectedRole === 'merchant' ? fullName.trim() : undefined,
      });

      showAlert(
        '🎉 สมัครสมาชิกสำเร็จ!',
        `ยินดีต้อนรับคุณ ${newProf.full_name} เข้าสู่ระบบ Dumri ในบทบาท ${
          selectedRole === 'customer' ? 'ลูกค้า' : selectedRole === 'merchant' ? 'ร้านค้า' : 'ไรเดอร์'
        }!`,
        [
          {
            text: 'เริ่มต้นใช้งานทันที →',
            onPress: () => {
              if (selectedRole === 'merchant') {
                router.replace('/(merchant)');
              } else if (selectedRole === 'rider') {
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

        {/* Right: Location & Auth Link (No history button in auth screen) */}
        <View style={styles.navRight}>
          <TouchableOpacity
            style={styles.navLocation}
            onPress={refreshLocation}
            activeOpacity={0.7}
          >
            <Text style={styles.navLocationPin}>📍</Text>
            <Text style={styles.navLocationText}>{locationName}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setMode(mode === 'login' ? 'register' : 'login')}
            activeOpacity={0.7}
          >
            <Text style={styles.navAuthLink}>
              {mode === 'login' ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ'}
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
            {/* Title */}
            <Text style={styles.title}>
              {mode === 'login' ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก'}
            </Text>

            {/* Role Selection Tabs for both Login and Register */}
            <View style={styles.roleTabsRow}>
              <TouchableOpacity
                style={[styles.roleTab, selectedRole === 'customer' && styles.roleTabActive]}
                onPress={() => setSelectedRole('customer')}
                activeOpacity={0.8}
              >
                <Text style={[styles.roleTabText, selectedRole === 'customer' && styles.roleTabTextActive]}>
                  🍽️ ลูกค้า
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.roleTab, selectedRole === 'merchant' && styles.roleTabActive]}
                onPress={() => setSelectedRole('merchant')}
                activeOpacity={0.8}
              >
                <Text style={[styles.roleTabText, selectedRole === 'merchant' && styles.roleTabTextActive]}>
                  🏪 ร้านค้า
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.roleTab, selectedRole === 'rider' && styles.roleTabActive]}
                onPress={() => setSelectedRole('rider')}
                activeOpacity={0.8}
              >
                <Text style={[styles.roleTabText, selectedRole === 'rider' && styles.roleTabTextActive]}>
                  🛵 ไรเดอร์
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.roleTab, selectedRole === 'admin' && styles.roleTabActive]}
                onPress={() => setSelectedRole('admin')}
                activeOpacity={0.8}
              >
                <Text style={[styles.roleTabText, selectedRole === 'admin' && styles.roleTabTextActive]}>
                  🛡️ แอดมิน
                </Text>
              </TouchableOpacity>
            </View>

            {mode === 'login' ? (
              /* ==================== LOGIN VIEW ==================== */
              <View style={styles.formSection}>
                {/* Login Method Switcher: Email vs Phone */}
                <View style={styles.loginMethodSwitcher}>
                  <TouchableOpacity
                    style={[styles.methodTab, loginMethod === 'email' && styles.methodTabActive]}
                    onPress={() => setLoginMethod('email')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.methodTabText, loginMethod === 'email' && styles.methodTabTextActive]}>
                      ✉️ ใช้อีเมล
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.methodTab, loginMethod === 'phone' && styles.methodTabActive]}
                    onPress={() => setLoginMethod('phone')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.methodTabText, loginMethod === 'phone' && styles.methodTabTextActive]}>
                      📱 ใช้เบอร์โทร
                    </Text>
                  </TouchableOpacity>
                </View>

                {loginMethod === 'email' ? (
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
                ) : (
                  <View style={styles.inputGroup}>
                    <Text style={styles.label}>เบอร์โทรศัพท์</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="08xxxxxxxx"
                      placeholderTextColor="#52525B"
                      keyboardType="phone-pad"
                      maxLength={10}
                      value={loginPhone}
                      onChangeText={setLoginPhone}
                      editable={!loading}
                    />
                  </View>
                )}

                <View style={styles.inputGroup}>
                  <Text style={styles.label}>รหัสผ่าน</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="กรอกรหัสผ่าน (Dumri#Test2026xQ)"
                    placeholderTextColor="#52525B"
                    secureTextEntry
                    value={loginPassword}
                    onChangeText={setLoginPassword}
                    editable={!loading}
                  />
                </View>

                {/* 1-Tap Autofill Helper for Testing */}
                <TouchableOpacity
                  style={styles.autofillBtn}
                  onPress={() => handleAutofill(selectedRole)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.autofillText}>
                    ✨ เติมบัญชี {selectedRole === 'customer' ? 'ลูกค้า' : selectedRole === 'merchant' ? 'ร้านค้า' : selectedRole === 'rider' ? 'ไรเดอร์' : 'แอดมิน (test.admin@dumri.app)'} อัตโนมัติ
                  </Text>
                </TouchableOpacity>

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

                {/* Direct Admin Portal Entrance */}
                <TouchableOpacity
                  style={styles.adminEntranceBtn}
                  onPress={() => router.push('/admin/login')}
                  activeOpacity={0.8}
                >
                  <Text style={styles.adminEntranceText}>
                    🛡️ เข้าสู่ระบบผู้ดูแลระบบ (Admin Portal /admin/login) →
                  </Text>
                </TouchableOpacity>

                {/* Merchant Dedicated Register Link when merchant is selected */}
                {selectedRole === 'merchant' && (
                  <TouchableOpacity
                    style={styles.merchantDedicatedCard}
                    onPress={() => router.push('/(auth)/merchant-register')}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.merchantDedicatedTitle}>🏪 ต้องการเปิดร้านอาหารกับ <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text>?</Text>
                    <Text style={styles.merchantDedicatedSub}>
                      สัญญา GP แบบขั้นบันได (5% / 7% / 10%) • ยอดสุทธิโอนตามยอดถอนจริง
                    </Text>
                    <Text style={{ color: '#FACC15', fontWeight: '800', marginTop: 6, fontSize: 13 }}>
                      สมัครเปิดร้านค้าใหม่ & ดูสัญญา GP ที่นี่ →
                    </Text>
                  </TouchableOpacity>
                )}

                {/* Rider Dedicated Register Link when rider is selected */}
                {selectedRole === 'rider' && (
                  <TouchableOpacity
                    style={styles.riderDedicatedCard}
                    onPress={() => router.push('/(auth)/rider-register')}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.riderDedicatedTitle}>🛵 ต้องการเป็นไรเดอร์ส่งอาหารกับ <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text>?</Text>
                    <Text style={styles.riderDedicatedSub}>
                      รับค่าส่ง 100% เต็มจำนวน ไม่หัก GP • โบนัสทุก 2 เที่ยว • เบิกถอนเงิน On-Demand รายวัน
                    </Text>
                    <Text style={{ color: '#FB923C', fontWeight: '800', marginTop: 6, fontSize: 13 }}>
                      สมัครเป็นไรเดอร์พาร์ทเนอร์ & ดูสัญญาไรเดอร์ที่นี่ →
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              /* ==================== REGISTER VIEW ==================== */
              <View style={styles.formSection}>
                {selectedRole === 'merchant' && (
                  <View style={styles.merchantDedicatedCard}>
                    <Text style={styles.merchantDedicatedTitle}>🏪 ต้องการเปิดร้านอาหารกับ <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text>?</Text>
                    <Text style={styles.merchantDedicatedSub}>
                      สมัครเป็นร้านค้าพาร์ทเนอร์ พร้อมระบบคิด GP แบบขั้นบันได (5% / 7% / 10%) ระบุที่ตั้งร้าน และบัญชีรับเงินโอน
                    </Text>
                    <TouchableOpacity
                      style={styles.merchantDedicatedBtn}
                      onPress={() => router.push('/(auth)/merchant-register')}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.merchantDedicatedBtnText}>
                        📝 กรอกใบสมัครเปิดร้านค้า & ดูสัญญา GP →
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {selectedRole === 'rider' && (
                  <View style={styles.riderDedicatedCard}>
                    <Text style={styles.riderDedicatedTitle}>🛵 ต้องการเป็นไรเดอร์ส่งอาหารกับ <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text>?</Text>
                    <Text style={styles.riderDedicatedSub}>
                      สมัครเป็นไรเดอร์พาร์ทเนอร์ รับค่าส่ง 100% ไม่หัก GP สะสมโบนัสพิเศษ และเบิกถอนเงิน On-Demand ได้ทุกวัน
                    </Text>
                    <TouchableOpacity
                      style={styles.riderDedicatedBtn}
                      onPress={() => router.push('/(auth)/rider-register')}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.riderDedicatedBtnText}>
                        📝 กรอกใบสมัครไรเดอร์ & ดูสัญญาไรเดอร์ →
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
                {/* 1. ชื่อ-นามสกุล */}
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

                {/* 2. เบอร์โทร */}
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>เบอร์โทร</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="08xxxxxxxx"
                    placeholderTextColor="#52525B"
                    keyboardType="phone-pad"
                    maxLength={10}
                    value={regPhone}
                    onChangeText={setRegPhone}
                    editable={!loading}
                  />
                </View>

                {/* 3. อีเมล */}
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

                {/* 4. รหัสผ่าน */}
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
    color: '#FACC15',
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
    marginBottom: 20,
  },

  /* Role Selection Tabs for both Login and Register */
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
    borderWidth: 1,
    borderColor: '#27272A',
  },
  roleTabActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  roleTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#A1A1AA',
  },
  roleTabTextActive: {
    color: '#000000',
    fontWeight: '800',
  },

  /* Login Method Switcher (Email vs Phone) */
  loginMethodSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#141416',
    borderRadius: 8,
    padding: 3,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: '#242428',
  },
  methodTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },
  methodTabActive: {
    backgroundColor: '#27272A',
  },
  methodTabText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#71717A',
  },
  methodTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },

  /* Input Fields */
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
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

  /* Submit Button */
  autofillBtn: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  autofillText: {
    fontSize: 12,
    color: '#FACC15',
    fontWeight: '600',
  },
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
    fontWeight: '800',
  },

  /* Switch Mode Link */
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
  adminEntranceBtn: {
    marginTop: 18,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#16130B',
    borderWidth: 1,
    borderColor: '#854D0E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminEntranceText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  merchantDedicatedCard: {
    backgroundColor: '#16130B',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 12,
    padding: 14,
    marginTop: 16,
    marginBottom: 8,
  },
  merchantDedicatedTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  merchantDedicatedSub: {
    fontSize: 12,
    color: '#A1A1AA',
    lineHeight: 18,
    marginBottom: 8,
  },
  merchantDedicatedBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  merchantDedicatedBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  riderDedicatedCard: {
    backgroundColor: '#1C120A',
    borderWidth: 1.5,
    borderColor: '#FB923C',
    borderRadius: 12,
    padding: 14,
    marginTop: 16,
    marginBottom: 8,
  },
  riderDedicatedTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  riderDedicatedSub: {
    fontSize: 12,
    color: '#A1A1AA',
    lineHeight: 18,
    marginBottom: 8,
  },
  riderDedicatedBtn: {
    backgroundColor: '#FB923C',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  riderDedicatedBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
});
