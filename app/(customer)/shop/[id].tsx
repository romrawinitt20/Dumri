import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Modal,
  TextInput,
  SafeAreaView,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCart, type CartItemOption } from '../../../src/context/CartContext';
import type { MenuItem } from '../../../src/types/database.types';

// Mock detailed menu for demonstration matching database structure
const MOCK_MENU_ITEMS: MenuItem[] = [
  {
    id: 101,
    merchant_id: 1,
    category_id: 1,
    name: 'บะหมี่ต้มยำหมูกรอบพิเศษ',
    description: 'บะหมี่ไข่เส้นสด ต้มยำน้ำข้นรสจัดจ้าน หมูกรอบทอดใหม่ และไข่ยางมะตูม',
    price: 80,
    image_url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400',
    is_available: true,
    sort_order: 1,
  },
  {
    id: 102,
    merchant_id: 1,
    category_id: 1,
    name: 'ก๋วยเตี๋ยวเส้นเล็กน้ำใสหมูเด้ง',
    description: 'น้ำซุปกระดูกหมูเคี่ยวนาน 8 ชั่วโมง หมูเด้งนุ่มละมุนลิ้น',
    price: 65,
    image_url: 'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=400',
    is_available: true,
    sort_order: 2,
  },
  {
    id: 103,
    merchant_id: 1,
    category_id: 2,
    name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)',
    description: 'เกี๊ยวไส้หมูเน้นๆ ทอดกรอบไม่อมน้ำมัน พร้อมน้ำจิ้มบ๊วย',
    price: 55,
    image_url: 'https://images.unsplash.com/photo-1541544741938-0af808871cc0?q=80&w=400',
    is_available: true,
    sort_order: 3,
  },
  {
    id: 104,
    merchant_id: 1,
    category_id: 3,
    name: 'ชาไทยเย็น หวานมัน',
    description: 'ชาไทยคั่วสูตรโบราณ หอมเข้มข้น',
    price: 35,
    image_url: 'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=400',
    is_available: true,
    sort_order: 4,
  },
];

