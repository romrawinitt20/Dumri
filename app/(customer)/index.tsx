import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  RefreshControl,
  SafeAreaView,
  Platform,
  Modal,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { useCart } from '../../src/context/CartContext';
import { useUserLocation } from '../../src/utils/userLocation';
import { calculateDeliveryFee, calculateDistanceKm, SHOP_COORDINATES } from '../../src/utils/pricing';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { TabIcon } from '../../src/components/TabIcon';
import type { AppRole } from '../../src/types/database.types';

const CATEGORIES = [
  'ทั้งหมด',
  'ข้าวมันไก่',
  'เครื่องดื่ม',
];

export default function CustomerHomeScreen() {
  const router = useRouter();
  const { signOut } = useAuth();
  const { itemCount } = useCart();
  const scrollRef = useRef<ScrollView>(null);
  const [activeCategory, setActiveCategory] = useState('ทั้งหมด');
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const { locationName, coords, setManualLocation, refreshLocation } = useUserLocation();
  const [selectedAddressText, setSelectedAddressText] = useState(locationName || 'ตำแหน่งปัจจุบัน');

  const handleHomePress = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    setActiveCategory('ทั้งหมด');
    setSearchQuery('');
    setSearchVisible(false);
  };

  useEffect(() => {
    if (locationName && locationName !== 'กำลังระบุตำแหน่ง...') {
      setSelectedAddressText(locationName);
    }
  }, [locationName]);

  // Dynamically calculate actual distance and delivery fee from user coords to Khao Man Gai Midnight
  const shopCoords = SHOP_COORDINATES[2] || { lat: 13.7920, lng: 100.5500 };
  const currentCoords = coords || { lat: 13.7797, lng: 100.5447 };
  const realDistanceKm = calculateDistanceKm(shopCoords.lat, shopCoords.lng, currentCoords.lat, currentCoords.lng);
  const realDeliveryFee = calculateDeliveryFee(realDistanceKm);
  const prepTime = realDistanceKm > 5 ? '30-40 นาที' : realDistanceKm > 2.5 ? '20-25 นาที' : '15 นาที';

  const liveShops = [
    {
      id: '2',
      name: 'Khao Man Gai Midnight',
      category: 'ข้าวมันไก่',
      description: 'ข้าวมันไก่ตอนสูตรเด็ด ไก่นุ่ม น้ำจิ้มเต้าเจี้ยวรสเด็ด เปิดบริการดึก',
      rating: '4.9',
      prepTime,
      distance: `${realDistanceKm} กม.`,
      deliveryFee: String(realDeliveryFee),
      isOpen: true,
      image:
        'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=800&auto=format&fit=crop',
    },
  ];

  // Modals
  const [showLocationModal, setShowLocationModal] = useState(false);

  const onRefresh = () => {
    setRefreshing(true);
    refreshLocation().finally(() => setRefreshing(false));
  };

  const filteredShops = liveShops.filter((shop) => {
    const matchesCat =
      activeCategory === 'ทั้งหมด' ||
      shop.category.toLowerCase().includes(activeCategory.toLowerCase());
    const matchesQuery =
      searchQuery.trim() === '' ||
      shop.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      shop.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      shop.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesQuery;
  });

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Top Header Bar */}
      <View style={styles.header}>
        {/* Brand Logo */}
        <View style={styles.brandContainer}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoBadgeText}>D</Text>
          </View>
          <Text style={styles.brandTitle}>DUM—RI</Text>
        </View>

        {/* Right Actions */}
        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.locationButton}
            onPress={() => setShowLocationModal(true)}
            activeOpacity={0.8}
          >
            <Text style={styles.pinIcon}>📍</Text>
            <Text style={styles.locationText} numberOfLines={1}>
              {selectedAddressText}
            </Text>
          </TouchableOpacity>

          {/* Home Button (รูปบ้านสีขาวล้วนเพื่อกลับหน้าหลัก) */}
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={handleHomePress}
            activeOpacity={0.8}
            accessibilityLabel="หน้าหลัก"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>

          {/* Cart Button (รูปรถเข็นสินค้า) */}
          <TouchableOpacity
            style={styles.cartButton}
            onPress={() => router.push('/(customer)/cart')}
            activeOpacity={0.8}
            accessibilityLabel="รถเข็นสินค้า"
          >
            <Text style={styles.cartIcon}>🛒</Text>
            {itemCount > 0 && (
              <View style={styles.cartBadge}>
                <Text style={styles.cartBadgeText}>{itemCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FACC15" />
        }
      >
        {/* Hero Headline Section */}
        <View style={styles.heroSection}>
          <View style={styles.heroTextContainer}>
            <Text style={styles.deliveryEstimate}>ส่งถึงคุณใน 20–35 นาที</Text>
            <Text style={styles.heroHeadline}>วันนี้อยากกิน</Text>
            <Text style={styles.heroHeadline}>อะไรดี?</Text>
          </View>

          <View style={styles.heroControls}>
            <TouchableOpacity
              style={[styles.heroControlBtn, searchVisible && styles.heroControlBtnActive]}
              onPress={() => setSearchVisible(!searchVisible)}
              activeOpacity={0.8}
              accessibilityLabel="ค้นหาร้านอาหาร"
            >
              <TabIcon name="search" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Search input when open */}
        {searchVisible && (
          <View style={styles.searchBox}>
            <TabIcon name="search" size={16} color="#FFFFFF" style={{ marginRight: 10 }} />
            <TextInput
              style={styles.searchInput}
              placeholder="ค้นหาร้านอาหาร หรือเมนูที่ชอบ..."
              placeholderTextColor="#71717A"
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoFocus
            />
            {searchQuery ? (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Text style={styles.clearSearch}>✕</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}

        {/* Horizontal Categories */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryScroll}
        >
          {CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat;
            return (
              <TouchableOpacity
                key={cat}
                style={[styles.categoryChip, isActive && styles.categoryChipActive]}
                onPress={() => setActiveCategory(cat)}
              >
                <Text
                  style={[styles.categoryChipText, isActive && styles.categoryChipTextActive]}
                >
                  {cat}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Section Header */}
        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionSubtitle}>ร้านที่เปิดให้บริการตอนนี้</Text>
            <Text style={styles.sectionTitle}>ใกล้คุณ</Text>
          </View>
          <Text style={styles.shopCount}>{filteredShops.length} ร้าน</Text>
        </View>

        {/* Shop Cards List */}
        <View style={styles.shopListContainer}>
          {filteredShops.map((shop) => (
            <TouchableOpacity
              key={shop.id}
              style={styles.shopCard}
              activeOpacity={0.88}
              onPress={() =>
                router.push({
                  pathname: '/(customer)/shop/[id]',
                  params: { id: shop.id },
                })
              }
            >
              {/* Image with Open Badge */}
              <View style={styles.cardImageContainer}>
                <Image source={{ uri: shop.image }} style={styles.cardImage} resizeMode="cover" />
                <View style={styles.badgeOpen}>
                  <Text style={styles.badgeOpenText}>เปิดอยู่</Text>
                </View>
              </View>

              {/* Card Body */}
              <View style={styles.cardBody}>
                {/* Category & Title */}
                <View style={styles.cardTopRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.cardCategory}>{shop.category}</Text>
                    <Text style={styles.cardTitle} numberOfLines={1}>
                      {shop.name}
                    </Text>
                  </View>
                  <View style={styles.ratingBadge}>
                    <Text style={styles.starIcon}>★</Text>
                    <Text style={styles.ratingValue}>{shop.rating}</Text>
                  </View>
                </View>

                {/* Description */}
                <Text style={styles.cardDesc} numberOfLines={1}>
                  {shop.description}
                </Text>

                {/* Meta Row: Time, Distance, Delivery Fee */}
                <View style={styles.cardMetaRow}>
                  <View style={styles.cardMetaLeft}>
                    <Text style={styles.metaIcon}>🕒</Text>
                    <Text style={styles.metaText}>{shop.prepTime}</Text>
                    <Text style={styles.metaIconSpacer}>📍</Text>
                    <Text style={styles.metaText}>{shop.distance}</Text>
                  </View>

                  <View style={styles.cardMetaRight}>
                    <Text style={styles.deliveryFeeText}>ส่ง ฿{shop.deliveryFee}</Text>
                  </View>
                </View>
              </View>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {/* Location Picker Modal */}
      <Modal visible={showLocationModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>📍 เลือกจุดจัดส่ง (คำนวณค่าส่งตามระยะจริง)</Text>
            <Text style={styles.modalSub}>
              ค่าจัดส่งจะคำนวณตามพิกัดและระยะห่างจริงจากร้าน Khao Man Gai Midnight
            </Text>

            <TouchableOpacity
              style={[styles.addrPickBtn, { borderColor: '#FACC15', borderWidth: 1 }]}
              onPress={() => {
                refreshLocation();
                setShowLocationModal(false);
              }}
            >
              <Text style={[styles.addrPickLabel, { color: '#FACC15' }]}>
                🛰️ ตรวจจับพิกัด GPS สดอัตโนมัติ
              </Text>
              <Text style={styles.addrPickDetail}>
                ใช้ GPS ปัจจุบันของเครื่อง ({coords ? `${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)}` : 'เปิดการระบุตำแหน่ง'})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.addrPickBtn}
              onPress={() => {
                setManualLocation('คอนโด ลิฟวิง อารีย์ ซอย 1', { lat: 13.7797, lng: 100.5447 });
                setSelectedAddressText('คอนโด ลิฟวิง อารีย์ ซอย 1');
                setShowLocationModal(false);
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.addrPickLabel}>🏠 คอนโด (บ้าน - อารีย์ ซอย 1)</Text>
                <Text style={{ color: '#4ADE80', fontWeight: '800', fontSize: 12 }}>1.5 กม. • ฿15</Text>
              </View>
              <Text style={styles.addrPickDetail}>
                คอนโด ลิฟวิง อารีย์ ซอย 1, พญาไท, กรุงเทพฯ (ห้อง 804)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.addrPickBtn}
              onPress={() => {
                setManualLocation('เอสพี ทาวเวอร์ ถ.พหลโยธิน', { lat: 13.7845, lng: 100.5480 });
                setSelectedAddressText('เอสพี ทาวเวอร์ พหลโยธิน');
                setShowLocationModal(false);
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.addrPickLabel}>🏢 ที่ทำงาน (เอสพี ทาวเวอร์)</Text>
                <Text style={{ color: '#4ADE80', fontWeight: '800', fontSize: 12 }}>0.9 กม. • ฿15</Text>
              </View>
              <Text style={styles.addrPickDetail}>
                อาคารเอสพี ทาวเวอร์ ถ.พหลโยธิน สามเสนใน พญาไท (ชั้น 12)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.addrPickBtn}
              onPress={() => {
                setManualLocation('สยามพารากอน, ปทุมวัน', { lat: 13.7460, lng: 100.5348 });
                setSelectedAddressText('สยามพารากอน, ปทุมวัน');
                setShowLocationModal(false);
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.addrPickLabel}>🛍️ สยามพารากอน (ปทุมวัน)</Text>
                <Text style={{ color: '#FACC15', fontWeight: '800', fontSize: 12 }}>5.4 กม. • ฿30</Text>
              </View>
              <Text style={styles.addrPickDetail}>
                ถนนพระรามที่ 1 แขวงปทุมวัน เขตปทุมวัน กรุงเทพฯ
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.addrPickBtn}
              onPress={() => {
                setManualLocation('เดอะมอลล์ งามวงศ์วาน', { lat: 13.8580, lng: 100.5410 });
                setSelectedAddressText('เดอะมอลล์ งามวงศ์วาน');
                setShowLocationModal(false);
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.addrPickLabel}>🚗 เดอะมอลล์ งามวงศ์วาน</Text>
                <Text style={{ color: '#FB923C', fontWeight: '800', fontSize: 12 }}>7.4 กม. • ฿38</Text>
              </View>
              <Text style={styles.addrPickDetail}>
                ถนนงามวงศ์วาน บางเขน เมืองนนทบุรี นนทบุรี
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setShowLocationModal(false)}
            >
              <Text style={styles.modalCloseText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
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
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#141416',
    backgroundColor: '#050505',
  },
  brandContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoBadge: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  logoBadgeText: {
    color: '#000000',
    fontSize: 18,
    fontWeight: '900',
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 2,
    color: '#FACC15',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  locationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#222225',
    maxWidth: 150,
  },
  pinIcon: {
    fontSize: 12,
    marginRight: 4,
  },
  locationText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D4D4D8',
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#121214',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#222225',
  },
  actionIcon: {
    fontSize: 15,
  },
  cartButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2F2F35',
    position: 'relative',
  },
  cartIcon: {
    fontSize: 16,
  },
  cartBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#FACC15',
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  cartBadgeText: {
    color: '#000000',
    fontSize: 11,
    fontWeight: '900',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 40,
  },
  heroSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 16,
  },
  heroTextContainer: {
    flex: 1,
  },
  deliveryEstimate: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FACC15',
    marginBottom: 6,
  },
  heroHeadline: {
    fontSize: 32,
    fontWeight: '900',
    color: '#FFFFFF',
    lineHeight: 38,
    letterSpacing: -0.5,
  },
  heroControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  heroControlBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#121214',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#242428',
  },
  heroControlBtnActive: {
    borderColor: '#FACC15',
    backgroundColor: '#1C1917',
  },
  heroControlIcon: {
    fontSize: 16,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    marginHorizontal: 20,
    marginBottom: 16,
    paddingHorizontal: 14,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  searchBoxIcon: {
    fontSize: 15,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  clearSearch: {
    color: '#71717A',
    fontSize: 14,
    padding: 4,
  },
  categoryScroll: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    gap: 8,
  },
  categoryChip: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
  },
  categoryChipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  categoryChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  categoryChipTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  sectionSubtitle: {
    fontSize: 12,
    color: '#71717A',
    fontWeight: '600',
    marginBottom: 2,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  shopCount: {
    fontSize: 13,
    color: '#71717A',
    fontWeight: '600',
  },
  shopListContainer: {
    paddingHorizontal: 20,
    gap: 16,
  },
  shopCard: {
    backgroundColor: '#0F0F11',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#1E1E22',
  },
  cardImageContainer: {
    width: '100%',
    height: 180,
    position: 'relative',
    backgroundColor: '#18181B',
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  badgeOpen: {
    position: 'absolute',
    top: 12,
    left: 12,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  badgeOpenText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  cardBody: {
    padding: 14,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 4,
  },
  cardCategory: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  starIcon: {
    color: '#FACC15',
    fontSize: 14,
  },
  ratingValue: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  cardDesc: {
    fontSize: 13,
    color: '#A1A1AA',
    marginBottom: 10,
    lineHeight: 18,
  },
  cardMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#19191D',
  },
  cardMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaIcon: {
    fontSize: 13,
    marginRight: 4,
  },
  metaText: {
    fontSize: 13,
    color: '#D4D4D8',
    fontWeight: '600',
  },
  metaIconSpacer: {
    fontSize: 13,
    marginLeft: 8,
    marginRight: 4,
  },
  cardMetaRight: {},
  deliveryFeeText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#2A2A2E',
    borderRadius: 18,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 6,
  },
  modalSub: {
    fontSize: 12,
    color: '#A1A1AA',
    marginBottom: 14,
  },
  addrPickBtn: {
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  addrPickLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  addrPickDetail: {
    fontSize: 12,
    color: '#A1A1AA',
  },
  rolePickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  rolePickTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  rolePickSub: {
    fontSize: 11,
    color: '#9CA3AF',
  },
  modalCloseBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  modalCloseText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
});
