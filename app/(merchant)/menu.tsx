import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';

export default function MerchantMenuScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.icon}>📜</Text>
      <Text style={styles.title}>รายการเมนูอาหาร</Text>
      <Text style={styles.subtitle}>เพิ่ม แก้ไข หรือกำหนดสถานะอาหารหมด</Text>
      <TouchableOpacity style={styles.addButton}>
        <Text style={styles.addButtonText}>+ เพิ่มเมนูใหม่</Text>
      </TouchableOpacity>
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
    marginBottom: 24,
  },
  addButton: {
    paddingHorizontal: 20,
    height: 48,
    backgroundColor: '#EA580C',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
