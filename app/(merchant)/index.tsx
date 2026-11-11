import React, { useState, useEffect, useRef } from 'react';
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
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { getSatisfactionTheme } from '../../src/utils/satisfaction';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';

export default function MerchantHomeScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const scrollRef = useRef<ScrollView>(null);
  const [isOpen, setIsOpen] = useState(true);
  const [shopName, setShopName] = useState(profile?.full_name || 'Khao Man Gai Midnight');
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [todayOrders, setTodayOrders] = useState(0);
  const [todaySales, setTodaySales] = useState(0);
  const [todayGp, setTodayGp] = useState(0);

  const handleHomePress = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    loadShopData();
  };
  const [todayNet, setTodayNet] = useState(0);
  const [incomingBannerOrder, setIncomingBannerOrder] = useState<any | null>(null);

  useEffect(() => {
    loadShopData();
  }, [profile]);

  useOrderRealtime({
    merchantId: profile?.id || 2,
    onInsert: (order) => {
      setIncomingBannerOrder(order);
      loadShopData();
    },
    onUpdate: () => {
      loadShopData();
    },
  });

  const loadShopData = async () => {
    try {
      setLoading(true);
      const merchantId = profile?.id || 2;

      try {
        const { data: merchantData } = await supabase
          .from('merchant_profiles')
          .select('shop_name, is_open')
          .eq('user_id', merchantId)
          .single();

        if (merchantData) {
          setShopName(merchantData.shop_name);
          setIsOpen(merchantData.is_open);
        }
      } catch (e) {
        console.warn('Merchant profile fallback:', e);
      }

      // Try Supabase orders
      let hasData = false;
      try {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);

        const { data: orders } = await supabase
          .from('orders')
          .select('subtotal, gp_amount, merchant_payout, status')
          .eq('merchant_id', merchantId)
          .gte('created_at', todayStart.toISOString());

        if (orders && orders.length > 0) {
          hasData = true;
          setTodayOrders(orders.length);
          const sales = orders.reduce((acc, o) => acc + Number(o.subtotal || 0), 0);
          const gp = orders.reduce((acc, o) => acc + Number(o.gp_amount || 0), 0);
          const net = orders.reduce((acc, o) => acc + Number(o.merchant_payout || 0), 0);
          setTodaySales(sales);
          setTodayGp(gp);
          setTodayNet(net);
        }
      } catch (e) {
        console.warn('Orders query fallback:', e);
      }

      if (!hasData) {
        // Calculate from DemoStore
        const all = await DemoStore.getOrders();
        const mOrders = all.filter((o) => o.merchant_id === merchantId && o.status !== 'cancelled');
        if (mOrders.length > 0) {
          setTodayOrders(mOrders.length);
          const sales = mOrders.reduce((sum, o) => sum + o.subtotal, 0);
          const gp = Number(((sales * 7) / 100).toFixed(2));
          const net = Number((sales - gp).toFixed(2));
          setTodaySales(sales);
          setTodayGp(gp);
          setTodayNet(net);
        } else {
          setTodayOrders(0);
          setTodaySales(0);
          setTodayGp(0);
          setTodayNet(0);
        }
      }
    } catch (err: any) {
      console.warn('Error loading merchant profile:', err.message);
    } finally {
      setLoading(false);
    }
  };

  const toggleOpen = async (value: boolean) => {
    setIsOpen(value);
    setUpdating(true);
    try {
      await supabase.rpc('fn_merchant_set_open', { p_is_open: value });
    } catch (err: any) {
      console.warn('Toggle open fallback:', err.message);
    } finally {
      setUpdating(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <Text style={styles.brandTitle}>DUM—RI</Text>
          <View style={styles.portalBadge}>
            <Text style={styles.portalText}>ร้านค้า</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => router.push('/(merchant)/profile')}
            activeOpacity={0.8}
            accessibilityLabel="โปรไฟล์ร้านค้า"
          >
            <TabIcon name="user" size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={handleHomePress}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักร้านค้า"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={loadShopData}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.container} contentContainerStyle={styles.content}>
        {/* Incoming Order Notification Banner */}
        {incomingBannerOrder && (
          <TouchableOpacity
            style={styles.incomingBanner}
            onPress={() => {
              setIncomingBannerOrder(null);
              router.push('/(merchant)/orders');
            }}
            activeOpacity={0.8}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.incomingBannerTitle}>
                🔔 มีออเดอร์ใหม่เข้ามา! (#{incomingBannerOrder.order_no || incomingBannerOrder.id})
              </Text>
              <Text style={styles.incomingBannerSub}>
                ลูกค้า: {incomingBannerOrder.customer_name || 'ลูกค้า Dum-Ri'} • ยอดรับสุทธิ ฿{incomingBannerOrder.merchant_payout || incomingBannerOrder.subtotal}
              </Text>
            </View>
            <Text style={styles.incomingBannerAction}>แตะเพื่อรับออเดอร์ →</Text>
          </TouchableOpacity>
        )}

        {/* Shop Status Toggle Card */}
        <View style={styles.statusCard}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={styles.shopNameText}>{shopName}</Text>
            <View style={styles.statusRow}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: isOpen ? '#22C55E' : '#EF4444' },
                ]}
              />
              <Text style={styles.statusText}>
                {isOpen ? 'เปิดรับออเดอร์พร้อมปรุง' : 'ปิดร้านชั่วคราว'}
              </Text>
            </View>
          </View>

          <DumriSwitch
            value={isOpen}
            onValueChange={toggleOpen}
            disabled={updating}
          />
        </View>

        {/* Financial Highlights */}
        <View style={styles.salesCard}>
          <View style={styles.salesHeader}>
            <Text style={styles.salesTitle}>สรุปยอดขายวันนี้</Text>
            <TouchableOpacity onPress={() => router.push('/(merchant)/reports')}>
              <Text style={styles.reportsLink}>ดูรายงานเต็ม →</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.incomeHero}>
            <Text style={styles.incomeLabel}>รายได้สุทธิที่ร้านค้าได้รับวันนี้ (Net Income)</Text>
            <Text style={styles.incomeValue}>
              ฿{todayNet.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
            </Text>
          </View>

          <View style={styles.statsGrid}>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>ออเดอร์วันนี้</Text>
              <Text style={styles.statVal}>{todayOrders} บิล</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>ยอดขายรวม (อาหาร)</Text>
              <Text style={styles.statVal}>฿{todaySales.toLocaleString()}</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>หักค่า GP (7%)</Text>
              <Text style={[styles.statVal, { color: '#F87171' }]}>
                -฿{todayGp.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
              </Text>
            </View>
          </View>
        </View>

        {/* Rating & Review Banner */}
        <TouchableOpacity
          style={styles.ratingBanner}
          onPress={() => router.push('/(merchant)/reviews')}
          activeOpacity={0.8}
        >
          <View style={styles.ratingBannerLeft}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 10 }}>
              <TabIcon name="star" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={styles.ratingScore}>4.9</Text>
            </View>
            <View>
              <Text style={styles.ratingTitle}>คะแนนร้านค้า (128 รีวิว)</Text>
              <Text style={styles.ratingSub}>
                ลูกค้าพึงพอใจ{' '}
                <Text style={{ color: getSatisfactionTheme(98).color, fontWeight: '800' }}>
                  98%
                </Text>{' '}
                • แตะเพื่ออ่านรีวิว & ตอบกลับ
              </Text>
            </View>
          </View>
          <Text style={styles.ratingArrow}>ดูรีวิว →</Text>
        </TouchableOpacity>

        {/* Quick Nav Action Cards */}
        <Text style={styles.sectionHeader}>เมนูลัดการจัดการ</Text>

        <TouchableOpacity
          style={styles.navActionCard}
          onPress={() => router.push('/(merchant)/orders')}
          activeOpacity={0.8}
        >
          <View style={styles.navActionLeft}>
            <View style={styles.navActionIconBox}>
              <TabIcon name="orders" size={22} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.navActionTitle}>รายการคำสั่งซื้อของร้าน</Text>
              <Text style={styles.navActionSub}>รับออเดอร์, เริ่มปรุง, แจ้งพร้อมส่งไรเดอร์</Text>
            </View>
          </View>
          <Text style={styles.navActionArrow}>→</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navActionCard}
          onPress={() => router.push('/(merchant)/reports')}
          activeOpacity={0.8}
        >
          <View style={styles.navActionLeft}>
            <View style={styles.navActionIconBox}>
              <TabIcon name="chart" size={22} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.navActionTitle}>รายงานการขาย & แจ้งถอนเงิน</Text>
              <Text style={styles.navActionSub}>สรุปยอดขายรายวัน/รายเดือน, แจ้งถอนเงินตามยอดจริง (ไม่ใช้รอบโอน)</Text>
            </View>
          </View>
          <Text style={styles.navActionArrow}>→</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navActionCard}
          onPress={() => router.push('/(merchant)/menu')}
          activeOpacity={0.8}
        >
          <View style={styles.navActionLeft}>
            <View style={styles.navActionIconBox}>
              <TabIcon name="menu" size={22} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.navActionTitle}>จัดการเมนูอาหาร & วัตถุดิบ</Text>
              <Text style={styles.navActionSub}>เปิด/ปิดเมนูที่หมด, แก้ไขราคา, เพิ่มเมนูใหม่</Text>
            </View>
          </View>
          <Text style={styles.navActionArrow}>→</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navActionCard}
          onPress={() => router.push('/(merchant)/reviews')}
          activeOpacity={0.8}
        >
          <View style={styles.navActionLeft}>
            <View style={styles.navActionIconBox}>
              <TabIcon name="star" size={22} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.navActionTitle}>รีวิว & คะแนนร้านค้า (Rating)</Text>
              <Text style={styles.navActionSub}>คะแนน 4.9 ดาว (128 รีวิว), อ่านคำชม & ตอบกลับ</Text>
            </View>
          </View>
          <Text style={styles.navActionArrow}>→</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navActionCard}
          onPress={() => router.push('/(merchant)/profile')}
          activeOpacity={0.8}
        >
          <View style={styles.navActionLeft}>
            <View style={[styles.navActionIconBox, { backgroundColor: '#FB923C' }]}>
              <TabIcon name="user" size={22} color="#000000" />
            </View>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.navActionTitle}>โปรไฟล์ร้านค้า & รูปภาพแบนเนอร์</Text>
              <Text style={styles.navActionSub}>เปลี่ยนรูปปก, รูปแบนเนอร์, ข้อมูลร้าน, ขอเปลี่ยนบัญชี/เบอร์โทร</Text>
            </View>
          </View>
          <Text style={styles.navActionArrow}>→</Text>
        </TouchableOpacity>

        {/* Logout Button */}
        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
      </ScrollView>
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
  incomingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1E1B0E',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 6,
  },
  incomingBannerTitle: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 2,
  },
  incomingBannerSub: {
    color: '#E4E4E7',
    fontSize: 12,
  },
  incomingBannerAction: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
    marginLeft: 8,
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
    marginBottom: 16,
  },
  shopNameText: {
    fontSize: 18,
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
  salesCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  salesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  salesTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  reportsLink: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
  },
  incomeHero: {
    backgroundColor: '#18181C',
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#2D2D32',
  },
  incomeLabel: {
    fontSize: 12,
    color: '#A1A1AA',
    marginBottom: 4,
  },
  incomeValue: {
    fontSize: 28,
    fontWeight: '900',
    color: '#4ADE80',
    letterSpacing: 1,
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  statBox: {
    flex: 1,
    backgroundColor: '#18181C',
    padding: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  statLabel: {
    fontSize: 13,
    color: '#D4D4D8',
    marginBottom: 4,
    textAlign: 'center',
    fontWeight: '600',
  },
  statVal: {
    fontSize: 17,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  sectionHeader: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  navActionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
  },
  navActionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  navActionIconBox: {
    width: 46,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  navActionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 3,
  },
  navActionSub: {
    fontSize: 13,
    color: '#A1A1AA',
    lineHeight: 18,
  },
  navActionArrow: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FACC15',
    marginLeft: 8,
  },
  ratingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 16,
    marginBottom: 20,
  },
  ratingBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  ratingScore: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FACC15',
  },
  ratingTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 3,
  },
  ratingSub: {
    fontSize: 13,
    color: '#D4D4D8',
    lineHeight: 18,
  },
  ratingArrow: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FACC15',
    marginLeft: 6,
  },
  logoutButton: {
    marginTop: 10,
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
