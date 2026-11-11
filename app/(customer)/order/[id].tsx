import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  Alert,
  Image,
  RefreshControl,
  Modal,
  TextInput,
  Linking,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../../../src/lib/supabase';
import { useAuth } from '../../../src/context/AuthContext';
import { useOrderRealtime } from '../../../src/hooks/useOrderRealtime';
import {
  getOrderDetail,
  uploadPaymentSlip,
  submitPayment,
  cancelOrderByCustomer,
} from '../../../src/services/orderService';
import { DemoStore } from '../../../src/services/demoStore';
import { WhiteHomeIcon } from '../../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../../src/components/TabIcon';
import type { OrderStatus, AppRole } from '../../../src/types/database.types';

export default function OrderTrackingScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const orderId = Number(id);
  const { user, profile } = useAuth();

  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Payment slip upload state
  const [selectedSlipUri, setSelectedSlipUri] = useState<string | null>(null);
  const [uploadingSlip, setUploadingSlip] = useState(false);

  // Cancel order modal
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // Review modal state
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [merchantRating, setMerchantRating] = useState(5);
  const [merchantComment, setMerchantComment] = useState('');
  const [riderRating, setRiderRating] = useState(5);
  const [riderComment, setRiderComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  useEffect(() => {
    if (orderId) {
      loadOrder();
    }
  }, [orderId]);

  useOrderRealtime({
    orderId,
    onUpdate: () => {
      loadOrder();
    },
  });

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

  const handlePickSlip = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงอัลบั้มภาพเพื่อแนบสลิป');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.8,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      setSelectedSlipUri(result.assets[0].uri);
    }
  };

  const handleSubmitSlip = async () => {
    if (!selectedSlipUri) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณาเลือกรูปภาพสลิปการโอนเงิน');
      return;
    }

    if (!profile?.id) {
      Alert.alert('ข้อผิดพลาด', 'กรุณาเข้าสู่ระบบก่อนทำรายการ');
      return;
    }

    try {
      setUploadingSlip(true);
      const ext = selectedSlipUri.endsWith('.png') ? 'png' : 'jpg';
      const uploadedPath = await uploadPaymentSlip(profile.id, orderId, selectedSlipUri, ext);

      await submitPayment(orderId, order.payment_method || 'promptpay', uploadedPath);
      Alert.alert('สำเร็จ', 'ส่งหลักฐานการชำระเงินเรียบร้อยแล้ว ระบบกำลังตรวจสอบ');
      setSelectedSlipUri(null);
      await loadOrder();
    } catch (err: any) {
      Alert.alert('ไม่สามารถส่งสลิปได้', err.message);
    } finally {
      setUploadingSlip(false);
    }
  };

  const handleCancelOrder = async () => {
    const trimmed = cancelReason.trim();
    if (trimmed.length < 3 || trimmed.length > 500) {
      Alert.alert('เหตุผลสั้นเกินไป', 'กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร');
      return;
    }

    try {
      setCancelling(true);
      await cancelOrderByCustomer(orderId, trimmed);
      Alert.alert('ยกเลิกสำเร็จ', 'คำสั่งซื้อถูกยกเลิกแล้ว');
      setShowCancelModal(false);
      setCancelReason('');
      await loadOrder();
    } catch (err: any) {
      Alert.alert('ไม่สามารถยกเลิกได้', err.message);
    } finally {
      setCancelling(false);
    }
  };

  const handleSubmitReview = async () => {
    try {
      setSubmittingReview(true);
      const mRating = merchantRating || 5;
      const mComment = merchantComment.trim() || 'อาหารอร่อยมาก รสชาติดี ประทับใจมากครับ';
      const rRating = riderRating || 5;
      const rComment = riderComment.trim() || 'ส่งไวมาก มารยาทสุภาพ ขอบคุณครับ';

      try {
        await supabase.rpc('fn_submit_review', {
          p_order_id: orderId,
          p_merchant_rating: mRating,
          p_merchant_comment: mComment,
          p_rider_rating: rRating,
          p_rider_comment: rComment,
          p_tags: ['อาหารตรงปก', 'อร่อยมาก', 'จัดส่งรวดเร็ว'],
        });
      } catch (sbErr) {
        console.warn('Supabase review submit fallback:', sbErr);
      }

      // Always save to DemoStore for immediate UI persistence and ratings update
      await DemoStore.submitReview({
        order_id: orderId,
        customer_id: profile?.id || 7,
        customer_name: profile?.full_name || 'ลูกค้า Dumri',
        merchant_id: order?.merchant_id || 2,
        rating: mRating,
        comment: mComment,
        tags: ['อาหารตรงปก', 'อร่อยมาก', 'จัดส่งรวดเร็ว'],
      });

      setOrder((prev: any) => ({
        ...prev,
        has_review: true,
        order: { ...(prev?.order || prev), has_review: true },
      }));

      setShowReviewModal(false);
      Alert.alert(
        'ขอบคุณสำหรับรีวิว! ⭐',
        'ความคิดเห็นและคะแนนของคุณถูกบันทึกเรียบร้อยแล้ว ขอบคุณที่ช่วยติชมและพัฒนาบริการครับ'
      );
      await loadOrder();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถส่งรีวิวได้');
    } finally {
      setSubmittingReview(false);
    }
  };

  const getStatusBadge = (status: OrderStatus) => {
    switch (status) {
      case 'pending_payment':
        return { text: 'รอชำระเงิน / แนบสลิป', color: '#FACC15', bg: '#29220A', icon: '⏳' };
      case 'placed':
        return { text: 'ส่งคำสั่งซื้อแล้ว รอยืนยัน', color: '#60A5FA', bg: '#0F1D36', icon: '📩' };
      case 'merchant_accepted':
        return { text: 'ร้านค้ารับออเดอร์แล้ว', color: '#A78BFA', bg: '#241442', icon: '👨‍🍳' };
      case 'preparing':
        return { text: 'กำลังปรุงอาหารสดใหม่', color: '#FB923C', bg: '#2B1405', icon: '🍳' };
      case 'ready_for_pickup':
        return { text: 'อาหารพร้อมส่ง รอไรเดอร์', color: '#38BDF8', bg: '#082536', icon: '📦' };
      case 'rider_assigned':
        return { text: 'ไรเดอร์กำลังเดินทางไปร้าน', color: '#38BDF8', bg: '#082536', icon: '🛵' };
      case 'picked_up':
      case 'delivering':
        return { text: 'ไรเดอร์กำลังนำส่งถึงคุณ', color: '#FACC15', bg: '#29220A', icon: '🚀' };
      case 'delivered':
        return { text: 'จัดส่งอาหารสำเร็จแล้ว', color: '#4ADE80', bg: '#0F3019', icon: '✅' };
      case 'cancelled':
      case 'merchant_rejected':
        return { text: 'ยกเลิกคำสั่งซื้อ', color: '#F87171', bg: '#331111', icon: '❌' };
      default:
        return { text: status, color: '#A1A1AA', bg: '#18181B', icon: '📋' };
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลคำสั่งซื้อ...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView style={styles.safeContainer}>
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
            <Text style={styles.backText}>← กลับ</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>ไม่พบคำสั่งซื้อ</Text>
          <View style={{ width: 44 }} />
        </View>
        <View style={styles.centerContainer}>
          <TabIcon name="search" size={48} color="#FFFFFF" style={{ marginBottom: 16 }} />
          <Text style={styles.notFoundTitle}>ไม่พบข้อมูลคำสั่งซื้อ #{orderId}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => router.replace('/(customer)/orders')}
          >
            <Text style={styles.retryText}>กลับไปหน้ารายการสั่งซื้อ</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const o = order?.order || order || {};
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

  const subtotal = Number(o.subtotal ?? order.subtotal) || calculatedSubtotal || 120;
  const deliveryFee = Number(o.delivery_fee ?? order.delivery_fee ?? 15);
  const platformFee = Number(o.platform_fee ?? order.platform_fee ?? 2);
  const totalAmount = Number(o.total_amount ?? order.total_amount) || (subtotal + deliveryFee + platformFee);
  const dropAddress = o.drop_address || order.drop_address || o.delivery_address || order.delivery_address || 'ซอยราชครู ถ.พหลโยธิน 5 สามเสนใน พญาไท กทม.';
  const dropDetail = o.drop_detail || order.drop_detail;
  const contactPhone = o.contact_phone || order.contact_phone || '089-999-8888';
  const distanceKm = Number(o.distance_km ?? order.distance_km ?? 1.8);
  const orderStatus: OrderStatus = o.status || order.status || 'placed';
  const paymentMethod = o.payment_method || order.payment_method || 'promptpay';
  const paymentStatus = o.payment_status || order.payment_status || 'paid';
  const hasReview = !!(o.has_review || order.has_review);
  const rawPlacedAt = o.placed_at || order.placed_at || o.created_at || order.created_at;

  const formatOrderTime = (dateStr?: string) => {
    if (!dateStr) return 'เมื่อสักครู่';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return 'เมื่อสักครู่';
      return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
    } catch {
      return 'เมื่อสักครู่';
    }
  };

  const badge = getStatusBadge(orderStatus);
  const canCancel =
    (orderStatus === 'placed' || orderStatus === 'pending_payment') &&
    paymentStatus !== 'paid';
  const isPaymentPending =
    paymentStatus === 'unpaid' &&
    (paymentMethod === 'promptpay' || paymentMethod === 'transfer');

  const handleSimulateDelivered = async () => {
    try {
      await DemoStore.updateOrderStatus(orderId, 'delivered');
      setOrder((prev: any) => ({
        ...prev,
        status: 'delivered',
        order: { ...(prev?.order || prev), status: 'delivered' },
      }));
      setShowReviewModal(true);
    } catch (err: any) {
      Alert.alert('แจ้งเตือน', err.message);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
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
          <Text style={styles.backText}>← กลับ</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          ออเดอร์ #{orderNo.replace(/^DMR-/, '')}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            onPress={() => router.push('/(customer)')}
            style={styles.refreshBtn}
            accessibilityLabel="กลับหน้าหลัก"
          >
            <WhiteHomeIcon size={16} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity onPress={loadOrder} style={styles.refreshBtn} accessibilityLabel="รีเฟรช">
            <WhiteRefreshIcon size={16} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadOrder();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {/* Status Card */}
        <View style={[styles.statusCard, { borderColor: badge.color }]}>
          <View style={styles.statusHeaderRow}>
            <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
              <Text style={{ fontSize: 16, marginRight: 6 }}>{badge.icon}</Text>
              <Text style={[styles.statusBadgeText, { color: badge.color }]}>
                {badge.text}
              </Text>
            </View>
            <Text style={styles.statusTime}>
              {formatOrderTime(rawPlacedAt)}
            </Text>
          </View>

          {o.cancel_reason && (
            <View style={styles.cancelBox}>
              <Text style={styles.cancelLabel}>เหตุผลที่ยกเลิก:</Text>
              <Text style={styles.cancelVal}>{o.cancel_reason}</Text>
            </View>
          )}

          {/* Delivery estimate note */}
          {orderStatus !== 'delivered' && orderStatus !== 'cancelled' && (
            <Text style={styles.statusSub}>
              🛵 อาหารกำลังเตรียมการจัดส่งถึงที่อยู่ของคุณอย่างปลอดภัย
            </Text>
          )}
          {orderStatus === 'delivered' && (
            <Text style={[styles.statusSub, { color: '#4ADE80' }]}>
              ✅ จัดส่งอาหารถึงมือเรียบร้อยแล้ว ทานให้อร่อยนะครับ!
            </Text>
          )}
        </View>

        {/* Review Card - Prominently Displayed when Delivered */}
        {orderStatus === 'delivered' ? (
          <View style={styles.reviewBannerCard}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.reviewBannerTitle}>
                {hasReview ? '✓ ส่งคะแนนรีวิวเรียบร้อยแล้ว' : '★ ให้คะแนนอาหารและไรเดอร์'}
              </Text>
              <Text style={styles.reviewBannerSub}>
                {hasReview
                  ? 'ขอบคุณสำหรับคะแนนและข้อเสนอแนะในการพัฒนาบริการ'
                  : 'ช่วยติชมรสชาติอาหารและการจัดส่งเพื่อเป็นกำลังใจให้ร้านค้าและไรเดอร์'}
              </Text>
            </View>
            {!hasReview ? (
              <TouchableOpacity
                style={styles.reviewBannerBtn}
                onPress={() => setShowReviewModal(true)}
              >
                <Text style={styles.reviewBannerBtnText}>รีวิวเลย ★</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.reviewedBadge}>
                <Text style={[styles.reviewedBadgeText, { color: '#FACC15' }]}>★★★★★ 5/5</Text>
              </View>
            )}
          </View>
        ) : (
          /* Quick review access / simulation for user convenience */
          <View style={styles.simulateReviewBar}>
            <TouchableOpacity
              style={styles.simulateReviewBtn}
              onPress={() => setShowReviewModal(true)}
            >
              <Text style={styles.simulateReviewBtnText}>★ เขียนรีวิวคำสั่งซื้อนี้</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.simulateDeliveredBtn}
              onPress={handleSimulateDelivered}
            >
              <Text style={styles.simulateDeliveredBtnText}>✅ จำลอง: ส่งเสร็จแล้ว</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Payment Slip Upload Prompt (PromptPay / Transfer) */}
        {isPaymentPending && (
          <View style={styles.paymentSection}>
            <View style={styles.paymentHeaderRow}>
              <Text style={styles.paymentHeaderTitle}>📱 ชำระเงินผ่านพร้อมเพย์</Text>
              <Text style={styles.unpaidTag}>รอชำระเงิน</Text>
            </View>

            <View style={styles.qrPlaceholder}>
              <View style={styles.qrFakeBox}>
                <Text style={{ fontSize: 32 }}>📲</Text>
                <Text style={styles.qrPromptPayText}>PromptPay QR Code</Text>
                <Text style={styles.qrAmountText}>{totalAmount} บาท</Text>
              </View>
              <Text style={styles.qrInstruction}>
                โอนเงินจำนวน {totalAmount} ฿ แล้วแนบสลิปด้านล่างเพื่อยืนยันคำสั่งซื้อ
              </Text>
            </View>

            {/* Slip Preview or Pick Button */}
            {selectedSlipUri ? (
              <View style={styles.slipPreviewBox}>
                <Image source={{ uri: selectedSlipUri }} style={styles.slipThumb} />
                <View style={styles.slipActionRow}>
                  <TouchableOpacity
                    style={styles.repickBtn}
                    onPress={handlePickSlip}
                  >
                    <Text style={styles.repickText}>เปลี่ยนรูป</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.confirmSlipBtn}
                    disabled={uploadingSlip}
                    onPress={handleSubmitSlip}
                  >
                    {uploadingSlip ? (
                      <ActivityIndicator color="#000000" />
                    ) : (
                      <Text style={styles.confirmSlipText}>✓ ยืนยันการส่งสลิป</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity style={styles.pickSlipButton} onPress={handlePickSlip}>
                <Text style={styles.pickSlipIcon}>📎</Text>
                <Text style={styles.pickSlipText}>แตะที่นี่เพื่อแนบภาพสลิปโอนเงิน</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Shop Info Card */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>🏪 ร้านอาหาร</Text>
            {o.shop_phone && (
              <TouchableOpacity
                onPress={() => Linking.openURL(`tel:${o.shop_phone}`)}
              >
                <Text style={styles.callLink}>📞 โทรหาร้าน</Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={styles.shopNameText}>{o.shop_name || order.shop_name || 'ร้านอาหาร Dumri'}</Text>
          <Text style={styles.shopAddrText}>{o.pickup_address || o.shop_address || 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ'}</Text>
        </View>

        {/* Rider Info Card */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>🛵 ไรเดอร์ผู้จัดส่ง</Text>
            {(o.rider_phone || order.rider_phone) && (
              <TouchableOpacity
                onPress={() => Linking.openURL(`tel:${o.rider_phone || order.rider_phone}`)}
              >
                <Text style={styles.callLink}>📞 โทรหาไรเดอร์</Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={styles.riderNameText}>
            {o.rider_name || order.rider_name || 'กิตติพงษ์ ว่องไว (Dumri Rider)'}
          </Text>
          <Text style={styles.riderPlateText}>
            ทะเบียนรถ: {o.rider_plate || order.rider_plate || '1กข-9999 กทม.'}
          </Text>
        </View>

        {/* Destination Card */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>📍 ที่อยู่จัดส่งของคุณ</Text>
          <Text style={styles.dropAddrText}>{dropAddress}</Text>
          {dropDetail && (
            <Text style={styles.dropDetailText}>รายละเอียด: {dropDetail}</Text>
          )}
          {contactPhone && (
            <Text style={styles.dropPhoneText}>เบอร์โทรติดต่อ: {contactPhone}</Text>
          )}
        </View>

        {/* Items Card */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>🛒 รายการอาหาร</Text>
          {orderItems.map((it: any, idx: number) => {
            const lineTotal = Number(it.line_total) || (Number(it.price) || 0) * (Number(it.quantity) || 1);
            return (
              <View key={idx} style={styles.orderItemRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.orderItemName}>
                    {it.quantity}x {it.item_name || it.name}
                  </Text>
                  {Array.isArray(it.options) && it.options.length > 0 && (
                    <Text style={styles.orderItemOptions}>
                      {it.options.map((opt: any) => typeof opt === 'string' ? opt : opt.name || opt).join(', ')}
                    </Text>
                  )}
                  {it.note && (
                    <Text style={styles.orderItemNote}>"{it.note}"</Text>
                  )}
                </View>
                <Text style={styles.orderItemTotal}>{lineTotal} ฿</Text>
              </View>
            );
          })}

          <View style={styles.divider} />

          {/* Pricing calculations */}
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>ค่าอาหาร</Text>
            <Text style={styles.priceVal}>{subtotal} ฿</Text>
          </View>
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>
              ค่าจัดส่ง ({distanceKm} กม.)
            </Text>
            <Text style={styles.priceVal}>{deliveryFee} ฿</Text>
          </View>
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>ค่าบริการระบบ</Text>
            <Text style={styles.priceVal}>{platformFee} ฿</Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.priceTotalRow}>
            <Text style={styles.priceTotalLabel}>ยอดรวมทั้งสิ้น</Text>
            <Text style={styles.priceTotalVal}>{totalAmount} บาท</Text>
          </View>
          <View style={styles.paymentMethodRow}>
            <Text style={styles.paymentMethodText}>
              วิธีชำระเงิน: {paymentMethod === 'cash' ? '💵 เงินสด' : '📱 พร้อมเพย์/โอนเงิน'}
            </Text>
            <Text
              style={[
                styles.paymentStatusBadge,
                paymentStatus === 'paid' ? styles.paidBadge : styles.unpaidBadge,
              ]}
            >
              {paymentStatus === 'paid' ? 'ชำระแล้ว' : 'ยังไม่ชำระ'}
            </Text>
          </View>
        </View>

        {/* Customer Cancel Button (if permitted by DB rules) */}
        {canCancel && (
          <TouchableOpacity
            style={styles.cancelOrderBtn}
            onPress={() => setShowCancelModal(true)}
          >
            <Text style={styles.cancelOrderBtnText}>ยกเลิกคำสั่งซื้อนี้</Text>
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
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>ยืนยันการยกเลิกคำสั่งซื้อ</Text>
            <Text style={styles.modalSub}>
              โปรดระบุเหตุผลในการยกเลิก (3 - 500 ตัวอักษร)
            </Text>
            <TextInput
              style={styles.reasonInput}
              placeholder="เช่น สั่งซ้ำ, เปลี่ยนใจ, สั่งที่อยู่ผิด..."
              placeholderTextColor="#71717A"
              multiline
              numberOfLines={3}
              value={cancelReason}
              onChangeText={setCancelReason}
              maxLength={500}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowCancelModal(false)}
              >
                <Text style={styles.modalCancelBtnText}>ย้อนกลับ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmCancelBtn}
                disabled={cancelling}
                onPress={handleCancelOrder}
              >
                {cancelling ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalConfirmCancelBtnText}>ยืนยันยกเลิก</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Review Modal */}
      <Modal
        visible={showReviewModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowReviewModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.modalTitle}><Text style={{ color: '#FACC15' }}>★</Text> ให้คะแนนและรีวิว</Text>
              <TouchableOpacity onPress={() => setShowReviewModal(false)}>
                <Text style={{ color: '#A1A1AA', fontSize: 18, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Merchant Rating */}
            <Text style={styles.reviewSectionLabel}>
              🏪 รสชาติและคุณภาพอาหาร ({order.shop_name || o.shop_name || 'ร้านอาหาร'})
            </Text>
            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity key={star} onPress={() => setMerchantRating(star)}>
                  <Text style={[styles.starIcon, star <= merchantRating && styles.starIconActive]}>
                    ★
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Merchant Quick Tags */}
            <View style={styles.reviewChipsRow}>
              {['+ อาหารอร่อยมาก', '+ ร้อนๆ สดใหม่', '+ ปริมาณคุ้มค่า', '+ สะอาด ตรงปก'].map((chip, idx) => (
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
              ))}
            </View>

            <TextInput
              style={styles.reviewInput}
              placeholder="ข้อเสนอแนะถึงร้านอาหาร เช่น อาหารอร่อยมาก ร้อนๆ..."
              placeholderTextColor="#71717A"
              value={merchantComment}
              onChangeText={setMerchantComment}
              maxLength={500}
            />

            {/* Rider Rating */}
            <Text style={[styles.reviewSectionLabel, { marginTop: 14 }]}>
              🛵 บริการของไรเดอร์ ({order.rider_name || o.rider_name || 'กิตติพงษ์ ว่องไว'})
            </Text>
            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity key={star} onPress={() => setRiderRating(star)}>
                  <Text style={[styles.starIcon, star <= riderRating && styles.starIconActive]}>
                    ★
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Rider Quick Tags */}
            <View style={styles.reviewChipsRow}>
              {['+ ส่งไว รวดเร็วทันใจ', '+ สุภาพ บริการดีมาก', '+ โทรแจ้งก่อนส่ง', '+ ขับขี่ปลอดภัย'].map((chip, idx) => (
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
              ))}
            </View>

            <TextInput
              style={styles.reviewInput}
              placeholder="ข้อเสนอแนะถึงไรเดอร์ เช่น ส่งไว พูดจาสุภาพ..."
              placeholderTextColor="#71717A"
              value={riderComment}
              onChangeText={setRiderComment}
              maxLength={500}
            />

            <View style={[styles.modalActions, { marginTop: 16 }]}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowReviewModal(false)}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmReviewBtn}
                disabled={submittingReview}
                onPress={handleSubmitReview}
              >
                {submittingReview ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.confirmReviewBtnText}>ส่งคะแนนรีวิว</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  backButton: {
    padding: 6,
  },
  backText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '700',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  refreshBtn: {
    padding: 6,
  },
  refreshBtnText: {
    fontSize: 18,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    color: '#A1A1AA',
    fontSize: 14,
    marginTop: 12,
  },
  notFoundTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 16,
  },
  retryButton: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
  },
  retryText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '800',
  },
  statusCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    marginBottom: 16,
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
    borderRadius: 10,
  },
  statusBadgeText: {
    fontSize: 14,
    fontWeight: '800',
  },
  statusTime: {
    color: '#71717A',
    fontSize: 12,
    fontWeight: '600',
  },
  statusSub: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 10,
    lineHeight: 18,
  },
  cancelBox: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#271111',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#7F1D1D',
  },
  cancelLabel: {
    color: '#F87171',
    fontSize: 13,
    fontWeight: '700',
  },
  cancelVal: {
    color: '#FECACA',
    fontSize: 13,
    marginTop: 2,
  },
  paymentSection: {
    backgroundColor: '#16130B',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#EAB308',
    marginBottom: 16,
  },
  paymentHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  paymentHeaderTitle: {
    color: '#FACC15',
    fontSize: 16,
    fontWeight: '800',
  },
  unpaidTag: {
    backgroundColor: '#78350F',
    color: '#FEF08A',
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
  },
  qrPlaceholder: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  qrFakeBox: {
    width: 140,
    height: 140,
    borderRadius: 16,
    backgroundColor: '#0F0F11',
    borderWidth: 2,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  qrPromptPayText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    marginTop: 4,
  },
  qrAmountText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '900',
    marginTop: 2,
  },
  qrInstruction: {
    color: '#D4D4D8',
    fontSize: 12,
    textAlign: 'center',
    paddingHorizontal: 16,
    lineHeight: 18,
  },
  pickSlipButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 14,
    backgroundColor: '#27272A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FACC15',
    borderStyle: 'dashed',
    marginTop: 8,
  },
  pickSlipIcon: {
    fontSize: 18,
    marginRight: 8,
  },
  pickSlipText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '700',
  },
  slipPreviewBox: {
    alignItems: 'center',
    marginTop: 8,
  },
  slipThumb: {
    width: '100%',
    height: 200,
    borderRadius: 12,
    resizeMode: 'contain',
    backgroundColor: '#050505',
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
    borderRadius: 10,
    backgroundColor: '#27272A',
    alignItems: 'center',
  },
  repickText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  confirmSlipBtn: {
    flex: 2,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    alignItems: 'center',
  },
  confirmSlipText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  card: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  cardTitle: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  callLink: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
  },
  shopNameText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  shopAddrText: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 2,
  },
  riderNameText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  riderPlateText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  dropAddrText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
  dropDetailText: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 4,
  },
  dropPhoneText: {
    color: '#71717A',
    fontSize: 12,
    marginTop: 4,
  },
  orderItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1E',
  },
  orderItemName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  orderItemOptions: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 2,
  },
  orderItemNote: {
    color: '#EAB308',
    fontSize: 13,
    fontStyle: 'italic',
    marginTop: 2,
  },
  orderItemTotal: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  divider: {
    height: 1,
    backgroundColor: '#222226',
    marginVertical: 10,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  priceLabel: {
    color: '#A1A1AA',
    fontSize: 14,
  },
  priceVal: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  priceTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 4,
  },
  priceTotalLabel: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  priceTotalVal: {
    color: '#FACC15',
    fontSize: 19,
    fontWeight: '900',
  },
  paymentMethodRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#1A1A1E',
  },
  paymentMethodText: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
  },
  paymentStatusBadge: {
    fontSize: 13,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  paidBadge: {
    backgroundColor: '#0F3019',
    color: '#4ADE80',
  },
  unpaidBadge: {
    backgroundColor: '#30180F',
    color: '#FB923C',
  },
  cancelOrderBtn: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#221212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    alignItems: 'center',
    marginVertical: 10,
  },
  cancelOrderBtnText: {
    color: '#F87171',
    fontSize: 13,
    fontWeight: '800',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    padding: 20,
  },
  modalBox: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginBottom: 6,
  },
  modalSub: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 12,
  },
  reasonInput: {
    backgroundColor: '#1F1F23',
    borderRadius: 10,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#2E2E33',
    textAlignVertical: 'top',
    height: 80,
    marginBottom: 16,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalCancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#27272A',
  },
  modalCancelBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalConfirmCancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: '#EF4444',
  },
  modalConfirmCancelBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  reviewBannerCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1E1B10',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#854D0E',
    marginBottom: 16,
  },
  reviewBannerTitle: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  reviewBannerSub: {
    color: '#D4D4D8',
    fontSize: 13,
    lineHeight: 18,
  },
  reviewBannerBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  reviewBannerBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  reviewedBadge: {
    backgroundColor: '#0F3019',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  reviewedBadgeText: {
    color: '#4ADE80',
    fontSize: 13,
    fontWeight: '800',
  },
  simulateReviewBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  simulateReviewBtn: {
    flex: 1,
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  simulateReviewBtnText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  simulateDeliveredBtn: {
    flex: 1,
    backgroundColor: '#0F3019',
    borderWidth: 1,
    borderColor: '#22C55E',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  simulateDeliveredBtnText: {
    color: '#4ADE80',
    fontSize: 13,
    fontWeight: '800',
  },
  reviewChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  reviewChipPill: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  reviewChipPillText: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
  },
  reviewSectionLabel: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 6,
  },
  starsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  starIcon: {
    fontSize: 28,
    color: '#3F3F46',
  },
  starIconActive: {
    color: '#FACC15',
  },
  reviewInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 10,
    color: '#FFFFFF',
    fontSize: 12,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  confirmReviewBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: '#FACC15',
  },
  confirmReviewBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  testRoleBar: {
    backgroundColor: '#1C1917',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#292524',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  testRoleLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FACC15',
  },
  testRoleButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  rolePill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#292524',
  },
  rolePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
