import React, { useEffect, useRef, useState } from 'react';
import { Tabs, usePathname, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import {
  AppState,
  Platform,
  View,
  ActivityIndicator,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import { MERCHANT_COLORS } from '../../src/constants/merchantTheme';
import { makeFontStyle } from '../../src/theme/typography';
import { AdminAttentionService } from '../../src/services/adminAttentionService';
import { SuperAdminZoneFilterService } from '../../src/services/superAdminZoneFilterService';
import { WithdrawalService } from '../../src/services/withdrawalService';
import { AdminManagementService } from '../../src/services/adminManagementService';
import { AdminNotificationService } from '../../src/services/adminNotificationService';
import {
  clearDeviceNotificationsAndBadge,
  subscribeToUserNotifications,
} from '../../src/services/notificationService';
import { registerDevicePushToken } from '../../src/services/pushTokenService';
import { listAdminRefundRequests } from '../../src/services/orderService';
import {
  consumeColdStartNotificationResponse,
  markNotificationResponseHandled,
  resolveAdminNotificationRoute,
} from '../../src/utils/notificationDeepLink';
import { playWebAudioChime } from '../../src/services/orderVoiceAlertService';
import { SosAlertSoundService } from '../../src/services/sosAlertSoundService';
import { ComplaintService } from '../../src/services/complaintService';
import { getSafeTabBarPaddingBottom } from '../../src/hooks/useSafeSheetPadding';
import { isRoleAllowedInCurrentApp, isSingleRoleApp } from '../../src/config/appVariant';
import {
  getDefaultAdminRoute,
  isAllowedAdminPathname,
  isAllowedInvestorPathname,
} from '../../src/utils/adminRoleGuard';

const FULLSCREEN_SUB_ROUTES = new Set(['settings', 'compliance', 'community-sos', 'policy-guide']);

export default function AdminTabsLayout() {
  const { session, profile, adminAccess, adminAccessLoading, loading, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const [pendingVerifyCount, setPendingVerifyCount] = useState<number>(0);
  const [openComplaintsCount, setOpenComplaintsCount] = useState<number>(0);
  const [pendingLedgerActionCount, setPendingLedgerActionCount] = useState<number>(0);
  const [globalAdminBanner, setGlobalAdminBanner] = useState<{
    id: string | number;
    title: string;
    body: string;
    route: string;
    isUrgent?: boolean;
    isSos?: boolean;
  } | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const isAreaSupervisor = adminAccess?.sub_role === 'area_supervisor';
  const isInvestorOnly = adminAccess?.sub_role === 'investor';
  const isInvestorAllowedPath = isAllowedInvestorPathname(pathname, adminAccess);
  const isAllowedPath = isAllowedAdminPathname(pathname, adminAccess);

  const canAppUsage = AdminManagementService.hasCapability(adminAccess, 'view_app_usage');
  const canVerify = AdminManagementService.hasCapability(adminAccess, 'verify_entities');
  const canVerifyPayments = AdminManagementService.hasCapability(adminAccess, 'verify_payments');
  const canWithdraw = AdminManagementService.hasCapability(adminAccess, 'approve_withdrawals');
  const canComplaints = AdminManagementService.hasCapability(adminAccess, 'handle_complaints');
  const canLedger = AdminManagementService.hasCapability(adminAccess, 'view_ledger');
  const canAdmins = AdminManagementService.hasCapability(adminAccess, 'manage_admins');
  const canAreaAdmins = AdminManagementService.hasCapability(adminAccess, 'manage_area_admins');

  useEffect(() => {
    if (loading) return;

    if (!isRoleAllowedInCurrentApp('admin')) {
      router.replace('/(auth)/login');
      return;
    }

    const hasRealJwt = Boolean(session?.access_token && !session.access_token.startsWith('token-'));
    if (!session || !profile || !hasRealJwt) {
      router.replace('/admin/login');
      return;
    }

    if (profile.role !== 'admin') {
      if (isSingleRoleApp) {
        void signOut().finally(() => {
          router.replace('/admin/login');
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
        case 'customer':
        default:
          router.replace('/(customer)');
          break;
      }
    }
  }, [loading, session, profile, router, signOut]);

  const sessionUserId = session?.user?.id || '';

  useEffect(() => {
    if (
      loading ||
      !sessionUserId ||
      !profile ||
      profile.role !== 'admin' ||
      !adminAccess?.is_active ||
      (isInvestorOnly && !canVerify && !canComplaints)
    ) {
      return;
    }
    let active = true;
    const checkPending = async () => {
      try {
        const effectiveZoneFilter =
          adminAccess?.sub_role === 'super_admin'
            ? await SuperAdminZoneFilterService.getFilter()
            : null;
        const [verifySnap, compSnap, topupCountRes, refundRes] = await Promise.all([
          canVerify || canVerifyPayments || canWithdraw
            ? AdminAttentionService.getVerifySnapshot(adminAccess, effectiveZoneFilter, { countsOnly: true })
            : Promise.resolve(null),
          canComplaints
            ? AdminAttentionService.getComplaintsSnapshot(adminAccess, effectiveZoneFilter)
            : Promise.resolve(null),
          canLedger && !isInvestorOnly
            ? supabase
                .from('rider_credit_topup_requests')
                .select('id', { count: 'exact', head: true })
                .eq('status', 'pending')
                .then((res) => (res.error ? 0 : Number(res.count || 0)), () => 0)
            : Promise.resolve(0),
          canLedger && !isInvestorOnly
            ? listAdminRefundRequests('requested', 50).catch(() => [])
            : Promise.resolve([]),
        ]);
        if (!active) return;
        const effectiveVerifyUnseen =
          verifySnap && verifySnap.totalPending > 0 ? verifySnap.unseenTotal : 0;
        const effectiveComplaintsUnseen =
          compSnap && compSnap.openCount + compSnap.inProgressCount > 0
            ? compSnap.unseenOpenCount
            : 0;
        const pendingTopups = Number(topupCountRes || 0);
        const pendingRefunds = Array.isArray(refundRes) ? refundRes.length : 0;
        setPendingVerifyCount(effectiveVerifyUnseen);
        setOpenComplaintsCount(effectiveComplaintsUnseen);
        setPendingLedgerActionCount(pendingTopups + pendingRefunds);
      } catch {}
    };
    checkPending();

    // Register Admin push token (FCM/APNs) + Cold-start & Warm notification tap deep links
    void registerDevicePushToken(profile.id, 'admin');
    void consumeColdStartNotificationResponse('admin', (data) => {
      if (!active) return;
      const rawNotifId = data?.db_notification_id ?? data?.notification_id;
      if (adminAccess && rawNotifId) {
        void AdminNotificationService.markAsReadForAdmin(adminAccess, `db_${rawNotifId}`);
      }
      const target = resolveAdminNotificationRoute(data);
      router.push(target as any);
    });

    let notifTapSub: { remove?: () => void } | null = null;
    try {
      if (Platform.OS !== 'web' && typeof Notifications.addNotificationResponseReceivedListener === 'function') {
        notifTapSub = Notifications.addNotificationResponseReceivedListener((response) => {
          if (!markNotificationResponseHandled('admin', response)) return;
          const data = (response?.notification?.request?.content?.data || {}) as Record<string, any>;
          const rawNotifId = data?.db_notification_id ?? data?.notification_id;
          if (adminAccess && rawNotifId) {
            void AdminNotificationService.markAsReadForAdmin(adminAccess, `db_${rawNotifId}`);
          }
          const target = resolveAdminNotificationRoute(data);
          router.push(target as any);
        });
      }
    } catch {}

    // Live Supabase Realtime subscription to Admin `public.notifications` (Rider Top-Ups, Refunds, Onboarding, Complaints, SOS)
    const unsubServerNotifs = subscribeToUserNotifications(
      profile.id,
      (notif) => {
        if (!active) return;
        const nd = notif?.data && typeof notif.data === 'object' ? notif.data : {};
        const route = resolveAdminNotificationRoute(nd);
        const ev = String(nd.event || '').toLowerCase();
        const isSos = ev.includes('sos');
        const isUrgent = isSos || ev.includes('topup_pending') || ev.includes('refund');
        if (isSos) {
          const incId = Number(nd.incident_id ?? nd.incidentId ?? 0) || null;
          void SosAlertSoundService.triggerSosEmergencyAlert({
            incidentId: incId,
            dedupKey:
              incId && incId > 0
                ? `admin_sos_${incId}_${ev}`
                : `admin_sos_notif_${notif?.id ?? Date.now()}`,
            title: notif?.title,
            body: notif?.body,
            voiceBrief: `แจ้งเตือนเหตุฉุกเฉิน เอสโอเอส เข้าศูนย์ควบคุมดำริ ${notif?.body || ''}`,
            data: nd,
            scheduleLocalBanner: false,
          });
        } else {
          try {
            playWebAudioChime();
          } catch {}
        }
        setGlobalAdminBanner({
          id: notif?.id ?? Date.now(),
          title: notif?.title || '🔔 แจ้งเตือนใหม่ DUMRI BACK',
          body: notif?.body || 'แตะเพื่อเปิดดูรายละเอียด',
          route,
          isUrgent,
          isSos,
        });
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = setTimeout(() => {
          if (active) setGlobalAdminBanner(null);
        }, isSos ? 12000 : 9000);
        void checkPending();
      },
      { skipLocalNotification: false }
    );

    const checkPendingDebounced = (() => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      return {
        schedule: () => {
          if (!active) return;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = null;
            if (active) void checkPending();
          }, 350);
        },
        cancel: () => {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
        },
      };
    })();

    // Live Supabase Realtime watcher on operational tables for instant badge refresh
    const adminOpsChannel = supabase
      .channel(`admin_ops_rt_${profile.id}_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rider_credit_topup_requests' }, () => {
        checkPendingDebounced.schedule();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'refund_requests' }, () => {
        checkPendingDebounced.schedule();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'complaints' }, () => {
        checkPendingDebounced.schedule();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'partner_profile_change_requests' }, () => {
        checkPendingDebounced.schedule();
      })
      .subscribe();

    const unsubAttention = AdminAttentionService.subscribe(checkPendingDebounced.schedule);
    const unsubZoneFilter = SuperAdminZoneFilterService.subscribe(() => {
      checkPendingDebounced.schedule();
    });
    const unsubComplaints = ComplaintService.subscribe(checkPendingDebounced.schedule);
    const unsubWithdrawals = WithdrawalService.subscribe(checkPendingDebounced.schedule);
    const unsubNotifs = AdminNotificationService.subscribe(checkPendingDebounced.schedule);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void registerDevicePushToken(profile.id, 'admin');
        void checkPending();
      }
    });
    const interval = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void checkPending();
    }, 30000);
    return () => {
      active = false;
      checkPendingDebounced.cancel();
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      appStateSub.remove();
      notifTapSub?.remove?.();
      unsubServerNotifs();
      void supabase.removeChannel(adminOpsChannel);
      unsubAttention();
      unsubZoneFilter();
      unsubComplaints();
      unsubWithdrawals();
      unsubNotifs();
      clearInterval(interval);
    };
  }, [
    loading,
    sessionUserId,
    profile?.id,
    profile?.role,
    adminAccess?.user_id,
    adminAccess?.sub_role,
    adminAccess?.is_active,
    (adminAccess?.area_scope?.province_codes || []).join(','),
    (adminAccess?.area_scope?.district_codes || []).join(','),
    canVerify,
    canVerifyPayments,
    canWithdraw,
    canComplaints,
    canLedger,
    isInvestorOnly,
  ]);

  useEffect(() => {
    if (loading || adminAccessLoading || !adminAccess?.is_active) return;
    if (!isAllowedPath) {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  }, [loading, adminAccessLoading, adminAccess?.is_active, isAllowedPath, adminAccess, router]);

  useEffect(() => {
    if (loading || !adminAccess?.is_active) return;
    void clearDeviceNotificationsAndBadge(
      pendingVerifyCount + openComplaintsCount + pendingLedgerActionCount
    );
  }, [loading, adminAccess?.is_active, pendingVerifyCount, openComplaintsCount, pendingLedgerActionCount]);

  const hasRealJwt = Boolean(session?.access_token && !session.access_token.startsWith('token-'));

  if (loading || adminAccessLoading || !isRoleAllowedInCurrentApp('admin') || !session || !profile || !hasRealJwt || profile.role !== 'admin') {
    return (
      <View style={{ flex: 1, backgroundColor: '#F6F5F0', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#9A6B00" />
      </View>
    );
  }

  if (!adminAccess || !adminAccess.is_active) {
    return (
      <View style={{ flex: 1, backgroundColor: '#FFFFFF', justifyContent: 'center', alignItems: 'center', padding: 28, gap: 12 }}>
        <TabIcon name="shield" size={44} color="#EF4444" />
        <Text style={{ color: '#0F172A', fontSize: 18, ...makeFontStyle('900'), textAlign: 'center' }}>
          บัญชีผู้ดูแลระบบถูกระงับหรือเพิกถอนสิทธิ์แล้ว
        </Text>
        <Text style={{ color: '#64748B', fontSize: 13, textAlign: 'center' }}>
          กรุณาติดต่อ Super Admin เจ้าของระบบหากต้องการเปิดสิทธิ์การใช้งานใหม่
        </Text>
        <TouchableOpacity
          style={{ backgroundColor: '#F5B800', paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, marginTop: 6 }}
          onPress={async () => {
            await signOut();
            router.replace('/admin/login');
          }}
        >
          <Text style={{ color: '#0F172A', fontSize: 14, ...makeFontStyle('900') }}>กลับหน้าเข้าสู่ระบบ</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const investorDelegatedTabs: Array<{
    name: string;
    label: string;
    icon: TabIconName;
    badge?: number;
  }> = [
    ...(canAppUsage
      ? [
          {
            name: 'app-usage',
            label: 'ผู้ใช้งาน',
            icon: 'analytics' as TabIconName,
          },
        ]
      : []),
    ...(canVerify
      ? [
          {
            name: 'verify',
            label: 'ตรวจอนุมัติ',
            icon: 'verifyPayout' as TabIconName,
            badge: pendingVerifyCount > 0 ? pendingVerifyCount : undefined,
          },
        ]
      : []),
    ...(canComplaints
      ? [
          {
            name: 'complaints',
            label: 'ร้องเรียน',
            icon: 'complaint' as TabIconName,
            badge: openComplaintsCount > 0 ? openComplaintsCount : undefined,
          },
        ]
      : []),
  ];

  // Clean Bottom Bar — strict least-privilege tabs per role (Super Admin sees full control center only)
  const visibleBottomTabs: Array<{
    name: string;
    label: string;
    icon: TabIconName;
    badge?: number;
  }> = isInvestorOnly
    ? [
        {
          name: 'investor',
          label: 'ปันผลของฉัน',
          icon: 'wallet',
        },
        ...(investorDelegatedTabs.length <= 2
          ? [
              {
                name: 'investor-daily',
                label: 'รายได้รายวัน',
                icon: 'analytics' as TabIconName,
              },
            ]
          : []),
        {
          name: 'investor-summary',
          label: 'รายรับ-รายจ่าย',
          icon: 'ledgerTax',
        },
        ...investorDelegatedTabs,
      ]
    : isSuperAdmin
    ? [
        {
          name: 'index',
          label: 'ศูนย์ควบคุม',
          icon: 'dashboard',
        },
        {
          name: 'investors-manage',
          label: 'รายงานผู้ถือหุ้น',
          icon: 'shareholders' as TabIconName,
        },
        {
          name: 'verify',
          label: 'ตรวจ & โอน',
          icon: 'verifyPayout' as TabIconName,
          badge: pendingVerifyCount > 0 ? pendingVerifyCount : undefined,
        },
        {
          name: 'ledger',
          label: 'บัญชี & ภาษี',
          icon: 'ledgerTax' as TabIconName,
          badge: pendingLedgerActionCount > 0 ? pendingLedgerActionCount : undefined,
        },
      ]
    : isAreaSupervisor
    ? [
        ...(canAreaAdmins
          ? [
              {
                name: 'admins',
                label: 'ทีมพื้นที่',
                icon: 'shield' as TabIconName,
              },
            ]
          : []),
        ...(canVerify || canVerifyPayments
          ? [
              {
                name: 'verify',
                label: canVerify ? 'ตรวจสมัคร' : 'ตรวจสลิป',
                icon: 'verifyPayout' as TabIconName,
                badge: pendingVerifyCount > 0 ? pendingVerifyCount : undefined,
              },
            ]
          : []),
        ...(canComplaints
          ? [
              {
                name: 'complaints',
                label: 'ร้องเรียน',
                icon: 'complaint' as TabIconName,
                badge: openComplaintsCount > 0 ? openComplaintsCount : undefined,
              },
            ]
          : []),
        ...(canAppUsage
          ? [
              {
                name: 'app-usage',
                label: 'ผู้ใช้งาน',
                icon: 'analytics' as TabIconName,
              },
            ]
          : []),
      ]
    : [
        ...(canVerify || canVerifyPayments
          ? [
              {
                name: 'verify',
                label: canVerify ? 'ตรวจสมัคร' : 'ตรวจสลิป',
                icon: 'verifyPayout' as TabIconName,
                badge: pendingVerifyCount > 0 ? pendingVerifyCount : undefined,
              },
            ]
          : []),
        ...(canComplaints
          ? [
              {
                name: 'complaints',
                label: 'ร้องเรียน',
                icon: 'complaint' as TabIconName,
                badge: openComplaintsCount > 0 ? openComplaintsCount : undefined,
              },
            ]
          : []),
        ...(canAppUsage
          ? [
              {
                name: 'app-usage',
                label: 'ผู้ใช้งาน',
                icon: 'analytics' as TabIconName,
              },
            ]
          : []),
      ];

  const visibleTabNames = new Set(visibleBottomTabs.map((t) => t.name));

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

        // Hide bottom bar on full-screen sub-pages, single-tab workspaces, or Super Admin's /admins screen
        if (
          FULLSCREEN_SUB_ROUTES.has(focusedName) ||
          (focusedName === 'admins' && isSuperAdmin) ||
          visibleBottomTabs.length <= 1 ||
          !visibleTabNames.has(focusedName)
        ) {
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
                          ? ('/(admin)' as any)
                          : (`/(admin)/${tab.name}` as any)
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
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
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
      {/* All admin routes declared cleanly without hidden-tab redirects */}
      <Tabs.Screen name="index" options={{ title: 'ศูนย์ควบคุม' }} />
      <Tabs.Screen name="verify" options={{ title: 'ตรวจ & โอน' }} />
      <Tabs.Screen name="ledger" options={{ title: 'บัญชี & ภาษี' }} />
      <Tabs.Screen name="complaints" options={{ title: 'เรื่องร้องเรียน' }} />
      <Tabs.Screen name="admins" options={{ title: 'ทีมแอดมิน & โซน' }} />
      <Tabs.Screen name="settings" options={{ title: 'การตั้งค่าระบบแอดมิน' }} />
      <Tabs.Screen name="compliance" options={{ title: 'หลักฐานหน่วยงานรัฐ' }} />
      <Tabs.Screen name="community-sos" options={{ title: 'ชุมชน & SOS' }} />
      <Tabs.Screen name="investor" options={{ title: 'ปันผลของฉัน' }} />
      <Tabs.Screen name="investor-daily" options={{ title: 'รายได้รายวัน' }} />
      <Tabs.Screen name="investor-summary" options={{ title: 'รายรับ-รายจ่าย' }} />
      <Tabs.Screen name="investors-manage" options={{ title: 'รายงานผู้ถือหุ้น' }} />
      <Tabs.Screen name="app-usage" options={{ title: 'ผู้ใช้งาน 3 แอป' }} />
      <Tabs.Screen name="policy-guide" options={{ title: 'คู่มือกฎ & เคลม' }} />
    </Tabs>
    {globalAdminBanner ? (
      <View
        pointerEvents="box-none"
        style={[styles.globalBannerWrap, { top: Math.max(insets.top, 8) + 6 }]}
      >
        <View
          style={[
            styles.globalBannerCard,
            globalAdminBanner.isSos
              ? { borderColor: '#EF4444', backgroundColor: '#7F1D1D' }
              : globalAdminBanner.isUrgent && { borderColor: '#EF4444' },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.92}
            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            onPress={() => {
              const target = globalAdminBanner.route;
              const bannerId = globalAdminBanner.id;
              setGlobalAdminBanner(null);
              if (adminAccess && typeof bannerId === 'number' && bannerId > 0 && bannerId < 1_000_000_000_000) {
                void AdminNotificationService.markAsReadForAdmin(adminAccess, `db_${bannerId}`);
              }
              router.push(target as any);
            }}
          >
            <View
              style={[
                styles.globalBannerDot,
                globalAdminBanner.isSos
                  ? { backgroundColor: '#FCA5A5' }
                  : globalAdminBanner.isUrgent && { backgroundColor: '#EF4444' },
              ]}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.globalBannerTitle,
                  globalAdminBanner.isSos && { color: '#FEE2E2' },
                ]}
                numberOfLines={1}
              >
                {globalAdminBanner.title}
              </Text>
              <Text style={styles.globalBannerBody} numberOfLines={2}>
                {globalAdminBanner.body}
              </Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity
            hitSlop={10}
            onPress={() => setGlobalAdminBanner(null)}
            style={styles.globalBannerClose}
          >
            <Text style={styles.globalBannerCloseText}>×</Text>
          </TouchableOpacity>
        </View>
      </View>
    ) : null}
    {(!isAllowedPath || (isInvestorOnly && !isInvestorAllowedPath)) && (
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: '#FFFFFF',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 9999,
          },
        ]}
      >
        <ActivityIndicator size="large" color="#9A6B00" />
      </View>
    )}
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
    zIndex: 9998,
  },
  globalBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F172A',
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderWidth: 1.5,
    borderColor: '#F5B800',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 12,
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
