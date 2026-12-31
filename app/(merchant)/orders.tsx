import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  AppState,
  View,
  Text,
  Image,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  Modal,
  TextInput,
  Share,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { OrderVoiceAlertService } from '../../src/services/orderVoiceAlertService';
import { calculateMerchantPlatformFee, getMerchantGpTier } from '../../src/utils/pricing';
import { CustomerNotificationService } from '../../src/services/customerNotificationService';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { switchModalSafely } from '../../src/utils/modalTransition';
import { MerchantReceiptModal } from '../../src/components/MerchantReceiptModal';
import { MerchantPrinterPosModal } from '../../src/components/MerchantPrinterPosModal';
import { MerchantPrinterPosService } from '../../src/services/merchantPrinterPosService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { MerchantStaffService } from '../../src/services/merchantStaffService';
import {
  DEFAULT_PRINTER_CONFIG,
  type MerchantPrinterConfig,
  type PrinterLiveStatus,
} from '../../src/utils/thermalReceipt';
import { MerchantScheduleService } from '../../src/services/merchantScheduleService';
import {
  MerchantHoursService,
  getTodaySchedule,
  type MerchantDaySchedule,
} from '../../src/services/merchantHoursService';
import { TabIcon } from '../../src/components/TabIcon';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { CountdownRingBadge } from '../../src/components/DumriNumberMotions';
import { showQuickToast } from '../../src/components/QuickToastHost';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { makeFontStyle } from '../../src/theme/typography';
import {
  MERCHANT_COLORS,
  MERCHANT_RADIUS,
  MERCHANT_SHADOW,
} from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';
import type { OrderStatus } from '../../src/types/database.types';
import {
  calculateOrderPrepTargetMinutes,
  clampMerchantPrepMinutes,
  countOrderTotalItems,
  DEFAULT_MERCHANT_PREP_MIN,
  evaluateOrderPrepCountdown,
  evaluateSingleOrderPrepResult,
} from '../../src/utils/merchantPrepSla';
import {
  formatClockHHMM,
  formatScheduledTimeThai,
  isScheduledOrderReadyForMerchantAlert,
} from '../../src/utils/scheduledOrder';

type OrderTab = 'preparing' | 'scheduled' | 'ready' | 'history';

const REJECT_REASONS = [
  'วัตถุดิบหมดชั่วคราว',
  'คิวอาหารหน้าร้านเต็ม ไม่สามารถทำทันเวลา',
  'ร้านกำลังจะปิดทำการ',
  'ลูกค้าขอยกเลิกออเดอร์',
];

