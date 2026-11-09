import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  TextInput,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';

export default function AdminDashboardScreen() {
  const router = useRouter();
  const { signOut } = useAuth();
  const [stats, setStats] = useState({
    today_orders: 0,
    today_gmv: 0,
    today_revenue: 0,
    month_gmv: 0,
    month_revenue: 0,
    online_riders: 0,
    open_merchants: 0,
    pending_approvals: 0,
    problem_orders: 0,
    unpaid_slips: 0,
  });
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    loadDashboard();
  }, []);

  const loadDashboard = async () => {
    try {
      // 1. Admin stats
      const { data: statsData, error: statsError } = await supabase.rpc('fn_admin_stats');
      if (!statsError && statsData && statsData.length > 0) {
        setStats(statsData[0]);
      }

      // 2. Recent orders
      const { data: ordersData, error: ordersError } = await supabase.rpc('fn_admin_orders', {
        p_q: searchQuery.trim(),
        p_status: '',
      });
      if (!ordersError && ordersData) {
        setRecentOrders(ordersData.slice(0, 10));
      }
    } catch (err: any) {
      console.warn('Admin dashboard error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleSearch = async () => {
    try {
      const { data, error } = await supabase.rpc('fn_admin_orders', {
        p_q: searchQuery.trim(),
        p_status: '',
      });
      if (!error && data) {
        setRecentOrders(data.slice(0, 15));
      }
    } catch (err: any) {
      console.warn('Admin search error:', err.message);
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
            <Text style={styles.portalText}>แอดมิน</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              loadDashboard();
            }}
          >
            <Text style={{ fontSize: 18 }}>🔄</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.refreshBtn} onPress={signOut}>
            <Text style={{ fontSize: 18 }}>🚪</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลสถิติระบบ...</Text>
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
                loadDashboard();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* Action Required Alert Box */}
          <View style={styles.alertCard}>
            <Text style={styles.alertHeader}>⚡ รายการที่ต้องดำเนินการเร่งด่วน</Text>

            <TouchableOpacity
              style={styles.alertRow}
              onPress={() => router.push('/(admin)/verify')}
            >
              <Text style={styles.alertLabel}>
                📝 สมาชิกใหม่รอการอนุมัติ (ร้านค้า/ไรเดอร์):
              </Text>
              <View
                style={[
                  styles.alertBadge,
                  stats.pending_approvals > 0 && styles.alertBadgeHighlight,
                ]}
              >
                <Text style={styles.alertBadgeText}>
                  {stats.pending_approvals} รายการ
                </Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.alertRow}
              onPress={() => router.push('/(admin)/verify')}
            >
              <Text style={styles.alertLabel}>
                💳 สลิปโอนเงินรอแอดมินตรวจสอบ:
              </Text>
              <View
                style={[
                  styles.alertBadge,
                  stats.unpaid_slips > 0 && styles.alertBadgeHighlight,
                ]}
              >
                <Text style={styles.alertBadgeText}>
                  {stats.unpaid_slips} รายการ
                </Text>
              </View>
            </TouchableOpacity>

            {stats.problem_orders > 0 && (
              <View style={styles.alertRow}>
                <Text style={styles.alertLabel}>
                  ⚠️ ออเดอร์ที่ร้านเตรียมเสร็จแต่ยังไม่มีไรเดอร์รับ (เกิน 15 นาที):
                </Text>
                <View style={[styles.alertBadge, { backgroundColor: '#7F1D1D' }]}>
                  <Text style={[styles.alertBadgeText, { color: '#F87171' }]}>
                    {stats.problem_orders} ออเดอร์
                  </Text>
                </View>
              </View>
            )}
          </View>

          {/* Real-time Platform Status */}
          <View style={styles.liveMetricsRow}>
            <View style={styles.liveMetricCard}>
              <Text style={styles.liveMetricVal}>{stats.online_riders}</Text>
              <Text style={styles.liveMetricLbl}>🛵 ไรเดอร์ออนไลน์</Text>
            </View>
            <View style={styles.liveMetricCard}>
              <Text style={styles.liveMetricVal}>{stats.open_merchants}</Text>
              <Text style={styles.liveMetricLbl}>🏪 ร้านค้าเปิดบริการ</Text>
            </View>
          </View>

          {/* Stats Grid */}
          <Text style={styles.sectionTitle}>📊 ยอดขายและรายได้ระบบ</Text>
          <View style={styles.statsGrid}>
            <View style={styles.statCard}>
              <Text style={styles.statVal}>{stats.today_orders}</Text>
              <Text style={styles.statLabel}>ออเดอร์วันนี้</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statVal}>
                {Number(stats.today_gmv).toLocaleString()} ฿
              </Text>
              <Text style={styles.statLabel}>ยอดขายรวมวันนี้ (GMV)</Text>
            </View>
            <View style={[styles.statCard, styles.statCardHighlight]}>
              <Text style={[styles.statVal, { color: '#FACC15' }]}>
                {Number(stats.today_revenue).toLocaleString()} ฿
              </Text>
              <Text style={styles.statLabel}>รายได้บริษัทวันนี้ (GP+ค่าระบบ)</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statVal}>
                {Number(stats.month_revenue).toLocaleString()} ฿
              </Text>
              <Text style={styles.statLabel}>รายได้บริษัทเดือนนี้</Text>
            </View>
          </View>

          {/* Recent Orders Search & Feed */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>📋 คำสั่งซื้อล่าสุดในระบบ</Text>
          </View>

          <View style={styles.searchBarRow}>
            <TextInput
              style={styles.searchInput}
              placeholder="ค้นหาเลขที่ออเดอร์, ชื่อร้าน, หรือลูกค้า..."
              placeholderTextColor="#71717A"
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={handleSearch}
            />
            <TouchableOpacity style={styles.searchBtn} onPress={handleSearch}>
              <Text style={styles.searchBtnText}>ค้นหา</Text>
            </TouchableOpacity>
          </View>

          {recentOrders.length === 0 ? (
            <View style={styles.emptyOrdersBox}>
              <Text style={styles.emptyOrdersText}>ยังไม่มีรายการคำสั่งซื้อในระบบ</Text>
            </View>
          ) : (
            recentOrders.map((ord) => (
              <View key={ord.id} style={styles.orderCard}>
                <View style={styles.orderTopRow}>
                  <Text style={styles.orderNo}>
                    {ord.order_no ? `#${ord.order_no}` : `#${ord.id}`}
                  </Text>
                  <View style={styles.orderStatusBadge}>
                    <Text style={styles.orderStatusText}>{ord.status}</Text>
                  </View>
                </View>

                <Text style={styles.orderShopName}>🏪 {ord.shop_name || 'ร้านค้า'}</Text>
                <Text style={styles.orderCustomer}>
                  👤 ลูกค้า: {ord.customer_name || 'ลูกค้าทั่วไป'}
                </Text>
                {ord.rider_name && (
                  <Text style={styles.orderRider}>🛵 ไรเดอร์: {ord.rider_name}</Text>
                )}

                <View style={styles.orderFooterRow}>
                  <Text style={styles.orderMethod}>
                    {ord.payment_method === 'cash' ? '💵 เงินสด' : '📱 โอน/พร้อมเพย์'} (
                    {ord.payment_status === 'paid' ? 'ชำระแล้ว' : 'รอชำระ'})
                  </Text>
                  <Text style={styles.orderTotal}>{ord.total_amount} ฿</Text>
                </View>
              </View>
            ))
          )}

          <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
            <Text style={styles.logoutText}>ออกจากระบบแอดมิน</Text>
          </TouchableOpacity>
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
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoBadge: {
    width: 28,
    height: 28,
    backgroundColor: '#FACC15',
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  logoText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 16,
  },
  brandTitle: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 18,
    letterSpacing: 1.2,
    marginRight: 8,
  },
  portalBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  portalText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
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
  alertCard: {
    backgroundColor: '#1E1B10',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#854D0E',
    marginBottom: 16,
  },
  alertHeader: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 12,
  },
  alertRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#2B230F',
  },
  alertLabel: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    marginRight: 8,
  },
  alertBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  alertBadgeHighlight: {
    backgroundColor: '#854D0E',
  },
  alertBadgeText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  liveMetricsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  liveMetricCard: {
    flex: 1,
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222226',
    alignItems: 'center',
  },
  liveMetricVal: {
    color: '#FACC15',
    fontSize: 22,
    fontWeight: '900',
    marginBottom: 2,
  },
  liveMetricLbl: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '700',
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 12,
  },
  sectionHeaderRow: {
    marginTop: 6,
    marginBottom: 10,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  statCard: {
    width: '48%',
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222226',
  },
  statCardHighlight: {
    borderColor: '#854D0E',
    backgroundColor: '#16130B',
  },
  statVal: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 4,
  },
  statLabel: {
    color: '#71717A',
    fontSize: 11,
    fontWeight: '700',
  },
  searchBarRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#18181B',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#FFFFFF',
    fontSize: 12,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  searchBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
  },
  emptyOrdersBox: {
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  emptyOrdersText: {
    color: '#71717A',
    fontSize: 12,
  },
  orderCard: {
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 10,
  },
  orderTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  orderNo: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  orderStatusBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  orderStatusText: {
    color: '#FACC15',
    fontSize: 10,
    fontWeight: '800',
  },
  orderShopName: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  orderCustomer: {
    color: '#71717A',
    fontSize: 12,
    marginBottom: 2,
  },
  orderRider: {
    color: '#71717A',
    fontSize: 12,
    marginBottom: 6,
  },
  orderFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#1A1A1E',
    paddingTop: 8,
    marginTop: 4,
  },
  orderMethod: {
    color: '#A1A1AA',
    fontSize: 11,
  },
  orderTotal: {
    color: '#FACC15',
    fontSize: 15,
    fontWeight: '900',
  },
  logoutButton: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#221212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    alignItems: 'center',
    marginTop: 12,
  },
  logoutText: {
    color: '#F87171',
    fontSize: 13,
    fontWeight: '800',
  },
});
