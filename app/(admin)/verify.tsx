import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
  RefreshControl,
  Image,
  Modal,
  Share,
  TextInput,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../../src/lib/supabase';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { LaundryService, type LaundryOrder } from '../../src/services/laundryService';
import { useAuth } from '../../src/context/AuthContext';
import { showAlert } from '../../src/utils/alert';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import {
  AdminManagementService,
  getAdminSubRoleLabel,
} from '../../src/services/adminManagementService';
import { formatAdminAreaScope } from '../../src/constants/thaiGeography';
import { getDefaultAdminRoute, isAllowedAdminPathname } from '../../src/utils/adminRoleGuard';
import { switchModalSafely } from '../../src/utils/modalTransition';
import {
  SuperAdminZoneFilterBar,
  useSuperAdminZoneFilter,
} from '../../src/components/SuperAdminZoneFilterBar';
import { SuperAdminZoneFilterService } from '../../src/services/superAdminZoneFilterService';
import {
  AdminAttentionService,
  buildLaundrySlipSeenKey,
  type PendingPaymentItem,
  type PendingUserItem,
  type VerifyCategoryKey,
  type VerifySnapshot,
} from '../../src/services/adminAttentionService';
import {
  AdminNotificationService,
  type AdminNotificationType,
} from '../../src/services/adminNotificationService';
import { purgeDisqualifiedUser } from '../../src/services/registrationFilter';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';
import { ApplicationPrintModal, ApplicationPrintData } from '../../src/components/ApplicationPrintModal';
import { RiderRegistrationService } from '../../src/services/riderRegistrationService';
import {
  WithdrawalService,
  WithdrawalRequest,
} from '../../src/services/withdrawalService';
import {
  MerchantProfileService,
} from '../../src/services/merchantProfileService';
import {
  RiderProfileService,
} from '../../src/services/riderProfileService';
import {
  SystemExpenseService,
  type SystemFinancialSummary,
  type SystemExpenseItem,
} from '../../src/services/systemExpenseService';
import { PlatformFinanceService } from '../../src/services/platformFinanceService';
import { SystemExpenseEditorModal } from '../../src/components/SystemExpenseEditorModal';
import {
  computeSystemExpenseTotals,
  formatSignedBaht,
  isDateInExpensePeriod,
  isOrderCountedInRealizedSystemFinance,
  type SystemOperatingExpenseRecord,
} from '../../src/utils/systemExpenseRules';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import type {
  MerchantProfileChangeRequest,
  OwnerPersonalBankConfig,
  RiderProfileChangeRequest,
} from '../../src/types/database.types';

export type VerifyTab = VerifyCategoryKey | 'expenses';

/**
 * Guard any async admin action against hanging network/native calls so buttons
 * can never spin indefinitely on Android/iOS/Web.
 */
async function withActionTimeout<T>(
  promise: PromiseLike<T>,
  timeoutMs = 15000,
  timeoutMessage = 'การเชื่อมต่อเซิร์ฟเวอร์ใช้เวลานานเกินไป กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type PendingPayment = PendingPaymentItem;

type PendingUser = PendingUserItem;

function calculateMovedDistanceLabel(
  lat1?: number | null,
  lng1?: number | null,
  lat2?: number | null,
  lng2?: number | null
): string | null {
  const aLat = Number(lat1);
  const aLng = Number(lng1);
  const bLat = Number(lat2);
  const bLng = Number(lng2);
  if (
    !Number.isFinite(aLat) ||
    !Number.isFinite(aLng) ||
    !Number.isFinite(bLat) ||
    !Number.isFinite(bLng) ||
    aLat === 0 ||
    aLng === 0 ||
    bLat === 0 ||
    bLng === 0
  ) {
    return null;
  }
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * sinLng * sinLng;
  const meters = Math.round(R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
  if (meters < 5) return 'พิกัดเดิม (ขยับไม่เกิน 5 เมตร)';
  if (meters < 1000) return `ย้ายห่างจากหมุดเดิม ${meters.toLocaleString()} เมตร`;
  return `ย้ายห่างจากหมุดเดิม ${(meters / 1000).toFixed(2)} กม.`;
}

const VERIFY_TAB_TO_NOTIF_TYPE: Record<VerifyCategoryKey, AdminNotificationType> = {
  merchants: 'merchant_registration',
  riders: 'rider_registration',
  merchant_edits: 'merchant_change_request',
  rider_edits: 'rider_change_request',
  withdrawals: 'withdrawal_request',
  slips: 'payment_slip',
};

const RIDER_REJECT_REASON_PRESETS = [
  { label: 'รูปถ่ายใบขับขี่ไม่ชัดเจน / เบลอ', value: 'รูปถ่ายใบขับขี่ไม่ชัดเจน / เบลอ', icon: '📷' },
  { label: 'เลขประจำตัวประชาชนหรือใบขับขี่ไม่ถูกต้อง', value: 'เลขประจำตัวประชาชนหรือใบขับขี่ไม่ถูกต้อง', icon: '🪪' },
  { label: 'ข้อมูลบัญชีธนาคารไม่ตรงกับชื่อบัญชีที่ระบุ', value: 'ข้อมูลบัญชีธนาคารไม่ตรงกับชื่อบัญชีที่ระบุ', icon: '🏦' },
  { label: 'รูปถ่ายยานพาหนะหรือป้ายทะเบียนไม่ชัดเจน', value: 'รูปถ่ายยานพาหนะหรือป้ายทะเบียนไม่ชัดเจน', icon: '🛵' },
  { label: 'ข้อมูลที่อยู่หรือพื้นที่วิ่งงานไม่ครบถ้วน', value: 'ข้อมูลที่อยู่หรือพื้นที่วิ่งงานไม่ครบถ้วน', icon: '📍' },
  { label: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)', value: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)', icon: '🚫' },
];

const LAUNDRY_REJECT_REASON_PRESETS = [
  { label: 'รูปถ่ายหน้าร้านซักผ้า/ตู้ซัก-อบไม่ชัดเจน', value: 'รูปถ่ายหน้าร้านซักผ้า/ตู้ซัก-อบไม่ชัดเจน', icon: '🧺' },
  { label: 'พิกัดหมุดจุดซักไม่ตรงกับที่อยู่จริง', value: 'พิกัดหมุดจุดซักไม่ตรงกับที่อยู่จริง', icon: '📍' },
  { label: 'ข้อมูลขนาดถังซัก-อบหรือราคาหยอดตู้ไม่ครบถ้วน', value: 'ข้อมูลขนาดถังซัก-อบหรือราคาหยอดตู้ไม่ครบถ้วน', icon: '⚖️' },
  { label: 'รูปถ่ายบัตรประชาชนเจ้าของ/พาร์ทเนอร์ไม่ชัดเจน', value: 'รูปถ่ายบัตรประชาชนเจ้าของ/พาร์ทเนอร์ไม่ชัดเจน', icon: '🪪' },
  { label: 'ข้อมูลสมุดบัญชีธนาคารไม่ตรงกับชื่อบัญชีที่ระบุ', value: 'ข้อมูลสมุดบัญชีธนาคารไม่ตรงกับชื่อบัญชีที่ระบุ', icon: '🏦' },
  { label: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)', value: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)', icon: '🚫' },
];

const MERCHANT_REJECT_REASON_PRESETS = [
  { label: 'รูปถ่ายหน้าร้านไม่ชัดเจนหรือไม่ตรงกับชื่อร้าน', value: 'รูปถ่ายหน้าร้านไม่ชัดเจนหรือไม่ตรงกับชื่อร้าน', icon: '🏪' },
  { label: 'พิกัดหมุดที่ตั้งร้านค้าไม่ตรงกับที่อยู่จริง', value: 'พิกัดหมุดที่ตั้งร้านค้าไม่ตรงกับที่อยู่จริง', icon: '📍' },
  { label: 'รูปถ่ายบัตรประชาชนเจ้าของร้านไม่ชัดเจน', value: 'รูปถ่ายบัตรประชาชนเจ้าของร้านไม่ชัดเจน', icon: '🪪' },
  { label: 'ข้อมูลสมุดบัญชีธนาคารไม่ตรงกับชื่อบัญชีที่ระบุ', value: 'ข้อมูลสมุดบัญชีธนาคารไม่ตรงกับชื่อบัญชีที่ระบุ', icon: '🏦' },
  { label: 'ข้อมูลร้านหรือหมวดหมู่อาหารไม่ชัดเจน', value: 'ข้อมูลร้านหรือหมวดหมู่อาหารไม่ชัดเจน', icon: '📋' },
  { label: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)', value: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)', icon: '🚫' },
];

const MERCHANT_EDIT_REJECT_PRESETS = [
  { label: 'พิกัดหมุดใหม่ไม่ตรงกับที่อยู่ร้านจริง', value: 'พิกัดหมุดใหม่ไม่ตรงกับที่อยู่ร้านจริง', icon: '📍' },
  { label: 'รูปถ่ายหน้าร้านใหม่ไม่ชัดเจนหรือไม่เห็นป้ายร้าน', value: 'รูปถ่ายหน้าร้านใหม่ไม่ชัดเจนหรือไม่เห็นป้ายร้าน', icon: '🏪' },
  { label: 'ข้อมูลสมุดบัญชีธนาคารไม่ตรงกับชื่อผู้ถือบัญชี', value: 'ข้อมูลสมุดบัญชีธนาคารไม่ตรงกับชื่อผู้ถือบัญชี', icon: '🏦' },
  { label: 'เอกสารภาพถ่ายสมุดบัญชีหรือบัตรประชาชนเบลอ/ไม่ชัดเจน', value: 'เอกสารภาพถ่ายสมุดบัญชีหรือบัตรประชาชนเบลอ/ไม่ชัดเจน', icon: '🪪' },
  { label: 'ข้อมูลที่ขอแก้ไขไม่ครบถ้วน กรุณาระบุรายละเอียดเพิ่ม', value: 'ข้อมูลที่ขอแก้ไขไม่ครบถ้วน กรุณาระบุรายละเอียดเพิ่ม', icon: '📝' },
];

const RIDER_EDIT_REJECT_PRESETS = [
  { label: 'รูปถ่ายรถใหม่ไม่เห็นป้ายทะเบียนชัดเจน', value: 'รูปถ่ายรถใหม่ไม่เห็นป้ายทะเบียนชัดเจน', icon: '🛵' },
  { label: 'รูปถ่ายใบขับขี่ไม่ชัดเจนหรือหมดอายุ', value: 'รูปถ่ายใบขับขี่ไม่ชัดเจนหรือหมดอายุ', icon: '🪪' },
  { label: 'ข้อมูลยี่ห้อ/รุ่น/สีรถไม่ตรงกับรูปถ่ายจริง', value: 'ข้อมูลยี่ห้อ/รุ่น/สีรถไม่ตรงกับรูปถ่ายจริง', icon: '🚗' },
  { label: 'เลขบัญชีธนาคารไม่ตรงกับชื่อไรเดอร์', value: 'เลขบัญชีธนาคารไม่ตรงกับชื่อไรเดอร์', icon: '🏦' },
  { label: 'หลักฐานประกอบการแก้ไขไม่ครบถ้วน กรุณาแนบใหม่', value: 'หลักฐานประกอบการแก้ไขไม่ครบถ้วน กรุณาแนบใหม่', icon: '📝' },
];

