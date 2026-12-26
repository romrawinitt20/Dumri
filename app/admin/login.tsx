import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Stop, Rect } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { showAlert } from '../../src/utils/alert';
import {
  AdminManagementService,
  getAdminSubRoleLabel,
} from '../../src/services/adminManagementService';
import { formatAdminAreaScope } from '../../src/constants/thaiGeography';
import { TabIcon } from '../../src/components/TabIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import type { AdminAccountRecord } from '../../src/types/database.types';
import { isRoleAllowedInCurrentApp, isSingleRoleApp } from '../../src/config/appVariant';
import { formatAuthErrorMessage } from '../../src/utils/authCopy';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import { checkAndApplyUpdateBeforeLogin } from '../../src/utils/otaUpdateHelper';

const ADMIN_LOGIN_ICONS = {
  mail: require('../../assets/images/icons/login-icon-mail.png'),
  phone: require('../../assets/images/icons/login-icon-phone.png'),
  eye: require('../../assets/images/icons/login-icon-eye.png'),
  eyeOff: require('../../assets/images/icons/login-icon-eye-off.png'),
} as const;

export default function AdminLoginScreen() {
  const router = useRouter();
  const { signInWithCredentials } = useAuth();

  // Login method: email or phone
  const [loginMethod, setLoginMethod] = useState<'email' | 'phone'>('email');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [otaStatusText, setOtaStatusText] = useState<string | null>(null);

  useEffect(() => {
    if (!isRoleAllowedInCurrentApp('admin')) {
      router.replace('/(auth)/login');
      return;
    }
    if (Platform.OS === 'web') return;

    let cancelled = false;
    setOtaStatusText('กำลังตรวจสอบอัปเดต DUMRI BACK เวอร์ชันล่าสุด...');
    void checkAndApplyUpdateBeforeLogin(6000)
      .then((res) => {
        if (!cancelled && res.updated) {
          setOtaStatusText('กำลังติดตั้งอัปเดตเวอร์ชันล่าสุด...');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setOtaStatusText(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!isRoleAllowedInCurrentApp('admin')) {
    return null;
  }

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
        'กรุณากรอกรหัสผ่านผู้ดูแลระบบเพื่อเข้าสู่ระบบ'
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

      const resolvedAccess =
        AdminManagementService.getCachedResolvedAdmin(authedProfile.id) ||
        (await AdminManagementService.resolveAdminByUserProfile(authedProfile));
      if (!resolvedAccess || !resolvedAccess.is_active) {
        showAlert('ข้อผิดพลาด', 'บัญชีนี้ถูกระงับสิทธิ์หรือยังไม่ได้รับอนุญาตให้เข้าใช้งาน DUMRI BACK');
        return;
      }

      router.replace(getDefaultAdminRoute(resolvedAccess) as any);
    } catch (err: any) {
      showAlert(
        'เข้าสู่ระบบไม่สำเร็จ',
        formatAuthErrorMessage(err?.message || 'อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง', {
          expectedRole: 'admin',
          isSingleRoleApp: true,
        })
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Subtle Warm Gold Top Backdrop matching main login screen */}
      <View style={styles.topGradientBackdrop} pointerEvents="none">
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="adminWarmGoldTop" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#FEF3C7" stopOpacity="1" />
              <Stop offset="0.58" stopColor="#FFFBEB" stopOpacity="1" />
              <Stop offset="1" stopColor="#F8FAFC" stopOpacity="1" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#adminWarmGoldTop)" />
        </Svg>
      </View>

      {/* Top Navbar */}
      <View style={styles.navbar}>
        <DumriHeaderLogo
          pageTitle={isSingleRoleApp ? 'DUMRI BACK' : 'ระบบผู้ดูแลระบบ'}
          pageSubtitle="Admin & Investor Portal"
          onPress={isSingleRoleApp ? undefined : () => router.replace('/(customer)')}
        />

        {!isSingleRoleApp && (
          <TouchableOpacity
            onPress={() => router.replace('/(auth)/login')}
            style={styles.switchAppBtn}
            activeOpacity={0.7}
          >
            <Text style={styles.switchAppText}>← เข้าสู่ระบบทั่วไป</Text>
          </TouchableOpacity>
        )}
      </View>

      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            {otaStatusText ? (
              <View style={styles.otaBanner}>
                <ActivityIndicator size="small" color="#B45309" />
                <Text style={styles.otaBannerText}>{otaStatusText}</Text>
              </View>
            ) : null}

            {/* Header Title */}
            <View style={styles.headerTitleBox}>
              <Text style={styles.title}>ระบบจัดการส่วนกลาง (Admin Portal)</Text>
              <Text style={styles.subtitle}>
                เข้าสู่ระบบตามตำแหน่งและพื้นที่ดูแล (บัญชีผู้ดูแลระบบสร้างโดย Super Admin เท่านั้น ไม่สามารถสมัครเองได้)
              </Text>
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
                  <Image
                    source={ADMIN_LOGIN_ICONS.mail}
                    style={{ width: 18, height: 18 }}
                    resizeMode="contain"
                    fadeDuration={0}
                  />
                  <Text style={[styles.methodTabText, loginMethod === 'email' && styles.methodTabTextActive]}>
                    ใช้อีเมล
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.methodTab, loginMethod === 'phone' && styles.methodTabActive]}
                  onPress={() => setLoginMethod('phone')}
                  activeOpacity={0.8}
                >
                  <Image
                    source={ADMIN_LOGIN_ICONS.phone}
                    style={{ width: 18, height: 18 }}
                    resizeMode="contain"
                    fadeDuration={0}
                  />
                  <Text style={[styles.methodTabText, loginMethod === 'phone' && styles.methodTabTextActive]}>
                    ใช้เบอร์โทร
                  </Text>
                </TouchableOpacity>
              </View>

              {loginMethod === 'email' ? (
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>อีเมลผู้ดูแลระบบ</Text>
                  <View style={styles.inputWrap}>
                    <TextInput
                      style={styles.inputInner}
                      placeholder="กรอกอีเมลผู้ดูแลระบบของคุณ"
                      placeholderTextColor="#94A3B8"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      value={loginEmail}
                      onChangeText={setLoginEmail}
                      editable={!loading}
                    />
                    {loginEmail.length > 0 && !loading && (
                      <TouchableOpacity
                        onPress={() => setLoginEmail('')}
                        style={styles.clearBtn}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.clearBtnText}>✕</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              ) : (
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>เบอร์โทรศัพท์ผู้ดูแลระบบ</Text>
                  <View style={styles.inputWrap}>
                    <TextInput
                      style={styles.inputInner}
                      placeholder="กรอกเบอร์โทรศัพท์ 10 หลัก"
                      placeholderTextColor="#94A3B8"
                      keyboardType="phone-pad"
                      maxLength={10}
                      value={loginPhone}
                      onChangeText={setLoginPhone}
                      editable={!loading}
                    />
                    {loginPhone.length > 0 && !loading && (
                      <TouchableOpacity
                        onPress={() => setLoginPhone('')}
                        style={styles.clearBtn}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.clearBtnText}>✕</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}

              <View style={styles.inputGroup}>
                <Text style={styles.label}>รหัสผ่าน</Text>
                <View style={styles.inputWrap}>
                  <TextInput
                    style={styles.inputInner}
                    placeholder="กรอกรหัสผ่านผู้ดูแลระบบ"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showPassword}
                    value={loginPassword}
                    onChangeText={setLoginPassword}
                    editable={!loading}
                  />
                  {loginPassword.length > 0 && !loading && (
                    <TouchableOpacity
                      onPress={() => setLoginPassword('')}
                      style={styles.clearBtn}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.clearBtnText}>✕</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={() => setShowPassword(!showPassword)}
                    style={styles.eyeBtn}
                    activeOpacity={0.7}
                    accessibilityLabel={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  >
                    <Image
                      source={showPassword ? ADMIN_LOGIN_ICONS.eye : ADMIN_LOGIN_ICONS.eyeOff}
                      style={styles.eyeIconImg}
                      resizeMode="contain"
                      fadeDuration={0}
                    />
                  </TouchableOpacity>
                </View>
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
            {!isSingleRoleApp && (
              <View style={styles.backLinksRow}>
                <TouchableOpacity
                  onPress={() => router.replace('/(customer)')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.backLinkText}>หน้าลูกค้า</Text>
                </TouchableOpacity>
                <Text style={{ color: '#CBD5E1' }}>•</Text>
                <TouchableOpacity
                  onPress={() => router.replace('/(merchant)')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.backLinkText}>หน้าร้านค้า</Text>
                </TouchableOpacity>
                <Text style={{ color: '#CBD5E1' }}>•</Text>
                <TouchableOpacity
                  onPress={() => router.replace('/(rider)')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.backLinkText}>หน้าไรเดอร์</Text>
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
    backgroundColor: '#F8FAFC',
  },
  topGradientBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 300,
  },
  navbar: {
    height: 60,
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderBottomWidth: 1,
    borderBottomColor: '#FDE68A',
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
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1,
  },
  adminBadge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginLeft: 4,
  },
  adminBadgeText: {
    color: '#854D0E',
    fontSize: 11,
    fontWeight: '800',
  },
  switchAppBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  switchAppText: {
    color: '#334155',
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
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#FEF3C7',
    padding: 24,
    shadowColor: '#0B192C',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 6,
  },
  headerTitleBox: {
    marginBottom: 20,
  },
  title: {
    fontSize: 24,
    fontWeight: '900',
    color: '#0F172A',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 14,
    color: '#64748B',
    lineHeight: 20,
  },
  testCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#FACC15',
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
    color: '#854D0E',
    fontSize: 17,
    fontWeight: '900',
  },
  testSubtitle: {
    color: '#475569',
    fontSize: 13,
    marginTop: 2,
  },
  roleSwitcherCol: {
    gap: 8,
    marginBottom: 14,
  },
  rolePresetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  rolePresetPillActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  rolePresetTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  rolePresetScope: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  rolePresetSelect: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  credentialsGrid: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: '#FDE68A',
    marginBottom: 14,
  },
  credRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  credLabel: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
  credValue: {
    color: '#0F172A',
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
    backgroundColor: '#E2E8F0',
  },
  dividerText: {
    color: '#64748B',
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
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  methodTabActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  methodTabText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '700',
  },
  methodTabTextActive: {
    color: '#854D0E',
  },
  inputGroup: {
    gap: 6,
  },
  label: {
    color: '#334155',
    fontSize: 14,
    fontWeight: '700',
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  inputInner: {
    flex: 1,
    paddingVertical: 12,
    color: '#0F172A',
    fontSize: 15,
  },
  clearBtn: {
    padding: 6,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
    marginLeft: 6,
  },
  clearBtnText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '800',
  },
  eyeBtn: {
    padding: 6,
    marginLeft: 6,
  },
  eyeIconImg: {
    width: 20,
    height: 20,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#0F172A',
    fontSize: 15,
  },
  submitButton: {
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#EAB308',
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
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  backLinksRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    marginTop: 24,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  backLinkText: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '600',
  },
  otaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 14,
  },
  otaBannerText: {
    color: '#854D0E',
    fontSize: 12,
    fontWeight: '700',
  },
});
