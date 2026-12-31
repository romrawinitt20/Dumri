import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import {
  PlatformSettingsService,
  type PlatformFinancialSettings,
} from '../services/platformSettingsService';
import {
  computeFoodTierFeeWithConfig,
  resolveFoodTierBoundaries,
} from '../utils/pricing';
import { showAlert } from '../utils/alert';
import { makeFontStyle } from '../theme/typography';
import type { AdminAccountRecord } from '../types/database.types';

export type FeeSettingsModalTab = 'all' | 'delivery' | 'gp';

interface SuperAdminFeeSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  adminAccess: AdminAccountRecord | null | undefined;
  initialTab?: FeeSettingsModalTab;
  onSaved?: (settings: PlatformFinancialSettings) => void;
}

export function SuperAdminFeeSettingsModal({
  visible,
  onClose,
  adminAccess,
  initialTab = 'all',
  onSaved,
}: SuperAdminFeeSettingsModalProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [activeTab, setActiveTab] = useState<FeeSettingsModalTab>(initialTab);

  // Form State — GP & Platform Fees
  const [gpPercent, setGpPercent] = useState('3');
  const [gpTier1MaxOrders, setGpTier1MaxOrders] = useState('500');
  const [gpTier1Percent, setGpTier1Percent] = useState('3');
  const [gpTier2MaxOrders, setGpTier2MaxOrders] = useState('1000');
  const [gpTier2Percent, setGpTier2Percent] = useState('7');
  const [gpTier3Percent, setGpTier3Percent] = useState('10');

  const [customerFeeEnabled, setCustomerFeeEnabled] = useState(true);
  const [customerFeeAmount, setCustomerFeeAmount] = useState('2');

  const [merchantFeeEnabled, setMerchantFeeEnabled] = useState(true);
  const [merchantFeeType, setMerchantFeeType] = useState<'tiered' | 'flat' | 'none'>('flat');
  const [merchantFlatFee, setMerchantFlatFee] = useState('2');

  const [tier1Max, setTier1Max] = useState('200');
  const [tier1Fee, setTier1Fee] = useState('2');

  const [tier2Max, setTier2Max] = useState('500');
  const [tier2Fee, setTier2Fee] = useState('5');

  const [tier3Fee, setTier3Fee] = useState('7');

  // Food Delivery 7-Tier Continuous Rates & Multi-Shop Hop Fees
  const [foodBaseFare, setFoodBaseFare] = useState('15');
  const [foodTier2Rate, setFoodTier2Rate] = useState('10');
  const [foodTier3Rate, setFoodTier3Rate] = useState('5');
  const [foodTier4Rate, setFoodTier4Rate] = useState('2');
  const [foodTier5Rate, setFoodTier5Rate] = useState('5');
  const [foodTier6Rate, setFoodTier6Rate] = useState('7');
  const [foodTier7Rate, setFoodTier7Rate] = useState('10');
  const [bundleHopBaseFee, setBundleHopBaseFee] = useState('5');
  const [bundleHopPerKmRate, setBundleHopPerKmRate] = useState('5');

  // Express Parcel Rates (Bike uses Food 7-tier + weight; Car has dedicated rate + weight)
  const [parcelFreeWeightKg, setParcelFreeWeightKg] = useState('20');
  const [parcelOverweightPerKg, setParcelOverweightPerKg] = useState('5');
  const [parcelCarBaseFare, setParcelCarBaseFare] = useState('35');
  const [parcelCarKmRate, setParcelCarKmRate] = useState('10');

  // Ride Fares (มอเตอร์ไซค์ & รถยนต์แยกกัน)
  const [rideBikeBaseFare, setRideBikeBaseFare] = useState('20');
  const [rideBikeKmRate, setRideBikeKmRate] = useState('5');
  const [rideCarBaseFare, setRideCarBaseFare] = useState('35');
  const [rideCarKmRate, setRideCarKmRate] = useState('10');
  const [ridePlatformFee, setRidePlatformFee] = useState('2');

  // Laundry Service Settings (ซัก-อบผ้า — default 25/35฿)
  const [laundryWashDryFee, setLaundryWashDryFee] = useState('25');
  const [laundryWashDryFoldFee, setLaundryWashDryFoldFee] = useState('35');
  const [laundryPlatformFee, setLaundryPlatformFee] = useState('2');
  const [laundryOverweightPerKg, setLaundryOverweightPerKg] = useState('5');

  // Live Fare Simulator Inputs
  const [simKm, setSimKm] = useState('3.2');
  const [simKg, setSimKg] = useState('10');
  const [simShopHopKm, setSimShopHopKm] = useState('0.8');

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab || 'all');
      loadSettings();
    }
  }, [visible, initialTab]);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const s = await PlatformSettingsService.getSettings();
      setGpPercent(String(s.gp_percent ?? s.gp_tier_1_percent ?? 3));
      setGpTier1MaxOrders(String(s.gp_tier_1_max_orders ?? 500));
      setGpTier1Percent(String(s.gp_tier_1_percent ?? 3));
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

      setFoodBaseFare(String(s.food_base_fare ?? 15));
      setFoodTier2Rate(String(s.food_tier2_per_km ?? 10));
      setFoodTier3Rate(String(s.food_tier3_per_km ?? 5));
      setFoodTier4Rate(String(s.food_tier4_per_km ?? 2));
      setFoodTier5Rate(String(s.food_tier5_per_km ?? 5));
      setFoodTier6Rate(String(s.food_tier6_per_km ?? 7));
      setFoodTier7Rate(String(s.food_tier7_per_km ?? 10));
      setBundleHopBaseFee(String(s.bundle_hop_base_fee ?? 5));
      setBundleHopPerKmRate(String(s.bundle_hop_per_km_rate ?? 5));

      setParcelFreeWeightKg(String(s.parcel_free_weight_kg ?? 20));
      setParcelOverweightPerKg(String(s.parcel_overweight_per_kg ?? 5));
      setParcelCarBaseFare(String(s.parcel_car_base_fare ?? s.ride_car_base_fare ?? 35));
      setParcelCarKmRate(String(s.parcel_car_km_rate ?? s.ride_car_km_rate ?? 10));

      setRideBikeBaseFare(String(s.ride_bike_base_fare ?? 20));
      setRideBikeKmRate(String(s.ride_bike_km_rate ?? 5));
      setRideCarBaseFare(String(s.ride_car_base_fare ?? 35));
      setRideCarKmRate(String(s.ride_car_km_rate ?? 10));
      setRidePlatformFee(String(s.ride_platform_fee ?? 2));

      setLaundryWashDryFee(String(s.laundry_wash_dry_fee ?? 25));
      setLaundryWashDryFoldFee(String(s.laundry_wash_dry_fold_fee ?? 35));
      setLaundryPlatformFee(String(s.laundry_platform_fee ?? 2));
      setLaundryOverweightPerKg(String(s.laundry_overweight_per_kg ?? 5));
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err?.message || 'ไม่สามารถโหลดการตั้งค่าได้');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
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
    const flatVal = parseFloat(merchantFlatFee);

    if (merchantFeeEnabled && merchantFeeType === 'flat') {
      if (isNaN(flatVal) || flatVal < 0) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณากรอกค่าบริการร้านค้าแบบคงที่เป็นตัวเลข (>= 0)');
        return;
      }
    }

    if (merchantFeeEnabled && merchantFeeType === 'tiered') {
      if (
        isNaN(t1Max) || isNaN(t1Fee) || isNaN(t2Max) || isNaN(t2Fee) || isNaN(t3Fee) ||
        t1Fee < 0 || t2Fee < 0 || t3Fee < 0
      ) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณากรอกตัวเลขสำหรับขั้นบันไดร้านค้า (>= 0) ให้ครบทุกช่อง');
        return;
      }
      if (t2Max <= t1Max) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'เพดานขั้นที่ 2 ต้องมากกว่าเพดานขั้นที่ 1');
        return;
      }
    }

    const safeFlatFee = Number.isFinite(flatVal) && flatVal >= 0 ? flatVal : 2;
    const safeT1Max = Number.isFinite(t1Max) && t1Max > 0 ? t1Max : 200;
    const safeT1Fee = Number.isFinite(t1Fee) && t1Fee >= 0 ? t1Fee : 2;
    const safeT2Max = Number.isFinite(t2Max) && t2Max > safeT1Max ? t2Max : Math.max(safeT1Max + 1, 500);
    const safeT2Fee = Number.isFinite(t2Fee) && t2Fee >= 0 ? t2Fee : 5;
    const safeT3Fee = Number.isFinite(t3Fee) && t3Fee >= 0 ? t3Fee : 7;

    const fBase = parseFloat(foodBaseFare);
    const fR2 = parseFloat(foodTier2Rate);
    const fR3 = parseFloat(foodTier3Rate);
    const fR4 = parseFloat(foodTier4Rate);
    const fR5 = parseFloat(foodTier5Rate);
    const fR6 = parseFloat(foodTier6Rate);
    const fR7 = parseFloat(foodTier7Rate);
    const hBase = parseFloat(bundleHopBaseFee);
    const hRate = parseFloat(bundleHopPerKmRate);

    if (
      [fBase, fR2, fR3, fR4, fR5, fR6, fR7, hBase, hRate].some(
        (n) => isNaN(n) || n < 0
      )
    ) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุตัวเลขค่าส่งอาหาร 7 ช่วงและค่าแวะร้านพ่วง (>= 0) ให้ครบทุกช่อง');
      return;
    }

    const pFreeKg = parseFloat(parcelFreeWeightKg);
    const pKgRate = parseFloat(parcelOverweightPerKg);
    const pCarBase = parseFloat(parcelCarBaseFare);
    const pCarRate = parseFloat(parcelCarKmRate);

    if (
      isNaN(pFreeKg) || pFreeKg < 0 || pFreeKg > 200 ||
      isNaN(pKgRate) || pKgRate < 0 ||
      isNaN(pCarBase) || pCarBase < 0 ||
      isNaN(pCarRate) || pCarRate < 0
    ) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุตัวเลขค่าส่งพัสดุและเกณฑ์น้ำหนัก (0–200 กก.) ให้ครบทุกช่อง');
      return;
    }

    const bBase = parseFloat(rideBikeBaseFare);
    const bRate = parseFloat(rideBikeKmRate);
    const cBase = parseFloat(rideCarBaseFare);
    const cRate = parseFloat(rideCarKmRate);
    const rFee = parseFloat(ridePlatformFee);

    if (
      isNaN(bBase) || bBase < 0 ||
      isNaN(bRate) || bRate < 0 ||
      isNaN(cBase) || cBase < 0 ||
      isNaN(cRate) || cRate < 0 ||
      isNaN(rFee) || rFee < 0
    ) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุตัวเลขสำหรับค่าโดยสารรถยนต์และมอเตอร์ไซค์ (>= 0) ให้ครบทุกช่อง');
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

    savingRef.current = true;
    try {
      setSaving(true);
      const updated = await PlatformSettingsService.updateSettings(adminAccess, {
        gp_percent: t1Gp,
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
        merchant_flat_fee: safeFlatFee,
        merchant_tier_1_max: safeT1Max,
        merchant_tier_1_fee: safeT1Fee,
        merchant_tier_2_max: safeT2Max,
        merchant_tier_2_fee: safeT2Fee,
        merchant_tier_3_fee: safeT3Fee,
        food_base_fare: Math.round(fBase),
        food_tier2_per_km: fR2,
        food_tier3_per_km: fR3,
        food_tier4_per_km: fR4,
        food_tier5_per_km: fR5,
        food_tier6_per_km: fR6,
        food_tier7_per_km: fR7,
        bundle_hop_base_fee: Math.round(hBase),
        bundle_hop_per_km_rate: Math.round(hRate),
        parcel_free_weight_kg: pFreeKg,
        parcel_overweight_per_kg: Math.round(pKgRate),
        parcel_car_base_fare: Math.round(pCarBase),
        parcel_car_km_rate: Math.round(pCarRate),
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
        `• ส่งอาหาร 7 ช่วง: เริ่มต้น ${updated.food_base_fare ?? 15}฿ • พ่วงร้าน +${updated.bundle_hop_base_fee ?? 5}฿ (+${updated.bundle_hop_per_km_rate ?? 5}฿/กม.)\n• ส่งพัสดุ (Express): มอไซค์อิงเรตอาหาร 7 ช่วง • รถยนต์ ${updated.parcel_car_base_fare ?? 35}฿ (+${updated.parcel_car_km_rate ?? 10}฿/กม.) • ฟรี ≤${updated.parcel_free_weight_kg ?? 20} กก. เกิน +${updated.parcel_overweight_per_kg ?? 5}฿/กก.\n• เรียกรถผู้โดยสาร: มอไซค์ ${updated.ride_bike_base_fare}฿ (+${updated.ride_bike_km_rate}฿/กม.) | รถยนต์ ${updated.ride_car_base_fare}฿ (+${updated.ride_car_km_rate}฿/กม.)\n• ซัก-อบผ้า: ค่าบริการ ${updated.laundry_wash_dry_fee ?? 25}฿ / พับ ${updated.laundry_wash_dry_fold_fee ?? 35}฿ • ค่าระบบ ${updated.laundry_platform_fee ?? 2}฿/ฝั่ง • เกิน 20 กก. +${updated.laundry_overweight_per_kg ?? 5}฿/กก./ขา\n\nซิงก์ลงฐานข้อมูลกลาง Supabase เรียบร้อยแล้ว!`
      );
      if (onSaved) onSaved(updated);
      onClose();
    } catch (err: any) {
      showAlert('บันทึกไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาดในการบันทึก');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (savingRef.current || !isSuperAdmin) return;
    savingRef.current = true;
    try {
      setSaving(true);
      const reset = await PlatformSettingsService.resetToDefaults(adminAccess);
      setGpPercent(String(reset.gp_percent ?? reset.gp_tier_1_percent ?? 3));
      setGpTier1MaxOrders('500');
      setGpTier1Percent(String(reset.gp_tier_1_percent ?? 3));
      setGpTier2MaxOrders('1000');
      setGpTier2Percent(String(reset.gp_tier_2_percent ?? 7));
      setGpTier3Percent(String(reset.gp_tier_3_percent ?? 10));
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
      setFoodBaseFare('15');
      setFoodTier2Rate('10');
      setFoodTier3Rate('5');
      setFoodTier4Rate('2');
      setFoodTier5Rate('5');
      setFoodTier6Rate('7');
      setFoodTier7Rate('10');
      setBundleHopBaseFee('5');
      setBundleHopPerKmRate('5');
      setParcelFreeWeightKg('20');
      setParcelOverweightPerKg('5');
      setParcelCarBaseFare('35');
      setParcelCarKmRate('10');
      setRideBikeBaseFare('20');
      setRideBikeKmRate('5');
      setRideCarBaseFare('35');
      setRideCarKmRate('10');
      setRidePlatformFee('2');
      setLaundryWashDryFee('25');
      setLaundryWashDryFoldFee('35');
      setLaundryPlatformFee('2');
      setLaundryOverweightPerKg('5');
      showAlert(
        'คืนค่าเริ่มต้นเรียบร้อย',
        'ตั้งค่าเป็นมาตรฐาน Dumri: GP 3% / 7% / 10%, ลูกค้า 2฿, ร้านค้า 2฿ (คงที่), อาหาร/พัสดุมอไซค์เริ่ม 15฿ (7 ช่วง), พัสดุฟรี ≤20 กก. เกิน +5฿/กก., พัสดุรถยนต์ 35+10/กม., เรียกรถมอไซค์ 20+5/กม. รถยนต์ 35+10/กม., ซัก-อบ 25฿/พับ 35฿'
      );
      if (onSaved) onSaved(reset);
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err?.message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Live preview calculations from unsaved form fields
  const previewFoodCfg = {
    food_base_fare: Math.max(0, parseFloat(foodBaseFare) || 0),
    food_tier2_per_km: Math.max(0, parseFloat(foodTier2Rate) || 0),
    food_tier3_per_km: Math.max(0, parseFloat(foodTier3Rate) || 0),
    food_tier4_per_km: Math.max(0, parseFloat(foodTier4Rate) || 0),
    food_tier5_per_km: Math.max(0, parseFloat(foodTier5Rate) || 0),
    food_tier6_per_km: Math.max(0, parseFloat(foodTier6Rate) || 0),
    food_tier7_per_km: Math.max(0, parseFloat(foodTier7Rate) || 0),
  };
  const liveFoodBounds = resolveFoodTierBoundaries(previewFoodCfg);
  const safeSimKm = Math.max(0, Math.min(200, parseFloat(simKm) || 0));
  const safeSimKg = Math.max(0, Math.min(200, parseFloat(simKg) || 0));
  const safeSimHopKm = Math.max(0, Math.min(5, parseFloat(simShopHopKm) || 0));
  const simFoodFee = computeFoodTierFeeWithConfig(safeSimKm, previewFoodCfg);
  const simHopBase = Math.max(0, Math.round(parseFloat(bundleHopBaseFee) || 0));
  const simHopRate = Math.max(0, Math.round(parseFloat(bundleHopPerKmRate) || 0));
  const simHopFee =
    safeSimHopKm <= 1.0 ? simHopBase : simHopBase + Math.max(1, Math.ceil(safeSimHopKm - 1.0)) * simHopRate;
  const simParcelFreeKg = Math.max(0, Math.min(200, parseFloat(parcelFreeWeightKg) || 0));
  const simParcelKgRate = Math.max(0, Math.round(parseFloat(parcelOverweightPerKg) || 0));
  const simParcelWeightFee =
    safeSimKg > simParcelFreeKg ? Math.ceil(safeSimKg - simParcelFreeKg) * simParcelKgRate : 0;
  const simParcelBikeFee = simFoodFee + simParcelWeightFee;
  const simParcelCarBase = Math.max(0, Math.round(parseFloat(parcelCarBaseFare) || 0));
  const simParcelCarRate = Math.max(0, Math.round(parseFloat(parcelCarKmRate) || 0));
  const simParcelCarFee =
    simParcelCarBase + (safeSimKm > 1.0 ? Math.ceil(safeSimKm - 1.0) * simParcelCarRate : 0) + simParcelWeightFee;
  const simRideBikeBase = Math.max(0, parseFloat(rideBikeBaseFare) || 0);
  const simRideBikeRate = Math.max(0, parseFloat(rideBikeKmRate) || 0);
  const simRideBikeFee = simRideBikeBase + (safeSimKm > 1.0 ? Math.ceil(safeSimKm - 1.0) * simRideBikeRate : 0);
  const simRideCarBase = Math.max(0, parseFloat(rideCarBaseFare) || 0);
  const simRideCarRate = Math.max(0, parseFloat(rideCarKmRate) || 0);
  const simRideCarFee = simRideCarBase + (safeSimKm > 1.0 ? Math.ceil(safeSimKm - 1.0) * simRideCarRate : 0);
  const simLaundryOverFee =
    safeSimKg > 20 ? Math.ceil(safeSimKg - 20) * Math.max(0, parseFloat(laundryOverweightPerKg) || 0) : 0;
  const simLaundry2LegFee = (simFoodFee + simLaundryOverFee) * 2;
  const showGpSections = activeTab === 'all' || activeTab === 'gp';
  const showDeliverySections = activeTab === 'all' || activeTab === 'delivery';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ width: '100%', maxWidth: 580 }}
        >
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={styles.titleIcon}>⚙️</Text>
                <Text style={styles.modalTitle}>
                  {activeTab === 'delivery'
                    ? 'ปรับแก้ค่าส่งทุกบริการ'
                    : activeTab === 'gp'
                    ? 'ตั้งค่า GP และค่าระบบ'
                    : 'ตั้งค่า GP & ค่าส่งทุกบริการ'}
                </Text>
              </View>
              <Text style={styles.modalSubtitle}>
                Super Admin Exclusive • แก้แล้วซิงก์ฐานข้อมูลกลาง Supabase ทันที
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 3-Tab Filter Switcher */}
          <View style={styles.modalTabsRow}>
            {(
              [
                { id: 'all', label: 'ทั้งหมด' },
                { id: 'delivery', label: '🛵 ปรับแก้ค่าส่งทุกบริการ' },
                { id: 'gp', label: '📊 GP & ค่าระบบ' },
              ] as Array<{ id: FeeSettingsModalTab; label: string }>
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  style={[styles.modalTabBtn, active && styles.modalTabBtnActive]}
                  onPress={() => setActiveTab(tab.id)}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[styles.modalTabText, active && styles.modalTabTextActive]}
                    numberOfLines={1}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {loading ? (
            <View style={{ padding: 40, alignItems: 'center' }}>
              <ActivityIndicator size="large" color="#FACC15" />
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ maxHeight: 500 }}>
              {/* SECTION 1: MERCHANT GP RATE - TIERED STRUCTURE */}
              {showGpSections && (
              <>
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
                          placeholder="3"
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
                    { label: 'ค่าเริ่มต้น (3% / 7% / 10%)', t1: '3', t2: '7', t3: '10' },
                    { label: 'เรทกลาง (5% / 7% / 10%)', t1: '5', t2: '7', t3: '10' },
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
              </>
              )}

              {/* DELIVERY RATES & LIVE FARE SIMULATOR */}
              {showDeliverySections && (
                <>
                  {/* SECTION A: FOOD 7-TIER CONTINUOUS & MULTI-SHOP HOP */}
                  <View style={styles.sectionBlock}>
                    <View style={styles.sectionHeaderRow}>
                      <Text style={styles.sectionBadge}>4</Text>
                      <Text style={styles.sectionTitle}>🍜 ค่าส่งอาหาร 7 ช่วงไหลลื่น & สั่งพ่วง 2–5 ร้าน</Text>
                    </View>
                    <Text style={styles.sectionDesc}>
                      ปรับแล้วระบบซิงก์ลงตาราง pricing_tiers อัตโนมัติแบบไร้จุดกระโดด (ใช้ร่วมกับพัสดุมอเตอร์ไซค์และซัก-อบผ้า 2 ขา)
                    </Text>

                    <View style={styles.rideVehicleBox}>
                      <View style={styles.rideInputsRow}>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>เริ่มต้น (0–1.0 กม.):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={foodBaseFare}
                              onChangeText={setFoodBaseFare}
                              keyboardType="numeric"
                              placeholder="15"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿</Text>
                          </View>
                        </View>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>1.01–1.5 กม. (1.5={liveFoodBounds.b3}฿):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={foodTier2Rate}
                              onChangeText={setFoodTier2Rate}
                              keyboardType="numeric"
                              placeholder="10"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กม.</Text>
                          </View>
                        </View>
                      </View>

                      <View style={[styles.rideInputsRow, { marginTop: 8 }]}>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>1.51–2.5 กม. (2.5={liveFoodBounds.b4}฿):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={foodTier3Rate}
                              onChangeText={setFoodTier3Rate}
                              keyboardType="numeric"
                              placeholder="5"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กม.</Text>
                          </View>
                        </View>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>2.51–5.0 กม. (5.0={liveFoodBounds.b5}฿):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={foodTier4Rate}
                              onChangeText={setFoodTier4Rate}
                              keyboardType="numeric"
                              placeholder="2"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กม.</Text>
                          </View>
                        </View>
                      </View>

                      <View style={[styles.rideInputsRow, { marginTop: 8 }]}>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>5.01–10 กม. (10={liveFoodBounds.b6}฿):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={foodTier5Rate}
                              onChangeText={setFoodTier5Rate}
                              keyboardType="numeric"
                              placeholder="5"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กม.</Text>
                          </View>
                        </View>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>10.01–15 กม. (15={liveFoodBounds.b7}฿):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={foodTier6Rate}
                              onChangeText={setFoodTier6Rate}
                              keyboardType="numeric"
                              placeholder="7"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กม.</Text>
                          </View>
                        </View>
                      </View>

                      <View style={[styles.rideInputsRow, { marginTop: 8 }]}>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>เกิน 15.0 กม. ({liveFoodBounds.b7}฿+):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={foodTier7Rate}
                              onChangeText={setFoodTier7Rate}
                              keyboardType="numeric"
                              placeholder="10"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กม.</Text>
                          </View>
                        </View>
                        <View style={styles.rideInputCol} />
                      </View>
                    </View>

                    <View style={[styles.rideVehicleBox, { marginTop: 10, borderColor: '#FDE68A', backgroundColor: '#FFFBEB' }]}>
                      <Text style={[styles.rideVehicleTitle, { color: '#92400E', marginBottom: 6 }]}>
                        🛍️ ค่าแวะร้านพ่วง 2–5 ร้าน (Multi-Shop Hop Fee)
                      </Text>
                      <View style={styles.rideInputsRow}>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>ห่าง ≤ 1.0 กม. คิดเพิ่ม:</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={bundleHopBaseFee}
                              onChangeText={setBundleHopBaseFee}
                              keyboardType="numeric"
                              placeholder="5"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/ร้าน</Text>
                          </View>
                        </View>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>เกิน 1.0 กม. บวกเพิ่ม:</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={bundleHopPerKmRate}
                              onChangeText={setBundleHopPerKmRate}
                              keyboardType="numeric"
                              placeholder="5"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กม.</Text>
                          </View>
                        </View>
                      </View>
                    </View>
                  </View>

                  {/* SECTION B: EXPRESS PARCEL */}
                  <View style={styles.sectionBlock}>
                    <View style={styles.sectionHeaderRow}>
                      <Text style={[styles.sectionBadge, { backgroundColor: '#FEF08A', color: '#854D0E' }]}>5</Text>
                      <Text style={styles.sectionTitle}>📦 ค่าส่งพัสดุ (Express Parcel)</Text>
                    </View>
                    <Text style={styles.sectionDesc}>
                      มอเตอร์ไซค์ส่งของอิงเรตส่งอาหาร 7 ช่วง (เริ่ม {liveFoodBounds.b1}฿) + ค่าน้ำหนัก • รถยนต์ส่งของ (หรือพัสดุ &gt;20 กก.) แยกเรตได้เพื่อกันคนขับขาดทุน
                    </Text>

                    <View style={styles.rideVehicleBox}>
                      <Text style={[styles.rideVehicleTitle, { color: '#854D0E', marginBottom: 6 }]}>
                        ⚖️ เกณฑ์น้ำหนักพัสดุ (ใช้ทั้งมอเตอร์ไซค์ & รถยนต์)
                      </Text>
                      <View style={styles.rideInputsRow}>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>น้ำหนักฟรีไม่คิดเพิ่ม:</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={parcelFreeWeightKg}
                              onChangeText={setParcelFreeWeightKg}
                              keyboardType="numeric"
                              placeholder="20"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>กก.</Text>
                          </View>
                        </View>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>ค่าน้ำหนักส่วนเกิน:</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={parcelOverweightPerKg}
                              onChangeText={setParcelOverweightPerKg}
                              keyboardType="numeric"
                              placeholder="5"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>฿/กก.</Text>
                          </View>
                        </View>
                      </View>
                    </View>

                    <View style={[styles.rideVehicleBox, { marginTop: 10 }]}>
                      <Text style={[styles.rideVehicleTitle, { color: '#0F172A', marginBottom: 6 }]}>
                        🚗 รถยนต์ส่งพัสดุ (Car Express • ของใหญ่ / &gt;20 กก.)
                      </Text>
                      <View style={styles.rideInputsRow}>
                        <View style={styles.rideInputCol}>
                          <Text style={styles.rideInputLabel}>ราคาเริ่มต้น (กม. แรก):</Text>
                          <View style={styles.rideInputWithSuffix}>
                            <TextInput
                              style={styles.numericInputSm}
                              value={parcelCarBaseFare}
                              onChangeText={setParcelCarBaseFare}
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
                              value={parcelCarKmRate}
                              onChangeText={setParcelCarKmRate}
                              keyboardType="numeric"
                              placeholder="10"
                              placeholderTextColor="#94A3B8"
                            />
                            <Text style={styles.suffixTextSm}>บ./กม.</Text>
                          </View>
                        </View>
                      </View>
                    </View>
                  </View>

                  {/* SECTION C: RIDE FARE STRUCTURE */}
                  <View style={styles.sectionBlock}>
                    <View style={styles.sectionHeaderRow}>
                      <Text style={styles.sectionBadge}>6</Text>
                      <Text style={styles.sectionTitle}>ค่าโดยสารเรียกรถรับ-ส่งผู้โดยสาร (Ride)</Text>
                    </View>
                    <Text style={styles.sectionDesc}>
                      กำหนดอัตราแยกประเภทระหว่าง มอเตอร์ไซค์ และ รถยนต์ (คนขับรับ 100% ไม่หัก GP)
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

              {/* SECTION D: DUMRI LAUNDRY SERVICE SETTINGS */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionBadge, { backgroundColor: '#E0F2FE', color: '#0369A1' }]}>7</Text>
                  <Text style={styles.sectionTitle}>🧺 บริการรับซัก-อบผ้า (DUMRI Laundry 2 ขา)</Text>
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
                          placeholder="25"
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
                          placeholder="35"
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

              {/* LIVE FARE SIMULATOR */}
              <View style={styles.simCard}>
                <Text style={styles.simTitle}>🧮 ตัวคำนวณตัวอย่างราคาสดก่อนกดบันทึก</Text>
                <View style={styles.rideInputsRow}>
                  <View style={styles.rideInputCol}>
                    <Text style={styles.rideInputLabel}>ระยะทาง (กม.):</Text>
                    <View style={styles.rideInputWithSuffix}>
                      <TextInput
                        style={styles.numericInputSm}
                        value={simKm}
                        onChangeText={setSimKm}
                        keyboardType="numeric"
                        placeholder="3.2"
                        placeholderTextColor="#94A3B8"
                      />
                      <Text style={styles.suffixTextSm}>กม.</Text>
                    </View>
                  </View>
                  <View style={styles.rideInputCol}>
                    <Text style={styles.rideInputLabel}>น้ำหนักพัสดุ/ผ้า (กก.):</Text>
                    <View style={styles.rideInputWithSuffix}>
                      <TextInput
                        style={styles.numericInputSm}
                        value={simKg}
                        onChangeText={setSimKg}
                        keyboardType="numeric"
                        placeholder="10"
                        placeholderTextColor="#94A3B8"
                      />
                      <Text style={styles.suffixTextSm}>กก.</Text>
                    </View>
                  </View>
                  <View style={styles.rideInputCol}>
                    <Text style={styles.rideInputLabel}>ห่างร้านพ่วง:</Text>
                    <View style={styles.rideInputWithSuffix}>
                      <TextInput
                        style={styles.numericInputSm}
                        value={simShopHopKm}
                        onChangeText={setSimShopHopKm}
                        keyboardType="numeric"
                        placeholder="0.8"
                        placeholderTextColor="#94A3B8"
                      />
                      <Text style={styles.suffixTextSm}>กม.</Text>
                    </View>
                  </View>
                </View>

                <View style={styles.simResultBox}>
                  <View style={styles.simRow}>
                    <Text style={styles.simLabel}>🍜 ส่งอาหาร (1 ร้าน / +ร้านที่ 2):</Text>
                    <Text style={styles.simVal}>฿{simFoodFee} / +฿{simHopFee}</Text>
                  </View>
                  <View style={styles.simRow}>
                    <Text style={styles.simLabel}>📦 พัสดุ มอไซค์ (เรตอาหาร+นน.):</Text>
                    <Text style={styles.simVal}>
                      {safeSimKg > 20 ? 'ล็อกรถยนต์ (>20 กก.)' : `฿${simParcelBikeFee}`}
                    </Text>
                  </View>
                  <View style={styles.simRow}>
                    <Text style={styles.simLabel}>🚚 พัสดุ รถยนต์ (เรตแยก+นน.):</Text>
                    <Text style={styles.simVal}>฿{simParcelCarFee}</Text>
                  </View>
                  <View style={styles.simRow}>
                    <Text style={styles.simLabel}>🛵/🚗 เรียกรถผู้โดยสาร:</Text>
                    <Text style={styles.simVal}>฿{simRideBikeFee} / ฿{simRideCarFee}</Text>
                  </View>
                  <View style={[styles.simRow, { borderBottomWidth: 0, paddingBottom: 0 }]}>
                    <Text style={styles.simLabel}>🧺 ค่าส่งซัก-อบผ้า (รวม 2 ขา):</Text>
                    <Text style={styles.simVal}>฿{simLaundry2LegFee}</Text>
                  </View>
                </View>
              </View>
                </>
              )}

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
                    ค่า GP <Text style={{ color: '#B45309', fontWeight: '800' }}>{gpTier1Percent}% / {gpTier2Percent}% / {gpTier3Percent}%</Text> +{' '}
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
                  <Text style={styles.recapRole}>🍜 ส่งอาหาร:</Text>
                  <Text style={styles.recapDesc}>
                    เริ่ม {liveFoodBounds.b1}฿ (0–1 กม.) • 1.5={liveFoodBounds.b3}฿ • 2.5={liveFoodBounds.b4}฿ • 5={liveFoodBounds.b5}฿ • 10={liveFoodBounds.b6}฿ • 15={liveFoodBounds.b7}฿ • พ่วงร้าน +{bundleHopBaseFee || '5'}฿ (+{bundleHopPerKmRate || '5'}฿/กม.)
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>📦 ส่งพัสดุ:</Text>
                  <Text style={styles.recapDesc}>
                    มอไซค์อิงส่งอาหาร 7 ช่วง • รถยนต์ {parcelCarBaseFare}฿ (+{parcelCarKmRate}฿/กม.) • ฟรี ≤{parcelFreeWeightKg} กก. เกิน +{parcelOverweightPerKg}฿/กก.
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🚗 เรียกรถผู้โดยสาร:</Text>
                  <Text style={styles.recapDesc}>
                    🛵 มอไซค์ {rideBikeBaseFare}฿ (+{rideBikeKmRate}฿/กม.) | 🚗 รถยนต์ {rideCarBaseFare}฿ (+{rideCarKmRate}฿/กม.) • คนขับรับ 100%
                  </Text>
                </View>
                <View style={styles.recapLine}>
                  <Text style={styles.recapRole}>🧺 ซัก-อบผ้า:</Text>
                  <Text style={styles.recapDesc}>
                    ซัก-อบ {laundryWashDryFee}฿ / พับ {laundryWashDryFoldFee}฿ • GP 0% ค่าตู้/น้ำยา • ค่าระบบ {laundryPlatformFee}฿/ฝั่ง • เกิน 20 กก. +{laundryOverweightPerKg}฿/กก./ขา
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
        </KeyboardAvoidingView>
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
    flexShrink: 1,
    marginRight: 8,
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
  modalTabsRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  modalTabBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTabBtnActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  modalTabText: {
    fontSize: 11.5,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  modalTabTextActive: {
    color: '#92400E',
    ...makeFontStyle('800'),
  },
  simCard: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  simTitle: {
    fontSize: 13.5,
    color: '#FACC15',
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  simResultBox: {
    marginTop: 10,
    backgroundColor: '#1E293B',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  simRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(148,163,184,0.2)',
    gap: 8,
  },
  simLabel: {
    fontSize: 12,
    color: '#E2E8F0',
    ...makeFontStyle('600'),
    flex: 1,
  },
  simVal: {
    fontSize: 13,
    color: '#FDE047',
    ...makeFontStyle('900'),
  },
});
