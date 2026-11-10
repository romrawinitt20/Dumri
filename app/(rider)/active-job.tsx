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
  Linking,
  RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { FleetService, DispatchMessage } from '../../src/services/fleetService';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import type { OrderStatus, AppRole } from '../../src/types/database.types';

export default function RiderActiveJobScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const [activeOrder, setActiveOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [adminMessage, setAdminMessage] = useState<DispatchMessage | null>(null);

  useEffect(() => {
    loadActiveJob();
  }, [profile]);

  useEffect(() => {
    FleetService.getDispatchMessages(profile?.id || 1).then((msgs) => {
      if (msgs.length > 0 && !msgs[0].read) {
        setAdminMessage(msgs[0]);
      }
    });

    const unsubscribe = FleetService.subscribeToMessages((msg) => {
      if (msg.rider_id === 1 || msg.rider_id === (profile?.id || 1) || !msg.rider_id) {
        setAdminMessage(msg);
      }
    });
    return () => unsubscribe();
  }, [profile]);

  useOrderRealtime({
    orderId: activeOrder?.id,
    riderId: profile?.id,
    onUpdate: () => {
      loadActiveJob();
    },
  });

  const loadActiveJob = async () => {
    try {
      setLoading(true);
      const riderId = profile?.id;
      if (!riderId) {
        setActiveOrder(null);
        return;
      }
      let orderData: any = null;

      try {
        const { data, error } = await supabase
          .from('orders')
          .select(`
            *,
            merchant_profiles (
              shop_name,
              phone,
              address_text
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
          .single();

        if (!error && data) {
          orderData = data;
        }
      } catch (e) {
        console.warn('Active job Supabase fallback:', e);
      }

      if (!orderData) {
        const orders = await DemoStore.getOrders();
        const found = orders.find(
          (o) =>
            o.rider_id === riderId &&
            ['rider_assigned', 'picked_up', 'delivering'].includes(o.status)
        );
        if (found) {
          orderData = {
            id: found.id,
            order_no: found.order_no,
            status: found.status,
            customer_name: found.customer_name,
            contact_phone: found.customer_phone,
            drop_address: found.delivery_address,
            drop_detail: found.delivery_detail,
            distance_km: found.distance_km,
            rider_payout: found.rider_payout,
            total_amount: found.total_amount,
            subtotal: found.subtotal,
            payment_method: found.payment_method,
            merchant_profiles: {
              shop_name: found.shop_name,
              phone: '089-876-5432',
              address_text: found.shop_address,
            },
            order_items: found.items.map((it, idx) => ({
              id: idx + 1,
              item_name: it.name,
              quantity: it.quantity,
              note: it.note,
            })),
          };
        }
      }

      setActiveOrder(orderData);
    } catch (err: any) {
      console.warn('Error loading active job:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleUpdateStatus = async (newStatus: OrderStatus) => {
    if (!activeOrder) return;
    try {
      setUpdating(true);
      try {
        await supabase.rpc('fn_rider_set_status', {
          p_order_id: activeOrder.id,
          p_new: newStatus,
        });
      } catch (e) {
        console.warn('Update rider status fallback:', e);
      }

      // Update in DemoStore
      await DemoStore.updateOrderStatus(activeOrder.id, newStatus);

      if (newStatus === 'delivered') {
        // Add 100% rider payout to wallet
        const payout = activeOrder.rider_payout || 25;
        await DemoStore.addRiderEarnings(payout, profile?.id);

        Alert.alert(
          '🎉 จัดส่งอาหารสำเร็จ!',
          `คุณได้รับค่ารอบ ฿${payout} เข้ากระเป๋าเงินเรียบร้อยแล้ว (100% เต็มจำนวน)`,
          [
            {
              text: 'ดูกระเป๋าเงิน & สรุปผลงาน',
              onPress: () => router.push('/(rider)/wallet'),
            },
          ]
        );
      } else {
        Alert.alert('สำเร็จ', 'อัปเดตสถานะการจัดส่งเรียบร้อยแล้ว');
      }

      await loadActiveJob();
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setUpdating(false);
    }
  };

  const makePhoneCall = (phoneNumber: string) => {
    Linking.openURL(`tel:${phoneNumber}`).catch(() => {
      Alert.alert('เบอร์ติดต่อ', `สามารถโทรติดต่อได้ที่หมายเลข: ${phoneNumber}`);
    });
  };

  const openNavigation = (address: string) => {
    const url = Platform.select({
      ios: `maps:0,0?q=${encodeURIComponent(address)}`,
      android: `geo:0,0?q=${encodeURIComponent(address)}`,
      default: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`,
    });
    Linking.openURL(url!).catch(() => {
      Alert.alert('พิกัดจัดส่ง', address);
    });
  };

  const getStatusText = (status: OrderStatus) => {
    switch (status) {
      case 'rider_assigned':
        return 'กำลังเดินทางไปรับอาหารที่ร้าน';
      case 'picked_up':
        return 'รับอาหารแล้ว กำลังนำส่งลูกค้า';
      case 'delivering':
        return 'กำลังเดินทางไปส่งอาหารให้ลูกค้า';
      default:
        return status;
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
          <Text style={styles.headerTitle}>งานจัดส่งปัจจุบัน</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => router.push('/(rider)')}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักไรเดอร์"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              loadActiveJob();
            }}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังตรวจสอบงานจัดส่งปัจจุบัน...</Text>
        </View>
      ) : !activeOrder ? (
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
      ) : (
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadActiveJob();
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

          {/* Status Tracker Banner */}
          <View style={styles.statusBanner}>
            <Text style={styles.statusBannerSub}>สถานะปัจจุบัน:</Text>
            <Text style={styles.statusBannerTitle}>{getStatusText(activeOrder.status)}</Text>
            <Text style={styles.statusOrderNo}>#{activeOrder.order_no || activeOrder.id}</Text>
          </View>

          {/* Guaranteed Compensation Box */}
          <View style={styles.payoutCard}>
            <View>
              <Text style={styles.payoutCardLabel}>ค่ารอบที่ได้รับเมื่อส่งสำเร็จ (100%):</Text>
              <Text style={styles.payoutCardSub}>ไม่มีการหักค่าบริการแพลตฟอร์ม</Text>
            </View>
            <Text style={styles.payoutCardValue}>฿{activeOrder.rider_payout || 25}</Text>
          </View>

          {/* Shop Information Card */}
          <View style={styles.pointCard}>
            <View style={styles.pointHeader}>
              <View style={styles.pointBadgeGreen}>
                <Text style={styles.pointBadgeText}>จุดรับ 1</Text>
              </View>
              <Text style={styles.pointTitle}>
                {activeOrder.merchant_profiles?.shop_name || 'ร้านอาหาร'}
              </Text>
            </View>

            <Text style={styles.pointAddress}>
              📍 {activeOrder.merchant_profiles?.address_text || 'ซอยอารีย์ 2 พญาไท กทม.'}
            </Text>

            <View style={styles.actionBtnRow}>
              <TouchableOpacity
                style={styles.callBtn}
                onPress={() =>
                  makePhoneCall(activeOrder.merchant_profiles?.phone || '0898765432')
                }
              >
                <Text style={styles.callBtnText}>📞 โทรหาร้านค้า</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.navBtn}
                onPress={() =>
                  openNavigation(
                    activeOrder.merchant_profiles?.address_text ||
                      activeOrder.merchant_profiles?.shop_name ||
                      'อารีย์'
                  )
                }
              >
                <Text style={styles.navBtnText}>🧭 นำทางไปร้าน</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Customer Drop Information Card */}
          <View style={styles.pointCard}>
            <View style={styles.pointHeader}>
              <View style={styles.pointBadgeRed}>
                <Text style={styles.pointBadgeText}>จุดส่ง 2</Text>
              </View>
              <Text style={styles.pointTitle}>
                {activeOrder.customer_name || 'ลูกค้า Dumri'}
              </Text>
            </View>

            <Text style={styles.pointAddress}>
              📍 {activeOrder.drop_address || 'คอนโด ลิฟวิง อารีย์ ซอย 1, พญาไท, กทม.'}
            </Text>
            {activeOrder.drop_detail && (
              <Text style={styles.pointDetail}>รายละเอียด: {activeOrder.drop_detail}</Text>
            )}

            <View style={styles.actionBtnRow}>
              <TouchableOpacity
                style={styles.callBtn}
                onPress={() => makePhoneCall(activeOrder.contact_phone || '0812345678')}
              >
                <Text style={styles.callBtnText}>📞 โทรหาลูกค้า</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.navBtn}
                onPress={() => openNavigation(activeOrder.drop_address || 'อารีย์')}
              >
                <Text style={styles.navBtnText}>🧭 นำทางไปส่งลูกค้า</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Food Items Checklist */}
          <View style={styles.itemsCard}>
            <Text style={styles.itemsTitle}>
              รายการอาหารที่ต้องรับ ({activeOrder.order_items?.length || 0} อย่าง)
            </Text>
            {(activeOrder.order_items || []).map((it: any) => (
              <View key={it.id} style={styles.itemRow}>
                <Text style={styles.itemDot}>✓</Text>
                <Text style={styles.itemName}>
                  {it.item_name} x {it.quantity}
                </Text>
              </View>
            ))}
          </View>

          {/* Step Progression Buttons */}
          <View style={styles.stepBtnContainer}>
            {activeOrder.status === 'rider_assigned' && (
              <TouchableOpacity
                style={[styles.mainStepBtn, { backgroundColor: '#FACC15' }]}
                onPress={() => handleUpdateStatus('picked_up')}
                disabled={updating}
              >
                {updating ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.mainStepText}>
                    📦 รับอาหารแล้ว (กำลังออกเดินทางไปส่ง)
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {(activeOrder.status === 'picked_up' || activeOrder.status === 'delivering') && (
              <TouchableOpacity
                style={[styles.mainStepBtn, { backgroundColor: '#22C55E' }]}
                onPress={() => handleUpdateStatus('delivered')}
                disabled={updating}
              >
                {updating ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.mainStepText}>
                    ✨ ส่งอาหารถึงลูกค้าเรียบร้อยแล้ว (รับ ฿{activeOrder.rider_payout || 25})
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      )}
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
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 10,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 30,
  },
  emptyIcon: {
    fontSize: 54,
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#71717A',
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
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  statusBanner: {
    backgroundColor: '#1C1917',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
    marginBottom: 14,
  },
  statusBannerSub: {
    fontSize: 13,
    color: '#A1A1AA',
    fontWeight: '700',
  },
  statusBannerTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FACC15',
    marginVertical: 4,
  },
  statusOrderNo: {
    fontSize: 14,
    color: '#D4D4D8',
    fontWeight: '600',
  },
  payoutCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0F3019',
    borderWidth: 1,
    borderColor: '#22C55E',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  payoutCardLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#86EFAC',
  },
  payoutCardSub: {
    fontSize: 13,
    color: '#BBF7D0',
    fontWeight: '600',
  },
  payoutCardValue: {
    fontSize: 28,
    fontWeight: '900',
    color: '#4ADE80',
  },
  pointCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  pointHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  pointBadgeGreen: {
    backgroundColor: '#15803D',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    marginRight: 8,
  },
  pointBadgeRed: {
    backgroundColor: '#B91C1C',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    marginRight: 8,
  },
  pointBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  pointTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  pointAddress: {
    fontSize: 15,
    color: '#D4D4D8',
    marginBottom: 4,
    lineHeight: 20,
    fontWeight: '500',
  },
  pointDetail: {
    fontSize: 13,
    color: '#FACC15',
    marginBottom: 10,
    fontWeight: '600',
  },
  actionBtnRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  callBtn: {
    flex: 1,
    height: 40,
    backgroundColor: '#1F1F24',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2E2E34',
  },
  callBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  navBtn: {
    flex: 1,
    height: 40,
    backgroundColor: '#1E293B',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  navBtnText: {
    color: '#38BDF8',
    fontSize: 13,
    fontWeight: '700',
  },
  itemsCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
    marginBottom: 20,
  },
  itemsTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#A1A1AA',
    marginBottom: 8,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
  },
  itemDot: {
    color: '#22C55E',
    fontWeight: '900',
    marginRight: 8,
  },
  itemName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  stepBtnContainer: {
    marginBottom: 20,
  },
  mainStepBtn: {
    height: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainStepText: {
    color: '#000000',
    fontSize: 15,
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
    fontSize: 13,
    fontWeight: '700',
  },
  testRoleButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  rolePill: {
    backgroundColor: '#27272A',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  rolePillText: {
    color: '#E4E4E7',
    fontSize: 13,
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
