import React, { useEffect } from 'react';
import { AppState, Platform, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../src/context/AuthContext';
import { CartProvider } from '../src/context/CartContext';
import { LanguageProvider } from '../src/context/LanguageContext';
import {
  APP_FONT_ASSETS,
  applyNativeTypographyPatch,
  injectWebTypographyStyles,
  makeFontStyle,
  syncWebFontFacesFromExpo,
} from '../src/theme/typography';
import { purgeLegacyDemoData } from '../src/services/demoStore';
import { APP_VARIANT_META } from '../src/config/appVariant';
import { DumriNativeAudioHost } from '../src/components/DumriNativeAudioHost';
import { DumriMourningIconSync } from '../src/components/DumriMourningIconSync';
import { QuickToastHost } from '../src/components/QuickToastHost';
import { checkAndFetchOtaUpdateSilently } from '../src/utils/otaUpdateHelper';

if (Platform.OS === 'web') {
  injectWebTypographyStyles();
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(APP_FONT_ASSETS);

  useEffect(() => {
    // Play Store policy: Camera/Photo/Location permissions are requested just-in-time on feature use, never on cold start.
    // Autonomous Enterprise HQ Daemon starts strictly inside app/(admin)/_layout.tsx for active Super Admin only.
    purgeLegacyDemoData().catch((err) => {
      console.warn('Legacy demo purge warning:', err);
    });

    // Silent OTA update fetch in production native builds (isolated per variant via channel + runtimeVersion)
    checkAndFetchOtaUpdateSilently().catch(() => {});
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        checkAndFetchOtaUpdateSilently().catch(() => {});
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') {
      injectWebTypographyStyles();
      if (fontsLoaded) {
        syncWebFontFacesFromExpo();
      }
      return;
    }

    if (fontsLoaded) {
      applyNativeTypographyPatch();
    }
  }, [fontsLoaded]);

  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: APP_VARIANT_META.splashBg,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <StatusBar style={APP_VARIANT_META.statusBarStyle} />
      </View>
    );
  }


  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <AuthProvider>
          <CartProvider>
            <DumriNativeAudioHost />
            <DumriMourningIconSync />
            <QuickToastHost />
            <StatusBar style={APP_VARIANT_META.statusBarStyle} />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: '#FFFFFF' },
                animation: 'slide_from_right',
              }}
            >
            <Stack.Screen
              name="index"
              options={{
                headerShown: false,
                animation: 'fade',
                contentStyle: { backgroundColor: APP_VARIANT_META.splashBg },
              }}
            />
            <Stack.Screen name="(auth)" options={{ headerShown: false, animation: 'fade' }} />
            <Stack.Screen
              name="auth/callback"
              options={{
                headerShown: false,
                animation: 'fade',
                contentStyle: { backgroundColor: APP_VARIANT_META.splashBg },
              }}
            />
            <Stack.Screen name="(customer)" options={{ headerShown: false }} />
            <Stack.Screen name="shop" options={{ headerShown: false }} />
            <Stack.Screen name="order" options={{ headerShown: false }} />
            <Stack.Screen name="chat" options={{ headerShown: false }} />
            <Stack.Screen name="promotions" options={{ headerShown: false }} />
            <Stack.Screen name="ride" options={{ headerShown: false }} />
            <Stack.Screen name="mart" options={{ headerShown: false }} />
            <Stack.Screen name="laundry" options={{ headerShown: false }} />
            <Stack.Screen name="laundry-order" options={{ headerShown: false }} />
            <Stack.Screen name="community" options={{ headerShown: false }} />
            <Stack.Screen name="community-chat" options={{ headerShown: false }} />
            <Stack.Screen name="community-profile" options={{ headerShown: false }} />
            <Stack.Screen name="sos" options={{ headerShown: false }} />
            <Stack.Screen name="cart" options={{ headerShown: false }} />
            <Stack.Screen name="checkout" options={{ headerShown: false }} />
            <Stack.Screen name="(merchant)" options={{ headerShown: false }} />
            <Stack.Screen name="(rider)" options={{ headerShown: false }} />
            <Stack.Screen name="(admin)" options={{ headerShown: false }} />
            <Stack.Screen name="admin/login" options={{ headerShown: false }} />
            <Stack.Screen
              name="pending-approval"
              options={{
                title: 'รอการอนุมัติ',
                headerShown: true,
                headerStyle: { backgroundColor: '#FFFFFF' },
                headerTintColor: '#0F172A',
                headerTitleStyle: {
                  color: '#0F172A',
                  ...(fontsLoaded || Platform.OS === 'web'
                    ? makeFontStyle('800')
                    : { fontWeight: '800' }),
                },
              }}
            />
            </Stack>
          </CartProvider>
        </AuthProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}
