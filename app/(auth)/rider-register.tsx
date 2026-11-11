import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Alert,
  ActivityIndicator,
  Image,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../../src/context/AuthContext';
import { RiderRegistrationService } from '../../src/services/riderRegistrationService';

export interface BankOption {
  id: string;
  name: string;
  shortName: string;
}

const BANK_OPTIONS: BankOption[] = [
  { id: 'KBANK', name: 'กสิกรไทย (KBANK)', shortName: 'กสิกร' },
  { id: 'SCB', name: 'ไทยพาณิชย์ (SCB)', shortName: 'ไทยพาณิชย์' },
  { id: 'KTB', name: 'กรุงไทย (KTB)', shortName: 'กรุงไทย' },
  { id: 'BBL', name: 'กรุงเทพ (BBL)', shortName: 'กรุงเทพ' },
  { id: 'BAY', name: 'กรุงศรีอยุธยา (BAY)', shortName: 'กรุงศรี' },
  { id: 'TTB', name: 'ทีเอ็มบีธนชาต (TTB)', shortName: 'ทีทีบี ทหารไทย ธนชาต' },
  { id: 'GSB', name: 'ออมสิน (GSB)', shortName: 'ออมสิน' },
  { id: 'BAAC', name: 'ธ.ก.ส. (BAAC)', shortName: 'ธกส เพื่อการเกษตรและสหกรณ์การเกษตร' },
  { id: 'GHB', name: 'ธอส. (GHB)', shortName: 'ธอส อาคารสงเคราะห์' },
  { id: 'UOB', name: 'ยูโอบี (UOB)', shortName: 'ยูโอบี' },
  { id: 'CIMBT', name: 'ซีไอเอ็มบี ไทย (CIMBT)', shortName: 'ซีไอเอ็มบี' },
  { id: 'KKP', name: 'เกียรตินาคินภัทร (KKP)', shortName: 'เกียรตินาคิน' },
  { id: 'IBANK', name: 'อิสลามแห่งประเทศไทย (iBank)', shortName: 'อิสลาม' },
  { id: 'PROMPTPAY', name: 'พร้อมเพย์ (PromptPay)', shortName: 'พร้อมเพย์' },
];

const VEHICLE_TYPES = [
  { id: 'motorcycle', name: '🏍️ รถจักรยานยนต์ (แนะนำ)', desc: 'คล่องตัว รับออเดอร์ได้รวดเร็ว' },
  { id: 'car', name: '🚗 รถยนต์', desc: 'สำหรับออเดอร์ขนาดใหญ่หรือสภาพอากาศฝนตก' },
];

const DELIVERY_ZONES = [
  { id: 1, name: '📍 โซนหลัก (อำเภอเมืองมหาสารคาม)', desc: 'พื้นที่รอบมหาวิทยาลัยและตัวเมือง' },
  { id: 2, name: '📍 โซนท่าคันโท', desc: 'พื้นที่เขตอำเภอท่าคันโทและชุมชนใกล้เคียง' },
  { id: 3, name: '📍 โซนศรีธาตุ', desc: 'พื้นที่เขตอำเภอศรีธาตุและตลาดชุมชน' },
];

