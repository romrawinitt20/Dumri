import React, { useEffect, useRef, useState } from 'react';
import { Tabs, usePathname, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { AppState, Platform, View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect, Line, Circle } from 'react-native-svg';
import { useAuth } from '../../src/context/AuthContext';
import { makeFontStyle } from '../../src/theme/typography';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { ComplaintService } from '../../src/services/complaintService';
import { OrderChatService } from '../../src/services/orderChatService';
import {
  clearDeviceNotificationsAndBadge,
  markUserNotificationsRead,
  subscribeToUserNotifications,
} from '../../src/services/notificationService';
import { OrderVoiceAlertService } from '../../src/services/orderVoiceAlertService';
import { SosAlertSoundService } from '../../src/services/sosAlertSoundService';
import { CustomerNotificationService } from '../../src/services/customerNotificationService';
import { registerDevicePushToken } from '../../src/services/pushTokenService';
import {
  consumeColdStartNotificationResponse,
  markNotificationResponseHandled,
  resolveChatNotificationRoute,
  resolveCustomerNotificationRoute,
} from '../../src/utils/notificationDeepLink';
import { getSafeTabBarPaddingBottom } from '../../src/hooks/useSafeSheetPadding';
import { isRoleAllowedInCurrentApp, isSingleRoleApp } from '../../src/config/appVariant';
import { useLanguage } from '../../src/context/LanguageContext';

function CustomerTabBarIcon({
  name,
  focused,
  badgeCount = 0,
}: {
  name: 'home' | 'orders' | 'chat' | 'user';
  focused: boolean;
  badgeCount?: number;
}) {
  const strokeColor = focused ? '#0A0A0A' : '#52524C';

  if (name === 'home') {
    return (
      <View style={styles.iconWrap}>
        <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
          <Path
            d="M3 10.5L12 3l9 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20v-9.5Z"
            fill={focused ? '#F5B800' : '#E5E2D9'}
            fillOpacity={focused ? 0.95 : 0.45}
            stroke={strokeColor}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M9.5 21.5V14h5v7.5"
            fill={focused ? '#0A0A0A' : '#FFFFFF'}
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
            fill={focused ? '#FFF8E1' : '#E5E2D9'}
            fillOpacity={focused ? 1 : 0.4}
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
            fill={focused ? '#FFF8E1' : '#E5E2D9'}
            fillOpacity={focused ? 1 : 0.4}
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
        {badgeCount > 0 ? (
          <View style={styles.badgePill}>
            <Text style={styles.badgePillText}>
              {badgeCount > 99 ? '99+' : badgeCount}
            </Text>
          </View>
        ) : null}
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
          fill={focused ? '#F5B800' : '#E5E2D9'}
          fillOpacity={focused ? 0.95 : 0.4}
          stroke={strokeColor}
          strokeWidth={1.9}
        />
        <Path
          d="M4.5 20.5c0-3.8 3.4-6.5 7.5-6.5s7.5 2.7 7.5 6.5"
          fill={focused ? '#FFF8E1' : '#E5E2D9'}
          fillOpacity={focused ? 1 : 0.4}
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
  const pathname = usePathname();
  const pathnameRef = useRef<string>(pathname);
  pathnameRef.current = pathname;
  const insets = useSafeAreaInsets();
  const [unreadMessagesCount, setUnreadMessagesCount] = useState<number>(0);
  const [globalCustomerBanner, setGlobalCustomerBanner] = useState<{
    id: string | number;
    title: string;
    body: string;
    orderId?: number;
    route?: string;
    isDelivered?: boolean;
    isSos?: boolean;
  } | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deliveredNotifiedOrderIdsRef = useRef<Set<number>>(new Set());
  const tabBottomPad = getSafeTabBarPaddingBottom(insets.bottom);
  const tabBarHeight = (Platform.OS === 'ios' ? 70 : 72) + tabBottomPad;

  useEffect(() => {
    let isMounted = true;
    const checkUnread = async () => {
      try {
        let ongoingOrders: Array<{ id: number }> = [];
        let ticketUnread = 0;

        if (profile?.id) {
          const [{ data: activeRows, error: activeErr }, tickets] = await Promise.all([
            supabase
              .from('orders')
              .select('id')
              .eq('customer_id', profile.id)
              .not('status', 'in', '(delivered,cancelled,merchant_rejected)')
              .limit(30),
            ComplaintService.getComplaintsByReporter(profile.id, profile.phone || '').catch(() => []),
          ]);

          if (!activeErr && Array.isArray(activeRows)) {
            ongoingOrders = activeRows
              .map((r: any) => ({ id: Number(r.id) }))
              .filter((r) => Number.isFinite(r.id) && r.id > 0);
          } else {
            ongoingOrders = DemoStore.getCachedOrdersLocal()
              .filter(
                (o) =>
                  Number(o.customer_id) === Number(profile.id) &&
                  !['delivered', 'cancelled', 'merchant_rejected'].includes(o.status)
              )
              .map((o) => ({ id: Number(o.id) }));
          }

          ticketUnread = tickets.filter(
            (t) => t.status === 'in_progress' || (Boolean(t.resolution?.trim()) && !(t as any).is_read)
          ).length;
        }

        let chatUnread = 0;
        if (ongoingOrders.length > 0) {
          chatUnread = await OrderChatService.getUnreadCountForRole(
            ongoingOrders.map((o) => o.id),
            'customer'
          );
        }

        const totalUnread = chatUnread + ticketUnread;
        if (isMounted) {
          setUnreadMessagesCount(totalUnread);
        }
        void clearDeviceNotificationsAndBadge(totalUnread);
      } catch {
        if (isMounted) setUnreadMessagesCount(0);
        void clearDeviceNotificationsAndBadge(0);
      }
    };

    checkUnread();
    const unsubOrders = DemoStore.subscribeOrders(() => checkUnread());
    const unsubComplaints = ComplaintService.subscribe(() => checkUnread());
    const unsubChat = OrderChatService.subscribeGlobal(() => checkUnread());

    const customerId = profile?.id ? Number(profile.id) : 0;
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        if (customerId > 0) {
          void registerDevicePushToken(customerId, 'customer');
          void markUserNotificationsRead(customerId);
        }
        void checkUnread();
      }
    });
    let unsubNotifs = () => {};
    let customerOrderChannel: any = null;
    let notifTapSub: { remove?: () => void } | null = null;

    const triggerDeliveredAlert = (
      oid: number,
      orderNo?: string | null,
      customTitle?: string | null,
      customBody?: string | null,
      notifId?: string | number
    ) => {
      if (oid > 0 && deliveredNotifiedOrderIdsRef.current.has(oid)) return;
      if (oid > 0) deliveredNotifiedOrderIdsRef.current.add(oid);

      const refText = orderNo || (oid > 0 ? `#${oid}` : '');
      const title = customTitle || `🎉 จัดส่งสำเร็จแล้ว! ออเดอร์ ${refText}`;
      const body =
        customBody ||
        'ไรเดอร์ส่งอาหารถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนนร้านค้า/ไรเดอร์';

      void OrderVoiceAlertService.triggerCustomerNotificationAlert({
        id: notifId ?? `delivered_${oid || Date.now()}`,
        title,
        body,
        data: { event: 'order_delivered', order_id: oid > 0 ? oid : undefined },
      });
      try {
        CustomerNotificationService.playAlertSound('delivered');
      } catch {}

      if (isMounted) {
        setGlobalCustomerBanner({
          id: notifId ?? `delivered_${oid || Date.now()}`,
          title,
          body,
          orderId: oid > 0 ? oid : undefined,
          isDelivered: true,
        });
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = setTimeout(() => {
          if (isMounted) setGlobalCustomerBanner(null);
        }, 9000);
      }
    };

    const navigateFromCustomerNotifData = (nd: Record<string, any>) => {
      const targetRoute = resolveCustomerNotificationRoute(nd);
      router.push(targetRoute as any);
    };

    const isRestrictedCustomer =
      profile?.status === 'banned' || profile?.status === 'suspended';

    if (customerId > 0 && profile?.role === 'customer' && !isRestrictedCustomer) {
      void registerDevicePushToken(customerId, 'customer');

      void consumeColdStartNotificationResponse('customer', (data) => {
        if (!isMounted) return;
        navigateFromCustomerNotifData(data);
      });

      try {
        if (
          Platform.OS !== 'web' &&
          typeof Notifications.addNotificationResponseReceivedListener === 'function'
        ) {
          notifTapSub = Notifications.addNotificationResponseReceivedListener((response) => {
            if (!markNotificationResponseHandled('customer', response)) return;
            const data = (response?.notification?.request?.content?.data || {}) as Record<string, any>;
            navigateFromCustomerNotifData(data);
          });
        }
      } catch {}

      unsubNotifs = subscribeToUserNotifications(
        customerId,
        (notif) => {
          const nd = notif?.data && typeof notif.data === 'object' ? notif.data : {};
          const ev = String(nd.event || '').trim().toLowerCase();
          const incId = Number(nd.incident_id ?? nd.incidentId ?? 0) || null;
          const isSosNotif =
            ev.startsWith('sos_') ||
            String(notif?.type || '').toLowerCase() === 'sos' ||
            String(nd.channel_id || '').startsWith('dumri-sos-emergency');

          if (isSosNotif) {
            const sosRoute = resolveCustomerNotificationRoute(nd);
            const dedupKey = incId && incId > 0
              ? `sos_inc_${incId}_${ev || 'sos'}`
              : `sos_notif_${notif?.id ?? Date.now()}`;
            void SosAlertSoundService.triggerSosEmergencyAlert({
              incidentId: incId,
              dedupKey,
              title: notif?.title || '🚨 แจ้งเหตุฉุกเฉิน SOS ดำริ',
              body: notif?.body || 'แตะเพื่อเปิดรายละเอียดและพิกัดฉุกเฉินทันที',
              voiceBrief:
                ev === 'sos_nearby_alert'
                  ? nd.voice_brief_th ||
                    `แจ้งเตือนเหตุฉุกเฉินดำริ รหัส ${nd.incident_code || ''} ${notif?.body || ''}`
                  : `อัปเดตเหตุฉุกเฉินดำริ ${notif?.title || ''} ${notif?.body || ''}`,
              data: nd,
              scheduleLocalBanner: true,
            });
            if (isMounted) {
              setGlobalCustomerBanner({
                id: notif?.id ?? Date.now(),
                title: notif?.title || '🚨 แจ้งเหตุฉุกเฉิน SOS ดำริ',
                body: notif?.body || 'แตะเพื่อเปิดพิกัดฉุกเฉินทันที',
                route: sosRoute,
                isSos: true,
              });
              if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
              bannerTimerRef.current = setTimeout(() => {
                if (isMounted) setGlobalCustomerBanner(null);
              }, 12000);
            }
            void checkUnread();
            return;
          }

          const oid = Number(nd.order_id || notif?.order_id || 0);
          const isDeliveredNotif =
            nd.event === 'order_delivered' ||
            nd.status === 'delivered' ||
            String(notif?.title || '').includes('จัดส่งสำเร็จ') ||
            String(notif?.body || '').includes('ส่งสำเร็จ');

          if (isDeliveredNotif) {
            triggerDeliveredAlert(oid, nd.order_no, notif?.title, notif?.body, notif?.id);
            void checkUnread();
            return;
          }

          const isChatNotif =
            ev === 'order_chat_message' ||
            String(nd.type || '').trim().toLowerCase() === 'order_chat';
          const chatRoute = resolveChatNotificationRoute(nd, 'customer');
          if (isChatNotif) {
            const msgKey = nd.message_id
              ? `chat_msg_${nd.message_id}`
              : `chat_notif_${notif?.id ?? Date.now()}`;
            const isViewingSameChatRoom =
              AppState.currentState === 'active' &&
              String(pathnameRef.current || '').includes('/chat');
            void OrderVoiceAlertService.triggerChatIncomingAlert({
              messageKey: msgKey,
              title: notif?.title || '💬 ข้อความใหม่',
              body: notif?.body || 'แตะเพื่อเปิดห้องแชท',
              data: nd,
              isViewingSameChatRoom,
            });
          } else {
            void OrderVoiceAlertService.triggerCustomerNotificationAlert({
              id: notif?.id,
              title: notif?.title,
              body: notif?.body,
              data: nd,
            });
          }
          if (isMounted) {
            setGlobalCustomerBanner({
              id: notif?.id ?? Date.now(),
              title: notif?.title || 'อัปเดตคำสั่งซื้อ Dumri',
              body: notif?.body || 'แตะเพื่อดูรายละเอียด',
              orderId: oid > 0 ? oid : undefined,
              route: chatRoute || resolveCustomerNotificationRoute(nd),
            });
            if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
            bannerTimerRef.current = setTimeout(() => {
              if (isMounted) setGlobalCustomerBanner(null);
            }, 6000);
          }
          void checkUnread();
        },
        { skipLocalNotification: true }
      );

      customerOrderChannel = supabase
        .channel(`customer_global_orders_${customerId}_${Date.now()}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'orders',
            filter: `customer_id=eq.${customerId}`,
          },
          (payload) => {
            const nextRow = payload.new as any;
            const prevRow = payload.old as any;
            if (nextRow?.status === 'delivered' && prevRow?.status !== 'delivered') {
              triggerDeliveredAlert(Number(nextRow.id || 0), nextRow.order_no);
            }
            void checkUnread();
          }
        )
        .subscribe();
    }

    return () => {
      isMounted = false;
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      appStateSub.remove();
      notifTapSub?.remove?.();
      unsubOrders();
      unsubComplaints();
      unsubChat();
      unsubNotifs();
      if (customerOrderChannel) {
        void supabase.removeChannel(customerOrderChannel);
      }
    };
  }, [profile?.id, profile?.phone, profile?.role, profile?.status]);

  useEffect(() => {
    const cid = profile?.id ? Number(profile.id) : 0;
    if (!cid || profile?.role !== 'customer') return;
    if (pathname.includes('/support') || pathname.includes('/orders')) {
      void markUserNotificationsRead(cid);
      void clearDeviceNotificationsAndBadge(unreadMessagesCount);
    }
  }, [pathname, profile?.id, profile?.role, unreadMessagesCount]);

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
      return;
    }

    if (profile.status === 'banned' || profile.status === 'suspended') {
      router.replace('/pending-approval');
    }
  }, [session, profile, hasRealJwt, loading, router, signOut]);

  if (
    loading ||
    !isRoleAllowedInCurrentApp('customer') ||
    !session ||
    !profile ||
    !hasRealJwt ||
    profile.role !== 'customer' ||
    profile.status === 'banned' ||
    profile.status === 'suspended'
  ) {
    return (
      <View style={{ flex: 1, backgroundColor: '#F6F5F0', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#9A6B00" />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: '#9A6B00',
        tabBarInactiveTintColor: '#52524C',
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: '#E5E2D9',
          borderTopWidth: 1,
          height: tabBarHeight,
          paddingBottom: tabBottomPad,
          paddingTop: 6,
          shadowColor: '#0A0A0A',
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
          tabBarIcon: ({ focused }) => (
            <CustomerTabBarIcon name="chat" focused={focused} badgeCount={unreadMessagesCount} />
          ),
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
      {globalCustomerBanner ? (
        <View
          pointerEvents="box-none"
          style={[styles.globalBannerWrap, { top: Math.max(insets.top, 8) + 6 }]}
        >
          <View
            style={[
              styles.globalBannerCard,
              globalCustomerBanner.isSos && {
                borderColor: '#EF4444',
                backgroundColor: '#7F1D1D',
              },
              !globalCustomerBanner.isSos &&
                globalCustomerBanner.isDelivered && {
                  borderColor: '#22C55E',
                  backgroundColor: '#064E3B',
                },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.9}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              onPress={() => {
                const targetRoute = globalCustomerBanner.route;
                const oid = globalCustomerBanner.orderId;
                setGlobalCustomerBanner(null);
                if (targetRoute) {
                  router.push(targetRoute as any);
                } else if (oid) {
                  router.push(`/order?id=${oid}` as any);
                } else {
                  router.push('/(customer)/orders' as any);
                }
              }}
            >
              <View
                style={[
                  styles.globalBannerDot,
                  globalCustomerBanner.isSos && { backgroundColor: '#FCA5A5' },
                ]}
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.globalBannerTitle,
                    globalCustomerBanner.isSos && { color: '#FEE2E2' },
                  ]}
                  numberOfLines={1}
                >
                  {globalCustomerBanner.title}
                </Text>
                <Text style={styles.globalBannerBody} numberOfLines={2}>
                  {globalCustomerBanner.body}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              hitSlop={10}
              onPress={() => setGlobalCustomerBanner(null)}
              style={styles.globalBannerClose}
            >
              <Text style={styles.globalBannerCloseText}>×</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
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
  badgePill: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePillText: {
    color: '#FFFFFF',
    fontSize: 10,
    lineHeight: 12,
    ...makeFontStyle('900'),
  },
  globalBannerWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 9999,
  },
  globalBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0A0A0A',
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderWidth: 1.5,
    borderColor: '#F5B800',
    shadowColor: '#0A0A0A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 10,
    elevation: 10,
    gap: 10,
  },
  globalBannerDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#F5B800',
  },
  globalBannerTitle: {
    color: '#F5B800',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  globalBannerBody: {
    color: '#FFFFFF',
    fontSize: 12,
    marginTop: 1,
    ...makeFontStyle('500'),
  },
  globalBannerClose: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  globalBannerCloseText: {
    color: '#FFFFFF',
    fontSize: 17,
    lineHeight: 19,
    ...makeFontStyle('700'),
  },
});
