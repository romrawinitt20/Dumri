import React, { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useAuth, formatThaiPhoneToE164 } from '../../src/context/AuthContext';
import { showAlert } from '../../src/utils/alert';
import { DumriLogoWordmark } from '../../src/components/CustomerGrabIcons';
import { makeFontStyle } from '../../src/theme/typography';
import type { AppRole } from '../../src/types/database.types';
import { useLanguage } from '../../src/context/LanguageContext';
import {
  getAppNameForRole,
  getDefaultRoleForCurrentApp,
  isRoleAllowedInCurrentApp,
  isSingleRoleApp,
} from '../../src/config/appVariant';
import { checkPartnerProfileSubmitted } from '../../src/utils/partnerOnboardingHelper';

function ThaiFlagIcon() {
  return (
    <View style={styles.flagBox}>
      <View style={[styles.flagStripe, { flex: 1, backgroundColor: '#DA2128' }]} />
      <View style={[styles.flagStripe, { flex: 1, backgroundColor: '#FFFFFF' }]} />
      <View style={[styles.flagStripe, { flex: 2, backgroundColor: '#241D4F' }]} />
      <View style={[styles.flagStripe, { flex: 1, backgroundColor: '#FFFFFF' }]} />
      <View style={[styles.flagStripe, { flex: 1, backgroundColor: '#DA2128' }]} />
    </View>
  );
}

function BackArrowIcon() {
  if (Platform.OS === 'web') {
    return (
      <svg
        width={22}
        height={22}
        viewBox="0 0 24 24"
        fill="none"
        stroke="#000000"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ display: 'block' }}
      >
        <line x1="19" y1="12" x2="5" y2="12" />
        <polyline points="12 19 5 12 12 5" />
      </svg>
    );
  }
  return <Text style={styles.backArrowNative}>←</Text>;
}

