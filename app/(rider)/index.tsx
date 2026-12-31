import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  View,
  Text,
  StyleSheet,
  Switch,
  TouchableOpacity,
  ScrollView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Modal,
  Image,
  Linking,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { supabase } from '../../src/lib/supabase';
import {
  DemoStore,
  type DemoOrder,
} from '../../src/services/demoStore';
import {
  canAcceptBundleSlots,
  computeRiderWorkloadSlots,
} from '../../src/utils/riderWorkload';
import { FleetService, DispatchMessage } from '../../src/services/fleetService';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { AnimatedBellBadge, RiderUrgentCountdownRing } from '../../src/components/DumriNumberMotions';
import { GrabVehicleIcon } from '../../src/components/GrabVehicleIcon';
import { ServiceTileSvgIcon } from '../../src/components/CustomerGrabIcons';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { LaundryService, type LaundryOrder } from '../../src/services/laundryService';
import { useRiderLocation, syncRiderLocationOnWakeup } from '../../src/utils/riderLocation';
import { resolveRiderJobPhase } from '../../src/utils/gpsTrackingPolicy';
import { calculateDistanceKm } from '../../src/utils/pricing';
import { showAlert } from '../../src/utils/alert';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { launchGoogleMapsGpsNavigation } from '../../src/utils/navigationHelper';
import { showQuickToast } from '../../src/components/QuickToastHost';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import {
  OrderVoiceAlertService,
  ALERT_RIDER_READY_VOICE_TEXT,
} from '../../src/services/orderVoiceAlertService';
import { subscribeToUserNotifications } from '../../src/services/notificationService';
import {
  checkAlertReadiness,
  type AlertReadinessState,
} from '../../src/services/alertReadinessService';
import { AlertReadinessGateModal } from '../../src/components/AlertReadinessGateModal';
import { RiderProfileService } from '../../src/services/riderProfileService';
import {
  RiderCreditWalletService,
  type RiderCreditWalletSnapshot,
} from '../../src/services/riderCreditWalletService';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import {
  formatClockHHMM,
  formatScheduledTimeThai,
  isScheduledOrderReadyForRiderDispatch,
} from '../../src/utils/scheduledOrder';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';
import type { AppRole, RiderProfile } from '../../src/types/database.types';

type AvailableJob = {
  id: number;
  order_type?: 'food' | 'ride' | 'parcel' | 'express' | string;
  service_type?: string;
  vehicle_type?: 'bike' | 'car' | string;
  order_no: string | null;
  shop_name: string;
  shop_address: string;
  shop_lat: number;
  shop_lng: number;
  drop_zone: string;
  distance_km: number;
  rider_to_shop_km?: number;
  rider_payout: number;
  total_amount: number;
  subtotal?: number;
  platform_fee?: number;
  payment_method: string;
  item_count: number;
  ready_at: string;
  is_scheduled?: boolean;
  scheduled_for?: string;
  rider_dispatch_at?: string;
  required_credit?: number;
  can_accept_now?: boolean;
  shortfall_amount?: number;
  dispatch_wave?: number;
  wave2_opens_at?: string | null;
  bundle_shop_count?: number;
};

type RiderJobBoardSnapshot = {
  availableOrders: AvailableJob[];
  activeOrders: DemoOrder[];
  laundryLegs: Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>;
  laundryOpenJobs: Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>;
  activeJobsCount: number;
  riderReview: { average: number; count: number };
  creditSnapshot: RiderCreditWalletSnapshot | null;
};

const riderJobBoardCache = new Map<number, RiderJobBoardSnapshot>();
registerScreenCacheClearer('riderJobBoardCache', () => {
  riderJobBoardCache.clear();
});

