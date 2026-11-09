import React, { useState, useEffect } from 'react';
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

// Multi-shop catalog matching the showcase design
const SHOP_CATALOG: Record<
  string,
  {
    id: number;
    name: string;
    category: string;
    description: string;
    rating: string;
    reviewCount: number;
    prepTime: string;
    distance: string;
    deliveryFee: string;
    menu: MenuItem[];
    options: CartItemOption[];
  }
> = {
  '1': {
    id: 1,
    name: 'เส้น • สาย • ดึก',
    category: 'ก๋วยเตี๋ยว • อาหารจานด่วน',
    description: 'ก๋วยเตี๋ยวต้มยำรสจัด วัตถุดิบพรีเมียม เปิดถึงเที่ยงคืน',
    rating: '4.9',
    reviewCount: 128,
    prepTime: '18 นาที',
    distance: '0.8 กม.',
    deliveryFee: '15',
    menu: [
      {
        id: 101,
        merchant_id: 1,
        category_id: 1,
        name: 'บะหมี่ต้มยำหมูกรอบพิเศษ',
        description: 'บะหมี่ไข่เส้นสด ต้มยำน้ำข้นรสจัดจ้าน หมูกรอบทอดใหม่ และไข่ยางมะตูม',
        price: 80,
        image_url:
          'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400',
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
        image_url:
          'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=400',
        is_available: true,
        sort_order: 2,
      },
      {
        id: 103,
        merchant_id: 1,
        category_id: 2,
        name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)',
        description: 'เกี๊ยวไส้หมูเน้นๆ ทอดกรอบไม่อมน้ำมัน พร้อมน้ำจิ้มบ๊วยสูตรเด็ด',
        price: 55,
        image_url:
          'https://images.unsplash.com/photo-1541544741938-0af808871cc0?q=80&w=400',
        is_available: true,
        sort_order: 3,
      },
      {
        id: 104,
        merchant_id: 1,
        category_id: 3,
        name: 'ชาไทยเย็น หวานมัน',
        description: 'ชาไทยคั่วสูตรโบราณ หอมเข้มข้น รสชาติหวานมันกำลังดี',
        price: 35,
        image_url:
          'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=400',
        is_available: true,
        sort_order: 4,
      },
    ],
    options: [
      { id: 201, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
      { id: 202, name: 'เพิ่มหมูกรอบพิเศษ', extra_price: 25 },
      { id: 203, name: 'เพิ่มเส้นบะหมี่พิเศษ (+1 ก้อน)', extra_price: 15 },
    ],
  },
  '2': {
    id: 2,
    name: 'NORI LAB',
    category: 'อาหารญี่ปุ่น • ดงบุริ',
    description: 'ซูชิและดงบุริสไตล์โมเดิร์น วัตถุดิบสดใหม่ส่งตรงจากตลาดปลาทุกวัน',
    rating: '4.8',
    reviewCount: 94,
    prepTime: '30 นาที',
    distance: '2.4 กม.',
    deliveryFee: '32',
    menu: [
      {
        id: 201,
        merchant_id: 2,
        category_id: 1,
        name: 'ข้าวหน้าแซลมอนดองซีอิ๊วไข่ดอง',
        description: 'แซลมอนนอร์เวย์สด ดองซีอิ๊วสูตรพิเศษ เสิร์ฟพร้อมไข่ดองและสาหร่าย',
        price: 189,
        image_url:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?q=80&w=400',
        is_available: true,
        sort_order: 1,
      },
      {
        id: 202,
        merchant_id: 2,
        category_id: 1,
        name: 'ข้าวหน้าเนื้อวากิวย่างซอสทรัฟเฟิล',
        description: 'เนื้อวากิวออสเตรเลียย่างหอมกรุ่น ราดซอสทรัฟเฟิลเข้มข้น',
        price: 240,
        image_url:
          'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=400',
        is_available: true,
        sort_order: 2,
      },
      {
        id: 203,
        merchant_id: 2,
        category_id: 2,
        name: 'แซลมอนซาชิมิสด (5 ชิ้น)',
        description: 'เนื้อแซลมอนสดฉ่ำ เกรดพรีเมียม วาซาบิสด',
        price: 165,
        image_url:
          'https://images.unsplash.com/photo-1579871494447-9811cf80d66c?q=80&w=400',
        is_available: true,
        sort_order: 3,
      },
      {
        id: 204,
        merchant_id: 2,
        category_id: 3,
        name: 'ซุปมิโซะหอยตลับญี่ปุ่น',
        description: 'ซุปมิโซะร้อนๆ หอมกลิ่นปลาโอแห้งและหอยตลับสด',
        price: 45,
        image_url:
          'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400',
        is_available: true,
        sort_order: 4,
      },
    ],
    options: [
      { id: 301, name: 'เพิ่มไข่ดองโชยุ', extra_price: 20 },
      { id: 302, name: 'เพิ่มสาหร่ายเกาหลีอบกรอบ', extra_price: 15 },
      { id: 303, name: 'เพิ่มข้าวญี่ปุ่นพิเศษ', extra_price: 20 },
    ],
  },
  '3': {
    id: 3,
    name: 'เบอร์เกอร์ ทรัฟเฟิล คลับ',
    category: 'เบอร์เกอร์ • อาหารตะวันตก',
    description: 'เบอร์เกอร์เนื้อวากิวและซอสทรัฟเฟิล ขนมปังบริยอชอบสดใหม่ทุกเช้า',
    rating: '4.9',
    reviewCount: 156,
    prepTime: '20 นาที',
    distance: '1.5 กม.',
    deliveryFee: '25',
    menu: [
      {
        id: 301,
        merchant_id: 3,
        category_id: 1,
        name: 'ดับเบิ้ลทรัฟเฟิล วากิวเบอร์เกอร์',
        description: 'เนื้อวากิวบด 2 ชิ้น ชีสเชดดาร์ ซอสเห็ดทรัฟเฟิลดำเข้มข้น',
        price: 220,
        image_url:
          'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?q=80&w=400',
        is_available: true,
        sort_order: 1,
      },
      {
        id: 302,
        merchant_id: 3,
        category_id: 1,
        name: 'เบอร์เกอร์ไก่กรอบสไปซี่มาโย',
        description: 'สะโพกไก่ทอดกรอบนอกนุ่มใน คลุกเคล้าซอสสไปซี่มาโยและโคลสลอว์',
        price: 145,
        image_url:
          'https://images.unsplash.com/photo-1550547660-d9450f859349?q=80&w=400',
        is_available: true,
        sort_order: 2,
      },
      {
        id: 303,
        merchant_id: 3,
        category_id: 2,
        name: 'เฟรนช์ฟรายส์ทรัฟเฟิล & ดิปซอส',
        description: 'มันฝรั่งทอดกรอบ โรยเกลือทะเล น้ำมันทรัฟเฟิลและพาร์เมซานชีส',
        price: 85,
        image_url:
          'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?q=80&w=400',
        is_available: true,
        sort_order: 3,
      },
    ],
    options: [
      { id: 401, name: 'เพิ่มชีสเชดดาร์เยิ้ม', extra_price: 25 },
      { id: 402, name: 'เพิ่มเบคอนกรอบ 2 ชิ้น', extra_price: 30 },
      { id: 403, name: 'อัปเกรดเซ็ตคู่เฟรนช์ฟรายส์', extra_price: 49 },
    ],
  },
  '4': {
    id: 4,
    name: 'ตำแซ่บ ครกหลวง',
    category: 'ส้มตำ • อีสานแท้',
    description: 'ส้มตำรสแซ่บ ปลาร้าต้มสุกหอมนัว ไก่ย่างเขาสวนกวางสูตรลับ',
    rating: '4.7',
    reviewCount: 82,
    prepTime: '15 นาที',
    distance: '1.2 กม.',
    deliveryFee: '15',
    menu: [
      {
        id: 401,
        merchant_id: 4,
        category_id: 1,
        name: 'ตำปูปลาร้าสูตรนัวแซ่บ',
        description: 'มะละกอสับกรอบ ปลาร้าต้มสุกสะอาด หอมมะนาวสด พริกแห้งเผ็ดสะใจ',
        price: 60,
        image_url:
          'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=400',
        is_available: true,
        sort_order: 1,
      },
      {
        id: 402,
        merchant_id: 4,
        category_id: 1,
        name: 'ไก่ย่างเขาสวนกวาง (ครึ่งตัว)',
        description: 'ไก่บ้านหมักเครื่องเทศสมุนไพร ย่างเตาถ่านหนังกรอบเนื้อนุ่ม',
        price: 120,
        image_url:
          'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?q=80&w=400',
        is_available: true,
        sort_order: 2,
      },
      {
        id: 403,
        merchant_id: 4,
        category_id: 1,
        name: 'ลาบหมูคั่วพริกหอม',
        description: 'เนื้อหมูสับติดมันคั่วสุก ปรุงด้วยข้าวคั่วใหม่ หอมแดง สะระแหน่',
        price: 85,
        image_url:
          'https://images.unsplash.com/photo-1540420773420-3366772f4999?q=80&w=400',
        is_available: true,
        sort_order: 3,
      },
      {
        id: 404,
        merchant_id: 4,
        category_id: 2,
        name: 'ข้าวเหนียวนุ่มร้อนๆ',
        description: 'ข้าวเหนียวเขี้ยวงู นึ่งสุกใหม่ในกระติบ',
        price: 15,
        image_url:
          'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400',
        is_available: true,
        sort_order: 4,
      },
    ],
    options: [
      { id: 501, name: 'ระดับความเผ็ด: พริก 2 เม็ด (เผ็ดน้อย)', extra_price: 0 },
      { id: 502, name: 'ระดับความเผ็ด: พริก 5 เม็ด (เผ็ดกลาง)', extra_price: 0 },
      { id: 503, name: 'ระดับความเผ็ด: พริก 10 เม็ด (เผ็ดมาก)', extra_price: 0 },
      { id: 504, name: 'เพิ่มกากหมูเจียวกรอบ', extra_price: 20 },
    ],
  },
};

