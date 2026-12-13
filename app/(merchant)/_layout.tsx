import React, { useEffect, useState } from 'react';
import { Tabs, useRouter } from 'expo-router';
import {
  Platform,
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import { makeFontStyle } from '../../src/theme/typography';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { LaundryService } from '../../src/services/laundryService';
import { MERCHANT_COLORS } from '../../src/constants/merchantTheme';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { getSafeTabBarPaddingBottom } from '../../src/hooks/useSafeSheetPadding';
import {
  OrderVoiceAlertService,
  setupBackgroundAudioAndChannel,
} from '../../src/services/orderVoiceAlertService';
import { isRoleAllowedInCurrentApp, isSingleRoleApp } from '../../src/config/appVariant';

const FOOD_SUB_PAGE_ROUTES = new Set(['reviews', 'profile', 'settings', 'staff', 'laundry']);
const LAUNDRY_SUB_PAGE_ROUTES = new Set(['reviews', 'profile', 'settings', 'staff', 'orders', 'menu']);

export default function MerchantTabsLayout() {
  const { session, profile, loading, signOut } = useAuth();
  const { isOwner, can } = useMerchantStaffSession();
  const router = useRouter();
  const [activeOrderBadge, setActiveOrderBadge] = useState<number>(0);
  const [businessType, setBusinessType] = useState<'food' | 'laundry'>('food');

  const hasRealJwt = Boolean(session?.access_token && !session.access_token.startsWith('token-'));

  useEffect(() => {
    if (loading) return;

    if (!isRoleAllowedInCurrentApp('merchant')) {
      router.replace('/(auth)/login');
      return;
    }

    if (!session || !profile || !hasRealJwt) {
      router.replace('/(auth)/login');
      return;
    }

    if (profile.role !== 'merchant') {
      if (isSingleRoleApp) {
        void signOut().finally(() => {
          router.replace('/(auth)/login');
        });
        return;
      }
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
      return;
    }

    if (profile.status !== 'active') {
      router.replace('/pending-approval');
    }
  }, [session, profile, loading, router, signOut]);

  useEffect(() => {
    if (
      loading ||
      !session ||
      !profile ||
      profile.role !== 'merchant' ||
      profile.status !== 'active'
    ) {
      return;
    }

    // Configure background audio & high-priority notification channel for screen off
    setupBackgroundAudioAndChannel();

    const currentMerchantId = profile.id;
    let active = true;
    let currentBizType: 'food' | 'laundry' = 'food';

    const refreshBadge = async (bizOverride?: 'food' | 'laundry') => {
      const effectiveType = bizOverride ?? currentBizType;
      try {
        if (effectiveType === 'laundry') {
          const lOrders = await LaundryService.listMerchantOrders(currentMerchantId);
          const activeCount = lOrders.filter((o) =>
            [
              'pending_washer',
              'pickup_in_progress',
              'received_inspecting_payment',
              'waiting_machine',
              'washing',
              'drying',
            ].includes(o.status)
          ).length;
          if (active) setActiveOrderBadge(activeCount);
        } else {
          const allOrders = await DemoStore.getOrders();
          const activeCount = allOrders.filter(
            (o) =>
              o.merchant_id === currentMerchantId &&
              (o.status === 'placed' || o.status === 'merchant_accepted' || o.status === 'preparing')
          ).length;
          if (active) setActiveOrderBadge(activeCount);
        }
      } catch {}
    };

    supabase
      .from('merchant_profiles')
      .select('business_type')
      .eq('user_id', currentMerchantId)
      .maybeSingle()
      .then(({ data: mp }) => {
        if (!active) return;
        currentBizType = mp?.business_type === 'laundry' ? 'laundry' : 'food';
        setBusinessType(currentBizType);
        void refreshBadge(currentBizType);
      });

    void refreshBadge();

    // Global order listener for Merchant Portal (strictly scoped to this merchant)
    const unsubscribeDemo = DemoStore.subscribeOrders(async (order, action) => {
      if (currentBizType === 'laundry') return;
      const isMyMerchant = order.merchant_id === currentMerchantId;
      if (isMyMerchant) {
        refreshBadge('food');
      }
      if (isMyMerchant && (action === 'created' || order.status === 'placed')) {
        await OrderVoiceAlertService.triggerMerchantOrderAlert({
          id: order.id,
          order_no: order.order_no,
          shop_name: order.shop_name,
          total_amount: order.total_amount,
          subtotal: order.subtotal,
        });
      }
    });

    const unsubscribeLaundry = LaundryService.subscribeLaundryOrders((updated) => {
      if (Number(updated.merchant_id) === currentMerchantId && currentBizType === 'laundry') {
        void refreshBadge('laundry');
      }
    });

    return () => {
      active = false;
      unsubscribeDemo();
      unsubscribeLaundry();
    };
  }, [session, profile?.id, profile?.role, profile?.status, loading]);

  if (
    loading ||
    !isRoleAllowedInCurrentApp('merchant') ||
    !session ||
    !profile ||
    !hasRealJwt ||
    profile.role !== 'merchant' ||
    profile.status !== 'active'
  ) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: '#FFFFFF',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <ActivityIndicator size="large" color={MERCHANT_COLORS.gold} />
      </View>
    );
  }

  const showReportsTab = isOwner || can('can_view_insights');

  const visibleBottomTabs: Array<{
    name: string;
    label: string;
    icon: TabIconName;
    badge?: number;
  }> =
    businessType === 'laundry'
      ? [
          {
            name: 'laundry',
            label: 'งานซัก-อบ',
            icon: 'orders',
            badge: activeOrderBadge > 0 ? activeOrderBadge : undefined,
          },
          {
            name: 'index',
            label: 'ร้านซัก/สาขา',
            icon: 'shop',
          },
          ...(showReportsTab
            ? [
                {
                  name: 'reports',
                  label: isOwner ? 'กระเป๋าเงิน' : 'ข้อมูลเชิงลึก',
                  icon: (isOwner ? 'wallet' : 'chart') as TabIconName,
                },
              ]
            : []),
        ]
      : [
          {
            name: 'orders',
            label: 'คำสั่งซื้อ',
            icon: 'orders',
            badge: activeOrderBadge > 0 ? activeOrderBadge : undefined,
          },
          {
            name: 'index',
            label: 'ร้านค้า/สาขา',
            icon: 'shop',
          },
          {
            name: 'menu',
            label: 'เมนู',
            icon: 'menu',
          },
          ...(showReportsTab
            ? [
                {
                  name: 'reports',
                  label: isOwner ? 'กระเป๋าเงิน' : 'ข้อมูลเชิงลึก',
                  icon: (isOwner ? 'wallet' : 'chart') as TabIconName,
                },
              ]
            : []),
        ];

  const hiddenSubPages = businessType === 'laundry' ? LAUNDRY_SUB_PAGE_ROUTES : FOOD_SUB_PAGE_ROUTES;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
      }}
      tabBar={({ state, navigateToTab, insets }) => {
        const focusedRoute = state.routes[state.index];
        const focusedName = focusedRoute?.name || 'index';

        // Hide bottom tab bar on full-screen sub-pages
        // while keeping all routes declared & reachable without Expo Router v58 hidden redirects.
        if (hiddenSubPages.has(focusedName)) {
          return null;
        }

        const bottomPad = getSafeTabBarPaddingBottom(insets?.bottom || 0);

        return (
          <View style={[styles.tabBarContainer, { paddingBottom: bottomPad }]}>
            {visibleBottomTabs.map((tab) => {
              const targetRoute = state.routes.find((r) => r.name === tab.name);
              const focused = focusedName === tab.name;

              return (
                <TouchableOpacity
                  key={tab.name}
                  style={styles.tabItem}
                  activeOpacity={0.78}
                  onPress={() => {
                    if (targetRoute) {
                      navigateToTab(targetRoute.key);
                    } else {
                      router.push(
                        tab.name === 'index'
                          ? ('/(merchant)' as any)
                          : (`/(merchant)/${tab.name}` as any)
                      );
                    }
                  }}
                >
                  <View style={styles.iconWrap}>
                    <TabIcon
                      name={tab.icon}
                      size={22}
                      color={focused ? MERCHANT_COLORS.navy : MERCHANT_COLORS.textSubtle}
                      duotoneFill={focused ? '#FACC15' : undefined}
                      focused={focused}
                    />
                    {tab.badge ? (
                      <View style={styles.badgePill}>
                        <Text style={styles.badgeText}>
                          {tab.badge > 99 ? '99+' : tab.badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.tabLabel,
                      focused ? styles.tabLabelActive : styles.tabLabelInactive,
                    ]}
                    numberOfLines={1}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        );
      }}
    >
      {/* All 8 merchant routes declared normally (never hidden) so Expo Router v58 NEVER bounces navigation back to index */}
      <Tabs.Screen name="index" options={{ title: 'ร้านค้า/สาขา' }} />
      <Tabs.Screen name="orders" options={{ title: 'คำสั่งซื้อ' }} />
      <Tabs.Screen name="menu" options={{ title: 'เมนู' }} />
      <Tabs.Screen
        name="reports"
        options={{ title: isOwner ? 'กระเป๋าเงิน' : 'ข้อมูลเชิงลึก' }}
      />
      <Tabs.Screen name="reviews" options={{ title: 'คะแนนรีวิว' }} />
      <Tabs.Screen name="profile" options={{ title: 'ข้อมูลร้านค้า/สาขา' }} />
      <Tabs.Screen name="settings" options={{ title: 'การตั้งค่า' }} />
      <Tabs.Screen name="staff" options={{ title: 'พนักงานของฉัน' }} />
      <Tabs.Screen name="laundry" options={{ title: 'ซัก-อบผ้า' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBarContainer: {
    flexDirection: 'row',
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
    paddingTop: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  iconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    height: 26,
  },
  badgePill: {
    position: 'absolute',
    top: -5,
    right: -12,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: MERCHANT_COLORS.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...makeFontStyle('800'),
  },
  tabLabel: {
    fontSize: 11.5,
    lineHeight: 18,
    marginTop: 3,
    includeFontPadding: false,
  },
  tabLabelActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  tabLabelInactive: {
    color: MERCHANT_COLORS.textSubtle,
    ...makeFontStyle('600'),
  },
});