const MOCK_OPTIONS: CartItemOption[] = [
  { id: 201, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
  { id: 202, name: 'เพิ่มหมูกรอบพิเศษ', extra_price: 25 },
  { id: 203, name: 'เส้นบะหมี่พิเศษ (+1 ก้อน)', extra_price: 15 },
];

export default function ShopDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { addItem, itemCount, subtotal } = useCart();

  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [selectedOptions, setSelectedOptions] = useState<CartItemOption[]>([]);
  const [itemNote, setItemNote] = useState('');

  const openItemModal = (item: MenuItem) => {
    setSelectedItem(item);
    setQuantity(1);
    setSelectedOptions([]);
    setItemNote('');
    setModalVisible(true);
  };

  const toggleOption = (opt: CartItemOption) => {
    if (selectedOptions.some((o) => o.id === opt.id)) {
      setSelectedOptions(selectedOptions.filter((o) => o.id !== opt.id));
    } else {
      setSelectedOptions([...selectedOptions, opt]);
    }
  };

  const handleAddToCart = () => {
    if (!selectedItem) return;
    addItem(selectedItem, quantity, selectedOptions, itemNote);
    setModalVisible(false);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backText}>← กลับ</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle} numberOfLines={1}>
          เส้น • สาย • ดึก
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Restaurant Header Banner */}
        <View style={styles.restaurantCard}>
          <Text style={styles.resCategory}>ก๋วยเตี๋ยว • อาหารจานด่วน</Text>
          <Text style={styles.resName}>เส้น • สาย • ดึก</Text>
          <Text style={styles.resDesc}>
            ก๋วยเตี๋ยวต้มยำรสจัด วัตถุดิบพรีเมียม เปิดถึงเที่ยงคืน
          </Text>

          <View style={styles.metaRow}>
            <Text style={styles.ratingText}>⭐ 4.9 (128 รีวิว)</Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.metaText}>⏱ 18 นาที</Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.metaText}>📍 0.8 กม.</Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.feeText}>ค่าส่งเริ่มต้น 15 ฿</Text>
          </View>
        </View>

        {/* Menu Section */}
        <Text style={styles.sectionTitle}>เมนูแนะนำยอดนิยม</Text>

        <View style={styles.menuList}>
          {MOCK_MENU_ITEMS.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={styles.menuCard}
              onPress={() => openItemModal(item)}
              activeOpacity={0.8}
            >
              <View style={styles.menuInfo}>
                <Text style={styles.menuName}>{item.name}</Text>
                <Text style={styles.menuDesc} numberOfLines={2}>
                  {item.description}
                </Text>
                <Text style={styles.menuPrice}>{item.price} บาท</Text>
              </View>

              {item.image_url && (
                <Image
                  source={{ uri: item.image_url }}
                  style={styles.menuImage}
                  resizeMode="cover"
                />
              )}
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {/* Floating Bottom Cart Bar (if items in cart) */}
      {itemCount > 0 && (
        <View style={styles.floatingBar}>
          <View style={styles.floatingLeft}>
            <Text style={styles.floatingBadge}>{itemCount} รายการ</Text>
            <Text style={styles.floatingTotal}>{subtotal} บาท</Text>
          </View>
          <TouchableOpacity
            style={styles.viewCartButton}
            onPress={() => router.push('/(customer)/cart')}
          >
            <Text style={styles.viewCartText}>ดูตะกร้าอาหาร →</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Item Customizer Modal */}
      <Modal visible={modalVisible} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{selectedItem?.name}</Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Text style={styles.closeBtn}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.modalPrice}>{selectedItem?.price} บาท</Text>
            <Text style={styles.modalDesc}>{selectedItem?.description}</Text>

            {/* Option Groups */}
            <Text style={styles.optGroupTitle}>ท็อปปิ้ง & ตัวเลือกพิเศษ</Text>
            {MOCK_OPTIONS.map((opt) => {
              const isSelected = selectedOptions.some((o) => o.id === opt.id);
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={[styles.optRow, isSelected && styles.optRowActive]}
                  onPress={() => toggleOption(opt)}
                >
                  <Text style={[styles.optName, isSelected && styles.optNameActive]}>
                    {isSelected ? '✓ ' : '+ '}
                    {opt.name}
                  </Text>
                  <Text style={styles.optPrice}>+{opt.extra_price} ฿</Text>
                </TouchableOpacity>
              );
            })}

            {/* Note input */}
            <Text style={styles.optGroupTitle}>หมายเหตุถึงร้านอาหาร</Text>
            <TextInput
              style={styles.noteInput}
              placeholder="เช่น ไม่ใส่ผักชี, เผ็ดน้อย, แยกน้ำซุป..."
              placeholderTextColor="#71717A"
              value={itemNote}
              onChangeText={setItemNote}
              maxLength={200}
            />

            {/* Quantity Selector & Add Button */}
            <View style={styles.modalFooter}>
              <View style={styles.qtyContainer}>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => setQuantity(Math.max(1, quantity - 1))}
                >
                  <Text style={styles.qtyBtnText}>-</Text>
                </TouchableOpacity>
                <Text style={styles.qtyText}>{quantity}</Text>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => setQuantity(quantity + 1)}
                >
                  <Text style={styles.qtyBtnText}>+</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity style={styles.addCartBtn} onPress={handleAddToCart}>
                <Text style={styles.addCartText}>เพิ่มลงตะกร้า</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  topBar: {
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
  topBarTitle: {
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
    paddingBottom: 80,
  },
  restaurantCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 18,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#222225',
  },
  resCategory: {
    color: '#F59E0B',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  resName: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    marginBottom: 6,
  },
  resDesc: {
    color: '#A1A1AA',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 12,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  ratingText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
  },
  dot: {
    color: '#3F3F46',
    marginHorizontal: 6,
  },
  metaText: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  feeText: {
    color: '#34D399',
    fontSize: 12,
    fontWeight: '700',
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 14,
  },
  menuList: {
    gap: 12,
  },
  menuCard: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222225',
    alignItems: 'center',
    marginBottom: 10,
  },
  menuInfo: {
    flex: 1,
    marginRight: 12,
  },
  menuName: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  menuDesc: {
    color: '#71717A',
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 8,
  },
  menuPrice: {
    color: '#FACC15',
    fontSize: 15,
    fontWeight: '800',
  },
  menuImage: {
    width: 76,
    height: 76,
    borderRadius: 12,
    backgroundColor: '#18181B',
  },
  floatingBar: {
    position: 'absolute',
    bottom: 20,
    left: 16,
    right: 16,
    height: 58,
    backgroundColor: '#FACC15',
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    elevation: 8,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  floatingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  floatingBadge: {
    backgroundColor: '#000000',
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  floatingTotal: {
    color: '#000000',
    fontSize: 18,
    fontWeight: '900',
  },
  viewCartButton: {
    paddingVertical: 6,
  },
  viewCartText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#121214',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: '#222225',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    flex: 1,
  },
  closeBtn: {
    color: '#A1A1AA',
    fontSize: 20,
    padding: 4,
  },
  modalPrice: {
    color: '#FACC15',
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 6,
  },
  modalDesc: {
    color: '#71717A',
    fontSize: 13,
    marginBottom: 16,
  },
  optGroupTitle: {
    color: '#D4D4D8',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 10,
    marginTop: 8,
  },
  optRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#18181B',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  optRowActive: {
    backgroundColor: 'rgba(250, 204, 21, 0.12)',
    borderColor: '#FACC15',
  },
  optName: {
    color: '#E4E4E7',
    fontSize: 13,
  },
  optNameActive: {
    color: '#FACC15',
    fontWeight: '700',
  },
  optPrice: {
    color: '#A1A1AA',
    fontSize: 13,
  },
  noteInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 20,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 10,
  },
  qtyContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    paddingHorizontal: 8,
    height: 48,
  },
  qtyBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  qtyBtnText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  qtyText: {
    color: '#FACC15',
    fontSize: 16,
    fontWeight: '800',
    minWidth: 20,
    textAlign: 'center',
  },
  addCartBtn: {
    flex: 1,
    height: 48,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCartText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
});
