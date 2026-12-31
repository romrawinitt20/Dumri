import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  Image,
  RefreshControl,
  Modal,
  TextInput,
  Linking,
  Share,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../src/lib/supabase';
import { useAuth } from '../src/context/AuthContext';
import { useOrderRealtime } from '../src/hooks/useOrderRealtime';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import {
  getCachedOrderSummarySync,
  getOrderDetail,
  uploadPaymentSlip,
  cancelOrderByCustomer,
  cancelBundleUnacceptedOrdersByCustomer,
  requestOrderRefund,
} from '../src/services/orderService';
import { DemoStore } from '../src/services/demoStore';
import { HomePreloadService } from '../src/services/homePreloadService';
import { SlipAutoVerifyService } from '../src/services/slipAutoVerifyService';
import { PromptPaySlipUploader, SlipStatusBanner } from '../src/components/PromptPaySlipUploader';
import { pickSlipImageAsset, prepareSlipPayload } from '../src/utils/slipImageHelper';
import { pickImageWithSourceChoice } from '../src/utils/imagePickerHelper';
import { StorageUploadService } from '../src/services/storageUploadService';
import { WhiteHomeIcon } from '../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../src/components/WhiteRefreshIcon';
import { TabIcon } from '../src/components/TabIcon';
import { CompactSelectDropdown } from '../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { UnifiedOrderStatusHero } from '../src/components/UnifiedOrderStatusHero';
import { switchModalSafely } from '../src/utils/modalTransition';
import {
  AnimatedHeartLikeButton,
  AnimatedStarRatingRow,
  CountdownRingBadge,
  RollingCurrencyText,
} from '../src/components/DumriNumberMotions';
import { makeFontStyle } from '../src/theme/typography';
import { showAlert } from '../src/utils/alert';
import { getOrderDisplayMeta } from '../src/utils/orderDisplayHelper';
import { RealTimeRiderMap } from '../src/components/RealTimeRiderMap';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { resolveCanonicalBundleRiderChatOrderId } from '../src/services/orderChatService';
import {
  DumriCoinService,
  DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN,
  MAX_COINS_PER_ORDER,
  MIN_ORDER_AMOUNT_FOR_REDEEM,
} from '../src/services/dumriCoinService';
import { PromptPayQRCodeCard } from '../src/components/PromptPayQRCodeCard';
import { BankLogo } from '../src/components/BankLogo';
import { MerchantProfileService } from '../src/services/merchantProfileService';
import {
  calculateOrderPrepTargetMinutes,
  clampMerchantPrepMinutes,
  countOrderTotalItems,
  DEFAULT_MERCHANT_PREP_MIN,
  evaluateOrderPrepCountdown,
} from '../src/utils/merchantPrepSla';
import {
  formatClockHHMM,
  formatScheduledTimeThai,
  isScheduledOrderReadyForMerchantAlert,
  isScheduledOrderReadyForRiderDispatch,
} from '../src/utils/scheduledOrder';
import type { OrderStatus, AppRole } from '../src/types/database.types';
import { useLanguage } from '../src/context/LanguageContext';
import { translateFoodOptionText } from '../src/utils/foodOptionTranslator';

const CANCEL_REASONS = [
  'เปลี่ยนใจ / ไม่ต้องการสั่งแล้ว',
  'ต้องการเปลี่ยนที่อยู่จัดส่ง',
  'สั่งรายการอาหารผิด / สั่งซ้ำ',
  'รอนานเกินไป',
  'อื่นๆ',
];

const CANCEL_REASONS_EN: Record<string, string> = {
  'เปลี่ยนใจ / ไม่ต้องการสั่งแล้ว': 'Changed my mind',
  'ต้องการเปลี่ยนที่อยู่จัดส่ง': 'Need to change delivery address',
  'สั่งรายการอาหารผิด / สั่งซ้ำ': 'Ordered wrong items / duplicate order',
  'รอนานเกินไป': 'Waiting too long',
  'อื่นๆ': 'Other',
};

const MERCHANT_REVIEW_CHIPS = [
  { th: '+ อาหารอร่อยมาก', en: '+ Very delicious' },
  { th: '+ ร้อนๆ สดใหม่', en: '+ Hot & fresh' },
  { th: '+ ปริมาณคุ้มค่า', en: '+ Great portion' },
  { th: '+ สะอาด ตรงปก', en: '+ Clean & accurate' },
];

const RIDER_REVIEW_CHIPS = [
  { th: '+ ส่งไว รวดเร็วทันใจ', en: '+ Super fast delivery' },
  { th: '+ สุภาพ บริการดีมาก', en: '+ Polite & helpful' },
  { th: '+ โทรแจ้งก่อนส่ง', en: '+ Called before arrival' },
  { th: '+ ขับขี่ปลอดภัย', en: '+ Safe driving' },
];

function getInitialSeededOrder(targetOrderId: number): any | null {
  if (!Number.isFinite(targetOrderId) || targetOrderId <= 0) return null;
  const cachedSummary = getCachedOrderSummarySync(targetOrderId);
  if (cachedSummary) return cachedSummary;
  const localMatch = DemoStore.getCachedOrdersLocal().find(
    (item) => Number(item.id) === targetOrderId
  );
  return localMatch || null;
}

