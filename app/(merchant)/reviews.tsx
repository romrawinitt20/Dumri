import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  Platform,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  Modal,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { DemoStore, type DemoReview } from '../../src/services/demoStore';
import { supabase } from '../../src/lib/supabase';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { TabIcon } from '../../src/components/TabIcon';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { makeFontStyle } from '../../src/theme/typography';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';

type ReviewTab = 'shop' | 'items';
type DateRangeFilter = 'all' | '7d' | '30d';
type RatingFilter = 'all' | '5' | '4' | 'low';
type ReplyFilter = 'all' | 'pending' | 'replied';

const QUICK_REPLY_TEMPLATES = [
  'ขอบคุณมากครับ ไว้โอกาสหน้าอุดหนุนกันใหม่นะครับ 🙏',
  'ขอบคุณสำหรับรีวิวและคำติชมครับ ทางร้านจะรักษามาตรฐานให้ดียิ่งขึ้นครับ',
  'ขออภัยในความไม่สะดวกครับ ทางร้านรับทราบและจะปรับปรุงทันทีครับ',
];

function formatReviewDate(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(
    2,
    '0'
  )}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`;
}

export default function MerchantReviewsScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { can, loaded: sessionLoaded } = useMerchantStaffSession();
  const sheetBottomPad = useSafeSheetPadding(18);
  const merchantId = Number(profile?.id || 0);
  const shopName = profile?.full_name || 'ร้านค้า DUMRI';

  const [reviews, setReviews] = useState<DemoReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [activeTab, setActiveTab] = useState<ReviewTab>('shop');
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('30d');
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
  const [replyFilter, setReplyFilter] = useState<ReplyFilter>('all');

  // Filter Picker Sheet
  const [pickerType, setPickerType] = useState<'date' | 'rating' | 'reply' | null>(null);

  // Reply Modal
  const [replyTarget, setReplyTarget] = useState<DemoReview | null>(null);
  const [replyText, setReplyText] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);
  const submittingReplyRef = useRef(false);

  // Detail & Report Modals
  const [detailReview, setDetailReview] = useState<DemoReview | null>(null);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [reportReview, setReportReview] = useState<DemoReview | null>(null);

  const loadReviewsData = useCallback(async () => {
    if (!merchantId) {
      setReviews([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      let supabaseReviews: DemoReview[] = [];
      try {
        const { data: rpcRows, error: rpcErr } = await supabase.rpc('fn_get_merchant_reviews_v2', {
          p_merchant_id: merchantId,
        });
        if (!rpcErr && Array.isArray(rpcRows) && rpcRows.length > 0) {
          supabaseReviews = rpcRows.map((r: any) => ({
            id: Number(r.id),
            order_id: Number(r.order_id),
            order_no: r.order_no || null,
            customer_id: Number(r.customer_id || 0),
            customer_name: r.customer_name || (r.customer_id ? `ลูกค้า #${r.customer_id}` : 'ไม่เปิดเผยชื่อ'),
            customer_avatar_url: r.customer_avatar_url || null,
            photo_url: r.photo_url || null,
            merchant_id: merchantId,
            rating: Number(r.rating || 5),
            comment: r.comment || '',
            tags: Array.isArray(r.tags) ? r.tags : [],
            created_at: r.created_at,
            reply: r.merchant_reply
              ? {
                  text: String(r.merchant_reply),
                  replied_at: String(r.merchant_replied_at || r.created_at),
                }
              : undefined,
            ordered_items: Array.isArray(r.ordered_items) ? r.ordered_items : [],
          })) as any[];
        } else {
          const { data, error } = await supabase
            .from('reviews')
            .select('id, order_id, rating, comment, tags, photo_url, created_at, customer_id')
            .eq('target_type', 'merchant')
            .eq('target_id', merchantId)
            .order('created_at', { ascending: false });

          if (data && data.length > 0 && !error) {
            supabaseReviews = data.map((r: any) => ({
              id: r.id,
              order_id: r.order_id,
              customer_id: r.customer_id,
              customer_name: r.customer_id ? `ลูกค้า #${r.customer_id}` : 'ไม่เปิดเผยชื่อ',
              photo_url: r.photo_url || null,
              merchant_id: merchantId,
              rating: Number(r.rating || 5),
              comment: r.comment || '',
              tags: Array.isArray(r.tags) ? r.tags : [],
              created_at: r.created_at,
            }));
          }
        }
      } catch {}

      const demoReviews = await DemoStore.getReviews(merchantId);
      const merged: DemoReview[] = [...supabaseReviews];
      demoReviews.forEach((dr) => {
        const existingIdx = merged.findIndex(
          (m) => m.id === dr.id || (m.order_id && m.order_id === dr.order_id)
        );
        if (existingIdx === -1) {
          merged.push(dr);
        } else if (!merged[existingIdx].reply && dr.reply) {
          merged[existingIdx] = { ...merged[existingIdx], reply: dr.reply };
        }
      });
      merged.sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      setReviews(merged);
    } catch (e) {
      console.warn('Error loading reviews:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [merchantId]);

  useEffect(() => {
    loadReviewsData();
  }, [loadReviewsData]);

  // Summary metrics: All-Time vs Last 7 Days (Screenshot 8)
  const summary = useMemo(() => {
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;
    const allCount = reviews.length;
    const allAvg =
      allCount > 0
        ? reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / allCount
        : 0;

    const last7 = reviews.filter((r) => new Date(r.created_at).getTime() >= sevenDaysAgo);
    const last7Count = last7.length;
    const last7Avg =
      last7Count > 0
        ? last7.reduce((s, r) => s + Number(r.rating || 0), 0) / last7Count
        : 0;

    const delta = last7Count > 0 && allCount > 0 ? Number((last7Avg - allAvg).toFixed(1)) : 0;
    return {
      allCount,
      allAvg: Number(allAvg.toFixed(1)),
      last7Count,
      last7Avg: Number(last7Avg.toFixed(1)),
      delta,
    };
  }, [reviews]);

  const filteredReviews = useMemo(() => {
    const now = Date.now();
    return reviews.filter((r) => {
      if (dateFilter === '7d' && new Date(r.created_at).getTime() < now - 7 * 24 * 3600 * 1000) {
        return false;
      }
      if (dateFilter === '30d' && new Date(r.created_at).getTime() < now - 30 * 24 * 3600 * 1000) {
        return false;
      }
      if (ratingFilter === '5' && Math.round(r.rating) !== 5) return false;
      if (ratingFilter === '4' && Math.round(r.rating) !== 4) return false;
      if (ratingFilter === 'low' && Math.round(r.rating) > 3) return false;
      if (replyFilter === 'pending' && r.reply) return false;
      if (replyFilter === 'replied' && !r.reply) return false;
      return true;
    });
  }, [reviews, dateFilter, ratingFilter, replyFilter]);

  const itemReviewStats = useMemo(() => {
    const map = new Map<
      string,
      { itemName: string; reviewCount: number; totalQty: number; ratingSum: number; latestComment: string }
    >();
    filteredReviews.forEach((rev: any) => {
      const items: Array<{ item_name?: string; quantity?: number }> = Array.isArray(rev.ordered_items)
        ? rev.ordered_items
        : [];
      items.forEach((it) => {
        const name = String(it?.item_name || '').trim();
        if (!name) return;
        const prev = map.get(name) || {
          itemName: name,
          reviewCount: 0,
          totalQty: 0,
          ratingSum: 0,
          latestComment: '',
        };
        prev.reviewCount += 1;
        prev.totalQty += Math.max(1, Number(it?.quantity || 1));
        prev.ratingSum += Number(rev.rating || 5);
        if (!prev.latestComment && rev.comment) {
          prev.latestComment = String(rev.comment);
        }
        map.set(name, prev);
      });
    });
    return Array.from(map.values())
      .map((entry) => ({
        ...entry,
        avgRating: entry.reviewCount > 0 ? Number((entry.ratingSum / entry.reviewCount).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.reviewCount - a.reviewCount || b.avgRating - a.avgRating);
  }, [filteredReviews]);

  const handleSubmitReply = async () => {
    if (!replyTarget || submittingReplyRef.current || submittingReply) return;
    const cleanReply = replyText.trim();
    if (!cleanReply) {
      showAlert('กรุณากรอกข้อความ', 'โปรดพิมพ์ข้อความตอบกลับลูกค้า');
      return;
    }
    submittingReplyRef.current = true;
    setSubmittingReply(true);
    try {
      const repliedIso = new Date().toISOString();
      if (Number.isFinite(Number(replyTarget.id)) && Number(replyTarget.id) > 0) {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('fn_merchant_reply_review', {
          p_review_id: Number(replyTarget.id),
          p_reply: cleanReply,
        });
        if (rpcErr) {
          throw new Error(rpcErr.message || 'ไม่สามารถบันทึกคำตอบบนระบบได้');
        }
        if (rpcRes && typeof rpcRes === 'object' && (rpcRes as any).ok === false) {
          throw new Error(String((rpcRes as any).error || 'ไม่สามารถบันทึกคำตอบได้'));
        }
      }
      await DemoStore.addReviewReply(replyTarget.id, cleanReply).catch(() => {});
      setReviews((prev) =>
        prev.map((r) =>
          r.id === replyTarget.id
            ? {
                ...r,
                reply: {
                  text: cleanReply,
                  replied_at: repliedIso,
                },
              }
            : r
        )
      );
      setReplyTarget(null);
      setReplyText('');
      showAlert('ส่งคำตอบสำเร็จ', 'บันทึกคำตอบกลับรีวิวลงระบบเรียบร้อยแล้ว');
    } catch (e: any) {
      showAlert('ส่งไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      submittingReplyRef.current = false;
      setSubmittingReply(false);
    }
  };

  const dateFilterLabel =
    dateFilter === '7d' ? '7 วันล่าสุด' : dateFilter === '30d' ? '30 วันล่าสุด' : 'ทั้งหมด';
  const ratingFilterLabel =
    ratingFilter === 'all'
      ? 'คะแนน'
      : ratingFilter === '5'
      ? '5 ดาว'
      : ratingFilter === '4'
      ? '4 ดาว'
      : '1–3 ดาว';
  const replyFilterLabel =
    replyFilter === 'all'
      ? 'รีวิว'
      : replyFilter === 'pending'
      ? 'รอตอบกลับ'
      : 'ตอบกลับแล้ว';

  if (!sessionLoaded) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.push('/(merchant)' as any)}
          >
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>คะแนนร้านค้าและรีวิว</Text>
          <View style={{ width: 34 }} />
        </View>
        <View style={styles.emptyBox}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
        </View>
      </SafeAreaView>
    );
  }

  if (!can('can_view_reply_reviews')) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.push('/(merchant)' as any)}
          >
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>คะแนนร้านค้าและรีวิว</Text>
          <View style={{ width: 34 }} />
        </View>
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>🔒 ไม่มีสิทธิ์ดูและตอบกลับรีวิว</Text>
          <Text style={styles.emptySub}>
            บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้เข้าถึงหน้าคะแนนรีวิวร้านค้า
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Clean Header (Screenshot 8) */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => router.push('/(merchant)' as any)}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>คะแนนร้านค้าและรีวิว</Text>
        <View style={{ width: 34 }} />
      </View>

      {/* 2 Sub-Tabs: ร้านค้า | รายการ */}
      <View style={styles.tabsBar}>
        {[
          { key: 'shop' as ReviewTab, label: 'ร้านค้า' },
          { key: 'items' as ReviewTab, label: 'รายการ' },
        ].map((t) => {
          const active = activeTab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              style={styles.tabBtn}
              onPress={() => setActiveTab(t.key)}
            >
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{t.label}</Text>
              {active && <View style={styles.tabUnderline} />}
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadReviewsData();
            }}
            tintColor={MERCHANT_COLORS.goldDark}
          />
        }
      >
        {/* 2-Column Rating Summary Card (Screenshot 8) */}
        <View style={styles.summaryCard}>
          <View style={styles.summaryCol}>
            <Text style={styles.summaryScore}>
              {summary.allCount > 0 ? summary.allAvg.toFixed(1) : '—'}
            </Text>
            <Text style={styles.starsRow}>★★★★★</Text>
            <Text style={styles.summaryCount}>{summary.allCount} รีวิว</Text>
            <Text style={styles.summarySub}>ทั้งหมด</Text>
          </View>

          <View style={styles.summaryDivider} />

          <View style={styles.summaryCol}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.summaryScore}>
                {summary.last7Count > 0 ? summary.last7Avg.toFixed(1) : '—'}
              </Text>
              <View style={styles.deltaPill}>
                <Text style={styles.deltaPillText}>
                  {summary.delta >= 0 ? `+${summary.delta.toFixed(1)}` : summary.delta.toFixed(1)}
                </Text>
              </View>
            </View>
            <Text style={styles.starsRow}>★★★★★</Text>
            <Text style={styles.summaryCount}>{summary.last7Count} รีวิว</Text>
            <Text style={styles.summarySub}>7 วันล่าสุด</Text>
          </View>
        </View>

        {/* Reviews Header + 3 Clean Dropdown Filters (Screenshot 8) */}
        <View style={styles.filterSection}>
          <Text style={styles.sectionTitle}>รีวิวของผู้ซื้อ</Text>
          <View style={styles.dropdownRow}>
            <TouchableOpacity
              style={[
                styles.dropdownBtn,
                dateFilter !== 'all' && styles.dropdownBtnActive,
              ]}
              onPress={() => setPickerType('date')}
            >
              <Text
                style={[
                  styles.dropdownText,
                  dateFilter !== 'all' && styles.dropdownTextActive,
                ]}
                numberOfLines={1}
              >
                {dateFilterLabel}
              </Text>
              <Text style={styles.dropdownChevron}>⌄</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.dropdownBtn,
                ratingFilter !== 'all' && styles.dropdownBtnActive,
              ]}
              onPress={() => setPickerType('rating')}
            >
              <Text
                style={[
                  styles.dropdownText,
                  ratingFilter !== 'all' && styles.dropdownTextActive,
                ]}
                numberOfLines={1}
              >
                {ratingFilterLabel}
              </Text>
              <Text style={styles.dropdownChevron}>⌄</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.dropdownBtn,
                replyFilter !== 'all' && styles.dropdownBtnActive,
              ]}
              onPress={() => setPickerType('reply')}
            >
              <Text
                style={[
                  styles.dropdownText,
                  replyFilter !== 'all' && styles.dropdownTextActive,
                ]}
                numberOfLines={1}
              >
                {replyFilterLabel}
              </Text>
              <Text style={styles.dropdownChevron}>⌄</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Clean Review Rows or Per-Menu-Item Breakdown */}
        {loading ? (
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} style={{ marginTop: 32 }} />
        ) : activeTab === 'items' ? (
          itemReviewStats.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>ยังไม่มีข้อมูลคะแนนแยกรายเมนู</Text>
              <Text style={styles.emptySub}>
                เมื่อลูกค้าให้คะแนนออเดอร์ ระบบจะสรุปคะแนนเฉลี่ยตามรายการอาหารที่สั่งให้ที่นี่
              </Text>
            </View>
          ) : (
            itemReviewStats.map((itemStat) => {
              const starCount = Math.max(1, Math.min(5, Math.round(itemStat.avgRating || 5)));
              const stars = '★'.repeat(starCount) + '☆'.repeat(5 - starCount);
              return (
                <View key={itemStat.itemName} style={styles.reviewCard}>
                  <View style={styles.reviewTopRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.reviewerName}>{itemStat.itemName}</Text>
                      <Text style={styles.reviewOrderId}>
                        สั่งแล้ว {itemStat.totalQty} จาน • จาก {itemStat.reviewCount} รีวิว
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.reviewStarsLine}>
                        {stars} {itemStat.avgRating.toFixed(1)}
                      </Text>
                    </View>
                  </View>
                  {itemStat.latestComment ? (
                    <Text style={styles.reviewComment} numberOfLines={2}>
                      💬 "{itemStat.latestComment}"
                    </Text>
                  ) : null}
                </View>
              );
            })
          )
        ) : filteredReviews.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>ยังไม่มีรีวิวในเงื่อนไขที่เลือก</Text>
            <Text style={styles.emptySub}>
              เมื่อลูกค้าให้คะแนนหลังรับอาหาร รีวิวจริงจะแสดงที่นี่ทันที
            </Text>
          </View>
        ) : (
          filteredReviews.map((rev) => {
            const starCount = Math.max(1, Math.min(5, Math.round(rev.rating || 5)));
            const stars = '★'.repeat(starCount) + '☆'.repeat(5 - starCount);
            return (
              <View key={rev.id} style={styles.reviewCard}>
                <View style={styles.reviewTopRow}>
                  <View style={[styles.reviewerAvatar, { overflow: 'hidden' }]}>
                    {rev.customer_avatar_url ? (
                      <Image
                        source={{ uri: rev.customer_avatar_url }}
                        style={{ width: 34, height: 34, borderRadius: 17 }}
                        resizeMode="cover"
                      />
                    ) : (
                      <TabIcon name="user" size={16} color={MERCHANT_COLORS.textMuted} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.reviewerName} numberOfLines={1}>
                      {rev.customer_name || 'ไม่เปิดเผยชื่อ'}
                    </Text>
                    <Text style={styles.reviewOrderId}>
                      #{rev.order_no ? String(rev.order_no).replace(/^DMR-/, '') : (rev.order_id || rev.id)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.reviewStarsLine}>
                      {stars} {Number(rev.rating || 5).toFixed(1)}
                    </Text>
                    <Text style={styles.reviewDate}>{formatReviewDate(rev.created_at)}</Text>
                  </View>
                </View>

                {rev.comment ? (
                  <Text style={styles.reviewComment}>{rev.comment}</Text>
                ) : null}

                {Array.isArray(rev.tags) && rev.tags.length > 0 && (
                  <View style={styles.tagsRow}>
                    {rev.tags.map((tag, i) => (
                      <View key={i} style={styles.tagPill}>
                        <Text style={styles.tagText}>{tag}</Text>
                      </View>
                    ))}
                  </View>
                )}

                {rev.reply ? (
                  <View style={styles.replyDisplayBox}>
                    <Text style={styles.replyDisplayLabel}>คำตอบจากร้านค้า</Text>
                    <Text style={styles.replyDisplayText}>{rev.reply.text}</Text>
                  </View>
                ) : null}

                {/* 3-Column Clean Action Row (Screenshot 8) */}
                <View style={styles.reviewActionsBar}>
                  <TouchableOpacity
                    style={styles.reviewActionBtn}
                    onPress={() => {
                      setReportReview(rev);
                      setReportModalVisible(true);
                    }}
                  >
                    <TabIcon name="shield" size={14} color={MERCHANT_COLORS.textMuted} />
                    <Text style={styles.reviewActionText}>รายงาน</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.reviewActionBtn}
                    onPress={() => setDetailReview(rev)}
                  >
                    <TabIcon name="info" size={14} color={MERCHANT_COLORS.textMuted} />
                    <Text style={styles.reviewActionText}>ดูรายละเอียด</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.reviewActionBtn}
                    onPress={() => {
                      setReplyTarget(rev);
                      setReplyText(rev.reply?.text || '');
                    }}
                  >
                    <TabIcon name="chat" size={14} color={MERCHANT_COLORS.navy} />
                    <Text style={[styles.reviewActionText, { color: MERCHANT_COLORS.navy }]}>
                      {rev.reply ? 'แก้ไขคำตอบ' : 'ตอบกลับ'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Dropdown Picker Bottom Sheet */}
      <Modal
        visible={!!pickerType}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerType(null)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPickerType(null)} />
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <Text style={styles.sheetTitle}>
              {pickerType === 'date'
                ? 'เลือกช่วงเวลา'
                : pickerType === 'rating'
                ? 'กรองตามคะแนนดาว'
                : 'กรองตามสถานะการตอบกลับ'}
            </Text>

            {pickerType === 'date' &&
              [
                { k: '7d' as DateRangeFilter, l: '7 วันล่าสุด' },
                { k: '30d' as DateRangeFilter, l: '30 วันล่าสุด' },
                { k: 'all' as DateRangeFilter, l: 'ทั้งหมด' },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.k}
                  style={styles.sheetOptionRow}
                  onPress={() => {
                    setDateFilter(opt.k);
                    setPickerType(null);
                  }}
                >
                  <Text
                    style={[
                      styles.sheetOptionText,
                      dateFilter === opt.k && styles.sheetOptionTextActive,
                    ]}
                  >
                    {opt.l}
                  </Text>
                  {dateFilter === opt.k && <Text style={styles.sheetTick}>✓</Text>}
                </TouchableOpacity>
              ))}

            {pickerType === 'rating' &&
              [
                { k: 'all' as RatingFilter, l: 'ทุกคะแนน' },
                { k: '5' as RatingFilter, l: '5 ดาว' },
                { k: '4' as RatingFilter, l: '4 ดาว' },
                { k: 'low' as RatingFilter, l: '1 – 3 ดาว' },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.k}
                  style={styles.sheetOptionRow}
                  onPress={() => {
                    setRatingFilter(opt.k);
                    setPickerType(null);
                  }}
                >
                  <Text
                    style={[
                      styles.sheetOptionText,
                      ratingFilter === opt.k && styles.sheetOptionTextActive,
                    ]}
                  >
                    {opt.l}
                  </Text>
                  {ratingFilter === opt.k && <Text style={styles.sheetTick}>✓</Text>}
                </TouchableOpacity>
              ))}

            {pickerType === 'reply' &&
              [
                { k: 'all' as ReplyFilter, l: 'รีวิวทั้งหมด' },
                { k: 'pending' as ReplyFilter, l: 'รอตอบกลับ' },
                { k: 'replied' as ReplyFilter, l: 'ตอบกลับแล้ว' },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.k}
                  style={styles.sheetOptionRow}
                  onPress={() => {
                    setReplyFilter(opt.k);
                    setPickerType(null);
                  }}
                >
                  <Text
                    style={[
                      styles.sheetOptionText,
                      replyFilter === opt.k && styles.sheetOptionTextActive,
                    ]}
                  >
                    {opt.l}
                  </Text>
                  {replyFilter === opt.k && <Text style={styles.sheetTick}>✓</Text>}
                </TouchableOpacity>
              ))}
          </View>
        </View>
      </Modal>

      {/* Reply Composer Modal */}
      <Modal
        visible={!!replyTarget}
        transparent
        animationType="slide"
        onRequestClose={() => setReplyTarget(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <Text style={styles.sheetTitle}>
              ตอบกลับคุณ {replyTarget?.customer_name || 'ลูกค้า'}
            </Text>
            <View style={{ gap: 6, marginVertical: 10 }}>
              {QUICK_REPLY_TEMPLATES.map((tpl) => (
                <TouchableOpacity
                  key={tpl}
                  style={styles.tplChip}
                  onPress={() => setReplyText(tpl)}
                >
                  <Text style={styles.tplChipText}>{tpl}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.replyInput}
              placeholder="พิมพ์ข้อความตอบกลับลูกค้า..."
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              multiline
              value={replyText}
              onChangeText={setReplyText}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setReplyTarget(null)}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={handleSubmitReply}
                disabled={submittingReply}
              >
                <Text style={styles.modalPrimaryText}>
                  {submittingReply ? 'กำลังส่ง...' : 'ส่งคำตอบกลับ'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Review Detail Modal */}
      <Modal
        visible={!!detailReview}
        transparent
        animationType="fade"
        onRequestClose={() => setDetailReview(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <Text style={styles.sheetTitle}>รายละเอียดรีวิว #{detailReview?.order_id || detailReview?.id}</Text>
            <Text style={styles.detailLine}>ผู้รีวิว: {detailReview?.customer_name || 'ไม่เปิดเผยชื่อ'}</Text>
            <Text style={styles.detailLine}>คะแนน: {Number(detailReview?.rating || 5).toFixed(1)} ★</Text>
            <Text style={styles.detailLine}>เวลา: {formatReviewDate(detailReview?.created_at)}</Text>
            <Text style={styles.detailLine}>
              ความคิดเห็น: {detailReview?.comment || 'ไม่มีข้อความเพิ่มเติม'}
            </Text>
            <TouchableOpacity
              style={[styles.modalPrimaryBtn, { marginTop: 16 }]}
              onPress={() => setDetailReview(null)}
            >
              <Text style={styles.modalPrimaryText}>ปิด</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => {
          setReportModalVisible(false);
          setReportReview(null);
        }}
        reporterRole="merchant"
        reporterId={merchantId}
        reporterName={shopName}
        reporterPhone={profile?.phone || ''}
        orderId={reportReview?.order_id ?? null}
        merchantId={merchantId}
        merchantName={shopName}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? 38 : 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  backBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 22,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  headerTitle: {
    fontSize: 18,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  tabsBar: {
    flexDirection: 'row',
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 11,
    position: 'relative',
  },
  tabLabel: {
    fontSize: 14,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('700'),
  },
  tabLabelActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  tabUnderline: {
    position: 'absolute',
    bottom: 0,
    left: '16%',
    right: '16%',
    height: 3,
    backgroundColor: MERCHANT_COLORS.goldDeep,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 32,
  },
  summaryCard: {
    flexDirection: 'row',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingVertical: 18,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  summaryCol: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  summaryDivider: {
    width: 1,
    backgroundColor: MERCHANT_COLORS.divider,
    marginVertical: 6,
  },
  summaryScore: {
    fontSize: 26,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('900'),
  },
  starsRow: {
    fontSize: 14,
    color: MERCHANT_COLORS.goldDark,
    letterSpacing: 1,
  },
  summaryCount: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  summarySub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSubtle,
  },
  deltaPill: {
    backgroundColor: MERCHANT_COLORS.emeraldBg,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  deltaPillText: {
    fontSize: 11,
    color: MERCHANT_COLORS.emerald,
    ...makeFontStyle('800'),
  },
  filterSection: {
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  sectionTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  dropdownRow: {
    flexDirection: 'row',
    gap: 8,
  },
  dropdownBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.canvas,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  dropdownBtnActive: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  dropdownText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    flex: 1,
    ...makeFontStyle('600'),
  },
  dropdownTextActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  dropdownChevron: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginLeft: 4,
  },
  reviewCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    marginTop: 8,
    paddingHorizontal: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  reviewTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  reviewerAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: MERCHANT_COLORS.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewerName: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  reviewOrderId: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSubtle,
  },
  reviewStarsLine: {
    fontSize: 13,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  reviewDate: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSubtle,
    marginTop: 2,
  },
  reviewComment: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    lineHeight: 20,
    marginBottom: 10,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  tagPill: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  tagText: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  replyDisplayBox: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderLeftWidth: 3,
    borderLeftColor: MERCHANT_COLORS.goldDeep,
    padding: 10,
    borderRadius: 6,
    marginBottom: 10,
  },
  replyDisplayLabel: {
    fontSize: 11,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  replyDisplayText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    marginTop: 2,
  },
  reviewActionsBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
    marginTop: 4,
  },
  reviewActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 11,
  },
  reviewActionText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('700'),
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 54,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  emptySub: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    textAlign: 'center',
    marginTop: 5,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 32 : 22,
  },
  sheetTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  sheetOptionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  sheetOptionText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  sheetOptionTextActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  sheetTick: {
    fontSize: 15,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('900'),
  },
  tplChip: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    padding: 10,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  tplChipText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
  },
  replyInput: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    padding: 12,
    minHeight: 80,
    textAlignVertical: 'top',
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 14,
  },
  detailLine: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
    paddingVertical: 5,
  },
  modalCancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  modalPrimaryBtn: {
    flex: 1.3,
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalPrimaryText: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
});
