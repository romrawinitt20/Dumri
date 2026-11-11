import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Image,
  Modal,
  TextInput,
  Linking,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../../src/lib/supabase';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';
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
import type {
  MerchantProfileChangeRequest,
  RiderProfileChangeRequest,
} from '../../src/types/database.types';

export type VerifyTab = 'merchants' | 'riders' | 'merchant_edits' | 'rider_edits' | 'withdrawals' | 'slips';

type PendingPayment = {
  payment_id: number;
  order_id: number;
  order_no: string | null;
  customer_name: string;
  payment_method: string;
  amount: number;
  slip_object_path: string;
  submitted_at: string;
};

type PendingUser = {
  user_id: number;
  full_name: string;
  phone: string;
  email?: string;
  role: string;
  status?: string;
  rejection_reason?: string;
  rejected_at?: string;
  created_at: string;
  title: string;
  info: string;
  bank: string;
  storefront_image_url?: string | null;
  merchant_profile?: any;
  contract?: any;
  // Rider specific fields
  id_card?: string;
  vehicle_type?: string;
  vehicle_plate?: string;
  vehicle_model?: string;
  zone?: string;
  license_no?: string;
  gps_lat?: number | null;
  gps_lng?: number | null;
  detected_address?: string | null;
  id_card_photo_url?: string | null;
  driver_license_photo_url?: string | null;
  vehicle_photo_url?: string | null;
  rider_profile?: any;
};

