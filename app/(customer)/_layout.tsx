import React, { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Text, Platform, View, ActivityIndicator } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { TabIcon } from '../../src/components/TabIcon';

export default function CustomerTabsLayout() {
  const { session, profile, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    if (!session || !profile) {
      router.replace('/(auth)/login');
      return;
    }

    if (profile.role !== 'customer') {
      switch (profile.role) {
        case 'merchant':
          router.replace('/(merchant)');
          break;
        case 'rider':
          router.replace('/(rider)');
          break;
        case 'admin':
          router.replace('/(admin)');
          break;
      }
    }
  }, [session, profile, loading, router]);

  if (loading || !profile || profile.role !== 'customer') {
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
          height: Platform.OS === 'ios' ? 84 : 64,
          paddingBottom: Platform.OS === 'ios' ? 24 : 10,
          paddingTop: 8,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'หน้าแรก',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="home" size={22} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="cart"
        options={{
          title: 'รถเข็น',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="cart" size={22} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: 'คำสั่งซื้อ',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="orders" size={22} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'โปรไฟล์',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="user" size={22} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="checkout"
        options={{
          href: null,
        }}
      />
      <Tabs.Screen
        name="shop/[id]"
        options={{
          href: null,
        }}
      />
      <Tabs.Screen
        name="order/[id]"
        options={{
          href: null,
        }}
      />
    </Tabs>
  );
}
