import React from 'react';
import { Tabs } from 'expo-router';
import { Text } from 'react-native';

export default function MerchantTabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        tabBarActiveTintColor: '#EA580C',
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
          title: 'ร้านของฉัน',
          headerTitle: 'ระบบร้านค้า (Merchant)',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>🏪</Text>,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: 'ออเดอร์',
          headerTitle: 'จัดการคำสั่งซื้อ',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>🔔</Text>,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: 'เมนูอาหาร',
          headerTitle: 'จัดการรายการอาหาร',
          tabBarIcon: () => <Text style={{ fontSize: 20 }}>📜</Text>,
        }}
      />
    </Tabs>
  );
}
