import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, SafeAreaView, Platform } from 'react-native';
import { useRouter } from 'expo-router';

export default function CustomerCartScreen() {
  const router = useRouter();
  const [distanceKm] = useState(2.5);
  const [subtotal] = useState(180); // < 200 THB

  // Delivery fee for 2.5 km: 25 THB
  const deliveryFee = 25;

  // Newly approved 3-tier platform fee: <200 is 2 THB, 200-499 is 5 THB, >=500 is 7 THB
  const getPlatformFee = (amount: number) => {
    if (amount < 200) return 2;
    if (amount < 500) return 5;
    return 7;
  };

  const platformFee = getPlatformFee(subtotal);
  const totalAmount = subtotal + deliveryFee + platformFee;

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backText}>← กลับ</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>ตะกร้าอาหาร</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Restaurant Header */}
        <View style={styles.shopHeader}>
          <View style={styles.shopLogo}>
            <Text style={{ fontSize: 20 }}>🍜</Text>
          </View>
          <View>
            <Text style={styles.shopName}>เส้น • สาย • ดึก</Text>
            <Text style={styles.shopSub}>ระยะทางจัดส่ง {distanceKm} กม.</Text>
          </View>
        </View>

        {/* Cart Items */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>รายการอาหารที่เลือก</Text>
          <View style={styles.itemRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemName}>1x บะหมี่ต้มยำหมูกรอบพิเศษ</Text>
              <Text style={styles.itemOption}>+ ไข่ต้มยางมะตูม, เส้นเหนียวนุ่ม</Text>
            </View>
            <Text style={styles.itemPrice}>80 ฿</Text>
          </View>

          <View style={styles.itemRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemName}>1x เกี๊ยวหมูทอดกรอบ</Text>
              <Text style={styles.itemOption}>น้ำจิ้มบ๊วยสูตรเด็ด</Text>
            </View>
            <Text style={styles.itemPrice}>65 ฿</Text>
          </View>

          <View style={styles.itemRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemName}>1x ชาดำเย็น มะนาวสด</Text>
              <Text style={styles.itemOption}>หวาน 50%</Text>
            </View>
            <Text style={styles.itemPrice}>35 ฿</Text>
          </View>
        </View>

        {/* Pricing Summary */}
        <View style={styles.pricingCard}>
          <Text style={styles.pricingHeader}>สรุปรายการสั่งซื้อ</Text>

          <View style={styles.calcRow}>
            <Text style={styles.calcLabel}>ยอดรวมค่าอาหาร</Text>
            <Text style={styles.calcVal}>{subtotal} ฿</Text>
          </View>

          <View style={styles.calcRow}>
            <Text style={styles.calcLabel}>ค่าส่งตามระยะทาง ({distanceKm} กม.)</Text>
            <Text style={styles.calcVal}>{deliveryFee} ฿</Text>
          </View>

          <View style={styles.calcRow}>
            <View style={styles.labelWithBadge}>
              <Text style={styles.calcLabel}>ค่าธรรมเนียมระบบ</Text>
              <Text style={styles.tierBadge}>ต่ำกว่า 200บ. คิด 2บ.</Text>
            </View>
            <Text style={styles.calcVal}>{platformFee} ฿</Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>ยอดรวมสุทธิ</Text>
            <Text style={styles.totalVal}>{totalAmount} บาท</Text>
          </View>
        </View>

        {/* Payment notice */}
        <View style={styles.paymentNotice}>
          <Text style={styles.paymentNoticeText}>
            💳 ยอดต่ำกว่า 500 บาท สามารถเลือกชำระเงินสดกับไรเดอร์ หรือสแกนพร้อมเพย์ได้
          </Text>
        </View>

        <TouchableOpacity style={styles.checkoutButton}>
          <Text style={styles.checkoutText}>ยืนยันการสั่งซื้อ ({totalAmount} ฿)</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  backButton: {
    padding: 6,
  },
  backText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '700',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  container: {
    flex: 1,
    backgroundColor: '#050505',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  shopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    padding: 16,
    borderRadius: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#222225',
  },
  shopLogo: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  shopName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  shopSub: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 2,
  },
  card: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#222225',
  },
  cardHeader: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 14,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  itemName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#E4E4E7',
  },
  itemOption: {
    fontSize: 12,
    color: '#71717A',
    marginTop: 2,
  },
  itemPrice: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    marginLeft: 8,
  },
  pricingCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#222225',
  },
  pricingHeader: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 14,
  },
  calcRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  calcLabel: {
    fontSize: 13,
    color: '#A1A1AA',
  },
  labelWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tierBadge: {
    fontSize: 10,
    fontWeight: '700',
    color: '#000000',
    backgroundColor: '#FACC15',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginLeft: 6,
  },
  calcVal: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  divider: {
    height: 1,
    backgroundColor: '#27272A',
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
    color: '#FFFFFF',
  },
  totalVal: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FACC15',
  },
  paymentNotice: {
    backgroundColor: '#1C1917',
    padding: 12,
    borderRadius: 12,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#44403C',
  },
  paymentNoticeText: {
    color: '#D6D3D1',
    fontSize: 12,
    lineHeight: 18,
  },
  checkoutButton: {
    height: 52,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  checkoutText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
});
