import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
  Image,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import {
  IMAGE_UPLOAD_SPECS,
  type ImageCompressionPreset,
} from '../../src/utils/imageCompression';
import { useAuth, type OAuthProviderKey } from '../../src/context/AuthContext';
import { TabIcon } from '../../src/components/TabIcon';
import { BankLogo } from '../../src/components/BankLogo';
import { BankSelectDropdown } from '../../src/components/BankSelectDropdown';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { detectCurrentLocation } from '../../src/utils/userLocation';
import { RiderRegistrationService } from '../../src/services/riderRegistrationService';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { isMaskedNationalId } from '../../src/utils/kycStoragePath';
import { VehicleSelectAutocomplete } from '../../src/components/VehicleSelectAutocomplete';
import { PartnerHelpGuideModal } from '../../src/components/PartnerHelpGuideModal';
import { getSignupClaimHighlights } from '../../src/constants/partnerHelpGuide';
import { resolveGeographyFromInput } from '../../src/constants/thaiGeography';
import { isRoleAllowedInCurrentApp } from '../../src/config/appVariant';

export interface BankOption {
  id: string;
  name: string;
  shortName: string;
}

const BANK_OPTIONS: BankOption[] = [
  { id: 'KBANK', name: 'กสิกรไทย (KBANK)', shortName: 'กสิกร' },
  { id: 'SCB', name: 'ไทยพาณิชย์ (SCB)', shortName: 'ไทยพาณิชย์' },
  { id: 'KTB', name: 'กรุงไทย (KTB)', shortName: 'กรุงไทย' },
  { id: 'BBL', name: 'กรุงเทพ (BBL)', shortName: 'กรุงเทพ' },
  { id: 'BAY', name: 'กรุงศรีอยุธยา (BAY)', shortName: 'กรุงศรี' },
  { id: 'TTB', name: 'ทีเอ็มบีธนชาต (TTB)', shortName: 'ทีทีบี ทหารไทย ธนชาต' },
  { id: 'GSB', name: 'ออมสิน (GSB)', shortName: 'ออมสิน' },
  { id: 'BAAC', name: 'ธ.ก.ส. (BAAC)', shortName: 'ธกส เพื่อการเกษตรและสหกรณ์การเกษตร' },
  { id: 'GHB', name: 'ธอส. (GHB)', shortName: 'ธอส อาคารสงเคราะห์' },
  { id: 'UOB', name: 'ยูโอบี (UOB)', shortName: 'ยูโอบี' },
  { id: 'CIMBT', name: 'ซีไอเอ็มบี ไทย (CIMBT)', shortName: 'ซีไอเอ็มบี' },
  { id: 'KKP', name: 'เกียรตินาคินภัทร (KKP)', shortName: 'เกียรตินาคิน' },
  { id: 'IBANK', name: 'อิสลามแห่งประเทศไทย (iBank)', shortName: 'อิสลาม' },
  { id: 'PROMPTPAY', name: 'พร้อมเพย์ (PromptPay)', shortName: 'พร้อมเพย์' },
];

const VEHICLE_TYPES = [
  { id: 'motorcycle', name: 'รถจักรยานยนต์', desc: 'คล่องตัว รับงานส่งอาหาร/พัสดุรวดเร็ว' },
  { id: 'car', name: 'รถยนต์', desc: 'สำหรับงานเรียกรถ หรือพัสดุชิ้นใหญ่' },
  { id: 'dual', name: 'มีรถทั้งสองแบบ (2 คัน)', desc: 'มีทั้งมอไซค์และรถยนต์ สลับขับได้ใน 1 วินาที' },
];

const DELIVERY_ZONES = [
  { id: 2, name: 'โซนท่าคันโท', desc: 'พื้นที่เขตอำเภอท่าคันโทและชุมชนใกล้เคียง' },
  { id: 3, name: 'โซนศรีธาตุ', desc: 'พื้นที่เขตอำเภอศรีธาตุและตลาดชุมชน' },
];

/**
 * Match actual Thai district & province across all 77 provinces / 930 districts based on GPS coordinates
 */
export function matchZoneFromGps(lat: number, lng: number, addressHint?: string): { id: number | null; name: string } {
  const geo = resolveGeographyFromInput({
    lat,
    lng,
    address: addressHint || null,
  });
  if (geo.district_name || geo.province_name) {
    const isBkk = geo.province_code === '10' || geo.province_name === 'กรุงเทพมหานคร';
    const distPart = geo.district_name
      ? isBkk
        ? geo.district_name.startsWith('เขต')
          ? geo.district_name
          : `เขต${geo.district_name}`
        : `อ.${geo.district_name}`
      : '';
    const provPart = geo.province_name
      ? isBkk
        ? 'กรุงเทพมหานคร'
        : `จ.${geo.province_name}`
      : '';
    return {
      id: geo.zone_id ?? null,
      name: [distPart, provPart].filter(Boolean).join(' '),
    };
  }
  return {
    id: null,
    name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
  };
}