export default function VerifyOtpScreen() {
  const params = useLocalSearchParams<{
    phone?: string;
    e164?: string;
    role?: string;
    sent?: string;
    returnTo?: string;
    next?: string;
  }>();
  const isSubmittingOtpRef = useRef(false);
  const rawReturnParam = Array.isArray(params.returnTo)
    ? params.returnTo[0]
    : params.returnTo || (Array.isArray(params.next) ? params.next[0] : params.next);
  const isSafeCustomerReturnRoute = (val?: string | null): string | null => {
    const s = String(val || '').trim();
    if (!s) return null;
    if (
      s.startsWith('/') &&
      !s.startsWith('//') &&
      !s.startsWith('/(auth)') &&
      !s.startsWith('/admin')
    ) {
      return s;
    }
    return null;
  };
  const router = useRouter();
  const { tr } = useLanguage();
  const { requestPhoneOtp, verifyPhoneOtp, signOut } = useAuth();

  const initialRole: AppRole = isSingleRoleApp
    ? getDefaultRoleForCurrentApp() === 'admin'
      ? 'customer'
      : getDefaultRoleForCurrentApp()
    : params.role === 'merchant' || params.role === 'rider'
      ? params.role
      : 'customer';

  const [phoneInput, setPhoneInput] = useState(params.phone || '');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [focusedField, setFocusedField] = useState<'phone' | 'otp' | null>(null);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setInterval(() => {
      setCountdown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [countdown]);

  const handleSendOtp = async () => {
    if (isSubmittingOtpRef.current) return;
    const formatted = formatThaiPhoneToE164(phoneInput);
    if (!formatted) {
      showAlert(
        tr('หมายเลขโทรศัพท์ไม่ถูกต้อง', 'Invalid phone number'),
        tr('กรุณากรอกเบอร์โทรศัพท์มือถือไทย 9-10 หลัก (ขึ้นต้นด้วย 0)', 'Please enter a valid 9-10 digit Thai mobile number (starting with 0)')
      );
      return;
    }

    isSubmittingOtpRef.current = true;
    setLoading(true);
    try {
      const res = await requestPhoneOtp(formatted.local, initialRole);
      setPhoneInput(res.localPhone);
      setStep('otp');
      setOtpCode('');
      setCountdown(60);
    } catch (err: any) {
      showAlert(
        tr('ส่งรหัส OTP ไม่สำเร็จ', 'Failed to send OTP'),
        err?.message || tr('ไม่สามารถส่งรหัส SMS OTP ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง', 'Unable to send SMS OTP right now. Please try again.')
      );
    } finally {
      isSubmittingOtpRef.current = false;
      setLoading(false);
    }
  };

  const handleVerify = async (codeOverride?: string) => {
    if (isSubmittingOtpRef.current) return;
    const code = (codeOverride ?? otpCode).trim().replace(/[^0-9]/g, '');
    if (code.length !== 6) {
      showAlert(
        tr('รหัส OTP ไม่ครบถ้วน', 'Incomplete OTP'),
        tr('กรุณากรอกรหัส OTP 6 หลัก', 'Please enter the 6-digit OTP code')
      );
      return;
    }

    isSubmittingOtpRef.current = true;
    setLoading(true);
    try {
      const authedProfile = await verifyPhoneOtp({
        phone: phoneInput,
        token: code,
        roleHint: initialRole,
      });

      if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
        await signOut();
        showAlert(
          tr('แอปไม่ตรงกับประเภทบัญชี', 'Account type mismatch'),
          tr(
            `บัญชีนี้เป็นบัญชีของ ${getAppNameForRole(authedProfile.role)} กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(authedProfile.role)} ครับ`,
            `This account belongs to ${getAppNameForRole(authedProfile.role)}. Please sign in using ${getAppNameForRole(authedProfile.role)}.`
          )
        );
        return;
      }

      if (authedProfile.status === 'suspended' || authedProfile.status === 'banned') {
        await AsyncStorage.removeItem('dumri_oauth_return_route').catch(() => {});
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

      if (authedProfile.role === 'customer') {
        let storedReturn: string | null = null;
        try {
          storedReturn = await AsyncStorage.getItem('dumri_oauth_return_route');
          if (storedReturn !== null) {
            await AsyncStorage.removeItem('dumri_oauth_return_route').catch(() => {});
          }
        } catch {}
        const safeReturn = isSafeCustomerReturnRoute(storedReturn || rawReturnParam);
        if (safeReturn) {
          router.replace(safeReturn as any);
          return;
        }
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
      showAlert(
        tr('ยืนยันรหัส OTP ไม่สำเร็จ', 'OTP verification failed'),
        err?.message || tr('รหัส OTP ไม่ถูกต้องหรือหมดอายุ', 'Invalid or expired OTP code')
      );
    } finally {
      isSubmittingOtpRef.current = false;
      setLoading(false);
    }
  };

  const formattedDisplay = formatThaiPhoneToE164(phoneInput)?.local || phoneInput;
  const webInputReset = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null;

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
            <View style={styles.topBrandRow}>
              <DumriLogoWordmark size={26} />
              <View style={styles.badge}>
                <Text style={styles.badgeText}>SMS OTP</Text>
              </View>
            </View>

            {step === 'phone' ? (
              <View>
                <Text style={styles.heading}>{tr('เข้าสู่ระบบด้วยเบอร์โทร OTP', 'Sign in with Phone OTP')}</Text>
                <Text style={styles.subheading}>
                  {tr(
                    'กรอกหมายเลขโทรศัพท์มือถือไทยเพื่อรับรหัสยืนยัน 6 หลักทางข้อความ SMS',
                    'Enter your Thai mobile number to receive a 6-digit SMS verification code'
                  )}
                </Text>

                <View style={styles.phoneRow}>
                  <View style={styles.countryPill}>
                    <ThaiFlagIcon />
                    <Text style={styles.countryChevron}>▾</Text>
                  </View>
                  <View
                    style={[
                      styles.phoneInputBox,
                      focusedField === 'phone' && styles.inputFocused,
                    ]}
                  >
                    <Text style={styles.prefixText}>+66</Text>
                    <TextInput
                      style={[styles.inlineInput, webInputReset]}
                      placeholder={tr('หมายเลขโทรศัพท์ (08xxxxxxxx)', 'Phone number (08xxxxxxxx)')}
                      placeholderTextColor="#71717A"
                      keyboardType="phone-pad"
                      maxLength={10}
                      value={phoneInput}
                      onChangeText={(txt) => setPhoneInput(txt.replace(/[^0-9]/g, '').slice(0, 10))}
                      onFocus={() => setFocusedField('phone')}
                      onBlur={() => setFocusedField(null)}
                      onSubmitEditing={handleSendOtp}
                      editable={!loading}
                      autoFocus
                    />
                  </View>
                </View>

                <TouchableOpacity
                  style={[styles.primaryCta, loading && styles.primaryCtaDisabled]}
                  onPress={handleSendOtp}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  {loading ? (
                    <ActivityIndicator color="#0B192C" />
                  ) : (
                    <Text style={styles.primaryCtaText}>{tr('รับรหัส OTP', 'Get OTP')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <View>
                <Text style={styles.heading}>{tr('กรอกรหัสยืนยัน OTP 6 หลัก', 'Enter 6-digit OTP code')}</Text>
                <Text style={styles.subheading}>
                  {tr('ส่งรหัสไปยังหมายเลข ', 'Verification code sent to ')}
                  <Text style={styles.phoneStrong}>{formattedDisplay}</Text>
                </Text>

                <View
                  style={[
                    styles.otpInputBox,
                    focusedField === 'otp' && styles.inputFocused,
                  ]}
                >
                  <TextInput
                    style={[styles.otpInput, webInputReset]}
                    placeholder="••••••"
                    placeholderTextColor="#A1A1AA"
                    keyboardType="number-pad"
                    maxLength={6}
                    value={otpCode}
                    onChangeText={(txt) => setOtpCode(txt.replace(/[^0-9]/g, '').slice(0, 6))}
                    onFocus={() => setFocusedField('otp')}
                    onBlur={() => setFocusedField(null)}
                    onSubmitEditing={() => handleVerify()}
                    textAlign="center"
                    editable={!loading}
                    autoFocus
                  />
                </View>

                <TouchableOpacity
                  style={[styles.primaryCta, loading && styles.primaryCtaDisabled]}
                  onPress={() => handleVerify()}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  {loading ? (
                    <ActivityIndicator color="#0B192C" />
                  ) : (
                    <Text style={styles.primaryCtaText}>
                      {tr('ยืนยันรหัส OTP และเข้าใช้งาน', 'Verify OTP & Sign In')}
                    </Text>
                  )}
                </TouchableOpacity>

                <View style={styles.resendRow}>
                  <TouchableOpacity
                    onPress={handleSendOtp}
                    disabled={loading || countdown > 0}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.resendText,
                        (loading || countdown > 0) && styles.resendTextMuted,
                      ]}
                    >
                      {countdown > 0
                        ? tr(`ขอรหัส OTP ใหม่ได้ใน ${countdown} วินาที`, `Resend OTP in ${countdown}s`)
                        : tr('ส่งรหัส OTP อีกครั้ง', 'Resend OTP')}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      setStep('phone');
                      setOtpCode('');
                    }}
                    disabled={loading}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.changePhoneText}>{tr('เปลี่ยนเบอร์โทร', 'Change phone number')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <View style={styles.bottomRow}>
              <TouchableOpacity
                style={styles.circleBackBtn}
                onPress={() => {
                  if (step === 'otp') {
                    setStep('phone');
                    setOtpCode('');
                  } else {
                    router.replace('/(auth)/login');
                  }
                }}
                activeOpacity={0.75}
                accessibilityLabel={tr('ย้อนกลับ', 'Back')}
              >
                <BackArrowIcon />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => router.replace('/(auth)/login')}
                activeOpacity={0.7}
              >
                <Text style={styles.backToLoginLink}>{tr('กลับไปหน้าเข้าสู่ระบบ', 'Back to sign in')}</Text>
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
    paddingTop: Platform.OS === 'web' ? 32 : 20,
    paddingBottom: 32,
  },
  shell: {
    width: '100%',
    maxWidth: 430,
    flex: 1,
  },
  topBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 28,
  },
  badge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
  },
  badgeText: {
    fontSize: 12,
    color: '#0B192C',
    ...makeFontStyle('700', 'thai'),
  },
  heading: {
    fontSize: 22,
    lineHeight: 30,
    color: '#000000',
    marginBottom: 8,
    ...makeFontStyle('700', 'thai'),
  },
  subheading: {
    fontSize: 14,
    lineHeight: 21,
    color: '#52525B',
    marginBottom: 20,
    ...makeFontStyle('400', 'thai'),
  },
  phoneStrong: {
    color: '#0B192C',
    ...makeFontStyle('700', 'thai'),
  },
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
  otpInputBox: {
    height: 60,
    borderRadius: 12,
    backgroundColor: '#EEEEEE',
    borderWidth: 1.5,
    borderColor: 'transparent',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  inputFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: '#EAB308',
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
  otpInput: {
    width: '100%',
    height: '100%',
    fontSize: 26,
    letterSpacing: 10,
    color: '#0B192C',
    ...makeFontStyle('800', 'thai'),
  },
  primaryCta: {
    marginTop: 18,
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
  resendRow: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  resendText: {
    fontSize: 13.5,
    color: '#0B192C',
    textDecorationLine: 'underline',
    ...makeFontStyle('600', 'thai'),
  },
  resendTextMuted: {
    color: '#71717A',
    textDecorationLine: 'none',
  },
  changePhoneText: {
    fontSize: 13.5,
    color: '#52525B',
    textDecorationLine: 'underline',
    ...makeFontStyle('500', 'thai'),
  },
  bottomRow: {
    marginTop: 32,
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
  backArrowNative: {
    fontSize: 22,
    color: '#000000',
    fontWeight: '700',
  },
  backToLoginLink: {
    fontSize: 13.5,
    color: '#52525B',
    textDecorationLine: 'underline',
    ...makeFontStyle('500', 'thai'),
  },
});
