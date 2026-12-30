import React, { useState, useEffect, useRef } from 'react';
import Svg, { Defs, LinearGradient, Stop, Rect, Path } from 'react-native-svg';
import {
  Animated,
  Easing,
  View,
  Text,
  Image,
  TextInput,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  type LayoutChangeEvent,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth, type OAuthProviderKey } from '../../src/context/AuthContext';
import { useUserLocation, isLocatingPlaceholder } from '../../src/utils/userLocation';
import { showAlert } from '../../src/utils/alert';
import { TabIcon } from '../../src/components/TabIcon';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DumriLogoWordmark } from '../../src/components/CustomerGrabIcons';
import { DumriPolicyModal, type PolicyTab } from '../../src/components/DumriPolicyModal';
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

function PinVectorIcon({ color = '#CA8A04', size = 13 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill={color}
        d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"
      />
    </Svg>
  );
}

function ValidCheckBadge() {
  return (
    <View style={iconStyles.validCheckCircle}>
      <Svg width={11} height={11} viewBox="0 0 20 20">
        <Path
          d="M4 10.5l4 4 8-8.5"
          stroke="#FFFFFF"
          strokeWidth={2.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    </View>
  );
}

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface FloatingFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  focused: boolean;
  onFocus: () => void;
  onBlur: () => void;
  leftPrefix?: React.ReactNode;
  rightAdornment?: React.ReactNode;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'phone-pad' | 'email-address';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  maxLength?: number;
  editable?: boolean;
  autoComplete?: any;
  textContentType?: any;
  onSubmitEditing?: () => void;
  inputProps?: Record<string, any>;
  containerStyle?: any;
}

/**
 * Floating Animated Label Input (Warm Gold Floating Sheet style).
 * Lifts label cleanly via native transform without clipping tall Thai vowels/tone marks.
 */
function FloatingField({
  label,
  value,
  onChangeText,
  focused,
  onFocus,
  onBlur,
  leftPrefix,
  rightAdornment,
  secureTextEntry,
  keyboardType = 'default',
  autoCapitalize = 'none',
  maxLength,
  editable = true,
  autoComplete = 'off',
  textContentType,
  onSubmitEditing,
  inputProps,
  containerStyle,
}: FloatingFieldProps) {
  const isFloated = focused || value.length > 0;
  const floatAnim = useRef(new Animated.Value(isFloated ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(floatAnim, {
      toValue: isFloated ? 1 : 0,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [isFloated, floatAnim]);

  const translateY = floatAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -13],
  });
  const scale = floatAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.82],
  });
  const webInputReset = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null;

  return (
    <View
      style={[
        styles.floatingBox,
        focused && styles.floatingBoxFocused,
        containerStyle,
      ]}
    >
      {leftPrefix ? <View style={styles.floatingPrefix}>{leftPrefix}</View> : null}
      <View style={styles.floatingInputArea}>
        <Animated.Text
          pointerEvents="none"
          numberOfLines={1}
          style={[
            styles.floatingLabel,
            {
              color: focused ? '#A16207' : isFloated ? '#78716C' : '#64748B',
              transform: [{ translateY }, { scale }],
            },
            focused && styles.floatingLabelFocused,
          ]}
        >
          {label}
        </Animated.Text>
        <TextInput
          style={[styles.floatingTextInput, webInputReset]}
          value={value}
          onChangeText={onChangeText}
          onFocus={onFocus}
          onBlur={onBlur}
          secureTextEntry={secureTextEntry}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          maxLength={maxLength}
          editable={editable}
          autoComplete={autoComplete}
          textContentType={textContentType}
          autoCorrect={false}
          onSubmitEditing={onSubmitEditing}
          placeholder=""
          {...(Platform.OS === 'web' ? (inputProps || {}) : {})}
        />
      </View>
      {rightAdornment ? <View style={styles.floatingRight}>{rightAdornment}</View> : null}
    </View>
  );
}

/**
 * Gold Gradient Shimmer & Tactile Spring Primary Button.
 */
