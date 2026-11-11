import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  Alert,
  TextInput,
  Modal,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { useCart } from '../../src/context/CartContext';
import { useAuth } from '../../src/context/AuthContext';
import { getUserAddresses, saveAddress, type Address } from '../../src/services/addressService';
import { quoteOrder, placeOrder, type OrderQuote } from '../../src/services/orderService';
import {
  calculateDeliveryFee,
  calculateDistanceKm,
  calculatePlatformFee,
  SHOP_COORDINATES,
} from '../../src/utils/pricing';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import type { PaymentMethod } from '../../src/types/database.types';

export default function CustomerCheckoutScreen() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const { items, subtotal, merchantId, merchantName, toDBPayload, clearCart } = useCart();

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<Address | null>(null);
  const [loadingAddresses, setLoadingAddresses] = useState(true);

  // Address Modal state
  const [showAddressModal, setShowAddressModal] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('บ้าน');
  const [newAddressText, setNewAddressText] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newContactName, setNewContactName] = useState(profile?.full_name || '');
  const [newContactPhone, setNewContactPhone] = useState(profile?.phone || user?.phone || '');
  const [savingAddress, setSavingAddress] = useState(false);

  // Order quote & options
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [calculatingQuote, setCalculatingQuote] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('promptpay');
  const [orderNote, setOrderNote] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Dynamic Distance & Pricing (Defaults to Khao Man Gai Midnight - Merchant 2)
  const shopCoords = SHOP_COORDINATES[merchantId || 2] || SHOP_COORDINATES[2];
  const distanceKm = selectedAddress
    ? calculateDistanceKm(shopCoords.lat, shopCoords.lng, selectedAddress.lat, selectedAddress.lng)
    : 1.5;
  const fallbackDeliveryFee = calculateDeliveryFee(distanceKm);
  const fallbackPlatformFee = calculatePlatformFee(subtotal);
  const estimatedTotal = subtotal + fallbackDeliveryFee + fallbackPlatformFee;
  const isCashDisabled = (quote ? quote.total_amount : estimatedTotal) > 500;

  useEffect(() => {
    loadAddresses();
  }, []);

  const loadAddresses = async () => {
    try {
      setLoadingAddresses(true);
      const list = await getUserAddresses();
      setAddresses(list);
      if (list.length > 0) {
        const defaultAddr = list.find((a) => a.is_default) || list[0];
        setSelectedAddress(defaultAddr);
      }
    } catch (err: any) {
      console.warn('Error fetching addresses:', err.message);
    } finally {
      setLoadingAddresses(false);
    }
  };

  // Re-calculate live quote when address or cart changes
  useEffect(() => {
    if (selectedAddress && merchantId && items.length > 0) {
      fetchQuote(selectedAddress.id);
    }
  }, [selectedAddress, merchantId, items]);

  const fetchQuote = async (addressId: number) => {
    if (!merchantId) return;
    try {
      setCalculatingQuote(true);
      const q = await quoteOrder(merchantId, addressId, toDBPayload());
      setQuote(q);
      if (q.total_amount > 500 && paymentMethod === 'cash') {
        setPaymentMethod('promptpay');
      }
    } catch (err: any) {
      // In case shop is mock/offline or calculation fails on mock merchant ID
      console.warn('Quote error or showcase shop:', err.message);
      setQuote(null);
    } finally {
      setCalculatingQuote(false);
    }
  };

  const handleUseCurrentLocation = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงตำแหน่ง GPS เพื่อค้นหาที่อยู่ปัจจุบัน');
        return;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const [geo] = await Location.reverseGeocodeAsync({
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
      });

      if (geo) {
        const formatted = [geo.street, geo.subregion, geo.district, geo.city]
          .filter(Boolean)
          .join(', ');
        setNewAddressText(formatted || 'พิกัดปัจจุบัน');
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', 'ไม่สามารถดึงตำแหน่งปัจจุบันได้: ' + err.message);
    }
  };

  const handleSaveAddress = async () => {
    if (!newAddressText.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณาระบุที่อยู่จัดส่ง');
      return;
    }

    try {
      setSavingAddress(true);
      let lat = 13.7563;
      let lng = 100.5018;

      try {
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
        lat = loc.coords.latitude;
        lng = loc.coords.longitude;
      } catch {
        // Fallback Bangkok center
      }

      const created = await saveAddress({
        label: newLabel,
        address_text: newAddressText.trim(),
        detail: newDetail.trim() || null,
        contact_name: newContactName.trim() || profile?.full_name || 'ลูกค้า Dumri',
        contact_phone: newContactPhone.trim() || profile?.phone || user?.phone || '0800000000',
        lat,
        lng,
        is_default: addresses.length === 0,
      });

      if (created) {
        const updated = [created, ...addresses];
        setAddresses(updated);
        setSelectedAddress(created);
        setShowAddForm(false);
        setShowAddressModal(false);
        setNewAddressText('');
        setNewDetail('');
      }
    } catch (err: any) {
      Alert.alert('ไม่สามารถบันทึกที่อยู่ได้', err.message);
    } finally {
      setSavingAddress(false);
    }
  };

  const handleConfirmOrder = async () => {
    if (!selectedAddress) {
      Alert.alert('กรุณาเลือกที่อยู่', 'โปรดระบุที่อยู่สำหรับจัดส่งอาหาร');
      return;
    }

    if (!merchantId) {
      Alert.alert('ข้อผิดพลาด', 'ไม่พบข้อมูลร้านค้า');
      return;
    }

    const currentTotal = quote ? quote.total_amount : estimatedTotal;

    // Database Trigger rule: Cash cannot exceed 500 THB
    if (paymentMethod === 'cash' && currentTotal > 500) {
      Alert.alert(
        'เงื่อนไขความปลอดภัย',
        'ยอดสั่งซื้อเกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์'
      );
      setPaymentMethod('promptpay');
      return;
    }

    try {
      setSubmittingOrder(true);
      const orderId = await placeOrder(
        merchantId,
        selectedAddress.id,
        toDBPayload(),
        paymentMethod,
        orderNote.trim() || undefined
      );

      clearCart();
      Alert.alert('สั่งซื้อสำเร็จ!', `คำสั่งซื้อเลขที่ #${orderId} ได้รับการบันทึกแล้ว`, [
        {
          text: 'ติดตามสถานะ',
          onPress: () => router.replace(`/(customer)/order/${orderId}` as any),
        },
      ]);
    } catch (err: any) {
      console.warn('Place order error:', err.message);
      // Helpful message for showcase mode or DB validation error
      Alert.alert('ไม่สามารถสั่งซื้อได้', err.message || 'เกิดข้อผิดพลาดในการบันทึกคำสั่งซื้อ');
    } finally {
      setSubmittingOrder(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(customer)/cart');
            }
          }}
          style={styles.backButton}
        >
          <Text style={styles.backText}>← กลับ</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>สรุปและยืนยันคำสั่งซื้อ</Text>
        <TouchableOpacity
          onPress={() => router.push('/(customer)')}
          style={{ padding: 6 }}
          accessibilityLabel="กลับหน้าหลัก"
        >
          <WhiteHomeIcon size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Merchant Card */}
        <View style={styles.merchantCard}>
          <Text style={styles.merchantIcon}>🏪</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.merchantLabel}>ร้านอาหาร</Text>
            <Text style={styles.merchantName}>{merchantName || 'ร้านอาหารที่เลือก'}</Text>
          </View>
        </View>

        {/* Delivery Address Section */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>📍 ที่อยู่จัดส่ง</Text>
            <TouchableOpacity onPress={() => setShowAddressModal(true)}>
              <Text style={styles.changeAddressText}>
                {selectedAddress ? 'เปลี่ยนที่อยู่' : '+ เพิ่มที่อยู่'}
              </Text>
            </TouchableOpacity>
          </View>

          {loadingAddresses ? (
            <ActivityIndicator size="small" color="#FACC15" style={{ marginVertical: 12 }} />
          ) : selectedAddress ? (
            <View style={styles.addressBox}>
              <View style={styles.addressBadgeRow}>
                <Text style={styles.addressBadge}>{selectedAddress.label || 'ที่อยู่'}</Text>
                {selectedAddress.contact_name && (
                  <Text style={styles.addressContact}>
                    {selectedAddress.contact_name} ({selectedAddress.contact_phone})
                  </Text>
                )}
              </View>
              <Text style={styles.addressText}>{selectedAddress.address_text}</Text>
              {selectedAddress.detail && (
                <Text style={styles.addressDetail}>หมายเหตุ: {selectedAddress.detail}</Text>
              )}
            </View>
          ) : (
            <TouchableOpacity
              style={styles.addAddressPrompt}
              onPress={() => {
                setShowAddForm(true);
                setShowAddressModal(true);
              }}
            >
              <Text style={styles.addAddressPromptText}>
                + ยังไม่มีที่อยู่จัดส่ง แตะที่นี่เพื่อเพิ่มที่อยู่
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Order Items Summary */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>🛒 รายการอาหาร ({items.length})</Text>
          {items.map((cartItem) => (
            <View key={cartItem.id} style={styles.itemRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>
                  {cartItem.quantity}x {cartItem.item.name}
                </Text>
                {cartItem.options.length > 0 && (
                  <Text style={styles.itemOptions}>
                    {cartItem.options.map((o) => `+ ${o.name}`).join(', ')}
                  </Text>
                )}
                {cartItem.note && (
                  <Text style={styles.itemNoteText}>"{cartItem.note}"</Text>
                )}
              </View>
              <Text style={styles.itemPriceText}>{cartItem.lineTotal} ฿</Text>
            </View>
          ))}
        </View>

        {/* Note to Merchant */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>📝 ข้อความถึงร้านค้า (ไม่บังคับ)</Text>
          <TextInput
            style={styles.noteInput}
            placeholder="เช่น ขอช้อนส้อม, เผ็ดน้อย, ไม่ใส่ผักชี..."
            placeholderTextColor="#71717A"
            value={orderNote}
            onChangeText={setOrderNote}
            maxLength={500}
          />
        </View>

        {/* Payment Method Selection */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>💳 วิธีการชำระเงิน</Text>

          {/* PromptPay / Transfer */}
          <TouchableOpacity
            style={[
              styles.paymentOption,
              paymentMethod === 'promptpay' && styles.paymentOptionActive,
            ]}
            onPress={() => setPaymentMethod('promptpay')}
          >
            <View style={styles.radioCircle}>
              {paymentMethod === 'promptpay' && <View style={styles.radioDot} />}
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.paymentTitleRow}>
                <Text style={styles.paymentTitle}>📱 พร้อมเพย์ / สแกน QR Code</Text>
                <Text style={styles.recommendBadge}>แนะนำ</Text>
              </View>
              <Text style={styles.paymentSub}>แนบสลิปหลังยืนยันสั่งซื้อ รวดเร็วและปลอดภัย</Text>
            </View>
          </TouchableOpacity>

          {/* Cash on Delivery */}
          <TouchableOpacity
            style={[
              styles.paymentOption,
              paymentMethod === 'cash' && styles.paymentOptionActive,
              isCashDisabled && styles.paymentOptionDisabled,
            ]}
            disabled={isCashDisabled}
            onPress={() => setPaymentMethod('cash')}
          >
            <View style={styles.radioCircle}>
              {paymentMethod === 'cash' && <View style={styles.radioDot} />}
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.paymentTitle,
                  isCashDisabled && { color: '#71717A' },
                ]}
              >
                💵 ชำระเงินสดปลายทาง (จ่ายกับไรเดอร์)
              </Text>
              {isCashDisabled ? (
                <Text style={styles.cashWarningText}>
                  ⚠️ ยอดเกิน 500 บาท ไม่สามารถเลือกเงินสดได้ตามเงื่อนไขความปลอดภัย
                </Text>
              ) : (
                <Text style={styles.paymentSub}>จ่ายเงินสดให้ไรเดอร์เมื่อได้รับอาหาร (จำกัด ≤ 500฿)</Text>
              )}
            </View>
          </TouchableOpacity>
        </View>

        {/* Cost Breakdown */}
        <View style={styles.pricingCard}>
          <Text style={styles.sectionTitle}>💰 สรุปยอดเงินสุทธิ</Text>

          <View style={styles.calcRow}>
            <Text style={styles.calcLabel}>ยอดรวมค่าอาหาร</Text>
            <Text style={styles.calcVal}>{quote ? quote.subtotal : subtotal} ฿</Text>
          </View>

          <View style={styles.calcRow}>
            <Text style={styles.calcLabel}>
              ค่าจัดส่ง ({quote?.distance_km ?? distanceKm} กม.)
            </Text>
            <Text style={styles.calcVal}>
              {quote ? quote.delivery_fee : fallbackDeliveryFee} ฿
            </Text>
          </View>

          <View style={styles.calcRow}>
            <View style={styles.labelWithBadge}>
              <Text style={styles.calcLabel}>ค่าธรรมเนียมระบบ</Text>
              <Text style={styles.tierBadge}>
                {subtotal < 200 ? 'ต่ำกว่า 200บ. คิด 2บ.' : subtotal < 500 ? 'คิด 5บ.' : 'คิด 7บ.'}
              </Text>
            </View>
            <Text style={styles.calcVal}>
              {quote ? quote.platform_fee : fallbackPlatformFee} ฿
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>ยอดรวมที่ต้องชำระ</Text>
            <Text style={styles.totalVal}>
              {calculatingQuote ? '...' : (quote ? quote.total_amount : estimatedTotal)} ฿
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Bottom Floating Bar */}
      <View style={styles.bottomBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.bottomTotalLabel}>ยอดชำระทั้งหมด</Text>
          <Text style={styles.bottomTotalAmount}>
            {quote ? quote.total_amount : estimatedTotal} บาท
          </Text>
        </View>
        <TouchableOpacity
          style={[
            styles.submitButton,
            submittingOrder && styles.submitButtonDisabled,
          ]}
          disabled={submittingOrder}
          onPress={handleConfirmOrder}
        >
          {submittingOrder ? (
            <ActivityIndicator color="#000000" />
          ) : (
            <Text style={styles.submitButtonText}>ยืนยันและสั่งซื้อ →</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Address Selection & Creation Modal */}
      <Modal
        visible={showAddressModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowAddressModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {showAddForm ? 'เพิ่มที่อยู่จัดส่งใหม่' : 'เลือกที่อยู่จัดส่ง'}
              </Text>
              <TouchableOpacity onPress={() => setShowAddressModal(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {showAddForm ? (
              <ScrollView style={{ maxHeight: 420 }}>
                {/* Preset labels */}
                <Text style={styles.fieldLabel}>ประเภทที่อยู่</Text>
                <View style={styles.labelButtonsRow}>
                  {['บ้าน', 'ที่ทำงาน', 'คอนโด', 'อื่นๆ'].map((lbl) => (
                    <TouchableOpacity
                      key={lbl}
                      style={[
                        styles.labelChoice,
                        newLabel === lbl && styles.labelChoiceActive,
                      ]}
                      onPress={() => setNewLabel(lbl)}
                    >
                      <Text
                        style={[
                          styles.labelChoiceText,
                          newLabel === lbl && styles.labelChoiceTextActive,
                        ]}
                      >
                        {lbl}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* GPS button */}
                <TouchableOpacity
                  style={styles.gpsButton}
                  onPress={handleUseCurrentLocation}
                >
                  <Text style={styles.gpsButtonText}>📍 ดึงพิกัดจาก GPS ปัจจุบัน</Text>
                </TouchableOpacity>

                <Text style={styles.fieldLabel}>ที่อยู่จัดส่ง *</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="เช่น 123/45 ถนนพหลโยธิน แขวงสามเสนใน"
                  placeholderTextColor="#71717A"
                  value={newAddressText}
                  onChangeText={setNewAddressText}
                />

                <Text style={styles.fieldLabel}>รายละเอียดเพิ่มเติม (เช่น ห้อง/ชั้น/จุดสังเกต)</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="เช่น ห้อง 402 ชั้น 4 อาคาร A"
                  placeholderTextColor="#71717A"
                  value={newDetail}
                  onChangeText={setNewDetail}
                />

                <Text style={styles.fieldLabel}>ชื่อผู้รับ</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="ชื่อ-นามสกุล ผู้รับ"
                  placeholderTextColor="#71717A"
                  value={newContactName}
                  onChangeText={setNewContactName}
                />

                <Text style={styles.fieldLabel}>เบอร์โทรศัพท์ติดต่อ</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="08X-XXX-XXXX"
                  placeholderTextColor="#71717A"
                  keyboardType="phone-pad"
                  value={newContactPhone}
                  onChangeText={setNewContactPhone}
                />

                <View style={styles.modalActionsRow}>
                  <TouchableOpacity
                    style={styles.cancelBtn}
                    onPress={() => setShowAddForm(false)}
                  >
                    <Text style={styles.cancelBtnText}>ยกเลิก</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.saveBtn}
                    disabled={savingAddress}
                    onPress={handleSaveAddress}
                  >
                    {savingAddress ? (
                      <ActivityIndicator color="#000000" />
                    ) : (
                      <Text style={styles.saveBtnText}>บันทึกที่อยู่</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </ScrollView>
            ) : (
              <ScrollView style={{ maxHeight: 360 }}>
                {addresses.map((addr) => (
                  <TouchableOpacity
                    key={addr.id}
                    style={[
                      styles.addressPickItem,
                      selectedAddress?.id === addr.id && styles.addressPickItemActive,
                    ]}
                    onPress={() => {
                      setSelectedAddress(addr);
                      setShowAddressModal(false);
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pickItemLabel}>
                        🏷️ {addr.label || 'ที่อยู่'}{' '}
                        {addr.is_default && <Text style={{ color: '#FACC15' }}>(ค่าเริ่มต้น)</Text>}
                      </Text>
                      <Text style={styles.pickItemText}>{addr.address_text}</Text>
                      {addr.detail && (
                        <Text style={styles.pickItemDetail}>{addr.detail}</Text>
                      )}
                    </View>
                    {selectedAddress?.id === addr.id && (
                      <Text style={styles.checkIcon}>✓</Text>
                    )}
                  </TouchableOpacity>
                ))}

                <TouchableOpacity
                  style={styles.addNewAddrButton}
                  onPress={() => setShowAddForm(true)}
                >
                  <Text style={styles.addNewAddrText}>+ เพิ่มที่อยู่ใหม่</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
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
  },
  content: {
    padding: 16,
    paddingBottom: 100,
  },
  merchantCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111113',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  merchantIcon: {
    fontSize: 24,
    marginRight: 12,
  },
  merchantLabel: {
    color: '#71717A',
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  merchantName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  sectionCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 10,
  },
  changeAddressText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '700',
  },
  addressBox: {
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 12,
  },
  addressBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  addressBadge: {
    backgroundColor: '#FACC15',
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginRight: 8,
  },
  addressContact: {
    color: '#D4D4D8',
    fontSize: 14,
  },
  addressText: {
    color: '#F4F4F5',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 22,
  },
  addressDetail: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 4,
  },
  addAddressPrompt: {
    padding: 16,
    backgroundColor: '#18181B',
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderStyle: 'dashed',
  },
  addAddressPromptText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '700',
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  itemName: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  itemOptions: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 2,
  },
  itemNoteText: {
    color: '#EAB308',
    fontSize: 13,
    fontStyle: 'italic',
    marginTop: 2,
  },
  itemPriceText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  noteInput: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  paymentOption: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 10,
  },
  paymentOptionActive: {
    borderColor: '#FACC15',
    backgroundColor: '#1C1A10',
  },
  paymentOptionDisabled: {
    opacity: 0.5,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#71717A',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#FACC15',
  },
  paymentTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  paymentTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  recommendBadge: {
    backgroundColor: '#854D0E',
    color: '#FEF08A',
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    marginLeft: 6,
  },
  paymentSub: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 2,
  },
  cashWarningText: {
    color: '#EF4444',
    fontSize: 13,
    marginTop: 2,
    fontWeight: '700',
  },
  pricingCard: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 20,
  },
  calcRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  calcLabel: {
    color: '#A1A1AA',
    fontSize: 14,
  },
  calcVal: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  labelWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tierBadge: {
    backgroundColor: '#27272A',
    color: '#E4E4E7',
    fontSize: 12,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    marginLeft: 6,
  },
  divider: {
    height: 1,
    backgroundColor: '#222226',
    marginVertical: 10,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalLabel: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
  },
  totalVal: {
    color: '#FACC15',
    fontSize: 22,
    fontWeight: '900',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#0E0E10',
    borderTopWidth: 1,
    borderTopColor: '#222226',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  bottomTotalLabel: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '700',
  },
  bottomTotalAmount: {
    color: '#FACC15',
    fontSize: 20,
    fontWeight: '900',
  },
  submitButton: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 12,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#121214',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    borderTopWidth: 1,
    borderColor: '#27272A',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
  },
  modalCloseText: {
    color: '#A1A1AA',
    fontSize: 20,
    fontWeight: '700',
    padding: 4,
  },
  fieldLabel: {
    color: '#D4D4D8',
    fontSize: 14,
    fontWeight: '700',
    marginTop: 10,
    marginBottom: 6,
  },
  labelButtonsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  labelChoice: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#1F1F23',
    borderWidth: 1,
    borderColor: '#2E2E33',
  },
  labelChoiceActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  labelChoiceText: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '700',
  },
  labelChoiceTextActive: {
    color: '#000000',
  },
  gpsButton: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#38BDF8',
    alignItems: 'center',
    marginVertical: 6,
  },
  gpsButtonText: {
    color: '#38BDF8',
    fontSize: 14,
    fontWeight: '700',
  },
  modalInput: {
    backgroundColor: '#1F1F23',
    borderRadius: 10,
    padding: 11,
    color: '#FFFFFF',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#2E2E33',
  },
  modalActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 16,
    marginBottom: 10,
  },
  cancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#27272A',
  },
  cancelBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  saveBtn: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 10,
    backgroundColor: '#FACC15',
  },
  saveBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  addressPickItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#18181B',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  addressPickItemActive: {
    borderColor: '#FACC15',
    backgroundColor: '#1E1B10',
  },
  pickItemLabel: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  pickItemText: {
    color: '#D4D4D8',
    fontSize: 14,
  },
  pickItemDetail: {
    color: '#71717A',
    fontSize: 13,
    marginTop: 2,
  },
  checkIcon: {
    color: '#FACC15',
    fontSize: 18,
    fontWeight: '900',
    marginLeft: 8,
  },
  addNewAddrButton: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#1F1F23',
    alignItems: 'center',
    marginVertical: 10,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  addNewAddrText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
  },
});
