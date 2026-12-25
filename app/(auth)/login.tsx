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
import Svg, { Path } from 'react-native-svg';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useAuth, type OAuthProviderKey } from '../../src/context/AuthContext';
import { useUserLocation, isLocatingPlaceholder } from '../../src/utils/userLocation';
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
import { useLanguage } from '../../src/context/LanguageContext';
import { LanguageTogglePill } from '../../src/components/LanguageTogglePill';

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
  google: require('../../assets/images/icons/login-icon-google.png'),
  mail: require('../../assets/images/icons/login-icon-mail.png'),
  search: require('../../assets/images/icons/login-icon-search.png'),
  eye: require('../../assets/images/icons/login-icon-eye.png'),
  eyeOff: require('../../assets/images/icons/login-icon-eye-off.png'),
  arrowLeft: require('../../assets/images/icons/login-icon-arrow-left.png'),
} as const;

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

/** Monochrome vector Apple mark (renders crisply regardless of custom Thai font) */
function AppleLogoIcon({ color = '#FFFFFF' }: { color?: string }) {
  return (
    <View style={iconStyles.optionIconSlot}>
      <Svg width={18} height={20} viewBox="0 0 170 170">
        <Path
          fill={color}
          d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.35.13-9.13-1.9-14.34-6.08-3.69-3.03-7.61-7.81-11.77-14.34-5.03-7.88-9.16-16.99-12.41-27.34-3.47-11.12-5.2-21.84-5.2-32.16 0-11.87 2.97-21.81 8.9-29.83 5.93-8.01 13.43-12.16 22.49-12.44 4.81 0 10.12 1.43 15.94 4.28 5.81 2.85 9.56 4.32 11.24 4.4 1.34 0 5.48-1.69 12.42-5.07 6.93-3.38 12.79-4.82 17.56-4.32 13.31 1.07 23.32 6.32 30.04 15.74-11.97 7.26-17.85 17.43-17.64 30.51.22 10.19 4.02 18.67 11.41 25.44 5.03 4.69 10.97 7.64 17.83 8.85-1.39 4.19-3.03 8.39-4.97 12.62zM119.22 31.01c0 7.98-2.92 15.42-8.75 22.31-7.03 8.23-15.56 12.98-24.82 12.23-.12-.96-.19-1.99-.19-3.09 0-7.66 3.33-15.86 9.25-22.55 2.96-3.4 6.72-6.23 11.28-8.48 4.55-2.22 8.87-3.45 12.95-3.68.19 1.12.28 2.21.28 3.26z"
        />
      </Svg>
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

  // Register form state (supports 1-tap Google, Email+Password, or Phone+Password)
  const [regMethod, setRegMethod] = useState<'email' | 'phone'>('email');
  const [fullName, setFullName] = useState('');
  const [regPhone, setRegPhone] = useState(params.phone || '');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);

  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [oauthLoadingProvider, setOauthLoadingProvider] = useState<OAuthProviderKey | 'apple' | null>(null);
  const [policyModalVisible, setPolicyModalVisible] = useState(false);
  const [policyTab, setPolicyTab] = useState<PolicyTab>('terms');
  const { tr, isEn } = useLanguage();
  const {
    signInWithCredentials,
    signInWithOAuthProvider,
    signInWithApple,
    canShowAppleAuth,
    canShowGoogleAuth,
    registerCustomUser,
    signOut,
  } = useAuth();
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
        tr('กรุณาระบุข้อมูล', 'Missing Information'),
        loginMethod === 'email'
          ? tr('กรุณาระบุอีเมลเพื่อเข้าสู่ระบบ', 'Please enter your email to sign in')
          : tr('กรุณาระบุเบอร์โทรศัพท์เพื่อเข้าสู่ระบบ', 'Please enter your phone number to sign in')
      );
      return;
    }
    if (!loginPassword.trim()) {
      showAlert(
        tr('กรุณาระบุรหัสผ่าน', 'Password Required'),
        tr('กรุณากรอกรหัสผ่านเพื่อเข้าสู่ระบบ', 'Please enter your password to sign in')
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
          tr('แอปไม่ตรงกับประเภทบัญชี', 'Account Type Mismatch'),
          tr(
            `บัญชีนี้เป็นบัญชีของ ${getAppNameForRole(authedProfile.role)} กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(authedProfile.role)} ครับ`,
            `This account belongs to ${getAppNameForRole(authedProfile.role)}. Please sign in via the ${getAppNameForRole(authedProfile.role)} app.`
          )
        );
        return;
      }

      if (authedProfile.status === 'suspended') {
        router.replace('/pending-approval');
        return;
      }

      if (
        ['pending', 'rejected', 'needs_revision', 'disqualified'].includes(authedProfile.status) &&
        (authedProfile.role === 'merchant' || authedProfile.role === 'rider')
      ) {
        if (authedProfile.status === 'pending') {
          const submitted = await checkPartnerProfileSubmitted(authedProfile.role, authedProfile.id);
          if (!submitted) {
            router.replace(
              authedProfile.role === 'merchant'
                ? '/(auth)/merchant-register'
                : '/(auth)/rider-register'
            );
            return;
          }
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
    } catch (err: any) {
      const cleanedMsg = formatAuthErrorMessage(
        err?.message || tr('อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง', 'Incorrect email/phone number or password'),
        {
          expectedRole: effectiveRole,
          isSingleRoleApp,
          roleMismatch: err?.code === 'ROLE_MISMATCH',
          availableRoles: Array.isArray(err?.availableRoles) ? err.availableRoles : null,
        }
      );
      if (err?.code === 'ROLE_MISMATCH' && effectiveRole !== 'admin') {
        showAlert(
          tr(`ยังไม่มี${getAccountTypeLabel(effectiveRole)}`, 'Account Not Found for This App'),
          isEn
            ? 'No matching account found for these credentials. Check your details or tap "Create New Account" to sign up.'
            : cleanedMsg,
          [
            { text: tr('ยกเลิก', 'Cancel'), style: 'cancel' },
            {
              text: tr('สมัครสมาชิกใหม่', 'Create New Account'),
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
        showAlert(tr('เข้าสู่ระบบไม่สำเร็จ', 'Sign In Failed'), cleanedMsg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOAuthLogin = async (provider: OAuthProviderKey) => {
    if (loading || oauthLoadingProvider) return;
    if (effectiveRole === 'admin') {
      showAlert(
        tr('บัญชีผู้ดูแลระบบ', 'Admin Account'),
        tr('กรุณาเข้าสู่ระบบผู้ดูแลระบบด้วยอีเมลหรือเบอร์โทรศัพท์และรหัสผ่าน', 'Please sign in as an admin using email/phone and password')
      );
      return;
    }
    const providerTitle = 'Google';
    setOauthLoadingProvider(provider);
    try {
      const authedProfile = await signInWithOAuthProvider(provider, effectiveRole);
      if (authedProfile) {
        if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
          await signOut();
          showAlert(
            tr('บัญชีไม่ตรงกับแอปนี้', 'Account App Mismatch'),
            tr(
              `บัญชี Google นี้ผูกกับแอป ${getAppNameForRole(authedProfile.role)} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(authedProfile.role)} ครับ`,
              `This Google account is linked to ${getAppNameForRole(authedProfile.role)}. Please sign in using ${getAppNameForRole(authedProfile.role)}.`
            )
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
        err?.message ||
          tr(
            `ไม่สามารถเชื่อมต่อกับบัญชี ${providerTitle} ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง`,
            `Unable to connect with ${providerTitle} right now. Please try again.`
          ),
        {
          expectedRole: effectiveRole,
          isSingleRoleApp,
        }
      );
      showAlert(tr(`เชื่อมต่อบัญชี ${providerTitle}`, `Connect ${providerTitle}`), cleanedMsg);
    } finally {
      setOauthLoadingProvider(null);
    }
  };

  const handleAppleLogin = async () => {
    if (loading || oauthLoadingProvider) return;
    if (effectiveRole === 'admin') {
      showAlert(
        tr('บัญชีผู้ดูแลระบบ', 'Admin Account'),
        tr('กรุณาเข้าสู่ระบบผู้ดูแลระบบด้วยอีเมลหรือเบอร์โทรศัพท์และรหัสผ่าน', 'Please sign in as an admin using email/phone and password')
      );
      return;
    }
    setOauthLoadingProvider('apple');
    try {
      const authedProfile = await signInWithApple(effectiveRole);
      if (authedProfile) {
        if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
          await signOut();
          showAlert(
            tr('บัญชีไม่ตรงกับแอปนี้', 'Account App Mismatch'),
            tr(
              `บัญชี Apple นี้ผูกกับแอป ${getAppNameForRole(authedProfile.role)} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(authedProfile.role)} ครับ`,
              `This Apple account is linked to ${getAppNameForRole(authedProfile.role)}. Please sign in using ${getAppNameForRole(authedProfile.role)}.`
            )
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
        err?.message ||
          tr(
            'ไม่สามารถเชื่อมต่อกับบัญชี Apple ID ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
            'Unable to connect with Apple ID right now. Please try again.'
          ),
        {
          expectedRole: effectiveRole,
          isSingleRoleApp,
        }
      );
      showAlert(tr('เชื่อมต่อบัญชี Apple', 'Connect Apple ID'), cleanedMsg);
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
        tr('ไม่สามารถสมัครแอดมินด้วยตนเองได้', 'Admin Self-Registration Disabled'),
        tr(
          'บัญชีผู้ดูแลระบบต้องถูกสร้างและกำหนดสิทธิ์/พื้นที่ดูแลโดย Super Admin เท่านั้น',
          'Admin accounts must be created and assigned by a Super Admin.'
        )
      );
      return;
    }
    if (!fullName.trim()) {
      showAlert(tr('ข้อมูลไม่ครบถ้วน', 'Incomplete Details'), tr('กรุณาระบุชื่อ-นามสกุล', 'Please enter your full name'));
      return;
    }

    const cleanEmail = regEmail.trim().toLowerCase();
    const hasValidEmail =
      cleanEmail.includes('@') && (cleanEmail.split('@')[1] || '').includes('.');
    const cleanPhone = regPhone.trim().replace(/[^0-9]/g, '');

    if (regMethod === 'email') {
      if (!hasValidEmail) {
        showAlert(tr('ข้อมูลไม่ถูกต้อง', 'Invalid Details'), tr('กรุณาระบุอีเมลที่ถูกต้อง เช่น name@gmail.com', 'Please enter a valid email address, e.g. name@gmail.com'));
        return;
      }
      if (cleanPhone && cleanPhone.length < 9) {
        showAlert(tr('ข้อมูลไม่ถูกต้อง', 'Invalid Details'), tr('หากระบุเบอร์โทรศัพท์ กรุณากรอกให้ครบ 9-10 หลัก', 'If providing a phone number, please enter 9-10 digits'));
        return;
      }
    } else {
      if (!cleanPhone || cleanPhone.length < 9) {
        showAlert(tr('ข้อมูลไม่ถูกต้อง', 'Invalid Details'), tr('กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลัก เช่น 08xxxxxxxx', 'Please enter a 9-10 digit mobile number, e.g. 08xxxxxxxx'));
        return;
      }
      if (cleanEmail && !hasValidEmail) {
        showAlert(tr('ข้อมูลไม่ถูกต้อง', 'Invalid Details'), tr('รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง', 'Invalid email format. Please check and try again.'));
        return;
      }
    }

    if (!regPassword.trim() || regPassword.trim().length < 6) {
      showAlert(tr('รหัสผ่านไม่ถูกต้อง', 'Invalid Password'), tr('กรุณากำหนดรหัสผ่านอย่างน้อย 6 ตัวอักษร', 'Password must be at least 6 characters long'));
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
        tr('สมัครสมาชิกสำเร็จ', 'Registration Successful'),
        isPartnerRole
          ? tr(
              `สร้างบัญชีคุณ ${newProf.full_name} เรียบร้อยแล้ว ขั้นตอนต่อไปกรุณากรอกข้อมูล${
                effectiveRole === 'merchant' ? 'ร้านค้าและบัญชีรับเงิน' : 'ใบขับขี่และยานพาหนะ'
              }เพื่อส่งให้ทีมงานอนุมัติครับ`,
              `Account created for ${newProf.full_name}. Next, please submit your partner verification details for admin review.`
            )
          : tr(
              `ยินดีต้อนรับคุณ ${newProf.full_name} เข้าสู่ Dumri Delivery ในฐานะลูกค้า`,
              `Welcome ${newProf.full_name} to Dumri Delivery!`
            ),
        [
          {
            text: isPartnerRole
              ? tr('กรอกข้อมูลพาร์ทเนอร์ต่อ →', 'Continue Partner Setup →')
              : tr('เข้าใช้งานทันที', 'Start Using Dumri'),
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
        err?.message || tr('ไม่สามารถลงทะเบียนได้', 'Registration failed'),
        {
          expectedRole: effectiveRole,
          isSingleRoleApp,
        }
      );
      showAlert(tr('ไม่สามารถสมัครสมาชิกได้', 'Registration Failed'), cleanedMsg);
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
                accessibilityLabel={tr('โลโก้ Dumri', 'Dumri logo')}
              >
                <DumriLogoWordmark size={26} />
              </TouchableOpacity>

              {(effectiveRole === 'customer' || !isSingleRoleApp) && (
                <View style={[styles.topRightRow, { gap: 6 }]}>
                  {effectiveRole === 'customer' && (
                    <TouchableOpacity
                      style={styles.locationChip}
                      onPress={() => refreshLocation(true)}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.locationChipText} numberOfLines={1}>
                        📍 {isLocatingPlaceholder(locationName)
                          ? tr('กำลังจับพิกัด...', 'Locating GPS...')
                          : locationName}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <LanguageTogglePill compact />
                </View>
              )}
            </View>

            {/* Animated DUMRI Rider Cruising Left -> Right over Parallax Thai Town Street */}
            <LoginRiderParallaxBanner />

            {/* Uber-style clean left-aligned heading */}
            <Text style={styles.heading}>
              {mode === 'login'
                ? loginMethod === 'phone'
                  ? tr('กรอกหมายเลขโทรศัพท์ของคุณ', 'Enter your phone number')
                  : tr('กรอกอีเมลของคุณ', 'Enter your email address')
                : tr('เริ่มต้นสร้างบัญชีใหม่', 'Create a new account')}
            </Text>

            {/* Minimalist role pills (only shown in unified dev/web mode; dedicated builds lock to their app role) */}
            {!isSingleRoleApp ? (
              <>
                <View style={styles.roleRow}>
                  {(
                    [
                      { key: 'customer', label: tr('ลูกค้า', 'Customer') },
                      { key: 'merchant', label: tr('ร้านค้า', 'Merchant') },
                      { key: 'rider', label: tr('ไรเดอร์', 'Rider') },
                      ...(mode === 'login' ? [{ key: 'admin', label: tr('แอดมิน', 'Admin') }] : []),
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
                  {tr(
                    '1 เบอร์โทรใช้สมัครและเข้าใช้งานได้ทุกประเภทบัญชี (ลูกค้า / ร้านค้า / ไรเดอร์ / ผู้ดูแลระบบ) เลือกประเภทบัญชีที่ต้องการด้านบน',
                    'One phone number can sign up and access any account type (Customer / Merchant / Rider / Admin). Select your account type above.'
                  )}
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
                      accessibilityLabel={tr('รหัสประเทศ +66 หรือสลับใช้อีเมล', 'Country code +66 or switch to email')}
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
                        placeholder={tr('หมายเลขโทรศัพท์', 'Phone number')}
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
                          accessibilityLabel={tr('ล้างหมายเลขโทรศัพท์', 'Clear phone number')}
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
                      placeholder={tr('อีเมล เช่น name@example.com', 'Email e.g. name@example.com')}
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
                        accessibilityLabel={tr('ล้างอีเมล', 'Clear email')}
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
                    placeholder={tr('รหัสผ่าน', 'Password')}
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
                      accessibilityLabel={tr('ล้างรหัสผ่าน', 'Clear password')}
                    >
                      <TabIcon name="close" size={14} color="#71717A" />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.eyeToggleBtn}
                    onPress={() => setShowPassword(!showPassword)}
                    activeOpacity={0.7}
                    accessibilityLabel={showPassword ? tr('ซ่อนรหัสผ่าน', 'Hide password') : tr('แสดงรหัสผ่าน', 'Show password')}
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
                    <Text style={styles.primaryCtaText}>{tr('ดำเนินการต่อ', 'Continue')}</Text>
                  )}
                </TouchableOpacity>

                {/* First Divider: ────── หรือ ────── */}
                <View style={styles.dividerRow}>
                  <View style={styles.dividerHairline} />
                  <Text style={styles.dividerLabel}>{tr('หรือ', 'or')}</Text>
                  <View style={styles.dividerHairline} />
                </View>

                {/* Stacked Action Buttons: Apple (top per Apple HIG), Google, Phone OTP, and Email/Phone toggle */}
                <View style={styles.stackedActions}>
                  {effectiveRole !== 'admin' && (
                    <>
                      {canShowAppleAuth && (
                        <TouchableOpacity
                          style={[
                            styles.appleActionBtn,
                            (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                          ]}
                          onPress={handleAppleLogin}
                          disabled={loading || Boolean(oauthLoadingProvider)}
                          activeOpacity={0.8}
                          accessibilityRole="button"
                          accessibilityLabel={tr('ดำเนินการต่อด้วย Apple', 'Continue with Apple')}
                        >
                          {oauthLoadingProvider === 'apple' ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <AppleLogoIcon color="#FFFFFF" />
                          )}
                          <Text style={styles.appleActionText}>
                            {oauthLoadingProvider === 'apple'
                              ? tr('กำลังยืนยันตัวตนด้วย Apple...', 'Signing in with Apple...')
                              : tr('ดำเนินการต่อด้วย Apple', 'Continue with Apple')}
                          </Text>
                        </TouchableOpacity>
                      )}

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
                        <Text style={styles.grayActionText}>{tr('ดำเนินการต่อด้วยเบอร์โทร OTP', 'Continue with Phone OTP')}</Text>
                      </TouchableOpacity>

                      {canShowGoogleAuth && (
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
                              ? tr('กำลังเชื่อมต่อบัญชี Google...', 'Connecting Google...')
                              : tr('ดำเนินการต่อด้วย Google', 'Continue with Google')}
                          </Text>
                        </TouchableOpacity>
                      )}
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
                        ? tr('ดำเนินการต่อด้วยอีเมล', 'Continue with Email')
                        : tr('ดำเนินการต่อด้วยเบอร์โทรศัพท์', 'Continue with Phone')}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Second Divider: ────── หรือ ────── */}
                <View style={styles.dividerRow}>
                  <View style={styles.dividerHairline} />
                  <Text style={styles.dividerLabel}>{tr('หรือ', 'or')}</Text>
                  <View style={styles.dividerHairline} />
                </View>

                {/* Uber-style Centered Search/Find Account Action */}
                <TouchableOpacity
                  style={styles.findAccountBtn}
                  onPress={() => router.push('/(auth)/forgot-password')}
                  activeOpacity={0.7}
                >
                  <SearchIcon />
                  <Text style={styles.findAccountText}>{tr('ค้นหาบัญชีของฉัน / ลืมรหัสผ่าน', 'Find my account / Forgot password')}</Text>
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
                      {tr('ยังไม่มีบัญชี Dumri? ', "Don't have a Dumri account? ")}
                      <Text style={styles.secondaryLinkStrong}>{tr('สมัครสมาชิกใหม่', 'Sign up')}</Text>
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
                    <Text style={styles.partnerBoxTitle}>
                      {tr('ต้องการเปิดร้านอาหารกับ Dumri?', 'Want to open a restaurant on Dumri?')}
                    </Text>
                    <Text style={styles.partnerBoxSub}>
                      {tr(
                        'สัญญา GP แบบขั้นบันได (5% / 7% / 10%) • ยอดสุทธิโอนตามยอดถอนจริง',
                        'Fair tiered GP (5% / 7% / 10%) • Net payouts on your schedule'
                      )}
                    </Text>
                    <Text style={styles.partnerBoxLink}>
                      {tr('สมัครเปิดร้านค้าใหม่ & ดูสัญญา GP →', 'Apply as Merchant & View GP Terms →')}
                    </Text>
                  </TouchableOpacity>
                )}

                {selectedRole === 'rider' && (
                  <TouchableOpacity
                    style={styles.partnerBox}
                    onPress={() => router.push('/(auth)/rider-register')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>
                      {tr('ต้องการเป็นไรเดอร์ส่งอาหารกับ Dumri?', 'Want to deliver with Dumri?')}
                    </Text>
                    <Text style={styles.partnerBoxSub}>
                      {tr(
                        'รับค่าส่ง 100% เต็มจำนวน ไม่หัก GP • โบนัสทุก 2 เที่ยว • เบิกถอนได้ทุกวัน',
                        'Keep 100% of delivery fees • Daily withdrawals'
                      )}
                    </Text>
                    <Text style={styles.partnerBoxLink}>
                      {tr('สมัครเป็นไรเดอร์พาร์ทเนอร์ & ดูสัญญา →', 'Apply as Rider Partner →')}
                    </Text>
                  </TouchableOpacity>
                )}

                {selectedRole === 'admin' && (
                  <TouchableOpacity
                    style={styles.partnerBox}
                    onPress={() => router.push('/admin/login')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>
                      {tr('เข้าสู่ระบบผู้ดูแลระบบ (Admin Portal)', 'Admin Portal Sign In')}
                    </Text>
                    <Text style={styles.partnerBoxLink}>
                      {tr('ไปยังหน้าเข้าสู่ระบบแอดมิน (/admin/login) →', 'Go to Admin Sign In (/admin/login) →')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              /* ==================== UBER-STYLE REGISTER FLOW ==================== */
              <View style={styles.formBlock}>
                {(canShowAppleAuth || canShowGoogleAuth) ? (
                  <>
                    <Text style={styles.registerNote}>
                      {canShowAppleAuth
                        ? tr(
                            'เลือกผูกบัญชีด่วนด้วย Apple / Google แบบ 1 แตะ หรือสมัครด้วยอีเมล/เบอร์โทรด้านล่าง',
                            'Sign up in 1 tap with Apple or Google, or register below with email or phone.'
                          )
                        : tr(
                            'เลือกผูกบัญชีด่วนด้วย Google แบบ 1 แตะ หรือสมัครด้วยอีเมล/เบอร์โทรด้านล่าง',
                            'Sign up in 1 tap with Google, or register below with email or phone.'
                          )}
                    </Text>

                    {/* 1-Tap Quick Social Signup (Apple above Google per Apple HIG) */}
                    <View style={styles.stackedActions}>
                      {canShowAppleAuth && (
                        <TouchableOpacity
                          style={[
                            styles.appleActionBtn,
                            (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                          ]}
                          onPress={handleAppleLogin}
                          disabled={loading || Boolean(oauthLoadingProvider)}
                          activeOpacity={0.8}
                        >
                          {oauthLoadingProvider === 'apple' ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <AppleLogoIcon color="#FFFFFF" />
                          )}
                          <Text style={styles.appleActionText}>
                            {oauthLoadingProvider === 'apple'
                              ? tr('กำลังยืนยันตัวตนด้วย Apple...', 'Signing in with Apple...')
                              : tr('ดำเนินการต่อด้วย Apple', 'Continue with Apple')}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {canShowGoogleAuth && (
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
                              ? tr('กำลังเชื่อมต่อบัญชี Google...', 'Connecting Google...')
                              : tr('สมัครด่วนด้วย Google (Gmail)', 'Quick Sign Up with Google')}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <View style={styles.dividerRow}>
                      <View style={styles.dividerHairline} />
                      <Text style={styles.dividerLabel}>{tr('หรือสมัครด้วยอีเมล / เบอร์โทร', 'Or sign up with email / phone')}</Text>
                      <View style={styles.dividerHairline} />
                    </View>
                  </>
                ) : (
                  <Text style={styles.registerNote}>
                    {tr(
                      'สมัครสมาชิกด้วยอีเมลหรือเบอร์โทรศัพท์ของคุณด้านล่าง',
                      'Create your account with email or phone number below.'
                    )}
                  </Text>
                )}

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
                      {tr('ใช้อีเมล (ไม่ต้องใส่เบอร์)', 'Use Email (phone optional)')}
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
                      {tr('ใช้เบอร์โทรศัพท์', 'Use Phone Number')}
                    </Text>
                  </TouchableOpacity>
                </View>

                {selectedRole === 'merchant' && (
                  <TouchableOpacity
                    style={[styles.partnerBox, { marginBottom: 14, marginTop: 0 }]}
                    onPress={() => router.push('/(auth)/merchant-register')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>
                      {tr('เปิดร้านอาหารพาร์ทเนอร์กับ Dumri', 'Become a Dumri Merchant Partner')}
                    </Text>
                    <Text style={styles.partnerBoxSub}>
                      {tr(
                        'GP แบบขั้นบันได (5% / 7% / 10%) พร้อมระบุพิกัดร้านและบัญชีรับเงินโอน',
                        'Tiered GP (5% / 7% / 10%) with store location & payout setup'
                      )}
                    </Text>
                    <Text style={styles.partnerBoxLink}>
                      {tr('กรอกใบสมัครเปิดร้านค้า & ดูสัญญา GP →', 'Apply as Merchant & View GP Terms →')}
                    </Text>
                  </TouchableOpacity>
                )}

                {selectedRole === 'rider' && (
                  <TouchableOpacity
                    style={[styles.partnerBox, { marginBottom: 14, marginTop: 0 }]}
                    onPress={() => router.push('/(auth)/rider-register')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.partnerBoxTitle}>
                      {tr('สมัครเป็นไรเดอร์พาร์ทเนอร์ Dumri', 'Become a Dumri Rider Partner')}
                    </Text>
                    <Text style={styles.partnerBoxSub}>
                      {tr(
                        'รับค่าส่ง 100% ไม่หัก GP สะสมโบนัสพิเศษ และเบิกถอนเงิน On-Demand ได้ทุกวัน',
                        'Earn 100% of delivery fees with daily on-demand withdrawals'
                      )}
                    </Text>
                    <Text style={styles.partnerBoxLink}>
                      {tr('กรอกใบสมัครไรเดอร์ & ดูสัญญาไรเดอร์ →', 'Apply as Rider & View Terms →')}
                    </Text>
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
                    placeholder={tr('ชื่อ-นามสกุลจริง', 'Full name')}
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
                      accessibilityLabel={tr('ล้างชื่อ-นามสกุล', 'Clear full name')}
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
                      placeholder={tr('อีเมล เช่น name@gmail.com *', 'Email e.g. name@gmail.com *')}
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
                        accessibilityLabel={tr('ล้างอีเมล', 'Clear email')}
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
                          ? tr('เบอร์โทรศัพท์ (ไม่บังคับ)', 'Phone number (optional)')
                          : tr('เบอร์โทรศัพท์มือถือ (08xxxxxxxx) *', 'Mobile number (08xxxxxxxx) *')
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
                        accessibilityLabel={tr('ล้างเบอร์โทรศัพท์', 'Clear phone number')}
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
                      placeholder={tr('อีเมล (ไม่บังคับ)', 'Email (optional)')}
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
                        accessibilityLabel={tr('ล้างอีเมล', 'Clear email')}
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
                    placeholder={tr('กำหนดรหัสผ่าน (อย่างน้อย 6 ตัวอักษร)', 'Create password (at least 6 characters)')}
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
                    <Text style={styles.primaryCtaText}>{tr('สร้างบัญชีผู้ใช้', 'Create Account')}</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryLinkRow}
                  onPress={() => setMode('login')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.secondaryLinkMuted}>
                    {tr('มีบัญชีอยู่แล้ว? ', 'Already have an account? ')}
                    <Text style={styles.secondaryLinkStrong}>{tr('เข้าสู่ระบบที่นี่', 'Sign in here')}</Text>
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Uber-style SMS & Notification Consent Paragraph */}
            <Text style={styles.consentParagraph}>
              {tr(
                'การดำเนินการต่อ แสดงว่าคุณยินยอมให้ Dumri และพาร์ทเนอร์ติดต่อผ่านการโทร ข้อความ SMS หรือการแจ้งเตือนในแอปไปยังหมายเลขหรืออีเมลที่ระบุ เพื่อยืนยันตัวตนและอัปเดตสถานะการให้บริการ',
                'By continuing, you consent to receive calls, SMS messages, or in-app notifications from Dumri and its partners for verification and service status updates.'
              )}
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
                  accessibilityLabel={tr('ย้อนกลับ', 'Back')}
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
                  <Text style={styles.adminTextLinkLabel}>
                    {tr('สำหรับผู้ดูแลระบบ (Admin) →', 'For Admins →')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Uber-style Bottom Legal & PDPA Terms Footer */}
            <Text style={styles.legalFooter}>
              {tr('ระบบนี้คุ้มครองข้อมูลตามมาตรฐาน PDPA โดยอยู่ภายใต้ ', 'Protected under PDPA standards, subject to ')}{' '}
              <Text
                style={styles.legalLink}
                onPress={() => {
                  setPolicyTab('privacy');
                  setPolicyModalVisible(true);
                }}
              >
                {tr('นโยบายความเป็นส่วนตัว', 'Privacy Policy')}
              </Text>{' '}
              {tr('และ', 'and')}{' '}
              <Text
                style={styles.legalLink}
                onPress={() => {
                  setPolicyTab('terms');
                  setPolicyModalVisible(true);
                }}
              >
                {tr('ข้อกำหนดการให้บริการ', 'Terms of Service')}
              </Text>{' '}
              {tr('ของ Dumri', 'of Dumri')}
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
  appleActionBtn: {
    height: 52,
    borderRadius: 10,
    backgroundColor: '#000000',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  appleActionText: {
    fontSize: 15,
    color: '#FFFFFF',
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
