import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  Platform,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  Alert,
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { DemoStore, type DemoReview } from '../../src/services/demoStore';
import { supabase } from '../../src/lib/supabase';

type FilterType = 'all' | '5' | '4' | 'pending';

export default function MerchantReviewsScreen() {
  const { profile, signOut } = useAuth();
  const [reviews, setReviews] = useState<DemoReview[]>([]);
  const [filter, setFilter] = useState<FilterType>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeReplyId, setActiveReplyId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);

  useEffect(() => {
    loadReviewsData();
  }, [profile]);

  const loadReviewsData = async () => {
    try {
      setLoading(true);
      const merchantId = profile?.id;
      if (!merchantId) {
        setReviews([]);
        return;
      }

      // Try fetching from Supabase first
      let supabaseReviews: DemoReview[] = [];
      try {
        const { data, error } = await supabase
          .from('reviews')
          .select('id, order_id, rating, comment, tags, created_at, customer_id')
          .eq('target_type', 'merchant')
          .eq('target_id', merchantId)
          .order('created_at', { ascending: false });

        if (data && data.length > 0 && !error) {
          supabaseReviews = data.map((r: any) => ({
            id: r.id,
            order_id: r.order_id,
            customer_id: r.customer_id,
            customer_name: r.customer_id === 7 ? 'สมชาย ทดสอบ' : r.customer_id === 8 ? 'มาลี ชอบสั่ง' : 'ลูกค้าประจำ',
            merchant_id: merchantId,
            rating: r.rating,
            comment: r.comment || '',
            tags: r.tags || [],
            created_at: r.created_at,
          }));
        }
      } catch (err) {
        console.warn('Supabase reviews query fallback:', err);
      }

      // Load from DemoStore
      const demoReviews = await DemoStore.getReviews(merchantId);

      // Merge reviews (prefer demo reviews if they have replies)
      if (supabaseReviews.length > 0) {
        // combine with demoStore
        const merged = [...demoReviews];
        supabaseReviews.forEach((sr) => {
          if (!merged.some((m) => m.id === sr.id || m.order_id === sr.order_id)) {
            merged.push(sr);
          }
        });
        setReviews(merged);
      } else {
        setReviews(demoReviews);
      }
    } catch (err: any) {
      console.warn('Error loading merchant reviews:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleReplySubmit = async (reviewId: number) => {
    if (!replyText.trim()) {
      Alert.alert('กรุณากรอกข้อความ', 'กรุณาระบุข้อความตอบกลับลูกค้า');
      return;
    }

    try {
      setSubmittingReply(true);
      await DemoStore.addReviewReply(reviewId, replyText.trim());

      setReviews((prev) =>
        prev.map((r) =>
          r.id === reviewId
            ? {
                ...r,
                reply: {
                  text: replyText.trim(),
                  replied_at: new Date().toISOString(),
                },
              }
            : r
        )
      );

      setActiveReplyId(null);
      setReplyText('');
      Alert.alert('สำเร็จ', 'ส่งข้อความตอบกลับลูกค้าเรียบร้อยแล้ว');
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message || 'ไม่สามารถส่งข้อความได้');
    } finally {
      setSubmittingReply(false);
    }
  };

  const QUICK_TEMPLATES = [
    'ขอบคุณมากครับคุณลูกค้า ยินดีให้บริการเสมอนะครับ 🙏✨',
    'ขอบคุณสำหรับคำชมครับ ดึกแค่ไหนก็พร้อมส่งความอร่อยครับผม 🛵🍗',
    'ขอบคุณสำหรับคำติชม ทางร้านจะนำไปพัฒนาปรับปรุงให้ดียิ่งขึ้นครับ 👍',
  ];

  // Filtering
  const filteredReviews = reviews.filter((r) => {
    if (filter === '5') return r.rating === 5;
    if (filter === '4') return r.rating === 4;
    if (filter === 'pending') return !r.reply;
    return true;
  });

  const totalReviewsCount = 128; // official total
  const avgRating = 4.9;

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <View>
            <Text style={styles.brandTitle}>รีวิว & คะแนนร้านค้า</Text>
            <Text style={styles.shopSubTitle}>
              {profile?.full_name || 'ร้าน เจ๊ดำ ข้าวมันไก่ตอน'} (⭐ {avgRating})
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.headerBtn}
            onPress={() => {
              setRefreshing(true);
              loadReviewsData();
            }}
          >
            <Text style={{ fontSize: 18 }}>🔄</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.headerBtn} onPress={signOut}>
            <Text style={{ fontSize: 18 }}>🚪</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadReviewsData();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {/* Rating Hero Card */}
        <View style={styles.heroCard}>
          <View style={styles.heroLeft}>
            <Text style={styles.heroRatingScore}>{avgRating}</Text>
            <Text style={styles.heroRatingStars}>★★★★★</Text>
            <Text style={styles.heroTotalCount}>{totalReviewsCount} รีวิวทั้งหมด</Text>
            <View style={styles.satisfactionBadge}>
              <Text style={styles.satisfactionText}>❤️ 98% พึงพอใจมาก</Text>
            </View>
          </View>

          {/* Star Distribution Breakdown */}
          <View style={styles.heroRight}>
            <View style={styles.barRow}>
              <Text style={styles.barStarLabel}>5 ดาว</Text>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: '88%' }]} />
              </View>
              <Text style={styles.barCountLabel}>112</Text>
            </View>

            <View style={styles.barRow}>
              <Text style={styles.barStarLabel}>4 ดาว</Text>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: '10%' }]} />
              </View>
              <Text style={styles.barCountLabel}>12</Text>
            </View>

            <View style={styles.barRow}>
              <Text style={styles.barStarLabel}>3 ดาว</Text>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: '2%' }]} />
              </View>
              <Text style={styles.barCountLabel}>3</Text>
            </View>

            <View style={styles.barRow}>
              <Text style={styles.barStarLabel}>2 ดาว</Text>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: '1%' }]} />
              </View>
              <Text style={styles.barCountLabel}>1</Text>
            </View>

            <View style={styles.barRow}>
              <Text style={styles.barStarLabel}>1 ดาว</Text>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: '0%' }]} />
              </View>
              <Text style={styles.barCountLabel}>0</Text>
            </View>
          </View>
        </View>

        {/* Popular Tags Highlights */}
        <Text style={styles.sectionTitle}>จุดเด่นที่ลูกค้าประทับใจ</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tagsScroll}
          contentContainerStyle={styles.tagsScrollContent}
        >
          <View style={styles.tagHighlight}>
            <Text style={styles.tagHighlightText}>🍗 อร่อยมาก (94)</Text>
          </View>
          <View style={styles.tagHighlight}>
            <Text style={styles.tagHighlightText}>💰 คุ้มค่าคุ้มราคา (78)</Text>
          </View>
          <View style={styles.tagHighlight}>
            <Text style={styles.tagHighlightText}>📦 แพ็กเกจดีไม่หก (62)</Text>
          </View>
          <View style={styles.tagHighlight}>
            <Text style={styles.tagHighlightText}>⚡ ส่งไวอาหารร้อน (51)</Text>
          </View>
          <View style={styles.tagHighlight}>
            <Text style={styles.tagHighlightText}>🍚 ไก่ชิ้นหนานุ่ม (43)</Text>
          </View>
        </ScrollView>

        {/* Filter Tabs */}
        <View style={styles.filterRow}>
          <TouchableOpacity
            style={[styles.filterTab, filter === 'all' && styles.filterTabActive]}
            onPress={() => setFilter('all')}
          >
            <Text style={[styles.filterText, filter === 'all' && styles.filterTextActive]}>
              ทั้งหมด ({reviews.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterTab, filter === '5' && styles.filterTabActive]}
            onPress={() => setFilter('5')}
          >
            <Text style={[styles.filterText, filter === '5' && styles.filterTextActive]}>
              5 ดาว
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterTab, filter === '4' && styles.filterTabActive]}
            onPress={() => setFilter('4')}
          >
            <Text style={[styles.filterText, filter === '4' && styles.filterTextActive]}>
              4 ดาว
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterTab, filter === 'pending' && styles.filterTabActive]}
            onPress={() => setFilter('pending')}
          >
            <Text style={[styles.filterText, filter === 'pending' && styles.filterTextActive]}>
              รอตอบกลับ ({reviews.filter((r) => !r.reply).length})
            </Text>
          </TouchableOpacity>
        </View>

        {/* Reviews List */}
        {loading ? (
          <ActivityIndicator color="#FACC15" size="large" style={{ marginVertical: 40 }} />
        ) : filteredReviews.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={{ fontSize: 36, marginBottom: 8 }}>📝</Text>
            <Text style={styles.emptyTitle}>ไม่มีรีวิวในหมวดหมู่นี้</Text>
            <Text style={styles.emptySub}>คำติชมของลูกค้าจะแสดงขึ้นที่นี่</Text>
          </View>
        ) : (
          filteredReviews.map((item) => (
            <View key={item.id} style={styles.reviewCard}>
              {/* Review Header */}
              <View style={styles.reviewHeader}>
                <View style={styles.customerAvatar}>
                  <Text style={styles.avatarText}>
                    {item.customer_name ? item.customer_name.slice(0, 1) : 'ค'}
                  </Text>
                </View>

                <View style={{ flex: 1, marginLeft: 12 }}>
                  <View style={styles.customerRow}>
                    <Text style={styles.customerName}>{item.customer_name}</Text>
                    <View style={styles.orderBadge}>
                      <Text style={styles.orderBadgeText}>บิล #{item.order_id}</Text>
                    </View>
                  </View>

                  <View style={styles.ratingStarsRow}>
                    <Text style={styles.starsText}>{'★'.repeat(item.rating)}</Text>
                    <Text style={styles.starsEmptyText}>{'★'.repeat(5 - item.rating)}</Text>
                    <Text style={styles.reviewTime}>
                      {new Date(item.created_at).toLocaleDateString('th-TH', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Tags */}
              {item.tags && item.tags.length > 0 && (
                <View style={styles.reviewTagsRow}>
                  {item.tags.map((tag, idx) => (
                    <View key={idx} style={styles.reviewTagPill}>
                      <Text style={styles.reviewTagPillText}>✓ {tag}</Text>
                    </View>
                  ))}
                </View>
              )}

              {/* Customer Comment */}
              <Text style={styles.commentText}>{item.comment}</Text>

              {/* Merchant Reply Section */}
              {item.reply ? (
                <View style={styles.replyBox}>
                  <View style={styles.replyHeader}>
                    <Text style={styles.replyShopTitle}>🏪 คำตอบจากทางร้าน</Text>
                    <Text style={styles.replyTime}>
                      {new Date(item.reply.replied_at).toLocaleDateString('th-TH', {
                        day: 'numeric',
                        month: 'short',
                      })}
                    </Text>
                  </View>
                  <Text style={styles.replyContentText}>{item.reply.text}</Text>
                </View>
              ) : activeReplyId === item.id ? (
                <View style={styles.replyComposer}>
                  <Text style={styles.composerTitle}>พิมพ์ข้อความตอบกลับลูกค้า:</Text>

                  {/* Quick Template Chips */}
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ marginBottom: 10 }}
                  >
                    {QUICK_TEMPLATES.map((tmpl, idx) => (
                      <TouchableOpacity
                        key={idx}
                        style={styles.tmplChip}
                        onPress={() => setReplyText(tmpl)}
                      >
                        <Text style={styles.tmplText}>{tmpl.slice(0, 28)}...</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>

                  <TextInput
                    style={styles.replyInput}
                    placeholder="พิมพ์ข้อความตอบกลับลูกค้าด้วยความสุภาพ..."
                    placeholderTextColor="#71717A"
                    value={replyText}
                    onChangeText={setReplyText}
                    multiline
                    numberOfLines={3}
                  />

                  <View style={styles.composerActions}>
                    <TouchableOpacity
                      style={styles.cancelBtn}
                      onPress={() => {
                        setActiveReplyId(null);
                        setReplyText('');
                      }}
                      disabled={submittingReply}
                    >
                      <Text style={styles.cancelBtnText}>ยกเลิก</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.submitReplyBtn, submittingReply && { opacity: 0.7 }]}
                      onPress={() => handleReplySubmit(item.id)}
                      disabled={submittingReply}
                    >
                      {submittingReply ? (
                        <ActivityIndicator color="#000" size="small" />
                      ) : (
                        <Text style={styles.submitReplyBtnText}>ส่งคำตอบกลับ</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.openReplyBtn}
                  onPress={() => {
                    setActiveReplyId(item.id);
                    setReplyText('');
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.openReplyBtnText}>💬 ตอบกลับรีวิวนี้</Text>
                </TouchableOpacity>
              )}
            </View>
          ))
        )}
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
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoBadge: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  logoText: {
    color: '#000000',
    fontSize: 22,
    fontWeight: '900',
  },
  brandTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  shopSubTitle: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 2,
  },
  headerBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  heroCard: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
    alignItems: 'center',
  },
  heroLeft: {
    alignItems: 'center',
    paddingRight: 16,
    borderRightWidth: 1,
    borderRightColor: '#27272A',
    width: 120,
  },
  heroRatingScore: {
    color: '#FACC15',
    fontSize: 44,
    fontWeight: '900',
    lineHeight: 48,
  },
  heroRatingStars: {
    color: '#FACC15',
    fontSize: 16,
    marginTop: 2,
  },
  heroTotalCount: {
    color: '#A1A1AA',
    fontSize: 11,
    marginTop: 4,
  },
  satisfactionBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginTop: 8,
  },
  satisfactionText: {
    color: '#F43F5E',
    fontSize: 10,
    fontWeight: '800',
  },
  heroRight: {
    flex: 1,
    paddingLeft: 14,
    gap: 5,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barStarLabel: {
    color: '#71717A',
    fontSize: 11,
    width: 32,
  },
  barTrack: {
    flex: 1,
    height: 6,
    backgroundColor: '#27272A',
    borderRadius: 3,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 3,
  },
  barCountLabel: {
    color: '#A1A1AA',
    fontSize: 10,
    width: 24,
    textAlign: 'right',
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 10,
  },
  tagsScroll: {
    marginBottom: 20,
  },
  tagsScrollContent: {
    gap: 8,
  },
  tagHighlight: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#2F2F35',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  tagHighlightText: {
    color: '#E4E4E7',
    fontSize: 12,
    fontWeight: '700',
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  filterTab: {
    flex: 1,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    paddingVertical: 9,
    alignItems: 'center',
    borderRadius: 10,
  },
  filterTabActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  filterText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
  },
  filterTextActive: {
    color: '#000000',
    fontWeight: '800',
  },
  emptyCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 16,
    padding: 32,
    alignItems: 'center',
    marginTop: 10,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  emptySub: {
    color: '#71717A',
    fontSize: 13,
  },
  reviewCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  customerAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  avatarText: {
    color: '#FACC15',
    fontSize: 18,
    fontWeight: '900',
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  customerName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  orderBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  orderBadgeText: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
  },
  ratingStarsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
    gap: 4,
  },
  starsText: {
    color: '#FACC15',
    fontSize: 13,
  },
  starsEmptyText: {
    color: '#3F3F46',
    fontSize: 13,
  },
  reviewTime: {
    color: '#71717A',
    fontSize: 11,
    marginLeft: 6,
  },
  reviewTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  reviewTagPill: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#334155',
  },
  reviewTagPillText: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '700',
  },
  commentText: {
    color: '#E4E4E7',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
  },
  replyBox: {
    backgroundColor: '#18181B',
    borderLeftWidth: 3,
    borderLeftColor: '#FACC15',
    padding: 12,
    borderRadius: 8,
    marginTop: 4,
  },
  replyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  replyShopTitle: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },
  replyTime: {
    color: '#71717A',
    fontSize: 10,
  },
  replyContentText: {
    color: '#D4D4D8',
    fontSize: 13,
    lineHeight: 18,
  },
  openReplyBtn: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#2F2F35',
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
    marginTop: 4,
  },
  openReplyBtnText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  replyComposer: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 12,
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  composerTitle: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  tmplChip: {
    backgroundColor: '#27272A',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    marginRight: 6,
  },
  tmplText: {
    color: '#D4D4D8',
    fontSize: 11,
  },
  replyInput: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    padding: 10,
    color: '#FFFFFF',
    fontSize: 13,
    minHeight: 65,
    textAlignVertical: 'top',
    marginBottom: 10,
  },
  composerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#27272A',
  },
  cancelBtnText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
  },
  submitReplyBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#FACC15',
  },
  submitReplyBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
  },
});
