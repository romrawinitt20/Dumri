import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  TextInput,
  Image,
  ActivityIndicator,
  Alert,
  Platform,
  Modal,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../../src/context/AuthContext';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { BankLogo } from '../../src/components/BankLogo';
import {
  RiderProfileService,
  DirectRiderUpdateInput,
  SensitiveRiderUpdateInput,
} from '../../src/services/riderProfileService';
import type { RiderProfile, RiderProfileChangeRequest } from '../../src/types/database.types';

type BankOption = {
  id: string;
  name: string;
  shortName: string;
};

const BANK_OPTIONS: BankOption[] = [
  { id: 'KBANK', name: 'กสิกรไทย (KBANK)', shortName: 'กสิกร' },
  { id: 'SCB', name: 'ไทยพาณิชย์ (SCB)', shortName: 'ไทยพาณิชย์' },
  { id: 'KTB', name: 'กรุงไทย (KTB)', shortName: 'กรุงไทย' },
  { id: 'BBL', name: 'กรุงเทพ (BBL)', shortName: 'กรุงเทพ' },
  { id: 'BAY', name: 'กรุงศรีอยุธยา (BAY)', shortName: 'กรุงศรี' },
  { id: 'TTB', name: 'ทีเอ็มบีธนชาต (TTB)', shortName: 'ทีทีบี ทหารไทย ธนชาต' },
  { id: 'GSB', name: 'ออมสิน (GSB)', shortName: 'ออมสิน' },
  { id: 'BAAC', name: 'ธ.ก.ส. (BAAC)', shortName: 'ธกส เพื่อการเกษตร' },
  { id: 'GHB', name: 'ธอส. (GHB)', shortName: 'ธอส อาคารสงเคราะห์' },
  { id: 'UOB', name: 'ยูโอบี (UOB)', shortName: 'ยูโอบี' },
  { id: 'CIMBT', name: 'ซีไอเอ็มบี ไทย (CIMBT)', shortName: 'ซีไอเอ็มบี' },
  { id: 'KKP', name: 'เกียรตินาคินภัทร (KKP)', shortName: 'เกียรตินาคิน' },
  { id: 'IBANK', name: 'อิสลามแห่งประเทศไทย (iBank)', shortName: 'อิสลาม' },
  { id: 'PROMPTPAY', name: 'พร้อมเพย์ (PromptPay)', shortName: 'พร้อมเพย์' },
];

const ZONE_OPTIONS = [
  { id: 1, name: 'โซนหลัก (อำเภอเมืองมหาสารคาม)', desc: 'พื้นที่รอบมหาวิทยาลัยและตัวเมือง' },
  { id: 2, name: 'โซนท่าคันโท', desc: 'พื้นที่เขตอำเภอท่าคันโทและชุมชนใกล้เคียง' },
  { id: 3, name: 'โซนศรีธาตุ', desc: 'พื้นที่เขตอำเภอศรีธาตุและตลาดชุมชน' },
];

