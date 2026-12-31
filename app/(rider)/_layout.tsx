import React, { useEffect, useRef, useState } from 'react';
import { Tabs, usePathname, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import {
  AppState,
  Platform,
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Vibration,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../src/context/AuthContext';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import { makeFontStyle } from '../../src/theme/typography';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import {
  ORDER_ALERT_CHANNEL_ID,
  OrderVoiceAlertService,
  setupBackgroundAudioAndChannel,
  stopAlertSequence,
} from '../../src/services/orderVoiceAlertService';
import { registerDevicePushToken } from '../../src/services/pushTokenService';
import {
  clearDeviceNotificationsAndBadge,
  markUserNotificationsRead,
  scheduleLocalNotificationSafe,
  subscribeToUserNotifications,
} from '../../src/services/notificationService';
import { OrderChatService } from '../../src/services/orderChatService';
import { appPermissionsService } from '../../src/services/appPermissionsService';
import { getSafeTabBarPaddingBottom } from '../../src/hooks/useSafeSheetPadding';
import { isRoleAllowedInCurrentApp, isSingleRoleApp } from '../../src/config/appVariant';
import {
  checkAlertReadiness,
  type AlertReadinessState,
} from '../../src/services/alertReadinessService';
import { AlertReadinessGateModal } from '../../src/components/AlertReadinessGateModal';
import {
  consumeColdStartNotificationResponse,
  markNotificationResponseHandled,
  resolveChatNotificationRoute,
  resolveRiderNotificationRoute,
} from '../../src/utils/notificationDeepLink';
import { computeRiderWorkloadSlots } from '../../src/utils/riderWorkload';

const RIDER_SUB_PAGE_ROUTES = new Set(['guide']);

export default function RiderTabsLayout() {
  const { session, profile, loading, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef<string>(pathname);
  pathnameRef.current = pathname;
  const insets = useSafeAreaInsets();
  const [globalJobBanner, setGlobalJobBanner] = useState<{
    id: number;
    title: string;
    subtitle: string;
    kind: 'new_job' | 'food_ready' | 'chat';
    route?: string;
  } | null>(null);
  const knownJobIdsRef = useRef<Set<number>>(new Set());
  const autoPoppedJobIdsRef = useRef<Set<number>>(new Set());
  const alertedFoodReadyIdsRef = useRef<Set<number>>(new Set());
  const initializedPollRef = useRef(false);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);
  const [readinessState, setReadinessState] = useState<AlertReadinessState | null>(null);
  const [showReadinessGate, setShowReadinessGate] = useState(false);
  const dismissedStartupGateRef = useRef(false);
  const audioSetupDoneRef = useRef(false);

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

  const sessionUserId = session?.user?.id || '';

  useEffect(() => {
    if (loading || !sessionUserId || !profile || profile.role !== 'rider' || profile.status !== 'active') return;

    // Configure background audio, MAX channel, POST_NOTIFICATIONS, and FCM token
    if (!audioSetupDoneRef.current) {
      audioSetupDoneRef.current = true;
      setupBackgroundAudioAndChannel();
    }
    void registerDevicePushToken(profile.id, 'rider');
    void OrderVoiceAlertService.syncRiderOnlineFromDb(profile.id);

    const checkRiderReadiness = async () => {
      if (Platform.OS === 'web') return;
      const state = await checkAlertReadiness('rider', profile.id);
      if (!active) return;
      setReadinessState(state);
      if (!state.isReadyToWork && !dismissedStartupGateRef.current) {
        setShowReadinessGate(true);
      } else if (state.isReadyToWork) {
        setShowReadinessGate(false);
      }
    };
    void checkRiderReadiness();

    // Ensure camera & photo permissions are active for rider operations
    appPermissionsService.requestAllPermissions().catch((e) => {
      console.warn('Rider permission request:', e);
    });

    const riderId = profile.id;
    let active = true;
    knownJobIdsRef.current = new Set();
    alertedFoodReadyIdsRef.current = new Set();
    initializedPollRef.current = false;

    const showRiderBanner = (
      id: number,
      title: string,
      subtitle: string,
      kind: 'new_job' | 'food_ready' | 'chat',
      route?: string
    ) => {
      if (!active) return;
      setGlobalJobBanner({ id, title, subtitle, kind, route });
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => {
        if (active) setGlobalJobBanner(null);
      }, 15_000);

      // Auto-pop incoming job queue when rider is on Wallet/Profile/Guide tab (never interrupt active-job navigation)
      if (kind === 'new_job' && id > 0 && !autoPoppedJobIdsRef.current.has(id)) {
        const currPath = String(pathnameRef.current || '');
        const isOnNonJobTab =
          currPath.includes('/wallet') ||
          currPath.includes('/profile') ||
          currPath.includes('/guide');
        if (isOnNonJobTab && !currPath.includes('/active-job')) {
          autoPoppedJobIdsRef.current.add(id);
          try {
            router.push('/(rider)' as any);
          } catch {}
        }
      }
    };

    const pollAvailableJobs = async (fromResume = false) => {
      try {
        const isOnline = await OrderVoiceAlertService.isRiderOnline();
        if (!isOnline) return;

        const [
          { data: activeOrderRows },
          { count: leg1Count },
          { count: leg2Count },
          jobsRes,
        ] = await Promise.all([
          supabase
            .from('orders')
            .select('id, bundle_group_id, delivery_mode, status')
            .eq('rider_id', riderId)
            .neq('delivery_mode', 'pickup')
            .in('status', ['rider_assigned', 'picked_up', 'delivering']),
          supabase
            .from('laundry_orders')
            .select('id', { count: 'exact', head: true })
            .eq('leg1_rider_id', riderId)
            .in('leg1_status', ['assigned', 'picked_up']),
          supabase
            .from('laundry_orders')
            .select('id', { count: 'exact', head: true })
            .eq('leg2_rider_id', riderId)
            .in('leg2_status', ['assigned', 'picked_up']),
          (async () => {
            const v2 = await supabase.rpc('fn_rider_available_jobs_v2');
            if (!v2.error) return v2;
            return supabase.rpc('fn_rider_available_jobs');
          })(),
        ]);
        const workloadSlots = computeRiderWorkloadSlots(
          Array.isArray(activeOrderRows) ? activeOrderRows : [],
          (leg1Count || 0) + (leg2Count || 0)
        );
        if (workloadSlots >= 3) return;

        const { data: jobs, error } = jobsRes;
        if (error || !Array.isArray(jobs)) return;

        for (const job of jobs) {
          const jid = Number(job?.id || 0);
          if (!jid || knownJobIdsRef.current.has(jid)) continue;
          knownJobIdsRef.current.add(jid);
          // Skip siren/banner spam for cash jobs the rider cannot yet accept (still shown in home queue with top-up CTA)
          if (job?.can_accept_now === false) continue;
          const jobTimeMs = new Date(
            job?.ready_at || job?.accepted_at || job?.placed_at || 0
          ).getTime();
          const isRecent = jobTimeMs > 0 && Date.now() - jobTimeMs <= 10 * 60 * 1000;
          if (initializedPollRef.current || fromResume || isRecent) {
            const payout = Number(job?.rider_payout || 20);
            showRiderBanner(
              jid,
              'ออเดอดำริมาแล้วนะครับ!',
              `${job?.shop_name || 'งานใหม่'} • ค่ารอบ ฿${payout} — แตะเพื่อรับงาน`,
              'new_job'
            );
            void OrderVoiceAlertService.triggerRiderJobAlert({
              id: jid,
              order_no: job?.order_no,
              shop_name: job?.shop_name,
              shop_address: job?.shop_address,
              rider_payout: payout,
              distance_km: job?.distance_km,
            }).catch(() => {});
          }
        }
        initializedPollRef.current = true;
      } catch {}
    };

    void pollAvailableJobs(false);
    void markUserNotificationsRead(riderId);

    const refreshUnreadChat = async () => {
      try {
        let activeIds: number[] = [];
        const { data: activeOrderRows, error: activeOrderErr } = await supabase
          .from('orders')
          .select('id')
          .eq('rider_id', riderId)
          .not('status', 'in', '(delivered,cancelled,merchant_rejected)')
          .limit(30);
        if (!activeOrderErr && Array.isArray(activeOrderRows)) {
          activeIds = activeOrderRows
            .map((o) => Number(o.id))
            .filter((id) => Number.isFinite(id) && id > 0);
        } else {
          const cachedOrders = DemoStore.getCachedOrdersLocal();
          activeIds = cachedOrders
            .filter(
              (o) =>
                Number(o.rider_id) === riderId &&
                !['delivered', 'cancelled', 'merchant_rejected'].includes(o.status)
            )
            .map((o) => Number(o.id))
            .filter((id) => id > 0);
        }
        const count =
          activeIds.length > 0
            ? await OrderChatService.getUnreadCountForRole(activeIds, 'rider')
            : 0;
        if (active) setUnreadChatCount(count);
        void clearDeviceNotificationsAndBadge(count);
      } catch {
        void clearDeviceNotificationsAndBadge(0);
      }
    };
    void refreshUnreadChat();
    const unsubGlobalChat = OrderChatService.subscribeGlobal(() => {
      void refreshUnreadChat();
    });

    // 1. Global Notifications Realtime (privacy-safe job pool & food ready alerts)
    const unsubscribeNotifs = subscribeToUserNotifications(
      riderId,
      (notif) => {
        const nd = notif?.data && typeof notif.data === 'object' ? notif.data : {};
        const oid = Number(nd.order_id || notif?.order_id || 0);
        if (nd.event === 'rider_new_job' || nd.event === 'laundry_new_leg') {
          const lid = Number(nd.laundryOrderId || nd.laundry_order_id || 0);
          const bannerId = oid || (lid > 0 ? 900_000_000 + lid : Number(notif?.id || Date.now()));
          if (oid > 0) knownJobIdsRef.current.add(oid);
          const payout = Number(nd.rider_payout || 20);
          const isCashJob = String(nd.payment_method || '').toLowerCase() === 'cash';
          const fallbackSub =
            nd.event === 'laundry_new_leg'
              ? `งานซัก-อบผ้า • ค่ารอบ ฿${payout} — แตะเพื่อรับงาน`
              : isCashJob
              ? `งานเงินสด • ค่ารอบ ฿${payout} — แตะเพื่อดูรายละเอียด`
              : `ค่ารอบ ฿${payout} — แตะเพื่อรับงาน`;
          showRiderBanner(
            bannerId,
            notif?.title || 'ออเดอดำริมาแล้วนะครับ!',
            notif?.body || fallbackSub,
            'new_job'
          );
          void OrderVoiceAlertService.triggerRiderJobAlert(
            {
              id: bannerId,
              order_type: nd.event === 'laundry_new_leg' ? 'laundry' : nd.service_type,
              order_no: nd.order_no,
              shop_name: nd.shop_name,
              rider_payout: payout,
              distance_km: nd.distance_km,
            },
            {
              bypassDedup: Number(nd.realert_attempt || 0) > 0,
              alertKeySuffix: nd.realert_attempt
                ? `realert_${nd.realert_attempt}`
                : undefined,
            }
          ).catch(() => {});
        } else if (nd.event === 'rider_cash_job_shortfall') {
          const sfTitle = notif?.title || '💵 มีงานเงินสดใหม่ใกล้คุณ (เครดิตไม่พอรับงาน)';
          const sfBody = notif?.body || 'แตะเพื่อเติมเครดิตและกดรับงานได้ทันที';
          showRiderBanner(
            oid || Number(notif?.id || Date.now()),
            sfTitle,
            sfBody,
            'new_job',
            '/(rider)/wallet'
          );
          if (Platform.OS !== 'web') {
            try {
              Vibration.vibrate([0, 250, 120, 250]);
            } catch {}
          }
          void scheduleLocalNotificationSafe({
            content: {
              title: sfTitle,
              body: sfBody,
              data: nd,
              sound: 'default',
              priority: Notifications.AndroidNotificationPriority.MAX,
              vibrate: [0, 250, 120, 250],
            },
            trigger: Platform.OS === 'android' ? { channelId: ORDER_ALERT_CHANNEL_ID } : null,
          });
        } else if (nd.event === 'rider_food_ready') {
          const readyKey = oid || Number(notif?.id || 0);
          if (readyKey > 0 && alertedFoodReadyIdsRef.current.has(readyKey)) {
            return;
          }
          if (readyKey > 0) alertedFoodReadyIdsRef.current.add(readyKey);
          showRiderBanner(
            readyKey || Date.now(),
            notif?.title || 'อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
            notif?.body || 'แตะเพื่อเปิดหน้างานปัจจุบัน',
            'food_ready'
          );
          void OrderVoiceAlertService.triggerRiderFoodReadyAlert({
            id: readyKey || Date.now(),
            order_no: nd.order_no,
            shop_name: nd.shop_name,
          }).catch(() => {});
        } else if (nd.event === 'order_chat_message' || nd.type === 'order_chat') {
          const chatRoute = resolveChatNotificationRoute(nd, 'rider') || '/(rider)/active-job';
          const msgKey = nd.message_id
            ? `chat_msg_${nd.message_id}`
            : `chat_notif_${notif?.id || Date.now()}`;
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
          showRiderBanner(
            oid || Number(notif?.id || Date.now()),
            notif?.title || '💬 ข้อความใหม่',
            notif?.body || 'แตะเพื่อเปิดห้องแชท',
            'chat',
            chatRoute
          );
          void refreshUnreadChat();
        } else {
          void scheduleLocalNotificationSafe({
            content: {
              title: notif?.title || 'อัปเดตงาน Dumri Rider',
              body: notif?.body || 'มีข้อมูลใหม่ในระบบ',
              data: nd,
              sound: 'default',
            },
            trigger: Platform.OS === 'android' ? { channelId: 'default' } : null,
          });
        }
      },
      { skipLocalNotification: true }
    );

    // 2. Global Realtime for assigned order food-ready status
    const rtChannel = supabase
      .channel(`rider_global_rt_${riderId}_${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `rider_id=eq.${riderId}`,
        },
        (payload) => {
          const row = payload.new as any;
          const prevRow = payload.old as any;
          const justBecameReady =
            row?.status === 'ready_for_pickup' ||
            (row?.status === 'rider_assigned' && Boolean(row?.ready_at) && !prevRow?.ready_at);
          if (justBecameReady) {
            const oid = Number(row.id || 0);
            if (oid > 0 && alertedFoodReadyIdsRef.current.has(oid)) return;
            if (oid > 0) alertedFoodReadyIdsRef.current.add(oid);
            showRiderBanner(
              oid,
              'อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
              `ออเดอร์ ${row.order_no || `#${oid}`} — แตะเพื่อไปรับ`,
              'food_ready'
            );
            void OrderVoiceAlertService.triggerRiderFoodReadyAlert({
              id: oid,
              order_no: row.order_no,
              shop_name: row.shop_name,
            }).catch(() => {});
          }
        }
      )
      .subscribe();

    // 3. Fallback local bus listener (DemoStore)
    const unsubscribeDemo = DemoStore.subscribeOrders(async (order, action) => {
      if (!order || order.rider_accepted_at) return;

      // Never re-trigger incoming job alert when rider just accepted a job (status_changed -> rider_assigned)
      if (action === 'status_changed' && order.status === 'rider_assigned') {
        return;
      }

      // Skip voice alerts if rider already has >= 3 active workload slots
      try {
        const allOrders = await DemoStore.getOrders();
        const myActiveOrders = allOrders.filter(
          (o) =>
            o.id !== order.id &&
            o.delivery_mode !== 'pickup' &&
            ['rider_assigned', 'picked_up', 'delivering'].includes(o.status) &&
            o.rider_id === profile.id
        );
        if (computeRiderWorkloadSlots(myActiveOrders, 0) >= 3) return;
      } catch {}

      const isRideJobForMe =
        ['ride', 'parcel'].includes(order.order_type || '') &&
        (!order.rider_id || order.rider_id === profile.id) &&
        ((action === 'created' && ['placed', 'rider_assigned'].includes(order.status)) ||
          order.status === 'placed');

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

    // 4. 15-second fallback polling (stays active while minimized in RAM) + AppState foreground resume catch-up
    const pollInterval = setInterval(() => {
      void pollAvailableJobs(false);
      void refreshUnreadChat();
    }, 15_000);

    // 5. Cold-Start + Warm Notification tap deep-link listener
    void consumeColdStartNotificationResponse('rider', (data) => {
      if (!active) return;
      stopAlertSequence();
      const target = resolveRiderNotificationRoute(data);
      router.push(target as any);
    });

    let notifTapSub: { remove?: () => void } | null = null;
    try {
      if (Platform.OS !== 'web' && typeof Notifications.addNotificationResponseReceivedListener === 'function') {
        notifTapSub = Notifications.addNotificationResponseReceivedListener((response) => {
          if (!markNotificationResponseHandled('rider', response)) return;
          const data = (response?.notification?.request?.content?.data || {}) as Record<string, any>;
          stopAlertSequence();
          const target = resolveRiderNotificationRoute(data);
          router.push(target as any);
        });
      }
    } catch {}

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void registerDevicePushToken(riderId, 'rider');
        void markUserNotificationsRead(riderId);
        void refreshUnreadChat();
        void checkRiderReadiness();
        void OrderVoiceAlertService.syncRiderOnlineFromDb(riderId).then(() =>
          pollAvailableJobs(true)
        );
      }
    });

    return () => {
      active = false;
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      clearInterval(pollInterval);
      appStateSub.remove();
      notifTapSub?.remove?.();
      void supabase.removeChannel(rtChannel);
      unsubscribeNotifs();
      unsubscribeDemo();
      unsubGlobalChat();
    };
  }, [sessionUserId, profile?.id, profile?.role, profile?.status, loading]);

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
      <View style={{ flex: 1, backgroundColor: '#F6F5F0', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#9A6B00" />
      </View>
    );
  }

  const visibleBottomTabs: Array<{
    name: string;
    label: string;
    icon: TabIconName;
    badge?: number;
  }> = [
    { name: 'index', label: 'รับงาน', icon: 'scooter' },
    {
      name: 'active-job',
      label: 'งานปัจจุบัน',
      icon: 'navigation',
      badge: unreadChatCount > 0 ? unreadChatCount : undefined,
    },
    { name: 'wallet', label: 'กระเป๋าเงิน', icon: 'wallet' },
    { name: 'profile', label: 'โปรไฟล์', icon: 'user' },
  ];

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        backBehavior="history"
        screenOptions={{
          headerShown: false,
        }}
        tabBar={({ state, navigateToTab, insets: tabInsets }) => {
          const focusedRoute = state.routes[state.index];
          const focusedName = focusedRoute?.name || 'index';

          // Hide bottom tab bar on full-screen sub-pages (e.g. guide)
          // while keeping all routes declared normally without Expo Router v58 href: null redirects.
          if (RIDER_SUB_PAGE_ROUTES.has(focusedName)) {
            return null;
          }

          const bottomPad = getSafeTabBarPaddingBottom(tabInsets?.bottom || 0);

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
                            ? ('/(rider)' as any)
                            : (`/(rider)/${tab.name}` as any)
                        );
                      }
                    }}
                  >
                    <View style={styles.iconWrap}>
                      <TabIcon
                        name={tab.icon}
                        size={24}
                        color={focused ? '#0F172A' : '#64748B'}
                        duotoneFill={focused ? '#F5B800' : undefined}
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
        {/* All 5 rider routes declared normally (never href: null / hidden) so Expo Router v58 NEVER bounces /guide back to /index */}
        <Tabs.Screen name="index" options={{ title: 'รับงาน' }} />
        <Tabs.Screen name="active-job" options={{ title: 'งานปัจจุบัน' }} />
        <Tabs.Screen name="wallet" options={{ title: 'กระเป๋าเงิน' }} />
        <Tabs.Screen name="profile" options={{ title: 'โปรไฟล์' }} />
        <Tabs.Screen name="guide" options={{ title: 'คู่มือไรเดอร์' }} />
      </Tabs>
      {globalJobBanner ? (
        <View
          pointerEvents="box-none"
          style={[styles.globalBannerWrap, { top: Math.max(insets.top, 8) + 6 }]}
        >
          <View
            style={[
              styles.globalBannerCard,
              globalJobBanner.kind === 'food_ready' && styles.globalBannerCardReady,
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.9}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              onPress={() => {
                const target =
                  globalJobBanner.route ||
                  (globalJobBanner.kind === 'food_ready'
                    ? '/(rider)/active-job'
                    : '/(rider)');
                OrderVoiceAlertService.stopAlert();
                setGlobalJobBanner(null);
                router.push(target as any);
              }}
            >
              <View
                style={[
                  styles.globalBannerDot,
                  globalJobBanner.kind === 'food_ready' && { backgroundColor: '#22C55E' },
                ]}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.globalBannerTitle} numberOfLines={1}>
                  {globalJobBanner.title}
                </Text>
                <Text style={styles.globalBannerSubtitle} numberOfLines={1}>
                  {globalJobBanner.subtitle}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              hitSlop={10}
              onPress={() => {
                OrderVoiceAlertService.stopAlert();
                setGlobalJobBanner(null);
              }}
              style={styles.globalBannerClose}
            >
              <Text style={styles.globalBannerCloseText}>×</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
      <AlertReadinessGateModal
        visible={showReadinessGate}
        role="rider"
        userId={profile.id}
        readiness={readinessState}
        mode="startup"
        onReadinessChange={setReadinessState}
        onReadyContinue={() => {
          setShowReadinessGate(false);
          void registerDevicePushToken(profile.id, 'rider');
        }}
        onDismiss={() => {
          dismissedStartupGateRef.current = true;
          setShowReadinessGate(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tabBarContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E2D9',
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
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...makeFontStyle('900'),
  },
  tabLabel: {
    fontSize: 12.5,
    lineHeight: 19,
    marginTop: 2,
    includeFontPadding: false,
  },
  tabLabelActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  tabLabelInactive: {
    color: '#64748B',
    ...makeFontStyle('600'),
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
    backgroundColor: '#0F172A',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1.5,
    borderColor: '#F5B800',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 10,
    gap: 10,
  },
  globalBannerCardReady: {
    borderColor: '#22C55E',
  },
  globalBannerDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#F5B800',
  },
  globalBannerTitle: {
    color: '#F5B800',
    fontSize: 13.5,
    ...makeFontStyle('800'),
  },
  globalBannerSubtitle: {
    color: '#FFFFFF',
    fontSize: 12,
    marginTop: 1,
    ...makeFontStyle('600'),
  },
  globalBannerClose: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  globalBannerCloseText: {
    color: '#FFFFFF',
    fontSize: 18,
    lineHeight: 20,
    ...makeFontStyle('700'),
  },
});
