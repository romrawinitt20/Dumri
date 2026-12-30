import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  StyleSheet,
  Pressable,
  View,
  Animated,
  Easing,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useAuth } from '../src/context/AuthContext';
import {
  DumriOrbitSplashWordmark,
  SPLASH_HOLD_END_MS,
  SPLASH_FADE_OUT_MS,
} from '../src/components/DumriOrbitSplashWordmark';
import { APP_VARIANT, APP_VARIANT_META, isRoleAllowedInCurrentApp } from '../src/config/appVariant';
import { getDefaultAdminRoute } from '../src/utils/adminRoleGuard';
import { checkPartnerProfileSubmitted } from '../src/utils/partnerOnboardingHelper';
import { HomePreloadService } from '../src/services/homePreloadService';
import { RiderProfileService } from '../src/services/riderProfileService';

const DUMRI_BRAND_YELLOW = '#FACC15';

export default function IndexScreen() {
  const { session, profile, adminAccess, adminAccessLoading, loading } = useAuth();
  const authPending = loading || (profile?.role === 'admin' && adminAccessLoading);
  const router = useRouter();
  const { width } = useWindowDimensions();

  const [splashReadyToExit, setSplashReadyToExit] = useState(false);
  const hasNavigatedRef = useRef(false);
  const containerOpacity = useRef(new Animated.Value(1)).current;

  const useNativeDriver = Platform.OS !== 'web';
  const logoWidth = Math.max(196, Math.min(Math.round(width * 0.62), 280));
  const glowSize = Math.round(logoWidth * 1.45);

  useEffect(() => {
    // Kick off public restaurant catalog preload immediately on Splash frame 0 for customer app
    if (APP_VARIANT === 'customer') {
      void HomePreloadService.preloadCustomerPublicCatalog();
    }

    // 0.00s – 1.15s: Letters orbit into "Dumri" + 24K gold dot lands over 'i'
    // 1.15s – 2.32s: Holds crisply for 1.17s while Auth & SWR caches finish in parallel
    // 2.32s – 2.50s: Smooth 180ms fade into Home / Login (total = 2.50 seconds exact)
    const timer = setTimeout(() => {
      setSplashReadyToExit(true);
    }, SPLASH_HOLD_END_MS);

    return () => clearTimeout(timer);
  }, []);

  const resolveDestination = useCallback(() => {
    if (!session || !profile || !isRoleAllowedInCurrentApp(profile.role)) {
      return APP_VARIANT === 'admin' ? ('/admin/login' as const) : ('/(auth)/login' as const);
    }

    if (
      profile.status === 'suspended' ||
      profile.status === 'banned' ||
      (['pending', 'rejected', 'needs_revision', 'disqualified'].includes(profile.status) &&
        (profile.role === 'merchant' || profile.role === 'rider'))
    ) {
      return '/pending-approval' as const;
    }

    switch (profile.role) {
      case 'merchant':
        return '/(merchant)' as const;
      case 'rider':
        return '/(rider)' as const;
      case 'admin':
        return getDefaultAdminRoute(adminAccess);
      case 'customer':
      default:
        return '/(customer)' as const;
    }
  }, [session, profile, adminAccess]);

  useEffect(() => {
    if (authPending) return;
    const dest = resolveDestination();
    if (dest === '/(customer)') {
      void HomePreloadService.preloadCustomerHome(profile?.id);
    } else if (dest === '/(merchant)' && profile?.id) {
      void HomePreloadService.preloadMerchantHome(profile.id, profile.full_name);
    } else if (dest === '/(rider)' && profile?.id) {
      void RiderProfileService.getRiderProfile(profile.id).catch(() => null);
    }
  }, [authPending, resolveDestination, profile?.id, profile?.full_name]);

  const navigateAway = useCallback(async () => {
    if (hasNavigatedRef.current || authPending) return;
    hasNavigatedRef.current = true;
    let destination: string = resolveDestination();

    if (
      destination === '/pending-approval' &&
      profile &&
      profile.status === 'pending' &&
      (profile.role === 'merchant' || profile.role === 'rider')
    ) {
      const submitted = await checkPartnerProfileSubmitted(profile.role, profile.id);
      if (!submitted) {
        destination =
          profile.role === 'merchant'
            ? '/(auth)/merchant-register'
            : '/(auth)/rider-register';
      }
    }

    if (destination === '/(customer)' || destination === '/(merchant)') {
      await HomePreloadService.waitForDestinationPreload(destination, 650, profile?.id);
    }

    Animated.timing(containerOpacity, {
      toValue: 0,
      duration: SPLASH_FADE_OUT_MS,
      easing: Easing.in(Easing.quad),
      useNativeDriver,
    }).start(() => {
      router.replace(destination as any);
    });
  }, [containerOpacity, authPending, resolveDestination, profile, router, useNativeDriver]);

  useEffect(() => {
    if (authPending || !splashReadyToExit) return;
    navigateAway();
  }, [authPending, splashReadyToExit, navigateAway]);

  return (
    <Pressable
      style={[styles.container, { backgroundColor: APP_VARIANT_META.splashBg }]}
      onPress={navigateAway}
      accessible
      accessibilityRole="button"
      accessibilityLabel={APP_VARIANT_META.displayName}
    >
      <StatusBar style={APP_VARIANT_META.statusBarStyle} />

      {/* Subtle warm golden center glow behind the orbiting letters */}
      <View
        pointerEvents="none"
        style={[
          styles.centerGlow,
          {
            width: glowSize,
            height: glowSize,
            borderRadius: glowSize / 2,
          },
        ]}
      />

      <Animated.View
        style={[
          styles.logoWrap,
          {
            opacity: containerOpacity,
          },
        ]}
      >
        <DumriOrbitSplashWordmark width={logoWidth} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: DUMRI_BRAND_YELLOW,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  centerGlow: {
    position: 'absolute',
    backgroundColor: 'rgba(254, 240, 138, 0.42)',
  },
  logoWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -12,
  },
});
