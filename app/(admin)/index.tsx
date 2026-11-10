import React, { useEffect, useState, useRef } from 'react';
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
import { DemoStore } from '../../src/services/demoStore';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';

export default function AdminDashboardScreen() {
  const router = useRouter();
  const { signOut } = useAuth();
  const scrollRef = useRef<ScrollView>(null);
  const [stats, setStats] = useState({
    today_orders: 14,
    today_gmv: 4850,
    today_revenue: 339.5,
    month_gmv: 142500,
    month_revenue: 9975,
    online_riders: 8,
    open_merchants: 12,
    pending_approvals: 2,
    problem_orders: 0,
    unpaid_slips: 1,
  });
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const handleHomePress = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    loadDashboard();
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const loadDashboard = async () => {
    try {
      setLoading(true);
      // 1. Admin stats
      try {
        const { data: statsData, error: statsError } = await supabase.rpc('fn_admin_stats');
        if (!statsError && statsData && statsData.length > 0) {
          setStats(statsData[0]);
        }
      } catch (e) {
        console.warn('Admin stats fallback:', e);
      }

      // 2. Recent orders
      let ordersList: any[] = [];
      try {
        const { data: ordersData, error: ordersError } = await supabase.rpc('fn_admin_orders', {
          p_q: searchQuery.trim(),
          p_status: '',
        });
        if (!ordersError && ordersData && ordersData.length > 0) {
          ordersList = ordersData.slice(0, 10);
        }
      } catch (e) {
        console.warn('Admin orders fallback:', e);
      }

      if (ordersList.length === 0) {
        const demoOrders = await DemoStore.getOrders();
        ordersList = demoOrders.map((o) => ({
          id: o.id,
          order_no: o.order_no,
          shop_name: o.shop_name,
          customer_name: o.customer_name,
          rider_name: o.rider_id ? 'กิตติพงษ์ ว่องไว' : 'รอไรเดอร์',
          total_amount: o.total_amount,
          gp_amount: o.gp_amount,
          status: o.status,
          created_at: o.placed_at,
        }));
      }

      setRecentOrders(ordersList);
    } catch (err: any) {
      console.warn('Admin dashboard error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleSearch = async () => {
    try {
      const demoOrders = await DemoStore.getOrders();
      const q = searchQuery.trim().toLowerCase();
      if (!q) {
        setRecentOrders(demoOrders);
        return;
      }
      const filtered = demoOrders.filter(
        (o) =>
          o.order_no.toLowerCase().includes(q) ||
          o.shop_name.toLowerCase().includes(q) ||
          o.customer_name.toLowerCase().includes(q)
      );
      setRecentOrders(filtered);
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
            onPress={handleHomePress}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักแอดมิน"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              loadDashboard();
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
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลสถิติระบบ...</Text>
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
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
                <Text
                  style={[
                    styles.alertBadgeText,
                    stats.pending_approvals > 0 && styles.alertBadgeTextHighlight,
                  ]}
                >
                  {stats.pending_approvals} รายการ
                </Text>
              </View>
            </TouchableOpacity>

            <View style={styles.alertDivider} />

            <TouchableOpacity
              style={styles.alertRow}
              onPress={() => router.push('/(admin)/verify')}
            >
              <Text style={styles.alertLabel}>
                💳 สลิปโอนเงินรอดำเนินการตรวจสอบ:
              </Text>
              <View
                style={[
                  styles.alertBadge,
                  stats.unpaid_slips > 0 && styles.alertBadgeHighlight,
                ]}
              >
                <Text
                  style={[
                    styles.alertBadgeText,
                    stats.unpaid_slips > 0 && styles.alertBadgeTextHighlight,
                  ]}
                >
                  {stats.unpaid_slips} รายการ
                </Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Today Overview Grid */}
          <Text style={styles.sectionTitle}>ภาพรวมประจำวัน (Today)</Text>
          <View style={styles.statsGrid}>
            <View style={styles.statCard}>
              <Text style={styles.statIcon}>📦</Text>
              <Text style={styles.statLabel}>ออเดอร์วันนี้</Text>
              <Text style={styles.statVal}>{stats.today_orders} ออเดอร์</Text>
            </View>

            <View style={styles.statCard}>
              <Text style={styles.statIcon}>💰</Text>
              <Text style={styles.statLabel}>ยอดขายรวม (GMV)</Text>
              <Text style={styles.statVal}>฿{Number(stats.today_gmv).toLocaleString()}</Text>
            </View>

            <View style={styles.statCard}>
              <Text style={styles.statIcon}>🏷️</Text>
              <Text style={styles.statLabel}>รายได้แพลตฟอร์ม (GP 7%)</Text>
              <Text style={[styles.statVal, { color: '#FACC15' }]}>
                ฿{Number(stats.today_revenue).toLocaleString()}
              </Text>
            </View>
          </View>

          {/* Active Fleet & Operations */}
          <View style={styles.fleetRow}>
            <View style={styles.fleetCard}>
              <Text style={styles.fleetIcon}>🛵</Text>
              <View>
                <Text style={styles.fleetVal}>{stats.online_riders} คัน</Text>
                <Text style={styles.fleetLabel}>ไรเดอร์ออนไลน์พร้อมวิ่ง</Text>
              </View>
            </View>

            <View style={styles.fleetCard}>
              <Text style={styles.fleetIcon}>🏪</Text>
              <View>
                <Text style={styles.fleetVal}>{stats.open_merchants} ร้าน</Text>
                <Text style={styles.fleetLabel}>ร้านค้าเปิดให้บริการ</Text>
              </View>
            </View>
          </View>

          {/* Monthly Performance Hero */}
          <View style={styles.monthlyCard}>
            <Text style={styles.monthlyTitle}>📈 ยอดรวมสะสมเดือนนี้ (MTD)</Text>
            <View style={styles.monthlyGrid}>
              <View>
                <Text style={styles.monthlySub}>ยอดขายหมุนเวียนรวม</Text>
                <Text style={styles.monthlyAmount}>
                  ฿{Number(stats.month_gmv).toLocaleString()}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.monthlySub}>รายได้ค่าคอมมิชชั่น GP</Text>
                <Text style={[styles.monthlyAmount, { color: '#4ADE80' }]}>
                  ฿{Number(stats.month_revenue).toLocaleString()}
                </Text>
              </View>
            </View>
          </View>

          {/* Recent Orders Search & Feed */}
          <View style={styles.ordersSection}>
            <Text style={styles.sectionTitle}>คำสั่งซื้อล่าสุดในระบบ</Text>

            <View style={styles.searchBar}>
              <TextInput
                style={styles.searchInput}
                placeholder="ค้นหาเลขออเดอร์, ร้านค้า, ลูกค้า..."
                placeholderTextColor="#71717A"
                value={searchQuery}
                onChangeText={setSearchQuery}
                onSubmitEditing={handleSearch}
              />
              <TouchableOpacity style={styles.searchBtn} onPress={handleSearch}>
                <TabIcon name="search" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>

            {recentOrders.map((ord) => (
              <View key={ord.id} style={styles.orderItemCard}>
                <View style={styles.orderItemHeader}>
                  <Text style={styles.orderItemNo}>#{ord.order_no || ord.id}</Text>
                  <View style={styles.orderStatusBadge}>
                    <Text style={styles.orderStatusText}>
                      {ord.status === 'delivered'
                        ? 'ส่งสำเร็จ'
                        : ord.status === 'delivering'
                        ? 'กำลังส่ง'
                        : ord.status === 'placed'
                        ? 'รอร้านรับ'
                        : ord.status}
                    </Text>
                  </View>
                </View>

                <Text style={styles.orderItemShop}>🏪 {ord.shop_name}</Text>
                <Text style={styles.orderItemCust}>
                  👤 ลูกค้า: {ord.customer_name} • 🛵 ไรเดอร์: {ord.rider_name || 'ยังไม่กำหนด'}
                </Text>

                <View style={styles.orderItemDivider} />

                <View style={styles.orderItemFooter}>
                  <Text style={styles.orderItemAmount}>ยอดรวม: ฿{ord.total_amount}</Text>
                  <Text style={styles.orderItemGp}>
                    GP 7%: ฿{Number(ord.gp_amount || ord.total_amount * 0.07).toFixed(2)}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {/* Logout Button */}
          <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
            <Text style={styles.logoutText}>ออกจากระบบ</Text>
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
    fontSize: 11,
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
  alertCard: {
    backgroundColor: '#161310',
    borderWidth: 1,
    borderColor: '#78350F',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  alertHeader: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 12,
  },
  alertRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  alertLabel: {
    fontSize: 13,
    color: '#E4E4E7',
    fontWeight: '600',
    flex: 1,
  },
  alertBadge: {
    backgroundColor: '#27272A',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  alertBadgeHighlight: {
    backgroundColor: '#EF4444',
  },
  alertBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  alertBadgeTextHighlight: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
  alertDivider: {
    height: 1,
    backgroundColor: '#292524',
    marginVertical: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  statIcon: {
    fontSize: 20,
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 10,
    color: '#A1A1AA',
    marginBottom: 4,
    textAlign: 'center',
  },
  statVal: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  fleetRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  fleetCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
  },
  fleetIcon: {
    fontSize: 26,
    marginRight: 10,
  },
  fleetVal: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  fleetLabel: {
    fontSize: 11,
    color: '#71717A',
  },
  monthlyCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  monthlyTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  monthlyGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  monthlySub: {
    fontSize: 11,
    color: '#A1A1AA',
    marginBottom: 4,
  },
  monthlyAmount: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  ordersSection: {
    marginTop: 6,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#222225',
    paddingHorizontal: 12,
    height: 46,
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
  },
  searchBtn: {
    padding: 6,
  },
  orderItemCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  orderItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  orderItemNo: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
  },
  orderStatusBadge: {
    backgroundColor: '#1E1E22',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  orderStatusText: {
    fontSize: 11,
    color: '#D4D4D8',
    fontWeight: '700',
  },
  orderItemShop: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  orderItemCust: {
    fontSize: 11,
    color: '#71717A',
  },
  orderItemDivider: {
    height: 1,
    backgroundColor: '#1F1F23',
    marginVertical: 10,
  },
  orderItemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  orderItemAmount: {
    fontSize: 12,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  orderItemGp: {
    fontSize: 12,
    color: '#4ADE80',
    fontWeight: '700',
  },
  logoutButton: {
    marginTop: 20,
    marginBottom: 30,
    backgroundColor: '#1E1212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    color: '#EF4444',
    fontSize: 15,
    fontWeight: '800',
  },
});
