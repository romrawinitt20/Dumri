import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useUserLocation } from '../src/utils/userLocation';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';
import { resolveGeographyFromInput } from '../src/constants/thaiGeography';
import { CompactSelectDropdown } from '../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { SosHeaderButton } from '../src/components/SosHeaderButton';
import { DumriSwitch } from '../src/components/DumriSwitch';
import {
  COMMUNITY_CATEGORIES,
  COMMUNITY_CATEGORY_DROPDOWN_OPTIONS,
  COMMUNITY_NO_DEPOSIT_BANNER_TH,
  COMMUNITY_SAME_DAY_NOTICE_TH,
  getCommunityCategoryMeta,
} from '../src/utils/communityServiceRules';
import {
  CommunityService,
  type CommunityAgreementRecord,
  type CommunityProviderPublic,
} from '../src/services/communityService';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { showAlert } from '../src/utils/alert';
import { makeFontStyle } from '../src/theme/typography';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';

export default function CommunityServicesScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { locationName, coords } = useUserLocation();
  const sheetBottomPad = useSafeSheetPadding(16);

  const geoContext = useMemo(
    () =>
      resolveGeographyFromInput({
        address: locationName,
        lat: coords?.lat,
        lng: coords?.lng,
      }),
    [locationName, coords?.lat, coords?.lng]
  );

  const { enabled: communityEnabled, loading: flagLoading } = useFeatureFlag(
    'COMMUNITY_SERVICE_ENABLED',
    {
      provinceCode: geoContext?.province_code,
      districtCode: geoContext?.district_code,
      addressText: locationName,
      lat: coords?.lat,
      lng: coords?.lng,
    }
  );

  const [activeTab, setActiveTab] = useState<'discover' | 'agreements'>('discover');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [isEmergency, setIsEmergency] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [providers, setProviders] = useState<CommunityProviderPublic[]>([]);
  const [agreements, setAgreements] = useState<CommunityAgreementRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Quick agreement creation modal (supports emergency vs scheduled date + note)
  const [bookingProvider, setBookingProvider] = useState<CommunityProviderPublic | null>(null);
  const [scheduleDateInput, setScheduleDateInput] = useState('');
  const [priceNoteInput, setPriceNoteInput] = useState('');
  const [initialMessageInput, setInitialMessageInput] = useState('');
  const [creatingAgreement, setCreatingAgreement] = useState(false);
  const isCreatingAgreementRef = useRef(false);

  const loadData = useCallback(async () => {
    if (!communityEnabled) return;
    try {
      setLoading(true);
      const [foundProviders, myAgreements] = await Promise.all([
        CommunityService.searchProviders({
          lat: coords.lat,
          lng: coords.lng,
          category: selectedCategory,
          emergency: isEmergency,
          radiusMeters: 15_000,
          searchText,
          provinceCode: geoContext?.province_code ?? undefined,
          districtCode: geoContext?.district_code ?? undefined,
        }),
        profile?.id ? CommunityService.listMyAgreements(profile.id) : Promise.resolve([]),
      ]);
      setProviders(foundProviders);
      setAgreements(myAgreements);
    } catch (err: any) {
      showAlert('แจ้งเตือน', err?.message || 'ไม่สามารถโหลดข้อมูลบริการชุมชนได้');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [
    communityEnabled,
    coords.lat,
    coords.lng,
    selectedCategory,
    isEmergency,
    searchText,
    geoContext?.province_code,
    geoContext?.district_code,
    profile?.id,
  ]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleOpenAgreementModal = (provider: CommunityProviderPublic) => {
    if (!profile?.id) {
      showAlert('กรุณาเข้าสู่ระบบ', 'เข้าสู่ระบบด้วยเบอร์โทรศัพท์ก่อนติดต่อช่างประจำถิ่น');
      router.push('/(auth)/login' as any);
      return;
    }
    if (Number(profile.id) === Number(provider.user_id)) {
      showAlert('แจ้งเตือน', 'นี่คือโปรไฟล์ของคุณเอง สามารถจัดการสถานะได้ในหน้า "โปรไฟล์ช่าง/อาสา"');
      return;
    }
    setBookingProvider(provider);
    setScheduleDateInput('');
    setPriceNoteInput('');
    setInitialMessageInput(
      isEmergency
        ? 'แจ้งขอรับบริการเร่งด่วน กรุณาประเมินหน้างานและเวลาเข้าซ่อมให้ด้วยครับ/ค่ะ'
        : 'สวัสดีครับ/ค่ะ ต้องการสอบถามรายละเอียดและนัดเวลาให้บริการ'
    );
  };

  const handleCreateAgreement = async () => {
    if (!bookingProvider || isCreatingAgreementRef.current) return;
    const trimmedDate = scheduleDateInput.trim();
    if (trimmedDate && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
      showAlert('รูปแบบวันที่ไม่ถูกต้อง', 'กรุณาระบุวันที่เป็น YYYY-MM-DD เช่น 2026-12-15 หรือเว้นว่างไว้');
      return;
    }
    isCreatingAgreementRef.current = true;
    try {
      setCreatingAgreement(true);
      const created = await CommunityService.createAgreement({
        providerUserId: bookingProvider.user_id,
        category: bookingProvider.category,
        isEmergency,
        scheduledDate: trimmedDate || null,
        agreedPriceNote: priceNoteInput.trim(),
        customerAddressText: locationName,
        customerLat: coords.lat,
        customerLng: coords.lng,
        initialMessage: initialMessageInput.trim() || null,
      });
      setBookingProvider(null);
      router.push(`/community-chat?id=${created.agreement_id}` as any);
    } catch (err: any) {
      showAlert('ไม่สามารถสร้างข้อตกลงได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      isCreatingAgreementRef.current = false;
      setCreatingAgreement(false);
    }
  };

  if (flagLoading) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
            }
            activeOpacity={0.75}
          >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { flex: 1 }]}>บริการชุมชน</Text>
          <View style={styles.headerRightWrap}>
            <ScreenGuideHelpButton app="customer" topic="customer_community_services" compact />
            <SosHeaderButton compact />
          </View>
        </View>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังตรวจสอบสถานะบริการชุมชนในพื้นที่ของคุณ...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!communityEnabled) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.topHeader}>
          <TouchableOpacity
          style={styles.backBtn}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
          }
          activeOpacity={0.75}
        >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { flex: 1 }]}>บริการชุมชน</Text>
          <View style={styles.headerRightWrap}>
            <ScreenGuideHelpButton app="customer" topic="customer_community_services" compact />
            <SosHeaderButton compact />
          </View>
        </View>
        <View style={styles.lockedWrap}>
          <View style={styles.lockedCard}>
            <Text style={styles.lockedEmoji}>🏘️</Text>
            <Text style={styles.lockedTitle}>บริการชุมชนเตรียมเปิดให้บริการในพื้นที่ของคุณ</Text>
            <Text style={styles.lockedSub}>
              บริการชุมชนกำลังเตรียมพร้อมเปิดใช้งานในพื้นที่ของคุณเร็วๆ นี้ (ตัวกลางฟรี 0 บาท)
            </Text>
            <TouchableOpacity
              style={{
                width: '100%',
                backgroundColor: '#FEF9C3',
                borderWidth: 1.2,
                borderColor: '#FACC15',
                borderRadius: 12,
                paddingVertical: 11,
                alignItems: 'center',
                marginBottom: 8,
              }}
              onPress={() =>
                router.push('/user-guide?app=customer&topic=customer_community_services&from=inline' as any)
              }
              activeOpacity={0.85}
            >
              <Text style={{ fontSize: 13, color: '#854D0E', ...makeFontStyle('800') }}>
                📖 ดูคู่มือวิธีใช้งานบริการชุมชน (ตัวกลาง 0฿)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.primaryNavyBtn} onPress={() => router.replace('/(customer)' as any)}>
              <Text style={styles.primaryNavyBtnText}>กลับหน้าหลัก</Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Option A Top Header + Rule 31B Top-Right SOS Button */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
          }
          activeOpacity={0.75}
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            บริการชุมชน • ตัวกลาง 0฿
          </Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            ค้นหาช่างใกล้พิกัดของคุณ (รัศมี 15 กม.)
          </Text>
        </View>
        <View style={styles.headerRightWrap}>
          <ScreenGuideHelpButton app="customer" topic="customer_community_services" compact />
          <TouchableOpacity
            style={styles.myProfileChip}
            onPress={() => router.push('/community-profile' as any)}
            activeOpacity={0.8}
          >
            <Text style={styles.myProfileChipText}>โปรไฟล์ช่าง</Text>
          </TouchableOpacity>
          <SosHeaderButton compact />
        </View>
      </View>

      {/* Primary Two-Tab Bar */}
      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'discover' && styles.tabBtnActive]}
          onPress={() => setActiveTab('discover')}
          activeOpacity={0.8}
        >
          <Text style={[styles.tabText, activeTab === 'discover' && styles.tabTextActive]}>
            🔍 ค้นหาช่างประจำถิ่น ({providers.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'agreements' && styles.tabBtnActive]}
          onPress={() => setActiveTab('agreements')}
          activeOpacity={0.8}
        >
          <Text style={[styles.tabText, activeTab === 'agreements' && styles.tabTextActive]}>
            📋 งาน & แชทของฉัน ({agreements.length})
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadData();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {/* Rule 24 Mandatory No-Deposit Banner */}
        <View style={styles.noDepositCard}>
          <Text style={styles.noDepositText}>{COMMUNITY_NO_DEPOSIT_BANNER_TH}</Text>
        </View>

        {activeTab === 'discover' ? (
          <>
            {/* Search & Rule #53 Category Dropdown */}
            <View style={styles.filterCard}>
              <TextInput
                style={styles.searchInput}
                placeholder="ค้นหาชื่อช่าง, ล้างแอร์, ปะยาง, ประปา..."
                placeholderTextColor="#94A3B8"
                value={searchText}
                onChangeText={setSearchText}
              />

              <CompactSelectDropdown
                label="เลือกหมวดหมู่บริการชุมชน (6 หมวดหลัก)"
                title="เลือกหมวดหมู่บริการชุมชน"
                options={[...COMMUNITY_CATEGORY_DROPDOWN_OPTIONS]}
                value={selectedCategory}
                onSelect={(val) => setSelectedCategory(String(val))}
              />

              <View style={styles.emergencyRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.emergencyTitle}>🚨 โหมดเร่งด่วน (รถเสีย / เหตุด่วน)</Text>
                  <Text style={styles.emergencySub}>
                    แสดงช่างที่อยู่ใกล้พิกัดของคุณมากที่สุดเป็นอันดับแรก (Rule 12)
                  </Text>
                </View>
                <DumriSwitch value={isEmergency} onValueChange={setIsEmergency} />
              </View>

              <Text style={styles.sameDayNote}>{COMMUNITY_SAME_DAY_NOTICE_TH}</Text>
            </View>

            {loading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="large" color="#FACC15" />
                <Text style={styles.loadingText}>กำลังค้นหาช่างใกล้พิกัดของคุณผ่าน PostGIS...</Text>
              </View>
            ) : providers.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>ยังไม่มีช่างออนไลน์ในระยะนี้</Text>
                <Text style={styles.emptySub}>
                  ลองเปลี่ยนหมวดหมู่ เปิดโหมดเร่งด่วน หรือหากคุณเป็นช่างในพื้นที่สามารถเปิดโปรไฟล์ให้บริการฟรีได้ทันที
                </Text>
                <TouchableOpacity
                  style={styles.goldBtn}
                  onPress={() => router.push('/community-profile' as any)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.goldBtnText}>+ สมัคร / เปิดโปรไฟล์ช่างประจำถิ่น (ฟรี 0฿)</Text>
                </TouchableOpacity>
              </View>
            ) : (
              providers.map((item) => {
                const catMeta = getCommunityCategoryMeta(item.category);
                const isAvail = item.availability_status === 'available';
                const kmText =
                  item.distance_meters < 1000
                    ? `${Math.round(item.distance_meters)} ม.`
                    : `${(item.distance_meters / 1000).toFixed(1)} กม.`;
                return (
                  <View key={item.id} style={styles.providerCard}>
                    <View style={styles.providerTopRow}>
                      <View style={styles.catIconBadge}>
                        <Text style={{ fontSize: 22 }}>{catMeta.icon}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={styles.nameRow}>
                          <Text style={styles.providerName} numberOfLines={1}>
                            {item.display_name}
                          </Text>
                          {item.reused_rider_kyc && (
                            <View style={styles.riderBadge}>
                              <Text style={styles.riderBadgeText}>ไรเดอร์ DUMRI</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.providerCat} numberOfLines={1}>
                          {catMeta.shortLabelTh} • ⭐ {Number(item.rating_avg || 5).toFixed(1)} ({item.rating_count})
                        </Text>
                      </View>
                      <View style={[styles.availPill, isAvail ? styles.availBg : styles.busyBg]}>
                        <Text style={[styles.availText, isAvail ? styles.availTxt : styles.busyTxt]}>
                          {isAvail ? '● ว่าง' : '● ไม่ว่าง'}
                        </Text>
                      </View>
                    </View>

                    {item.bio ? <Text style={styles.providerBio}>{item.bio}</Text> : null}

                    <View style={styles.metaBar}>
                      <Text style={styles.metaChip}>📍 ห่าง {kmText}</Text>
                      <Text style={styles.metaChip}>
                        💵{' '}
                        {item.starting_rate_baht !== null
                          ? `เริ่มต้น ฿${Number(item.starting_rate_baht).toLocaleString()} / ${item.rate_unit_label || 'งาน'}`
                          : 'ประเมินราคาหน้างาน'}
                      </Text>
                    </View>

                    <View style={styles.actionRow}>
                      <TouchableOpacity
                        style={styles.callBtn}
                        onPress={() => callPhoneNumber(item.phone, item.display_name)}
                        activeOpacity={0.82}
                      >
                        <Text style={styles.callBtnText}>📞 โทรคุยตรง</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.dealBtn, !isAvail && styles.dealBtnMuted]}
                        onPress={() => handleOpenAgreementModal(item)}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.dealBtnText}>
                          {isAvail ? '💬 แชท & ตกลงงาน (0฿)' : '💬 ทักแชทนัดล่วงหน้า'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </>
        ) : agreements.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>ยังไม่มีรายการข้อตกลงบริการชุมชน</Text>
            <Text style={styles.emptySub}>
              ค้นหาช่างในแถบ "ค้นหาช่างประจำถิ่น" เพื่อคุยรายละเอียดและสร้างข้อตกลงดิจิทัลฟรี 0 บาท
            </Text>
          </View>
        ) : (
          agreements.map((ag) => {
            const catMeta = getCommunityCategoryMeta(ag.category);
            return (
              <TouchableOpacity
                key={ag.id}
                style={styles.agreementCard}
                onPress={() => router.push(`/community-chat?id=${ag.id}` as any)}
                activeOpacity={0.85}
              >
                <View style={styles.agreementHead}>
                  <Text style={styles.agreementNo}>
                    {catMeta.icon} #{ag.agreement_no}
                  </Text>
                  <View style={styles.statusChip}>
                    <Text style={styles.statusChipText}>{ag.status}</Text>
                  </View>
                </View>
                <Text style={styles.agreementAddr} numberOfLines={1}>
                  📍 {ag.customer_address_text || 'พิกัดตามหมุด'}
                </Text>
                {ag.agreed_price_note ? (
                  <Text style={styles.agreementPrice}>💬 ข้อตกลง: {ag.agreed_price_note}</Text>
                ) : null}
                <Text style={styles.agreementFoot}>
                  ค่าบริการระบบ ฿0 • {ag.scheduled_date ? `นัดวันที่ ${ag.scheduled_date}` : 'งานด่วน/ตามตกลง'} • แตะเพื่อเปิดแชท ›
                </Text>
              </TouchableOpacity>
            );
          })
        )}

        <View style={{ height: 28 }} />
      </ScrollView>

      {/* Agreement Quick Start Modal */}
      <Modal
        visible={Boolean(bookingProvider)}
        transparent
        animationType="slide"
        onRequestClose={() => setBookingProvider(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalCard, { paddingBottom: sheetBottomPad }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>เปิดห้องแชทตกลงงาน (ฟรี 0฿)</Text>
              <Text style={styles.modalSub}>
                ช่าง: {bookingProvider?.display_name} • ห้ามโอนมัดจำล่วงหน้าเด็ดขาด (จ่ายกันเองเมื่อเสร็จงาน)
              </Text>

              <Text style={styles.inputLabel}>นัดวันล่วงหน้า (ถ้ามี — ใส่ YYYY-MM-DD หรือเว้นว่าง)</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="เช่น 2026-12-15"
                placeholderTextColor="#94A3B8"
                value={scheduleDateInput}
                onChangeText={setScheduleDateInput}
              />

              <Text style={styles.inputLabel}>ช่วงราคาหรือค่าอะไหล่เบื้องต้นที่อยากสอบถาม (ไม่บังคับ)</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="เช่น ล้างแอร์ 1 เครื่อง งบราวๆ 500฿"
                placeholderTextColor="#94A3B8"
                value={priceNoteInput}
                onChangeText={setPriceNoteInput}
              />

              <Text style={styles.inputLabel}>ข้อความแจ้งอาการ / รายละเอียดหน้างาน</Text>
              <TextInput
                style={[styles.modalInput, { height: 74, textAlignVertical: 'top' }]}
                multiline
                value={initialMessageInput}
                onChangeText={setInitialMessageInput}
              />

              <View style={styles.modalBtnRow}>
                <TouchableOpacity
                  style={styles.modalCancelBtn}
                  onPress={() => setBookingProvider(null)}
                  disabled={creatingAgreement}
                >
                  <Text style={styles.modalCancelText}>ยกเลิก</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.modalConfirmBtn}
                  onPress={handleCreateAgreement}
                  disabled={creatingAgreement}
                >
                  <Text style={styles.modalConfirmText}>
                    {creatingAgreement ? 'กำลังเปิดห้องแชท...' : '💬 เปิดห้องข้อตกลง'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { fontSize: 18, color: '#0F172A', ...makeFontStyle('800') },
  headerTitle: { fontSize: 16, color: '#0F172A', ...makeFontStyle('900') },
  headerSub: { fontSize: 11.5, color: '#64748B', ...makeFontStyle('500') },
  headerRightWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  myProfileChip: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  myProfileChipText: { fontSize: 11.5, color: '#854D0E', ...makeFontStyle('800') },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: '#0F172A' },
  tabText: { fontSize: 12.5, color: '#475569', ...makeFontStyle('700') },
  tabTextActive: { color: '#FACC15', ...makeFontStyle('800') },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 12 },
  noDepositCard: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    padding: 12,
  },
  noDepositText: { fontSize: 12, color: '#991B1B', lineHeight: 18, ...makeFontStyle('700') },
  filterCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 12,
  },
  searchInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('500'),
  },
  emergencyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 10,
  },
  emergencyTitle: { fontSize: 13, color: '#92400E', ...makeFontStyle('800') },
  emergencySub: { fontSize: 11.5, color: '#B45309', marginTop: 2, ...makeFontStyle('500') },
  sameDayNote: { fontSize: 11.5, color: '#64748B', lineHeight: 17, ...makeFontStyle('500') },
  centerBox: { paddingVertical: 32, alignItems: 'center', gap: 10 },
  loadingText: { fontSize: 13, color: '#475569', ...makeFontStyle('600') },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { fontSize: 15, color: '#0F172A', ...makeFontStyle('800') },
  emptySub: { fontSize: 12.5, color: '#64748B', textAlign: 'center', lineHeight: 19, ...makeFontStyle('500') },
  goldBtn: {
    marginTop: 6,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  goldBtnText: { fontSize: 13, color: '#0F172A', ...makeFontStyle('800') },
  providerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 10,
  },
  providerTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  catIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  providerName: { fontSize: 15, color: '#0F172A', flexShrink: 1, ...makeFontStyle('800') },
  riderBadge: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  riderBadgeText: { fontSize: 10, color: '#FACC15', ...makeFontStyle('800') },
  providerCat: { fontSize: 12, color: '#475569', marginTop: 2, ...makeFontStyle('600') },
  availPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12 },
  availBg: { backgroundColor: '#DCFCE7' },
  busyBg: { backgroundColor: '#FEF3C7' },
  availText: { fontSize: 11.5, ...makeFontStyle('800') },
  availTxt: { color: '#15803D' },
  busyTxt: { color: '#B45309' },
  providerBio: { fontSize: 12.5, color: '#334155', lineHeight: 18, ...makeFontStyle('500') },
  metaBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metaChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 11.5,
    color: '#0F172A',
    ...makeFontStyle('600'),
  },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  callBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  callBtnText: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('800') },
  dealBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  dealBtnMuted: { backgroundColor: '#E2E8F0' },
  dealBtnText: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('900') },
  agreementCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 5,
  },
  agreementHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  agreementNo: { fontSize: 14, color: '#0F172A', ...makeFontStyle('800') },
  statusChip: { backgroundColor: '#FEF9C3', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  statusChipText: { fontSize: 11, color: '#854D0E', ...makeFontStyle('800') },
  agreementAddr: { fontSize: 12, color: '#475569', ...makeFontStyle('500') },
  agreementPrice: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') },
  agreementFoot: { fontSize: 11.5, color: '#0284C7', marginTop: 2, ...makeFontStyle('700') },
  lockedWrap: { flex: 1, justifyContent: 'center', padding: 20 },
  lockedCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  lockedEmoji: { fontSize: 40 },
  lockedTitle: { fontSize: 17, color: '#0F172A', textAlign: 'center', ...makeFontStyle('900') },
  lockedSub: { fontSize: 13, color: '#64748B', textAlign: 'center', lineHeight: 20, ...makeFontStyle('500') },
  primaryNavyBtn: {
    marginTop: 8,
    backgroundColor: '#0F172A',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },
  primaryNavyBtnText: { fontSize: 13.5, color: '#FACC15', ...makeFontStyle('800') },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    maxHeight: '90%',
  },
  modalTitle: { fontSize: 17, color: '#0F172A', ...makeFontStyle('900') },
  modalSub: { fontSize: 12, color: '#B91C1C', marginTop: 4, marginBottom: 12, ...makeFontStyle('700') },
  inputLabel: { fontSize: 12, color: '#334155', marginBottom: 5, marginTop: 6, ...makeFontStyle('700') },
  modalInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('500'),
  },
  modalBtnRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalCancelText: { fontSize: 13.5, color: '#334155', ...makeFontStyle('800') },
  modalConfirmBtn: {
    flex: 2,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalConfirmText: { fontSize: 13.5, color: '#0F172A', ...makeFontStyle('900') },
});
