import React, { useCallback, useEffect, useState } from 'react';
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
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { showAlert } from '../src/utils/alert';
import { makeFontStyle } from '../src/theme/typography';

export default function LaundryOrderTrackingScreen() {
  const router = useRouter();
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
      showAlert('แนบสลิปไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleCancelOrder = async () => {
    if (!order || order.status !== 'pending_washer') return;
    try {
      setCancelling(true);
      const updated = await LaundryService.cancelLaundryOrder(order.id, 'ลูกค้าขอยกเลิกก่อนร้านรับออเดอร์');
      setOrder(updated);
      showAlert('ยกเลิกคำสั่งซักแล้ว', 'ระบบยกเลิกคำสั่งซัก-อบผ้าเรียบร้อย (ยังไม่มีการเรียกเก็บเงิน)');
    } catch (err: any) {
      showAlert('ยกเลิกไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setCancelling(false);
    }
  };

  const handleSubmitPayment = async () => {
    if (!order || !profile?.id) return;
    if (!slipUri && !slipBase64) {
      showAlert('กรุณาแนบสลิป PromptPay', 'กรุณาโอนเงินผ่าน QR ด้านบนแล้วแนบสลิปเพื่อยืนยันการชำระ 100%');
      return;
    }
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
      if (res.verifyMode === 'auto_approved') {
        showAlert('ชำระเงินสำเร็จ', 'ระบบตรวจสลิปอัตโนมัติเรียบร้อยแล้ว พาร์ทเนอร์จะนำผ้าเข้าถังให้ทันที');
      } else {
        showAlert(
          'ส่งสลิปเรียบร้อยแล้ว',
          'สลิปถูกส่งให้แอดมินตรวจสอบยอดเงินอย่างละเอียดก่อนเริ่มหยอดเหรียญ (แจ้งเตือนทันทีเมื่อยืนยัน)'
        );
      }
    } catch (err: any) {
      showAlert('บันทึกการชำระไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setPaying(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#0284C7" />
        </View>
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>ไม่พบคำสั่งซัก-อบผ้า</Text>
        </View>
      </SafeAreaView>
    );
  }

  const meta = LAUNDRY_STATUS_META[order.status] || LAUNDRY_STATUS_META.pending_washer;
  const washRemSec = order.status === 'washing' ? computeCountdownRemainingSec(order.wash_ends_at, nowMs) : 0;
  const dryRemSec = order.status === 'drying' ? computeCountdownRemainingSec(order.dry_ends_at, nowMs) : 0;
  const awaitingPayment = order.payment_status === 'awaiting_qr_payment';

  const photoProofs = [
    { key: '1. ตะกร้าก่อนส่ง (ลูกค้า)', url: order.basket_photo_url },
    { key: '2. รับผ้าจากลูกค้า (ไรเดอร์ขา 1)', url: order.leg1_pickup_photo_url },
    { key: '2b. ส่งถึงจุดซัก (ไรเดอร์ขา 1)', url: order.leg1_dropoff_photo_url },
    { key: '3a. นำผ้าลงถัง (คนซัก)', url: order.washer_load_photo_url },
    { key: '3b. แพ็กถุงพร้อมส่ง (คนซัก)', url: order.washer_ready_photo_url },
    { key: '4. ส่งมอบถึงมือ (ไรเดอร์ขา 2)', url: order.leg2_delivery_photo_url },
  ];

  return (
    <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>ติดตามสถานะซัก-อบผ้า</Text>
          <Text style={styles.headerSub}>ออเดอร์ #{order.order_no} • {order.shop_name}</Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: meta.badgeBg }]}>
          <Text style={[styles.statusBadgeText, { color: meta.badgeText }]}>{meta.label}</Text>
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
            tintColor="#0284C7"
          />
        }
      >
        {/* Confirm-Before-Wash PromptPay QR Notification Banner */}
        {awaitingPayment && order.slip_verify_status === 'pending_admin' && (
          <View style={styles.pendingVerifyCard}>
            <Text style={styles.qrAlertTitle}>⏳ ส่งสลิป PromptPay เรียบร้อยแล้ว</Text>
            <Text style={styles.qrAlertSub}>
              กำลังรอแอดมินตรวจสอบยอดเงิน ฿{Number(order.total_amount).toFixed(2)} ก่อนพาร์ทเนอร์เริ่มหยอดเหรียญ
            </Text>
          </View>
        )}

        {awaitingPayment && order.slip_verify_status !== 'pending_admin' && (
          <View style={styles.qrAlertCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.qrAlertTitle}>แจ้งเตือน: ตรวจน้ำหนัก &amp; ขนาดถังจริงแล้ว</Text>
              <View style={styles.amberPill}>
                <Text style={styles.amberPillText}>กรุณาชำระ QR ก่อนหยอดเหรียญ</Text>
              </View>
            </View>
            {order.slip_verify_status === 'rejected' && order.slip_reject_reason ? (
              <View style={styles.rejectSlipBox}>
                <Text style={styles.rejectSlipText}>⚠️ สลิปก่อนหน้าไม่ผ่าน: {order.slip_reject_reason}</Text>
              </View>
            ) : null}
            <Text style={styles.qrAlertSub}>
              น้ำหนักจริง {order.actual_weight_kg ?? order.estimated_weight_kg} กก. • ถัง{' '}
              {order.actual_tier_code || order.estimated_tier_code} • ยอดรวมสุทธิ{' '}
              ฿{Number(order.total_amount).toFixed(2)}
            </Text>

            <View style={{ marginTop: 10 }}>
              <PromptPayQRCodeCard amount={Number(order.total_amount)} orderNo={order.order_no} />
            </View>

            {slipUri ? (
              <Image source={{ uri: slipUri }} style={styles.slipPreview} resizeMode="contain" />
            ) : null}

            <View style={styles.twoCol}>
              <TouchableOpacity style={styles.outlineBtn} onPress={handlePickSlip}>
                <Text style={styles.outlineBtnText}>{slipUri ? 'เปลี่ยนสลิป' : 'แนบสลิป PromptPay'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryPayBtn, paying && { opacity: 0.6 }]}
                onPress={handleSubmitPayment}
                disabled={paying}
              >
                {paying ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryPayBtnText}>ยืนยันชำระ 100%</Text>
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
                <Text style={styles.mutedSmall}>สถานะการทำงานล่าสุด</Text>
                <Text style={styles.cardTitle}>{meta.label}</Text>
              </View>
            </View>
            {(order.status === 'washing' || order.status === 'drying') && (
              <View style={styles.countdownPill}>
                <Text style={styles.countdownType}>{order.status === 'washing' ? 'กำลังซัก' : 'กำลังอบ'}</Text>
                <Text style={styles.countdownVal}>
                  {formatCountdownMMSS(order.status === 'washing' ? washRemSec : dryRemSec)}
                </Text>
              </View>
            )}
          </View>

          {order.status === 'waiting_machine' && (
            <View style={styles.waitingNote}>
              <Text style={styles.waitingNoteText}>
                ชำระเงินเรียบร้อยแล้ว • พาร์ทเนอร์กำลังรอถังซักว่าง นาฬิกานับถอยหลังจะเริ่มทันทีเมื่อกดลงถัง
              </Text>
            </View>
          )}

          {order.dry_extra_min > 0 && (
            <View style={styles.extraDryNote}>
              <Text style={styles.extraDryText}>
                พาร์ทเนอร์ต่อเวลาอบเพิ่มให้ +{order.dry_extra_min} นาที เพื่อให้ผ้าหนาแห้งสนิท
              </Text>
            </View>
          )}
        </View>

        {/* Transparent Order Cost Summary */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>รายละเอียดค่าบริการจริง</Text>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              ค่าหยอดตู้ ({order.actual_tier_code || order.estimated_tier_code} · ซัก {order.wash_coin_fee}฿ + อบ {order.dry_coin_fee}฿)
            </Text>
            <Text style={styles.billVal}>
              ฿{(Number(order.wash_coin_fee) + Number(order.dry_coin_fee)).toFixed(2)}
            </Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              ซองน้ำยาซัก ({order.detergent_qty}) + ปรับผ้านุ่ม ({order.softener_qty})
            </Text>
            <Text style={styles.billVal}>฿{Number(order.sachet_total).toFixed(2)}</Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              ค่าบริการคนซัก ({order.service_mode === 'wash_dry_fold' ? 'ซัก-อบ-พับ' : 'ซัก-อบ'})
            </Text>
            <Text style={styles.billVal}>฿{Number(order.service_fee).toFixed(2)}</Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>
              ค่าส่งไรเดอร์ 2 ขา (ขา 1: ฿{order.leg1_delivery_fee} + ขา 2: ฿{order.leg2_delivery_fee})
            </Text>
            <Text style={styles.billVal}>
              ฿{(Number(order.leg1_delivery_fee) + Number(order.leg2_delivery_fee)).toFixed(2)}
            </Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>ค่าระบบ DUMRI</Text>
            <Text style={styles.billVal}>฿{Number(order.customer_platform_fee).toFixed(2)}</Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>ยอดรวมสุทธิ ({order.payment_status === 'paid' ? 'ชำระแล้ว' : 'รอชำระ QR'})</Text>
            <Text style={styles.totalAmount}>฿{Number(order.total_amount).toFixed(2)}</Text>
          </View>
        </View>

        {/* Cancel Order Button (Only before washer accepts) */}
        {order.status === 'pending_washer' && (
          <TouchableOpacity
            style={[styles.cancelOrderBtn, cancelling && { opacity: 0.6 }]}
            onPress={handleCancelOrder}
            disabled={cancelling}
          >
            {cancelling ? (
              <ActivityIndicator color="#DC2626" size="small" />
            ) : (
              <Text style={styles.cancelOrderBtnText}>ยกเลิกคำสั่งซัก (ก่อนร้านรับออเดอร์)</Text>
            )}
          </TouchableOpacity>
        )}

        {/* 4-Point Photo Proof Gallery */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>หลักฐานภาพถ่าย 4 จุด (กดที่ภาพเพื่อขยาย)</Text>
          <View style={styles.proofGrid}>
            {photoProofs.map((p) => (
              <TouchableOpacity
                key={p.key}
                style={[styles.proofCell, !p.url && { backgroundColor: '#F8FAFC' }]}
                disabled={!p.url}
                onPress={() => p.url && setPreviewPhoto(p.url)}
              >
                {p.url ? (
                  <Image source={{ uri: p.url }} style={styles.proofThumb} resizeMode="cover" />
                ) : (
                  <View style={styles.proofEmpty}>
                    <Text style={styles.mutedSmall}>รออัปโหลด</Text>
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
            <Text style={styles.sectionTitle}>ประวัติสถานะการทำงาน</Text>
            {logs.map((lg) => (
              <View key={lg.id} style={styles.logItem}>
                <Text style={styles.logTime}>
                  {new Date(lg.created_at).toLocaleTimeString('th-TH', {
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
  safeContainer: { flex: 1, backgroundColor: '#F8FAFC' },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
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
    borderColor: '#E2E8F0',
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
    backgroundColor: '#E0F2FE',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#0284C7',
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
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#7DD3FC',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: 'center',
  },
  countdownType: { fontSize: 11, color: '#0369A1', ...makeFontStyle('700') },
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
  divider: { height: 1, backgroundColor: '#E2E8F0', marginVertical: 10 },
  totalAmount: { fontSize: 18, color: '#0F172A', ...makeFontStyle('800') },
  proofGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  proofCell: {
    width: '48%',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    padding: 6,
  },
  proofThumb: { width: '100%', height: 92, borderRadius: 8, backgroundColor: '#E2E8F0' },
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
  logTime: { fontSize: 11.5, color: '#0284C7', width: 46, ...makeFontStyle('700') },
  logText: { flex: 1, fontSize: 12.5, color: '#334155' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.88)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  modalImage: { width: '100%', height: '80%' },
});
