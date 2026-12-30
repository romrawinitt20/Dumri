import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import { TabIcon } from '../../src/components/TabIcon';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { DumriPolicyModal } from '../../src/components/DumriPolicyModal';
import { SuperAdminFeeSettingsModal } from '../../src/components/SuperAdminFeeSettingsModal';
import { AdminManagementService } from '../../src/services/adminManagementService';
import {
  RegulatoryComplianceService,
  type ApiBudgetLogRow,
  type RegulatoryEvidenceSnapshot,
} from '../../src/services/regulatoryComplianceService';
import { PlatformFinanceService } from '../../src/services/platformFinanceService';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../../src/constants/merchantTheme';
import { makeFontStyle } from '../../src/theme/typography';
import { showAlert } from '../../src/utils/alert';
import type { ThresholdStatus } from '../../src/utils/regulatoryCompliance';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';

function getStatusBadge(status: ThresholdStatus) {
  if (status === 'triggered') {
    return { text: 'เข้าเกณฑ์ต้องดำเนินการ', bg: MERCHANT_COLORS.redBg, color: MERCHANT_COLORS.red };
  }
  if (status === 'warning') {
    return { text: 'ใกล้แตะเกณฑ์', bg: MERCHANT_COLORS.amberBg, color: MERCHANT_COLORS.amber };
  }
  return { text: 'ปลอดภัย • ต่ำกว่าเกณฑ์', bg: MERCHANT_COLORS.emeraldBg, color: MERCHANT_COLORS.emerald };
}

