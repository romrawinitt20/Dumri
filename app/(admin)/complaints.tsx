import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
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
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import {
  AdminManagementService,
  getAdminSubRoleLabel,
} from '../../src/services/adminManagementService';
import {
  ComplaintService,
  getComplaintCategoryLabel,
  getComplaintStatusLabel,
} from '../../src/services/complaintService';
import {
  CLAIM_TYPE_OPTIONS,
  ClaimsAccountingService,
  FAULT_PARTY_OPTIONS,
  type ClaimType,
  type FaultParty,
} from '../../src/services/claimsAccountingService';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { formatAdminAreaScope } from '../../src/constants/thaiGeography';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import {
  SuperAdminZoneFilterBar,
  useSuperAdminZoneFilter,
} from '../../src/components/SuperAdminZoneFilterBar';
import { SuperAdminZoneFilterService } from '../../src/services/superAdminZoneFilterService';
import {
  AdminAttentionService,
  type ComplaintsSnapshot,
} from '../../src/services/adminAttentionService';
import { AdminNotificationService } from '../../src/services/adminNotificationService';
import { TabIcon } from '../../src/components/TabIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { AdminBannedPhonesPanel } from '../../src/components/AdminBannedPhonesPanel';
import { showAlert } from '../../src/utils/alert';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import type {
  ComplaintCategory,
  ComplaintStatus,
  ComplaintTicket,
} from '../../src/types/database.types';

