import React from 'react';
import { View, Text, StyleSheet, SafeAreaView, Platform } from 'react-native';

export default function CustomerOrdersScreen() {
  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>คำสั่งซื้อของฉัน</Text>
      </View>
      <View style={styles.container}>
        <View style={styles.emptyIconCircle}>
          <Text style={styles.icon}>📋</Text>
        </View>
        <Text style={styles.title}>ไม่มีคำสั่งซื้อในขณะนี้</Text>
        <Text style={styles.subtitle}>
          เมื่อคุณสั่งซื้ออาหาร สถานะการเตรียมและการจัดส่งของไรเดอร์จะแสดงที่นี่แบบเรียลไทม์
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
  },
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyIconCircle: {
    width: 80,
    height: 80,
    borderRadius: 24,
    backgroundColor: '#18181B',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  icon: {
    fontSize: 36,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 13,
    color: '#71717A',
    textAlign: 'center',
    lineHeight: 20,
  },
});
