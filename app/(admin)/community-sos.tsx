import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import {
  CommunityService,
  type AdminCommunityProviderRow,
} from '../../src/services/communityService';
import {
  SosService,
  type SosIncidentRecord,
  type SosTrackPoint,
} from '../../src/services/sosService';
import { AdminManagementService } from '../../src/services/adminManagementService';
import { AdminNotificationService } from '../../src/services/adminNotificationService';
import { SosEvidencePrintModal } from '../../src/components/SosEvidencePrintModal';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { SafeRemoteImage } from '../../src/components/SafeRemoteImage';
import { getCommunityCategoryMeta } from '../../src/utils/communityServiceRules';
import { launchGoogleMapsGpsNavigation } from '../../src/utils/navigationHelper';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { showAlert } from '../../src/utils/alert';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';

/**
 * DUMRI BACK — Community Services KYC & Smart Staged SOS Oversight
 * (Rules 7, 16A, 17, 24, 38, 43, 46: monitor, approve + auto-purge ID photo, ban violators, export PDF).
 */
export default function AdminCommunitySosOversightScreen() {
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ tab?: string }>();
  const { adminAccess } = useAuth();
  const bottomPad = useSafeSheetPadding(20);
  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const canVerify = AdminManagementService.hasCapability(adminAccess, 'verify_entities');
  const canComplaints = AdminManagementService.hasCapability(adminAccess, 'handle_complaints');

  const canManageSos = canComplaints || isSuperAdmin;
  const hasAnyAccess = canVerify || canManageSos;
  const initialTabParam = Array.isArray(routeParams.tab) ? routeParams.tab[0] : routeParams.tab;
  const [activeTab, setActiveTab] = useState<'providers' | 'sos'>(
    initialTabParam === 'sos' && canManageSos ? 'sos' : canVerify ? 'providers' : 'sos'
  );
  const [providerFilter, setProviderFilter] = useState<string>('pending');
  const [providers, setProviders] = useState<AdminCommunityProviderRow[]>([]);
  const [unfilteredPendingCount, setUnfilteredPendingCount] = useState<number>(0);
  const [incidents, setIncidents] = useState<SosIncidentRecord[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const signedUrlsRef = useRef<Record<string, string>>({});
  const cacheSignedUrl = useCallback((path: string, url: string) => {
    signedUrlsRef.current[path] = url;
    setSignedUrls((prev) => (prev[path] === url ? prev : { ...prev, [path]: url }));
  }, []);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [previewPhotoTitle, setPreviewPhotoTitle] = useState<string>('🖼️ ภาพหลักฐานเอกสาร / จุดเกิดเหตุ');
  const [rejectModalProvider, setRejectModalProvider] = useState<AdminCommunityProviderRow | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const busySosActionRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const raw = Array.isArray(routeParams.tab) ? routeParams.tab[0] : routeParams.tab;
    if (raw === 'sos' && canManageSos) setActiveTab('sos');
    else if (raw === 'providers' && canVerify) setActiveTab('providers');
  }, [routeParams.tab, canManageSos, canVerify]);

  // Rule 43 Print Evidence Modal
  const [printIncident, setPrintIncident] = useState<SosIncidentRecord | null>(null);
  const [printTracks, setPrintTracks] = useState<SosTrackPoint[]>([]);

  const loadData = useCallback(async () => {
    if (!hasAnyAccess || adminAccess?.sub_role === 'investor') {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [provList, pendingAllList, sosList] = await Promise.all([
        canVerify ? CommunityService.adminListProviders(providerFilter).catch(() => []) : Promise.resolve([]),
        canVerify && providerFilter !== 'pending' && providerFilter !== 'all'
          ? CommunityService.adminListProviders('pending').catch(() => [])
          : Promise.resolve(null),
        canComplaints || isSuperAdmin ? SosService.adminListIncidents('all').catch(() => []) : Promise.resolve([]),
      ]);
      setProviders(provList);
      if (pendingAllList) {
        setUnfilteredPendingCount(pendingAllList.length);
      } else {
        setUnfilteredPendingCount(provList.filter((p) => p.verification_status === 'pending').length);
      }
      setIncidents(sosList);

      for (const p of provList) {
        if (p.id_card_photo_path && !signedUrlsRef.current[p.id_card_photo_path]) {
          CommunityService.getSignedMediaUrl('kyc-documents', p.id_card_photo_path)
            .then((u) => {
              if (u) cacheSignedUrl(p.id_card_photo_path!, u);
            })
            .catch(() => {});
        }
        if (p.selfie_photo_path && !signedUrlsRef.current[p.selfie_photo_path]) {
          CommunityService.getSignedMediaUrl('community-sos-media', p.selfie_photo_path)
            .then((u) => {
              if (u) cacheSignedUrl(p.selfie_photo_path!, u);
            })
            .catch(() => {});
        }
        if (p.training_cert_path && !signedUrlsRef.current[p.training_cert_path]) {
          CommunityService.getSignedMediaUrl('community-sos-media', p.training_cert_path)
            .then((u) => {
              if (u) cacheSignedUrl(p.training_cert_path!, u);
            })
            .catch(() => {});
        }
      }
      for (const inc of sosList) {
        if (inc.photo_path && !signedUrlsRef.current[inc.photo_path]) {
          if (/^https?:\/\//i.test(inc.photo_path)) {
            cacheSignedUrl(inc.photo_path!, inc.photo_path!);
          } else {
            CommunityService.getSignedMediaUrl('community-sos-media', inc.photo_path)
              .then((u) => {
                if (u) cacheSignedUrl(inc.photo_path!, u);
              })
              .catch(() => {});
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [hasAnyAccess, adminAccess?.sub_role, canVerify, canComplaints, isSuperAdmin, providerFilter, cacheSignedUrl]);

  useEffect(() => {
    if (adminAccess?.sub_role === 'investor') {
      router.replace('/(admin)/investor' as any);
      return;
    }
    if (!hasAnyAccess) {
      setLoading(false);
      return;
    }
    if (adminAccess && activeTab === 'sos' && canManageSos) {
      void AdminNotificationService.markTypesAsReadForAdmin(adminAccess, ['sos_incident']);
    }
    loadData();
  }, [adminAccess, activeTab, canManageSos, hasAnyAccess, loadData, router]);

  const handleReviewProvider = async (
    providerId: number,
    decision: 'approve' | 'reject' | 'ban_deposit',
    reason: string = ''
  ) => {
    try {
      setBusyId(providerId);
      const res = await CommunityService.adminReviewProvider(providerId, decision, reason);
      await loadData();
      showAlert(
        decision === 'approve'
          ? 'อนุมัติเรียบร้อย (กฎ 16A)'
          : decision === 'ban_deposit'
          ? 'ลบบัญชี/แบนถาวรผู้เก็บมัดจำแล้ว'
          : 'ส่งกลับแก้ไขเรียบร้อย',
        res.deletedPhotoPath
          ? 'ระบบได้ลบรูปบัตรประชาชนออกจากคลังทันทีหลังอนุมัติ เหลือเฉพาะค่า Hash เลข 13 หลักแล้ว'
          : 'อัปเดตสถานะในระบบแล้ว'
      );
    } catch (err: any) {
      showAlert('ดำเนินการไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenEvidenceModal = async (inc: SosIncidentRecord) => {
    try {
      const detail = await SosService.getIncidentDetail(inc.id);
      setPrintTracks(detail.tracks || []);
      setPrintIncident(detail.incident);
    } catch {
      setPrintTracks([]);
      setPrintIncident(inc);
    }
  };

  const handleSosResponderAction = async (
    inc: SosIncidentRecord,
    action: 'accept' | 'arrive' | 'resolve'
  ) => {
    if (busySosActionRef.current.has(inc.id)) return;
    busySosActionRef.current.add(inc.id);
    try {
      setBusyId(inc.id);
      await SosService.responderAction(inc.id, action);
      await loadData();
      showAlert(
        action === 'accept'
          ? '🚑 รับเคส SOS เรียบร้อย'
          : action === 'arrive'
          ? '📍 บันทึกถึงที่เกิดเหตุแล้ว'
          : '✅ ปิดเคส SOS สำเร็จ',
        `อัปเดตสถานะเคส ${inc.incident_code} และแจ้งเตือนผู้แจ้งเหตุแล้ว`
      );
    } catch (err: any) {
      showAlert('ดำเนินการไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      busySosActionRef.current.delete(inc.id);
      setBusyId(null);
    }
  };

  const handleFlagFalseAlarmBan = async (inc: SosIncidentRecord) => {
    if (busySosActionRef.current.has(inc.id)) return;
    busySosActionRef.current.add(inc.id);
    try {
      setBusyId(inc.id);
      await SosService.adminFlagFalseAlarmBan(inc.id);
      await loadData();
      showAlert(
        'บันทึกแบนและล็อกหลักฐานแล้ว (กฎ 43)',
        'แบนเบอร์และ Device ID ของผู้แจ้งเหตุเท็จ และเปิด Legal Hold เก็บหลักฐานถาวรแล้ว'
      );
    } catch (err: any) {
      showAlert('ดำเนินการไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      busySosActionRef.current.delete(inc.id);
      setBusyId(null);
    }
  };

  const handlePurgeExpiredPdpa = async () => {
    try {
      const deletedCount = await SosService.adminPurgeExpiredPdpa();
      await loadData();
      showAlert('ล้างข้อมูลตามรอบ PDPA 90 วันสำเร็จ', `ลบเคสปกติที่ครบกำหนด 90 วันแล้วจำนวน ${deletedCount} รายการ`);
    } catch (err: any) {
      showAlert('ไม่สามารถล้างข้อมูลได้', err?.message || 'เฉพาะ Super Admin เท่านั้น');
    }
  };

  const pendingCount = unfilteredPendingCount;
  const openSosCount = incidents.filter((s) => ['open', 'accepted', 'arrived'].includes(s.status)).length;
  const falseAlarmCount = incidents.filter((s) => s.status === 'false_alarm').length;
  const avgRespList = incidents.map((s) => s.response_seconds).filter((n): n is number => typeof n === 'number');
  const avgRespSec = avgRespList.length
    ? Math.round(avgRespList.reduce((a, b) => a + b, 0) / avgRespList.length)
    : 0;

  if (adminAccess?.sub_role === 'investor') return null;

  if (!hasAnyAccess) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace(getDefaultAdminRoute(adminAccess) as any);
              }
            }}
            activeOpacity={0.75}
          >
            <Text style={styles.backText}>←</Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>ศูนย์กำกับบริการชุมชน & SOS</Text>
          </View>
        </View>
        <View style={[styles.centerBox, { padding: 24 }]}>
          <Text style={{ fontSize: 36, marginBottom: 10 }}>🔒</Text>
          <Text style={[styles.cardTitle, { textAlign: 'center', marginBottom: 6 }]}>
            ไม่มีสิทธิ์เข้าถึงหน้านี้
          </Text>
          <Text style={[styles.emptyText, { textAlign: 'center' }]}>
            ต้องได้รับสิทธิ์ตรวจสอบ KYC (verify_entities) หรือจัดการเหตุร้องเรียน/SOS (handle_complaints) จาก Super Admin เท่านั้น
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace(
                (isSuperAdmin ? '/(admin)/settings' : getDefaultAdminRoute(adminAccess)) as any
              );
            }
          }}
          activeOpacity={0.75}
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>ศูนย์กำกับบริการชุมชน & SOS</Text>
          <Text style={styles.headerSub}>ตรวจ KYC ลบบัตร 16A • นอมินี 200ม. • หลักฐาน SOS 90 วัน</Text>
        </View>
        <TouchableOpacity style={styles.refreshBtn} onPress={loadData}>
          <WhiteRefreshIcon size={18} color="#0F172A" />
        </TouchableOpacity>
      </View>

      {/* Primary Tabs (gated by capability) */}
      <View style={styles.tabRow}>
        {canVerify && (
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'providers' && styles.tabBtnActive]}
            onPress={() => setActiveTab('providers')}
          >
            <Text style={[styles.tabText, activeTab === 'providers' && styles.tabTextActive]}>
              🛡️ ช่าง & อาสากู้ชีพ ({pendingCount})
            </Text>
          </TouchableOpacity>
        )}
        {canManageSos && (
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'sos' && styles.tabBtnActive]}
            onPress={() => setActiveTab('sos')}
          >
            <Text style={[styles.tabText, activeTab === 'sos' && styles.tabTextActive]}>
              🚑 เฝ้าดู SOS & หลักฐาน ({incidents.length})
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPad }]}
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#FACC15" />
          </View>
        ) : activeTab === 'providers' ? (
          <>
            {/* Compact Status Filter Dropdown (Rule #53: 5 options -> vertical dropdown) */}
            <View style={{ marginBottom: 12 }}>
              <CompactSelectDropdown
                label="กรองสถานะผู้สมัครบริการชุมชน & อาสา"
                title="เลือกสถานะผู้สมัคร"
                value={providerFilter}
                options={[
                  { value: 'pending', label: '⏳ รอตรวจสอบ (Pending)' },
                  { value: 'rejected', label: '⚠️ รอแก้ไขเอกสาร (Needs Revision)' },
                  { value: 'approved', label: '✅ อนุมัติแล้ว (Approved)' },
                  { value: 'banned_deposit_violation', label: '⛔ แบนเก็บมัดจำ (Banned)' },
                  { value: 'all', label: '📋 ทั้งหมด (All)' },
                ]}
                onSelect={(v) => setProviderFilter(String(v))}
              />
            </View>

            {providers.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>ยังไม่มีรายการในหมวด "{providerFilter}"</Text>
              </View>
            ) : (
              providers.map((item) => (
                <View key={item.id} style={styles.card}>
                  <View style={styles.cardTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle}>{item.display_name}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        <Text style={styles.cardSub}>
                          {item.provider_kind} • {getCommunityCategoryMeta(item.category).shortLabelTh} • {item.phone || '-'}
                        </Text>
                        {item.phone ? (
                          <TouchableOpacity
                            style={{
                              backgroundColor: '#E0F2FE',
                              borderWidth: 1,
                              borderColor: '#7DD3FC',
                              borderRadius: 999,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                            }}
                            onPress={() =>
                              void callPhoneNumber(
                                item.phone,
                                item.display_name || 'ผู้ให้บริการชุมชน'
                              )
                            }
                            activeOpacity={0.8}
                          >
                            <Text style={{ fontSize: 11, color: '#0369A1', ...makeFontStyle('800') }}>
                              📞 โทร
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                    <View style={styles.statusChip}>
                      <Text style={styles.statusChipText}>{item.verification_status}</Text>
                    </View>
                  </View>

                  <Text style={styles.cardAddr}>📍 {item.base_address_text}</Text>
                  <View style={styles.badgeRow}>
                    {item.reused_rider_kyc && (
                      <Text style={styles.greenBadge}>✅ ใช้ KYC ไรเดอร์เดิม (ข้อ 5)</Text>
                    )}
                    {item.nominee_flagged && (
                      <Text style={styles.redBadge}>🚨 นอมินี {"<"} 200 ม.: {item.nominee_flag_note}</Text>
                    )}
                    {item.deposit_reports_count > 0 && (
                      <Text style={styles.redBadge}>🚨 ถูกร้องเรียนเก็บมัดจำ ({item.deposit_reports_count} ครั้ง)</Text>
                    )}
                  </View>

                  <View style={styles.previewRow}>
                    {item.id_card_photo_path && signedUrls[item.id_card_photo_path] ? (
                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() => {
                          setPreviewPhotoTitle(`🪪 บัตรประชาชน — ${item.display_name}`);
                          setPreviewPhotoUrl(signedUrls[item.id_card_photo_path!]);
                        }}
                      >
                        <SafeRemoteImage uri={signedUrls[item.id_card_photo_path]} style={styles.docThumb} />
                      </TouchableOpacity>
                    ) : null}
                    {item.selfie_photo_path && signedUrls[item.selfie_photo_path] ? (
                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() => {
                          setPreviewPhotoTitle(`🤳 ภาพถ่ายเซลฟี่ยืนยันตัวตน — ${item.display_name}`);
                          setPreviewPhotoUrl(signedUrls[item.selfie_photo_path!]);
                        }}
                      >
                        <SafeRemoteImage uri={signedUrls[item.selfie_photo_path]} style={styles.docThumb} />
                      </TouchableOpacity>
                    ) : null}
                    {item.training_cert_path && signedUrls[item.training_cert_path] ? (
                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() => {
                          setPreviewPhotoTitle(`📜 ใบรับรอง/ใบอบรม — ${item.display_name}`);
                          setPreviewPhotoUrl(signedUrls[item.training_cert_path!]);
                        }}
                      >
                        <SafeRemoteImage uri={signedUrls[item.training_cert_path]} style={styles.docThumb} />
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  <View style={styles.actionRow}>
                    {canVerify && item.verification_status !== 'approved' && (
                      <TouchableOpacity
                        style={styles.approveBtn}
                        onPress={() => {
                          showAlert(
                            'ยืนยันอนุมัติ + ลบรูปบัตรประชาชน',
                            `ต้องการอนุมัติ "${item.display_name}" และลบรูปบัตรประชาชนออกจากคลังถาวรตามกฎ 16A ใช่หรือไม่?`,
                            [
                              { text: 'ยกเลิก', style: 'cancel' },
                              {
                                text: 'ยืนยันอนุมัติ',
                                onPress: () => handleReviewProvider(item.id, 'approve'),
                              },
                            ]
                          );
                        }}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.approveBtnText}>✅ อนุมัติ + ลบรูปบัตร 16A</Text>
                      </TouchableOpacity>
                    )}
                    {canVerify && ['pending', 'rejected'].includes(item.verification_status) && (
                      <TouchableOpacity
                        style={styles.rejectBtn}
                        onPress={() => {
                          setRejectReasonInput(item.rejection_reason || '');
                          setRejectModalProvider(item);
                        }}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.rejectBtnText}>
                          {item.verification_status === 'rejected' ? '✏️ แก้ไขเหตุผล' : 'ขอให้แก้ไข'}
                        </Text>
                      </TouchableOpacity>
                    )}
                    {canVerify && item.verification_status !== 'banned_deposit_violation' && (
                      <TouchableOpacity
                        style={styles.banBtn}
                        onPress={() => {
                          showAlert(
                            'ยืนยันแบนถาวรผู้เก็บมัดจำ',
                            `ต้องการแบนถาวร "${item.display_name}" กรณีละเมิดห้ามเก็บมัดจำใช่หรือไม่?`,
                            [
                              { text: 'ยกเลิก', style: 'cancel' },
                              {
                                text: 'ยืนยันแบนถาวร',
                                style: 'destructive',
                                onPress: () => handleReviewProvider(item.id, 'ban_deposit'),
                              },
                            ]
                          );
                        }}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.banBtnText}>⛔ แบนมัดจำ</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              ))
            )}
          </>
        ) : (
          <>
            {/* Morning Oversight Summary (3 key KPIs + false alarm) */}
            <View style={styles.kpiGrid}>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiNum}>{incidents.length}</Text>
                <Text style={styles.kpiLbl}>เคสทั้งหมด</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={[styles.kpiNum, { color: '#DC2626' }]}>{openSosCount}</Text>
                <Text style={styles.kpiLbl}>กำลังดำเนินการ</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiNum}>{avgRespSec}s</Text>
                <Text style={styles.kpiLbl}>เวลาถึงจุดเหตุเฉลี่ย</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={[styles.kpiNum, { color: '#D97706' }]}>{falseAlarmCount}</Text>
                <Text style={styles.kpiLbl}>False Alarm</Text>
              </View>
            </View>

            {isSuperAdmin && (
              <TouchableOpacity
                style={styles.pdpaBtn}
                onPress={() => {
                  showAlert(
                    'ยืนยันล้างข้อมูล PDPA 90 วัน',
                    'ระบบจะลบเคส SOS ปกติที่ครบกำหนด 90 วันออกถาวร (เว้นเคสที่ติด Legal Hold) ยืนยันดำเนินการใช่หรือไม่?',
                    [
                      { text: 'ยกเลิก', style: 'cancel' },
                      {
                        text: 'ยืนยันล้างข้อมูล',
                        style: 'destructive',
                        onPress: () => handlePurgeExpiredPdpa(),
                      },
                    ]
                  );
                }}
              >
                <Text style={styles.pdpaBtnText}>
                  🧹 ล้างเคสปกติที่ครบกำหนด PDPA 90 วัน (เว้นเคส Legal Hold)
                </Text>
              </TouchableOpacity>
            )}

            {incidents.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>ยังไม่มีบันทึกการแจ้งเหตุ SOS ในระบบจริง</Text>
              </View>
            ) : (
              incidents.map((inc) => (
                <View key={inc.id} style={styles.card}>
                  <View style={styles.cardTop}>
                    <Text style={styles.cardTitle}>🆘 {inc.incident_code}</Text>
                    <Text style={styles.statusChipText}>
                      {inc.status} • {inc.legal_hold ? '🔒 Legal Hold' : '90d PDPA'}
                    </Text>
                  </View>
                  <Text style={styles.cardSub}>
                    AI: {inc.ai_severity} ({inc.ai_triage_status}) • พื้นที่: {inc.address_text || '-'}
                  </Text>
                  <Text style={styles.cardAddr}>
                    เวลาแจ้ง: {new Date(inc.created_at).toLocaleString('th-TH')}
                    {inc.response_seconds !== null ? ` • ถึงที่เกิดเหตุใน ${inc.response_seconds} วินาที` : ''}
                  </Text>
                  <Text style={styles.cardAddr}>
                    📍 พิกัด GPS สด: {Number(inc.lat || 0).toFixed(6)}, {Number(inc.lng || 0).toFixed(6)}
                  </Text>
                  <View style={styles.actionRow}>
                    <TouchableOpacity
                      style={[styles.pdfBtn, { backgroundColor: '#1D4ED8' }]}
                      onPress={async () => {
                        const fresh = await SosService.resolveLatestIncidentNavPoint(inc);
                        setIncidents((prev) =>
                          prev.map((row) =>
                            row.id === inc.id
                              ? { ...row, lat: fresh.lat, lng: fresh.lng, address_text: fresh.addressText || row.address_text }
                              : row
                          )
                        );
                        await launchGoogleMapsGpsNavigation(
                          {
                            lat: fresh.lat,
                            lng: fresh.lng,
                            name: `จุดเกิดเหตุ ${inc.incident_code}`,
                            address: fresh.addressText,
                          },
                          null,
                          'car'
                        );
                      }}
                    >
                      <Text style={[styles.pdfBtnText, { color: '#FFFFFF' }]}>🗺️ นำทาง Google Maps</Text>
                    </TouchableOpacity>
                    {inc.reporter_phone ? (
                      <TouchableOpacity
                        style={[styles.rejectBtn, { backgroundColor: '#DBEAFE' }]}
                        onPress={() => callPhoneNumber(inc.reporter_phone, 'ผู้แจ้งเหตุ SOS')}
                      >
                        <Text style={[styles.rejectBtnText, { color: '#1E3A8A' }]}>📞 โทรผู้แจ้ง</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  {inc.admin_alerted_timeout_at && (
                    <Text style={styles.redBadge}>⏱️ เกิน 2 นาที ขยายรัศมีค้นหาเป็น 30 กม. แล้ว</Text>
                  )}

                  {inc.photo_path && signedUrls[inc.photo_path] ? (
                    <TouchableOpacity
                      onPress={() => {
                        setPreviewPhotoTitle(`🖼️ ภาพหลักฐานจุดเกิดเหตุ SOS (${inc.incident_code})`);
                        setPreviewPhotoUrl(signedUrls[inc.photo_path!]);
                      }}
                      activeOpacity={0.85}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 }}
                    >
                      <SafeRemoteImage
                        uri={signedUrls[inc.photo_path]}
                        style={styles.docThumb}
                      />
                      <Text style={{ fontSize: 12, color: '#2563EB', fontWeight: '700' }}>
                        🖼️ แตะเพื่อดูภาพหลักฐานจุดเกิดเหตุเต็มจอ
                      </Text>
                    </TouchableOpacity>
                  ) : null}

                  {canManageSos && inc.status === 'open' && (
                    <View style={styles.actionRow}>
                      <TouchableOpacity
                        style={[styles.approveBtn, { flex: 1, backgroundColor: '#15803D', opacity: busyId === inc.id ? 0.6 : 1 }]}
                        disabled={busyId === inc.id}
                        onPress={() => handleSosResponderAction(inc, 'resolve')}
                      >
                        <Text style={styles.approveBtnText}>✅ ปิดเคสช่วยเหลือแล้ว (แอดมินกำกับ)</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {canManageSos && ['accepted', 'arrived'].includes(inc.status) && (
                    <View style={styles.actionRow}>
                      <TouchableOpacity
                        style={[styles.approveBtn, { backgroundColor: '#15803D' }]}
                        disabled={busyId === inc.id}
                        onPress={() => handleSosResponderAction(inc, 'resolve')}
                      >
                        <Text style={styles.approveBtnText}>✅ ปิดเคสช่วยเหลือแล้ว (แอดมินกำกับ)</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  <View style={styles.actionRow}>
                    <TouchableOpacity
                      style={styles.pdfBtn}
                      onPress={() => handleOpenEvidenceModal(inc)}
                    >
                      <Text style={styles.pdfBtnText}>📄 Export หลักฐาน PDF</Text>
                    </TouchableOpacity>
                    {canManageSos && inc.status !== 'false_alarm' && (
                      <TouchableOpacity
                        style={styles.banBtn}
                        onPress={() => {
                          showAlert(
                            'ยืนยันแบนเหตุเท็จ + Legal Hold',
                            `ต้องการแบนเบอร์และ Device ID ของเคส ${inc.incident_code} พร้อมล็อกหลักฐานถาวรใช่หรือไม่?`,
                            [
                              { text: 'ยกเลิก', style: 'cancel' },
                              {
                                text: 'ยืนยันแบน + Hold',
                                style: 'destructive',
                                onPress: () => handleFlagFalseAlarmBan(inc),
                              },
                            ]
                          );
                        }}
                        disabled={busyId === inc.id}
                      >
                        <Text style={styles.banBtnText}>⛔ แบนเหตุเท็จ + Hold</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              ))
            )}
          </>
        )}
      </ScrollView>

      <SosEvidencePrintModal
        visible={Boolean(printIncident)}
        onClose={() => setPrintIncident(null)}
        incident={printIncident}
        tracks={printTracks}
      />

      {/* Fullscreen SOS Scene Photo Modal */}
      <Modal
        visible={Boolean(previewPhotoUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewPhotoUrl(null)}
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
            <Text style={{ fontSize: 15, fontWeight: '800', color: '#0F172A' }}>
              {previewPhotoTitle}
            </Text>
            {previewPhotoUrl ? (
              <Image
                source={{ uri: previewPhotoUrl }}
                style={{ width: '100%', height: 360, borderRadius: 10, backgroundColor: '#F1F5F9' }}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              onPress={() => setPreviewPhotoUrl(null)}
              style={{ backgroundColor: '#0F172A', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ปิดภาพ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Provider KYC Revision Reason Modal */}
      <Modal
        visible={Boolean(rejectModalProvider)}
        transparent
        animationType="fade"
        onRequestClose={() => setRejectModalProvider(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15,23,42,0.7)',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 16, gap: 10 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: '#0F172A' }}>
              📝 ขอให้แก้ไขข้อมูล — {rejectModalProvider?.display_name || ''}
            </Text>
            <View style={{ gap: 6 }}>
              {[
                'รูปถ่ายบัตรประชาชนไม่ชัดเจน กรุณาถ่ายใหม่อีกครั้ง',
                'รูปถ่ายเซลฟี่ยืนยันตัวตนไม่ชัดเจน กรุณาถ่ายในที่สว่าง',
                'กรุณาแนบใบรับรองการอบรมสำหรับหมวดงานที่เลือก',
                'ที่อยู่จุดประจำการไม่ชัดเจน กรุณาปักหมุดและระบุตำบล/อำเภอให้ครบถ้วน',
              ].map((presetText) => (
                <TouchableOpacity
                  key={presetText}
                  onPress={() => setRejectReasonInput(presetText)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: rejectReasonInput === presetText ? '#0F172A' : '#E2E8F0',
                    backgroundColor: rejectReasonInput === presetText ? '#FEF9C3' : '#F8FAFC',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#0F172A' }}>{presetText}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: '#CBD5E1',
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 13.5,
                color: '#0F172A',
                minHeight: 72,
                textAlignVertical: 'top',
              }}
              multiline
              placeholder="เช่น รูปบัตรประชาชนไม่ชัดเจน หรือกรุณาแนบใบรับรองการอบรมเพิ่มเติม..."
              placeholderTextColor="#94A3B8"
              value={rejectReasonInput}
              onChangeText={setRejectReasonInput}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setRejectModalProvider(null)}
                style={{
                  flex: 1,
                  backgroundColor: '#F1F5F9',
                  paddingVertical: 11,
                  borderRadius: 10,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: '#334155', fontWeight: '700' }}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={async () => {
                  if (!rejectModalProvider) return;
                  const reason =
                    rejectReasonInput.trim() ||
                    'กรุณาตรวจสอบความชัดเจนของรูปถ่ายเอกสาร KYC และข้อมูลจุดประจำการแล้วส่งใหม่อีกครั้ง';
                  const targetId = rejectModalProvider.id;
                  setRejectModalProvider(null);
                  setRejectReasonInput('');
                  await handleReviewProvider(targetId, 'reject', reason);
                }}
                style={{
                  flex: 1.4,
                  backgroundColor: '#0F172A',
                  paddingVertical: 11,
                  borderRadius: 10,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: '#FACC15', fontWeight: '800' }}>ยืนยันส่งกลับแก้ไข</Text>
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
  headerTitle: { fontSize: 15.5, color: '#0F172A', ...makeFontStyle('900') },
  headerSub: { fontSize: 11.5, color: '#64748B', ...makeFontStyle('500') },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabBtn: { flex: 1, paddingVertical: 9, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center' },
  tabBtnActive: { backgroundColor: '#0F172A' },
  tabText: { fontSize: 12, color: '#475569', ...makeFontStyle('700') },
  tabTextActive: { color: '#FACC15', ...makeFontStyle('800') },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  centerBox: { paddingVertical: 40, alignItems: 'center' },
  filterRow: { flexDirection: 'row', gap: 6 },
  filterPill: { flex: 1, paddingVertical: 7, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center' },
  filterPillActive: { backgroundColor: '#FEF9C3', borderColor: '#FACC15' },
  filterText: { fontSize: 11.5, color: '#475569', ...makeFontStyle('700') },
  filterTextActive: { color: '#854D0E', ...makeFontStyle('800') },
  emptyCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 20, alignItems: 'center', borderWidth: 1, borderColor: '#E2E8F0' },
  emptyText: { fontSize: 13, color: '#64748B', ...makeFontStyle('600') },
  card: { backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 6 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 14.5, color: '#0F172A', ...makeFontStyle('800') },
  cardSub: { fontSize: 12, color: '#475569', ...makeFontStyle('600') },
  cardAddr: { fontSize: 12, color: '#334155', ...makeFontStyle('500') },
  statusChip: { backgroundColor: '#F1F5F9', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  statusChipText: { fontSize: 11, color: '#0F172A', ...makeFontStyle('700') },
  badgeRow: { gap: 4 },
  greenBadge: { fontSize: 11.5, color: '#15803D', ...makeFontStyle('700') },
  redBadge: { fontSize: 11.5, color: '#B91C1C', ...makeFontStyle('700') },
  previewRow: { flexDirection: 'row', gap: 8 },
  docThumb: { width: 90, height: 64, borderRadius: 8 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  approveBtn: { flex: 1.5, backgroundColor: '#16A34A', borderRadius: 10, paddingVertical: 9, alignItems: 'center' },
  approveBtnText: { fontSize: 12, color: '#FFFFFF', ...makeFontStyle('800') },
  rejectBtn: { flex: 1, backgroundColor: '#F1F5F9', borderRadius: 10, paddingVertical: 9, alignItems: 'center' },
  rejectBtnText: { fontSize: 12, color: '#334155', ...makeFontStyle('700') },
  banBtn: { flex: 1, backgroundColor: '#DC2626', borderRadius: 10, paddingVertical: 9, alignItems: 'center' },
  banBtnText: { fontSize: 12, color: '#FFFFFF', ...makeFontStyle('800') },
  pdfBtn: { flex: 1.2, backgroundColor: '#0F172A', borderRadius: 10, paddingVertical: 9, alignItems: 'center' },
  pdfBtnText: { fontSize: 12, color: '#FACC15', ...makeFontStyle('800') },
  kpiGrid: { flexDirection: 'row', gap: 6 },
  kpiBox: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', padding: 10, alignItems: 'center' },
  kpiNum: { fontSize: 18, color: '#0F172A', ...makeFontStyle('900') },
  kpiLbl: { fontSize: 10.5, color: '#64748B', textAlign: 'center', ...makeFontStyle('600') },
  pdpaBtn: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 12, padding: 11, alignItems: 'center' },
  pdpaBtnText: { fontSize: 12, color: '#1E40AF', ...makeFontStyle('800') },
});
