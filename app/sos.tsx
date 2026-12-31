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
import { useUserLocation } from '../src/utils/userLocation';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';
import { resolveGeographyFromInput } from '../src/constants/thaiGeography';
import { CompactSelectDropdown } from '../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { CustomerGoogleMapPinPicker } from '../src/components/CustomerGoogleMapPinPicker';
import { DumriSwitch } from '../src/components/DumriSwitch';
import {
  SOS_EXPAND_RADIUS_DELAY_MS,
  SOS_HOTLINES,
  SOS_INJURED_COUNT_OPTIONS,
  SOS_VEHICLE_COUNT_OPTIONS,
  canCancelSosIncident,
  validateSosSubmissionInput,
} from '../src/utils/sosIncidentRules';
import { SosService, type SosIncidentRecord } from '../src/services/sosService';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { showAlert } from '../src/utils/alert';
import { makeFontStyle } from '../src/theme/typography';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';

/**
 * Smart Staged SOS Screen (Phase 1 Accident / Rescue Volunteer Dispatch)
 * Note (Rule 39B): Police Crime reporting UI is deliberately omitted until local station
 * agreements are signed and enabled via OTA update.
 */
export default function SosEmergencyScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ incidentId?: string }>();
  const targetIncidentId = Number(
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

  const { enabled: sosEnabled, loading: flagLoading } = useFeatureFlag(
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
  const [submitting, setSubmitting] = useState(false);
  const isDispatchingRef = useRef(false);

  // New SOS Form
  const [isBystander, setIsBystander] = useState(false);
  const [description, setDescription] = useState('');
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [vehicleCount, setVehicleCount] = useState<number>(0);
  const [injuredCount, setInjuredCount] = useState<number>(0);
  const [pinLat, setPinLat] = useState(coords.lat);
  const [pinLng, setPinLng] = useState(coords.lng);
  const [pinAddr, setPinAddr] = useState(locationName);
  const hasManuallyMovedPinRef = useRef(false);
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);

  // Sync live GPS coordinates into SOS pin until user manually drags the pin
  useEffect(() => {
    if (hasManuallyMovedPinRef.current) return;
    if (Number.isFinite(coords?.lat) && Number.isFinite(coords?.lng)) {
      setPinLat(coords.lat);
      setPinLng(coords.lng);
    }
    if (locationName) {
      setPinAddr(locationName);
    }
  }, [coords?.lat, coords?.lng, locationName]);

  // Active SOS Session
  const [activeIncident, setActiveIncident] = useState<SosIncidentRecord | null>(null);
  const [viewedIncident, setViewedIncident] = useState<SosIncidentRecord | null>(null);
  const [responderName, setResponderName] = useState<string | null>(null);
  const [responderPhone, setResponderPhone] = useState<string | null>(null);
  const [nearbyVolunteers, setNearbyVolunteers] = useState<number>(0);
  const [calledResponderDirectly, setCalledResponderDirectly] = useState(false);
  const [lastGpsPingText, setLastGpsPingText] = useState<string>('');

  const loadActiveIncident = useCallback(async () => {
    if (!profile?.id || !sosEnabled) {
      setLoading(false);
      return;
    }
    try {
      const recent = await SosService.listMyRecentIncidents(profile.id);
      const openOne = recent.find((x) => ['open', 'accepted', 'arrived'].includes(x.status));
      if (openOne) {
        const detail = await SosService.getIncidentDetail(openOne.id);
        setActiveIncident(detail.incident);
        setViewedIncident(null);
        setResponderName(detail.responder_name);
        setResponderPhone(detail.responder_phone);
      } else {
        setActiveIncident(null);
        if (Number.isFinite(targetIncidentId) && targetIncidentId > 0) {
          try {
            const detail = await SosService.getIncidentDetail(targetIncidentId);
            if (detail?.incident) {
              setViewedIncident(detail.incident);
              setResponderName(detail.responder_name);
              setResponderPhone(detail.responder_phone);
            } else {
              setViewedIncident(null);
            }
          } catch {
            setViewedIncident(null);
          }
        } else {
          setViewedIncident(null);
        }
      }
    } catch {} finally {
      setLoading(false);
    }
  }, [profile?.id, sosEnabled, targetIncidentId]);

  useEffect(() => {
    loadActiveIncident();
  }, [loadActiveIncident]);

  // Rule 45: Continuous 5s Foreground GPS Heartbeat while SOS case stays active; stops immediately on close/unmount
  useEffect(() => {
    if (!activeIncident || !['open', 'accepted', 'arrived'].includes(activeIncident.status)) {
      SosService.stopSosGpsHeartbeat();
      return;
    }

    SosService.startSosGpsHeartbeat(activeIncident.id, ({ lat, lng, stopped }) => {
      if (stopped) {
        loadActiveIncident();
      } else {
        setLastGpsPingText(`${lat.toFixed(5)}, ${lng.toFixed(5)} • ${new Date().toLocaleTimeString('th-TH')}`);
      }
    });

    // Rule 33: Poll & auto-expand search radius after 2 minutes (120,000 ms)
    const pollTimer = setInterval(async () => {
      if (AppState.currentState !== 'active') return;
      try {
        const elapsedMs = Date.now() - new Date(activeIncident.created_at).getTime();
        if (activeIncident.status === 'open' && elapsedMs >= SOS_EXPAND_RADIUS_DELAY_MS) {
          const exp = await SosService.expandRadiusIfDue(activeIncident.id);
          setNearbyVolunteers(exp.nearby_online_volunteers);
        }
        const detail = await SosService.getIncidentDetail(activeIncident.id);
        setActiveIncident(detail.incident);
        setResponderName(detail.responder_name);
        setResponderPhone(detail.responder_phone);
      } catch {}
    }, 8000);

    return () => {
      clearInterval(pollTimer);
      SosService.stopSosGpsHeartbeat();
    };
  }, [activeIncident?.id, activeIncident?.status, activeIncident?.created_at, loadActiveIncident]);

  const handleCaptureOrPickPhoto = async () => {
    if (!profile?.id) return;
    const asset = await pickImageWithSourceChoice({
      title: 'แนบภาพเหตุฉุกเฉิน SOS',
      allowsEditing: false,
      quality: 0.78,
      base64: true,
    });
    if (!asset) return;
    try {
      setSubmitting(true);
      const path = await SosService.uploadSosEvidencePhoto(profile.id, asset.uri, asset.base64);
      setPhotoPath(path);
    } catch (err: any) {
      showAlert('อัปโหลดภาพไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenConfirm = () => {
    const check = validateSosSubmissionInput({
      description,
      photoPath,
      confirmed: true,
    });
    if (!check.ok) {
      showAlert('ข้อมูลไม่เพียงพอ', check.error || 'กรุณาใส่รายละเอียดหรือแนบภาพอย่างน้อย 1 อย่าง');
      return;
    }
    setConfirmModalVisible(true);
  };

  const handleConfirmDispatch = async () => {
    if (isDispatchingRef.current) return;
    const check = validateSosSubmissionInput({
      description,
      photoPath,
      confirmed: true,
    });
    if (!check.ok) {
      showAlert('ข้อมูลไม่ครบ', check.error || '');
      return;
    }
    isDispatchingRef.current = true;
    try {
      setSubmitting(true);
      setConfirmModalVisible(false);
      const pinGeo = resolveGeographyFromInput({
        address: pinAddr,
        lat: pinLat,
        lng: pinLng,
      });
      const created = await SosService.createSosIncident({
        isBystander,
        description: description.trim(),
        photoPath,
        vehicleCountEstimate: vehicleCount > 0 ? vehicleCount : null,
        injuredCountEstimate: injuredCount > 0 ? injuredCount : null,
        provinceCode: pinGeo?.province_code || geoContext?.province_code || '',
        districtCode: pinGeo?.district_code || geoContext?.district_code || '',
        addressText: pinAddr || locationName,
        lat: pinLat,
        lng: pinLng,
      });
      setNearbyVolunteers(created.nearby_online_volunteers);
      await loadActiveIncident();
    } catch (err: any) {
      showAlert('ส่ง SOS ไม่สำเร็จ', err?.message || 'กรุณาโทร 1669 หรือ 191 ทันทีหากเป็นเหตุเร่งด่วน');
    } finally {
      isDispatchingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCallResponderDirectly = async () => {
    if (!responderPhone) {
      showAlert('ไม่พบเบอร์ผู้รับเคส', 'กรุณาติดต่อสายด่วน 1669 หรือลองใหม่อีกครั้ง');
      return;
    }
    await callPhoneNumber(responderPhone, responderName || 'อาสาสมัครกู้ชีพ');
    setCalledResponderDirectly(true);
  };

  const handleCancelSos = async () => {
    if (!activeIncident) return;
    const gate = canCancelSosIncident(activeIncident.status, calledResponderDirectly);
    if (!gate.allowed) {
      showAlert('กรุณาโทรติดต่อผู้รับเคสก่อนยกเลิก (กฎข้อ 31)', gate.error || '');
      return;
    }
    try {
      setSubmitting(true);
      await SosService.cancelAfterDirectCall(
        activeIncident.id,
        calledResponderDirectly,
        'ผู้แจ้งกดยกเลิกคำร้อง'
      );
      SosService.stopSosGpsHeartbeat();
      setActiveIncident(null);
      setCalledResponderDirectly(false);
      showAlert('ยกเลิกคำร้อง SOS แล้ว', 'ระบบหยุดส่งพิกัด GPS ต่อเนื่องทันที (กฎข้อ 45)');
    } catch (err: any) {
      showAlert('ไม่สามารถยกเลิกได้', err?.message || 'กรุณาลองใหม่');
    } finally {
      setSubmitting(false);
    }
  };

  if (!flagLoading && !sosEnabled) {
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
          <Text style={[styles.headerTitle, { flex: 1 }]}>แจ้งเหตุฉุกเฉิน SOS</Text>
          <ScreenGuideHelpButton app="customer" topic="customer_sos_emergency" compact />
        </View>
        <View style={styles.centerBox}>
          <Text style={styles.lockedTitle}>ระบบ SOS กู้ชีพกำลังเตรียมเปิดให้บริการในพื้นที่ของคุณ</Text>
          <Text style={styles.lockedSub}>หากเกิดเหตุฉุกเฉินเร่งด่วน กรุณาโทรสายด่วนรัฐด้านล่างได้ทันที</Text>
          <View style={styles.hotlineRow}>
            {SOS_HOTLINES.map((h) => (
              <TouchableOpacity
                key={h.number}
                style={[styles.hotlineBtn, { backgroundColor: h.color }]}
                onPress={() => callPhoneNumber(h.number, h.labelTh)}
              >
                <Text style={styles.hotlineBtnText}>📞 {h.labelTh}</Text>
              </TouchableOpacity>
            ))}
          </View>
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
              router.push('/user-guide?app=customer&topic=customer_sos_emergency&from=inline' as any)
            }
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 13, color: '#854D0E', ...makeFontStyle('800') }}>
              📖 ดูคู่มือวิธีใช้งานระบบแจ้งเหตุฉุกเฉิน SOS
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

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
          <Text style={styles.headerTitle}>แจ้งเหตุฉุกเฉิน SOS • กู้ชีพ</Text>
          <Text style={styles.headerSub}>📍 {pinAddr || locationName}</Text>
        </View>
        <ScreenGuideHelpButton app="customer" topic="customer_sos_emergency" compact />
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
        {/* Rule 32 Always-Visible State Emergency Hotlines */}
        <View style={styles.hotlineCard}>
          <Text style={styles.sectionTitle}>สายด่วนฉุกเฉินหลัก (โทรออกได้ทันที)</Text>
          <View style={styles.hotlineRow}>
            {SOS_HOTLINES.map((h) => (
              <TouchableOpacity
                key={h.number}
                style={[styles.hotlineBtn, { backgroundColor: h.color }]}
                onPress={() => callPhoneNumber(h.number, h.labelTh)}
                activeOpacity={0.85}
              >
                <Text style={styles.hotlineBtnText}>📞 {h.number}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#DC2626" />
          </View>
        ) : activeIncident ? (
          <>
            {/* Rule 45 Foreground Service GPS Active Notification Strip */}
            <View style={styles.gpsLiveBanner}>
              <Text style={styles.gpsLiveTitle}>
                📡 กำลังแชร์พิกัด GPS ต่อเนื่องทุก 5 วินาที ({activeIncident.incident_code})
              </Text>
              <Text style={styles.gpsLiveSub}>
                หยุดส่งอัตโนมัติเมื่อเคสปิดลง • อัปเดตล่าสุด: {lastGpsPingText || 'กำลังส่งสัญญาณ...'}
              </Text>
            </View>

            <View style={styles.statusPanel}>
              <Text style={styles.activeHeadline}>
                สถานะ:{' '}
                {activeIncident.status === 'open'
                  ? '🔍 กำลังกระจายสัญญาณหาอาสากู้ชีพ...'
                  : activeIncident.status === 'accepted'
                  ? `🚑 ${responderName || 'อาสากู้ชีพ'} รับเคสแล้ว กำลังเดินทาง`
                  : '📍 อาสากู้ชีพถึงจุดเกิดเหตุแล้ว'}
              </Text>

              <Text style={styles.statusDetail}>
                รัศมีค้นหาปัจจุบัน: {(activeIncident.search_radius_meters / 1000).toFixed(0)} กม. • อาสาออนไลน์ใกล้เคียง{' '}
                {nearbyVolunteers} คน
              </Text>
              {activeIncident.expanded_at && (
                <Text style={styles.expandAlert}>
                  ⏱️ เกิน 2 นาทีแล้ว — ขยายรัศมีค้นหาเป็น 30 กม. และแจ้งศูนย์เฝ้าดู DUMRI BACK เรียบร้อย (กฎ 33)
                </Text>
              )}
              {activeIncident.ai_summary_th ? (
                <View style={styles.triageBox}>
                  <Text style={styles.triageLabel}>
                    สรุปเหตุ ({activeIncident.ai_triage_status === 'gemini_ok' ? 'AI Gemini' : 'ระบบสำรองฉุกเฉิน'}):
                  </Text>
                  <Text style={styles.triageText}>{activeIncident.ai_summary_th}</Text>
                </View>
              ) : null}

              {['accepted', 'arrived'].includes(activeIncident.status) && (
                <TouchableOpacity
                  style={styles.callResponderBtn}
                  onPress={handleCallResponderDirectly}
                >
                  <Text style={styles.callResponderText}>
                    📞 โทรตรงติดต่อผู้รับเคส ({responderName || 'อาสากู้ชีพ'})
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.cancelSosBtn}
                onPress={() => {
                  showAlert(
                    'ยืนยันยกเลิกเหตุฉุกเฉิน SOS',
                    'ต้องการยกเลิกการแจ้งเหตุ SOS รายการนี้ใช่หรือไม่?',
                    [
                      { text: 'ไม่ยกเลิก', style: 'cancel' },
                      {
                        text: 'ยืนยันยกเลิก',
                        style: 'destructive',
                        onPress: handleCancelSos,
                      },
                    ]
                  );
                }}
                disabled={submitting}
              >
                <Text style={styles.cancelSosText}>
                  {activeIncident.status === 'open'
                    ? 'ยกเลิกการแจ้งเหตุ SOS'
                    : calledResponderDirectly
                    ? 'ยืนยันยกเลิกเคส (โทรแจ้งผู้รับเคสแล้ว)'
                    : '⚠️ ยกเลิกเคส (ต้องกดโทรตรงผู้รับเคสก่อนตามข้อ 31)'}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <>
          {viewedIncident ? (
            <View style={styles.statusPanel}>
              <Text style={styles.activeHeadline}>
                สถานะเคส {viewedIncident.incident_code}:{' '}
                {viewedIncident.status === 'resolved'
                  ? '✅ ช่วยเหลือเรียบร้อยแล้ว'
                  : viewedIncident.status === 'cancelled'
                  ? 'ยกเลิกแล้ว'
                  : viewedIncident.status === 'open'
                  ? '🔍 กำลังหาอาสากู้ชีพ'
                  : viewedIncident.status === 'accepted'
                  ? `🚑 ${responderName || 'อาสากู้ชีพ'} รับเคสแล้ว`
                  : '📍 อาสากู้ชีพถึงจุดเกิดเหตุแล้ว'}
              </Text>
              <Text style={styles.statusDetail}>
                📍 {viewedIncident.address_text || '-'}
              </Text>
              {viewedIncident.ai_summary_th ? (
                <View style={styles.triageBox}>
                  <Text style={styles.triageLabel}>สรุปเหตุ:</Text>
                  <Text style={styles.triageText}>{viewedIncident.ai_summary_th}</Text>
                </View>
              ) : null}
              <TouchableOpacity
                style={styles.cancelSosBtn}
                onPress={() => setViewedIncident(null)}
              >
                <Text style={styles.cancelSosText}>ปิดสรุปเคสนี้</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={styles.formCard}>
            <Text style={styles.sectionTitle}>แจ้งเหตุอุบัติเหตุ / ขอความช่วยเหลือกู้ชีพ</Text>

            {/* Rule 36 Bystander Toggle */}
            <View style={styles.bystanderRow}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.bystanderTitle}>🤝 แจ้งเหตุแทนผู้อื่น / พบเหตุระหว่างทาง (Bystander SOS)</Text>
                <Text style={styles.bystanderSub}>ช่วยกดแจ้งเหตุแทนผู้ประสบเหตุที่ไม่สามารถใช้มือถือได้</Text>
              </View>
              <DumriSwitch value={isBystander} onValueChange={setIsBystander} />
            </View>

            <Text style={styles.label}>รายละเอียดจุดสังเกต / อาการเบื้องต้น (พิมพ์หรือถ่ายรูปอย่างน้อย 1 อย่าง) *</Text>
            <TextInput
              style={styles.textArea}
              multiline
              placeholder="เช่น รถกระบะเฉี่ยวชนรถมอเตอร์ไซค์ หน้าปากทางบ้านศรีธาตุ มีผู้บาดเจ็บ..."
              placeholderTextColor="#94A3B8"
              value={description}
              onChangeText={setDescription}
            />

            <TouchableOpacity style={styles.photoBtn} onPress={handleCaptureOrPickPhoto} disabled={submitting}>
              <Text style={styles.photoBtnText}>
                {photoPath ? '✅ แนบภาพจุดเกิดเหตุแล้ว (แตะเพื่อเปลี่ยน)' : '📷 ถ่ายภาพ / แนบรูปจุดเกิดเหตุ'}
              </Text>
            </TouchableOpacity>

            {/* Rule #53 Compact Dropdowns for Optional Major Accident Info (Rule 34) */}
            <CompactSelectDropdown
              label="จำนวนรถยนต์ที่เกี่ยวข้อง (ไม่บังคับ — Rule #53)"
              title="จำนวนรถโดยประมาณ"
              options={[...SOS_VEHICLE_COUNT_OPTIONS]}
              value={vehicleCount}
              onSelect={(v) => setVehicleCount(Number(v))}
            />

            <CompactSelectDropdown
              label="จำนวนผู้บาดเจ็บเบื้องต้น (ไม่บังคับ — Rule #53)"
              title="จำนวนผู้บาดเจ็บโดยประมาณ"
              options={[...SOS_INJURED_COUNT_OPTIONS]}
              value={injuredCount}
              onSelect={(v) => setInjuredCount(Number(v))}
            />

            <Text style={styles.label}>ตรวจสอบหมุดพิกัดเกิดเหตุ</Text>
            <CustomerGoogleMapPinPicker
              lat={pinLat}
              lng={pinLng}
              addressLabel={pinAddr}
              height={170}
              onPinChange={({ lat, lng, addressText }) => {
                hasManuallyMovedPinRef.current = true;
                setPinLat(lat);
                setPinLng(lng);
                if (addressText) setPinAddr(addressText);
              }}
            />

            <TouchableOpacity
              style={[styles.dispatchSosBtn, submitting && { opacity: 0.65 }]}
              onPress={handleOpenConfirm}
              disabled={submitting}
              activeOpacity={0.85}
            >
              <Text style={styles.dispatchSosText}>
                {submitting ? 'กำลังส่งสัญญาณ SOS...' : '🆘 แจ้งเหตุฉุกเฉิน SOS เดี๋ยวนี้'}
              </Text>
            </TouchableOpacity>
          </View>
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>

      {/* Rule 31 Pre-Dispatch Confirmation Modal */}
      <Modal
        visible={confirmModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>ยืนยันการส่งสัญญาณ SOS ฉุกเฉิน?</Text>
            <Text style={styles.confirmBody}>
              ระบบจะส่งพิกัด GPS ต่อเนื่องทุก 5 วินาทีไปยังอาสาสมัครกู้ชีพในรัศมี 10 กม. • การแจ้งเหตุเท็จมีโทษระงับบัญชีและเก็บหลักฐานส่งดำเนินคดีตามกฎหมาย (กฎข้อ 43)
            </Text>
            <View style={styles.confirmBtnRow}>
              <TouchableOpacity
                style={styles.confirmCancelBtn}
                onPress={() => setConfirmModalVisible(false)}
              >
                <Text style={styles.confirmCancelText}>ตรวจสอบอีกครั้ง</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmGoBtn} onPress={handleConfirmDispatch}>
                <Text style={styles.confirmGoText}>🆘 ยืนยันส่ง SOS ทันที</Text>
              </TouchableOpacity>
            </View>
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
  headerTitle: { fontSize: 16, color: '#DC2626', ...makeFontStyle('900') },
  headerSub: { fontSize: 11.5, color: '#64748B', ...makeFontStyle('500') },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 12 },
  centerBox: { flex: 1, justifyContent: 'center', padding: 20, gap: 12, alignItems: 'center' },
  lockedTitle: { fontSize: 16, color: '#0F172A', textAlign: 'center', ...makeFontStyle('900') },
  lockedSub: { fontSize: 13, color: '#64748B', textAlign: 'center', ...makeFontStyle('500') },
  hotlineCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 8,
  },
  hotlineRow: { flexDirection: 'row', gap: 8, width: '100%' },
  hotlineBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  hotlineBtnText: { fontSize: 13, color: '#FFFFFF', ...makeFontStyle('900') },
  gpsLiveBanner: {
    backgroundColor: '#DC2626',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  gpsLiveTitle: { fontSize: 13.5, color: '#FFFFFF', ...makeFontStyle('900') },
  gpsLiveSub: { fontSize: 11.5, color: '#FEE2E2', ...makeFontStyle('600') },
  statusPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    gap: 10,
  },
  activeHeadline: { fontSize: 16, color: '#0F172A', ...makeFontStyle('900') },
  statusDetail: { fontSize: 12.5, color: '#475569', ...makeFontStyle('600') },
  expandAlert: {
    backgroundColor: '#FEF3C7',
    color: '#92400E',
    padding: 10,
    borderRadius: 10,
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  triageBox: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, gap: 4 },
  triageLabel: { fontSize: 11.5, color: '#0F172A', ...makeFontStyle('800') },
  triageText: { fontSize: 13, color: '#334155', ...makeFontStyle('600') },
  callResponderBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  callResponderText: { fontSize: 13.5, color: '#FACC15', ...makeFontStyle('900') },
  cancelSosBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelSosText: { fontSize: 12.5, color: '#475569', ...makeFontStyle('800') },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 10,
  },
  sectionTitle: { fontSize: 15, color: '#0F172A', ...makeFontStyle('900') },
  bystanderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 12,
    padding: 10,
  },
  bystanderTitle: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('800') },
  bystanderSub: { fontSize: 11, color: '#854D0E', marginTop: 2, ...makeFontStyle('500') },
  label: { fontSize: 12.5, color: '#334155', marginTop: 4, ...makeFontStyle('700') },
  textArea: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    minHeight: 84,
    fontSize: 13.5,
    color: '#0F172A',
    textAlignVertical: 'top',
  },
  photoBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  photoBtnText: { fontSize: 13, color: '#0F172A', ...makeFontStyle('800') },
  dispatchSosBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 6,
  },
  dispatchSosText: { fontSize: 16, color: '#FFFFFF', ...makeFontStyle('900') },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  confirmCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    gap: 12,
  },
  confirmTitle: { fontSize: 17, color: '#DC2626', ...makeFontStyle('900') },
  confirmBody: { fontSize: 13, color: '#334155', lineHeight: 20, ...makeFontStyle('500') },
  confirmBtnRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  confirmCancelBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  confirmCancelText: { fontSize: 13, color: '#334155', ...makeFontStyle('800') },
  confirmGoBtn: {
    flex: 1.5,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  confirmGoText: { fontSize: 13.5, color: '#FFFFFF', ...makeFontStyle('900') },
});
