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

export default function AdminLoginScreen() {
  const router = useRouter();
  const { signInWithCredentials } = useAuth();

  // Login method: email or phone
  const [loginMethod, setLoginMethod] = useState<'email' | 'phone'>('email');
  const [loginEmail, setLoginEmail] = useState('test.admin@dumri.app');
  const [loginPhone, setLoginPhone] = useState('0800000000');
  const [loginPassword, setLoginPassword] = useState('Dumri#Test2026xQ');
  const [loading, setLoading] = useState(false);

  // Quick 1-click test login
  const handleQuickTestLogin = async () => {
    setLoading(true);
    try {
      const authedProfile = await signInWithCredentials({
        identifier: 'test.admin@dumri.app',
        password: 'Dumri#Test2026xQ',
        roleHint: 'admin',
      });

      showAlert(
        '⚡ เข้าสู่ระบบแอดมินสำเร็จ',
        `ยินดีต้อนรับ ${authedProfile.full_name} เข้าสู่ระบบจัดการส่วนกลาง Dumri Admin Portal`,
        [
          {
            text: 'ไปยังแดชบอร์ด →',
            onPress: () => router.replace('/(admin)'),
          },
        ]
      );
    } catch (err: any) {
      showAlert('เข้าสู่ระบบไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการเข้าสู่ระบบ');
    } finally {
      setLoading(false);
    }
  };

  const handleCustomLogin = async () => {
    const identifier = loginMethod === 'email' ? loginEmail.trim() : loginPhone.trim();
    if (!identifier) {
      showAlert(
        'กรุณาระบุข้อมูล',
        loginMethod === 'email' ? 'กรุณาระบุอีเมลผู้ดูแลระบบ' : 'กรุณาระบุเบอร์โทรศัพท์ผู้ดูแลระบบ'
      );
      return;
    }
    if (!loginPassword.trim()) {
      showAlert(
        'กรุณาระบุรหัสผ่าน',
        'กรุณากรอกรหัสผ่านเพื่อเข้าสู่ระบบ (รหัสผ่านทดสอบคือ: Dumri#Test2026xQ)'
      );
      return;
    }

    setLoading(true);
    try {
      const authedProfile = await signInWithCredentials({
        identifier,
        password: loginPassword.trim(),
        roleHint: 'admin',
      });

      if (authedProfile.role !== 'admin') {
        showAlert('ข้อผิดพลาด', 'บัญชีนี้ไม่มีสิทธิ์ระดับผู้ดูแลระบบ (Admin)');
        return;
      }

      router.replace('/(admin)');
    } catch (err: any) {
      showAlert('เข้าสู่ระบบไม่สำเร็จ', err.message || 'อีเมล/เบอร์โทร หรือรหัสผ่านไม่ถูกต้อง');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Navbar */}
      <View style={styles.navbar}>
        <TouchableOpacity
          style={styles.navBrand}
          onPress={() => router.replace('/(customer)')}
          activeOpacity={0.8}
        >
          <View style={styles.navLogoSquare}>
            <Text style={styles.navLogoText}>D</Text>
          </View>
          <Text style={styles.navBrandName}>DUM—RI</Text>
          <View style={styles.adminBadge}>
            <Text style={styles.adminBadgeText}>🛡️ ADMIN PORTAL</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.replace('/(auth)/login')}
          style={styles.switchAppBtn}
          activeOpacity={0.7}
        >
          <Text style={styles.switchAppText}>← เข้าสู่ระบบทั่วไป</Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            {/* Header Title */}
            <View style={styles.headerTitleBox}>
              <Text style={styles.title}>ระบบจัดการส่วนกลาง</Text>
              <Text style={styles.subtitle}>
                เข้าสู่ระบบผู้ดูแลระบบ (Admin) สำหรับตรวจสอบคำสั่งซื้อ อนุมัติร้านค้า/ไรเดอร์ และดูบัญชีภาษี 7%
              </Text>
            </View>

            {/* Test Credentials Feature Card */}
            <View style={styles.testCard}>
              <View style={styles.testHeaderRow}>
                <Text style={styles.testIcon}>⚡</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.testTitle}>ข้อมูลทดสอบระบบผู้ดูแลระบบ</Text>
                  <Text style={styles.testSubtitle}>
                    ระบบเตรียมบัญชี Admin สำหรับทดสอบให้เรียบร้อยแล้ว
                  </Text>
                </View>
              </View>

              <View style={styles.credentialsGrid}>
                <View style={styles.credRow}>
                  <Text style={styles.credLabel}>อีเมลทดสอบ:</Text>
                  <Text style={styles.credValue}>test.admin@dumri.app</Text>
                </View>
                <View style={styles.credRow}>
                  <Text style={styles.credLabel}>เบอร์โทรศัพท์:</Text>
                  <Text style={styles.credValue}>0800000000</Text>
                </View>
                <View style={styles.credRow}>
                  <Text style={styles.credLabel}>รหัสผ่านทดสอบ:</Text>
                  <Text style={styles.credValue}>Dumri#Test2026xQ</Text>
                </View>
                <View style={styles.credRow}>
                  <Text style={styles.credLabel}>ระดับสิทธิ์:</Text>
                  <Text style={[styles.credValue, { color: '#FACC15' }]}>Super Admin (เข้าถึงทุกเมนู)</Text>
                </View>
              </View>

              {/* Big 1-Click Test Login Action */}
              <TouchableOpacity
                style={styles.quickLoginButton}
                onPress={handleQuickTestLogin}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.quickLoginButtonText}>
                    ⚡ นำข้อมูลทดสอบเข้าสู่ระบบทันที (1-Click Login) →
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>หรือเข้าสู่ระบบด้วยตนเอง</Text>
              <View style={styles.dividerLine} />
            </View>

            {/* Form Section */}
            <View style={styles.formSection}>
              {/* Login Method Switcher */}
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
                  <Text style={styles.label}>อีเมลผู้ดูแลระบบ</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="test.admin@dumri.app"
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
                  <Text style={styles.label}>เบอร์โทรศัพท์ผู้ดูแลระบบ</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="0800000000"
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
                  placeholder="Dumri#Test2026xQ"
                  placeholderTextColor="#52525B"
                  secureTextEntry
                  value={loginPassword}
                  onChangeText={setLoginPassword}
                  editable={!loading}
                />
              </View>

              <TouchableOpacity
                style={[styles.submitButton, loading && styles.submitButtonDisabled]}
                onPress={handleCustomLogin}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.submitButtonText}>เข้าสู่ระบบผู้ดูแลระบบ</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Back options */}
            <View style={styles.backLinksRow}>
              <TouchableOpacity
                onPress={() => router.replace('/(customer)')}
                activeOpacity={0.7}
              >
                <Text style={styles.backLinkText}>🍽️ หน้าลูกค้า</Text>
              </TouchableOpacity>
              <Text style={{ color: '#3F3F46' }}>•</Text>
              <TouchableOpacity
                onPress={() => router.replace('/(merchant)')}
                activeOpacity={0.7}
              >
                <Text style={styles.backLinkText}>🏪 หน้าร้านค้า</Text>
              </TouchableOpacity>
              <Text style={{ color: '#3F3F46' }}>•</Text>
              <TouchableOpacity
                onPress={() => router.replace('/(rider)')}
                activeOpacity={0.7}
              >
                <Text style={styles.backLinkText}>🛵 หน้าไรเดอร์</Text>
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
  navbar: {
    height: 60,
    backgroundColor: '#0A0A0C',
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F24',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  navBrand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  navLogoSquare: {
    width: 32,
    height: 32,
    backgroundColor: '#FACC15',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navLogoText: {
    color: '#000000',
    fontSize: 18,
    fontWeight: '900',
  },
  navBrandName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1,
  },
  adminBadge: {
    backgroundColor: '#1E1B10',
    borderWidth: 1,
    borderColor: '#854D0E',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginLeft: 4,
  },
  adminBadgeText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  switchAppBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  switchAppText: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
    paddingVertical: 32,
  },
  card: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: '#101014',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#222228',
    padding: 24,
  },
  headerTitleBox: {
    marginBottom: 20,
  },
  title: {
    fontSize: 24,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 14,
    color: '#A1A1AA',
    lineHeight: 20,
  },
  testCard: {
    backgroundColor: '#18150B',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#EAB308',
    padding: 18,
    marginBottom: 22,
  },
  testHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  testIcon: {
    fontSize: 28,
  },
  testTitle: {
    color: '#FACC15',
    fontSize: 17,
    fontWeight: '900',
  },
  testSubtitle: {
    color: '#D4D4D8',
    fontSize: 13,
    marginTop: 2,
  },
  credentialsGrid: {
    backgroundColor: '#0F0D06',
    borderRadius: 10,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: '#2E2207',
    marginBottom: 14,
  },
  credRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  credLabel: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '600',
  },
  credValue: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  quickLoginButton: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickLoginButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 20,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#27272A',
  },
  dividerText: {
    color: '#71717A',
    fontSize: 12,
    fontWeight: '600',
  },
  formSection: {
    gap: 14,
  },
  loginMethodSwitcher: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
  },
  methodTab: {
    flex: 1,
    backgroundColor: '#18181B',
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  methodTabActive: {
    backgroundColor: '#27272A',
    borderColor: '#FACC15',
  },
  methodTabText: {
    color: '#71717A',
    fontSize: 13,
    fontWeight: '700',
  },
  methodTabTextActive: {
    color: '#FACC15',
  },
  inputGroup: {
    gap: 6,
  },
  label: {
    color: '#D4D4D8',
    fontSize: 14,
    fontWeight: '700',
  },
  input: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#FFFFFF',
    fontSize: 15,
  },
  submitButton: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  backLinksRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    marginTop: 24,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: '#1F1F24',
  },
  backLinkText: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '600',
  },
});
