import React, { useState } from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';

export default function RiderHomeScreen() {
  const { signOut } = useAuth();
  const [isOnline, setIsOnline] = useState(false);
  const [loading, setLoading] = useState(false);

  const toggleOnline = async (val: boolean) => {
    setIsOnline(val);
    setLoading(true);
    try {
      await supabase.rpc('fn_rider_set_online', { p_is_online: val });
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.onlineCard}>
        <View style={styles.onlineInfo}>
          <Text style={styles.onlineTitle}>สถานะพร้อมรับงาน</Text>
          <Text style={[styles.onlineSub, isOnline ? styles.onlineText : styles.offlineText]}>
            {isOnline ? '● ออนไลน์ (พร้อมรับงานส่งอาหาร)' : '○ ออฟไลน์ (พักการรับงาน)'}
          </Text>
        </View>
        <Switch
          value={isOnline}
          onValueChange={toggleOnline}
          trackColor={{ false: '#CBD5E1', true: '#BFDBFE' }}
          thumbColor={isOnline ? '#2563EB' : '#94A3B8'}
          disabled={loading}
        />
      </View>

      <View style={styles.jobsCard}>
        <Text style={styles.jobsHeader}>งานรอบตัวในขณะนี้</Text>
        {isOnline ? (
          <View style={styles.emptyJobs}>
            <Text style={styles.emptyIcon}>📡</Text>
            <Text style={styles.emptyTitle}>กำลังค้นหางานส่งอาหาร...</Text>
            <Text style={styles.emptyDesc}>เมื่อมีออเดอร์ใหม่ในพื้นที่ ระบบจะแจ้งเตือนพร้อมเวลานับถอยหลัง 30 วินาที</Text>
          </View>
        ) : (
          <View style={styles.emptyJobs}>
            <Text style={styles.emptyIcon}>😴</Text>
            <Text style={styles.emptyTitle}>คุณกำลังออฟไลน์</Text>
            <Text style={styles.emptyDesc}>เปิดสถานะ "พร้อมรับงาน" ด้านบนเพื่อเริ่มรับงานส่งอาหาร</Text>
          </View>
        )}
      </View>

      <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
        <Text style={styles.logoutText}>ออกจากระบบ</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    padding: 16,
  },
  onlineCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    elevation: 2,
  },
  onlineInfo: {
    flex: 1,
  },
  onlineTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  onlineSub: {
    fontSize: 13,
    fontWeight: '700',
  },
  onlineText: {
    color: '#2563EB',
  },
  offlineText: {
    color: '#94A3B8',
  },
  jobsCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 20,
    elevation: 2,
  },
  jobsHeader: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 16,
  },
  emptyJobs: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIcon: {
    fontSize: 44,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  emptyDesc: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    paddingHorizontal: 20,
    lineHeight: 18,
  },
  logoutButton: {
    height: 48,
    backgroundColor: '#FEE2E2',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '700',
  },
});
