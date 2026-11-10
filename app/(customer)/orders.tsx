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
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { useAuth } from '../../src/context/AuthContext';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import type { OrderStatus } from '../../src/types/database.types';

type OrderListItem = {
  id: number;
  order_no: string | null;
  status: OrderStatus;
  total_amount: number;
  placed_at: string | null;
  created_at: string;
  payment_method: string;
  payment_status: string;
  merchant_profiles?: {
    shop_name: string;
  } | null;
};

export default function CustomerOrdersScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');

  useEffect(() => {
    fetchOrders();
  }, [profile]);

  const fetchOrders = async () => {
    try {
      setLoading(true);
      const customerId = profile?.id || 7;
      let fetched: OrderListItem[] = [];

      try {
        const { data, error } = await supabase
          .from('orders')
          .select(`
            id,
            order_no,
            status,
            total_amount,
            placed_at,
            created_at,
            payment_method,
            payment_status,
            merchant_profiles (
              shop_name
            )
          `)
          .eq('customer_id', customerId)
          .order('created_at', { ascending: false });

        if (!error && data && data.length > 0) {
          fetched = data as any;
        }
      } catch (e) {
        console.warn('Supabase customer orders query fallback:', e);
      }

      // Filter strictly for this customer's own orders
      if (fetched.length === 0) {
        const demoOrders = await DemoStore.getOrders();
        fetched = demoOrders
          .filter((o) => o.customer_id === customerId)
          .map((o) => ({
            id: o.id,
            order_no: o.order_no,
            status: o.status,
            total_amount: o.total_amount,
            placed_at: o.placed_at,
            created_at: o.placed_at,
            payment_method: o.payment_method,
            payment_status: o.payment_status,
            merchant_profiles: {
              shop_name: o.shop_name,
            },
          }));
      }

      setOrders(fetched);
    } catch (err: any) {
      console.warn('Orders load error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const getStatusBadge = (status: OrderStatus) => {
    switch (status) {
      case 'pending_payment':
        return { text: 'รอชำระเงิน', color: '#FACC15', bg: '#29220A' };
      case 'placed':
        return { text: 'ส่งคำสั่งซื้อแล้ว', color: '#60A5FA', bg: '#0F1D36' };
      case 'merchant_accepted':
      case 'preparing':
        return { text: 'กำลังปรุงอาหาร', color: '#FB923C', bg: '#2B1405' };
      case 'ready_for_pickup':
        return { text: 'อาหารพร้อมส่ง', color: '#38BDF8', bg: '#082536' };
      case 'rider_assigned':
      case 'picked_up':
      case 'delivering':
        return { text: 'ไรเดอร์กำลังนำส่ง', color: '#FACC15', bg: '#29220A' };
      case 'delivered':
        return { text: 'จัดส่งสำเร็จ', color: '#4ADE80', bg: '#0F3019' };
      case 'cancelled':
      case 'merchant_rejected':
        return { text: 'ยกเลิกแล้ว', color: '#F87171', bg: '#331111' };
      default:
        return { text: status, color: '#A1A1AA', bg: '#18181B' };
    }
  };

  const filteredOrders = orders.filter((o) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'active') {
      return [
        'pending_payment',
        'placed',
        'merchant_accepted',
        'preparing',
        'ready_for_pickup',
        'rider_assigned',
        'picked_up',
        'delivering',
      ].includes(o.status);
    }
    if (activeTab === 'completed') return o.status === 'delivered';
    if (activeTab === 'cancelled') {
      return o.status === 'cancelled' || o.status === 'merchant_rejected';
    }
    return true;
  });

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <Text style={styles.headerTitle}>ประวัติคำสั่งซื้อของฉัน</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => router.push('/(customer)')}
            accessibilityLabel="กลับหน้าหลัก"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              fetchOrders();
            }}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Filter Tabs */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabChip, activeTab === 'all' && styles.tabChipActive]}
          onPress={() => setActiveTab('all')}
        >
          <Text style={[styles.tabText, activeTab === 'all' && styles.tabTextActive]}>
            ทั้งหมด ({orders.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabChip, activeTab === 'active' && styles.tabChipActive]}
          onPress={() => setActiveTab('active')}
        >
          <Text style={[styles.tabText, activeTab === 'active' && styles.tabTextActive]}>
            กำลังส่ง
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabChip, activeTab === 'completed' && styles.tabChipActive]}
          onPress={() => setActiveTab('completed')}
        >
          <Text style={[styles.tabText, activeTab === 'completed' && styles.tabTextActive]}>
            สำเร็จ
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabChip, activeTab === 'cancelled' && styles.tabChipActive]}
          onPress={() => setActiveTab('cancelled')}
        >
          <Text style={[styles.tabText, activeTab === 'cancelled' && styles.tabTextActive]}>
            ยกเลิก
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
                fetchOrders();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {filteredOrders.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyIcon}>📋</Text>
              <Text style={styles.emptyTitle}>ไม่มีรายการคำสั่งซื้อในหมวดนี้</Text>
              <Text style={styles.emptySubtitle}>
                สั่งอาหารอร่อยจากร้านโปรดใกล้คุณได้เลยตอนนี้
              </Text>
              <TouchableOpacity
                style={styles.browseButton}
                onPress={() => router.push('/(customer)')}
              >
                <Text style={styles.browseButtonText}>เลือกร้านอาหาร</Text>
              </TouchableOpacity>
            </View>
          ) : (
            filteredOrders.map((order) => {
              const badge = getStatusBadge(order.status);
              const orderTime = new Date(order.created_at || order.placed_at || '');

              return (
                <TouchableOpacity
                  key={order.id}
                  style={styles.orderCard}
                  onPress={() =>
                    router.push({
                      pathname: '/(customer)/order/[id]',
                      params: { id: order.id },
                    })
                  }
                  activeOpacity={0.85}
                >
                  <View style={styles.cardHeader}>
                    <View style={styles.shopInfo}>
                      <Text style={styles.shopIcon}>🏪</Text>
                      <View>
                        <Text style={styles.shopName}>
                          {order.merchant_profiles?.shop_name || 'ร้านอาหาร Dumri'}
                        </Text>
                        <Text style={styles.orderDate}>
                          #{order.order_no || order.id} •{' '}
                          {orderTime.toLocaleTimeString('th-TH', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          น.
                        </Text>
                      </View>
                    </View>

                    <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.badgeText, { color: badge.color }]}>
                        {badge.text}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.cardDivider} />

                  <View style={styles.cardFooter}>
                    <Text style={styles.methodText}>
                      {order.payment_method === 'cash' ? '💵 ชำระเงินสด' : '📱 PromptPay QR'}
                    </Text>
                    <View style={styles.amountBox}>
                      <Text style={styles.amountLabel}>ยอดรวมสุทธิ</Text>
                      <Text style={styles.amountValue}>฿{order.total_amount}</Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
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
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    backgroundColor: '#0A0A0A',
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
  },
  tabChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  tabChipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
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
  },
  loadingText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 10,
  },
  emptyContainer: {
    alignItems: 'center',
    padding: 40,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#71717A',
    textAlign: 'center',
    marginBottom: 20,
  },
  browseButton: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
  },
  browseButtonText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  orderCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#242428',
    padding: 16,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  shopInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  shopIcon: {
    fontSize: 24,
    marginRight: 10,
  },
  shopName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  orderDate: {
    fontSize: 13,
    color: '#A1A1AA',
  },
  badge: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '800',
  },
  cardDivider: {
    height: 1,
    backgroundColor: '#1F1F23',
    marginVertical: 12,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  methodText: {
    fontSize: 13,
    color: '#D4D4D8',
    fontWeight: '600',
  },
  amountBox: {
    alignItems: 'flex-end',
  },
  amountLabel: {
    fontSize: 12,
    color: '#A1A1AA',
  },
  amountValue: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FACC15',
  },
});
