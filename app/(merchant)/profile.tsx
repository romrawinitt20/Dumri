import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  TextInput,
  Image,
  ActivityIndicator,
  Platform,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import { IMAGE_UPLOAD_SPECS } from '../../src/utils/imageCompression';
import { useAuth } from '../../src/context/AuthContext';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { TabIcon } from '../../src/components/TabIcon';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { BankSelectDropdown } from '../../src/components/BankSelectDropdown';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { PrepTimeSelectDropdown } from '../../src/components/PrepTimeSelectDropdown';
import { TimeSelectDropdown } from '../../src/components/TimeSelectDropdown';
import { parseCustomTimeHHMM } from '../../src/utils/timeFormat';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { AccountDeletionModal } from '../../src/components/AccountDeletionModal';
import { AccountDeletionService } from '../../src/services/accountDeletionService';
import { MerchantPrinterPosModal } from '../../src/components/MerchantPrinterPosModal';
import { MerchantPrinterPosService } from '../../src/services/merchantPrinterPosService';
import {
  MerchantHoursService,
  getDefaultMerchantHours,
  getTodaySchedule,
  type MerchantDaySchedule,
} from '../../src/services/merchantHoursService';
import { MerchantScheduleService } from '../../src/services/merchantScheduleService';
import type { PrinterLiveStatus } from '../../src/utils/thermalReceipt';
import {
  cleanThaiTaxIdDigits,
  formatThaiTaxId,
  sanitizeVatRate,
  validateMerchantVatConfig,
  type VatMode,
} from '../../src/utils/vat';
import { isValidEmailAddress } from '../../src/utils/dailyEarningsEmail';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { getFreshDeviceGps, reverseGeocodeThai } from '../../src/utils/userLocation';
import { CustomerGoogleMapPinPicker } from '../../src/components/CustomerGoogleMapPinPicker';
import { formatResolvedThaiAreaLabel } from '../../src/constants/thaiGeography';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { makeFontStyle } from '../../src/theme/typography';
import { clampMerchantPrepMinutes, DEFAULT_MERCHANT_PREP_MIN } from '../../src/utils/merchantPrepSla';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';
import type { MerchantProfile, MerchantProfileChangeRequest } from '../../src/types/database.types';

import {
  PARTNER_STORE_CATEGORIES,
  buildStoreCategoryDropdownOptions,
} from '../../src/constants/storeCategories';

type ProfileSection = 'hub' | 'info' | 'photos' | 'hours';