export default function AdminComplaintsScreen() {
  const router = useRouter();
  const { adminAccess, profile, signOut } = useAuth();
  const isOwnHomeRoute = getDefaultAdminRoute(adminAccess) === '/(admin)/complaints';
  const [zoneFilter, setZoneFilter] = useSuperAdminZoneFilter();
  const sheetBottomPad = useSafeSheetPadding(16);
  const zoneFilterKey =
    zoneFilter.mode === 'all'
      ? 'all'
      : zoneFilter.mode === 'province'
        ? `p:${zoneFilter.province_code}`
        : `d:${zoneFilter.district_code}`;

  const canHandleComplaints = AdminManagementService.hasCapability(
    adminAccess,
    'handle_complaints'
  );
  const isSuperAdmin =
    adminAccess?.sub_role === 'super_admin' || (adminAccess as any)?.admin_level === 'owner';
  const canRecordClaimPayout =
    Boolean(adminAccess?.is_active) &&
    adminAccess?.sub_role !== 'investor' &&
    (isSuperAdmin ||
      adminAccess?.permissions?.['refunds.resolve'] === true ||
      adminAccess?.permissions?.['complaints.manage'] === true ||
      adminAccess?.sub_role === 'support' ||
      adminAccess?.sub_role === 'area_supervisor');

  const [tickets, setTickets] = useState<ComplaintTicket[]>([]);
  const [complaintsSnapshot, setComplaintsSnapshot] = useState<ComplaintsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | ComplaintStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Detail & Coordination Modal
  const [selectedTicket, setSelectedTicket] = useState<ComplaintTicket | null>(null);
  const [replyText, setReplyText] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [resolutionText, setResolutionText] = useState('');
  const [refundAmountText, setRefundAmountText] = useState('0');
  const [riderFeeCompText, setRiderFeeCompText] = useState('0');
  const [riderFoodReimbText, setRiderFoodReimbText] = useState('0');
  const [merchantPayoutCompText, setMerchantPayoutCompText] = useState('0');
  const [claimType, setClaimType] = useState<ClaimType>('wrong_or_damaged_food');
  const [faultParty, setFaultParty] = useState<FaultParty>('platform');
  const [submittingAction, setSubmittingAction] = useState(false);

  // Create Ticket Modal (Support Admin logs hotline issue)
  const [createVisible, setCreateVisible] = useState(false);
  const [previewEvidenceImage, setPreviewEvidenceImage] = useState<string | null>(null);
  const [newSubject, setNewSubject] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newCategory, setNewCategory] = useState<ComplaintCategory>('wrong_order');
  const [newReporterName, setNewReporterName] = useState('');
  const [newReporterPhone, setNewReporterPhone] = useState('');
  const [newOrderNo, setNewOrderNo] = useState('');

  const loadTickets = async () => {
    if (!canHandleComplaints) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const effectiveZoneFilter =
        adminAccess?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;
      const snap = await AdminAttentionService.getComplaintsSnapshot(
        adminAccess,
        effectiveZoneFilter
      );
      setComplaintsSnapshot(snap);
      setTickets(snap.tickets);
      if (selectedTicket) {
        const updated = snap.tickets.find((t) => t.id === selectedTicket.id);
        if (updated) setSelectedTicket(updated);
      }
    } catch (err: any) {
      console.warn('Complaints load error:', err?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const executeMarkAllComplaintsSeen = async () => {
    if (!canHandleComplaints) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const effectiveZoneFilter =
        adminAccess?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;
      const snap = await AdminAttentionService.getComplaintsSnapshot(
        adminAccess,
        effectiveZoneFilter
      );
      setComplaintsSnapshot(snap);
      setTickets(snap.tickets);

      if (snap.unseenOpenCount > 0 && adminAccess) {
        await AdminAttentionService.markAllComplaintsSeen(adminAccess, snap.tickets);
        await AdminNotificationService.markTypesAsReadForAdmin(
          adminAccess,
          ['complaint_ticket'],
          effectiveZoneFilter
        );
        setComplaintsSnapshot((prev) =>
          prev ? { ...prev, unseenOpenCount: 0, unseenTicketIds: new Set() } : prev
        );
      }
    } catch (err: any) {
      console.warn('Complaints load error:', err?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const skipInitialFocusKeyRef = React.useRef<string | null>(null);

  useEffect(() => {
    const key = `${adminAccess?.user_id || ''}|${adminAccess?.sub_role || ''}|${zoneFilterKey}`;
    skipInitialFocusKeyRef.current = key;
    executeMarkAllComplaintsSeen();
  }, [
    adminAccess?.user_id,
    adminAccess?.sub_role,
    adminAccess?.is_active,
    zoneFilterKey,
  ]);

  useFocusEffect(
    useCallback(() => {
      if (!canHandleComplaints) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      const key = `${adminAccess?.user_id || ''}|${adminAccess?.sub_role || ''}|${zoneFilterKey}`;
      if (skipInitialFocusKeyRef.current === key) {
        skipInitialFocusKeyRef.current = null;
      }
      let cancelled = false;
      const initAndMarkSeen = async () => {
        try {
          const effectiveZoneFilter =
            adminAccess?.sub_role === 'super_admin'
              ? await SuperAdminZoneFilterService.getFilter()
              : null;
          const snap = await AdminAttentionService.getComplaintsSnapshot(
            adminAccess,
            effectiveZoneFilter
          );
          if (cancelled) return;
          setComplaintsSnapshot(snap);
          setTickets(snap.tickets);

          if (snap.unseenOpenCount > 0 && adminAccess) {
            await AdminAttentionService.markAllComplaintsSeen(adminAccess, snap.tickets);
            await AdminNotificationService.markTypesAsReadForAdmin(
              adminAccess,
              ['complaint_ticket'],
              effectiveZoneFilter
            );
            if (!cancelled) {
              setComplaintsSnapshot((prev) =>
                prev ? { ...prev, unseenOpenCount: 0, unseenTicketIds: new Set() } : prev
              );
            }
          }
        } catch (err: any) {
          console.warn('Complaints focus load error:', err?.message);
        } finally {
          if (!cancelled) {
            setLoading(false);
            setRefreshing(false);
          }
        }
      };

      initAndMarkSeen();
      return () => {
        cancelled = true;
      };
    }, [
      adminAccess?.user_id,
      adminAccess?.sub_role,
      adminAccess?.is_active,
      (adminAccess?.area_scope?.province_codes || []).join(','),
      (adminAccess?.area_scope?.district_codes || []).join(','),
      zoneFilterKey,
      canHandleComplaints,
    ])
  );

  useEffect(() => {
    const unsubComplaints = ComplaintService.subscribe(() => {
      loadTickets();
    });
    const unsubAttention = AdminAttentionService.subscribe(() => {
      loadTickets();
    });
    return () => {
      unsubComplaints();
      unsubAttention();
    };
  }, [
    adminAccess?.user_id,
    adminAccess?.sub_role,
    adminAccess?.is_active,
    (adminAccess?.area_scope?.province_codes || []).join(','),
    (adminAccess?.area_scope?.district_codes || []).join(','),
    zoneFilterKey,
  ]);

  const counts = useMemo(() => {
    return {
      all: tickets.length,
      open: tickets.filter((t) => t.status === 'open').length,
      in_progress: tickets.filter((t) => t.status === 'in_progress').length,
      resolved: tickets.filter((t) => t.status === 'resolved').length,
    };
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          String(t.ticket_code || '').toLowerCase().includes(q) ||
          String(t.subject || '').toLowerCase().includes(q) ||
          String(t.reporter_name || '').toLowerCase().includes(q) ||
          String(t.reporter_phone || '').toLowerCase().includes(q) ||
          String(t.order_no || '').toLowerCase().includes(q) ||
          String(t.district_name || '').toLowerCase().includes(q) ||
          String(t.province_name || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tickets, statusFilter, searchQuery]);

  const handleCallPhone = (phone?: string | null, label?: string) => {
    void callPhoneNumber(phone, label || 'ผู้เกี่ยวข้อง');
  };

  const unseenOpenCount = complaintsSnapshot?.unseenOpenCount ?? 0;

  const markTicketRead = async (ticket: ComplaintTicket) => {
    try {
      await AdminAttentionService.markComplaintSeen(adminAccess, ticket);
      await AdminNotificationService.markEntityAsReadForAdmin(adminAccess, {
        type: 'complaint_ticket',
        complaintId: ticket.id,
        ticketCode: ticket.ticket_code,
      });
    } catch (err) {
      console.warn('markTicketRead note:', err);
    }
  };

  const handleMarkAllComplaintsRead = async () => {
    try {
      await AdminAttentionService.markAllComplaintsSeen(adminAccess, tickets);
      const effectiveZoneFilter =
        adminAccess?.sub_role === 'super_admin'
          ? await SuperAdminZoneFilterService.getFilter()
          : null;
      await AdminNotificationService.markTypesAsReadForAdmin(
        adminAccess,
        ['complaint_ticket'],
        effectiveZoneFilter
      );
      await loadTickets();
    } catch (err) {
      console.warn('handleMarkAllComplaintsRead error:', err);
    }
  };

  const handleClaim = async (ticket: ComplaintTicket) => {
    try {
      setSubmittingAction(true);
      const updated = await ComplaintService.claimComplaint(adminAccess, ticket.id);
      await markTicketRead(ticket);
      await markTicketRead(updated);
      await loadTickets();
      showAlert('รับเรื่องประสานงานแล้ว', `เคส ${ticket.ticket_code} อยู่ภายใต้การดูแลของคุณแล้ว`);
    } catch (err: any) {
      showAlert('ไม่สามารถรับเรื่องได้', err?.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleSendMessage = async () => {
    if (!selectedTicket || !replyText.trim()) return;
    try {
      setSubmittingAction(true);
      const updated = await ComplaintService.addCoordinationMessage(
        adminAccess,
        selectedTicket.id,
        replyText,
        isInternalNote
      );
      setSelectedTicket(updated);
      setReplyText('');
      await markTicketRead(updated);
      await loadTickets();
    } catch (err: any) {
      showAlert('ส่งข้อความไม่สำเร็จ', err?.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  const resetTicketModalFields = () => {
    setReplyText('');
    setResolutionText('');
    setRefundAmountText('0');
    setRiderFeeCompText('0');
    setRiderFoodReimbText('0');
    setMerchantPayoutCompText('0');
    setClaimType('wrong_or_damaged_food');
    setFaultParty('platform');
  };

  const handleResolve = async (targetStatus: 'resolved' | 'rejected') => {
    if (!selectedTicket) return;
    if (!resolutionText.trim()) {
      showAlert('กรุณาระบุสรุปการแก้ไขปัญหา', 'พิมพ์บันทึกผลการประสานงานกับลูกค้า/ร้าน/ไรเดอร์ก่อนปิดเคส');
      return;
    }
    try {
      const parsedRefund = canRecordClaimPayout ? Number(refundAmountText || 0) : 0;
      const parsedRiderFee = canRecordClaimPayout ? Number(riderFeeCompText || 0) : 0;
      const parsedRiderFood = canRecordClaimPayout ? Number(riderFoodReimbText || 0) : 0;
      const parsedMerchantComp = canRecordClaimPayout ? Number(merchantPayoutCompText || 0) : 0;
      if (
        ![parsedRefund, parsedRiderFee, parsedRiderFood, parsedMerchantComp].every(
          (n) => Number.isFinite(n) && n >= 0
        )
      ) {
        showAlert('ยอดเงินไม่ถูกต้อง', 'จำนวนเงินคืนหรือชดเชยต้องเป็นตัวเลขตั้งแต่ 0 บาทขึ้นไป');
        return;
      }
      const totalClaimAmount = Number(
        (parsedRefund + parsedRiderFee + parsedRiderFood + parsedMerchantComp).toFixed(2)
      );
      if (targetStatus === 'resolved' && totalClaimAmount > 0) {
        if (!canRecordClaimPayout) {
          showAlert(
            'ไม่มีสิทธิ์อนุมัติจ่ายเงินชดเชย',
            'บัญชีผู้ถือหุ้นช่วยประสานงานและปิดเคสทั่วไปได้ แต่การอนุมัติคืนเงิน/ชดเชยเข้ากระเป๋าต้องให้แอดมินซัพพอร์ตหรือ Super Admin ดำเนินการ'
          );
          return;
        }
        if (!isSuperAdmin && totalClaimAmount > 500) {
          showAlert(
            'เกินวงเงินอนุมัติแอดมินซัพพอร์ต',
            'ยอดคืนเงิน/ชดเชยรวมเกิน ฿500 ต่อเคส กรุณาส่งต่อให้ Super Admin เป็นผู้อนุมัติ'
          );
          return;
        }
        if (!isSuperAdmin && !selectedTicket.order_id && !selectedTicket.order_no) {
          showAlert(
            'ต้องผูกเลขออเดอร์จริง',
            'การจ่ายชดเชยโดยแอดมินซัพพอร์ตต้องอ้างอิงเคสที่ผูกกับเลขออเดอร์ในระบบ (หากไม่มีเลขออเดอร์ ต้องให้ Super Admin อนุมัติ)'
          );
          return;
        }
      }
      setSubmittingAction(true);
      const { ticket: updated, claim: claimRes } =
        await ComplaintService.resolveComplaintWithClaim(adminAccess, selectedTicket.id, {
          status: targetStatus,
          resolution: resolutionText,
          refundAmount: Number(parsedRefund.toFixed(2)),
          orderId: selectedTicket.order_id ?? null,
          orderNo: selectedTicket.order_no ?? null,
          claimType,
          faultParty,
          riderId: selectedTicket.rider_id ?? null,
          riderDeliveryFeeComp: Number(parsedRiderFee.toFixed(2)),
          riderFoodReimbursement: Number(parsedRiderFood.toFixed(2)),
          merchantId: selectedTicket.merchant_id ?? null,
          merchantFoodPayoutComp: Number(parsedMerchantComp.toFixed(2)),
          paymentCollected: 0,
          claimReason: `[${selectedTicket.ticket_code}] ${resolutionText.trim()}`,
        });

      let claimNote = '';
      if (claimRes && claimRes.claim_code) {
        const netImpact = Number(claimRes.platform_net_impact || 0);
        claimNote = `\nบันทึกเคลม ${claimRes.claim_code} และเครดิตเข้ากระเป๋าพาร์ทเนอร์เรียบร้อยแล้ว (ผลกระทบฝั่งแอป: ${netImpact < 0 ? '-' : '+'}฿${Math.abs(netImpact).toLocaleString()})`;
      }

      setSelectedTicket(updated);
      resetTicketModalFields();
      await markTicketRead(updated);
      await loadTickets();
      showAlert(
        'บันทึกผลการแก้ไขสำเร็จ',
        `อัปเดตสถานะเคส ${updated.ticket_code} และส่งแจ้งเตือนผู้แจ้งแล้ว${claimNote}`
      );
    } catch (err: any) {
      showAlert('ไม่สามารถปิดเคสได้', err?.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleCreateHotlineTicket = async () => {
    try {
      setSubmittingAction(true);
      const targetDistrict =
        adminAccess?.area_scope?.district_names?.[0] || 'อ.ศรีธาตุ';
      const targetProvince =
        adminAccess?.area_scope?.province_names?.[0] ||
        adminAccess?.area_scope?.province_name ||
        'จ.อุดรธานี';
      const targetZoneId = adminAccess?.area_scope?.zone_ids?.[0] ?? null;
      const reporterId = Number(profile?.id || adminAccess?.user_id || 0);
      const created = await ComplaintService.createComplaint({
        orderNo: newOrderNo.trim() || undefined,
        reporterId,
        reporterName: newReporterName.trim() || 'ผู้ติดต่อผ่านศูนย์ประสานงาน',
        reporterPhone: newReporterPhone.trim(),
        reporterRole: 'customer',
        zoneId: targetZoneId,
        zoneName: targetDistrict,
        addressText: `${targetDistrict} ${targetProvince}`,
        category: newCategory,
        subject: newSubject,
        detail: newDetail,
      });
      setCreateVisible(false);
      setNewSubject('');
      setNewDetail('');
      setNewReporterName('');
      setNewReporterPhone('');
      setNewOrderNo('');
      await loadTickets();
      showAlert('เปิดเคสประสานงานสำเร็จ', `รหัสเคส: ${created.ticket_code}`);
    } catch (err: any) {
      showAlert('ไม่สามารถเปิดเคสได้', err?.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  if (!canHandleComplaints) {
    return (
      <SafeAreaView edges={['top']} style={styles.safe}>
        <View style={styles.deniedBox}>
          <TabIcon name="bell" size={44} color="#EF4444" />
          <Text style={styles.deniedTitle}>เฉพาะแอดมินรับเรื่องร้องเรียน / ผู้ถือหุ้นที่ได้รับสิทธิ์ / Super Admin</Text>
          <Text style={styles.deniedSub}>
            บัญชีของคุณยังไม่ได้รับสิทธิ์ช่วยจัดการเรื่องร้องเรียน กรุณาติดต่อ Super Admin เพื่อเปิดสิทธิ์
          </Text>
          <TouchableOpacity
            style={styles.deniedBtn}
            onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          >
            <Text style={styles.deniedBtnText}>กลับหน้าหลักของคุณ</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="จัดการข้อร้องเรียน"
          pageSubtitle={`${adminAccess ? getAdminSubRoleLabel(adminAccess.sub_role) : 'Admin'} • ${formatAdminAreaScope(adminAccess?.area_scope)}`}
          style={{ flex: 1, minWidth: 0 }}
        />
        <View style={styles.headerActions}>
          <TouchableOpacity
            style={[
              styles.iconBtn,
              {
                backgroundColor: '#E0F2FE',
                borderColor: '#7DD3FC',
                width: 'auto',
                paddingHorizontal: 8,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
              },
            ]}
            onPress={() => router.push('/(admin)/policy-guide' as any)}
            accessibilityLabel="คู่มือกฎ & เกณฑ์การเคลม"
          >
            <TabIcon name="book" size={14} color="#0369A1" />
            <Text style={{ color: '#0369A1', fontSize: 12, fontWeight: '800' }}>เช็กกฎ</Text>
          </TouchableOpacity>
          {adminAccess?.sub_role !== 'investor' && (
            <TouchableOpacity
              style={[
                styles.iconBtn,
                {
                  backgroundColor: '#FEF2F2',
                  borderColor: '#FECACA',
                  width: 'auto',
                  paddingHorizontal: 8,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                },
              ]}
              onPress={() => router.push('/(admin)/community-sos' as any)}
              accessibilityLabel="ศูนย์ SOS & ชุมชน"
            >
              <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800' }}>🆘 SOS/ชุมชน</Text>
            </TouchableOpacity>
          )}
          {isOwnHomeRoute ? (
            <TouchableOpacity
              style={[styles.iconBtn, { backgroundColor: '#FEF2F2', borderColor: '#FECACA', width: 'auto', paddingHorizontal: 10 }]}
              onPress={async () => {
                await signOut();
                router.replace('/admin/login');
              }}
            >
              <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800' }}>ออกจากระบบ</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
            >
              <WhiteHomeIcon size={20} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => {
              setRefreshing(true);
              loadTickets();
            }}
          >
            <WhiteRefreshIcon size={20} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadTickets} tintColor="#FACC15" />}
      >
        {/* Role + Zone Guard Pill / Super Admin Zone Filter */}
        {adminAccess?.sub_role === 'super_admin' ? (
          <SuperAdminZoneFilterBar
            visible
            filter={zoneFilter}
            onChange={setZoneFilter}
            compact
            summaryText={
              zoneFilter.mode === 'all'
                ? `ทุกโซน (${counts.all} เรื่อง • รอรับ ${counts.open})`
                : `เฉพาะ ${zoneFilter.label} (${counts.all} เรื่อง • รอรับ ${counts.open})`
            }
          />
        ) : (
          <View style={styles.scopeBanner}>
            <TabIcon name="mapPin" size={18} color="#0F172A" />
            <Text style={styles.scopeBannerText}>
              {adminAccess?.sub_role === 'investor'
                ? `พื้นที่รับผิดชอบผู้ถือหุ้น: ${formatAdminAreaScope(adminAccess?.area_scope)} (แสดงเฉพาะเคสในเขตที่ได้รับมอบหมาย)`
                : `แสดงเฉพาะเรื่องร้องเรียนและประสานงานในเขตพื้นที่ที่คุณดูแล (${formatAdminAreaScope(adminAccess?.area_scope)})`}
            </Text>
          </View>
        )}

        {/* Summary Stats */}
        <View style={styles.summaryRow}>
          <View style={[styles.summaryBox, { borderColor: '#FCA5A5' }]}>
            <Text style={[styles.summaryNum, { color: '#EF4444' }]}>{counts.open}</Text>
            <Text style={styles.summaryLabel}>เรื่องใหม่รอรับ</Text>
          </View>
          <View style={[styles.summaryBox, { borderColor: '#C2410C' }]}>
            <Text style={[styles.summaryNum, { color: '#C2410C' }]}>{counts.in_progress}</Text>
            <Text style={styles.summaryLabel}>กำลังประสานงาน</Text>
          </View>
          <View style={[styles.summaryBox, { borderColor: '#86EFAC' }]}>
            <Text style={[styles.summaryNum, { color: '#15803D' }]}>{counts.resolved}</Text>
            <Text style={styles.summaryLabel}>แก้ไขสำเร็จ</Text>
          </View>
        </View>

        {unseenOpenCount > 0 && (
          <TouchableOpacity
            style={styles.markAllReadComplaintsBtn}
            onPress={handleMarkAllComplaintsRead}
            activeOpacity={0.85}
          >
            <Text style={styles.markAllReadComplaintsText}>
              ✓ ทำเครื่องหมายว่าอ่านแล้วทั้งหมด ({unseenOpenCount})
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity style={styles.newTicketBtn} onPress={() => setCreateVisible(true)}>
          <Text style={styles.newTicketBtnText}>+ บันทึกเรื่องร้องเรียน / เคสประสานงานใหม่</Text>
        </TouchableOpacity>

        {/* Admin Banned Phones & Unban Management Panel (Rule #26) */}
        <AdminBannedPhonesPanel adminAccess={adminAccess} />

        {/* Status Filter Pills */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {[
            { id: 'all', label: `ทั้งหมด (${counts.all})` },
            { id: 'open', label: `เปิดเรื่องใหม่ (${counts.open})` },
            { id: 'in_progress', label: `กำลังประสานงาน (${counts.in_progress})` },
            { id: 'resolved', label: `แก้ไขแล้ว (${counts.resolved})` },
          ].map((f) => {
            const active = statusFilter === f.id;
            return (
              <TouchableOpacity
                key={f.id}
                style={[styles.filterPill, active && styles.filterPillActive]}
                onPress={() => setStatusFilter(f.id as any)}
              >
                <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <TextInput
          style={styles.searchInput}
          placeholder="ค้นหาเลขเคส, เลขออเดอร์, เบอร์โทร หรือชื่อร้าน/ลูกค้า..."
          placeholderTextColor="#94A3B8"
          value={searchQuery}
          onChangeText={setSearchQuery}
        />

        {/* Complaints List */}
        {loading ? (
          <ActivityIndicator size="large" color="#FACC15" style={{ marginVertical: 24 }} />
        ) : filteredTickets.length === 0 ? (
          <View style={styles.emptyBox}>
            <TabIcon name="check" size={40} color="#15803D" />
            <Text style={styles.emptyTitle}>ไม่มีเคสค้างในพื้นที่ที่คุณดูแล</Text>
            <Text style={styles.emptySub}>
              เรื่องร้องเรียนจากลูกค้า ร้านค้า หรือไรเดอร์ในโซนของคุณจะแสดงที่นี่ทันทีแบบ Real-time
            </Text>
          </View>
        ) : (
          filteredTickets.map((t) => {
            const isOpen = t.status === 'open';
            const isProg = t.status === 'in_progress';
            const isDone = t.status === 'resolved';
            const isUnseen =
              (isOpen || isProg) && (complaintsSnapshot?.unseenTicketIds?.has(t.id) ?? false);
            return (
              <View
                key={t.id}
                style={[styles.ticketCard, isUnseen && styles.ticketCardUnseen]}
              >
                <View style={styles.ticketTopRow}>
                  <View style={styles.badgeRow}>
                    {isUnseen && (
                      <View style={styles.unseenTicketPill}>
                        <Text style={styles.unseenTicketPillText}>● ใหม่ / ยังไม่อ่าน</Text>
                      </View>
                    )}
                    <View
                      style={[
                        styles.statusBadge,
                        isOpen
                          ? styles.statusOpen
                          : isProg
                          ? styles.statusProgress
                          : isDone
                          ? styles.statusResolved
                          : styles.statusClosed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusText,
                          isOpen
                            ? { color: '#EF4444' }
                            : isProg
                            ? { color: '#C2410C' }
                            : isDone
                            ? { color: '#15803D' }
                            : { color: '#475569' },
                        ]}
                      >
                        {getComplaintStatusLabel(t.status)}
                      </Text>
                    </View>
                    <View style={styles.zoneTag}>
                      <Text style={styles.zoneTagText}>
                        {t.district_name || t.zone_name || 'โซนหลัก'} • {t.province_name || ''}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.ticketCode}>{t.ticket_code}</Text>
                </View>

                <Text style={styles.categoryText}>{getComplaintCategoryLabel(t.category)}</Text>
                <Text style={styles.ticketSubject}>{t.subject}</Text>
                <Text style={styles.ticketDetail} numberOfLines={3}>
                  {t.detail}
                </Text>

                {t.order_no && (
                  <View style={styles.orderLinkPill}>
                    <Text style={styles.orderLinkText}>อ้างอิงออเดอร์: {t.order_no}</Text>
                  </View>
                )}

                {/* Direct Contact Coordination Row */}
                <View style={styles.contactStrip}>
                  <TouchableOpacity
                    style={styles.contactBtn}
                    onPress={() => handleCallPhone(t.reporter_phone, `ผู้แจ้ง (${t.reporter_name})`)}
                  >
                    <TabIcon name="phone" size={14} color="#0F172A" />
                    <Text style={styles.contactBtnText} numberOfLines={1}>
                      โทรผู้แจ้ง: {t.reporter_name}
                    </Text>
                  </TouchableOpacity>
                  {(t as any).customer_phone &&
                  (t as any).customer_phone !== t.reporter_phone ? (
                    <TouchableOpacity
                      style={styles.contactBtn}
                      onPress={() =>
                        handleCallPhone(
                          (t as any).customer_phone,
                          `ลูกค้า (${(t as any).customer_name || 'ลูกค้า'})`
                        )
                      }
                    >
                      <TabIcon name="phone" size={14} color="#0369A1" />
                      <Text style={styles.contactBtnText} numberOfLines={1}>
                        📞 โทรลูกค้า
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {t.against_phone ? (
                    <TouchableOpacity
                      style={styles.contactBtn}
                      onPress={() =>
                        handleCallPhone(
                          t.against_phone,
                          `คู่กรณี (${t.against_name || t.against_role || 'คู่กรณี'})`
                        )
                      }
                    >
                      <TabIcon name="phone" size={14} color="#B45309" />
                      <Text style={styles.contactBtnText} numberOfLines={1}>
                        📞 โทรคู่กรณี
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {t.merchant_phone ? (
                    <TouchableOpacity
                      style={styles.contactBtn}
                      onPress={() => handleCallPhone(t.merchant_phone, `ร้าน (${t.merchant_name})`)}
                    >
                      <TabIcon name="shop" size={14} color="#0F172A" />
                      <Text style={styles.contactBtnText} numberOfLines={1}>
                        โทรร้าน: {t.merchant_phone}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {t.rider_phone ? (
                    <TouchableOpacity
                      style={styles.contactBtn}
                      onPress={() => handleCallPhone(t.rider_phone, `ไรเดอร์ (${t.rider_name})`)}
                    >
                      <TabIcon name="scooter" size={14} color="#0F172A" />
                      <Text style={styles.contactBtnText} numberOfLines={1}>
                        โทรไรเดอร์: {t.rider_phone}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {t.resolution ? (
                  <View style={styles.resolutionSummaryBox}>
                    <Text style={styles.resolutionSummaryTitle}>สรุปการแก้ไข ({t.assigned_to_name || 'แอดมิน'}):</Text>
                    <Text style={styles.resolutionSummaryBody}>{t.resolution}</Text>
                    {t.refund_amount > 0 && (
                      <Text style={styles.refundNoteText}>เสนอคืนเงินลูกค้า: ฿{t.refund_amount.toLocaleString()}</Text>
                    )}
                  </View>
                ) : null}

                <View style={styles.cardActionsRow}>
                  {t.status === 'open' && (
                    <TouchableOpacity
                      style={styles.claimBtn}
                      disabled={submittingAction}
                      onPress={() => handleClaim(t)}
                    >
                      <Text style={styles.claimBtnText}>รับเรื่องประสานงาน</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.openModalBtn}
                    onPress={async () => {
                      resetTicketModalFields();
                      setSelectedTicket(t);
                      await markTicketRead(t);
                    }}
                  >
                    <Text style={styles.openModalBtnText}>
                      เปิดห้องประสานงาน & ปิดเคส ({t.messages.length} ข้อความ)
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Modal: Coordination & Resolution */}
      <Modal
        visible={Boolean(selectedTicket)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (previewEvidenceImage) {
            setPreviewEvidenceImage(null);
            return;
          }
          setSelectedTicket(null);
          resetTicketModalFields();
        }}
      >
        <View style={styles.modalOverlay}>
          {selectedTicket && (
            <View style={[styles.modalBox, { paddingBottom: sheetBottomPad }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTicketCode}>{selectedTicket.ticket_code} • {getComplaintStatusLabel(selectedTicket.status)}</Text>
                  <Text style={styles.modalTitle}>{selectedTicket.subject}</Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setSelectedTicket(null);
                    resetTicketModalFields();
                  }}
                >
                  <TabIcon name="close" size={22} color="#475569" />
                </TouchableOpacity>
              </View>

              <ScrollView style={{ maxHeight: 460 }}>
                <Text style={styles.modalDetail}>{selectedTicket.detail}</Text>

                {/* Attached Evidence Photos */}
                {Array.isArray(selectedTicket.images) && selectedTicket.images.length > 0 && (
                  <View style={{ marginBottom: 12 }}>
                    <Text style={styles.modalSectionLabel}>ภาพหลักฐานประกอบเคส ({selectedTicket.images.length}):</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                      {selectedTicket.images.map((imgUrl, idx) => (
                        <TouchableOpacity
                          key={`${imgUrl}-${idx}`}
                          onPress={() => setPreviewEvidenceImage(imgUrl)}
                          activeOpacity={0.85}
                        >
                          <Image
                            source={{ uri: imgUrl }}
                            style={{ width: 92, height: 92, borderRadius: 10, backgroundColor: '#E2E8F0' }}
                            resizeMode="cover"
                          />
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}

                {/* Quick Dial Panel inside Modal */}
                <View style={styles.modalContactBox}>
                  <Text style={styles.modalSectionLabel}>สายด่วนประสานงานผู้เกี่ยวข้อง:</Text>
                  <TouchableOpacity
                    onPress={() =>
                      handleCallPhone(
                        selectedTicket.reporter_phone,
                        `ผู้แจ้ง (${selectedTicket.reporter_name})`
                      )
                    }
                    disabled={!selectedTicket.reporter_phone}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.modalContactLine, selectedTicket.reporter_phone ? { color: '#0369A1', textDecorationLine: 'underline' } : null]}>
                      • ผู้แจ้ง ({selectedTicket.reporter_role}): {selectedTicket.reporter_name} — {selectedTicket.reporter_phone || '-'}
                    </Text>
                  </TouchableOpacity>
                  {(selectedTicket as any).customer_phone &&
                  (selectedTicket as any).customer_phone !== selectedTicket.reporter_phone ? (
                    <TouchableOpacity
                      onPress={() =>
                        handleCallPhone(
                          (selectedTicket as any).customer_phone,
                          `ลูกค้า (${(selectedTicket as any).customer_name || 'ลูกค้า'})`
                        )
                      }
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.modalContactLine, { color: '#0369A1', textDecorationLine: 'underline' }]}>
                        • ลูกค้า: {(selectedTicket as any).customer_name || '-'} — {(selectedTicket as any).customer_phone}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {selectedTicket.against_phone ? (
                    <TouchableOpacity
                      onPress={() =>
                        handleCallPhone(
                          selectedTicket.against_phone,
                          `คู่กรณี (${selectedTicket.against_name || selectedTicket.against_role || 'คู่กรณี'})`
                        )
                      }
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.modalContactLine, { color: '#B45309', textDecorationLine: 'underline' }]}>
                        • คู่กรณี ({selectedTicket.against_role || '-'}): {selectedTicket.against_name || '-'} — {selectedTicket.against_phone}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {selectedTicket.merchant_name && (
                    <TouchableOpacity
                      onPress={() =>
                        handleCallPhone(
                          selectedTicket.merchant_phone,
                          `ร้าน (${selectedTicket.merchant_name})`
                        )
                      }
                      disabled={!selectedTicket.merchant_phone}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.modalContactLine, selectedTicket.merchant_phone ? { color: '#0369A1', textDecorationLine: 'underline' } : null]}>
                        • ร้านค้า: {selectedTicket.merchant_name} — {selectedTicket.merchant_phone || '-'}
                      </Text>
                    </TouchableOpacity>
                  )}
                  {selectedTicket.rider_name && (
                    <TouchableOpacity
                      onPress={() =>
                        handleCallPhone(
                          selectedTicket.rider_phone,
                          `ไรเดอร์ (${selectedTicket.rider_name})`
                        )
                      }
                      disabled={!selectedTicket.rider_phone}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.modalContactLine, selectedTicket.rider_phone ? { color: '#0369A1', textDecorationLine: 'underline' } : null]}>
                        • ไรเดอร์: {selectedTicket.rider_name} — {selectedTicket.rider_phone || '-'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* Message Thread */}
                <Text style={styles.modalSectionLabel}>บันทึกการประสานงาน & ข้อความตอบกลับ:</Text>
                <View style={styles.threadBox}>
                  {selectedTicket.messages.map((m) => (
                    <View
                      key={m.id}
                      style={[
                        styles.msgBubble,
                        m.is_internal ? styles.msgInternal : m.sender_role === 'admin' ? styles.msgAdmin : styles.msgReporter,
                      ]}
                    >
                      <Text style={styles.msgSender}>
                        {m.is_internal ? '[บันทึกภายในทีม] ' : ''}{m.sender_name} ({m.sender_role})
                      </Text>
                      <Text style={styles.msgBody}>{m.message}</Text>
                      {Array.isArray((m as any).images) && (m as any).images.length > 0 && (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 6 }}>
                          {((m as any).images as string[]).map((imgUrl, idx) => (
                            <TouchableOpacity
                              key={`${m.id}-img-${idx}`}
                              onPress={() => setPreviewEvidenceImage(imgUrl)}
                              activeOpacity={0.85}
                            >
                              <Image
                                source={{ uri: imgUrl }}
                                style={{ width: 72, height: 72, borderRadius: 8, backgroundColor: '#E2E8F0' }}
                                resizeMode="cover"
                              />
                            </TouchableOpacity>
                          ))}
                        </ScrollView>
                      )}
                      <Text style={styles.msgTime}>
                        {new Date(m.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                      </Text>
                    </View>
                  ))}
                </View>

                {/* Coordination Message Input */}
                <View style={styles.msgComposer}>
                  <View style={styles.internalToggleRow}>
                    <TouchableOpacity
                      style={[styles.modeChip, !isInternalNote && styles.modeChipActive]}
                      onPress={() => setIsInternalNote(false)}
                    >
                      <Text style={[styles.modeChipText, !isInternalNote && styles.modeChipTextActive]}>
                        แจ้งผู้ร้องเรียน (มี Notification)
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.modeChip, isInternalNote && styles.modeChipActive]}
                      onPress={() => setIsInternalNote(true)}
                    >
                      <Text style={[styles.modeChipText, isInternalNote && styles.modeChipTextActive]}>
                        บันทึกภายในทีมเท่านั้น
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <TextInput
                    style={styles.textArea}
                    placeholder="พิมพ์ผลการโทรประสานงานกับร้านค้า/ไรเดอร์ หรือข้อความตอบกลับ..."
                    placeholderTextColor="#94A3B8"
                    multiline
                    value={replyText}
                    onChangeText={setReplyText}
                  />
                  <TouchableOpacity
                    style={styles.sendMsgBtn}
                    disabled={submittingAction || !replyText.trim()}
                    onPress={handleSendMessage}
                  >
                    <Text style={styles.sendMsgBtnText}>ส่งข้อความประสานงาน</Text>
                  </TouchableOpacity>
                </View>

                {/* Resolution Form when still open/in_progress */}
                {(selectedTicket.status === 'open' || selectedTicket.status === 'in_progress') && (
                  <View style={styles.resolveForm}>
                    <Text style={styles.modalSectionLabel}>บันทึกสรุปผลการแก้ไขและปิดเคส:</Text>
                    <TextInput
                      style={styles.textArea}
                      placeholder="ระบุสรุปผลการประสานงานและการดำเนินการแก้ไข..."
                      placeholderTextColor="#94A3B8"
                      multiline
                      value={resolutionText}
                      onChangeText={setResolutionText}
                    />
                    {canRecordClaimPayout ? (
                      <>
                        {!isSuperAdmin && (
                          <View
                            style={{
                              backgroundColor: '#FFFBEB',
                              borderWidth: 1,
                              borderColor: '#FDE68A',
                              borderRadius: 10,
                              padding: 10,
                              marginTop: 6,
                            }}
                          >
                            <Text style={{ color: '#92400E', fontSize: 11.5, lineHeight: 17 }}>
                              💡 วงเงินอนุมัติชดเชยแอดมินซัพพอร์ตสูงสุด ฿500/เคส (เฉพาะเคสที่ผูกเลขออเดอร์จริง หากยอดเกิน ฿500 ให้ส่งต่อ Super Admin)
                            </Text>
                          </View>
                        )}
                        <Text style={styles.fieldSubLabel}>ยอดเงินแนะนำคืนลูกค้า (บาท - ใส่ 0 หากไม่มีการคืนเงิน):</Text>
                        <TextInput
                          style={styles.inputCompact}
                          keyboardType="numeric"
                          value={refundAmountText}
                          onChangeText={setRefundAmountText}
                        />
                        <View style={{ marginTop: 8, gap: 8 }}>
                          <CompactSelectDropdown
                            inlineMode
                            label="ประเภทการเคลม (กรณีจ่ายชดเชยเข้ากระเป๋าพาร์ทเนอร์)"
                            title="เลือกประเภทการเคลม"
                            options={CLAIM_TYPE_OPTIONS}
                            value={claimType}
                            onSelect={(v) => setClaimType(v as ClaimType)}
                          />
                          <CompactSelectDropdown
                            inlineMode
                            label="ฝ่ายรับผิดชอบ"
                            title="เลือกฝ่ายรับผิดชอบ"
                            options={FAULT_PARTY_OPTIONS}
                            value={faultParty}
                            onSelect={(v) => setFaultParty(v as FaultParty)}
                          />
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.fieldSubLabel}>ชดเชยค่ารอบไรเดอร์ (฿)</Text>
                              <TextInput style={styles.inputCompact} keyboardType="numeric" value={riderFeeCompText} onChangeText={setRiderFeeCompText} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.fieldSubLabel}>คืนทุนอาหารไรเดอร์ (฿)</Text>
                              <TextInput style={styles.inputCompact} keyboardType="numeric" value={riderFoodReimbText} onChangeText={setRiderFoodReimbText} />
                            </View>
                          </View>
                          <Text style={styles.fieldSubLabel}>ชดเชยค่าอาหารร้านค้า (฿ - เครดิตเข้ากระเป๋าร้านทันที):</Text>
                          <TextInput style={styles.inputCompact} keyboardType="numeric" value={merchantPayoutCompText} onChangeText={setMerchantPayoutCompText} />
                        </View>
                      </>
                    ) : (
                      <View
                        style={{
                          backgroundColor: '#F8FAFC',
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                          borderRadius: 10,
                          padding: 10,
                          marginTop: 8,
                        }}
                      >
                        <Text style={{ color: '#475569', fontSize: 12, lineHeight: 18 }}>
                          🔒 สิทธิ์ผู้ถือหุ้นสามารถช่วยประสานงานและบันทึกปิดเคสทั่วไปได้ (กรณีต้องอนุมัติโอนเงินคืนหรือชดเชยเข้ากระเป๋าพาร์ทเนอร์ ให้ส่งต่อแอดมินซัพพอร์ตหรือ Super Admin)
                        </Text>
                      </View>
                    )}
                    <View style={styles.resolveBtnRow}>
                      <TouchableOpacity
                        style={styles.rejectCaseBtn}
                        disabled={submittingAction}
                        onPress={() => handleResolve('rejected')}
                      >
                        <Text style={styles.rejectCaseText}>ไม่รับเรื่อง</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.resolveCaseBtn}
                        disabled={submittingAction}
                        onPress={() => handleResolve('resolved')}
                      >
                        {submittingAction ? (
                          <ActivityIndicator color="#000000" />
                        ) : (
                          <Text style={styles.resolveCaseText}>แก้ไขสำเร็จ & ปิดเคส</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </ScrollView>
            </View>
          )}

          {/* In-Modal Evidence Photo Overlay when opened from inside Ticket Modal */}
          {previewEvidenceImage && selectedTicket ? (
            <View style={[styles.modalOverlay, StyleSheet.absoluteFill, { zIndex: 9999 }]}>
              <View style={[styles.modalBox, { paddingBottom: sheetBottomPad }]}>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>🖼️ ภาพหลักฐานประกอบคำร้องเรียน</Text>
                  <TouchableOpacity onPress={() => setPreviewEvidenceImage(null)}>
                    <TabIcon name="close" size={22} color="#475569" />
                  </TouchableOpacity>
                </View>
                <Image
                  source={{ uri: previewEvidenceImage }}
                  style={{ width: '100%', height: 360, borderRadius: 10, backgroundColor: '#F1F5F9', marginVertical: 8 }}
                  resizeMode="contain"
                />
                <TouchableOpacity
                  style={{ backgroundColor: '#0F172A', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
                  onPress={() => setPreviewEvidenceImage(null)}
                >
                  <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ปิดภาพ</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Standalone Evidence Preview Modal (only when no Ticket Modal is active) */}
      <Modal
        visible={Boolean(previewEvidenceImage) && !selectedTicket}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewEvidenceImage(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>🖼️ ภาพหลักฐานประกอบคำร้องเรียน</Text>
              <TouchableOpacity onPress={() => setPreviewEvidenceImage(null)}>
                <TabIcon name="close" size={22} color="#475569" />
              </TouchableOpacity>
            </View>
            {previewEvidenceImage ? (
              <Image
                source={{ uri: previewEvidenceImage }}
                style={{ width: '100%', height: 360, borderRadius: 10, backgroundColor: '#F1F5F9', marginVertical: 8 }}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              style={{ backgroundColor: '#0F172A', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
              onPress={() => setPreviewEvidenceImage(null)}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ปิดภาพ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={createVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>บันทึกเรื่องร้องเรียน / ประสานงานใหม่</Text>
              <TouchableOpacity onPress={() => setCreateVisible(false)}>
                <TabIcon name="close" size={20} color="#475569" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 460 }}>
              <CompactSelectDropdown
                inlineMode
                label="หมวดหมู่ปัญหา"
                title="เลือกหมวดหมู่ปัญหา"
                options={(
                  [
                    'wrong_order',
                    'late_delivery',
                    'food_quality',
                    'rider_behavior',
                    'merchant_behavior',
                    'payment',
                    'app_bug',
                    'other',
                  ] as ComplaintCategory[]
                ).map((cat) => ({
                  label: getComplaintCategoryLabel(cat),
                  value: cat,
                }))}
                value={newCategory}
                onSelect={(v) => setNewCategory(v as ComplaintCategory)}
                style={{ marginBottom: 10 }}
              />

              <Text style={styles.fieldSubLabel}>หัวข้อปัญหา</Text>
              <TextInput
                style={styles.inputCompact}
                placeholder="เช่น ลูกค้าแจ้งอาหารหกเสียหายระหว่างทาง"
                placeholderTextColor="#94A3B8"
                value={newSubject}
                onChangeText={setNewSubject}
              />

              <Text style={styles.fieldSubLabel}>เลขออเดอร์ที่เกี่ยวข้อง (ถ้ามี)</Text>
              <TextInput
                style={styles.inputCompact}
                placeholder="กรอกเลขออเดอร์ (ถ้ามี)"
                placeholderTextColor="#94A3B8"
                value={newOrderNo}
                onChangeText={setNewOrderNo}
              />

              <Text style={styles.fieldSubLabel}>ชื่อผู้ติดต่อ & เบอร์โทร</Text>
              <TextInput
                style={styles.inputCompact}
                placeholder="ชื่อผู้แจ้ง"
                placeholderTextColor="#94A3B8"
                value={newReporterName}
                onChangeText={setNewReporterName}
              />
              <TextInput
                style={[styles.inputCompact, { marginTop: 8 }]}
                placeholder="เบอร์โทรติดต่อกลับ"
                placeholderTextColor="#94A3B8"
                keyboardType="phone-pad"
                value={newReporterPhone}
                onChangeText={setNewReporterPhone}
              />

              <Text style={styles.fieldSubLabel}>รายละเอียดการร้องเรียน / สิ่งที่ต้องประสานงาน</Text>
              <TextInput
                style={styles.textArea}
                placeholder="บันทึกรายละเอียดทั้งหมด..."
                placeholderTextColor="#94A3B8"
                multiline
                value={newDetail}
                onChangeText={setNewDetail}
              />
            </ScrollView>
            <View style={styles.resolveBtnRow}>
              <TouchableOpacity style={styles.rejectCaseBtn} onPress={() => setCreateVisible(false)}>
                <Text style={styles.rejectCaseText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.resolveCaseBtn}
                disabled={submittingAction}
                onPress={handleCreateHotlineTicket}
              >
                <Text style={styles.resolveCaseText}>บันทึกเคสใหม่</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 16,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 12,
  },
  headerTitle: { color: '#0F172A', fontSize: 18, ...makeFontStyle('900') },
  headerSub: { color: '#C2410C', fontSize: 12, marginTop: 2, ...makeFontStyle('700') },
  headerActions: { flexDirection: 'row', gap: 5, flexShrink: 0 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: { padding: 16, paddingBottom: 40, gap: 12 },
  scopeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 12,
    padding: 12,
  },
  scopeBannerText: { color: '#C2410C', fontSize: 12, flex: 1, lineHeight: 17 },
  summaryRow: { flexDirection: 'row', gap: 10 },
  summaryBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    alignItems: 'center',
  },
  summaryNum: { fontSize: 20, ...makeFontStyle('900', 'inter') },
  summaryLabel: { color: '#475569', fontSize: 11, marginTop: 2 },
  newTicketBtn: {
    backgroundColor: '#FB923C',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  newTicketBtnText: { color: '#000000', fontSize: 13, ...makeFontStyle('900') },
  filterRow: { gap: 8 },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterPillActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  filterPillText: { color: '#475569', fontSize: 12, ...makeFontStyle('700') },
  filterPillTextActive: { color: '#000000', ...makeFontStyle('800') },
  searchInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: '#0F172A',
    fontSize: 13,
  },
  emptyBox: { alignItems: 'center', paddingVertical: 40, gap: 8 },
  emptyTitle: { color: '#0F172A', fontSize: 16, ...makeFontStyle('800') },
  emptySub: { color: '#475569', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  ticketCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 14,
    gap: 8,
  },
  ticketCardUnseen: {
    borderColor: '#EF4444',
    backgroundColor: '#F8FAFC',
  },
  unseenTicketPill: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  unseenTicketPillText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...makeFontStyle('900'),
  },
  markAllReadComplaintsBtn: {
    alignSelf: 'flex-end',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  markAllReadComplaintsText: {
    color: '#B45309',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  ticketTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  statusOpen: { backgroundColor: '#FEE2E2' },
  statusProgress: { backgroundColor: '#FEF9C3' },
  statusResolved: { backgroundColor: '#DCFCE7' },
  statusClosed: { backgroundColor: '#F1F5F9' },
  statusText: { fontSize: 11, ...makeFontStyle('800') },
  zoneTag: { backgroundColor: '#F8FAFC', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  zoneTagText: { color: '#334155', fontSize: 11 },
  ticketCode: { color: '#64748B', fontSize: 11, ...makeFontStyle('700', 'inter') },
  categoryText: { color: '#B45309', fontSize: 11, ...makeFontStyle('700') },
  ticketSubject: { color: '#0F172A', fontSize: 15, ...makeFontStyle('800') },
  ticketDetail: { color: '#334155', fontSize: 13, lineHeight: 19 },
  orderLinkPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  orderLinkText: { color: '#1D4ED8', fontSize: 11, ...makeFontStyle('700') },
  contactStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  contactBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  contactBtnText: { color: '#0F172A', fontSize: 11, ...makeFontStyle('700'), maxWidth: 160 },
  resolutionSummaryBox: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  resolutionSummaryTitle: { color: '#15803D', fontSize: 12, ...makeFontStyle('800') },
  resolutionSummaryBody: { color: '#166534', fontSize: 12 },
  refundNoteText: { color: '#B45309', fontSize: 12, ...makeFontStyle('800') },
  cardActionsRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  claimBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  claimBtnText: { color: '#000000', fontSize: 12, ...makeFontStyle('900') },
  openModalBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  openModalBtnText: { color: '#0F172A', fontSize: 12, ...makeFontStyle('700') },
  deniedBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 12 },
  deniedTitle: { color: '#0F172A', fontSize: 20, ...makeFontStyle('900'), textAlign: 'center' },
  deniedSub: { color: '#475569', fontSize: 13, textAlign: 'center', lineHeight: 20 },
  deniedBtn: {
    marginTop: 8,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  deniedBtnText: { color: '#000000', fontSize: 14, ...makeFontStyle('900') },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalBox: {
    width: '100%',
    maxWidth: 540,
    backgroundColor: '#F8FAFC',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    gap: 10,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  modalTicketCode: { color: '#C2410C', fontSize: 11, ...makeFontStyle('800', 'inter') },
  modalTitle: { color: '#0F172A', fontSize: 16, ...makeFontStyle('900'), marginTop: 2 },
  modalDetail: { color: '#334155', fontSize: 13, lineHeight: 19, marginBottom: 10 },
  modalContactBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
    gap: 3,
  },
  modalSectionLabel: { color: '#B45309', fontSize: 12, ...makeFontStyle('800'), marginBottom: 6 },
  modalContactLine: { color: '#0F172A', fontSize: 12 },
  threadBox: { gap: 8, marginBottom: 12 },
  msgBubble: { borderRadius: 10, padding: 10, gap: 3, borderWidth: 1 },
  msgReporter: { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' },
  msgAdmin: { backgroundColor: '#DBEAFE', borderColor: '#7DD3FC' },
  msgInternal: { backgroundColor: '#FEF9C3', borderColor: '#FDE047' },
  msgSender: { color: '#475569', fontSize: 11, ...makeFontStyle('700') },
  msgBody: { color: '#0F172A', fontSize: 13 },
  msgTime: { color: '#64748B', fontSize: 10, textAlign: 'right' },
  msgComposer: { gap: 8, marginBottom: 14 },
  internalToggleRow: { flexDirection: 'row', gap: 6 },
  modeChip: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
  },
  modeChipActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  modeChipInternalActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  modeChipText: { color: '#475569', fontSize: 11, ...makeFontStyle('700') },
  modeChipTextActive: { color: '#000000', ...makeFontStyle('900') },
  textArea: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#0F172A',
    fontSize: 13,
    minHeight: 72,
    textAlignVertical: 'top',
  },
  sendMsgBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  sendMsgBtnText: { color: '#000000', fontSize: 13, ...makeFontStyle('900') },
  resolveForm: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 12,
    gap: 8,
  },
  fieldSubLabel: { color: '#475569', fontSize: 12, marginTop: 4 },
  inputCompact: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#0F172A',
    fontSize: 13,
  },
  resolveBtnRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  rejectCaseBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  rejectCaseText: { color: '#0F172A', fontSize: 13, ...makeFontStyle('700') },
  resolveCaseBtn: {
    flex: 1.5,
    backgroundColor: '#22C55E',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  resolveCaseText: { color: '#000000', fontSize: 13, ...makeFontStyle('900') },
  catChipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4, marginBottom: 6 },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  catChipActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  catChipText: { color: '#334155', fontSize: 11 },
});
