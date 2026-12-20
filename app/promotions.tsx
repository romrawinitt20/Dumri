import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Image,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { CleanLineIcon, GiftBox3DSvg } from '../src/components/CustomerGrabIcons';
import { makeFontStyle } from '../src/theme/typography';
import { useUserLocation } from '../src/utils/userLocation';
import { LAUNCH_HUB_COORDINATES, resolveFoodDeliveryDistanceAndFee } from '../src/utils/pricing';
import { supabase } from '../src/lib/supabase';
import { useCart } from '../src/context/CartContext';
import { useLanguage } from '../src/context/LanguageContext';
import {
  PromotionService,
  getPromotionSummaryText,
  getPromotionTypeLabel,
} from '../src/services/promotionService';
import {
  compareRankedShops,
  computeShopRankingScore,
} from '../src/utils/shopRanking';
import type { StorePromotion } from '../src/types/database.types';

interface PromoRestaurantItem {
  id: string;
  numericId: number;
  name: string;
  thaiName?: string;
  category: string;
  cuisineTag: string;
  description: string;
  rating: string;
  ratingAvg: number;
  reviewCount: number;
  reviewCountText: string;
  prepTime: string;
  distanceFallback: string;
  deliveryFeeFallback: string;
  promoBadge: string;
  promoTitle: string;
  promoDetail: string;
  highlightTag: string;
  isOpen: boolean;
  promotions: StorePromotion[];
  image: string;
  lat?: number;
  lng?: number;
  featuredPromoId?: number;
  hasMerchantPromo?: boolean;
  activePromoCount?: number;
}

