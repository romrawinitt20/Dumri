import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { useCart } from '../context/CartContext';
import { MerchantProfileService } from '../services/merchantProfileService';
import { SafeRemoteImage } from './SafeRemoteImage';
import { sanitizeRemoteImageUrl } from '../utils/safeImageUrl';
import { LAUNCH_HUB_COORDINATES } from '../utils/pricing';
import {
  MAX_BUNDLE_SHOPS,
  MAX_INTER_SHOP_RADIUS_KM,
  previewAddOnShopHopFee,
} from '../utils/multiShopBundle';
import { useLanguage } from '../context/LanguageContext';

interface CandidateShop {
  merchantId: number;
  shopName: string;
  category: string;
  address: string;
  rating: number;
  ratingCount: number;
  coverUrl: string;
  lat: number;
  lng: number;
  isOpen: boolean;
  minHopDistanceKm: number;
  addOnFee: number;
  withinRadius: boolean;
  alreadyInCart: boolean;
}

export function MultiShopAddOnBanner({
  currentViewingMerchantId,
  onPressAddShop,
  onPressSelectExistingShop,
  compact = false,
}: {
  currentViewingMerchantId?: number | null;
  onPressAddShop: () => void;
  onPressSelectExistingShop?: (merchantId: number) => void;
  compact?: boolean;
}) {
  const { tr } = useLanguage();
  const { shopBuckets, shopCount } = useCart();
  const remainingSlots = Math.max(0, MAX_BUNDLE_SHOPS - shopCount);

  return (
    <View style={[styles.bannerCard, compact && { padding: 12, marginVertical: 8 }]}>
      <View style={styles.bannerTopRow}>
        <View style={styles.bannerIconBadge}>
          <Text style={{ fontSize: 18 }}>🛍️</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.bannerTitle}>
            {tr(
              `เลือกซื้อเพิ่มจากร้านอื่นได้สูงสุด ${MAX_BUNDLE_SHOPS} ร้านในครั้งเดียว!`,
              `Add up to ${MAX_BUNDLE_SHOPS} stores in one delivery!`
            )}
          </Text>
          <Text style={styles.bannerSub}>
            {tr(
              'แวะร้านใกล้ ≤ 1 กม. ค่าส่งเพิ่มเพียง +฿5 • เกิน 1 กม. คิดตามระยะจริง • จ่าย QR ครั้งเดียว',
              'Extra stop ≤ 1 km is only +฿5 • > 1 km priced fairly • Pay once with QR'
            )}
          </Text>
        </View>
      </View>

      {shopBuckets.length > 0 && (
        <View style={styles.selectedChipsWrap}>
          {shopBuckets.map((b, idx) => {
            const isViewing = Number(currentViewingMerchantId) === b.merchantId;
            return (
              <TouchableOpacity
                key={b.merchantId}
                style={[styles.shopChip, isViewing && styles.shopChipActive]}
                activeOpacity={0.8}
                onPress={() => onPressSelectExistingShop?.(b.merchantId)}
              >
                <Text style={[styles.shopChipText, isViewing && styles.shopChipTextActive]} numberOfLines={1}>
                  {tr(
                    `ร้านที่ ${idx + 1}: ${b.merchantName} (${b.itemCount} ชิ้น)`,
                    `Store ${idx + 1}: ${b.merchantName} (${b.itemCount} items)`
                  )}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      <TouchableOpacity
        style={[
          styles.addShopCtaBtn,
          remainingSlots === 0 && { backgroundColor: '#334155' },
        ]}
        onPress={onPressAddShop}
        activeOpacity={0.88}
      >
        <Text style={styles.addShopCtaText}>
          {remainingSlots > 0
            ? tr(
                `➕ เลือกซื้อเพิ่มจากร้านอื่น (เลือกแล้ว ${shopCount}/${MAX_BUNDLE_SHOPS} ร้าน)`,
                `➕ Add another store (${shopCount}/${MAX_BUNDLE_SHOPS} selected)`
              )
            : tr(
                `✅ เลือกครบสูงสุด ${MAX_BUNDLE_SHOPS}/${MAX_BUNDLE_SHOPS} ร้านแล้ว (แตะดูร้านในตะกร้า)`,
                `✅ Maximum ${MAX_BUNDLE_SHOPS}/${MAX_BUNDLE_SHOPS} stores selected (view cart)`
              )}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

export function MultiShopAddOnModal({
  visible,
  onClose,
  onSelectShop,
  anchorCoords,
}: {
  visible: boolean;
  onClose: () => void;
  onSelectShop: (merchantId: number, shopName: string) => void;
  anchorCoords?: { lat: number; lng: number } | null;
}) {
  const { tr } = useLanguage();
  const { shopBuckets, shopCount } = useCart();
  const [loading, setLoading] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [rawMerchants, setRawMerchants] = useState<any[]>([]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setLoading(true);
    (async () => {
      try {
        const { data, error } = await supabase.rpc('fn_list_public_merchants', {
          p_limit: 120,
          p_only_open: true,
        });
        if (active) {
          setRawMerchants(!error && Array.isArray(data) ? data : []);
        }
      } catch {
        if (active) setRawMerchants([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [visible]);

  const existingAnchors = useMemo(() => {
    const pts: Array<{ lat: number; lng: number }> = [];
    for (const b of shopBuckets) {
      const cached = MerchantProfileService.getCachedMerchantCoordinates(b.merchantId);
      if (cached && Number.isFinite(cached.lat) && Number.isFinite(cached.lng)) {
        pts.push(cached);
      }
    }
    if (pts.length === 0 && anchorCoords && Number.isFinite(anchorCoords.lat) && Number.isFinite(anchorCoords.lng)) {
      pts.push(anchorCoords);
    }
    if (pts.length === 0) {
      pts.push(LAUNCH_HUB_COORDINATES.siThat);
    }
    return pts;
  }, [shopBuckets, anchorCoords, visible]);

  const inCartSet = useMemo(
    () => new Set(shopBuckets.map((b) => Number(b.merchantId))),
    [shopBuckets]
  );

  const candidates = useMemo<CandidateShop[]>(() => {
    const q = searchText.trim().toLowerCase();
    const list: CandidateShop[] = [];

    for (const row of rawMerchants) {
      const mid = Number(row.user_id || row.id || 0);
      const name = String(row.shop_name || row.name || '').trim();
      if (!mid || !name || name === '[ร้านค้าถูกลบแล้ว]') continue;

      const lat = Number(row.lat);
      const lng = Number(row.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) continue;

      const isOpen =
        row.effective_is_open !== undefined
          ? Boolean(row.effective_is_open)
          : row.is_open !== false && row.manual_override_state !== 'force_closed';
      if (!isOpen) continue;

      if (q) {
        const hay = `${name} ${row.category || ''} ${row.address_text || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      MerchantProfileService.primeMerchantCoordinatesCache(mid, lat, lng);
      const hopPreview = previewAddOnShopHopFee(existingAnchors, { lat, lng });

      list.push({
        merchantId: mid,
        shopName: name,
        category: String(row.category || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant')),
        address: String(row.address_text || ''),
        rating: Number(row.rating_avg || 0),
        ratingCount: Number(row.rating_count || 0),
        coverUrl: sanitizeRemoteImageUrl(row.cover_url) || '',
        lat,
        lng,
        isOpen,
        minHopDistanceKm: hopPreview.minHopDistanceKm,
        addOnFee: hopPreview.addOnFee,
        withinRadius: hopPreview.withinRadius,
        alreadyInCart: inCartSet.has(mid),
      });
    }

    list.sort((a, b) => {
      if (a.withinRadius !== b.withinRadius) return a.withinRadius ? -1 : 1;
      if (a.alreadyInCart !== b.alreadyInCart) return a.alreadyInCart ? -1 : 1;
      if (a.minHopDistanceKm !== b.minHopDistanceKm) return a.minHopDistanceKm - b.minHopDistanceKm;
      return b.rating - a.rating;
    });

    return list;
  }, [rawMerchants, existingAnchors, inCartSet, searchText]);

  const withinRadiusCandidates = candidates.filter((c) => c.withinRadius || c.alreadyInCart);
  const isAtMaxShops = shopCount >= MAX_BUNDLE_SHOPS;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalSafe}>
        <View style={styles.modalHeader}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.75}>
            <Text style={styles.closeBtnText}>✕</Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.modalTitle}>
              {tr(
                `เลือกร้านค้าซื้อพ่วงเพิ่ม (${shopCount}/${MAX_BUNDLE_SHOPS} ร้าน)`,
                `Add a Partner Store (${shopCount}/${MAX_BUNDLE_SHOPS})`
              )}
            </Text>
            <Text style={styles.modalSub}>
              {tr(
                `เฉพาะร้านที่เปิดอยู่ในรัศมี ≤ ${MAX_INTER_SHOP_RADIUS_KM} กม. • ไม่เกิน 1 กม. ค่าส่งเพิ่ม +฿5`,
                `Open stores within ≤ ${MAX_INTER_SHOP_RADIUS_KM} km • ≤ 1 km adds only +฿5`
              )}
            </Text>
          </View>
        </View>

        <View style={styles.searchWrap}>
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder={tr('ค้นหาชื่อร้านอาหาร / เครื่องดื่ม / ของทานเล่น...', 'Search restaurants, drinks, snacks...')}
            placeholderTextColor="#94A3B8"
            style={styles.searchInput}
          />
        </View>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#F59E0B" />
            <Text style={styles.loadingText}>
              {tr('กำลังคำนวณระยะห่างและค่าส่งบวกเพิ่มของร้านใกล้เคียง...', 'Calculating distance and extra stop fees...')}
            </Text>
          </View>
        ) : withinRadiusCandidates.length === 0 ? (
          <View style={styles.centerBox}>
            <Text style={{ fontSize: 38, marginBottom: 8 }}>🏪</Text>
            <Text style={styles.emptyTitle}>
              {tr(
                `ไม่พบร้านที่เปิดอยู่ในรัศมี ${MAX_INTER_SHOP_RADIUS_KM} กม.`,
                `No open stores found within ${MAX_INTER_SHOP_RADIUS_KM} km`
              )}
            </Text>
            <Text style={styles.emptySub}>
              {tr(
                `ระบบจำกัดเฉพาะร้านที่เปิดอยู่และห่างกันไม่เกิน ${MAX_INTER_SHOP_RADIUS_KM} กม. เพื่อให้อาหารถึงมือคุณร้อนสดใหม่พร้อมกันครับ`,
                `We limit add-on stores to open shops within ${MAX_INTER_SHOP_RADIUS_KM} km so your food arrives hot and fresh together.`
              )}
            </Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {withinRadiusCandidates.map((shop) => {
              const disabledNewShop = !shop.alreadyInCart && isAtMaxShops;
              const isShortHop = shop.minHopDistanceKm <= 1.0;

              return (
                <TouchableOpacity
                  key={shop.merchantId}
                  style={[
                    styles.shopCard,
                    shop.alreadyInCart && styles.shopCardInCart,
                    disabledNewShop && { opacity: 0.55 },
                  ]}
                  disabled={disabledNewShop}
                  activeOpacity={0.85}
                  onPress={() => {
                    onSelectShop(shop.merchantId, shop.shopName);
                  }}
                >
                  <View style={styles.thumbBox}>
                    {shop.coverUrl ? (
                      <SafeRemoteImage uri={shop.coverUrl} style={styles.thumbImg} />
                    ) : (
                      <Text style={{ fontSize: 24 }}>🍽️</Text>
                    )}
                  </View>

                  <View style={{ flex: 1 }}>
                    <View style={styles.cardTopLine}>
                      <Text style={styles.shopName} numberOfLines={1}>
                        {shop.shopName}
                      </Text>
                      <View style={styles.openPill}>
                        <Text style={styles.openPillText}>{tr('เปิดอยู่', 'Open')}</Text>
                      </View>
                    </View>

                    <Text style={styles.metaText} numberOfLines={1}>
                      ⭐ {shop.ratingCount > 0 && shop.rating > 0 ? shop.rating.toFixed(1) : tr('ใหม่', 'New')} • {shop.category}
                    </Text>

                    <View style={styles.distanceAndFeeRow}>
                      <Text style={styles.distText}>
                        {shop.alreadyInCart
                          ? tr('✅ เลือกอยู่ในตะกร้าแล้ว', '✅ Already in cart')
                          : tr(`📍 ห่างร้านในตะกร้า ${shop.minHopDistanceKm.toFixed(2)} กม.`, `📍 ${shop.minHopDistanceKm.toFixed(2)} km from cart store`)}
                      </Text>

                      {shop.alreadyInCart ? (
                        <View style={styles.inCartFeeBadge}>
                          <Text style={styles.inCartFeeText}>{tr('+ เลือกเมนูเพิ่ม', '+ Add items')}</Text>
                        </View>
                      ) : (
                        <View
                          style={[
                            styles.hopFeeBadge,
                            isShortHop ? styles.hopFeeBadgeNear : styles.hopFeeBadgeFar,
                          ]}
                        >
                          <Text
                            style={[
                              styles.hopFeeText,
                              isShortHop ? styles.hopFeeTextNear : styles.hopFeeTextFar,
                            ]}
                          >
                            {isShortHop ? '🟢 ' : '🟠 '}{tr(`ค่าส่งเพิ่ม +฿${shop.addOnFee}`, `Extra fee +฿${shop.addOnFee}`)}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bannerCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 16,
    padding: 14,
    marginVertical: 10,
    gap: 10,
  },
  bannerTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  bannerIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  bannerSub: {
    fontSize: 11.5,
    color: '#92400E',
    marginTop: 2,
    lineHeight: 16,
  },
  selectedChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  shopChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: '100%',
  },
  shopChipActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  shopChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#78350F',
  },
  shopChipTextActive: {
    color: '#FACC15',
  },
  addShopCtaBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  addShopCtaText: {
    color: '#FACC15',
    fontSize: 12.5,
    fontWeight: '800',
  },
  modalSafe: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  searchWrap: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  searchInput: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#0F172A',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 13,
    color: '#475569',
    textAlign: 'center',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  listContent: {
    padding: 16,
    gap: 10,
    paddingBottom: 36,
  },
  shopCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  shopCardInCart: {
    borderColor: '#16A34A',
    backgroundColor: '#F0FDF4',
  },
  thumbBox: {
    width: 62,
    height: 62,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbImg: {
    width: 62,
    height: 62,
  },
  cardTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  shopName: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  openPill: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  openPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#15803D',
  },
  metaText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  distanceAndFeeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 7,
    gap: 8,
  },
  distText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '700',
    color: '#334155',
  },
  hopFeeBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  hopFeeBadgeNear: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  hopFeeBadgeFar: {
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FDBA74',
  },
  hopFeeText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  hopFeeTextNear: {
    color: '#166534',
  },
  hopFeeTextFar: {
    color: '#9A3412',
  },
  inCartFeeBadge: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  inCartFeeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FACC15',
  },
});
