import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, SafeAreaView, Platform } from 'react-native';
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
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Text style={styles.icon}>⏳</Text>
          </View>

          <Text style={styles.title}>อยู่ระหว่างการตรวจสอบ</Text>
          <View style={styles.roleBadge}>
            <Text style={styles.roleBadgeText}>บทบาท: {roleText}</Text>
          </View>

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
              <ActivityIndicator color="#000000" />
            ) : (
              <Text style={styles.refreshButtonText}>ตรวจเช็กสถานะการอนุมัติ</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
            <Text style={styles.logoutText}>ออกจากระบบ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  container: {
    flex: 1,
    backgroundColor: '#050505',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#121214',
    borderRadius: 20,
    padding: 26,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#222225',
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#1C1917',
    borderWidth: 1,
    borderColor: '#44403C',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  icon: {
    fontSize: 32,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  roleBadge: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginBottom: 16,
  },
  roleBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
  },
  description: {
    fontSize: 13,
    color: '#A1A1AA',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  tipBox: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 14,
    marginBottom: 24,
    width: '100%',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  tipText: {
    fontSize: 12,
    color: '#D4D4D8',
    lineHeight: 18,
  },
  refreshButton: {
    width: '100%',
    height: 50,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  refreshButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  logoutButton: {
    paddingVertical: 10,
  },
  logoutText: {
    color: '#71717A',
    fontSize: 13,
    fontWeight: '600',
  },
});
