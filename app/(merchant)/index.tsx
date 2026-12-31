import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AppState,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  Platform,
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { LaundryService } from '../../src/services/laundryService';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { getMerchantGpTier, calculateMerchantPlatformFee } from '../../src/utils/pricing';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { AnimatedBellBadge } from '../../src/components/DumriNumberMotions';
import { showQuickToast } from '../../src/components/QuickToastHost';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { PartnerHelpGuideModal } from '../../src/components/PartnerHelpGuideModal';
import { MerchantPrinterPosModal } from '../../src/components/MerchantPrinterPosModal';
import { MerchantPrinterPosService } from '../../src/services/merchantPrinterPosService';
import type { PrinterLiveStatus } from '../../src/utils/thermalReceipt';
import { OrderVoiceAlertService } from '../../src/services/orderVoiceAlertService';
import {
  checkAlertReadiness,
  type AlertReadinessState,
} from '../../src/services/alertReadinessService';
import { AlertReadinessGateModal } from '../../src/components/AlertReadinessGateModal';
import { MerchantScheduleService } from '../../src/services/merchantScheduleService';
import {
  MerchantHoursService,
  getTodaySchedule,
  type MerchantDaySchedule,
} from '../../src/services/merchantHoursService';
import { MenuService } from '../../src/services/menuService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { HomePreloadService } from '../../src/services/homePreloadService';
import { makeFontStyle } from '../../src/theme/typography';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import {
  PlatformSettingsService,
  type MerchantEffectiveTierInfo,
} from '../../src/services/platformSettingsService';
import { MERCHANT_ROLE_LABELS } from '../../src/utils/merchantStaffRbac';
import {
  MERCHANT_COLORS,
  MERCHANT_RADIUS,
  MERCHANT_SHADOW,
  MERCHANT_HERO_SHADOW,
} from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';
import { switchModalSafely } from '../../src/utils/modalTransition';
import {
  clampMerchantPrepMinutes,
  computeMerchantPrepSlaStats,
  computeMerchantQualityScore,
  DEFAULT_MERCHANT_PREP_MIN,
  MIN_ORDERS_FOR_PREP_PENALTY,
  type MerchantPrepSlaStats,
} from '../../src/utils/merchantPrepSla';

type HubTile = {
  id: string;
  label: string;
  icon: TabIconName;
  iconColor: string;
  tileBg: string;
  badgeText?: string;
  badgeColor?: string;
  onPress: () => void;
};

const ACCEPTED_SALE_STATUSES = new Set([
  'merchant_confirmed',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivering',
  'delivered',
]);

function isConfirmedMerchantSale(o: any): boolean {
  return (
    ACCEPTED_SALE_STATUSES.has(String(o?.status || '')) &&
    (o?.payment_method === 'cash' || o?.payment_status === 'paid')
  );
}

interface MerchantHomeSnapshot {
  shopName: string;
  businessType: 'food' | 'laundry';
  isOpen: boolean | null;
  statusPillText: string;
  isWithinScheduledHours: boolean;
  deviceTimeLabel: string;
  todayHours: MerchantDaySchedule | null;
  todaySales: number;
  todayNet: number;
  todayOrderCount: number;
  pendingOrders: any[];
  qualityScore: number;
  avgRating: number;
  reviewCount: number;
  cancelledCount: number;
  prepSlaStats: MerchantPrepSlaStats;
  lowStockCount: number;
  outOfStockCount: number;
  effectiveTier: MerchantEffectiveTierInfo;
}

const merchantHomeSnapshotCache = new Map<number, MerchantHomeSnapshot>();
registerScreenCacheClearer('merchant:home', () => {
  merchantHomeSnapshotCache.clear();
});

function buildDefaultEffectiveTier(): MerchantEffectiveTierInfo {
  const base = PlatformSettingsService.getMerchantGpTier(0);
  const syncS = PlatformSettingsService.getSettingsSync();
  return {
    ...base,
    source: 'monthly_orders',
    merchantFeeAmount:
      syncS.merchant_fee_enabled && syncS.merchant_fee_type !== 'none'
        ? syncS.merchant_flat_fee ?? 2
        : 0,
    tierLadder: [],
  };
}

