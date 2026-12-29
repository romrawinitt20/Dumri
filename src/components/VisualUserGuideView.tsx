import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  getVisualGuideCategoriesByApp,
  getVisualGuideTopicById,
  getVisualGuideTopicsByApp,
  searchVisualGuideTopics,
  type VisualGuideAppId,
  type VisualGuideTopic,
} from '../constants/appVisualUserGuide';
import { useLanguage } from '../context/LanguageContext';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';
import { makeFontStyle } from '../theme/typography';
import { CompactSelectDropdown, type SelectOption } from './CompactSelectDropdown';
import { TabIcon } from './TabIcon';
import { VisualGuideIllustrationSvg } from './VisualGuideIllustrationSvg';

export interface VisualUserGuideViewProps {
  app: VisualGuideAppId;
  initialTopic?: string;
  inlineReturn?: boolean;
  embedded?: boolean;
  onBack?: () => void;
}

export function VisualUserGuideView({
  app,
  initialTopic,
  inlineReturn = false,
  embedded = false,
  onBack,
}: VisualUserGuideViewProps) {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const safeBottom = useSafeSheetPadding(24);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const useEn = app === 'customer' && language === 'en';
  const langKey: 'th' | 'en' = useEn ? 'en' : 'th';

  const allTopics = useMemo(() => getVisualGuideTopicsByApp(app), [app]);
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string>('all');
  const [expandedHub, setExpandedHub] = useState<boolean>(!inlineReturn);

  const initialResolvedTopic = useMemo<VisualGuideTopic | undefined>(() => {
    const matched = getVisualGuideTopicById(initialTopic);
    if (matched && matched.app === app) return matched;
    return allTopics[0];
  }, [app, initialTopic, allTopics]);

  const [selectedTopicId, setSelectedTopicId] = useState<string>(
    initialResolvedTopic?.id || allTopics[0]?.id || ''
  );
  const [activeStep, setActiveStep] = useState<1 | 2 | 3 | 4>(1);

  useEffect(() => {
    const matched = getVisualGuideTopicById(initialTopic);
    if (matched && matched.app === app) {
      setSelectedTopicId(matched.id);
      setActiveStep(1);
    }
    setExpandedHub(!inlineReturn);
  }, [app, initialTopic, inlineReturn]);

  const categoryOptions: SelectOption<string>[] = useMemo(
    () => getVisualGuideCategoriesByApp(app, langKey),
    [app, langKey]
  );

  const filteredTopics = useMemo(
    () => searchVisualGuideTopics(app, query, categoryId),
    [app, query, categoryId]
  );

  useEffect(() => {
    if (filteredTopics.length === 0) return;
    const stillVisible = filteredTopics.some((t) => t.id === selectedTopicId);
    if (!stillVisible) {
      setSelectedTopicId(filteredTopics[0].id);
      setActiveStep(1);
    }
  }, [filteredTopics, selectedTopicId]);

  const topicOptions: SelectOption<string>[] = useMemo(
    () =>
      filteredTopics.map((t) => ({
        value: t.id,
        label: `${t.order}. ${useEn ? t.screenNameEn : t.screenNameTh}`,
        sublabel: useEn ? t.categoryLabelEn : t.categoryLabelTh,
      })),
    [filteredTopics, useEn]
  );

  const selectedTopic: VisualGuideTopic | undefined = useMemo(() => {
    if (!expandedHub && initialResolvedTopic) {
      return initialResolvedTopic;
    }
    return (
      filteredTopics.find((t) => t.id === selectedTopicId) ||
      filteredTopics[0] ||
      initialResolvedTopic ||
      allTopics[0]
    );
  }, [expandedHub, initialResolvedTopic, filteredTopics, selectedTopicId, allTopics]);

  const currentIdx = useMemo(
    () => filteredTopics.findIndex((t) => t.id === selectedTopic?.id),
    [filteredTopics, selectedTopic?.id]
  );

  const handleSelectTopic = (id: string) => {
    setSelectedTopicId(id);
    setActiveStep(1);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleStepNav = (delta: -1 | 1) => {
    if (filteredTopics.length <= 1 || currentIdx < 0) return;
    const nextIdx = (currentIdx + delta + filteredTopics.length) % filteredTopics.length;
    handleSelectTopic(filteredTopics[nextIdx].id);
  };

  const handleReturn = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (app === 'merchant') router.replace('/(merchant)' as any);
    else if (app === 'rider') router.replace('/(rider)' as any);
    else router.replace('/(customer)' as any);
  };

  const appSubtitle =
    app === 'customer'
      ? useEn
        ? 'Illustrated guide for every customer screen including Phase-2 modules'
        : 'คู่มือภาพประกอบทีละหน้า ครบ 12 หน้า (รวมเรียกรถส่งคน • SOS • บริการชุมชน)'
      : app === 'rider'
      ? 'คู่มือภาพประกอบไรเดอร์ 9 หน้า • ส่งอาหาร · ส่งคน · กู้ชีพ SOS · กฎข้อ 26'
      : 'คู่มือภาพประกอบร้านค้า 7 หน้า • รับออเดอร์ • สต็อก • ซัก-อบผ้า • พนักงาน PIN';

  const isInlineFocused = inlineReturn && !expandedHub;

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={[
        styles.content,
        embedded && styles.embeddedContent,
        { paddingBottom: safeBottom + 32 },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {/* Inline Focused Return Banner */}
      {isInlineFocused ? (
        <View style={styles.inlineFocusBanner}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={styles.inlineFocusTitle}>
              {useEn
                ? '📌 Guide for the screen you are currently on'
                : '📌 คู่มือหน้าจอที่คุณกำลังใช้งานอยู่'}
            </Text>
            <Text style={styles.inlineFocusSub}>
              {useEn
                ? 'Tap Back anytime to continue — your cart, inputs, and pins remain intact.'
                : 'กดย้อนกลับเพื่อทำรายการต่อได้ทันที ข้อมูลเดิมที่กรอกไว้ไม่หายครับ'}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.expandAllBtn}
            onPress={() => setExpandedHub(true)}
            activeOpacity={0.85}
          >
            <Text style={styles.expandAllBtnText}>
              {useEn
                ? `All (${allTopics.length})`
                : `ดูคู่มือทุกหน้า (${allTopics.length} หน้า)`}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.hubHeroCard}>
          <Text style={styles.hubHeroTitle}>
            {useEn ? '📖 Visual User Manual' : '📖 ศูนย์คู่มือภาพประกอบ'}
          </Text>
          <Text style={styles.hubHeroSub}>{appSubtitle}</Text>

          {/* Search Box */}
          <View style={styles.searchBox}>
            <TabIcon name="search" size={16} color="#64748B" />
            <TextInput
              style={styles.searchInput}
              placeholder={
                useEn
                  ? 'Search screen, QR, bundle, coin, laundry...'
                  : 'ค้นหาหน้าจอ เช่น สั่งล่วงหน้า, พ่วง 5 ร้าน, QR, สต็อก, กฎข้อ 26...'
              }
              placeholderTextColor="#94A3B8"
              value={query}
              onChangeText={setQuery}
              returnKeyType="search"
            />
            {query.length > 0 && (
              <TouchableOpacity
                onPress={() => setQuery('')}
                style={styles.clearBtn}
                accessibilityLabel={useEn ? 'Clear search' : 'ล้างคำค้นหา'}
              >
                <Text style={styles.clearBtnText}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Rule #53 Compliant Vertical Dropdowns (Category + Topic Selector) */}
          <View style={styles.dropdownStack}>
            <CompactSelectDropdown<string>
              label={useEn ? 'Filter by Category' : 'หมวดหมู่คู่มือ'}
              title={useEn ? 'Choose Guide Category' : 'เลือกหมวดหมู่คู่มือ'}
              placeholder={useEn ? 'All categories' : 'ทุกหมวดหมู่'}
              options={categoryOptions}
              value={categoryId}
              onSelect={(val) => setCategoryId(val)}
            />

            {filteredTopics.length > 0 && (
              <CompactSelectDropdown<string>
                label={
                  useEn
                    ? `Select Screen (${filteredTopics.length})`
                    : `เลือกหน้าจอที่ต้องการดูภาพคู่มือ (${filteredTopics.length} หน้า)`
                }
                title={useEn ? 'Choose Screen Guide' : 'เลือกหน้าจอคู่มือ'}
                placeholder={useEn ? 'Pick a screen...' : 'เลือกหน้าจอ...'}
                options={topicOptions}
                value={selectedTopic?.id || ''}
                onSelect={(val) => handleSelectTopic(val)}
              />
            )}
          </View>
        </View>
      )}

      {/* Empty Search Result */}
      {!isInlineFocused && filteredTopics.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={{ fontSize: 34 }}>🔍</Text>
          <Text style={styles.emptyTitle}>
            {useEn ? 'No matching screens found' : 'ไม่พบคู่มือที่ตรงกับคำค้น'}
          </Text>
          <Text style={styles.emptySub}>
            {useEn
              ? 'Try shorter keywords or switch the category back to All.'
              : 'ลองใช้คำสั้นลง หรือเปลี่ยนหมวดหมู่กลับเป็น "ทั้งหมด"'}
          </Text>
          <TouchableOpacity
            style={styles.resetFilterBtn}
            onPress={() => {
              setQuery('');
              setCategoryId('all');
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.resetFilterBtnText}>
              {useEn ? 'Reset Filters' : 'แสดงคู่มือทุกหน้า'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : selectedTopic ? (
        <>
          {/* Main Illustrated Topic Card */}
          <View style={styles.topicCard}>
            <View style={styles.metaBadgeRow}>
              <View style={styles.pageBadge}>
                <Text style={styles.pageBadgeText}>
                  {useEn
                    ? `Screen ${selectedTopic.order} / ${allTopics.length}`
                    : `หน้าที่ ${selectedTopic.order} จาก ${allTopics.length}`}
                </Text>
              </View>
              <View style={styles.catBadge}>
                <Text style={styles.catBadgeText} numberOfLines={1}>
                  {useEn ? selectedTopic.categoryLabelEn : selectedTopic.categoryLabelTh}
                </Text>
              </View>
              {(useEn ? selectedTopic.phaseBadgeEn : selectedTopic.phaseBadgeTh) ? (
                <View style={styles.phaseBadge}>
                  <Text style={styles.phaseBadgeText} numberOfLines={1}>
                    ⏳ {useEn ? selectedTopic.phaseBadgeEn : selectedTopic.phaseBadgeTh}
                  </Text>
                </View>
              ) : null}
            </View>

            <Text style={styles.topicTitle}>
              {useEn ? selectedTopic.screenNameEn : selectedTopic.screenNameTh}
            </Text>
            <Text style={styles.topicSummary}>
              {useEn ? selectedTopic.summaryEn : selectedTopic.summaryTh}
            </Text>

            {/* Vector SVG Phone Screen Mockup with Interactive Numbered Pins */}
            <View style={{ marginTop: 12 }}>
              <VisualGuideIllustrationSvg
                kind={selectedTopic.id}
                activeStep={activeStep}
                onSelectStep={setActiveStep}
                lang={langKey}
              />
            </View>

            {/* 4 Interactive Step Explanation Cards */}
            <View style={styles.calloutsSection}>
              <Text style={styles.sectionHeading}>
                {useEn
                  ? 'Step-by-step points (tap to highlight on screen)'
                  : 'คำอธิบายแต่ละจุดบนหน้าจอ (แตะเพื่อชี้จุดบนภาพ)'}
              </Text>
              {selectedTopic.callouts.map((c) => {
                const isActive = activeStep === c.step;
                return (
                  <TouchableOpacity
                    key={c.step}
                    style={[styles.calloutCard, isActive && styles.calloutCardActive]}
                    onPress={() => setActiveStep(c.step)}
                    activeOpacity={0.85}
                  >
                    <View style={[styles.calloutBadgeCircle, isActive && styles.calloutBadgeCircleActive]}>
                      <Text style={[styles.calloutBadgeText, isActive && styles.calloutBadgeTextActive]}>
                        {c.step}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.calloutTitle, isActive && styles.calloutTitleActive]}>
                        {useEn ? c.titleEn : c.titleTh}
                      </Text>
                      <Text style={styles.calloutDetail}>
                        {useEn ? c.detailEn : c.detailTh}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Pro-Tips & Rules Box */}
            <View style={styles.tipsCard}>
              <Text style={styles.tipsTitle}>
                {useEn ? '💡 Helpful Tips & Key Rules' : '💡 เคล็ดลับสำคัญ & กฎที่ควรรู้'}
              </Text>
              {(useEn ? selectedTopic.proTipsEn : selectedTopic.proTipsTh).map((tip, i) => (
                <Text key={i} style={styles.tipLine}>
                  • {tip}
                </Text>
              ))}
            </View>

            {/* Actions: Inline Return vs Hub Prev/Next + Deep Link */}
            {isInlineFocused ? (
              <TouchableOpacity
                style={styles.primaryReturnBtn}
                onPress={handleReturn}
                activeOpacity={0.85}
              >
                <Text style={styles.primaryReturnBtnText}>
                  {useEn ? '← Return to Continue' : '← กลับไปทำรายการต่อ (ข้อมูลเดิมยังอยู่ครบ)'}
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={{ gap: 10, marginTop: 6 }}>
                {filteredTopics.length > 1 && (
                  <View style={styles.prevNextRow}>
                    <TouchableOpacity
                      style={styles.prevNextBtn}
                      onPress={() => handleStepNav(-1)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.prevNextText}>
                        {useEn ? '← Previous' : '← หน้าก่อนหน้า'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.prevNextBtn}
                      onPress={() => handleStepNav(1)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.prevNextText}>
                        {useEn ? 'Next Screen →' : 'หน้าถัดไป →'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {selectedTopic.deepLinkRoute && (
                  <TouchableOpacity
                    style={styles.deepLinkBtn}
                    onPress={() => {
                      if (selectedTopic.deepLinkRoute) {
                        router.push(selectedTopic.deepLinkRoute as any);
                      }
                    }}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.deepLinkBtnText}>
                      {useEn
                        ? `${selectedTopic.deepLinkLabelEn || 'Open This Screen'} →`
                        : `${selectedTopic.deepLinkLabelTh || 'ลองเปิดหน้านี้ทันที'} →`}
                    </Text>
                  </TouchableOpacity>
                )}

                {inlineReturn && (
                  <TouchableOpacity
                    style={styles.secondaryReturnBtn}
                    onPress={handleReturn}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.secondaryReturnBtnText}>
                      {tr('← กลับไปหน้าที่ทำค้างอยู่', '← Back to Previous Screen')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>

          {/* Vertical Quick-Jump Directory when browsing Hub */}
          {!isInlineFocused && filteredTopics.length >= 2 && (
            <View style={styles.directoryCard}>
              <Text style={styles.directoryTitle}>
                {useEn
                  ? `All Screens in This View (${filteredTopics.length})`
                  : `รายการคู่มือทั้งหมดในหมวดนี้ (${filteredTopics.length} หน้า)`}
              </Text>
              {filteredTopics.map((item) => {
                const selected = item.id === selectedTopic.id;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.directoryRow, selected && styles.directoryRowActive]}
                    onPress={() => handleSelectTopic(item.id)}
                    activeOpacity={0.82}
                  >
                    <View style={[styles.directoryNum, selected && styles.directoryNumActive]}>
                      <Text style={[styles.directoryNumText, selected && styles.directoryNumTextActive]}>
                        {item.order}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.directoryRowTitle, selected && styles.directoryRowTitleActive]} numberOfLines={1}>
                        {useEn ? item.screenNameEn : item.screenNameTh}
                      </Text>
                      <Text style={styles.directoryRowSub} numberOfLines={1}>
                        {useEn ? item.categoryLabelEn : item.categoryLabelTh}
                      </Text>
                      {(useEn ? item.phaseBadgeEn : item.phaseBadgeTh) ? (
                        <View style={styles.directoryPhaseTag}>
                          <Text style={styles.directoryPhaseTagText} numberOfLines={1}>
                            {useEn ? item.phaseBadgeEn : item.phaseBadgeTh}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.directoryChevron}>{selected ? '●' : '›'}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  content: {
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 12,
  },
  embeddedContent: {
    paddingTop: 10,
  },
  inlineFocusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FEF9C3',
    borderWidth: 1.2,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 12,
  },
  inlineFocusTitle: {
    fontSize: 13,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  inlineFocusSub: {
    fontSize: 11.5,
    color: '#713F12',
    lineHeight: 16,
    ...makeFontStyle('500'),
  },
  expandAllBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    flexShrink: 0,
  },
  expandAllBtnText: {
    fontSize: 11.5,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  hubHeroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 10,
  },
  hubHeroTitle: {
    fontSize: 16,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  hubHeroSub: {
    fontSize: 12.5,
    color: '#475569',
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    paddingHorizontal: 10,
    height: 42,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F172A',
    paddingVertical: 0,
    ...makeFontStyle('500'),
  },
  clearBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBtnText: {
    fontSize: 11,
    color: '#334155',
    ...makeFontStyle('800'),
  },
  dropdownStack: {
    gap: 8,
  },
  topicCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 8,
  },
  metaBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  pageBadge: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pageBadgeText: {
    fontSize: 11,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  catBadge: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    maxWidth: '72%',
  },
  catBadgeText: {
    fontSize: 11,
    color: '#0369A1',
    ...makeFontStyle('700'),
  },
  phaseBadge: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  phaseBadgeText: {
    fontSize: 10.5,
    color: '#92400E',
    ...makeFontStyle('800'),
  },
  directoryPhaseTag: {
    alignSelf: 'flex-start',
    marginTop: 4,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  directoryPhaseTagText: {
    fontSize: 10,
    color: '#92400E',
    ...makeFontStyle('700'),
  },
  topicTitle: {
    fontSize: 17,
    color: '#0F172A',
    lineHeight: 24,
    ...makeFontStyle('900'),
  },
  topicSummary: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 19,
    ...makeFontStyle('500'),
  },
  calloutsSection: {
    marginTop: 8,
    gap: 8,
  },
  sectionHeading: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  calloutCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 11,
  },
  calloutCardActive: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FACC15',
    borderWidth: 1.5,
  },
  calloutBadgeCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#FACC15',
    borderWidth: 1.2,
    borderColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  calloutBadgeCircleActive: {
    backgroundColor: '#0F172A',
    borderColor: '#FACC15',
  },
  calloutBadgeText: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  calloutBadgeTextActive: {
    color: '#FACC15',
  },
  calloutTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    lineHeight: 19,
    ...makeFontStyle('800'),
  },
  calloutTitleActive: {
    color: '#854D0E',
  },
  calloutDetail: {
    fontSize: 12.5,
    color: '#334155',
    lineHeight: 18,
    marginTop: 3,
    ...makeFontStyle('500'),
  },
  tipsCard: {
    marginTop: 6,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 12,
    gap: 5,
  },
  tipsTitle: {
    fontSize: 13,
    color: '#166534',
    ...makeFontStyle('800'),
  },
  tipLine: {
    fontSize: 12.5,
    color: '#14532D',
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  prevNextRow: {
    flexDirection: 'row',
    gap: 8,
  },
  prevNextBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  prevNextText: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  deepLinkBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#EAB308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deepLinkBtnText: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  primaryReturnBtn: {
    marginTop: 8,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  primaryReturnBtnText: {
    fontSize: 13.5,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  secondaryReturnBtn: {
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#0F172A',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryReturnBtnText: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  directoryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 8,
  },
  directoryTitle: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  directoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
  },
  directoryRowActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  directoryNum: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  directoryNumActive: {
    backgroundColor: '#0F172A',
  },
  directoryNumText: {
    fontSize: 12,
    color: '#334155',
    ...makeFontStyle('800'),
  },
  directoryNumTextActive: {
    color: '#FACC15',
  },
  directoryRowTitle: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  directoryRowTitleActive: {
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  directoryRowSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
    ...makeFontStyle('500'),
  },
  directoryChevron: {
    fontSize: 15,
    color: '#64748B',
    ...makeFontStyle('800'),
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  emptySub: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  resetFilterBtn: {
    marginTop: 6,
    backgroundColor: '#FACC15',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  resetFilterBtnText: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
});
