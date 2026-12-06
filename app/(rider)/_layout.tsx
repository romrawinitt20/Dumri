import React, { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Platform, View, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../src/context/AuthContext';
import { TabIcon } from '../../src/components/TabIcon';
import { makeFontStyle } from '../../src/theme/typography';
import { DemoStore } from '../../src/services/demoStore';
import {
  OrderVoiceAlertService,
  setupBackgroundAudioAndChannel,
} from '../../src/services/orderVoiceAlertService';
import { appPermissionsService } from '../../src/services/appPermissionsService';
import { getSafeTabBarPaddingBottom } from '../../src/hooks/useSafeSheetPadding';
import { isRoleAllowedInCurrentApp, isSingleRoleApp } from '../../src/config/appVariant';

export default function RiderTabsLayout() {
  const { session, profile, loading, signOut } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBottomPad = getSafeTabBarPaddingBottom(insets.bottom);
  const tabBarHeight = (Platform.OS === 'ios' ? 70 : 72) + tabBottomPad;

  const hasRealJwt = Boolean(session?.access_token && !session.access_token.startsWith('token-'));

  useEffect(() => {
    if (loading) return;

    if (!isRoleAllowedInCurrentApp('rider')) {
      router.replace('/(auth)/login');
      return;
    }

    if (!session || !profile || !hasRealJwt) {
      router.replace('/(auth)/login');
      return;
    }

    if (profile.role !== 'rider') {
      if (isSingleRoleApp) {
        void signOut().finally(() => {
          router.replace('/(auth)/login');
        });
        return;
      }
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
      return;
    }

    if (profile.status !== 'active') {
      router.replace('/pending-approval');
    }
  }, [session, profile, loading, router, signOut]);

  useEffect(() => {
    if (loading || !session || !profile || profile.role !== 'rider' || profile.status !== 'active') return;

    // Configure background audio & high-priority notification channel for screen off
    setupBackgroundAudioAndChannel();

    // Ensure camera & photo permissions are active for rider operations
    appPermissionsService.requestAllPermissions().catch((e) => {
      console.warn('Rider permission request:', e);
    });

    // Global order listener for Rider Portal (fires even if user is on other tabs or screen is off)
    const unsubscribeDemo = DemoStore.subscribeOrders(async (order, action) => {
      if (!order || order.rider_accepted_at) return;

      // Never re-trigger incoming job alert when rider just accepted a job (status_changed -> rider_assigned)
      if (action === 'status_changed' && order.status === 'rider_assigned') {
        return;
      }

      // Skip voice alerts if rider already has >= 3 active unclosed jobs
      try {
        const allOrders = await DemoStore.getOrders();
        const activeCount = allOrders.filter(
          (o) =>
            o.id !== order.id &&
            o.delivery_mode !== 'pickup' &&
            ['rider_assigned', 'picked_up', 'delivering'].includes(o.status) &&
            o.rider_id === profile.id
        ).length;
        if (activeCount >= 3) return;
      } catch {}

      // 1. Check if it's a new ride/mart/express booking (offered to this rider or pool)
      const isRideJobForMe =
        ['ride', 'mart', 'parcel'].includes(order.order_type || '') &&
        (!order.rider_id || order.rider_id === profile.id) &&
        ((action === 'created' && ['placed', 'rider_assigned'].includes(order.status)) ||
          order.status === 'placed');

      // 2. Check if it's an unassigned food order
      const isFoodJobForMe =
        (!order.order_type || order.order_type === 'food') &&
        !order.rider_id &&
        ['placed', 'preparing', 'ready_for_pickup'].includes(order.status);

      if (isRideJobForMe || isFoodJobForMe) {
        await OrderVoiceAlertService.triggerRiderJobAlert({
          id: order.id,
          order_type: order.order_type,
          vehicle_type: order.vehicle_type,
          order_no: order.order_no,
          shop_name: order.shop_name,
          shop_address: order.shop_address,
          delivery_address: order.delivery_address,
          rider_payout: order.rider_payout,
          delivery_fee: order.delivery_fee,
          distance_km: order.distance_km,
        });
      }
    });

    return () => {
      unsubscribeDemo();
    };
  }, [session, profile?.id, profile?.role, profile?.status, loading]);

  if (
    loading ||
    !isRoleAllowedInCurrentApp('rider') ||
    !session ||
    !profile ||
    !hasRealJwt ||
    profile.role !== 'rider' ||
    profile.status !== 'active'
  ) {
    return (
      <View style={{ flex: 1, backgroundColor: '#FFFFFF', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#FACC15" />
      </View>
    );
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: '#0F172A',
        tabBarInactiveTintColor: '#64748B',
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: '#E2E8F0',
          borderTopWidth: 1,
          height: tabBarHeight,
          paddingBottom: tabBottomPad,
          paddingTop: 6,
        },
        tabBarIconStyle: {
          height: 26,
          marginBottom: 2,
        },
        tabBarLabelStyle: {
          fontSize: 12.5,
          lineHeight: 19,
          paddingBottom: 1,
          includeFontPadding: false,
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
