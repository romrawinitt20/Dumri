import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';

type Shop = {
  user_id: number;
  shop_name: string;
  shop_slug: string;
  category: string;
  cover_url: string | null;
  prep_time_min: number;
  rating_avg: number;
  rating_count: number;
  distance_km: number;
  is_open: boolean;
};

export default function CustomerHomeScreen() {
  const { profile } = useAuth();
  const [shops, setShops] = useState<Shop[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');

  const fetchShops = async () => {
    try {
      // Call fn_list_shops with dummy lat/lng for Kalasin/Sithat area center if not set
      const { data, error } = await supabase.rpc('fn_list_shops', {
        p_lat: 16.8,
        p_lng: 103.2,
      });

      if (error) throw error;
      setShops((data as Shop[]) || []);
    } catch (err) {
      console.error('Error fetching shops:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchShops();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    fetchShops();
  };

  const filteredShops = shops.filter((shop) =>
    shop.shop_name.toLowerCase().includes(search.toLowerCase()) ||
    (shop.category && shop.category.toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <View style={styles.container}>
      {/* Search Header */}
      <View style={styles.searchSection}>
        <View style={styles.searchBar}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            style={styles.searchInput}
            placeholder="ค้นหาร้านอาหารหรือเมนู..."
            placeholderTextColor="#94A3B8"
            value={search}
            onChangeText={setSearch}
          />
          {search ? (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Text style={styles.clearIcon}>✕</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Promotion & Fair Platform Notice Banner */}
      <View style={styles.banner}>
        <Text style={styles.bannerTag}>✨ ค่าระบบเริ่มต้น 2 บาท</Text>
        <Text style={styles.bannerTitle}>ดำริ - สนับสนุนร้านอาหารท้องถิ่น</Text>
        <Text style={styles.bannerText}>
          ค่าธรรมเนียมเป็นธรรม ไม่มีบวกราคาเพิ่ม อิ่มคุ้มทุกมื้อ
        </Text>
      </View>

      {/* Shop List */}
      <View style={styles.listSection}>
        <Text style={styles.sectionTitle}>
          ร้านอาหารแนะนำรอบตัวคุณ ({filteredShops.length})
        </Text>

        {loading ? (
          <ActivityIndicator size="large" color="#E11D48" style={styles.loader} />
        ) : filteredShops.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>🍽️</Text>
            <Text style={styles.emptyTitle}>ไม่พบร้านอาหารในขณะนี้</Text>
            <Text style={styles.emptyDesc}>
              ขณะนี้ร้านค้าในพื้นที่กำลังเตรียมพร้อม หรือลองพิมพ์ค้นหาใหม่อีกครั้ง
            </Text>
          </View>
        ) : (
          <FlatList
            data={filteredShops}
            keyExtractor={(item) => item.user_id.toString()}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#E11D48']} />
            }
            renderItem={({ item }) => (
              <TouchableOpacity style={styles.shopCard}>
                <View style={styles.shopCoverPlaceholder}>
                  <Text style={styles.shopCoverIcon}>🍳</Text>
                </View>
                <View style={styles.shopInfo}>
                  <View style={styles.shopHeader}>
                    <Text style={styles.shopName} numberOfLines={1}>
                      {item.shop_name}
                    </Text>
                    <View
                      style={[
                        styles.statusBadge,
                        item.is_open ? styles.openBadge : styles.closedBadge,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusText,
                          item.is_open ? styles.openText : styles.closedText,
                        ]}
                      >
                        {item.is_open ? 'เปิด' : 'ปิด'}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.shopCategory}>
                    {item.category || 'อาหารทั่วไป'} • ใช้เวลาเตรียม ~{item.prep_time_min} นาที
                  </Text>

                  <View style={styles.metaRow}>
                    <Text style={styles.ratingText}>
                      ⭐ {Number(item.rating_avg).toFixed(1)} ({item.rating_count})
                    </Text>
                    <Text style={styles.dot}>•</Text>
                    <Text style={styles.distanceText}>
                      📍 {Number(item.distance_km).toFixed(1)} กม.
                    </Text>
                  </View>
                </View>
              </TouchableOpacity>
            )}
            contentContainerStyle={styles.listContent}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  searchSection: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
  },
  searchIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
  },
  clearIcon: {
    fontSize: 14,
    color: '#94A3B8',
    padding: 4,
  },
  banner: {
    margin: 16,
    padding: 16,
    backgroundColor: '#FFF1F2',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#FFE4E6',
  },
  bannerTag: {
    fontSize: 12,
    fontWeight: '800',
    color: '#E11D48',
    marginBottom: 4,
  },
  bannerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#9F1239',
    marginBottom: 4,
  },
  bannerText: {
    fontSize: 12,
    color: '#881337',
    lineHeight: 18,
  },
  listSection: {
    flex: 1,
    paddingHorizontal: 16,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E293B',
    marginBottom: 12,
  },
  loader: {
    marginTop: 40,
  },
  listContent: {
    paddingBottom: 20,
  },
  shopCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
  },
  shopCoverPlaceholder: {
    width: 76,
    height: 76,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  shopCoverIcon: {
    fontSize: 32,
  },
  shopInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  shopHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  shopName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
    marginRight: 8,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  openBadge: {
    backgroundColor: '#DCFCE7',
  },
  closedBadge: {
    backgroundColor: '#F1F5F9',
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  openText: {
    color: '#16A34A',
  },
  closedText: {
    color: '#94A3B8',
  },
  shopCategory: {
    fontSize: 12,
    color: '#64748B',
    marginBottom: 6,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ratingText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#D97706',
  },
  dot: {
    marginHorizontal: 6,
    color: '#CBD5E1',
  },
  distanceText: {
    fontSize: 12,
    color: '#64748B',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  emptyDesc: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 30,
  },
});
