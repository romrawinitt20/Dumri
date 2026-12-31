import React, { useEffect, useState, useRef, useMemo } from 'react';
import {
  AppState,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  ActivityIndicator,
  Linking,
  RefreshControl,
  Image,
  Modal,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { ClaimsAccountingService } from '../../src/services/claimsAccountingService';
import {
  DemoStore,
  DemoOrder,
} from '../../src/services/demoStore';
import { computeRiderWorkloadSlots } from '../../src/utils/riderWorkload';
import { LaundryService, type LaundryOrder } from '../../src/services/laundryService';
import { FleetService, DispatchMessage, FleetRider } from '../../src/services/fleetService';
import {
  OrderChatService,
  resolveCanonicalBundleRiderChatOrderId,
} from '../../src/services/orderChatService';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import {
  launchGoogleMapsGpsNavigation,
  parseValidCoord,
  resolveVerifiedNavCoords,
} from '../../src/utils/navigationHelper';
import { LiveCameraModal } from '../../src/components/LiveCameraModal';
import { showQuickToast } from '../../src/components/QuickToastHost';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { appPermissionsService } from '../../src/services/appPermissionsService';
import { useRiderLocation } from '../../src/utils/riderLocation';
import { useRiderLiveNavigationGps } from '../../src/utils/riderNavigationGps';
import { resolveRiderJobPhase } from '../../src/utils/gpsTrackingPolicy';
import { CustomerNotificationService } from '../../src/services/customerNotificationService';
import {
  verifyStrictGpsProximity,
} from '../../src/services/platformSecurityGuard';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { PartnerHelpGuideModal } from '../../src/components/PartnerHelpGuideModal';
import { switchModalSafely } from '../../src/utils/modalTransition';
import { TabIcon } from '../../src/components/TabIcon';
import type { OrderStatus } from '../../src/types/database.types';
import { calculateDeliveryFee } from '../../src/utils/pricing';
import { RiderUrgentCountdownRing } from '../../src/components/DumriNumberMotions';
import { showAlert } from '../../src/utils/alert';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';

function toCoord(val: unknown): number | null {
  return parseValidCoord(val);
}

function classifyRiderServiceType(order: any): 'food' | 'ride' | 'parcel' {
  const svc = String(order?.service_type || order?.order_type || '').toLowerCase();
  if (svc === 'parcel' || svc === 'express' || Boolean(order?.shop_name && String(order.shop_name).includes('ส่งพัสดุ'))) {
    return 'parcel';
  }
  if (svc === 'ride' || Boolean(order?.shop_name && String(order.shop_name).includes('บริการเรียกรถ'))) {
    return 'ride';
  }
  return 'food';
}

function resolveOrderItemsWithFallback(order: any): Array<{
  id: number;
  item_name: string;
  quantity: number;
  note?: string;
}> {
  if (Array.isArray(order?.order_items) && order.order_items.length > 0) {
    return order.order_items;
  }
  if (Array.isArray(order?.shopping_items) && order.shopping_items.length > 0) {
    return order.shopping_items.map((si: any, idx: number) => ({
      id: idx + 1,
      item_name: String(si?.name || si?.item_name || 'รายการสินค้า'),
      quantity: Math.max(1, Number(si?.quantity ?? si?.qty ?? 1) || 1),
      note: si?.note || '',
    }));
  }
  return [];
}

function isUnattendedDropoffOrder(order: any): boolean {
  const text = `${order?.drop_detail || ''} ${order?.note || ''}`.toLowerCase();
  return /ฝากวาง|วางไว้|แขวนไว้|ส่งรูปแชท|ใต้ตึก|ล็อบบี้|โต๊ะวาง|ป้อม|หน้าห้อง|leave at/.test(text);
}

function calculateOrderFallbackFee(order: any): number {
  const dist = Number(order?.distance_km) || 1.0;
  const serviceType = classifyRiderServiceType(order);
  const vehicleType: 'bike' | 'car' = order?.vehicle_type === 'car' ? 'car' : 'bike';
  return calculateDeliveryFee(dist, vehicleType, 0, serviceType);
}

type RiderActiveJobSnapshot = {
  activeOrders: any[];
  laundryActiveLegs: Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>;
  selectedOrderId: number | null;
  activeOrder: any;
};

const riderActiveJobCache = new Map<number, RiderActiveJobSnapshot>();
registerScreenCacheClearer('riderActiveJobCache', () => {
  riderActiveJobCache.clear();
});

export default function RiderActiveJobScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string; view?: string; acceptedAt?: string }>();
  const { profile } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(16);
  const riderId = Number(profile?.id || 0);
  const initialActiveSnap = riderId > 0 ? riderActiveJobCache.get(riderId) : undefined;
  const scrollRef = useRef<any>(null);
  const [mapY, setMapY] = useState(0);
  const [actionCardY, setActionCardY] = useState(0);
  const [navTarget, setNavTarget] = useState<'shop' | 'customer'>('shop');
  
  // Multi-job queue states
  const [activeOrders, setActiveOrders] = useState<any[]>(initialActiveSnap?.activeOrders ?? []);
  const activeOrdersCountRef = useRef(0);
  activeOrdersCountRef.current = activeOrders.length;
  const [laundryActiveLegs, setLaundryActiveLegs] = useState<
    Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>
  >(initialActiveSnap?.laundryActiveLegs ?? []);
  const laundryLegsCountRef = useRef(0);
  laundryLegsCountRef.current = laundryActiveLegs.length;
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(
    initialActiveSnap?.selectedOrderId ?? null
  );
  const selectedOrderIdRef = useRef<number | null>(selectedOrderId);
  selectedOrderIdRef.current = selectedOrderId;
  const [activeOrder, setActiveOrder] = useState<any>(initialActiveSnap?.activeOrder ?? null);
  const canonicalBundleCustomerChatOrderId = useMemo(() => {
    const fallbackId = Number(activeOrder?.id || 0);
    if (!fallbackId) return 0;
    if (!activeOrder?.bundle_group_id) return fallbackId;
    const siblings = activeOrders.filter(
      (o) => o.bundle_group_id === activeOrder.bundle_group_id
    );
    if (siblings.length < 2) return fallbackId;
    return resolveCanonicalBundleRiderChatOrderId(fallbackId, siblings);
  }, [activeOrder?.id, activeOrder?.bundle_group_id, activeOrders]);
  const [viewMode, setViewMode] = useState<'queue' | 'detail'>(() => {
    if (params.orderId || params.view === 'detail' || params.acceptedAt) return 'detail';
    if ((initialActiveSnap?.activeOrders?.length ?? 0) > 1) return 'queue';
    return 'detail';
  });
  const [userToggledView, setUserToggledView] = useState(false);
  const userToggledViewRef = useRef(false);

  const [loading, setLoading] = useState(!initialActiveSnap);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [adminMessage, setAdminMessage] = useState<DispatchMessage | null>(null);
  const [pickupPhotoUri, setPickupPhotoUri] = useState<string | null>(null);
  const [deliveryPhotoUri, setDeliveryPhotoUri] = useState<string | null>(null);
  const [returnShopPhotoUri, setReturnShopPhotoUri] = useState<string | null>(null);
  const [sendPhotoToCustomerChat, setSendPhotoToCustomerChat] = useState<boolean>(false);
  const [dropoffChatCaption, setDropoffChatCaption] = useState<string>(
    'วางอาหารไว้ ณ จุดนัดรับเรียบร้อยครับ'
  );
  const [sendingDropoffChat, setSendingDropoffChat] = useState<boolean>(false);
  const [customerChatDropoffNote, setCustomerChatDropoffNote] = useState<string | null>(null);
  const [chatSyncedProofFlag, setChatSyncedProofFlag] = useState<boolean>(false);
  const sentDropoffPhotoOrderIdsRef = useRef<Set<number>>(new Set());
  const pickupPhotoBase64Ref = useRef<string | null>(null);
  const deliveryPhotoBase64Ref = useRef<string | null>(null);
  const returnShopPhotoBase64Ref = useRef<string | null>(null);
  const [cameraModalVisible, setCameraModalVisible] = useState<boolean>(false);
  const [cameraModalTarget, setCameraModalTarget] = useState<'pickup' | 'delivery' | 'return_shop'>('pickup');
  const [isNavigating, setIsNavigating] = useState(false);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [helpGuideVisible, setHelpGuideVisible] = useState(false);

  // Rule #26: Customer No-Show / Cannot Contact at Drop-off (3 Calls + 10-Minute GPS Wait + Return to Shop GPS & Photo)
  // Keyed by `bundle_${bundle_group_id}` for multi-shop bundles (or `String(order.id)` for single orders)
  // so returning Stop 1 keeps verified 3/3 call count & 10:00 wait timer unlocked for Stop 2 & Stop 3.
  const [customerCallCount, setCustomerCallCount] = useState<number>(0);
  const [dropWaitSeconds, setDropWaitSeconds] = useState<number>(0);
  const [isWaitingAtDropoff, setIsWaitingAtDropoff] = useState<boolean>(false);
  const noShowStateMapRef = useRef<
    Map<
      string,
      {
        callCount: number;
        accumulatedWaitSec: number;
        waitStartedAtMs: number | null;
        returnShopPhotoUri: string | null;
      }
    >
  >(new Map());

  const resolveNoShowKey = (
    targetOrderOrId: any,
    ordersList: any[] = activeOrders
  ): string | null => {
    if (!targetOrderOrId) return null;
    if (typeof targetOrderOrId === 'object') {
      const bGrp = String(targetOrderOrId.bundle_group_id || '').trim();
      if (bGrp) return `bundle_${bGrp}`;
      const oid = Number(targetOrderOrId.id || 0);
      return Number.isFinite(oid) && oid > 0 ? String(oid) : null;
    }
    const oid = Number(targetOrderOrId || 0);
    if (!Number.isFinite(oid) || oid <= 0) return null;
    const matched =
      ordersList.find((ao) => Number(ao?.id) === oid) ||
      (Number(activeOrder?.id) === oid ? activeOrder : null);
    const bGrp = String(matched?.bundle_group_id || '').trim();
    return bGrp ? `bundle_${bGrp}` : String(oid);
  };

  const upsertNoShowOrderState = (
    targetOrderOrId: any,
    updater: (prev: {
      callCount: number;
      accumulatedWaitSec: number;
      waitStartedAtMs: number | null;
      returnShopPhotoUri: string | null;
    }) => {
      callCount: number;
      accumulatedWaitSec: number;
      waitStartedAtMs: number | null;
      returnShopPhotoUri: string | null;
    }
  ) => {
    const key = resolveNoShowKey(targetOrderOrId);
    if (!key) return null;
    const prev = noShowStateMapRef.current.get(key) || {
      callCount: 0,
      accumulatedWaitSec: 0,
      waitStartedAtMs: null,
      returnShopPhotoUri: null,
    };
    const next = updater(prev);
    noShowStateMapRef.current.set(key, next);
    AsyncStorage.setItem(`dumri_rider_noshow_state_${key}`, JSON.stringify(next)).catch(() => {});
    return next;
  };

  const clearNoShowOrderState = (
    targetOrderOrId: any,
    opts?: { forceClearBundle?: boolean }
  ) => {
    const key = resolveNoShowKey(targetOrderOrId);
    if (!key) return;
    if (key.startsWith('bundle_') && !opts?.forceClearBundle) {
      const targetOid =
        typeof targetOrderOrId === 'object'
          ? Number(targetOrderOrId?.id || 0)
          : Number(targetOrderOrId || 0);
      const bGrp = key.slice('bundle_'.length);
      const hasRemainingActiveSibling = activeOrders.some(
        (sib) =>
          String(sib?.bundle_group_id || '').trim() === bGrp &&
          Number(sib?.id || 0) !== targetOid &&
          !['delivered', 'cancelled', 'merchant_rejected'].includes(
            String(sib?.status || '').toLowerCase()
          )
      );
      if (hasRemainingActiveSibling) {
        // Keep shared 3/3 call count & 10:00 wait timer for Stop 2 / Stop 3; reset only shop return photo
        const prev = noShowStateMapRef.current.get(key);
        if (prev) {
          const preserved = { ...prev, returnShopPhotoUri: null };
          noShowStateMapRef.current.set(key, preserved);
          AsyncStorage.setItem(
            `dumri_rider_noshow_state_${key}`,
            JSON.stringify(preserved)
          ).catch(() => {});
        }
        return;
      }
    }
    noShowStateMapRef.current.delete(key);
    AsyncStorage.removeItem(`dumri_rider_noshow_state_${key}`).catch(() => {});
  };

  // Rule #26: Rider Cancel Job with Mandatory Reason & Auto-Reassign
  const [showRiderCancelModal, setShowRiderCancelModal] = useState<boolean>(false);
  const [riderCancelReason, setRiderCancelReason] = useState<string>('');
  const [cancellingJob, setCancellingJob] = useState<boolean>(false);

  useEffect(() => {
    setSendPhotoToCustomerChat(isUnattendedDropoffOrder(activeOrder));
    setCustomerChatDropoffNote(null);
    setChatSyncedProofFlag(false);
  }, [activeOrder?.id, activeOrder?.drop_detail, activeOrder?.note]);

  // v7.67: Live two-way sync with customer_rider chat during delivery:
  // 1. Auto-detect customer drop-off confirmation message in chat -> auto-enable photo-to-chat toggle
  // 2. Auto-attach rider live photo already sent in chat AFTER picked_up_at
  useEffect(() => {
    const oid = canonicalBundleCustomerChatOrderId || Number(activeOrder?.id || 0);
    const st = String(activeOrder?.status || '');
    const svc = classifyRiderServiceType(activeOrder);
    if (!oid || (st !== 'picked_up' && st !== 'delivering') || svc === 'ride') {
      return;
    }
    const pickedMs = activeOrder?.picked_up_at
      ? new Date(activeOrder.picked_up_at).getTime()
      : 0;
    const dropoffRegex =
      /ฝากวาง|วางไว้|วางเลย|แขวนไว้|แขวนเลย|หน้าบ้าน|หน้าห้อง|ใต้ตึก|ล็อบบี้|โต๊ะ|รั้ว|ป้อม|เก้าอี้|ตะกร้า|ไม่ต้องลง|ไม่ได้ลง|leave at/i;

    const inspectMessages = (msgs: any[]) => {
      if (!Array.isArray(msgs) || msgs.length === 0) return;
      const latestConfirm = [...msgs]
        .reverse()
        .find((m) => m?.sender === 'customer' && dropoffRegex.test(String(m?.text || '')));
      if (latestConfirm && latestConfirm.text) {
        setCustomerChatDropoffNote(String(latestConfirm.text).trim());
        setSendPhotoToCustomerChat(true);
      }

      const latestDropoffPhoto = [...msgs].reverse().find((m) => {
        if (m?.sender !== 'rider') return false;
        const url = String(m?.image_url || '');
        if (!/^https?:\/\//i.test(url)) return false;
        if (String(m?.text || '').startsWith('📸 รูปสินค้าจริงคู่กับป้าย QR')) return false;
        if (!pickedMs) return true;
        const msgMs = new Date(m?.created_at || 0).getTime();
        return !Number.isFinite(msgMs) || msgMs >= pickedMs - 5000;
      });
      if (latestDropoffPhoto?.image_url) {
        sentDropoffPhotoOrderIdsRef.current.add(oid);
        setSendPhotoToCustomerChat(true);
        setDeliveryPhotoUri((prev) => prev || String(latestDropoffPhoto.image_url));
        setChatSyncedProofFlag(true);
      }
    };

    let alive = true;
    OrderChatService.getMessages(oid, { channel: 'customer_rider' })
      .then((msgs) => {
        if (alive) inspectMessages(msgs);
      })
      .catch(() => {});

    const unsub = OrderChatService.subscribe(
      oid,
      (msgs) => {
        if (alive) inspectMessages(msgs);
      },
      'customer_rider'
    );
    return () => {
      alive = false;
      unsub();
    };
  }, [canonicalBundleCustomerChatOrderId, activeOrder?.id, activeOrder?.status, activeOrder?.picked_up_at, activeOrder?.service_type, activeOrder?.order_type]);

  const handleSendDropoffPhotoToChatNow = async () => {
    if (!activeOrder || !deliveryPhotoUri || sendingDropoffChat) return;
    const riderUserId = Number(profile?.id || 0);
    const chatOrderId = canonicalBundleCustomerChatOrderId || Number(activeOrder.id);
    if (!riderUserId) {
      showAlert('กรุณาเข้าสู่ระบบ', 'ไม่พบข้อมูลบัญชีไรเดอร์ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
      return;
    }
    try {
      setSendingDropoffChat(true);
      let persistedUrl = deliveryPhotoUri;
      if (!/^https?:\/\//i.test(deliveryPhotoUri)) {
        const up = await StorageUploadService.uploadDeliveryProof(
          riderUserId,
          Number(activeOrder.id),
          'delivery',
          deliveryPhotoUri,
          deliveryPhotoBase64Ref.current
        );
        persistedUrl = up.url;
        setDeliveryPhotoUri(up.url);
      }
      await OrderChatService.sendMessage(
        chatOrderId,
        dropoffChatCaption.trim() || 'วางอาหารไว้ ณ จุดนัดรับเรียบร้อยครับ',
        'rider',
        profile?.full_name || 'ไรเดอร์ DUMRI',
        {
          imageUrl: persistedUrl,
          senderUserId: riderUserId,
          channel: 'customer_rider',
          targetRole: 'customer',
        }
      );
      sentDropoffPhotoOrderIdsRef.current.add(chatOrderId);
      setSendPhotoToCustomerChat(true);
      showQuickToast('ส่งรูปจุดวางของเข้าแชทลูกค้าแล้ว ✓', 'success', 2400);
    } catch (err: any) {
      showAlert('ส่งรูปเข้าแชทไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSendingDropoffChat(false);
    }
  };

  useEffect(() => {
    const oid = Number(activeOrder?.id || 0);
    const noShowKey = resolveNoShowKey(activeOrder);
    if (!noShowKey) {
      setCustomerCallCount(0);
      setDropWaitSeconds(0);
      setIsWaitingAtDropoff(false);
      setReturnShopPhotoUri(null);
      returnShopPhotoBase64Ref.current = null;
      return;
    }

    let cancelled = false;
    const applyHydratedState = (entry: {
      callCount: number;
      accumulatedWaitSec: number;
      waitStartedAtMs: number | null;
      returnShopPhotoUri: string | null;
    }) => {
      if (cancelled) return;
      const elapsedSec = entry.waitStartedAtMs
        ? Math.max(0, Math.floor((Date.now() - entry.waitStartedAtMs) / 1000))
        : 0;
      setCustomerCallCount(entry.callCount);
      setDropWaitSeconds(entry.accumulatedWaitSec + elapsedSec);
      setIsWaitingAtDropoff(entry.waitStartedAtMs !== null);
      setReturnShopPhotoUri(entry.returnShopPhotoUri || null);
      if (!entry.returnShopPhotoUri) {
        returnShopPhotoBase64Ref.current = null;
      }
    };

    const inMem = noShowStateMapRef.current.get(noShowKey);
    if (inMem) {
      applyHydratedState(inMem);
    } else {
      setCustomerCallCount(0);
      setDropWaitSeconds(0);
      setIsWaitingAtDropoff(false);
      setReturnShopPhotoUri(null);
      returnShopPhotoBase64Ref.current = null;
      AsyncStorage.getItem(`dumri_rider_noshow_state_${noShowKey}`)
        .then((raw) => {
          if (!raw || cancelled) return;
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            const hydrated = {
              callCount: Math.max(0, Number(parsed.callCount || 0)),
              accumulatedWaitSec: Math.max(0, Number(parsed.accumulatedWaitSec || 0)),
              waitStartedAtMs:
                typeof parsed.waitStartedAtMs === 'number' && Number.isFinite(parsed.waitStartedAtMs)
                  ? parsed.waitStartedAtMs
                  : null,
              returnShopPhotoUri:
                typeof parsed.returnShopPhotoUri === 'string' ? parsed.returnShopPhotoUri : null,
            };
            noShowStateMapRef.current.set(noShowKey, hydrated);
            applyHydratedState(hydrated);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [activeOrder?.id, activeOrder?.bundle_group_id]);

  useEffect(() => {
    const noShowKey = resolveNoShowKey(activeOrder);
    if (!isWaitingAtDropoff || !noShowKey) return;
    const waitTimer = setInterval(() => {
      const entry = noShowStateMapRef.current.get(noShowKey);
      if (entry && entry.waitStartedAtMs) {
        const elapsed = Math.max(0, Math.floor((Date.now() - entry.waitStartedAtMs) / 1000));
        setDropWaitSeconds(entry.accumulatedWaitSec + elapsed);
      } else {
        setDropWaitSeconds((prev) => prev + 1);
      }
    }, 1000);
    return () => clearInterval(waitTimer);
  }, [isWaitingAtDropoff, activeOrder?.id, activeOrder?.bundle_group_id]);

  // Server-side SLA monitoring runs authoritatively every 2 min via pg_cron (`dumri-rider-sla-reassign-2m` -> `fn_auto_reassign_stale_rider_orders`)

  // Request camera and media permissions when loading rider active job screen
  useEffect(() => {
    appPermissionsService.requestAllPermissions().catch((e) => {
      console.warn('Rider camera and file permissions startup request:', e);
    });
  }, []);

  // Auto-track rider location dynamically: 10m en-route to pickup / 2m delivering (stopped 100% when 0 active jobs)
  const activeJobPhase = useMemo(() => resolveRiderJobPhase(activeOrders), [activeOrders]);
  const {
    coords: riderCoords,
    locationName: riderLocationName,
    speedKmh: riderSpeedKmh,
    heading: riderHeading,
    hasLiveGpsFix,
    isMockLocation,
    isGpsSuspicious,
    gpsSuspicionReason,
    detecting: isGpsDetecting,
    refreshLocation: refreshRiderGps,
  } = useRiderLocation(activeOrders.length > 0, activeJobPhase);

  // Foreground-only 1-second High-Accuracy GPS stream + Broadcast & RLS-safe checkpoints for ALL active orders
  const activeOrderIds = useMemo(
    () =>
      activeOrders
        .map((o) => Number(o.id))
        .filter((id) => Number.isInteger(id) && id > 0),
    [activeOrders]
  );
  const liveNavGps = useRiderLiveNavigationGps({
    enabled: activeOrders.length > 0,
    orderId: activeOrder?.id ? Number(activeOrder.id) : null,
    orderIds: activeOrderIds,
    riderId,
  });
  const effectiveRiderCoords = liveNavGps.coords || riderCoords;
  const effectiveSpeedKmh = liveNavGps.speedKmh ?? riderSpeedKmh;
  const effectiveHeading = liveNavGps.heading ?? riderHeading;
  const hasFreshLiveNavFix =
    liveNavGps.hasLiveFix &&
    (liveNavGps.lastFixAt == null || Date.now() - liveNavGps.lastFixAt <= 60_000);
  const effectiveHasLiveGps = hasFreshLiveNavFix || hasLiveGpsFix;
  const effectiveIsMock = liveNavGps.isMockLocation || isMockLocation;

  const skipInitialFocusKeyRef = useRef<string | null>(null);
  const lastConsumedParamKeyRef = useRef('');

  useEffect(() => {
    const paramKey = `${params.orderId || ''}_${params.acceptedAt || ''}`;
    const hasFreshParam =
      Boolean(params.orderId || params.acceptedAt) &&
      lastConsumedParamKeyRef.current !== paramKey;
    if (hasFreshParam && riderId > 0) {
      lastConsumedParamKeyRef.current = paramKey;
    }
    const requestedOrderId =
      hasFreshParam && params.orderId ? Number(params.orderId) : undefined;
    const forceDetail =
      hasFreshParam &&
      (params.view === 'detail' || Boolean(params.acceptedAt) || Boolean(params.orderId));
    skipInitialFocusKeyRef.current = `${riderId}|${paramKey}`;
    loadActiveJobs(false, { requestedOrderId, forceDetail });
  }, [riderId, params.orderId, params.view, params.acceptedAt]);

  useFocusEffect(
    React.useCallback(() => {
      const paramKey = `${params.orderId || ''}_${params.acceptedAt || ''}`;
      const focusKey = `${riderId}|${paramKey}`;
      if (skipInitialFocusKeyRef.current === focusKey) {
        skipInitialFocusKeyRef.current = null;
        return;
      }
      const hasFreshParam =
        Boolean(params.orderId || params.acceptedAt) &&
        lastConsumedParamKeyRef.current !== paramKey;
      if (hasFreshParam && riderId > 0) {
        lastConsumedParamKeyRef.current = paramKey;
      }
      const requestedOrderId =
        hasFreshParam && params.orderId ? Number(params.orderId) : undefined;
      const forceDetail =
        hasFreshParam &&
        (params.view === 'detail' || Boolean(params.acceptedAt) || Boolean(params.orderId));
      loadActiveJobs(Boolean(forceDetail ? false : activeOrders.length > 0), {
        requestedOrderId,
        forceDetail,
      });
    }, [riderId, params.orderId, params.view, params.acceptedAt])
  );

  useEffect(() => {
    if (!riderId) return;
    FleetService.getDispatchMessages(riderId).then((msgs) => {
      if (msgs.length > 0 && !msgs[0].read) {
        setAdminMessage(msgs[0]);
      }
    });

    const unsubscribe = FleetService.subscribeToMessages((msg) => {
      if (Number(msg.rider_id) === riderId || !msg.rider_id) {
        setAdminMessage(msg);
      }
    });
    return () => unsubscribe();
  }, [riderId]);

  useOrderRealtime({
    riderId: riderId || undefined,
    onUpdate: () => {
      loadActiveJobsRef.current();
    },
    onInsert: () => {
      loadActiveJobsRef.current();
    },
  });

  useEffect(() => {
    if (!riderId) return;
    const unsubLaundry = LaundryService.subscribeLaundryOrders(
      () => {
        loadActiveJobsRef.current();
      },
      { riderId, debounceMs: 300 }
    );
    return () => unsubLaundry();
  }, [riderId]);

  const loadActiveJobsRef = useRef<() => void>(() => {});
  loadActiveJobsRef.current = () => {
    void loadActiveJobs(true);
  };
  const isMutatingOrderRef = useRef(false);

  // Gentle fallback heartbeat every 20 seconds (Instant real-time is driven by useOrderRealtime)
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      if (activeOrdersCountRef.current === 0 && laundryLegsCountRef.current === 0) return;
      loadActiveJobsRef.current();
    }, 20000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (activeOrder) {
      if (activeOrder.status === 'rider_assigned') {
        setNavTarget('shop');
      } else if (activeOrder.status === 'picked_up' || activeOrder.status === 'delivering') {
        setNavTarget('customer');
      }
    }
  }, [activeOrder?.status]);

  const autoApproachingSentRef = useRef<Record<number, boolean>>({});

  // Compute live distance between rider GPS and customer drop-off location (real coords only)
  const distanceToCustomerKm = useMemo(() => {
    if (!activeOrder || !effectiveRiderCoords?.lat || !effectiveRiderCoords?.lng) return null;
    const dropLat = toCoord(activeOrder.drop_lat ?? activeOrder.customer_lat);
    const dropLng = toCoord(activeOrder.drop_lng ?? activeOrder.customer_lng);
    if (dropLat === null || dropLng === null) return null;
    const R = 6371;
    const dLat = ((dropLat - effectiveRiderCoords.lat) * Math.PI) / 180;
    const dLon = ((dropLng - effectiveRiderCoords.lng) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((effectiveRiderCoords.lat * Math.PI) / 180) *
        Math.cos((dropLat * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 100) / 100;
  }, [activeOrder, effectiveRiderCoords]);

  // Compute live distance between rider GPS and shop location (real coords only)
  const distanceToShopKm = useMemo(() => {
    if (!activeOrder || !effectiveRiderCoords?.lat || !effectiveRiderCoords?.lng) return null;
    const shopLat = toCoord(activeOrder.pickup_lat ?? activeOrder.merchant_profiles?.lat);
    const shopLng = toCoord(activeOrder.pickup_lng ?? activeOrder.merchant_profiles?.lng);
    if (shopLat === null || shopLng === null) return null;
    const R = 6371;
    const dLat = ((shopLat - effectiveRiderCoords.lat) * Math.PI) / 180;
    const dLon = ((shopLng - effectiveRiderCoords.lng) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((effectiveRiderCoords.lat * Math.PI) / 180) *
        Math.cos((shopLat * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 100) / 100;
  }, [activeOrder, effectiveRiderCoords]);

  // Strict Anti-Fraud GPS Verification (NEVER allows null/GPS-off or Fake GPS / Mock Location)
  const customerGpsCheck = useMemo(
    () =>
      verifyStrictGpsProximity({
        hasLiveGpsFix: effectiveHasLiveGps,
        distanceKm: distanceToCustomerKm,
        maxRadiusKm: 0.15,
        isGpsSuspicious: isGpsSuspicious || effectiveIsMock,
        gpsSuspicionReason,
      }),
    [effectiveHasLiveGps, distanceToCustomerKm, isGpsSuspicious, effectiveIsMock, gpsSuspicionReason]
  );

  const shopGpsCheck = useMemo(
    () =>
      verifyStrictGpsProximity({
        hasLiveGpsFix: effectiveHasLiveGps,
        distanceKm: distanceToShopKm,
        maxRadiusKm: 0.25,
        isGpsSuspicious: isGpsSuspicious || effectiveIsMock,
        gpsSuspicionReason,
      }),
    [effectiveHasLiveGps, distanceToShopKm, isGpsSuspicious, effectiveIsMock, gpsSuspicionReason]
  );

  const isCustomerGpsArrived = customerGpsCheck.ok;
  const isShopGpsArrived = shopGpsCheck.ok;

  const triggerAutoApproachingNotification = async (orderId: number) => {
    try {
      if (
        activeOrder &&
        activeOrder.id === orderId &&
        ['delivered', 'cancelled', 'merchant_rejected'].includes(activeOrder.status)
      ) {
        return;
      }
      const nowIso = new Date().toISOString();
      try {
        await supabase.rpc('fn_rider_notify_approaching', { p_order_id: orderId });
      } catch {}
      await DemoStore.updateOrderStatus(orderId, 'delivering', {
        is_approaching: true,
        approaching_at: nowIso,
      });

      setActiveOrder((prev: any) =>
        prev && prev.id === orderId
          ? { ...prev, is_approaching: true, approaching_at: nowIso }
          : prev
      );
      setActiveOrders((prevList: any[]) =>
        prevList.map((o) =>
          o.id === orderId
            ? { ...o, is_approaching: true, approaching_at: nowIso }
            : o
        )
      );
    } catch (err) {
      console.warn('Auto approaching notification error:', err);
    }
  };

  // Auto-detect GPS proximity and notify customer when approaching within ~500m (2 minutes)
  useEffect(() => {
    if (!activeOrder) return;
    const isEnRouteToCustomer = activeOrder.status === 'delivering' || activeOrder.status === 'picked_up';
    if (!isEnRouteToCustomer) return;
    if (activeOrder.is_approaching || activeOrder.approaching_at) return;
    if (autoApproachingSentRef.current[activeOrder.id]) return;

    // Check if within 500-600 meters (0.6 km) or ~2 minutes arrival window
    if (distanceToCustomerKm !== null && distanceToCustomerKm <= 0.6) {
      autoApproachingSentRef.current[activeOrder.id] = true;
      triggerAutoApproachingNotification(activeOrder.id);
    }
  }, [
    activeOrder?.id,
    activeOrder?.status,
    activeOrder?.is_approaching,
    activeOrder?.approaching_at,
    distanceToCustomerKm,
  ]);

  const handleNavigateTo = (target: 'shop' | 'customer') => {
    setNavTarget(target);
    setIsNavigating(true);
    if (!activeOrder) return;

    const isParcel =
      activeOrder?.service_type === 'parcel' ||
      activeOrder?.service_type === 'express' ||
      classifyRiderServiceType(activeOrder) === 'parcel';
    const isRide =
      !isParcel &&
      (activeOrder?.service_type === 'ride' || classifyRiderServiceType(activeOrder) === 'ride');
    const vehicleMode: 'bike' | 'car' =
      activeOrder.vehicle_type === 'car' || String(activeOrder.shop_name || '').includes('รถยนต์')
        ? 'car'
        : 'bike';

    const destPoint =
      target === 'shop'
        ? {
            name: isRide
              ? activeOrder.customer_name || 'ผู้โดยสาร Dumri'
              : activeOrder.merchant_profiles?.shop_name ||
                activeOrder.shop_name ||
                (isParcel ? 'จุดรับพัสดุ' : 'ร้านค้า'),
            address:
              activeOrder.pickup_address ||
              activeOrder.merchant_profiles?.address_text ||
              activeOrder.shop_address ||
              '',
            lat: activeOrder.pickup_lat ?? activeOrder.merchant_profiles?.lat,
            lng: activeOrder.pickup_lng ?? activeOrder.merchant_profiles?.lng,
          }
        : {
            name: isRide
              ? activeOrder.drop_address || 'จุดหมายปลายทาง'
              : activeOrder.customer_name || 'ลูกค้า Dumri',
            address: activeOrder.drop_address || activeOrder.delivery_address || '',
            lat: activeOrder.drop_lat ?? activeOrder.customer_lat,
            lng: activeOrder.drop_lng ?? activeOrder.customer_lng,
          };

    const verified = resolveVerifiedNavCoords(destPoint, destPoint.address);
    showQuickToast(
      `กำลังเปิด Google Maps นำทางไปยัง${target === 'shop' ? 'จุดรับ' : 'จุดส่งลูกค้า'} (${
        vehicleMode === 'car' ? 'รถยนต์' : 'มอเตอร์ไซค์'
      })`,
      'info',
      2000
    );
    void launchGoogleMapsGpsNavigation(
      {
        lat: verified.lat,
        lng: verified.lng,
        name: destPoint.name,
        address: destPoint.address,
      },
      effectiveRiderCoords,
      vehicleMode
    );
  };

  const loadActiveJobs = async (
    silent: boolean = false,
    options?: { requestedOrderId?: number; forceDetail?: boolean }
  ) => {
    if (!riderId) {
      setActiveOrders([]);
      setLaundryActiveLegs([]);
      setActiveOrder(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      if (
        !silent &&
        activeOrders.length === 0 &&
        laundryActiveLegs.length === 0 &&
        !riderActiveJobCache.has(riderId)
      ) {
        setLoading(true);
      }
      const requestedOrderId = options?.requestedOrderId;
      const forceDetail = Boolean(options?.forceDetail);

      const [legsResult, ordersResult] = await Promise.all([
        LaundryService.listRiderActiveLegs(riderId)
          .then((legs) => (Array.isArray(legs) ? legs : []))
          .catch(() => [] as Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>),
        (async () => {
          try {
            return await supabase
              .from('orders')
              .select(`
            *,
            merchant_profiles (
              shop_name,
              phone,
              address_text,
              lat,
              lng
            ),
            order_items (
              id,
              item_name,
              quantity,
              note
            )
          `)
              .eq('rider_id', riderId)
              .in('status', ['rider_assigned', 'picked_up', 'delivering'])
              .order('placed_at', { ascending: true });
          } catch (e: any) {
            console.warn('Active jobs Supabase fallback:', e);
            return { data: null, error: e };
          }
        })(),
      ]);

      setLaundryActiveLegs(legsResult);

      let supabaseList: any[] = [];
      let primaryQueryFailed = false;
      const { data, error } = ordersResult;
      if (error) {
        primaryQueryFailed = true;
      } else if (data && data.length > 0) {
        const orderIds = data.map((d: any) => Number(d.id)).filter((n: number) => Number.isFinite(n) && n > 0);
        const metaMap = new Map<number, any>();
        if (orderIds.length > 0) {
          try {
            const { data: metaRows } = await supabase.rpc('fn_get_orders_participant_meta', {
              p_order_ids: orderIds,
            });
            if (Array.isArray(metaRows)) {
              metaRows.forEach((m: any) => {
                const mid = Number(m?.order_id || 0);
                if (mid > 0) metaMap.set(mid, m);
              });
            }
          } catch {}
        }

        supabaseList = data.map((d: any) => {
          const meta = metaMap.get(Number(d.id));
          const svc = classifyRiderServiceType(d);
          const fallbackPickupTitle =
            svc === 'ride'
              ? d.pickup_address || 'จุดรับผู้โดยสาร'
              : svc === 'parcel'
              ? d.pickup_address || 'จุดรับพัสดุ'
              : 'ร้านค้า';
          const resolvedShopName =
            meta?.shop_name || d.merchant_profiles?.shop_name || d.shop_name || fallbackPickupTitle;
          const resolvedShopAddress =
            meta?.shop_address || d.merchant_profiles?.address_text || d.pickup_address || '';
          const resolvedShopPhone =
            meta?.shop_phone || d.merchant_profiles?.phone || d.shop_phone || '';
          const resolvedPickupLat =
            toCoord(d.pickup_lat) ?? toCoord(meta?.shop_lat) ?? toCoord(d.merchant_profiles?.lat);
          const resolvedPickupLng =
            toCoord(d.pickup_lng) ?? toCoord(meta?.shop_lng) ?? toCoord(d.merchant_profiles?.lng);
          const normalizedOrderItems = resolveOrderItemsWithFallback(d);
          return {
            ...d,
            order_type: d.order_type || svc,
            order_items: normalizedOrderItems,
            shop_name: resolvedShopName,
            shop_address: resolvedShopAddress,
            shop_phone: resolvedShopPhone,
            customer_name: meta?.customer_name || d.customer_name || 'ลูกค้า Dumri',
            customer_phone: d.contact_phone || meta?.customer_phone || '',
            contact_phone: d.contact_phone || meta?.customer_phone || '',
            pickup_lat: resolvedPickupLat,
            pickup_lng: resolvedPickupLng,
            drop_lat: toCoord(d.drop_lat),
            drop_lng: toCoord(d.drop_lng),
            merchant_profiles: {
              ...(d.merchant_profiles || {}),
              shop_name: resolvedShopName,
              phone: resolvedShopPhone,
              address_text: resolvedShopAddress,
              lat: resolvedPickupLat,
              lng: resolvedPickupLng,
            },
            is_approaching: Boolean(d.is_approaching || d.approaching_at),
            approaching_at: d.approaching_at || null,
          };
        });
      }

      // Only read DemoStore when the primary Supabase query fails (offline fallback)
      const mappedDemoOrders = primaryQueryFailed
        ? (await DemoStore.getOrders())
            .filter(
              (o) =>
                o.delivery_mode !== 'pickup' &&
                ['rider_assigned', 'picked_up', 'delivering'].includes(o.status) &&
                Number(o.rider_id) === riderId
            )
            .map((found) => ({
        id: found.id,
        order_no: found.order_no,
        order_type: found.order_type || 'food',
        service_type: (found as any).service_type || found.order_type || 'food',
        merchant_id: found.merchant_id ?? null,
        shopping_items: Array.isArray((found as any).shopping_items) ? (found as any).shopping_items : [],
        vehicle_type: found.vehicle_type || 'bike',
        status: found.status,
        customer_name: found.customer_name,
        contact_phone: found.customer_phone,
        drop_address: found.delivery_address,
        drop_detail: found.delivery_detail,
        drop_lat: toCoord((found as any).drop_lat),
        drop_lng: toCoord((found as any).drop_lng),
        pickup_lat: toCoord((found as any).pickup_lat),
        pickup_lng: toCoord((found as any).pickup_lng),
        distance_km: found.distance_km,
        rider_payout: found.rider_payout ?? calculateOrderFallbackFee(found),
        delivery_fee: found.delivery_fee ?? calculateOrderFallbackFee(found),
        total_amount: found.total_amount,
        subtotal: found.subtotal,
        payment_method: found.payment_method,
        payment_status: found.payment_status,
        pickup_photo_url: found.pickup_photo_url,
        delivery_photo_url: found.delivery_photo_url,
        is_approaching: Boolean((found as any).is_approaching || (found as any).approaching_at),
        approaching_at: (found as any).approaching_at || null,
        merchant_profiles: {
          shop_name: found.shop_name,
          phone: (found as any).shop_phone || '',
          address_text: found.shop_address,
        },
          order_items: (found.items || []).map((it, idx) => ({
            id: idx + 1,
            item_name: it.name,
            quantity: it.quantity,
            note: it.note,
          })),
        }))
        : [];

      // Deduplicate by id: LIVE Supabase row ALWAYS takes priority over DemoStore cache
      // (preserve local photo URIs only if remote DB column is still null)
      const mergedMap = new Map<number, any>();
      mappedDemoOrders.forEach((d) => mergedMap.set(Number(d.id), d));
      supabaseList.forEach((s) => {
        const oid = Number(s.id);
        const existingLocal = mergedMap.get(oid);
        mergedMap.set(oid, {
          ...(existingLocal || {}),
          ...s,
          pickup_lat: s.pickup_lat ?? existingLocal?.pickup_lat ?? null,
          pickup_lng: s.pickup_lng ?? existingLocal?.pickup_lng ?? null,
          drop_lat: s.drop_lat ?? existingLocal?.drop_lat ?? null,
          drop_lng: s.drop_lng ?? existingLocal?.drop_lng ?? null,
          pickup_photo_url: s.pickup_photo_url || existingLocal?.pickup_photo_url || null,
          delivery_photo_url: s.delivery_photo_url || existingLocal?.delivery_photo_url || null,
        });
      });
      let mergedList = Array.from(mergedMap.values()).sort((a, b) => {
        const aBundle = String(a.bundle_group_id || '');
        const bBundle = String(b.bundle_group_id || '');
        if (aBundle && aBundle === bBundle) {
          return Number(a.bundle_sequence || 1) - Number(b.bundle_sequence || 1) || Number(a.id) - Number(b.id);
        }
        const aMs = new Date(a.placed_at || 0).getTime() || 0;
        const bMs = new Date(b.placed_at || 0).getTime() || 0;
        return aMs - bMs || Number(a.id) - Number(b.id);
      });

      // Strict hard cap: Maximum 3 active workload groups (keep ALL 1..5 stops of an accepted multi-shop bundle intact!)
      if (requestedOrderId) {
        const reqItemFound = mergedList.find((o) => Number(o.id) === requestedOrderId);
        if (reqItemFound) {
          const reqGroupKey = reqItemFound.bundle_group_id
            ? `bundle:${reqItemFound.bundle_group_id}`
            : `single:${reqItemFound.id}`;
          const prioritized = mergedList.filter((o) =>
            (o.bundle_group_id ? `bundle:${o.bundle_group_id}` : `single:${o.id}`) === reqGroupKey
          );
          const others = mergedList.filter((o) =>
            (o.bundle_group_id ? `bundle:${o.bundle_group_id}` : `single:${o.id}`) !== reqGroupKey
          );
          mergedList = [...prioritized, ...others];
        }
      }
      const allowedGroupKeys = new Set<string>();
      const activeList: any[] = [];
      for (const ord of mergedList) {
        const gk = ord.bundle_group_id ? `bundle:${ord.bundle_group_id}` : `single:${ord.id}`;
        if (!allowedGroupKeys.has(gk)) {
          if (allowedGroupKeys.size >= 3) continue;
          allowedGroupKeys.add(gk);
        }
        activeList.push(ord);
      }

      // Reactive state bail-out: If queue list has not changed, do not trigger re-render
      setActiveOrders((prevList) => {
        if (
          prevList.length === activeList.length &&
          prevList.every(
            (p, i) =>
              p.id === activeList[i].id &&
              p.status === activeList[i].status &&
              p.shop_name === activeList[i].shop_name &&
              p.shop_phone === activeList[i].shop_phone &&
              p.pickup_photo_url === activeList[i].pickup_photo_url &&
              p.delivery_photo_url === activeList[i].delivery_photo_url &&
              p.pickup_lat === activeList[i].pickup_lat &&
              p.pickup_lng === activeList[i].pickup_lng &&
              p.drop_lat === activeList[i].drop_lat &&
              p.drop_lng === activeList[i].drop_lng &&
              p.is_approaching === activeList[i].is_approaching
          )
        ) {
          return prevList;
        }
        return activeList;
      });

      if (activeList.length === 0) {
        setActiveOrder(null);
        setSelectedOrderId(null);
        selectedOrderIdRef.current = null;
        riderActiveJobCache.set(riderId, {
          activeOrders: [],
          laundryActiveLegs: legsResult,
          selectedOrderId: null,
          activeOrder: null,
        });
      } else {
        // Resolve target order based on explicit requestedOrderId, URL params, or current selection
        let currentTarget = null;
        if (requestedOrderId) {
          currentTarget = activeList.find((o) => Number(o.id) === requestedOrderId);
        }
        if (!currentTarget && selectedOrderIdRef.current) {
          currentTarget = activeList.find((o) => Number(o.id) === selectedOrderIdRef.current);
        }
        if (!currentTarget) {
          currentTarget = activeList[0];
        }

        riderActiveJobCache.set(riderId, {
          activeOrders: activeList,
          laundryActiveLegs: legsResult,
          selectedOrderId: currentTarget.id,
          activeOrder: currentTarget,
        });

        setActiveOrder((prev: any) => {
          if (
            prev &&
            prev.id === currentTarget.id &&
            prev.status === currentTarget.status &&
            prev.shop_name === currentTarget.shop_name &&
            prev.shop_phone === currentTarget.shop_phone &&
            prev.pickup_photo_url === currentTarget.pickup_photo_url &&
            prev.delivery_photo_url === currentTarget.delivery_photo_url &&
            prev.pickup_lat === currentTarget.pickup_lat &&
            prev.pickup_lng === currentTarget.pickup_lng &&
            prev.drop_lat === currentTarget.drop_lat &&
            prev.drop_lng === currentTarget.drop_lng &&
            prev.is_approaching === currentTarget.is_approaching &&
            prev.approaching_at === currentTarget.approaching_at
          ) {
            return prev;
          }
          return currentTarget;
        });

        if (selectedOrderIdRef.current !== currentTarget.id) {
          selectedOrderIdRef.current = currentTarget.id;
          setSelectedOrderId(currentTarget.id);
          setPickupPhotoUri(currentTarget.pickup_photo_url || null);
          setDeliveryPhotoUri(currentTarget.delivery_photo_url || null);
          setNavTarget(currentTarget.status === 'rider_assigned' ? 'shop' : 'customer');
        } else if (forceDetail) {
          setPickupPhotoUri((prev) => prev || currentTarget.pickup_photo_url || null);
          setDeliveryPhotoUri((prev) => prev || currentTarget.delivery_photo_url || null);
          setNavTarget(currentTarget.status === 'rider_assigned' ? 'shop' : 'customer');
        }

        // View mode determination:
        // If explicitly redirected to a newly accepted order (unconsumed orderId / acceptedAt), ALWAYS enter detail navigation view!
        if (forceDetail && requestedOrderId) {
          setViewMode('detail');
          setUserToggledView(true);
          userToggledViewRef.current = true;
          setTimeout(() => {
            scrollRef.current?.scrollTo({ y: 0, animated: true });
          }, 50);
        } else if (!silent && !userToggledViewRef.current) {
          if (requestedOrderId) {
            setViewMode('detail');
          } else if (activeList.length > 1) {
            setViewMode('queue');
          } else {
            setViewMode('detail');
          }
        }
      }
    } catch (err: any) {
      console.warn('Error loading active jobs:', err.message);
    } finally {
      if (!silent) {
        setLoading(false);
      }
      setRefreshing(false);
    }
  };

  const handleSelectOrder = (orderId: number) => {
    const target = activeOrders.find((o) => o.id === orderId);
    if (target) {
      selectedOrderIdRef.current = target.id;
      setSelectedOrderId(target.id);
      setActiveOrder(target);
      setPickupPhotoUri(target.pickup_photo_url || null);
      setDeliveryPhotoUri(target.delivery_photo_url || null);
      setNavTarget(target.status === 'rider_assigned' ? 'shop' : 'customer');
      setViewMode('detail');
      setUserToggledView(true);
      userToggledViewRef.current = true;
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    }
  };

  const handleTakePickupPhoto = () => {
    setCameraModalTarget('pickup');
    setCameraModalVisible(true);
  };

  const handleTakeDeliveryPhoto = () => {
    setCameraModalTarget('delivery');
    setCameraModalVisible(true);
  };

  const handleTakeReturnShopPhoto = () => {
    setCameraModalTarget('return_shop');
    setCameraModalVisible(true);
  };

  const handleCameraCaptured = (photoUri: string, photoBase64?: string | null) => {
    setCameraModalVisible(false);
    if (cameraModalTarget === 'pickup') {
      setPickupPhotoUri(photoUri);
      pickupPhotoBase64Ref.current = photoBase64 ?? null;
      // Auto-advance immediately to customer delivery navigation once pickup photo is confirmed
      if (activeOrder?.status === 'rider_assigned') {
        void handleUpdateStatus('delivering', {
          pickupPhotoUri: photoUri,
          pickupPhotoBase64: photoBase64 ?? null,
        });
      }
    } else if (cameraModalTarget === 'return_shop') {
      setReturnShopPhotoUri(photoUri);
      returnShopPhotoBase64Ref.current = photoBase64 ?? null;
      upsertNoShowOrderState(activeOrder?.id, (prev) => ({
        ...prev,
        returnShopPhotoUri: photoUri,
      }));
    } else {
      setDeliveryPhotoUri(photoUri);
      deliveryPhotoBase64Ref.current = photoBase64 ?? null;
    }
  };

  // Direct live-camera capture ONLY (no gallery/library fallback to prevent old-photo reuse fraud)
  const handleNativeCameraFallback = async (target: 'pickup' | 'delivery') => {
    try {
      const camPerm = await ImagePicker.requestCameraPermissionsAsync();
      if (!camPerm.granted) {
        showAlert(
          'จำเป็นต้องเปิดสิทธิ์กล้องถ่ายภาพ 📸',
          'เพื่อป้องกันการใช้ภาพเก่า ระบบอนุญาตเฉพาะการถ่ายภาพสดจากกล้องเท่านั้น กรุณาอนุญาตสิทธิ์กล้องในการตั้งค่าเครื่อง'
        );
        return;
      }

      const res = await ImagePicker.launchCameraAsync({
        allowsEditing: false,
        quality: 0.38,
        base64: true,
      });

      if (res && !res.canceled && res.assets && res.assets.length > 0) {
        const asset = res.assets[0];
        if (target === 'pickup') {
          setPickupPhotoUri(asset.uri);
          pickupPhotoBase64Ref.current = asset.base64 ?? null;
        } else {
          setDeliveryPhotoUri(asset.uri);
          deliveryPhotoBase64Ref.current = asset.base64 ?? null;
        }
      }
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message || 'ไม่สามารถเปิดกล้องถ่ายภาพสดได้');
    }
  };

  const handleUpdateStatus = async (
    newStatus: OrderStatus,
    overrides?: {
      pickupPhotoUri?: string;
      pickupPhotoBase64?: string | null;
      deliveryPhotoUri?: string;
      deliveryPhotoBase64?: string | null;
    }
  ) => {
    if (!activeOrder || isMutatingOrderRef.current) return;
    if (newStatus === 'delivered' && isMultiStopBundle && unpickedBundleStops.length > 0) {
      const remainingNames = unpickedBundleStops
        .map((s: any) => s?.shop_name || `ร้าน #${s?.id}`)
        .join(', ');
      showAlert(
        'ยังรับอาหารไม่ครบทุกร้าน',
        `คุณยังเหลือจุดรับอาหารอีก ${unpickedBundleStops.length} ร้าน${remainingNames ? ` (${remainingNames})` : ''} กรุณารับอาหารและถ่ายรูปรับของให้ครบทุกร้านก่อนปิดงานส่งมอบครับ`
      );
      return;
    }
    const effectivePickupUri = overrides?.pickupPhotoUri ?? pickupPhotoUri;
    const effectivePickupBase64 = overrides?.pickupPhotoBase64 ?? pickupPhotoBase64Ref.current;
    const effectiveDeliveryUri = overrides?.deliveryPhotoUri ?? deliveryPhotoUri;
    const effectiveDeliveryBase64 = overrides?.deliveryPhotoBase64 ?? deliveryPhotoBase64Ref.current;

    const isParcelJob =
      activeOrder?.service_type === 'parcel' ||
      activeOrder?.service_type === 'express' ||
      classifyRiderServiceType(activeOrder) === 'parcel';
    const isRideJob =
      !isParcelJob &&
      (activeOrder?.service_type === 'ride' || classifyRiderServiceType(activeOrder) === 'ride');

    // 1. Mandatory Photo Check: When picking up from shop/sender (Rule #36: required for Food/Store & Express/Parcel)
    if (!isRideJob &&
      (newStatus === 'picked_up' || newStatus === 'delivering') &&
      !effectivePickupUri &&
      !activeOrder.pickup_photo_url
    ) {
      showAlert(
        isParcelJob
          ? 'ต้องถ่ายรูปรับพัสดุก่อน 📸'
          : 'ต้องถ่ายรูปรับสินค้าก่อน 📸',
        isParcelJob
          ? 'กรุณาถ่ายรูปพัสดุที่รับจากต้นทาง เพื่อเป็นหลักฐานก่อนออกนำส่งครับ'
          : 'กรุณาถ่ายรูปสินค้าที่รับจากร้านค้า เพื่อเป็นหลักฐานยืนยันความถูกต้องก่อนออกนำส่งครับ'
      );
      return;
    }

    // 2. Mandatory Photo Check: When delivering to customer before closing job (exempt passenger Ride, matching fn_rider_set_status)
    const canonicalSiblingDeliveryPhoto = (() => {
      if (!activeOrder?.bundle_group_id) return null;
      const sibs = activeOrders.filter(
        (o) => o.bundle_group_id === activeOrder.bundle_group_id
      );
      if (sibs.length < 2) return null;
      const withPhoto = sibs.find((s) => Boolean(s?.delivery_photo_url));
      return withPhoto?.delivery_photo_url ? String(withPhoto.delivery_photo_url) : null;
    })();
    const resolvedDeliveryProof =
      effectiveDeliveryUri || activeOrder.delivery_photo_url || canonicalSiblingDeliveryPhoto;
    if (!isRideJob && newStatus === 'delivered' && !resolvedDeliveryProof) {
      showAlert(
        'ต้องถ่ายรูปยืนยันจบงานก่อนปิดงาน 📸',
        'กรุณาถ่ายรูปส่งมอบอาหาร/สินค้า/พัสดุ หรือจุดส่งปลายทาง เพื่อเป็นหลักฐานยืนยันก่อนปิดงานทุกออเดอร์ครับ'
      );
      return;
    }

    isMutatingOrderRef.current = true;
    try {
      setUpdating(true);
      const riderUserId = Number(profile?.id || 0);
      const patch: any = {};
      if (effectivePickupUri && (newStatus === 'picked_up' || newStatus === 'delivering')) {
        if (riderUserId > 0 && !/^https?:\/\//i.test(effectivePickupUri)) {
          const uploadedPickup = await StorageUploadService.uploadDeliveryProof(
            riderUserId,
            Number(activeOrder.id),
            'pickup',
            effectivePickupUri,
            effectivePickupBase64
          );
          patch.pickup_photo_url = uploadedPickup.url;
        } else {
          patch.pickup_photo_url = effectivePickupUri;
        }
      }
      if (effectiveDeliveryUri && newStatus === 'delivered') {
        if (riderUserId > 0 && !/^https?:\/\//i.test(effectiveDeliveryUri)) {
          const uploadedDelivery = await StorageUploadService.uploadDeliveryProof(
            riderUserId,
            Number(activeOrder.id),
            'delivery',
            effectiveDeliveryUri,
            effectiveDeliveryBase64
          );
          patch.delivery_photo_url = uploadedDelivery.url;
        } else {
          patch.delivery_photo_url = effectiveDeliveryUri;
        }
      }

      const photoUrlForRpc =
        newStatus === 'delivered'
          ? patch.delivery_photo_url || canonicalSiblingDeliveryPhoto || null
          : patch.pickup_photo_url || null;

      // Send unattended drop-off photo into customer_rider chat STRICTLY BEFORE fn_rider_set_status(..., 'delivered')
      // so DB trigger fn_validate_order_chat_insert allows the message and trg_order_chat_notify pings the customer.
      if (
        newStatus === 'delivered' &&
        !isRideJob &&
        patch.delivery_photo_url &&
        (sendPhotoToCustomerChat || isUnattendedDropoffOrder(activeOrder))
      ) {
        const chatOrderId = canonicalBundleCustomerChatOrderId || Number(activeOrder.id);
        if (!sentDropoffPhotoOrderIdsRef.current.has(chatOrderId)) {
          try {
            await OrderChatService.sendMessage(
              chatOrderId,
              dropoffChatCaption.trim() || 'วางอาหารไว้ ณ จุดนัดรับเรียบร้อยครับ',
              'rider',
              profile?.full_name || 'ไรเดอร์ DUMRI',
              {
                imageUrl: String(patch.delivery_photo_url),
                senderUserId: riderUserId || undefined,
                channel: 'customer_rider',
                targetRole: 'customer',
              }
            );
            sentDropoffPhotoOrderIdsRef.current.add(chatOrderId);
          } catch (chatErr: any) {
            console.warn('Auto drop-off chat photo skipped:', chatErr?.message || chatErr);
          }
        }
      }

      const { error: rpcError } = await supabase.rpc('fn_rider_set_status', {
        p_order_id: activeOrder.id,
        p_new: newStatus,
        p_photo_url: photoUrlForRpc,
      });
      if (rpcError) {
        throw new Error(rpcError.message || 'ไม่สามารถอัปเดตสถานะงานบนเซิร์ฟเวอร์ได้');
      }

      // Immediately reflect new status & proof photo in React state before async reload
      const bundleGroupKey = activeOrder.bundle_group_id
        ? String(activeOrder.bundle_group_id)
        : null;
      const shouldSyncBundleSiblings = newStatus === 'delivered' && Boolean(bundleGroupKey);
      const siblingTargets = shouldSyncBundleSiblings
        ? activeOrders.filter((o) => String(o.bundle_group_id || '') === bundleGroupKey)
        : [activeOrder];
      const siblingIdSet = new Set(siblingTargets.map((o) => Number(o.id)));

      const optimisticPatch = { status: newStatus, ...patch };
      setActiveOrder((prev: any) =>
        prev && (Number(prev.id) === Number(activeOrder.id) || (shouldSyncBundleSiblings && siblingIdSet.has(Number(prev.id))))
          ? { ...prev, ...optimisticPatch }
          : prev
      );
      setActiveOrders((prevList: any[]) =>
        prevList.map((o) =>
          Number(o.id) === Number(activeOrder.id) || (shouldSyncBundleSiblings && siblingIdSet.has(Number(o.id)))
            ? { ...o, ...optimisticPatch }
            : o
        )
      );

      // Update local mirror cache (sync all sibling orders when delivering a bundle)
      await Promise.all(
        siblingTargets.map((targetOrd) =>
          DemoStore.updateOrderStatus(targetOrd.id, newStatus, patch)
        )
      );

      if (newStatus === 'picked_up' || newStatus === 'delivering') {
        const nextUnpickedBundleStop = activeOrder.bundle_group_id
          ? activeOrders
              .filter(
                (o) =>
                  o.bundle_group_id === activeOrder.bundle_group_id &&
                  Number(o.id) !== Number(activeOrder.id) &&
                  o.status === 'rider_assigned'
              )
              .sort(
                (a, b) =>
                  Number(a.bundle_sequence || 1) - Number(b.bundle_sequence || 1) ||
                  Number(a.id) - Number(b.id)
              )[0]
          : null;

        if (nextUnpickedBundleStop) {
          selectedOrderIdRef.current = nextUnpickedBundleStop.id;
          setSelectedOrderId(nextUnpickedBundleStop.id);
          setActiveOrder(nextUnpickedBundleStop);
          setPickupPhotoUri(nextUnpickedBundleStop.pickup_photo_url || null);
          pickupPhotoBase64Ref.current = null;
          setNavTarget('shop');
          setIsNavigating(true);
          showQuickToast(
            `รับของจุดที่ ${activeOrder.bundle_sequence || 1} แล้ว! นำทางไปจุดรับถัดไป (${nextUnpickedBundleStop.shop_name}) ทันที ✓`,
            'success',
            2600
          );
        } else {
          setNavTarget('customer');
          setIsNavigating(true);
          setTimeout(() => {
            if (scrollRef.current && mapY > 0) {
              scrollRef.current.scrollTo({ y: Math.max(0, mapY - 12), animated: true });
            }
          }, 120);
          showQuickToast('บันทึกรูปรับอาหารครบแล้ว กำลังนำทางไปส่งลูกค้าทันที ✓', 'success', 2200);
        }
      }

      if (newStatus === 'delivered') {
        clearNoShowOrderState(activeOrder.id, { forceClearBundle: true });
        const sameBundleStops = activeOrder.bundle_group_id
          ? activeOrders.filter((o) => o.bundle_group_id === activeOrder.bundle_group_id)
          : [activeOrder];
        const payout = sameBundleStops.reduce(
          (sum, s) => sum + Number(s.rider_payout || calculateOrderFallbackFee(s)),
          0
        );
        const isMultiDelivered = sameBundleStops.length >= 2;
        const remaining = activeOrders.filter(
          (o) =>
            o.id !== activeOrder.id &&
            (!activeOrder.bundle_group_id || o.bundle_group_id !== activeOrder.bundle_group_id)
        );

        if (remaining.length > 0) {
          showAlert(
            '🎉 จัดส่งคิวนี้สำเร็จและปิดงานเรียบร้อย!',
            `บันทึกรูปส่งของแล้ว คุณได้รับค่ารอบ ฿${payout} เข้ากระเป๋าเงินเรียบร้อยแล้ว (100% เต็มจำนวน)${
              isMultiDelivered ? '\n🎁 รับโบนัสงานพ่วงหลายร้าน +฿1.00 เข้ากระเป๋าโบนัสสะสมทันที!' : ''
            }

📌 คุณยังมีงานคงค้างในคิวอีก ${remaining.length} รายการ`,
            [
              {
                text: `ทำคิวถัดไป (${remaining.length} รายการ) →`,
                onPress: () => {
                  setSelectedOrderId(remaining[0].id);
                  setActiveOrder(remaining[0]);
                  setViewMode('detail');
                },
              },
              {
                text: 'กลับไปหน้ารวมคิวงาน',
                onPress: () => {
                  setSelectedOrderId(remaining[0].id);
                  setViewMode('queue');
                },
              },
            ]
          );
        } else {
          showAlert(
            '🎉 จัดส่งอาหารสำเร็จและปิดงานเรียบร้อย!',
            `บันทึกรูปส่งของแล้ว คุณได้รับค่ารอบ ฿${payout} เข้ากระเป๋าเงินเรียบร้อยแล้ว (100% เต็มจำนวน)${
              isMultiDelivered ? '\n🎁 รับโบนัสงานพ่วงหลายร้าน +฿1.00 เข้ากระเป๋าโบนัสสะสมทันที!' : ''
            }
คุณได้จัดส่งครบทุกคิวงานแล้วครับ`,
            [
              {
                text: 'ดูกระเป๋าเงิน & โบนัสสะสม',
                onPress: () => router.push('/(rider)/wallet'),
              },
            ]
          );
        }
      }

      await loadActiveJobs();
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message);
    } finally {
      isMutatingOrderRef.current = false;
      setUpdating(false);
    }
  };

  const handleNotifyApproachingCustomer = async () => {
    if (!activeOrder) return;
    if (['delivered', 'cancelled', 'merchant_rejected'].includes(activeOrder.status)) return;
    if (activeOrder.is_approaching || activeOrder.approaching_at) return;
    if (isMutatingOrderRef.current) return;
    isMutatingOrderRef.current = true;
    try {
      setUpdating(true);
      const nowIso = new Date().toISOString();
      try {
        await supabase.rpc('fn_rider_notify_approaching', { p_order_id: activeOrder.id });
      } catch {}
      await DemoStore.updateOrderStatus(activeOrder.id, 'delivering', {
        is_approaching: true,
        approaching_at: nowIso,
      });

      showQuickToast('ส่งสัญญาณแจ้งลูกค้าแล้วว่าใกล้ถึงในอีก 2 นาที ✓', 'success', 2200);
      await loadActiveJobs();
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message);
    } finally {
      isMutatingOrderRef.current = false;
      setUpdating(false);
    }
  };

  const recordNoShowDropoffCheckpoint = (orderIdNum: number) => {
    const rid = Number(profile?.id || 0);
    const lat = Number(effectiveRiderCoords?.lat);
    const lng = Number(effectiveRiderCoords?.lng);
    if (
      !Number.isFinite(orderIdNum) ||
      orderIdNum <= 0 ||
      !Number.isFinite(rid) ||
      rid <= 0 ||
      !effectiveHasLiveGps ||
      isGpsSuspicious ||
      effectiveIsMock ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return;
    }
    void supabase
      .from('rider_locations')
      .insert({
        rider_id: rid,
        order_id: orderIdNum,
        lat,
        lng,
      })
      .then(() => {});
  };

  const startNoShowWaitTimerForActiveOrder = () => {
    const oid = Number(activeOrder?.id || 0);
    if (!Number.isFinite(oid) || oid <= 0) return;
    upsertNoShowOrderState(oid, (prev) => ({
      ...prev,
      waitStartedAtMs: prev.waitStartedAtMs ?? Date.now(),
    }));
    setIsWaitingAtDropoff(true);
    if (isCustomerGpsArrived) {
      recordNoShowDropoffCheckpoint(oid);
    }
  };

  const makePhoneCall = async (phoneNumber: string, isCustomerCall: boolean = false) => {
    const dialed = await callPhoneNumber(phoneNumber, isCustomerCall ? 'ลูกค้า' : 'ร้านค้า');
    if (isCustomerCall && dialed === true) {
      const oid = Number(activeOrder?.id || 0);
      if (isCustomerGpsArrived && oid > 0) {
        recordNoShowDropoffCheckpoint(oid);
      }
      const updated = upsertNoShowOrderState(activeOrder?.id, (prev) => ({
        ...prev,
        callCount: prev.callCount + 1,
        waitStartedAtMs:
          isCustomerGpsArrived && prev.waitStartedAtMs === null
            ? Date.now()
            : prev.waitStartedAtMs,
      }));
      if (updated) {
        setCustomerCallCount(updated.callCount);
        if (updated.waitStartedAtMs !== null) {
          setIsWaitingAtDropoff(true);
        }
      } else {
        setCustomerCallCount((prev) => prev + 1);
        if (!isWaitingAtDropoff && isCustomerGpsArrived) {
          setIsWaitingAtDropoff(true);
        }
      }
    }
  };

  // Rule #26: Rider cancels an active job with mandatory reason (zero compensation & auto-requeues to next rider)
  const handleConfirmRiderCancelJob = async () => {
    if (!activeOrder || !riderId || isMutatingOrderRef.current) return;
    const cleanReason = riderCancelReason.trim();
    if (cleanReason.length < 3) {
      showAlert('กรุณาระบุเหตุผล', 'ไรเดอร์ต้องระบุเหตุผลการยกเลิกงานอย่างน้อย 3 ตัวอักษร เช่น รถยางรั่ว หรือเหตุฉุกเฉิน');
      return;
    }

    isMutatingOrderRef.current = true;
    try {
      setCancellingJob(true);
      await DemoStore.riderCancelOrderWithReason(activeOrder.id, riderId, cleanReason);
      clearNoShowOrderState(activeOrder.id);
      if (activeOrder.bundle_group_id) {
        for (const sib of activeOrders) {
          if (String(sib?.bundle_group_id || '') === String(activeOrder.bundle_group_id)) {
            clearNoShowOrderState(sib?.id);
          }
        }
      }
      setShowRiderCancelModal(false);
      setRiderCancelReason('');
      showAlert(
        'ส่งต่องานให้ไรเดอร์ท่านอื่นเรียบร้อยแล้ว 🛵',
        'ระบบบันทึกเหตุผลและคืนงานเข้าคิวกลางเพื่อให้ไรเดอร์ที่ว่างรับช่วงต่อทันที (ไม่ได้รับค่ารอบสำหรับงานที่ยกเลิก)'
      );
      await loadActiveJobs();
    } catch (err: any) {
      showAlert('ไม่สามารถยกเลิกงานได้', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      isMutatingOrderRef.current = false;
      setCancellingJob(false);
    }
  };

  const formatWaitTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const remSec = sec % 60;
    return `${mins < 10 ? '0' : ''}${mins}:${remSec < 10 ? '0' : ''}${remSec}`;
  };

  // Rule #26 (Option A): Handle Customer Unreachable after 3 Calls + 10-Min GPS Wait at Drop-off + Return to Shop GPS & Photo
  const handleReturnUnclaimedOrderToShop = async () => {
    if (!activeOrder || isMutatingOrderRef.current) return;

    if (isGpsSuspicious || isMockLocation) {
      showAlert(
        'ตรวจพบสัญญาณ GPS ผิดปกติ 🚨',
        gpsSuspicionReason || 'ระบบตรวจพบโปรแกรมจำลองพิกัด (Fake GPS) ไม่อนุญาตให้ทำรายการคืนสินค้าและเบิกคืนเงิน'
      );
      return;
    }

    if (customerCallCount < 3 || dropWaitSeconds < 600) {
      showAlert(
        'ยังไม่ครบเงื่อนไขหน้าบ้านลูกค้า ⏳',
        `ต้องกดโทรหาลูกค้าอย่างน้อย 3 สาย (ปัจจุบัน ${customerCallCount}/3 สาย) และรอ ณ จุดส่งครบ 10 นาที (ปัจจุบัน ${formatWaitTimer(dropWaitSeconds)} / 10:00 นาที) ก่อนนำของกลับไปคืนร้านครับ`
      );
      return;
    }

    const returnTargetLabel = isParcelJob && !hasMerchantParty ? 'จุดรับพัสดุต้นทาง' : 'ร้านค้า';
    const itemNoun = isParcelJob && !hasMerchantParty ? 'พัสดุ' : 'อาหาร';

    if (!isShopGpsArrived) {
      showAlert(
        `พิกัด GPS ยังไม่ยืนยันว่ากลับถึง${returnTargetLabel} 🏪`,
        shopGpsCheck.errorMessage ||
          `กรุณาเปิด GPS จริงและนำ${itemNoun}กลับไปที่${returnTargetLabel} (รัศมีไม่เกิน 250 เมตร) ก่อนถ่ายรูปคืน${itemNoun}ครับ`
      );
      return;
    }

    if (!returnShopPhotoUri) {
      showAlert(
        `ต้องถ่ายรูปคืน${itemNoun}ที่${returnTargetLabel}ก่อน 📸`,
        `กรุณาถ่ายรูปขณะส่งคืน${itemNoun}ให้${returnTargetLabel} เพื่อเป็นหลักฐานให้แพลตฟอร์มโอนคืนเงินต้นทุนค่าสินค้าและจ่ายค่ารอบให้คุณครับ`
      );
      return;
    }

    const payout = activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder);
    const isCashAdvance = activeOrder.payment_method === 'cash';
    const rawFoodSubtotal = Number(activeOrder.subtotal) || Math.max(0, Number(activeOrder.total_amount || 0) - payout);
    const foodCostReimbursed = isCashAdvance ? Math.min(500, Math.max(0, rawFoodSubtotal)) : 0;
    const totalCreditedToRider = foodCostReimbursed + payout;
    const customerPhone = activeOrder.contact_phone || activeOrder.customer_phone || '';
    if (!customerPhone) {
      showAlert('ไม่พบเบอร์โทรลูกค้า', 'ไม่พบข้อมูลเบอร์โทรลูกค้าในออเดอร์นี้ กรุณาติดต่อแอดมินเพื่อตรวจสอบ');
      return;
    }

    isMutatingOrderRef.current = true;
    try {
      setUpdating(true);

      // 1. Validate live GPS coordinates BEFORE uploading or mutating server state
      const gpsCoords = effectiveRiderCoords;
      if (!gpsCoords?.lat || !gpsCoords?.lng) {
        throw new Error('ไม่พบพิกัด GPS ปัจจุบัน กรุณาเปิด GPS แล้วลองใหม่อีกครั้ง');
      }

      // 2. Upload return-to-shop proof photo to Supabase Storage `delivery-proofs` bucket (passing base64 for Android reliability)
      let persistedReturnPhotoUrl = returnShopPhotoUri;
      const riderUserId = Number(profile?.id || 0);
      if (returnShopPhotoUri && riderUserId > 0 && !/^https?:\/\//i.test(returnShopPhotoUri)) {
        const uploadedReturn = await StorageUploadService.uploadDeliveryProof(
          riderUserId,
          Number(activeOrder.id),
          'return_shop',
          returnShopPhotoUri,
          returnShopPhotoBase64Ref.current
        );
        persistedReturnPhotoUrl = uploadedReturn.url;
      }

      // 3. Authoritative server RPC FIRST: verify GPS return to shop (<= 0.25 km / 250 เมตร),
      //    atomically ban customer's phone in SQL (fn_rider_complete_no_show_return -> banned_phones),
      //    cancel order, record claim payout, credit rider wallet immediately (T+1 withdrawable), and credit merchant
      const claimRes = await ClaimsAccountingService.completeNoShowReturn({
        orderId: Number(activeOrder.id),
        returnPhotoUrl: persistedReturnPhotoUrl,
        riderLat: gpsCoords.lat,
        riderLng: gpsCoords.lng,
        callCount: customerCallCount,
        waitedSeconds: dropWaitSeconds,
      });

      // 4. Server `fn_rider_complete_no_show_return` enforces & commits the 3-consecutive no-show strike/ban atomically in PostgreSQL.
      const isPhoneBanned = claimRes.phone_banned === true;
      const consecutiveNoShows = Number(claimRes.consecutive_no_shows || (isPhoneBanned ? 3 : 1));
      const noShowBanThreshold = Number(claimRes.no_show_ban_threshold || 3);

      const banStatusText = isPhoneBanned
        ? `🚫 แบนเบอร์ลูกค้า (${customerPhone}) ถาวรแล้ว (ไม่รับสินค้าครบ ${consecutiveNoShows}/${noShowBanThreshold} ครั้งติดต่อกัน)`
        : `⚠️ บันทึกและส่งแจ้งเตือนลูกค้า ครั้งที่ ${consecutiveNoShows}/${noShowBanThreshold} ติดต่อกันแล้ว (ครบ 3 ครั้งติดต่อกันจึงแบนเบอร์อัตโนมัติ • รับของสำเร็จคั่นกลางรีเซ็ตเป็น 0)`;

      const srvRiderFee = claimRes.rider_delivery_fee_comp;
      const srvRiderFood = claimRes.rider_food_reimbursement;
      const srvRiderTotal = Number((srvRiderFee + srvRiderFood).toFixed(2));
      const srvMerchantComp = claimRes.merchant_food_payout_comp;

      await DemoStore.updateOrderStatus(activeOrder.id, 'cancelled', {
        cancel_reason:
          srvRiderFood > 0
            ? `ลูกค้าไม่รับสายครบ ${customerCallCount} สายและรอครบ 10 นาที (เคลม ${claimRes.claim_code} • ${banStatusText} • คืนทุนค่าอาหาร ฿${srvRiderFood} + ค่ารอบ ฿${srvRiderFee} รวม ฿${srvRiderTotal})`
            : `ลูกค้าไม่รับสายครบ ${customerCallCount} สายและรอครบ 10 นาที (เคลม ${claimRes.claim_code} • ${banStatusText} • จ่ายค่ารอบ ฿${srvRiderFee}${srvMerchantComp > 0 ? ` • ชดเชยร้าน ฿${srvMerchantComp}` : ''})`,
        returned_to_shop: true,
        return_shop_photo_url: persistedReturnPhotoUrl,
        ...(isPhoneBanned ? { banned_customer_phone: customerPhone } : {}),
        rider_payout_paid: srvRiderFee,
        rider_food_cost_reimbursed: srvRiderFood,
      } as any);
      clearNoShowOrderState(activeOrder.id);

      showAlert(
        isPhoneBanned
          ? `↩️ คืน${itemNoun}สำเร็จ & แบนเบอร์ลูกค้าแล้ว!`
          : `↩️ คืน${itemNoun}สำเร็จ & ส่งแจ้งเตือนลูกค้าแล้ว!`,
        srvRiderFood > 0
          ? `• เลขเคลม: ${claimRes.claim_code}\n• ${banStatusText}\n• แพลตฟอร์มโอนคืนทุนค่าสินค้า ฿${srvRiderFood} + จ่ายค่ารอบ ฿${srvRiderFee} (รวม ฿${srvRiderTotal}) เข้ากระเป๋าเงินของคุณเรียบร้อย (ถอนได้พรุ่งนี้หลัง 00:00 น.)`
          : `• เลขเคลม: ${claimRes.claim_code}\n• ${banStatusText}\n• ระบบจ่ายค่ารอบวิ่งงาน ฿${srvRiderFee} เข้ากระเป๋าเงินของคุณเรียบร้อย${srvMerchantComp > 0 ? `\n• และชดเชยค่าอาหาร ฿${srvMerchantComp} ให้ร้านค้าทันที` : ''}`,
        [
          {
            text: 'ตกลง',
            onPress: () => {
              loadActiveJobs();
            },
          },
        ]
      );
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกการคืนสินค้าได้');
    } finally {
      isMutatingOrderRef.current = false;
      setUpdating(false);
    }
  };

  const currentOrderIndex = activeOrders.findIndex((o) => o.id === activeOrder?.id);
  const totalQueuePayout = activeOrders.reduce((sum, o) => sum + (o.rider_payout || 0), 0);
  const isParcelJob =
    activeOrder?.service_type === 'parcel' ||
    activeOrder?.service_type === 'express' ||
    classifyRiderServiceType(activeOrder) === 'parcel';
  const isRideJob =
    !isParcelJob &&
    (activeOrder?.service_type === 'ride' || classifyRiderServiceType(activeOrder) === 'ride');
  const hasMerchantParty = Boolean(activeOrder?.merchant_id);
  const activeBundleSiblings = useMemo(() => {
    if (!activeOrder?.bundle_group_id) return [];
    return activeOrders
      .filter((o) => o.bundle_group_id === activeOrder.bundle_group_id)
      .sort(
        (a, b) =>
          Number(a.bundle_sequence || 1) - Number(b.bundle_sequence || 1) ||
          Number(a.id) - Number(b.id)
      );
  }, [activeOrders, activeOrder?.bundle_group_id]);
  const isMultiStopBundle = activeBundleSiblings.length >= 2;
  const bundleDropoffPhotoUrl = useMemo(() => {
    if (!isMultiStopBundle) return null;
    const siblingWithPhoto = activeBundleSiblings.find((s) => Boolean(s?.delivery_photo_url));
    return siblingWithPhoto?.delivery_photo_url ? String(siblingWithPhoto.delivery_photo_url) : null;
  }, [isMultiStopBundle, activeBundleSiblings]);
  const effectiveDeliveryPhotoUri = deliveryPhotoUri || bundleDropoffPhotoUrl;
  const workloadSlots = useMemo(
    () => computeRiderWorkloadSlots(activeOrders, laundryActiveLegs.length),
    [activeOrders, laundryActiveLegs.length]
  );
  const unpickedBundleStops = useMemo(
    () => activeBundleSiblings.filter((o) => o.status === 'rider_assigned'),
    [activeBundleSiblings]
  );
  const bundleCombinedPayout = useMemo(
    () =>
      isMultiStopBundle
        ? activeBundleSiblings.reduce(
            (sum, s) => sum + Number(s.rider_payout || calculateOrderFallbackFee(s)),
            0
          )
        : Number(activeOrder?.rider_payout || calculateOrderFallbackFee(activeOrder)),
    [isMultiStopBundle, activeBundleSiblings, activeOrder]
  );
  const bundleCombinedCashTotal = useMemo(
    () =>
      isMultiStopBundle
        ? activeBundleSiblings.reduce((sum, s) => sum + Number(s.total_amount || 0), 0)
        : Number(activeOrder?.total_amount || 0),
    [isMultiStopBundle, activeBundleSiblings, activeOrder]
  );

  const activeDisplayItems = useMemo(
    () => resolveOrderItemsWithFallback(activeOrder),
    [activeOrder?.order_items, activeOrder?.shopping_items]
  );

  const getStatusText = (status: OrderStatus) => {
    switch (status) {
      case 'rider_assigned':
        return isRideJob
          ? 'กำลังเดินทางไปรับผู้โดยสารที่จุดนัดรับ'
          : isParcelJob
          ? 'กำลังเดินทางไปรับพัสดุที่จุดรับ'
          : 'กำลังเดินทางไปรับสินค้าที่ร้าน';
      case 'picked_up':
        return isRideJob
          ? 'รับผู้โดยสารแล้ว กำลังเดินทางไปจุดหมาย'
          : isParcelJob
          ? 'รับพัสดุแล้ว กำลังนำส่งผู้รับ'
          : 'รับสินค้าแล้ว กำลังนำส่งลูกค้า';
      case 'delivering':
        return isRideJob
          ? 'กำลังเดินทางส่งผู้โดยสารไปยังจุดหมาย'
          : isParcelJob
          ? 'กำลังเดินทางไปส่งพัสดุให้ผู้รับ'
          : 'กำลังเดินทางไปส่งสินค้าให้ลูกค้า';
      default:
        return status;
    }
  };

  const renderLaundryActiveLegsSection = () => {
    if (laundryActiveLegs.length === 0) return null;
    return (
      <View style={{ marginTop: activeOrders.length > 0 ? 16 : 0, gap: 12 }}>
        <View style={styles.queueSummaryCard}>
          <View style={styles.queueSummaryTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.queueSummaryTitle}>
                🧺 งานซัก-อบผ้าที่กำลังวิ่ง ({laundryActiveLegs.length} ขางาน)
              </Text>
              <Text style={styles.queueSummarySub}>
                กดนำทางด้วย Google Maps หรือสลับไปหน้าหลักไรเดอร์เพื่อถ่ายรูปส่งมอบตะกร้าผ้า
              </Text>
            </View>
          </View>
        </View>
        {laundryActiveLegs.map(({ order, leg }) => {
          const fee = leg === 'leg1' ? order.leg1_delivery_fee : order.leg2_delivery_fee;
          return (
            <View key={`laundry-active-${leg}-${order.id}`} style={styles.queueJobCard}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: '900', color: '#0F172A' }}>
                  🧺 #{order.order_no || order.id} • {leg === 'leg1' ? 'ขาที่ 1 (รับผ้าไปซัก)' : 'ขาที่ 2 (ส่งผ้าคืนลูกค้า)'}
                </Text>
                <Text style={{ fontSize: 15, fontWeight: '900', color: '#15803D' }}>฿{fee}</Text>
              </View>
              <Text style={{ fontSize: 12.5, color: '#334155', marginBottom: 4 }}>
                🏪 จุดซัก: {order.shop_name} ({order.shop_address || '-'})
              </Text>
              <Text style={{ fontSize: 12.5, color: '#334155', marginBottom: 10 }}>
                🏠 บ้านลูกค้า: {order.customer_name} ({order.pickup_address || '-'})
              </Text>
              {leg === 'leg2' &&
                Number(order.extra_charge_amount || 0) > 0 &&
                order.extra_charge_status &&
                !['none', 'paid'].includes(order.extra_charge_status) && (
                  <View
                    style={{
                      marginBottom: 10,
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: '#FFFBEB',
                      borderWidth: 1.5,
                      borderColor: '#F59E0B',
                      gap: 6,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#B45309' }}>
                      ⚠️ ลูกค้ามียอดส่วนต่างน้ำหนักผ้าเพิ่มค้างชำระ +฿{Number(order.extra_charge_amount).toFixed(2)} — แจ้งลูกค้าสแกนจ่ายในแอปก่อนส่งมอบผ้าคืน
                    </Text>
                    <TouchableOpacity
                      style={{
                        backgroundColor: '#FACC15',
                        borderRadius: 8,
                        paddingVertical: 7,
                        alignItems: 'center',
                      }}
                      onPress={() => {
                        LaundryService.remindCustomerPayment(order.id)
                          .then(() => showQuickToast('ส่งแจ้งเตือนให้ลูกค้าสแกนจ่ายส่วนต่างแล้ว ✓', 'success', 2200))
                          .catch((e: any) => showAlert('แจ้งเตือนไม่สำเร็จ', e?.message));
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '900', color: '#0F172A' }}>
                        🔔 แจ้งเตือนลูกค้าจ่ายส่วนต่าง (+฿{Number(order.extra_charge_amount).toFixed(2)})
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                <TouchableOpacity
                  style={[styles.browseJobsBtn, { flex: 1, minWidth: 130, backgroundColor: '#EFF6FF' }]}
                  onPress={() =>
                    launchGoogleMapsGpsNavigation(
                      { lat: order.shop_lat, lng: order.shop_lng, address: order.shop_address || order.shop_name },
                      effectiveRiderCoords,
                      'bike'
                    )
                  }
                >
                  <Text style={[styles.browseJobsText, { color: '#0369A1', fontSize: 12.5 }]}>🏪 นำทางจุดซัก</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.browseJobsBtn, { flex: 1, minWidth: 130, backgroundColor: '#F0FDF4' }]}
                  onPress={() =>
                    launchGoogleMapsGpsNavigation(
                      { lat: order.pickup_lat, lng: order.pickup_lng, address: order.pickup_address },
                      effectiveRiderCoords,
                      'bike'
                    )
                  }
                >
                  <Text style={[styles.browseJobsText, { color: '#15803D', fontSize: 12.5 }]}>🏠 นำทางบ้านลูกค้า</Text>
                </TouchableOpacity>
                {order.customer_phone ? (
                  <TouchableOpacity
                    style={[styles.browseJobsBtn, { backgroundColor: '#FEF9C3' }]}
                    onPress={() => callPhoneNumber(order.customer_phone, order.customer_name || 'ลูกค้า')}
                  >
                    <Text style={[styles.browseJobsText, { color: '#854D0E', fontSize: 12.5 }]}>📞 โทรลูกค้า</Text>
                  </TouchableOpacity>
                ) : null}
                {order.shop_phone ? (
                  <TouchableOpacity
                    style={[styles.browseJobsBtn, { backgroundColor: '#E0F2FE' }]}
                    onPress={() =>
                      void callPhoneNumber(
                        order.shop_phone,
                        (order as any).provider_name || order.shop_name || 'ร้านซัก-อบผ้า'
                      )
                    }
                  >
                    <Text style={[styles.browseJobsText, { color: '#0369A1', fontSize: 12.5 }]}>📞 โทรหาร้านซัก</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <TouchableOpacity
                style={styles.queueEnterJobBtn}
                onPress={() => router.push('/(rider)' as any)}
                activeOpacity={0.85}
              >
                <Text style={styles.queueEnterJobText}>
                  📸 เปิดหน้าถ่ายรูปรับ-ส่งตะกร้าผ้า / ยกเลิกขางาน →
                </Text>
              </TouchableOpacity>
            </View>
          );
        })}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="นำทางงานจัดส่ง"
          pageSubtitle={
            activeOrders.length > 0 || laundryActiveLegs.length > 0
              ? viewMode === 'queue'
                ? `คิวงานทั้งหมด (${workloadSlots}/3 งาน)`
                : `คิวที่ ${currentOrderIndex + 1} จาก ${activeOrders.length} ออเดอร์ (${workloadSlots}/3 งาน)`
              : undefined
          }
          style={{ flex: 1, minWidth: 0 }}
        />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <ScreenGuideHelpButton
            app="rider"
            topic={
              isRideJob
                ? 'rider_passenger_ride'
                : activeOrder?.status === 'picked_up' || activeOrder?.status === 'delivering'
                ? 'rider_dropoff_chat'
                : 'rider_pickup'
            }
            compact
            labelTh="? ภาพสอน"
            labelEn="? Visual"
          />
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              height: 36,
              paddingHorizontal: 10,
              borderRadius: 8,
              backgroundColor: '#EFF6FF',
              borderWidth: 1,
              borderColor: '#93C5FD',
            }}
            onPress={() => setHelpGuideVisible(true)}
            activeOpacity={0.8}
            accessibilityLabel="คู่มือแก้ปัญหาหน้างาน & กฎเคลม"
          >
            <TabIcon name="book" size={14} color="#0369A1" />
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#0369A1' }}>คู่มือ</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.refreshBtn, { backgroundColor: '#FEF2F2', borderColor: '#FECACA' }]}
            onPress={() => setReportModalVisible(true)}
            activeOpacity={0.8}
            accessibilityLabel="แจ้งปัญหาฉุกเฉิน / ประสานงานแอดมิน"
          >
            <Text style={{ fontSize: 13 }}>⚠️</Text>
          </TouchableOpacity>

          {activeOrders.length > 0 && (
            <TouchableOpacity
              style={[styles.toggleModeBtn, viewMode === 'queue' && styles.toggleModeBtnActive]}
              onPress={() => {
                setViewMode(viewMode === 'queue' ? 'detail' : 'queue');
                setUserToggledView(true);
                userToggledViewRef.current = true;
              }}
              activeOpacity={0.8}
            >
              <Text style={[styles.toggleModeText, viewMode === 'queue' && styles.toggleModeTextActive]}>
                {viewMode === 'queue' ? '🔍 ดูงานที่เลือก' : `📋 ดูคิวงาน (${activeOrders.length})`}
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => router.push('/(rider)')}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักไรเดอร์"
          >
            <WhiteHomeIcon size={18} color="#0F172A" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              loadActiveJobs();
            }}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#0F172A" />
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังตรวจสอบคิวงานจัดส่ง...</Text>
        </View>
      ) : activeOrders.length === 0 && laundryActiveLegs.length > 0 ? (
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadActiveJobs();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {renderLaundryActiveLegsSection()}
        </ScrollView>
      ) : activeOrders.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>🧭</Text>
          <Text style={styles.emptyTitle}>ไม่มีงานที่กำลังจัดส่งในขณะนี้</Text>
          <Text style={styles.emptySubtitle}>
            คุณสามารถสลับไปที่แท็บ "รับงาน" เพื่อเลือกรับงานวิ่งส่งอาหารที่เปิดรับได้ทันที
          </Text>
          <TouchableOpacity
            style={styles.browseJobsBtn}
            onPress={() => router.push('/(rider)')}
            activeOpacity={0.85}
          >
            <Text style={styles.browseJobsText}>ไปที่หน้ารับงาน →</Text>
          </TouchableOpacity>
        </View>
      ) : viewMode === 'queue' ? (
        /* ============================================================ */
        /* VIEW MODE 1: QUEUE LIST VIEW (แยกเป็นงานๆ แสดงเป็นคิวงาน) */
        /* ============================================================ */
        <ScrollView
          ref={scrollRef}
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadActiveJobs();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* Admin Dispatch Broadcast Message Banner */}
          {adminMessage && (
            <View style={styles.adminMessageBanner}>
              <View style={styles.adminMessageHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <Text style={{ fontSize: 18 }}>📢</Text>
                  <Text style={styles.adminMessageTitle}>ข้อความจากศูนย์ควบคุมแอดมิน</Text>
                </View>
                <TouchableOpacity
                  style={styles.adminDismissBtn}
                  onPress={() => setAdminMessage(null)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.adminDismissText}>รับทราบแล้ว ✓</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.adminMessageBody}>{adminMessage.message}</Text>
              <Text style={styles.adminMessageMeta}>
                ส่งเมื่อ {new Date(adminMessage.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น. • {adminMessage.sender}
              </Text>
            </View>
          )}

          {/* Queue Summary Header Card */}
          <View style={styles.queueSummaryCard}>
            <View style={styles.queueSummaryTopRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.queueSummaryTitle}>
                  📋 คิวงานจัดส่งปัจจุบัน ({workloadSlots}/3 งาน)
                  {activeOrders.length !== workloadSlots - laundryActiveLegs.length
                    ? ` • ${activeOrders.length} ออเดอร์`
                    : ''}
                </Text>
                <Text style={styles.queueSummarySub}>
                  {workloadSlots >= 3
                    ? '⚠️ คิวงานเต็ม 3/3 งาน (ระบบจะข้ามไปส่งให้ไรเดอร์คนอื่นที่ว่างแทน แม้คุณจะอยู่ใกล้กว่า)'
                    : 'ระบบจัดลำดับคิวให้อัตโนมัติ (รับงานได้สูงสุด 3 งานพร้อมกัน • งานพ่วงนับตามจำนวนร้าน สูงสุด 3 ช่องงาน)'}
                </Text>
              </View>
              <View style={styles.queuePayoutBadge}>
                <Text style={styles.queuePayoutLabel}>รวมค่ารอบในคิว</Text>
                <Text style={styles.queuePayoutAmount}>฿{totalQueuePayout}</Text>
                <Text style={styles.queuePayoutTag}>รับเต็ม 100%</Text>
              </View>
            </View>
          </View>

          {/* List of Separated Queued Jobs */}
          <View style={{ gap: 14 }}>
            {activeOrders.map((orderItem, idx) => {
              const isSelected = orderItem.id === activeOrder?.id;
              const isDelivering = orderItem.status === 'delivering';
              const isPickedUp = orderItem.status === 'picked_up';

              return (
                <View
                  key={orderItem.id}
                  style={[styles.queueJobCard, isSelected && styles.queueJobCardActive]}
                >
                  {/* Card Header Row */}
                  <View style={styles.queueCardHeaderRow}>
                    <View style={styles.queueNumberBadge}>
                      <Text style={styles.queueNumberText}>คิวที่ {idx + 1}</Text>
                    </View>

                    <View
                      style={[
                        styles.queueStatusBadge,
                        isDelivering
                          ? styles.queueStatusDelivering
                          : isPickedUp
                          ? styles.queueStatusPickedUp
                          : styles.queueStatusAssigned,
                      ]}
                    >
                      <Text style={styles.queueStatusText}>
                        {isDelivering
                          ? '🚀 กำลังนำส่งลูกค้า'
                          : isPickedUp
                          ? '📦 รับของแล้ว พร้อมส่ง'
                          : '🏪 กำลังไปรับอาหารที่ร้าน'}
                      </Text>
                    </View>

                    <View style={styles.queueCardPayoutBox}>
                      <Text style={styles.queueCardPayoutVal}>฿{orderItem.rider_payout || calculateOrderFallbackFee(orderItem)}</Text>
                      <Text style={styles.queueCardPayoutSub}>ค่ารอบ</Text>
                    </View>
                  </View>

                  {/* Order Number */}
                  <Text style={styles.queueOrderNoText}>
                    #{orderItem.order_no || orderItem.id}
                  </Text>

                  {/* Stops (Shop & Customer) */}
                  <View style={styles.queueStopsContainer}>
                    {/* Stop 1: Shop */}
                    <View style={styles.queueStopRow}>
                      <Text style={{ fontSize: 16 }}>🏪</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.queueStopTitle} numberOfLines={1}>
                          จุดรับ 1: {orderItem.merchant_profiles?.shop_name || orderItem.shop_name}
                        </Text>
                        <Text style={styles.queueStopAddr} numberOfLines={1}>
                          📍 {orderItem.merchant_profiles?.address_text || orderItem.shop_address}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.queueStopDivider} />

                    {/* Stop 2: Customer */}
                    <View style={styles.queueStopRow}>
                      <Text style={{ fontSize: 16 }}>🏠</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.queueStopTitle} numberOfLines={1}>
                          จุดส่ง 2: {orderItem.customer_name}
                        </Text>
                        <Text style={styles.queueStopAddr} numberOfLines={1}>
                          📍 {orderItem.drop_address}
                        </Text>
                      </View>
                    </View>
                  </View>

                  {/* Meta Details Row */}
                  <View style={styles.queueMetaRow}>
                    <Text style={styles.queueMetaText}>
                      🍔 {orderItem.order_items?.length || 0} รายการ • รวม ฿{orderItem.total_amount}
                    </Text>
                    <Text style={styles.queueMetaDistance}>
                      🛵 ~{orderItem.distance_km ?? 0} กม.
                    </Text>
                    <View style={styles.queuePhotoTagsRow}>
                      <Text
                        style={[
                          styles.queuePhotoTag,
                          orderItem.pickup_photo_url && styles.queuePhotoTagDone,
                        ]}
                      >
                        {orderItem.pickup_photo_url ? '✓ รับของแล้ว' : '📷 รอรูปรับ'}
                      </Text>
                      <Text
                        style={[
                          styles.queuePhotoTag,
                          orderItem.delivery_photo_url && styles.queuePhotoTagDone,
                        ]}
                      >
                        {orderItem.delivery_photo_url ? '✓ ส่งแล้ว' : '📷 รอรูปส่ง'}
                      </Text>
                    </View>
                  </View>

                  {/* Tap into this job CTA Button */}
                  <TouchableOpacity
                    style={styles.queueEnterJobBtn}
                    onPress={() => handleSelectOrder(orderItem.id)}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.queueEnterJobText}>
                      👉 กดดูรายละเอียด & นำทางงานนี้ (คิวที่ {idx + 1}) →
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
          {renderLaundryActiveLegsSection()}
        </ScrollView>
      ) : (
        /* ============================================================ */
        /* VIEW MODE 2: JOB DETAIL & IN-APP NAVIGATION (ดูรายละเอียดแต่ละงาน) */
        /* ============================================================ */
        <ScrollView
          ref={scrollRef}
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadActiveJobs();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* Top Return to Queue Bar & Multi-Job Switcher */}
          <View style={styles.detailNavTopBox}>
            <View style={styles.detailNavTopRow}>
              <TouchableOpacity
                style={styles.backToQueueBtn}
                onPress={() => {
                  setViewMode('queue');
                  setUserToggledView(true);
                  userToggledViewRef.current = true;
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.backToQueueText}>
                  ◀ ดูรายการคิวงานทั้งหมด ({activeOrders.length} งาน)
                </Text>
              </TouchableOpacity>

              <View style={styles.currentQueueBadge}>
                <Text style={styles.currentQueueBadgeText}>
                  คิวที่ {currentOrderIndex + 1}/{activeOrders.length}
                </Text>
              </View>
            </View>

            {/* Quick Queue Switcher Pills (If multiple jobs exist) */}
            {activeOrders.length > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.queueSwitcherScrollView}
                contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
              >
                {activeOrders.map((o, idx) => {
                  const isCurrent = o.id === activeOrder?.id;
                  return (
                    <TouchableOpacity
                      key={o.id}
                      style={[
                        styles.queueSwitcherPill,
                        isCurrent && styles.queueSwitcherPillActive,
                      ]}
                      onPress={() => handleSelectOrder(o.id)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.queueSwitcherPillText,
                          isCurrent && styles.queueSwitcherPillTextActive,
                        ]}
                      >
                        คิว {idx + 1}: #{o.order_no || o.id} (
                        {o.status === 'delivering'
                          ? 'กำลังส่ง'
                          : o.status === 'picked_up'
                          ? 'รับแล้ว'
                          : 'ไปรับ'})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>

          {/* Admin Dispatch Broadcast Message Banner */}
          {adminMessage && (
            <View style={styles.adminMessageBanner}>
              <View style={styles.adminMessageHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <Text style={{ fontSize: 18 }}>📢</Text>
                  <Text style={styles.adminMessageTitle}>ข้อความจากศูนย์ควบคุมแอดมิน</Text>
                </View>
                <TouchableOpacity
                  style={styles.adminDismissBtn}
                  onPress={() => setAdminMessage(null)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.adminDismissText}>รับทราบแล้ว ✓</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.adminMessageBody}>{adminMessage.message}</Text>
              <Text style={styles.adminMessageMeta}>
                ส่งเมื่อ {new Date(adminMessage.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น. • {adminMessage.sender}
              </Text>
            </View>
          )}

          {/* Status Tracker Banner */}
          <View style={styles.statusBanner}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={styles.statusBannerSub}>สถานะปัจจุบัน (คิวที่ {currentOrderIndex + 1}):</Text>
              <Text style={styles.statusOrderNo}>#{activeOrder?.order_no || activeOrder?.id}</Text>
            </View>
            <Text style={styles.statusBannerTitle}>{getStatusText(activeOrder?.status)}</Text>
          </View>

          {/* Guaranteed Compensation Box */}
          <View style={styles.payoutCard}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.payoutCardLabel}>
                {isMultiStopBundle
                  ? `ค่ารอบชุดงานพ่วง ${activeBundleSiblings.length} ร้าน (รับเต็ม 100%):`
                  : 'ค่ารอบที่ได้รับเมื่อส่งสำเร็จ (100%):'}
              </Text>
              <Text style={styles.payoutCardSub}>
                {isMultiStopBundle
                  ? `จุดนี้ ฿${activeOrder?.rider_payout || 0} • บวกโบนัสงานพ่วง +฿1.00 เข้ากระเป๋าโบนัสทันทีเมื่อส่งครบ`
                  : 'ไม่มีการหักค่าบริการแพลตฟอร์ม'}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.payoutCardValue}>฿{bundleCombinedPayout}</Text>
              {isMultiStopBundle && (
                <Text style={{ fontSize: 11, fontWeight: '900', color: '#15803D' }}>
                  +฿1 โบนัสทันที
                </Text>
              )}
            </View>
          </View>

          {/* Multi-Shop Sequential Pickup Stepper (จุดรับ 1/N ➔ จุดรับ 2/N ➔ ... ➔ ส่งลูกค้า) */}
          {isMultiStopBundle && (
            <View
              style={{
                backgroundColor: '#FFFBEB',
                borderWidth: 1.5,
                borderColor: '#F59E0B',
                borderRadius: 14,
                padding: 12,
                marginBottom: 14,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#0F172A' }}>
                  🛍️ ลำดับจุดรับงานพ่วง ({activeBundleSiblings.length - unpickedBundleStops.length}/{activeBundleSiblings.length} ร้านรับแล้ว)
                </Text>
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#B45309' }}>
                  {activeOrder?.bundle_group_id}
                </Text>
              </View>

              {activeBundleSiblings.map((stop, sIdx) => {
                const isCurrentStop = Number(stop.id) === Number(activeOrder?.id);
                const isPicked = stop.status === 'picked_up' || stop.status === 'delivering';
                return (
                  <TouchableOpacity
                    key={`bundle-rider-stop-${stop.id}`}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: isCurrentStop ? '#0F172A' : isPicked ? '#DCFCE7' : '#FFFFFF',
                      borderWidth: 1,
                      borderColor: isCurrentStop ? '#0F172A' : isPicked ? '#86EFAC' : '#E2E8F0',
                      gap: 8,
                    }}
                    onPress={() => handleSelectOrder(stop.id)}
                    activeOpacity={0.85}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: '800',
                          color: isCurrentStop ? '#FACC15' : '#0F172A',
                        }}
                        numberOfLines={1}
                      >
                        จุดรับ {stop.bundle_sequence || sIdx + 1}/{activeBundleSiblings.length}:{' '}
                        {stop.merchant_profiles?.shop_name || stop.shop_name || 'ร้านค้า'}
                      </Text>
                      <Text
                        style={{
                          fontSize: 11,
                          color: isCurrentStop ? '#CBD5E1' : '#475569',
                          marginTop: 1,
                        }}
                        numberOfLines={1}
                      >
                        {isPicked
                          ? '✓ ถ่ายรูปรับอาหารเรียบร้อยแล้ว'
                          : '📷 แตะเพื่อนำทางไปร้านและถ่ายรูปรับอาหาร'}
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '900',
                        color: isCurrentStop ? '#4ADE80' : '#15803D',
                      }}
                    >
                      {sIdx === 0 ? `฿${stop.rider_payout}` : `+฿${stop.rider_payout}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              {unpickedBundleStops.length > 0 ? (
                <Text style={{ fontSize: 11.5, color: '#92400E', fontWeight: '700' }}>
                  💡 กรุณาแวะรับและถ่ายรูปอาหารให้ครบทั้ง {activeBundleSiblings.length} ร้านก่อนเดินทางไปส่งลูกค้าจุดเดียว (เหลืออีก {unpickedBundleStops.length} ร้าน)
                </Text>
              ) : (
                <Text style={{ fontSize: 11.5, color: '#15803D', fontWeight: '800' }}>
                  ✅ รับอาหารครบทั้ง {activeBundleSiblings.length} ร้านแล้ว! เดินทางไปส่งลูกค้าและถ่ายรูปปิดงานครั้งเดียวได้เลย
                  {activeOrder?.payment_method === 'cash'
                    ? ` (เก็บเงินสดรวมทุกร้าน ฿${bundleCombinedCashTotal.toFixed(2)})`
                    : ''}
                </Text>
              )}
            </View>
          )}

          {/* Direct Google Maps Turn-by-Turn Navigation Hub (Zero WebView — 100% Native Google Maps Thai Voice) */}
          {activeOrder && (() => {
            const isCarMode =
              activeOrder.vehicle_type === 'car' ||
              String(activeOrder.shop_name || '').includes('รถยนต์');
            const isAtShopPhase = activeOrder.status === 'rider_assigned';
            const effectiveLeg: 'shop' | 'customer' = isAtShopPhase ? 'shop' : navTarget;
            const shopDest = resolveVerifiedNavCoords(
              {
                name: isRideJob
                  ? activeOrder.customer_name || 'ผู้โดยสาร Dumri'
                  : activeOrder.merchant_profiles?.shop_name ||
                    activeOrder.shop_name ||
                    (isParcelJob ? 'จุดรับพัสดุ' : 'ร้านค้า'),
                address:
                  activeOrder.pickup_address ||
                  activeOrder.merchant_profiles?.address_text ||
                  activeOrder.shop_address ||
                  'พิกัดจุดรับ',
                lat: activeOrder.pickup_lat ?? activeOrder.merchant_profiles?.lat,
                lng: activeOrder.pickup_lng ?? activeOrder.merchant_profiles?.lng,
              },
              activeOrder.pickup_address || activeOrder.shop_address
            );
            const customerDest = resolveVerifiedNavCoords(
              {
                name: isRideJob
                  ? activeOrder.drop_address || 'จุดหมายปลายทาง'
                  : activeOrder.customer_name || 'ลูกค้า Dumri',
                address: activeOrder.drop_address || activeOrder.delivery_address || 'พิกัดจุดส่ง',
                lat: activeOrder.drop_lat ?? activeOrder.customer_lat,
                lng: activeOrder.drop_lng ?? activeOrder.customer_lng,
              },
              activeOrder.drop_address || activeOrder.delivery_address
            );
            const activeDest = effectiveLeg === 'shop' ? shopDest : customerDest;
            const activeDistKm =
              effectiveLeg === 'shop'
                ? distanceToShopKm
                : distanceToCustomerKm ?? (Number(activeOrder.distance_km) || null);
            const activeEtaMin =
              activeDistKm !== null
                ? Math.max(1, Math.round((activeDistKm * 1.25) / (isCarMode ? 0.45 : 0.37)))
                : null;

            return (
              <View
                style={styles.gmapsHubCard}
                onLayout={(e) => {
                  setMapY(e.nativeEvent.layout.y);
                }}
              >
                <View style={styles.gmapsTopRow}>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <View style={styles.gmapsLiveDot} />
                      <Text style={styles.gmapsGpsTitle}>GPS คนขับเรียลไทม์ • นำทางผ่าน Google Maps แท้</Text>
                    </View>
                    <Text style={styles.gmapsGpsSub} numberOfLines={1}>
                      {riderLocationName || 'กำลังจับพิกัด GPS ปัจจุบัน'}
                      {effectiveRiderCoords?.lat
                        ? ` (${effectiveRiderCoords.lat.toFixed(5)}, ${effectiveRiderCoords.lng.toFixed(5)})`
                        : ''}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.gmapsRefreshBtn}
                    onPress={refreshRiderGps}
                    disabled={isGpsDetecting}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.gmapsRefreshText}>
                      {isGpsDetecting ? 'กำลังจับ...' : '🔄 รีเฟรชพิกัด'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* 2-Leg Selector */}
                <View style={styles.gmapsLegRow}>
                  <TouchableOpacity
                    style={[
                      styles.gmapsLegPill,
                      effectiveLeg === 'shop' && styles.gmapsLegPillActive,
                    ]}
                    onPress={() => setNavTarget('shop')}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.gmapsLegTag}>
                      {isAtShopPhase ? 'จุดรับ 1 (เป้าหมายปัจจุบัน)' : '✓ จุดรับ 1 (รับแล้ว)'}
                    </Text>
                    <Text style={styles.gmapsLegName} numberOfLines={1}>
                      {isRideJob
                        ? activeOrder.customer_name || 'จุดรับผู้โดยสาร'
                        : activeOrder.merchant_profiles?.shop_name || activeOrder.shop_name || 'ร้านอาหาร'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.gmapsLegPill,
                      effectiveLeg === 'customer' && styles.gmapsLegPillActive,
                      isAtShopPhase && styles.gmapsLegPillLocked,
                    ]}
                    onPress={() => {
                      if (isAtShopPhase) {
                        showQuickToast('กรุณารับอาหารที่ร้านและถ่ายรูปยืนยันก่อนนำทางไปลูกค้า', 'info', 2200);
                        return;
                      }
                      setNavTarget('customer');
                    }}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.gmapsLegTag}>
                      {isAtShopPhase ? '🔒 จุดส่ง 2 (รอรับอาหาร)' : 'จุดส่ง 2 (เป้าหมายปัจจุบัน)'}
                    </Text>
                    <Text style={styles.gmapsLegName} numberOfLines={1}>
                      {activeOrder.customer_name || 'ลูกค้า Dumri'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Verified Destination Info */}
                <View style={styles.gmapsDestBox}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.gmapsDestLabel}>
                      {effectiveLeg === 'shop' ? '📍 ปลายทาง: จุดรับสินค้า/ร้านค้า' : '📍 ปลายทาง: จุดส่งลูกค้า'}
                    </Text>
                    <Text style={styles.gmapsDestAddress} numberOfLines={2}>
                      {activeDest.label}
                    </Text>
                    <Text style={styles.gmapsDestCoords}>
                      {activeDest.hasExactCoords && activeDest.lat !== null && activeDest.lng !== null
                        ? `พิกัดแม่นยำ: ${activeDest.lat.toFixed(6)}, ${activeDest.lng.toFixed(6)}`
                        : 'ใช้ชื่อสถานที่และที่อยู่ปลายทางนำทาง'}
                    </Text>
                  </View>
                  {activeDistKm !== null && (
                    <View style={styles.gmapsEtaBadge}>
                      <Text style={styles.gmapsEtaMin}>{activeEtaMin} นาที</Text>
                      <Text style={styles.gmapsEtaKm}>
                        {activeDistKm < 1
                          ? `${Math.round(activeDistKm * 1000)} ม.`
                          : `${activeDistKm.toFixed(1)} กม.`}
                      </Text>
                    </View>
                  )}
                </View>

                {/* Primary Google Maps Turn-by-Turn Launch CTA */}
                <TouchableOpacity
                  style={styles.gmapsLaunchBtn}
                  onPress={() => handleNavigateTo(effectiveLeg)}
                  activeOpacity={0.86}
                >
                  <Text style={styles.gmapsLaunchBtnText}>
                    🧭 เปิดนำทางด้วย Google Maps ({isCarMode ? 'โหมดรถยนต์' : 'โหมดมอเตอร์ไซค์'} • เสียงไทย)
                  </Text>
                  <Text style={styles.gmapsLaunchBtnSub}>
                    จับพิกัดปลายทางอัตโนมัติ • เสียงบอกทางภาษาไทยแท้ • สภาพจราจรสด
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })()}

          {/* Shop / Pickup Point Information Card */}
          <View style={styles.pointCard}>
            <View style={styles.pointHeader}>
              <View style={styles.pointBadgeGreen}>
                <Text style={styles.pointBadgeText}>จุดรับ 1</Text>
              </View>
              <Text style={styles.pointTitle}>
                {isRideJob
                  ? activeOrder?.customer_name || 'จุดรับผู้โดยสาร'
                  : activeOrder?.merchant_profiles?.shop_name ||
                    activeOrder?.shop_name ||
                    (isParcelJob ? 'จุดรับพัสดุ' : 'ร้านค้า')}
              </Text>
            </View>

            <Text style={styles.pointAddress}>
              📍{' '}
              {activeOrder?.pickup_address ||
                activeOrder?.merchant_profiles?.address_text ||
                activeOrder?.shop_address ||
                'พิกัดจุดรับบนแผนที่'}
            </Text>

            <View style={styles.actionBtnRow}>
              {hasMerchantParty && (
                <>
                  <TouchableOpacity
                    style={styles.callBtn}
                    onPress={() =>
                      makePhoneCall(activeOrder?.merchant_profiles?.phone || activeOrder?.shop_phone || '')
                    }
                  >
                    <Text style={styles.callBtnText}>📞 โทรหาร้านค้า</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.callBtn, { backgroundColor: '#0F172A', borderColor: '#0F172A' }]}
                    onPress={() => router.push(`/chat?orderId=${activeOrder.id}&target=merchant` as any)}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.callBtnText, { color: '#FACC15' }]}>💬 แชทร้าน</Text>
                  </TouchableOpacity>
                </>
              )}

              {/* Sequential Flow: Always navigate to pickup first */}
              {activeOrder?.status === 'rider_assigned' ? (
                <TouchableOpacity
                  style={[styles.navBtn, styles.navBtnActiveShop]}
                  onPress={() => handleNavigateTo('shop')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.navBtnActiveShopText}>
                    {isRideJob
                      ? '🧭 นำทางไปรับผู้โดยสาร (Google Maps)'
                      : isParcelJob
                      ? '🧭 นำทางไปจุดรับพัสดุ (Google Maps)'
                      : '🧭 นำทางไปร้าน (Google Maps)'}
                  </Text>
                </TouchableOpacity>
              ) : (
                <View style={[styles.navBtn, { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }]}>
                  <Text style={{ color: '#15803D', fontSize: 13, fontWeight: '800' }}>
                    {isRideJob
                      ? '✓ รับผู้โดยสารแล้ว'
                      : isParcelJob
                      ? '✓ รับพัสดุแล้ว'
                      : '✓ รับสินค้าที่ร้านแล้ว'}
                  </Text>
                </View>
              )}
            </View>
          </View>

          {/* Customer Drop Information Card */}
          <View style={styles.pointCard}>
            <View style={styles.pointHeader}>
              <View style={styles.pointBadgeRed}>
                <Text style={styles.pointBadgeText}>จุดส่ง 2</Text>
              </View>
              <Text style={styles.pointTitle}>
                {activeOrder?.customer_name || 'ลูกค้า Dumri'}
              </Text>
            </View>

            <Text style={styles.pointAddress}>
              📍 {activeOrder?.drop_address || activeOrder?.delivery_address || 'จุดส่งตามพิกัดบนแผนที่'}
            </Text>
            {activeOrder?.drop_detail && (
              <Text style={styles.pointDetail}>รายละเอียด: {activeOrder.drop_detail}</Text>
            )}

            <View style={styles.actionBtnRow}>
              <TouchableOpacity
                style={styles.callBtn}
                onPress={() =>
                  makePhoneCall(activeOrder?.contact_phone || activeOrder?.customer_phone || '', true)
                }
              >
                <Text style={styles.callBtnText}>📞 โทรหาลูกค้า ({customerCallCount}/3 สาย)</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.callBtn, { backgroundColor: '#0F172A', borderColor: '#0F172A' }]}
                onPress={() =>
                  router.push(
                    `/chat?orderId=${canonicalBundleCustomerChatOrderId || activeOrder.id}&target=customer` as any
                  )
                }
                activeOpacity={0.85}
              >
                <Text style={[styles.callBtnText, { color: '#FACC15' }]}>💬 แชทลูกค้า</Text>
              </TouchableOpacity>

              {/* Sequential Flow: Only show navigate to customer AFTER food is received from shop */}
              {activeOrder?.status === 'rider_assigned' ? (
                <View
                  style={[
                    styles.navBtn,
                    {
                      backgroundColor: '#F1F5F9',
                      borderColor: '#E2E8F0',
                      opacity: 0.65,
                    },
                  ]}
                >
                  <Text style={{ color: '#475569', fontSize: 12, fontWeight: '700' }}>
                    🔒 รอรับอาหารจากร้านก่อน
                  </Text>
                </View>
              ) : (
                <TouchableOpacity
                  style={[styles.navBtn, styles.navBtnActiveCustomer]}
                  onPress={() => handleNavigateTo('customer')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.navBtnActiveCustomerText}>
                    🧭 นำทางไปส่งลูกค้า (Google Maps)
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Store / Parcel Items Checklist / Ride Trip Info */}
          {activeOrder && (
            <View style={styles.itemsCard}>
              <Text style={styles.itemsTitle}>
                {isRideJob
                  ? 'ข้อมูลเที่ยววิ่งและผู้โดยสาร'
                  : isParcelJob
                  ? 'รายละเอียดพัสดุที่ต้องจัดส่ง'
                  : `รายการสินค้าที่ต้องรับ (${activeDisplayItems.length} อย่าง)`}
              </Text>
              {activeDisplayItems.length > 0 ? (
                activeDisplayItems.map((it: any) => (
                  <View key={it.id} style={styles.itemRow}>
                    <Text style={styles.itemDot}>✓</Text>
                    <Text style={styles.itemName}>
                      {it.item_name} x {it.quantity}
                    </Text>
                    {it.note ? <Text style={styles.itemNote}>({it.note})</Text> : null}
                  </View>
                ))
              ) : activeOrder.note ? (
                <Text style={styles.itemName}>หมายเหตุ: {activeOrder.note}</Text>
              ) : isRideJob ? (
                <Text style={styles.itemName}>
                  รับจาก: {activeOrder.pickup_address || activeOrder.shop_address || '-'} ➔ ส่งที่:{' '}
                  {activeOrder.drop_address || '-'}
                </Text>
              ) : null}
            </View>
          )}

          {/* Delivery Progression Actions & Photo Confirmations */}
          {activeOrder && (
            <View
              style={styles.actionCard}
              onLayout={(e) => setActionCardY(e.nativeEvent.layout.y)}
            >
              {activeOrder.status === 'rider_assigned' && (
                <View style={{ gap: 12 }}>
                  {isRideJob ? (
                    <View style={styles.photoCaptureCard}>
                      <View style={styles.photoHeaderRow}>
                        <Text style={styles.photoHeaderTitle}>📍 กำลังเดินทางไปรับผู้โดยสาร (ช่วงที่ 1/2)</Text>
                        <View style={[styles.photoStatusBadge, styles.photoStatusBadgeDone]}>
                          <Text style={[styles.photoStatusText, styles.photoStatusTextDone]}>
                            ✓ รับงานแล้ว
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.photoHeaderSub}>
                        จุดรับ: {activeOrder.pickup_address || activeOrder.shop_address || 'พิกัดลูกค้า'}
                      </Text>
                    </View>
                  ) : (
                    /* Photo Capture Card for Store / Parcel Pickup */
                    <View style={styles.photoCaptureCard}>
                      <View style={styles.photoHeaderRow}>
                        <Text style={styles.photoHeaderTitle}>
                          {isParcelJob ? '📸 ถ่ายรูปยืนยันการรับพัสดุ' : '📸 ถ่ายรูปยืนยันการรับสินค้าที่ร้าน'}
                        </Text>
                        <View
                          style={[
                            styles.photoStatusBadge,
                            pickupPhotoUri ? styles.photoStatusBadgeDone : styles.photoStatusBadgeRequired,
                          ]}
                        >
                          <Text
                            style={[
                              styles.photoStatusText,
                              pickupPhotoUri ? styles.photoStatusTextDone : styles.photoStatusTextRequired,
                            ]}
                          >
                            {pickupPhotoUri ? '✓ ถ่ายรูปแล้ว' : '* จำเป็นต้องถ่าย'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.photoHeaderSub}>
                        {isParcelJob
                          ? 'กรุณาถ่ายรูปพัสดุที่รับจากผู้ส่งต้นทางก่อนออกนำส่ง'
                          : 'กรุณาถ่ายรูปสินค้าและถุงบรรจุภัณฑ์ที่ได้รับจากร้านค้าก่อนออกนำส่ง'}
                      </Text>

                      {pickupPhotoUri ? (
                        <View style={styles.photoPreviewBox}>
                          <Image source={{ uri: pickupPhotoUri }} style={styles.photoThumb} resizeMode="cover" />
                          <TouchableOpacity style={styles.retakeBtn} onPress={handleTakePickupPhoto}>
                            <Text style={styles.retakeBtnText}>🔄 ถ่ายรูปใหม่</Text>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <TouchableOpacity
                          style={styles.cameraActionBtn}
                          onPress={handleTakePickupPhoto}
                          activeOpacity={0.85}
                        >
                          <Text style={{ fontSize: 26 }}>📷</Text>
                          <Text style={styles.cameraActionText}>
                            {isParcelJob
                              ? 'แตะที่นี่เพื่อถ่ายรูปพัสดุที่จุดรับ'
                              : 'แตะที่นี่เพื่อถ่ายรูปสินค้าที่ร้าน'}
                          </Text>
                          <Text style={styles.cameraActionSub}>เปิดกล้องถ่ายภาพสดทันที (เชื่อมต่อกล้องเรียบร้อย)</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}

                  {/* Payment Collection Info Card for Rider */}
                  <View style={styles.riderPaymentCollectCard}>
                    {activeOrder.payment_method === 'cash' ? (
                      <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={styles.riderPaymentCollectTitle}>💵 เก็บเงินสดลูกค้าหน้างาน</Text>
                          <Text style={styles.riderPaymentCollectAmount}>฿{activeOrder.total_amount}</Text>
                        </View>
                        {isRideJob ? (
                          <Text style={styles.riderPaymentCollectSub}>
                            • เก็บเงินสด ฿{activeOrder.total_amount} จากลูกค้าโดยตรง (ระบบหักเครดิตเฉพาะค่าระบบลูกค้า ฿{activeOrder.platform_fee ?? 2})
                          </Text>
                        ) : (
                          <Text style={styles.riderPaymentCollectSub}>
                            • ไม่ต้องควักเงินสดจ่ายร้านค้า! ระบบหักเครดิต ฿{Math.round(((Number(activeOrder.subtotal) || 0) + Number(activeOrder.platform_fee ?? 2)) * 100) / 100} (ค่าอาหาร+ค่าระบบลูกค้า) และโอนให้ร้านตามรอบ T+1
                          </Text>
                        )}
                        <Text style={styles.riderPaymentCollectFee}>
                          • เก็บเงินสดลูกค้า ฿{activeOrder.total_amount} เต็มมือ — สุทธิรับค่ารอบเต็ม 100% (฿{activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)} • ไม่มีหักค่าระบบไรเดอร์ 0฿)
                        </Text>
                      </View>
                    ) : activeOrder.payment_status === 'paid' ? (
                      <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={styles.riderPaymentCollectTitle}>👛 ลูกค้าชำระผ่านระบบแล้ว</Text>
                          <Text style={styles.riderPaymentCollectAmount}>+฿{activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)}</Text>
                        </View>
                        <Text style={styles.riderPaymentCollectSub}>
                          • ไม่ต้องเก็บเงินจากลูกค้า ค่ารอบ ฿{activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)} จะเข้ากระเป๋าเงินรอถอนอัตโนมัติ
                        </Text>
                      </View>
                    ) : (
                      <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={[styles.riderPaymentCollectTitle, { color: '#B45309' }]}>
                            ⏳ รอลูกค้าชำระพร้อมเพย์ QR ในแอป
                          </Text>
                          <Text style={[styles.riderPaymentCollectAmount, { color: '#B45309' }]}>
                            ฿{activeOrder.total_amount}
                          </Text>
                        </View>
                        <Text style={[styles.riderPaymentCollectSub, { color: '#92400E' }]}>
                          • ลูกค้าเลือกชำระผ่าน QR แต่ยังไม่ได้ยืนยันสลิป กรุณาแจ้งลูกค้าสแกนจ่ายในแอปลูกค้าก่อนรับ/ส่งมอบของ (ห้ามรับเงินสดเข้าตัวเอง)
                        </Text>
                      </View>
                    )}
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.mainStepBtn,
                      { backgroundColor: isRideJob || pickupPhotoUri ? '#FACC15' : '#E2E8F0' },
                    ]}
                    onPress={() => handleUpdateStatus('delivering')}
                    disabled={updating}
                  >
                    {updating ? (
                      <ActivityIndicator color="#000000" />
                    ) : (
                      <Text style={[styles.mainStepText, !isRideJob && !pickupPhotoUri && { color: '#475569' }]}>
                        {isRideJob
                          ? '🚗 ผู้โดยสารขึ้นรถแล้ว (ออกเดินทางไปส่งปลายทาง)'
                          : pickupPhotoUri
                          ? '🛵 รับสินค้าแล้ว ออกเดินทางไปส่งลูกค้า'
                          : '📷 ต้องถ่ายรูปสินค้าก่อนเริ่มนำส่ง'}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}

              {(activeOrder.status === 'picked_up' || activeOrder.status === 'delivering') && (
                <View style={{ gap: 12 }}>
                  {activeOrder.is_approaching || activeOrder.approaching_at ? (
                    <View style={styles.autoGpsNoticeCardActive}>
                      <View style={styles.autoGpsNoticeHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <Text style={{ fontSize: 20 }}>🔔</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.autoGpsNoticeTitleActive}>
                              ระบบส่งสัญญาณแจ้งลูกค้าอัตโนมัติแล้ว
                            </Text>
                            <Text style={styles.autoGpsNoticeSubActive}>
                              ตรวจจับพิกัด GPS เข้าใกล้ลูกค้าในระยะ 2 นาทีเรียบร้อย ส่งเสียงเตือนลูกค้าให้เตรียมรับอาหารอัตโนมัติ (ไม่ต้องกดปุ่มเอง)
                            </Text>
                          </View>
                        </View>
                        <View style={styles.autoGpsNoticeTag}>
                          <Text style={styles.autoGpsNoticeTagText}>✓ แจ้งออโต้แล้ว</Text>
                        </View>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.autoGpsNoticeCard}>
                      <View style={styles.autoGpsNoticeHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <View style={styles.autoGpsPulsingDot} />
                          <View style={{ flex: 1 }}>
                            <Text style={styles.autoGpsNoticeTitle}>
                              🛰️ ตรวจจับตำแหน่ง GPS อัตโนมัติ (ไม่ต้องกดเอง)
                            </Text>
                            <Text style={styles.autoGpsNoticeSub}>
                              เมื่อไรเดอร์เข้าใกล้ลูกค้าในระยะ 500 ม. (~2 นาที) ระบบจะส่งสัญญาณเตือนลูกค้าให้อัตโนมัติทันที
                              {distanceToCustomerKm !== null ? ` • ปัจจุบันห่าง ~${distanceToCustomerKm} กม.` : ''}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </View>
                  )}

                  {/* Photo Capture Card for Every Order Delivery / Drop-off (Rule #36: Every Order) */}
                  <View style={styles.photoCaptureCard}>
                    <View style={styles.photoHeaderRow}>
                      <Text style={styles.photoHeaderTitle}>
                        {isParcelJob
                          ? '📸 ถ่ายรูปยืนยันการส่งมอบพัสดุด่วนให้ผู้รับ'
                          : isRideJob
                          ? '📸 ถ่ายรูปยืนยันจุดส่งผู้โดยสารปลายทาง'
                          : '📸 ถ่ายรูปยืนยันการส่งมอบสินค้าให้ลูกค้า'}
                      </Text>
                      <View
                        style={[
                          styles.photoStatusBadge,
                          effectiveDeliveryPhotoUri ? styles.photoStatusBadgeDone : styles.photoStatusBadgeRequired,
                        ]}
                      >
                        <Text
                          style={[
                            styles.photoStatusText,
                            effectiveDeliveryPhotoUri ? styles.photoStatusTextDone : styles.photoStatusTextRequired,
                          ]}
                        >
                          {effectiveDeliveryPhotoUri ? '✓ ถ่ายรูปแล้ว' : '* จำเป็นก่อนปิดงาน'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.photoHeaderSub}>
                      ถ่ายรูปส่งมอบถึงมือลูกค้า หรือวางไว้ ณ จุดที่ลูกค้าแจ้งในแชท เพื่อเป็นหลักฐานปิดงาน (บังคับทุกออเดอร์)
                    </Text>

                    {effectiveDeliveryPhotoUri ? (
                      <View style={styles.photoPreviewBox}>
                        <Image source={{ uri: effectiveDeliveryPhotoUri }} style={styles.photoThumb} resizeMode="cover" />
                        <TouchableOpacity style={styles.retakeBtn} onPress={handleTakeDeliveryPhoto}>
                          <Text style={styles.retakeBtnText}>🔄 ถ่ายรูปใหม่</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <TouchableOpacity
                        style={styles.cameraActionBtn}
                        onPress={handleTakeDeliveryPhoto}
                        activeOpacity={0.85}
                      >
                        <Text style={{ fontSize: 26 }}>📷</Text>
                        <Text style={styles.cameraActionText}>แตะที่นี่เพื่อถ่ายรูปยืนยันส่งงาน</Text>
                        <Text style={styles.cameraActionSub}>เปิดกล้องถ่ายภาพส่งมอบสดทันที (เชื่อมต่อกล้องเรียบร้อย)</Text>
                      </TouchableOpacity>
                    )}

                    {/* Unattended Drop-off -> Auto Photo to Customer Chat */}
                    {!isRideJob && (
                      <View style={styles.dropoffChatBox}>
                        {customerChatDropoffNote ? (
                          <View
                            style={{
                              backgroundColor: '#DCFCE7',
                              borderWidth: 1,
                              borderColor: '#16A34A',
                              borderRadius: 10,
                              paddingHorizontal: 10,
                              paddingVertical: 8,
                              marginBottom: 8,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: '#166534', fontWeight: '800', lineHeight: 17 }}>
                              💬 ลูกค้ายืนยันในแชทแล้ว: "{customerChatDropoffNote}" — ถ่ายรูปจุดวางของ 1 ครั้ง ระบบส่งเข้าแชทและกดปิดงานได้ทันที (ไม่ต้องรอ 10 นาที)
                            </Text>
                          </View>
                        ) : isUnattendedDropoffOrder(activeOrder) ? (
                          <View style={styles.dropoffChatAlert}>
                            <Text style={styles.dropoffChatAlertText}>
                              ลูกค้าแจ้งฝากวางไว้: {String(activeOrder?.drop_detail || activeOrder?.note || '').trim()}
                            </Text>
                          </View>
                        ) : null}

                        {chatSyncedProofFlag && deliveryPhotoUri ? (
                          <View
                            style={{
                              backgroundColor: '#ECFDF5',
                              borderWidth: 1,
                              borderColor: '#10B981',
                              borderRadius: 10,
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                              marginBottom: 8,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: '#065F46', fontWeight: '800' }}>
                              ✓ ซิงก์รูปที่ถ่ายส่งในแชทลูกค้าเรียบร้อยแล้ว กดปุ่มปิดงานด้านล่างได้ทันที
                            </Text>
                          </View>
                        ) : null}

                        {sendPhotoToCustomerChat && activeOrder.payment_method === 'cash' ? (
                          <View
                            style={{
                              backgroundColor: '#FEF3C7',
                              borderWidth: 1,
                              borderColor: '#F59E0B',
                              borderRadius: 10,
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                              marginBottom: 8,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: '#92400E', fontWeight: '800' }}>
                              ⚠️ ออเดอร์เงินสด (฿{activeOrder.total_amount}): กรุณาตรวจสอบว่าได้รับเงินสดครบแล้วก่อนวางของและกดปิดงาน
                            </Text>
                          </View>
                        ) : null}

                        <TouchableOpacity
                          style={styles.dropoffChatToggleRow}
                          onPress={() => setSendPhotoToCustomerChat((prev) => !prev)}
                          activeOpacity={0.8}
                        >
                          <View
                            style={[
                              styles.dropoffCheckbox,
                              sendPhotoToCustomerChat && styles.dropoffCheckboxChecked,
                            ]}
                          >
                            {sendPhotoToCustomerChat ? (
                              <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '900' }}>✓</Text>
                            ) : null}
                          </View>
                          <Text style={styles.dropoffChatToggleLabel}>
                            ลูกค้าไม่ได้ลงมารับเอง / ฝากวางไว้ (ส่งรูปถ่ายเข้าแชทลูกค้าอัตโนมัติ)
                          </Text>
                        </TouchableOpacity>

                        {sendPhotoToCustomerChat && (
                          <View style={{ gap: 8, marginTop: 8 }}>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                              {[
                                'วางอาหารไว้ ณ จุดนัดรับเรียบร้อยครับ',
                                'วางไว้ที่โต๊ะ/กล่องใต้ตึกเรียบร้อยครับ',
                                'แขวนไว้ที่รั้วหน้าบ้านเรียบร้อยครับ',
                              ].map((cap) => {
                                const selected = dropoffChatCaption === cap;
                                return (
                                  <TouchableOpacity
                                    key={cap}
                                    onPress={() => setDropoffChatCaption(cap)}
                                    style={[
                                      styles.dropoffCaptionChip,
                                      selected && styles.dropoffCaptionChipActive,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.dropoffCaptionChipText,
                                        selected && { color: '#854D0E' },
                                      ]}
                                    >
                                      {cap}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>

                            {deliveryPhotoUri ? (
                              <TouchableOpacity
                                style={[
                                  styles.sendDropoffChatBtn,
                                  sentDropoffPhotoOrderIdsRef.current.has(
                                    canonicalBundleCustomerChatOrderId || Number(activeOrder.id)
                                  ) && {
                                    backgroundColor: '#DCFCE7',
                                    borderColor: '#16A34A',
                                  },
                                ]}
                                onPress={() => void handleSendDropoffPhotoToChatNow()}
                                disabled={sendingDropoffChat}
                                activeOpacity={0.85}
                              >
                                {sendingDropoffChat ? (
                                  <ActivityIndicator size="small" color="#0F172A" />
                                ) : (
                                  <Text style={styles.sendDropoffChatBtnText}>
                                    {sentDropoffPhotoOrderIdsRef.current.has(
                                      canonicalBundleCustomerChatOrderId || Number(activeOrder.id)
                                    )
                                      ? '✓ ส่งรูปเข้าแชทลูกค้าแล้ว (แตะส่งซ้ำได้)'
                                      : 'ส่งรูปจุดวางของเข้าแชทลูกค้าทันที'}
                                  </Text>
                                )}
                              </TouchableOpacity>
                            ) : (
                              <Text style={{ fontSize: 11.5, color: '#64748B' }}>
                                ถ่ายรูปด้านบนครั้งเดียว ระบบจะใช้ปิดงานและส่งรูปเข้าแชทลูกค้าให้อัตโนมัติ
                              </Text>
                            )}
                          </View>
                        )}
                      </View>
                    )}
                  </View>

                  {/* Customer No-Show / Cannot Contact at Drop-off (3 Calls + 10-Min GPS Wait) */}
                  {!isRideJob && (
                    <View style={styles.noShowRuleCard}>
                      <View style={styles.noShowRuleHeaderRow}>
                        <Text style={styles.noShowRuleTitle}>
                          🛡️ กรณีติดต่อลูกค้าไม่ได้ / ลูกค้าไม่มารับของ
                        </Text>
                      </View>

                      {(isWaitingAtDropoff || dropWaitSeconds > 0 || customerCallCount > 0) && (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 12,
                            backgroundColor: '#FFFFFF',
                            borderWidth: 1,
                            borderColor: '#E2E8F0',
                            borderRadius: 12,
                            padding: 10,
                            marginBottom: 10,
                          }}
                        >
                          <RiderUrgentCountdownRing
                            remainingSec={Math.max(0, 600 - dropWaitSeconds)}
                            totalSec={600}
                            size={52}
                            centerText={formatWaitTimer(dropWaitSeconds)}
                            activeColor={dropWaitSeconds >= 600 ? '#10B981' : '#DC2626'}
                            trackColor={dropWaitSeconds >= 600 ? '#DCFCE7' : '#FEE2E2'}
                          />
                          <View style={{ flex: 1, gap: 4 }}>
                            <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>
                              นับเวลารอหน้าบ้านลูกค้า ({formatWaitTimer(dropWaitSeconds)} / 10:00)
                            </Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              {[1, 2, 3].map((callNum) => {
                                const done = customerCallCount >= callNum;
                                return (
                                  <View
                                    key={`call-dot-${callNum}`}
                                    style={{
                                      paddingHorizontal: 7,
                                      paddingVertical: 2,
                                      borderRadius: 999,
                                      backgroundColor: done ? '#DCFCE7' : '#F1F5F9',
                                      borderWidth: 1,
                                      borderColor: done ? '#16A34A' : '#CBD5E1',
                                    }}
                                  >
                                    <Text
                                      style={{
                                        fontSize: 10.5,
                                        fontWeight: '800',
                                        color: done ? '#166534' : '#64748B',
                                      }}
                                    >
                                      {done ? `✓ สาย ${callNum}` : `สาย ${callNum}`}
                                    </Text>
                                  </View>
                                );
                              })}
                            </View>
                          </View>
                        </View>
                      )}

                      <Text style={styles.noShowRuleDesc}>
                        • <Text style={{ fontWeight: '800', color: '#15803D' }}>ถ้ารับสาย หรือแจ้งในแชทให้วางไว้จุดใดจุดหนึ่ง:</Text> ให้ถ่ายรูปจุดวางของด้านบน แล้วกดปิดงานรับค่ารอบได้เลยทันที{'\n'}
                        • <Text style={{ fontWeight: '800', color: '#B91C1C' }}>ถ้าไม่รับสายและไม่แจ้งในแชท:</Text>{' '}
                        {isParcelJob && !hasMerchantParty
                          ? '(1) กดโทรอย่างน้อย 3 สาย + รอหน้าจุดส่งครบ 10 นาที (เช็ก GPS จริง) ➔ (2) นำพัสดุกลับไปคืนจุดรับพัสดุต้นทาง (เช็ก GPS กลับถึงจุดรับในรัศมี 250 เมตร + ถ่ายรูปคืนพัสดุ) ระบบแจ้งเตือนลูกค้า (1/3, 2/3) และแบนเบอร์อัตโนมัติเมื่อไม่รับสินค้าครบ 3 ครั้งติดต่อกัน (รับของสำเร็จคั่นกลางรีเซ็ตเป็น 0) พร้อมจ่ายค่ารอบให้ไรเดอร์ครบ'
                          : '(1) กดโทรอย่างน้อย 3 สาย + รอหน้าบ้านลูกค้าครบ 10 นาที (เช็ก GPS จริง) ➔ (2) นำอาหารกลับไปที่ร้านค้า (เช็ก GPS กลับถึงร้านในรัศมี 250 เมตร + ถ่ายรูปคืนอาหารให้ร้าน) ระบบแจ้งเตือนลูกค้า (1/3, 2/3) และแบนเบอร์อัตโนมัติเมื่อไม่รับสินค้าครบ 3 ครั้งติดต่อกัน (รับของสำเร็จคั่นกลางรีเซ็ตเป็น 0) พร้อมคืนเงินต้นทุนค่าอาหารที่ไรเดอร์สำรองจ่าย + จ่ายค่ารอบให้ไรเดอร์ครบ'}
                      </Text>

                      {/* Anti-Fake-GPS Warning Banner */}
                      {(isGpsSuspicious || isMockLocation) && (
                        <View
                          style={{
                            backgroundColor: '#FEF2F2',
                            borderWidth: 1.5,
                            borderColor: '#DC2626',
                            borderRadius: 10,
                            padding: 10,
                            marginBottom: 10,
                          }}
                        >
                          <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#B91C1C' }}>
                            🚨 ตรวจพบความผิดปกติของสัญญาณ GPS: {gpsSuspicionReason || 'อาจมีการใช้แอปปลอมพิกัด (Fake GPS)'}
                          </Text>
                        </View>
                      )}

                      {/* 5 Requirements Checklist Status Pills (Strict Real GPS: Customer GPS + 3 Calls + 10 Min Wait + Return Shop GPS + Return Shop Photo) */}
                      <View style={styles.noShowCheckRow}>
                        <View
                          style={[
                            styles.noShowCheckPill,
                            isCustomerGpsArrived
                              ? styles.noShowCheckPillOk
                              : styles.noShowCheckPillPending,
                          ]}
                        >
                          <Text
                            style={[
                              styles.noShowCheckPillText,
                              isCustomerGpsArrived
                                ? styles.noShowCheckPillTextOk
                                : styles.noShowCheckPillTextPending,
                            ]}
                          >
                            📍 1. GPS หน้าบ้าน:{' '}
                            {isCustomerGpsArrived
                              ? 'ถึงจุดส่งจริง ✓'
                              : !effectiveHasLiveGps || distanceToCustomerKm === null
                              ? 'รอสัญญาณ GPS จริง'
                              : `ห่าง ${distanceToCustomerKm} กม.`}
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.noShowCheckPill,
                            customerCallCount >= 3 ? styles.noShowCheckPillOk : styles.noShowCheckPillPending,
                          ]}
                        >
                          <Text
                            style={[
                              styles.noShowCheckPillText,
                              customerCallCount >= 3
                                ? styles.noShowCheckPillTextOk
                                : styles.noShowCheckPillTextPending,
                            ]}
                          >
                            📞 2. โทรหาลูกค้า: {customerCallCount}/3 สาย {customerCallCount >= 3 ? '✓' : ''}
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.noShowCheckPill,
                            dropWaitSeconds >= 600 ? styles.noShowCheckPillOk : styles.noShowCheckPillPending,
                          ]}
                        >
                          <Text
                            style={[
                              styles.noShowCheckPillText,
                              dropWaitSeconds >= 600
                                ? styles.noShowCheckPillTextOk
                                : styles.noShowCheckPillTextPending,
                            ]}
                          >
                            ⏱️ 3. รอหน้าบ้าน: {formatWaitTimer(dropWaitSeconds)} / 10:00 น. {dropWaitSeconds >= 600 ? '✓' : ''}
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.noShowCheckPill,
                            isShopGpsArrived
                              ? styles.noShowCheckPillOk
                              : styles.noShowCheckPillPending,
                          ]}
                        >
                          <Text
                            style={[
                              styles.noShowCheckPillText,
                              isShopGpsArrived
                                ? styles.noShowCheckPillTextOk
                                : styles.noShowCheckPillTextPending,
                            ]}
                          >
                            🏪 4. GPS กลับถึง{isParcelJob && !hasMerchantParty ? 'จุดรับพัสดุต้นทาง' : 'ร้าน'}:{' '}
                            {isShopGpsArrived
                              ? 'ถึงจุดรับจริงแล้ว ✓'
                              : !effectiveHasLiveGps || distanceToShopKm === null
                              ? 'รอสัญญาณ GPS จริง'
                              : `ห่าง ${distanceToShopKm} กม.`}
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.noShowCheckPill,
                            returnShopPhotoUri ? styles.noShowCheckPillOk : styles.noShowCheckPillPending,
                          ]}
                        >
                          <Text
                            style={[
                              styles.noShowCheckPillText,
                              returnShopPhotoUri ? styles.noShowCheckPillTextOk : styles.noShowCheckPillTextPending,
                            ]}
                          >
                            📸 5. รูปคืน{isParcelJob && !hasMerchantParty ? 'พัสดุที่จุดรับต้นทาง' : 'อาหารให้ร้าน'}: {returnShopPhotoUri ? 'ถ่ายรูปแล้ว ✓' : 'รอถ่ายรูป'}
                          </Text>
                        </View>
                      </View>

                      {/* Step 1 Action Buttons: Call Customer & Start 10-Min GPS Timer at Drop-off */}
                      <View style={styles.noShowBtnRow}>
                        <TouchableOpacity
                          style={styles.noShowCallActionBtn}
                          onPress={() =>
                            makePhoneCall(
                              activeOrder?.contact_phone || activeOrder?.customer_phone || '',
                              true
                            )
                          }
                          activeOpacity={0.85}
                        >
                          <Text style={styles.noShowCallActionBtnText}>
                            📞 กดโทรหาลูกค้า (สายที่ {customerCallCount + 1})
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.noShowTimerBtn,
                            isWaitingAtDropoff && styles.noShowTimerBtnRunning,
                          ]}
                          onPress={() => {
                            if (!isCustomerGpsArrived) {
                              showAlert(
                                'ยังไม่สามารถเริ่มจับเวลารอได้ 📍',
                                customerGpsCheck.errorMessage ||
                                  'ต้องเปิด GPS จริงและอยู่หน้าบ้านลูกค้า (ไม่เกิน 150 เมตร) จึงจะเริ่มจับเวลารอ 10 นาทีได้'
                              );
                              return;
                            }
                            startNoShowWaitTimerForActiveOrder();
                          }}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.noShowTimerBtnText}>
                            {isWaitingAtDropoff
                              ? `⏳ กำลังนับเวลารอ (${formatWaitTimer(dropWaitSeconds)})`
                              : '⏱️ เริ่มจับเวลารอ 10 นาที (เช็ก GPS)'}
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {/* Step 2 Action Buttons: Navigate Back to Shop & Take Photo Returning Food to Shop */}
                      <View style={styles.noShowBtnRow}>
                        <TouchableOpacity
                          style={styles.noShowCallActionBtn}
                          onPress={() => handleNavigateTo('shop')}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.noShowCallActionBtnText}>
                            🧭 นำทางกลับไปที่{isParcelJob && !hasMerchantParty ? 'จุดรับพัสดุต้นทาง' : 'ร้านค้า'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.noShowTimerBtn,
                            returnShopPhotoUri ? styles.noShowTimerBtnRunning : null,
                          ]}
                          onPress={handleTakeReturnShopPhoto}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.noShowTimerBtnText}>
                            {returnShopPhotoUri
                              ? `✓ ถ่ายรูปคืน${isParcelJob && !hasMerchantParty ? 'พัสดุ' : 'อาหาร'}แล้ว (ถ่ายใหม่)`
                              : `📸 ถ่ายรูปคืน${isParcelJob && !hasMerchantParty ? 'พัสดุที่จุดรับต้นทาง' : 'อาหารให้ร้าน'}`}
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {returnShopPhotoUri && (
                        <View style={styles.photoPreviewBox}>
                          <Image source={{ uri: returnShopPhotoUri }} style={[styles.photoThumb, { height: 120 }]} resizeMode="cover" />
                        </View>
                      )}

                      <TouchableOpacity
                        style={[
                          styles.returnToShopBtn,
                          (customerCallCount < 3 ||
                            dropWaitSeconds < 600 ||
                            !returnShopPhotoUri ||
                            !isShopGpsArrived ||
                            isGpsSuspicious ||
                            isMockLocation) &&
                            styles.returnToShopBtnDisabled,
                        ]}
                        onPress={handleReturnUnclaimedOrderToShop}
                        disabled={updating}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.returnToShopBtnText}>
                          {customerCallCount >= 3 &&
                          dropWaitSeconds >= 600 &&
                          Boolean(returnShopPhotoUri) &&
                          isShopGpsArrived &&
                          !isGpsSuspicious &&
                          !isMockLocation
                            ? isParcelJob && !hasMerchantParty
                              ? `↩️ ยืนยันคืนพัสดุที่จุดรับพัสดุต้นทาง (แจ้งเตือน/แบนเมื่อครบ 3 ครั้งติด + รับค่ารอบ ฿${activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)})`
                              : activeOrder.payment_method === 'cash' && isParcelJob
                              ? `↩️ ยืนยันคืนพัสดุให้ร้าน (แจ้งเตือน/แบนเมื่อครบ 3 ครั้งติด + คืนทุน ฿${Math.min(500, Math.max(0, Number(activeOrder.subtotal) || Math.max(0, Number(activeOrder.total_amount || 0) - (activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)))))} + รับค่ารอบ ฿${activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)})`
                              : activeOrder.payment_method === 'cash'
                              ? `↩️ ยืนยันคืนอาหารให้ร้าน (แจ้งเตือน/แบนเมื่อครบ 3 ครั้งติด + ชดเชยร้านค้า + รับค่ารอบ ฿${activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)})`
                              : `↩️ ยืนยันคืนอาหารให้ร้าน (แจ้งเตือน/แบนเมื่อครบ 3 ครั้งติด + รับค่ารอบ ฿${activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)})`
                            : `🔒 ยืนยันคืน${isParcelJob && !hasMerchantParty ? 'พัสดุที่จุดรับพัสดุต้นทาง' : 'อาหารให้ร้าน'} (ต้องครบ: GPS จริง + โทร 3 สาย + รอ 10 นาที + GPS กลับถึง${isParcelJob && !hasMerchantParty ? 'จุดรับพัสดุต้นทาง' : 'ร้าน'} + ถ่ายรูปคืน${isParcelJob && !hasMerchantParty ? 'พัสดุ' : 'อาหาร'})`}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {/* Payment Collection Info Card for Rider */}
                  <View style={styles.riderPaymentCollectCard}>
                    {activeOrder.payment_method === 'cash' ? (
                      <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={styles.riderPaymentCollectTitle}>
                            {isMultiStopBundle
                              ? `💵 เก็บเงินสดลูกค้าชุดงานพ่วง (${activeBundleSiblings.length} ร้าน)`
                              : '💵 เก็บเงินสดลูกค้าหน้างาน'}
                          </Text>
                          <Text style={styles.riderPaymentCollectAmount}>
                            ฿{isMultiStopBundle ? bundleCombinedCashTotal : activeOrder.total_amount}
                          </Text>
                        </View>
                        {isRideJob ? (
                          <Text style={styles.riderPaymentCollectSub}>
                            • เก็บเงินสด ฿{activeOrder.total_amount} จากลูกค้าโดยตรง (ระบบหักเครดิตเฉพาะค่าระบบลูกค้า ฿{activeOrder.platform_fee ?? 2})
                          </Text>
                        ) : isMultiStopBundle ? (
                          <Text style={styles.riderPaymentCollectSub}>
                            • ชุดงานพ่วง {activeBundleSiblings.length} ร้าน รวมเก็บเงินสด ฿{bundleCombinedCashTotal} (ร้านนี้ ฿{activeOrder.total_amount}) — ไม่ต้องควักเงินสดจ่ายร้านค้า!
                          </Text>
                        ) : (
                          <Text style={styles.riderPaymentCollectSub}>
                            • ไม่ต้องควักเงินสดจ่ายร้านค้า! ระบบหักเครดิต ฿{Math.round(((Number(activeOrder.subtotal) || 0) + Number(activeOrder.platform_fee ?? 2)) * 100) / 100} (ค่าอาหาร+ค่าระบบลูกค้า) และโอนให้ร้านตามรอบ T+1
                          </Text>
                        )}
                        <Text style={styles.riderPaymentCollectFee}>
                          • เก็บเงินสดลูกค้า ฿{isMultiStopBundle ? bundleCombinedCashTotal : activeOrder.total_amount} เต็มมือ — สุทธิรับค่ารอบเต็ม 100% (฿{isMultiStopBundle ? bundleCombinedPayout : activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)} • ไม่มีหักค่าระบบไรเดอร์ 0฿)
                        </Text>
                      </View>
                    ) : activeOrder.payment_status === 'paid' ? (
                      <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={styles.riderPaymentCollectTitle}>👛 ลูกค้าชำระผ่านระบบแล้ว</Text>
                          <Text style={styles.riderPaymentCollectAmount}>
                            +฿{isMultiStopBundle ? bundleCombinedPayout : activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)}
                          </Text>
                        </View>
                        <Text style={styles.riderPaymentCollectSub}>
                          • ไม่ต้องเก็บเงินจากลูกค้า ค่ารอบ ฿{isMultiStopBundle ? bundleCombinedPayout : activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)} จะเข้ากระเป๋าเงินรอถอนอัตโนมัติ
                        </Text>
                      </View>
                    ) : (
                      <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={[styles.riderPaymentCollectTitle, { color: '#B45309' }]}>
                            ⏳ รอลูกค้าชำระพร้อมเพย์ QR ในแอป
                          </Text>
                          <Text style={[styles.riderPaymentCollectAmount, { color: '#B45309' }]}>
                            ฿{isMultiStopBundle ? bundleCombinedCashTotal : activeOrder.total_amount}
                          </Text>
                        </View>
                        <Text style={[styles.riderPaymentCollectSub, { color: '#92400E' }]}>
                          • ลูกค้าเลือกชำระผ่าน QR แต่ยังไม่ได้ยืนยันสลิป กรุณาแจ้งลูกค้าสแกนจ่ายในแอปลูกค้าก่อนรับ/ส่งมอบของ (ห้ามรับเงินสดเข้าตัวเอง)
                        </Text>
                      </View>
                    )}
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.mainStepBtn,
                      {
                        backgroundColor:
                          isMultiStopBundle && unpickedBundleStops.length > 0
                            ? '#E2E8F0'
                            : isRideJob || effectiveDeliveryPhotoUri
                            ? '#FACC15'
                            : '#E2E8F0',
                        marginTop: 10,
                      },
                    ]}
                    onPress={() => handleUpdateStatus('delivered')}
                    disabled={updating || (isMultiStopBundle && unpickedBundleStops.length > 0)}
                  >
                    {updating ? (
                      <ActivityIndicator color="#000000" />
                    ) : (
                      <Text
                        style={[
                          styles.mainStepText,
                          ((isMultiStopBundle && unpickedBundleStops.length > 0) ||
                            (!isRideJob && !effectiveDeliveryPhotoUri)) && { color: '#475569' },
                        ]}
                      >
                        {isMultiStopBundle && unpickedBundleStops.length > 0
                          ? 'กรุณารับอาหารให้ครบทุกร้านก่อนส่งมอบ'
                          : isRideJob
                          ? '🏁 ส่งผู้โดยสารถึงจุดหมายแล้ว (ปิดงาน รับ ฿' + (activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)) + ')'
                          : effectiveDeliveryPhotoUri
                          ? isParcelJob
                            ? '📦 ส่งพัสดุด่วนถึงผู้รับเรียบร้อยแล้ว (ปิดงาน รับ ฿' + (isMultiStopBundle ? bundleCombinedPayout : activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)) + ')'
                            : isMultiStopBundle
                            ? '✨ ส่งชุดงานพ่วง ' + activeBundleSiblings.length + ' ร้านถึงลูกค้าแล้ว (ปิดงาน รับรวม ฿' + bundleCombinedPayout + ')'
                            : '✨ ส่งสินค้าถึงลูกค้าเรียบร้อยแล้ว (ปิดงาน รับ ฿' + (activeOrder.rider_payout || calculateOrderFallbackFee(activeOrder)) + ')'
                          : '📷 ถ่ายรูปส่งงานก่อนจึงจะปิดงานได้ (บังคับทุกออเดอร์ส่งของ)'}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {renderLaundryActiveLegsSection()}

          {/* Rule #26: Rider Cancel & Re-Queue Job with Mandatory Reason */}
          {activeOrder && activeOrder.status === 'rider_assigned' && (
            <TouchableOpacity
              style={{
                marginTop: 14,
                backgroundColor: '#FFF7ED',
                borderWidth: 1.5,
                borderColor: '#FDBA74',
                borderRadius: 12,
                paddingVertical: 12,
                paddingHorizontal: 16,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
              onPress={() => setShowRiderCancelModal(true)}
              activeOpacity={0.85}
            >
              <Text style={{ fontSize: 16 }}>🔄</Text>
              <Text style={{ color: '#C2410C', fontSize: 13.5, fontWeight: '800' }}>
                ขอยกเลิกงาน (ระบุเหตุผลเพื่อส่งต่อไรเดอร์ท่านอื่น)
              </Text>
            </TouchableOpacity>
          )}

          {/* Emergency / Report Issue for this delivery job */}
          {activeOrder && (
            <TouchableOpacity
              style={{
                marginTop: 10,
                marginBottom: 20,
                backgroundColor: '#FEF2F2',
                borderWidth: 1.5,
                borderColor: '#FECACA',
                borderRadius: 12,
                paddingVertical: 12,
                paddingHorizontal: 16,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
              onPress={() => setReportModalVisible(true)}
              activeOpacity={0.8}
            >
              <Text style={{ fontSize: 16 }}>⚠️</Text>
              <Text style={{ color: '#DC2626', fontSize: 14, fontWeight: '800' }}>
                แจ้งปัญหา / ประสานงานด่วน (ออเดอร์ #{activeOrder.order_no || activeOrder.id})
              </Text>
            </TouchableOpacity>
          )}
          <View style={{ height: sheetBottomPad }} />
        </ScrollView>
      )}

      {/* Rider Cancel Job Modal (Mandatory Reason + Auto-Requeue to Next Rider) */}
      <Modal
        visible={showRiderCancelModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowRiderCancelModal(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 20,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 420,
              backgroundColor: '#FFFFFF',
              borderRadius: 16,
              padding: 20,
            }}
          >
            <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>
              🔄 ขอยกเลิกงานและส่งต่อให้ไรเดอร์อื่น
            </Text>
            <Text style={{ fontSize: 12.5, color: '#475569', marginTop: 6, lineHeight: 18 }}>
              • ไรเดอร์ต้องระบุเหตุผลตามความจริงทุกครั้ง (ไม่ได้รับค่ารอบสำหรับงานที่ยกเลิก){'\n'}
              • หากร้านค้าทำอาหารแล้ว ระบบจะส่งงานนี้ให้ไรเดอร์ท่านอื่นรับช่วงต่อทันทีโดยไม่ยกเลิกออเดอร์ร้านค้า
            </Text>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
              {['รถเสีย / ยางรั่ว', 'เหตุฉุกเฉินส่วนตัว', 'ฝนตกหนัก/ถนนขาด', 'ร้านค้ารอนานเกินไป'].map((preset) => (
                <TouchableOpacity
                  key={preset}
                  onPress={() => setRiderCancelReason(preset)}
                  style={{
                    backgroundColor: riderCancelReason === preset ? '#FEF3C7' : '#F1F5F9',
                    borderWidth: 1,
                    borderColor: riderCancelReason === preset ? '#F59E0B' : '#CBD5E1',
                    borderRadius: 999,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#0F172A' }}>{preset}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={{
                borderWidth: 1.5,
                borderColor: '#CBD5E1',
                borderRadius: 10,
                padding: 12,
                marginTop: 12,
                fontSize: 14,
                color: '#0F172A',
                minHeight: 72,
                textAlignVertical: 'top',
              }}
              placeholder="พิมพ์เหตุผลที่ขอยกเลิกงาน (บังคับอย่างน้อย 3 ตัวอักษร)..."
              placeholderTextColor="#94A3B8"
              multiline
              value={riderCancelReason}
              onChangeText={setRiderCancelReason}
            />

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: '#F1F5F9',
                  borderRadius: 10,
                  paddingVertical: 12,
                  alignItems: 'center',
                }}
                onPress={() => setShowRiderCancelModal(false)}
                disabled={cancellingJob}
              >
                <Text style={{ fontWeight: '800', color: '#475569' }}>ปิดหน้าต่าง</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1.3,
                  backgroundColor: '#EA580C',
                  borderRadius: 10,
                  paddingVertical: 12,
                  alignItems: 'center',
                }}
                onPress={handleConfirmRiderCancelJob}
                disabled={cancellingJob}
              >
                {cancellingJob ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={{ fontWeight: '800', color: '#FFFFFF' }}>ยืนยันส่งต่องาน</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Direct In-App Live Camera Modal for Instant Photo Capture */}
      <LiveCameraModal
        visible={cameraModalVisible}
        onClose={() => setCameraModalVisible(false)}
        onCapture={handleCameraCaptured}
        confirmButtonText={
          cameraModalTarget === 'pickup' && activeOrder?.status === 'rider_assigned'
            ? '✅ ยืนยันรับของ & นำทางไปลูกค้า'
            : '✅ ยืนยันใช้รูปนี้'
        }
        title={
          cameraModalTarget === 'pickup'
            ? isParcelJob
              ? '📸 ถ่ายรูปยืนยันการรับพัสดุ'
              : '📸 ถ่ายรูปยืนยันการรับสินค้าที่ร้าน'
            : cameraModalTarget === 'return_shop'
            ? '📸 ถ่ายรูปยืนยันการนำสินค้ากลับไปคืนร้านค้า'
            : '📸 ถ่ายรูปยืนยันการส่งมอบของให้ลูกค้า'
        }
        subtitle={
          cameraModalTarget === 'pickup'
            ? isParcelJob
              ? 'จัดวางพัสดุที่รับจากผู้ส่งให้อยู่ในกรอบภาพ'
              : 'จัดวางถุงสินค้าหรืออาหารที่ได้รับจากร้านค้าให้อยู่ในกรอบภาพ'
            : cameraModalTarget === 'return_shop'
            ? 'ถ่ายภาพขณะส่งมอบอาหารคืนให้ร้านค้า เพื่อเป็นหลักฐานให้แพลตฟอร์มโอนคืนทุนค่าอาหารที่สำรองจ่ายและจ่ายค่ารอบ'
            : 'ถ่ายภาพอาหารหรือสินค้าที่ส่งมอบถึงมือลูกค้า หรือวางไว้ ณ จุดที่ลูกค้าแจ้งในแชท เพื่อเป็นหลักฐานปิดงาน'
        }
      />

      {/* Report Issue Modal */}
      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => setReportModalVisible(false)}
        reporterRole="rider"
        reporterId={riderId}
        reporterName={profile?.full_name || 'ไรเดอร์ DUMRI'}
        reporterPhone={profile?.phone || ''}
        orderId={activeOrder?.id ?? null}
        orderNo={activeOrder?.order_no ?? null}
        merchantId={activeOrder?.merchant_id ?? null}
        merchantName={activeOrder?.merchant_profiles?.shop_name || activeOrder?.shop_name || null}
        riderId={riderId}
        riderName={profile?.full_name || 'ไรเดอร์ DUMRI'}
        addressText={activeOrder?.drop_address || activeOrder?.shop_address || null}
        lat={activeOrder?.drop_lat || activeOrder?.pickup_lat || undefined}
        lng={activeOrder?.drop_lng || activeOrder?.pickup_lng || undefined}
      />

      <PartnerHelpGuideModal
        visible={helpGuideVisible}
        onClose={() => setHelpGuideVisible(false)}
        audience="rider"
        onContactSupport={() => {
          switchModalSafely(
            () => setHelpGuideVisible(false),
            () => setReportModalVisible(true)
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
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
  headerTitle: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: '900',
  },
  headerQueueBadge: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 1,
  },
  toggleModeBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  toggleModeBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  toggleModeText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  toggleModeTextActive: {
    color: '#000000',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  loadingText: {
    color: '#64748B',
    fontSize: 13,
    marginTop: 10,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 30,
    backgroundColor: '#FFFFFF',
  },
  emptyIcon: {
    fontSize: 54,
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  browseJobsBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
  },
  browseJobsText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  container: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },

  /* QUEUE MODE STYLES */
  queueSummaryCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    gap: 12,
  },
  queueSummaryTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  queueSummaryTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  queueSummarySub: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 3,
    lineHeight: 16,
  },
  queuePayoutBadge: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  queuePayoutLabel: {
    color: '#16A34A',
    fontSize: 10,
    fontWeight: '700',
  },
  queuePayoutAmount: {
    color: '#15803D',
    fontSize: 18,
    fontWeight: '900',
    marginVertical: 1,
  },
  queuePayoutTag: {
    color: '#B45309',
    fontSize: 9,
    fontWeight: '800',
  },

  /* QUEUE JOB CARD STYLES */
  queueJobCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  queueJobCardActive: {
    borderColor: '#FACC15',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 3,
  },
  queueCardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  queueNumberBadge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  queueNumberText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '900',
  },
  queueStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    flex: 1,
  },
  queueStatusAssigned: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  queueStatusPickedUp: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  queueStatusDelivering: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  queueStatusText: {
    fontSize: 11,
    fontWeight: '800',
    textAlign: 'center',
  },
  queueCardPayoutBox: {
    alignItems: 'flex-end',
  },
  queueCardPayoutVal: {
    color: '#15803D',
    fontSize: 16,
    fontWeight: '900',
  },
  queueCardPayoutSub: {
    color: '#64748B',
    fontSize: 10,
  },
  queueOrderNoText: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '600',
  },
  queueStopsContainer: {
    backgroundColor: '#F7F7F5',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    padding: 10,
    gap: 6,
  },
  queueStopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  queueStopTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  queueStopAddr: {
    color: '#64748B',
    fontSize: 11,
    flex: 1,
  },
  queueStopDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 2,
  },
  queueMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  queueMetaText: {
    color: '#64748B',
    fontSize: 11,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  queueMetaDistance: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '700',
  },
  queuePhotoTagsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  queuePhotoTag: {
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  queuePhotoTagDone: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  queueEnterJobBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueEnterJobText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },

  /* DETAIL MODE TOP NAV */
  detailNavTopBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
    gap: 10,
  },
  detailNavTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backToQueueBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    gap: 4,
  },
  backToQueueText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  currentQueueBadge: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  currentQueueBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },
  queueSwitcherScrollView: {
    flexDirection: 'row',
  },
  queueSwitcherPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    marginRight: 8,
  },
  queueSwitcherPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  queueSwitcherPillText: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
  },
  queueSwitcherPillTextActive: {
    color: '#000000',
    fontWeight: '900',
  },

  /* SINGLE JOB DETAIL STYLES */
  statusBanner: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    alignItems: 'center',
  },
  statusBannerSub: {
    color: '#854D0E',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  statusBannerTitle: {
    color: '#713F12',
    fontSize: 18,
    fontWeight: '900',
    marginVertical: 4,
  },
  statusOrderNo: {
    color: '#854D0E',
    fontSize: 13,
    fontWeight: '600',
  },
  payoutCard: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    alignItems: 'center',
  },
  payoutCardLabel: {
    color: '#16A34A',
    fontSize: 12,
    fontWeight: '700',
  },
  payoutCardValue: {
    color: '#15803D',
    fontSize: 32,
    fontWeight: '900',
    marginVertical: 4,
  },
  payoutCardSub: {
    color: '#166534',
    fontSize: 11,
  },
  pointCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
  },
  pointHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  pointBadgeGreen: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pointBadgeRed: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pointBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  pointTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  pointAddress: {
    color: '#334155',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 6,
  },
  pointDetail: {
    color: '#64748B',
    fontSize: 12,
  },
  actionBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  callBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 10,
    gap: 6,
  },
  callBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  navBtn: {
    flex: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 10,
    gap: 6,
  },
  navBtnActiveShop: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  navBtnActiveShopText: {
    color: '#000000',
    fontWeight: '900',
  },
  navBtnActiveCustomer: {
    backgroundColor: '#16A34A',
    borderColor: '#16A34A',
  },
  navBtnActiveCustomerText: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
  navBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  itemsCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  itemsTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 10,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    gap: 8,
  },
  itemDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FACC15',
  },
  itemName: {
    color: '#0F172A',
    fontSize: 13,
    flex: 1,
  },
  itemQty: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '700',
  },
  itemNote: {
    color: '#64748B',
    fontSize: 12,
    fontStyle: 'italic',
    marginLeft: 4,
  },
  actionCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
  },
  mainStepBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  mainStepText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
  mainActionBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  mainActionText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
  secondaryActionBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryActionText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '700',
  },
  adminMessageBanner: {
    backgroundColor: '#FEF9C3',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#FACC15',
    gap: 6,
  },
  adminMessageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  adminMessageTitle: {
    color: '#854D0E',
    fontSize: 12,
    fontWeight: '800',
  },
  adminDismissBtn: {
    backgroundColor: '#FDE047',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  adminDismissText: {
    color: '#713F12',
    fontSize: 11,
    fontWeight: '700',
  },
  adminMessageBody: {
    color: '#713F12',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  adminMessageMeta: {
    color: '#854D0E',
    fontSize: 11,
  },
  notifyApproachingBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#FACC15',
  },
  notifyApproachingBtnActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#16A34A',
  },
  notifyApproachingText: {
    color: '#854D0E',
    fontSize: 14,
    fontWeight: '800',
  },
  notifyApproachingTextActive: {
    color: '#15803D',
  },
  autoGpsNoticeCard: {
    backgroundColor: '#F0FDF4',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#BBF7D0',
  },
  autoGpsNoticeCardActive: {
    backgroundColor: '#DCFCE7',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#86EFAC',
  },
  autoGpsNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  autoGpsPulsingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#0284C7',
  },
  autoGpsNoticeTitle: {
    color: '#0369A1',
    fontSize: 13,
    fontWeight: '800',
  },
  autoGpsNoticeTitleActive: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '800',
  },
  autoGpsNoticeSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
    lineHeight: 16,
  },
  autoGpsNoticeSubActive: {
    color: '#166534',
    fontSize: 11,
    marginTop: 2,
    lineHeight: 16,
  },
  autoGpsNoticeTag: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  autoGpsNoticeTagText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },

  /* PHOTO CAPTURE STYLES */
  photoCaptureCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  photoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  photoHeaderTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  photoStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  photoStatusText: {
    fontSize: 11,
    fontWeight: '800',
  },
  photoStatusBadgeRequired: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  photoStatusTextRequired: {
    color: '#DC2626',
    fontSize: 11,
    fontWeight: '800',
  },
  photoStatusBadgeDone: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  photoStatusTextDone: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },
  photoHeaderSub: {
    color: '#64748B',
    fontSize: 12,
    marginBottom: 6,
  },
  cameraActionBtn: {
    borderWidth: 2,
    borderColor: '#FACC15',
    borderStyle: 'dashed',
    borderRadius: 12,
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    gap: 4,
  },
  cameraActionText: {
    color: '#854D0E',
    fontSize: 14,
    fontWeight: '800',
  },
  cameraActionSub: {
    color: '#64748B',
    fontSize: 11,
  },
  photoPreviewBox: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#86EFAC',
    padding: 8,
    gap: 8,
    alignItems: 'center',
  },
  photoThumb: {
    width: '100%',
    height: 190,
    borderRadius: 8,
  },
  retakeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
  },
  retakeBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  riderPaymentCollectCard: {
    backgroundColor: '#FEF9C3',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    gap: 4,
  },
  riderPaymentCollectTitle: {
    fontSize: 13.5,
    color: '#854D0E',
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  riderPaymentCollectAmount: {
    fontSize: 16,
    color: '#15803D',
    fontWeight: '900',
    flexShrink: 0,
  },
  riderPaymentCollectSub: {
    fontSize: 11.5,
    color: '#713F12',
    marginTop: 2,
  },
  riderPaymentCollectFee: {
    fontSize: 11,
    color: '#854D0E',
    marginTop: 1,
    fontWeight: '600',
  },
  noShowRuleCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    gap: 8,
  },
  noShowRuleHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  noShowRuleTitle: {
    fontSize: 13.5,
    color: '#92400E',
    fontWeight: '900',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  noShowRuleDesc: {
    fontSize: 12,
    color: '#78350F',
    lineHeight: 18,
  },
  noShowCheckRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  noShowCheckPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  noShowCheckPillOk: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  noShowCheckPillPending: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FCD34D',
  },
  noShowCheckPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  noShowCheckPillTextOk: {
    color: '#15803D',
  },
  noShowCheckPillTextPending: {
    color: '#B45309',
  },
  noShowBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  noShowCallActionBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noShowCallActionBtnText: {
    fontSize: 12,
    color: '#92400E',
    fontWeight: '800',
  },
  noShowTimerBtn: {
    flex: 1,
    backgroundColor: '#FEF3C7',
    borderWidth: 1.5,
    borderColor: '#D97706',
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noShowTimerBtnRunning: {
    backgroundColor: '#DCFCE7',
    borderColor: '#16A34A',
  },
  noShowTimerBtnText: {
    fontSize: 12,
    color: '#78350F',
    fontWeight: '800',
  },
  returnToShopBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  returnToShopBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  returnToShopBtnText: {
    fontSize: 12.5,
    color: '#FFFFFF',
    fontWeight: '900',
    textAlign: 'center',
  },
  gmapsHubCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: '#BBF7D0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
    gap: 10,
  },
  gmapsTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  gmapsLiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#16A34A',
  },
  gmapsGpsTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#15803D',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  gmapsGpsSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
  },
  gmapsRefreshBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  gmapsRefreshText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  gmapsLegRow: {
    flexDirection: 'row',
    gap: 8,
  },
  gmapsLegPill: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 11,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  gmapsLegPillActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#EAB308',
  },
  gmapsLegPillLocked: {
    opacity: 0.65,
  },
  gmapsLegTag: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#475569',
  },
  gmapsLegName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
  },
  gmapsDestBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  gmapsDestLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0369A1',
  },
  gmapsDestAddress: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
    lineHeight: 19,
  },
  gmapsDestCoords: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 3,
  },
  gmapsEtaBadge: {
    backgroundColor: '#137333',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
    minWidth: 68,
  },
  gmapsEtaMin: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  gmapsEtaKm: {
    color: '#DCFCE7',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 1,
  },
  gmapsLaunchBtn: {
    backgroundColor: '#137333',
    borderRadius: 13,
    paddingVertical: 14,
    paddingHorizontal: 14,
    alignItems: 'center',
    shadowColor: '#137333',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 4,
  },
  gmapsLaunchBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '900',
    textAlign: 'center',
  },
  gmapsLaunchBtnSub: {
    color: '#DCFCE7',
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 3,
    textAlign: 'center',
  },
  dropoffChatBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  dropoffChatAlert: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 8,
  },
  dropoffChatAlertText: {
    fontSize: 12,
    color: '#92400E',
    fontWeight: '700',
    lineHeight: 17,
  },
  dropoffChatToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dropoffCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.8,
    borderColor: '#94A3B8',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropoffCheckboxChecked: {
    backgroundColor: '#16A34A',
    borderColor: '#16A34A',
  },
  dropoffChatToggleLabel: {
    flex: 1,
    fontSize: 12.5,
    color: '#0F172A',
    fontWeight: '700',
    lineHeight: 18,
  },
  dropoffCaptionChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  dropoffCaptionChipActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  dropoffCaptionChipText: {
    fontSize: 11.5,
    color: '#334155',
    fontWeight: '600',
  },
  sendDropoffChatBtn: {
    backgroundColor: '#FACC15',
    borderWidth: 1.5,
    borderColor: '#EAB308',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  sendDropoffChatBtnText: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '800',
  },
});