export default function AdminRegulatoryComplianceScreen() {
  const router = useRouter();
  const { adminAccess, profile } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(16);
  const canLedger = AdminManagementService.hasCapability(adminAccess, 'view_ledger');
  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';

  const currentYear = new Date().getFullYear();
  const yearOptions = Array.from(
    new Set([currentYear, ...PlatformFinanceService.AVAILABLE_YEARS])
  )
    .sort((a, b) => b - a)
    .map((y) => ({ value: String(y), label: `ปี ${y} (พ.ศ. ${y + 543})` }));

  const [selectedYear, setSelectedYear] = useState<string>(String(currentYear));
  const [snapshot, setSnapshot] = useState<RegulatoryEvidenceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Modals
  const [policyVisible, setPolicyVisible] = useState(false);
  const [feeModalVisible, setFeeModalVisible] = useState(false);
  const [coinCapModalVisible, setCoinCapModalVisible] = useState(false);
  const [coinCapInput, setCoinCapInput] = useState('5');
  const [coinMaxPerOrderInput, setCoinMaxPerOrderInput] = useState('2');
  const [coinMinRedeemInput, setCoinMinRedeemInput] = useState('100');
  const [coinMonthlyBudgetInput, setCoinMonthlyBudgetInput] = useState('3000');
  const [coinAlertPctInput, setCoinAlertPctInput] = useState('80');
  const [coinCapNote, setCoinCapNote] = useState('');
  const [editingApiRow, setEditingApiRow] = useState<ApiBudgetLogRow | null>(null);
  const [apiCallsInput, setApiCallsInput] = useState('0');
  const [apiCostInput, setApiCostInput] = useState('0');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const data = await RegulatoryComplianceService.loadLiveEvidence(Number(selectedYear));
      setSnapshot(data);
      setCoinCapInput(String(data.coinSummary.maxRedemptionCapThb));
      setCoinMaxPerOrderInput(String(data.coinSummary.maxCoinsPerOrder));
      setCoinMinRedeemInput(String(data.coinSummary.minOrderAmountForRedeem));
      setCoinMonthlyBudgetInput(String(data.coinSummary.monthlyBudgetCapThb));
      setCoinAlertPctInput(String(data.coinSummary.monthlyBudgetAlertPct));
    } catch (err: any) {
      showAlert('โหลดข้อมูลไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedYear]);

  useEffect(() => {
    if (!canLedger) {
      setLoading(false);
      return;
    }
    setLoading(true);
    loadData();
  }, [canLedger, loadData]);

  const handleExportCsv = async () => {
    if (!snapshot || exporting) return;
    setExporting(true);
    try {
      const msg = await RegulatoryComplianceService.exportReconciliationCsv(snapshot);
      showAlert('ส่งออกสำเร็จ', msg);
    } catch (e: any) {
      showAlert('ส่งออกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPrintable = async () => {
    if (!snapshot || exporting) return;
    setExporting(true);
    try {
      const msg = await RegulatoryComplianceService.exportPrintableAuditReport(snapshot);
      showAlert('สร้างรายงานสำเร็จ', msg);
    } catch (e: any) {
      showAlert('สร้างรายงานไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setExporting(false);
    }
  };

  const handleSaveCoinCap = async () => {
    const val = Number(coinCapInput);
    const maxPer = Math.floor(Number(coinMaxPerOrderInput));
    const minRedeem = Number(coinMinRedeemInput);
    const monthlyCap = Number(coinMonthlyBudgetInput);
    const alertPct = Math.floor(Number(coinAlertPctInput));

    if (!Number.isFinite(val) || val < 1 || val > 50) {
      showAlert('ค่าเพดานไม่ถูกต้อง', 'กรุณาระบุมูลค่าส่วนลดระหว่าง 1 – 50 บาทต่อเหรียญ (แนะนำปีที่ 1: 5 บาท)');
      return;
    }
    if (!Number.isFinite(maxPer) || maxPer < 1 || maxPer > 5) {
      showAlert('จำนวนเหรียญไม่ถูกต้อง', 'กรุณาระบุจำนวนสูงสุดต่อบิลระหว่าง 1 – 5 เหรียญ (แนะนำ: 2 เหรียญ)');
      return;
    }
    if (!Number.isFinite(minRedeem) || minRedeem < 0 || minRedeem > 5000) {
      showAlert('ยอดขั้นต่ำไม่ถูกต้อง', 'กรุณาระบุยอดขั้นต่ำตอนใช้เหรียญระหว่าง 0 – 5,000 บาท (แนะนำ: 100 บาท)');
      return;
    }
    if (!Number.isFinite(monthlyCap) || monthlyCap < 0 || monthlyCap > 10_000_000) {
      showAlert('งบรายเดือนไม่ถูกต้อง', 'กรุณาระบุงบต่อเดือนระหว่าง 0 (ไม่จำกัด) – 10,000,000 บาท (แนะนำ: 3,000 บาท)');
      return;
    }
    if (!Number.isFinite(alertPct) || alertPct < 50 || alertPct > 99) {
      showAlert('เกณฑ์แจ้งเตือนไม่ถูกต้อง', 'กรุณาระบุเปอร์เซ็นต์แจ้งเตือนระหว่าง 50 – 99% (ค่าเริ่มต้น: 80%)');
      return;
    }

    setSaving(true);
    try {
      const ok = await RegulatoryComplianceService.updateCoinBudgetPolicy({
        maxBahtPerCoin: val,
        maxCoinsPerOrder: maxPer,
        minOrderAmountForRedeem: minRedeem,
        monthlyBudgetCapThb: monthlyCap,
        monthlyBudgetAlertPct: alertPct,
        minOrderAmountForEarn: snapshot?.coinSummary.minOrderAmountForEarn ?? 200,
        note: coinCapNote,
      });
      if (!ok) throw new Error('ไม่สามารถบันทึกนโยบายคุมงบเหรียญลงฐานข้อมูลได้');
      setCoinCapModalVisible(false);
      setCoinCapNote('');
      await loadData();
      showAlert(
        'บันทึกนโยบายคุมงบเหรียญเรียบร้อย',
        `฿${val}/เหรียญ • สูงสุด ${maxPer} เหรียญ/บิล • ขั้นต่ำแลก ฿${minRedeem} • งบรายเดือน ${monthlyCap > 0 ? `฿${monthlyCap.toLocaleString()}` : 'ไม่จำกัด'}`
      );
    } catch (e: any) {
      showAlert('บันทึกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveApiUsage = async () => {
    if (!editingApiRow) return;
    setSaving(true);
    try {
      const ok = await RegulatoryComplianceService.updateApiUsageBudget(
        editingApiRow.id,
        Number(apiCallsInput) || 0,
        Number(apiCostInput) || 0
      );
      if (!ok) throw new Error('ไม่สามารถอัปเดตโควตา API ได้');
      setEditingApiRow(null);
      await loadData();
      showAlert('อัปเดตสำเร็จ', 'บันทึกยอดใช้งานและงบ Google Maps API ประจำเดือนแล้ว');
    } catch (e: any) {
      showAlert('บันทึกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSaving(false);
    }
  };

  if (!canLedger) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.centerBox}>
          <TabIcon name="shield" size={44} color={MERCHANT_COLORS.red} />
          <Text style={styles.deniedTitle}>จำกัดสิทธิ์เฉพาะผู้ดูแลบัญชี / Super Admin</Text>
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          >
            <Text style={styles.primaryBtnText}>กลับหน้าหลักของคุณ</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Clean Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          activeOpacity={0.75}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={styles.headerTitle}>หลักฐานหน่วยงานรัฐ &amp; กำกับดูแล</Text>
          <Text style={styles.headerSub}>สรรพากร • e-Payment • ETDA • กขค. • เหรียญ &amp; Maps API</Text>
        </View>
        <View style={{ width: 145 }}>
          <CompactSelectDropdown
            label=""
            value={selectedYear}
            options={yearOptions}
            onSelect={(v) => setSelectedYear(v)}
          />
        </View>
      </View>

      {loading || !snapshot ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
          <Text style={styles.loadingText}>กำลังดึงข้อมูลหลักฐานจริงจาก Supabase...</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadData();
              }}
              tintColor={MERCHANT_COLORS.goldDark}
            />
          }
        >
          {/* Export Action Row */}
          <View style={styles.exportRow}>
            <TouchableOpacity
              style={styles.exportPrimaryBtn}
              onPress={handleExportCsv}
              disabled={exporting}
              activeOpacity={0.85}
            >
              <Text style={styles.exportPrimaryText}>
                {exporting ? 'กำลังเตรียมไฟล์...' : 'ส่งออก CSV กระทบยอดสรรพากร'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.exportDarkBtn}
              onPress={handleExportPrintable}
              disabled={exporting}
              activeOpacity={0.85}
            >
              <Text style={styles.exportDarkText}>พิมพ์ / PDF ชุดหลักฐานรัฐ</Text>
            </TouchableOpacity>
          </View>

          {/* 1. 3-Way e-Payment Pass-Through Reconciliation */}
          <View style={styles.heroCard}>
            <View style={styles.heroTopRow}>
              <View style={styles.goldPill}>
                <Text style={styles.goldPillText}>งบกระทบยอดบัญชีพร้อมเพย์ (แยกเงินผ่านมือ)</Text>
              </View>
              <Text style={styles.heroMeta}>{snapshot.periodLabel}</Text>
            </View>
            <Text style={styles.heroLabel}>ยอดเงินรับเข้าบัญชีพร้อมเพย์แพลตฟอร์มรวม</Text>
            <Text style={styles.heroAmount}>
              ฿{snapshot.reconciliation.grossPromptPayInflow.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </Text>
            <Text style={styles.heroSub}>
              {snapshot.reconciliation.promptpayOrderCount} ออเดอร์พร้อมเพย์ • สลิปโอนจ่ายแล้ว{' '}
              {snapshot.payoutSlipsCount} รายการ • ผลต่างกระทบยอด ฿
              {snapshot.reconciliation.reconciliationDiff.toFixed(2)}
            </Text>

            <View style={styles.reconGrid}>
              <View style={styles.reconCell}>
                <Text style={styles.reconCellLabel}>เงินผ่านมือร้านค้า</Text>
                <Text style={styles.reconCellVal}>
                  ฿{snapshot.reconciliation.merchantPassThrough.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Text>
              </View>
              <View style={styles.reconCell}>
                <Text style={styles.reconCellLabel}>เงินผ่านมือไรเดอร์</Text>
                <Text style={styles.reconCellVal}>
                  ฿{snapshot.reconciliation.riderPassThrough.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Text>
              </View>
              <View style={styles.reconCell}>
                <Text style={styles.reconCellLabel}>รายได้จริง DUMRI</Text>
                <Text style={[styles.reconCellVal, { color: MERCHANT_COLORS.emerald }]}>
                  ฿{snapshot.reconciliation.totalAllPlatformRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Text>
              </View>
            </View>
          </View>

          {/* 2. Statutory Threshold Radar */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>เรดาร์แจ้งเตือนเกณฑ์กฎหมายอัตโนมัติ</Text>
            {[
              {
                key: 'vat',
                title: snapshot.radar.vat.label,
                metric: `฿${snapshot.radar.vat.currentThb.toLocaleString()} / ฿${snapshot.radar.vat.thresholdThb.toLocaleString()} (${snapshot.radar.vat.percent}%)`,
                hint: snapshot.radar.vat.actionHint,
                status: snapshot.radar.vat.status,
              },
              {
                key: 'epay',
                title: snapshot.radar.ePayment.label,
                metric: `${snapshot.radar.ePayment.txCount} / ${snapshot.radar.ePayment.txThreshold} ครั้ง • ฿${snapshot.radar.ePayment.inflowThb.toLocaleString()} / ฿2,000,000`,
                hint: snapshot.radar.ePayment.actionHint,
                status: snapshot.radar.ePayment.status,
              },
              {
                key: 'etda',
                title: snapshot.radar.etdaDps.label,
                metric: `ผู้ใช้ใช้งานจริง ${snapshot.radar.etdaDps.monthlyActiveUsers.toLocaleString()} / 5,000 ราย/เดือน`,
                hint: snapshot.radar.etdaDps.actionHint,
                status: snapshot.radar.etdaDps.status,
              },
            ].map((row, idx, arr) => {
              const badge = getStatusBadge(row.status);
              return (
                <View
                  key={row.key}
                  style={[styles.radarRow, idx === arr.length - 1 && { borderBottomWidth: 0 }]}
                >
                  <View style={styles.radarHeader}>
                    <Text style={styles.radarTitle}>{row.title}</Text>
                    <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.statusBadgeText, { color: badge.color }]}>
                        {badge.text}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.radarMetric}>{row.metric}</Text>
                  <Text style={styles.radarHint}>{row.hint}</Text>
                </View>
              );
            })}
          </View>

          {/* 3. Payment Collection Agency Consent Evidence */}
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>สัญญาตัวแทนรับชำระเงินแทน (หลักฐานสรรพากร)</Text>
              <TouchableOpacity
                style={styles.smallLinkBtn}
                onPress={() => setPolicyVisible(true)}
              >
                <Text style={styles.smallLinkText}>ดูสัญญาฉบับเต็ม ›</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.bodyText}>
              บันทึกหลักฐานการกดยินยอมแต่งตั้งบริษัทเป็นตัวแทนรับเงินพร้อมเพย์แทนร้านค้า/ไรเดอร์ในตาราง{' '}
              <Text style={styles.bold}>user_legal_consents</Text>: ปัจจุบัน{' '}
              <Text style={styles.bold}>{snapshot.consentCount} รายการ</Text>
            </Text>
            {snapshot.consents.length === 0 ? (
              <Text style={styles.mutedNote}>
                ยังไม่มีประวัติการกดยินยอมใหม่ในระบบ (ระบบจะบันทึกอัตโนมัติทันทีเมื่อร้านค้า/ไรเดอร์/ลูกค้ากดยอมรับนโยบาย)
              </Text>
            ) : (
              snapshot.consents.slice(0, 5).map((c) => (
                <View key={c.id} style={styles.compactRow}>
                  <Text style={styles.compactLeft}>
                    User #{c.user_id} ({c.user_role}) • เวอร์ชัน {c.document_version}
                  </Text>
                  <Text style={styles.compactRight}>
                    {new Date(c.accepted_at).toLocaleDateString('th-TH')}
                  </Text>
                </View>
              ))
            )}
          </View>

          {/* 4. DUMRI Coin Closed-Loop Liability Register */}
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>ทะเบียนหนี้สิน &amp; เพดานเหรียญ DUMRI Coin</Text>
              {isSuperAdmin && (
                <TouchableOpacity
                  style={styles.smallLinkBtn}
                  onPress={() => setCoinCapModalVisible(true)}
                >
                  <Text style={styles.smallLinkText}>ปรับเพดานส่วนลด ›</Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.metricPairRow}>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>เพดานทั้งระบบ</Text>
                <Text style={styles.metricTileVal}>
                  {snapshot.coinSummary.maxSystemCoins.toLocaleString()} เหรียญ
                </Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>เพดานส่วนลดสูงสุด</Text>
                <Text style={styles.metricTileVal}>
                  ฿{snapshot.coinSummary.maxRedemptionCapThb.toFixed(2)} / เหรียญ
                </Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>สำรองหนี้สิน (TFRS)</Text>
                <Text style={[styles.metricTileVal, { color: MERCHANT_COLORS.amber }]}>
                  ฿{snapshot.coinSummary.deferredLiabilityThb.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Text>
              </View>
            </View>
            {/* v7.41: ledger-backed totals (issue / redeem / adjust) — computed from every ledger row, no sampling */}
            <View style={[styles.metricPairRow, { marginTop: 8 }]}>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>ออกแล้ว (issue)</Text>
                <Text style={styles.metricTileVal}>
                  {snapshot.coinSummary.issuedCoins.toLocaleString()} เหรียญ
                </Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>ใช้เป็นส่วนลด (redeem)</Text>
                <Text style={styles.metricTileVal}>
                  {snapshot.coinSummary.redeemedCoins.toLocaleString()} เหรียญ
                </Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>คืน/ปรับยอด (adjust)</Text>
                <Text style={styles.metricTileVal}>
                  {snapshot.coinSummary.adjustedCoins >= 0 ? '+' : ''}
                  {snapshot.coinSummary.adjustedCoins.toLocaleString()} เหรียญ
                </Text>
              </View>
            </View>
            <View style={[styles.metricPairRow, { marginTop: 8 }]}>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>คงค้างในมือลูกค้า</Text>
                <Text style={[styles.metricTileVal, { color: MERCHANT_COLORS.amber }]}>
                  {snapshot.coinSummary.activeOutstandingCoins.toLocaleString()} เหรียญ
                </Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricTileLabel}>เหลือออกได้อีก</Text>
                <Text style={styles.metricTileVal}>
                  {snapshot.coinSummary.remainingSystemCap.toLocaleString()} เหรียญ
                </Text>
              </View>
            </View>
            <Text style={styles.mutedNote}>
              {`สูตร: คงค้าง = ออกแล้ว − ใช้แล้ว + ปรับยอด = ${snapshot.coinSummary.issuedCoins.toLocaleString()} − ${snapshot.coinSummary.redeemedCoins.toLocaleString()} ${snapshot.coinSummary.adjustedCoins >= 0 ? '+' : '−'} ${Math.abs(snapshot.coinSummary.adjustedCoins).toLocaleString()} = ${snapshot.coinSummary.activeOutstandingCoins.toLocaleString()} เหรียญ • สำรอง TFRS = คงค้าง × ฿${snapshot.coinSummary.maxRedemptionCapThb.toFixed(2)} (${snapshot.coinSummary.capSource === 'policy' ? 'เพดานล่าสุดที่แอดมินตั้ง' : 'ยังไม่มีการตั้งเพดาน ใช้ค่าเริ่มต้นของเซิร์ฟเวอร์'}) • นับจากบัญชีเหรียญจริง ${snapshot.coinSummary.ledgerRowsCounted.toLocaleString()} รายการ`}
            </Text>
            {/* v7.94 4-Layer Coin Budget Control Monitor */}
            <View style={{ marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: MERCHANT_COLORS.divider }}>
              <View style={styles.radarHeader}>
                <Text style={styles.radarTitle}>
                  งบส่วนลดเหรียญเดือนนี้ ({snapshot.coinSummary.monthKey})
                </Text>
                <Text style={styles.compactRight}>
                  {snapshot.coinSummary.monthlyBudgetCapThb > 0
                    ? `฿${snapshot.coinSummary.monthlyBudgetUsedThb.toLocaleString(undefined, { minimumFractionDigits: 2 })} / ฿${snapshot.coinSummary.monthlyBudgetCapThb.toLocaleString()}`
                    : `ใช้แล้ว ฿${snapshot.coinSummary.monthlyBudgetUsedThb.toLocaleString(undefined, { minimumFractionDigits: 2 })} (ไม่จำกัด)`}
                </Text>
              </View>
              {snapshot.coinSummary.monthlyBudgetCapThb > 0 && (() => {
                const usedPct = Math.min(
                  100,
                  Math.round(
                    (snapshot.coinSummary.monthlyBudgetUsedThb /
                      snapshot.coinSummary.monthlyBudgetCapThb) *
                      100
                  )
                );
                return (
                  <View style={[styles.progressTrack, { marginTop: 6 }]}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${usedPct}%`,
                          backgroundColor:
                            usedPct >= 95
                              ? MERCHANT_COLORS.red
                              : usedPct >= snapshot.coinSummary.monthlyBudgetAlertPct
                              ? MERCHANT_COLORS.amber
                              : MERCHANT_COLORS.emerald,
                        },
                      ]}
                    />
                  </View>
                );
              })()}
              <Text style={[styles.radarHint, { marginTop: 5 }]}>
                {`กฎ 4 ชั้น: ฿${snapshot.coinSummary.maxRedemptionCapThb.toFixed(2)}/เหรียญ • สูงสุด ${snapshot.coinSummary.maxCoinsPerOrder} เหรียญ/บิล • ขั้นต่ำตอนแลก ฿${snapshot.coinSummary.minOrderAmountForRedeem} • ${snapshot.coinSummary.earnGpOrdersOnly ? `นับเฉพาะออเดอร์ร้านค้ามี GP (subtotal ≥ ฿${snapshot.coinSummary.minOrderAmountForEarn})` : `นับทุกออเดอร์ ≥ ฿${snapshot.coinSummary.minOrderAmountForEarn}`} • แจ้งเตือนแอดมินที่ ${snapshot.coinSummary.monthlyBudgetAlertPct}%`}
              </Text>
            </View>
            <Text style={styles.mutedNote}>{snapshot.coinSummary.legalClassificationLabel}</Text>
          </View>

          {/* 5. Tariff Audit Log (OTCC / ETDA) */}
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>ประวัติอัตรา GP &amp; ค่าระบบ (กขค. / ETDA)</Text>
              {isSuperAdmin && (
                <TouchableOpacity
                  style={styles.smallLinkBtn}
                  onPress={() => setFeeModalVisible(true)}
                >
                  <Text style={styles.smallLinkText}>ปรับอัตรา GP ›</Text>
                </TouchableOpacity>
              )}
            </View>
            {snapshot.tariffLogs.map((t, i) => (
              <View
                key={t.id || i}
                style={[styles.tariffRow, i === snapshot.tariffLogs.length - 1 && { borderBottomWidth: 0 }]}
              >
                <View style={styles.radarHeader}>
                  <Text style={styles.tariffRate}>
                    GP {t.gp_tier_1_percent}% / {t.gp_tier_2_percent}% / {t.gp_tier_3_percent}% • ลูกค้า ฿{t.customer_fee_amount}
                  </Text>
                  <Text style={styles.compactRight}>
                    {t.effective_from ? new Date(t.effective_from).toLocaleDateString('th-TH') : '-'}
                  </Text>
                </View>
                <Text style={styles.radarHint}>
                  {t.change_reason} — โดย {t.changed_by_name}
                </Text>
              </View>
            ))}
          </View>

          {/* 6. Google Maps API 2025-2026 Per-SKU Quota & Budget Guard */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>ควบคุมโควตา &amp; งบ Google Maps API (กติกาใหม่ 2568–2569)</Text>
            <Text style={styles.mutedNote}>
              กติกาใหม่ยกเลิกเครดิตรวม $200 เปลี่ยนเป็นโควตาฟรีรายบริการ (Essentials 10,000 / Pro 5,000 ครั้งต่อเดือน)
            </Text>
            {snapshot.apiBudgets.map((row, idx) => {
              const pct = row.free_monthly_cap > 0 ? Math.min(100, Math.round((row.used_calls / row.free_monthly_cap) * 100)) : 0;
              return (
                <TouchableOpacity
                  key={row.id}
                  style={[styles.apiRow, idx === snapshot.apiBudgets.length - 1 && { borderBottomWidth: 0 }]}
                  onPress={() => {
                    if (!isSuperAdmin) return;
                    setEditingApiRow(row);
                    setApiCallsInput(String(row.used_calls));
                    setApiCostInput(String(row.estimated_cost_thb));
                  }}
                  activeOpacity={0.75}
                >
                  <View style={styles.radarHeader}>
                    <Text style={styles.radarTitle}>{row.sku_name}</Text>
                    <Text style={styles.compactRight}>
                      {row.used_calls.toLocaleString()} / {row.free_monthly_cap.toLocaleString()} ครั้ง ({pct}%)
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${pct}%`,
                          backgroundColor:
                            pct >= 85 ? MERCHANT_COLORS.red : pct >= 60 ? MERCHANT_COLORS.amber : MERCHANT_COLORS.emerald,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.radarHint}>
                    ค่าใช้จ่ายประเมินเดือนนี้ ฿{Number(row.estimated_cost_thb || 0).toLocaleString()} (งบเตือน ฿
                    {Number(row.budget_alert_thb || 0).toLocaleString()}) • {row.notes}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      )}

      {/* Modal: Edit DUMRI Coin 4-Layer Budget Policy (Super Admin only) */}
      <Modal
        visible={coinCapModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCoinCapModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalCard, { paddingBottom: sheetBottomPad, maxHeight: '88%' }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>ตั้งค่าคุมงบเหรียญ DUMRI 4 ชั้น</Text>
              <Text style={styles.modalSub}>
                ค่าแนะนำปีที่ 1 (คุ้มทุน): ฿5/เหรียญ • สูงสุด 2 เหรียญ/บิล • ขั้นต่ำแลก ฿100 • งบ ฿3,000/เดือน (นับเฉพาะบิลร้านค้ามี GP ≥ ฿200)
              </Text>
              <Text style={styles.fieldLabel}>1. มูลค่าส่วนลดต่อ 1 เหรียญ (1–50 บาท)</Text>
              <TextInput
                style={styles.input}
                value={coinCapInput}
                onChangeText={setCoinCapInput}
                keyboardType="numeric"
                placeholder="เช่น 5"
              />
              <Text style={[styles.fieldLabel, { marginTop: 8 }]}>2. ใช้ได้สูงสุดต่อออเดอร์ (1–5 เหรียญ)</Text>
              <TextInput
                style={styles.input}
                value={coinMaxPerOrderInput}
                onChangeText={setCoinMaxPerOrderInput}
                keyboardType="numeric"
                placeholder="เช่น 2"
              />
              <Text style={[styles.fieldLabel, { marginTop: 8 }]}>3. ยอดสั่งซื้อขั้นต่ำตอนใช้เหรียญ (บาท)</Text>
              <TextInput
                style={styles.input}
                value={coinMinRedeemInput}
                onChangeText={setCoinMinRedeemInput}
                keyboardType="numeric"
                placeholder="เช่น 100"
              />
              <Text style={[styles.fieldLabel, { marginTop: 8 }]}>4. เพดานงบส่วนลดเหรียญต่อเดือน (0 = ไม่จำกัด)</Text>
              <TextInput
                style={styles.input}
                value={coinMonthlyBudgetInput}
                onChangeText={setCoinMonthlyBudgetInput}
                keyboardType="numeric"
                placeholder="เช่น 3000"
              />
              <Text style={[styles.fieldLabel, { marginTop: 8 }]}>5. แจ้งเตือนแอดมินเมื่อใช้งบถึง (%)</Text>
              <TextInput
                style={styles.input}
                value={coinAlertPctInput}
                onChangeText={setCoinAlertPctInput}
                keyboardType="numeric"
                placeholder="เช่น 80"
              />
              <Text style={[styles.fieldLabel, { marginTop: 8 }]}>เหตุผลการปรับ (บันทึกลง Audit Ledger)</Text>
              <TextInput
                style={styles.input}
                value={coinCapNote}
                onChangeText={setCoinCapNote}
                placeholder="เหตุผลการบันทึก (ไม่บังคับ)"
              />
              <View style={styles.modalBtnRow}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setCoinCapModalVisible(false)}
                >
                  <Text style={styles.cancelBtnText}>ยกเลิก</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.saveBtn}
                  onPress={handleSaveCoinCap}
                  disabled={saving}
                >
                  <Text style={styles.saveBtnText}>{saving ? 'กำลังบันทึก...' : 'บันทึกนโยบาย'}</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal: Update Google Maps API Monthly Usage */}
      <Modal
        visible={Boolean(editingApiRow)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingApiRow(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { paddingBottom: sheetBottomPad }]}>
            <Text style={styles.modalTitle}>อัปเดตยอดใช้ {editingApiRow?.sku_name}</Text>
            <Text style={styles.modalSub}>
              กรอกตัวเลขจาก Google Cloud Billing เพื่อคำนวณเทียบโควตาฟรี{' '}
              {editingApiRow?.free_monthly_cap.toLocaleString()} ครั้ง/เดือน
            </Text>
            <Text style={styles.fieldLabel}>จำนวนการเรียกใช้เดือนนี้ (ครั้ง)</Text>
            <TextInput
              style={styles.input}
              value={apiCallsInput}
              onChangeText={setApiCallsInput}
              keyboardType="numeric"
            />
            <Text style={[styles.fieldLabel, { marginTop: 8 }]}>ค่าใช้จ่ายที่เกิดจริงเดือนนี้ (บาท)</Text>
            <TextInput
              style={styles.input}
              value={apiCostInput}
              onChangeText={setApiCostInput}
              keyboardType="numeric"
            />
            <View style={styles.modalBtnRow}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditingApiRow(null)}>
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleSaveApiUsage} disabled={saving}>
                <Text style={styles.saveBtnText}>{saving ? 'กำลังบันทึก...' : 'บันทึก'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <DumriPolicyModal
        visible={policyVisible}
        initialTab="terms"
        onClose={() => {
          setPolicyVisible(false);
          loadData();
        }}
      />

      <SuperAdminFeeSettingsModal
        visible={feeModalVisible}
        onClose={() => {
          setFeeModalVisible(false);
          loadData();
        }}
        adminAccess={adminAccess}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: MERCHANT_COLORS.canvas },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: { fontSize: 18, color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
  headerTitle: { fontSize: 15, color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
  headerSub: { fontSize: 11, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('500') },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  loadingText: { fontSize: 13, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('600') },
  deniedTitle: { fontSize: 16, color: MERCHANT_COLORS.navy, ...makeFontStyle('800'), textAlign: 'center' },
  primaryBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: MERCHANT_RADIUS.md,
  },
  primaryBtnText: { fontSize: 13, color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, paddingBottom: 42, gap: 12 },
  exportRow: { flexDirection: 'row', gap: 10 },
  exportPrimaryBtn: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.gold,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: MERCHANT_RADIUS.md,
    alignItems: 'center',
  },
  exportPrimaryText: { fontSize: 12.5, color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
  exportDarkBtn: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.navy,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: MERCHANT_RADIUS.md,
    alignItems: 'center',
  },
  exportDarkText: { fontSize: 12.5, color: MERCHANT_COLORS.gold, ...makeFontStyle('800') },
  heroCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.xl,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderTopWidth: 3,
    borderTopColor: MERCHANT_COLORS.gold,
    padding: 16,
  },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  goldPill: {
    backgroundColor: MERCHANT_COLORS.goldSoft,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldBorder,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  goldPillText: { fontSize: 11, color: MERCHANT_COLORS.goldDark, ...makeFontStyle('800') },
  heroMeta: { fontSize: 11, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('600') },
  heroLabel: { fontSize: 12, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('500') },
  heroAmount: { fontSize: 28, color: MERCHANT_COLORS.textPrimary, marginTop: 2, ...makeFontStyle('900') },
  heroSub: { fontSize: 11.5, color: MERCHANT_COLORS.textMuted, marginTop: 4, ...makeFontStyle('500') },
  reconGrid: {
    flexDirection: 'row',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
    gap: 8,
  },
  reconCell: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 8,
  },
  reconCellLabel: { fontSize: 11, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('500') },
  reconCellVal: { fontSize: 14, color: MERCHANT_COLORS.textPrimary, marginTop: 2, ...makeFontStyle('800') },
  card: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    padding: 14,
    gap: 8,
  },
  cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 14, color: MERCHANT_COLORS.navy, flex: 1, ...makeFontStyle('800') },
  smallLinkBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  smallLinkText: { fontSize: 12, color: MERCHANT_COLORS.blue, ...makeFontStyle('700') },
  radarRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: MERCHANT_COLORS.divider, gap: 3 },
  radarHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  radarTitle: { fontSize: 13, color: MERCHANT_COLORS.navy, flex: 1, ...makeFontStyle('700') },
  radarMetric: { fontSize: 12.5, color: MERCHANT_COLORS.textPrimary, ...makeFontStyle('700') },
  radarHint: { fontSize: 11.5, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('500') },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  statusBadgeText: { fontSize: 10.5, ...makeFontStyle('800') },
  bodyText: { fontSize: 12.5, color: MERCHANT_COLORS.textSecondary, lineHeight: 19, ...makeFontStyle('500') },
  bold: { color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
  mutedNote: { fontSize: 11.5, color: MERCHANT_COLORS.textMuted, lineHeight: 17, ...makeFontStyle('500') },
  compactRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  compactLeft: { fontSize: 12, color: MERCHANT_COLORS.textPrimary, ...makeFontStyle('600') },
  compactRight: { fontSize: 11.5, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('600') },
  metricPairRow: { flexDirection: 'row', gap: 8 },
  metricTile: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 10,
  },
  metricTileLabel: { fontSize: 11, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('600') },
  metricTileVal: { fontSize: 13.5, color: MERCHANT_COLORS.navy, marginTop: 3, ...makeFontStyle('800') },
  tariffRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: MERCHANT_COLORS.divider, gap: 2 },
  tariffRate: { fontSize: 13, color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
  apiRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: MERCHANT_COLORS.divider, gap: 5 },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: MERCHANT_COLORS.divider,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 999 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    padding: 18,
    gap: 8,
  },
  modalTitle: { fontSize: 15, color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
  modalSub: { fontSize: 12, color: MERCHANT_COLORS.textMuted, lineHeight: 18, ...makeFontStyle('500') },
  fieldLabel: { fontSize: 12, color: MERCHANT_COLORS.navy, ...makeFontStyle('700') },
  input: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
  },
  modalBtnRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 10 },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: MERCHANT_RADIUS.md,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
  },
  cancelBtnText: { fontSize: 13, color: MERCHANT_COLORS.textSecondary, ...makeFontStyle('700') },
  saveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: MERCHANT_RADIUS.md,
    backgroundColor: MERCHANT_COLORS.navy,
  },
  saveBtnText: { fontSize: 13, color: MERCHANT_COLORS.gold, ...makeFontStyle('800') },
});
