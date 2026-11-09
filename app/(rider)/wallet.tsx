import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { supabase } from '../../src/lib/supabase';

export default function RiderWalletScreen() {
  const [balance, setBalance] = useState(0);
  const [stats, setStats] = useState({
    today_earn: 0,
    today_jobs: 0,
    month_earn: 0,
    rating_avg: 5.0,
  });

  useEffect(() => {
    async function loadWallet() {
      try {
        const { data: walletData } = await supabase.rpc('fn_rider_wallet_summary');
        if (walletData && walletData.length > 0) {
          setBalance(Number(walletData[0].balance) || 0);
        }

        const { data: statsData } = await supabase.rpc('fn_rider_stats');
        if (statsData && statsData.length > 0) {
          setStats({
            today_earn: Number(statsData[0].today_earn) || 0,
            today_jobs: Number(statsData[0].today_jobs) || 0,
            month_earn: Number(statsData[0].month_earn) || 0,
            rating_avg: Number(statsData[0].rating_avg) || 5.0,
          });
        }
      } catch (err) {
        console.error('Error loading wallet:', err);
      }
    }
    loadWallet();
  }, []);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.balanceCard}>
        <Text style={styles.balanceLabel}>ยอดเงินในกระเป๋า (Wallet)</Text>
        <Text style={styles.balanceVal}>{balance.toFixed(2)} บาท</Text>
        <Text style={styles.balanceNote}>
          💡 สำหรับหัก GP กรณีรับเงินสด และรับเงินโอนค่ารอบประจำวัน
        </Text>
      </View>

      <View style={styles.statsCard}>
        <Text style={styles.statsTitle}>ผลงานวันนี้</Text>
        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{stats.today_jobs}</Text>
            <Text style={styles.statLbl}>งานที่ส่งสำเร็จ</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{stats.today_earn} ฿</Text>
            <Text style={styles.statLbl}>รายได้วันนี้</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>⭐ {stats.rating_avg.toFixed(1)}</Text>
            <Text style={styles.statLbl}>คะแนนเฉลี่ย</Text>
          </View>
        </View>
      </View>

      <View style={styles.bonusCard}>
        <Text style={styles.bonusTitle}>🎯 โบนัสสะสมประจำเดือน</Text>
        <Text style={styles.bonusDesc}>
          ออเดอร์ค่าอาหาร $\ge$ 100 บาทขึ้นไป ทุกๆ 2 ออเดอร์ รับโบนัสพิเศษ 1 บาท (คำนวณและจ่ายสิ้นเดือน)
        </Text>
        <View style={styles.bonusProgressBox}>
          <Text style={styles.bonusAmount}>โบนัสสะสม: 0.00 บาท</Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  content: {
    padding: 16,
  },
  balanceCard: {
    backgroundColor: '#1E40AF',
    borderRadius: 20,
    padding: 24,
    marginBottom: 16,
    elevation: 3,
  },
  balanceLabel: {
    color: '#93C5FD',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  balanceVal: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '900',
    marginBottom: 12,
  },
  balanceNote: {
    color: '#BFDBFE',
    fontSize: 12,
    lineHeight: 18,
  },
  statsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    elevation: 2,
  },
  statsTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 16,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
  },
  statVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#2563EB',
    marginBottom: 4,
  },
  statLbl: {
    fontSize: 12,
    color: '#64748B',
  },
  bonusCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    elevation: 2,
  },
  bonusTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  bonusDesc: {
    fontSize: 13,
    color: '#64748B',
    lineHeight: 20,
    marginBottom: 12,
  },
  bonusProgressBox: {
    backgroundColor: '#EFF6FF',
    padding: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  bonusAmount: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1D4ED8',
  },
});
