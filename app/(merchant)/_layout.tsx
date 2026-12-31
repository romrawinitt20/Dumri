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
import { LaundryService } from '../../src/services/laundryService';
import { OrderChatService } from '../../src/services/orderChatService';
import { MERCHANT_COLORS } from '../../src/constants/merchantTheme';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { getSafeTabBarPaddingBottom } from '../../src/hooks/useSafeSheetPadding';
import {
  OrderVoiceAlertService,
  playWebAudioChime,
  setupBackgroundAudioAndChannel,
  stopAlertSequence,
} from '../../src/services/orderVoiceAlertService';
import { registerDevicePushToken } from '../../src/services/pushTokenService';
import { MerchantPrinterPosService } from '../../src/services/merchantPrinterPosService';
import { MerchantStaffService } from '../../src/services/merchantStaffService';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';
import { HomePreloadService } from '../../src/services/homePreloadService';
import { isScheduledOrderReadyForMerchantAlert } from '../../src/utils/scheduledOrder';
import {
  clearDeviceNotificationsAndBadge,
  markUserNotificationsRead,
  scheduleLocalNotificationSafe,
  subscribeToUserNotifications,
} from '../../src/services/notificationService';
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
  resolveMerchantNotificationRoute,
} from '../../src/utils/notificationDeepLink';

const FOOD_SUB_PAGE_ROUTES = new Set(['reviews', 'profile', 'settings', 'staff', 'laundry']);
const LAUNDRY_SUB_PAGE_ROUTES = new Set(['reviews', 'profile', 'settings', 'staff', 'orders', 'menu']);
const merchantBizTypeCache = new Map<number, 'food' | 'laundry'>();
registerScreenCacheClearer('merchant:layoutBizType', () => {
  merchantBizTypeCache.clear();
});

