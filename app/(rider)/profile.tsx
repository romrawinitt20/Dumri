import React, { useCallback, useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  ActivityIndicator,
  Alert,
  Platform,
  Modal,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import { IMAGE_UPLOAD_SPECS } from '../../src/utils/imageCompression';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { OrderVoiceAlertService } from '../../src/services/orderVoiceAlertService';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { FleetService } from '../../src/services/fleetService';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { BankLogo } from '../../src/components/BankLogo';
import { BankSelectDropdown } from '../../src/components/BankSelectDropdown';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { PartnerHelpGuideModal } from '../../src/components/PartnerHelpGuideModal';
import { switchModalSafely } from '../../src/utils/modalTransition';
import { AlertReadinessGateModal } from '../../src/components/AlertReadinessGateModal';
import {
  checkAlertReadiness,
  type AlertReadinessState,
} from '../../src/services/alertReadinessService';
import { AccountDeletionModal } from '../../src/components/AccountDeletionModal';
import { AccountDeletionService } from '../../src/services/accountDeletionService';
import { VehicleSelectAutocomplete } from '../../src/components/VehicleSelectAutocomplete';
import {
  RiderProfileService,
  DirectRiderUpdateInput,
  SensitiveRiderUpdateInput,
} from '../../src/services/riderProfileService';
import { DemoStore } from '../../src/services/demoStore';
import { isValidEmailAddress } from '../../src/utils/dailyEarningsEmail';
import type { RiderProfile, RiderProfileChangeRequest } from '../../src/types/database.types';

import { BANK_OPTIONS, BankOption } from '../../src/constants/banks';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';

const ZONE_OPTIONS = [
  { id: 2, name: 'โซนท่าคันโท', desc: 'พื้นที่เขตอำเภอท่าคันโทและชุมชนใกล้เคียง' },
  { id: 3, name: 'โซนศรีธาตุ', desc: 'พื้นที่เขตอำเภอศรีธาตุและตลาดชุมชน' },
];

function normalizeEditableVehicleType(
  raw?: string | null,
  dualHint = false
): 'motorcycle' | 'car' | 'dual' {
  const v = String(raw || '').trim().toLowerCase();
  if (dualHint || v === 'dual') return 'dual';
  if (v === 'car' || v.includes('รถยนต์')) return 'car';
  return 'motorcycle';
}

function formatRiderVehicleTypeLabel(raw?: string | null, dualHint = false): string {
  const key = normalizeEditableVehicleType(raw, dualHint);
  if (key === 'dual') {
    return '2 คัน (มอเตอร์ไซค์ + รถยนต์) • Dual Vehicle (Moto + Car)';
  }
  if (key === 'car') {
    return 'รถยนต์ (Car)';
  }
  return 'มอเตอร์ไซค์ (Motorcycle)';
}

export default function RiderProfileScreen() {
  const router = useRouter();
  const { profile: authProfile, signOut, updateProfile } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(16);
  const [deleteAccountModalVisible, setDeleteAccountModalVisible] = useState(false);
  const [readinessGateVisible, setReadinessGateVisible] = useState(false);
  const [readinessState, setReadinessState] = useState<AlertReadinessState | null>(null);
  const riderId = Number(authProfile?.id || 0);
  const cachedData = riderId > 0 ? RiderProfileService.getCachedRiderProfileSync(riderId) : null;
  const cachedRp = cachedData?.profile ?? null;
  const cachedResolvedDual = cachedRp
    ? cachedRp.vehicle_type === 'dual' ||
      Boolean(cachedRp.motorcycle_plate && cachedRp.car_plate)
    : false;
  const cachedInitialEmail = (cachedRp?.report_email || cachedData?.email || '').trim();

  const [loading, setLoading] = useState(!cachedData);
  const [saving, setSaving] = useState(false);

  // Original data from server/storage
  const [originalProfile, setOriginalProfile] = useState<RiderProfile | null>(cachedRp);
  const [originalFullName, setOriginalFullName] = useState(cachedData?.fullName ?? '');
  const [originalPhone, setOriginalPhone] = useState(cachedData?.phone ?? '');

  // 1. Visual & Avatar (Direct Update)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(cachedData?.avatarUrl ?? null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // 2. General Service Fields (Direct Update)
  const [vehicleModel, setVehicleModel] = useState(cachedRp?.vehicle_model || '');
  const [zone, setZone] = useState(cachedRp?.zone || 'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)');
  const [isOnline, setIsOnline] = useState(cachedRp?.is_online ?? true);
  const [reportEmail, setReportEmail] = useState(
    isValidEmailAddress(cachedInitialEmail) ? cachedInitialEmail : ''
  );
  const [dailyEmailEnabled, setDailyEmailEnabled] = useState(cachedRp?.daily_email_enabled ?? true);

  // 3. Sensitive Fields (Require Admin Approval)
  const [fullName, setFullName] = useState(cachedData?.fullName || '');
  const [phone, setPhone] = useState(cachedData?.phone || '');
  const [nationalId, setNationalId] = useState(cachedRp?.national_id || '');
  const [licenseNo, setLicenseNo] = useState(cachedRp?.license_no || '');
  const [vehiclePlate, setVehiclePlate] = useState(cachedRp?.vehicle_plate || '');
  const [vehicleType, setVehicleType] = useState<'motorcycle' | 'car' | 'dual' | string>(
    cachedRp ? normalizeEditableVehicleType(cachedRp.vehicle_type, cachedResolvedDual) : 'motorcycle'
  );
  const [motorcyclePlate, setMotorcyclePlate] = useState(
    cachedRp?.motorcycle_plate || cachedRp?.vehicle_plate || ''
  );
  const [motorcycleModel, setMotorcycleModel] = useState(
    cachedRp?.motorcycle_model || cachedRp?.vehicle_model || ''
  );
  const [motorcycleLicenseNo, setMotorcycleLicenseNo] = useState(
    cachedRp?.motorcycle_license_no || cachedRp?.license_no || ''
  );
  const [carPlate, setCarPlate] = useState(cachedRp?.car_plate || '');
  const [carModel, setCarModel] = useState(cachedRp?.car_model || '');
  const [carLicenseNo, setCarLicenseNo] = useState(cachedRp?.car_license_no || '');

  const isDualProfile =
    originalProfile?.vehicle_type === 'dual' ||
    Boolean(originalProfile?.motorcycle_plate && originalProfile?.car_plate);
  const isEditingDual = normalizeEditableVehicleType(vehicleType) === 'dual';
  const isCar =
    !isDualProfile &&
    ((originalProfile?.vehicle_type || '').toLowerCase().includes('car') ||
      (originalProfile?.vehicle_type || '').includes('รถยนต์') ||
      vehicleType === 'car');

  const [bankName, setBankName] = useState(cachedRp?.bank_name || 'ไทยพาณิชย์ (SCB)');
  const [bankAccount, setBankAccount] = useState(cachedRp?.bank_account || '');
  const [bankAccountName, setBankAccountName] = useState(
    cachedRp?.bank_account_name || cachedData?.fullName || ''
  );
  const [changeReason, setChangeReason] = useState('');
  const [driverLicensePhoto, setDriverLicensePhoto] = useState<string | null>(
    cachedRp?.driver_license_photo_url || null
  );
  const [vehiclePhoto, setVehiclePhoto] = useState<string | null>(
    cachedRp?.vehicle_photo_url || null
  );
  const [supportingPhoto, setSupportingPhoto] = useState<string | null>(null);

  // 4. Pending / Latest Change Request
  const [activeRequest, setActiveRequest] = useState<RiderProfileChangeRequest | null>(null);
  const [latestRequest, setLatestRequest] = useState<RiderProfileChangeRequest | null>(null);

  // 5. Sensitive Edit Mode Toggle
  const [isEditingSensitive, setIsEditingSensitive] = useState(false);
  const [submittingSensitive, setSubmittingSensitive] = useState(false);

  // 6. Interactive Stat & Vehicle Detail Modals (กดดูข้อมูลรายละเอียดได้)
  const [activeDetailModal, setActiveDetailModal] = useState<'rating' | 'orders' | 'payout' | 'vehicle' | null>(null);
  const [riderReview, setRiderReview] = useState<{ average: number; count: number; newCount: number }>({
    average: 0,
    count: 0,
    newCount: 0,
  });
  const [completedOrdersCount, setCompletedOrdersCount] = useState(
    Number(cachedRp?.completed_jobs ?? 0)
  );
  const [totalDistanceKm, setTotalDistanceKm] = useState(0);
  const [totalEarnedPayout, setTotalEarnedPayout] = useState(
    Number(cachedRp?.total_earned ?? 0)
  );

  // 7. Report Issue Modal
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [helpGuideVisible, setHelpGuideVisible] = useState(false);

  const skipInitialFocusRef = useRef<number>(0);

  useEffect(() => {
    loadData();
  }, [riderId]);

  useFocusEffect(
    useCallback(() => {
      if (!riderId) return;
      if (skipInitialFocusRef.current !== riderId) {
        skipInitialFocusRef.current = riderId;
        return;
      }
      // Re-sync online status toggled in Home tab immediately on focus
      AsyncStorage.getItem('dumri_rider_is_online')
        .then((stored) => {
          if (stored !== null) {
            setIsOnline(stored === 'true');
          } else {
            RiderProfileService.getRiderProfile(riderId)
              .then((res) => {
                if (typeof res?.profile?.is_online === 'boolean') {
                  setIsOnline(res.profile.is_online);
                }
              })
              .catch(() => {});
          }
        })
        .catch(() => {});
      DemoStore.getRiderReviewSummary(riderId)
        .then((rev) => setRiderReview(rev))
        .catch(() => {});
    }, [riderId])
  );

  const loadData = async () => {
    if (!riderId) {
      setLoading(false);
      return;
    }
    try {
      if (!RiderProfileService.getCachedRiderProfileSync(riderId) && !originalProfile) {
        setLoading(true);
      }

      const [data, storedOnline, actReq, revSummary, latReq] = await Promise.all([
        RiderProfileService.getRiderProfile(riderId),
        AsyncStorage.getItem('dumri_rider_is_online').catch(() => null),
        RiderProfileService.getActiveChangeRequest(riderId).catch(() => null),
        DemoStore.getRiderReviewSummary(riderId).catch(() => null),
        RiderProfileService.getLatestChangeRequest(riderId).catch(() => null),
      ]);
      const rProfile = data.profile;

      setOriginalProfile(rProfile);
      setOriginalFullName(data.fullName);
      setOriginalPhone(data.phone);

      // Visuals
      setAvatarUrl(data.avatarUrl);

      // General
      setVehicleModel(rProfile.vehicle_model || '');
      setZone(rProfile.zone || 'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)');
      const initialEmail = (rProfile.report_email || data.email || '').trim();
      setReportEmail(isValidEmailAddress(initialEmail) ? initialEmail : '');
      setDailyEmailEnabled(rProfile.daily_email_enabled ?? true);

      if (storedOnline !== null) {
        setIsOnline(storedOnline === 'true');
      } else {
        setIsOnline(rProfile.is_online ?? false);
      }

      // Sensitive
      const resolvedDual =
        rProfile.vehicle_type === 'dual' ||
        Boolean(rProfile.motorcycle_plate && rProfile.car_plate);
      setFullName(data.fullName || '');
      setPhone(data.phone || '');
      setNationalId(rProfile.national_id || '');
      setLicenseNo(rProfile.license_no || '');
      setVehiclePlate(rProfile.vehicle_plate || '');
      setVehicleType(normalizeEditableVehicleType(rProfile.vehicle_type, resolvedDual));
      setMotorcyclePlate(rProfile.motorcycle_plate || rProfile.vehicle_plate || '');
      setMotorcycleModel(rProfile.motorcycle_model || rProfile.vehicle_model || '');
      setMotorcycleLicenseNo(rProfile.motorcycle_license_no || rProfile.license_no || '');
      setCarPlate(rProfile.car_plate || '');
      setCarModel(rProfile.car_model || '');
      setCarLicenseNo(rProfile.car_license_no || '');
      setBankName(rProfile.bank_name || 'ไทยพาณิชย์ (SCB)');
      setBankAccount(rProfile.bank_account || '');
      setBankAccountName(rProfile.bank_account_name || data.fullName || '');
      setDriverLicensePhoto(rProfile.driver_license_photo_url || null);
      setVehiclePhoto(rProfile.vehicle_photo_url || null);

      // Change requests (getLatestChangeRequest coalesces onto the exact same in-flight RPC)
      setActiveRequest(actReq);
      setLatestRequest(latReq);

      // Stats directly from rider_profiles (no unfiltered DemoStore.getOrders())
      if (revSummary) {
        setRiderReview(revSummary);
      }
      setCompletedOrdersCount(Number(rProfile.completed_jobs ?? 0));
      setTotalEarnedPayout(Number(Number(rProfile.total_earned ?? 0).toFixed(2)));
    } catch (err: any) {
      console.warn('Error loading rider profile:', err?.message);
    } finally {
      setLoading(false);
    }
  };

  const showAlert = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      window.alert(`${title}\n${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  // Image Pickers (Camera or Gallery choice)
  const handlePickAvatar = async () => {
    if (!riderId || uploadingAvatar) return;
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปโปรไฟล์ไรเดอร์',
        allowsEditing: true,
        aspect: [1, 1],
        preset: 'avatar',
        base64: true,
      });
      if (asset) {
        setUploadingAvatar(true);
        const uploaded = await StorageUploadService.uploadAvatar(
          riderId,
          asset.uri,
          asset.base64,
          avatarUrl || null
        );
        await RiderProfileService.updateDirectProfile(riderId, { avatarUrl: uploaded.url });
        setAvatarUrl(uploaded.url);
        if (authProfile?.id === riderId) {
          await updateProfile({ avatar_url: uploaded.url });
        }
        showAlert('อัปเดตรูปโปรไฟล์สำเร็จ', 'บันทึกรูปโปรไฟล์ไรเดอร์ลงระบบเรียบร้อยแล้ว');
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปโปรไฟล์ได้');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handlePickLicensePhoto = async () => {
    if (!riderId) return;
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปถ่ายใบอนุญาตขับขี่',
        allowsEditing: true,
        aspect: [4, 3],
        preset: 'kyc',
        base64: true,
      });
      if (asset) {
        const uploaded = await StorageUploadService.uploadKycDocument(
          riderId,
          'driver_license',
          asset.uri,
          asset.base64
        );
        setDriverLicensePhoto(uploaded.url);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปใบขับขี่ได้');
    }
  };

  const handlePickVehiclePhoto = async () => {
    if (!riderId) return;
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปถ่ายยานพาหนะ',
        allowsEditing: true,
        aspect: [4, 3],
        preset: 'vehicle',
        base64: true,
      });
      if (asset) {
        const uploaded = await StorageUploadService.uploadKycDocument(
          riderId,
          'vehicle_photo',
          asset.uri,
          asset.base64
        );
        setVehiclePhoto(uploaded.url);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปยานพาหนะได้');
    }
  };

  const handlePickSupportingPhoto = async () => {
    if (!riderId) return;
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปถ่ายหน้าสมุดบัญชีธนาคาร',
        allowsEditing: true,
        aspect: [4, 3],
        preset: 'kyc',
        base64: true,
      });
      if (asset) {
        const uploaded = await StorageUploadService.uploadKycDocument(
          riderId,
          'rider_bankbook',
          asset.uri,
          asset.base64
        );
        setSupportingPhoto(uploaded.url);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปหน้าสมุดบัญชีได้');
    }
  };

  const syncRiderOnlineStateLive = async (nextOnline: boolean): Promise<boolean> => {
    if (!riderId) return false;
    if (nextOnline && Platform.OS !== 'web') {
      const state = await checkAlertReadiness('rider', riderId);
      setReadinessState(state);
      if (!state.isReadyToWork) {
        setReadinessGateVisible(true);
        return false;
      }
    }
    const persistLocalOnline = async (onlineFlag: boolean) => {
      await OrderVoiceAlertService.setRiderOnline(onlineFlag);
      await AsyncStorage.setItem('dumri_rider_is_online', onlineFlag ? 'true' : 'false');
      await AsyncStorage.setItem('dumri_rider_tracking_active', onlineFlag ? 'true' : 'false');
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('dumri_rider_is_online', onlineFlag ? 'true' : 'false');
        window.localStorage.setItem('dumri_rider_tracking_active', onlineFlag ? 'true' : 'false');
      }
    };
    const promptGoWalletForOnlineError = (msg: string) => {
      if (Platform.OS === 'web') {
        const goWallet =
          typeof window !== 'undefined'
            ? window.confirm(`เปิดออนไลน์รับงานไม่สำเร็จ\n\n${msg}\n\nกดตกลงเพื่อไปหน้ากระเป๋าเงินและเคลียร์ยอด`)
            : false;
        if (goWallet) router.push('/(rider)/wallet');
      } else {
        Alert.alert('เปิดออนไลน์รับงานไม่สำเร็จ', msg, [
          { text: 'ปิด', style: 'cancel' },
          { text: 'ไปเคลียร์ยอด →', onPress: () => router.push('/(rider)/wallet') },
        ]);
      }
    };

    if (nextOnline) {
      try {
        const { error: rpcErr } = await supabase.rpc('fn_rider_set_online', {
          p_is_online: true,
        });
        if (rpcErr) {
          setIsOnline(false);
          await persistLocalOnline(false);
          promptGoWalletForOnlineError(
            rpcErr.message || 'ไม่สามารถเปิดออนไลน์ได้ กรุณาตรวจสอบยอดค้างในกระเป๋าเงินครับ'
          );
          return false;
        }
      } catch (err: any) {
        setIsOnline(false);
        await persistLocalOnline(false);
        promptGoWalletForOnlineError(
          err?.message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อเปิดออนไลน์ได้ กรุณาลองใหม่อีกครั้ง'
        );
        return false;
      }
      setIsOnline(true);
      await persistLocalOnline(true);
      return true;
    }

    setIsOnline(false);
    try {
      const { error: rpcErr } = await supabase.rpc('fn_rider_set_online', {
        p_is_online: false,
      });
      if (rpcErr) {
        await FleetService.setRiderOnlineStatus(riderId, false);
      }
    } catch {
      await FleetService.setRiderOnlineStatus(riderId, false);
    }
    await persistLocalOnline(false);
    return true;
  };

  // 1. Save direct general store/rider info (มีผลทันที)
  const handleSaveGeneralInfo = async () => {
    if (!riderId) return;
    try {
      setSaving(true);

      const trimmedReportEmail = reportEmail.trim();
      if (trimmedReportEmail && !isValidEmailAddress(trimmedReportEmail)) {
        showAlert('รูปแบบอีเมลไม่ถูกต้อง', 'กรุณากรอกอีเมลให้ถูกต้อง เช่น rider@gmail.com หรือเว้นว่างไว้หากไม่ต้องการรับทางอีเมล');
        return;
      }

      if (isOnline && Platform.OS !== 'web') {
        const state = await checkAlertReadiness('rider', riderId);
        setReadinessState(state);
        if (!state.isReadyToWork) {
          setIsOnline(false);
          setReadinessGateVisible(true);
          return;
        }
      }

      const directInput: DirectRiderUpdateInput = {
        avatarUrl,
        zone,
        isOnline,
        reportEmail: trimmedReportEmail || null,
        dailyEmailEnabled,
      };

      await RiderProfileService.updateDirectProfile(riderId, directInput);
      const onlineSynced = await syncRiderOnlineStateLive(isOnline);
      if (isOnline && !onlineSynced) return;
      showAlert('บันทึกสำเร็จ', 'อัปเดตข้อมูลทั่วไป รูปโปรไฟล์ และสถานะรับงานเรียบร้อยแล้ว (มีผลทันที)');
      await loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถบันทึกข้อมูลได้');
    } finally {
      setSaving(false);
    }
  };

  // 2. Submit sensitive profile update request to Admin (ส่งให้แอดมินอนุมัติ)
  const handleSubmitSensitiveRequest = async () => {
    if (!riderId) return;
    try {
      setSubmittingSensitive(true);

      const cleanPhone = phone.trim().replace(/[^0-9]/g, '');
      if (!cleanPhone || cleanPhone.length < 9) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์ที่ถูกต้อง (9-10 หลัก)');
        return;
      }
      if (!fullName.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุลจริง');
        return;
      }
      const normalizedTargetType = normalizeEditableVehicleType(vehicleType);
      const cleanMotoPlate = motorcyclePlate.trim();
      const cleanMotoModel = motorcycleModel.trim();
      const cleanMotoLicense = motorcycleLicenseNo.trim();
      const cleanCarPlate = carPlate.trim();
      const cleanCarModel = carModel.trim();
      const cleanCarLicense = carLicenseNo.trim();

      if (normalizedTargetType === 'dual') {
        if (!cleanMotoPlate || !cleanCarPlate) {
          showAlert(
            'ข้อมูลไม่ครบถ้วน',
            'โหมด 2 คัน กรุณาระบุหมายเลขทะเบียนรถทั้งมอเตอร์ไซค์และรถยนต์ให้ครบถ้วน'
          );
          return;
        }
        if (!cleanMotoLicense || !cleanCarLicense) {
          showAlert(
            'ข้อมูลไม่ครบถ้วน',
            'โหมด 2 คัน กรุณาระบุเลขที่ใบอนุญาตขับขี่ทั้งรถจักรยานยนต์และรถยนต์ให้ครบถ้วน'
          );
          return;
        }
      } else {
        if (!licenseNo.trim()) {
          showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่ใบอนุญาตขับขี่ (บังคับต้องมี)');
          return;
        }
        if (!vehiclePlate.trim()) {
          showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุหมายเลขทะเบียนรถ');
          return;
        }
        if (!vehicleModel.trim()) {
          showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุยี่ห้อ รุ่น และสีรถที่ใช้ขับขี่จริง');
          return;
        }
      }
      if (!bankAccount.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินค่ารอบ');
        return;
      }

      const cleanName = fullName.trim();
      const cleanPlate =
        normalizedTargetType === 'dual' ? cleanMotoPlate : vehiclePlate.trim();
      const cleanLicense =
        normalizedTargetType === 'dual' ? cleanMotoLicense : licenseNo.trim();
      const cleanBankName = bankName.trim();
      const cleanBankAccount = bankAccount.trim().replace(/[^0-9-]/g, '');

      const origNormalizedType = normalizeEditableVehicleType(
        originalProfile?.vehicle_type,
        isDualProfile
      );

      // Check if anything actually changed compared to current approved data
      const hasChange =
        cleanPhone !== originalPhone.trim().replace(/[^0-9]/g, '') ||
        cleanName !== originalFullName.trim() ||
        normalizedTargetType !== origNormalizedType ||
        cleanPlate !== (originalProfile?.vehicle_plate || '').trim() ||
        (normalizedTargetType !== 'dual' &&
          vehicleModel.trim() !== (originalProfile?.vehicle_model || '').trim()) ||
        cleanLicense !== (originalProfile?.license_no || '').trim() ||
        (normalizedTargetType === 'dual' &&
          (cleanMotoPlate !== (originalProfile?.motorcycle_plate || '').trim() ||
            cleanMotoModel !== (originalProfile?.motorcycle_model || '').trim() ||
            cleanMotoLicense !== (originalProfile?.motorcycle_license_no || '').trim() ||
            cleanCarPlate !== (originalProfile?.car_plate || '').trim() ||
            cleanCarModel !== (originalProfile?.car_model || '').trim() ||
            cleanCarLicense !== (originalProfile?.car_license_no || '').trim())) ||
        cleanBankName !== (originalProfile?.bank_name || '').trim() ||
        cleanBankAccount !== (originalProfile?.bank_account || '').trim().replace(/[^0-9-]/g, '') ||
        bankAccountName.trim() !==
          (originalProfile?.bank_account_name || originalFullName || '').trim() ||
        driverLicensePhoto !== (originalProfile?.driver_license_photo_url || null) ||
        vehiclePhoto !== (originalProfile?.vehicle_photo_url || null) ||
        supportingPhoto !== null;

      if (!hasChange) {
        showAlert('ไม่พบการเปลี่ยนแปลง', 'ข้อมูลที่ระบุตรงกับข้อมูลที่อนุมัติแล้วในปัจจุบัน ไม่จำเป็นต้องยื่นคำขอใหม่ครับ');
        setIsEditingSensitive(false);
        return;
      }

      const sensitiveInput: SensitiveRiderUpdateInput = {
        fullName: cleanName,
        phone: cleanPhone,
        nationalId: nationalId.trim() || originalProfile?.national_id,
        licenseNo: cleanLicense,
        vehiclePlate: cleanPlate,
        vehicleType: normalizedTargetType,
        vehicleModel:
          normalizedTargetType === 'dual'
            ? cleanMotoModel || vehicleModel.trim()
            : vehicleModel.trim(),
        motorcyclePlate: normalizedTargetType === 'dual' ? cleanMotoPlate : undefined,
        motorcycleModel: normalizedTargetType === 'dual' ? cleanMotoModel : undefined,
        motorcycleLicenseNo: normalizedTargetType === 'dual' ? cleanMotoLicense : undefined,
        carPlate: normalizedTargetType === 'dual' ? cleanCarPlate : undefined,
        carModel: normalizedTargetType === 'dual' ? cleanCarModel : undefined,
        carLicenseNo: normalizedTargetType === 'dual' ? cleanCarLicense : undefined,
        bankName: cleanBankName,
        bankAccount: cleanBankAccount,
        bankAccountName: bankAccountName.trim() || cleanName,
        reason: changeReason.trim(),
        driverLicensePhotoUri: driverLicensePhoto,
        vehiclePhotoUri: vehiclePhoto,
        supportingPhotoUri: supportingPhoto,
      };

      const newRequest = await RiderProfileService.requestSensitiveProfileUpdate(
        riderId,
        sensitiveInput
      );
      setActiveRequest(newRequest);
      setLatestRequest(newRequest);
      setIsEditingSensitive(false);

      showAlert(
        'ส่งคำขอสำเร็จ',
        'ระบบได้ส่งข้อมูลที่ขอเปลี่ยนแปลงไปยังแอดมินเพื่อตรวจสอบและอนุมัติเรียบร้อยแล้วครับ!\n\nข้อมูลเดิมจะยังคงถูกใช้งานต่อไป จนกว่าแอดมินจะดำเนินการอนุมัติ'
      );

      await loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถส่งคำขอได้');
    } finally {
      setSubmittingSensitive(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#FB923C" />
        <Text style={styles.loadingText}>กำลังโหลดโปรไฟล์ไรเดอร์...</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, marginRight: 8 }}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/(rider)');
              }
            }}
            activeOpacity={0.8}
            accessibilityLabel="ย้อนกลับ"
          >
            <Text style={styles.backBtnText}>←</Text>
          </TouchableOpacity>
          <DumriHeaderLogo
            pageTitle="โปรไฟล์ไรเดอร์"
            pageSubtitle="ข้อมูลผู้ขับขี่, ยานพาหนะ และบัญชีรับเงิน"
            style={{ flex: 1, minWidth: 0 }}
          />
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <ScreenGuideHelpButton app="rider" topic="rider_profile_kyc" compact />
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={loadData}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#0F172A" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* ========================================================================= */}
        {/* SECTION 1: RIDER AVATAR (ไม่มีรูปปก/ไม่มีแบนเนอร์)                        */}
        {/* ========================================================================= */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.badgeNeutral}>
              <Text style={styles.badgeText}>1</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>รูปถ่ายโปรไฟล์ไรเดอร์</Text>
              <Text style={styles.sectionSub}>
                {IMAGE_UPLOAD_SPECS.avatar.label}
              </Text>
            </View>
          </View>

          {/* Rider Avatar */}
          <View style={styles.avatarRow}>
            <View style={styles.avatarBox}>
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
              ) : (
                <View style={[styles.avatarImage, styles.emptyAvatar]}>
                  <TabIcon name="scooter" color="#0F172A" size={28} />
                </View>
              )}
            </View>
            <View style={{ flex: 1, marginLeft: 16 }}>
              <Text style={styles.avatarNameText}>{originalFullName || authProfile?.full_name || 'ไรเดอร์ DUMRI'}</Text>
              <Text style={styles.avatarSubText}>
                <Text style={{ color: '#0F172A', fontWeight: '800' }}>Dumri</Text> Rider Partner ·{' '}
                {isDualProfile
                  ? `2 คัน (${originalProfile?.motorcycle_model || 'มอเตอร์ไซค์'} + ${originalProfile?.car_model || 'รถยนต์'})`
                  : vehicleModel || 'ยังไม่ระบุรุ่นรถ'}
              </Text>
              <TouchableOpacity
                style={[styles.changeAvatarBtn, uploadingAvatar && { opacity: 0.65 }]}
                onPress={handlePickAvatar}
                disabled={uploadingAvatar}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {uploadingAvatar ? (
                    <ActivityIndicator size="small" color="#0F172A" />
                  ) : (
                    <TabIcon name="camera" color="#0F172A" size={14} />
                  )}
                  <Text style={styles.changeAvatarBtnText}>
                    {uploadingAvatar ? 'กำลังบันทึก...' : 'เปลี่ยนรูปโปรไฟล์'}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Prominent Rider Guide & Cash-Job Rules Card (near top for easy discovery) */}
        <TouchableOpacity
          style={{
            backgroundColor: '#EFF6FF',
            borderWidth: 1.5,
            borderColor: '#93C5FD',
            borderRadius: 14,
            padding: 14,
            marginBottom: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
          onPress={() => router.push('/(rider)/guide' as any)}
          activeOpacity={0.85}
        >
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              backgroundColor: '#DBEAFE',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <TabIcon name="book" size={20} color="#0369A1" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#0C4A6E', fontSize: 14, fontWeight: '900' }}>
              คู่มือไรเดอร์ & กฎการเงิน / เกณฑ์เคลม
            </Text>
            <Text style={{ color: '#0369A1', fontSize: 11.5, marginTop: 2 }}>
              เติมเงินรับงานเงินสด (Prepaid) • เกณฑ์เคลม • วิธีแก้ปัญหาหน้างาน
            </Text>
          </View>
          <Text style={{ color: '#0369A1', fontSize: 13, fontWeight: '900' }}>เปิด →</Text>
        </TouchableOpacity>

        {/* ========================================================================= */}
        {/* SECTION 2: SERVICE & WORK ZONE (สถิติและพื้นที่วิ่งงาน - มีผลทันที)        */}
        {/* ========================================================================= */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.badgeNeutral}>
              <Text style={styles.badgeText}>2</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>การรับงานและพื้นที่วิ่งงาน</Text>
              <Text style={styles.sectionSub}>สถานะพร้อมรับงาน, โซนวิ่งงาน และอีเมลรับสรุปรายได้ (แก้ไขมีผลทันที)</Text>
            </View>
          </View>

          {/* Online / Offline Status Toggle */}
          <View style={styles.statusToggleCard}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <Text style={styles.statusToggleTitle}>สถานะพร้อมรับงานวิ่งส่งอาหาร</Text>
              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: isOnline ? '#22C55E' : '#94A3B8' },
                  ]}
                />
                <Text style={styles.statusText}>
                  {isOnline ? 'ออนไลน์พร้อมรับงานออเดอร์' : 'ออฟไลน์ / พักงานชั่วคราว'}
                </Text>
              </View>
            </View>
            <DumriSwitch
              value={isOnline}
              onValueChange={(val) => {
                void syncRiderOnlineStateLive(val);
              }}
            />
          </View>

          {/* ขอบเขตการวิ่งงาน: ขับได้ทุกโซนทั่วประเทศ ไม่จำกัดพื้นที่ */}
          <View style={styles.inputGroup}>
            <View style={styles.nationwideProfileCard}>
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
                คุณสามารถเปิดออนไลน์รับงานได้ทุกที่ทั่วประเทศ ระบบจะค้นหาและจ่ายงานอัตโนมัติตามพิกัด GPS จริงแบบ Real-time ณ ตำแหน่งที่คุณอยู่
              </Text>

              {/* ป้ายแจ้งระบบการดูแลปัญหาประจำโซน */}
              <View style={styles.problemRoutingBox}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <TabIcon name="shield" color="#059669" size={15} />
                  <Text style={styles.problemRoutingTitle}>การดูแลเมื่อเกิดปัญหา / มีเหตุฉุกเฉิน</Text>
                </View>
                <Text style={styles.problemRoutingText}>
                  หากเกิดปัญหาในออเดอร์ (เช่น ลูกค้าไม่รับสาย, ขอยกเลิกงาน, หรือเกิดเหตุฉุกเฉิน) ระบบจะตรวจสอบพิกัด GPS จริงของออเดอร์นั้น และส่งเรื่องแจ้งเตือนตรงไปยัง <Text style={{ fontWeight: '800', color: '#065F46' }}>แอดมินประจำโซนที่รับผิดชอบพื้นที่เกิดเหตุ</Text> ทันที
                </Text>
              </View>
            </View>
          </View>

          {/* Approved Vehicle Summary (Read-Only; changes must go through Section 3 Admin Approval) */}
          <View style={[styles.inputGroup, { marginBottom: 18 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Text style={styles.label}>ยานพาหนะที่ผ่านการตรวจสอบอนุมัติแล้ว</Text>
              <TouchableOpacity
                onPress={() => setActiveDetailModal('vehicle')}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <TabIcon name={isCar ? 'car' : 'scooter'} color="#0F172A" size={14} />
                  <Text style={styles.inspectVehicleLink}>ดูรายละเอียดรถ ↗</Text>
                </View>
              </TouchableOpacity>
            </View>
            <View
              style={{
                padding: 12,
                borderRadius: 12,
                backgroundColor: '#F8FAFC',
                borderWidth: 1,
                borderColor: '#E2E8F0',
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                {formatRiderVehicleTypeLabel(originalProfile?.vehicle_type, isDualProfile)}
              </Text>
              {isDualProfile ? (
                <>
                  <Text style={{ fontSize: 12.5, color: '#334155' }}>
                    🏍️ {originalProfile?.motorcycle_plate || originalProfile?.vehicle_plate || '-'} •{' '}
                    {originalProfile?.motorcycle_model || originalProfile?.vehicle_model || 'ยังไม่ระบุรุ่น/สี'}
                  </Text>
                  <Text style={{ fontSize: 12.5, color: '#334155' }}>
                    🚗 {originalProfile?.car_plate || '-'} • {originalProfile?.car_model || 'ยังไม่ระบุรุ่น/สี'}
                  </Text>
                </>
              ) : (
                <Text style={{ fontSize: 12.5, color: '#334155' }}>
                  ทะเบียน {originalProfile?.vehicle_plate || '-'} •{' '}
                  {originalProfile?.vehicle_model || 'ยังไม่ระบุยี่ห้อ/รุ่น/สีรถ'}
                </Text>
              )}
              <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                🔒 การเปลี่ยนประเภทรถ ทะเบียน รุ่น/สีรถ หรือเพิ่มรถคันที่ 2 ต้องยื่นคำขอให้แอดมินตรวจสอบในหมวดที่ 3 ด้านล่าง
              </Text>
            </View>
          </View>

          {/* Optional Daily Earnings Email Report (CFO AI Agent 06:00 BKK) */}
          <View
            style={{
              marginBottom: 16,
              padding: 14,
              borderRadius: 14,
              backgroundColor: '#F8FAFC',
              borderWidth: 1,
              borderColor: '#E2E8F0',
              gap: 10,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                  📧 อีเมลรับสรุปรายได้รายวัน (ไม่บังคับ)
                </Text>
                <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                  ทีมการเงิน AI (CFO พิมพ์ใจ) ส่งสรุปค่ารอบรับเต็ม 100% + พร้อมเพย์ T+1 ทุกเช้า 06:00 น. (หากไม่กรอก รับแจ้งเตือนในแอปแทนได้)
                </Text>
              </View>
              <Switch
                value={dailyEmailEnabled}
                onValueChange={setDailyEmailEnabled}
                trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                thumbColor={dailyEmailEnabled ? '#0F172A' : '#FFFFFF'}
              />
            </View>

            {dailyEmailEnabled && (
              <TextInput
                style={styles.input}
                placeholder="เช่น rider.dumri@gmail.com (เว้นว่างได้ถ้าไม่มีอีเมล)"
                placeholderTextColor="#71717A"
                keyboardType="email-address"
                autoCapitalize="none"
                value={reportEmail}
                onChangeText={setReportEmail}
              />
            )}
          </View>

          {/* Performance & Contract Highlights (กดดูข้อมูลรายละเอียดได้) */}
          <View style={{ marginBottom: 6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={styles.statsSectionHeading}>สถิติผลงานและส่วนแบ่งค่ารอบ</Text>
            <Text style={styles.statsSectionHint}>แตะที่การ์ดเพื่อดูรายละเอียด ↗</Text>
          </View>
          <View style={styles.statsSummaryGrid}>
            <TouchableOpacity
              style={styles.statBox}
              onPress={() => setActiveDetailModal('rating')}
              activeOpacity={0.75}
            >
              <View style={styles.statBoxTopRow}>
                <Text style={styles.statBoxLabel}>คะแนนรีวิว</Text>
                <Text style={styles.statChevron}>↗</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                <TabIcon name="star" color="#FACC15" size={15} />
                <Text style={styles.statBoxValue}>
                  {riderReview.count > 0 ? riderReview.average.toFixed(1) : '0.0'}
                </Text>
              </View>
              <Text style={styles.statBoxSub}>
                {riderReview.count > 0 ? `${riderReview.count} รีวิว · แตะดู` : 'ยังไม่มีรีวิว · แตะดู'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.statBox}
              onPress={() => setActiveDetailModal('orders')}
              activeOpacity={0.75}
            >
              <View style={styles.statBoxTopRow}>
                <Text style={styles.statBoxLabel}>ส่งสำเร็จแล้ว</Text>
                <Text style={styles.statChevron}>↗</Text>
              </View>
              <Text style={styles.statBoxValue}>{completedOrdersCount}</Text>
              <Text style={styles.statBoxSub}>ออเดอร์ · แตะดู</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.statBox}
              onPress={() => setActiveDetailModal('payout')}
              activeOpacity={0.75}
            >
              <View style={styles.statBoxTopRow}>
                <Text style={styles.statBoxLabel}>ส่วนแบ่งค่ารอบ</Text>
                <Text style={styles.statChevron}>↗</Text>
              </View>
              <Text style={[styles.statBoxValue, { color: '#4ADE80' }]}>100%</Text>
              <Text style={styles.statBoxSub}>เต็มทุกบิล · แตะดู</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ========================================================================= */}
        {/* PENDING APPROVAL NOTICE BANNER (ถ้ามีคำขอรออนุมัติ)                      */}
        {/* ========================================================================= */}
        {activeRequest && activeRequest.status === 'pending' && (
          <View style={styles.pendingRequestCard}>
            <View style={styles.pendingHeaderRow}>
              <View style={styles.pendingBadge}>
                <Text style={styles.pendingBadgeText}>อยู่ระหว่างรอแอดมินอนุมัติ</Text>
              </View>
              <Text style={styles.pendingDate}>
                ส่งคำขอเมื่อ: {new Date(activeRequest.created_at).toLocaleDateString('th-TH')}
              </Text>
            </View>

            <Text style={styles.pendingTitle}>
              มีคำขอแก้ไขข้อมูลสำคัญ (ใบขับขี่ / ทะเบียนรถ / เบอร์โทร / บัญชีรับเงิน)
            </Text>
            <Text style={styles.pendingSub}>
              เพื่อความปลอดภัยและความถูกต้อง ข้อมูลเดิมยังคงมีผลใช้งานอยู่ จนกว่าแอดมินจะตรวจสอบและอนุมัติคำขอ
            </Text>

            <View style={styles.diffTable}>
              {activeRequest.requested_data.full_name !== activeRequest.current_data.full_name && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>ชื่อ-นามสกุล:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.full_name}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.full_name}</Text>
                </View>
              )}

              {activeRequest.requested_data.phone !== activeRequest.current_data.phone && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>เบอร์โทร:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.phone}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.phone}</Text>
                </View>
              )}

              {activeRequest.requested_data.license_no !== activeRequest.current_data.license_no && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>เลขใบขับขี่:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.license_no || '-'}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.license_no}</Text>
                </View>
              )}

              {activeRequest.requested_data.vehicle_type !==
                activeRequest.current_data.vehicle_type && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>ประเภทรถ:</Text>
                  <Text style={styles.diffCurrent}>
                    {formatRiderVehicleTypeLabel(activeRequest.current_data.vehicle_type)}
                  </Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>
                    {formatRiderVehicleTypeLabel(activeRequest.requested_data.vehicle_type)}
                  </Text>
                </View>
              )}

              {activeRequest.requested_data.vehicle_plate !== activeRequest.current_data.vehicle_plate && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>ทะเบียนรถ:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.vehicle_plate}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.vehicle_plate}</Text>
                </View>
              )}

              {(activeRequest.requested_data.vehicle_model || '') !==
                (activeRequest.current_data.vehicle_model || '') && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>รุ่น/สีรถ:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.vehicle_model || '-'}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.vehicle_model || '-'}</Text>
                </View>
              )}

              {(activeRequest.requested_data.bank_name !== activeRequest.current_data.bank_name ||
                activeRequest.requested_data.bank_account !== activeRequest.current_data.bank_account) && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>บัญชีธนาคาร:</Text>
                  <Text style={styles.diffCurrent}>
                    {activeRequest.current_data.bank_name} {activeRequest.current_data.bank_account}
                  </Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>
                    {activeRequest.requested_data.bank_name} {activeRequest.requested_data.bank_account}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Latest Rejection Notice */}
        {latestRequest && latestRequest.status === 'rejected' && !activeRequest && (
          <View style={styles.rejectedRequestCard}>
            <Text style={styles.rejectedTitle}>คำขอแก้ไขข้อมูลสำคัญล่าสุดไม่ผ่านการอนุมัติ</Text>
            <Text style={styles.rejectedReason}>
              เหตุผล: {latestRequest.rejection_reason || 'ข้อมูลไม่ตรงกับหลักฐานที่แนบ'}
            </Text>
            <Text style={styles.rejectedHint}>
              ท่านสามารถแก้ไขข้อมูลให้ถูกต้องและแนบรูปภาพใบขับขี่หรือสมุดบัญชีเพื่อยื่นคำขอใหม่ได้ด้านล่าง
            </Text>
          </View>
        )}

        {/* ========================================================================= */}
        {/* SECTION 3: SENSITIVE INFO (ข้อมูลสำคัญประจำไรเดอร์ - โชว์อย่างเดียว)       */}
        {/* ========================================================================= */}
        {!isEditingSensitive ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <View style={styles.badgeNeutral}>
                <Text style={styles.badgeText}>3</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={styles.sectionTitle}>ข้อมูลสำคัญประจำไรเดอร์</Text>
                  <View style={styles.verifiedBadge}>
                    <TabIcon name="check" color="#4ADE80" size={12} />
                    <Text style={styles.verifiedBadgeText}>อนุมัติแล้ว</Text>
                  </View>
                </View>
                <Text style={styles.sectionSub}>ใบอนุญาตขับขี่, ทะเบียนรถ, บัญชีรับเงิน และข้อมูลส่วนตัว</Text>
              </View>
            </View>

            {/* Read-Only Information Display Cards (โชว์อย่างเดียว) */}
            <View style={styles.readOnlyContainer}>
              {/* 3.1 Full Name */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="user" color="#0F172A" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ชื่อ-นามสกุลจริงไรเดอร์</Text>
                  <Text style={styles.readOnlyValue}>{originalFullName || authProfile?.full_name || 'ยังไม่ระบุ'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.2 Phone */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="phone" color="#0F172A" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>เบอร์โทรศัพท์มือถือติดต่อ</Text>
                  <Text style={styles.readOnlyValue}>{originalPhone || authProfile?.phone || 'ยังไม่ระบุ'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.3 National ID */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="card" color="#0F172A" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>
                    เลขประจำตัวประชาชน <Text style={{ color: '#EF4444' }}>(13 หลัก)</Text>
                  </Text>
                  <Text style={styles.readOnlyValue}>{originalProfile?.national_id || 'ยังไม่ระบุ'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.4 Driver License No */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="license" color="#0F172A" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>เลขที่ใบอนุญาตขับขี่รถจักรยานยนต์ / รถยนต์</Text>
                  {isDualProfile ? (
                    <View style={{ gap: 2 }}>
                      <Text style={styles.readOnlyValue}>
                        🏍️ จยย.:{' '}
                        {originalProfile?.motorcycle_license_no ||
                          originalProfile?.license_no ||
                          'ยังไม่ระบุเลขที่ใบขับขี่'}
                      </Text>
                      <Text style={styles.readOnlyValue}>
                        🚗 รถยนต์:{' '}
                        {originalProfile?.car_license_no ||
                          originalProfile?.license_no ||
                          'ยังไม่ระบุเลขที่ใบขับขี่'}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.readOnlyValue}>
                      {originalProfile?.license_no
                        ? `${originalProfile.license_no} (มีใบขับขี่ถูกต้อง)`
                        : 'ยังไม่ระบุเลขที่ใบขับขี่'}
                    </Text>
                  )}
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.5 Vehicle Plate */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name={isCar ? 'car' : 'scooter'} color="#0F172A" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ประเภทยานพาหนะ & หมายเลขทะเบียนรถ</Text>
                  <Text style={styles.readOnlyValue}>
                    {formatRiderVehicleTypeLabel(originalProfile?.vehicle_type, isDualProfile)}
                  </Text>
                  {isDualProfile ? (
                    <View style={{ marginTop: 4, gap: 3 }}>
                      <Text style={styles.readOnlySubValue}>
                        🏍️ มอเตอร์ไซค์:{' '}
                        <Text style={{ color: '#0F172A', fontWeight: '800' }}>
                          {originalProfile?.motorcycle_plate ||
                            originalProfile?.vehicle_plate ||
                            'ยังไม่ระบุทะเบียน'}
                        </Text>{' '}
                        • {originalProfile?.motorcycle_model || originalProfile?.vehicle_model || 'ยังไม่ระบุรุ่นรถ'}
                      </Text>
                      <Text style={styles.readOnlySubValue}>
                        🚗 รถยนต์:{' '}
                        <Text style={{ color: '#0F172A', fontWeight: '800' }}>
                          {originalProfile?.car_plate || 'ยังไม่ระบุทะเบียน'}
                        </Text>{' '}
                        • {originalProfile?.car_model || 'ยังไม่ระบุรุ่นรถ'}
                      </Text>
                    </View>
                  ) : (
                    <>
                      <Text style={[styles.readOnlyValue, { marginTop: 2 }]}>
                        ทะเบียน: {originalProfile?.vehicle_plate || 'ยังไม่ระบุทะเบียน'}
                      </Text>
                      <Text style={styles.readOnlySubValue}>
                        {originalProfile?.vehicle_model || 'ยังไม่ระบุรุ่นรถ'}
                      </Text>
                    </>
                  )}
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.6 Bank Details */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="bank" color="#0F172A" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ธนาคารและเลขบัญชีรับเงินโอนค่ารอบและโบนัส</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 2 }}>
                    <BankLogo bankName={originalProfile?.bank_name} size={16} />
                    <Text style={styles.readOnlyBankValue}>
                      {originalProfile?.bank_name || 'ยังไม่ระบุธนาคาร'}
                    </Text>
                  </View>
                  <Text style={styles.readOnlyAccountNo}>
                    เลขที่บัญชี:{' '}
                    <Text style={styles.bankCardNumber}>
                      {originalProfile?.bank_account || 'ยังไม่ระบุเลขที่บัญชี'}
                    </Text>
                  </Text>
                  <Text style={styles.readOnlyAccountHolder}>
                    ชื่อบัญชี: {originalProfile?.bank_account_name || originalFullName || 'ยังไม่ระบุชื่อบัญชี'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Action Button: ขอแก้ไขข้อมูลสำคัญ */}
            {activeRequest && activeRequest.status === 'pending' ? (
              <View style={styles.pendingNoticeInline}>
                <Text style={styles.pendingNoticeInlineTitle}>
                  มีคำขอแก้ไขข้อมูลสำคัญอยู่ระหว่างรอแอดมินอนุมัติ
                </Text>
                <Text style={styles.pendingNoticeInlineSub}>
                  ยื่นคำขอเมื่อ {new Date(activeRequest.created_at).toLocaleDateString('th-TH')} ข้อมูลเดิมข้างต้นยังคงใช้งานตามปกติ จนกว่าแอดมินจะดำเนินการอนุมัติ
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.openEditBtn}
                onPress={() => {
                  setFullName(originalFullName);
                  setPhone(originalPhone);
                  setNationalId(originalProfile?.national_id || '');
                  setLicenseNo(originalProfile?.license_no || '');
                  setVehiclePlate(originalProfile?.vehicle_plate || '');
                  setVehicleModel(originalProfile?.vehicle_model || '');
                  setVehicleType(
                    normalizeEditableVehicleType(originalProfile?.vehicle_type, isDualProfile)
                  );
                  setMotorcyclePlate(
                    originalProfile?.motorcycle_plate || originalProfile?.vehicle_plate || ''
                  );
                  setMotorcycleModel(
                    originalProfile?.motorcycle_model || originalProfile?.vehicle_model || ''
                  );
                  setMotorcycleLicenseNo(
                    originalProfile?.motorcycle_license_no || originalProfile?.license_no || ''
                  );
                  setCarPlate(originalProfile?.car_plate || '');
                  setCarModel(originalProfile?.car_model || '');
                  setCarLicenseNo(originalProfile?.car_license_no || '');
                  setBankName(originalProfile?.bank_name || 'ไทยพาณิชย์ (SCB)');
                  setBankAccount(originalProfile?.bank_account || '');
                  setBankAccountName(originalProfile?.bank_account_name || originalFullName);
                  setChangeReason('');
                  setDriverLicensePhoto(originalProfile?.driver_license_photo_url || null);
                  setVehiclePhoto(originalProfile?.vehicle_photo_url || null);
                  setIsEditingSensitive(true);
                }}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                  <TabIcon name="edit" color="#0F172A" size={16} />
                  <Text style={styles.openEditBtnText}>ขอแก้ไขข้อมูลสำคัญ (ใบขับขี่ / ทะเบียน / เบอร์ / บัญชี)</Text>
                </View>
                <Text style={styles.openEditBtnSub}>
                  หากต้องการเปลี่ยนแปลง ระบบจะส่งเรื่องไปที่แอดมินเพื่อตรวจสอบและอนุมัติ
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          /* ========================================================================= */
          /* SECTION 3 (EDIT MODE): SENSITIVE INFO EDIT FORM (ฟอร์มขอแก้ไขข้อมูลสำคัญ)  */
          /* ========================================================================= */
          <View style={[styles.sectionCard, { borderColor: '#E2E8F0' }]}>
            <View style={styles.sectionHeader}>
              <View style={styles.badgeNeutral}>
                <Text style={styles.badgeText}>3</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>
                  ข้อมูลสำคัญประจำไรเดอร์ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
                </Text>
                <Text style={styles.sectionSub}>เบอร์โทรศัพท์, ข้อมูลใบขับขี่, ทะเบียนรถ และบัญชีรับเงินโอน</Text>
              </View>
            </View>

            {/* Security Alert Banner */}
            <View style={styles.securityBanner}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <TabIcon name="shield" color="#0F172A" size={16} style={{ marginTop: 2 }} />
                <Text style={[styles.securityBannerText, { flex: 1 }]}>
                  <Text style={styles.securityCardTitle}>ข้อกำหนดความปลอดภัย:</Text>{' '}
                  การแก้ไขเบอร์โทรศัพท์, ข้อมูลใบขับขี่, ทะเบียนรถ หรือ บัญชีธนาคารรับเงินโอน ต้องผ่านการตรวจสอบและอนุมัติจากแอดมิน เพื่อความถูกต้องในการทำธุรกรรมทางการเงินและความปลอดภัย
                </Text>
              </View>
            </View>

            {/* Full Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อ นามสกุลจริงไรเดอร์ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกชื่อ-นามสกุลจริง"
                placeholderTextColor="#71717A"
                value={fullName}
                onChangeText={setFullName}
              />
            </View>

            {/* Phone */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เบอร์โทรศัพท์ติดต่อ <Text style={{ color: '#EF4444' }}>(9-10 หลัก) * (ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกเบอร์โทรศัพท์ 10 หลัก"
                placeholderTextColor="#71717A"
                keyboardType="phone-pad"
                maxLength={10}
                value={phone}
                onChangeText={setPhone}
              />
            </View>

            {/* Vehicle Type Selector (Single Moto / Single Car / Dual Vehicle) */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ประเภทยานพาหนะที่ลงทะเบียน <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ) *</Text>
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(
                  [
                    { key: 'motorcycle', label: '🏍️ มอเตอร์ไซค์' },
                    { key: 'car', label: '🚗 รถยนต์' },
                    { key: 'dual', label: '🏍️+🚗 2 คัน' },
                  ] as const
                ).map((vt) => {
                  const selected = normalizeEditableVehicleType(vehicleType) === vt.key;
                  return (
                    <TouchableOpacity
                      key={vt.key}
                      style={[
                        {
                          flex: 1,
                          paddingVertical: 10,
                          paddingHorizontal: 6,
                          borderRadius: 10,
                          borderWidth: selected ? 2 : 1,
                          borderColor: selected ? '#CA8A04' : '#CBD5E1',
                          backgroundColor: selected ? '#FEF9C3' : '#F8FAFC',
                          alignItems: 'center',
                        },
                      ]}
                      onPress={() => setVehicleType(vt.key)}
                      activeOpacity={0.85}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: selected ? '900' : '700',
                          color: '#0F172A',
                          textAlign: 'center',
                        }}
                      >
                        {vt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {isEditingDual ? (
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 14,
                  gap: 10,
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#0F172A' }}>
                  🏍️+🚗 ข้อมูลรถทั้ง 2 คัน (2 คัน: มอเตอร์ไซค์ + รถยนต์ / Dual Vehicle)
                </Text>

                {/* Motorcycle Fields */}
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#1E293B', marginTop: 2 }}>
                  1) ข้อมูลรถจักรยานยนต์ (Motorcycle)
                </Text>
                <View>
                  <Text style={styles.label}>ทะเบียนรถมอเตอร์ไซค์ *</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="เช่น 1กข 1234 อุดรธานี"
                    placeholderTextColor="#71717A"
                    value={motorcyclePlate}
                    onChangeText={setMotorcyclePlate}
                  />
                </View>
                <View>
                  <Text style={styles.label}>ยี่ห้อ / รุ่น / สีรถมอเตอร์ไซค์</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="เช่น Honda Wave 110i สีแดง-ดำ"
                    placeholderTextColor="#71717A"
                    value={motorcycleModel}
                    onChangeText={setMotorcycleModel}
                  />
                </View>
                <View>
                  <Text style={styles.label}>เลขที่ใบอนุญาตขับขี่รถจักรยานยนต์ *</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="กรอกเลขที่ใบขับขี่มอเตอร์ไซค์"
                    placeholderTextColor="#71717A"
                    value={motorcycleLicenseNo}
                    onChangeText={setMotorcycleLicenseNo}
                  />
                </View>

                <View style={{ height: 1, backgroundColor: '#E2E8F0', marginVertical: 4 }} />

                {/* Car Fields */}
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#1E293B' }}>
                  2) ข้อมูลรถยนต์ (Car)
                </Text>
                <View>
                  <Text style={styles.label}>ทะเบียนรถยนต์ *</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="เช่น กข 9876 ขอนแก่น"
                    placeholderTextColor="#71717A"
                    value={carPlate}
                    onChangeText={setCarPlate}
                  />
                </View>
                <View>
                  <Text style={styles.label}>ยี่ห้อ / รุ่น / สีรถยนต์</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="เช่น Toyota Yaris Ativ สีขาว"
                    placeholderTextColor="#71717A"
                    value={carModel}
                    onChangeText={setCarModel}
                  />
                </View>
                <View>
                  <Text style={styles.label}>เลขที่ใบอนุญาตขับขี่รถยนต์ *</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="กรอกเลขที่ใบขับขี่รถยนต์"
                    placeholderTextColor="#71717A"
                    value={carLicenseNo}
                    onChangeText={setCarLicenseNo}
                  />
                </View>
              </View>
            ) : (
              <>
                {/* Driver License No */}
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>
                    เลขที่ใบอนุญาตขับขี่รถจักรยานยนต์ / รถยนต์{' '}
                    <Text style={{ color: '#EF4444' }}>(บังคับต้องมี) *</Text>
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="กรอกเลขที่ใบอนุญาตขับขี่"
                    placeholderTextColor="#71717A"
                    value={licenseNo}
                    onChangeText={setLicenseNo}
                  />
                </View>

                {/* Vehicle Plate */}
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>
                    หมายเลขทะเบียนรถ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ) *</Text>
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="กรอกหมายเลขทะเบียนรถและจังหวัด"
                    placeholderTextColor="#71717A"
                    value={vehiclePlate}
                    onChangeText={setVehiclePlate}
                  />
                </View>

                {/* Vehicle Make / Model / Color (Admin Approval Required) */}
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>
                    ยี่ห้อ รุ่น และสีรถที่ใช้ขับขี่จริง{' '}
                    <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ) *</Text>
                  </Text>
                  <VehicleSelectAutocomplete
                    vehicleType={
                      normalizeEditableVehicleType(vehicleType) === 'car' ? 'car' : 'motorcycle'
                    }
                    value={vehicleModel}
                    onChange={(fullTitle) => setVehicleModel(fullTitle)}
                    label=""
                    placeholder={
                      normalizeEditableVehicleType(vehicleType) === 'car'
                        ? 'พิมพ์ตัวแรก เช่น Yaris, City, D-Max พร้อมระบุสีรถ...'
                        : 'พิมพ์ตัวแรก เช่น Wave, Click, Scoopy พร้อมระบุสีรถ...'
                    }
                  />
                </View>
              </>
            )}

            {/* Driver License Photo Upload */}
            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#0F172A" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(เห็นรายละเอียดชัดเจนและไม่หมดอายุ) * (บังคับอัปโหลด)</Text>
                </Text>
              </View>
              {driverLicensePhoto ? (
                <View style={styles.supportingPreviewBox}>
                  <Image source={{ uri: driverLicensePhoto }} style={styles.supportingImage} resizeMode="cover" />
                  <View style={styles.supportingActionRow}>
                    <TouchableOpacity
                      style={styles.imageActionBtn}
                      onPress={handlePickLicensePhoto}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.imageActionText}>เปลี่ยนรูปใบขับขี่</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.imageActionBtn, styles.deleteBtn]}
                      onPress={() => setDriverLicensePhoto(null)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.deleteBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.uploadDocBox}
                  onPress={handlePickLicensePhoto}
                  activeOpacity={0.8}
                >
                  <TabIcon name="license" color="#0F172A" size={32} style={{ marginBottom: 6 }} />
                  <Text style={styles.uploadDocTitle}>
                    แตะเพื่อเลือกรูปถ่ายใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับต้องมีทุกครั้ง) *</Text>
                  </Text>
                  <Text style={styles.uploadDocSub}>
                    รองรับไฟล์ภาพ JPG, PNG (ถ่ายหน้าบัตรให้เห็นชื่อ-สกุล เลขที่ และวันหมดอายุชัดเจน)
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Vehicle Photo Upload */}
            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#0F172A" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายยานพาหนะพร้อมป้ายทะเบียน <Text style={styles.hintTag}>(แนะนำแนบเพื่ออนุมัติไว)</Text>
                </Text>
              </View>
              {vehiclePhoto ? (
                <View style={styles.supportingPreviewBox}>
                  <Image source={{ uri: vehiclePhoto }} style={styles.supportingImage} resizeMode="cover" />
                  <View style={styles.supportingActionRow}>
                    <TouchableOpacity
                      style={styles.imageActionBtn}
                      onPress={handlePickVehiclePhoto}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.imageActionText}>เปลี่ยนรูปรถ</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.imageActionBtn, styles.deleteBtn]}
                      onPress={() => setVehiclePhoto(null)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.deleteBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.uploadDocBox}
                  onPress={handlePickVehiclePhoto}
                  activeOpacity={0.8}
                >
                  <TabIcon name={isCar ? 'car' : 'scooter'} color="#0F172A" size={32} style={{ marginBottom: 6 }} />
                  <Text style={styles.uploadDocTitle}>แตะเพื่อเลือกรูปถ่ายยานพาหนะพร้อมป้ายทะเบียน</Text>
                  <Text style={styles.uploadDocSub}>
                    {IMAGE_UPLOAD_SPECS.vehicle.label}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Bank Select Dropdown */}
            <View style={styles.inputGroup}>
              <BankSelectDropdown
                label="ธนาคารสำหรับรับเงินโอนค่ารอบ (ต้องผ่านการอนุมัติ) *"
                value={bankName}
                onSelect={(bank) => setBankName(bank.name)}
              />
            </View>

            {/* Bank Account */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เลขที่บัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ตัวเลขเท่านั้น) * (ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกเลขที่บัญชีธนาคาร"
                placeholderTextColor="#71717A"
                keyboardType="number-pad"
                value={bankAccount}
                onChangeText={setBankAccount}
              />
            </View>

            {/* Bank Account Holder Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อบัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ต้องตรงกับชื่อไรเดอร์ผู้รับเงิน)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกชื่อบัญชีให้ตรงกับชื่อจริง"
                placeholderTextColor="#71717A"
                value={bankAccountName}
                onChangeText={setBankAccountName}
              />
            </View>

            {/* Bookbank Photo Upload */}
            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#0F172A" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายหน้าสมุดบัญชีธนาคาร (Bookbank) <Text style={styles.hintTag}>(แนะนำแนบเพื่ออนุมัติไว)</Text>
                </Text>
              </View>
              {supportingPhoto ? (
                <View style={styles.supportingPreviewBox}>
                  <Image source={{ uri: supportingPhoto }} style={styles.supportingImage} resizeMode="cover" />
                  <View style={styles.supportingActionRow}>
                    <TouchableOpacity
                      style={styles.imageActionBtn}
                      onPress={handlePickSupportingPhoto}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.imageActionText}>เปลี่ยนรูปสมุดบัญชี</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.imageActionBtn, styles.deleteBtn]}
                      onPress={() => setSupportingPhoto(null)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.deleteBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.uploadDocBox}
                  onPress={handlePickSupportingPhoto}
                  activeOpacity={0.8}
                >
                  <TabIcon name="book" color="#0F172A" size={32} style={{ marginBottom: 6 }} />
                  <Text style={styles.uploadDocTitle}>แตะเพื่อเลือกรูปหน้าสมุดบัญชีธนาคาร</Text>
                  <Text style={styles.uploadDocSub}>
                    รองรับไฟล์ภาพ JPG, PNG (ถ่ายหน้าแรกของสมุดบัญชีให้เห็นชื่อ-เลขที่ชัดเจน)
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Reason */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>เหตุผลในการขอแก้ไขข้อมูลสำคัญ</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น เปลี่ยนรถคันใหม่, ต่อใบขับขี่ใหม่, เปลี่ยนบัญชีรับเงิน"
                placeholderTextColor="#71717A"
                value={changeReason}
                onChangeText={setChangeReason}
              />
            </View>

            {/* Action Buttons for Sensitive Edit */}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <TouchableOpacity
                style={styles.cancelEditBtn}
                onPress={() => setIsEditingSensitive(false)}
                disabled={submittingSensitive}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelEditBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.submitSensitiveBtn, submittingSensitive && { opacity: 0.7 }]}
                onPress={handleSubmitSensitiveRequest}
                disabled={submittingSensitive}
                activeOpacity={0.8}
              >
                {submittingSensitive ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.submitSensitiveBtnText}>ส่งคำขอให้แอดมินอนุมัติ</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Main Save Button for General Rider Info & Avatar */}
        <TouchableOpacity
          style={[styles.saveBtn, saving && { opacity: 0.7 }]}
          onPress={handleSaveGeneralInfo}
          disabled={saving}
          activeOpacity={0.8}
        >
          {saving ? (
            <ActivityIndicator color="#000000" />
          ) : (
            <Text style={styles.saveBtnText}>บันทึกข้อมูลทั่วไปและรูปโปรไฟล์ (มีผลทันที)</Text>
          )}
        </TouchableOpacity>

        {/* Support & Admin Help Card */}
        <View style={styles.supportHelpCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <Text style={{ fontSize: 22 }}>🛡️</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.supportHelpTitle}>ศูนย์ช่วยเหลือ & แจ้งปัญหาแอดมิน</Text>
              <Text style={styles.supportHelpSub}>
                พบปัญหาการวิ่งงาน, ร้านค้าทำอาหารช้ามาก/ร้านปิด, ลูกค้าไม่รับสาย, พิกัด GPS คลาดเคลื่อน หรือเกิดอุบัติเหตุ/รถเสีย สามารถแจ้งแอดมินได้ทันที
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={{
              backgroundColor: '#FEF9C3',
              borderWidth: 1,
              borderColor: '#FDE047',
              borderRadius: 10,
              paddingVertical: 11,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              marginBottom: 8,
            }}
            onPress={() => {
              void checkAlertReadiness('rider', riderId).then((st) => {
                setReadinessState(st);
                setReadinessGateVisible(true);
              });
            }}
            activeOpacity={0.8}
          >
            <Text style={{ fontSize: 15 }}>🔔</Text>
            <Text style={{ color: '#854D0E', fontSize: 13, fontWeight: '800' }}>
              เช็กความพร้อมแจ้งเตือน / แบตเตอรี่ & ทดสอบเสียง
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.supportHelpBtn}
            onPress={() => setReportModalVisible(true)}
            activeOpacity={0.8}
          >
            <Text style={{ fontSize: 14 }}>⚠️</Text>
            <Text style={styles.supportHelpBtnText}>แจ้งปัญหา / ร้องเรียนส่งตรงถึงแอดมิน</Text>
          </TouchableOpacity>
        </View>

        {/* Danger Zone: Permanently Delete Rider Account (PDPA & Google Play) */}
        <View
          style={{
            backgroundColor: '#FFF5F5',
            borderWidth: 1,
            borderColor: '#FECACA',
            borderRadius: 14,
            padding: 16,
            marginTop: 14,
            marginHorizontal: 16,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <Text style={{ fontSize: 22 }}>🗑️</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: '#991B1B' }}>
                ลบบัญชีไรเดอร์ออกจากระบบ
              </Text>
              <Text style={{ fontSize: 12, color: '#7F1D1D', lineHeight: 18, marginTop: 2 }}>
                ยุติการวิ่งงานและลบ/ปิดทับข้อมูลส่วนบุคคล เอกสารใบขับขี่ และบัญชีรับเงินถาวร (ต้องไม่มีงานค้าง/ถอนเงินค้าง/เครดิตคงเหลือ)
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={{
              backgroundColor: '#DC2626',
              borderRadius: 10,
              paddingVertical: 11,
              alignItems: 'center',
            }}
            onPress={() => setDeleteAccountModalVisible(true)}
            activeOpacity={0.85}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' }}>
              ลบบัญชีไรเดอร์ถาวร
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ height: sheetBottomPad }} />
      </ScrollView>

      {/* ========================================================================= */}
      {/* STAT & VEHICLE DETAIL MODAL (กดดูข้อมูลรายละเอียดได้)                     */}
      {/* ========================================================================= */}
      <Modal
        visible={activeDetailModal !== null}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setActiveDetailModal(null)}
      >
        <View style={styles.detailModalOverlay}>
          <View style={[styles.detailModalCard, { paddingBottom: sheetBottomPad }]}>
            {/* Modal Header */}
            <View style={styles.detailModalHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.detailModalTitle}>
                  {activeDetailModal === 'rating' && 'รายละเอียดคะแนนรีวิว & ความพึงพอใจ'}
                  {activeDetailModal === 'orders' && 'ประวัติและรายละเอียดงานที่ส่งสำเร็จ'}
                  {activeDetailModal === 'payout' && 'สัญญาและส่วนแบ่งค่ารอบ 100%'}
                  {activeDetailModal === 'vehicle' && 'ข้อมูลยานพาหนะที่ลงทะเบียน'}
                </Text>
                <Text style={styles.detailModalSub}>
                  {activeDetailModal === 'rating' && 'ประเมินจากความพึงพอใจของลูกค้าและร้านค้าจริง'}
                  {activeDetailModal === 'orders' && 'สถิติการวิ่งงานรับส่งอาหารสะสมบนระบบ ดำริ'}
                  {activeDetailModal === 'payout' && 'นโยบายธรรมภิบาล: ไม่หักเปอร์เซ็นต์ค่ารอบไรเดอร์'}
                  {activeDetailModal === 'vehicle' && 'ข้อมูลยานพาหนะสำหรับรับงานวิ่งส่งอาหาร'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.detailModalCloseBtn}
                onPress={() => setActiveDetailModal(null)}
                activeOpacity={0.8}
              >
                <Text style={styles.detailModalCloseText}>ปิด</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.detailModalBody} showsVerticalScrollIndicator={false}>
              {/* 1. Rating Details */}
              {activeDetailModal === 'rating' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <Text style={styles.detailBigScore}>
                      {riderReview.count > 0 ? riderReview.average.toFixed(1) : '0.0'}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginVertical: 4 }}>
                      {[1, 2, 3, 4, 5].map((starIdx) => (
                        <TabIcon
                          key={starIdx}
                          name="star"
                          color={
                            riderReview.count > 0 && starIdx <= Math.round(riderReview.average)
                              ? '#FACC15'
                              : '#64748B'
                          }
                          size={16}
                        />
                      ))}
                    </View>
                    <Text style={styles.detailScoreDesc}>
                      {riderReview.count > 0
                        ? `คะแนนเฉลี่ยจากลูกค้า ${riderReview.count} รีวิว`
                        : 'ยังไม่มีประวัติการรีวิวจากลูกค้า (ระบบจะประมวลผลอัตโนมัติเมื่อลูกค้าให้คะแนน)'}
                    </Text>
                  </View>

                  {riderReview.count > 0 ? (
                    <View
                      style={{
                        backgroundColor: '#F8FAFC',
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        borderRadius: 12,
                        padding: 14,
                        gap: 6,
                      }}
                    >
                      <Text style={styles.detailSectionTitle}>สรุปข้อมูลจริงจากฐานข้อมูล:</Text>
                      <Text style={{ color: '#0F172A', fontSize: 13, fontWeight: '700' }}>
                        • คะแนนเฉลี่ยจริง: {riderReview.average.toFixed(2)} / 5.00 ดาว
                      </Text>
                      <Text style={{ color: '#0F172A', fontSize: 13, fontWeight: '700' }}>
                        • จำนวนรีวิวที่ได้รับ: {riderReview.count} ครั้ง
                      </Text>
                      <Text style={{ color: '#0F172A', fontSize: 13, fontWeight: '700' }}>
                        • งานที่จัดส่งสำเร็จทั้งหมด: {completedOrdersCount} งาน
                      </Text>
                    </View>
                  ) : (
                    <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                      <Text style={{ color: '#94A3B8', fontSize: 13 }}>⭐ ยังไม่มีข้อมูลรีวิวและคำชมจากลูกค้าในระบบ</Text>
                    </View>
                  )}
                </View>
              )}

              {/* 2. Completed Orders Details */}
              {activeDetailModal === 'orders' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <Text style={[styles.detailBigScore, { color: '#0F172A' }]}>{completedOrdersCount}</Text>
                    <Text style={styles.detailScoreDesc}>ออเดอร์ที่วิ่งส่งสำเร็จทั้งหมด</Text>
                    {totalDistanceKm > 0 ? (
                      <Text style={styles.detailDistanceText}>ระยะทางรวมสะสม: {totalDistanceKm} กิโลเมตร</Text>
                    ) : null}
                  </View>

                  {completedOrdersCount === 0 ? (
                    <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                      <Text style={{ color: '#94A3B8', fontSize: 13 }}>🛵 ยังไม่มีประวัติออเดอร์ที่วิ่งส่งสำเร็จ (ระบบจะบันทึกอัตโนมัติเมื่อจบงาน)</Text>
                    </View>
                  ) : (
                    <View style={{ marginTop: 16, gap: 12 }}>
                      <View
                        style={{
                          backgroundColor: '#F8FAFC',
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                          borderRadius: 12,
                          padding: 14,
                        }}
                      >
                        <Text style={{ color: '#0F172A', fontSize: 13, fontWeight: '700', marginBottom: 4 }}>
                          สรุปประวัติงานที่วิ่งส่งสำเร็จแล้ว
                        </Text>
                        <Text style={{ color: '#475569', fontSize: 12.5, lineHeight: 19 }}>
                          คุณจัดส่งสำเร็จสะสมแล้ว {completedOrdersCount} งาน
                          {totalDistanceKm > 0 ? ` (ระยะทางรวม ${totalDistanceKm} กม.)` : ''} สามารถดูรายการออเดอร์ย้อนหลัง ค่ารอบรายวัน และโบนัสทั้งหมดได้ที่หน้ากระเป๋าเงินครับ
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={{
                          backgroundColor: '#FACC15',
                          borderRadius: 12,
                          paddingVertical: 13,
                          paddingHorizontal: 16,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        onPress={() => {
                          setActiveDetailModal(null);
                          router.push('/(rider)/wallet');
                        }}
                        activeOpacity={0.85}
                      >
                        <Text style={{ color: '#0F172A', fontSize: 13.5, fontWeight: '900' }}>
                          ดูประวัติงานและรายได้ทั้งหมดในกระเป๋าเงิน →
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}

              {/* 3. Payout 100% Policy Details */}
              {activeDetailModal === 'payout' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <Text style={[styles.detailBigScore, { color: '#4ADE80' }]}>100%</Text>
                    <Text style={styles.detailScoreDesc}>ส่วนแบ่งค่ารอบเต็มทุกบิล (0% GP ไม่หักค่าบริการ)</Text>
                    <Text style={styles.detailDistanceText}>
                      ยอดค่ารอบสะสมรวม:{' '}
                      <Text style={{ color: '#4ADE80', fontWeight: 'bold' }}>
                        +฿{totalEarnedPayout.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </Text>
                    </Text>
                  </View>

                  <Text style={styles.detailSectionTitle}>คำมั่นสัญญาธรรมภิบาลของ ดำริ Delivery:</Text>
                  <View style={styles.policyBox}>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>รับค่าส่งเต็ม 100%:</Text> ค่าจัดส่งที่ลูกค้าชำระจะโอนเข้ากระเป๋าไรเดอร์เต็มจำนวน 100% ทุกบิล ไม่มีการหักค่าธรรมเนียมแม้แต่บาทเดียว
                    </Text>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>โบนัสเงินสดอัตโนมัติ:</Text> งานเดี่ยวยอดสินค้า ≥ ฿100 ส่งสำเร็จครบทุก 2 งาน รับโบนัส <Text style={{ color: '#15803D', fontWeight: 'bold' }}>+฿1.00</Text> และงานพ่วงหลายร้าน (2–5 ร้าน) รับโบนัส <Text style={{ color: '#15803D', fontWeight: 'bold' }}>+฿1.00</Text> ทันทีทุกงาน (สรุปโอนทุกสิ้นเดือน หรือกดโยกเข้ากระเป๋าเติมเงินรับงานเงินสดได้ทันทีฟรี 0฿)
                    </Text>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>ถอนเงินรอบ T+1:</Text> แจ้งถอนเข้าบัญชีธนาคารได้ตลอดเวลาในยอดก่อนสรุปรายวัน (ยอดวันนี้ถอนได้พรุ่งนี้หลัง 00:00 น.) และโยกค่ารอบวันนี้เข้ากระเป๋าเติมเงินได้ทันทีฟรี 0฿
                    </Text>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>กระเป๋าเติมเงินรับงานเงินสด (Prepaid 100%):</Text> ระบบไม่มีเครดิตฉุกเฉินหรือวงเงินติดลบ งานพร้อมเพย์ QR ใช้ยอด ฿0 รับได้ทันที ส่วนงานเงินสด (Food/Express ≤฿500, Ride ไม่จำกัด) ต้องเติมเงินล่วงหน้าผ่านพร้อมเพย์ QR (฿20–฿50,000 ตรวจสลิปออโต้ 1–3 วิ) หรือโยกค่ารอบวันนี้มาเติมฟรี 0฿
                    </Text>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>กันคิวงานเงินสดอัตโนมัติ:</Text> ระบบคำนวณยอดใช้ได้จากยอดเติมคงเหลือหักงานเงินสดที่ถือค้างในคิว ร้านค้าไม่ต้องจับเงินสดหน้าร้านและรับยอดสุทธิรอบ T+1 ส่วนไรเดอร์เก็บเงินสดลูกค้าและรับค่าส่งเต็ม 100%
                    </Text>
                  </View>

                  <Text style={[styles.detailSectionTitle, { marginTop: 16 }]}>ตารางอัตราค่ารอบส่งอาหารตามระยะทาง (Food — แบบ A ไหลลื่น):</Text>
                  <View style={styles.rateTable}>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>0 - 1.0 กม.</Text><Text style={styles.rateCol2}>฿15.00 เต็ม</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>1.01 - 1.5 กม.</Text><Text style={styles.rateCol2}>฿15 + 1฿/100 ม. (ถึง ฿20)</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>1.51 - 2.5 กม.</Text><Text style={styles.rateCol2}>฿20 + 1฿/200 ม. (ถึง ฿25)</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>2.51 - 5.0 กม.</Text><Text style={styles.rateCol2}>฿25 + 1฿/500 ม. (ถึง ฿30)</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>5.01 - 10.0 กม.</Text><Text style={styles.rateCol2}>฿30 + 5฿/กม. (ถึง ฿55)</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>10.01 - 15.0 กม.</Text><Text style={styles.rateCol2}>฿55 + 7฿/กม. (ถึง ฿90)</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>มากกว่า 15.0 กม.</Text><Text style={styles.rateCol2}>฿90 + 10฿/กม.</Text></View>
                  </View>

                  <Text style={[styles.detailSectionTitle, { marginTop: 14 }]}>อัตราค่ารอบเรียกรถ / ส่งพัสดุ / ซัก-อบผ้า:</Text>
                  <View style={styles.rateTable}>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>📦 ส่งพัสดุมอเตอร์ไซค์ (≤ 20 กก.)</Text><Text style={styles.rateCol2}>7 ช่วง เริ่ม ฿15 (เหมือนส่งอาหาร)</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>🧺 ซัก-อบผ้า (แยก 2 ขาอิสระ)</Text><Text style={styles.rateCol2}>7 ช่วง เริ่มขาละ ฿15</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>🛵 เรียกรถผู้โดยสาร มอเตอร์ไซค์</Text><Text style={styles.rateCol2}>เริ่ม ฿20 (1 กม. แรก) + 5฿/กม.</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>🚗 รถยนต์ (เรียกรถ &amp; ส่งพัสดุ)</Text><Text style={styles.rateCol2}>เริ่ม ฿35 (1 กม. แรก) + 10฿/กม.</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>⚖️ พัสดุ / ผ้าซักเกิน 20 กก.</Text><Text style={styles.rateCol2}>+5฿/กก. (ให้ไรเดอร์เต็ม 100%)</Text></View>
                  </View>

                  <TouchableOpacity
                    style={styles.gotoWalletBtn}
                    onPress={() => {
                      setActiveDetailModal(null);
                      router.push('/(rider)/wallet');
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.gotoWalletBtnText}>ไปที่หน้ากระเป๋าเงินไรเดอร์ (Wallet) →</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* 4. Vehicle Details */}
              {activeDetailModal === 'vehicle' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <TabIcon name={isCar ? 'car' : 'scooter'} color="#0F172A" size={40} style={{ marginBottom: 8 }} />
                    <Text style={[styles.detailBigScore, { fontSize: 20 }]}>{vehicleModel || 'ยังไม่ระบุรุ่นรถ'}</Text>
                    <Text style={styles.detailScoreDesc}>ยานพาหนะที่ลงทะเบียนวิ่งงาน</Text>
                  </View>

                  <View style={styles.vehicleInfoList}>
                    {isDualProfile ? (
                      <>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>ประเภทยานพาหนะ:</Text>
                          <Text style={[styles.vehicleInfoVal, { color: '#B45309', fontWeight: 'bold' }]}>
                            2 คัน (มอเตอร์ไซค์ + รถยนต์) / Dual Vehicle (Moto + Car)
                          </Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>🏍️ มอเตอร์ไซค์:</Text>
                          <Text style={styles.vehicleInfoVal}>
                            {originalProfile?.motorcycle_model || vehicleModel || '—'}
                          </Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>ทะเบียน จยย.:</Text>
                          <Text style={[styles.vehicleInfoVal, { color: '#0F172A', fontWeight: 'bold' }]}>
                            {originalProfile?.motorcycle_plate || originalProfile?.vehicle_plate || '—'}
                          </Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>ใบขับขี่ จยย.:</Text>
                          <Text style={[styles.vehicleInfoVal, { color: '#0F172A', fontWeight: 'bold' }]}>
                            {originalProfile?.motorcycle_license_no || originalProfile?.license_no || '—'}
                          </Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>🚗 รถยนต์:</Text>
                          <Text style={styles.vehicleInfoVal}>{originalProfile?.car_model || '—'}</Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>ทะเบียน รถยนต์:</Text>
                          <Text style={[styles.vehicleInfoVal, { color: '#0F172A', fontWeight: 'bold' }]}>
                            {originalProfile?.car_plate || '—'}
                          </Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>ใบขับขี่ รถยนต์:</Text>
                          <Text style={[styles.vehicleInfoVal, { color: '#0F172A', fontWeight: 'bold' }]}>
                            {originalProfile?.car_license_no || originalProfile?.license_no || '—'}
                          </Text>
                        </View>
                      </>
                    ) : (
                      <>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>ประเภทยานพาหนะ:</Text>
                          <Text style={styles.vehicleInfoVal}>
                            {formatRiderVehicleTypeLabel(originalProfile?.vehicle_type)}
                          </Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>หมายเลขทะเบียนรถ:</Text>
                          <Text style={[styles.vehicleInfoVal, { color: '#0F172A', fontWeight: 'bold' }]}>
                            {originalProfile?.vehicle_plate || 'ยังไม่ระบุทะเบียน'}
                          </Text>
                        </View>
                        <View style={styles.vehicleInfoRow}>
                          <Text style={styles.vehicleInfoLabel}>เลขที่ใบอนุญาตขับขี่:</Text>
                          <Text style={[styles.vehicleInfoVal, { color: '#0F172A', fontWeight: 'bold' }]}>
                            {originalProfile?.license_no ? `${originalProfile.license_no} (อนุมัติแล้ว)` : 'ยังไม่ระบุ'}
                          </Text>
                        </View>
                      </>
                    )}
                    <View style={styles.vehicleInfoRow}>
                      <Text style={styles.vehicleInfoLabel}>สถานะความปลอดภัย:</Text>
                      <Text style={[styles.vehicleInfoVal, { color: '#15803D' }]}>✓ ผ่านการตรวจสอบอนุมัติแล้ว</Text>
                    </View>
                    <View style={styles.vehicleInfoRow}>
                      <Text style={styles.vehicleInfoLabel}>สิทธิ์พื้นที่วิ่งงาน:</Text>
                      <Text style={[styles.vehicleInfoVal, { color: '#0F172A' }]}>ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)</Text>
                    </View>
                  </View>
                </View>
              )}
            </ScrollView>

            <TouchableOpacity
              style={styles.detailModalBottomCloseBtn}
              onPress={() => setActiveDetailModal(null)}
              activeOpacity={0.8}
            >
              <Text style={styles.detailModalBottomCloseText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      {/* Report Issue Modal */}
      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => setReportModalVisible(false)}
        reporterRole="rider"
        reporterId={riderId}
        reporterName={fullName || originalFullName || authProfile?.full_name || 'ไรเดอร์ Dum-Ri'}
        reporterPhone={phone || originalPhone || authProfile?.phone || ''}
        riderId={riderId}
        riderName={fullName || originalFullName || authProfile?.full_name || 'ไรเดอร์ Dum-Ri'}
      />

      <PartnerHelpGuideModal
        visible={helpGuideVisible}
        onClose={() => setHelpGuideVisible(false)}
        audience="rider"
        onContactSupport={() => {
          switchModalSafely(
            () => setHelpGuideVisible(false),
            () => setReportModalVisible(true)
          );
        }}
      />

      {/* Unified PDPA Rider Account Deletion Modal */}
      <AccountDeletionModal
        visible={deleteAccountModalVisible}
        role="rider"
        accountLabel={fullName || originalFullName || authProfile?.full_name || `ไรเดอร์ #${riderId}`}
        onClose={() => setDeleteAccountModalVisible(false)}
        onConfirmDelete={async (reason) => {
          if (!riderId) return;
          try {
            await AccountDeletionService.deleteCurrentAccount({
              userId: riderId,
              role: 'rider',
              reason,
            });
            setDeleteAccountModalVisible(false);
            await signOut();
            showAlert(
              'ลบบัญชีไรเดอร์เรียบร้อยแล้ว',
              'ข้อมูลส่วนบุคคลและบัญชีไรเดอร์ของคุณถูกลบออกจากระบบ Dumri ถาวรเรียบร้อยแล้วครับ'
            );
            router.replace('/(auth)/login');
          } catch (err: any) {
            showAlert(
              'ไม่สามารถลบบัญชีได้',
              err?.message || 'เกิดข้อผิดพลาดระหว่างการลบบัญชี กรุณาลองใหม่อีกครั้ง'
            );
          }
        }}
      />
      <AlertReadinessGateModal
        visible={readinessGateVisible}
        role="rider"
        userId={riderId}
        mode="blocking_toggle"
        readiness={readinessState}
        onReadinessChange={(next) => setReadinessState(next)}
        onReadyContinue={() => {
          setReadinessGateVisible(false);
          void syncRiderOnlineStateLive(true);
        }}
        onDismiss={() => setReadinessGateVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  supportHelpCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
    marginTop: 16,
    marginHorizontal: 16,
  },
  supportHelpTitle: {
    color: '#991B1B',
    fontSize: 15,
    fontWeight: '800',
  },
  supportHelpSub: {
    color: '#7F1D1D',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  supportHelpBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  supportHelpBtnText: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '800',
  },
  safeContainer: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  centerContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#475569',
    marginTop: 12,
    fontSize: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  backBtnText: {
    color: '#0F172A',
    fontSize: 20,
    fontWeight: '700',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '800',
  },
  headerSub: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 12,
  },
  badgeNeutral: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  sectionTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  sectionSub: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 2,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  avatarBox: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  emptyAvatar: {
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarNameText: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  avatarSubText: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 2,
    marginBottom: 8,
  },
  changeAvatarBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  changeAvatarBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  vehiclePhotoCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
  },
  vehiclePhotoTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  vehiclePlateBadge: {
    backgroundColor: '#F1F5F9',
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  vehicleThumbBox: {
    width: '100%',
    height: 140,
    borderRadius: 8,
    overflow: 'hidden',
  },
  vehicleThumbImage: {
    width: '100%',
    height: '100%',
  },
  emptyVehicleBox: {
    height: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusToggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 14,
  },
  statusToggleTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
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
  instantTag: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '700',
  },
  hintTag: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '500',
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: '#0F172A',
    fontSize: 14,
  },
  nationwideProfileCard: {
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
  zoneRadioOption: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  zoneRadioOptionActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FACC15',
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#475569',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleActive: {
    borderColor: '#000000',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#000000',
  },
  zoneTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  zoneTitleActive: {
    color: '#000000',
    fontWeight: '900',
  },
  zoneDesc: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  inspectVehicleLink: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  statsSectionHeading: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  statsSectionHint: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },
  statsSummaryGrid: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  statBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    alignItems: 'center',
  },
  statBoxTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 4,
  },
  statChevron: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '800',
  },
  statBoxLabel: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  statBoxValue: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  statBoxSub: {
    color: '#334155',
    fontSize: 10,
    marginTop: 2,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderWidth: 1,
    borderColor: '#22C55E',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  verifiedBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },
  readOnlyContainer: {
    backgroundColor: '#F7F7F5',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  readOnlyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  readOnlyIconBox: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  readOnlyLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  readOnlyValue: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
  },
  readOnlyBankValue: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  readOnlyAccountNo: {
    color: '#0F172A',
    fontSize: 13,
    marginTop: 2,
  },
  bankCardNumber: {
    color: '#0F172A',
    fontWeight: '800',
  },
  readOnlyAccountHolder: {
    color: '#0F172A',
    fontSize: 12,
    marginTop: 2,
  },
  readOnlySubValue: {
    color: '#334155',
    fontSize: 12,
    marginTop: 2,
  },
  readOnlyDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 12,
  },
  openEditBtn: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  openEditBtnText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  openEditBtnSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 3,
    textAlign: 'center',
  },
  pendingNoticeInline: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 10,
    padding: 12,
  },
  pendingNoticeInlineTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  pendingNoticeInlineSub: {
    color: '#475569',
    fontSize: 12,
    lineHeight: 17,
  },
  securityBanner: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  securityBannerText: {
    color: '#0F172A',
    fontSize: 12,
    lineHeight: 18,
  },
  securityCardTitle: {
    color: '#0F172A',
    fontWeight: '800',
  },
  bankGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  bankChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  bankChipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  bankChipText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '600',
  },
  bankChipTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  uploadDocBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadDocTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  uploadDocSub: {
    color: '#71717A',
    fontSize: 11,
    textAlign: 'center',
  },
  supportingPreviewBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#4ADE80',
    padding: 10,
  },
  supportingImage: {
    width: '100%',
    height: 160,
    borderRadius: 8,
    marginBottom: 8,
  },
  supportingActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  imageActionBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  imageActionText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  deleteBtn: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  deleteBtnText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '700',
  },
  cancelEditBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  cancelEditBtnText: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '700',
  },
  submitSensitiveBtn: {
    flex: 2,
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  submitSensitiveBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  pendingRequestCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  pendingHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  pendingBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  pendingBadgeText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  pendingDate: {
    color: '#64748B',
    fontSize: 11,
  },
  pendingTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 4,
  },
  pendingSub: {
    color: '#475569',
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 10,
  },
  diffTable: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 6,
  },
  diffRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  diffLabel: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
    minWidth: 90,
  },
  diffCurrent: {
    color: '#71717A',
    fontSize: 12,
    textDecorationLine: 'line-through',
  },
  diffArrow: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  diffRequested: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  rejectedRequestCard: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  rejectedTitle: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  rejectedReason: {
    color: '#EF4444',
    fontSize: 12,
    marginBottom: 4,
  },
  rejectedHint: {
    color: '#475569',
    fontSize: 11,
  },
  saveBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  // Detail Modal Styles
  detailModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  detailModalCard: {
    width: '100%',
    maxHeight: '85%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  detailModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  detailModalTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
  },
  detailModalSub: {
    color: '#475569',
    fontSize: 11,
    marginTop: 2,
  },
  detailModalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailModalCloseText: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
  },
  detailModalBody: {
    padding: 16,
  },
  detailScoreBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  detailBigScore: {
    color: '#0F172A',
    fontSize: 36,
    fontWeight: '900',
  },
  detailStarsRow: {
    fontSize: 18,
    marginVertical: 4,
  },
  detailScoreDesc: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 2,
  },
  detailDistanceText: {
    color: '#475569',
    fontSize: 12,
    marginTop: 4,
  },
  detailSectionTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 8,
  },
  ratingBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  ratingBarLabel: {
    color: '#0F172A',
    fontSize: 12,
    width: 44,
  },
  ratingBarTrack: {
    flex: 1,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#F1F5F9',
    overflow: 'hidden',
  },
  ratingBarFill: {
    height: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 4,
  },
  ratingBarCount: {
    color: '#64748B',
    fontSize: 11,
    minWidth: 80,
    textAlign: 'right',
  },
  metricGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  metricItem: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    alignItems: 'center',
  },
  metricLabel: {
    color: '#64748B',
    fontSize: 11,
    marginBottom: 4,
    textAlign: 'center',
  },
  metricVal: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
  },
  commentCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginBottom: 8,
  },
  commentHeader: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  commentText: {
    color: '#334155',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  commentTime: {
    color: '#334155',
    fontSize: 10,
  },
  zoneStatRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  zoneStatName: {
    color: '#0F172A',
    fontSize: 12,
  },
  zoneStatVal: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  orderHistoryItem: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginBottom: 8,
  },
  orderHistoryTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  orderHistoryNo: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  orderHistoryPayout: {
    color: '#4ADE80',
    fontSize: 13,
    fontWeight: '800',
  },
  orderHistoryRoute: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 2,
  },
  orderHistoryMeta: {
    color: '#334155',
    fontSize: 11,
  },
  policyBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 8,
  },
  policyItem: {
    color: '#334155',
    fontSize: 12,
    lineHeight: 18,
  },
  rateTable: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  rateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  rateCol1: {
    color: '#334155',
    fontSize: 12,
  },
  rateCol2: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  gotoWalletBtn: {
    marginTop: 14,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  gotoWalletBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  vehicleInfoList: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 8,
  },
  vehicleInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  vehicleInfoLabel: {
    color: '#64748B',
    fontSize: 12,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  vehicleInfoVal: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '600',
  },
  detailModalBottomCloseBtn: {
    backgroundColor: '#F8FAFC',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingVertical: 13,
    alignItems: 'center',
  },
  detailModalBottomCloseText: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '700',
  },
});