export default function MerchantHomeScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { session, isOwner, isStaff, can, loaded: sessionLoaded } = useMerchantStaffSession();
  const sheetBottomPad = useSafeSheetPadding(18);
  const merchantId = Number(profile?.id || 0);
  const initialSnap = merchantId
    ? merchantHomeSnapshotCache.get(merchantId) ||
      HomePreloadService.getCachedMerchantHomeSnapshotSync(merchantId) ||
      undefined
    : undefined;
  const mountedMerchantRef = useRef<number>(merchantId);
  mountedMerchantRef.current = merchantId;
  const lastHydratedMerchantRef = useRef<number>(merchantId);

  const [shopName, setShopName] = useState(initialSnap?.shopName || 'ร้านค้า DUMRI');
  const [businessType, setBusinessType] = useState<'food' | 'laundry'>(initialSnap?.businessType || 'food');
  const [isOpen, setIsOpen] = useState<boolean | null>(initialSnap ? initialSnap.isOpen : null);
  const [statusPillText, setStatusPillText] = useState(
    initialSnap?.statusPillText || 'กำลังตรวจเวลาทำการ...'
  );
  const [isWithinScheduledHours, setIsWithinScheduledHours] = useState(
    initialSnap ? initialSnap.isWithinScheduledHours : true
  );
  const [deviceTimeLabel, setDeviceTimeLabel] = useState(initialSnap?.deviceTimeLabel || '');
  const [togglingOpen, setTogglingOpen] = useState(false);
  const togglingOpenRef = useRef(false);
  const applyingOpenRef = useRef(false);
  const [readinessGateVisible, setReadinessGateVisible] = useState(false);
  const [readinessState, setReadinessState] = useState<AlertReadinessState | null>(null);
  const pendingOpenShopRef = useRef(false);
  const [todayHours, setTodayHours] = useState<MerchantDaySchedule | null>(
    initialSnap?.todayHours || null
  );
  const [loading, setLoading] = useState(!initialSnap);
  const [refreshing, setRefreshing] = useState(false);

  // Real Today KPIs
  const [todaySales, setTodaySales] = useState(initialSnap?.todaySales ?? 0);
  const [todayNet, setTodayNet] = useState(initialSnap?.todayNet ?? 0);
  const [todayOrderCount, setTodayOrderCount] = useState(initialSnap?.todayOrderCount ?? 0);
  const [pendingOrders, setPendingOrders] = useState<any[]>(initialSnap?.pendingOrders ?? []);
  const [qualityScore, setQualityScore] = useState(initialSnap?.qualityScore ?? 100);
  const [avgRating, setAvgRating] = useState(initialSnap?.avgRating ?? 0);
  const [reviewCount, setReviewCount] = useState(initialSnap?.reviewCount ?? 0);
  const [cancelledCount, setCancelledCount] = useState(initialSnap?.cancelledCount ?? 0);
  const [prepSlaStats, setPrepSlaStats] = useState<MerchantPrepSlaStats>(
    initialSnap?.prepSlaStats || {
      evaluatedPrepOrders: 0,
      onTimePrepCount: 0,
      onTimePrepRate: null,
      avgPrepMinutes: null,
      prepPenalty: 0,
      basePrepMinutes: DEFAULT_MERCHANT_PREP_MIN,
    }
  );
  const [lowStockCount, setLowStockCount] = useState(initialSnap?.lowStockCount ?? 0);
  const [outOfStockCount, setOutOfStockCount] = useState(initialSnap?.outOfStockCount ?? 0);

  // Modals
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [helpGuideVisible, setHelpGuideVisible] = useState(false);
  const [printerPosModalVisible, setPrinterPosModalVisible] = useState(false);
  const [guideModalVisible, setGuideModalVisible] = useState(false);
  const [qualityModalVisible, setQualityModalVisible] = useState(false);
  const [printerStatus, setPrinterStatus] = useState<PrinterLiveStatus | null>(() =>
    merchantId ? MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId) : null
  );
  const [testingVoice, setTestingVoice] = useState(false);
  const [effectiveTier, setEffectiveTier] = useState<MerchantEffectiveTierInfo>(
    () => initialSnap?.effectiveTier || buildDefaultEffectiveTier()
  );

  const applyHomeSnapshot = useCallback((snap: MerchantHomeSnapshot) => {
    setShopName(snap.shopName);
    setBusinessType(snap.businessType);
    setIsOpen(snap.isOpen);
    setStatusPillText(snap.statusPillText);
    setIsWithinScheduledHours(snap.isWithinScheduledHours);
    setDeviceTimeLabel(snap.deviceTimeLabel);
    setTodayHours(snap.todayHours);
    setTodaySales(snap.todaySales);
    setTodayNet(snap.todayNet);
    setTodayOrderCount(snap.todayOrderCount);
    setPendingOrders(snap.pendingOrders);
    setQualityScore(snap.qualityScore);
    setAvgRating(snap.avgRating);
    setReviewCount(snap.reviewCount);
    setCancelledCount(snap.cancelledCount);
    setPrepSlaStats(snap.prepSlaStats);
    setLowStockCount(snap.lowStockCount);
    setOutOfStockCount(snap.outOfStockCount);
    setEffectiveTier(snap.effectiveTier);
  }, []);

  const loadShopData = useCallback(
    async (silent = false) => {
      if (!merchantId) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!silent) {
        const pendingPre = HomePreloadService.getInFlightMerchantPreload(merchantId);
        if (pendingPre) {
          await pendingPre.catch(() => null);
        }
        if (mountedMerchantRef.current !== merchantId) return;
        if (HomePreloadService.isMerchantHomeSnapshotFresh(merchantId, 8000)) {
          const freshPre = HomePreloadService.getCachedMerchantHomeSnapshotSync(merchantId);
          if (freshPre) {
            merchantHomeSnapshotCache.set(merchantId, freshPre);
            applyHomeSnapshot(freshPre);
            setLoading(false);
            setRefreshing(false);
            // Still probe printer non-blocking in background
            const cachedPrinter = MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId);
            if (cachedPrinter) setPrinterStatus(cachedPrinter);
            void MerchantPrinterPosService.autoDetectAndConnectPrinter(merchantId)
              .then((detected) => {
                if (mountedMerchantRef.current === merchantId && detected?.status) {
                  setPrinterStatus(detected.status);
                }
              })
              .catch(() => {});
            return;
          }
        }
      }
      const hasSnap =
        merchantHomeSnapshotCache.has(merchantId) ||
        Boolean(HomePreloadService.getCachedMerchantHomeSnapshotSync(merchantId));
      if (!silent && !hasSnap) setLoading(true);

      // Seed printer status immediately and refresh non-blocking in background
      const cachedPrinter = MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId);
      if (cachedPrinter) setPrinterStatus(cachedPrinter);
      void MerchantPrinterPosService.autoDetectAndConnectPrinter(merchantId)
        .then((detected) => {
          if (mountedMerchantRef.current === merchantId && detected?.status) {
            setPrinterStatus(detected.status);
          }
        })
        .catch(() => {});

      try {
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const startOfTodayIso = new Date(startOfToday).toISOString();
        const knownBizType =
          merchantHomeSnapshotCache.get(merchantId)?.businessType ||
          MerchantProfileService.getCachedMerchantProfileSync(merchantId)?.profile?.business_type;
        const skipStockAlerts = knownBizType === 'laundry';

        // Single parallel wave for all core Home dashboard queries
        const [hours, mProfRes, stockAlerts, resolvedTier, liveOrdersRes, claimRes] =
          await Promise.all([
            MerchantHoursService.getHours(merchantId),
            supabase
              .from('merchant_profiles')
              .select(
                'shop_name, is_open, manual_override_state, manual_override_window_key, rating_avg, rating_count, business_type, prep_time_min'
              )
              .eq('user_id', merchantId)
              .maybeSingle(),
            skipStockAlerts
              ? Promise.resolve({ lowStockCount: 0, outOfStockCount: 0 })
              : MenuService.getMenuStockAlertCounts(merchantId).catch(() => ({
                  lowStockCount: 0,
                  outOfStockCount: 0,
                })),
            PlatformSettingsService.resolveMerchantEffectiveTier(merchantId),
            supabase
              .from('orders')
              .select(
                'id, order_no, merchant_id, status, service_type, payment_method, payment_status, subtotal, merchant_payout, gp_percent, is_scheduled, merchant_alert_at, placed_at, accepted_at, ready_at, picked_up_at, delivered_at, order_items(quantity)'
              )
              .eq('merchant_id', merchantId)
              .order('placed_at', { ascending: false })
              .limit(120),
            supabase
              .from('platform_claim_payouts')
              .select('id, order_id, status, merchant_food_payout_comp, created_at')
              .eq('merchant_id', merchantId)
              .gte('created_at', startOfTodayIso),
          ]);

        if (mountedMerchantRef.current !== merchantId) return;

        const mProf = mProfRes?.data || null;
        const nextTodayHours = getTodaySchedule(hours);
        setTodayHours(nextTodayHours);
        const serverOverride = mProf
          ? {
              state:
                mProf.manual_override_state === 'open' || mProf.manual_override_state === 'closed'
                  ? (mProf.manual_override_state as 'open' | 'closed')
                  : null,
              windowKey: mProf.manual_override_window_key || null,
              isOpen: typeof mProf.is_open === 'boolean' ? mProf.is_open : null,
            }
          : undefined;
        const evalStatus = await MerchantScheduleService.evaluateStatus(
          merchantId,
          undefined,
          hours,
          serverOverride
        );
        if (mountedMerchantRef.current !== merchantId) return;

        setIsOpen(evalStatus.isOpen);
        setStatusPillText(evalStatus.statusLabel);
        setIsWithinScheduledHours(evalStatus.isWithinScheduledHours);
        setDeviceTimeLabel(evalStatus.deviceTimeHHMM);

        const nextShopName = mProf?.shop_name || shopName;
        const resolvedBizType: 'food' | 'laundry' =
          mProf?.business_type === 'laundry' ? 'laundry' : 'food';
        const resolvedBasePrepMin = clampMerchantPrepMinutes(Number(mProf?.prep_time_min));
        const resolvedReviewCount =
          mProf && Number(mProf.rating_count) > 0 ? Number(mProf.rating_count) : 0;
        const resolvedAvg =
          mProf && typeof mProf.rating_avg === 'number' && resolvedReviewCount > 0
            ? Number(Number(mProf.rating_avg).toFixed(1))
            : 0;

        if (mProf) {
          if (mProf.shop_name) setShopName(mProf.shop_name);
          setBusinessType(resolvedBizType);
          if (typeof mProf.is_open === 'boolean' && mProf.is_open !== evalStatus.isOpen) {
            void MerchantScheduleService.syncIsOpenToSupabase(merchantId, evalStatus.isOpen, {
              throwOnFailure: false,
            });
          }
        }
        setAvgRating(resolvedAvg);
        setReviewCount(resolvedReviewCount);
        setEffectiveTier(resolvedTier);

        const nextLowStock = resolvedBizType === 'laundry' ? 0 : stockAlerts.lowStockCount;
        const nextOutStock = resolvedBizType === 'laundry' ? 0 : stockAlerts.outOfStockCount;
        setLowStockCount(nextLowStock);
        setOutOfStockCount(nextOutStock);

        let myOrders: any[] = [];
        if (!liveOrdersRes?.error && Array.isArray(liveOrdersRes?.data)) {
          myOrders = liveOrdersRes.data;
        } else {
          myOrders = await DemoStore.getOrders().then((all) =>
            all.filter((o) => o.merchant_id === merchantId)
          );
        }

        let nextTodaySales = 0;
        let nextTodayNet = 0;
        let nextTodayOrderCount = 0;
        let nextPendingOrders: any[] = [];
        let nextCancelledCount = 0;

        if (resolvedBizType === 'laundry') {
          const laundryOrders = await LaundryService.listMerchantOrders(merchantId);
          if (mountedMerchantRef.current !== merchantId) return;
          const todayLaundry = laundryOrders.filter((o) => {
            const t = o.created_at ? new Date(o.created_at).getTime() : 0;
            return t >= startOfToday && o.status !== 'cancelled';
          });
          const grossL = todayLaundry.reduce(
            (sum, o) =>
              sum +
              Number(o.wash_coin_fee || 0) +
              Number(o.dry_coin_fee || 0) +
              Number(o.sachet_total || 0) +
              Number(o.service_fee || 0),
            0
          );
          const netL = todayLaundry.reduce(
            (sum, o) =>
              sum +
              (o.merchant_payout != null && Number.isFinite(Number(o.merchant_payout))
                ? Number(o.merchant_payout)
                : 0),
            0
          );
          nextTodaySales = Number(grossL.toFixed(2));
          nextTodayNet = Number(netL.toFixed(2));
          nextTodayOrderCount = todayLaundry.length;
          nextPendingOrders = laundryOrders
            .filter((o) => o.status === 'pending_washer')
            .map((o) => ({
              ...o,
              subtotal:
                Number(o.wash_coin_fee || 0) +
                Number(o.dry_coin_fee || 0) +
                Number(o.sachet_total || 0) +
                Number(o.service_fee || 0),
            }));
          nextCancelledCount = laundryOrders.filter((o) => o.status === 'cancelled').length;
        } else {
          const todayList = myOrders.filter((o) => {
            const t = o.placed_at ? new Date(o.placed_at).getTime() : 0;
            return t >= startOfToday;
          });

          const validToday = todayList.filter((o) => isConfirmedMerchantSale(o));
          const gross = validToday.reduce((sum, o) => sum + Number(o.subtotal || 0), 0);
          const net = validToday.reduce((sum, o) => {
            if (o.merchant_payout != null && Number.isFinite(Number(o.merchant_payout))) {
              return sum + Number(o.merchant_payout);
            }
            const sub = Number(o.subtotal || 0);
            const gp = (sub * resolvedTier.gpPercent) / 100;
            const fee = resolvedTier.merchantFeeAmount;
            return sum + Math.max(0, sub - gp - fee);
          }, 0);

          // Include credited platform_claim_payouts (merchant_food_payout_comp) for today so customer-no-show compensations are counted
          let todayClaimGrossComp = 0;
          let todayClaimNetComp = 0;
          let todayClaimCount = 0;
          const claimRows = !claimRes?.error && Array.isArray(claimRes?.data) ? claimRes.data : [];
          if (claimRows.length > 0) {
            const countedOrderIds = new Set(validToday.map((o) => Number(o.id)));
            for (const cr of claimRows) {
              const st = String(cr?.status || 'credited').toLowerCase();
              if (st === 'rejected' || st === 'cancelled') continue;
              const comp = Number(cr?.merchant_food_payout_comp ?? 0);
              if (Number.isFinite(comp) && comp > 0) {
                const oid = Number(cr?.order_id || 0);
                if (oid > 0 && countedOrderIds.has(oid)) continue;
                todayClaimNetComp += comp;
                const matchedOrder = myOrders.find((o) => Number(o.id) === oid);
                todayClaimGrossComp += matchedOrder
                  ? Number(matchedOrder.subtotal ?? comp)
                  : comp;
                todayClaimCount += 1;
              }
            }
          }

          nextTodaySales = Number((gross + todayClaimGrossComp).toFixed(2));
          nextTodayNet = Number((net + todayClaimNetComp).toFixed(2));
          nextTodayOrderCount = validToday.length + todayClaimCount;

          nextPendingOrders = myOrders.filter(
            (o) =>
              o.status === 'placed' &&
              (o.payment_method === 'cash' || o.payment_status === 'paid') &&
              (!o.is_scheduled ||
                !o.merchant_alert_at ||
                new Date(o.merchant_alert_at).getTime() <= Date.now())
          );
          nextCancelledCount = myOrders.filter((o) => o.status === 'merchant_rejected').length;
        }

        setTodaySales(nextTodaySales);
        setTodayNet(nextTodayNet);
        setTodayOrderCount(nextTodayOrderCount);
        setPendingOrders(nextPendingOrders);
        setCancelledCount(nextCancelledCount);

        const computedPrepStats =
          resolvedBizType === 'laundry'
            ? {
                evaluatedPrepOrders: 0,
                onTimePrepCount: 0,
                onTimePrepRate: null,
                avgPrepMinutes: null,
                prepPenalty: 0,
                basePrepMinutes: resolvedBasePrepMin,
              }
            : computeMerchantPrepSlaStats(myOrders, resolvedBasePrepMin);
        setPrepSlaStats(computedPrepStats);

        const rejected = myOrders.filter((o) => o.status === 'merchant_rejected').length;
        const { score } = computeMerchantQualityScore({
          totalOrders: myOrders.length,
          rejectedOrders: rejected,
          reviewCount: resolvedReviewCount,
          avgRating: resolvedAvg,
          prepStats: computedPrepStats,
        });
        setQualityScore(score);

        const nextSnap: MerchantHomeSnapshot = {
          shopName: nextShopName,
          businessType: resolvedBizType,
          isOpen: evalStatus.isOpen,
          statusPillText: evalStatus.statusLabel,
          isWithinScheduledHours: evalStatus.isWithinScheduledHours,
          deviceTimeLabel: evalStatus.deviceTimeHHMM,
          todayHours: nextTodayHours,
          todaySales: nextTodaySales,
          todayNet: nextTodayNet,
          todayOrderCount: nextTodayOrderCount,
          pendingOrders: nextPendingOrders,
          qualityScore: score,
          avgRating: resolvedAvg,
          reviewCount: resolvedReviewCount,
          cancelledCount: nextCancelledCount,
          prepSlaStats: computedPrepStats,
          lowStockCount: nextLowStock,
          outOfStockCount: nextOutStock,
          effectiveTier: resolvedTier,
        };
        merchantHomeSnapshotCache.set(merchantId, nextSnap);
        HomePreloadService.setCachedMerchantHomeSnapshotSync(merchantId, nextSnap);
      } catch (e) {
        console.warn('MerchantHomeScreen load warning:', e);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [merchantId]
  );

  useEffect(() => {
    const snap = merchantId
      ? merchantHomeSnapshotCache.get(merchantId) ||
        HomePreloadService.getCachedMerchantHomeSnapshotSync(merchantId) ||
        undefined
      : undefined;
    if (lastHydratedMerchantRef.current !== merchantId) {
      lastHydratedMerchantRef.current = merchantId;
      if (snap) {
        merchantHomeSnapshotCache.set(merchantId, snap);
        applyHomeSnapshot(snap);
        setLoading(false);
      } else {
        setShopName('ร้านค้า DUMRI');
        setBusinessType('food');
        setIsOpen(null);
        setStatusPillText('กำลังตรวจเวลาทำการ...');
        setTodayHours(null);
        setTodaySales(0);
        setTodayNet(0);
        setTodayOrderCount(0);
        setPendingOrders([]);
        setQualityScore(100);
        setAvgRating(0);
        setReviewCount(0);
        setCancelledCount(0);
        setLowStockCount(0);
        setOutOfStockCount(0);
        setEffectiveTier(buildDefaultEffectiveTier());
        setLoading(Boolean(merchantId));
      }
      setPrinterStatus(
        merchantId ? MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId) : null
      );
    }
    loadShopData(Boolean(snap));
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      loadShopData(true);
    }, 25000);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        loadShopData(true);
      }
    });
    return () => {
      clearInterval(timer);
      appStateSub.remove();
    };
  }, [loadShopData, merchantId, applyHomeSnapshot]);

  useOrderRealtime({
    merchantId: merchantId || undefined,
    debounceMs: 250,
    onInsert: async (newOrder) => {
      if (!merchantId) return;
      const isActionable =
        newOrder?.status === 'placed' &&
        (newOrder?.payment_method === 'cash' || newOrder?.payment_status === 'paid');
      if (isActionable) {
        try {
          await MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
            merchantId,
            newOrder,
            'on_incoming',
            shopName
          );
        } catch {}
      }
      loadShopData(true);
    },
    onUpdate: () => {
      loadShopData(true);
    },
  });

  const applyManualToggleOpen = async (next: boolean) => {
    if (!merchantId || applyingOpenRef.current || togglingOpen) return;
    applyingOpenRef.current = true;
    setTogglingOpen(true);
    try {
      await MerchantScheduleService.setManualIsOpen(merchantId, next);
      const evalStatus = await MerchantScheduleService.evaluateStatus(merchantId);
      setIsOpen(evalStatus.isOpen);
      setStatusPillText(evalStatus.statusLabel);
      setIsWithinScheduledHours(evalStatus.isWithinScheduledHours);
      setDeviceTimeLabel(evalStatus.deviceTimeHHMM);
      showQuickToast(
        next
          ? evalStatus.isManualOverride
            ? 'เปิดรับออเดอร์นอกเวลาทำการชั่วคราวแล้ว ✓'
            : 'เปิดร้านเรียบร้อยแล้ว ลูกค้าสั่งอาหารได้ทันที ✓'
          : 'ปิดรับออเดอร์ชั่วคราวแล้ว',
        next ? 'success' : 'info',
        2200
      );
    } catch (e: any) {
      showAlert('ไม่สามารถเปลี่ยนสถานะร้านได้', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      applyingOpenRef.current = false;
      setTogglingOpen(false);
    }
  };

  const proceedToggleOpen = async (next: boolean) => {
    // When currently CLOSED because device clock is outside operating hours, confirm clearly (GrabMerchant / LINE MAN style)
    if (next && !isWithinScheduledHours) {
      const hoursRange = todayHours?.is_open
        ? `${todayHours.open_time} - ${todayHours.close_time} น.`
        : 'วันหยุดประจำสัปดาห์';
      const msg = `เวลาเครื่องขณะนี้ (${deviceTimeLabel || 'ปัจจุบัน'} น.) อยู่นอกเวลาทำการ (${hoursRange})\n\nต้องการเปิดรับออเดอร์นอกเวลาชั่วคราว หรือไปแก้ไขเวลาทำการ?`;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (window.confirm(msg)) {
          await applyManualToggleOpen(true);
        }
      } else {
        Alert.alert('อยู่นอกเวลาทำการตามเวลาเครื่อง', msg, [
          { text: 'ยกเลิก', style: 'cancel' },
          {
            text: 'แก้เวลาทำการ',
            onPress: () => router.push('/(merchant)/profile?section=hours' as any),
          },
          {
            text: 'เปิดรับออเดอร์พิเศษ',
            onPress: () => {
              void applyManualToggleOpen(true);
            },
          },
        ]);
      }
      return;
    }
    await applyManualToggleOpen(next);
  };

  const handleToggleOpen = async () => {
    if (!merchantId) return;
    if (!can('can_toggle_open_hours')) {
      showAlert(
        'ไม่มีสิทธิ์เปิด-ปิดร้าน',
        'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้เปลี่ยนสถานะเปิด-ปิดร้าน'
      );
      return;
    }
    if (togglingOpenRef.current || applyingOpenRef.current || togglingOpen || isOpen === null) return;
    togglingOpenRef.current = true;
    try {
      const next = !isOpen;
      if (next && Platform.OS !== 'web') {
        const readiness = await checkAlertReadiness('merchant', merchantId);
        setReadinessState(readiness);
        if (!readiness.isReadyToWork) {
          pendingOpenShopRef.current = true;
          setReadinessGateVisible(true);
          return;
        }
      }
      await proceedToggleOpen(next);
    } finally {
      togglingOpenRef.current = false;
    }
  };

  const handleTestVoice = async () => {
    if (testingVoice) return;
    setTestingVoice(true);
    try {
      const res = await OrderVoiceAlertService.testSingleVoiceAlert();
      if (!res.played) {
        showAlert(
          'ทดสอบเสียงแจ้งเตือน',
          'ส่งสัญญาณแจ้งเตือนแล้ว หากไม่ได้ยินเสียง กรุณาตรวจสอบว่าเปิดระดับเสียงสื่อ (Media Volume) และไม่ได้ปิดเสียงเครื่องครับ'
        );
      }
    } catch {
      showAlert(
        'ทดสอบเสียงแจ้งเตือน',
        'ส่งสัญญาณแจ้งเตือนแล้ว หากไม่ได้ยินเสียง กรุณาตรวจสอบว่าเปิดระดับเสียงสื่อ (Media Volume) และไม่ได้ปิดเสียงเครื่องครับ'
      );
    } finally {
      setTimeout(() => setTestingVoice(false), 1800);
    }
  };

  const currentTier = effectiveTier;
  const stockAlertBadge =
    outOfStockCount > 0
      ? `หมด ${outOfStockCount}`
      : lowStockCount > 0
      ? `ใกล้หมด ${lowStockCount}`
      : undefined;

  // Clean 4-column Hub Grid (Zero Ads, Zero Promos, Zero Coupons — RBAC Scoped!)
  const hubTiles: HubTile[] = [
    {
      id: 'store-info',
      label: businessType === 'laundry' ? 'ข้อมูลร้านซัก-อบ' : 'ข้อมูลร้านค้า',
      icon: 'shopSales',
      iconColor: MERCHANT_COLORS.teal,
      tileBg: MERCHANT_COLORS.tealBg,
      onPress: () => router.push('/(merchant)/profile' as any),
    },
    ...(businessType === 'laundry'
      ? [
          {
            id: 'laundry-jobs',
            label: 'งานซัก-อบ & ถังซัก',
            icon: 'clock' as TabIconName,
            iconColor: '#0284C7',
            tileBg: '#E0F2FE',
            onPress: () => router.push('/(merchant)/laundry' as any),
          },
        ]
      : [
          {
            id: 'menu',
            label: 'เมนู & สต็อก',
            icon: 'menu' as TabIconName,
            iconColor: MERCHANT_COLORS.goldDark,
            tileBg: MERCHANT_COLORS.goldSoft,
            badgeText: stockAlertBadge,
            badgeColor: outOfStockCount > 0 ? MERCHANT_COLORS.red : MERCHANT_COLORS.amber,
            onPress: () => router.push('/(merchant)/menu' as any),
          },
        ]),
    ...(isOwner
      ? [
          {
            id: 'wallet',
            label: 'กระเป๋าเงิน',
            icon: 'wallet' as TabIconName,
            iconColor: MERCHANT_COLORS.blue,
            tileBg: MERCHANT_COLORS.blueBg,
            onPress: () => router.push('/(merchant)/reports?mode=wallet' as any),
          },
        ]
      : []),
    ...(can('can_view_insights')
      ? [
          {
            id: 'insights',
            label: 'ข้อมูลเชิงลึก',
            icon: 'analytics' as TabIconName,
            iconColor: MERCHANT_COLORS.emerald,
            tileBg: MERCHANT_COLORS.emeraldBg,
            onPress: () => router.push('/(merchant)/reports?mode=insights' as any),
          },
        ]
      : []),
    ...(can('can_view_reply_reviews')
      ? [
          {
            id: 'reviews',
            label: 'คะแนนรีวิว',
            icon: 'star' as TabIconName,
            iconColor: '#D97706',
            tileBg: '#FEF3C7',
            badgeText: reviewCount > 0 ? `${avgRating.toFixed(1)}★` : undefined,
            badgeColor: MERCHANT_COLORS.navy,
            onPress: () => router.push('/(merchant)/reviews' as any),
          },
        ]
      : []),
    ...(can('can_toggle_open_hours')
      ? [
          {
            id: 'hours',
            label: 'เวลาทำการ',
            icon: 'clock' as TabIconName,
            iconColor: '#4F46E5',
            tileBg: '#EEF2FF',
            onPress: () => router.push('/(merchant)/profile?section=hours' as any),
          },
        ]
      : []),
    ...(can('can_manage_staff')
      ? [
          {
            id: 'staff',
            label: 'พนักงานของฉัน',
            icon: 'adminTeam' as TabIconName,
            iconColor: MERCHANT_COLORS.navy,
            tileBg: MERCHANT_COLORS.goldSoft,
            onPress: () => router.push('/(merchant)/staff' as any),
          },
        ]
      : []),
    {
      id: 'printer',
      label: 'เครื่องปริ้น/POS',
      icon: 'printer',
      iconColor: printerStatus?.status === 'connected' ? MERCHANT_COLORS.emerald : MERCHANT_COLORS.navySoft,
      tileBg: printerStatus?.status === 'connected' ? MERCHANT_COLORS.emeraldBg : MERCHANT_COLORS.surfaceMuted,
      badgeText: printerStatus?.status === 'connected' ? 'พร้อมใช้' : undefined,
      badgeColor: MERCHANT_COLORS.emerald,
      onPress: () => setPrinterPosModalVisible(true),
    },
    {
      id: 'help',
      label: 'ศูนย์ช่วยเหลือ',
      icon: 'helpCenter',
      iconColor: MERCHANT_COLORS.blue,
      tileBg: MERCHANT_COLORS.blueBg,
      onPress: () => setReportModalVisible(true),
    },
    {
      id: 'guide',
      label: 'คู่มือใช้งานแอป',
      icon: 'book',
      iconColor: '#B45309',
      tileBg: '#FEF3C7',
      onPress: () => router.push('/user-guide?app=merchant' as any),
    },
    {
      id: 'problem-guide',
      label: 'คู่มือแก้ปัญหา & เคลม',
      icon: 'book',
      iconColor: '#0369A1',
      tileBg: '#E0F2FE',
      onPress: () => setHelpGuideVisible(true),
    },
    {
      id: 'policy',
      label: 'มาตรฐานร้านค้า',
      icon: 'verifyPayout',
      iconColor: MERCHANT_COLORS.red,
      tileBg: MERCHANT_COLORS.redBg,
      onPress: () => setQualityModalVisible(true),
    },
    {
      id: 'voice-test',
      label: testingVoice ? 'กำลังทดสอบ...' : 'ทดสอบเสียง',
      icon: 'speaker',
      iconColor: MERCHANT_COLORS.navy,
      tileBg: MERCHANT_COLORS.goldTint,
      onPress: handleTestVoice,
    },
  ];

  const hoursBadgeText = todayHours?.is_open
    ? `${todayHours.open_time} - ${todayHours.close_time}`
    : 'ปิดประจำวัน';
  const resolvedHeaderName =
    session.activeBranchName && session.activeBranchName !== profile?.full_name
      ? session.activeBranchName
      : shopName;

  if ((loading && !initialSnap) || !sessionLoaded) {
    return (
      <SafeAreaView
        style={[styles.safeContainer, { justifyContent: 'center', alignItems: 'center' }]}
      >
        <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
        <Text
          style={{
            marginTop: 12,
            fontSize: 13.5,
            color: MERCHANT_COLORS.textMuted,
            ...makeFontStyle('700'),
          }}
        >
          กำลังเตรียมข้อมูลหน้าร้าน...
        </Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Clean Top Store Header */}
      <View style={styles.topHeader}>
        <View style={styles.topHeaderLeft}>
          <Text style={styles.shopTitle} numberOfLines={1}>
            {resolvedHeaderName}
          </Text>
          <TouchableOpacity
            style={[
              styles.openPill,
              isOpen === null
                ? styles.openPillLoading
                : isOpen
                  ? styles.openPillActive
                  : styles.openPillClosed,
            ]}
            onPress={handleToggleOpen}
            activeOpacity={0.8}
            disabled={togglingOpen || isOpen === null}
          >
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor:
                    isOpen === null
                      ? '#94A3B8'
                      : isOpen
                        ? MERCHANT_COLORS.emerald
                        : MERCHANT_COLORS.red,
                },
              ]}
            />
            <Text
              style={[
                styles.openPillText,
                {
                  color:
                    isOpen === null
                      ? '#475569'
                      : isOpen
                        ? MERCHANT_COLORS.emerald
                        : MERCHANT_COLORS.red,
                },
              ]}
            >
              {isOpen === null
                ? 'กำลังตรวจเวลาทำการ...'
                : statusPillText || (isOpen ? `เปิดร้าน • ${hoursBadgeText}` : `ปิดร้าน • ${hoursBadgeText}`)}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="merchant" topic="merchant_hub" compact />
          <TouchableOpacity
            style={styles.headerGearBtn}
            onPress={() =>
              router.push(
                (businessType === 'laundry'
                  ? '/(merchant)/laundry'
                  : '/(merchant)/orders') as any
              )
            }
            activeOpacity={0.75}
            accessibilityLabel="ออเดอร์ใหม่รอรับ"
          >
            <AnimatedBellBadge count={pendingOrders.length} size={20} bellColor={MERCHANT_COLORS.navy} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerGearBtn}
            onPress={() => router.push('/(merchant)/settings' as any)}
            activeOpacity={0.75}
            accessibilityLabel="การตั้งค่าร้านค้า"
          >
            <TabIcon name="settings" size={21} color={MERCHANT_COLORS.navy} />
          </TouchableOpacity>
        </View>
      </View>

      {isStaff && (
        <TouchableOpacity
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: MERCHANT_COLORS.navy,
            paddingHorizontal: 14,
            paddingVertical: 8,
          }}
          onPress={() => router.push('/(merchant)/settings' as any)}
        >
          <Text style={{ fontSize: 12, color: MERCHANT_COLORS.gold, ...makeFontStyle('800') }}>
            👤 โหมดพนักงาน: {session.actorName} ({MERCHANT_ROLE_LABELS[session.role].title})
          </Text>
          <Text style={{ fontSize: 11.5, color: '#CBD5E1', ...makeFontStyle('700') }}>
            สลับบัญชี ›
          </Text>
        </TouchableOpacity>
      )}

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadShopData(true);
            }}
            tintColor={MERCHANT_COLORS.goldDark}
          />
        }
      >
        {/* DUMRI Navy & Gold Hero Summary Card */}
        <View style={styles.heroCard}>
          <View style={styles.heroBadgeRow}>
            <View style={styles.dumriPartnerBadge}>
              <Text style={styles.dumriPartnerBadgeText}>DUMRI พาร์ทเนอร์</Text>
            </View>
            <Text style={styles.heroGpNote}>
              {businessType === 'laundry'
                ? `บริการซัก-อบผ้า • GP 0% ค่าเครื่อง/น้ำยา • ค่าระบบ ฿${currentTier.merchantFeeAmount} • อิงรายงานร้านอาหาร 100%`
                : `${currentTier.tierName} • GP ${currentTier.gpPercent}% • ค่าระบบ ฿${currentTier.merchantFeeAmount} • ไม่มีค่าโฆษณา`}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.heroMetricsRow}
            onPress={() => {
              if (can('can_view_insights')) {
                router.push('/(merchant)/reports?mode=insights' as any);
              }
            }}
            activeOpacity={can('can_view_insights') ? 0.88 : 1}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.heroMetricLabel}>ยอดขายทั้งหมดวันนี้ (฿)</Text>
              {loading || !sessionLoaded ? (
                <ActivityIndicator size="small" color={MERCHANT_COLORS.gold} style={{ alignSelf: 'flex-start', marginTop: 8 }} />
              ) : can('can_view_insights') ? (
                <Text
                  style={styles.heroSalesAmount}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  {todaySales.toLocaleString('th-TH', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </Text>
              ) : (
                <Text style={styles.heroSalesAmount}>••••••</Text>
              )}
              <Text style={styles.heroNetSub}>
                {loading || !sessionLoaded
                  ? 'กำลังโหลดข้อมูลยอดขาย...'
                  : can('can_view_insights')
                  ? `ยอดรับสุทธิร้านค้า ฿${todayNet.toLocaleString('th-TH', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}`
                  : '🔒 ซ่อนยอดขายตามสิทธิ์พนักงาน'}
              </Text>
            </View>

            <View style={styles.heroOrdersCol}>
              <Text style={styles.heroMetricLabel}>รายการทั้งหมด</Text>
              <View style={styles.heroOrderCountRow}>
                <Text style={styles.heroOrderCount}>{todayOrderCount}</Text>
                <Text style={styles.heroChevron}>›</Text>
              </View>
            </View>
          </TouchableOpacity>

          {/* Store Quality Bar inside Hero Card */}
          <TouchableOpacity
            style={styles.heroQualityBar}
            onPress={() => setQualityModalVisible(true)}
            activeOpacity={0.85}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, marginRight: 8 }}>
              <TabIcon name="shield" size={16} color={MERCHANT_COLORS.gold} />
              <Text style={styles.heroQualityLabel} numberOfLines={1}>คะแนนคุณภาพของร้าน</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={styles.qualityDot} />
              <Text style={styles.heroQualityScore}>
                {qualityScore}
                <Text style={styles.heroQualityMax}>/100</Text>
              </Text>
              <Text style={styles.heroQualityArrow}>›</Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* Live Pending Order Banner (Only appears when real orders are waiting) */}
        {pendingOrders.length > 0 && (
          <TouchableOpacity
            style={styles.pendingBanner}
            onPress={() =>
              router.push(
                businessType === 'laundry'
                  ? ('/(merchant)/laundry' as any)
                  : ('/(merchant)/orders' as any)
              )
            }
            activeOpacity={0.88}
          >
            <View style={styles.pendingPulseDot} />
            <View style={{ flex: 1 }}>
              <Text style={styles.pendingTitle}>
                มีคำสั่งซื้อใหม่รอรับ {pendingOrders.length} รายการ
              </Text>
              <Text style={styles.pendingSub}>
                ล่าสุด #{pendingOrders[0].order_no} • ฿{Number(pendingOrders[0].subtotal || 0).toFixed(2)} — แตะเพื่อรับออเดอร์ทันที
              </Text>
            </View>
            <View style={styles.pendingActionPill}>
              <Text style={styles.pendingActionText}>ดูคิว ›</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* Clean 4-Column White Hub Icon Grid */}
        <View style={styles.hubCard}>
          <View style={styles.hubGrid}>
            {hubTiles.map((tile) => (
              <TouchableOpacity
                key={tile.id}
                style={styles.hubTile}
                onPress={tile.onPress}
                activeOpacity={0.75}
              >
                <View style={[styles.hubIconBox, { backgroundColor: tile.tileBg }]}>
                  <TabIcon name={tile.icon} size={24} color={tile.iconColor} />
                  {tile.badgeText ? (
                    <View
                      style={[
                        styles.hubBadge,
                        { backgroundColor: tile.badgeColor || MERCHANT_COLORS.red },
                      ]}
                    >
                      <Text style={styles.hubBadgeText}>{tile.badgeText}</Text>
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

        {/* Clean DUMRI Fair-Trade Transparency Card (Replaces 3rd-party Ad Banners) */}
        <View style={styles.fairRuleCard}>
          <View style={styles.fairRuleLeft}>
            <View style={styles.fairRuleLogo}>
              <Text style={styles.fairRuleLogoText}>D</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fairRuleTitle}>นโยบายยุติธรรม DUMRI พาร์ทเนอร์</Text>
              <Text style={styles.fairRuleDesc}>
                {businessType === 'laundry'
                  ? `บริการซัก-อบผ้า DUMRI Laundry • ค่าเครื่องซัก-อบ & ซองน้ำยา GP 0% • ค่าระบบ ฿${currentTier.merchantFeeAmount}/ออเดอร์ • ไม่มีค่าโฆษณาแฝง • โอนตามยอดแจ้งถอนจริง`
                  : `ระดับ${currentTier.tierName} (GP ${currentTier.gpPercent}% + ค่าระบบ ฿${currentTier.merchantFeeAmount}) • ไม่มีค่าโฆษณาแฝง • โอนตามยอดแจ้งถอนจริง (ยอดก่อนสรุปรายวันถอนได้ตลอด ยอดวันนี้ถอนได้พรุ่งนี้)`}
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* New Merchant Quick Guide Modal */}
      <Modal
        visible={guideModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setGuideModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setGuideModalVisible(false)} />
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>คู่มือเริ่มต้นสำหรับร้านค้า DUMRI</Text>
              <TouchableOpacity onPress={() => setGuideModalVisible(false)} style={styles.modalCloseBtn}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              {[
                {
                  step: '1',
                  title: 'รับออเดอร์และกด "เตรียมเสร็จแล้ว"',
                  desc: 'เมื่อมีออเดอร์เข้า กดรับในแท็บคำสั่งซื้อ ระบบจะเริ่มนับเวลาเตรียมอาหารและเรียกไรเดอร์ในพื้นที่ให้ทันที',
                },
                {
                  step: '2',
                  title: 'ตั้งสต็อกเมนูแบบยืดหยุ่น (ไม่บังคับ)',
                  desc: 'เมนูทั่วไปเปิดขายได้ไม่จำกัด หรือเปิด "กำหนดสต็อก" เฉพาะเมนูทำจำกัดต่อวัน ระบบจะตัดสต็อกอัตโนมัติเมื่อลูกค้าสั่งและปิดขายทันทีเมื่อเหลือ 0',
                },
                {
                  step: '3',
                  title: 'คิดค่าบริการยุติธรรม ไม่มีโปรโมทบังคับ',
                  desc: `หัก GP ${currentTier.gpPercent}% (${currentTier.tierName}) และค่าระบบร้านค้า ฿${currentTier.merchantFeeAmount} เฉพาะยอดที่ขายได้จริง ไม่มีค่าโฆษณา ไม่มีโค้ดส่วนลดบังคับร้านร่วมจ่าย`,
                },
                {
                  step: '4',
                  title: 'แจ้งถอนเงินได้ตามยอดจริงผ่านกระเป๋าเงิน',
                  desc: 'ยอดก่อนสรุปรายวันสามารถแจ้งถอนเข้าพร้อมเพย์หรือบัญชีธนาคารได้ตลอดเวลา ส่วนยอดขายวันนี้จะถอนได้ในวันพรุ่งนี้',
                },
              ].map((item) => (
                <View key={item.step} style={styles.guideRow}>
                  <View style={styles.guideNum}>
                    <Text style={styles.guideNumText}>{item.step}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.guideTitle}>{item.title}</Text>
                    <Text style={styles.guideDesc}>{item.desc}</Text>
                  </View>
                </View>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={[
                styles.modalPrimaryBtn,
                { backgroundColor: '#FEF9C3', borderWidth: 1, borderColor: '#FACC15', marginBottom: 8 },
              ]}
              onPress={() => {
                setGuideModalVisible(false);
                router.push('/user-guide?app=merchant' as any);
              }}
            >
              <Text style={[styles.modalPrimaryBtnText, { color: '#854D0E' }]}>
                เปิดศูนย์คู่มือภาพครบทุกหน้า →
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalPrimaryBtn}
              onPress={() => setGuideModalVisible(false)}
            >
              <Text style={styles.modalPrimaryBtnText}>เข้าใจแล้ว</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Store Quality & Policy Modal */}
      <Modal
        visible={qualityModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setQualityModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setQualityModalVisible(false)} />
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>คะแนนคุณภาพและมาตรฐานร้านค้า</Text>
              <TouchableOpacity onPress={() => setQualityModalVisible(false)} style={styles.modalCloseBtn}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.qualityHeroBox}>
              <Text style={styles.qualityHeroScore}>{qualityScore}/100</Text>
              <Text style={styles.qualityHeroStatus}>
                {qualityScore >= 90
                  ? 'ระดับดีเยี่ยม • ไม่พบการละเมิดนโยบาย'
                  : qualityScore >= 75
                  ? 'อยู่ในเกณฑ์มาตรฐาน'
                  : 'ควรเร่งความเร็วในการเตรียมอาหาร'}
              </Text>
            </View>
            <View style={styles.qualityStatRow}>
              <Text style={styles.qualityStatLabel}>คะแนนรีวิวเฉลี่ยจากลูกค้า</Text>
              <Text style={styles.qualityStatVal}>
                {reviewCount > 0 ? `${avgRating.toFixed(1)} ★ (${reviewCount} รีวิว)` : 'ยังไม่มีรีวิว'}
              </Text>
            </View>
            {businessType !== 'laundry' && (
              <>
                <View style={styles.qualityStatRow}>
                  <Text style={styles.qualityStatLabel}>เวลาทำอาหารเฉลี่ยต่อออเดอร์</Text>
                  <Text style={styles.qualityStatVal}>
                    {prepSlaStats.avgPrepMinutes !== null
                      ? `${prepSlaStats.avgPrepMinutes} นาที (${prepSlaStats.evaluatedPrepOrders} ออเดอร์)`
                      : `ยังไม่มีข้อมูล (เป้า ${prepSlaStats.basePrepMinutes} นาที)`}
                  </Text>
                </View>
                <View style={styles.qualityStatRow}>
                  <Text style={styles.qualityStatLabel}>อัตราทำเสร็จทันเวลา</Text>
                  <Text
                    style={[
                      styles.qualityStatVal,
                      {
                        color:
                          prepSlaStats.onTimePrepRate === null
                            ? MERCHANT_COLORS.textMuted
                            : prepSlaStats.onTimePrepRate >= 80
                            ? MERCHANT_COLORS.emerald
                            : prepSlaStats.onTimePrepRate >= 60
                            ? '#B45309'
                            : MERCHANT_COLORS.red,
                      },
                    ]}
                  >
                    {prepSlaStats.onTimePrepRate !== null
                      ? `${prepSlaStats.onTimePrepRate}% (${prepSlaStats.onTimePrepCount}/${prepSlaStats.evaluatedPrepOrders})`
                      : 'รอข้อมูลออเดอร์'}
                  </Text>
                </View>
              </>
            )}
            <View style={styles.qualityStatRow}>
              <Text style={styles.qualityStatLabel}>ออเดอร์ที่ร้านปฏิเสธสะสม</Text>
              <Text style={styles.qualityStatVal}>{cancelledCount} รายการ</Text>
            </View>
            <View style={styles.qualityStatRow}>
              <Text style={styles.qualityStatLabel}>สถานะการละเมิดนโยบาย DUMRI</Text>
              <Text style={[styles.qualityStatVal, { color: MERCHANT_COLORS.emerald }]}>
                ปกติ (0 ครั้ง)
              </Text>
            </View>
            {businessType !== 'laundry' && (
              <Text
                style={{
                  fontSize: 11,
                  color: MERCHANT_COLORS.textMuted,
                  marginTop: 10,
                  lineHeight: 16,
                }}
              >
                เกณฑ์เวลา: 1–2 ชิ้น {prepSlaStats.basePrepMinutes} นาที • ตั้งแต่ชิ้นที่ 3 เพิ่ม +2
                นาที/ชิ้น (สูงสุด 40 นาที){' '}
                {prepSlaStats.evaluatedPrepOrders < MIN_ORDERS_FOR_PREP_PENALTY
                  ? `• เริ่มคิดคะแนนหลังครบ ${MIN_ORDERS_FOR_PREP_PENALTY} ออเดอร์`
                  : `• หักคะแนนล่าช้า: ${prepSlaStats.prepPenalty}/20 คะแนน`}
              </Text>
            )}
            <TouchableOpacity
              style={styles.modalPrimaryBtn}
              onPress={() => setQualityModalVisible(false)}
            >
              <Text style={styles.modalPrimaryBtnText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Existing Modals Preserved */}
      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => setReportModalVisible(false)}
        reporterRole="merchant"
        reporterId={merchantId}
        reporterName={shopName}
        reporterPhone={profile?.phone || ''}
        merchantId={merchantId}
        merchantName={shopName}
      />

      <PartnerHelpGuideModal
        visible={helpGuideVisible}
        onClose={() => setHelpGuideVisible(false)}
        audience="merchant"
        onContactSupport={() => {
          switchModalSafely(
            () => setHelpGuideVisible(false),
            () => setReportModalVisible(true)
          );
        }}
      />

      <MerchantPrinterPosModal
        visible={printerPosModalVisible}
        onClose={() => setPrinterPosModalVisible(false)}
        merchantId={merchantId}
        shopName={shopName}
        onSaved={() => loadShopData(true)}
      />

      <AlertReadinessGateModal
        visible={readinessGateVisible}
        role="merchant"
        userId={merchantId}
        readiness={readinessState}
        mode="blocking_toggle"
        onReadinessChange={setReadinessState}
        onReadyContinue={() => {
          setReadinessGateVisible(false);
          if (pendingOpenShopRef.current) {
            pendingOpenShopRef.current = false;
            void proceedToggleOpen(true);
          }
        }}
        onDismiss={() => {
          pendingOpenShopRef.current = false;
          setReadinessGateVisible(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 38 : 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  topHeaderLeft: {
    flex: 1,
    paddingRight: 12,
    gap: 4,
  },
  shopTitle: {
    fontSize: 18,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  openPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.pill,
    gap: 6,
    borderWidth: 1,
  },
  openPillActive: {
    backgroundColor: MERCHANT_COLORS.emeraldBg,
    borderColor: MERCHANT_COLORS.emeraldBorder,
  },
  openPillLoading: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  openPillClosed: {
    backgroundColor: MERCHANT_COLORS.redBg,
    borderColor: MERCHANT_COLORS.redBorder,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  openPillText: {
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  headerGearBtn: {
    width: 40,
    height: 40,
    borderRadius: MERCHANT_RADIUS.pill,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 32,
    gap: 14,
  },
  heroCard: {
    backgroundColor: MERCHANT_COLORS.navy,
    borderRadius: MERCHANT_RADIUS.lg,
    overflow: 'hidden',
    ...MERCHANT_HERO_SHADOW,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
  },
  dumriPartnerBadge: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  dumriPartnerBadgeText: {
    fontSize: 11,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  heroGpNote: {
    fontSize: 11,
    color: '#CBD5E1',
    ...makeFontStyle('600'),
  },
  heroMetricsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 16,
  },
  heroMetricLabel: {
    fontSize: 12,
    color: '#CBD5E1',
    ...makeFontStyle('600'),
  },
  heroSalesAmount: {
    fontSize: 30,
    color: '#FFFFFF',
    marginTop: 4,
    ...makeFontStyle('900'),
  },
  heroNetSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.gold,
    marginTop: 4,
    ...makeFontStyle('700'),
  },
  heroOrdersCol: {
    alignItems: 'flex-end',
    paddingLeft: 16,
  },
  heroOrderCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  heroOrderCount: {
    fontSize: 28,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  heroChevron: {
    fontSize: 22,
    color: '#94A3B8',
    marginTop: -2,
    ...makeFontStyle('700'),
  },
  heroQualityBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.navySoft,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  heroQualityLabel: {
    fontSize: 13,
    color: '#F8FAFC',
    flexShrink: 1,
    ...makeFontStyle('700'),
  },
  qualityDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: MERCHANT_COLORS.gold,
  },
  heroQualityScore: {
    fontSize: 14,
    color: '#FFFFFF',
    ...makeFontStyle('800'),
  },
  heroQualityMax: {
    fontSize: 12,
    color: '#94A3B8',
    ...makeFontStyle('600'),
  },
  heroQualityArrow: {
    fontSize: 16,
    color: '#94A3B8',
    marginLeft: 2,
  },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: MERCHANT_COLORS.goldSoft,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldBorder,
    borderRadius: MERCHANT_RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  pendingPulseDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: MERCHANT_COLORS.red,
  },
  pendingTitle: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  pendingSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    marginTop: 2,
    ...makeFontStyle('600'),
  },
  pendingActionPill: {
    backgroundColor: MERCHANT_COLORS.navy,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  pendingActionText: {
    fontSize: 12,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  hubCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    paddingVertical: 18,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    ...MERCHANT_SHADOW,
  },
  hubGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  hubTile: {
    width: '25%',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 4,
  },
  hubIconBox: {
    width: 52,
    height: 52,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    position: 'relative',
  },
  hubBadge: {
    position: 'absolute',
    top: -6,
    right: -8,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  hubBadgeText: {
    fontSize: 9,
    color: '#FFFFFF',
    ...makeFontStyle('800'),
  },
  hubTileLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.textPrimary,
    textAlign: 'center',
    lineHeight: 16,
    ...makeFontStyle('600'),
  },
  fairRuleCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 14,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  fairRuleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  fairRuleLogo: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: MERCHANT_COLORS.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fairRuleLogoText: {
    fontSize: 20,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  fairRuleTitle: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  fairRuleDesc: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
    lineHeight: 17,
    ...makeFontStyle('500'),
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 34 : 22,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 17,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  guideRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 14,
  },
  guideNum: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: MERCHANT_COLORS.gold,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  guideNumText: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  guideTitle: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  guideDesc: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
    lineHeight: 19,
  },
  qualityHeroBox: {
    backgroundColor: MERCHANT_COLORS.navy,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 18,
    alignItems: 'center',
    marginBottom: 14,
  },
  qualityHeroScore: {
    fontSize: 32,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('900'),
  },
  qualityHeroStatus: {
    fontSize: 13,
    color: '#E2E8F0',
    marginTop: 4,
    ...makeFontStyle('600'),
  },
  qualityStatRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  qualityStatLabel: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSecondary,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('600'),
  },
  qualityStatVal: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  modalPrimaryBtn: {
    marginTop: 18,
    backgroundColor: MERCHANT_COLORS.gold,
    paddingVertical: 14,
    borderRadius: MERCHANT_RADIUS.md,
    alignItems: 'center',
  },
  modalPrimaryBtnText: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
});
