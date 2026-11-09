import React, { useState, useEffect } from 'react';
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
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';

export default function MerchantHomeScreen() {
  const { profile, signOut } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [shopName, setShopName] = useState('ร้านอาหารของฉัน');
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [todayOrders, setTodayOrders] = useState(0);
  const [todaySales, setTodaySales] = useState(0);
  const [todayGp, setTodayGp] = useState(0);
  const [todayNet, setTodayNet] = useState(0);

  useEffect(() => {
    loadShopData();
  }, [profile]);

  const loadShopData = async () => {
    try {
      setLoading(true);
      if (profile?.id) {
        const { data: merchantData } = await supabase
          .from('merchant_profiles')
          .select('shop_name, is_open')
          .eq('user_id', profile.id)
          .single();

        if (merchantData) {
          setShopName(merchantData.shop_name);
          setIsOpen(merchantData.is_open);
        }

        // Fetch today's completed orders
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);

        const { data: orders } = await supabase
          .from('orders')
          .select('subtotal, gp_amount, merchant_payout, status')
          .eq('merchant_id', profile.id)
          .gte('created_at', todayStart.toISOString());

        if (orders) {
          setTodayOrders(orders.length);
          const sales = orders.reduce((acc, o) => acc + Number(o.subtotal || 0), 0);
          const gp = orders.reduce((acc, o) => acc + Number(o.gp_amount || 0), 0);
          const net = orders.reduce((acc, o) => acc + Number(o.merchant_payout || 0), 0);
          setTodaySales(sales);
          setTodayGp(gp);
          setTodayNet(net);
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
      const { error } = await supabase.rpc('fn_merchant_set_open', { p_is_open: value });
      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
        setIsOpen(!value);
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
      setIsOpen(!value);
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
          <TouchableOpacity style={styles.refreshBtn} onPress={loadShopData}>
            <Text style={{ fontSize: 18 }}>🔄</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.refreshBtn} onPress={signOut}>
            <Text style={{ fontSize: 18 }}>🚪</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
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
              <Text
                style={[
                  styles.statusLabel,
                  { color: isOpen ? '#22C55E' : '#EF4444' },
                ]}
              >
                {isOpen ? 'กำลังเปิดรับคำสั่งซื้อ' : 'ปิดร้านชั่วคราว'}
              </Text>
            </View>
          </View>
          <Switch
            value={isOpen}
            onValueChange={toggleOpen}
            trackColor={{ false: '#3F3F46', true: '#854D0E' }}
            thumbColor={isOpen ? '#FACC15' : '#71717A'}
            disabled={updating}
          />
        </View>

        {/* Business Rule / GP Transparency Banner */}
        <View style={styles.infoBanner}>
          <Text style={styles.infoBannerTitle}>⚖️ นโยบายความเป็นธรรม Dumri</Text>
          <Text style={styles.infoBannerText}>
            • คิด GP โปร่งใสตามอัตราขั้นบันได (5% - 7% - 10%){'\n'}
            • ไม่มีการขายอันดับร้านค้า ทุกร้านแข่งขันด้วยคุณภาพและรีวิว{'\n'}
            • สรุปยอดตัดรอบ 02:00 น. โอนเงินสุทธิทุกวันรอบ 10:00 - 12:00 น.
          </Text>
        </View>

        {/* Today's Sales Overview */}
        <Text style={styles.sectionHeader}>📊 สรุปยอดขายวันนี้</Text>
        <View style={styles.statsGrid}>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{todayOrders}</Text>
            <Text style={styles.statLbl}>ออเดอร์ทั้งหมด</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{todaySales} ฿</Text>
            <Text style={styles.statLbl}>ยอดขายรวม (Gross)</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={[styles.statVal, { color: '#EF4444' }]}>-{todayGp} ฿</Text>
            <Text style={styles.statLbl}>หัก GP ระบบ</Text>
          </View>
          <View style={[styles.statBox, styles.statBoxHighlight]}>
            <Text style={[styles.statVal, { color: '#FACC15' }]}>{todayNet} ฿</Text>
            <Text style={styles.statLbl}>ยอดเงินสุทธิที่ได้รับ</Text>
          </View>
        </View>

        {/* Actions Card */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>การตั้งค่าร้านค้า</Text>
          <TouchableOpacity style={styles.menuRow}>
            <Text style={styles.menuText}>⏰ กำหนดเวลาเปิด-ปิดอัตโนมัติ</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
          <View style={styles.divider} />
          <TouchableOpacity style={styles.menuRow}>
            <Text style={styles.menuText}>🏦 บัญชีธนาคารสำหรับรับเงินโอน</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
          <View style={styles.divider} />
          <TouchableOpacity style={styles.menuRow}>
            <Text style={styles.menuText}>⭐ คะแนนรีวิวและคำติชมจากลูกค้า</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบร้านค้า</Text>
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
  statusCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  shopNameText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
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
  statusLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  infoBanner: {
    backgroundColor: '#16130B',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#854D0E',
    marginBottom: 16,
  },
  infoBannerTitle: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 6,
  },
  infoBannerText: {
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 18,
  },
  sectionHeader: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  statBox: {
    width: '48%',
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222226',
  },
  statBoxHighlight: {
    borderColor: '#854D0E',
    backgroundColor: '#16130B',
  },
  statVal: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
    marginBottom: 4,
  },
  statLbl: {
    color: '#71717A',
    fontSize: 11,
    fontWeight: '700',
  },
  card: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  cardTitle: {
    color: '#71717A',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  menuRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  menuText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  chevron: {
    color: '#71717A',
    fontSize: 20,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: '#1A1A1E',
  },
  logoutButton: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#221212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    alignItems: 'center',
    marginTop: 8,
  },
  logoutText: {
    color: '#F87171',
    fontSize: 13,
    fontWeight: '800',
  },
});