export default function MerchantTabsLayout() {
  const { session, profile, loading, signOut } = useAuth();
  const { isOwner, can, loaded: staffSessionLoaded } = useMerchantStaffSession();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const [activeOrderBadge, setActiveOrderBadge] = useState<number>(0);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);
  const [businessType, setBusinessType] = useState<'food' | 'laundry'>(() => {
    const mid = Number(profile?.id || 0);
    return mid > 0
      ? MerchantStaffService.getCachedBusinessTypeSync(mid) ||
          merchantBizTypeCache.get(mid) ||
          'food'
      : 'food';
  });
  const [globalOrderBanner, setGlobalOrderBanner] = useState<{
    id: number;
    title: string;
    subtitle: string;
    route: string;
  } | null>(null);
  const knownOrderIdsRef = useRef<Set<number>>(new Set());
  const autoAcceptedIdsRef = useRef<Set<number>>(new Set());
  const autoPoppedOrderKeysRef = useRef<Set<string>>(new Set());
  const initializedPollRef = useRef(false);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathnameRef = useRef<string>(pathname);
  pathnameRef.current = pathname;
  const [readinessState, setReadinessState] = useState<AlertReadinessState | null>(null);
  const [showReadinessGate, setShowReadinessGate] = useState(false);
  const dismissedStartupGateRef = useRef(false);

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

  const sessionUserId = session?.user?.id || '';

  useEffect(() => {
    if (
      loading ||
      !sessionUserId ||
      !profile ||
      profile.role !== 'merchant' ||
      profile.status !== 'active'
    ) {
      return;
    }

    // Configure background audio, Android MAX channel, POST_NOTIFICATIONS, and FCM token (when native build supports it)
    setupBackgroundAudioAndChannel();
    void registerDevicePushToken(profile.id, 'merchant');

    const checkMerchantReadiness = async () => {
      if (Platform.OS === 'web') return;
      const state = await checkAlertReadiness('merchant', profile.id);
      if (!active) return;
      setReadinessState(state);
      if (!state.isReadyToWork && !dismissedStartupGateRef.current) {
        setShowReadinessGate(true);
      } else if (state.isReadyToWork) {
        setShowReadinessGate(false);
      }
    };
    void checkMerchantReadiness();

    const currentMerchantId = profile.id;
    let active = true;
    const cachedBizType =
      MerchantStaffService.getCachedBusinessTypeSync(currentMerchantId) ||
      merchantBizTypeCache.get(currentMerchantId);
    let currentBizType: 'food' | 'laundry' = cachedBizType || 'food';
    let currentShopName = MerchantStaffService.getCachedShopNameSync(currentMerchantId) || 'ร้านค้า';
    setBusinessType(currentBizType);
    let laundryChannel: ReturnType<typeof supabase.channel> | null = null;
    knownOrderIdsRef.current = new Set();
    initializedPollRef.current = false;

    const showOrderBanner = (
      id: number,
      title: string,
      subtitle: string,
      route: string
    ) => {
      if (!active) return;
      setGlobalOrderBanner({ id, title, subtitle, route });
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => {
        if (active) setGlobalOrderBanner(null);
      }, 15_000);
    };

    const isIncomingFoodOrderReady = (row: any): boolean => {
      if (!row || row.status !== 'placed') return false;
      const paidOrCash =
        row.payment_method === 'cash' || row.payment_status === 'paid';
      if (!paidOrCash) return false;
      if (
        row.is_scheduled &&
        !isScheduledOrderReadyForMerchantAlert(row, Date.now())
      ) {
        return false;
      }
      return true;
    };

    const isActionablePreparingFoodOrder = (row: any): boolean => {
      if (!row || row.status === 'pending_payment') return false;
      const inPreparingBucket =
        ['placed', 'merchant_confirmed', 'merchant_accepted', 'preparing'].includes(row.status) ||
        (row.status === 'rider_assigned' && !row.ready_at);
      if (!inPreparingBucket) return false;
      if (row.status === 'placed') {
        const paidOrCash =
          row.payment_method === 'cash' || row.payment_status === 'paid';
        if (!paidOrCash) return false;
        if (
          row.is_scheduled &&
          ((row.merchant_alert_at && new Date(row.merchant_alert_at).getTime() > Date.now()) ||
            !isScheduledOrderReadyForMerchantAlert(row, Date.now()))
        ) {
          return false;
        }
      }
      return true;
    };

    const autoPopMerchantOrdersIfNeeded = (
      route: '/(merchant)/orders' | '/(merchant)/laundry',
      popKey: string
    ) => {
      if (!active || !popKey) return;
      if (autoPoppedOrderKeysRef.current.has(popKey)) return;
      autoPoppedOrderKeysRef.current.add(popKey);
      const currPath = String(pathnameRef.current || '');
      const alreadyThere =
        route === '/(merchant)/orders'
          ? currPath.includes('/orders')
          : currPath.includes('/laundry');
      if (!alreadyThere) {
        try {
          router.push(route as any);
        } catch {}
      }
    };

    const tryAutoAcceptFoodOrder = async (row: any) => {
      const oid = Number(row?.id || 0);
      if (!oid || row?.status !== 'placed' || autoAcceptedIdsRef.current.has(oid)) return;
      try {
        const autoOn = await MerchantStaffService.isAutoAcceptEnabled(currentMerchantId);
        if (!autoOn) return;
        autoAcceptedIdsRef.current.add(oid);
        const { error: accErr } = await supabase.rpc('fn_merchant_set_order_status', {
          p_order_id: oid,
          p_new: 'preparing',
          p_reason: null,
        });
        if (accErr) {
          autoAcceptedIdsRef.current.delete(oid);
          return;
        }
        void MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
          currentMerchantId,
          { ...row, status: 'preparing' },
          'on_accept',
          currentShopName
        ).catch(() => {});
      } catch {
        autoAcceptedIdsRef.current.delete(oid);
      }
    };

    const fireFoodIncomingAlert = (row: any) => {
      const orderId = Number(row?.id || 0);
      if (orderId > 0) knownOrderIdsRef.current.add(orderId);
      const orderNo = row?.order_no || `#${orderId}`;
      const amount = Number(row?.total_amount ?? row?.subtotal ?? 0);
      const amountText = amount > 0 ? `฿${Math.round(amount).toLocaleString()}` : '';
      showOrderBanner(
        orderId,
        'ออเดอดำริมาแล้วนะครับ!',
        `${orderNo}${amountText ? ` • ยอด ${amountText}` : ''} — แตะเพื่อรับออเดอร์`,
        '/(merchant)/orders'
      );
      autoPopMerchantOrdersIfNeeded('/(merchant)/orders', `food_${orderId || orderNo}`);
      void OrderVoiceAlertService.triggerMerchantOrderAlert(
        {
          id: orderId,
          merchant_id: currentMerchantId,
          order_no: row?.order_no,
          shop_name: row?.shop_name || currentShopName,
          total_amount: row?.total_amount,
          subtotal: row?.subtotal,
        },
        { skipOpenCheck: true }
      ).catch(() => {});
      void MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
        currentMerchantId,
        row,
        'on_incoming',
        currentShopName
      ).catch(() => {});
      void tryAutoAcceptFoodOrder(row);
    };

    const refreshBadgeAndPoll = async (
      bizOverride?: 'food' | 'laundry',
      fromResume = false
    ) => {
      const effectiveType = bizOverride ?? currentBizType;
      try {
        if (effectiveType === 'laundry') {
          const lOrders = await LaundryService.listMerchantOrders(currentMerchantId);
          const pendingStatuses = new Set([
            'pending_washer',
            'pickup_in_progress',
            'received_inspecting_payment',
            'waiting_machine',
            'washing',
            'drying',
          ]);
          const activeList = lOrders.filter((o) => pendingStatuses.has(o.status));
          if (active) setActiveOrderBadge(activeList.length);

          for (const lo of activeList) {
            const lid = Number(lo.id || 0);
            if (!lid || knownOrderIdsRef.current.has(lid)) continue;
            knownOrderIdsRef.current.add(lid);
            const isRecent =
              Date.now() - new Date(lo.created_at || 0).getTime() <= 10 * 60 * 1000;
            if (
              lo.status === 'pending_washer' &&
              (initializedPollRef.current || fromResume || isRecent)
            ) {
              showOrderBanner(
                lid,
                'มีงานซัก-อบใหม่!',
                `${lo.order_no || `#${lid}`} — แตะเพื่อดูรายละเอียด`,
                '/(merchant)/laundry'
              );
              autoPopMerchantOrdersIfNeeded('/(merchant)/laundry', `laundry_${lid}`);
              void OrderVoiceAlertService.triggerMerchantOrderAlert(
                {
                  id: `laundry_${lid}`,
                  merchant_id: currentMerchantId,
                  order_no: lo.order_no,
                  shop_name: currentShopName,
                  total_amount: (lo as any).total_amount,
                },
                { skipOpenCheck: true }
              ).catch(() => {});
            }
          }
          initializedPollRef.current = true;
        } else {
          // Query live Supabase directly so badge & alerts stay accurate across all tabs (matching orders.tsx "กำลังเตรียม")
          const { data: liveOrders, error } = await supabase
            .from('orders')
            .select(
              'id, order_no, merchant_id, status, payment_method, payment_status, total_amount, subtotal, is_scheduled, scheduled_for, merchant_alert_at, placed_at, ready_at'
            )
            .eq('merchant_id', currentMerchantId)
            .in('status', [
              'placed',
              'merchant_confirmed',
              'merchant_accepted',
              'preparing',
              'rider_assigned',
            ])
            .order('id', { ascending: false })
            .limit(100);

          if (!error && Array.isArray(liveOrders)) {
            const actionableOrders = liveOrders.filter((row) =>
              isActionablePreparingFoodOrder(row)
            );
            if (active) setActiveOrderBadge(actionableOrders.length);
            for (const row of liveOrders) {
              const oid = Number(row.id || 0);
              if (!oid) continue;
              if (!isIncomingFoodOrderReady(row)) {
                // Never poison unpaid/unready 'placed' orders into knownOrderIdsRef
                // or PromptPay paid alerts will be dropped silently once confirmed.
                if (row.status !== 'placed' && row.status !== 'pending_payment') {
                  knownOrderIdsRef.current.add(oid);
                }
                continue;
              }
              if (knownOrderIdsRef.current.has(oid)) continue;
              const isRecent =
                Date.now() - new Date(row.placed_at || 0).getTime() <= 10 * 60 * 1000;
              if (initializedPollRef.current || fromResume || isRecent) {
                fireFoodIncomingAlert(row);
              } else {
                knownOrderIdsRef.current.add(oid);
              }
            }
            initializedPollRef.current = true;
          } else {
            const allOrders = await DemoStore.getOrders();
            const activeCount = allOrders.filter(
              (o) =>
                Number(o.merchant_id) === currentMerchantId &&
                isActionablePreparingFoodOrder(o)
            ).length;
            if (active) setActiveOrderBadge(activeCount);
          }
        }
      } catch {}
    };

    const bootstrapProfileAndPoll = async () => {
      try {
        const hasCachedBiz = Boolean(
          MerchantStaffService.getCachedBusinessTypeSync(currentMerchantId)
        );
        const hasCachedShop = Boolean(
          MerchantStaffService.getCachedShopNameSync(currentMerchantId)
        );
        if (hasCachedBiz && hasCachedShop) {
          currentBizType =
            MerchantStaffService.getCachedBusinessTypeSync(currentMerchantId) || 'food';
          merchantBizTypeCache.set(currentMerchantId, currentBizType);
          currentShopName =
            MerchantStaffService.getCachedShopNameSync(currentMerchantId) || 'ร้านค้า';
          const preSnap = HomePreloadService.getCachedMerchantHomeSnapshotSync(currentMerchantId);
          if (typeof preSnap?.isOpen === 'boolean') {
            void OrderVoiceAlertService.setMerchantOpen(preSnap.isOpen);
          }
          setBusinessType(currentBizType);
        } else {
          const { data: mp } = await supabase
            .from('merchant_profiles')
            .select('business_type, is_open, shop_name')
            .eq('user_id', currentMerchantId)
            .maybeSingle();
          if (!active) return;
          currentBizType = mp?.business_type === 'laundry' ? 'laundry' : 'food';
          merchantBizTypeCache.set(currentMerchantId, currentBizType);
          MerchantStaffService.setCachedBusinessTypeSync(currentMerchantId, currentBizType);
          if (mp?.shop_name) {
            currentShopName = String(mp.shop_name);
            MerchantStaffService.setCachedShopNameSync(currentMerchantId, currentShopName);
          }
          if (typeof mp?.is_open === 'boolean') {
            void OrderVoiceAlertService.setMerchantOpen(mp.is_open);
          }
          setBusinessType(currentBizType);
        }
        if (currentBizType === 'laundry' && !laundryChannel) {
          laundryChannel = supabase
            .channel(`merchant_global_laundry_rt_${currentMerchantId}_${Date.now()}`)
            .on(
              'postgres_changes',
              {
                event: '*',
                schema: 'public',
                table: 'laundry_orders',
                filter: `merchant_id=eq.${currentMerchantId}`,
              },
              (payload) => {
                if (currentBizType !== 'laundry') return;
                const row = payload.new as any;
                if (row?.status === 'pending_washer' && payload.eventType === 'INSERT') {
                  const lid = Number(row.id || 0);
                  knownOrderIdsRef.current.add(lid);
                  showOrderBanner(
                    lid,
                    'มีงานซัก-อบใหม่!',
                    `${row.order_no || `#${lid}`} — แตะเพื่อดูรายละเอียด`,
                    '/(merchant)/laundry'
                  );
                  autoPopMerchantOrdersIfNeeded('/(merchant)/laundry', `laundry_${lid}`);
                  void OrderVoiceAlertService.triggerMerchantOrderAlert(
                    {
                      id: `laundry_${lid}`,
                      merchant_id: currentMerchantId,
                      order_no: row.order_no,
                      shop_name: currentShopName,
                      total_amount: row.total_amount,
                    },
                    { skipOpenCheck: true }
                  ).catch(() => {});
                }
                void refreshBadgeAndPoll('laundry');
              }
            )
            .subscribe();
        }
      } catch {}
      if (!active) return;
      void refreshBadgeAndPoll(currentBizType, false);
    };

    void bootstrapProfileAndPoll();

    // 1. Global Supabase Realtime channel (works on ALL tabs inside Merchant app)
    const rtChannel = supabase
      .channel(`merchant_global_rt_${currentMerchantId}_${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'orders',
          filter: `merchant_id=eq.${currentMerchantId}`,
        },
        (payload) => {
          const row = payload.new as any;
          if (currentBizType === 'laundry') return;
          if (isIncomingFoodOrderReady(row)) {
            fireFoodIncomingAlert(row);
          }
          void refreshBadgeAndPoll('food');
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `merchant_id=eq.${currentMerchantId}`,
        },
        (payload) => {
          const row = payload.new as any;
          if (currentBizType === 'laundry') return;
          if (
            isIncomingFoodOrderReady(row) &&
            !knownOrderIdsRef.current.has(Number(row?.id || 0))
          ) {
            fireFoodIncomingAlert(row);
          }
          void refreshBadgeAndPoll('food');
        }
      )
      .subscribe();

    const refreshMerchantUnreadChat = async () => {
      try {
        let activeIds: number[] = [];
        const { data: activeOrderRows, error: activeOrderErr } = await supabase
          .from('orders')
          .select('id')
          .eq('merchant_id', currentMerchantId)
          .not('status', 'in', '(delivered,cancelled,merchant_rejected)')
          .limit(40);
        if (!activeOrderErr && Array.isArray(activeOrderRows)) {
          activeIds = activeOrderRows
            .map((o) => Number(o.id))
            .filter((id) => Number.isFinite(id) && id > 0);
        } else {
          const cachedOrders = DemoStore.getCachedOrdersLocal();
          activeIds = cachedOrders
            .filter(
              (o) =>
                Number(o.merchant_id) === currentMerchantId &&
                !['delivered', 'cancelled', 'merchant_rejected'].includes(o.status)
            )
            .map((o) => Number(o.id))
            .filter((id) => id > 0);
        }
        const count =
          activeIds.length > 0
            ? await OrderChatService.getUnreadCountForRole(activeIds, 'merchant')
            : 0;
        if (active) setUnreadChatCount(count);
      } catch {}
    };
    void refreshMerchantUnreadChat();
    const unsubscribeGlobalChat = OrderChatService.subscribeGlobal(() => {
      void refreshMerchantUnreadChat();
    });

    // 2. Global Notifications Realtime (catches PromptPay paid confirmation, 45s Server Re-Alerts & chat)
    const NON_NEW_ORDER_EVENTS = new Set([
      'rider_assigned',
      'order_cancelled',
      'order_timeout_cancelled',
      'rider_cancelled_requeued',
      'order_delivered',
      'order_picked_up',
      'order_chat_message',
    ]);
    const unsubscribeNotifs = subscribeToUserNotifications(
      currentMerchantId,
      (notif) => {
        const nd = notif?.data && typeof notif.data === 'object' ? notif.data : {};
        const eventName = String(nd.event || '');

        if (eventName === 'order_chat_message' || nd.type === 'order_chat') {
          const chatRoute = resolveChatNotificationRoute(nd, 'merchant') || '/(merchant)/orders';
          const msgKey = nd.message_id
            ? `chat_msg_${nd.message_id}`
            : `chat_notif_${notif?.id || Date.now()}`;
          const isViewingSameChatRoom =
            AppState.currentState === 'active' &&
            String(pathnameRef.current || '').includes('/chat');
          void OrderVoiceAlertService.triggerChatIncomingAlert({
            messageKey: msgKey,
            title: notif?.title || '💬 ข้อความใหม่จากลูกค้า/ไรเดอร์',
            body: notif?.body || 'แตะเพื่อเปิดห้องแชท',
            data: nd,
            isViewingSameChatRoom,
          });
          showOrderBanner(
            Number(nd.order_id || notif?.id || Date.now()),
            notif?.title || '💬 ข้อความใหม่จากลูกค้า/ไรเดอร์',
            notif?.body || 'แตะเพื่อเปิดห้องแชท',
            chatRoute
          );
          void refreshMerchantUnreadChat();
          return;
        }

        if (NON_NEW_ORDER_EVENTS.has(eventName)) {
          const evLow = eventName.trim().toLowerCase();
          const isLaundryUpdate =
            Number(nd.laundry_order_id ?? nd.laundryOrderId ?? 0) > 0 ||
            String(nd.service_type || '').trim().toLowerCase() === 'laundry' ||
            evLow.startsWith('laundry_');
          const updateTitle =
            notif?.title || (isLaundryUpdate ? 'อัปเดตงานซัก-อบ' : 'อัปเดตออเดอร์');
          const updateBody =
            notif?.body ||
            (isLaundryUpdate
              ? 'แตะเพื่อดูรายละเอียดงานซัก-อบ'
              : 'แตะเพื่อดูรายละเอียดคำสั่งซื้อ');
          showOrderBanner(
            Number(nd.laundry_order_id ?? nd.laundryOrderId ?? nd.order_id ?? notif?.id ?? Date.now()),
            updateTitle,
            updateBody,
            isLaundryUpdate || currentBizType === 'laundry'
              ? '/(merchant)/laundry'
              : '/(merchant)/orders'
          );
          if (Platform.OS !== 'web') {
            try {
              Vibration.vibrate([0, 180, 90, 180]);
            } catch {}
          }
          if (AppState.currentState !== 'active') {
            void scheduleLocalNotificationSafe({
              content: {
                title: updateTitle,
                body: updateBody,
                data: nd,
                sound: true,
                priority: Notifications.AndroidNotificationPriority.HIGH,
                vibrate: [0, 180, 90, 180],
              },
              trigger: Platform.OS === 'android' ? { channelId: 'default' } : null,
            });
          }
          if (isLaundryUpdate) {
            try {
              playWebAudioChime();
            } catch {}
          }
          void refreshBadgeAndPoll(isLaundryUpdate ? 'laundry' : currentBizType);
          return;
        }

        const eventLower = eventName.trim().toLowerCase();
        const serviceTypeLower = String(nd.service_type || '').trim().toLowerCase();
        const laundryOrderId = Number(nd.laundry_order_id ?? nd.laundryOrderId ?? 0);
        const isLaundryNotif =
          laundryOrderId > 0 ||
          serviceTypeLower === 'laundry' ||
          eventLower.startsWith('laundry_');

        if (isLaundryNotif) {
          const lid = laundryOrderId || Number(notif?.order_id || notif?.id || Date.now());
          const isNonNewUpdate =
            eventLower.includes('cancel') ||
            eventLower.includes('complete') ||
            eventLower.includes('deliver') ||
            eventLower.includes('finish') ||
            eventLower.includes('status') ||
            eventLower.includes('reject');
          showOrderBanner(
            lid,
            notif?.title || (isNonNewUpdate ? 'อัปเดตงานซัก-อบ' : 'มีงานซัก-อบใหม่!'),
            notif?.body || 'แตะเพื่อดูรายละเอียดงานซัก-อบ',
            '/(merchant)/laundry'
          );
          if (!isNonNewUpdate) {
            if (lid > 0) knownOrderIdsRef.current.add(lid);
            autoPopMerchantOrdersIfNeeded(
              '/(merchant)/laundry',
              `laundry_notif_${lid}_${eventLower || 'new'}`
            );
            void OrderVoiceAlertService.triggerMerchantOrderAlert(
              {
                id: `laundry_${lid}`,
                merchant_id: currentMerchantId,
                order_no: nd.order_no,
                shop_name: currentShopName,
                total_amount: nd.total_amount,
              },
              {
                skipOpenCheck: true,
                ...(eventLower.includes('paid')
                  ? { bypassDedup: true, alertKeySuffix: 'paid' }
                  : {}),
              }
            ).catch(() => {});
          } else {
            try {
              playWebAudioChime();
            } catch {}
          }
          void refreshBadgeAndPoll('laundry');
          return;
        }

        const isReviewNotif =
          eventName === 'merchant_new_review' ||
          String(notif?.title || '').includes('รีวิว');
        if (isReviewNotif) {
          const revTitle = notif?.title || '⭐ ได้รับรีวิวใหม่';
          const revBody = notif?.body || 'ลูกค้าให้คะแนนร้านค้าของคุณ';
          showOrderBanner(
            Number(nd.order_id || notif?.id || Date.now()),
            revTitle,
            revBody,
            '/(merchant)/reviews'
          );
          if (Platform.OS !== 'web') {
            try {
              Vibration.vibrate([0, 180, 90, 180]);
            } catch {}
          }
          if (AppState.currentState === 'active' || Platform.OS === 'web') {
            void OrderVoiceAlertService.playChatDingSound();
          }
          void scheduleLocalNotificationSafe({
            content: {
              title: revTitle,
              body: revBody,
              data: { ...nd, event: 'merchant_new_review' },
              sound: true,
              priority: Notifications.AndroidNotificationPriority.MAX,
            },
            trigger: Platform.OS === 'android' ? { channelId: 'default' } : null,
          });
          return;
        }

        const isRealert = nd.event === 'merchant_order_realert';
        const isOrderNotif =
          notif?.type === 'order' ||
          nd.event === 'merchant_new_order_paid' ||
          isRealert ||
          nd.channel_id === 'dumri-orders-alert-v2' ||
          nd.channel_id === 'dumri-orders-alert-v3' ||
          nd.channel_id === 'dumri-orders-alert-v4' ||
          nd.channel_id === 'dumri-orders-alert-v4-voice';
        if (isOrderNotif && currentBizType !== 'laundry') {
          const orderId = Number(nd.order_id || notif?.order_id || 0);
          if (isRealert) {
            const attempt = Number(nd.realert_attempt || 1);
            const orderNo = nd.order_no || (orderId > 0 ? `#${orderId}` : '');
            const amount = Number(nd.total_amount ?? nd.subtotal ?? 0);
            const amountText = amount > 0 ? ` • ยอด ฿${Math.round(amount).toLocaleString()}` : '';
            void (async () => {
              if (orderId > 0) {
                const { data: liveRow } = await supabase
                  .from('orders')
                  .select('status')
                  .eq('id', orderId)
                  .maybeSingle();
                if (liveRow && liveRow.status !== 'placed') return;
              }
              showOrderBanner(
                orderId || Number(notif?.id || Date.now()),
                `🔔 แจ้งเตือนซ้ำรอบที่ ${attempt}/2 — ออเดอร์ยังรอรับ!`,
                `${orderNo}${amountText} — แตะเพื่อรับออเดอร์ทันที`,
                '/(merchant)/orders'
              );
              autoPopMerchantOrdersIfNeeded(
                '/(merchant)/orders',
                `realert_${orderId || notif?.id}_${attempt}`
              );
              void OrderVoiceAlertService.triggerMerchantOrderAlert(
                {
                  id: orderId || notif?.id || Date.now(),
                  merchant_id: currentMerchantId,
                  order_no: nd.order_no,
                  shop_name: currentShopName,
                  total_amount: nd.total_amount,
                  subtotal: nd.subtotal,
                },
                {
                  skipOpenCheck: true,
                  bypassDedup: true,
                  alertKeySuffix: `realert_${attempt}`,
                }
              ).catch(() => {});
              void refreshBadgeAndPoll('food');
            })();
            return;
          }

          if (orderId > 0 && knownOrderIdsRef.current.has(orderId)) {
            void refreshBadgeAndPoll('food');
            return;
          }
          fireFoodIncomingAlert({
            id: orderId || notif?.id || Date.now(),
            order_no: nd.order_no,
            total_amount: nd.total_amount,
            subtotal: nd.subtotal,
            merchant_id: currentMerchantId,
          });
          void refreshBadgeAndPoll('food');
        }
      },
      { skipLocalNotification: true }
    );

    // 3. Fallback local bus listener (DemoStore)
    const unsubscribeDemo = DemoStore.subscribeOrders(async (order, action) => {
      if (currentBizType === 'laundry') return;
      const isMyMerchant = Number(order.merchant_id) === currentMerchantId;
      if (isMyMerchant) {
        void refreshBadgeAndPoll('food');
      }
      if (isMyMerchant && (action === 'created' || order.status === 'placed')) {
        if (isIncomingFoodOrderReady(order)) {
          fireFoodIncomingAlert(order);
        }
      }
    });

    // 4. 15-second fallback polling (stays active while minimized in RAM) + AppState foreground resume catch-up
    const pollInterval = setInterval(() => {
      void refreshBadgeAndPoll(currentBizType, false);
    }, 15_000);

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void registerDevicePushToken(currentMerchantId, 'merchant');
        void OrderVoiceAlertService.syncMerchantOpenFromDb(currentMerchantId);
        void markUserNotificationsRead(currentMerchantId);
        void refreshBadgeAndPoll(currentBizType, true);
        void checkMerchantReadiness();
      }
    });

    // 5. Cold-Start + Warm Notification tap deep-link listener (opens Orders/Laundry screen & silences voice)
    void consumeColdStartNotificationResponse('merchant', (data) => {
      if (!active) return;
      stopAlertSequence();
      const target = resolveMerchantNotificationRoute(data, currentBizType);
      router.push(target as any);
    });

    let notifTapSub: { remove?: () => void } | null = null;
    try {
      if (Platform.OS !== 'web' && typeof Notifications.addNotificationResponseReceivedListener === 'function') {
        notifTapSub = Notifications.addNotificationResponseReceivedListener((response) => {
          if (!markNotificationResponseHandled('merchant', response)) return;
          const data = (response?.notification?.request?.content?.data || {}) as Record<string, any>;
          stopAlertSequence();
          const target = resolveMerchantNotificationRoute(data, currentBizType);
          router.push(target as any);
        });
      }
    } catch {}

    return () => {
      active = false;
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      clearInterval(pollInterval);
      appStateSub.remove();
      notifTapSub?.remove?.();
      void supabase.removeChannel(rtChannel);
      if (laundryChannel) {
        void supabase.removeChannel(laundryChannel);
        laundryChannel = null;
      }
      unsubscribeNotifs();
      unsubscribeGlobalChat();
      unsubscribeDemo();
    };
  }, [sessionUserId, profile?.id, profile?.role, profile?.status, loading]);

  useEffect(() => {
    if (loading || !profile || profile.role !== 'merchant') return;
    if (pathname.includes('/orders') || pathname.includes('/laundry')) {
      void markUserNotificationsRead(profile.id);
    }
    void clearDeviceNotificationsAndBadge(activeOrderBadge);
  }, [loading, profile?.id, profile?.role, pathname, activeOrderBadge]);

  if (
    loading ||
    !staffSessionLoaded ||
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
        <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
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
            badge: activeOrderBadge + unreadChatCount > 0 ? activeOrderBadge + unreadChatCount : undefined,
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
    <View style={{ flex: 1 }}>
      <Tabs
        backBehavior="history"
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
      {globalOrderBanner ? (
        <View
          pointerEvents="box-none"
          style={[styles.globalBannerWrap, { top: Math.max(insets.top, 8) + 6 }]}
        >
          <View style={styles.globalBannerCard}>
            <TouchableOpacity
              activeOpacity={0.9}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              onPress={() => {
                const target = globalOrderBanner.route;
                OrderVoiceAlertService.stopAlert();
                setGlobalOrderBanner(null);
                router.push(target as any);
              }}
            >
              <View style={styles.globalBannerDot} />
              <View style={{ flex: 1 }}>
                <Text style={styles.globalBannerTitle} numberOfLines={1}>
                  {globalOrderBanner.title}
                </Text>
                <Text style={styles.globalBannerSubtitle} numberOfLines={1}>
                  {globalOrderBanner.subtitle}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              hitSlop={10}
              onPress={() => {
                OrderVoiceAlertService.stopAlert();
                setGlobalOrderBanner(null);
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
        role="merchant"
        userId={profile.id}
        readiness={readinessState}
        mode="startup"
        onReadinessChange={setReadinessState}
        onReadyContinue={() => {
          setShowReadinessGate(false);
          void registerDevicePushToken(profile.id, 'merchant');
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
  globalBannerWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 9999,
  },
  globalBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0B192C',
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
