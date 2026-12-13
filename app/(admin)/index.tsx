import React, { useEffect, useState, useRef, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Modal,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { DemoStore } from '../../src/services/demoStore';
import { FleetService, FleetRider, FleetShop, DispatchMessage } from '../../src/services/fleetService';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import { GrabVehicleIcon } from '../../src/components/GrabVehicleIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { DumriMapWebView } from '../../src/components/DumriMapWebView';
import { ZoneUnlockModal } from '../../src/components/ZoneUnlockModal';
import { SuperAdminFeeSettingsModal } from '../../src/components/SuperAdminFeeSettingsModal';
import { PlatformSettingsService } from '../../src/services/platformSettingsService';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../../src/constants/merchantTheme';
import { makeFontStyle } from '../../src/theme/typography';
import { showAlert } from '../../src/utils/alert';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import {
  MerchantBreakdownService,
  ShopBreakdown,
} from '../../src/services/merchantBreakdownService';
import {
  MonthlyAnalyticsService,
  MonthData,
  AnnualAnalyticsSummary,
} from '../../src/services/monthlyAnalyticsService';
import {
  WithdrawalService,
  WithdrawalRequest,
  WithdrawalStatus,
  WithdrawalRequesterType,
} from '../../src/services/withdrawalService';
import { AdminAttentionService } from '../../src/services/adminAttentionService';
import {
  AdminManagementService,
  getAdminSubRoleLabel,
} from '../../src/services/adminManagementService';
import {
  AdminNotification,
  AdminNotificationService,
} from '../../src/services/adminNotificationService';
import { ComplaintService } from '../../src/services/complaintService';
import type { ComplaintTicket } from '../../src/types/database.types';
import {
  doesLocationMatchZoneFilter,
  doesOrderMatchZoneFilter,
  formatAdminAreaScope,
  isLocationInAdminScope,
} from '../../src/constants/thaiGeography';
import {
  SuperAdminZoneFilterBar,
  useSuperAdminZoneFilter,
} from '../../src/components/SuperAdminZoneFilterBar';
import {
  calculatePlatformRevenueBreakdown,
  type RevenueOrderInput,
  type RevenuePeriodFilter,
} from '../../src/utils/platformRevenueBreakdown';
import { SuperAdminZoneFilterService } from '../../src/services/superAdminZoneFilterService';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { getMerchantGpTier } from '../../src/utils/pricing';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';

export default function AdminDashboardScreen() {
  const router = useRouter();
  const { signOut, profile, adminAccess } = useAuth();
  const isInvestorOnly = adminAccess?.sub_role === 'investor';
  const sheetBottomPad = useSafeSheetPadding(16);
  const scrollRef = useRef<any>(null);
  const modalScrollRef = useRef<any>(null);
  const [latestPendingMerchant, setLatestPendingMerchant] = useState<any | null>(null);
  const [latestPendingRider, setLatestPendingRider] = useState<any | null>(null);
  const [latestPendingMerchantEdit, setLatestPendingMerchantEdit] = useState<any | null>(null);
  const [latestPendingRiderEdit, setLatestPendingRiderEdit] = useState<any | null>(null);
  const [pendingMerchantsCount, setPendingMerchantsCount] = useState<number>(0);
  const [pendingRidersCount, setPendingRidersCount] = useState<number>(0);
  const [pendingMerchantEditsCount, setPendingMerchantEditsCount] = useState<number>(0);
  const [pendingRiderEditsCount, setPendingRiderEditsCount] = useState<number>(0);
  const [openComplaintsCount, setOpenComplaintsCount] = useState<number>(0);
  const [latestOpenComplaint, setLatestOpenComplaint] = useState<ComplaintTicket | null>(null);
  const [scopedNotifications, setScopedNotifications] = useState<AdminNotification[]>([]);
  const [notifModalVisible, setNotifModalVisible] = useState(false);

  const unreadNotifsCount = useMemo(
    () => scopedNotifications.filter((n) => !n.is_read).length,
    [scopedNotifications]
  );

  const closeNotifModal = async () => {
    setNotifModalVisible(false);
    const unreadIds = scopedNotifications.filter((n) => !n.is_read).map((n) => n.id);
    if (unreadIds.length > 0 && adminAccess) {
      await AdminNotificationService.markNotificationIdsAsReadForAdmin(adminAccess, unreadIds);
      await loadDashboard();
    }
  };

  const [zoneFilter, setZoneFilter] = useSuperAdminZoneFilter();
  const zoneFilterKey =
    zoneFilter.mode === 'all'
      ? 'all'
      : zoneFilter.mode === 'province'
        ? `p:${zoneFilter.province_code}`
        : `d:${zoneFilter.district_code}`;
  const canVerify = AdminManagementService.hasCapability(adminAccess, 'verify_entities');
  const canWithdraw = AdminManagementService.hasCapability(adminAccess, 'approve_withdrawals');
  const canComplaints = AdminManagementService.hasCapability(adminAccess, 'handle_complaints');
  const canLedger = AdminManagementService.hasCapability(adminAccess, 'view_ledger');
  const canManageAdmins = AdminManagementService.hasCapability(adminAccess, 'manage_admins');
  const [stats, setStats] = useState({
    today_orders: 0,
    today_gmv: 0,
    today_revenue: 0,
    month_orders: 0,
    month_gmv: 0,
    month_revenue: 0,
    year_orders: 0,
    year_gmv: 0,
    year_gross_revenue: 0,
    year_tax: 0,
    year_net: 0,
    online_riders: 0,
    open_merchants: 0,
    pending_approvals: 0,
    problem_orders: 0,
    unpaid_slips: 0,
  });
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [revenueOrders, setRevenueOrders] = useState<RevenueOrderInput[]>([]);
  const [showRevenueDetailModal, setShowRevenueDetailModal] = useState(false);
  const [showZoneUnlockModal, setShowZoneUnlockModal] = useState(false);
  const [showFeeSettingsModal, setShowFeeSettingsModal] = useState(false);
  const [revenueModalPeriod, setRevenueModalPeriod] = useState<RevenuePeriodFilter>('today');
  const todayRevenueReport = useMemo(
    () => calculatePlatformRevenueBreakdown(revenueOrders, 'today'),
    [revenueOrders]
  );
  const selectedRevenueReport = useMemo(
    () => calculatePlatformRevenueBreakdown(revenueOrders, revenueModalPeriod),
    [revenueOrders, revenueModalPeriod]
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Fleet & Google Maps state
  const [riders, setRiders] = useState<FleetRider[]>([]);
  const [shops, setShops] = useState<FleetShop[]>([]);
  const [showMapModal, setShowMapModal] = useState(false);
  const [mapTab, setMapTab] = useState<'all' | 'riders' | 'shops'>('riders');
  const [mapViewMode, setMapViewMode] = useState<'multi' | 'single'>('multi');
  const [selectedRider, setSelectedRider] = useState<FleetRider | null>(null);
  const [selectedShop, setSelectedShop] = useState<FleetShop | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    type: 'rider' | 'shop';
    id: number;
    zoom?: number;
  } | null>(null);

  // Set Location modal state
  const [showSetLocModal, setShowSetLocModal] = useState(false);
  const [targetType, setTargetType] = useState<'rider' | 'shop'>('rider');
  const [targetItem, setTargetItem] = useState<FleetRider | FleetShop | null>(null);
  const [customLat, setCustomLat] = useState('16.9688');
  const [customLng, setCustomLng] = useState('103.2185');
  const [customLocName, setCustomLocName] = useState('');
  const [savingLoc, setSavingLoc] = useState(false);

  // Dispatch messenger state
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [riderMessages, setRiderMessages] = useState<DispatchMessage[]>([]);

  // Merchant Orders & GP Breakdown state
  const [showBreakdownModal, setShowBreakdownModal] = useState(false);
  const [breakdownData, setBreakdownData] = useState<ShopBreakdown[]>([]);
  const [breakdownFilter, setBreakdownFilter] = useState<'all' | 'gmv' | 'gp' | 'orders'>('all');
  const [breakdownSearch, setBreakdownSearch] = useState('');
  const [expandedShopIds, setExpandedShopIds] = useState<Record<number, boolean>>({ 1: true });

  // Monthly & 1-Year Historical Analytics state
  const [showMonthlyModal, setShowMonthlyModal] = useState(false);
  const [annualSummary, setAnnualSummary] = useState<AnnualAnalyticsSummary | null>(null);
  const [selectedMonthId, setSelectedMonthId] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  // Withdrawal & Payout Management state (On-demand payout, no periodic batching)
  const [showWithdrawalModal, setShowWithdrawalModal] = useState(false);
  const [withdrawalList, setWithdrawalList] = useState<WithdrawalRequest[]>([]);
  const [pendingWithdrawalSummary, setPendingWithdrawalSummary] = useState({
    count: 0,
    totalAmount: 0,
    riderCount: 0,
    merchantCount: 0,
  });
  const [withdrawalStatusFilter, setWithdrawalStatusFilter] = useState<'all' | 'pending' | 'completed' | 'rejected'>('pending');
  const [withdrawalTypeFilter, setWithdrawalTypeFilter] = useState<'all' | 'rider' | 'merchant'>('all');
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<WithdrawalRequest | null>(null);
  const [showTransferConfirmModal, setShowTransferConfirmModal] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [transferRefInput, setTransferRefInput] = useState('');
  const [adminNoteInput, setAdminNoteInput] = useState('');
  const [rejectReasonInput, setRejectReasonInput] = useState('');
  const [processingWithdrawal, setProcessingWithdrawal] = useState(false);

  const filteredWithdrawals = useMemo(() => {
    return withdrawalList.filter((item) => {
      const matchStatus =
        withdrawalStatusFilter === 'all' ? true : item.status === withdrawalStatusFilter;
      const matchType =
        withdrawalTypeFilter === 'all' ? true : item.requester_type === withdrawalTypeFilter;
      return matchStatus && matchType;
    });
  }, [withdrawalList, withdrawalStatusFilter, withdrawalTypeFilter]);

  const withdrawalStatusCounts = useMemo(() => {
    const pending = withdrawalList.filter((w) => w.status === 'pending').length;
    const completed = withdrawalList.filter((w) => w.status === 'completed').length;
    const rejected = withdrawalList.filter((w) => w.status === 'rejected').length;
    const riders = withdrawalList.filter((w) => w.requester_type === 'rider').length;
    const merchants = withdrawalList.filter((w) => w.requester_type === 'merchant').length;
    return {
      all: withdrawalList.length,
      pending,
      completed,
      rejected,
      riders,
      merchants,
    };
  }, [withdrawalList]);

  const selectedMonthData = useMemo<MonthData | null>(() => {
    if (!annualSummary || !annualSummary.months) return null;
    return annualSummary.months.find((m) => m.month_id === selectedMonthId) || annualSummary.months[0] || null;
  }, [annualSummary, selectedMonthId]);

  const filteredBreakdown = useMemo(() => {
    let list = [...breakdownData];
    if (breakdownSearch.trim()) {
      const q = breakdownSearch.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.shop_name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.orders.some((o) => o.order_no.toLowerCase().includes(q) || o.customer_name.toLowerCase().includes(q))
      );
    }
    if (breakdownFilter === 'gmv') {
      list.sort((a, b) => b.gmv - a.gmv);
    } else if (breakdownFilter === 'gp') {
      list.sort((a, b) => b.gp_amount - a.gp_amount);
    } else if (breakdownFilter === 'orders') {
      list.sort((a, b) => b.total_orders - a.total_orders);
    }
    return list;
  }, [breakdownData, breakdownSearch, breakdownFilter]);

  const breakdownTotals = useMemo(() => {
    return MerchantBreakdownService.getTotals(breakdownData);
  }, [breakdownData]);

  const toggleExpandShop = (shopId: number) => {
    setExpandedShopIds((prev) => ({
      ...prev,
      [shopId]: !prev[shopId],
    }));
  };

  const onlineRidersCount = useMemo(() => {
    return riders.length > 0 ? riders.filter((r) => r.status !== 'offline').length : stats.online_riders;
  }, [riders, stats.online_riders]);

  const handleHomePress = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    loadDashboard();
  };

  useEffect(() => {
    if (isInvestorOnly) {
      router.replace('/(admin)/investor' as any);
      return;
    }
    loadDashboard();

    const unsubOrders = DemoStore.subscribeOrders(() => {
      loadDashboard();
    });

    const unsubFleet = FleetService.subscribeToFleet(() => {
      loadDashboard();
    });

    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      loadDashboard();
    });

    const unsubComplaints = ComplaintService.subscribe(() => {
      loadDashboard();
    });

    const unsubAdmins = AdminManagementService.subscribe(() => {
      loadDashboard();
    });

    const unsubNotifs = AdminNotificationService.subscribe(() => {
      loadDashboard();
    });

    const unsubAttention = AdminAttentionService.subscribe(() => {
      loadDashboard();
    });

    return () => {
      unsubOrders();
      unsubFleet();
      unsubWithdrawals();
      unsubComplaints();
      unsubAdmins();
      unsubNotifs();
      unsubAttention();
    };
  }, [
    isInvestorOnly,
    adminAccess?.user_id,
    adminAccess?.sub_role,
    adminAccess?.is_active,
    (adminAccess?.area_scope?.province_codes || []).join(','),
    (adminAccess?.area_scope?.district_codes || []).join(','),
    zoneFilterKey,
  ]);

  const loadDashboard = async () => {
    if (adminAccess?.sub_role === 'investor') {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);

      // 0. Resolve active admin role, geographic scope, and Super Admin zone filter
      const activeAdmin =
        adminAccess || (await AdminManagementService.resolveAdminByUserProfile(profile));
      if (!activeAdmin || activeAdmin.sub_role === 'investor') {
        setLoading(false);
        return;
      }
      const adminCanVerify = AdminManagementService.hasCapability(activeAdmin, 'verify_entities');
      const adminCanWithdraw = AdminManagementService.hasCapability(
        activeAdmin,
        'approve_withdrawals'
      );
      const adminCanComplaints = AdminManagementService.hasCapability(
        activeAdmin,
        'handle_complaints'
      );
      const effectiveZoneFilter =
        activeAdmin?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;
      const hasZoneFilter = Boolean(effectiveZoneFilter && effectiveZoneFilter.mode !== 'all');

      const matchesAdminAndZoneScope = (loc: {
        province_code?: string | null;
        province_name?: string | null;
        district_code?: string | null;
        district_name?: string | null;
        zone_id?: number | string | null;
        zone_name?: string | null;
        address?: string | null;
        lat?: number | null;
        lng?: number | null;
      }) => {
        const normalizedZoneId =
          typeof loc.zone_id === 'string'
            ? Number.isFinite(Number(loc.zone_id))
              ? Number(loc.zone_id)
              : null
            : (loc.zone_id ?? null);
        const normalizedLoc = { ...loc, zone_id: normalizedZoneId };
        return (
          isLocationInAdminScope(activeAdmin, normalizedLoc) &&
          (!hasZoneFilter || doesLocationMatchZoneFilter(effectiveZoneFilter, normalizedLoc))
        );
      };

      // 1. Load real orders from DemoStore + live Supabase `orders` (deduped by id, scoped by admin/zone)
      const allDemoOrders = await DemoStore.getOrders();
      const mergedOrdersMap = new Map<number, any>();
      allDemoOrders.forEach((o) => mergedOrdersMap.set(Number(o.id), o));
      try {
        const { data: liveDbOrders } = await supabase
          .from('orders')
          .select(
            'id, order_no, merchant_id, customer_id, rider_id, status, payment_method, payment_status, subtotal, delivery_fee, platform_fee, merchant_platform_fee, gp_percent, gp_amount, merchant_payout, rider_payout, total_amount, placed_at, pickup_lat, pickup_lng, pickup_address, drop_address'
          )
          .order('placed_at', { ascending: false })
          .limit(500);
        if (Array.isArray(liveDbOrders)) {
          liveDbOrders.forEach((dbo: any) => {
            const existing = mergedOrdersMap.get(Number(dbo.id));
            if (!existing) {
              mergedOrdersMap.set(Number(dbo.id), {
                ...dbo,
                shop_name: dbo.shop_name || (dbo.merchant_id ? `ร้านค้า #${dbo.merchant_id}` : 'บริการเรียกรถ/ฝากซื้อ'),
                shop_address: dbo.pickup_address || '',
                delivery_address: dbo.drop_address || '',
                placed_at: dbo.placed_at || dbo.created_at || new Date().toISOString(),
              });
            }
          });
        }
      } catch (dbOrdErr: any) {
        console.warn('Admin live orders fetch note:', dbOrdErr?.message);
      }

      const combinedOrders = Array.from(mergedOrdersMap.values());
      const demoOrders = hasZoneFilter
        ? combinedOrders.filter((o) => doesOrderMatchZoneFilter(effectiveZoneFilter, o))
        : combinedOrders;
      setRevenueOrders(demoOrders);

      const filterWithdrawalsByZone = (list: WithdrawalRequest[]) => {
        if (!hasZoneFilter) return list;
        return list.filter((w) => {
          const matchedOrder = combinedOrders.find(
            (o) =>
              (w.shop_name && o.shop_name === w.shop_name) ||
              (w.requester_type === 'merchant' && String(o.merchant_id) === String(w.requester_id))
          );
          return doesLocationMatchZoneFilter(effectiveZoneFilter, {
            zone_id: w.requester_zone_id,
            zone_name: w.requester_zone_name,
            address: [w.requester_zone_name, w.shop_name, matchedOrder?.shop_address]
              .filter(Boolean)
              .join(' '),
          });
        });
      };

      // Authoritative Platform Revenue Breakdown (GP by % + Customer & Merchant System Fees — NO hardcoded 7%!)
      const todayRevBreakdown = calculatePlatformRevenueBreakdown(demoOrders, 'today');
      const monthRevBreakdown = calculatePlatformRevenueBreakdown(demoOrders, 'month');
      const yearRevBreakdown = calculatePlatformRevenueBreakdown(demoOrders, 'year');

      const todayOrders = { length: todayRevBreakdown.totalOrders };
      const todayGmv = todayRevBreakdown.totalGmv;
      const todayRevenue = todayRevBreakdown.totalPlatformRevenue;

      const monthOrders = { length: monthRevBreakdown.totalOrders };
      const monthGmv = monthRevBreakdown.totalGmv;
      const monthRevenue = monthRevBreakdown.totalPlatformRevenue;

      const yearCompleted = { length: yearRevBreakdown.totalOrders };
      const yearGmv = yearRevBreakdown.totalGmv;
      const yearGross = yearRevBreakdown.totalPlatformRevenue;
      const yearTax = Number(((yearGross * 7) / 100).toFixed(2));
      const yearNet = Number((yearGross - yearTax).toFixed(2));

      // 2. Load live fleet riders and partner shops (enforces admin area scope + Super Admin zone filter)
      const [rawRidersList, rawShopsList] = await Promise.all([
        FleetService.getOnlineRiders(),
        FleetService.getPartnerShops(),
      ]);
      const ridersList = rawRidersList.filter((r) =>
        matchesAdminAndZoneScope({
          address: r.location_name,
          lat: r.lat,
          lng: r.lng,
        })
      );
      const shopsList = rawShopsList.filter((s) =>
        matchesAdminAndZoneScope({
          address: s.address,
          lat: s.lat,
          lng: s.lng,
        })
      );
      setRiders(ridersList);
      setShops(shopsList);
      setSelectedRider((prev) => ridersList.find((r) => prev && r.id === prev.id) || ridersList[0] || null);
      setSelectedShop((prev) => shopsList.find((s) => prev && s.id === prev.id) || shopsList[0] || null);

      const onlineCount = ridersList.filter((r) => r.status !== 'offline').length;

      // Load real-time pending merchants & riders for approval alerts (scoped by role & zone)
      let mCount = 0;
      let rCount = 0;
      let localEditsCount = 0;
      let localRiderEditsCount = 0;
      let unpaidSlipsCount = 0;
      try {
        if (adminCanVerify) {
          const verifySnap = await AdminAttentionService.getVerifySnapshot(
            activeAdmin,
            effectiveZoneFilter
          );
          mCount = verifySnap.countsByTab.merchants;
          rCount = verifySnap.countsByTab.riders;
          localEditsCount = verifySnap.countsByTab.merchant_edits;
          localRiderEditsCount = verifySnap.countsByTab.rider_edits;
          unpaidSlipsCount = verifySnap.countsByTab.slips;

          setPendingMerchantsCount(mCount);
          setLatestPendingMerchant(verifySnap.itemsByTab.merchants[0] || null);
          setPendingRidersCount(rCount);
          setLatestPendingRider(verifySnap.itemsByTab.riders[0] || null);
          setPendingMerchantEditsCount(localEditsCount);
          setLatestPendingMerchantEdit(verifySnap.itemsByTab.merchant_edits[0] || null);
          setPendingRiderEditsCount(localRiderEditsCount);
          setLatestPendingRiderEdit(verifySnap.itemsByTab.rider_edits[0] || null);
        } else {
          setPendingMerchantsCount(0);
          setLatestPendingMerchant(null);
          setPendingRidersCount(0);
          setLatestPendingRider(null);
          setPendingMerchantEditsCount(0);
          setLatestPendingMerchantEdit(null);
          setPendingRiderEditsCount(0);
          setLatestPendingRiderEdit(null);
        }
      } catch (err) {
        console.warn('Error loading unified verify snapshot in admin:', err);
      }

      // Load complaints & disputes scoped by role + zone (+ Super Admin zone filter)
      let openComplaintTicketsCount = 0;
      try {
        if (adminCanComplaints) {
          const scopedComplaints = await ComplaintService.getComplaintsForAdmin(
            activeAdmin,
            'all',
            effectiveZoneFilter
          );
          const openList = scopedComplaints.filter(
            (c) => c.status === 'open' || c.status === 'in_progress'
          );
          openComplaintTicketsCount = openList.length;
          setOpenComplaintsCount(openList.length);
          setLatestOpenComplaint(openList[0] || null);
        } else {
          setOpenComplaintsCount(0);
          setLatestOpenComplaint(null);
        }
      } catch (compErr) {
        console.warn('Error loading scoped complaints in admin:', compErr);
      }

      // Check and trigger notifications for expired rider documents
      try {
        await AdminNotificationService.checkAndNotifyExpiredRiderDocuments();
      } catch (expErr) {
        console.warn('Error checking expired rider documents:', expErr);
      }

      // Load zone-targeted notifications for this signed-in admin (+ Super Admin zone filter when active)
      try {
        const myNotifs = await AdminNotificationService.getNotificationsForAdmin(
          activeAdmin,
          effectiveZoneFilter
        );
        setScopedNotifications(myNotifs);
      } catch (notifErr) {
        console.warn('Error loading scoped notifications in admin:', notifErr);
      }

      setStats({
        today_orders: todayOrders.length,
        today_gmv: todayGmv,
        today_revenue: todayRevenue,
        month_orders: monthOrders.length,
        month_gmv: monthGmv,
        month_revenue: monthRevenue,
        year_orders: yearCompleted.length,
        year_gmv: yearGmv,
        year_gross_revenue: yearGross,
        year_tax: yearTax,
        year_net: yearNet,
        online_riders: onlineCount,
        open_merchants: shopsList.length,
        pending_approvals: mCount + rCount + localEditsCount + localRiderEditsCount,
        problem_orders: openComplaintTicketsCount,
        unpaid_slips: unpaidSlipsCount,
      });

      // 3. Recent orders list (filtered by active Super Admin zone)
      let ordersList = demoOrders.map((o) => {
        const matchedRider = o.rider_id
          ? ridersList.find((r) => Number(r.id) === Number(o.rider_id))
          : null;
        return {
          id: o.id,
          order_no: o.order_no,
          shop_name: o.shop_name,
          customer_name: o.customer_name,
          rider_name: o.rider_id ? matchedRider?.name || `ไรเดอร์ #${o.rider_id}` : 'รอไรเดอร์',
          total_amount: o.total_amount,
          gp_amount: o.gp_amount,
          status: o.status,
          created_at: o.placed_at,
        };
      });
      setRecentOrders(ordersList.slice(0, 10));

      // 4. Load merchant breakdown data dynamically from actual orders (filtered by Zone Filter)
      try {
        const bd = await MerchantBreakdownService.getBreakdowns(effectiveZoneFilter);
        setBreakdownData(bd);
      } catch (e) {
        console.warn('Breakdown data fallback:', e);
      }

      // 5. Load Monthly & 1-Year Historical Analytics (filtered by Zone Filter)
      try {
        const annualData = await MonthlyAnalyticsService.getAnnualData(effectiveZoneFilter);
        setAnnualSummary(annualData);
      } catch (e) {
        console.warn('Annual analytics fallback:', e);
      }

      // 6. Load Withdrawal Requests & Pending Summary (Strictly Super Admin only, filtered by Zone)
      try {
        if (adminCanWithdraw) {
          const [rawWList, rawWSumm] = await Promise.all([
            WithdrawalService.getAllRequests(),
            WithdrawalService.getPendingSummary(),
          ]);
          const filteredWList = filterWithdrawalsByZone(rawWList);
          setWithdrawalList(filteredWList);
          if (!hasZoneFilter) {
            setPendingWithdrawalSummary(rawWSumm);
          } else {
            const pendingZone = filteredWList.filter((w) => w.status === 'pending');
            setPendingWithdrawalSummary({
              count: pendingZone.length,
              totalAmount: Number(pendingZone.reduce((s, w) => s + (w.amount || 0), 0).toFixed(2)),
              riderCount: pendingZone.filter((w) => w.requester_type === 'rider').length,
              merchantCount: pendingZone.filter((w) => w.requester_type === 'merchant').length,
            });
          }
        } else {
          setWithdrawalList([]);
          setPendingWithdrawalSummary({ count: 0, totalAmount: 0, riderCount: 0, merchantCount: 0 });
        }
      } catch (e) {
        console.warn('Withdrawals fallback:', e);
      }
    } catch (err: any) {
      console.warn('Admin dashboard error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleOpenTransferModal = (req: WithdrawalRequest) => {
    setSelectedWithdrawal(req);
    setTransferRefInput('');
    setAdminNoteInput(`โอนเงินตามยอดถอน ฿${req.amount.toLocaleString()} เรียบร้อยแล้ว`);
    setShowTransferConfirmModal(true);
  };

  const handleConfirmTransfer = async () => {
    if (!selectedWithdrawal) return;
    if (!AdminManagementService.hasCapability(adminAccess, 'approve_withdrawals')) {
      showAlert('จำกัดสิทธิ์เฉพาะ Super Admin', 'การอนุมัติโอนเงินสงวนสิทธิ์เฉพาะ Super Admin เท่านั้น');
      return;
    }
    try {
      setProcessingWithdrawal(true);
      await WithdrawalService.approveAndTransfer(
        selectedWithdrawal.id,
        transferRefInput.trim(),
        adminNoteInput.trim(),
        {
          requireProof: true,
          actingAdmin: adminAccess,
        }
      );
      await loadDashboard();
      setShowTransferConfirmModal(false);
      const transferredName = selectedWithdrawal.requester_name;
      const transferredAmt = selectedWithdrawal.amount;
      setSelectedWithdrawal(null);
      showAlert(
        'โอนเงินสำเร็จ',
        `บันทึกการโอนเงินตามยอดถอน ฿${transferredAmt.toLocaleString()} ให้กับ ${transferredName} เรียบร้อยแล้ว (รหัสอ้างอิง: ${transferRefInput})`
      );
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกการโอนเงินได้');
    } finally {
      setProcessingWithdrawal(false);
    }
  };

  const handleOpenRejectModal = (req: WithdrawalRequest) => {
    setSelectedWithdrawal(req);
    setRejectReasonInput('ข้อมูลบัญชีธนาคารไม่ถูกต้อง กรุณาติดต่อแอดมิน');
    setShowRejectModal(true);
  };

  const handleConfirmReject = async () => {
    if (!selectedWithdrawal) return;
    try {
      setProcessingWithdrawal(true);
      await WithdrawalService.rejectWithdrawal(
        selectedWithdrawal.id,
        rejectReasonInput.trim() || 'คำขอไม่ถูกต้อง คืนเงินเข้ากระเป๋าเรียบร้อย',
        adminAccess
      );
      const [wList, wSumm] = await Promise.all([
        WithdrawalService.getAllRequests(),
        WithdrawalService.getPendingSummary(),
      ]);
      setWithdrawalList(wList);
      setPendingWithdrawalSummary(wSumm);
      setShowRejectModal(false);
      const rejectedName = selectedWithdrawal.requester_name;
      const refundedAmt = selectedWithdrawal.amount;
      setSelectedWithdrawal(null);
      showAlert(
        'ปฏิเสธคำขอเรียบร้อย',
        `ได้ทำการยกเลิกคำขอและคืนเงิน ฿${refundedAmt.toLocaleString()} กลับเข้ากระเป๋าของ ${rejectedName} เรียบร้อยแล้ว`
      );
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message || 'ไม่สามารถปฏิเสธคำขอได้');
    } finally {
      setProcessingWithdrawal(false);
    }
  };

  const handleSearch = async () => {
    try {
      const demoOrders = await DemoStore.getOrders();
      const q = searchQuery.trim().toLowerCase();
      if (!q) {
        setRecentOrders(demoOrders);
        return;
      }
      const filtered = demoOrders.filter(
        (o) =>
          o.order_no.toLowerCase().includes(q) ||
          o.shop_name.toLowerCase().includes(q) ||
          o.customer_name.toLowerCase().includes(q)
      );
      setRecentOrders(filtered);
    } catch (err: any) {
      console.warn('Admin search error:', err.message);
    }
  };

  const handleTabChange = (newTab: 'riders' | 'shops' | 'all') => {
    setMapTab(newTab);
    setFocusTarget(null);

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
        if (iframe && iframe.contentWindow) {
          iframe.contentWindow.postMessage(
            {
              type: 'SET_TAB_FILTER',
              tab: newTab,
              fit: true,
            },
            '*'
          );
        }
      } catch (e) {
        console.warn('postMessage tab filter error:', e);
      }
    }
  };

  const openMapForRiders = () => {
    setMapTab('riders');
    setFocusTarget(null);
    if (riders.length > 0 && !selectedRider) setSelectedRider(riders[0]);
    setShowMapModal(true);
    setTimeout(() => {
      handleTabChange('riders');
    }, 150);
  };

  const openMapForShops = () => {
    setMapTab('shops');
    setFocusTarget(null);
    if (shops.length > 0 && !selectedShop) setSelectedShop(shops[0]);
    setShowMapModal(true);
    setTimeout(() => {
      handleTabChange('shops');
    }, 150);
  };

  const handleOpenMessageModal = async (rider: FleetRider) => {
    setSelectedRider(rider);
    try {
      const msgs = await FleetService.getDispatchMessages(rider.id);
      setRiderMessages(msgs);
    } catch {}
    setMessageText('');
    setShowMessageModal(true);
  };

  const handleSendMessage = async () => {
    if (!selectedRider || !messageText.trim()) {
      showAlert('แจ้งเตือน', 'กรุณาระบุข้อความก่อนกดส่ง');
      return;
    }
    setSendingMessage(true);
    try {
      const newMsg = await FleetService.sendDispatchMessage(
        selectedRider.id,
        selectedRider.name,
        messageText
      );
      setRiderMessages((prev) => [newMsg, ...prev]);
      setMessageText('');
      showAlert('ส่งข้อความสำเร็จ 🚀', `ส่งข้อความถึง ${selectedRider.name} เรียบร้อยแล้ว`);
    } catch (e: any) {
      showAlert('เกิดข้อผิดพลาด', e.message || 'ไม่สามารถส่งข้อความได้');
    } finally {
      setSendingMessage(false);
    }
  };

  const handleFocusRider = (rider: FleetRider) => {
    setSelectedRider(rider);
    setFocusTarget({ type: 'rider', id: rider.id, zoom: 16 });

    // Send postMessage to Leaflet iframe for instant smooth flyTo + popup
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const sendPost = () => {
        try {
          const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
          if (iframe && iframe.contentWindow) {
            iframe.contentWindow.postMessage(
              {
                type: 'FOCUS_MARKER',
                targetType: 'rider',
                targetId: rider.id,
                zoom: 16,
              },
              '*'
            );
          }
        } catch (e) {
          console.warn('postMessage to map iframe error:', e);
        }
      };
      sendPost();
      setTimeout(sendPost, 150);
    }

    // Scroll up smoothly so the admin sees the map focused
    modalScrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleFocusShop = (shop: FleetShop) => {
    setSelectedShop(shop);
    setFocusTarget({ type: 'shop', id: shop.id, zoom: 16 });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const sendPost = () => {
        try {
          const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
          if (iframe && iframe.contentWindow) {
            iframe.contentWindow.postMessage(
              {
                type: 'FOCUS_MARKER',
                targetType: 'shop',
                targetId: shop.id,
                zoom: 16,
              },
              '*'
            );
          }
        } catch (e) {
          console.warn('postMessage to map iframe error:', e);
        }
      };
      sendPost();
      setTimeout(sendPost, 150);
    }

    modalScrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  // Listen for actions originating inside the map iframe (e.g. click "ส่งข้อความ" inside marker popup)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const handleWindowMessage = (event: MessageEvent) => {
      if (!event.data) return;
      if (event.data.type === 'OPEN_MESSAGE' && event.data.riderId) {
        const targetRider = riders.find((r) => r.id === event.data.riderId);
        if (targetRider) {
          handleOpenMessageModal(targetRider);
        }
      } else if (event.data.type === 'MAP_READY') {
        const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
        if (iframe && iframe.contentWindow) {
          iframe.contentWindow.postMessage(
            {
              type: 'SET_TAB_FILTER',
              tab: mapTab,
              fit: !focusTarget,
            },
            '*'
          );
          if (focusTarget) {
            iframe.contentWindow.postMessage(
              {
                type: 'FOCUS_MARKER',
                targetType: focusTarget.type,
                targetId: focusTarget.id,
                zoom: focusTarget.zoom || 16,
              },
              '*'
            );
          }
        }
      }
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('message', handleWindowMessage);
      return () => window.removeEventListener('message', handleWindowMessage);
    }
  }, [riders, focusTarget, mapTab]);

  const activeLat =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.lat
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.lat
      : mapTab === 'shops' && selectedShop
      ? selectedShop.lat
      : selectedRider
      ? selectedRider.lat
      : riders[0]?.lat || 16.9688;

  const activeLng =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.lng
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.lng
      : mapTab === 'shops' && selectedShop
      ? selectedShop.lng
      : selectedRider
      ? selectedRider.lng
      : riders[0]?.lng || 103.2185;

  const activeTitle =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.name
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.name
      : mapTab === 'shops' && selectedShop
      ? selectedShop.name
      : selectedRider
      ? selectedRider.name
      : 'ตำแหน่งกองยานพาหนะ Dumri';

  const multiMarkerHtml = useMemo(() => {
    const centerLat = riders[0]?.lat || 16.9688;
    const centerLng = riders[0]?.lng || 103.2185;
    return FleetService.generateMultiMarkerMapHtml(
      riders,
      shops,
      centerLat,
      centerLng,
      null,
      mapTab
    );
  }, [riders, shops, mapTab]);

  const handleOpenSetLocation = (item: FleetRider | FleetShop, type: 'rider' | 'shop') => {
    if (!canManageAdmins) {
      showAlert('จำกัดสิทธิ์เฉพาะ Super Admin', 'การปรับแก้ไขพิกัดกองยานพาหนะและร้านค้าสงวนสิทธิ์เฉพาะ Super Admin เท่านั้น');
      return;
    }
    setTargetItem(item);
    setTargetType(type);
    setCustomLat(item.lat.toString());
    setCustomLng(item.lng.toString());
    setCustomLocName('location_name' in item ? item.location_name : item.address);
    setShowSetLocModal(true);
  };

  const handleSaveLocation = async () => {
    if (!canManageAdmins) {
      showAlert('จำกัดสิทธิ์เฉพาะ Super Admin', 'ไม่มีสิทธิ์แก้ไขพิกัด');
      return;
    }
    if (!targetItem) return;
    const latNum = parseFloat(customLat);
    const lngNum = parseFloat(customLng);
    if (isNaN(latNum) || isNaN(lngNum)) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุพิกัด Latitude และ Longitude เป็นตัวเลข');
      return;
    }

    setSavingLoc(true);
    try {
      if (targetType === 'rider') {
        await FleetService.updateRiderLocation(targetItem.id, latNum, lngNum, customLocName.trim());
      } else {
        await FleetService.updateShopLocation(targetItem.id, latNum, lngNum, customLocName.trim());
      }

      // Reload fleet
      const [newRiders, newShops] = await Promise.all([
        FleetService.getOnlineRiders(),
        FleetService.getPartnerShops(),
      ]);
      setRiders(newRiders);
      setShops(newShops);

      // Keep selected references up to date
      if (targetType === 'rider') {
        const updatedR = newRiders.find((r) => r.id === targetItem.id);
        if (updatedR) setSelectedRider(updatedR);
      } else {
        const updatedS = newShops.find((s) => s.id === targetItem.id);
        if (updatedS) setSelectedShop(updatedS);
      }

      setShowSetLocModal(false);
      showAlert('กำหนดจุดสำเร็จ 📍', `อัปเดตตำแหน่งพิกัดของ ${targetItem.name} เรียบร้อยแล้ว`);
    } catch (e: any) {
      showAlert('เกิดข้อผิดพลาด', e.message || 'ไม่สามารถบันทึกตำแหน่งได้');
    } finally {
      setSavingLoc(false);
    }
  };

  const handleQuickPreset = (lat: number, lng: number, nameLabel: string) => {
    setCustomLat(lat.toFixed(4));
    setCustomLng(lng.toFixed(4));
    setCustomLocName(nameLabel);
  };

  const handleStepAdjust = (latDelta: number, lngDelta: number) => {
    const curLat = parseFloat(customLat) || riders[0]?.lat || 16.9688;
    const curLng = parseFloat(customLng) || riders[0]?.lng || 103.2185;
    setCustomLat((curLat + latDelta).toFixed(4));
    setCustomLng((curLng + lngDelta).toFixed(4));
  };

  const livePlatformSettings = PlatformSettingsService.getSettingsSync();
  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const totalVerifyPending =
    (canVerify
      ? pendingMerchantsCount +
        pendingRidersCount +
        pendingMerchantEditsCount +
        pendingRiderEditsCount +
        stats.unpaid_slips
      : 0) + (canWithdraw ? pendingWithdrawalSummary.count : 0);

  const adminHubTiles: Array<{
    id: string;
    label: string;
    icon: TabIconName;
    iconColor: string;
    tileBg: string;
    badgeText?: string;
    badgeColor?: string;
    onPress: () => void;
  }> = [
    ...(isSuperAdmin
      ? [
          {
            id: 'shareholders-report',
            label: 'รายงานผู้ถือหุ้น',
            icon: 'shareholders' as TabIconName,
            iconColor: '#B45309',
            tileBg: '#FEF9C3',
            onPress: () => router.push('/(admin)/investors-manage' as any),
          },
        ]
      : []),
    ...(canVerify || canWithdraw
      ? [
          {
            id: 'verify',
            label: canWithdraw ? 'ตรวจ & โอนเงิน' : 'ตรวจอนุมัติ',
            icon: 'verifyPayout' as TabIconName,
            iconColor: '#047857',
            tileBg: '#DCFCE7',
            badgeText: totalVerifyPending > 0 ? String(totalVerifyPending) : undefined,
            badgeColor: MERCHANT_COLORS.red,
            onPress: () => router.push('/(admin)/verify' as any),
          },
        ]
      : []),
    ...(canLedger
      ? [
          {
            id: 'ledger',
            label: 'บัญชี & ภาษี',
            icon: 'ledgerTax' as TabIconName,
            iconColor: '#1D4ED8',
            tileBg: '#DBEAFE',
            onPress: () => router.push('/(admin)/ledger' as any),
          },
        ]
      : []),
    ...(canComplaints
      ? [
          {
            id: 'complaints',
            label: 'เรื่องร้องเรียน',
            icon: 'complaint' as TabIconName,
            iconColor: '#B91C1C',
            tileBg: '#FEE2E2',
            badgeText: openComplaintsCount > 0 ? String(openComplaintsCount) : undefined,
            badgeColor: MERCHANT_COLORS.red,
            onPress: () => router.push('/(admin)/complaints' as any),
          },
        ]
      : []),
    ...(canLedger || canComplaints
      ? [
          {
            id: 'fleet-map',
            label: 'แผนที่ฟลีทสด',
            icon: 'fleetMap' as TabIconName,
            iconColor: '#0F766E',
            tileBg: '#CCFBF1',
            badgeText: onlineRidersCount > 0 ? `${onlineRidersCount} คัน` : undefined,
            badgeColor: MERCHANT_COLORS.emerald,
            onPress: () => {
              setMapTab('all');
              setShowMapModal(true);
            },
          },
        ]
      : []),
    ...(canLedger
      ? [
          {
            id: 'shop-breakdown',
            label: 'ยอดขายรายร้าน',
            icon: 'shopSales' as TabIconName,
            iconColor: '#B45309',
            tileBg: '#FEF3C7',
            onPress: () => setShowBreakdownModal(true),
          },
          {
            id: 'monthly-analytics',
            label: 'วิเคราะห์รายเดือน',
            icon: 'analytics' as TabIconName,
            iconColor: '#4338CA',
            tileBg: '#E0E7FF',
            onPress: () => setShowMonthlyModal(true),
          },
        ]
      : []),
    ...(canManageAdmins
      ? [
          {
            id: 'admins',
            label: 'ทีมแอดมิน & โซน',
            icon: 'adminTeam' as TabIconName,
            iconColor: MERCHANT_COLORS.navy,
            tileBg: '#FEF9C3',
            onPress: () => router.push('/(admin)/admins' as any),
          },
          {
            id: 'zone-unlock',
            label: 'ปลดล็อกพื้นที่',
            icon: 'zoneUnlock' as TabIconName,
            iconColor: '#1E40AF',
            tileBg: '#DBEAFE',
            onPress: () => setShowZoneUnlockModal(true),
          },
          {
            id: 'gp-settings',
            label: 'ตั้งค่า GP/ค่าระบบ',
            icon: 'feePercent' as TabIconName,
            iconColor: '#BE123C',
            tileBg: '#FEE2E2',
            onPress: () => setShowFeeSettingsModal(true),
          },
        ]
      : []),
    ...(canLedger
      ? [
          {
            id: 'compliance',
            label: 'หลักฐานหน่วยงานรัฐ',
            icon: 'govCompliance' as TabIconName,
            iconColor: '#065F46',
            tileBg: '#DCFCE7',
            onPress: () => router.push('/(admin)/compliance' as any),
          },
        ]
      : []),
    {
      id: 'notifications',
      label: 'กล่องแจ้งเตือน',
      icon: 'inboxBell' as TabIconName,
      iconColor: MERCHANT_COLORS.navy,
      tileBg: '#FEF3C7',
      badgeText: unreadNotifsCount > 0 ? String(unreadNotifsCount) : undefined,
      badgeColor: MERCHANT_COLORS.amber,
      onPress: () => setNotifModalVisible(true),
    },
  ];

  const activeZonePillLabel = isSuperAdmin
    ? zoneFilter.mode === 'all'
      ? 'ทุกโซนที่เปิดให้บริการ'
      : zoneFilter.label
    : formatAdminAreaScope(adminAccess?.area_scope);

  if (isInvestorOnly) return null;

  return (
    <SafeAreaView edges={['top']} style={[styles.safeContainer, styles.hubSafeContainer]}>
      {/* Clean Executive Top Bar (Exact Match to DUMRI Merchant Store Hub) */}
      <View style={styles.hubTopHeader}>
        <View style={styles.hubTopHeaderLeft}>
          <Text style={styles.hubAdminTitle} numberOfLines={1}>
            {adminAccess?.full_name || 'Super Admin'}
          </Text>
          <TouchableOpacity
            style={styles.hubZonePill}
            onPress={() => {
              if (isSuperAdmin) setShowZoneUnlockModal(true);
            }}
            activeOpacity={isSuperAdmin ? 0.78 : 1}
          >
            <View style={styles.hubZoneDot} />
            <Text style={styles.hubZonePillText} numberOfLines={1}>
              {activeZonePillLabel}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.hubHeaderActions}>
          <TouchableOpacity
            style={styles.hubCircleBtn}
            onPress={() => setNotifModalVisible(true)}
            activeOpacity={0.75}
            accessibilityLabel="กล่องแจ้งเตือนแอดมิน"
          >
            <TabIcon name="bell" size={18} color={MERCHANT_COLORS.navy} />
            {unreadNotifsCount > 0 && (
              <View style={styles.hubCircleBadge}>
                <Text style={styles.hubCircleBadgeText}>
                  {unreadNotifsCount > 99 ? '99+' : unreadNotifsCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.hubCircleBtn}
            onPress={() => {
              setRefreshing(true);
              loadDashboard();
            }}
            activeOpacity={0.75}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={17} color={MERCHANT_COLORS.navy} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.hubCircleBtn}
            onPress={() => router.push('/(admin)/settings' as any)}
            activeOpacity={0.75}
            accessibilityLabel="การตั้งค่าระบบแอดมิน"
          >
            <TabIcon name="settings" size={19} color={MERCHANT_COLORS.navy} />
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลจริงจากระบบ...</Text>
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          style={styles.hubScroll}
          contentContainerStyle={styles.hubScrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadDashboard();
              }}
              tintColor={MERCHANT_COLORS.goldDark}
            />
          }
        >
          {/* Compact Zone Filter Dropdown for Super Admin */}
          {isSuperAdmin && (
            <SuperAdminZoneFilterBar
              visible={true}
              compact={true}
              filter={zoneFilter}
              onChange={setZoneFilter}
            />
          )}

          {/* DUMRI Navy & Gold Executive Hero Card — Morning 3 Key Numbers (Rule #38) */}
          <View style={styles.hubHeroCard}>
            <View style={styles.hubHeroBadgeRow}>
              <View style={styles.hubHeroGoldPill}>
                <Text style={styles.hubHeroGoldPillText}>
                  {isSuperAdmin
                    ? 'DUMRI SUPER ADMIN'
                    : adminAccess
                    ? getAdminSubRoleLabel(adminAccess.sub_role)
                    : 'DUMRI ADMIN'}
                </Text>
              </View>
              <Text style={styles.hubHeroMetaText}>
                GP {livePlatformSettings.gp_tier_1_percent}% • ค่าระบบ ฿
                {livePlatformSettings.customer_fee_amount} • ข้อมูลจริง 100%
              </Text>
            </View>

            {/* 3 Morning Numbers: (1) ยอดเข้าใช้งาน (2) ยอดจบงาน (3) ตัวเลขจำนวนเงิน */}
            <View style={styles.hubMorningRow}>
              <TouchableOpacity
                style={styles.hubMorningCol}
                onPress={() => {
                  setMapTab('all');
                  setShowMapModal(true);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.hubMorningLabel}>ยอดเข้าใช้งาน</Text>
                <Text style={styles.hubMorningVal}>
                  {shops.length} <Text style={styles.hubMorningUnit}>ร้าน</Text> •{' '}
                  {onlineRidersCount} <Text style={styles.hubMorningUnit}>ไรเดอร์</Text>
                </Text>
                <Text style={styles.hubMorningHint}>เปิดแผนที่ฟลีทสด ›</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.hubMorningCol}
                onPress={() => canLedger && setShowBreakdownModal(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.hubMorningLabel}>ยอดจบงานวันนี้</Text>
                <Text style={styles.hubMorningVal}>
                  {stats.today_orders} <Text style={styles.hubMorningUnit}>ออเดอร์</Text>
                </Text>
                <Text style={styles.hubMorningHint}>
                  เดือนนี้ {stats.month_orders} รายการ
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.hubMorningCol, { alignItems: 'flex-end' }]}
                onPress={() => {
                  if (!canLedger) return;
                  setRevenueModalPeriod('today');
                  setShowRevenueDetailModal(true);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.hubMorningLabel}>รายได้แพลตฟอร์มวันนี้</Text>
                <Text style={[styles.hubMorningVal, { color: MERCHANT_COLORS.gold }]}>
                  ฿
                  {Number(todayRevenueReport.totalPlatformRevenue).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </Text>
                <Text style={styles.hubMorningHint}>
                  หมุนเวียน ฿{Number(stats.today_gmv).toLocaleString()}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.hubHeroBottomBar}
              onPress={() => router.push('/(admin)/verify' as any)}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                <TabIcon name="shield" size={14} color={MERCHANT_COLORS.gold} />
                <Text style={styles.hubHeroBottomText} numberOfLines={1}>
                  สถานะระบบปกติ • {activeZonePillLabel}
                </Text>
              </View>
              <Text style={styles.hubHeroBottomAction}>
                งานรอตรวจ {totalVerifyPending} รายการ ›
              </Text>
            </TouchableOpacity>
          </View>

          {/* Clean 4×3 12-Icon Executive Control Grid (Option A — Exact Match to Merchant Hub) */}
          <View style={styles.hubGridCard}>
            <View style={styles.hubGridWrap}>
              {adminHubTiles.map((tile) => (
                <TouchableOpacity
                  key={tile.id}
                  style={styles.hubGridItem}
                  onPress={tile.onPress}
                  activeOpacity={0.75}
                >
                  <View style={[styles.hubTileBox, { backgroundColor: tile.tileBg }]}>
                    <TabIcon name={tile.icon} size={22} color={tile.iconColor} />
                    {tile.badgeText ? (
                      <View
                        style={[
                          styles.hubTileBadge,
                          { backgroundColor: tile.badgeColor || MERCHANT_COLORS.red },
                        ]}
                      >
                        <Text style={styles.hubTileBadgeText}>{tile.badgeText}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.hubTileLabel} numberOfLines={2}>
                    {tile.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Clean 1-Row Governance & Regulatory Evidence Footer Strip */}
          <TouchableOpacity
            style={styles.hubFooterStrip}
            onPress={() =>
              canLedger
                ? router.push('/(admin)/compliance' as any)
                : router.push('/(admin)/settings' as any)
            }
            activeOpacity={0.8}
          >
            <View style={styles.hubFooterLogoD}>
              <Text style={styles.hubFooterLogoDText}>D</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.hubFooterTitle}>
                ธรรมาภิบาล &amp; หลักฐานหน่วยงานรัฐ DUMRI
              </Text>
              <Text style={styles.hubFooterSub}>
                แยกเงินผ่านมือร้านค้า/ไรเดอร์ 100% • ส่งออกงบสรรพากร &amp; สัญญาตัวแทน • ข้อมูลจริงไร้การจำลอง
              </Text>
            </View>
            <Text style={styles.hubFooterChevron}>›</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {/* 1. Google Maps & Fleet Modal */}
      <Modal
        visible={showMapModal}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setShowMapModal(false)}
      >
        <SafeAreaView edges={['top', 'bottom']} style={styles.modalSafeContainer}>
          {/* Modal Header */}
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.modalTitle}>🗺️ แผนที่พิกัดเรียลไทม์</Text>
                <View style={styles.liveBadgeOnline}>
                  <Text style={styles.liveBadgeOnlineText}>LIVE GPS</Text>
                </View>
              </View>
              <Text style={styles.modalSubtitle}>
                ระบบติดตามและกำหนดจุดพิกัดตำแหน่งของไรเดอร์และร้านค้าในระบบ Dumri
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowMapModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Map Tabs (All / Riders / Shops) */}
          <View style={styles.tabContainer}>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'riders' && styles.tabBtnActive]}
              onPress={() => handleTabChange('riders')}
            >
              <Text style={[styles.tabText, mapTab === 'riders' && styles.tabTextActive]}>
                🛵 ไรเดอร์ ({onlineRidersCount}/{riders.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'shops' && styles.tabBtnActive]}
              onPress={() => handleTabChange('shops')}
            >
              <Text style={[styles.tabText, mapTab === 'shops' && styles.tabTextActive]}>
                🏪 ร้านค้า ({shops.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'all' && styles.tabBtnActive]}
              onPress={() => handleTabChange('all')}
            >
              <Text style={[styles.tabText, mapTab === 'all' && styles.tabTextActive]}>
                🌐 ทั้งหมด ({riders.length + shops.length})
              </Text>
            </TouchableOpacity>
          </View>

          {/* Map View Mode Switcher (Multi-marker vs Single Google Maps) */}
          <View style={styles.viewModeRow}>
            <TouchableOpacity
              style={[styles.viewModeBtn, mapViewMode === 'multi' && styles.viewModeBtnActive]}
              onPress={() => {
                setMapViewMode('multi');
                handleTabChange(mapTab);
              }}
            >
              <Text style={[styles.viewModeText, mapViewMode === 'multi' && styles.viewModeTextActive]}>
                {mapTab === 'riders'
                  ? `🛵 แผนที่ Google สดเฉพาะไรเดอร์ (${onlineRidersCount}/${riders.length} คันออนไลน์)`
                  : mapTab === 'shops'
                  ? `🏪 แผนที่ Google สดเฉพาะร้านค้า (${shops.length} ร้านพาร์ทเนอร์)`
                  : `🌐 แผนที่ Google สดรวมทุกคน (${riders.length + shops.length} จุดออนไลน์)`}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.viewModeBtn, mapViewMode === 'single' && styles.viewModeBtnActive]}
              onPress={() => setMapViewMode('single')}
            >
              <Text style={[styles.viewModeText, mapViewMode === 'single' && styles.viewModeTextActive]}>
                🛰️ Google Maps ดาวเทียมเจาะจง
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView ref={modalScrollRef} style={styles.modalBody} contentContainerStyle={{ paddingBottom: 60 }}>
            {/* Live Interactive Map Box */}
            <View style={styles.mapFrameCard}>
              <View style={styles.mapFrameHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
                  <Text style={styles.mapPinIcon}>{focusTarget ? '🎯' : mapViewMode === 'multi' ? '🌐' : '📍'}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.mapTargetTitle} numberOfLines={1}>
                      {focusTarget
                        ? `📍 กำลังชี้พิกัด: ${activeTitle}`
                        : mapViewMode === 'multi'
                        ? mapTab === 'riders'
                          ? `🛵 แผนที่พิกัดสดเฉพาะไรเดอร์ (${onlineRidersCount}/${riders.length} คัน)`
                          : mapTab === 'shops'
                          ? `🏪 แผนที่พิกัดสดเฉพาะร้านค้า (${shops.length} ร้านค้า)`
                          : `🌐 แผนที่พิกัดสดรวมทุกคน (${riders.length + shops.length} จุด)`
                        : activeTitle}
                    </Text>
                    <Text style={styles.mapCoordsText}>
                      {focusTarget
                        ? `พิกัด GPS: ${activeLat.toFixed(4)}, ${activeLng.toFixed(4)} (ซูมเจาะจงระดับ 16)`
                        : mapViewMode === 'multi'
                        ? mapTab === 'riders'
                          ? `แสดงเฉพาะตำแหน่งไรเดอร์ ${onlineRidersCount} คันที่ออนไลน์อยู่บน Google Maps`
                          : mapTab === 'shops'
                          ? `แสดงเฉพาะตำแหน่งร้านค้าพาร์ทเนอร์ ${shops.length} ร้านบน Google Maps`
                          : `ออนไลน์ในแมพจริงบน Google พร้อมเรดาร์สัญญาณสด (กด "ชี้พิกัด" เพื่อซูมเจาะจง)`
                        : `พิกัด GPS: ${activeLat.toFixed(4)}, ${activeLng.toFixed(4)}`}
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {focusTarget && (
                    <TouchableOpacity
                      style={styles.resetFocusBtn}
                      onPress={() => {
                        setFocusTarget(null);
                        if (Platform.OS === 'web' && typeof window !== 'undefined') {
                          const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
                          iframe?.contentWindow?.postMessage({ type: 'FIT_ALL_BOUNDS' }, '*');
                        }
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.resetFocusText}>🌐 รวมทุกคน</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.openExternalMapBtn}
                    onPress={() =>
                      FleetService.openInGoogleMaps(
                        focusTarget ? activeLat : (mapViewMode === 'multi' ? (riders[0]?.lat || 16.9688) : activeLat),
                        focusTarget ? activeLng : (mapViewMode === 'multi' ? (riders[0]?.lng || 103.2185) : activeLng),
                        focusTarget ? activeTitle : (mapViewMode === 'multi' ? 'Dumri Live Fleet Center' : activeTitle)
                      )
                    }
                    activeOpacity={0.8}
                  >
                    <Text style={styles.openExternalMapText}>เปิด Google Maps ↗</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Embedded Web Map or Native WebView */}
              {mapViewMode === 'multi' ? (
                <DumriMapWebView
                  title="All Fleet Markers Map"
                  html={multiMarkerHtml}
                  style={{ width: '100%', height: 340, borderRadius: 12, overflow: 'hidden' }}
                />
              ) : (
                <DumriMapWebView
                  title="Google Maps Fleet View"
                  uri={`https://maps.google.com/maps?q=${activeLat},${activeLng}&z=16&output=embed`}
                  style={{ width: '100%', height: 340, borderRadius: 12, overflow: 'hidden' }}
                />
              )}
            </View>

            {/* List Section: Riders */}
            {(mapTab === 'riders' || mapTab === 'all') && (
              <View style={styles.fleetListSection}>
                <View style={styles.listSectionHeader}>
                  <Text style={styles.listSectionTitle}>🛵 รายชื่อไรเดอร์ในระบบ ({onlineRidersCount}/{riders.length} ออนไลน์)</Text>
                  <Text style={styles.listSectionHint}>คลิกเลือกเพื่อดูพิกัดสด หรือกดส่งข้อความ</Text>
                </View>

                {riders.map((r) => {
                  const isSelected = selectedRider?.id === r.id;
                  const isOffline = r.status === 'offline';
                  const isFocused = focusTarget?.type === 'rider' && focusTarget.id === r.id;
                  return (
                    <View
                      key={`rider-${r.id}`}
                      style={[
                        styles.itemCard,
                        (isFocused || isSelected) && styles.itemCardSelected,
                        isOffline && { borderColor: '#E2E8F0', opacity: 0.8 },
                      ]}
                    >
                      <View style={styles.itemHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <View style={[styles.riderAvatarBadge, isOffline && { backgroundColor: '#F1F5F9' }]}>
                            <Text style={styles.riderAvatarText}>🛵</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.itemTitle, isOffline && { color: '#475569' }]}>{r.name}</Text>
                            <Text style={styles.itemMeta}>
                              ทะเบียน: {r.plate} •{' '}
                              <Text
                                style={{ color: '#2563EB', textDecorationLine: 'underline' }}
                                onPress={() => callPhoneNumber(r.phone, `ไรเดอร์ ${r.name}`)}
                              >
                                โทร: {r.phone}
                              </Text>
                            </Text>
                          </View>
                        </View>
                        <View
                          style={[
                            styles.statusPill,
                            r.status === 'available'
                              ? styles.statusPillGreen
                              : isOffline
                              ? styles.statusPillRed
                              : styles.statusPillYellow,
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusPillText,
                              r.status === 'available'
                                ? styles.statusPillTextGreen
                                : isOffline
                                ? styles.statusPillTextRed
                                : styles.statusPillTextYellow,
                            ]}
                          >
                            {r.status_text}
                          </Text>
                        </View>
                      </View>

                      {/* Location & telemetry */}
                      <View style={styles.itemTelemetryRow}>
                        <Text style={styles.itemTelemetryText}>
                          📍 {r.location_name}
                        </Text>
                        <View style={styles.telemetryBadges}>
                          <Text style={styles.telemetryTag}>🔋 {r.battery}%</Text>
                          <Text style={styles.telemetryTag}>⚡ {r.speed_kmh} กม./ชม.</Text>
                        </View>
                      </View>

                      <View style={styles.itemDivider} />

                      {/* Action buttons */}
                      <View style={styles.itemActionRow}>
                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnSetLoc]}
                          onPress={() => handleOpenSetLocation(r, 'rider')}
                        >
                          <Text style={styles.actionBtnTextSetLoc}>📍 กำหนดจุด</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.actionBtn,
                            styles.actionBtnMap,
                            isFocused && styles.actionBtnActive,
                          ]}
                          onPress={() => handleFocusRider(r)}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.actionBtnText, isFocused && styles.actionBtnTextActive]}>
                            {isFocused ? '📍 ชี้อยู่' : '🗺️ ชี้พิกัด'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnExternal]}
                          onPress={() =>
                            FleetService.openInGoogleMaps(
                              r.lat,
                              r.lng,
                              `Dumri Rider: ${r.name}`
                            )
                          }
                        >
                          <Text style={styles.actionBtnText}>↗ Maps</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnMessage]}
                          onPress={() => handleOpenMessageModal(r)}
                        >
                          <Text style={styles.actionBtnTextMessage}>💬 ส่งข้อความ</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            {/* List Section: Partner Shops */}
            {(mapTab === 'shops' || mapTab === 'all') && (
              <View style={styles.fleetListSection}>
                <View style={styles.listSectionHeader}>
                  <Text style={styles.listSectionTitle}>🏪 ร้านค้าพาร์ทเนอร์ในระบบ ({shops.length} ร้าน)</Text>
                  <Text style={styles.listSectionHint}>คลิกเลือกเพื่อดูพิกัดร้านบนแผนที่</Text>
                </View>

                {shops.map((s) => {
                  const isSelected = selectedShop?.id === s.id;
                  const isFocused = focusTarget?.type === 'shop' && focusTarget.id === s.id;
                  return (
                    <View
                      key={`shop-${s.id}`}
                      style={[styles.itemCard, (isFocused || isSelected) && styles.itemCardSelected]}
                    >
                      <View style={styles.itemHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <View style={styles.shopAvatarBadge}>
                            <Text style={styles.riderAvatarText}>🏪</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.itemTitle}>{s.name}</Text>
                            <Text style={styles.itemMeta}>
                              หมวดหมู่: {s.category} • <Text style={{ color: '#B45309' }}>★</Text> {s.rating}
                            </Text>
                          </View>
                        </View>
                        <View style={[styles.statusPill, styles.statusPillGreen]}>
                          <Text style={[styles.statusPillText, styles.statusPillTextGreen]}>
                            เปิดให้บริการ
                          </Text>
                        </View>
                      </View>

                      <View style={styles.itemTelemetryRow}>
                        <Text style={styles.itemTelemetryText}>📍 {s.address}</Text>
                        <View style={styles.telemetryBadges}>
                          <Text style={styles.telemetryTag}>
                            📦 ออเดอร์กำลังทำ {s.active_orders}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.itemDivider} />

                      <View style={styles.itemActionRow}>
                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnSetLoc]}
                          onPress={() => handleOpenSetLocation(s, 'shop')}
                        >
                          <Text style={styles.actionBtnTextSetLoc}>📍 กำหนดจุด</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.actionBtn,
                            styles.actionBtnMap,
                            isFocused && styles.actionBtnActive,
                          ]}
                          onPress={() => handleFocusShop(s)}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.actionBtnText, isFocused && styles.actionBtnTextActive]}>
                            {isFocused ? '📍 ชี้อยู่' : '🗺️ ชี้พิกัด'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnExternal]}
                          onPress={() =>
                            FleetService.openInGoogleMaps(s.lat, s.lng, `ร้าน: ${s.name}`)
                          }
                        >
                          <Text style={styles.actionBtnText}>↗ Maps</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnCall]}
                          onPress={() => Linking.openURL(`tel:${s.phone}`)}
                        >
                          <Text style={styles.actionBtnTextCall}>📞 โทร</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* 2. Dispatch Messenger Modal */}
      <Modal
        visible={showMessageModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowMessageModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.dispatchModalContent}>
            <View style={styles.dispatchModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.dispatchModalTitle}>💬 ส่งข้อความหาไรเดอร์ (Dispatch)</Text>
                <Text style={styles.dispatchModalSub}>
                  ส่งข้อความด่วนจากศูนย์ควบคุมถึงไรเดอร์โดยตรงแบบเรียลไทม์
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowMessageModal(false)}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Target Rider Card */}
            {selectedRider && (
              <View style={styles.targetRiderCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={styles.riderAvatarBadge}>
                    <Text style={{ fontSize: 22 }}>🛵</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.targetRiderName}>{selectedRider.name}</Text>
                    <Text style={styles.targetRiderMeta}>
                      ทะเบียน: {selectedRider.plate} • โทร: {selectedRider.phone}
                    </Text>
                    <Text style={styles.targetRiderLocation}>
                      📍 {selectedRider.location_name} ({selectedRider.status_text})
                    </Text>
                  </View>
                </View>
              </View>
            )}

            {/* Quick Template Chips */}
            <Text style={styles.quickChipTitle}>⚡ ข้อความด่วนสำเร็จรูป (คลิกเพื่อเลือก):</Text>
            <View style={styles.chipRow}>
              {[
                '🚀 มีออเดอร์หนาแน่นในโซนคุณ กรุณาสแตนด์บายรับงาน',
                '📍 ลูกค้าสอบถามตำแหน่งจัดส่ง กำลังรอนำส่งอาหารครับ',
                '⚠️ สภาพอากาศมีฝนตก โปรดขับขี่ด้วยความระมัดระวัง',
                '🏪 ร้านค้าเตรียมอาหารพร้อมแล้ว สามารถเข้ารับได้ทันที',
                '🎉 ทำรอบได้ตามเป้าหมายโบนัสแล้ว ยอดเยี่ยมมากครับ!',
              ].map((tmpl, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={styles.quickChip}
                  onPress={() => setMessageText(tmpl)}
                >
                  <Text style={styles.quickChipText}>{tmpl}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Custom Input */}
            <Text style={styles.inputLabel}>ข้อความที่ต้องการส่ง:</Text>
            <TextInput
              style={styles.messageTextInput}
              placeholder="พิมพ์ข้อความวิทยุสื่อสารส่งหาไรเดอร์..."
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={3}
              value={messageText}
              onChangeText={setMessageText}
            />

            {/* Send Button */}
            <TouchableOpacity
              style={[
                styles.sendDispatchBtn,
                (!messageText.trim() || sendingMessage) && styles.sendDispatchBtnDisabled,
              ]}
              onPress={handleSendMessage}
              disabled={!messageText.trim() || sendingMessage}
            >
              {sendingMessage ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <Text style={styles.sendDispatchText}>🚀 ส่งข้อความวิทยุสื่อสารทันที</Text>
              )}
            </TouchableOpacity>

            {/* History of messages sent to this rider */}
            <Text style={styles.historyTitle}>ประวัติข้อความที่ส่ง ({riderMessages.length}):</Text>
            <ScrollView style={styles.historyList} nestedScrollEnabled>
              {riderMessages.length === 0 ? (
                <Text style={styles.emptyHistoryText}>ยังไม่มีประวัติการส่งข้อความถึงไรเดอร์คนนี้</Text>
              ) : (
                riderMessages.map((m) => (
                  <View key={m.id} style={styles.historyItem}>
                    <View style={styles.historyHeader}>
                      <Text style={styles.historySender}>{m.sender}</Text>
                      <Text style={styles.historyTime}>
                        {new Date(m.created_at).toLocaleTimeString('th-TH', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })} น.
                      </Text>
                    </View>
                    <Text style={styles.historyText}>{m.message}</Text>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* 3. Set Location Modal */}
      <Modal
        visible={showSetLocModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowSetLocModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.setLocModalContent}>
            <View style={styles.dispatchModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.dispatchModalTitle}>📍 กำหนดจุดพิกัดตำแหน่ง</Text>
                <Text style={styles.dispatchModalSub}>
                  ระบุหรือปรับย้ายพิกัด GPS ของ{targetType === 'rider' ? 'ไรเดอร์' : 'ร้านค้า'} บนแผนที่
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowSetLocModal(false)}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {targetItem && (
              <View style={styles.targetRiderCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={styles.riderAvatarBadge}>
                    <Text style={{ fontSize: 20 }}>{targetType === 'rider' ? '🛵' : '🏪'}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.targetRiderName}>{targetItem.name}</Text>
                    <Text style={styles.targetRiderLocation}>
                      พิกัดเดิม: {targetItem.lat.toFixed(4)}, {targetItem.lng.toFixed(4)}
                    </Text>
                  </View>
                </View>
              </View>
            )}

            <ScrollView style={{ maxHeight: 380 }} nestedScrollEnabled>
              {/* Quick Presets (Real Launch Zones: Si That & Tha Khantho) */}
              <Text style={styles.quickChipTitle}>⚡ เลือกจุดศูนย์กลางโซนให้บริการจริง:</Text>
              <View style={styles.chipRow}>
                {[
                  { label: '📍 อ.ศรีธาตุ (จ.อุดรธานี)', lat: 16.9688, lng: 103.2185, name: 'อ.ศรีธาตุ จ.อุดรธานี' },
                  { label: '📍 อ.ท่าคันโท (จ.กาฬสินธุ์)', lat: 16.9480, lng: 103.2490, name: 'อ.ท่าคันโท จ.กาฬสินธุ์' },
                ].map((preset, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.presetChip}
                    onPress={() => handleQuickPreset(preset.lat, preset.lng, preset.name)}
                  >
                    <Text style={styles.presetChipText}>{preset.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Step Adjusters */}
              <Text style={styles.quickChipTitle}>🎯 ปรับเลื่อนพิกัดละเอียด (Step Adjust ±0.003):</Text>
              <View style={styles.stepGrid}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(0.003, 0)}
                >
                  <Text style={styles.stepBtnText}>⬆ เหนือ (+0.003)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(-0.003, 0)}
                >
                  <Text style={styles.stepBtnText}>⬇ ใต้ (-0.003)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(0, -0.003)}
                >
                  <Text style={styles.stepBtnText}>⬅ ตก (-0.003)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(0, 0.003)}
                >
                  <Text style={styles.stepBtnText}>➡ ออก (+0.003)</Text>
                </TouchableOpacity>
              </View>

              {/* Inputs */}
              <View style={styles.inputsRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Latitude (ละติจูด):</Text>
                  <TextInput
                    style={styles.coordTextInput}
                    value={customLat}
                    onChangeText={setCustomLat}
                    keyboardType="numeric"
                    placeholder="16.9688"
                    placeholderTextColor="#94A3B8"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Longitude (ลองจิจูด):</Text>
                  <TextInput
                    style={styles.coordTextInput}
                    value={customLng}
                    onChangeText={setCustomLng}
                    keyboardType="numeric"
                    placeholder="103.2185"
                    placeholderTextColor="#94A3B8"
                  />
                </View>
              </View>

              <Text style={styles.inputLabel}>ชื่อสถานที่ / คำอธิบายจุดประจำการ:</Text>
              <TextInput
                style={styles.coordTextInput}
                value={customLocName}
                onChangeText={setCustomLocName}
                placeholder="เช่น ตลาดสด อ.ศรีธาตุ หรือ อ.ท่าคันโท"
                placeholderTextColor="#94A3B8"
              />
            </ScrollView>

            {/* Save Button */}
            <TouchableOpacity
              style={[styles.saveLocBtn, savingLoc && { opacity: 0.6 }]}
              onPress={handleSaveLocation}
              disabled={savingLoc}
            >
              {savingLoc ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <Text style={styles.saveLocBtnText}>💾 บันทึกกำหนดจุดพิกัดนี้</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 4. Merchant Orders & GP Breakdown Modal */}
      <Modal
        visible={showBreakdownModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowBreakdownModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.breakdownModalContent}>
            {/* Modal Header */}
            <View style={styles.breakdownHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 22 }}>📊</Text>
                  <Text style={styles.breakdownTitle}>ยอดขาย & ค่า GP แยกรายร้านค้า</Text>
                </View>
                <Text style={styles.breakdownSub}>
                  สรุปคำสั่งซื้อ ส่วนแบ่ง GP ตามอัตราจริง และรายได้ระบบของแต่ละร้านประจำวันนี้
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowBreakdownModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Platform KPI Banner */}
            <View style={styles.breakdownKpiBanner}>
              <View style={styles.breakdownKpiItem}>
                <Text style={styles.breakdownKpiLabel}>🏪 ร้านค้าที่มีออเดอร์</Text>
                <Text style={styles.breakdownKpiVal}>{breakdownTotals.total_shops} ร้าน</Text>
              </View>
              <View style={styles.breakdownKpiDivider} />
              <View style={styles.breakdownKpiItem}>
                <Text style={styles.breakdownKpiLabel}>📦 ออเดอร์ทั้งหมด</Text>
                <Text style={styles.breakdownKpiVal}>{breakdownTotals.total_orders} รายการ</Text>
              </View>
              <View style={styles.breakdownKpiDivider} />
              <View style={styles.breakdownKpiItem}>
                <Text style={styles.breakdownKpiLabel}>💰 ยอดขายรวม (GMV)</Text>
                <Text style={styles.breakdownKpiVal}>฿{breakdownTotals.total_gmv.toLocaleString()}</Text>
              </View>
              <View style={styles.breakdownKpiDivider} />
              <View style={styles.breakdownKpiItem}>
                <Text style={[styles.breakdownKpiLabel, { color: '#15803D' }]}>🏷️ รายได้ GP + ค่าระบบ</Text>
                <Text style={[styles.breakdownKpiVal, { color: '#15803D' }]}>
                  ฿{(breakdownTotals.total_gp + todayRevenueReport.totalSystemFee).toFixed(2)}
                </Text>
              </View>
            </View>

            {/* Net Payout Callout */}
            <View style={styles.netPayoutCallout}>
              <Text style={styles.netPayoutCalloutText}>
                💵 ยอดที่ต้องโอนให้ร้านค้าสุทธิ (หลังหัก GP & ค่าระบบตามจริง): <Text style={{ color: '#15803D', fontWeight: '900' }}>฿{breakdownTotals.total_payout.toFixed(2)} บาท</Text> • โอนตามยอดที่ร้านค้าแจ้งถอนเข้ามา (ไม่ใช้รอบโอน)
              </Text>
            </View>

            {/* Search & Sort Filters */}
            <View style={styles.breakdownControlsRow}>
              <View style={styles.breakdownSearchBox}>
                <Text style={{ fontSize: 13, marginRight: 6 }}>🔍</Text>
                <TextInput
                  style={styles.breakdownSearchInput}
                  placeholder="ค้นหาชื่อร้านค้า หรือเลขออเดอร์..."
                  placeholderTextColor="#94A3B8"
                  value={breakdownSearch}
                  onChangeText={setBreakdownSearch}
                />
                {breakdownSearch ? (
                  <TouchableOpacity onPress={() => setBreakdownSearch('')}>
                    <Text style={{ color: '#475569', fontSize: 14 }}>✕</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <View style={styles.breakdownFilterTabs}>
                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'all' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('all')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'all' && styles.filterChipTextActive]}>
                    ทั้งหมด ({breakdownData.length})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'gmv' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('gmv')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'gmv' && styles.filterChipTextActive]}>
                    💰 ยอดขายสูงสุด
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'gp' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('gp')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'gp' && styles.filterChipTextActive]}>
                    🏷️ GP สูงสุด
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'orders' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('orders')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'orders' && styles.filterChipTextActive]}>
                    📦 ออเดอร์สูงสุด
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Shop Breakdown List */}
            <ScrollView style={styles.breakdownListScroll} contentContainerStyle={{ paddingBottom: 30 }}>
              {filteredBreakdown.length === 0 ? (
                <View style={styles.emptyBreakdown}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>🔍</Text>
                  <Text style={styles.emptyBreakdownText}>ไม่พบร้านค้าที่ตรงกับเงื่อนไขการค้นหา</Text>
                </View>
              ) : (
                filteredBreakdown.map((shop) => {
                  const isExpanded = !!expandedShopIds[shop.shop_id];
                  const percentOfGmv =
                    breakdownTotals.total_gmv > 0
                      ? ((shop.gmv / breakdownTotals.total_gmv) * 100).toFixed(1)
                      : '0.0';

                  return (
                    <View key={`shop-bd-${shop.shop_id}`} style={styles.shopBreakdownCard}>
                      {/* Shop Header */}
                      <View style={styles.shopBreakdownHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                          <View style={styles.shopBreakdownIconBox}>
                            <Text style={{ fontSize: 22 }}>{shop.shop_icon}</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={styles.shopBreakdownName}>{shop.shop_name}</Text>
                              <View style={styles.gpRateBadge}>
                                <Text style={styles.gpRateText}>GP {shop.gp_percent}%</Text>
                              </View>
                            </View>
                            <Text style={styles.shopBreakdownMeta}>
                              {shop.category} • โทร: {shop.phone}
                            </Text>
                            <Text style={styles.shopBreakdownAddress} numberOfLines={1}>
                              📍 {shop.address}
                            </Text>
                          </View>
                        </View>
                      </View>

                      {/* Shop Financial Metrics Strip */}
                      <View style={styles.shopMetricsStrip}>
                        <View style={styles.shopMetricCol}>
                          <Text style={styles.shopMetricLabel}>📦 จำนวนออเดอร์</Text>
                          <Text style={styles.shopMetricVal}>{shop.total_orders} รายการ</Text>
                        </View>
                        <View style={styles.shopMetricCol}>
                          <Text style={styles.shopMetricLabel}>💰 ยอดขาย (GMV)</Text>
                          <Text style={styles.shopMetricVal}>฿{shop.gmv.toLocaleString()} ({percentOfGmv}%)</Text>
                        </View>
                        <View style={styles.shopMetricCol}>
                          <Text style={[styles.shopMetricLabel, { color: '#B45309' }]}>🏷️ GP {shop.gp_percent}% (แพลตฟอร์ม)</Text>
                          <Text style={[styles.shopMetricVal, { color: '#B45309', fontWeight: '900' }]}>
                            ฿{shop.gp_amount.toFixed(2)}
                          </Text>
                        </View>
                        <View style={styles.shopMetricCol}>
                          <Text style={[styles.shopMetricLabel, { color: '#15803D' }]}>💵 ยอดโอนร้านสุทธิ</Text>
                          <Text style={[styles.shopMetricVal, { color: '#15803D', fontWeight: '900' }]}>
                            ฿{shop.merchant_payout.toFixed(2)}
                          </Text>
                        </View>
                      </View>

                      {/* Toggle Orders Button */}
                      <TouchableOpacity
                        style={styles.toggleOrdersBtn}
                        onPress={() => toggleExpandShop(shop.shop_id)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.toggleOrdersText}>
                          {isExpanded
                            ? `▲ ซ่อนรายการคำสั่งซื้อ (${shop.orders.length} ออเดอร์)`
                            : `▼ ดูรายการคำสั่งซื้อ & รายละเอียดอาหาร (${shop.orders.length} ออเดอร์)`}
                        </Text>
                      </TouchableOpacity>

                      {/* Expanded Orders List */}
                      {isExpanded && (
                        <View style={styles.shopOrdersContainer}>
                          {shop.orders.map((o) => (
                            <View key={`ord-${o.id}`} style={styles.orderDetailCard}>
                              <View style={styles.orderDetailHeader}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                  <Text style={styles.orderNoBold}>{o.order_no}</Text>
                                  <Text style={styles.orderPlacedTime}>• {o.placed_at}</Text>
                                </View>
                                <View
                                  style={[
                                    styles.bdOrderStatusBadge,
                                    o.status === 'delivered'
                                      ? styles.bdOrderStatusBadgeGreen
                                      : o.status === 'delivering'
                                      ? styles.bdOrderStatusBadgeYellow
                                      : styles.bdOrderStatusBadgeBlue,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.bdOrderStatusBadgeText,
                                      o.status === 'delivered'
                                        ? styles.bdOrderStatusBadgeTextGreen
                                        : o.status === 'delivering'
                                        ? styles.bdOrderStatusBadgeTextYellow
                                        : styles.bdOrderStatusBadgeTextBlue,
                                    ]}
                                  >
                                    {o.status_text}
                                  </Text>
                                </View>
                              </View>

                              {/* Customer & Rider Info */}
                              <View style={styles.orderCustomerRow}>
                                <Text style={styles.orderCustomerText}>
                                  👤 {o.customer_name} ({o.customer_phone})
                                </Text>
                                <Text style={styles.orderRiderText}>
                                  🛵 ไรเดอร์: <Text style={{ color: '#0F172A', fontWeight: '700' }}>{o.rider_name}</Text>
                                </Text>
                              </View>
                              <Text style={styles.orderAddressText} numberOfLines={1}>
                                📍 ส่งที่: {o.delivery_address}
                              </Text>

                              {/* Itemized food list */}
                              <View style={styles.orderItemsList}>
                                {o.items.map((it, itIdx) => (
                                  <View key={itIdx} style={styles.orderItemRow}>
                                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
                                      <Text style={styles.orderItemBullet}>• </Text>
                                      <Text style={styles.orderItemName}>{it.name} x{it.quantity}</Text>
                                      {it.options && it.options.length > 0 && (
                                        <Text style={styles.orderItemOptions}> ({it.options.join(', ')})</Text>
                                      )}
                                    </View>
                                    <Text style={styles.orderItemPrice}>฿{it.price * it.quantity}</Text>
                                  </View>
                                ))}
                              </View>

                              {/* Order Financial Breakdown */}
                              <View style={styles.orderFinRow}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                  <Text style={styles.orderFinText}>
                                    ยอดอาหาร: <Text style={styles.orderFinBold}>฿{o.subtotal}</Text>
                                  </Text>
                                  <Text style={styles.orderFinText}>
                                    ค่าส่ง: <Text style={styles.orderFinBold}>฿{o.delivery_fee}</Text>
                                  </Text>
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                  <Text style={[styles.orderFinText, { color: '#15803D' }]}>
                                    GP ({o.gp_percent || 5}%): <Text style={[styles.orderFinBold, { color: '#15803D' }]}>฿{o.gp_amount.toFixed(2)}</Text>
                                    </Text>
                                    <Text style={[styles.orderFinText, { color: '#EF4444' }]}>
                                      ค่าระบบ: <Text style={[styles.orderFinBold, { color: '#EF4444' }]}>-฿{Number((o as any).merchant_platform_fee ?? 2).toFixed(2)}</Text>
                                  </Text>
                                  <Text style={[styles.orderFinText, { color: '#15803D' }]}>
                                    ร้านรับสุทธิ: <Text style={[styles.orderFinBold, { color: '#15803D' }]}>฿{o.merchant_payout.toFixed(2)}</Text>
                                  </Text>
                                </View>
                              </View>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </ScrollView>

            {/* Modal Footer */}
            <View style={styles.breakdownFooter}>
              <TouchableOpacity
                style={styles.breakdownCloseBtn}
                onPress={() => setShowBreakdownModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.breakdownCloseBtnText}>ปิดหน้าต่าง</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 5. Monthly & 1-Year Historical Analytics Modal */}
      <Modal
        visible={showMonthlyModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowMonthlyModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.monthlyModalContent}>
            {/* Modal Header */}
            <View style={styles.monthlyModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 22 }}>📈</Text>
                  <Text style={styles.monthlyModalTitle}>สรุปยอดรายเดือน & ย้อนหลัง 1 ปี</Text>
                  <View style={styles.annualBadge}>
                    <Text style={styles.annualBadgeText}>12 เดือนสะสม</Text>
                  </View>
                </View>
                <Text style={styles.monthlyModalSub}>
                  วิเคราะห์ยอดขายรวม (GMV) รายได้ GP ตามขั้นบันไดจริง รายได้ระบบ และคำสั่งซื้อย้อนหลัง 12 เดือน
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowMonthlyModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.monthlyModalScroll} showsVerticalScrollIndicator={false}>
              {/* 1-Year Annual Snapshot Hero Card */}
              {annualSummary && (
                <View style={styles.annualHeroCard}>
                  <View style={styles.annualHeroHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ fontSize: 16 }}>🏆</Text>
                      <Text style={styles.annualHeroTitle}>ภาพรวมรอบปีสะสม (1 Year Overview)</Text>
                    </View>
                    <View style={styles.annualGrowthPill}>
                      <Text style={styles.annualGrowthText}>+{annualSummary.annual_growth_percent}% YoY 🚀</Text>
                    </View>
                  </View>

                  <View style={styles.annualStatsRow}>
                    <View style={styles.annualStatBox}>
                      <Text style={styles.annualStatLabel}>ยอดขายรวมทั้งปี</Text>
                      <Text style={styles.annualStatVal}>฿{annualSummary.annual_gmv.toLocaleString()}</Text>
                      <Text style={styles.annualStatHint}>เฉลี่ย ฿{annualSummary.avg_monthly_gmv.toLocaleString()}/เดือน</Text>
                    </View>
                    <View style={styles.annualStatDivider} />
                    <View style={styles.annualStatBox}>
                      <Text style={styles.annualStatLabel}>รายได้ GP แพลตฟอร์มรวม</Text>
                      <Text style={[styles.annualStatVal, { color: '#15803D' }]}>
                        ฿{annualSummary.annual_gp.toLocaleString()}
                      </Text>
                      <Text style={styles.annualStatHint}>คอมมิชชั่นสะสม</Text>
                    </View>
                    <View style={styles.annualStatDivider} />
                    <View style={styles.annualStatBox}>
                      <Text style={styles.annualStatLabel}>ออเดอร์สำเร็จทั้งปี</Text>
                      <Text style={[styles.annualStatVal, { color: '#0369A1' }]}>
                        {annualSummary.annual_orders.toLocaleString()}
                      </Text>
                      <Text style={styles.annualStatHint}>รายการอาหาร</Text>
                    </View>
                  </View>

                  {/* 12-Month Bar Chart */}
                  <View style={styles.chartContainer}>
                    <View style={styles.chartHeaderRow}>
                      <Text style={styles.chartTitle}>📊 กราฟแท่งเปรียบเทียบยอดขาย 12 เดือน (แตะแท่งเพื่อเลือกเดือน)</Text>
                      <Text style={styles.chartPeakHint}>เดือนยอดสูงสุด: {annualSummary.best_month_name}</Text>
                    </View>

                    <View style={styles.chartBarsRow}>
                      {annualSummary.months.map((m) => {
                        const isSelected = m.month_id === selectedMonthId;
                        const maxGmv = annualSummary.best_month_gmv || 1000;
                        const heightPct = Math.max(18, Math.round((m.total_gmv / maxGmv) * 100));
                        return (
                          <TouchableOpacity
                            key={`bar-${m.month_id}`}
                            style={styles.chartBarCol}
                            onPress={() => setSelectedMonthId(m.month_id)}
                            activeOpacity={0.7}
                          >
                            <Text style={[styles.barValText, isSelected && styles.barValTextActive]}>
                              {m.total_gmv >= 1000 ? `${(m.total_gmv / 1000).toFixed(1)}k` : `${m.total_gmv}`}
                            </Text>
                            <View style={styles.barTrack}>
                              <View
                                style={[
                                  styles.barFill,
                                  { height: `${heightPct}%` },
                                  isSelected ? styles.barFillActive : styles.barFillInactive,
                                ]}
                              />
                            </View>
                            <Text style={[styles.barMonthLabel, isSelected && styles.barMonthLabelActive]}>
                              {m.month_short_th.split(' ')[0]}
                            </Text>
                            <Text style={styles.barYearLabel}>
                              {m.month_short_th.split(' ')[1] || ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </View>
              )}

              {/* Month Selector Dropdown */}
              <View style={styles.monthPillsSection}>
                <CompactSelectDropdown
                  label="🗓️ เลือกเดือนที่ต้องการดูรายละเอียด (ย้อนหลัง 12 เดือน):"
                  title="เลือกเดือนที่ต้องการดูรายละเอียด"
                  prefixIcon="🗓️"
                  options={(annualSummary?.months || []).map((m) => ({
                    label: `${m.month_short_th} ${m.is_current ? '(เดือนนี้)' : ''}`,
                    value: m.month_id,
                  }))}
                  value={selectedMonthId}
                  onSelect={(val) => setSelectedMonthId(String(val))}
                />
              </View>

              {/* Selected Month Deep-Dive Details */}
              {selectedMonthData && (
                <View style={styles.monthDetailsCard}>
                  {/* Selected Month Title & Badge */}
                  <View style={styles.monthDetailsHeader}>
                    <View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={styles.monthDetailsTitle}>{selectedMonthData.month_name_th}</Text>
                        {selectedMonthData.is_current && (
                          <View style={styles.currentMonthBadge}>
                            <Text style={styles.currentMonthBadgeText}>เดือนปัจจุบัน (MTD)</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.monthDetailsSub}>
                        สรุปยอดจำหน่าย รายได้ GP ตามอัตราจริง รายได้ระบบ และสถิติตลอดทั้งเดือน
                      </Text>
                    </View>
                    {selectedMonthData.growth_mom_percent > 0 && (
                      <View style={styles.momBadge}>
                        <Text style={styles.momBadgeText}>
                          +{selectedMonthData.growth_mom_percent}% MoM
                        </Text>
                      </View>
                    )}
                  </View>

                  {/* 4 Selected Month KPI Cards */}
                  <View style={styles.monthKpiGrid}>
                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>💰</Text>
                      <Text style={styles.monthKpiLabel}>ยอดขายรวม (GMV)</Text>
                      <Text style={styles.monthKpiVal}>฿{selectedMonthData.total_gmv.toLocaleString()}</Text>
                      <Text style={styles.monthKpiSub}>ยอดเงินหมุนเวียน</Text>
                    </View>

                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>🏷️</Text>
                      <Text style={styles.monthKpiLabel}>รายได้แพลตฟอร์ม (GP)</Text>
                      <Text style={[styles.monthKpiVal, { color: '#15803D' }]}>
                        ฿{selectedMonthData.total_gp.toLocaleString()}
                      </Text>
                      <Text style={styles.monthKpiSub}>ค่าคอมมิชชั่นสุทธิ</Text>
                    </View>

                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>📦</Text>
                      <Text style={styles.monthKpiLabel}>จำนวนคำสั่งซื้อ</Text>
                      <Text style={styles.monthKpiVal}>{selectedMonthData.total_orders} ออเดอร์</Text>
                      <Text style={styles.monthKpiSub}>เฉลี่ย ฿{selectedMonthData.avg_order_value.toFixed(1)}/บิล</Text>
                    </View>

                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>🤝</Text>
                      <Text style={styles.monthKpiLabel}>ยอดจ่ายร้านค้าพาร์ทเนอร์</Text>
                      <Text style={[styles.monthKpiVal, { color: '#B45309' }]}>
                        ฿{selectedMonthData.merchant_payout.toLocaleString()}
                      </Text>
                      <Text style={styles.monthKpiSub}>{selectedMonthData.active_shops} ร้านค้า • {selectedMonthData.active_riders} ไรเดอร์</Text>
                    </View>
                  </View>

                  {/* 4-Week Breakdown */}
                  {selectedMonthData.weekly_stats && selectedMonthData.weekly_stats.length > 0 && (
                    <View style={styles.weeklySection}>
                      <Text style={styles.subSectionTitle}>📅 ความคืบหน้ารายสัปดาห์ (Weekly Breakdown)</Text>
                      <View style={styles.weeklyGrid}>
                        {selectedMonthData.weekly_stats.map((w, idx) => (
                          <View key={`week-${idx}`} style={styles.weekCard}>
                            <View style={styles.weekHeader}>
                              <Text style={styles.weekName}>{w.week_name}</Text>
                              <Text style={styles.weekDates}>{w.date_range}</Text>
                            </View>
                            <View style={styles.weekRow}>
                              <Text style={styles.weekMetricLabel}>ยอดขาย (GMV):</Text>
                              <Text style={styles.weekMetricVal}>฿{w.gmv.toLocaleString()}</Text>
                            </View>
                            <View style={styles.weekRow}>
                              <Text style={styles.weekMetricLabel}>รายได้ GP:</Text>
                              <Text style={[styles.weekMetricVal, { color: '#15803D' }]}>฿{w.gp_amount.toLocaleString()}</Text>
                            </View>
                            <View style={styles.weekRow}>
                              <Text style={styles.weekMetricLabel}>ออเดอร์:</Text>
                              <Text style={styles.weekMetricVal}>{w.orders} บิล</Text>
                            </View>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}

                  {/* Partner Shops Breakdown for the Month */}
                  {selectedMonthData.shop_stats && selectedMonthData.shop_stats.length > 0 && (
                    <View style={styles.shopsMonthlySection}>
                      <View style={styles.subSectionHeader}>
                        <Text style={styles.subSectionTitle}>🏪 ยอดขาย & ค่าคอมมิชชั่น GP แยกรายร้านค้า</Text>
                        <Text style={styles.subSectionHint}>สัดส่วนยอดขายตลอดทั้งเดือน</Text>
                      </View>

                      {selectedMonthData.shop_stats.map((shop, sIdx) => (
                        <View key={`shop-stat-${shop.shop_id || sIdx}`} style={styles.monthlyShopCard}>
                          <View style={styles.monthlyShopHeader}>
                            <View style={styles.monthlyShopInfo}>
                              <View style={styles.monthlyShopAvatar}>
                                <Text style={{ fontSize: 18 }}>{shop.shop_icon}</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.monthlyShopName}>{shop.shop_name}</Text>
                                <Text style={styles.monthlyShopCat}>{shop.category} • {shop.total_orders} ออเดอร์</Text>
                              </View>
                            </View>
                            <View style={styles.monthlyShopSharePill}>
                              <Text style={styles.monthlyShopShareText}>{shop.share_percent}% ของยอดขาย</Text>
                            </View>
                          </View>

                          {/* Progress bar of share */}
                          <View style={styles.shareTrack}>
                            <View style={[styles.shareFill, { width: `${Math.min(100, shop.share_percent * 3.5)}%` }]} />
                          </View>

                          <View style={styles.monthlyShopFinanceRow}>
                            <View style={styles.financeCol}>
                              <Text style={styles.financeLabel}>ยอดขายรวม (GMV)</Text>
                              <Text style={styles.financeVal}>฿{shop.gmv.toLocaleString()}</Text>
                            </View>
                            <View style={styles.financeCol}>
                              <Text style={styles.financeLabel}>รายได้ GP</Text>
                              <Text style={[styles.financeVal, { color: '#15803D' }]}>฿{shop.gp_amount.toLocaleString()}</Text>
                            </View>
                            <View style={[styles.financeCol, { alignItems: 'flex-end' }]}>
                              <Text style={styles.financeLabel}>จ่ายให้ร้านค้า</Text>
                              <Text style={[styles.financeVal, { color: '#B45309' }]}>฿{shop.merchant_payout.toLocaleString()}</Text>
                            </View>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              )}
            </ScrollView>

            {/* Modal Footer */}
            <View style={[styles.monthlyModalFooter, { paddingBottom: sheetBottomPad }]}>
              <TouchableOpacity
                style={styles.monthlyCloseBtn}
                onPress={() => setShowMonthlyModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.monthlyCloseBtnText}>ปิดหน้าต่างสรุปยอด</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 6. Withdrawal & Payout Management Modal */}
      <Modal
        visible={showWithdrawalModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowWithdrawalModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.withdrawalModalContent}>
            {/* Modal Header */}
            <View style={styles.monthlyModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 22 }}>💸</Text>
                  <Text style={styles.monthlyModalTitle}>จัดการการโอนเงินตามยอดถอน</Text>
                  <View style={styles.onDemandTag}>
                    <Text style={styles.onDemandTagText}>โอนตามยอดถอนจริง</Text>
                  </View>
                </View>
                <Text style={styles.monthlyModalSub}>
                  ไรเดอร์และร้านค้าแจ้งถอนเงินเข้ามา แอดมินตรวจสอบบัญชีและทำการโอนเงินตามยอดถอน (ไม่ใช้การโอนตามรอบ)
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowWithdrawalModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Summary Top Cards */}
            <View style={styles.withdrawalSummaryGrid}>
              <View style={[styles.withdrawalSummaryCard, { borderColor: '#FACC15' }]}>
                <Text style={styles.withdrawalSummaryLabel}>⏳ รอโอนตามยอดถอน</Text>
                <Text style={[styles.withdrawalSummaryVal, { color: '#B45309' }]}>
                  ฿{pendingWithdrawalSummary.totalAmount.toLocaleString()}
                </Text>
                <Text style={styles.withdrawalSummarySub}>
                  {pendingWithdrawalSummary.count} คำขอรอดำเนินการ
                </Text>
              </View>

              <View style={styles.withdrawalSummaryCard}>
                <Text style={styles.withdrawalSummaryLabel}>🛵 ไรเดอร์ขอถอน</Text>
                <Text style={styles.withdrawalSummaryVal}>
                  {pendingWithdrawalSummary.riderCount} รายการ
                </Text>
                <Text style={styles.withdrawalSummarySub}>ค่ารอบ 100%</Text>
              </View>

              <View style={styles.withdrawalSummaryCard}>
                <Text style={styles.withdrawalSummaryLabel}>🏬 ร้านค้าขอถอน</Text>
                <Text style={styles.withdrawalSummaryVal}>
                  {pendingWithdrawalSummary.merchantCount} รายการ
                </Text>
                <Text style={styles.withdrawalSummarySub}>ยอดขายหลังหัก GP & ค่าระบบ</Text>
              </View>
            </View>

            {/* Filter Tabs - Status */}
            <View style={styles.withdrawalFilterTabs}>
              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'pending' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('pending')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'pending' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ⏳ รอโอน ({withdrawalStatusCounts.pending})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'completed' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('completed')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'completed' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ✅ โอนแล้ว ({withdrawalStatusCounts.completed})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'rejected' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('rejected')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'rejected' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ❌ ปฏิเสธ ({withdrawalStatusCounts.rejected})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'all' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('all')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'all' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ทั้งหมด ({withdrawalStatusCounts.all})
                </Text>
              </TouchableOpacity>
            </View>

            {/* Sub-filter: Requester Type */}
            <View style={styles.withdrawalTypeRow}>
              <Text style={styles.withdrawalTypeLabel}>ผู้ขอถอน:</Text>
              <TouchableOpacity
                style={[
                  styles.withdrawalTypePill,
                  withdrawalTypeFilter === 'all' && styles.withdrawalTypePillActive,
                ]}
                onPress={() => setWithdrawalTypeFilter('all')}
              >
                <Text
                  style={[
                    styles.withdrawalTypePillText,
                    withdrawalTypeFilter === 'all' && styles.withdrawalTypePillTextActive,
                  ]}
                >
                  ทั้งหมด
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalTypePill,
                  withdrawalTypeFilter === 'rider' && styles.withdrawalTypePillActive,
                ]}
                onPress={() => setWithdrawalTypeFilter('rider')}
              >
                <Text
                  style={[
                    styles.withdrawalTypePillText,
                    withdrawalTypeFilter === 'rider' && styles.withdrawalTypePillTextActive,
                  ]}
                >
                  🛵 ไรเดอร์ ({withdrawalStatusCounts.riders})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalTypePill,
                  withdrawalTypeFilter === 'merchant' && styles.withdrawalTypePillActive,
                ]}
                onPress={() => setWithdrawalTypeFilter('merchant')}
              >
                <Text
                  style={[
                    styles.withdrawalTypePillText,
                    withdrawalTypeFilter === 'merchant' && styles.withdrawalTypePillTextActive,
                  ]}
                >
                  🏬 ร้านค้า ({withdrawalStatusCounts.merchants})
                </Text>
              </TouchableOpacity>
            </View>

            {/* Requests List */}
            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
              {filteredWithdrawals.length === 0 ? (
                <View style={styles.emptyWithdrawalBox}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>📭</Text>
                  <Text style={styles.emptyWithdrawalText}>ไม่พบรายการคำขอถอนเงินในหมวดนี้</Text>
                  <Text style={styles.emptyWithdrawalSub}>
                    เมื่อไรเดอร์หรือร้านค้ากดแจ้งถอนเงิน รายการจะแสดงขึ้นที่นี่พร้อมแจ้งเตือนแอดมินทันที
                  </Text>
                </View>
              ) : (
                filteredWithdrawals.map((item) => (
                  <View key={item.id} style={styles.withdrawalItemCard}>
                    {/* Header Row */}
                    <View style={styles.withdrawalCardHeader}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                        <View
                          style={[
                            styles.rolePill,
                            item.requester_type === 'rider'
                              ? styles.rolePillRider
                              : styles.rolePillMerchant,
                          ]}
                        >
                          <Text
                            style={[
                              styles.rolePillText,
                              item.requester_type === 'rider'
                                ? styles.rolePillTextRider
                                : styles.rolePillTextMerchant,
                            ]}
                          >
                            {item.requester_type === 'rider' ? '🛵 ไรเดอร์' : '🏬 ร้านค้า'}
                          </Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.withdrawalRequesterName}>
                            {item.requester_name}
                          </Text>
                          <Text style={styles.withdrawalRequesterSub}>
                            {item.shop_name || item.vehicle_plate || 'สมาชิก Dumri'} • 📞 {item.requester_phone}
                          </Text>
                        </View>
                      </View>

                      {/* Status Tag */}
                      <View
                        style={[
                          styles.withdrawalStatusBadge,
                          item.status === 'pending'
                            ? styles.withdrawalStatusPending
                            : item.status === 'completed'
                            ? styles.withdrawalStatusCompleted
                            : styles.withdrawalStatusRejected,
                        ]}
                      >
                        <Text
                          style={[
                            styles.withdrawalStatusText,
                            item.status === 'pending'
                              ? styles.withdrawalStatusTextPending
                              : item.status === 'completed'
                              ? styles.withdrawalStatusTextCompleted
                              : styles.withdrawalStatusTextRejected,
                          ]}
                        >
                          {item.status === 'pending'
                            ? '⏳ รอโอนเงิน'
                            : item.status === 'completed'
                            ? '✅ โอนเงินแล้ว'
                            : '❌ ปฏิเสธคำขอ'}
                        </Text>
                      </View>
                    </View>

                    {/* Middle Info Row: Amount & Bank details */}
                    <View style={styles.withdrawalCardBody}>
                      <View style={styles.withdrawalAmountCol}>
                        <Text style={styles.withdrawalAmountLabel}>ยอดเงินที่ขอถอน</Text>
                        <Text style={styles.withdrawalAmountValue}>
                          ฿{item.amount.toLocaleString()}
                        </Text>
                        <Text style={styles.withdrawalDateText}>
                          คำขอ: {new Date(item.created_at).toLocaleDateString('th-TH')}{' '}
                          {new Date(item.created_at).toLocaleTimeString('th-TH', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          น.
                        </Text>
                      </View>

                      <View style={styles.withdrawalBankCol}>
                        <Text style={styles.withdrawalBankLabel}>ข้อมูลบัญชีปลายทาง</Text>
                        <Text style={styles.withdrawalBankName}>{item.bank_name}</Text>
                        <Text style={styles.withdrawalAccountNo}>{item.account_number}</Text>
                        <Text style={styles.withdrawalAccountHolder}>
                          ชื่อ: {item.account_holder_name}
                        </Text>
                      </View>
                    </View>

                    {/* Completed / Rejected Details */}
                    {item.status === 'completed' && (
                      <View style={styles.completedDetailBox}>
                        <Text style={styles.completedRefText}>
                          🧾 รหัสอ้างอิงโอนเงิน: <Text style={{ color: '#15803D', fontWeight: 'bold' }}>{item.transfer_ref}</Text>
                        </Text>
                        {item.completed_at && (
                          <Text style={styles.completedTimeText}>
                            โอนสำเร็จเมื่อ: {new Date(item.completed_at).toLocaleDateString('th-TH')}{' '}
                            {new Date(item.completed_at).toLocaleTimeString('th-TH', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}{' '}
                            น.
                          </Text>
                        )}
                        {item.admin_note && (
                          <Text style={styles.adminNoteText}>บันทึก: {item.admin_note}</Text>
                        )}
                      </View>
                    )}

                    {item.status === 'rejected' && (
                      <View style={styles.rejectedDetailBox}>
                        <Text style={styles.rejectedReasonText}>
                          ⚠️ เหตุผลการปฏิเสธ: {item.reject_reason}
                        </Text>
                        <Text style={styles.rejectedRefundNotice}>
                          * คืนยอดเงิน ฿{item.amount.toLocaleString()} กลับเข้ากระเป๋าเรียบร้อยแล้ว
                        </Text>
                      </View>
                    )}

                    {/* Action Buttons for Pending */}
                    {item.status === 'pending' && (
                      <View style={styles.withdrawalActionRow}>
                        <TouchableOpacity
                          style={styles.transferActionBtn}
                          onPress={() => handleOpenTransferModal(item)}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.transferActionBtnText}>
                            💳 ทำการโอนเงินตามยอดถอน (฿{item.amount.toLocaleString()})
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.rejectActionBtn}
                          onPress={() => handleOpenRejectModal(item)}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.rejectActionBtnText}>❌ ปฏิเสธ</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                ))
              )}
            </ScrollView>

            {/* Modal Footer */}
            <View style={[styles.monthlyModalFooter, { paddingBottom: sheetBottomPad }]}>
              <TouchableOpacity
                style={styles.monthlyCloseBtn}
                onPress={() => setShowWithdrawalModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.monthlyCloseBtnText}>ปิดหน้าต่างจัดการยอดถอน</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Sub-modal: Confirm Transfer */}
      <Modal
        visible={showTransferConfirmModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowTransferConfirmModal(false)}
      >
        <View style={styles.subModalBackdrop}>
          <View style={styles.subModalCard}>
            <View style={styles.subModalHeader}>
              <Text style={{ fontSize: 24, marginRight: 8 }}>💳</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.subModalTitle}>ยืนยันการโอนเงินตามยอดถอน</Text>
                <Text style={styles.subModalSubtitle}>
                  โอนตามยอดที่แจ้งถอนเข้ามา ไม่ใช้การโอนตามรอบ
                </Text>
              </View>
            </View>

            {selectedWithdrawal && (
              <View style={styles.subModalContentBox}>
                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ผู้รับเงิน:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.requester_name} ({selectedWithdrawal.requester_type === 'rider' ? 'ไรเดอร์' : 'ร้านค้า'})
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ปลายทาง:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.bank_name}
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>เลขบัญชี/พร้อมเพย์:</Text>
                  <Text style={[styles.subModalDetailVal, { color: '#B45309', fontWeight: 'bold' }]}>
                    {selectedWithdrawal.account_number}
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ชื่อบัญชี:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.account_holder_name}
                  </Text>
                </View>

                <View style={styles.subModalAmountHero}>
                  <Text style={styles.subModalAmountHeroLabel}>ยอดเงินที่ต้องโอนสุทธิ</Text>
                  <Text style={styles.subModalAmountHeroVal}>
                    ฿{selectedWithdrawal.amount.toLocaleString()}
                  </Text>
                </View>

                <Text style={styles.inputFieldLabel}>รหัสอ้างอิงการโอนเงิน (Transfer Reference):</Text>
                <TextInput
                  style={styles.subModalInput}
                  value={transferRefInput}
                  onChangeText={setTransferRefInput}
                  placeholder="เช่น TRF-20261110-8842"
                  placeholderTextColor="#94A3B8"
                />

                <Text style={styles.inputFieldLabel}>บันทึกช่วยจำแอดมิน (ไม่บังคับ):</Text>
                <TextInput
                  style={styles.subModalInput}
                  value={adminNoteInput}
                  onChangeText={setAdminNoteInput}
                  placeholder="เช่น โอนผ่าน K-Biz เรียบร้อย"
                  placeholderTextColor="#94A3B8"
                />
              </View>
            )}

            <View style={styles.subModalBtnRow}>
              <TouchableOpacity
                style={styles.subModalCancelBtn}
                onPress={() => setShowTransferConfirmModal(false)}
                disabled={processingWithdrawal}
              >
                <Text style={styles.subModalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.subModalConfirmBtn}
                onPress={handleConfirmTransfer}
                disabled={processingWithdrawal}
              >
                {processingWithdrawal ? (
                  <ActivityIndicator color="#000000" size="small" />
                ) : (
                  <Text style={styles.subModalConfirmText}>
                    ✅ ยืนยันว่าได้โอนเงินแล้ว
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Sub-modal: Reject Request */}
      <Modal
        visible={showRejectModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowRejectModal(false)}
      >
        <View style={styles.subModalBackdrop}>
          <View style={styles.subModalCard}>
            <View style={styles.subModalHeader}>
              <Text style={{ fontSize: 24, marginRight: 8 }}>❌</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.subModalTitle}>ปฏิเสธคำขอถอนเงิน</Text>
                <Text style={styles.subModalSubtitle}>
                  ยอดเงินจะถูกคืนกลับเข้ากระเป๋าเงินของผู้ขอทันที
                </Text>
              </View>
            </View>

            {selectedWithdrawal && (
              <View style={styles.subModalContentBox}>
                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ผู้ขอถอน:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.requester_name}
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ยอดเงินที่ขอถอน:</Text>
                  <Text style={[styles.subModalDetailVal, { color: '#DC2626', fontWeight: 'bold' }]}>
                    ฿{selectedWithdrawal.amount.toLocaleString()}
                  </Text>
                </View>

                <Text style={styles.inputFieldLabel}>ระบุเหตุผลในการปฏิเสธคำขอ:</Text>
                <TextInput
                  style={[styles.subModalInput, { height: 70, textAlignVertical: 'top' }]}
                  multiline
                  value={rejectReasonInput}
                  onChangeText={setRejectReasonInput}
                  placeholder="ระบุเหตุผล เช่น ข้อมูลบัญชีไม่ถูกต้อง หรือชื่อบัญชีไม่ตรง"
                  placeholderTextColor="#94A3B8"
                />
              </View>
            )}

            <View style={styles.subModalBtnRow}>
              <TouchableOpacity
                style={styles.subModalCancelBtn}
                onPress={() => setShowRejectModal(false)}
                disabled={processingWithdrawal}
              >
                <Text style={styles.subModalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.subModalConfirmBtn, { backgroundColor: '#EF4444' }]}
                onPress={handleConfirmReject}
                disabled={processingWithdrawal}
              >
                {processingWithdrawal ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={[styles.subModalConfirmText, { color: '#FFFFFF' }]}>
                    ❌ ปฏิเสธและคืนเงินเข้ากระเป๋า
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal: Platform Revenue Deep-Dive Breakdown (GP by Exact % + System Fee Customer vs Merchant) */}
      <Modal
        visible={showRevenueDetailModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowRevenueDetailModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.breakdownModalContent}>
            <View style={styles.breakdownHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 22 }}>💎</Text>
                  <Text style={styles.breakdownTitle}>เจาะลึกรายได้แพลตฟอร์ม</Text>
                </View>
                <Text style={styles.breakdownSub}>
                  แยกรายได้ตามอัตรา GP แต่ละ % และรายได้ระบบจากลูกค้า vs ร้านค้า (ข้อมูลจริง 100%)
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowRevenueDetailModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Period Filter Tabs */}
            <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}>
              {(
                [
                  { id: 'today', label: 'วันนี้' },
                  { id: 'month', label: 'เดือนนี้' },
                  { id: 'year', label: 'ปีนี้' },
                  { id: 'all', label: 'ทั้งหมด' },
                ] as Array<{ id: RevenuePeriodFilter; label: string }>
              ).map((tab) => {
                const active = revenueModalPeriod === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    onPress={() => setRevenueModalPeriod(tab.id)}
                    style={{
                      flex: 1,
                      paddingVertical: 8,
                      borderRadius: 10,
                      alignItems: 'center',
                      backgroundColor: active ? '#FACC15' : '#F8FAFC',
                      borderWidth: 1,
                      borderColor: active ? '#FACC15' : '#E2E8F0',
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={{
                        color: active ? '#000000' : '#334155',
                        fontSize: 12,
                        fontWeight: '800',
                      }}
                    >
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <ScrollView style={styles.breakdownListScroll} contentContainerStyle={{ paddingBottom: 32, paddingHorizontal: 16 }}>
              {/* Total Revenue Summary Hero Card */}
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderRadius: 16,
                  padding: 16,
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  marginBottom: 14,
                }}
              >
                <Text style={{ color: '#475569', fontSize: 12, fontWeight: '700' }}>
                  💎 รายได้แพลตฟอร์มรวมทั้งหมด ({selectedRevenueReport.totalOrders} ออเดอร์ • GMV ฿{selectedRevenueReport.totalGmv.toLocaleString()})
                </Text>
                <Text style={{ color: '#15803D', fontSize: 30, fontWeight: '900', marginTop: 4 }}>
                  ฿{selectedRevenueReport.totalPlatformRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </Text>

                {/* Stacked Share Bar */}
                <View
                  style={{
                    height: 10,
                    borderRadius: 999,
                    backgroundColor: '#F1F5F9',
                    overflow: 'hidden',
                    flexDirection: 'row',
                    marginTop: 12,
                    marginBottom: 12,
                  }}
                >
                  <View
                    style={{
                      width: `${selectedRevenueReport.gpSharePercent}%`,
                      backgroundColor: '#4ADE80',
                      height: '100%',
                    }}
                  />
                  <View
                    style={{
                      width: `${selectedRevenueReport.systemFeeSharePercent}%`,
                      backgroundColor: '#FACC15',
                      height: '100%',
                    }}
                  />
                </View>

                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: '#DCFCE7',
                      borderRadius: 12,
                      padding: 12,
                      borderWidth: 1,
                      borderColor: '#86EFAC',
                    }}
                  >
                    <Text style={{ color: '#15803D', fontSize: 11, fontWeight: '700' }}>
                      🏷️ รายได้จาก GP รวม
                    </Text>
                    <Text style={{ color: '#15803D', fontSize: 18, fontWeight: '900', marginTop: 2 }}>
                      ฿{selectedRevenueReport.totalGp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Text>
                    <Text style={{ color: '#166534', fontSize: 11, marginTop: 2 }}>
                      สัดส่วน {selectedRevenueReport.gpSharePercent}% ของรายได้รวม
                    </Text>
                  </View>

                  <View
                    style={{
                      flex: 1,
                      backgroundColor: '#FEF9C3',
                      borderRadius: 12,
                      padding: 12,
                      borderWidth: 1,
                      borderColor: '#FDE047',
                    }}
                  >
                    <Text style={{ color: '#B45309', fontSize: 11, fontWeight: '700' }}>
                      ⚙️ รายได้ระบบรวม (System Fee)
                    </Text>
                    <Text style={{ color: '#B45309', fontSize: 18, fontWeight: '900', marginTop: 2 }}>
                      ฿{selectedRevenueReport.totalSystemFee.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Text>
                    <Text style={{ color: '#92400E', fontSize: 11, marginTop: 2 }}>
                      สัดส่วน {selectedRevenueReport.systemFeeSharePercent}% ของรายได้รวม
                    </Text>
                  </View>
                </View>
              </View>

              {/* Section 1: GP Breakdown by Exact Percentage Rate */}
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderRadius: 16,
                  padding: 14,
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  marginBottom: 14,
                }}
              >
                <Text style={{ color: '#0F172A', fontSize: 15, fontWeight: '900', marginBottom: 4 }}>
                  🏷️ 1. รายได้จาก GP แยกตามแต่ละอัตรา %
                </Text>
                <Text style={{ color: '#475569', fontSize: 12, marginBottom: 10 }}>
                  แสดงยอดเงินจริงที่เก็บได้จากแต่ละระดับ GP (เช่น 5%, 7%, 10% หรืออัตราที่ปรับเอง)
                </Text>

                {selectedRevenueReport.gpByRate.length === 0 ? (
                  <View style={{ paddingVertical: 14, alignItems: 'center' }}>
                    <Text style={{ color: '#64748B', fontSize: 13 }}>
                      ยังไม่มีออเดอร์จริงในช่วงเวลานี้
                    </Text>
                  </View>
                ) : (
                  selectedRevenueReport.gpByRate.map((bucket) => (
                    <View
                      key={`gp-rate-${bucket.gpPercent}`}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: 12,
                        padding: 12,
                        marginBottom: 8,
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                      }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <View
                            style={{
                              backgroundColor: bucket.gpPercent > 0 ? '#DCFCE7' : '#F1F5F9',
                              paddingHorizontal: 10,
                              paddingVertical: 4,
                              borderRadius: 8,
                            }}
                          >
                            <Text style={{ color: bucket.gpPercent > 0 ? '#15803D' : '#334155', fontWeight: '900', fontSize: 12 }}>
                              {bucket.label}
                            </Text>
                          </View>
                          <Text style={{ color: '#475569', fontSize: 12 }}>
                            {bucket.ordersCount} ออเดอร์{bucket.shopCount > 0 ? ` • ${bucket.shopCount} ร้าน` : ''}
                          </Text>
                        </View>
                        <Text style={{ color: '#15803D', fontSize: 16, fontWeight: '900' }}>
                          ฿{bucket.gpAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </Text>
                      </View>

                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
                        <Text style={{ color: '#64748B', fontSize: 11 }}>
                          ยอดอาหารฐานคำนวณ: ฿{bucket.foodSales.toLocaleString()} (GMV ฿{bucket.gmv.toLocaleString()})
                        </Text>
                        <Text style={{ color: '#15803D', fontSize: 11, fontWeight: '700' }}>
                          {bucket.shareOfGpPercent}% ของ GP • {bucket.shareOfTotalPercent}% ของรวม
                        </Text>
                      </View>
                    </View>
                  ))
                )}
              </View>

              {/* Section 2: System Fee Breakdown (Customer vs Merchant) */}
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderRadius: 16,
                  padding: 14,
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  marginBottom: 14,
                }}
              >
                <Text style={{ color: '#0F172A', fontSize: 15, fontWeight: '900', marginBottom: 4 }}>
                  ⚙️ 2. รายได้ของระบบแยกตามผู้ชำระ (ลูกค้า vs ร้านค้า)
                </Text>
                <Text style={{ color: '#475569', fontSize: 12, marginBottom: 12 }}>
                  ค่าบริการระบบที่จัดเก็บแยกฝั่งชัดเจน (ไรเดอร์รับค่ารอบ 100% ไม่เก็บค่าระบบ 0฿)
                </Text>

                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {/* Customer System Fee Card */}
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: '#FFFFFF',
                      borderRadius: 12,
                      padding: 12,
                      borderWidth: 1,
                      borderColor: '#93C5FD',
                    }}
                  >
                    <Text style={{ color: '#1D4ED8', fontSize: 12, fontWeight: '800' }}>
                      👤 จากฝั่งลูกค้า
                    </Text>
                    <Text style={{ color: '#1D4ED8', fontSize: 22, fontWeight: '900', marginTop: 4 }}>
                      ฿{selectedRevenueReport.systemFeeByPayer.customer.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Text>
                    <Text style={{ color: '#475569', fontSize: 11, marginTop: 2 }}>
                      {selectedRevenueReport.systemFeeByPayer.customer.ordersCount} ออเดอร์ ({selectedRevenueReport.systemFeeByPayer.customer.shareOfSystemFeePercent}% ของค่าระบบ)
                    </Text>

                    <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0', gap: 4 }}>
                      <Text style={{ color: '#334155', fontSize: 11 }}>
                        🍽️ สั่งอาหาร: ฿{selectedRevenueReport.systemFeeByPayer.customer.byOrderType.food.amount.toLocaleString()} ({selectedRevenueReport.systemFeeByPayer.customer.byOrderType.food.ordersCount})
                      </Text>
                      <Text style={{ color: '#334155', fontSize: 11 }}>
                        🛵 เรียกรถ: ฿{selectedRevenueReport.systemFeeByPayer.customer.byOrderType.ride.amount.toLocaleString()} ({selectedRevenueReport.systemFeeByPayer.customer.byOrderType.ride.ordersCount})
                      </Text>
                      {selectedRevenueReport.systemFeeByPayer.customer.byOrderType.other.ordersCount > 0 && (
                        <Text style={{ color: '#334155', fontSize: 11 }}>
                          📦 อื่นๆ: ฿{selectedRevenueReport.systemFeeByPayer.customer.byOrderType.other.amount.toLocaleString()} ({selectedRevenueReport.systemFeeByPayer.customer.byOrderType.other.ordersCount})
                        </Text>
                      )}
                      {selectedRevenueReport.systemFeeByPayer.customer.byFeeAmount.map((fb) => (
                        <Text key={`cf-${fb.feePerOrder}`} style={{ color: '#1D4ED8', fontSize: 11 }}>
                          • อัตรา ฿{fb.feePerOrder}/บิล × {fb.ordersCount} = ฿{fb.totalAmount.toLocaleString()}
                        </Text>
                      ))}
                    </View>
                  </View>

                  {/* Merchant System Fee Card */}
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: '#FFFFFF',
                      borderRadius: 12,
                      padding: 12,
                      borderWidth: 1,
                      borderColor: '#FDE047',
                    }}
                  >
                    <Text style={{ color: '#B45309', fontSize: 12, fontWeight: '800' }}>
                      🏪 จากฝั่งร้านค้า
                    </Text>
                    <Text style={{ color: '#B45309', fontSize: 22, fontWeight: '900', marginTop: 4 }}>
                      ฿{selectedRevenueReport.systemFeeByPayer.merchant.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Text>
                    <Text style={{ color: '#475569', fontSize: 11, marginTop: 2 }}>
                      {selectedRevenueReport.systemFeeByPayer.merchant.ordersCount} ออเดอร์ ({selectedRevenueReport.systemFeeByPayer.merchant.shareOfSystemFeePercent}% ของค่าระบบ)
                    </Text>

                    <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0', gap: 4 }}>
                      {selectedRevenueReport.systemFeeByPayer.merchant.byFeeAmount.length === 0 ? (
                        <Text style={{ color: '#64748B', fontSize: 11 }}>ยังไม่มีรายการเก็บค่าระบบร้านค้า</Text>
                      ) : (
                        selectedRevenueReport.systemFeeByPayer.merchant.byFeeAmount.map((fb) => (
                          <Text key={`mf-${fb.feePerOrder}`} style={{ color: '#92400E', fontSize: 11 }}>
                            • อัตรา ฿{fb.feePerOrder}/บิล × {fb.ordersCount} = ฿{fb.totalAmount.toLocaleString()}
                          </Text>
                        ))
                      )}
                    </View>
                  </View>
                </View>
              </View>

              {/* Section 3: Per-Shop / Per-Service Platform Revenue Detail */}
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderRadius: 16,
                  padding: 14,
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                }}
              >
                <Text style={{ color: '#0F172A', fontSize: 15, fontWeight: '900', marginBottom: 4 }}>
                  🏪 3. รายละเอียดรายได้แพลตฟอร์มแยกรายร้าน / บริการ
                </Text>
                <Text style={{ color: '#475569', fontSize: 12, marginBottom: 10 }}>
                  ดูครบทั้ง GP, ค่าระบบจากลูกค้า และค่าระบบจากร้านค้าของแต่ละร้าน
                </Text>

                {selectedRevenueReport.byShop.length === 0 ? (
                  <View style={{ paddingVertical: 14, alignItems: 'center' }}>
                    <Text style={{ color: '#64748B', fontSize: 13 }}>
                      ยังไม่มีข้อมูลร้านค้าในช่วงเวลานี้
                    </Text>
                  </View>
                ) : (
                  selectedRevenueReport.byShop.map((shop) => (
                    <View
                      key={`rev-shop-${shop.merchantId}-${shop.shopName}`}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: 12,
                        padding: 12,
                        marginBottom: 8,
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                      }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <View style={{ flex: 1, marginRight: 8 }}>
                          <Text style={{ color: '#0F172A', fontSize: 14, fontWeight: '800' }} numberOfLines={1}>
                            {shop.shopName}
                          </Text>
                          <Text style={{ color: '#475569', fontSize: 11, marginTop: 2 }}>
                            {shop.ordersCount} ออเดอร์ • GMV ฿{shop.gmv.toLocaleString()} • อัตรา GP: {shop.gpRatesUsed.map((r) => `${r}%`).join(', ')}
                          </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={{ color: '#475569', fontSize: 10 }}>รายได้แพลตฟอร์ม</Text>
                          <Text style={{ color: '#15803D', fontSize: 15, fontWeight: '900' }}>
                            ฿{shop.totalPlatformRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </Text>
                        </View>
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                        <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
                          <Text style={{ color: '#15803D', fontSize: 11, fontWeight: '700' }}>
                            GP: ฿{shop.gpAmount.toFixed(2)}
                          </Text>
                        </View>
                        <View style={{ backgroundColor: '#DBEAFE', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
                          <Text style={{ color: '#1D4ED8', fontSize: 11, fontWeight: '700' }}>
                            ค่าระบบลูกค้า: ฿{shop.customerSystemFee.toFixed(2)}
                          </Text>
                        </View>
                        <View style={{ backgroundColor: '#FEF9C3', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
                          <Text style={{ color: '#B45309', fontSize: 11, fontWeight: '700' }}>
                            ค่าระบบร้านค้า: ฿{shop.merchantSystemFee.toFixed(2)}
                          </Text>
                        </View>
                      </View>
                    </View>
                  ))
                )}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Modal: Zone-Targeted Notification Inbox */}
      <Modal
        visible={notifModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={closeNotifModal}
      >
        <View style={styles.subModalBackdrop}>
          <View style={styles.notifInboxCard}>
            <View style={styles.notifInboxHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.notifInboxTitle}>กล่องแจ้งเตือนตามสิทธิ์ & โซน</Text>
                <Text style={styles.notifInboxSub}>
                  {adminAccess?.sub_role === 'super_admin'
                    ? zoneFilter.mode === 'all'
                      ? 'Super Admin • แสดงทุกแจ้งเตือนจากทุกโซนและคำขอถอนเงินทั้งหมด'
                      : `Super Admin • กรองเฉพาะ: ${zoneFilter.label}`
                    : `แสดงเฉพาะแจ้งเตือนในขอบเขต: ${formatAdminAreaScope(adminAccess?.area_scope)}`}
                </Text>
                <Text style={[styles.notifInboxSub, { color: '#64748B', marginTop: 2 }]}>
                  เมื่อเปิดดูและปิดหน้าต่างนี้ ระบบจะล้างสถานะ "ยังไม่อ่าน" ในมุมมองนี้ให้อัตโนมัติ
                </Text>
              </View>
              <TouchableOpacity
                onPress={closeNotifModal}
                style={styles.notifCloseBtn}
              >
                <TabIcon name="close" size={18} color="#475569" />
              </TouchableOpacity>
            </View>

            {unreadNotifsCount > 0 && (
              <TouchableOpacity
                style={styles.markAllReadBtn}
                onPress={async () => {
                  await AdminNotificationService.markAllAsReadForAdmin(adminAccess);
                  await loadDashboard();
                }}
              >
                <Text style={styles.markAllReadText}>
                  ✓ ทำเครื่องหมายว่าอ่านแล้วทั้งหมด ({unreadNotifsCount})
                </Text>
              </TouchableOpacity>
            )}

            <ScrollView style={{ maxHeight: 460 }}>
              {scopedNotifications.length === 0 ? (
                <View style={styles.notifEmptyBox}>
                  <TabIcon name="bell" size={32} color="#52525B" />
                  <Text style={styles.notifEmptyTitle}>ไม่มีแจ้งเตือนสำหรับโซนของคุณในขณะนี้</Text>
                  <Text style={styles.notifEmptySub}>
                    ระบบจะแจ้งเตือนเฉพาะรายการที่เกิดขึ้นในโซนที่คุณรับผิดชอบเท่านั้น
                  </Text>
                </View>
              ) : (
                scopedNotifications.map((item) => {
                  const zoneTag =
                    item.geo?.district_name ||
                    item.geo?.province_name ||
                    item.geo?.zone_name ||
                    'ทั่วไป';
                  return (
                    <TouchableOpacity
                      key={item.id}
                      style={[styles.notifItemRow, !item.is_read && styles.notifItemUnread]}
                      onPress={async () => {
                        await AdminNotificationService.markAsReadForAdmin(adminAccess, item.id);
                        setNotifModalVisible(false);
                        await loadDashboard();
                        if (item.action_url) {
                          router.push(item.action_url as any);
                        }
                      }}
                      activeOpacity={0.85}
                    >
                      <View style={styles.notifItemTop}>
                        <View style={styles.notifZonePill}>
                          <Text style={styles.notifZonePillText}>📍 {zoneTag}</Text>
                        </View>
                        <Text style={styles.notifItemTime}>
                          {new Date(item.created_at).toLocaleString('th-TH', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </Text>
                      </View>
                      <Text style={styles.notifItemTitle}>{item.title}</Text>
                      <Text style={styles.notifItemBody}>{item.body}</Text>
                      {!item.is_read && (
                        <Text style={styles.notifItemUnreadBadge}>● ยังไม่อ่าน • แตะเพื่อดำเนินการ</Text>
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Zone Unlock Modal (6 Regions, 77 Provinces, 930 Districts) */}
      <ZoneUnlockModal
        visible={showZoneUnlockModal}
        onClose={() => {
          setShowZoneUnlockModal(false);
          loadDashboard();
        }}
      />

      {/* Super Admin GP & Platform Fee Settings Modal */}
      <SuperAdminFeeSettingsModal
        visible={showFeeSettingsModal}
        onClose={() => {
          setShowFeeSettingsModal(false);
          loadDashboard();
        }}
        adminAccess={adminAccess}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoBadge: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  logoText: {
    color: '#000000',
    fontSize: 22,
    fontWeight: '900',
  },
  brandTitle: {
    color: '#B45309',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1,
    marginRight: 8,
  },
  portalBadge: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  portalText: {
    color: '#B45309',
    fontSize: 13,
    fontWeight: '800',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#475569',
    fontSize: 13,
    marginTop: 12,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  newMerchantNotificationBanner: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
  },
  newMerchantNotifTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  newMerchantBadge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  newMerchantBadgeText: {
    color: '#000000',
    fontSize: 11,
    fontWeight: '900',
  },
  newMerchantNotifTime: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },
  newMerchantNotifTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 4,
  },
  newMerchantNotifSub: {
    color: '#B45309',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  newMerchantNotifInfo: {
    color: '#475569',
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 10,
  },
  newMerchantNotifFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  newMerchantNotifPill: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  newMerchantNotifPillText: {
    color: '#334155',
    fontSize: 11,
  },
  newMerchantNotifBtn: {
    backgroundColor: '#4ADE80',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  newMerchantNotifBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '900',
  },
  alertCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  alertHeader: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  categoryAlertRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  categoryAlertRowGreen: {
    backgroundColor: '#F1F5F9',
  },
  categoryAlertRowOrange: {
    backgroundColor: '#F1F5F9',
  },
  categoryAlertRowAmber: {
    backgroundColor: '#F1F5F9',
  },
  categoryAlertRowGold: {
    backgroundColor: '#F1F5F9',
  },
  categoryAlertRowBlue: {
    backgroundColor: '#F1F5F9',
  },
  categoryIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryAlertTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  categoryAlertSub: {
    fontSize: 11,
    color: '#334155',
    marginTop: 3,
  },
  categoryAlertSubMuted: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 3,
  },
  categoryAlertBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  categoryAlertBadgeActive: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    borderWidth: 1.5,
  },
  categoryAlertBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  categoryAlertBadgeTextActive: {
    color: '#0F172A',
    fontWeight: '800',
  },
  badgeGreen: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    borderWidth: 1.5,
  },
  badgeOrange: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    borderWidth: 1.5,
  },
  badgeAmber: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    borderWidth: 1.5,
  },
  badgeGold: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    borderWidth: 1.5,
  },
  badgeBlue: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    borderWidth: 1.5,
  },
  badgeInactive: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    borderWidth: 1,
  },
  alertRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  alertLabel: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '600',
    flex: 1,
  },
  alertBadge: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  alertBadgeHighlight: {
    backgroundColor: '#EF4444',
  },
  alertBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  alertBadgeTextHighlight: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
  alertDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 12,
  },
  todayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  viewBreakdownHeaderBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  viewBreakdownHeaderText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '800',
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  statCardClickable: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  statClickHint: {
    fontSize: 10,
    fontWeight: '700',
    color: '#B45309',
    marginTop: 6,
  },
  statIcon: {
    fontSize: 20,
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 12,
    color: '#475569',
    marginBottom: 4,
    textAlign: 'center',
  },
  statVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    textAlign: 'center',
  },
  fleetRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  fleetCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
  },
  fleetIcon: {
    fontSize: 26,
    marginRight: 10,
  },
  fleetVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  fleetLabel: {
    fontSize: 13,
    color: '#64748B',
  },
  monthlyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  monthlyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 12,
  },
  monthlyGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  monthlySub: {
    fontSize: 13,
    color: '#475569',
    marginBottom: 4,
  },
  monthlyAmount: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
  },
  ordersSection: {
    marginTop: 6,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    height: 46,
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    color: '#0F172A',
    fontSize: 14,
  },
  searchBtn: {
    padding: 6,
  },
  orderItemCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  orderItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  orderItemNo: {
    fontSize: 15,
    fontWeight: '800',
    color: '#B45309',
  },
  orderStatusBadge: {
    backgroundColor: '#F8FAFC',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  orderStatusText: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '700',
  },
  orderItemShop: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 2,
  },
  orderItemCust: {
    fontSize: 13,
    color: '#64748B',
  },
  orderItemDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 10,
  },
  orderItemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  orderItemAmount: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '700',
  },
  orderItemGp: {
    fontSize: 12,
    color: '#15803D',
    fontWeight: '700',
  },
  logoutButton: {
    marginTop: 20,
    marginBottom: 30,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    color: '#EF4444',
    fontSize: 15,
    fontWeight: '800',
  },
  mapPillBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  mapPillText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '700',
  },
  liveTrackingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    gap: 12,
  },
  liveTrackingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  livePulseDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#22C55E',
  },
  liveTrackingTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  liveBadgeOnline: {
    backgroundColor: '#15803D',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  liveBadgeOnlineText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  liveTrackingSubtitle: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  liveTrackingActionBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    alignSelf: 'center',
  },
  liveTrackingActionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  modalSafeContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#0F172A',
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    fontSize: 16,
    color: '#0F172A',
    fontWeight: '700',
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  tabTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  modalBody: {
    flex: 1,
    padding: 16,
  },
  mapFrameCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 16,
  },
  mapFrameHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  mapPinIcon: {
    fontSize: 22,
  },
  mapTargetTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  mapCoordsText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  openExternalMapBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#38BDF8',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  openExternalMapText: {
    color: '#0369A1',
    fontSize: 12,
    fontWeight: '800',
  },
  nativeMapPlaceholder: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nativeMapTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 4,
  },
  nativeMapDesc: {
    color: '#475569',
    fontSize: 12,
    marginBottom: 14,
  },
  openExternalMapBtnLarge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  openExternalMapTextLarge: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
  },
  fleetListSection: {
    marginTop: 4,
  },
  listSectionHeader: {
    marginBottom: 10,
  },
  listSectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  listSectionHint: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  itemCardSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#F8FAFC',
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  riderAvatarBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shopAvatarBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  riderAvatarText: {
    fontSize: 18,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  itemMeta: {
    fontSize: 12,
    color: '#475569',
    marginTop: 1,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPillGreen: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  statusPillYellow: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  statusPillRed: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  statusPillTextGreen: {
    color: '#15803D',
  },
  statusPillTextYellow: {
    color: '#B45309',
  },
  statusPillTextRed: {
    color: '#DC2626',
  },
  itemTelemetryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 4,
  },
  itemTelemetryText: {
    fontSize: 12,
    color: '#334155',
    flex: 1,
  },
  telemetryBadges: {
    flexDirection: 'row',
    gap: 6,
  },
  telemetryTag: {
    fontSize: 11,
    color: '#475569',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  itemDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 10,
  },
  itemActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnMap: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  actionBtnActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEF9C3',
  },
  actionBtnTextActive: {
    color: '#B45309',
    fontWeight: '800',
  },
  resetFocusBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  resetFocusText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  actionBtnExternal: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  actionBtnMessage: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  actionBtnCall: {
    backgroundColor: '#EDE9FE',
    borderWidth: 1,
    borderColor: '#6366F1',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  actionBtnTextMessage: {
    fontSize: 12,
    fontWeight: '800',
    color: '#15803D',
  },
  actionBtnTextCall: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4338CA',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  dispatchModalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    maxHeight: '90%',
  },
  dispatchModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  dispatchModalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#0F172A',
  },
  dispatchModalSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  targetRiderCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  targetRiderName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  targetRiderMeta: {
    fontSize: 12,
    color: '#475569',
    marginTop: 1,
  },
  targetRiderLocation: {
    fontSize: 12,
    color: '#15803D',
    marginTop: 2,
    fontWeight: '600',
  },
  quickChipTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  quickChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  quickChipText: {
    fontSize: 12,
    color: '#334155',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  messageTextInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 12,
    color: '#0F172A',
    fontSize: 14,
    minHeight: 70,
    textAlignVertical: 'top',
    marginBottom: 12,
  },
  sendDispatchBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  sendDispatchBtnDisabled: {
    opacity: 0.5,
  },
  sendDispatchText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  historyTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
  },
  historyList: {
    maxHeight: 140,
  },
  emptyHistoryText: {
    fontSize: 12,
    color: '#64748B',
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 12,
  },
  historyItem: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    borderLeftWidth: 3,
    borderLeftColor: '#FACC15',
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  historySender: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
  },
  historyTime: {
    fontSize: 10,
    color: '#64748B',
  },
  historyText: {
    fontSize: 12,
    color: '#0F172A',
  },
  viewModeRow: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 8,
  },
  viewModeBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewModeBtnActive: {
    backgroundColor: '#F1F5F9',
    borderColor: '#FACC15',
  },
  viewModeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  viewModeTextActive: {
    color: '#B45309',
    fontWeight: '800',
  },
  actionBtnSetLoc: {
    backgroundColor: '#DBEAFE',
    borderWidth: 1,
    borderColor: '#818CF8',
  },
  actionBtnTextSetLoc: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4338CA',
  },
  setLocModalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    maxHeight: '92%',
  },
  presetChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  presetChipText: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '600',
  },
  stepGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  stepBtn: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  inputsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  coordTextInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#0F172A',
    fontSize: 14,
    marginBottom: 10,
  },
  saveLocBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    marginBottom: 8,
  },
  saveLocBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  breakdownModalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    width: '95%',
    maxWidth: 820,
    maxHeight: '90%',
    padding: 20,
  },
  breakdownHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  breakdownTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0F172A',
  },
  breakdownSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 3,
  },
  breakdownKpiBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginVertical: 10,
    justifyContent: 'space-around',
    gap: 8,
  },
  breakdownKpiItem: {
    alignItems: 'center',
    minWidth: 120,
    flex: 1,
  },
  breakdownKpiLabel: {
    fontSize: 11,
    color: '#475569',
  },
  breakdownKpiVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    marginTop: 2,
  },
  breakdownKpiDivider: {
    width: 1,
    backgroundColor: '#F1F5F9',
  },
  netPayoutCallout: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  netPayoutCalloutText: {
    fontSize: 12,
    color: '#334155',
    textAlign: 'center',
  },
  breakdownControlsRow: {
    gap: 8,
    marginBottom: 10,
  },
  breakdownSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
  },
  breakdownSearchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
  },
  breakdownFilterTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  filterChipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
  },
  filterChipTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  breakdownListScroll: {
    maxHeight: 460,
  },
  emptyBreakdown: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  emptyBreakdownText: {
    fontSize: 14,
    color: '#475569',
  },
  shopBreakdownCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  shopBreakdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shopBreakdownIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shopBreakdownName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  shopBreakdownMeta: {
    fontSize: 12,
    color: '#475569',
    marginTop: 1,
  },
  shopBreakdownAddress: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  gpRateBadge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  gpRateText: {
    color: '#B45309',
    fontSize: 10,
    fontWeight: '800',
  },
  shopMetricsStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 10,
    marginVertical: 10,
    justifyContent: 'space-between',
    gap: 8,
  },
  shopMetricCol: {
    minWidth: 110,
    flex: 1,
  },
  shopMetricLabel: {
    fontSize: 11,
    color: '#475569',
  },
  shopMetricVal: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
  },
  toggleOrdersBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
  },
  toggleOrdersText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '800',
  },
  shopOrdersContainer: {
    marginTop: 10,
    gap: 8,
  },
  orderDetailCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
  },
  orderDetailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  orderNoBold: {
    fontSize: 13,
    fontWeight: '800',
    color: '#B45309',
  },
  orderPlacedTime: {
    fontSize: 11,
    color: '#475569',
  },
  bdOrderStatusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  bdOrderStatusBadgeGreen: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  bdOrderStatusBadgeYellow: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  bdOrderStatusBadgeBlue: {
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#0284C7',
  },
  bdOrderStatusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  bdOrderStatusBadgeTextGreen: {
    color: '#15803D',
  },
  bdOrderStatusBadgeTextYellow: {
    color: '#B45309',
  },
  bdOrderStatusBadgeTextBlue: {
    color: '#0369A1',
  },
  orderCustomerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 3,
  },
  orderCustomerText: {
    fontSize: 11,
    color: '#334155',
  },
  orderRiderText: {
    fontSize: 11,
    color: '#475569',
  },
  orderAddressText: {
    fontSize: 11,
    color: '#64748B',
    marginBottom: 6,
  },
  orderItemsList: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 6,
    marginVertical: 4,
  },
  orderItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 1,
  },
  orderItemBullet: {
    color: '#B45309',
    fontWeight: '900',
  },
  orderItemName: {
    fontSize: 12,
    color: '#0F172A',
  },
  orderItemOptions: {
    fontSize: 11,
    color: '#475569',
  },
  orderItemPrice: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  orderFinRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  orderFinText: {
    fontSize: 11,
    color: '#475569',
  },
  orderFinBold: {
    fontWeight: '800',
    color: '#0F172A',
  },
  breakdownFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  breakdownCloseBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 22,
  },
  breakdownCloseBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },

  // Monthly Performance Hero & 1-Year History Modal Styles
  annualOverviewCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#38BDF8',
    marginBottom: 16,
  },
  annualStatusPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#059669',
  },
  annualStatusPillText: {
    color: '#047857',
    fontSize: 10,
    fontWeight: '800',
  },
  annualOverviewGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  annualOverviewCol: {
    flex: 1,
    minWidth: 70,
  },
  annualOverviewLabel: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
  },
  annualOverviewVal: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  annualOverviewSub: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '500',
  },
  monthlyCardClickable: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  monthlyHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    flexWrap: 'wrap',
    gap: 8,
  },
  monthlyLiveTag: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  monthlyLiveTagText: {
    color: '#B45309',
    fontSize: 10,
    fontWeight: '800',
  },
  monthlyClickBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  monthlyClickBadgeText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  monthlySubNote: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  monthlyModalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    width: '100%',
    maxWidth: 840,
    height: '88%',
    maxHeight: '92%',
    padding: 20,
    overflow: 'hidden',
  },
  monthlyModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  monthlyModalTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0F172A',
  },
  monthlyModalSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 4,
    lineHeight: 18,
  },
  annualBadge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#EAB308',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  annualBadgeText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  monthlyModalScroll: {
    flex: 1,
  },
  annualHeroCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 16,
  },
  annualHeroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  annualHeroTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  annualGrowthPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  annualGrowthText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },
  annualStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  annualStatBox: {
    flex: 1,
    alignItems: 'center',
  },
  annualStatDivider: {
    width: 1,
    height: 36,
    backgroundColor: '#F1F5F9',
  },
  annualStatLabel: {
    fontSize: 11,
    color: '#475569',
    marginBottom: 2,
  },
  annualStatVal: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F172A',
  },
  annualStatHint: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
  },
  chartContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chartHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    flexWrap: 'wrap',
    gap: 6,
  },
  chartTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#334155',
  },
  chartPeakHint: {
    fontSize: 11,
    color: '#B45309',
    fontWeight: '700',
  },
  chartBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    minHeight: 128,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 4,
  },
  chartBarCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  barValText: {
    fontSize: 9,
    color: '#64748B',
    marginBottom: 2,
  },
  barValTextActive: {
    color: '#B45309',
    fontWeight: '800',
  },
  barTrack: {
    width: '100%',
    maxWidth: 24,
    height: 70,
    backgroundColor: '#F8FAFC',
    borderRadius: 4,
    justifyContent: 'flex-end',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  barFill: {
    width: '100%',
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  barFillActive: {
    backgroundColor: '#FACC15',
  },
  barFillInactive: {
    backgroundColor: '#38BDF8',
    opacity: 0.7,
  },
  barMonthLabel: {
    fontSize: 10,
    color: '#475569',
    marginTop: 4,
  },
  barMonthLabelActive: {
    color: '#B45309',
    fontWeight: '800',
  },
  barYearLabel: {
    fontSize: 8,
    color: '#52525B',
  },
  monthPillsSection: {
    marginBottom: 16,
  },
  monthPillsTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#475569',
    marginBottom: 8,
  },
  monthPillsScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 4,
  },
  monthPill: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  monthPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  monthPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  monthPillTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  monthDetailsCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 16,
  },
  monthDetailsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    flexWrap: 'wrap',
    gap: 8,
  },
  monthDetailsTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  monthDetailsSub: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
  },
  currentMonthBadge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#EAB308',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  currentMonthBadgeText: {
    color: '#B45309',
    fontSize: 10,
    fontWeight: '800',
  },
  momBadge: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  momBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },
  monthKpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  monthKpiBox: {
    flex: 1,
    minWidth: 150,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
  },
  monthKpiIcon: {
    fontSize: 18,
    marginBottom: 4,
  },
  monthKpiLabel: {
    fontSize: 11,
    color: '#475569',
    marginBottom: 4,
  },
  monthKpiVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  monthKpiSub: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
  },
  weeklySection: {
    marginTop: 8,
    marginBottom: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  subSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  subSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
  },
  subSectionHint: {
    fontSize: 11,
    color: '#64748B',
  },
  weeklyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  weekCard: {
    flex: 1,
    minWidth: 140,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
  },
  weekHeader: {
    marginBottom: 6,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  weekName: {
    fontSize: 11,
    fontWeight: '800',
    color: '#B45309',
  },
  weekDates: {
    fontSize: 9,
    color: '#64748B',
  },
  weekRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginVertical: 2,
  },
  weekMetricLabel: {
    fontSize: 10,
    color: '#475569',
  },
  weekMetricVal: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F172A',
  },
  shopsMonthlySection: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  monthlyShopCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 10,
  },
  monthlyShopHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  monthlyShopInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  monthlyShopAvatar: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthlyShopName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  monthlyShopCat: {
    fontSize: 10,
    color: '#64748B',
  },
  monthlyShopSharePill: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  monthlyShopShareText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B45309',
  },
  shareTrack: {
    height: 4,
    backgroundColor: '#F8FAFC',
    borderRadius: 2,
    marginBottom: 8,
    overflow: 'hidden',
  },
  shareFill: {
    height: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 2,
  },
  monthlyShopFinanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  financeCol: {
    flex: 1,
  },
  financeLabel: {
    fontSize: 10,
    color: '#64748B',
    marginBottom: 2,
  },
  financeVal: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  monthlyModalFooter: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    marginTop: 8,
  },
  monthlyCloseBtn: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  monthlyCloseBtnText: {
    color: '#0F172A',
    fontWeight: '800',
    fontSize: 13,
  },

  // Withdrawal Banner & Modal Styles
  withdrawalBanner: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  withdrawalBannerActive: {
    borderColor: '#FACC15',
    backgroundColor: '#F8FAFC',
  },
  withdrawalBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  withdrawalIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  withdrawalBannerTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F172A',
  },
  withdrawalPendingBadge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  withdrawalPendingBadgeText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#000000',
  },
  withdrawalCompletedBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  withdrawalCompletedBadgeText: {
    fontSize: 10,
    color: '#475569',
  },
  withdrawalBannerSubtitle: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
  },
  withdrawalBannerRightBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  withdrawalBannerRightBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#B45309',
  },
  withdrawalModalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    height: '88%',
    maxHeight: '92%',
    padding: 16,
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 760 : undefined,
    alignSelf: 'center',
    overflow: 'hidden',
  },
  onDemandTag: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  onDemandTagText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#B45309',
  },
  withdrawalSummaryGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  withdrawalSummaryCard: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  withdrawalSummaryLabel: {
    fontSize: 11,
    color: '#475569',
    marginBottom: 4,
  },
  withdrawalSummaryVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  withdrawalSummarySub: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
  },
  withdrawalFilterTabs: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
  },
  withdrawalFilterTab: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 7,
  },
  withdrawalFilterTabActive: {
    backgroundColor: '#F1F5F9',
  },
  withdrawalFilterTabText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  withdrawalFilterTabTextActive: {
    color: '#0F172A',
    fontWeight: '800',
  },
  withdrawalTypeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 12,
  },
  withdrawalTypeLabel: {
    fontSize: 11,
    color: '#64748B',
  },
  withdrawalTypePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  withdrawalTypePillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  withdrawalTypePillText: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '600',
  },
  withdrawalTypePillTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  emptyWithdrawalBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    paddingHorizontal: 20,
  },
  emptyWithdrawalText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 4,
  },
  emptyWithdrawalSub: {
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
  },
  withdrawalItemCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 12,
  },
  withdrawalCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  rolePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  rolePillRider: {
    backgroundColor: '#DBEAFE',
    borderColor: '#06B6D4',
  },
  rolePillMerchant: {
    backgroundColor: '#FEF9C3',
    borderColor: '#F59E0B',
  },
  rolePillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  rolePillTextRider: {
    color: '#0E7490',
  },
  rolePillTextMerchant: {
    color: '#B45309',
  },
  withdrawalRequesterName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  withdrawalRequesterSub: {
    fontSize: 11,
    color: '#475569',
    marginTop: 1,
  },
  withdrawalStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  withdrawalStatusPending: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  withdrawalStatusCompleted: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#4ADE80',
  },
  withdrawalStatusRejected: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  withdrawalStatusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  withdrawalStatusTextPending: {
    color: '#B45309',
  },
  withdrawalStatusTextCompleted: {
    color: '#15803D',
  },
  withdrawalStatusTextRejected: {
    color: '#EF4444',
  },
  withdrawalCardBody: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    gap: 12,
  },
  withdrawalAmountCol: {
    flex: 1,
  },
  withdrawalAmountLabel: {
    fontSize: 10,
    color: '#64748B',
    marginBottom: 2,
  },
  withdrawalAmountValue: {
    fontSize: 20,
    fontWeight: '900',
    color: '#B45309',
  },
  withdrawalDateText: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 4,
  },
  withdrawalBankCol: {
    flex: 1.2,
    borderLeftWidth: 1,
    borderLeftColor: '#E2E8F0',
    paddingLeft: 12,
  },
  withdrawalBankLabel: {
    fontSize: 10,
    color: '#64748B',
    marginBottom: 2,
  },
  withdrawalBankName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  withdrawalAccountNo: {
    fontSize: 13,
    fontWeight: '900',
    color: '#15803D',
    letterSpacing: 0.5,
    marginTop: 2,
  },
  withdrawalAccountHolder: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
  },
  completedDetailBox: {
    backgroundColor: '#DCFCE7',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#86EFAC',
    marginBottom: 8,
  },
  completedRefText: {
    fontSize: 12,
    color: '#0F172A',
  },
  completedTimeText: {
    fontSize: 10,
    color: '#475569',
    marginTop: 2,
  },
  adminNoteText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  rejectedDetailBox: {
    backgroundColor: '#FEE2E2',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    marginBottom: 8,
  },
  rejectedReasonText: {
    fontSize: 12,
    color: '#EF4444',
    fontWeight: '600',
  },
  rejectedRefundNotice: {
    fontSize: 10,
    color: '#475569',
    marginTop: 2,
  },
  withdrawalActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  transferActionBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  transferActionBtnText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#000000',
  },
  rejectActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#EF4444',
    alignItems: 'center',
  },
  rejectActionBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#EF4444',
  },
  subModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  subModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    width: '100%',
    maxWidth: 480,
  },
  subModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  subModalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#0F172A',
  },
  subModalSubtitle: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
  },
  subModalContentBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  subModalDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  subModalDetailLabel: {
    fontSize: 12,
    color: '#64748B',
  },
  subModalDetailVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  subModalAmountHero: {
    alignItems: 'center',
    paddingVertical: 12,
    marginVertical: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  subModalAmountHeroLabel: {
    fontSize: 11,
    color: '#475569',
    marginBottom: 2,
  },
  subModalAmountHeroVal: {
    fontSize: 26,
    fontWeight: '900',
    color: '#B45309',
  },
  inputFieldLabel: {
    fontSize: 11,
    color: '#475569',
    marginTop: 8,
    marginBottom: 4,
  },
  subModalInput: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    color: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
  },
  subModalBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  subModalCancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  subModalCancelText: {
    color: '#0F172A',
    fontWeight: '700',
    fontSize: 13,
  },
  subModalConfirmBtn: {
    flex: 1.5,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: '#FACC15',
    alignItems: 'center',
  },
  subModalConfirmText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
  },
  roleZoneBanner: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 16,
  },
  roleZoneHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  roleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    marginBottom: 6,
  },
  roleSubPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  roleSubPillOwner: {
    backgroundColor: '#FACC15',
  },
  roleSubPillVerifier: {
    backgroundColor: '#0284C7',
  },
  roleSubPillSupport: {
    backgroundColor: '#059669',
  },
  roleSubPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  roleZoneName: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  roleZoneScopeText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  roleZoneSubHint: {
    color: '#475569',
    fontSize: 11,
    lineHeight: 16,
  },
  roleQuickActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  roleQuickBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FACC15',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  roleQuickBtnPrimaryText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '900',
  },
  roleQuickBtnDark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  roleQuickBtnDarkText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  notifBellBtn: {
    position: 'relative',
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifBellBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#EF4444',
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  notifBellBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '900',
  },
  zoneUnreadToastCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#D97706',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  zoneUnreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#FACC15',
  },
  zoneUnreadTitle: {
    color: '#B45309',
    fontSize: 13,
    fontWeight: '800',
  },
  zoneUnreadSub: {
    color: '#0F172A',
    fontSize: 11,
    marginTop: 2,
  },
  zoneUnreadAction: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '800',
  },
  notifInboxCard: {
    width: '92%',
    maxWidth: 540,
    backgroundColor: '#F8FAFC',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    gap: 12,
  },
  notifInboxHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  notifInboxTitle: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: '900',
  },
  notifInboxSub: {
    color: '#475569',
    fontSize: 12,
    marginTop: 3,
  },
  notifCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  markAllReadBtn: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  markAllReadText: {
    color: '#15803D',
    fontSize: 12,
    fontWeight: '800',
  },
  notifEmptyBox: {
    alignItems: 'center',
    paddingVertical: 32,
    gap: 8,
  },
  notifEmptyTitle: {
    color: '#334155',
    fontSize: 14,
    fontWeight: '800',
  },
  notifEmptySub: {
    color: '#64748B',
    fontSize: 12,
    textAlign: 'center',
  },
  notifItemRow: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 8,
    gap: 4,
  },
  notifItemUnread: {
    backgroundColor: '#F8FAFC',
    borderColor: '#FDE047',
  },
  notifItemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  notifZonePill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  notifZonePillText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '700',
  },
  notifItemTime: {
    color: '#64748B',
    fontSize: 11,
  },
  notifItemTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  notifItemBody: {
    color: '#334155',
    fontSize: 12,
    lineHeight: 17,
  },
  notifItemUnreadBadge: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
    marginTop: 2,
  },
  // Clean Option A Admin Control Hub Styles (Exact sibling of Merchant Store Hub)
  hubSafeContainer: {
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  hubTopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  hubTopHeaderLeft: {
    flex: 1,
    paddingRight: 10,
  },
  hubAdminTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  hubZonePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: MERCHANT_COLORS.emeraldBg,
  },
  hubZoneDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: MERCHANT_COLORS.emeraldLight,
  },
  hubZonePillText: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.emerald,
    ...makeFontStyle('700'),
  },
  hubHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hubCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  hubCircleBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: MERCHANT_COLORS.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hubCircleBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    ...makeFontStyle('800'),
  },
  hubScroll: {
    flex: 1,
  },
  hubScrollContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 14,
  },
  hubHeroCard: {
    backgroundColor: MERCHANT_COLORS.navy,
    borderRadius: MERCHANT_RADIUS.xl,
    padding: 18,
    overflow: 'hidden',
  },
  hubHeroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    rowGap: 6,
    marginBottom: 14,
  },
  hubHeroGoldPill: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 1,
    maxWidth: '100%',
  },
  hubHeroGoldPillText: {
    fontSize: 11,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  hubHeroMetaText: {
    fontSize: 11,
    color: '#94A3B8',
    flexShrink: 1,
    ...makeFontStyle('600'),
  },
  hubMorningRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  hubMorningCol: {
    flex: 1,
  },
  hubMorningLabel: {
    fontSize: 11.5,
    color: '#94A3B8',
    ...makeFontStyle('600'),
  },
  hubMorningVal: {
    fontSize: 18,
    color: '#FFFFFF',
    marginTop: 4,
    ...makeFontStyle('900'),
  },
  hubMorningUnit: {
    fontSize: 12,
    color: '#CBD5E1',
    ...makeFontStyle('600'),
  },
  hubMorningHint: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 3,
    ...makeFontStyle('500'),
  },
  hubHeroBottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    gap: 8,
  },
  hubHeroBottomText: {
    fontSize: 12,
    color: '#CBD5E1',
    ...makeFontStyle('600'),
  },
  hubHeroBottomAction: {
    fontSize: 12,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  hubGridCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.xl,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    paddingVertical: 18,
    paddingHorizontal: 8,
  },
  hubGridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  hubGridItem: {
    width: '25%',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 4,
  },
  hubTileBox: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 7,
    position: 'relative',
  },
  hubTileBadge: {
    position: 'absolute',
    top: -6,
    right: -8,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hubTileBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...makeFontStyle('800'),
  },
  hubTileLabel: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textPrimary,
    textAlign: 'center',
    lineHeight: 15,
    ...makeFontStyle('700'),
  },
  hubFooterStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  hubFooterLogoD: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: MERCHANT_COLORS.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hubFooterLogoDText: {
    fontSize: 16,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  hubFooterTitle: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  hubFooterSub: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  hubFooterChevron: {
    fontSize: 18,
    color: MERCHANT_COLORS.textSubtle,
    ...makeFontStyle('700'),
  },
});
