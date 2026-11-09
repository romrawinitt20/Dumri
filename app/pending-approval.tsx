import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';

export default function PendingApprovalScreen() {
  const { profile, refreshProfile, signOut } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();

  const handleCheckStatus = async () => {
    setRefreshing(true);
    await refreshProfile();
    setRefreshing(false);

    if (profile?.status === 'active') {
      if (profile.role === 'merchant') router.replace('/(merchant)');
      else if (profile.role === 'rider') router.replace('/(rider)');
    }
  };

  const roleText = profile?.role === 'merchant' ? 'ร้านอาหาร' : 'ไรเดอร์ส่งอาหาร';

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.iconCircle}>
          <Text style={styles.icon}>⏳</Text>
        </View>

        <Text style={styles.title}>อยู่ระหว่างการตรวจสอบ</Text>
        <Text style={styles.roleBadge}>บทบาท: {roleText}</Text>

        <Text style={styles.description}>
          บัญชีของคุณได้รับการลงทะเบียนเรียบร้อยแล้ว ขณะนี้เจ้าหน้าที่ผู้ดูแลระบบ (Admin)
          กำลังตรวจสอบข้อมูลและเอกสารเพื่อความปลอดภัยและมาตรฐานของระบบ
        </Text>

        <View style={styles.tipBox}>
          <Text style={styles.tipText}>
            💡 เมื่อได้รับการอนุมัติแล้ว คุณจะสามารถเข้าใช้งานระบบและเริ่มรับออเดอร์/งานส่งอาหารได้ทันที
          </Text>
        </View>

        <TouchableOpacity
          style={styles.refreshButton}
          onPress={handleCheckStatus}
          disabled={refreshing}
        >
          {refreshing ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.refreshButtonText}>ตรวจเช็กสถานะการอนุมัติ</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
  },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  icon: {
    fontSize: 34,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
  },
  roleBadge: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D97706',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginBottom: 16,
  },
  description: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 20,
  },
  tipBox: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 12,
    marginBottom: 24,
    width: '100%',
  },
  tipText: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 18,
  },
  refreshButton: {
    width: '100%',
    height: 48,
    backgroundColor: '#E11D48',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  refreshButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  logoutButton: {
    paddingVertical: 10,
  },
  logoutText: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '600',
  },
});
