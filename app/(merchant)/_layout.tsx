import React from 'react';
import { Tabs } from 'expo-router';
import { Text, Platform } from 'react-native';

export default function MerchantTabsLayout() {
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