export default function AdminVerifyScreen() {
  const router = useRouter();
  const { adminAccess, signOut } = useAuth();
  const params = useLocalSearchParams<{ tab?: string; category?: string }>();
  const requestedTab = params.tab || params.category;
  const [zoneFilter, setZoneFilter] = useSuperAdminZoneFilter();
  const sheetBottomPad = useSafeSheetPadding(16);
  const zoneFilterKey =
    zoneFilter.mode === 'all'
      ? 'all'
      : zoneFilter.mode === 'province'
        ? `p:${zoneFilter.province_code}`
        : `d:${zoneFilter.district_code}`;

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const isInvestorUser = adminAccess?.sub_role === 'investor';
  const canVerifyEntities = AdminManagementService.hasCapability(adminAccess, 'verify_entities');
  const canSeeEditRequests = canVerifyEntities && !isInvestorUser;
  const canSeeSlips = AdminManagementService.hasCapability(adminAccess, 'verify_payments');
  const canDisqualifyApps = canVerifyEntities;
  const isOwnHomeRoute = getDefaultAdminRoute(adminAccess) === '/(admin)/verify';
  const canApproveWithdrawals = AdminManagementService.hasCapability(
    adminAccess,
    'approve_withdrawals'
  );
  const canViewLedger = AdminManagementService.hasCapability(adminAccess, 'view_ledger');

  const fallbackVerifyTab: VerifyTab = canVerifyEntities
    ? 'merchants'
    : canSeeSlips
    ? 'slips'
    : canApproveWithdrawals
    ? 'withdrawals'
    : canViewLedger
    ? 'expenses'
    : 'merchants';

  // Determine initial tab from query parameter (supports ?tab=expenses)
  const parseTabParam = (rawTab?: string): VerifyTab => {
    if (rawTab === 'merchants' && canVerifyEntities) return 'merchants';
    if (rawTab === 'riders' && canVerifyEntities) return 'riders';
    if (rawTab === 'merchant_edits' && canSeeEditRequests) return 'merchant_edits';
    if (rawTab === 'rider_edits' && canSeeEditRequests) return 'rider_edits';
    if (rawTab === 'withdrawals' && canApproveWithdrawals) return 'withdrawals';
    if (rawTab === 'expenses' && canViewLedger) return 'expenses';
    if (rawTab === 'slips' && canSeeSlips) return 'slips';
    if (rawTab === 'users' && canVerifyEntities) return 'merchants';
    return fallbackVerifyTab;
  };

  const resolveInitialTab = (): VerifyTab => parseTabParam(requestedTab);

  const [activeTab, setActiveTab] = useState<VerifyTab>(resolveInitialTab());
  const [pendingPayments, setPendingPayments] = useState<PendingPayment[]>([]);
  const [pendingLaundrySlips, setPendingLaundrySlips] = useState<LaundryOrder[]>([]);
  const [pendingUsers, setPendingUsers] = useState<PendingUser[]>([]);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [completedWithdrawals, setCompletedWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [withdrawalSubView, setWithdrawalSubView] = useState<'pending' | 'completed'>('pending');
  const [ownerBank, setOwnerBank] = useState<OwnerPersonalBankConfig | null>(null);
  const [pendingMerchantEdits, setPendingMerchantEdits] = useState<MerchantProfileChangeRequest[]>([]);
  const [pendingRiderEdits, setPendingRiderEdits] = useState<RiderProfileChangeRequest[]>([]);
  const [verifySnapshot, setVerifySnapshot] = useState<VerifySnapshot | null>(null);
  const [isScreenFocused, setIsScreenFocused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingId, setProcessingId] = useState<string | number | null>(null);
  const isVerifyingActionRef = React.useRef(false);
  const hasLoadedSnapshotRef = React.useRef(false);
  const lastLoadedScopeKeyRef = React.useRef<string | null>(null);
  const laundryLoadedRef = React.useRef(false);
  const activeTabRef = React.useRef<VerifyTab>(activeTab);
  activeTabRef.current = activeTab;
  const [loadingPayoutSlipId, setLoadingPayoutSlipId] = useState<string | null>(null);

  // Transfer reference text map & uploaded transfer slip map for withdrawal approval
  const [transferRefs, setTransferRefs] = useState<Record<string, string>>({});
  const [transferSlips, setTransferSlips] = useState<Record<string, string>>({});

  // Merchant edit rejection modal state
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [selectedEditForReject, setSelectedEditForReject] = useState<MerchantProfileChangeRequest | null>(null);
  const [rejectionReasonText, setRejectionReasonText] = useState('');

  // Rider edit rejection modal state
  const [riderRejectModalVisible, setRiderRejectModalVisible] = useState(false);
  const [selectedRiderEditForReject, setSelectedRiderEditForReject] = useState<RiderProfileChangeRequest | null>(null);
  const [riderRejectionReasonText, setRiderRejectionReasonText] = useState('');

  // Detailed Audit Modal (ดูข้อมูลที่ส่งมาทั้งหมดอย่างละเอียด)
  const [selectedUserForAudit, setSelectedUserForAudit] = useState<PendingUser | null>(null);
  const [auditModalVisible, setAuditModalVisible] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [resumeAuditAfterPrint, setResumeAuditAfterPrint] = useState(false);
  const [printData, setPrintData] = useState<ApplicationPrintData | null>(null);

  const handleOpenPrintFromAudit = (u: PendingUser | null) => {
    if (!u) return;
    const isRider = u.role === 'rider';
    const rProf = u.rider_profile || {};
    const mProf = u.merchant_profile || {};
    const resolvedBankName = (
      (isRider ? rProf?.bank_name : mProf?.bank_name) ||
      u.bank_name ||
      u.bank ||
      '-'
    );
    const resolvedBankAcc = (
      (isRider ? rProf?.bank_account : mProf?.bank_account) ||
      u.bank_account ||
      '-'
    );
    const resolvedBankHolder = (
      (isRider ? rProf?.bank_account_name : mProf?.bank_account_name) ||
      u.bank_account_name ||
      u.contract?.bank_account_holder ||
      '-'
    );
    const pData: ApplicationPrintData = {
      applicationId: `APP-${u.role === 'rider' ? 'R' : 'M'}${u.user_id.toString().padStart(5, '0')}`,
      role: isRider ? 'rider' : 'merchant',
      fullName: u.full_name,
      phone: u.phone,
      email: u.email || '',
      nationalId: u.national_id || u.id_card || rProf?.national_id || mProf?.national_id || '',
      submittedAt: u.created_at || new Date().toISOString(),
      shopName: mProf?.shop_name || u.title || '',
      category: mProf?.category || '',
      address: mProf?.address_text || u.detected_address || '',
      prepTimeMinutes: mProf?.prep_time_min || 15,
      vehicleType: (u.vehicle_type as any) || (rProf?.vehicle_type as any) || 'motorcycle',
      motorcycleModel: u.motorcycle_model || rProf?.motorcycle_model || u.vehicle_model || '',
      motorcyclePlate: u.motorcycle_plate || rProf?.motorcycle_plate || u.vehicle_plate || '',
      motorcycleLicenseNo: u.motorcycle_license_no || rProf?.motorcycle_license_no || u.license_no || '',
      carModel: u.car_model || rProf?.car_model || '',
      carPlate: u.car_plate || rProf?.car_plate || '',
      carLicenseNo: u.car_license_no || rProf?.car_license_no || '',
      bankName: resolvedBankName,
      bankAccountNo: resolvedBankAcc,
      bankAccountName: resolvedBankHolder,
      idCardPhotoUrl: u.id_card_photo_url || rProf?.id_card_photo_url || mProf?.id_card_photo_url || null,
      passbookPhotoUrl: u.passbook_photo_url || rProf?.passbook_photo_url || mProf?.passbook_photo_url || null,
      driverLicensePhotoUrl: u.driver_license_photo_url || rProf?.driver_license_photo_url || null,
      motorcycleLicensePhotoUrl: u.motorcycle_license_photo_url || rProf?.motorcycle_license_photo_url || null,
      carLicensePhotoUrl: u.car_license_photo_url || rProf?.car_license_photo_url || null,
      vehiclePhotoUrl: u.vehicle_photo_url || rProf?.vehicle_photo_url || null,
      motorcyclePhotoUrl: u.motorcycle_photo_url || rProf?.motorcycle_photo_url || null,
      carPhotoUrl: u.car_photo_url || rProf?.car_photo_url || null,
      storefrontPhotoUrl: u.storefront_image_url || mProf?.storefront_image_url || null,
      status: u.status,
      approvedBy: adminAccess ? getAdminSubRoleLabel(adminAccess.sub_role) : 'เจ้าหน้าที่ตรวจสอบ DUMRI',
      approvedAt: new Date().toISOString(),
    };
    setPrintData(pData);
    if (auditModalVisible) {
      setResumeAuditAfterPrint(true);
      switchModalSafely(
        () => setAuditModalVisible(false),
        () => setShowPrintModal(true)
      );
    } else {
      setResumeAuditAfterPrint(false);
      setShowPrintModal(true);
    }
  };

  // User application rejection modal state (ทั้งร้านค้าและไรเดอร์)
  const [userRejectModalVisible, setUserRejectModalVisible] = useState(false);
  const [targetUserForReject, setTargetUserForReject] = useState<PendingUser | null>(null);
  const [userRejectionReason, setUserRejectionReason] = useState('');
  const [presetDropdownOpen, setPresetDropdownOpen] = useState(false);

  // Fullscreen Photo Modal
  const [fullscreenPhotoUrl, setFullscreenPhotoUrl] = useState<string | null>(null);
  const [fullscreenPhotoTitle, setFullscreenPhotoTitle] = useState<string>('');
  const [photoModalVisible, setPhotoModalVisible] = useState(false);
  const [expensePeriod, setExpensePeriod] = useState<'today' | '7days' | 'month' | 'all'>('all');
  const [financialSummary, setFinancialSummary] = useState<SystemFinancialSummary | null>(null);
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [loadingLaundrySlips, setLoadingLaundrySlips] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [targetEmail, setTargetEmail] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [expenseEditorVisible, setExpenseEditorVisible] = useState(false);
  const [editingExpense, setEditingExpense] = useState<SystemOperatingExpenseRecord | null>(null);
  const [expenseSourceFilter, setExpenseSourceFilter] = useState<'all' | 'manual_operating' | 'auto'>('all');
  const [deletingExpenseId, setDeletingExpenseId] = useState<number | null>(null);

  const fetchReconciledExpensesSummary = useCallback(
    async (
      targetPeriod: 'today' | '7days' | 'month' | 'all'
    ): Promise<SystemFinancialSummary> => {
      const toBangkokYmd = (iso?: string | null): string => {
        const ms = iso ? new Date(iso).getTime() : NaN;
        if (!Number.isFinite(ms)) return '';
        const shifted = new Date(ms + 7 * 3600 * 1000);
        const y = shifted.getUTCFullYear();
        const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
        const d = String(shifted.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      };

      const [baseSummary, vatPolicy, ordersRes, claimsRes, completedWdRows] = await Promise.all([
        SystemExpenseService.getRealSystemExpenses(targetPeriod),
        PlatformFinanceService.getVatPolicy(),
        supabase
          .from('orders')
          .select(
            'id, status, service_type, delivery_mode, payment_method, payment_status, gp_excluded, gp_exclusion_reason, subtotal, delivery_fee, platform_fee, merchant_platform_fee, gp_percent, gp_amount, merchant_payout, rider_payout, delivered_at, placed_at'
          )
          .eq('status', 'delivered')
          .limit(5000),
        supabase
          .from('platform_claim_payouts')
          .select('*')
          .eq('status', 'credited')
          .limit(2000),
        WithdrawalService.getAllRequests({ status: 'completed' }, { signSlips: false }).catch(
          () => null
        ),
      ]);

      if (ordersRes.error) {
        return baseSummary;
      }

      const nowDate = new Date();
      const validOrders = (ordersRes.data || []).filter((o: any) => {
        if (!isOrderCountedInRealizedSystemFinance(o)) return false;
        const ymd = toBangkokYmd(o.delivered_at || o.placed_at);
        return ymd ? isDateInExpensePeriod(ymd, targetPeriod, nowDate) : targetPeriod === 'all';
      });

      let riderPayouts = 0;
      let merchantPayouts = 0;
      let gpRevenue = 0;
      let customerFees = 0;
      let merchantFees = 0;

      validOrders.forEach((o: any) => {
        const isPickup = o.delivery_mode === 'pickup';
        const isRide = o.service_type === 'ride';
        const sub = isRide ? 0 : Math.max(0, Number(o.subtotal) || 0);
        const gpPct =
          o.gp_percent !== null && o.gp_percent !== undefined
            ? Number(o.gp_percent)
            : isRide
              ? 0
              : 5;
        const gp =
          o.gp_amount !== null && o.gp_amount !== undefined
            ? Math.max(0, Number(o.gp_amount) || 0)
            : Number(((sub * gpPct) / 100).toFixed(2));
        const cFee =
          o.platform_fee !== null && o.platform_fee !== undefined
            ? Math.max(0, Number(o.platform_fee) || 0)
            : 0;
        const mFee = isRide
          ? 0
          : o.merchant_platform_fee !== null && o.merchant_platform_fee !== undefined
            ? Math.max(0, Number(o.merchant_platform_fee) || 0)
            : 0;
        const mPay = isRide
          ? 0
          : o.merchant_payout !== null && o.merchant_payout !== undefined
            ? Math.max(0, Number(o.merchant_payout) || 0)
            : Math.max(0, Number((sub - gp - mFee).toFixed(2)));
        const rPay = isPickup
          ? 0
          : o.rider_payout !== null && o.rider_payout !== undefined
            ? Math.max(0, Number(o.rider_payout) || 0)
            : Math.max(0, Number(o.delivery_fee) || 0);

        riderPayouts += rPay;
        merchantPayouts += mPay;
        gpRevenue += gp;
        customerFees += cFee;
        merchantFees += mFee;
      });

      const periodOpEx = (baseSummary.items || [])
        .filter((it) => it.source === 'manual_operating' && it.rawOperatingRecord)
        .map((it) => it.rawOperatingRecord!)
        .filter((e) => isDateInExpensePeriod(String(e.expense_date || ''), targetPeriod, nowDate));

      let claimsLossTotal = 0;
      if (!claimsRes.error && Array.isArray(claimsRes.data)) {
        claimsRes.data.forEach((c: any) => {
          const ymd = toBangkokYmd(c.credited_at || c.paid_at || c.created_at);
          if (!ymd || isDateInExpensePeriod(ymd, targetPeriod, nowDate)) {
            claimsLossTotal += Math.max(
              0,
              Number(c.platform_absorbed_amount ?? c.payout_amount ?? c.amount) || 0
            );
          }
        });
      }

      let withdrawalsPaid = baseSummary.totalWithdrawalsPaid || 0;
      if (Array.isArray(completedWdRows)) {
        withdrawalsPaid = completedWdRows
          .filter((w) => {
            const ymd = toBangkokYmd(w.completed_at || w.created_at);
            return !ymd || isDateInExpensePeriod(ymd, targetPeriod, nowDate);
          })
          .reduce((sum, w) => sum + Math.max(0, Number(w.amount) || 0), 0);
      }

      const reconciled = computeSystemExpenseTotals({
        riderPayouts,
        merchantPayouts,
        withdrawalsPaid,
        platformRevenue: gpRevenue + customerFees + merchantFees,
        gpRevenue,
        customerFees,
        merchantFees,
        operatingExpenses: periodOpEx,
        vatMode: vatPolicy.vat_mode,
        vatRatePercent: vatPolicy.vat_rate_percent,
        claimsLossTotal,
      });

      return {
        ...baseSummary,
        ...reconciled,
        totalCompletedOrders: validOrders.length,
      } as SystemFinancialSummary;
    },
    []
  );

  const reloadExpenses = useCallback(
    async (targetPeriod: 'today' | '7days' | 'month' | 'all' = expensePeriod) => {
      setLoadingExpenses(true);
      try {
        const s = await fetchReconciledExpensesSummary(targetPeriod);
        setFinancialSummary(s);
      } finally {
        setLoadingExpenses(false);
      }
    },
    [expensePeriod, fetchReconciledExpensesSummary]
  );

  const openCreateExpenseModal = useCallback(() => {
    setEditingExpense(null);
    setExpenseEditorVisible(true);
  }, []);

  const openEditExpenseModal = useCallback((record: SystemOperatingExpenseRecord) => {
    setEditingExpense(record);
    setExpenseEditorVisible(true);
  }, []);

  const handleDeleteOperatingExpense = useCallback(
    (item: SystemExpenseItem) => {
      if (!item.dbId || deletingExpenseId === item.dbId) return;
      const runDelete = async () => {
        try {
          setDeletingExpenseId(item.dbId!);
          await SystemExpenseService.deleteOperatingExpense(item.dbId!);
          await reloadExpenses(expensePeriod);
          showAlert('ลบรายการแล้ว 🗑️', `ลบรายจ่าย "${item.title}" เรียบร้อยแล้ว`);
        } catch (err: any) {
          showAlert('ลบรายการไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
        } finally {
          setDeletingExpenseId(null);
        }
      };

      const msg = `ต้องการลบรายการ "${item.title}" (-฿${Number(item.amount || 0).toFixed(2)}) ใช่หรือไม่?`;
      if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.confirm === 'function') {
        if (window.confirm(msg)) {
          runDelete();
        }
        return;
      }
      showAlert('ยืนยันการลบรายจ่ายระบบ', msg, [
        { text: 'ยกเลิก', style: 'cancel' },
        { text: 'ลบถาวร', style: 'destructive', onPress: () => runDelete() },
      ]);
    },
    [deletingExpenseId, expensePeriod, reloadExpenses]
  );

  const generateFinancialReportText = useCallback(() => {
    const periodLabels: Record<string, string> = {
      today: 'วันนี้',
      '7days': '7 วันล่าสุด',
      month: 'เดือนนี้',
      all: 'ทั้งหมด',
    };
    const pLabel = periodLabels[expensePeriod] || 'ทั้งหมด';
    const dateStr = new Date().toLocaleDateString('th-TH', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const s = financialSummary;
    const lines = [
      `==================================================`,
      `📄 รายงานบัญชีรายจ่ายและงบดุลระบบ (DUMRI FINANCIAL AUDIT)`,
      `==================================================`,
      `ช่วงเวลา: ${pLabel}`,
      `วันที่ออกรายงาน: ${dateStr}`,
      `ส่งถึงฝ่ายบัญชี: ${targetEmail}`,
      ``,
      `--- [ 1. สรุปภาพรวมทางการเงิน (Overview) ] ---`,
      `• รวมรายได้ระบบทั้งหมด (Gross Platform Revenue): ฿${(s?.totalPlatformRevenue ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      `  - รายได้ค่า GP ร้านค้า: ฿${(s?.totalGpRevenue ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      `  - รายได้ค่าบริการระบบจากลูกค้า (฿2/บิล): ฿${(s?.totalCustomerPlatformFees ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      `  - รายได้ค่าบริการระบบจากร้านค้า (ขั้นบันได): ฿${(s?.totalMerchantPlatformFees ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      ``,
      `--- [ 2. สรุปรายจ่ายที่ระบบต้องโอนจ่าย (Operating Expenses) ] ---`,
      `• รวมรายจ่ายระบบทั้งหมด: ฿${(s?.totalSystemExpenses ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      `  - ยอดโอนจ่ายค่ารอบไรเดอร์ (100% ไม่หัก GP): ฿${(s?.totalRiderPayouts ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      `  - ยอดโอนจ่ายค่าอาหารให้ร้านค้า (หลังหัก GP): ฿${(s?.totalMerchantPayouts ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      `  - ยอดเงินโอนจ่ายตามคำขอถอนเงิน On-Demand: ฿${(s?.totalWithdrawalsPaid ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      `  - ต้นทุนระบบที่บันทึกจริง (เงินเดือน / Cloud / Maps / Store / OTP / อื่นๆ): ฿${(s?.totalOperatingBilledCosts ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
      ``,
      `--- [ 3. กำไร/งบดุลสุทธิ (Net Operating Balance) ] ---`,
      `• ยอดคงเหลือสุทธิ (Net Balance): ${formatSignedBaht(s?.netOperatingBalance ?? 0)}`,
      `• จำนวนออเดอร์ที่จัดส่งสำเร็จทั้งหมด: ${s?.totalCompletedOrders ?? 0} รายการ`,
      `==================================================`,
    ];

    if (s?.items && s.items.length > 0) {
      lines.push(``);
      lines.push(`--- [ 4. รายการค่าใช้จ่ายแจกแจง (${s.items.length} รายการล่าสุด) ] ---`);
      s.items.slice(0, 15).forEach((it, idx) => {
        lines.push(`${idx + 1}. [${it.categoryLabel || it.category}] ${it.title}: -฿${Number(it.amount || 0).toFixed(2)} (${it.timestamp?.slice(0, 10) || '-'} • ${it.statusLabel || it.status})`);
      });
      if (s.items.length > 15) {
        lines.push(`... และรายการอื่นๆ อีก ${s.items.length - 15} รายการ`);
      }
    }

    return lines.join('\n');
  }, [expensePeriod, financialSummary, targetEmail]);

  const handleSendEmailReport = useCallback(async () => {
    if (!targetEmail.trim() || !targetEmail.includes('@')) {
      showAlert('อีเมลไม่ถูกต้อง', 'กรุณาระบุที่อยู่อีเมลผู้รับที่ถูกต้อง เช่น accounting@dumri.app');
      return;
    }

    setSendingEmail(true);
    try {
      const reportText = generateFinancialReportText();
      const subject = encodeURIComponent(`[DUMRI] รายงานบัญชีรายจ่ายระบบ (${expensePeriod}) - ${new Date().toLocaleDateString('th-TH')}`);
      const body = encodeURIComponent(reportText);
      const mailtoUrl = `mailto:${targetEmail.trim()}?subject=${subject}&body=${body}`;

      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.open(mailtoUrl, '_blank', 'noopener,noreferrer');
      } else {
        await Linking.openURL(mailtoUrl);
      }

      showAlert(
        'เปิดโปรแกรมส่งอีเมลเรียบร้อย 📧',
        `ระบบได้เตรียมเนื้อหารายงานบัญชีและงบดุลของ Dumri ครบถ้วน พร้อมส่งไปยังอีเมล:\n${targetEmail.trim()}\n\nคุณสามารถตรวจสอบและกด "ส่ง (Send)" ในโปรแกรมอีเมลได้ทันทีครับ`
      );
      setShowExportModal(false);
    } catch (err: any) {
      showAlert('แจ้งเตือน', `ไม่สามารถเปิดโปรแกรมอีเมลได้โดยตรง: ${err?.message || ''}\n\nคุณสามารถใช้ปุ่ม "ดาวน์โหลดไฟล์ CSV" หรือ "คัดลอกข้อความ" แทนได้ครับ`);
    } finally {
      setSendingEmail(false);
    }
  }, [expensePeriod, generateFinancialReportText, targetEmail]);

  const handleDownloadCsvReport = useCallback(async () => {
    const s = financialSummary;
    const lines = [
      '\uFEFF"รายงานบัญชีรายจ่ายและงบดุลระบบ (DUMRI FINANCIAL AUDIT)"',
      `"ช่วงเวลา","${expensePeriod}"`,
      `"วันที่ออกรายงาน","${new Date().toLocaleString('th-TH')}"`,
      `"อีเมลผู้รับ","${targetEmail}"`,
      '',
      '"หมวดหมู่การเงิน","จำนวนเงิน (บาท)","รายละเอียด"',
      `"รวมรายได้ระบบ (Gross Revenue)",${s?.totalPlatformRevenue ?? 0},"GP + ค่าบริการระบบ"`,
      `"รายได้ GP ร้านค้า",${s?.totalGpRevenue ?? 0},"หักตามระดับ Tier ร้านค้า"`,
      `"ค่าบริการระบบจากลูกค้า",${s?.totalCustomerPlatformFees ?? 0},"฿2 ต่อออเดอร์"`,
      `"ค่าบริการระบบจากร้านค้า",${s?.totalMerchantPlatformFees ?? 0},"ขั้นบันไดตามยอดอาหาร"`,
      `"รวมรายจ่ายระบบทั้งหมด",${s?.totalSystemExpenses ?? 0},"ไรเดอร์ + ร้านค้า + ต้นทุน"`,
      `"ค่ารอบไรเดอร์ (100%)",${s?.totalRiderPayouts ?? 0},"รับเต็มไม่หัก GP"`,
      `"เงินค่าอาหารร้านค้า",${s?.totalMerchantPayouts ?? 0},"โอนเข้ากระเป๋าร้านค้า"`,
      `"เงินที่โอนจ่ายตามคำขอถอน",${s?.totalWithdrawalsPaid ?? 0},"โอน On-Demand"`,
      `"ต้นทุนระบบ (เงินเดือน / Cloud / Maps / Store / OTP / อื่นๆ)",${s?.totalOperatingBilledCosts ?? 0},"รายจ่ายจริงที่บันทึกในระบบ"`,
      `"กำไรสุทธิคงเหลือ (Net Balance)",${s?.netOperatingBalance ?? 0},"รายได้หลังหักค่าใช้จ่ายทั้งหมด"`,
      `"จำนวนออเดอร์สำเร็จทั้งหมด",${s?.totalCompletedOrders ?? 0},"บิล"`,
      '',
      '"รายการแจกแจงรายจ่าย","ประเภท","จำนวนเงิน (บาท)","วันที่","สถานะ","เลขอ้างอิง"',
    ];

    if (s?.items) {
      s.items.forEach((it) => {
        lines.push(`"${it.title.replace(/"/g, '""')}","${it.categoryLabel || it.category}",${Number(it.amount || 0).toFixed(2)},"${it.timestamp?.slice(0, 10) || '-'}","${it.statusLabel || it.status}","${it.orderNo || it.recipientName || it.id || '-'}"`);
      });
    }

    const csvContent = lines.join('\n');
    const fileName = `dumri_financial_audit_${expensePeriod}_${new Date().toISOString().slice(0, 10)}.csv`;

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showAlert('ดาวน์โหลดสำเร็จ 📥', `ไฟล์ CSV รายงานบัญชีถูกดาวน์โหลดลงเครื่องเรียบร้อยแล้วครับ\n(dumri_financial_audit_${expensePeriod}.csv)`);
    } else {
      try {
        await Share.share({
          title: fileName,
          message: csvContent,
        });
      } catch (err: any) {
        showAlert('ไม่สามารถแชร์ไฟล์ CSV ได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      }
    }
  }, [expensePeriod, financialSummary, targetEmail]);

  const handleCopyReportToClipboard = useCallback(async () => {
    const reportText = generateFinancialReportText();
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(reportText);
      showAlert('คัดลอกสำเร็จ 📋', 'คัดลอกเนื้อหารายงานบัญชีทั้งหมดลง Clipboard เรียบร้อย สามารถนำไปวาง (Paste) ใน Line หรือ Email ได้ทันทีครับ');
    } else {
      try {
        await Share.share({
          title: 'รายงานบัญชีรายจ่ายและงบดุลระบบ DUMRI',
          message: reportText,
        });
      } catch (err: any) {
        showAlert('ไม่สามารถแชร์รายงานได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      }
    }
  }, [generateFinancialReportText]);

  useEffect(() => {
    if (adminAccess && !canVerifyEntities && !canApproveWithdrawals && !canSeeSlips && !canViewLedger) {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  }, [adminAccess, canVerifyEntities, canApproveWithdrawals, canSeeSlips, canViewLedger, router]);

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(parseTabParam(requestedTab));
      return;
    }
    if (!canVerifyEntities && (activeTab === 'merchants' || activeTab === 'riders')) {
      setActiveTab(fallbackVerifyTab);
    }
  }, [
    requestedTab,
    canVerifyEntities,
    canApproveWithdrawals,
    canSeeSlips,
    canSeeEditRequests,
    canViewLedger,
    fallbackVerifyTab,
    activeTab,
  ]);

  const skipInitialFocusKeyRef = React.useRef<string | null>(null);
  const adminScopeKey = `${adminAccess?.user_id || ''}|${adminAccess?.sub_role || ''}|${adminAccess?.is_active ? '1' : '0'}|${zoneFilterKey}`;

  useEffect(() => {
    skipInitialFocusKeyRef.current = adminScopeKey;
    if (lastLoadedScopeKeyRef.current !== adminScopeKey) {
      hasLoadedSnapshotRef.current = false;
      laundryLoadedRef.current = false;
    }
    loadData();
  }, [
    adminAccess?.user_id,
    adminAccess?.sub_role,
    adminAccess?.is_active,
    zoneFilterKey,
  ]);

  useEffect(() => {
    if (!canSeeSlips || activeTab !== 'slips') return;
    let cancelled = false;
    setLoadingLaundrySlips(true);
    LaundryService.adminListPendingPayments()
      .then((rows) => {
        if (!cancelled) {
          laundryLoadedRef.current = true;
          setPendingLaundrySlips(Array.isArray(rows) ? rows : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          laundryLoadedRef.current = true;
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingLaundrySlips(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, canSeeSlips, adminScopeKey]);

  useEffect(() => {
    if (!canViewLedger || activeTab !== 'expenses') return;
    void reloadExpenses(expensePeriod);
  }, [activeTab, canViewLedger, expensePeriod, reloadExpenses]);

  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      if (skipInitialFocusKeyRef.current === adminScopeKey) {
        skipInitialFocusKeyRef.current = null;
      } else {
        loadData();
      }
      return () => {
        setIsScreenFocused(false);
      };
    }, [
      adminAccess?.user_id,
      adminAccess?.sub_role,
      adminAccess?.is_active,
      (adminAccess?.area_scope?.province_codes || []).join(','),
      (adminAccess?.area_scope?.district_codes || []).join(','),
      zoneFilterKey,
    ])
  );

  useEffect(() => {
    const unsubNotifs = AdminNotificationService.subscribe(() => {
      loadData();
    });
    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      loadData();
    });
    return () => {
      unsubNotifs();
      unsubWithdrawals();
    };
  }, [
    adminAccess?.user_id,
    adminAccess?.sub_role,
    adminAccess?.is_active,
    (adminAccess?.area_scope?.province_codes || []).join(','),
    (adminAccess?.area_scope?.district_codes || []).join(','),
    zoneFilterKey,
  ]);

  useEffect(() => {
    if (!isScreenFocused) return;
    if (loading || !verifySnapshot || !adminAccess) return;
    let cancelled = false;

    const markActiveTabRead = async () => {
      try {
        const effectiveZoneFilter =
          adminAccess.sub_role === 'super_admin'
            ? await SuperAdminZoneFilterService.getFilter()
            : null;
        if (cancelled) return;

        // Auto-clear lingering unseen total if there are 0 pending items anywhere in the verify queues
        if (verifySnapshot.totalPending === 0 && verifySnapshot.unseenTotal > 0) {
          await AdminAttentionService.markAllVerifySeen(adminAccess, verifySnapshot);
          if (!cancelled) {
            setVerifySnapshot((prev) => (prev ? { ...prev, unseenTotal: 0 } : prev));
          }
          return;
        }

        if (activeTab === 'expenses') return;

        const baseKeys = verifySnapshot.keysByTab[activeTab] || [];
        const baseKeySet = new Set(baseKeys);
        const extraLaundrySlipKeys =
          activeTab === 'slips'
            ? pendingLaundrySlips
                .map((lo) => buildLaundrySlipSeenKey(lo))
                .filter((k) => Boolean(k) && !baseKeySet.has(k))
            : [];
        const keys = [...baseKeys, ...extraLaundrySlipKeys];
        const unseenLaundryForTab =
          activeTab === 'slips'
            ? extraLaundrySlipKeys.filter((k) => !verifySnapshot.seenKeys.has(k)).length
            : 0;
        const unseenForTab = (verifySnapshot.unseenByTab[activeTab] || 0) + unseenLaundryForTab;
        if (keys.length > 0 && unseenForTab > 0) {
          await AdminAttentionService.markVerifyTabSeen(adminAccess, keys);
          if (!cancelled) {
            setVerifySnapshot((prev) => {
              if (!prev) return prev;
              const clearedCount = prev.unseenByTab[activeTab] || 0;
              const nextSeen = new Set(prev.seenKeys);
              keys.forEach((k) => nextSeen.add(k));
              return {
                ...prev,
                seenKeys: nextSeen,
                unseenByTab: { ...prev.unseenByTab, [activeTab]: 0 },
                unseenTotal: Math.max(0, prev.unseenTotal - clearedCount),
              };
            });
          }
        }

        await AdminNotificationService.markTypesAsReadForAdmin(
          adminAccess,
          [VERIFY_TAB_TO_NOTIF_TYPE[activeTab]],
          effectiveZoneFilter
        );
      } catch (err) {
        console.warn('markActiveTabRead error:', err);
      }
    };

    markActiveTabRead();
    return () => {
      cancelled = true;
    };
  }, [
    isScreenFocused,
    loading,
    activeTab,
    verifySnapshot,
    pendingLaundrySlips.length,
    adminAccess?.user_id,
    zoneFilterKey,
  ]);

  const handleMarkAllVerifySeen = async () => {
    try {
      if (!adminAccess || !verifySnapshot) return;
      await AdminAttentionService.markAllVerifySeen(adminAccess, verifySnapshot);
      const effectiveZoneFilter =
        adminAccess?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;
      await AdminNotificationService.markTypesAsReadForAdmin(
        adminAccess,
        Object.values(VERIFY_TAB_TO_NOTIF_TYPE),
        effectiveZoneFilter
      );
      setVerifySnapshot((prev) =>
        prev
          ? {
              ...prev,
              unseenTotal: 0,
              unseenByTab: {
                merchants: 0,
                riders: 0,
                merchant_edits: 0,
                rider_edits: 0,
                withdrawals: 0,
                slips: 0,
              },
            }
          : prev
      );
      AdminAttentionService.emitChange();
    } catch (e) {
      console.warn('handleMarkAllVerifySeen error:', e);
    }
  };

  const loadData = async () => {
    if (!canVerifyEntities && !canApproveWithdrawals && !canViewLedger && !canSeeSlips) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      if (!hasLoadedSnapshotRef.current) {
        setLoading(true);
      }
      const effectiveZoneFilter =
        adminAccess?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;

      const currentTab = activeTabRef.current;
      const shouldFetchLaundry = canSeeSlips && currentTab === 'slips';
      if (shouldFetchLaundry) setLoadingLaundrySlips(true);
      const [snap, bankCfg, laundrySlips] = await Promise.all([
        AdminAttentionService.getVerifySnapshot(adminAccess, effectiveZoneFilter),
        canApproveWithdrawals
          ? AdminManagementService.getOwnerBankConfig()
          : Promise.resolve(null),
        shouldFetchLaundry
          ? LaundryService.adminListPendingPayments().catch(() => [] as LaundryOrder[])
          : Promise.resolve(null),
      ]);
      if (shouldFetchLaundry) setLoadingLaundrySlips(false);

      hasLoadedSnapshotRef.current = true;
      lastLoadedScopeKeyRef.current = adminScopeKey;
      setVerifySnapshot(snap);
      setPendingPayments(canSeeSlips ? snap.itemsByTab.slips : []);
      if (shouldFetchLaundry && Array.isArray(laundrySlips)) {
        laundryLoadedRef.current = true;
        setPendingLaundrySlips(laundrySlips);
      }
      setPendingUsers(snap.allScopedUsers);
      setPendingWithdrawals(snap.itemsByTab.withdrawals);
      setCompletedWithdrawals(snap.completedWithdrawals);
      setOwnerBank(bankCfg);
      setPendingMerchantEdits(canSeeEditRequests ? snap.itemsByTab.merchant_edits : []);
      setPendingRiderEdits(canSeeEditRequests ? snap.itemsByTab.rider_edits : []);
      if (canViewLedger && currentTab === 'expenses') {
        try {
          const expSummary = await fetchReconciledExpensesSummary(expensePeriod);
          setFinancialSummary(expSummary);
        } catch (e) {
          console.warn('Expense summary load note:', e);
        }
      } else if (!canViewLedger) {
        setFinancialSummary(null);
      }
    } catch (err: any) {
      console.warn('Admin verify load error:', err.message);
    } finally {
      setLoadingLaundrySlips(false);
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Filtered categories
  const pendingMerchants = pendingUsers.filter((u) => u.role === 'merchant');
  const pendingRiders = pendingUsers.filter((u) => u.role === 'rider');

  // Open Fullscreen Photo
  const handleOpenFullscreenPhoto = (url: string, title: string) => {
    setFullscreenPhotoUrl(url);
    setFullscreenPhotoTitle(title);
    setPhotoModalVisible(true);
  };

  const handleOpenWithdrawalSlip = async (w: WithdrawalRequest) => {
    const raw = String(w.transfer_slip_url || '').trim();
    if (!raw || loadingPayoutSlipId === w.id) return;
    if (/^(https?:|data:)/i.test(raw)) {
      handleOpenFullscreenPhoto(raw, `สลิปโอนเงิน ${w.transfer_ref || w.id}`);
      return;
    }
    try {
      setLoadingPayoutSlipId(w.id);
      const resolvedUrl = await WithdrawalService.resolveTransferSlipUrl(raw);
      if (!resolvedUrl) {
        showAlert('ไม่พบรูปสลิป', 'ไม่สามารถเปิดดูรูปสลิปการโอนเงินรายการนี้ได้');
        return;
      }
      handleOpenFullscreenPhoto(resolvedUrl, `สลิปโอนเงิน ${w.transfer_ref || w.id}`);
    } catch (err: any) {
      showAlert('ไม่สามารถเปิดรูปสลิปได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setLoadingPayoutSlipId(null);
    }
  };

  // Open Google Maps coordinates
  const handleOpenGoogleMaps = (lat: number | string, lng: number | string) => {
    const url = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    Linking.openURL(url).catch(() => {
      showAlert('ไม่สามารถเปิดแผนที่ได้', `พิกัด GPS: ${lat}, ${lng}`);
    });
  };

  // Verify Payment Slip
  const handleVerifyPayment = async (paymentId: number, ok: boolean) => {
    try {
      setProcessingId(paymentId);
      const { error } = await withActionTimeout(
        supabase.rpc('fn_admin_verify_payment', {
          p_payment_id: paymentId,
          p_ok: ok,
        }),
        15000,
        'การเชื่อมต่อเพื่อตรวจสลิปใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );

      if (error) {
        showAlert('แจ้งเตือน', error.message);
      } else {
        setPendingPayments((prev) => prev.filter((p) => p.payment_id !== paymentId));
        await withActionTimeout(
          AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
            type: 'payment_slip',
            paymentId,
          }),
          4000
        ).catch(() => {});
        AdminAttentionService.emitChange();
        showAlert('สำเร็จ', ok ? 'อนุมัติการชำระเงินเรียบร้อยแล้ว' : 'ปฏิเสธสลิปเรียบร้อยแล้ว');
        void loadData();
      }
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err?.message || 'ไม่สามารถตรวจสอบสลิปได้');
    } finally {
      setProcessingId(null);
    }
  };

  // Verify Laundry PromptPay Slip (Confirm-Before-Wash)
  const handleVerifyLaundrySlip = async (laundryOrderId: number, approve: boolean) => {
    try {
      setProcessingId(`laundry-${laundryOrderId}`);
      await withActionTimeout(
        LaundryService.adminVerifyLaundryPayment(
          laundryOrderId,
          approve,
          approve ? undefined : 'สลิปไม่ถูกต้องหรือยอดไม่ตรง กรุณาอัปโหลดสลิป PromptPay ใหม่อีกครั้ง'
        ),
        15000,
        'การเชื่อมต่อเพื่อตรวจสลิปซัก-อบผ้าใช้เวลานานเกินไป'
      );
      setPendingLaundrySlips((prev) => prev.filter((o) => o.id !== laundryOrderId));
      showAlert(
        'สำเร็จ',
        approve ? 'อนุมัติสลิปซัก-อบผ้าเรียบร้อย พาร์ทเนอร์เริ่มซักได้ทันที' : 'ปฏิเสธสลิปซัก-อบผ้าเรียบร้อยแล้ว'
      );
      void loadData();
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err?.message || 'ไม่สามารถตรวจสอบสลิปซัก-อบผ้าได้');
    } finally {
      setProcessingId(null);
    }
  };

  // Verify User (Merchant / Rider) — DB-first authoritative RPC + bounded timeout + instant UI update
  const handleVerifyUser = async (userId: number, role: string, approve: boolean, rejectionReason?: string) => {
    if (isVerifyingActionRef.current) return;
    isVerifyingActionRef.current = true;
    try {
      setProcessingId(userId);

      // 1. Authoritative Supabase RPC FIRST so we never fake success when DB fails or lacks permission
      const { error } = await withActionTimeout(
        supabase.rpc('fn_admin_verify_user', {
          p_user_id: userId,
          p_approve: approve,
        }),
        15000,
        'การเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกผลอนุมัติใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );

      if (error) {
        throw new Error(error.message || 'ไม่สามารถบันทึกผลการตรวจสอบลงฐานข้อมูลได้');
      }

      // 2. Immediately purge KYC document photos from Storage (Rule 16A — PDPA & cost savings)
      void (async () => {
        try {
          const { data: purgeData } = await supabase.rpc('fn_admin_purge_user_kyc_photos', {
            p_user_id: userId,
            p_reason: approve ? 'rule_16a_approve' : 'rule_16a_reject',
          });
          const paths = Array.isArray((purgeData as any)?.deleted_paths)
            ? ((purgeData as any).deleted_paths as string[])
            : [];
          if (paths.length > 0) {
            await StorageUploadService.purgeKycStoragePaths(paths);
          }
        } catch {}
      })();

      // 3. Immediately update UI state so the verified card clears with 0 lag
      setPendingUsers((prev) => prev.filter((u) => u.user_id !== userId));
      setAuditModalVisible(false);
      setSelectedUserForAudit(null);

      // 3. Best-effort local cache & notification sync (bounded, never blocks button completion)
      const reason = rejectionReason || 'เอกสารไม่ชัดเจนหรือไม่ครบถ้วนตามเงื่อนไข กรุณาแก้ไขและส่งใหม่';
      await withActionTimeout(
        Promise.allSettled([
          approve
            ? role === 'merchant'
              ? Promise.all([
                  MerchantRegistrationService.approveMerchant(userId),
                  (async () => {
                    try {
                      const { data: mpRow } = await supabase
                        .from('merchant_profiles')
                        .select('business_type, laundry_provider_mode, laundromat_spot_id')
                        .eq('user_id', userId)
                        .maybeSingle();
                      if (
                        mpRow?.business_type === 'laundry' &&
                        mpRow?.laundry_provider_mode === 'owner_managed' &&
                        mpRow?.laundromat_spot_id
                      ) {
                        await supabase
                          .from('laundromat_spots')
                          .update({
                            management_mode: 'owner_managed',
                            owner_merchant_id: userId,
                            is_active: true,
                            updated_at: new Date().toISOString(),
                          })
                          .eq('id', mpRow.laundromat_spot_id);
                      }
                    } catch {}
                  })(),
                ])
              : role === 'rider'
              ? RiderRegistrationService.approveRider(userId)
              : Promise.resolve()
            : role === 'merchant'
            ? MerchantRegistrationService.rejectMerchant(userId, reason)
            : role === 'rider'
            ? RiderRegistrationService.rejectRider(userId, reason)
            : Promise.resolve(),
          AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
            type: role === 'merchant' ? 'merchant_registration' : 'rider_registration',
            entityId: userId,
          }),
        ]),
        4000
      ).catch(() => {});

      AdminAttentionService.emitChange();
      setProcessingId(null);

      showAlert(
        'สำเร็จ',
        approve
          ? `อนุมัติการเปิดใช้งานบัญชี${role === 'merchant' ? 'ร้านค้า' : 'ไรเดอร์'}เรียบร้อยแล้ว`
          : 'ปฏิเสธบัญชีและแจ้งเหตุผลให้ผู้สมัครแก้ไขเรียบร้อยแล้ว'
      );
      void loadData();
    } catch (err: any) {
      showAlert('ไม่สามารถดำเนินการได้', err?.message || 'เกิดข้อผิดพลาดในการบันทึกผลอนุมัติ');
    } finally {
      isVerifyingActionRef.current = false;
      setProcessingId(null);
    }
  };

  // Open Rejection Modal for User Application
  const handleOpenUserRejectModal = (user: PendingUser) => {
    setTargetUserForReject(user);
    setUserRejectionReason(user.rejection_reason ? String(user.rejection_reason) : '');
    setPresetDropdownOpen(false);
    setUserRejectModalVisible(true);
  };

  // Direct Disqualify user from card or modal (ตัดสิทธิ์ / ไม่ผ่านคุณสมบัติ - หายไปเลยทันที)
  const handleDirectDisqualify = async (user: PendingUser, skipConfirm = false) => {
    if (!canDisqualifyApps) {
      showAlert('จำกัดสิทธิ์', 'บัญชีของคุณยังไม่ได้รับสิทธิ์ตรวจอนุมัติใบสมัครร้านค้าและไรเดอร์');
      return;
    }
    const doDisqualify = async () => {
      if (isVerifyingActionRef.current) return;
      isVerifyingActionRef.current = true;
      try {
        setProcessingId(user.user_id);
        const reasonText = userRejectionReason.trim() || 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด (ตัดสิทธิ์ถาวร)';

        // 1. Authoritative DB update FIRST with timeout guard
        const { error } = await withActionTimeout(
          supabase.rpc('fn_admin_verify_user', {
            p_user_id: user.user_id,
            p_approve: false,
          }),
          15000,
          'การเชื่อมต่อเซิร์ฟเวอร์ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
        );
        if (error) {
          throw new Error(error.message || 'ไม่สามารถยกเลิกใบสมัครบนเซิร์ฟเวอร์ได้');
        }

        // Immediately purge KYC document photos from Storage (Rule 16A — permanent disqualify only)
        void (async () => {
          try {
            const { data: purgeData } = await supabase.rpc('fn_admin_purge_user_kyc_photos', {
              p_user_id: user.user_id,
              p_reason: 'rule_16a_disqualify',
            });
            const paths = Array.isArray((purgeData as any)?.deleted_paths)
              ? ((purgeData as any).deleted_paths as string[])
              : [];
            if (paths.length > 0) {
              await StorageUploadService.purgeKycStoragePaths(paths);
            }
          } catch {}
        })();

        // 2. Remove from in-memory state immediately so UI updates with 0 lag
        setPendingUsers((prev) => prev.filter((u) => u.user_id !== user.user_id));
        setAuditModalVisible(false);
        setSelectedUserForAudit(null);
        setUserRejectModalVisible(false);
        setTargetUserForReject(null);

        // 3. Best-effort local cleanup (bounded)
        await withActionTimeout(
          Promise.allSettled([
            user.role === 'merchant'
              ? MerchantRegistrationService.disqualifyMerchant(user.user_id, reasonText)
              : user.role === 'rider'
              ? RiderRegistrationService.disqualifyRider(user.user_id, reasonText)
              : Promise.resolve(),
            purgeDisqualifiedUser(user.user_id, user.role as any, reasonText),
            AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
              type: user.role === 'merchant' ? 'merchant_registration' : 'rider_registration',
              entityId: user.user_id,
            }),
          ]),
          4000
        ).catch(() => {});

        AdminAttentionService.emitChange();
        setProcessingId(null);

        showAlert(
          'ยกเลิกใบสมัครเรียบร้อยแล้ว',
          `ระบบได้ตัดสิทธิ์และยกเลิกใบสมัครของ "${user.full_name || user.title || 'ผู้สมัคร'}" แล้ว (ไม่ผ่านคุณสมบัติ และนำออกจากรายการรอตรวจสอบเรียบร้อยแล้ว)`
        );

        void loadData();
      } catch (err: any) {
        showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถยกเลิกใบสมัครได้');
      } finally {
        isVerifyingActionRef.current = false;
        setProcessingId(null);
      }
    };

    if (skipConfirm) {
      await doDisqualify();
      return;
    }

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const confirmed = window.confirm(
        `ยืนยันไม่ผ่านคุณสมบัติ?\n\nคุณต้องการยกเลิกใบสมัครของ "${user.full_name || user.title || 'ผู้สมัคร'}" หรือไม่?\n\n(ใบสมัครจะถูกตัดสิทธิ์และลบออกจากรายการตรวจสอบทันทีโดยไม่ต้องระบุเหตุผล)`
      );
      if (confirmed) {
        await doDisqualify();
      }
    } else {
      showAlert(
        'ยืนยันไม่ผ่านคุณสมบัติ?',
        `คุณต้องการยกเลิกใบสมัครของ "${user.full_name || user.title || 'ผู้สมัคร'}" หรือไม่?\n\n(ใบสมัครจะถูกตัดสิทธิ์และลบออกจากรายการตรวจสอบทันทีโดยไม่ต้องระบุเหตุผล)`,
        [
          { text: 'ย้อนกลับ', style: 'cancel' },
          {
            text: 'ยืนยันยกเลิก & นำออกทันที',
            style: 'destructive',
            onPress: doDisqualify,
          },
        ]
      );
    }
  };

  // Confirm Request Revision on User Application with reason (NEVER auto-disqualifies; disqualification uses dedicated button only)
  const handleConfirmRejectUserApplication = async () => {
    if (!targetUserForReject) return;
    const reasonToSave =
      userRejectionReason.trim() || 'เอกสารภาพถ่ายไม่ชัดเจน หรือข้อมูลไม่ครบถ้วนตามเงื่อนไข กรุณาแก้ไขและส่งใหม่';

    if (isVerifyingActionRef.current) return;
    isVerifyingActionRef.current = true;
    try {
      setProcessingId(targetUserForReject.user_id);

      const { error } = await withActionTimeout(
        supabase.rpc('fn_admin_request_application_revision', {
          p_user_id: targetUserForReject.user_id,
          p_reason: reasonToSave,
        }),
        15000,
        'การเชื่อมต่อเซิร์ฟเวอร์ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );
      if (error) {
        throw new Error(error.message || 'ไม่สามารถส่งคำขอแก้ไขไปยังเซิร์ฟเวอร์ได้');
      }

      const targetRole = targetUserForReject.role;
      const targetUid = targetUserForReject.user_id;

      // Note: Do NOT purge KYC photos or suspend user on "ขอให้แก้ไข" — keep pending so applicant can re-upload & be reviewed.

      setUserRejectModalVisible(false);
      setTargetUserForReject(null);
      setAuditModalVisible(false);
      setSelectedUserForAudit(null);

      await withActionTimeout(
        Promise.allSettled([
          targetRole === 'merchant'
            ? MerchantRegistrationService.rejectMerchant(targetUid, reasonToSave)
            : targetRole === 'rider'
            ? RiderRegistrationService.rejectRider(targetUid, reasonToSave)
            : Promise.resolve(),
          AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
            type: targetRole === 'merchant' ? 'merchant_registration' : 'rider_registration',
            entityId: targetUid,
          }),
        ]),
        4000
      ).catch(() => {});

      AdminAttentionService.emitChange();
      setProcessingId(null);

      showAlert(
        'บันทึกสถานะรอแก้ไขเรียบร้อย',
        `ระบบได้เปลี่ยนสถานะเป็น "รอแก้ไข" และส่งข้อความแจ้งเตือนไปยัง${targetRole === 'merchant' ? 'ร้านค้า' : 'ไรเดอร์'}: "${reasonToSave}" เรียบร้อยแล้ว`
      );
      void loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปฏิเสธใบสมัครได้');
    } finally {
      isVerifyingActionRef.current = false;
      setProcessingId(null);
    }
  };

  // Disqualify User Application from modal button
  const handleConfirmDisqualifyUser = async () => {
    if (!targetUserForReject) return;
    await handleDirectDisqualify(targetUserForReject, false);
  };

  // Pick transfer slip photo for Super Admin withdrawal proof
  const handlePickTransferSlip = async (wdId: string) => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'แนบสลิปโอนเงิน',
        allowsEditing: false,
        quality: 0.8,
        base64: true,
      });
      if (asset) {
        const uri = asset.base64
          ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}`
          : asset.uri;
        setTransferSlips((prev) => ({ ...prev, [wdId]: uri }));
      }
    } catch (e: any) {
      showAlert('ไม่สามารถเลือกรูปได้', e?.message || 'เกิดข้อผิดพลาดในการเลือกรูปสลิป');
    }
  };

  // Approve Withdrawal Payout (Super Admin Personal Account + Mandatory Slip/Ref Proof)
  const handleApproveWithdrawal = async (req: WithdrawalRequest) => {
    const manualRef = transferRefs[req.id]?.trim() || '';
    const slipUri = transferSlips[req.id]?.trim() || '';

    if (!manualRef && !slipUri) {
      showAlert(
        'กรุณาแนบหลักฐานการโอนเงิน',
        'คุณต้องแนบรูปสลิปการโอนเงิน หรือกรอกเลขที่อ้างอิงการโอนจากบัญชีส่วนตัว อย่างน้อย 1 อย่างก่อนกดยืนยันโอนสำเร็จ'
      );
      return;
    }

    try {
      setProcessingId(req.id);
      let persistedSlipUrl = slipUri || undefined;
      if (slipUri && !/^https?:\/\//i.test(slipUri)) {
        const uploadedPayoutSlip = await withActionTimeout(
          StorageUploadService.uploadAdminPayoutSlip(req.id, slipUri),
          20000,
          'การอัปโหลดรูปสลิปใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
        );
        persistedSlipUrl = uploadedPayoutSlip.path;
      }
      const completed = await withActionTimeout(
        WithdrawalService.approveAndTransfer(
          req.id,
          manualRef || undefined,
          `โอนเงินจาก ${ownerBank?.bank_name || 'บัญชีส่วนตัว Super Admin'} เข้าบัญชี ${req.bank_name} (${req.account_number})`,
          {
            transferSlipUrl: persistedSlipUrl,
            requireProof: true,
            actingAdmin: adminAccess,
            senderBank: ownerBank,
          }
        ),
        15000,
        'การบันทึกผลโอนเงินใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );

      setTransferRefs((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
      setTransferSlips((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
      setPendingWithdrawals((prev) => prev.filter((w) => w.id !== req.id));
      await withActionTimeout(
        AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
          type: 'withdrawal_request',
          withdrawalId: req.id,
        }),
        4000
      ).catch(() => {});
      AdminAttentionService.emitChange();
      setProcessingId(null);

      showAlert(
        'บันทึกโอนเงินสำเร็จ',
        `ยืนยันโอนเงิน ฿${req.amount.toLocaleString()} ให้กับ ${req.requester_name} เรียบร้อยแล้ว\n• เลขอ้างอิง: ${completed.transfer_ref}\n• สถานะสลิป: ${completed.transfer_slip_url ? 'แนบสลิปแล้ว' : 'ใช้เลขอ้างอิงสลิป'}`
      );
      void loadData();
    } catch (err: any) {
      showAlert('ไม่สามารถทำรายการได้', err?.message || 'เกิดข้อผิดพลาดในการบันทึกโอนเงิน');
    } finally {
      setProcessingId(null);
    }
  };

  // Reject Withdrawal Payout
  const handleRejectWithdrawal = async (req: WithdrawalRequest) => {
    try {
      setProcessingId(req.id);
      await withActionTimeout(
        WithdrawalService.rejectWithdrawal(
          req.id,
          'ข้อมูลบัญชีไม่ถูกต้อง หรือไม่สามารถทำรายการโอนได้ กรุณาติดต่อแอดมิน',
          adminAccess
        ),
        15000,
        'การปฏิเสธคำขอถอนเงินใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );

      setPendingWithdrawals((prev) => prev.filter((w) => w.id !== req.id));
      await withActionTimeout(
        AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
          type: 'withdrawal_request',
          withdrawalId: req.id,
        }),
        4000
      ).catch(() => {});
      AdminAttentionService.emitChange();
      setProcessingId(null);

      showAlert(
        'ปฏิเสธคำขอแล้ว',
        `ปฏิเสธรายการถอนเงินของ ${req.requester_name} ยอดเงิน ฿${req.amount.toLocaleString()} ได้รับการคืนกลับเข้ากระเป๋าเงินแล้ว`
      );
      void loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปฏิเสธคำขอถอนเงินได้');
    } finally {
      setProcessingId(null);
    }
  };

  // Approve Merchant Profile Edit Request
  const handleApproveMerchantEdit = async (req: MerchantProfileChangeRequest) => {
    if (isVerifyingActionRef.current) return;
    isVerifyingActionRef.current = true;
    try {
      setProcessingId(req.id);
      await withActionTimeout(
        MerchantProfileService.approveChangeRequest(req.id, adminAccess?.user_id || 1),
        15000,
        'การอนุมัติคำขอแก้ไขร้านค้าใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );
      setPendingMerchantEdits((prev) => prev.filter((e) => e.id !== req.id));
      await withActionTimeout(
        AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
          type: 'merchant_change_request',
          requestId: req.id,
          entityId: req.merchant_id,
        }),
        4000
      ).catch(() => {});
      AdminAttentionService.emitChange();
      setProcessingId(null);
      showAlert(
        'อนุมัติสำเร็จ',
        `อนุมัติการแก้ไขข้อมูลสำคัญของร้าน "${req.shop_name}" เรียบร้อยแล้ว ข้อมูลใหม่ (เบอร์โทร/บัญชีรับเงิน/ชื่อเจ้าของ) มีผลใช้งานทันที`
      );
      void loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถอนุมัติได้');
    } finally {
      isVerifyingActionRef.current = false;
      setProcessingId(null);
    }
  };

  // Open Reject Modal
  const handleOpenRejectModal = (req: MerchantProfileChangeRequest) => {
    setSelectedEditForReject(req);
    setRejectionReasonText('');
    setRejectModalVisible(true);
  };

  // Confirm Reject Merchant Profile Edit
  const handleConfirmRejectMerchantEdit = async () => {
    if (!selectedEditForReject || isVerifyingActionRef.current) return;
    isVerifyingActionRef.current = true;
    try {
      setProcessingId(selectedEditForReject.id);
      await withActionTimeout(
        MerchantProfileService.rejectChangeRequest(
          selectedEditForReject.id,
          rejectionReasonText || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารไม่ชัดเจน',
          adminAccess?.user_id || 1
        ),
        15000,
        'การปฏิเสธคำขอแก้ไขใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );
      const rejectedId = selectedEditForReject.id;
      const rejectedMerchantId = selectedEditForReject.merchant_id;
      setPendingMerchantEdits((prev) => prev.filter((e) => e.id !== rejectedId));
      setRejectModalVisible(false);
      setSelectedEditForReject(null);
      await withActionTimeout(
        AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
          type: 'merchant_change_request',
          requestId: rejectedId,
          entityId: rejectedMerchantId,
        }),
        4000
      ).catch(() => {});
      AdminAttentionService.emitChange();
      setProcessingId(null);
      showAlert('สำเร็จ', 'ปฏิเสธคำขอแก้ไขข้อมูลสำคัญเรียบร้อยแล้ว');
      void loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปฏิเสธคำขอได้');
    } finally {
      isVerifyingActionRef.current = false;
      setProcessingId(null);
    }
  };

  // Approve Rider Profile Edit Request
  const handleApproveRiderEdit = async (req: RiderProfileChangeRequest) => {
    if (isVerifyingActionRef.current) return;
    isVerifyingActionRef.current = true;
    try {
      setProcessingId(req.id);
      await withActionTimeout(
        RiderProfileService.approveChangeRequest(req.id, adminAccess?.user_id || 1),
        15000,
        'การอนุมัติคำขอแก้ไขไรเดอร์ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );
      setPendingRiderEdits((prev) => prev.filter((e) => e.id !== req.id));
      await withActionTimeout(
        AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
          type: 'rider_change_request',
          requestId: req.id,
          entityId: req.rider_id,
        }),
        4000
      ).catch(() => {});
      AdminAttentionService.emitChange();
      setProcessingId(null);
      showAlert(
        'อนุมัติสำเร็จ',
        `อนุมัติการแก้ไขข้อมูลสำคัญของไรเดอร์ "${req.rider_name}" เรียบร้อยแล้ว ข้อมูลใหม่ (ใบขับขี่/ทะเบียนรถ/เบอร์โทร/บัญชีรับเงิน) มีผลใช้งานทันที`
      );
      void loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถอนุมัติได้');
    } finally {
      isVerifyingActionRef.current = false;
      setProcessingId(null);
    }
  };

  // Open Rider Reject Modal
  const handleOpenRiderRejectModal = (req: RiderProfileChangeRequest) => {
    setSelectedRiderEditForReject(req);
    setRiderRejectionReasonText('');
    setRiderRejectModalVisible(true);
  };

  // Confirm Reject Rider Profile Edit
  const handleConfirmRejectRiderEdit = async () => {
    if (!selectedRiderEditForReject || isVerifyingActionRef.current) return;
    isVerifyingActionRef.current = true;
    try {
      setProcessingId(selectedRiderEditForReject.id);
      await withActionTimeout(
        RiderProfileService.rejectChangeRequest(
          selectedRiderEditForReject.id,
          riderRejectionReasonText || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารไม่ชัดเจน',
          adminAccess?.user_id || 1
        ),
        15000,
        'การปฏิเสธคำขอแก้ไขไรเดอร์ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง'
      );
      const rejectedId = selectedRiderEditForReject.id;
      const rejectedRiderId = selectedRiderEditForReject.rider_id;
      setPendingRiderEdits((prev) => prev.filter((e) => e.id !== rejectedId));
      setRiderRejectModalVisible(false);
      setSelectedRiderEditForReject(null);
      await withActionTimeout(
        AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
          type: 'rider_change_request',
          requestId: rejectedId,
          entityId: rejectedRiderId,
        }),
        4000
      ).catch(() => {});
      AdminAttentionService.emitChange();
      setProcessingId(null);
      showAlert('สำเร็จ', 'ปฏิเสธคำขอแก้ไขข้อมูลสำคัญของไรเดอร์เรียบร้อยแล้ว');
      void loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปฏิเสธคำขอได้');
    } finally {
      isVerifyingActionRef.current = false;
      setProcessingId(null);
    }
  };

  const snapshotSlipKeySet = new Set(verifySnapshot?.keysByTab?.slips || []);
  const unseenLaundrySlipsCount = pendingLaundrySlips.filter((lo) => {
    const key = buildLaundrySlipSeenKey(lo);
    return (
      Boolean(key) &&
      !snapshotSlipKeySet.has(key) &&
      !verifySnapshot?.seenKeys?.has(key)
    );
  }).length;
  const totalUnseenWithLaundry = (verifySnapshot?.unseenTotal ?? 0) + unseenLaundrySlipsCount;

  const renderTabUnseenBadge = (tabKey: VerifyCategoryKey) => {
    const baseCount = verifySnapshot?.unseenByTab?.[tabKey] ?? 0;
    const count = tabKey === 'slips' ? baseCount + unseenLaundrySlipsCount : baseCount;
    if (count <= 0) return null;
    return (
      <View
        style={{
          backgroundColor: '#EF4444',
          borderRadius: 9,
          minWidth: 16,
          height: 16,
          paddingHorizontal: 5,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '900' }}>
          {count > 99 ? '99+' : count}
        </Text>
      </View>
    );
  };

  if (!canVerifyEntities && !canApproveWithdrawals && !canSeeSlips && !canViewLedger) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeContainer}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 12 }}>
          <TabIcon name="shield" size={44} color="#EF4444" />
          <Text style={{ color: '#0F172A', fontSize: 18, fontWeight: '900', textAlign: 'center' }}>
            จำกัดสิทธิ์เฉพาะแอดมินตรวจสอบ / ผู้ถือหุ้นที่ได้รับมอบหมาย / Super Admin
          </Text>
          <Text style={{ color: '#475569', fontSize: 13, textAlign: 'center', lineHeight: 20 }}>
            ตำแหน่งของคุณคือ "{adminAccess ? getAdminSubRoleLabel(adminAccess.sub_role) : 'Admin'}" ยังไม่ได้รับสิทธิ์ตรวจอนุมัติการสมัครร้านค้าและไรเดอร์
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: '#FACC15', borderRadius: 12, paddingHorizontal: 18, paddingVertical: 11 }}
            onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          >
            <Text style={{ color: '#000000', fontWeight: '900', fontSize: 14 }}>กลับหน้าหลักของคุณ →</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="ตรวจสอบ & อนุมัติ"
          pageSubtitle={adminAccess ? `${getAdminSubRoleLabel(adminAccess.sub_role)} • ${formatAdminAreaScope(adminAccess.area_scope)}` : 'ตรวจสอบข้อมูลละเอียด'}
          style={{ flex: 1, minWidth: 0 }}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          {verifySnapshot && totalUnseenWithLaundry > 0 && (
            <TouchableOpacity
              onPress={async () => {
                if (adminAccess && pendingLaundrySlips.length > 0) {
                  await AdminAttentionService.markVerifyTabSeen(
                    adminAccess,
                    pendingLaundrySlips.map((lo) => buildLaundrySlipSeenKey(lo)).filter(Boolean)
                  ).catch(() => {});
                }
                await handleMarkAllVerifySeen();
              }}
              style={styles.markAllReadBtn}
              activeOpacity={0.8}
            >
              <Text style={styles.markAllReadBtnText}>✓ อ่านแล้ว ({totalUnseenWithLaundry})</Text>
            </TouchableOpacity>
          )}
          {isAllowedAdminPathname('/(admin)/community-sos', adminAccess) && (
            <TouchableOpacity
              onPress={() => router.push('/(admin)/community-sos' as any)}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderRadius: 10,
                backgroundColor: '#FEF2F2',
                borderWidth: 1,
                borderColor: '#FECACA',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
              }}
              activeOpacity={0.8}
              accessibilityLabel="ศูนย์ SOS & ชุมชน"
            >
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#DC2626' }}>🆘 SOS/ชุมชน</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => router.push('/(admin)/policy-guide' as any)}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderRadius: 10,
              backgroundColor: '#E0F2FE',
              borderWidth: 1,
              borderColor: '#7DD3FC',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
            }}
            accessibilityLabel="คู่มือกฎ & เกณฑ์การเคลม"
            activeOpacity={0.8}
          >
            <TabIcon name="book" size={14} color="#0369A1" />
            <Text style={{ color: '#0369A1', fontSize: 11.5, fontWeight: '800' }}>กฎ</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setRefreshing(true);
              loadData();
            }}
            style={styles.refreshBtn}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#0F172A" />
          </TouchableOpacity>
          {isOwnHomeRoute ? (
            <TouchableOpacity
              onPress={async () => {
                await signOut();
                router.replace('/admin/login' as any);
              }}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderRadius: 10,
                backgroundColor: '#FEE2E2',
                borderWidth: 1,
                borderColor: '#FCA5A5',
              }}
              activeOpacity={0.8}
            >
              <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800' }}>ออกจากระบบ</Text>
            </TouchableOpacity>
          ) : !isSuperAdmin ? (
            <TouchableOpacity
              onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderRadius: 10,
                backgroundColor: '#F1F5F9',
                borderWidth: 1,
                borderColor: '#CBD5E1',
              }}
              activeOpacity={0.8}
            >
              <Text style={{ color: '#0F172A', fontSize: 12, fontWeight: '800' }}>← หน้าหลัก</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {adminAccess?.sub_role === 'super_admin' && (
        <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
          <SuperAdminZoneFilterBar
            visible
            filter={zoneFilter}
            onChange={setZoneFilter}
            compact
            summaryText={
              zoneFilter.mode === 'all'
                ? `ทุกโซน • ร้านรออนุมัติ ${pendingMerchants.length} • ไรเดอร์ ${pendingRiders.length} • ถอนเงิน ${pendingWithdrawals.length} • สลิป ${pendingPayments.length + pendingLaundrySlips.length}`
                : `เฉพาะ ${zoneFilter.label} • ร้าน ${pendingMerchants.length} • ไรเดอร์ ${pendingRiders.length} • ถอนเงิน ${pendingWithdrawals.length} • สลิป ${pendingPayments.length + pendingLaundrySlips.length}`
            }
          />
        </View>
      )}

      {/* Categorized Tabs */}
      <View style={styles.tabsContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsScrollContent}
        >
          {/* Tab 1: ร้านค้าสมัคร */}
          {canVerifyEntities && (
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'merchants' && styles.tabBtnActive]}
              onPress={() => setActiveTab('merchants')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="shop" color={activeTab === 'merchants' ? '#000000' : '#0F172A'} size={14} />
                <Text
                  style={[
                    styles.tabBtnText,
                    activeTab === 'merchants' && styles.tabBtnTextActive,
                  ]}
                >
                  สมัครร้านค้า ({pendingMerchants.length})
                </Text>
                {renderTabUnseenBadge('merchants')}
              </View>
            </TouchableOpacity>
          )}

          {/* Tab 2: ไรเดอร์สมัคร */}
          {canVerifyEntities && (
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'riders' && styles.tabBtnActive]}
              onPress={() => setActiveTab('riders')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="scooter" color={activeTab === 'riders' ? '#000000' : '#0F172A'} size={14} />
                <Text
                  style={[
                    styles.tabBtnText,
                    activeTab === 'riders' && styles.tabBtnTextActive,
                  ]}
                >
                  สมัครไรเดอร์ ({pendingRiders.length})
                </Text>
                {renderTabUnseenBadge('riders')}
              </View>
            </TouchableOpacity>
          )}

          {/* Tab 3: ขอแก้ข้อมูลร้าน (เฉพาะ Super Admin) */}
          {canSeeEditRequests && (
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'merchant_edits' && styles.tabBtnActive]}
              onPress={() => setActiveTab('merchant_edits')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="edit" color={activeTab === 'merchant_edits' ? '#000000' : '#0F172A'} size={14} />
                <Text
                  style={[
                    styles.tabBtnText,
                    activeTab === 'merchant_edits' && styles.tabBtnTextActive,
                  ]}
                >
                  ขอแก้ข้อมูลร้าน ({pendingMerchantEdits.length})
                </Text>
                {renderTabUnseenBadge('merchant_edits')}
              </View>
            </TouchableOpacity>
          )}

          {/* Tab 4: ขอแก้ข้อมูลไรเดอร์ (เฉพาะ Super Admin) */}
          {canSeeEditRequests && (
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'rider_edits' && styles.tabBtnActive]}
              onPress={() => setActiveTab('rider_edits')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="scooter" color={activeTab === 'rider_edits' ? '#000000' : '#0F172A'} size={14} />
                <Text
                  style={[
                    styles.tabBtnText,
                    activeTab === 'rider_edits' && styles.tabBtnTextActive,
                  ]}
                >
                  ขอแก้ข้อมูลไรเดอร์ ({pendingRiderEdits.length})
                </Text>
                {renderTabUnseenBadge('rider_edits')}
              </View>
            </TouchableOpacity>
          )}

          {/* Tab 5: แจ้งถอนเงิน (Super Admin / Owner เท่านั้น) */}
          {canApproveWithdrawals && (
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'withdrawals' && styles.tabBtnActive]}
              onPress={() => setActiveTab('withdrawals')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="bank" color={activeTab === 'withdrawals' ? '#000000' : '#0F172A'} size={14} />
                <Text
                  style={[
                    styles.tabBtnText,
                    activeTab === 'withdrawals' && styles.tabBtnTextActive,
                  ]}
                >
                  แจ้งถอนเงิน ({pendingWithdrawals.length})
                </Text>
                {renderTabUnseenBadge('withdrawals')}
              </View>
            </TouchableOpacity>
          )}

          {/* Tab 7: รายจ่ายระบบทั้งหมด (สงวนสิทธิ์เฉพาะ Super Admin / canViewLedger เท่านั้น) */}
          {canViewLedger && (
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'expenses' && styles.tabBtnActive]}
              onPress={() => setActiveTab('expenses')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="wallet" color={activeTab === 'expenses' ? '#000000' : '#0F172A'} size={14} />
                <Text
                  style={[styles.tabBtnText, activeTab === 'expenses' && styles.tabBtnTextActive]}
                >
                  รายจ่ายระบบ{financialSummary ? ` (${financialSummary.items?.length || 0})` : ''}
                </Text>
              </View>
            </TouchableOpacity>
          )}

          {/* Tab 6: สลิปโอนเงิน (ปิดสำหรับผู้ถือหุ้นที่ได้รับสิทธิ์เฉพาะตรวจอนุมัติ) */}
          {canSeeSlips && (
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'slips' && styles.tabBtnActive]}
              onPress={() => setActiveTab('slips')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="card" color={activeTab === 'slips' ? '#000000' : '#0F172A'} size={14} />
                <Text
                  style={[styles.tabBtnText, activeTab === 'slips' && styles.tabBtnTextActive]}
                >
                  สลิปโอนเงิน ({activeTab === 'slips' && laundryLoadedRef.current ? pendingPayments.length + pendingLaundrySlips.length : verifySnapshot?.countsByTab?.slips ?? pendingPayments.length + pendingLaundrySlips.length})
                </Text>
                {renderTabUnseenBadge('slips')}
              </View>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>

      {/* Content Area */}
      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลหมวดหมู่งาน...</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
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
          {/* TAB 1: ร้านค้าสมัครใหม่ */}
          {activeTab === 'merchants' && (
            <>
              {pendingMerchants.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="shop" color="#0F172A" size={44} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>ไม่มีร้านค้ารอการตรวจสอบ</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อมีร้านอาหารสมัครเปิดร้านใหม่ ข้อมูลพร้อมภาพถ่ายหน้าร้านจะแสดงที่นี่
                  </Text>
                </View>
              ) : (
                pendingMerchants.map((m) => {
                  const isProcessing = processingId === m.user_id;
                  const lat = m.merchant_profile?.lat || 16.9688;
                  const lng = m.merchant_profile?.lng || 103.2185;
                  const mpAny = m.merchant_profile as any;
                  const isLaundryMerchant =
                    mpAny?.business_type === 'laundry' ||
                    m.merchant_profile?.category === 'บริการรับซัก-อบผ้า';
                  const isOwnerManagedLaundry = mpAny?.laundry_provider_mode === 'owner_managed';

                  return (
                    <View key={m.user_id} style={styles.cardMerchant}>
                      <View style={styles.cardTopRow}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <View
                            style={[
                              styles.badgeMerchant,
                              isLaundryMerchant && { backgroundColor: '#E0F2FE', borderColor: '#BAE6FD', borderWidth: 1 },
                            ]}
                          >
                            <Text
                              style={[
                                styles.badgeMerchantText,
                                isLaundryMerchant && { color: '#0369A1' },
                              ]}
                            >
                              {isLaundryMerchant
                                ? isOwnerManagedLaundry
                                  ? '🧺 ซัก-อบผ้า • ร้านดูแลเอง (ล็อกพิกัด)'
                                  : '🧺 ซัก-อบผ้า • พาร์ทเนอร์อิสระ @ ตู้ 24 ชม.'
                                : 'ใบสมัครร้านอาหารพาร์ทเนอร์'}
                            </Text>
                          </View>
                          {m.status === 'needs_revision' || m.status === 'rejected' ? (
                            <View style={styles.badgeStatusNeedsRevision}>
                              <Text style={styles.badgeStatusNeedsRevisionText}>⚠️ รอแก้ไข (ให้แก้ไขเอกสาร)</Text>
                            </View>
                          ) : (
                            <View style={styles.badgeStatusPending}>
                              <Text style={styles.badgeStatusPendingText}>⏳ รอตรวจสอบ (Pending)</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.timeText}>
                          สมัครเมื่อ: {new Date(m.created_at).toLocaleDateString('th-TH')}
                        </Text>
                      </View>

                      {/* Rejection notice box if status is needs_revision */}
                      {(m.status === 'needs_revision' || m.status === 'rejected') && (
                        <View style={styles.rejectionNoticeCard}>
                          <View style={styles.rejectionNoticeHeader}>
                            <Text style={styles.rejectionNoticeTitle}>⚠️ รายการนี้ถูกส่งกลับให้แก้ไข (สถานะ: รอแก้ไข)</Text>
                            {m.rejected_at && (
                              <Text style={styles.rejectionNoticeTime}>
                                {new Date(m.rejected_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                              </Text>
                            )}
                          </View>
                          <Text style={styles.rejectionNoticeBody}>
                            เหตุผลที่แจ้งให้ร้านค้าแก้ไข: <Text style={{ color: '#B45309', fontWeight: '700' }}>"{m.rejection_reason}"</Text>
                          </Text>
                          <Text style={styles.rejectionNoticeSub}>
                            ระบบได้ส่งการแจ้งเตือนไปยังร้านค้าแล้ว กำลังรอผู้สมัครเปิดแอปเพื่อแก้ไขและส่งเอกสารใหม่
                          </Text>
                        </View>
                      )}

                      <Text style={styles.merchantShopName}>{m.title}</Text>
                      <Text style={styles.merchantOwnerText}>
                        เจ้าของ: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{m.full_name}</Text> · โทร: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{m.phone}</Text>
                      </Text>

                      {/* Storefront Photo Thumbnail */}
                      {m.storefront_image_url && (
                        <TouchableOpacity
                          style={styles.storefrontThumbContainer}
                          onPress={() => handleOpenFullscreenPhoto(m.storefront_image_url!, `รูปหน้าร้าน: ${m.title}`)}
                          activeOpacity={0.8}
                        >
                          <Image
                            source={{ uri: m.storefront_image_url }}
                            style={styles.storefrontPhoto}
                            resizeMode="cover"
                          />
                          <View style={styles.zoomOverlayBadge}>
                            <Text style={styles.zoomOverlayText}>แตะเพื่อดูภาพขนาดเต็ม</Text>
                          </View>
                        </TouchableOpacity>
                      )}

                      {/* Location & GPS Info */}
                      <View style={styles.locationSummaryBox}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.locSummaryLabel}>ที่ตั้งร้านค้า:</Text>
                          <Text style={styles.locSummaryText} numberOfLines={2}>
                            {m.merchant_profile?.address_text || m.info}
                          </Text>
                          <Text style={styles.locGpsText}>
                            พิกัด GPS: {lat.toFixed(4)}, {lng.toFixed(4)}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.mapPinBtn}
                          onPress={() => handleOpenGoogleMaps(lat, lng)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.mapPinBtnText}>เปิด Maps</Text>
                        </TouchableOpacity>
                      </View>

                      {/* Bank & GP Summary */}
                      <View style={styles.metaBox}>
                        <Text style={styles.metaText}>
                          บัญชีรับเงิน: <Text style={{ color: '#0F172A', fontWeight: '700' }}>{m.bank}</Text>
                        </Text>
                        <View
                          style={[
                            styles.gpBadge,
                            isLaundryMerchant && { backgroundColor: '#F0F9FF', borderColor: '#BAE6FD' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.gpBadgeText,
                              isLaundryMerchant && { color: '#0369A1' },
                            ]}
                          >
                            {isLaundryMerchant
                              ? 'บริการซัก-อบผ้า: GP 0% ค่าตู้/ซอง • ค่าบริการ 25฿/35฿ • ค่าระบบคนซัก 2฿ & ลูกค้า 2฿ • PromptPay QR'
                              : 'สัญญา GP ขั้นบันได (3% / 7% / 10%) • ยอดสุทธิโอนตามยอดถอนจริง'}
                          </Text>
                        </View>
                      </View>

                      {/* Deep Audit Button & Print Button */}
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                        <TouchableOpacity
                          style={[styles.deepAuditBtn, { flex: 1, marginTop: 0 }]}
                          onPress={() => {
                            setSelectedUserForAudit(m);
                            setAuditModalVisible(true);
                          }}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.deepAuditBtnText}>
                            ตรวจสอบข้อมูลละเอียด →
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.cardPrintBtn}
                          onPress={() => handleOpenPrintFromAudit(m)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.cardPrintBtnText}>🖨️ พิมพ์ A4</Text>
                        </TouchableOpacity>
                      </View>

                      {/* Quick Action Buttons */}
                      <View style={styles.actionsRow}>
                        {canDisqualifyApps && (
                          <TouchableOpacity
                            style={{
                              backgroundColor: '#FEE2E2',
                              borderWidth: 1.5,
                              borderColor: '#DC2626',
                              paddingHorizontal: 12,
                              paddingVertical: 10,
                              borderRadius: 8,
                              justifyContent: 'center',
                              alignItems: 'center',
                            }}
                            disabled={isProcessing}
                            onPress={() => handleDirectDisqualify(m)}
                            activeOpacity={0.8}
                          >
                            <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800' }}>
                              🚫 ไม่ผ่าน / ลบทิ้ง
                            </Text>
                          </TouchableOpacity>
                        )}

                        <TouchableOpacity
                          style={[
                            styles.rejectBtn,
                            (m.status === 'needs_revision' || m.status === 'rejected') && styles.rejectBtnSecondary,
                            { flex: 1 },
                          ]}
                          disabled={isProcessing}
                          onPress={() => handleOpenUserRejectModal(m)}
                        >
                          <Text
                            style={[
                              styles.rejectBtnText,
                              (m.status === 'needs_revision' || m.status === 'rejected') && { color: '#B45309' },
                            ]}
                          >
                            {m.status === 'needs_revision' || m.status === 'rejected' ? '✏️ แก้ไขเหตุผล' : 'ขอให้แก้ไข'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.approveBtnGreen, { flex: 1.2 }]}
                          disabled={isProcessing}
                          onPress={() => handleVerifyUser(m.user_id, 'merchant', true)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnGreenText}>อนุมัติเปิดร้านทันที</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 2: ไรเดอร์สมัครใหม่ */}
          {activeTab === 'riders' && (
            <>
              {pendingRiders.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="scooter" color="#0F172A" size={44} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>ไม่มีไรเดอร์รอการตรวจสอบ</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อมีผู้สมัครเป็นไรเดอร์ส่งอาหาร ข้อมูลเอกสารจะปรากฏที่นี่
                  </Text>
                </View>
              ) : (
                pendingRiders.map((r) => {
                  const isProcessing = processingId === r.user_id;

                  return (
                    <View key={r.user_id} style={styles.cardRider}>
                      <View style={styles.cardTopRow}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <View style={styles.badgeRider}>
                            <Text style={styles.badgeRiderText}>ใบสมัครไรเดอร์ส่งอาหาร</Text>
                          </View>
                          {r.status === 'needs_revision' || r.status === 'rejected' ? (
                            <View style={styles.badgeStatusNeedsRevision}>
                              <Text style={styles.badgeStatusNeedsRevisionText}>⚠️ รอแก้ไข (ให้แก้ไขเอกสาร)</Text>
                            </View>
                          ) : (
                            <View style={styles.badgeStatusPending}>
                              <Text style={styles.badgeStatusPendingText}>⏳ รอตรวจสอบ (Pending)</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.timeText}>
                          สมัครเมื่อ: {new Date(r.created_at).toLocaleDateString('th-TH')}
                        </Text>
                      </View>

                      {/* Rejection notice box if status is needs_revision */}
                      {(r.status === 'needs_revision' || r.status === 'rejected') && (
                        <View style={styles.rejectionNoticeCard}>
                          <View style={styles.rejectionNoticeHeader}>
                            <Text style={styles.rejectionNoticeTitle}>⚠️ รายการนี้ถูกส่งกลับให้แก้ไข (สถานะ: รอแก้ไข)</Text>
                            {r.rejected_at && (
                              <Text style={styles.rejectionNoticeTime}>
                                {new Date(r.rejected_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                              </Text>
                            )}
                          </View>
                          <Text style={styles.rejectionNoticeBody}>
                            เหตุผลที่แจ้งให้ไรเดอร์แก้ไข: <Text style={{ color: '#B45309', fontWeight: '700' }}>"{r.rejection_reason}"</Text>
                          </Text>
                          <Text style={styles.rejectionNoticeSub}>
                            ระบบได้ส่งการแจ้งเตือนไปยังไรเดอร์แล้ว กำลังรอผู้สมัครเปิดแอปเพื่อแก้ไขและส่งเอกสารใหม่
                          </Text>
                        </View>
                      )}

                      <Text style={styles.riderName}>{r.title}</Text>
                      <Text style={styles.riderContact}>
                        ชื่อจริง: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{r.full_name}</Text> · โทร: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{r.phone}</Text>
                      </Text>

                      <View style={styles.metaBox}>
                        <Text style={styles.metaText}>ข้อมูล: {r.info}</Text>
                        <Text style={styles.metaText}>ใบขับขี่: <Text style={{ color: '#0F172A', fontWeight: '700' }}>{r.license_no || 'มีใบขับขี่'}</Text></Text>
                        {r.gps_lat && r.gps_lng && (
                          <Text style={styles.metaText}>พิกัด GPS: {r.gps_lat}, {r.gps_lng} (โซน: {r.zone})</Text>
                        )}
                        <Text style={styles.metaText}>บัญชีรับเงินค่ารอบ: <Text style={{ color: '#0F172A', fontWeight: '700' }}>{r.bank}</Text></Text>
                        <Text style={styles.metaText}>เงื่อนไขค่ารอบ: ไรเดอร์รับ 100% ของค่าส่งตามระยะทางจริง</Text>
                      </View>

                      {/* Driver License & Vehicle Photo Thumbnails on Card */}
                      {(r.driver_license_photo_url || r.vehicle_photo_url) && (
                        <View style={{ flexDirection: 'row', gap: 10, marginVertical: 8 }}>
                          {r.driver_license_photo_url && (
                            <TouchableOpacity
                              style={{ flex: 1 }}
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  r.driver_license_photo_url!,
                                  `รูปใบขับขี่: ${r.full_name} (${r.license_no || '-'})`
                                )
                              }
                              activeOpacity={0.85}
                            >
                              <Image
                                source={{ uri: r.driver_license_photo_url }}
                                style={styles.storefrontPhoto}
                                resizeMode="cover"
                              />
                              <Text style={{ color: '#0F172A', fontSize: 11, fontWeight: '700', marginTop: 4 }}>
                                ใบขับขี่ (แตะเพื่อซูม)
                              </Text>
                            </TouchableOpacity>
                          )}
                          {r.vehicle_photo_url && (
                            <TouchableOpacity
                              style={{ flex: 1 }}
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  r.vehicle_photo_url!,
                                  `รูปยานพาหนะ: ${r.vehicle_plate || r.full_name}`
                                )
                              }
                              activeOpacity={0.85}
                            >
                              <Image
                                source={{ uri: r.vehicle_photo_url }}
                                style={styles.storefrontPhoto}
                                resizeMode="cover"
                              />
                              <Text style={{ color: '#0F172A', fontSize: 11, fontWeight: '700', marginTop: 4 }}>
                                ทะเบียนรถ (แตะเพื่อซูม)
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}

                      {/* Deep Audit Button & Print Button for Rider */}
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                        <TouchableOpacity
                          style={[styles.deepAuditBtn, { flex: 1, marginTop: 0 }]}
                          onPress={() => {
                            setSelectedUserForAudit(r);
                            setAuditModalVisible(true);
                          }}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.deepAuditBtnText}>
                            ตรวจสอบข้อมูลไรเดอร์ละเอียด →
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.cardPrintBtn}
                          onPress={() => handleOpenPrintFromAudit(r)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.cardPrintBtnText}>🖨️ พิมพ์ A4</Text>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.actionsRow}>
                        {canDisqualifyApps && (
                          <TouchableOpacity
                            style={{
                              backgroundColor: '#FEE2E2',
                              borderWidth: 1.5,
                              borderColor: '#DC2626',
                              paddingHorizontal: 12,
                              paddingVertical: 10,
                              borderRadius: 8,
                              justifyContent: 'center',
                              alignItems: 'center',
                            }}
                            disabled={isProcessing}
                            onPress={() => handleDirectDisqualify(r)}
                            activeOpacity={0.8}
                          >
                            <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800' }}>
                              🚫 ไม่ผ่าน / ลบทิ้ง
                            </Text>
                          </TouchableOpacity>
                        )}

                        <TouchableOpacity
                          style={[
                            styles.rejectBtn,
                            (r.status === 'needs_revision' || r.status === 'rejected') && styles.rejectBtnSecondary,
                            { flex: 1 },
                          ]}
                          disabled={isProcessing}
                          onPress={() => handleOpenUserRejectModal(r)}
                        >
                          <Text
                            style={[
                              styles.rejectBtnText,
                              (r.status === 'needs_revision' || r.status === 'rejected') && { color: '#B45309' },
                            ]}
                          >
                            {r.status === 'needs_revision' || r.status === 'rejected' ? '✏️ แก้ไขเหตุผล' : 'ขอให้แก้ไข'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.approveBtnOrange, { flex: 1.2 }]}
                          disabled={isProcessing}
                          onPress={() => handleVerifyUser(r.user_id, 'rider', true)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnOrangeText}>อนุมัติไรเดอร์</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 3: ขอแก้ข้อมูลร้านค้า (Merchant Profile Edits) */}
          {activeTab === 'merchant_edits' && canSeeEditRequests && (
            <>
              {pendingMerchantEdits.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="edit" color="#0F172A" size={44} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>ไม่มีคำขอแก้ไขข้อมูลสำคัญ</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อร้านค้าขอเปลี่ยนเบอร์โทรศัพท์, ข้อมูลบัญชีธนาคาร หรือชื่อเจ้าของร้าน คำขอจะแสดงที่นี่เพื่อรอการอนุมัติ
                  </Text>
                </View>
              ) : (
                pendingMerchantEdits.map((req) => {
                  const isProcessing = processingId === req.id;
                  const hasOwnerDiff = req.requested_data.owner_name !== req.current_data.owner_name;
                  const hasPhoneDiff = req.requested_data.phone !== req.current_data.phone;
                  const hasBankDiff =
                    req.requested_data.bank_name !== req.current_data.bank_name ||
                    req.requested_data.bank_account !== req.current_data.bank_account;
                  const hasAddressDiff = Boolean(
                    req.requested_data.address_text &&
                    req.requested_data.address_text !== req.current_data.address_text
                  );
                  const hasLocationDiff = Boolean(
                    req.requested_data.lat !== undefined &&
                    (req.requested_data.lat !== req.current_data.lat ||
                     req.requested_data.lng !== req.current_data.lng)
                  );

                  return (
                    <View key={req.id} style={styles.cardMerchantEdit}>
                      <View style={styles.cardTopRow}>
                        <View style={styles.badgeAmber}>
                          <Text style={styles.badgeAmberText}>คำขอเปลี่ยนข้อมูลสำคัญ & ตำแหน่งร้าน</Text>
                        </View>
                        <Text style={styles.timeText}>
                          ยื่นเมื่อ: {new Date(req.created_at).toLocaleDateString('th-TH')}
                        </Text>
                      </View>

                      <Text style={styles.editShopName}>{req.shop_name}</Text>
                      <Text style={styles.editIdText}>รหัสคำขอ: {req.id}</Text>

                      {/* Diff Comparison Box */}
                      <View style={styles.diffComparisonBox}>
                        <Text style={styles.diffComparisonHeader}>
                          รายการข้อมูลสำคัญที่ขอเปลี่ยนแปลง (ก่อน ➔ หลัง):
                        </Text>

                        {/* Owner Name Diff */}
                        <View style={[styles.diffItemBox, hasOwnerDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>ชื่อ-นามสกุลเจ้าของร้าน:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>เดิม: {req.current_data.owner_name}</Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasOwnerDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.owner_name}
                            </Text>
                          </View>
                        </View>

                        {/* Phone Diff */}
                        <View style={[styles.diffItemBox, hasPhoneDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>เบอร์โทรศัพท์มือถือ:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>เดิม: {req.current_data.phone}</Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasPhoneDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.phone}
                            </Text>
                          </View>
                        </View>

                        {/* Bank Diff */}
                        <View style={[styles.diffItemBox, hasBankDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>ข้อมูลบัญชีธนาคารรับเงินโอน:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>
                              เดิม: {req.current_data.bank_name} ({req.current_data.bank_account})
                              {req.current_data.bank_account_name ? ` · ${req.current_data.bank_account_name}` : ''}
                            </Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasBankDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.bank_name} ({req.requested_data.bank_account})
                              {req.requested_data.bank_account_name ? ` · ${req.requested_data.bank_account_name}` : ''}
                            </Text>
                          </View>
                        </View>

                        {/* Address Diff */}
                        {(hasAddressDiff || req.requested_data.address_text) && (
                          <View style={[styles.diffItemBox, hasAddressDiff && styles.diffItemBoxChanged]}>
                            <Text style={styles.diffItemTitle}>ที่อยู่ร้านค้า:</Text>
                            <View style={styles.diffValueRow}>
                              <Text style={styles.diffOldVal}>เดิม: {req.current_data.address_text || '-'}</Text>
                              <Text style={styles.diffArrow}>➔</Text>
                              <Text style={[styles.diffNewVal, hasAddressDiff && styles.diffNewValHighlight]}>
                                ใหม่: {req.requested_data.address_text || '-'}
                              </Text>
                            </View>
                          </View>
                        )}

                        {/* Location / GPS Pin Diff */}
                        {(hasLocationDiff || req.requested_data.lat !== undefined) && (
                          <View style={[styles.diffItemBox, hasLocationDiff && styles.diffItemBoxChanged]}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
                              <Text style={styles.diffItemTitle}>ตำแหน่งปักหมุดแผนที่ (GPS):</Text>
                              <TouchableOpacity
                                style={styles.mapLinkBtn}
                                onPress={() => {
                                  const nLat = Number(req.requested_data.lat ?? req.current_data.lat);
                                  const nLng = Number(req.requested_data.lng ?? req.current_data.lng);
                                  const targetLat = Number.isFinite(nLat) && nLat !== 0 ? nLat : 16.9688;
                                  const targetLng = Number.isFinite(nLng) && nLng !== 0 ? nLng : 103.2185;
                                  const url = `https://www.google.com/maps/search/?api=1&query=${targetLat},${targetLng}`;
                                  if (Platform.OS === 'web') {
                                    window.open(url, '_blank', 'noopener,noreferrer');
                                  } else {
                                    Linking.openURL(url).catch(() => {});
                                  }
                                }}
                                activeOpacity={0.8}
                              >
                                <Text style={styles.mapLinkBtnText}>🧭 เปิดดูหมุดใหม่ใน Google Maps</Text>
                              </TouchableOpacity>
                            </View>

                            {(() => {
                              const movedLabel = calculateMovedDistanceLabel(
                                req.current_data.lat,
                                req.current_data.lng,
                                req.requested_data.lat,
                                req.requested_data.lng
                              );
                              return movedLabel ? (
                                <Text
                                  style={{
                                    fontSize: 12,
                                    fontWeight: '800',
                                    color: hasLocationDiff ? '#B45309' : '#475569',
                                    marginBottom: 4,
                                  }}
                                >
                                  📏 {movedLabel}
                                </Text>
                              ) : null;
                            })()}

                            <View style={styles.diffValueRow}>
                              <Text style={styles.diffOldVal}>
                                เดิม: ({req.current_data.lat?.toFixed(5) || '-'}, {req.current_data.lng?.toFixed(5) || '-'})
                              </Text>
                              <Text style={styles.diffArrow}>➔</Text>
                              <Text style={[styles.diffNewVal, hasLocationDiff && styles.diffNewValHighlight]}>
                                ใหม่: ({req.requested_data.lat?.toFixed(5) || '-'}, {req.requested_data.lng?.toFixed(5) || '-'})
                              </Text>
                            </View>

                            {req.requested_data.location_landmark ? (
                              <Text style={styles.diffLandmarkNote}>
                                จุดสังเกต: {req.requested_data.location_landmark}
                              </Text>
                            ) : null}

                            {/* Embedded Google Maps Pin Preview for Admin */}
                            {Platform.OS === 'web' && req.requested_data.lat && req.requested_data.lng && (
                              <View style={styles.adminMapPreviewBox}>
                                {/* @ts-ignore */}
                                <iframe
                                  title={`Admin Pin Preview ${req.id}`}
                                  src={`https://maps.google.com/maps?q=${req.requested_data.lat},${req.requested_data.lng}&z=17&output=embed`}
                                  width="100%"
                                  height="180"
                                  style={{
                                    border: 0,
                                    width: '100%',
                                    height: 180,
                                    borderRadius: 8,
                                    backgroundColor: '#FFFFFF',
                                  }}
                                  loading="lazy"
                                />
                              </View>
                            )}
                          </View>
                        )}

                        {/* Reason */}
                        {req.requested_data.reason && (
                          <View style={styles.reasonBox}>
                            <Text style={styles.reasonLabel}>เหตุผลที่ร้านค้าระบุ:</Text>
                            <Text style={styles.reasonText}>{req.requested_data.reason}</Text>
                          </View>
                        )}
                      </View>

                      {/* Supporting Photo (Bookbank / ID) & Storefront Photo */}
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                        {req.requested_data.supporting_photo_url && (
                          <View style={{ marginTop: 10, flex: 1, minWidth: 160 }}>
                            <Text style={styles.docLabel}>หลักฐานแนบประกอบ (สมุดบัญชี / เอกสาร):</Text>
                            <TouchableOpacity
                              style={styles.docThumbContainer}
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  req.requested_data.supporting_photo_url!,
                                  `หลักฐานแก้ไขข้อมูล: ${req.shop_name}`
                                )
                              }
                              activeOpacity={0.8}
                            >
                              <Image
                                source={{ uri: req.requested_data.supporting_photo_url }}
                                style={styles.docThumbImage}
                                resizeMode="cover"
                              />
                              <View style={styles.zoomOverlayBadge}>
                                <Text style={styles.zoomOverlayText}>แตะเพื่อดูภาพขนาดเต็ม</Text>
                              </View>
                            </TouchableOpacity>
                          </View>
                        )}
                        {req.requested_data.storefront_photo_url && (
                          <View style={{ marginTop: 10, flex: 1, minWidth: 160 }}>
                            <Text style={styles.docLabel}>รูปถ่ายหน้าร้านจริง ณ ตำแหน่งที่ขอย้าย:</Text>
                            <TouchableOpacity
                              style={styles.docThumbContainer}
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  req.requested_data.storefront_photo_url!,
                                  `รูปหน้าร้านตำแหน่งใหม่: ${req.shop_name}`
                                )
                              }
                              activeOpacity={0.8}
                            >
                              <Image
                                source={{ uri: req.requested_data.storefront_photo_url }}
                                style={styles.docThumbImage}
                                resizeMode="cover"
                              />
                              <View style={styles.zoomOverlayBadge}>
                                <Text style={styles.zoomOverlayText}>ซูมดูรูปหน้าร้าน</Text>
                              </View>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>

                      {/* Action Buttons */}
                      <View style={styles.editActionRow}>
                        <TouchableOpacity
                          style={[styles.approveEditBtn, isProcessing && { opacity: 0.6 }]}
                          onPress={() => {
                            showAlert(
                              'ยืนยันอนุมัติแก้ไขข้อมูลร้านค้า',
                              `ต้องการอนุมัติคำขอแก้ไขข้อมูลสำคัญของร้าน "${req.shop_name}" ใช่หรือไม่? (ข้อมูลจะมีผลใช้งานทันที)`,
                              [
                                { text: 'ยกเลิก', style: 'cancel' },
                                { text: 'ยืนยันอนุมัติ', onPress: () => handleApproveMerchantEdit(req) },
                              ]
                            );
                          }}
                          disabled={isProcessing}
                          activeOpacity={0.8}
                        >
                          {isProcessing ? (
                            <ActivityIndicator size="small" color="#000000" />
                          ) : (
                            <Text style={styles.approveEditBtnText}>อนุมัติการแก้ไข</Text>
                          )}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.rejectEditBtn, isProcessing && { opacity: 0.6 }]}
                          onPress={() => handleOpenRejectModal(req)}
                          disabled={isProcessing}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.rejectEditBtnText}>ปฏิเสธคำขอ</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 4: ขอแก้ข้อมูลไรเดอร์ */}
          {activeTab === 'rider_edits' && canSeeEditRequests && (
            <>
              {pendingRiderEdits.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="scooter" color="#0F172A" size={44} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>ไม่มีคำขอแก้ไขข้อมูลไรเดอร์รออนุมัติ</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อไรเดอร์กดขอแก้ไขข้อมูลสำคัญ (ใบขับขี่ / ทะเบียนรถ / เบอร์โทร / บัญชีรับเงิน) ข้อมูลจะขึ้นให้ตรวจสอบที่นี่ทันที
                  </Text>
                </View>
              ) : (
                pendingRiderEdits.map((req) => {
                  const isProcessing = processingId === req.id;
                  const hasNameDiff = req.requested_data.full_name !== req.current_data.full_name;
                  const hasPhoneDiff = req.requested_data.phone !== req.current_data.phone;
                  const hasLicenseDiff = req.requested_data.license_no !== req.current_data.license_no;
                  const hasPlateDiff = req.requested_data.vehicle_plate !== req.current_data.vehicle_plate;
                  const hasVehicleTypeDiff =
                    String(req.requested_data.vehicle_type || '') !==
                    String(req.current_data.vehicle_type || '');
                  const hasVehicleModelDiff =
                    String(req.requested_data.vehicle_model || '') !==
                    String(req.current_data.vehicle_model || '');
                  const hasDualVehicleDiff =
                    String(req.requested_data.motorcycle_plate || '') !==
                      String(req.current_data.motorcycle_plate || '') ||
                    String(req.requested_data.motorcycle_model || '') !==
                      String(req.current_data.motorcycle_model || '') ||
                    String(req.requested_data.motorcycle_license_no || '') !==
                      String(req.current_data.motorcycle_license_no || '') ||
                    String(req.requested_data.car_plate || '') !==
                      String(req.current_data.car_plate || '') ||
                    String(req.requested_data.car_model || '') !==
                      String(req.current_data.car_model || '') ||
                    String(req.requested_data.car_license_no || '') !==
                      String(req.current_data.car_license_no || '');
                  const hasAnyVehicleDiff =
                    hasPlateDiff || hasVehicleTypeDiff || hasVehicleModelDiff || hasDualVehicleDiff;
                  const hasBankDiff =
                    req.requested_data.bank_name !== req.current_data.bank_name ||
                    req.requested_data.bank_account !== req.current_data.bank_account;

                  return (
                    <View key={req.id} style={styles.cardMerchantEdit}>
                      {/* Top Header */}
                      <View style={styles.cardTopRow}>
                        <View style={styles.badgeAmber}>
                          <Text style={styles.badgeAmberText}>
                            คำขอแก้ไขข้อมูลสำคัญของไรเดอร์
                          </Text>
                        </View>
                        <Text style={styles.timeText}>
                          ยื่นเมื่อ: {new Date(req.created_at).toLocaleDateString('th-TH')}
                        </Text>
                      </View>

                      {/* Rider Details */}
                      <Text style={styles.editShopName}>{req.rider_name}</Text>
                      <Text style={styles.merchantOwnerText}>
                        ไรเดอร์ ID: #{req.rider_id} · ทะเบียนเดิม: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{req.current_data.vehicle_plate}</Text> · โทร: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{req.current_data.phone}</Text>
                      </Text>

                      {/* Before / After Comparison */}
                      <View style={styles.diffComparisonBox}>
                        <Text style={styles.diffComparisonHeader}>เปรียบเทียบข้อมูลที่ขอเปลี่ยนแปลง (Before ➔ After):</Text>

                        {/* Full Name Diff */}
                        <View style={[styles.diffItemBox, hasNameDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>ชื่อ-นามสกุลจริงไรเดอร์:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>เดิม: {req.current_data.full_name}</Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasNameDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.full_name}
                            </Text>
                          </View>
                        </View>

                        {/* Phone Diff */}
                        <View style={[styles.diffItemBox, hasPhoneDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>เบอร์โทรศัพท์มือถือ:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>เดิม: {req.current_data.phone}</Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasPhoneDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.phone}
                            </Text>
                          </View>
                        </View>

                        {/* License No Diff */}
                        <View style={[styles.diffItemBox, hasLicenseDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>เลขที่ใบอนุญาตขับขี่:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>เดิม: {req.current_data.license_no || '-'}</Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasLicenseDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.license_no}
                            </Text>
                          </View>
                        </View>

                        {/* Vehicle Type, Make/Model/Color, Plate & Dual-Vehicle Diff */}
                        <View style={[styles.diffItemBox, hasAnyVehicleDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>
                            ข้อมูลยานพาหนะ (ประเภท / ทะเบียน / ยี่ห้อ-รุ่น-สีรถ):
                          </Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>
                              เดิม: [{req.current_data.vehicle_type || 'motorcycle'}] {req.current_data.vehicle_plate || '-'} ({req.current_data.vehicle_model || '-'})
                            </Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasAnyVehicleDiff && styles.diffNewValHighlight]}>
                              ใหม่: [{req.requested_data.vehicle_type || 'motorcycle'}] {req.requested_data.vehicle_plate || '-'} ({req.requested_data.vehicle_model || '-'})
                            </Text>
                          </View>
                          {(req.requested_data.vehicle_type === 'dual' ||
                            req.current_data.vehicle_type === 'dual' ||
                            hasDualVehicleDiff) && (
                            <View style={{ marginTop: 6, gap: 3 }}>
                              <Text style={{ fontSize: 12, color: '#334155', fontWeight: '700' }}>
                                🏍️ จยย.: เดิม {req.current_data.motorcycle_plate || '-'} ({req.current_data.motorcycle_model || '-'} • ใบขับขี่ {req.current_data.motorcycle_license_no || '-'}) ➔ ใหม่ {req.requested_data.motorcycle_plate || '-'} ({req.requested_data.motorcycle_model || '-'} • ใบขับขี่ {req.requested_data.motorcycle_license_no || '-'})
                              </Text>
                              <Text style={{ fontSize: 12, color: '#334155', fontWeight: '700' }}>
                                🚗 รถยนต์: เดิม {req.current_data.car_plate || '-'} ({req.current_data.car_model || '-'} • ใบขับขี่ {req.current_data.car_license_no || '-'}) ➔ ใหม่ {req.requested_data.car_plate || '-'} ({req.requested_data.car_model || '-'} • ใบขับขี่ {req.requested_data.car_license_no || '-'})
                              </Text>
                            </View>
                          )}
                        </View>

                        {/* Bank Diff */}
                        <View style={[styles.diffItemBox, hasBankDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>ข้อมูลบัญชีธนาคารรับเงินค่ารอบ:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>
                              เดิม: {req.current_data.bank_name} ({req.current_data.bank_account})
                              {req.current_data.bank_account_name ? ` · ${req.current_data.bank_account_name}` : ''}
                            </Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasBankDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.bank_name} ({req.requested_data.bank_account})
                              {req.requested_data.bank_account_name ? ` · ${req.requested_data.bank_account_name}` : ''}
                            </Text>
                          </View>
                        </View>

                        {/* Reason */}
                        {req.requested_data.reason && (
                          <View style={styles.reasonBox}>
                            <Text style={styles.reasonLabel}>เหตุผลที่ไรเดอร์ระบุ:</Text>
                            <Text style={styles.reasonText}>{req.requested_data.reason}</Text>
                          </View>
                        )}
                      </View>

                      {/* Photos Row (Driver License / Vehicle / Bookbank) */}
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
                        {req.requested_data.driver_license_photo_url && (
                          <View style={{ flex: 1, minWidth: 150 }}>
                            <Text style={styles.docLabel}>รูปถ่ายใบขับขี่ใหม่:</Text>
                            <TouchableOpacity
                              style={styles.docThumbContainer}
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  req.requested_data.driver_license_photo_url!,
                                  `รูปใบขับขี่: ${req.rider_name} (เลขที่: ${req.requested_data.license_no})`
                                )
                              }
                              activeOpacity={0.8}
                            >
                              <Image
                                source={{ uri: req.requested_data.driver_license_photo_url }}
                                style={styles.docThumbImage}
                                resizeMode="cover"
                              />
                              <View style={styles.zoomOverlayBadge}>
                                <Text style={styles.zoomOverlayText}>ซูมดูใบขับขี่</Text>
                              </View>
                            </TouchableOpacity>
                          </View>
                        )}

                        {req.requested_data.vehicle_photo_url && (
                          <View style={{ flex: 1, minWidth: 150 }}>
                            <Text style={styles.docLabel}>รูปถ่ายยานพาหนะ:</Text>
                            <TouchableOpacity
                              style={styles.docThumbContainer}
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  req.requested_data.vehicle_photo_url!,
                                  `รูปยานพาหนะ: ${req.rider_name} (${req.requested_data.vehicle_plate})`
                                )
                              }
                              activeOpacity={0.8}
                            >
                              <Image
                                source={{ uri: req.requested_data.vehicle_photo_url }}
                                style={styles.docThumbImage}
                                resizeMode="cover"
                              />
                              <View style={styles.zoomOverlayBadge}>
                                <Text style={styles.zoomOverlayText}>ซูมดูรูปตัวรถ</Text>
                              </View>
                            </TouchableOpacity>
                          </View>
                        )}

                        {req.requested_data.supporting_photo_url && (
                          <View style={{ flex: 1, minWidth: 150 }}>
                            <Text style={styles.docLabel}>รูปหน้าสมุดบัญชี:</Text>
                            <TouchableOpacity
                              style={styles.docThumbContainer}
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  req.requested_data.supporting_photo_url!,
                                  `รูปสมุดบัญชี: ${req.rider_name}`
                                )
                              }
                              activeOpacity={0.8}
                            >
                              <Image
                                source={{ uri: req.requested_data.supporting_photo_url }}
                                style={styles.docThumbImage}
                                resizeMode="cover"
                              />
                              <View style={styles.zoomOverlayBadge}>
                                <Text style={styles.zoomOverlayText}>ซูมดูสมุดบัญชี</Text>
                              </View>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>

                      {/* Action Buttons */}
                      <View style={styles.editActionRow}>
                        <TouchableOpacity
                          style={[styles.approveEditBtn, isProcessing && { opacity: 0.6 }]}
                          onPress={() => {
                            showAlert(
                              'ยืนยันอนุมัติแก้ไขข้อมูลไรเดอร์',
                              `ต้องการอนุมัติคำขอแก้ไขข้อมูลสำคัญของไรเดอร์ "${req.rider_name}" ใช่หรือไม่? (ข้อมูลจะมีผลใช้งานทันที)`,
                              [
                                { text: 'ยกเลิก', style: 'cancel' },
                                { text: 'ยืนยันอนุมัติ', onPress: () => handleApproveRiderEdit(req) },
                              ]
                            );
                          }}
                          disabled={isProcessing}
                          activeOpacity={0.8}
                        >
                          {isProcessing ? (
                            <ActivityIndicator size="small" color="#000000" />
                          ) : (
                            <Text style={styles.approveEditBtnText}>อนุมัติการแก้ไข</Text>
                          )}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.rejectEditBtn, isProcessing && { opacity: 0.6 }]}
                          onPress={() => handleOpenRiderRejectModal(req)}
                          disabled={isProcessing}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.rejectEditBtnText}>ปฏิเสธคำขอ</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 5: แจ้งถอนเงิน On-Demand Payout (Super Admin Personal Bank + Mandatory Slip/Ref Proof) */}
          {activeTab === 'withdrawals' && canApproveWithdrawals && (
            <>
              {/* Owner Personal Settlement Bank Banner */}
              <View style={styles.ownerBankBanner}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <TabIcon name="bank" color="#0F172A" size={18} />
                    <Text style={styles.ownerBankTitle}>บัญชีส่วนตัว Super Admin สำหรับโอนจ่าย</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.ownerBankConfigLink}
                    onPress={() => router.push('/(admin)/admins')}
                  >
                    <Text style={styles.ownerBankConfigLinkText}>ตั้งค่าบัญชี</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.ownerBankDetail}>
                  {ownerBank?.bank_name || 'ธนาคารกสิกรไทย (KBank)'} • เลขบัญชี{' '}
                  <Text style={{ color: '#0F172A', fontWeight: '900' }}>
                    {ownerBank?.account_number || '098-8-12345-6'}
                  </Text>{' '}
                  ({ownerBank?.account_holder_name || 'บัญชีส่วนตัวเจ้าของระบบ'})
                </Text>
                <Text style={styles.ownerBankNote}>
                  * ช่วงเริ่มต้นเงินผ่านบัญชีส่วนตัวเจ้าของระบบ กรุณาแนบสลิปการโอนหรือกรอกเลขที่อ้างอิงทุกครั้งก่อนกดโอนสำเร็จ
                </Text>
              </View>

              {/* Sub-view Switch: Pending vs Paid History */}
              <View style={styles.wdSubToggleRow}>
                <TouchableOpacity
                  style={[styles.wdSubBtn, withdrawalSubView === 'pending' && styles.wdSubBtnActive]}
                  onPress={() => setWithdrawalSubView('pending')}
                >
                  <Text style={[styles.wdSubText, withdrawalSubView === 'pending' && styles.wdSubTextActive]}>
                    รอโอนเงิน ({pendingWithdrawals.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.wdSubBtn, withdrawalSubView === 'completed' && styles.wdSubBtnActiveGreen]}
                  onPress={() => setWithdrawalSubView('completed')}
                >
                  <Text style={[styles.wdSubText, withdrawalSubView === 'completed' && styles.wdSubTextActiveGreen]}>
                    โอนแล้วพร้อมหลักฐาน ({completedWithdrawals.length})
                  </Text>
                </TouchableOpacity>
              </View>

              {withdrawalSubView === 'pending' ? (
                pendingWithdrawals.length === 0 ? (
                  <View style={styles.emptyContainer}>
                    <TabIcon name="bank" color="#0F172A" size={44} style={{ marginBottom: 12 }} />
                    <Text style={styles.emptyTitle}>ไม่มีคำขอแจ้งถอนเงินรอโอน</Text>
                    <Text style={styles.emptySubtitle}>
                      เมื่อร้านค้าหรือไรเดอร์กดแจ้งถอนเงินสดเข้าบัญชี รายการจะขึ้นแจ้งเตือนที่นี่ทันที
                    </Text>
                  </View>
                ) : (
                  pendingWithdrawals.map((w) => {
                    const isProcessing = processingId === w.id;
                    const isRider = w.requester_type === 'rider';
                    const uploadedSlip = transferSlips[w.id];
                    const hasRefOrSlip = Boolean(transferRefs[w.id]?.trim() || uploadedSlip);

                    return (
                      <View key={w.id} style={styles.cardWithdrawal}>
                        <View style={styles.cardTopRow}>
                          <View style={[styles.badgeWithdrawal, isRider ? styles.badgeWdRider : styles.badgeWdMerchant]}>
                            <Text style={styles.badgeWithdrawalText}>
                              {isRider ? 'ไรเดอร์ขอถอนเงิน' : 'ร้านค้าขอถอนเงิน'}
                            </Text>
                          </View>
                          <Text style={styles.timeText}>
                            {new Date(w.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                          </Text>
                        </View>

                        <View style={styles.wdAmountRow}>
                          <Text style={styles.wdAmountLabel}>ยอดเงินที่ขอถอน:</Text>
                          <Text style={styles.wdAmountValue}>฿{w.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</Text>
                        </View>

                        <Text style={styles.wdRequesterText}>
                          ผู้ขอถอน: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{w.requester_name}</Text>
                          {w.shop_name ? ` (${w.shop_name})` : w.vehicle_plate ? ` (${w.vehicle_plate})` : ''} · โทร:{' '}
                          <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{w.requester_phone}</Text>
                        </Text>

                        <View style={styles.wdBankBox}>
                          <Text style={styles.wdBankTitle}>บัญชีธนาคารปลายทางสำหรับโอนเงิน:</Text>
                          <Text style={styles.wdBankDetail}>ธนาคาร: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{w.bank_name}</Text></Text>
                          <Text style={styles.wdBankDetail}>เลขที่บัญชี: <Text style={{ color: '#0F172A', fontWeight: '900', fontSize: 14 }}>{w.account_number}</Text></Text>
                          <Text style={styles.wdBankDetail}>ชื่อบัญชี: <Text style={{ color: '#0F172A', fontWeight: 'bold' }}>{w.account_holder_name}</Text></Text>
                        </View>

                        {/* Upload Transfer Slip Photo */}
                        <View style={styles.wdSlipUploadBox}>
                          <Text style={styles.refInputLabel}>1. แนบรูปสลิปการโอนเงิน (หรือระบุเลขที่อ้างอิงด้านล่าง):</Text>
                          {uploadedSlip ? (
                            <View style={styles.wdSlipPreviewRow}>
                              <TouchableOpacity
                                onPress={() => handleOpenFullscreenPhoto(uploadedSlip, `สลิปโอนเงินให้ ${w.requester_name}`)}
                              >
                                <Image source={{ uri: uploadedSlip }} style={styles.wdSlipPreviewImg} />
                              </TouchableOpacity>
                              <View style={{ flex: 1, gap: 6 }}>
                                <Text style={{ color: '#15803D', fontSize: 12, fontWeight: '800' }}>
                                  แนบรูปสลิปการโอนเรียบร้อยแล้ว (แตะรูปเพื่อดูขยาย)
                                </Text>
                                <View style={{ flexDirection: 'row', gap: 8 }}>
                                  <TouchableOpacity style={styles.wdChangeSlipBtn} onPress={() => handlePickTransferSlip(w.id)}>
                                    <Text style={styles.wdChangeSlipText}>เปลี่ยนสลิป</Text>
                                  </TouchableOpacity>
                                  <TouchableOpacity
                                    style={styles.wdRemoveSlipBtn}
                                    onPress={() =>
                                      setTransferSlips((prev) => {
                                        const next = { ...prev };
                                        delete next[w.id];
                                        return next;
                                      })
                                    }
                                  >
                                    <Text style={styles.wdRemoveSlipText}>ลบรูป</Text>
                                  </TouchableOpacity>
                                </View>
                              </View>
                            </View>
                          ) : (
                            <TouchableOpacity style={styles.wdPickSlipBtn} onPress={() => handlePickTransferSlip(w.id)}>
                              <TabIcon name="camera" color="#B45309" size={16} />
                              <Text style={styles.wdPickSlipText}>อัปโหลดรูปสลิปโอนเงินจากบัญชีส่วนตัว</Text>
                            </TouchableOpacity>
                          )}
                        </View>

                        {/* Transfer Reference input */}
                        <View style={styles.refInputGroup}>
                          <Text style={styles.refInputLabel}>2. เลขที่การโอน / เลขอ้างอิงสลิปธนาคาร (Transfer Ref):</Text>
                          <TextInput
                            style={styles.refInput}
                            placeholder={`เช่น TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-8842 หรือเลขที่รายการในสลิป`}
                            placeholderTextColor="#94A3B8"
                            value={transferRefs[w.id] || ''}
                            onChangeText={(text) => setTransferRefs((prev) => ({ ...prev, [w.id]: text }))}
                          />
                        </View>

                        <View style={styles.actionsRow}>
                          <TouchableOpacity
                            style={styles.rejectBtn}
                            disabled={isProcessing}
                            onPress={() => {
                              showAlert(
                                'ยืนยันปฏิเสธคำขอถอนเงิน',
                                `ต้องการปฏิเสธคำขอถอนเงิน ฿${w.amount.toLocaleString()} ของ "${w.requester_name}" ใช่หรือไม่?`,
                                [
                                  { text: 'ยกเลิก', style: 'cancel' },
                                  {
                                    text: 'ยืนยันปฏิเสธ',
                                    style: 'destructive',
                                    onPress: () => handleRejectWithdrawal(w),
                                  },
                                ]
                              );
                            }}
                          >
                            <Text style={styles.rejectBtnText}>ปฏิเสธ</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.approveBtnGold, !hasRefOrSlip && { opacity: 0.65 }]}
                            disabled={isProcessing}
                            onPress={() => handleApproveWithdrawal(w)}
                          >
                            {isProcessing ? (
                              <ActivityIndicator color="#000000" />
                            ) : (
                              <Text style={styles.approveBtnGoldText}>แจ้งโอนเงินสำเร็จ</Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })
                )
              ) : completedWithdrawals.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyTitle}>ยังไม่มีประวัติการโอนสำเร็จ</Text>
                </View>
              ) : (
                completedWithdrawals.map((w) => (
                  <View key={w.id} style={[styles.cardWithdrawal, { borderColor: '#86EFAC' }]}>
                    <View style={styles.cardTopRow}>
                      <View style={[styles.badgeWithdrawal, { backgroundColor: '#DCFCE7' }]}>
                        <Text style={[styles.badgeWithdrawalText, { color: '#15803D' }]}>
                          โอนสำเร็จ • {w.requester_type === 'rider' ? 'ไรเดอร์' : 'ร้านค้า'}
                        </Text>
                      </View>
                      <Text style={styles.timeText}>
                        {w.completed_at ? new Date(w.completed_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-'}
                      </Text>
                    </View>
                    <View style={styles.wdAmountRow}>
                      <Text style={styles.wdAmountLabel}>{w.requester_name} ({w.bank_name} {w.account_number})</Text>
                      <Text style={[styles.wdAmountValue, { color: '#15803D' }]}>฿{w.amount.toLocaleString()}</Text>
                    </View>
                    <Text style={{ color: '#475569', fontSize: 12 }}>
                      บัญชีต้นทาง: <Text style={{ color: '#0F172A', fontWeight: '700' }}>{w.sender_bank_name || 'บัญชีส่วนตัว Super Admin'}</Text>
                      {w.sender_account_number ? ` (${w.sender_account_number})` : ''}
                    </Text>
                    <Text style={{ color: '#B45309', fontSize: 12, fontWeight: '800', marginTop: 4 }}>
                      เลขอ้างอิงการโอน: {w.transfer_ref || '-'}
                    </Text>
                    {w.transfer_slip_url ? (
                      <TouchableOpacity
                        style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#F8FAFC', padding: 8, borderRadius: 10 }}
                        onPress={() => void handleOpenWithdrawalSlip(w)}
                        disabled={loadingPayoutSlipId === w.id}
                      >
                        {/^(https?:|data:)/i.test(w.transfer_slip_url) ? (
                          <Image source={{ uri: w.transfer_slip_url }} style={{ width: 52, height: 64, borderRadius: 6 }} />
                        ) : (
                          <View style={{ width: 52, height: 64, borderRadius: 6, backgroundColor: '#E0F2FE', alignItems: 'center', justifyContent: 'center' }}>
                            {loadingPayoutSlipId === w.id ? (
                              <ActivityIndicator size="small" color="#0369A1" />
                            ) : (
                              <Text style={{ fontSize: 18 }}>🧾</Text>
                            )}
                          </View>
                        )}
                        <Text style={{ color: '#0369A1', fontSize: 12, fontWeight: '700' }}>
                          {loadingPayoutSlipId === w.id
                            ? 'กำลังโหลดรูปสลิป...'
                            : 'มีรูปสลิปการโอนแนบอยู่ — แตะเพื่อดูรูปขยาย →'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ))
              )}
            </>
          )}

          {/* TAB 7: รายงานรายจ่ายเกี่ยวกับระบบทั้งหมด (เกิดจากรายการจริง 100%) */}
          {activeTab === 'expenses' && canViewLedger && (() => {
            const allItems = financialSummary?.items || [];
            const manualCount = financialSummary?.editableOperatingCount ?? 0;
            const autoCount = Math.max(0, allItems.length - manualCount);
            const filteredItems = allItems.filter((it) => {
              if (expenseSourceFilter === 'manual_operating') return it.source === 'manual_operating';
              if (expenseSourceFilter === 'auto') return it.source !== 'manual_operating';
              return true;
            });

            return (
              <View style={{ gap: 14 }}>
                {/* Header Info Banner */}
                <View style={styles.expenseHeaderBanner}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.expenseHeaderTitle}>📊 บัญชีรายจ่ายระบบทั้งหมด (System Financial Audit)</Text>
                    <Text style={styles.expenseHeaderSub}>
                      ตรวจสอบรายจ่ายโอนให้ไรเดอร์/ร้านค้า และเพิ่ม-แก้ไข-ลบเงินเดือนพนักงานและต้นทุนระบบจริงเพื่อคิดรายรับ-รายจ่ายอัตโนมัติ
                    </Text>
                  </View>
                  <View style={styles.expenseHeaderActionCol}>
                    <TouchableOpacity
                      style={styles.addExpenseBtn}
                      onPress={openCreateExpenseModal}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.addExpenseBtnText}>+ เพิ่มรายจ่ายระบบ</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.exportReportBtn}
                      onPress={() => setShowExportModal(true)}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.exportReportBtnText}>📄 ส่งออกรายงาน</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Period Filter Buttons */}
                <View style={styles.periodFilterRow}>
                  <Text style={styles.periodLabel}>ช่วงเวลา:</Text>
                  {(['today', '7days', 'month', 'all'] as const).map((p) => {
                    const labels = { today: 'วันนี้', '7days': '7 วันล่าสุด', month: 'เดือนนี้', all: 'ทั้งหมด' };
                    const isSelected = expensePeriod === p;
                    return (
                      <TouchableOpacity
                        key={p}
                        style={[styles.periodBtn, isSelected && styles.periodBtnActive]}
                        onPress={() => {
                          setExpensePeriod(p);
                          reloadExpenses(p);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.periodBtnText, isSelected && styles.periodBtnTextActive]}>
                          {labels[p]}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Real Financial KPI Cards */}
                {loadingExpenses && !financialSummary && (
                  <View style={{ paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#FEF9C3', borderRadius: 12, borderWidth: 1, borderColor: '#FDE047' }}>
                    <ActivityIndicator size="small" color="#854D0E" />
                    <Text style={{ color: '#854D0E', fontSize: 12.5, fontWeight: '800' }}>กำลังโหลดสรุปรายรับ-รายจ่ายระบบจริง...</Text>
                  </View>
                )}
                <View style={styles.kpiGrid}>
                  <View style={[styles.kpiCard, styles.kpiCardRed]}>
                    <Text style={styles.kpiLabel}>🔴 รวมรายจ่ายระบบทั้งหมด</Text>
                    <Text style={styles.kpiValueRed}>
                      ฿{financialSummary ? financialSummary.totalSystemExpenses.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}
                    </Text>
                    <Text style={styles.kpiSub}>รวมค่ารอบไรเดอร์, ค่าอาหารร้านค้า, เงินเดือนพนักงาน และต้นทุนระบบที่บันทึกจริง</Text>
                  </View>

                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiLabel}>🛵 ค่ารอบที่จ่ายให้ไรเดอร์ (100%)</Text>
                    <Text style={styles.kpiValue}>
                      ฿{financialSummary ? financialSummary.totalRiderPayouts.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}
                    </Text>
                    <Text style={styles.kpiSub}>คำนวณตามระยะทางจริง (ไม่หัก GP ไรเดอร์)</Text>
                  </View>

                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiLabel}>🏪 ยอดค่าอาหารโอนให้ร้านค้า</Text>
                    <Text style={styles.kpiValue}>
                      ฿{financialSummary ? financialSummary.totalMerchantPayouts.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}
                    </Text>
                    <Text style={styles.kpiSub}>ยอดอาหารสุทธิหลังหัก GP และ Platform Fee</Text>
                  </View>

                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiLabel}>⚙️ ต้นทุนระบบที่จ่ายจริงแล้ว (Paid Operating Expenses)</Text>
                    <Text style={styles.kpiValueOrange}>
                      ฿{financialSummary ? financialSummary.totalOperatingBilledCosts.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}
                    </Text>
                    <Text style={styles.kpiSub}>
                      หักเฉพาะรายการสถานะ "จ่ายจริงแล้ว" (เงินเดือนพนักงาน/แอดมิน, ค่าเซิร์ฟเวอร์, Maps, Store, SMS OTP และต้นทุนอื่นๆ) ตรงกับหน้าบัญชี & รายงานผู้ถือหุ้น
                    </Text>
                    {((financialSummary as any)?.totalPendingOperatingCosts ?? 0) > 0 && (
                      <Text style={[styles.kpiSub, { color: '#B45309', fontWeight: '700', marginTop: 2 }]}>
                        • มีบิลรอจ่าย (Pending): ฿{Number((financialSummary as any).totalPendingOperatingCosts).toLocaleString('en-US', { minimumFractionDigits: 2 })} (ยังไม่หักจากกำไรจนกว่าจะจ่ายจริง)
                      </Text>
                    )}
                    {(financialSummary?.totalPlannedOperatingCosts ?? 0) > 0 && (
                      <Text style={[styles.kpiSub, { color: '#475569', fontWeight: '700', marginTop: 2 }]}>
                        • แผนงบประมาณยังไม่จ่าย: ฿{financialSummary!.totalPlannedOperatingCosts.toLocaleString('en-US', { minimumFractionDigits: 2 })} (ยังไม่หักจากกำไร)
                      </Text>
                    )}
                  </View>

                  <View style={[styles.kpiCard, styles.kpiCardGreen]}>
                    <Text style={styles.kpiLabel}>🟢 รายรับแพลตฟอร์ม (GP + ค่าธรรมเนียม)</Text>
                    <Text style={styles.kpiValueGreen}>
                      ฿{financialSummary ? financialSummary.totalPlatformRevenue.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}
                    </Text>
                    {(((financialSummary as any)?.vatAmount ?? 0) > 0 || ((financialSummary as any)?.claimsLossTotal ?? 0) > 0) && (
                      <Text style={styles.kpiSub}>
                        รายรับหลังแยก VAT: ฿{Number((financialSummary as any)?.revenueExVat ?? financialSummary?.totalPlatformRevenue ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        {((financialSummary as any)?.claimsLossTotal ?? 0) > 0
                          ? ` • หักเคลมที่แอปแบกรับ: -฿${Number((financialSummary as any).claimsLossTotal).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                          : ''}
                      </Text>
                    )}
                    <Text
                      style={[
                        styles.kpiSub,
                        {
                          fontWeight: '800',
                          color: (financialSummary?.netOperatingBalance ?? 0) < 0 ? '#DC2626' : '#15803D',
                        },
                      ]}
                    >
                      กำไรสุทธิคงเหลือระบบ: {formatSignedBaht(financialSummary?.netOperatingBalance ?? 0)}
                    </Text>
                  </View>
                </View>

                {/* Itemized Real Expense Ledger + Source Filter Pills */}
                <View style={styles.expenseSectionHeader}>
                  <Text style={styles.expenseSectionTitle}>
                    📋 รายการบันทึกรายจ่ายระบบจริง ({filteredItems.length} รายการ)
                  </Text>
                  <Text style={styles.expenseSectionSub}>
                    ข้อมูลจริงจากออเดอร์และการบันทึกรายจ่ายใน Supabase (เพิ่ม-แก้ไข-ลบรายการต้นทุนระบบได้ทันที)
                  </Text>
                </View>

                <View style={styles.sourceFilterRow}>
                  {[
                    { key: 'all' as const, label: `ทั้งหมด (${allItems.length})` },
                    { key: 'manual_operating' as const, label: `รายจ่ายระบบที่บันทึก (${manualCount})` },
                    { key: 'auto' as const, label: `ออเดอร์ & ถอนเงิน (${autoCount})` },
                  ].map((f) => {
                    const active = expenseSourceFilter === f.key;
                    return (
                      <TouchableOpacity
                        key={f.key}
                        style={[styles.sourceFilterPill, active && styles.sourceFilterPillActive]}
                        onPress={() => setExpenseSourceFilter(f.key)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.sourceFilterText,
                            active && styles.sourceFilterTextActive,
                          ]}
                        >
                          {f.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {loadingExpenses ? (
                  <View style={{ padding: 40, alignItems: 'center' }}>
                    <ActivityIndicator size="large" color="#FACC15" />
                    <Text style={{ color: '#475569', marginTop: 10 }}>กำลังคำนวณรายจ่ายระบบจากข้อมูลจริง...</Text>
                  </View>
                ) : filteredItems.length === 0 ? (
                  <View style={styles.emptyContainer}>
                    <Text style={{ fontSize: 40, marginBottom: 10 }}>🧾</Text>
                    <Text style={styles.emptyTitle}>
                      {expenseSourceFilter === 'manual_operating'
                        ? 'ยังไม่มีรายจ่ายระบบที่บันทึกไว้'
                        : 'ไม่พบรายการรายจ่ายในช่วงเวลานี้'}
                    </Text>
                    <Text style={[styles.expenseSectionSub, { textAlign: 'center', marginTop: 4 }]}>
                      กดปุ่มด้านล่างเพื่อบันทึกรายจ่ายจริง เช่น ค่าเซิร์ฟเวอร์, Google Play, หรือ SMS OTP
                    </Text>
                    <TouchableOpacity
                      style={[styles.addExpenseBtn, { marginTop: 14 }]}
                      onPress={openCreateExpenseModal}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.addExpenseBtnText}>+ เพิ่มรายจ่ายระบบรายการแรก</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  filteredItems.map((item: SystemExpenseItem) => {
                    const isPlanned = item.source === 'manual_operating' && !item.countsInTotal;
                    const isDeletingThis = Boolean(item.dbId && deletingExpenseId === item.dbId);
                    return (
                      <View
                        key={item.id}
                        style={[styles.expenseCard, isPlanned && { borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' }]}
                      >
                        <View style={styles.expenseCardTopRow}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, paddingRight: 8 }}>
                            <Text style={{ fontSize: 20 }}>{item.categoryIcon}</Text>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.expenseItemTitle}>{item.title}</Text>
                              <Text style={styles.expenseCategoryBadge}>
                                {item.categoryLabel}
                                {item.billingCycleLabel ? ` • ${item.billingCycleLabel}` : ''}
                              </Text>
                            </View>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={[styles.expenseAmountText, isPlanned && { color: '#64748B' }]}>
                              -฿{Number(item.amount || 0).toFixed(2)}
                            </Text>
                            <View
                              style={[
                                styles.expenseStatusBadge,
                                item.status === 'paid'
                                  ? styles.expenseStatusBadgePaid
                                  : isPlanned
                                    ? styles.expenseStatusBadgePlanned
                                    : styles.expenseStatusBadgeBilled,
                              ]}
                            >
                              <Text style={styles.expenseStatusBadgeText}>{item.statusLabel}</Text>
                            </View>
                          </View>
                        </View>

                        <Text style={styles.expenseDetailText}>{item.detail}</Text>
                        {isPlanned && (
                          <Text style={{ color: '#64748B', fontSize: 11, fontWeight: '600' }}>
                            หมายเหตุ: รายการแผนงบประมาณ (ยังไม่หักยอดจริงออกจากกำไรระบบ)
                          </Text>
                        )}
                        <View style={styles.expenseMetaRow}>
                          <Text style={styles.expenseTimeText}>
                            🕒 {item.expenseDate ? item.expenseDate : new Date(item.timestamp).toLocaleString('th-TH')}
                          </Text>
                          {item.orderNo ? (
                            <Text style={styles.expenseOrderTag}>บิล: {item.orderNo}</Text>
                          ) : item.referenceNo ? (
                            <Text style={styles.expenseOrderTag}>อ้างอิง: {item.referenceNo}</Text>
                          ) : null}
                        </View>

                        {item.editable && item.rawOperatingRecord && (
                          <View style={styles.expenseEditRow}>
                            <TouchableOpacity
                              style={styles.expenseEditBtn}
                              onPress={() => openEditExpenseModal(item.rawOperatingRecord!)}
                              disabled={isDeletingThis}
                              activeOpacity={0.8}
                            >
                              <Text style={styles.expenseEditBtnText}>✏️ แก้ไข</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.expenseDeleteBtn}
                              onPress={() => handleDeleteOperatingExpense(item)}
                              disabled={isDeletingThis}
                              activeOpacity={0.8}
                            >
                              {isDeletingThis ? (
                                <ActivityIndicator size="small" color="#DC2626" />
                              ) : (
                                <Text style={styles.expenseDeleteBtnText}>🗑️ ลบ</Text>
                              )}
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            );
          })()}

          {/* TAB 6: สลิปโอนเงิน */}
          {activeTab === 'slips' && canSeeSlips && (
            <>
              {pendingLaundrySlips.length > 0 && (
                <View style={{ marginBottom: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                    <View style={{ backgroundColor: '#E0F2FE', borderWidth: 1, borderColor: '#BAE6FD', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 }}>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#0369A1' }}>
                        🧺 สลิปบริการซัก-อบผ้ารอตรวจสอบ ({pendingLaundrySlips.length})
                      </Text>
                    </View>
                  </View>
                  {pendingLaundrySlips.map((lo) => {
                    const isProcessing = processingId === `laundry-${lo.id}`;
                    const isDiffSlip = (lo as any).extra_charge_status === 'pending_admin';
                    const slipAmount = isDiffSlip
                      ? Number((lo as any).extra_charge_amount || 0)
                      : Number(lo.total_amount || 0);
                    const rawSlipPath = isDiffSlip
                      ? String((lo as any).extra_charge_slip_url || '').trim()
                      : String(lo.payment_slip_url || '').trim();
                    return (
                      <View key={`laundry-slip-${lo.id}-${isDiffSlip ? 'diff' : 'init'}`} style={[styles.cardSlip, { borderColor: isDiffSlip ? '#FDE68A' : '#BAE6FD' }]}>
                        <View style={styles.cardTopRow}>
                          <Text style={styles.orderNo}>
                            {isDiffSlip ? `⚖️ ส่วนต่างซัก-อบ #${lo.order_no}` : `ซัก-อบ #${lo.order_no}`}
                          </Text>
                          <Text style={styles.amountText}>
                            {isDiffSlip ? `+฿${slipAmount.toFixed(2)}` : `฿${slipAmount.toFixed(2)}`}
                          </Text>
                        </View>
                        <Text style={styles.customerName}>ลูกค้า: {lo.customer_name} • ร้าน: {lo.shop_name}</Text>
                        <Text style={styles.methodText}>
                          ถัง {lo.actual_tier_code || lo.estimated_tier_code} ({lo.actual_weight_kg || lo.estimated_weight_kg} กก.) • {isDiffSlip ? 'สลิปยอดส่วนต่างน้ำหนักผ้าเพิ่ม' : 'สลิปชำระค่าซัก-อบ PromptPay QR'}
                        </Text>
                        {rawSlipPath ? (
                          <TouchableOpacity
                            style={styles.viewSlipBtn}
                            onPress={async () => {
                              const slipUrl = await StorageUploadService.resolvePrivateSlipUrl(
                                rawSlipPath,
                                300,
                                Number(lo.customer_id || 0) || null
                              );
                              handleOpenFullscreenPhoto(
                                slipUrl,
                                isDiffSlip ? `สลิปส่วนต่างซัก-อบผ้า #${lo.order_no}` : `สลิปซัก-อบผ้า #${lo.order_no}`
                              );
                            }}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.viewSlipBtnText}>แตะเพื่อดูภาพสลิปขนาดเต็ม</Text>
                          </TouchableOpacity>
                        ) : null}
                        <View style={styles.actionsRow}>
                          <TouchableOpacity
                            style={styles.rejectBtn}
                            disabled={isProcessing}
                            onPress={() => {
                              showAlert(
                                'ยืนยันปฏิเสธสลิปซัก-อบผ้า',
                                'ต้องการปฏิเสธสลิปซัก-อบผ้ารายการนี้ใช่หรือไม่?',
                                [
                                  { text: 'ยกเลิก', style: 'cancel' },
                                  {
                                    text: 'ยืนยันปฏิเสธ',
                                    style: 'destructive',
                                    onPress: () => handleVerifyLaundrySlip(lo.id, false),
                                  },
                                ]
                              );
                            }}
                          >
                            <Text style={styles.rejectBtnText}>ปฏิเสธสลิป</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.approveBtnBlue}
                            disabled={isProcessing}
                            onPress={() => handleVerifyLaundrySlip(lo.id, true)}
                          >
                            {isProcessing ? (
                              <ActivityIndicator color="#000000" />
                            ) : (
                              <Text style={styles.approveBtnBlueText}>
                                {isDiffSlip ? 'ยืนยันยอดส่วนต่าง' : 'ยืนยันยอดชำระ'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}

              {(loading || loadingLaundrySlips) && pendingPayments.length === 0 && pendingLaundrySlips.length === 0 ? (
                <View style={{ padding: 40, alignItems: 'center' }}>
                  <ActivityIndicator size="large" color="#FACC15" />
                  <Text style={{ color: '#475569', marginTop: 10 }}>กำลังโหลดรายการสลิปที่รอตรวจสอบ...</Text>
                </View>
              ) : pendingPayments.length === 0 && pendingLaundrySlips.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="card" color="#0F172A" size={44} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>ไม่มีสลิปที่รอตรวจสอบในขณะนี้</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อลูกค้าสั่งอาหารและแนบสลิปการโอนเงิน รายการจะแสดงขึ้นที่นี่ทันที
                  </Text>
                </View>
              ) : (
                pendingPayments.map((p) => {
                  const isProcessing = processingId === p.payment_id;

                  return (
                    <View key={p.payment_id} style={styles.cardSlip}>
                      <View style={styles.cardTopRow}>
                        <Text style={styles.orderNo}>ออเดอร์ #{p.order_no || p.order_id}</Text>
                        <Text style={styles.amountText}>฿{Number(p.amount || 0).toFixed(2)}</Text>
                      </View>

                      <Text style={styles.customerName}>ลูกค้า: {p.customer_name}</Text>
                      <Text style={styles.methodText}>วิธีชำระ: {p.payment_method}</Text>
                      <Text style={styles.timeText}>
                        ส่งสลิปเมื่อ: {new Date(p.submitted_at).toLocaleTimeString('th-TH')} น.
                      </Text>

                      {p.slip_object_path && (
                        <TouchableOpacity
                          style={styles.viewSlipBtn}
                          onPress={async () => {
                            const rawPath = String(p.slip_object_path || '').trim();
                            const slipUrl = await StorageUploadService.resolvePrivateSlipUrl(
                              rawPath,
                              300
                            );
                            handleOpenFullscreenPhoto(
                              slipUrl,
                              `สลิปโอนเงิน ออเดอร์ #${p.order_no || p.order_id}`
                            );
                          }}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.viewSlipBtnText}>แตะเพื่อดูภาพสลิปขนาดเต็ม</Text>
                        </TouchableOpacity>
                      )}

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          disabled={isProcessing}
                          onPress={() => {
                            showAlert(
                              'ยืนยันปฏิเสธสลิปชำระเงิน',
                              'ต้องการปฏิเสธสลิปการชำระเงินรายการนี้ใช่หรือไม่?',
                              [
                                { text: 'ยกเลิก', style: 'cancel' },
                                {
                                  text: 'ยืนยันปฏิเสธ',
                                  style: 'destructive',
                                  onPress: () => handleVerifyPayment(p.payment_id, false),
                                },
                              ]
                            );
                          }}
                        >
                          <Text style={styles.rejectBtnText}>ปฏิเสธ</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.approveBtnBlue}
                          disabled={isProcessing}
                          onPress={() => handleVerifyPayment(p.payment_id, true)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnBlueText}>ยืนยันชำระเงิน</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}
        </ScrollView>
      )}

      {/* ========================================================================= */}
      {/* FULL COMPREHENSIVE AUDIT MODAL (หน้าต่างตรวจสอบข้อมูลฉบับเต็ม)               */}
      {/* ========================================================================= */}
      <Modal
        visible={auditModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => {
          if (userRejectModalVisible) {
            setUserRejectModalVisible(false);
            return;
          }
          if (photoModalVisible) {
            setPhotoModalVisible(false);
            return;
          }
          setAuditModalVisible(false);
        }}
      >
        <View style={styles.auditModalOverlay}>
          <SafeAreaView edges={['top', 'bottom']} style={styles.auditModalContainer}>
            {/* Modal Header */}
            <View style={styles.auditModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.auditModalTitle}>
                  {selectedUserForAudit?.role === 'merchant'
                    ? (selectedUserForAudit?.merchant_profile as any)?.business_type === 'laundry' ||
                      selectedUserForAudit?.merchant_profile?.category === 'บริการรับซัก-อบผ้า'
                      ? 'ตรวจสอบข้อมูลใบสมัครร้านซัก-อบผ้าอย่างละเอียด'
                      : 'ตรวจสอบข้อมูลใบสมัครร้านอาหารอย่างละเอียด'
                    : 'ตรวจสอบข้อมูลผู้สมัครไรเดอร์อย่างละเอียด'}
                </Text>
                <Text style={styles.auditModalSub}>
                  รหัสผู้สมัคร #{selectedUserForAudit?.user_id} · สถานะ:{' '}
                  {selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected'
                    ? '⚠️ รอแก้ไข (ขอให้แก้ไขเอกสาร)'
                    : '⏳ รอตรวจสอบ (Pending)'}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TouchableOpacity
                  style={styles.auditPrintBtn}
                  onPress={() => handleOpenPrintFromAudit(selectedUserForAudit)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.auditPrintBtnText}>🖨️ พิมพ์ใบสมัคร A4</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.auditCloseBtn}
                  onPress={() => setAuditModalVisible(false)}
                >
                  <Text style={styles.auditCloseBtnText}>ปิด</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Scrollable Audit Contents */}
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={styles.auditModalScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Guard #3: Red Security Alert when applicant phone was previously banned (no-show / fraud) */}
              {selectedUserForAudit?.is_phone_banned && (
                <View
                  style={{
                    backgroundColor: '#FEF2F2',
                    borderWidth: 1.5,
                    borderColor: '#DC2626',
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 12,
                  }}
                >
                  <Text style={{ color: '#991B1B', fontSize: 13, fontWeight: '900', marginBottom: 4 }}>
                    🚨 แจ้งเตือนความปลอดภัย: เบอร์โทรนี้เคยถูกแบนในระบบ
                    {selectedUserForAudit.phone_ban_count
                      ? ` (${selectedUserForAudit.phone_ban_count} ครั้ง)`
                      : ''}
                  </Text>
                  <Text style={{ color: '#B91C1C', fontSize: 12, fontWeight: '700', lineHeight: 18 }}>
                    เหตุผลที่ถูกแบน: {selectedUserForAudit.phone_ban_reason || 'ประวัติเทงาน/ไม่รับออเดอร์'}
                  </Text>
                  <Text style={{ color: '#7F1D1D', fontSize: 11.5, marginTop: 4 }}>
                    กรุณาตรวจสอบตัวตนและพิจารณาอย่างรอบคอบก่อนกดอนุมัติบัญชีพาร์ทเนอร์นี้
                  </Text>
                </View>
              )}

              {/* Multi-Role Info Badge when applicant shares phone across roles */}
              {Array.isArray(selectedUserForAudit?.other_roles) &&
                selectedUserForAudit.other_roles.length > 0 && (
                  <View
                    style={{
                      backgroundColor: '#EFF6FF',
                      borderWidth: 1,
                      borderColor: '#BFDBFE',
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      marginBottom: 12,
                    }}
                  >
                    <Text style={{ color: '#1E40AF', fontSize: 12, fontWeight: '700' }}>
                      ℹ️ เบอร์โทรนี้มีบัญชีประเภทอื่นในระบบแล้ว:{' '}
                      {selectedUserForAudit.other_roles
                        .map((r) =>
                          r === 'admin'
                            ? 'แอดมิน'
                            : r === 'customer'
                            ? 'ลูกค้า'
                            : r === 'merchant'
                            ? 'ร้านค้า'
                            : r === 'rider'
                            ? 'ไรเดอร์'
                            : r
                        )
                        .join(', ')}
                    </Text>
                  </View>
                )}

              {/* Notice Banner if status is needs_revision */}
              {(selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected') && (
                <View style={styles.rejectionNoticeCard}>
                  <View style={styles.rejectionNoticeHeader}>
                    <Text style={styles.rejectionNoticeTitle}>⚠️ รายการนี้ถูกส่งกลับให้แก้ไข (สถานะ: รอแก้ไข)</Text>
                    {selectedUserForAudit?.rejected_at && (
                      <Text style={styles.rejectionNoticeTime}>
                        {new Date(selectedUserForAudit.rejected_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                      </Text>
                    )}
                  </View>
                  <Text style={styles.rejectionNoticeBody}>
                    เหตุผลที่แจ้งให้แก้ไข: <Text style={{ color: '#B45309', fontWeight: '700' }}>"{selectedUserForAudit?.rejection_reason}"</Text>
                  </Text>
                  <Text style={styles.rejectionNoticeSub}>
                    ระบบได้ส่งการแจ้งเตือนไปยังผู้สมัครแล้ว กำลังรอผู้สมัครเปิดแอปเพื่อแก้ไขและส่งเอกสารใหม่
                  </Text>
                </View>
              )}
              {selectedUserForAudit && selectedUserForAudit.role === 'merchant' && (
                <>
                  {/* Section 1: ข้อมูลเจ้าของร้าน & การติดต่อ */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>1</Text>
                      <Text style={styles.auditSectionTitle}>ข้อมูลเจ้าของร้าน & บัญชีผู้ดูแล</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ชื่อ-นามสกุลจริง:</Text>
                      <Text style={styles.auditValueBold}>{selectedUserForAudit.full_name}</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>เบอร์โทรศัพท์มือถือ:</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={[styles.auditValueBold, { color: '#0F172A' }]}>
                          {selectedUserForAudit.phone}
                        </Text>
                        <TouchableOpacity
                          style={styles.callSmallBtn}
                          onPress={() => void callPhoneNumber(selectedUserForAudit.phone, selectedUserForAudit.full_name)}
                        >
                          <Text style={styles.callSmallBtnText}>โทรด่วน</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>อีเมลติดต่อร้านค้า:</Text>
                      <Text style={styles.auditValue}>
                        {selectedUserForAudit.email || selectedUserForAudit.merchant_profile?.email || '-'}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>เลขประจำตัวประชาชน (13 หลัก):</Text>
                      <Text style={styles.auditValueBold}>
                        {selectedUserForAudit.national_id ||
                          selectedUserForAudit.merchant_profile?.national_id ||
                          selectedUserForAudit.id_card ||
                          '-'}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>วันที่ส่งใบสมัคร:</Text>
                      <Text style={styles.auditValue}>
                        {new Date(selectedUserForAudit.created_at).toLocaleString('th-TH')}
                      </Text>
                    </View>

                    {/* รูปถ่ายบัตรประจำตัวประชาชนเจ้าของร้าน */}
                    <View style={{ marginTop: 10 }}>
                      <Text style={[styles.auditLabel, { marginBottom: 6 }]}>
                        รูปถ่ายบัตรประจำตัวประชาชนเจ้าของร้าน:
                      </Text>
                      {selectedUserForAudit.id_card_photo_url ||
                      selectedUserForAudit.merchant_profile?.id_card_photo_url ? (
                        <TouchableOpacity
                          onPress={() =>
                            handleOpenFullscreenPhoto(
                              (selectedUserForAudit.id_card_photo_url ||
                                selectedUserForAudit.merchant_profile?.id_card_photo_url)!,
                              `บัตรประชาชนเจ้าของร้าน: ${selectedUserForAudit.full_name}`
                            )
                          }
                          activeOpacity={0.85}
                        >
                          <Image
                            source={{
                              uri: (selectedUserForAudit.id_card_photo_url ||
                                selectedUserForAudit.merchant_profile?.id_card_photo_url)!,
                            }}
                            style={styles.auditStorefrontImage}
                            resizeMode="cover"
                          />
                          <View style={styles.auditZoomBadge}>
                            <Text style={styles.auditZoomBadgeText}>แตะเพื่อดูภาพบัตรประชาชนขนาดเต็ม</Text>
                          </View>
                        </TouchableOpacity>
                      ) : (
                        <Text style={{ color: '#64748B', fontSize: 13, paddingVertical: 6 }}>
                          ไม่มีการแนบรูปถ่ายบัตรประชาชน
                        </Text>
                      )}
                    </View>
                  </View>

                  {/* Section 2: ข้อมูลร้านอาหาร & หมวดหมู่ */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>2</Text>
                      <Text style={styles.auditSectionTitle}>ข้อมูลร้านอาหาร & หมวดหมู่เมนู</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ชื่อร้านค้า (Shop Name):</Text>
                      <Text style={[styles.auditValueBold, { fontSize: 16, color: '#0F172A' }]}>
                        {selectedUserForAudit.merchant_profile?.shop_name || selectedUserForAudit.title}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>หมวดหมู่อาหารหลัก:</Text>
                      <View style={styles.auditChipPill}>
                        <Text style={styles.auditChipPillText}>
                          {selectedUserForAudit.merchant_profile?.category || 'อาหารจานเดียว'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>สโลแกน / คำอธิบายร้าน:</Text>
                      <Text style={styles.auditValue}>
                        {selectedUserForAudit.merchant_profile?.description || 'ไม่มีคำอธิบายเพิ่มเติม'}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ระยะเวลาเตรียมอาหารเฉลี่ย:</Text>
                      <Text style={styles.auditValueBold}>
                        {selectedUserForAudit.merchant_profile?.prep_time_min || 15} นาที
                      </Text>
                    </View>
                  </View>

                  {/* Section 3: สถานที่ตั้ง & พิกัดจัดส่ง GPS */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>3</Text>
                      <Text style={styles.auditSectionTitle}>สถานที่ตั้งจริง & พิกัดจัดส่ง (GPS)</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ที่อยู่ร้านค้าอย่างละเอียด:</Text>
                      <Text style={[styles.auditValue, { lineHeight: 18 }]}>
                        {selectedUserForAudit.merchant_profile?.address_text || selectedUserForAudit.info}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>พิกัดแผนที่ (Latitude, Longitude):</Text>
                      <Text style={[styles.auditValueBold, { color: '#0F172A' }]}>
                        {selectedUserForAudit.merchant_profile?.lat || 16.9688},{' '}
                        {selectedUserForAudit.merchant_profile?.lng || 103.2185}
                      </Text>
                    </View>

                    {/* Google Maps Button */}
                    <TouchableOpacity
                      style={styles.openMapLargeBtn}
                      onPress={() =>
                        handleOpenGoogleMaps(
                          selectedUserForAudit.merchant_profile?.lat || 16.9688,
                          selectedUserForAudit.merchant_profile?.lng || 103.2185
                        )
                      }
                      activeOpacity={0.8}
                    >
                      <Text style={styles.openMapLargeBtnText}>
                        เปิดดูตำแหน่งร้านค้าบน Google Maps (ดาวเทียม & Street View) ↗
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {/* Section 4: รูปถ่ายหน้าร้านจริงสำหรับตรวจเช็กสถานที่ */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>4</Text>
                      <Text style={styles.auditSectionTitle}>รูปถ่ายหน้าร้านจริง (สำหรับยืนยันสถานที่ตั้ง)</Text>
                    </View>

                    <View style={styles.storefrontNoteBox}>
                      <Text style={styles.storefrontNoteText}>
                        <Text style={{ fontWeight: 'bold' }}>คำชี้แจง:</Text> ภาพนี้ใช้สำหรับให้แอดมินตรวจเช็กว่ามีร้านอยู่จริง และเป็นจุดสังเกตป้ายร้านให้ไรเดอร์มองเห็นเพื่อมารับอาหารได้อย่างถูกต้อง (ไม่นำไปเป็นรูปปกร้าน)
                      </Text>
                    </View>

                    {selectedUserForAudit.storefront_image_url ? (
                      <View style={{ marginTop: 8 }}>
                        <TouchableOpacity
                          onPress={() =>
                            handleOpenFullscreenPhoto(
                              selectedUserForAudit.storefront_image_url!,
                              `รูปหน้าร้านจริง: ${selectedUserForAudit.title}`
                            )
                          }
                          activeOpacity={0.85}
                        >
                          <Image
                            source={{ uri: selectedUserForAudit.storefront_image_url }}
                            style={styles.auditStorefrontImage}
                            resizeMode="cover"
                          />
                          <View style={styles.auditZoomBadge}>
                            <Text style={styles.auditZoomBadgeText}>แตะเพื่อดูภาพขนาดเต็ม / ซูมดูป้ายร้าน</Text>
                          </View>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <Text style={{ color: '#64748B', fontSize: 13, paddingVertical: 10 }}>
                        ไม่มีการแนบรูปถ่ายหน้าร้าน
                      </Text>
                    )}
                  </View>

                  {/* Section 5: บัญชีธนาคารสำหรับโอนเงินค่าอาหาร */}
                  {(() => {
                    const mBankName =
                      selectedUserForAudit.merchant_profile?.bank_name ||
                      selectedUserForAudit.bank_name ||
                      '-';
                    const mBankAcc =
                      selectedUserForAudit.merchant_profile?.bank_account ||
                      selectedUserForAudit.bank_account ||
                      '-';
                    const mBankHolder = (
                      selectedUserForAudit.merchant_profile?.bank_account_name ||
                      selectedUserForAudit.bank_account_name ||
                      selectedUserForAudit.contract?.bank_account_holder ||
                      ''
                    ).trim();
                    const normApplicant = (selectedUserForAudit.full_name || '').trim().replace(/\s+/g, ' ').toLowerCase();
                    const normHolder = mBankHolder.replace(/\s+/g, ' ').toLowerCase();
                    const isHolderMatch = Boolean(normHolder && normApplicant && normHolder === normApplicant);
                    const passbookUri =
                      selectedUserForAudit.passbook_photo_url ||
                      selectedUserForAudit.merchant_profile?.passbook_photo_url ||
                      null;
                    return (
                      <View style={styles.auditSectionCard}>
                        <View style={styles.auditSectionTitleRow}>
                          <Text style={styles.auditSectionNumber}>5</Text>
                          <Text style={styles.auditSectionTitle}>บัญชีธนาคารสำหรับรับเงินโอนค่าอาหาร</Text>
                        </View>

                        <View style={styles.auditRowItem}>
                          <Text style={styles.auditLabel}>ธนาคารที่เลือก:</Text>
                          <Text style={[styles.auditValueBold, { color: '#0F172A' }]}>
                            {mBankName}
                          </Text>
                        </View>

                        <View style={styles.auditRowItem}>
                          <Text style={styles.auditLabel}>เลขที่บัญชีธนาคาร:</Text>
                          <Text style={[styles.auditValueBold, { color: '#0F172A', fontSize: 16 }]}>
                            {mBankAcc}
                          </Text>
                        </View>

                        <View style={styles.auditRowItem}>
                          <Text style={styles.auditLabel}>ชื่อบัญชีธนาคาร (ผู้รับโอน):</Text>
                          <Text style={styles.auditValueBold}>
                            {mBankHolder || 'ยังไม่ได้ระบุชื่อเจ้าของบัญชี'}
                          </Text>
                        </View>

                        {!mBankHolder ? (
                          <View
                            style={[
                              styles.bankVerifyCheckRow,
                              { backgroundColor: '#FEF3C7', borderColor: '#F59E0B', borderWidth: 1 },
                            ]}
                          >
                            <Text style={[styles.bankVerifyCheckText, { color: '#92400E' }]}>
                              ⚠️ ผู้สมัครยังไม่ได้ระบุชื่อเจ้าของบัญชีธนาคาร กรุณาตรวจสอบกับหน้าสมุดบัญชีหรือขอให้แก้ไข
                            </Text>
                          </View>
                        ) : isHolderMatch ? (
                          <View
                            style={[
                              styles.bankVerifyCheckRow,
                              { backgroundColor: '#ECFDF5', borderColor: '#34D399', borderWidth: 1 },
                            ]}
                          >
                            <Text style={[styles.bankVerifyCheckText, { color: '#065F46' }]}>
                              ✓ ชื่อบัญชีธนาคารตรงกับชื่อผู้สมัครเปิดร้านค้า
                            </Text>
                          </View>
                        ) : (
                          <View
                            style={[
                              styles.bankVerifyCheckRow,
                              { backgroundColor: '#FFFBEB', borderColor: '#F59E0B', borderWidth: 1 },
                            ]}
                          >
                            <Text style={[styles.bankVerifyCheckText, { color: '#B45309' }]}>
                              ⚠️ ชื่อบัญชีธนาคาร ("{mBankHolder}") ต่างจากชื่อผู้สมัคร ("{selectedUserForAudit.full_name}") — กรุณาตรวจสอบรูปหน้าสมุดบัญชีและยืนยันสิทธิ์รับเงินโอนก่อนอนุมัติ
                            </Text>
                          </View>
                        )}

                        {/* รูปถ่ายหน้าสมุดบัญชีธนาคาร */}
                        <View style={{ marginTop: 12 }}>
                          <Text style={[styles.auditLabel, { marginBottom: 6 }]}>
                            รูปถ่ายหน้าสมุดบัญชีธนาคาร (Passbook):
                          </Text>
                          {passbookUri ? (
                            <TouchableOpacity
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  passbookUri,
                                  `หน้าสมุดบัญชี: ${mBankName} ${mBankAcc} (${mBankHolder || selectedUserForAudit.full_name})`
                                )
                              }
                              activeOpacity={0.85}
                            >
                              <Image
                                source={{ uri: passbookUri }}
                                style={styles.auditStorefrontImage}
                                resizeMode="cover"
                              />
                              <View style={styles.auditZoomBadge}>
                                <Text style={styles.auditZoomBadgeText}>แตะเพื่อดูภาพหน้าสมุดบัญชีขนาดเต็ม</Text>
                              </View>
                            </TouchableOpacity>
                          ) : (
                            <Text style={{ color: '#64748B', fontSize: 13, paddingVertical: 6 }}>
                              ไม่มีการแนบรูปถ่ายหน้าสมุดบัญชี
                            </Text>
                          )}
                        </View>
                      </View>
                    );
                  })()}

                  {/* Section 6: สัญญาค่าบริการ GP แบบขั้นบันได */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>6</Text>
                      <Text style={styles.auditSectionTitle}>สัญญาและข้อตกลงค่าบริการ GP แบบขั้นบันได</Text>
                    </View>

                    <View style={styles.gpContractVerifiedBadge}>
                      <Text style={styles.gpContractVerifiedText}>
                        ร้านค้ายอมรับสัญญา GP ขั้นบันได (3% / 7% / 10%) เรียบร้อยแล้ว
                      </Text>
                    </View>

                    <View style={styles.gpTierMiniTable}>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>ขั้น 1 (0 – 499 ออเดอร์/ด.)</Text>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>GP 3.0% (ร้านรับ 97%)</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>ขั้น 2 (500 – 999 ออเดอร์/ด.)</Text>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>GP 7.0% (ร้านรับ 93%)</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>ขั้น 3 (1,000+ ออเดอร์/ด.)</Text>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>GP 10.0% (ร้านรับ 90%)</Text>
                      </View>
                    </View>

                    <Text style={styles.gpRuleNote}>
                      • การคิดค่า GP คิดเฉพาะจากยอดค่าอาหาร (Subtotal) ไม่คิดจากค่าส่งของไรเดอร์ (ไรเดอร์รับค่าส่งเต็ม 100%){'\n'}
                      • ระบบโอนเงินตามยอดที่ร้านค้าแจ้งถอนจริง On-Demand Payout เข้าบัญชีที่แจ้งไว้
                    </Text>
                  </View>
                </>
              )}

              {/* Rider Detailed Audit View */}
              {selectedUserForAudit && selectedUserForAudit.role === 'rider' && (
                <>
                  {/* SECTION 1: Personal & Account */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>1</Text>
                      <Text style={styles.auditSectionTitle}>ข้อมูลส่วนตัวและบัญชีผู้ใช้งาน</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ชื่อ-นามสกุลจริง:</Text>
                      <Text style={styles.auditValueBold}>{selectedUserForAudit.full_name}</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>เบอร์โทรศัพท์:</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={[styles.auditValueBold, { color: '#0F172A' }]}>{selectedUserForAudit.phone}</Text>
                        <TouchableOpacity
                          style={styles.callSmallBtn}
                          onPress={() => void callPhoneNumber(selectedUserForAudit.phone, selectedUserForAudit.full_name)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.callSmallBtnText}>โทรด่วน</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>อีเมลติดต่อ:</Text>
                      <Text style={styles.auditValue}>{selectedUserForAudit.email || '-'}</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>วันที่ยื่นใบสมัคร:</Text>
                      <Text style={styles.auditValue}>
                        {new Date(selectedUserForAudit.created_at).toLocaleString('th-TH')}
                      </Text>
                    </View>
                  </View>

                  {/* SECTION 2: Identification & Driver License (บังคับต้องมีใบขับขี่) */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>2</Text>
                      <Text style={styles.auditSectionTitle}>
                        ข้อมูลประจำตัวและใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับต้องมีใบขับขี่)</Text>
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>
                        เลขประจำตัวประชาชน <Text style={{ color: '#EF4444' }}>(13 หลัก)</Text>:
                      </Text>
                      <Text style={styles.auditValueBold}>{selectedUserForAudit.id_card || '-'}</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>
                        เลขที่ใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับ)</Text>:
                      </Text>
                      <Text style={[styles.auditValueBold, { color: '#0F172A', fontSize: 15 }]}>
                        {selectedUserForAudit.license_no || '-'}
                      </Text>
                    </View>

                    {/* Driver License Photo (บังคับตรวจสอบ) */}
                    <View style={{ marginTop: 10 }}>
                      <Text style={[styles.auditLabel, { marginBottom: 6 }]}>
                        รูปถ่ายใบอนุญาตขับขี่ (ตรวจสอบวันหมดอายุ & ความถูกต้อง): <Text style={{ color: '#EF4444' }}>*</Text>
                      </Text>
                      {selectedUserForAudit.driver_license_photo_url ? (
                        <View style={{ marginTop: 6 }}>
                          <TouchableOpacity
                            onPress={() =>
                              handleOpenFullscreenPhoto(
                                selectedUserForAudit.driver_license_photo_url!,
                                `รูปใบขับขี่: ${selectedUserForAudit.full_name} (เลขที่: ${selectedUserForAudit.license_no || '-'})`
                              )
                            }
                            activeOpacity={0.85}
                          >
                            <Image
                              source={{ uri: selectedUserForAudit.driver_license_photo_url }}
                              style={styles.auditStorefrontImage}
                              resizeMode="cover"
                            />
                            <View style={styles.auditZoomBadge}>
                              <Text style={styles.auditZoomBadgeText}>แตะเพื่อดูภาพใบขับขี่ขนาดเต็ม / ตรวจวันหมดอายุ</Text>
                            </View>
                          </TouchableOpacity>
                          <View style={[styles.bankVerifyCheckRow, { marginTop: 8 }]}>
                            <Text style={styles.bankVerifyCheckText}>
                              ผู้สมัครแนบรูปถ่ายใบขับขี่เรียบร้อยแล้ว (แอดมินสามารถซูมตรวจชื่อ-สกุล และวันหมดอายุ)
                            </Text>
                          </View>
                        </View>
                      ) : (
                        <Text style={{ color: '#EF4444', fontSize: 13, paddingVertical: 6, fontWeight: '700' }}>
                          ไม่พบรูปถ่ายใบขับขี่แนบมาในระบบ
                        </Text>
                      )}
                    </View>

                    {/* Rider ID Card Photo (แยกแสดงชัดเจนจากใบขับขี่) */}
                    <View style={{ marginTop: 12 }}>
                      <Text style={[styles.auditLabel, { marginBottom: 6 }]}>
                        รูปถ่ายบัตรประจำตัวประชาชน:
                      </Text>
                      {selectedUserForAudit.id_card_photo_url ? (
                        <TouchableOpacity
                          onPress={() =>
                            handleOpenFullscreenPhoto(
                              selectedUserForAudit.id_card_photo_url!,
                              `รูปบัตรประชาชนไรเดอร์: ${selectedUserForAudit.full_name}`
                            )
                          }
                          activeOpacity={0.85}
                        >
                          <Image
                            source={{ uri: selectedUserForAudit.id_card_photo_url }}
                            style={styles.auditStorefrontImage}
                            resizeMode="cover"
                          />
                          <View style={styles.auditZoomBadge}>
                            <Text style={styles.auditZoomBadgeText}>แตะเพื่อดูภาพบัตรประชาชนขนาดเต็ม</Text>
                          </View>
                        </TouchableOpacity>
                      ) : (
                        <Text style={{ color: '#64748B', fontSize: 13, paddingVertical: 6 }}>
                          ไม่มีการแนบรูปถ่ายบัตรประชาชน
                        </Text>
                      )}
                    </View>
                  </View>

                  {/* SECTION 3: Vehicle & Delivery Zone (ตรวจจับพิกัด GPS ก่อน) */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>3</Text>
                      <Text style={styles.auditSectionTitle}>พิกัด GPS และโซนพื้นที่วิ่งงาน</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ตำแหน่งพิกัด GPS ที่จับได้:</Text>
                      <Text style={[styles.auditValueBold, { color: '#0F172A' }]}>
                        {selectedUserForAudit.gps_lat && selectedUserForAudit.gps_lng
                          ? `${selectedUserForAudit.gps_lat}, ${selectedUserForAudit.gps_lng}`
                          : 'ยังไม่มีพิกัด GPS'}
                      </Text>
                    </View>

                    {selectedUserForAudit.detected_address && (
                      <View style={styles.auditRowItem}>
                        <Text style={styles.auditLabel}>ที่อยู่ตรวจจับตาม GPS:</Text>
                        <Text style={styles.auditValue}>{selectedUserForAudit.detected_address}</Text>
                      </View>
                    )}

                    {/* Google Maps Button for Rider Location */}
                    <View style={{ marginVertical: 8 }}>
                      <TouchableOpacity
                        style={styles.openMapLargeBtn}
                        onPress={() =>
                          handleOpenGoogleMaps(
                            selectedUserForAudit.gps_lat || 16.9688,
                            selectedUserForAudit.gps_lng || 103.2185
                          )
                        }
                        activeOpacity={0.8}
                      >
                        <Text style={styles.openMapLargeBtnText}>
                          เปิดดูตำแหน่งไรเดอร์บน Google Maps (ดาวเทียม & แผนที่จริง) ↗
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>โซนพื้นที่วิ่งงาน:</Text>
                      <Text style={[styles.auditValueBold, { color: '#0F172A', fontSize: 15 }]}>
                        {selectedUserForAudit.zone || 'ยังไม่ได้ระบุโซน'}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ประเภทยานพาหนะ:</Text>
                      <Text style={styles.auditValueBold}>
                        {selectedUserForAudit.vehicle_type === 'car' ? 'รถยนต์' : 'รถจักรยานยนต์'}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ยี่ห้อ / รุ่นรถ:</Text>
                      <Text style={styles.auditValueBold}>{selectedUserForAudit.vehicle_model || '-'}</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>หมายเลขทะเบียนรถ:</Text>
                      <Text style={[styles.auditValueBold, { color: '#0F172A' }]}>
                        {selectedUserForAudit.vehicle_plate || '-'}
                      </Text>
                    </View>

                    {/* Vehicle Photo */}
                    <View style={{ marginTop: 10 }}>
                      <Text style={[styles.auditLabel, { marginBottom: 6 }]}>รูปถ่ายยานพาหนะพร้อมป้ายทะเบียน:</Text>
                      {selectedUserForAudit.vehicle_photo_url ? (
                        <View style={{ marginTop: 6 }}>
                          <TouchableOpacity
                            onPress={() =>
                              handleOpenFullscreenPhoto(
                                selectedUserForAudit.vehicle_photo_url!,
                                `รูปยานพาหนะ: ${selectedUserForAudit.vehicle_plate || selectedUserForAudit.full_name}`
                              )
                            }
                            activeOpacity={0.85}
                          >
                            <Image
                              source={{ uri: selectedUserForAudit.vehicle_photo_url }}
                              style={styles.auditStorefrontImage}
                              resizeMode="cover"
                            />
                            <View style={styles.auditZoomBadge}>
                              <Text style={styles.auditZoomBadgeText}>แตะเพื่อดูภาพรถขนาดเต็ม</Text>
                            </View>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <Text style={{ color: '#64748B', fontSize: 13, paddingVertical: 6 }}>
                          ไม่มีรูปถ่ายยานพาหนะแนบมา
                        </Text>
                      )}
                    </View>
                  </View>

                  {/* SECTION 4: Bank Account for Payouts */}
                  {(() => {
                    const rBankName =
                      selectedUserForAudit.rider_profile?.bank_name ||
                      selectedUserForAudit.bank_name ||
                      '-';
                    const rBankAcc =
                      selectedUserForAudit.rider_profile?.bank_account ||
                      selectedUserForAudit.bank_account ||
                      '-';
                    const rBankHolder = (
                      selectedUserForAudit.rider_profile?.bank_account_name ||
                      selectedUserForAudit.bank_account_name ||
                      selectedUserForAudit.contract?.bank_account_holder ||
                      ''
                    ).trim();
                    const normApplicant = (selectedUserForAudit.full_name || '').trim().replace(/\s+/g, ' ').toLowerCase();
                    const normHolder = rBankHolder.replace(/\s+/g, ' ').toLowerCase();
                    const isHolderMatch = Boolean(normHolder && normApplicant && normHolder === normApplicant);
                    const rPassbookUri =
                      selectedUserForAudit.passbook_photo_url ||
                      selectedUserForAudit.rider_profile?.passbook_photo_url ||
                      null;
                    return (
                      <View style={styles.auditSectionCard}>
                        <View style={styles.auditSectionTitleRow}>
                          <Text style={styles.auditSectionNumber}>4</Text>
                          <Text style={styles.auditSectionTitle}>บัญชีธนาคารสำหรับโอนเงินค่ารอบ (Payout)</Text>
                        </View>

                        <View style={styles.auditRowItem}>
                          <Text style={styles.auditLabel}>ธนาคารที่เลือก:</Text>
                          <Text style={[styles.auditValueBold, { color: '#0F172A' }]}>
                            {rBankName}
                          </Text>
                        </View>

                        <View style={styles.auditRowItem}>
                          <Text style={styles.auditLabel}>เลขที่บัญชีธนาคาร:</Text>
                          <Text style={[styles.auditValueBold, { color: '#0F172A', fontSize: 16 }]}>
                            {rBankAcc}
                          </Text>
                        </View>

                        <View style={styles.auditRowItem}>
                          <Text style={styles.auditLabel}>ชื่อบัญชีธนาคาร (ผู้รับโอน):</Text>
                          <Text style={styles.auditValueBold}>
                            {rBankHolder || 'ยังไม่ได้ระบุชื่อเจ้าของบัญชี'}
                          </Text>
                        </View>

                        {!rBankHolder ? (
                          <View
                            style={[
                              styles.bankVerifyCheckRow,
                              { backgroundColor: '#FEF3C7', borderColor: '#F59E0B', borderWidth: 1 },
                            ]}
                          >
                            <Text style={[styles.bankVerifyCheckText, { color: '#92400E' }]}>
                              ⚠️ ผู้สมัครยังไม่ได้ระบุชื่อเจ้าของบัญชีธนาคาร กรุณาตรวจสอบกับหน้าสมุดบัญชีหรือขอให้แก้ไข
                            </Text>
                          </View>
                        ) : isHolderMatch ? (
                          <View
                            style={[
                              styles.bankVerifyCheckRow,
                              { backgroundColor: '#ECFDF5', borderColor: '#34D399', borderWidth: 1 },
                            ]}
                          >
                            <Text style={[styles.bankVerifyCheckText, { color: '#065F46' }]}>
                              ✓ ชื่อบัญชีธนาคารตรงกับชื่อผู้สมัครไรเดอร์
                            </Text>
                          </View>
                        ) : (
                          <View
                            style={[
                              styles.bankVerifyCheckRow,
                              { backgroundColor: '#FFFBEB', borderColor: '#F59E0B', borderWidth: 1 },
                            ]}
                          >
                            <Text style={[styles.bankVerifyCheckText, { color: '#B45309' }]}>
                              ⚠️ ชื่อบัญชีธนาคาร ("{rBankHolder}") ต่างจากชื่อผู้สมัคร ("{selectedUserForAudit.full_name}") — กรุณาตรวจสอบรูปหน้าสมุดบัญชีและยืนยันสิทธิ์รับเงินโอนก่อนอนุมัติ
                            </Text>
                          </View>
                        )}

                        {/* รูปถ่ายหน้าสมุดบัญชีไรเดอร์ */}
                        <View style={{ marginTop: 12 }}>
                          <Text style={[styles.auditLabel, { marginBottom: 6 }]}>
                            รูปถ่ายหน้าสมุดบัญชีธนาคาร (Passbook):
                          </Text>
                          {rPassbookUri ? (
                            <TouchableOpacity
                              onPress={() =>
                                handleOpenFullscreenPhoto(
                                  rPassbookUri,
                                  `หน้าสมุดบัญชีไรเดอร์: ${rBankName} ${rBankAcc} (${rBankHolder || selectedUserForAudit.full_name})`
                                )
                              }
                              activeOpacity={0.85}
                            >
                              <Image
                                source={{ uri: rPassbookUri }}
                                style={styles.auditStorefrontImage}
                                resizeMode="cover"
                              />
                              <View style={styles.auditZoomBadge}>
                                <Text style={styles.auditZoomBadgeText}>แตะเพื่อดูภาพหน้าสมุดบัญชีขนาดเต็ม</Text>
                              </View>
                            </TouchableOpacity>
                          ) : (
                            <Text style={{ color: '#64748B', fontSize: 13, paddingVertical: 6 }}>
                              ไม่มีการแนบรูปถ่ายหน้าสมุดบัญชี
                            </Text>
                          )}
                        </View>
                      </View>
                    );
                  })()}

                  {/* SECTION 5: Rider Agreement */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>5</Text>
                      <Text style={styles.auditSectionTitle}>สัญญาและข้อตกลงไรเดอร์ <Text style={{ color: '#B45309' }}>Dumri Delivery</Text></Text>
                    </View>

                    <View style={styles.gpTierMiniTable}>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>100% ค่าจัดส่ง</Text>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>ไรเดอร์รับค่าส่งเต็ม ไม่หัก GP</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>โบนัสพิเศษ</Text>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>+1 บาท ต่อทุก 2 ออเดอร์สำเร็จ</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>On-Demand Payout</Text>
                        <Text style={{ color: '#0F172A', fontWeight: 'bold', fontSize: 12 }}>เบิกเงินรายวันตามยอดจริง</Text>
                      </View>
                    </View>

                    <Text style={styles.gpRuleNote}>
                      • ผู้สมัครยินยอมปฏิบัติตามมาตรฐานความปลอดภัย สวมหมวกนิรภัย และส่งมอบอาหารให้อยู่ในสภาพสมบูรณ์{'\n'}
                      • เมื่อแอดมินกดอนุมัติ ระบบจะเปิดสถานะบัญชีและพร้อมเริ่มรับงานได้ทันที
                    </Text>
                  </View>
                </>
              )}
            </ScrollView>

            {/* Sticky Action Footer */}
            <View style={[styles.auditModalFooter, { paddingBottom: sheetBottomPad }]}>
              {canDisqualifyApps && (
                <TouchableOpacity
                  style={{
                    backgroundColor: '#FEE2E2',
                    borderWidth: 1.5,
                    borderColor: '#DC2626',
                    paddingHorizontal: 12,
                    paddingVertical: 12,
                    borderRadius: 10,
                    justifyContent: 'center',
                    alignItems: 'center',
                    opacity: processingId ? 0.6 : 1,
                  }}
                  disabled={Boolean(processingId)}
                  onPress={() => {
                    if (selectedUserForAudit) {
                      handleDirectDisqualify(selectedUserForAudit);
                    }
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={{ color: '#DC2626', fontSize: 13, fontWeight: '800' }}>
                    🚫 ไม่ผ่าน / ลบทิ้ง
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[
                  styles.modalRejectBtn,
                  (selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected') && {
                    backgroundColor: '#F1F5F9',
                    borderColor: '#FACC15',
                  },
                  { flex: 1, opacity: processingId ? 0.6 : 1 },
                ]}
                disabled={Boolean(processingId)}
                onPress={() => {
                  if (selectedUserForAudit) {
                    handleOpenUserRejectModal(selectedUserForAudit);
                  }
                }}
              >
                <Text
                  style={[
                    styles.modalRejectBtnText,
                    (selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected') && {
                      color: '#B45309',
                    },
                  ]}
                >
                  {selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected'
                    ? '✏️ ขอให้แก้ไข'
                    : 'ขอให้แก้ไข'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalApproveBtn, { flex: 1.2, opacity: processingId ? 0.6 : 1 }]}
                disabled={Boolean(processingId)}
                onPress={() => {
                  if (selectedUserForAudit) {
                    handleVerifyUser(selectedUserForAudit.user_id, selectedUserForAudit.role, true);
                  }
                }}
              >
                <Text style={styles.modalApproveBtnText}>อนุมัติเปิดใช้งานทันที</Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>

          {/* In-Modal Fullscreen Photo Overlay (prevents iOS stacked Modal deadlock when zooming KYC photos inside Audit Modal) */}
          {photoModalVisible && (
            <View style={[StyleSheet.absoluteFill, { zIndex: 9998, elevation: 30 }]}>
              <View style={styles.photoModalOverlay}>
                <View style={styles.photoModalHeader}>
                  <Text style={styles.photoModalTitle} numberOfLines={1}>
                    {fullscreenPhotoTitle || 'รูปภาพประกอบ'}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setPhotoModalVisible(false)}
                    style={styles.photoCloseBtn}
                  >
                    <Text style={styles.photoCloseBtnText}>ปิด</Text>
                  </TouchableOpacity>
                </View>
                {fullscreenPhotoUrl && (
                  <View style={styles.photoModalBody}>
                    <Image
                      source={{ uri: fullscreenPhotoUrl }}
                      style={styles.fullscreenImage}
                      resizeMode="contain"
                    />
                  </View>
                )}
              </View>
            </View>
          )}

          {/* In-Modal Request Revision Overlay (prevents iOS stacked Modal deadlock when tapping ขอให้แก้ไข inside Audit Modal) */}
          {userRejectModalVisible && (
            <View style={[StyleSheet.absoluteFill, { zIndex: 9999, elevation: 40 }]}>
              <View style={styles.rejectModalOverlay}>
                <ScrollView
                  style={{ width: '100%' }}
                  contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 20 }}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.rejectModalContent}>
                    <Text style={styles.rejectModalTitle}>
                      {targetUserForReject?.role === 'merchant'
                        ? (targetUserForReject?.merchant_profile as any)?.business_type === 'laundry' ||
                          targetUserForReject?.merchant_profile?.category === 'บริการรับซัก-อบผ้า'
                          ? 'ขอให้แก้ไขข้อมูลใบสมัครร้านซัก-อบผ้า'
                          : 'ขอให้แก้ไขข้อมูลใบสมัครร้านค้า'
                        : 'ขอให้แก้ไขข้อมูลใบสมัครไรเดอร์'}
                    </Text>
                    <Text style={styles.rejectModalShop}>
                      ผู้สมัคร: {targetUserForReject?.full_name} (ID: #{targetUserForReject?.user_id})
                    </Text>
                    <Text style={styles.rejectModalSub}>
                      กรุณาระบุสิ่งที่ต้องการให้แก้ไข เพื่อส่งแจ้งเตือนให้ผู้สมัครเปิดแอปและแก้ไขเอกสารได้ทันที:
                    </Text>

                    {/* Modal-safe CompactSelectDropdown (Rule #53: >= 5 options, inlineMode prevents nested iOS Modal!) */}
                    <CompactSelectDropdown
                      inlineMode
                      label="เลือกเหตุผลมาตรฐาน"
                      title="เลือกเหตุผลที่ต้องการให้ผู้สมัครแก้ไข"
                      placeholder="แตะเพื่อเลือกเหตุผลมาตรฐาน..."
                      value={userRejectionReason.trim()}
                      options={
                        targetUserForReject?.role === 'rider'
                          ? RIDER_REJECT_REASON_PRESETS
                          : (targetUserForReject?.merchant_profile as any)?.business_type === 'laundry' ||
                            targetUserForReject?.merchant_profile?.category === 'บริการรับซัก-อบผ้า'
                          ? LAUNDRY_REJECT_REASON_PRESETS
                          : MERCHANT_REJECT_REASON_PRESETS
                      }
                      onSelect={(val) => setUserRejectionReason(String(val))}
                      style={{ marginBottom: 12 }}
                    />

                    <TextInput
                      style={styles.rejectInput}
                      placeholder="พิมพ์ระบุเหตุผล หรือคำแนะนำในการแก้ไขเอกสาร..."
                      placeholderTextColor="#94A3B8"
                      multiline
                      numberOfLines={3}
                      value={userRejectionReason}
                      onChangeText={setUserRejectionReason}
                    />

                    {canDisqualifyApps && (
                      <View
                        style={{
                          marginTop: 12,
                          marginBottom: 12,
                          paddingTop: 12,
                          borderTopWidth: 1,
                          borderTopColor: '#E2E8F0',
                        }}
                      >
                        <Text style={{ color: '#475569', fontSize: 11, marginBottom: 8, fontWeight: '600' }}>
                          หรือ หากผู้สมัครขาดคุณสมบัติ / ไม่ผ่านเกณฑ์ (ยกเลิกถาวร):
                        </Text>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#FEE2E2',
                            borderWidth: 1.5,
                            borderColor: '#DC2626',
                            borderRadius: 8,
                            paddingVertical: 10,
                            paddingHorizontal: 12,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 8,
                            opacity: processingId ? 0.6 : 1,
                          }}
                          disabled={Boolean(processingId)}
                          onPress={handleConfirmDisqualifyUser}
                          activeOpacity={0.8}
                        >
                          <Text style={{ fontSize: 16 }}>🚫</Text>
                          <View style={{ alignItems: 'center' }}>
                            <Text style={{ color: '#DC2626', fontSize: 13, fontWeight: '800' }}>
                              ไม่ผ่านคุณสมบัติ (ยกเลิกแล้วนำออกจากรายการทันที)
                            </Text>
                            <Text style={{ color: '#475569', fontSize: 10, marginTop: 1 }}>
                              ไม่ต้องระบุเหตุผล • ตัดสิทธิ์และลบใบสมัครออกจากหน้านี้ทันที
                            </Text>
                          </View>
                        </TouchableOpacity>
                      </View>
                    )}

                    <View style={styles.rejectModalBtns}>
                      <TouchableOpacity
                        style={styles.cancelRejectBtn}
                        onPress={() => {
                          setPresetDropdownOpen(false);
                          setUserRejectModalVisible(false);
                          setTargetUserForReject(null);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.cancelRejectText}>ยกเลิก</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.confirmRejectBtn}
                        onPress={handleConfirmRejectUserApplication}
                        disabled={processingId === targetUserForReject?.user_id}
                        activeOpacity={0.8}
                      >
                        {processingId === targetUserForReject?.user_id ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={styles.confirmRejectText}>ยืนยันแจ้งให้แก้ไข</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                </ScrollView>
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* Official A4 Application Print Modal */}
      <ApplicationPrintModal
        visible={showPrintModal}
        onClose={() => {
          if (resumeAuditAfterPrint) {
            setResumeAuditAfterPrint(false);
            switchModalSafely(
              () => setShowPrintModal(false),
              () => setAuditModalVisible(true)
            );
          } else {
            setShowPrintModal(false);
          }
        }}
        data={printData}
      />

      {/* ========================================================================= */}
      {/* FULLSCREEN PHOTO PREVIEW MODAL (ดูภาพขนาดเต็ม)                             */}
      {/* ========================================================================= */}
      <Modal
        visible={photoModalVisible && !auditModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setPhotoModalVisible(false)}
      >
        <View style={styles.photoModalOverlay}>
          <View style={styles.photoModalHeader}>
            <Text style={styles.photoModalTitle} numberOfLines={1}>
              {fullscreenPhotoTitle || 'รูปภาพประกอบ'}
            </Text>
            <TouchableOpacity
              onPress={() => setPhotoModalVisible(false)}
              style={styles.photoCloseBtn}
            >
              <Text style={styles.photoCloseBtnText}>ปิด</Text>
            </TouchableOpacity>
          </View>
          {fullscreenPhotoUrl && (
            <View style={styles.photoModalBody}>
              <Image
                source={{ uri: fullscreenPhotoUrl }}
                style={styles.fullscreenImage}
                resizeMode="contain"
              />
            </View>
          )}
        </View>
      </Modal>

      {/* ========================================================================= */}
      {/* REJECTION MODAL FOR MERCHANT EDIT (ระบุเหตุผลในการปฏิเสธ)                  */}
      {/* ========================================================================= */}
      <Modal
        visible={rejectModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setRejectModalVisible(false)}
      >
        <View style={styles.rejectModalOverlay}>
          <View style={styles.rejectModalContent}>
            <Text style={styles.rejectModalTitle}>ปฏิเสธคำขอแก้ไขข้อมูลสำคัญ</Text>
            <Text style={styles.rejectModalShop}>
              ร้าน: {selectedEditForReject?.shop_name}
            </Text>
            <Text style={styles.rejectModalSub}>
              กรุณาระบุเหตุผลในการไม่อนุมัติ เพื่อให้ร้านค้าทราบและดำเนินการแก้ไขใหม่:
            </Text>
            <CompactSelectDropdown
              inlineMode
              label="เลือกเหตุผลมาตรฐาน"
              placeholder="แตะเพื่อเลือกเหตุผล..."
              value={rejectionReasonText.trim()}
              options={MERCHANT_EDIT_REJECT_PRESETS}
              onSelect={(val) => setRejectionReasonText(String(val))}
              style={{ marginBottom: 10 }}
            />
            <TextInput
              style={styles.rejectInput}
              placeholder="เช่น เลขบัญชีไม่ตรงกับชื่อผู้ถือ, เอกสารภาพถ่ายสมุดบัญชีไม่ชัดเจน"
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={3}
              value={rejectionReasonText}
              onChangeText={setRejectionReasonText}
            />
            <View style={styles.rejectModalBtns}>
              <TouchableOpacity
                style={styles.cancelRejectBtn}
                onPress={() => setRejectModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelRejectText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmRejectBtn, processingId ? { opacity: 0.6 } : null]}
                disabled={Boolean(processingId)}
                onPress={handleConfirmRejectMerchantEdit}
                activeOpacity={0.8}
              >
                <Text style={styles.confirmRejectText}>ยืนยันปฏิเสธ</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================================= */}
      {/* REJECTION MODAL FOR RIDER EDIT (ระบุเหตุผลในการปฏิเสธ)                     */}
      {/* ========================================================================= */}
      <Modal
        visible={riderRejectModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setRiderRejectModalVisible(false)}
      >
        <View style={styles.rejectModalOverlay}>
          <View style={styles.rejectModalContent}>
            <Text style={styles.rejectModalTitle}>ปฏิเสธคำขอแก้ไขข้อมูลไรเดอร์</Text>
            <Text style={styles.rejectModalShop}>
              ไรเดอร์: {selectedRiderEditForReject?.rider_name} (ID: #{selectedRiderEditForReject?.rider_id})
            </Text>
            <Text style={styles.rejectModalSub}>
              กรุณาระบุเหตุผลในการไม่อนุมัติ เพื่อให้ไรเดอร์ทราบและดำเนินการส่งหลักฐานแก้ไขใหม่:
            </Text>
            <CompactSelectDropdown
              inlineMode
              label="เลือกเหตุผลมาตรฐาน"
              placeholder="แตะเพื่อเลือกเหตุผล..."
              value={riderRejectionReasonText.trim()}
              options={RIDER_EDIT_REJECT_PRESETS}
              onSelect={(val) => setRiderRejectionReasonText(String(val))}
              style={{ marginBottom: 10 }}
            />
            <TextInput
              style={styles.rejectInput}
              placeholder="เช่น ภาพถ่ายใบขับขี่ไม่ชัดเจน/หมดอายุ, เลขบัญชีไม่ตรงกับชื่อไรเดอร์"
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={3}
              value={riderRejectionReasonText}
              onChangeText={setRiderRejectionReasonText}
            />
            <View style={styles.rejectModalBtns}>
              <TouchableOpacity
                style={styles.cancelRejectBtn}
                onPress={() => setRiderRejectModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelRejectText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmRejectBtn, processingId ? { opacity: 0.6 } : null]}
                disabled={Boolean(processingId)}
                onPress={handleConfirmRejectRiderEdit}
                activeOpacity={0.8}
              >
                <Text style={styles.confirmRejectText}>ยืนยันปฏิเสธ</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================================= */}
      {/* REJECTION MODAL FOR USER APPLICATIONS (ระบุเหตุผล / ขอให้แก้ไขเอกสาร)      */}
      {/* ========================================================================= */}
      <Modal
        visible={userRejectModalVisible && !auditModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {
          setPresetDropdownOpen(false);
          setUserRejectModalVisible(false);
          setTargetUserForReject(null);
        }}
      >
        <View style={styles.rejectModalOverlay}>
          <ScrollView
            style={{ width: '100%' }}
            contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 20 }}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.rejectModalContent}>
              <Text style={styles.rejectModalTitle}>
                {targetUserForReject?.role === 'merchant'
                  ? (targetUserForReject?.merchant_profile as any)?.business_type === 'laundry' ||
                    targetUserForReject?.merchant_profile?.category === 'บริการรับซัก-อบผ้า'
                    ? 'ขอให้แก้ไขข้อมูลใบสมัครร้านซัก-อบผ้า'
                    : 'ขอให้แก้ไขข้อมูลใบสมัครร้านค้า'
                  : 'ขอให้แก้ไขข้อมูลใบสมัครไรเดอร์'}
              </Text>
              <Text style={styles.rejectModalShop}>
                ผู้สมัคร: {targetUserForReject?.full_name} (ID: #{targetUserForReject?.user_id})
              </Text>
              <Text style={styles.rejectModalSub}>
                กรุณาระบุสิ่งที่ต้องการให้แก้ไข เพื่อส่งแจ้งเตือนให้ผู้สมัครเปิดแอปและแก้ไขเอกสารได้ทันที:
              </Text>

              {/* Modal-safe CompactSelectDropdown (Rule #53: >= 5 options, inlineMode prevents nested iOS Modal!) */}
              <CompactSelectDropdown
                inlineMode
                label="เลือกเหตุผลมาตรฐาน"
                title="เลือกเหตุผลที่ต้องการให้ผู้สมัครแก้ไข"
                placeholder="แตะเพื่อเลือกเหตุผลมาตรฐาน..."
                value={userRejectionReason.trim()}
                options={
                  targetUserForReject?.role === 'rider'
                    ? RIDER_REJECT_REASON_PRESETS
                    : (targetUserForReject?.merchant_profile as any)?.business_type === 'laundry' ||
                      targetUserForReject?.merchant_profile?.category === 'บริการรับซัก-อบผ้า'
                    ? LAUNDRY_REJECT_REASON_PRESETS
                    : MERCHANT_REJECT_REASON_PRESETS
                }
                onSelect={(val) => setUserRejectionReason(String(val))}
                style={{ marginBottom: 12 }}
              />

              <TextInput
                style={styles.rejectInput}
                placeholder="พิมพ์ระบุเหตุผล หรือคำแนะนำในการแก้ไขเอกสาร..."
                placeholderTextColor="#94A3B8"
                multiline
                numberOfLines={3}
                value={userRejectionReason}
                onChangeText={setUserRejectionReason}
              />

              {/* Option: ไม่ผ่านคุณสมบัติ (ยกเลิกแล้วหายไปเลย ไม่ต้องระบุเหตุผล) */}
              {canDisqualifyApps && (
                <View
                  style={{
                    marginTop: 12,
                    marginBottom: 12,
                    paddingTop: 12,
                    borderTopWidth: 1,
                    borderTopColor: '#E2E8F0',
                  }}
                >
                  <Text style={{ color: '#475569', fontSize: 11, marginBottom: 8, fontWeight: '600' }}>
                    หรือ หากผู้สมัครขาดคุณสมบัติ / ไม่ผ่านเกณฑ์ (ยกเลิกถาวร):
                  </Text>
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#FEE2E2',
                      borderWidth: 1.5,
                      borderColor: '#DC2626',
                      borderRadius: 8,
                      paddingVertical: 10,
                      paddingHorizontal: 12,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      opacity: processingId ? 0.6 : 1,
                    }}
                    disabled={Boolean(processingId)}
                    onPress={handleConfirmDisqualifyUser}
                    activeOpacity={0.8}
                  >
                    <Text style={{ fontSize: 16 }}>🚫</Text>
                    <View style={{ alignItems: 'center' }}>
                      <Text style={{ color: '#DC2626', fontSize: 13, fontWeight: '800' }}>
                        ไม่ผ่านคุณสมบัติ (ยกเลิกแล้วนำออกจากรายการทันที)
                      </Text>
                      <Text style={{ color: '#475569', fontSize: 10, marginTop: 1 }}>
                        ไม่ต้องระบุเหตุผล • ตัดสิทธิ์และลบใบสมัครออกจากหน้านี้ทันที
                      </Text>
                    </View>
                  </TouchableOpacity>
                </View>
              )}

              <View style={styles.rejectModalBtns}>
                <TouchableOpacity
                  style={styles.cancelRejectBtn}
                  onPress={() => {
                    setPresetDropdownOpen(false);
                    setUserRejectModalVisible(false);
                    setTargetUserForReject(null);
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.cancelRejectText}>ยกเลิก</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.confirmRejectBtn}
                  onPress={handleConfirmRejectUserApplication}
                  disabled={processingId === targetUserForReject?.user_id}
                  activeOpacity={0.8}
                >
                  {processingId === targetUserForReject?.user_id ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.confirmRejectText}>ยืนยันแจ้งให้แก้ไข</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* ========================================================================= */}
      {/* EXPORT FINANCIAL AUDIT REPORT & EMAIL DISPATCH MODAL                       */}
      {/* ========================================================================= */}
      <Modal
        visible={showExportModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowExportModal(false)}
      >
        <View style={styles.exportModalOverlay}>
          <View style={[styles.exportModalCard, { paddingBottom: sheetBottomPad }]}>
            {/* Header */}
            <View style={styles.exportModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.exportModalTitle}>📄 ส่งออกรายงานบัญชีรายจ่าย & งบดุล</Text>
                <Text style={styles.exportModalSub}>
                  DUMRI Financial Audit • ข้อมูลช่วงเวลา: {expensePeriod === 'today' ? 'วันนี้' : expensePeriod === '7days' ? '7 วันล่าสุด' : expensePeriod === 'month' ? 'เดือนนี้' : 'ทั้งหมด'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.exportModalCloseBtn}
                onPress={() => setShowExportModal(false)}
              >
                <TabIcon name="close" size={18} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              {/* Recipient Email Input */}
              <View style={styles.exportInputGroup}>
                <Text style={styles.exportInputLabel}>
                  อีเมลฝ่ายบัญชี / ผู้รับรายงาน (Destination Email) *
                </Text>
                <TextInput
                  style={styles.exportTextInput}
                  value={targetEmail}
                  onChangeText={setTargetEmail}
                  placeholder="เช่น accounting@dumri.app"
                  placeholderTextColor="#94A3B8"
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
                <Text style={styles.exportInputHint}>
                  ระบบจะสร้างเนื้อหารายงานครบทุกหมวดหมู่ และส่งต่อไปยังอีเมลนี้
                </Text>
              </View>

              {/* Financial Snapshot Box */}
              <View style={styles.exportSnapshotBox}>
                <Text style={styles.exportSnapshotTitle}>📊 ข้อมูลการเงินที่จะถูกส่งออก:</Text>
                <View style={styles.exportSnapshotRow}>
                  <Text style={styles.exportSnapshotKey}>• รายได้ระบบ (Gross Revenue):</Text>
                  <Text style={[styles.exportSnapshotVal, { color: '#B45309' }]}>
                    ฿{(financialSummary?.totalPlatformRevenue ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={styles.exportSnapshotRow}>
                  <Text style={styles.exportSnapshotKey}>• ยอดโอนจ่ายไรเดอร์ (100% ไม่หัก GP):</Text>
                  <Text style={[styles.exportSnapshotVal, { color: '#DC2626' }]}>
                    -฿{(financialSummary?.totalRiderPayouts ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={styles.exportSnapshotRow}>
                  <Text style={styles.exportSnapshotKey}>• ยอดโอนค่าอาหารให้ร้านค้า:</Text>
                  <Text style={[styles.exportSnapshotVal, { color: '#DC2626' }]}>
                    -฿{(financialSummary?.totalMerchantPayouts ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={styles.exportSnapshotRow}>
                  <Text style={styles.exportSnapshotKey}>• ยอดเงินโอนจ่ายตามคำขอถอน:</Text>
                  <Text style={[styles.exportSnapshotVal, { color: '#DC2626' }]}>
                    -฿{(financialSummary?.totalWithdrawalsPaid ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={styles.exportSnapshotRow}>
                  <Text style={styles.exportSnapshotKey}>• ต้นทุนระบบ (เงินเดือน / Cloud / Maps / Store / OTP / อื่นๆ):</Text>
                  <Text style={[styles.exportSnapshotVal, { color: '#DC2626' }]}>
                    -฿{(financialSummary?.totalOperatingBilledCosts ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={[styles.exportSnapshotRow, { borderTopWidth: 1, borderTopColor: '#E2E8F0', paddingTop: 6, marginTop: 4 }]}>
                  <Text style={[styles.exportSnapshotKey, { fontWeight: '800', color: '#0F172A' }]}>• กำไรสุทธิคงเหลือ (Net Balance):</Text>
                  <Text
                    style={[
                      styles.exportSnapshotVal,
                      {
                        color: (financialSummary?.netOperatingBalance ?? 0) >= 0 ? '#15803D' : '#DC2626',
                        fontWeight: '900',
                        fontSize: 14,
                      },
                    ]}
                  >
                    {formatSignedBaht(financialSummary?.netOperatingBalance ?? 0)}
                  </Text>
                </View>
                <Text style={styles.exportSnapshotCount}>
                  จำนวนออเดอร์ที่คำนวณ: {financialSummary?.totalCompletedOrders ?? 0} รายการ • รายการแจกแจง: {financialSummary?.items?.length ?? 0} บิล
                </Text>
              </View>

              {/* Automated Mail Server Notice */}
              <View style={styles.exportMailerNotice}>
                <Text style={styles.exportMailerNoticeTitle}>💡 ข้อมูลการจัดส่งรายงาน:</Text>
                <Text style={styles.exportMailerNoticeText}>
                  เมื่อกดปุ่ม "ส่งอีเมลทันที" ระบบจะเปิดหน้าต่างเขียนจดหมายของ Gmail / โปรแกรมเมลพร้อมกรอกข้อมูลตารางบัญชีครบทุกตัวเลข หรือสามารถกดดาวน์โหลดไฟล์ CSV สำหรับเปิดใน Microsoft Excel ได้ทันทีครับ
                </Text>
              </View>
            </ScrollView>

            {/* Action Buttons */}
            <View style={styles.exportActionColumn}>
              <TouchableOpacity
                style={styles.exportEmailActionBtn}
                onPress={handleSendEmailReport}
                disabled={sendingEmail}
                activeOpacity={0.85}
              >
                {sendingEmail ? (
                  <ActivityIndicator size="small" color="#000000" />
                ) : (
                  <Text style={styles.exportEmailActionBtnText}>
                    📧 ส่งอีเมลทันทีไปยัง {targetEmail || 'อีเมลฝ่ายบัญชี'}
                  </Text>
                )}
              </TouchableOpacity>

              <View style={styles.exportSecondaryRow}>
                <TouchableOpacity
                  style={styles.exportCsvBtn}
                  onPress={handleDownloadCsvReport}
                  activeOpacity={0.8}
                >
                  <Text style={styles.exportCsvBtnText}>📥 ดาวน์โหลดไฟล์ CSV/Excel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.exportCopyBtn}
                  onPress={handleCopyReportToClipboard}
                  activeOpacity={0.8}
                >
                  <Text style={styles.exportCopyBtnText}>📋 คัดลอกข้อความสรุป</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>

      <SystemExpenseEditorModal
        visible={expenseEditorVisible}
        initialExpense={editingExpense}
        onClose={() => {
          setExpenseEditorVisible(false);
          setEditingExpense(null);
        }}
        onSaved={() => reloadExpenses(expensePeriod)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({

  /* FINANCIAL & EXPENSES TAB STYLES */
  expenseHeaderBanner: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  expenseHeaderTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
  },
  expenseHeaderSub: {
    color: '#475569',
    fontSize: 12,
    marginTop: 4,
  },
  expenseHeaderActionCol: {
    gap: 6,
    alignItems: 'flex-end',
  },
  addExpenseBtn: {
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#EAB308',
    paddingVertical: 9,
    paddingHorizontal: 13,
    borderRadius: 10,
  },
  addExpenseBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '900',
  },
  exportReportBtn: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  exportReportBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  periodFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    padding: 10,
    borderRadius: 10,
  },
  periodLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  periodBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  periodBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  periodBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  periodBtnTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  kpiGrid: {
    gap: 10,
  },
  kpiCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  kpiCardRed: {
    backgroundColor: '#FEE2E2',
    borderColor: '#EF4444',
  },
  kpiCardGreen: {
    backgroundColor: '#DCFCE7',
    borderColor: '#22C55E',
  },
  kpiLabel: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '700',
  },
  kpiValue: {
    color: '#0F172A',
    fontSize: 22,
    fontWeight: '900',
  },
  kpiValueRed: {
    color: '#DC2626',
    fontSize: 24,
    fontWeight: '900',
  },
  kpiValueOrange: {
    color: '#B45309',
    fontSize: 22,
    fontWeight: '900',
  },
  kpiValueGreen: {
    color: '#15803D',
    fontSize: 22,
    fontWeight: '900',
  },
  kpiSub: {
    color: '#64748B',
    fontSize: 11,
  },
  expenseSectionHeader: {
    marginTop: 8,
    gap: 2,
  },
  expenseSectionTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
  },
  expenseSectionSub: {
    color: '#64748B',
    fontSize: 11,
  },
  expenseCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  expenseCardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  expenseItemTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
  },
  expenseCategoryBadge: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '600',
  },
  expenseAmountText: {
    color: '#DC2626',
    fontSize: 16,
    fontWeight: '900',
  },
  expenseStatusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginTop: 3,
  },
  expenseStatusBadgePaid: {
    backgroundColor: '#DCFCE7',
  },
  expenseStatusBadgeBilled: {
    backgroundColor: '#FEF9C3',
  },
  expenseStatusBadgePlanned: {
    backgroundColor: '#E2E8F0',
  },
  sourceFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sourceFilterPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sourceFilterPillActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  sourceFilterText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  sourceFilterTextActive: {
    color: '#FACC15',
    fontWeight: '800',
  },
  expenseEditRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  expenseEditBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  expenseEditBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  expenseDeleteBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    minWidth: 64,
    alignItems: 'center',
  },
  expenseDeleteBtnText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '800',
  },
  expenseStatusBadgeText: {
    color: '#0F172A',
    fontSize: 10,
    fontWeight: '700',
  },
  expenseDetailText: {
    color: '#334155',
    fontSize: 12,
    lineHeight: 17,
  },
  expenseMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 6,
  },
  expenseTimeText: {
    color: '#64748B',
    fontSize: 11,
  },
  expenseOrderTag: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },

  safeContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '900',
  },
  headerSubtitle: {
    color: '#475569',
    fontSize: 11,
    marginTop: 2,
  },
  refreshBtn: {
    padding: 8,
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
  },
  markAllReadBtn: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  markAllReadBtnText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  tabsContainer: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabsScrollContent: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  tabBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  tabBtnActiveGreen: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnTextActiveGreen: {
    color: '#000000',
    fontWeight: '900',
  },
  tabBtnActiveOrange: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnTextActiveOrange: {
    color: '#000000',
    fontWeight: '900',
  },
  tabBtnActiveAmber: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnTextActiveAmber: {
    color: '#000000',
    fontWeight: '900',
  },
  tabBtnActiveGold: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnTextActiveGold: {
    color: '#000000',
    fontWeight: '900',
  },
  tabBtnActiveBlue: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnTextActiveBlue: {
    color: '#000000',
    fontWeight: '900',
  },
  tabBtnText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    color: '#475569',
    fontSize: 13,
    marginTop: 10,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
  },
  emptyTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: '#64748B',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },

  // Merchant card
  cardMerchant: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  badgeMerchant: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeMerchantText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  badgeStatusNeedsRevision: {
    backgroundColor: 'rgba(249, 115, 22, 0.15)',
    borderWidth: 1,
    borderColor: '#F97316',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeStatusNeedsRevisionText: {
    color: '#C2410C',
    fontSize: 11,
    fontWeight: '800',
  },
  badgeStatusPending: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeStatusPendingText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  rejectionNoticeCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#F97316',
    borderRadius: 10,
    padding: 12,
    marginTop: 8,
    marginBottom: 8,
  },
  rejectionNoticeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  rejectionNoticeTitle: {
    color: '#C2410C',
    fontSize: 12,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  rejectionNoticeTime: {
    color: '#475569',
    fontSize: 11,
  },
  rejectionNoticeBody: {
    color: '#0F172A',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  rejectionNoticeSub: {
    color: '#475569',
    fontSize: 11,
  },
  merchantShopName: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 8,
    marginBottom: 4,
  },
  merchantOwnerText: {
    color: '#475569',
    fontSize: 13,
    marginBottom: 8,
  },

  storefrontThumbContainer: {
    position: 'relative',
    marginVertical: 6,
    borderRadius: 10,
    overflow: 'hidden',
  },
  storefrontPhoto: {
    width: '100%',
    height: 160,
    backgroundColor: '#F8FAFC',
  },
  zoomOverlayBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  zoomOverlayText: {
    color: '#0F172A',
    fontSize: 10,
    fontWeight: '700',
  },

  locationSummaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginVertical: 8,
    gap: 8,
  },
  locSummaryLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 2,
  },
  locSummaryText: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '600',
  },
  locGpsText: {
    fontSize: 10,
    color: '#0F172A',
    marginTop: 2,
    fontWeight: '600',
  },
  mapPinBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  mapPinBtnText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
  },

  deepAuditBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    marginVertical: 8,
  },
  deepAuditBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },

  // Rider card
  cardRider: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  badgeRider: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeRiderText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  riderName: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 8,
    marginBottom: 4,
  },
  riderContact: {
    color: '#0F172A',
    fontSize: 13,
    marginBottom: 8,
  },

  // Withdrawal card
  cardWithdrawal: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  badgeWithdrawal: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeWdRider: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  badgeWdMerchant: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  badgeWithdrawalText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  wdAmountRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  wdAmountLabel: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  wdAmountValue: {
    color: '#0F172A',
    fontSize: 20,
    fontWeight: '900',
  },
  wdRequesterText: {
    color: '#0F172A',
    fontSize: 13,
    marginBottom: 10,
  },
  wdBankBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 3,
    marginBottom: 10,
  },
  wdBankTitle: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 2,
  },
  wdBankDetail: {
    color: '#0F172A',
    fontSize: 12,
  },
  refInputGroup: {
    marginBottom: 12,
  },
  refInputLabel: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  refInput: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    color: '#0F172A',
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },

  // Slip card
  cardSlip: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },

  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  orderNo: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  amountText: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  customerName: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  methodText: {
    color: '#0F172A',
    fontSize: 12,
    marginBottom: 2,
  },
  timeText: {
    color: '#475569',
    fontSize: 11,
  },
  metaBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    marginVertical: 8,
    gap: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  metaText: {
    color: '#0F172A',
    fontSize: 12,
    lineHeight: 16,
  },
  gpBadge: {
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  gpBadgeText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  viewSlipBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    marginVertical: 10,
  },
  viewSlipBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },

  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  rejectBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  rejectBtnSecondary: {
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  rejectBtnText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '800',
  },
  approveBtnGreen: {
    flex: 2,
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnGreenText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  approveBtnOrange: {
    flex: 2,
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnOrangeText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  approveBtnGold: {
    flex: 2,
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnGoldText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  approveBtnBlue: {
    flex: 2,
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnBlueText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },

  // Comprehensive Audit Modal Styles
  auditModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
  },
  auditModalContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  auditModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  auditModalTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '900',
  },
  auditModalSub: {
    color: '#475569',
    fontSize: 11,
    marginTop: 2,
  },
  auditCloseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
  },
  auditCloseBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  auditPrintBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#EAB308',
    borderRadius: 8,
  },
  auditPrintBtnText: {
    color: '#854D0E',
    fontSize: 12,
    fontWeight: '800',
  },
  cardPrintBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#EAB308',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardPrintBtnText: {
    color: '#854D0E',
    fontSize: 12,
    fontWeight: '800',
  },
  auditModalScrollContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 30,
  },
  auditSectionCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  auditSectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  auditSectionNumber: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 20,
  },
  auditSectionTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  auditRowItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
  },
  auditLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  auditValue: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '500',
    flex: 1.4,
    textAlign: 'right',
  },
  auditValueBold: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    flex: 1.4,
    textAlign: 'right',
  },
  callSmallBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  callSmallBtnText: {
    color: '#0F172A',
    fontSize: 10,
    fontWeight: '800',
  },
  auditChipPill: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  auditChipPillText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  openMapLargeBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    marginTop: 6,
  },
  openMapLargeBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  storefrontNoteBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  storefrontNoteText: {
    color: '#0F172A',
    fontSize: 11,
    lineHeight: 16,
  },
  auditStorefrontImage: {
    width: '100%',
    height: 200,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  auditZoomBadge: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  auditZoomBadgeText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  bankVerifyCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginTop: 4,
  },
  bankVerifyCheckText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  gpContractVerifiedBadge: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    padding: 8,
    alignItems: 'center',
    marginBottom: 6,
  },
  gpContractVerifiedText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  gpTierMiniTable: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  gpTierMiniRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpRuleNote: {
    color: '#0F172A',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },

  auditModalFooter: {
    flexDirection: 'row',
    padding: 14,
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  modalRejectBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  modalRejectBtnText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '800',
  },
  modalApproveBtn: {
    flex: 2,
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  modalApproveBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },

  // Fullscreen Photo Modal
  photoModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
  },
  photoModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 40 : 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  photoModalTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  photoCloseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
  },
  photoCloseBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  photoModalBody: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullscreenImage: {
    width: '100%',
    height: '100%',
  },

  // Merchant Edit Card & Diff Styles
  cardMerchantEdit: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  badgeAmber: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  badgeAmberText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '800',
  },
  editShopName: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 6,
    marginBottom: 2,
  },
  editIdText: {
    color: '#64748B',
    fontSize: 11,
    marginBottom: 12,
  },
  diffComparisonBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },
  diffComparisonHeader: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 2,
  },
  diffItemBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 10,
  },
  diffItemBoxChanged: {
    borderColor: '#E2E8F0',
    backgroundColor: '#F1F5F9',
  },
  diffItemTitle: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  diffValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  diffOldVal: {
    color: '#64748B',
    fontSize: 12,
    textDecorationLine: 'line-through',
  },
  diffArrow: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  diffNewVal: {
    color: '#0F172A',
    fontSize: 12,
  },
  diffNewValHighlight: {
    color: '#0F172A',
    fontWeight: '800',
  },
  reasonBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 6,
    padding: 8,
    marginTop: 4,
  },
  reasonLabel: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  reasonText: {
    color: '#0F172A',
    fontSize: 12,
    marginTop: 2,
  },
  docLabel: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 6,
  },
  docThumbContainer: {
    height: 140,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    position: 'relative',
  },
  docThumbImage: {
    width: '100%',
    height: '100%',
  },
  editActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  approveEditBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  approveEditBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
  },
  rejectEditBtn: {
    flex: 1,
    backgroundColor: '#EF4444',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectEditBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  mapLinkBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  mapLinkBtnText: {
    color: '#000000',
    fontSize: 11,
    fontWeight: '800',
  },
  diffLandmarkNote: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },
  adminMapPreviewBox: {
    marginTop: 8,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },

  // Reject Modal Styles
  rejectModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  rejectModalContent: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 20,
  },
  rejectModalTitle: {
    color: '#EF4444',
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 6,
  },
  rejectModalShop: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6,
  },
  rejectModalSub: {
    color: '#475569',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 12,
  },
  rejectInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    padding: 12,
    color: '#0F172A',
    fontSize: 13,
    height: 80,
    textAlignVertical: 'top',
    marginBottom: 16,
  },
  rejectModalBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  cancelRejectBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  cancelRejectText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  confirmRejectBtn: {
    flex: 1,
    backgroundColor: '#EF4444',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  confirmRejectText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  ownerBankBanner: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  ownerBankTitle: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '800',
  },
  ownerBankConfigLink: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#22C55E',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  ownerBankConfigLinkText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },
  ownerBankDetail: {
    color: '#334155',
    fontSize: 12,
    lineHeight: 18,
  },
  ownerBankNote: {
    color: '#15803D',
    fontSize: 11,
    marginTop: 4,
  },
  wdSubToggleRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  wdSubBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  wdSubBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  wdSubBtnActiveGreen: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  wdSubText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  wdSubTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  wdSubTextActiveGreen: {
    color: '#000000',
    fontWeight: '900',
  },
  wdSlipUploadBox: {
    marginBottom: 10,
  },
  wdPickSlipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 12,
    marginTop: 6,
  },
  wdPickSlipText: {
    color: '#B45309',
    fontSize: 13,
    fontWeight: '800',
  },
  wdSlipPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  wdSlipPreviewImg: {
    width: 64,
    height: 80,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
  },
  wdChangeSlipBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  wdChangeSlipText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  wdRemoveSlipBtn: {
    backgroundColor: '#FEE2E2',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  wdRemoveSlipText: {
    color: '#DC2626',
    fontSize: 11,
    fontWeight: '700',
  },
  exportModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  exportModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    width: '100%',
    maxWidth: 540,
    padding: 18,
  },
  exportModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 12,
    marginBottom: 14,
  },
  exportModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  exportModalSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  exportModalCloseBtn: {
    padding: 4,
  },
  exportInputGroup: {
    marginBottom: 14,
  },
  exportInputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  exportTextInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    color: '#0F172A',
    fontSize: 13,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  exportInputHint: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
  },
  exportSnapshotBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
    gap: 6,
  },
  exportSnapshotTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  exportSnapshotRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  exportSnapshotKey: {
    fontSize: 12,
    color: '#475569',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  exportSnapshotVal: {
    fontSize: 12,
    fontWeight: '800',
  },
  exportSnapshotCount: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
  },
  exportMailerNotice: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    padding: 10,
    marginBottom: 14,
  },
  exportMailerNoticeTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#B45309',
    marginBottom: 4,
  },
  exportMailerNoticeText: {
    fontSize: 11,
    color: '#334155',
    lineHeight: 16,
  },
  exportActionColumn: {
    marginTop: 6,
    gap: 8,
  },
  exportEmailActionBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportEmailActionBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  exportSecondaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  exportCsvBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportCsvBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  exportCopyBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportCopyBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
});
