import React, { useState, useEffect } from 'react';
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
import { TabIcon } from '../../src/components/TabIcon';
import { BankLogo } from '../../src/components/BankLogo';
import { detectCurrentLocation } from '../../src/utils/userLocation';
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
  { id: 'motorcycle', name: 'รถจักรยานยนต์ (แนะนำ)', desc: 'คล่องตัว รับออเดอร์ได้รวดเร็ว' },
  { id: 'car', name: 'รถยนต์', desc: 'สำหรับออเดอร์ขนาดใหญ่หรือสภาพอากาศฝนตก' },
];

const DELIVERY_ZONES = [
  { id: 1, name: 'โซนหลัก (อำเภอเมืองมหาสารคาม)', desc: 'พื้นที่รอบมหาวิทยาลัยและตัวเมือง' },
  { id: 2, name: 'โซนท่าคันโท', desc: 'พื้นที่เขตอำเภอท่าคันโทและชุมชนใกล้เคียง' },
  { id: 3, name: 'โซนศรีธาตุ', desc: 'พื้นที่เขตอำเภอศรีธาตุและตลาดชุมชน' },
];

/**
 * Match closest delivery zone based on GPS coordinates
 */
export function matchZoneFromGps(lat: number, lng: number): { id: number; name: string } {
  // Maha Sarakham: 16.1894, 103.2982
  // Tha Khan Tho: 16.9405, 103.2458
  // Si That: 17.0653, 103.1189
  const dist1 = Math.pow(lat - 16.1894, 2) + Math.pow(lng - 103.2982, 2);
  const dist2 = Math.pow(lat - 16.9405, 2) + Math.pow(lng - 103.2458, 2);
  const dist3 = Math.pow(lat - 17.0653, 2) + Math.pow(lng - 103.1189, 2);

  if (dist2 < dist1 && dist2 < dist3) {
    return { id: 2, name: 'โซนท่าคันโท' };
  } else if (dist3 < dist1 && dist3 < dist2) {
    return { id: 3, name: 'โซนศรีธาตุ' };
  } else {
    return { id: 1, name: 'โซนหลัก (อำเภอเมืองมหาสารคาม)' };
  }
}

