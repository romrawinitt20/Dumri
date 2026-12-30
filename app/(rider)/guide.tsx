import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import {
  getHelpGuideCategories,
  searchHelpGuide,
} from '../../src/constants/partnerHelpGuide';
import { CompactSelectDropdown, type SelectOption } from '../../src/components/CompactSelectDropdown';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { TabIcon } from '../../src/components/TabIcon';
import { VisualUserGuideView } from '../../src/components/VisualUserGuideView';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { makeFontStyle } from '../../src/theme/typography';

const QUICK_CHIPS = [
  'เติมเงิน & เงินสด',
  'ติดต่อลูกค้าไม่ได้',
  'วางของหน้าบ้าน',
  'อาหารหก',
];

export default function RiderGuideScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const params = useLocalSearchParams<{ q?: string; topic?: string; from?: string }>();
  const safeBottom = useSafeSheetPadding(24);
  const riderId = Number(profile?.id || 0);

  const normalizedTopic =
    typeof params.topic === 'string' && params.topic.trim().length > 0
      ? params.topic.trim()
      : undefined;
  const initialQuery = typeof params.q === 'string' ? params.q : '';
  const initialTab: 'visual' | 'rules' = normalizedTopic
    ? 'visual'
    : initialQuery.trim().length > 0
    ? 'rules'
    : 'visual';
  const [activeTab, setActiveTab] = useState<'visual' | 'rules'>(initialTab);
  const [query, setQuery] = useState<string>(initialQuery);

  useEffect(() => {
    const qParam = typeof params.q === 'string' ? params.q : '';
    if (normalizedTopic) {
      setActiveTab('visual');
    } else if (qParam.trim().length > 0) {
      setQuery(qParam);
      setActiveTab('rules');
    } else {
      setActiveTab('visual');
      setQuery('');
      setCategoryFilter('all');
      setExpandedIds({});
      setExpandAllMode(false);
    }
  }, [normalizedTopic, params.q, params.from]);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [expandAllMode, setExpandAllMode] = useState(false);
  const [reportModalVisible, setReportModalVisible] = useState(false);

  const categoryOptions: SelectOption<string>[] = useMemo(() => {
    const cats = getHelpGuideCategories('rider');
    return [
      { label: 'ทุกหมวดหมู่', value: 'all', sublabel: 'แสดงกฎไรเดอร์ทั้งหมด' },
      ...cats.map((c) => ({ label: c, value: c })),
    ];
  }, []);

  const results = useMemo(
    () => searchHelpGuide(query, 'rider', categoryFilter),
    [query, categoryFilter]
  );

  const topAutoExpandId = useMemo(() => {
    if (query.trim().length > 0 && results.length > 0) return results[0].rule.id;
    return null;
  }, [query, results]);

  const isExpanded = (id: string) => {
    if (expandedIds[id] !== undefined) return expandedIds[id];
    if (expandAllMode) return true;
    return id === topAutoExpandId;
  };

  const toggleRule = (id: string) => {
    setExpandedIds((prev) => {
      const current = prev[id] !== undefined ? prev[id] : expandAllMode || id === topAutoExpandId;
      return { ...prev, [id]: !current };
    });
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(rider)');
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={handleBack}
          style={styles.backBtn}
          accessibilityLabel="ย้อนกลับ"
          activeOpacity={0.8}
        >
          <Text style={styles.backArrow}>← กลับ</Text>
        </TouchableOpacity>
        <DumriHeaderLogo
          pageTitle="คู่มือไรเดอร์ & กฎการเงิน"
          pageSubtitle="คู่มือภาพครบ 9 หน้า • ส่งอาหาร/ส่งคน/กู้ชีพ SOS • กฎการเงิน"
          style={{ flex: 1 }}
        />
      </View>

      {/* 2-Tab Switcher: Visual Step-by-Step Guide + Financial/Claims Rules */}
      <View style={styles.tabSwitchRow}>
        <TouchableOpacity
          style={[styles.tabSwitchBtn, activeTab === 'visual' && styles.tabSwitchBtnActive]}
          onPress={() => setActiveTab('visual')}
          activeOpacity={0.85}
        >
          <Text
            style={[
              styles.tabSwitchText,
              activeTab === 'visual' && styles.tabSwitchTextActive,
            ]}
            numberOfLines={1}
          >
            📱 วิธีใช้ทีละหน้า (ภาพประกอบ)
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabSwitchBtn, activeTab === 'rules' && styles.tabSwitchBtnActive]}
          onPress={() => setActiveTab('rules')}
          activeOpacity={0.85}
        >
          <Text
            style={[
              styles.tabSwitchText,
              activeTab === 'rules' && styles.tabSwitchTextActive,
            ]}
            numberOfLines={1}
          >
            ⚖️ กฎการเงิน &amp; เคลม
          </Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'visual' ? (
        <VisualUserGuideView
          key={normalizedTopic ? `topic-${normalizedTopic}` : 'hub-default'}
          app="rider"
          initialTopic={normalizedTopic}
          inlineReturn={params.from === 'inline'}
          embedded
          onBack={handleBack}
        />
      ) : (
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: safeBottom + 28 }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Pinned Rider Financial & Cash-Job Summary Card */}
        <View style={styles.summaryCard}>
          <Text style={styles.summaryTitle}>
            💰 สรุปกฎการเงิน & การเติมเงินรับงานเงินสด (Prepaid 100%)
          </Text>
          <View style={styles.summaryList}>
            <Text style={styles.summaryBullet}>
              • ค่ารอบ 100% เต็ม (ไม่หัก GP) • ถอนเข้าธนาคารรอบ T+1 (ยอดวันนี้ถอนได้พรุ่งนี้)
            </Text>
            <Text style={styles.summaryBullet}>
              • ไม่มีเครดิตฉุกเฉินหรือวงเงินติดลบ • งานพร้อมเพย์ QR ใช้ยอด ฿0 รับได้ทันทีแม้ยังไม่ได้เติมเงิน
            </Text>
            <Text style={styles.summaryBullet}>
              • งานเงินสด (Food/Express ≤฿500, Ride ไม่จำกัด) ต้องเติมเงินล่วงหน้าผ่าน QR (฿20–฿50,000) หรือโยกค่ารอบวันนี้ฟรี ฿0
            </Text>
            <Text style={styles.summaryBullet}>
              • ลูกค้าไม่รับของ: โทร 3 สาย + รอ 10 นาที (GPS จริง) + คืนร้านพร้อมรูปสด → แพลตฟอร์มคืนทุนค่าอาหาร + จ่ายค่ารอบ
            </Text>
          </View>
        </View>

        {/* Search Input */}
        <View style={styles.searchBox}>
          <TabIcon name="search" size={17} color="#64748B" />
          <TextInput
            style={styles.searchInput}
            placeholder="พิมพ์ปัญหา เช่น เติมเงิน, เงินสด, ลูกค้าไม่รับของ, อาหารหก..."
            placeholderTextColor="#94A3B8"
            value={query}
            onChangeText={(txt) => {
              setQuery(txt);
              setExpandedIds({});
            }}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <TouchableOpacity
              onPress={() => {
                setQuery('');
                setExpandedIds({});
              }}
              style={styles.clearBtn}
              accessibilityLabel="ล้างคำค้นหา"
            >
              <Text style={styles.clearBtnText}>✕</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* 4 Quick Chips */}
        <View style={styles.chipsRow}>
          {QUICK_CHIPS.map((chip) => {
            const active = query.trim() === chip;
            return (
              <TouchableOpacity
                key={chip}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => {
                  setQuery(active ? '' : chip);
                  setExpandedIds({});
                }}
                activeOpacity={0.8}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{chip}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Category Dropdown (Rule #53 compliant) + Expand All */}
        <View style={styles.controlsRow}>
          <View style={{ flex: 1 }}>
            <CompactSelectDropdown<string>
              options={categoryOptions}
              value={categoryFilter}
              onSelect={(val) => {
                setCategoryFilter(val);
                setExpandedIds({});
              }}
              title="เลือกหมวดหมู่คู่มือไรเดอร์"
              placeholder="ทุกหมวดหมู่"
            />
          </View>
          <TouchableOpacity
            style={styles.expandAllBtn}
            onPress={() => {
              setExpandAllMode((prev) => !prev);
              setExpandedIds({});
            }}
            activeOpacity={0.8}
          >
            <Text style={styles.expandAllText}>
              {expandAllMode ? 'ย่อทั้งหมด' : 'ขยายทั้งหมด'}
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.resultMeta}>
          พบ {results.length} ข้อ
          {query.trim().length > 0 ? ` จากคำค้น "${query.trim()}"` : ''}
        </Text>

        {results.length === 0 ? (
          <View style={styles.emptyCard}>
            <TabIcon name="helpCenter" size={38} color="#94A3B8" />
            <Text style={styles.emptyTitle}>ไม่พบหัวข้อที่ตรงกับคำค้น</Text>
            <Text style={styles.emptySub}>
              ลองค้นด้วยคำสั้นลง เช่น "เติมเงิน", "เงินสด", "ไม่รับของ", "อาหารหก", "ถอนเงิน"
            </Text>
          </View>
        ) : (
          results.map(({ rule, matchType }) => {
            const open = isExpanded(rule.id);
            return (
              <View key={rule.id} style={[styles.card, open && styles.cardOpen]}>
                <TouchableOpacity
                  style={styles.cardHeader}
                  onPress={() => toggleRule(rule.id)}
                  activeOpacity={0.8}
                >
                  <View style={styles.badgeRow}>
                    <View style={styles.codePill}>
                      <Text style={styles.codePillText}>{rule.id}</Text>
                    </View>
                    <View style={styles.catPill}>
                      <Text style={styles.catPillText}>{rule.category}</Text>
                    </View>
                    {query.trim().length > 0 && (
                      <View
                        style={[
                          styles.matchPill,
                          matchType === 'exact' ? styles.matchExact : styles.matchSimilar,
                        ]}
                      >
                        <Text
                          style={[
                            styles.matchPillText,
                            matchType === 'exact'
                              ? { color: '#15803D' }
                              : { color: '#B45309' },
                          ]}
                        >
                          {matchType === 'exact' ? 'ตรงคำค้น' : 'คำแนะนำใกล้เคียง'}
                        </Text>
                      </View>
                    )}
                  </View>
                  <View style={styles.titleRow}>
                    <Text style={styles.cardTitle}>{rule.title}</Text>
                    <Text style={styles.chevron}>{open ? '▲' : '▼'}</Text>
                  </View>
                  <Text style={styles.cardSummary}>{rule.summary}</Text>
                </TouchableOpacity>

                {open && (
                  <View style={styles.cardBody}>
                    <View style={styles.block}>
                      <Text style={styles.blockTitle}>1. ขั้นตอนปฏิบัติ</Text>
                      {rule.steps.map((s, idx) => (
                        <Text key={idx} style={styles.bodyLine}>
                          • {idx + 1}) {s}
                        </Text>
                      ))}
                    </View>

                    <View style={styles.respBox}>
                      <Text style={styles.respLabel}>2. ผู้รับผิดชอบ</Text>
                      <Text style={styles.boxText}>{rule.responsibility}</Text>
                    </View>

                    <View style={styles.compBox}>
                      <Text style={styles.compLabel}>3. การเยียวยา / ค่ารอบที่ได้รับ</Text>
                      <Text style={styles.boxText}>{rule.compensation}</Text>
                    </View>

                    <View style={styles.block}>
                      <Text style={styles.blockTitle}>4. หลักฐานที่ต้องเก็บไว้</Text>
                      {rule.evidenceRequired.map((ev, idx) => (
                        <Text key={idx} style={styles.bodyLine}>
                          ✓ {ev}
                        </Text>
                      ))}
                    </View>
                  </View>
                )}
              </View>
            );
          })
        )}

        {/* Bottom CTA: Contact Admin */}
        <TouchableOpacity
          style={styles.reportCtaBtn}
          onPress={() => setReportModalVisible(true)}
          activeOpacity={0.85}
        >
          <Text style={styles.reportCtaText}>⚠️ แจ้งปัญหา / ติดต่อแอดมินประจำโซน</Text>
        </TouchableOpacity>
      </ScrollView>
      )}

      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => setReportModalVisible(false)}
        reporterRole="rider"
        reporterId={riderId}
        reporterName={profile?.full_name || 'ไรเดอร์ DUMRI'}
        reporterPhone={profile?.phone || ''}
        riderId={riderId}
        riderName={profile?.full_name || 'ไรเดอร์ DUMRI'}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  backArrow: { color: '#0F172A', fontSize: 13, ...makeFontStyle('800') },
  tabSwitchRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabSwitchBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabSwitchBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  tabSwitchText: {
    fontSize: 12,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  tabSwitchTextActive: {
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  scrollContent: {
    padding: 16,
    gap: 12,
  },
  summaryCard: {
    backgroundColor: '#0F172A',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  summaryTitle: {
    color: '#FACC15',
    fontSize: 14,
    ...makeFontStyle('900'),
  },
  summaryList: { gap: 5 },
  summaryBullet: {
    color: '#E2E8F0',
    fontSize: 12.2,
    lineHeight: 18,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: {
    flex: 1,
    color: '#0F172A',
    fontSize: 13.5,
    paddingVertical: 2,
  },
  clearBtn: { paddingHorizontal: 6, paddingVertical: 2 },
  clearBtnText: { color: '#64748B', fontSize: 14, ...makeFontStyle('800') },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  chipText: { color: '#334155', fontSize: 12, ...makeFontStyle('700') },
  chipTextActive: { color: '#FACC15', ...makeFontStyle('900') },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  expandAllBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  expandAllText: { color: '#0F172A', fontSize: 12, ...makeFontStyle('800') },
  resultMeta: { color: '#64748B', fontSize: 12, ...makeFontStyle('600') },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  emptyTitle: { color: '#0F172A', fontSize: 14, ...makeFontStyle('800') },
  emptySub: { color: '#64748B', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  card: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    overflow: 'hidden',
  },
  cardOpen: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FACC15',
  },
  cardHeader: { padding: 14, gap: 6 },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  codePill: {
    backgroundColor: '#0F172A',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  codePillText: { color: '#FACC15', fontSize: 11, ...makeFontStyle('800', 'inter') },
  catPill: {
    backgroundColor: '#E0F2FE',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  catPillText: { color: '#0369A1', fontSize: 11, ...makeFontStyle('700') },
  matchPill: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderWidth: 1,
  },
  matchExact: { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' },
  matchSimilar: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
  matchPillText: { fontSize: 10.5, ...makeFontStyle('800') },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: { flex: 1, color: '#0F172A', fontSize: 14, ...makeFontStyle('800'), lineHeight: 20 },
  chevron: { color: '#64748B', fontSize: 11, marginTop: 4 },
  cardSummary: { color: '#475569', fontSize: 12.5, lineHeight: 18 },
  cardBody: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 9,
  },
  block: { gap: 4 },
  blockTitle: { color: '#0F172A', fontSize: 12.5, ...makeFontStyle('800') },
  bodyLine: { color: '#334155', fontSize: 12.5, lineHeight: 19 },
  respBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
    gap: 2,
  },
  respLabel: { color: '#B45309', fontSize: 12, ...makeFontStyle('800') },
  compBox: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 10,
    padding: 10,
    gap: 2,
  },
  compLabel: { color: '#15803D', fontSize: 12, ...makeFontStyle('800') },
  boxText: { color: '#1E293B', fontSize: 12.5, lineHeight: 18 },
  reportCtaBtn: {
    marginTop: 4,
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  reportCtaText: {
    color: '#B91C1C',
    fontSize: 13.5,
    ...makeFontStyle('800'),
  },
});
