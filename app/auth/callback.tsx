import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, Platform, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import type { UserProfile } from '../../src/types/database.types';
import { DumriSplashLogo } from '../../src/components/DumriBrandHeader';
import { showAlert } from '../../src/utils/alert';
import { makeFontStyle } from '../../src/theme/typography';
import {
  APP_VARIANT,
  APP_VARIANT_META,
  getAppNameForRole,
  isRoleAllowedInCurrentApp,
} from '../../src/config/appVariant';

export const STORAGE_KEY_OAUTH_RETURN_ROUTE = 'dumri_oauth_return_route';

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

async function checkPartnerProfileSubmitted(role: 'merchant' | 'rider', userId: number): Promise<boolean> {
  if (!userId || userId <= 0) return false;
  try {
    const queryPromise =
      role === 'merchant'
        ? supabase
            .from('merchant_profiles')
            .select('user_id, address_text')
            .eq('user_id', userId)
            .maybeSingle()
        : supabase
            .from('rider_profiles')
            .select('user_id, vehicle_plate')
            .eq('user_id', userId)
            .maybeSingle();

    const timeoutPromise = new Promise<{ data: null }>((resolve) =>
      setTimeout(() => resolve({ data: null }), 4000)
    );
    const result = (await Promise.race([queryPromise, timeoutPromise])) as { data: any };
    const row = result?.data;
    if (!row) return false;
    if (role === 'merchant') {
      return Boolean(row.address_text && row.address_text !== 'รอระบุที่อยู่ร้าน');
    }
    return Boolean(row.vehicle_plate && row.vehicle_plate !== 'รอระบุทะเบียน');
  } catch {
    return false;
  }
}

