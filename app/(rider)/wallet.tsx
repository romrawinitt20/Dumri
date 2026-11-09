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
} from 'react-native';
import { supabase } from '../../src/lib/supabase';

type WalletTx = {
  id: number;
  order_id: number | null;
  transaction_type: string;
  amount: number;
  balance_after: number;
  description: string;
  created_at: string;
};

export default function RiderWalletScreen() {
  const [balance, setBalance] = useState(0);
  const [stats, setStats] = useState({
    today_earn: 0,
    today_jobs: 0,
    month_earn: 0,
    total_earn: 0,
    rating_avg: 5.0,
  });
  const [transactions, setTransactions] = useState<WalletTx[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    loadWalletData();
  }, []);

  const loadWalletData = async () => {
    try {
      // 1. Balance
      const { data: walletData } = await supabase.rpc('fn_rider_wallet_summary');
      if (walletData && walletData.length > 0) {
        setBalance(Number(walletData[0].balance) || 0);
      }

      // 2. Performance Stats
      const { data: statsData } = await supabase.rpc('fn_rider_stats');
      if (statsData && statsData.length > 0) {
        setStats({
          today_earn: Number(statsData[0].today_earn) || 0,
          today_jobs: Number(statsData[0].today_jobs) || 0,
          month_earn: Number(statsData[0].month_earn) || 0,
          total_earn: Number(statsData[0].total_earn) || 0,
          rating_avg: Number(statsData[0].rating_avg) || 5.0,
        });
      }

      // 3. Transactions
      const { data: txData } = await supabase.rpc('fn_rider_wallet_history', {
        p_limit: 30,
      });
      if (txData) {
        setTransactions(txData);
      }
    } catch (err: any) {
      console.warn('Error loading rider wallet:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>กระเป๋าเงินไรเดอร์</Text>
        <TouchableOpacity
          onPress={() => {
            setRefreshing(true);
            loadWalletData();
          }}
          style={styles.refreshBtn}
        >
          <Text style={{ fontSize: 18 }}>🔄</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลกระเป๋าเงิน...</Text>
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
                loadWalletData();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* Main Wallet Balance Card */}
          <View style={styles.balanceCard}>
            <Text style={styles.balanceLabel}>ยอดเงินคงเหลือในกระเป๋า (Wallet)</Text>
            <Text style={styles.balanceVal}>{balance.toFixed(2)} บาท</Text>
            <View style={styles.balanceNoteBox}>
              <Text style={styles.balanceNoteText}>
                💡 ใช้สำหรับตัดยอด GP จากออเดอร์เงินสดที่ต้องนำส่ง และรองรับการเติมเงินเข้าระบบ
              </Text>
            </View>
          </View>

          {/* Performance Stats */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>📊 สรุปรายได้และผลงาน</Text>
            <View style={styles.statsRow}>
              <View style={styles.statBox}>
                <Text style={styles.statVal}>{stats.today_jobs}</Text>
                <Text style={styles.statLbl}>งานสำเร็จวันนี้</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={[styles.statVal, { color: '#FACC15' }]}>
                  {stats.today_earn} ฿
                </Text>
                <Text style={styles.statLbl}>รายได้วันนี้</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statVal}>⭐ {stats.rating_avg.toFixed(1)}</Text>
                <Text style={styles.statLbl}>คะแนนรีวิว</Text>
              </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.secondaryStatsRow}>
              <View>
                <Text style={styles.subStatLabel}>รายได้เดือนนี้</Text>
                <Text style={styles.subStatVal}>{stats.month_earn} บาท</Text>
              </View>
              <View>
                <Text style={styles.subStatLabel}>รายได้สะสมทั้งหมด</Text>
                <Text style={styles.subStatVal}>{stats.total_earn} บาท</Text>
              </View>
            </View>
          </View>

          {/* Monthly Bonus Rule Card */}
          <View style={styles.bonusCard}>
            <Text style={styles.bonusTitle}>🎯 โบนัสพิเศษสิ้นเดือน</Text>
            <Text style={styles.bonusDesc}>
              ออเดอร์ยอดค่าอาหารตั้งแต่ 100 บาทขึ้นไป ทุกๆ 2 ออเดอร์ รับโบนัสเพิ่ม 1 บาท
              โดยระบบคำนวณและโอนจ่ายพร้อมรอบสิ้นเดือนอัตโนมัติ
            </Text>
          </View>

          {/* Transaction History */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>📜 ประวัติรายการในกระเป๋าเงิน</Text>
            {transactions.length === 0 ? (
              <View style={styles.emptyTxBox}>
                <Text style={styles.emptyTxText}>ยังไม่มีรายการเคลื่อนไหว</Text>
              </View>
            ) : (
              transactions.map((tx) => (
                <View key={tx.id} style={styles.txRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.txDesc}>{tx.description}</Text>
                    <Text style={styles.txTime}>
                      {new Date(tx.created_at).toLocaleString('th-TH', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text
                      style={[
                        styles.txAmount,
                        { color: tx.amount >= 0 ? '#4ADE80' : '#EF4444' },
                      ]}
                    >
                      {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} ฿
                    </Text>
                    <Text style={styles.txBalanceAfter}>
                      คงเหลือ {tx.balance_after} ฿
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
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
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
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
  balanceCard: {
    backgroundColor: '#16130B',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1.5,
    borderColor: '#854D0E',
    marginBottom: 16,
  },
  balanceLabel: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
  },
  balanceVal: {
    color: '#FACC15',
    fontSize: 28,
    fontWeight: '900',
    marginBottom: 10,
  },
  balanceNoteBox: {
    backgroundColor: '#1E1B10',
    padding: 10,
    borderRadius: 10,
  },
  balanceNoteText: {
    color: '#E4E4E7',
    fontSize: 11,
    lineHeight: 16,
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
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 12,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  statBox: {
    flex: 1,
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
  },
  statVal: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginBottom: 4,
  },
  statLbl: {
    color: '#71717A',
    fontSize: 10,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: '#1F1F23',
    marginVertical: 14,
  },
  secondaryStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  subStatLabel: {
    color: '#71717A',
    fontSize: 11,
    fontWeight: '700',
  },
  subStatVal: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginTop: 2,
  },
  bonusCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  bonusTitle: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 6,
  },
  bonusDesc: {
    color: '#A1A1AA',
    fontSize: 12,
    lineHeight: 18,
  },
  emptyTxBox: {
    padding: 20,
    alignItems: 'center',
  },
  emptyTxText: {
    color: '#71717A',
    fontSize: 13,
  },
  txRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1E',
  },
  txDesc: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  txTime: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
  },
  txAmount: {
    fontSize: 14,
    fontWeight: '800',
  },
  txBalanceAfter: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
  },
});
