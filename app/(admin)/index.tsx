import React, { useEffect, useState, useRef, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  AppState,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Modal,
  Alert,
  Linking,
  Keyboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import {
  getDefaultAdminRoute,
  isAllowedAdminPathname,
  isKnownAdminRoutePathname,
} from '../../src/utils/adminRoleGuard';
import { DemoStore } from '../../src/services/demoStore';
import { listAdminRefundRequests } from '../../src/services/orderService';
import { FleetService, FleetRider, FleetShop, DispatchMessage } from '../../src/services/fleetService';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import { AnimatedBellBadge } from '../../src/components/DumriNumberMotions';
import { GrabVehicleIcon } from '../../src/components/GrabVehicleIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { DumriMapWebView } from '../../src/components/DumriMapWebView';
import { ZoneUnlockModal } from '../../src/components/ZoneUnlockModal';
import { SuperAdminFeeSettingsModal } from '../../src/components/SuperAdminFeeSettingsModal';
import { PlatformSettingsService } from '../../src/services/platformSettingsService';
import { MERCHANT_COLORS, MERCHANT_RADIUS, MERCHANT_SHADOW } from '../../src/constants/merchantTheme';
import { makeFontStyle } from '../../src/theme/typography';
import { showAlert } from '../../src/utils/alert';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { switchModalSafely } from '../../src/utils/modalTransition';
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
  THAI_PROVINCES,
  THAI_REGIONS,
  doesLocationMatchFleetMapScope,
  doesLocationMatchZoneFilter,
  doesOrderMatchZoneFilter,
  formatAdminAreaScope,
  getProvinceByCode,
  isLocationInAdminScope,
  resolveFleetMapScopeViewport,
  resolveGeographyFromInput,
} from '../../src/constants/thaiGeography';
import { OperationalZoneService } from '../../src/services/operationalZoneService';
import {
  SuperAdminZoneFilterBar,
  useSuperAdminZoneFilter,
} from '../../src/components/SuperAdminZoneFilterBar';
import {
  calculatePlatformRevenueBreakdown,
  mapLaundryOrderToRevenueInput,
  type RevenueOrderInput,
  type RevenuePeriodFilter,
} from '../../src/utils/platformRevenueBreakdown';
import { SuperAdminZoneFilterService } from '../../src/services/superAdminZoneFilterService';
import {
  CloudWatchdogService,
  type CloudWatchdogStatus,
  type CloudWatchdogSuspendedAccount,
} from '../../src/services/cloudWatchdogService';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { resolveAdminMapShopVisual } from '../../src/constants/storeCategories';
import { getMerchantGpTier } from '../../src/utils/pricing';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';

type AdminDashboardSnapshot = {
  stats: {
    today_active_users: number;
    today_orders: number;
    today_gmv: number;
    today_revenue: number;
    month_orders: number;
    month_gmv: number;
    month_revenue: number;
    year_orders: number;
    year_gmv: number;
    year_gross_revenue: number;
    year_tax: number;
    year_net: number;
    online_riders: number;
    open_merchants: number;
    pending_approvals: number;
    problem_orders: number;
    unpaid_slips: number;
  };
  revenueOrders: RevenueOrderInput[];
  recentOrders: any[];
  pendingMerchantsCount: number;
  pendingRidersCount: number;
  pendingMerchantEditsCount: number;
  pendingRiderEditsCount: number;
  latestPendingMerchant: any | null;
  latestPendingRider: any | null;
  latestPendingMerchantEdit: any | null;
  latestPendingRiderEdit: any | null;
  openComplaintsCount: number;
  latestOpenComplaint: ComplaintTicket | null;
  pendingTopupsCount: number;
  pendingRefundsCount: number;
  openSosCount: number;
  watchdogStatus: CloudWatchdogStatus | null;
  scopedNotifications: AdminNotification[];
  pendingWithdrawalSummary: {
    count: number;
    totalAmount: number;
    riderCount: number;
    merchantCount: number;
  };
};

const adminDashboardCache = new Map<string, AdminDashboardSnapshot>();
registerScreenCacheClearer('adminDashboardCache', () => {
  adminDashboardCache.clear();
});