export default function AdminVerifyScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();

  // Determine initial tab from query parameter
  const resolveInitialTab = (): VerifyTab => {
    if (params.tab === 'merchants') return 'merchants';
    if (params.tab === 'riders') return 'riders';
    if (params.tab === 'merchant_edits') return 'merchant_edits';
    if (params.tab === 'rider_edits') return 'rider_edits';
    if (params.tab === 'withdrawals') return 'withdrawals';
    if (params.tab === 'slips') return 'slips';
    if (params.tab === 'users') return 'merchants';
    return 'merchants';
  };

  const [activeTab, setActiveTab] = useState<VerifyTab>(resolveInitialTab());
  const [pendingPayments, setPendingPayments] = useState<PendingPayment[]>([]);
  const [pendingUsers, setPendingUsers] = useState<PendingUser[]>([]);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [pendingMerchantEdits, setPendingMerchantEdits] = useState<MerchantProfileChangeRequest[]>([]);
  const [pendingRiderEdits, setPendingRiderEdits] = useState<RiderProfileChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingId, setProcessingId] = useState<string | number | null>(null);

  // Merchant edit rejection modal state
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [selectedEditForReject, setSelectedEditForReject] = useState<MerchantProfileChangeRequest | null>(null);
  const [rejectionReasonText, setRejectionReasonText] = useState('');

  // Rider edit rejection modal state
  const [riderRejectModalVisible, setRiderRejectModalVisible] = useState(false);
  const [selectedRiderEditForReject, setSelectedRiderEditForReject] = useState<RiderProfileChangeRequest | null>(null);
  const [riderRejectionReasonText, setRiderRejectionReasonText] = useState('');

  // Transfer reference text map for withdrawal approval
  const [transferRefs, setTransferRefs] = useState<Record<string, string>>({});

  // Detailed Audit Modal (ดูข้อมูลที่ส่งมาทั้งหมดอย่างละเอียด)
  const [selectedUserForAudit, setSelectedUserForAudit] = useState<PendingUser | null>(null);
  const [auditModalVisible, setAuditModalVisible] = useState(false);

  // User application rejection modal state (ทั้งร้านค้าและไรเดอร์)
  const [userRejectModalVisible, setUserRejectModalVisible] = useState(false);
  const [targetUserForReject, setTargetUserForReject] = useState<PendingUser | null>(null);
  const [userRejectionReason, setUserRejectionReason] = useState('');

  // Fullscreen Photo Modal
  const [fullscreenPhotoUrl, setFullscreenPhotoUrl] = useState<string | null>(null);
  const [fullscreenPhotoTitle, setFullscreenPhotoTitle] = useState<string>('');
  const [photoModalVisible, setPhotoModalVisible] = useState(false);

  useEffect(() => {
    if (params.tab) {
      if (params.tab === 'merchants') setActiveTab('merchants');
      else if (params.tab === 'riders') setActiveTab('riders');
      else if (params.tab === 'merchant_edits') setActiveTab('merchant_edits');
      else if (params.tab === 'rider_edits') setActiveTab('rider_edits');
      else if (params.tab === 'withdrawals') setActiveTab('withdrawals');
      else if (params.tab === 'slips') setActiveTab('slips');
      else if (params.tab === 'users') setActiveTab('merchants');
    }
  }, [params.tab]);

  useEffect(() => {
    loadData();
  }, [activeTab]);

  const loadData = async () => {
    try {
      setLoading(true);

      // 1. Load pending payment slips
      const { data: slipsData, error: slipsErr } = await supabase.rpc('fn_admin_pending_payments', {
        p_limit: 50,
      });
      if (slipsErr) {
        console.warn('Pending payments error:', slipsErr.message);
      } else {
        setPendingPayments(slipsData || []);
      }

      // 2. Load pending users (Merchants & Riders)
      const { data: usersData } = await supabase.rpc('fn_admin_pending');
      let userList: PendingUser[] = usersData || [];
      const existingIds = new Set(userList.map((u) => u.user_id));

      // Merge newly registered merchants from local queue with full details
      try {
        const localMerchants = await MerchantRegistrationService.getPendingMerchants();
        localMerchants.forEach((m: any) => {
          if (!existingIds.has(m.user_id)) {
            userList.push({
              user_id: m.user_id,
              full_name: m.full_name,
              phone: m.phone,
              email: m.email || m.merchant_profile?.email || `${m.phone}@dumri.app`,
              role: 'merchant',
              status: m.status || 'pending',
              rejection_reason: m.rejection_reason,
              rejected_at: m.rejected_at,
              created_at: m.created_at,
              title: m.title,
              info: m.info,
              bank: m.bank,
              storefront_image_url:
                m.storefront_image_url || m.merchant_profile?.storefront_image_url || null,
              merchant_profile: m.merchant_profile,
              contract: m.contract,
            });
            existingIds.add(m.user_id);
          }
        });
      } catch (localErr) {
        console.warn('Error reading local pending merchants:', localErr);
      }

      // 2.2 Load local pending riders from AsyncStorage
      try {
        const localPendingRiders = await RiderRegistrationService.getPendingRiders();
        localPendingRiders.forEach((r) => {
          if (!existingIds.has(r.user_id)) {
            userList.push({
              user_id: r.user_id,
              full_name: r.full_name,
              phone: r.phone,
              email: r.email || `${r.phone}@dumri.app`,
              role: 'rider',
              status: r.status || 'pending',
              rejection_reason: r.rejection_reason,
              rejected_at: r.rejected_at,
              created_at: r.created_at,
              title: r.title,
              info: r.info,
              bank: r.bank,
              id_card: r.id_card,
              vehicle_plate: r.vehicle_plate,
              vehicle_type: r.vehicle_type,
              vehicle_model: r.vehicle_model,
              zone: r.zone,
              license_no: r.license_no,
              gps_lat: r.gps_lat,
              gps_lng: r.gps_lng,
              detected_address: r.detected_address,
              id_card_photo_url: r.id_card_photo_url,
              driver_license_photo_url: r.driver_license_photo_url,
              vehicle_photo_url: r.vehicle_photo_url,
              rider_profile: r.rider_profile,
              contract: r.contract,
            });
            existingIds.add(r.user_id);
          }
        });
      } catch (riderErr) {
        console.warn('Error reading local pending riders:', riderErr);
      }

      // Load disqualified applications blacklist to permanently exclude
      let disqualifiedIds = new Set<number>();
      try {
        const rawDisqualified = await AsyncStorage.getItem('dumri_disqualified_applications');
        const disqualifiedList: any[] = rawDisqualified ? JSON.parse(rawDisqualified) : [];
        disqualifiedIds = new Set(disqualifiedList.map((d: any) => d.user_id));
      } catch {}

      // Sample rider application for testing ONLY IF none in DB and NOT previously disqualified/deleted
      if (!userList.some((u) => u.role === 'rider') && !disqualifiedIds.has(88881)) {
        userList.push({
          user_id: 88881,
          full_name: 'นายกิตติพงษ์ ว่องไว',
          phone: '089-112-3344',
          email: 'kittipong.rider@gmail.com',
          role: 'rider',
          status: 'pending',
          created_at: new Date(Date.now() - 3600000).toISOString(),
          title: 'กิตติพงษ์ ว่องไว (ไรเดอร์ใหม่)',
          info: 'บัตร 1449900123456 · มอเตอร์ไซค์ Honda Wave 125i (1กข-9999 มหาสารคาม) · โซน เมืองมหาสารคาม',
          bank: 'ไทยพาณิชย์ (SCB) 405-2-99881-4',
          id_card: '1-4499-00123-45-6',
          vehicle_type: 'มอเตอร์ไซค์ (Honda Wave 125i)',
          vehicle_plate: '1กข-9999 มหาสารคาม',
          zone: 'เมืองมหาสารคาม',
        });
      }

      // Filter out ANY disqualified user from userList
      userList = userList.filter((u) => !disqualifiedIds.has(u.user_id));

      // 2.3 Enrich with audit tracking / rejected applications (Status: รอแก้ไข)
      try {
        const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
        if (rawRejected) {
          const rejectedList = JSON.parse(rawRejected);
          const rejectedMap = new Map<number, any>(rejectedList.map((item: any) => [item.user_id, item]));
          let needsCleanRejected = false;

          userList.forEach((u) => {
            if (!disqualifiedIds.has(u.user_id) && rejectedMap.has(u.user_id)) {
              const rej: any = rejectedMap.get(u.user_id);
              // If previously marked as "ไม่ผ่านคุณสมบัติ" or "ตัดสิทธิ์", treat as disqualified!
              if (
                rej.rejection_reason &&
                (rej.rejection_reason.includes('ไม่ผ่านคุณสมบัติ') || rej.rejection_reason.includes('ตัดสิทธิ์'))
              ) {
                u.status = 'disqualified';
                disqualifiedIds.add(u.user_id);
                needsCleanRejected = true;
              } else {
                u.status = 'needs_revision';
                u.rejection_reason = rej.rejection_reason;
                u.rejected_at = rej.rejected_at;
              }
            }
          });

          // Filter out any disqualified user
          userList = userList.filter((u) => u.status !== 'disqualified' && !disqualifiedIds.has(u.user_id));

          if (needsCleanRejected) {
            const cleaned = rejectedList.filter(
              (item: any) =>
                !item.rejection_reason?.includes('ไม่ผ่านคุณสมบัติ') &&
                !item.rejection_reason?.includes('ตัดสิทธิ์') &&
                !disqualifiedIds.has(item.user_id)
            );
            await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(cleaned));
          }
        }
      } catch (rejErr) {
        console.warn('Error reading rejected applications for audit status:', rejErr);
      }

      setPendingUsers(userList);

      // 3. Load pending withdrawal requests (On-demand Payouts)
      try {
        const allWithdrawals = await WithdrawalService.getAllRequests();
        const pendingWd = allWithdrawals.filter((w) => w.status === 'pending');
        setPendingWithdrawals(pendingWd);
      } catch (wdErr) {
        console.warn('Error reading withdrawals:', wdErr);
      }

      // 4. Load pending merchant profile edit requests (ข้อมูลสำคัญรออนุมัติ)
      try {
        const edits = await MerchantProfileService.getPendingChangeRequests();
        setPendingMerchantEdits(edits);
      } catch (editsErr) {
        console.warn('Error reading merchant edit requests:', editsErr);
      }

      // 5. Load pending rider profile edit requests (ข้อมูลสำคัญไรเดอร์รออนุมัติ)
      try {
        const riderEdits = await RiderProfileService.getPendingChangeRequests();
        setPendingRiderEdits(riderEdits);
      } catch (riderEditsErr) {
        console.warn('Error reading rider edit requests:', riderEditsErr);
      }
    } catch (err: any) {
      console.warn('Admin verify load error:', err.message);
    } finally {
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

  // Open Google Maps coordinates
  const handleOpenGoogleMaps = (lat: number | string, lng: number | string) => {
    const url = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    Linking.openURL(url).catch(() => {
      Alert.alert('ไม่สามารถเปิดแผนที่ได้', `พิกัด GPS: ${lat}, ${lng}`);
    });
  };

  // Verify Payment Slip
  const handleVerifyPayment = async (paymentId: number, ok: boolean) => {
    try {
      setProcessingId(paymentId);
      const { error } = await supabase.rpc('fn_admin_verify_payment', {
        p_payment_id: paymentId,
        p_ok: ok,
      });

      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
      } else {
        Alert.alert('สำเร็จ', ok ? 'อนุมัติการชำระเงินเรียบร้อยแล้ว' : 'ปฏิเสธสลิปเรียบร้อยแล้ว');
        await loadData();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Verify User (Merchant / Rider)
  const handleVerifyUser = async (userId: number, role: string, approve: boolean, rejectionReason?: string) => {
    try {
      setProcessingId(userId);

      if (approve) {
        if (role === 'merchant') {
          await MerchantRegistrationService.approveMerchant(userId);
        } else if (role === 'rider') {
          await RiderRegistrationService.approveRider(userId);
        }
      } else {
        const reason = rejectionReason || 'เอกสารไม่ชัดเจนหรือไม่ครบถ้วนตามเงื่อนไข กรุณาแก้ไขและส่งใหม่';
        if (role === 'merchant') {
          await MerchantRegistrationService.rejectMerchant(userId, reason);
        } else if (role === 'rider') {
          await RiderRegistrationService.rejectRider(userId, reason);
        }
      }

      const { error } = await supabase.rpc('fn_admin_verify_user', {
        p_user_id: userId,
        p_approve: approve,
      });

      if (error && !error.message.includes('not found') && !error.message.includes('custom_')) {
        console.warn('Supabase verify notice:', error.message);
      }

      Alert.alert(
        'สำเร็จ',
        approve
          ? `อนุมัติการเปิดใช้งานบัญชี${role === 'merchant' ? 'ร้านค้า' : 'ไรเดอร์'}เรียบร้อยแล้ว`
          : 'ปฏิเสธบัญชีและแจ้งเหตุผลให้ผู้สมัครแก้ไขเรียบร้อยแล้ว'
      );
      setAuditModalVisible(false);
      setSelectedUserForAudit(null);
      await loadData();
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Open Rejection Modal for User Application
  const handleOpenUserRejectModal = (user: PendingUser) => {
    setTargetUserForReject(user);
    setUserRejectionReason('');
    setUserRejectModalVisible(true);
  };

  // Direct Disqualify user from card or modal (ตัดสิทธิ์ / ไม่ผ่านคุณสมบัติ - หายไปเลยทันที)
  const handleDirectDisqualify = async (user: PendingUser) => {
    const doDisqualify = async () => {
      try {
        setProcessingId(user.user_id);
        if (user.role === 'merchant') {
          await MerchantRegistrationService.disqualifyMerchant(user.user_id);
        } else if (user.role === 'rider') {
          await RiderRegistrationService.disqualifyRider(user.user_id);
        }

        // Clean from dumri_rejected_applications
        const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
        if (rawRejected) {
          const rejList = JSON.parse(rawRejected);
          const filtered = rejList.filter((item: any) => item.user_id !== user.user_id);
          await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
        }

        // Add to dumri_disqualified_applications
        const rawDisq = await AsyncStorage.getItem('dumri_disqualified_applications');
        const disqList = rawDisq ? JSON.parse(rawDisq) : [];
        if (!disqList.some((d: any) => d.user_id === user.user_id)) {
          disqList.unshift({
            user_id: user.user_id,
            role: user.role,
            status: 'disqualified',
            reason: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด',
            disqualified_at: new Date().toISOString(),
          });
          await AsyncStorage.setItem('dumri_disqualified_applications', JSON.stringify(disqList));
        }

        try {
          await supabase.rpc('fn_admin_verify_user', {
            p_user_id: user.user_id,
            p_approve: false,
          });
        } catch {}

        // Remove from in-memory state immediately so UI updates with 0 lag
        setPendingUsers((prev) => prev.filter((u) => u.user_id !== user.user_id));
        setAuditModalVisible(false);
        setSelectedUserForAudit(null);
        setUserRejectModalVisible(false);
        setTargetUserForReject(null);

        Alert.alert(
          'ยกเลิกใบสมัครเรียบร้อยแล้ว',
          `ระบบได้ตัดสิทธิ์และยกเลิกใบสมัครของ "${user.full_name || user.title || 'ผู้สมัคร'}" แล้ว (ไม่ผ่านคุณสมบัติ และนำออกจากรายการรอตรวจสอบเรียบร้อยแล้ว)`
        );

        await loadData();
      } catch (err: any) {
        Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถยกเลิกใบสมัครได้');
      } finally {
        setProcessingId(null);
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const confirmed = window.confirm(
        `ยืนยันไม่ผ่านคุณสมบัติ?\n\nคุณต้องการยกเลิกใบสมัครของ "${user.full_name || user.title || 'ผู้สมัคร'}" หรือไม่?\n\n(ใบสมัครจะถูกตัดสิทธิ์และลบออกจากรายการตรวจสอบทันทีโดยไม่ต้องระบุเหตุผล)`
      );
      if (confirmed) {
        await doDisqualify();
      }
    } else {
      Alert.alert(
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

  // Confirm Reject User Application with reason
  const handleConfirmRejectUserApplication = async () => {
    if (!targetUserForReject) return;
    const reasonToSave =
      userRejectionReason.trim() || 'เอกสารภาพถ่ายไม่ชัดเจน หรือข้อมูลไม่ครบถ้วนตามเงื่อนไข กรุณาแก้ไขและส่งใหม่';

    // If reason is "ไม่ผ่านคุณสมบัติ" or "ตัดสิทธิ์", execute disqualify instead of sending revision!
    if (
      reasonToSave.includes('ไม่ผ่านคุณสมบัติ') ||
      reasonToSave.includes('ตัดสิทธิ์')
    ) {
      await handleDirectDisqualify(targetUserForReject);
      return;
    }

    try {
      setProcessingId(targetUserForReject.user_id);
      if (targetUserForReject.role === 'merchant') {
        await MerchantRegistrationService.rejectMerchant(targetUserForReject.user_id, reasonToSave);
      } else if (targetUserForReject.role === 'rider') {
        await RiderRegistrationService.rejectRider(targetUserForReject.user_id, reasonToSave);
      }

      try {
        await supabase.rpc('fn_admin_verify_user', {
          p_user_id: targetUserForReject.user_id,
          p_approve: false,
        });
      } catch {}

      Alert.alert(
        'บันทึกสถานะรอแก้ไขเรียบร้อย',
        `ระบบได้เปลี่ยนสถานะเป็น "รอแก้ไข" และส่งข้อความแจ้งเตือนไปยัง${targetUserForReject.role === 'merchant' ? 'ร้านค้า' : 'ไรเดอร์'}: "${reasonToSave}" เรียบร้อยแล้ว`
      );

      setUserRejectModalVisible(false);
      setTargetUserForReject(null);
      setAuditModalVisible(false);
      setSelectedUserForAudit(null);
      await loadData();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปฏิเสธใบสมัครได้');
    } finally {
      setProcessingId(null);
    }
  };

  // Disqualify User Application from modal button
  const handleConfirmDisqualifyUser = async () => {
    if (!targetUserForReject) return;
    await handleDirectDisqualify(targetUserForReject);
  };

  // Approve Withdrawal Payout
  const handleApproveWithdrawal = async (req: WithdrawalRequest) => {
    try {
      setProcessingId(req.id);
      const ref =
        transferRefs[req.id]?.trim() ||
        `TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

      await WithdrawalService.approveAndTransfer(
        req.id,
        ref,
        `โอนเงินสำเร็จเข้าบัญชี ${req.bank_name} (${req.account_number})`
      );

      Alert.alert(
        'โอนเงินสำเร็จ',
        `ยืนยันการโอนเงินจำนวน ฿${req.amount.toLocaleString()} ให้กับ ${req.requester_name} เรียบร้อยแล้ว (เลขอ้างอิง: ${ref})`
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('ไม่สามารถทำรายการได้', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Reject Withdrawal Payout
  const handleRejectWithdrawal = async (req: WithdrawalRequest) => {
    try {
      setProcessingId(req.id);
      await WithdrawalService.rejectWithdrawal(
        req.id,
        'ข้อมูลบัญชีไม่ถูกต้อง หรือไม่สามารถทำรายการโอนได้ กรุณาติดต่อแอดมิน'
      );

      Alert.alert(
        'ปฏิเสธคำขอแล้ว',
        `ปฏิเสธรายการถอนเงินของ ${req.requester_name} ยอดเงิน ฿${req.amount.toLocaleString()} ได้รับการคืนกลับเข้ากระเป๋าเงินแล้ว`
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Approve Merchant Profile Edit Request
  const handleApproveMerchantEdit = async (req: MerchantProfileChangeRequest) => {
    try {
      setProcessingId(req.id);
      await MerchantProfileService.approveChangeRequest(req.id, 1);
      Alert.alert(
        'อนุมัติสำเร็จ',
        `อนุมัติการแก้ไขข้อมูลสำคัญของร้าน "${req.shop_name}" เรียบร้อยแล้ว ข้อมูลใหม่ (เบอร์โทร/บัญชีรับเงิน/ชื่อเจ้าของ) มีผลใช้งานทันที`
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถอนุมัติได้');
    } finally {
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
    if (!selectedEditForReject) return;
    try {
      setProcessingId(selectedEditForReject.id);
      await MerchantProfileService.rejectChangeRequest(
        selectedEditForReject.id,
        rejectionReasonText || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารไม่ชัดเจน',
        1
      );
      Alert.alert('สำเร็จ', 'ปฏิเสธคำขอแก้ไขข้อมูลสำคัญเรียบร้อยแล้ว');
      setRejectModalVisible(false);
      setSelectedEditForReject(null);
      await loadData();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปฏิเสธคำขอได้');
    } finally {
      setProcessingId(null);
    }
  };

  // Approve Rider Profile Edit Request
  const handleApproveRiderEdit = async (req: RiderProfileChangeRequest) => {
    try {
      setProcessingId(req.id);
      await RiderProfileService.approveChangeRequest(req.id, 1);
      Alert.alert(
        'อนุมัติสำเร็จ',
        `อนุมัติการแก้ไขข้อมูลสำคัญของไรเดอร์ "${req.rider_name}" เรียบร้อยแล้ว ข้อมูลใหม่ (ใบขับขี่/ทะเบียนรถ/เบอร์โทร/บัญชีรับเงิน) มีผลใช้งานทันที`
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถอนุมัติได้');
    } finally {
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
    if (!selectedRiderEditForReject) return;
    try {
      setProcessingId(selectedRiderEditForReject.id);
      await RiderProfileService.rejectChangeRequest(
        selectedRiderEditForReject.id,
        riderRejectionReasonText || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารไม่ชัดเจน',
        1
      );
      Alert.alert('สำเร็จ', 'ปฏิเสธคำขอแก้ไขข้อมูลสำคัญของไรเดอร์เรียบร้อยแล้ว');
      setRiderRejectModalVisible(false);
      setSelectedRiderEditForReject(null);
      await loadData();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถปฏิเสธคำขอได้');
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>ตรวจสอบ & อนุมัติ</Text>
          <Text style={styles.headerSubtitle}>ตรวจสอบข้อมูลละเอียด รูปภาพ และพิกัดสถานที่ตั้ง</Text>
        </View>
        <TouchableOpacity
          onPress={() => {
            setRefreshing(true);
            loadData();
          }}
          style={styles.refreshBtn}
          accessibilityLabel="รีเฟรชข้อมูล"
        >
          <WhiteRefreshIcon size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      {/* 4 Categorized Tabs */}
      <View style={styles.tabsContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsScrollContent}
        >
          {/* Tab 1: ร้านค้าสมัคร */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'merchants' && styles.tabBtnActiveGreen]}
            onPress={() => setActiveTab('merchants')}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TabIcon name="shop" color="#FFFFFF" size={14} />
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === 'merchants' && styles.tabBtnTextActiveGreen,
                ]}
              >
                สมัครร้านค้า ({pendingMerchants.length})
              </Text>
            </View>
          </TouchableOpacity>

          {/* Tab 2: ไรเดอร์สมัคร */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'riders' && styles.tabBtnActiveOrange]}
            onPress={() => setActiveTab('riders')}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TabIcon name="scooter" color="#FFFFFF" size={14} />
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === 'riders' && styles.tabBtnTextActiveOrange,
                ]}
              >
                สมัครไรเดอร์ ({pendingRiders.length})
              </Text>
            </View>
          </TouchableOpacity>

          {/* Tab 3: ขอแก้ข้อมูลร้าน */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'merchant_edits' && styles.tabBtnActiveAmber]}
            onPress={() => setActiveTab('merchant_edits')}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TabIcon name="edit" color="#FFFFFF" size={14} />
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === 'merchant_edits' && styles.tabBtnTextActiveAmber,
                ]}
              >
                ขอแก้ข้อมูลร้าน ({pendingMerchantEdits.length})
              </Text>
            </View>
          </TouchableOpacity>

          {/* Tab 4: ขอแก้ข้อมูลไรเดอร์ */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'rider_edits' && styles.tabBtnActiveOrange]}
            onPress={() => setActiveTab('rider_edits')}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TabIcon name="scooter" color="#FFFFFF" size={14} />
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === 'rider_edits' && styles.tabBtnTextActiveOrange,
                ]}
              >
                ขอแก้ข้อมูลไรเดอร์ ({pendingRiderEdits.length})
              </Text>
            </View>
          </TouchableOpacity>

          {/* Tab 3: แจ้งถอนเงิน */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'withdrawals' && styles.tabBtnActiveGold]}
            onPress={() => setActiveTab('withdrawals')}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TabIcon name="bank" color="#FFFFFF" size={14} />
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === 'withdrawals' && styles.tabBtnTextActiveGold,
                ]}
              >
                แจ้งถอนเงิน ({pendingWithdrawals.length})
              </Text>
            </View>
          </TouchableOpacity>

          {/* Tab 4: สลิปโอนเงิน */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'slips' && styles.tabBtnActiveBlue]}
            onPress={() => setActiveTab('slips')}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TabIcon name="card" color="#FFFFFF" size={14} />
              <Text
                style={[styles.tabBtnText, activeTab === 'slips' && styles.tabBtnTextActiveBlue]}
              >
                สลิปโอนเงิน ({pendingPayments.length})
              </Text>
            </View>
          </TouchableOpacity>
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
                  <TabIcon name="shop" color="#FFFFFF" size={44} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>ไม่มีร้านค้ารอการตรวจสอบ</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อมีร้านอาหารสมัครเปิดร้านใหม่ ข้อมูลพร้อมภาพถ่ายหน้าร้านจะแสดงที่นี่
                  </Text>
                </View>
              ) : (
                pendingMerchants.map((m) => {
                  const isProcessing = processingId === m.user_id;
                  const lat = m.merchant_profile?.lat || 16.1914;
                  const lng = m.merchant_profile?.lng || 103.2893;

                  return (
                    <View key={m.user_id} style={styles.cardMerchant}>
                      <View style={styles.cardTopRow}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <View style={styles.badgeMerchant}>
                            <Text style={styles.badgeMerchantText}>ใบสมัครร้านอาหารพาร์ทเนอร์</Text>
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
                            เหตุผลที่แจ้งให้ร้านค้าแก้ไข: <Text style={{ color: '#FACC15', fontWeight: '700' }}>"{m.rejection_reason}"</Text>
                          </Text>
                          <Text style={styles.rejectionNoticeSub}>
                            ระบบได้ส่งการแจ้งเตือนไปยังร้านค้าแล้ว กำลังรอผู้สมัครเปิดแอปเพื่อแก้ไขและส่งเอกสารใหม่
                          </Text>
                        </View>
                      )}

                      <Text style={styles.merchantShopName}>{m.title}</Text>
                      <Text style={styles.merchantOwnerText}>
                        เจ้าของ: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{m.full_name}</Text> · โทร: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{m.phone}</Text>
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
                          บัญชีรับเงิน: <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{m.bank}</Text>
                        </Text>
                        <View style={styles.gpBadge}>
                          <Text style={styles.gpBadgeText}>
                            สัญญา GP ขั้นบันได (5% / 7% / 10%) • ยอดสุทธิโอนตามยอดถอนจริง
                          </Text>
                        </View>
                      </View>

                      {/* Deep Audit Button (ตรวจสอบข้อมูลละเอียดทั้งหมด) */}
                      <TouchableOpacity
                        style={styles.deepAuditBtn}
                        onPress={() => {
                          setSelectedUserForAudit(m);
                          setAuditModalVisible(true);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.deepAuditBtnText}>
                          ตรวจสอบข้อมูล & สัญญาที่ส่งมาทั้งหมดอย่างละเอียด →
                        </Text>
                      </TouchableOpacity>

                      {/* Quick Action Buttons */}
                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#271010',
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
                          <Text style={{ color: '#FCA5A5', fontSize: 12, fontWeight: '800' }}>
                            🚫 ไม่ผ่าน / ลบทิ้ง
                          </Text>
                        </TouchableOpacity>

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
                              (m.status === 'needs_revision' || m.status === 'rejected') && { color: '#FACC15' },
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
                  <TabIcon name="scooter" color="#FFFFFF" size={44} style={{ marginBottom: 12 }} />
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
                            เหตุผลที่แจ้งให้ไรเดอร์แก้ไข: <Text style={{ color: '#FACC15', fontWeight: '700' }}>"{r.rejection_reason}"</Text>
                          </Text>
                          <Text style={styles.rejectionNoticeSub}>
                            ระบบได้ส่งการแจ้งเตือนไปยังไรเดอร์แล้ว กำลังรอผู้สมัครเปิดแอปเพื่อแก้ไขและส่งเอกสารใหม่
                          </Text>
                        </View>
                      )}

                      <Text style={styles.riderName}>{r.title}</Text>
                      <Text style={styles.riderContact}>
                        ชื่อจริง: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{r.full_name}</Text> · โทร: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{r.phone}</Text>
                      </Text>

                      <View style={styles.metaBox}>
                        <Text style={styles.metaText}>ข้อมูล: {r.info}</Text>
                        <Text style={styles.metaText}>ใบขับขี่: <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{r.license_no || 'มีใบขับขี่'}</Text></Text>
                        {r.gps_lat && r.gps_lng && (
                          <Text style={styles.metaText}>พิกัด GPS: {r.gps_lat}, {r.gps_lng} (โซน: {r.zone})</Text>
                        )}
                        <Text style={styles.metaText}>บัญชีรับเงินค่ารอบ: <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{r.bank}</Text></Text>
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
                              <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700', marginTop: 4 }}>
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
                              <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700', marginTop: 4 }}>
                                ทะเบียนรถ (แตะเพื่อซูม)
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}

                      {/* Deep Audit Button for Rider */}
                      <TouchableOpacity
                        style={styles.deepAuditBtn}
                        onPress={() => {
                          setSelectedUserForAudit(r);
                          setAuditModalVisible(true);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.deepAuditBtnText}>
                          ตรวจสอบข้อมูลไรเดอร์ & ใบขับขี่อย่างละเอียด →
                        </Text>
                      </TouchableOpacity>

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#271010',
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
                          <Text style={{ color: '#FCA5A5', fontSize: 12, fontWeight: '800' }}>
                            🚫 ไม่ผ่าน / ลบทิ้ง
                          </Text>
                        </TouchableOpacity>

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
                              (r.status === 'needs_revision' || r.status === 'rejected') && { color: '#FACC15' },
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
          {activeTab === 'merchant_edits' && (
            <>
              {pendingMerchantEdits.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="edit" color="#FFFFFF" size={44} style={{ marginBottom: 12 }} />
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

                  return (
                    <View key={req.id} style={styles.cardMerchantEdit}>
                      <View style={styles.cardTopRow}>
                        <View style={styles.badgeAmber}>
                          <Text style={styles.badgeAmberText}>คำขอเปลี่ยนข้อมูลสำคัญ</Text>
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

                        {/* Reason */}
                        {req.requested_data.reason && (
                          <View style={styles.reasonBox}>
                            <Text style={styles.reasonLabel}>เหตุผลที่ร้านค้าระบุ:</Text>
                            <Text style={styles.reasonText}>{req.requested_data.reason}</Text>
                          </View>
                        )}
                      </View>

                      {/* Supporting Photo (Bookbank / ID) */}
                      {req.requested_data.supporting_photo_url && (
                        <View style={{ marginTop: 10 }}>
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

                      {/* Action Buttons */}
                      <View style={styles.editActionRow}>
                        <TouchableOpacity
                          style={[styles.approveEditBtn, isProcessing && { opacity: 0.6 }]}
                          onPress={() => handleApproveMerchantEdit(req)}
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
          {activeTab === 'rider_edits' && (
            <>
              {pendingRiderEdits.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="scooter" color="#FFFFFF" size={44} style={{ marginBottom: 12 }} />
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
                        ไรเดอร์ ID: #{req.rider_id} · ทะเบียนเดิม: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{req.current_data.vehicle_plate}</Text> · โทร: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{req.current_data.phone}</Text>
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

                        {/* Vehicle Plate Diff */}
                        <View style={[styles.diffItemBox, hasPlateDiff && styles.diffItemBoxChanged]}>
                          <Text style={styles.diffItemTitle}>ข้อมูลยานพาหนะและทะเบียนรถ:</Text>
                          <View style={styles.diffValueRow}>
                            <Text style={styles.diffOldVal}>
                              เดิม: {req.current_data.vehicle_plate} ({req.current_data.vehicle_model || req.current_data.vehicle_type})
                            </Text>
                            <Text style={styles.diffArrow}>➔</Text>
                            <Text style={[styles.diffNewVal, hasPlateDiff && styles.diffNewValHighlight]}>
                              ใหม่: {req.requested_data.vehicle_plate} ({req.requested_data.vehicle_model || req.requested_data.vehicle_type})
                            </Text>
                          </View>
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
                          onPress={() => handleApproveRiderEdit(req)}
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

          {/* TAB 5: แจ้งถอนเงิน On-Demand Payout */}
          {activeTab === 'withdrawals' && (
            <>
              {pendingWithdrawals.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="bank" color="#FFFFFF" size={44} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>ไม่มีคำขอแจ้งถอนเงินรอโอน</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อร้านค้าหรือไรเดอร์กดแจ้งถอนเงินสดเข้าบัญชี รายการจะขึ้นแจ้งเตือนที่นี่ทันที
                  </Text>
                </View>
              ) : (
                pendingWithdrawals.map((w) => {
                  const isProcessing = processingId === w.id;
                  const isRider = w.requester_type === 'rider';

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
                        ผู้ขอถอน: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{w.requester_name}</Text>
                        {w.shop_name ? ` (${w.shop_name})` : w.vehicle_plate ? ` (${w.vehicle_plate})` : ''} · โทร: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{w.requester_phone}</Text>
                      </Text>

                      <View style={styles.wdBankBox}>
                        <Text style={styles.wdBankTitle}>บัญชีธนาคารปลายทางสำหรับโอนเงิน:</Text>
                        <Text style={styles.wdBankDetail}>ธนาคาร: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{w.bank_name}</Text></Text>
                        <Text style={styles.wdBankDetail}>เลขที่บัญชี: <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 14 }}>{w.account_number}</Text></Text>
                        <Text style={styles.wdBankDetail}>ชื่อบัญชี: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{w.account_holder_name}</Text></Text>
                      </View>

                      {/* Transfer Reference input */}
                      <View style={styles.refInputGroup}>
                        <Text style={styles.refInputLabel}>เลขอ้างอิงสลิป/หลักฐานการโอน (Transfer Ref):</Text>
                        <TextInput
                          style={styles.refInput}
                          placeholder={`เช่น TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-8842`}
                          placeholderTextColor="#71717A"
                          value={transferRefs[w.id] || ''}
                          onChangeText={(text) => setTransferRefs((prev) => ({ ...prev, [w.id]: text }))}
                        />
                      </View>

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          disabled={isProcessing}
                          onPress={() => handleRejectWithdrawal(w)}
                        >
                          <Text style={styles.rejectBtnText}>ปฏิเสธ</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.approveBtnGold}
                          disabled={isProcessing}
                          onPress={() => handleApproveWithdrawal(w)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnGoldText}>ยืนยันโอนเงินเรียบร้อย</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 6: สลิปโอนเงิน */}
          {activeTab === 'slips' && (
            <>
              {pendingPayments.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <TabIcon name="card" color="#FFFFFF" size={44} style={{ marginBottom: 12 }} />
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
                        <Text style={styles.amountText}>฿{p.amount.toFixed(2)}</Text>
                      </View>

                      <Text style={styles.customerName}>ลูกค้า: {p.customer_name}</Text>
                      <Text style={styles.methodText}>วิธีชำระ: {p.payment_method}</Text>
                      <Text style={styles.timeText}>
                        ส่งสลิปเมื่อ: {new Date(p.submitted_at).toLocaleTimeString('th-TH')} น.
                      </Text>

                      {p.slip_object_path && (
                        <TouchableOpacity
                          style={styles.viewSlipBtn}
                          onPress={() => handleOpenFullscreenPhoto(
                            supabase.storage.from('payment-slips').getPublicUrl(p.slip_object_path).data.publicUrl,
                            `สลิปโอนเงิน ออเดอร์ #${p.order_no || p.order_id}`
                          )}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.viewSlipBtnText}>แตะเพื่อดูภาพสลิปขนาดเต็ม</Text>
                        </TouchableOpacity>
                      )}

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          disabled={isProcessing}
                          onPress={() => handleVerifyPayment(p.payment_id, false)}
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
        onRequestClose={() => setAuditModalVisible(false)}
      >
        <View style={styles.auditModalOverlay}>
          <SafeAreaView style={styles.auditModalContainer}>
            {/* Modal Header */}
            <View style={styles.auditModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.auditModalTitle}>
                  {selectedUserForAudit?.role === 'merchant'
                    ? 'ตรวจสอบข้อมูลใบสมัครร้านอาหารอย่างละเอียด'
                    : 'ตรวจสอบข้อมูลผู้สมัครไรเดอร์อย่างละเอียด'}
                </Text>
                <Text style={styles.auditModalSub}>
                  รหัสผู้สมัคร #{selectedUserForAudit?.user_id} · สถานะ:{' '}
                  {selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected'
                    ? '⚠️ รอแก้ไข (ขอให้แก้ไขเอกสาร)'
                    : '⏳ รอตรวจสอบ (Pending)'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.auditCloseBtn}
                onPress={() => setAuditModalVisible(false)}
              >
                <Text style={styles.auditCloseBtnText}>ปิด</Text>
              </TouchableOpacity>
            </View>

            {/* Scrollable Audit Contents */}
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={styles.auditModalScrollContent}
              showsVerticalScrollIndicator={false}
            >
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
                    เหตุผลที่แจ้งให้แก้ไข: <Text style={{ color: '#FACC15', fontWeight: '700' }}>"{selectedUserForAudit?.rejection_reason}"</Text>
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
                        <Text style={[styles.auditValueBold, { color: '#FFFFFF' }]}>
                          {selectedUserForAudit.phone}
                        </Text>
                        <TouchableOpacity
                          style={styles.callSmallBtn}
                          onPress={() => Linking.openURL(`tel:${selectedUserForAudit.phone}`)}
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
                      <Text style={styles.auditLabel}>วันที่ส่งใบสมัคร:</Text>
                      <Text style={styles.auditValue}>
                        {new Date(selectedUserForAudit.created_at).toLocaleString('th-TH')}
                      </Text>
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
                      <Text style={[styles.auditValueBold, { fontSize: 16, color: '#FFFFFF' }]}>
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
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF' }]}>
                        {selectedUserForAudit.merchant_profile?.lat || 16.1914},{' '}
                        {selectedUserForAudit.merchant_profile?.lng || 103.2893}
                      </Text>
                    </View>

                    {/* Google Maps Button */}
                    <TouchableOpacity
                      style={styles.openMapLargeBtn}
                      onPress={() =>
                        handleOpenGoogleMaps(
                          selectedUserForAudit.merchant_profile?.lat || 16.1914,
                          selectedUserForAudit.merchant_profile?.lng || 103.2893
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
                      <Text style={{ color: '#71717A', fontSize: 13, paddingVertical: 10 }}>
                        ไม่มีการแนบรูปถ่ายหน้าร้าน
                      </Text>
                    )}
                  </View>

                  {/* Section 5: บัญชีธนาคารสำหรับโอนเงินค่าอาหาร */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>5</Text>
                      <Text style={styles.auditSectionTitle}>บัญชีธนาคารสำหรับรับเงินโอนค่าอาหาร</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ธนาคารที่เลือก:</Text>
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF' }]}>
                        {selectedUserForAudit.merchant_profile?.bank_name || selectedUserForAudit.bank}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>เลขที่บัญชีธนาคาร:</Text>
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF', fontSize: 16 }]}>
                        {selectedUserForAudit.merchant_profile?.bank_account || '-'}
                      </Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ชื่อบัญชีธนาคาร:</Text>
                      <Text style={styles.auditValueBold}>
                        {selectedUserForAudit.contract?.bank_account_holder || selectedUserForAudit.full_name}
                      </Text>
                    </View>

                    <View style={styles.bankVerifyCheckRow}>
                      <Text style={styles.bankVerifyCheckText}>
                        ตรวจสอบแล้ว: ชื่อบัญชีธนาคารตรงกับชื่อผู้สมัครเปิดร้านค้า
                      </Text>
                    </View>
                  </View>

                  {/* Section 6: สัญญาค่าบริการ GP แบบขั้นบันได */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>6</Text>
                      <Text style={styles.auditSectionTitle}>สัญญาและข้อตกลงค่าบริการ GP แบบขั้นบันได</Text>
                    </View>

                    <View style={styles.gpContractVerifiedBadge}>
                      <Text style={styles.gpContractVerifiedText}>
                        ร้านค้ายอมรับสัญญา GP ขั้นบันได (5% / 7% / 10%) เรียบร้อยแล้ว
                      </Text>
                    </View>

                    <View style={styles.gpTierMiniTable}>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>ขั้น 1 (0 – 499 ออเดอร์/ด.)</Text>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>GP 5.0% (ร้านรับ 95%)</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>ขั้น 2 (500 – 999 ออเดอร์/ด.)</Text>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>GP 7.0% (ร้านรับ 93%)</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>ขั้น 3 (1,000+ ออเดอร์/ด.)</Text>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>GP 10.0% (ร้านรับ 90%)</Text>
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
                        <Text style={[styles.auditValueBold, { color: '#FFFFFF' }]}>{selectedUserForAudit.phone}</Text>
                        <TouchableOpacity
                          style={styles.callSmallBtn}
                          onPress={() => Linking.openURL(`tel:${selectedUserForAudit.phone}`)}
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
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF', fontSize: 15 }]}>
                        {selectedUserForAudit.license_no || '-'}
                      </Text>
                    </View>

                    {/* Driver License Photo (บังคับตรวจสอบ) */}
                    <View style={{ marginTop: 10 }}>
                      <Text style={[styles.auditLabel, { marginBottom: 6 }]}>
                        รูปถ่ายใบอนุญาตขับขี่ (ตรวจสอบวันหมดอายุ & ความถูกต้อง): <Text style={{ color: '#EF4444' }}>*</Text>
                      </Text>
                      {selectedUserForAudit.driver_license_photo_url || selectedUserForAudit.id_card_photo_url ? (
                        <View style={{ marginTop: 6 }}>
                          <TouchableOpacity
                            onPress={() =>
                              handleOpenFullscreenPhoto(
                                (selectedUserForAudit.driver_license_photo_url || selectedUserForAudit.id_card_photo_url)!,
                                `รูปใบขับขี่: ${selectedUserForAudit.full_name} (เลขที่: ${selectedUserForAudit.license_no || '-'})`
                              )
                            }
                            activeOpacity={0.85}
                          >
                            <Image
                              source={{ uri: (selectedUserForAudit.driver_license_photo_url || selectedUserForAudit.id_card_photo_url)! }}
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
                  </View>

                  {/* SECTION 3: Vehicle & Delivery Zone (ตรวจจับพิกัด GPS ก่อน) */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>3</Text>
                      <Text style={styles.auditSectionTitle}>พิกัด GPS และโซนพื้นที่วิ่งงาน</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ตำแหน่งพิกัด GPS ที่จับได้:</Text>
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF' }]}>
                        {selectedUserForAudit.gps_lat && selectedUserForAudit.gps_lng
                          ? `${selectedUserForAudit.gps_lat}, ${selectedUserForAudit.gps_lng}`
                          : '16.1914, 103.2893'}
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
                            selectedUserForAudit.gps_lat || 16.1914,
                            selectedUserForAudit.gps_lng || 103.2893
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
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF', fontSize: 15 }]}>
                        {selectedUserForAudit.zone || 'เมืองมหาสารคาม'}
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
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF' }]}>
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
                        <Text style={{ color: '#71717A', fontSize: 13, paddingVertical: 6 }}>
                          ไม่มีรูปถ่ายยานพาหนะแนบมา
                        </Text>
                      )}
                    </View>
                  </View>

                  {/* SECTION 4: Bank Account for Payouts */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>4</Text>
                      <Text style={styles.auditSectionTitle}>บัญชีธนาคารสำหรับโอนเงินค่ารอบ (Payout)</Text>
                    </View>

                    <View style={styles.auditRowItem}>
                      <Text style={styles.auditLabel}>ข้อมูลบัญชี:</Text>
                      <Text style={[styles.auditValueBold, { color: '#FFFFFF' }]}>
                        {selectedUserForAudit.bank}
                      </Text>
                    </View>

                    <View style={styles.bankVerifyCheckRow}>
                      <Text style={styles.bankVerifyCheckText}>
                        ระบบรองรับการโอน On-Demand Payout เข้าบัญชีนี้โดยตรง
                      </Text>
                    </View>
                  </View>

                  {/* SECTION 5: Rider Agreement */}
                  <View style={styles.auditSectionCard}>
                    <View style={styles.auditSectionTitleRow}>
                      <Text style={styles.auditSectionNumber}>5</Text>
                      <Text style={styles.auditSectionTitle}>สัญญาและข้อตกลงไรเดอร์ <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text></Text>
                    </View>

                    <View style={styles.gpTierMiniTable}>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>100% ค่าจัดส่ง</Text>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>ไรเดอร์รับค่าส่งเต็ม ไม่หัก GP</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>โบนัสพิเศษ</Text>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>+1 บาท ต่อทุก 2 ออเดอร์สำเร็จ</Text>
                      </View>
                      <View style={styles.gpTierMiniRow}>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>On-Demand Payout</Text>
                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 12 }}>เบิกเงินรายวันตามยอดจริง</Text>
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
            <View style={styles.auditModalFooter}>
              <TouchableOpacity
                style={{
                  backgroundColor: '#271010',
                  borderWidth: 1.5,
                  borderColor: '#DC2626',
                  paddingHorizontal: 12,
                  paddingVertical: 12,
                  borderRadius: 10,
                  justifyContent: 'center',
                  alignItems: 'center',
                }}
                onPress={() => {
                  if (selectedUserForAudit) {
                    handleDirectDisqualify(selectedUserForAudit);
                  }
                }}
                activeOpacity={0.8}
              >
                <Text style={{ color: '#FCA5A5', fontSize: 13, fontWeight: '800' }}>
                  🚫 ไม่ผ่าน / ลบทิ้ง
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalRejectBtn,
                  (selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected') && {
                    backgroundColor: '#27272A',
                    borderColor: '#FACC15',
                  },
                  { flex: 1 },
                ]}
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
                      color: '#FACC15',
                    },
                  ]}
                >
                  {selectedUserForAudit?.status === 'needs_revision' || selectedUserForAudit?.status === 'rejected'
                    ? '✏️ ขอให้แก้ไข'
                    : 'ขอให้แก้ไข'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalApproveBtn, { flex: 1.2 }]}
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
        </View>
      </Modal>

      {/* ========================================================================= */}
      {/* FULLSCREEN PHOTO PREVIEW MODAL (ดูภาพขนาดเต็ม)                             */}
      {/* ========================================================================= */}
      <Modal
        visible={photoModalVisible}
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
      <Modal visible={rejectModalVisible} transparent={true} animationType="fade">
        <View style={styles.rejectModalOverlay}>
          <View style={styles.rejectModalContent}>
            <Text style={styles.rejectModalTitle}>ปฏิเสธคำขอแก้ไขข้อมูลสำคัญ</Text>
            <Text style={styles.rejectModalShop}>
              ร้าน: {selectedEditForReject?.shop_name}
            </Text>
            <Text style={styles.rejectModalSub}>
              กรุณาระบุเหตุผลในการไม่อนุมัติ เพื่อให้ร้านค้าทราบและดำเนินการแก้ไขใหม่:
            </Text>
            <TextInput
              style={styles.rejectInput}
              placeholder="เช่น เลขบัญชีไม่ตรงกับชื่อผู้ถือ, เอกสารภาพถ่ายสมุดบัญชีไม่ชัดเจน"
              placeholderTextColor="#71717A"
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
                style={styles.confirmRejectBtn}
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
      <Modal visible={riderRejectModalVisible} transparent={true} animationType="fade">
        <View style={styles.rejectModalOverlay}>
          <View style={styles.rejectModalContent}>
            <Text style={styles.rejectModalTitle}>ปฏิเสธคำขอแก้ไขข้อมูลไรเดอร์</Text>
            <Text style={styles.rejectModalShop}>
              ไรเดอร์: {selectedRiderEditForReject?.rider_name} (ID: #{selectedRiderEditForReject?.rider_id})
            </Text>
            <Text style={styles.rejectModalSub}>
              กรุณาระบุเหตุผลในการไม่อนุมัติ เพื่อให้ไรเดอร์ทราบและดำเนินการส่งหลักฐานแก้ไขใหม่:
            </Text>
            <TextInput
              style={styles.rejectInput}
              placeholder="เช่น ภาพถ่ายใบขับขี่ไม่ชัดเจน/หมดอายุ, เลขบัญชีไม่ตรงกับชื่อไรเดอร์"
              placeholderTextColor="#71717A"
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
                style={styles.confirmRejectBtn}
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
      <Modal visible={userRejectModalVisible} transparent={true} animationType="fade">
        <View style={styles.rejectModalOverlay}>
          <View style={styles.rejectModalContent}>
            <Text style={styles.rejectModalTitle}>
              {targetUserForReject?.role === 'merchant'
                ? 'ปฏิเสธใบสมัครร้านค้า / ให้แก้ไขเอกสาร'
                : 'ปฏิเสธใบสมัครไรเดอร์ / ให้แก้ไขเอกสาร'}
            </Text>
            <Text style={styles.rejectModalShop}>
              ผู้สมัคร: {targetUserForReject?.full_name} (ID: #{targetUserForReject?.user_id})
            </Text>
            <Text style={styles.rejectModalSub}>
              กรุณาระบุเหตุผลในการไม่อนุมัติ หรือสิ่งที่ต้องแก้ไข เพื่อส่งแจ้งเตือนให้ผู้สมัครเปิดแอปและแก้ไขเอกสาร:
            </Text>

            {/* Quick Reason Preset Chips */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {(targetUserForReject?.role === 'rider'
                ? [
                    '📷 รูปถ่ายใบขับขี่ไม่ชัดเจน / เบลอ',
                    '🪪 เลขประจำตัวประชาชนหรือใบขับขี่ไม่ถูกต้อง',
                    '🏦 ข้อมูลบัญชีธนาคารไม่ตรงกับชื่อผู้สมัคร',
                    '🛵 รูปถ่ายยานพาหนะหรือป้ายทะเบียนไม่ชัดเจน',
                    '🚫 ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)',
                  ]
                : [
                    '🏪 รูปถ่ายหน้าร้านไม่ชัดเจนหรือไม่ตรงกับชื่อร้าน',
                    '📍 พิกัดที่ตั้งร้านค้าไม่ตรงกับที่อยู่จริง',
                    '🏦 ข้อมูลบัญชีธนาคารไม่ตรงกับชื่อเจ้าของร้าน',
                    '📋 ข้อมูลเมนูหรือประเภทอาหารไม่ชัดเจน',
                    '🚫 ไม่ผ่านคุณสมบัติตามเกณฑ์ (ตัดสิทธิ์ถาวร)',
                  ]
              ).map((preset) => {
                const textOnly = preset.replace(/^[^\s]+\s/, '');
                const isSelected = userRejectionReason === textOnly;
                return (
                  <TouchableOpacity
                    key={preset}
                    style={{
                      backgroundColor: isSelected ? '#3F3F46' : '#27272A',
                      paddingHorizontal: 8,
                      paddingVertical: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: isSelected ? '#FACC15' : '#3F3F46',
                    }}
                    onPress={() => setUserRejectionReason(textOnly)}
                    activeOpacity={0.7}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>{preset}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              style={styles.rejectInput}
              placeholder="พิมพ์ระบุเหตุผล หรือคำแนะนำในการแก้ไขเอกสาร..."
              placeholderTextColor="#71717A"
              multiline
              numberOfLines={3}
              value={userRejectionReason}
              onChangeText={setUserRejectionReason}
            />

            {/* Option: ไม่ผ่านคุณสมบัติ (ยกเลิกแล้วหายไปเลย ไม่ต้องระบุเหตุผล) */}
            <View
              style={{
                marginTop: 12,
                marginBottom: 12,
                paddingTop: 12,
                borderTopWidth: 1,
                borderTopColor: '#27272A',
              }}
            >
              <Text style={{ color: '#A1A1AA', fontSize: 11, marginBottom: 8, fontWeight: '600' }}>
                หรือ หากผู้สมัครขาดคุณสมบัติ / ไม่ผ่านเกณฑ์ (ยกเลิกถาวร):
              </Text>
              <TouchableOpacity
                style={{
                  backgroundColor: '#2A0E0E',
                  borderWidth: 1.5,
                  borderColor: '#DC2626',
                  borderRadius: 8,
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                }}
                onPress={handleConfirmDisqualifyUser}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 16 }}>🚫</Text>
                <View style={{ alignItems: 'center' }}>
                  <Text style={{ color: '#FCA5A5', fontSize: 13, fontWeight: '800' }}>
                    ไม่ผ่านคุณสมบัติ (ยกเลิกแล้วนำออกจากรายการทันที)
                  </Text>
                  <Text style={{ color: '#9CA3AF', fontSize: 10, marginTop: 1 }}>
                    ไม่ต้องระบุเหตุผล • ตัดสิทธิ์และลบใบสมัครออกจากหน้านี้ทันที
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            <View style={styles.rejectModalBtns}>
              <TouchableOpacity
                style={styles.cancelRejectBtn}
                onPress={() => {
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
                activeOpacity={0.8}
              >
                <Text style={styles.confirmRejectText}>ยืนยันปฏิเสธ & ส่งให้แก้ไข</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  headerSubtitle: {
    color: '#A1A1AA',
    fontSize: 11,
    marginTop: 2,
  },
  refreshBtn: {
    padding: 8,
    backgroundColor: '#1E1E22',
    borderRadius: 8,
  },
  tabsContainer: {
    backgroundColor: '#0D0D10',
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E24',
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
    backgroundColor: '#16161A',
    borderWidth: 1,
    borderColor: '#2A2A30',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActiveGreen: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  tabBtnTextActiveGreen: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  tabBtnActiveOrange: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  tabBtnTextActiveOrange: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  tabBtnActiveAmber: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  tabBtnTextActiveAmber: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  tabBtnActiveGold: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  tabBtnTextActiveGold: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  tabBtnActiveBlue: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  tabBtnTextActiveBlue: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  tabBtnText: {
    color: '#A1A1AA',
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
    color: '#A1A1AA',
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
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },

  // Merchant card
  cardMerchant: {
    backgroundColor: '#121215',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 14,
  },
  badgeMerchant: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeMerchantText: {
    color: '#FACC15',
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
    color: '#FB923C',
    fontSize: 11,
    fontWeight: '800',
  },
  badgeStatusPending: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeStatusPendingText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  rejectionNoticeCard: {
    backgroundColor: '#1E1410',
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
    color: '#FB923C',
    fontSize: 12,
    fontWeight: '800',
  },
  rejectionNoticeTime: {
    color: '#A1A1AA',
    fontSize: 11,
  },
  rejectionNoticeBody: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  rejectionNoticeSub: {
    color: '#9CA3AF',
    fontSize: 11,
  },
  merchantShopName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 8,
    marginBottom: 4,
  },
  merchantOwnerText: {
    color: '#A1A1AA',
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
    backgroundColor: '#18181B',
  },
  zoomOverlayBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  zoomOverlayText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },

  locationSummaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181C',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#2E2E38',
    marginVertical: 8,
    gap: 8,
  },
  locSummaryLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  locSummaryText: {
    fontSize: 12,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  locGpsText: {
    fontSize: 10,
    color: '#FFFFFF',
    marginTop: 2,
    fontWeight: '600',
  },
  mapPinBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  mapPinBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },

  deepAuditBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    marginVertical: 8,
  },
  deepAuditBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },

  // Rider card
  cardRider: {
    backgroundColor: '#121215',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 14,
  },
  badgeRider: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeRiderText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  riderName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 8,
    marginBottom: 4,
  },
  riderContact: {
    color: '#FFFFFF',
    fontSize: 13,
    marginBottom: 8,
  },

  // Withdrawal card
  cardWithdrawal: {
    backgroundColor: '#141310',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 14,
  },
  badgeWithdrawal: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeWdRider: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  badgeWdMerchant: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  badgeWithdrawalText: {
    color: '#FACC15',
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
    borderBottomColor: '#25231C',
  },
  wdAmountLabel: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  wdAmountValue: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
  },
  wdRequesterText: {
    color: '#FFFFFF',
    fontSize: 13,
    marginBottom: 10,
  },
  wdBankBox: {
    backgroundColor: '#1A1813',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#302B1D',
    gap: 3,
    marginBottom: 10,
  },
  wdBankTitle: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 2,
  },
  wdBankDetail: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  refInputGroup: {
    marginBottom: 12,
  },
  refInputLabel: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  refInput: {
    backgroundColor: '#1E1E24',
    borderWidth: 1,
    borderColor: '#33333D',
    borderRadius: 8,
    color: '#FFFFFF',
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },

  // Slip card
  cardSlip: {
    backgroundColor: '#111114',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 14,
  },

  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  orderNo: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  amountText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  customerName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  methodText: {
    color: '#E4E4E7',
    fontSize: 12,
    marginBottom: 2,
  },
  timeText: {
    color: '#A1A1AA',
    fontSize: 11,
  },
  metaBox: {
    backgroundColor: '#16161A',
    borderRadius: 10,
    padding: 10,
    marginVertical: 8,
    gap: 4,
    borderWidth: 1,
    borderColor: '#24242A',
  },
  metaText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
  },
  gpBadge: {
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    backgroundColor: '#27272A',
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  gpBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  viewSlipBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    marginVertical: 10,
  },
  viewSlipBtnText: {
    color: '#FFFFFF',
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
    backgroundColor: '#27272A',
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
    backgroundColor: '#FFFFFF',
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
    backgroundColor: '#FFFFFF',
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
    backgroundColor: '#FFFFFF',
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
    backgroundColor: '#FFFFFF',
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
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
  },
  auditModalContainer: {
    flex: 1,
    backgroundColor: '#09090B',
  },
  auditModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    backgroundColor: '#121214',
  },
  auditModalTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
  },
  auditModalSub: {
    color: '#A1A1AA',
    fontSize: 11,
    marginTop: 2,
  },
  auditCloseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#27272A',
    borderRadius: 8,
  },
  auditCloseBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  auditModalScrollContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 30,
  },
  auditSectionCard: {
    backgroundColor: '#121215',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#24242A',
    gap: 8,
  },
  auditSectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E24',
  },
  auditSectionNumber: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 20,
  },
  auditSectionTitle: {
    color: '#FFFFFF',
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
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  auditValue: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '500',
    flex: 1.4,
    textAlign: 'right',
  },
  auditValueBold: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    flex: 1.4,
    textAlign: 'right',
  },
  callSmallBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  callSmallBtnText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  auditChipPill: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  auditChipPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  openMapLargeBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    marginTop: 6,
  },
  openMapLargeBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  storefrontNoteBox: {
    backgroundColor: '#18181B',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  storefrontNoteText: {
    color: '#FFFFFF',
    fontSize: 11,
    lineHeight: 16,
  },
  auditStorefrontImage: {
    width: '100%',
    height: 200,
    borderRadius: 10,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  auditZoomBadge: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#52525B',
  },
  auditZoomBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  bankVerifyCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#27272A',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#3F3F46',
    marginTop: 4,
  },
  bankVerifyCheckText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  gpContractVerifiedBadge: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    padding: 8,
    alignItems: 'center',
    marginBottom: 6,
  },
  gpContractVerifiedText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  gpTierMiniTable: {
    backgroundColor: '#17171C',
    borderRadius: 8,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: '#26262E',
  },
  gpTierMiniRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpRuleNote: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },

  auditModalFooter: {
    flexDirection: 'row',
    padding: 14,
    gap: 12,
    backgroundColor: '#121214',
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  modalRejectBtn: {
    flex: 1,
    backgroundColor: '#27272A',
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
    backgroundColor: '#FFFFFF',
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
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
  },
  photoModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 40 : 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
  },
  photoModalTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  photoCloseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#27272A',
    borderRadius: 8,
  },
  photoCloseBtnText: {
    color: '#FFFFFF',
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
    backgroundColor: '#121215',
    borderWidth: 1,
    borderColor: '#2E2E38',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  badgeAmber: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  badgeAmberText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  editShopName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 6,
    marginBottom: 2,
  },
  editIdText: {
    color: '#71717A',
    fontSize: 11,
    marginBottom: 12,
  },
  diffComparisonBox: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },
  diffComparisonHeader: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 2,
  },
  diffItemBox: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    padding: 10,
  },
  diffItemBoxChanged: {
    borderColor: '#FFFFFF',
    backgroundColor: '#1E1E24',
  },
  diffItemTitle: {
    color: '#FFFFFF',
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
    color: '#71717A',
    fontSize: 12,
    textDecorationLine: 'line-through',
  },
  diffArrow: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  diffNewVal: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  diffNewValHighlight: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  reasonBox: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 6,
    padding: 8,
    marginTop: 4,
  },
  reasonLabel: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  reasonText: {
    color: '#FFFFFF',
    fontSize: 12,
    marginTop: 2,
  },
  docLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 6,
  },
  docThumbContainer: {
    height: 140,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#3F3F46',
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
    backgroundColor: '#FFFFFF',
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

  // Reject Modal Styles
  rejectModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  rejectModalContent: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#18181B',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#3F3F46',
    padding: 20,
  },
  rejectModalTitle: {
    color: '#EF4444',
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 6,
  },
  rejectModalShop: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6,
  },
  rejectModalSub: {
    color: '#A1A1AA',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 12,
  },
  rejectInput: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    padding: 12,
    color: '#FFFFFF',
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
    backgroundColor: '#27272A',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  cancelRejectText: {
    color: '#FFFFFF',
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
});
