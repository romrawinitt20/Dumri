import React, { useEffect, useState } from 'react';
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
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';

// Showcase shops matching the design
const SHOWCASE_SHOPS = [
  {
    id: '1',
    name: 'เส้น • สาย • ดึก',
    category: 'ก๋วยเตี๋ยว',
    description: 'ก๋วยเตี๋ยวต้มยำรสจัด วัตถุดิบพรีเมียม เปิดถึงเที่ยงคืน',
    rating: '4.9',
    prepTime: '18 นาที',
    distance: '0.8 กม.',
    deliveryFee: '15',
    isOpen: true,
    image:
      'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=800&auto=format&fit=crop',
  },
  {
    id: '2',
    name: 'NORI LAB',
    category: 'อาหารญี่ปุ่น',
    description: 'ซูชิและดงบุริสไตล์โมเดิร์น วัตถุดิบสดใหม่ทุกวัน',
    rating: '4.8',
    prepTime: '30 นาที',
    distance: '2.4 กม.',
    deliveryFee: '32',
    isOpen: true,
    image:
      'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?q=80&w=800&auto=format&fit=crop',
  },
  {
    id: '3',
    name: 'เบอร์เกอร์ ทรัฟเฟิล คลับ',
    category: 'เบอร์เกอร์',
    description: 'เบอร์เกอร์เนื้อวากิวและซอสทรัฟเฟิล ขนมปังบริยอชอบสดใหม่',
    rating: '4.9',
    prepTime: '20 นาที',
    distance: '1.5 กม.',
    deliveryFee: '25',
    isOpen: true,
    image:
      'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?q=80&w=800&auto=format&fit=crop',
  },
  {
    id: '4',
    name: 'ตำแซ่บ ครกหลวง',
    category: 'ส้มตำ/อีสาน',
    description: 'ส้มตำรสแซ่บ ปลาร้าต้มสุกหอมนัว ไก่ย่างเขาสวนกวาง',
    rating: '4.7',
    prepTime: '15 นาที',
    distance: '1.2 กม.',
    deliveryFee: '15',
    isOpen: true,
    image:
      'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=800&auto=format&fit=crop',
  },
];

const CATEGORIES = [
  'ทั้งหมด',
  'ก๋วยเตี๋ยว',
  'อาหารญี่ปุ่น',
  'เบอร์เกอร์',
  'อาหารไทย',
  'ส้มตำ/อีสาน',
  'เครื่องดื่ม',
];

