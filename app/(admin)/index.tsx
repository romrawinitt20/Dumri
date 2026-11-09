import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';

export default function AdminDashboardScreen() {
  const { signOut } = useAuth();
  const [stats, setStats] = useState({
    today_orders: 0,
    today_gmv: 0,
    today_revenue: 0,
    online_riders: 0,
    open_merchants: 0,
    pending_approvals: 0,
    unpaid_slips: 0,
  });

  useEffect(() => {
    async function fetchStats() {
      try {
        const { data, error } = await supabase.rpc('fn_admin_stats');
        if (!error && data && data.length > 0) {
          setStats(data[0]);
        }
      } catch (err) {
        console.error('Error fetching admin stats:', err);
      }
    }
    fetchStats();
  }, []);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.alertCard}>
        <Text style={styles.alertHeader}>รายการที่ต้องดำเนินการ</Text>
        <View style={styles.alertRow}>
          <Text style={styles.alertLabel}>ผู้ใช้รออนุมัติ (ร้านค้า/ไรเดอร์):</Text>
          <Text style={styles.alertBadge}>{stats.pending_approvals} รายการ</Text>
        </View>
        <View style={styles.alertRow}>
          <Text style={styles.alertLabel}>สลิปโอนเงินรอการตรวจสอบ:</Text>
          <Text style={styles.alertBadge}>{stats.unpaid_slips} รายการ</Text>
        </View>
      </View>

      <Text style={styles.sectionTitle}>สถิติภาพรวมวันนี้</Text>
      <View style={styles.statsGrid}>
        <View style={styles.statCard}>
          <Text style={styles.statVal}>{stats.today_orders}</Text>
          <Text style={styles.statLabel}>ออเดอร์วันนี้</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statVal}>{Number(stats.today_gmv).toFixed(0)} ฿</Text>
          <Text style={styles.statLabel}>ยอดขายรวม (GMV)</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statVal}>{Number(stats.today_revenue).toFixed(0)} ฿</Text>
          <Text style={styles.statLabel}>รายได้บริษัท (GP+ค่าระบบ)</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statVal}>{stats.online_riders}</Text>
          <Text style={styles.statLabel}>ไรเดอร์ออนไลน์</Text>
        </View>
      </View>

      <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
        <Text style={styles.logoutText}>ออกจากระบบ</Text>
      </TouchableOpacity>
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
  alertCard: {
    backgroundColor: '#FAF5FF',
    borderWidth: 1.5,
    borderColor: '#E9D5FF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  alertHeader: {
    fontSize: 15,
    fontWeight: '800',
    color: '#6B21A8',
    marginBottom: 12,
  },
  alertRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  alertLabel: {
    fontSize: 13,
    color: '#4C1D95',
  },
  alertBadge: {
    fontSize: 13,
    fontWeight: '800',
    color: '#7C3AED',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  statCard: {
    width: '48%',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
  },
  statVal: {
    fontSize: 22,
    fontWeight: '900',
    color: '#7C3AED',
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 12,
    color: '#64748B',
  },
  logoutButton: {
    height: 48,
    backgroundColor: '#FEE2E2',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  logoutText: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '700',
  },
});