function formatTimeHHMM(iso?: string): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDateLabel(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) return `วันนี้ ${formatTimeHHMM(iso)}`;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${formatTimeHHMM(iso)}`;
}

function getOrderStatusMeta(status: string, deliveryMode?: string) {
  switch (status) {
    case 'placed':
      return { label: 'ออเดอร์ใหม่ รอรับ', color: MERCHANT_COLORS.red, bg: MERCHANT_COLORS.redBg };
    case 'merchant_confirmed':
    case 'merchant_accepted':
    case 'preparing':
      return { label: 'กำลังจัดเตรียม', color: MERCHANT_COLORS.amber, bg: MERCHANT_COLORS.amberBg };
    case 'ready_for_pickup':
      return {
        label: deliveryMode === 'pickup' ? 'พร้อมให้ลูกค้ารับเอง' : 'คนขับกำลังมา',
        color: MERCHANT_COLORS.emerald,
        bg: MERCHANT_COLORS.emeraldBg,
      };
    case 'rider_assigned':
      return { label: 'คนขับกำลังมารับ', color: MERCHANT_COLORS.blue, bg: MERCHANT_COLORS.blueBg };
    case 'picked_up':
    case 'delivering':
      return { label: 'กำลังจัดส่งให้ลูกค้า', color: MERCHANT_COLORS.blue, bg: MERCHANT_COLORS.blueBg };
    case 'delivered':
      return { label: 'ส่งสำเร็จแล้ว', color: MERCHANT_COLORS.emerald, bg: MERCHANT_COLORS.emeraldBg };
    case 'cancelled':
      return { label: 'ยกเลิกแล้ว', color: MERCHANT_COLORS.textMuted, bg: MERCHANT_COLORS.surfaceMuted };
    case 'merchant_rejected':
      return { label: 'ร้านปฏิเสธออเดอร์', color: MERCHANT_COLORS.red, bg: MERCHANT_COLORS.redBg };
    default:
      return { label: status, color: MERCHANT_COLORS.textSecondary, bg: MERCHANT_COLORS.surfaceMuted };
  }
}

interface MerchantOrdersSnapshot {
  orders: any[];
  isOpen: boolean | null;
  statusPillText: string;
  todayHours: MerchantDaySchedule | null;
  prepTimeMin: number;
  shopName?: string;
}

const merchantOrdersSnapshotCache = new Map<number, MerchantOrdersSnapshot>();
registerScreenCacheClearer('merchant:orders', () => {
  merchantOrdersSnapshotCache.clear();
});

export default function MerchantOrdersScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { can } = useMerchantStaffSession();
  const sheetBottomPad = useSafeSheetPadding(16);
  const merchantId = Number(profile?.id || 0);
  const initialSnap = merchantId ? merchantOrdersSnapshotCache.get(merchantId) : undefined;
  const [shopName, setShopName] = useState<string>(() =>
    initialSnap?.shopName ||
    (merchantId
      ? MerchantStaffService.getCachedShopNameSync(merchantId) ||
        MerchantProfileService.getCachedMerchantProfileSync(merchantId)?.profile?.shop_name ||
        ''
      : '')
  );
  const shopDisplayName = shopName || profile?.full_name || 'ร้านค้า DUMRI';
  const mountedMerchantRef = useRef<number>(merchantId);
  mountedMerchantRef.current = merchantId;
  const lastHydratedMerchantRef = useRef<number>(merchantId);
  const loadSeqRef = useRef<number>(0);

  const [orders, setOrders] = useState<any[]>(initialSnap?.orders ?? []);
  const [loading, setLoading] = useState(!initialSnap);
  const [refreshing, setRefreshing] = useState(false);
  const [isLaundryShop, setIsLaundryShop] = useState(false);
  const [businessTypeLoaded, setBusinessTypeLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState<OrderTab>('preparing');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Store open status + today hours pill (strictly evaluated from device clock + server override)
  const [isOpen, setIsOpen] = useState<boolean | null>(initialSnap ? initialSnap.isOpen : null);
  const [statusPillText, setStatusPillText] = useState(
    initialSnap?.statusPillText || 'กำลังตรวจเวลาทำการ...'
  );
  const [todayHours, setTodayHours] = useState<MerchantDaySchedule | null>(
    initialSnap?.todayHours || null
  );
  const [prepTimeMin, setPrepTimeMin] = useState<number>(
    initialSnap?.prepTimeMin ?? DEFAULT_MERCHANT_PREP_MIN
  );

  // Selected Order Detail Modal + live countdown tick
  const [detailOrderId, setDetailOrderId] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState<number>(Date.now());
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);
  const alertedScheduledIdsRef = useRef<Set<number>>(new Set());

  // Modals & Printer
  const [incomingOrder, setIncomingOrder] = useState<any | null>(null);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectOrderId, setRejectOrderId] = useState<number | null>(null);
  const [rejectOrderSnapshot, setRejectOrderSnapshot] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [processingId, setProcessingId] = useState<number | null>(null);

  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [selectedReportOrder, setSelectedReportOrder] = useState<any | null>(null);
  const [receiptModalOrder, setReceiptModalOrder] = useState<any | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [printerModalVisible, setPrinterModalVisible] = useState(false);
  const [, setPrinterCfg] = useState<MerchantPrinterConfig>(DEFAULT_PRINTER_CONFIG);
  const [printerStatus, setPrinterStatus] = useState<PrinterLiveStatus | null>(() =>
    merchantId ? MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId) : null
  );

  const refreshPrinterLiveStatus = useCallback(
    async (cfgOverride?: MerchantPrinterConfig) => {
      if (!merchantId) return;
      try {
        const detected = await MerchantPrinterPosService.autoDetectAndConnectPrinter(
          merchantId,
          cfgOverride
        );
        if (mountedMerchantRef.current !== merchantId) return;
        setPrinterCfg(detected.config);
        setPrinterStatus(detected.status);
      } catch {}
    },
    [merchantId]
  );

  const canManageOrders = can('can_manage_orders');

  const denyManageOrders = () => {
    showAlert(
      'ไม่มีสิทธิ์จัดการคำสั่งซื้อ',
      'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้รับงาน อัปเดตสถานะ หรือปิดคำสั่งซื้อ กรุณาแจ้งหัวหน้าหรือเจ้าของร้าน'
    );
  };

  useEffect(() => {
    if (businessTypeLoaded && isLaundryShop) {
      router.replace('/(merchant)/laundry' as any);
    }
  }, [businessTypeLoaded, isLaundryShop, router]);

  const loadOrders = useCallback(async () => {
    if (!merchantId) {
      setOrders([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const seq = ++loadSeqRef.current;
    try {
      // Single parallel wave: hours + merchant_profiles (incl. auto_accept_orders — avoids duplicate MerchantStaffService.isAutoAcceptEnabled DB query) + orders.limit(80)
      const [hours, mpRes, ordersRes] = await Promise.all([
        MerchantHoursService.getHours(merchantId),
        supabase
          .from('merchant_profiles')
          .select(
            'shop_name, business_type, is_open, manual_override_state, manual_override_window_key, prep_time_min, auto_accept_orders'
          )
          .eq('user_id', merchantId)
          .maybeSingle(),
        supabase
          .from('orders')
          .select(
            `
            *,
            order_items (
              id,
              item_name,
              quantity,
              line_total,
              note,
              order_item_options (
                option_name,
                extra_price
              )
            )
          `
          )
          .eq('merchant_id', merchantId)
          .order('placed_at', { ascending: false })
          .limit(80),
      ]);

      if (mountedMerchantRef.current !== merchantId || seq !== loadSeqRef.current) return;

      const mp = mpRes?.data || null;
      const resolvedShopName =
        String((mp as any)?.shop_name || '').trim() ||
        MerchantStaffService.getCachedShopNameSync(merchantId) ||
        MerchantProfileService.getCachedMerchantProfileSync(merchantId)?.profile?.shop_name ||
        shopDisplayName;
      if ((mp as any)?.shop_name) {
        setShopName(resolvedShopName);
        MerchantStaffService.setCachedShopNameSync(merchantId, resolvedShopName);
      }
      const resolvedIsLaundry = (mp as any)?.business_type === 'laundry';
      setIsLaundryShop(resolvedIsLaundry);
      setBusinessTypeLoaded(true);
      if (resolvedIsLaundry) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      const autoAcceptOn = Boolean((mp as any)?.auto_accept_orders);
      const serverOverride = mp
        ? {
            state:
              mp.manual_override_state === 'open' || mp.manual_override_state === 'closed'
                ? (mp.manual_override_state as 'open' | 'closed')
                : null,
            windowKey: mp.manual_override_window_key || null,
            isOpen: typeof mp.is_open === 'boolean' ? mp.is_open : null,
          }
        : undefined;
      const evalStatus = await MerchantScheduleService.evaluateStatus(
        merchantId,
        undefined,
        hours,
        serverOverride
      );
      if (mountedMerchantRef.current !== merchantId || seq !== loadSeqRef.current) return;

      const nextTodayHours = getTodaySchedule(hours);
      setIsOpen(evalStatus.isOpen);
      setStatusPillText(evalStatus.statusLabel);
      setTodayHours(nextTodayHours);

      const nextPrepTimeMin =
        mp && Number(mp.prep_time_min) > 0
          ? clampMerchantPrepMinutes(Number(mp.prep_time_min))
          : prepTimeMin;
      if (mp && Number(mp.prep_time_min) > 0) {
        setPrepTimeMin(nextPrepTimeMin);
      }

      let fetched: any[] = [];
      let primaryQueryFailed = false;
      if (ordersRes?.error) {
        primaryQueryFailed = true;
      } else if (Array.isArray(ordersRes?.data) && ordersRes.data.length > 0) {
        fetched = ordersRes.data;
        if (autoAcceptOn) {
          for (const cand of fetched) {
            const cid = Number(cand?.id || 0);
            const paidOrCash =
              cand?.payment_method === 'cash' || cand?.payment_status === 'paid';
            const schedReady =
              !cand?.is_scheduled ||
              isScheduledOrderReadyForMerchantAlert(cand, Date.now());
            if (cid > 0 && cand?.status === 'placed' && paidOrCash && schedReady) {
              try {
                const { error: autoErr } = await supabase.rpc(
                  'fn_merchant_set_order_status',
                  {
                    p_order_id: cid,
                    p_new: 'preparing',
                    p_reason: null,
                  }
                );
                if (!autoErr) {
                  cand.status = 'preparing';
                  cand.accepted_at = new Date().toISOString();
                  MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
                    merchantId,
                    { ...cand, shop_name: cand.shop_name || resolvedShopName },
                    'on_accept',
                    resolvedShopName
                  ).catch(() => {});
                }
              } catch {}
            }
          }
        }
      }

      if (primaryQueryFailed) {
        const demoOrders = await DemoStore.getOrders();
        const mapped = demoOrders
          .filter((o) => o.merchant_id === merchantId)
          .map((o) => ({
            id: o.id,
            order_no: o.order_no,
            status: o.status,
            delivery_mode: o.delivery_mode || 'delivery',
            customer_name: o.customer_name,
            contact_phone: o.customer_phone,
            rider_id: o.rider_id,
            rider_name: o.rider_id ? `ไรเดอร์ #${o.rider_id}` : null,
            drop_address: o.delivery_address,
            drop_detail: o.delivery_detail,
            payment_method: o.payment_method,
            payment_status: o.payment_status,
            subtotal: o.subtotal,
            merchant_discount_amount: (o as any).merchant_discount_amount ?? 0,
            vat_enabled: o.vat_enabled,
            vat_rate: o.vat_rate,
            vat_mode: o.vat_mode,
            pre_vat_subtotal: o.pre_vat_subtotal,
            vat_amount: o.vat_amount,
            delivery_fee: o.delivery_fee,
            platform_fee: o.platform_fee,
            gp_percent: o.gp_percent,
            gp_amount: o.gp_amount,
            merchant_platform_fee: o.merchant_platform_fee,
            merchant_payout: o.merchant_payout,
            total_amount: o.total_amount,
            created_at: o.placed_at,
            is_scheduled: Boolean(o.is_scheduled),
            scheduled_for: o.scheduled_for,
            merchant_alert_at: o.merchant_alert_at,
            rider_dispatch_at: o.rider_dispatch_at,
            merchant_scheduled_notified_at: o.merchant_scheduled_notified_at,
            rider_scheduled_dispatched_at: o.rider_scheduled_dispatched_at,
            accepted_at: o.accepted_at,
            ready_at: o.ready_at,
            picked_up_at: o.picked_up_at,
            delivered_at: o.completed_at,
            completed_at: o.completed_at,
            order_note: o.order_note,
            cancel_reason: o.cancel_reason,
            bundle_group_id: (o as any).bundle_group_id ?? null,
            order_items: (Array.isArray(o.items) ? o.items : []).map((it, idx) => ({
              id: idx + 1,
              item_name: it.name,
              quantity: it.quantity,
              line_total: Number(it.price || 0) * Number(it.quantity || 1),
              note: it.note,
              order_item_options: (it.options || []).map((opt) => ({
                option_name: opt,
                extra_price: 0,
              })),
            })),
          }));

        fetched = mapped;
      }

      if (mountedMerchantRef.current !== merchantId || seq !== loadSeqRef.current) return;

      // Render orders immediately before enriching participant metadata
      setOrders(fetched);
      merchantOrdersSnapshotCache.set(merchantId, {
        orders: fetched,
        isOpen: evalStatus.isOpen,
        statusPillText: evalStatus.statusLabel,
        todayHours: nextTodayHours,
        prepTimeMin: nextPrepTimeMin,
        shopName: resolvedShopName,
      });

      if (!primaryQueryFailed && fetched.length > 0) {
        const orderIds = fetched
          .map((f) => Number(f.id))
          .filter((id) => Number.isFinite(id) && id > 0);
        if (orderIds.length > 0) {
          void (async () => {
            try {
              const { data: metaRows } = await supabase.rpc('fn_get_orders_participant_meta', {
                p_order_ids: orderIds,
              });
              if (
                mountedMerchantRef.current !== merchantId ||
                seq !== loadSeqRef.current ||
                !Array.isArray(metaRows) ||
                metaRows.length === 0
              ) {
                return;
              }
              const metaMap = new Map<number, any>();
              metaRows.forEach((m: any) => metaMap.set(Number(m.order_id), m));
              const enriched = fetched.map((f) => {
                const m = metaMap.get(Number(f.id));
                if (!m) return f;
                return {
                  ...f,
                  customer_name: m.customer_name || f.customer_name,
                  contact_phone: f.contact_phone || m.customer_phone || '',
                  rider_name: m.rider_name || f.rider_name,
                  rider_phone: m.rider_phone || f.rider_phone || '',
                };
              });
              setOrders(enriched);
              merchantOrdersSnapshotCache.set(merchantId, {
                orders: enriched,
                isOpen: evalStatus.isOpen,
                statusPillText: evalStatus.statusLabel,
                todayHours: nextTodayHours,
                prepTimeMin: nextPrepTimeMin,
                shopName: resolvedShopName,
              });
            } catch {}
          })();
        }
      }
    } catch (err: any) {
      console.warn('Error loading merchant orders:', err?.message);
    } finally {
      if (mountedMerchantRef.current === merchantId && seq === loadSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [merchantId]);

  useEffect(() => {
    const snap = merchantId ? merchantOrdersSnapshotCache.get(merchantId) : undefined;
    if (lastHydratedMerchantRef.current !== merchantId) {
      lastHydratedMerchantRef.current = merchantId;
      if (snap) {
        setOrders(snap.orders);
        setIsOpen(snap.isOpen);
        setStatusPillText(snap.statusPillText);
        setTodayHours(snap.todayHours);
        setPrepTimeMin(snap.prepTimeMin);
        if (snap.shopName) setShopName(snap.shopName);
        setLoading(false);
      } else {
        setOrders([]);
        setIsOpen(null);
        setStatusPillText('กำลังตรวจเวลาทำการ...');
        setTodayHours(null);
        setPrepTimeMin(DEFAULT_MERCHANT_PREP_MIN);
        setShopName(
          merchantId
            ? MerchantStaffService.getCachedShopNameSync(merchantId) ||
                MerchantProfileService.getCachedMerchantProfileSync(merchantId)?.profile?.shop_name ||
                ''
            : ''
        );
        setLoading(Boolean(merchantId));
      }
      setPrinterStatus(
        merchantId ? MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId) : null
      );
    }
    loadOrders();
    void refreshPrinterLiveStatus();
    const unsubUsb = MerchantPrinterPosService.subscribePrinterAutoEvents(() => {
      void refreshPrinterLiveStatus();
    });
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      loadOrders();
    }, 25000);
    return () => {
      clearInterval(timer);
      unsubUsb();
    };
  }, [loadOrders, refreshPrinterLiveStatus, merchantId]);

  const hasActivePrepTimer = orders.some(
    (o) =>
      ['merchant_accepted', 'preparing'].includes(o.status) ||
      (o.status === 'rider_assigned' && !o.ready_at)
  );

  const hasPendingScheduledOrders = orders.some(
    (o) =>
      Boolean(o.is_scheduled) &&
      o.status === 'placed' &&
      !isScheduledOrderReadyForMerchantAlert(o, nowTick)
  );

  // 1-second live countdown tick while detail modal is open or active orders are being prepared
  useEffect(() => {
    if (!detailOrderId && !hasActivePrepTimer && !hasPendingScheduledOrders) return;
    const t = setInterval(
      () => setNowTick(Date.now()),
      detailOrderId || hasActivePrepTimer ? 1000 : 15000
    );
    return () => clearInterval(t);
  }, [detailOrderId, hasActivePrepTimer, hasPendingScheduledOrders]);

  // Trigger voice alert + auto-print automatically when a scheduled order reaches merchant_alert_at
  useEffect(() => {
    if (!merchantId) return;
    const dueScheduled = orders.find(
      (o) =>
        Boolean(o.is_scheduled) &&
        o.status === 'placed' &&
        isScheduledOrderReadyForMerchantAlert(o, nowTick) &&
        !alertedScheduledIdsRef.current.has(Number(o.id))
    );
    if (!dueScheduled) return;

    alertedScheduledIdsRef.current.add(Number(dueScheduled.id));
    setIncomingOrder(dueScheduled);
    setActiveTab('preparing');
    OrderVoiceAlertService.triggerMerchantOrderAlert(dueScheduled).catch(() => {});
    MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
      merchantId,
      dueScheduled,
      'on_incoming',
      shopDisplayName
    ).catch(() => {});
  }, [orders, nowTick, merchantId, shopDisplayName]);

  useOrderRealtime({
    merchantId: merchantId || undefined,
    onInsert: async (newOrder) => {
      if (!merchantId) return;
      if (newOrder?.status !== 'placed') {
        // Wait for PromptPay payment verification before ringing the bell
        loadOrders();
        return;
      }
      if (newOrder?.is_scheduled && !isScheduledOrderReadyForMerchantAlert(newOrder, Date.now())) {
        // Store scheduled order calmly until pre-arrival alert window (T - 55m / 15m before rider)
        loadOrders();
        return;
      }
      alertedScheduledIdsRef.current.add(Number(newOrder?.id || 0));
      setIncomingOrder(newOrder);
      setActiveTab('preparing');
      try {
        await OrderVoiceAlertService.triggerMerchantOrderAlert(newOrder, { skipOpenCheck: true });
      } catch {}
      try {
        await MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
          merchantId,
          newOrder,
          'on_incoming',
          shopDisplayName
        );
      } catch {}
      loadOrders();
    },
    onUpdate: (updatedOrder) => {
      const oid = Number(updatedOrder?.id || 0);
      const isPaidOrCash =
        updatedOrder?.payment_method === 'cash' || updatedOrder?.payment_status === 'paid';
      const isPromptPayConfirmedNow =
        !updatedOrder?.is_scheduled &&
        updatedOrder?.status === 'placed' &&
        isPaidOrCash &&
        oid > 0 &&
        !alertedScheduledIdsRef.current.has(oid);

      if (isPromptPayConfirmedNow) {
        alertedScheduledIdsRef.current.add(oid);
        setIncomingOrder(updatedOrder);
        setActiveTab('preparing');
        OrderVoiceAlertService.triggerMerchantOrderAlert(updatedOrder, {
          skipOpenCheck: true,
        }).catch(() => {});
        if (merchantId) {
          MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
            merchantId,
            updatedOrder,
            'on_incoming',
            shopDisplayName
          ).catch(() => {});
        }
      } else if (
        updatedOrder?.is_scheduled &&
        updatedOrder.status === 'placed' &&
        isScheduledOrderReadyForMerchantAlert(updatedOrder, Date.now()) &&
        !alertedScheduledIdsRef.current.has(oid)
      ) {
        alertedScheduledIdsRef.current.add(oid);
        setIncomingOrder(updatedOrder);
        setActiveTab('preparing');
        OrderVoiceAlertService.triggerMerchantOrderAlert(updatedOrder, {
          skipOpenCheck: true,
        }).catch(() => {});
        if (merchantId) {
          MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
            merchantId,
            updatedOrder,
            'on_incoming',
            shopDisplayName
          ).catch(() => {});
        }
      }
      loadOrders();
    },
  });

  const processingOrderRef = useRef<Set<number>>(new Set());

  const handleUpdateStatus = async (
    orderId: number,
    newStatus: OrderStatus,
    reason?: string,
    orderFallback?: any
  ) => {
    if (!merchantId) return;
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (
      (newStatus === 'merchant_rejected' || newStatus === 'cancelled') &&
      !can('can_cancel_orders')
    ) {
      showAlert(
        'ไม่มีสิทธิ์ยกเลิกคำสั่งซื้อ',
        'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้ยกเลิกหรือปฏิเสธออเดอร์ กรุณาแจ้งหัวหน้าหรือเจ้าของร้าน'
      );
      return;
    }
    if (processingOrderRef.current.has(orderId)) return;
    processingOrderRef.current.add(orderId);
    try {
      OrderVoiceAlertService.stopAlert();
      setProcessingId(orderId);
      const { error: rpcErr } = await supabase.rpc('fn_merchant_set_order_status', {
        p_order_id: orderId,
        p_new: newStatus,
        p_reason: reason || null,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message || 'ไม่สามารถอัปเดตสถานะออเดอร์บนเซิร์ฟเวอร์ได้');
      }

      const targetOrder = orders.find((o) => Number(o.id) === Number(orderId)) || orderFallback;
      await DemoStore.updateOrderStatus(orderId, newStatus, reason ? { cancel_reason: reason } : undefined);
      await loadOrders();

      if (newStatus === 'merchant_accepted' || newStatus === 'preparing') {
        if (targetOrder) {
          try {
            await MerchantPrinterPosService.handleAutoPrintAndPosDispatch(
              merchantId,
              { ...targetOrder, shop_name: targetOrder.shop_name || shopDisplayName },
              'on_accept',
              shopDisplayName
            );
          } catch {}
        }
      }

      const isSelfPickup = targetOrder?.delivery_mode === 'pickup';
      const labels: Record<string, string> = {
        preparing: 'รับออเดอร์และเริ่มจัดเตรียมแล้ว ✓',
        ready_for_pickup: isSelfPickup
          ? 'เตรียมอาหารเสร็จแล้ว แจ้งลูกค้ารับที่ร้านทันที ✓'
          : 'เตรียมอาหารเสร็จแล้ว แจ้งไรเดอร์ทันที ✓',
        delivered: 'ส่งมอบออเดอร์เรียบร้อยแล้ว ✓',
        merchant_rejected: 'ยกเลิกออเดอร์และคืนสต็อกเมนูแล้ว',
        cancelled: 'ยกเลิกออเดอร์และคืนสต็อกเมนูแล้ว',
      };
      showQuickToast(
        labels[newStatus] || 'อัปเดตสถานะคำสั่งซื้อแล้ว ✓',
        newStatus === 'merchant_rejected' || newStatus === 'cancelled' ? 'info' : 'success',
        2000
      );
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถอัปเดตสถานะได้');
    } finally {
      processingOrderRef.current.delete(orderId);
      setProcessingId(null);
    }
  };

  const openRejectModal = (orderId: number, orderSnapshot?: any) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (!can('can_cancel_orders')) {
      showAlert(
        'ไม่มีสิทธิ์ยกเลิกคำสั่งซื้อ',
        'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้ยกเลิกหรือปฏิเสธออเดอร์ กรุณาแจ้งหัวหน้าหรือเจ้าของร้าน'
      );
      return;
    }
    setRejectOrderId(orderId);
    setRejectOrderSnapshot(orderSnapshot || null);
    setRejectReason('');
    setShowRejectModal(true);
  };

  const confirmReject = async () => {
    if (!rejectOrderId) return;
    if (!rejectReason.trim()) {
      showAlert('กรุณาระบุเหตุผล', 'โปรดเลือกหรือพิมพ์เหตุผลในการยกเลิกคำสั่งซื้อ');
      return;
    }
    setShowRejectModal(false);
    await handleUpdateStatus(rejectOrderId, 'merchant_rejected', rejectReason.trim());
    setRejectOrderSnapshot(null);
    setDetailOrderId(null);
  };

  const handleCopyOrderNo = async (text: string) => {
    let copied = false;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {}
    }
    if (!copied) {
      try {
        await Share.share({
          message: text,
          title: 'คัดลอกรหัสออเดอร์',
        });
        copied = true;
      } catch {}
    }
    if (copied) {
      setCopiedOrderNo(true);
      showQuickToast(
        Platform.OS === 'web' ? `คัดลอกรหัส ${text} แล้ว` : `แชร์/คัดลอกรหัส ${text} แล้ว`,
        'success',
        1800
      );
      setTimeout(() => setCopiedOrderNo(false), 1800);
    }
  };

  const computeNetPayout = (o: any) => {
    if (o.merchant_payout != null && Number.isFinite(Number(o.merchant_payout))) {
      return Number(o.merchant_payout);
    }
    const sub = Number(o.subtotal || 0);
    const tier = getMerchantGpTier(orders.length);
    const gp = Number(((sub * (o.gp_percent ?? tier.gpPercent)) / 100).toFixed(2));
    const fee = o.merchant_platform_fee ?? calculateMerchantPlatformFee(sub);
    return Math.max(0, Number((sub - gp - fee).toFixed(2)));
  };

  const scheduledOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          Boolean(o.is_scheduled) &&
          o.status === 'placed' &&
          !isScheduledOrderReadyForMerchantAlert(o, nowTick)
      ),
    [orders, nowTick]
  );
  const scheduledOrderIds = useMemo(
    () => new Set(scheduledOrders.map((o) => Number(o.id))),
    [scheduledOrders]
  );
  const preparingOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          (['placed', 'merchant_confirmed', 'merchant_accepted', 'preparing'].includes(o.status) ||
            (o.status === 'rider_assigned' && !o.ready_at)) &&
          (o.status !== 'placed' || o.payment_method === 'cash' || o.payment_status === 'paid') &&
          !scheduledOrderIds.has(Number(o.id))
      ),
    [orders, scheduledOrderIds]
  );
  const readyOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          ['ready_for_pickup', 'picked_up', 'delivering'].includes(o.status) ||
          (o.status === 'rider_assigned' && Boolean(o.ready_at))
      ),
    [orders]
  );
  const historyOrders = useMemo(
    () =>
      orders.filter((o) => ['delivered', 'cancelled', 'merchant_rejected'].includes(o.status)),
    [orders]
  );

  const visibleOrders = useMemo(() => {
    const base =
      activeTab === 'preparing'
        ? preparingOrders
        : activeTab === 'scheduled'
        ? scheduledOrders
        : activeTab === 'ready'
        ? readyOrders
        : historyOrders;
    if (!searchQuery.trim()) return base;
    const q = searchQuery.trim().toLowerCase();
    return base.filter(
      (o) =>
        String(o.order_no || o.id).toLowerCase().includes(q) ||
        String(o.customer_name || '').toLowerCase().includes(q)
    );
  }, [activeTab, preparingOrders, scheduledOrders, readyOrders, historyOrders, searchQuery]);

  const detailOrder = useMemo(
    () => orders.find((o) => o.id === detailOrderId) || null,
    [orders, detailOrderId]
  );

  const rejectTargetOrder = useMemo(() => {
    if (!rejectOrderId) return null;
    const fromList = orders.find((o) => Number(o.id) === Number(rejectOrderId));
    if (fromList) return fromList;
    if (rejectOrderSnapshot && Number(rejectOrderSnapshot.id) === Number(rejectOrderId)) {
      return rejectOrderSnapshot;
    }
    return null;
  }, [orders, rejectOrderId, rejectOrderSnapshot]);

  const getOrderPrepDisplay = (orderObj: any) => {
    if (!orderObj) return null;
    const kind = String(orderObj.service_type || orderObj.order_type || 'food').toLowerCase();
    if (kind === 'laundry') return null;

    const itemCount = countOrderTotalItems(orderObj);
    const targetMin = calculateOrderPrepTargetMinutes(itemCount, prepTimeMin);
    const status = String(orderObj.status || '');

    if (status === 'placed' || status === 'merchant_confirmed') {
      return {
        tone: 'amber' as const,
        label: `⏱️ เป้าทำอาหาร ${targetMin} นาที (${itemCount} ชิ้น) • เริ่มนับเมื่อกดรับ`,
      };
    }

    if (
      status === 'merchant_accepted' ||
      status === 'preparing' ||
      (status === 'rider_assigned' && !orderObj.ready_at)
    ) {
      const cd = evaluateOrderPrepCountdown(orderObj.accepted_at, targetMin, nowTick);
      if (cd.state === 'waiting') {
        return {
          tone: 'green' as const,
          label: `⏳ เป้า ${targetMin} นาที (${itemCount} ชิ้น) • เริ่มจับเวลาแล้ว`,
        };
      }
      if (cd.state === 'overdue') {
        return {
          tone: 'red' as const,
          label: `⚠️ เกินเวลา ${cd.formattedClock} / เป้า ${targetMin} นาที (${itemCount} ชิ้น)`,
        };
      }
      if (cd.state === 'warning') {
        return {
          tone: 'amber' as const,
          label: `⏰ เหลือ ${cd.formattedClock} / เป้า ${targetMin} นาที (${itemCount} ชิ้น)`,
        };
      }
      return {
        tone: 'green' as const,
        label: `⏳ ${cd.formattedClock} / เป้า ${targetMin} นาที (${itemCount} ชิ้น)`,
      };
    }

    if (
      ['ready_for_pickup', 'rider_assigned', 'picked_up', 'delivering', 'delivered'].includes(
        status
      )
    ) {
      const res = evaluateSingleOrderPrepResult(orderObj, prepTimeMin);
      if (!res.evaluated || res.actualMinutes === null) return null;
      return {
        tone: res.isOnTime ? ('green' as const) : ('red' as const),
        label: res.isOnTime
          ? `✅ ทำเสร็จใน ${res.actualMinutes} นาที (เป้า ${res.targetMinutes} นาที)`
          : `⚠️ ใช้เวลา ${res.actualMinutes} นาที (เป้า ${res.targetMinutes} นาที)`,
      };
    }

    return null;
  };

  const hoursLabel = todayHours?.is_open
    ? `เปิด ${todayHours.open_time} - ${todayHours.close_time}`
    : 'ปิดประจำวัน';

  if (businessTypeLoaded && isLaundryShop) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 }}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
          <Text style={styles.emptySub}>กำลังเปิดหน้าร้านซัก-อบผ้า...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Clean Header matching Screenshot 11 */}
      <View style={styles.topHeader}>
        <View style={styles.topHeaderLeft}>
          <Text style={styles.headerTitle}>คำสั่งซื้อ</Text>
          <TouchableOpacity
            style={styles.hoursPill}
            onPress={() => router.push('/(merchant)/profile?section=hours' as any)}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.hoursDot,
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
            <Text style={styles.hoursPillText}>
              {isOpen === null
                ? 'กำลังตรวจเวลาทำการ...'
                : statusPillText || (isOpen ? hoursLabel : 'ปิดร้านชั่วคราว')} ›
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.topHeaderRight}>
          <ScreenGuideHelpButton app="merchant" topic="merchant_orders" compact />
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearchQuery('');
            }}
            accessibilityLabel="ค้นหาคำสั่งซื้อ"
          >
            <TabIcon name="search" size={20} color={MERCHANT_COLORS.navy} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.iconBtn,
              printerStatus?.status === 'connected' && {
                backgroundColor: MERCHANT_COLORS.emeraldBg,
                borderColor: MERCHANT_COLORS.emeraldBorder,
              },
            ]}
            onPress={() => setPrinterModalVisible(true)}
            accessibilityLabel="ตั้งค่าเครื่องปริ้นและ POS"
          >
            <TabIcon
              name="settings"
              size={20}
              color={
                printerStatus?.status === 'connected'
                  ? MERCHANT_COLORS.emerald
                  : MERCHANT_COLORS.navy
              }
            />
          </TouchableOpacity>
        </View>
      </View>

      {searchOpen && (
        <View style={styles.searchBarWrap}>
          <TabIcon name="search" size={16} color={MERCHANT_COLORS.textSubtle} />
          <TextInput
            style={styles.searchInput}
            placeholder="ค้นหาเลขคำสั่งซื้อ หรือชื่อลูกค้า..."
            placeholderTextColor={MERCHANT_COLORS.textSubtle}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoFocus
          />
          {searchQuery ? (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Text style={styles.searchClear}>✕</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}

      {/* Clean 3-Tab Underline Bar */}
      <View style={styles.tabsBar}>
        {[
          { key: 'preparing' as OrderTab, label: 'กำลังเตรียม', count: preparingOrders.length },
          { key: 'scheduled' as OrderTab, label: 'สั่งล่วงหน้า', count: scheduledOrders.length },
          { key: 'ready' as OrderTab, label: 'พร้อมส่ง', count: readyOrders.length },
          { key: 'history' as OrderTab, label: 'ประวัติ', count: 0 },
        ].map((t) => {
          const active = activeTab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              style={styles.tabBtn}
              onPress={() => setActiveTab(t.key)}
              activeOpacity={0.8}
            >
              <View style={styles.tabLabelRow}>
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                  {t.label}
                </Text>
                {t.count > 0 && (
                  <View style={[styles.tabCountBadge, active && styles.tabCountBadgeActive]}>
                    <Text style={[styles.tabCountText, active && styles.tabCountTextActive]}>
                      {t.count}
                    </Text>
                  </View>
                )}
              </View>
              {active && <View style={styles.tabUnderline} />}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Clean Order Cards List */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadOrders();
            }}
            tintColor={MERCHANT_COLORS.goldDark}
          />
        }
      >
        {loading ? (
          <View style={styles.emptyBox}>
            <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
            <Text style={styles.emptySub}>กำลังโหลดคำสั่งซื้อ...</Text>
          </View>
        ) : visibleOrders.length === 0 ? (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIconCircle}>
              <TabIcon name="orders" size={28} color={MERCHANT_COLORS.textSubtle} />
            </View>
            <Text style={styles.emptyTitle}>ไม่มีคำสั่งซื้อในหมวดนี้</Text>
            <Text style={styles.emptySub}>
              {activeTab === 'preparing'
                ? 'เมื่อมีออเดอร์เข้า ระบบจะแจ้งเตือนด้วยเสียงและแสดงที่นี่ทันที'
                : 'คำสั่งซื้อหมดแล้ว'}
            </Text>
          </View>
        ) : (
          <>
            {visibleOrders.map((item) => {
              const order = item;
              const statusMeta = getOrderStatusMeta(order.status, order.delivery_mode);
              const items = Array.isArray(order.order_items) ? order.order_items : [];
              const totalQty = items.reduce((s: number, it: any) => s + Number(it.quantity || 1), 0);
              const netPayout = computeNetPayout(order);
              const isNew = order.status === 'placed';
              const isScheduledNotYetDue =
                Boolean(item.is_scheduled) &&
                item.status === 'placed' &&
                ((item.merchant_alert_at &&
                  new Date(item.merchant_alert_at).getTime() > nowTick) ||
                  !isScheduledOrderReadyForMerchantAlert(item, nowTick));
              const isPreparing =
                ['merchant_confirmed', 'merchant_accepted', 'preparing'].includes(order.status) ||
                (order.status === 'rider_assigned' && !order.ready_at);
              const isRiderAssignedWhileCooking =
                order.status === 'rider_assigned' && !order.ready_at;
              const isSelfPickupReady =
                item.status === 'ready_for_pickup' && item.delivery_mode === 'pickup';

              return (
                <View
                  key={order.id}
                  style={[styles.orderCard, isNew && styles.orderCardNew]}
                >
                  <TouchableOpacity
                    onPress={() => setDetailOrderId(order.id)}
                    activeOpacity={0.85}
                  >
                  <View style={styles.orderCardTopRow}>
                    <Text style={styles.orderNoText}>#{order.order_no || order.id}</Text>
                    <View style={[styles.statusPill, { backgroundColor: statusMeta.bg }]}>
                      <Text style={[styles.statusPillText, { color: statusMeta.color }]}>
                        {statusMeta.label}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.orderTimeSub}>
                    {order.delivery_mode === 'pickup' ? 'รับเองที่ร้าน' : 'จัดส่ง'} •{' '}
                    {formatDateLabel(order.placed_at || order.created_at)}
                  </Text>

                  {Boolean(order.bundle_group_id) && (
                    <View style={styles.bundlePill}>
                      <Text style={styles.bundlePillText}>🛍️ ออเดอร์สั่งพ่วงหลายร้าน</Text>
                    </View>
                  )}

                  <Text style={styles.orderCustomerLine} numberOfLines={1}>
                    {totalQty || items.length || 1} รายการ | {order.customer_name || 'ลูกค้า DUMRI'}
                  </Text>

                  {items.length > 0 && (
                    <Text style={styles.orderItemsPreview} numberOfLines={1}>
                      {items.map((it: any) => `${it.quantity}× ${it.item_name}`).join(', ')}
                    </Text>
                  )}

                  {Boolean(order.note || (order as any).order_note) && (
                    <View
                      style={{
                        backgroundColor: '#FEFCE8',
                        borderWidth: 1,
                        borderColor: '#FDE047',
                        borderRadius: 8,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        marginTop: 6,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: '#854D0E', ...makeFontStyle('700') }} numberOfLines={2}>
                        📝 หมายเหตุลูกค้า: {String(order.note || (order as any).order_note)}
                      </Text>
                    </View>
                  )}

                  {isRiderAssignedWhileCooking && (
                    <View style={styles.riderWaitingBadge}>
                      <Text style={styles.riderWaitingBadgeText}>
                        🛵 ไรเดอร์รับงานแล้ว • กำลังมารับ (กด "เตรียมเสร็จแล้ว" เมื่อทำเสร็จ)
                      </Text>
                    </View>
                  )}

                  {Boolean(order.is_scheduled && order.scheduled_for) && (
                    <View style={styles.scheduledTagBox}>
                      <Text style={styles.scheduledTagText}>
                        📅 สั่งล่วงหน้า • รับ {formatScheduledTimeThai(order.scheduled_for)} • แจ้งทำ{' '}
                        {formatClockHHMM(order.merchant_alert_at)} น.
                        {order.delivery_mode !== 'pickup'
                          ? ` • ไรเดอร์รับ ${formatClockHHMM(order.rider_dispatch_at)} น.`
                          : ''}
                      </Text>
                    </View>
                  )}

                  {(() => {
                    const prepBadge = getOrderPrepDisplay(order);
                    if (!prepBadge) return null;
                    const showRing =
                      order.status === 'merchant_accepted' ||
                      order.status === 'preparing' ||
                      (order.status === 'rider_assigned' && !order.ready_at);
                    const targetMin = calculateOrderPrepTargetMinutes(
                      countOrderTotalItems(order),
                      clampMerchantPrepMinutes(prepTimeMin)
                    );
                    const cd = showRing
                      ? evaluateOrderPrepCountdown(order.accepted_at, targetMin, nowTick)
                      : null;
                    return (
                      <View
                        style={[
                          styles.prepCardBadge,
                          { flexDirection: 'row', alignItems: 'center', gap: 8 },
                          prepBadge.tone === 'red'
                            ? styles.prepCardBadgeRed
                            : prepBadge.tone === 'amber'
                            ? styles.prepCardBadgeAmber
                            : styles.prepCardBadgeGreen,
                        ]}
                      >
                        {cd && (
                          <CountdownRingBadge
                            remainingSec={cd.remainingSec}
                            totalSec={targetMin * 60}
                            formattedClock={cd.formattedClock}
                            state={cd.state}
                            size={42}
                          />
                        )}
                        <Text
                          style={[
                            styles.prepCardBadgeText,
                            { flex: 1 },
                            prepBadge.tone === 'red'
                              ? { color: MERCHANT_COLORS.red }
                              : prepBadge.tone === 'amber'
                              ? { color: '#92400E' }
                              : { color: MERCHANT_COLORS.emerald },
                          ]}
                        >
                          {prepBadge.label}
                        </Text>
                      </View>
                    );
                  })()}
                  </TouchableOpacity>

                  <View style={styles.orderCardBottomRow}>
                    <TouchableOpacity
                      onPress={() => setDetailOrderId(order.id)}
                      activeOpacity={0.8}
                      style={{ flexShrink: 1 }}
                    >
                      <Text style={styles.orderNetText}>
                        ยอดเงินสุทธิ ฿
                        {netPayout.toLocaleString('th-TH', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </Text>
                    </TouchableOpacity>

                    {isNew && isScheduledNotYetDue && (
                      <View style={styles.scheduledWaitPill}>
                        <Text style={styles.scheduledWaitPillText}>
                          ⏳ เปิดให้กดรับเมื่อถึงเวลาเตรียม
                          {item.merchant_alert_at
                            ? ` (${formatClockHHMM(item.merchant_alert_at)} น.)`
                            : ''}
                        </Text>
                      </View>
                    )}

                    {isNew && !isScheduledNotYetDue && (
                      <TouchableOpacity
                        style={[
                          styles.quickAcceptBtn,
                          !canManageOrders && { opacity: 0.45 },
                        ]}
                        onPress={() => handleUpdateStatus(order.id, 'preparing')}
                        disabled={processingId === order.id}
                      >
                        <Text style={styles.quickAcceptText}>
                          {processingId === order.id ? 'กำลังรับ...' : 'รับออเดอร์'}
                        </Text>
                      </TouchableOpacity>
                    )}

                    {isPreparing && (
                      <TouchableOpacity
                        style={[
                          styles.quickReadyBtn,
                          !canManageOrders && { opacity: 0.45 },
                        ]}
                        onPress={() => handleUpdateStatus(order.id, 'ready_for_pickup')}
                        disabled={processingId === order.id}
                      >
                        <Text style={styles.quickReadyText}>เตรียมเสร็จแล้ว</Text>
                      </TouchableOpacity>
                    )}

                    {isSelfPickupReady && (
                      <TouchableOpacity
                        style={[
                          styles.quickPickupHandoverBtn,
                          !canManageOrders && { opacity: 0.45 },
                        ]}
                        onPress={() => handleUpdateStatus(item.id, 'delivered')}
                        disabled={processingId === item.id}
                      >
                        <Text style={styles.quickPickupHandoverText}>
                          {processingId === item.id
                            ? 'กำลังส่งมอบ...'
                            : '🛍️ ส่งมอบให้ลูกค้าแล้ว'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}

            <Text style={styles.endOfListText}>คำสั่งซื้อหมดแล้ว</Text>
          </>
        )}
      </ScrollView>

      {/* Full Order Detail Modal (Screenshots 9 & 10 in DUMRI Theme) */}
      <Modal
        visible={!!detailOrder}
        animationType="slide"
        onRequestClose={() => setDetailOrderId(null)}
      >
        {detailOrder && (
          <SafeAreaView style={styles.detailSafe}>
            {/* Detail Top Bar */}
            <View style={styles.detailTopBar}>
              <TouchableOpacity
                style={styles.detailBackBtn}
                onPress={() => setDetailOrderId(null)}
              >
                <Text style={styles.detailBackArrow}>←</Text>
              </TouchableOpacity>
              <Text style={styles.detailTopTitle}>รายละเอียดคำสั่งซื้อ</Text>
              <TouchableOpacity
                style={styles.detailPrintBtn}
                onPress={() => {
                  const targetOrder = {
                    ...detailOrder,
                    shop_name: detailOrder.shop_name || shopDisplayName,
                  };
                  switchModalSafely(
                    () => setDetailOrderId(null),
                    () => setReceiptModalOrder(targetOrder)
                  );
                }}
                accessibilityLabel="พิมพ์ใบเสร็จความร้อน"
              >
                <Text style={styles.detailPrintIcon}>🖨️</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.detailScroll}
              contentContainerStyle={styles.detailScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Order # + Status + Prep Countdown Card */}
              <View style={styles.detailCard}>
                <View style={styles.orderCardTopRow}>
                  <Text style={styles.detailOrderNo}>
                    #{detailOrder.order_no || detailOrder.id}
                  </Text>
                  <Text
                    style={[
                      styles.detailStatusRight,
                      {
                        color: getOrderStatusMeta(detailOrder.status, detailOrder.delivery_mode)
                          .color,
                      },
                    ]}
                  >
                    {getOrderStatusMeta(detailOrder.status, detailOrder.delivery_mode).label}
                  </Text>
                </View>
                <Text style={styles.detailTimestamp}>
                  {detailOrder.delivery_mode === 'pickup' ? 'ลูกค้ารับเองที่ร้าน' : 'จัดส่ง'} •{' '}
                  {formatDateLabel(detailOrder.placed_at || detailOrder.created_at)}
                </Text>

                {Boolean(detailOrder.bundle_group_id) && (
                  <View style={[styles.bundlePill, { marginTop: 8 }]}>
                    <Text style={styles.bundlePillText}>🛍️ ออเดอร์สั่งพ่วงหลายร้าน</Text>
                  </View>
                )}

                {Boolean(detailOrder.is_scheduled && detailOrder.scheduled_for) && (
                  <View style={[styles.scheduledTagBox, { marginTop: 10 }]}>
                    <Text style={styles.scheduledTagText}>
                      📅 ออเดอร์สั่งล่วงหน้า • นัดรับ {formatScheduledTimeThai(detailOrder.scheduled_for)} •
                      แจ้งร้านเตรียม {formatClockHHMM(detailOrder.merchant_alert_at)} น.
                      {detailOrder.delivery_mode !== 'pickup'
                        ? ` • เรียกไรเดอร์ ${formatClockHHMM(detailOrder.rider_dispatch_at)} น.`
                        : ''}
                    </Text>
                  </View>
                )}

                {(() => {
                  const prepBadge = getOrderPrepDisplay(detailOrder);
                  if (!prepBadge) return null;
                  return (
                    <View
                      style={[
                        styles.countdownBox,
                        prepBadge.tone === 'red'
                          ? styles.prepCardBadgeRed
                          : prepBadge.tone === 'amber'
                          ? styles.prepCardBadgeAmber
                          : styles.prepCardBadgeGreen,
                      ]}
                    >
                      <Text
                        style={[
                          styles.countdownMain,
                          prepBadge.tone === 'red'
                            ? { color: MERCHANT_COLORS.red }
                            : prepBadge.tone === 'amber'
                            ? { color: '#92400E' }
                            : { color: MERCHANT_COLORS.emerald },
                        ]}
                      >
                        {prepBadge.label}
                      </Text>
                      <Text style={styles.countdownSub}>
                        ฐานเวลาเตรียมร้าน {clampMerchantPrepMinutes(prepTimeMin)} นาที (1–2 ชิ้น) •
                        ตั้งแต่ชิ้นที่ 3 +2 นาที/ชิ้น (สูงสุด 40 นาที)
                      </Text>
                    </View>
                  );
                })()}
              </View>

              {/* Rider Info Card (only for delivery mode) */}
              {detailOrder.delivery_mode !== 'pickup' && (
                <View style={styles.detailCard}>
                  <View style={styles.personRow}>
                    <View style={[styles.personAvatar, { backgroundColor: MERCHANT_COLORS.goldSoft }]}>
                      <TabIcon name="scooter" size={20} color={MERCHANT_COLORS.navy} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.personName}>
                        ไรเดอร์ - {detailOrder.rider_name || 'กำลังจับคู่ไรเดอร์ในพื้นที่'}
                      </Text>
                      <Text style={styles.personSub}>
                        {detailOrder.rider_id ? 'กำลังเดินทางมารับอาหารที่ร้าน' : 'ระบบส่งงานให้ไรเดอร์ใกล้ร้านแล้ว'}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity
                        style={styles.circleActionBtn}
                        onPress={() => {
                          setDetailOrderId(null);
                          router.push(`/chat?orderId=${detailOrder.id}&target=rider` as any);
                        }}
                      >
                        <TabIcon name="chat" size={18} color={MERCHANT_COLORS.navy} />
                      </TouchableOpacity>
                      {detailOrder.rider_phone ? (
                        <TouchableOpacity
                          style={styles.circleActionBtn}
                          onPress={() =>
                            callPhoneNumber(
                              detailOrder.rider_phone,
                              detailOrder.rider_name || 'ไรเดอร์'
                            )
                          }
                        >
                          <TabIcon name="phone" size={18} color={MERCHANT_COLORS.navy} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                </View>
              )}

              {/* Customer & Itemized Order Card */}
              <View style={styles.detailCard}>
                <View style={styles.personRow}>
                  <View style={[styles.personAvatar, { backgroundColor: MERCHANT_COLORS.blueBg }]}>
                    <TabIcon name="user" size={19} color={MERCHANT_COLORS.blue} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.personName}>
                      ผู้ซื้อ - {detailOrder.customer_name || 'ลูกค้า DUMRI'}
                    </Text>
                    {detailOrder.drop_address ? (
                      <Text style={styles.personSub} numberOfLines={1}>
                        {detailOrder.drop_address}
                      </Text>
                    ) : null}
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={styles.circleActionBtn}
                      onPress={() => {
                        setDetailOrderId(null);
                        router.push(`/chat?orderId=${detailOrder.id}&target=customer` as any);
                      }}
                    >
                      <TabIcon name="chat" size={18} color={MERCHANT_COLORS.navy} />
                    </TouchableOpacity>
                    {(detailOrder.contact_phone || detailOrder.customer_phone) ? (
                      <TouchableOpacity
                        style={styles.circleActionBtn}
                        onPress={() =>
                          callPhoneNumber(
                            detailOrder.contact_phone || detailOrder.customer_phone,
                            detailOrder.customer_name || 'ลูกค้า'
                          )
                        }
                      >
                        <TabIcon name="phone" size={18} color={MERCHANT_COLORS.navy} />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>

                <View style={styles.detailDivider} />

                {Boolean(detailOrder.note || (detailOrder as any).order_note) && (
                  <View
                    style={{
                      backgroundColor: '#FEFCE8',
                      borderWidth: 1,
                      borderColor: '#FDE047',
                      borderRadius: 10,
                      padding: 10,
                      marginBottom: 10,
                    }}
                  >
                    <Text style={{ fontSize: 12.5, color: '#854D0E', ...makeFontStyle('800') }}>
                      📝 หมายเหตุ / ช้อนส้อมจากลูกค้า
                    </Text>
                    <Text style={{ fontSize: 12.5, color: '#0F172A', marginTop: 3 }}>
                      {String(detailOrder.note || (detailOrder as any).order_note)}
                    </Text>
                  </View>
                )}

                {/* Itemized Lines */}
                {(Array.isArray(detailOrder.order_items) ? detailOrder.order_items : []).map(
                  (it: any, idx: number) => (
                    <View key={it.id || idx} style={styles.receiptItemRow}>
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.receiptItemName}>
                          {it.quantity} x {it.item_name}
                        </Text>
                        {Array.isArray(it.order_item_options) &&
                          it.order_item_options.map((opt: any, oIdx: number) => (
                            <Text key={oIdx} style={styles.receiptOptionText}>
                              - {opt.option_name}
                            </Text>
                          ))}
                        {it.note ? (
                          <Text style={styles.receiptNoteText}>- หมายเหตุ: {it.note}</Text>
                        ) : null}
                      </View>
                      <Text style={styles.receiptItemPrice}>
                        ฿{Number(it.line_total || 0).toFixed(2)}
                      </Text>
                    </View>
                  )
                )}

                <View style={styles.detailDivider} />

                {/* Transparent DUMRI Financial Breakdown */}
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>ยอดรวมค่าอาหาร</Text>
                  <Text style={styles.summaryValue}>
                    ฿{Number(detailOrder.subtotal || 0).toFixed(2)}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>
                    หัก GP ({detailOrder.gp_percent ?? 3}%) + ค่าระบบ (฿
                    {detailOrder.merchant_platform_fee ?? 2})
                  </Text>
                  <Text style={styles.summaryDeduction}>
                    -฿
                    {Math.max(
                      0,
                      Number(detailOrder.subtotal || 0) - computeNetPayout(detailOrder)
                    ).toFixed(2)}
                  </Text>
                </View>
                <View style={[styles.summaryRow, { marginTop: 8 }]}>
                  <Text style={styles.summaryNetLabel}>
                    ยอดรับสุทธิร้านค้า (
                    {(detailOrder.order_items || []).reduce(
                      (s: number, it: any) => s + Number(it.quantity || 1),
                      0
                    ) || 1}{' '}
                    รายการ)
                  </Text>
                  <Text style={styles.summaryNetValue}>
                    ฿{computeNetPayout(detailOrder).toFixed(2)}
                  </Text>
                </View>
              </View>

              {/* Other Info Card (Screenshot 9 & 10) */}
              <View style={styles.detailCard}>
                <Text style={styles.otherInfoHeader}>ข้อมูลอื่นๆ</Text>
                <View style={styles.infoMetaRow}>
                  <Text style={styles.infoMetaLabel}>เลขที่คำสั่งซื้อ</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={styles.infoMetaValue}>
                      #{detailOrder.order_no || detailOrder.id}
                    </Text>
                    <TouchableOpacity
                      onPress={() => handleCopyOrderNo(String(detailOrder.order_no || detailOrder.id))}
                    >
                      <Text style={styles.copyBtnText}>
                        {copiedOrderNo ? 'คัดลอกแล้ว' : 'คัดลอก'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
                <View style={styles.infoMetaRow}>
                  <Text style={styles.infoMetaLabel}>เวลาที่ทำรายการ</Text>
                  <Text style={styles.infoMetaValue}>
                    {formatDateLabel(detailOrder.placed_at || detailOrder.created_at)}
                  </Text>
                </View>
                <View style={styles.infoMetaRow}>
                  <Text style={styles.infoMetaLabel}>วิธีชำระเงิน</Text>
                  <Text style={styles.infoMetaValue}>
                    {detailOrder.payment_method === 'cash' ? 'เงินสดปลายทาง' : 'พร้อมเพย์ QR'}
                  </Text>
                </View>
                <View style={styles.infoMetaRow}>
                  <Text style={styles.infoMetaLabel}>เวลาเตรียมอาหารที่แนะนำ</Text>
                  <Text style={styles.infoMetaValue}>{prepTimeMin} นาที</Text>
                </View>
                {detailOrder.delivered_at ||
                detailOrder.completed_at ||
                detailOrder.status === 'delivered' ? (
                  <View style={styles.infoMetaRow}>
                    <Text style={styles.infoMetaLabel}>เวลาที่เสร็จสิ้น</Text>
                    <Text style={styles.infoMetaValue}>
                      {formatDateLabel(
                        detailOrder.delivered_at ||
                          detailOrder.completed_at ||
                          detailOrder.placed_at ||
                          detailOrder.created_at
                      )}
                    </Text>
                  </View>
                ) : null}

                {(detailOrder.pickup_photo_url ||
                  detailOrder.delivery_photo_url ||
                  detailOrder.return_shop_photo_url) && (
                  <View style={styles.proofPhotosSection}>
                    <Text style={styles.proofPhotosTitle}>📸 รูปหลักฐานจากไรเดอร์</Text>
                    <View style={styles.proofPhotosRow}>
                      {detailOrder.pickup_photo_url ? (
                        <TouchableOpacity
                          style={styles.proofPhotoItem}
                          activeOpacity={0.85}
                          onPress={() => setProofPreviewUrl(detailOrder.pickup_photo_url)}
                        >
                          <Image
                            source={{ uri: detailOrder.pickup_photo_url }}
                            style={styles.proofPhotoImg}
                            resizeMode="cover"
                          />
                          <Text style={styles.proofPhotoLabel}>รับอาหารที่ร้าน</Text>
                        </TouchableOpacity>
                      ) : null}
                      {detailOrder.delivery_photo_url ? (
                        <TouchableOpacity
                          style={styles.proofPhotoItem}
                          activeOpacity={0.85}
                          onPress={() => setProofPreviewUrl(detailOrder.delivery_photo_url)}
                        >
                          <Image
                            source={{ uri: detailOrder.delivery_photo_url }}
                            style={styles.proofPhotoImg}
                            resizeMode="cover"
                          />
                          <Text style={styles.proofPhotoLabel}>ส่งถึงลูกค้า</Text>
                        </TouchableOpacity>
                      ) : null}
                      {detailOrder.return_shop_photo_url ? (
                        <TouchableOpacity
                          style={styles.proofPhotoItem}
                          activeOpacity={0.85}
                          onPress={() => setProofPreviewUrl(detailOrder.return_shop_photo_url)}
                        >
                          <Image
                            source={{ uri: detailOrder.return_shop_photo_url }}
                            style={styles.proofPhotoImg}
                            resizeMode="cover"
                          />
                          <Text style={styles.proofPhotoLabel}>คืนอาหารที่ร้าน</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                )}

                <TouchableOpacity
                  style={styles.reportOrderLink}
                  onPress={() => {
                    const targetOrder = detailOrder;
                    setSelectedReportOrder(targetOrder);
                    switchModalSafely(
                      () => setDetailOrderId(null),
                      () => setReportModalVisible(true)
                    );
                  }}
                >
                  <Text style={styles.reportOrderLinkText}>แจ้งปัญหาเกี่ยวกับคำสั่งซื้อนี้</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>

            {/* Sticky Bottom Action Bar (Screenshots 9 & 10) */}
            {(detailOrder.status === 'placed' ||
              ['merchant_confirmed', 'merchant_accepted', 'preparing'].includes(detailOrder.status) ||
              (detailOrder.status === 'rider_assigned' && !detailOrder.ready_at) ||
              (detailOrder.status === 'ready_for_pickup' && detailOrder.delivery_mode === 'pickup')) && (
              <View style={[styles.detailStickyBar, { paddingBottom: sheetBottomPad }]}>
                {detailOrder.status === 'placed' && (
                  <TouchableOpacity
                    style={[
                      styles.stickyCancelBtn,
                      (!canManageOrders || !can('can_cancel_orders')) && { opacity: 0.45 },
                    ]}
                    onPress={() => {
                      if (!canManageOrders) {
                        denyManageOrders();
                        return;
                      }
                      if (!can('can_cancel_orders')) {
                        showAlert(
                          'ไม่มีสิทธิ์ยกเลิกออเดอร์',
                          'เฉพาะเจ้าของร้านหรือผู้ที่ได้รับสิทธิ์เท่านั้นที่สามารถปฏิเสธ/ยกเลิกออเดอร์ได้'
                        );
                        return;
                      }
                      const targetOrder = detailOrder;
                      const targetId = detailOrder.id;
                      switchModalSafely(
                        () => setDetailOrderId(null),
                        () => openRejectModal(targetId, targetOrder)
                      );
                    }}
                    disabled={processingId === detailOrder.id}
                  >
                    <Text style={styles.stickyCancelText}>ยกเลิก</Text>
                  </TouchableOpacity>
                )}

                {detailOrder.status === 'placed' && (() => {
                  const isDetailScheduledNotYetDue =
                    Boolean(detailOrder.is_scheduled) &&
                    ((detailOrder.merchant_alert_at &&
                      new Date(detailOrder.merchant_alert_at).getTime() > nowTick) ||
                      !isScheduledOrderReadyForMerchantAlert(detailOrder, nowTick));
                  return (
                    <TouchableOpacity
                      style={[
                        styles.stickyPrimaryBtn,
                        isDetailScheduledNotYetDue && styles.stickyPrimaryBtnDisabled,
                        !canManageOrders && !isDetailScheduledNotYetDue && { opacity: 0.45 },
                      ]}
                      onPress={() => {
                        if (isDetailScheduledNotYetDue) return;
                        handleUpdateStatus(detailOrder.id, 'preparing');
                      }}
                      disabled={
                        processingId === detailOrder.id || isDetailScheduledNotYetDue
                      }
                    >
                      <Text
                        style={[
                          styles.stickyPrimaryText,
                          isDetailScheduledNotYetDue && styles.stickyPrimaryTextDisabled,
                        ]}
                      >
                        {isDetailScheduledNotYetDue
                          ? `⏳ เปิดให้กดรับเมื่อถึงเวลาเตรียม${
                              detailOrder.merchant_alert_at
                                ? ` (${formatClockHHMM(detailOrder.merchant_alert_at)} น.)`
                                : ''
                            }`
                          : 'รับออเดอร์ & เริ่มปรุง'}
                      </Text>
                    </TouchableOpacity>
                  );
                })()}

                {(['merchant_confirmed', 'merchant_accepted', 'preparing'].includes(
                  detailOrder.status
                ) ||
                  (detailOrder.status === 'rider_assigned' && !detailOrder.ready_at)) && (
                  <TouchableOpacity
                    style={[
                      styles.stickyPrimaryBtn,
                      !canManageOrders && { opacity: 0.45 },
                    ]}
                    onPress={() => handleUpdateStatus(detailOrder.id, 'ready_for_pickup')}
                    disabled={processingId === detailOrder.id}
                  >
                    <Text style={styles.stickyPrimaryText}>เตรียมเสร็จแล้ว</Text>
                  </TouchableOpacity>
                )}

                {detailOrder.status === 'ready_for_pickup' &&
                  detailOrder.delivery_mode === 'pickup' && (
                    <TouchableOpacity
                      style={[
                        styles.stickyPrimaryBtn,
                        !canManageOrders && { opacity: 0.45 },
                      ]}
                      onPress={() => handleUpdateStatus(detailOrder.id, 'delivered')}
                      disabled={processingId === detailOrder.id}
                    >
                      <Text style={styles.stickyPrimaryText}>🛍️ ส่งมอบให้ลูกค้าแล้ว</Text>
                    </TouchableOpacity>
                  )}
              </View>
            )}

            {/* In-Modal Proof Photo Zoom Overlay (avoids stacked iOS UIKit Modal deadlock) */}
            {proofPreviewUrl ? (
              <View style={[styles.proofPreviewBackdrop, StyleSheet.absoluteFill, { zIndex: 9999 }]}>
                <TouchableOpacity
                  style={styles.proofPreviewCloseBtn}
                  onPress={() => setProofPreviewUrl(null)}
                >
                  <Text style={styles.proofPreviewCloseText}>✕ ปิด</Text>
                </TouchableOpacity>
                <Image
                  source={{ uri: proofPreviewUrl }}
                  style={styles.proofPreviewFull}
                  resizeMode="contain"
                />
              </View>
            ) : null}
          </SafeAreaView>
        )}
      </Modal>

      {/* Full-screen Proof Photo Zoom Modal (when detailOrder modal is closed) */}
      <Modal
        visible={Boolean(proofPreviewUrl) && !detailOrder}
        transparent
        animationType="fade"
        onRequestClose={() => setProofPreviewUrl(null)}
      >
        <View style={styles.proofPreviewBackdrop}>
          <TouchableOpacity
            style={styles.proofPreviewCloseBtn}
            onPress={() => setProofPreviewUrl(null)}
          >
            <Text style={styles.proofPreviewCloseText}>✕ ปิด</Text>
          </TouchableOpacity>
          {proofPreviewUrl ? (
            <Image
              source={{ uri: proofPreviewUrl }}
              style={styles.proofPreviewFull}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>

      {/* Incoming New Order Alert Modal */}
      <Modal
        visible={
          Boolean(incomingOrder) &&
          !detailOrder &&
          !showRejectModal &&
          !reportModalVisible &&
          !receiptModalOrder &&
          !printerModalVisible &&
          !proofPreviewUrl
        }
        transparent
        animationType="fade"
        onRequestClose={() => setIncomingOrder(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.incomingCard}>
            <View style={styles.incomingBadge}>
              <Text style={styles.incomingBadgeText}>ออเดอร์ใหม่เข้า!</Text>
            </View>
            <Text style={styles.incomingOrderNo}>
              #{incomingOrder?.order_no || incomingOrder?.id}
            </Text>
            <Text style={styles.incomingAmount}>
              ยอดอาหาร ฿{Number(incomingOrder?.subtotal || 0).toFixed(2)}
            </Text>
            <View style={styles.incomingBtnRow}>
              <TouchableOpacity
                style={[
                  styles.stickyCancelBtn,
                  (!canManageOrders || !can('can_cancel_orders')) && { opacity: 0.45 },
                ]}
                onPress={() => {
                  if (!canManageOrders) {
                    denyManageOrders();
                    return;
                  }
                  if (!can('can_cancel_orders')) {
                    showAlert(
                      'ไม่มีสิทธิ์ยกเลิกออเดอร์',
                      'เฉพาะเจ้าของร้านหรือผู้ที่ได้รับสิทธิ์เท่านั้นที่สามารถปฏิเสธ/ยกเลิกออเดอร์ได้'
                    );
                    return;
                  }
                  const targetOrder = incomingOrder;
                  const id = incomingOrder?.id;
                  if (!id) {
                    setIncomingOrder(null);
                    return;
                  }
                  switchModalSafely(
                    () => setIncomingOrder(null),
                    () => openRejectModal(id, targetOrder)
                  );
                }}
              >
                <Text style={styles.stickyCancelText}>ปฏิเสธ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.stickyPrimaryBtn,
                  (processingId === incomingOrder?.id || !canManageOrders) && {
                    opacity: !canManageOrders ? 0.45 : 0.6,
                  },
                ]}
                disabled={processingId === incomingOrder?.id}
                onPress={async () => {
                  if (!canManageOrders) {
                    denyManageOrders();
                    return;
                  }
                  const id = incomingOrder?.id;
                  const fallbackOrder = incomingOrder;
                  setIncomingOrder(null);
                  if (id) await handleUpdateStatus(id, 'preparing', undefined, fallbackOrder);
                }}
              >
                <Text style={styles.stickyPrimaryText}>รับออเดอร์เลย</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Reject / Cancel Reason Modal */}
      <Modal
        visible={showRejectModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowRejectModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.rejectSheet, { paddingBottom: sheetBottomPad }]}>
            <Text style={styles.rejectTitle}>ระบุเหตุผลการยกเลิกคำสั่งซื้อ</Text>
            <Text style={styles.rejectSub}>
              หากเมนูมีการตั้งสต็อก ระบบจะคืนจำนวนสต็อกให้อัตโนมัติทันที
            </Text>
            {Boolean(rejectTargetOrder?.bundle_group_id) && (
              <View style={styles.bundleRejectNote}>
                <Text style={styles.bundleRejectNoteText}>
                  🛍️ ออเดอร์นี้อยู่ในชุดสั่งพ่วงหลายร้าน การปฏิเสธจะยกเลิกเฉพาะส่วนของร้านคุณ ส่วนร้านอื่นในชุดยังจัดส่งต่อตามปกติ
                </Text>
              </View>
            )}
            <View style={styles.reasonChipsWrap}>
              {REJECT_REASONS.map((r) => (
                <TouchableOpacity
                  key={r}
                  style={[styles.reasonChip, rejectReason === r && styles.reasonChipActive]}
                  onPress={() => setRejectReason(r)}
                >
                  <Text
                    style={[
                      styles.reasonChipText,
                      rejectReason === r && styles.reasonChipTextActive,
                    ]}
                  >
                    {r}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.rejectInput}
              placeholder="หรือพิมพ์เหตุผลเพิ่มเติม..."
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              value={rejectReason}
              onChangeText={setRejectReason}
            />
            <View style={styles.incomingBtnRow}>
              <TouchableOpacity
                style={styles.stickyCancelBtn}
                onPress={() => setShowRejectModal(false)}
              >
                <Text style={styles.stickyCancelText}>ย้อนกลับ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.stickyPrimaryBtn, { backgroundColor: MERCHANT_COLORS.red }]}
                onPress={confirmReject}
              >
                <Text style={[styles.stickyPrimaryText, { color: '#FFFFFF' }]}>ยืนยันการยกเลิก</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Preserved Modals */}
      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => {
          setReportModalVisible(false);
          setSelectedReportOrder(null);
        }}
        reporterRole="merchant"
        reporterId={merchantId}
        reporterName={shopDisplayName}
        reporterPhone={profile?.phone || ''}
        orderId={selectedReportOrder?.id ?? null}
        orderNo={selectedReportOrder?.order_no ?? null}
        merchantId={merchantId}
        merchantName={shopDisplayName}
        riderId={selectedReportOrder?.rider_id ?? null}
        riderName={selectedReportOrder?.rider_name ?? null}
        addressText={selectedReportOrder?.drop_address ?? null}
      />

      <MerchantReceiptModal
        visible={!!receiptModalOrder}
        onClose={() => setReceiptModalOrder(null)}
        order={
          receiptModalOrder
            ? { ...receiptModalOrder, shop_name: receiptModalOrder.shop_name || shopDisplayName }
            : null
        }
        merchantId={merchantId}
        shopName={shopDisplayName}
        onOpenPrinterSettings={() =>
          switchModalSafely(
            () => setReceiptModalOrder(null),
            () => setPrinterModalVisible(true)
          )
        }
      />

      <MerchantPrinterPosModal
        visible={printerModalVisible}
        onClose={() => setPrinterModalVisible(false)}
        merchantId={merchantId}
        shopName={shopDisplayName}
        onSaved={(nextCfg) => {
          setPrinterCfg(nextCfg);
          refreshPrinterLiveStatus(nextCfg);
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
  },
  topHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  hoursPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: MERCHANT_RADIUS.pill,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  hoursDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  hoursPillText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  topHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: MERCHANT_RADIUS.pill,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
    borderRadius: MERCHANT_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
  },
  searchClear: {
    fontSize: 14,
    color: MERCHANT_COLORS.textMuted,
    paddingHorizontal: 6,
  },
  tabsBar: {
    flexDirection: 'row',
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    position: 'relative',
  },
  tabLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  tabLabel: {
    fontSize: 14,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('700'),
  },
  tabLabelActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  tabCountBadge: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  tabCountBadgeActive: {
    backgroundColor: MERCHANT_COLORS.gold,
  },
  tabCountText: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('800'),
  },
  tabCountTextActive: {
    color: MERCHANT_COLORS.navy,
  },
  tabUnderline: {
    position: 'absolute',
    bottom: 0,
    left: '16%',
    right: '16%',
    height: 3,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    backgroundColor: MERCHANT_COLORS.goldDeep,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 32,
    gap: 10,
  },
  orderCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 16,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    ...MERCHANT_SHADOW,
  },
  orderCardNew: {
    borderColor: MERCHANT_COLORS.goldDeep,
    borderWidth: 1.5,
  },
  orderCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  orderNoText: {
    fontSize: 20,
    color: MERCHANT_COLORS.textPrimary,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('900'),
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  statusPillText: {
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  orderTimeSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSubtle,
    marginTop: 4,
    ...makeFontStyle('500'),
  },
  orderCustomerLine: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    marginTop: 10,
    ...makeFontStyle('700'),
  },
  orderItemsPreview: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 3,
  },
  orderCardBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  orderNetText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  quickAcceptBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  quickAcceptText: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  quickReadyBtn: {
    backgroundColor: MERCHANT_COLORS.navy,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  quickReadyText: {
    fontSize: 13,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  quickPickupHandoverBtn: {
    backgroundColor: MERCHANT_COLORS.emerald,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  quickPickupHandoverText: {
    fontSize: 13,
    color: '#FFFFFF',
    ...makeFontStyle('800'),
  },
  scheduledWaitPill: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  scheduledWaitPillText: {
    fontSize: 11.5,
    color: '#3730A3',
    ...makeFontStyle('800'),
  },
  endOfListText: {
    textAlign: 'center',
    fontSize: 13,
    color: MERCHANT_COLORS.textSubtle,
    paddingVertical: 14,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 64,
    paddingHorizontal: 24,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: MERCHANT_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  emptyTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  emptySub: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  // Full Detail Modal
  detailSafe: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  detailTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  detailBackBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailBackArrow: {
    fontSize: 22,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  detailTopTitle: {
    fontSize: 17,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  detailPrintBtn: {
    width: 38,
    height: 38,
    borderRadius: MERCHANT_RADIUS.pill,
    backgroundColor: MERCHANT_COLORS.goldTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailPrintIcon: {
    fontSize: 18,
  },
  detailScroll: {
    flex: 1,
  },
  detailScrollContent: {
    padding: 12,
    paddingBottom: 28,
    gap: 10,
  },
  detailCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 16,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  detailOrderNo: {
    fontSize: 22,
    color: MERCHANT_COLORS.textPrimary,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('900'),
  },
  detailStatusRight: {
    fontSize: 14,
    ...makeFontStyle('700'),
  },
  detailTimestamp: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSubtle,
    marginTop: 4,
  },
  countdownBox: {
    marginTop: 14,
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldBorder,
    borderRadius: MERCHANT_RADIUS.sm,
    padding: 12,
  },
  countdownMain: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  countdownSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 3,
  },
  prepCardBadge: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  prepCardBadgeGreen: {
    backgroundColor: MERCHANT_COLORS.emeraldBg,
    borderColor: MERCHANT_COLORS.emeraldBorder,
  },
  prepCardBadgeAmber: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderColor: MERCHANT_COLORS.goldBorder,
  },
  prepCardBadgeRed: {
    backgroundColor: MERCHANT_COLORS.redBg,
    borderColor: '#FCA5A5',
  },
  prepCardBadgeText: {
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  personAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personName: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  personSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  circleActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailDivider: {
    height: 1,
    backgroundColor: MERCHANT_COLORS.divider,
    marginVertical: 14,
  },
  receiptItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  receiptItemName: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  receiptOptionText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginLeft: 14,
    marginTop: 2,
  },
  receiptNoteText: {
    fontSize: 12,
    color: MERCHANT_COLORS.amber,
    marginLeft: 14,
    marginTop: 2,
  },
  receiptItemPrice: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  summaryLabel: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSecondary,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  summaryValue: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    flexShrink: 0,
    ...makeFontStyle('700'),
  },
  summaryDeduction: {
    fontSize: 13,
    color: MERCHANT_COLORS.red,
    flexShrink: 0,
    ...makeFontStyle('700'),
  },
  summaryNetLabel: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('800'),
  },
  summaryNetValue: {
    fontSize: 17,
    color: MERCHANT_COLORS.goldDark,
    flexShrink: 0,
    ...makeFontStyle('900'),
  },
  otherInfoHeader: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  infoMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
  },
  infoMetaLabel: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  infoMetaValue: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  copyBtnText: {
    fontSize: 12,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  reportOrderLink: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
    alignItems: 'center',
  },
  reportOrderLinkText: {
    fontSize: 13,
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('700'),
  },
  detailStickyBar: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 28 : 14,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  stickyCancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.borderStrong,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
    backgroundColor: MERCHANT_COLORS.surface,
  },
  stickyCancelText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  stickyPrimaryBtn: {
    flex: 1.3,
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
  },
  stickyPrimaryText: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  stickyPrimaryBtnDisabled: {
    backgroundColor: '#E2E8F0',
  },
  stickyPrimaryTextDisabled: {
    color: '#475569',
    fontSize: 12.5,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  incomingCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    padding: 22,
    alignItems: 'center',
  },
  incomingBadge: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  incomingBadgeText: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  incomingOrderNo: {
    fontSize: 28,
    color: MERCHANT_COLORS.textPrimary,
    marginTop: 12,
    ...makeFontStyle('900'),
  },
  incomingAmount: {
    fontSize: 16,
    color: MERCHANT_COLORS.emerald,
    marginTop: 4,
    marginBottom: 18,
    ...makeFontStyle('800'),
  },
  incomingBtnRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  rejectSheet: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    padding: 20,
  },
  rejectTitle: {
    fontSize: 17,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  rejectSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 4,
    marginBottom: 14,
  },
  reasonChipsWrap: {
    gap: 8,
    marginBottom: 12,
  },
  reasonChip: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
  },
  reasonChipActive: {
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldSoft,
  },
  reasonChipText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  reasonChipTextActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  rejectInput: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 16,
  },
  bundlePill: {
    alignSelf: 'flex-start',
    marginTop: 6,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  bundlePillText: {
    fontSize: 11,
    color: '#9A3412',
    ...makeFontStyle('800'),
  },
  bundleRejectNote: {
    marginBottom: 12,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  bundleRejectNoteText: {
    fontSize: 12,
    color: '#9A3412',
    lineHeight: 17,
    ...makeFontStyle('700'),
  },
  scheduledTagBox: {
    marginTop: 8,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignSelf: 'flex-start',
  },
  scheduledTagText: {
    fontSize: 11.5,
    color: '#3730A3',
    ...makeFontStyle('700'),
  },
  riderWaitingBadge: {
    marginTop: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignSelf: 'flex-start',
  },
  riderWaitingBadgeText: {
    fontSize: 11.5,
    color: '#065F46',
    ...makeFontStyle('800'),
  },
  proofPhotosSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  proofPhotosTitle: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 8,
    ...makeFontStyle('800'),
  },
  proofPhotosRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  proofPhotoItem: {
    width: 96,
    alignItems: 'center',
  },
  proofPhotoImg: {
    width: 96,
    height: 96,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
  },
  proofPhotoLabel: {
    fontSize: 11,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 4,
    textAlign: 'center',
    ...makeFontStyle('700'),
  },
  proofPreviewBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.92)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  proofPreviewCloseBtn: {
    position: 'absolute',
    top: 48,
    right: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    zIndex: 10,
  },
  proofPreviewCloseText: {
    color: '#FFFFFF',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  proofPreviewFull: {
    width: '100%',
    height: '78%',
  },
});
