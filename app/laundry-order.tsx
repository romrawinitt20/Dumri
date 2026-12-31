import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import {
  LaundryService,
  type LaundryOrder,
  type LaundryStatusLog,
} from '../src/services/laundryService';
import {
  LAUNDRY_STATUS_META,
  computeCountdownRemainingSec,
  formatCountdownMMSS,
} from '../src/utils/laundryPricing';
import { PromptPayQRCodeCard } from '../src/components/PromptPayQRCodeCard';
import { pickSlipImageAsset, prepareSlipPayload } from '../src/utils/slipImageHelper';
import { ServiceTileSvgIcon } from '../src/components/CustomerGrabIcons';
import { CountdownRingBadge } from '../src/components/DumriNumberMotions';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { showAlert } from '../src/utils/alert';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { makeFontStyle } from '../src/theme/typography';
import { useLanguage } from '../src/context/LanguageContext';

const LAUNDRY_STATUS_EN: Record<string, string> = {
  pending_washer: 'Awaiting Washer Acceptance',
  rider_leg1_assigned: 'Rider Picking Up Basket',
  pickup_in_progress: 'Delivering Basket to Washer',
  received_inspecting_payment: 'Weight Checked • Awaiting QR',
  at_washer: 'Checked at Laundry Point',
  awaiting_qr_payment: 'Awaiting PromptPay QR',
  waiting_machine: 'Waiting for Machine',
  washing: 'Washing',
  drying: 'Drying',
  folding: 'Folding & Packing',
  ready_for_return: 'Ready for Return',
  returning: 'Rider Returning Laundry',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export default function LaundryOrderTrackingScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const params = useLocalSearchParams<{ id?: string }>();
  const orderId = Number(params.id || 0);
  const { profile } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(24);

  const [order, setOrder] = useState<LaundryOrder | null>(null);
  const [logs, setLogs] = useState<LaundryStatusLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [slipUri, setSlipUri] = useState<string>('');
  const [slipBase64, setSlipBase64] = useState<string | null>(null);
  const [slipContentHash, setSlipContentHash] = useState<string>('');
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const isPayingRef = useRef(false);
  const isCancellingRef = useRef(false);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadOrder = useCallback(async () => {
    if (!orderId) {
      setLoading(false);
      return;
    }
    try {
      const [ord, statusLogs] = await Promise.all([
        LaundryService.getOrderById(orderId),
        LaundryService.listStatusLogs(orderId),
      ]);
      setOrder(ord);
      setLogs(statusLogs);
    } catch (err: any) {
      console.warn('Load laundry order warning:', err?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orderId]);

  useEffect(() => {
    loadOrder();
    if (!orderId) return;
    const unsub = LaundryService.subscribeLaundryOrders((updated) => {
      setOrder(updated);
      LaundryService.listStatusLogs(orderId).then(setLogs).catch(() => {});
    }, orderId);
    return unsub;
  }, [orderId, loadOrder]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const handlePickSlip = async () => {
    try {
      const picked = await pickSlipImageAsset();
      if (!picked) return;
      const prepared = await prepareSlipPayload(picked.uri, picked.base64);
      setSlipUri(picked.uri);
      setSlipBase64(prepared.base64 || picked.base64 || null);
      setSlipContentHash(prepared.slipContentHash || '');
    } catch (err: any) {
      showAlert(
        tr('แนบสลิปไม่สำเร็จ', 'Failed to Attach Slip'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    }
  };

  const handleCancelOrder = async () => {
    if (!order || order.status !== 'pending_washer' || isCancellingRef.current) return;
    isCancellingRef.current = true;
    try {
      setCancelling(true);
      const updated = await LaundryService.cancelLaundryOrder(
        order.id,
        tr('ลูกค้าขอยกเลิกก่อนร้านรับออเดอร์', 'Cancelled by customer before washer accepted')
      );
      setOrder(updated);
      showAlert(
        tr('ยกเลิกคำสั่งซักแล้ว', 'Laundry Order Cancelled'),
        order.payment_status === 'paid'
          ? tr(
              `ระบบยกเลิกคำสั่งซัก-อบผ้าและแจ้งแอดมินดำเนินการโอนคืนยอด ฿${Number(order.paid_amount ?? order.total_amount).toFixed(2)} ให้คุณเรียบร้อยแล้ว`,
              'Your laundry order was cancelled and your payment has been queued for refund.'
            )
          : tr('ระบบยกเลิกคำสั่งซัก-อบผ้าเรียบร้อย (ยังไม่มีการเรียกเก็บเงิน)', 'Your laundry order has been cancelled with no charge.')
      );
    } catch (err: any) {
      showAlert(
        tr('ยกเลิกไม่สำเร็จ', 'Cancellation Failed'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      isCancellingRef.current = false;
      setCancelling(false);
    }
  };

  const handleSubmitPayment = async () => {
    if (!order || !profile?.id || isPayingRef.current) return;
    if (!slipUri && !slipBase64) {
      showAlert(
        tr('กรุณาแนบสลิป PromptPay', 'PromptPay Slip Required'),
        tr('กรุณาโอนเงินผ่าน QR ด้านบนแล้วแนบสลิปเพื่อยืนยันการชำระ 100%', 'Please scan the QR code above and attach your transfer slip.')
      );
      return;
    }
    isPayingRef.current = true;
    try {
      setPaying(true);
      const res = await LaundryService.customerSubmitPromptPayPayment(
        order.id,
        Number(profile.id),
        slipUri,
        slipBase64,
        slipContentHash
      );
      setOrder(res.order);
      setSlipUri('');
      setSlipBase64(null);
      setSlipContentHash('');
      if (res.verifyMode === 'auto_approved') {
        showAlert(
          tr('ชำระเงินสำเร็จ', 'Payment Verified'),
          res.isExtraDifference
            ? tr(
                'ชำระยอดส่วนต่างน้ำหนักผ้าเพิ่มเรียบร้อยแล้ว ไรเดอร์ขา 2 สามารถส่งมอบผ้าคืนได้ทันที',
                'Your difference payment was verified. Rider Leg 2 can now complete return delivery.'
              )
            : tr(
                'ระบบตรวจสลิปอัตโนมัติเรียบร้อยแล้ว เมื่อผ้าถึงร้านพาร์ทเนอร์จะนำผ้าเข้าถังให้ทันที',
                'Your slip was auto-verified. The washer will start your laundry right away.'
              )
        );
      } else {
        showAlert(
          tr('ส่งสลิปเรียบร้อยแล้ว', 'Slip Submitted'),
          tr(
            'สลิปถูกส่งให้แอดมินตรวจสอบยอดเงินอย่างละเอียด (ระบบแจ้งเตือนทันทีเมื่อยืนยัน)',
            'Your slip has been sent for verification.'
          )
        );
      }
    } catch (err: any) {
      showAlert(
        tr('บันทึกการชำระไม่สำเร็จ', 'Payment Error'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      isPayingRef.current = false;
      setPaying(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#0F766E" />
        </View>
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
            }
          >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{tr('ไม่พบคำสั่งซัก-อบผ้า', 'Laundry Order Not Found')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const meta = LAUNDRY_STATUS_META[order.status] || LAUNDRY_STATUS_META.pending_washer;
  const statusLabel = language === 'en' ? LAUNDRY_STATUS_EN[order.status] || meta.label : meta.label;
  const washRemSec = order.status === 'washing' ? computeCountdownRemainingSec(order.wash_ends_at, nowMs) : 0;
  const dryRemSec = order.status === 'drying' ? computeCountdownRemainingSec(order.dry_ends_at, nowMs) : 0;
  const awaitingPayment =
    !['completed', 'cancelled'].includes(order.status) &&
    (order.payment_status === 'awaiting_qr_payment' || order.payment_status === 'awaiting_inspection');
  const extraDiffAmount = Number(order.extra_charge_amount || 0);
  const extraDiffStatus = order.extra_charge_status || 'none';
  const awaitingExtraDiff =
    !['completed', 'cancelled'].includes(order.status) &&
    order.payment_status === 'paid' &&
    extraDiffAmount > 0 &&
    (extraDiffStatus === 'awaiting_qr' || extraDiffStatus === 'rejected');
  const pendingAdminExtraDiff =
    order.payment_status === 'paid' && extraDiffAmount > 0 && extraDiffStatus === 'pending_admin';

  const photoProofs = [
    { key: tr('1. ตะกร้าก่อนส่ง (ลูกค้า)', '1. Basket Before Pickup (Customer)'), url: order.basket_photo_url },
    { key: tr('2. รับผ้าจากลูกค้า (ไรเดอร์ขา 1)', '2. Picked Up (Rider Leg 1)'), url: order.leg1_pickup_photo_url },
    { key: tr('2b. ส่งถึงจุดซัก (ไรเดอร์ขา 1)', '2b. Arrived at Washer (Rider Leg 1)'), url: order.leg1_dropoff_photo_url },
    { key: tr('3a. นำผ้าลงถัง (คนซัก)', '3a. Loaded into Machine (Washer)'), url: order.washer_load_photo_url },
    { key: tr('3b. แพ็กถุงพร้อมส่ง (คนซัก)', '3b. Packed Clean Bag (Washer)'), url: order.washer_ready_photo_url },
    { key: tr('4. ส่งมอบถึงมือ (ไรเดอร์ขา 2)', '4. Returned to Door (Rider Leg 2)'), url: order.leg2_delivery_photo_url },
  ];

  return (
    <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
          }
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>{tr('ติดตามสถานะซัก-อบผ้า', 'Laundry Order Tracking')}</Text>
          <Text style={styles.headerSub}>
            {tr('ออเดอร์', 'Order')} #{order.order_no} • {order.shop_name}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="customer" topic="customer_laundry" variantStyle="light" compact />
          <View style={[styles.statusBadge, { backgroundColor: meta.badgeBg }]}>
            <Text style={[styles.statusBadgeText, { color: meta.badgeText }]}>{statusLabel}</Text>
          </View>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: sheetBottomPad }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadOrder();
            }}
            tintColor="#0F766E"
          />
        }
      >
        {/* Immediate PromptPay QR Payment Card (Opened right from order placement, Shopee Food style) */}
        {awaitingPayment && order.slip_verify_status === 'pending_admin' && (
          <View style={styles.pendingVerifyCard}>
            <Text style={styles.qrAlertTitle}>{tr('⏳ ส่งสลิป PromptPay เรียบร้อยแล้ว', '⏳ PromptPay Slip Submitted')}</Text>
            <Text style={styles.qrAlertSub}>
              {tr(
                `กำลังรอแอดมินตรวจสอบยอดเงิน ฿${Number(order.total_amount).toFixed(2)} ก่อนพาร์ทเนอร์เริ่มหยอดเหรียญ`,
                `Verifying transfer of ฿${Number(order.total_amount).toFixed(2)} before starting the machines.`
              )}
            </Text>
          </View>
        )}

        {awaitingPayment && order.slip_verify_status !== 'pending_admin' && (
          <View style={styles.qrAlertCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.qrAlertTitle}>
                {order.status === 'received_inspecting_payment'
                  ? tr('🔔 ผ้าถึงร้านซักแล้ว · กรุณาสแกนชำระ QR', '🔔 Arrived at Washer · Scan PromptPay QR')
                  : order.actual_weight_kg
                  ? tr('⚖️ อัปเดตยอดตามน้ำหนัก/ถังจริงแล้ว', '⚖️ Updated Price for Actual Weight/Drum')
                  : tr('💳 สแกนชำระค่าซัก-อบผ้าผ่านระบบได้เลย', '💳 Scan PromptPay QR to Pay Now')}
              </Text>
              <View style={styles.amberPill}>
                <Text style={styles.amberPillText}>
                  {order.status === 'received_inspecting_payment'
                    ? tr('ชำระก่อนหยอดเหรียญ', 'Pay Before Wash')
                    : tr('สแกนจ่ายได้ทันที', 'Open for QR Payment')}
                </Text>
              </View>
            </View>
            {order.slip_verify_status === 'rejected' && order.slip_reject_reason ? (
              <View style={styles.rejectSlipBox}>
                <Text style={styles.rejectSlipText}>
                  {tr('⚠️ สลิปก่อนหน้าไม่ผ่าน: ', '⚠️ Previous slip rejected: ')}{order.slip_reject_reason}
                </Text>
              </View>
            ) : null}
            {order.extra_charge_note ? (
              <View style={[styles.waitingNote, { backgroundColor: '#FEF3C7' }]}>
                <Text style={[styles.waitingNoteText, { color: '#92400E', fontWeight: '700' }]}>
                  📝 {tr('แจ้งจากคนซัก: ', 'Washer note: ')}{order.extra_charge_note}
                </Text>
              </View>
            ) : null}
            <Text style={styles.qrAlertSub}>
              {tr(
                `ถัง ${order.actual_tier_code || order.estimated_tier_code} (${order.actual_weight_kg ?? order.estimated_weight_kg} กก.) • ยอดชำระ ฿${Number(order.total_amount).toFixed(2)}`,
                `Drum ${order.actual_tier_code || order.estimated_tier_code} (${order.actual_weight_kg ?? order.estimated_weight_kg} kg) • Total ฿${Number(order.total_amount).toFixed(2)}`
              )}
            </Text>

            <View style={{ marginTop: 10 }}>
              <PromptPayQRCodeCard amount={Number(order.total_amount)} orderNo={order.order_no} />
            </View>

            {slipUri ? (
              <Image source={{ uri: slipUri }} style={styles.slipPreview} resizeMode="contain" />
            ) : null}

            <View style={styles.twoCol}>
              <TouchableOpacity
                style={[styles.outlineBtn, paying && { opacity: 0.6 }]}
                onPress={handlePickSlip}
                disabled={paying}
              >
                <Text style={styles.outlineBtnText}>
                  {slipUri ? tr('เปลี่ยนสลิป', 'Change Slip') : tr('แนบสลิป PromptPay', 'Attach PromptPay Slip')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryPayBtn, paying && { opacity: 0.6 }]}
                onPress={handleSubmitPayment}
                disabled={paying}
              >
                {paying ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryPayBtnText}>{tr('ยืนยันชำระเงิน', 'Confirm Payment')}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Extra-Weight / Larger-Drum Difference QR Card (Washer starts washing immediately; pay difference before Leg 2 handover) */}
        {pendingAdminExtraDiff && (
          <View style={styles.pendingVerifyCard}>
            <Text style={styles.qrAlertTitle}>
              {tr('⏳ ส่งสลิปยอดส่วนต่างเรียบร้อยแล้ว', '⏳ Difference Slip Submitted')}
            </Text>
            <Text style={styles.qrAlertSub}>
              {tr(
                `กำลังรอแอดมินยืนยันสลิปส่วนต่าง +฿${extraDiffAmount.toFixed(2)} (พาร์ทเนอร์ซัก-อบผ้าให้ตามปกติ)`,
                `Verifying difference transfer of +฿${extraDiffAmount.toFixed(2)} while your laundry proceeds.`
              )}
            </Text>
          </View>
        )}

        {awaitingExtraDiff && (
          <View style={[styles.qrAlertCard, { borderColor: '#0F766E', backgroundColor: '#F0FDFA' }]}>
            <View style={styles.rowBetween}>
              <Text style={styles.qrAlertTitle}>
                {tr(
                  `⚖️ แจ้งปรับเพิ่มน้ำหนัก/ขนาดถัง (+฿${extraDiffAmount.toFixed(2)})`,
                  `⚖️ Extra Weight / Drum Difference (+฿${extraDiffAmount.toFixed(2)})`
                )}
              </Text>
              <View style={styles.amberPill}>
                <Text style={styles.amberPillText}>
                  {tr('ชำระก่อนรับผ้าคืน', 'Pay Before Return')}
                </Text>
              </View>
            </View>
            {extraDiffStatus === 'rejected' && order.extra_charge_reject_reason ? (
              <View style={styles.rejectSlipBox}>
                <Text style={styles.rejectSlipText}>
                  {tr('⚠️ สลิปส่วนต่างไม่ผ่าน: ', '⚠️ Difference slip rejected: ')}
                  {order.extra_charge_reject_reason}
                </Text>
              </View>
            ) : null}
            <Text style={styles.qrAlertSub}>
              {tr(
                `น้ำหนักจริง ${order.actual_weight_kg ?? order.estimated_weight_kg} กก. • ชำระส่วนต่าง +฿${extraDiffAmount.toFixed(2)} ก่อนรับผ้าคืน`,
                `Actual ${order.actual_weight_kg ?? order.estimated_weight_kg} kg • Pay +฿${extraDiffAmount.toFixed(2)} before return`
              )}
            </Text>
            {order.extra_charge_note ? (
              <Text style={[styles.qrAlertSub, { fontWeight: '700', color: '#115E59' }]}>
                📝 {order.extra_charge_note}
              </Text>
            ) : null}

            <View style={{ marginTop: 10 }}>
              <PromptPayQRCodeCard amount={extraDiffAmount} orderNo={`${order.order_no}-DIFF`} />
            </View>

            {slipUri ? (
              <Image source={{ uri: slipUri }} style={styles.slipPreview} resizeMode="contain" />
            ) : null}

            <View style={styles.twoCol}>
              <TouchableOpacity
                style={[styles.outlineBtn, paying && { opacity: 0.6 }]}
                onPress={handlePickSlip}
                disabled={paying}
              >
                <Text style={styles.outlineBtnText}>
                  {slipUri ? tr('เปลี่ยนสลิป', 'Change Slip') : tr('แนบสลิปส่วนต่าง', 'Attach Difference Slip')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryPayBtn, paying && { opacity: 0.6 }]}
                onPress={handleSubmitPayment}
                disabled={paying}
              >
                {paying ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryPayBtnText}>
                    {tr(`ยืนยันชำระ +฿${extraDiffAmount.toFixed(2)}`, `Pay +฿${extraDiffAmount.toFixed(2)}`)}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Live Countdown Card (Clean Gold & Sky Style A) */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <ServiceTileSvgIcon type="laundry" size={34} />
              <View style={{ flex: 1 }}>
                <Text style={styles.mutedSmall}>{tr('สถานะการทำงานล่าสุด', 'Current Status')}</Text>
                <Text style={styles.cardTitle}>{statusLabel}</Text>
              </View>
            </View>
            {(order.status === 'washing' || order.status === 'drying') && (
              <View style={[styles.countdownPill, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}>
                <CountdownRingBadge
                  remainingSec={order.status === 'washing' ? washRemSec : dryRemSec}
                  totalSec={
                    order.status === 'washing'
                      ? Math.max(60, Number(order.wash_duration_min || 30) * 60)
                      : Math.max(60, (Number(order.dry_duration_min || 30) + Number(order.dry_extra_min || 0)) * 60)
                  }
                  formattedClock={formatCountdownMMSS(order.status === 'washing' ? washRemSec : dryRemSec)}
                  size={44}
                />
                <View>
                  <Text style={styles.countdownType}>
                    {order.status === 'washing' ? tr('กำลังซัก', 'Washing') : tr('กำลังอบ', 'Drying')}
                  </Text>
                  <Text style={styles.countdownVal}>
                    {formatCountdownMMSS(order.status === 'washing' ? washRemSec : dryRemSec)}
                  </Text>
                </View>
              </View>
            )}
          </View>

          {order.status === 'waiting_machine' && (
            <View style={styles.waitingNote}>
              <Text style={styles.waitingNoteText}>
                {tr(
                  'ชำระเงินเรียบร้อยแล้ว • พาร์ทเนอร์กำลังรอถังซักว่าง นาฬิกานับถอยหลังจะเริ่มทันทีเมื่อกดลงถัง',
                  'Payment confirmed • Partner is queueing a machine. Countdown starts when loaded.'
                )}
              </Text>
            </View>
          )}

          {order.dry_extra_min > 0 && (
            <View style={styles.extraDryNote}>
              <Text style={styles.extraDryText}>
                {tr(
                  `พาร์ทเนอร์ต่อเวลาอบเพิ่มให้ +${order.dry_extra_min} นาที เพื่อให้ผ้าหนาแห้งสนิท`,
                  `Added +${order.dry_extra_min} min extra drying time for thick fabrics.`
                )}
              </Text>
            </View>
          )}

          {(() => {
            const preferLeg2 = ['ready_for_return', 'returning'].includes(order.status);
            const activeRiderPhone = preferLeg2
              ? order.leg2_rider_phone || order.leg1_rider_phone || ''
              : order.leg1_rider_phone || order.leg2_rider_phone || '';
            const activeRiderName = preferLeg2
              ? order.leg2_rider_phone
                ? order.leg2_rider_name
                : order.leg1_rider_name
              : order.leg1_rider_phone
                ? order.leg1_rider_name
                : order.leg2_rider_name;
            const activeRiderPlate = preferLeg2
              ? order.leg2_rider_phone
                ? order.leg2_rider_plate
                : order.leg1_rider_plate
              : order.leg1_rider_phone
                ? order.leg1_rider_plate
                : order.leg2_rider_plate;
            const shopPhone = order.shop_phone || '';
            if (!shopPhone && !activeRiderPhone) return null;
            return (
              <View style={{ marginTop: 10, gap: 8 }}>
                {activeRiderPhone ? (
                  <Text style={styles.mutedSmall} numberOfLines={1}>
                    {tr('ไรเดอร์รับ-ส่งผ้า: ', 'Assigned rider: ')}
                    {[activeRiderName || tr('ไรเดอร์ DUMRI', 'DUMRI Rider'), activeRiderPlate]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                ) : null}
                <View style={styles.twoCol}>
                  {shopPhone ? (
                    <TouchableOpacity
                      style={styles.outlineBtn}
                      onPress={() =>
                        void callPhoneNumber(
                          shopPhone,
                          order.shop_name || tr('ร้านซัก-อบผ้า', 'Laundry Shop')
                        )
                      }
                      activeOpacity={0.82}
                    >
                      <Text style={styles.outlineBtnText}>
                        {tr('📞 โทรหาร้านซัก', '📞 Call Laundry')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {activeRiderPhone ? (
                    <TouchableOpacity
                      style={[styles.outlineBtn, { borderColor: '#0F766E', backgroundColor: '#F0FDFA' }]}
                      onPress={() =>
                        void callPhoneNumber(
                          activeRiderPhone,
                          activeRiderName || tr('ไรเดอร์รับ-ส่งผ้า', 'Laundry Rider')
                        )
                      }
                      activeOpacity={0.82}
                    >
                      <Text style={[styles.outlineBtnText, { color: '#115E59' }]}>
                        {tr('📞 โทรหาไรเดอร์', '📞 Call Rider')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            );
          })()}
        </View>

        {/* Transparent Order Cost Summary */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{tr('รายละเอียดค่าบริการจริง', 'Actual Cost Breakdown')}</Text>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              {tr(
                `ค่าหยอดตู้ (${order.actual_tier_code || order.estimated_tier_code} · ซัก ${order.wash_coin_fee}฿ + อบ ${order.dry_coin_fee}฿)`,
                `Machine coins (${order.actual_tier_code || order.estimated_tier_code} · Wash ฿${order.wash_coin_fee} + Dry ฿${order.dry_coin_fee})`
              )}
            </Text>
            <Text style={styles.billVal}>
              ฿{(Number(order.wash_coin_fee) + Number(order.dry_coin_fee)).toFixed(2)}
            </Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              {tr(
                `ซองน้ำยาซัก (${order.detergent_qty}) + ปรับผ้านุ่ม (${order.softener_qty})`,
                `Detergent (${order.detergent_qty}) + Softener (${order.softener_qty}) sachets`
              )}
            </Text>
            <Text style={styles.billVal}>฿{Number(order.sachet_total).toFixed(2)}</Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              {tr(
                `ค่าบริการคนซัก (${order.service_mode === 'wash_dry_fold' ? 'ซัก-อบ-พับ' : 'ซัก-อบ'})`,
                `Washer service (${order.service_mode === 'wash_dry_fold' ? 'Wash-Dry-Fold' : 'Wash-Dry'})`
              )}
            </Text>
            <Text style={styles.billVal}>฿{Number(order.service_fee).toFixed(2)}</Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              {tr(
                `ค่าส่งไรเดอร์ 2 ขา (ขา 1: ฿${order.leg1_delivery_fee} + ขา 2: ฿${order.leg2_delivery_fee})`,
                `2-Way Rider Delivery (Leg 1: ฿${order.leg1_delivery_fee} + Leg 2: ฿${order.leg2_delivery_fee})`
              )}
            </Text>
            <Text style={styles.billVal}>
              ฿{(Number(order.leg1_delivery_fee) + Number(order.leg2_delivery_fee)).toFixed(2)}
            </Text>
          </View>
          {Number(order.extra_charge_manual_fee || 0) > 0 && (
            <View style={styles.billRow}>
              <Text style={styles.billLabel}>
                {tr('ค่าซัก/อบเพิ่มเติมตามน้ำหนักผ้าจริง', 'Additional wash/dry fee for extra weight')}
              </Text>
              <Text style={styles.billVal}>฿{Number(order.extra_charge_manual_fee).toFixed(2)}</Text>
            </View>
          )}
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>{tr('ค่าระบบ DUMRI', 'DUMRI Platform Fee')}</Text>
            <Text style={styles.billVal}>฿{Number(order.customer_platform_fee).toFixed(2)}</Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>
              {tr('ยอดรวมสุทธิ', 'Net Total')} (
              {order.payment_status === 'paid'
                ? extraDiffAmount > 0 && extraDiffStatus !== 'paid'
                  ? tr(`ค้างส่วนต่าง +฿${extraDiffAmount.toFixed(2)}`, `Diff due +฿${extraDiffAmount.toFixed(2)}`)
                  : tr('ชำระครบแล้ว', 'Paid in Full')
                : tr('รอชำระ QR', 'Awaiting QR')}
              )
            </Text>
            <Text style={styles.totalAmount}>฿{Number(order.total_amount).toFixed(2)}</Text>
          </View>
        </View>

        {/* Cancel Order Button (Only before washer accepts) */}
        {order.status === 'pending_washer' && (
          <TouchableOpacity
            style={[styles.cancelOrderBtn, cancelling && { opacity: 0.6 }]}
            onPress={() => {
              showAlert(
                'ยืนยันยกเลิกออเดอร์ซัก-อบผ้า',
                'ต้องการยกเลิกรายการซัก-อบผ้านี้ใช่หรือไม่?',
                [
                  { text: 'ไม่ยกเลิก', style: 'cancel' },
                  {
                    text: 'ยืนยันยกเลิก',
                    style: 'destructive',
                    onPress: handleCancelOrder,
                  },
                ]
              );
            }}
            disabled={cancelling}
          >
            {cancelling ? (
              <ActivityIndicator color="#DC2626" size="small" />
            ) : (
              <Text style={styles.cancelOrderBtnText}>
                {tr('ยกเลิกคำสั่งซัก (ก่อนร้านรับออเดอร์)', 'Cancel Order (Before Store Accepts)')}
              </Text>
            )}
          </TouchableOpacity>
        )}

        {/* Customer Support CTA */}
        <TouchableOpacity
          style={{
            backgroundColor: '#FFFFFF',
            borderWidth: 1,
            borderColor: '#CBD5E1',
            borderRadius: 12,
            paddingVertical: 12,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onPress={() =>
            router.push(
              (order.ledger_order_id
                ? `/(customer)/support?orderId=${order.ledger_order_id}&openTicket=1`
                : '/(customer)/support?tab=admin') as any
            )
          }
          activeOpacity={0.82}
        >
          <Text style={{ fontSize: 13.5, color: '#0F172A', ...makeFontStyle('800') }}>
            {tr('🎧 แจ้งปัญหา / ติดต่อแอดมิน', '🎧 Report Issue / Contact Support')}
          </Text>
        </TouchableOpacity>

        {/* 4-Point Photo Proof Gallery */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            {tr('หลักฐานภาพถ่าย 4 จุด (กดที่ภาพเพื่อขยาย)', 'Photo Proof Timeline (Tap to zoom)')}
          </Text>
          <View style={styles.proofGrid}>
            {photoProofs.map((p) => (
              <TouchableOpacity
                key={p.key}
                style={[styles.proofCell, !p.url && { backgroundColor: '#F6F5F0' }]}
                disabled={!p.url}
                onPress={() => p.url && setPreviewPhoto(p.url)}
              >
                {p.url ? (
                  <Image source={{ uri: p.url }} style={styles.proofThumb} resizeMode="cover" />
                ) : (
                  <View style={styles.proofEmpty}>
                    <Text style={styles.mutedSmall}>{tr('รออัปโหลด', 'Pending')}</Text>
                  </View>
                )}
                <Text style={styles.proofLabel} numberOfLines={2}>
                  {p.key}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Status Timeline Logs */}
        {logs.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{tr('ประวัติสถานะการทำงาน', 'Activity Timeline')}</Text>
            {logs.map((lg) => (
              <View key={lg.id} style={styles.logItem}>
                <Text style={styles.logTime}>
                  {new Date(lg.created_at).toLocaleTimeString(language === 'en' ? 'en-US' : 'th-TH', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Text>
                <Text style={styles.logText}>{lg.note || lg.status}</Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      <Modal visible={Boolean(previewPhoto)} transparent animationType="fade" onRequestClose={() => setPreviewPhoto(null)}>
        <TouchableOpacity style={styles.modalBackdrop} activeOpacity={1} onPress={() => setPreviewPhoto(null)}>
          {previewPhoto ? <Image source={{ uri: previewPhoto }} style={styles.modalImage} resizeMode="contain" /> : null}
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: { flex: 1, backgroundColor: '#F6F5F0' },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E2D9',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { fontSize: 18, color: '#0F172A', ...makeFontStyle('800') },
  headerTitle: { fontSize: 15.5, color: '#0F172A', ...makeFontStyle('800') },
  headerSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  statusBadgeText: { fontSize: 11, ...makeFontStyle('800') },
  scrollContent: { padding: 14, gap: 12 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    padding: 14,
  },
  qrAlertCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#F59E0B',
    padding: 14,
  },
  pendingVerifyCard: {
    backgroundColor: '#CCFBF1',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#0F766E',
    padding: 14,
    gap: 4,
  },
  rejectSlipBox: {
    marginTop: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 8,
  },
  rejectSlipText: { fontSize: 12, color: '#B91C1C', ...makeFontStyle('700') },
  cancelOrderBtn: {
    borderWidth: 1.5,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  cancelOrderBtnText: { fontSize: 13, color: '#DC2626', ...makeFontStyle('800') },
  qrAlertTitle: { fontSize: 14, color: '#0F172A', flex: 1, ...makeFontStyle('800') },
  qrAlertSub: { fontSize: 12.5, color: '#334155', marginTop: 4 },
  amberPill: { backgroundColor: '#FACC15', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  amberPillText: { fontSize: 10.5, color: '#0F172A', ...makeFontStyle('800') },
  slipPreview: { width: '100%', height: 150, borderRadius: 12, marginTop: 10, backgroundColor: '#FFFFFF' },
  twoCol: { flexDirection: 'row', gap: 10, marginTop: 10 },
  outlineBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#0F172A',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  outlineBtnText: { fontSize: 13, color: '#0F172A', ...makeFontStyle('700') },
  primaryPayBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: '#0F172A',
  },
  primaryPayBtnText: { fontSize: 13, color: '#FACC15', ...makeFontStyle('800') },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 14.5, color: '#0F172A', ...makeFontStyle('800') },
  sectionTitle: { fontSize: 14, color: '#0F172A', marginBottom: 8, ...makeFontStyle('800') },
  mutedSmall: { fontSize: 11.5, color: '#64748B' },
  countdownPill: {
    backgroundColor: '#CCFBF1',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: 'center',
  },
  countdownType: { fontSize: 11, color: '#115E59', ...makeFontStyle('700') },
  countdownVal: { fontSize: 18, color: '#0C4A6E', ...makeFontStyle('800') },
  waitingNote: {
    marginTop: 10,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 10,
  },
  waitingNoteText: { fontSize: 12, color: '#334155' },
  extraDryNote: {
    marginTop: 10,
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    padding: 10,
  },
  extraDryText: { fontSize: 12, color: '#92400E', ...makeFontStyle('700') },
  billRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, gap: 8 },
  billLabel: { flex: 1, fontSize: 12.5, color: '#475569' },
  billVal: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') },
  divider: { height: 1, backgroundColor: '#E5E2D9', marginVertical: 10 },
  totalAmount: { fontSize: 18, color: '#0F172A', ...makeFontStyle('800') },
  proofGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  proofCell: {
    width: '48%',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    overflow: 'hidden',
    padding: 6,
  },
  proofThumb: { width: '100%', height: 92, borderRadius: 8, backgroundColor: '#E5E2D9' },
  proofEmpty: {
    width: '100%',
    height: 92,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  proofLabel: { fontSize: 11.5, color: '#334155', marginTop: 5, ...makeFontStyle('600') },
  logItem: { flexDirection: 'row', gap: 10, paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  logTime: { fontSize: 11.5, color: '#0F766E', width: 46, ...makeFontStyle('700') },
  logText: { flex: 1, fontSize: 12.5, color: '#334155' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.88)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  modalImage: { width: '100%', height: '80%' },
});