export default function RiderProfileScreen() {
  const router = useRouter();
  const { profile: authProfile } = useAuth();
  const riderId = authProfile?.id || 3;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Original data from server/storage
  const [originalProfile, setOriginalProfile] = useState<RiderProfile | null>(null);
  const [originalFullName, setOriginalFullName] = useState('');
  const [originalPhone, setOriginalPhone] = useState('');

  // 1. Visual & Avatar (Direct Update)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  // 2. General Service Fields (Direct Update)
  const [vehicleModel, setVehicleModel] = useState('');
  const [zone, setZone] = useState(ZONE_OPTIONS[0].name);
  const [isOnline, setIsOnline] = useState(true);

  // 3. Sensitive Fields (Require Admin Approval)
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [vehicleType, setVehicleType] = useState('มอเตอร์ไซค์');

  const isCar =
    (originalProfile?.vehicle_type || '').toLowerCase().includes('car') ||
    (originalProfile?.vehicle_type || '').includes('รถยนต์') ||
    vehicleType === 'car';

  const [bankName, setBankName] = useState('ไทยพาณิชย์ (SCB)');
  const [bankAccount, setBankAccount] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [driverLicensePhoto, setDriverLicensePhoto] = useState<string | null>(null);
  const [vehiclePhoto, setVehiclePhoto] = useState<string | null>(null);
  const [supportingPhoto, setSupportingPhoto] = useState<string | null>(null);

  // 4. Pending / Latest Change Request
  const [activeRequest, setActiveRequest] = useState<RiderProfileChangeRequest | null>(null);
  const [latestRequest, setLatestRequest] = useState<RiderProfileChangeRequest | null>(null);

  // 5. Sensitive Edit Mode Toggle
  const [isEditingSensitive, setIsEditingSensitive] = useState(false);
  const [submittingSensitive, setSubmittingSensitive] = useState(false);

  // 6. Interactive Stat & Vehicle Detail Modals (กดดูข้อมูลรายละเอียดได้)
  const [activeDetailModal, setActiveDetailModal] = useState<'rating' | 'orders' | 'payout' | 'vehicle' | null>(null);

  useEffect(() => {
    loadData();
  }, [riderId]);

  const loadData = async () => {
    try {
      setLoading(true);
      const data = await RiderProfileService.getRiderProfile(riderId);
      const rProfile = data.profile;

      setOriginalProfile(rProfile);
      setOriginalFullName(data.fullName);
      setOriginalPhone(data.phone);

      // Visuals
      setAvatarUrl(data.avatarUrl);

      // General
      setVehicleModel(rProfile.vehicle_model || 'Honda Wave 125i (สีน้ำเงิน-ดำ)');
      setZone(rProfile.zone || ZONE_OPTIONS[0].name);
      setIsOnline(rProfile.is_online ?? true);

      // Sensitive
      setFullName(data.fullName || '');
      setPhone(data.phone || '');
      setNationalId(rProfile.national_id || '');
      setLicenseNo(rProfile.license_no || '');
      setVehiclePlate(rProfile.vehicle_plate || '');
      setVehicleType(rProfile.vehicle_type || 'มอเตอร์ไซค์');
      setBankName(rProfile.bank_name || 'ไทยพาณิชย์ (SCB)');
      setBankAccount(rProfile.bank_account || '');
      setBankAccountName(rProfile.bank_account_name || data.fullName || '');
      setDriverLicensePhoto(rProfile.driver_license_photo_url || null);
      setVehiclePhoto(rProfile.vehicle_photo_url || null);

      // Check change requests
      const actReq = await RiderProfileService.getActiveChangeRequest(riderId);
      setActiveRequest(actReq);

      const latReq = await RiderProfileService.getLatestChangeRequest(riderId);
      setLatestRequest(latReq);
    } catch (err: any) {
      console.warn('Error loading rider profile:', err?.message);
    } finally {
      setLoading(false);
    }
  };

  const showAlert = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      window.alert(`${title}\n${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  // Image Pickers
  const handlePickAvatar = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปโปรไฟล์ไรเดอร์');
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setAvatarUrl(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปโปรไฟล์ได้');
    }
  };

  const handlePickLicensePhoto = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปถ่ายใบอนุญาตขับขี่');
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setDriverLicensePhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปใบขับขี่ได้');
    }
  };

  const handlePickVehiclePhoto = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปถ่ายรถ');
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setVehiclePhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปยานพาหนะได้');
    }
  };

  const handlePickSupportingPhoto = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปหน้าสมุดบัญชีธนาคาร');
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setSupportingPhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปหน้าสมุดบัญชีได้');
    }
  };

  // 1. Save direct general store/rider info (มีผลทันที)
  const handleSaveGeneralInfo = async () => {
    try {
      setSaving(true);

      const directInput: DirectRiderUpdateInput = {
        avatarUrl,
        vehicleModel: vehicleModel.trim(),
        zone,
        isOnline,
      };

      await RiderProfileService.updateDirectProfile(riderId, directInput);
      showAlert('บันทึกสำเร็จ', 'อัปเดตข้อมูลทั่วไป รูปโปรไฟล์ และสถานะรับงานเรียบร้อยแล้ว (มีผลทันที)');
      await loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถบันทึกข้อมูลได้');
    } finally {
      setSaving(false);
    }
  };

  // 2. Submit sensitive profile update request to Admin (ส่งให้แอดมินอนุมัติ)
  const handleSubmitSensitiveRequest = async () => {
    try {
      setSubmittingSensitive(true);

      const cleanPhone = phone.trim().replace(/[^0-9]/g, '');
      if (!cleanPhone || cleanPhone.length < 9) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์ที่ถูกต้อง (9-10 หลัก)');
        return;
      }
      if (!fullName.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุลจริง');
        return;
      }
      if (!licenseNo.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่ใบอนุญาตขับขี่ (บังคับต้องมี)');
        return;
      }
      if (!vehiclePlate.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุหมายเลขทะเบียนรถ');
        return;
      }
      if (!bankAccount.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินค่ารอบ');
        return;
      }

      const cleanName = fullName.trim();
      const cleanPlate = vehiclePlate.trim();
      const cleanLicense = licenseNo.trim();
      const cleanBankName = bankName.trim();
      const cleanBankAccount = bankAccount.trim().replace(/[^0-9-]/g, '');

      // Check if anything actually changed compared to current approved data
      const hasChange =
        cleanPhone !== originalPhone.trim().replace(/[^0-9]/g, '') ||
        cleanName !== originalFullName.trim() ||
        cleanPlate !== (originalProfile?.vehicle_plate || '').trim() ||
        cleanLicense !== (originalProfile?.license_no || '').trim() ||
        cleanBankName !== (originalProfile?.bank_name || '').trim() ||
        cleanBankAccount !== (originalProfile?.bank_account || '').trim().replace(/[^0-9-]/g, '') ||
        driverLicensePhoto !== (originalProfile?.driver_license_photo_url || null) ||
        vehiclePhoto !== (originalProfile?.vehicle_photo_url || null) ||
        supportingPhoto !== null;

      if (!hasChange) {
        showAlert('ไม่พบการเปลี่ยนแปลง', 'ข้อมูลที่ระบุตรงกับข้อมูลที่อนุมัติแล้วในปัจจุบัน ไม่จำเป็นต้องยื่นคำขอใหม่ครับ');
        setIsEditingSensitive(false);
        return;
      }

      const sensitiveInput: SensitiveRiderUpdateInput = {
        fullName: cleanName,
        phone: cleanPhone,
        nationalId: nationalId.trim() || originalProfile?.national_id,
        licenseNo: cleanLicense,
        vehiclePlate: cleanPlate,
        vehicleType,
        vehicleModel: vehicleModel.trim(),
        bankName: cleanBankName,
        bankAccount: cleanBankAccount,
        bankAccountName: bankAccountName.trim() || cleanName,
        reason: changeReason.trim(),
        driverLicensePhotoUri: driverLicensePhoto,
        vehiclePhotoUri: vehiclePhoto,
        supportingPhotoUri: supportingPhoto,
      };

      const newRequest = await RiderProfileService.requestSensitiveProfileUpdate(
        riderId,
        sensitiveInput
      );
      setActiveRequest(newRequest);
      setLatestRequest(newRequest);
      setIsEditingSensitive(false);

      showAlert(
        'ส่งคำขอสำเร็จ',
        'ระบบได้ส่งข้อมูลที่ขอเปลี่ยนแปลงไปยังแอดมินเพื่อตรวจสอบและอนุมัติเรียบร้อยแล้วครับ!\n\nข้อมูลเดิมจะยังคงถูกใช้งานต่อไป จนกว่าแอดมินจะดำเนินการอนุมัติ'
      );

      await loadData();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถส่งคำขอได้');
    } finally {
      setSubmittingSensitive(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#FB923C" />
        <Text style={styles.loadingText}>กำลังโหลดโปรไฟล์ไรเดอร์...</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/(rider)');
              }
            }}
            activeOpacity={0.8}
            accessibilityLabel="ย้อนกลับ"
          >
            <Text style={styles.backBtnText}>←</Text>
          </TouchableOpacity>
          <View>
            <Text style={styles.headerTitle}>โปรไฟล์ไรเดอร์</Text>
            <Text style={styles.headerSub}>ข้อมูลผู้ขับขี่, ยานพาหนะ และบัญชีรับเงินค่ารอบ</Text>
          </View>
        </View>

        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={loadData}
          activeOpacity={0.8}
          accessibilityLabel="รีเฟรชข้อมูล"
        >
          <WhiteRefreshIcon size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* ========================================================================= */}
        {/* SECTION 1: RIDER AVATAR (ไม่มีรูปปก/ไม่มีแบนเนอร์)                        */}
        {/* ========================================================================= */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.badgeNeutral}>
              <Text style={styles.badgeText}>1</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>รูปถ่ายโปรไฟล์ไรเดอร์</Text>
              <Text style={styles.sectionSub}>รูปประจำตัวไรเดอร์สำหรับแสดงให้ลูกค้าและร้านค้าเห็น</Text>
            </View>
          </View>

          {/* Rider Avatar */}
          <View style={styles.avatarRow}>
            <View style={styles.avatarBox}>
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
              ) : (
                <View style={[styles.avatarImage, styles.emptyAvatar]}>
                  <TabIcon name="scooter" color="#FFFFFF" size={28} />
                </View>
              )}
            </View>
            <View style={{ flex: 1, marginLeft: 16 }}>
              <Text style={styles.avatarNameText}>{originalFullName || 'นายกิตติพงษ์ ว่องไว'}</Text>
              <Text style={styles.avatarSubText}>
                <Text style={{ color: '#FACC15', fontWeight: '800' }}>Dumri</Text> Rider Partner · {vehicleModel || 'Honda Wave 125i'}
              </Text>
              <TouchableOpacity
                style={styles.changeAvatarBtn}
                onPress={handlePickAvatar}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <TabIcon name="camera" color="#FFFFFF" size={14} />
                  <Text style={styles.changeAvatarBtnText}>เปลี่ยนรูปโปรไฟล์</Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ========================================================================= */}
        {/* SECTION 2: SERVICE & WORK ZONE (สถิติและพื้นที่วิ่งงาน - มีผลทันที)        */}
        {/* ========================================================================= */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.badgeNeutral}>
              <Text style={styles.badgeText}>2</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>การรับงานและพื้นที่วิ่งงาน</Text>
              <Text style={styles.sectionSub}>สถานะพร้อมรับงาน, โซนประจำ และรุ่นรถ (แก้ไขมีผลทันที)</Text>
            </View>
          </View>

          {/* Online / Offline Status Toggle */}
          <View style={styles.statusToggleCard}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <Text style={styles.statusToggleTitle}>สถานะพร้อมรับงานวิ่งส่งอาหาร</Text>
              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: isOnline ? '#FFFFFF' : '#71717A' },
                  ]}
                />
                <Text style={styles.statusText}>
                  {isOnline ? 'ออนไลน์พร้อมรับงานออเดอร์' : 'ออฟไลน์ / พักงานชั่วคราว'}
                </Text>
              </View>
            </View>
            <DumriSwitch value={isOnline} onValueChange={setIsOnline} />
          </View>

          {/* Preferred Delivery Zone Selection */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              โซนพื้นที่ประจำที่ต้องการวิ่งงาน <Text style={styles.instantTag}>(มีผลทันที)</Text>
            </Text>
            {ZONE_OPTIONS.map((z) => {
              const cleanZoneName = z.name.replace('📍 ', '');
              const isSelected = zone.includes(cleanZoneName) || zone.includes(z.name) || zone.includes(z.id.toString());
              return (
                <TouchableOpacity
                  key={z.id}
                  style={[styles.zoneRadioOption, isSelected && styles.zoneRadioOptionActive]}
                  onPress={() => setZone(cleanZoneName)}
                  activeOpacity={0.8}
                >
                  <View style={[styles.radioCircle, isSelected && styles.radioCircleActive]}>
                    {isSelected && <View style={styles.radioDot} />}
                  </View>
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TabIcon name="mapPin" color="#FFFFFF" size={14} />
                      <Text style={[styles.zoneTitle, isSelected && styles.zoneTitleActive]}>
                        {cleanZoneName}
                      </Text>
                    </View>
                    <Text style={styles.zoneDesc}>{z.desc}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Vehicle Model Input */}
          <View style={styles.inputGroup}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Text style={styles.label}>ยี่ห้อและรุ่นรถจักรยานยนต์ / รถยนต์</Text>
              <TouchableOpacity
                onPress={() => setActiveDetailModal('vehicle')}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <TabIcon name={isCar ? 'car' : 'scooter'} color="#FFFFFF" size={14} />
                  <Text style={styles.inspectVehicleLink}>ดูรายละเอียดรถ ↗</Text>
                </View>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.input}
              placeholder="เช่น Honda Wave 125i (สีน้ำเงิน-ดำ)"
              placeholderTextColor="#71717A"
              value={vehicleModel}
              onChangeText={setVehicleModel}
            />
          </View>

          {/* Performance & Contract Highlights (กดดูข้อมูลรายละเอียดได้) */}
          <View style={{ marginBottom: 6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={styles.statsSectionHeading}>สถิติผลงานและส่วนแบ่งค่ารอบ</Text>
            <Text style={styles.statsSectionHint}>แตะที่การ์ดเพื่อดูรายละเอียด ↗</Text>
          </View>
          <View style={styles.statsSummaryGrid}>
            <TouchableOpacity
              style={styles.statBox}
              onPress={() => setActiveDetailModal('rating')}
              activeOpacity={0.75}
            >
              <View style={styles.statBoxTopRow}>
                <Text style={styles.statBoxLabel}>คะแนนรีวิว</Text>
                <Text style={styles.statChevron}>↗</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                <TabIcon name="star" color="#FACC15" size={15} />
                <Text style={styles.statBoxValue}>5.0</Text>
              </View>
              <Text style={styles.statBoxSub}>86 รีวิว · แตะดู</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.statBox}
              onPress={() => setActiveDetailModal('orders')}
              activeOpacity={0.75}
            >
              <View style={styles.statBoxTopRow}>
                <Text style={styles.statBoxLabel}>ส่งสำเร็จแล้ว</Text>
                <Text style={styles.statChevron}>↗</Text>
              </View>
              <Text style={styles.statBoxValue}>142</Text>
              <Text style={styles.statBoxSub}>ออเดอร์ · แตะดู</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.statBox}
              onPress={() => setActiveDetailModal('payout')}
              activeOpacity={0.75}
            >
              <View style={styles.statBoxTopRow}>
                <Text style={styles.statBoxLabel}>ส่วนแบ่งค่ารอบ</Text>
                <Text style={styles.statChevron}>↗</Text>
              </View>
              <Text style={[styles.statBoxValue, { color: '#4ADE80' }]}>100%</Text>
              <Text style={styles.statBoxSub}>เต็มทุกบิล · แตะดู</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ========================================================================= */}
        {/* PENDING APPROVAL NOTICE BANNER (ถ้ามีคำขอรออนุมัติ)                      */}
        {/* ========================================================================= */}
        {activeRequest && activeRequest.status === 'pending' && (
          <View style={styles.pendingRequestCard}>
            <View style={styles.pendingHeaderRow}>
              <View style={styles.pendingBadge}>
                <Text style={styles.pendingBadgeText}>อยู่ระหว่างรอแอดมินอนุมัติ</Text>
              </View>
              <Text style={styles.pendingDate}>
                ส่งคำขอเมื่อ: {new Date(activeRequest.created_at).toLocaleDateString('th-TH')}
              </Text>
            </View>

            <Text style={styles.pendingTitle}>
              มีคำขอแก้ไขข้อมูลสำคัญ (ใบขับขี่ / ทะเบียนรถ / เบอร์โทร / บัญชีรับเงิน)
            </Text>
            <Text style={styles.pendingSub}>
              เพื่อความปลอดภัยและความถูกต้อง ข้อมูลเดิมยังคงมีผลใช้งานอยู่ จนกว่าแอดมินจะตรวจสอบและอนุมัติคำขอ
            </Text>

            <View style={styles.diffTable}>
              {activeRequest.requested_data.full_name !== activeRequest.current_data.full_name && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>ชื่อ-นามสกุล:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.full_name}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.full_name}</Text>
                </View>
              )}

              {activeRequest.requested_data.phone !== activeRequest.current_data.phone && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>เบอร์โทร:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.phone}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.phone}</Text>
                </View>
              )}

              {activeRequest.requested_data.license_no !== activeRequest.current_data.license_no && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>เลขใบขับขี่:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.license_no || '-'}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.license_no}</Text>
                </View>
              )}

              {activeRequest.requested_data.vehicle_plate !== activeRequest.current_data.vehicle_plate && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>ทะเบียนรถ:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.vehicle_plate}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.vehicle_plate}</Text>
                </View>
              )}

              {(activeRequest.requested_data.bank_name !== activeRequest.current_data.bank_name ||
                activeRequest.requested_data.bank_account !== activeRequest.current_data.bank_account) && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>บัญชีธนาคาร:</Text>
                  <Text style={styles.diffCurrent}>
                    {activeRequest.current_data.bank_name} {activeRequest.current_data.bank_account}
                  </Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>
                    {activeRequest.requested_data.bank_name} {activeRequest.requested_data.bank_account}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Latest Rejection Notice */}
        {latestRequest && latestRequest.status === 'rejected' && !activeRequest && (
          <View style={styles.rejectedRequestCard}>
            <Text style={styles.rejectedTitle}>คำขอแก้ไขข้อมูลสำคัญล่าสุดไม่ผ่านการอนุมัติ</Text>
            <Text style={styles.rejectedReason}>
              เหตุผล: {latestRequest.rejection_reason || 'ข้อมูลไม่ตรงกับหลักฐานที่แนบ'}
            </Text>
            <Text style={styles.rejectedHint}>
              ท่านสามารถแก้ไขข้อมูลให้ถูกต้องและแนบรูปภาพใบขับขี่หรือสมุดบัญชีเพื่อยื่นคำขอใหม่ได้ด้านล่าง
            </Text>
          </View>
        )}

        {/* ========================================================================= */}
        {/* SECTION 3: SENSITIVE INFO (ข้อมูลสำคัญประจำไรเดอร์ - โชว์อย่างเดียว)       */}
        {/* ========================================================================= */}
        {!isEditingSensitive ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <View style={styles.badgeNeutral}>
                <Text style={styles.badgeText}>3</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={styles.sectionTitle}>ข้อมูลสำคัญประจำไรเดอร์</Text>
                  <View style={styles.verifiedBadge}>
                    <TabIcon name="check" color="#4ADE80" size={12} />
                    <Text style={styles.verifiedBadgeText}>อนุมัติแล้ว</Text>
                  </View>
                </View>
                <Text style={styles.sectionSub}>ใบอนุญาตขับขี่, ทะเบียนรถ, บัญชีรับเงิน และข้อมูลส่วนตัว</Text>
              </View>
            </View>

            {/* Read-Only Information Display Cards (โชว์อย่างเดียว) */}
            <View style={styles.readOnlyContainer}>
              {/* 3.1 Full Name */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="user" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ชื่อ-นามสกุลจริงไรเดอร์</Text>
                  <Text style={styles.readOnlyValue}>{originalFullName || 'นายกิตติพงษ์ ว่องไว'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.2 Phone */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="phone" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>เบอร์โทรศัพท์มือถือติดต่อ</Text>
                  <Text style={styles.readOnlyValue}>{originalPhone || '0855555555'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.3 National ID */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="card" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>
                    เลขประจำตัวประชาชน <Text style={{ color: '#EF4444' }}>(13 หลัก)</Text>
                  </Text>
                  <Text style={styles.readOnlyValue}>{originalProfile?.national_id || '1449900123456'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.4 Driver License No */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="license" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>เลขที่ใบอนุญาตขับขี่รถจักรยานยนต์ / รถยนต์</Text>
                  <Text style={styles.readOnlyValue}>
                    {originalProfile?.license_no || '64000123'} (มีใบขับขี่ถูกต้อง)
                  </Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.5 Vehicle Plate */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name={isCar ? 'car' : 'scooter'} color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ประเภทยานพาหนะ & หมายเลขทะเบียนรถ</Text>
                  <Text style={styles.readOnlyValue}>
                    {originalProfile?.vehicle_type || 'มอเตอร์ไซค์'} · {originalProfile?.vehicle_plate || '1กข-9999 มหาสารคาม'}
                  </Text>
                  <Text style={styles.readOnlySubValue}>{originalProfile?.vehicle_model || 'Honda Wave 125i'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.6 Bank Details */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="bank" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ธนาคารและเลขบัญชีรับเงินโอนค่ารอบและโบนัส</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 2 }}>
                    <BankLogo bankName={originalProfile?.bank_name} size={16} />
                    <Text style={styles.readOnlyBankValue}>
                      {originalProfile?.bank_name || 'ไทยพาณิชย์ (SCB)'}
                    </Text>
                  </View>
                  <Text style={styles.readOnlyAccountNo}>
                    เลขที่บัญชี: <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>{originalProfile?.bank_account || '405-2-99881-4'}</Text>
                  </Text>
                  <Text style={styles.readOnlyAccountHolder}>
                    ชื่อบัญชี: {originalProfile?.bank_account_name || originalFullName || 'นายกิตติพงษ์ ว่องไว'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Action Button: ขอแก้ไขข้อมูลสำคัญ */}
            {activeRequest && activeRequest.status === 'pending' ? (
              <View style={styles.pendingNoticeInline}>
                <Text style={styles.pendingNoticeInlineTitle}>
                  มีคำขอแก้ไขข้อมูลสำคัญอยู่ระหว่างรอแอดมินอนุมัติ
                </Text>
                <Text style={styles.pendingNoticeInlineSub}>
                  ยื่นคำขอเมื่อ {new Date(activeRequest.created_at).toLocaleDateString('th-TH')} ข้อมูลเดิมข้างต้นยังคงใช้งานตามปกติ จนกว่าแอดมินจะดำเนินการอนุมัติ
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.openEditBtn}
                onPress={() => {
                  setFullName(originalFullName);
                  setPhone(originalPhone);
                  setNationalId(originalProfile?.national_id || '');
                  setLicenseNo(originalProfile?.license_no || '');
                  setVehiclePlate(originalProfile?.vehicle_plate || '');
                  setVehicleType(originalProfile?.vehicle_type || 'มอเตอร์ไซค์');
                  setBankName(originalProfile?.bank_name || 'ไทยพาณิชย์ (SCB)');
                  setBankAccount(originalProfile?.bank_account || '');
                  setBankAccountName(originalProfile?.bank_account_name || originalFullName);
                  setChangeReason('');
                  setDriverLicensePhoto(originalProfile?.driver_license_photo_url || null);
                  setVehiclePhoto(originalProfile?.vehicle_photo_url || null);
                  setIsEditingSensitive(true);
                }}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                  <TabIcon name="edit" color="#FFFFFF" size={16} />
                  <Text style={styles.openEditBtnText}>ขอแก้ไขข้อมูลสำคัญ (ใบขับขี่ / ทะเบียน / เบอร์ / บัญชี)</Text>
                </View>
                <Text style={styles.openEditBtnSub}>
                  หากต้องการเปลี่ยนแปลง ระบบจะส่งเรื่องไปที่แอดมินเพื่อตรวจสอบและอนุมัติ
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          /* ========================================================================= */
          /* SECTION 3 (EDIT MODE): SENSITIVE INFO EDIT FORM (ฟอร์มขอแก้ไขข้อมูลสำคัญ)  */
          /* ========================================================================= */
          <View style={[styles.sectionCard, { borderColor: '#3F3F46' }]}>
            <View style={styles.sectionHeader}>
              <View style={styles.badgeNeutral}>
                <Text style={styles.badgeText}>3</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>
                  ข้อมูลสำคัญประจำไรเดอร์ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
                </Text>
                <Text style={styles.sectionSub}>เบอร์โทรศัพท์, ข้อมูลใบขับขี่, ทะเบียนรถ และบัญชีรับเงินโอน</Text>
              </View>
            </View>

            {/* Security Alert Banner */}
            <View style={styles.securityBanner}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <TabIcon name="shield" color="#FFFFFF" size={16} style={{ marginTop: 2 }} />
                <Text style={[styles.securityBannerText, { flex: 1 }]}>
                  <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ข้อกำหนดความปลอดภัย:</Text>{' '}
                  การแก้ไขเบอร์โทรศัพท์, ข้อมูลใบขับขี่, ทะเบียนรถ หรือ บัญชีธนาคารรับเงินโอน ต้องผ่านการตรวจสอบและอนุมัติจากแอดมิน เพื่อความถูกต้องในการทำธุรกรรมทางการเงินและความปลอดภัย
                </Text>
              </View>
            </View>

            {/* Full Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อ นามสกุลจริงไรเดอร์ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น นายกิตติพงษ์ ว่องไว"
                placeholderTextColor="#71717A"
                value={fullName}
                onChangeText={setFullName}
              />
            </View>

            {/* Phone */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เบอร์โทรศัพท์ติดต่อ <Text style={{ color: '#EF4444' }}>(9-10 หลัก) * (ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 0855555555"
                placeholderTextColor="#71717A"
                keyboardType="phone-pad"
                maxLength={10}
                value={phone}
                onChangeText={setPhone}
              />
            </View>

            {/* Driver License No */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เลขที่ใบอนุญาตขับขี่รถจักรยานยนต์ / รถยนต์ <Text style={{ color: '#EF4444' }}>(บังคับต้องมี) *</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 64000123 หรือ กท.12345"
                placeholderTextColor="#71717A"
                value={licenseNo}
                onChangeText={setLicenseNo}
              />
            </View>

            {/* Driver License Photo Upload */}
            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#FFFFFF" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(เห็นรายละเอียดชัดเจนและไม่หมดอายุ) * (บังคับอัปโหลด)</Text>
                </Text>
              </View>
              {driverLicensePhoto ? (
                <View style={styles.supportingPreviewBox}>
                  <Image source={{ uri: driverLicensePhoto }} style={styles.supportingImage} resizeMode="cover" />
                  <View style={styles.supportingActionRow}>
                    <TouchableOpacity
                      style={styles.imageActionBtn}
                      onPress={handlePickLicensePhoto}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.imageActionText}>เปลี่ยนรูปใบขับขี่</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.imageActionBtn, styles.deleteBtn]}
                      onPress={() => setDriverLicensePhoto(null)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.deleteBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.uploadDocBox}
                  onPress={handlePickLicensePhoto}
                  activeOpacity={0.8}
                >
                  <TabIcon name="license" color="#FFFFFF" size={32} style={{ marginBottom: 6 }} />
                  <Text style={styles.uploadDocTitle}>
                    แตะเพื่อเลือกรูปถ่ายใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับต้องมีทุกครั้ง) *</Text>
                  </Text>
                  <Text style={styles.uploadDocSub}>
                    รองรับไฟล์ภาพ JPG, PNG (ถ่ายหน้าบัตรให้เห็นชื่อ-สกุล เลขที่ และวันหมดอายุชัดเจน)
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Vehicle Plate */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                หมายเลขทะเบียนรถ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ) *</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 1กข-9999 มหาสารคาม"
                placeholderTextColor="#71717A"
                value={vehiclePlate}
                onChangeText={setVehiclePlate}
              />
            </View>

            {/* Vehicle Photo Upload */}
            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#FFFFFF" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายยานพาหนะพร้อมป้ายทะเบียน <Text style={styles.hintTag}>(แนะนำแนบเพื่ออนุมัติไว)</Text>
                </Text>
              </View>
              {vehiclePhoto ? (
                <View style={styles.supportingPreviewBox}>
                  <Image source={{ uri: vehiclePhoto }} style={styles.supportingImage} resizeMode="cover" />
                  <View style={styles.supportingActionRow}>
                    <TouchableOpacity
                      style={styles.imageActionBtn}
                      onPress={handlePickVehiclePhoto}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.imageActionText}>เปลี่ยนรูปรถ</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.imageActionBtn, styles.deleteBtn]}
                      onPress={() => setVehiclePhoto(null)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.deleteBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.uploadDocBox}
                  onPress={handlePickVehiclePhoto}
                  activeOpacity={0.8}
                >
                  <TabIcon name={isCar ? 'car' : 'scooter'} color="#FFFFFF" size={32} style={{ marginBottom: 6 }} />
                  <Text style={styles.uploadDocTitle}>แตะเพื่อเลือกรูปถ่ายยานพาหนะพร้อมป้ายทะเบียน</Text>
                  <Text style={styles.uploadDocSub}>
                    ถ่ายให้เห็นตัวรถและป้ายทะเบียนชัดเจน
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Bank Selector */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ธนาคารสำหรับรับเงินโอนค่ารอบ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <View style={styles.bankGrid}>
                {BANK_OPTIONS.slice(0, 8).map((b) => {
                  const isSelected = bankName.includes(b.id) || bankName.includes(b.shortName);
                  return (
                    <TouchableOpacity
                      key={b.id}
                      style={[styles.bankChip, isSelected && styles.bankChipActive]}
                      onPress={() => setBankName(b.name)}
                      activeOpacity={0.8}
                    >
                      <BankLogo bankId={b.id} size={18} />
                      <Text style={[styles.bankChipText, isSelected && styles.bankChipTextActive]}>
                        {b.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Bank Account */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เลขที่บัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ตัวเลขเท่านั้น) * (ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 405-2-99881-4 หรือ 4052998814"
                placeholderTextColor="#71717A"
                keyboardType="number-pad"
                value={bankAccount}
                onChangeText={setBankAccount}
              />
            </View>

            {/* Bank Account Holder Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อบัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ต้องตรงกับชื่อไรเดอร์ผู้รับเงิน)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น นายกิตติพงษ์ ว่องไว"
                placeholderTextColor="#71717A"
                value={bankAccountName}
                onChangeText={setBankAccountName}
              />
            </View>

            {/* Bookbank Photo Upload */}
            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#FFFFFF" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายหน้าสมุดบัญชีธนาคาร (Bookbank) <Text style={styles.hintTag}>(แนะนำแนบเพื่ออนุมัติไว)</Text>
                </Text>
              </View>
              {supportingPhoto ? (
                <View style={styles.supportingPreviewBox}>
                  <Image source={{ uri: supportingPhoto }} style={styles.supportingImage} resizeMode="cover" />
                  <View style={styles.supportingActionRow}>
                    <TouchableOpacity
                      style={styles.imageActionBtn}
                      onPress={handlePickSupportingPhoto}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.imageActionText}>เปลี่ยนรูปสมุดบัญชี</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.imageActionBtn, styles.deleteBtn]}
                      onPress={() => setSupportingPhoto(null)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.deleteBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.uploadDocBox}
                  onPress={handlePickSupportingPhoto}
                  activeOpacity={0.8}
                >
                  <TabIcon name="book" color="#FFFFFF" size={32} style={{ marginBottom: 6 }} />
                  <Text style={styles.uploadDocTitle}>แตะเพื่อเลือกรูปหน้าสมุดบัญชีธนาคาร</Text>
                  <Text style={styles.uploadDocSub}>
                    รองรับไฟล์ภาพ JPG, PNG (ถ่ายหน้าแรกของสมุดบัญชีให้เห็นชื่อ-เลขที่ชัดเจน)
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Reason */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>เหตุผลในการขอแก้ไขข้อมูลสำคัญ</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น เปลี่ยนรถคันใหม่, ต่อใบขับขี่ใหม่, เปลี่ยนบัญชีรับเงิน"
                placeholderTextColor="#71717A"
                value={changeReason}
                onChangeText={setChangeReason}
              />
            </View>

            {/* Action Buttons for Sensitive Edit */}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <TouchableOpacity
                style={styles.cancelEditBtn}
                onPress={() => setIsEditingSensitive(false)}
                disabled={submittingSensitive}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelEditBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.submitSensitiveBtn, submittingSensitive && { opacity: 0.7 }]}
                onPress={handleSubmitSensitiveRequest}
                disabled={submittingSensitive}
                activeOpacity={0.8}
              >
                {submittingSensitive ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.submitSensitiveBtnText}>ส่งคำขอให้แอดมินอนุมัติ</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Main Save Button for General Rider Info & Avatar */}
        <TouchableOpacity
          style={[styles.saveBtn, saving && { opacity: 0.7 }]}
          onPress={handleSaveGeneralInfo}
          disabled={saving}
          activeOpacity={0.8}
        >
          {saving ? (
            <ActivityIndicator color="#000000" />
          ) : (
            <Text style={styles.saveBtnText}>บันทึกข้อมูลทั่วไปและรูปโปรไฟล์ (มีผลทันที)</Text>
          )}
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* ========================================================================= */}
      {/* STAT & VEHICLE DETAIL MODAL (กดดูข้อมูลรายละเอียดได้)                     */}
      {/* ========================================================================= */}
      <Modal
        visible={activeDetailModal !== null}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setActiveDetailModal(null)}
      >
        <View style={styles.detailModalOverlay}>
          <View style={styles.detailModalCard}>
            {/* Modal Header */}
            <View style={styles.detailModalHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.detailModalTitle}>
                  {activeDetailModal === 'rating' && 'รายละเอียดคะแนนรีวิว & ความพึงพอใจ'}
                  {activeDetailModal === 'orders' && 'ประวัติและรายละเอียดงานที่ส่งสำเร็จ'}
                  {activeDetailModal === 'payout' && 'สัญญาและส่วนแบ่งค่ารอบ 100%'}
                  {activeDetailModal === 'vehicle' && 'ข้อมูลยานพาหนะที่ลงทะเบียน'}
                </Text>
                <Text style={styles.detailModalSub}>
                  {activeDetailModal === 'rating' && 'ประเมินจากความพึงพอใจของลูกค้าและร้านค้าจริง'}
                  {activeDetailModal === 'orders' && 'สถิติการวิ่งงานรับส่งอาหารสะสมบนระบบ ดำริ'}
                  {activeDetailModal === 'payout' && 'นโยบายธรรมภิบาล: ไม่หักเปอร์เซ็นต์ค่ารอบไรเดอร์'}
                  {activeDetailModal === 'vehicle' && 'ข้อมูลยานพาหนะสำหรับรับงานวิ่งส่งอาหาร'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.detailModalCloseBtn}
                onPress={() => setActiveDetailModal(null)}
                activeOpacity={0.8}
              >
                <Text style={styles.detailModalCloseText}>ปิด</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.detailModalBody} showsVerticalScrollIndicator={false}>
              {/* 1. Rating Details */}
              {activeDetailModal === 'rating' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <Text style={styles.detailBigScore}>5.0</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginVertical: 4 }}>
                      <TabIcon name="star" color="#FACC15" size={16} />
                      <TabIcon name="star" color="#FACC15" size={16} />
                      <TabIcon name="star" color="#FACC15" size={16} />
                      <TabIcon name="star" color="#FACC15" size={16} />
                      <TabIcon name="star" color="#FACC15" size={16} />
                    </View>
                    <Text style={styles.detailScoreDesc}>คะแนนเฉลี่ยระดับดีเยี่ยม จากลูกค้า 86 รีวิว</Text>
                  </View>

                  <Text style={styles.detailSectionTitle}>การกระจายคะแนนดาวรีวิว:</Text>
                  <View style={styles.ratingBarRow}>
                    <Text style={styles.ratingBarLabel}>5 ดาว</Text>
                    <View style={styles.ratingBarTrack}>
                      <View style={[styles.ratingBarFill, { width: '95%' }]} />
                    </View>
                    <Text style={styles.ratingBarCount}>82 ครั้ง (95%)</Text>
                  </View>
                  <View style={styles.ratingBarRow}>
                    <Text style={styles.ratingBarLabel}>4 ดาว</Text>
                    <View style={styles.ratingBarTrack}>
                      <View style={[styles.ratingBarFill, { width: '5%', backgroundColor: '#FFFFFF' }]} />
                    </View>
                    <Text style={styles.ratingBarCount}>4 ครั้ง (5%)</Text>
                  </View>
                  <View style={styles.ratingBarRow}>
                    <Text style={styles.ratingBarLabel}>3 ดาว</Text>
                    <View style={styles.ratingBarTrack}>
                      <View style={[styles.ratingBarFill, { width: '0%' }]} />
                    </View>
                    <Text style={styles.ratingBarCount}>0 ครั้ง</Text>
                  </View>

                  <Text style={[styles.detailSectionTitle, { marginTop: 16 }]}>ตัวชี้วัดคุณภาพการบริการ:</Text>
                  <View style={styles.metricGrid}>
                    <View style={styles.metricItem}>
                      <Text style={styles.metricLabel}>ส่งตรงเวลา</Text>
                      <Text style={styles.metricVal}>99.4%</Text>
                    </View>
                    <View style={styles.metricItem}>
                      <Text style={styles.metricLabel}>ดูแลอาหารสมบูรณ์</Text>
                      <Text style={styles.metricVal}>100%</Text>
                    </View>
                    <View style={styles.metricItem}>
                      <Text style={styles.metricLabel}>ตอบรับงานเร็ว</Text>
                      <Text style={styles.metricVal}>98.2%</Text>
                    </View>
                  </View>

                  <Text style={[styles.detailSectionTitle, { marginTop: 16 }]}>คำชมล่าสุดจากลูกค้าจริง:</Text>
                  <View style={styles.commentCard}>
                    <Text style={styles.commentHeader}>5.0 ดาว · ออเดอร์ #ORD-1092</Text>
                    <Text style={styles.commentText}>"อาหารส่งไวมาก ยังร้อนอยู่เลย พูดจาสุภาพมากครับ"</Text>
                    <Text style={styles.commentTime}>ส่งสำเร็จ 20 นาทีที่แล้ว</Text>
                  </View>
                  <View style={styles.commentCard}>
                    <Text style={styles.commentHeader}>5.0 ดาว · ออเดอร์ #ORD-1088</Text>
                    <Text style={styles.commentText}>"โทรแจ้งก่อนถึง วางอาหารในจุดที่แจ้งไว้เรียบร้อยดีมากค่ะ"</Text>
                    <Text style={styles.commentTime}>วันนี้ 11:20 น.</Text>
                  </View>
                  <View style={styles.commentCard}>
                    <Text style={styles.commentHeader}>5.0 ดาว · ออเดอร์ #ORD-1075</Text>
                    <Text style={styles.commentText}>"ขับขี่ระมัดระวัง น้ำไม่หกเลย ขอบคุณมากครับ"</Text>
                    <Text style={styles.commentTime}>เมื่อวานนี้ 19:40 น.</Text>
                  </View>
                </View>
              )}

              {/* 2. Completed Orders Details */}
              {activeDetailModal === 'orders' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <Text style={[styles.detailBigScore, { color: '#FFFFFF' }]}>142</Text>
                    <Text style={styles.detailScoreDesc}>ออเดอร์ที่วิ่งส่งสำเร็จทั้งหมด</Text>
                    <Text style={styles.detailDistanceText}>ระยะทางรวมสะสม: 486.5 กิโลเมตร</Text>
                  </View>

                  <Text style={styles.detailSectionTitle}>ยอดงานแยกตามโซนพื้นที่:</Text>
                  <View style={styles.zoneStatRow}>
                    <Text style={styles.zoneStatName}>โซนหลัก (อำเภอเมืองมหาสารคาม):</Text>
                    <Text style={styles.zoneStatVal}>118 งาน (83%)</Text>
                  </View>
                  <View style={styles.zoneStatRow}>
                    <Text style={styles.zoneStatName}>โซนท่าคันโท:</Text>
                    <Text style={styles.zoneStatVal}>16 งาน (11%)</Text>
                  </View>
                  <View style={styles.zoneStatRow}>
                    <Text style={styles.zoneStatName}>โซนศรีธาตุ:</Text>
                    <Text style={styles.zoneStatVal}>8 งาน (6%)</Text>
                  </View>

                  <Text style={[styles.detailSectionTitle, { marginTop: 16 }]}>ออเดอร์ล่าสุดที่ส่งสำเร็จ:</Text>
                  <View style={styles.orderHistoryItem}>
                    <View style={styles.orderHistoryTop}>
                      <Text style={styles.orderHistoryNo}>#ORD-1092</Text>
                      <Text style={styles.orderHistoryPayout}>+฿20.00</Text>
                    </View>
                    <Text style={styles.orderHistoryRoute}>ข้าวมันไก่ตอนสูตรเด็ด ➔ หอพัก มมส.อินเตอร์</Text>
                    <Text style={styles.orderHistoryMeta}>ระยะทาง 2.4 กม. · วันนี้ 12:35 น.</Text>
                  </View>
                  <View style={styles.orderHistoryItem}>
                    <View style={styles.orderHistoryTop}>
                      <Text style={styles.orderHistoryNo}>#ORD-1088</Text>
                      <Text style={styles.orderHistoryPayout}>+฿30.00</Text>
                    </View>
                    <Text style={styles.orderHistoryRoute}>ส้มตำแซ่บนัว ➔ ตลาดชุมชนท่าคันโท</Text>
                    <Text style={styles.orderHistoryMeta}>ระยะทาง 4.1 กม. · วันนี้ 11:15 น.</Text>
                  </View>
                  <View style={styles.orderHistoryItem}>
                    <View style={styles.orderHistoryTop}>
                      <Text style={styles.orderHistoryNo}>#ORD-1075</Text>
                      <Text style={styles.orderHistoryPayout}>+฿25.00</Text>
                    </View>
                    <Text style={styles.orderHistoryRoute}>กะเพราถาดเจ๊ณี ➔ ศูนย์ราชการมหาสารคาม</Text>
                    <Text style={styles.orderHistoryMeta}>ระยะทาง 3.2 กม. · เมื่อวานนี้</Text>
                  </View>
                  <View style={styles.orderHistoryItem}>
                    <View style={styles.orderHistoryTop}>
                      <Text style={styles.orderHistoryNo}>#ORD-1064</Text>
                      <Text style={styles.orderHistoryPayout}>+฿15.00</Text>
                    </View>
                    <Text style={styles.orderHistoryRoute}>ก๋วยเตี๋ยวเรืออยุธยา ➔ ซอยสุขสมบูรณ์ 4</Text>
                    <Text style={styles.orderHistoryMeta}>ระยะทาง 1.8 กม. · เมื่อวานนี้</Text>
                  </View>
                </View>
              )}

              {/* 3. Payout 100% Policy Details */}
              {activeDetailModal === 'payout' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <Text style={[styles.detailBigScore, { color: '#4ADE80' }]}>100%</Text>
                    <Text style={styles.detailScoreDesc}>ส่วนแบ่งค่ารอบเต็มทุกบิล (0% GP ไม่หักค่าบริการ)</Text>
                    <Text style={styles.detailDistanceText}>ยอดค่ารอบสะสมรวม: <Text style={{ color: '#4ADE80', fontWeight: 'bold' }}>+฿5,280.00</Text></Text>
                  </View>

                  <Text style={styles.detailSectionTitle}>คำมั่นสัญญาธรรมภิบาลของ ดำริ Delivery:</Text>
                  <View style={styles.policyBox}>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>รับค่าส่งเต็ม 100%:</Text> ค่าจัดส่งที่ลูกค้าชำระจะโอนเข้ากระเป๋าไรเดอร์เต็มจำนวน 100% ทุกบิล ไม่มีการหักค่าธรรมเนียมแม้แต่บาทเดียว
                    </Text>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>โบนัสเงินสดอัตโนมัติ:</Text> วิ่งส่งอาหารสำเร็จครบทุกๆ 2 ออเดอร์ รับเงินโบนัสพิเศษ <Text style={{ color: '#4ADE80', fontWeight: 'bold' }}>+฿1</Text> เข้ากระเป๋าเงินทันที
                    </Text>
                    <Text style={styles.policyItem}>
                      <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>ถอนเงิน On-Demand:</Text> ไรเดอร์สามารถกดแจ้งถอนเงินเข้าบัญชีธนาคารได้ตลอดเวลา ยอดโอนเข้าบัญชีตรง
                    </Text>
                  </View>

                  <Text style={[styles.detailSectionTitle, { marginTop: 16 }]}>ตารางอัตราค่ารอบมาตรฐานตามระยะทาง:</Text>
                  <View style={styles.rateTable}>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>0 - 1.9 กม.</Text><Text style={styles.rateCol2}>฿15.00 เต็ม</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>1.91 - 2.9 กม.</Text><Text style={styles.rateCol2}>฿20.00 เต็ม</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>2.91 - 3.9 กม.</Text><Text style={styles.rateCol2}>฿25.00 เต็ม</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>3.91 - 5.8 กม.</Text><Text style={styles.rateCol2}>฿30.00 เต็ม</Text></View>
                    <View style={styles.rateRow}><Text style={styles.rateCol1}>มากกว่า 5.8 กม.</Text><Text style={styles.rateCol2}>คำนวณตามจริง</Text></View>
                  </View>

                  <TouchableOpacity
                    style={styles.gotoWalletBtn}
                    onPress={() => {
                      setActiveDetailModal(null);
                      router.push('/(rider)/wallet');
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.gotoWalletBtnText}>ไปที่หน้ากระเป๋าเงินไรเดอร์ (Wallet) →</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* 4. Vehicle Details */}
              {activeDetailModal === 'vehicle' && (
                <View>
                  <View style={styles.detailScoreBox}>
                    <TabIcon name={isCar ? 'car' : 'scooter'} color="#FFFFFF" size={40} style={{ marginBottom: 8 }} />
                    <Text style={[styles.detailBigScore, { fontSize: 20 }]}>{vehicleModel || 'Honda Wave 125i (สีน้ำเงิน-ดำ)'}</Text>
                    <Text style={styles.detailScoreDesc}>ยานพาหนะที่ลงทะเบียนวิ่งงาน</Text>
                  </View>

                  <View style={styles.vehicleInfoList}>
                    <View style={styles.vehicleInfoRow}>
                      <Text style={styles.vehicleInfoLabel}>ประเภทยานพาหนะ:</Text>
                      <Text style={styles.vehicleInfoVal}>{originalProfile?.vehicle_type || 'รถจักรยานยนต์'}</Text>
                    </View>
                    <View style={styles.vehicleInfoRow}>
                      <Text style={styles.vehicleInfoLabel}>หมายเลขทะเบียนรถ:</Text>
                      <Text style={[styles.vehicleInfoVal, { color: '#FFFFFF', fontWeight: 'bold' }]}>
                        {originalProfile?.vehicle_plate || '1กข-9999 มหาสารคาม'}
                      </Text>
                    </View>
                    <View style={styles.vehicleInfoRow}>
                      <Text style={styles.vehicleInfoLabel}>เลขที่ใบอนุญาตขับขี่:</Text>
                      <Text style={[styles.vehicleInfoVal, { color: '#FFFFFF', fontWeight: 'bold' }]}>
                        {originalProfile?.license_no || '64000123'} (อนุมัติแล้ว)
                      </Text>
                    </View>
                    <View style={styles.vehicleInfoRow}>
                      <Text style={styles.vehicleInfoLabel}>สถานะความปลอดภัย:</Text>
                      <Text style={[styles.vehicleInfoVal, { color: '#FFFFFF' }]}>พร้อมวิ่งงานถูกกฎหมาย</Text>
                    </View>
                    <View style={styles.vehicleInfoRow}>
                      <Text style={styles.vehicleInfoLabel}>โซนพื้นที่ประจำ:</Text>
                      <Text style={styles.vehicleInfoVal}>{zone}</Text>
                    </View>
                  </View>
                </View>
              )}
            </ScrollView>

            <TouchableOpacity
              style={styles.detailModalBottomCloseBtn}
              onPress={() => setActiveDetailModal(null)}
              activeOpacity={0.8}
            >
              <Text style={styles.detailModalBottomCloseText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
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
  centerContainer: {
    flex: 1,
    backgroundColor: '#050505',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#A1A1AA',
    marginTop: 12,
    fontSize: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  backBtnText: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  headerSub: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
  },
  sectionCard: {
    backgroundColor: '#0F0F12',
    borderWidth: 1,
    borderColor: '#222227',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 12,
  },
  badgeNeutral: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  sectionSub: {
    color: '#E4E4E7',
    fontSize: 12,
    marginTop: 2,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  avatarBox: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 1,
    borderColor: '#3F3F46',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  emptyAvatar: {
    backgroundColor: '#27272A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarNameText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  avatarSubText: {
    color: '#71717A',
    fontSize: 12,
    marginTop: 2,
    marginBottom: 8,
  },
  changeAvatarBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  changeAvatarBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  vehiclePhotoCard: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
  },
  vehiclePhotoTitle: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
  },
  vehiclePlateBadge: {
    backgroundColor: '#27272A',
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  vehicleThumbBox: {
    width: '100%',
    height: 140,
    borderRadius: 8,
    overflow: 'hidden',
  },
  vehicleThumbImage: {
    width: '100%',
    height: '100%',
  },
  emptyVehicleBox: {
    height: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusToggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
    marginBottom: 14,
  },
  statusToggleTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '600',
  },
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
  },
  instantTag: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '700',
  },
  hintTag: {
    color: '#E4E4E7',
    fontSize: 11,
    fontWeight: '500',
  },
  input: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 14,
  },
  zoneRadioOption: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  zoneRadioOptionActive: {
    borderColor: '#FFFFFF',
    backgroundColor: '#1E1E24',
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#52525B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleActive: {
    borderColor: '#FFFFFF',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#FFFFFF',
  },
  zoneTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  zoneTitleActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  zoneDesc: {
    color: '#E4E4E7',
    fontSize: 11,
    marginTop: 2,
  },
  inspectVehicleLink: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  statsSectionHeading: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  statsSectionHint: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
  },
  statsSummaryGrid: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  statBox: {
    flex: 1,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 10,
    alignItems: 'center',
  },
  statBoxTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 4,
  },
  statChevron: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '800',
  },
  statBoxLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  statBoxValue: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  statBoxSub: {
    color: '#E4E4E7',
    fontSize: 10,
    marginTop: 2,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderWidth: 1,
    borderColor: '#22C55E',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  verifiedBadgeText: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '800',
  },
  readOnlyContainer: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  readOnlyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  readOnlyIconBox: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  readOnlyLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  readOnlyValue: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  readOnlyBankValue: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  readOnlyAccountNo: {
    color: '#FFFFFF',
    fontSize: 13,
    marginTop: 2,
  },
  readOnlyAccountHolder: {
    color: '#FFFFFF',
    fontSize: 12,
    marginTop: 2,
  },
  readOnlySubValue: {
    color: '#FFFFFF',
    fontSize: 12,
    marginTop: 2,
  },
  readOnlyDivider: {
    height: 1,
    backgroundColor: '#18181B',
    marginVertical: 12,
  },
  openEditBtn: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  openEditBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  openEditBtnSub: {
    color: '#A1A1AA',
    fontSize: 11,
    marginTop: 3,
    textAlign: 'center',
  },
  pendingNoticeInline: {
    backgroundColor: '#1C1917',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 10,
    padding: 12,
  },
  pendingNoticeInlineTitle: {
    color: '#FBBF24',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  pendingNoticeInlineSub: {
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 17,
  },
  securityBanner: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  securityBannerText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
  },
  bankGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  bankChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  bankChipActive: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  bankChipText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  bankChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  uploadDocBox: {
    backgroundColor: '#09090B',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#3F3F46',
    borderRadius: 10,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadDocTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  uploadDocSub: {
    color: '#71717A',
    fontSize: 11,
    textAlign: 'center',
  },
  supportingPreviewBox: {
    backgroundColor: '#09090B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#4ADE80',
    padding: 10,
  },
  supportingImage: {
    width: '100%',
    height: 160,
    borderRadius: 8,
    marginBottom: 8,
  },
  supportingActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  imageActionBtn: {
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    borderWidth: 1,
    borderColor: '#52525B',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  imageActionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  deleteBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.8)',
    borderColor: '#EF4444',
  },
  deleteBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  cancelEditBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  cancelEditBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  submitSensitiveBtn: {
    flex: 2,
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  submitSensitiveBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
  },
  pendingRequestCard: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  pendingHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  pendingBadge: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  pendingBadgeText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },
  pendingDate: {
    color: '#A1A1AA',
    fontSize: 11,
  },
  pendingTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 4,
  },
  pendingSub: {
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 10,
  },
  diffTable: {
    backgroundColor: '#09090B',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    gap: 6,
  },
  diffRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  diffLabel: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
    minWidth: 90,
  },
  diffCurrent: {
    color: '#71717A',
    fontSize: 12,
    textDecorationLine: 'line-through',
  },
  diffArrow: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  diffRequested: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  rejectedRequestCard: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  rejectedTitle: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  rejectedReason: {
    color: '#FFFFFF',
    fontSize: 12,
    marginBottom: 4,
  },
  rejectedHint: {
    color: '#A1A1AA',
    fontSize: 11,
  },
  saveBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '800',
  },
  // Detail Modal Styles
  detailModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  detailModalCard: {
    width: '100%',
    maxHeight: '85%',
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    overflow: 'hidden',
  },
  detailModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    backgroundColor: '#18181B',
  },
  detailModalTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  detailModalSub: {
    color: '#A1A1AA',
    fontSize: 11,
    marginTop: 2,
  },
  detailModalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailModalCloseText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  detailModalBody: {
    padding: 16,
  },
  detailScoreBox: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  detailBigScore: {
    color: '#FFFFFF',
    fontSize: 36,
    fontWeight: '900',
  },
  detailStarsRow: {
    fontSize: 18,
    marginVertical: 4,
  },
  detailScoreDesc: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 2,
  },
  detailDistanceText: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 4,
  },
  detailSectionTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 8,
  },
  ratingBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  ratingBarLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    width: 44,
  },
  ratingBarTrack: {
    flex: 1,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#27272A',
    overflow: 'hidden',
  },
  ratingBarFill: {
    height: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 4,
  },
  ratingBarCount: {
    color: '#FFFFFF',
    fontSize: 11,
    minWidth: 80,
    textAlign: 'right',
  },
  metricGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  metricItem: {
    flex: 1,
    backgroundColor: '#18181B',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 10,
    alignItems: 'center',
  },
  metricLabel: {
    color: '#FFFFFF',
    fontSize: 11,
    marginBottom: 4,
    textAlign: 'center',
  },
  metricVal: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  commentCard: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 10,
    marginBottom: 8,
  },
  commentHeader: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  commentText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  commentTime: {
    color: '#E4E4E7',
    fontSize: 10,
  },
  zoneStatRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  zoneStatName: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  zoneStatVal: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  orderHistoryItem: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 10,
    marginBottom: 8,
  },
  orderHistoryTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  orderHistoryNo: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  orderHistoryPayout: {
    color: '#4ADE80',
    fontSize: 13,
    fontWeight: '800',
  },
  orderHistoryRoute: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 2,
  },
  orderHistoryMeta: {
    color: '#E4E4E7',
    fontSize: 11,
  },
  policyBox: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
    gap: 8,
  },
  policyItem: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
  },
  rateTable: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    overflow: 'hidden',
  },
  rateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#222227',
  },
  rateCol1: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  rateCol2: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  gotoWalletBtn: {
    marginTop: 14,
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  gotoWalletBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  vehicleInfoList: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
    gap: 8,
  },
  vehicleInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#222227',
  },
  vehicleInfoLabel: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  vehicleInfoVal: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  detailModalBottomCloseBtn: {
    backgroundColor: '#18181B',
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingVertical: 13,
    alignItems: 'center',
  },
  detailModalBottomCloseText: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '700',
  },
});