export default function MerchantProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ section?: string; openBankKycModal?: string }>();
  const { profile: authProfile, signOut, updateProfile } = useAuth();
  const { isOwner, can, loaded: sessionLoaded } = useMerchantStaffSession();
  const sheetBottomPad = useSafeSheetPadding(18);
  const merchantId = Number(authProfile?.id || 0);
  const cachedProf = merchantId
    ? MerchantProfileService.getCachedMerchantProfileSync(merchantId)
    : null;
  const mountedMerchantRef = useRef<number>(merchantId);
  mountedMerchantRef.current = merchantId;

  const [section, setSection] = useState<ProfileSection>(
    params.section === 'hours'
      ? 'hours'
      : params.section === 'photos'
      ? 'photos'
      : params.section === 'info' ||
        params.section === 'bank_kyc' ||
        params.openBankKycModal === '1' ||
        params.openBankKycModal === 'true'
      ? 'info'
      : 'hub'
  );
  const autoOpenedBankKycRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(!cachedProf);
  const [saving, setSaving] = useState(false);

  // Store Data
  const [originalProfile, setOriginalProfile] = useState<MerchantProfile | null>(
    cachedProf?.profile || null
  );
  const [shopName, setShopName] = useState(cachedProf?.profile.shop_name || '');
  const [category, setCategory] = useState(
    cachedProf?.profile.category || PARTNER_STORE_CATEGORIES[0]
  );
  const [description, setDescription] = useState(cachedProf?.profile.description || '');
  const [prepTimeMin, setPrepTimeMin] = useState(
    cachedProf?.profile.prep_time_min
      ? clampMerchantPrepMinutes(cachedProf.profile.prep_time_min)
      : DEFAULT_MERCHANT_PREP_MIN
  );
  const [addressText, setAddressText] = useState(cachedProf?.profile.address_text || '');
  const [shopLat, setShopLat] = useState<number | null>(() => {
    const lat = Number(cachedProf?.profile.lat);
    return Number.isFinite(lat) && lat !== 0 ? lat : null;
  });
  const [shopLng, setShopLng] = useState<number | null>(() => {
    const lng = Number(cachedProf?.profile.lng);
    return Number.isFinite(lng) && lng !== 0 ? lng : null;
  });
  const [showLocationEditor, setShowLocationEditor] = useState(false);
  const [fetchingShopGps, setFetchingShopGps] = useState(false);
  const [mapSyncVersion, setMapSyncVersion] = useState(0);
  const [coverUrl, setCoverUrl] = useState<string | null>(cachedProf?.profile.cover_url || null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(
    cachedProf?.profile.storefront_image_url || null
  );
  const [avatarUrl, setAvatarUrl] = useState<string | null>(cachedProf?.avatarUrl || null);

  // Bank & Owner
  const [ownerName, setOwnerName] = useState(cachedProf?.ownerName || '');
  const [phone, setPhone] = useState(cachedProf?.phone || '');
  const [bankName, setBankName] = useState(cachedProf?.profile.bank_name || 'ไทยพาณิชย์ (SCB)');
  const [bankAccount, setBankAccount] = useState(cachedProf?.profile.bank_account || '');
  const [bankAccountName, setBankAccountName] = useState(
    cachedProf?.profile.bank_account_name || cachedProf?.ownerName || ''
  );
  const [latestChangeReq, setLatestChangeReq] = useState<MerchantProfileChangeRequest | null>(null);

  // Bank / Store Location / Sensitive KYC Change Request Modal
  const [bankKycModalVisible, setBankKycModalVisible] = useState(false);
  const [reqOwnerName, setReqOwnerName] = useState(cachedProf?.ownerName || '');
  const [reqPhone, setReqPhone] = useState(cachedProf?.phone || '');
  const [reqBankName, setReqBankName] = useState(
    cachedProf?.profile.bank_name || 'ไทยพาณิชย์ (SCB)'
  );
  const [reqBankAccount, setReqBankAccount] = useState(cachedProf?.profile.bank_account || '');
  const [reqBankAccountName, setReqBankAccountName] = useState(
    cachedProf?.profile.bank_account_name || cachedProf?.ownerName || ''
  );
  const [reqAddressText, setReqAddressText] = useState(cachedProf?.profile.address_text || '');
  const [reqShopLat, setReqShopLat] = useState<number | null>(() => {
    const lat = Number(cachedProf?.profile.lat);
    return Number.isFinite(lat) && lat !== 0 ? lat : null;
  });
  const [reqShopLng, setReqShopLng] = useState<number | null>(() => {
    const lng = Number(cachedProf?.profile.lng);
    return Number.isFinite(lng) && lng !== 0 ? lng : null;
  });
  const [reqLocationLandmark, setReqLocationLandmark] = useState('');
  const [reqStorefrontPhoto, setReqStorefrontPhoto] = useState<string | null>(null);
  const [showReqMapPicker, setShowReqMapPicker] = useState(false);
  const [reqMapSyncVersion, setReqMapSyncVersion] = useState(0);
  const [reqMapTouchActive, setReqMapTouchActive] = useState(false);
  const [reqPinnedResolvedAddr, setReqPinnedResolvedAddr] = useState('');
  const [reqPassbookPhoto, setReqPassbookPhoto] = useState<string | null>(null);
  const [reqReason, setReqReason] = useState('');
  const [submittingKycReq, setSubmittingKycReq] = useState(false);
  const isSubmittingKycReqRef = useRef(false);
  const savingGeneralInfoRef = useRef(false);
  const pickingMediaRef = useRef(false);
  const savingDayHoursRef = useRef(false);

  // Optional VAT & Daily Email
  const [vatEnabled, setVatEnabled] = useState(Boolean(cachedProf?.profile.vat_enabled));
  const [vatRate, setVatRate] = useState(String(cachedProf?.profile.vat_rate ?? 7));
  const [vatMode, setVatMode] = useState<VatMode>(
    cachedProf?.profile.vat_mode === 'inclusive' ? 'inclusive' : 'exclusive'
  );
  const [taxId, setTaxId] = useState(cachedProf?.profile.tax_id || '');
  const [taxRegisteredName, setTaxRegisteredName] = useState(
    cachedProf?.profile.tax_registered_name || cachedProf?.profile.shop_name || ''
  );
  const [taxBranchCode, setTaxBranchCode] = useState(
    cachedProf?.profile.tax_branch_code || 'สำนักงานใหญ่'
  );
  const [reportEmail, setReportEmail] = useState(
    cachedProf?.profile.report_email || cachedProf?.email || ''
  );
  const [dailyEmailEnabled, setDailyEmailEnabled] = useState(
    cachedProf?.profile.daily_email_enabled !== false
  );

  // 7-Day Operating Hours (Screenshots 13 & 14)
  const [weekHours, setWeekHours] = useState<MerchantDaySchedule[]>(getDefaultMerchantHours());
  const [editingDay, setEditingDay] = useState<MerchantDaySchedule | null>(null);
  const [editDayOpen, setEditDayOpen] = useState(true);
  const [editOpenTime, setEditOpenTime] = useState('08:00');
  const [editCloseTime, setEditCloseTime] = useState('17:00');
  const [savingDay, setSavingDay] = useState(false);

  // Modals
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [printerPosModalVisible, setPrinterPosModalVisible] = useState(false);
  const [printerStatus, setPrinterStatus] = useState<PrinterLiveStatus | null>(() =>
    merchantId ? MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId) : null
  );
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deletingStore, setDeletingStore] = useState(false);

  const openBankKycModal = useCallback(
    (focusTarget: 'bank' | 'location' = 'bank') => {
      setReqOwnerName(ownerName || authProfile?.full_name || '');
      setReqPhone(phone || authProfile?.phone || '');
      setReqBankName(bankName || 'ไทยพาณิชย์ (SCB)');
      setReqBankAccount(bankAccount || '');
      setReqBankAccountName(bankAccountName || ownerName || '');
      setReqAddressText(addressText || '');
      setReqShopLat(shopLat);
      setReqShopLng(shopLng);
      setReqLocationLandmark('');
      setReqStorefrontPhoto(null);
      setReqPinnedResolvedAddr('');
      setShowReqMapPicker(focusTarget === 'location');
      setReqPassbookPhoto(null);
      setReqReason('');
      setBankKycModalVisible(true);
    },
    [
      ownerName,
      authProfile?.full_name,
      authProfile?.phone,
      phone,
      bankName,
      bankAccount,
      bankAccountName,
      addressText,
      shopLat,
      shopLng,
    ]
  );

  useEffect(() => {
    const wantsBankKyc =
      params.section === 'bank_kyc' ||
      params.openBankKycModal === '1' ||
      params.openBankKycModal === 'true';
    const triggerKey = `${params.section || ''}|${params.openBankKycModal || ''}`;
    if (params.section === 'hours') setSection('hours');
    else if (params.section === 'photos') setSection('photos');
    else if (params.section === 'info' || wantsBankKyc) {
      setSection('info');
      if (
        wantsBankKyc &&
        sessionLoaded &&
        !loading &&
        isOwner &&
        autoOpenedBankKycRef.current !== triggerKey
      ) {
        autoOpenedBankKycRef.current = triggerKey;
        openBankKycModal('bank');
      }
    } else setSection('hub');
  }, [params.section, params.openBankKycModal, sessionLoaded, loading, isOwner, openBankKycModal]);

  const loadData = useCallback(async () => {
    if (!merchantId) {
      setLoading(false);
      return;
    }
    const warm = MerchantProfileService.getCachedMerchantProfileSync(merchantId);
    if (!warm) setLoading(true);

    // Non-blocking background probes: never delay hub/hours render
    const cachedPrinter = MerchantPrinterPosService.getCachedPrinterStatusSync(merchantId);
    if (cachedPrinter) setPrinterStatus(cachedPrinter);
    void MerchantPrinterPosService.autoDetectAndConnectPrinter(merchantId)
      .then((detected) => {
        if (mountedMerchantRef.current === merchantId && detected?.status) {
          setPrinterStatus(detected.status);
        }
      })
      .catch(() => {});
    void MerchantProfileService.getLatestChangeRequest(merchantId)
      .then((latestReq) => {
        if (mountedMerchantRef.current === merchantId) {
          setLatestChangeReq(latestReq);
        }
      })
      .catch(() => {});

    try {
      const [res, hours] = await Promise.all([
        MerchantProfileService.getMerchantProfile(merchantId),
        MerchantHoursService.getHours(merchantId),
      ]);
      if (mountedMerchantRef.current !== merchantId) return;

      setOriginalProfile(res.profile);
      setShopName(res.profile.shop_name || authProfile?.full_name || '');
      setCategory(res.profile.category || PARTNER_STORE_CATEGORIES[0]);
      setDescription(res.profile.description || '');
      setPrepTimeMin(clampMerchantPrepMinutes(res.profile.prep_time_min));
      setAddressText(res.profile.address_text || '');
      const savedLat = Number(res.profile.lat);
      const savedLng = Number(res.profile.lng);
      setShopLat(Number.isFinite(savedLat) && savedLat !== 0 ? savedLat : null);
      setShopLng(Number.isFinite(savedLng) && savedLng !== 0 ? savedLng : null);
      setCoverUrl(res.profile.cover_url || null);
      setBannerUrl(res.profile.storefront_image_url || null);
      setAvatarUrl(res.avatarUrl || null);
      const resolvedOwner = res.ownerName || authProfile?.full_name || '';
      const resolvedPhone = res.phone || authProfile?.phone || '';
      const resolvedBankName = res.profile.bank_name || 'ไทยพาณิชย์ (SCB)';
      const resolvedBankAcc = res.profile.bank_account || '';
      const resolvedBankAccName = res.profile.bank_account_name || resolvedOwner;
      setOwnerName(resolvedOwner);
      setPhone(resolvedPhone);
      setBankName(resolvedBankName);
      setBankAccount(resolvedBankAcc);
      setBankAccountName(resolvedBankAccName);
      const resolvedAddr = res.profile.address_text || '';
      const resolvedLat = Number.isFinite(savedLat) && savedLat !== 0 ? savedLat : null;
      const resolvedLng = Number.isFinite(savedLng) && savedLng !== 0 ? savedLng : null;
      setReqOwnerName((prev) => prev || resolvedOwner);
      setReqPhone((prev) => prev || resolvedPhone);
      setReqBankName((prev) => prev || resolvedBankName);
      setReqBankAccount((prev) => prev || resolvedBankAcc);
      setReqBankAccountName((prev) => prev || resolvedBankAccName);
      setReqAddressText((prev) => prev || resolvedAddr);
      setReqShopLat((prev) => (prev !== null ? prev : resolvedLat));
      setReqShopLng((prev) => (prev !== null ? prev : resolvedLng));

      setVatEnabled(Boolean(res.profile.vat_enabled));
      setVatRate(String(res.profile.vat_rate ?? 7));
      setVatMode(res.profile.vat_mode === 'inclusive' ? 'inclusive' : 'exclusive');
      setTaxId(res.profile.tax_id || '');
      setTaxRegisteredName(res.profile.tax_registered_name || res.profile.shop_name || '');
      setTaxBranchCode(res.profile.tax_branch_code || 'สำนักงานใหญ่');
      setReportEmail(res.profile.report_email || res.email || '');
      setDailyEmailEnabled(res.profile.daily_email_enabled !== false);

      setWeekHours(hours);
    } catch (e) {
      console.warn('MerchantProfile load warning:', e);
    } finally {
      if (mountedMerchantRef.current === merchantId) {
        setLoading(false);
      }
    }
  }, [merchantId, authProfile?.full_name, authProfile?.phone]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePickReqStorefrontPhoto = async () => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปถ่ายหน้าร้านประกอบการย้ายตำแหน่ง',
        allowsEditing: true,
        aspect: [16, 9],
        preset: 'banner',
      });
      if (asset?.uri) {
        setReqStorefrontPhoto(asset.uri);
      }
    } catch (err: any) {
      showAlert('เลือกรูปไม่สำเร็จ', err?.message || 'ไม่สามารถเลือกรูปหน้าร้านได้');
    }
  };

  const handleDetectReqShopGpsOnce = async () => {
    setFetchingShopGps(true);
    try {
      const fresh = await getFreshDeviceGps();
      if (fresh?.coords) {
        setReqShopLat(Number(fresh.coords.lat.toFixed(6)));
        setReqShopLng(Number(fresh.coords.lng.toFixed(6)));
        setReqMapSyncVersion((v) => v + 1);
        if (fresh.locationName) {
          setReqPinnedResolvedAddr(fresh.locationName);
          setReqAddressText(fresh.locationName);
        }
        showAlert(
          'จับพิกัดหน้าร้านใหม่สำเร็จ',
          `พิกัดที่ขอเปลี่ยน: ${fresh.coords.lat.toFixed(5)}, ${fresh.coords.lng.toFixed(5)} (กดส่งคำขอให้แอดมินอนุมัติด้านล่าง)`
        );
      } else {
        showAlert('ไม่สามารถจับพิกัดได้', 'กรุณาเปิด GPS บนมือถือหรือเลื่อนหมุดบนแผนที่แทน');
      }
    } finally {
      setFetchingShopGps(false);
    }
  };

  const handlePickReqPassbookPhoto = async () => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปหน้าสมุดบัญชีธนาคาร',
        allowsEditing: true,
        aspect: [4, 3],
        preset: 'kyc',
      });
      if (asset?.uri) {
        setReqPassbookPhoto(asset.uri);
      }
    } catch (err: any) {
      showAlert('เลือกรูปไม่สำเร็จ', err?.message || 'ไม่สามารถเลือกรูปสมุดบัญชีได้');
    }
  };

  const handleSubmitBankKycRequest = async () => {
    if (!merchantId) return;
    if (!isOwner) {
      showAlert('จำกัดสิทธิ์เฉพาะเจ้าของร้าน', 'เฉพาะเจ้าของร้านเท่านั้นที่ยื่นคำขอเปลี่ยนบัญชีธนาคารหรือข้อมูลสำคัญได้');
      return;
    }
    if (isSubmittingKycReqRef.current || submittingKycReq) return;
    if (!reqOwnerName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อเจ้าของร้าน / ผู้ติดต่อ');
      return;
    }
    const cleanReqPhone = reqPhone.trim().replace(/[^0-9]/g, '');
    if (cleanReqPhone.length < 9) {
      showAlert('เบอร์โทรไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์ 9–10 หลัก');
      return;
    }
    const cleanReqAcc = reqBankAccount.trim().replace(/[^0-9]/g, '');
    const origAccClean = (bankAccount || '').trim().replace(/[^0-9]/g, '');
    if ((cleanReqAcc !== origAccClean || origAccClean.length > 0) && cleanReqAcc.length < 6) {
      showAlert('เลขบัญชีไม่ถูกต้อง', 'กรุณาระบุเลขที่บัญชีธนาคารให้ครบถ้วน');
      return;
    }
    if (cleanReqAcc.length >= 6 && !reqBankAccountName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อบัญชีธนาคารตามหน้าสมุดบัญชีจริง');
      return;
    }
    if (!reqAddressText.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุที่อยู่ร้านค้าให้ชัดเจน');
      return;
    }

    isSubmittingKycReqRef.current = true;
    setSubmittingKycReq(true);
    try {
      const submitted = await MerchantProfileService.requestSensitiveProfileUpdate(merchantId, {
        ownerName: reqOwnerName.trim(),
        phone: cleanReqPhone,
        bankName: reqBankName,
        bankAccount: cleanReqAcc,
        bankAccountName: reqBankAccountName.trim() || reqOwnerName.trim(),
        addressText: reqAddressText.trim(),
        lat: reqShopLat !== null ? reqShopLat : undefined,
        lng: reqShopLng !== null ? reqShopLng : undefined,
        locationLandmark: reqLocationLandmark.trim() || undefined,
        supportingPhotoUri: reqPassbookPhoto,
        storefrontPhotoUri: reqStorefrontPhoto,
        reason:
          reqReason.trim() ||
          'ขอแก้ไขตำแหน่งที่ตั้งร้านค้า / บัญชีธนาคารรับเงินโอน / ข้อมูลติดต่อเจ้าของร้าน',
      });
      setLatestChangeReq(submitted);
      setBankKycModalVisible(false);
      showAlert(
        'ส่งคำขอแก้ไขให้แอดมินตรวจสอบแล้ว',
        'ระบบส่งคำขอและแจ้งเตือนไปยังแอดมินตรวจสอบแล้ว ตำแหน่งร้าน/ข้อมูลเดิมจะยังคงใช้งานต่อไปจนกว่าแอดมินจะอนุมัติครับ'
      );
    } catch (err: any) {
      showAlert('ส่งคำขอไม่สำเร็จ', err?.message || 'ไม่สามารถส่งคำขอแก้ไขข้อมูลได้ กรุณาลองใหม่');
    } finally {
      isSubmittingKycReqRef.current = false;
      setSubmittingKycReq(false);
    }
  };

  const handleDetectShopGpsOnce = async () => {
    setFetchingShopGps(true);
    try {
      const fresh = await getFreshDeviceGps();
      if (fresh?.coords) {
        setShopLat(fresh.coords.lat);
        setShopLng(fresh.coords.lng);
        setMapSyncVersion((v) => v + 1);
        if (!addressText.trim() && fresh.locationName) {
          setAddressText(fresh.locationName);
        }
        showAlert(
          'จับพิกัดหน้าร้านสำเร็จ',
          `พิกัดใหม่: ${fresh.coords.lat.toFixed(5)}, ${fresh.coords.lng.toFixed(5)} (กด "บันทึกข้อมูลร้านค้า" ด้านล่างเพื่อยืนยัน)`
        );
      } else {
        showAlert('ไม่สามารถจับพิกัดได้', 'กรุณาเปิด GPS บนมือถือหรือปักหมุดตำแหน่งร้านบนแผนที่แทน');
      }
    } finally {
      setFetchingShopGps(false);
    }
  };

  const handleSaveGeneralInfo = async () => {
    if (!merchantId || savingGeneralInfoRef.current) return;
    if (!isOwner) {
      showAlert('จำกัดสิทธิ์เฉพาะเจ้าของร้าน', 'เฉพาะเจ้าของร้านเท่านั้นที่แก้ไขข้อมูลหลักของร้านได้');
      return;
    }
    if (!shopName.trim()) {
      showAlert('กรุณากรอกชื่อร้าน', 'โปรดระบุชื่อร้านค้าของคุณ');
      return;
    }
    if (vatEnabled) {
      const check = validateMerchantVatConfig(
        {
          vatEnabled: true,
          vatRate: sanitizeVatRate(vatRate),
          vatMode,
          taxId: cleanThaiTaxIdDigits(taxId),
          taxRegisteredName: taxRegisteredName.trim() || shopName.trim(),
          taxBranchCode: taxBranchCode.trim() || 'สำนักงานใหญ่',
        },
        true
      );
      if (!check.ok) {
        showAlert('ข้อมูล VAT ไม่ครบถ้วน', check.error || 'กรุณาตรวจสอบเลขประจำตัวผู้เสียภาษี 13 หลัก');
        return;
      }
    }
    if (reportEmail.trim() && !isValidEmailAddress(reportEmail.trim())) {
      showAlert('อีเมลไม่ถูกต้อง', 'กรุณากรอกรูปแบบอีเมลให้ถูกต้อง เช่น shop@gmail.com');
      return;
    }

    savingGeneralInfoRef.current = true;
    setSaving(true);
    try {
      await MerchantProfileService.updateDirectProfile(merchantId, {
        shopName: shopName.trim(),
        category,
        description: description.trim(),
        prepTimeMin,
        coverUrl,
        bannerUrl,
        avatarUrl,
        vatEnabled,
        vatRate: sanitizeVatRate(vatRate),
        vatMode,
        taxId: vatEnabled ? cleanThaiTaxIdDigits(taxId) : null,
        taxRegisteredName: vatEnabled ? taxRegisteredName.trim() || shopName.trim() : null,
        taxBranchCode: vatEnabled ? taxBranchCode.trim() || 'สำนักงานใหญ่' : null,
        reportEmail: reportEmail.trim() || null,
        dailyEmailEnabled,
      });
      setShowLocationEditor(false);
      showAlert('บันทึกสำเร็จ', 'อัปเดตข้อมูลทั่วไปของร้านค้าเรียบร้อยแล้ว (มีผลทันที)');
    } catch (e: any) {
      showAlert('บันทึกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingGeneralInfoRef.current = false;
      setSaving(false);
    }
  };

  const handlePickMedia = async (kind: 'avatar' | 'cover' | 'banner') => {
    if (!merchantId || pickingMediaRef.current) return;
    if (!isOwner) {
      showAlert('จำกัดสิทธิ์เฉพาะเจ้าของร้าน', 'เฉพาะเจ้าของร้านเท่านั้นที่เปลี่ยนรูปภาพร้านได้');
      return;
    }
    pickingMediaRef.current = true;
    try {
      const asset = await pickImageWithSourceChoice({
        title: kind === 'avatar' ? 'รูปโปรไฟล์ร้าน' : kind === 'cover' ? 'ภาพปกร้านค้า' : 'ภาพหน้าร้าน',
        allowsEditing: true,
        aspect: kind === 'avatar' ? [1, 1] : [16, 9],
        preset: kind === 'avatar' ? 'avatar' : 'banner',
        base64: true,
      });
      if (!asset) return;
      setSaving(true);
      if (kind === 'avatar') {
        const up = await StorageUploadService.uploadAvatar(
          merchantId,
          asset.uri,
          asset.base64,
          avatarUrl || null
        );
        setAvatarUrl(up.url);
        await MerchantProfileService.updateDirectProfile(merchantId, { avatarUrl: up.url });
        if (authProfile?.id === merchantId) {
          await updateProfile({ avatar_url: up.url });
        }
      } else if (kind === 'cover') {
        const up = await StorageUploadService.uploadMerchantMedia(
          merchantId,
          'cover',
          asset.uri,
          asset.base64,
          coverUrl || null
        );
        setCoverUrl(up.url);
        await MerchantProfileService.updateDirectProfile(merchantId, { coverUrl: up.url });
      } else {
        const up = await StorageUploadService.uploadMerchantMedia(
          merchantId,
          'storefront',
          asset.uri,
          asset.base64,
          bannerUrl || null
        );
        setBannerUrl(up.url);
        await MerchantProfileService.updateDirectProfile(merchantId, {
          storefrontImageUrl: up.url,
          bannerUrl: up.url,
        });
      }
      showAlert('อัปโหลดสำเร็จ', 'บันทึกรูปภาพร้านค้าใหม่เรียบร้อยแล้ว');
    } catch (e: any) {
      showAlert('อัปโหลดไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      pickingMediaRef.current = false;
      setSaving(false);
    }
  };

  const openDayEditor = (day: MerchantDaySchedule) => {
    if (!can('can_toggle_open_hours')) {
      showAlert('ไม่มีสิทธิ์แก้เวลาทำการ', 'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้ปรับเวลาเปิด-ปิดร้าน');
      return;
    }
    setEditingDay(day);
    setEditDayOpen(day.is_open);
    setEditOpenTime(day.open_time);
    setEditCloseTime(day.close_time);
  };

  const handleSaveDayHours = async () => {
    if (!can('can_toggle_open_hours')) {
      showAlert('ไม่มีสิทธิ์แก้เวลาทำการ', 'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้ปรับเวลาเปิด-ปิดร้าน');
      return;
    }
    if (!editingDay || !merchantId || savingDayHoursRef.current) return;
    const validOpen = parseCustomTimeHHMM(editOpenTime);
    const validClose = parseCustomTimeHHMM(editCloseTime);
    if (editDayOpen && (!validOpen || !validClose)) {
      showAlert(
        'รูปแบบเวลาไม่ถูกต้อง',
        'กรุณาเลือกจากดรอปดาวน์หรือพิมพ์เวลาในรูปแบบ 00:00 – 23:59 เช่น 07:35'
      );
      return;
    }
    savingDayHoursRef.current = true;
    setSavingDay(true);
    try {
      const updated = await MerchantHoursService.saveDaySchedule(merchantId, {
        weekday: editingDay.weekday,
        is_open: editDayOpen,
        open_time: validOpen || '08:00',
        close_time: validClose || '17:00',
      });
      setWeekHours(updated);

      // Sync MerchantScheduleService & clear temporary manual override so new hours take effect immediately from device clock
      try {
        await MerchantScheduleService.clearManualOverride(merchantId);
        const curSched = await MerchantScheduleService.getSchedule(merchantId);
        const syncedDays = curSched.days.map((d) => {
          const match = updated.find((u) => u.weekday === d.dayOfWeek);
          if (!match) return d;
          return {
            ...d,
            isEnabled: match.is_open,
            openTime: match.open_time,
            closeTime: match.close_time,
          };
        });
        await MerchantScheduleService.saveSchedule(merchantId, {
          ...curSched,
          isScheduleEnabled: true,
          manualOverride: 'none',
          manualOverrideWindowKey: null,
          days: syncedDays,
        });
      } catch {}

      setEditingDay(null);
      showAlert('บันทึกเวลาทำการแล้ว', `อัปเดตเวลาเปิด-ปิดวัน${editingDay.label}เรียบร้อยแล้ว`);
    } catch (e: any) {
      showAlert('บันทึกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingDayHoursRef.current = false;
      setSavingDay(false);
    }
  };

  const handleUnifiedDeleteMerchant = async (reason: string) => {
    if (!merchantId) return;
    if (!isOwner) {
      showAlert('จำกัดสิทธิ์เฉพาะเจ้าของร้าน', 'เฉพาะเจ้าของร้านเท่านั้นที่สามารถลบบัญชีร้านค้าได้');
      return;
    }
    try {
      setDeletingStore(true);
      await AccountDeletionService.deleteCurrentAccount({
        userId: merchantId,
        role: 'merchant',
        reason,
      });
      setDeleteModalVisible(false);
      await signOut();
      showAlert(
        'ลบร้านค้าและบัญชีเรียบร้อยแล้ว',
        'ข้อมูลร้านค้า เมนูอาหาร และบัญชีร้านค้าของคุณถูกลบออกจากระบบ Dumri ถาวรเรียบร้อยแล้ว'
      );
      router.replace('/(auth)/login');
    } catch (err: any) {
      showAlert(
        'ไม่สามารถลบร้านค้าได้',
        err?.message || 'เกิดข้อผิดพลาดระหว่างการลบร้านค้า กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setDeletingStore(false);
    }
  };

  const handleHeaderBack = () => {
    if (section !== 'hub') {
      setSection('hub');
      try {
        router.setParams({ section: 'hub' } as any);
      } catch {}
      return;
    }
    router.push('/(merchant)' as any);
  };

  const todaySched = getTodaySchedule(weekHours);
  const headerTitle =
    section === 'hub'
      ? 'ข้อมูลร้านค้า/สาขา'
      : section === 'info'
      ? 'ข้อมูลร้าน'
      : section === 'photos'
      ? 'รูปภาพประจำร้านและรูปหน้าปก'
      : 'เวลาเปิด-ปิดร้านค้า';

  if (loading || !sessionLoaded) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Clean Header (Screenshots 12 & 13) */}
      <View style={styles.topHeader}>
        <TouchableOpacity style={styles.backBtn} onPress={handleHeaderBack}>
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{headerTitle}</Text>
        <ScreenGuideHelpButton app="merchant" topic="merchant_profile_pos" compact />
      </View>

      {/* ============================================================
          SECTION 1: CLEAN 3-ROW HUB (Screenshot 12)
         ============================================================ */}
      {section === 'hub' && (
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
          {/* Primary 3-Row Card matching Screenshot 12 */}
          <View style={styles.listGroup}>
            <TouchableOpacity
              style={styles.listRow}
              onPress={() => setSection('info')}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>ข้อมูลร้าน</Text>
              <View style={styles.listRowRight}>
                <Text style={styles.listRowHint} numberOfLines={1}>
                  {shopName || 'ชื่อร้าน/ที่อยู่ร้าน...'}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.listRow}
              onPress={() => setSection('photos')}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>รูปภาพประจำร้านและรูปหน้าปก</Text>
              <View style={styles.listRowRight}>
                <Text style={styles.listRowAccent}>ตรวจสอบ</Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.listRow, { borderBottomWidth: 0 }]}
              onPress={() => setSection('hours')}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>เวลาทำการ</Text>
              <View style={styles.listRowRight}>
                <Text style={styles.listRowHint}>
                  {todaySched.is_open
                    ? `${todaySched.open_time} - ${todaySched.close_time}`
                    : 'ปิดวันนี้'}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Secondary Clean Operations & Account Group */}
          <Text style={styles.groupSectionLabel}>อุปกรณ์และการตั้งค่าบัญชี</Text>
          <View style={styles.listGroup}>
            <TouchableOpacity
              style={styles.listRow}
              onPress={() => setPrinterPosModalVisible(true)}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>เครื่องปริ้นใบเสร็จ & POS</Text>
              <View style={styles.listRowRight}>
                <Text
                  style={[
                    styles.listRowHint,
                    printerStatus?.status === 'connected' && { color: MERCHANT_COLORS.emerald },
                  ]}
                >
                  {printerStatus?.status === 'connected' ? 'เชื่อมต่อแล้ว' : 'ตั้งค่า'}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.listRow}
              onPress={() => router.push('/user-guide?app=merchant' as any)}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>คู่มือการใช้งานแอปร้านค้า (ภาพประกอบ)</Text>
              <Text style={styles.rowChevron}>›</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.listRow}
              onPress={() => setReportModalVisible(true)}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>ศูนย์ช่วยเหลือ / แจ้งปัญหา</Text>
              <Text style={styles.rowChevron}>›</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.listRow, !isOwner && { borderBottomWidth: 0 }]}
              onPress={async () => {
                await signOut();
                router.replace('/(auth)/login');
              }}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>ออกจากระบบ</Text>
              <Text style={styles.rowChevron}>›</Text>
            </TouchableOpacity>

            {/* STRICT OWNER-ONLY: Staff NEVER see or access store deletion */}
            {isOwner && (
              <TouchableOpacity
                style={[styles.listRow, { borderBottomWidth: 0 }]}
                onPress={() => setDeleteModalVisible(true)}
                activeOpacity={0.75}
              >
                <Text style={[styles.listRowTitle, { color: MERCHANT_COLORS.red }]}>
                  ลบร้านค้าและบัญชีถาวร
                </Text>
                <Text style={[styles.rowChevron, { color: MERCHANT_COLORS.red }]}>›</Text>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      )}

      {/* ============================================================
          SECTION 2: 7-DAY OPERATING HOURS (Screenshots 13 & 14)
         ============================================================ */}
      {section === 'hours' && (
        <ScrollView style={styles.scrollView} contentContainerStyle={{ paddingBottom: 32 }}>
          <View style={styles.immediateNoticeBar}>
            <Text style={styles.immediateNoticeIcon}>ⓘ</Text>
            <Text style={styles.immediateNoticeText}>การเปลี่ยนแปลงใดๆ จะมีผลทันที</Text>
          </View>

          <View style={styles.listGroup}>
            {weekHours.map((day, idx) => (
              <TouchableOpacity
                key={day.weekday}
                style={[
                  styles.dayRow,
                  idx === weekHours.length - 1 && { borderBottomWidth: 0 },
                ]}
                onPress={() => openDayEditor(day)}
                activeOpacity={0.75}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.dayName}>{day.label}</Text>
                  <Text
                    style={[
                      styles.dayTimeRange,
                      !day.is_open && { color: MERCHANT_COLORS.red },
                    ]}
                  >
                    {day.is_open ? `${day.open_time} - ${day.close_time}` : 'ปิดทำการ'}
                  </Text>
                </View>
                <Text style={styles.rowChevron}>›</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      )}

      {/* ============================================================
          SECTION 3: STORE INFO, BANK, VAT & DAILY EMAIL
         ============================================================ */}
      {section === 'info' && (
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.formScrollContent}>
          {!isOwner && (
            <View
              style={{
                backgroundColor: MERCHANT_COLORS.goldSoft,
                borderWidth: 1,
                borderColor: MERCHANT_COLORS.goldBorder,
                borderRadius: MERCHANT_RADIUS.md,
                paddingHorizontal: 14,
                paddingVertical: 10,
              }}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  color: MERCHANT_COLORS.goldDark,
                  lineHeight: 18,
                  ...makeFontStyle('700'),
                }}
              >
                🔒 โหมดอ่านอย่างเดียว (พนักงาน) — เฉพาะเจ้าของร้านเท่านั้นที่แก้ไขข้อมูลร้าน ข้อมูลภาษี อีเมลรับรายงาน และรูปภาพร้านได้
              </Text>
            </View>
          )}
          <View style={styles.formCard}>
            <Text style={styles.formSectionTitle}>
              {originalProfile?.business_type === 'laundry'
                ? 'ข้อมูลร้านซัก-อบผ้าทั่วไป'
                : 'ข้อมูลร้านค้าทั่วไป'}
            </Text>

            <Text style={styles.fieldLabel}>ชื่อร้านค้า *</Text>
            <TextInput
              style={[styles.textInput, !isOwner && styles.readOnlyInput]}
              value={shopName}
              onChangeText={setShopName}
              editable={isOwner}
              placeholder="ชื่อร้านค้าของคุณ"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
            />

            {originalProfile?.business_type !== 'laundry' && (
              <>
                <Text style={styles.fieldLabel}>หมวดหมู่ร้านค้า</Text>
                <CompactSelectDropdown
                  label="เลือกหมวดหมู่ร้านค้า"
                  value={category}
                  options={buildStoreCategoryDropdownOptions(category)}
                  onSelect={setCategory}
                  disabled={!isOwner}
                />

                <Text style={styles.fieldLabel}>เวลาเตรียมอาหารโดยประมาณ</Text>
                {isOwner ? (
                  <PrepTimeSelectDropdown value={prepTimeMin} onChange={setPrepTimeMin} />
                ) : (
                  <TextInput
                    style={[styles.textInput, styles.readOnlyInput]}
                    value={`${prepTimeMin} นาที`}
                    editable={false}
                  />
                )}
              </>
            )}

            <Text style={styles.fieldLabel}>รายละเอียดร้าน</Text>
            <TextInput
              style={[
                styles.textInput,
                { minHeight: 72, textAlignVertical: 'top' },
                !isOwner && styles.readOnlyInput,
              ]}
              multiline
              value={description}
              onChangeText={setDescription}
              editable={isOwner}
              placeholder="แนะนำจุดเด่นร้านค้าของคุณ..."
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
            />

            <Text style={styles.fieldLabel}>ที่อยู่ร้านค้า (ต้องผ่านแอดมินตรวจสอบเมื่อแก้ไข)</Text>
            <TextInput
              style={[styles.textInput, styles.readOnlyInput]}
              value={addressText || 'ตามข้อมูลที่ยืนยัน KYC'}
              editable={false}
            />

            <View style={styles.locationSummaryCard}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.locationSummaryTitle}>
                  พิกัดหน้าร้านที่อนุมัติแล้ว (GPS สำหรับคำนวณค่าส่ง &amp; นำทางไรเดอร์)
                </Text>
                <Text style={styles.locationSummaryCoords}>
                  {shopLat !== null && shopLng !== null
                    ? `📍 ${shopLat.toFixed(5)}, ${shopLng.toFixed(5)}`
                    : 'ยังไม่ได้ระบุพิกัดหน้าร้าน'}
                </Text>
                <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 3 }}>
                  การย้ายที่อยู่หรือหมุด GPS ร้านต้องส่งให้แอดมินตรวจสอบก่อนมีผลใช้งาน
                </Text>
              </View>
              {isOwner && (
                <TouchableOpacity
                  style={styles.locationChangeBtn}
                  onPress={() => openBankKycModal('location')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.locationChangeBtnText}>📍 ขอเปลี่ยนตำแหน่งร้าน</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {isOwner && (
            <View style={styles.formCard}>
              <Text style={styles.formSectionTitle}>บัญชีรับเงินโอน (T+1)</Text>
              {latestChangeReq && (
                <View
                  style={{
                    marginTop: 10,
                    padding: 10,
                    borderRadius: 10,
                    borderWidth: 1,
                    backgroundColor:
                      latestChangeReq.status === 'pending'
                        ? '#FFFBEB'
                        : latestChangeReq.status === 'approved'
                        ? '#F0FDF4'
                        : '#FEF2F2',
                    borderColor:
                      latestChangeReq.status === 'pending'
                        ? '#FDE68A'
                        : latestChangeReq.status === 'approved'
                        ? '#BBF7D0'
                        : '#FECACA',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '800',
                      color:
                        latestChangeReq.status === 'pending'
                          ? '#92400E'
                          : latestChangeReq.status === 'approved'
                          ? '#166534'
                          : '#991B1B',
                    }}
                  >
                    {latestChangeReq.status === 'pending'
                      ? '⏳ มีคำขอเปลี่ยนข้อมูล/บัญชีธนาคารอยู่ระหว่างรอแอดมินอนุมัติ'
                      : latestChangeReq.status === 'approved'
                      ? '✅ คำขอเปลี่ยนข้อมูลล่าสุดได้รับการอนุมัติแล้ว'
                      : `❌ คำขอเปลี่ยนข้อมูลล่าสุดไม่อนุมัติ${
                          latestChangeReq.rejection_reason ? `: ${latestChangeReq.rejection_reason}` : ''
                        }`}
                  </Text>
                  {latestChangeReq.status === 'pending' && (
                    <View style={{ marginTop: 3, gap: 2 }}>
                      <Text style={{ fontSize: 11.5, color: '#78350F' }}>
                        • บัญชีรับเงิน: {latestChangeReq.requested_data.bank_name} •{' '}
                        {latestChangeReq.requested_data.bank_account}
                      </Text>
                      {latestChangeReq.requested_data.address_text ? (
                        <Text style={{ fontSize: 11.5, color: '#78350F' }}>
                          • ที่อยู่/หมุดร้านที่ขอเปลี่ยน: {latestChangeReq.requested_data.address_text}
                          {latestChangeReq.requested_data.lat != null &&
                          latestChangeReq.requested_data.lng != null &&
                          Number.isFinite(Number(latestChangeReq.requested_data.lat)) &&
                          Number.isFinite(Number(latestChangeReq.requested_data.lng)) &&
                          Number(latestChangeReq.requested_data.lat) !== 0 &&
                          Number(latestChangeReq.requested_data.lng) !== 0
                            ? ` (${Number(latestChangeReq.requested_data.lat).toFixed(5)}, ${Number(latestChangeReq.requested_data.lng).toFixed(5)})`
                            : ''}
                        </Text>
                      ) : null}
                    </View>
                  )}
                </View>
              )}
              <Text style={styles.fieldLabel}>ชื่อเจ้าของร้าน / ผู้ติดต่อ</Text>
              <TextInput
                style={[styles.textInput, styles.readOnlyInput]}
                value={ownerName}
                editable={false}
              />
              <Text style={styles.fieldLabel}>เบอร์โทรศัพท์</Text>
              <TextInput
                style={[styles.textInput, styles.readOnlyInput]}
                value={phone}
                editable={false}
              />
              <Text style={styles.fieldLabel}>ธนาคารรับโอน</Text>
              <TextInput
                style={[styles.textInput, styles.readOnlyInput]}
                value={bankName || 'ตามข้อมูลที่ยืนยัน KYC'}
                editable={false}
              />
              <Text style={styles.fieldLabel}>เลขที่บัญชี</Text>
              <TextInput
                style={[styles.textInput, styles.readOnlyInput]}
                value={bankAccount || 'ตามข้อมูลที่ยืนยัน KYC'}
                editable={false}
              />
              <Text style={styles.fieldLabel}>ชื่อบัญชีธนาคาร</Text>
              <TextInput
                style={[styles.textInput, styles.readOnlyInput]}
                value={bankAccountName || ownerName || 'ตามข้อมูลที่ยืนยัน KYC'}
                editable={false}
              />
              <TouchableOpacity
                style={[
                  styles.locationChangeBtn,
                  { marginTop: 12, paddingVertical: 11, alignItems: 'center' },
                ]}
                onPress={() => openBankKycModal('bank')}
                activeOpacity={0.85}
              >
                <Text style={styles.locationChangeBtnText}>
                  {latestChangeReq?.status === 'pending'
                    ? '📝 แก้ไข / ส่งคำขอเปลี่ยนตำแหน่งร้านหรือบัญชีธนาคารซ้ำ'
                    : '📝 ยื่นคำขอเปลี่ยนตำแหน่งร้าน / บัญชีธนาคาร / ข้อมูลสำคัญ'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {isOwner && (
            <>
              <View style={styles.formCard}>
                <View style={styles.switchHeaderRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.formSectionTitle}>ภาษีมูลค่าเพิ่ม (VAT ภ.พ.20 — ไม่บังคับ)</Text>
                    <Text style={styles.helperText}>
                      เปิดใช้งานเฉพาะร้านที่จดทะเบียน VAT (DUMRI คิด GP จากฐานราคาก่อน VAT)
                    </Text>
                  </View>
                  <DumriSwitch value={vatEnabled} onValueChange={setVatEnabled} />
                </View>

                {vatEnabled && (
                  <View style={{ marginTop: 10 }}>
                    <Text style={styles.fieldLabel}>เลขประจำตัวผู้เสียภาษี 13 หลัก</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formatThaiTaxId(taxId)}
                      onChangeText={(t) => setTaxId(cleanThaiTaxIdDigits(t))}
                      keyboardType="number-pad"
                      placeholder="0-0000-00000-00-0"
                    />
                    <Text style={styles.fieldLabel}>ชื่อจดทะเบียนภาษี</Text>
                    <TextInput
                      style={styles.textInput}
                      value={taxRegisteredName}
                      onChangeText={setTaxRegisteredName}
                    />
                    <Text style={styles.fieldLabel}>อัตรา VAT (%)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={vatRate}
                      onChangeText={setVatRate}
                      keyboardType="numeric"
                    />
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                      {[
                        { k: 'exclusive' as VatMode, l: 'ยังไม่รวม VAT (บวกเพิ่ม)' },
                        { k: 'inclusive' as VatMode, l: 'ราคารวม VAT แล้ว' },
                      ].map((m) => (
                        <TouchableOpacity
                          key={m.k}
                          style={[styles.modeChip, vatMode === m.k && styles.modeChipActive]}
                          onPress={() => setVatMode(m.k)}
                        >
                          <Text
                            style={[
                              styles.modeChipText,
                              vatMode === m.k && styles.modeChipTextActive,
                            ]}
                          >
                            {m.l}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                )}
              </View>

              <View style={styles.formCard}>
                <View style={styles.switchHeaderRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.formSectionTitle}>อีเมลรับรายงานสรุปยอดรายวัน</Text>
                    <Text style={styles.helperText}>ส่งสรุปยอดขายและยอดโอน T+1 ทุกเช้า 06:00 น.</Text>
                  </View>
                  <DumriSwitch value={dailyEmailEnabled} onValueChange={setDailyEmailEnabled} />
                </View>
                <TextInput
                  style={[styles.textInput, { marginTop: 10 }]}
                  value={reportEmail}
                  onChangeText={setReportEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  placeholder="shop@example.com"
                  placeholderTextColor={MERCHANT_COLORS.textSubtle}
                />
              </View>

              <TouchableOpacity
                style={styles.primarySaveBtn}
                onPress={handleSaveGeneralInfo}
                disabled={saving}
              >
                <Text style={styles.primarySaveBtnText}>
                  {saving ? 'กำลังบันทึก...' : 'บันทึกข้อมูลร้านค้า (มีผลทันที)'}
                </Text>
              </TouchableOpacity>
            </>
          )}
        </ScrollView>
      )}

      {/* ============================================================
          SECTION 4: STORE LOGO & COVER PHOTOS
         ============================================================ */}
      {section === 'photos' && (
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.formScrollContent}>
          {!isOwner && (
            <View
              style={{
                backgroundColor: MERCHANT_COLORS.goldSoft,
                borderWidth: 1,
                borderColor: MERCHANT_COLORS.goldBorder,
                borderRadius: MERCHANT_RADIUS.md,
                paddingHorizontal: 14,
                paddingVertical: 10,
              }}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  color: MERCHANT_COLORS.goldDark,
                  lineHeight: 18,
                  ...makeFontStyle('700'),
                }}
              >
                🔒 โหมดอ่านอย่างเดียว (พนักงาน) — เฉพาะเจ้าของร้านเท่านั้นที่เปลี่ยนรูปโลโก้ หน้าปก และรูปหน้าร้านได้
              </Text>
            </View>
          )}
          <View style={styles.formCard}>
            <Text style={styles.formSectionTitle}>รูปโลโก้ประจำร้าน (1:1)</Text>
            <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
              {IMAGE_UPLOAD_SPECS.avatar.label}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 10 }}>
              <Image
                source={{
                  uri:
                    avatarUrl ||
                    'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=300',
                }}
                style={styles.avatarPreview}
              />
              <TouchableOpacity
                style={[styles.uploadBtn, !isOwner && { opacity: 0.5 }]}
                onPress={() => handlePickMedia('avatar')}
                disabled={saving || !isOwner}
              >
                <Text style={styles.uploadBtnText}>เปลี่ยนโลโก้ร้าน</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.formCard}>
            <Text style={styles.formSectionTitle}>รูปหน้าปกร้านค้า (16:9)</Text>
            <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2, marginBottom: 8 }}>
              {IMAGE_UPLOAD_SPECS.banner.label}
            </Text>
            <TouchableOpacity
              style={styles.coverBox}
              onPress={() => handlePickMedia('cover')}
              disabled={saving || !isOwner}
            >
              {coverUrl ? (
                <Image source={{ uri: coverUrl }} style={styles.coverImg} />
              ) : (
                <Text style={styles.emptyPhotoText}>แตะเพื่ออัปโหลดรูปหน้าปกร้าน</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.uploadBtn, { marginTop: 10, alignSelf: 'flex-start' }, !isOwner && { opacity: 0.5 }]}
              onPress={() => handlePickMedia('cover')}
              disabled={saving || !isOwner}
            >
              <Text style={styles.uploadBtnText}>เปลี่ยนรูปหน้าปก</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.formCard}>
            <Text style={styles.formSectionTitle}>รูปถ่ายหน้าร้านจริง</Text>
            <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2, marginBottom: 8 }}>
              {IMAGE_UPLOAD_SPECS.banner.label}
            </Text>
            <TouchableOpacity
              style={styles.coverBox}
              onPress={() => handlePickMedia('banner')}
              disabled={saving || !isOwner}
            >
              {bannerUrl ? (
                <Image source={{ uri: bannerUrl }} style={styles.coverImg} />
              ) : (
                <Text style={styles.emptyPhotoText}>แตะเพื่ออัปโหลดรูปหน้าร้านจริง</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.uploadBtn, { marginTop: 10, alignSelf: 'flex-start' }, !isOwner && { opacity: 0.5 }]}
              onPress={() => handlePickMedia('banner')}
              disabled={saving || !isOwner}
            >
              <Text style={styles.uploadBtnText}>เปลี่ยนรูปหน้าร้าน</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}

      {/* ============================================================
          BOTTOM SHEET: EDIT OPERATING HOURS (Screenshot 14)
         ============================================================ */}
      <Modal
        visible={!!editingDay}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingDay(null)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditingDay(null)} />
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetTopBar}>
              <View style={{ width: 28 }} />
              <Text style={styles.sheetTitle}>แก้ไขเวลาให้บริการ</Text>
              <TouchableOpacity onPress={() => setEditingDay(null)} style={styles.sheetCloseBtn}>
                <Text style={styles.sheetCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.sheetDayHeading}>{editingDay?.label}</Text>

            <View style={styles.sheetToggleBox}>
              <Text style={styles.sheetToggleLabel}>ตั้งเวลาเปิด-ปิด</Text>
              <DumriSwitch value={editDayOpen} onValueChange={setEditDayOpen} />
            </View>

            {editDayOpen && (
              <View style={styles.timeFieldsStack}>
                <TimeSelectDropdown
                  inlineMode
                  label="เวลาเปิด (เลือกจากดรอปดาวน์ หรือพิมพ์เอง เช่น 07:35)"
                  title="เลือกเวลาเปิด"
                  value={editOpenTime}
                  onChange={setEditOpenTime}
                />
                <TimeSelectDropdown
                  inlineMode
                  label="เวลาปิด (เลือกจากดรอปดาวน์ หรือพิมพ์เอง เช่น 17:00)"
                  title="เลือกเวลาปิด"
                  value={editCloseTime}
                  onChange={setEditCloseTime}
                />
              </View>
            )}

            <TouchableOpacity
              style={styles.sheetSaveBtn}
              onPress={handleSaveDayHours}
              disabled={savingDay}
            >
              <Text style={styles.sheetSaveBtnText}>
                {savingDay ? 'กำลังบันทึก...' : 'บันทึก'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal: Bank & Sensitive KYC Change Request */}
      <Modal
        visible={bankKycModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!submittingKycReq) setBankKycModalVisible(false);
        }}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!submittingKycReq) setBankKycModalVisible(false);
            }}
          />
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad, maxHeight: '88%' }]}>
            <View style={styles.sheetTopBar}>
              <View style={{ width: 28 }} />
              <Text style={styles.sheetTitle}>คำขอเปลี่ยนตำแหน่งร้าน / บัญชีรับเงิน / KYC</Text>
              <TouchableOpacity
                onPress={() => {
                  if (!submittingKycReq) setBankKycModalVisible(false);
                }}
                style={styles.sheetCloseBtn}
              >
                <Text style={styles.sheetCloseText}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} scrollEnabled={!reqMapTouchActive}>
              <Text style={styles.helperText}>
                ตามมาตรฐานความปลอดภัย การย้ายที่อยู่/หมุด GPS ร้านค้า เปลี่ยนบัญชีธนาคาร หรือเปลี่ยนเบอร์โทรหลัก ต้องผ่านการตรวจสอบและอนุมัติจากแอดมินก่อนมีผลใช้งาน
              </Text>

              <Text style={[styles.formSectionTitle, { marginTop: 12 }]}>
                1. ที่อยู่และตำแหน่งปักหมุดร้านค้า (GPS)
              </Text>

              <Text style={styles.fieldLabel}>ที่อยู่ร้านค้า *</Text>
              <TextInput
                style={styles.textInput}
                value={reqAddressText}
                onChangeText={setReqAddressText}
                placeholder="บ้านเลขที่ ถนน ตำบล อำเภอ จังหวัด..."
              />

              <Text style={styles.fieldLabel}>จุดสังเกตหน้าร้าน (ช่วยให้แอดมินตรวจและไรเดอร์หาเจอง่าย)</Text>
              <TextInput
                style={styles.textInput}
                value={reqLocationLandmark}
                onChangeText={setReqLocationLandmark}
                placeholder="เช่น ติดเซเว่นตลาดศรีธาตุ ป้ายร้านสีเหลือง"
              />

              <View style={[styles.locationSummaryCard, { marginTop: 10 }]}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.locationSummaryTitle}>หมุด GPS ร้านที่ขอใช้</Text>
                  <Text style={styles.locationSummaryCoords}>
                    {reqShopLat !== null && reqShopLng !== null
                      ? `📍 ${reqShopLat.toFixed(5)}, ${reqShopLng.toFixed(5)}`
                      : 'ยังไม่ได้ปักหมุด'}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.locationChangeBtn}
                  onPress={() => setShowReqMapPicker((p) => !p)}
                >
                  <Text style={styles.locationChangeBtnText}>
                    {showReqMapPicker ? 'ซ่อนแผนที่ ▲' : '🗺️ ปักหมุดใหม่'}
                  </Text>
                </TouchableOpacity>
              </View>

              {showReqMapPicker && (
                <View style={[styles.locationEditorBox, { marginTop: 8 }]}>
                  <TouchableOpacity
                    style={styles.gpsOneShotBtn}
                    onPress={handleDetectReqShopGpsOnce}
                    disabled={fetchingShopGps}
                    activeOpacity={0.85}
                  >
                    {fetchingShopGps ? (
                      <ActivityIndicator size="small" color={MERCHANT_COLORS.navy} />
                    ) : (
                      <Text style={styles.gpsOneShotBtnText}>
                        📡 จับพิกัด GPS ปัจจุบันหน้าร้านใหม่
                      </Text>
                    )}
                  </TouchableOpacity>

                  <View
                    onTouchStart={() => setReqMapTouchActive(true)}
                    onTouchEnd={() => setReqMapTouchActive(false)}
                    onTouchCancel={() => setReqMapTouchActive(false)}
                  >
                    <CustomerGoogleMapPinPicker
                      lat={reqShopLat ?? shopLat ?? 16.4322}
                      lng={reqShopLng ?? shopLng ?? 103.2586}
                      addressLabel={reqPinnedResolvedAddr || reqAddressText || shopName || 'ตำแหน่งร้านค้าใหม่'}
                      height={230}
                      syncVersion={reqMapSyncVersion}
                      isRefreshingGps={fetchingShopGps}
                      pinLockedSubLabel="✓ ล็อกหมุดหน้าร้านแล้ว"
                      onRequestGpsRefresh={handleDetectReqShopGpsOnce}
                      onPinChange={(pin) => {
                        const nLat = Number(pin.lat.toFixed(6));
                        const nLng = Number(pin.lng.toFixed(6));
                        setReqShopLat(nLat);
                        setReqShopLng(nLng);
                        const bestAddr = pin.fullAddressText || pin.addressText;
                        const isCoordStr = /^\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*$/.test(String(bestAddr || ''));
                        if (bestAddr && !isCoordStr) {
                          setReqPinnedResolvedAddr(bestAddr);
                          setReqAddressText(bestAddr);
                        } else {
                          reverseGeocodeThai(nLat, nLng)
                            .then((geoAddr) => {
                              if (geoAddr && !/^ตำแหน่ง GPS\s*\(/i.test(geoAddr)) {
                                setReqPinnedResolvedAddr(geoAddr);
                                setReqAddressText(geoAddr);
                              }
                            })
                            .catch(() => {});
                        }
                      }}
                    />
                  </View>

                  {reqShopLat !== null && reqShopLng !== null && (
                    <View
                      style={{
                        marginTop: 8,
                        backgroundColor: '#F0FDF4',
                        borderWidth: 1,
                        borderColor: '#86EFAC',
                        borderRadius: 10,
                        padding: 10,
                        gap: 3,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#15803D' }}>
                        📍 พื้นที่ตามหมุดใหม่:{' '}
                        {formatResolvedThaiAreaLabel({
                          lat: reqShopLat,
                          lng: reqShopLng,
                          address: reqPinnedResolvedAddr || reqAddressText,
                        }) || `${reqShopLat.toFixed(5)}, ${reqShopLng.toFixed(5)}`}
                      </Text>
                      {reqPinnedResolvedAddr ? (
                        <Text style={{ fontSize: 11.5, color: '#334155' }}>
                          ที่อยู่ตามหมุด: {reqPinnedResolvedAddr}
                        </Text>
                      ) : null}
                    </View>
                  )}
                </View>
              )}

              <Text style={styles.fieldLabel}>รูปถ่ายหน้าร้านจริง ณ ตำแหน่งใหม่ (แนะนำเมื่อย้ายหมุดร้าน)</Text>
              {reqStorefrontPhoto ? (
                <View style={{ marginTop: 4, gap: 8 }}>
                  <Image
                    source={{ uri: reqStorefrontPhoto }}
                    style={{ width: '100%', height: 130, borderRadius: 10 }}
                    resizeMode="cover"
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity style={styles.uploadBtn} onPress={handlePickReqStorefrontPhoto}>
                      <Text style={styles.uploadBtnText}>เปลี่ยนรูปหน้าร้าน</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.locationChangeBtn, { justifyContent: 'center' }]}
                      onPress={() => setReqStorefrontPhoto(null)}
                    >
                      <Text style={styles.locationChangeBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={[styles.coverBox, { height: 84, marginTop: 4, paddingHorizontal: 12 }]}
                  onPress={handlePickReqStorefrontPhoto}
                >
                  <Text style={styles.emptyPhotoText}>🏪 แตะเพื่อแนบรูปหน้าร้านจริงประกอบการตรวจหมุด</Text>
                </TouchableOpacity>
              )}

              <Text style={[styles.formSectionTitle, { marginTop: 16 }]}>
                2. ข้อมูลเจ้าของร้านและบัญชีธนาคารรับเงินโอน
              </Text>

              <Text style={styles.fieldLabel}>ชื่อเจ้าของร้าน / ผู้ติดต่อ *</Text>
              <TextInput
                style={styles.textInput}
                value={reqOwnerName}
                onChangeText={setReqOwnerName}
                placeholder="ชื่อ-นามสกุลเจ้าของร้าน"
              />

              <Text style={styles.fieldLabel}>เบอร์โทรศัพท์หลัก *</Text>
              <TextInput
                style={styles.textInput}
                value={reqPhone}
                onChangeText={setReqPhone}
                keyboardType="phone-pad"
                placeholder="08xxxxxxxx"
              />

              <View style={{ marginTop: 12 }}>
                <BankSelectDropdown
                  inlineMode
                  label="ธนาคารสำหรับรับเงินโอน *"
                  value={reqBankName}
                  onSelect={(bank) => setReqBankName(bank.name)}
                />
              </View>

              <Text style={styles.fieldLabel}>เลขที่บัญชีธนาคาร (เฉพาะตัวเลข) *</Text>
              <TextInput
                style={styles.textInput}
                value={reqBankAccount}
                onChangeText={(t) => setReqBankAccount(t.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
                placeholder="กรอกเลขที่บัญชีธนาคาร"
              />

              <Text style={styles.fieldLabel}>ชื่อบัญชีธนาคาร (ตามหน้าสมุดบัญชีจริง) *</Text>
              <TextInput
                style={styles.textInput}
                value={reqBankAccountName}
                onChangeText={setReqBankAccountName}
                placeholder="ชื่อ-นามสกุล หรือนิติบุคคลตามสมุดบัญชี"
              />

              <Text style={styles.fieldLabel}>รูปถ่ายหน้าสมุดบัญชีธนาคารใหม่ (แนะนำเพื่อให้อนุมัติไว)</Text>
              {reqPassbookPhoto ? (
                <View style={{ marginTop: 4, gap: 8 }}>
                  <Image
                    source={{ uri: reqPassbookPhoto }}
                    style={{ width: '100%', height: 140, borderRadius: 10 }}
                    resizeMode="cover"
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity style={styles.uploadBtn} onPress={handlePickReqPassbookPhoto}>
                      <Text style={styles.uploadBtnText}>เปลี่ยนรูป</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.locationChangeBtn, { justifyContent: 'center' }]}
                      onPress={() => setReqPassbookPhoto(null)}
                    >
                      <Text style={styles.locationChangeBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.coverBox,
                    { height: 96, marginTop: 4, paddingHorizontal: 12 },
                  ]}
                  onPress={handlePickReqPassbookPhoto}
                >
                  <Text style={styles.emptyPhotoText}>📷 แตะเพื่อแนบรูปหน้าสมุดบัญชีธนาคาร</Text>
                </TouchableOpacity>
              )}

              <Text style={styles.fieldLabel}>เหตุผลที่ขอแก้ไข</Text>
              <TextInput
                style={styles.textInput}
                value={reqReason}
                onChangeText={setReqReason}
                placeholder="เช่น เปลี่ยนบัญชีรับเงินร้านค้าใหม่"
              />

              <TouchableOpacity
                style={[styles.sheetSaveBtn, { marginTop: 16 }, submittingKycReq && { opacity: 0.6 }]}
                onPress={handleSubmitBankKycRequest}
                disabled={submittingKycReq}
              >
                <Text style={styles.sheetSaveBtnText}>
                  {submittingKycReq ? 'กำลังส่งคำขอ...' : 'ส่งคำขอให้แอดมินอนุมัติ'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Preserved Modals */}
      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => setReportModalVisible(false)}
        reporterRole="merchant"
        reporterId={merchantId}
        reporterName={shopName || authProfile?.full_name || 'ร้านค้า DUMRI'}
        reporterPhone={phone || authProfile?.phone || ''}
        merchantId={merchantId}
        merchantName={shopName || authProfile?.full_name || 'ร้านค้า DUMRI'}
        addressText={addressText}
      />

      <MerchantPrinterPosModal
        visible={printerPosModalVisible}
        onClose={() => setPrinterPosModalVisible(false)}
        merchantId={merchantId}
        shopName={shopName || originalProfile?.shop_name || 'ร้านค้า DUMRI'}
        onSaved={async (nextCfg) => {
          if (!merchantId) return;
          const liveSt = await MerchantPrinterPosService.checkPrinterConnectionStatus(
            merchantId,
            nextCfg
          );
          setPrinterStatus(liveSt);
        }}
      />

      <AccountDeletionModal
        visible={deleteModalVisible}
        role="merchant"
        accountLabel={shopName || originalProfile?.shop_name || 'ร้านค้าของคุณ'}
        onClose={() => {
          if (!deletingStore) setDeleteModalVisible(false);
        }}
        onConfirmDelete={handleUnifiedDeleteMerchant}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? 38 : 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  backBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 22,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  headerTitle: {
    fontSize: 18,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 10,
    paddingBottom: 32,
  },
  listGroup: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  listRowTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  listRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '52%',
  },
  listRowHint: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSubtle,
  },
  listRowAccent: {
    fontSize: 13,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('700'),
  },
  rowChevron: {
    fontSize: 18,
    color: MERCHANT_COLORS.textSubtle,
  },
  groupSectionLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 8,
    ...makeFontStyle('700'),
  },
  // 7-Day Hours (Screenshot 13)
  immediateNoticeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: MERCHANT_COLORS.amberBg,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.amberBorder,
  },
  immediateNoticeIcon: {
    fontSize: 14,
    color: MERCHANT_COLORS.amber,
    ...makeFontStyle('800'),
  },
  immediateNoticeText: {
    fontSize: 12,
    color: '#92400E',
    ...makeFontStyle('600'),
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  dayName: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  dayTimeRange: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 4,
    ...makeFontStyle('600'),
  },
  // Bottom Sheet Day Editor (Screenshot 14)
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    paddingBottom: Platform.OS === 'ios' ? 32 : 22,
  },
  sheetTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  sheetCloseBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCloseText: {
    fontSize: 16,
    color: MERCHANT_COLORS.textMuted,
  },
  sheetDayHeading: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  sheetToggleBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  sheetToggleLabel: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  timeFieldsStack: {
    marginBottom: 8,
  },
  sheetSaveBtn: {
    marginTop: 8,
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 14,
    alignItems: 'center',
  },
  sheetSaveBtnText: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  // Form & Photos Sections
  formScrollContent: {
    padding: 12,
    paddingBottom: 36,
    gap: 12,
  },
  formCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 16,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  formSectionTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  helperText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  fieldLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    marginTop: 12,
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  textInput: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  readOnlyInput: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    color: MERCHANT_COLORS.textMuted,
  },
  switchHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modeChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    alignItems: 'center',
  },
  modeChipActive: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  modeChipText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  modeChipTextActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  primarySaveBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.md,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primarySaveBtnText: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  avatarPreview: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  coverBox: {
    marginTop: 10,
    width: '100%',
    height: 165,
    borderRadius: MERCHANT_RADIUS.md,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverImg: {
    width: '100%',
    height: '100%',
  },
  emptyPhotoText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
  },
  uploadBtn: {
    backgroundColor: MERCHANT_COLORS.navy,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  uploadBtnText: {
    fontSize: 13,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  locationSummaryCard: {
    marginTop: 14,
    padding: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  locationSummaryTitle: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  locationSummaryCoords: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    marginTop: 2,
    ...makeFontStyle('600'),
  },
  locationChangeBtn: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldDeep,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  locationChangeBtnText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  locationEditorBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: MERCHANT_RADIUS.md,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    backgroundColor: MERCHANT_COLORS.surface,
    gap: 8,
  },
  gpsOneShotBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsOneShotBtnText: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  locationEditorHint: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('500'),
  },
});
