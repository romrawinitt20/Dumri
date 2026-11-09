import React, { useState } from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';

export default function MerchantHomeScreen() {
  const { profile, signOut } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const toggleOpen = async (value: boolean) => {
    setIsOpen(value);
    setLoading(true);
    try {
      await supabase.rpc('fn_merchant_set_open', { p_is_open: value });
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.storeStatusCard}>
        <View style={styles.statusInfo}>
          <Text style={styles.storeTitle}>สถานะเปิด-ปิดร้าน</Text>
          <Text style={[styles.statusSub, isOpen ? styles.openText : styles.closedText]}>
            {isOpen ? '● กำลังเปิดรับออเดอร์' : '○ ปิดร้านชั่วคราว'}
          </Text>
        </View>
        <Switch
          value={isOpen}
          onValueChange={toggleOpen}
          trackColor={{ false: '#CBD5E1', true: '#FED7AA' }}
          thumbColor={isOpen ? '#EA580C' : '#94A3B8'}
          disabled={loading}
        />
      </View>

      <View style={styles.statsCard}>
        <Text style={styles.statsHeader}>สรุปยอดขายวันนี้ (ตัวอย่าง)</Text>
        <View style={styles.statsGrid}>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>0</Text>
            <Text style={styles.statLbl}>ออเดอร์ทั้งหมด</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>0 ฿</Text>
            <Text style={styles.statLbl}>ยอดขายรวม</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>0 ฿</Text>
            <Text style={styles.statLbl}>ยอดเงินสุทธิหลังหัก GP</Text>
          </View>
        </View>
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
  storeStatusCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    elevation: 2,
  },
  statusInfo: {
    flex: 1,
  },
  storeTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  statusSub: {
    fontSize: 14,
    fontWeight: '700',
  },
  openText: {
    color: '#16A34A',
  },
  closedText: {
    color: '#94A3B8',
  },
  statsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 24,
    elevation: 2,
  },
  statsHeader: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 16,
  },
  statsGrid: {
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
    color: '#EA580C',
    marginBottom: 4,
  },
  statLbl: {
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
  },
  logoutButton: {
    height: 48,
    backgroundColor: '#FEE2E2',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 'auto',
  },
  logoutText: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '700',
  },
});