export default function RiderRegisterScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string | string[] }>();
  const rawMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const {
    profile,
    session,
    refreshProfile,
    registerCustomUser,
    signInWithOAuthProvider,
    signInWithApple,
    canShowAppleAuth,
    canShowGoogleAuth,
  } = useAuth();

  useEffect(() => {
    if (!isRoleAllowedInCurrentApp('rider')) {
      router.replace('/(auth)/login');
    }
  }, [router]);

  const isOAuthLinked = Boolean(
    session?.access_token &&
      !session.access_token.startsWith('token-') &&
      profile &&
      profile.id > 0 &&
      profile.role === 'rider'
  );
  const [oauthConnecting, setOauthConnecting] = useState<OAuthProviderKey | 'apple' | null>(null);

  // Section 1: Account & Personal Info
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Pre-fill name, email & real phone from current profile (supports multi-role registration with same phone!)
  // Note: NEVER auto-fill bankAccountName with applicant name (bank holder may be a different person)
  useEffect(() => {
    if (!profile) return;
    if (profile.full_name) {
      setFullName((curr) => curr || profile.full_name);
    }
    if (profile.email) {
      setEmail((curr) => curr || profile.email || '');
    }
    if (profile.phone && /^[0-9]{9,15}$/.test(profile.phone)) {
      setPhone((curr) => curr || profile.phone);
    }
  }, [profile]);

  const handleConnectSocialAccount = async (provider: OAuthProviderKey) => {
    if (submitting || oauthConnecting) return;
    const providerLabel = 'Google';
    setOauthConnecting(provider);
    try {
      await AsyncStorage.setItem('dumri_oauth_return_route', '/(auth)/rider-register');
      await signInWithOAuthProvider(provider, 'rider');
    } catch (err: any) {
      showAlert(
        `เชื่อมต่อบัญชี ${providerLabel}`,
        err?.message || `ไม่สามารถเชื่อมต่อบัญชี ${providerLabel} ได้ในขณะนี้`
      );
    } finally {
      await AsyncStorage.removeItem('dumri_oauth_return_route').catch(() => {});
      setOauthConnecting(null);
    }
  };

  const handleConnectAppleAccount = async () => {
    if (submitting || oauthConnecting) return;
    setOauthConnecting('apple');
    try {
      await AsyncStorage.setItem('dumri_oauth_return_route', '/(auth)/rider-register');
      await signInWithApple('rider');
    } catch (err: any) {
      showAlert(
        'เชื่อมต่อบัญชี Apple',
        err?.message || 'ไม่สามารถเชื่อมต่อบัญชี Apple ID ได้ในขณะนี้'
      );
    } finally {
      await AsyncStorage.removeItem('dumri_oauth_return_route').catch(() => {});
      setOauthConnecting(null);
    }
  };

  // Section 2: Identification & Driver License (บังคับต้องมีใบขับขี่)
  const [nationalId, setNationalId] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [driverLicensePhoto, setDriverLicensePhoto] = useState<string | null>(null);
  const [idCardPhoto, setIdCardPhoto] = useState<string | null>(null);

  // Section 3: GPS Location & Delivery Zone (Start empty until live GPS is detected)
  const [gpsLat, setGpsLat] = useState<string>('');
  const [gpsLng, setGpsLng] = useState<string>('');
  const [gpsAddress, setGpsAddress] = useState<string>('');
  const [fetchingGps, setFetchingGps] = useState<boolean>(false);
  const [detectedZoneName, setDetectedZoneName] = useState<string>('');
  const [gpsDetected, setGpsDetected] = useState<boolean>(false);

  const [vehicleType, setVehicleType] = useState<'motorcycle' | 'car' | 'dual'>('motorcycle');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [zoneId, setZoneId] = useState<number | null>(null);
  const [vehiclePhoto, setVehiclePhoto] = useState<string | null>(null);

  // Dual Vehicle states (มีรถทั้ง 2 คัน — start empty, zero mock pre-fills)
  const [motoPlate, setMotoPlate] = useState('');
  const [motoModel, setMotoModel] = useState('');
  const [motoPhoto, setMotoPhoto] = useState<string | null>(null);
  const [motoLicenseNo, setMotoLicenseNo] = useState('');
  const [motoLicensePhoto, setMotoLicensePhoto] = useState<string | null>(null);

  const [carPlate, setCarPlate] = useState('');
  const [carModel, setCarModel] = useState('');
  const [carPhoto, setCarPhoto] = useState<string | null>(null);
  const [carLicenseNo, setCarLicenseNo] = useState('');
  const [carLicensePhoto, setCarLicensePhoto] = useState<string | null>(null);

  // Section 4: Bank Account for Payouts
  const [selectedBank, setSelectedBank] = useState(BANK_OPTIONS[0].name);
  const [bankSearch, setBankSearch] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [passbookPhoto, setPassbookPhoto] = useState<string | null>(null);

  // Section 5: Agreement
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [helpGuideVisible, setHelpGuideVisible] = useState(false);

  // UI State
  const [submitting, setSubmitting] = useState(false);
  const isSubmittingRegRef = useRef(false);
  const [revisionReason, setRevisionReason] = useState<string | null>(null);
  const isEditMode = rawMode === 'edit' || Boolean(revisionReason);
  const prefilledRiderRef = useRef(false);

  // Prefill existing rider application data + admin revision reason when returning from pending-approval.tsx
  useEffect(() => {
    if (!isOAuthLinked || !profile?.id || prefilledRiderRef.current) return;
    prefilledRiderRef.current = true;
    let active = true;
    (async () => {
      try {
        const [{ data: statusData }, { data: rpRow }] = await Promise.all([
          supabase.rpc('fn_my_application_status'),
          supabase
            .from('rider_profiles')
            .select(
              'national_id, license_no, vehicle_type, vehicle_plate, vehicle_model, zone_id, bank_name, bank_account, bank_account_name, id_card_photo_url, driver_license_photo_url, vehicle_photo_url, passbook_photo_url, motorcycle_plate, motorcycle_model, motorcycle_photo_url, motorcycle_license_no, motorcycle_license_photo_url, car_plate, car_model, car_photo_url, car_license_no, car_license_photo_url'
            )
            .eq('user_id', profile.id)
            .maybeSingle(),
        ]);
        if (!active) return;
        const stRow = Array.isArray(statusData) ? statusData[0] : statusData;
        if (stRow?.application_revision_reason) {
          setRevisionReason(String(stRow.application_revision_reason));
        }
        if (rpRow) {
          const isShellPlaceholder = (val?: string | null) => {
            const s = String(val || '').trim();
            return (
              !s ||
              /^0{10,}$/.test(s) ||
              s.startsWith('รอระบุ')
            );
          };
          if (!isShellPlaceholder(rpRow.national_id)) {
            setNationalId((prev) => prev || String(rpRow.national_id));
          }
          if (!isShellPlaceholder(rpRow.license_no)) {
            setLicenseNo((prev) => prev || String(rpRow.license_no));
          }
          if (rpRow.vehicle_type === 'motorcycle' || rpRow.vehicle_type === 'car' || rpRow.vehicle_type === 'dual') {
            setVehicleType(rpRow.vehicle_type);
          }
          if (!isShellPlaceholder(rpRow.vehicle_plate)) {
            setVehiclePlate((prev) => prev || String(rpRow.vehicle_plate));
          }
          if (!isShellPlaceholder(rpRow.vehicle_model)) {
            setVehicleModel((prev) => prev || String(rpRow.vehicle_model));
          }
          if (!isShellPlaceholder(rpRow.motorcycle_plate)) {
            setMotoPlate((prev) => prev || String(rpRow.motorcycle_plate));
          }
          if (!isShellPlaceholder(rpRow.motorcycle_model)) {
            setMotoModel((prev) => prev || String(rpRow.motorcycle_model));
          }
          if (!isShellPlaceholder(rpRow.motorcycle_license_no)) {
            setMotoLicenseNo((prev) => prev || String(rpRow.motorcycle_license_no));
          }
          if (!isShellPlaceholder(rpRow.car_plate)) {
            setCarPlate((prev) => prev || String(rpRow.car_plate));
          }
          if (!isShellPlaceholder(rpRow.car_model)) {
            setCarModel((prev) => prev || String(rpRow.car_model));
          }
          if (!isShellPlaceholder(rpRow.car_license_no)) {
            setCarLicenseNo((prev) => prev || String(rpRow.car_license_no));
          }
          if (Number(rpRow.zone_id) > 0) setZoneId(Number(rpRow.zone_id));
          if (!isShellPlaceholder(rpRow.bank_name)) {
            setSelectedBank(String(rpRow.bank_name));
          }
          if (!isShellPlaceholder(rpRow.bank_account)) {
            setBankAccount((prev) => prev || String(rpRow.bank_account));
          }
          if (!isShellPlaceholder(rpRow.bank_account_name)) {
            setBankAccountName((prev) => prev || String(rpRow.bank_account_name));
          }

          const signOrKeep = async (raw?: string | null) => {
            if (!raw) return '';
            const signed = await StorageUploadService.resolveKycPhotoUrl(String(raw), 3600);
            return signed || String(raw);
          };
          const [
            resolvedIdCard,
            resolvedLicense,
            resolvedVehicle,
            resolvedPassbook,
            resolvedMotoPhoto,
            resolvedMotoLicense,
            resolvedCarPhoto,
            resolvedCarLicense,
          ] = await Promise.all([
            signOrKeep(rpRow.id_card_photo_url),
            signOrKeep(rpRow.driver_license_photo_url),
            signOrKeep(rpRow.vehicle_photo_url),
            signOrKeep(rpRow.passbook_photo_url),
            signOrKeep(rpRow.motorcycle_photo_url),
            signOrKeep(rpRow.motorcycle_license_photo_url),
            signOrKeep(rpRow.car_photo_url),
            signOrKeep(rpRow.car_license_photo_url),
          ]);
          if (!active) return;
          if (resolvedIdCard) setIdCardPhoto((prev) => prev || resolvedIdCard);
          if (resolvedLicense) setDriverLicensePhoto((prev) => prev || resolvedLicense);
          if (resolvedVehicle) setVehiclePhoto((prev) => prev || resolvedVehicle);
          if (resolvedPassbook) setPassbookPhoto((prev) => prev || resolvedPassbook);
          if (resolvedMotoPhoto) setMotoPhoto((prev) => prev || resolvedMotoPhoto);
          if (resolvedMotoLicense) setMotoLicensePhoto((prev) => prev || resolvedMotoLicense);
          if (resolvedCarPhoto) setCarPhoto((prev) => prev || resolvedCarPhoto);
          if (resolvedCarLicense) setCarLicensePhoto((prev) => prev || resolvedCarLicense);
        }
      } catch (prefillErr) {
        console.warn('Rider revision prefill note:', prefillErr);
      }
    })();
    return () => {
      active = false;
    };
  }, [isOAuthLinked, profile?.id]);

  // Automatic GPS Detection on Mount (จับตำแหน่งที่อยู่ตาม GPS ก่อน)
  useEffect(() => {
    handleAutoDetectGps();
  }, []);

  const handleAutoDetectGps = async () => {
    try {
      setFetchingGps(true);
      const loc = await detectCurrentLocation();
      if (loc && loc.coords) {
        const resolvedAddr = loc.locationName || `${loc.coords.lat.toFixed(5)}, ${loc.coords.lng.toFixed(5)}`;
        setGpsLat(loc.coords.lat.toFixed(6));
        setGpsLng(loc.coords.lng.toFixed(6));
        setGpsAddress(resolvedAddr);
        const matched = matchZoneFromGps(loc.coords.lat, loc.coords.lng, resolvedAddr);
        setZoneId(matched.id);
        setDetectedZoneName(matched.name);
        setGpsDetected(true);
      }
    } catch (err) {
      console.warn('GPS auto-detect fallback:', err);
    } finally {
      setFetchingGps(false);
    }
  };

  const handleRefreshGpsManual = async () => {
    try {
      setFetchingGps(true);
      const loc = await detectCurrentLocation(true);
      if (loc && loc.coords) {
        setGpsLat(loc.coords.lat.toFixed(6));
        setGpsLng(loc.coords.lng.toFixed(6));
        const resolvedAddr = loc.locationName || `${loc.coords.lat.toFixed(5)}, ${loc.coords.lng.toFixed(5)}`;
        setGpsAddress(resolvedAddr);
        const matched = matchZoneFromGps(loc.coords.lat, loc.coords.lng, resolvedAddr);
        setZoneId(matched.id);
        setDetectedZoneName(matched.name);
        setGpsDetected(true);
        showAlert(
          'ตรวจจับพิกัด GPS สำเร็จ',
          `พิกัด: ${loc.coords.lat.toFixed(4)}, ${loc.coords.lng.toFixed(4)}\nตำแหน่ง: ${resolvedAddr}\nพื้นที่ตามพิกัด: ${matched.name} (วิ่งรับงานได้ทุกโซนทั่วประเทศ)`
        );
      }
    } catch {
      showAlert('ข้อผิดพลาด', 'ไม่สามารถดึงพิกัดได้ กรุณาเปิดระบบระบุตำแหน่ง GPS บนอุปกรณ์');
    } finally {
      setFetchingGps(false);
    }
  };

  const filteredBanks = BANK_OPTIONS.filter((b) => {
    if (!bankSearch.trim()) return true;
    const query = bankSearch.toLowerCase().trim();
    return (
      b.name.toLowerCase().includes(query) ||
      b.id.toLowerCase().includes(query) ||
      b.shortName.toLowerCase().includes(query)
    );
  });

  const showAlert = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      window.alert(`${title}\n\n${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  const pickRiderDocImage = async (
    title: string,
    preset: ImageCompressionPreset,
    onPicked: (uri: string) => void
  ) => {
    try {
      const asset = await pickImageWithSourceChoice({
        title,
        allowsEditing: true,
        aspect: [4, 3],
        preset,
      });
      if (asset?.uri) {
        onPicked(asset.uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  // Upload Driver's License (บังคับต้องมี)
  const handlePickDriverLicenseImage = () =>
    pickRiderDocImage('รูปถ่ายใบอนุญาตขับขี่', 'kyc', (uri) => setDriverLicensePhoto(uri));

  // Upload ID Card
  const handlePickIdCardImage = () =>
    pickRiderDocImage('รูปถ่ายบัตรประชาชน', 'kyc', (uri) => setIdCardPhoto(uri));

  // Upload Vehicle Photo
  const handlePickVehicleImage = () =>
    pickRiderDocImage('รูปถ่ายยานพาหนะ', 'vehicle', (uri) => setVehiclePhoto(uri));

  // Upload Passbook Photo (หน้าสมุดบัญชี)
  const handlePickPassbookImage = () =>
    pickRiderDocImage('รูปถ่ายหน้าสมุดบัญชีธนาคาร', 'kyc', (uri) => setPassbookPhoto(uri));

  // Upload Dual: Motorcycle License
  const handlePickMotoLicenseImage = () =>
    pickRiderDocImage('รูปถ่ายใบขับขี่รถจักรยานยนต์', 'kyc', (uri) => setMotoLicensePhoto(uri));

  // Upload Dual: Car License
  const handlePickCarLicenseImage = () =>
    pickRiderDocImage('รูปถ่ายใบขับขี่รถยนต์', 'kyc', (uri) => setCarLicensePhoto(uri));

  // Upload Dual: Motorcycle Vehicle Photo
  const handlePickMotoVehicleImage = () =>
    pickRiderDocImage('รูปถ่ายรถจักรยานยนต์', 'vehicle', (uri) => setMotoPhoto(uri));

  // Upload Dual: Car Vehicle Photo
  const handlePickCarVehicleImage = () =>
    pickRiderDocImage('รูปถ่ายรถยนต์', 'vehicle', (uri) => setCarPhoto(uri));

  const handleRegister = async () => {
    if (isSubmittingRegRef.current) return;
    // 1. Personal & Phone Validation
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุลจริงตามบัตรประชาชน');
      return;
    }

    const cleanPhone = phone.trim().replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลัก');
      return;
    }

    if (!isOAuthLinked) {
      if (!password.trim() || password.trim().length < 6) {
        showAlert('รหัสผ่านไม่ถูกต้อง', 'กรุณากำหนดรหัสผ่านอย่างน้อย 6 ตัวอักษรเพื่อความปลอดภัยของบัญชีไรเดอร์');
        return;
      }

      if (password.trim() !== confirmPassword.trim()) {
        showAlert('รหัสผ่านไม่ตรงกัน', 'กรุณากรอกรหัสผ่านและยืนยันรหัสผ่านให้ตรงกัน');
        return;
      }
    }

    // 2. National ID (13 digits, or preserved masked ID when revising existing pending profile)
    const isPreservedMaskedId = isOAuthLinked && isMaskedNationalId(nationalId);
    const cleanNationalId = nationalId.trim().replace(/[^0-9]/g, '');
    if (!isPreservedMaskedId && (!cleanNationalId || cleanNationalId.length !== 13)) {
      showAlert('เลขบัตรประชาชนไม่ถูกต้อง', 'กรุณาระบุเลขประจำตัวประชาชน 13 หลักให้ครบถ้วน');
      return;
    }

    const isDual = vehicleType === 'dual';

    // 3. Driver's License & Vehicle Validation
    if (isDual) {
      if (!motoLicenseNo.trim() || !motoLicensePhoto) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่และแนบรูปถ่ายใบขับขี่รถจักรยานยนต์');
        return;
      }
      if (!carLicenseNo.trim() || !carLicensePhoto) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่และแนบรูปถ่ายใบขับขี่รถยนต์');
        return;
      }
      if (!motoPlate.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุหมายเลขทะเบียนรถจักรยานยนต์ (เช่น 1กข-9999 อุดรธานี)');
        return;
      }
      if (!carPlate.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุหมายเลขทะเบียนรถยนต์ (เช่น กข-1234 กาฬสินธุ์)');
        return;
      }
    } else {
      if (!licenseNo.trim()) {
        showAlert(
          'ยังไม่ได้ระบุเลขที่ใบขับขี่',
          'กรุณาระบุเลขที่ใบอนุญาตขับขี่ (ผู้สมัครไรเดอร์ทุกคนต้องมีใบขับขี่ที่ถูกต้องและยังไม่หมดอายุ)'
        );
        return;
      }

      if (!driverLicensePhoto) {
        showAlert(
          'บังคับแนบรูปถ่ายใบขับขี่',
          'ผู้สมัครเป็นไรเดอร์ส่งอาหารทุกคนต้องมีและอัปโหลดรูปถ่ายใบอนุญาตขับขี่ที่ยังไม่หมดอายุเท่านั้น เพื่อความปลอดภัยของผู้บริโภคและเป็นไปตามข้อกำหนดกฎหมาย'
        );
        return;
      }

      // 4. Vehicle & Plate Validation
      if (!vehiclePlate.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุหมายเลขทะเบียนรถและจังหวัด (เช่น 1กข-9999 อุดรธานี)');
        return;
      }
    }

    // 5. Bank Account Validation
    if (!bankAccount.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินโอนค่ารอบ');
      return;
    }

    if (!bankAccountName.trim()) {
      showAlert(
        'ข้อมูลไม่ครบถ้วน',
        'กรุณาระบุชื่อเจ้าของบัญชีธนาคารตามหน้าสมุดบัญชี (สามารถเป็นคนละชื่อกับผู้สมัครได้)'
      );
      return;
    }

    // 6. Terms Agreement
    if (!agreedTerms) {
      showAlert('ยังไม่ยอมรับสัญญา', 'กรุณากดติ๊กยอมรับสัญญาข้อตกลงการเป็นไรเดอร์พาร์ทเนอร์ก่อนดำเนินการ');
      return;
    }

    isSubmittingRegRef.current = true;
    try {
      setSubmitting(true);

      let resolvedUserId = isOAuthLinked ? profile?.id : undefined;
      let resolvedAuthUid: string | undefined = isOAuthLinked
        ? (session?.user?.id || profile?.auth_uid || undefined)
        : undefined;

      if (!isOAuthLinked) {
        const createdUser = await registerCustomUser({
          fullName: fullName.trim(),
          phone: cleanPhone,
          email: email.trim() || undefined,
          password: password.trim(),
          role: 'rider',
        });
        resolvedUserId = createdUser.id;
        resolvedAuthUid = createdUser.auth_uid || undefined;
      }

      const result = await RiderRegistrationService.registerRider({
        existingUserId: resolvedUserId,
        existingAuthUid: resolvedAuthUid,
        fullName: fullName.trim(),
        phone: cleanPhone,
        email: email.trim() || undefined,
        password: isOAuthLinked ? undefined : (password || undefined),
        nationalId: isPreservedMaskedId ? nationalId.trim() : cleanNationalId,
        licenseNo: isDual ? motoLicenseNo.trim() : licenseNo.trim(),
        vehicleType,
        vehiclePlate: isDual ? motoPlate.trim() : vehiclePlate.trim(),
        vehicleModel: isDual
          ? motoModel.trim() || 'รถจักรยานยนต์'
          : vehicleModel.trim() || (vehicleType === 'car' ? 'รถยนต์' : 'รถจักรยานยนต์'),
        zoneId: null,
        zoneName: 'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)',
        gpsLat: parseFloat(gpsLat) || undefined,
        gpsLng: parseFloat(gpsLng) || undefined,
        detectedAddress: gpsAddress,
        bankName: selectedBank,
        bankAccount: bankAccount.trim(),
        bankAccountName: bankAccountName.trim(),
        agreedTerms: true,
        driverLicensePhotoUri: isDual ? (motoLicensePhoto || '') : (driverLicensePhoto || ''),
        idCardPhotoUri: idCardPhoto || undefined,
        vehiclePhotoUri: isDual ? (motoPhoto || undefined) : (vehiclePhoto || undefined),
        passbookPhotoUri: passbookPhoto || undefined,

        // Dual fields
        motorcyclePlate: isDual ? motoPlate.trim() : undefined,
        motorcycleModel: isDual ? motoModel.trim() : undefined,
        motorcyclePhotoUri: isDual ? (motoPhoto || undefined) : undefined,
        motorcycleLicenseNo: isDual ? motoLicenseNo.trim() : undefined,
        motorcycleLicensePhotoUri: isDual ? (motoLicensePhoto || undefined) : undefined,
        carPlate: isDual ? carPlate.trim() : undefined,
        carModel: isDual ? carModel.trim() : undefined,
        carPhotoUri: isDual ? (carPhoto || undefined) : undefined,
        carLicenseNo: isDual ? carLicenseNo.trim() : undefined,
        carLicensePhotoUri: isDual ? (carLicensePhoto || undefined) : undefined,
      });

      if (refreshProfile) {
        await refreshProfile();
      }

      const successTitle = isEditMode
        ? 'ส่งเอกสารแก้ไขไรเดอร์เรียบร้อย'
        : 'ส่งใบสมัครไรเดอร์เรียบร้อย';
      const displayLicense = isDual ? motoLicenseNo.trim() : licenseNo.trim();
      const displayGps = gpsLat && gpsLng ? `${gpsLat}, ${gpsLng}` : 'ยังไม่ได้จับพิกัด';
      const successMsg = `ระบบส่งข้อมูลและแจ้งเตือนไปยังทีมผู้ดูแลระบบ (Admin) เพื่อตรวจสอบและอนุมัติแล้ว\n\nผู้สมัคร: ${result.userProfile.full_name}\nใบขับขี่: ${displayLicense} (แนบรูปเรียบร้อย)\nสิทธิ์การวิ่งงาน: ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)\nพิกัด GPS จุดเริ่มต้น: ${displayGps}\n\nเมื่อแอดมินอนุมัติแล้ว คุณสามารถเข้าสู่ระบบและเริ่มเปิดรับงานได้ทันทีครับ`;

      if (Platform.OS === 'web') {
        window.alert(`${successTitle}\n\n${successMsg}`);
        router.replace('/pending-approval');
      } else {
        Alert.alert(successTitle, successMsg, [
          {
            text: 'ดูสถานะการอนุมัติ',
            onPress: () => router.replace('/pending-approval'),
          },
        ]);
      }
    } catch (err: any) {
      showAlert('การสมัครไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการลงทะเบียน กรุณาลองใหม่อีกครั้ง');
    } finally {
      isSubmittingRegRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isRoleAllowedInCurrentApp('rider')) {
    return null;
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Header Navbar */}
      <View style={styles.navbar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else if (isEditMode || isOAuthLinked) {
              router.replace('/pending-approval');
            } else {
              router.replace('/(auth)/login');
            }
          }}
          activeOpacity={0.8}
        >
          <Text style={styles.backBtnText}>← ย้อนกลับ</Text>
        </TouchableOpacity>

        <DumriHeaderLogo
          pageTitle={isEditMode ? 'แก้ไขเอกสารใบสมัครไรเดอร์' : 'สมัครเป็นพาร์ทเนอร์ไรเดอร์'}
          pageSubtitle={isEditMode ? 'แก้ไขและส่งตรวจสอบใหม่' : 'Dumri Rider Partner'}
        />

        <TouchableOpacity
          onPress={() =>
            router.replace(isEditMode || isOAuthLinked ? '/pending-approval' : '/(auth)/login')
          }
          activeOpacity={0.8}
        >
          <Text style={styles.loginLinkText}>
            {isEditMode || isOAuthLinked ? 'สถานะคำขอ' : 'เข้าสู่ระบบ'}
          </Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Hero Banner */}
          <View style={styles.heroBanner}>
            <View
              style={[
                styles.heroTag,
                isEditMode && { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' },
              ]}
            >
              <Text style={[styles.heroTagText, isEditMode && { color: '#92400E' }]}>
                {isEditMode ? 'แก้ไขเอกสาร / ส่งตรวจสอบใหม่' : 'สมัครเป็นไรเดอร์ใหม่'}
              </Text>
            </View>
            <Text style={styles.heroTitle}>
              {isEditMode ? 'แก้ไขข้อมูลใบสมัครไรเดอร์' : 'ร่วมเป็นไรเดอร์ส่งอาหารพาร์ทเนอร์'}
            </Text>
            <Text style={styles.heroSub}>
              {isEditMode ? (
                'ระบบดึงข้อมูลเดิมของคุณขึ้นมาให้แล้ว แก้ไขเฉพาะข้อมูลหรือเอกสารที่ต้องการแล้วกดส่งตรวจสอบใหม่อีกครั้งได้เลยครับ'
              ) : (
                <>
                  เปิดรับงานวิ่งส่งออเดอร์กับ <Text style={{ color: '#B45309', fontWeight: '800' }}>Dumri Delivery</Text> รับค่าส่งเต็มจำนวนตามระยะทางจริง ไม่หักเปอร์เซ็นต์ GP ยอดสุทธิโอนตามยอดถอนจริง
                </>
              )}
            </Text>
          </View>

          {revisionReason ? (
            <View
              style={{
                backgroundColor: '#FFFBEB',
                borderWidth: 1.5,
                borderColor: '#F59E0B',
                borderRadius: 12,
                padding: 12,
                marginBottom: 14,
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#B45309' }}>
                📝 รายการที่แอดมินขอให้แก้ไขเอกสาร
              </Text>
              <Text style={{ fontSize: 12.5, color: '#78350F', lineHeight: 18 }}>
                {revisionReason}
              </Text>
              <Text style={{ fontSize: 11.5, color: '#92400E', marginTop: 2 }}>
                ระบบดึงข้อมูลเดิมของคุณมาให้แล้ว แก้ไขเฉพาะส่วนที่ต้องการแล้วกดส่งตรวจสอบอีกครั้งได้เลยครับ
              </Text>
            </View>
          ) : null}

          {/* Form Container */}
          <View style={styles.formCard}>
            {/* ========================================================================= */}
            {/* SECTION 1: PERSONAL & ACCOUNT INFO                                       */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>1</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>ข้อมูลผู้สมัคร & บัญชีเข้าสู่ระบบ</Text>
                <Text style={styles.sectionSub}>ผูกบัญชี Google หรือกรอกข้อมูลผู้สมัครด้านล่าง</Text>
              </View>
            </View>

            {isOAuthLinked ? (
              <View style={styles.oauthLinkedCard}>
                <Text style={styles.oauthLinkedTitle}>
                  ✓ เชื่อมต่อบัญชีแล้ว ({profile?.email || profile?.full_name})
                </Text>
                <Text style={styles.oauthLinkedSub}>
                  ระบบดึงชื่อและอีเมลให้อัตโนมัติแล้ว ไม่ต้องตั้งรหัสผ่านแยก — กรอกเบอร์โทรและเอกสารใบขับขี่ต่อได้เลยครับ
                </Text>
              </View>
            ) : canShowAppleAuth || canShowGoogleAuth ? (
              <View style={styles.oauthQuickBox}>
                <Text style={styles.oauthQuickTitle}>
                  {canShowAppleAuth
                    ? 'ผูกบัญชีด่วนด้วย Apple หรือ Google (ดึงชื่อ & อีเมลอัตโนมัติ)'
                    : 'ผูกบัญชีด่วนด้วย Google (ดึงชื่อ & อีเมลอัตโนมัติ)'}
                </Text>
                <View style={styles.oauthQuickRow}>
                  {canShowAppleAuth && (
                    <TouchableOpacity
                      style={[
                        styles.oauthQuickBtn,
                        { backgroundColor: '#000000', borderColor: '#000000' },
                        Boolean(oauthConnecting) && { opacity: 0.65 },
                      ]}
                      onPress={handleConnectAppleAccount}
                      disabled={submitting || Boolean(oauthConnecting)}
                      activeOpacity={0.8}
                    >
                      {oauthConnecting === 'apple' ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={[styles.oauthQuickBtnText, { color: '#FFFFFF' }]}>
                          ดำเนินการต่อด้วย Apple
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                  {canShowGoogleAuth && (
                    <TouchableOpacity
                      style={[styles.oauthQuickBtn, Boolean(oauthConnecting) && { opacity: 0.65 }]}
                      onPress={() => handleConnectSocialAccount('google')}
                      disabled={submitting || Boolean(oauthConnecting)}
                      activeOpacity={0.8}
                    >
                      {oauthConnecting === 'google' ? (
                        <ActivityIndicator size="small" color="#0F172A" />
                      ) : (
                        <Text style={styles.oauthQuickBtnText}>เชื่อม Google (Gmail)</Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ) : null}

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              ชื่อ-นามสกุลจริง <Text style={{ color: '#EF4444' }}>(ตรงตามบัตรประชาชน) *</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="ระบุชื่อ-นามสกุลจริงตามบัตรประชาชน"
              placeholderTextColor="#94A3B8"
              value={fullName}
              onChangeText={setFullName}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              เบอร์โทรศัพท์มือถือ <Text style={{ color: '#EF4444' }}>(9-10 หลัก) *</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น 0891123344"
              placeholderTextColor="#94A3B8"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              อีเมลติดต่อ <Text style={{ color: '#334155' }}>(ไม่บังคับ)</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น rider.dumri@gmail.com"
              placeholderTextColor="#94A3B8"
              keyboardType="email-address"
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
            />
          </View>

          {!isOAuthLinked && (
            <View style={styles.rowInputs}>
              <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
                <Text style={styles.label}>
                  รหัสผ่าน <Text style={{ color: '#EF4444' }}>(อย่างน้อย 6 หลัก) *</Text>
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder="••••••"
                  placeholderTextColor="#94A3B8"
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  {...(Platform.OS === 'web' ? ({ name: 'dumri_rider_reg_pwd', autoComplete: 'new-password' } as any) : {})}
                  value={password}
                  onChangeText={setPassword}
                />
              </View>
              <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
                <Text style={styles.label}>
                  ยืนยันรหัสผ่าน <Text style={styles.req}>*</Text>
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder="••••••"
                  placeholderTextColor="#94A3B8"
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  {...(Platform.OS === 'web' ? ({ name: 'dumri_rider_reg_confirm_pwd', autoComplete: 'new-password' } as any) : {})}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                />
              </View>
            </View>
          )}

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 2: IDENTIFICATION & DRIVER LICENSE (บังคับต้องมีใบขับขี่)          */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>2</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>
                ข้อมูลประจำตัวและใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับต้องมีใบขับขี่)</Text>
              </Text>
              <Text style={styles.sectionSub}>ผู้สมัครทุกคนต้องมีใบขับขี่ที่ถูกต้องและยังไม่หมดอายุเท่านั้น</Text>
            </View>
          </View>

          {/* Mandatory Driver License Warning Banner */}
          <View style={styles.mandatoryLicenseBanner}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <TabIcon name="shield" color="#0F172A" size={16} style={{ marginTop: 2 }} />
              <Text style={[styles.mandatoryLicenseBannerText, { flex: 1 }]}>
                <Text style={{ color: '#0F172A', fontWeight: '800' }}>ข้อกำหนดความปลอดภัย:</Text> ผู้สมัครเป็นไรเดอร์ <Text style={{ color: '#B45309', fontWeight: '800' }}>Dumri Delivery</Text> ทุกคนต้องมีใบอนุญาตขับขี่ รถจักรยานยนต์หรือรถยนต์ที่ถูกต้องตามกฎหมายและยังไม่หมดอายุ โดยต้องระบุเลขที่ใบขับขี่และแนบรูปถ่ายใบขับขี่ตัวจริงเพื่อประกอบการพิจารณาอนุมัติ
              </Text>
            </View>
          </View>

          {/* 1. National ID */}
          <View style={styles.inputGroup}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Text style={styles.label}>
                เลขประจำตัวประชาชน <Text style={{ color: '#EF4444' }}>(13 หลัก) *</Text>
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '700',
                  color:
                    isMaskedNationalId(nationalId) ||
                    nationalId.trim().replace(/[^0-9]/g, '').length === 13
                      ? '#0F172A'
                      : '#475569',
                }}
              >
                {isMaskedNationalId(nationalId)
                  ? '✓ ข้อมูลเดิมในระบบ (พิมพ์ใหม่หากต้องการแก้)'
                  : `${nationalId.trim().replace(/[^0-9]/g, '').length}/13 หลัก`}
              </Text>
            </View>
            <TextInput
              style={styles.input}
              placeholder="กรอกเลขบัตรประชาชน 13 หลัก"
              placeholderTextColor="#94A3B8"
              keyboardType="number-pad"
              maxLength={isMaskedNationalId(nationalId) ? 17 : 13}
              value={nationalId}
              onChangeText={setNationalId}
            />
          </View>

          {/* Dual Vehicle Licenses vs Single License */}
          {vehicleType === 'dual' ? (
            <View style={{ gap: 14, marginBottom: 14 }}>
              {/* Motorcycle License */}
              <View style={{ backgroundColor: '#F8FAFC', padding: 12, borderRadius: 10, borderWidth: 1.5, borderColor: '#CBD5E1' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <TabIcon name="scooter" color="#0F172A" size={16} />
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#0F172A' }}>
                    1. ใบอนุญาตขับขี่รถจักรยานยนต์ <Text style={{ color: '#EF4444' }}>*</Text>
                  </Text>
                </View>
                <TextInput
                  style={[styles.input, { marginBottom: 10 }]}
                  placeholder="เลขที่ใบขับขี่ จยย. เช่น 64000123"
                  placeholderTextColor="#94A3B8"
                  value={motoLicenseNo}
                  onChangeText={setMotoLicenseNo}
                />
                {motoLicensePhoto ? (
                  <View style={[styles.previewBox, { borderColor: '#CBD5E1' }]}>
                    <View style={styles.photoVerifySuccessBadge}>
                      <Text style={styles.photoVerifySuccessText}>แนบรูปใบขับขี่ จยย. เรียบร้อย</Text>
                    </View>
                    <Image source={{ uri: motoLicensePhoto }} style={styles.previewImage} resizeMode="cover" />
                    <View style={styles.previewActionRow}>
                      <TouchableOpacity style={styles.changePhotoBtn} onPress={handlePickMotoLicenseImage} activeOpacity={0.8}>
                        <Text style={styles.changePhotoBtnText}>เปลี่ยนรูป</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setMotoLicensePhoto(null)} activeOpacity={0.8}>
                        <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity style={styles.uploadBox} onPress={handlePickMotoLicenseImage} activeOpacity={0.8}>
                    <TabIcon name="camera" color="#0F172A" size={24} style={{ marginBottom: 6 }} />
                    <Text style={styles.uploadTitle}>แตะเพื่อถ่ายรูป / เลือกใบขับขี่รถจักรยานยนต์ *</Text>
                    <Text style={styles.uploadSub}>ถ่ายให้เห็นข้อมูลและวันหมดอายุชัดเจน (JPG, PNG)</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Car License */}
              <View style={{ backgroundColor: '#F8FAFC', padding: 12, borderRadius: 10, borderWidth: 1.5, borderColor: '#CBD5E1' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <TabIcon name="car" color="#0F172A" size={16} />
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#0F172A' }}>
                    2. ใบอนุญาตขับขี่รถยนต์ <Text style={{ color: '#EF4444' }}>*</Text>
                  </Text>
                </View>
                <TextInput
                  style={[styles.input, { marginBottom: 10 }]}
                  placeholder="เลขที่ใบขับขี่รถยนต์ เช่น 65000456"
                  placeholderTextColor="#94A3B8"
                  value={carLicenseNo}
                  onChangeText={setCarLicenseNo}
                />
                {carLicensePhoto ? (
                  <View style={[styles.previewBox, { borderColor: '#CBD5E1' }]}>
                    <View style={styles.photoVerifySuccessBadge}>
                      <Text style={styles.photoVerifySuccessText}>แนบรูปใบขับขี่รถยนต์เรียบร้อย</Text>
                    </View>
                    <Image source={{ uri: carLicensePhoto }} style={styles.previewImage} resizeMode="cover" />
                    <View style={styles.previewActionRow}>
                      <TouchableOpacity style={styles.changePhotoBtn} onPress={handlePickCarLicenseImage} activeOpacity={0.8}>
                        <Text style={styles.changePhotoBtnText}>เปลี่ยนรูป</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setCarLicensePhoto(null)} activeOpacity={0.8}>
                        <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity style={styles.uploadBox} onPress={handlePickCarLicenseImage} activeOpacity={0.8}>
                    <TabIcon name="camera" color="#0F172A" size={24} style={{ marginBottom: 6 }} />
                    <Text style={styles.uploadTitle}>แตะเพื่อถ่ายรูป / เลือกใบขับขี่รถยนต์ *</Text>
                    <Text style={styles.uploadSub}>ถ่ายให้เห็นข้อมูลและวันหมดอายุชัดเจน (JPG, PNG)</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ) : (
            <>
              {/* 2. License No (บังคับกรอก) */}
              <View style={styles.inputGroup}>
                <Text style={styles.label}>
                  เลขที่ใบอนุญาตขับขี่{vehicleType === 'car' ? 'รถยนต์' : 'รถจักรยานยนต์'} <Text style={{ color: '#EF4444' }}>(บังคับต้องมี) *</Text>
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder="เช่น 64000123 หรือ กท.12345 (ต้องยังไม่หมดอายุ)"
                  placeholderTextColor="#94A3B8"
                  value={licenseNo}
                  onChangeText={setLicenseNo}
                />
              </View>

              {/* 3. Driver's License Photo (บังคับอัปโหลด) */}
              <View style={styles.inputGroup}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                  <TabIcon name="camera" color="#0F172A" size={14} />
                  <Text style={styles.label}>
                    รูปถ่ายใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับอัปโหลด) *</Text>
                  </Text>
                </View>
                {driverLicensePhoto ? (
                  <View style={[styles.previewBox, { borderColor: '#CBD5E1' }]}>
                    <View style={styles.photoVerifySuccessBadge}>
                      <Text style={styles.photoVerifySuccessText}>แนบรูปถ่ายใบขับขี่เรียบร้อย (มีใบขับขี่พร้อมตรวจสอบ)</Text>
                    </View>
                    <Image source={{ uri: driverLicensePhoto }} style={styles.previewImage} resizeMode="cover" />
                    <View style={styles.previewActionRow}>
                      <TouchableOpacity
                        style={styles.changePhotoBtn}
                        onPress={handlePickDriverLicenseImage}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.changePhotoBtnText}>เปลี่ยนรูปใบขับขี่</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.removePhotoBtn}
                        onPress={() => setDriverLicensePhoto(null)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.uploadBox}
                    onPress={handlePickDriverLicenseImage}
                    activeOpacity={0.8}
                  >
                    <TabIcon name="license" color="#0F172A" size={32} style={{ marginBottom: 8 }} />
                    <Text style={styles.uploadTitle}>
                      แตะเพื่อถ่ายรูป / เลือกใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับต้องมีทุกครั้ง) *</Text>
                    </Text>
                    <Text style={styles.uploadSub}>
                      รองรับไฟล์ภาพ JPG, PNG (ถ่ายหน้าบัตรให้เห็นชื่อ-สกุล เลขที่ และวันหมดอายุชัดเจน)
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </>
          )}

          {/* 4. ID Card Photo (อุปกรณ์เสริมเพิ่มเติม) */}
          <View style={[styles.inputGroup, { marginTop: 4 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <TabIcon name="camera" color="#0F172A" size={14} />
              <Text style={styles.label}>
                รูปถ่ายบัตรประจำตัวประชาชน <Text style={{ color: '#334155' }}>(ไม่บังคับ แต่แนะนำสำหรับยืนยันตัวตน)</Text>
              </Text>
            </View>
            {idCardPhoto ? (
              <View style={styles.previewBox}>
                <Image source={{ uri: idCardPhoto }} style={styles.previewImage} resizeMode="cover" />
                <View style={styles.previewActionRow}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickIdCardImage}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.changePhotoBtnText}>เปลี่ยนรูปบัตรประชาชน</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setIdCardPhoto(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadBox}
                onPress={handlePickIdCardImage}
                activeOpacity={0.8}
              >
                <TabIcon name="card" color="#0F172A" size={32} style={{ marginBottom: 8 }} />
                <Text style={styles.uploadTitle}>แตะเพื่อถ่ายรูป / เลือกบัตรประชาชน (เพิ่มเติม)</Text>
                <Text style={styles.uploadSub}>สำหรับเพิ่มความรวดเร็วในการพิจารณาอนุมัติ</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 3: GPS LOCATION & DELIVERY ZONE                                   */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>3</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>พิกัด GPS และโซนพื้นที่วิ่งงาน</Text>
              <Text style={styles.sectionSub}>ตรวจจับตำแหน่งที่อยู่ตาม GPS ก่อน และเลือกโซนที่ต้องการวิ่งงาน</Text>
            </View>
          </View>

          {/* GPS Detection Card matching user request: จับที่ตำแหน่งที่อยู่ตาม GPS ก่อน */}
          <View style={styles.gpsContainerCard}>
            <View style={styles.gpsCardHeader}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' }} />
                  <Text style={styles.gpsCardTitle}>ตำแหน่งที่อยู่ตรวจจับตาม GPS</Text>
                </View>
                <Text style={styles.gpsCardSub}>
                  ระบบจับพิกัดปัจจุบันอัตโนมัติ เพื่อแนะนำโซนส่งอาหารที่ใกล้ที่สุด
                </Text>
              </View>
              <TouchableOpacity
                style={styles.gpsRefreshBtn}
                onPress={handleRefreshGpsManual}
                disabled={fetchingGps}
                activeOpacity={0.8}
              >
                {fetchingGps ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <TabIcon name="refresh" color="#0F172A" size={13} />
                    <Text style={styles.gpsRefreshBtnText}>รีเฟรช GPS</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>

            {/* GPS Detail Rows */}
            <View style={styles.gpsInfoBox}>
              <View style={styles.gpsInfoRow}>
                <Text style={styles.gpsInfoLabel}>พิกัด GPS:</Text>
                <Text style={styles.gpsInfoValueBold}>
                  {gpsLat && gpsLng ? `${gpsLat}, ${gpsLng}` : 'ยังไม่ได้จับพิกัด (แตะรีเฟรช GPS)'}
                </Text>
              </View>
              <View style={styles.gpsInfoRow}>
                <Text style={styles.gpsInfoLabel}>ที่อยู่โดยประมาณ:</Text>
                <Text style={[styles.gpsInfoValueBold, { color: '#0F172A' }]}>
                  {gpsAddress || 'กำลังรอตรวจจับตำแหน่ง...'}
                </Text>
              </View>
              <View style={styles.gpsRecommendationRow}>
                <Text style={styles.gpsRecLabel}>พื้นที่ลงทะเบียนเริ่มต้นตาม GPS:</Text>
                <View style={styles.gpsRecBadge}>
                  <Text style={styles.gpsRecBadgeText}>
                    {gpsAddress || detectedZoneName || 'รอจับสัญญาณ GPS'}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          {/* ขอบเขตการวิ่งงาน: วิ่งได้ทุกโซนทั่วประเทศ ไม่จำกัดพื้นที่ */}
          <View style={[styles.inputGroup, { marginTop: 14 }]}>
            <View style={styles.nationwideCard}>
              <View style={styles.nationwideHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <View style={styles.nationwideIconCircle}>
                    <TabIcon name="scooter" color="#B45309" size={16} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.nationwideTitle}>สิทธิ์การวิ่งงาน: ทุกโซนทั่วประเทศ</Text>
                    <Text style={styles.nationwideSub}>ไม่จำกัดพื้นที่ · ขับรับงานข้ามอำเภอและข้ามจังหวัดได้อิสระ</Text>
                  </View>
                </View>
                <View style={styles.nationwideBadgePill}>
                  <Text style={styles.nationwideBadgePillText}>อิสระ 100%</Text>
                </View>
              </View>

              <Text style={styles.nationwideBodyText}>
                ไรเดอร์ดำริสามารถเปิดระบบรับงานได้ทุกโซน ระบบจะจับคู่และจ่ายงานอัตโนมัติตามพิกัด GPS จริงแบบ Real-time ณ จุดที่ท่านอยู่
              </Text>

              {/* ข้อกำหนดระบบ: เมื่อเกิดปัญหาจะแจ้งเข้าแอดมินประจำโซนที่รับผิดชอบจุดเกิดเหตุ */}
              <View style={styles.problemRoutingBox}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <TabIcon name="shield" color="#059669" size={15} />
                  <Text style={styles.problemRoutingTitle}>การดูแลเมื่อเกิดปัญหา / มีเหตุฉุกเฉิน</Text>
                </View>
                <Text style={styles.problemRoutingText}>
                  หากเกิดเหตุฉุกเฉินหรือมีปัญหาระหว่างรับส่งงาน (เช่น ลูกค้าไม่รับสาย, ขอยกเลิกงาน, หรือเกิดข้อพิพาท) ระบบจะตรวจสอบพิกัด GPS จริงของออเดอร์นั้น และส่งเรื่องแจ้งเตือนตรงไปยัง <Text style={{ fontWeight: '800', color: '#065F46' }}>ทีมแอดมินประจำโซนที่รับผิดชอบพื้นที่เกิดเหตุ</Text> เข้าช่วยเหลือทันที
                </Text>
              </View>
            </View>
          </View>

          {/* Vehicle Type Selection */}
          <View style={[styles.inputGroup, { marginTop: 12 }]}>
            <Text style={styles.label}>
              ประเภทยานพาหนะ <Text style={styles.req}>*</Text>
            </Text>
            <View style={styles.vehicleTypeRow}>
              {VEHICLE_TYPES.map((v) => {
                const active = vehicleType === v.id;
                return (
                  <TouchableOpacity
                    key={v.id}
                    style={[styles.vehicleTypeCard, active && styles.vehicleTypeCardActive]}
                    onPress={() => setVehicleType(v.id as 'motorcycle' | 'car' | 'dual')}
                    activeOpacity={0.8}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                        <TabIcon
                          name={v.id === 'motorcycle' ? 'scooter' : 'car'}
                          color={active ? '#B45309' : '#0F172A'}
                          size={16}
                        />
                        <Text style={[styles.vehicleTypeName, active && styles.vehicleTypeNameActive]}>
                          {v.name}
                        </Text>
                      </View>
                      <View style={[styles.checkIndicator, active && styles.checkIndicatorActive]}>
                        {active ? (
                          <TabIcon name="check" color="#0F172A" size={12} />
                        ) : (
                          <View style={styles.checkIndicatorDot} />
                        )}
                      </View>
                    </View>
                    <Text style={[styles.vehicleTypeDesc, active && styles.vehicleTypeDescActive]}>{v.desc}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {vehicleType === 'dual' ? (
            <View style={{ gap: 16, marginTop: 12 }}>
              {/* Dual Vehicle 1: Motorcycle */}
              <View style={{ backgroundColor: '#F8FAFC', padding: 14, borderRadius: 12, borderWidth: 1.5, borderColor: '#CBD5E1' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                  <TabIcon name="scooter" color="#B45309" size={18} />
                  <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#0F172A' }}>
                    คันที่ 1: ข้อมูลรถจักรยานยนต์ (สำหรับงานส่งอาหาร & พัสดุคล่องตัว)
                  </Text>
                </View>

                {/* Autocomplete for Motorcycle */}
                <VehicleSelectAutocomplete
                  vehicleType="motorcycle"
                  value={motoModel}
                  onChange={(val) => setMotoModel(val)}
                  label="ยี่ห้อ / รุ่นรถจักรยานยนต์"
                  required={true}
                />

                <View style={[styles.inputGroup, { marginTop: 6 }]}>
                  <Text style={styles.label}>
                    หมายเลขทะเบียนรถจักรยานยนต์ <Text style={styles.req}>*</Text>
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="เช่น 1กข-9999 อุดรธานี"
                    placeholderTextColor="#94A3B8"
                    value={motoPlate}
                    onChangeText={setMotoPlate}
                  />
                </View>

                {/* Motorcycle Photo */}
                <View style={[styles.inputGroup, { marginTop: 10 }]}>
                  <Text style={styles.label}>รูปถ่ายรถจักรยานยนต์พร้อมป้ายทะเบียน *</Text>
                  {motoPhoto ? (
                    <View style={styles.previewBox}>
                      <Image source={{ uri: motoPhoto }} style={styles.previewImage} resizeMode="cover" />
                      <View style={styles.previewActionRow}>
                        <TouchableOpacity style={styles.changePhotoBtn} onPress={handlePickMotoVehicleImage} activeOpacity={0.8}>
                          <Text style={styles.changePhotoBtnText}>เปลี่ยนรูป</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setMotoPhoto(null)} activeOpacity={0.8}>
                          <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <TouchableOpacity style={styles.uploadBox} onPress={handlePickMotoVehicleImage} activeOpacity={0.8}>
                      <TabIcon name="scooter" color="#0F172A" size={28} style={{ marginBottom: 6 }} />
                      <Text style={styles.uploadTitle}>แตะเพื่อถ่ายรูป / เลือกรถจักรยานยนต์พร้อมป้ายทะเบียน *</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              {/* Dual Vehicle 2: Car */}
              <View style={{ backgroundColor: '#F8FAFC', padding: 14, borderRadius: 12, borderWidth: 1.5, borderColor: '#CBD5E1' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                  <TabIcon name="car" color="#B45309" size={18} />
                  <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#0F172A' }}>
                    คันที่ 2: ข้อมูลรถยนต์ (สำหรับงานเรียกรถ หรือพัสดุชิ้นใหญ่)
                  </Text>
                </View>

                {/* Autocomplete for Car */}
                <VehicleSelectAutocomplete
                  vehicleType="car"
                  value={carModel}
                  onChange={(val) => setCarModel(val)}
                  label="ยี่ห้อ / รุ่นรถยนต์"
                  required={true}
                />

                <View style={[styles.inputGroup, { marginTop: 6 }]}>
                  <Text style={styles.label}>
                    หมายเลขทะเบียนรถยนต์ <Text style={styles.req}>*</Text>
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="เช่น กข-1234 กาฬสินธุ์"
                    placeholderTextColor="#94A3B8"
                    value={carPlate}
                    onChangeText={setCarPlate}
                  />
                </View>

                {/* Car Photo */}
                <View style={[styles.inputGroup, { marginTop: 10 }]}>
                  <Text style={styles.label}>รูปถ่ายรถยนต์พร้อมป้ายทะเบียน *</Text>
                  {carPhoto ? (
                    <View style={styles.previewBox}>
                      <Image source={{ uri: carPhoto }} style={styles.previewImage} resizeMode="cover" />
                      <View style={styles.previewActionRow}>
                        <TouchableOpacity style={styles.changePhotoBtn} onPress={handlePickCarVehicleImage} activeOpacity={0.8}>
                          <Text style={styles.changePhotoBtnText}>เปลี่ยนรูป</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setCarPhoto(null)} activeOpacity={0.8}>
                          <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <TouchableOpacity style={styles.uploadBox} onPress={handlePickCarVehicleImage} activeOpacity={0.8}>
                      <TabIcon name="car" color="#0F172A" size={28} style={{ marginBottom: 6 }} />
                      <Text style={styles.uploadTitle}>แตะเพื่อถ่ายรูป / เลือกรถยนต์พร้อมป้ายทะเบียน *</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            </View>
          ) : (
            <>
              {/* Autocomplete for Single Vehicle */}
              <VehicleSelectAutocomplete
                vehicleType={vehicleType === 'car' ? 'car' : 'motorcycle'}
                value={vehicleModel}
                onChange={(val) => setVehicleModel(val)}
                label={`ยี่ห้อ / รุ่น${vehicleType === 'car' ? 'รถยนต์' : 'รถจักรยานยนต์'}`}
                required={true}
              />

              <View style={[styles.inputGroup, { marginTop: 6 }]}>
                <Text style={styles.label}>
                  หมายเลขทะเบียนรถ <Text style={styles.req}>*</Text>
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder={vehicleType === 'car' ? 'เช่น กข-1234 กาฬสินธุ์' : 'เช่น 1กข-9999 อุดรธานี'}
                  placeholderTextColor="#94A3B8"
                  value={vehiclePlate}
                  onChangeText={setVehiclePlate}
                />
              </View>

              {/* Single Vehicle Photo */}
              <View style={[styles.inputGroup, { marginTop: 14 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                  <TabIcon name="camera" color="#0F172A" size={14} />
                  <Text style={styles.label}>
                    รูปถ่ายยานพาหนะพร้อมป้ายทะเบียน <Text style={{ color: '#334155' }}>(ช่วยระบุตัวตนและตรวจสอบสภาพรถ)</Text>
                  </Text>
                </View>
                {vehiclePhoto ? (
                  <View style={styles.previewBox}>
                    <Image source={{ uri: vehiclePhoto }} style={styles.previewImage} resizeMode="cover" />
                    <View style={styles.previewActionRow}>
                      <TouchableOpacity
                        style={styles.changePhotoBtn}
                        onPress={handlePickVehicleImage}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.changePhotoBtnText}>เปลี่ยนรูปยานพาหนะ</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.removePhotoBtn}
                        onPress={() => setVehiclePhoto(null)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.uploadBox}
                    onPress={handlePickVehicleImage}
                    activeOpacity={0.8}
                  >
                    <TabIcon name={vehicleType === 'car' ? 'car' : 'scooter'} color="#0F172A" size={32} style={{ marginBottom: 8 }} />
                    <Text style={styles.uploadTitle}>แตะเพื่อถ่ายรูป / เลือกยานพาหนะพร้อมป้ายทะเบียน</Text>
                    <Text style={styles.uploadSub}>
                      {IMAGE_UPLOAD_SPECS.vehicle.label}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </>
          )}

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 4: BANK ACCOUNT FOR PAYOUTS                                       */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>4</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>บัญชีธนาคารสำหรับรับเงินโอนค่ารอบ</Text>
              <Text style={styles.sectionSub}>โอนเงินค่าจัดส่ง 100% และเงินโบนัสเข้าบัญชีเมื่อทำเรื่องแจ้งถอน</Text>
            </View>
          </View>

          {/* Bank Select Dropdown */}
          <View style={styles.inputGroup}>
            <BankSelectDropdown
              label="เลือกธนาคาร *"
              value={selectedBank}
              onSelect={(bank) => setSelectedBank(bank.name)}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              เลขที่บัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ตัวเลขเท่านั้น) *</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="กรอกเลขที่บัญชีธนาคาร (เฉพาะตัวเลข)"
              placeholderTextColor="#94A3B8"
              keyboardType="number-pad"
              value={bankAccount}
              onChangeText={setBankAccount}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              ชื่อบัญชีธนาคาร <Text style={{ color: '#EF4444' }}>*</Text>{' '}
              <Text style={{ color: '#475569', fontWeight: '400' }}>(กรอกตามหน้าสมุดบัญชีจริง — ใช้ชื่อบุคคลอื่นได้)</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="กรอกชื่อ-นามสกุลเจ้าของบัญชีตามหน้าสมุดบัญชีจริง"
              placeholderTextColor="#94A3B8"
              value={bankAccountName}
              onChangeText={setBankAccountName}
            />
          </View>

          {/* Bank Passbook Photo Upload */}
          <View style={[styles.inputGroup, { marginTop: 4 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <TabIcon name="camera" color="#0F172A" size={14} />
              <Text style={styles.label}>
                รูปถ่ายหน้าสมุดบัญชีธนาคาร (Passbook) <Text style={{ color: '#0F172A', fontWeight: '400' }}>(สำหรับยืนยันรอบถอนเงิน)</Text>
              </Text>
            </View>
            {passbookPhoto ? (
              <View style={[styles.previewBox, { borderColor: '#CBD5E1' }]}>
                <View style={styles.photoVerifySuccessBadge}>
                  <Text style={styles.photoVerifySuccessText}>แนบรูปหน้าสมุดบัญชีธนาคารเรียบร้อย</Text>
                </View>
                <Image source={{ uri: passbookPhoto }} style={styles.previewImage} resizeMode="cover" />
                <View style={styles.previewActionRow}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickPassbookImage}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.changePhotoBtnText}>เปลี่ยนรูปสมุดบัญชี</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setPassbookPhoto(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadBox}
                onPress={handlePickPassbookImage}
                activeOpacity={0.8}
              >
                <TabIcon name="bank" color="#0F172A" size={30} style={{ marginBottom: 6 }} />
                <Text style={styles.uploadTitle}>แตะเพื่อถ่ายรูป / เลือกหน้าสมุดบัญชีธนาคาร</Text>
                <Text style={styles.uploadSub}>ถ่ายให้เห็นเลขบัญชีและชื่อบัญชีชัดเจน (JPG, PNG)</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 5: RIDER PARTNER AGREEMENT & CONTRACT                             */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>5</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>
                สัญญาและข้อตกลงไรเดอร์พาร์ทเนอร์ <Text style={{ color: '#B45309' }}>Dumri Delivery</Text>
              </Text>
              <Text style={styles.sectionSub}>สิทธิประโยชน์การการันตีรายได้และมาตรฐานการขับขี่</Text>
            </View>
          </View>

          {/* Agreement Contract Card */}
          <View style={styles.contractCard}>
            <View style={styles.contractHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="book" color="#0F172A" size={16} />
                <Text style={styles.contractHeaderTitle}>เงื่อนไขสัญญาการร่วมงานไรเดอร์ส่งอาหาร</Text>
              </View>
              <Text style={styles.contractHeaderDate}>
                มีผลบังคับใช้เมื่อแอดมินอนุมัติบัญชี
              </Text>
            </View>

            {/* Core Rider Clauses */}
            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>1. อัตราค่ารอบและค่าจัดส่ง 100% เป็นของไรเดอร์</Text>
              <Text style={styles.clauseBody}>
                แพลตฟอร์ม <Text style={{ color: '#B45309', fontWeight: '800' }}>Dumri Delivery</Text> กำหนดค่าจัดส่ง <Text style={{ color: '#0F172A', fontWeight: '800' }}>ส่งอาหาร/ร้านค้า พัสดุมอเตอร์ไซค์ และงานซัก-อบผ้า 2 ขา (ตาราง 7 ช่วง เริ่มต้น 15 บาท/ขา: 0–1 กม. = 15฿, 1.01–1.5 กม. +1฿/100 ม., 1.51–2.5 กม. +1฿/200 ม., 2.51–5.0 กม. +1฿/500 ม. ถึง 30฿ และ +5/+7/+10฿/กม. | สั่งพ่วงสูงสุด 5 ร้าน +5฿/ร้านและ +5฿/กม.)</Text> ส่วนงานเรียกรถ <Text style={{ color: '#0F172A', fontWeight: '800' }}>ผู้โดยสารมอเตอร์ไซค์เริ่มต้น 20 บาท (1 กม. แรก +5฿/กม.)</Text> งาน <Text style={{ color: '#0F172A', fontWeight: '800' }}>เรียกรถยนต์และส่งพัสดุรถยนต์เริ่มต้น 35 บาท (1 กม. แรก +10฿/กม.)</Text> และ <Text style={{ color: '#0F172A', fontWeight: '800' }}>พัสดุน้ำหนักเกิน 20 กก. +5฿/กก.</Text> โดยไรเดอร์ได้รับค่าจัดส่งเต็ม 100% ไม่หักเปอร์เซ็นต์ GP จากค่าส่ง
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>2. กฎการเงิน กระเป๋าเติมเงินรับงาน (Prepaid 100%) และรอบการเบิกถอนเงิน</Text>
              <Text style={styles.clauseBody}>
                • <Text style={{ color: '#0F172A', fontWeight: '700' }}>รอบการถอนเงิน (T+1) & โยกเติมเงินทันที:</Text> ยอดเงินในกระเป๋ารายได้แจ้งถอนเข้าบัญชีธนาคาร {selectedBank} ได้ตลอดเวลาใน <Text style={{ color: '#B45309', fontWeight: '800' }}>ยอดก่อนสรุปรายวัน (ยอดวิ่งงานของวันนี้ถอนได้พรุ่งนี้หลัง 00:00 น.)</Text> และสามารถ <Text style={{ color: '#0F172A', fontWeight: '800' }}>โยกค่ารอบวันนี้ (จากงานพร้อมเพย์) เข้ากระเป๋าเติมเงินรับงานเงินสดได้ทันทีฟรี 0฿</Text>{'\n'}
                • <Text style={{ color: '#0F172A', fontWeight: '700' }}>ไม่มีเครดิตฉุกเฉิน (Prepaid 100%):</Text> ระบบไม่มีเครดิตฉุกเฉินหรือวงเงินติดลบ งานพร้อมเพย์ QR (ค่าเริ่มต้นของลูกค้า) ใช้ยอดในกระเป๋าเติมเงิน <Text style={{ color: '#15803D', fontWeight: '800' }}>฿0 รับงานได้ทันที</Text> ส่วนงานเงินสด (ส่งอาหาร/ส่งของ ≤ <Text style={{ color: '#0F172A', fontWeight: '800' }}>500 บาท</Text>, เรียกรถไม่จำกัดเพดาน) ไรเดอร์ต้อง <Text style={{ color: '#B45309', fontWeight: '800' }}>เติมเงินล่วงหน้าเข้ากระเป๋ารับงาน</Text> ผ่านพร้อมเพย์ QR (฿20–฿50,000 ตรวจสลิปออโต้ 1–3 วิ) หรือโยกค่ารอบวันนี้ฟรี 0฿{'\n'}
                • <Text style={{ color: '#0F172A', fontWeight: '700' }}>การหักยอด & กันคิวงานเงินสด:</Text> ร้านค้าไม่ต้องจับเงินสดหน้าร้าน ระบบจะกันยอดเงินเติมตามงานเงินสดที่ถือค้างในคิว (ค่าอาหาร+ค่าระบบ ฿2 สำหรับ Food/Express หรือ ฿2 สำหรับ Ride) และหักยอดจริงเมื่อส่งสำเร็จ โดยไรเดอร์เก็บเงินสดจากลูกค้าและรับค่าส่งเต็ม 100%
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>3. บังคับถ่ายรูปยืนยันการรับ-ส่งงานทุกออเดอร์</Text>
              <Text style={styles.clauseBody}>
                ไรเดอร์ต้อง <Text style={{ color: '#0F172A', fontWeight: '800' }}>ถ่ายรูปยืนยันตอนรับอาหาร/สินค้า/พัสดุ และถ่ายรูปยืนยันตอนส่งมอบถึงมือลูกค้า (หรือจุดวางของตามที่ลูกค้าแจ้งในแชท) ทุกออเดอร์ 100%</Text> จึงจะสามารถกดปิดงานรับค่ารอบได้
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>4. กฎการยกเลิกงาน และกรณีติดต่อลูกค้าไม่ได้ ณ จุดส่ง</Text>
              <Text style={styles.clauseBody}>
                • หากไรเดอร์กดยกเลิกงานต้องระบุเหตุผลทุกครั้ง และไม่มีค่าชดเชยใดๆ{'\n'}
                • <Text style={{ color: '#B45309', fontWeight: '800' }}>เมื่อถึงจุดส่งแล้วลูกค้าไม่รับสาย:</Text> บังคับกดโทรหาลูกค้าอย่างน้อย <Text style={{ color: '#0F172A', fontWeight: '800' }}>3 สาย</Text> + รอ ณ จุดส่งครบ <Text style={{ color: '#0F172A', fontWeight: '800' }}>10 นาที</Text> (ระบบจับพิกัด GPS จริงว่าอยู่หน้าบ้านลูกค้าจริง){'\n'}
                • ถ้ารับสาย หรือมีหลักฐานในช่องแชทให้วางไว้จุดที่ระบุ ➔ ให้ถ่ายรูปจุดวางของแล้วกดจบงานได้ทันที{'\n'}
                • ถ้าครบ 3 สาย + รอครบ 10 นาทีแล้วยังไม่รับและไม่แจ้งในแชท ➔ <Text style={{ color: '#0F172A', fontWeight: '800' }}>ให้นำอาหารกลับไปคืนร้านค้า เมื่อมีพิกัด GPS กลับถึงร้านและถ่ายรูปคืนอาหารให้ร้านแล้ว</Text> ระบบจะบันทึกประวัติและส่งแจ้งเตือนลูกค้า (ไม่รับของครบ 3 ครั้งติดต่อกันจึงจะแบนเบอร์: ครั้งที่ 1/3 และ 2/3 แจ้งเตือน, ครั้งที่ 3/3 แบนเบอร์ • ส่งสำเร็จรีเซ็ตกลับเป็น 0) และแพลตฟอร์มจะโอนคืน <Text style={{ color: '#B45309', fontWeight: '800' }}>เงินต้นทุนค่าอาหารที่ไรเดอร์สำรองจ่าย + จ่ายค่ารอบ</Text> ให้ไรเดอร์ (ห้ามฮั้วกับลูกค้าเพื่อเบิกเงินชดเชยเท็จเด็ดขาด)
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>
                5. มาตรฐานความซื่อสัตย์และการป้องกันการทุจริต
              </Text>
              <Text style={styles.clauseBody}>
                ไรเดอร์ต้องส่งมอบสินค้าจากร้านค้าพาร์ทเนอร์หรือพัสดุให้ครบถ้วนถูกต้องตามรายการและเรียกเก็บเงินตามยอดที่แสดงในแอปเท่านั้น <Text style={{ color: '#EF4444', fontWeight: '800' }}>(ห้ามเรียกเก็บส่วนต่างนอกระบบหรือขอให้ลูกค้าโอนค่าสินค้าเข้าบัญชีส่วนตัวเด็ดขาด)</Text> หากตรวจพบการทุจริต แพลตฟอร์มจะ <Text style={{ color: '#EF4444', fontWeight: '800' }}>แบนบัญชีถาวร ดำเนินคดีอาญาถึงที่สุด และชดเชยคืนเงินให้ลูกค้า</Text>
              </Text>
            </View>

            <View style={[styles.clauseItem, { borderBottomWidth: 0, paddingBottom: 0 }]}>
              <Text style={styles.clauseTitle}>
                6. คุณสมบัติไรเดอร์ ใบขับขี่ และการฝึกอบรม
              </Text>
              <Text style={styles.clauseBody}>
                ไรเดอร์ต้องเป็นคนในพื้นที่ มีใบอนุญาตขับขี่ที่ถูกต้องและไม่หมดอายุ ผ่านการตรวจสอบอนุมัติจากแอดมินและผ่านการฝึกอบรมมาตรฐานบริการ ยึดหลัก <Text style={{ color: '#0F172A', fontWeight: '800' }}>"คุณธรรม ความอดทน และห้ามเอาเปรียบทุกคน"</Text> สวมหมวกนิรภัยและไม่เปิดแกะอาหารหรือพัสดุของลูกค้า
              </Text>
            </View>

            {/* Claim Rules & Troubleshooting Summary (Rule #56) */}
            <View
              style={{
                backgroundColor: '#F0F9FF',
                borderWidth: 1,
                borderColor: '#BAE6FD',
                borderRadius: 12,
                padding: 12,
                marginTop: 12,
                marginBottom: 8,
                gap: 6,
              }}
            >
              <Text style={{ color: '#0369A1', fontSize: 13, fontWeight: '800' }}>
                กฎการเคลมและแนวทางแก้ไขข้อผิดพลาดหน้างานของไรเดอร์
              </Text>
              {getSignupClaimHighlights('rider').map((rule) => (
                <Text key={rule.id} style={{ color: '#1E293B', fontSize: 12, lineHeight: 17 }}>
                  • <Text style={{ fontWeight: '800', color: '#0F172A' }}>{rule.id} {rule.title}:</Text> {rule.summary}
                </Text>
              ))}
              <TouchableOpacity
                onPress={() => setHelpGuideVisible(true)}
                activeOpacity={0.8}
                style={{
                  marginTop: 4,
                  backgroundColor: '#FFFFFF',
                  borderWidth: 1,
                  borderColor: '#7DD3FC',
                  borderRadius: 9,
                  paddingVertical: 9,
                  paddingHorizontal: 12,
                  alignItems: 'center',
                  flexDirection: 'row',
                  justifyContent: 'center',
                  gap: 6,
                }}
              >
                <TabIcon name="search" size={14} color="#0369A1" />
                <Text style={{ color: '#0369A1', fontSize: 12, fontWeight: '800' }}>
                  อ่านคู่มือแก้ปัญหาและกฎการเคลมฉบับเต็ม (ค้นหาได้)
                </Text>
              </TouchableOpacity>
            </View>

            {/* Checkbox Agreement */}
            <TouchableOpacity
              style={styles.checkboxRow}
              onPress={() => setAgreedTerms(!agreedTerms)}
              activeOpacity={0.8}
            >
              <View style={[styles.checkbox, agreedTerms && styles.checkboxActive]}>
                {agreedTerms && <TabIcon name="check" color="#000000" size={14} />}
              </View>
              <Text style={styles.checkboxLabel}>
                ฉันได้อ่าน ทำความเข้าใจ และยินยอมปฏิบัติตาม{' '}
                <Text style={{ color: '#0F172A', fontWeight: '800' }}>
                  กฎระเบียบไรเดอร์ทั้ง 6 ข้อ (ค่ารอบ, กฎการเงิน/กระเป๋าเติมเงิน Prepaid 100%, รอบถอนเงิน, การถ่ายรูปทุกออเดอร์, กฎโทร 3 สายรอ 10 นาทีคืนของร้าน, มาตรฐานความซื่อสัตย์ และกฎการเคลมและแนวทางแก้ไขข้อผิดพลาด) ของ <Text style={{ color: '#B45309' }}>Dumri Delivery</Text>
                </Text>{' '}
                ทุกประการ หากฝ่าฝืนหรือทุจริตยินยอมให้ระงับบัญชีถาวรและดำเนินคดีตามกฎหมาย <Text style={styles.req}>*</Text>
              </Text>
            </TouchableOpacity>
          </View>

          {/* Submit Button */}
          <TouchableOpacity
            style={[styles.submitBtn, (!agreedTerms || submitting) && styles.submitBtnDisabled]}
            onPress={handleRegister}
            disabled={!agreedTerms || submitting}
            activeOpacity={0.85}
          >
            {submitting ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <ActivityIndicator size="small" color={agreedTerms ? '#000000' : '#FFFFFF'} />
                <Text style={[styles.submitBtnText, !agreedTerms && styles.submitBtnTextDisabled]}>
                  {isEditMode
                    ? ' กำลังบันทึกการแก้ไขและส่งตรวจสอบใหม่...'
                    : ' กำลังส่งใบสมัครและแจ้งเตือนแอดมิน...'}
                </Text>
              </View>
            ) : (
              <Text style={[styles.submitBtnText, !agreedTerms && styles.submitBtnTextDisabled]}>
                {isEditMode
                  ? 'บันทึกการแก้ไขและส่งตรวจสอบใหม่ →'
                  : 'ส่งใบสมัครเป็นไรเดอร์พาร์ทเนอร์ Dumri Delivery →'}
              </Text>
            )}
          </TouchableOpacity>

          <Text style={styles.submitDisclaimer}>
            ข้อมูลใบขับขี่และพิกัด GPS จะถูกส่งตรงไปยังศูนย์พิจารณาอนุมัติของแอดมินเพื่อตรวจสอบความถูกต้อง
          </Text>

          {/* Bottom Link back to status or login */}
          <View style={styles.bottomLinkRow}>
            <Text style={styles.bottomLinkSub}>
              {isEditMode || isOAuthLinked ? 'ต้องการกลับไปดูสถานะคำขอ?' : 'มีบัญชีไรเดอร์อยู่แล้ว?'}
            </Text>
            <TouchableOpacity
              onPress={() =>
                router.replace(
                  isEditMode || isOAuthLinked ? '/pending-approval' : '/(auth)/login'
                )
              }
            >
              <Text style={styles.bottomLinkAction}>
                {isEditMode || isOAuthLinked ? 'กลับหน้าสถานะอนุมัติ →' : 'เข้าสู่ระบบที่นี่ →'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
    <PartnerHelpGuideModal
      visible={helpGuideVisible}
      onClose={() => setHelpGuideVisible(false)}
      audience="rider"
    />
  </SafeAreaView>
);
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  navbar: {
    height: 60,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  backBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
  },
  backBtnText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  loginLinkText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 50,
  },
  heroBanner: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 18,
    padding: 20,
    marginBottom: 16,
  },
  heroTag: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 10,
  },
  heroTagText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    marginBottom: 6,
  },
  heroSub: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 20,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 18,
    padding: 18,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  sectionBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBadgeText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '900',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  sectionSub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  mandatoryLicenseBanner: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  mandatoryLicenseBannerText: {
    color: '#0F172A',
    fontSize: 12,
    lineHeight: 18,
  },
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
  },
  req: {
    color: '#EF4444',
    fontWeight: '700',
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: '#0F172A',
    fontSize: 14,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  divider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 18,
  },
  photoVerifySuccessBadge: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginBottom: 8,
  },
  photoVerifySuccessText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  previewBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  previewImage: {
    width: '100%',
    height: 180,
    borderRadius: 8,
    marginBottom: 10,
  },
  previewActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  changePhotoBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  changePhotoBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  removePhotoBtn: {
    backgroundColor: '#FEE2E2',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  removePhotoBtnText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '700',
  },
  uploadBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadIcon: {
    fontSize: 32,
    marginBottom: 8,
  },
  uploadTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
    textAlign: 'center',
  },
  uploadSub: {
    color: '#64748B',
    fontSize: 11,
    textAlign: 'center',
  },
  // GPS Container Card
  gpsContainerCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  gpsCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  gpsLiveIndicator: {
    fontSize: 10,
  },
  gpsCardTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  gpsCardSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  gpsRefreshBtn: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  gpsRefreshBtnText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
  },
  gpsInfoBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  gpsInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpsInfoLabel: {
    color: '#0F172A',
    fontSize: 12,
  },
  gpsInfoValueBold: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  gpsRecommendationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    marginTop: 2,
  },
  gpsRecLabel: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  gpsRecBadge: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  gpsRecBadgeText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
  },
  nationwideCard: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 14,
  },
  nationwideHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  nationwideIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FDE68A',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  nationwideTitle: {
    color: '#92400E',
    fontSize: 14,
    fontWeight: '800',
  },
  nationwideSub: {
    color: '#B45309',
    fontSize: 11,
    marginTop: 1,
  },
  nationwideBadgePill: {
    backgroundColor: '#D97706',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  nationwideBadgePillText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  nationwideBodyText: {
    color: '#78350F',
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 10,
  },
  problemRoutingBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 8,
    padding: 10,
  },
  problemRoutingTitle: {
    color: '#065F46',
    fontSize: 12,
    fontWeight: '800',
  },
  problemRoutingText: {
    color: '#047857',
    fontSize: 11,
    lineHeight: 16,
  },
  zoneSelectedBadge: {
    fontSize: 12,
    color: '#0F172A',
  },
  zoneList: {
    gap: 8,
  },
  zoneCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
  },
  zoneCardActive: {
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  zoneRadioRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  radioCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleActive: {
    borderColor: '#E2E8F0',
  },
  radioDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  zoneName: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  zoneNameActive: {
    color: '#0F172A',
    fontWeight: '800',
  },
  recommendedPill: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  recommendedPillText: {
    color: '#0F172A',
    fontSize: 10,
    fontWeight: '800',
  },
  zoneDesc: {
    color: '#0F172A',
    fontSize: 11,
    marginTop: 2,
  },
  vehicleTypeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  vehicleTypeCard: {
    flex: 1,
    minWidth: '30%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 10,
    minHeight: 74,
  },
  vehicleTypeCardActive: {
    borderColor: '#F59E0B',
    backgroundColor: '#FEF9C3',
    borderWidth: 2,
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 3,
  },
  vehicleTypeName: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  vehicleTypeNameActive: {
    color: '#92400E',
    fontWeight: '900',
  },
  vehicleTypeDesc: {
    color: '#64748B',
    fontSize: 11,
    lineHeight: 15,
  },
  vehicleTypeDescActive: {
    color: '#78350F',
    fontWeight: '600',
  },
  checkIndicator: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkIndicatorActive: {
    borderColor: '#F59E0B',
    backgroundColor: '#FACC15',
  },
  checkIndicatorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E2E8F0',
  },
  bankSelectedBadge: {
    fontSize: 12,
    color: '#475569',
  },
  bankSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    marginBottom: 10,
    height: 42,
  },
  searchIconText: {
    fontSize: 14,
    marginRight: 8,
  },
  bankSearchInput: {
    flex: 1,
    color: '#0F172A',
    fontSize: 13,
    paddingVertical: 8,
  },
  clearSearchBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
  },
  clearSearchBtnText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  bankChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  bankChipActive: {
    borderColor: '#E2E8F0',
    backgroundColor: '#F1F5F9',
  },
  bankChipText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '600',
  },
  bankChipTextActive: {
    color: '#0F172A',
    fontWeight: '800',
  },
  noBankFoundBox: {
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    width: '100%',
    alignItems: 'center',
  },
  noBankFoundText: {
    color: '#0F172A',
    fontSize: 12,
    marginBottom: 6,
  },
  resetBankBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
  },
  resetBankBtnText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  contractCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 16,
  },
  contractHeader: {
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 12,
    marginBottom: 14,
  },
  contractHeaderTitle: {
    color: '#0F172A',
    fontSize: 15.5,
    fontWeight: '800',
  },
  contractHeaderDate: {
    color: '#0F172A',
    fontSize: 12,
    marginTop: 4,
  },
  clauseItem: {
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 12,
    marginBottom: 12,
  },
  clauseTitle: {
    color: '#0F172A',
    fontSize: 14.5,
    fontWeight: '700',
    marginBottom: 6,
  },
  clauseBody: {
    color: '#0F172A',
    fontSize: 13.5,
    lineHeight: 21,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 12,
    gap: 12,
    marginTop: 16,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#71717A',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    backgroundColor: '#F8FAFC',
  },
  checkboxActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  checkmark: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  checkboxLabel: {
    flex: 1,
    color: '#0F172A',
    fontSize: 13.5,
    lineHeight: 20,
  },
  submitBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  submitBtnDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  submitBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  submitBtnTextDisabled: {
    color: '#64748B',
  },
  submitDisclaimer: {
    color: '#64748B',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 16,
    marginBottom: 14,
  },
  bottomLinkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  bottomLinkSub: {
    color: '#475569',
    fontSize: 13,
  },
  bottomLinkAction: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  oauthLinkedCard: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  oauthLinkedTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#065F46',
    marginBottom: 4,
  },
  oauthLinkedSub: {
    fontSize: 12,
    color: '#047857',
    lineHeight: 17,
  },
  oauthQuickBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  oauthQuickTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 10,
  },
  oauthQuickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  oauthQuickBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  oauthQuickBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  oauthQuickBtnFb: {
    flex: 1,
    backgroundColor: '#1877F2',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  oauthQuickBtnFbText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