export default function CustomerHomeScreen() {
  const router = useRouter();
  const { signOut } = useAuth();
  const [activeCategory, setActiveCategory] = useState('ทั้งหมด');
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [shops, setShops] = useState(SHOWCASE_SHOPS);

  const fetchLiveShops = async () => {
    try {
      const { data, error } = await supabase.rpc('fn_list_shops', {
        p_lat: 16.8,
        p_lng: 103.2,
      });

      if (!error && data && data.length > 0) {
        // Map live shops
        const mapped = data.map((item: any, idx: number) => ({
          id: item.user_id?.toString() || idx.toString(),
          name: item.shop_name,
          category: item.category || 'อาหารทั่วไป',
          description: 'อาหารรสเลิศ วัตถุดิบคัดสรรอย่างดี',
          rating: Number(item.rating_avg || 5.0).toFixed(1),
          prepTime: `${item.prep_time_min || 20} นาที`,
          distance: `${Number(item.distance_km || 1.2).toFixed(1)} กม.`,
          deliveryFee: '15',
          isOpen: item.is_open,
          image:
            item.cover_url ||
            SHOWCASE_SHOPS[idx % SHOWCASE_SHOPS.length].image,
        }));
        setShops(mapped);
      } else {
        // Use showcase matching the reference design
        setShops(SHOWCASE_SHOPS);
      }
    } catch {
      setShops(SHOWCASE_SHOPS);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchLiveShops();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    fetchLiveShops();
  };

  const filteredShops = shops.filter((shop) => {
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
          <TouchableOpacity style={styles.locationButton}>
            <Text style={styles.pinIcon}>📍</Text>
            <Text style={styles.locationText} numberOfLines={1}>
              อารีย์, กรุงเทพฯ
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.iconBtn} onPress={() => router.push('/(customer)/orders')}>
            <Text style={styles.actionIcon}>🕒</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.iconBtn} onPress={signOut}>
            <Text style={styles.actionIcon}>🚪</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.cartButton}
            onPress={() => router.push('/(customer)/cart')}
          >
            <Text style={styles.cartIcon}>🛍️</Text>
            <View style={styles.cartBadge}>
              <Text style={styles.cartBadgeText}>2</Text>
            </View>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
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
            >
              <Text style={styles.heroControlIcon}>🔍</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.heroControlBtn}>
              <Text style={styles.heroControlIcon}>⚙️</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Search input when open */}
        {searchVisible && (
          <View style={styles.searchBox}>
            <Text style={styles.searchBoxIcon}>🔍</Text>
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 12,
    backgroundColor: '#000000',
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
    marginRight: 8,
  },
  logoBadgeText: {
    color: '#000000',
    fontSize: 18,
    fontWeight: '900',
  },
  brandTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  locationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    marginRight: 6,
    maxWidth: 135,
  },
  pinIcon: {
    fontSize: 11,
    marginRight: 4,
  },
  locationText: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '600',
  },
  iconBtn: {
    padding: 6,
    marginLeft: 2,
  },
  actionIcon: {
    fontSize: 15,
  },
  cartButton: {
    position: 'relative',
    padding: 6,
    marginLeft: 4,
  },
  cartIcon: {
    fontSize: 17,
  },
  cartBadge: {
    position: 'absolute',
    top: 2,
    right: 0,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBadgeText: {
    color: '#000000',
    fontSize: 10,
    fontWeight: '900',
  },
  scrollView: {
    flex: 1,
    backgroundColor: '#050505',
  },
  scrollContent: {
    paddingBottom: 40,
  },
  heroSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 16,
  },
  heroTextContainer: {
    flex: 1,
  },
  deliveryEstimate: {
    color: '#EAB308',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 8,
  },
  heroHeadline: {
    color: '#FFFFFF',
    fontSize: 34,
    fontWeight: '900',
    lineHeight: 40,
    letterSpacing: -0.5,
  },
  heroControls: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 4,
  },
  heroControlBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#18181B',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  heroControlBtnActive: {
    backgroundColor: '#27272A',
    borderColor: '#FACC15',
  },
  heroControlIcon: {
    fontSize: 16,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    marginHorizontal: 18,
    marginBottom: 12,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  searchBoxIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#FFFFFF',
  },
  clearSearch: {
    color: '#A1A1AA',
    fontSize: 14,
    padding: 4,
  },
  categoryScroll: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 8,
  },
  categoryChip: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: '#18181B',
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  categoryChipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  categoryChipText: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
  },
  categoryChipTextActive: {
    color: '#000000',
    fontWeight: '800',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
  },
  sectionSubtitle: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '500',
    marginBottom: 2,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
  },
  shopCount: {
    color: '#71717A',
    fontSize: 13,
    fontWeight: '600',
  },
  shopListContainer: {
    paddingHorizontal: 18,
    gap: 16,
  },
  shopCard: {
    backgroundColor: '#141416',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#222225',
    marginBottom: 16,
  },
  cardImageContainer: {
    width: '100%',
    height: 180,
    position: 'relative',
    backgroundColor: '#1F1F23',
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  badgeOpen: {
    position: 'absolute',
    top: 12,
    left: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  badgeOpenText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  cardBody: {
    padding: 16,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 4,
  },
  cardCategory: {
    color: '#F59E0B',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(250, 204, 21, 0.12)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  starIcon: {
    color: '#FACC15',
    fontSize: 12,
    marginRight: 3,
  },
  ratingValue: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },
  cardDesc: {
    color: '#A1A1AA',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
  cardMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#222225',
  },
  cardMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaIcon: {
    fontSize: 12,
    marginRight: 4,
  },
  metaText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '600',
  },
  metaIconSpacer: {
    fontSize: 12,
    marginLeft: 12,
    marginRight: 4,
  },
  cardMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  deliveryFeeText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
