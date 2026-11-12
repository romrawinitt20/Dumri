import React, { useEffect, useState } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Platform, View, ActivityIndicator } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { TabIcon } from '../../src/components/TabIcon';
import { makeFontStyle } from '../../src/theme/typography';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';
import { RiderRegistrationService } from '../../src/services/riderRegistrationService';
import { WithdrawalService } from '../../src/services/withdrawalService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { RiderProfileService } from '../../src/services/riderProfileService';

export default function AdminTabsLayout() {
  const { session, profile, loading } = useAuth();
  const router = useRouter();
  const [pendingCount, setPendingCount] = useState<number>(0);

  useEffect(() => {
    const checkPending = async () => {
      try {
        const [merchants, riders, withdrawals, merchantEdits, riderEdits] = await Promise.all([
          MerchantRegistrationService.getPendingMerchants(),
          RiderRegistrationService.getPendingRiders(),
          WithdrawalService.getAllRequests(),
          MerchantProfileService.getPendingChangeRequests(),
          RiderProfileService.getPendingChangeRequests(),
        ]);
        const pendingWd = withdrawals.filter((w) => w.status === 'pending');
        setPendingCount(
          merchants.length + riders.length + pendingWd.length + merchantEdits.length + riderEdits.length
        );
      } catch {}
    };
    checkPending();
    const interval = setInterval(checkPending, 4000);
    return () => clearInterval(interval);
  }, []);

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
          title: 'ภาพรวม',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="chart" size={24} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="verify"
        options={{
          title: 'ตรวจอนุมัติ & สลิป',
          tabBarBadge: pendingCount > 0 ? pendingCount : undefined,
          tabBarBadgeStyle: {
            backgroundColor: '#EF4444',
            color: '#FFFFFF',
            fontSize: 10,
            ...makeFontStyle('900', 'inter'),
          },
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="search" size={24} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="ledger"
        options={{
          title: 'บัญชี & ภาษี 7%',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name="orders" size={24} color={color} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}
