import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AdminManagementService } from '../services/adminManagementService';
import {
  PlatformSecurityGuard,
  normalizeThaiPhone,
  type ActingAdminContext,
  type BannedPhoneAuditEntry,
  type BannedPhoneRecord,
  type CashRestrictedPhoneRecord,
  type WarningPhoneRecord,
} from '../services/platformSecurityGuard';
import { showAlert } from '../utils/alert';
import { makeFontStyle } from '../theme/typography';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';

interface AdminBannedPhonesPanelProps {
  adminAccess: ActingAdminContext | null | undefined;
}

const UNBAN_PRESET_REASONS = [
  'ลูกค้าชี้แจงเหตุสุดวิสัยและยืนยันตัวตนแล้ว',
  'แบนผิดพลาด / สัญญาณโทรหรือ GPS คลาดเคลื่อน',
  'ลูกค้าชดเชยค่าเสียหายเรียบร้อยแล้ว',
];

export const AdminBannedPhonesPanel: React.FC<AdminBannedPhonesPanelProps> = ({
  adminAccess,
}) => {
  const sheetBottomPad = useSafeSheetPadding(18);
  const [bannedList, setBannedList] = useState<BannedPhoneRecord[]>([]);
  const [warningList, setWarningList] = useState<WarningPhoneRecord[]>([]);
  const [cashRestrictedList, setCashRestrictedList] = useState<CashRestrictedPhoneRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<BannedPhoneAuditEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const [managerVisible, setManagerVisible] = useState(false);
  const [activeTab, setActiveTab] = useState<'banned' | 'probation' | 'audit'>('banned');
  const [searchQuery, setSearchQuery] = useState('');

  // Unban confirmation modal state
  const [unbanTarget, setUnbanTarget] = useState<BannedPhoneRecord | null>(null);
  const [unbanReason, setUnbanReason] = useState('');
  const [requirePromptPayOnly, setRequirePromptPayOnly] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Manual ban form toggle inside modal
  const [showAddBanForm, setShowAddBanForm] = useState(false);
  const [manualBanPhone, setManualBanPhone] = useState('');
  const [manualBanOrderNo, setManualBanOrderNo] = useState('');
  const [manualBanReason, setManualBanReason] = useState('');

  const canManageBans = Boolean(
    adminAccess?.is_active &&
      adminAccess.sub_role !== 'investor' &&
      AdminManagementService.hasCapability(adminAccess as any, 'handle_complaints')
  );

  const loadAll = useCallback(async () => {
    if (!canManageBans) return;
    try {
      setLoading(true);
      const { banned, warnings, restricted, logs } =
        await PlatformSecurityGuard.getModerationDashboardSnapshot(50);
      setBannedList(banned);
      setWarningList(warnings);
      setCashRestrictedList(restricted);
      setAuditLogs(logs);
    } catch (err) {
      console.warn('Load banned phones warning:', err);
    } finally {
      setLoading(false);
    }
  }, [canManageBans]);

  useEffect(() => {
    if (!canManageBans) return;
    loadAll();
    const unsub = PlatformSecurityGuard.subscribeBannedPhones(() => {
      loadAll();
    });
    return unsub;
  }, [canManageBans, loadAll]);

  const filteredBanned = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bannedList;
    const normQ = normalizeThaiPhone(q);
    const digitsQ = q.replace(/[^0-9]/g, '');
    return bannedList.filter(
      (b) =>
        b.phone.toLowerCase().includes(q) ||
        (normQ.length >= 3 && b.normalizedPhone.includes(normQ)) ||
        (digitsQ.length >= 3 && b.normalizedPhone.includes(digitsQ)) ||
        b.orderNo.toLowerCase().includes(q) ||
        b.reason.toLowerCase().includes(q)
    );
  }, [bannedList, searchQuery]);

  const filteredWarning = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return warningList;
    const normQ = normalizeThaiPhone(q);
    const digitsQ = q.replace(/[^0-9]/g, '');
    return warningList.filter(
      (w) =>
        w.phone.toLowerCase().includes(q) ||
        (normQ.length >= 3 && w.normalizedPhone.includes(normQ)) ||
        (digitsQ.length >= 3 && w.normalizedPhone.includes(digitsQ)) ||
        w.orderNo.toLowerCase().includes(q) ||
        w.reason.toLowerCase().includes(q)
    );
  }, [warningList, searchQuery]);

  const filteredProbation = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cashRestrictedList;
    const normQ = normalizeThaiPhone(q);
    const digitsQ = q.replace(/[^0-9]/g, '');
    return cashRestrictedList.filter(
      (r) =>
        r.phone.toLowerCase().includes(q) ||
        (normQ.length >= 3 && r.normalizedPhone.includes(normQ)) ||
        (digitsQ.length >= 3 && r.normalizedPhone.includes(digitsQ)) ||
        r.reason.toLowerCase().includes(q)
    );
  }, [cashRestrictedList, searchQuery]);

  const openUnbanDialog = (record: BannedPhoneRecord) => {
    setUnbanTarget(record);
    setUnbanReason('');
    setRequirePromptPayOnly(true);
  };

  const handleConfirmUnban = async () => {
    if (!unbanTarget) return;
    if (unbanReason.trim().length < 3) {
      showAlert('กรุณาระบุเหตุผล', 'กรุณาระบุเหตุผลการปลดแบนอย่างน้อย 3 ตัวอักษรเพื่อบันทึกประวัติตรวจสอบ');
      return;
    }

    try {
      setSubmitting(true);
      const res = await PlatformSecurityGuard.unbanCustomerPhone({
        phone: unbanTarget.phone,
        reason: unbanReason.trim(),
        actingAdmin: adminAccess,
        requirePromptPayOnly,
      });
      setUnbanTarget(null);
      setUnbanReason('');
      await loadAll();
      showAlert(
        '🔓 ปลดแบนเบอร์โทรสำเร็จแล้ว',
        res.requirePromptPayOnly
          ? `ปลดแบนเบอร์ ${res.unbannedRecord.phone} เรียบร้อยแล้ว (ตั้งค่าบังคับจ่ายพร้อมเพย์ QR สำหรับอาหาร/ส่งของ เพื่อป้องกันเทงานเงินสดซ้ำ)`
          : `ปลดแบนเบอร์ ${res.unbannedRecord.phone} แบบเต็มรูปแบบเรียบร้อยแล้ว สามารถกลับมาใช้งานได้ตามปกติทันที`
      );
    } catch (err: any) {
      showAlert('ปลดแบนไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearCashRestriction = async (rec: CashRestrictedPhoneRecord) => {
    try {
      setSubmitting(true);
      await PlatformSecurityGuard.clearCashRestriction({
        phone: rec.phone,
        reason: 'แอดมินปลดล็อกสิทธิ์ชำระเงินสดคืนให้ตามปกติ',
        actingAdmin: adminAccess,
      });
      await loadAll();
      showAlert(
        'ปลดล็อกสิทธิ์เงินสดสำเร็จ',
        `เบอร์ ${rec.phone} สามารถเลือกชำระเงินสดได้ตามเงื่อนไขปกติแล้ว`
      );
    } catch (err: any) {
      showAlert('ดำเนินการไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualBan = async () => {
    if (!manualBanPhone.trim()) {
      showAlert('ข้อมูลไม่ครบ', 'กรุณากรอกเบอร์โทรศัพท์ที่ต้องการแบน');
      return;
    }
    if (manualBanReason.trim().length < 3) {
      showAlert('ข้อมูลไม่ครบ', 'กรุณาระบุเหตุผลการแบนอย่างน้อย 3 ตัวอักษร');
      return;
    }

    try {
      setSubmitting(true);
      await PlatformSecurityGuard.banCustomerPhone({
        phone: manualBanPhone.trim(),
        orderNo: manualBanOrderNo.trim() || 'ADMIN-MANUAL',
        reason: manualBanReason.trim(),
        actedByAdmin: adminAccess,
      });
      setManualBanPhone('');
      setManualBanOrderNo('');
      setManualBanReason('');
      setShowAddBanForm(false);
      await loadAll();
      showAlert('บันทึกการแบนเบอร์แล้ว', 'เบอร์โทรนี้ถูกเพิ่มเข้าสู่รายชื่อระงับการใช้งานทันที');
    } catch (err: any) {
      showAlert('ไม่สามารถแบนเบอร์ได้', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      setSubmitting(false);
    }
  };

  const formatDateTime = (iso?: string) => {
    if (!iso) return '-';
    try {
      const d = new Date(iso);
      return `${d.toLocaleDateString('th-TH', { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`;
    } catch {
      return iso;
    }
  };

  if (!canManageBans) return null;

  return (
    <>
      {/* Summary Card shown directly on Admin screen */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryTopRow}>
          <View style={styles.iconCircle}>
            <Text style={{ fontSize: 18 }}>🚫</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>จัดการเบอร์โทรถูกแบน & ปลดแบน</Text>
            <Text style={styles.cardSub}>
              แบนอัตโนมัติเมื่อลูกค้าไม่รับสินค้าติดต่อกันครบ 3 ครั้ง (แจ้งเตือน 1/3, 2/3, 3/3 • รับของสำเร็จคั่นกลางรีเซ็ตเป็น 0) • ส่วนการแบนโดยแอดมินมีผลทันทีและปลดแบนพร้อม Audit Log ได้
            </Text>
          </View>
        </View>

        {warningList.length > 0 && (
          <View style={styles.warningSummaryBar}>
            <Text style={styles.warningSummaryText}>
              ⚠️ เฝ้าระวังไม่รับสินค้า (1/3 – 2/3 ครั้งติดต่อกัน): {warningList.length} เบอร์
            </Text>
          </View>
        )}

        <View style={styles.metricsRow}>
          <View style={[styles.metricPill, { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2' }]}>
            <Text style={[styles.metricNum, { color: '#DC2626' }]}>{bannedList.length}</Text>
            <Text style={styles.metricLbl}>เบอร์กำลังถูกแบน</Text>
          </View>
          <View style={[styles.metricPill, { borderColor: '#FDE047', backgroundColor: '#FEFCE8' }]}>
            <Text style={[styles.metricNum, { color: '#B45309' }]}>{cashRestrictedList.length}</Text>
            <Text style={styles.metricLbl}>ปลดแบน (บังคับ QR)</Text>
          </View>
          <TouchableOpacity
            style={styles.manageBtn}
            onPress={() => {
              loadAll();
              setManagerVisible(true);
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.manageBtnText}>🔓 จัดการ / ปลดแบน</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Main Banned Phone Manager Modal */}
      <Modal
        visible={managerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (unbanTarget) {
            setUnbanTarget(null);
            return;
          }
          setManagerVisible(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>🚫 จัดการเบอร์ถูกแบน & ปลดแบน</Text>
                <Text style={styles.modalSubtitle}>
                  แอดมินผู้ดำเนินการ: {adminAccess?.full_name || 'Admin'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.closeBtn}
                onPress={() => setManagerVisible(false)}
              >
                <Text style={styles.closeBtnText}>✕ ปิด</Text>
              </TouchableOpacity>
            </View>

            {/* Tabs */}
            <View style={styles.tabRow}>
              <TouchableOpacity
                style={[styles.tabPill, activeTab === 'banned' && styles.tabPillActive]}
                onPress={() => setActiveTab('banned')}
              >
                <Text style={[styles.tabText, activeTab === 'banned' && styles.tabTextActive]}>
                  🚫 ถูกแบน ({bannedList.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabPill, activeTab === 'probation' && styles.tabPillActive]}
                onPress={() => setActiveTab('probation')}
              >
                <Text style={[styles.tabText, activeTab === 'probation' && styles.tabTextActive]}>
                  🔒 บังคับ QR ({cashRestrictedList.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabPill, activeTab === 'audit' && styles.tabPillActive]}
                onPress={() => setActiveTab('audit')}
              >
                <Text style={[styles.tabText, activeTab === 'audit' && styles.tabTextActive]}>
                  📜 ประวัติ ({auditLogs.length})
                </Text>
              </TouchableOpacity>
            </View>

            {/* Search & Add Manual Ban */}
            {activeTab !== 'audit' && (
              <View style={styles.toolbarRow}>
                <TextInput
                  style={styles.searchInput}
                  placeholder="ค้นหาเบอร์โทร หรือเลขออเดอร์..."
                  placeholderTextColor="#94A3B8"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
                {activeTab === 'banned' && (
                  <TouchableOpacity
                    style={styles.addBanToggleBtn}
                    onPress={() => setShowAddBanForm((v) => !v)}
                  >
                    <Text style={styles.addBanToggleText}>
                      {showAddBanForm ? 'ปิดฟอร์ม' : '+ แบนเพิ่ม'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Manual Ban Inline Form */}
            {showAddBanForm && activeTab === 'banned' && (
              <View style={styles.addBanBox}>
                <Text style={styles.addBanHeading}>เพิ่มเบอร์ระงับการใช้งานด้วยตนเอง</Text>
                <TextInput
                  style={styles.formInput}
                  placeholder="เบอร์โทร เช่น 06x / 08x / 09x หรือ 042-xxx-xxx"
                  placeholderTextColor="#94A3B8"
                  keyboardType="phone-pad"
                  value={manualBanPhone}
                  onChangeText={setManualBanPhone}
                />
                <TextInput
                  style={styles.formInput}
                  placeholder="เลขออเดอร์อ้างอิง (ถ้ามี)"
                  placeholderTextColor="#94A3B8"
                  value={manualBanOrderNo}
                  onChangeText={setManualBanOrderNo}
                />
                <TextInput
                  style={styles.formInput}
                  placeholder="เหตุผลการแบน (บังคับอย่างน้อย 3 ตัวอักษร)"
                  placeholderTextColor="#94A3B8"
                  value={manualBanReason}
                  onChangeText={setManualBanReason}
                />
                <TouchableOpacity
                  style={styles.confirmBanBtn}
                  onPress={handleManualBan}
                  disabled={submitting}
                >
                  <Text style={styles.confirmBanBtnText}>🚫 ยืนยันแบนเบอร์นี้</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Content List */}
            <ScrollView style={styles.listScroll} contentContainerStyle={{ paddingBottom: 24 }}>
              {loading ? (
                <ActivityIndicator size="small" color="#FACC15" style={{ marginTop: 24 }} />
              ) : activeTab === 'banned' ? (
                <>
                  <View style={styles.policyNoteBar}>
                    <Text style={styles.policyNoteText}>
                      ระบบแบนอัตโนมัติเมื่อไม่รับสินค้าติดต่อกันครบ 3 ครั้งเท่านั้น (แต่ละครั้งแจ้งเตือนลูกค้า 1/3, 2/3, 3/3 • หากรับของสำเร็จคั่นกลางรีเซ็ตเป็น 0) • แอดมินแบนเองมีผลทันที
                    </Text>
                  </View>

                  {filteredWarning.length > 0 && (
                    <View style={styles.warningSectionBox}>
                      <Text style={styles.warningSectionTitle}>
                        ⚠️ เฝ้าระวังไม่รับสินค้า (1/3 – 2/3 ครั้งติดต่อกัน) • {filteredWarning.length} เบอร์
                      </Text>
                      {filteredWarning.map((item) => (
                        <View key={`warn-${item.normalizedPhone}`} style={styles.warningRowCard}>
                          <View style={styles.phoneRowTop}>
                            <View style={{ flex: 1 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <Text style={styles.phoneNumberText}>📞 {item.phone}</Text>
                                <View style={styles.streakWarnBadge}>
                                  <Text style={styles.streakWarnBadgeText}>
                                    {Math.min(2, Math.max(1, item.consecutiveNoShows))}/3 ครั้งติดต่อกัน
                                  </Text>
                                </View>
                              </View>
                              <Text style={styles.metaText}>
                                ออเดอร์ #{item.orderNo || '-'} • ล่าสุด {formatDateTime(item.lastNoShowAt)}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.reasonText}>เหตุผล: {item.reason}</Text>
                        </View>
                      ))}
                    </View>
                  )}

                  {filteredBanned.length === 0 ? (
                    <View style={styles.emptyBox}>
                      <Text style={styles.emptyTitle}>ไม่มีเบอร์ที่กำลังถูกแบนอยู่</Text>
                      <Text style={styles.emptySub}>
                        เบอร์ลูกค้าที่โดนแบนอัตโนมัติเมื่อไม่รับสินค้าติดต่อกันครบ 3 ครั้ง หรือแบนโดยแอดมินจะแสดงที่นี่
                      </Text>
                    </View>
                  ) : (
                    filteredBanned.map((item) => (
                      <View key={item.normalizedPhone} style={styles.phoneRowCard}>
                        <View style={styles.phoneRowTop}>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <Text style={styles.phoneNumberText}>📞 {item.phone}</Text>
                              {(item.consecutiveNoShows || 0) > 0 && (
                                <View style={styles.streakBanBadge}>
                                  <Text style={styles.streakBanBadgeText}>
                                    ไม่รับติดต่อกัน {item.consecutiveNoShows}/3 ครั้ง
                                  </Text>
                                </View>
                              )}
                              {(item.banCount || 1) > 1 && (
                                <View style={styles.repeatBadge}>
                                  <Text style={styles.repeatBadgeText}>
                                    ⚠️ เคยโดนแบน {item.banCount} ครั้ง
                                  </Text>
                                </View>
                              )}
                            </View>
                            <Text style={styles.metaText}>
                              ออเดอร์ #{item.orderNo || '-'} • เมื่อ {formatDateTime(item.bannedAt)}
                            </Text>
                          </View>

                          <TouchableOpacity
                            style={styles.unbanBtn}
                            onPress={() => openUnbanDialog(item)}
                            activeOpacity={0.85}
                          >
                            <Text style={styles.unbanBtnText}>🔓 ปลดแบน</Text>
                          </TouchableOpacity>
                        </View>
                        <Text style={styles.reasonText}>เหตุผล: {item.reason}</Text>
                        <Text style={styles.actorText}>บันทึกโดย: {item.bannedBy || 'ระบบอัตโนมัติ'}</Text>
                      </View>
                    ))
                  )}
                </>
              ) : activeTab === 'probation' ? (
                filteredProbation.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyTitle}>ไม่มีเบอร์ที่ติดเงื่อนไขบังคับชำระ QR</Text>
                    <Text style={styles.emptySub}>
                      เบอร์ที่แอดมินปลดแบนแบบบังคับชำระพร้อมเพย์ QR เพื่อป้องกันเทงานเงินสดซ้ำจะแสดงที่นี่
                    </Text>
                  </View>
                ) : (
                  filteredProbation.map((rec) => (
                    <View key={rec.normalizedPhone} style={[styles.phoneRowCard, { borderColor: '#FDE047' }]}>
                      <View style={styles.phoneRowTop}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.phoneNumberText}>🔒 {rec.phone}</Text>
                          <Text style={styles.metaText}>
                            ปลดแบนเมื่อ {formatDateTime(rec.restrictedAt)} โดย {rec.actedByAdminName}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.unlockCashBtn}
                          onPress={() => handleClearCashRestriction(rec)}
                          disabled={submitting}
                        >
                          <Text style={styles.unlockCashBtnText}>ปลดล็อกเงินสด</Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.reasonText}>{rec.reason}</Text>
                    </View>
                  ))
                )
              ) : auditLogs.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>ยังไม่มีประวัติการแบน/ปลดแบน</Text>
                </View>
              ) : (
                auditLogs.map((log) => (
                  <View key={log.id} style={styles.auditRowCard}>
                    <View style={styles.auditRowTop}>
                      <Text
                        style={[
                          styles.auditActionBadge,
                          log.action === 'ban'
                            ? { backgroundColor: '#FEE2E2', color: '#B91C1C' }
                            : log.action === 'no_show_warning'
                            ? { backgroundColor: '#FEF3C7', color: '#B45309' }
                            : log.action === 'unban'
                            ? { backgroundColor: '#DCFCE7', color: '#15803D' }
                            : { backgroundColor: '#EFF6FF', color: '#1D4ED8' },
                        ]}
                      >
                        {log.action === 'ban'
                          ? '🚫 แบนเบอร์'
                          : log.action === 'no_show_warning'
                          ? '⚠️ เตือนไม่รับสินค้า'
                          : log.action === 'unban'
                          ? '🔓 ปลดแบน'
                          : '💵 ปลดล็อกเงินสด'}
                      </Text>
                      <Text style={styles.metaText}>{formatDateTime(log.actedAt)}</Text>
                    </View>
                    <Text style={styles.phoneNumberText}>
                      {log.phone} {log.orderNo ? `(#${log.orderNo})` : ''}
                    </Text>
                    <Text style={styles.reasonText}>เหตุผล: {log.reason}</Text>
                    {log.action === 'unban' && (
                      <Text style={[styles.metaText, { color: log.requirePromptPayOnly ? '#B45309' : '#15803D', marginTop: 2 }]}>
                        เงื่อนไข: {log.requirePromptPayOnly ? 'ปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น' : 'ปลดแบนเต็มรูปแบบ (ใช้ได้ทั้ง QR และเงินสด)'}
                      </Text>
                    )}
                    <Text style={styles.actorText}>ผู้ดำเนินการ: {log.actedByAdminName}</Text>
                  </View>
                ))
              )}
            </ScrollView>
          </View>

          {/* Unban Confirmation In-Modal Overlay (avoids sibling iOS UIKit Modal freeze) */}
          {unbanTarget ? (
            <View style={[styles.confirmOverlay, StyleSheet.absoluteFill, { zIndex: 9999 }]}>
              <View style={styles.confirmCard}>
                <Text style={styles.confirmTitle}>🔓 ยืนยันปลดแบนเบอร์โทร</Text>
                <View style={styles.targetBox}>
                  <Text style={styles.targetPhone}>📞 {unbanTarget.phone}</Text>
                  <Text style={styles.targetReason}>
                    สาเหตุเดิม: {unbanTarget.reason} (ออเดอร์ #{unbanTarget.orderNo})
                  </Text>
                  {(unbanTarget.banCount || 1) > 1 && (
                    <Text style={styles.repeatWarnText}>
                      ⚠️ คำเตือน: เบอร์นี้เคยถูกแบนมาแล้ว {unbanTarget.banCount} ครั้ง แนะนำให้เปิดโหมดบังคับชำระพร้อมเพย์ QR เท่านั้น
                    </Text>
                  )}
                </View>

                <Text style={styles.inputLabel}>เลือกหรือพิมพ์เหตุผลการปลดแบน (บังคับเพื่อบันทึก Audit):</Text>
                <View style={styles.presetRow}>
                  {UNBAN_PRESET_REASONS.map((preset) => (
                    <TouchableOpacity
                      key={preset}
                      style={[
                        styles.presetChip,
                        unbanReason === preset && styles.presetChipActive,
                      ]}
                      onPress={() => setUnbanReason(preset)}
                    >
                      <Text style={styles.presetChipText}>{preset}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TextInput
                  style={styles.reasonInput}
                  placeholder="พิมพ์เหตุผลการปลดแบนอย่างน้อย 3 ตัวอักษร..."
                  placeholderTextColor="#94A3B8"
                  multiline
                  value={unbanReason}
                  onChangeText={setUnbanReason}
                />

                <View style={styles.probationToggleRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.probationTitle}>
                      🔒 บังคับชำระพร้อมเพย์ QR เท่านั้นหลังปลดแบน (แนะนำ)
                    </Text>
                    <Text style={styles.probationSub}>
                      ลูกค้ากลับมาสั่งอาหาร/ส่งของได้ทันที แต่ต้องโอนพร้อมเพย์ QR ล่วงหน้า ป้องกันการเทงานเงินสดซ้ำ (ปิดสวิตช์หากเป็นการแบนผิดพลาด)
                    </Text>
                  </View>
                  <Switch
                    value={requirePromptPayOnly}
                    onValueChange={setRequirePromptPayOnly}
                    trackColor={{ false: '#CBD5E1', true: '#FDE047' }}
                    thumbColor={requirePromptPayOnly ? '#B45309' : '#FFFFFF'}
                  />
                </View>

                <View style={styles.confirmBtnRow}>
                  <TouchableOpacity
                    style={styles.cancelModalBtn}
                    onPress={() => setUnbanTarget(null)}
                    disabled={submitting}
                  >
                    <Text style={styles.cancelModalBtnText}>ยกเลิก</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.submitUnbanBtn}
                    onPress={handleConfirmUnban}
                    disabled={submitting}
                  >
                    {submitting ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.submitUnbanBtnText}>🔓 ยืนยันปลดแบน</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#FECACA',
    padding: 14,
    marginBottom: 14,
  },
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 12,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  cardSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
    lineHeight: 17,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  metricPill: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  metricNum: {
    fontSize: 17,
    ...makeFontStyle('800'),
  },
  metricLbl: {
    fontSize: 10.5,
    color: '#475569',
    marginTop: 1,
    ...makeFontStyle('600'),
  },
  manageBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manageBtnText: {
    color: '#FACC15',
    fontSize: 12.5,
    ...makeFontStyle('800'),
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 16,
    maxHeight: '88%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  closeBtnText: {
    fontSize: 12.5,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  tabRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabPillActive: {
    backgroundColor: '#0F172A',
  },
  tabText: {
    fontSize: 11.5,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  tabTextActive: {
    color: '#FACC15',
  },
  toolbarRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0F172A',
  },
  addBanToggleBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 10,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  addBanToggleText: {
    fontSize: 12,
    color: '#DC2626',
    ...makeFontStyle('800'),
  },
  addBanBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    gap: 8,
  },
  addBanHeading: {
    fontSize: 13,
    color: '#991B1B',
    ...makeFontStyle('800'),
  },
  formInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },
  confirmBanBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  confirmBanBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  listScroll: {
    maxHeight: 420,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 16,
  },
  emptyTitle: {
    fontSize: 14,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  emptySub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 18,
  },
  phoneRowCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  phoneRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  phoneNumberText: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  repeatBadge: {
    backgroundColor: '#FEF3C7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  repeatBadgeText: {
    fontSize: 10.5,
    color: '#B45309',
    ...makeFontStyle('800'),
  },
  metaText: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
  },
  reasonText: {
    fontSize: 12.5,
    color: '#334155',
    marginTop: 6,
    lineHeight: 17,
  },
  actorText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
  },
  unbanBtn: {
    backgroundColor: '#16A34A',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  unbanBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    ...makeFontStyle('800'),
  },
  unlockCashBtn: {
    backgroundColor: '#0284C7',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  unlockCashBtnText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    ...makeFontStyle('800'),
  },
  auditRowCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  auditRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  auditActionBadge: {
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
    ...makeFontStyle('800'),
  },
  confirmOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
  },
  confirmTitle: {
    fontSize: 17,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  targetBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
  },
  targetPhone: {
    fontSize: 15.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  targetReason: {
    fontSize: 12,
    color: '#475569',
    marginTop: 3,
  },
  repeatWarnText: {
    fontSize: 11.5,
    color: '#B91C1C',
    marginTop: 5,
    ...makeFontStyle('700'),
  },
  inputLabel: {
    fontSize: 12.5,
    color: '#334155',
    marginTop: 12,
    ...makeFontStyle('700'),
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  presetChip: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  presetChipActive: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
  },
  presetChipText: {
    fontSize: 11.5,
    color: '#0F172A',
    ...makeFontStyle('600'),
  },
  reasonInput: {
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
    minHeight: 68,
    textAlignVertical: 'top',
    fontSize: 13.5,
    color: '#0F172A',
  },
  probationToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 12,
    padding: 10,
    marginTop: 12,
  },
  probationTitle: {
    fontSize: 12.5,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  probationSub: {
    fontSize: 11,
    color: '#713F12',
    marginTop: 2,
    lineHeight: 15,
  },
  confirmBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  cancelModalBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelModalBtnText: {
    color: '#475569',
    fontSize: 13.5,
    ...makeFontStyle('700'),
  },
  submitUnbanBtn: {
    flex: 1.3,
    backgroundColor: '#16A34A',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  warningSummaryBar: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
  },
  warningSummaryText: {
    fontSize: 12,
    color: '#B45309',
    ...makeFontStyle('700'),
  },
  policyNoteBar: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  policyNoteText: {
    fontSize: 11.5,
    color: '#475569',
    lineHeight: 16,
    ...makeFontStyle('600'),
  },
  warningSectionBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    gap: 6,
  },
  warningSectionTitle: {
    fontSize: 12.5,
    color: '#92400E',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  warningRowCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
  },
  streakWarnBadge: {
    backgroundColor: '#FEF3C7',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  streakWarnBadgeText: {
    fontSize: 10.5,
    color: '#B45309',
    ...makeFontStyle('800'),
  },
  streakBanBadge: {
    backgroundColor: '#FEE2E2',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  streakBanBadgeText: {
    fontSize: 10.5,
    color: '#B91C1C',
    ...makeFontStyle('800'),
  },
  submitUnbanBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    ...makeFontStyle('800'),
  },
});