export default function AdminDashboardScreen() {
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ tab?: string }>();
  const { signOut, profile, adminAccess } = useAuth();
  const handledSlipsTabParamRef = useRef<string | null>(null);
  const rawRouteTab = Array.isArray(routeParams.tab) ? routeParams.tab[0] : routeParams.tab;
  useEffect(() => {
    if (rawRouteTab !== 'slips') {
      handledSlipsTabParamRef.current = null;
      return;
    }
    if (!adminAccess || handledSlipsTabParamRef.current === 'slips') return;
    if (isAllowedAdminPathname('/(admin)/verify', adminAccess)) {
      handledSlipsTabParamRef.current = 'slips';
      router.push('/(admin)/verify?tab=slips' as any);
    }
  }, [rawRouteTab, adminAccess, router]);
  const isInvestorOnly = adminAccess?.sub_role === 'investor';
  const isNotSuperAdmin = Boolean(adminAccess && adminAccess.sub_role !== 'super_admin');
  const sheetBottomPad = useSafeSheetPadding(16);
  const scrollRef = useRef<any>(null);
  const modalScrollRef = useRef<any>(null);
  const hasLoadedDashboardOnceRef = useRef(false);
  const hasCheckedExpiredDocsRef = useRef(false);
  const lastDashboardScopeKeyRef = useRef<string | null>(null);
  const lastBreakdownZoneKeyRef = useRef<string | null>(null);
  const lastMonthlyZoneKeyRef = useRef<string | null>(null);
  const [loadingBreakdown, setLoadingBreakdown] = useState(false);
  const [loadingMonthly, setLoadingMonthly] = useState(false);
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
  const [pendingTopupsCount, setPendingTopupsCount] = useState<number>(0);
  const [pendingRefundsCount, setPendingRefundsCount] = useState<number>(0);
  const [openSosCount, setOpenSosCount] = useState<number>(0);
  const [scopedNotifications, setScopedNotifications] = useState<AdminNotification[]>([]);
  const [notifModalVisible, setNotifModalVisible] = useState(false);

  const unreadNotifsCount = useMemo(
    () =>
      scopedNotifications.filter((n) =>
        adminAccess ? !n.is_read && !(Array.isArray(n.read_by_admin_ids) && n.read_by_admin_ids.includes(adminAccess.user_id)) : !n.is_read
      ).length,
    [scopedNotifications, adminAccess]
  );

  const closeNotifModal = async () => {
    setNotifModalVisible(false);
    const unreadIds = scopedNotifications
      .filter((n) =>
        adminAccess ? !n.is_read && !(Array.isArray(n.read_by_admin_ids) && n.read_by_admin_ids.includes(adminAccess.user_id)) : !n.is_read
      )
      .map((n) => n.id);
    if (unreadIds.length > 0 && adminAccess) {
      setScopedNotifications((prev) =>
        prev.map((n) =>
          unreadIds.includes(n.id)
            ? {
                ...n,
                is_read: true,
                read_by_admin_ids: Array.from(new Set([...(n.read_by_admin_ids || []), adminAccess.user_id])),
              }
            : n
        )
      );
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
  const canAppUsage = AdminManagementService.hasCapability(adminAccess, 'view_app_usage');
  const canVerify = AdminManagementService.hasCapability(adminAccess, 'verify_entities');
  const canWithdraw = AdminManagementService.hasCapability(adminAccess, 'approve_withdrawals');
  const canComplaints = AdminManagementService.hasCapability(adminAccess, 'handle_complaints');
  const canLedger = AdminManagementService.hasCapability(adminAccess, 'view_ledger');
  const canManageAdmins = AdminManagementService.hasCapability(adminAccess, 'manage_admins');
  const [stats, setStats] = useState({
    today_active_users: 0,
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
  const [watchdogStatus, setWatchdogStatus] = useState<CloudWatchdogStatus | null>(null);
  const [showWatchdogModal, setShowWatchdogModal] = useState(false);
  const [triggeringWatchdog, setTriggeringWatchdog] = useState(false);
  const [resolvingSuspendedId, setResolvingSuspendedId] = useState<number | null>(null);
  const [suspendActionNotes, setSuspendActionNotes] = useState<Record<number, string>>({});
  const watchdogActionLockRef = useRef(false);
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
  const [allScopedRiders, setAllScopedRiders] = useState<FleetRider[]>([]);
  const [allScopedShops, setAllScopedShops] = useState<FleetShop[]>([]);
  const [unlockedDistrictCodes, setUnlockedDistrictCodes] = useState<string[]>(
    () => OperationalZoneService.getCachedConfig().unlocked_districts || ['4611', '4109']
  );
  const [mapScopeKey, setMapScopeKey] = useState<string>('all_thailand');
  const [fleetPartnerSearch, setFleetPartnerSearch] = useState<string>('');
  const [fleetSearchDropdownOpen, setFleetSearchDropdownOpen] = useState<boolean>(false);
  const [fleetMapTouchActive, setFleetMapTouchActive] = useState<boolean>(false);
  const [fleetMapExpanded, setFleetMapExpanded] = useState<boolean>(false);
  const [lastFleetSyncText, setLastFleetSyncText] = useState<string>('');
  const [syncingFleetLive, setSyncingFleetLive] = useState<boolean>(false);
  const [mapHtmlSessionKey, setMapHtmlSessionKey] = useState<number>(0);
  const [showMapModal, setShowMapModal] = useState(false);
  const [mapTab, setMapTab] = useState<'all' | 'riders' | 'shops'>('riders');
  const [mapLayerMode, setMapLayerMode] = useState<'roadmap' | 'traffic' | 'satellite'>('roadmap');
  const [selectedRider, setSelectedRider] = useState<FleetRider | null>(null);
  const [selectedShop, setSelectedShop] = useState<FleetShop | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    type: 'rider' | 'shop';
    id: number;
    zoom?: number;
  } | null>(null);
  const fleetRefreshInFlightRef = useRef(false);
  const prevShowMapModalRef = useRef(false);
  const skipNextViewportFitRef = useRef(false);
  const mapOpenInitRef = useRef<{
    riders: FleetRider[];
    shops: FleetShop[];
    tab: 'all' | 'riders' | 'shops';
    viewport: ReturnType<typeof resolveFleetMapScopeViewport>;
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

  // Withdrawal summary count for dashboard badge (full approval UI lives in /(admin)/verify?tab=withdrawals)
  const [pendingWithdrawalSummary, setPendingWithdrawalSummary] = useState({
    count: 0,
    totalAmount: 0,
    riderCount: 0,
    merchantCount: 0,
  });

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
          String(s.shop_name || '').toLowerCase().includes(q) ||
          String(s.category || '').toLowerCase().includes(q) ||
          s.orders.some(
            (o) =>
              String(o.order_no || '').toLowerCase().includes(q) ||
              String(o.customer_name || '').toLowerCase().includes(q)
          )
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

  const openShopsCount = useMemo(() => {
    return shops.length > 0 ? shops.filter((s) => s.is_open).length : stats.open_merchants;
  }, [shops, stats.open_merchants]);

  const mapRiders = useMemo(() => {
    return allScopedRiders.filter((r) =>
      doesLocationMatchFleetMapScope(
        mapScopeKey,
        { address: r.location_name, lat: r.lat, lng: r.lng },
        unlockedDistrictCodes
      )
    );
  }, [allScopedRiders, mapScopeKey, unlockedDistrictCodes]);

  const mapShops = useMemo(() => {
    return allScopedShops.filter((s) =>
      doesLocationMatchFleetMapScope(
        mapScopeKey,
        { address: s.address, lat: s.lat, lng: s.lng },
        unlockedDistrictCodes
      )
    );
  }, [allScopedShops, mapScopeKey, unlockedDistrictCodes]);

  const mapOnlineRidersCount = useMemo(
    () => mapRiders.filter((r) => r.status !== 'offline').length,
    [mapRiders]
  );
  const mapOpenShopsCount = useMemo(
    () => mapShops.filter((s) => s.is_open).length,
    [mapShops]
  );

  const normalizedFleetQuery = useMemo(
    () =>
      fleetPartnerSearch
        .trim()
        .toLowerCase()
        .replace(/[\u0E48-\u0E4C]/g, '')
        .replace(/\s+/g, ' '),
    [fleetPartnerSearch]
  );
  const compactFleetQuery = useMemo(
    () => normalizedFleetQuery.replace(/[\s\-_]/g, ''),
    [normalizedFleetQuery]
  );

  const matchesFleetRider = (r: FleetRider) => {
    if (!normalizedFleetQuery) return true;
    const rawHay = `${r.name || ''} ${r.phone || ''} ${r.plate || ''} ${r.location_name || ''} ${r.current_order || ''} ${r.id || ''}`
      .toLowerCase()
      .replace(/[\u0E48-\u0E4C]/g, '')
      .replace(/\s+/g, ' ');
    if (rawHay.includes(normalizedFleetQuery)) return true;
    const compactHay = rawHay.replace(/[\s\-_]/g, '');
    return compactFleetQuery.length > 0 && compactHay.includes(compactFleetQuery);
  };

  const matchesFleetShop = (s: FleetShop) => {
    if (!normalizedFleetQuery) return true;
    const rawHay = `${s.name || ''} ${s.category || ''} ${s.phone || ''} ${s.address || ''} ${s.id || ''}`
      .toLowerCase()
      .replace(/[\u0E48-\u0E4C]/g, '')
      .replace(/\s+/g, ' ');
    if (rawHay.includes(normalizedFleetQuery)) return true;
    const compactHay = rawHay.replace(/[\s\-_]/g, '');
    return compactFleetQuery.length > 0 && compactHay.includes(compactFleetQuery);
  };

  const mapRiderIdSet = useMemo(() => new Set(mapRiders.map((r) => r.id)), [mapRiders]);
  const mapShopIdSet = useMemo(() => new Set(mapShops.map((s) => s.id)), [mapShops]);

  const displayedMapRiders = useMemo(() => {
    if (!normalizedFleetQuery) return mapRiders;
    const matched = allScopedRiders.filter(matchesFleetRider);
    return matched.sort((a, b) => {
      const aIn = mapRiderIdSet.has(a.id) ? 0 : 1;
      const bIn = mapRiderIdSet.has(b.id) ? 0 : 1;
      if (aIn !== bIn) return aIn - bIn;
      const aOn = a.status !== 'offline' ? 0 : 1;
      const bOn = b.status !== 'offline' ? 0 : 1;
      return aOn - bOn;
    });
  }, [normalizedFleetQuery, compactFleetQuery, mapRiders, allScopedRiders, mapRiderIdSet]);

  const displayedMapShops = useMemo(() => {
    if (!normalizedFleetQuery) return mapShops;
    const matched = allScopedShops.filter(matchesFleetShop);
    return matched.sort((a, b) => {
      const aIn = mapShopIdSet.has(a.id) ? 0 : 1;
      const bIn = mapShopIdSet.has(b.id) ? 0 : 1;
      if (aIn !== bIn) return aIn - bIn;
      const aOpen = a.is_open ? 0 : 1;
      const bOpen = b.is_open ? 0 : 1;
      return aOpen - bOpen;
    });
  }, [normalizedFleetQuery, compactFleetQuery, mapShops, allScopedShops, mapShopIdSet]);

  const displayedOnlineRidersCount = useMemo(
    () => displayedMapRiders.filter((r) => r.status !== 'offline').length,
    [displayedMapRiders]
  );
  const displayedOpenShopsCount = useMemo(
    () => displayedMapShops.filter((s) => s.is_open).length,
    [displayedMapShops]
  );

  const fleetSearchSuggestions = useMemo(() => {
    if (!normalizedFleetQuery) return [] as Array<
      | { key: string; kind: 'rider'; rider: FleetRider; outsideScope: boolean }
      | { key: string; kind: 'shop'; shop: FleetShop; outsideScope: boolean }
    >;
    const riderItems = displayedMapRiders.map((rider) => ({
      key: `r-${rider.id}`,
      kind: 'rider' as const,
      rider,
      outsideScope: !mapRiderIdSet.has(rider.id),
    }));
    const shopItems = displayedMapShops.map((shop) => ({
      key: `s-${shop.id}`,
      kind: 'shop' as const,
      shop,
      outsideScope: !mapShopIdSet.has(shop.id),
    }));
    if (mapTab === 'riders') return [...riderItems, ...shopItems].slice(0, 6);
    if (mapTab === 'shops') return [...shopItems, ...riderItems].slice(0, 6);
    const mixed: Array<
      | { key: string; kind: 'rider'; rider: FleetRider; outsideScope: boolean }
      | { key: string; kind: 'shop'; shop: FleetShop; outsideScope: boolean }
    > = [];
    const maxLen = Math.max(riderItems.length, shopItems.length);
    for (let i = 0; i < maxLen && mixed.length < 6; i++) {
      if (i < riderItems.length) mixed.push(riderItems[i]);
      if (mixed.length < 6 && i < shopItems.length) mixed.push(shopItems[i]);
    }
    return mixed;
  }, [normalizedFleetQuery, displayedMapRiders, displayedMapShops, mapTab, mapRiderIdSet, mapShopIdSet]);

  const activeMapViewport = useMemo(
    () => resolveFleetMapScopeViewport(mapScopeKey, unlockedDistrictCodes),
    [mapScopeKey, unlockedDistrictCodes]
  );

  const selectedProvinceForMap = useMemo(() => {
    if (mapScopeKey.startsWith('province:')) {
      return getProvinceByCode(mapScopeKey.slice('province:'.length)) || null;
    }
    if (mapScopeKey.startsWith('district:')) {
      const dCode = mapScopeKey.slice('district:'.length);
      return THAI_PROVINCES.find((p) => p.districts.some((d) => d.code === dCode)) || null;
    }
    return null;
  }, [mapScopeKey]);

  const mapPrimaryScopeOptions = useMemo(() => {
    const provCounts = new Map<string, { riders: number; shops: number }>();
    for (const r of allScopedRiders) {
      const geo = resolveGeographyFromInput({ address: r.location_name, lat: r.lat, lng: r.lng });
      if (geo.province_code) {
        const prev = provCounts.get(geo.province_code) || { riders: 0, shops: 0 };
        prev.riders += 1;
        provCounts.set(geo.province_code, prev);
      }
    }
    for (const s of allScopedShops) {
      const geo = resolveGeographyFromInput({ address: s.address, lat: s.lat, lng: s.lng });
      if (geo.province_code) {
        const prev = provCounts.get(geo.province_code) || { riders: 0, shops: 0 };
        prev.shops += 1;
        provCounts.set(geo.province_code, prev);
      }
    }
    const unlockedProvSet = new Set(unlockedDistrictCodes.map((c) => c.slice(0, 2)));
    const allOnline = allScopedRiders.filter((r) => r.status !== 'offline').length;
    const allOpen = allScopedShops.filter((s) => s.is_open).length;
    const regionItems = THAI_REGIONS.map((reg) => {
      let rSum = 0;
      let sSum = 0;
      for (const pc of reg.province_codes) {
        const cnt = provCounts.get(pc);
        if (cnt) {
          rSum += cnt.riders;
          sSum += cnt.shops;
        }
      }
      return {
        value: `region:${reg.id}`,
        label: `${reg.icon} ${reg.name_th} (${reg.province_codes.length} จังหวัด)`,
        sublabel: `ไรเดอร์ ${rSum} คน • ร้านค้า ${sSum} ร้าน`,
      };
    });
    const provinceItems = [...THAI_PROVINCES]
      .sort((a, b) => {
        const ca = provCounts.get(a.code);
        const cb = provCounts.get(b.code);
        const scoreA = (ca ? ca.riders + ca.shops : 0) * 10 + (unlockedProvSet.has(a.code) ? 5 : 0);
        const scoreB = (cb ? cb.riders + cb.shops : 0) * 10 + (unlockedProvSet.has(b.code) ? 5 : 0);
        if (scoreA !== scoreB) return scoreB - scoreA;
        return a.name_th.localeCompare(b.name_th, 'th');
      })
      .map((prov) => {
        const cnt = provCounts.get(prov.code);
        const isUnlocked = unlockedProvSet.has(prov.code);
        const labelPrefix = prov.code === '10' ? '🏙️ ' : isUnlocked ? '🟢 ' : '📍 ';
        const labelName = prov.code === '10' ? 'กรุงเทพมหานคร' : `จ.${prov.name_th}`;
        return {
          value: `province:${prov.code}`,
          label: `${labelPrefix}${labelName}`,
          sublabel: cnt
            ? `🛵 ไรเดอร์ ${cnt.riders} • 🏪 ร้านค้า ${cnt.shops} • ${prov.name_en}`
            : `${isUnlocked ? 'เปิดให้บริการ • ' : ''}${prov.districts.length} อำเภอ • ${prov.name_en}`,
        };
      });

    return [
      {
        value: 'all_thailand',
        label: '🇹🇭 ทั้งประเทศ (ครบ 77 จังหวัด)',
        sublabel: `ไรเดอร์ออนไลน์ ${allOnline}/${allScopedRiders.length} • ร้านเปิด ${allOpen}/${allScopedShops.length}`,
      },
      {
        value: 'unlocked_zones',
        label: '🟢 โซนเปิดให้บริการปัจจุบัน',
        sublabel: `พื้นที่เปิดบริการจริง (${unlockedDistrictCodes.length} อำเภอ)`,
      },
      ...regionItems,
      ...provinceItems,
    ];
  }, [allScopedRiders, allScopedShops, unlockedDistrictCodes]);

  const mapDistrictScopeOptions = useMemo(() => {
    if (!selectedProvinceForMap) return [];
    const isBkk = selectedProvinceForMap.code === '10';
    const provTitle = isBkk ? 'กรุงเทพมหานคร' : `จ.${selectedProvinceForMap.name_th}`;
    const distPrefix = isBkk ? 'เขต' : 'อ.';
    return [
      {
        value: `province:${selectedProvinceForMap.code}`,
        label: `📍 ทั้ง${provTitle} (${selectedProvinceForMap.districts.length} อำเภอ/เขต)`,
        sublabel: 'แสดงทุกโซนในจังหวัดนี้',
      },
      ...selectedProvinceForMap.districts.map((d) => ({
        value: `district:${d.code}`,
        label: `${d.linked_zone_id ? '⭐ ' : ''}${distPrefix}${d.name_th}`,
        sublabel: d.name_en || provTitle,
      })),
    ];
  }, [selectedProvinceForMap]);

  const handleHomePress = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    loadDashboard();
  };

  const dashboardInFlightRef = useRef(false);
  const dashboardPendingReloadRef = useRef(false);
  const dashboardDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadDashboardRef = useRef<() => Promise<void>>(async () => {});
  const scheduleDashboardReload = React.useCallback(() => {
    if (dashboardDebounceTimerRef.current) {
      clearTimeout(dashboardDebounceTimerRef.current);
    }
    dashboardDebounceTimerRef.current = setTimeout(() => {
      dashboardDebounceTimerRef.current = null;
      void loadDashboardRef.current();
    }, 300);
  }, []);

  useEffect(() => {
    if (isNotSuperAdmin) {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
      return;
    }
    loadDashboard();

    const unsubOrders = DemoStore.subscribeOrders(() => {
      scheduleDashboardReload();
    });

    const unsubFleet = FleetService.subscribeToFleet(() => {
      scheduleDashboardReload();
    });

    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      scheduleDashboardReload();
    });

    const unsubComplaints = ComplaintService.subscribe(() => {
      scheduleDashboardReload();
    });

    const unsubAdmins = AdminManagementService.subscribe(() => {
      scheduleDashboardReload();
    });

    const unsubNotifs = AdminNotificationService.subscribe(() => {
      scheduleDashboardReload();
    });

    const unsubAttention = AdminAttentionService.subscribe(() => {
      scheduleDashboardReload();
    });

    return () => {
      if (dashboardDebounceTimerRef.current) {
        clearTimeout(dashboardDebounceTimerRef.current);
        dashboardDebounceTimerRef.current = null;
      }
      unsubOrders();
      unsubFleet();
      unsubWithdrawals();
      unsubComplaints();
      unsubAdmins();
      unsubNotifs();
      unsubAttention();
    };
  }, [
    isNotSuperAdmin,
    adminAccess?.user_id,
    adminAccess?.sub_role,
    adminAccess?.is_active,
    (adminAccess?.area_scope?.province_codes || []).join(','),
    (adminAccess?.area_scope?.district_codes || []).join(','),
    zoneFilterKey,
  ]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !isNotSuperAdmin) {
        loadDashboard();
      }
    });
    return () => {
      sub.remove();
    };
  }, [isNotSuperAdmin]);

  useEffect(() => {
    const unsubZones = OperationalZoneService.subscribe((cfg) => {
      if (Array.isArray(cfg?.unlocked_districts)) {
        setUnlockedDistrictCodes(cfg.unlocked_districts);
      }
    });
    return () => {
      unsubZones();
    };
  }, []);

  const refreshFleetLive = React.useCallback(
    async (manualRefreshTiles = false) => {
      if (fleetRefreshInFlightRef.current) return;
      fleetRefreshInFlightRef.current = true;
      if (manualRefreshTiles) setSyncingFleetLive(true);
      try {
        const activeAdmin =
          adminAccess || (await AdminManagementService.resolveAdminByUserProfile(profile));
        if (!activeAdmin || activeAdmin.sub_role === 'investor') return;
        const effectiveZoneFilter =
          activeAdmin.sub_role === 'super_admin'
            ? await SuperAdminZoneFilterService.getFilter()
            : null;
        const hasZoneFilter = Boolean(effectiveZoneFilter && effectiveZoneFilter.mode !== 'all');
        const [rawRidersList, rawShopsList] = await Promise.all([
          FleetService.getOnlineRiders(),
          FleetService.getPartnerShops(),
        ]);
        const scopedRiders = rawRidersList.filter((r) =>
          isLocationInAdminScope(activeAdmin, { address: r.location_name, lat: r.lat, lng: r.lng })
        );
        const scopedShops = rawShopsList.filter((s) =>
          isLocationInAdminScope(activeAdmin, { address: s.address, lat: s.lat, lng: s.lng })
        );
        setAllScopedRiders(scopedRiders);
        setAllScopedShops(scopedShops);
        const zoneRiders = hasZoneFilter
          ? scopedRiders.filter((r) =>
              doesLocationMatchZoneFilter(effectiveZoneFilter, {
                address: r.location_name,
                lat: r.lat,
                lng: r.lng,
              })
            )
          : scopedRiders;
        const zoneShops = hasZoneFilter
          ? scopedShops.filter((s) =>
              doesLocationMatchZoneFilter(effectiveZoneFilter, {
                address: s.address,
                lat: s.lat,
                lng: s.lng,
              })
            )
          : scopedShops;
        setRiders(zoneRiders);
        setShops(zoneShops);
        const nowStr =
          new Date().toLocaleTimeString('th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }) + ' น.';
        setLastFleetSyncText(nowStr);
        if (manualRefreshTiles) {
          fleetMapRef.current?.postMessage?.({ type: 'REFRESH_GOOGLE_TILES' });
        }
      } catch (err) {
        console.warn('Live fleet refresh note:', err);
      } finally {
        fleetRefreshInFlightRef.current = false;
        if (manualRefreshTiles) setSyncingFleetLive(false);
      }
    },
    [adminAccess, profile]
  );

  useEffect(() => {
    const wasOpen = prevShowMapModalRef.current;
    prevShowMapModalRef.current = showMapModal;
    if (!showMapModal) {
      setFleetMapTouchActive(false);
      return;
    }
    if (showMapModal && !wasOpen && !isNotSuperAdmin) {
      let initScope = 'all_thailand';
      if (zoneFilter.mode === 'district' && zoneFilter.district_code) {
        initScope = `district:${zoneFilter.district_code}`;
      } else if (zoneFilter.mode === 'province' && zoneFilter.province_code) {
        initScope = `province:${zoneFilter.province_code}`;
      } else if (
        adminAccess?.sub_role !== 'super_admin' &&
        adminAccess?.area_scope?.province_codes?.length === 1
      ) {
        initScope = `province:${adminAccess.area_scope.province_codes[0]}`;
      }
      const initVp = resolveFleetMapScopeViewport(initScope, unlockedDistrictCodes);
      const initRiders = allScopedRiders.filter((r) =>
        doesLocationMatchFleetMapScope(
          initScope,
          { address: r.location_name, lat: r.lat, lng: r.lng },
          unlockedDistrictCodes
        )
      );
      const initShops = allScopedShops.filter((s) =>
        doesLocationMatchFleetMapScope(
          initScope,
          { address: s.address, lat: s.lat, lng: s.lng },
          unlockedDistrictCodes
        )
      );
      mapOpenInitRef.current = {
        riders: initRiders,
        shops: initShops,
        tab: mapTab,
        viewport: initVp,
      };
      setMapScopeKey(initScope);
      setFleetPartnerSearch('');
      setFleetSearchDropdownOpen(false);
      setFleetMapTouchActive(false);
      setFocusTarget(null);
      setMapHtmlSessionKey((k) => k + 1);
      void OperationalZoneService.getConfig().then((cfg) => {
        if (Array.isArray(cfg?.unlocked_districts)) {
          setUnlockedDistrictCodes(cfg.unlocked_districts);
        }
      });
      void refreshFleetLive(false);
    }
  }, [showMapModal, isNotSuperAdmin]);

  useEffect(() => {
    if (!showMapModal || isNotSuperAdmin) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleLive = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void refreshFleetLive(false);
      }, 600);
    };
    const channel = supabase
      .channel('admin-live-fleet-gps')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rider_profiles' }, scheduleLive)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'merchant_profiles' },
        scheduleLive
      )
      .subscribe();
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') {
        void refreshFleetLive(false);
      }
    }, 15000);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, [showMapModal, isNotSuperAdmin, refreshFleetLive]);

  useEffect(() => {
    if (!showBreakdownModal || !canLedger || isNotSuperAdmin) return;
    if (lastBreakdownZoneKeyRef.current === zoneFilterKey && breakdownData.length > 0) return;
    let cancelled = false;
    setLoadingBreakdown(true);
    (async () => {
      try {
        const effectiveZoneFilter =
          adminAccess?.sub_role === 'super_admin'
            ? await SuperAdminZoneFilterService.getFilter()
            : null;
        const bd = await MerchantBreakdownService.getBreakdowns(effectiveZoneFilter);
        if (!cancelled) {
          setBreakdownData(bd);
          lastBreakdownZoneKeyRef.current = zoneFilterKey;
        }
      } catch (e) {
        console.warn('Breakdown data fallback:', e);
      } finally {
        if (!cancelled) setLoadingBreakdown(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showBreakdownModal, canLedger, isNotSuperAdmin, zoneFilterKey, adminAccess?.sub_role]);

  useEffect(() => {
    if (!showMonthlyModal || !canLedger || isNotSuperAdmin) return;
    if (lastMonthlyZoneKeyRef.current === zoneFilterKey && annualSummary) return;
    let cancelled = false;
    setLoadingMonthly(true);
    (async () => {
      try {
        const effectiveZoneFilter =
          adminAccess?.sub_role === 'super_admin'
            ? await SuperAdminZoneFilterService.getFilter()
            : null;
        const annualData = await MonthlyAnalyticsService.getAnnualData(effectiveZoneFilter);
        if (!cancelled) {
          setAnnualSummary(annualData);
          lastMonthlyZoneKeyRef.current = zoneFilterKey;
        }
      } catch (e) {
        console.warn('Annual analytics fallback:', e);
      } finally {
        if (!cancelled) setLoadingMonthly(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showMonthlyModal, canLedger, isNotSuperAdmin, zoneFilterKey, adminAccess?.sub_role]);

  useEffect(() => {
    if (isNotSuperAdmin || isInvestorOnly || hasCheckedExpiredDocsRef.current) return;
    const timer = setTimeout(() => {
      hasCheckedExpiredDocsRef.current = true;
      void AdminNotificationService.checkAndNotifyExpiredRiderDocuments().catch((expErr) => {
        console.warn('Error checking expired rider documents:', expErr);
      });
    }, 1500);
    return () => {
      clearTimeout(timer);
    };
  }, [isNotSuperAdmin, isInvestorOnly]);

  const loadDashboard = async () => {
    if (adminAccess?.sub_role === 'investor') {
      setLoading(false);
      return;
    }
    if (dashboardInFlightRef.current) {
      dashboardPendingReloadRef.current = true;
      return;
    }
    dashboardInFlightRef.current = true;
    try {
      const prelimCacheKey = `${adminAccess?.user_id || ''}|${adminAccess?.sub_role || ''}|${zoneFilterKey}`;
      const prelimCached = adminDashboardCache.get(prelimCacheKey);
      if (prelimCached && lastDashboardScopeKeyRef.current !== prelimCacheKey) {
        setStats(prelimCached.stats);
        setRevenueOrders(prelimCached.revenueOrders);
        setRecentOrders(prelimCached.recentOrders);
        setPendingMerchantsCount(prelimCached.pendingMerchantsCount);
        setPendingRidersCount(prelimCached.pendingRidersCount);
        setPendingMerchantEditsCount(prelimCached.pendingMerchantEditsCount);
        setPendingRiderEditsCount(prelimCached.pendingRiderEditsCount);
        setLatestPendingMerchant(prelimCached.latestPendingMerchant);
        setLatestPendingRider(prelimCached.latestPendingRider);
        setLatestPendingMerchantEdit(prelimCached.latestPendingMerchantEdit);
        setLatestPendingRiderEdit(prelimCached.latestPendingRiderEdit);
        setOpenComplaintsCount(prelimCached.openComplaintsCount);
        setLatestOpenComplaint(prelimCached.latestOpenComplaint);
        setPendingTopupsCount(prelimCached.pendingTopupsCount);
        setPendingRefundsCount(prelimCached.pendingRefundsCount);
        setOpenSosCount(prelimCached.openSosCount);
        setWatchdogStatus(prelimCached.watchdogStatus);
        setScopedNotifications(prelimCached.scopedNotifications);
        setPendingWithdrawalSummary(prelimCached.pendingWithdrawalSummary);
        hasLoadedDashboardOnceRef.current = true;
        lastDashboardScopeKeyRef.current = prelimCacheKey;
        setLoading(false);
      } else if (!hasLoadedDashboardOnceRef.current && !prelimCached) {
        setLoading(true);
      }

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
      const adminCanLedger = AdminManagementService.hasCapability(activeAdmin, 'view_ledger');
      const adminCanSos =
        activeAdmin.sub_role === 'super_admin' ||
        activeAdmin.sub_role === 'verifier' ||
        activeAdmin.sub_role === 'support' ||
        activeAdmin.sub_role === 'area_supervisor' ||
        adminCanComplaints;
      const effectiveZoneFilter =
        activeAdmin?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;
      const hasZoneFilter = Boolean(effectiveZoneFilter && effectiveZoneFilter.mode !== 'all');
      const resolvedZoneKey =
        !effectiveZoneFilter || effectiveZoneFilter.mode === 'all'
          ? 'all'
          : effectiveZoneFilter.mode === 'province'
            ? `p:${effectiveZoneFilter.province_code}`
            : `d:${effectiveZoneFilter.district_code}`;
      const snapshotKey = `${activeAdmin.user_id}|${activeAdmin.sub_role}|${resolvedZoneKey}`;
      const needsLocationFilter = hasZoneFilter || activeAdmin.sub_role !== 'super_admin';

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

      // 1. Single parallel Promise.all for Home-visible data ONLY
      const [
        liveOrdersRes,
        liveLaundryRes,
        openMerchantsRes,
        onlineRidersRes,
        verifySnap,
        compSnap,
        topupCountRes,
        refundCountRes,
        sosCountRes,
        usageRepRes,
        watchdogRes,
        myNotifs,
        withdrawalRes,
      ] = await Promise.all([
        supabase
          .from('orders')
          .select(
            'id, order_no, merchant_id, customer_id, rider_id, service_type, status, payment_method, payment_status, gp_excluded, gp_exclusion_reason, vat_enabled, vat_mode, vat_amount, subtotal, delivery_fee, platform_fee, merchant_platform_fee, gp_percent, gp_amount, merchant_payout, rider_payout, total_amount, placed_at, delivered_at, pickup_lat, pickup_lng, pickup_address, drop_address'
          )
          .order('placed_at', { ascending: false })
          .limit(2000),
        supabase
          .from('laundry_orders')
          .select(
            'id, order_no, merchant_id, customer_id, shop_name, status, payment_method, payment_status, leg1_delivery_fee, leg2_delivery_fee, customer_platform_fee, merchant_platform_fee, merchant_payout, total_amount, completed_at, updated_at, created_at, pickup_lat, pickup_lng, pickup_address, shop_address'
          )
          .eq('status', 'completed')
          .eq('payment_status', 'paid')
          .order('completed_at', { ascending: false })
          .limit(2000),
        needsLocationFilter
          ? supabase
              .from('merchant_profiles')
              .select('user_id, shop_name, address_text, lat, lng, zone_id')
              .eq('is_verified', true)
              .eq('is_open', true)
              .limit(1000)
          : supabase
              .from('merchant_profiles')
              .select('user_id', { count: 'exact', head: true })
              .eq('is_verified', true)
              .eq('is_open', true),
        needsLocationFilter
          ? supabase
              .from('rider_profiles')
              .select('user_id, zone, last_lat, last_lng')
              .eq('is_verified', true)
              .eq('is_online', true)
              .limit(1000)
          : supabase
              .from('rider_profiles')
              .select('user_id', { count: 'exact', head: true })
              .eq('is_verified', true)
              .eq('is_online', true),
        adminCanVerify
          ? AdminAttentionService.getVerifySnapshot(activeAdmin, effectiveZoneFilter, {
              countsOnly: true,
            }).catch((err) => {
              console.warn('Error loading unified verify snapshot in admin:', err);
              return null;
            })
          : Promise.resolve(null),
        adminCanComplaints
          ? AdminAttentionService.getComplaintsSnapshot(activeAdmin, effectiveZoneFilter).catch(
              (compErr) => {
                console.warn('Error loading scoped complaints snapshot in admin:', compErr);
                return null;
              }
            )
          : Promise.resolve(null),
        adminCanLedger
          ? supabase
              .from('rider_credit_topup_requests')
              .select('id', { count: 'exact', head: true })
              .eq('status', 'pending')
          : Promise.resolve({ count: 0 }),
        adminCanLedger
          ? listAdminRefundRequests('requested', 200)
              .then((rows) => ({ count: Array.isArray(rows) ? rows.length : 0 }))
              .catch(() => ({ count: 0 }))
          : Promise.resolve({ count: 0 }),
        adminCanSos
          ? supabase
              .from('sos_incidents')
              .select('id', { count: 'exact', head: true })
              .in('status', ['open', 'accepted', 'arrived'])
          : Promise.resolve({ count: 0 }),
        supabase.rpc('fn_get_app_usage_report', { p_period: 'daily' }),
        activeAdmin.sub_role === 'super_admin'
          ? CloudWatchdogService.getStatus().catch(() => null)
          : Promise.resolve(null),
        AdminNotificationService.getNotificationsForAdmin(activeAdmin, effectiveZoneFilter).catch(
          (notifErr) => {
            console.warn('Error loading scoped notifications in admin:', notifErr);
            return [] as AdminNotification[];
          }
        ),
        adminCanWithdraw
          ? hasZoneFilter
            ? WithdrawalService.getAllRequests({ status: 'pending' }, { signSlips: false }).catch(
                () => [] as WithdrawalRequest[]
              )
            : WithdrawalService.getPendingSummary().catch(() => ({
                count: 0,
                totalAmount: 0,
                riderCount: 0,
                merchantCount: 0,
              }))
          : Promise.resolve({
              count: 0,
              totalAmount: 0,
              riderCount: 0,
              merchantCount: 0,
            }),
      ]);

      let combinedOrders: any[] = [];
      if (!liveOrdersRes.error && Array.isArray(liveOrdersRes.data)) {
        combinedOrders = liveOrdersRes.data.map((dbo: any) => ({
          ...dbo,
          order_type: dbo.service_type || dbo.order_type || 'food',
          shop_name:
            dbo.shop_name ||
            (dbo.merchant_id ? `ร้านค้า #${dbo.merchant_id}` : 'บริการเรียกรถ / ส่งพัสดุ'),
          shop_address: dbo.pickup_address || '',
          delivery_address: dbo.drop_address || '',
          placed_at: dbo.placed_at || dbo.created_at || new Date().toISOString(),
          completed_at: dbo.delivered_at || null,
        }));
      } else {
        if (liveOrdersRes.error) {
          console.warn('Admin live orders fetch note:', liveOrdersRes.error.message);
        }
        combinedOrders = await DemoStore.getOrders().catch(() => []);
      }

      const demoOrders = hasZoneFilter
        ? combinedOrders.filter((o) => doesOrderMatchZoneFilter(effectiveZoneFilter, o))
        : combinedOrders;

      let laundryRevenueOrders: RevenueOrderInput[] = [];
      if (!liveLaundryRes.error && Array.isArray(liveLaundryRes.data)) {
        const scopedLaundry = hasZoneFilter
          ? liveLaundryRes.data.filter((lo: any) =>
              doesOrderMatchZoneFilter(effectiveZoneFilter, {
                ...lo,
                shop_address: lo.shop_address || lo.pickup_address || '',
                delivery_address: lo.pickup_address || '',
              })
            )
          : liveLaundryRes.data;
        laundryRevenueOrders = scopedLaundry
          .map((lo: any) => mapLaundryOrderToRevenueInput(lo))
          .filter((item): item is RevenueOrderInput => item !== null);
      }

      const allRevenueOrders: RevenueOrderInput[] = [
        ...demoOrders,
        ...laundryRevenueOrders,
      ];
      setRevenueOrders(allRevenueOrders);

      // Lightweight open merchants & online riders counts
      let openShopsLiveCount = 0;
      if (needsLocationFilter) {
        const mRows = Array.isArray((openMerchantsRes as any)?.data)
          ? (openMerchantsRes as any).data
          : [];
        openShopsLiveCount = mRows.filter((m: any) =>
          matchesAdminAndZoneScope({
            zone_id: m.zone_id,
            address: [m.address_text, m.shop_name].filter(Boolean).join(' '),
            lat: m.lat !== null && m.lat !== undefined ? Number(m.lat) : null,
            lng: m.lng !== null && m.lng !== undefined ? Number(m.lng) : null,
          })
        ).length;
      } else {
        openShopsLiveCount = Number((openMerchantsRes as any)?.count || 0);
      }

      let onlineCount = 0;
      if (needsLocationFilter) {
        const rRows = Array.isArray((onlineRidersRes as any)?.data)
          ? (onlineRidersRes as any).data
          : [];
        onlineCount = rRows.filter((r: any) =>
          matchesAdminAndZoneScope({
            zone_name: r.zone,
            address: r.zone,
            lat: r.last_lat !== null && r.last_lat !== undefined ? Number(r.last_lat) : null,
            lng: r.last_lng !== null && r.last_lng !== undefined ? Number(r.last_lng) : null,
          })
        ).length;
      } else {
        onlineCount = Number((onlineRidersRes as any)?.count || 0);
      }

      // Authoritative Platform Revenue Breakdown (GP by % + Customer & Merchant System Fees + Laundry — NO hardcoded 7%!)
      const todayRevBreakdown = calculatePlatformRevenueBreakdown(allRevenueOrders, 'today');
      const monthRevBreakdown = calculatePlatformRevenueBreakdown(allRevenueOrders, 'month');
      const yearRevBreakdown = calculatePlatformRevenueBreakdown(allRevenueOrders, 'year');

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

      // Verify snapshot counts
      const mCount = adminCanVerify && verifySnap ? verifySnap.countsByTab.merchants : 0;
      const rCount = adminCanVerify && verifySnap ? verifySnap.countsByTab.riders : 0;
      const localEditsCount =
        adminCanVerify && verifySnap ? verifySnap.countsByTab.merchant_edits : 0;
      const localRiderEditsCount =
        adminCanVerify && verifySnap ? verifySnap.countsByTab.rider_edits : 0;
      const unpaidSlipsCount = adminCanVerify && verifySnap ? verifySnap.countsByTab.slips : 0;
      const nextLatestMerchant =
        adminCanVerify && verifySnap ? verifySnap.itemsByTab.merchants[0] || null : null;
      const nextLatestRider =
        adminCanVerify && verifySnap ? verifySnap.itemsByTab.riders[0] || null : null;
      const nextLatestMerchantEdit =
        adminCanVerify && verifySnap ? verifySnap.itemsByTab.merchant_edits[0] || null : null;
      const nextLatestRiderEdit =
        adminCanVerify && verifySnap ? verifySnap.itemsByTab.rider_edits[0] || null : null;

      setPendingMerchantsCount(mCount);
      setLatestPendingMerchant(nextLatestMerchant);
      setPendingRidersCount(rCount);
      setLatestPendingRider(nextLatestRider);
      setPendingMerchantEditsCount(localEditsCount);
      setLatestPendingMerchantEdit(nextLatestMerchantEdit);
      setPendingRiderEditsCount(localRiderEditsCount);
      setLatestPendingRiderEdit(nextLatestRiderEdit);

      // Complaints snapshot counts
      const openList = adminCanComplaints && compSnap ? compSnap.activeTickets : [];
      const openComplaintTicketsCount = openList.length;
      const nextLatestComplaint = openList[0] || null;
      setOpenComplaintsCount(openComplaintTicketsCount);
      setLatestOpenComplaint(nextLatestComplaint);

      // Ops counts & DAU
      const nextPendingTopups = Number((topupCountRes as any)?.count || 0);
      const nextPendingRefunds = Number((refundCountRes as any)?.count || 0);
      const nextOpenSos = Number((sosCountRes as any)?.count || 0);
      setPendingTopupsCount(nextPendingTopups);
      setPendingRefundsCount(nextPendingRefunds);
      setOpenSosCount(nextOpenSos);
      if (watchdogRes) {
        setWatchdogStatus(watchdogRes);
      }

      let todayActiveUsersCount = 0;
      const usageData: any = (usageRepRes as any)?.data;
      if (usageData) {
        const root: any = Array.isArray(usageData) ? usageData[0] || {} : usageData;
        const sumObj: any = root?.summary || root?.totals || root;
        const directTotal =
          sumObj?.total_active_users ??
          sumObj?.active_users_total ??
          sumObj?.total_users ??
          sumObj?.active_users ??
          sumObj?.dau ??
          root?.total_active_users ??
          root?.active_users;
        if (directTotal !== undefined && directTotal !== null && Number.isFinite(Number(directTotal))) {
          todayActiveUsersCount = Math.max(0, Number(directTotal));
        } else if (
          sumObj?.customer_active !== undefined ||
          sumObj?.merchant_active !== undefined ||
          sumObj?.rider_active !== undefined
        ) {
          todayActiveUsersCount =
            (Number(sumObj?.customer_active) || 0) +
            (Number(sumObj?.merchant_active) || 0) +
            (Number(sumObj?.rider_active) || 0);
        }
      }

      const nextNotifs = Array.isArray(myNotifs) ? myNotifs : [];
      setScopedNotifications(nextNotifs);

      const nextStats = {
        today_active_users: todayActiveUsersCount,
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
        open_merchants: openShopsLiveCount,
        pending_approvals: mCount + rCount + localEditsCount + localRiderEditsCount,
        problem_orders: openComplaintTicketsCount,
        unpaid_slips: unpaidSlipsCount,
      };
      setStats(nextStats);

      // Recent orders list (filtered by active Super Admin zone)
      const ordersList = demoOrders.map((o) => {
        const matchedRider = o.rider_id
          ? riders.find((r) => Number(r.id) === Number(o.rider_id))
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
      const nextRecentOrders = ordersList.slice(0, 10);
      setRecentOrders(nextRecentOrders);

      // Pending withdrawal summary
      let nextWithdrawalSummary = {
        count: 0,
        totalAmount: 0,
        riderCount: 0,
        merchantCount: 0,
      };
      if (adminCanWithdraw) {
        if (Array.isArray(withdrawalRes)) {
          const pendingZone = withdrawalRes.filter((w) => {
            if (w.status !== 'pending') return false;
            const matchedOrder = combinedOrders.find(
              (o) =>
                (w.shop_name && o.shop_name === w.shop_name) ||
                (w.requester_type === 'merchant' &&
                  String(o.merchant_id) === String(w.requester_id))
            );
            return doesLocationMatchZoneFilter(effectiveZoneFilter, {
              zone_id: w.requester_zone_id,
              zone_name: w.requester_zone_name,
              address: [w.requester_zone_name, w.shop_name, matchedOrder?.shop_address]
                .filter(Boolean)
                .join(' '),
            });
          });
          nextWithdrawalSummary = {
            count: pendingZone.length,
            totalAmount: Number(pendingZone.reduce((s, w) => s + (w.amount || 0), 0).toFixed(2)),
            riderCount: pendingZone.filter((w) => w.requester_type === 'rider').length,
            merchantCount: pendingZone.filter((w) => w.requester_type === 'merchant').length,
          };
        } else if (withdrawalRes) {
          nextWithdrawalSummary = withdrawalRes;
        }
      }
      setPendingWithdrawalSummary(nextWithdrawalSummary);

      adminDashboardCache.set(snapshotKey, {
        stats: nextStats,
        revenueOrders: allRevenueOrders,
        recentOrders: nextRecentOrders,
        pendingMerchantsCount: mCount,
        pendingRidersCount: rCount,
        pendingMerchantEditsCount: localEditsCount,
        pendingRiderEditsCount: localRiderEditsCount,
        latestPendingMerchant: nextLatestMerchant,
        latestPendingRider: nextLatestRider,
        latestPendingMerchantEdit: nextLatestMerchantEdit,
        latestPendingRiderEdit: nextLatestRiderEdit,
        openComplaintsCount: openComplaintTicketsCount,
        latestOpenComplaint: nextLatestComplaint,
        pendingTopupsCount: nextPendingTopups,
        pendingRefundsCount: nextPendingRefunds,
        openSosCount: nextOpenSos,
        watchdogStatus: watchdogRes || watchdogStatus,
        scopedNotifications: nextNotifs,
        pendingWithdrawalSummary: nextWithdrawalSummary,
      });
      hasLoadedDashboardOnceRef.current = true;
      lastDashboardScopeKeyRef.current = snapshotKey;
    } catch (err: any) {
      console.warn('Admin dashboard error:', err.message);
    } finally {
      dashboardInFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
      if (dashboardPendingReloadRef.current) {
        dashboardPendingReloadRef.current = false;
        scheduleDashboardReload();
      }
    }
  };
  loadDashboardRef.current = loadDashboard;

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
          String(o.order_no || '').toLowerCase().includes(q) ||
          String(o.shop_name || '').toLowerCase().includes(q) ||
          String(o.customer_name || '').toLowerCase().includes(q)
      );
      setRecentOrders(filtered);
    } catch (err: any) {
      console.warn('Admin search error:', err.message);
    }
  };

  const handleTabChange = (newTab: 'riders' | 'shops' | 'all') => {
    setMapTab(newTab);
    setFocusTarget(null);
    fleetMapRef.current?.postMessage?.({
      type: 'SET_TAB_FILTER',
      tab: newTab,
      fit: false,
    });
  };

  const handleSelectMapScope = (nextScopeKey: string) => {
    setMapScopeKey(nextScopeKey);
    setFocusTarget(null);
    const vp = resolveFleetMapScopeViewport(nextScopeKey, unlockedDistrictCodes);
    fleetMapRef.current?.postMessage?.({
      type: 'SET_VIEWPORT_BOUNDS',
      ...vp,
      forceFullBounds: nextScopeKey === 'all_thailand',
    });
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
    if (showMapModal) {
      switchModalSafely(
        () => setShowMapModal(false),
        () => setShowMessageModal(true)
      );
    } else {
      setShowMessageModal(true);
    }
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
    const sendFocus = () => {
      fleetMapRef.current?.postMessage?.({
        type: 'FOCUS_MARKER',
        targetType: 'rider',
        targetId: rider.id,
        zoom: 16,
      });
    };
    sendFocus();
    setTimeout(sendFocus, 150);
    modalScrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleFocusShop = (shop: FleetShop) => {
    setSelectedShop(shop);
    setFocusTarget({ type: 'shop', id: shop.id, zoom: 16 });
    const sendFocus = () => {
      fleetMapRef.current?.postMessage?.({
        type: 'FOCUS_MARKER',
        targetType: 'shop',
        targetId: shop.id,
        zoom: 16,
      });
    };
    sendFocus();
    setTimeout(sendFocus, 150);
    modalScrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleToggleFleetMapExpanded = () => {
    setFleetMapExpanded((prev) => !prev);
    const invalidate = () => {
      fleetMapRef.current?.postMessage?.({ type: 'INVALIDATE_SIZE' });
    };
    setTimeout(invalidate, 60);
    setTimeout(invalidate, 240);
  };

  const handleQuickJumpToPartner = (
    item:
      | { kind: 'rider'; rider: FleetRider }
      | { kind: 'shop'; shop: FleetShop }
  ) => {
    Keyboard.dismiss();
    setFleetSearchDropdownOpen(false);
    setFleetMapTouchActive(false);

    if (item.kind === 'rider') {
      const targetTab = mapTab === 'shops' ? 'all' : mapTab;
      if (targetTab !== mapTab) {
        setMapTab(targetTab);
        fleetMapRef.current?.postMessage?.({
          type: 'SET_TAB_FILTER',
          tab: targetTab,
          fit: false,
        });
      }
      if (!mapRiderIdSet.has(item.rider.id)) {
        const geo = resolveGeographyFromInput({
          address: item.rider.location_name,
          lat: item.rider.lat,
          lng: item.rider.lng,
        });
        skipNextViewportFitRef.current = true;
        setMapScopeKey(geo.province_code ? `province:${geo.province_code}` : 'all_thailand');
      }
      fleetMapRef.current?.postMessage?.({
        type: 'UPDATE_FLEET_DATA',
        riders: displayedMapRiders,
        shops: displayedMapShops,
      });
      handleFocusRider(item.rider);
      return;
    }

    const targetTab = mapTab === 'riders' ? 'all' : mapTab;
    if (targetTab !== mapTab) {
      setMapTab(targetTab);
      fleetMapRef.current?.postMessage?.({
        type: 'SET_TAB_FILTER',
        tab: targetTab,
        fit: false,
      });
    }
    if (!mapShopIdSet.has(item.shop.id)) {
      const geo = resolveGeographyFromInput({
        address: item.shop.address,
        lat: item.shop.lat,
        lng: item.shop.lng,
      });
      skipNextViewportFitRef.current = true;
      setMapScopeKey(geo.province_code ? `province:${geo.province_code}` : 'all_thailand');
    }
    fleetMapRef.current?.postMessage?.({
      type: 'UPDATE_FLEET_DATA',
      riders: displayedMapRiders,
      shops: displayedMapShops,
    });
    handleFocusShop(item.shop);
  };

  const handleClearFleetSearch = () => {
    setFleetPartnerSearch('');
    setFleetSearchDropdownOpen(false);
    setFocusTarget(null);
    fleetMapRef.current?.postMessage?.({
      type: 'UPDATE_FLEET_DATA',
      riders: mapRiders,
      shops: mapShops,
    });
    fleetMapRef.current?.postMessage?.({
      type: 'SET_VIEWPORT_BOUNDS',
      ...activeMapViewport,
      forceFullBounds: mapScopeKey === 'all_thailand',
    });
  };

  const fleetMapRef = React.useRef<any>(null);

  useEffect(() => {
    if (!showMapModal) return;
    fleetMapRef.current?.postMessage?.({
      type: 'UPDATE_FLEET_DATA',
      riders: displayedMapRiders,
      shops: displayedMapShops,
    });
  }, [showMapModal, displayedMapRiders, displayedMapShops]);

  useEffect(() => {
    if (!showMapModal) return;
    if (skipNextViewportFitRef.current) {
      skipNextViewportFitRef.current = false;
      return;
    }
    fleetMapRef.current?.postMessage?.({
      type: 'SET_VIEWPORT_BOUNDS',
      ...activeMapViewport,
      forceFullBounds: mapScopeKey === 'all_thailand',
    });
  }, [showMapModal, mapScopeKey, activeMapViewport]);

  const handleChangeMapLayer = (nextLayer: 'roadmap' | 'traffic' | 'satellite') => {
    setMapLayerMode(nextLayer);
    fleetMapRef.current?.postMessage?.({
      type: 'SET_MAP_LAYER',
      layer: nextLayer,
    });
  };

  const handleFleetMapMessage = React.useCallback(
    (msgData: any) => {
      if (!msgData || typeof msgData !== 'object') return;
      if (msgData.type === 'OPEN_MESSAGE' && msgData.riderId) {
        const targetRider =
          allScopedRiders.find((r) => r.id === msgData.riderId) ||
          riders.find((r) => r.id === msgData.riderId);
        if (targetRider) {
          handleOpenMessageModal(targetRider);
        }
      } else if (msgData.type === 'CALL_SHOP') {
        void callPhoneNumber(msgData.phone, msgData.name || 'ร้านค้าพาร์ทเนอร์');
      } else if (
        msgData.type === 'LAYER_CHANGED' &&
        (msgData.layer === 'roadmap' || msgData.layer === 'traffic' || msgData.layer === 'satellite')
      ) {
        setMapLayerMode(msgData.layer);
      } else if (msgData.type === 'MAP_READY') {
        fleetMapRef.current?.postMessage?.({
          type: 'UPDATE_FLEET_DATA',
          riders: displayedMapRiders,
          shops: displayedMapShops,
        });
        fleetMapRef.current?.postMessage?.({
          type: 'SET_TAB_FILTER',
          tab: mapTab,
          fit: false,
        });
        fleetMapRef.current?.postMessage?.({
          type: 'SET_MAP_LAYER',
          layer: mapLayerMode,
        });
        if (focusTarget) {
          fleetMapRef.current?.postMessage?.({
            type: 'FOCUS_MARKER',
            targetType: focusTarget.type,
            targetId: focusTarget.id,
            zoom: focusTarget.zoom || 16,
          });
        } else {
          fleetMapRef.current?.postMessage?.({
            type: 'SET_VIEWPORT_BOUNDS',
            ...activeMapViewport,
            forceFullBounds: mapScopeKey === 'all_thailand',
          });
        }
      }
    },
    [allScopedRiders, riders, displayedMapRiders, displayedMapShops, focusTarget, mapTab, mapLayerMode, activeMapViewport, mapScopeKey]
  );

  const activeLat =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.lat
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.lat
      : activeMapViewport.centerLat;

  const activeLng =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.lng
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.lng
      : activeMapViewport.centerLng;

  const activeTitle =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.name
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.name
      : activeMapViewport.label;

  const multiMarkerHtml = useMemo(() => {
    const snap = mapOpenInitRef.current;
    const initR = snap ? snap.riders : mapRiders;
    const initS = snap ? snap.shops : mapShops;
    const initVp = snap ? snap.viewport : activeMapViewport;
    const initTab = snap ? snap.tab : mapTab;
    return FleetService.generateMultiMarkerMapHtml(
      initR,
      initS,
      initVp.centerLat,
      initVp.centerLng,
      null,
      initTab,
      {
        zoom: initVp.zoom,
        bounds: initVp.bounds,
        scopeKey: initVp.scopeKey,
        scopeLabel: initVp.label,
      }
    );
  }, [mapHtmlSessionKey]);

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
    if (showMapModal) {
      switchModalSafely(
        () => setShowMapModal(false),
        () => setShowSetLocModal(true)
      );
    } else {
      setShowSetLocModal(true);
    }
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

      // Reload fleet (refresh both admin-scoped nationwide list & dashboard zone-filtered list)
      await refreshFleetLive(false);
      const [newRiders, newShops] = await Promise.all([
        FleetService.getOnlineRiders(),
        FleetService.getPartnerShops(),
      ]);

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

  const handleTriggerWatchdogNow = async () => {
    if (!isSuperAdmin || watchdogActionLockRef.current) return;
    watchdogActionLockRef.current = true;
    setTriggeringWatchdog(true);
    try {
      const next = await CloudWatchdogService.triggerNow();
      setWatchdogStatus(next);
      if (next.throttled) {
        showAlert(
          'เพิ่งตรวจระบบไปเมื่อสักครู่',
          'กรุณารออย่างน้อย 10 วินาทีก่อนกดสั่งตรวจสดซ้ำครับ (ระบบคลาวด์ตรวจอัตโนมัติทุก 5 นาที)'
        );
      } else {
        const healed = next.latest_run?.auto_healed_count ?? 0;
        const blocked = next.latest_run?.threats_blocked_count ?? 0;
        const stLabel =
          next.latest_run?.status === 'critical'
            ? 'พบเรื่องเร่งด่วน'
            : next.latest_run?.status === 'warning'
            ? 'มีคิวรอตรวจสอบ'
            : next.latest_run?.status === 'healed'
            ? `ซ่อมค้างแล้ว ${healed} รายการ`
            : 'ปกติทุกจุด';
        showAlert(
          'ตรวจระบบสดเรียบร้อย',
          `สถานะ: ${stLabel}\n• ซ่อมค้าง: ${healed} รายการ\n• ระงับต้องสงสัย: ${blocked} บัญชี\n• DB: ${next.db_size_mb.toFixed(2)} MB | Storage: ${next.storage_size_mb.toFixed(2)} MB`
        );
      }
    } catch (err: any) {
      showAlert('ตรวจระบบสดไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setTriggeringWatchdog(false);
      watchdogActionLockRef.current = false;
    }
  };

  const executeResolveSuspendedAccount = async (
    account: CloudWatchdogSuspendedAccount,
    decision: 'restore_active' | 'ban_permanent'
  ) => {
    if (!isSuperAdmin || watchdogActionLockRef.current) return;
    watchdogActionLockRef.current = true;
    setResolvingSuspendedId(account.user_id);
    try {
      const note = (suspendActionNotes[account.user_id] || '').trim();
      await CloudWatchdogService.resolveSuspendedUser(account.user_id, decision, note);
      setSuspendActionNotes((prev) => {
        const copy = { ...prev };
        delete copy[account.user_id];
        return copy;
      });
      const updated = await CloudWatchdogService.getStatus();
      setWatchdogStatus(updated);
      await loadDashboard();
      showAlert(
        decision === 'restore_active' ? 'ปลดล็อกบัญชีเรียบร้อย' : 'แบนบัญชีถาวรเรียบร้อย',
        `${account.full_name} (${account.role}) อัปเดตสถานะแล้วและบันทึกประวัติ Audit Log เรียบร้อย`
      );
    } catch (err: any) {
      showAlert('ดำเนินการไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setResolvingSuspendedId(null);
      watchdogActionLockRef.current = false;
    }
  };

  const handleResolveSuspendedAccount = (
    account: CloudWatchdogSuspendedAccount,
    decision: 'restore_active' | 'ban_permanent'
  ) => {
    if (!isSuperAdmin || watchdogActionLockRef.current) return;
    const title =
      decision === 'restore_active'
        ? `ปลดล็อกบัญชี ${account.full_name}?`
        : `ยืนยันแบนถาวร ${account.full_name}?`;
    const desc =
      decision === 'restore_active'
        ? 'บัญชีจะกลับมาใช้งานได้ตามปกติและล้างหน้าต่างบล็อก 20 นาทีล่าสุด'
        : 'บัญชีจะถูกแบนถาวร ปิดออนไลน์ไรเดอร์/ปิดร้านทันที และบันทึกประวัติตรวจสอบ';
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (window.confirm(`${title}\n\n${desc}`)) {
        void executeResolveSuspendedAccount(account, decision);
      }
      return;
    }
    Alert.alert(title, desc, [
      { text: 'ยกเลิก', style: 'cancel' },
      {
        text: decision === 'restore_active' ? 'ปลดล็อก' : 'แบนถาวร',
        style: decision === 'ban_permanent' ? 'destructive' : 'default',
        onPress: () => void executeResolveSuspendedAccount(account, decision),
      },
    ]);
  };

  const livePlatformSettings = PlatformSettingsService.getSettingsSync();
  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const canViewCommunitySos =
    isSuperAdmin ||
    adminAccess?.sub_role === 'verifier' ||
    adminAccess?.sub_role === 'support' ||
    adminAccess?.sub_role === 'area_supervisor';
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
    ...(canViewCommunitySos
      ? [
          {
            id: 'community-sos',
            label: 'ศูนย์ SOS & ชุมชน',
            icon: 'shield' as TabIconName,
            iconColor: '#DC2626',
            tileBg: '#FEE2E2',
            badgeText: openSosCount > 0 ? String(openSosCount) : undefined,
            badgeColor: MERCHANT_COLORS.red,
            onPress: () => router.push('/(admin)/community-sos' as any),
          },
        ]
      : []),
    ...(canAppUsage
      ? [
          {
            id: 'app-usage',
            label: 'คนใช้งาน 3 แอป',
            icon: 'analytics' as TabIconName,
            iconColor: '#1D4ED8',
            tileBg: '#DBEAFE',
            onPress: () => router.push('/(admin)/app-usage' as any),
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
            badgeText:
              pendingTopupsCount + pendingRefundsCount > 0
                ? String(pendingTopupsCount + pendingRefundsCount)
                : undefined,
            badgeColor: MERCHANT_COLORS.red,
            onPress: () =>
              router.push(
                (pendingTopupsCount > 0
                  ? '/(admin)/ledger?tab=rider_topups'
                  : pendingRefundsCount > 0
                  ? '/(admin)/ledger?tab=refunds'
                  : '/(admin)/ledger') as any
              ),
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
    {
      id: 'policy-guide',
      label: 'คู่มือกฎ & เคลม',
      icon: 'book' as TabIconName,
      iconColor: '#0369A1',
      tileBg: '#E0F2FE',
      onPress: () => router.push('/(admin)/policy-guide' as any),
    },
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

  if (isNotSuperAdmin || isInvestorOnly) return null;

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
            <AnimatedBellBadge count={unreadNotifsCount} size={19} bellColor={MERCHANT_COLORS.navy} />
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

          {/* Urgent Live SOS Alert Banner */}
          {openSosCount > 0 && (canComplaints || isSuperAdmin) && (
            <TouchableOpacity
              onPress={() => router.push('/(admin)/community-sos?tab=sos' as any)}
              activeOpacity={0.85}
              style={{
                backgroundColor: '#DC2626',
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 12,
                marginBottom: 10,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '900' }}>
                  🚨 แจ้งเตือนฉุกเฉิน SOS ค้างอยู่ {openSosCount} เคส
                </Text>
                <Text style={{ color: '#FEE2E2', fontSize: 11.5, marginTop: 2 }}>
                  แตะเพื่อเปิดศูนย์กำกับ SOS ตรวจสอบภาพหลักฐานและรับเคสทันที
                </Text>
              </View>
              <Text style={{ color: '#FEF08A', fontSize: 13, fontWeight: '900' }}>ดูทันที ›</Text>
            </TouchableOpacity>
          )}

          {/* Pending Rider Top-Ups / Customer Refunds Action Strip */}
          {canLedger && (pendingTopupsCount > 0 || pendingRefundsCount > 0) && (
            <TouchableOpacity
              onPress={() =>
                router.push(
                  (pendingTopupsCount > 0
                    ? '/(admin)/ledger?tab=rider_topups'
                    : '/(admin)/ledger?tab=refunds') as any
                )
              }
              activeOpacity={0.85}
              style={{
                backgroundColor: '#FFFBEB',
                borderWidth: 1,
                borderColor: '#F59E0B',
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 10,
                marginBottom: 10,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#92400E', fontSize: 13, fontWeight: '800' }}>
                  {pendingTopupsCount > 0
                    ? `💳 มีสลิปเติมเครดิตไรเดอร์รอตรวจ ${pendingTopupsCount} รายการ`
                    : `💸 มีคำขอคืนเงินลูกค้ารอโอนคืน ${pendingRefundsCount} รายการ`}
                  {pendingTopupsCount > 0 && pendingRefundsCount > 0
                    ? ` • คืนเงินลูกค้า ${pendingRefundsCount} รายการ`
                    : ''}
                </Text>
              </View>
              <Text style={{ color: '#B45309', fontSize: 12, fontWeight: '900' }}>ตรวจสอบ ›</Text>
            </TouchableOpacity>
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
                style={[styles.hubMorningCol, { flex: 1.02 }]}
                onPress={() => {
                  if (canAppUsage) {
                    router.push('/(admin)/app-usage' as any);
                  } else {
                    setMapTab('all');
                    setShowMapModal(true);
                  }
                }}
                activeOpacity={0.8}
              >
                <Text
                  style={styles.hubMorningLabel}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  ยอดเข้าใช้งานวันนี้
                </Text>
                <Text
                  style={styles.hubMorningVal}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  {Number(stats.today_active_users || 0).toLocaleString()}{' '}
                  <Text style={styles.hubMorningUnit}>คน</Text>
                </Text>
                <Text style={styles.hubMorningHint}>
                  {`เปิด ${openShopsCount} ร้าน\nออนไลน์ ${onlineRidersCount} ไรเดอร์ ›`}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.hubMorningCol, { flex: 0.88 }]}
                onPress={() => canLedger && setShowBreakdownModal(true)}
                activeOpacity={0.8}
              >
                <Text
                  style={styles.hubMorningLabel}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  ยอดจบงานวันนี้
                </Text>
                <Text
                  style={styles.hubMorningVal}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  {stats.today_orders} <Text style={styles.hubMorningUnit}>ออเดอร์</Text>
                </Text>
                <Text
                  style={styles.hubMorningHint}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  เดือนนี้ {stats.month_orders} รายการ
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.hubMorningCol, { flex: 1.15, alignItems: 'flex-end' }]}
                onPress={() => {
                  if (!canLedger) return;
                  setRevenueModalPeriod('today');
                  setShowRevenueDetailModal(true);
                }}
                activeOpacity={0.8}
              >
                <Text
                  style={styles.hubMorningLabel}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  รายได้แพลตฟอร์มวันนี้
                </Text>
                <Text
                  style={[styles.hubMorningVal, { color: MERCHANT_COLORS.gold }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  ฿
                  {Number(todayRevenueReport.totalPlatformRevenue).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </Text>
                <Text
                  style={styles.hubMorningHint}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  หมุนเวียน ฿{Number(stats.today_gmv).toLocaleString()}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.hubHeroBottomBar}
              onPress={() => router.push('/(admin)/verify' as any)}
              activeOpacity={0.8}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  marginRight: 6,
                }}
              >
                <TabIcon name="shield" size={14} color={MERCHANT_COLORS.goldDark} />
                <Text style={styles.hubHeroBottomText} numberOfLines={1}>
                  สถานะระบบปกติ • {activeZonePillLabel}
                </Text>
              </View>
              <Text style={styles.hubHeroBottomAction} numberOfLines={1}>
                งานรอตรวจ {totalVerifyPending} รายการ ›
              </Text>
            </TouchableOpacity>
          </View>

          {/* Clean 24/7 Cloud Watchdog Compact Control Strip (Super Admin Only — 0 Token) */}
          {isSuperAdmin &&
            (() => {
              const suspendedCount = watchdogStatus?.suspended_accounts.length || 0;
              const runStatus = watchdogStatus?.latest_run?.status || 'healthy';
              const isCritical = runStatus === 'critical' || suspendedCount > 0;
              const isWarning = !isCritical && runStatus === 'warning';
              const dotColor = isCritical ? '#DC2626' : isWarning ? '#D97706' : '#16A34A';
              const stripBorderColor = isCritical ? '#FCA5A5' : isWarning ? '#FCD34D' : '#BBF7D0';
              const stripBgColor = isCritical ? '#FEF2F2' : isWarning ? '#FFFBEB' : '#F0FDF4';
              const lastRanText = watchdogStatus?.latest_run?.ran_at
                ? new Date(watchdogStatus.latest_run.ran_at).toLocaleTimeString('th-TH', {
                    hour: '2-digit',
                    minute: '2-digit',
                  }) + ' น.'
                : '';
              const titleText =
                suspendedCount > 0
                  ? `🛡️ ยามเฝ้าระบบ 24 ชม. • บล็อกต้องสงสัย ${suspendedCount} บัญชี`
                  : isCritical
                  ? '🛡️ ยามเฝ้าระบบ 24 ชม. • พบเหตุเร่งด่วน'
                  : isWarning
                  ? '🛡️ ยามเฝ้าระบบ 24 ชม. • มีคิวรอตรวจสอบ'
                  : '🛡️ ยามเฝ้าระบบ 24 ชม. • ทำงานปกติ (0 Token)';
              const subText = watchdogStatus
                ? `ซ่อมค้าง ${watchdogStatus.last_24h_summary.total_auto_heals} • บล็อกโจมตี ${watchdogStatus.last_24h_summary.total_threats_blocked} • DB ${watchdogStatus.db_size_mb.toFixed(1)} MB${lastRanText ? ` • ${lastRanText}` : ''}`
                : 'กำลังเชื่อมต่อสถานะคลาวด์ Supabase...';
              return (
                <View
                  style={[
                    styles.watchdogStripCard,
                    { backgroundColor: stripBgColor, borderColor: stripBorderColor },
                  ]}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <View style={[styles.watchdogLiveDot, { backgroundColor: dotColor }]} />
                      <Text
                        style={[
                          styles.watchdogStripTitle,
                          {
                            flex: 1,
                            flexShrink: 1,
                            color: isCritical ? '#991B1B' : isWarning ? '#92400E' : '#14532D',
                          },
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.84}
                      >
                        {titleText}
                      </Text>
                    </View>
                    <View style={[styles.watchdogStripActions, { flexShrink: 0 }]}>
                      <TouchableOpacity
                        style={[
                          styles.watchdogScanBtn,
                          triggeringWatchdog && { opacity: 0.6 },
                        ]}
                        onPress={() => void handleTriggerWatchdogNow()}
                        disabled={triggeringWatchdog}
                        activeOpacity={0.8}
                        accessibilityLabel="สั่งตรวจระบบสดเดี๋ยวนี้"
                      >
                        <Text style={styles.watchdogScanBtnText}>
                          {triggeringWatchdog ? '⏳ ตรวจ...' : '🔄 ตรวจสด'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.watchdogOpenBtn}
                        onPress={() => {
                          setShowWatchdogModal(true);
                          void CloudWatchdogService.getStatus()
                            .then(setWatchdogStatus)
                            .catch(() => {});
                        }}
                        activeOpacity={0.8}
                        accessibilityLabel="เปิดศูนย์ควบคุมยามเฝ้าระบบ 24 ชม."
                      >
                        <Text style={styles.watchdogOpenBtnText}>จัดการ ›</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                  <Text
                    style={styles.watchdogStripSub}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.84}
                  >
                    {subText}
                  </Text>
                </View>
              );
            })()}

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
                  <Text
                    style={styles.hubTileLabel}
                    numberOfLines={2}
                    adjustsFontSizeToFit
                    minimumFontScale={0.84}
                  >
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

          {/* Zone / Province / Nationwide Selector & Google Live Sync Bar */}
          <View style={styles.mapScopeBar}>
            {/* Instant Search by Shop Name or Rider/Driver Name, Phone, Plate */}
            <View style={styles.fleetSearchRow}>
              <Text style={styles.fleetSearchIcon}>🔍</Text>
              <TextInput
                style={styles.fleetSearchInput}
                value={fleetPartnerSearch}
                onChangeText={(txt) => {
                  setFleetPartnerSearch(txt);
                  setFleetSearchDropdownOpen(Boolean(txt.trim()));
                }}
                onFocus={() => {
                  if (fleetPartnerSearch.trim()) setFleetSearchDropdownOpen(true);
                }}
                placeholder="ค้นหาชื่อร้านค้า หรือ ชื่อคนขับ / เบอร์โทร / ทะเบียน..."
                placeholderTextColor="#64748B"
                returnKeyType="search"
                autoCorrect={false}
                onSubmitEditing={() => {
                  if (fleetSearchSuggestions.length > 0) {
                    const top = fleetSearchSuggestions[0];
                    handleQuickJumpToPartner(
                      top.kind === 'rider'
                        ? { kind: 'rider', rider: top.rider }
                        : { kind: 'shop', shop: top.shop }
                    );
                  }
                }}
              />
              {fleetPartnerSearch.length > 0 && (
                <TouchableOpacity
                  style={styles.fleetSearchClearBtn}
                  onPress={handleClearFleetSearch}
                  activeOpacity={0.75}
                >
                  <Text style={styles.fleetSearchClearText}>✕</Text>
                </TouchableOpacity>
              )}
            </View>

            {normalizedFleetQuery.length > 0 && (
              <View style={styles.fleetSearchMetaWrap}>
                <View style={styles.fleetSearchMetaRow}>
                  <Text style={styles.fleetSearchMetaText} numberOfLines={1}>
                    {`พบคนขับ ${displayedMapRiders.length} คน • ร้านค้า ${displayedMapShops.length} ร้าน`}
                  </Text>
                  {fleetSearchSuggestions.length > 0 && (
                    <TouchableOpacity
                      onPress={() => setFleetSearchDropdownOpen((prev) => !prev)}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.fleetSearchToggleText}>
                        {fleetSearchDropdownOpen ? 'ซ่อนรายการ ▲' : 'ดูผลลัพธ์ ▾'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {fleetSearchDropdownOpen && (
                  <View style={styles.fleetSearchResultsCard}>
                    {fleetSearchSuggestions.length === 0 ? (
                      <Text style={styles.fleetSearchEmptyText}>
                        {`ไม่พบร้านค้าหรือคนขับที่ตรงกับ "${fleetPartnerSearch.trim()}"`}
                      </Text>
                    ) : (
                      fleetSearchSuggestions.map((item) => {
                        const isRider = item.kind === 'rider';
                        const isShopOpen = item.kind === 'shop' && item.shop.is_open;
                        const shopVis =
                          item.kind === 'shop'
                            ? resolveAdminMapShopVisual({
                                category: item.shop.category,
                                businessType: item.shop.business_type,
                                description: item.shop.description,
                                name: item.shop.name,
                              })
                            : null;
                        const title = isRider ? item.rider.name : item.shop.name;
                        const sub = isRider
                          ? `${item.rider.plate || '-'} • ${item.rider.status_text} • ${item.rider.location_name || '-'}`
                          : `${item.shop.category || 'ร้านค้า'} • ${item.shop.is_open ? 'เปิดร้าน' : 'ปิดร้าน'} • ${item.shop.address || '-'}`;
                        return (
                          <TouchableOpacity
                            key={item.key}
                            style={styles.fleetSearchResultRow}
                            onPress={() =>
                              handleQuickJumpToPartner(
                                isRider
                                  ? { kind: 'rider', rider: item.rider }
                                  : { kind: 'shop', shop: item.shop }
                              )
                            }
                            activeOpacity={0.75}
                          >
                            <View
                              style={[
                                styles.fleetSearchResultIcon,
                                shopVis && isShopOpen
                                  ? {
                                      backgroundColor: shopVis.badgeBgColor,
                                      borderColor: shopVis.badgeBorderColor,
                                    }
                                  : null,
                              ]}
                            >
                              <Text style={{ fontSize: 15 }}>
                                {isRider ? '🛵' : shopVis?.icon || '🍽️'}
                              </Text>
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={styles.fleetSearchResultTitle} numberOfLines={1}>
                                {title}
                              </Text>
                              <Text style={styles.fleetSearchResultSub} numberOfLines={1}>
                                {sub}
                                {item.outsideScope ? ' • (นอกโซนที่เลือก)' : ''}
                              </Text>
                            </View>
                            <Text style={styles.fleetSearchJumpBadge}>ชี้พิกัด ›</Text>
                          </TouchableOpacity>
                        );
                      })
                    )}
                  </View>
                )}
              </View>
            )}

            <View style={styles.mapScopeQuickRow}>
              <TouchableOpacity
                style={[
                  styles.mapScopeQuickBtn,
                  mapScopeKey === 'all_thailand' && styles.mapScopeQuickBtnActive,
                ]}
                onPress={() => handleSelectMapScope('all_thailand')}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.mapScopeQuickText,
                    mapScopeKey === 'all_thailand' && styles.mapScopeQuickTextActive,
                  ]}
                  numberOfLines={1}
                >
                  🇹🇭 ทั้งประเทศ
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.mapScopeQuickBtn,
                  mapScopeKey === 'unlocked_zones' && styles.mapScopeQuickBtnActive,
                ]}
                onPress={() => handleSelectMapScope('unlocked_zones')}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.mapScopeQuickText,
                    mapScopeKey === 'unlocked_zones' && styles.mapScopeQuickTextActive,
                  ]}
                  numberOfLines={1}
                >
                  🟢 โซนเปิดบริการ
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.mapScopeQuickBtn}
                onPress={() => {
                  setFocusTarget(null);
                  fleetMapRef.current?.postMessage?.({
                    type: 'SET_VIEWPORT_BOUNDS',
                    ...activeMapViewport,
                    fitMarkersOnly: true,
                    forceFullBounds: false,
                  });
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.mapScopeQuickText} numberOfLines={1}>
                  🎯 พอดีหมุด
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.mapScopeQuickBtn, styles.mapScopeSyncBtn]}
                onPress={() => void refreshFleetLive(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.mapScopeSyncText} numberOfLines={1}>
                  {syncingFleetLive ? '⏳ ซิงก์...' : '🔄 ซิงก์สด'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ gap: 6, marginTop: 6 }}>
              <CompactSelectDropdown
                inlineMode={true}
                value={
                  selectedProvinceForMap && mapScopeKey.startsWith('district:')
                    ? `province:${selectedProvinceForMap.code}`
                    : mapScopeKey
                }
                options={mapPrimaryScopeOptions}
                onSelect={(val) => handleSelectMapScope(String(val))}
                title="เลือกพื้นที่ดูแผนที่ (ทั้งประเทศ / ภาค / 77 จังหวัด)"
                placeholder="เลือกพื้นที่ / จังหวัด..."
                buttonStyle={{ paddingVertical: 8, paddingHorizontal: 10 }}
              />
              {selectedProvinceForMap && mapDistrictScopeOptions.length > 0 && (
                <CompactSelectDropdown
                  inlineMode={true}
                  value={mapScopeKey}
                  options={mapDistrictScopeOptions}
                  onSelect={(val) => handleSelectMapScope(String(val))}
                  title={`เลือกโซนอำเภอใน${selectedProvinceForMap.code === '10' ? 'กรุงเทพมหานคร' : `จ.${selectedProvinceForMap.name_th}`}`}
                  placeholder="ทุกอำเภอในจังหวัด..."
                  buttonStyle={{ paddingVertical: 7, paddingHorizontal: 10 }}
                />
              )}
            </View>
            <Text style={styles.mapScopeSyncHint} numberOfLines={1}>
              {`📍 ${activeMapViewport.label} • เชื่อม Google Maps ภาษาไทย & จราจรสด`}
              {lastFleetSyncText ? ` • อัปเดต ${lastFleetSyncText}` : ''}
            </Text>
          </View>

          {/* Map Tabs (All / Riders / Shops) */}
          <View style={styles.tabContainer}>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'riders' && styles.tabBtnActive]}
              onPress={() => handleTabChange('riders')}
            >
              <Text style={[styles.tabText, mapTab === 'riders' && styles.tabTextActive]}>
                🛵 ไรเดอร์ ({displayedOnlineRidersCount}/{displayedMapRiders.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'shops' && styles.tabBtnActive]}
              onPress={() => handleTabChange('shops')}
            >
              <Text style={[styles.tabText, mapTab === 'shops' && styles.tabTextActive]}>
                🏪 ร้านค้า ({displayedOpenShopsCount}/{displayedMapShops.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'all' && styles.tabBtnActive]}
              onPress={() => handleTabChange('all')}
            >
              <Text style={[styles.tabText, mapTab === 'all' && styles.tabTextActive]}>
                🌐 ทั้งหมด ({displayedOnlineRidersCount + displayedOpenShopsCount}/{displayedMapRiders.length + displayedMapShops.length})
              </Text>
            </TouchableOpacity>
          </View>

          {/* Unified Google Map Layer Switcher (100% Identical Live Pins, Popups & Data) */}
          <View style={styles.viewModeRow}>
            {(
              [
                { key: 'roadmap', label: '🗺️ Google ถนนสด' },
                { key: 'traffic', label: '🚦 จราจรสด' },
                { key: 'satellite', label: '🛰️ Google ดาวเทียม' },
              ] as const
            ).map((layer) => {
              const active = mapLayerMode === layer.key;
              return (
                <TouchableOpacity
                  key={layer.key}
                  style={[styles.viewModeBtn, active && styles.viewModeBtnActive]}
                  onPress={() => handleChangeMapLayer(layer.key)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.viewModeText, active && styles.viewModeTextActive]}
                    numberOfLines={1}
                  >
                    {layer.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <ScrollView
            ref={modalScrollRef}
            style={styles.modalBody}
            scrollEnabled={!fleetMapTouchActive}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 60 }}
          >
            {/* Live Interactive Map Box */}
            <View style={styles.mapFrameCard}>
              <View style={[styles.mapFrameHeader, { flexWrap: 'wrap', gap: 8 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 160 }}>
                  <Text style={styles.mapPinIcon}>
                    {focusTarget
                      ? '🎯'
                      : mapLayerMode === 'satellite'
                      ? '🛰️'
                      : mapLayerMode === 'traffic'
                      ? '🚦'
                      : '🗺️'}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.mapTargetTitle} numberOfLines={1}>
                      {focusTarget
                        ? `📍 กำลังชี้พิกัด: ${activeTitle}`
                        : `${activeMapViewport.label} • ${
                            mapTab === 'riders'
                              ? `ไรเดอร์ ${displayedOnlineRidersCount}/${displayedMapRiders.length}`
                              : mapTab === 'shops'
                              ? `ร้านค้า ${displayedOpenShopsCount}/${displayedMapShops.length}`
                              : `รวม ${displayedOnlineRidersCount + displayedOpenShopsCount}/${displayedMapRiders.length + displayedMapShops.length}`
                          }`}
                    </Text>
                    <Text style={styles.mapCoordsText} numberOfLines={1}>
                      {focusTarget
                        ? `พิกัด GPS: ${activeLat.toFixed(5)}, ${activeLng.toFixed(5)} (ซูมระดับ 16)`
                        : `ลาก 1 นิ้วเลื่อนซ้าย-ขวาได้ • ซูม ${activeMapViewport.zoom} • ข้อมูลชุดเดียวกันทุกมุมมอง`}
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <TouchableOpacity
                    style={[
                      styles.fleetExpandMapBtn,
                      fleetMapExpanded && styles.fleetExpandMapBtnActive,
                    ]}
                    onPress={handleToggleFleetMapExpanded}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.fleetExpandMapText,
                        fleetMapExpanded && styles.fleetExpandMapTextActive,
                      ]}
                    >
                      {fleetMapExpanded ? '🗕 ย่อแมพ' : '⛶ ขยายแมพ'}
                    </Text>
                  </TouchableOpacity>
                  {focusTarget && (
                    <TouchableOpacity
                      style={styles.resetFocusBtn}
                      onPress={() => {
                        setFocusTarget(null);
                        fleetMapRef.current?.postMessage?.({
                          type: 'SET_VIEWPORT_BOUNDS',
                          ...activeMapViewport,
                          forceFullBounds: mapScopeKey === 'all_thailand',
                        });
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.resetFocusText}>🌐 รวมพื้นที่</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.openExternalMapBtn}
                    onPress={() =>
                      focusTarget
                        ? FleetService.openInGoogleMaps(activeLat, activeLng, activeTitle)
                        : FleetService.openAreaInGoogleMaps(
                            activeMapViewport.centerLat,
                            activeMapViewport.centerLng,
                            activeMapViewport.zoom
                          )
                    }
                    activeOpacity={0.8}
                  >
                    <Text style={styles.openExternalMapText}>เปิด Google Maps ↗</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Single Unified Google Maps Live Multi-Marker WebView (locks parent ScrollView while dragging) */}
              <View
                style={{
                  width: '100%',
                  height: fleetMapExpanded ? 520 : 360,
                  borderRadius: 12,
                  overflow: 'hidden',
                }}
                onTouchStart={() => setFleetMapTouchActive(true)}
                onTouchEnd={() => setFleetMapTouchActive(false)}
                onTouchCancel={() => setFleetMapTouchActive(false)}
              >
                <DumriMapWebView
                  ref={fleetMapRef}
                  title="All Fleet Markers Map"
                  html={multiMarkerHtml}
                  onMessage={handleFleetMapMessage}
                  onTouchStart={() => setFleetMapTouchActive(true)}
                  onTouchEnd={() => setFleetMapTouchActive(false)}
                  onTouchCancel={() => setFleetMapTouchActive(false)}
                  style={{ width: '100%', height: '100%' }}
                />
              </View>
            </View>

            {/* List Section: Riders */}
            {(mapTab === 'riders' || mapTab === 'all') && (
              <View style={styles.fleetListSection}>
                <View style={styles.listSectionHeader}>
                  <Text style={styles.listSectionTitle}>
                    {normalizedFleetQuery
                      ? `🛵 ไรเดอร์ที่ตรงคำค้น "${fleetPartnerSearch.trim()}" (${displayedOnlineRidersCount}/${displayedMapRiders.length} ออนไลน์)`
                      : `🛵 ไรเดอร์ในพื้นที่ ${activeMapViewport.label} (${displayedOnlineRidersCount}/${displayedMapRiders.length} ออนไลน์)`}
                  </Text>
                  <Text style={styles.listSectionHint}>คลิกเลือกเพื่อดูพิกัดสด หรือกดส่งข้อความ</Text>
                </View>

                {displayedMapRiders.length === 0 && (
                  <View style={styles.mapEmptyStateCard}>
                    <Text style={styles.mapEmptyStateTitle}>
                      {normalizedFleetQuery
                        ? `ไม่พบไรเดอร์ที่ตรงกับ "${fleetPartnerSearch.trim()}"`
                        : `ยังไม่มีไรเดอร์ในพื้นที่ ${activeMapViewport.label}`}
                    </Text>
                    <Text style={styles.mapEmptyStateSub}>
                      {normalizedFleetQuery
                        ? 'ลองค้นด้วยชื่อเล่น เบอร์โทร ทะเบียนรถ หรือกดปุ่ม ✕ เพื่อล้างคำค้น'
                        : 'แผนที่ Google Maps ด้านบนแสดงขอบเขตพื้นที่ปัจจุบันของโซนนี้แล้ว กดเลือก "ทั้งประเทศ" เพื่อดูไรเดอร์ทั้งหมด'}
                    </Text>
                  </View>
                )}

                {displayedMapRiders.map((r) => {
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
                  <Text style={styles.listSectionTitle}>
                    {normalizedFleetQuery
                      ? `🏪 ร้านค้าที่ตรงคำค้น "${fleetPartnerSearch.trim()}" (${displayedOpenShopsCount}/${displayedMapShops.length} เปิดร้าน)`
                      : `🏪 ร้านค้าพาร์ทเนอร์ในพื้นที่ ${activeMapViewport.label} (${displayedOpenShopsCount}/${displayedMapShops.length} เปิดร้าน)`}
                  </Text>
                  <Text style={styles.listSectionHint}>คลิกเลือกเพื่อดูพิกัดร้านบนแผนที่</Text>
                </View>

                {displayedMapShops.length === 0 && (
                  <View style={styles.mapEmptyStateCard}>
                    <Text style={styles.mapEmptyStateTitle}>
                      {normalizedFleetQuery
                        ? `ไม่พบร้านค้าที่ตรงกับ "${fleetPartnerSearch.trim()}"`
                        : `ยังไม่มีร้านค้าพาร์ทเนอร์ในพื้นที่ ${activeMapViewport.label}`}
                    </Text>
                    <Text style={styles.mapEmptyStateSub}>
                      {normalizedFleetQuery
                        ? 'ลองค้นด้วยชื่อร้าน หมวดหมู่ เบอร์โทร ที่อยู่ หรือกดปุ่ม ✕ เพื่อล้างคำค้น'
                        : 'แผนที่ Google Maps ด้านบนแสดงขอบเขตพื้นที่ปัจจุบันของโซนนี้แล้ว กดเลือก "ทั้งประเทศ" เพื่อดูร้านค้าทั้งหมด'}
                    </Text>
                  </View>
                )}

                {displayedMapShops.map((s) => {
                  const isSelected = selectedShop?.id === s.id;
                  const isFocused = focusTarget?.type === 'shop' && focusTarget.id === s.id;
                  const isClosed = !s.is_open;
                  const shopVis = resolveAdminMapShopVisual({
                    category: s.category,
                    businessType: s.business_type,
                    description: s.description,
                    name: s.name,
                  });
                  return (
                    <View
                      key={`shop-${s.id}`}
                      style={[
                        styles.itemCard,
                        (isFocused || isSelected) && styles.itemCardSelected,
                        isClosed && { borderColor: '#E2E8F0', opacity: 0.8 },
                      ]}
                    >
                      <View style={styles.itemHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <View
                            style={[
                              styles.shopAvatarBadge,
                              !isClosed
                                ? {
                                    backgroundColor: shopVis.badgeBgColor,
                                    borderWidth: 1,
                                    borderColor: shopVis.badgeBorderColor,
                                  }
                                : { backgroundColor: '#F1F5F9' },
                            ]}
                          >
                            <Text style={styles.riderAvatarText}>{shopVis.icon}</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.itemTitle, isClosed && { color: '#475569' }]}>{s.name}</Text>
                            <Text style={styles.itemMeta}>
                              หมวดหมู่: {s.category} • <Text style={{ color: '#B45309' }}>★</Text> {s.rating}
                            </Text>
                          </View>
                        </View>
                        <View
                          style={[
                            styles.statusPill,
                            isClosed ? styles.statusPillRed : styles.statusPillGreen,
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusPillText,
                              isClosed ? styles.statusPillTextRed : styles.statusPillTextGreen,
                            ]}
                          >
                            {isClosed ? 'ปิดร้าน' : 'เปิดให้บริการ'}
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
                          onPress={() => void callPhoneNumber(s.phone, s.name)}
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

            {/* Quick Template Dropdown (Founder Rule #53: >= 5 options MUST use CompactSelectDropdown) */}
            <View style={{ marginBottom: 12 }}>
              <CompactSelectDropdown
                inlineMode
                label="⚡ ข้อความด่วนสำเร็จรูป (เลือกเพื่อเติมข้อความ):"
                title="เลือกข้อความด่วนส่งหาไรเดอร์"
                placeholder="แตะเพื่อเลือกข้อความด่วนสำเร็จรูป..."
                prefixIcon="⚡"
                value={messageText}
                options={[
                  {
                    label: '🚀 มีออเดอร์หนาแน่นในโซนคุณ กรุณาสแตนด์บายรับงาน',
                    value: '🚀 มีออเดอร์หนาแน่นในโซนคุณ กรุณาสแตนด์บายรับงาน',
                  },
                  {
                    label: '📍 ลูกค้าสอบถามตำแหน่งจัดส่ง กำลังรอนำส่งอาหารครับ',
                    value: '📍 ลูกค้าสอบถามตำแหน่งจัดส่ง กำลังรอนำส่งอาหารครับ',
                  },
                  {
                    label: '⚠️ สภาพอากาศมีฝนตก โปรดขับขี่ด้วยความระมัดระวัง',
                    value: '⚠️ สภาพอากาศมีฝนตก โปรดขับขี่ด้วยความระมัดระวัง',
                  },
                  {
                    label: '🏪 ร้านค้าเตรียมอาหารพร้อมแล้ว สามารถเข้ารับได้ทันที',
                    value: '🏪 ร้านค้าเตรียมอาหารพร้อมแล้ว สามารถเข้ารับได้ทันที',
                  },
                  {
                    label: '🎉 ทำรอบได้ตามเป้าหมายโบนัสแล้ว ยอดเยี่ยมมากครับ!',
                    value: '🎉 ทำรอบได้ตามเป้าหมายโบนัสแล้ว ยอดเยี่ยมมากครับ!',
                  },
                ]}
                onSelect={(val) => setMessageText(String(val))}
              />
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

            {loadingBreakdown && breakdownData.length === 0 ? (
              <View style={{ paddingVertical: 40, alignItems: 'center', gap: 10 }}>
                <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
                <Text style={{ color: '#475569', fontSize: 13 }}>กำลังโหลดยอดขายแยกรายร้าน...</Text>
              </View>
            ) : null}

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
                                    GP ({o.gp_percent ?? 3}%): <Text style={[styles.orderFinBold, { color: '#15803D' }]}>฿{o.gp_amount.toFixed(2)}</Text>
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
            <View style={[styles.breakdownFooter, { paddingBottom: sheetBottomPad }]}>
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
              {loadingMonthly && !annualSummary ? (
                <View style={{ paddingVertical: 40, alignItems: 'center', gap: 10 }}>
                  <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
                  <Text style={{ color: '#475569', fontSize: 13 }}>กำลังโหลดรายงานรายเดือน &amp; รายปี...</Text>
                </View>
              ) : null}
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
                      <Text style={[styles.annualStatVal, { color: MERCHANT_COLORS.teal }]}>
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
                  inlineMode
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
                  แสดงยอดเงินจริงที่เก็บได้จากแต่ละระดับ GP (เช่น 3%, 7%, 10% หรืออัตราที่ปรับเอง)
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
                        setScopedNotifications((prev) =>
                          prev.map((n) =>
                            n.id === item.id
                              ? {
                                  ...n,
                                  is_read: true,
                                  read_by_admin_ids: adminAccess
                                    ? Array.from(new Set([...(n.read_by_admin_ids || []), adminAccess.user_id]))
                                    : n.read_by_admin_ids,
                                }
                              : n
                          )
                        );
                        setNotifModalVisible(false);
                        await AdminNotificationService.markAsReadForAdmin(adminAccess, item.id);
                        await loadDashboard();
                        if (
                          item.action_url &&
                          isKnownAdminRoutePathname(item.action_url) &&
                          isAllowedAdminPathname(item.action_url, adminAccess)
                        ) {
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

      {/* Top-Level Modal: 24/7 Cloud Watchdog Mobile Control Center (Super Admin Only) */}
      <Modal
        visible={showWatchdogModal && isSuperAdmin}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setShowWatchdogModal(false)}
      >
        <SafeAreaView edges={['top', 'bottom']} style={styles.modalSafeContainer}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.modalTitle}>🛡️ ศูนย์ควบคุมยามเฝ้าระบบ 24 ชม.</Text>
              <Text style={styles.modalSubtitle}>
                {`ทำงานบนคลาวด์ Supabase ทุก 5 นาทีแม้ปิดคอม • 0 Token${
                  watchdogStatus?.watchdog_cron_active ? ' • Cron ทำงานปกติ' : ''
                }`}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setShowWatchdogModal(false)}
              activeOpacity={0.8}
            >
              <Text style={styles.modalCloseText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.modalBody}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: sheetBottomPad + 48, gap: 12 }}
          >
            <TouchableOpacity
              style={[
                styles.watchdogPrimaryScanBtn,
                triggeringWatchdog && { opacity: 0.65 },
              ]}
              onPress={() => void handleTriggerWatchdogNow()}
              disabled={triggeringWatchdog}
              activeOpacity={0.85}
            >
              <Text style={styles.watchdogPrimaryScanBtnText}>
                {triggeringWatchdog
                  ? '⏳ กำลังตรวจและซ่อมระบบสด...'
                  : '🔄 สั่งตรวจและซ่อมระบบสดเดี๋ยวนี้ (0 Token)'}
              </Text>
            </TouchableOpacity>

            {/* 24h KPI Summary */}
            <View style={styles.watchdogKpiRow}>
              <View style={styles.watchdogKpiBox}>
                <Text style={styles.watchdogKpiVal}>
                  {watchdogStatus?.last_24h_summary.runs ?? 0}
                </Text>
                <Text style={styles.watchdogKpiLabel}>รอบตรวจ 24 ชม.</Text>
              </View>
              <View style={styles.watchdogKpiBox}>
                <Text style={[styles.watchdogKpiVal, { color: '#047857' }]}>
                  {watchdogStatus?.last_24h_summary.total_auto_heals ?? 0}
                </Text>
                <Text style={styles.watchdogKpiLabel}>ซ่อมค้างอัตโนมัติ</Text>
              </View>
              <View style={styles.watchdogKpiBox}>
                <Text
                  style={[
                    styles.watchdogKpiVal,
                    {
                      color:
                        (watchdogStatus?.last_24h_summary.total_threats_blocked ?? 0) > 0
                          ? '#DC2626'
                          : '#0F172A',
                    },
                  ]}
                >
                  {watchdogStatus?.last_24h_summary.total_threats_blocked ?? 0}
                </Text>
                <Text style={styles.watchdogKpiLabel}>ระงับต้องสงสัย</Text>
              </View>
            </View>

            {/* Auto-Suspended Accounts Management */}
            <View style={styles.watchdogSectionCard}>
              <Text style={styles.watchdogSectionTitle}>
                {`🔒 บัญชีที่ถูกระงับชั่วคราว (${watchdogStatus?.suspended_accounts.length ?? 0})`}
              </Text>
              {(watchdogStatus?.suspended_accounts.length ?? 0) === 0 ? (
                <Text style={styles.watchdogEmptyText}>
                  ✅ ไม่มีบัญชีที่ถูกระงับชั่วคราวในขณะนี้
                </Text>
              ) : (
                watchdogStatus!.suspended_accounts.map((acc) => {
                  const isBusy = resolvingSuspendedId === acc.user_id;
                  return (
                    <View key={`susp-${acc.user_id}`} style={styles.watchdogSuspendItem}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                        <Text style={styles.watchdogSuspendName} numberOfLines={1}>
                          {`${acc.full_name} (${acc.role})`}
                        </Text>
                        <Text style={styles.watchdogSuspendMeta}>
                          {acc.phone || `#${acc.user_id}`}
                        </Text>
                      </View>
                      <Text style={styles.watchdogSuspendReason}>
                        {`เหตุผล: ${acc.suspend_audit?.reason || 'ถูกระงับโดยระบบหรือผู้ดูแล'}`}
                      </Text>
                      <TextInput
                        style={styles.watchdogNoteInput}
                        value={suspendActionNotes[acc.user_id] || ''}
                        onChangeText={(txt) =>
                          setSuspendActionNotes((prev) => ({ ...prev, [acc.user_id]: txt }))
                        }
                        placeholder="หมายเหตุการปลดล็อก / แบนถาวร (ถ้ามี)"
                        placeholderTextColor="#64748B"
                      />
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                        <TouchableOpacity
                          style={[styles.watchdogRestoreBtn, isBusy && { opacity: 0.6 }]}
                          disabled={isBusy}
                          onPress={() => handleResolveSuspendedAccount(acc, 'restore_active')}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.watchdogRestoreBtnText}>
                            {isBusy ? 'กำลังบันทึก...' : '✅ ปลดล็อกคืนปกติ'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.watchdogBanBtn, isBusy && { opacity: 0.6 }]}
                          disabled={isBusy}
                          onPress={() => handleResolveSuspendedAccount(acc, 'ban_permanent')}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.watchdogBanBtnText}>🚫 แบนถาวร</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </View>

            {/* 6 Live Queues (1-Tap Jump) */}
            <View style={styles.watchdogSectionCard}>
              <Text style={styles.watchdogSectionTitle}>📋 คิวงานเฝ้าระวังสด</Text>
              {[
                {
                  label: '🚨 SOS รอรับเคส',
                  count: watchdogStatus?.live_queues.open_sos ?? 0,
                  route: '/(admin)/community-sos?tab=sos',
                },
                {
                  label: '🧾 สลิปอาหาร/ซักผ้ารอตรวจ',
                  count: watchdogStatus?.live_queues.pending_slips ?? 0,
                  route: '/(admin)/verify?tab=slips',
                },
                {
                  label: '💳 เติมเครดิตไรเดอร์รอตรวจ',
                  count: watchdogStatus?.live_queues.pending_topups ?? 0,
                  route: '/(admin)/ledger?tab=rider_topups',
                },
                {
                  label: '💸 คำขอคืนเงินลูกค้า',
                  count: watchdogStatus?.live_queues.pending_refunds ?? 0,
                  route: '/(admin)/ledger?tab=refunds',
                },
                {
                  label: '🏦 คำขอถอนเงินพาร์ทเนอร์',
                  count: watchdogStatus?.live_queues.pending_withdrawals ?? 0,
                  route: '/(admin)/verify?tab=withdrawals',
                },
                {
                  label: '⚙️ Cron ล้มเหลว (24 ชม.)',
                  count: watchdogStatus?.live_queues.failed_crons_24h ?? 0,
                  route: null,
                },
              ].map((qItem) => (
                <TouchableOpacity
                  key={qItem.label}
                  style={styles.watchdogQueueRow}
                  disabled={!qItem.route}
                  onPress={() => {
                    if (!qItem.route) return;
                    setShowWatchdogModal(false);
                    router.push(qItem.route as any);
                  }}
                  activeOpacity={qItem.route ? 0.75 : 1}
                >
                  <Text style={styles.watchdogQueueLabel}>{qItem.label}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View
                      style={[
                        styles.watchdogQueuePill,
                        { backgroundColor: qItem.count > 0 ? '#FEE2E2' : '#DCFCE7' },
                      ]}
                    >
                      <Text
                        style={[
                          styles.watchdogQueuePillText,
                          { color: qItem.count > 0 ? '#B91C1C' : '#15803D' },
                        ]}
                      >
                        {String(qItem.count)}
                      </Text>
                    </View>
                    {qItem.route ? <Text style={{ color: '#64748B', fontSize: 14 }}>›</Text> : null}
                  </View>
                </TouchableOpacity>
              ))}
            </View>

            {/* Supabase Capacity Bars */}
            <View style={styles.watchdogSectionCard}>
              <Text style={styles.watchdogSectionTitle}>💾 พื้นที่คลาวด์ Supabase</Text>
              {[
                {
                  label: 'Database',
                  used: watchdogStatus?.db_size_mb ?? 0,
                  limit: 8192,
                },
                {
                  label: 'Storage (รูปสลิป/หลักฐาน)',
                  used: watchdogStatus?.storage_size_mb ?? 0,
                  limit: 102400,
                },
              ].map((cap) => {
                const pct = Math.min(100, cap.limit > 0 ? (cap.used / cap.limit) * 100 : 0);
                return (
                  <View key={cap.label} style={{ marginTop: 8 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                      <Text style={styles.watchdogCapLabel}>{cap.label}</Text>
                      <Text style={styles.watchdogCapVal}>
                        {`${cap.used.toFixed(2)} / ${cap.limit.toLocaleString()} MB (${pct.toFixed(1)}%)`}
                      </Text>
                    </View>
                    <View style={styles.watchdogCapTrack}>
                      <View
                        style={[
                          styles.watchdogCapFill,
                          {
                            width: `${Math.max(pct, cap.used > 0 ? 1.5 : 0)}%`,
                            backgroundColor: pct >= 70 ? '#DC2626' : pct >= 50 ? '#D97706' : '#16A34A',
                          },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
            </View>

            {/* Recent 429 Security Blocks */}
            <View style={styles.watchdogSectionCard}>
              <Text style={styles.watchdogSectionTitle}>
                {`🚨 บันทึกบล็อกการยิงถี่ล่าสุด (${watchdogStatus?.recent_security_blocks.length ?? 0})`}
              </Text>
              {(watchdogStatus?.recent_security_blocks.length ?? 0) === 0 ? (
                <Text style={styles.watchdogEmptyText}>
                  ✅ ยังไม่พบพฤติกรรมยิงถี่ผิดปกติ (rate_limit_429)
                </Text>
              ) : (
                watchdogStatus!.recent_security_blocks.map((blk) => (
                  <View key={`blk-${blk.id}`} style={styles.watchdogBlockRow}>
                    <Text style={styles.watchdogBlockTitle} numberOfLines={1}>
                      {`${blk.signal_type} • ${blk.context}`}
                    </Text>
                    <Text style={styles.watchdogBlockSub} numberOfLines={1}>
                      {`${blk.user_name || (blk.user_id ? `ผู้ใช้ #${blk.user_id}` : 'ไม่ระบุ')} • ${
                        blk.created_at
                          ? new Date(blk.created_at).toLocaleString('th-TH', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '-'
                      }`}
                    </Text>
                  </View>
                ))
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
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
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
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
  mapScopeBar: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  fleetSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
    marginBottom: 6,
    gap: 6,
  },
  fleetSearchIcon: {
    fontSize: 13,
  },
  fleetSearchInput: {
    flex: 1,
    fontSize: 12.5,
    color: '#0F172A',
    paddingVertical: 0,
    ...makeFontStyle('600', 'thai'),
  },
  fleetSearchClearBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fleetSearchClearText: {
    fontSize: 11,
    color: '#334155',
    ...makeFontStyle('800', 'thai'),
  },
  fleetSearchMetaWrap: {
    marginBottom: 6,
  },
  fleetSearchMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginBottom: 4,
    gap: 8,
  },
  fleetSearchMetaText: {
    flex: 1,
    fontSize: 11,
    color: '#047857',
    ...makeFontStyle('700', 'thai'),
  },
  fleetSearchToggleText: {
    fontSize: 11,
    color: '#0369A1',
    ...makeFontStyle('800', 'thai'),
  },
  fleetSearchResultsCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    overflow: 'hidden',
  },
  fleetSearchEmptyText: {
    fontSize: 11.5,
    color: '#64748B',
    paddingVertical: 10,
    paddingHorizontal: 12,
    textAlign: 'center',
    ...makeFontStyle('600', 'thai'),
  },
  fleetSearchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 8,
  },
  fleetSearchResultIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fleetSearchResultTitle: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
  },
  fleetSearchResultSub: {
    fontSize: 10.5,
    color: '#64748B',
    marginTop: 1,
    ...makeFontStyle('500', 'thai'),
  },
  fleetSearchJumpBadge: {
    fontSize: 11,
    color: '#B45309',
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
    ...makeFontStyle('800', 'thai'),
  },
  fleetExpandMapBtn: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  fleetExpandMapBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  fleetExpandMapText: {
    fontSize: 11.5,
    color: '#334155',
    ...makeFontStyle('800', 'thai'),
  },
  fleetExpandMapTextActive: {
    color: '#FACC15',
  },
  mapScopeQuickRow: {
    flexDirection: 'row',
    gap: 6,
  },
  mapScopeQuickBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapScopeQuickBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  mapScopeQuickText: {
    fontSize: 11,
    color: '#334155',
    ...makeFontStyle('800', 'thai'),
  },
  mapScopeQuickTextActive: {
    color: '#FACC15',
  },
  mapScopeSyncBtn: {
    backgroundColor: '#ECFDF5',
    borderColor: '#6EE7B7',
  },
  mapScopeSyncText: {
    fontSize: 11,
    color: '#047857',
    ...makeFontStyle('800', 'thai'),
  },
  mapScopeSyncHint: {
    marginTop: 5,
    fontSize: 11,
    color: '#475569',
    ...makeFontStyle('600', 'thai'),
  },
  mapEmptyStateCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 10,
  },
  mapEmptyStateTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    textAlign: 'center',
    ...makeFontStyle('800', 'thai'),
  },
  mapEmptyStateSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
    ...makeFontStyle('500', 'thai'),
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
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderTopWidth: 3,
    borderTopColor: MERCHANT_COLORS.gold,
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
    color: MERCHANT_COLORS.textMuted,
  },
  breakdownKpiVal: {
    fontSize: 16,
    fontWeight: '900',
    color: MERCHANT_COLORS.textPrimary,
    marginTop: 2,
  },
  breakdownKpiDivider: {
    width: 1,
    backgroundColor: MERCHANT_COLORS.border,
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
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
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
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderTopWidth: 3,
    borderTopColor: MERCHANT_COLORS.gold,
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
    color: MERCHANT_COLORS.textPrimary,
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
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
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
    backgroundColor: MERCHANT_COLORS.border,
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
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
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
    flex: 1,
    flexShrink: 1,
    marginRight: 6,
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
    gap: 8,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  hubMorningCol: {
    flex: 1,
    minWidth: 0,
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
    lineHeight: 15,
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
    flex: 1,
    flexShrink: 1,
    fontSize: 12,
    color: '#CBD5E1',
    ...makeFontStyle('600'),
  },
  hubHeroBottomAction: {
    flexShrink: 0,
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
    paddingHorizontal: 2,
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
  watchdogStripCard: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 6,
  },
  watchdogLiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  watchdogStripTitle: {
    fontSize: 12.5,
    flexShrink: 1,
    ...makeFontStyle('800', 'thai'),
  },
  watchdogStripSub: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
    ...makeFontStyle('500', 'thai'),
  },
  watchdogStripActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  watchdogScanBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 8,
  },
  watchdogScanBtnText: {
    color: '#FACC15',
    fontSize: 11,
    ...makeFontStyle('800', 'thai'),
  },
  watchdogOpenBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 8,
  },
  watchdogOpenBtnText: {
    color: '#0F172A',
    fontSize: 11,
    ...makeFontStyle('800', 'thai'),
  },
  watchdogPrimaryScanBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  watchdogPrimaryScanBtnText: {
    color: '#FACC15',
    fontSize: 13.5,
    ...makeFontStyle('900', 'thai'),
  },
  watchdogKpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  watchdogKpiBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  watchdogKpiVal: {
    fontSize: 20,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  watchdogKpiLabel: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
    ...makeFontStyle('600', 'thai'),
  },
  watchdogSectionCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
  },
  watchdogSectionTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    marginBottom: 8,
    ...makeFontStyle('800', 'thai'),
  },
  watchdogEmptyText: {
    fontSize: 12,
    color: '#15803D',
    paddingVertical: 4,
    ...makeFontStyle('600', 'thai'),
  },
  watchdogSuspendItem: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    marginTop: 6,
  },
  watchdogSuspendName: {
    flex: 1,
    fontSize: 13,
    color: '#991B1B',
    ...makeFontStyle('800', 'thai'),
  },
  watchdogSuspendMeta: {
    fontSize: 11.5,
    color: '#7F1D1D',
    ...makeFontStyle('600'),
  },
  watchdogSuspendReason: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 4,
    ...makeFontStyle('500', 'thai'),
  },
  watchdogNoteInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12,
    color: '#0F172A',
    marginTop: 8,
  },
  watchdogRestoreBtn: {
    flex: 1,
    backgroundColor: '#15803D',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  watchdogRestoreBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('800', 'thai'),
  },
  watchdogBanBtn: {
    flex: 1,
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  watchdogBanBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('800', 'thai'),
  },
  watchdogQueueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  watchdogQueueLabel: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('600', 'thai'),
  },
  watchdogQueuePill: {
    minWidth: 26,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    alignItems: 'center',
  },
  watchdogQueuePillText: {
    fontSize: 11.5,
    ...makeFontStyle('800'),
  },
  watchdogCapLabel: {
    fontSize: 12,
    color: '#334155',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('600', 'thai'),
  },
  watchdogCapVal: {
    fontSize: 11.5,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  watchdogCapTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  watchdogCapFill: {
    height: '100%',
    borderRadius: 4,
  },
  watchdogBlockRow: {
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  watchdogBlockTitle: {
    fontSize: 12,
    color: '#991B1B',
    ...makeFontStyle('700'),
  },
  watchdogBlockSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500', 'thai'),
  },
});
