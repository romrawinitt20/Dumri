import React, { useState, useEffect } from 'react';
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
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { showAlert } from '../../src/utils/alert';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { DumriHeaderLogo, DumriLogoImage } from '../../src/components/DumriBrandHeader';
import { DumriLogoWordmark } from '../../src/components/CustomerGrabIcons';
import { makeFontStyle } from '../../src/theme/typography';
import { useLanguage } from '../../src/context/LanguageContext';
import {
  APP_VARIANT,
  getDefaultRoleForCurrentApp,
  isRoleAllowedInCurrentApp,
  isSingleRoleApp,
} from '../../src/config/appVariant';

const FORGOT_STANDARD_ICONS = {
  phone: require('../../assets/images/icons/login-icon-phone.png'),
  mail: require('../../assets/images/icons/login-icon-mail.png'),
  eye: require('../../assets/images/icons/login-icon-eye.png'),
  eyeOff: require('../../assets/images/icons/login-icon-eye-off.png'),
  arrowLeft: require('../../assets/images/icons/login-icon-arrow-left.png'),
} as const;

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { tr } = useLanguage();
  const { resetPassword, requestPhoneOtp, verifyPhoneOtp, signOut, canShowPhoneOtp } = useAuth();

  const [resetMethod, setResetMethod] = useState<'phone' | 'email'>(canShowPhoneOtp ? 'phone' : 'email');

  useEffect(() => {
    if (!canShowPhoneOtp && resetMethod === 'phone') {
      setResetMethod('email');
      setIdentifier('');
      setOtpInput('');
      setOtpSent(false);
      setOtpCooldown(0);
    }
  }, [canShowPhoneOtp, resetMethod]);
  const [identifier, setIdentifier] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  const handleOpenHelpCenter = async () => {
    const called = await callPhoneNumber('0627627202', tr('ศูนย์ช่วยเหลือ DUMRI', 'DUMRI Help Centre'));
    if (!called) {
      showAlert(
        tr('ศูนย์ช่วยเหลือ Dumri Help Centre', 'Dumri Help Centre'),
        tr(
          'ติดต่อฝ่ายดูแลผู้ใช้งาน DUMRI ได้ที่เบอร์ 062-762-7202 (ทุกวัน) เพื่อขอความช่วยเหลือในการกู้คืนบัญชี',
          'Contact DUMRI Support at 062-762-7202 (daily) for account recovery assistance.'
        )
      );
    }
  };

  const readFunctionError = async (err: any, fallback: string): Promise<string> => {
    let message = err?.message || fallback;
    try {
      const ctxBody = await err?.context?.json?.();
      if (ctxBody?.error) message = String(ctxBody.error);
    } catch {}
    return message;
  };

  const handleRequestOtp = async () => {
    const targetRole = isSingleRoleApp
      ? getDefaultRoleForCurrentApp() === 'admin'
        ? 'customer'
        : getDefaultRoleForCurrentApp()
      : 'customer';

    if (resetMethod === 'email') {
      const cleanEmail = identifier.trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        showAlert(
          tr('อีเมลไม่ถูกต้อง', 'Invalid email'),
          tr('กรุณาระบุอีเมลที่ลงทะเบียนไว้ในรูปแบบที่ถูกต้อง', 'Please enter a valid registered email address')
        );
        return;
      }
      setSendingOtp(true);
      try {
        const { data: prepRes, error: prepErr } = await supabase.functions.invoke(
          'dumri-admin-auth',
          {
            body: {
              action: 'prepare_email_password_reset',
              email: cleanEmail,
              role: targetRole,
              strictRole: isSingleRoleApp,
            },
          }
        );
        if (prepErr || !prepRes?.ok) {
          throw new Error(
            prepRes?.error ||
              (await readFunctionError(
                prepErr,
                tr('ไม่สามารถเตรียมการส่งรหัส OTP ทางอีเมลได้', 'Failed to prepare Email OTP reset')
              ))
          );
        }

        const { error } = await supabase.auth.signInWithOtp({
          email: cleanEmail,
          options: { shouldCreateUser: false },
        });
        if (error) {
          throw new Error(
            error.message || tr('ไม่สามารถส่งรหัส OTP ทางอีเมลได้', 'Failed to send Email OTP')
          );
        }
        setOtpSent(true);
        setOtpCooldown(60);
        showAlert(
          tr('ส่งรหัส OTP ทางอีเมลแล้ว', 'Email OTP Sent'),
          tr(
            `ส่งรหัสยืนยัน 6–8 หลักไปยังอีเมล ${cleanEmail} เรียบร้อยแล้ว กรุณานำรหัสมากรอกเพื่อตั้งรหัสผ่านใหม่`,
            `A 6-8 digit OTP code has been sent to ${cleanEmail}. Please enter it below to set your new password.`
          )
        );
      } catch (err: any) {
        showAlert(
          tr('ไม่สามารถส่งรหัส OTP ได้', 'Failed to send OTP'),
          err?.message || tr('ไม่พบบัญชีอีเมลนี้ในระบบ หรือกรุณาลองใหม่อีกครั้ง', 'Account not found or please try again')
        );
      } finally {
        setSendingOtp(false);
      }
      return;
    }

    const cleanPhone = identifier.trim().replace(/[^0-9]/g, '');
    if (cleanPhone.length < 9 || cleanPhone.length > 10) {
      showAlert(
        tr('เบอร์โทรศัพท์ไม่ถูกต้อง', 'Invalid phone number'),
        tr('กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลัก (เช่น 08xxxxxxxx)', 'Please enter a valid 9-10 digit mobile number (e.g. 08xxxxxxxx)')
      );
      return;
    }
    setSendingOtp(true);
    try {
      const res = await requestPhoneOtp(cleanPhone, targetRole);
      setOtpSent(true);
      setOtpCooldown(60);
      showAlert(
        tr('ส่งรหัส OTP แล้ว', 'OTP Sent'),
        tr(
          `ส่งรหัส OTP 6 หลักไปยังหมายเลข ${res.localPhone} เรียบร้อยแล้ว กรุณากรอกรหัสเพื่อยืนยันตัวตน`,
          `A 6-digit OTP code has been sent to ${res.localPhone}. Please enter it to verify your identity.`
        )
      );
    } catch (err: any) {
      showAlert(
        tr('ไม่สามารถส่ง OTP ได้', 'Failed to send OTP'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      setSendingOtp(false);
    }
  };

  const handleResetPassword = async () => {
    const cleanId = identifier.trim();
    if (!cleanId) {
      showAlert(
        tr('ข้อมูลไม่ครบถ้วน', 'Incomplete information'),
        resetMethod === 'phone'
          ? tr('กรุณากรอกเบอร์โทรศัพท์ที่ลงทะเบียนไว้', 'Please enter your registered phone number')
          : tr('กรุณากรอกอีเมลที่ลงทะเบียนไว้', 'Please enter your registered email address')
      );
      return;
    }

    const cleanPhone = cleanId.replace(/[^0-9]/g, '');
    const cleanEmail = cleanId.toLowerCase();

    if (resetMethod === 'email') {
      if (!cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        showAlert(
          tr('อีเมลไม่ถูกต้อง', 'Invalid email'),
          tr('กรุณาระบุอีเมลในรูปแบบที่ถูกต้อง', 'Please enter a valid email address')
        );
        return;
      }
    } else if (cleanPhone.length < 9 || cleanPhone.length > 10) {
      showAlert(
        tr('เบอร์โทรศัพท์ไม่ถูกต้อง', 'Invalid phone number'),
        tr('กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลัก (เช่น 08xxxxxxxx)', 'Please enter a valid 9-10 digit mobile number (e.g. 08xxxxxxxx)')
      );
      return;
    }

    const cleanOtp = otpInput.trim().replace(/[^0-9]/g, '');
    const isOtpValid =
      resetMethod === 'email'
        ? cleanOtp.length >= 6 && cleanOtp.length <= 8
        : cleanOtp.length === 6;
    if (!otpSent || !isOtpValid) {
      showAlert(
        tr('กรุณายืนยันรหัส OTP', 'OTP verification required'),
        resetMethod === 'email'
          ? tr(
              'กรุณากด "ขอรหัส OTP" และกรอกรหัสยืนยัน 6–8 หลักที่ได้รับทางอีเมลก่อนเปลี่ยนรหัสผ่าน',
              'Please request an OTP and enter the 6-8 digit email code before resetting your password.'
            )
          : tr(
              'กรุณากด "ขอรหัส OTP" และกรอกรหัสยืนยัน 6 หลักที่ได้รับทาง SMS ก่อนเปลี่ยนรหัสผ่าน',
              'Please request an OTP and enter the 6-digit SMS code before resetting your password.'
            )
      );
      return;
    }

    if (!newPassword.trim()) {
      showAlert(
        tr('ข้อมูลไม่ครบถ้วน', 'Incomplete information'),
        tr('กรุณากำหนดรหัสผ่านใหม่', 'Please enter a new password')
      );
      return;
    }

    if (newPassword.trim().length < 6) {
      showAlert(
        tr('รหัสผ่านสั้นเกินไป', 'Password too short'),
        tr(
          'กรุณากำหนดรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษรเพื่อความปลอดภัย',
          'Please set a new password with at least 6 characters for security'
        )
      );
      return;
    }

    if (newPassword.trim() !== confirmPassword.trim()) {
      showAlert(
        tr('รหัสผ่านไม่ตรงกัน', 'Passwords do not match'),
        tr('กรุณากรอกรหัสผ่านใหม่และยืนยันรหัสผ่านให้ตรงกัน', 'Please make sure both passwords match')
      );
      return;
    }

    setLoading(true);
    let establishedTempSession = false;
    try {
      const targetRole = isSingleRoleApp
        ? getDefaultRoleForCurrentApp() === 'admin'
          ? 'customer'
          : getDefaultRoleForCurrentApp()
        : 'customer';

      let res: { success: boolean; message: string };
      if (resetMethod === 'email') {
        const { data: emailOtpRes, error: emailOtpErr } = await supabase.auth.verifyOtp({
          email: cleanEmail,
          token: cleanOtp,
          type: 'email',
        });
        if (emailOtpErr || !emailOtpRes?.session?.access_token) {
          throw new Error(
            emailOtpErr?.message || tr('รหัส OTP ทางอีเมลไม่ถูกต้องหรือหมดอายุแล้ว', 'Invalid or expired Email OTP')
          );
        }
        establishedTempSession = true;

        const { data: completePayload, error: completeErr } = await supabase.functions.invoke(
          'dumri-admin-auth',
          {
            body: {
              action: 'complete_email_password_reset',
              accessToken: emailOtpRes.session.access_token,
              email: cleanEmail,
              role: targetRole,
              new_password: newPassword.trim(),
            },
            headers: {
              Authorization: 'Bearer ' + emailOtpRes.session.access_token,
            },
          }
        );
        if (completeErr || completePayload?.ok === false) {
          throw new Error(
            completePayload?.error ||
              (await readFunctionError(
                completeErr,
                tr('ไม่สามารถบันทึกรหัสผ่านใหม่ได้ กรุณาลองใหม่อีกครั้ง', 'Failed to save new password')
              ))
          );
        }

        res = {
          success: true,
          message:
            completePayload?.message ||
            tr(
              'รหัสผ่านของคุณได้รับการอัปเดตเรียบร้อยแล้ว สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที',
              'Your password has been updated. You can now sign in with your new password.'
            ),
        };
      } else {
        // Strictly verify SMS OTP ownership before permitting password reset
        await verifyPhoneOtp({
          phone: cleanPhone,
          token: cleanOtp,
          roleHint: targetRole,
        });
        establishedTempSession = true;
        res = await resetPassword(cleanPhone, newPassword.trim());
      }

      setIsSuccess(true);
      showAlert(
        tr('✅ รีเซ็ตรหัสผ่านสำเร็จ!', '✅ Password Reset Successful!'),
        res.message ||
          tr(
            'รหัสผ่านของคุณได้รับการอัปเดตเรียบร้อยแล้ว สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที',
            'Your password has been updated. You can now sign in with your new password.'
          ),
        [
          {
            text: tr('เข้าสู่ระบบทันที →', 'Sign in now →'),
            onPress: () => {
              router.replace('/(auth)/login');
            },
          },
        ]
      );
    } catch (err: any) {
      showAlert(
        tr('ไม่สามารถรีเซ็ตรหัสผ่านได้', 'Password reset failed'),
        err.message || tr('รหัส OTP ไม่ถูกต้องหรือหมดอายุแล้ว', 'Invalid or expired OTP code')
      );
    } finally {
      // Always sign out temporary recovery session cleanly so failed resets never leave a session logged in
      if (establishedTempSession) {
        await signOut().catch(() => {});
      }
      setLoading(false);
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Navbar matching Grab style */}
      <View style={styles.navbar}>
        <View style={styles.navLeft}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace('/(auth)/login');
            }}
            activeOpacity={0.7}
            accessibilityLabel={tr('ย้อนกลับ', 'Back')}
          >
            <Image
              source={FORGOT_STANDARD_ICONS.arrowLeft}
              style={{ width: 18, height: 18 }}
              resizeMode="contain"
              fadeDuration={0}
            />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() =>
              router.replace(
                isRoleAllowedInCurrentApp('customer')
                  ? '/(customer)'
                  : APP_VARIANT === 'admin'
                    ? '/admin/login'
                    : '/(auth)/login'
              )
            }
            activeOpacity={0.8}
            style={{ marginLeft: 8, paddingVertical: 2 }}
            accessibilityLabel={tr('โลโก้ Dumri กลับหน้าหลัก', 'Dumri logo back to home')}
          >
            <DumriLogoWordmark size={36} />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.navLoginBtn}
          onPress={() => router.replace('/(auth)/login')}
          activeOpacity={0.7}
        >
          <Text style={styles.navLoginText}>{tr('เข้าสู่ระบบ', 'Sign In')}</Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            {/* Grab-style Hero */}
            <View style={styles.heroSection}>
              <View style={styles.keyIconCircle}>
                <Text style={styles.keyEmoji}>🔑</Text>
              </View>
              <Text style={styles.heroTitle}>{tr('ลืมรหัสผ่านหรือ PIN?', 'Forgot Password or PIN?')}</Text>
              <Text style={styles.heroSubtitle}>
                {tr(
                  'ไม่ต้องกังวล เลือกช่องทางที่คุณลงทะเบียนไว้เพื่อรับรหัสยืนยันและตั้งรหัสผ่านใหม่',
                  'No worries. Choose your registered channel to verify and set a new password.'
                )}
              </Text>
            </View>

            {/* Grab-style Selectable Recovery Method Cards */}
            <View style={styles.methodsRow}>
              {canShowPhoneOtp && (
              <TouchableOpacity
                style={[
                  styles.methodCard,
                  resetMethod === 'phone' && styles.methodCardActive,
                ]}
                onPress={() => {
                  setResetMethod('phone');
                  setIdentifier('');
                  setOtpInput('');
                  setOtpSent(false);
                  setOtpCooldown(0);
                }}
                activeOpacity={0.85}
              >
                <View style={styles.methodIconBadge}>
                  <Image
                    source={FORGOT_STANDARD_ICONS.phone}
                    style={{ width: 20, height: 20 }}
                    resizeMode="contain"
                    fadeDuration={0}
                  />
                </View>
                <View style={styles.methodInfo}>
                  <Text style={[styles.methodTitle, resetMethod === 'phone' && styles.methodTitleActive]}>
                    {tr('เบอร์โทรศัพท์ (SMS)', 'Phone Number (SMS)')}
                  </Text>
                  <Text style={styles.methodSub}>{tr('รับรหัส OTP ทาง SMS • แนะนำ', 'Receive OTP via SMS • Recommended')}</Text>
                </View>
                <View style={[styles.radioCircle, resetMethod === 'phone' && styles.radioCircleActive]}>
                  {resetMethod === 'phone' && <View style={styles.radioDot} />}
                </View>
              </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[
                  styles.methodCard,
                  resetMethod === 'email' && styles.methodCardActive,
                ]}
                onPress={() => {
                  setResetMethod('email');
                  setIdentifier('');
                  setOtpInput('');
                  setOtpSent(false);
                  setOtpCooldown(0);
                }}
                activeOpacity={0.85}
              >
                <View style={styles.methodIconBadge}>
                  <Image
                    source={FORGOT_STANDARD_ICONS.mail}
                    style={{ width: 20, height: 20 }}
                    resizeMode="contain"
                    fadeDuration={0}
                  />
                </View>
                <View style={styles.methodInfo}>
                  <Text style={[styles.methodTitle, resetMethod === 'email' && styles.methodTitleActive]}>
                    {tr('อีเมลที่ลงทะเบียน', 'Registered Email')}
                  </Text>
                  <Text style={styles.methodSub}>{tr('รับรหัส OTP 6–8 หลักทางอีเมล • ตั้งรหัสในแอปทันที', 'Receive 6-8 digit Email OTP • Reset in-app')}</Text>
                </View>
                <View style={[styles.radioCircle, resetMethod === 'email' && styles.radioCircleActive]}>
                  {resetMethod === 'email' && <View style={styles.radioDot} />}
                </View>
              </TouchableOpacity>
            </View>

            {/* Step 1: Identifier Input */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                {resetMethod === 'phone'
                  ? tr('เบอร์โทรศัพท์ที่ลงทะเบียน', 'Registered phone number')
                  : tr('อีเมลที่ลงทะเบียน', 'Registered email')}
              </Text>
              {resetMethod === 'phone' ? (
                <View style={styles.phoneInputRow}>
                  <View style={styles.countryCodeBadge}>
                    <Text style={styles.countryFlag}>🇹🇭</Text>
                    <Text style={styles.countryCodeText}>+66</Text>
                  </View>
                  <TextInput
                    style={styles.phoneInput}
                    placeholder="08xxxxxxxx"
                    placeholderTextColor="#94A3B8"
                    keyboardType="phone-pad"
                    maxLength={10}
                    value={identifier}
                    onChangeText={setIdentifier}
                    editable={!loading}
                  />
                </View>
              ) : (
                <TextInput
                  style={styles.input}
                  placeholder={tr('เช่น yourname@domain.com', 'e.g. yourname@domain.com')}
                  placeholderTextColor="#94A3B8"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  value={identifier}
                  onChangeText={setIdentifier}
                  editable={!loading}
                />
              )}
            </View>

            {/* Real Interactive 6-Digit OTP Verification (SMS or Email) */}
            <>
              <View style={styles.otpSection}>
                <View style={styles.otpHeaderRow}>
                  <Text style={styles.otpLabel}>
                    {resetMethod === 'email'
                      ? tr('รหัสยืนยัน Email OTP (6–8 หลัก)', 'Email OTP Code (6-8 digits)')
                      : tr('รหัสยืนยัน SMS OTP (6 หลัก)', 'SMS OTP Code (6 digits)')}
                  </Text>
                  <TouchableOpacity
                    onPress={handleRequestOtp}
                    disabled={sendingOtp || otpCooldown > 0 || loading}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.otpTimerText}>
                      {sendingOtp
                        ? tr('กำลังส่ง OTP...', 'Sending OTP...')
                        : otpCooldown > 0
                        ? tr(`ส่งใหม่ได้ใน 00:${String(otpCooldown).padStart(2, '0')}`, `Resend in 00:${String(otpCooldown).padStart(2, '0')}`)
                        : otpSent
                        ? tr('ส่งรหัส OTP อีกครั้ง', 'Resend OTP')
                        : tr('กดขอรหัส OTP', 'Request OTP')}
                    </Text>
                  </TouchableOpacity>
                </View>
                <TextInput
                  style={[styles.input, { textAlign: 'center', letterSpacing: 8, fontSize: 18 }]}
                  placeholder={
                    resetMethod === 'email'
                      ? tr('กรอกรหัส OTP 6–8 หลัก', 'Enter 6-8 digit OTP')
                      : tr('กรอกรหัส OTP 6 หลัก', 'Enter 6-digit OTP')
                  }
                  placeholderTextColor="#94A3B8"
                  keyboardType="number-pad"
                  maxLength={resetMethod === 'email' ? 8 : 6}
                  value={otpInput}
                  onChangeText={(txt) =>
                    setOtpInput(txt.replace(/[^0-9]/g, '').slice(0, resetMethod === 'email' ? 8 : 6))
                  }
                  editable={!loading}
                />
              </View>

              {/* Step 2: New Password */}
              <View style={styles.inputGroup}>
                <Text style={styles.label}>{tr('รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)', 'New Password (at least 6 characters)')}</Text>
                <View style={styles.passwordInputWrap}>
                  <TextInput
                    style={styles.passwordInput}
                    placeholder={tr('กำหนดรหัสผ่านใหม่', 'Set new password')}
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showPassword}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    editable={!loading}
                  />
                  <TouchableOpacity
                    style={styles.eyeBtn}
                    onPress={() => setShowPassword(!showPassword)}
                    activeOpacity={0.7}
                  >
                    <Image
                      source={showPassword ? FORGOT_STANDARD_ICONS.eye : FORGOT_STANDARD_ICONS.eyeOff}
                      style={{ width: 20, height: 20 }}
                      resizeMode="contain"
                      fadeDuration={0}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Step 3: Confirm Password */}
              <View style={styles.inputGroup}>
                <Text style={styles.label}>{tr('ยืนยันรหัสผ่านใหม่อีกครั้ง', 'Confirm New Password')}</Text>
                <View style={styles.passwordInputWrap}>
                  <TextInput
                    style={styles.passwordInput}
                    placeholder={tr('กรอกรหัสผ่านใหม่อีกครั้งให้ตรงกัน', 'Re-enter new password to confirm')}
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showConfirmPassword}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    editable={!loading}
                  />
                  <TouchableOpacity
                    style={styles.eyeBtn}
                    onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                    activeOpacity={0.7}
                  >
                    <Image
                      source={showConfirmPassword ? FORGOT_STANDARD_ICONS.eye : FORGOT_STANDARD_ICONS.eyeOff}
                      style={{ width: 20, height: 20 }}
                      resizeMode="contain"
                      fadeDuration={0}
                    />
                  </TouchableOpacity>
                </View>
              </View>
            </>

            {/* Security checklist note */}
            <View style={styles.securityBox}>
              <Text style={styles.securityTitle}>{tr('🔒 ความปลอดภัยมาตรฐานระดับสากล', '🔒 Industry-Standard Security')}</Text>
              <Text style={styles.securityDesc}>
                {tr(
                  'รหัสผ่านจะถูกเข้ารหัสระดับความปลอดภัยสูงด้วย bcrypt บน Supabase PostgreSQL ปกป้องข้อมูลบัญชีของคุณ 100%',
                  'Passwords are encrypted with bcrypt on Supabase PostgreSQL to keep your account 100% protected.'
                )}
              </Text>
            </View>

            {/* Primary Action Button (Grab Pill Style) */}
            <TouchableOpacity
              style={[styles.submitButton, loading && styles.submitButtonDisabled]}
              onPress={handleResetPassword}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#0F172A" />
              ) : (
                <Text style={styles.submitButtonText}>
                  {tr('ยืนยัน OTP และบันทึกรหัสผ่านใหม่', 'Verify OTP & Save Password')}
                </Text>
              )}
            </TouchableOpacity>

            {/* Back to Login Link */}
            <TouchableOpacity
              style={styles.backToLoginRow}
              onPress={() => router.replace('/(auth)/login')}
              activeOpacity={0.7}
            >
              <Text style={styles.backToLoginText}>
                {tr('จำรหัสผ่านได้แล้ว? ', 'Remember your password? ')}
                <Text style={styles.backToLoginBold}>{tr('กลับไปเข้าสู่ระบบ', 'Back to sign in')}</Text>
              </Text>
            </TouchableOpacity>

            {/* Grab Help Centre Support */}
            <TouchableOpacity
              style={styles.helpCentreRow}
              onPress={handleOpenHelpCenter}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={tr('ศูนย์ช่วยเหลือ Dumri Help Centre', 'Dumri Help Centre')}
            >
              <Text style={styles.helpCentreText}>
                {tr('พบปัญหาในการเข้าสู่ระบบ? ติดต่อ ', 'Having trouble signing in? Contact ')}
                <Text style={styles.helpCentreLink}>{tr('ศูนย์ช่วยเหลือ Dumri Help Centre', 'Dumri Help Centre')}</Text>
              </Text>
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
    backgroundColor: '#F8FAFC',
  },
  /* Top Navbar matching Grab light aesthetic */
  navbar: {
    height: 60,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
    elevation: 2,
  },
  navLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 18,
    color: '#0F172A',
    fontWeight: '700',
  },
  navLoginBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  navLoginText: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('700', 'thai'),
  },

  /* Container */
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
    elevation: 3,
  },

  /* Hero Section */
  heroSection: {
    alignItems: 'center',
    textAlign: 'center',
    marginBottom: 20,
  },
  keyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FEF08A',
  },
  keyEmoji: {
    fontSize: 26,
  },
  heroTitle: {
    fontSize: 22,
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
    marginBottom: 4,
    textAlign: 'center',
  },
  heroSubtitle: {
    fontSize: 13,
    color: '#64748B',
    lineHeight: 18,
    textAlign: 'center',
    ...makeFontStyle('400', 'thai'),
  },

  /* Selectable Recovery Method Cards */
  methodsRow: {
    gap: 10,
    marginBottom: 18,
  },
  methodCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  methodCardActive: {
    backgroundColor: '#FEFCE8',
    borderColor: '#FACC15',
  },
  methodIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  methodInfo: {
    flex: 1,
  },
  methodTitle: {
    fontSize: 13,
    color: '#334155',
    ...makeFontStyle('700', 'thai'),
  },
  methodTitleActive: {
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
  },
  methodSub: {
    fontSize: 11,
    color: '#64748B',
    ...makeFontStyle('400', 'thai'),
    marginTop: 2,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleActive: {
    borderColor: '#EAB308',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#EAB308',
  },

  /* Inputs */
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    fontSize: 13,
    color: '#334155',
    marginBottom: 6,
    ...makeFontStyle('700', 'thai'),
  },
  phoneInputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  countryCodeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 10,
    height: 46,
    gap: 4,
  },
  countryFlag: {
    fontSize: 16,
  },
  countryCodeText: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('700', 'thai'),
  },
  phoneInput: {
    flex: 1,
    height: 46,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('500', 'thai'),
  },
  input: {
    height: 46,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('500', 'thai'),
  },
  passwordInputWrap: {
    position: 'relative',
    justifyContent: 'center',
  },
  passwordInput: {
    height: 46,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingLeft: 14,
    paddingRight: 44,
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('500', 'thai'),
  },
  eyeBtn: {
    position: 'absolute',
    right: 12,
    padding: 6,
  },
  eyeIcon: {
    fontSize: 16,
  },

  /* Grab OTP Visual Section */
  otpSection: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  otpHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  otpLabel: {
    fontSize: 12,
    color: '#334155',
    ...makeFontStyle('700', 'thai'),
  },
  otpTimerText: {
    fontSize: 11,
    color: '#D97706',
    ...makeFontStyle('600', 'thai'),
  },
  otpBoxesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  otpBox: {
    flex: 1,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  otpBoxText: {
    fontSize: 16,
    color: '#64748B',
  },

  /* Security Box */
  securityBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 16,
  },
  securityTitle: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('700', 'thai'),
    marginBottom: 2,
  },
  securityDesc: {
    fontSize: 11,
    color: '#64748B',
    lineHeight: 16,
    ...makeFontStyle('400', 'thai'),
  },

  /* Submit Button */
  submitButton: {
    height: 48,
    backgroundColor: '#FACC15',
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 2,
  },
  submitButtonDisabled: {
    backgroundColor: '#E2E8F0',
  },
  submitButtonText: {
    color: '#0F172A',
    fontSize: 15,
    ...makeFontStyle('800', 'thai'),
  },

  /* Back to Login */
  backToLoginRow: {
    marginTop: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backToLoginText: {
    color: '#64748B',
    fontSize: 13,
    ...makeFontStyle('500', 'thai'),
  },
  backToLoginBold: {
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
    textDecorationLine: 'underline',
  },

  /* Help Centre */
  helpCentreRow: {
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  helpCentreText: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 16,
    ...makeFontStyle('400', 'thai'),
  },
  helpCentreLink: {
    color: '#64748B',
    ...makeFontStyle('700', 'thai'),
    textDecorationLine: 'underline',
  },
});
