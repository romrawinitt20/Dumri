import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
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
import { InvestorPeriodBar } from './InvestorPeriodBar';
import { CompactSelectDropdown } from './CompactSelectDropdown';
import {
  CLAIM_TYPE_OPTIONS,
  ClaimsAccountingService,
  FAULT_PARTY_OPTIONS,
  getClaimTypeLabel,
  getFaultPartyLabel,
  type ClaimType,
  type ClaimsReportData,
  type FaultParty,
} from '../services/claimsAccountingService';
import type { InvestorPeriodMode } from '../utils/investorDividendRules';
import { showAlert } from '../utils/alert';
import { makeFontStyle } from '../theme/typography';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';

interface AdminClaimsReportPanelProps {
  onClaimRecorded?: () => void;
}

export function AdminClaimsReportPanel({ onClaimRecorded }: AdminClaimsReportPanelProps) {
  const sheetBottomPad = useSafeSheetPadding(20);
  const now = new Date();
  const [period, setPeriod] = useState<InvestorPeriodMode>('monthly');
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [report, setReport] = useState<ClaimsReportData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Record Manual Claim Modal
  const [showModal, setShowModal] = useState<boolean>(false);
  const [claimType, setClaimType] = useState<ClaimType>('wrong_or_damaged_food');
  const [faultParty, setFaultParty] = useState<FaultParty>('platform');
  const [orderNoInput, setOrderNoInput] = useState<string>('');
  const [riderFeeInput, setRiderFeeInput] = useState<string>('0');
  const [riderFoodInput, setRiderFoodInput] = useState<string>('0');
  const [merchantCompInput, setMerchantCompInput] = useState<string>('0');
  const [customerRefundInput, setCustomerRefundInput] = useState<string>('0');
  const [collectedInput, setCollectedInput] = useState<string>('0');
  const [reasonInput, setReasonInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  const loadReport = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const res = await ClaimsAccountingService.getClaimsReport({ period, year, month });
        setReport(res);
      } catch (err: any) {
        setErrorMsg(err?.message || 'ไม่สามารถโหลดรายงานการเคลมได้');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [period, year, month]
  );

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleSubmitClaim = async () => {
    const cleanReason = reasonInput.trim();
    if (cleanReason.length < 3) {
      showAlert('กรุณาระบุเหตุผล', 'โปรดกรอกเหตุผลการจ่ายเคลมอย่างน้อย 3 ตัวอักษรเพื่อใช้ตรวจสอบบัญชี');
      return;
    }
    const rFee = Number(riderFeeInput || 0);
    const rFood = Number(riderFoodInput || 0);
    const mComp = Number(merchantCompInput || 0);
    const cRef = Number(customerRefundInput || 0);
    const collected = Number(collectedInput || 0);
    if (![rFee, rFood, mComp, cRef, collected].every((n) => Number.isFinite(n) && n >= 0)) {
      showAlert('ยอดเงินไม่ถูกต้อง', 'กรุณากรอกตัวเลขตั้งแต่ 0 บาทขึ้นไปเท่านั้น');
      return;
    }
    if (rFee + rFood + mComp + cRef <= 0) {
      showAlert('ยังไม่ได้ระบุยอดเคลม', 'กรุณากรอกยอดชดเชยอย่างน้อย 1 ช่องให้มากกว่า 0 บาท');
      return;
    }

    try {
      setSubmitting(true);
      const res = await ClaimsAccountingService.recordClaimPayout({
        orderNo: orderNoInput.trim() || null,
        claimType,
        faultParty,
        riderDeliveryFeeComp: rFee,
        riderFoodReimbursement: rFood,
        merchantFoodPayoutComp: mComp,
        customerRefundAmount: cRef,
        paymentCollected: collected,
        reason: cleanReason,
      });
      setShowModal(false);
      setOrderNoInput('');
      setRiderFeeInput('0');
      setRiderFoodInput('0');
      setMerchantCompInput('0');
      setCustomerRefundInput('0');
      setCollectedInput('0');
      setReasonInput('');
      await loadReport(true);
      onClaimRecorded?.();
      showAlert(
        '✅ บันทึกจ่ายเคลมสำเร็จ',
        `เลขเคลม: ${res.claim_code}\nยอดจ่ายเคลมรวม: ฿${res.total_claim_payout.toLocaleString(undefined, { minimumFractionDigits: 2 })}\nผลกระทบสุทธิฝั่งแอป: ${res.platform_net_impact < 0 ? '-' : '+'}฿${Math.abs(res.platform_net_impact).toLocaleString(undefined, { minimumFractionDigits: 2 })}\n\nระบบเครดิตเงินเข้ากระเป๋าไรเดอร์/ร้านค้าทันทีแล้ว (ถอนได้ตามรอบ T+1)`
      );
    } catch (err: any) {
      showAlert('บันทึกเคลมไม่สำเร็จ', err?.message || 'กรุณาตรวจสอบข้อมูลแล้วลองใหม่');
    } finally {
      setSubmitting(false);
    }
  };

  const s = report?.summary;
  const netAfterClaims = s?.net_revenue_after_claims ?? 0;
  const isNetNegative = netAfterClaims < 0;

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadReport(true);
          }}
          tintColor="#FACC15"
        />
      }
    >
      <InvestorPeriodBar
        period={period}
        year={year}
        month={month}
        onChangePeriod={setPeriod}
        onChangeYear={setYear}
        onChangeMonth={setMonth}
      />

      <TouchableOpacity
        style={styles.addBtn}
        onPress={() => setShowModal(true)}
        activeOpacity={0.85}
      >
        <Text style={styles.addBtnText}>+ บันทึกจ่ายเคลมเข้ากระเป๋าไรเดอร์ / ร้านค้า / คืนเงิน</Text>
      </TouchableOpacity>

      {loading && !report ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.muted}>กำลังดึงรายงานการเคลมจริงจาก Supabase...</Text>
        </View>
      ) : errorMsg ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>โหลดรายงานการเคลมไม่สำเร็จ</Text>
          <Text style={styles.errorSub}>{errorMsg}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => loadReport()}>
            <Text style={styles.retryText}>ลองใหม่อีกครั้ง</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          {/* Reconciliation Hero Card */}
          <View style={styles.heroCard}>
            <Text style={styles.heroHeading}>
              🛡️ สรุปบัญชีรายได้ vs ค่าเคลม ({report?.period.start_date} – {report?.period.end_date})
            </Text>
            <View style={styles.heroRow}>
              <Text style={styles.heroLabel}>รายได้แอปก่อนหักเคลม (GP + ค่าระบบ)</Text>
              <Text style={[styles.heroVal, { color: '#38BDF8' }]}>
                +฿{(s?.gross_platform_revenue ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </Text>
            </View>
            <View style={styles.heroRow}>
              <Text style={styles.heroLabel}>
                หัก: ค่าเคลมที่แอปแบกรับสุทธิ ({s?.claims_count ?? 0} เคส)
              </Text>
              <Text style={[styles.heroVal, { color: '#FCA5A5' }]}>
                -฿{(s?.platform_absorbed_loss ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </Text>
            </View>
            <View style={styles.heroDivider} />
            <View style={styles.heroRow}>
              <Text style={[styles.heroLabel, { color: '#FFFFFF', ...makeFontStyle('900') }]}>
                รายได้สุทธิหลังหักเคลม
              </Text>
              <Text
                style={[
                  styles.heroNetVal,
                  { color: isNetNegative ? '#F87171' : '#4ADE80' },
                ]}
              >
                {isNetNegative ? '-' : '+'}฿{Math.abs(netAfterClaims).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </Text>
            </View>
            {isNetNegative ? (
              <Text style={styles.negativeNotice}>
                ⚠️ รอบนี้ฝั่งแพลตฟอร์มติดลบสุทธิ เนื่องจากยอดจ่ายเคลมสูงกว่ารายได้ GP/ค่าระบบในช่วงเวลาที่เลือก
              </Text>
            ) : null}
          </View>

          {/* 4-Bucket Breakdown Grid */}
          <View style={styles.grid4}>
            <View style={styles.gridCard}>
              <Text style={styles.gridLabel}>ค่ารอบไรเดอร์ (เคลม)</Text>
              <Text style={styles.gridVal}>
                ฿{(s?.rider_delivery_fee_total ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </Text>
            </View>
            <View style={styles.gridCard}>
              <Text style={styles.gridLabel}>คืนทุนค่าอาหารไรเดอร์</Text>
              <Text style={styles.gridVal}>
                ฿{(s?.rider_food_reimb_total ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </Text>
            </View>
            <View style={styles.gridCard}>
              <Text style={styles.gridLabel}>ชดเชยค่าอาหารร้านค้า</Text>
              <Text style={styles.gridVal}>
                ฿{(s?.merchant_payout_comp_total ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </Text>
            </View>
            <View style={styles.gridCard}>
              <Text style={styles.gridLabel}>คืนเงินลูกค้า</Text>
              <Text style={styles.gridVal}>
                ฿{(s?.customer_refund_total ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </Text>
            </View>
          </View>

          {/* Daily / Monthly Series Table */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>
              {period === 'yearly' ? 'ตารางรายเดือน (รายได้ vs หักเคลม)' : 'ตารางรายวัน (รายได้ vs หักเคลม)'}
            </Text>
            {!report?.series || report.series.every((r) => r.gross_revenue === 0 && r.claims_count === 0) ? (
              <View style={styles.emptyBox}>
                <Text style={styles.muted}>ยังไม่มีรายได้หรือรายการเคลมจริงในช่วงเวลาที่เลือก</Text>
              </View>
            ) : (
              <View style={{ marginTop: 8 }}>
                <View style={styles.tableHeader}>
                  <Text style={[styles.th, { flex: 1.15, textAlign: 'left' }]}>
                    {period === 'yearly' ? 'เดือน' : 'วันที่'}
                  </Text>
                  <Text style={styles.th}>รายได้</Text>
                  <Text style={styles.th}>เคลม</Text>
                  <Text style={styles.th}>หักสุทธิ</Text>
                  <Text style={styles.th}>คงเหลือ</Text>
                </View>
                {report.series.map((row) => {
                  const neg = row.net_after_claims < 0;
                  return (
                    <View key={row.bucket_key} style={styles.tableRow}>
                      <Text style={[styles.td, { flex: 1.15, textAlign: 'left', ...makeFontStyle('700') }]}>
                        {row.label}
                      </Text>
                      <Text style={styles.td}>
                        {row.gross_revenue.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      </Text>
                      <Text style={styles.td}>{row.claims_count}</Text>
                      <Text style={[styles.td, row.platform_absorbed_loss > 0 && { color: '#DC2626' }]}>
                        {row.platform_absorbed_loss > 0
                          ? `-${row.platform_absorbed_loss.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                          : '0'}
                      </Text>
                      <Text
                        style={[
                          styles.td,
                          {
                            ...makeFontStyle('800'),
                            color: neg ? '#DC2626' : row.net_after_claims > 0 ? '#15803D' : '#64748B',
                          },
                        ]}
                      >
                        {neg ? '-' : ''}
                        {Math.abs(row.net_after_claims).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Itemized Claims History */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>
              รายการจ่ายเคลมจริง ({report?.recent_claims.length ?? 0} รายการ)
            </Text>
            {!report?.recent_claims || report.recent_claims.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.muted}>ยังไม่มีรายการจ่ายเคลมในช่วงเวลานี้</Text>
              </View>
            ) : (
              <View style={{ gap: 10, marginTop: 8 }}>
                {report.recent_claims.map((c) => {
                  const impactNeg = c.platform_net_impact < 0;
                  return (
                    <View key={c.id} style={styles.claimCard}>
                      <View style={styles.claimTopRow}>
                        <Text style={styles.claimCode}>{c.claim_code}</Text>
                        <Text style={styles.claimDate}>{c.claim_date}</Text>
                      </View>
                      <View style={styles.badgeRow}>
                        <View style={styles.typeBadge}>
                          <Text style={styles.typeBadgeText}>{getClaimTypeLabel(c.claim_type)}</Text>
                        </View>
                        <View style={styles.faultBadge}>
                          <Text style={styles.faultBadgeText}>ผู้รับผิดชอบ: {getFaultPartyLabel(c.fault_party)}</Text>
                        </View>
                      </View>
                      {c.order_no ? (
                        <Text style={styles.claimMeta}>ออเดอร์: #{c.order_no}</Text>
                      ) : null}
                      <Text style={styles.claimReason}>{c.reason}</Text>
                      {c.evidence_photo_url ? (
                        <TouchableOpacity
                          style={styles.evidencePhotoWrap}
                          activeOpacity={0.85}
                          onPress={() => setPreviewPhotoUrl(c.evidence_photo_url || null)}
                        >
                          <Image
                            source={{ uri: c.evidence_photo_url }}
                            style={styles.evidencePhotoThumb}
                            resizeMode="cover"
                          />
                          <Text style={styles.evidencePhotoCaption}>
                            📸 รูปหลักฐาน (แตะเพื่อขยายเต็มจอ)
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                      <View style={styles.claimAmountsWrap}>
                        {c.rider_delivery_fee_comp > 0 && (
                          <Text style={styles.amtTag}>ค่ารอบไรเดอร์ ฿{c.rider_delivery_fee_comp}</Text>
                        )}
                        {c.rider_food_reimbursement > 0 && (
                          <Text style={styles.amtTag}>คืนทุนไรเดอร์ ฿{c.rider_food_reimbursement}</Text>
                        )}
                        {c.merchant_food_payout_comp > 0 && (
                          <Text style={styles.amtTag}>ชดเชยร้าน ฿{c.merchant_food_payout_comp}</Text>
                        )}
                        {c.customer_refund_amount > 0 && (
                          <Text style={styles.amtTag}>คืนลูกค้า ฿{c.customer_refund_amount}</Text>
                        )}
                      </View>
                      <View style={styles.claimFooter}>
                        <Text style={styles.claimMeta}>
                          จ่ายรวม ฿{c.total_claim_payout.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </Text>
                        <Text
                          style={[
                            styles.impactText,
                            { color: impactNeg ? '#DC2626' : '#15803D' },
                          ]}
                        >
                          ฝั่งแอป: {impactNeg ? '-' : '+'}฿{Math.abs(c.platform_net_impact).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </>
      )}

      {/* Record Claim Modal (Rule #53: CompactSelectDropdown for >=5 options) */}
      <Modal
        visible={showModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>บันทึกจ่ายเคลม & เครดิตกระเป๋าอัตโนมัติ</Text>
              <TouchableOpacity onPress={() => setShowModal(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
              <CompactSelectDropdown
                inlineMode
                label="ประเภทการเคลม *"
                title="เลือกประเภทการเคลม"
                options={CLAIM_TYPE_OPTIONS}
                value={claimType}
                onSelect={(val) => setClaimType(val as ClaimType)}
              />
              <View style={{ height: 10 }} />
              <CompactSelectDropdown
                inlineMode
                label="ฝ่ายที่รับผิดชอบ *"
                title="เลือกฝ่ายที่รับผิดชอบ"
                options={FAULT_PARTY_OPTIONS}
                value={faultParty}
                onSelect={(val) => setFaultParty(val as FaultParty)}
              />
              <Text style={styles.inputLabel}>เลขออเดอร์ (ระบุเพื่อดึงรหัสไรเดอร์/ร้านอัตโนมัติ)</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น DMR-20261220-..."
                placeholderTextColor="#94A3B8"
                value={orderNoInput}
                onChangeText={setOrderNoInput}
              />
              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>ค่ารอบไรเดอร์ (฿)</Text>
                  <TextInput style={styles.input} keyboardType="numeric" value={riderFeeInput} onChangeText={setRiderFeeInput} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>คืนทุนค่าอาหารไรเดอร์ (฿)</Text>
                  <TextInput style={styles.input} keyboardType="numeric" value={riderFoodInput} onChangeText={setRiderFoodInput} />
                </View>
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>ชดเชยร้านค้า (฿)</Text>
                  <TextInput style={styles.input} keyboardType="numeric" value={merchantCompInput} onChangeText={setMerchantCompInput} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>คืนเงินลูกค้า (฿)</Text>
                  <TextInput style={styles.input} keyboardType="numeric" value={customerRefundInput} onChangeText={setCustomerRefundInput} />
                </View>
              </View>
              <Text style={styles.inputLabel}>ยอดที่แอปเก็บได้จริงจากออเดอร์นี้ (฿ — เงินสด/ไม่ได้เก็บใส่ 0)</Text>
              <TextInput style={styles.input} keyboardType="numeric" value={collectedInput} onChangeText={setCollectedInput} />
              <Text style={styles.inputLabel}>เหตุผลและรายละเอียดหลักฐาน *</Text>
              <TextInput
                style={[styles.input, { minHeight: 72, textAlignVertical: 'top' }]}
                multiline
                placeholder="เช่น อาหารหกเสียหายระหว่างทาง โอนค่ารอบและค่าอาหารชดเชยตามกฎ..."
                placeholderTextColor="#94A3B8"
                value={reasonInput}
                onChangeText={setReasonInput}
              />
            </ScrollView>
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowModal(false)}>
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.submitBtn}
                disabled={submitting}
                onPress={handleSubmitClaim}
              >
                {submitting ? (
                  <ActivityIndicator color="#0F172A" />
                ) : (
                  <Text style={styles.submitBtnText}>ยืนยันจ่ายเคลม</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Full-screen Evidence Photo Preview Modal */}
      <Modal
        visible={Boolean(previewPhotoUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewPhotoUrl(null)}
      >
        <View style={styles.photoPreviewBackdrop}>
          <TouchableOpacity
            style={styles.photoPreviewCloseBtn}
            onPress={() => setPreviewPhotoUrl(null)}
          >
            <Text style={styles.photoPreviewCloseText}>✕ ปิด</Text>
          </TouchableOpacity>
          {previewPhotoUrl ? (
            <Image
              source={{ uri: previewPhotoUrl }}
              style={styles.photoPreviewFull}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  addBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  addBtnText: { color: '#0F172A', fontSize: 13, ...makeFontStyle('900') },
  centerBox: { padding: 36, alignItems: 'center', gap: 10 },
  muted: { color: '#64748B', fontSize: 12.5, textAlign: 'center' },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  errorTitle: { color: '#991B1B', fontSize: 14, ...makeFontStyle('800') },
  errorSub: { color: '#B91C1C', fontSize: 12 },
  retryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#0F172A',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 4,
  },
  retryText: { color: '#FACC15', fontSize: 12, ...makeFontStyle('800') },
  heroCard: {
    backgroundColor: '#0F172A',
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  heroHeading: { color: '#FACC15', fontSize: 13, ...makeFontStyle('800') },
  heroRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  heroLabel: { color: '#CBD5E1', fontSize: 12.5, flex: 1 },
  heroVal: { fontSize: 14, ...makeFontStyle('800') },
  heroDivider: { height: 1, backgroundColor: '#334155', marginVertical: 2 },
  heroNetVal: { fontSize: 21, ...makeFontStyle('900') },
  negativeNotice: {
    color: '#FECACA',
    fontSize: 11.5,
    lineHeight: 16,
    backgroundColor: 'rgba(220,38,38,0.18)',
    borderRadius: 8,
    padding: 8,
  },
  grid4: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridCard: {
    width: '48.2%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  gridLabel: { color: '#64748B', fontSize: 11.5, ...makeFontStyle('700') },
  gridVal: { color: '#0F172A', fontSize: 16, ...makeFontStyle('900') },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
  },
  sectionTitle: { fontSize: 14.5, color: '#0F172A', ...makeFontStyle('900') },
  emptyBox: { paddingVertical: 20, alignItems: 'center' },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  th: { flex: 1, fontSize: 11, color: '#475569', textAlign: 'center', ...makeFontStyle('800') },
  tableRow: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  td: { flex: 1, fontSize: 11.5, color: '#334155', textAlign: 'center' },
  claimCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  claimTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  claimCode: { color: '#0F172A', fontSize: 12.5, flex: 1, flexShrink: 1, marginRight: 8, ...makeFontStyle('900') },
  claimDate: { color: '#64748B', fontSize: 11.5 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  typeBadge: { backgroundColor: '#FEF9C3', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  typeBadgeText: { color: '#854D0E', fontSize: 11, ...makeFontStyle('800') },
  faultBadge: { backgroundColor: '#E0F2FE', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  faultBadgeText: { color: '#0369A1', fontSize: 11, ...makeFontStyle('700') },
  claimMeta: { color: '#475569', fontSize: 11.5, flex: 1, flexShrink: 1, marginRight: 8 },
  claimReason: { color: '#0F172A', fontSize: 12.5, lineHeight: 17 },
  claimAmountsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  amtTag: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    fontSize: 11,
    color: '#334155',
  },
  claimFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 6,
  },
  impactText: { fontSize: 12.5, ...makeFontStyle('900') },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    gap: 10,
    maxHeight: '92%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  modalTitle: { fontSize: 15.5, color: '#0F172A', ...makeFontStyle('900'), flex: 1 },
  modalClose: { fontSize: 18, color: '#64748B', paddingHorizontal: 6 },
  inputLabel: { fontSize: 12, color: '#334155', marginTop: 10, marginBottom: 4, ...makeFontStyle('700') },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 11 : 8,
    fontSize: 13.5,
    color: '#0F172A',
  },
  twoCol: { flexDirection: 'row', gap: 10 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelBtnText: { color: '#334155', fontSize: 13.5, ...makeFontStyle('800') },
  submitBtn: {
    flex: 1.4,
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  submitBtnText: { color: '#0F172A', fontSize: 13.5, ...makeFontStyle('900') },
  evidencePhotoWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  evidencePhotoThumb: {
    width: 56,
    height: 56,
    borderRadius: 8,
    backgroundColor: '#E2E8F0',
  },
  evidencePhotoCaption: {
    flex: 1,
    fontSize: 12,
    color: '#1E293B',
    ...makeFontStyle('700'),
  },
  photoPreviewBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.92)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  photoPreviewCloseBtn: {
    position: 'absolute',
    top: 48,
    right: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    zIndex: 10,
  },
  photoPreviewCloseText: {
    color: '#FFFFFF',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  photoPreviewFull: {
    width: '100%',
    height: '78%',
  },
});
