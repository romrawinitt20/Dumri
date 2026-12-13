import React, { useState, useEffect, useRef } from 'react';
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
import { useRouter, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useAuth, type OAuthProviderKey } from '../../src/context/AuthContext';
import { useUserLocation } from '../../src/utils/userLocation';
import { showAlert } from '../../src/utils/alert';
import { TabIcon } from '../../src/components/TabIcon';
import { DumriLogoWordmark } from '../../src/components/CustomerGrabIcons';
import { DumriPolicyModal, type PolicyTab } from '../../src/components/DumriPolicyModal';
import { LoginRiderParallaxBanner } from '../../src/components/LoginRiderParallaxBanner';
import { makeFontStyle } from '../../src/theme/typography';
import {
  APP_VARIANT,
  APP_VARIANT_META,
  getAppNameForRole,
  getDefaultRoleForCurrentApp,
  isRoleAllowedInCurrentApp,
  isSingleRoleApp,
} from '../../src/config/appVariant';
import { formatAuthErrorMessage, getAccountTypeLabel } from '../../src/utils/authCopy';
import { checkPartnerProfileSubmitted } from '../../src/utils/partnerOnboardingHelper';

/** Crisp cross-platform Thai flag (renders identically on Web, iOS, Android without emoji glitches) */
function ThaiFlagIcon() {
  return (
    <View style={iconStyles.flagBox}>
      <View style={[iconStyles.flagStripe, { flex: 1, backgroundColor: '#DA2128' }]} />
      <View style={[iconStyles.flagStripe, { flex: 1, backgroundColor: '#FFFFFF' }]} />
      <View style={[iconStyles.flagStripe, { flex: 2, backgroundColor: '#241D4F' }]} />
      <View style={[iconStyles.flagStripe, { flex: 1, backgroundColor: '#FFFFFF' }]} />
      <View style={[iconStyles.flagStripe, { flex: 1, backgroundColor: '#DA2128' }]} />
    </View>
  );
}

const STANDARD_LOGIN_ICONS = {
  phone: require('../../assets/images/icons/login-icon-phone.png'),
  facebook: require('../../assets/images/icons/login-icon-facebook.png'),
  google: require('../../assets/images/icons/login-icon-google.png'),
  mail: require('../../assets/images/icons/login-icon-mail.png'),
  search: require('../../assets/images/icons/login-icon-search.png'),
  eye: require('../../assets/images/icons/login-icon-eye.png'),
  eyeOff: require('../../assets/images/icons/login-icon-eye-off.png'),
  arrowLeft: require('../../assets/images/icons/login-icon-arrow-left.png'),
} as const;

function FacebookIcon() {
  return (
    <View style={iconStyles.optionIconSlot}>
      <Image
        source={STANDARD_LOGIN_ICONS.facebook}
        style={iconStyles.optionIcon}
        resizeMode="contain"
        fadeDuration={0}
      />
    </View>
  );
}

function GoogleIcon() {
  return (
    <View style={iconStyles.optionIconSlot}>
      <Image
        source={STANDARD_LOGIN_ICONS.google}
        style={iconStyles.optionIcon}
        resizeMode="contain"
        fadeDuration={0}
      />
    </View>
  );
}

function MailIcon() {
  return (
    <View style={iconStyles.optionIconSlot}>
      <Image
        source={STANDARD_LOGIN_ICONS.mail}
        style={iconStyles.optionIcon}
        resizeMode="contain"
        fadeDuration={0}
      />
    </View>
  );
}

function PhoneSmsIcon() {
  return (
    <View style={iconStyles.optionIconSlot}>
      <Image
        source={STANDARD_LOGIN_ICONS.phone}
        style={iconStyles.optionIcon}
        resizeMode="contain"
        fadeDuration={0}
      />
    </View>
  );
}

function SearchIcon() {
  return (
    <View style={iconStyles.inlineIconSlot}>
      <Image
        source={STANDARD_LOGIN_ICONS.search}
        style={iconStyles.searchIcon}
        resizeMode="contain"
        fadeDuration={0}
      />
    </View>
  );
}

function EyeIcon({ visible }: { visible: boolean }) {
  return (
    <View style={iconStyles.inlineIconSlot}>
      <Image
        source={visible ? STANDARD_LOGIN_ICONS.eye : STANDARD_LOGIN_ICONS.eyeOff}
        style={iconStyles.eyeIcon}
        resizeMode="contain"
        fadeDuration={0}
      />
    </View>
  );
}

function BackArrowIcon() {
  return (
    <Image
      source={STANDARD_LOGIN_ICONS.arrowLeft}
      style={iconStyles.backArrowIcon}
      resizeMode="contain"
      fadeDuration={0}
    />
  );
}