// Founder Rule #30: Zero platform discount codes, zero free-delivery promos, zero fake franchises.
// Displays real verified local partner shops only (via RLS-safe fn_list_public_merchants RPC).
export default function PromotionsScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { coords } = useUserLocation();
  const { deliveryMode } = useCart();

  const [partnerShops, setPartnerShops] = useState<PromoRestaurantItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [activePromoFilter, setActivePromoFilter] = useState<'all' | 'has_promo' | 'near' | 'rating' | 'fast'>('all');

  const currentCoords = coords || LAUNCH_HUB_COORDINATES.siThat;

  useEffect(() => {
    let active = true;
    const loadShops = async () => {
      try {
        const [{ data, error }, promosMap] = await Promise.all([
          supabase.rpc('fn_list_public_merchants', {
            p_limit: 50,
            p_only_open: false,
          }),
          PromotionService.getAllActivePromotionsMap(),
        ]);

        if (!error && Array.isArray(data) && active) {
          setPartnerShops(
            data
              .filter((m: any) => m && m.shop_name && m.shop_name !== '[ร้านค้าถูกลบแล้ว]')
              .map((m: any) => {
                const merchantNumericId = Number(m.user_id);
                const merchantPromos = promosMap[merchantNumericId] || [];
                const topPromo = merchantPromos[0];
                const extraCount = Math.max(0, merchantPromos.length - 1);
                const mLat = Number(m.lat);
                const mLng = Number(m.lng);
                const hasLatLng =
                  Number.isFinite(mLat) && mLat !== 0 && Number.isFinite(mLng) && mLng !== 0;
                const reviewCount = Number(m.rating_count ?? m.review_count ?? 0);
                const ratingNum = Number(m.rating_avg ?? 0);
                const isOpen = m.is_open !== false;
                const rankInfo = computeShopRankingScore({
                  isOpen,
                  distanceKm: 0,
                  ratingAvg: ratingNum,
                  reviewCount,
                  promotions: merchantPromos,
                });
                return {
                  id: String(m.user_id),
                  numericId: merchantNumericId,
                  name: String(m.shop_name),
                  thaiName: String(m.shop_name),
                  category: String(m.category || 'ร้านอาหารพาร์ทเนอร์ DUMRI'),
                  cuisineTag: 'Thai',
                  description: String(m.description || 'ร้านอาหารพาร์ทเนอร์ใกล้คุณ'),
                  rating: reviewCount > 0 && ratingNum > 0 ? ratingNum.toFixed(1) : 'ใหม่',
                  ratingAvg: ratingNum,
                  reviewCount,
                  reviewCountText: reviewCount > 0 ? `${reviewCount} รีวิว` : 'ร้านใหม่',
                  prepTime: `${Number(m.prep_time_min) || 15} นาที`,
                  distanceFallback: '1.0',
                  deliveryFeeFallback: '15',
                  promoBadge:
                    rankInfo.bestPromoBadge ||
                    (topPromo ? `🔥 ${getPromotionTypeLabel(topPromo.promo_type)}` : '🪙 สะสมเหรียญดำริ'),
                  promoTitle: topPromo
                    ? topPromo.title
                    : 'สะสมเหรียญดำริทุกออเดอร์ 200฿ ขึ้นไป',
                  promoDetail: topPromo
                    ? `${getPromotionSummaryText(topPromo)}${extraCount > 0 ? ` (+อีก ${extraCount} โปร)` : ''} • หักส่วนลดอัตโนมัติตอนสั่งซื้อ`
                    : 'ราคาเท่าหน้าร้านจริง ค่าส่งเริ่มต้น 15 บาท ยุติธรรม ไม่บวกราคาอาหาร',
                  highlightTag: !isOpen ? 'ปิดชั่วคราว' : topPromo ? '🔥 มีโปรร้าน' : '★ ร้านพาร์ทเนอร์',
                  isOpen,
                  promotions: merchantPromos,
                  image: String(m.cover_url || m.storefront_image_url || ''),
                  lat: hasLatLng ? mLat : undefined,
                  lng: hasLatLng ? mLng : undefined,
                  featuredPromoId: topPromo?.id,
                  hasMerchantPromo: Boolean(topPromo),
                  activePromoCount: merchantPromos.length,
                };
              })
          );
        }
      } catch (e) {
        console.warn('Failed to load partner shops:', e);
      }
    };
    loadShops();
    return () => { active = false; };
  }, []);

  const computedPromoList = useMemo(() => {
    const list = partnerShops.map((shop) => {
      const sCoords =
        typeof shop.lat === 'number' && typeof shop.lng === 'number'
          ? { lat: shop.lat, lng: shop.lng }
          : LAUNCH_HUB_COORDINATES.siThat;
      const distQuote = resolveFoodDeliveryDistanceAndFee(sCoords, currentCoords, deliveryMode);
      const topPromo = shop.promotions[0];
      const extraCount = Math.max(0, shop.promotions.length - 1);
      const rankInfo = computeShopRankingScore(
        {
          isOpen: shop.isOpen,
          distanceKm: distQuote.distanceKm,
          ratingAvg: shop.ratingAvg,
          reviewCount: shop.reviewCount,
          promotions: shop.promotions,
        },
        Date.now(),
        language
      );
      const prepMin = parseInt(shop.prepTime, 10) || 15;
      return {
        ...shop,
        distanceKm: distQuote.distanceKm,
        deliveryFee: String(distQuote.realDeliveryFee),
        isOutOfRange: distQuote.isOutOfRange,
        ratingDisplay: shop.reviewCount > 0 && shop.ratingAvg > 0 ? shop.ratingAvg.toFixed(1) : tr('ใหม่', 'New'),
        reviewCountText:
          shop.reviewCount > 0
            ? tr(`${shop.reviewCount} รีวิว`, `${shop.reviewCount} reviews`)
            : tr('ร้านใหม่', 'New store'),
        prepTimeDisplay: tr(`${prepMin} นาที`, `${prepMin} min`),
        promoBadge:
          rankInfo.bestPromoBadge ||
          (topPromo
            ? `🔥 ${getPromotionTypeLabel(topPromo.promo_type, language)}`
            : tr('🪙 สะสมเหรียญดำริ', '🪙 Earn Dumri Coin')),
        promoTitle: topPromo
          ? topPromo.title
          : tr('สะสมเหรียญดำริทุกออเดอร์ 200฿ ขึ้นไป', 'Earn 1 Dumri Coin per 10 orders (฿200+)'),
        promoDetail: topPromo
          ? `${getPromotionSummaryText(topPromo, language)}${
              extraCount > 0
                ? tr(` (+อีก ${extraCount} โปร)`, ` (+${extraCount} more promo${extraCount > 1 ? 's' : ''})`)
                : ''
            } • ${tr('หักส่วนลดอัตโนมัติตอนสั่งซื้อ', 'Auto-applied at checkout')}`
          : tr(
              'ราคาเท่าหน้าร้านจริง ค่าส่งเริ่มต้น 15 บาท ยุติธรรม ไม่บวกราคาอาหาร',
              'True dine-in prices. Food delivery starts at ฿15 with zero markup.'
            ),
        highlightTag: !shop.isOpen
          ? tr('ปิด', 'Closed')
          : topPromo
          ? tr('🔥 มีโปรร้าน', '🔥 Store Promo')
          : tr('★ ร้านพาร์ทเนอร์', '★ Partner Store'),
      };
    });
    // จัดอันดับ: ร้านเปิดก่อน 100% + คะแนนรวม (ใกล้ 50% / ดาว 25% / โปรลดเยอะ 25%)
    return list.sort(compareRankedShops);
  }, [partnerShops, currentCoords, deliveryMode, language, tr]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedPromoList.filter((shop) => {
      const matchesSearch =
        !q ||
        shop.name.toLowerCase().includes(q) ||
        (shop.thaiName && shop.thaiName.toLowerCase().includes(q)) ||
        shop.promoTitle.toLowerCase().includes(q) ||
        shop.category.toLowerCase().includes(q);

      if (activePromoFilter === 'has_promo') {
        return matchesSearch && Boolean(shop.hasMerchantPromo);
      }
      if (activePromoFilter === 'near') {
        return matchesSearch && shop.distanceKm <= 2.5;
      }
      if (activePromoFilter === 'rating') {
        return matchesSearch && shop.reviewCount > 0 && parseFloat(shop.rating) >= 4.5;
      }
      if (activePromoFilter === 'fast') {
        return matchesSearch && parseInt(shop.prepTime, 10) <= 25;
      }
      return matchesSearch;
    });
  }, [computedPromoList, searchQuery, activePromoFilter]);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeContainer}>
      {/* Top Header Bar */}
      <View style={styles.topHeaderBar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(customer)'))}
          activeOpacity={0.8}
        >
          <CleanLineIcon name="arrow-left" size={22} color="#111827" />
        </TouchableOpacity>

        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>{tr('ร้านที่มีส่วนลดใกล้คุณ', 'Stores with Deals Nearby')}</Text>
          <Text style={styles.headerSubtitle}>{tr('รวมร้านอาหารมีโปรโมชั่น เรียงตามระยะทางใกล้ลูกค้าที่สุด', 'Stores with active promos ranked closest first')}</Text>
        </View>

        <TouchableOpacity
          style={styles.headerRightBtn}
          onPress={() => router.push('/cart')}
          activeOpacity={0.8}
        >
          <CleanLineIcon name="orders" size={22} color="#111827" />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Hero Fair-Price Policy Banner (Founder Rule #30) */}
        <View
          style={[
            styles.heroPromoCard,
            Platform.OS === 'web' &&
              ({
                backgroundImage:
                  'linear-gradient(130deg, #FEF9C3 0%, #FDE047 50%, #F59E0B 100%)',
              } as any),
          ]}
        >
          <View style={styles.heroPromoLeft}>
            <View style={styles.heroBadgePill}>
              <Text style={styles.heroBadgeText}>{tr('⚖️ นโยบายราคาเป็นธรรม DUMRI', '⚖️ DUMRI Fair-Price Policy')}</Text>
            </View>
            <Text style={styles.heroPromoTitle}>{tr('ราคาเท่าหน้าร้านจริง • สะสมเหรียญดำริ', 'True Dine-in Prices • Earn Dumri Coin')}</Text>
            <Text style={styles.heroPromoSubtitle}>
              {tr(
                'DUMRI ไม่มีโค้ดส่วนลดหรือส่งฟรีที่บวกราคาอาหารแฝง แต่เก็บ GP ต่ำเพื่อให้ลูกค้าได้ราคาจริงและสะสมเหรียญดำริแลกสิทธิพิเศษ',
                'DUMRI charges low GP with no inflated promo codes or hidden delivery fees, so you enjoy true prices and earn Dumri Coins.'
              )}
            </Text>
          </View>
          <View style={styles.heroPromoRight}>
            <GiftBox3DSvg size={72} />
          </View>
        </View>

        {/* Fair-Price & Dumri Coin Benefits Strip */}
        <View style={styles.voucherSection}>
          <Text style={styles.voucherSectionTitle}>{tr('🪙 สิทธิประโยชน์ของสมาชิก DUMRI (ไม่มีโค้ดส่วนลดปลอม)', '🪙 DUMRI Member Benefits (No Fake Vouchers)')}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.voucherScrollRow}
          >
            {[
              { code: 'FAIR-PRICE', label: tr('ราคาหน้าร้าน', 'Dine-in Price'), desc: tr('ไม่บวกเพิ่มเกินจริง', 'Zero menu markup') },
              { code: 'COIN-200', label: tr('1 เหรียญดำริ', '1 Dumri Coin'), desc: tr('10 ออเดอร์ (200฿+)', '10 orders (฿200+)') },
              { code: 'RIDER-100', label: tr('ค่าส่งอาหารเริ่ม 15฿', 'Food fee from ฿15'), desc: tr('คิดตามระยะทางจริง', 'True distance pricing') },
            ].map((v) => (
              <View key={v.code} style={styles.voucherTicket}>
                <View style={styles.voucherTicketLeft}>
                  <Text style={styles.voucherTicketLabel}>{v.label}</Text>
                  <Text style={styles.voucherTicketDesc}>{v.desc}</Text>
                </View>
              </View>
            ))}
          </ScrollView>
        </View>

        {/* Search Bar */}
        <View style={styles.searchBarContainer}>
          <View style={{ marginRight: 8 }}>
            <CleanLineIcon name="search" size={18} color="#6B7280" />
          </View>
          <TextInput
            style={styles.searchInput}
            placeholder={tr('ค้นหาร้านที่มีส่วนลด หรือชื่อโปรโมชั่น...', 'Search stores with deals or promo name...')}
            placeholderTextColor="#9CA3AF"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Text style={styles.clearSearchText}>✕</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Filter Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsRow}
        >
          <TouchableOpacity
            style={[styles.filterChip, activePromoFilter === 'all' && styles.filterChipActive]}
            onPress={() => setActivePromoFilter('all')}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterChipText, activePromoFilter === 'all' && styles.filterChipTextActive]}>
              {tr(`🏷️ ทั้งหมด (${partnerShops.length} ร้าน)`, `🏷️ All (${partnerShops.length})`)}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, activePromoFilter === 'has_promo' && styles.filterChipActive]}
            onPress={() => setActivePromoFilter('has_promo')}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterChipText, activePromoFilter === 'has_promo' && styles.filterChipTextActive]}>
              {tr(
                `🔥 มีโปรร้าน (${partnerShops.filter((s) => s.hasMerchantPromo).length})`,
                `🔥 Store Promos (${partnerShops.filter((s) => s.hasMerchantPromo).length})`
              )}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, activePromoFilter === 'near' && styles.filterChipActive]}
            onPress={() => setActivePromoFilter('near')}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterChipText, activePromoFilter === 'near' && styles.filterChipTextActive]}>
              {tr('📍 ใกล้ฉัน (≤2.5 กม.)', '📍 Nearby (≤2.5 km)')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, activePromoFilter === 'rating' && styles.filterChipActive]}
            onPress={() => setActivePromoFilter('rating')}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterChipText, activePromoFilter === 'rating' && styles.filterChipTextActive]}>
              {tr('⭐ คะแนน 4.5+', '⭐ Rated 4.5+')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterChip, activePromoFilter === 'fast' && styles.filterChipActive]}
            onPress={() => setActivePromoFilter('fast')}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterChipText, activePromoFilter === 'fast' && styles.filterChipTextActive]}>
              {tr('⚡ ส่งไวที่สุด', '⚡ Fastest Prep')}
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {/* Results Count & Title */}
        <View style={styles.resultsHeaderRow}>
          <View>
            <Text style={styles.resultsTitle}>
              {tr(
                `ร้านอาหารแนะนำ & สิทธิพิเศษใกล้คุณ (${filteredList.length} ร้าน)`,
                `Recommended Stores & Deals Nearby (${filteredList.length})`
              )}
            </Text>
            <Text style={{ fontSize: 12, color: '#059669', marginTop: 2, ...makeFontStyle('700') }}>
              {tr('📍 เรียงตามระยะทางใกล้ลูกค้าที่สุด', '📍 Ranked closest to your location')}
            </Text>
          </View>
          <Text style={styles.resultsBadge}>
            {deliveryMode === 'pickup'
              ? tr('🛍️ โหมดรับเองที่ร้าน (ฟรีค่าส่ง)', '🛍️ Self Pick-up (Free Fee)')
              : tr('🛵 โหมดเดลิเวอรี', '🛵 Delivery Mode')}
          </Text>
        </View>

        {/* Restaurants with Discount Cards */}
        {filteredList.map((shop) => (
          <TouchableOpacity
            key={`promo-shop-${shop.id}`}
            style={[styles.promoShopCard, !shop.isOpen && { opacity: 0.65 }]}
            onPress={() => {
              if (shop.featuredPromoId) {
                void PromotionService.trackPromotionView(shop.featuredPromoId);
              }
              router.push(`/shop?id=${shop.id}`);
            }}
            activeOpacity={0.92}
          >
            {/* Cover Image with Badges */}
            <View style={styles.cardCoverWrap}>
              {shop.image ? (
                <Image source={{ uri: shop.image }} style={styles.cardCoverImg} />
              ) : (
                <View style={[styles.cardCoverImg, { backgroundColor: '#FEF9C3', alignItems: 'center', justifyContent: 'center' }]}>
                  <Text style={{ fontSize: 38 }}>🍽️</Text>
                </View>
              )}
              {shop.isOpen && (
                <View style={styles.discountBadgePill}>
                  <Text style={styles.discountBadgePillText}>{shop.promoBadge}</Text>
                </View>
              )}
              {!shop.isOpen && (
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      backgroundColor: 'rgba(15, 23, 42, 0.32)',
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                  ]}
                >
                  <View
                    style={{
                      backgroundColor: 'rgba(255, 255, 255, 0.96)',
                      borderWidth: 1.5,
                      borderColor: '#DC2626',
                      paddingHorizontal: 16,
                      paddingVertical: 5,
                      borderRadius: 999,
                    }}
                  >
                    <Text style={{ fontSize: 15, color: '#DC2626', ...makeFontStyle('900') }}>
                      {tr('ปิด', 'Closed')}
                    </Text>
                  </View>
                </View>
              )}
              <View
                style={[
                  styles.highlightBadgePill,
                  !shop.isOpen && {
                    backgroundColor: '#FEF2F2',
                    borderWidth: 1,
                    borderColor: '#DC2626',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.highlightBadgePillText,
                    !shop.isOpen && { color: '#DC2626' },
                  ]}
                >
                  {shop.highlightTag}
                </Text>
              </View>
            </View>

            {/* Shop Details */}
            <View style={styles.cardBody}>
              <View style={styles.shopTitleRow}>
                <Text style={styles.shopNameText} numberOfLines={1}>
                  {shop.name}
                </Text>
                <View style={styles.ratingBadge}>
                  <Text style={styles.starIcon}>★</Text>
                  <Text style={styles.ratingText}>{shop.ratingDisplay}</Text>
                  <Text style={styles.reviewCountText}>({shop.reviewCountText})</Text>
                </View>
              </View>

              <Text style={styles.shopCategoryText}>{shop.category}</Text>

              {/* Special Promotion Highlight Box */}
              <View style={styles.promoHighlightBox}>
                <View style={styles.promoTagIconCircle}>
                  <Text style={{ fontSize: 13 }}>🏷️</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.promoHighlightTitle}>
                    {shop.promoTitle}
                  </Text>
                  <Text style={styles.promoHighlightDetail}>
                    {shop.promoDetail}
                  </Text>
                </View>
              </View>

              {/* Meta Row: Time, Distance, Delivery Fee */}
              <View style={styles.cardMetaRow}>
                <Text style={styles.cardMetaText}>
                  ⏱️ {shop.prepTimeDisplay} • 📍 {shop.distanceKm} {tr('กม.', 'km')} •{' '}
                  {deliveryMode === 'pickup'
                    ? tr('🛍️ ค่าส่ง ฟรี ฿0 (รับเอง)', '🛍️ Free Fee ฿0 (Pick-up)')
                    : tr(`🛵 ค่าส่ง ฿${shop.deliveryFee}`, `🛵 Fee ฿${shop.deliveryFee}`)}
                </Text>
                <View style={styles.orderNowBtn}>
                  <Text style={styles.orderNowBtnText}>{tr('สั่งเลยตอนนี้ ›', 'Order now ›')}</Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>
        ))}

        {filteredList.length === 0 && (
          <View style={{ alignItems: 'center', padding: 32, backgroundColor: '#FAFAFA', borderRadius: 16, marginTop: 12 }}>
            <Text style={{ fontSize: 32, marginBottom: 8 }}>🍽️</Text>
            <Text style={{ fontSize: 16, fontWeight: '800', color: '#111827', marginBottom: 4 }}>
              {tr('ไม่พบร้านค้าที่ตรงกับเงื่อนไข', 'No matching stores found')}
            </Text>
            <Text style={{ fontSize: 13, color: '#6B7280', textAlign: 'center', marginBottom: 14 }}>
              {searchQuery
                ? tr(`ไม่พบร้านที่ตรงกับ "${searchQuery}"`, `No stores match "${searchQuery}"`)
                : tr('ลองเปลี่ยนตัวกรองเพื่อดูร้านค้าอื่นๆ', 'Try changing your filters to see other stores')}
            </Text>
            {(Boolean(searchQuery) || activePromoFilter !== 'all') && (
              <TouchableOpacity
                style={{ paddingVertical: 8, paddingHorizontal: 16, backgroundColor: '#FEF08A', borderRadius: 10 }}
                onPress={() => {
                  setSearchQuery('');
                  setActivePromoFilter('all');
                }}
              >
                <Text style={{ color: '#854D0E', fontWeight: '700', fontSize: 13 }}>
                  {tr('✕ ล้างคำค้นหาและตัวกรอง', '✕ Clear search & filters')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 10 : 16,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 18,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 1,
  },
  headerRightBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  heroPromoCard: {
    flexDirection: 'row',
    backgroundColor: '#FDE047',
    borderRadius: 20,
    padding: 18,
    alignItems: 'center',
    marginBottom: 16,
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 3,
  },
  heroPromoLeft: {
    flex: 1,
    paddingRight: 10,
  },
  heroBadgePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#B45309',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    marginBottom: 6,
  },
  heroBadgeText: {
    fontSize: 11,
    color: '#FFFFFF',
    ...makeFontStyle('800'),
  },
  heroPromoTitle: {
    fontSize: 19,
    color: '#111827',
    ...makeFontStyle('900'),
    marginBottom: 4,
    lineHeight: 24,
  },
  heroPromoSubtitle: {
    fontSize: 12.5,
    color: '#713F12',
    lineHeight: 18,
  },
  heroPromoRight: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  voucherSection: {
    marginBottom: 16,
  },
  voucherSectionTitle: {
    fontSize: 14,
    color: '#1F2937',
    ...makeFontStyle('800'),
    marginBottom: 10,
  },
  voucherScrollRow: {
    gap: 10,
    paddingBottom: 4,
  },
  voucherTicket: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 12,
  },
  voucherTicketLeft: {
    justifyContent: 'center',
  },
  voucherTicketLabel: {
    fontSize: 14,
    color: '#B45309',
    ...makeFontStyle('900'),
  },
  voucherTicketDesc: {
    fontSize: 11,
    color: '#78350F',
  },
  voucherTicketCode: {
    fontSize: 10,
    color: '#92400E',
    marginTop: 2,
    ...makeFontStyle('700'),
  },
  voucherCopyBtn: {
    backgroundColor: '#111827',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  voucherCopyBtnActive: {
    backgroundColor: '#16A34A',
  },
  voucherCopyText: {
    fontSize: 11,
    color: '#FFFFFF',
    ...makeFontStyle('800'),
  },
  voucherCopyTextActive: {
    color: '#FFFFFF',
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 44,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#111827',
    padding: 0,
  },
  clearSearchText: {
    fontSize: 14,
    color: '#9CA3AF',
    paddingHorizontal: 4,
  },
  filterChipsRow: {
    gap: 8,
    marginBottom: 16,
    paddingBottom: 2,
  },
  filterChip: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  filterChipActive: {
    backgroundColor: '#FEF08A',
    borderColor: '#FACC15',
  },
  filterChipText: {
    fontSize: 12.5,
    color: '#4B5563',
    ...makeFontStyle('700'),
  },
  filterChipTextActive: {
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  resultsHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  resultsTitle: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  resultsBadge: {
    fontSize: 11,
    color: '#854D0E',
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    ...makeFontStyle('700'),
  },
  promoShopCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#F3F4F6',
    overflow: 'hidden',
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07,
    shadowRadius: 8,
    elevation: 2,
  },
  cardCoverWrap: {
    height: 140,
    width: '100%',
    position: 'relative',
    backgroundColor: '#E5E7EB',
  },
  cardCoverImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  discountBadgePill: {
    position: 'absolute',
    top: 10,
    left: 10,
    backgroundColor: '#EF4444',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  discountBadgePillText: {
    fontSize: 12,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  highlightBadgePill: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    backgroundColor: 'rgba(17, 24, 39, 0.85)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 8,
  },
  highlightBadgePillText: {
    fontSize: 11,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  cardBody: {
    padding: 14,
  },
  shopTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  shopNameText: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('800'),
    flex: 1,
    marginRight: 8,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  starIcon: {
    fontSize: 13,
    color: '#EAB308',
  },
  ratingText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  reviewCountText: {
    fontSize: 11,
    color: '#6B7280',
  },
  shopCategoryText: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 8,
  },
  promoHighlightBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FEF08A',
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    gap: 8,
  },
  promoTagIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  promoHighlightTitle: {
    fontSize: 12.5,
    color: '#92400E',
    ...makeFontStyle('800'),
  },
  promoHighlightDetail: {
    fontSize: 11,
    color: '#B45309',
    marginTop: 1,
  },
  cardMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  cardMetaText: {
    fontSize: 11.5,
    color: '#4B5563',
    ...makeFontStyle('600'),
    flex: 1,
  },
  orderNowBtn: {
    backgroundColor: '#111827',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  orderNowBtnText: {
    fontSize: 12,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
});
