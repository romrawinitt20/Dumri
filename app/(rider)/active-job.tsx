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
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import type { OrderStatus } from '../../src/types/database.types';

export default function RiderActiveJobScreen() {
  const { profile } = useAuth();
  const [activeOrder, setActiveOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    loadActiveJob();
  }, [profile]);

  const loadActiveJob = async () => {
    try {
      if (!profile?.id) return;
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
        .eq('rider_id', profile.id)
        .in('status', ['rider_assigned', 'picked_up', 'delivering'])
        .single();

      if (error && error.code !== 'PGRST116') {
        console.warn('Active job query error:', error.message);
      }
      setActiveOrder(data || null);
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
      const { error } = await supabase.rpc('fn_rider_set_status', {
        p_order_id: activeOrder.id,
        p_new: newStatus,
      });

      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
      } else {
        Alert.alert('สำเร็จ', 'อัปเดตสถานะการจัดส่งเรียบร้อยแล้ว');
        await loadActiveJob();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setUpdating(false);
    }
  };

  const getStatusText = (status: OrderStatus) => {
    switch (status) {
      case 'rider_assigned':
        return 'กำลังเดินทางไปรับอาหารที่ร้าน';
      case 'picked_up':
        return 'รับอาหารจากร้านเรียบร้อยแล้ว';
      case 'delivering':
        return 'กำลังเดินทางไปส่งอาหารให้ลูกค้า';
      default:
        return status;
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>งานจัดส่งปัจจุบัน</Text>
        <TouchableOpacity
          onPress={() => {
            setRefreshing(true);
            loadActiveJob();
          }}
          style={styles.refreshBtn}
        >
          <Text style={{ fontSize: 18 }}>🔄</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังตรวจสอบงานที่ดำเนินการ...</Text>
        </View>
      ) : !activeOrder ? (
        <View style={styles.emptyContainer}>
          <Text style={{ fontSize: 48, marginBottom: 16 }}>🧭</Text>
          <Text style={styles.emptyTitle}>ไม่มีงานจัดส่งที่กำลังดำเนินการ</Text>
          <Text style={styles.emptySubtitle}>
            เมื่อคุณกดรับงานส่งอาหารจากหน้าแรก ข้อมูลร้านค้าและที่อยู่ลูกค้าจะแสดงที่นี่
          </Text>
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
          {/* Status Tracker Banner */}
          <View style={styles.statusBanner}>
            <View style={styles.statusDot} />
            <View style={{ flex: 1 }}>
              <Text style={styles.statusBannerTitle}>
                {getStatusText(activeOrder.status)}
              </Text>
              <Text style={styles.statusBannerOrderNo}>
                {activeOrder.order_no ? `#${activeOrder.order_no}` : `#${activeOrder.id}`}
              </Text>
            </View>
          </View>

          {/* Earnings & Payment Method */}
          <View style={styles.earningsCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.earningsLabel}>ค่าตอบแทนที่จะได้รับ (100% ค่าส่ง)</Text>
              <Text style={styles.earningsAmount}>+{activeOrder.rider_payout} บาท</Text>
            </View>
            <View style={styles.paymentBox}>
              <Text style={styles.paymentMethod}>
                {activeOrder.payment_method === 'cash' ? '💵 เงินสด' : '📱 สแกน/โอน'}
              </Text>
              {activeOrder.payment_method === 'cash' && (
                <Text style={styles.cashCollectNote}>
                  เก็บเงินสด: {activeOrder.total_amount} ฿
                </Text>
              )}
            </View>
          </View>

          {/* Step 1: Restaurant Pickup */}
          <View style={styles.stepCard}>
            <View style={styles.stepHeader}>
              <View style={styles.stepNumberBadge}>
                <Text style={styles.stepNumberText}>1</Text>
              </View>
              <Text style={styles.stepTitle}>จุดรับอาหาร (ร้านค้า)</Text>
            </View>

            <Text style={styles.shopName}>
              {activeOrder.merchant_profiles?.shop_name || 'ร้านอาหาร Dumri'}
            </Text>
            <Text style={styles.shopAddress}>
              {activeOrder.merchant_profiles?.address_text || activeOrder.pickup_address}
            </Text>

            {activeOrder.merchant_profiles?.phone && (
              <TouchableOpacity
                style={styles.callButton}
                onPress={() =>
                  Linking.openURL(`tel:${activeOrder.merchant_profiles.phone}`)
                }
              >
                <Text style={styles.callButtonText}>📞 โทรหาร้านค้า</Text>
              </TouchableOpacity>
            )}

            {/* If still waiting to pick up */}
            {activeOrder.status === 'rider_assigned' && (
              <TouchableOpacity
                style={styles.actionButton}
                disabled={updating}
                onPress={() => handleUpdateStatus('picked_up')}
              >
                {updating ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.actionButtonText}>✓ ถึงร้านแล้ว & รับอาหาร</Text>
                )}
              </TouchableOpacity>
            )}
          </View>

          {/* Step 2: Customer Delivery */}
          <View style={styles.stepCard}>
            <View style={styles.stepHeader}>
              <View style={styles.stepNumberBadge}>
                <Text style={styles.stepNumberText}>2</Text>
              </View>
              <Text style={styles.stepTitle}>จุดส่งอาหาร (ลูกค้า)</Text>
            </View>

            <Text style={styles.dropAddress}>{activeOrder.drop_address}</Text>
            {activeOrder.drop_detail && (
              <Text style={styles.dropDetail}>
                รายละเอียด: {activeOrder.drop_detail}
              </Text>
            )}

            {activeOrder.contact_phone && (
              <TouchableOpacity
                style={styles.callButton}
                onPress={() => Linking.openURL(`tel:${activeOrder.contact_phone}`)}
              >
                <Text style={styles.callButtonText}>📞 โทรหาลูกค้า</Text>
              </TouchableOpacity>
            )}

            {/* Status progression actions */}
            {activeOrder.status === 'picked_up' && (
              <TouchableOpacity
                style={styles.actionButton}
                disabled={updating}
                onPress={() => handleUpdateStatus('delivering')}
              >
                {updating ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.actionButtonText}>
                    🚀 เริ่มออกเดินทางไปส่งอาหาร
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {activeOrder.status === 'delivering' && (
              <TouchableOpacity
                style={[styles.actionButton, styles.deliverSuccessBtn]}
                disabled={updating}
                onPress={() => handleUpdateStatus('delivered')}
              >
                {updating ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.actionButtonText}>
                    🎉 จัดส่งสำเร็จแล้ว (ปิดงาน)
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </View>

          {/* Items Summary */}
          <View style={styles.itemsCard}>
            <Text style={styles.itemsTitle}>
              🍱 รายการอาหารที่จัดส่ง ({activeOrder.order_items?.length || 0})
            </Text>
            {activeOrder.order_items?.map((it: any) => (
              <View key={it.id} style={styles.itemRow}>
                <Text style={styles.itemName}>
                  {it.quantity}x {it.item_name}
                </Text>
                {it.note && <Text style={styles.itemNote}>"{it.note}"</Text>}
              </View>
            ))}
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
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  refreshBtn: {
    padding: 6,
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
    padding: 32,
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
    padding: 32,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 8,
  },
  emptySubtitle: {
    color: '#71717A',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E1B10',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#854D0E',
    marginBottom: 14,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#FACC15',
    marginRight: 10,
  },
  statusBannerTitle: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
  },
  statusBannerOrderNo: {
    color: '#D4D4D8',
    fontSize: 12,
  },
  earningsCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 14,
  },
  earningsLabel: {
    color: '#71717A',
    fontSize: 11,
    fontWeight: '700',
  },
  earningsAmount: {
    color: '#FACC15',
    fontSize: 18,
    fontWeight: '900',
  },
  paymentBox: {
    alignItems: 'flex-end',
  },
  paymentMethod: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  cashCollectNote: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '800',
    marginTop: 2,
  },
  stepCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 14,
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  stepNumberBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  stepNumberText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '900',
  },
  stepTitle: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  shopName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  shopAddress: {
    color: '#D4D4D8',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
  },
  dropAddress: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
    marginBottom: 4,
  },
  dropDetail: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 10,
  },
  callButton: {
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 12,
  },
  callButtonText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
  },
  actionButton: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  deliverSuccessBtn: {
    backgroundColor: '#22C55E',
  },
  actionButtonText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  itemsCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  itemsTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 8,
  },
  itemRow: {
    paddingVertical: 4,
  },
  itemName: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
  },
  itemNote: {
    color: '#EAB308',
    fontSize: 11,
    fontStyle: 'italic',
  },
});
