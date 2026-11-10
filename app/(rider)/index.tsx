import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Switch,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Modal,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { FleetService, DispatchMessage } from '../../src/services/fleetService';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { useRiderLocation } from '../../src/utils/riderLocation';
import { calculateDistanceKm } from '../../src/utils/pricing';
import type { AppRole } from '../../src/types/database.types';

type AvailableJob = {
  id: number;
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
  payment_method: string;
  item_count: number;
  ready_at: string;
};

export default function RiderHomeScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const scrollRef = useRef<ScrollView>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [jobs, setJobs] = useState<AvailableJob[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [acceptingId, setAcceptingId] = useState<number | null>(null);
  const [incomingJobAlert, setIncomingJobAlert] = useState<AvailableJob | null>(null);
  const {
    locationName,
    coords,
    accuracy,
    isGpsActive,
    detecting: gpsDetecting,
    lastUpdated: gpsLastUpdated,
    nextSyncAt: gpsNextSyncAt,
    countdownMinutes: gpsCountdownMinutes,
    refreshLocation,
    forceSyncLocation,
  } = useRiderLocation(isOnline);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [adminMessage, setAdminMessage] = useState<DispatchMessage | null>(null);

  useEffect(() => {
    // Check initial dispatch messages
    FleetService.getDispatchMessages(profile?.id || 1).then((msgs) => {
      if (msgs.length > 0 && !msgs[0].read) {
        setAdminMessage(msgs[0]);
      }
    });

    // Real-time listener for incoming dispatch messages
    const unsubscribe = FleetService.subscribeToMessages((msg) => {
      if (msg.rider_id === 1 || msg.rider_id === (profile?.id || 1) || !msg.rider_id) {
        setAdminMessage(msg);
      }
    });
    return () => unsubscribe();
  }, [profile]);

  const handleHomePress = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    setRefreshing(true);
    loadRiderStatus();
  };

  useEffect(() => {
    loadRiderStatus();
  }, [profile]);

  useOrderRealtime({
    onUpdate: (updatedOrder) => {
      if (isOnline) {
        loadAvailableJobs();
        if (
          updatedOrder &&
          ['ready_for_pickup', 'preparing', 'placed'].includes(updatedOrder.status) &&
          !updatedOrder.rider_id
        ) {
          setIncomingJobAlert({
            id: updatedOrder.id,
            order_no: updatedOrder.order_no,
            shop_name: updatedOrder.shop_name,
            shop_address: updatedOrder.shop_address,
            shop_lat: 13.7797,
            shop_lng: 100.5447,
            drop_zone: updatedOrder.delivery_address,
            distance_km: updatedOrder.distance_km,
            rider_payout: updatedOrder.rider_payout || 20,
            total_amount: updatedOrder.total_amount,
            payment_method: updatedOrder.payment_method,
            item_count: (updatedOrder.items || []).reduce(
              (s: number, it: any) => s + (it.quantity || 1),
              0
            ),
            ready_at: updatedOrder.placed_at,
          });
        }
      }
    },
    onInsert: (newOrder) => {
      if (isOnline) {
        loadAvailableJobs();
        setIncomingJobAlert({
          id: newOrder.id,
          order_no: newOrder.order_no,
          shop_name: newOrder.shop_name,
          shop_address: newOrder.shop_address,
          shop_lat: 13.7797,
          shop_lng: 100.5447,
          drop_zone: newOrder.delivery_address,
          distance_km: newOrder.distance_km,
          rider_payout: newOrder.rider_payout || 20,
          total_amount: newOrder.total_amount,
          payment_method: newOrder.payment_method,
          item_count: (newOrder.items || []).reduce(
            (s: number, it: any) => s + (it.quantity || 1),
            0
          ),
          ready_at: newOrder.placed_at,
        });
      }
    },
  });

  const loadRiderStatus = async () => {
    try {
      setLoading(true);
      const riderId = profile?.id || 3;

      try {
        const { data: rp } = await supabase
          .from('rider_profiles')
          .select('is_online')
          .eq('user_id', riderId)
          .single();

        if (rp) {
          setIsOnline(rp.is_online);
        }
      } catch (e) {
        console.warn('Rider profile query fallback:', e);
      }

      await loadAvailableJobs();
    } catch (err: any) {
      console.warn('Rider status error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const loadAvailableJobs = async () => {
    try {
      let available: AvailableJob[] = [];
      try {
        const { data, error } = await supabase.rpc('fn_rider_available_jobs');
        if (!error && data && data.length > 0) {
          available = data;
        }
      } catch (e) {
        console.warn('Available jobs error fallback:', e);
      }

      // Merge available jobs from DemoStore
      const orders = await DemoStore.getOrders();
      const demoAvailable = orders
        .filter(
          (o) =>
            o.rider_id === null &&
            ['placed', 'merchant_accepted', 'preparing', 'ready_for_pickup'].includes(o.status)
        )
        .map((o) => {
          const shopLat = (o as any).shop_lat || 13.7797;
          const shopLng = (o as any).shop_lng || 100.5447;
          const distFromRider = calculateDistanceKm(
            coords.lat,
            coords.lng,
            shopLat,
            shopLng
          );
          return {
            id: o.id,
            order_no: o.order_no,
            shop_name: o.shop_name,
            shop_address: o.shop_address,
            shop_lat: shopLat,
            shop_lng: shopLng,
            drop_zone: o.delivery_address,
            distance_km: o.distance_km,
            rider_to_shop_km: Number(distFromRider.toFixed(1)),
            rider_payout: o.rider_payout,
            total_amount: o.total_amount,
            payment_method: o.payment_method,
            item_count: o.items.reduce((s, it) => s + it.quantity, 0),
            ready_at: o.placed_at,
          };
        });

      available = available.map((j) => ({
        ...j,
        rider_to_shop_km: Number(
          calculateDistanceKm(coords.lat, coords.lng, j.shop_lat || 13.7797, j.shop_lng || 100.5447).toFixed(1)
        ),
      }));

      const seenIds = new Set(available.map((j) => j.id));
      demoAvailable.forEach((dj) => {
        if (!seenIds.has(dj.id)) {
          available.unshift(dj);
        }
      });

      setJobs(available);
    } catch (err: any) {
      console.warn('Error loading jobs:', err.message);
    }
  };

  const toggleOnline = async (val: boolean) => {
    setIsOnline(val);
    setUpdating(true);
    try {
      await AsyncStorage.setItem('dumri_rider_is_online', val ? 'true' : 'false');
      await AsyncStorage.setItem('dumri_rider_tracking_active', val ? 'true' : 'false');
      await FleetService.setRiderOnlineStatus(1, val);
      await supabase.rpc('fn_rider_set_online', { p_is_online: val });
    } catch (err: any) {
      console.warn('Toggle online fallback:', err.message);
    } finally {
      setUpdating(false);
      if (val) {
        await refreshLocation();
        await loadAvailableJobs();
        Alert.alert(
          '🟢 เปิดรับงานแล้ว',
          'ระบบเริ่มต้นจับตำแหน่ง GPS เรียลไทม์ และจะส่งพิกัดให้อัตโนมัติทุก 1 ชั่วโมง'
        );
      } else {
        setJobs([]);
        Alert.alert(
          '🔴 ปิดรับงานแล้ว',
          'ระบบปิดการติดตามและหยุดการส่งตำแหน่ง GPS เรียบร้อยแล้ว'
        );
      }
    }
  };

  const handleAcceptJob = async (orderId: number) => {
    try {
      setAcceptingId(orderId);
      const riderId = profile?.id || 3;

      try {
        await supabase.rpc('fn_rider_accept_job', { p_order_id: orderId });
      } catch (e) {
        console.warn('Accept job RPC fallback:', e);
      }

      // Update in DemoStore
      await DemoStore.updateOrderStatus(orderId, 'rider_assigned', {
        rider_id: riderId,
      });

      Alert.alert('รับงานสำเร็จ!', 'กรุณาเดินทางไปยังร้านอาหารเพื่อรับอาหาร', [
        {
          text: 'ไปที่หน้างานปัจจุบันทันที →',
          onPress: () => router.push('/(rider)/active-job'),
        },
      ]);
      await loadAvailableJobs();
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setAcceptingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <Text style={styles.brandTitle}>DUM—RI</Text>
          <View style={styles.portalBadge}>
            <Text style={styles.portalText}>ไรเดอร์</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {/* Rider Auto-detected Location Button */}
          <TouchableOpacity
            style={styles.locationButton}
            onPress={() => setShowLocationModal(true)}
            activeOpacity={0.8}
            accessibilityLabel="ตำแหน่งของไรเดอร์ (จับออโต้)"
          >
            <View style={styles.gpsPulseDot} />
            <TabIcon name="navigation" size={12} color="#FFFFFF" style={{ marginRight: 4 }} />
            <Text style={styles.locationText} numberOfLines={1}>
              {gpsDetecting ? 'กำลังจับพิกัด...' : locationName}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={handleHomePress}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักไรเดอร์"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              refreshLocation();
              loadRiderStatus();
            }}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#FFFFFF" />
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
            onRefresh={() => {
              setRefreshing(true);
              refreshLocation();
              loadRiderStatus();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {/* Online / Offline Toggle Card */}
        <View style={styles.statusCard}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={styles.riderNameText}>
              {profile?.full_name || 'กิตติพงษ์ ว่องไว'}
            </Text>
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

            {/* GPS Location status strip */}
            <TouchableOpacity
              style={styles.locationStrip}
              onPress={() => setShowLocationModal(true)}
              activeOpacity={0.8}
            >
              <View style={[styles.gpsDot, { backgroundColor: isOnline ? '#22C55E' : '#EF4444' }]} />
              <TabIcon name="navigation" size={12} color="#FFFFFF" style={{ marginRight: 4 }} />
              <Text style={styles.locationStripText} numberOfLines={1}>
                {isOnline ? (
                  <>จุด: <Text style={styles.locationStripBold}>{locationName}</Text></>
                ) : (
                  <Text style={{ color: '#EF4444', fontWeight: '700' }}>ปิดการแชร์ตำแหน่ง GPS</Text>
                )}
              </Text>
              <Text style={[styles.gpsAutoBadge, !isOnline && { backgroundColor: '#450A0A', color: '#F87171' }]}>
                {isOnline ? (gpsDetecting ? 'กำลังจับ...' : `ส่งทุก 1 ชม. (อีก ${gpsCountdownMinutes}น.)`) : 'ปิดติดตาม'}
              </Text>
            </TouchableOpacity>
          </View>

          <DumriSwitch
            value={isOnline}
            onValueChange={toggleOnline}
            disabled={updating}
          />
        </View>

        {/* 100% Payout Guarantee Banner */}
        <View style={styles.guaranteeBanner}>
          <Text style={styles.guaranteeIcon}>🛡️</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.guaranteeTitle}>รับค่ารอบเต็ม 100% ทุกออเดอร์</Text>
            <Text style={styles.guaranteeSub}>
              ค่าจัดส่งเป็นของไรเดอร์ทั้งหมด + รับโบนัส 1 บาท ทุก 2 ออเดอร์
            </Text>
          </View>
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

        {/* Available Jobs Section */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>
            รายการงานที่เปิดรับ ({jobs.length})
          </Text>
          <TouchableOpacity onPress={loadAvailableJobs}>
            <Text style={styles.refreshLink}>รีเฟรชงาน</Text>
          </TouchableOpacity>
        </View>

        {!isOnline ? (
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
        ) : jobs.length === 0 ? (
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>🛵</Text>
            <Text style={styles.emptyTitle}>ยังไม่มีงานใหม่ในขณะนี้</Text>
            <Text style={styles.emptySubtitle}>
              ระบบจะแสดงงานทันทีที่มีออเดอร์จากร้านค้าในพื้นที่ของคุณ
            </Text>
          </View>
        ) : (
          jobs.map((job) => {
            const isAccepting = acceptingId === job.id;

            return (
              <View key={job.id} style={styles.jobCard}>
                {/* Top Job Header */}
                <View style={styles.jobTopRow}>
                  <View>
                    <Text style={styles.jobNo}>#{job.order_no || job.id}</Text>
                    <Text style={styles.jobItemsCount}>
                      จำนวน {job.item_count} รายการ • รวม ฿{job.total_amount} (
                      {job.payment_method === 'cash' ? '💵 รับเงินสด' : '📱 จ่ายแล้ว'})
                    </Text>
                  </View>
                  <View style={styles.payoutBadge}>
                    <Text style={styles.payoutLabel}>ค่ารอบที่คุณได้รับ (100%)</Text>
                    <Text style={styles.payoutAmount}>฿{job.rider_payout}</Text>
                  </View>
                </View>

                {/* Route Box */}
                <View style={styles.routeBox}>
                  {/* Shop */}
                  <View style={styles.routeRow}>
                    <Text style={styles.routeDotGreen}>●</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.routePointTitle}>ร้านค้า (จุดรับ):</Text>
                      <Text style={styles.routeShopName}>{job.shop_name}</Text>
                      <Text style={styles.routeShopAddress} numberOfLines={1}>
                        {job.shop_address}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.routeLine} />

                  {/* Customer Drop */}
                  <View style={styles.routeRow}>
                    <Text style={styles.routeDotRed}>●</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.routePointTitle}>ลูกค้า (จุดส่ง):</Text>
                      <Text style={styles.routeDropAddress} numberOfLines={2}>
                        {job.drop_zone}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Distance & Time Meta */}
                <View style={styles.jobMetaRow}>
                  <Text style={styles.metaText}>
                    📍 ห่างจากคุณ ~{job.rider_to_shop_km || '0.8'} กม. • ส่ง ~{job.distance_km} กม.
                  </Text>
                  <Text style={styles.metaText}>⏱ ~15-20 นาที</Text>
                </View>

                {/* Accept Job Button */}
                <TouchableOpacity
                  style={[styles.acceptBtn, isAccepting && styles.acceptBtnDisabled]}
                  onPress={() => handleAcceptJob(job.id)}
                  disabled={isAccepting}
                  activeOpacity={0.85}
                >
                  {isAccepting ? (
                    <ActivityIndicator color="#000000" size="small" />
                  ) : (
                    <Text style={styles.acceptBtnText}>
                      ⚡ กดรับงานนี้ (รับ ฿{job.rider_payout})
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Incoming Job Modal (เด้งเตือนงานใหม่) */}
      <Modal visible={!!incomingJobAlert} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.incomingJobCard}>
            <View style={styles.jobAlertBadge}>
              <Text style={styles.jobAlertBadgeText}>🛵 มีงานส่งอาหารใหม่เข้ามา!</Text>
            </View>

            <Text style={styles.incomingJobShop}>
              {incomingJobAlert?.shop_name || 'ร้านอาหาร Dum-Ri'}
            </Text>
            <Text style={styles.incomingJobPickup} numberOfLines={1}>
              📍 รับที่: {incomingJobAlert?.shop_address || 'ที่อยู่ร้านค้า'}
            </Text>
            <Text style={styles.incomingJobDrop} numberOfLines={1}>
              🏁 ไปส่งที่: {incomingJobAlert?.drop_zone || 'ที่อยู่ลูกค้า'}
            </Text>

            <View style={styles.incomingMetricsRow}>
              <View>
                <Text style={styles.incomingMetricLabel}>ระยะทางจัดส่ง</Text>
                <Text style={styles.incomingMetricVal}>{incomingJobAlert?.distance_km} กม.</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.incomingMetricLabel}>ค่ารอบที่ได้รับ (100% เต็ม)</Text>
                <Text style={styles.incomingPayoutVal}>฿{incomingJobAlert?.rider_payout}</Text>
              </View>
            </View>

            <View style={styles.incomingJobActions}>
              <TouchableOpacity
                style={styles.jobDismissBtn}
                onPress={() => setIncomingJobAlert(null)}
              >
                <Text style={styles.jobDismissText}>ข้ามงานนี้</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.jobAcceptBtn}
                onPress={async () => {
                  const targetId = incomingJobAlert!.id;
                  setIncomingJobAlert(null);
                  await handleAcceptJob(targetId);
                }}
              >
                <Text style={styles.jobAcceptText}>⚡ รับงานส่งทันที</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Rider GPS Location Modal */}
      <Modal visible={showLocationModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.locationModalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={styles.modalGpsIconBox}>
                  <TabIcon name="navigation" size={18} color="#FFFFFF" />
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
                <View style={[styles.gpsLiveIndicator, !isOnline && { backgroundColor: '#7F1D1D' }]}>
                  <View style={[styles.gpsInnerCircle, !isOnline && { backgroundColor: '#EF4444' }]} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.activeGpsLabel}>สถานะสัญญาณ GPS เรียลไทม์:</Text>
                  <Text style={[styles.activeGpsStatus, !isOnline && { color: '#F87171' }]}>
                    {isOnline
                      ? `🟢 เปิดรับงาน: ติดตามและส่งตำแหน่งเรียลไทม์ทุก 1 ชั่วโมง (ความแม่นยำ ±${accuracy || 10} ม.)`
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
                      ? `ส่งอัตโนมัติทุก 1 ชั่วโมง (รอบถัดไป: อีก ${gpsCountdownMinutes} นาที)`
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
                    Alert.alert('📡 ส่งตำแหน่งเรียลไทม์สำเร็จ', `อัปเดตพิกัด (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}) ไปยังระบบแล้ว (เริ่มนับ 1 ชั่วโมงรอบใหม่)`);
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
                    {gpsDetecting ? 'กำลังส่งพิกัดดาวเทียม...' : '🔄 ส่งพิกัดเดี๋ยวนี้ (ทดสอบส่งก่อน 1 ชม.)'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Enforced Auto-GPS Info Banner (Replacing manual selection) */}
            <View style={styles.gpsEnforcedBanner}>
              <View style={styles.gpsEnforcedHeader}>
                <Text style={styles.gpsEnforcedIcon}>🛡️</Text>
                <Text style={styles.gpsEnforcedTitle}>เงื่อนไขการแชร์ตำแหน่งตามการรับงาน</Text>
              </View>
              <Text style={styles.gpsEnforcedDesc}>
                • เมื่อเปิดรับงาน: ระบบจะจับพิกัดดาวเทียม GPS ทันที และส่งตำแหน่งเรียลไทม์ทุก 1 ชั่วโมงโดยอัตโนมัติ{'\n'}
                • เมื่อปิดรับงาน: ระบบจะปิดการติดตามและหยุดส่งตำแหน่งทันที เพื่อความเป็นส่วนตัวสูงสุดของไรเดอร์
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
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1,
    marginRight: 8,
  },
  portalBadge: {
    backgroundColor: '#1E1E22',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2F2F35',
  },
  portalText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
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
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  riderNameText: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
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
    color: '#A1A1AA',
    fontWeight: '600',
  },
  guaranteeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C1917',
    borderWidth: 1,
    borderColor: '#78350F',
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
  },
  guaranteeIcon: {
    fontSize: 24,
    marginRight: 10,
  },
  guaranteeTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 2,
  },
  guaranteeSub: {
    fontSize: 13,
    color: '#D4D4D8',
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
    color: '#FFFFFF',
  },
  refreshLink: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FACC15',
  },
  offlineBox: {
    padding: 36,
    backgroundColor: '#121214',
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
    color: '#FFFFFF',
    marginBottom: 6,
  },
  offlineSub: {
    fontSize: 14,
    color: '#71717A',
    textAlign: 'center',
  },
  centerContainer: {
    padding: 40,
    alignItems: 'center',
  },
  loadingText: {
    color: '#A1A1AA',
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
    color: '#FFFFFF',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#71717A',
    textAlign: 'center',
  },
  jobCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#242428',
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
    color: '#FFFFFF',
  },
  jobItemsCount: {
    fontSize: 13,
    color: '#A1A1AA',
    marginTop: 2,
  },
  payoutBadge: {
    backgroundColor: '#0F3019',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#22C55E',
    alignItems: 'flex-end',
  },
  payoutLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#86EFAC',
  },
  payoutAmount: {
    fontSize: 20,
    fontWeight: '900',
    color: '#4ADE80',
  },
  routeBox: {
    backgroundColor: '#18181B',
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
    color: '#71717A',
    textTransform: 'uppercase',
  },
  routeShopName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  routeShopAddress: {
    fontSize: 13,
    color: '#A1A1AA',
  },
  routeDropAddress: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  routeLine: {
    width: 2,
    height: 16,
    backgroundColor: '#3F3F46',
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
    color: '#D4D4D8',
    fontWeight: '600',
  },
  acceptBtn: {
    height: 48,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptBtnDisabled: {
    backgroundColor: '#786510',
  },
  acceptBtnText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
  testRoleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#18181B',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
  },
  testRoleLabel: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '700',
  },
  testRoleButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  rolePill: {
    backgroundColor: '#27272A',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  rolePillText: {
    color: '#E4E4E7',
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
    backgroundColor: '#121214',
    borderWidth: 2,
    borderColor: '#FACC15',
    borderRadius: 20,
    padding: 20,
    width: '90%',
    maxWidth: 420,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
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
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 6,
  },
  incomingJobPickup: {
    color: '#E4E4E7',
    fontSize: 13,
    marginBottom: 4,
  },
  incomingJobDrop: {
    color: '#71717A',
    fontSize: 12,
    marginBottom: 14,
  },
  incomingMetricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 10,
    marginBottom: 16,
  },
  incomingMetricLabel: {
    color: '#A1A1AA',
    fontSize: 13,
    marginBottom: 2,
  },
  incomingMetricVal: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  incomingPayoutVal: {
    color: '#4ADE80',
    fontSize: 24,
    fontWeight: '900',
  },
  incomingJobActions: {
    flexDirection: 'row',
    gap: 10,
  },
  jobDismissBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jobDismissText: {
    color: '#A1A1AA',
    fontSize: 14,
    fontWeight: '700',
  },
  jobAcceptBtn: {
    flex: 1.8,
    backgroundColor: '#FACC15',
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
    backgroundColor: '#1E1E22',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#2F2F35',
    maxWidth: 165,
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
    color: '#E4E4E7',
  },
  locationStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: '#18181B',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  gpsDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  locationStripText: {
    fontSize: 13,
    color: '#A1A1AA',
    flex: 1,
  },
  locationStripBold: {
    color: '#FFFFFF',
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
    backgroundColor: '#121214',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '85%',
    borderWidth: 1,
    borderColor: '#27272A',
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
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#2F2F35',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  modalSub: {
    fontSize: 13,
    color: '#9CA3AF',
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  activeGpsCard: {
    backgroundColor: '#18181B',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272A',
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
    color: '#71717A',
    fontWeight: '600',
  },
  activeGpsStatus: {
    fontSize: 14,
    fontWeight: '800',
    color: '#4ADE80',
    marginTop: 1,
  },
  activeGpsDetailBox: {
    backgroundColor: '#121214',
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
    color: '#A1A1AA',
  },
  gpsDetailValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  gpsDetailCoords: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FACC15',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  gpsDetailTime: {
    fontSize: 13,
    color: '#9CA3AF',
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
    color: '#050505',
  },
  gpsEnforcedBanner: {
    backgroundColor: '#16140A',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#785A0D',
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
    color: '#FACC15',
    fontSize: 15,
    fontWeight: '800',
  },
  gpsEnforcedDesc: {
    color: '#D4D4D8',
    fontSize: 13,
    lineHeight: 18,
  },
  modalDoneBtn: {
    backgroundColor: '#27272A',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  modalDoneText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  adminMessageBanner: {
    backgroundColor: '#1E1B4B',
    borderWidth: 1.5,
    borderColor: '#6366F1',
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
    color: '#A5B4FC',
  },
  adminDismissBtn: {
    backgroundColor: '#312E81',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#818CF8',
  },
  adminDismissText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#E0E7FF',
  },
  adminMessageBody: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    lineHeight: 20,
    marginBottom: 6,
  },
  adminMessageMeta: {
    fontSize: 11,
    color: '#94A3B8',
  },
});
