import React from 'react';
import { Tabs } from 'expo-router';
import { Text } from 'react-native';

export default function AdminTabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        tabBarActiveTintColor: '#7C3AED',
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
          title: 'ภาพรวม',
          headerTitle: 'แผงควบคุมแอดมิน (Admin)',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>📊</Text>,
        }}
      />
      <Tabs.Screen
        name="verify"
        options={{
          title: 'ตรวจสอบ',
          headerTitle: 'ตรวจสอบร้านค้า & ไรเดอร์ & สลิป',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>🔍</Text>,
        }}
      />
      <Tabs.Screen
        name="ledger"
        options={{
          title: 'การเงิน & ภาษี',
          headerTitle: 'บัญชีระบบ & ภาษีสำรอง 7%',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>📑</Text>,
        }}
      />
    </Tabs>
  );
}
