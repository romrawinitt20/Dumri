import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function AdminVerifyScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.icon}>🔍</Text>
      <Text style={styles.title}>ตรวจสอบและอนุมัติ</Text>
      <Text style={styles.subtitle}>
        ตรวจสอบเอกสารบัตรประชาชน ใบขับขี่ บัญชีธนาคาร และสลิปการโอนเงินของลูกค้า
      </Text>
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
