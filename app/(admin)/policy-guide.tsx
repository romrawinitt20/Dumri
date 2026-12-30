import React, { useMemo, useState } from 'react';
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
  getHelpGuideRulesByAudience,
  searchHelpGuide,
  type HelpGuideAudience,
} from '../../src/constants/partnerHelpGuide';
import {
  getDefaultAdminRoute,
  isAllowedAdminPathname,
} from '../../src/utils/adminRoleGuard';
import { CompactSelectDropdown, type SelectOption } from '../../src/components/CompactSelectDropdown';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { TabIcon } from '../../src/components/TabIcon';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';

type AudienceFilter = 'all' | HelpGuideAudience;

const AUDIENCE_META: Record<
  HelpGuideAudience,
  { label: string; bg: string; border: string; text: string }
> = {
  merchant: {
    label: 'ร้านค้า',
    bg: '#FEF3C7',
    border: '#FDE68A',
    text: '#B45309',
  },
  rider: {
    label: 'ไรเดอร์',
    bg: '#E0F2FE',
    border: '#BAE6FD',
    text: '#0369A1',
  },
  customer: {
    label: 'ลูกค้า',
    bg: '#DCFCE7',
    border: '#86EFAC',
    text: '#15803D',
  },
  admin: {
    label: 'แอดมิน / การเงิน',
    bg: '#EDE9FE',
    border: '#C4B5FD',
    text: '#5B21B6',
  },
};

function parseAudienceParam(raw?: string | string[]): AudienceFilter {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === 'merchant' || val === 'rider' || val === 'customer' || val === 'admin') return val;
  return 'all';
}

