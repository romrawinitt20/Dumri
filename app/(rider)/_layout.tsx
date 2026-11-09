import React from 'react';
import { Tabs } from 'expo-router';
import { Text } from 'react-native';

export default function RiderTabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        tabBarActiveTintColor: '#2563EB',
        tabBarInactiveTintColor: '#94A3B8',
        tabBarStyle: {
          height: 60,
          paddingBottom: 8,
          paddingTop: 6,
        },
        headerTitleStyle: {
          fontWeight: '800',
          fontSize: 18,
          color: '#0F172A',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'รับงาน',
          headerTitle: 'ระบบไรเดอร์ (Rider)',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>🛵</Text>,
        }}
      />
      <Tabs.Screen
        name="active-job"
        options={{
          title: 'งานปัจจุบัน',
          headerTitle: 'จัดส่งอาหาร',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>🧭</Text>,
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          title: 'กระเป๋าเงิน',
          headerTitle: 'กระเป๋าเงินไรเดอร์',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>💰</Text>,
        }}
      />
    </Tabs>
  );
}
