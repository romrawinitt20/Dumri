import React, { useEffect, useState } from 'react';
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
  RefreshControl,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useOrderRealtime } from '../../src/hooks/useOrderRealtime';
import { supabase } from '../../src/lib/supabase';

type AvailableJob = {
  id: number;
  order_no: string | null;
  shop_name: string;
  shop_address: string;
  shop_lat: number;
  shop_lng: number;
  drop_zone: string;
  distance_km: number;
  rider_payout: number;
  total_amount: number;
  payment_method: string;
  item_count: number;
  ready_at: string;
};

export default function RiderHomeScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const [isOnline, setIsOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [jobs, setJobs] = useState<AvailableJob[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [acceptingId, setAcceptingId] = useState<number | null>(null);

  useEffect(() => {
    loadRiderStatus();
  }, [profile]);

  useOrderRealtime({
    onUpdate: () => {
      if (isOnline) {
        loadAvailableJobs();
      }
    },
  });

  const loadRiderStatus = async () => {
    try {
      if (!profile?.id) return;
      const { data: rp } = await supabase
        .from('rider_profiles')
        .select('is_online')
        .eq('user_id', profile.id)
        .single();

      if (rp) {
        setIsOnline(rp.is_online);
        if (rp.is_online) {
          await loadAvailableJobs();
        }
      }
    } catch (err: any) {
      console.warn('Rider status error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const loadAvailableJobs = async () => {
    try {
      const { data, error } = await supabase.rpc('fn_rider_available_jobs');
      if (error) {
        console.warn('Available jobs error:', error.message);
      } else {
        setJobs(data || []);
      }
    } catch (err: any) {
      console.warn('Error loading jobs:', err.message);
    }
  };

  const toggleOnline = async (val: boolean) => {
    setIsOnline(val);
    setUpdating(true);
    try {
      const { error } = await supabase.rpc('fn_rider_set_online', { p_is_online: val });
      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
        setIsOnline(!val);
      } else if (val) {
        await loadAvailableJobs();
      } else {
        setJobs([]);
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
      setIsOnline(!val);
    } finally {
      setUpdating(false);
    }
  };

  const handleAcceptJob = async (orderId: number) => {
    try {
      setAcceptingId(orderId);
      const { error } = await supabase.rpc('fn_rider_accept_job', {
        p_order_id: orderId,
      });

      if (error) {
        Alert.alert('ไม่สามารถรับงานได้', error.message);
      } else {
        Alert.alert('รับงานสำเร็จ!', 'กรุณาเดินทางไปยังร้านอาหารเพื่อรับอาหาร', [
          {
            text: 'ไปที่หน้างานปัจจุบัน',
            onPress: () => router.push('/(rider)/active-job'),
          },
        ]);
        await loadAvailableJobs();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setAcceptingId(null);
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
            <Text style={styles.portalText}>ไรเดอร์</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              loadRiderStatus();
            }}
          >
            <Text style={{ fontSize: 18 }}>🔄</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.refreshBtn} onPress={signOut}>
            <Text style={{ fontSize: 18 }}>🚪</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadRiderStatus();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {/* Rider Online Switch Card */}
        <View style={styles.statusCard}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={styles.riderName}>{profile?.full_name || 'ไรเดอร์ Dumri'}</Text>
            <View style={styles.statusRow}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: isOnline ? '#22C55E' : '#71717A' },
                ]}
              />
              <Text
                style={[
                  styles.statusLabel,
                  { color: isOnline ? '#22C55E' : '#71717A' },
                ]}
              >
                {isOnline ? 'ออนไลน์ (พร้อมรับงานรอบตัว)' : 'ออฟไลน์ (พักการรับงาน)'}
              </Text>
            </View>
          </View>
          <Switch
            value={isOnline}
            onValueChange={toggleOnline}
            trackColor={{ false: '#3F3F46', true: '#854D0E' }}
            thumbColor={isOnline ? '#FACC15' : '#71717A'}
            disabled={updating}
          />
        </View>

        {/* Fairness Banner */}
        <View style={styles.infoBanner}>
          <Text style={styles.infoBannerTitle}>⭐ ค่าตอบแทนไรเดอร์ Dumri</Text>
          <Text style={styles.infoBannerText}>
            • รับค่าจัดส่งเต็มจำนวน 100% โดยไม่มีการหักค่าบริการ{'\n'}
            • โบนัสพิเศษสิ้นเดือน: ทุก 2 งานที่ยอดสั่งซื้อ ≥ 100 บาท รับเพิ่ม 1 บาท
          </Text>
        </View>

        {/* Available Jobs Header */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>🛵 งานส่งอาหารที่พร้อมรับ</Text>
          <Text style={styles.jobCountTag}>{jobs.length} งาน</Text>
        </View>

        {!isOnline ? (
          <View style={styles.offlineBox}>
            <Text style={{ fontSize: 44, marginBottom: 12 }}>😴</Text>
            <Text style={styles.offlineTitle}>คุณกำลังอยู่ในสถานะออฟไลน์</Text>
            <Text style={styles.offlineDesc}>
              เปิดสถานะ "พร้อมรับงาน" ด้านบนเพื่อเริ่มรับงานส่งอาหารในพื้นที่ของคุณ
            </Text>
          </View>
        ) : jobs.length === 0 ? (
          <View style={styles.offlineBox}>
            <Text style={{ fontSize: 44, marginBottom: 12 }}>📡</Text>
            <Text style={styles.offlineTitle}>ยังไม่มีงานอาหารพร้อมส่งในขณะนี้</Text>
            <Text style={styles.offlineDesc}>
              เมื่อร้านอาหารปรุงเสร็จและกดยืนยันพร้อมส่ง งานจะแสดงขึ้นที่นี่ทันที
            </Text>
          </View>
        ) : (
          jobs.map((job) => {
            const isAccepting = acceptingId === job.id;

            return (
              <View key={job.id} style={styles.jobCard}>
                <View style={styles.jobTopRow}>
                  <Text style={styles.shopName}>{job.shop_name}</Text>
                  <View style={styles.payoutBadge}>
                    <Text style={styles.payoutVal}>+{job.rider_payout} ฿</Text>
                    <Text style={styles.payoutSub}>ค่าส่ง 100%</Text>
                  </View>
                </View>

                <Text style={styles.shopAddress}>🏪 {job.shop_address}</Text>
                <Text style={styles.dropZone}>📍 ปลายทาง: {job.drop_zone}</Text>

                <View style={styles.jobMetaRow}>
                  <Text style={styles.jobMetaItem}>📏 ระยะทาง {job.distance_km} กม.</Text>
                  <Text style={styles.jobMetaItem}>🍱 {job.item_count} รายการ</Text>
                  <Text style={styles.jobMetaItem}>
                    {job.payment_method === 'cash' ? '💵 เงินสด' : '📱 โอนแล้ว'}
                  </Text>
                </View>

                <TouchableOpacity
                  style={[styles.acceptBtn, isAccepting && styles.acceptBtnDisabled]}
                  disabled={isAccepting}
                  onPress={() => handleAcceptJob(job.id)}
                >
                  {isAccepting ? (
                    <ActivityIndicator color="#000000" />
                  ) : (
                    <Text style={styles.acceptBtnText}>รับงานนี้ ({job.rider_payout} ฿) →</Text>
                  )}
                </TouchableOpacity>
              </View>
            );
          })
        )}

        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบไรเดอร์</Text>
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
  riderName: {
    color: '#FFFFFF',
    fontSize: 16,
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
    fontSize: 12,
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
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  jobCountTag: {
    backgroundColor: '#27272A',
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  offlineBox: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 32,
    borderWidth: 1,
    borderColor: '#222226',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  offlineTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  offlineDesc: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  jobCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 14,
  },
  jobTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  shopName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
    marginRight: 8,
  },
  payoutBadge: {
    backgroundColor: '#1E1B10',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#854D0E',
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignItems: 'center',
  },
  payoutVal: {
    color: '#FACC15',
    fontSize: 15,
    fontWeight: '900',
  },
  payoutSub: {
    color: '#CA8A04',
    fontSize: 9,
    fontWeight: '700',
  },
  shopAddress: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 4,
  },
  dropZone: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 10,
  },
  jobMetaRow: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#1A1A1E',
    marginBottom: 12,
  },
  jobMetaItem: {
    color: '#71717A',
    fontSize: 11,
    fontWeight: '600',
  },
  acceptBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  acceptBtnDisabled: {
    opacity: 0.6,
  },
  acceptBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  logoutButton: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#221212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    alignItems: 'center',
    marginTop: 10,
  },
  logoutText: {
    color: '#F87171',
    fontSize: 13,
    fontWeight: '800',
  },
});
