import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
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
import { useUserLocation, getFreshDeviceGps } from '../src/utils/userLocation';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';
import { resolveGeographyFromInput } from '../src/constants/thaiGeography';
import {
  COMMUNITY_NO_DEPOSIT_BANNER_TH,
  computeBlindReviewVisibility,
  getCommunityCategoryMeta,
} from '../src/utils/communityServiceRules';
import {
  CommunityService,
  type CommunityAgreementMessage,
  type CommunityAgreementRecord,
} from '../src/services/communityService';
import { SafeRemoteImage } from '../src/components/SafeRemoteImage';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { DumriSwitch } from '../src/components/DumriSwitch';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { showAlert } from '../src/utils/alert';
import { makeFontStyle } from '../src/theme/typography';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';

export default function CommunityAgreementChatScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const agreementId = Number(id || 0);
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

  const [loading, setLoading] = useState(true);
  const [agreement, setAgreement] = useState<CommunityAgreementRecord | null>(null);
  const [customerInfo, setCustomerInfo] = useState<{ id: number; full_name: string; phone: string } | null>(null);
  const [providerInfo, setProviderInfo] = useState<any>(null);
  const [messages, setMessages] = useState<CommunityAgreementMessage[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const signedUrlsRef = useRef<Record<string, string>>({});
  useEffect(() => {
    signedUrlsRef.current = signedUrls;
  }, [signedUrls]);

  const [chatInput, setChatInput] = useState('');
  const [sending, setSending] = useState(false);
  const isSendingTextRef = useRef(false);

  // Provider controls
  const [priceNoteDraft, setPriceNoteDraft] = useState('');
  const [calledBeforeTravel, setCalledBeforeTravel] = useState(false);
  const [beforePhotoPath, setBeforePhotoPath] = useState<string | null>(null);
  const [afterPhotoPath, setAfterPhotoPath] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Blind Review modal (Rule 30)
  const [reviewModalVisible, setReviewModalVisible] = useState(false);
  const [ratingInput, setRatingInput] = useState<number>(5);
  const [reviewTextInput, setReviewTextInput] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const loadAll = useCallback(async () => {
    if (!agreementId || !communityEnabled) {
      setLoading(false);
      return;
    }
    try {
      const [detail, msgs] = await Promise.all([
        CommunityService.getAgreementDetail(agreementId),
        CommunityService.listMessages(agreementId),
      ]);
      setAgreement(detail.agreement);
      setCustomerInfo(detail.customer);
      setProviderInfo(detail.provider);
      setPriceNoteDraft(detail.agreement.agreed_price_note || '');
      setCalledBeforeTravel(detail.agreement.provider_called_before_travel);
      setBeforePhotoPath(detail.agreement.before_photo_path);
      setAfterPhotoPath(detail.agreement.after_photo_path);
      setMessages(msgs);

      const pathsToSign = [
        detail.agreement.before_photo_path,
        detail.agreement.after_photo_path,
        ...msgs.map((m) => m.media_path),
      ].filter((p): p is string => Boolean(p && p.trim()));

      const allowedOwners = [
        Number(detail.agreement.customer_id),
        Number(detail.agreement.provider_user_id),
      ].filter((n) => Number.isFinite(n) && n > 0);

      for (const p of pathsToSign) {
        if (!signedUrlsRef.current[p]) {
          CommunityService.getSignedMediaUrl('community-sos-media', p, allowedOwners)
            .then((url) => {
              if (url) {
                signedUrlsRef.current = { ...signedUrlsRef.current, [p]: url };
                setSignedUrls((prev) => ({ ...prev, [p]: url }));
              }
            })
            .catch(() => {});
        }
      }
    } catch (err: any) {
      showAlert('แจ้งเตือน', err?.message || 'ไม่สามารถโหลดข้อมูลข้อตกลงได้');
    } finally {
      setLoading(false);
    }
  }, [agreementId, communityEnabled]);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void loadAll();
    }, 5000);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void loadAll();
      }
    });
    return () => {
      clearInterval(timer);
      appStateSub.remove();
    };
  }, [loadAll]);

  const isCustomer = Boolean(profile?.id && agreement?.customer_id === profile.id);
  const isProvider = Boolean(profile?.id && agreement?.provider_user_id === profile.id);

  const handleSendText = async () => {
    if (!profile?.id || !agreement || !chatInput.trim() || sending || isSendingTextRef.current) return;
    isSendingTextRef.current = true;
    try {
      setSending(true);
      await CommunityService.sendMessage({
        agreementId: agreement.id,
        senderId: profile.id,
        messageType: 'text',
        body: chatInput.trim(),
      });
      setChatInput('');
      await loadAll();
    } catch (err: any) {
      showAlert('ส่งข้อความไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      isSendingTextRef.current = false;
      setSending(false);
    }
  };

  const handlePickAndUploadPhoto = async (target: 'chat' | 'before' | 'after') => {
    if (!profile?.id || !agreement) return;
    const asset = await pickImageWithSourceChoice({
      title: 'แนบรูปหลักฐาน',
      allowsEditing: false,
      quality: 0.78,
      base64: true,
    });
    if (!asset) return;
    try {
      setActionBusy(true);
      const path = await CommunityService.uploadAgreementPhoto(
        profile.id,
        agreement.id,
        target,
        asset.uri,
        asset.base64
      );
      if (target === 'before') {
        setBeforePhotoPath(path);
      } else if (target === 'after') {
        setAfterPhotoPath(path);
      } else {
        await CommunityService.sendMessage({
          agreementId: agreement.id,
          senderId: profile.id,
          messageType: 'photo',
          body: '📷 แนบภาพประกอบ',
          mediaPath: path,
        });
      }
      await loadAll();
    } catch (err: any) {
      showAlert('อัปโหลดภาพไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAcceptJob = async () => {
    if (!agreement) return;
    try {
      setActionBusy(true);
      await CommunityService.acceptJob({
        agreementId: agreement.id,
        agreedPriceNote: priceNoteDraft,
        calledBeforeTravel,
      });
      await loadAll();
      showAlert('รับงานสำเร็จ', 'สถานะโปรไฟล์ของคุณเปลี่ยนเป็น "ไม่ว่าง (Busy)" จนกว่าจะจบงาน/รีวิว');
    } catch (err: any) {
      showAlert('ไม่สามารถรับงานได้', err?.message || 'กรุณาตรวจสอบสถานะงานเดิม');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitWorkProof = async () => {
    if (!agreement) return;
    try {
      setActionBusy(true);
      await CommunityService.submitWorkProof({
        agreementId: agreement.id,
        beforePhotoPath,
        afterPhotoPath,
        calledBeforeTravel,
      });
      await loadAll();
      showAlert('ส่งหลักฐานแล้ว', 'แจ้งลูกค้าตรวจสอบและกดรีวิวเพื่อคืนสถานะว่างให้คุณแล้ว');
    } catch (err: any) {
      showAlert('ไม่สามารถส่งหลักฐานได้', err?.message || 'กรุณาลองใหม่');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReportNoShow = async () => {
    if (!agreement) return;
    if (!calledBeforeTravel) {
      showAlert(
        'ต้องโทรยืนยันก่อนเดินทาง (กฎ 25)',
        'กรุณาเปิดสวิตช์ยืนยันว่าได้โทรนัดหมายลูกค้าก่อนออกเดินทาง และไม่สามารถติดต่อหน้างานได้จริง'
      );
      return;
    }
    try {
      setActionBusy(true);
      const gps = await getFreshDeviceGps();
      const lat = gps?.coords?.lat ?? coords.lat;
      const lng = gps?.coords?.lng ?? coords.lng;
      const res = await CommunityService.reportCustomerNoShow({
        agreementId: agreement.id,
        providerLat: lat,
        providerLng: lng,
        calledBeforeTravel: true,
        notes: 'ถึงหน้างานตามพิกัดแล้วติดต่อลูกค้าไม่ได้',
      });
      await loadAll();
      showAlert(
        res.banned_3_months ? 'บันทึกระงับบัญชีลูกค้า 3 เดือน' : 'บันทึกเตือนลูกค้าแล้ว',
        `บันทึกเตือนครั้งที่ ${res.strike_count}/3 (ระยะห่างหน้างาน ${res.distance_meters} ม.) และคืนสถานะคุณเป็น "ว่าง" แล้ว`
      );
    } catch (err: any) {
      showAlert('ไม่สามารถแจ้งเตือนได้', err?.message || 'ตรวจสอบเงื่อนไข GPS ระยะ 300 ม.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReportDeposit = async () => {
    if (!agreement) return;
    try {
      setActionBusy(true);
      await CommunityService.reportDepositViolation(agreement.id);
      await loadAll();
      showAlert(
        'ส่งรายงานกฎเหล็กข้อ 24 แล้ว',
        'ระบบส่งหลักฐานเข้าศูนย์ตรวจสอบ DUMRI BACK เพื่อดำเนินการลบบัญชีผู้ฝ่าฝืนทันที'
      );
    } catch (err: any) {
      showAlert('แจ้งไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelAgreement = () => {
    if (!agreement) return;
    const isLateCustomerCancel =
      isCustomer &&
      agreement.status === 'accepted_busy' &&
      Boolean(agreement.accepted_at) &&
      Date.now() - new Date(agreement.accepted_at!).getTime() > 10 * 60 * 1000;
    showAlert(
      'ยืนยันยกเลิกข้อตกลงงาน',
      isLateCustomerCancel
        ? 'ช่างรับงานเกิน 10 นาทีแล้ว การยกเลิกหลังช่างออกเดินทางจะนับเป็นประวัติเตือน 1 ครั้ง (ครบ 3 ครั้งระงับใช้งาน 3 เดือนตามกฎข้อ 25) ยืนยันยกเลิกใช่หรือไม่?'
        : 'ต้องการยกเลิกข้อตกลงนี้และคืนสถานะ "ว่าง" ให้ผู้ให้บริการทันทีใช่หรือไม่?',
      [
        { text: 'ไม่ยกเลิก', style: 'cancel' },
        {
          text: 'ยืนยันยกเลิกข้อตกลง',
          style: 'destructive',
          onPress: async () => {
            try {
              setActionBusy(true);
              const res = await CommunityService.cancelAgreement(
                agreement.id,
                isCustomer ? 'ลูกค้าขอยกเลิกข้อตกลงงานในห้องแชท' : 'ช่างขอยกเลิกข้อตกลงงานในห้องแชท'
              );
              await loadAll();
              showAlert(
                res.banned_3_months
                  ? 'ยกเลิกและระงับสิทธิ์ 3 เดือน'
                  : 'ยกเลิกข้อตกลงเรียบร้อยแล้ว',
                res.late_strike
                  ? `บันทึกเตือนการยกเลิกล่าช้าครั้งที่ ${res.strike_count}/3 และคืนสถานะช่างเป็น "ว่าง" แล้ว`
                  : 'ยกเลิกข้อตกลงและคืนสถานะช่างเป็น "ว่าง" เรียบร้อยแล้ว'
              );
            } catch (err: any) {
              showAlert('ยกเลิกไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
            } finally {
              setActionBusy(false);
            }
          },
        },
      ]
    );
  };

  const handleReleaseCompletedBusy = async () => {
    if (!agreement) return;
    try {
      setActionBusy(true);
      await CommunityService.releaseCompletedBusy(agreement.id);
      await loadAll();
      showAlert(
        'ปลดล็อกสถานะ "ว่าง" เรียบร้อย',
        'คุณส่งรูปหลักฐานหลังทำงานครบแล้ว ระบบเปิดให้รับงานถัดไปได้ทันทีโดยยังรอรับรีวิวจากงานนี้ได้ปกติ'
      );
    } catch (err: any) {
      showAlert('ปลดล็อกไม่สำเร็จ', err?.message || 'ต้องแนบรูปหลังทำงานและกดส่งหลักฐานจบงานก่อน');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitReview = async () => {
    if (!agreement) return;
    try {
      setSubmittingReview(true);
      const res = await CommunityService.submitBlindReview(agreement.id, ratingInput, reviewTextInput);
      setReviewModalVisible(false);
      await loadAll();
      showAlert(
        'ส่งรีวิวเรียบร้อย',
        res.provider_released_available
          ? 'ขอบคุณสำหรับการรีวิว ระบบคืนสถานะ "ว่าง" ให้ช่างเรียบร้อยแล้ว'
          : 'ส่งรีวิวลูกค้าเรียบร้อย (จะเปิดเผยพร้อมกันเมื่อทั้งสองฝ่ายรีวิวครบ)'
      );
    } catch (err: any) {
      showAlert('ส่งรีวิวไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setSubmittingReview(false);
    }
  };

  if (!flagLoading && !communityEnabled) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
            }
          >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { flex: 1 }]}>ห้องข้อตกลงบริการชุมชน</Text>
          <ScreenGuideHelpButton app="customer" topic="customer_community_services" compact />
        </View>
        <View style={styles.centerBox}>
          <Text style={styles.loadingText}>ฟีเจอร์บริการชุมชนยังไม่เปิดใช้งานในพื้นที่นี้</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (loading || !agreement) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
            }
          >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>ห้องข้อตกลงบริการชุมชน</Text>
        </View>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดห้องข้อตกลง...</Text>
        </View>
      </SafeAreaView>
    );
  }

  const counterpartName = isCustomer ? providerInfo?.display_name : customerInfo?.full_name;
  const counterpartPhone = isCustomer ? providerInfo?.phone : customerInfo?.phone;
  const blind = computeBlindReviewVisibility(
    Boolean(agreement.customer_reviewed_at),
    Boolean(agreement.provider_reviewed_at)
  );
  const myReviewed = isCustomer
    ? Boolean(agreement.customer_reviewed_at)
    : Boolean(agreement.provider_reviewed_at);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
          }
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {counterpartName || 'ห้องข้อตกลง'} • #{agreement.agreement_no}
          </Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {getCommunityCategoryMeta(agreement.category).shortLabelTh} • ค่าแพลตฟอร์ม ฿0 • {agreement.status}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="customer" topic="customer_community_services" compact />
          {counterpartPhone ? (
            <TouchableOpacity
              style={styles.headerCallBtn}
              onPress={() => callPhoneNumber(counterpartPhone, counterpartName || 'คู่สนทนา')}
            >
              <Text style={styles.headerCallText}>📞 โทรตรง</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Sticky Rule 24 Banner + Violation Report + Mutual Cancel */}
        <View style={styles.noDepositBox}>
          <Text style={styles.noDepositText}>{COMMUNITY_NO_DEPOSIT_BANNER_TH}</Text>
          {isCustomer && !agreement.deposit_violation_reported && (
            <TouchableOpacity
              style={styles.reportDepositBtn}
              onPress={() => {
                showAlert(
                  'ยืนยันแจ้งช่างเรียกเก็บมัดจำ',
                  'การแจ้งนี้จะส่งรายงานให้แอดมินตรวจสอบและอาจนำไปสู่การแบนบัญชีถาวร ยืนยันดำเนินการใช่หรือไม่?',
                  [
                    { text: 'ยกเลิก', style: 'cancel' },
                    {
                      text: 'ยืนยันรายงาน',
                      style: 'destructive',
                      onPress: handleReportDeposit,
                    },
                  ]
                );
              }}
              disabled={actionBusy}
            >
              <Text style={styles.reportDepositText}>🚨 แจ้งช่างเรียกเก็บมัดจำ (ลบบัญชี)</Text>
            </TouchableOpacity>
          )}
          {['negotiating', 'accepted_busy'].includes(agreement.status) && (
            <TouchableOpacity
              style={[styles.reportDepositBtn, { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FCA5A5' }]}
              onPress={handleCancelAgreement}
              disabled={actionBusy}
            >
              <Text style={[styles.reportDepositText, { color: '#DC2626' }]}>
                ❌ ยกเลิกข้อตกลงงานนี้ (คืนสถานะว่าง)
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Provider Execution Panel */}
        {isProvider && (
          <View style={styles.actionPanel}>
            <Text style={styles.panelTitle}>แผงดำเนินการของช่าง</Text>

            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>โทรยืนยันกับลูกค้าก่อนออกเดินทางแล้ว (กฎ 25)</Text>
              <DumriSwitch value={calledBeforeTravel} onValueChange={setCalledBeforeTravel} />
            </View>

            {agreement.status === 'negotiating' && (
              <>
                <TextInput
                  style={styles.noteInput}
                  placeholder="สรุปค่าแรง/อะไหล่ที่ตกลงกับลูกค้า..."
                  placeholderTextColor="#94A3B8"
                  value={priceNoteDraft}
                  onChangeText={setPriceNoteDraft}
                />
                <TouchableOpacity style={styles.acceptBtn} onPress={handleAcceptJob} disabled={actionBusy}>
                  <Text style={styles.acceptBtnText}>
                    ✅ กดรับงานในระบบ (สถานะเปลี่ยนเป็น "ไม่ว่าง")
                  </Text>
                </TouchableOpacity>
              </>
            )}

            {['accepted_busy', 'work_submitted'].includes(agreement.status) && (
              <View style={{ gap: 8 }}>
                <View style={styles.photoBtnRow}>
                  <TouchableOpacity
                    style={styles.photoPickBtn}
                    onPress={() => handlePickAndUploadPhoto('before')}
                    disabled={actionBusy}
                  >
                    <Text style={styles.photoPickText}>
                      {beforePhotoPath ? '✅ มีรูปก่อนทำ' : '📷 รูปก่อนทำ'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.photoPickBtn}
                    onPress={() => handlePickAndUploadPhoto('after')}
                    disabled={actionBusy}
                  >
                    <Text style={styles.photoPickText}>
                      {afterPhotoPath ? '✅ มีรูปหลังทำ' : '📷 รูปหลังทำ'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity style={styles.acceptBtn} onPress={handleSubmitWorkProof} disabled={actionBusy}>
                  <Text style={styles.acceptBtnText}>📸 ส่งหลักฐานจบงานให้ลูกค้ารีวิว</Text>
                </TouchableOpacity>

                {agreement.status === 'work_submitted' &&
                  providerInfo?.availability_status === 'busy' && (
                    <TouchableOpacity
                      style={[
                        styles.acceptBtn,
                        { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#7DD3FC' },
                      ]}
                      onPress={handleReleaseCompletedBusy}
                      disabled={actionBusy}
                    >
                      <Text style={[styles.acceptBtnText, { color: '#0369A1' }]}>
                        🔓 ปลดล็อกสถานะ "ว่าง" เพื่อรับงานถัดไป (ส่งรูปหลังทำครบแล้ว)
                      </Text>
                    </TouchableOpacity>
                  )}

                <TouchableOpacity
                  style={styles.noShowBtn}
                  onPress={() => {
                    showAlert(
                      'ยืนยันแจ้งลูกค้าไม่รับสาย/เบี้ยวงาน',
                      'ระบบจะตรวจสอบ GPS จริงและประวัติการโทรก่อนบันทึก Strike ยืนยันส่งรายงานใช่หรือไม่?',
                      [
                        { text: 'ยกเลิก', style: 'cancel' },
                        {
                          text: 'ยืนยันรายงาน',
                          style: 'destructive',
                          onPress: handleReportNoShow,
                        },
                      ]
                    );
                  }}
                  disabled={actionBusy}
                >
                  <Text style={styles.noShowBtnText}>
                    ⚠️ ถึงจุดนัดแล้วลูกค้าไม่รับสาย/เบี้ยวงาน (จับ GPS จริง)
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Before & After Photos */}
        {(beforePhotoPath || afterPhotoPath) && (
          <View style={styles.evidenceBox}>
            <Text style={styles.panelTitle}>หลักฐานภาพก่อน–หลังหน้างาน</Text>
            <View style={styles.photoBtnRow}>
              {beforePhotoPath && signedUrls[beforePhotoPath] ? (
                <SafeRemoteImage uri={signedUrls[beforePhotoPath]} style={styles.evidenceImg} />
              ) : null}
              {afterPhotoPath && signedUrls[afterPhotoPath] ? (
                <SafeRemoteImage uri={signedUrls[afterPhotoPath]} style={styles.evidenceImg} />
              ) : null}
            </View>
          </View>
        )}

        {/* Review Action + Rule 30 Blind Dual Review Box (gated until work_submitted) */}
        {['work_submitted', 'reviewed'].includes(agreement.status) && (
          <View style={styles.reviewBox}>
            <Text style={styles.panelTitle}>
              การประเมินและรีวิวสองทาง (Blind Review — ไม่มีระบบปิดงานแยก)
            </Text>
            {!myReviewed ? (
              <TouchableOpacity
                style={styles.reviewTriggerBtn}
                onPress={() => setReviewModalVisible(true)}
              >
                <Text style={styles.reviewTriggerText}>
                  {isCustomer
                    ? '⭐ ให้คะแนนรีวิวช่าง (คืนสถานะ "ว่าง" ให้ช่างทันที)'
                    : '⭐ ให้คะแนนรีวิวลูกค้า'}
                </Text>
              </TouchableOpacity>
            ) : (
              <Text style={styles.reviewedNote}>
                ✅ คุณส่งคะแนนเรียบร้อยแล้ว •{' '}
                {blind.canSeePartnerReview
                  ? `คะแนนลูกค้า: ${agreement.customer_rating}/5 | คะแนนช่าง: ${agreement.provider_rating}/5`
                  : 'รออีกฝ่ายรีวิวครบจึงเปิดเผยคะแนนพร้อมกัน (กฎข้อ 30)'}
              </Text>
            )}
          </View>
        )}

        {/* Message List */}
        {messages.map((msg) => {
          const isMine = msg.sender_id === profile?.id;
          const isSys = msg.message_type === 'system_warning';
          return (
            <View
              key={msg.id}
              style={[
                styles.msgBubble,
                isSys ? styles.msgSystem : isMine ? styles.msgMine : styles.msgOther,
              ]}
            >
              <Text style={isSys ? styles.msgSysText : styles.msgText}>{msg.body}</Text>
              {msg.media_path && signedUrls[msg.media_path] ? (
                <SafeRemoteImage uri={signedUrls[msg.media_path]} style={styles.msgPhoto} />
              ) : null}
              <Text style={styles.msgTime}>{new Date(msg.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</Text>
            </View>
          );
        })}
      </ScrollView>

      {/* Bottom Composer */}
      <View style={[styles.composer, { paddingBottom: Math.max(12, sheetBottomPad - 8) }]}>
        <TouchableOpacity
          style={styles.attachBtn}
          onPress={() => handlePickAndUploadPhoto('chat')}
          disabled={sending || actionBusy}
        >
          <Text style={styles.attachText}>📷</Text>
        </TouchableOpacity>
        <TextInput
          style={styles.composerInput}
          placeholder="พิมพ์ข้อความตกลงงาน ราคา หรือเวลานัด..."
          placeholderTextColor="#94A3B8"
          value={chatInput}
          onChangeText={setChatInput}
        />
        <TouchableOpacity
          style={styles.sendBtn}
          onPress={handleSendText}
          disabled={sending || !chatInput.trim()}
        >
          <Text style={styles.sendBtnText}>ส่ง</Text>
        </TouchableOpacity>
      </View>
      </KeyboardAvoidingView>

      {/* Rating Modal */}
      <Modal
        visible={reviewModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setReviewModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalCard, { paddingBottom: sheetBottomPad }]}>
            <Text style={styles.modalTitle}>ให้คะแนนรีวิวงาน</Text>
            <View style={styles.starRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity
                  key={star}
                  style={[styles.starBtn, ratingInput === star && styles.starBtnActive]}
                  onPress={() => setRatingInput(star)}
                >
                  <Text style={styles.starBtnText}>⭐ {star}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.modalInput}
              placeholder="เขียนความคิดเห็นเพิ่มเติม (เช่น ทำงานเรียบร้อย ราคาตรงตามตกลง)..."
              placeholderTextColor="#94A3B8"
              multiline
              value={reviewTextInput}
              onChangeText={setReviewTextInput}
            />
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setReviewModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleSubmitReview}
                disabled={submittingReview}
              >
                <Text style={styles.modalConfirmText}>
                  {submittingReview ? 'กำลังบันทึก...' : 'ส่งรีวิว'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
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
  headerTitle: { fontSize: 15, color: '#0F172A', ...makeFontStyle('800') },
  headerSub: { fontSize: 11.5, color: '#64748B', ...makeFontStyle('500') },
  headerCallBtn: { backgroundColor: '#0F172A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  headerCallText: { fontSize: 11.5, color: '#FACC15', ...makeFontStyle('800') },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { fontSize: 13, color: '#64748B', ...makeFontStyle('600') },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  noDepositBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 11,
    gap: 8,
  },
  noDepositText: { fontSize: 11.5, color: '#991B1B', lineHeight: 17, ...makeFontStyle('700') },
  reportDepositBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  reportDepositText: { fontSize: 11.5, color: '#FFFFFF', ...makeFontStyle('800') },
  actionPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 8,
  },
  panelTitle: { fontSize: 13.5, color: '#0F172A', ...makeFontStyle('800') },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  switchLabel: { flex: 1, fontSize: 12, color: '#334155', ...makeFontStyle('600') },
  noteInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },
  acceptBtn: { backgroundColor: '#FACC15', borderRadius: 10, paddingVertical: 11, alignItems: 'center' },
  acceptBtnText: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('900') },
  photoBtnRow: { flexDirection: 'row', gap: 8 },
  photoPickBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  photoPickText: { fontSize: 12, color: '#0F172A', ...makeFontStyle('700') },
  noShowBtn: { backgroundColor: '#FEF3C7', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  noShowBtnText: { fontSize: 12, color: '#B45309', ...makeFontStyle('800') },
  evidenceBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 8,
  },
  evidenceImg: { flex: 1, height: 120, borderRadius: 10 },
  reviewBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 12,
    gap: 8,
  },
  reviewTriggerBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  reviewTriggerText: { fontSize: 12.5, color: '#FACC15', ...makeFontStyle('800') },
  reviewedNote: { fontSize: 12, color: '#15803D', lineHeight: 18, ...makeFontStyle('700') },
  msgBubble: { borderRadius: 14, padding: 11, maxWidth: '88%', gap: 4 },
  msgMine: { alignSelf: 'flex-end', backgroundColor: '#FEF9C3', borderWidth: 1, borderColor: '#FDE047' },
  msgOther: { alignSelf: 'flex-start', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' },
  msgSystem: { alignSelf: 'stretch', maxWidth: '100%', backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE' },
  msgText: { fontSize: 13, color: '#0F172A', lineHeight: 19, ...makeFontStyle('500') },
  msgSysText: { fontSize: 12, color: '#1E40AF', lineHeight: 18, ...makeFontStyle('700') },
  msgPhoto: { width: 180, height: 140, borderRadius: 10, marginTop: 4 },
  msgTime: { fontSize: 10, color: '#64748B', alignSelf: 'flex-end' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingTop: 10,
    gap: 8,
  },
  attachBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachText: { fontSize: 18 },
  composerInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 13.5,
    color: '#0F172A',
  },
  sendBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 18,
  },
  sendBtnText: { fontSize: 13, color: '#FACC15', ...makeFontStyle('800') },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, gap: 10 },
  modalTitle: { fontSize: 17, color: '#0F172A', ...makeFontStyle('900') },
  starRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  starBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  starBtnActive: { backgroundColor: '#FEF9C3', borderColor: '#FACC15' },
  starBtnText: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('800') },
  modalInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    minHeight: 80,
    fontSize: 13.5,
    color: '#0F172A',
    textAlignVertical: 'top',
  },
  modalBtnRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  modalCancelBtn: { flex: 1, backgroundColor: '#F1F5F9', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  modalCancelText: { fontSize: 13.5, color: '#334155', ...makeFontStyle('800') },
  modalConfirmBtn: { flex: 2, backgroundColor: '#FACC15', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  modalConfirmText: { fontSize: 13.5, color: '#0F172A', ...makeFontStyle('900') },
});
