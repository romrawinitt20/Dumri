import React, { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Platform, View, ActivityIndicator } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { TabIcon } from '../../src/components/TabIcon';

export default function AdminTabsLayout() {
  const { session, profile, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    if (!session || !profile) {
      router.replace('/(auth)/login');
      return;
    }

    if (profile.role !== 'admin') {
      switch (profile.role) {
        case 'merchant':
          router.replace('/(merchant)');
          break;
        case 'rider':
          router.replace('/(rider)');
          break;
        case 'customer':
        default:
          router.replace('/(customer)');
          break;
      }
    }
  }, [session, profile, loading, router]);

  if (loading || !profile || profile.role !== 'admin') {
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
          title: 'ภาพรวม',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="chart" size={20} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="verify"
        options={{
          title: 'ตรวจอนุมัติ & สลิป',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="search" size={20} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="ledger"
        options={{
          title: 'บัญชี & ภาษี 7%',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="orders" size={20} color={color} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}