export default function OrderTrackingScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { id } = useLocalSearchParams<{ id: string }>();
  const orderId = Number(id);
  const { user, profile } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(20);

  const initialSeededOrder = getInitialSeededOrder(orderId);
  const [order, setOrder] = useState<any>(() => initialSeededOrder);
  const [loading, setLoading] = useState<boolean>(
    () => !initialSeededOrder && Number.isFinite(orderId) && orderId > 0
  );
  const [refreshing, setRefreshing] = useState(false);
  const [merchantPrepTimeMin, setMerchantPrepTimeMin] = useState<number>(
    DEFAULT_MERCHANT_PREP_MIN
  );
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [riderMapTouchActive, setRiderMapTouchActive] = useState(false);
  const [mapProximityState, setMapProximityState] = useState<{
    showLiveMap: boolean;
    straightDistM: number | null;
    etaMin: number | null;
    shouldTrack: boolean;
  }>({
    showLiveMap: false,
    straightDistM: null,
    etaMin: null,
    shouldTrack: false,
  });

  // Payment slip upload state
  const [selectedSlipUri, setSelectedSlipUri] = useState<string | null>(null);
  const [selectedSlipBase64, setSelectedSlipBase64] = useState<string | null>(null);
  const [selectedSlipExt, setSelectedSlipExt] = useState<'png' | 'jpg' | 'webp'>('jpg');
  const [uploadingSlip, setUploadingSlip] = useState(false);
  const [slipStatusBanner, setSlipStatusBanner] = useState<SlipStatusBanner | null>(null);

  // Cancel order modal
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [bundleCancelScope, setBundleCancelScope] = useState<'all_unaccepted' | 'single'>('all_unaccepted');
  const [bundleCancelTargetId, setBundleCancelTargetId] = useState<number | null>(null);

  // Review modal state
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [merchantRating, setMerchantRating] = useState(5);
  const [merchantComment, setMerchantComment] = useState('');
  const [riderRating, setRiderRating] = useState(5);
  const [riderComment, setRiderComment] = useState('');
  const [reviewPhoto, setReviewPhoto] = useState<{ uri: string; base64?: string | null } | null>(null);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [submittedRating, setSubmittedRating] = useState<number | null>(null);

  // Proof photo zoom & customer refund request state (v7.35)
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundReasonInput, setRefundReasonInput] = useState('');
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [isFavoriteShop, setIsFavoriteShop] = useState(false);
  const [showOrderSummaryModal, setShowOrderSummaryModal] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);

  const isSubmittingSlipRef = useRef(false);
  const isCancellingRef = useRef(false);
  const isSubmittingReviewRef = useRef(false);
  const isSubmittingRefundRef = useRef(false);
  const isRedeemingOrderCoinRef = useRef(false);
  const loadOrderRef = useRef<() => void>(() => {});

  const [orderCoinBalance, setOrderCoinBalance] = useState<number>(0);
  const [orderCoinCap, setOrderCoinCap] = useState<number>(DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN);
  const [orderCoinMaxPerOrder, setOrderCoinMaxPerOrder] = useState<number>(MAX_COINS_PER_ORDER);
  const [orderCoinMinRedeem, setOrderCoinMinRedeem] = useState<number>(MIN_ORDER_AMOUNT_FOR_REDEEM);
  const [orderCoinMonthlyRemaining, setOrderCoinMonthlyRemaining] = useState<number | null>(null);
  const [selectedOrderCoins, setSelectedOrderCoins] = useState<number>(1);
  const [redeemingOrderCoins, setRedeemingOrderCoins] = useState<boolean>(false);

  const coinOrderObj = order?.order || order;
  const coinOrderStatus = String(coinOrderObj?.status || order?.status || '');
  const isTerminalOrderForCoins = ['delivered', 'cancelled', 'merchant_rejected'].includes(
    coinOrderStatus
  );

  const restoredCoinsWatch = Math.max(
    0,
    Number(order?.bundle_coins_restored ?? order?.order?.bundle_coins_restored ?? 0)
  );

  useEffect(() => {
    let alive = true;
    if (!profile?.id) {
      setOrderCoinBalance(0);
      return;
    }
    // Skip coin summary query when order is already terminal (delivered / cancelled / merchant_rejected)
    if (!order || isTerminalOrderForCoins) {
      return;
    }
    DumriCoinService.getCoinSummary(Number(profile.id))
      .then((s) => {
        if (!alive) return;
        const bal = Math.max(0, Math.floor(Number(s.coins) || 0));
        const maxPer = Math.max(1, Math.min(5, Math.floor(Number(s.maxCoinsPerOrder) || MAX_COINS_PER_ORDER)));
        setOrderCoinBalance(bal);
        setOrderCoinCap(Math.max(0, Number(s.maxRedemptionBahtPerCoin) || 0));
        setOrderCoinMaxPerOrder(maxPer);
        setOrderCoinMinRedeem(Math.max(0, Number(s.minOrderAmountForRedeem) || 0));
        setOrderCoinMonthlyRemaining(s.monthlyBudgetRemainingThb ?? null);
        if (bal > 0) {
          setSelectedOrderCoins(Math.min(maxPer, bal));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [profile?.id, Boolean(order), isTerminalOrderForCoins, restoredCoinsWatch]);

  useEffect(() => {
    if (!mapProximityState.showLiveMap) {
      setRiderMapTouchActive(false);
    }
  }, [mapProximityState.showLiveMap]);

  useEffect(() => {
    setMapProximityState({
      showLiveMap: false,
      straightDistM: null,
      etaMin: null,
      shouldTrack: false,
    });
    if (Number.isFinite(orderId) && orderId > 0) {
      const seeded = getInitialSeededOrder(orderId);
      if (seeded) {
        setOrder(seeded);
        setLoading(false);
      } else {
        setLoading(true);
      }
      loadOrder();
    } else {
      setLoading(false);
    }
  }, [orderId]);

  useOrderRealtime({
    orderId,
    onUpdate: () => {
      loadOrderRef.current();
    },
  });

  // Foreground resume refresh + 15s fallback poll while order is active
  useEffect(() => {
    if (!Number.isFinite(orderId) || orderId <= 0) return;
    const oObj = order?.order || order;
    const bList: any[] = Array.isArray(oObj?.bundle_orders)
      ? oObj.bundle_orders
      : Array.isArray(order?.bundle_orders)
      ? order.bundle_orders
      : [];
    const survivingBundle = bList.filter(
      (bo: any) => !['cancelled', 'merchant_rejected'].includes(String(bo?.status || ''))
    );
    const st = String(
      (bList.length >= 2 && survivingBundle.length > 0 ? survivingBundle[0]?.status : null) ||
        oObj?.status ||
        order?.status ||
        ''
    );
    const isTerminal =
      bList.length >= 2 && survivingBundle.length > 0
        ? survivingBundle.every((bo: any) => String(bo?.status || '') === 'delivered')
        : ['delivered', 'cancelled', 'merchant_rejected'].includes(st);

    const appStateSub =
      Platform.OS !== 'web'
        ? AppState.addEventListener('change', (nextState) => {
            if (nextState === 'active') {
              loadOrderRef.current();
            }
          })
        : null;

    const pollTimer = !isTerminal
      ? setInterval(() => {
          if (AppState.currentState !== 'active') return;
          loadOrderRef.current();
        }, 15000)
      : null;

    return () => {
      appStateSub?.remove();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [orderId, order?.status, order?.order?.status]);

  useEffect(() => {
    const oObj = order?.order || order;
    const mId = Number(oObj?.merchant_id || order?.merchant_id);
    const svcType = String(oObj?.service_type || order?.service_type || 'food').toLowerCase();
    if (!Number.isFinite(mId) || mId <= 0 || svcType !== 'food') return;
    let active = true;
    MerchantProfileService.getPublicMerchant(mId)
      .then((m) => {
        if (active && m && Number(m.prep_time_min) > 0) {
          setMerchantPrepTimeMin(clampMerchantPrepMinutes(Number(m.prep_time_min)));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [order?.merchant_id, order?.order?.merchant_id, order?.service_type, order?.order?.service_type]);

  useEffect(() => {
    const oObj = order?.order || order;
    const mId = Number(oObj?.merchant_id || order?.merchant_id);
    if (!Number.isFinite(mId) || mId <= 0) return;
    AsyncStorage.getItem(`dumri_fav_shop_${mId}`)
      .then((val) => {
        setIsFavoriteShop(val === '1' || val === 'true');
      })
      .catch(() => {});
  }, [order?.merchant_id, order?.order?.merchant_id]);

  const handleToggleFavoriteShop = async (merchantUserId: number) => {
    if (!Number.isFinite(merchantUserId) || merchantUserId <= 0) return;
    const next = !isFavoriteShop;
    setIsFavoriteShop(next);
    try {
      if (next) {
        await AsyncStorage.setItem(`dumri_fav_shop_${merchantUserId}`, '1');
      } else {
        await AsyncStorage.removeItem(`dumri_fav_shop_${merchantUserId}`);
      }
      const existingFavs = HomePreloadService.getCachedFavoriteShopIdsSync() ?? new Set<string>();
      const nextFavs = new Set(existingFavs);
      if (next) {
        nextFavs.add(String(merchantUserId));
      } else {
        nextFavs.delete(String(merchantUserId));
      }
      HomePreloadService.setCachedFavoriteShopIdsSync(nextFavs);
    } catch {}
  };

  useEffect(() => {
    const oObj = order?.order || order;
    const st = String(oObj?.status || order?.status || '');
    const acceptedIso = oObj?.accepted_at || order?.accepted_at;
    if (!['merchant_accepted', 'preparing'].includes(st) || !acceptedIso) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [order]);

  const loadOrder = async () => {
    try {
      const data = await getOrderDetail(orderId);
      setOrder(data);
    } catch (err: any) {
      console.warn('Error loading order:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };
  loadOrderRef.current = () => {
    void loadOrder();
  };

  const handlePickSlip = async () => {
    const picked = await pickSlipImageAsset();
    if (!picked) return;
    setSelectedSlipUri(picked.uri);
    setSelectedSlipBase64(picked.base64);
    setSelectedSlipExt(picked.ext);
    setSlipStatusBanner(null);
  };

  const handleSubmitSlip = async () => {
    if (isSubmittingSlipRef.current) return;
    if (!selectedSlipUri) {
      showAlert(
        tr('ข้อมูลไม่ครบ', 'Missing Transfer Slip'),
        tr('กรุณาเลือกรูปภาพสลิปการโอนเงิน', 'Please upload your bank transfer slip photo.')
      );
      return;
    }

    if (!profile?.id) {
      showAlert(
        tr('ข้อผิดพลาด', 'Error'),
        tr('กรุณาเข้าสู่ระบบก่อนทำรายการ', 'Please sign in before continuing.')
      );
      return;
    }

    isSubmittingSlipRef.current = true;
    try {
      setUploadingSlip(true);
      setSlipStatusBanner(null);
      const orderObj = order?.order || order || {};
      const bundleStopsForSlip = Array.isArray(orderObj.bundle_orders)
        ? orderObj.bundle_orders
        : Array.isArray(order?.bundle_orders)
        ? order.bundle_orders
        : [];
      const survivingStopsForSlip = bundleStopsForSlip.filter(
        (bo: any) => !['cancelled', 'merchant_rejected'].includes(String(bo?.status || ''))
      );
      const effectiveSlipOrderId =
        bundleStopsForSlip.length >= 2 &&
        ['cancelled', 'merchant_rejected'].includes(String(orderObj.status || order?.status || '')) &&
        survivingStopsForSlip.length > 0
          ? Number(survivingStopsForSlip[0]?.id || orderId)
          : orderId;
      const prepared = await prepareSlipPayload(selectedSlipUri, selectedSlipBase64);
      const ext = selectedSlipExt === 'png' || prepared.ext === 'png' ? 'png' : 'jpg';
      const uploadedPath = await uploadPaymentSlip(profile.id, effectiveSlipOrderId, selectedSlipUri, ext);

      const rawSingleTotal = Number(orderObj.total_amount ?? order?.total_amount ?? 0);
      const expectedTotal =
        bundleStopsForSlip.length >= 2
          ? Number(
              orderObj.bundle_payable_total ??
                order?.bundle_payable_total ??
                rawSingleTotal
            )
          : rawSingleTotal;
      const orderPlacedAt = orderObj.placed_at || order?.placed_at || orderObj.created_at || null;

      const verifyResult = await SlipAutoVerifyService.verifyAndSubmitSlip({
        orderId: effectiveSlipOrderId,
        paymentMethod: orderObj.payment_method || order?.payment_method || 'promptpay',
        uploadedSlipPath: uploadedPath,
        slipContentHash: prepared.slipContentHash,
        slipBase64: prepared.base64,
        expectedAmount: expectedTotal > 0 ? expectedTotal : null,
        placedAt: orderPlacedAt,
      });

      setSlipStatusBanner({
        tone: verifyResult.mode === 'auto_approved' ? 'success' : 'warning',
        title:
          verifyResult.mode === 'auto_approved'
            ? tr('✅ ยืนยันสลิปอัตโนมัติสำเร็จ!', '✅ Slip Automatically Verified!')
            : tr('⏳ ส่งสลิปเรียบร้อยแล้ว', '⏳ Slip Submitted Successfully'),
        detail: verifyResult.message,
      });

      showAlert(
        verifyResult.mode === 'auto_approved'
          ? tr('✅ ยืนยันสลิปอัตโนมัติสำเร็จ!', '✅ Slip Automatically Verified!')
          : tr('⏳ ส่งสลิปเรียบร้อยแล้ว', '⏳ Slip Submitted Successfully'),
        verifyResult.message
      );
      setSelectedSlipUri(null);
      setSelectedSlipBase64(null);
      await loadOrder();
    } catch (err: any) {
      const errMsg = err?.message || tr('ไม่สามารถตรวจสอบสลิปได้ กรุณาแนบสลิปฉบับจริง', 'Unable to verify slip. Please attach a real transfer receipt.');
      setSlipStatusBanner({
        tone: 'error',
        title: tr('❌ สลิปไม่ผ่านการตรวจสอบ', '❌ Slip Verification Failed'),
        detail: errMsg,
      });
      showAlert(tr('ไม่สามารถส่งสลิปได้', 'Slip Submission Failed'), errMsg);
    } finally {
      isSubmittingSlipRef.current = false;
      setUploadingSlip(false);
    }
  };

  const handleCancelOrder = async () => {
    if (isCancellingRef.current) return;
    const finalReason = cancelReason.trim() || tr('เปลี่ยนใจ / ยกเลิกก่อนร้านรับออเดอร์', 'Cancelled before merchant accepted');
    if (finalReason.length < 3 || finalReason.length > 500) {
      showAlert(
        tr('เหตุผลสั้นเกินไป', 'Reason Too Short'),
        tr('กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร', 'Please enter at least 3 characters for your cancellation reason.')
      );
      return;
    }

    isCancellingRef.current = true;
    try {
      setCancelling(true);
      const oObj = order?.order || order || {};
      const bStops: any[] = Array.isArray(oObj.bundle_orders)
        ? oObj.bundle_orders
        : Array.isArray(order?.bundle_orders)
        ? order.bundle_orders
        : [];
      const bGroup = String(oObj.bundle_group_id || order?.bundle_group_id || '').trim();
      const unacceptedStops = bStops.filter(
        (bo: any) =>
          ['placed', 'pending_payment'].includes(String(bo?.status || '')) && !bo?.rider_id
      );

      if (bStops.length >= 2 && bGroup && unacceptedStops.length > 0) {
        if (bundleCancelScope === 'all_unaccepted' && unacceptedStops.length >= 2) {
          await cancelBundleUnacceptedOrdersByCustomer(bGroup, finalReason);
        } else {
          const targetId =
            bundleCancelTargetId &&
            unacceptedStops.some((bo: any) => Number(bo?.id) === Number(bundleCancelTargetId))
              ? Number(bundleCancelTargetId)
              : Number(unacceptedStops[0]?.id || orderId);
          await cancelOrderByCustomer(targetId, finalReason);
        }
      } else {
        await cancelOrderByCustomer(orderId, finalReason);
      }

      const wasPaidOrder =
        (order?.order?.payment_status || order?.payment_status) === 'paid';
      setCancelReason('');
      await loadOrder();
      switchModalSafely(
        () => setShowCancelModal(false),
        () =>
          showAlert(
            tr('ยกเลิกสำเร็จ', 'Order Cancelled'),
            wasPaidOrder
              ? tr(
                  'รายการที่เลือกถูกยกเลิกและส่งคำขอคืนเงินให้แอดมินโอนคืนอัตโนมัติเรียบร้อยแล้ว',
                  'The selected order(s) were cancelled and a refund request was automatically submitted to admin.'
                )
              : tr('รายการคำสั่งซื้อที่เลือกถูกยกเลิกเรียบร้อยแล้ว', 'Your selected order(s) have been cancelled.')
          )
      );
    } catch (err: any) {
      showAlert(
        tr('ไม่สามารถยกเลิกได้', 'Cancellation Failed'),
        err.message || tr('เกิดข้อผิดพลาดในการยกเลิก', 'Could not cancel order.')
      );
    } finally {
      isCancellingRef.current = false;
      setCancelling(false);
    }
  };

  const handlePickReviewPhoto = async () => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: tr('แนบรูปรีวิวอาหาร', 'Attach Review Photo'),
        message: tr('บีบอัดขนาดอัตโนมัติเพื่อประหยัดพื้นที่ (ไม่เกิน 512 KB)', 'Auto-compressed to save space (max 512 KB)'),
        allowsEditing: false,
        preset: 'review',
        base64: true,
      });
      if (asset?.uri) {
        setReviewPhoto({ uri: asset.uri, base64: asset.base64 });
      }
    } catch (err: any) {
      showAlert(tr('เกิดข้อผิดพลาด', 'Error'), err?.message || tr('ไม่สามารถเลือกรูปภาพได้', 'Could not select image'));
    }
  };

  const handleSubmitReview = async () => {
    if (isSubmittingReviewRef.current) return;
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Sign In Required'),
        tr('กรุณาเข้าสู่ระบบก่อนส่งคะแนนรีวิว', 'Please sign in before submitting a review.')
      );
      return;
    }
    isSubmittingReviewRef.current = true;
    try {
      setSubmittingReview(true);
      const isPickupReview =
        order?.delivery_mode === 'pickup' || order?.order?.delivery_mode === 'pickup';
      const mRating = merchantRating || 5;
      const mComment = merchantComment.trim();
      const rRating = isPickupReview ? 5 : riderRating || 5;
      const rComment = isPickupReview ? '' : riderComment.trim();

      const oObjForReview = order?.order || order || {};
      const bStopsForReview: any[] = Array.isArray(oObjForReview.bundle_orders)
        ? oObjForReview.bundle_orders
        : Array.isArray(order?.bundle_orders)
        ? order.bundle_orders
        : [];
      const deliveredStopForReview = bStopsForReview.find(
        (bo: any) => String(bo?.status || '') === 'delivered'
      );
      const effectiveReviewOrderId =
        bStopsForReview.length >= 2 &&
        String(oObjForReview.status || order?.status || '') !== 'delivered' &&
        deliveredStopForReview?.id
          ? Number(deliveredStopForReview.id)
          : orderId;

      let uploadedReviewPhotoUrl: string | null = null;
      if (reviewPhoto?.uri) {
        const up = await StorageUploadService.uploadReviewPhoto(
          Number(profile.id),
          effectiveReviewOrderId,
          reviewPhoto.uri,
          reviewPhoto.base64
        );
        uploadedReviewPhotoUrl = up.url;
      }

      const { data: reviewData, error: reviewError } = await supabase.rpc('fn_submit_review_v2', {
        p_order_id: effectiveReviewOrderId,
        p_merchant_rating: mRating,
        p_merchant_comment: mComment,
        p_rider_rating: rRating,
        p_rider_comment: rComment,
        p_tags: [],
        p_photo_url: uploadedReviewPhotoUrl,
      });

      if (reviewError || reviewData?.ok === false) {
        throw new Error(
          reviewError?.message ||
            reviewData?.message ||
            reviewData?.error ||
            tr('ไม่สามารถบันทึกคะแนนรีวิวได้', 'Could not submit review')
        );
      }

      setSubmittedRating(mRating);
      setOrder((prev: any) => ({
        ...prev,
        has_review: true,
        review_rating: mRating,
        order: { ...(prev?.order || prev), has_review: true, review_rating: mRating },
      }));

      setReviewPhoto(null);
      await loadOrder();
      switchModalSafely(
        () => setShowReviewModal(false),
        () =>
          showAlert(
            tr('ขอบคุณสำหรับรีวิว! ⭐', 'Thank you for your review! ⭐'),
            tr(
              'ความคิดเห็นและคะแนนของคุณถูกบันทึกเรียบร้อยแล้ว ขอบคุณที่ช่วยติชมและพัฒนาบริการครับ',
              'Your ratings and feedback have been saved. Thank you for helping us improve!'
            )
          )
      );
    } catch (err: any) {
      showAlert(
        tr('เกิดข้อผิดพลาด', 'Error'),
        err.message || tr('ไม่สามารถส่งรีวิวได้', 'Could not submit review')
      );
    } finally {
      isSubmittingReviewRef.current = false;
      setSubmittingReview(false);
    }
  };

  const getStatusBadge = (status: OrderStatus, isPickupMode = false) => {
    switch (status) {
      case 'pending_payment':
        return { text: tr('รอชำระเงิน / แนบสลิป', 'Awaiting Payment / Slip'), color: '#B45309', bg: '#FEF3C7', icon: '⏳' };
      case 'placed':
        return {
          text: isPickupMode
            ? tr('ส่งคำสั่งซื้อแล้ว รอยืนยันร้าน (รับเอง)', 'Order Placed • Awaiting Store (Pick-up)')
            : tr('ส่งคำสั่งซื้อแล้ว รอยืนยัน', 'Order Placed • Awaiting Store'),
          color: '#1D4ED8',
          bg: '#EFF6FF',
          icon: '📩',
        };
      case 'merchant_accepted':
        return {
          text: isPickupMode
            ? tr('ยืนยันร้าน • รับออเดอร์แล้ว', 'Store Confirmed Order')
            : tr('ร้านค้ารับออเดอร์แล้ว', 'Store Accepted Order'),
          color: '#7C3AED',
          bg: '#F5F3FF',
          icon: '👨‍🍳',
        };
      case 'preparing':
        return {
          text: isPickupMode
            ? tr('กำลังเตรียมอาหาร (รับเองที่ร้าน)', 'Preparing Your Pick-up Order')
            : tr('กำลังปรุงอาหารสดใหม่', 'Preparing Fresh Food'),
          color: '#C2410C',
          bg: '#FFF7ED',
          icon: '🍳',
        };
      case 'ready_for_pickup':
        return isPickupMode
          ? {
              text: tr('พร้อมรับที่ร้าน • เชิญรับอาหารได้เลย', 'Ready for Pick-up at Store!'),
              color: '#15803D',
              bg: '#DCFCE7',
              icon: '🛍️',
            }
          : { text: tr('อาหารพร้อมส่ง รอไรเดอร์', 'Ready for Rider Pick-up'), color: '#0369A1', bg: '#F0F9FF', icon: '📦' };
      case 'rider_assigned':
        return { text: tr('ไรเดอร์กำลังเดินทางไปร้าน', 'Rider Heading to Store'), color: '#0369A1', bg: '#F0F9FF', icon: '🛵' };
      case 'picked_up':
      case 'delivering':
        return { text: tr('ไรเดอร์กำลังนำส่งถึงคุณ', 'Rider On the Way to You'), color: '#B45309', bg: '#FEF9C3', icon: '🚀' };
      case 'delivered':
        return {
          text: isPickupMode
            ? tr('รับอาหารแล้ว • สำเร็จเรียบร้อย', 'Picked Up Successfully')
            : tr('จัดส่งสำเร็จเรียบร้อยแล้ว', 'Delivered Successfully'),
          color: '#15803D',
          bg: '#DCFCE7',
          icon: '✅',
        };
      case 'cancelled':
      case 'merchant_rejected':
        return { text: tr('ยกเลิกคำสั่งซื้อ', 'Order Cancelled'), color: '#B91C1C', bg: '#FEE2E2', icon: '❌' };
      default:
        return { text: status, color: '#475569', bg: '#F1F5F9', icon: '📋' };
    }
  };

  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>{tr('กำลังโหลดข้อมูลคำสั่งซื้อ...', 'Loading order details...')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/(customer)');
              }
            }}
            style={styles.backButton}
          >
            <Text style={styles.backText}>{tr('← กลับ', '← Back')}</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{tr('ไม่พบคำสั่งซื้อ', 'Order Not Found')}</Text>
          <View style={{ width: 44 }} />
        </View>
        <View style={styles.centerContainer}>
          <TabIcon name="search" size={48} color="#64748B" style={{ marginBottom: 16 }} />
          <Text style={styles.notFoundTitle}>{tr(`ไม่พบข้อมูลคำสั่งซื้อ #${orderId}`, `Order #${orderId} not found`)}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => router.replace('/(customer)/orders')}
          >
            <Text style={styles.retryText}>{tr('กลับไปหน้ารายการสั่งซื้อ', 'Back to Orders')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const rawO = order?.order || order || {};
  const bundleOrders: any[] = Array.isArray(rawO.bundle_orders) && rawO.bundle_orders.length >= 2
    ? rawO.bundle_orders
    : Array.isArray(order.bundle_orders) && order.bundle_orders.length >= 2
    ? order.bundle_orders
    : [];
  const isBundleOrder = bundleOrders.length >= 2;
  const activeBundleOrders = bundleOrders.filter(
    (bo: any) => !['cancelled', 'merchant_rejected'].includes(String(bo?.status || ''))
  );
  const rawPrimaryStatus: OrderStatus = rawO.status || order.status || 'placed';
  const primaryWasCancelledWithSurvivors =
    isBundleOrder &&
    ['cancelled', 'merchant_rejected'].includes(String(rawPrimaryStatus)) &&
    activeBundleOrders.length > 0;
  const leadSurvivingBundleStop = primaryWasCancelledWithSurvivors
    ? activeBundleOrders[0]
    : null;
  const survivingRiderStop = primaryWasCancelledWithSurvivors
    ? activeBundleOrders.find((bo: any) => Boolean(bo?.rider_id)) || leadSurvivingBundleStop
    : null;
  const o = leadSurvivingBundleStop
    ? {
        ...rawO,
        merchant_id: leadSurvivingBundleStop.merchant_id ?? rawO.merchant_id,
        shop_name: leadSurvivingBundleStop.shop_name ?? rawO.shop_name,
        shop_phone: leadSurvivingBundleStop.shop_phone ?? rawO.shop_phone,
        pickup_address: leadSurvivingBundleStop.pickup_address ?? rawO.pickup_address,
        shop_address: leadSurvivingBundleStop.pickup_address ?? rawO.shop_address,
        pickup_lat: leadSurvivingBundleStop.pickup_lat ?? rawO.pickup_lat,
        pickup_lng: leadSurvivingBundleStop.pickup_lng ?? rawO.pickup_lng,
        rider_id: survivingRiderStop?.rider_id ?? rawO.rider_id,
        rider_name: survivingRiderStop?.rider_name ?? rawO.rider_name,
        rider_phone: survivingRiderStop?.rider_phone ?? rawO.rider_phone,
        rider_plate: survivingRiderStop?.rider_plate ?? rawO.rider_plate,
        rider_model: survivingRiderStop?.rider_model ?? rawO.rider_model,
        rider_avatar_url: survivingRiderStop?.rider_avatar_url ?? rawO.rider_avatar_url,
      }
    : rawO;
  const canonicalRiderChatOrderId = resolveCanonicalBundleRiderChatOrderId(
    Number(orderId),
    bundleOrders
  );
  const primaryMerchantChatOrderId = leadSurvivingBundleStop?.id
    ? Number(leadSurvivingBundleStop.id)
    : orderId;
  const meta = getOrderDisplayMeta(o, language);
  const orderNo = o.order_no || order.order_no || `DMR-${orderId}`;
  const orderItems = Array.isArray(order.items) && order.items.length > 0
    ? order.items
    : Array.isArray(o.items) && o.items.length > 0
    ? o.items
    : [];

  const calculatedSubtotal = orderItems.reduce(
    (sum: number, it: any) => sum + (Number(it.line_total) || (Number(it.price) || 0) * (Number(it.quantity) || 1)),
    0
  );

  const rawSubtotal = o.subtotal ?? order.subtotal;
  const subtotal =
    rawSubtotal !== undefined && rawSubtotal !== null && Number.isFinite(Number(rawSubtotal))
      ? Number(rawSubtotal)
      : calculatedSubtotal;
  const deliveryFee = Number(o.delivery_fee ?? order.delivery_fee ?? 0);
  const platformFee = Number(o.platform_fee ?? order.platform_fee ?? 0);
  const merchantDiscount = Number(
    o.merchant_discount_amount ?? order.merchant_discount_amount ?? 0
  );
  const merchantPromoTitle =
    String(o.merchant_promotion_title || order.merchant_promotion_title || '');
  const merchantFreeGift =
    String(o.merchant_free_item_name || order.merchant_free_item_name || '');
  const coinRedeemed = Number(o.coin_redeemed ?? order.coin_redeemed ?? 0);
  const coinDiscount = Number(
    o.coin_discount_amount ?? order.coin_discount_amount ?? 0
  );
  const hasMerchantParty = Boolean(o.merchant_id ?? order.merchant_id);
  const rawTotal = o.total_amount ?? order.total_amount;
  const totalAmount =
    rawTotal !== undefined && rawTotal !== null && Number.isFinite(Number(rawTotal))
      ? Number(rawTotal)
      : subtotal + deliveryFee + platformFee;
  const cancellableBundleOrders = bundleOrders.filter(
    (bo: any) =>
      ['placed', 'pending_payment'].includes(String(bo?.status || '')) &&
      !bo?.rider_id &&
      !o?.rider_id
  );
  const effectiveTrackingOrderId = leadSurvivingBundleStop?.id
    ? Number(leadSurvivingBundleStop.id)
    : orderId;
  const summaryBundleOrders = isBundleOrder
    ? activeBundleOrders.length > 0
      ? activeBundleOrders
      : bundleOrders
    : [];
  const bundlePayableTotal = isBundleOrder
    ? Number(
        (activeBundleOrders.length > 0
          ? o.bundle_payable_total ??
            order.bundle_payable_total ??
            activeBundleOrders.reduce((s: number, bo: any) => s + Number(bo?.total_amount || 0), 0)
          : bundleOrders.reduce((s: number, bo: any) => s + Number(bo?.total_amount || 0), 0))
      )
    : totalAmount;
  const summarySubtotal = isBundleOrder
    ? Number(
        summaryBundleOrders
          .reduce((s: number, bo: any) => {
            const sub = bo?.subtotal;
            if (sub !== undefined && sub !== null && Number.isFinite(Number(sub))) {
              return s + Number(sub);
            }
            const boItemList = Array.isArray(bo?.items) ? bo.items : [];
            return (
              s +
              boItemList.reduce(
                (iSum: number, it: any) =>
                  iSum + (Number(it.line_total) || (Number(it.price) || 0) * (Number(it.quantity) || 1)),
                0
              )
            );
          }, 0)
          .toFixed(2)
      )
    : subtotal;
  const summaryDeliveryFee = isBundleOrder
    ? Number(
        summaryBundleOrders
          .reduce((s: number, bo: any) => s + Number(bo?.delivery_fee ?? 0), 0)
          .toFixed(2)
      )
    : deliveryFee;
  const summaryPlatformFee = isBundleOrder
    ? Number(
        summaryBundleOrders
          .reduce((s: number, bo: any) => s + Number(bo?.platform_fee ?? 0), 0)
          .toFixed(2)
      )
    : platformFee;
  const sumBundleMerchantDiscount = isBundleOrder
    ? Number(
        summaryBundleOrders
          .reduce((s: number, bo: any) => s + Number(bo?.merchant_discount_amount ?? 0), 0)
          .toFixed(2)
      )
    : 0;
  const summaryMerchantDiscount = isBundleOrder
    ? sumBundleMerchantDiscount > 0
      ? sumBundleMerchantDiscount
      : merchantDiscount
    : merchantDiscount;
  const sumBundleCoinDiscount = isBundleOrder
    ? Number(
        summaryBundleOrders
          .reduce((s: number, bo: any) => s + Number(bo?.coin_discount_amount ?? 0), 0)
          .toFixed(2)
      )
    : 0;
  const summaryCoinDiscount = isBundleOrder
    ? sumBundleCoinDiscount > 0
      ? sumBundleCoinDiscount
      : coinDiscount
    : coinDiscount;
  const sumBundleCoinRedeemed = isBundleOrder
    ? summaryBundleOrders.reduce((s: number, bo: any) => s + Number(bo?.coin_redeemed ?? 0), 0)
    : 0;
  const summaryCoinRedeemed = isBundleOrder
    ? sumBundleCoinRedeemed > 0
      ? sumBundleCoinRedeemed
      : coinRedeemed
    : coinRedeemed;
  const summaryTotalAmount = isBundleOrder ? bundlePayableTotal : totalAmount;
  const effectivePayableAmount = summaryTotalAmount;
  const dropAddress = o.drop_address || order.drop_address || o.delivery_address || order.delivery_address || tr('ที่อยู่จัดส่งของคุณ', 'Your delivery address');
  const dropDetail = o.drop_detail || order.drop_detail;
  const contactPhone = o.contact_phone || order.contact_phone || '';
  const distanceKm = Number(o.distance_km ?? order.distance_km ?? 0);
  const orderStatus: OrderStatus =
    (leadSurvivingBundleStop?.status as OrderStatus) || rawPrimaryStatus;
  const paymentMethod = o.payment_method || order.payment_method || 'promptpay';
  const paymentStatus =
    (leadSurvivingBundleStop?.payment_status as any) ||
    o.payment_status ||
    order.payment_status ||
    'unpaid';
  const hasReview = !!(o.has_review || order.has_review);
  const rawPlacedAt = o.placed_at || order.placed_at || o.created_at || order.created_at;
  const shopPhone = o.shop_phone || o.merchant_phone || order.shop_phone || order.merchant_phone || '';
  const riderPhone = o.rider_phone || order.rider_phone || '';
  const riderName = o.rider_name || order.rider_name || '';
  const riderAvatarUrl = o.rider_avatar_url || order.rider_avatar_url || '';
  const riderRatingAvg = Number(o.rider_rating_avg ?? order.rider_rating_avg ?? 0);
  const riderRatingCount = Number(o.rider_rating_count ?? order.rider_rating_count ?? 0);
  const riderPlate = o.rider_plate || order.rider_plate || '';
  const riderModel = o.rider_model || order.rider_model || o.vehicle_model || order.vehicle_model || '';

  const formatOrderTime = (dateStr?: string) => {
    if (!dateStr) return tr('เมื่อสักครู่', 'Just now');
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return tr('เมื่อสักครู่', 'Just now');
      return language === 'en'
        ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
        : d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
    } catch {
      return tr('เมื่อสักครู่', 'Just now');
    }
  };

  const isSelfPickupOrder =
    order?.delivery_mode === 'pickup' || o?.delivery_mode === 'pickup';
  const vatEnabled = Boolean(o.vat_enabled ?? order.vat_enabled ?? false);
  const vatMode = String(o.vat_mode || order.vat_mode || 'exclusive');
  const vatRate = Number(o.vat_rate ?? order.vat_rate ?? 7);
  const vatAmount = Number(o.vat_amount ?? order.vat_amount ?? 0);

  const badge = getStatusBadge(orderStatus, isSelfPickupOrder);
  // Rule #26: Customers can cancel while status is placed or pending_payment, even if payment_status is paid
  const canCancel = isBundleOrder
    ? cancellableBundleOrders.length > 0
    : orderStatus === 'placed' || orderStatus === 'pending_payment';
  const handleOpenMainCancelModal = () => {
    if (isBundleOrder && cancellableBundleOrders.length > 0) {
      setBundleCancelScope(
        cancellableBundleOrders.length >= 2 ? 'all_unaccepted' : 'single'
      );
      setBundleCancelTargetId(Number(cancellableBundleOrders[0]?.id || orderId));
    }
    setShowCancelModal(true);
  };
  const handleOpenBundleSingleCancelModal = (targetId: number) => {
    setBundleCancelScope('single');
    setBundleCancelTargetId(targetId);
    setShowCancelModal(true);
  };
  const handleShareOrderStatus = async () => {
    try {
      const cleanNo = String(orderNo || '').replace(/^DMR-/, '') || String(orderId);
      const shopTitle = o.shop_name || order.shop_name || 'DUMRI';
      await Share.share({
        message: tr(
          `ติดตามออเดอร์ DUMRI #${cleanNo} (${shopTitle})\nสถานะ: ${badge.text}\nยอดสุทธิ: ฿${summaryTotalAmount}`,
          `Track DUMRI Order #${cleanNo} (${shopTitle})\nStatus: ${badge.text}\nTotal: ฿${summaryTotalAmount}`
        ),
      });
    } catch {
      // user cancelled share sheet
    }
  };
  const isPaymentPending =
    orderStatus !== 'cancelled' &&
    orderStatus !== 'merchant_rejected' &&
    paymentStatus === 'unpaid' &&
    (paymentMethod === 'promptpay' || paymentMethod === 'transfer');
  const hasPendingPayment = Boolean(o.has_pending_payment || order.has_pending_payment);
  const refundStatus = String(o.refund_status || order.refund_status || '');
  const singleRefundAmount = Number(o.refund_amount ?? order.refund_amount ?? 0);
  const restoredCoinsCount = Math.max(
    0,
    Number(o.bundle_coins_restored ?? order.bundle_coins_restored ?? 0)
  );
  const bundleCancelledPaidStops = isBundleOrder
    ? bundleOrders.filter(
        (bo: any) =>
          bo?.payment_status === 'paid' &&
          bo?.payment_method !== 'cash' &&
          ['cancelled', 'merchant_rejected'].includes(String(bo?.status || ''))
      )
    : [];
  const effectiveRefundStatus =
    bundleCancelledPaidStops.length > 0
      ? bundleCancelledPaidStops.some((bo: any) => !bo?.refund_status)
        ? ''
        : String(bundleCancelledPaidStops[0]?.refund_status || refundStatus || '')
      : refundStatus;
  const effectiveRefundAmount =
    bundleCancelledPaidStops.length > 0
      ? Number(
          bundleCancelledPaidStops
            .reduce(
              (sum: number, bo: any) =>
                sum +
                (Number(bo?.refund_amount) > 0
                  ? Number(bo.refund_amount)
                  : Number(bo?.total_amount || 0)),
              0
            )
            .toFixed(2)
        )
      : singleRefundAmount > 0
      ? Number(singleRefundAmount.toFixed(2))
      : summaryTotalAmount;
  const pickupPhotoUrl = String(o.pickup_photo_url || order.pickup_photo_url || '');
  const deliveryPhotoUrl = String(o.delivery_photo_url || order.delivery_photo_url || '');
  const isRefundEligible =
    (paymentStatus === 'paid' &&
      paymentMethod !== 'cash' &&
      (orderStatus === 'cancelled' || orderStatus === 'merchant_rejected')) ||
    bundleCancelledPaidStops.length > 0;

  const minOrderRemaining = isBundleOrder ? Math.max(1, activeBundleOrders.length) : 1;
  const maxOrderCoinsUsable = Math.max(0, Math.min(orderCoinMaxPerOrder, orderCoinBalance));
  const safeOrderCoinCount = Math.max(1, Math.min(selectedOrderCoins, Math.max(1, maxOrderCoinsUsable)));
  const orderBelowMinRedeem = orderCoinMinRedeem > 0 && effectivePayableAmount < orderCoinMinRedeem;
  const orderCoinBudgetFull = orderCoinMonthlyRemaining != null && orderCoinMonthlyRemaining <= 0;
  const calcOrderCoinDiscount = (coins: number) => {
    if (orderBelowMinRedeem || orderCoinBudgetFull) return 0;
    let d = Math.max(
      0,
      Math.min(
        Math.max(0, Math.min(orderCoinMaxPerOrder, Math.floor(Number(coins) || 0))) *
          Math.max(0, orderCoinCap),
        Math.max(0, effectivePayableAmount - minOrderRemaining)
      )
    );
    if (orderCoinMonthlyRemaining != null && Number.isFinite(orderCoinMonthlyRemaining)) {
      d = Math.min(d, Math.max(0, orderCoinMonthlyRemaining));
    }
    return Number(d.toFixed(2));
  };
  const orderCoinPreview = calcOrderCoinDiscount(safeOrderCoinCount);
  const canRedeemCoinsOnOrder =
    Boolean(profile?.id) &&
    maxOrderCoinsUsable > 0 &&
    orderCoinCap > 0 &&
    summaryCoinRedeemed <= 0 &&
    summaryCoinDiscount <= 0 &&
    isPaymentPending &&
    !hasPendingPayment &&
    (orderStatus === 'placed' || orderStatus === 'pending_payment') &&
    !orderBelowMinRedeem &&
    !orderCoinBudgetFull &&
    orderCoinPreview > 0;

  const handleRedeemCoinsOnOrder = async () => {
    if (isRedeemingOrderCoinRef.current || redeemingOrderCoins) return;
    isRedeemingOrderCoinRef.current = true;
    try {
      setRedeemingOrderCoins(true);
      const res = await DumriCoinService.redeemCoinsOnOrder(effectiveTrackingOrderId, safeOrderCoinCount);
      setOrderCoinBalance(res.balance_after);
      await loadOrder();
      showAlert(
        tr('🪙 ใช้เหรียญดำริสำเร็จ', '🪙 DUMRI Coins Applied'),
        tr(
          `ลดยอดชำระลง ฿${Number(res.discount_amount).toFixed(2)} แล้ว ยอด QR พร้อมเพย์อัปเดตเป็น ฿${Number(res.new_total_amount).toFixed(2)}`,
          `Discounted -฿${Number(res.discount_amount).toFixed(2)}. Your PromptPay QR is now ฿${Number(res.new_total_amount).toFixed(2)}.`
        )
      );
    } catch (err: any) {
      showAlert(
        tr('ใช้เหรียญดำริไม่สำเร็จ', 'Coin Discount Failed'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      isRedeemingOrderCoinRef.current = false;
      setRedeemingOrderCoins(false);
    }
  };

  const handleSubmitRefundRequest = async () => {
    if (isSubmittingRefundRef.current || refundSubmitting) return;
    isSubmittingRefundRef.current = true;
    try {
      setRefundSubmitting(true);
      const reasonText =
        refundReasonInput.trim() || 'ขอคืนเงินออเดอร์ที่ถูกยกเลิกหลังชำระเงินแล้ว';
      if (isBundleOrder) {
        const eligibleStops = bundleOrders.filter(
          (bo: any) =>
            bo?.payment_status === 'paid' &&
            bo?.payment_method !== 'cash' &&
            ['cancelled', 'merchant_rejected'].includes(String(bo?.status || '')) &&
            !bo?.refund_status
        );
        if (eligibleStops.length > 0) {
          for (const bo of eligibleStops) {
            await requestOrderRefund(Number(bo.id), reasonText);
          }
        } else {
          await requestOrderRefund(orderId, reasonText);
        }
      } else {
        await requestOrderRefund(orderId, reasonText);
      }
      setShowRefundModal(false);
      setRefundReasonInput('');
      await loadOrder();
      showAlert(
        tr('✅ ส่งคำขอคืนเงินเรียบร้อยแล้ว', '✅ Refund Request Submitted'),
        tr(
          'ทีมแอดมินได้รับคำขอคืนเงินของคุณแล้ว จะเร่งตรวจสอบและโอนเงินคืนเข้าบัญชีพร้อมเพย์ของคุณโดยเร็วที่สุดครับ',
          'Our admin team has received your refund request and will process it as quickly as possible.'
        )
      );
    } catch (err: any) {
      showAlert(
        tr('ส่งคำขอคืนเงินไม่สำเร็จ', 'Refund Request Failed'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      isSubmittingRefundRef.current = false;
      setRefundSubmitting(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      {/* Header — Minimalist Unified Obsidian × Carbon Gold */}
      <View style={styles.header}>
        <View style={styles.headerLeftGroup}>
          <TouchableOpacity
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/(customer)');
              }
            }}
            style={styles.backButton}
            accessibilityLabel={tr('ย้อนกลับ', 'Back')}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M15 18l-6-6 6-6" stroke="#0A0A0A" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {tr(`#${String(orderNo || '').replace(/^DMR-/, '')}`, `#${String(orderNo || '').replace(/^DMR-/, '')}`)}
          </Text>
        </View>
        <View style={styles.headerRightGroup}>
          <TouchableOpacity
            onPress={() => setShowHelpModal(true)}
            style={styles.headerHelpBtn}
            activeOpacity={0.75}
            accessibilityLabel={tr('ขอความช่วยเหลือ', 'Help')}
          >
            <Text style={styles.headerHelpBtnText} numberOfLines={1}>
              {tr('ขอความช่วยเหลือ', 'Help')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void handleShareOrderStatus()}
            style={styles.refreshBtn}
            activeOpacity={0.75}
            accessibilityLabel={tr('แชร์สถานะออเดอร์', 'Share order status')}
          >
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
              <Path d="M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4" stroke="#0A0A0A" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>
          <ScreenGuideHelpButton app="customer" topic="customer_order_tracking" compact variantStyle="floatingCircle" style={{ width: 30, height: 30, borderRadius: 15 }} />
          <TouchableOpacity
            onPress={() => router.push('/(customer)')}
            style={styles.refreshBtn}
            accessibilityLabel={tr('กลับหน้าหลัก', 'Home')}
          >
            <WhiteHomeIcon size={15} color="#0A0A0A" />
          </TouchableOpacity>
          <TouchableOpacity onPress={loadOrder} style={styles.refreshBtn} accessibilityLabel={tr('รีเฟรช', 'Refresh')}>
            <WhiteRefreshIcon size={15} color="#0A0A0A" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.container}
        scrollEnabled={!riderMapTouchActive}
        contentContainerStyle={[styles.content, { paddingBottom: sheetBottomPad + 64 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadOrder();
            }}
            tintColor="#F5B800"
          />
        }
      >
        {/* CARD 1: Unified Live Status, ETA & 4-Step DUMRI Brand Progress Card */}
        <View style={[styles.statusCard, orderStatus === 'cancelled' || orderStatus === 'merchant_rejected' ? { borderTopColor: '#DC2626' } : orderStatus === 'delivered' ? { borderTopColor: '#15803D' } : null]}>
          <UnifiedOrderStatusHero
            orderStatus={orderStatus}
            serviceType={meta.serviceType}
            isSelfPickup={isSelfPickupOrder}
            isBundle={isBundleOrder}
            bundleCount={bundleOrders.length}
            isScheduled={Boolean(o.is_scheduled || order.is_scheduled)}
            scheduledLabel={
              (o.scheduled_for || order.scheduled_for)
                ? formatScheduledTimeThai(o.scheduled_for || order.scheduled_for, new Date(), language === 'en' ? 'en' : 'th')
                : null
            }
            placedAt={rawPlacedAt}
            acceptedAt={o.accepted_at || order.accepted_at}
            prepTargetMin={calculateOrderPrepTargetMinutes(
              countOrderTotalItems({ items: orderItems }),
              merchantPrepTimeMin
            )}
            distanceKm={distanceKm}
            proximityEtaMin={mapProximityState.etaMin}
            timeLabel={formatOrderTime(rawPlacedAt)}
            tr={tr}
          />

          {o.cancel_reason && (
            <View style={styles.cancelBox}>
              <Text style={styles.cancelLabel}>{tr('เหตุผลที่ยกเลิก:', 'Cancellation Reason:')}</Text>
              <Text style={styles.cancelVal}>{o.cancel_reason}</Text>
            </View>
          )}

          {!isRefundEligible && restoredCoinsCount > 0 && (
            <View
              style={{
                marginTop: 10,
                backgroundColor: '#FFF8E1',
                borderWidth: 1,
                borderColor: '#F5B800',
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
            >
              <Text style={{ color: '#9A6B00', fontSize: 12, lineHeight: 17, ...makeFontStyle('700', 'thai') }}>
                {tr(
                  `🪙 คืนเหรียญดำริ +${restoredCoinsCount} เหรียญ กลับเข้ากระเป๋าของคุณอัตโนมัติแล้ว`,
                  `🪙 +${restoredCoinsCount} DUMRI Coin(s) automatically restored to your wallet`
                )}
              </Text>
            </View>
          )}

          {/* Self-Pickup 4-Step Progress Stepper (ยืนยันร้าน -> กำลังเตรียม -> พร้อมรับที่ร้าน -> รับอาหารแล้ว) */}
          {isSelfPickupOrder && !['cancelled', 'merchant_rejected'].includes(orderStatus) && (() => {
            const pickupSteps = [
              { key: 'merchant_accepted', label: tr('ยืนยันร้าน', 'Store Confirmed') },
              { key: 'preparing', label: tr('กำลังเตรียม', 'Preparing') },
              { key: 'ready_for_pickup', label: tr('พร้อมรับที่ร้าน', 'Ready at Store') },
              { key: 'delivered', label: tr('รับอาหารแล้ว', 'Picked Up') },
            ];
            const activeStepIdx =
              orderStatus === 'delivered'
                ? 3
                : orderStatus === 'ready_for_pickup'
                ? 2
                : orderStatus === 'preparing'
                ? 1
                : orderStatus === 'merchant_accepted'
                ? 0
                : -1;
            return (
              <View
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: '#F8FAFC',
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  {pickupSteps.map((st, idx) => {
                    const done = idx <= activeStepIdx;
                    const isCurrent = idx === activeStepIdx;
                    return (
                      <View key={st.key} style={{ flex: 1, alignItems: 'center' }}>
                        <View
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 12,
                            backgroundColor: done ? '#16A34A' : '#E2E8F0',
                            borderWidth: isCurrent ? 2 : 0,
                            borderColor: '#FACC15',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginBottom: 4,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11,
                              color: done ? '#FFFFFF' : '#64748B',
                              ...makeFontStyle('800'),
                            }}
                          >
                            {done ? '✓' : idx + 1}
                          </Text>
                        </View>
                        <Text
                          style={{
                            fontSize: 10.5,
                            textAlign: 'center',
                            color: done ? '#0F172A' : '#94A3B8',
                            ...makeFontStyle(isCurrent ? '800' : '600'),
                          }}
                          numberOfLines={1}
                        >
                          {st.label}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            );
          })()}

          {/* Scheduled Pre-order Timeline Card */}
          {(o.is_scheduled || order.is_scheduled) &&
            (o.scheduled_for || order.scheduled_for) &&
            (() => {
              const schedIso = o.scheduled_for || order.scheduled_for;
              const alertIso = o.merchant_alert_at || order.merchant_alert_at;
              const dispatchIso = o.rider_dispatch_at || order.rider_dispatch_at;
              const merchantNotified = isScheduledOrderReadyForMerchantAlert(o, nowTick);
              const riderDispatched = isScheduledOrderReadyForRiderDispatch(o, nowTick);
              const isPickupMode = (o.delivery_mode || order.delivery_mode) === 'pickup';
              return (
                <View style={styles.scheduledBannerCard}>
                  <Text style={styles.scheduledBannerTitle}>
                    {tr(
                      `📅 ออเดอร์สั่งล่วงหน้า • นัดรับ ${formatScheduledTimeThai(schedIso, new Date(), 'th')}`,
                      `📅 Pre-order • Receive at ${formatScheduledTimeThai(schedIso, new Date(), 'en')}`
                    )}
                  </Text>
                  <Text style={styles.scheduledBannerRow}>
                    {tr(
                      `🏪 แจ้งร้านค้าเตรียมอาหาร: ${formatClockHHMM(alertIso)} น. • `,
                      `🏪 Store prep alert: ${formatClockHHMM(alertIso)} • `
                    )}
                    {merchantNotified
                      ? tr('แจ้งร้านแล้ว ✅', 'Alerted ✅')
                      : tr('รอถึงเวลาแจ้งร้าน ⏳', 'Waiting for alert time ⏳')}
                  </Text>
                  {!isPickupMode && (
                    <Text style={styles.scheduledBannerRow}>
                      {tr(
                        `🛵 เรียกไรเดอร์เข้ารับ (ก่อน 40 นาที): ${formatClockHHMM(dispatchIso)} น. • `,
                        `🛵 Rider pickup (40 min prior): ${formatClockHHMM(dispatchIso)} • `
                      )}
                      {riderDispatched
                        ? tr('เปิดรับไรเดอร์แล้ว ✅', 'Dispatched ✅')
                        : tr('รอถึงเวลาเรียกไรเดอร์ ⏳', 'Waiting for dispatch ⏳')}
                    </Text>
                  )}
                </View>
              );
            })()}

          {/* Synced Food Prep SLA ETA */}
          {!['parcel', 'car', 'bike', 'laundry'].includes(meta.serviceType) &&
            ['placed', 'merchant_accepted', 'preparing'].includes(orderStatus) &&
            !(
              (o.is_scheduled || order.is_scheduled) &&
              orderStatus === 'placed' &&
              !isScheduledOrderReadyForMerchantAlert(o, nowTick)
            ) &&
            (() => {
              const totalPieces = countOrderTotalItems({ items: orderItems });
              const targetMin = calculateOrderPrepTargetMinutes(totalPieces, merchantPrepTimeMin);
              const acceptedAtIso = o.accepted_at || order.accepted_at;
              if (orderStatus === 'placed') {
                return (
                  <View style={styles.prepSyncPill}>
                    <Text style={styles.prepSyncText}>
                      {tr(
                        `⏱️ เวลาเตรียมอาหารโดยประมาณ ${targetMin} นาที (${totalPieces} ชิ้น)`,
                        `⏱️ Est. prep time ~${targetMin} min (${totalPieces} pcs)`
                      )}
                    </Text>
                  </View>
                );
              }
              const cd = evaluateOrderPrepCountdown(acceptedAtIso, targetMin, nowTick);
              if (cd.state === 'waiting') {
                return (
                  <View style={styles.prepSyncPill}>
                    <Text style={styles.prepSyncText}>
                      {tr(
                        `👨‍🍳 ร้านกำลังเตรียมอาหาร • ประมาณ ${targetMin} นาที (${totalPieces} ชิ้น)`,
                        `👨‍🍳 Kitchen preparing • ~${targetMin} min (${totalPieces} pcs)`
                      )}
                    </Text>
                  </View>
                );
              }
              if (cd.state === 'overdue') {
                return (
                  <View style={[styles.prepSyncPill, styles.prepSyncPillWarm, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                    <CountdownRingBadge
                      remainingSec={cd.remainingSec}
                      totalSec={targetMin * 60}
                      formattedClock={cd.formattedClock}
                      state={cd.state}
                      size={40}
                    />
                    <Text style={[styles.prepSyncText, styles.prepSyncTextWarm, { flex: 1 }]}>
                      {tr(
                        `⏰ ร้านกำลังเร่งปรุงอาหารให้คุณ (เป้า ${targetMin} นาที • เกิน ${cd.formattedClock})`,
                        `⏰ Kitchen finishing your order (${targetMin} min target • +${cd.formattedClock})`
                      )}
                    </Text>
                  </View>
                );
              }
              return (
                <View style={[styles.prepSyncPill, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                  <CountdownRingBadge
                    remainingSec={cd.remainingSec}
                    totalSec={targetMin * 60}
                    formattedClock={cd.formattedClock}
                    state={cd.state}
                    size={40}
                  />
                  <Text style={[styles.prepSyncText, { flex: 1 }]}>
                    {tr(
                      `⏳ เตรียมอาหารเหลือ ~${cd.formattedClock} / เป้า ${targetMin} นาที (${totalPieces} ชิ้น)`,
                      `⏳ Prep countdown ~${cd.formattedClock} / ${targetMin} min (${totalPieces} pcs)`
                    )}
                  </Text>
                </View>
              );
            })()}

          {/* Cancel Order Notice Row before merchant accepts */}
          {canCancel && (
            <View style={styles.canCancelNoticeRow}>
              <View style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
                <Text style={styles.canCancelNoticeTitle}>{tr('ร้านยังไม่ได้รับออเดอร์', 'Awaiting store confirmation')}</Text>
                <Text style={styles.canCancelNoticeSub}>
                  {paymentStatus === 'paid'
                    ? tr(
                        'ระบบจะยกเลิกออเดอร์และส่งคำขอคืนเงินให้แอดมินโอนคืนอัตโนมัติ',
                        'Cancelling will automatically submit a refund request to admin.'
                      )
                    : tr('คุณสามารถกดยกเลิกคำสั่งซื้อนี้ได้ทันที', 'You can cancel this order right away for free.')}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.statusCancelBtn}
                onPress={handleOpenMainCancelModal}
                activeOpacity={0.75}
                accessibilityLabel={tr('ยกเลิกออเดอร์ก่อนร้านรับ', 'Cancel order before acceptance')}
              >
                <Text style={styles.statusCancelBtnText}>{tr('✕ ยกเลิกออเดอร์', '✕ Cancel')}</Text>
              </TouchableOpacity>
            </View>
          )}
          {orderStatus === 'delivered' && (
            <Text style={[styles.statusSub, { color: '#15803D' }]}>
              {isSelfPickupOrder
                ? tr('✅ รับอาหารที่หน้าร้านเรียบร้อยแล้ว ขอบคุณที่ใช้บริการครับ!', '✅ Picked up at the store! Enjoy your order & thank you.')
                : meta.serviceType === 'parcel'
                ? tr('✅ จัดส่งพัสดุถึงมือเรียบร้อยแล้ว ขอบคุณที่ใช้บริการครับ!', '✅ Parcel delivered! Thank you for using DUMRI.')
                : meta.serviceType === 'car' || meta.serviceType === 'bike'
                ? tr('✅ เดินทางถึงจุดหมายปลายทางเรียบร้อยแล้ว ปลอดภัยทุกเส้นทาง!', '✅ Arrived safely at your destination!')
                : tr('✅ จัดส่งถึงมือเรียบร้อยแล้ว ขอบคุณที่ใช้บริการครับ!', '✅ Delivered! Enjoy your order & thank you.')}
            </Text>
          )}
        </View>

        {/* 🗺️ Real-Time Rider Tracking Map (Hidden on Self-Pickup orders) */}
        {!isSelfPickupOrder && !['cancelled', 'merchant_rejected', 'delivered', 'pending_payment'].includes(orderStatus) && (
          <View style={styles.riderMapContainer}>
            <View style={styles.riderMapHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
                <Text style={styles.riderMapTitle} numberOfLines={1}>
                  {mapProximityState.showLiveMap
                    ? tr(`🗺️ ${meta.driverLabel}ใกล้ถึงแล้ว! ติดตามสดบนแผนที่`, `🗺️ ${meta.driverLabel} is almost here! Live Map`)
                    : orderStatus === 'delivering' || orderStatus === 'picked_up'
                    ? tr(`🛵 ${meta.driverLabel}กำลังนำส่ง`, `🛵 ${meta.driverLabel} On the Way`)
                    : tr('📦 สถานะการจัดส่ง', '📦 Delivery Status')}
                </Text>
                {mapProximityState.showLiveMap && (
                  <View style={styles.liveTrackingPulse}>
                    <View style={styles.liveTrackingPulseDot} />
                    <Text style={styles.liveTrackingPulseText}>LIVE</Text>
                  </View>
                )}
              </View>
              <Text style={styles.riderMapSub}>
                {mapProximityState.showLiveMap
                  ? mapProximityState.straightDistM !== null
                    ? mapProximityState.straightDistM < 1000
                      ? tr(`~${Math.round(mapProximityState.straightDistM)} ม.`, `~${Math.round(mapProximityState.straightDistM)} m`)
                      : tr(`~${(mapProximityState.straightDistM / 1000).toFixed(1)} กม.`, `~${(mapProximityState.straightDistM / 1000).toFixed(1)} km`)
                    : tr(`${meta.driverLabel}กำลังนำส่งถึงคุณ`, `${meta.driverLabel} is on the way`)
                  : tr('เด้งแผนที่เมื่อใกล้ถึง 2 นาที / 300 ม.', 'Map auto-opens within 2 min / 300m')}
              </Text>
            </View>

            <View
              style={[
                styles.mapFrame,
                mapProximityState.showLiveMap
                  ? { height: undefined, backgroundColor: '#FFFFFF' }
                  : !mapProximityState.showLiveMap && { height: undefined, backgroundColor: '#FFFFFF' },
              ]}
              onTouchStart={() => {
                if (mapProximityState.showLiveMap) setRiderMapTouchActive(true);
              }}
              onTouchEnd={() => setRiderMapTouchActive(false)}
              onTouchCancel={() => setRiderMapTouchActive(false)}
            >
              <RealTimeRiderMap
                orderId={effectiveTrackingOrderId}
                riderId={Number(o.rider_id) || undefined}
                status={orderStatus}
                vehicleType={meta.vehicleTileType}
                isRideOrder={meta.serviceType === 'bike' || meta.serviceType === 'car' || meta.serviceType === 'parcel'}
                serviceType={meta.serviceType}
                isApproaching={Boolean(o.is_approaching)}
                onProximityStateChange={setMapProximityState}
                placedAt={rawPlacedAt}
                acceptedAt={o.accepted_at || order.accepted_at}
                prepTimeMin={calculateOrderPrepTargetMinutes(
                  countOrderTotalItems({ items: orderItems }),
                  merchantPrepTimeMin
                )}
                orderNo={String(orderNo || '')}
                dropNote={dropDetail || o.note || order.note || null}
                pickupLat={o.pickup_lat}
                pickupLng={o.pickup_lng}
                shopLat={o.pickup_lat}
                shopLng={o.pickup_lng}
                pickupAddress={
                  leadSurvivingBundleStop?.shop_name ||
                  o.shop_name ||
                  order.shop_name ||
                  o.pickup_address
                }
                dropLat={o.drop_lat}
                dropLng={o.drop_lng}
                dropAddress={dropAddress}
                distanceKm={Number(o.distance_km) || 0}
              />
            </View>
          </View>
        )}

        {/* Review Card - Prominently Displayed when Delivered */}
        {orderStatus === 'delivered' ? (
          <View style={styles.reviewBannerCard}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.reviewBannerTitle}>
                {hasReview
                  ? tr('✓ ส่งคะแนนรีวิวเรียบร้อยแล้ว', '✓ Review Submitted')
                  : isSelfPickupOrder
                  ? tr('★ ให้คะแนนรสชาติอาหารและร้านค้า', '★ Rate Food & Store')
                  : tr('★ ให้คะแนนอาหารและไรเดอร์', '★ Rate Food & Rider')}
              </Text>
              <Text style={styles.reviewBannerSub}>
                {hasReview
                  ? tr('ขอบคุณสำหรับคะแนนและข้อเสนอแนะในการพัฒนาบริการ', 'Thank you for rating and helping us improve!')
                  : isSelfPickupOrder
                  ? tr('ช่วยติชมรสชาติอาหารและบริการของร้านค้าเพื่อเป็นกำลังใจให้ร้าน', 'Share your feedback to support the restaurant.')
                  : tr('ช่วยติชมรสชาติอาหารและการจัดส่งเพื่อเป็นกำลังใจให้ร้านค้าและไรเดอร์', 'Share your feedback to support the restaurant and rider.')}
              </Text>
            </View>
            {!hasReview ? (
              <TouchableOpacity
                style={styles.reviewBannerBtn}
                onPress={() => setShowReviewModal(true)}
              >
                <Text style={styles.reviewBannerBtnText}>{tr('รีวิวเลย ★', 'Rate Now ★')}</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.reviewedBadge}>
                {(() => {
                  const displayStars = Math.max(
                    1,
                    Math.min(
                      5,
                      Math.round(
                        Number(
                          o?.review_rating ??
                            order?.review_rating ??
                            submittedRating ??
                            merchantRating ??
                            5
                        ) || 5
                      )
                    )
                  );
                  return (
                    <Text style={[styles.reviewedBadgeText, { color: '#FACC15' }]}>
                      {'★'.repeat(displayStars)}
                      {'☆'.repeat(5 - displayStars)} {displayStars}/5
                    </Text>
                  );
                })()}
              </View>
            )}
          </View>
        ) : null}

        {/* Proof Photos Card (Delivery / Pickup Photos from Rider) */}
        {(deliveryPhotoUrl || pickupPhotoUrl) ? (
          <View style={styles.proofCard}>
            <Text style={styles.proofCardTitle}>
              {tr('📸 รูปหลักฐานการจัดส่งอาหาร', '📸 Delivery Proof Photos')}
            </Text>
            <View style={styles.proofPhotosRow}>
              {deliveryPhotoUrl ? (
                <TouchableOpacity
                  style={styles.proofPhotoTile}
                  activeOpacity={0.85}
                  onPress={() => setProofPreviewUrl(deliveryPhotoUrl)}
                >
                  <Image
                    source={{ uri: deliveryPhotoUrl }}
                    style={styles.proofPhotoThumb}
                    resizeMode="cover"
                  />
                  <Text style={styles.proofPhotoCaption}>
                    {tr('รูปส่งมอบถึงลูกค้า', 'Delivered Proof')}
                  </Text>
                </TouchableOpacity>
              ) : null}
              {pickupPhotoUrl ? (
                <TouchableOpacity
                  style={styles.proofPhotoTile}
                  activeOpacity={0.85}
                  onPress={() => setProofPreviewUrl(pickupPhotoUrl)}
                >
                  <Image
                    source={{ uri: pickupPhotoUrl }}
                    style={styles.proofPhotoThumb}
                    resizeMode="cover"
                  />
                  <Text style={styles.proofPhotoCaption}>
                    {tr('รูปรับอาหารที่ร้าน', 'Pickup Proof')}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : null}

        {/* Customer Refund Request Card (for paid + cancelled/rejected orders) */}
        {isRefundEligible ? (
          <View style={styles.refundCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.refundCardTitle}>
                {tr('💸 ขอคืนเงินออเดอร์นี้', '💸 Order Refund')}
              </Text>
              <Text style={styles.refundCardSub}>
                {effectiveRefundStatus === 'refunded' || effectiveRefundStatus === 'completed'
                  ? tr(
                      `✅ โอนเงินคืนจำนวน ฿${effectiveRefundAmount.toLocaleString()} เข้าบัญชีของคุณเรียบร้อยแล้ว`,
                      `✅ Your refund of ฿${effectiveRefundAmount.toLocaleString()} has been transferred.`
                    )
                  : effectiveRefundStatus === 'approved'
                  ? tr(
                      `✅ แอดมินอนุมัติคืนเงิน ฿${effectiveRefundAmount.toLocaleString()} แล้ว กำลังโอนเงินคืนให้คุณ`,
                      `✅ Refund of ฿${effectiveRefundAmount.toLocaleString()} approved — transfer in progress.`
                    )
                  : effectiveRefundStatus === 'requested' || effectiveRefundStatus === 'pending' || (bundleCancelledPaidStops.length === 0 && refundStatus === 'requested')
                  ? tr(
                      `⏳ ระบบส่งคำขอคืนเงินส่วนต่างจริง ฿${effectiveRefundAmount.toLocaleString()} ให้แอดมินแล้ว กำลังตรวจสอบและโอนคืนโดยเร็ว`,
                      `⏳ Refund request of ฿${effectiveRefundAmount.toLocaleString()} submitted — admin is reviewing.`
                    )
                  : effectiveRefundStatus === 'rejected'
                  ? tr('⚠️ คำขอคืนเงินไม่ผ่านเกณฑ์ กรุณาติดต่อแอดมินผ่านแชทศูนย์ช่วยเหลือ', '⚠️ Refund request declined — please contact support.')
                  : bundleCancelledPaidStops.length > 0 && activeBundleOrders.length > 0
                  ? tr(
                      `มียอดเงินคืนส่วนต่างจริง ฿${effectiveRefundAmount.toLocaleString()} (${bundleCancelledPaidStops.length} ร้านที่ยกเลิก) คุณสามารถกดแจ้งขอคืนเงินได้ทันที`,
                      `Refundable balance ฿${effectiveRefundAmount.toLocaleString()} (${bundleCancelledPaidStops.length} cancelled stop(s)). Tap below to request a refund.`
                    )
                  : tr(
                      `ออเดอร์นี้ชำระเงินแล้ว (฿${effectiveRefundAmount.toLocaleString()}) แต่ถูกยกเลิก คุณสามารถกดแจ้งขอคืนเงินได้ทันที`,
                      `This paid order (฿${effectiveRefundAmount.toLocaleString()}) was cancelled. Tap below to request a refund.`
                    )}
              </Text>
              {restoredCoinsCount > 0 ? (
                <Text style={[styles.refundCardSub, { color: '#9A6B00', marginTop: 4, ...makeFontStyle('700', 'thai') }]}>
                  {tr(
                    `🪙 คืนเหรียญดำริ +${restoredCoinsCount} เหรียญ กลับเข้ากระเป๋าของคุณอัตโนมัติแล้ว`,
                    `🪙 +${restoredCoinsCount} DUMRI Coin(s) restored to your wallet automatically`
                  )}
                </Text>
              ) : bundleCancelledPaidStops.length > 0 &&
                activeBundleOrders.length > 0 &&
                summaryCoinRedeemed > 0 ? (
                <Text style={[styles.refundCardSub, { color: '#9A6B00', marginTop: 4, ...makeFontStyle('700', 'thai') }]}>
                  {tr(
                    `🪙 ส่วนลดเหรียญดำริ ${summaryCoinRedeemed} เหรียญ (-฿${summaryCoinDiscount}) คงใช้ลดกับร้านที่จัดส่งต่อตามปกติ`,
                    `🪙 ${summaryCoinRedeemed} DUMRI Coin(s) (-฿${summaryCoinDiscount}) remain applied to surviving store(s)`
                  )}
                </Text>
              ) : null}
            </View>
            {!effectiveRefundStatus ? (
              <TouchableOpacity
                style={styles.refundActionBtn}
                onPress={() => setShowRefundModal(true)}
                activeOpacity={0.85}
              >
                <Text style={styles.refundActionBtnText}>
                  {tr('💸 ขอคืนเงิน', '💸 Request Refund')}
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.refundStatusPill}>
                <Text style={styles.refundStatusPillText}>
                  {effectiveRefundStatus === 'refunded' || effectiveRefundStatus === 'completed'
                    ? tr('คืนเงินแล้ว', 'Refunded')
                    : effectiveRefundStatus === 'approved'
                    ? tr('อนุมัติแล้ว', 'Approved')
                    : effectiveRefundStatus === 'rejected'
                    ? tr('ไม่ผ่าน', 'Declined')
                    : tr('รอดำเนินการ', 'Pending')}
                </Text>
              </View>
            )}
          </View>
        ) : null}

        {/* Payment Slip Upload Prompt (PromptPay / Transfer) */}
        {isPaymentPending && (
          <View style={styles.paymentSection}>
            <View style={styles.paymentHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
                <BankLogo bankId="PROMPTPAY" size={24} style={{ borderRadius: 12 }} />
                <Text style={[styles.paymentHeaderTitle, { flexShrink: 1 }]}>
                  {tr('ชำระพร้อมเพย์ QR', 'PromptPay QR')}
                </Text>
              </View>
              <Text style={styles.unpaidTag}>
                {hasPendingPayment ? tr('รอตรวจสลิป', 'Reviewing') : tr('รอชำระ', 'Unpaid')}
              </Text>
            </View>

            {hasPendingPayment ? (
              <View style={styles.pendingSlipBanner}>
                <Text style={styles.pendingSlipBannerTitle}>
                  {tr('⏳ ส่งสลิปแล้ว กำลังตรวจสอบยอด (ไม่ต้องโอนซ้ำ)', '⏳ Slip submitted • Verifying (do not pay again)')}
                </Text>
              </View>
            ) : null}

            {isBundleOrder && (
              <View
                style={{
                  backgroundColor: '#ECFDF5',
                  borderWidth: 1,
                  borderColor: '#6EE7B7',
                  borderRadius: 10,
                  padding: 9,
                  marginBottom: 8,
                }}
              >
                <Text style={{ fontSize: 12.5, color: '#065F46', ...makeFontStyle('800') }}>
                  {tr(
                    `🛍️ รวม ${activeBundleOrders.length} ร้าน • สแกนจ่ายครั้งเดียว ฿${effectivePayableAmount}`,
                    `🛍️ ${activeBundleOrders.length} stores • Single QR ฿${effectivePayableAmount}`
                  )}
                </Text>
              </View>
            )}

            {canRedeemCoinsOnOrder && (
              <View
                style={{
                  backgroundColor: '#FFFBEB',
                  borderWidth: 1.5,
                  borderColor: '#F59E0B',
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 10,
                  gap: 8,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13, color: '#0F172A', ...makeFontStyle('800') }}>
                    {tr(
                      `🪙 ใช้เหรียญดำริลดค่าอาหาร / ค่าส่ง (คงเหลือ ${orderCoinBalance} เหรียญ)`,
                      `🪙 Apply DUMRI Coins to Food / Delivery (${orderCoinBalance} left)`
                    )}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: '#92400E', marginTop: 2, ...makeFontStyle('600') }}>
                    {tr(
                      `สูงสุด ${orderCoinMaxPerOrder} เหรียญ/ออเดอร์ • ลด ฿${orderCoinCap}/เหรียญ${orderCoinMinRedeem > 0 ? ` • ยอด ≥ ฿${orderCoinMinRedeem}` : ''} (ไม่หักเงินร้าน/ไรเดอร์)`,
                      `Up to ${orderCoinMaxPerOrder} coins/order • ฿${orderCoinCap}/coin${orderCoinMinRedeem > 0 ? ` • Min ฿${orderCoinMinRedeem}` : ''} (platform-funded)`
                    )}
                  </Text>
                </View>

                {maxOrderCoinsUsable >= 5 ? (
                  <CompactSelectDropdown
                    label={tr('จำนวนเหรียญที่ใช้', 'Coins to use')}
                    title={tr('เลือกจำนวนเหรียญดำริ', 'Choose number of coins')}
                    options={Array.from({ length: maxOrderCoinsUsable }, (_, i) => ({
                      value: i + 1,
                      label: tr(`${i + 1} เหรียญ`, `${i + 1} coin(s)`),
                      sublabel: tr(
                        `ลดสูงสุด ฿${calcOrderCoinDiscount(i + 1)}`,
                        `Save up to ฿${calcOrderCoinDiscount(i + 1)}`
                      ),
                    }))}
                    value={safeOrderCoinCount}
                    onSelect={(val) => setSelectedOrderCoins(Number(val))}
                  />
                ) : maxOrderCoinsUsable > 1 ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') }}>
                      {tr('จำนวนเหรียญที่ใช้', 'Coins to use')}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <TouchableOpacity
                        onPress={() => setSelectedOrderCoins(Math.max(1, safeOrderCoinCount - 1))}
                        disabled={safeOrderCoinCount <= 1 || redeemingOrderCoins}
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: '#D97706',
                          backgroundColor: '#FFFFFF',
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: safeOrderCoinCount <= 1 ? 0.4 : 1,
                        }}
                      >
                        <Text style={{ fontSize: 16, color: '#0F172A', ...makeFontStyle('800') }}>−</Text>
                      </TouchableOpacity>
                      <Text style={{ minWidth: 26, textAlign: 'center', fontSize: 14, color: '#0F172A', ...makeFontStyle('800') }}>
                        {safeOrderCoinCount}
                      </Text>
                      <TouchableOpacity
                        onPress={() => setSelectedOrderCoins(Math.min(maxOrderCoinsUsable, safeOrderCoinCount + 1))}
                        disabled={safeOrderCoinCount >= maxOrderCoinsUsable || redeemingOrderCoins}
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: '#D97706',
                          backgroundColor: '#FFFFFF',
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: safeOrderCoinCount >= maxOrderCoinsUsable ? 0.4 : 1,
                        }}
                      >
                        <Text style={{ fontSize: 16, color: '#0F172A', ...makeFontStyle('800') }}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : null}

                <TouchableOpacity
                  onPress={() => void handleRedeemCoinsOnOrder()}
                  disabled={redeemingOrderCoins}
                  activeOpacity={0.85}
                  style={{
                    backgroundColor: '#FACC15',
                    borderRadius: 10,
                    paddingVertical: 9,
                    alignItems: 'center',
                    opacity: redeemingOrderCoins ? 0.65 : 1,
                  }}
                >
                  {redeemingOrderCoins ? (
                    <ActivityIndicator color="#0F172A" size="small" />
                  ) : (
                    <Text style={{ fontSize: 13, color: '#0F172A', ...makeFontStyle('900') }}>
                      {tr(
                        `ใช้ ${safeOrderCoinCount} เหรียญ (ลด -฿${orderCoinPreview})`,
                        `Apply ${safeOrderCoinCount} Coin(s) (-฿${orderCoinPreview})`
                      )}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            )}

            <PromptPayQRCodeCard
              amount={effectivePayableAmount}
              orderNo={isBundleOrder ? String(o.bundle_group_id || order?.bundle_group_id || orderNo) : (order?.order_no || `#${orderId}`)}
              showSaveButton={true}
            />

            <PromptPaySlipUploader
              selectedSlipUri={selectedSlipUri}
              onPickSlip={handlePickSlip}
              onSubmitSlip={handleSubmitSlip}
              submitting={uploadingSlip}
              submitLabel={tr(`ยืนยันสลิป • ฿${effectivePayableAmount.toFixed(0)}`, `Confirm Slip • ฿${effectivePayableAmount.toFixed(0)}`)}
              disabledLabel={tr('เลือกสลิปเพื่อยืนยัน', 'Select slip to confirm')}
              statusBanner={slipStatusBanner}
              theme="light"
            />
          </View>
        )}

        {/* CARD 2: Unified Rider Card (Hidden on Self-Pickup orders — placed above Store & Summary) */}
        {!isSelfPickupOrder && (
        <View style={styles.unifiedCard}>
          <View style={styles.grabEntityTopRow}>
            <View style={styles.grabRiderAvatar}>
              {riderAvatarUrl ? (
                <Image
                  source={{ uri: riderAvatarUrl }}
                  style={{ width: 52, height: 52 }}
                  resizeMode="cover"
                />
              ) : (
                <Text style={{ fontSize: 19, fontWeight: '800', color: '#0A0A0A' }}>
                  {riderName
                    ? String(riderName).trim().slice(0, 1).toUpperCase()
                    : 'D'}
                </Text>
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
              <Text style={styles.riderNameText} numberOfLines={1}>
                {riderName || o.rider_name || order.rider_name || tr(`กำลังจัดสรร${meta.driverLabel}...`, `Assigning ${meta.driverLabel}...`)}
                {(riderName || o.rider_name || order.rider_name) ? (
                  <Text style={{ color: '#0A0A0A', ...makeFontStyle('700', 'thai') }}>
                    {` · ${riderRatingCount > 0 ? riderRatingAvg.toFixed(2) : '5.00'} `}
                    <Text style={{ color: '#F5B800' }}>★</Text>
                  </Text>
                ) : null}
              </Text>
              {(riderPlate || o.rider_plate || order.rider_plate || riderModel) ? (
                <Text style={styles.grabRiderVehicleText} numberOfLines={1}>
                  {[
                    riderModel || null,
                    (riderPlate || o.rider_plate || order.rider_plate)
                      ? String(riderPlate || o.rider_plate || order.rider_plate)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              ) : (
                <Text style={styles.grabRiderVehicleText}>
                  {tr('พาร์ทเนอร์จัดส่ง Dumri', 'Dumri Delivery Partner')}
                </Text>
              )}
            </View>
            <View style={styles.grabCircleBtnRow}>
              <TouchableOpacity
                style={styles.grabCircleBtn}
                onPress={() => {
                  const orderId = canonicalRiderChatOrderId;
                  router.push(`/chat?orderId=${orderId}&target=rider` as any);
                }}
                activeOpacity={0.8}
                accessibilityLabel={tr('แชทกับไรเดอร์', 'Chat with rider')}
              >
                <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                  <Path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-4.5 3.5A.5.5 0 0 1 3.7 20V6H4z" stroke="#0A0A0A" strokeWidth={1.9} strokeLinejoin="round" />
                </Svg>
              </TouchableOpacity>
              {(() => {
                const resolvedRiderPhone = riderPhone || o.rider_phone || order.rider_phone || '';
                return (
                  <TouchableOpacity
                    style={[styles.grabCircleBtn, !resolvedRiderPhone && { opacity: 0.45 }]}
                    onPress={() => {
                      if (resolvedRiderPhone) {
                        void callPhoneNumber(resolvedRiderPhone, riderName || meta.driverLabel);
                      } else {
                        showAlert(
                          tr('กำลังจัดสรรไรเดอร์', 'Finding a Rider'),
                          tr(
                            'กรุณารอไรเดอร์กดรับงานก่อนจึงจะโทรหาได้ หรือเลือกโทร/แชทกับร้านค้าได้ทันที',
                            'Please wait for a rider to accept the order before calling, or chat/call the store now.'
                          )
                        );
                      }
                    }}
                    activeOpacity={0.8}
                    accessibilityLabel={tr('โทรหาไรเดอร์', 'Call rider')}
                  >
                    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
                      <Path d="M6.6 10.8a15.05 15.05 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.02l-2.22 2.2z" stroke="#0A0A0A" strokeWidth={1.8} strokeLinejoin="round" />
                    </Svg>
                  </TouchableOpacity>
                );
              })()}
            </View>
          </View>
        </View>
        )}

        {/* CARD 3: Unified Store, Bundle Stops, Favorite, Destination, Payment, DUMRI Coin & Style 1 Light Financial Summary */}
        <View style={[styles.unifiedCard, styles.unifiedSummaryAccentTop]}>
          {/* Store Header Row */}
          <View style={styles.grabEntityTopRow}>
            <View style={styles.grabShopAvatar}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path d="M4 9l1.5-5h13L20 9v2a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0V9z" fill="#F5B800" />
                <Path d="M5 13v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" stroke="#F5B800" strokeWidth={1.8} />
              </Svg>
            </View>
            <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
              <Text style={styles.shopNameText} numberOfLines={2}>
                {o.shop_name || order.shop_name || tr('ร้านอาหาร Dumri', 'Dumri Restaurant')}
              </Text>
              <Text style={styles.shopAddrText} numberOfLines={2}>
                {o.pickup_address || o.shop_address || tr('ที่อยู่ร้านค้าตามพิกัด', 'Store location on map')}
              </Text>
            </View>
            {hasMerchantParty && (
              <View style={styles.grabCircleBtnRow}>
                <TouchableOpacity
                  style={styles.grabCircleBtn}
                  onPress={() => {
                    const orderId = primaryMerchantChatOrderId;
                    router.push(`/chat?orderId=${orderId}&target=merchant` as any);
                  }}
                  activeOpacity={0.8}
                  accessibilityLabel={tr('แชทร้านค้า', 'Chat with store')}
                >
                  <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
                    <Path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-4.5 3.5A.5.5 0 0 1 3.7 20V6H4z" stroke="#0A0A0A" strokeWidth={1.9} strokeLinejoin="round" />
                  </Svg>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.grabCircleBtn}
                  onPress={() => callPhoneNumber(shopPhone, o.shop_name || tr('ร้านค้า', 'Store'))}
                  activeOpacity={0.8}
                  accessibilityLabel={tr('โทรร้านค้า', 'Call store')}
                >
                  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                    <Path d="M6.6 10.8a15.05 15.05 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.02l-2.22 2.2z" stroke="#0A0A0A" strokeWidth={1.8} strokeLinejoin="round" />
                  </Svg>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Multi-Shop Bundle Stops Breakdown (when ordering 2..5 shops in one trip) */}
          {isBundleOrder && (
            <View style={styles.unifiedBundleWrap}>
              <View style={styles.cardHeaderRow}>
                <Text style={[styles.cardTitle, { color: '#9A6B00' }]}>
                  {tr(
                    `🛍️ ชุดสั่งพ่วง ${bundleOrders.length} ร้านค้า`,
                    `🛍️ Multi-Shop Bundle (${bundleOrders.length} Stores)`
                  )}
                </Text>
                <Text style={{ fontSize: 12, color: '#9A6B00', ...makeFontStyle('800') }}>
                  {tr(`รวม ฿${bundlePayableTotal}`, `Total ฿${bundlePayableTotal}`)}
                </Text>
              </View>
              {bundleOrders.map((bo: any, bIdx: number) => {
                const boBadge = getStatusBadge((bo.status || 'placed') as OrderStatus, false);
                const boRejected = ['cancelled', 'merchant_rejected'].includes(String(bo.status || ''));
                const boItems = Array.isArray(bo.items) ? bo.items : [];
                return (
                  <View
                    key={`bundle-stop-${bo.id || bIdx}`}
                    style={{
                      marginTop: 8,
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: boRejected ? '#FEF2F2' : '#F6F5F0',
                      borderWidth: 1,
                      borderColor: boRejected ? '#FECACA' : '#E5E2D9',
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text
                        style={{ flex: 1, fontSize: 13, color: '#0A0A0A', ...makeFontStyle('800') }}
                        numberOfLines={1}
                      >
                        {tr(`จุดรับ ${bo.bundle_sequence || bIdx + 1}: `, `Stop ${bo.bundle_sequence || bIdx + 1}: `)}
                        {bo.shop_name || 'ร้านค้า'}
                      </Text>
                      <View
                        style={{
                          backgroundColor: boBadge.bg,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 999,
                        }}
                      >
                        <Text style={{ fontSize: 10.5, color: boBadge.color, ...makeFontStyle('800') }}>
                          {boBadge.icon} {boBadge.text}
                        </Text>
                      </View>
                    </View>
                    {boItems.slice(0, 2).map((bit: any, iIdx: number) => (
                      <Text
                        key={`bi-${bo.id}-${iIdx}`}
                        style={{ fontSize: 12, color: '#52524C', marginTop: 2 }}
                        numberOfLines={1}
                      >
                        • {bit.quantity}x {bit.item_name} (฿{bit.line_total})
                      </Text>
                    ))}
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginTop: 6,
                        paddingTop: 6,
                        borderTopWidth: 1,
                        borderTopColor: '#E5E2D9',
                        flexWrap: 'wrap',
                        gap: 6,
                      }}
                    >
                      <Text style={{ fontSize: 11, color: '#52524C', ...makeFontStyle('700') }}>
                        {boRejected
                          ? tr('ตัดยอด/คืนเงินเฉพาะร้านนี้', 'Auto-refunded stop')
                          : Number(bo.bundle_sequence || bIdx + 1) === 1
                          ? tr(`อาหาร ฿${bo.subtotal} • ส่ง ฿${bo.delivery_fee} • ระบบ ฿${bo.platform_fee}`, `Food ฿${bo.subtotal} • Fee ฿${bo.delivery_fee}`)
                          : tr(`อาหาร ฿${bo.subtotal} • แวะ +฿${bo.delivery_fee}`, `Food ฿${bo.subtotal} • Hop +฿${bo.delivery_fee}`)}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        {['placed', 'pending_payment'].includes(String(bo.status || '')) &&
                        !bo.rider_id &&
                        !o.rider_id ? (
                          <TouchableOpacity
                            onPress={() => handleOpenBundleSingleCancelModal(Number(bo.id))}
                            style={{
                              backgroundColor: '#FEF2F2',
                              borderWidth: 1,
                              borderColor: '#FCA5A5',
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 999,
                            }}
                          >
                            <Text style={{ fontSize: 10.5, color: '#DC2626', ...makeFontStyle('800') }}>
                              {tr('✕ ยกเลิกร้านนี้', '✕ Cancel Stop')}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                        {bo.pickup_photo_url ? (
                          <TouchableOpacity
                            onPress={() => setProofPreviewUrl(String(bo.pickup_photo_url))}
                            style={{
                              backgroundColor: '#DCFCE7',
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 999,
                            }}
                          >
                            <Text style={{ fontSize: 10.5, color: '#15803D', ...makeFontStyle('800') }}>
                              📸 รูปรับของ
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                        {bo.shop_phone ? (
                          <TouchableOpacity
                            onPress={() => void callPhoneNumber(bo.shop_phone, bo.shop_name || 'ร้านค้า')}
                            style={{
                              backgroundColor: '#FFF8E1',
                              borderWidth: 1,
                              borderColor: '#F5B800',
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 999,
                            }}
                          >
                            <Text style={{ fontSize: 10.5, color: '#0A0A0A', ...makeFontStyle('700') }}>
                              {tr('📞 โทร', '📞 Call')}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                        {bo.id && (
                          <TouchableOpacity
                            onPress={() => router.push(`/chat?orderId=${bo.id}&target=merchant` as any)}
                            style={{
                              backgroundColor: '#FFFFFF',
                              borderWidth: 1,
                              borderColor: '#E5E2D9',
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 999,
                            }}
                          >
                            <Text style={{ fontSize: 10.5, color: '#0A0A0A', ...makeFontStyle('700') }}>
                              💬 แชท
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Favorite Store Warm Banner */}
          {hasMerchantParty && Number(o.merchant_id || order.merchant_id) > 0 && (
            <View style={styles.grabFavoriteBox}>
              <Text style={styles.grabFavoriteText}>
                {tr(
                  'บันทึกร้านนี้เป็นรายการโปรดได้นะ สั่งครั้งหน้าจะได้หาง่าย',
                  'Save this store to Favorites for quick ordering next time'
                )}
              </Text>
              <AnimatedHeartLikeButton
                active={isFavoriteShop}
                size={19}
                activeColor="#DC2626"
                inactiveColor="#0A0A0A"
                containerStyle={[styles.grabFavHeartBtn, isFavoriteShop && styles.grabFavHeartBtnActive]}
                onPress={() => void handleToggleFavoriteShop(Number(o.merchant_id || order.merchant_id))}
                accessibilityLabel={isFavoriteShop ? tr('ลบออกจากร้านโปรด', 'Remove favorite') : tr('เพิ่มเป็นร้านโปรด', 'Save favorite')}
              />
            </View>
          )}

          {/* Compact Destination & Drop-Off Note (Hidden on Self-Pickup) */}
          {!isSelfPickupOrder && (
            <View style={styles.unifiedDestinationWrap}>
              <View style={styles.unifiedDestinationRow}>
                <View style={styles.unifiedPinDot} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.unifiedDestLabel}>
                    {meta.serviceType === 'car' || meta.serviceType === 'bike'
                      ? tr('จุดหมายปลายทางของคุณ', 'Your Destination')
                      : meta.serviceType === 'parcel'
                      ? tr('ที่อยู่จัดส่งพัสดุ', 'Parcel Delivery Address')
                      : tr('ที่อยู่จัดส่งของคุณ', 'Delivery Address')}
                  </Text>
                  <Text style={styles.dropAddrText} numberOfLines={2}>{dropAddress}</Text>
                </View>
              </View>
              {dropDetail ? (
                <View style={styles.grabDropNoteBox}>
                  <Text style={styles.grabDropNoteText}>{dropDetail}</Text>
                </View>
              ) : null}
              {contactPhone ? (
                <Text style={styles.dropPhoneText}>{tr('เบอร์โทรติดต่อ: ', 'Contact Phone: ')}{contactPhone}</Text>
              ) : null}
              {(deliveryPhotoUrl || /ฝากวาง|วางไว้|แขวนไว้|ส่งรูปแชท|ใต้ตึก|ล็อบบี้/.test(`${dropDetail || ''} ${o.note || order.note || ''}`)) ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  {deliveryPhotoUrl ? (
                    <TouchableOpacity
                      style={styles.grabQuickProofBtn}
                      onPress={() => setProofPreviewUrl(deliveryPhotoUrl)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.grabQuickProofBtnText}>{tr('ดูรูปจุดวางของ', 'View Drop-off Photo')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    style={[styles.grabQuickProofBtn, { backgroundColor: '#F6F5F0', borderColor: '#E5E2D9' }]}
                    onPress={() => {
                      const orderId = canonicalRiderChatOrderId;
                      router.push(`/chat?orderId=${orderId}&target=rider` as any);
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.grabQuickProofBtnText, { color: '#0A0A0A' }]}>
                      {tr('เปิดดูรูปในแชทไรเดอร์', 'Open Rider Chat Photo')}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          )}

          <View style={styles.divider} />

          {/* Style 1 Light Financial Summary: Payment Method, DUMRI Coin & Net Total */}
          <View style={styles.unifiedPaymentRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 8 }}>
              {paymentMethod === 'cash' ? (
                <Text style={styles.paymentMethodText}>
                  {meta.serviceType === 'car' || meta.serviceType === 'bike'
                    ? tr('💵 เงินสด', '💵 Cash')
                    : tr('💵 เงินสด (≤ ฿500)', '💵 Cash (≤ ฿500)')}
                </Text>
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <BankLogo bankId="PROMPTPAY" size={18} style={{ borderRadius: 9 }} />
                  <Text style={styles.paymentMethodText}>{tr('พร้อมเพย์ QR', 'PromptPay QR')}</Text>
                </View>
              )}
            </View>
            <Text
              style={[
                styles.paymentStatusBadge,
                paymentStatus === 'paid' ? styles.paidBadge : styles.unpaidBadge,
              ]}
            >
              {paymentStatus === 'paid' ? tr('ชำระแล้ว', 'Paid') : tr('ยังไม่ชำระ', 'Unpaid')}
            </Text>
          </View>

          {summaryCoinDiscount > 0 ? (
            <View style={[styles.priceRow, { marginTop: 8, marginBottom: 4 }]}>
              <Text style={[styles.priceLabel, { color: '#9A6B00', flex: 1, marginRight: 8 }]} numberOfLines={1}>
                {tr(
                  `🪙 ส่วนลดเหรียญดำริ (${summaryCoinRedeemed > 0 ? `${summaryCoinRedeemed} เหรียญ` : 'DUMRI Coin'})`,
                  `🪙 DUMRI Coin Discount (${summaryCoinRedeemed > 0 ? `${summaryCoinRedeemed} coins` : 'Coin'})`
                )}
              </Text>
              <Text style={[styles.priceVal, { color: '#9A6B00' }]}>-฿{summaryCoinDiscount}</Text>
            </View>
          ) : canRedeemCoinsOnOrder ? (
            <View style={styles.unifiedCoinApplyBar}>
              <Text
                style={{ flex: 1, fontSize: 12, color: '#9A6B00', lineHeight: 16, ...makeFontStyle('700') }}
              >
                {tr(
                  `🪙 มีเหรียญดำริ ${orderCoinBalance} เหรียญ (ลดค่าอาหาร/ค่าส่ง -฿${orderCoinPreview})`,
                  `🪙 ${orderCoinBalance} DUMRI Coin(s) (save -฿${orderCoinPreview})`
                )}
              </Text>
              <TouchableOpacity
                onPress={() => void handleRedeemCoinsOnOrder()}
                disabled={redeemingOrderCoins}
                activeOpacity={0.85}
                style={styles.unifiedCoinApplyBtn}
              >
                <Text style={{ fontSize: 11.5, color: '#0A0A0A', ...makeFontStyle('800') }}>
                  {redeemingOrderCoins ? '...' : tr('ใช้เหรียญ', 'Apply')}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={styles.priceTotalRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
              <Text style={styles.priceTotalLabel}>{tr('รวมทั้งหมด', 'Total')}</Text>
              {(summaryCoinDiscount > 0 || summaryMerchantDiscount > 0) && (
                <View style={styles.unifiedSavingsPill}>
                  <Text style={styles.unifiedSavingsPillText}>
                    {tr(
                      `ประหยัด ฿${Number((summaryCoinDiscount + summaryMerchantDiscount).toFixed(2))}`,
                      `Saved ฿${Number((summaryCoinDiscount + summaryMerchantDiscount).toFixed(2))}`
                    )}
                  </Text>
                </View>
              )}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              {(summaryCoinDiscount > 0 || summaryMerchantDiscount > 0) && (
                <Text style={styles.unifiedStrikethroughTotal}>
                  ฿{Number((summaryTotalAmount + summaryCoinDiscount + summaryMerchantDiscount).toFixed(2))}
                </Text>
              )}
              <RollingCurrencyText
                amount={summaryTotalAmount}
                prefix="฿"
                textStyle={styles.priceTotalVal}
              />
            </View>
          </View>

          {/* Compact Item Preview (max 2 items) */}
          {!isBundleOrder && orderItems.length > 0 && (
            <View style={styles.unifiedItemPreviewList}>
              {orderItems.slice(0, 2).map((it: any, idx: number) => (
                <View key={`prev-${idx}`} style={styles.unifiedItemPreviewRow}>
                  <Text style={styles.unifiedItemPreviewText} numberOfLines={1}>
                    {it.quantity}x {it.item_name || it.name}
                  </Text>
                  <Text style={styles.unifiedItemPreviewPrice}>
                    {Number(it.line_total) || (Number(it.price) || 0) * (Number(it.quantity) || 1)} ฿
                  </Text>
                </View>
              ))}
              {orderItems.length > 2 && (
                <Text style={styles.unifiedMoreItemsHint}>
                  {tr(`+ อีก ${orderItems.length - 2} รายการ`, `+ ${orderItems.length - 2} more item(s)`)}
                </Text>
              )}
            </View>
          )}

          {/* Clickable "ดูสรุปคำสั่งซื้อ ›" Row */}
          <TouchableOpacity
            style={styles.unifiedSummaryTriggerRow}
            activeOpacity={0.75}
            onPress={() => setShowOrderSummaryModal(true)}
            accessibilityLabel={tr('ดูสรุปคำสั่งซื้อ', 'View Order Summary')}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
                <Path d="M6 3h12a1 1 0 0 1 1 1v17l-3-2-2 2-2-2-2 2-2-2-3 2V4a1 1 0 0 1 1-1z" stroke="#0A0A0A" strokeWidth={1.8} strokeLinejoin="round" />
                <Path d="M9 8h6M9 12h6M9 16h3" stroke="#9A6B00" strokeWidth={1.8} strokeLinecap="round" />
              </Svg>
              <Text style={styles.unifiedSummaryTriggerText}>
                {tr(
                  `ดูสรุปคำสั่งซื้อ (${isBundleOrder ? `${summaryBundleOrders.length} ร้าน` : `${countOrderTotalItems({ items: orderItems })} รายการ`})`,
                  `View Order Summary (${isBundleOrder ? `${summaryBundleOrders.length} stores` : `${countOrderTotalItems({ items: orderItems })} items`})`
                )}
              </Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 6l6 6-6 6" stroke="#0A0A0A" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>
        </View>

        {/* Customer Cancel Button (if permitted by DB rules) */}
        {canCancel && (
          <TouchableOpacity
            style={styles.cancelOrderBtn}
            onPress={handleOpenMainCancelModal}
            activeOpacity={0.8}
          >
            <Text style={styles.cancelOrderBtnText}>
              {tr('✕ ยกเลิกคำสั่งซื้อนี้ (ก่อนร้านรับออเดอร์)', '✕ Cancel Order (Before Store Accepts)')}
            </Text>
          </TouchableOpacity>
        )}

        {/* Secondary CTA to order more from another store while order is active */}
        {!['delivered', 'cancelled', 'merchant_rejected'].includes(orderStatus) && (
          <TouchableOpacity
            style={{
              marginTop: 10,
              backgroundColor: '#FFFFFF',
              borderWidth: 1.2,
              borderColor: '#F5B800',
              borderRadius: 14,
              paddingVertical: 12,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            onPress={() => router.push('/(customer)')}
            activeOpacity={0.82}
          >
            <Text style={{ fontSize: 13.5, color: '#0A0A0A', ...makeFontStyle('800', 'thai') }}>
              {tr('➕ สั่งซื้อเพิ่มจากร้านอื่น', '➕ Order More from Another Store')}
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Cancel Order Modal */}
      <Modal
        visible={showCancelModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowCancelModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalBox, { maxHeight: '90%' }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.modalTitle}>{tr('ยืนยันการยกเลิกคำสั่งซื้อ', 'Confirm Order Cancellation')}</Text>
            <Text style={styles.modalSub}>
              {paymentStatus === 'paid'
                ? tr(
                    'ร้านค้ายังไม่ได้รับออเดอร์ ระบบจะยกเลิกออเดอร์และส่งคำขอคืนเงินให้แอดมินโอนคืนอัตโนมัติ โปรดเลือกหรือระบุเหตุผล',
                    'The store has not accepted yet. Cancelling will automatically submit a refund request for admin transfer. Please select a reason.'
                  )
                : tr(
                    'ร้านค้ายังไม่ได้รับออเดอร์ คุณสามารถกดยกเลิกคำสั่งซื้อได้ฟรี โปรดเลือกหรือระบุเหตุผล',
                    'The store has not accepted yet. Please select or provide a reason to cancel for free.'
                  )}
            </Text>

            {/* Multi-Shop Bundle Cancel Scope Selector */}
            {isBundleOrder && cancellableBundleOrders.length >= 1 && (
              <View style={{ marginBottom: 10, gap: 8 }}>
                {cancellableBundleOrders.length >= 2 && (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={{
                        flex: 1,
                        paddingVertical: 9,
                        paddingHorizontal: 10,
                        borderRadius: 10,
                        borderWidth: 1.5,
                        borderColor: bundleCancelScope === 'all_unaccepted' ? '#DC2626' : '#E2E8F0',
                        backgroundColor: bundleCancelScope === 'all_unaccepted' ? '#FEF2F2' : '#F8FAFC',
                        alignItems: 'center',
                      }}
                      onPress={() => setBundleCancelScope('all_unaccepted')}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          color: bundleCancelScope === 'all_unaccepted' ? '#B91C1C' : '#334155',
                          ...makeFontStyle('800'),
                        }}
                      >
                        {tr(
                          `ยกเลิกทุกร้านที่ยังไม่รับ (${cancellableBundleOrders.length} ร้าน)`,
                          `Cancel All Unaccepted (${cancellableBundleOrders.length})`
                        )}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{
                        flex: 1,
                        paddingVertical: 9,
                        paddingHorizontal: 10,
                        borderRadius: 10,
                        borderWidth: 1.5,
                        borderColor: bundleCancelScope === 'single' ? '#DC2626' : '#E2E8F0',
                        backgroundColor: bundleCancelScope === 'single' ? '#FEF2F2' : '#F8FAFC',
                        alignItems: 'center',
                      }}
                      onPress={() => {
                        setBundleCancelScope('single');
                        if (!bundleCancelTargetId) {
                          setBundleCancelTargetId(Number(cancellableBundleOrders[0]?.id));
                        }
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          color: bundleCancelScope === 'single' ? '#B91C1C' : '#334155',
                          ...makeFontStyle('800'),
                        }}
                      >
                        {tr('เลือกยกเลิกเฉพาะ 1 ร้าน', 'Cancel Specific Store')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {(bundleCancelScope === 'single' || cancellableBundleOrders.length === 1) && (
                  <CompactSelectDropdown
                    inlineMode
                    label={tr('ร้านค้าที่จะยกเลิกในชุดพ่วง', 'Store to cancel in bundle')}
                    title={tr('เลือกร้านค้าที่จะยกเลิก', 'Select Store to Cancel')}
                    value={
                      bundleCancelTargetId &&
                      cancellableBundleOrders.some(
                        (bo: any) => Number(bo?.id) === Number(bundleCancelTargetId)
                      )
                        ? Number(bundleCancelTargetId)
                        : Number(cancellableBundleOrders[0]?.id)
                    }
                    options={cancellableBundleOrders.map((bo: any, idx: number) => ({
                      value: Number(bo.id),
                      label: `${tr('จุดรับ', 'Stop')} ${bo.bundle_sequence || idx + 1}: ${
                        bo.shop_name || 'ร้านค้า'
                      } (฿${bo.total_amount})`,
                    }))}
                    onSelect={(val) => setBundleCancelTargetId(Number(val))}
                  />
                )}
              </View>
            )}

            {/* Compact Cancel Reason Dropdown (Rule #53: >= 5 options) */}
            <View style={{ marginBottom: 10 }}>
              <CompactSelectDropdown
                inlineMode
                label={tr('เลือกเหตุผลการยกเลิก', 'Select cancellation reason')}
                title={tr('เลือกเหตุผลการยกเลิกคำสั่งซื้อ', 'Select Cancellation Reason')}
                placeholder={
                  cancelReason.trim()
                    ? cancelReason.trim()
                    : tr('แตะเพื่อเลือกเหตุผลมาตรฐาน...', 'Tap to choose a standard reason...')
                }
                value={cancelReason}
                options={CANCEL_REASONS.map((reason) => {
                  const localized = tr(reason, CANCEL_REASONS_EN[reason] || reason);
                  return {
                    value: localized,
                    label: localized,
                  };
                })}
                onSelect={(val) => setCancelReason(val)}
              />
            </View>

            <TextInput
              style={styles.reasonInput}
              placeholder={tr('ระบุเหตุผลเพิ่มเติม (ไม่บังคับ)...', 'Additional reason (optional)...')}
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={2}
              value={cancelReason}
              onChangeText={setCancelReason}
              maxLength={500}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowCancelModal(false)}
              >
                <Text style={styles.modalCancelBtnText}>{tr('ย้อนกลับ', 'Back')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmCancelBtn}
                disabled={cancelling}
                onPress={handleCancelOrder}
              >
                {cancelling ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalConfirmCancelBtnText}>{tr('ยืนยันยกเลิก', 'Confirm Cancel')}</Text>
                )}
              </TouchableOpacity>
            </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Review Modal */}
      <Modal
        visible={showReviewModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowReviewModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalBox, { maxHeight: '90%' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.modalTitle}>
                <Text style={{ color: '#FACC15' }}>★</Text> {tr('ให้คะแนนและรีวิว', 'Rate & Review')}
              </Text>
              <TouchableOpacity onPress={() => setShowReviewModal(false)}>
                <Text style={{ color: '#A1A1AA', fontSize: 18, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >

            {/* Merchant Rating */}
            <Text style={styles.reviewSectionLabel}>
              {tr(
                `🏪 รสชาติและคุณภาพอาหาร (${order.shop_name || o.shop_name || 'ร้านอาหาร'})`,
                `🏪 Food Taste & Quality (${order.shop_name || o.shop_name || 'Restaurant'})`
              )}
            </Text>
            <View style={styles.starsRow}>
              <AnimatedStarRatingRow
                rating={merchantRating}
                size={30}
                gap={8}
                interactive
                onSelectRating={(star) => setMerchantRating(star)}
              />
            </View>

            {/* Merchant Quick Tags */}
            <View style={styles.reviewChipsRow}>
              {MERCHANT_REVIEW_CHIPS.map((chipObj, idx) => {
                const chip = tr(chipObj.th, chipObj.en);
                return (
                <TouchableOpacity
                  key={idx}
                  style={styles.reviewChipPill}
                  onPress={() => {
                    const textToAdd = chip.replace(/^\+ /, '');
                    setMerchantComment((prev) => (prev ? `${prev}, ${textToAdd}` : textToAdd));
                  }}
                >
                  <Text style={styles.reviewChipPillText}>{chip}</Text>
                </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              style={styles.reviewInput}
              placeholder={tr('ข้อเสนอแนะถึงร้านอาหาร เช่น อาหารอร่อยมาก ร้อนๆ...', 'Feedback for restaurant...')}
              placeholderTextColor="#71717A"
              value={merchantComment}
              onChangeText={setMerchantComment}
              maxLength={500}
            />

            {/* Optional Ultra-Compressed Review Photo (permanent, max 512 KB, 600px, q=0.40) */}
            <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {reviewPhoto?.uri ? (
                <View style={{ position: 'relative' }}>
                  <Image
                    source={{ uri: reviewPhoto.uri }}
                    style={{ width: 64, height: 64, borderRadius: 10, backgroundColor: '#F3F4F6' }}
                  />
                  <TouchableOpacity
                    onPress={() => setReviewPhoto(null)}
                    style={{
                      position: 'absolute',
                      top: -6,
                      right: -6,
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      backgroundColor: '#DC2626',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>✕</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <TouchableOpacity
                onPress={handlePickReviewPhoto}
                style={{
                  flex: 1,
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: '#94A3B8',
                  borderRadius: 10,
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  backgroundColor: '#F8FAFC',
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontSize: 12.5, color: '#334155', ...makeFontStyle('700') }}>
                  {reviewPhoto?.uri
                    ? tr('📷 เปลี่ยนรูปรีวิวอาหาร', '📷 Change Review Photo')
                    : tr('📷 แนบรูปรีวิวอาหาร (ไม่บังคับ • บีบอัดประหยัดพื้นที่)', '📷 Attach Photo (optional • compressed)')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Rider Rating (Hidden on Self-Pickup orders — rate Store only) */}
            {!isSelfPickupOrder && (
              <>
                <Text style={[styles.reviewSectionLabel, { marginTop: 14 }]}>
                  {tr(
                    `🛵 บริการของไรเดอร์ (${order.rider_name || o.rider_name || meta.driverLabel})`,
                    `🛵 Rider Service (${order.rider_name || o.rider_name || meta.driverLabel})`
                  )}
                </Text>
                <View style={styles.starsRow}>
                  <AnimatedStarRatingRow
                    rating={riderRating}
                    size={30}
                    gap={8}
                    interactive
                    onSelectRating={(star) => setRiderRating(star)}
                  />
                </View>

                {/* Rider Quick Tags */}
                <View style={styles.reviewChipsRow}>
                  {RIDER_REVIEW_CHIPS.map((chipObj, idx) => {
                    const chip = tr(chipObj.th, chipObj.en);
                    return (
                      <TouchableOpacity
                        key={idx}
                        style={styles.reviewChipPill}
                        onPress={() => {
                          const textToAdd = chip.replace(/^\+ /, '');
                          setRiderComment((prev) => (prev ? `${prev}, ${textToAdd}` : textToAdd));
                        }}
                      >
                        <Text style={styles.reviewChipPillText}>{chip}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TextInput
                  style={styles.reviewInput}
                  placeholder={tr('ข้อเสนอแนะถึงไรเดอร์ เช่น ส่งไว พูดจาสุภาพ...', 'Feedback for rider...')}
                  placeholderTextColor="#71717A"
                  value={riderComment}
                  onChangeText={setRiderComment}
                  maxLength={500}
                />
              </>
            )}
            </ScrollView>

            <View style={[styles.modalActions, { marginTop: 16 }]}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => {
                  setReviewPhoto(null);
                  setShowReviewModal(false);
                }}
              >
                <Text style={styles.modalCancelBtnText}>{tr('ยกเลิก', 'Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmReviewBtn}
                disabled={submittingReview}
                onPress={handleSubmitReview}
              >
                {submittingReview ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.confirmReviewBtnText}>{tr('ส่งคะแนนรีวิว', 'Submit Review')}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Refund Request Modal */}
      <Modal
        visible={showRefundModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowRefundModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalBox, { maxHeight: '90%' }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.modalTitle}>
              {tr('💸 แจ้งขอคืนเงินออเดอร์นี้', '💸 Request Order Refund')}
            </Text>
            <Text style={styles.modalSub}>
              {tr(
                `ยอดที่ชำระแล้ว ฿${effectiveRefundAmount.toLocaleString()} — ระบบจะส่งเรื่องให้แอดมินตรวจสอบและโอนเงินคืนให้คุณโดยเร็วที่สุด`,
                `Paid amount ฿${effectiveRefundAmount.toLocaleString()} — Admin will review and transfer your refund shortly.`
              )}
            </Text>
            <TextInput
              style={styles.reasonInput}
              placeholder={tr('ระบุเหตุผลหรือหมายเหตุเพิ่มเติม (เช่น เบอร์พร้อมเพย์รับเงินคืน)...', 'Reason or refund note (optional)...')}
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={3}
              value={refundReasonInput}
              onChangeText={setRefundReasonInput}
              maxLength={400}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowRefundModal(false)}
              >
                <Text style={styles.modalCancelBtnText}>{tr('ยกเลิก', 'Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmReviewBtn}
                disabled={refundSubmitting}
                onPress={handleSubmitRefundRequest}
              >
                {refundSubmitting ? (
                  <ActivityIndicator color="#0F172A" />
                ) : (
                  <Text style={styles.confirmReviewBtnText}>
                    {tr('ยืนยันขอคืนเงิน', 'Submit Refund')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Full-screen Proof Photo Zoom Modal */}
      <Modal
        visible={Boolean(proofPreviewUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setProofPreviewUrl(null)}
      >
        <View style={styles.proofPreviewBackdrop}>
          <TouchableOpacity
            style={styles.proofPreviewCloseBtn}
            onPress={() => setProofPreviewUrl(null)}
          >
            <Text style={styles.proofPreviewCloseText}>{tr('✕ ปิด', '✕ Close')}</Text>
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

      {/* Order Summary Receipt Modal (Full Itemized Details & Transparent Breakdown) */}
      <Modal
        visible={showOrderSummaryModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowOrderSummaryModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxHeight: '88%', borderTopWidth: 3, borderTopColor: '#F5B800' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.modalTitle}>
                {tr(
                  `สรุปคำสั่งซื้อ #${String(orderNo || '').replace(/^DMR-/, '')}`,
                  `Order Summary #${String(orderNo || '').replace(/^DMR-/, '')}`
                )}
              </Text>
              <TouchableOpacity
                onPress={() => setShowOrderSummaryModal(false)}
                style={styles.summaryCloseBtn}
                accessibilityLabel={tr('ปิดหน้าสรุป', 'Close summary')}
              >
                <Text style={{ color: '#0A0A0A', fontSize: 15, ...makeFontStyle('800') }}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={[styles.cardTitle, { marginBottom: 6 }]}>
                {meta.shopEmoji}{' '}
                {meta.serviceType === 'parcel'
                  ? tr('รายละเอียดพัสดุ', 'Parcel Details')
                  : meta.serviceType === 'car' || meta.serviceType === 'bike'
                  ? tr('รายละเอียดการเดินทาง', 'Trip Details')
                  : tr('รายการอาหารทั้งหมด', 'All Order Items')}
              </Text>

              {isBundleOrder
                ? summaryBundleOrders.map((bo: any, bIdx: number) => {
                    const boItems =
                      Array.isArray(bo?.items) && bo.items.length > 0
                        ? bo.items
                        : Number(bo?.id) === Number(orderId)
                        ? orderItems
                        : [];
                    return (
                      <View key={`modal-summary-shop-${bo?.id || bIdx}`} style={{ marginBottom: 10 }}>
                        <Text
                          style={{ fontSize: 12.5, color: '#9A6B00', marginBottom: 4, ...makeFontStyle('800') }}
                          numberOfLines={1}
                        >
                          {tr(`จุดรับ ${bo?.bundle_sequence || bIdx + 1}`, `Stop ${bo?.bundle_sequence || bIdx + 1}`)}:{' '}
                          {bo?.shop_name || tr('ร้านค้า', 'Store')}
                        </Text>
                        {boItems.map((it: any, idx: number) => {
                          const lineTotal =
                            Number(it.line_total) || (Number(it.price) || 0) * (Number(it.quantity) || 1);
                          return (
                            <View key={`ms-${bo?.id || bIdx}-${idx}`} style={styles.orderItemRow}>
                              <View style={{ flex: 1, paddingRight: 8 }}>
                                <Text style={styles.orderItemName}>
                                  {it.quantity}x {it.item_name || it.name}
                                </Text>
                                {Array.isArray(it.options) && it.options.length > 0 && (
                                  <Text style={styles.orderItemOptions}>
                                    {it.options
                                      .map((opt: any) =>
                                        translateFoodOptionText(
                                          typeof opt === 'string' ? opt : opt.name || String(opt),
                                          language
                                        )
                                      )
                                      .join(', ')}
                                  </Text>
                                )}
                                {it.note && <Text style={styles.orderItemNote}>"{it.note}"</Text>}
                              </View>
                              <Text style={styles.orderItemTotal}>{lineTotal} ฿</Text>
                            </View>
                          );
                        })}
                      </View>
                    );
                  })
                : orderItems.map((it: any, idx: number) => {
                    const lineTotal = Number(it.line_total) || (Number(it.price) || 0) * (Number(it.quantity) || 1);
                    return (
                      <View key={`ms-${idx}`} style={styles.orderItemRow}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={styles.orderItemName}>
                            {it.quantity}x {it.item_name || it.name}
                          </Text>
                          {Array.isArray(it.options) && it.options.length > 0 && (
                            <Text style={styles.orderItemOptions}>
                              {it.options
                                .map((opt: any) =>
                                  translateFoodOptionText(
                                    typeof opt === 'string' ? opt : opt.name || String(opt),
                                    language
                                  )
                                )
                                .join(', ')}
                            </Text>
                          )}
                          {it.note && <Text style={styles.orderItemNote}>"{it.note}"</Text>}
                        </View>
                        <Text style={styles.orderItemTotal}>{lineTotal} ฿</Text>
                      </View>
                    );
                  })}

              <View style={styles.divider} />

              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>
                  {isBundleOrder
                    ? tr(`ค่าอาหารรวม (${summaryBundleOrders.length} ร้าน)`, `Subtotal (${summaryBundleOrders.length} stores)`)
                    : tr('ค่าอาหาร', 'Subtotal')}
                </Text>
                <Text style={styles.priceVal}>
                  {summaryMerchantDiscount > 0
                    ? Number((summarySubtotal + summaryMerchantDiscount).toFixed(2))
                    : summarySubtotal}{' '}
                  ฿
                </Text>
              </View>
              {summaryMerchantDiscount > 0 && (
                <View style={styles.priceRow}>
                  <Text style={[styles.priceLabel, { color: '#15803D', flex: 1, marginRight: 8 }]} numberOfLines={1}>
                    {merchantPromoTitle
                      ? tr(`ส่วนลดร้านค้า (${merchantPromoTitle})`, `Store Promo (${merchantPromoTitle})`)
                      : tr('ส่วนลดโปรโมชั่นร้านค้า', 'Store Promotion Discount')}
                  </Text>
                  <Text style={[styles.priceVal, { color: '#15803D' }]}>-{summaryMerchantDiscount} ฿</Text>
                </View>
              )}
              {merchantFreeGift ? (
                <View style={styles.priceRow}>
                  <Text style={[styles.priceLabel, { color: '#15803D', flex: 1, marginRight: 8 }]} numberOfLines={1}>
                    {tr(`แถมฟรีจากร้าน: ${merchantFreeGift}`, `Free gift: ${merchantFreeGift}`)}
                  </Text>
                  <Text style={[styles.priceVal, { color: '#15803D' }]}>{tr('ฟรี', 'Free')}</Text>
                </View>
              ) : null}
              {vatEnabled && vatMode === 'exclusive' && vatAmount > 0 && (
                <View style={styles.priceRow}>
                  <Text style={styles.priceLabel}>
                    {tr(`ภาษีมูลค่าเพิ่ม (VAT ${vatRate}%)`, `VAT (${vatRate}%)`)}
                  </Text>
                  <Text style={styles.priceVal}>{Number(vatAmount.toFixed(2))} ฿</Text>
                </View>
              )}
              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>
                  {isSelfPickupOrder
                    ? tr('ค่ารับเองที่ร้าน (Self Pick-up)', 'Self Pick-up Fee')
                    : isBundleOrder
                    ? tr(`ค่าจัดส่งรวม (${summaryBundleOrders.length} ร้าน)`, `Total Delivery Fee (${summaryBundleOrders.length} stores)`)
                    : tr(`ค่าจัดส่ง (${distanceKm} กม.)`, `Delivery Fee (${distanceKm} km)`)}
                </Text>
                <Text style={styles.priceVal}>
                  {isSelfPickupOrder && summaryDeliveryFee === 0 ? tr('ฟรี (0 ฿)', 'Free (0 ฿)') : `${summaryDeliveryFee} ฿`}
                </Text>
              </View>
              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>{tr('ค่าระบบ', 'Platform Fee')}</Text>
                <Text style={styles.priceVal}>{summaryPlatformFee} ฿</Text>
              </View>
              {summaryCoinDiscount > 0 && (
                <View style={styles.priceRow}>
                  <Text style={[styles.priceLabel, { color: '#9A6B00', flex: 1, marginRight: 8 }]} numberOfLines={1}>
                    {tr(
                      `ส่วนลดเหรียญดำริ (${summaryCoinRedeemed > 0 ? `${summaryCoinRedeemed} เหรียญ` : 'DUMRI Coin'})`,
                      `DUMRI Coin Discount (${summaryCoinRedeemed > 0 ? `${summaryCoinRedeemed} coins` : 'Coin'})`
                    )}
                  </Text>
                  <Text style={[styles.priceVal, { color: '#9A6B00' }]}>-{summaryCoinDiscount} ฿</Text>
                </View>
              )}

              <View style={styles.priceTotalRow}>
                <Text style={styles.priceTotalLabel}>{tr('ยอดสุทธิ', 'Total')}</Text>
                <Text style={styles.priceTotalVal}>฿{summaryTotalAmount}</Text>
              </View>

              <View style={styles.paymentMethodRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 8 }}>
                  <Text style={styles.paymentMethodText}>{tr('วิธีชำระเงิน:', 'Payment:')}</Text>
                  {paymentMethod === 'cash' ? (
                    <Text style={styles.paymentMethodText}>{tr('💵 เงินสด', '💵 Cash')}</Text>
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <BankLogo bankId="PROMPTPAY" size={18} style={{ borderRadius: 9 }} />
                      <Text style={styles.paymentMethodText}>{tr('พร้อมเพย์ QR', 'PromptPay QR')}</Text>
                    </View>
                  )}
                </View>
                <Text
                  style={[
                    styles.paymentStatusBadge,
                    paymentStatus === 'paid' ? styles.paidBadge : styles.unpaidBadge,
                  ]}
                >
                  {paymentStatus === 'paid' ? tr('ชำระแล้ว', 'Paid') : tr('ยังไม่ชำระ', 'Unpaid')}
                </Text>
              </View>

              {!isSelfPickupOrder && (
                <View style={styles.summaryAddressBox}>
                  <Text style={[styles.cardTitle, { marginBottom: 4 }]}>
                    {tr('ที่อยู่และหมายเหตุจัดส่ง', 'Delivery Address & Note')}
                  </Text>
                  <Text style={styles.dropAddrText}>{dropAddress}</Text>
                  {dropDetail ? (
                    <Text style={[styles.grabDropNoteText, { marginTop: 4 }]}>{dropDetail}</Text>
                  ) : null}
                  {contactPhone ? (
                    <Text style={styles.dropPhoneText}>{tr('โทร: ', 'Tel: ')}{contactPhone}</Text>
                  ) : null}
                  {deliveryPhotoUrl ? (
                    <TouchableOpacity
                      style={[styles.grabQuickProofBtn, { marginTop: 10 }]}
                      onPress={() =>
                        switchModalSafely(
                          () => setShowOrderSummaryModal(false),
                          () => setProofPreviewUrl(deliveryPhotoUrl)
                        )
                      }
                    >
                      <Text style={styles.grabQuickProofBtnText}>
                        {tr('ดูรูปหลักฐานการส่งมอบ', 'View Delivery Proof Photo')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              )}
            </ScrollView>

            <TouchableOpacity
              style={[styles.confirmReviewBtn, { flex: 0, width: '100%', marginTop: 14, backgroundColor: '#0A0A0A' }]}
              onPress={() => setShowOrderSummaryModal(false)}
            >
              <Text style={[styles.confirmReviewBtnText, { color: '#F5B800' }]}>
                {tr('ปิดสรุปคำสั่งซื้อ', 'Close Summary')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Help & Rule #26 Modal */}
      <Modal
        visible={showHelpModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowHelpModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { borderTopWidth: 3, borderTopColor: '#F5B800' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={styles.modalTitle}>
                {tr(
                  `ขอความช่วยเหลือ • #${String(orderNo || '').replace(/^DMR-/, '')}`,
                  `Help • Order #${String(orderNo || '').replace(/^DMR-/, '')}`
                )}
              </Text>
              <TouchableOpacity
                onPress={() => setShowHelpModal(false)}
                style={styles.summaryCloseBtn}
              >
                <Text style={{ color: '#0A0A0A', fontSize: 15, ...makeFontStyle('800') }}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.helpRuleBox}>
              <Text style={styles.helpRuleTitle}>
                {tr('นโยบายคุ้มครองผู้ใช้งาน DUMRI (กฎข้อ 26)', 'DUMRI Order Protection (Rule #26)')}
              </Text>
              <Text style={styles.helpRuleItem}>
                {tr(
                  '• ยกเลิกได้ฟรีก่อนร้านกดรับออเดอร์ หากชำระพร้อมเพย์แล้วระบบส่งคำขอคืนเงินให้แอดมินอัตโนมัติ',
                  '• Free cancellation before store accepts. Paid PromptPay orders trigger an automatic refund request.'
                )}
              </Text>
              <Text style={styles.helpRuleItem}>
                {tr(
                  '• ฝากวางของได้เมื่อแจ้งยืนยันในแชท ไรเดอร์จะถ่ายรูปหลักฐานส่งในแชทก่อนปิดงาน',
                  '• Unattended drop-off is allowed when confirmed in chat, with photo proof sent before completion.'
                )}
              </Text>
              <Text style={styles.helpRuleItem}>
                {tr(
                  '• หากติดต่อไม่ได้ ไรเดอร์จะโทรครบ 3 สายและรอ 10 นาทีก่อนนำคืนร้าน (ไม่รับของติดต่อกันครบ 3 ครั้งจะระงับเบอร์)',
                  '• If unreachable, rider calls 3 times and waits 10 min before returning to store (3 consecutive no-shows result in a phone ban).'
                )}
              </Text>
            </View>

            <TouchableOpacity
              style={styles.helpActionPrimary}
              onPress={() => {
                setShowHelpModal(false);
                void callPhoneNumber('0637249191', tr('ศูนย์บริการ DUMRI', 'DUMRI Support'));
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.helpActionPrimaryText}>
                {tr('📞 โทรฝ่ายบริการ DUMRI (063-724-9191)', '📞 Call DUMRI Support (063-724-9191)')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.helpActionSecondary}
              onPress={() => {
                setShowHelpModal(false);
                router.push(`/(customer)/support?orderId=${orderId}&openTicket=1` as any);
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.helpActionSecondaryText}>
                {tr('💬 แจ้งปัญหา / ติดต่อแอดมินในแอป', '💬 Open Support Ticket in App')}
              </Text>
            </TouchableOpacity>

            {canCancel && (
              <TouchableOpacity
                style={styles.helpActionDanger}
                onPress={() =>
                  switchModalSafely(() => setShowHelpModal(false), handleOpenMainCancelModal)
                }
                activeOpacity={0.85}
              >
                <Text style={styles.helpActionDangerText}>
                  {tr('✕ ยกเลิกคำสั่งซื้อนี้ (ก่อนร้านรับ)', '✕ Cancel Order (Before Store Accepts)')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  container: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E2D9',
    backgroundColor: '#FFFFFF',
    gap: 6,
  },
  headerLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  backButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    color: '#0A0A0A',
    fontSize: 13.5,
    ...makeFontStyle('700', 'thai'),
  },
  headerTitle: {
    color: '#0A0A0A',
    fontSize: 14.5,
    flexShrink: 1,
    ...makeFontStyle('800', 'thai'),
  },
  headerHelpBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#F5B800',
  },
  headerHelpBtnText: {
    color: '#0A0A0A',
    fontSize: 11.5,
    ...makeFontStyle('800', 'thai'),
  },
  refreshBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtnText: {
    fontSize: 16,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    color: '#64748B',
    fontSize: 14,
    marginTop: 12,
    ...makeFontStyle('500', 'thai'),
  },
  notFoundTitle: {
    color: '#0F172A',
    fontSize: 16,
    marginBottom: 16,
    ...makeFontStyle('700', 'thai'),
  },
  retryButton: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 14,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 2,
  },
  retryText: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('800', 'thai'),
  },
  content: {
    padding: 14,
  },

  /* Status Card */
  statusCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderTopWidth: 3,
    borderTopColor: '#F5B800',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  statusHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  statusBadgeText: {
    fontSize: 13.5,
    ...makeFontStyle('800', 'thai'),
  },
  statusTime: {
    color: '#64748B',
    fontSize: 12,
    ...makeFontStyle('600', 'thai'),
  },
  statusSub: {
    color: '#475569',
    fontSize: 12.5,
    marginTop: 10,
    lineHeight: 18,
    ...makeFontStyle('500', 'thai'),
  },
  cancelBox: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  cancelLabel: {
    color: '#DC2626',
    fontSize: 13,
    ...makeFontStyle('700', 'thai'),
  },
  cancelVal: {
    color: '#991B1B',
    fontSize: 13,
    marginTop: 2,
    ...makeFontStyle('500', 'thai'),
  },

  /* Real-Time Rider Tracking Map */
  riderMapContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#F5B800',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 3,
  },
  riderMapHeader: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E2D9',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFF8E1',
  },
  riderMapTitle: {
    fontSize: 13.5,
    color: '#0A0A0A',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('800', 'thai'),
  },
  liveTrackingPulse: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DC2626',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    gap: 4,
  },
  liveTrackingPulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  liveTrackingPulseText: {
    fontSize: 10,
    color: '#FFFFFF',
    letterSpacing: 0.5,
    ...makeFontStyle('800', 'inter'),
  },
  riderMapSub: {
    fontSize: 11.5,
    color: '#9A6B00',
    ...makeFontStyle('700', 'thai'),
  },
  mapFrame: {
    height: 330,
    width: '100%',
    backgroundColor: '#ECEFF4',
  },

  /* Review Banner */
  reviewBannerCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#FDE68A',
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#FDE68A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 2,
  },
  reviewBannerTitle: {
    color: '#1E293B',
    fontSize: 15,
    ...makeFontStyle('800', 'thai'),
  },
  reviewBannerSub: {
    color: '#78350F',
    fontSize: 12,
    marginTop: 2,
    ...makeFontStyle('500', 'thai'),
  },
  reviewBannerBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 2,
  },
  reviewBannerBtnText: {
    color: '#0F172A',
    fontSize: 13,
    ...makeFontStyle('800', 'thai'),
  },
  reviewedBadge: {
    backgroundColor: '#FEF08A',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  reviewedBadgeText: {
    fontSize: 13,
    ...makeFontStyle('800', 'thai'),
  },
  prepSyncPill: {
    marginTop: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    alignSelf: 'flex-start',
  },
  prepSyncPillWarm: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  prepSyncText: {
    color: '#065F46',
    fontSize: 12.5,
    ...makeFontStyle('700', 'thai'),
  },
  prepSyncTextWarm: {
    color: '#92400E',
  },
  scheduledBannerCard: {
    marginTop: 10,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  scheduledBannerTitle: {
    color: '#3730A3',
    fontSize: 13,
    ...makeFontStyle('800', 'thai'),
  },
  scheduledBannerRow: {
    color: '#4338CA',
    fontSize: 11.5,
    lineHeight: 16,
    ...makeFontStyle('600', 'thai'),
  },

  /* Payment Section */
  paymentSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderTopWidth: 3,
    borderTopColor: '#F5B800',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  paymentHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  paymentHeaderTitle: {
    color: '#0A0A0A',
    fontSize: 15.5,
    ...makeFontStyle('800', 'thai'),
  },
  unpaidTag: {
    backgroundColor: '#FFF8E1',
    color: '#9A6B00',
    fontSize: 11.5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#F5B800',
    ...makeFontStyle('800', 'thai'),
  },
  qrPlaceholder: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  qrFakeBox: {
    width: 130,
    height: 130,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  qrPromptPayText: {
    color: '#1E293B',
    fontSize: 12,
    marginTop: 4,
    ...makeFontStyle('700', 'thai'),
  },
  qrAmountText: {
    color: '#D97706',
    fontSize: 14,
    marginTop: 2,
    ...makeFontStyle('900', 'thai'),
  },
  qrInstruction: {
    color: '#78350F',
    fontSize: 12,
    textAlign: 'center',
    paddingHorizontal: 16,
    lineHeight: 18,
    ...makeFontStyle('500', 'thai'),
  },
  pickSlipButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 13,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderStyle: 'dashed',
    marginTop: 8,
  },
  pickSlipIcon: {
    fontSize: 16,
    marginRight: 6,
  },
  pickSlipText: {
    color: '#B45309',
    fontSize: 13,
    ...makeFontStyle('700', 'thai'),
  },
  slipPreviewBox: {
    alignItems: 'center',
    marginTop: 8,
  },
  slipThumb: {
    width: '100%',
    height: 180,
    borderRadius: 12,
    resizeMode: 'contain',
    backgroundColor: '#F1F5F9',
    marginBottom: 10,
  },
  slipActionRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  repickBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  repickText: {
    color: '#475569',
    fontSize: 13,
    ...makeFontStyle('700', 'thai'),
  },
  confirmSlipBtn: {
    flex: 2,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#FACC15',
    alignItems: 'center',
  },
  confirmSlipText: {
    color: '#0F172A',
    fontSize: 13,
    ...makeFontStyle('800', 'thai'),
  },

  /* Standard White Card Style (Aligend with orders.tsx & cart.tsx) */
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardTitle: {
    color: '#64748B',
    fontSize: 12.5,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('700', 'thai'),
  },
  callLink: {
    color: '#D97706',
    fontSize: 12.5,
    ...makeFontStyle('800', 'thai'),
  },
  shopNameText: {
    color: '#0F172A',
    fontSize: 16,
    ...makeFontStyle('800', 'thai'),
  },
  shopAddrText: {
    color: '#64748B',
    fontSize: 12.5,
    marginTop: 3,
    lineHeight: 18,
    ...makeFontStyle('500', 'thai'),
  },
  riderNameText: {
    color: '#0F172A',
    fontSize: 15.5,
    ...makeFontStyle('800', 'thai'),
  },
  riderPlateText: {
    color: '#B45309',
    fontSize: 12.5,
    marginTop: 2,
    ...makeFontStyle('700', 'thai'),
  },
  dropAddrText: {
    color: '#0F172A',
    fontSize: 14,
    lineHeight: 20,
    ...makeFontStyle('700', 'thai'),
  },
  dropDetailText: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 4,
    ...makeFontStyle('500', 'thai'),
  },
  dropPhoneText: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 4,
    ...makeFontStyle('500', 'thai'),
  },
  grabEntityTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  grabShopAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#0A0A0A',
    borderWidth: 1.5,
    borderColor: '#F5B800',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  grabRiderAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#F5B800',
    backgroundColor: '#FFF8E1',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  grabRiderVehicleText: {
    fontSize: 12.5,
    color: '#52524C',
    marginTop: 2,
    ...makeFontStyle('500', 'thai'),
  },
  grabCircleBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  grabCircleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabFavoriteBox: {
    marginTop: 12,
    backgroundColor: '#FFF8E1',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderColor: '#F5B800',
  },
  grabFavoriteText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: '#0A0A0A',
    ...makeFontStyle('600', 'thai'),
  },
  grabFavHeartBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabFavHeartBtnActive: {
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
  },
  grabDropNoteBox: {
    marginTop: 6,
    backgroundColor: '#F6F5F0',
    borderRadius: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#F5B800',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  grabDropNoteText: {
    color: '#0A0A0A',
    fontSize: 12.5,
    lineHeight: 18,
    ...makeFontStyle('600', 'thai'),
  },
  grabQuickProofBtn: {
    flex: 1,
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#F5B800',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  grabQuickProofBtnText: {
    fontSize: 11.5,
    color: '#9A6B00',
    ...makeFontStyle('800', 'thai'),
  },
  unifiedCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  unifiedSummaryAccentTop: {
    borderTopWidth: 3,
    borderTopColor: '#F5B800',
  },
  unifiedBundleWrap: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E5E2D9',
  },
  unifiedDestinationWrap: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E5E2D9',
  },
  unifiedDestinationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  unifiedPinDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#F5B800',
    borderWidth: 2,
    borderColor: '#0A0A0A',
    marginTop: 5,
    flexShrink: 0,
  },
  unifiedDestLabel: {
    fontSize: 11.5,
    color: '#52524C',
    marginBottom: 2,
    ...makeFontStyle('700', 'thai'),
  },
  unifiedPaymentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  unifiedCoinApplyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#F5B800',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 10,
    gap: 8,
  },
  unifiedCoinApplyBtn: {
    backgroundColor: '#F5B800',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 6,
    flexShrink: 0,
  },
  unifiedSavingsPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  unifiedSavingsPillText: {
    color: '#15803D',
    fontSize: 10.5,
    ...makeFontStyle('800', 'thai'),
  },
  unifiedStrikethroughTotal: {
    color: '#52524C',
    fontSize: 12,
    textDecorationLine: 'line-through',
    ...makeFontStyle('600', 'thai'),
  },
  unifiedItemPreviewList: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F6F5F0',
    gap: 4,
  },
  unifiedItemPreviewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  unifiedItemPreviewText: {
    flex: 1,
    color: '#52524C',
    fontSize: 12.5,
    ...makeFontStyle('600', 'thai'),
  },
  unifiedItemPreviewPrice: {
    color: '#0A0A0A',
    fontSize: 12.5,
    ...makeFontStyle('700', 'thai'),
  },
  unifiedMoreItemsHint: {
    color: '#9A6B00',
    fontSize: 11.5,
    marginTop: 2,
    ...makeFontStyle('700', 'thai'),
  },
  unifiedSummaryTriggerRow: {
    marginTop: 12,
    paddingTop: 12,
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderRadius: 12,
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  unifiedSummaryTriggerText: {
    color: '#0A0A0A',
    fontSize: 13.5,
    ...makeFontStyle('800', 'thai'),
  },
  summaryCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryAddressBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
  },
  helpRuleBox: {
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#F5B800',
    borderRadius: 12,
    padding: 12,
    gap: 6,
    marginBottom: 14,
  },
  helpRuleTitle: {
    color: '#0A0A0A',
    fontSize: 13,
    ...makeFontStyle('800', 'thai'),
  },
  helpRuleItem: {
    color: '#52524C',
    fontSize: 12,
    lineHeight: 18,
    ...makeFontStyle('500', 'thai'),
  },
  helpActionPrimary: {
    backgroundColor: '#0A0A0A',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 8,
  },
  helpActionPrimaryText: {
    color: '#F5B800',
    fontSize: 13.5,
    ...makeFontStyle('800', 'thai'),
  },
  helpActionSecondary: {
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  helpActionSecondaryText: {
    color: '#0A0A0A',
    fontSize: 13.5,
    ...makeFontStyle('700', 'thai'),
  },
  helpActionDanger: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  helpActionDangerText: {
    color: '#DC2626',
    fontSize: 13,
    ...makeFontStyle('800', 'thai'),
  },
  orderItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  orderItemName: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('700', 'thai'),
  },
  orderItemOptions: {
    color: '#64748B',
    fontSize: 12.5,
    marginTop: 2,
    ...makeFontStyle('500', 'thai'),
  },
  orderItemNote: {
    color: '#D97706',
    fontSize: 12.5,
    fontStyle: 'italic',
    marginTop: 2,
    ...makeFontStyle('500', 'thai'),
  },
  orderItemTotal: {
    color: '#0F172A',
    fontSize: 14.5,
    ...makeFontStyle('800', 'thai'),
  },
  divider: {
    height: 1,
    backgroundColor: '#E5E2D9',
    marginVertical: 12,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  priceLabel: {
    color: '#52524C',
    fontSize: 13.5,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('500', 'thai'),
  },
  priceVal: {
    color: '#0A0A0A',
    fontSize: 14,
    flexShrink: 0,
    ...makeFontStyle('700', 'thai'),
  },
  priceTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E5E2D9',
  },
  priceTotalLabel: {
    color: '#0A0A0A',
    fontSize: 16,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('800', 'thai'),
  },
  priceTotalVal: {
    color: '#0A0A0A',
    fontSize: 21,
    flexShrink: 0,
    ...makeFontStyle('900', 'thai'),
  },
  paymentMethodRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  paymentMethodText: {
    color: '#475569',
    fontSize: 13,
    ...makeFontStyle('600', 'thai'),
  },
  paymentStatusBadge: {
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    ...makeFontStyle('800', 'thai'),
  },
  paidBadge: {
    backgroundColor: '#DCFCE7',
    color: '#15803D',
  },
  unpaidBadge: {
    backgroundColor: '#FEF3C7',
    color: '#B45309',
  },
  cancelOrderBtn: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    marginVertical: 10,
    ...(Platform.OS === 'web' && ({ cursor: 'pointer' } as any)),
  },
  cancelOrderBtnText: {
    color: '#DC2626',
    fontSize: 13.5,
    textAlign: 'center',
    ...makeFontStyle('800', 'thai'),
  },

  /* Cancel Notice inside Status Card */
  canCancelNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  canCancelNoticeTitle: {
    fontSize: 13,
    color: '#991B1B',
    ...makeFontStyle('800', 'thai'),
  },
  canCancelNoticeSub: {
    fontSize: 11,
    color: '#B91C1C',
    marginTop: 1,
    ...makeFontStyle('500', 'thai'),
  },
  statusCancelBtn: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    flexShrink: 0,
    alignSelf: 'center',
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
    ...(Platform.OS === 'web' && ({ cursor: 'pointer' } as any)),
  },
  statusCancelBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('800', 'thai'),
  },

  /* Reason Chips inside Cancel Modal */
  cancelReasonChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  cancelReasonChip: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    ...(Platform.OS === 'web' && ({ cursor: 'pointer' } as any)),
  },
  cancelReasonChipActive: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  cancelReasonChipText: {
    color: '#475569',
    fontSize: 11.5,
    ...makeFontStyle('600', 'thai'),
  },
  cancelReasonChipTextActive: {
    color: '#DC2626',
    ...makeFontStyle('800', 'thai'),
  },

  /* Modals */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  modalBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 8,
  },
  modalTitle: {
    color: '#0F172A',
    fontSize: 17,
    marginBottom: 6,
    ...makeFontStyle('800', 'thai'),
  },
  modalSub: {
    color: '#64748B',
    fontSize: 12.5,
    marginBottom: 12,
    ...makeFontStyle('500', 'thai'),
  },
  reasonInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    color: '#0F172A',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    minHeight: 80,
    textAlignVertical: 'top',
    marginBottom: 16,
    ...makeFontStyle('400', 'thai'),
  },
  modalActions: {
    flexDirection: 'row',
    gap: 12,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  modalCancelBtnText: {
    color: '#475569',
    fontSize: 13.5,
    ...makeFontStyle('700', 'thai'),
  },
  modalConfirmCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
  },
  modalConfirmCancelBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    ...makeFontStyle('800', 'thai'),
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 12,
  },
  cancelModalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  cancelModalBtnText: {
    color: '#475569',
    fontSize: 13.5,
    ...makeFontStyle('700', 'thai'),
  },
  confirmCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
  },
  confirmCancelBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    ...makeFontStyle('800', 'thai'),
  },
  reviewSectionLabel: {
    color: '#0F172A',
    fontSize: 15,
    marginBottom: 6,
    ...makeFontStyle('700', 'thai'),
  },
  starsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  starIcon: {
    fontSize: 28,
    color: '#CBD5E1',
  },
  starIconActive: {
    color: '#FACC15',
  },
  reviewChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  reviewChipPill: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  reviewChipPillText: {
    color: '#475569',
    fontSize: 12.5,
    ...makeFontStyle('600', 'thai'),
  },
  reviewInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    color: '#0F172A',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...makeFontStyle('400', 'thai'),
  },
  reviewBtnRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
  },
  closeReviewBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  closeReviewBtnText: {
    color: '#475569',
    fontSize: 13.5,
    ...makeFontStyle('700', 'thai'),
  },
  confirmReviewBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 2,
  },
  confirmReviewBtnText: {
    color: '#0F172A',
    fontSize: 13.5,
    ...makeFontStyle('800', 'thai'),
  },
  pendingSlipBanner: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  pendingSlipBannerTitle: {
    fontSize: 13.5,
    color: '#92400E',
    marginBottom: 4,
    ...makeFontStyle('800', 'thai'),
  },
  pendingSlipBannerSub: {
    fontSize: 12,
    color: '#78350F',
    lineHeight: 18,
    ...makeFontStyle('500', 'thai'),
  },
  proofCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  proofCardTitle: {
    fontSize: 14.5,
    color: '#0F172A',
    marginBottom: 10,
    ...makeFontStyle('800', 'thai'),
  },
  proofPhotosRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  proofPhotoTile: {
    width: 112,
    alignItems: 'center',
  },
  proofPhotoThumb: {
    width: 112,
    height: 112,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
  },
  proofPhotoCaption: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 5,
    textAlign: 'center',
    ...makeFontStyle('700', 'thai'),
  },
  refundCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
  },
  refundCardTitle: {
    fontSize: 14,
    color: '#991B1B',
    marginBottom: 4,
    ...makeFontStyle('800', 'thai'),
  },
  refundCardSub: {
    fontSize: 12,
    color: '#7F1D1D',
    lineHeight: 18,
    ...makeFontStyle('500', 'thai'),
  },
  refundActionBtn: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  refundActionBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    ...makeFontStyle('800', 'thai'),
  },
  refundStatusPill: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#F87171',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  refundStatusPillText: {
    color: '#991B1B',
    fontSize: 12,
    ...makeFontStyle('800', 'thai'),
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
    ...makeFontStyle('800', 'thai'),
  },
  proofPreviewFull: {
    width: '100%',
    height: '78%',
  },
});
