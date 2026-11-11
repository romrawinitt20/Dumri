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
import { useUserLocation } from '../../../src/utils/userLocation';
import { calculateDistanceKm, calculateDeliveryFee, SHOP_COORDINATES } from '../../../src/utils/pricing';
import { WhiteHomeIcon } from '../../../src/components/WhiteHomeIcon';
import { MenuService } from '../../../src/services/menuService';

// Multi-shop catalog matching the showcase design
const KHAO_MAN_GAI_SHOP = {
  id: 2,
  name: 'Khao Man Gai Midnight',
  category: 'ข้าวมันไก่ • อาหารจานด่วน',
  description: 'ข้าวมันไก่ตอนสูตรเด็ด ไก่นุ่ม น้ำจิ้มเต้าเจี้ยวรสเด็ด เปิดบริการดึก',
  rating: '4.9',
  reviewCount: 168,
  prepTime: '15 นาที',
  distance: '2.2 กม.',
  deliveryFee: '20',
  menu: [
    {
      id: 201,
      merchant_id: 2,
      category_id: 1,
      name: 'ข้าวมันไก่ตอนเนื้อน่อง',
      description: 'ไก่ตอนต้มเนื้อนุ่มชุ่มฉ่ำ ข้าวมันหอมกระเทียม พร้อมน้ำจิ้มเต้าเจี้ยวและน้ำซุป',
      price: 65,
      image_url:
        'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400',
      is_available: true,
      sort_order: 1,
    },
    {
      id: 202,
      merchant_id: 2,
      category_id: 1,
      name: 'ข้าวมันไก่ทอดกรอบ',
      description: 'สะโพกไก่ชุบแป้งทอดกรอบนอกนุ่มใน น้ำจิ้มไก่หวานสูตรเด็ด',
      price: 65,
      image_url:
        'https://images.unsplash.com/photo-1541544741938-0af808871cc0?q=80&w=400',
      is_available: true,
      sort_order: 2,
    },
    {
      id: 203,
      merchant_id: 2,
      category_id: 1,
      name: 'ข้าวมันไก่ผสม (ต้ม+ทอด)',
      description: 'ครบเครื่องทั้งไก่ต้มเนื้อน่องและไก่ทอดกรอบ อิ่มจุใจ',
      price: 75,
      image_url:
        'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=400',
      is_available: true,
      sort_order: 3,
    },
    {
      id: 204,
      merchant_id: 2,
      category_id: 2,
      name: 'ต้มยำไก่มะนาวดอง',
      description: 'ต้มยำน้ำใสรสจัดจ้าน หอมกลิ่นมะนาวดอง ซดคล่องคอ',
      price: 55,
      image_url:
        'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=400',
      is_available: true,
      sort_order: 4,
    },
    {
      id: 205,
      merchant_id: 2,
      category_id: 3,
      name: 'ชาไทยเย็น หวานมัน',
      description: 'ชาไทยแท้ ชงสด หอมเข้มข้น หวานมันกำลังดี',
      price: 35,
      image_url:
        'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=400',
      is_available: true,
      sort_order: 5,
    },
  ],
  options: [
    { id: 301, name: 'เพิ่มตับไก่', extra_price: 15 },
    { id: 302, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
    { id: 303, name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
    { id: 304, name: 'เพิ่มข้าวมัน', extra_price: 15 },
  ],
};

const SHOP_CATALOG: Record<
  string,
  typeof KHAO_MAN_GAI_SHOP
> = {
  '1': KHAO_MAN_GAI_SHOP,
  '2': KHAO_MAN_GAI_SHOP,
  '3': KHAO_MAN_GAI_SHOP,
  '4': KHAO_MAN_GAI_SHOP,
};
 export default function ShopDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const shopId = id || '1';
  const shop = SHOP_CATALOG[shopId] || SHOP_CATALOG['1'];

  const { addItem, itemCount, subtotal, setCartMerchant } = useCart();
  const { coords } = useUserLocation();

  // Calculate actual distance & delivery fee dynamically
  const shopCoords = SHOP_COORDINATES[shop.id || 2] || SHOP_COORDINATES[2];
  const currentCoords = coords || { lat: 13.7797, lng: 100.5447 };
  const realDistanceKm = calculateDistanceKm(shopCoords.lat, shopCoords.lng, currentCoords.lat, currentCoords.lng);
  const realDeliveryFee = calculateDeliveryFee(realDistanceKm);
  const prepTime = realDistanceKm > 5 ? '30-40 นาที' : realDistanceKm > 2.5 ? '20-25 นาที' : '15 นาที';

  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [selectedOptions, setSelectedOptions] = useState<CartItemOption[]>([]);
  const [itemNote, setItemNote] = useState('');
  const [menuItems, setMenuItems] = useState<MenuItem[]>(shop.menu);

  useEffect(() => {
    setCartMerchant(shop.id, shop.name);
  }, [shopId]);

  useEffect(() => {
    let isMounted = true;
    MenuService.getMenuItems(shop.id || 2).then((data) => {
      if (isMounted && data && data.length > 0) {
        setMenuItems(data);
      }
    });

    const unsubscribe = MenuService.subscribe((updated) => {
      if (isMounted && updated && updated.length > 0) {
        setMenuItems(updated);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [shop.id]);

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

  const currentOptions: CartItemOption[] =
    selectedItem?.options && selectedItem.options.length > 0
      ? selectedItem.options
      : shop.options;
  const optionsExtraTotal = selectedOptions.reduce((s, o) => s + o.extra_price, 0);
  const modalItemTotal = selectedItem ? (selectedItem.price + optionsExtraTotal) * quantity : 0;

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Bar */}
      <View style={styles.topBar}>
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
        <Text style={styles.topBarTitle} numberOfLines={1}>
          {shop.name}
        </Text>
        <View style={styles.topBarRight}>
          <TouchableOpacity
            style={styles.topBarIconBtn}
            onPress={() => router.push('/(customer)')}
            accessibilityLabel="กลับหน้าหลัก"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cartIconBtn}
            onPress={() => router.push('/(customer)/cart')}
            accessibilityLabel="รถเข็นสินค้า"
          >
            <Text style={{ fontSize: 18 }}>🛒</Text>
            {itemCount > 0 && (
              <View style={styles.headerCartBadge}>
                <Text style={styles.headerCartBadgeText}>{itemCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Restaurant Header Banner */}
        <View style={styles.restaurantCard}>
          <Text style={styles.resCategory}>{shop.category}</Text>
          <Text style={styles.resName}>{shop.name}</Text>
          <Text style={styles.resDesc}>{shop.description}</Text>

          <View style={styles.metaRow}>
            <Text style={styles.ratingText}>
              ★ {shop.rating} ({shop.reviewCount} รีวิว)
            </Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.metaText}>⏱ {prepTime}</Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.metaText}>📍 {realDistanceKm} กม.</Text>
            <Text style={styles.dot}>•</Text>
            <Text style={styles.feeText}>ค่าส่งเริ่มต้น ฿{realDeliveryFee}</Text>
          </View>
        </View>

        {/* Menu Section */}
        <Text style={styles.sectionTitle}>เมนูแนะนำยอดนิยม</Text>

        <View style={styles.menuList}>
          {menuItems.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={[styles.menuCard, !item.is_available && styles.menuCardUnavailable]}
              onPress={() => item.is_available && openItemModal(item)}
              activeOpacity={item.is_available ? 0.8 : 1}
            >
              <View style={styles.menuInfo}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[styles.menuName, !item.is_available && styles.menuNameUnavailable]}>
                    {item.name}
                  </Text>
                  {!item.is_available && (
                    <View style={styles.soldOutBadge}>
                      <Text style={styles.soldOutBadgeText}>หมด</Text>
                    </View>
                  )}
                </View>
                {item.description ? (
                  <Text style={styles.menuDesc} numberOfLines={2}>
                    {item.description}
                  </Text>
                ) : null}
                <Text style={styles.menuPrice}>฿{item.price}</Text>

                {item.options && item.options.length > 0 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                    {item.options.slice(0, 2).map((opt, idx) => (
                      <View key={idx} style={styles.shopOptionChip}>
                        <Text style={styles.shopOptionChipText}>
                          +{opt.name} ฿{opt.extra_price}
                        </Text>
                      </View>
                    ))}
                    {item.options.length > 2 && (
                      <View style={styles.shopOptionChip}>
                        <Text style={styles.shopOptionChipText}>+{item.options.length - 2} ตัวเลือก</Text>
                      </View>
                    )}
                  </View>
                )}
              </View>

              {item.image_url ? (
                <Image
                  source={{ uri: item.image_url }}
                  style={[styles.menuImage, !item.is_available && { opacity: 0.4 }]}
                  resizeMode="cover"
                />
              ) : (
                <View style={[styles.menuImage, styles.menuImagePlaceholder]}>
                  <Text style={{ fontSize: 24 }}>🍲</Text>
                </View>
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
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  topBarIconBtn: {
    padding: 6,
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
  menuCardUnavailable: {
    opacity: 0.6,
    backgroundColor: '#0F0F11',
  },
  menuNameUnavailable: {
    color: '#71717A',
  },
  soldOutBadge: {
    backgroundColor: '#EF4444',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
  },
  soldOutBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  shopOptionChip: {
    backgroundColor: '#1E1E22',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2A2A30',
  },
  shopOptionChipText: {
    color: '#A1A1AA',
    fontSize: 10,
    fontWeight: '600',
  },
  menuImagePlaceholder: {
    backgroundColor: '#1E1E22',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2E2E33',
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