export default function AdminPolicyGuideScreen() {
  const router = useRouter();
  const { adminAccess, signOut } = useAuth();
  const params = useLocalSearchParams<{ audience?: string; q?: string }>();
  const safeBottom = useSafeSheetPadding(24);

  const initialAudience = parseAudienceParam(params.audience);
  const initialQuery = typeof params.q === 'string' ? params.q : '';

  const [audienceFilter, setAudienceFilter] = useState<AudienceFilter>(initialAudience);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [query, setQuery] = useState<string>(initialQuery);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [expandAllMode, setExpandAllMode] = useState(false);

  const canViewGuide = isAllowedAdminPathname('/policy-guide', adminAccess);

  const counts = useMemo(
    () => ({
      all: getHelpGuideRulesByAudience('all').length,
      admin: getHelpGuideRulesByAudience('admin').length,
      merchant: getHelpGuideRulesByAudience('merchant').length,
      rider: getHelpGuideRulesByAudience('rider').length,
      customer: getHelpGuideRulesByAudience('customer').length,
    }),
    []
  );

  const audienceOptions: SelectOption<AudienceFilter>[] = useMemo(
    () => [
      { label: `ทั้งหมด (${counts.all})`, value: 'all', sublabel: 'รวมกฎทุกฝ่าย' },
      { label: `แอดมิน & การเงิน (${counts.admin})`, value: 'admin', sublabel: 'กฎรับงานเงินสด เติมเงิน & เคลม' },
      { label: `ร้านค้า (${counts.merchant})`, value: 'merchant', sublabel: 'กฎร้านค้า & ซัก-อบผ้า' },
      { label: `ไรเดอร์ (${counts.rider})`, value: 'rider', sublabel: 'กฎวิ่งงาน & กระเป๋าเติมเงิน' },
      { label: `ลูกค้า (${counts.customer})`, value: 'customer', sublabel: 'กฎสั่งซื้อ & ยกเลิก' },
    ],
    [counts]
  );

  const categoryOptions: SelectOption<string>[] = useMemo(() => {
    const cats = getHelpGuideCategories(audienceFilter);
    return [
      { label: 'ทุกหมวดหมู่', value: 'all', sublabel: 'แสดงกฎทุกหมวดในกลุ่มที่เลือก' },
      ...cats.map((c) => ({ label: c, value: c })),
    ];
  }, [audienceFilter]);

  const results = useMemo(
    () => searchHelpGuide(query, audienceFilter, categoryFilter),
    [query, audienceFilter, categoryFilter]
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

  const handleToggleExpandAll = () => {
    const next = !expandAllMode;
    setExpandAllMode(next);
    setExpandedIds({});
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  };

  if (!adminAccess || !canViewGuide) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
        <View style={styles.deniedBox}>
          <TabIcon name="shield" size={44} color="#EF4444" />
          <Text style={styles.deniedTitle}>ไม่สามารถเข้าถึงคู่มือกฎปฏิบัติงานได้</Text>
          <Text style={styles.deniedSub}>
            หน้านี้สำหรับผู้ดูแลระบบและผู้ถือหุ้นที่มีสถานะเปิดใช้งานเท่านั้น
          </Text>
          <TouchableOpacity
            style={styles.deniedBtn}
            onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          >
            <Text style={styles.deniedBtnText}>กลับหน้าหลักของคุณ →</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.deniedLogoutBtn}
            onPress={async () => {
              await signOut();
              router.replace('/admin/login' as any);
            }}
          >
            <Text style={styles.deniedLogoutText}>ออกจากระบบ</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={handleBack}
          style={styles.backBtn}
          accessibilityLabel="ย้อนกลับ"
          activeOpacity={0.8}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <DumriHeaderLogo
          pageTitle="คู่มือกฎ & เกณฑ์การเคลม"
          pageSubtitle="ตรวจสอบกฎข้อผิดพลาดและการเยียวยา แยกตาม ร้านค้า • ไรเดอร์ • ลูกค้า"
          style={{ flex: 1 }}
        />
        <TouchableOpacity
          onPress={async () => {
            await signOut();
            router.replace('/admin/login' as any);
          }}
          style={styles.headerLogoutBtn}
          accessibilityLabel="ออกจากระบบ"
          activeOpacity={0.8}
        >
          <Text style={styles.headerLogoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: safeBottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Read-only Reference Notice */}
        <View style={styles.noticeCard}>
          <TabIcon name="shield" size={18} color="#3730A3" />
          <Text style={styles.noticeText}>
            ฐานข้อมูลอ้างอิงกลางสำหรับทีมแอดมิน (โหมดอ่านอย่างเดียว) ใช้เช็กหลักฐาน ผู้รับผิดชอบ และเกณฑ์เยียวยาให้ตรงตามกฎ DUMRI ก่อนตัดสินเคสร้องเรียนทุกครั้ง
          </Text>
        </View>

        {/* Pinned Cash-Job Financial Governance Summary Card */}
        <View style={styles.cashPolicyBanner}>
          <Text style={styles.cashPolicyTitle}>
            💰 กฎการเงินรับงานเงินสด & กระเป๋าเติมเงินไรเดอร์ (Prepaid 100%)
          </Text>
          <View style={styles.cashPolicyList}>
            <Text style={styles.cashPolicyBullet}>
              • ไม่มีเครดิตฉุกเฉินหรือวงเงินติดลบ (หนี้สูญ 0%) • งานพร้อมเพย์ QR ใช้ยอดเติมเงิน ฿0 รับงานได้ทันที
            </Text>
            <Text style={styles.cashPolicyBullet}>
              • Food/Express เงินสด ≤฿500 (ลูกค้าใหม่จ่ายเงินสดได้ ยกเว้นเบอร์ปลดแบนแบบบังคับ QR) • Ride ไม่จำกัดเพดานเงินสด
            </Text>
            <Text style={styles.cashPolicyBullet}>
              • ไรเดอร์เติมเงินล่วงหน้าได้ 2 วิธี: พร้อมเพย์ QR (฿20–฿50,000 ตรวจสลิปออโต้ 1–3 วิ) หรือโยกค่ารอบวันนี้ฟรี ฿0
            </Text>
            <Text style={styles.cashPolicyBullet}>
              • ระบบกันคิวงานเงินสดที่ถือค้างอัตโนมัติ (หักจากยอดเติมคงเหลือ) • ร้านค้ารับเงินสุทธิรอบ T+1 ไม่ต้องจับเงินสดหน้าร้าน
            </Text>
          </View>
          <TouchableOpacity
            style={styles.cashPolicyActionBtn}
            onPress={() => {
              setAudienceFilter('admin');
              setCategoryFilter('all');
              setQuery('');
              setExpandedIds({ 'A-01': true, 'A-02': true });
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.cashPolicyActionText}>
              ดูเกณฑ์แอดมินเต็ม (A-01 / A-02) →
            </Text>
          </TouchableOpacity>
        </View>

        {/* Search Input */}
        <View style={styles.searchBox}>
          <TabIcon name="search" size={17} color="#64748B" />
          <TextInput
            style={styles.searchInput}
            placeholder="ค้นหากฎหรือปัญหา เช่น ลูกค้าไม่รับของ, ปลดแบน, ทำผิดออเดอร์, ส่งพัสดุ..."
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

        {/* Audience & Category Dropdowns + Expand All Toggle (Rule #53 compliant for 5+ options) */}
        <View style={styles.controlsRow}>
          <View style={{ flex: 1 }}>
            <CompactSelectDropdown<AudienceFilter>
              options={audienceOptions}
              value={audienceFilter}
              onSelect={(val) => {
                setAudienceFilter(val);
                setCategoryFilter('all');
                setExpandedIds({});
              }}
              title="เลือกกลุ่มเป้าหมาย"
              placeholder="กลุ่มเป้าหมาย"
            />
          </View>
          <View style={{ flex: 1 }}>
            <CompactSelectDropdown<string>
              options={categoryOptions}
              value={categoryFilter}
              onSelect={(val) => {
                setCategoryFilter(val);
                setExpandedIds({});
              }}
              title="เลือกหมวดหมู่กฎ & ปัญหา"
              placeholder="ทุกหมวดหมู่"
            />
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={styles.resultMeta}>
            แสดง {results.length} ข้อ
            {query.trim().length > 0 ? ` จากคำค้น "${query.trim()}"` : ''}
          </Text>
          <TouchableOpacity
            style={styles.expandAllBtn}
            onPress={handleToggleExpandAll}
            activeOpacity={0.8}
          >
            <Text style={styles.expandAllText}>
              {expandAllMode ? 'ย่อทั้งหมด' : 'ขยายทั้งหมด'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Rule Cards */}
        {results.length === 0 ? (
          <View style={styles.emptyCard}>
            <TabIcon name="helpCenter" size={38} color="#94A3B8" />
            <Text style={styles.emptyTitle}>ไม่พบกฎที่ตรงกับคำค้น</Text>
            <Text style={styles.emptySub}>
              ลองเลือกแท็บ "ทั้งหมด" หรือใช้คำสั้นลง เช่น "ไม่รับของ", "ทำผิด", "อาหารหก", "ปลดแบน", "ซักอบผ้า"
            </Text>
          </View>
        ) : (
          results.map(({ rule, matchType }) => {
            const meta = AUDIENCE_META[rule.audience];
            const open = isExpanded(rule.id);
            return (
              <View key={rule.id} style={[styles.card, open && styles.cardOpen]}>
                <TouchableOpacity
                  style={styles.cardHeader}
                  onPress={() => toggleRule(rule.id)}
                  activeOpacity={0.8}
                >
                  <View style={styles.badgeRow}>
                    <View
                      style={[
                        styles.audPill,
                        { backgroundColor: meta.bg, borderColor: meta.border },
                      ]}
                    >
                      <Text style={[styles.audPillText, { color: meta.text }]}>
                        {meta.label}
                      </Text>
                    </View>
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
                      <Text style={styles.compLabel}>3. การเยียวยา / เกณฑ์เคลม</Text>
                      <Text style={styles.boxText}>{rule.compensation}</Text>
                    </View>

                    <View style={styles.block}>
                      <Text style={styles.blockTitle}>4. หลักฐานที่ต้องตรวจสอบ</Text>
                      {rule.evidenceRequired.map((ev, idx) => (
                        <Text key={idx} style={styles.bodyLine}>
                          ✓ {ev}
                        </Text>
                      ))}
                    </View>

                    <View style={styles.adminNoteBox}>
                      <Text style={styles.adminNoteLabel}>
                        เกณฑ์ตัดสินสำหรับแอดมิน (Admin Check)
                      </Text>
                      <Text style={styles.adminNoteText}>{rule.adminNote}</Text>
                    </View>
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>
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
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: { color: '#0F172A', fontSize: 18, ...makeFontStyle('900') },
  scrollContent: {
    padding: 16,
    gap: 12,
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 12,
    padding: 12,
  },
  noticeText: { flex: 1, color: '#1E1B4B', fontSize: 12, lineHeight: 18 },
  cashPolicyBanner: {
    backgroundColor: '#0F172A',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  cashPolicyTitle: {
    color: '#FACC15',
    fontSize: 13.5,
    ...makeFontStyle('900'),
  },
  cashPolicyList: {
    gap: 4,
  },
  cashPolicyBullet: {
    color: '#E2E8F0',
    fontSize: 12,
    lineHeight: 18,
  },
  cashPolicyActionBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#FACC15',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
    marginTop: 2,
  },
  cashPolicyActionText: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('900'),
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
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  pillText: { color: '#334155', fontSize: 12, ...makeFontStyle('700') },
  pillTextActive: { color: '#000000', ...makeFontStyle('900') },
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
  audPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  audPillText: { fontSize: 11, ...makeFontStyle('800') },
  codePill: {
    backgroundColor: '#0F172A',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  codePillText: { color: '#FACC15', fontSize: 11, ...makeFontStyle('800', 'inter') },
  catPill: {
    backgroundColor: '#E2E8F0',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  catPillText: { color: '#334155', fontSize: 11, ...makeFontStyle('700') },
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
  adminNoteBox: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#818CF8',
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  adminNoteLabel: { color: '#3730A3', fontSize: 12, ...makeFontStyle('900') },
  adminNoteText: { color: '#1E1B4B', fontSize: 12.5, lineHeight: 18 },
  deniedBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 12 },
  deniedTitle: { color: '#0F172A', fontSize: 18, ...makeFontStyle('900'), textAlign: 'center' },
  deniedSub: { color: '#475569', fontSize: 13, textAlign: 'center', lineHeight: 20 },
  deniedBtn: {
    marginTop: 8,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  deniedBtnText: { color: '#000000', fontSize: 14, ...makeFontStyle('900') },
  deniedLogoutBtn: {
    marginTop: 4,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  deniedLogoutText: { color: '#B91C1C', fontSize: 13.5, ...makeFontStyle('800') },
  headerLogoutBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  headerLogoutText: { color: '#B91C1C', fontSize: 11.5, ...makeFontStyle('800') },
});
