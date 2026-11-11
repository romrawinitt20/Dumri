import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, SafeAreaView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useCart } from '../../src/context/CartContext';
import { calculateDeliveryFee, calculatePlatformFee } from '../../src/utils/pricing';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';

export default function CustomerCartScreen() {
  const router = useRouter();
  const { items, subtotal, itemCount, updateQuantity, clearCart, merchantName, merchantId } = useCart();

  // Delivery fee calculation according to DB pricing_tiers
  const estimatedDistance = merchantId === 2 ? 2.4 : merchantId === 3 ? 1.5 : 0.8;
  const deliveryFee = calculateDeliveryFee(estimatedDistance);
  const platformFee = calculatePlatformFee(subtotal);
  const totalAmount = subtotal > 0 ? subtotal + deliveryFee + platformFee : 0;

  if (items.length === 0) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.push('/(customer)')} style={styles.backButton}>
            <Text style={styles.backText}>← กลับ</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>รถเข็นอาหาร</Text>
          <TouchableOpacity
            onPress={() => router.push('/(customer)')}
            style={styles.headerIconBtn}
            accessibilityLabel="กลับหน้าหลัก"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>🛒</Text>
          <Text style={styles.emptyTitle}>ไม่มีรายการอาหารในรถเข็น</Text>
          <Text style={styles.emptySubtitle}>
            เลือกดูร้านอาหารอร่อยใกล้คุณและสั่งอาหารได้เลยตอนนี้
          </Text>
          <TouchableOpacity
            style={styles.browseButton}
            onPress={() => router.push('/(customer)')}
          >
            <Text style={styles.browseButtonText}>เลือกร้านอาหาร</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(customer)');
            }
          }}
          style={styles.backButton}
        >
          <Text style={styles.backText}>← กลับ</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>รถเข็นอาหาร ({itemCount})</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity
            onPress={() => router.push('/(customer)')}
            style={styles.headerIconBtn}
            accessibilityLabel="กลับหน้าหลัก"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity onPress={clearCart} style={styles.clearButton}>
            <Text style={styles.clearText}>ล้าง</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Restaurant Header */}
        <View style={styles.shopHeader}>
          <View style={styles.shopLogo}>
            <Text style={{ fontSize: 20 }}>🏪</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.shopName}>{merchantName || 'ร้านอาหารที่เลือก'}</Text>
            <Text style={styles.shopSub}>อาหารปรุงสดใหม่ตามคำสั่งซื้อ</Text>
          </View>
        </View>

        {/* Cart Items List */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>รายการที่เลือก ({items.length})</Text>
          {items.map((cartItem) => (
            <View key={cartItem.id} style={styles.itemRow}>
              <View style={styles.itemInfo}>
                <Text style={styles.itemName}>{cartItem.item.name}</Text>
                {cartItem.options.length > 0 && (
                  <Text style={styles.itemOption}>
                    {cartItem.options.map((o) => `+ ${o.name}`).join(', ')}
                  </Text>
                )}
                {cartItem.note && (
                  <Text style={styles.itemNote}>"{cartItem.note}"</Text>
                )}
                <Text style={styles.itemPrice}>{cartItem.lineTotal} บาท</Text>
              </View>

              {/* Quantity Controls */}
              <View style={styles.qtyBox}>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => updateQuantity(cartItem.id, cartItem.quantity - 1)}
                >
                  <Text style={styles.qtyBtnText}>-</Text>
                </TouchableOpacity>
                <Text style={styles.qtyValue}>{cartItem.quantity}</Text>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => updateQuantity(cartItem.id, cartItem.quantity + 1)}
                >
                  <Text style={styles.qtyBtnText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>

        {/* Pricing Summary */}
        <View style={styles.pricingCard}>
          <Text style={styles.pricingHeader}>สรุปรายการสั่งซื้อ</Text>

          <View style={styles.calcRow}>
            <Text style={styles.calcLabel}>ยอดรวมค่าอาหาร</Text>
            <Text style={styles.calcVal}>{subtotal} ฿</Text>
          </View>

          <View style={styles.calcRow}>
            <Text style={styles.calcLabel}>ค่าส่งโดยประมาณ</Text>
            <Text style={styles.calcVal}>{deliveryFee} ฿</Text>
          </View>

          <View style={styles.calcRow}>
            <View style={styles.labelWithBadge}>
              <Text style={styles.calcLabel}>ค่าธรรมเนียมระบบ</Text>
              <Text style={styles.tierBadge}>
                {subtotal < 200 ? 'ต่ำกว่า 200บ. คิด 2บ.' : subtotal < 500 ? 'คิด 5บ.' : 'คิด 7บ.'}
              </Text>
            </View>
            <Text style={styles.calcVal}>{platformFee} ฿</Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>ยอดรวมสุทธิโดยประมาณ</Text>
            <Text style={styles.totalVal}>{totalAmount} บาท</Text>
          </View>
        </View>

        {/* Checkout Button */}
        <TouchableOpacity
          style={styles.checkoutButton}
          onPress={() => router.push('/(customer)/checkout')}
        >
          <Text style={styles.checkoutText}>ไปที่หน้าสรุปและเลือกที่อยู่จัดส่ง →</Text>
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
  clearButton: {
    padding: 6,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerIconBtn: {
    padding: 6,
  },
  clearText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyIcon: {
    fontSize: 56,
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#71717A',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  browseButton: {
    height: 48,
    backgroundColor: '#FACC15',
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  browseButtonText: {
    color: '#000000',
    fontSize: 15,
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
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  shopSub: {
    fontSize: 14,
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
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 14,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  itemInfo: {
    flex: 1,
    marginRight: 12,
  },
  itemName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#E4E4E7',
  },
  itemOption: {
    fontSize: 13,
    color: '#FACC15',
    marginTop: 2,
  },
  itemNote: {
    fontSize: 13,
    color: '#71717A',
    fontStyle: 'italic',
    marginTop: 2,
  },
  itemPrice: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 4,
  },
  qtyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  qtyBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  qtyBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  qtyValue: {
    color: '#FACC15',
    fontSize: 15,
    fontWeight: '800',
    minWidth: 20,
    textAlign: 'center',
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
    fontSize: 17,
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
    fontSize: 14,
    color: '#A1A1AA',
  },
  labelWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tierBadge: {
    fontSize: 12,
    fontWeight: '700',
    color: '#000000',
    backgroundColor: '#FACC15',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    marginLeft: 6,
  },
  calcVal: {
    fontSize: 15,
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
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  totalVal: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FACC15',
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
