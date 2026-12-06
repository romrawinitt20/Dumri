import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import {
  PlatformSettingsService,
  DEFAULT_PLATFORM_SETTINGS,
  type PlatformFinancialSettings,
} from '../services/platformSettingsService';
import { showAlert } from '../utils/alert';
import { makeFontStyle } from '../theme/typography';
import type { AdminAccountRecord } from '../types/database.types';

interface SuperAdminFeeSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  adminAccess: AdminAccountRecord | null | undefined;
  onSaved?: (settings: PlatformFinancialSettings) => void;
}

export function SuperAdminFeeSettingsModal({
  visible,
  onClose,
  adminAccess,
  onSaved,
}: SuperAdminFeeSettingsModalProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Form State
  const [gpPercent, setGpPercent] = useState('5');
  const [gpTier1MaxOrders, setGpTier1MaxOrders] = useState('500');
  const [gpTier1Percent, setGpTier1Percent] = useState('5');
  const [gpTier2MaxOrders, setGpTier2MaxOrders] = useState('1000');
  const [gpTier2Percent, setGpTier2Percent] = useState('7');
  const [gpTier3Percent, setGpTier3Percent] = useState('10');

  const [customerFeeEnabled, setCustomerFeeEnabled] = useState(true);
  const [customerFeeAmount, setCustomerFeeAmount] = useState('2');

  const [merchantFeeEnabled, setMerchantFeeEnabled] = useState(true);
  const [merchantFeeType, setMerchantFeeType] = useState<'tiered' | 'flat' | 'none'>('tiered');
  const [merchantFlatFee, setMerchantFlatFee] = useState('5');

  const [tier1Max, setTier1Max] = useState('200');
  const [tier1Fee, setTier1Fee] = useState('2');

  const [tier2Max, setTier2Max] = useState('500');
  const [tier2Fee, setTier2Fee] = useState('5');

  const [tier3Fee, setTier3Fee] = useState('7');

  // Ride Fares (มอเตอร์ไซค์ & รถยนต์แยกกัน)
  const [rideBikeBaseFare, setRideBikeBaseFare] = useState('20');
  const [rideBikeKmRate, setRideBikeKmRate] = useState('5');
  const [rideCarBaseFare, setRideCarBaseFare] = useState('35');
  const [rideCarKmRate, setRideCarKmRate] = useState('10');
  const [ridePlatformFee, setRidePlatformFee] = useState('2');

  // Laundry Service Settings (ซัก-อบผ้า)
  const [laundryWashDryFee, setLaundryWashDryFee] = useState('20');
  const [laundryWashDryFoldFee, setLaundryWashDryFoldFee] = useState('30');
  const [laundryPlatformFee, setLaundryPlatformFee] = useState('2');
  const [laundryOverweightPerKg, setLaundryOverweightPerKg] = useState('5');

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';

  useEffect(() => {
    if (visible) {
      loadSettings();
    }
  }, [visible]);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const s = await PlatformSettingsService.getSettings();
      setGpPercent(String(s.gp_percent ?? s.gp_tier_1_percent ?? 5));
      setGpTier1MaxOrders(String(s.gp_tier_1_max_orders ?? 500));
      setGpTier1Percent(String(s.gp_tier_1_percent ?? 5));
      setGpTier2MaxOrders(String(s.gp_tier_2_max_orders ?? 1000));
      setGpTier2Percent(String(s.gp_tier_2_percent ?? 7));
      setGpTier3Percent(String(s.gp_tier_3_percent ?? 10));
      setCustomerFeeEnabled(s.customer_fee_enabled);
      setCustomerFeeAmount(String(s.customer_fee_amount));

      setMerchantFeeEnabled(s.merchant_fee_enabled);
      setMerchantFeeType(s.merchant_fee_type);
      setMerchantFlatFee(String(s.merchant_flat_fee));

      setTier1Max(String(s.merchant_tier_1_max));
      setTier1Fee(String(s.merchant_tier_1_fee));

      setTier2Max(String(s.merchant_tier_2_max));
      setTier2Fee(String(s.merchant_tier_2_fee));

      setTier3Fee(String(s.merchant_tier_3_fee));

      setRideBikeBaseFare(String(s.ride_bike_base_fare ?? 20));
      setRideBikeKmRate(String(s.ride_bike_km_rate ?? 5));
      setRideCarBaseFare(String(s.ride_car_base_fare ?? 35));
      setRideCarKmRate(String(s.ride_car_km_rate ?? 10));
      setRidePlatformFee(String(s.ride_platform_fee ?? 2));

      setLaundryWashDryFee(String(s.laundry_wash_dry_fee ?? 20));
      setLaundryWashDryFoldFee(String(s.laundry_wash_dry_fold_fee ?? 30));
      setLaundryPlatformFee(String(s.laundry_platform_fee ?? 2));
      setLaundryOverweightPerKg(String(s.laundry_overweight_per_kg ?? 5));
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err?.message || 'ไม่สามารถโหลดการตั้งค่าได้');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!isSuperAdmin) {
      showAlert('จำกัดสิทธิ์', 'เฉพาะ Super Admin เท่านั้นที่สามารถเปลี่ยนค่า GP และค่าธรรมเนียมได้');
      return;
    }

    const t1Orders = parseFloat(gpTier1MaxOrders);
    const t1Gp = parseFloat(gpTier1Percent);
    const t2Orders = parseFloat(gpTier2MaxOrders);
    const t2Gp = parseFloat(gpTier2Percent);
    const t3Gp = parseFloat(gpTier3Percent);

    if (isNaN(t1Orders) || isNaN(t1Gp) || isNaN(t2Orders) || isNaN(t2Gp) || isNaN(t3Gp)) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุตัวเลขสำหรับขั้นบันได GP ร้านค้าให้ครบทุกช่อง');
      return;
    }
    if (t1Gp < 0 || t2Gp < 0 || t3Gp < 0 || t1Gp > 100 || t2Gp > 100 || t3Gp > 100) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุอัตรา GP ระหว่าง 0% ถึง 100%');
      return;
    }
    if (t2Orders <= t1Orders) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'เพดานออเดอร์ร้านทั่วไปต้องมากกว่าเพดานร้านใหม่');
      return;
    }

    const custAmountNum = parseFloat(customerFeeAmount);
    if (customerFeeEnabled && (isNaN(custAmountNum) || custAmountNum < 0)) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุค่าธรรมเนียมลูกค้าเป็นจำนวนเงินที่ถูกต้อง');
      return;
    }

    const t1Max = parseFloat(tier1Max);
    const t1Fee = parseFloat(tier1Fee);
    const t2Max = parseFloat(tier2Max);
    const t2Fee = parseFloat(tier2Fee);
    const t3Fee = parseFloat(tier3Fee);

    if (merchantFeeEnabled && merchantFeeType === 'tiered') {
      if (isNaN(t1Max) || isNaN(t1Fee) || isNaN(t2Max) || isNaN(t2Fee) || isNaN(t3Fee)) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณากรอกตัวเลขสำหรับขั้นบันไดร้านค้าให้ครบทุกช่อง');
        return;
      }
      if (t2Max <= t1Max) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'เพดานขั้นที่ 2 ต้องมากกว่าเพดานขั้นที่ 1');
        return;
      }
    }

    const bBase = parseFloat(rideBikeBaseFare);
    const bRate = parseFloat(rideBikeKmRate);
    const cBase = parseFloat(rideCarBaseFare);
    const cRate = parseFloat(rideCarKmRate);
    const rFee = parseFloat(ridePlatformFee);

    if (isNaN(bBase) || isNaN(bRate) || isNaN(cBase) || isNaN(cRate) || isNaN(rFee)) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุตัวเลขสำหรับค่าโดยสารรถยนต์และมอเตอร์ไซค์ให้ครบทุกช่อง');
      return;
    }

    const lWashDry = parseFloat(laundryWashDryFee);
    const lWashDryFold = parseFloat(laundryWashDryFoldFee);
    const lPlatformFee = parseFloat(laundryPlatformFee);
    const lOverweight = parseFloat(laundryOverweightPerKg);

    if (
      isNaN(lWashDry) || lWashDry < 0 ||
      isNaN(lWashDryFold) || lWashDryFold < 0 ||
      isNaN(lPlatformFee) || lPlatformFee < 0 ||
      isNaN(lOverweight) || lOverweight < 0
    ) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุตัวเลขค่าบริการรับซัก-อบผ้า (>= 0) ให้ครบทุกช่อง');
      return;
    }

    try {
      setSaving(true);
      const updated = await PlatformSettingsService.updateSettings(adminAccess, {
        gp_percent: t2Gp,
        gp_tier_1_max_orders: t1Orders,
        gp_tier_1_percent: t1Gp,
        gp_tier_2_max_orders: t2Orders,
        gp_tier_2_percent: t2Gp,
        gp_tier_3_percent: t3Gp,
        customer_fee_enabled: customerFeeEnabled,
        customer_fee_type: customerFeeEnabled ? 'flat' : 'free',
        customer_fee_amount: customerFeeEnabled ? custAmountNum : 0,
        merchant_fee_enabled: merchantFeeEnabled,
        merchant_fee_type: merchantFeeEnabled ? merchantFeeType : 'none',
        merchant_flat_fee: parseFloat(merchantFlatFee) || 0,
        merchant_tier_1_max: t1Max,
        merchant_tier_1_fee: t1Fee,
        merchant_tier_2_max: t2Max,
        merchant_tier_2_fee: t2Fee,
        merchant_tier_3_fee: t3Fee,
        ride_bike_base_fare: bBase,
        ride_bike_km_rate: bRate,
        ride_car_base_fare: cBase,
        ride_car_km_rate: cRate,
        ride_platform_fee: rFee,
        laundry_wash_dry_fee: lWashDry,
        laundry_wash_dry_fold_fee: lWashDryFold,
        laundry_platform_fee: lPlatformFee,
        laundry_overweight_per_kg: lOverweight,
      });

      showAlert(
        'บันทึกการตั้งค่าสำเร็จ 🎉',
        `• อัตรา GP ขั้นบันได: ร้านใหม่ ${updated.gp_tier_1_percent}% (< ${updated.gp_tier_1_max_orders} บิล) | ทั่วไป ${updated.gp_tier_2_percent}% | ยอดนิยม ${updated.gp_tier_3_percent}%\n• ลูกค้าจ่าย: ${
          updated.customer_fee_enabled ? `${updated.customer_fee_amount} ฿/ออเดอร์` : 'ฟรี (0฿)'
        }\n• ร้านค้าจ่าย: ${
          !updated.merchant_fee_enabled
            ? 'ฟรี (ไม่เก็บ)'
            : updated.merchant_fee_type === 'flat'
            ? `${updated.merchant_flat_fee} ฿ คงที่`
            : `ขั้นบันได (<${updated.merchant_tier_1_max}: ${updated.merchant_tier_1_fee}฿ | ${updated.merchant_tier_1_max}-${updated.merchant_tier_2_max}: ${updated.merchant_tier_2_fee}฿ | >=${updated.merchant_tier_2_max}: ${updated.merchant_tier_3_fee}฿)`
        }\n• เรียกรถ Dumri Bike: เริ่มต้น ${updated.ride_bike_base_fare}฿ (+${updated.ride_bike_km_rate}฿/กม.)\n• เรียกรถ Dumri Car: เริ่มต้น ${updated.ride_car_base_fare}฿ (+${updated.ride_car_km_rate}฿/กม.)\n• ซัก-อบผ้า: ค่าบริการ ${updated.laundry_wash_dry_fee ?? 20}฿ / พับ ${updated.laundry_wash_dry_fold_fee ?? 30}฿ • ค่าระบบ ${updated.laundry_platform_fee ?? 2}฿/ฝั่ง • เกิน 20 กก. +${updated.laundry_overweight_per_kg ?? 5}฿/กก.\n\nระบบทุกหน้าจอจะคำนวณตามการตั้งค่าใหม่นี้ทันที!`
      );
      if (onSaved) onSaved(updated);
      onClose();
    } catch (err: any) {
      showAlert('บันทึกไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาดในการบันทึก');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!isSuperAdmin) return;
    try {
      setSaving(true);
      const reset = await PlatformSettingsService.resetToDefaults(adminAccess);
      setGpPercent('5');
      setGpTier1MaxOrders('500');
      setGpTier1Percent('5');
      setGpTier2MaxOrders('1000');
      setGpTier2Percent('7');
      setGpTier3Percent('10');
      setCustomerFeeEnabled(reset.customer_fee_enabled);
      setCustomerFeeAmount(String(reset.customer_fee_amount));
      setMerchantFeeEnabled(reset.merchant_fee_enabled);
      setMerchantFeeType(reset.merchant_fee_type);
      setMerchantFlatFee(String(reset.merchant_flat_fee));
      setTier1Max(String(reset.merchant_tier_1_max));
      setTier1Fee(String(reset.merchant_tier_1_fee));
      setTier2Max(String(reset.merchant_tier_2_max));
      setTier2Fee(String(reset.merchant_tier_2_fee));
      setTier3Fee(String(reset.merchant_tier_3_fee));
      setRideBikeBaseFare('20');
      setRideBikeKmRate('5');
      setRideCarBaseFare('35');
      setRideCarKmRate('10');
      setRidePlatformFee('2');
      setLaundryWashDryFee('20');
      setLaundryWashDryFoldFee('30');
      setLaundryPlatformFee('2');
      setLaundryOverweightPerKg('5');
      showAlert('คืนค่าเริ่มต้นเรียบร้อย', 'ตั้งค่าเป็นมาตรฐาน Dumri: GP 5%, ลูกค้า 2 บ., ร้านค้า 2 บ. (คงที่), มอไซค์ 20+5/กม., รถยนต์ 35+10/กม., ซัก-อบ 20฿/พับ 30฿');
      if (onSaved) onSaved(reset);
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err?.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={styles.titleIcon}>⚙️</Text>
                <Text style={styles.modalTitle}>ตั้งค่า GP และค่าธรรมเนียมระบบ</Text>
              </View>
              <Text style={styles.modalSubtitle}>
                Super Admin Exclusive • เลือกผู้รับผิดชอบและอัตราค่าธรรมเนียมได้แบบยืดหยุ่น
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={{ padding: 40, alignItems: 'center' }}>
              <ActivityIndicator size="large" color="#FACC15" />
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 520 }}>
              {/* SECTION 1: MERCHANT GP RATE - TIERED STRUCTURE */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionBadge}>1</Text>
                  <Text style={styles.sectionTitle}>โครงสร้างค่าบริการ GP ร้านค้าแบบขั้นบันได (Tiered GP %)</Text>
                </View>
                <Text style={styles.sectionDesc}>
                  Dumri คิดค่า GP แบบขั้นบันไดตามจำนวนออเดอร์สะสมต่อเดือน เพื่อสนับสนุนร้านเปิดใหม่ หักเฉพาะยอดค่าอาหาร (Subtotal) ไม่หักเงินค่าส่งของไรเดอร์
                </Text>

                {/* Tier 1 Card: ร้านใหม่ */}
                <View style={styles.gpTierEditCard}>
                  <View style={styles.gpTierEditHeader}>
                    <Text style={[styles.gpTierEditBadge, { backgroundColor: '#DCFCE7', color: '#047857' }]}>🟢 Tier 1: ร้านใหม่ / เริ่มต้น</Text>
                    <Text style={styles.gpTierEditSub}>ยอดออเดอร์ 0 ถึง &lt; {gpTier1MaxOrders} บิล/เดือน</Text>
                  </View>
                  <View style={styles.gpTierInputsRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.subFieldLabel}>เพดานออเดอร์ขั้น 1:</Text>
                      <View style={styles.inputWithSuffixRow}>
                        <TextInput
                          style={styles.numericInput}
                          value={gpTier1MaxOrders}
                          onChangeText={setGpTier1MaxOrders}
                          keyboardType="numeric"
                          placeholder="500"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixText}>บิล</Text>
                      </View>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.subFieldLabel}>อัตรา GP ร้านใหม่:</Text>
                      <View style={styles.inputWithSuffixRow}>
                        <TextInput
                          style={[styles.numericInput, { color: '#047857' }]}
                          value={gpTier1Percent}
                          onChangeText={setGpTier1Percent}
                          keyboardType="numeric"
                          placeholder="5"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixText}>%</Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* Tier 2 Card: ร้านทั่วไป */}
                <View style={styles.gpTierEditCard}>
                  <View style={styles.gpTierEditHeader}>
                    <Text style={[styles.gpTierEditBadge, { backgroundColor: '#FEF9C3', color: '#B45309' }]}>🟡 Tier 2: ร้านทั่วไป (มาตรฐาน)</Text>
                    <Text style={styles.gpTierEditSub}>ยอดออเดอร์ {gpTier1MaxOrders} ถึง &lt; {gpTier2MaxOrders} บิล/เดือน</Text>
                  </View>
                  <View style={styles.gpTierInputsRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.subFieldLabel}>เพดานออเดอร์ขั้น 2:</Text>
                      <View style={styles.inputWithSuffixRow}>
                        <TextInput
                          style={styles.numericInput}
                          value={gpTier2MaxOrders}
                          onChangeText={setGpTier2MaxOrders}
                          keyboardType="numeric"
                          placeholder="1000"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixText}>บิล</Text>
                      </View>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.subFieldLabel}>อัตรา GP ร้านทั่วไป:</Text>
                      <View style={styles.inputWithSuffixRow}>
                        <TextInput
                          style={[styles.numericInput, { color: '#B45309' }]}
                          value={gpTier2Percent}
                          onChangeText={(val) => {
                            setGpTier2Percent(val);
                            setGpPercent(val);
                          }}
                          keyboardType="numeric"
                          placeholder="7"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixText}>%</Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* Tier 3 Card: ร้านยอดนิยม */}
                <View style={styles.gpTierEditCard}>
                  <View style={styles.gpTierEditHeader}>
                    <Text style={[styles.gpTierEditBadge, { backgroundColor: '#FFEDD5', color: '#C2410C' }]}>🔴 Tier 3: ร้านยอดนิยม / Top Tier</Text>
                    <Text style={styles.gpTierEditSub}>ยอดออเดอร์ตั้งแต่ {gpTier2MaxOrders} บิลขึ้นไป/เดือน</Text>
                  </View>
                  <View style={styles.gpTierInputsRow}>
                    <View style={{ flex: 2 }}>
                      <Text style={styles.subFieldLabel}>เงื่อนไขออเดอร์:</Text>
                      <View style={[styles.inputWithSuffixRow, { backgroundColor: '#F8FAFC' }]}>
                        <Text style={{ color: '#334155', fontSize: 13, paddingHorizontal: 12 }}>≥ {gpTier2MaxOrders} บิล/เดือน</Text>
                      </View>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.subFieldLabel}>อัตรา GP ยอดนิยม:</Text>
                      <View style={styles.inputWithSuffixRow}>
                        <TextInput
                          style={[styles.numericInput, { color: '#C2410C' }]}
                          value={gpTier3Percent}
                          onChangeText={setGpTier3Percent}
                          keyboardType="numeric"
                          placeholder="10"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixText}>%</Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* Quick Presets for Tiers */}
                <Text style={[styles.subFieldLabel, { marginTop: 10 }]}>ชุดตัวเลือกขั้นบันไดสำเร็จรูป:</Text>
                <View style={styles.presetChipRow}>
                  {[
                    { label: 'ค่าเริ่มต้น (5% / 7% / 10%)', t1: '5', t2: '7', t3: '10' },
                    { label: 'หนุนร้านใหม่ (3% / 5% / 7%)', t1: '3', t2: '5', t3: '7' },
                    { label: 'เรทประหยัด (4% / 6% / 8%)', t1: '4', t2: '6', t3: '8' },
                  ].map((preset) => (
                    <TouchableOpacity
                      key={preset.label}
                      style={[
                        styles.presetChip,
                        gpTier1Percent === preset.t1 && gpTier2Percent === preset.t2 && styles.presetChipActive,
                      ]}
                      onPress={() => {
                        setGpTier1Percent(preset.t1);
                        setGpTier2Percent(preset.t2);
                        setGpTier3Percent(preset.t3);
                        setGpPercent(preset.t2);
                      }}
                    >
                      <Text
                        style={[
                          styles.presetChipText,
                          gpTier1Percent === preset.t1 && gpTier2Percent === preset.t2 && styles.presetChipTextActive,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* SECTION 2: CUSTOMER PLATFORM FEE */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionBadge}>2</Text>
                  <Text style={styles.sectionTitle}>ค่าบริการระบบฝั่งลูกค้า (Customer Platform Fee)</Text>
                </View>
                <Text style={styles.sectionDesc}>
                  กำหนดว่าลูกค้าต้องจ่ายค่าบริการระบบต่อออเดอร์หรือไม่
                </Text>

                {/* Toggle Enable / Disable */}
                <View style={styles.toggleRow}>
                  <TouchableOpacity
                    style={[styles.toggleBtn, customerFeeEnabled && styles.toggleBtnActive]}
                    onPress={() => setCustomerFeeEnabled(true)}
                  >
                    <Text
                      style={[
                        styles.toggleBtnText,
                        customerFeeEnabled && styles.toggleBtnTextActive,
                      ]}
                    >
                      ✓ เรียกเก็บจากลูกค้า
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.toggleBtn, !customerFeeEnabled && styles.toggleBtnActive]}
                    onPress={() => setCustomerFeeEnabled(false)}
                  >
                    <Text
                      style={[
                        styles.toggleBtnText,
                        !customerFeeEnabled && styles.toggleBtnTextActive,
                      ]}
                    >
                      ✕ ลูกค้าใช้ฟรี (0 บาท)
                    </Text>
                  </TouchableOpacity>
                </View>

                {customerFeeEnabled && (
                  <View style={{ marginTop: 10 }}>
                    <Text style={styles.subFieldLabel}>จำนวนเงินที่ลูกค้าต้องจ่าย:</Text>
                    <View style={styles.inputWithSuffixRow}>
                      <TextInput
                        style={styles.numericInput}
                        value={customerFeeAmount}
                        onChangeText={setCustomerFeeAmount}
                        keyboardType="numeric"
                        placeholder="เช่น 2"
                        placeholderTextColor="#94A3B8"
                      />
                      <Text style={styles.suffixText}>บาท / ออเดอร์</Text>
                    </View>

                    <View style={styles.presetChipRow}>
                      {['1', '2', '3', '5'].map((amount) => (
                        <TouchableOpacity
                          key={amount}
                          style={[
                            styles.presetChip,
                            customerFeeAmount === amount && styles.presetChipActive,
                          ]}
                          onPress={() => setCustomerFeeAmount(amount)}
                        >
                          <Text
                            style={[
                              styles.presetChipText,
                              customerFeeAmount === amount && styles.presetChipTextActive,
                            ]}
                          >
                            {amount} บาท {amount === '2' ? '(ปัจจุบัน)' : ''}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                )}
              </View>

              {/* SECTION 3: MERCHANT PLATFORM FEE */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionBadge}>3</Text>
                  <Text style={styles.sectionTitle}>ค่าบริการระบบฝั่งร้านค้า (Merchant Platform Fee)</Text>
                </View>
                <Text style={styles.sectionDesc}>
                  เลือกรูปแบบการเรียกเก็บค่าบริการระบบจากร้านค้า (หักเมื่อสำเร็จออเดอร์)
                </Text>

                {/* Mode Selector */}
                <View style={styles.modeRow}>
                  <TouchableOpacity
                    style={[
                      styles.modeBtn,
                      merchantFeeEnabled && merchantFeeType === 'tiered' && styles.modeBtnActive,
                    ]}
                    onPress={() => {
                      setMerchantFeeEnabled(true);
                      setMerchantFeeType('tiered');
                    }}
                  >
                    <Text
                      style={[
                        styles.modeBtnText,
                        merchantFeeEnabled && merchantFeeType === 'tiered' && styles.modeBtnTextActive,
                      ]}
                    >
                      📊 ตามขั้นบันได (Tiered)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.modeBtn,
                      merchantFeeEnabled && merchantFeeType === 'flat' && styles.modeBtnActive,
                    ]}
                    onPress={() => {
                      setMerchantFeeEnabled(true);
                      setMerchantFeeType('flat');
                    }}
                  >
                    <Text
                      style={[
                        styles.modeBtnText,
                        merchantFeeEnabled && merchantFeeType === 'flat' && styles.modeBtnTextActive,
                      ]}
                    >
                      💵 อัตราคงที่ (Flat)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.modeBtn, !merchantFeeEnabled && styles.modeBtnActive]}
                    onPress={() => setMerchantFeeEnabled(false)}
                  >
                    <Text style={[styles.modeBtnText, !merchantFeeEnabled && styles.modeBtnTextActive]}>
                      🚫 ยกเว้นร้านค้า
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Tiered Config Inputs */}
                {merchantFeeEnabled && merchantFeeType === 'tiered' && (
                  <View style={styles.tierBox}>
                    <Text style={styles.tierBoxTitle}>ตั้งค่าอัตราขั้นบันไดร้านค้า:</Text>

                    <View style={styles.tierInputRow}>
                      <Text style={styles.tierInputLabel}>ขั้นที่ 1 (ยอดต่ำกว่า):</Text>
                      <TextInput
                        style={styles.tierInputSm}
                        value={tier1Max}
                        onChangeText={setTier1Max}
                        keyboardType="numeric"
                      />
                      <Text style={styles.tierTextMid}>บ. คิดค่าบริการ</Text>
                      <TextInput
                        style={styles.tierInputSmFee}
                        value={tier1Fee}
                        onChangeText={setTier1Fee}
                        keyboardType="numeric"
                      />
                      <Text style={styles.tierTextEnd}>บ.</Text>
                    </View>

                    <View style={styles.tierInputRow}>
                      <Text style={styles.tierInputLabel}>ขั้นที่ 2 (ยอดไม่เกิน):</Text>
                      <TextInput
                        style={styles.tierInputSm}
                        value={tier2Max}
                        onChangeText={setTier2Max}
                        keyboardType="numeric"
                      />
                      <Text style={styles.tierTextMid}>บ. คิดค่าบริการ</Text>
                      <TextInput
                        style={styles.tierInputSmFee}
                        value={tier2Fee}
                        onChangeText={setTier2Fee}
                        keyboardType="numeric"
                      />
                      <Text style={styles.tierTextEnd}>บ.</Text>
                    </View>

                    <View style={styles.tierInputRow}>
                      <Text style={styles.tierInputLabel}>ขั้นที่ 3 (ยอดตั้งแต่ {tier2Max}บ. ขึ้นไป):</Text>
                      <View style={{ flex: 1 }} />
                      <Text style={styles.tierTextMid}>คิดค่าบริการ</Text>
                      <TextInput
                        style={styles.tierInputSmFee}
                        value={tier3Fee}
                        onChangeText={setTier3Fee}
                        keyboardType="numeric"
                      />
                      <Text style={styles.tierTextEnd}>บ.</Text>
                    </View>
                  </View>
                )}

                {/* Flat Config Input */}
                {merchantFeeEnabled && merchantFeeType === 'flat' && (
                  <View style={{ marginTop: 10 }}>
                    <Text style={styles.subFieldLabel}>ค่าบริการร้านค้าแบบคงที่ต่อออเดอร์:</Text>
                    <View style={styles.inputWithSuffixRow}>
                      <TextInput
                        style={styles.numericInput}
                        value={merchantFlatFee}
                        onChangeText={setMerchantFlatFee}
                        keyboardType="numeric"
                        placeholder="เช่น 5"
                        placeholderTextColor="#94A3B8"
                      />
                      <Text style={styles.suffixText}>บาท / ออเดอร์</Text>
                    </View>
                  </View>
                )}
              </View>

              {/* SECTION 4: RIDE FARE STRUCTURE (BIKE & CAR SEPARATED) */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionBadge}>4</Text>
                  <Text style={styles.sectionTitle}>ค่าโดยสารเรียกรถรับ-ส่ง (Dumri Bike & Car)</Text>
                </View>
                <Text style={styles.sectionDesc}>
                  กำหนดอัตราค่าโดยสารแยกประเภทระหว่าง มอเตอร์ไซค์ และ รถยนต์ ให้ปรับเปลี่ยนได้ยืดหยุ่นในอนาคต
                </Text>

                {/* 🛵 Dumri Bike */}
                <View style={styles.rideVehicleBox}>
                  <View style={styles.rideVehicleHeader}>
                    <Text style={styles.rideVehicleTitle}>🛵 มอเตอร์ไซค์ (Dumri Bike)</Text>
                    <Text style={styles.rideVehicleSub}>เดินทางเดี่ยว รวดเร็ว คล่องตัวในอำเภอ</Text>
                  </View>
                  <View style={styles.rideInputsRow}>
                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ราคาเริ่มต้น (กม. แรก):</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={rideBikeBaseFare}
                          onChangeText={setRideBikeBaseFare}
                          keyboardType="numeric"
                          placeholder="20"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บาท</Text>
                      </View>
                    </View>
                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ค่าบริการต่อ กม. ถัดไป:</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={rideBikeKmRate}
                          onChangeText={setRideBikeKmRate}
                          keyboardType="numeric"
                          placeholder="5"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บ./กม.</Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* 🚗 Dumri Car */}
                <View style={[styles.rideVehicleBox, { marginTop: 10 }]}>
                  <View style={styles.rideVehicleHeader}>
                    <Text style={styles.rideVehicleTitle}>🚗 รถยนต์ (Dumri Car)</Text>
                    <Text style={styles.rideVehicleSub}>เดินทางสะดวกสบาย 1-4 ท่าน หรือเดินทางข้ามอำเภอ</Text>
                  </View>
                  <View style={styles.rideInputsRow}>
                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ราคาเริ่มต้น (กม. แรก):</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={rideCarBaseFare}
                          onChangeText={setRideCarBaseFare}
                          keyboardType="numeric"
                          placeholder="35"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บาท</Text>
                      </View>
                    </View>
                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ค่าบริการต่อ กม. ถัดไป:</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={rideCarKmRate}
                          onChangeText={setRideCarKmRate}
                          keyboardType="numeric"
                          placeholder="10"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บ./กม.</Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* 🛡️ Platform Fee per ride */}
                <View style={[styles.rideVehicleBox, { marginTop: 10, borderColor: '#CBD5E1' }]}>
                  <View style={{ marginBottom: 6 }}>
                    <Text style={[styles.rideVehicleTitle, { color: '#0F172A' }]}>🛡️ ค่าบริการระบบเรียกรถ (Platform Fee)</Text>
                    <Text style={styles.rideVehicleSub}>เรียกเก็บต่อเที่ยวเพื่อดูแลระบบความปลอดภัย (ฝั่งผู้โดยสาร)</Text>
                  </View>
                  <View style={styles.inputWithSuffixRow}>
                    <TextInput
                      style={styles.numericInput}
                      value={ridePlatformFee}
                      onChangeText={setRidePlatformFee}
                      keyboardType="numeric"
                      placeholder="2"
                      placeholderTextColor="#94A3B8"
                    />
                    <Text style={styles.suffixText}>บาท / เที่ยว</Text>
                  </View>
                </View>

                {/* Ride Policy Notice */}
                <View style={styles.ridePolicyNotice}>
                  <Text style={styles.ridePolicyNoticeText}>
                    💡 คนขับรับค่าโดยสารเต็ม 100% (ไม่หัก GP) คิดค่าบริการระบบคงที่ {ridePlatformFee || '2'} บาท/เที่ยว ไม่มีคิดราคาเพิ่มตามช่วงเวลาหรือรถติด
                  </Text>
                </View>
              </View>

              {/* SECTION 5: DUMRI LAUNDRY SERVICE SETTINGS */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionBadge, { backgroundColor: '#E0F2FE', color: '#0369A1' }]}>5</Text>
                  <Text style={styles.sectionTitle}>🧺 บริการรับซัก-อบผ้า (DUMRI Laundry)</Text>
                </View>
                <Text style={styles.sectionDesc}>
                  กำหนดค่าบริการคนซัก, ค่าบริการระบบต่อฝั่ง และค่าน้ำหนักเกิน 20 กก. (GP 0% ค่าตู้/ซอง • ค่ารอบไรเดอร์อิงเรทส่งอาหาร 7 ช่วง × 2 ขา)
                </Text>

                <View style={[styles.rideVehicleBox, { borderColor: '#BAE6FD', backgroundColor: '#F0F9FF' }]}>
                  <View style={styles.rideInputsRow}>
                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ค่าบริการคนซัก (ซัก-อบ):</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={laundryWashDryFee}
                          onChangeText={setLaundryWashDryFee}
                          keyboardType="numeric"
                          placeholder="20"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บ./งาน</Text>
                      </View>
                    </View>

                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ค่าบริการคนซัก (ซัก-อบ-พับ):</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={laundryWashDryFoldFee}
                          onChangeText={setLaundryWashDryFoldFee}
                          keyboardType="numeric"
                          placeholder="30"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บ./งาน</Text>
                      </View>
                    </View>
                  </View>

                  <View style={[styles.rideInputsRow, { marginTop: 10 }]}>
                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ค่าบริการระบบ (ฝั่งละ):</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={laundryPlatformFee}
                          onChangeText={setLaundryPlatformFee}
                          keyboardType="numeric"
                          placeholder="2"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บ./ฝั่ง</Text>
                      </View>
                    </View>

                    <View style={styles.rideInputCol}>
                      <Text style={styles.rideInputLabel}>ค่าส่งน้ำหนักเกิน 20 กก.:</Text>
                      <View style={styles.rideInputWithSuffix}>
                        <TextInput
                          style={styles.numericInputSm}
                          value={laundryOverweightPerKg}
                          onChangeText={setLaundryOverweightPerKg}
                          keyboardType="numeric"
                          placeholder="5"
                          placeholderTextColor="#94A3B8"
                        />
                        <Text style={styles.suffixTextSm}>บ./กก.</Text>
                      </View>
                    </View>
                  </View>
                </View>

                <View style={[styles.ridePolicyNotice, { marginTop: 10, backgroundColor: '#F0F9FF', borderColor: '#BAE6FD' }]}>
                  <Text style={[styles.ridePolicyNoticeText, { color: '#0369A1' }]}>
                    💡 GP 0% บนค่าหยอดเหรียญเครื่องซัก/อบและค่าน้ำยาซอง • ค่ารอบไรเดอร์อิงเรทส่งอาหาร 7 ช่วง × 2 ขาอิสระ (รับเต็ม 100%)
                  </Text>
                </View>
              </View>

              {/* SUMMARY PAYER RECAP */}
              <View style={styles.summaryRecapCard}>
                <Text style={styles.summaryRecapTitle}>📋 สรุปใครต้องจ่ายค่าอะไรในระบบ (Live Matrix):</Text>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🍽️ ฝั่งลูกค้า:</Text>
                  <Text style={styles.recapDesc}>
                    ค่าอาหาร + ค่าจัดส่ง 100% ให้ไรเดอร์ +{' '}
                    <Text style={{ color: '#B45309', fontWeight: '800' }}>
                      {customerFeeEnabled ? `ค่าบริการระบบ ${customerFeeAmount} บ.` : 'ฟรีค่าระบบ (0บ.)'}
                    </Text>
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🏪 ฝั่งร้านค้า:</Text>
                  <Text style={styles.recapDesc}>
                    ค่า GP <Text style={{ color: '#B45309', fontWeight: '800' }}>{gpPercent}%</Text> +{' '}
                    <Text style={{ color: '#B45309', fontWeight: '800' }}>
                      {!merchantFeeEnabled
                        ? 'ไม่คิดค่าบริการระบบ'
                        : merchantFeeType === 'flat'
                        ? `ค่าบริการระบบ ${merchantFlatFee} บ.`
                        : `ค่าบริการระบบขั้นบันได (${tier1Fee}/${tier2Fee}/${tier3Fee} บ.)`}
                    </Text>
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🛵 ฝั่งไรเดอร์:</Text>
                  <Text style={styles.recapDesc}>
                    ได้รับค่าจัดส่งเต็ม 100% เสมอ (แพลตฟอร์มไม่หักค่ารอบจากไรเดอร์)
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🍽️ ส่งอาหาร:</Text>
                  <Text style={styles.recapDesc}>
                    เริ่ม 15฿ (0–1 กม.) • +1฿/100 ม. (ถึง 1.5 กม.) • +1฿/200 ม. (ถึง 2.5 กม.) • +1฿/500 ม. (ถึง 5 กม.=30฿) • +5/+7/+10฿/กม. (ไรเดอร์รับ 100%)
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🚗 เรียกรถ/ซื้อของ/พัสดุ:</Text>
                  <Text style={styles.recapDesc}>
                    🛵 มอเตอร์ไซค์ {rideBikeBaseFare}฿ (+{rideBikeKmRate}฿/กม.) | 🚗 รถยนต์ {rideCarBaseFare}฿ (+{rideCarKmRate}฿/กม.) • คนขับรับ 100%
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🧺 ซัก-อบผ้า:</Text>
                  <Text style={styles.recapDesc}>
                    ซัก-อบ {laundryWashDryFee}฿ / พับ {laundryWashDryFoldFee}฿ • GP 0% ค่าตู้/น้ำยา • ค่าระบบ {laundryPlatformFee}฿/ฝั่ง • เกิน 20 กก. +{laundryOverweightPerKg}฿/กก.
                  </Text>
                </View>
              </View>
            </ScrollView>
          )}

          {/* Action Buttons */}
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={styles.resetBtn}
              onPress={handleReset}
              disabled={saving}
            >
              <Text style={styles.resetBtnText}>🔄 คืนค่ามาตรฐาน</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.saveBtn}
              onPress={handleSave}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <Text style={styles.saveBtnText}>💾 บันทึกการตั้งค่าใหม่</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 580,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 20,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  titleIcon: {
    fontSize: 22,
  },
  modalTitle: {
    fontSize: 18,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    color: '#475569',
    fontSize: 16,
    fontWeight: '700',
  },
  gpTierEditCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 10,
    gap: 8,
  },
  gpTierEditHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpTierEditBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
  },
  gpTierEditSub: {
    color: '#475569',
    fontSize: 11,
  },
  gpTierInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sectionBlock: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  sectionBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FACC15',
    color: '#000000',
    textAlign: 'center',
    lineHeight: 22,
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  sectionTitle: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  sectionDesc: {
    fontSize: 12,
    color: '#475569',
    marginBottom: 10,
    lineHeight: 17,
  },
  inputWithSuffixRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
  },
  numericInput: {
    flex: 1,
    color: '#0F172A',
    fontSize: 16,
    ...makeFontStyle('800'),
  },
  suffixText: {
    color: '#B45309',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  presetChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  presetChip: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  presetChipActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  presetChipText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
  },
  presetChipTextActive: {
    color: '#B45309',
    fontWeight: '800',
  },
  toggleRow: {
    flexDirection: 'row',
    gap: 8,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  toggleBtnActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  toggleBtnText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  toggleBtnTextActive: {
    color: '#B45309',
    fontWeight: '900',
  },
  subFieldLabel: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '700',
    marginBottom: 6,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  modeBtnText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
  },
  modeBtnTextActive: {
    color: '#B45309',
    fontWeight: '900',
  },
  tierBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginTop: 10,
    gap: 8,
  },
  tierBoxTitle: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  tierInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tierInputLabel: {
    color: '#475569',
    fontSize: 12,
    minWidth: 110,
  },
  tierInputSm: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 6,
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
    width: 55,
    height: 32,
    textAlign: 'center',
    padding: 0,
  },
  tierInputSmFee: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 6,
    color: '#B45309',
    fontSize: 13,
    fontWeight: '900',
    width: 45,
    height: 32,
    textAlign: 'center',
    padding: 0,
  },
  tierTextMid: {
    color: '#334155',
    fontSize: 12,
  },
  tierTextEnd: {
    color: '#334155',
    fontSize: 12,
  },
  summaryRecapCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 12,
    gap: 6,
  },
  summaryRecapTitle: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '800',
    marginBottom: 2,
  },
  recapLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  recapRole: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '800',
    minWidth: 80,
  },
  recapDesc: {
    flex: 1,
    fontSize: 12,
    color: '#475569',
    lineHeight: 17,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  resetBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  saveBtn: {
    flex: 1.8,
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#000000',
    fontSize: 14,
    ...makeFontStyle('900'),
  },
  rideVehicleBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
  },
  rideVehicleHeader: {
    marginBottom: 8,
  },
  rideVehicleTitle: {
    color: '#B45309',
    fontSize: 13,
    fontWeight: '800',
  },
  rideVehicleSub: {
    color: '#475569',
    fontSize: 11,
    marginTop: 2,
  },
  rideInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  rideInputCol: {
    flex: 1,
  },
  rideInputLabel: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  rideInputWithSuffix: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 38,
  },
  numericInputSm: {
    flex: 1,
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  suffixTextSm: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '700',
  },
  ridePolicyNotice: {
    marginTop: 8,
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  ridePolicyNoticeText: {
    color: '#1D4ED8',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
  },
});