export default function RiderRegisterScreen() {
  const router = useRouter();
  const { refreshProfile } = useAuth();

  // Section 1: Account & Personal Info
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Section 2: Identification & License
  const [nationalId, setNationalId] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [idCardPhoto, setIdCardPhoto] = useState<string | null>(null);

  // Section 3: Vehicle & Delivery Zone
  const [vehicleType, setVehicleType] = useState('motorcycle');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [zoneId, setZoneId] = useState(1);
  const [vehiclePhoto, setVehiclePhoto] = useState<string | null>(null);

  // Section 4: Bank Account for Payouts
  const [selectedBank, setSelectedBank] = useState(BANK_OPTIONS[0].name);
  const [bankSearch, setBankSearch] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');

  // Section 5: Agreement
  const [agreedTerms, setAgreedTerms] = useState(true);

  // UI State
  const [submitting, setSubmitting] = useState(false);

  const filteredBanks = BANK_OPTIONS.filter((b) => {
    if (!bankSearch.trim()) return true;
    const query = bankSearch.toLowerCase().trim();
    return (
      b.name.toLowerCase().includes(query) ||
      b.id.toLowerCase().includes(query) ||
      b.shortName.toLowerCase().includes(query)
    );
  });

  const showAlert = (title: string, message: string) => {
    if (Platform.OS === 'web') {
      window.alert(`${title}\n\n${message}`);
    } else {
      Alert.alert(title, message);
    }
  };

  const handlePickIdCardImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปถ่ายบัตรประชาชน/ใบขับขี่');
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setIdCardPhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handlePickVehicleImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปถ่ายยานพาหนะ');
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setVehiclePhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handleRegister = async () => {
    // 1. Validation
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุลจริงตามบัตรประชาชน');
      return;
    }

    const cleanPhone = phone.trim().replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลัก');
      return;
    }

    if (password.length > 0 && password.length < 6) {
      showAlert('รหัสผ่านสั้นเกินไป', 'กรุณากำหนดรหัสผ่านอย่างน้อย 6 ตัวอักษร');
      return;
    }

    if (password && confirmPassword && password !== confirmPassword) {
      showAlert('รหัสผ่านไม่ตรงกัน', 'กรุณากรอกรหัสผ่านและยืนยันรหัสผ่านให้ตรงกัน');
      return;
    }

    const cleanNationalId = nationalId.trim().replace(/[^0-9]/g, '');
    if (!cleanNationalId || cleanNationalId.length !== 13) {
      showAlert('เลขบัตรประชาชนไม่ถูกต้อง', 'กรุณาระบุเลขประจำตัวประชาชน 13 หลักให้ครบถ้วน');
      return;
    }

    if (!vehiclePlate.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุหมายเลขทะเบียนรถและจังหวัด (เช่น 1กข-9999 มหาสารคาม)');
      return;
    }

    if (!bankAccount.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินโอนค่ารอบ');
      return;
    }

    if (!agreedTerms) {
      showAlert('ยังไม่ยอมรับสัญญา', 'กรุณากดติ๊กยอมรับสัญญาข้อตกลงการเป็นไรเดอร์พาร์ทเนอร์ก่อนดำเนินการ');
      return;
    }

    const selectedZoneObj = DELIVERY_ZONES.find((z) => z.id === zoneId) || DELIVERY_ZONES[0];

    try {
      setSubmitting(true);

      const result = await RiderRegistrationService.registerRider({
        fullName: fullName.trim(),
        phone: cleanPhone,
        email: email.trim() || undefined,
        password: password || undefined,
        nationalId: cleanNationalId,
        licenseNo: licenseNo.trim() || undefined,
        vehicleType,
        vehiclePlate: vehiclePlate.trim(),
        vehicleModel: vehicleModel.trim() || undefined,
        zoneId,
        zoneName: selectedZoneObj.name.replace('📍 ', ''),
        bankName: selectedBank,
        bankAccount: bankAccount.trim(),
        bankAccountName: bankAccountName.trim() || fullName.trim(),
        agreedTerms: true,
        idCardPhotoUri: idCardPhoto || undefined,
        vehiclePhotoUri: vehiclePhoto || undefined,
      });

      if (refreshProfile) {
        await refreshProfile();
      }

      const successTitle = 'ส่งใบสมัครไรเดอร์เรียบร้อย 🎉';
      const successMsg = `ระบบส่งข้อมูลและแจ้งเตือนไปยังทีมผู้ดูแลระบบ (Admin) เพื่อตรวจสอบและอนุมัติแล้ว\n\n🛵 ผู้สมัคร: ${result.userProfile.full_name}\nทะเบียน: ${vehiclePlate}\nโซน: ${selectedZoneObj.name}\n\nเมื่อแอดมินอนุมัติแล้ว คุณสามารถเข้าสู่ระบบและเริ่มเปิดรับงานได้ทันทีครับ`;

      if (Platform.OS === 'web') {
        window.alert(`${successTitle}\n\n${successMsg}`);
        router.replace('/(rider)');
      } else {
        Alert.alert(successTitle, successMsg, [
          {
            text: 'เข้าสู่แอปไรเดอร์',
            onPress: () => router.replace('/(rider)'),
          },
        ]);
      }
    } catch (err: any) {
      showAlert('การสมัครไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการลงทะเบียน กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedZoneObj = DELIVERY_ZONES.find((z) => z.id === zoneId) || DELIVERY_ZONES[0];

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
        {/* Top Header & Back Button */}
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.back()}
            activeOpacity={0.7}
          >
            <Text style={styles.backBtnText}>← เข้าสู่ระบบ</Text>
          </TouchableOpacity>
          <View style={styles.roleTag}>
            <Text style={styles.roleTagText}>🛵 DUMRI RIDER PARTNER</Text>
          </View>
        </View>

        {/* Hero Title Card */}
        <View style={styles.heroCard}>
          <Text style={styles.heroPreTitle}>ใบสมัครพาร์ทเนอร์คนขับ</Text>
          <Text style={styles.heroTitle}>ร่วมเป็นไรเดอร์ส่งอาหาร Dumri Delivery</Text>
          <Text style={styles.heroSub}>
            รับค่าส่ง 100% เต็มจำนวน ไม่หัก GP • สะสมโบนัสพิเศษทุก 2 ออเดอร์ • เบิกเงิน On-Demand ได้ทุกวัน
          </Text>

          {/* Key Value Badges */}
          <View style={styles.kpiRow}>
            <View style={styles.kpiBadge}>
              <Text style={styles.kpiBadgeTitle}>100% ค่าส่ง</Text>
              <Text style={styles.kpiBadgeSub}>ไม่หักเปอร์เซ็นต์ GP</Text>
            </View>
            <View style={styles.kpiBadge}>
              <Text style={styles.kpiBadgeTitle}>+1 บาท โบนัส</Text>
              <Text style={styles.kpiBadgeSub}>ทุก 2 เที่ยวส่งสำเร็จ</Text>
            </View>
            <View style={styles.kpiBadge}>
              <Text style={styles.kpiBadgeTitle}>On-Demand</Text>
              <Text style={styles.kpiBadgeSub}>ถอนเงินรายวันตามจริง</Text>
            </View>
          </View>
        </View>

        {/* ========================================================================= */}
        {/* REGISTRATION FORM SECTIONS                                                */}
        {/* ========================================================================= */}
        <View style={styles.formCard}>
          {/* ========================================================================= */}
          {/* SECTION 1: PERSONAL & ACCOUNT INFO                                       */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>1</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>ข้อมูลส่วนตัวและบัญชีผู้ใช้งาน</Text>
              <Text style={styles.sectionSub}>ข้อมูลสำหรับใช้เข้าสู่ระบบและติดต่อประสานงาน</Text>
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              ชื่อ-นามสกุลจริง (ตรงตามบัตรประชาชน) <Text style={styles.req}>*</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น นายกิตติพงษ์ ว่องไว"
              placeholderTextColor="#71717A"
              value={fullName}
              onChangeText={setFullName}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              เบอร์โทรศัพท์มือถือ (9-10 หลัก) <Text style={styles.req}>*</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น 0891123344"
              placeholderTextColor="#71717A"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>อีเมลติดต่อ (ไม่บังคับ)</Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น rider.dumri@gmail.com"
              placeholderTextColor="#71717A"
              keyboardType="email-address"
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
            />
          </View>

          <View style={styles.rowInputs}>
            <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
              <Text style={styles.label}>
                รหัสผ่าน (อย่างน้อย 6 หลัก) <Text style={styles.req}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="••••••"
                placeholderTextColor="#71717A"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
              />
            </View>
            <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
              <Text style={styles.label}>
                ยืนยันรหัสผ่าน <Text style={styles.req}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="••••••"
                placeholderTextColor="#71717A"
                secureTextEntry
                value={confirmPassword}
                onChangeText={setConfirmPassword}
              />
            </View>
          </View>

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 2: IDENTIFICATION & LICENSE                                      */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>2</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>ข้อมูลประจำตัวและใบอนุญาตขับขี่</Text>
              <Text style={styles.sectionSub}>ข้อมูลตามเงื่อนไขฐานข้อมูลสำหรับการตรวจสอบสิทธิ์</Text>
            </View>
          </View>

          <View style={styles.inputGroup}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Text style={styles.label}>
                เลขประจำตัวประชาชน (13 หลัก) <Text style={styles.req}>*</Text>
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '700',
                  color: nationalId.trim().replace(/[^0-9]/g, '').length === 13 ? '#4ADE80' : '#A1A1AA',
                }}
              >
                {nationalId.trim().replace(/[^0-9]/g, '').length}/13 หลัก
              </Text>
            </View>
            <TextInput
              style={styles.input}
              placeholder="เช่น 1449900123456"
              placeholderTextColor="#71717A"
              keyboardType="number-pad"
              maxLength={13}
              value={nationalId}
              onChangeText={setNationalId}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>เลขที่ใบอนุญาตขับขี่รถจักรยานยนต์ / รถยนต์</Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น 64000123 หรือ กท.12345"
              placeholderTextColor="#71717A"
              value={licenseNo}
              onChangeText={setLicenseNo}
            />
          </View>

          {/* Photo of ID Card / License */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              📸 รูปถ่ายบัตรประชาชน หรือ ใบขับขี่ (สำหรับแอดมินตรวจสอบความถูกต้อง)
            </Text>
            {idCardPhoto ? (
              <View style={styles.previewBox}>
                <Image source={{ uri: idCardPhoto }} style={styles.previewImage} resizeMode="cover" />
                <View style={styles.previewActionRow}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickIdCardImage}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.changePhotoBtnText}>🔄 เปลี่ยนรูปเอกสาร</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setIdCardPhoto(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.removePhotoBtnText}>✕ ลบรูป</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadBox}
                onPress={handlePickIdCardImage}
                activeOpacity={0.8}
              >
                <Text style={styles.uploadIcon}>🪪</Text>
                <Text style={styles.uploadTitle}>แตะเพื่อเลือกรูปถ่ายบัตรประชาชน หรือ ใบขับขี่</Text>
                <Text style={styles.uploadSub}>รองรับไฟล์ภาพ JPG, PNG (ตรวจสอบชัดเจน)</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 3: VEHICLE & DELIVERY ZONE                                       */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>3</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>ข้อมูลยานพาหนะและโซนพื้นที่วิ่งงาน</Text>
              <Text style={styles.sectionSub}>ยานพาหนะที่ใช้จัดส่งและพื้นที่ประจำที่สะดวกวิ่งงาน</Text>
            </View>
          </View>

          {/* Vehicle Type Selection */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              ประเภทยานพาหนะ <Text style={styles.req}>*</Text>
            </Text>
            <View style={styles.vehicleTypeRow}>
              {VEHICLE_TYPES.map((v) => {
                const active = vehicleType === v.id;
                return (
                  <TouchableOpacity
                    key={v.id}
                    style={[styles.vehicleTypeCard, active && styles.vehicleTypeCardActive]}
                    onPress={() => setVehicleType(v.id)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.vehicleTypeName, active && styles.vehicleTypeNameActive]}>
                      {v.name}
                    </Text>
                    <Text style={styles.vehicleTypeDesc}>{v.desc}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View style={styles.rowInputs}>
            <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
              <Text style={styles.label}>
                หมายเลขทะเบียนรถ <Text style={styles.req}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 1กข-9999 มหาสารคาม"
                placeholderTextColor="#71717A"
                value={vehiclePlate}
                onChangeText={setVehiclePlate}
              />
            </View>
            <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
              <Text style={styles.label}>ยี่ห้อ / รุ่นรถ</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น Honda Wave 125i"
                placeholderTextColor="#71717A"
                value={vehicleModel}
                onChangeText={setVehicleModel}
              />
            </View>
          </View>

          {/* Delivery Zone Selection */}
          <View style={[styles.inputGroup, { marginTop: 14 }]}>
            <Text style={styles.label}>
              โซนพื้นที่ประจำที่ต้องการวิ่งงาน <Text style={styles.req}>*</Text>
            </Text>
            <View style={styles.zoneList}>
              {DELIVERY_ZONES.map((z) => {
                const active = zoneId === z.id;
                return (
                  <TouchableOpacity
                    key={z.id}
                    style={[styles.zoneCard, active && styles.zoneCardActive]}
                    onPress={() => setZoneId(z.id)}
                    activeOpacity={0.8}
                  >
                    <View style={styles.zoneRadioRow}>
                      <View style={[styles.radioCircle, active && styles.radioCircleActive]}>
                        {active && <View style={styles.radioDot} />}
                      </View>
                      <View style={{ flex: 1, marginLeft: 10 }}>
                        <Text style={[styles.zoneName, active && styles.zoneNameActive]}>{z.name}</Text>
                        <Text style={styles.zoneDesc}>{z.desc}</Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Vehicle Photo */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              📸 รูปถ่ายยานพาหนะพร้อมป้ายทะเบียน (ช่วยระบุตัวตนและตรวจสอบสภาพรถ)
            </Text>
            {vehiclePhoto ? (
              <View style={styles.previewBox}>
                <Image source={{ uri: vehiclePhoto }} style={styles.previewImage} resizeMode="cover" />
                <View style={styles.previewActionRow}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickVehicleImage}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.changePhotoBtnText}>🔄 เปลี่ยนรูปยานพาหนะ</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setVehiclePhoto(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.removePhotoBtnText}>✕ ลบรูป</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadBox}
                onPress={handlePickVehicleImage}
                activeOpacity={0.8}
              >
                <Text style={styles.uploadIcon}>🛵</Text>
                <Text style={styles.uploadTitle}>แตะเพื่อเลือกรูปถ่ายยานพาหนะที่เห็นป้ายทะเบียนชัดเจน</Text>
                <Text style={styles.uploadSub}>รองรับไฟล์ภาพ JPG, PNG</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 4: BANK ACCOUNT FOR PAYOUTS                                       */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>4</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>บัญชีธนาคารสำหรับรับเงินโอนค่ารอบ</Text>
              <Text style={styles.sectionSub}>โอนเงินค่าจัดส่ง 100% และเงินโบนัสเข้าบัญชีเมื่อทำเรื่องแจ้งถอน</Text>
            </View>
          </View>

          {/* Bank Select Chips */}
          <View style={styles.inputGroup}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Text style={styles.label}>
                เลือกธนาคาร <Text style={styles.req}>*</Text>
              </Text>
              <Text style={styles.bankSelectedBadge}>
                เลือก: <Text style={{ color: '#4ADE80', fontWeight: '800' }}>{selectedBank}</Text>
              </Text>
            </View>

            {/* Instant Bank Search Input */}
            <View style={styles.bankSearchContainer}>
              <Text style={styles.searchIconText}>🔍</Text>
              <TextInput
                style={styles.bankSearchInput}
                placeholder="ค้นหาชื่อธนาคาร (เช่น กสิกร, ไทยพาณิชย์, กรุงศรี, ธกส, ธอส)..."
                placeholderTextColor="#71717A"
                value={bankSearch}
                onChangeText={setBankSearch}
              />
              {bankSearch.trim().length > 0 && (
                <TouchableOpacity
                  onPress={() => setBankSearch('')}
                  style={styles.clearSearchBtn}
                  activeOpacity={0.7}
                >
                  <Text style={styles.clearSearchBtnText}>✕ ล้าง</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Bank Chips */}
            <View style={styles.chipRow}>
              {filteredBanks.map((b) => {
                const active = selectedBank === b.name;
                return (
                  <TouchableOpacity
                    key={b.id}
                    style={[styles.bankChip, active && styles.bankChipActive]}
                    onPress={() => setSelectedBank(b.name)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.bankChipText, active && styles.bankChipTextActive]}>
                      {active ? `✓ ${b.name}` : b.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              {filteredBanks.length === 0 && (
                <View style={styles.noBankFoundBox}>
                  <Text style={styles.noBankFoundText}>ไม่พบธนาคารที่ตรงกับ "{bankSearch}"</Text>
                  <TouchableOpacity onPress={() => setBankSearch('')} style={styles.resetBankBtn}>
                    <Text style={styles.resetBankBtnText}>ดูธนาคารทั้งหมด ({BANK_OPTIONS.length} ธนาคาร)</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              เลขที่บัญชีธนาคาร (ตัวเลขเท่านั้น) <Text style={styles.req}>*</Text>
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

          <View style={styles.inputGroup}>
            <Text style={styles.label}>ชื่อบัญชีธนาคาร (ต้องตรงกับชื่อผู้สมัครเปิดใช้งาน)</Text>
            <TextInput
              style={styles.input}
              placeholder={fullName || 'เช่น นายกิตติพงษ์ ว่องไว'}
              placeholderTextColor="#71717A"
              value={bankAccountName}
              onChangeText={setBankAccountName}
            />
          </View>

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 5: RIDER PARTNER AGREEMENT & CONTRACT                             */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={[styles.sectionBadge, { backgroundColor: '#FB923C' }]}>
              <Text style={[styles.sectionBadgeText, { color: '#000000' }]}>5</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionTitle, { color: '#FB923C' }]}>
                สัญญาและข้อตกลงไรเดอร์พาร์ทเนอร์ Dumri Delivery
              </Text>
              <Text style={styles.sectionSub}>สิทธิประโยชน์การการันตีรายได้และมาตรฐานการขับขี่</Text>
            </View>
          </View>

          {/* Agreement Contract Card */}
          <View style={styles.contractCard}>
            <View style={styles.contractHeader}>
              <Text style={styles.contractHeaderTitle}>📜 เงื่อนไขสัญญาการร่วมงานไรเดอร์ส่งอาหาร</Text>
              <Text style={styles.contractHeaderDate}>
                มีผลบังคับใช้เมื่อแอดมินอนุมัติบัญชี
              </Text>
            </View>

            {/* Core Rider Clauses */}
            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>🛵 1. 100% ค่าจัดส่งเป็นของไรเดอร์ (Rider Compensation)</Text>
              <Text style={styles.clauseBody}>
                แพลตฟอร์ม Dumri Delivery ไม่หักค่าบริการหรือเปอร์เซ็นต์ GP จากค่าจัดส่ง ค่าส่งตามระยะทางทั้งหมดที่เรียกเก็บจากลูกค้า (15 บาท, 20 บาท, 25 บาท, 30 บาท + ค่าระยะทาง) เป็นรายได้ของไรเดอร์ผู้จัดส่งเต็ม 100%
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>🎁 2. สิทธิประโยชน์โบนัสพิเศษ (Rider Bonus Incentive)</Text>
              <Text style={styles.clauseBody}>
                ไรเดอร์จะได้รับโบนัสสะสมพิเศษเพิ่ม 1 บาท ต่อทุกๆ 2 ออเดอร์ที่จัดส่งสำเร็จตามเกณฑ์ส่งเสริมการขับขี่ โดยระบบจะสะสมเข้ากระเป๋าเงิน Rider Wallet อัตโนมัติ
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>💸 3. การเบิกถอนเงินรายวันตามยอดจริง (On-Demand Payout)</Text>
              <Text style={styles.clauseBody}>
                ยอดเงินสะสมในกระเป๋าเงินสามารถส่งคำขอถอนเงิน (On-Demand Withdrawal) ได้ตลอดเวลา โดยผู้ดูแลระบบ (Admin) จะตรวจสอบและโอนเงินเข้าบัญชีธนาคาร {selectedBank} ที่ระบุไว้โดยตรง
              </Text>
            </View>

            <View style={[styles.clauseItem, { borderBottomWidth: 0, paddingBottom: 0 }]}>
              <Text style={styles.clauseTitle}>🛡️ 4. ข้อกำหนดความปลอดภัยและมาตรฐานบริการ</Text>
              <Text style={styles.clauseBody}>
                ไรเดอร์ต้องมีใบอนุญาตขับขี่ที่ถูกต้อง สวมหมวกนิรภัยขณะปฏิบัติงาน ส่งมอบอาหารให้อยู่ในสภาพสมบูรณ์ ไม่เปิดแกะอาหารของลูกค้า และปฏิบัติต่อลูกค้าและร้านค้าด้วยความสุภาพ
              </Text>
            </View>

            {/* Checkbox Agreement */}
            <TouchableOpacity
              style={styles.checkboxRow}
              onPress={() => setAgreedTerms(!agreedTerms)}
              activeOpacity={0.8}
            >
              <View style={[styles.checkbox, agreedTerms && styles.checkboxActive]}>
                {agreedTerms && <Text style={styles.checkmark}>✓</Text>}
              </View>
              <Text style={styles.checkboxLabel}>
                ฉันได้อ่าน ทำความเข้าใจ และยินยอมปฏิบัติตาม{' '}
                <Text style={{ color: '#FB923C', fontWeight: '800' }}>
                  สัญญาและข้อตกลงการเป็นไรเดอร์พาร์ทเนอร์ Dumri Delivery
                </Text>{' '}
                ทุกประการ <Text style={styles.req}>*</Text>
              </Text>
            </TouchableOpacity>
          </View>

          {/* Submit Button */}
          <TouchableOpacity
            style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
            onPress={handleRegister}
            disabled={submitting}
            activeOpacity={0.85}
          >
            {submitting ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <ActivityIndicator size="small" color="#000000" />
                <Text style={styles.submitBtnText}> กำลังส่งใบสมัครและแจ้งเตือนแอดมิน...</Text>
              </View>
            ) : (
              <Text style={styles.submitBtnText}>
                🚀 ส่งใบสมัครเป็นไรเดอร์พาร์ทเนอร์ Dumri Delivery →
              </Text>
            )}
          </TouchableOpacity>

          <Text style={styles.submitDisclaimer}>
            💡 เมื่อส่งใบสมัครเรียบร้อยแล้ว ข้อมูลจะถูกส่งตรงไปยังศูนย์พิจารณาอนุมัติของแอดมินทันที
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#09090B',
  },
  container: {
    flex: 1,
    backgroundColor: '#09090B',
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 60,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  backBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: '#18181B',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  backBtnText: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '600',
  },
  roleTag: {
    backgroundColor: 'rgba(251, 146, 60, 0.15)',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(251, 146, 60, 0.3)',
  },
  roleTagText: {
    color: '#FB923C',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  heroCard: {
    backgroundColor: '#18181B',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 16,
  },
  heroPreTitle: {
    color: '#FB923C',
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    marginBottom: 6,
  },
  heroSub: {
    color: '#A1A1AA',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiBadge: {
    flex: 1,
    backgroundColor: '#27272A',
    padding: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  kpiBadgeTitle: {
    color: '#FB923C',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  kpiBadgeSub: {
    color: '#A1A1AA',
    fontSize: 10,
    textAlign: 'center',
  },
  formCard: {
    backgroundColor: '#18181B',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 12,
  },
  sectionBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FB923C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBadgeText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  sectionSub: {
    color: '#71717A',
    fontSize: 12,
    marginTop: 2,
  },
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  req: {
    color: '#EF4444',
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
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  divider: {
    height: 1,
    backgroundColor: '#27272A',
    marginVertical: 18,
  },
  previewBox: {
    backgroundColor: '#09090B',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  previewImage: {
    width: '100%',
    height: 180,
    borderRadius: 8,
    marginBottom: 10,
  },
  previewActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  changePhotoBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  changePhotoBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  removePhotoBtn: {
    backgroundColor: '#3F1515',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  removePhotoBtnText: {
    color: '#F87171',
    fontSize: 12,
    fontWeight: '700',
  },
  uploadBox: {
    backgroundColor: '#09090B',
    borderWidth: 1.5,
    borderColor: '#3F3F46',
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadIcon: {
    fontSize: 32,
    marginBottom: 8,
  },
  uploadTitle: {
    color: '#FB923C',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
    textAlign: 'center',
  },
  uploadSub: {
    color: '#71717A',
    fontSize: 11,
    textAlign: 'center',
  },
  vehicleTypeRow: {
    flexDirection: 'row',
    gap: 10,
  },
  vehicleTypeCard: {
    flex: 1,
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 12,
  },
  vehicleTypeCardActive: {
    borderColor: '#FB923C',
    backgroundColor: 'rgba(251, 146, 60, 0.08)',
  },
  vehicleTypeName: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  vehicleTypeNameActive: {
    color: '#FB923C',
  },
  vehicleTypeDesc: {
    color: '#71717A',
    fontSize: 11,
    lineHeight: 14,
  },
  zoneList: {
    gap: 8,
  },
  zoneCard: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 12,
  },
  zoneCardActive: {
    borderColor: '#FB923C',
    backgroundColor: 'rgba(251, 146, 60, 0.08)',
  },
  zoneRadioRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  radioCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#52525B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleActive: {
    borderColor: '#FB923C',
  },
  radioDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FB923C',
  },
  zoneName: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
  },
  zoneNameActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  zoneDesc: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
  },
  bankSelectedBadge: {
    fontSize: 12,
    color: '#A1A1AA',
  },
  bankSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    paddingHorizontal: 12,
    marginBottom: 10,
    height: 42,
  },
  searchIconText: {
    fontSize: 14,
    marginRight: 8,
  },
  bankSearchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 8,
  },
  clearSearchBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: '#27272A',
    borderRadius: 6,
  },
  clearSearchBtnText: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  bankChip: {
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  bankChipActive: {
    borderColor: '#4ADE80',
    backgroundColor: 'rgba(74, 222, 128, 0.1)',
  },
  bankChipText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '600',
  },
  bankChipTextActive: {
    color: '#4ADE80',
    fontWeight: '800',
  },
  noBankFoundBox: {
    padding: 12,
    backgroundColor: '#09090B',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    width: '100%',
    alignItems: 'center',
  },
  noBankFoundText: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 6,
  },
  resetBankBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    backgroundColor: '#27272A',
    borderRadius: 6,
  },
  resetBankBtnText: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '700',
  },
  contractCard: {
    backgroundColor: '#09090B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(251, 146, 60, 0.3)',
    padding: 14,
    marginBottom: 16,
  },
  contractHeader: {
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    paddingBottom: 10,
    marginBottom: 12,
  },
  contractHeaderTitle: {
    color: '#FB923C',
    fontSize: 14,
    fontWeight: '800',
  },
  contractHeaderDate: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
  },
  clauseItem: {
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    paddingBottom: 10,
    marginBottom: 10,
  },
  clauseTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  clauseBody: {
    color: '#A1A1AA',
    fontSize: 12,
    lineHeight: 18,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#52525B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxActive: {
    backgroundColor: '#FB923C',
    borderColor: '#FB923C',
  },
  checkmark: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  checkboxLabel: {
    flex: 1,
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 16,
  },
  submitBtn: {
    backgroundColor: '#FB923C',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#FB923C',
    shadowOpacity: 0.3,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  submitDisclaimer: {
    color: '#71717A',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 16,
  },
});