export default function LoginScreen({ initialMode }: { initialMode?: 'login' | 'register' } = {}) {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: 'login' | 'register'; phone?: string; role?: string }>();
  const [mode, setMode] = useState<'login' | 'register'>(
    initialMode || (params.mode === 'register' ? 'register' : 'login')
  );

  // Shared selected role for both login and register (locked to APP_VARIANT on dedicated apps)
  const [selectedRole, setSelectedRole] = useState<'customer' | 'merchant' | 'rider' | 'admin'>(
    isSingleRoleApp
      ? getDefaultRoleForCurrentApp()
      : initialMode === 'register' || params.mode === 'register'
        ? (params.role === 'merchant' ? 'merchant' : params.role === 'rider' ? 'rider' : 'customer')
        : (params.role as any) === 'admin'
          ? 'admin'
          : 'customer'
  );

  // Login method: phone (default) vs email
  const [loginMethod, setLoginMethod] = useState<'phone' | 'email'>('phone');
  const [loginPhone, setLoginPhone] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Register form state (supports 1-tap Google/Facebook, Email+Password, or Phone+Password)
  const [regMethod, setRegMethod] = useState<'email' | 'phone'>('email');
  const [fullName, setFullName] = useState('');
  const [regPhone, setRegPhone] = useState(params.phone || '');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);

  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [oauthLoadingProvider, setOauthLoadingProvider] = useState<OAuthProviderKey | null>(null);
  const [policyModalVisible, setPolicyModalVisible] = useState(false);
  const [policyTab, setPolicyTab] = useState<PolicyTab>('terms');
  const { signInWithCredentials, signInWithOAuthProvider, registerCustomUser, signOut } = useAuth();
  const pendingRegisterPrefillRef = useRef<{ method: 'phone' | 'email'; value: string } | null>(null);
  const effectiveRole = isSingleRoleApp ? getDefaultRoleForCurrentApp() : selectedRole;
  const { locationName, refreshLocation } = useUserLocation({ autoDetect: effectiveRole === 'customer' });

  useEffect(() => {
    if (isSingleRoleApp && APP_VARIANT === 'admin') {
      router.replace('/admin/login');
    }
  }, [router]);

  // เคลียร์ค่าฟอร์มสมัครสมาชิกให้ว่างเสมอเมื่อสลับโหมด ป้องกันเบราว์เซอร์ Autofill ข้อมูลค้าง
  useEffect(() => {
    if (mode === 'register') {
      if (selectedRole === 'admin') {
        setSelectedRole('customer');
      }
      setFullName('');
      setRegEmail('');
      setRegPassword('');
      if (!params.phone) {
        setRegPhone('');
      }
      const pendingPrefill = pendingRegisterPrefillRef.current;
      if (pendingPrefill) {
        pendingRegisterPrefillRef.current = null;
        if (pendingPrefill.value.trim().toLowerCase() !== 'admin@dumri.app') {
          setRegMethod(pendingPrefill.method);
          if (pendingPrefill.method === 'email') {
            setRegEmail(pendingPrefill.value.trim().toLowerCase());
          } else {
            setRegPhone(pendingPrefill.value.trim().replace(/[^0-9]/g, ''));
          }
        }
      }
    }
  }, [mode, selectedRole, params.phone]);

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
        'กรุณากรอกรหัสผ่านเพื่อเข้าสู่ระบบ'
      );
      return;
    }

    setLoading(true);
    try {
      const authedProfile = await signInWithCredentials({
        identifier,
        password: loginPassword.trim(),
        roleHint: effectiveRole,
      });

      if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
        await signOut();
        showAlert(
          'แอปไม่ตรงกับประเภทบัญชี',
          `บัญชีนี้เป็นบัญชีของ ${getAppNameForRole(authedProfile.role)} กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(authedProfile.role)} ครับ`
        );
        return;
      }

      if (
        authedProfile.status === 'suspended' ||
        (['pending', 'rejected', 'needs_revision', 'disqualified'].includes(authedProfile.status) &&
          (authedProfile.role === 'merchant' || authedProfile.role === 'rider'))
      ) {
        router.replace('/pending-approval');
        return;
      }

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
      const cleanedMsg = formatAuthErrorMessage(
        err?.message || 'อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง',
        {
          expectedRole: effectiveRole,
          isSingleRoleApp,
          roleMismatch: err?.code === 'ROLE_MISMATCH',
          availableRoles: Array.isArray(err?.availableRoles) ? err.availableRoles : null,
        }
      );
      if (err?.code === 'ROLE_MISMATCH' && effectiveRole !== 'admin') {
        showAlert(
          `ยังไม่มี${getAccountTypeLabel(effectiveRole)}`,
          cleanedMsg,
          [
            { text: 'ยกเลิก', style: 'cancel' },
            {
              text: 'สมัครสมาชิกใหม่',
              onPress: () => {
                pendingRegisterPrefillRef.current = {
                  method: loginMethod,
                  value: identifier,
                };
                setRegMethod(loginMethod);
                setMode('register');
              },
            },
          ]
        );
      } else {
        showAlert('เข้าสู่ระบบไม่สำเร็จ', cleanedMsg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOAuthLogin = async (provider: OAuthProviderKey) => {
    if (loading || oauthLoadingProvider) return;
    if (effectiveRole === 'admin') {
      showAlert(
        'บัญชีผู้ดูแลระบบ',
        'กรุณาเข้าสู่ระบบผู้ดูแลระบบด้วยอีเมลหรือเบอร์โทรศัพท์และรหัสผ่าน'
      );
      return;
    }
    const providerTitle = provider === 'facebook' ? 'Facebook' : 'Google';
    setOauthLoadingProvider(provider);
    try {
      const authedProfile = await signInWithOAuthProvider(provider, effectiveRole);
      if (authedProfile) {
        if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
          await signOut();
          showAlert(
            'บัญชีไม่ตรงกับแอปนี้',
            `บัญชี Google/โซเชียลนี้ผูกกับแอป ${getAppNameForRole(authedProfile.role)} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(authedProfile.role)} ครับ`
          );
          return;
        }
        if (authedProfile.status === 'suspended') {
          router.replace('/pending-approval');
          return;
        }
        if (
          (authedProfile.role === 'merchant' || authedProfile.role === 'rider') &&
          ['pending', 'rejected', 'needs_revision', 'disqualified'].includes(authedProfile.status)
        ) {
          const submitted = await checkPartnerProfileSubmitted(authedProfile.role, authedProfile.id);
          if (!submitted && authedProfile.status === 'pending') {
            router.replace(
              authedProfile.role === 'merchant'
                ? '/(auth)/merchant-register'
                : '/(auth)/rider-register'
            );
            return;
          }
          router.replace('/pending-approval');
          return;
        }
        if (authedProfile.role === 'merchant') {
          router.replace('/(merchant)');
        } else if (authedProfile.role === 'rider') {
          router.replace('/(rider)');
        } else if (authedProfile.role === 'admin') {
          router.replace('/(admin)');
        } else {
          router.replace('/(customer)');
        }
      }
    } catch (err: any) {
      const cleanedMsg = formatAuthErrorMessage(
        err?.message || `ไม่สามารถเชื่อมต่อกับบัญชี ${providerTitle} ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง`,
        {
          expectedRole: effectiveRole,
          isSingleRoleApp,
        }
      );
      showAlert(`เชื่อมต่อบัญชี ${providerTitle}`, cleanedMsg);
    } finally {
      setOauthLoadingProvider(null);
    }
  };

  const handlePhoneOtpLogin = () => {
    if (loading || oauthLoadingProvider) return;
    const safeRole = effectiveRole === 'admin' ? 'customer' : effectiveRole;
    router.push({
      pathname: '/(auth)/verify-otp',
      params: {
        role: safeRole,
      },
    });
  };

  const handleRegister = async () => {
    if (effectiveRole === 'admin') {
      showAlert(
        'ไม่สามารถสมัครแอดมินด้วยตนเองได้',
        'บัญชีผู้ดูแลระบบต้องถูกสร้างและกำหนดสิทธิ์/พื้นที่ดูแลโดย Super Admin เท่านั้น'
      );
      return;
    }
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }

    const cleanEmail = regEmail.trim().toLowerCase();
    const hasValidEmail =
      cleanEmail.includes('@') && (cleanEmail.split('@')[1] || '').includes('.');
    const cleanPhone = regPhone.trim().replace(/[^0-9]/g, '');

    if (regMethod === 'email') {
      if (!hasValidEmail) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุอีเมลที่ถูกต้อง เช่น name@gmail.com');
        return;
      }
      if (cleanPhone && cleanPhone.length < 9) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'หากระบุเบอร์โทรศัพท์ กรุณากรอกให้ครบ 9-10 หลัก');
        return;
      }
    } else {
      if (!cleanPhone || cleanPhone.length < 9) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลัก เช่น 08xxxxxxxx');
        return;
      }
      if (cleanEmail && !hasValidEmail) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
        return;
      }
    }

    if (!regPassword.trim() || regPassword.trim().length < 6) {
      showAlert('รหัสผ่านไม่ถูกต้อง', 'กรุณากำหนดรหัสผ่านอย่างน้อย 6 ตัวอักษร');
      return;
    }

    setLoading(true);
    try {
      const newProf = await registerCustomUser({
        fullName: fullName.trim(),
        phone: cleanPhone || undefined,
        role: effectiveRole,
        email: cleanEmail || undefined,
        password: regPassword.trim(),
        shopName: effectiveRole === 'merchant' ? fullName.trim() : undefined,
      });

      const isPartnerRole = effectiveRole === 'merchant' || effectiveRole === 'rider';
      showAlert(
        'สมัครสมาชิกสำเร็จ',
        isPartnerRole
          ? `สร้างบัญชีคุณ ${newProf.full_name} เรียบร้อยแล้ว ขั้นตอนต่อไปกรุณากรอกข้อมูล${
              effectiveRole === 'merchant' ? 'ร้านค้าและบัญชีรับเงิน' : 'ใบขับขี่และยานพาหนะ'
            }เพื่อส่งให้ทีมงานอนุมัติครับ`
          : `ยินดีต้อนรับคุณ ${newProf.full_name} เข้าสู่ Dumri Delivery ในฐานะลูกค้า`,
        [
          {
            text: isPartnerRole ? 'กรอกข้อมูลพาร์ทเนอร์ต่อ →' : 'เข้าใช้งานทันที',
            onPress: () => {
              if (effectiveRole === 'merchant') {
                router.replace('/(auth)/merchant-register');
              } else if (effectiveRole === 'rider') {
                router.replace('/(auth)/rider-register');
              } else {
                router.replace('/(customer)');
              }
            },
          },
        ]
      );
    } catch (err: any) {
      const cleanedMsg = formatAuthErrorMessage(
        err?.message || 'ไม่สามารถลงทะเบียนได้',
        {
          expectedRole: effectiveRole,
          isSingleRoleApp,
        }
      );
      showAlert('ไม่สามารถสมัครสมาชิกได้', cleanedMsg);
    } finally {
      setLoading(false);
    }
  };

  const webInputReset = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null;

  if (isSingleRoleApp && APP_VARIANT === 'admin') {
    return null;
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.shell}>
            {/* Subtle top brand & location row */}
            <View style={styles.topBrandRow}>
              <TouchableOpacity
                onPress={() => {
                  if (isRoleAllowedInCurrentApp('customer')) {
                    router.replace('/(customer)');
                  }
                }}
                activeOpacity={isRoleAllowedInCurrentApp('customer') ? 0.8 : 1}
                accessibilityLabel="โลโก้ Dumri"
              >
                <DumriLogoWordmark size={26} />
              </TouchableOpacity>

              {effectiveRole === 'customer' && (
                <View style={styles.topRightRow}>
                  <TouchableOpacity
                    style={styles.locationChip}
                    onPress={() => refreshLocation(true)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.locationChipText} numberOfLines={1}>
                      📍 {locationName}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* Animated DUMRI Rider Cruising Left -> Right over Parallax Thai Town Street */}
            <LoginRiderParallaxBanner />

            {/* Uber-style clean left-aligned heading */}
            <Text style={styles.heading}>
              {mode === 'login'
                ? loginMethod === 'phone'
                  ? 'กรอกหมายเลขโทรศัพท์ของคุณ'
                  : 'กรอกอีเมลของคุณ'
                : 'เริ่มต้นสร้างบัญชีใหม่'}
            </Text>

            {/* Minimalist role pills (only shown in unified dev/web mode; dedicated builds lock to their app role) */}
            {!isSingleRoleApp ? (
              <>
                <View style={styles.roleRow}>
                  {(
                    [
                      { key: 'customer', label: 'ลูกค้า' },
                      { key: 'merchant', label: 'ร้านค้า' },
                      { key: 'rider', label: 'ไรเดอร์' },
                      ...(mode === 'login' ? [{ key: 'admin', label: 'แอดมิน' }] : []),
                    ] as Array<{ key: 'customer' | 'merchant' | 'rider' | 'admin'; label: string }>
                  ).map((item) => {
                    const active = selectedRole === item.key;
                    return (
                      <TouchableOpacity
                        key={item.key}
                        style={[styles.rolePill, active && styles.rolePillActive]}
                        onPress={() => {
                          setSelectedRole(item.key);
                          setLoginPassword('');
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.rolePillText, active && styles.rolePillTextActive]}>
                          {item.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={{ fontSize: 11.5, color: '#64748B', marginBottom: 12, marginTop: -4 }}>
                  1 เบอร์โทรใช้สมัครและเข้าใช้งานได้ทุกประเภทบัญชี (ลูกค้า / ร้านค้า / ไรเดอร์ / ผู้ดูแลระบบ) เลือกประเภทบัญชีที่ต้องการด้านบน
                </Text>
              </>
            ) : APP_VARIANT_META.badgeText ? (
              <View
                style={{
                  alignSelf: 'flex-start',
                  backgroundColor: APP_VARIANT === 'merchant' || APP_VARIANT === 'admin' ? '#0B192C' : '#F1F5F9',
                  borderWidth: 1,
                  borderColor: APP_VARIANT === 'merchant' || APP_VARIANT === 'admin' ? '#0B192C' : '#CBD5E1',
                  paddingHorizontal: 12,
                  paddingVertical: 5,
                  borderRadius: 999,
                  marginBottom: 14,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    letterSpacing: 1.4,
                    color: APP_VARIANT === 'merchant' || APP_VARIANT === 'admin' ? '#FFFFFF' : '#0B192C',
                    ...makeFontStyle('800'),
                  }}
                >
                  DUMRI {APP_VARIANT_META.badgeText}
                </Text>
              </View>
            ) : null}

            {mode === 'login' ? (
              /* ==================== UBER-STYLE LOGIN FLOW ==================== */
              <View style={styles.formBlock}>
                {loginMethod === 'phone' ? (
                  /* Uber 2-piece Phone Row: [ Flag ▾ ]  [ +66 | Mobile number ] */
                  <View style={styles.phoneRow}>
                    <TouchableOpacity
                      style={styles.countryPill}
                      onPress={() => {
                        setLoginMethod('email');
                        setLoginPhone('');
                      }}
                      activeOpacity={0.75}
                      accessibilityLabel="รหัสประเทศ +66 หรือสลับใช้อีเมล"
                    >
                      <ThaiFlagIcon />
                      <Text style={styles.countryChevron}>▾</Text>
                    </TouchableOpacity>

                    <View
                      style={[
                        styles.phoneInputBox,
                        focusedField === 'phone' && styles.inputBoxFocused,
                      ]}
                    >
                      <Text style={styles.prefixText}>+66</Text>
                      <TextInput
                        style={[styles.inlineInput, webInputReset]}
                        placeholder="หมายเลขโทรศัพท์"
                        placeholderTextColor="#71717A"
                        keyboardType="phone-pad"
                        maxLength={10}
                        value={loginPhone}
                        onChangeText={setLoginPhone}
                        onFocus={() => setFocusedField('phone')}
                        onBlur={() => setFocusedField(null)}
                        editable={!loading}
                        autoComplete="off"
                        autoCorrect={false}
                        {...(Platform.OS === 'web'
                          ? ({
                              name: 'dumri_login_phone_clean',
                              id: 'dumri_login_phone_clean',
                              autoComplete: 'off',
                              'data-lpignore': 'true',
                              'data-1p-ignore': 'true',
                            } as any)
                          : {})}
                      />
                      {loginPhone.length > 0 && !loading && (
                        <TouchableOpacity
                          style={styles.clearBtn}
                          onPress={() => setLoginPhone('')}
                          activeOpacity={0.7}
                          accessibilityLabel="ล้างหมายเลขโทรศัพท์"
                        >
                          <TabIcon name="close" size={14} color="#71717A" />
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.singleInputBox,
                      focusedField === 'email' && styles.inputBoxFocused,
                    ]}
                  >
                    <TextInput
                      style={[styles.inlineInput, webInputReset]}
                      placeholder="อีเมล เช่น name@example.com"
                      placeholderTextColor="#71717A"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      value={loginEmail}
                      onChangeText={setLoginEmail}
                      onFocus={() => setFocusedField('email')}
                      onBlur={() => setFocusedField(null)}
                      editable={!loading}
                      autoComplete="off"
                      autoCorrect={false}
                      {...(Platform.OS === 'web'
                        ? ({
                            name: 'dumri_login_email_clean',
                            id: 'dumri_login_email_clean',
                            autoComplete: 'off',
                            'data-lpignore': 'true',
                            'data-1p-ignore': 'true',
                          } as any)
                        : {})}
                    />
                    {loginEmail.length > 0 && !loading && (
                      <TouchableOpacity
                        style={styles.clearBtn}
                        onPress={() => setLoginEmail('')}
                        activeOpacity={0.7}
                        accessibilityLabel="ล้างอีเมล"
                      >
                        <TabIcon name="close" size={14} color="#71717A" />
                      </TouchableOpacity>
                    )}
                  </View>
                )}

                {/* Password field matching Uber clean input geometry */}
                <View
                  style={[
                    styles.singleInputBox,
                    styles.passwordSpacing,
                    focusedField === 'password' && styles.inputBoxFocused,
                  ]}
                >
                  <TextInput
                    style={[styles.inlineInput, webInputReset]}
                    placeholder="รหัสผ่าน"
                    placeholderTextColor="#71717A"
                    secureTextEntry={!showPassword}
                    value={loginPassword}
                    onChangeText={setLoginPassword}
                    onFocus={() => setFocusedField('password')}
                    onBlur={() => setFocusedField(null)}
                    onSubmitEditing={handleLogin}
                    editable={!loading}
                    autoComplete="new-password"
                    autoCorrect={false}
                    {...(Platform.OS === 'web'
                      ? ({
                          name: 'dumri_login_password_clean',
                          id: 'dumri_login_password_clean',
                          autoComplete: 'new-password',
                          'data-lpignore': 'true',
                          'data-1p-ignore': 'true',
                        } as any)
                      : {})}
                  />
                  {loginPassword.length > 0 && !loading && (
                    <TouchableOpacity
                      style={styles.clearBtn}
                      onPress={() => setLoginPassword('')}
                      activeOpacity={0.7}
                      accessibilityLabel="ล้างรหัสผ่าน"
                    >
                      <TabIcon name="close" size={14} color="#71717A" />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.eyeToggleBtn}
                    onPress={() => setShowPassword(!showPassword)}
                    activeOpacity={0.7}
                    accessibilityLabel={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  >
                    <EyeIcon visible={showPassword} />
                  </TouchableOpacity>
                </View>

                {/* Uber Signature Solid Black Full-Width Primary CTA */}
                <TouchableOpacity
                  style={[styles.primaryCta, loading && styles.primaryCtaDisabled]}
                  onPress={handleLogin}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  {loading ? (
                    <ActivityIndicator color="#0B192C" />
                  ) : (
                    <Text style={styles.primaryCtaText}>ดำเนินการต่อ</Text>
                  )}
                </TouchableOpacity>

                {/* First Divider: ────── หรือ ────── */}
                <View style={styles.dividerRow}>
                  <View style={styles.dividerHairline} />
                  <Text style={styles.dividerLabel}>หรือ</Text>
                  <View style={styles.dividerHairline} />
                </View>

                {/* Uber Stacked Light Gray Full-Width Action Buttons: Phone OTP, Facebook, Google + Email/Phone */}
                <View style={styles.stackedActions}>
                  {effectiveRole !== 'admin' && (
                    <>
                      <TouchableOpacity
                        style={[
                          styles.grayActionBtn,
                          (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                        ]}
                        onPress={handlePhoneOtpLogin}
                        disabled={loading || Boolean(oauthLoadingProvider)}
                        activeOpacity={0.75}
                      >
                        <PhoneSmsIcon />
                        <Text style={styles.grayActionText}>ดำเนินการต่อด้วยเบอร์โทร OTP</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.grayActionBtn,
                          (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                        ]}
                        onPress={() => handleOAuthLogin('facebook')}
                        disabled={loading || Boolean(oauthLoadingProvider)}
                        activeOpacity={0.75}
                      >
                        {oauthLoadingProvider === 'facebook' ? (
                          <ActivityIndicator size="small" color="#0B192C" />
                        ) : (
                          <FacebookIcon />
                        )}
                        <Text style={styles.grayActionText}>
                          {oauthLoadingProvider === 'facebook'
                            ? 'กำลังเชื่อมต่อบัญชี Facebook...'
                            : 'ดำเนินการต่อด้วย Facebook'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.grayActionBtn,
                          (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                        ]}
                        onPress={() => handleOAuthLogin('google')}
                        disabled={loading || Boolean(oauthLoadingProvider)}
                        activeOpacity={0.75}
                      >
                        {oauthLoadingProvider === 'google' ? (
                          <ActivityIndicator size="small" color="#0B192C" />
                        ) : (
                          <GoogleIcon />
                        )}
                        <Text style={styles.grayActionText}>
                          {oauthLoadingProvider === 'google'
                            ? 'กำลังเชื่อมต่อบัญชี Google...'
                            : 'ดำเนินการต่อด้วย Google'}
                        </Text>
                      </TouchableOpacity>
                    </>
                  )}

                  <TouchableOpacity
                    style={styles.grayActionBtn}
                    onPress={() => setLoginMethod(loginMethod === 'phone' ? 'email' : 'phone')}
                    disabled={loading || Boolean(oauthLoadingProvider)}
                    activeOpacity={0.75}
                  >
                    {loginMethod === 'phone' ? <MailIcon /> : <PhoneSmsIcon />}
                    <Text style={styles.grayActionText}>
                      {loginMethod === 'phone'
                        ? 'ดำเนินการต่อด้วยอีเมล'
                        : 'ดำเนินการต่อด้วยเบอร์โทรศัพท์'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Second Divider: ────── หรือ ────── */}
                <View style={styles.dividerRow}>
                  <View style={styles.dividerHairline} />
                  <Text style={styles.dividerLabel}>หรือ</Text>
                  <View style={styles.dividerHairline} />
                </View>

                {/* Uber-style Centered Search/Find Account Action */}
                <TouchableOpacity
                  style={styles.findAccountBtn}
                  onPress={() => router.push('/(auth)/forgot-password')}
                  activeOpacity={0.7}
                >
                  <SearchIcon />
                  <Text style={styles.findAccountText}>ค้นหาบัญชีของฉัน / ลืมรหัสผ่าน</Text>
                </TouchableOpacity>

                {/* Switch to Register Mode */}
                {effectiveRole !== 'admin' && (
                  <TouchableOpacity
                    style={styles.secondaryLinkRow}
                    onPress={() => {
                      if (selectedRole === 'admin') setSelectedRole('customer');
                      setMode('register');
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.secondaryLinkMuted}>
                      ยังไม่มีบัญชี Dumri?{' '}
                      <Text style={styles.secondaryLinkStrong}>สมัครสมาชิกใหม่</Text>
                    </Text>
                  </TouchableOpacity>
                )}

                {/* Contextual Partner / Admin Entry Cards (existing data preserved cleanly) */}
                {selectedRole === 'merchant' && (
                  <TouchableOpacity
                    style={styles.partnerBox}
                    onPress={() => router.push('/(auth)/merchant-register')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>ต้องการเปิดร้านอาหารกับ Dumri?</Text>
                    <Text style={styles.partnerBoxSub}>
                      สัญญา GP แบบขั้นบันได (5% / 7% / 10%) • ยอดสุทธิโอนตามยอดถอนจริง
                    </Text>
                    <Text style={styles.partnerBoxLink}>สมัครเปิดร้านค้าใหม่ & ดูสัญญา GP →</Text>
                  </TouchableOpacity>
                )}

                {selectedRole === 'rider' && (
                  <TouchableOpacity
                    style={styles.partnerBox}
                    onPress={() => router.push('/(auth)/rider-register')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>ต้องการเป็นไรเดอร์ส่งอาหารกับ Dumri?</Text>
                    <Text style={styles.partnerBoxSub}>
                      รับค่าส่ง 100% เต็มจำนวน ไม่หัก GP • โบนัสทุก 2 เที่ยว • เบิกถอนได้ทุกวัน
                    </Text>
                    <Text style={styles.partnerBoxLink}>สมัครเป็นไรเดอร์พาร์ทเนอร์ & ดูสัญญา →</Text>
                  </TouchableOpacity>
                )}

                {selectedRole === 'admin' && (
                  <TouchableOpacity
                    style={styles.partnerBox}
                    onPress={() => router.push('/admin/login')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>เข้าสู่ระบบผู้ดูแลระบบ (Admin Portal)</Text>
                    <Text style={styles.partnerBoxLink}>ไปยังหน้าเข้าสู่ระบบแอดมิน (/admin/login) →</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              /* ==================== UBER-STYLE REGISTER FLOW ==================== */
              <View style={styles.formBlock}>
                <Text style={styles.registerNote}>
                  เลือกผูกบัญชีด่วนด้วย Google / Facebook แบบ 1 แตะ หรือสมัครด้วยอีเมล/เบอร์โทรด้านล่าง
                </Text>

                {/* Grab / LINE MAN 1-Tap Quick Social Signup */}
                <View style={styles.stackedActions}>
                  <TouchableOpacity
                    style={[
                      styles.grayActionBtn,
                      (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                    ]}
                    onPress={() => handleOAuthLogin('google')}
                    disabled={loading || Boolean(oauthLoadingProvider)}
                    activeOpacity={0.75}
                  >
                    {oauthLoadingProvider === 'google' ? (
                      <ActivityIndicator size="small" color="#0B192C" />
                    ) : (
                      <GoogleIcon />
                    )}
                    <Text style={styles.grayActionText}>
                      {oauthLoadingProvider === 'google'
                        ? 'กำลังเชื่อมต่อบัญชี Google...'
                        : 'สมัครด่วนด้วย Google (Gmail)'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.grayActionBtn,
                      (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                    ]}
                    onPress={() => handleOAuthLogin('facebook')}
                    disabled={loading || Boolean(oauthLoadingProvider)}
                    activeOpacity={0.75}
                  >
                    {oauthLoadingProvider === 'facebook' ? (
                      <ActivityIndicator size="small" color="#0B192C" />
                    ) : (
                      <FacebookIcon />
                    )}
                    <Text style={styles.grayActionText}>
                      {oauthLoadingProvider === 'facebook'
                        ? 'กำลังเชื่อมต่อบัญชี Facebook...'
                        : 'สมัครด่วนด้วย Facebook'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.dividerRow}>
                  <View style={styles.dividerHairline} />
                  <Text style={styles.dividerLabel}>หรือสมัครด้วยอีเมล / เบอร์โทร</Text>
                  <View style={styles.dividerHairline} />
                </View>

                {/* Clean 2-way Toggle: Email vs Phone registration */}
                <View style={styles.regMethodRow}>
                  <TouchableOpacity
                    style={[
                      styles.regMethodPill,
                      regMethod === 'email' && styles.regMethodPillActive,
                    ]}
                    onPress={() => setRegMethod('email')}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.regMethodText,
                        regMethod === 'email' && styles.regMethodTextActive,
                      ]}
                    >
                      ใช้อีเมล (ไม่ต้องใส่เบอร์)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.regMethodPill,
                      regMethod === 'phone' && styles.regMethodPillActive,
                    ]}
                    onPress={() => setRegMethod('phone')}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.regMethodText,
                        regMethod === 'phone' && styles.regMethodTextActive,
                      ]}
                    >
                      ใช้เบอร์โทรศัพท์
                    </Text>
                  </TouchableOpacity>
                </View>

                {selectedRole === 'merchant' && (
                  <TouchableOpacity
                    style={[styles.partnerBox, { marginBottom: 14, marginTop: 0 }]}
                    onPress={() => router.push('/(auth)/merchant-register')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>เปิดร้านอาหารพาร์ทเนอร์กับ Dumri</Text>
                    <Text style={styles.partnerBoxSub}>
                      GP แบบขั้นบันได (5% / 7% / 10%) พร้อมระบุพิกัดร้านและบัญชีรับเงินโอน
                    </Text>
                    <Text style={styles.partnerBoxLink}>กรอกใบสมัครเปิดร้านค้า & ดูสัญญา GP →</Text>
                  </TouchableOpacity>
                )}

                {selectedRole === 'rider' && (
                  <TouchableOpacity
                    style={[styles.partnerBox, { marginBottom: 14, marginTop: 0 }]}
                    onPress={() => router.push('/(auth)/rider-register')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>สมัครเป็นไรเดอร์พาร์ทเนอร์ Dumri</Text>
                    <Text style={styles.partnerBoxSub}>
                      รับค่าส่ง 100% ไม่หัก GP สะสมโบนัสพิเศษ และเบิกถอนเงิน On-Demand ได้ทุกวัน
                    </Text>
                    <Text style={styles.partnerBoxLink}>กรอกใบสมัครไรเดอร์ & ดูสัญญาไรเดอร์ →</Text>
                  </TouchableOpacity>
                )}

                {/* Web Decoy Inputs: ดูดซับ Chrome/Browser Credential Autofill ไม่ให้แตะต้องฟอร์มจริง */}
                {Platform.OS === 'web' && (
                  <View style={{ position: 'absolute', top: -9999, left: -9999, height: 0, width: 0, opacity: 0 }} pointerEvents="none">
                    <TextInput
                      style={{ height: 0, width: 0 }}
                      autoComplete="username"
                      {...({ name: 'fake_username_decoy', id: 'fake_username_decoy', tabIndex: -1 } as any)}
                    />
                    <TextInput
                      style={{ height: 0, width: 0 }}
                      secureTextEntry
                      autoComplete="current-password"
                      {...({ name: 'fake_password_decoy', id: 'fake_password_decoy', tabIndex: -1 } as any)}
                    />
                  </View>
                )}

                {/* 1. ชื่อ-นามสกุลจริง */}
                <View
                  style={[
                    styles.singleInputBox,
                    styles.regFieldGap,
                    focusedField === 'fullName' && styles.inputBoxFocused,
                  ]}
                >
                  <TextInput
                    style={[styles.inlineInput, webInputReset]}
                    placeholder="ชื่อ-นามสกุลจริง"
                    placeholderTextColor="#71717A"
                    value={fullName}
                    onChangeText={setFullName}
                    autoCapitalize="words"
                    autoCorrect={false}
                    autoComplete="name"
                    textContentType="name"
                    {...(Platform.OS === 'web'
                      ? ({
                          name: 'dumri_reg_fullname',
                          id: 'dumri_reg_fullname',
                          autoComplete: 'off',
                        } as any)
                      : {})}
                    onFocus={() => setFocusedField('fullName')}
                    onBlur={() => setFocusedField(null)}
                    editable={!loading}
                  />
                  {fullName.length > 0 && !loading && (
                    <TouchableOpacity
                      style={styles.clearBtn}
                      onPress={() => setFullName('')}
                      activeOpacity={0.7}
                      accessibilityLabel="ล้างชื่อ-นามสกุล"
                    >
                      <TabIcon name="close" size={14} color="#71717A" />
                    </TouchableOpacity>
                  )}
                </View>

                {/* 2. อีเมล (บังคับเมื่อเลือกใช้อีเมล / ไม่บังคับเมื่อเลือกใช้เบอร์โทร) */}
                {regMethod === 'email' && (
                  <View
                    style={[
                      styles.singleInputBox,
                      styles.regFieldGap,
                      focusedField === 'regEmail' && styles.inputBoxFocused,
                    ]}
                  >
                    <TextInput
                      style={[styles.inlineInput, webInputReset]}
                      placeholder="อีเมล เช่น name@gmail.com *"
                      placeholderTextColor="#71717A"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      textContentType="emailAddress"
                      {...(Platform.OS === 'web'
                        ? ({
                            name: 'dumri_reg_email_primary',
                            id: 'dumri_reg_email_primary',
                            autoComplete: 'off',
                            'data-lpignore': 'true',
                            'data-1p-ignore': 'true',
                          } as any)
                        : {})}
                      value={regEmail}
                      onChangeText={setRegEmail}
                      onFocus={() => setFocusedField('regEmail')}
                      onBlur={() => setFocusedField(null)}
                      editable={!loading}
                    />
                    {regEmail.length > 0 && !loading && (
                      <TouchableOpacity
                        style={styles.clearBtn}
                        onPress={() => setRegEmail('')}
                        activeOpacity={0.7}
                        accessibilityLabel="ล้างอีเมล"
                      >
                        <TabIcon name="close" size={14} color="#71717A" />
                      </TouchableOpacity>
                    )}
                  </View>
                )}

                {/* 3. เบอร์โทรศัพท์มือถือ (บังคับเมื่อเลือกใช้เบอร์ / ไม่บังคับเมื่อเลือกใช้อีเมล) */}
                <View style={[styles.phoneRow, styles.regFieldGap]}>
                  <View style={styles.countryPill}>
                    <ThaiFlagIcon />
                    <Text style={styles.countryChevron}>▾</Text>
                  </View>
                  <View
                    style={[
                      styles.phoneInputBox,
                      focusedField === 'regPhone' && styles.inputBoxFocused,
                    ]}
                  >
                    <Text style={styles.prefixText}>+66</Text>
                    <TextInput
                      style={[styles.inlineInput, webInputReset]}
                      placeholder={
                        regMethod === 'email'
                          ? 'เบอร์โทรศัพท์ (ไม่บังคับ)'
                          : 'เบอร์โทรศัพท์มือถือ (08xxxxxxxx) *'
                      }
                      placeholderTextColor="#71717A"
                      keyboardType="phone-pad"
                      maxLength={10}
                      value={regPhone}
                      onChangeText={setRegPhone}
                      autoComplete="tel"
                      textContentType="telephoneNumber"
                      {...(Platform.OS === 'web'
                        ? ({
                            name: 'dumri_reg_phone',
                            id: 'dumri_reg_phone',
                            autoComplete: 'off',
                          } as any)
                        : {})}
                      onFocus={() => setFocusedField('regPhone')}
                      onBlur={() => setFocusedField(null)}
                      editable={!loading}
                    />
                    {regPhone.length > 0 && !loading && (
                      <TouchableOpacity
                        style={styles.clearBtn}
                        onPress={() => setRegPhone('')}
                        activeOpacity={0.7}
                        accessibilityLabel="ล้างเบอร์โทรศัพท์"
                      >
                        <TabIcon name="close" size={14} color="#71717A" />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>

                {/* 3b. อีเมลเสริม (แสดงเมื่อเลือกสมัครด้วยเบอร์โทร) */}
                {regMethod === 'phone' && (
                  <View
                    style={[
                      styles.singleInputBox,
                      styles.regFieldGap,
                      focusedField === 'regEmail' && styles.inputBoxFocused,
                    ]}
                  >
                    <TextInput
                      style={[styles.inlineInput, webInputReset]}
                      placeholder="อีเมล (ไม่บังคับ)"
                      placeholderTextColor="#71717A"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="off"
                      textContentType="none"
                      {...(Platform.OS === 'web'
                        ? ({
                            name: 'dumri_reg_email_new',
                            id: 'dumri_reg_email_new',
                            autoComplete: 'off',
                            'data-lpignore': 'true',
                            'data-1p-ignore': 'true',
                            'data-form-type': 'other',
                          } as any)
                        : {})}
                      value={regEmail}
                      onChangeText={setRegEmail}
                      onFocus={() => setFocusedField('regEmail')}
                      onBlur={() => setFocusedField(null)}
                      editable={!loading}
                    />
                    {regEmail.length > 0 && !loading && (
                      <TouchableOpacity
                        style={styles.clearBtn}
                        onPress={() => setRegEmail('')}
                        activeOpacity={0.7}
                        accessibilityLabel="ล้างอีเมล"
                      >
                        <TabIcon name="close" size={14} color="#71717A" />
                      </TouchableOpacity>
                    )}
                  </View>
                )}

                {/* 4. รหัสผ่าน */}
                <View
                  style={[
                    styles.singleInputBox,
                    styles.regFieldGap,
                    focusedField === 'regPassword' && styles.inputBoxFocused,
                  ]}
                >
                  <TextInput
                    style={[styles.inlineInput, webInputReset]}
                    placeholder="กำหนดรหัสผ่าน (อย่างน้อย 6 ตัวอักษร)"
                    placeholderTextColor="#71717A"
                    secureTextEntry={!showRegPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    {...(Platform.OS === 'web'
                      ? ({
                          name: 'dumri_reg_password_new',
                          id: 'dumri_reg_password_new',
                          autoComplete: 'new-password',
                          'data-lpignore': 'true',
                          'data-1p-ignore': 'true',
                        } as any)
                      : {})}
                    value={regPassword}
                    onChangeText={setRegPassword}
                    onFocus={() => setFocusedField('regPassword')}
                    onBlur={() => setFocusedField(null)}
                    editable={!loading}
                  />
                  <TouchableOpacity
                    style={styles.eyeToggleBtn}
                    onPress={() => setShowRegPassword(!showRegPassword)}
                    activeOpacity={0.7}
                  >
                    <EyeIcon visible={showRegPassword} />
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={[styles.primaryCta, loading && styles.primaryCtaDisabled]}
                  onPress={handleRegister}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  {loading ? (
                    <ActivityIndicator color="#0B192C" />
                  ) : (
                    <Text style={styles.primaryCtaText}>สร้างบัญชีผู้ใช้</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryLinkRow}
                  onPress={() => setMode('login')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.secondaryLinkMuted}>
                    มีบัญชีอยู่แล้ว?{' '}
                    <Text style={styles.secondaryLinkStrong}>เข้าสู่ระบบที่นี่</Text>
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Uber-style SMS & Notification Consent Paragraph */}
            <Text style={styles.consentParagraph}>
              การดำเนินการต่อ แสดงว่าคุณยินยอมให้ Dumri และพาร์ทเนอร์ติดต่อผ่านการโทร ข้อความ SMS หรือการแจ้งเตือนในแอปไปยังหมายเลขหรืออีเมลที่ระบุ เพื่อยืนยันตัวตนและอัปเดตสถานะการให้บริการ
            </Text>

            {/* Uber Signature Bottom-Left Circular Back Button + Subtle Admin Shortcut */}
            <View style={styles.bottomActionsRow}>
              {(mode === 'register' || isRoleAllowedInCurrentApp('customer')) ? (
                <TouchableOpacity
                  style={styles.circleBackBtn}
                  onPress={() => {
                    if (mode === 'register') {
                      setMode('login');
                    } else if (isRoleAllowedInCurrentApp('customer')) {
                      router.replace('/(customer)');
                    }
                  }}
                  activeOpacity={0.75}
                  accessibilityLabel="ย้อนกลับ"
                >
                  <BackArrowIcon />
                </TouchableOpacity>
              ) : (
                <View />
              )}

              {(!isSingleRoleApp || APP_VARIANT === 'admin') && selectedRole !== 'admin' && mode === 'login' && (
                <TouchableOpacity
                  onPress={() => router.push('/admin/login')}
                  activeOpacity={0.7}
                  style={styles.adminTextLink}
                >
                  <Text style={styles.adminTextLinkLabel}>สำหรับผู้ดูแลระบบ (Admin) →</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Uber-style Bottom Legal & PDPA Terms Footer */}
            <Text style={styles.legalFooter}>
              ระบบนี้คุ้มครองข้อมูลตามมาตรฐาน PDPA โดยอยู่ภายใต้{' '}
              <Text
                style={styles.legalLink}
                onPress={() => {
                  setPolicyTab('privacy');
                  setPolicyModalVisible(true);
                }}
              >
                นโยบายความเป็นส่วนตัว
              </Text>{' '}
              และ{' '}
              <Text
                style={styles.legalLink}
                onPress={() => {
                  setPolicyTab('terms');
                  setPolicyModalVisible(true);
                }}
              >
                ข้อกำหนดการให้บริการ
              </Text>{' '}
              ของ Dumri
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Dumri Comprehensive Terms & PDPA Privacy Policy Modal */}
      <DumriPolicyModal
        visible={policyModalVisible}
        initialTab={policyTab}
        onClose={() => setPolicyModalVisible(false)}
      />
    </SafeAreaView>
  );
}

const iconStyles = StyleSheet.create({
  flagBox: {
    width: 24,
    height: 16,
    borderRadius: 2,
    overflow: 'hidden',
    borderWidth: 0.5,
    borderColor: '#D4D4D8',
  },
  flagStripe: {
    width: '100%',
  },
  optionIconSlot: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionIcon: {
    width: 20,
    height: 20,
  },
  inlineIconSlot: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchIcon: {
    width: 18,
    height: 18,
  },
  eyeIcon: {
    width: 20,
    height: 20,
  },
  backArrowIcon: {
    width: 20,
    height: 20,
  },
});

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'web' ? 28 : 16,
    paddingBottom: 32,
  },
  shell: {
    width: '100%',
    maxWidth: 430,
    flex: 1,
  },

  /* Subtle top brand & location */
  topBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  topRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  locationChip: {
    backgroundColor: '#F4F4F5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    maxWidth: 180,
  },
  locationChipText: {
    fontSize: 11.5,
    color: '#3F3F46',
    ...makeFontStyle('600', 'thai'),
  },

  /* Uber-style left-aligned heading */
  heading: {
    fontSize: 21,
    lineHeight: 28,
    color: '#000000',
    ...makeFontStyle('600', 'thai'),
    marginBottom: 14,
  },

  /* Minimal monochrome role pills */
  roleRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  rolePill: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#EEEEEE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rolePillActive: {
    backgroundColor: '#FACC15',
  },
  rolePillText: {
    fontSize: 13,
    color: '#3F3F46',
    ...makeFontStyle('600', 'thai'),
  },
  rolePillTextActive: {
    color: '#0B192C',
    ...makeFontStyle('800', 'thai'),
  },

  formBlock: {
    width: '100%',
  },

  /* Uber 2-piece Phone Row */
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  countryPill: {
    height: 52,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#EEEEEE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  countryChevron: {
    fontSize: 12,
    color: '#000000',
  },
  phoneInputBox: {
    flex: 1,
    height: 52,
    borderRadius: 10,
    backgroundColor: '#EEEEEE',
    borderWidth: 1.5,
    borderColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  singleInputBox: {
    height: 52,
    borderRadius: 10,
    backgroundColor: '#EEEEEE',
    borderWidth: 1.5,
    borderColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  inputBoxFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: '#EAB308',
  },
  passwordSpacing: {
    marginTop: 10,
  },
  regFieldGap: {
    marginBottom: 10,
  },
  prefixText: {
    fontSize: 15.5,
    color: '#000000',
    ...makeFontStyle('500', 'thai'),
  },
  inlineInput: {
    flex: 1,
    height: '100%',
    fontSize: 15.5,
    color: '#000000',
    ...makeFontStyle('400', 'thai'),
  },
  eyeToggleBtn: {
    paddingLeft: 10,
    paddingVertical: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },

  /* Clear input button */
  clearBtn: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },

  /* Dumri Signature Yellow Primary CTA */
  primaryCta: {
    marginTop: 14,
    height: 52,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryCtaDisabled: {
    backgroundColor: '#FEF08A',
  },
  primaryCtaText: {
    color: '#0B192C',
    fontSize: 16,
    ...makeFontStyle('800', 'thai'),
  },

  /* Hairline "or" Divider */
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 18,
    gap: 12,
  },
  dividerHairline: {
    flex: 1,
    height: 1,
    backgroundColor: '#E4E4E7',
  },
  dividerLabel: {
    fontSize: 13.5,
    color: '#71717A',
    ...makeFontStyle('400', 'thai'),
  },

  /* Uber Stacked Light Gray Full-Width Buttons */
  stackedActions: {
    gap: 10,
  },
  grayActionBtn: {
    height: 52,
    borderRadius: 10,
    backgroundColor: '#EEEEEE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  grayActionText: {
    fontSize: 15,
    color: '#000000',
    ...makeFontStyle('600', 'thai'),
  },

  /* Uber-style "Find my account" centered link */
  findAccountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  findAccountText: {
    fontSize: 15,
    color: '#000000',
    ...makeFontStyle('600', 'thai'),
  },

  secondaryLinkRow: {
    marginTop: 14,
    alignItems: 'center',
  },
  secondaryLinkMuted: {
    fontSize: 13.5,
    color: '#52525B',
    ...makeFontStyle('400', 'thai'),
  },
  secondaryLinkStrong: {
    color: '#000000',
    textDecorationLine: 'underline',
    ...makeFontStyle('700', 'thai'),
  },

  registerNote: {
    fontSize: 12.5,
    color: '#52525B',
    marginBottom: 12,
    lineHeight: 18,
    ...makeFontStyle('500', 'thai'),
  },
  regMethodRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  regMethodPill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F4F4F5',
    borderWidth: 1,
    borderColor: '#E4E4E7',
    alignItems: 'center',
  },
  regMethodPillActive: {
    backgroundColor: '#0B192C',
    borderColor: '#0B192C',
  },
  regMethodText: {
    fontSize: 13,
    color: '#52525B',
    ...makeFontStyle('600', 'thai'),
  },
  regMethodTextActive: {
    color: '#FFFFFF',
    ...makeFontStyle('700', 'thai'),
  },

  /* Clean Monochrome Partner Card (Merchant / Rider / Admin) */
  partnerBox: {
    marginTop: 16,
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#F4F4F5',
    borderWidth: 1,
    borderColor: '#E4E4E7',
  },
  partnerBoxTitle: {
    fontSize: 13.5,
    color: '#000000',
    marginBottom: 3,
    ...makeFontStyle('700', 'thai'),
  },
  partnerBoxSub: {
    fontSize: 12,
    color: '#52525B',
    lineHeight: 17,
    marginBottom: 6,
    ...makeFontStyle('400', 'thai'),
  },
  partnerBoxLink: {
    fontSize: 13,
    color: '#000000',
    textDecorationLine: 'underline',
    ...makeFontStyle('700', 'thai'),
  },

  /* Uber-style Consent Paragraph */
  consentParagraph: {
    marginTop: 22,
    fontSize: 12.5,
    lineHeight: 19,
    color: '#6B7280',
    ...makeFontStyle('400', 'thai'),
  },

  /* Bottom Circular Back Button Row */
  bottomActionsRow: {
    marginTop: 26,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  circleBackBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#EEEEEE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminTextLink: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  adminTextLinkLabel: {
    fontSize: 12.5,
    color: '#52525B',
    textDecorationLine: 'underline',
    ...makeFontStyle('500', 'thai'),
  },

  /* Bottom Legal Footer */
  legalFooter: {
    marginTop: 24,
    fontSize: 12,
    lineHeight: 18,
    color: '#6B7280',
    ...makeFontStyle('400', 'thai'),
  },
  legalLink: {
    color: '#000000',
    textDecorationLine: 'underline',
    ...makeFontStyle('500', 'thai'),
  },
});
