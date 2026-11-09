import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';

export default function CustomerCartScreen() {
  const [distanceKm] = useState(2.5); // Example 2.5 km
  const [subtotal] = useState(180); // Example 180 THB (< 200 THB)

  // Calculate delivery fee: 1.90 - 3.90 km base is 25 THB
  const deliveryFee = 25;

  // Platform fee calculation (3-tier: <200 is 2 THB, 200-499 is 5 THB, >=500 is 7 THB)
  const getPlatformFee = (amount: number) => {
    if (amount < 200) return 2;
    if (amount < 500) return 5;
    return 7;
  };

  const platformFee = getPlatformFee(subtotal);
  const totalAmount = subtotal + deliveryFee + platformFee;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.cardHeader}>รายการในตะกร้า (ตัวอย่าง)</Text>
        <View style={styles.itemRow}>
          <Text style={styles.itemName}>1x ข้าวกะเพราหมูกรอบไข่ดาว</Text>
          <Text style={styles.itemPrice}>70 บาท</Text>
        </View>
        <View style={styles.itemRow}>
          <Text style={styles.itemName}>1x ต้มยำกุ้งน้ำข้น</Text>
          <Text style={styles.itemPrice}>80 บาท</Text>
        </View>
        <View style={styles.itemRow}>
          <Text style={styles.itemName}>1x ชาไทยเย็น หวานน้อย</Text>
          <Text style={styles.itemPrice}>30 บาท</Text>
        </View>
      </View>

      <View style={styles.pricingCard}>
        <Text style={styles.pricingHeader}>สรุปยอดรวมค่าใช้จ่าย</Text>

        <View style={styles.calcRow}>
          <Text style={styles.calcLabel}>ค่าอาหารรวม (Subtotal)</Text>
          <Text style={styles.calcVal}>{subtotal} บาท</Text>
        </View>

        <View style={styles.calcRow}>
          <Text style={styles.calcLabel}>ค่าส่ง ({distanceKm} กม.)</Text>
          <Text style={styles.calcVal}>{deliveryFee} บาท</Text>
        </View>

        <View style={styles.calcRow}>
          <View style={styles.labelWithBadge}>
            <Text style={styles.calcLabel}>ค่าธรรมเนียมระบบ</Text>
            <Text style={styles.tierBadge}>ต่ำกว่า 200 บ.</Text>
          </View>
          <Text style={styles.calcVal}>{platformFee} บาท</Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>ยอดรวมที่ต้องชำระ</Text>
          <Text style={styles.totalVal}>{totalAmount} บาท</Text>
        </View>
      </View>

      <TouchableOpacity style={styles.checkoutButton}>
        <Text style={styles.checkoutText}>ดำเนินการสั่งอาหาร</Text>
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
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
  },
  cardHeader: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  itemName: {
    fontSize: 14,
    color: '#334155',
  },
  itemPrice: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  pricingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 24,
    elevation: 2,
  },
  pricingHeader: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12,
  },
  calcRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  calcLabel: {
    fontSize: 14,
    color: '#64748B',
  },
  labelWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tierBadge: {
    fontSize: 10,
    fontWeight: '700',
    color: '#16A34A',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginLeft: 6,
  },
  calcVal: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  divider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 12,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  totalVal: {
    fontSize: 20,
    fontWeight: '900',
    color: '#E11D48',
  },
  checkoutButton: {
    height: 52,
    backgroundColor: '#E11D48',
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  checkoutText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
