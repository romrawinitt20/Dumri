import React from 'react';
import { Tabs } from 'expo-router';
import { Text, Platform } from 'react-native';

export default function RiderTabsLayout() {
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
          title: 'รับงาน',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>🛵</Text>,
        }}
      />
      <Tabs.Screen
        name="active-job"
        options={{
          title: 'งานปัจจุบัน',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>🧭</Text>,
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          title: 'กระเป๋าเงิน',
          tabBarIcon: ({ color }) => <Text style={{ fontSize: 18, color }}>💰</Text>,
        }}
      />
    </Tabs>
  );
}
