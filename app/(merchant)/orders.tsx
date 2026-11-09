import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function MerchantOrdersScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.icon}>🔔</Text>
      <Text style={styles.title}>ไม่มีออเดอร์ใหม่ในขณะนี้</Text>
      <Text style={styles.subtitle}>เมื่อลูกค้าสั่งอาหาร รายการจะแจ้งเตือนที่นี่ทันที</Text>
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
  },
  subtitle: {
    fontSize: 14,
    color: '#94A3B8',
  },
});
