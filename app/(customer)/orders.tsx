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
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');

  useEffect(() => {
    fetchOrders();
  }, []);

  const fetchOrders = async () => {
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
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('Error fetching orders:', error.message);
      } else {
        setOrders((data as any) || []);
      }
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
        return { text: 'กำลังจัดส่ง', color: '#FACC15', bg: '#29220A' };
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
      return ![
        'delivered',
        'cancelled',
        'merchant_rejected',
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
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>คำสั่งซื้อของฉัน</Text>
      </View>

      {/* Filter Tabs */}
      <View style={styles.tabsRow}>
        {[
          { key: 'all', label: 'ทั้งหมด' },
          { key: 'active', label: 'กำลังดำเนินการ' },
          { key: 'completed', label: 'สำเร็จแล้ว' },
          { key: 'cancelled', label: 'ยกเลิก' },
        ].map((tab) => (
          <TouchableOpacity
            key={tab.key}
            style={[
              styles.tabBtn,
              activeTab === tab.key && styles.tabBtnActive,
            ]}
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
          <View style={styles.emptyIconCircle}>
            <Text style={styles.emptyIcon}>📋</Text>
          </View>
          <Text style={styles.emptyTitle}>ไม่มีรายการคำสั่งซื้อ</Text>
          <Text style={styles.emptySubtitle}>
            {activeTab === 'all'
              ? 'คุณยังไม่มีประวัติคำสั่งซื้อ เริ่มสั่งอาหารร้านโปรดได้เลย!'
              : 'ไม่พบรายการคำสั่งซื้อในหมวดหมู่นี้'}
          </Text>
          <TouchableOpacity
            style={styles.browseButton}
            onPress={() => router.push('/(customer)')}
          >
            <Text style={styles.browseButtonText}>เลือกร้านอาหารใกล้คุณ</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.listContent}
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
          {filteredOrders.map((ord) => {
            const badge = getStatusBadge(ord.status);
            const shopName = ord.merchant_profiles?.shop_name || 'ร้านอาหาร Dumri';
            const orderTime = new Date(ord.placed_at || ord.created_at).toLocaleString('th-TH', {
              dateStyle: 'short',
              timeStyle: 'short',
            });

            return (
              <TouchableOpacity
                key={ord.id}
                style={styles.orderCard}
                onPress={() => router.push(`/(customer)/order/${ord.id}` as any)}
              >
                <View style={styles.cardTopRow}>
                  <Text style={styles.shopName}>{shopName}</Text>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <Text style={[styles.badgeText, { color: badge.color }]}>
                      {badge.text}
                    </Text>
                  </View>
                </View>

                <Text style={styles.orderNo}>
                  {ord.order_no ? `เลขที่ #${ord.order_no}` : `รหัสคำสั่งซื้อ #${ord.id}`}
                </Text>

                <View style={styles.cardBottomRow}>
                  <Text style={styles.orderTime}>{orderTime}</Text>
                  <Text style={styles.orderTotal}>{ord.total_amount} ฿</Text>
                </View>
              </TouchableOpacity>
            );
          })}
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
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1E',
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
  listContent: {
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
  orderCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 12,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  shopName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
    marginRight: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  orderNo: {
    color: '#71717A',
    fontSize: 12,
    marginBottom: 10,
  },
  cardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#1A1A1E',
    paddingTop: 10,
  },
  orderTime: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  orderTotal: {
    color: '#FACC15',
    fontSize: 16,
    fontWeight: '900',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: '#141416',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#242428',
  },
  emptyIcon: {
    fontSize: 32,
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
    marginBottom: 24,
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
    fontWeight: '800',
  },
});
