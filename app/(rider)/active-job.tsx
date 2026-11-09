import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function RiderActiveJobScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.icon}>🧭</Text>
      <Text style={styles.title}>ไม่มีงานจัดส่งที่กำลังดำเนินการ</Text>
      <Text style={styles.subtitle}>เมื่อคุณกดรับงาน ข้อมูลร้านค้า แผนที่ GPS และข้อมูลลูกค้าจะแสดงที่นี่</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  icon: {
    fontSize: 48,
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 20,
  },
});
