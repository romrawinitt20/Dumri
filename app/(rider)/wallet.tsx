import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { DemoStore, type DemoOrder } from '../../src/services/demoStore';
import {
  WithdrawalService,
  WithdrawalRequest,
} from '../../src/services/withdrawalService';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';

type PeriodType = 'today' | 'month' | 'all';

export default function RiderWalletScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const [period, setPeriod] = useState<PeriodType>('today');
  const [balance, setBalance] = useState(1480);
  const [completedJobs, setCompletedJobs] = useState<DemoOrder[]>([]);
  const [riderWithdrawals, setRiderWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Withdraw modal
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    loadWalletData();

    const unsubOrders = DemoStore.subscribeOrders(() => {
      loadWalletData();
    });

    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      loadWalletData();
    });

    return () => {
      unsubOrders();
      unsubWithdrawals();
    };
  }, [profile]);

  const loadWalletData = async () => {
    try {
      setLoading(true);
      const riderId = profile?.id || 1;

      // 1. Load Balance for THIS Rider
      const bal = await DemoStore.getRiderWalletBalance(riderId);
      setBalance(bal);

      // 2. Load Completed Jobs for ONLY this Rider
      const allOrders = await DemoStore.getOrders();
      const riderJobs = allOrders.filter(
        (o) => o.rider_id === riderId && o.status === 'delivered'
      );
      setCompletedJobs(riderJobs);

      // 3. Load Withdrawal Requests for THIS Rider
      const wList = await WithdrawalService.getAllRequests({
        requester_type: 'rider',
        requester_id: riderId,
      });
      setRiderWithdrawals(wList);
    } catch (err: any) {
      console.warn('Error loading rider wallet:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Filter completed jobs by period
  const now = new Date();
  const filteredJobs = completedJobs.filter((job) => {
    const jobDate = new Date(job.completed_at || job.placed_at);
    if (period === 'today') {
      return jobDate.toDateString() === now.toDateString();
    }
    if (period === 'month') {
      return (
        jobDate.getMonth() === now.getMonth() &&
        jobDate.getFullYear() === now.getFullYear()
      );
    }
    return true;
  });

  // Calculate earnings
  const deliveryEarnings = filteredJobs.reduce((sum, j) => sum + j.rider_payout, 0);
  // Bonus: 1 THB per 2 qualifying orders (subtotal >= 100 THB)
  const qualifyingOrders = filteredJobs.filter((j) => j.subtotal >= 100).length;
  const bonusEarnings = Math.floor(qualifyingOrders / 2);
  const totalEarnings = deliveryEarnings + bonusEarnings;

  const handleWithdraw = async () => {
    const num = Number(withdrawAmount);
    if (isNaN(num) || num <= 0) {
      Alert.alert('จำนวนเงินไม่ถูกต้อง', 'กรุณาระบุจำนวนเงินที่ต้องการถอน');
      return;
    }
    if (num > balance) {
      Alert.alert('ยอดเงินไม่เพียงพอ', `ยอดเงินพร้อมถอนของคุณคือ ฿${balance.toLocaleString()}`);
      return;
    }

    try {
      setWithdrawing(true);
      const riderId = profile?.id || 1;
      const newReq = await WithdrawalService.createWithdrawalRequest({
        requester_type: 'rider',
        requester_id: riderId,
        requester_name: profile?.full_name || 'กิตติพงษ์ ว่องไว',
        requester_phone: profile?.phone || '085-555-5555',
        vehicle_plate: '1กข-9999 กทม.',
        amount: num,
        bank_name: 'พร้อมเพย์ (PromptPay)',
        account_number: '085-555-5555',
        account_holder_name: profile?.full_name || 'นายกิตติพงษ์ ว่องไว',
      });

      const newBal = await DemoStore.getRiderWalletBalance(riderId);
      const updatedList = await WithdrawalService.getAllRequests({
        requester_type: 'rider',
        requester_id: riderId,
      });
      setBalance(newBal);
      setRiderWithdrawals(updatedList);
      setShowWithdrawModal(false);
      setWithdrawAmount('');
      Alert.alert(
        'แจ้งถอนเงินสำเร็จ!',
        `ระบบส่งคำขอถอนเงินจำนวน ฿${num.toLocaleString()} ไปยังแอดมินแล้ว (รหัสคำขอ: ${newReq.id})\n\nระบบจะแจ้งเตือนหน้าแอดมินเพื่อทำการโอนเงินตามยอดถอนเข้าบัญชีของคุณ (ไม่ใช้การโอนตามรอบ)`
      );
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setWithdrawing(false);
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
          <View>
            <Text style={styles.headerTitle}>สรุปผลงาน & กระเป๋าเงิน</Text>
            <Text style={styles.riderSub}>
              {profile?.full_name || 'กิตติพงษ์ ว่องไว'} (ไรเดอร์)
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => router.push('/(rider)')}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักไรเดอร์"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setRefreshing(true);
              loadWalletData();
            }}
            style={styles.refreshBtn}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#FFFFFF" />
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
              loadWalletData();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {/* Available Balance Hero Card */}
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>ยอดเงินพร้อมถอนในกระเป๋า (Wallet Balance)</Text>
          <Text style={styles.balanceAmount}>฿{balance.toLocaleString()}</Text>

          <View style={styles.guaranteeBadge}>
            <Text style={styles.guaranteeText}>
              🛡️ ค่ารอบ 100% เป็นของไรเดอร์เต็มจำนวน ไม่หักค่าหัวคิว
            </Text>
          </View>

          <TouchableOpacity
            style={styles.withdrawBtn}
            onPress={() => setShowWithdrawModal(true)}
            activeOpacity={0.85}
          >
            <Text style={styles.withdrawBtnText}>💸 แจ้งถอนเงินเข้าบัญชี (ตามยอดถอนจริง)</Text>
          </TouchableOpacity>
        </View>

        {/* Period Selector Tabs */}
        <View style={styles.periodRow}>
          <TouchableOpacity
            style={[styles.periodTab, period === 'today' && styles.periodTabActive]}
            onPress={() => setPeriod('today')}
          >
            <Text style={[styles.periodText, period === 'today' && styles.periodTextActive]}>
              วันนี้
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.periodTab, period === 'month' && styles.periodTabActive]}
            onPress={() => setPeriod('month')}
          >
            <Text style={[styles.periodText, period === 'month' && styles.periodTextActive]}>
              เดือนนี้ (พ.ย.)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.periodTab, period === 'all' && styles.periodTabActive]}
            onPress={() => setPeriod('all')}
          >
            <Text style={[styles.periodText, period === 'all' && styles.periodTextActive]}>
              ทั้งหมด
            </Text>
          </TouchableOpacity>
        </View>

        {/* Performance Metrics Grid */}
        <View style={styles.statsGrid}>
          {/* Deliveries Count */}
          <View style={styles.statCard}>
            <View style={{ marginBottom: 6 }}>
              <TabIcon name="scooter" size={24} color="#FFFFFF" />
            </View>
            <Text style={styles.statLabel}>รอบวิ่งส่งสำเร็จ</Text>
            <Text style={styles.statVal}>{filteredJobs.length} รอบ</Text>
            <Text style={styles.statSub}>100% สำเร็จ</Text>
          </View>

          {/* Delivery Fee Earnings */}
          <View style={styles.statCard}>
            <View style={{ marginBottom: 6 }}>
              <TabIcon name="wallet" size={24} color="#4ADE80" />
            </View>
            <Text style={styles.statLabel}>รายได้ค่ารอบ (100%)</Text>
            <Text style={[styles.statVal, { color: '#4ADE80' }]}>
              ฿{deliveryEarnings.toLocaleString()}
            </Text>
            <Text style={styles.statSub}>รับเต็มไม่มีหัก</Text>
          </View>

          {/* Bonus Earnings */}
          <View style={styles.statCard}>
            <View style={{ marginBottom: 6 }}>
              <TabIcon name="star" size={24} color="#FACC15" />
            </View>
            <Text style={styles.statLabel}>โบนัสสะสม</Text>
            <Text style={[styles.statVal, { color: '#4ADE80' }]}>+฿{bonusEarnings}</Text>
            <Text style={styles.statSub}>1฿ ต่อ 2 งาน</Text>
          </View>
        </View>

        {/* Job History List */}
        <View style={styles.historySection}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
            <TabIcon name="orders" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.sectionTitle}>
              ประวัติการรับงาน ({filteredJobs.length} งาน)
            </Text>
          </View>

          {filteredJobs.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ยังไม่มีประวัติการส่งงานในช่วงเวลานี้</Text>
            </View>
          ) : (
            filteredJobs.map((job) => (
              <View key={job.id} style={styles.jobCard}>
                <View style={styles.jobTopRow}>
                  <View>
                    <Text style={styles.jobOrderNo}>#{job.order_no}</Text>
                    <Text style={styles.jobTime}>
                      {new Date(job.placed_at).toLocaleDateString('th-TH')}{' '}
                      {new Date(job.placed_at).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      น.
                    </Text>
                  </View>
                  <View style={styles.payoutBadge}>
                    <Text style={styles.payoutText}>+฿{job.rider_payout}</Text>
                  </View>
                </View>

                <View style={styles.jobRouteBox}>
                  <View style={styles.routeItem}>
                    <TabIcon name="shop" size={16} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.routeText} numberOfLines={1}>
                      {job.shop_name} ({job.shop_address})
                    </Text>
                  </View>
                  <View style={styles.routeItem}>
                    <TabIcon name="navigation" size={16} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.routeText} numberOfLines={1}>
                      {job.delivery_address}
                    </Text>
                  </View>
                </View>

                <View style={styles.jobMetaRow}>
                  <Text style={styles.metaLabel}>ระยะทาง: {job.distance_km} กม.</Text>
                  <Text style={styles.metaLabel}>
                    ยอดอาหาร: ฿{job.subtotal} ({job.payment_method === 'cash' ? 'เงินสด' : 'พร้อมเพย์'})
                  </Text>
                  <Text style={[styles.metaLabel, { color: '#4ADE80', fontWeight: '800' }]}>
                    สถานะ: ส่งสำเร็จ
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>

        {/* Withdrawal Requests Section (On-demand payout) */}
        <View style={styles.historySection}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 18 }}>💸</Text>
              <Text style={styles.sectionTitle}>รายการแจ้งถอนเงิน (โอนตามยอด)</Text>
            </View>
            <View style={styles.onDemandPill}>
              <Text style={styles.onDemandPillText}>ไม่ใช้การโอนตามรอบ</Text>
            </View>
          </View>

          {riderWithdrawals.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ยังไม่มีรายการแจ้งถอนเงิน</Text>
              <Text style={[styles.emptyText, { fontSize: 11, color: '#71717A', marginTop: 4 }]}>
                เมื่อคุณกดแจ้งถอนเงิน รายการจะแสดงที่นี่และแจ้งเตือนแอดมินเพื่อทำการโอนทันที
              </Text>
            </View>
          ) : (
            riderWithdrawals.map((req) => (
              <View key={req.id} style={styles.withdrawalCard}>
                <View style={styles.withdrawalCardTop}>
                  <View>
                    <Text style={styles.withdrawalIdText}>รหัสคำขอ: {req.id}</Text>
                    <Text style={styles.withdrawalDateText}>
                      {new Date(req.created_at).toLocaleDateString('th-TH')}{' '}
                      {new Date(req.created_at).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      น.
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.riderStatusBadge,
                      req.status === 'pending'
                        ? styles.riderStatusPending
                        : req.status === 'completed'
                        ? styles.riderStatusCompleted
                        : styles.riderStatusRejected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.riderStatusBadgeText,
                        req.status === 'pending'
                          ? styles.riderStatusTextPending
                          : req.status === 'completed'
                          ? styles.riderStatusTextCompleted
                          : styles.riderStatusTextRejected,
                      ]}
                    >
                      {req.status === 'pending'
                        ? '⏳ รอแอดมินโอนเงิน'
                        : req.status === 'completed'
                        ? '✅ โอนเงินแล้ว'
                        : '❌ ปฏิเสธคำขอ'}
                    </Text>
                  </View>
                </View>

                <View style={styles.withdrawalCardBody}>
                  <Text style={styles.withdrawalAmtText}>฿{req.amount.toLocaleString()}</Text>
                  <Text style={styles.withdrawalAccountText}>
                    เข้า: {req.bank_name} ({req.account_number})
                  </Text>
                </View>

                {req.status === 'completed' && (
                  <View style={styles.completedRefBanner}>
                    <Text style={styles.completedRefBannerText}>
                      🧾 รหัสอ้างอิง: {req.transfer_ref || 'TRF-SUCCESS'}
                    </Text>
                    {req.admin_note && (
                      <Text style={styles.completedRefNoteText}>{req.admin_note}</Text>
                    )}
                  </View>
                )}

                {req.status === 'rejected' && (
                  <View style={styles.rejectedBanner}>
                    <Text style={styles.rejectedBannerText}>
                      ⚠️ เหตุผล: {req.reject_reason || 'ข้อมูลไม่ถูกต้อง คืนเงินเข้ากระเป๋าแล้ว'}
                    </Text>
                  </View>
                )}
              </View>
            ))
          )}
        </View>

        {/* Logout Section */}
        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Withdrawal Modal */}
      <Modal visible={showWithdrawModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>แจ้งถอนเงินเข้าบัญชี (ตามยอดถอนจริง)</Text>
            <Text style={styles.modalSub}>
              แจ้งถอนตามยอดที่ต้องการ ระบบจะแจ้งเตือนแอดมินทันทีเพื่อทำการโอนเงินตามยอดถอนเข้าบัญชีของคุณ (ไม่ใช้การโอนตามรอบ)
            </Text>

            <View style={styles.bankAccountCard}>
              <Text style={styles.bankName}>พร้อมเพย์ (PromptPay)</Text>
              <Text style={styles.bankNo}>085-555-5555 • นายกิตติพงษ์ ว่องไว</Text>
              <Text style={styles.bankLimit}>ยอดที่ถอนได้สูงสุด: ฿{balance.toLocaleString()}</Text>
            </View>

            <Text style={styles.inputLabel}>ระบุจำนวนเงินที่ต้องการถอน (บาท)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น 500"
              placeholderTextColor="#71717A"
              keyboardType="number-pad"
              value={withdrawAmount}
              onChangeText={setWithdrawAmount}
              autoFocus
            />

            <View style={styles.quickAmountRow}>
              {[300, 500, 1000, balance].map((amt, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={styles.quickAmtBtn}
                  onPress={() => setWithdrawAmount(String(amt))}
                >
                  <Text style={styles.quickAmtText}>
                    {amt === balance ? 'ทั้งหมด' : `฿${amt}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowWithdrawModal(false)}
                disabled={withdrawing}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleWithdraw}
                disabled={withdrawing}
              >
                {withdrawing ? (
                  <ActivityIndicator color="#000000" size="small" />
                ) : (
                  <Text style={styles.modalConfirmText}>ยืนยันส่งคำขอถอนเงิน</Text>
                )}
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
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  riderSub: {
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
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  balanceCard: {
    backgroundColor: '#121214',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  balanceLabel: {
    fontSize: 14,
    color: '#E4E4E7',
    fontWeight: '700',
    marginBottom: 6,
  },
  balanceAmount: {
    fontSize: 38,
    fontWeight: '900',
    color: '#4ADE80',
    letterSpacing: 1,
    marginBottom: 10,
  },
  guaranteeBadge: {
    backgroundColor: '#1C1917',
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 100,
    borderWidth: 1,
    borderColor: '#78350F',
    marginBottom: 16,
  },
  guaranteeText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  withdrawBtn: {
    width: '100%',
    height: 50,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  withdrawBtnText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
  periodRow: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  periodTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
  },
  periodTabActive: {
    backgroundColor: '#FACC15',
  },
  periodText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  periodTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 20,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
  },
  statIcon: {
    fontSize: 26,
    marginBottom: 6,
  },
  statLabel: {
    fontSize: 13,
    color: '#E4E4E7',
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 6,
  },
  statVal: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  statSub: {
    fontSize: 12,
    color: '#A1A1AA',
    fontWeight: '600',
  },
  historySection: {
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 0,
  },
  emptyBox: {
    padding: 28,
    backgroundColor: '#121214',
    borderRadius: 14,
    alignItems: 'center',
  },
  emptyText: {
    color: '#A1A1AA',
    fontSize: 14,
    fontWeight: '600',
  },
  jobCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  jobTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  jobOrderNo: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FACC15',
  },
  jobTime: {
    fontSize: 13,
    color: '#A1A1AA',
    marginTop: 3,
    fontWeight: '500',
  },
  payoutBadge: {
    backgroundColor: '#0F3019',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  payoutText: {
    color: '#4ADE80',
    fontSize: 16,
    fontWeight: '900',
  },
  jobRouteBox: {
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 12,
    gap: 8,
    marginBottom: 12,
  },
  routeItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  routeIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  routeText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#F4F4F5',
    flex: 1,
  },
  jobMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#222225',
  },
  metaLabel: {
    fontSize: 13,
    color: '#D4D4D8',
    fontWeight: '600',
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
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  modalSub: {
    fontSize: 12,
    color: '#71717A',
    marginBottom: 14,
  },
  bankAccountCard: {
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 14,
    gap: 3,
  },
  bankName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#22C55E',
  },
  bankNo: {
    fontSize: 12,
    color: '#D4D4D8',
  },
  bankLimit: {
    fontSize: 11,
    color: '#FACC15',
    marginTop: 2,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D4D4D8',
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: '#1A1A1D',
    borderWidth: 1,
    borderColor: '#2E2E34',
    borderRadius: 12,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 12,
  },
  quickAmountRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 18,
  },
  quickAmtBtn: {
    flex: 1,
    backgroundColor: '#1F1F24',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2E2E34',
  },
  quickAmtText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E4E4E7',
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
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 14,
  },
  logoutButton: {
    marginTop: 24,
    marginBottom: 20,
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
  onDemandPill: {
    backgroundColor: 'rgba(250, 204, 21, 0.12)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  onDemandPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FACC15',
  },
  withdrawalCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 14,
    marginBottom: 10,
  },
  withdrawalCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  withdrawalIdText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  withdrawalDateText: {
    fontSize: 10,
    color: '#71717A',
    marginTop: 2,
  },
  riderStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  riderStatusPending: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  riderStatusCompleted: {
    backgroundColor: 'rgba(74, 222, 128, 0.15)',
    borderWidth: 1,
    borderColor: '#4ADE80',
  },
  riderStatusRejected: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  riderStatusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  riderStatusTextPending: {
    color: '#FACC15',
  },
  riderStatusTextCompleted: {
    color: '#4ADE80',
  },
  riderStatusTextRejected: {
    color: '#EF4444',
  },
  withdrawalCardBody: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    backgroundColor: '#121214',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  withdrawalAmtText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FACC15',
  },
  withdrawalAccountText: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  completedRefBanner: {
    marginTop: 8,
    backgroundColor: 'rgba(74, 222, 128, 0.08)',
    borderRadius: 6,
    padding: 8,
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.25)',
  },
  completedRefBannerText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4ADE80',
  },
  completedRefNoteText: {
    fontSize: 10,
    color: '#A1A1AA',
    marginTop: 2,
  },
  rejectedBanner: {
    marginTop: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderRadius: 6,
    padding: 8,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
  },
  rejectedBannerText: {
    fontSize: 11,
    color: '#EF4444',
    fontWeight: '700',
  },
});