export default function OAuthCallbackScreen() {
  const router = useRouter();
  const { completeOAuthCallback, profile, session, signOut } = useAuth();
  const linkedUrl = Linking.useURL();

  // Separate unmount lifecycle from callback initiation and navigation lock
  // so URL cleanup / StrictMode / Linking updates NEVER cancel redirect!
  const mountedRef = useRef(true);
  const initiatedRef = useRef(false);
  const navigatedRef = useRef(false);

  const [statusText, setStatusText] = useState('กำลังเชื่อมต่อข้อมูลบัญชีเข้าสู่ Dumri...');
  const [showRecovery, setShowRecovery] = useState(false);
  const loginFallbackRoute = APP_VARIANT === 'admin' ? ('/admin/login' as const) : ('/(auth)/login' as const);
  const isDarkSplash = APP_VARIANT_META.statusBarStyle === 'light';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const navigateByProfile = useCallback(
    async (authedProfile: UserProfile) => {
      if (!mountedRef.current || navigatedRef.current) return;
      navigatedRef.current = true;

      if (!isRoleAllowedInCurrentApp(authedProfile.role)) {
        await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE).catch(() => {});
        await signOut();
        if (mountedRef.current) {
          showAlert(
            'บัญชีไม่ตรงกับแอปนี้',
            `บัญชีโซเชียลนี้ผูกกับแอป ${getAppNameForRole(authedProfile.role)} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(authedProfile.role)} หรือเข้าสู่ระบบด้วยเบอร์โทร/อีเมลและรหัสผ่านสำหรับ ${APP_VARIANT_META.displayName} ครับ`
          );
          router.replace(loginFallbackRoute);
        }
        return;
      }

      // 1. Read & ALWAYS consume saved OAuth return route immediately after role-app validation
      let rawReturnRoute: string | null = null;
      try {
        rawReturnRoute = await AsyncStorage.getItem(STORAGE_KEY_OAUTH_RETURN_ROUTE);
        if (rawReturnRoute !== null) {
          await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_RETURN_ROUTE);
        }
      } catch {}

      if (authedProfile.status === 'suspended' || authedProfile.status === 'banned') {
        if (mountedRef.current) router.replace('/pending-approval');
        return;
      }

      // 2. If user initiated Google/Apple linking from Merchant/Rider registration form,
      //    return directly to that form so their name & email are auto-filled cleanly.
      if (
        rawReturnRoute === '/(auth)/merchant-register' ||
        rawReturnRoute === '/(auth)/rider-register'
      ) {
        if (mountedRef.current) {
          router.replace(rawReturnRoute as any);
        }
        return;
      }

      // 3. For pending/unverified Merchant or Rider OAuth signups:
      //    route to registration form if KYC profile is not yet submitted,
      //    or to /pending-approval if already submitted and awaiting Admin review.
      if (
        (authedProfile.role === 'merchant' || authedProfile.role === 'rider') &&
        ['pending', 'rejected', 'needs_revision', 'disqualified'].includes(authedProfile.status)
      ) {
        const submitted = await checkPartnerProfileSubmitted(authedProfile.role, authedProfile.id);
        if (!mountedRef.current) return;
        if (!submitted && authedProfile.status === 'pending') {
          router.replace(
            authedProfile.role === 'merchant' ? '/(auth)/merchant-register' : '/(auth)/rider-register'
          );
          return;
        }
        router.replace('/pending-approval');
        return;
      }

      // 4. Safe internal return route (e.g. originating checkout/shop route after Web OAuth)
      const safeReturnRoute = isSafeOAuthReturnRoute(rawReturnRoute);
      if (safeReturnRoute && isReturnRouteAllowedForRole(safeReturnRoute, authedProfile.role)) {
        if (mountedRef.current) {
          router.replace(safeReturnRoute as any);
        }
        return;
      }

      if (!mountedRef.current) return;
      switch (authedProfile.role) {
        case 'merchant':
          router.replace('/(merchant)');
          break;
        case 'rider':
          router.replace('/(rider)');
          break;
        case 'admin':
          router.replace('/(admin)');
          break;
        case 'customer':
        default:
          router.replace('/(customer)');
          break;
      }
    },
    [router, signOut]
  );

  // Reactive Redirect: the instant AuthContext resolves a real session + profile,
  // enter the app immediately (<1s) even if initialized via onAuthStateChange or mount.
  useEffect(() => {
    if (session?.user && profile && profile.id > 0 && !navigatedRef.current) {
      setStatusText('เชื่อมต่อบัญชีสำเร็จ กำลังพาเข้าสู่แอป...');
      void navigateByProfile(profile);
    }
  }, [session, profile, navigateByProfile]);

  const runFinalize = useCallback(async () => {
    if (!mountedRef.current || navigatedRef.current) return;
    setShowRecovery(false);
    setStatusText('กำลังเชื่อมต่อข้อมูลบัญชีเข้าสู่ Dumri...');

    try {
      const incomingUrl =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? window.location.href
          : linkedUrl || (await Linking.getInitialURL()) || undefined;

      const authedProfile = await completeOAuthCallback(incomingUrl);
      if (!mountedRef.current || navigatedRef.current) return;

      if (!authedProfile) {
        // Check if session/profile already hydrated reactively during await
        const { data: sessCheck } = await supabase.auth.getSession();
        if (!mountedRef.current || navigatedRef.current) return;
        if (sessCheck?.session?.user && profile && profile.id > 0) {
          void navigateByProfile(profile);
          return;
        }
        navigatedRef.current = true;
        showAlert(
          'เข้าสู่ระบบไม่สำเร็จ',
          'ไม่พบข้อมูลการยืนยันตัวตนหรือคุณยกเลิกการเข้าสู่ระบบ กรุณาลองใหม่อีกครั้ง'
        );
        router.replace(loginFallbackRoute);
        return;
      }

      setStatusText('เชื่อมต่อบัญชีสำเร็จ กำลังพาเข้าสู่แอป...');
      await navigateByProfile(authedProfile);
    } catch (err: any) {
      if (!mountedRef.current || navigatedRef.current) return;
      navigatedRef.current = true;
      showAlert(
        'เข้าสู่ระบบไม่สำเร็จ',
        err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อบัญชี กรุณาลองใหม่อีกครั้ง'
      );
      router.replace(loginFallbackRoute);
    }
  }, [completeOAuthCallback, linkedUrl, navigateByProfile, profile, router, loginFallbackRoute]);

  // Run OAuth finalization once on mount
  useEffect(() => {
    if (initiatedRef.current || navigatedRef.current) return;
    initiatedRef.current = true;
    void runFinalize();
  }, [runFinalize]);

  // 8-second emergency recovery hatch so no network stall can ever trap the user
  useEffect(() => {
    const timer = setTimeout(() => {
      if (mountedRef.current && !navigatedRef.current) {
        setShowRecovery(true);
        setStatusText('การเชื่อมต่อใช้เวลานานกว่าปกติ');
      }
    }, 8000);
    return () => clearTimeout(timer);
  }, []);

  const handleRetry = () => {
    if (navigatedRef.current) return;
    initiatedRef.current = true;
    void runFinalize();
  };

  const handleBackToLogin = () => {
    navigatedRef.current = true;
    router.replace(loginFallbackRoute);
  };

  return (
    <View style={[styles.container, { backgroundColor: APP_VARIANT_META.splashBg }]}>
      <StatusBar style={APP_VARIANT_META.statusBarStyle} />
      <DumriSplashLogo width={180} />
      <ActivityIndicator
        size="large"
        color={isDarkSplash ? '#FACC15' : '#0B192C'}
        style={styles.spinner}
      />
      <Text style={[styles.statusText, isDarkSplash && { color: '#FFFFFF' }]}>{statusText}</Text>
      <Text style={[styles.subText, isDarkSplash && { color: '#CBD5E1' }]}>
        มาตรฐานความปลอดภัย OAuth 2.0 (PKCE)
      </Text>

      {showRecovery && (
        <View style={styles.recoveryBox}>
          <Text style={styles.recoveryHint}>
            หากอินเทอร์เน็ตช้าหรือเบราว์เซอร์บล็อกหน้าต่าง คุณสามารถลองใหม่หรือกลับหน้าเข้าสู่ระบบได้ทันที
          </Text>
          <View style={styles.recoveryBtnRow}>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={handleRetry}
              activeOpacity={0.85}
            >
              <Text style={styles.retryBtnText}>ลองเชื่อมต่ออีกครั้ง</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.backLoginBtn}
              onPress={handleBackToLogin}
              activeOpacity={0.85}
            >
              <Text style={styles.backLoginBtnText}>กลับหน้าเข้าสู่ระบบ</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  spinner: {
    marginTop: 28,
    marginBottom: 14,
  },
  statusText: {
    fontSize: 16,
    color: '#0B192C',
    textAlign: 'center',
    ...makeFontStyle('700', 'thai'),
  },
  subText: {
    marginTop: 6,
    fontSize: 12.5,
    color: '#3F3F46',
    textAlign: 'center',
    ...makeFontStyle('500', 'thai'),
  },
  recoveryBox: {
    marginTop: 24,
    maxWidth: 360,
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
  },
  recoveryHint: {
    fontSize: 12.5,
    color: '#334155',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 14,
    ...makeFontStyle('500', 'thai'),
  },
  recoveryBtnRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  retryBtn: {
    flex: 1,
    backgroundColor: '#0B192C',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...makeFontStyle('700', 'thai'),
  },
  backLoginBtn: {
    flex: 1,
    backgroundColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  backLoginBtnText: {
    color: '#0B192C',
    fontSize: 13,
    ...makeFontStyle('700', 'thai'),
  },
});
