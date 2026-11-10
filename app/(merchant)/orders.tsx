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
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import type { OrderStatus, AppRole } from '../../src/types/database.types';

export default function MerchantOrdersScreen() {
  const router = useRouter();
  const { profile, signOut, loginAsDemo } = useAuth();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'pending' | 'in_progress' | 'history'>('pending');

  // Incoming order alert popup
  const [incomingOrder, setIncomingOrder] = useState<any | null>(null);

  // Reject order modal
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [processingId, setProcessingId] = useState<number | null>(null);

  useEffect(() => {
    loadOrders();
  }, [profile]);

  // Realtime hook listening to both Supabase and DemoStore events
  useOrderRealtime({
    merchantId: profile?.id || 2,
    onInsert: (newOrder) => {
      setIncomingOrder(newOrder);
      setActiveTab('pending');
      loadOrders();
    },
    onUpdate: (updatedOrder) => {
      if (updatedOrder && updatedOrder.status === 'placed') {
        setIncomingOrder(updatedOrder);
        setActiveTab('pending');
      }
      loadOrders();
    },
  });

  const loadOrders = async () => {
    try {
      const merchantId = profile?.id || 2;
      let fetched: any[] = [];

      try {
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
          .eq('merchant_id', merchantId)
          .order('created_at', { ascending: false });

        if (!error && data && data.length > 0) {
          fetched = data;
        }
      } catch (e) {
        console.warn('Supabase merchant orders query fallback:', e);
      }

      // Merge with DemoStore
      const demoOrders = await DemoStore.getOrders();
      const mapped = demoOrders
        .filter(
          (o) =>
            o.merchant_id === merchantId ||
            (merchantId === 2 && (o.merchant_id === 1 || o.merchant_id === 2))
        )
        .map((o) => ({
          id: o.id,
          order_no: o.order_no,
          status: o.status,
          customer_name: o.customer_name,
          contact_phone: o.customer_phone,
          drop_address: o.delivery_address,
          drop_detail: o.delivery_detail,
          subtotal: o.subtotal,
          gp_amount: o.gp_amount,
          merchant_payout: o.merchant_payout,
          total_amount: o.total_amount,
          created_at: o.placed_at,
          order_items: o.items.map((it, idx) => ({
            id: idx + 1,
            item_name: it.name,
            quantity: it.quantity,
            line_total: it.price * it.quantity,
            note: it.note,
            order_item_options: (it.options || []).map((opt) => ({
              option_name: opt,
              extra_price: 0,
            })),
          })),
        }));

      if (fetched.length === 0) {
        fetched = mapped;
      } else {
        const existingIds = new Set(fetched.map((f) => f.id));
        mapped.forEach((m) => {
          if (!existingIds.has(m.id)) fetched.push(m);
        });
      }

      setOrders(fetched);
    } catch (err: any) {
      console.warn('Error loading merchant orders:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleRoleSwitch = async (role: AppRole) => {
    await loginAsDemo(role);
    switch (role) {
      case 'customer':
        router.replace('/(customer)');
        break;
      case 'rider':
        router.replace('/(rider)');
        break;
      case 'merchant':
        router.replace('/(merchant)');
        break;
    }
  };

  const handleUpdateStatus = async (
    orderId: number,
    newStatus: OrderStatus,
    reason?: string
  ) => {
    try {
      setProcessingId(orderId);
      try {
        await supabase.rpc('fn_merchant_set_order_status', {
          p_order_id: orderId,
          p_new: newStatus,
          p_reason: reason || null,
        });
      } catch (e) {
        console.warn('Supabase status RPC fallback:', e);
      }

      // Update in DemoStore
      await DemoStore.updateOrderStatus(orderId, newStatus);
      await loadOrders();

      const statusLabels: Record<string, string> = {
        merchant_accepted: 'รับออเดอร์เรียบร้อยแล้ว',
        preparing: 'เริ่มปรุงอาหารแล้ว',
        ready_for_pickup: '📦 อาหารปรุงเสร็จแล้ว!\nระบบได้ส่งต่อใบงานให้ไรเดอร์ในพื้นที่ทันที',
        merchant_rejected: 'ปฏิเสธออเดอร์เรียบร้อยแล้ว',
      };
      Alert.alert('สำเร็จ', statusLabels[newStatus] || 'อัปเดตสถานะเรียบร้อยแล้ว');
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const openRejectModal = (orderId: number) => {
    setSelectedOrderId(orderId);
    setRejectReason('');
    setShowRejectModal(true);
  };

  const confirmReject = async () => {
    if (!selectedOrderId) return;
    if (!rejectReason.trim()) {
      Alert.alert('กรุณาระบุเหตุผล', 'โปรดระบุเหตุผลในการปฏิเสธออเดอร์');
      return;
    }
    setShowRejectModal(false);
    await handleUpdateStatus(selectedOrderId, 'merchant_rejected', rejectReason.trim());
  };

  // Filter orders by tab
  const pendingOrders = orders.filter((o) => o.status === 'placed');
  const inProgressOrders = orders.filter((o) =>
    ['merchant_accepted', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'delivering'].includes(
      o.status
    )
  );
  const historyOrders = orders.filter((o) =>
    ['delivered', 'cancelled', 'merchant_rejected'].includes(o.status)
  );

  const currentList =
    activeTab === 'pending'
      ? pendingOrders
      : activeTab === 'in_progress'
      ? inProgressOrders
      : historyOrders;

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <View>
            <Text style={styles.brandTitle}>รายการออเดอร์ร้านค้า</Text>
            <Text style={styles.shopSub}>
              {profile?.full_name || 'ร้าน เส้น • สาย • ดึก'}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              loadOrders();
            }}
          >
            <Text style={{ fontSize: 18 }}>🔄</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.refreshBtn} onPress={signOut}>
            <Text style={{ fontSize: 18 }}>🚪</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Role Testing Quick Bar */}
      <View style={styles.testRoleBar}>
        <Text style={styles.testRoleLabel}>⚡ สลับบทบาททดสอบโฟลว์:</Text>
        <View style={styles.testRoleButtons}>
          <TouchableOpacity
            style={styles.rolePill}
            onPress={() => handleRoleSwitch('customer')}
          >
            <Text style={styles.rolePillText}>🍽️ หน้าลูกค้า</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.rolePill, { backgroundColor: '#FACC15' }]}
            onPress={() => handleRoleSwitch('rider')}
          >
            <Text style={[styles.rolePillText, { color: '#000000', fontWeight: '900' }]}>
              🛵 หน้าไรเดอร์ (รับงาน)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.rolePill, { backgroundColor: '#27272A' }]}
            onPress={async () => {
              await DemoStore.clearAllData();
              loadOrders();
              Alert.alert('สำเร็จ', 'ล้างข้อมูลเป็น 0 เรียบร้อยแล้ว');
            }}
          >
            <Text style={styles.rolePillText}>🗑️ ล้างเป็น 0</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.rolePill, { backgroundColor: '#FACC15' }]}
            onPress={async () => {
              await DemoStore.runFullSimulation();
              loadOrders();
              Alert.alert('สำเร็จ', 'จำลองโฟลว์ครบวงจรเรียบร้อยแล้ว: ลูกค้าสั่ง -> ร้านรับ -> ไรเดอร์ส่ง -> ลูกค้ารีวิว');
            }}
          >
            <Text style={[styles.rolePillText, { color: '#000000', fontWeight: '900' }]}>
              🚀 จำลองโฟลว์สด
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Filter Tabs */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'pending' && styles.tabBtnActive]}
          onPress={() => setActiveTab('pending')}
        >
          <Text style={[styles.tabText, activeTab === 'pending' && styles.tabTextActive]}>
            🔔 รอยืนยัน ({pendingOrders.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'in_progress' && styles.tabBtnActive]}
          onPress={() => setActiveTab('in_progress')}
        >
          <Text style={[styles.tabText, activeTab === 'in_progress' && styles.tabTextActive]}>
            🍳 กำลังปรุง/ส่ง ({inProgressOrders.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'history' && styles.tabBtnActive]}
          onPress={() => setActiveTab('history')}
        >
          <Text style={[styles.tabText, activeTab === 'history' && styles.tabTextActive]}>
            📋 ประวัติ ({historyOrders.length})
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดรายการคำสั่งซื้อ...</Text>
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
          {currentList.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyIcon}>
                {activeTab === 'pending' ? '🔔' : activeTab === 'in_progress' ? '🍳' : '📜'}
              </Text>
              <Text style={styles.emptyTitle}>ไม่มีรายการออเดอร์ในหมวดหมู่นี้</Text>
              <Text style={styles.emptySubtitle}>
                {activeTab === 'pending'
                  ? 'เมื่อมีลูกค้าสั่งอาหารเข้ามา รายการจะแสดงขึ้นที่นี่ทันทีพร้อมเสียงเตือน'
                  : 'รายการออเดอร์จะย้ายมาที่นี่เมื่อเริ่มปรุงอาหาร'}
              </Text>
            </View>
          ) : (
            currentList.map((order) => {
              const isProcessing = processingId === order.id;

              return (
                <View key={order.id} style={styles.orderCard}>
                  {/* Order Top Bar */}
                  <View style={styles.orderHeader}>
                    <View>
                      <Text style={styles.orderIdText}>#{order.order_no || order.id}</Text>
                      <Text style={styles.timeText}>
                        {new Date(order.created_at).toLocaleTimeString('th-TH', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        น.
                      </Text>
                    </View>
                    <View style={styles.statusBadge}>
                      <Text style={styles.statusBadgeText}>
                        {order.status === 'placed'
                          ? '🔔 ออเดอร์ใหม่'
                          : order.status === 'merchant_accepted'
                          ? '✅ รับแล้ว'
                          : order.status === 'preparing'
                          ? '🍳 กำลังปรุง'
                          : order.status === 'ready_for_pickup'
                          ? '📦 รอไรเดอร์มารับ'
                          : order.status === 'delivering'
                          ? '🛵 ไรเดอร์กำลังส่ง'
                          : order.status === 'delivered'
                          ? '✨ สำเร็จแล้ว'
                          : order.status}
                      </Text>
                    </View>
                  </View>

                  {/* Customer Info */}
                  <View style={styles.customerBox}>
                    <Text style={styles.customerName}>
                      👤 ลูกค้า: {order.customer_name || 'ลูกค้า Dumri'}
                    </Text>
                    {order.contact_phone && (
                      <Text style={styles.customerPhone}>📞 {order.contact_phone}</Text>
                    )}
                    {order.drop_address && (
                      <Text style={styles.customerAddress} numberOfLines={1}>
                        📍 ส่งที่: {order.drop_address}
                      </Text>
                    )}
                  </View>

                  {/* Items List */}
                  <View style={styles.itemsBox}>
                    <Text style={styles.itemsHeader}>รายการอาหารที่สั่ง:</Text>
                    {(order.order_items || []).map((it: any) => (
                      <View key={it.id} style={styles.itemRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.itemName}>
                            {it.item_name} x {it.quantity}
                          </Text>
                          {it.order_item_options && it.order_item_options.length > 0 && (
                            <Text style={styles.itemOptions}>
                              {it.order_item_options.map((o: any) => `+ ${o.option_name}`).join(', ')}
                            </Text>
                          )}
                          {it.note && <Text style={styles.itemNote}>"{it.note}"</Text>}
                        </View>
                        <Text style={styles.itemPrice}>฿{it.line_total}</Text>
                      </View>
                    ))}
                  </View>

                  {/* Financial Breakdown */}
                  <View style={styles.financialRow}>
                    <View>
                      <Text style={styles.financialLabel}>ยอดขายค่าอาหาร: ฿{order.subtotal}</Text>
                      <Text style={[styles.financialLabel, { color: '#F87171' }]}>
                        หัก GP 7%: -฿{order.gp_amount || Number(((order.subtotal * 7) / 100).toFixed(2))}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.netLabel}>ร้านรับสุทธิ</Text>
                      <Text style={styles.netAmount}>
                        ฿{order.merchant_payout || Number(((order.subtotal * 93) / 100).toFixed(2))}
                      </Text>
                    </View>
                  </View>

                  {/* Action Buttons */}
                  <View style={styles.actionRow}>
                    {order.status === 'placed' && (
                      <>
                        <TouchableOpacity
                          style={[styles.btnAction, styles.btnReject]}
                          onPress={() => openRejectModal(order.id)}
                          disabled={isProcessing}
                        >
                          <Text style={styles.btnRejectText}>ปฏิเสธ</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.btnAction, styles.btnAccept]}
                          onPress={() => handleUpdateStatus(order.id, 'preparing')}
                          disabled={isProcessing}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" size="small" />
                          ) : (
                            <Text style={styles.btnAcceptText}>รับออเดอร์ & เริ่มปรุง</Text>
                          )}
                        </TouchableOpacity>
                      </>
                    )}

                    {order.status === 'preparing' && (
                      <TouchableOpacity
                        style={[styles.btnAction, styles.btnReady]}
                        onPress={() => handleUpdateStatus(order.id, 'ready_for_pickup')}
                        disabled={isProcessing}
                      >
                        {isProcessing ? (
                          <ActivityIndicator color="#000000" size="small" />
                        ) : (
                          <Text style={styles.btnReadyText}>📦 ปรุงเสร็จแล้ว (พร้อมส่ง)</Text>
                        )}
                      </TouchableOpacity>
                    )}

                    {order.status === 'ready_for_pickup' && (
                      <View style={styles.waitingRiderBox}>
                        <ActivityIndicator color="#FACC15" size="small" style={{ marginRight: 8 }} />
                        <Text style={styles.waitingRiderText}>
                          กำลังรอไรเดอร์มารับอาหารที่ร้าน...
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      {/* Reject Modal */}
      <Modal visible={showRejectModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>ระบุเหตุผลในการปฏิเสธออเดอร์</Text>
            <Text style={styles.modalSub}>
              กรุณาระบุเหตุผล เช่น วัตถุดิบหมด หรือร้านมีคิวหนาแน่น
            </Text>

            <TextInput
              style={styles.modalInput}
              placeholder="เช่น วัตถุดิบหมดชั่วคราว..."
              placeholderTextColor="#71717A"
              value={rejectReason}
              onChangeText={setRejectReason}
              multiline
              numberOfLines={3}
            />

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowRejectModal(false)}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.modalConfirmBtn} onPress={confirmReject}>
                <Text style={styles.modalConfirmText}>ยืนยันปฏิเสธ</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Incoming Order Alert Modal (เด้งเตือนออเดอร์ใหม่) */}
      <Modal visible={!!incomingOrder} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.incomingCard}>
            <View style={styles.incomingBadge}>
              <Text style={styles.incomingBadgeText}>🔔 มีออเดอร์ใหม่เข้ามาแล้ว!</Text>
            </View>

            <Text style={styles.incomingOrderNo}>
              บิล #{incomingOrder?.order_no || incomingOrder?.id}
            </Text>
            <Text style={styles.incomingCustomer}>
              ลูกค้า: {incomingOrder?.customer_name || 'ลูกค้า Dum-Ri'}
            </Text>
            <Text style={styles.incomingAddress} numberOfLines={1}>
              📍 จัดส่ง: {incomingOrder?.delivery_address || incomingOrder?.drop_address || 'ที่อยู่จัดส่ง'}
            </Text>

            <View style={styles.incomingItemsList}>
              <Text style={styles.incomingItemsHeader}>รายการอาหารที่สั่ง:</Text>
              {(incomingOrder?.items || incomingOrder?.order_items || []).map((it: any, idx: number) => (
                <Text key={idx} style={styles.incomingItemText}>
                  • {it.name || it.item_name} x {it.quantity}
                </Text>
              ))}
            </View>

            <View style={styles.incomingPriceRow}>
              <Text style={styles.incomingPriceLabel}>ยอดร้านค้ารับสุทธิ (หัก GP 7%):</Text>
              <Text style={styles.incomingPriceVal}>
                ฿{incomingOrder?.merchant_payout || Number(((Number(incomingOrder?.subtotal || 0) * 93) / 100).toFixed(2))}
              </Text>
            </View>

            <View style={styles.incomingActions}>
              <TouchableOpacity
                style={styles.incomingDismissBtn}
                onPress={() => setIncomingOrder(null)}
              >
                <Text style={styles.incomingDismissText}>ดูในรายการ</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.incomingAcceptBtn}
                onPress={async () => {
                  const targetId = incomingOrder.id;
                  setIncomingOrder(null);
                  await handleUpdateStatus(targetId, 'preparing');
                }}
              >
                <Text style={styles.incomingAcceptText}>✅ รับออเดอร์ & เริ่มปรุง</Text>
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
    fontSize: 16,
    fontWeight: '900',
  },
  shopSub: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    padding: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  tabTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 12,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  emptyContainer: {
    padding: 40,
    alignItems: 'center',
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#71717A',
    textAlign: 'center',
    lineHeight: 18,
  },
  orderCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#242428',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  orderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  orderIdText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#FACC15',
  },
  timeText: {
    fontSize: 11,
    color: '#71717A',
    marginTop: 2,
  },
  statusBadge: {
    backgroundColor: '#1C1917',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#78350F',
  },
  statusBadgeText: {
    color: '#FBBF24',
    fontSize: 11,
    fontWeight: '800',
  },
  customerBox: {
    backgroundColor: '#18181B',
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
    gap: 3,
  },
  customerName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  customerPhone: {
    fontSize: 12,
    color: '#A1A1AA',
  },
  customerAddress: {
    fontSize: 12,
    color: '#71717A',
  },
  itemsBox: {
    marginBottom: 12,
  },
  itemsHeader: {
    fontSize: 12,
    fontWeight: '800',
    color: '#A1A1AA',
    marginBottom: 6,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 4,
  },
  itemName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  itemOptions: {
    fontSize: 11,
    color: '#FACC15',
  },
  itemNote: {
    fontSize: 11,
    color: '#FB923C',
    fontStyle: 'italic',
  },
  itemPrice: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  financialRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#19191D',
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
  },
  financialLabel: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  netLabel: {
    fontSize: 10,
    color: '#9CA3AF',
    textTransform: 'uppercase',
  },
  netAmount: {
    fontSize: 17,
    fontWeight: '900',
    color: '#4ADE80',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  btnAction: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnReject: {
    backgroundColor: '#271212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    flex: 0.4,
  },
  btnRejectText: {
    color: '#F87171',
    fontWeight: '800',
    fontSize: 13,
  },
  btnAccept: {
    backgroundColor: '#FACC15',
    flex: 0.6,
  },
  btnAcceptText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
  },
  btnReady: {
    backgroundColor: '#22C55E',
  },
  btnReadyText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 14,
  },
  waitingRiderBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1C1917',
    padding: 12,
    borderRadius: 10,
    width: '100%',
  },
  waitingRiderText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#2A2A2E',
    borderRadius: 18,
    padding: 20,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  modalSub: {
    fontSize: 12,
    color: '#71717A',
    marginBottom: 14,
  },
  modalInput: {
    backgroundColor: '#1A1A1D',
    borderWidth: 1,
    borderColor: '#2E2E34',
    borderRadius: 12,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 14,
    textAlignVertical: 'top',
    height: 80,
    marginBottom: 16,
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    color: '#A1A1AA',
    fontWeight: '700',
    fontSize: 14,
  },
  modalConfirmBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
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
  incomingCard: {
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
  incomingBadge: {
    backgroundColor: '#FACC15',
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginBottom: 10,
  },
  incomingBadgeText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
  },
  incomingOrderNo: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 4,
  },
  incomingCustomer: {
    color: '#E4E4E7',
    fontSize: 13,
    marginBottom: 2,
  },
  incomingAddress: {
    color: '#71717A',
    fontSize: 12,
    marginBottom: 12,
  },
  incomingItemsList: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  incomingItemsHeader: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  incomingItemText: {
    color: '#FFFFFF',
    fontSize: 13,
    lineHeight: 18,
  },
  incomingPriceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 16,
  },
  incomingPriceLabel: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  incomingPriceVal: {
    color: '#4ADE80',
    fontSize: 20,
    fontWeight: '900',
  },
  incomingActions: {
    flexDirection: 'row',
    gap: 10,
  },
  incomingDismissBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    height: 46,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  incomingDismissText: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '700',
  },
  incomingAcceptBtn: {
    flex: 1.8,
    backgroundColor: '#FACC15',
    height: 46,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  incomingAcceptText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
});
