import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  getHelpGuideCategories,
  searchHelpGuide,
  type HelpGuideSearchResult,
} from '../constants/partnerHelpGuide';
import { CompactSelectDropdown, type SelectOption } from './CompactSelectDropdown';
import { TabIcon } from './TabIcon';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';
import { makeFontStyle } from '../theme/typography';

export interface PartnerHelpGuideModalProps {
  visible: boolean;
  onClose: () => void;
  audience: 'merchant' | 'rider';
  initialQuery?: string;
  onContactSupport?: () => void;
}

const QUICK_CHIPS: Record<'merchant' | 'rider', string[]> = {
  merchant: ['ลูกค้าไม่รับของ', 'ทำผิดออเดอร์', 'ของหมด', 'ถอนเงิน T+1'],
  rider: ['เติมเงิน & เงินสด', 'ติดต่อลูกค้าไม่ได้', 'วางของหน้าบ้าน', 'อาหารหก'],
};

export function PartnerHelpGuideModal({
  visible,
  onClose,
  audience,
  initialQuery = '',
  onContactSupport,
}: PartnerHelpGuideModalProps) {
  const { height: winHeight } = useWindowDimensions();
  const sheetBottomPad = useSafeSheetPadding(16);
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<string>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (visible) {
      setQuery(initialQuery || '');
      setCategory('all');
      setExpandedIds({});
    }
  }, [visible, initialQuery, audience]);

  const categoryOptions: SelectOption<string>[] = useMemo(() => {
    const cats = getHelpGuideCategories(audience);
    return [
      { label: 'ทุกหมวดหมู่', value: 'all', sublabel: 'แสดงกฎทั้งหมด' },
      ...cats.map((c) => ({ label: c, value: c })),
    ];
  }, [audience]);

  const results: HelpGuideSearchResult[] = useMemo(
    () => searchHelpGuide(query, audience, category),
    [query, audience, category]
  );

  // Auto-expand the #1 result when user types a search query so answer shows immediately
  const effectiveExpandedId = useMemo(() => {
    if (query.trim().length > 0 && results.length > 0) {
      return results[0].rule.id;
    }
    return null;
  }, [query, results]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({
      ...prev,
      [id]: prev[id] !== undefined ? !prev[id] : id !== effectiveExpandedId,
    }));
  };

  const isExpanded = (id: string) => {
    if (expandedIds[id] !== undefined) return expandedIds[id];
    return id === effectiveExpandedId;
  };

  const isMerchant = audience === 'merchant';
  const titleText = isMerchant
    ? 'คู่มือแก้ปัญหา & กฎการเคลมร้านค้า'
    : 'คู่มือแก้ปัญหา & กฎการเคลมไรเดอร์';
  const subtitleText = isMerchant
    ? 'พิมพ์ปัญหาที่พบ ระบบจะช่วยแนะนำแนวทางแก้ไขและผู้รับผิดชอบทันที'
    : 'พิมพ์ปัญหาหน้างาน เช่น ลูกค้าไม่รับของ ระบบจะแนะนำขั้นตอนตามกฎทันที';

  const sheetMaxHeight = Math.max(460, Math.round(winHeight * 0.9));

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { maxHeight: sheetMaxHeight, paddingBottom: sheetBottomPad }]}>
          {/* Header */}
          <View style={styles.header}>
            <View style={[styles.headerIconBox, isMerchant ? styles.iconBoxAmber : styles.iconBoxSky]}>
              <TabIcon name="book" size={20} color={isMerchant ? '#B45309' : '#0369A1'} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>{titleText}</Text>
              <Text style={styles.headerSub}>{subtitleText}</Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityLabel="ปิดคู่มือ"
              activeOpacity={0.8}
            >
              <TabIcon name="close" size={18} color="#334155" />
            </TouchableOpacity>
          </View>

          {/* Search Bar */}
          <View style={styles.searchWrap}>
            <TabIcon name="search" size={16} color="#64748B" />
            <TextInput
              style={styles.searchInput}
              placeholder="พิมพ์ปัญหา เช่น ลูกค้าไม่รับของ, ติดต่อไม่ได้, ทำผิดออเดอร์..."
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

          {/* Quick Chips (max 4 pills) */}
          <View style={styles.chipsRow}>
            {QUICK_CHIPS[audience].map((chip) => {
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

          {/* Category Dropdown (Rule #53 compliant) */}
          <View style={styles.filterBar}>
            <View style={{ flex: 1 }}>
              <CompactSelectDropdown<string>
                inlineMode
                options={categoryOptions}
                value={category}
                onSelect={(val) => {
                  setCategory(val);
                  setExpandedIds({});
                }}
                title="เลือกหมวดหมู่ปัญหา"
                placeholder="ทุกหมวดหมู่"
              />
            </View>
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>พบ {results.length} ข้อ</Text>
            </View>
          </View>

          {/* Rule List */}
          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {results.length === 0 ? (
              <View style={styles.emptyBox}>
                <TabIcon name="helpCenter" size={34} color="#94A3B8" />
                <Text style={styles.emptyTitle}>ไม่พบคำแนะนำที่ตรงกับคำค้น</Text>
                <Text style={styles.emptySub}>
                  ลองใช้คำสั้นลง เช่น "ไม่รับของ", "ทำผิด", "อาหารหก", "ถอนเงิน" หรือกดติดต่อแอดมินด้านล่าง
                </Text>
              </View>
            ) : (
              results.map(({ rule, matchType }) => {
                const open = isExpanded(rule.id);
                return (
                  <View key={rule.id} style={[styles.ruleCard, open && styles.ruleCardOpen]}>
                    <TouchableOpacity
                      style={styles.ruleCardHeader}
                      onPress={() => toggleExpand(rule.id)}
                      activeOpacity={0.8}
                    >
                      <View style={styles.badgesRow}>
                        <View style={styles.codeBadge}>
                          <Text style={styles.codeBadgeText}>{rule.id}</Text>
                        </View>
                        <View style={styles.catBadge}>
                          <Text style={styles.catBadgeText}>{rule.category}</Text>
                        </View>
                        {query.trim().length > 0 && (
                          <View
                            style={[
                              styles.matchBadge,
                              matchType === 'exact' ? styles.matchExact : styles.matchSimilar,
                            ]}
                          >
                            <Text
                              style={[
                                styles.matchBadgeText,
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
                        <Text style={styles.ruleTitle}>{rule.title}</Text>
                        <Text style={styles.chevron}>{open ? '▲' : '▼'}</Text>
                      </View>
                      <Text style={styles.ruleSummary} numberOfLines={open ? undefined : 2}>
                        {rule.summary}
                      </Text>
                    </TouchableOpacity>

                    {open && (
                      <View style={styles.ruleBody}>
                        <View style={styles.sectionBlock}>
                          <Text style={styles.sectionHeading}>1. ขั้นตอนปฏิบัติ</Text>
                          {rule.steps.map((step, idx) => (
                            <Text key={idx} style={styles.bulletLine}>
                              • {idx + 1}) {step}
                            </Text>
                          ))}
                        </View>

                        <View style={styles.infoBoxAmber}>
                          <Text style={styles.infoLabelAmber}>2. ผู้รับผิดชอบ</Text>
                          <Text style={styles.infoText}>{rule.responsibility}</Text>
                        </View>

                        <View style={styles.infoBoxGreen}>
                          <Text style={styles.infoLabelGreen}>3. การเยียวยา / กฎการเคลม</Text>
                          <Text style={styles.infoText}>{rule.compensation}</Text>
                        </View>

                        <View style={styles.sectionBlock}>
                          <Text style={styles.sectionHeading}>4. หลักฐานที่ต้องใช้</Text>
                          {rule.evidenceRequired.map((ev, idx) => (
                            <Text key={idx} style={styles.bulletLine}>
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
          </ScrollView>

          {/* Optional Support CTA */}
          {onContactSupport ? (
            <TouchableOpacity
              style={styles.supportBtn}
              onPress={onContactSupport}
              activeOpacity={0.85}
            >
              <Text style={styles.supportBtnText}>ติดต่อแอดมินแจ้งปัญหาทันที →</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.doneBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={styles.doneBtnText}>เข้าใจแล้ว / ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxAmber: { backgroundColor: '#FEF3C7' },
  iconBoxSky: { backgroundColor: '#E0F2FE' },
  headerTitle: { color: '#0F172A', fontSize: 16, ...makeFontStyle('900') },
  headerSub: { color: '#475569', fontSize: 11.5, marginTop: 1 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchInput: {
    flex: 1,
    color: '#0F172A',
    fontSize: 13.5,
    paddingVertical: 2,
  },
  clearBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  clearBtnText: { color: '#64748B', fontSize: 14, ...makeFontStyle('800') },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  chipText: { color: '#334155', fontSize: 11.5, ...makeFontStyle('700') },
  chipTextActive: { color: '#000000', ...makeFontStyle('800') },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  countBadge: {
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  countBadgeText: { color: '#334155', fontSize: 12, ...makeFontStyle('800') },
  listScroll: { flexGrow: 0, flexShrink: 1 },
  listContent: { gap: 10, paddingBottom: 10 },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    paddingHorizontal: 20,
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { color: '#0F172A', fontSize: 14, ...makeFontStyle('800') },
  emptySub: { color: '#64748B', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  ruleCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    overflow: 'hidden',
  },
  ruleCardOpen: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FACC15',
  },
  ruleCardHeader: {
    padding: 12,
    gap: 6,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  codeBadge: {
    backgroundColor: '#0F172A',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  codeBadgeText: { color: '#FACC15', fontSize: 11, ...makeFontStyle('800', 'inter') },
  catBadge: {
    backgroundColor: '#E2E8F0',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  catBadgeText: { color: '#334155', fontSize: 11, ...makeFontStyle('700') },
  matchBadge: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderWidth: 1,
  },
  matchExact: { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' },
  matchSimilar: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
  matchBadgeText: { fontSize: 10.5, ...makeFontStyle('800') },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  ruleTitle: { flex: 1, color: '#0F172A', fontSize: 13.5, ...makeFontStyle('800'), lineHeight: 19 },
  chevron: { color: '#64748B', fontSize: 11, marginTop: 3 },
  ruleSummary: { color: '#475569', fontSize: 12, lineHeight: 17 },
  ruleBody: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 8,
  },
  sectionBlock: { gap: 4 },
  sectionHeading: { color: '#0F172A', fontSize: 12, ...makeFontStyle('800') },
  bulletLine: { color: '#334155', fontSize: 12, lineHeight: 18 },
  infoBoxAmber: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 9,
    gap: 2,
  },
  infoLabelAmber: { color: '#B45309', fontSize: 11.5, ...makeFontStyle('800') },
  infoBoxGreen: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 10,
    padding: 9,
    gap: 2,
  },
  infoLabelGreen: { color: '#15803D', fontSize: 11.5, ...makeFontStyle('800') },
  infoText: { color: '#1E293B', fontSize: 12, lineHeight: 17 },
  supportBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  supportBtnText: { color: '#000000', fontSize: 13.5, ...makeFontStyle('900') },
  doneBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  doneBtnText: { color: '#0F172A', fontSize: 13.5, ...makeFontStyle('800') },
});

export default PartnerHelpGuideModal;