export default function ShopDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const shopId = id || '1';
  const shop = SHOP_CATALOG[shopId] || SHOP_CATALOG['1'];

  const { addItem, itemCount, subtotal, setCartMerchant } = useCart();

  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [selectedOptions, setSelectedOptions] = useState<CartItemOption[]>([]);
  const [itemNote, setItemNote] = useState('');

  useEffect(() => {
    setCartMerchant(shop.id, shop.name);
  }, [shopId]);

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
    setCartMerchant(shop.id, shop.name);
    addItem(selectedItem, quantity, selectedOptions, itemNote);
    setModalVisible(false);
  };

  const currentOptions = shop.options;
  const optionsExtraTotal = selectedOptions.reduce((s, o) => s + o.extra_price, 0);
  const modalItemTotal = selectedItem ? (selectedItem.price + optionsExtraTotal) * quantity : 0;

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backText}>← กลับ</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle} numberOfLines={1}>
          {shop.name}
        </Text>
        <TouchableOpacity
          style={styles.cartIconBtn}
          onPress={() => router.push('/(customer)/cart')}
        >
          <Text style={{ fontSize: 18 }}>🛍️</Text>
          {itemCount > 0 && (
            <View style={styles.headerCartBadge}>
              <Text style={styles.headerCartBadgeText}>{itemCount}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Restaurant Header Banner */}
        <View style={styles.restaurantCard}>
          <Text style={styles.resCategory}>{shop.category}</Text>
          <Text style={styles.resName}>{shop.name}</Text>
          <Text style={styles.resDesc}>{shop.description}</Text>

          <View style={styles.metaRow}>
            <Text style={styles.ratingText}>
              ⭐ {shop.rating} ({shop.reviewCount} รีวิว)
            </Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.metaText}>⏱ {shop.prepTime}</Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.metaText}>📍 {shop.distance}</Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.feeText}>ค่าส่งเริ่มต้น ฿{shop.deliveryFee}</Text>
          </View>
        </View>

        {/* Menu Section */}
        <Text style={styles.sectionTitle}>เมนูแนะนำยอดนิยม</Text>

        <View style={styles.menuList}>
          {shop.menu.map((item) => (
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
                <Text style={styles.menuPrice}>฿{item.price}</Text>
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

      {/* Add Item Modal */}
      <Modal visible={modalVisible} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {selectedItem && (
              <>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>{selectedItem.name}</Text>
                  <TouchableOpacity onPress={() => setModalVisible(false)}>
                    <Text style={styles.closeBtn}>✕</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.modalPrice}>ราคาเริ่มต้น ฿{selectedItem.price}</Text>

                {currentOptions.length > 0 && (
                  <View style={styles.optionsBox}>
                    <Text style={styles.optionsHeader}>เลือกท็อปปิ้ง / รายละเอียดเพิ่มเติม</Text>
                    {currentOptions.map((opt) => {
                      const isSelected = selectedOptions.some((o) => o.id === opt.id);
                      return (
                        <TouchableOpacity
                          key={opt.id}
                          style={[styles.optRow, isSelected && styles.optRowSelected]}
                          onPress={() => toggleOption(opt)}
                        >
                          <Text
                            style={[styles.optName, isSelected && styles.optNameSelected]}
                          >
                            {opt.name}
                          </Text>
                          <Text style={styles.optExtra}>
                            {opt.extra_price > 0 ? `+฿${opt.extra_price}` : 'ฟรี'}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}

                <Text style={styles.noteLabel}>ข้อความเพิ่มเติมถึงร้านอาหาร (ถ้ามี)</Text>
                <TextInput
                  style={styles.noteInput}
                  placeholder="เช่น ไม่ใส่ผักชี, เผ็ดน้อย, แยกน้ำซุป..."
                  placeholderTextColor="#71717A"
                  value={itemNote}
                  onChangeText={setItemNote}
                />

                <View style={styles.qtyControlRow}>
                  <View style={styles.qtyButtonGroup}>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => setQuantity(Math.max(1, quantity - 1))}
                    >
                      <Text style={styles.qtyBtnText}>-</Text>
                    </TouchableOpacity>
                    <Text style={styles.qtyCount}>{quantity}</Text>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => setQuantity(quantity + 1)}
                    >
                      <Text style={styles.qtyBtnText}>+</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity style={styles.modalAddBtn} onPress={handleAddToCart}>
                    <Text style={styles.modalAddBtnText}>
                      ใส่ตะกร้า • ฿{modalItemTotal}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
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
    fontWeight: '800',
  },
  topBarTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 10,
  },
  cartIconBtn: {
    position: 'relative',
    padding: 6,
  },
  headerCartBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    backgroundColor: '#FACC15',
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  headerCartBadgeText: {
    color: '#000000',
    fontSize: 10,
    fontWeight: '900',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 100,
  },
  restaurantCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#242428',
    padding: 16,
    marginBottom: 20,
  },
  resCategory: {
    fontSize: 11,
    color: '#FACC15',
    fontWeight: '800',
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  resName: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  resDesc: {
    fontSize: 13,
    color: '#A1A1AA',
    lineHeight: 18,
    marginBottom: 12,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  ratingText: {
    fontSize: 12,
    color: '#FACC15',
    fontWeight: '700',
  },
  dot: {
    color: '#52525B',
  },
  metaText: {
    fontSize: 12,
    color: '#D4D4D8',
  },
  feeText: {
    fontSize: 12,
    color: '#4ADE80',
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 14,
  },
  menuList: {
    gap: 12,
  },
  menuCard: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
    justifyContent: 'space-between',
  },
  menuInfo: {
    flex: 1,
    marginRight: 12,
    justifyContent: 'center',
  },
  menuName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  menuDesc: {
    fontSize: 12,
    color: '#71717A',
    lineHeight: 16,
    marginBottom: 8,
  },
  menuPrice: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FACC15',
  },
  menuImage: {
    width: 90,
    height: 90,
    borderRadius: 12,
  },
  floatingBar: {
    position: 'absolute',
    bottom: 20,
    left: 16,
    right: 16,
    backgroundColor: '#18181B',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.5,
    shadowRadius: 10,
  },
  floatingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  floatingBadge: {
    backgroundColor: '#FACC15',
    color: '#000000',
    fontWeight: '900',
    fontSize: 12,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  floatingTotal: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  viewCartButton: {
    backgroundColor: '#FACC15',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  viewCartText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#121214',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: '#2A2A2E',
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
    flex: 1,
  },
  closeBtn: {
    color: '#A1A1AA',
    fontSize: 20,
    padding: 4,
  },
  modalPrice: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 16,
  },
  optionsBox: {
    marginBottom: 14,
  },
  optionsHeader: {
    fontSize: 12,
    fontWeight: '800',
    color: '#A1A1AA',
    marginBottom: 8,
  },
  optRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#1A1A1D',
    borderWidth: 1,
    borderColor: '#26262B',
    borderRadius: 10,
    padding: 12,
    marginBottom: 6,
  },
  optRowSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#262214',
  },
  optName: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
  },
  optNameSelected: {
    color: '#FACC15',
    fontWeight: '800',
  },
  optExtra: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
  },
  noteLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A1A1AA',
    marginBottom: 6,
  },
  noteInput: {
    backgroundColor: '#1A1A1D',
    borderWidth: 1,
    borderColor: '#2E2E34',
    borderRadius: 10,
    padding: 10,
    color: '#FFFFFF',
    fontSize: 13,
    marginBottom: 16,
  },
  qtyControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  qtyButtonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E1E22',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2F2F35',
  },
  qtyBtn: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: {
    color: '#FACC15',
    fontSize: 20,
    fontWeight: '800',
  },
  qtyCount: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    paddingHorizontal: 8,
  },
  modalAddBtn: {
    flex: 1,
    height: 48,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalAddBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
});
