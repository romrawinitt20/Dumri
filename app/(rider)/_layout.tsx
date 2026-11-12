import React, { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Platform, View, ActivityIndicator } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { TabIcon } from '../../src/components/TabIcon';
import { makeFontStyle } from '../../src/theme/typography';

export default function RiderTabsLayout() {
  const { session, profile, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    if (!session || !profile) {
      router.replace('/(auth)/login');
      return;
    }

    if (profile.role !== 'rider') {
      switch (profile.role) {
        case 'merchant':
          router.replace('/(merchant)');
          break;
        case 'admin':
          router.replace('/(admin)');
          break;
        case 'customer':
        default:
          router.replace('/(customer)');
          break;
      }
    }
  }, [session, profile, loading, router]);

  if (loading || !profile || profile.role !== 'rider') {
    return (
      <View style={{ flex: 1, backgroundColor: '#0B0B0B', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#FACC15" />
      </View>
    );
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#FFFFFF',
        tabBarInactiveTintColor: '#71717A',
        tabBarStyle: {
          backgroundColor: '#0E0E0E',
          borderTopColor: '#1F1F1F',
          borderTopWidth: 1,
          height: Platform.OS === 'ios' ? 88 : 68,
          paddingBottom: Platform.OS === 'ios' ? 24 : 10,
          paddingTop: 8,
        },
        tabBarLabelStyle: {
          fontSize: 13,
          ...makeFontStyle('800'),
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'รับงาน',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="scooter" size={24} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="active-job"
        options={{
          title: 'งานปัจจุบัน',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="navigation" size={24} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          title: 'กระเป๋าเงิน',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="wallet" size={24} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'โปรไฟล์',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="user" size={24} color={color} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}