export default function RiderHomeScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(16);
  const riderId = Number(profile?.id || 0);
  const initialBoardSnap = riderId > 0 ? riderJobBoardCache.get(riderId) : undefined;
  const scrollRef = useRef<any>(null);

  // Initialize from synchronous localStorage on web if available, otherwise start as false (offline)
  // to guarantee it NEVER forcibly opens jobs upon page reload or refresh
  const [isOnlineHydrated, setIsOnlineHydrated] = useState<boolean>(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem('dumri_rider_is_online') !== null;
    }
    return false;
  });
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem('dumri_rider_is_online');
      if (stored !== null) {
        return stored === 'true';
      }
    }
    return false;
  });
  const isOnlineRef = useRef<boolean>(isOnline);
  isOnlineRef.current = isOnline;

  const [loading, setLoading] = useState(!initialBoardSnap);
  const [updating, setUpdating] = useState(false);
  const [readinessGateVisible, setReadinessGateVisible] = useState(false);
  const [readinessState, setReadinessState] = useState<AlertReadinessState | null>(null);
  const pendingGoOnlineRef = useRef(false);
  const [jobs, setJobs] = useState<AvailableJob[]>(initialBoardSnap?.availableOrders ?? []);
  const [waveNowMs, setWaveNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!jobs.some((j) => j.dispatch_wave === 1)) return;
    const t = setInterval(() => setWaveNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [jobs]);
  const [refreshing, setRefreshing] = useState(false);
  const [acceptingId, setAcceptingId] = useState<number | null>(null);
  const [incomingJobAlert, setIncomingJobAlert] = useState<AvailableJob | null>(null);
  const [foodReadyAlert, setFoodReadyAlert] = useState<{
    id: number;
    order_no: string;
    shop_name: string;
  } | null>(null);
  const [activeOngoingJob, setActiveOngoingJob] = useState<DemoOrder | null>(
    initialBoardSnap?.activeOrders?.[0] ?? null
  );
  const [activeRiderOrders, setActiveRiderOrders] = useState<DemoOrder[]>(
    initialBoardSnap?.activeOrders ?? []
  );
  const [activeJobsCount, setActiveJobsCount] = useState<number>(
    initialBoardSnap?.activeJobsCount ?? 0
  );
  const [riderReview, setRiderReview] = useState<{ average: number; count: number }>(
    initialBoardSnap?.riderReview ?? {
      average: 0,
      count: 0,
    }
  );
  const [creditSnapshot, setCreditSnapshot] = useState<RiderCreditWalletSnapshot | null>(
    initialBoardSnap?.creditSnapshot ?? null
  );
  const creditSnapshotRef = useRef<RiderCreditWalletSnapshot | null>(creditSnapshot);
  creditSnapshotRef.current = creditSnapshot;

  const updateBoardCache = useCallback(
    (patch: Partial<RiderJobBoardSnapshot>) => {
      if (!riderId) return;
      const prev = riderJobBoardCache.get(riderId);
      riderJobBoardCache.set(riderId, {
        availableOrders: patch.availableOrders ?? prev?.availableOrders ?? [],
        activeOrders: patch.activeOrders ?? prev?.activeOrders ?? [],
        laundryLegs: patch.laundryLegs ?? prev?.laundryLegs ?? [],
        laundryOpenJobs: patch.laundryOpenJobs ?? prev?.laundryOpenJobs ?? [],
        activeJobsCount: patch.activeJobsCount ?? prev?.activeJobsCount ?? 0,
        riderReview: patch.riderReview ?? prev?.riderReview ?? { average: 0, count: 0 },
        creditSnapshot:
          patch.creditSnapshot !== undefined ? patch.creditSnapshot : prev?.creditSnapshot ?? null,
      });
    },
    [riderId]
  );

  const refreshCreditSnapshot = useCallback(async () => {
    if (!riderId) return null;
    try {
      const snap = await RiderCreditWalletService.getCreditWallet(riderId);
      creditSnapshotRef.current = snap;
      setCreditSnapshot(snap);
      updateBoardCache({ creditSnapshot: snap });
      if (snap?.isDebtOverdue) {
        isOnlineRef.current = false;
        setIsOnline(false);
        AsyncStorage.setItem('dumri_rider_is_online', 'false').catch(() => {});
        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem('dumri_rider_is_online', 'false');
        }
      }
      return snap;
    } catch {
      return null;
    }
  }, [riderId, updateBoardCache]);

  const skipInitialFocusRef = useRef<number>(0);

  useFocusEffect(
    useCallback(() => {
      if (!riderId) return;
      if (skipInitialFocusRef.current !== riderId) {
        skipInitialFocusRef.current = riderId;
        return;
      }
      // Re-sync online status toggled in Profile tab (or elsewhere) immediately on focus
      AsyncStorage.getItem('dumri_rider_is_online')
        .then((stored) => {
          if (stored !== null) {
            const nextOnline = stored === 'true';
            const changed = nextOnline !== isOnlineRef.current;
            isOnlineRef.current = nextOnline;
            setIsOnline(nextOnline);
            setIsOnlineHydrated(true);
            if (changed) {
              void OrderVoiceAlertService.setRiderOnline(nextOnline);
              if (nextOnline) {
                loadAvailableJobsRef.current();
              } else {
                setJobs([]);
                setLaundryOpenJobs([]);
                setIncomingJobAlert(null);
              }
            }
          }
        })
        .catch(() => {});
      DemoStore.getRiderReviewSummary(riderId)
        .then((rev) => setRiderReview({ average: rev.average, count: rev.count }))
        .catch(() => {});
      RiderProfileService.getRiderProfile(riderId)
        .then((res) => {
          if (res?.profile) {
            setRiderProfile(res.profile);
            const dual =
              res.profile.vehicle_type === 'dual' ||
              Boolean(res.profile.motorcycle_plate && res.profile.car_plate);
            const mode: 'motorcycle' | 'car' =
              res.profile.active_vehicle_type === 'car' ||
              (!dual && res.profile.vehicle_type === 'car')
                ? 'car'
                : 'motorcycle';
            setActiveVehicle(mode);
            AsyncStorage.getItem('dumri_rider_is_online')
              .then((stored) => {
                if (stored === null && typeof res.profile.is_online === 'boolean') {
                  const nextOnline = res.profile.is_online;
                  isOnlineRef.current = nextOnline;
                  setIsOnline(nextOnline);
                  setIsOnlineHydrated(true);
                  void OrderVoiceAlertService.setRiderOnline(nextOnline);
                  if (nextOnline) {
                    loadAvailableJobsRef.current();
                  }
                }
              })
              .catch(() => {});
          }
        })
        .catch(() => {});
      void refreshCreditSnapshot();
    }, [riderId, refreshCreditSnapshot])
  );
  const activeJobsCountRef = useRef<number>(0);
  const dismissedJobIds = useRef<Set<number>>(new Set());
  const acceptedJobIdsRef = useRef<Set<number>>(new Set());
  const incomingJobAlertRef = useRef<AvailableJob | null>(null);

  // Dual Vehicle Quick Switcher states
  const [riderProfile, setRiderProfile] = useState<RiderProfile | null>(null);
  const [activeVehicle, setActiveVehicle] = useState<'motorcycle' | 'car'>('motorcycle');
  const [showVehicleSwitcherModal, setShowVehicleSwitcherModal] = useState(false);
  const [switchingVehicle, setSwitchingVehicle] = useState(false);

  // DUMRI Laundry 2-Leg Independent Jobs
  const [laundryOpenJobs, setLaundryOpenJobs] = useState<Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>>(
    initialBoardSnap?.laundryOpenJobs ?? []
  );
  const [laundryActiveLegs, setLaundryActiveLegs] = useState<Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>>(
    initialBoardSnap?.laundryLegs ?? []
  );
  const [laundryBusyKey, setLaundryBusyKey] = useState<string | null>(null);
  const laundryMutatingRef = useRef(false);
  const isCancellingLaundryRef = useRef(false);
  const [cancelLaundryTarget, setCancelLaundryTarget] = useState<{
    order: LaundryOrder;
    leg: 'leg1' | 'leg2';
  } | null>(null);
  const [cancelLaundryReason, setCancelLaundryReason] = useState('');
  const LAUNDRY_CANCEL_PRESETS = [
    'รถเสีย / ยางรั่ว',
    'ร้านซักปิด / ติดต่อไม่ได้',
    'ลูกค้าติดต่อไม่ได้',
    'เหตุฉุกเฉินส่วนตัว',
  ];

  const riderJobPhase = useMemo(
    () => resolveRiderJobPhase(activeRiderOrders, laundryActiveLegs),
    [activeRiderOrders, laundryActiveLegs]
  );

  const isDualVehicleRider =
    riderProfile?.vehicle_type === 'dual' ||
    Boolean(riderProfile?.motorcycle_plate && riderProfile?.car_plate);
  const activeVehicleMode: 'motorcycle' | 'car' =
    riderProfile?.active_vehicle_type === 'car' ||
    (!isDualVehicleRider && riderProfile?.vehicle_type === 'car')
      ? 'car'
      : 'motorcycle';
  const activeVehicleModeRef = useRef<'motorcycle' | 'car'>(activeVehicleMode);
  activeVehicleModeRef.current = activeVehicleMode;

  const activeOrders = activeRiderOrders;
  const myLaundryJobs = laundryActiveLegs;
  const totalActiveWorkloadCount =
    Math.max(activeJobsCount, activeOrders.length) + myLaundryJobs.length;

  useEffect(() => {
    const fetchProfile = async () => {
      if (!riderId) return;
      try {
        const res = await RiderProfileService.getRiderProfile(riderId);
        const p = res.profile;
        setRiderProfile(p);
        const dual =
          p?.vehicle_type === 'dual' || Boolean(p?.motorcycle_plate && p?.car_plate);
        const nextMode: 'motorcycle' | 'car' =
          p?.active_vehicle_type === 'car' || (!dual && p?.vehicle_type === 'car')
            ? 'car'
            : 'motorcycle';
        activeVehicleModeRef.current = nextMode;
        setActiveVehicle(nextMode);
      } catch (err) {
        console.warn('Load rider profile in index note:', err);
      }
    };
    fetchProfile();
  }, [riderId]);

  const handleOpenVehicleSwitcher = () => {
    if (activeOrders.length + myLaundryJobs.length > 0 || activeJobsCount > 0 || activeOngoingJob) {
      showAlert(
        '🔒 ไม่สามารถสลับคันขับได้',
        'ระบบล็อกเพื่อความปลอดภัยระหว่างจัดส่งออเดอร์หรือรับ-ส่งผ้าซักอบ กรุณาส่งมอบงานปัจจุบันให้เสร็จสิ้นก่อนสลับคันขับครับ'
      );
      return;
    }
    setShowVehicleSwitcherModal(true);
  };

  const handleSwitchVehicle = async (targetType: 'motorcycle' | 'car') => {
    if (!riderId || switchingVehicle) return;
    if (targetType === activeVehicleMode) {
      setShowVehicleSwitcherModal(false);
      return;
    }
    const combinedActiveCount =
      Math.max(activeJobsCount, activeOrders.length) + myLaundryJobs.length;
    if (combinedActiveCount > 0 || activeOngoingJob) {
      showAlert(
        '🔒 ไม่สามารถสลับคันขับได้',
        'ระบบล็อกเพื่อความปลอดภัยระหว่างจัดส่งออเดอร์หรือรับ-ส่งผ้าซักอบ กรุณาส่งมอบงานปัจจุบันให้เสร็จสิ้นก่อนสลับคันขับครับ'
      );
      return;
    }

    try {
      setSwitchingVehicle(true);
      const updated = await RiderProfileService.switchActiveVehicle(
        riderId,
        targetType,
        activeOrders.length + myLaundryJobs.length
      );
      activeVehicleModeRef.current = targetType;
      setRiderProfile(updated);
      setActiveVehicle(targetType);
      setShowVehicleSwitcherModal(false);
      setIncomingJobAlert(null);
      await loadAvailableJobs(targetType);
      showAlert(
        'สลับคันขับสำเร็จ ⚡',
        targetType === 'car'
          ? `🚗 สลับเป็น "โหมดรถยนต์: ${updated.car_model || updated.vehicle_model || 'รถยนต์'} (${updated.car_plate || updated.vehicle_plate || '-'})"\nพร้อมรับงานส่งคน (รถยนต์) • พัสดุใหญ่ >20 กก. เริ่มต้น 35 บาท`
          : `🏍️ สลับเป็น "โหมดมอเตอร์ไซค์: ${updated.motorcycle_model || updated.vehicle_model || 'มอเตอร์ไซค์'} (${updated.motorcycle_plate || updated.vehicle_plate || '-'})"\nพร้อมรับงานส่งอาหาร • ซักผ้า • พัสดุเล็ก • วิน เริ่มต้น 15 บาท`
      );
    } catch (err: any) {
      showAlert('แจ้งเตือน', err.message || 'ไม่สามารถสลับคันขับได้');
    } finally {
      setSwitchingVehicle(false);
    }
  };

  useEffect(() => {
    // Read sovereign persistent online status from AsyncStorage on mount
    AsyncStorage.getItem('dumri_rider_is_online')
      .then((val) => {
        if (val !== null) {
          const nextOnline = val === 'true';
          isOnlineRef.current = nextOnline;
          setIsOnline(nextOnline);
          setIsOnlineHydrated(true);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    incomingJobAlertRef.current = incomingJobAlert;
  }, [incomingJobAlert]);

  useEffect(() => {
    activeJobsCountRef.current = activeJobsCount;
  }, [activeJobsCount]);

  const {
    locationName,
    coords,
    accuracy,
    isGpsActive,
    hasLiveGpsFix,
    detecting: gpsDetecting,
    lastUpdated: gpsLastUpdated,
    nextSyncAt: gpsNextSyncAt,
    countdownMinutes: gpsCountdownMinutes,
    refreshLocation,
    forceSyncLocation,
    syncIntervalMinutes: gpsSyncIntervalMinutes,
    syncIntervalLabel: gpsSyncIntervalLabel,
  } = useRiderLocation(isOnline, riderJobPhase);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [adminMessage, setAdminMessage] = useState<DispatchMessage | null>(null);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [selectedJobForReport, setSelectedJobForReport] = useState<AvailableJob | null>(null);

  const isJobMatchingVehicleMode = useCallback(
    (jobOrOrder: any, mode: 'motorcycle' | 'car'): boolean => {
      const svcType = String(
        jobOrOrder?.service_type || jobOrOrder?.order_type || 'food'
      )
        .trim()
        .toLowerCase();
      const rawVeh = String(jobOrOrder?.vehicle_type || '').trim().toLowerCase();
      const normalizedJobVeh: 'motorcycle' | 'car' =
        rawVeh === 'car' || rawVeh === 'รถยนต์' ? 'car' : 'motorcycle';

      // v7.41: Mirror server vehicle filter (fn_rider_available_jobs)
      // - food & laundry => motorcycle only
      // - ride / parcel / express => orders.vehicle_type must equal rider's active vehicle
      const VEHICLE_MATCHED_SERVICES = ['ride', 'parcel', 'express'];
      if (VEHICLE_MATCHED_SERVICES.includes(svcType)) {
        return normalizedJobVeh === mode;
      }
      // food / laundry / unknown => motorcycle mode only (car mode never sees motorcycle food delivery)
      return mode === 'motorcycle';
    },
    []
  );

  const isJobForMe = (order: any, modeOverride?: 'motorcycle' | 'car') => {
    if (!order) return false;
    if (!isScheduledOrderReadyForRiderDispatch(order, Date.now())) return false;
    if (order.delivery_mode === 'pickup') return false;
    if (order.status === 'delivered' || order.status === 'completed' || order.status === 'cancelled') {
      return false;
    }

    // Never show or re-popup an order that the rider already accepted or dismissed
    if (acceptedJobIdsRef.current.has(order.id) || dismissedJobIds.current.has(order.id)) {
      return false;
    }
    if (order.rider_accepted_at) {
      return false;
    }

    // Match rider: unassigned or specifically assigned to the logged-in rider ID
    if (!riderId) return false;
    const isRiderMatched = !order.rider_id || Number(order.rider_id) === riderId;

    if (!isRiderMatched) return false;

    // Strict vehicle compatibility check based on activeVehicleMode
    const effectiveMode = modeOverride ?? activeVehicleModeRef.current;
    if (!isJobMatchingVehicleMode(order, effectiveMode)) {
      return false;
    }

    const oType = String(order.service_type || order.order_type || 'food').toLowerCase();
    if (['ride', 'parcel', 'express'].includes(oType)) {
      // Offered ride/express order (either 'placed' or unaccepted pre-matched 'rider_assigned')
      return ['placed', 'rider_assigned'].includes(order.status);
    }
    return ['placed', 'merchant_accepted', 'preparing', 'ready_for_pickup'].includes(order.status);
  };

  const toAvailableJob = (o: any): AvailableJob => {
    const shopLat = (o as any).shop_lat || (o as any).pickup_lat || 16.9688;
    const shopLng = (o as any).shop_lng || (o as any).pickup_lng || 103.2185;
    const distFromRider = calculateDistanceKm(
      coords.lat,
      coords.lng,
      shopLat,
      shopLng
    );
    return {
      id: o.id,
      order_type: o.order_type || 'food',
      vehicle_type: o.vehicle_type || 'bike',
      order_no: o.order_no,
      shop_name: o.shop_name,
      shop_address: o.shop_address || (o as any).pickup_address || 'ที่อยู่จุดรับ',
      shop_lat: shopLat,
      shop_lng: shopLng,
      drop_zone: o.delivery_address || (o as any).drop_address || 'ที่อยู่จัดส่ง',
      distance_km: o.distance_km,
      rider_to_shop_km: Number(distFromRider.toFixed(1)),
      rider_payout: o.rider_payout || (o.order_type && o.order_type !== 'food' ? 20 : 15),
      total_amount: o.total_amount,
      payment_method: o.payment_method,
      item_count: (o.items || []).reduce((s: number, it: any) => s + (it.quantity || 1), 0),
      ready_at: o.placed_at,
      is_scheduled: Boolean(o.is_scheduled),
      scheduled_for: o.scheduled_for || undefined,
      rider_dispatch_at: o.rider_dispatch_at || undefined,
    };
  };

  useEffect(() => {
    if (!riderId) return;
    // Check initial dispatch messages
    FleetService.getDispatchMessages(riderId).then((msgs) => {
      if (msgs.length > 0 && !msgs[0].read) {
        setAdminMessage(msgs[0]);
      }
    });

    // Real-time listener for incoming dispatch messages
    const unsubscribe = FleetService.subscribeToMessages((msg) => {
      if (Number(msg.rider_id) === riderId || !msg.rider_id) {
        setAdminMessage(msg);
      }
    });
    return () => unsubscribe();
  }, [riderId]);

  const handleHomePress = async () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    setRefreshing(true);
    const stored = await AsyncStorage.getItem('dumri_rider_is_online');
    const isCurrentlyOnline = stored !== 'false' && isOnlineRef.current;
    if (isCurrentlyOnline) {
      void refreshLocation();
    }
    await loadRiderStatus();
  };

  useEffect(() => {
    loadRiderStatus();
  }, [profile]);

  const loadAvailableJobsRef = useRef<() => void>(() => {});
  loadAvailableJobsRef.current = () => {
    void loadAvailableJobs();
  };

  // Refresh available jobs once when live GPS first locks so Wave-1 / distance sorting uses exact coordinates
  const prevHasLiveGpsRef = useRef(false);
  useEffect(() => {
    if (isOnline && hasLiveGpsFix && !prevHasLiveGpsRef.current) {
      prevHasLiveGpsRef.current = true;
      loadAvailableJobsRef.current();
    } else if (!hasLiveGpsFix) {
      prevHasLiveGpsRef.current = false;
    }
  }, [isOnline, hasLiveGpsFix]);

  // Listen to targeted Wave-1 / Wave-2 rider job notifications (zero unfiltered table broadcast overhead on slow phones)
  useEffect(() => {
    if (!riderId || !isOnline) return;
    const unsubWave = subscribeToUserNotifications(
      riderId,
      (notif) => {
        const nd = notif?.data && typeof notif.data === 'object' ? notif.data : {};
        if (
          nd.event === 'rider_new_job' ||
          nd.event === 'laundry_new_leg' ||
          nd.event === 'rider_cancelled_requeued'
        ) {
          void syncRiderLocationOnWakeup(riderJobPhase);
          loadAvailableJobsRef.current();
        }
      },
      { skipLocalNotification: true }
    );
    return () => unsubWave();
  }, [riderId, isOnline, riderJobPhase]);

  // Gentle fallback heartbeat every 20 seconds
  useEffect(() => {
    if (!isOnline) return;
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      loadAvailableJobsRef.current();
    }, 20000);
    return () => clearInterval(timer);
  }, [isOnline]);

  // Real-time listener for 2-leg laundry jobs (motorcycle sees all; car sees overweight > 20 kg)
  useEffect(() => {
    if (!riderId || !isOnline) return;
    const unsubLaundry = LaundryService.subscribeLaundryOrders(
      () => {
        void loadAvailableJobs();
      },
      { includeAvailableLegs: true, debounceMs: 350 }
    );
    return () => unsubLaundry();
  }, [riderId, isOnline, activeVehicleMode]);

  useOrderRealtime({
    riderId: riderId || undefined,
    onUpdate: (updatedOrder) => {
      if (isOnline && updatedOrder) {
        loadAvailableJobs();
        if (updatedOrder.status === 'ready_for_pickup' && Number(updatedOrder.rider_id) === riderId) {
          void syncRiderLocationOnWakeup(riderJobPhase);
          setFoodReadyAlert({
            id: updatedOrder.id,
            order_no: updatedOrder.order_no || `#${updatedOrder.id}`,
            shop_name: updatedOrder.shop_name || 'ร้านค้า',
          });
          OrderVoiceAlertService.triggerRiderFoodReadyAlert(updatedOrder).catch(() => {});
        }
      }
    },
  });

  const loadRiderStatus = async () => {
    if (!riderId) {
      setJobs([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      if (!riderJobBoardCache.has(riderId)) {
        setLoading(true);
      }

      // 1. Read rider's manual persistent choice first (Rider Sovereign Override)
      let currentOnlineState = false;
      let hasExplicitLocalChoice = false;

      try {
        const stored = await AsyncStorage.getItem('dumri_rider_is_online');
        if (stored !== null) {
          currentOnlineState = stored === 'true';
          hasExplicitLocalChoice = true;
        }
      } catch (errLocal) {
        console.warn('AsyncStorage rider online read error:', errLocal);
      }

      // 2. If no local preference was ever recorded, fetch initial state from Supabase
      if (!hasExplicitLocalChoice) {
        try {
          const { data: rp } = await supabase
            .from('rider_profiles')
            .select('is_online')
            .eq('user_id', riderId)
            .single();

          if (rp && rp.is_online !== undefined) {
            currentOnlineState = rp.is_online;
            await AsyncStorage.setItem('dumri_rider_is_online', currentOnlineState ? 'true' : 'false');
            if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
              window.localStorage.setItem('dumri_rider_is_online', currentOnlineState ? 'true' : 'false');
            }
          }
        } catch (e) {
          console.warn('Rider profile query fallback:', e);
        }
      }

      // 3. Apply state and notify local audio service (never perform redundant DB UPDATE on mount!)
      isOnlineRef.current = currentOnlineState;
      setIsOnline(currentOnlineState);
      setIsOnlineHydrated(true);
      void OrderVoiceAlertService.setRiderOnline(currentOnlineState);

      DemoStore.getRiderReviewSummary(riderId)
        .then((rev) => {
          const summary = { average: rev.average, count: rev.count };
          setRiderReview(summary);
          updateBoardCache({ riderReview: summary });
        })
        .catch(() => {});

      if (currentOnlineState) {
        const [, latestCredit] = await Promise.all([
          loadAvailableJobs(),
          refreshCreditSnapshot(),
        ]);
        if (latestCredit?.isDebtOverdue) {
          setJobs([]);
          setLaundryOpenJobs([]);
          setIncomingJobAlert(null);
          updateBoardCache({ availableOrders: [], laundryOpenJobs: [] });
        }
      } else {
        setJobs([]);
        setLaundryOpenJobs([]);
        setIncomingJobAlert(null);
        const [, activeLegs] = await Promise.all([
          refreshCreditSnapshot(),
          LaundryService.listRiderActiveLegs(riderId).catch(
            () => [] as Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>
          ),
        ]);
        setLaundryActiveLegs(activeLegs);
        updateBoardCache({
          availableOrders: [],
          laundryOpenJobs: [],
          laundryLegs: activeLegs,
        });
      }
    } catch (err: any) {
      console.warn('Rider status error:', err.message);
    } finally {
      setIsOnlineHydrated(true);
      setLoading(false);
      setRefreshing(false);
    }
  };

  const loadAvailableJobs = async (vehicleModeOverride?: 'motorcycle' | 'car') => {
    if (!riderId) return;
    const effectiveMode: 'motorcycle' | 'car' =
      vehicleModeOverride ?? activeVehicleModeRef.current;
    const currentlyOnline = isOnlineRef.current;
    try {
      const rpcPromise = (async () => {
        try {
          let res = await supabase.rpc('fn_rider_available_jobs_v2');
          if (res.error) {
            res = await supabase.rpc('fn_rider_available_jobs');
          }
          return res;
        } catch (e: any) {
          console.warn('Available jobs error fallback:', e);
          return { data: null, error: e };
        }
      })();

      const activeOrdersPromise = (async () => {
        try {
          return await supabase
            .from('orders')
            .select(
              'id, status, delivery_mode, rider_id, bundle_group_id, bundle_shop_count, order_no, service_type, payment_method, subtotal, platform_fee, total_amount, distance_km, rider_payout, placed_at, pickup_address, drop_address'
            )
            .eq('rider_id', riderId)
            .in('status', ['rider_assigned', 'picked_up', 'delivering']);
        } catch (e: any) {
          return { data: null, error: e };
        }
      })();

      const activeLegsPromise = LaundryService.listRiderActiveLegs(riderId).catch(
        () => [] as Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>
      );

      // Fetch open 2-leg laundry jobs in parallel (motorcycle sees all; car sees overweight > 20 kg)
      const laundryCarWeightThresholdKg = 20;
      const openLegsPromise = currentlyOnline
        ? LaundryService.listOpenRiderLegJobs()
            .then((legs) =>
              effectiveMode === 'car'
                ? legs.filter((item) => {
                    const ord = item.order as any;
                    const weightKg = Number(ord?.actual_weight_kg || ord?.estimated_weight_kg || 0);
                    return Boolean(ord?.requires_car_rider) || weightKg > laundryCarWeightThresholdKg;
                  })
                : legs
            )
            .catch((laundryErr) => {
              console.warn('Laundry leg jobs load note:', laundryErr);
              return [] as Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>;
            })
        : Promise.resolve([] as Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>);

      const [rpcRes, activeOrdersRes, liveLaundryLegs, openLegs] = await Promise.all([
        rpcPromise,
        activeOrdersPromise,
        activeLegsPromise,
        openLegsPromise,
      ]);

      setLaundryActiveLegs(liveLaundryLegs);
      setLaundryOpenJobs(openLegs);

      let available: AvailableJob[] =
        !rpcRes.error && Array.isArray(rpcRes.data) ? [...rpcRes.data] : [];

      let liveDbActiveOrders: any[] =
        !activeOrdersRes.error && Array.isArray(activeOrdersRes.data)
          ? activeOrdersRes.data
          : [];

      // Enrich shop_name via fn_get_orders_participant_meta (orders table has no shop_name column)
      const activeMetaMap = new Map<number, any>();
      if (liveDbActiveOrders.length > 0) {
        try {
          const liveIds = liveDbActiveOrders
            .map((o: any) => Number(o.id))
            .filter((id: number) => Number.isFinite(id) && id > 0);
          if (liveIds.length > 0) {
            const { data: metaRows } = await supabase.rpc('fn_get_orders_participant_meta', {
              p_order_ids: liveIds,
            });
            if (Array.isArray(metaRows)) {
              metaRows.forEach((mr: any) => {
                if (mr && mr.order_id != null) {
                  activeMetaMap.set(Number(mr.order_id), mr);
                }
              });
            }
          }
        } catch {}
      }

      // Error-only offline fallback: never fetch global 100-row DemoStore.getOrders() on the normal online path!
      let fallbackOrders: DemoOrder[] = [];
      if (rpcRes.error || activeOrdersRes.error) {
        try {
          fallbackOrders = await DemoStore.getOrders();
        } catch {}
      }
      const ordersById = new Map(fallbackOrders.map((o) => [Number(o.id), o]));

      const activeMergedById = new Map<number, any>();
      if (activeOrdersRes.error && fallbackOrders.length > 0) {
        fallbackOrders
          .filter(
            (o) =>
              o.delivery_mode !== 'pickup' &&
              ['rider_assigned', 'picked_up', 'delivering'].includes(o.status) &&
              Number(o.rider_id) === riderId
          )
          .forEach((o) => activeMergedById.set(Number(o.id), o));
      }
      liveDbActiveOrders
        .filter((o) => o.delivery_mode !== 'pickup')
        .forEach((o) => {
          const meta = activeMetaMap.get(Number(o.id));
          const svc = String(o.service_type || o.order_type || 'food').toLowerCase();
          const fallbackShopTitle =
            svc === 'ride'
              ? 'บริการเรียกรถ Dumri Ride'
              : svc === 'parcel' || svc === 'express'
                ? 'ส่งพัสดุด่วน Dumri Express'
                : o.pickup_address || 'ร้านค้า DUMRI';
          activeMergedById.set(Number(o.id), {
            ...(activeMergedById.get(Number(o.id)) || {}),
            ...o,
            shop_name: meta?.shop_name || o.pickup_address || fallbackShopTitle,
            delivery_address: o.delivery_address || o.drop_address || 'จุดส่งลูกค้า',
          });
        });

      const riderActiveOrders = Array.from(activeMergedById.values());
      const orderWorkloadSlots = computeRiderWorkloadSlots(riderActiveOrders, 0);
      const totalConcurrentActiveJobs = computeRiderWorkloadSlots(
        riderActiveOrders,
        liveLaundryLegs.length
      );
      activeJobsCountRef.current = totalConcurrentActiveJobs;
      setActiveRiderOrders(riderActiveOrders);
      setActiveJobsCount(orderWorkloadSlots);
      setActiveOngoingJob(riderActiveOrders[0] || null);
      const isRiderAtCapacity = totalConcurrentActiveJobs >= 3;

      const latestCreditSnap = creditSnapshotRef.current;

      available = available
        .filter((j) => {
          if (acceptedJobIdsRef.current.has(j.id) || dismissedJobIds.current.has(j.id)) {
            return false;
          }
          const matchedOrder = ordersById.get(Number(j.id));
          return isScheduledOrderReadyForRiderDispatch(matchedOrder || j, Date.now());
        })
        .map((j) => {
          const matchedOrder = ordersById.get(Number(j.id));
          const resolvedService = j.service_type || (matchedOrder as any)?.service_type || j.order_type || 'food';
          const resolvedSubtotal = j.subtotal ?? matchedOrder?.subtotal ?? j.total_amount;
          const resolvedPlatformFee = j.platform_fee ?? matchedOrder?.platform_fee ?? 2;
          const fallbackReq =
            typeof j.required_credit === 'number'
              ? Number(j.required_credit)
              : RiderCreditWalletService.calculateRequiredCashCredit({
                  paymentMethod: j.payment_method,
                  serviceType: resolvedService,
                  subtotal: resolvedSubtotal,
                  platformFee: resolvedPlatformFee,
                });
          const effectiveAvail = Math.max(0, Number(latestCreditSnap?.effectiveAvailableCredit ?? 0));
          const resolvedCanAccept =
            typeof j.can_accept_now === 'boolean'
              ? j.can_accept_now
              : fallbackReq <= 0 || !latestCreditSnap || effectiveAvail >= fallbackReq;
          const resolvedShortfall =
            typeof j.shortfall_amount === 'number'
              ? Number(j.shortfall_amount)
              : resolvedCanAccept
                ? 0
                : Math.max(0, Math.round((fallbackReq - effectiveAvail) * 100) / 100);
          return {
            ...j,
            order_type: resolvedService,
            service_type: resolvedService,
            subtotal: Number(resolvedSubtotal || 0),
            platform_fee: Number(resolvedPlatformFee || 0),
            required_credit: fallbackReq,
            can_accept_now: resolvedCanAccept,
            shortfall_amount: resolvedShortfall,
            is_scheduled: Boolean(matchedOrder?.is_scheduled || j.is_scheduled),
            scheduled_for: matchedOrder?.scheduled_for || j.scheduled_for,
            rider_dispatch_at: matchedOrder?.rider_dispatch_at || j.rider_dispatch_at,
            rider_to_shop_km:
              typeof j.rider_to_shop_km === 'number' && Number.isFinite(j.rider_to_shop_km)
                ? Number(j.rider_to_shop_km.toFixed(1))
                : Number(
                    calculateDistanceKm(
                      coords.lat,
                      coords.lng,
                      j.shop_lat || 16.9688,
                      j.shop_lng || 103.2185
                    ).toFixed(1)
                  ),
            dispatch_wave: j.dispatch_wave === 1 ? 1 : 2,
            wave2_opens_at: j.wave2_opens_at || null,
          };
        });

      if (rpcRes.error && fallbackOrders.length > 0) {
        const demoAvailable = fallbackOrders
          .filter((o) => isJobForMe(o, effectiveMode))
          .map((o) => toAvailableJob(o));
        const seenIds = new Set(available.map((j) => j.id));
        demoAvailable.forEach((dj) => {
          if (!seenIds.has(dj.id)) {
            const matchedOrder = ordersById.get(Number(dj.id));
            const req = RiderCreditWalletService.calculateRequiredCashCredit({
              paymentMethod: dj.payment_method,
              serviceType: (matchedOrder as any)?.service_type || dj.order_type || 'food',
              subtotal: matchedOrder?.subtotal ?? dj.total_amount,
              platformFee: matchedOrder?.platform_fee ?? 2,
            });
            const effectiveAvail = Math.max(0, Number(latestCreditSnap?.effectiveAvailableCredit ?? 0));
            const canAccept = req <= 0 || !latestCreditSnap || effectiveAvail >= req;
            const shortfall = canAccept ? 0 : Math.max(0, Math.round((req - effectiveAvail) * 100) / 100);
            available.unshift({
              ...dj,
              required_credit: req,
              can_accept_now: canAccept,
              shortfall_amount: shortfall,
            });
          }
        });
      }

      // Strictly filter available jobs by activeVehicleMode ('car' vs 'motorcycle') and sort nearest shop FIRST
      available = available
        .filter((j) => isJobMatchingVehicleMode(j, effectiveMode))
        .sort((a, b) => {
          const aCan = a.can_accept_now !== false ? 1 : 0;
          const bCan = b.can_accept_now !== false ? 1 : 0;
          if (aCan !== bCan) return bCan - aCan;
          const aDist =
            typeof a.rider_to_shop_km === 'number' && Number.isFinite(a.rider_to_shop_km)
              ? a.rider_to_shop_km
              : 9999;
          const bDist =
            typeof b.rider_to_shop_km === 'number' && Number.isFinite(b.rider_to_shop_km)
              ? b.rider_to_shop_km
              : 9999;
          if (Math.abs(aDist - bDist) >= 0.05) return aDist - bDist;
          return new Date(a.ready_at || 0).getTime() - new Date(b.ready_at || 0).getTime();
        });

      // Reactive bail-out: Do not trigger component re-render if available jobs list is unchanged
      setJobs((prevJobs) => {
        if (
          prevJobs.length === available.length &&
          prevJobs.every(
            (pj, i) =>
              pj.id === available[i].id &&
              pj.total_amount === available[i].total_amount &&
              pj.can_accept_now === available[i].can_accept_now &&
              pj.shortfall_amount === available[i].shortfall_amount &&
              pj.dispatch_wave === available[i].dispatch_wave &&
              pj.rider_to_shop_km === available[i].rider_to_shop_km
          )
        ) {
          return prevJobs;
        }
        return available;
      });

      updateBoardCache({
        availableOrders: available,
        activeOrders: riderActiveOrders,
        laundryLegs: liveLaundryLegs,
        laundryOpenJobs: openLegs,
        activeJobsCount: orderWorkloadSlots,
      });

      // Instant Pop-up: Only offer to rider if online, not overdue-locked, and workload slots allow accepting the job/bundle
      if (currentlyOnline && !latestCreditSnap?.isDebtOverdue && available.length > 0 && !isRiderAtCapacity) {
        const topJob = available.find((j) => {
          if (dismissedJobIds.current.has(j.id) || acceptedJobIdsRef.current.has(j.id)) return false;
          if (j.can_accept_now === false) return false;
          const shopMatch = String(j.shop_name || '').match(/งานพ่วง\s*(\d+)\s*ร้าน/);
          const incomingShops = Math.max(
            1,
            Number(j.bundle_shop_count || 0) || (shopMatch ? Number(shopMatch[1]) : 1)
          );
          if (!canAcceptBundleSlots(totalConcurrentActiveJobs, incomingShops)) return false;
          if (latestCreditSnap && j.payment_method === 'cash') {
            const matchedOrder = ordersById.get(Number(j.id));
            const req =
              typeof j.required_credit === 'number'
                ? j.required_credit
                : RiderCreditWalletService.calculateRequiredCashCredit({
                    paymentMethod: j.payment_method,
                    serviceType: (matchedOrder as any)?.service_type || j.order_type || 'food',
                    subtotal: matchedOrder?.subtotal ?? j.total_amount,
                    platformFee: matchedOrder?.platform_fee ?? 2,
                  });
            const check = RiderCreditWalletService.evaluateCashAcceptance({
              balance: latestCreditSnap.creditBalance,
              negativeLimit: latestCreditSnap.negativeLimit,
              activeCashReserved: latestCreditSnap.activeCashReserved,
              requiredCredit: req,
              isDebtOverdue: latestCreditSnap.isDebtOverdue,
            });
            if (!check.allowed) return false;
          }
          return true;
        });
        if (topJob && !incomingJobAlertRef.current && !foodReadyAlert) {
          setIncomingJobAlert(topJob);
          OrderVoiceAlertService.triggerRiderJobAlert(topJob).catch(() => {});
        }
      }
    } catch (err: any) {
      console.warn('Error loading jobs:', err.message);
    }
  };

  const toggleOnline = async (val: boolean, skipReadinessCheck = false) => {
    if (!riderId) return;
    if (val && !skipReadinessCheck && Platform.OS !== 'web') {
      const readiness = await checkAlertReadiness('rider', riderId);
      setReadinessState(readiness);
      if (!readiness.isReadyToWork) {
        pendingGoOnlineRef.current = true;
        setReadinessGateVisible(true);
        return;
      }
    }
    setUpdating(true);
    let serverRejected = false;
    try {
      // Authoritative server check FIRST when going online (enforces 24h debt lock & KYC)
      if (val) {
        const { error: rpcErr } = await supabase.rpc('fn_rider_set_online', { p_is_online: true });
        if (rpcErr) {
          const msg = String(rpcErr.message || '');
          if (/ถูกล็อก|ค้างส่ง|24 ชั่วโมง|ชั่วโมง|ไม่อนุมัติ|ยังไม่ได้รับอนุมัติ/i.test(msg)) {
            serverRejected = true;
            setIsOnline(false);
            await AsyncStorage.setItem('dumri_rider_is_online', 'false');
            if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
              window.localStorage.setItem('dumri_rider_is_online', 'false');
            }
            showAlert(
              '🔒 ไม่สามารถเปิดรับงานได้',
              msg,
              [
                { text: 'ปิด', style: 'cancel' },
                { text: 'ไปเคลียร์ยอด →', onPress: () => router.push('/(rider)/wallet') },
              ]
            );
            return;
          }
        }
      }

      isOnlineRef.current = val;
      setIsOnline(val);
      // 1. Persist rider's sovereign choice to local storage
      await AsyncStorage.setItem('dumri_rider_is_online', val ? 'true' : 'false');
      await AsyncStorage.setItem('dumri_rider_tracking_active', val ? 'true' : 'false');
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('dumri_rider_is_online', val ? 'true' : 'false');
        window.localStorage.setItem('dumri_rider_tracking_active', val ? 'true' : 'false');
      }

      // 2. Audio & Fleet service updates
      await OrderVoiceAlertService.setRiderOnline(val);
      if (val) {
        await OrderVoiceAlertService.primeAudioAndPermissions();
      }
      await FleetService.setRiderOnlineStatus(riderId, val);

      // 3. Direct persistence to Supabase rider_profiles table
      try {
        await supabase
          .from('rider_profiles')
          .update({ is_online: val })
          .eq('user_id', riderId);
      } catch (errDb) {
        console.warn('Direct Supabase rider_profiles update note:', errDb);
      }

      // 4. Secondary sync via RPC when going offline
      if (!val) {
        try {
          await supabase.rpc('fn_rider_set_online', { p_is_online: false });
        } catch {}
      }
    } catch (err: any) {
      console.warn('Toggle online fallback:', err.message);
    } finally {
      setUpdating(false);
      if (serverRejected) return;
      if (val) {
        await refreshLocation();
        await loadAvailableJobs();
        showAlert(
          '🟢 เปิดรับงานแล้ว',
          'ระบบเริ่มต้นจับตำแหน่ง GPS เรียลไทม์ และพร้อมรับงานใหม่'
        );
      } else {
        setJobs([]);
        setLaundryOpenJobs([]);
        setIncomingJobAlert(null);
        showAlert(
          '🔴 ปิดรับงานแล้ว (พักการทำงาน)',
          'ระบบปิดรับงานและหยุดการส่งตำแหน่ง GPS เรียบร้อยแล้ว ท่านจะไม่ได้รับงานใหม่จนกว่าจะกดเปิดรับงานด้วยตนเอง'
        );
      }
    }
  };

  const acceptingOrderRef = useRef<Set<number>>(new Set());

  const handleAcceptJob = async (orderId: number) => {
    if (!riderId) return;
    if (acceptingOrderRef.current.has(orderId)) return;
    acceptingOrderRef.current.add(orderId);
    try {

      // Immediately silence alerts, dismiss popup, and mark order accepted in-memory
      // BEFORE updating DemoStore so synchronous listeners never re-pop the same modal
      OrderVoiceAlertService.stopAlert();
      setFoodReadyAlert(null);
      setIncomingJobAlert(null);
      dismissedJobIds.current.add(orderId);

      // Re-verify live active queue count (strict max 3 distinct tasks including active laundry legs; 4–5 shop bundle = 1 task)
      DemoStore.invalidateRiderActiveOrdersCache(riderId);
      const [latestOrders, liveLaundryLegs] = await Promise.all([
        DemoStore.getOrders({ forceRefresh: true }),
        LaundryService.listRiderActiveLegs(riderId).catch(
          () => [] as Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>
        ),
      ]);
      setLaundryActiveLegs(liveLaundryLegs);
      const targetOrderObj = latestOrders.find((o) => o.id === orderId);
      const targetBundleId = targetOrderObj?.bundle_group_id
        ? String(targetOrderObj.bundle_group_id)
        : null;
      const otherActiveJobs = latestOrders.filter(
        (o) =>
          o.id !== orderId &&
          (!targetBundleId || String(o.bundle_group_id || '') !== targetBundleId) &&
          o.delivery_mode !== 'pickup' &&
          ['rider_assigned', 'picked_up', 'delivering'].includes(o.status) &&
          o.rider_id === riderId
      );
      const queuedCard = jobs.find((j) => j.id === orderId);
      const cardShopMatch = String(queuedCard?.shop_name || '').match(/งานพ่วง\s*(\d+)\s*ร้าน/);
      const bundleSiblingCount = targetBundleId
        ? latestOrders.filter(
            (o) =>
              String(o.bundle_group_id || '') === targetBundleId &&
              o.delivery_mode !== 'pickup' &&
              !['delivered', 'cancelled', 'merchant_rejected'].includes(o.status)
          ).length
        : 0;
      const incomingBundleShops = Math.max(
        1,
        bundleSiblingCount ||
          Number((targetOrderObj as any)?.bundle_shop_count || 0) ||
          Number(queuedCard?.bundle_shop_count || 0) ||
          (cardShopMatch ? Number(cardShopMatch[1]) : 1)
      );
      const currentWorkloadSlots = computeRiderWorkloadSlots(
        otherActiveJobs,
        liveLaundryLegs.length
      );

      if (!canAcceptBundleSlots(currentWorkloadSlots, incomingBundleShops)) {
        showAlert(
          incomingBundleShops >= 3
            ? 'งานพ่วง 3+ ร้าน ต้องไม่มีงานค้าง'
            : 'ไม่สามารถรับงานได้ (จำกัดสูงสุด 3 งาน)',
          incomingBundleShops >= 3
            ? `งานนี้เป็นงานพ่วง ${incomingBundleShops} ร้าน ระบบต้องให้คุณปิดงานปัจจุบันให้ว่าง 0/3 งานก่อนจึงจะรับได้ครับ`
            : `คุณมีคิวงานอยู่แล้ว ${currentWorkloadSlots}/3 งาน ไม่พอสำหรับรับงานนี้ (${Math.min(3, incomingBundleShops)} ช่องงาน) กรุณาจัดส่งและปิดงานปัจจุบันให้เรียบร้อยก่อนรับงานใหม่`
        );
        return;
      }

      // Option 1 Hybrid Credit Guard: Verify Credit + Negative Float - Active Cash Reserved (and 24h lock)
      const requiredCredit = targetOrderObj
        ? RiderCreditWalletService.calculateRequiredCashCredit({
            paymentMethod: targetOrderObj.payment_method,
            serviceType: (targetOrderObj as any).service_type || (targetOrderObj as any).order_type || 'food',
            subtotal: targetOrderObj.subtotal,
            platformFee: targetOrderObj.platform_fee,
          })
        : 0;
      try {
        const cw = await RiderCreditWalletService.getCreditWallet(riderId);
        setCreditSnapshot(cw);
        const evalRes = RiderCreditWalletService.evaluateCashAcceptance({
          balance: cw.creditBalance,
          negativeLimit: cw.negativeLimit,
          activeCashReserved: cw.activeCashReserved,
          requiredCredit,
          isDebtOverdue: cw.isDebtOverdue,
        });
        if (!evalRes.allowed) {
          if (evalRes.reason === 'debt_overdue') {
            showAlert(
              '🔒 บัญชีถูกล็อกชั่วคราว',
              `มียอดเงินสดค้างส่ง ฿${Math.abs(cw.creditBalance).toLocaleString()} เกิน ${cw.lockHours || 24} ชม. กรุณาโอนคืนผ่าน QR หรือโยกจากรายได้เพื่อปลดล็อกรับงานทันทีครับ`,
              [
                { text: 'ปิด', style: 'cancel' },
                { text: 'ไปเคลียร์ยอด →', onPress: () => router.push('/(rider)/wallet') },
              ]
            );
          } else {
            const availNum = Math.max(0, evalRes.effectiveAvailable);
            const shortfallNum = Math.max(0, Math.round((requiredCredit - availNum) * 100) / 100);
            showAlert(
              'ยอดเงินเติมรับงานเงินสดไม่เพียงพอ 💳',
              `งานเงินสดนี้ใช้ ฿${requiredCredit.toLocaleString()}\n• ยอดเงินเติมใช้ได้: ฿${availNum.toLocaleString()}\n• ขาดอีก: ฿${shortfallNum.toLocaleString()}\n\nระบบไม่มีเครดิตฉุกเฉินหรือวงเงินติดลบ กรุณาเติมเงินผ่านพร้อมเพย์ QR หรือโยกค่ารอบวันนี้ (ฟรี 0฿) ก่อนรับงานเงินสด (งานพร้อมเพย์ QR ใช้ยอด ฿0 รับได้ทันทีครับ)`,
              [
                { text: 'ปิด', style: 'cancel' },
                { text: 'ไปหน้าเติมเงินรับงาน →', onPress: () => router.push('/(rider)/wallet') },
              ]
            );
          }
          return;
        }
      } catch (creditErr) {
        console.warn('Credit wallet pre-check skipped (server RPC will enforce):', creditErr);
      }

      acceptedJobIdsRef.current.add(orderId);
      setAcceptingId(orderId);

      // Remove immediately from local available jobs list so UI updates instantaneously
      setJobs((prev) => prev.filter((j) => j.id !== orderId));

      const { error: rpcErr } = await supabase.rpc('fn_rider_accept_job', { p_order_id: orderId });
      if (rpcErr) {
        throw new Error(rpcErr.message || 'ไม่สามารถรับงานนี้ได้ (อาจมีไรเดอร์ท่านอื่นรับไปแล้ว)');
      }

      // Persist assignment atomically (invalidate cache & force-refresh post-RPC so 4–5 shop bundles never fail)
      DemoStore.invalidateRiderActiveOrdersCache(riderId);
      await DemoStore.acceptOrderAtomically(orderId, riderId);

      // Navigate directly into THAT accepted order's Grab-style navigation screen
      router.push({
        pathname: '/(rider)/active-job',
        params: {
          orderId: String(orderId),
          view: 'detail',
          acceptedAt: String(Date.now()),
        },
      });
      await loadAvailableJobs();
    } catch (err: any) {
      acceptedJobIdsRef.current.delete(orderId);
      dismissedJobIds.current.delete(orderId);
      await loadAvailableJobs();
      showAlert('ข้อผิดพลาด', err.message);
    } finally {
      acceptingOrderRef.current.delete(orderId);
      setAcceptingId(null);
    }
  };

  const pickLaundryProofPhoto = async (): Promise<{ uri: string; base64?: string | null } | null> => {
    try {
      if (Platform.OS !== 'web') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          showAlert(
            'จำเป็นต้องเปิดสิทธิ์กล้องถ่ายภาพ 📸',
            'เพื่อเป็นหลักฐานสดในการรับ-ส่งผ้าตามกฎข้อ 36 ระบบไม่อนุญาตให้เลือกรูปเก่าจากคลัง กรุณาอนุญาตสิทธิ์กล้องถ่ายภาพในการตั้งค่าเครื่องครับ'
          );
          return null;
        }
        const camRes = await ImagePicker.launchCameraAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          quality: 0.7,
          base64: true,
        });
        if (!camRes.canceled && camRes.assets?.[0]) {
          return { uri: camRes.assets[0].uri, base64: camRes.assets[0].base64 || null };
        }
        return null;
      }
      const libPerm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!libPerm.granted) {
        showAlert('ต้องการสิทธิ์เข้าถึงรูปภาพ', 'กรุณาอนุญาตการเข้าถึงกล้องหรือคลังรูปภาพเพื่อถ่ายหลักฐานการรับ-ส่งผ้า');
        return null;
      }
      const libRes = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.7,
        base64: true,
      });
      if (!libRes.canceled && libRes.assets?.[0]) {
        return { uri: libRes.assets[0].uri, base64: libRes.assets[0].base64 || null };
      }
      return null;
    } catch (e: any) {
      showAlert('ถ่ายรูปไม่สำเร็จ', e?.message || 'ไม่สามารถเปิดกล้องได้ กรุณาลองใหม่อีกครั้ง');
      return null;
    }
  };

  const handleAcceptLaundryLeg = async (order: LaundryOrder, leg: 'leg1' | 'leg2') => {
    if (!riderId || laundryMutatingRef.current) return;
    if (activeJobsCount + laundryActiveLegs.length >= 3) {
      showAlert('คิวงานเต็ม 3/3 งาน', 'กรุณาปิดงานปัจจุบันให้เรียบร้อยก่อนรับงานซัก-อบผ้าเพิ่มครับ');
      return;
    }
    const busyKey = `accept-${leg}-${order.id}`;
    laundryMutatingRef.current = true;
    try {
      setLaundryBusyKey(busyKey);
      await LaundryService.riderAcceptLeg(order.id, riderId, leg);
      await loadAvailableJobs();
      const fee = leg === 'leg1' ? order.leg1_delivery_fee : order.leg2_delivery_fee;
      showAlert(
        leg === 'leg1' ? 'รับงานซัก-อบผ้า ขาที่ 1 สำเร็จ 🧺' : 'รับงานซัก-อบผ้า ขาที่ 2 สำเร็จ 🧺',
        leg === 'leg1'
          ? `ไปรับตะกร้าผ้าจาก "${order.customer_name}" ส่งที่ "${order.shop_name}" (ไม่ต้องรอซัก ค่ารอบ ฿${fee})`
          : `ไปรับผ้าสะอาดจาก "${order.shop_name}" ส่งคืนลูกค้า "${order.customer_name}" (ค่ารอบ ฿${fee})`
      );
    } catch (err: any) {
      showAlert('รับงานไม่สำเร็จ', err?.message || 'งานนี้อาจถูกรับไปแล้ว');
    } finally {
      laundryMutatingRef.current = false;
      setLaundryBusyKey(null);
    }
  };

  const handleCancelLaundryLeg = (order: LaundryOrder, leg: 'leg1' | 'leg2') => {
    if (!riderId) return;
    setCancelLaundryReason('');
    setCancelLaundryTarget({ order, leg });
  };

  const handleConfirmCancelLaundryLeg = async () => {
    if (
      !riderId ||
      !cancelLaundryTarget ||
      isCancellingLaundryRef.current ||
      laundryMutatingRef.current
    ) {
      return;
    }
    const trimmedReason = cancelLaundryReason.trim();
    if (trimmedReason.length < 3) {
      showAlert(
        'กรุณาระบุเหตุผลการยกเลิก',
        'ตามกฎข้อ 26 กรุณาเลือกหรือกรอกเหตุผลการยกเลิกขางานอย่างน้อย 3 ตัวอักษรครับ'
      );
      return;
    }
    const { order, leg } = cancelLaundryTarget;
    const busyKey = `cancel-${leg}-${order.id}`;
    isCancellingLaundryRef.current = true;
    laundryMutatingRef.current = true;
    try {
      setLaundryBusyKey(busyKey);
      await LaundryService.riderCancelLeg(order.id, leg, trimmedReason);
      setCancelLaundryTarget(null);
      setCancelLaundryReason('');
      await loadAvailableJobs();
      showQuickToast('ยกเลิกขางานและคืนเข้าคิวกลางเรียบร้อยแล้ว', 'success', 2000);
    } catch (err: any) {
      showAlert('ยกเลิกไม่สำเร็จ', err?.message || 'ไม่สามารถยกเลิกขางานนี้ได้');
    } finally {
      isCancellingLaundryRef.current = false;
      laundryMutatingRef.current = false;
      setLaundryBusyKey(null);
    }
  };

  const handleLaundryLeg1Pickup = async (order: LaundryOrder) => {
    if (!riderId || laundryMutatingRef.current) return;
    const photo = await pickLaundryProofPhoto();
    if (!photo) return;
    if (laundryMutatingRef.current) return;
    const busyKey = `pickup-leg1-${order.id}`;
    laundryMutatingRef.current = true;
    try {
      setLaundryBusyKey(busyKey);
      await LaundryService.riderCompleteLeg1Pickup(order.id, riderId, photo.uri, photo.base64);
      await loadAvailableJobs();
      showAlert('บันทึกรูปรับผ้าแล้ว 📸', 'กรุณานำตะกร้าผ้าไปส่งมอบที่จุดซัก-อบผ้าตามหมุดได้เลย');
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถอัปโหลดรูปรับผ้าได้');
    } finally {
      laundryMutatingRef.current = false;
      setLaundryBusyKey(null);
    }
  };

  const handleLaundryLeg1Dropoff = async (order: LaundryOrder) => {
    if (!riderId || laundryMutatingRef.current) return;
    const photo = await pickLaundryProofPhoto();
    if (!photo) return;
    if (laundryMutatingRef.current) return;
    const busyKey = `dropoff-leg1-${order.id}`;
    laundryMutatingRef.current = true;
    try {
      setLaundryBusyKey(busyKey);
      const updated = await LaundryService.riderCompleteLeg1Dropoff(order.id, riderId, photo.uri, photo.base64);
      await loadAvailableJobs();
      showAlert(
        'ส่งผ้าถึงจุดซักเรียบร้อย ✅',
        updated.payment_status === 'paid'
          ? `ลูกค้าชำระ PromptPay QR ครบแล้ว ระบบโอนค่ารอบขา 1 (฿${order.leg1_delivery_fee}) เข้ากระเป๋าคุณทันที 100%`
          : `ส่งมอบผ้าถึงร้านซักแล้ว ระบบแจ้งเตือนให้ลูกค้าสแกนชำระ PromptPay QR และโอนค่ารอบขา 1 (฿${order.leg1_delivery_fee}) เข้ากระเป๋าคุณทันทีเมื่อลูกค้าชำระสำเร็จ`
      );
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถบันทึกการส่งถึงจุดซักได้');
    } finally {
      laundryMutatingRef.current = false;
      setLaundryBusyKey(null);
    }
  };

  const handleLaundryLeg2Delivery = async (order: LaundryOrder) => {
    if (!riderId || laundryMutatingRef.current) return;
    const photo = await pickLaundryProofPhoto();
    if (!photo) return;
    if (laundryMutatingRef.current) return;
    const busyKey = `deliver-leg2-${order.id}`;
    laundryMutatingRef.current = true;
    try {
      setLaundryBusyKey(busyKey);
      await LaundryService.riderCompleteLeg2Delivery(order.id, riderId, photo.uri, photo.base64);
      await loadAvailableJobs();
      showAlert(
        'ปิดงานส่งผ้าคืนสำเร็จ 🎉',
        `ส่งมอบผ้าสะอาดให้ลูกค้า "${order.customer_name}" เรียบร้อย ระบบโอนค่ารอบขา 2 (฿${order.leg2_delivery_fee}) ให้คุณครบ 100% แล้ว`
      );
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปิดงานส่งผ้าคืนได้');
    } finally {
      laundryMutatingRef.current = false;
      setLaundryBusyKey(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <DumriHeaderLogo pageTitle="รับงานไรเดอร์" style={{ flex: 1, minWidth: 0 }} />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {/* Rider Auto-detected Location Button */}
          <TouchableOpacity
            style={styles.locationButton}
            onPress={() => setShowLocationModal(true)}
            activeOpacity={0.8}
            accessibilityLabel="ตำแหน่งของไรเดอร์ (จับออโต้)"
          >
            <View style={styles.gpsPulseDot} />
            <TabIcon name="navigation" size={12} color="#0F172A" style={{ marginRight: 4 }} />
            <Text style={styles.locationText} numberOfLines={1}>
              {gpsDetecting ? 'กำลังจับพิกัด...' : locationName}
            </Text>
          </TouchableOpacity>

          <ScreenGuideHelpButton app="rider" topic="rider_job_board" compact />
          <TouchableOpacity
            style={[styles.refreshBtn, { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' }]}
            onPress={() => {
              setSelectedJobForReport(null);
              setReportModalVisible(true);
            }}
            activeOpacity={0.8}
            accessibilityLabel="แจ้งปัญหาไปยังแอดมิน"
          >
            <Text style={{ fontSize: 13 }}>⚠️</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              scrollRef.current?.scrollTo({ y: 260, animated: true });
            }}
            activeOpacity={0.8}
            accessibilityLabel="งานใหม่รอรับ"
          >
            <AnimatedBellBadge
              count={jobs.length + laundryOpenJobs.length}
              size={18}
              bellColor="#0F172A"
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={handleHomePress}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักไรเดอร์"
          >
            <WhiteHomeIcon size={18} color="#0F172A" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={async () => {
              setRefreshing(true);
              const stored = await AsyncStorage.getItem('dumri_rider_is_online');
              const isCurrentlyOnline = stored !== 'false' && isOnlineRef.current;
              if (isCurrentlyOnline) {
                void refreshLocation();
              }
              await loadRiderStatus();
            }}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#0F172A" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => router.push('/(rider)/profile')}
            activeOpacity={0.8}
            accessibilityLabel="โปรไฟล์ไรเดอร์"
          >
            <TabIcon name="user" size={18} color="#0F172A" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              const stored = await AsyncStorage.getItem('dumri_rider_is_online');
              const isCurrentlyOnline = stored !== 'false' && isOnlineRef.current;
              if (isCurrentlyOnline) {
                void refreshLocation();
              }
              await loadRiderStatus();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {/* Online / Offline Toggle Card */}
        <View style={styles.statusCard}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={styles.riderNameText}>
                {profile?.full_name || 'ไรเดอร์ DUMRI'}
              </Text>
              <TouchableOpacity
                onPress={() => router.push('/(rider)/profile')}
                activeOpacity={0.8}
                style={{
                  backgroundColor: '#FEF9C3',
                  borderWidth: 1,
                  borderColor: '#FACC15',
                  borderRadius: 999,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                }}
              >
                <Text style={{ fontSize: 11.5, color: '#854D0E', fontWeight: '800' }}>
                  {riderReview.count > 0
                    ? `⭐ ${riderReview.average.toFixed(1)} (${riderReview.count})`
                    : '⭐ ใหม่'}
                </Text>
              </TouchableOpacity>
            </View>
            <View style={styles.statusRow}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: isOnline ? '#22C55E' : '#EF4444' },
                ]}
              />
              <Text style={styles.statusText}>
                {isOnline ? 'พร้อมรับงานวิ่งส่งอาหาร' : 'ออฟไลน์ (พักการทำงาน)'}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {/* Quick Switcher for Dual Riders */}
            {isDualVehicleRider && (
              <TouchableOpacity
                style={styles.vehicleQuickSwitcherBtn}
                onPress={handleOpenVehicleSwitcher}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 16 }}>{activeVehicleMode === 'car' ? '🚗' : '🏍️'}</Text>
                <View style={{ maxWidth: 100 }}>
                  <Text style={styles.vehicleSwitcherType}>
                    {activeVehicleMode === 'car' ? 'รถยนต์' : 'มอไซค์'}
                  </Text>
                  <Text style={styles.vehicleSwitcherPlate} numberOfLines={1}>
                    {activeVehicleMode === 'car'
                      ? (riderProfile?.car_plate || '-')
                      : (riderProfile?.motorcycle_plate || riderProfile?.vehicle_plate || '-')}
                  </Text>
                </View>
                <Text style={styles.vehicleSwitcherArrow}>▾</Text>
              </TouchableOpacity>
            )}

            <DumriSwitch
              value={isOnline}
              onValueChange={toggleOnline}
              disabled={updating}
            />
          </View>
        </View>

        {/* Prominent Dual-Vehicle Mode Selector Card (โหมดมอเตอร์ไซค์ vs โหมดรถยนต์) */}
        {isDualVehicleRider && (
          <View style={styles.dualModeCard}>
            <View style={styles.dualModeHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.dualModeTitle}>สลับโหมดยานพาหนะรับงาน (2 คัน)</Text>
                <Text style={styles.dualModeSub}>
                  {totalActiveWorkloadCount > 0
                    ? `🔒 ล็อกสลับรถชั่วคราว (มีงานกำลังดำเนินการ ${totalActiveWorkloadCount} งาน)`
                    : 'แตะเลือกโหมดรถที่ใช้ขับจริง ระบบคัดกรองงานให้ตรงประเภทรถอัตโนมัติ'}
                </Text>
              </View>
              {switchingVehicle && <ActivityIndicator size="small" color="#CA8A04" />}
            </View>

            <View style={styles.dualModeButtonsRow}>
              <TouchableOpacity
                style={[
                  styles.dualModeOptionBtn,
                  activeVehicleMode === 'motorcycle' && styles.dualModeOptionBtnActive,
                ]}
                onPress={() => handleSwitchVehicle('motorcycle')}
                disabled={switchingVehicle}
                activeOpacity={0.85}
                accessibilityLabel="เลือกโหมดมอเตอร์ไซค์"
              >
                <View style={styles.dualModeTopLine}>
                  <Text
                    style={[
                      styles.dualModeOptionTitle,
                      activeVehicleMode === 'motorcycle' && styles.dualModeOptionTitleActive,
                    ]}
                  >
                    🏍️ โหมดมอเตอร์ไซค์
                  </Text>
                  {activeVehicleMode === 'motorcycle' && (
                    <View style={styles.dualModeActiveDot} />
                  )}
                </View>
                <Text style={styles.dualModePlateText} numberOfLines={1}>
                  ทะเบียน:{' '}
                  {riderProfile?.motorcycle_plate || riderProfile?.vehicle_plate || 'ยังไม่ระบุ'}
                </Text>
                <Text style={styles.dualModeScopeText}>
                  รับงานส่งอาหาร • ซักผ้า • พัสดุเล็ก • วิน
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.dualModeOptionBtn,
                  activeVehicleMode === 'car' && styles.dualModeOptionBtnActive,
                ]}
                onPress={() => handleSwitchVehicle('car')}
                disabled={switchingVehicle}
                activeOpacity={0.85}
                accessibilityLabel="เลือกโหมดรถยนต์"
              >
                <View style={styles.dualModeTopLine}>
                  <Text
                    style={[
                      styles.dualModeOptionTitle,
                      activeVehicleMode === 'car' && styles.dualModeOptionTitleActive,
                    ]}
                  >
                    🚗 โหมดรถยนต์
                  </Text>
                  {activeVehicleMode === 'car' && <View style={styles.dualModeActiveDot} />}
                </View>
                <Text style={styles.dualModePlateText} numberOfLines={1}>
                  ทะเบียน: {riderProfile?.car_plate || 'ยังไม่ระบุ'}
                </Text>
                <Text style={styles.dualModeScopeText}>
                  รับงานส่งคน (รถยนต์) • พัสดุใหญ่ &gt;20 กก.
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Clear Rider Guide & Cash-Job Rules Quick-Access Card */}
        <TouchableOpacity
          style={{
            backgroundColor: '#EFF6FF',
            borderColor: '#93C5FD',
            borderWidth: 1.5,
            borderRadius: 14,
            padding: 12,
            marginBottom: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
          onPress={() => router.push('/(rider)/guide' as any)}
          activeOpacity={0.85}
          accessibilityLabel="เปิดคู่มือไรเดอร์และกฎรับงานเงินสด"
        >
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              backgroundColor: '#DBEAFE',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <TabIcon name="book" size={19} color="#0369A1" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#0C4A6E' }}>
              คู่มือไรเดอร์ & กฎรับงานเงินสด
            </Text>
            <Text style={{ fontSize: 11.5, color: '#0369A1', marginTop: 1 }} numberOfLines={2}>
              ภาพประกอบสอนใช้ครบ 7 หน้า • เติมเงินรับงานสด • กฎข้อ 26 &amp; เคลม
            </Text>
          </View>
          <View
            style={{
              backgroundColor: '#0369A1',
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 8,
            }}
          >
            <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
              เปิดคู่มือ →
            </Text>
          </View>
        </TouchableOpacity>

        {/* Option 1 Credit / Debt Status Strip */}
        {creditSnapshot && creditSnapshot.creditBalance < 0 && (
          <TouchableOpacity
            style={{
              backgroundColor: creditSnapshot.isDebtOverdue ? '#FEF2F2' : '#FFFBEB',
              borderColor: creditSnapshot.isDebtOverdue ? '#EF4444' : '#F59E0B',
              borderWidth: 1.5,
              borderRadius: 12,
              padding: 11,
              marginBottom: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
            onPress={() => router.push('/(rider)/wallet')}
            activeOpacity={0.85}
          >
            <Text
              style={{
                flex: 1,
                fontSize: 12,
                fontWeight: '800',
                color: creditSnapshot.isDebtOverdue ? '#991B1B' : '#92400E',
                lineHeight: 17,
              }}
            >
              {creditSnapshot.isDebtOverdue
                ? `🔒 ปุ่มออนไลน์ถูกล็อก — ค้างส่งเงินสด ฿${Math.abs(creditSnapshot.creditBalance).toLocaleString()} เกิน ${creditSnapshot.lockHours || 24} ชม.`
                : `⚠️ ค้างส่งเงินสด ฿${Math.abs(creditSnapshot.creditBalance).toLocaleString()} (งานพร้อมเพย์รับได้ปกติและหักกลบหนี้อัตโนมัติ)`}
            </Text>
            <View
              style={{
                backgroundColor: creditSnapshot.isDebtOverdue ? '#DC2626' : '#0F172A',
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 8,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: '900', color: '#FFFFFF' }}>
                {creditSnapshot.isDebtOverdue ? 'ไปเคลียร์ยอดปลดล็อก →' : 'จัดการเครดิต →'}
              </Text>
            </View>
          </TouchableOpacity>
        )}

        {/* Active Ongoing Job Quick-Access Banner */}
        {activeOngoingJob && (
          <TouchableOpacity
            style={{
              backgroundColor: '#FEF08A',
              borderColor: '#FACC15',
              borderWidth: 1.5,
              borderRadius: 14,
              padding: 12,
              marginBottom: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
            onPress={() => router.push('/(rider)/active-job')}
            activeOpacity={0.88}
          >
            <View style={{ flex: 1, marginRight: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#16A34A' }} />
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#854D0E' }}>
                  🛵 มีงานกำลังดำเนินการ ({activeJobsCount + laundryActiveLegs.length}/3 งาน) • #{activeOngoingJob.order_no || activeOngoingJob.id}
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: '#713F12' }} numberOfLines={1}>
                📍 รับที่: {activeOngoingJob.shop_name} ➔ 🏁 ส่ง: {activeOngoingJob.delivery_address}
              </Text>
            </View>
            <View style={{ backgroundColor: '#FACC15', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }}>เปิดนำทางต่อ ›</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* Food Ready Alert Banner */}
        {foodReadyAlert && (
          <View style={styles.foodReadyAlertBanner}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <Text style={{ fontSize: 26 }}>📦</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.foodReadyAlertTitle}>
                  🔔 ร้านค้าทำกับข้าวเสร็จแล้ว พร้อมส่ง!
                </Text>
                <Text style={styles.foodReadyAlertSubtitle}>
                  {foodReadyAlert.shop_name} • ออเดอร์ {foodReadyAlert.order_no}
                </Text>
                <Text style={styles.foodReadyAlertNote}>
                  เสียงแจ้งเตือน: "{ALERT_RIDER_READY_VOICE_TEXT}"
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.foodReadyAlertStopBtn}
              onPress={() => {
                OrderVoiceAlertService.stopAlert();
                setFoodReadyAlert(null);
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.foodReadyAlertStopBtnText}>ปิดเสียง ✓</Text>
            </TouchableOpacity>
          </View>
        )}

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

        {/* Active Laundry Legs Section (ขา 1 รับผ้า / ขา 2 ส่งผ้าสะอาดคืน) */}
        {laundryActiveLegs.length > 0 && (
          <View style={styles.laundryActiveWrap}>
            <Text style={styles.laundryActiveHeading}>
              🧺 งานซัก-อบผ้าที่คุณกำลังรับผิดชอบ ({laundryActiveLegs.length} ขา)
            </Text>
            {laundryActiveLegs.map(({ order, leg }) => {
              const fee = leg === 'leg1' ? order.leg1_delivery_fee : order.leg2_delivery_fee;
              const weightKg = Number(order.actual_weight_kg || order.estimated_weight_kg || 0);
              const busy =
                laundryBusyKey === `pickup-leg1-${order.id}` ||
                laundryBusyKey === `dropoff-leg1-${order.id}` ||
                laundryBusyKey === `deliver-leg2-${order.id}`;
              const previewUri = leg === 'leg1' ? order.basket_photo_url : order.washer_ready_photo_url || order.basket_photo_url;

              return (
                <View key={`active-laundry-${leg}-${order.id}`} style={styles.laundryActiveCard}>
                  <View style={styles.laundryCardTopRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                      <ServiceTileSvgIcon type="laundry" size={28} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.laundryOrderNo}>#{order.order_no}</Text>
                        <View style={styles.laundrySkyPill}>
                          <Text style={styles.laundrySkyPillText}>
                            {leg === 'leg1'
                              ? 'ขา 1: รับตะกร้าผ้าไปจุดซัก (ไม่ต้องรอ)'
                              : 'ขา 2: ส่งผ้าสะอาดคืนลูกค้า'}
                          </Text>
                        </View>
                      </View>
                    </View>
                    <View style={styles.laundryPayoutPill}>
                      <Text style={styles.laundryPayoutLabel}>รับ 100%</Text>
                      <Text style={styles.laundryPayoutVal}>฿{fee}</Text>
                    </View>
                  </View>

                  <View style={styles.laundryRouteSummaryRow}>
                    {previewUri ? (
                      <Image source={{ uri: previewUri }} style={styles.laundryThumb} resizeMode="cover" />
                    ) : null}
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={styles.laundryRouteText} numberOfLines={2}>
                        📍 รับที่: {leg === 'leg1' ? `${order.customer_name} (${order.pickup_address})` : `${order.shop_name} (${order.shop_address})`}
                      </Text>
                      <Text style={styles.laundryRouteText} numberOfLines={2}>
                        🏁 ส่งที่: {leg === 'leg1' ? `${order.shop_name} (${order.shop_address})` : `${order.customer_name} (${order.pickup_address})`}
                      </Text>
                      <Text style={styles.laundryWeightMeta}>
                        ⚖️ น้ำหนัก ~{weightKg} กก. • ระยะทาง {order.distance_km} กม.
                      </Text>
                    </View>
                  </View>

                  {weightKg > 20 && (
                    <View style={styles.laundryOverweightAlert}>
                      <Text style={styles.laundryOverweightText}>
                        ⚠️ น้ำหนักเกิน 20 กก. (+5฿/กก. รวมในค่ารอบแล้ว) แนะนำใช้รถยนต์หรือแยกถุงให้ปลอดภัย
                      </Text>
                    </View>
                  )}

                  {/* Quick Navigation & Call Buttons */}
                  <View style={[styles.laundryActionUtilityRow, { flexWrap: 'wrap' }]}>
                    {leg === 'leg2' ? (
                      <>
                        <TouchableOpacity
                          style={styles.laundryUtilityBtn}
                          onPress={() => {
                            void launchGoogleMapsGpsNavigation(
                              {
                                lat: order.shop_lat,
                                lng: order.shop_lng,
                                name: order.shop_name,
                                address: order.shop_address,
                              },
                              null,
                              activeVehicleMode === 'car' ? 'car' : 'bike'
                            );
                          }}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.laundryUtilityBtnText}>🏪 นำทางไปจุดซัก</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.laundryUtilityBtn}
                          onPress={() => {
                            void launchGoogleMapsGpsNavigation(
                              {
                                lat: order.pickup_lat,
                                lng: order.pickup_lng,
                                name: order.customer_name,
                                address: order.pickup_address,
                              },
                              null,
                              activeVehicleMode === 'car' ? 'car' : 'bike'
                            );
                          }}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.laundryUtilityBtnText}>🏠 นำทางส่งบ้านลูกค้า</Text>
                        </TouchableOpacity>
                      </>
                    ) : (
                      <TouchableOpacity
                        style={styles.laundryUtilityBtn}
                        onPress={() => {
                          const goCustomerPickup = order.leg1_status === 'assigned';
                          void launchGoogleMapsGpsNavigation(
                            goCustomerPickup
                              ? {
                                  lat: order.pickup_lat,
                                  lng: order.pickup_lng,
                                  name: order.customer_name,
                                  address: order.pickup_address,
                                }
                              : {
                                  lat: order.shop_lat,
                                  lng: order.shop_lng,
                                  name: order.shop_name,
                                  address: order.shop_address,
                                },
                            null,
                            activeVehicleMode === 'car' ? 'car' : 'bike'
                          );
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.laundryUtilityBtnText}>
                          {order.leg1_status === 'assigned' ? '🗺️ นำทางรับผ้าลูกค้า' : '🏪 นำทางส่งจุดซัก'}
                        </Text>
                      </TouchableOpacity>
                    )}

                    {order.customer_phone ? (
                      <TouchableOpacity
                        style={[styles.laundryUtilityBtn, styles.laundryUtilityCallBtn]}
                        onPress={() => void callPhoneNumber(order.customer_phone, order.customer_name || 'ลูกค้า')}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.laundryUtilityBtnText, { color: '#0369A1' }]}>
                          📞 โทรลูกค้า ({order.customer_phone})
                        </Text>
                      </TouchableOpacity>
                    ) : null}

                    {order.shop_phone ? (
                      <TouchableOpacity
                        style={[styles.laundryUtilityBtn, styles.laundryUtilityCallBtn]}
                        onPress={() =>
                          void callPhoneNumber(
                            order.shop_phone,
                            (order as any).provider_name || order.shop_name || 'ร้านซัก-อบผ้า'
                          )
                        }
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.laundryUtilityBtnText, { color: '#0F172A' }]}>
                          📞 โทรหาร้านซัก
                        </Text>
                      </TouchableOpacity>
                    ) : null}

                    {(leg === 'leg1'
                      ? order.leg1_status === 'assigned'
                      : order.leg2_status === 'assigned') && (
                      <TouchableOpacity
                        style={[
                          styles.laundryUtilityBtn,
                          { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2' },
                        ]}
                        onPress={() => handleCancelLaundryLeg(order, leg)}
                        disabled={busy}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.laundryUtilityBtnText, { color: '#DC2626' }]}>
                          🔄 ยกเลิกขางาน
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {leg === 'leg1' && order.leg1_status === 'assigned' && (
                    <TouchableOpacity
                      style={styles.laundryPrimaryBtn}
                      onPress={() => handleLaundryLeg1Pickup(order)}
                      disabled={busy}
                      activeOpacity={0.85}
                    >
                      {busy ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Text style={styles.laundryPrimaryBtnText}>
                          📸 ถ่ายรูปรับตะกร้าผ้าจากลูกค้า (จุดที่ 2)
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {leg === 'leg1' && order.leg1_status === 'picked_up' && (
                    <TouchableOpacity
                      style={[styles.laundryPrimaryBtn, { backgroundColor: '#0F172A' }]}
                      onPress={() => handleLaundryLeg1Dropoff(order)}
                      disabled={busy}
                      activeOpacity={0.85}
                    >
                      {busy ? (
                        <ActivityIndicator color="#FACC15" size="small" />
                      ) : (
                        <Text style={[styles.laundryPrimaryBtnText, { color: '#FACC15' }]}>
                          📸 ถ่ายรูปส่งมอบถึงจุดซัก (จบขาที่ 1)
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {leg === 'leg2' &&
                    Number(order.extra_charge_amount || 0) > 0 &&
                    order.extra_charge_status &&
                    !['none', 'paid'].includes(order.extra_charge_status) && (
                      <View
                        style={{
                          marginTop: 8,
                          marginBottom: 4,
                          padding: 10,
                          borderRadius: 10,
                          backgroundColor: '#FFFBEB',
                          borderWidth: 1.5,
                          borderColor: '#F59E0B',
                          gap: 8,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#B45309', lineHeight: 17 }}>
                          ⚠️ ลูกค้ามียอดส่วนต่างน้ำหนักผ้าเพิ่มค้างชำระ +฿{Number(order.extra_charge_amount).toFixed(2)} — กรุณาแจ้งลูกค้าสแกนชำระส่วนต่างในแอปให้ครบก่อนกดส่งมอบผ้าคืน
                        </Text>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#FACC15',
                            borderRadius: 8,
                            paddingVertical: 8,
                            alignItems: 'center',
                          }}
                          onPress={() => {
                            LaundryService.remindCustomerPayment(order.id)
                              .then(() =>
                                showQuickToast('ส่งแจ้งเตือนให้ลูกค้าสแกนชำระยอดส่วนต่างแล้ว ✓', 'success', 2200)
                              )
                              .catch((e: any) => showAlert('แจ้งเตือนไม่สำเร็จ', e?.message));
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '900', color: '#0F172A' }}>
                            🔔 กดแจ้งเตือนลูกค้าสแกนจ่ายส่วนต่าง (+฿{Number(order.extra_charge_amount).toFixed(2)})
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}

                  {leg === 'leg2' && (
                    <TouchableOpacity
                      style={[
                        styles.laundryPrimaryBtn,
                        {
                          backgroundColor:
                            Number(order.extra_charge_amount || 0) > 0 &&
                            order.extra_charge_status &&
                            !['none', 'paid'].includes(order.extra_charge_status)
                              ? '#94A3B8'
                              : '#15803D',
                        },
                      ]}
                      onPress={() => {
                        if (
                          Number(order.extra_charge_amount || 0) > 0 &&
                          order.extra_charge_status &&
                          !['none', 'paid'].includes(order.extra_charge_status)
                        ) {
                          showAlert(
                            'รอลูกค้าชำระยอดส่วนต่างก่อนส่งมอบ ⚖️',
                            `ออเดอร์นี้มียอดส่วนต่างน้ำหนักผ้าเพิ่มค้างชำระ +฿${Number(order.extra_charge_amount).toFixed(2)} กรุณาแจ้งลูกค้าเปิดแอปสแกนจ่ายส่วนต่างให้เรียบร้อยก่อนถ่ายรูปส่งมอบผ้าคืนครับ`
                          );
                          return;
                        }
                        handleLaundryLeg2Delivery(order);
                      }}
                      disabled={busy}
                      activeOpacity={0.85}
                    >
                      {busy ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Text style={styles.laundryPrimaryBtnText}>
                          📸 ถ่ายรูปส่งผ้าสะอาดถึงมือลูกค้า (จุดที่ 4 • ปิดงาน)
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
          </View>
        )}

        {/* Available Jobs Section */}
        {(() => {
          const displayedJobs = jobs.filter((j) =>
            isJobMatchingVehicleMode(j, activeVehicleMode)
          );
          const displayedLaundryJobs =
            activeVehicleMode === 'car'
              ? laundryOpenJobs.filter((item) => {
                  const ord = item.order as any;
                  const weightKg = Number(ord?.actual_weight_kg || ord?.estimated_weight_kg || 0);
                  return Boolean(ord?.requires_car_rider) || weightKg > 20;
                })
              : laundryOpenJobs;

          return (
            <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>
                  รายการงานที่เปิดรับ ({displayedJobs.length + displayedLaundryJobs.length})
                </Text>
                <TouchableOpacity onPress={() => loadAvailableJobs(activeVehicleMode)}>
                  <Text style={styles.refreshLink}>รีเฟรชงาน</Text>
                </TouchableOpacity>
              </View>

              {!isOnlineHydrated ? (
                <View style={styles.centerContainer}>
                  <ActivityIndicator size="large" color="#FACC15" />
                  <Text style={styles.loadingText}>กำลังตรวจสอบสถานะรับงาน...</Text>
                </View>
              ) : !isOnline ? (
                <View style={styles.offlineBox}>
                  <Text style={styles.offlineIcon}>💤</Text>
                  <Text style={styles.offlineTitle}>คุณกำลังอยู่ในสถานะออฟไลน์</Text>
                  <Text style={styles.offlineSub}>
                    เปิดสวิตช์ด้านบนเพื่อเริ่มต้นรับงานวิ่งส่งอาหาร
                  </Text>
                </View>
              ) : loading ? (
                <View style={styles.centerContainer}>
                  <ActivityIndicator size="large" color="#FACC15" />
                  <Text style={styles.loadingText}>กำลังค้นหางานใกล้คุณ...</Text>
                </View>
              ) : displayedJobs.length === 0 && displayedLaundryJobs.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <GrabVehicleIcon
                    type={activeVehicleMode === 'car' ? 'sports_car' : 'bike'}
                    size={56}
                    badgeBg="#F1F5F9"
                    style={{ marginBottom: 12 }}
                  />
                  <Text style={styles.emptyTitle}>
                    {activeVehicleMode === 'car'
                      ? 'ยังไม่มีงานโหมดรถยนต์ในขณะนี้'
                      : 'ยังไม่มีงานใหม่ในขณะนี้'}
                  </Text>
                  <Text style={styles.emptySubtitle}>
                    {activeVehicleMode === 'car'
                      ? 'ระบบแสดงเฉพาะงานเรียกรถยนต์ พัสดุขนาดใหญ่ (>20 กก.) และงานซัก-อบผ้าน้ำหนักเกิน 20 กก. สลับเป็นโหมดมอเตอร์ไซค์เพื่อรับงานส่งอาหารและซักผ้าทั่วไปได้ทันที'
                      : 'ระบบจะแสดงงานทันทีที่มีออเดอร์จากร้านค้าในพื้นที่ของคุณ'}
                  </Text>
                </View>
              ) : (
                <>
                  {displayedLaundryJobs.map(({ order, leg }) => {
              const fee = leg === 'leg1' ? order.leg1_delivery_fee : order.leg2_delivery_fee;
              const weightKg = Number(order.actual_weight_kg || order.estimated_weight_kg || 0);
              const thumbUrl = leg === 'leg1' ? order.basket_photo_url : order.washer_ready_photo_url || order.basket_photo_url;
              const isBusy = laundryBusyKey === `accept-${leg}-${order.id}`;
              const atCapacity = activeJobsCount + laundryActiveLegs.length >= 3;

              return (
                <View key={`open-laundry-${leg}-${order.id}`} style={styles.laundryOpenCard}>
                  <View style={styles.laundryCardTopRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                      <ServiceTileSvgIcon type="laundry" size={26} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.laundryOrderNo}>#{order.order_no}</Text>
                        <View style={styles.laundrySkyPill}>
                          <Text style={styles.laundrySkyPillText}>
                            {leg === 'leg1'
                              ? '🧺 ซัก-อบผ้า • ขา 1 รับผ้า (ไม่ต้องรอซัก)'
                              : '🧺 ซัก-อบผ้า • ขา 2 ส่งผ้าสะอาดคืน'}
                          </Text>
                        </View>
                      </View>
                    </View>
                    <View style={styles.laundryPayoutPill}>
                      <Text style={styles.laundryPayoutLabel}>ค่ารอบรับ 100%</Text>
                      <Text style={styles.laundryPayoutVal}>฿{fee}</Text>
                    </View>
                  </View>

                  <View style={styles.laundryRouteSummaryRow}>
                    {thumbUrl ? (
                      <Image source={{ uri: thumbUrl }} style={styles.laundryThumb} resizeMode="cover" />
                    ) : null}
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={styles.laundryRouteText} numberOfLines={2}>
                        ● จุดรับ: {leg === 'leg1' ? `${order.customer_name} • ${order.pickup_address}` : `${order.shop_name} • ${order.shop_address}`}
                      </Text>
                      <Text style={styles.laundryRouteText} numberOfLines={2}>
                        🏁 จุดส่ง: {leg === 'leg1' ? `${order.shop_name} • ${order.shop_address}` : `${order.customer_name} • ${order.pickup_address}`}
                      </Text>
                      <Text style={styles.laundryWeightMeta}>
                        ⚖️ น้ำหนักประมาณ {weightKg} กก. • ระยะทาง ~{order.distance_km} กม.
                      </Text>
                    </View>
                  </View>

                  {weightKg > 20 && (
                    <View style={styles.laundryOverweightAlert}>
                      <Text style={styles.laundryOverweightText}>
                        ⚠️ น้ำหนักเกิน 20 กก. (คำนวณ +5฿/กก. ในค่ารอบแล้ว) โปรดตรวจความพร้อมของรถ
                      </Text>
                    </View>
                  )}

                  <TouchableOpacity
                    style={[
                      styles.acceptBtn,
                      { backgroundColor: '#FACC15', borderColor: '#EAB308', marginTop: 10 },
                      (isBusy || atCapacity) && styles.acceptBtnDisabled,
                    ]}
                    onPress={() => handleAcceptLaundryLeg(order, leg)}
                    disabled={isBusy || atCapacity}
                    activeOpacity={0.85}
                  >
                    {isBusy ? (
                      <ActivityIndicator color="#0F172A" size="small" />
                    ) : atCapacity ? (
                      <Text style={[styles.acceptBtnText, { color: '#64748B' }]}>
                        ⛔ คิวงานเต็ม 3/3 งาน
                      </Text>
                    ) : (
                      <Text style={styles.acceptBtnText}>
                        {leg === 'leg1'
                          ? `⚡ กดรับงานซักผ้า ขาที่ 1 (รับ ฿${fee})`
                          : `⚡ กดรับงานซักผ้า ขาที่ 2 (รับ ฿${fee})`}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              );
            })}
                  {displayedJobs.map((job) => {
            const isAccepting = acceptingId === job.id;
            const svcType = String(job.service_type || job.order_type || 'food').toLowerCase();
            const isRide = svcType === 'ride';
            const isParcel = svcType === 'parcel' || svcType === 'express';
            const isCashBlocked = job.payment_method === 'cash' && job.can_accept_now === false;
            const reqCredit = Number(job.required_credit || 0);
            const shortfall = Number(job.shortfall_amount || 0);
            const isMultiShopBundle = String(job.shop_name || '').includes('งานพ่วง');
            const bundleShopCountMatch = String(job.shop_name || '').match(/งานพ่วง\s*(\d+)\s*ร้าน/);
            const bundleShopCount = bundleShopCountMatch ? Number(bundleShopCountMatch[1]) : 1;

            const currentWorkloadSlots = computeRiderWorkloadSlots(
              activeRiderOrders,
              laundryActiveLegs.length
            );
            const incomingBundleShops = Math.max(
              1,
              Number(job.bundle_shop_count || 0) ||
                (bundleShopCountMatch ? Number(bundleShopCountMatch[1]) : 1)
            );
            const canAcceptThisJob = canAcceptBundleSlots(
              currentWorkloadSlots,
              incomingBundleShops
            );
            const isQueueFullForThisJob = !canAcceptThisJob;

            return (
              <View
                key={job.id}
                style={[
                  styles.jobCard,
                  isMultiShopBundle && { borderColor: '#F59E0B', borderWidth: 1.8 },
                ]}
              >
                {/* Top Job Header */}
                <View style={styles.jobTopRow}>
                  <View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2, flexWrap: 'wrap' }}>
                      <Text style={styles.jobNo}>#{job.order_no || job.id}</Text>
                      <View style={{
                        backgroundColor: isMultiShopBundle
                          ? '#B45309'
                          : isRide
                          ? '#2563EB'
                          : isParcel
                          ? '#7C3AED'
                          : '#15803D',
                        paddingHorizontal: 8,
                        paddingVertical: 2,
                        borderRadius: 6,
                      }}>
                        <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800' }}>
                          {isMultiShopBundle
                            ? `🛍️ งานพ่วง ${bundleShopCount >= 2 ? bundleShopCount : ''} ร้าน`
                            : isRide
                            ? job.vehicle_type === 'car'
                              ? '🚗 เรียกรถ • รถยนต์'
                              : '🛵 เรียกรถ • รถจักรยานยนต์'
                            : isParcel
                            ? '📦 ส่งพัสดุ / Express'
                            : '🍔 ส่งอาหาร / สินค้า'}
                        </Text>
                      </View>
                      {isMultiShopBundle && (
                        <View
                          style={{
                            backgroundColor: '#DCFCE7',
                            borderWidth: 1,
                            borderColor: '#16A34A',
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 6,
                          }}
                        >
                          <Text style={{ color: '#166534', fontSize: 10.5, fontWeight: '900' }}>
                            🎁 โบนัสพิเศษ +฿1 ทันที
                          </Text>
                        </View>
                      )}
                      {job.dispatch_wave === 1 && (() => {
                        const remSec = job.wave2_opens_at
                          ? Math.max(0, Math.ceil((new Date(job.wave2_opens_at).getTime() - waveNowMs) / 1000))
                          : 20;
                        return (
                          <View style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            backgroundColor: '#FEF9C3',
                            borderWidth: 1,
                            borderColor: '#EAB308',
                            paddingLeft: 4,
                            paddingRight: 8,
                            paddingVertical: 3,
                            borderRadius: 999,
                          }}>
                            <RiderUrgentCountdownRing remainingSec={Math.min(20, remSec)} totalSec={20} size={32} />
                            <Text style={{ color: '#854D0E', fontSize: 10.5, fontWeight: '900' }}>
                              ⚡ สิทธิ์ใกล้ร้าน (≤ 3 กม.)
                            </Text>
                          </View>
                        );
                      })()}
                    </View>
                    <Text style={styles.jobItemsCount}>
                      {isRide
                        ? `ผู้โดยสาร 1 ท่าน • รวม ฿${job.total_amount} (${job.payment_method === 'cash' ? '💵 เงินสด' : '📱 จ่ายแล้ว'})`
                        : `จำนวน ${job.item_count} รายการ • รวม ฿${job.total_amount} (${job.payment_method === 'cash' ? '💵 รับเงินสด' : '📱 จ่ายแล้ว'})`}
                    </Text>
                    {Boolean(job.is_scheduled && job.scheduled_for) && (
                      <View style={styles.scheduledJobBadge}>
                        <Text style={styles.scheduledJobBadgeText}>
                          📅 สั่งล่วงหน้า • ส่งลูกค้า {formatScheduledTimeThai(job.scheduled_for)} (เข้ารับก่อน 40 นาที • {formatClockHHMM(job.rider_dispatch_at)} น.)
                        </Text>
                      </View>
                    )}
                  </View>
                  <View style={styles.payoutBadge}>
                    <Text style={styles.payoutLabel}>
                      {isRide ? 'ค่าโดยสารที่คุณได้รับ (100%)' : 'ค่ารอบที่คุณได้รับ (100%)'}
                    </Text>
                    <Text style={styles.payoutAmount}>฿{job.rider_payout}</Text>
                    {isMultiShopBundle && (
                      <Text style={{ fontSize: 10.5, color: '#15803D', fontWeight: '900', marginTop: 1 }}>
                        + โบนัส ฿1 ทันที
                      </Text>
                    )}
                  </View>
                </View>

                {isMultiShopBundle && (
                  <View
                    style={{
                      backgroundColor: '#FFFBEB',
                      borderWidth: 1,
                      borderColor: '#FDE68A',
                      borderRadius: 10,
                      paddingHorizontal: 10,
                      paddingVertical: 7,
                      marginBottom: 8,
                    }}
                  >
                    <Text style={{ fontSize: 11.5, color: '#92400E', fontWeight: '800' }}>
                      🛍️ แวะรับอาหารครบ {bundleShopCount >= 2 ? `${bundleShopCount} ร้าน` : 'ทุกร้าน'} → ส่งลูกค้าจุดเดียว (ค่ารอบรวมค่าแวะทุกร้านแล้ว + โบนัส +฿1 ทันทีเข้ากระเป๋าโบนัส)
                      {bundleShopCount >= 3 ? ' • 🔒 ล็อกคิวส่งชุดนี้ให้จบก่อนรับงานอื่น' : ''}
                    </Text>
                  </View>
                )}

                {/* Route Box */}
                <View style={styles.routeBox}>
                  {/* Shop / Pickup */}
                  <View style={styles.routeRow}>
                    <Text style={styles.routeDotGreen}>●</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.routePointTitle}>
                        {isRide ? 'จุดรับผู้โดยสาร (จุดรับ):' : isParcel ? 'จุดรับพัสดุ (จุดรับ):' : 'ร้านค้า (จุดรับ):'}
                      </Text>
                      <Text style={styles.routeShopName}>{job.shop_name}</Text>
                      <Text style={styles.routeShopAddress} numberOfLines={1}>
                        {job.shop_address}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.routeLine} />

                  {/* Customer Drop / Destination */}
                  <View style={styles.routeRow}>
                    <Text style={styles.routeDotRed}>●</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.routePointTitle}>
                        {isRide ? 'จุดส่งปลายทาง (จุดส่ง):' : 'ลูกค้า (จุดส่ง):'}
                      </Text>
                      <Text style={styles.routeDropAddress} numberOfLines={2}>
                        {job.drop_zone}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Distance & Time Meta */}
                <View style={styles.jobMetaRow}>
                  <Text style={styles.metaText}>
                    📍 ห่างจากคุณ ~{job.rider_to_shop_km ?? '-'} กม. • {isRide ? 'เดินทาง' : 'ส่ง'} ~{job.distance_km} กม.
                  </Text>
                  <Text style={styles.metaText}>⏱ ~15-20 นาที</Text>
                </View>

                {/* Cash Shortfall Notice when prepaid balance is insufficient */}
                {isCashBlocked && (
                  <View
                    style={{
                      backgroundColor: '#FFFBEB',
                      borderWidth: 1,
                      borderColor: '#F59E0B',
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      marginBottom: 10,
                    }}
                  >
                    <Text style={{ color: '#92400E', fontSize: 12.5, fontWeight: '800', lineHeight: 18 }}>
                      💳 งานเงินสด (ต้องมีเงินเติมรับงาน ฿{reqCredit.toLocaleString()}) • ยอดไม่พอ ขาดอีก ฿{shortfall.toLocaleString()}
                    </Text>
                  </View>
                )}

                {/* Accept Job / Top-up CTA Button */}
                {isCashBlocked ? (
                  <TouchableOpacity
                    style={[
                      styles.acceptBtn,
                      { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' },
                    ]}
                    onPress={() => router.push('/(rider)/wallet')}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.acceptBtnText, { color: '#92400E' }]}>
                      ➕ เติมเงิน ฿{shortfall.toLocaleString()} เพื่อรับงานเงินสดนี้ →
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[
                      styles.acceptBtn,
                      (isAccepting || isQueueFullForThisJob) &&
                        styles.acceptBtnDisabled,
                      isQueueFullForThisJob && {
                        backgroundColor: '#F1F5F9',
                        borderColor: '#CBD5E1',
                      },
                    ]}
                    onPress={() => handleAcceptJob(job.id)}
                    disabled={isAccepting || isQueueFullForThisJob}
                    activeOpacity={0.85}
                  >
                    {isAccepting ? (
                      <ActivityIndicator color="#000000" size="small" />
                    ) : isQueueFullForThisJob ? (
                      <Text style={[styles.acceptBtnText, { color: '#64748B' }]}>
                        {currentWorkloadSlots >= 3
                          ? '⛔ คิวงานเต็ม 3/3 งาน (ข้ามไปส่งไรเดอร์คนอื่น)'
                          : incomingBundleShops >= 3
                          ? '🔒 งานพ่วง 3+ ร้าน ต้องว่าง 0/3 งานก่อนรับ'
                          : `⛔ คิวเหลือไม่พอสำหรับงานพ่วง ${incomingBundleShops} ร้าน`}
                      </Text>
                    ) : (
                      <Text style={styles.acceptBtnText}>
                        {isRide
                          ? `⚡ กดรับงานเรียกรถนี้ (รับ ฿${job.rider_payout})`
                          : isParcel
                          ? `⚡ กดรับงานส่งพัสดุนี้ (รับ ฿${job.rider_payout})`
                          : `⚡ กดรับงานส่งอาหารนี้ (รับ ฿${job.rider_payout})`}
                      </Text>
                    )}
                  </TouchableOpacity>
                )}
              </View>
            );
                  })}
                </>
              )}
            </>
          );
        })()}
      </ScrollView>

      {/* Incoming Job Modal (เด้งเตือนงานใหม่) */}
      <Modal
        visible={
          Boolean(incomingJobAlert) &&
          !showLocationModal &&
          !showVehicleSwitcherModal &&
          !cancelLaundryTarget &&
          !readinessGateVisible &&
          !reportModalVisible
        }
        transparent
        animationType="slide"
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.incomingJobCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.jobAlertBadge}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <GrabVehicleIcon
                  type={incomingJobAlert?.vehicle_type === 'car' ? 'sports_car' : 'bike'}
                  size={24}
                  noBorder
                  badgeBg="transparent"
                />
                <Text style={styles.jobAlertBadgeText}>
                  {incomingJobAlert?.order_type === 'ride'
                    ? incomingJobAlert?.vehicle_type === 'car'
                      ? 'มีงานเรียกรถรับ-ส่งใหม่เข้ามา! (รถยนต์)'
                      : 'มีงานเรียกรถรับ-ส่งใหม่เข้ามา! (รถจักรยานยนต์)'
                    : 'มีงานส่งอาหารใหม่เข้ามา!'}
                </Text>
              </View>
            </View>

            <Text style={styles.incomingJobShop}>
              {incomingJobAlert?.shop_name || (incomingJobAlert?.order_type === 'ride' ? 'บริการเรียกรถ Dumri Ride' : 'ร้านอาหาร Dum-Ri')}
            </Text>
            {Boolean(incomingJobAlert?.is_scheduled && incomingJobAlert?.scheduled_for) && (
              <View style={[styles.scheduledJobBadge, { marginBottom: 8 }]}>
                <Text style={styles.scheduledJobBadgeText}>
                  📅 งานสั่งล่วงหน้า • ส่งลูกค้า {formatScheduledTimeThai(incomingJobAlert?.scheduled_for)} (เข้ารับก่อน 40 นาที)
                </Text>
              </View>
            )}
            <Text style={styles.incomingJobPickup} numberOfLines={1}>
              {incomingJobAlert?.order_type === 'ride'
                ? `📍 จุดรับผู้โดยสาร: ${incomingJobAlert?.shop_address || 'จุดรับผู้โดยสาร'}`
                : `📍 รับที่: ${incomingJobAlert?.shop_address || 'ที่อยู่ร้านค้า'}`}
            </Text>
            <Text style={styles.incomingJobDrop} numberOfLines={1}>
              {incomingJobAlert?.order_type === 'ride'
                ? `🏁 จุดส่งปลายทาง: ${incomingJobAlert?.drop_zone || 'จุดส่งปลายทาง'}`
                : `🏁 ไปส่งที่: ${incomingJobAlert?.drop_zone || 'ที่อยู่ลูกค้า'}`}
            </Text>

            <View style={styles.incomingMetricsRow}>
              <View>
                <Text style={styles.incomingMetricLabel}>
                  {incomingJobAlert?.order_type === 'ride' ? 'ระยะทางเดินทาง' : 'ระยะทางจัดส่ง'}
                </Text>
                <Text style={styles.incomingMetricVal}>{incomingJobAlert?.distance_km} กม.</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.incomingMetricLabel}>
                  {incomingJobAlert?.order_type === 'ride' ? 'ค่าโดยสารที่ได้รับ (100% เต็ม)' : 'ค่ารอบที่ได้รับ (100% เต็ม)'}
                </Text>
                <Text style={styles.incomingPayoutVal}>฿{incomingJobAlert?.rider_payout}</Text>
              </View>
            </View>

            <View style={styles.incomingJobActions}>
              <TouchableOpacity
                style={styles.jobDismissBtn}
                onPress={() => {
                  if (incomingJobAlert) {
                    dismissedJobIds.current.add(incomingJobAlert.id);
                  }
                  OrderVoiceAlertService.stopAlert();
                  setIncomingJobAlert(null);
                }}
              >
                <Text style={styles.jobDismissText}>ข้ามงานนี้</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.jobAcceptBtn}
                onPress={async () => {
                  if (!incomingJobAlert) return;
                  const targetId = incomingJobAlert.id;
                  setIncomingJobAlert(null);
                  await handleAcceptJob(targetId);
                }}
              >
                <Text style={styles.jobAcceptText}>
                  {incomingJobAlert?.order_type === 'ride' ? '⚡ รับงานรับ-ส่งทันที' : '⚡ รับงานส่งทันที'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Rider GPS Location Modal */}
      <Modal visible={showLocationModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.locationModalContent, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={styles.modalGpsIconBox}>
                  <TabIcon name="navigation" size={18} color="#0F172A" />
                </View>
                <View>
                  <Text style={styles.modalTitle}>ตำแหน่งดาวเทียมเรียลไทม์ (Live GPS)</Text>
                  <Text style={styles.modalSub}>ระบบบังคับจับพิกัดจากดาวเทียมเพื่อจับคู่งานส่งอาหารรอบตัวคุณ</Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setShowLocationModal(false)}
                style={styles.modalCloseBtn}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Current Active Location Card */}
            <View style={styles.activeGpsCard}>
              <View style={styles.activeGpsRow}>
                <View style={[styles.gpsLiveIndicator, !isOnline && { backgroundColor: '#FEE2E2' }]}>
                  <View style={[styles.gpsInnerCircle, !isOnline && { backgroundColor: '#EF4444' }]} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.activeGpsLabel}>สถานะสัญญาณ GPS เรียลไทม์:</Text>
                  <Text style={[styles.activeGpsStatus, !isOnline && { color: '#DC2626' }]}>
                    {isOnline
                      ? `🟢 ${gpsSyncIntervalLabel} (ความแม่นยำ ±${accuracy || 10} ม.)`
                      : `🔴 ปิดรับงาน: ปิดระบบติดตามและหยุดการส่งตำแหน่ง GPS แล้ว`}
                  </Text>
                </View>
              </View>

              <View style={styles.activeGpsDetailBox}>
                <View style={styles.gpsDetailRow}>
                  <Text style={styles.gpsDetailLabel}>พื้นที่ปัจจุบัน:</Text>
                  <Text style={styles.gpsDetailValue}>
                    {isOnline ? locationName : 'ปิดรับงาน (ไม่แชร์ตำแหน่ง GPS)'}
                  </Text>
                </View>
                <View style={styles.gpsDetailRow}>
                  <Text style={styles.gpsDetailLabel}>พิกัดสด (Lat, Lng):</Text>
                  <Text style={styles.gpsDetailCoords}>
                    {isOnline ? `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}` : 'หยุดการส่งพิกัด'}
                  </Text>
                </View>
                <View style={styles.gpsDetailRow}>
                  <Text style={styles.gpsDetailLabel}>รอบการส่งตำแหน่ง:</Text>
                  <Text style={[styles.gpsDetailValue, { color: isOnline ? '#FACC15' : '#71717A' }]}>
                    {isOnline
                      ? `ส่งอัตโนมัติทุก ${gpsSyncIntervalMinutes} นาที (รอบถัดไป: อีก ${gpsCountdownMinutes} นาที)`
                      : 'ปิดการทำงานตามการปิดรับงาน'}
                  </Text>
                </View>
                <View style={styles.gpsDetailRow}>
                  <Text style={styles.gpsDetailLabel}>เวลาอัปเดตล่าสุด:</Text>
                  <Text style={styles.gpsDetailTime}>
                    {gpsLastUpdated.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} น.
                  </Text>
                </View>
              </View>

              {/* Refresh / Force Send Auto GPS Button */}
              {isOnline && (
                <TouchableOpacity
                  style={styles.refreshGpsBtn}
                  onPress={async () => {
                    await forceSyncLocation();
                    showAlert(
                      '📡 ส่งตำแหน่งเรียลไทม์สำเร็จ',
                      `อัปเดตพิกัด (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}) ไปยังระบบแล้ว (เริ่มนับรอบ ${gpsSyncIntervalMinutes} นาทีใหม่)`
                    );
                  }}
                  disabled={gpsDetecting}
                  activeOpacity={0.8}
                >
                  {gpsDetecting ? (
                    <ActivityIndicator size="small" color="#050505" style={{ marginRight: 8 }} />
                  ) : (
                    <WhiteRefreshIcon size={16} color="#050505" style={{ marginRight: 8 }} />
                  )}
                  <Text style={styles.refreshGpsBtnText}>
                    {gpsDetecting
                      ? 'กำลังส่งพิกัดดาวเทียม...'
                      : `🔄 ส่งพิกัดเดี๋ยวนี้ (ไม่ต้องรอรอบ ${gpsSyncIntervalMinutes} นาที)`}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Enforced Auto-GPS Info Banner (Replacing manual selection) */}
            <View style={styles.gpsEnforcedBanner}>
              <View style={styles.gpsEnforcedHeader}>
                <Text style={styles.gpsEnforcedIcon}>🛡️</Text>
                <Text style={styles.gpsEnforcedTitle}>เงื่อนไขการแชร์ตำแหน่งตามการรับงาน (Option 1)</Text>
              </View>
              <Text style={styles.gpsEnforcedDesc}>
                • ปิดรับงาน (Offline): หยุดจับและหยุดส่งพิกัด GPS ทันที 100%{'\n'}
                • เปิดรับงาน (ว่าง): ส่งทันที + ทุก 60 นาที (พับแอปส่งทันที + ปลุกทุก 30 นาที){'\n'}
                • ได้งานไปรับของที่ร้าน: ส่งทันที + ทุก 10 นาที{'\n'}
                • กำลังไปส่งลูกค้า (รับของแล้ว): ส่งทันที + ทุก 2 นาที
              </Text>
            </View>

            <TouchableOpacity
              style={styles.modalDoneBtn}
              onPress={() => setShowLocationModal(false)}
            >
              <Text style={styles.modalDoneText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      {/* Report Issue Modal */}
      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => {
          setReportModalVisible(false);
          setSelectedJobForReport(null);
        }}
        reporterRole="rider"
        reporterId={riderId}
        reporterName={profile?.full_name || 'ไรเดอร์ DUMRI'}
        reporterPhone={profile?.phone || ''}
        orderId={selectedJobForReport?.id ?? null}
        orderNo={selectedJobForReport?.order_no ?? null}
        merchantName={selectedJobForReport?.shop_name ?? null}
        addressText={selectedJobForReport?.shop_address ?? null}
      />

      {/* QUICK VEHICLE SWITCHER MODAL (1-SECOND DUAL VEHICLE SWITCH) */}
      <Modal
        visible={showVehicleSwitcherModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowVehicleSwitcherModal(false)}
      >
        <View style={styles.switcherModalOverlay}>
          <View style={[styles.switcherModalContent, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.switcherModalHeader}>
              <View>
                <Text style={styles.switcherModalTitle}>สลับคันขับขี่รับงานด่วน (1 วินาที)</Text>
                <Text style={styles.switcherModalSub}>เลือกรถที่กำลังใช้ขับจริงเพื่อระบบจ่ายงานและคิดราคาถูกต้อง</Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowVehicleSwitcherModal(false)}
                style={styles.switcherModalCloseBtn}
              >
                <TabIcon name="close" color="#64748B" size={20} />
              </TouchableOpacity>
            </View>

            {/* Option 1: Motorcycle */}
            <TouchableOpacity
              style={[
                styles.switcherOptionCard,
                activeVehicleMode === 'motorcycle' && styles.switcherOptionCardActive,
              ]}
              onPress={() => handleSwitchVehicle('motorcycle')}
              disabled={switchingVehicle}
              activeOpacity={0.85}
            >
              <View style={styles.switcherOptionIconCircle}>
                <Text style={{ fontSize: 28 }}>🏍️</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
                  <Text style={styles.switcherOptionName}>โหมดมอเตอร์ไซค์</Text>
                  {activeVehicleMode === 'motorcycle' && (
                    <View style={styles.switcherActiveBadge}>
                      <Text style={styles.switcherActiveBadgeText}>กำลังใช้งาน 🟢</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.switcherOptionModel}>
                  {riderProfile?.motorcycle_model || riderProfile?.vehicle_model || 'ยังไม่ระบุรุ่นรถจักรยานยนต์'}
                </Text>
                <Text style={styles.switcherOptionPlate}>
                  ทะเบียน: {riderProfile?.motorcycle_plate || riderProfile?.vehicle_plate || '-'}
                </Text>
                <Text style={styles.switcherOptionBenefit}>
                  ⚡ รับงานส่งอาหาร • ซักผ้า • พัสดุเล็ก • วิน (เริ่มต้น 15฿)
                </Text>
              </View>
            </TouchableOpacity>

            {/* Option 2: Car */}
            <TouchableOpacity
              style={[
                styles.switcherOptionCard,
                activeVehicleMode === 'car' && styles.switcherOptionCardActive,
              ]}
              onPress={() => handleSwitchVehicle('car')}
              disabled={switchingVehicle}
              activeOpacity={0.85}
            >
              <View style={styles.switcherOptionIconCircle}>
                <Text style={{ fontSize: 28 }}>🚗</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
                  <Text style={styles.switcherOptionName}>โหมดรถยนต์</Text>
                  {activeVehicleMode === 'car' && (
                    <View style={styles.switcherActiveBadge}>
                      <Text style={styles.switcherActiveBadgeText}>กำลังใช้งาน 🟢</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.switcherOptionModel}>
                  {riderProfile?.car_model || 'ยังไม่ระบุรุ่นรถยนต์'}
                </Text>
                <Text style={styles.switcherOptionPlate}>
                  ทะเบียน: {riderProfile?.car_plate || '-'}
                </Text>
                <Text style={styles.switcherOptionBenefit}>
                  💼 รับงานส่งคน (รถยนต์) • พัสดุใหญ่ &gt;20 กก. (เริ่มต้น 35฿)
                </Text>
              </View>
            </TouchableOpacity>

            <View style={styles.safetyLockNote}>
              <TabIcon name="shield" color="#059669" size={16} />
              <Text style={styles.safetyLockNoteText}>
                กฎความปลอดภัย: ระหว่างจัดส่งออเดอร์ระบบจะล็อกไม่ให้สลับคันขับกลางทาง ต้องส่งมอบงานให้เสร็จสิ้นก่อน
              </Text>
            </View>
          </View>
        </View>
      </Modal>

      {/* Rule #26: Mandatory Cancel Reason Modal for Laundry Leg */}
      <Modal
        visible={Boolean(cancelLaundryTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isCancellingLaundryRef.current) {
            setCancelLaundryTarget(null);
            setCancelLaundryReason('');
          }
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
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
              borderRadius: 18,
              padding: 20,
              borderWidth: 1,
              borderColor: '#E2E8F0',
            }}
          >
            <Text style={{ fontSize: 17, fontWeight: '900', color: '#0F172A', marginBottom: 4 }}>
              🔄 ยกเลิกขางานซัก-อบผ้า
            </Text>
            {cancelLaundryTarget ? (
              <Text style={{ fontSize: 12.5, color: '#475569', marginBottom: 14, lineHeight: 18 }}>
                ออเดอร์ #{cancelLaundryTarget.order.order_no || cancelLaundryTarget.order.id} (
                {cancelLaundryTarget.leg === 'leg1'
                  ? 'ขาที่ 1 รับผ้าจากลูกค้า'
                  : 'ขาที่ 2 ส่งผ้าสะอาดคืนลูกค้า'}
                ) • ระบบจะเปิดให้ไรเดอร์ท่านอื่นรับแทนทันที
              </Text>
            ) : null}

            <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#334155', marginBottom: 8 }}>
              เลือกเหตุผลด่วน (บังคับระบุเหตุผล):
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {LAUNDRY_CANCEL_PRESETS.map((preset) => {
                const selected = cancelLaundryReason.trim() === preset;
                return (
                  <TouchableOpacity
                    key={preset}
                    onPress={() => setCancelLaundryReason(preset)}
                    style={{
                      paddingHorizontal: 11,
                      paddingVertical: 7,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: selected ? '#CA8A04' : '#CBD5E1',
                      backgroundColor: selected ? '#FEF9C3' : '#F8FAFC',
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: selected ? '800' : '600',
                        color: selected ? '#854D0E' : '#334155',
                      }}
                    >
                      {preset}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              style={{
                borderWidth: 1,
                borderColor: '#CBD5E1',
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                minHeight: 74,
                fontSize: 13,
                color: '#0F172A',
                backgroundColor: '#F8FAFC',
                textAlignVertical: 'top',
                marginBottom: 14,
              }}
              placeholder="กรอกเหตุผลการยกเลิกขางาน (อย่างน้อย 3 ตัวอักษร)..."
              placeholderTextColor="#94A3B8"
              multiline
              maxLength={240}
              value={cancelLaundryReason}
              onChangeText={setCancelLaundryReason}
              editable={!isCancellingLaundryRef.current}
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: '#F1F5F9',
                  borderWidth: 1,
                  borderColor: '#CBD5E1',
                  borderRadius: 12,
                  paddingVertical: 12,
                  alignItems: 'center',
                }}
                onPress={() => {
                  if (!isCancellingLaundryRef.current) {
                    setCancelLaundryTarget(null);
                    setCancelLaundryReason('');
                  }
                }}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#334155' }}>
                  วิ่งงานต่อ
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1.3,
                  backgroundColor: '#DC2626',
                  borderRadius: 12,
                  paddingVertical: 12,
                  alignItems: 'center',
                  opacity:
                    cancelLaundryReason.trim().length < 3 ||
                    Boolean(
                      cancelLaundryTarget &&
                        laundryBusyKey ===
                          `cancel-${cancelLaundryTarget.leg}-${cancelLaundryTarget.order.id}`
                    )
                      ? 0.5
                      : 1,
                }}
                onPress={() => void handleConfirmCancelLaundryLeg()}
                disabled={
                  cancelLaundryReason.trim().length < 3 ||
                  Boolean(
                    cancelLaundryTarget &&
                      laundryBusyKey ===
                        `cancel-${cancelLaundryTarget.leg}-${cancelLaundryTarget.order.id}`
                  )
                }
                activeOpacity={0.85}
              >
                {cancelLaundryTarget &&
                laundryBusyKey ===
                  `cancel-${cancelLaundryTarget.leg}-${cancelLaundryTarget.order.id}` ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FFFFFF' }}>
                    ยืนยันยกเลิกขางาน
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <AlertReadinessGateModal
        visible={readinessGateVisible}
        role="rider"
        userId={riderId}
        readiness={readinessState}
        mode="blocking_toggle"
        onReadinessChange={setReadinessState}
        onReadyContinue={() => {
          setReadinessGateVisible(false);
          if (pendingGoOnlineRef.current) {
            pendingGoOnlineRef.current = false;
            void toggleOnline(true, true);
          }
        }}
        onDismiss={() => {
          pendingGoOnlineRef.current = false;
          setReadinessGateVisible(false);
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
  brandTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1,
    marginRight: 8,
  },
  portalBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  portalText: {
    color: '#854D0E',
    fontSize: 12,
    fontWeight: '800',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  riderNameText: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  statusText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '600',
  },
  foodReadyAlertBanner: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  foodReadyAlertTitle: {
    color: '#854D0E',
    fontSize: 14,
    fontWeight: '800',
  },
  foodReadyAlertSubtitle: {
    color: '#713F12',
    fontSize: 12,
    marginTop: 2,
    fontWeight: '600',
  },
  foodReadyAlertNote: {
    color: '#854D0E',
    fontSize: 11,
    marginTop: 3,
  },
  foodReadyAlertStopBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foodReadyAlertStopBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  refreshLink: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D97706',
  },
  offlineBox: {
    padding: 36,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    alignItems: 'center',
  },
  offlineIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  offlineTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
  },
  offlineSub: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
  },
  centerContainer: {
    padding: 40,
    alignItems: 'center',
  },
  loadingText: {
    color: '#475569',
    fontSize: 14,
    marginTop: 10,
  },
  emptyContainer: {
    padding: 40,
    alignItems: 'center',
  },
  emptyIcon: {
    fontSize: 44,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
  },
  jobCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    shadowColor: '#0A0A0A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  jobTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  jobNo: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  jobItemsCount: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  payoutBadge: {
    backgroundColor: '#F0FDF4',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    alignItems: 'flex-end',
  },
  payoutLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#166534',
  },
  payoutAmount: {
    fontSize: 20,
    fontWeight: '900',
    color: '#15803D',
  },
  routeBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  routeDotGreen: {
    color: '#22C55E',
    fontSize: 12,
    marginRight: 8,
    marginTop: 2,
  },
  routeDotRed: {
    color: '#EF4444',
    fontSize: 12,
    marginRight: 8,
    marginTop: 2,
  },
  routePointTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#64748B',
    textTransform: 'uppercase',
  },
  routeShopName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  routeShopAddress: {
    fontSize: 13,
    color: '#64748B',
  },
  routeDropAddress: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  routeLine: {
    width: 2,
    height: 16,
    backgroundColor: '#CBD5E1',
    marginLeft: 4,
    marginVertical: 2,
  },
  jobMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  metaText: {
    fontSize: 13,
    color: '#475569',
    fontWeight: '600',
  },
  acceptBtn: {
    height: 48,
    backgroundColor: '#F5B800',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptBtnDisabled: {
    backgroundColor: '#E2E8F0',
  },
  acceptBtnText: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  testRoleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  testRoleLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
  },
  testRoleButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  rolePill: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  rolePillText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  incomingJobCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#F5B800',
    borderRadius: 20,
    padding: 20,
    width: '90%',
    maxWidth: 420,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 10,
  },
  jobAlertBadge: {
    backgroundColor: '#FACC15',
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginBottom: 10,
  },
  jobAlertBadgeText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
  },
  incomingJobShop: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 6,
  },
  incomingJobPickup: {
    color: '#334155',
    fontSize: 13,
    marginBottom: 4,
  },
  incomingJobDrop: {
    color: '#64748B',
    fontSize: 12,
    marginBottom: 14,
  },
  incomingMetricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    borderRadius: 10,
    marginBottom: 16,
  },
  incomingMetricLabel: {
    color: '#64748B',
    fontSize: 13,
    marginBottom: 2,
  },
  incomingMetricVal: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  incomingPayoutVal: {
    color: '#16A34A',
    fontSize: 24,
    fontWeight: '900',
  },
  incomingJobActions: {
    flexDirection: 'row',
    gap: 10,
  },
  jobDismissBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jobDismissText: {
    color: '#64748B',
    fontSize: 14,
    fontWeight: '700',
  },
  jobAcceptBtn: {
    flex: 1.8,
    backgroundColor: '#F5B800',
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jobAcceptText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
  locationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 18,
    maxWidth: 138,
    overflow: 'hidden',
  },
  gpsPulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#22C55E',
    marginRight: 6,
  },
  locationText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  locationStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: '#F8FAFC',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  gpsDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  locationStripText: {
    fontSize: 13,
    color: '#64748B',
    flex: 1,
  },
  locationStripBold: {
    color: '#0F172A',
    fontWeight: '800',
  },
  gpsAutoBadge: {
    fontSize: 12,
    fontWeight: '800',
    color: '#22C55E',
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginLeft: 6,
  },
  locationModalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '85%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalGpsIconBox: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
  },
  activeGpsCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  activeGpsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  gpsLiveIndicator: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: 'rgba(34, 197, 94, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  gpsInnerCircle: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22C55E',
  },
  activeGpsLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  activeGpsStatus: {
    fontSize: 14,
    fontWeight: '800',
    color: '#16A34A',
    marginTop: 1,
  },
  activeGpsDetailBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    gap: 8,
    marginBottom: 12,
  },
  gpsDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpsDetailLabel: {
    fontSize: 13,
    color: '#64748B',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  gpsDetailValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  gpsDetailCoords: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B45309',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  gpsDetailTime: {
    fontSize: 13,
    color: '#64748B',
  },
  refreshGpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
  },
  refreshGpsBtnText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F172A',
  },
  gpsEnforcedBanner: {
    backgroundColor: '#FEF9C3',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#FACC15',
    padding: 16,
    marginBottom: 6,
  },
  gpsEnforcedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  gpsEnforcedIcon: {
    fontSize: 20,
  },
  gpsEnforcedTitle: {
    color: '#854D0E',
    fontSize: 15,
    fontWeight: '800',
  },
  gpsEnforcedDesc: {
    color: '#713F12',
    fontSize: 13,
    lineHeight: 18,
  },
  modalDoneBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  modalDoneText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
  },
  adminMessageBanner: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1.5,
    borderColor: '#C7D2FE',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  adminMessageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  adminMessageTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: '#4338CA',
  },
  adminDismissBtn: {
    backgroundColor: '#E0E7FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#A5B4FC',
  },
  adminDismissText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#3730A3',
  },
  adminMessageBody: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1E1B4B',
    lineHeight: 20,
    marginBottom: 6,
  },
  adminMessageMeta: {
    fontSize: 11,
    color: '#6366F1',
  },
  // 1-Second Quick Vehicle Switcher Styles
  dualModeCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FDE047',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    gap: 10,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  dualModeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dualModeTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0F172A',
  },
  dualModeSub: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 2,
    fontWeight: '600',
  },
  dualModeButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  dualModeOptionBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  dualModeOptionBtnActive: {
    backgroundColor: '#FEFCE8',
    borderColor: '#EAB308',
    borderWidth: 2,
  },
  dualModeTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  dualModeOptionTitle: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#1E293B',
  },
  dualModeOptionTitleActive: {
    color: '#0F172A',
  },
  dualModeActiveDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#16A34A',
  },
  dualModePlateText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  dualModeScopeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#854D0E',
    lineHeight: 15,
  },
  vehicleQuickSwitcherBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#EAB308',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    gap: 6,
  },
  vehicleSwitcherType: {
    fontSize: 11,
    fontWeight: '800',
    color: '#854D0E',
  },
  vehicleSwitcherPlate: {
    fontSize: 10,
    fontWeight: '700',
    color: '#A16207',
  },
  vehicleSwitcherArrow: {
    fontSize: 12,
    fontWeight: '800',
    color: '#854D0E',
    marginLeft: 2,
  },
  switcherModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  switcherModalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    width: '100%',
    maxWidth: 480,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 10,
  },
  switcherModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  switcherModalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#0F172A',
  },
  switcherModalSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  switcherModalCloseBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
  },
  switcherOptionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    gap: 12,
  },
  switcherOptionCardActive: {
    backgroundColor: '#FEFCE8',
    borderColor: '#EAB308',
    borderWidth: 2,
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 2,
  },
  switcherOptionIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  switcherOptionName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  switcherActiveBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  switcherActiveBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#15803D',
  },
  switcherOptionModel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
    marginTop: 1,
  },
  switcherOptionPlate: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 1,
  },
  switcherOptionBenefit: {
    fontSize: 11,
    fontWeight: '600',
    color: '#B45309',
    marginTop: 4,
  },
  safetyLockNote: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 10,
    marginTop: 4,
    gap: 8,
  },
  safetyLockNoteText: {
    flex: 1,
    fontSize: 11,
    color: '#166534',
    fontWeight: '600',
    lineHeight: 16,
  },
  laundryActiveWrap: {
    marginBottom: 14,
    gap: 10,
  },
  laundryActiveHeading: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  laundryActiveCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#0284C7',
    shadowColor: '#0284C7',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 2,
  },
  laundryOpenCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1.5,
    borderColor: '#BAE6FD',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
  },
  laundryCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  laundryOrderNo: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 3,
  },
  laundrySkyPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  laundrySkyPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0369A1',
  },
  laundryPayoutPill: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignItems: 'flex-end',
  },
  laundryPayoutLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#854D0E',
  },
  laundryPayoutVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  laundryRouteSummaryRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  laundryThumb: {
    width: 60,
    height: 60,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
  },
  laundryRouteText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    lineHeight: 17,
  },
  laundryWeightMeta: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0369A1',
  },
  laundryOverweightAlert: {
    marginTop: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 8,
  },
  laundryOverweightText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B91C1C',
    lineHeight: 16,
  },
  laundryPrimaryBtn: {
    marginTop: 10,
    backgroundColor: '#0284C7',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laundryPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  laundryActionUtilityRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  laundryUtilityBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laundryUtilityCallBtn: {
    borderColor: '#BAE6FD',
    backgroundColor: '#F0F9FF',
  },
  laundryUtilityBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  scheduledJobBadge: {
    marginTop: 6,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    alignSelf: 'flex-start',
  },
  scheduledJobBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#3730A3',
  },
});