function GoldShimmerButton({
  label,
  loading,
  disabled,
  onPress,
}: {
  label: string;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const pressScale = useRef(new Animated.Value(1)).current;
  const shimmerX = useRef(new Animated.Value(-160)).current;
  const [btnWidth, setBtnWidth] = useState(300);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerX, {
          toValue: -160,
          duration: 0,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(shimmerX, {
          toValue: btnWidth + 160,
          duration: 1450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.delay(2200),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [btnWidth, shimmerX]);

  const handlePressIn = () => {
    Animated.spring(pressScale, {
      toValue: 0.972,
      speed: 40,
      bounciness: 4,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(pressScale, {
      toValue: 1,
      speed: 35,
      bounciness: 6,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  return (
    <Animated.View style={{ transform: [{ scale: pressScale }] }}>
      <Pressable
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled || loading}
        onLayout={(e: LayoutChangeEvent) => {
          const w = e.nativeEvent.layout.width;
          if (w > 40) setBtnWidth(w);
        }}
        style={({ pressed }) => [
          styles.goldCtaBtn,
          (disabled || loading) && styles.goldCtaDisabled,
          pressed && !disabled && !loading && { opacity: 0.96 },
        ]}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Svg
          width="100%"
          height="100%"
          preserveAspectRatio="none"
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          <Defs>
            <LinearGradient id="dumriGoldCtaGrad" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#F5B800" />
              <Stop offset="0.52" stopColor="#FACC15" />
              <Stop offset="1" stopColor="#D99B00" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#dumriGoldCtaGrad)" />
        </Svg>
        {!loading && !disabled && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.shimmerStreak,
              {
                transform: [{ translateX: shimmerX }, { rotate: '18deg' }],
              },
            ]}
          />
        )}
        {loading ? (
          <ActivityIndicator color="#0A0A0A" />
        ) : (
          <Text style={styles.goldCtaText}>{label}</Text>
        )}
      </Pressable>
    </Animated.View>
  );
}

const STORAGE_KEY_OAUTH_RETURN_ROUTE = 'dumri_oauth_return_route';

const BLOCKED_RETURN_PATHNAMES = new Set([
  '/admin/login',
  '/(auth)/login',
  '/(auth)/register',
  '/(auth)/forgot-password',
  '/(auth)/verify-otp',
  '/pending-approval',
]);

function isSafeOAuthReturnRoute(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim();
  if (!candidate || !candidate.startsWith('/') || candidate.startsWith('//')) return null;
  if (/[\r\n\\]/.test(candidate)) return null;
  const lower = candidate.toLowerCase();
  if (lower.startsWith('http') || lower.includes('://')) return null;
  if (lower === '/auth' || lower.startsWith('/auth/')) return null;
  const pathOnly = candidate.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  if (BLOCKED_RETURN_PATHNAMES.has(pathOnly)) return null;
  return candidate;
}

function isReturnRouteAllowedForRole(route: string, role: string): boolean {
  const pathOnly = route.split('?')[0].split('#')[0];
  if (pathOnly.startsWith('/(admin)')) return role === 'admin';
  if (pathOnly.startsWith('/(merchant)')) return role === 'merchant';
  if (pathOnly.startsWith('/(rider)')) return role === 'rider';
  if (pathOnly.startsWith('/(customer)')) return role === 'customer';
  if (pathOnly === '/(auth)/merchant-register') return role === 'merchant';
  if (pathOnly === '/(auth)/rider-register') return role === 'rider';
  if (
    ['/checkout', '/cart', '/shop', '/laundry', '/ride', '/order', '/laundry-order'].some(
      (p) => pathOnly === p || pathOnly.startsWith(`${p}/`)
    )
  ) {
    return role === 'customer';
  }
  return true;
}

export default function LoginScreen({ initialMode }: { initialMode?: 'login' | 'register' } = {}) {
  const router = useRouter();
  const params = useLocalSearchParams<{
    mode?: 'login' | 'register';
    phone?: string;
    role?: string;
    returnTo?: string;
    next?: string;
  }>();
  const rawReturnParam = Array.isArray(params.returnTo)
    ? params.returnTo[0]
    : params.returnTo || (Array.isArray(params.next) ? params.next[0] : params.next);
  const safeReturnRouteParam = isSafeOAuthReturnRoute(rawReturnParam);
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
  const [modeSwitchTrackWidth, setModeSwitchTrackWidth] = useState<number>(0);
  const modeSlideAnim = useRef(
    new Animated.Value((initialMode || (params.mode === 'register' ? 'register' : 'login')) === 'register' ? 1 : 0)
  ).current;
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
    canShowPhoneOtp,
    registerCustomUser,
    signOut,
  } = useAuth();
  const pendingRegisterPrefillRef = useRef<{ method: 'phone' | 'email'; value: string } | null>(null);
  const isSubmittingAuthRef = useRef(false);
  const effectiveRole = isSingleRoleApp ? getDefaultRoleForCurrentApp() : selectedRole;
  const { locationName, refreshLocation } = useUserLocation({ autoDetect: effectiveRole === 'customer' });

  useEffect(() => {
    Animated.spring(modeSlideAnim, {
      toValue: mode === 'register' ? 1 : 0,
      speed: 24,
      bounciness: 5,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [mode, modeSlideAnim]);

  useEffect(() => {
    if (safeReturnRouteParam) {
      void AsyncStorage.setItem(STORAGE_KEY_OAUTH_RETURN_ROUTE, safeReturnRouteParam).catch(() => {});
    }
  }, [safeReturnRouteParam]);

  const consumeSafeReturnRoute = async (role: string): Promise<string | null> => {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY_OAUTH_RETURN_ROUTE);
      if (stored !== null) {
        await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE).catch(() => {});
      }
      const safe = isSafeOAuthReturnRoute(stored || safeReturnRouteParam);
      if (safe && isReturnRouteAllowedForRole(safe, role)) {
        return safe;
      }
    } catch {}
    return null;
  };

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
    if (isSubmittingAuthRef.current) return;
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

    isSubmittingAuthRef.current = true;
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

      if (authedProfile.status === 'suspended' || authedProfile.status === 'banned') {
        await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE).catch(() => {});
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

      const returnTarget = await consumeSafeReturnRoute(authedProfile.role);
      if (returnTarget) {
        router.replace(returnTarget as any);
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
      isSubmittingAuthRef.current = false;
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
      if (safeReturnRouteParam) {
        await AsyncStorage.setItem(STORAGE_KEY_OAUTH_RETURN_ROUTE, safeReturnRouteParam).catch(() => {});
      }
      const authedProfile = await signInWithOAuthProvider(provider, effectiveRole);
      if (authedProfile) {
        if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
          await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE).catch(() => {});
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
        if (authedProfile.status === 'suspended' || authedProfile.status === 'banned') {
          await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE).catch(() => {});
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
        const returnTarget = await consumeSafeReturnRoute(authedProfile.role);
        if (returnTarget) {
          router.replace(returnTarget as any);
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
      if (safeReturnRouteParam) {
        await AsyncStorage.setItem(STORAGE_KEY_OAUTH_RETURN_ROUTE, safeReturnRouteParam).catch(() => {});
      }
      const authedProfile = await signInWithApple(effectiveRole);
      if (authedProfile) {
        if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
          await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE).catch(() => {});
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
        if (authedProfile.status === 'suspended' || authedProfile.status === 'banned') {
          await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE).catch(() => {});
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
        const returnTarget = await consumeSafeReturnRoute(authedProfile.role);
        if (returnTarget) {
          router.replace(returnTarget as any);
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
    const otpParams: Record<string, string> = { role: safeRole };
    if (loginPhone.trim()) {
      otpParams.phone = loginPhone.trim();
    }
    if (safeReturnRouteParam) {
      otpParams.returnTo = safeReturnRouteParam;
    }
    router.push({
      pathname: '/(auth)/verify-otp',
      params: otpParams,
    });
  };

  const handleRegister = async () => {
    if (isSubmittingAuthRef.current) return;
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

    isSubmittingAuthRef.current = true;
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
                void consumeSafeReturnRoute(newProf.role).then((returnTarget) => {
                  router.replace((returnTarget || '/(customer)') as any);
                });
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
      isSubmittingAuthRef.current = false;
      setLoading(false);
    }
  };

  const getTimeGreeting = () => {
    if (effectiveRole === 'merchant') {
      return tr('สวัสดีพาร์ทเนอร์ร้านค้าดำริ', 'Welcome, Dumri Merchant');
    }
    if (effectiveRole === 'rider') {
      return tr('สวัสดีพาร์ทเนอร์ไรเดอร์ดำริ', 'Welcome, Dumri Rider');
    }
    if (effectiveRole === 'admin') {
      return tr('เข้าสู่ระบบผู้ดูแลระบบดำริ', 'Dumri Admin Portal');
    }
    const hour = new Date().getHours();
    if (hour < 11) return tr('สวัสดีตอนเช้า รับอะไรดีครับ', 'Good morning! Hungry yet?');
    if (hour < 14) return tr('มื้อเที่ยงร้อนๆ ส่งไวถึงบ้าน', 'Hot lunch, delivered fast');
    if (hour < 18) return tr('สวัสดีตอนบ่าย พักเติมพลังกัน', 'Afternoon snack time?');
    return tr('สวัสดีตอนเย็น มื้อค่ำสั่งเลย', 'Good evening! Order dinner');
  };

  const getRoleSubtitle = () => {
    if (effectiveRole === 'merchant') {
      return tr('จัดการร้านค้าและรับออเดอร์สดได้ทันที', 'Manage your store & live orders seamlessly');
    }
    if (effectiveRole === 'rider') {
      return tr('รับงานในพื้นที่ ค่าส่งเต็ม 100% ไม่หัก GP', 'Accept local jobs and keep 100% of delivery fees');
    }
    if (effectiveRole === 'admin') {
      return tr('สำหรับทีมผู้ดูแลระบบที่ได้รับอนุญาตเท่านั้น', 'Authorized Dumri operations team only');
    }
    return tr('สั่งอาหารร้อนๆ จากร้านใกล้บ้าน ส่งไวเป็นธรรม', 'Fresh local food delivered fairly to your door');
  };

  const getValuePillText = () => {
    if (effectiveRole === 'merchant') {
      return tr('GP เริ่มต้น 3% (3% / 7% / 10%) • โอนยอดสุทธิโปร่งใส', 'Fair 3% GP (3% / 7% / 10%) • Transparent payouts');
    }
    if (effectiveRole === 'rider') {
      return tr('รับค่าส่งเต็ม 100% • สะสมโบนัสทุกเที่ยว', 'Keep 100% delivery fee • Bonus on trips');
    }
    if (effectiveRole === 'admin') {
      return tr('DUMRI BACK • ควบคุมและตรวจสอบความปลอดภัย', 'DUMRI BACK • Verified access');
    }
    return tr('ค่าส่งเริ่ม 15฿ • ไม่บวกค่าอาหารเพิ่ม', 'From ฿15 delivery • Fair menu prices');
  };

  const loginPhoneDigits = loginPhone.replace(/[^0-9]/g, '');
  const isLoginPhoneValid = loginPhoneDigits.length >= 9 && loginPhoneDigits.length <= 10;
  const isLoginEmailValid =
    loginEmail.trim().includes('@') && (loginEmail.trim().split('@')[1] || '').includes('.');
  const regPhoneDigits = regPhone.replace(/[^0-9]/g, '');
  const isRegPhoneValid = regPhoneDigits.length >= 9 && regPhoneDigits.length <= 10;
  const isRegEmailValid =
    regEmail.trim().includes('@') && (regEmail.trim().split('@')[1] || '').includes('.');

  const thumbWidth = modeSwitchTrackWidth > 8 ? (modeSwitchTrackWidth - 8) / 2 : 0;
  const modeTranslateX = modeSlideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, thumbWidth],
  });

  if (isSingleRoleApp && APP_VARIANT === 'admin') {
    return null;
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <StatusBar style="dark" />

      {/* Warm Gold Top Gradient Backdrop (Design 2 — Warm Gold Floating Sheet) */}
      <View style={styles.topGradientBackdrop} pointerEvents="none">
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="dumriWarmGoldBackdrop" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#FEF3C7" stopOpacity="1" />
              <Stop offset="0.58" stopColor="#FFFBEB" stopOpacity="1" />
              <Stop offset="1" stopColor="#F8FAFC" stopOpacity="1" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#dumriWarmGoldBackdrop)" />
        </Svg>
      </View>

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
            {/* Top Brand Row: Gold Coin Emblem + Official Dumri Wordmark (Yellow dot on 'i') */}
            <View style={styles.topBrandRow}>
              <TouchableOpacity
                style={styles.brandLockup}
                onPress={() => {
                  if (isRoleAllowedInCurrentApp('customer')) {
                    router.replace('/(customer)');
                  }
                }}
                activeOpacity={isRoleAllowedInCurrentApp('customer') ? 0.8 : 1}
                accessibilityLabel={tr('โลโก้ Dumri', 'Dumri logo')}
              >
                <DumriLogoWordmark size={28} dotColor="#FACC15" />
                {isSingleRoleApp && APP_VARIANT_META.badgeText ? (
                  <View
                    style={[
                      styles.variantBadgePill,
                      (APP_VARIANT === 'merchant' || APP_VARIANT === 'admin') &&
                        styles.variantBadgePillDark,
                    ]}
                  >
                    <Text
                      style={[
                        styles.variantBadgeText,
                        (APP_VARIANT === 'merchant' || APP_VARIANT === 'admin') &&
                          styles.variantBadgeTextDark,
                      ]}
                    >
                      {APP_VARIANT_META.badgeText}
                    </Text>
                  </View>
                ) : null}
              </TouchableOpacity>

              {(effectiveRole === 'customer' || !isSingleRoleApp) && (
                <View style={styles.topRightRow}>
                  {effectiveRole === 'customer' && (
                    <TouchableOpacity
                      style={styles.locationChip}
                      onPress={() => refreshLocation(true)}
                      activeOpacity={0.7}
                      accessibilityLabel={tr('อัปเดตตำแหน่งปัจจุบัน', 'Refresh current location')}
                    >
                      <PinVectorIcon color="#CA8A04" size={13} />
                      <Text style={styles.locationChipText} numberOfLines={1}>
                        {isLocatingPlaceholder(locationName)
                          ? tr('กำลังจับพิกัด...', 'Locating...')
                          : locationName}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <LanguageTogglePill compact />
                </View>
              )}
            </View>

            {/* Warm Time-of-Day Greeting & Fair-Platform Value Capsule */}
            <View style={styles.greetingBlock}>
              <Text style={styles.greetingHeading}>{getTimeGreeting()}</Text>
              <Text style={styles.greetingSub}>{getRoleSubtitle()}</Text>
              <View style={styles.valueCapsule}>
                <View style={styles.valueLiveDot} />
                <Text style={styles.valueCapsuleText}>{getValuePillText()}</Text>
              </View>
            </View>

            {/* ==================== FLOATING WHITE SHEET CARD ==================== */}
            <View style={styles.floatingSheet}>
              {/* Animated Mode Morph Switch (Login <-> Register) */}
              {effectiveRole !== 'admin' && (
                <View
                  style={styles.modeSwitchTrack}
                  onLayout={(e: LayoutChangeEvent) => {
                    const w = e.nativeEvent.layout.width;
                    if (w > 0 && Math.abs(w - modeSwitchTrackWidth) > 1) {
                      setModeSwitchTrackWidth(w);
                    }
                  }}
                >
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.modeSwitchThumb,
                      {
                        width: thumbWidth > 0 ? thumbWidth : '48%',
                        transform: [{ translateX: modeTranslateX }],
                      },
                    ]}
                  />
                  <TouchableOpacity
                    style={styles.modeSwitchTab}
                    onPress={() => setMode('login')}
                    activeOpacity={0.85}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: mode === 'login' }}
                  >
                    <Text
                      style={[
                        styles.modeSwitchText,
                        mode === 'login' && styles.modeSwitchTextActive,
                      ]}
                    >
                      {tr('เข้าสู่ระบบ', 'Sign in')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.modeSwitchTab}
                    onPress={() => {
                      if (selectedRole === 'admin') setSelectedRole('customer');
                      setMode('register');
                    }}
                    activeOpacity={0.85}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: mode === 'register' }}
                  >
                    <Text
                      style={[
                        styles.modeSwitchText,
                        mode === 'register' && styles.modeSwitchTextActive,
                      ]}
                    >
                      {tr('สมัครสมาชิก', 'Create account')}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Minimalist role pills (unified dev/web mode only) */}
              {!isSingleRoleApp ? (
                <View style={styles.roleBlock}>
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
                  <Text style={styles.roleHelperText}>
                    {tr(
                      '1 เบอร์โทรใช้สมัครและเข้าใช้งานได้ทุกประเภทบัญชี เลือกประเภทด้านบน',
                      'One phone number works across every account type. Pick your role above.'
                    )}
                  </Text>
                </View>
              ) : null}

              {mode === 'login' ? (
                /* ==================== LOGIN FORM ==================== */
                <View style={styles.formBlock}>
                  <FloatingField
                    label={
                      loginMethod === 'phone'
                        ? tr('เบอร์โทรศัพท์ (+66)', 'Phone number (+66)')
                        : tr('อีเมล เช่น name@example.com', 'Email e.g. name@example.com')
                    }
                    value={loginMethod === 'phone' ? loginPhone : loginEmail}
                    onChangeText={(txt) => {
                      if (loginMethod === 'phone') {
                        setLoginPhone(txt);
                      } else {
                        setLoginEmail(txt);
                      }
                    }}
                    focused={focusedField === 'identifier'}
                    onFocus={() => setFocusedField('identifier')}
                    onBlur={() => setFocusedField(null)}
                    keyboardType={loginMethod === 'phone' ? 'phone-pad' : 'email-address'}
                    maxLength={loginMethod === 'phone' ? 10 : undefined}
                    editable={!loading}
                    leftPrefix={
                      loginMethod === 'phone' ? (
                        <View style={styles.phonePrefixWrap}>
                          <ThaiFlagIcon />
                          <Text style={styles.prefixText}>+66</Text>
                        </View>
                      ) : (
                        <MailIcon />
                      )
                    }
                    rightAdornment={
                      <View style={styles.rightControlsRow}>
                        {loginMethod === 'phone' && isLoginPhoneValid ? (
                          <ValidCheckBadge />
                        ) : loginMethod === 'email' && isLoginEmailValid ? (
                          <ValidCheckBadge />
                        ) : null}
                        {((loginMethod === 'phone' && loginPhone.length > 0) ||
                          (loginMethod === 'email' && loginEmail.length > 0)) &&
                        !loading ? (
                          <TouchableOpacity
                            style={styles.clearBtn}
                            onPress={() =>
                              loginMethod === 'phone' ? setLoginPhone('') : setLoginEmail('')
                            }
                            activeOpacity={0.7}
                            accessibilityLabel={tr('ล้างข้อมูล', 'Clear input')}
                          >
                            <TabIcon name="close" size={13} color="#64748B" />
                          </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity
                          style={styles.switchMethodPill}
                          onPress={() => setLoginMethod(loginMethod === 'phone' ? 'email' : 'phone')}
                          disabled={loading || Boolean(oauthLoadingProvider)}
                          activeOpacity={0.75}
                          accessibilityLabel={
                            loginMethod === 'phone'
                              ? tr('สลับใช้อีเมล', 'Switch to email')
                              : tr('สลับใช้เบอร์โทรศัพท์', 'Switch to phone')
                          }
                        >
                          <Text style={styles.switchMethodPillText}>
                            {loginMethod === 'phone' ? tr('อีเมล', 'Email') : tr('เบอร์โทร', 'Phone')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    }
                    inputProps={{
                      name: loginMethod === 'phone' ? 'dumri_login_phone_clean' : 'dumri_login_email_clean',
                      id: loginMethod === 'phone' ? 'dumri_login_phone_clean' : 'dumri_login_email_clean',
                      autoComplete: 'off',
                      'data-lpignore': 'true',
                      'data-1p-ignore': 'true',
                    }}
                  />

                  <FloatingField
                    label={tr('รหัสผ่าน', 'Password')}
                    value={loginPassword}
                    onChangeText={setLoginPassword}
                    focused={focusedField === 'password'}
                    onFocus={() => setFocusedField('password')}
                    onBlur={() => setFocusedField(null)}
                    secureTextEntry={!showPassword}
                    editable={!loading}
                    autoComplete="new-password"
                    onSubmitEditing={handleLogin}
                    containerStyle={styles.fieldGap}
                    rightAdornment={
                      <View style={styles.rightControlsRow}>
                        {loginPassword.length > 0 && !loading ? (
                          <TouchableOpacity
                            style={styles.clearBtn}
                            onPress={() => setLoginPassword('')}
                            activeOpacity={0.7}
                            accessibilityLabel={tr('ล้างรหัสผ่าน', 'Clear password')}
                          >
                            <TabIcon name="close" size={13} color="#64748B" />
                          </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity
                          style={styles.eyeToggleBtn}
                          onPress={() => setShowPassword(!showPassword)}
                          activeOpacity={0.7}
                          accessibilityLabel={
                            showPassword
                              ? tr('ซ่อนรหัสผ่าน', 'Hide password')
                              : tr('แสดงรหัสผ่าน', 'Show password')
                          }
                        >
                          <EyeIcon visible={showPassword} />
                        </TouchableOpacity>
                      </View>
                    }
                    inputProps={{
                      name: 'dumri_login_password_clean',
                      id: 'dumri_login_password_clean',
                      autoComplete: 'new-password',
                      'data-lpignore': 'true',
                      'data-1p-ignore': 'true',
                    }}
                  />

                  {/* Quick Utility Row: SMS OTP (auto-shown once Supabase Phone OTP is enabled) & Forgot Password */}
                  <View style={styles.utilityRow}>
                    {effectiveRole !== 'admin' && canShowPhoneOtp ? (
                      <TouchableOpacity
                        style={styles.otpLinkBtn}
                        onPress={handlePhoneOtpLogin}
                        disabled={loading || Boolean(oauthLoadingProvider)}
                        activeOpacity={0.75}
                      >
                        <PhoneSmsIcon />
                        <Text style={styles.otpLinkText}>
                          {tr('เข้าด้วยรหัส OTP', 'Use SMS OTP')}
                        </Text>
                      </TouchableOpacity>
                    ) : (
                      <View />
                    )}

                    <TouchableOpacity
                      style={styles.forgotLinkBtn}
                      onPress={() => router.push('/(auth)/forgot-password')}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.forgotLinkText}>
                        {tr('ลืมรหัสผ่าน?', 'Forgot password?')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {/* Gold Gradient Shimmer & Spring Primary CTA */}
                  <GoldShimmerButton
                    label={tr('เข้าสู่ระบบ', 'Sign in')}
                    loading={loading}
                    disabled={Boolean(oauthLoadingProvider)}
                    onPress={handleLogin}
                  />

                  {/* Compact Social Sign-In Row (Apple strictly before Google per Apple HIG) */}
                  {effectiveRole !== 'admin' && (canShowAppleAuth || canShowGoogleAuth) && (
                    <>
                      <View style={styles.dividerRow}>
                        <View style={styles.dividerHairline} />
                        <Text style={styles.dividerLabel}>
                          {tr('หรือดำเนินการต่อด้วย', 'or continue with')}
                        </Text>
                        <View style={styles.dividerHairline} />
                      </View>

                      <View style={styles.socialRow}>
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
                                ? tr('กำลังเชื่อมต่อ...', 'Connecting...')
                                : canShowGoogleAuth
                                  ? 'Apple'
                                  : tr('ดำเนินการต่อด้วย Apple', 'Continue with Apple')}
                            </Text>
                          </TouchableOpacity>
                        )}

                        {canShowGoogleAuth && (
                          <TouchableOpacity
                            style={[
                              styles.googleActionBtn,
                              (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                            ]}
                            onPress={() => handleOAuthLogin('google')}
                            disabled={loading || Boolean(oauthLoadingProvider)}
                            activeOpacity={0.78}
                            accessibilityRole="button"
                            accessibilityLabel={tr('ดำเนินการต่อด้วย Google', 'Continue with Google')}
                          >
                            {oauthLoadingProvider === 'google' ? (
                              <ActivityIndicator size="small" color="#0B192C" />
                            ) : (
                              <GoogleIcon />
                            )}
                            <Text style={styles.googleActionText}>
                              {oauthLoadingProvider === 'google'
                                ? tr('กำลังเชื่อมต่อ...', 'Connecting...')
                                : canShowAppleAuth
                                  ? 'Google'
                                  : tr('ดำเนินการต่อด้วย Google', 'Continue with Google')}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </>
                  )}

                  {/* Contextual Partner / Admin Entry Cards */}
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
                          'สัญญา GP แบบขั้นบันได (3% / 7% / 10%) • โอนยอดสุทธิโปร่งใส',
                          'Fair tiered GP (3% / 7% / 10%) • Net payouts on your schedule'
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
                /* ==================== REGISTER FORM ==================== */
                <View style={styles.formBlock}>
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
                        {tr('ใช้อีเมล', 'Use Email')}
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
                        {tr('ใช้เบอร์โทรศัพท์', 'Use Phone')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {selectedRole === 'merchant' && (
                    <TouchableOpacity
                      style={[styles.partnerBox, styles.partnerBoxCompact]}
                      onPress={() => router.push('/(auth)/merchant-register')}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.partnerBoxTitle}>
                        {tr('เปิดร้านอาหารพาร์ทเนอร์กับ Dumri', 'Become a Dumri Merchant Partner')}
                      </Text>
                      <Text style={styles.partnerBoxLink}>
                        {tr('กรอกใบสมัครเปิดร้านค้า & ดูสัญญา GP →', 'Apply as Merchant & View GP Terms →')}
                      </Text>
                    </TouchableOpacity>
                  )}

                  {selectedRole === 'rider' && (
                    <TouchableOpacity
                      style={[styles.partnerBox, styles.partnerBoxCompact]}
                      onPress={() => router.push('/(auth)/rider-register')}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.partnerBoxTitle}>
                        {tr('สมัครเป็นไรเดอร์พาร์ทเนอร์ Dumri', 'Become a Dumri Rider Partner')}
                      </Text>
                      <Text style={styles.partnerBoxLink}>
                        {tr('กรอกใบสมัครไรเดอร์ & ดูสัญญาไรเดอร์ →', 'Apply as Rider & View Terms →')}
                      </Text>
                    </TouchableOpacity>
                  )}

                  {/* Web Decoy Inputs: ป้องกัน Browser Credential Autofill */}
                  {Platform.OS === 'web' && (
                    <View
                      style={{ position: 'absolute', top: -9999, left: -9999, height: 0, width: 0, opacity: 0 }}
                      pointerEvents="none"
                    >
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
                  <FloatingField
                    label={tr('ชื่อ-นามสกุลจริง', 'Full name')}
                    value={fullName}
                    onChangeText={setFullName}
                    focused={focusedField === 'fullName'}
                    onFocus={() => setFocusedField('fullName')}
                    onBlur={() => setFocusedField(null)}
                    autoCapitalize="words"
                    autoComplete="name"
                    textContentType="name"
                    editable={!loading}
                    rightAdornment={
                      fullName.length > 0 && !loading ? (
                        <TouchableOpacity
                          style={styles.clearBtn}
                          onPress={() => setFullName('')}
                          activeOpacity={0.7}
                          accessibilityLabel={tr('ล้างชื่อ-นามสกุล', 'Clear full name')}
                        >
                          <TabIcon name="close" size={13} color="#64748B" />
                        </TouchableOpacity>
                      ) : null
                    }
                    inputProps={{ name: 'dumri_reg_fullname', id: 'dumri_reg_fullname', autoComplete: 'off' }}
                  />

                  {/* 2. อีเมล (บังคับเมื่อเลือกใช้อีเมล) */}
                  {regMethod === 'email' && (
                    <FloatingField
                      label={tr('อีเมล เช่น name@gmail.com *', 'Email e.g. name@gmail.com *')}
                      value={regEmail}
                      onChangeText={setRegEmail}
                      focused={focusedField === 'regEmail'}
                      onFocus={() => setFocusedField('regEmail')}
                      onBlur={() => setFocusedField(null)}
                      keyboardType="email-address"
                      autoComplete="email"
                      textContentType="emailAddress"
                      editable={!loading}
                      containerStyle={styles.fieldGap}
                      leftPrefix={<MailIcon />}
                      rightAdornment={
                        <View style={styles.rightControlsRow}>
                          {isRegEmailValid ? <ValidCheckBadge /> : null}
                          {regEmail.length > 0 && !loading ? (
                            <TouchableOpacity
                              style={styles.clearBtn}
                              onPress={() => setRegEmail('')}
                              activeOpacity={0.7}
                              accessibilityLabel={tr('ล้างอีเมล', 'Clear email')}
                            >
                              <TabIcon name="close" size={13} color="#64748B" />
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      }
                      inputProps={{
                        name: 'dumri_reg_email_primary',
                        id: 'dumri_reg_email_primary',
                        autoComplete: 'off',
                        'data-lpignore': 'true',
                        'data-1p-ignore': 'true',
                      }}
                    />
                  )}

                  {/* 3. เบอร์โทรศัพท์มือถือ */}
                  <FloatingField
                    label={
                      regMethod === 'email'
                        ? tr('เบอร์โทรศัพท์ (ไม่บังคับ)', 'Phone number (optional)')
                        : tr('เบอร์โทรศัพท์มือถือ (08xxxxxxxx) *', 'Mobile number (08xxxxxxxx) *')
                    }
                    value={regPhone}
                    onChangeText={setRegPhone}
                    focused={focusedField === 'regPhone'}
                    onFocus={() => setFocusedField('regPhone')}
                    onBlur={() => setFocusedField(null)}
                    keyboardType="phone-pad"
                    maxLength={10}
                    autoComplete="tel"
                    textContentType="telephoneNumber"
                    editable={!loading}
                    containerStyle={styles.fieldGap}
                    leftPrefix={
                      <View style={styles.phonePrefixWrap}>
                        <ThaiFlagIcon />
                        <Text style={styles.prefixText}>+66</Text>
                      </View>
                    }
                    rightAdornment={
                      <View style={styles.rightControlsRow}>
                        {isRegPhoneValid ? <ValidCheckBadge /> : null}
                        {regPhone.length > 0 && !loading ? (
                          <TouchableOpacity
                            style={styles.clearBtn}
                            onPress={() => setRegPhone('')}
                            activeOpacity={0.7}
                            accessibilityLabel={tr('ล้างเบอร์โทรศัพท์', 'Clear phone number')}
                          >
                            <TabIcon name="close" size={13} color="#64748B" />
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    }
                    inputProps={{ name: 'dumri_reg_phone', id: 'dumri_reg_phone', autoComplete: 'off' }}
                  />

                  {/* 3b. อีเมลเสริม (เมื่อเลือกสมัครด้วยเบอร์โทร) */}
                  {regMethod === 'phone' && (
                    <FloatingField
                      label={tr('อีเมล (ไม่บังคับ)', 'Email (optional)')}
                      value={regEmail}
                      onChangeText={setRegEmail}
                      focused={focusedField === 'regEmail'}
                      onFocus={() => setFocusedField('regEmail')}
                      onBlur={() => setFocusedField(null)}
                      keyboardType="email-address"
                      autoComplete="off"
                      textContentType="none"
                      editable={!loading}
                      containerStyle={styles.fieldGap}
                      leftPrefix={<MailIcon />}
                      rightAdornment={
                        <View style={styles.rightControlsRow}>
                          {isRegEmailValid ? <ValidCheckBadge /> : null}
                          {regEmail.length > 0 && !loading ? (
                            <TouchableOpacity
                              style={styles.clearBtn}
                              onPress={() => setRegEmail('')}
                              activeOpacity={0.7}
                              accessibilityLabel={tr('ล้างอีเมล', 'Clear email')}
                            >
                              <TabIcon name="close" size={13} color="#64748B" />
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      }
                      inputProps={{
                        name: 'dumri_reg_email_new',
                        id: 'dumri_reg_email_new',
                        autoComplete: 'off',
                        'data-lpignore': 'true',
                        'data-1p-ignore': 'true',
                        'data-form-type': 'other',
                      }}
                    />
                  )}

                  {/* 4. รหัสผ่าน */}
                  <FloatingField
                    label={tr('กำหนดรหัสผ่าน (อย่างน้อย 6 ตัวอักษร)', 'Create password (6+ characters)')}
                    value={regPassword}
                    onChangeText={setRegPassword}
                    focused={focusedField === 'regPassword'}
                    onFocus={() => setFocusedField('regPassword')}
                    onBlur={() => setFocusedField(null)}
                    secureTextEntry={!showRegPassword}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    editable={!loading}
                    containerStyle={styles.fieldGapLast}
                    rightAdornment={
                      <TouchableOpacity
                        style={styles.eyeToggleBtn}
                        onPress={() => setShowRegPassword(!showRegPassword)}
                        activeOpacity={0.7}
                        accessibilityLabel={
                          showRegPassword
                            ? tr('ซ่อนรหัสผ่าน', 'Hide password')
                            : tr('แสดงรหัสผ่าน', 'Show password')
                        }
                      >
                        <EyeIcon visible={showRegPassword} />
                      </TouchableOpacity>
                    }
                    inputProps={{
                      name: 'dumri_reg_password_new',
                      id: 'dumri_reg_password_new',
                      autoComplete: 'new-password',
                      'data-lpignore': 'true',
                      'data-1p-ignore': 'true',
                    }}
                  />

                  <GoldShimmerButton
                    label={tr('สร้างบัญชีใหม่', 'Create account')}
                    loading={loading}
                    disabled={Boolean(oauthLoadingProvider)}
                    onPress={handleRegister}
                  />

                  {/* 1-Tap Quick Social Signup (Apple above Google per Apple HIG) */}
                  {(canShowAppleAuth || canShowGoogleAuth) && (
                    <>
                      <View style={styles.dividerRow}>
                        <View style={styles.dividerHairline} />
                        <Text style={styles.dividerLabel}>
                          {tr('หรือสมัครด่วนด้วย', 'or quick sign up')}
                        </Text>
                        <View style={styles.dividerHairline} />
                      </View>

                      <View style={styles.socialRow}>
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
                                ? tr('กำลังเชื่อมต่อ...', 'Connecting...')
                                : canShowGoogleAuth
                                  ? 'Apple'
                                  : tr('ดำเนินการต่อด้วย Apple', 'Continue with Apple')}
                            </Text>
                          </TouchableOpacity>
                        )}

                        {canShowGoogleAuth && (
                          <TouchableOpacity
                            style={[
                              styles.googleActionBtn,
                              (loading || Boolean(oauthLoadingProvider)) && { opacity: 0.65 },
                            ]}
                            onPress={() => handleOAuthLogin('google')}
                            disabled={loading || Boolean(oauthLoadingProvider)}
                            activeOpacity={0.78}
                          >
                            {oauthLoadingProvider === 'google' ? (
                              <ActivityIndicator size="small" color="#0B192C" />
                            ) : (
                              <GoogleIcon />
                            )}
                            <Text style={styles.googleActionText}>
                              {oauthLoadingProvider === 'google'
                                ? tr('กำลังเชื่อมต่อ...', 'Connecting...')
                                : canShowAppleAuth
                                  ? 'Google'
                                  : tr('สมัครด่วนด้วย Google', 'Quick Sign Up with Google')}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </>
                  )}
                </View>
              )}

              {/* Concise PDPA & Terms inside sheet footer */}
              <Text style={styles.sheetLegalFooter}>
                {tr('การดำเนินการต่อถือว่ารับทราบ ', 'By continuing you accept ')}{' '}
                <Text
                  style={styles.legalLink}
                  onPress={() => {
                    setPolicyTab('privacy');
                    setPolicyModalVisible(true);
                  }}
                >
                  PDPA
                </Text>{' '}
                &amp;{' '}
                <Text
                  style={styles.legalLink}
                  onPress={() => {
                    setPolicyTab('terms');
                    setPolicyModalVisible(true);
                  }}
                >
                  {tr('ข้อกำหนดการให้บริการ', 'Terms of Service')}
                </Text>
              </Text>
            </View>

            {/* Bottom Navigation & Multi-role Admin Shortcut */}
            <View style={styles.bottomActionsRow}>
              {mode === 'register' || isRoleAllowedInCurrentApp('customer') ? (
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

              {(!isSingleRoleApp || APP_VARIANT === 'admin') &&
                selectedRole !== 'admin' &&
                mode === 'login' && (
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

            <Text style={styles.consentFootnote}>
              {tr(
                'คุ้มครองข้อมูลส่วนบุคคลตามมาตรฐาน PDPA เพื่อยืนยันตัวตนและอัปเดตสถานะการให้บริการ',
                'Protected under PDPA standards for verification and service status updates.'
              )}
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
    width: 22,
    height: 15,
    borderRadius: 2,
    overflow: 'hidden',
    borderWidth: 0.5,
    borderColor: '#CBD5E1',
  },
  flagStripe: {
    width: '100%',
  },
  optionIconSlot: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionIcon: {
    width: 18,
    height: 18,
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
  validCheckCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#16A34A',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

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
    height: 340,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: Platform.OS === 'web' ? 26 : 12,
    paddingBottom: 28,
  },
  shell: {
    width: '100%',
    maxWidth: 430,
    flex: 1,
  },

  /* Top brand row */
  topBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
    gap: 8,
  },
  brandLockup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  variantBadgePill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  variantBadgePillDark: {
    backgroundColor: '#0B192C',
    borderColor: '#0B192C',
  },
  variantBadgeText: {
    fontSize: 10,
    letterSpacing: 1,
    color: '#0B192C',
    ...makeFontStyle('800'),
  },
  variantBadgeTextDark: {
    color: '#FFFFFF',
  },
  topRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  locationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    maxWidth: 140,
  },
  locationChipText: {
    fontSize: 11,
    color: '#334155',
    ...makeFontStyle('600', 'thai'),
  },

  /* Warm Greeting Hero */
  greetingBlock: {
    paddingHorizontal: 2,
    marginBottom: 16,
  },
  greetingHeading: {
    fontSize: 23,
    lineHeight: 31,
    color: '#0B192C',
    ...makeFontStyle('800', 'thai'),
  },
  greetingSub: {
    fontSize: 13.5,
    lineHeight: 20,
    color: '#78350F',
    marginTop: 3,
    ...makeFontStyle('500', 'thai'),
  },
  valueCapsule: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderWidth: 1,
    borderColor: '#FDE68A',
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
  valueLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#16A34A',
  },
  valueCapsuleText: {
    fontSize: 11.5,
    color: '#92400E',
    ...makeFontStyle('700', 'thai'),
  },

  /* Floating White Sheet Card */
  floatingSheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: '#FEF3C7',
    padding: 18,
    shadowColor: '#0B192C',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.09,
    shadowRadius: 26,
    elevation: 7,
  },

  /* Animated Mode Morph Switch */
  modeSwitchTrack: {
    position: 'relative',
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 4,
    marginBottom: 16,
  },
  modeSwitchThumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 11,
    backgroundColor: '#0B192C',
    shadowColor: '#0B192C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 2,
  },
  modeSwitchTab: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  modeSwitchText: {
    fontSize: 13.5,
    color: '#64748B',
    ...makeFontStyle('600', 'thai'),
  },
  modeSwitchTextActive: {
    color: '#FFFFFF',
    ...makeFontStyle('700', 'thai'),
  },

  /* Multi-role switcher inside sheet (dev/web only) */
  roleBlock: {
    marginBottom: 12,
  },
  roleRow: {
    flexDirection: 'row',
    gap: 6,
  },
  rolePill: {
    flex: 1,
    height: 34,
    borderRadius: 999,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rolePillActive: {
    backgroundColor: '#FFF8E1',
    borderColor: '#F5B800',
  },
  rolePillText: {
    fontSize: 12,
    color: '#52524C',
    ...makeFontStyle('600', 'thai'),
  },
  rolePillTextActive: {
    color: '#9A6B00',
    ...makeFontStyle('800', 'thai'),
  },
  roleHelperText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 6,
    lineHeight: 15,
    ...makeFontStyle('400', 'thai'),
  },

  formBlock: {
    width: '100%',
  },

  /* Floating Label Fields */
  floatingBox: {
    height: 58,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  floatingBoxFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: '#F5B800',
    shadowColor: '#F5B800',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 2,
  },
  floatingPrefix: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  phonePrefixWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingRight: 8,
    borderRightWidth: 1,
    borderRightColor: '#E2E8F0',
  },
  prefixText: {
    fontSize: 14,
    color: '#0A0A0A',
    ...makeFontStyle('700', 'thai'),
  },
  floatingInputArea: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    position: 'relative',
  },
  floatingLabel: {
    position: 'absolute',
    left: 0,
    top: 19,
    fontSize: 13.5,
    ...makeFontStyle('500', 'thai'),
  },
  floatingLabelFocused: {
    ...makeFontStyle('700', 'thai'),
  },
  floatingTextInput: {
    flex: 1,
    paddingTop: 18,
    paddingBottom: 4,
    fontSize: 15,
    color: '#0B192C',
    ...makeFontStyle('600', 'thai'),
  },
  floatingRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rightControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  clearBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeToggleBtn: {
    paddingLeft: 4,
    paddingVertical: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  switchMethodPill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  switchMethodPillText: {
    fontSize: 11,
    color: '#92400E',
    ...makeFontStyle('700', 'thai'),
  },
  fieldGap: {
    marginTop: 11,
  },
  fieldGapLast: {
    marginTop: 11,
    marginBottom: 14,
  },

  /* Quick Utility Row */
  utilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: 14,
    paddingHorizontal: 2,
  },
  otpLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
  },
  otpLinkText: {
    fontSize: 13,
    color: '#A16207',
    ...makeFontStyle('700', 'thai'),
  },
  forgotLinkBtn: {
    paddingVertical: 4,
  },
  forgotLinkText: {
    fontSize: 13,
    color: '#64748B',
    ...makeFontStyle('600', 'thai'),
  },

  /* Gold Shimmer & Spring CTA */
  goldCtaBtn: {
    height: 52,
    borderRadius: 14,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 12,
    elevation: 4,
  },
  goldCtaDisabled: {
    opacity: 0.72,
  },
  shimmerStreak: {
    position: 'absolute',
    top: -18,
    bottom: -18,
    left: 0,
    width: 68,
    backgroundColor: 'rgba(255,255,255,0.44)',
  },
  goldCtaText: {
    color: '#0B192C',
    fontSize: 15.5,
    ...makeFontStyle('800', 'thai'),
  },

  /* Divider */
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 15,
    gap: 10,
  },
  dividerHairline: {
    flex: 1,
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  dividerLabel: {
    fontSize: 12,
    color: '#94A3B8',
    ...makeFontStyle('500', 'thai'),
  },

  /* Compact Social Row (Apple + Google) */
  socialRow: {
    flexDirection: 'row',
    gap: 10,
  },
  appleActionBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#0B192C',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  appleActionText: {
    fontSize: 13.5,
    color: '#FFFFFF',
    ...makeFontStyle('700', 'thai'),
  },
  googleActionBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  googleActionText: {
    fontSize: 13.5,
    color: '#0B192C',
    ...makeFontStyle('700', 'thai'),
  },

  /* Register email/phone toggle */
  regMethodRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  regMethodPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  regMethodPillActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  regMethodText: {
    fontSize: 13,
    color: '#64748B',
    ...makeFontStyle('600', 'thai'),
  },
  regMethodTextActive: {
    color: '#854D0E',
    ...makeFontStyle('700', 'thai'),
  },

  /* Contextual Partner Card */
  partnerBox: {
    marginTop: 14,
    padding: 13,
    borderRadius: 14,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  partnerBoxCompact: {
    marginTop: 0,
    marginBottom: 12,
  },
  partnerBoxTitle: {
    fontSize: 13,
    color: '#0B192C',
    marginBottom: 2,
    ...makeFontStyle('700', 'thai'),
  },
  partnerBoxSub: {
    fontSize: 11.5,
    color: '#78350F',
    lineHeight: 16,
    marginBottom: 5,
    ...makeFontStyle('400', 'thai'),
  },
  partnerBoxLink: {
    fontSize: 12.5,
    color: '#A16207',
    ...makeFontStyle('800', 'thai'),
  },

  /* Sheet legal footer */
  sheetLegalFooter: {
    marginTop: 16,
    textAlign: 'center',
    fontSize: 11.5,
    lineHeight: 17,
    color: '#94A3B8',
    ...makeFontStyle('400', 'thai'),
  },
  legalLink: {
    color: '#475569',
    textDecorationLine: 'underline',
    ...makeFontStyle('600', 'thai'),
  },

  /* Bottom navigation & footnote */
  bottomActionsRow: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  circleBackBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0B192C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  adminTextLink: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  adminTextLinkLabel: {
    fontSize: 12,
    color: '#64748B',
    textDecorationLine: 'underline',
    ...makeFontStyle('600', 'thai'),
  },
  consentFootnote: {
    marginTop: 10,
    textAlign: 'center',
    fontSize: 11,
    lineHeight: 16,
    color: '#94A3B8',
    paddingHorizontal: 10,
    ...makeFontStyle('400', 'thai'),
  },
});
