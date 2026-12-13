import React, { useEffect, useState } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Platform, View, ActivityIndicator, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect, Line, Circle } from 'react-native-svg';
import { useAuth } from '../../src/context/AuthContext';
import { makeFontStyle } from '../../src/theme/typography';
import { DemoStore } from '../../src/services/demoStore';
import { ComplaintService } from '../../src/services/complaintService';
import { OrderChatService } from '../../src/services/orderChatService';
import { getSafeTabBarPaddingBottom } from '../../src/hooks/useSafeSheetPadding';
import { isRoleAllowedInCurrentApp, isSingleRoleApp } from '../../src/config/appVariant';
import { useLanguage } from '../../src/context/LanguageContext';

function CustomerTabBarIcon({
  name,
  focused,
  showBadge,
}: {
  name: 'home' | 'orders' | 'chat' | 'user';
  focused: boolean;
  showBadge?: boolean;
}) {
  const strokeColor = focused ? '#18181B' : '#52525B';

  if (name === 'home') {
    return (
      <View style={styles.iconWrap}>
        <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
          <Path
            d="M3 10.5L12 3l9 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20v-9.5Z"
            fill={focused ? '#FACC15' : '#E2E8F0'}
            fillOpacity={focused ? 0.9 : 0.35}
            stroke={strokeColor}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M9.5 21.5V14h5v7.5"
            fill={focused ? '#18181B' : '#FFFFFF'}
            stroke={strokeColor}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
    );
  }

  if (name === 'orders') {
    return (
      <View style={styles.iconWrap}>
        <Svg width={23} height={23} viewBox="0 0 24 24" fill="none">
          <Rect
            x="4"
            y="3"
            width="16"
            height="18"
            rx="2.5"
            fill={focused ? '#FEF08A' : '#E2E8F0'}
            fillOpacity={focused ? 1 : 0.35}
            stroke={strokeColor}
            strokeWidth={1.9}
          />
          <Line x1="8" y1="8" x2="16" y2="8" stroke={strokeColor} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="8" y1="12" x2="16" y2="12" stroke={strokeColor} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="8" y1="16" x2="13" y2="16" stroke={strokeColor} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      </View>
    );
  }

  if (name === 'chat') {
    return (
      <View style={styles.iconWrap}>
        <Svg width={23} height={23} viewBox="0 0 24 24" fill="none">
          <Path
            d="M20 4H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3v4l4-4h9a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Z"
            fill={focused ? '#FEF08A' : '#E2E8F0'}
            fillOpacity={focused ? 1 : 0.35}
            stroke={strokeColor}
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M9 10.5l2 2 4-4"
            stroke={strokeColor}
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
        {showBadge && <View style={styles.redDot} />}
      </View>
    );
  }

  return (
    <View style={styles.iconWrap}>
      <Svg width={23} height={23} viewBox="0 0 24 24" fill="none">
        <Circle
          cx="12"
          cy="7.5"
          r="4"
          fill={focused ? '#FACC15' : '#E2E8F0'}
          fillOpacity={focused ? 0.9 : 0.35}
          stroke={strokeColor}
          strokeWidth={1.9}
        />
        <Path
          d="M4.5 20.5c0-3.8 3.4-6.5 7.5-6.5s7.5 2.7 7.5 6.5"
          fill={focused ? '#FEF08A' : '#E2E8F0'}
          fillOpacity={focused ? 1 : 0.35}
          stroke={strokeColor}
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

export default function CustomerTabsLayout() {
  const { t } = useLanguage();
  const { session, profile, loading, signOut } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [hasUnreadMessages, setHasUnreadMessages] = useState<boolean>(false);
  const tabBottomPad = getSafeTabBarPaddingBottom(insets.bottom);
  const tabBarHeight = (Platform.OS === 'ios' ? 70 : 72) + tabBottomPad;

  useEffect(() => {
    let isMounted = true;
    const checkUnread = async () => {
      try {
        const allOrders = await DemoStore.getOrders();
        const ongoingOrders = allOrders.filter(
          (o) =>
            profile?.id &&
            Number(o.customer_id) === Number(profile.id) &&
            !['delivered', 'cancelled', 'merchant_rejected'].includes(o.status)
        );

        let hasOngoingUnread = false;
        if (ongoingOrders.length > 0) {
          const hasChatUnread = await OrderChatService.hasAnyUnreadForCustomer(ongoingOrders.map((o) => o.id));
          hasOngoingUnread = hasChatUnread;
        }

        let hasTicketUnread = false;
        if (profile?.id) {
          const tickets = await ComplaintService.getComplaintsByReporter(profile.id, profile.phone || '');
          hasTicketUnread = tickets.some(
            (t) => t.status === 'in_progress' || (Boolean(t.resolution?.trim()) && !(t as any).is_read)
          );
        }

        if (isMounted) {
          setHasUnreadMessages(hasOngoingUnread || hasTicketUnread);
        }
      } catch {
        if (isMounted) setHasUnreadMessages(false);
      }
    };

    checkUnread();
    const unsubOrders = DemoStore.subscribeOrders(() => checkUnread());
    const unsubComplaints = ComplaintService.subscribe(() => checkUnread());
    const unsubChat = OrderChatService.subscribeGlobal(() => checkUnread());

    return () => {
      isMounted = false;
      unsubOrders();
      unsubComplaints();
      unsubChat();
    };
  }, [profile?.id, profile?.phone]);

  const hasRealJwt = Boolean(session?.access_token && !session.access_token.startsWith('token-'));

  useEffect(() => {
    if (loading) return;

    if (!isRoleAllowedInCurrentApp('customer')) {
      router.replace('/(auth)/login');
      return;
    }

    if (!session || !profile || !hasRealJwt) {
      router.replace('/(auth)/login');
      return;
    }

    if (profile.role !== 'customer') {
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
        case 'rider':
          router.replace('/(rider)');
          break;
        case 'admin':
          router.replace('/(admin)');
          break;
      }
    }
  }, [session, profile, hasRealJwt, loading, router, signOut]);

  if (
    loading ||
    !isRoleAllowedInCurrentApp('customer') ||
    !session ||
    !profile ||
    !hasRealJwt ||
    profile.role !== 'customer'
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
        tabBarActiveTintColor: '#D97706',
        tabBarInactiveTintColor: '#52525B',
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: '#F1F5F9',
          borderTopWidth: 1,
          height: tabBarHeight,
          paddingBottom: tabBottomPad,
          paddingTop: 6,
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: -3 },
          shadowOpacity: 0.05,
          shadowRadius: 10,
          elevation: 8,
        },
        tabBarIconStyle: {
          height: 26,
          marginBottom: 2,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          lineHeight: 18,
          paddingBottom: 1,
          includeFontPadding: false,
          ...makeFontStyle('700'),
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('nav.home'),
          tabBarIcon: ({ focused }) => <CustomerTabBarIcon name="home" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: t('nav.orders'),
          tabBarIcon: ({ focused }) => <CustomerTabBarIcon name="orders" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="support"
        options={{
          title: t('nav.messages'),
          tabBarIcon: ({ focused }) => <CustomerTabBarIcon name="chat" focused={focused} showBadge={hasUnreadMessages} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('nav.account'),
          tabBarIcon: ({ focused }) => <CustomerTabBarIcon name="user" focused={focused} />,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconWrap: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  redDot: {
    position: 'absolute',
    top: 1,
    right: 0,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
});
