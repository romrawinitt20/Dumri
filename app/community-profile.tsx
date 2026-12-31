import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ActivityIndicator,
  AppState,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { pickImageWithSourceChoice } from '../src/utils/imagePickerHelper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useUserLocation } from '../src/utils/userLocation';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';
import { resolveGeographyFromInput } from '../src/constants/thaiGeography';
import { CompactSelectDropdown } from '../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { CustomerGoogleMapPinPicker } from '../src/components/CustomerGoogleMapPinPicker';
import { DumriSwitch } from '../src/components/DumriSwitch';
import {
  COMMUNITY_CATEGORIES,
  COMMUNITY_PROVIDER_PLEDGE_TH,
  requiresTrainingCertificate,
  validateProviderRegistrationInput,
  type CommunityCategoryId,
  type CommunityProviderKind,
} from '../src/utils/communityServiceRules';
import {
  CommunityService,
  type MyCommunityProviderProfile,
} from '../src/services/communityService';
import { SosService, type SosIncidentRecord } from '../src/services/sosService';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { launchGoogleMapsGpsNavigation } from '../src/utils/navigationHelper';
import { showAlert } from '../src/utils/alert';
import { makeFontStyle } from '../src/theme/typography';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';

const CATEGORY_FORM_OPTIONS = COMMUNITY_CATEGORIES.map((c) => ({
  label: c.labelTh,
  value: c.id,
  icon: c.icon,
  sublabel: c.requiresTrainingCert ? 'ต้องแนบใบอบรม/รับรอง' : 'งานบริการทั่วไป',
}));

