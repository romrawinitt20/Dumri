import React, { useEffect } from 'react';
import { Platform, View, ActivityIndicator } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../src/context/AuthContext';
import { CartProvider } from '../src/context/CartContext';
import {
  APP_FONT_ASSETS,
  applyNativeTypographyPatch,
  injectWebTypographyStyles,
  makeFontStyle,
  syncWebFontFacesFromExpo,
} from '../src/theme/typography';

if (Platform.OS === 'web') {
  injectWebTypographyStyles();
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(APP_FONT_ASSETS);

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
      <View style={{ flex: 1, backgroundColor: '#0B0B0B', alignItems: 'center', justifyContent: 'center' }}>
        <StatusBar style="light" backgroundColor="#0B0B0B" />
        <ActivityIndicator size="large" color="#FACC15" />
      </View>
    );
  }

  if (Platform.OS !== 'web' && fontsLoaded) {
    applyNativeTypographyPatch();
  }

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <CartProvider>
          <StatusBar style="light" backgroundColor="#0B0B0B" />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: '#0B0B0B' },
              animation: 'slide_from_right',
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="(auth)" options={{ headerShown: false }} />
            <Stack.Screen name="(customer)" options={{ headerShown: false }} />
            <Stack.Screen name="(merchant)" options={{ headerShown: false }} />
            <Stack.Screen name="(rider)" options={{ headerShown: false }} />
            <Stack.Screen name="(admin)" options={{ headerShown: false }} />
            <Stack.Screen name="admin/login" options={{ headerShown: false }} />
            <Stack.Screen
              name="pending-approval"
              options={{
                title: 'รอการอนุมัติ',
                headerShown: true,
                headerStyle: { backgroundColor: '#121214' },
                headerTintColor: '#FACC15',
                headerTitleStyle: {
                  color: '#FFFFFF',
                  ...(fontsLoaded || Platform.OS === 'web'
                    ? makeFontStyle('800')
                    : { fontWeight: '800' }),
                },
              }}
            />
          </Stack>
        </CartProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
