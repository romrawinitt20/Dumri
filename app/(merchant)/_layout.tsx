import React, { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Text, Platform, View, ActivityIndicator } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';

export default function MerchantTabsLayout() {
  const { session, profile, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    if (!session || !profile) {
      router.replace('/(auth)/login');
      return;
    }

    if (profile.role !== 'merchant') {
      switch (profile.role) {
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
    }
  }, [session, profile, loading, router]);

  if (loading || !profile || profile.role !== 'merchant') {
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
        tabBarActiveTintColor: '#FACC15',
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
          title: 'ร้านของฉัน',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>🏪</Text>,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: 'ออเดอร์',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>🔔</Text>,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: 'เมนูอาหาร',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>📜</Text>,
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: 'รายงาน & รายได้',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>📊</Text>,
        }}
      />
      <Tabs.Screen
        name="reviews"
        options={{
          title: 'รีวิวร้านค้า',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>⭐</Text>,
        }}
      />
    </Tabs>
  );
}