export default function CommunityProviderProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ incidentId?: string }>();
  const highlightedIncidentId = Number(
    Array.isArray(params.incidentId) ? params.incidentId[0] : params.incidentId || 0
  );
  const { profile } = useAuth();
  const { locationName, coords } = useUserLocation();
  const bottomPad = useSafeSheetPadding(20);

  const geoContext = useMemo(
    () =>
      resolveGeographyFromInput({
        address: locationName,
        lat: coords?.lat,
        lng: coords?.lng,
      }),
    [locationName, coords?.lat, coords?.lng]
  );

  const { enabled: communityEnabled, loading: commFlagLoading } = useFeatureFlag(
    'COMMUNITY_SERVICE_ENABLED',
    {
      provinceCode: geoContext?.province_code,
      districtCode: geoContext?.district_code,
      addressText: locationName,
      lat: coords?.lat,
      lng: coords?.lng,
    }
  );
  const { enabled: sosEnabled, loading: sosFlagLoading } = useFeatureFlag(
    'SOS_ACCIDENT_MODULE',
    {
      provinceCode: geoContext?.province_code,
      districtCode: geoContext?.district_code,
      addressText: locationName,
      lat: coords?.lat,
      lng: coords?.lng,
    }
  );

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const isSavingProfileRef = useRef(false);
  const [togglingOnline, setTogglingOnline] = useState(false);

  const [myProfile, setMyProfile] = useState<MyCommunityProviderProfile | null>(null);
  const [isVerifiedRider, setIsVerifiedRider] = useState(false);
  const [sosQueue, setSosQueue] = useState<SosIncidentRecord[]>([]);
  const [sosSignedUrls, setSosSignedUrls] = useState<Record<string, string>>({});
  const [previewSosPhotoUrl, setPreviewSosPhotoUrl] = useState<string | null>(null);
  const [sosNavMode, setSosNavMode] = useState<'bike' | 'car'>('car');
  const [actingIncidentId, setActingIncidentId] = useState<number | null>(null);
  const actingIncidentRef = useRef<number | null>(null);
  const spokenIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    AsyncStorage.getItem('dumri_sos_volunteer_nav_mode_v1')
      .then((saved) => {
        if (saved === 'bike' || saved === 'car') {
          setSosNavMode(saved);
        }
      })
      .catch(() => {});
  }, []);

  const handleChangeSosNavMode = useCallback((mode: 'bike' | 'car') => {
    setSosNavMode(mode);
    void AsyncStorage.setItem('dumri_sos_volunteer_nav_mode_v1', mode).catch(() => {});
  }, []);

  const signSosPhotos = useCallback((items: SosIncidentRecord[]) => {
    for (const item of items) {
      const p = item?.photo_path;
      if (!p) continue;
      if (/^https?:\/\//i.test(p)) {
        setSosSignedUrls((prev) => (prev[p] ? prev : { ...prev, [p]: p }));
      } else {
        CommunityService.getSignedMediaUrl('community-sos-media', p)
          .then((url) => {
            if (url) setSosSignedUrls((prev) => ({ ...prev, [p]: url }));
          })
          .catch(() => {});
      }
    }
  }, []);

  // Form states (NO bank fields per Rule 17)
  const [providerKind, setProviderKind] = useState<CommunityProviderKind>('technician');
  const [category, setCategory] = useState<CommunityCategoryId>('home_repair');
  const [displayName, setDisplayName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [bio, setBio] = useState('');
  const [startingRate, setStartingRate] = useState('');
  const [rateUnit, setRateUnit] = useState('งาน');
  const [subSkillsText, setSubSkillsText] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [baseAddressText, setBaseAddressText] = useState(locationName);
  const [baseLat, setBaseLat] = useState(coords.lat);
  const [baseLng, setBaseLng] = useState(coords.lng);

  const [idCardPhotoPath, setIdCardPhotoPath] = useState<string | null>(null);
  const [selfiePhotoPath, setSelfiePhotoPath] = useState<string | null>(null);
  const [trainingCertPath, setTrainingCertPath] = useState<string | null>(null);
  const [noDepositPledgeAccepted, setNoDepositPledgeAccepted] = useState(false);

  const loadProfileData = useCallback(async () => {
    if (!profile?.id || (!communityEnabled && !sosEnabled)) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [existing, riderOk] = await Promise.all([
        CommunityService.getMyProviderProfile(profile.id),
        CommunityService.checkRiderVerifiedStatus(profile.id),
      ]);
      setIsVerifiedRider(riderOk);
      if (existing) {
        setMyProfile(existing);
        setProviderKind(existing.provider_kind);
        if (existing.category !== 'rescue_volunteer') {
          setCategory(existing.category);
        }
        setDisplayName(existing.display_name);
        setPhone(existing.phone);
        setBio(existing.bio || '');
        setStartingRate(
          existing.starting_rate_baht !== null ? String(existing.starting_rate_baht) : ''
        );
        setRateUnit(existing.rate_unit_label || 'งาน');
        setSubSkillsText((existing.sub_skills || []).join(', '));
        setBaseAddressText(existing.base_address_text || locationName);
        setBaseLat(existing.base_lat || coords.lat);
        setBaseLng(existing.base_lng || coords.lng);
        setIdCardPhotoPath(existing.id_card_photo_path);
        setSelfiePhotoPath(existing.selfie_photo_path);
        setTrainingCertPath(existing.training_cert_path);
        setNoDepositPledgeAccepted(existing.no_deposit_pledge_accepted);

        if (
          existing.verification_status === 'approved' &&
          (existing.provider_kind === 'rescue_volunteer' || existing.provider_kind === 'both')
        ) {
          const queue = await SosService.listActiveQueueForVolunteer().catch(() => []);
          setSosQueue(queue);
          signSosPhotos(queue);
        }
      }
    } catch (err: any) {
      showAlert('แจ้งเตือน', err?.message || 'ไม่สามารถโหลดข้อมูลโปรไฟล์ได้');
    } finally {
      setLoading(false);
    }
  }, [profile?.id, communityEnabled, sosEnabled, locationName, coords.lat, coords.lng]);

  useEffect(() => {
    loadProfileData();
  }, [loadProfileData]);

  // Rule #55: Re-verify cross-role DUMRI Rider KYC automatically when 13-digit National ID is entered
  useEffect(() => {
    if (!profile?.id || isVerifiedRider) return;
    const cleanNid = nationalId.replace(/\D/g, '');
    if (cleanNid.length !== 13) return;
    let active = true;
    CommunityService.checkRiderVerifiedStatus(profile.id, cleanNid)
      .then((ok) => {
        if (active && ok) setIsVerifiedRider(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [profile?.id, isVerifiedRider, nationalId]);

  // Poll SOS Volunteer Queue while approved rescue volunteer
  useEffect(() => {
    const isVolunteer =
      myProfile?.verification_status === 'approved' &&
      (myProfile.provider_kind === 'rescue_volunteer' || myProfile.provider_kind === 'both');
    if (!isVolunteer || !sosEnabled) return;

    const timer = setInterval(async () => {
      if (AppState.currentState !== 'active') return;
      try {
        const queue = await SosService.listActiveQueueForVolunteer();
        setSosQueue(queue);
        signSosPhotos(queue);
        const newestOpen = queue.find((item) => item.status === 'open');
        if (newestOpen && !spokenIdsRef.current.has(newestOpen.id)) {
          spokenIdsRef.current.add(newestOpen.id);
          SosService.speakSosVolunteerAlert(
            newestOpen.voice_brief_th ||
              `แจ้งเหตุฉุกเฉินดำริ รหัส ${newestOpen.incident_code} ${newestOpen.address_text}`,
            newestOpen.id
          );
        }
      } catch {}
    }, 6000);
    return () => clearInterval(timer);
  }, [myProfile?.verification_status, myProfile?.provider_kind, sosEnabled]);

  const handleUploadDoc = async (kind: 'id_card' | 'selfie' | 'training_cert') => {
    if (!profile?.id) return;
    const asset = await pickImageWithSourceChoice({
      title:
        kind === 'selfie'
          ? 'แนบรูปถ่ายเซลฟี่'
          : kind === 'id_card'
          ? 'แนบรูปบัตรประชาชน'
          : 'แนบใบอบรม/รับรอง',
      allowsEditing: false,
      quality: 0.78,
      base64: true,
    });
    if (!asset) return;
    try {
      setSaving(true);
      const path = await CommunityService.uploadProviderKycPhoto(
        profile.id,
        kind,
        asset.uri,
        asset.base64
      );
      if (kind === 'id_card') setIdCardPhotoPath(path);
      else if (kind === 'selfie') setSelfiePhotoPath(path);
      else setTrainingCertPath(path);
      showAlert('อัปโหลดสำเร็จ', 'บันทึกเอกสารเข้าคลังปลอดภัยเรียบร้อย');
    } catch (err: any) {
      showAlert('อัปโหลดไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProfile = async () => {
    if (isSavingProfileRef.current) return;
    if (!profile?.id) {
      showAlert('กรุณาเข้าสู่ระบบ', 'เข้าสู่ระบบก่อนสมัครให้บริการชุมชน');
      return;
    }
    const effectiveCategory =
      providerKind === 'rescue_volunteer' ? 'rescue_volunteer' : category;
    const validation = validateProviderRegistrationInput({
      providerKind,
      category: effectiveCategory,
      displayName,
      phone,
      nationalId,
      noDepositPledgeAccepted,
      reusedRiderKyc: isVerifiedRider || myProfile?.verification_status === 'approved',
      idCardPhotoPath,
      selfiePhotoPath,
      trainingCertPath,
      baseLat,
      baseLng,
    });

    if (!validation.ok) {
      showAlert('ข้อมูลไม่ครบถ้วน', validation.error || 'กรุณาตรวจสอบข้อมูล');
      return;
    }

    const baseGeo = resolveGeographyFromInput({
      address: baseAddressText,
      lat: baseLat,
      lng: baseLng,
    });
    const parsedRate = startingRate.trim() ? Number(startingRate.trim()) : null;

    isSavingProfileRef.current = true;
    try {
      setSaving(true);
      const res = await CommunityService.registerOrUpdateProvider({
        providerKind,
        category: effectiveCategory,
        subSkills: subSkillsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        displayName: displayName.trim(),
        phone: phone.trim(),
        bio: bio.trim(),
        startingRateBaht: Number.isFinite(parsedRate) ? parsedRate : null,
        rateUnitLabel: rateUnit.trim() || 'งาน',
        provinceCode: baseGeo?.province_code || '',
        districtCode: baseGeo?.district_code || '',
        baseAddressText: baseAddressText.trim() || locationName,
        baseLat,
        baseLng,
        nationalId: nationalId.trim() || null,
        idCardPhotoPath,
        selfiePhotoPath,
        trainingCertPath,
        noDepositPledgeAccepted,
      });

      await loadProfileData();
      showAlert(
        res.verification_status === 'approved'
          ? 'บันทึกและอนุมัติอัตโนมัติแล้ว'
          : 'ส่งคำขอลงทะเบียนสำเร็จ',
        res.nominee_flagged
          ? 'บันทึกแล้ว (หมายเหตุ: ระบบตรวจพบผู้ให้บริการหมวดเดียวกันในระยะต่ำกว่า 200 ม. ส่งให้แอดมินตรวจสอบประกอบแล้ว)'
          : res.reused_rider_kyc
          ? 'ใช้สถานะไรเดอร์ DUMRI เดิมยืนยันตัวตนทันที เปิดรับงานได้เลย'
          : 'ทีมงาน DUMRI BACK จะตรวจสอบเอกสารและลบรูปบัตรประชาชนทันทีหลังอนุมัติ (ข้อ 16A)'
      );
    } catch (err: any) {
      showAlert('บันทึกไม่สำเร็จ', err?.message || 'กรุณาตรวจสอบข้อมูลอีกครั้ง');
    } finally {
      isSavingProfileRef.current = false;
      setSaving(false);
    }
  };

  const handleToggleOnline = async (next: boolean) => {
    try {
      setTogglingOnline(true);
      await CommunityService.toggleOnline(next);
      await loadProfileData();
    } catch (err: any) {
      showAlert('ไม่สามารถเปลี่ยนสถานะออนไลน์ได้', err?.message || 'กรุณาลองใหม่');
    } finally {
      setTogglingOnline(false);
    }
  };

  const handleVolunteerAction = async (
    incidentId: number,
    action: 'accept' | 'arrive' | 'resolve' | 'false_alarm'
  ) => {
    if (actingIncidentRef.current !== null) return;
    actingIncidentRef.current = incidentId;
    setActingIncidentId(incidentId);
    try {
      await SosService.responderAction(incidentId, action);
      const queue = await SosService.listActiveQueueForVolunteer();
      setSosQueue(queue);
      showAlert('อัปเดตเคส SOS เรียบร้อย', `ดำเนินการ "${action}" บนระบบแล้ว`);
    } catch (err: any) {
      showAlert('ไม่สามารถอัปเดตเคสได้', err?.message || 'กรุณาลองใหม่');
    } finally {
      actingIncidentRef.current = null;
      setActingIncidentId(null);
    }
  };

  if (!commFlagLoading && !sosFlagLoading && !communityEnabled && !sosEnabled) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
            }
          >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { flex: 1 }]}>โปรไฟล์ช่าง & อาสาสมัคร</Text>
          <ScreenGuideHelpButton app="customer" topic="customer_volunteer_sos" compact />
        </View>
        <View style={styles.centerBox}>
          <Text style={styles.loadingText}>บริการชุมชนและอาสาสมัครกู้ชีพยังไม่เปิดใช้งานในพื้นที่นี้</Text>
          <TouchableOpacity
            style={{
              marginTop: 14,
              backgroundColor: '#FEF9C3',
              borderWidth: 1.2,
              borderColor: '#FACC15',
              paddingHorizontal: 16,
              paddingVertical: 11,
              borderRadius: 12,
            }}
            onPress={() =>
              router.push('/user-guide?app=customer&topic=customer_volunteer_sos&from=inline' as any)
            }
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 13, color: '#854D0E', ...makeFontStyle('800') }}>
              📖 ดูคู่มือช่างประจำถิ่น &amp; อาสากู้ชีพ SOS
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const effectiveCat = providerKind === 'rescue_volunteer' ? 'rescue_volunteer' : category;
  const certRequired = requiresTrainingCertificate(effectiveCat, providerKind);
  const needsKycPhotos = !isVerifiedRider && myProfile?.verification_status !== 'approved';

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
          }
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>โปรไฟล์ช่างประจำถิ่น & อาสากู้ชีพ</Text>
          <Text style={styles.headerSub}>ค่าธรรมเนียมแพลตฟอร์ม 0฿ • ไม่มีโควตารายวัน</Text>
        </View>
        <ScreenGuideHelpButton app="customer" topic="customer_volunteer_sos" compact />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPad }]}
        keyboardShouldPersistTaps="handled"
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#FACC15" />
          </View>
        ) : (
          <>
            {/* Status + Online/Offline Switch Card when profile exists */}
            {myProfile && (
              <View style={styles.statusCard}>
                <View style={styles.statusTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.statusHeadline}>{myProfile.display_name}</Text>
                    <Text style={styles.statusMeta}>
                      ยืนยันตัวตน: {myProfile.verification_status} • งานสำเร็จ {myProfile.completed_jobs_count} • ⭐{' '}
                      {Number(myProfile.rating_avg || 5).toFixed(1)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.availBadge,
                      myProfile.availability_status === 'available' ? styles.availGreen : styles.busyAmber,
                    ]}
                  >
                    <Text style={styles.availBadgeText}>
                      {myProfile.availability_status === 'available' ? 'ว่าง (รับงานได้)' : 'ไม่ว่าง (ติดงาน)'}
                    </Text>
                  </View>
                </View>

                {myProfile.verification_status === 'approved' && (
                  <View style={styles.onlineRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.onlineTitle}>เปิด/ปิดสถานะออนไลน์ให้คนอื่นค้นหา</Text>
                      <Text style={styles.onlineSub}>
                        กติกาข้อ 17: ห้ามหมวดเดียวกันออนไลน์ในพิกัดเดียวกันระยะต่ำกว่า 200 ม.
                      </Text>
                    </View>
                    <DumriSwitch
                      value={myProfile.is_online}
                      onValueChange={handleToggleOnline}
                      disabled={togglingOnline}
                    />
                  </View>
                )}

                {myProfile.verification_status === 'rejected' && (
                  <View
                    style={{
                      marginTop: 10,
                      backgroundColor: '#FFFBEB',
                      borderWidth: 1.5,
                      borderColor: '#F59E0B',
                      borderRadius: 12,
                      padding: 12,
                      gap: 4,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#B45309' }}>
                      ⚠️ แอดมินขอให้แก้ไขข้อมูล / แนบเอกสารใหม่
                    </Text>
                    <Text style={{ fontSize: 12.5, color: '#78350F', lineHeight: 18 }}>
                      {myProfile.rejection_reason ||
                        'กรุณาตรวจสอบความชัดเจนของเอกสาร KYC และข้อมูลจุดประจำการด้านล่าง แล้วกดบันทึกส่งตรวจสอบใหม่อีกครั้ง'}
                    </Text>
                  </View>
                )}

                {myProfile.nominee_flagged && myProfile.nominee_flag_note ? (
                  <Text style={styles.nomineeWarn}>⚠️ {myProfile.nominee_flag_note}</Text>
                ) : null}
              </View>
            )}

            {/* Rescue Volunteer Live SOS Queue */}
            {myProfile?.verification_status === 'approved' &&
              (myProfile.provider_kind === 'rescue_volunteer' || myProfile.provider_kind === 'both') &&
              sosEnabled && (
                <View style={styles.volunteerCard}>
                  <Text style={styles.sectionTitle}>🚑 คิวรับแจ้งเหตุ SOS กู้ชีพในพื้นที่ ({sosQueue.length})</Text>
                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                    <TouchableOpacity
                      style={[
                        styles.kindBtn,
                        sosNavMode === 'bike' && styles.kindBtnActive,
                      ]}
                      onPress={() => handleChangeSosNavMode('bike')}
                    >
                      <Text
                        style={[
                          styles.kindBtnText,
                          sosNavMode === 'bike' && styles.kindBtnTextActive,
                        ]}
                      >
                        🏍️ มอเตอร์ไซค์
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.kindBtn,
                        sosNavMode === 'car' && styles.kindBtnActive,
                      ]}
                      onPress={() => handleChangeSosNavMode('car')}
                    >
                      <Text
                        style={[
                          styles.kindBtnText,
                          sosNavMode === 'car' && styles.kindBtnTextActive,
                        ]}
                      >
                        🚑 รถยนต์/กู้ชีพ
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {sosQueue.length === 0 ? (
                    <Text style={styles.mutedText}>ยังไม่มีเหตุฉุกเฉินเปิดรับในขณะนี้</Text>
                  ) : (
                    [...sosQueue]
                      .sort((a, b) => {
                        if (highlightedIncidentId > 0) {
                          const aMatch = Number(a.id) === highlightedIncidentId ? 0 : 1;
                          const bMatch = Number(b.id) === highlightedIncidentId ? 0 : 1;
                          if (aMatch !== bMatch) return aMatch - bMatch;
                        }
                        return 0;
                      })
                      .map((sos) => {
                        const isHighlighted =
                          highlightedIncidentId > 0 && Number(sos.id) === highlightedIncidentId;
                        return (
                      <View
                        key={sos.id}
                        style={[
                          styles.sosItem,
                          isHighlighted && {
                            borderWidth: 2,
                            borderColor: '#F5B800',
                            backgroundColor: '#FFFBEB',
                          },
                        ]}
                      >
                        {isHighlighted ? (
                          <View
                            style={{
                              alignSelf: 'flex-start',
                              backgroundColor: '#F5B800',
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              borderRadius: 6,
                            }}
                          >
                            <Text style={{ fontSize: 11, color: '#0A0A0A', ...makeFontStyle('800') }}>
                              🔔 แจ้งเตือนเคสนี้
                            </Text>
                          </View>
                        ) : null}
                        <View style={styles.sosHead}>
                          <Text style={styles.sosCode}>🆘 {sos.incident_code}</Text>
                          <Text style={styles.sosSev}>{sos.ai_severity.toUpperCase()}</Text>
                        </View>
                        <Text style={styles.sosSummary}>{sos.ai_summary_th || sos.description || 'เหตุฉุกเฉิน'}</Text>
                        <Text style={styles.sosAddr}>
                          📍 {sos.address_text || '-'} ({Number(sos.lat || 0).toFixed(6)}, {Number(sos.lng || 0).toFixed(6)})
                        </Text>

                        {sos.photo_path && sosSignedUrls[sos.photo_path] ? (
                          <TouchableOpacity
                            onPress={() => setPreviewSosPhotoUrl(sosSignedUrls[sos.photo_path!])}
                            activeOpacity={0.85}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 }}
                          >
                            <Image
                              source={{ uri: sosSignedUrls[sos.photo_path] }}
                              style={{ width: 84, height: 60, borderRadius: 8, backgroundColor: '#E2E8F0' }}
                              resizeMode="cover"
                            />
                            <Text style={{ fontSize: 12, color: '#2563EB', ...makeFontStyle('800') }}>
                              🖼️ แตะเพื่อดูภาพจุดเกิดเหตุเต็มจอ
                            </Text>
                          </TouchableOpacity>
                        ) : null}

                        <View style={styles.sosBtnRow}>
                          <TouchableOpacity
                            style={styles.voiceBtn}
                            onPress={() =>
                              SosService.speakSosVolunteerAlert(
                                sos.voice_brief_th || `แจ้งเหตุฉุกเฉิน ${sos.incident_code}`
                              )
                            }
                          >
                            <Text style={styles.voiceBtnText}>🔊 ฟังเสียงสรุป</Text>
                          </TouchableOpacity>
                          {sos.reporter_phone ? (
                            <TouchableOpacity
                              style={styles.callBtn}
                              onPress={() => callPhoneNumber(sos.reporter_phone, 'ผู้แจ้งเหตุ SOS')}
                            >
                              <Text style={styles.callBtnText}>📞 โทร</Text>
                            </TouchableOpacity>
                          ) : null}
                          <TouchableOpacity
                            style={styles.callBtn}
                            onPress={async () => {
                              const fresh = await SosService.resolveLatestIncidentNavPoint(sos);
                              setSosQueue((prev) =>
                                prev.map((row) =>
                                  row.id === sos.id
                                    ? { ...row, lat: fresh.lat, lng: fresh.lng, address_text: fresh.addressText || row.address_text }
                                    : row
                                )
                              );
                              await launchGoogleMapsGpsNavigation(
                                {
                                  lat: fresh.lat,
                                  lng: fresh.lng,
                                  name: `จุดเกิดเหตุ ${sos.incident_code}`,
                                  address: fresh.addressText,
                                },
                                null,
                                sosNavMode
                              );
                            }}
                          >
                            <Text style={styles.callBtnText}>🗺️ นำทาง Google Maps</Text>
                          </TouchableOpacity>
                        </View>

                        <View style={styles.sosBtnRow}>
                          {sos.status === 'open' && (
                            <TouchableOpacity
                              style={[styles.primaryGoldBtn, actingIncidentId === sos.id && { opacity: 0.6 }]}
                              disabled={actingIncidentId === sos.id}
                              onPress={() => handleVolunteerAction(sos.id, 'accept')}
                            >
                              <Text style={styles.primaryGoldText}>🚑 กดรับเคสกำลังเข้าช่วยเหลือ</Text>
                            </TouchableOpacity>
                          )}
                          {sos.status === 'accepted' && sos.responder_user_id === profile?.id && (
                            <TouchableOpacity
                              style={[styles.primaryGoldBtn, actingIncidentId === sos.id && { opacity: 0.6 }]}
                              disabled={actingIncidentId === sos.id}
                              onPress={() => handleVolunteerAction(sos.id, 'arrive')}
                            >
                              <Text style={styles.primaryGoldText}>📍 ถึงจุดเกิดเหตุแล้ว</Text>
                            </TouchableOpacity>
                          )}
                          {sos.status === 'arrived' && sos.responder_user_id === profile?.id && (
                            <>
                              <TouchableOpacity
                                style={[styles.greenBtn, actingIncidentId === sos.id && { opacity: 0.6 }]}
                                disabled={actingIncidentId === sos.id}
                                onPress={() => handleVolunteerAction(sos.id, 'resolve')}
                              >
                                <Text style={styles.greenBtnText}>✅ ช่วยเหลือสำเร็จ</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.redOutlineBtn, actingIncidentId === sos.id && { opacity: 0.6 }]}
                                disabled={actingIncidentId === sos.id}
                                onPress={() => {
                                  showAlert(
                                    'ยืนยันแจ้งเหตุเท็จ (False Alarm)',
                                    'การแจ้งเหตุเท็จจะบันทึกเป็นหลักฐานให้แอดมินตรวจสอบและอาจนำไปสู่การแบนผู้แจ้ง ยืนยันดำเนินการใช่หรือไม่?',
                                    [
                                      { text: 'ยกเลิก', style: 'cancel' },
                                      {
                                        text: 'ยืนยันแจ้งเหตุเท็จ',
                                        style: 'destructive',
                                        onPress: () => handleVolunteerAction(sos.id, 'false_alarm'),
                                      },
                                    ]
                                  );
                                }}
                              >
                                <Text style={styles.redOutlineText}>🚨 แจ้งเหตุเท็จ</Text>
                              </TouchableOpacity>
                            </>
                          )}
                        </View>
                      </View>
                        );
                      })
                  )}
                </View>
              )}

            {/* Registration / Profile Form */}
            <View style={styles.formCard}>
              <Text style={styles.sectionTitle}>ข้อมูลผู้ให้บริการ / จุดประจำการ</Text>

              {isVerifiedRider && (
                <View style={styles.riderReuseBanner}>
                  <Text style={styles.riderReuseText}>
                    ✅ ตรวจพบสถานะไรเดอร์ DUMRI ที่ยืนยันตัวตนแล้ว (กฎข้อ 5) — ไม่ต้องถ่ายบัตรประชาชนและเซลฟี่ซ้ำ
                  </Text>
                </View>
              )}

              <Text style={styles.label}>รูปแบบผู้ให้บริการ</Text>
              <View style={styles.kindRow}>
                {[
                  { id: 'technician', label: '🔧 ช่างประจำถิ่น' },
                  { id: 'rescue_volunteer', label: '🚑 อาสาสมัครกู้ชีพ' },
                  { id: 'both', label: '🤝 ทั้งสองอย่าง' },
                ].map((opt) => (
                  <TouchableOpacity
                    key={opt.id}
                    style={[styles.kindBtn, providerKind === opt.id && styles.kindBtnActive]}
                    onPress={() => setProviderKind(opt.id as CommunityProviderKind)}
                  >
                    <Text style={[styles.kindBtnText, providerKind === opt.id && styles.kindBtnTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {providerKind !== 'rescue_volunteer' && (
                <CompactSelectDropdown
                  label="หมวดหมู่บริการหลัก (Rule #53 Dropdown)"
                  title="เลือกหมวดบริการ"
                  options={CATEGORY_FORM_OPTIONS}
                  value={category}
                  onSelect={(val) => setCategory(val as CommunityCategoryId)}
                />
              )}

              <Text style={styles.label}>ชื่อที่ใช้แสดงสาธารณะ *</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น ช่างเอก แอร์ศรีธาตุ"
                value={displayName}
                onChangeText={setDisplayName}
              />

              <Text style={styles.label}>เบอร์โทรศัพท์ติดต่อตรง *</Text>
              <TextInput
                style={styles.input}
                keyboardType="phone-pad"
                placeholder="08xxxxxxxx"
                value={phone}
                onChangeText={setPhone}
              />

              {providerKind !== 'rescue_volunteer' && (
                <>
                  <Text style={styles.label}>เรตราคาเริ่มต้น (บาท — กฎข้อ 14, ไม่บังคับ)</Text>
                  <View style={styles.rateRow}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      keyboardType="numeric"
                      placeholder="เช่น 300"
                      value={startingRate}
                      onChangeText={setStartingRate}
                    />
                    <TextInput
                      style={[styles.input, { width: 100 }]}
                      placeholder="ต่อ (งาน)"
                      value={rateUnit}
                      onChangeText={setRateUnit}
                    />
                  </View>
                  <Text style={styles.mutedText}>
                    หมายเหตุ: ระบบไม่แสดงเลขบัญชีธนาคาร (ข้อ 17) ให้ตกลงจ่ายกันเองเมื่อเสร็จงาน
                  </Text>
                </>
              )}

              <Text style={styles.label}>ทักษะเพิ่มเติม (คั่นด้วยลูกน้ำ)</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น ปะยางนอกสถานที่, ล้างแอร์ติดผนัง, ซ่อมท่อประปา"
                value={subSkillsText}
                onChangeText={setSubSkillsText}
              />

              <Text style={styles.label}>แนะนำตัว / ประสบการณ์</Text>
              <TextInput
                style={[styles.input, { height: 70, textAlignVertical: 'top' }]}
                multiline
                placeholder="ระบุเวลาที่สะดวกหรือเครื่องมือที่มี..."
                value={bio}
                onChangeText={setBio}
              />

              {/* Rule 18: Fixed registered base location map picker */}
              <Text style={styles.label}>ปักหมุดพื้นที่ประจำการ (ตั้งอยู่จุดไหนรับงานจุดนั้น — กฎ 18)</Text>
              <TextInput
                style={styles.input}
                placeholder="ที่อยู่ / หมู่บ้าน / ตำบล / อำเภอ"
                value={baseAddressText}
                onChangeText={setBaseAddressText}
              />
              <CustomerGoogleMapPinPicker
                lat={baseLat}
                lng={baseLng}
                addressLabel={baseAddressText}
                height={180}
                onPinChange={({ lat, lng, addressText }) => {
                  setBaseLat(lat);
                  setBaseLng(lng);
                  if (addressText) setBaseAddressText(addressText);
                }}
              />

              {/* Rule 15 & 16A KYC Uploaders */}
              {needsKycPhotos && (
                <View style={styles.kycSection}>
                  <Text style={styles.sectionTitle}>ยืนยันตัวตน KYC (กฎข้อ 15 & 16A)</Text>
                  <Text style={styles.pdpaNote}>
                    🔒 ระบบเก็บเฉพาะค่า Hash เลขบัตร 13 หลัก และ **จะลบรูปบัตรประชาชนทิ้งทันทีหลังแอดมินอนุมัติ** ตามมาตรฐาน PDPA (ข้อ 16A)
                  </Text>
                  <Text style={styles.label}>เลขบัตรประชาชน 13 หลัก (ใช้เข้ารหัส Hash ป้องกันสมัครซ้ำ)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    maxLength={13}
                    placeholder="กรอกเลข 13 หลัก"
                    value={nationalId}
                    onChangeText={setNationalId}
                  />
                  <View style={styles.uploadRow}>
                    <TouchableOpacity
                      style={styles.uploadBtn}
                      onPress={() => handleUploadDoc('id_card')}
                      disabled={saving}
                    >
                      <Text style={styles.uploadBtnText}>
                        {idCardPhotoPath ? '✅ อัปโหลดบัตร ปชช. แล้ว' : '🪪 ถ่าย/แนบรูปบัตรประชาชน'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.uploadBtn}
                      onPress={() => handleUploadDoc('selfie')}
                      disabled={saving}
                    >
                      <Text style={styles.uploadBtnText}>
                        {selfiePhotoPath ? '✅ อัปโหลดเซลฟี่แล้ว' : '🤳 เซลฟี่ใบหน้า (ไม่ต้องถือบัตร)'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* Rule 10 Conditional Training Certificate */}
              <View style={styles.kycSection}>
                <Text style={styles.label}>
                  {certRequired
                    ? 'ใบอบรม / หนังสือรับรองการทำงานที่เกี่ยวข้อง (บังคับ — กฎข้อ 10) *'
                    : 'ใบอบรม / หนังสือรับรองประสบการณ์ (ถ้ามี — ไม่บังคับ)'}
                </Text>
                <TouchableOpacity
                  style={styles.uploadBtn}
                  onPress={() => handleUploadDoc('training_cert')}
                  disabled={saving}
                >
                  <Text style={styles.uploadBtnText}>
                    {trainingCertPath
                      ? '✅ แนบใบอบรม/รับรองเรียบร้อยแล้ว'
                      : '📜 แนบภาพใบอบรมหรือหนังสือรับรอง'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Rule 24 Mandatory No-Deposit Pledge */}
              <View style={styles.pledgeBox}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.pledgeTitle}>คำมั่นกฎเหล็กห้ามเก็บเงินมัดจำ (ข้อ 24) *</Text>
                  <Text style={styles.pledgeText}>{COMMUNITY_PROVIDER_PLEDGE_TH}</Text>
                </View>
                <DumriSwitch
                  value={noDepositPledgeAccepted}
                  onValueChange={setNoDepositPledgeAccepted}
                />
              </View>

              <TouchableOpacity
                style={[styles.saveBtn, saving && { opacity: 0.6 }]}
                onPress={handleSaveProfile}
                disabled={saving}
                activeOpacity={0.85}
              >
                <Text style={styles.saveBtnText}>
                  {saving ? 'กำลังบันทึกข้อมูล...' : '💾 บันทึกโปรไฟล์และส่งตรวจสอบ'}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={Boolean(previewSosPhotoUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewSosPhotoUrl(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15,23,42,0.85)',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 14, gap: 10 }}>
            <Text style={{ fontSize: 15, color: '#0F172A', ...makeFontStyle('800') }}>
              🖼️ ภาพหลักฐานจุดเกิดเหตุ SOS
            </Text>
            {previewSosPhotoUrl ? (
              <Image
                source={{ uri: previewSosPhotoUrl }}
                style={{ width: '100%', height: 360, borderRadius: 10, backgroundColor: '#F1F5F9' }}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              onPress={() => setPreviewSosPhotoUrl(null)}
              style={{ backgroundColor: '#0F172A', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFFFFF', ...makeFontStyle('800') }}>ปิดภาพ</Text>
            </TouchableOpacity>
          </View>
        </View>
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
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { fontSize: 18, color: '#0F172A', ...makeFontStyle('800') },
  headerTitle: { fontSize: 15.5, color: '#0F172A', ...makeFontStyle('900') },
  headerSub: { fontSize: 11.5, color: '#64748B', ...makeFontStyle('500') },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 12 },
  centerBox: { paddingVertical: 40, alignItems: 'center', justifyContent: 'center' },
  loadingText: { fontSize: 13.5, color: '#64748B', textAlign: 'center', ...makeFontStyle('600') },
  statusCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 10,
  },
  statusTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusHeadline: { fontSize: 15.5, color: '#0F172A', ...makeFontStyle('900') },
  statusMeta: { fontSize: 11.5, color: '#64748B', marginTop: 2, ...makeFontStyle('600') },
  availBadge: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  availGreen: { backgroundColor: '#DCFCE7' },
  busyAmber: { backgroundColor: '#FEF3C7' },
  availBadgeText: { fontSize: 11.5, color: '#0F172A', ...makeFontStyle('800') },
  onlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  onlineTitle: { fontSize: 13, color: '#0F172A', ...makeFontStyle('800') },
  onlineSub: { fontSize: 11, color: '#64748B', marginTop: 2, ...makeFontStyle('500') },
  nomineeWarn: { fontSize: 12, color: '#B91C1C', ...makeFontStyle('700') },
  volunteerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 14,
    gap: 10,
  },
  sosItem: {
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  sosHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sosCode: { fontSize: 13.5, color: '#991B1B', ...makeFontStyle('900') },
  sosSev: { fontSize: 11, color: '#FFFFFF', backgroundColor: '#DC2626', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, ...makeFontStyle('800') },
  sosSummary: { fontSize: 13, color: '#0F172A', ...makeFontStyle('700') },
  sosAddr: { fontSize: 12, color: '#475569', ...makeFontStyle('500') },
  sosBtnRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  voiceBtn: { backgroundColor: '#0F172A', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  voiceBtnText: { fontSize: 11.5, color: '#FACC15', ...makeFontStyle('800') },
  callBtn: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  callBtnText: { fontSize: 11.5, color: '#0F172A', ...makeFontStyle('700') },
  primaryGoldBtn: { flex: 1, backgroundColor: '#FACC15', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  primaryGoldText: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('900') },
  greenBtn: { flex: 1, backgroundColor: '#16A34A', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  greenBtnText: { fontSize: 12.5, color: '#FFFFFF', ...makeFontStyle('800') },
  redOutlineBtn: { flex: 1, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#DC2626', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  redOutlineText: { fontSize: 12.5, color: '#DC2626', ...makeFontStyle('800') },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 10,
  },
  sectionTitle: { fontSize: 15, color: '#0F172A', ...makeFontStyle('900') },
  riderReuseBanner: {
    backgroundColor: '#DCFCE7',
    borderRadius: 12,
    padding: 10,
  },
  riderReuseText: { fontSize: 12, color: '#166534', lineHeight: 18, ...makeFontStyle('700') },
  label: { fontSize: 12.5, color: '#334155', marginTop: 4, ...makeFontStyle('700') },
  kindRow: { flexDirection: 'row', gap: 6 },
  kindBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  kindBtnActive: { backgroundColor: '#0F172A' },
  kindBtnText: { fontSize: 11.5, color: '#334155', ...makeFontStyle('700') },
  kindBtnTextActive: { color: '#FACC15', ...makeFontStyle('800') },
  input: {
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
  rateRow: { flexDirection: 'row', gap: 8 },
  mutedText: { fontSize: 11.5, color: '#64748B', ...makeFontStyle('500') },
  kycSection: { gap: 8, marginTop: 6 },
  pdpaNote: {
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    padding: 10,
    fontSize: 11.5,
    color: '#1E40AF',
    lineHeight: 17,
    ...makeFontStyle('700'),
  },
  uploadRow: { flexDirection: 'row', gap: 8 },
  uploadBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  uploadBtnText: { fontSize: 12, color: '#0F172A', textAlign: 'center', ...makeFontStyle('700') },
  pledgeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginTop: 6,
  },
  pledgeTitle: { fontSize: 12.5, color: '#991B1B', ...makeFontStyle('900') },
  pledgeText: { fontSize: 11.5, color: '#7F1D1D', marginTop: 2, lineHeight: 17, ...makeFontStyle('500') },
  saveBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6,
  },
  saveBtnText: { fontSize: 14, color: '#0F172A', ...makeFontStyle('900') },
});
