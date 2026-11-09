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
  RefreshControl,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { supabase } from '../../src/lib/supabase';
import type { OrderStatus } from '../../src/types/database.types';

export default function MerchantOrdersScreen() {
  const { profile } = useAuth();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'pending' | 'in_progress' | 'history'>('pending');

  // Reject order modal
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [processingId, setProcessingId] = useState<number | null>(null);

  useEffect(() => {
    loadOrders();
  }, [profile]);

  useOrderRealtime({
    merchantId: profile?.id,
    onUpdate: () => loadOrders(),
    onInsert: () => loadOrders(),
  });

  const loadOrders = async () => {
    try {
      if (!profile?.id) return;
      const { data, error } = await supabase
        .from('orders')
        .select(`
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
        `)
        .eq('merchant_id', profile.id)
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('Merchant orders error:', error.message);
      } else {
        setOrders(data || []);
      }
    } catch (err: any) {
      console.warn('Error loading merchant orders:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleUpdateStatus = async (
    orderId: number,
    newStatus: OrderStatus,
    reason?: string
  ) => {
    try {
      setProcessingId(orderId);
      const { error } = await supabase.rpc('fn_merchant_set_order_status', {
        p_order_id: orderId,
        p_new: newStatus,
        p_reason: reason || null,
      });

      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
      } else {
        await loadOrders();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const confirmReject = async () => {
    const trimmed = rejectReason.trim();
    if (trimmed.length < 3 || trimmed.length > 500) {
      Alert.alert('เหตุผลสั้นเกินไป', 'กรุณาระบุเหตุผลการปฏิเสธอย่างน้อย 3 ตัวอักษร');
      return;
    }
    if (!selectedOrderId) return;

    await handleUpdateStatus(selectedOrderId, 'merchant_rejected', trimmed);
    setShowRejectModal(false);
    setSelectedOrderId(null);
    setRejectReason('');
  };

  const filteredOrders = orders.filter((o) => {
    if (activeTab === 'pending') {
      return o.status === 'placed';
    }
    if (activeTab === 'in_progress') {
      return ['merchant_accepted', 'preparing', 'ready_for_pickup', 'rider_assigned', 'delivering'].includes(
        o.status
      );
    }
    if (activeTab === 'history') {
      return ['delivered', 'cancelled', 'merchant_rejected'].includes(o.status);
    }
    return true;
  });

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>จัดการออเดอร์ร้านค้า</Text>
        <TouchableOpacity onPress={loadOrders} style={styles.refreshBtn}>
          <Text style={{ fontSize: 18 }}>🔄</Text>
        </TouchableOpacity>
      </View>

      {/* Filter Tabs */}
      <View style={styles.tabsRow}>
        {[
          { key: 'pending', label: 'รอรับออเดอร์' },
          { key: 'in_progress', label: 'กำลังเตรียม/ส่ง' },
          { key: 'history', label: 'ประวัติสำเร็จ/ยกเลิก' },
        ].map((tab) => (
          <TouchableOpacity
            key={tab.key}
            style={[styles.tabBtn, activeTab === tab.key && styles.tabBtnActive]}
            onPress={() => setActiveTab(tab.key as any)}
          >
            <Text
              style={[
                styles.tabBtnText,
                activeTab === tab.key && styles.tabBtnTextActive,
              ]}
            >
              {tab.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดรายการคำสั่งซื้อ...</Text>
        </View>
      ) : filteredOrders.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={{ fontSize: 48, marginBottom: 12 }}>🔔</Text>
          <Text style={styles.emptyTitle}>ไม่มีออเดอร์ในหมวดหมู่นี้</Text>
          <Text style={styles.emptySubtitle}>
            เมื่อมีลูกค้าสั่งอาหาร ระบบจะแจ้งเตือนให้ร้านทราบทันที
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
                loadOrders();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {filteredOrders.map((ord) => {
            const isProcessing = processingId === ord.id;

            return (
              <View key={ord.id} style={styles.orderCard}>
                <View style={styles.cardHeaderRow}>
                  <View>
                    <Text style={styles.orderNo}>
                      {ord.order_no ? `#${ord.order_no}` : `#${ord.id}`}
                    </Text>
                    <Text style={styles.orderTime}>
                      {new Date(ord.placed_at || ord.created_at).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </Text>
                  </View>
                  <View style={styles.badgeBox}>
                    <Text style={styles.badgeText}>{ord.status}</Text>
                  </View>
                </View>

                {/* Items */}
                <View style={styles.itemsBox}>
                  {ord.order_items?.map((it: any) => (
                    <View key={it.id} style={styles.itemRow}>
                      <Text style={styles.itemName}>
                        {it.quantity}x {it.item_name}
                      </Text>
                      {it.order_item_options?.length > 0 && (
                        <Text style={styles.itemOptions}>
                          +{' '}
                          {it.order_item_options
                            .map((o: any) => o.option_name)
                            .join(', ')}
                        </Text>
                      )}
                      {it.note && <Text style={styles.itemNote}>"{it.note}"</Text>}
                    </View>
                  ))}
                </View>

                {/* Drop Info */}
                <View style={styles.dropBox}>
                  <Text style={styles.dropText}>📍 ส่ง: {ord.drop_address}</Text>
                  {ord.note && (
                    <Text style={styles.orderNote}>หมายเหตุจากลูกค้า: "{ord.note}"</Text>
                  )}
                </View>

                {/* Action Buttons based on status */}
                {ord.status === 'placed' && (
                  <View style={styles.actionsRow}>
                    <TouchableOpacity
                      style={styles.rejectBtn}
                      disabled={isProcessing}
                      onPress={() => {
                        setSelectedOrderId(ord.id);
                        setShowRejectModal(true);
                      }}
                    >
                      <Text style={styles.rejectBtnText}>ปฏิเสธ</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.acceptBtn}
                      disabled={isProcessing}
                      onPress={() => handleUpdateStatus(ord.id, 'merchant_accepted')}
                    >
                      {isProcessing ? (
                        <ActivityIndicator color="#000000" />
                      ) : (
                        <Text style={styles.acceptBtnText}>✓ รับออเดอร์</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                )}

                {ord.status === 'merchant_accepted' && (
                  <TouchableOpacity
                    style={styles.actionBtnFull}
                    disabled={isProcessing}
                    onPress={() => handleUpdateStatus(ord.id, 'preparing')}
                  >
                    {isProcessing ? (
                      <ActivityIndicator color="#000000" />
                    ) : (
                      <Text style={styles.actionBtnFullText}>🍳 เริ่มปรุงอาหาร</Text>
                    )}
                  </TouchableOpacity>
                )}

                {ord.status === 'preparing' && (
                  <TouchableOpacity
                    style={styles.actionBtnFull}
                    disabled={isProcessing}
                    onPress={() => handleUpdateStatus(ord.id, 'ready_for_pickup')}
                  >
                    {isProcessing ? (
                      <ActivityIndicator color="#000000" />
                    ) : (
                      <Text style={styles.actionBtnFullText}>
                        📦 ปรุงเสร็จแล้ว (พร้อมให้ไรเดอร์รับ)
                      </Text>
                    )}
                  </TouchableOpacity>
                )}

                {ord.status === 'ready_for_pickup' && (
                  <View style={styles.infoWaitingBox}>
                    <Text style={styles.infoWaitingText}>
                      ⏳ กำลังรอไรเดอร์รับงานและมารับอาหารที่ร้าน
                    </Text>
                  </View>
                )}
              </View>
            );
          })}
        </ScrollView>
      )}

      {/* Reject Modal */}
      <Modal
        visible={showRejectModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowRejectModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>ระบุเหตุผลการปฏิเสธ</Text>
            <Text style={styles.modalSub}>
              โปรดระบุเหตุผลอย่างน้อย 3 ถึง 500 ตัวอักษร
            </Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น วัตถุดิบหมด, ร้านปิดก่อนเวลา..."
              placeholderTextColor="#71717A"
              value={rejectReason}
              onChangeText={setRejectReason}
              multiline
              numberOfLines={3}
              maxLength={500}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowRejectModal(false)}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmRejectBtn} onPress={confirmReject}>
                <Text style={styles.confirmRejectBtnText}>ยืนยันปฏิเสธ</Text>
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
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
  },
  tabBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#141416',
    borderWidth: 1,
    borderColor: '#242428',
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
  },
  tabBtnTextActive: {
    color: '#000000',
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
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
  },
  orderCard: {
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
    marginBottom: 12,
  },
  orderNo: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  orderTime: {
    color: '#71717A',
    fontSize: 12,
  },
  badgeBox: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  itemsBox: {
    borderTopWidth: 1,
    borderTopColor: '#1A1A1E',
    paddingTop: 10,
    marginBottom: 10,
  },
  itemRow: {
    marginBottom: 6,
  },
  itemName: {
    color: '#F4F4F5',
    fontSize: 14,
    fontWeight: '700',
  },
  itemOptions: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  itemNote: {
    color: '#EAB308',
    fontSize: 11,
    fontStyle: 'italic',
  },
  dropBox: {
    backgroundColor: '#18181B',
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
  },
  dropText: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  orderNote: {
    color: '#FACC15',
    fontSize: 11,
    marginTop: 4,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  rejectBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#261212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    alignItems: 'center',
  },
  rejectBtnText: {
    color: '#F87171',
    fontSize: 13,
    fontWeight: '800',
  },
  acceptBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    alignItems: 'center',
  },
  acceptBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  actionBtnFull: {
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    alignItems: 'center',
  },
  actionBtnFullText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  infoWaitingBox: {
    padding: 10,
    backgroundColor: '#1E1B10',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#854D0E',
    alignItems: 'center',
  },
  infoWaitingText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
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
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  modalSub: {
    color: '#71717A',
    fontSize: 12,
    marginBottom: 12,
  },
  modalInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 10,
    color: '#FFFFFF',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#27272A',
    textAlignVertical: 'top',
    height: 80,
    marginBottom: 16,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  cancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#27272A',
  },
  cancelBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  confirmRejectBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#EF4444',
  },
  confirmRejectBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