export default function RiderRegisterScreen() {
  const router = useRouter();
  const { refreshProfile } = useAuth();

  // Section 1: Account & Personal Info
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Section 2: Identification & Driver License (บังคับต้องมีใบขับขี่)
  const [nationalId, setNationalId] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [driverLicensePhoto, setDriverLicensePhoto] = useState<string | null>(null);
  const [idCardPhoto, setIdCardPhoto] = useState<string | null>(null);

  // Section 3: GPS Location & Delivery Zone (จับพิกัด GPS ก่อนแล้วจึงให้เลือกโซน)
  const [gpsLat, setGpsLat] = useState<string>('16.1914');
  const [gpsLng, setGpsLng] = useState<string>('103.2893');
  const [gpsAddress, setGpsAddress] = useState<string>('เมืองมหาสารคาม, มหาสารคาม');
  const [fetchingGps, setFetchingGps] = useState<boolean>(false);
  const [detectedZoneName, setDetectedZoneName] = useState<string>('โซนหลัก (อำเภอเมืองมหาสารคาม)');
  const [gpsDetected, setGpsDetected] = useState<boolean>(false);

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
  const [agreedTerms, setAgreedTerms] = useState(false);

  // UI State
  const [submitting, setSubmitting] = useState(false);

  // Automatic GPS Detection on Mount (จับตำแหน่งที่อยู่ตาม GPS ก่อน)
  useEffect(() => {
    handleAutoDetectGps();
  }, []);

  const handleAutoDetectGps = async () => {
    try {
      setFetchingGps(true);
      const loc = await detectCurrentLocation();
      if (loc && loc.coords) {
        setGpsLat(loc.coords.lat.toFixed(6));
        setGpsLng(loc.coords.lng.toFixed(6));
        setGpsAddress(loc.locationName || 'เมืองมหาสารคาม, มหาสารคาม');
        const matched = matchZoneFromGps(loc.coords.lat, loc.coords.lng);
        setZoneId(matched.id);
        setDetectedZoneName(matched.name);
        setGpsDetected(true);
      }
    } catch (err) {
      console.warn('GPS auto-detect fallback:', err);
    } finally {
      setFetchingGps(false);
    }
  };

  const handleRefreshGpsManual = async () => {
    try {
      setFetchingGps(true);
      const loc = await detectCurrentLocation();
      if (loc && loc.coords) {
        setGpsLat(loc.coords.lat.toFixed(6));
        setGpsLng(loc.coords.lng.toFixed(6));
        setGpsAddress(loc.locationName || 'เมืองมหาสารคาม, มหาสารคาม');
        const matched = matchZoneFromGps(loc.coords.lat, loc.coords.lng);
        setZoneId(matched.id);
        setDetectedZoneName(matched.name);
        setGpsDetected(true);
        showAlert(
          'ตรวจจับพิกัด GPS สำเร็จ',
          `พิกัด: ${loc.coords.lat.toFixed(4)}, ${loc.coords.lng.toFixed(4)}\nตำแหน่ง: ${loc.locationName}\nระบบเลือกแนะนำ "${matched.name}" ให้โดยอัตโนมัติ (สามารถแตะเปลี่ยนโซนได้ตามต้องการ)`
        );
      }
    } catch {
      showAlert('ข้อผิดพลาด', 'ไม่สามารถดึงพิกัดได้ กรุณาเปิดระบบระบุตำแหน่ง GPS บนอุปกรณ์');
    } finally {
      setFetchingGps(false);
    }
  };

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

  // Upload Driver's License (บังคับต้องมี)
  const handlePickDriverLicenseImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปถ่ายใบขับขี่');
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setDriverLicensePhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  // Upload ID Card
  const handlePickIdCardImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปถ่ายบัตรประชาชน');
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setIdCardPhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  // Upload Vehicle Photo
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
    // 1. Personal & Phone Validation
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

    // 2. National ID (13 digits) Validation
    const cleanNationalId = nationalId.trim().replace(/[^0-9]/g, '');
    if (!cleanNationalId || cleanNationalId.length !== 13) {
      showAlert('เลขบัตรประชาชนไม่ถูกต้อง', 'กรุณาระบุเลขประจำตัวประชาชน 13 หลักให้ครบถ้วน');
      return;
    }

    // 3. Driver's License Validation (บังคับให้อัพใบขับขี่ด้วยทุกครั้งต้องมีใบขับขี่เท่านั้น)
    if (!licenseNo.trim()) {
      showAlert(
        'ยังไม่ได้ระบุเลขที่ใบขับขี่',
        'กรุณาระบุเลขที่ใบอนุญาตขับขี่รถจักรยานยนต์หรือรถยนต์ (ผู้สมัครไรเดอร์ทุกคนต้องมีใบขับขี่ที่ถูกต้องและยังไม่หมดอายุ)'
      );
      return;
    }

    if (!driverLicensePhoto) {
      showAlert(
        'บังคับแนบรูปถ่ายใบขับขี่',
        'ผู้สมัครเป็นไรเดอร์ส่งอาหารทุกคนต้องมีและอัปโหลดรูปถ่ายใบอนุญาตขับขี่ที่ยังไม่หมดอายุเท่านั้น เพื่อความปลอดภัยของผู้บริโภคและเป็นไปตามข้อกำหนดกฎหมาย'
      );
      return;
    }

    // 4. Vehicle & Plate Validation
    if (!vehiclePlate.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุหมายเลขทะเบียนรถและจังหวัด (เช่น 1กข-9999 มหาสารคาม)');
      return;
    }

    // 5. Bank Account Validation
    if (!bankAccount.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินโอนค่ารอบ');
      return;
    }

    // 6. Terms Agreement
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
        licenseNo: licenseNo.trim(),
        vehicleType,
        vehiclePlate: vehiclePlate.trim(),
        vehicleModel: vehicleModel.trim() || undefined,
        zoneId,
        zoneName: selectedZoneObj.name.replace('📍 ', ''),
        gpsLat: parseFloat(gpsLat) || undefined,
        gpsLng: parseFloat(gpsLng) || undefined,
        detectedAddress: gpsAddress,
        bankName: selectedBank,
        bankAccount: bankAccount.trim(),
        bankAccountName: bankAccountName.trim() || fullName.trim(),
        agreedTerms: true,
        driverLicensePhotoUri: driverLicensePhoto, // บังคับ
        idCardPhotoUri: idCardPhoto || undefined,
        vehiclePhotoUri: vehiclePhoto || undefined,
      });

      if (refreshProfile) {
        await refreshProfile();
      }

      const successTitle = 'ส่งใบสมัครไรเดอร์เรียบร้อย';
      const successMsg = `ระบบส่งข้อมูลและแจ้งเตือนไปยังทีมผู้ดูแลระบบ (Admin) เพื่อตรวจสอบและอนุมัติแล้ว\n\nผู้สมัคร: ${result.userProfile.full_name}\nใบขับขี่: ${licenseNo.trim()} (แนบรูปเรียบร้อย)\nโซนวิ่งงาน: ${selectedZoneObj.name}\nพิกัด GPS: ${gpsLat}, ${gpsLng}\n\nเมื่อแอดมินอนุมัติแล้ว คุณสามารถเข้าสู่ระบบและเริ่มเปิดรับงานได้ทันทีครับ`;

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

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
        {/* Top Header & Back Button */}
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.replace('/(auth)/login')}
            activeOpacity={0.7}
          >
            <Text style={styles.backBtnText}>← เข้าสู่ระบบ</Text>
          </TouchableOpacity>
          <View style={styles.roleTag}>
            <Text style={styles.roleTagText}><Text style={{ color: '#FACC15' }}>DUMRI</Text> RIDER PARTNER</Text>
          </View>
        </View>

        {/* Hero Title Card */}
        <View style={styles.heroCard}>
          <Text style={styles.heroPreTitle}>ใบสมัครพาร์ทเนอร์คนขับ</Text>
          <Text style={styles.heroTitle}>ร่วมเป็นไรเดอร์ส่งอาหาร <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text></Text>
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
              ชื่อ-นามสกุลจริง <Text style={{ color: '#EF4444' }}>(ตรงตามบัตรประชาชน) *</Text>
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
              เบอร์โทรศัพท์มือถือ <Text style={{ color: '#EF4444' }}>(9-10 หลัก) *</Text>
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
            <Text style={styles.label}>
              อีเมลติดต่อ <Text style={{ color: '#D4D4D8' }}>(ไม่บังคับ)</Text>
            </Text>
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
                รหัสผ่าน <Text style={{ color: '#EF4444' }}>(อย่างน้อย 6 หลัก) *</Text>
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
          {/* SECTION 2: IDENTIFICATION & DRIVER LICENSE (บังคับต้องมีใบขับขี่)          */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>2</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>
                ข้อมูลประจำตัวและใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับต้องมีใบขับขี่)</Text>
              </Text>
              <Text style={styles.sectionSub}>ผู้สมัครทุกคนต้องมีใบขับขี่ที่ถูกต้องและยังไม่หมดอายุเท่านั้น</Text>
            </View>
          </View>

          {/* Mandatory Driver License Warning Banner */}
          <View style={styles.mandatoryLicenseBanner}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <TabIcon name="shield" color="#FFFFFF" size={16} style={{ marginTop: 2 }} />
              <Text style={[styles.mandatoryLicenseBannerText, { flex: 1 }]}>
                <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ข้อกำหนดความปลอดภัย:</Text> ผู้สมัครเป็นไรเดอร์ <Text style={{ color: '#FACC15', fontWeight: '800' }}>Dumri Delivery</Text> ทุกคนต้องมีใบอนุญาตขับขี่ รถจักรยานยนต์หรือรถยนต์ที่ถูกต้องตามกฎหมายและยังไม่หมดอายุ โดยต้องระบุเลขที่ใบขับขี่และแนบรูปถ่ายใบขับขี่ตัวจริงเพื่อประกอบการพิจารณาอนุมัติ
              </Text>
            </View>
          </View>

          {/* 1. National ID */}
          <View style={styles.inputGroup}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Text style={styles.label}>
                เลขประจำตัวประชาชน <Text style={{ color: '#EF4444' }}>(13 หลัก) *</Text>
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '700',
                  color: nationalId.trim().replace(/[^0-9]/g, '').length === 13 ? '#FFFFFF' : '#A1A1AA',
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

          {/* 2. License No (บังคับกรอก) */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              เลขที่ใบอนุญาตขับขี่รถจักรยานยนต์ / รถยนต์ <Text style={{ color: '#EF4444' }}>(บังคับต้องมี) *</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น 64000123 หรือ กท.12345 (ต้องยังไม่หมดอายุ)"
              placeholderTextColor="#71717A"
              value={licenseNo}
              onChangeText={setLicenseNo}
            />
          </View>

          {/* 3. Driver's License Photo (บังคับอัปโหลด) */}
          <View style={styles.inputGroup}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <TabIcon name="camera" color="#FFFFFF" size={14} />
              <Text style={styles.label}>
                รูปถ่ายใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับอัปโหลด) *</Text>
              </Text>
            </View>
            {driverLicensePhoto ? (
              <View style={[styles.previewBox, { borderColor: '#3F3F46' }]}>
                <View style={styles.photoVerifySuccessBadge}>
                  <Text style={styles.photoVerifySuccessText}>แนบรูปถ่ายใบขับขี่เรียบร้อย (มีใบขับขี่พร้อมตรวจสอบ)</Text>
                </View>
                <Image source={{ uri: driverLicensePhoto }} style={styles.previewImage} resizeMode="cover" />
                <View style={styles.previewActionRow}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickDriverLicenseImage}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.changePhotoBtnText}>เปลี่ยนรูปใบขับขี่</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setDriverLicensePhoto(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadBox}
                onPress={handlePickDriverLicenseImage}
                activeOpacity={0.8}
              >
                <TabIcon name="license" color="#FFFFFF" size={32} style={{ marginBottom: 8 }} />
                <Text style={styles.uploadTitle}>
                  แตะเพื่อเลือกรูปถ่ายใบอนุญาตขับขี่ <Text style={{ color: '#EF4444' }}>(บังคับต้องมีทุกครั้ง) *</Text>
                </Text>
                <Text style={styles.uploadSub}>
                  รองรับไฟล์ภาพ JPG, PNG (ถ่ายหน้าบัตรให้เห็นชื่อ-สกุล เลขที่ และวันหมดอายุชัดเจน)
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* 4. ID Card Photo (อุปกรณ์เสริมเพิ่มเติม) */}
          <View style={[styles.inputGroup, { marginTop: 4 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <TabIcon name="camera" color="#FFFFFF" size={14} />
              <Text style={styles.label}>
                รูปถ่ายบัตรประจำตัวประชาชน <Text style={{ color: '#D4D4D8' }}>(ไม่บังคับ แต่แนะนำสำหรับยืนยันตัวตน)</Text>
              </Text>
            </View>
            {idCardPhoto ? (
              <View style={styles.previewBox}>
                <Image source={{ uri: idCardPhoto }} style={styles.previewImage} resizeMode="cover" />
                <View style={styles.previewActionRow}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickIdCardImage}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.changePhotoBtnText}>เปลี่ยนรูปบัตรประชาชน</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setIdCardPhoto(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadBox}
                onPress={handlePickIdCardImage}
                activeOpacity={0.8}
              >
                <TabIcon name="card" color="#FFFFFF" size={32} style={{ marginBottom: 8 }} />
                <Text style={styles.uploadTitle}>แตะเพื่อเลือกรูปถ่ายบัตรประชาชน (อุปกรณ์เสริม)</Text>
                <Text style={styles.uploadSub}>สำหรับเพิ่มความรวดเร็วในการพิจารณาอนุมัติ</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.divider} />

          {/* ========================================================================= */}
          {/* SECTION 3: GPS LOCATION & DELIVERY ZONE                                   */}
          {/* ========================================================================= */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>3</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>พิกัด GPS และโซนพื้นที่วิ่งงาน</Text>
              <Text style={styles.sectionSub}>ตรวจจับตำแหน่งที่อยู่ตาม GPS ก่อน และเลือกโซนที่ต้องการวิ่งงาน</Text>
            </View>
          </View>

          {/* GPS Detection Card matching user request: จับที่ตำแหน่งที่อยู่ตาม GPS ก่อน */}
          <View style={styles.gpsContainerCard}>
            <View style={styles.gpsCardHeader}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' }} />
                  <Text style={styles.gpsCardTitle}>ตำแหน่งที่อยู่ตรวจจับตาม GPS</Text>
                </View>
                <Text style={styles.gpsCardSub}>
                  ระบบจับพิกัดปัจจุบันอัตโนมัติ เพื่อแนะนำโซนส่งอาหารที่ใกล้ที่สุด
                </Text>
              </View>
              <TouchableOpacity
                style={styles.gpsRefreshBtn}
                onPress={handleRefreshGpsManual}
                disabled={fetchingGps}
                activeOpacity={0.8}
              >
                {fetchingGps ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <TabIcon name="refresh" color="#FFFFFF" size={13} />
                    <Text style={styles.gpsRefreshBtnText}>รีเฟรช GPS</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>

            {/* GPS Detail Rows */}
            <View style={styles.gpsInfoBox}>
              <View style={styles.gpsInfoRow}>
                <Text style={styles.gpsInfoLabel}>พิกัด GPS:</Text>
                <Text style={styles.gpsInfoValueBold}>
                  {gpsLat}, {gpsLng}
                </Text>
              </View>
              <View style={styles.gpsInfoRow}>
                <Text style={styles.gpsInfoLabel}>ที่อยู่โดยประมาณ:</Text>
                <Text style={[styles.gpsInfoValueBold, { color: '#FFFFFF' }]}>
                  {gpsAddress}
                </Text>
              </View>
              <View style={styles.gpsRecommendationRow}>
                <Text style={styles.gpsRecLabel}>แนะนำตาม GPS:</Text>
                <View style={styles.gpsRecBadge}>
                  <Text style={styles.gpsRecBadgeText}>{detectedZoneName}</Text>
                </View>
              </View>
            </View>
          </View>

          {/* Delivery Zone Radio Options (มีตัวเลือกโซนให้เลือก/ปรับเปลี่ยน) */}
          <View style={[styles.inputGroup, { marginTop: 14 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Text style={styles.label}>
                โซนพื้นที่ประจำที่ต้องการวิ่งงาน <Text style={styles.req}>*</Text>
              </Text>
              <Text style={styles.zoneSelectedBadge}>
                เลือก: <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>
                  {DELIVERY_ZONES.find((z) => z.id === zoneId)?.name}
                </Text>
              </Text>
            </View>

            <View style={styles.zoneList}>
              {DELIVERY_ZONES.map((z) => {
                const active = zoneId === z.id;
                const isRecommended = z.name.includes(detectedZoneName) || detectedZoneName.includes(z.name);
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
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <TabIcon name="mapPin" color="#FFFFFF" size={14} />
                          <Text style={[styles.zoneName, active && styles.zoneNameActive]}>{z.name}</Text>
                          {isRecommended && (
                            <View style={styles.recommendedPill}>
                              <Text style={styles.recommendedPillText}>แนะนำตาม GPS</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.zoneDesc}>{z.desc}</Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Vehicle Type Selection */}
          <View style={[styles.inputGroup, { marginTop: 12 }]}>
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
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <TabIcon name={v.id === 'motorcycle' ? 'scooter' : 'car'} color="#FFFFFF" size={16} />
                      <Text style={[styles.vehicleTypeName, active && styles.vehicleTypeNameActive]}>
                        {v.name}
                      </Text>
                    </View>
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

          {/* Vehicle Photo */}
          <View style={[styles.inputGroup, { marginTop: 14 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <TabIcon name="camera" color="#FFFFFF" size={14} />
              <Text style={styles.label}>
                รูปถ่ายยานพาหนะพร้อมป้ายทะเบียน <Text style={{ color: '#D4D4D8' }}>(ช่วยระบุตัวตนและตรวจสอบสภาพรถ)</Text>
              </Text>
            </View>
            {vehiclePhoto ? (
              <View style={styles.previewBox}>
                <Image source={{ uri: vehiclePhoto }} style={styles.previewImage} resizeMode="cover" />
                <View style={styles.previewActionRow}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickVehicleImage}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.changePhotoBtnText}>เปลี่ยนรูปยานพาหนะ</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setVehiclePhoto(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.removePhotoBtnText}>ลบรูป</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadBox}
                onPress={handlePickVehicleImage}
                activeOpacity={0.8}
              >
                <TabIcon name={vehicleType === 'car' ? 'car' : 'scooter'} color="#FFFFFF" size={32} style={{ marginBottom: 8 }} />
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
                เลือก: <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>{selectedBank}</Text>
              </Text>
            </View>

            {/* Instant Bank Search Input */}
            <View style={styles.bankSearchContainer}>
              <TabIcon name="search" color="#FFFFFF" size={14} style={{ marginRight: 8 }} />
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
                  <Text style={styles.clearSearchBtnText}>ล้าง</Text>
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
                    <BankLogo bankId={b.id} size={18} />
                    <Text style={[styles.bankChipText, active && styles.bankChipTextActive]}>
                      {b.name}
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
              เลขที่บัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ตัวเลขเท่านั้น) *</Text>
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
            <Text style={styles.label}>
              ชื่อบัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ต้องตรงกับชื่อผู้สมัครเปิดใช้งาน) *</Text>
            </Text>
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
            <View style={styles.sectionBadge}>
              <Text style={styles.sectionBadgeText}>5</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>
                สัญญาและข้อตกลงไรเดอร์พาร์ทเนอร์ <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text>
              </Text>
              <Text style={styles.sectionSub}>สิทธิประโยชน์การการันตีรายได้และมาตรฐานการขับขี่</Text>
            </View>
          </View>

          {/* Agreement Contract Card */}
          <View style={styles.contractCard}>
            <View style={styles.contractHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="book" color="#FFFFFF" size={16} />
                <Text style={styles.contractHeaderTitle}>เงื่อนไขสัญญาการร่วมงานไรเดอร์ส่งอาหาร</Text>
              </View>
              <Text style={styles.contractHeaderDate}>
                มีผลบังคับใช้เมื่อแอดมินอนุมัติบัญชี
              </Text>
            </View>

            {/* Core Rider Clauses */}
            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>1. 100% ค่าจัดส่งเป็นของไรเดอร์ (Rider Compensation)</Text>
              <Text style={styles.clauseBody}>
                แพลตฟอร์ม <Text style={{ color: '#FACC15', fontWeight: '800' }}>Dumri Delivery</Text> ไม่หักค่าบริการหรือเปอร์เซ็นต์ GP จากค่าจัดส่ง ค่าส่งตามระยะทางทั้งหมดที่เรียกเก็บจากลูกค้า (15 บาท, 20 บาท, 25 บาท, 30 บาท + ค่าระยะทาง) เป็นรายได้ของไรเดอร์ผู้จัดส่งเต็ม 100%
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>2. สิทธิประโยชน์โบนัสพิเศษ (Rider Bonus Incentive)</Text>
              <Text style={styles.clauseBody}>
                ไรเดอร์จะได้รับโบนัสสะสมพิเศษเพิ่ม 1 บาท ต่อทุกๆ 2 ออเดอร์ที่จัดส่งสำเร็จตามเกณฑ์ส่งเสริมการขับขี่ โดยระบบจะสะสมเข้ากระเป๋าเงิน Rider Wallet อัตโนมัติ
              </Text>
            </View>

            <View style={styles.clauseItem}>
              <Text style={styles.clauseTitle}>3. การเบิกถอนเงินรายวันตามยอดจริง (On-Demand Payout)</Text>
              <Text style={styles.clauseBody}>
                ยอดเงินสะสมในกระเป๋าเงินสามารถส่งคำขอถอนเงิน (On-Demand Withdrawal) ได้ตลอดเวลา โดยผู้ดูแลระบบ (Admin) จะตรวจสอบและโอนเงินเข้าบัญชีธนาคาร {selectedBank} ที่ระบุไว้โดยตรง
              </Text>
            </View>

            <View style={[styles.clauseItem, { borderBottomWidth: 0, paddingBottom: 0 }]}>
              <Text style={styles.clauseTitle}>
                4. ข้อกำหนดความปลอดภัยและมาตรฐานบริการ <Text style={{ color: '#EF4444' }}>(ต้องมีใบขับขี่)</Text>
              </Text>
              <Text style={styles.clauseBody}>
                ไรเดอร์ต้องมีใบอนุญาตขับขี่ที่ถูกต้องและไม่หมดอายุ สวมหมวกนิรภัยขณะปฏิบัติงาน ส่งมอบอาหารให้อยู่ในสภาพสมบูรณ์ ไม่เปิดแกะอาหารของลูกค้า และปฏิบัติต่อลูกค้าและร้านค้าด้วยความสุภาพ
              </Text>
            </View>

            {/* Checkbox Agreement */}
            <TouchableOpacity
              style={styles.checkboxRow}
              onPress={() => setAgreedTerms(!agreedTerms)}
              activeOpacity={0.8}
            >
              <View style={[styles.checkbox, agreedTerms && styles.checkboxActive]}>
                {agreedTerms && <TabIcon name="check" color="#000000" size={14} />}
              </View>
              <Text style={styles.checkboxLabel}>
                ฉันได้อ่าน ทำความเข้าใจ และยินยอมปฏิบัติตาม{' '}
                <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>
                  สัญญาและข้อตกลงการเป็นไรเดอร์พาร์ทเนอร์ <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text>
                </Text>{' '}
                ทุกประการ <Text style={styles.req}>*</Text>
              </Text>
            </TouchableOpacity>
          </View>

          {/* Submit Button */}
          <TouchableOpacity
            style={[styles.submitBtn, (!agreedTerms || submitting) && styles.submitBtnDisabled]}
            onPress={handleRegister}
            disabled={!agreedTerms || submitting}
            activeOpacity={0.85}
          >
            {submitting ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <ActivityIndicator size="small" color={agreedTerms ? '#000000' : '#FFFFFF'} />
                <Text style={[styles.submitBtnText, !agreedTerms && styles.submitBtnTextDisabled]}>
                  {' '}กำลังส่งใบสมัครและแจ้งเตือนแอดมิน...
                </Text>
              </View>
            ) : (
              <Text style={[styles.submitBtnText, !agreedTerms && styles.submitBtnTextDisabled]}>
                ส่งใบสมัครเป็นไรเดอร์พาร์ทเนอร์ Dumri Delivery →
              </Text>
            )}
          </TouchableOpacity>

          <Text style={styles.submitDisclaimer}>
            ข้อมูลใบขับขี่และพิกัด GPS จะถูกส่งตรงไปยังศูนย์พิจารณาอนุมัติของแอดมินเพื่อตรวจสอบความถูกต้อง
          </Text>

          {/* Bottom Link back to login */}
          <View style={styles.bottomLinkRow}>
            <Text style={styles.bottomLinkSub}>มีบัญชีไรเดอร์อยู่แล้ว?</Text>
            <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
              <Text style={styles.bottomLinkAction}>เข้าสู่ระบบที่นี่ →</Text>
            </TouchableOpacity>
          </View>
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
    backgroundColor: '#27272A',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  roleTagText: {
    color: '#FFFFFF',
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
    color: '#FFFFFF',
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
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  kpiBadgeTitle: {
    color: '#FFFFFF',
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
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBadgeText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  sectionSub: {
    color: '#E4E4E7',
    fontSize: 13,
    marginTop: 2,
  },
  mandatoryLicenseBanner: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  mandatoryLicenseBannerText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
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
  req: {
    color: '#EF4444',
    fontWeight: '700',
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
  photoVerifySuccessBadge: {
    backgroundColor: '#27272A',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#3F3F46',
    marginBottom: 8,
  },
  photoVerifySuccessText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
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
    color: '#FFFFFF',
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
  // GPS Container Card
  gpsContainerCard: {
    backgroundColor: '#121215',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 12,
  },
  gpsCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  gpsLiveIndicator: {
    fontSize: 10,
  },
  gpsCardTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  gpsCardSub: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
  },
  gpsRefreshBtn: {
    backgroundColor: '#27272A',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  gpsRefreshBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  gpsInfoBox: {
    backgroundColor: '#09090B',
    borderRadius: 8,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: '#1E1E24',
  },
  gpsInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpsInfoLabel: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  gpsInfoValueBold: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  gpsRecommendationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#1E1E24',
    marginTop: 2,
  },
  gpsRecLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  gpsRecBadge: {
    backgroundColor: '#27272A',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  gpsRecBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  zoneSelectedBadge: {
    fontSize: 12,
    color: '#E4E4E7',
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
    borderColor: '#FFFFFF',
    backgroundColor: '#1E1E24',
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
    borderColor: '#FFFFFF',
  },
  radioDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  zoneName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  zoneNameActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  recommendedPill: {
    backgroundColor: '#27272A',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  recommendedPillText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  zoneDesc: {
    color: '#E4E4E7',
    fontSize: 11,
    marginTop: 2,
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
    borderColor: '#FFFFFF',
    backgroundColor: '#1E1E24',
  },
  vehicleTypeName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  vehicleTypeNameActive: {
    color: '#FFFFFF',
  },
  vehicleTypeDesc: {
    color: '#E4E4E7',
    fontSize: 11,
    lineHeight: 14,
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#27272A',
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  bankChipActive: {
    borderColor: '#FFFFFF',
    backgroundColor: '#27272A',
  },
  bankChipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  bankChipTextActive: {
    color: '#FFFFFF',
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
    color: '#E4E4E7',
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
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  contractCard: {
    backgroundColor: '#09090B',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 16,
    marginBottom: 16,
  },
  contractHeader: {
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    paddingBottom: 12,
    marginBottom: 14,
  },
  contractHeaderTitle: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '800',
  },
  contractHeaderDate: {
    color: '#E4E4E7',
    fontSize: 12,
    marginTop: 4,
  },
  clauseItem: {
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    paddingBottom: 12,
    marginBottom: 12,
  },
  clauseTitle: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
    marginBottom: 6,
  },
  clauseBody: {
    color: '#FFFFFF',
    fontSize: 13.5,
    lineHeight: 21,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    padding: 12,
    gap: 12,
    marginTop: 16,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#71717A',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    backgroundColor: '#18181B',
  },
  checkboxActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  checkmark: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  checkboxLabel: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13.5,
    lineHeight: 20,
  },
  submitBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  submitBtnDisabled: {
    backgroundColor: '#27272A',
    borderColor: '#3F3F46',
  },
  submitBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  submitBtnTextDisabled: {
    color: '#71717A',
  },
  submitDisclaimer: {
    color: '#71717A',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 16,
    marginBottom: 14,
  },
  bottomLinkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  bottomLinkSub: {
    color: '#A1A1AA',
    fontSize: 13,
  },
  bottomLinkAction: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
