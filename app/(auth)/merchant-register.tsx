import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  SafeAreaView,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useUserLocation } from '../../src/utils/userLocation';
import { showAlert } from '../../src/utils/alert';
import { TabIcon } from '../../src/components/TabIcon';
import { BankLogo } from '../../src/components/BankLogo';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';

const FOOD_CATEGORIES = [
  'ข้าวมันไก่ / อาหารจานเดียว',
  'อาหารตามสั่ง',
  'ก๋วยเตี๋ยว / บะหมี่',
  'ส้มตำ / ยำ / อาหารอีสาน',
  'เครื่องดื่ม / ชา-กาแฟ',
  'เบเกอรี่ / ของหวาน',
  'อาหารว่าง / ทานเล่น',
  'อื่นๆ',
];

const PREP_TIMES = [10, 15, 20, 25, 30];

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

export default function MerchantRegisterScreen() {
  const router = useRouter();
  const { refreshProfile } = useAuth();
  const { coords, locationName, refreshLocation } = useUserLocation();

  // Section 1: Account & Owner Info
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Section 2: Store Profile Info
  const [shopName, setShopName] = useState('');
  const [category, setCategory] = useState(FOOD_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [prepTimeMin, setPrepTimeMin] = useState(15);

  // Section 3: Location & Coordinates & Storefront Photo
  const [addressText, setAddressText] = useState('เมืองมหาสารคาม, มหาสารคาม');
  const [lat, setLat] = useState('16.1914');
  const [lng, setLng] = useState('103.2893');
  const [fetchingGps, setFetchingGps] = useState(false);
  const [storefrontPhoto, setStorefrontPhoto] = useState<string>(
    'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=600'
  );

  // Section 4: Bank Account for Payouts
  const [selectedBank, setSelectedBank] = useState(BANK_OPTIONS[0].name);
  const [bankSearch, setBankSearch] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');

  const filteredBanks = BANK_OPTIONS.filter((b) => {
    if (!bankSearch.trim()) return true;
    const query = bankSearch.toLowerCase().trim();
    return (
      b.name.toLowerCase().includes(query) ||
      b.id.toLowerCase().includes(query) ||
      b.shortName.toLowerCase().includes(query)
    );
  });

  // Section 5: Tiered GP Contract Agreement
  const [agreedGpTier, setAgreedGpTier] = useState(false);

  const [loading, setLoading] = useState(false);

  // Auto-fill GPS location from userLocation hook
  const handleUseCurrentLocation = async () => {
    try {
      setFetchingGps(true);
      await refreshLocation();
      if (coords?.lat && coords?.lng) {
        setLat(coords.lat.toFixed(6));
        setLng(coords.lng.toFixed(6));
        if (locationName) {
          setAddressText(locationName);
        }
        showAlert('พิกัดอัปเดตเรียบร้อย', `ดึงพิกัด GPS: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)} สำเร็จ`);
      }
    } catch {
      showAlert('ข้อผิดพลาด', 'ไม่สามารถดึงพิกัดได้ กรุณาเปิดระบบระบุตำแหน่ง GPS');
    } finally {
      setFetchingGps(false);
    }
  };

  const handlePickStorefrontImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปถ่ายหน้าร้าน');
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
        setStorefrontPhoto(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handleRegister = async () => {
    // 1. Validation
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุลจริงของเจ้าของร้าน');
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

    if (!shopName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อร้านอาหารที่ต้องการเปิด');
      return;
    }

    if (!addressText.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุที่ตั้งร้านค้าอย่างละเอียด');
      return;
    }

    if (!bankAccount.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินโอนค่าอาหาร');
      return;
    }

    if (!agreedGpTier) {
      showAlert(
        'กรุณายอมรับสัญญา',
        'กรุณากดยอมรับเงื่อนไขสัญญาค่าบริการ GP แบบขั้นบันได (5% / 7% / 10%) ก่อนส่งใบสมัคร'
      );
      return;
    }

    setLoading(true);
    try {
      await MerchantRegistrationService.registerMerchant({
        fullName: fullName.trim(),
        phone: cleanPhone,
        email: email.trim() || undefined,
        password: password.trim() || undefined,
        shopName: shopName.trim(),
        category,
        description: description.trim() || undefined,
        prepTimeMin,
        addressText: addressText.trim(),
        lat: parseFloat(lat) || 16.1914,
        lng: parseFloat(lng) || 103.2893,
        bankName: selectedBank,
        bankAccount: bankAccount.trim(),
        bankAccountName: bankAccountName.trim() || fullName.trim(),
        agreedGpTier,
        storefrontPhotoUri: storefrontPhoto.trim() || undefined,
      });

      await refreshProfile();

      showAlert(
        'ส่งใบสมัครเปิดร้านค้าสำเร็จ!',
        `ระบบได้รับข้อมูลการสมัครของร้าน "${shopName.trim()}" เรียบร้อยแล้ว ขณะนี้ส่งเรื่องไปยังเจ้าหน้าที่ Admin เพื่อตรวจสอบและอนุมัติเปิดร้านตามมาตรฐานความปลอดภัยครับ`,
        [
          {
            text: 'รับทราบและตรวจเช็กสถานะ →',
            onPress: () => {
              router.replace('/pending-approval');
            },
          },
        ]
      );
    } catch (err: any) {
      showAlert('ไม่สามารถส่งใบสมัครได้', err.message || 'เกิดข้อผิดพลาดในการลงทะเบียน');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Header Navbar */}
      <View style={styles.navbar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(auth)/login');
            }
          }}
          activeOpacity={0.8}
        >
          <Text style={styles.backBtnText}>← ย้อนกลับ</Text>
        </TouchableOpacity>

        <View style={styles.brandContainer}>
          <View style={styles.brandLogo}>
            <Text style={styles.brandLogoText}>D</Text>
          </View>
          <Text style={styles.brandTitle}>DUM—RI PARTNER</Text>
        </View>

        <TouchableOpacity
          onPress={() => router.replace('/(auth)/login')}
          activeOpacity={0.8}
        >
          <Text style={styles.loginLinkText}>เข้าสู่ระบบ</Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Hero Banner */}
          <View style={styles.heroBanner}>
            <View style={styles.heroTag}>
              <Text style={styles.heroTagText}>สมัครเปิดร้านค้าใหม่</Text>
            </View>
            <Text style={styles.heroTitle}>ร่วมเป็นร้านอาหารพาร์ทเนอร์</Text>
            <Text style={styles.heroSub}>
              เปิดร้านรับออเดอร์กับ <Text style={{ color: '#FACC15', fontWeight: '800' }}>Dumri Delivery</Text> พร้อมระบบคิด GP แบบขั้นบันไดที่เป็นธรรม ยอดสุทธิโอนตามยอดถอนจริง
            </Text>
          </View>

          {/* Form Container */}
          <View style={styles.formCard}>
            {/* ========================================================================= */}
            {/* SECTION 1: ACCOUNT & OWNER INFO                                           */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>1</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>ข้อมูลผู้สมัคร & บัญชีเข้าสู่ระบบ</Text>
                <Text style={styles.sectionSub}>ระบุชื่อเจ้าของร้านและเบอร์โทรสำหรับล็อกอิน</Text>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อ-นามสกุล เจ้าของร้าน / ผู้มีอำนาจ <Text style={styles.req}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น นายสมชาย ค้าขายดี"
                placeholderTextColor="#71717A"
                value={fullName}
                onChangeText={setFullName}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เบอร์โทรศัพท์มือถือ <Text style={{ color: '#EF4444' }}>(ใช้สำหรับล็อกอิน & รับ OTP) *</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 0812345678"
                placeholderTextColor="#71717A"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                อีเมลร้านค้า <Text style={styles.hintText}>(สำหรับรับรายงานสรุปยอดขาย)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น shop@example.com"
                placeholderTextColor="#71717A"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
            </View>

            <View style={styles.rowInputs}>
              <View style={[styles.inputGroup, { flex: 1 }]}>
                <Text style={styles.label}>
                  รหัสผ่านเข้าสู่ระบบ <Text style={{ color: '#EF4444' }}>(อย่างน้อย 6 ตัวอักษร) *</Text>
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder="อย่างน้อย 6 ตัวอักษร"
                  placeholderTextColor="#71717A"
                  secureTextEntry
                  value={password}
                  onChangeText={setPassword}
                />
              </View>
              <View style={[styles.inputGroup, { flex: 1 }]}>
                <Text style={styles.label}>
                  ยืนยันรหัสผ่าน <Text style={styles.req}>*</Text>
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder="พิมพ์ซ้ำอีกครั้ง"
                  placeholderTextColor="#71717A"
                  secureTextEntry
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                />
              </View>
            </View>

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* SECTION 2: STORE PROFILE INFO                                             */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>2</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>ข้อมูลร้านอาหาร & หมวดหมู่เมนู</Text>
                <Text style={styles.sectionSub}>ชื่อร้านที่จะแสดงบนหน้าแอปให้ลูกค้าสั่งอาหาร</Text>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อร้านค้า <Text style={{ color: '#EF4444' }}>(Shop Name) *</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น ข้าวมันไก่ตอน สูตรโกฮับ (สาขา 1)"
                placeholderTextColor="#71717A"
                value={shopName}
                onChangeText={setShopName}
              />
            </View>

            {/* Category Select Chips */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                หมวดหมู่อาหารหลัก <Text style={styles.req}>*</Text>
              </Text>
              <View style={styles.chipRow}>
                {FOOD_CATEGORIES.map((cat) => {
                  const active = category === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setCategory(cat)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {cat}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>สโลแกน / คำอธิบายร้านอาหาร</Text>
              <TextInput
                style={[styles.input, { height: 70, textAlignVertical: 'top', paddingTop: 10 }]}
                placeholder="เช่น ข้าวมันไก่ตอนเนื้อนุ่ม น้ำจิ้มเต้าเจี้ยวรสเด็ด เปิดขายมานานกว่า 20 ปี"
                placeholderTextColor="#71717A"
                multiline
                numberOfLines={3}
                value={description}
                onChangeText={setDescription}
              />
            </View>

            {/* Prep Time */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>ระยะเวลาเตรียมอาหารเฉลี่ย</Text>
              <View style={styles.prepRow}>
                {PREP_TIMES.map((m) => {
                  const active = prepTimeMin === m;
                  return (
                    <TouchableOpacity
                      key={m}
                      style={[styles.prepBtn, active && styles.prepBtnActive]}
                      onPress={() => setPrepTimeMin(m)}
                    >
                      <Text style={[styles.prepBtnText, active && styles.prepBtnTextActive]}>
                        {m} นาที
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* SECTION 3: LOCATION & GPS PIN                                             */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>3</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>ที่ตั้งร้านค้า & พิกัดจัดส่ง (GPS)</Text>
                <Text style={styles.sectionSub}>สำหรับให้ไรเดอร์ไปรับอาหารและคำนวณค่าส่ง</Text>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ที่อยู่ร้านค้าอย่างละเอียด <Text style={styles.req}>*</Text>
              </Text>
              <TextInput
                style={[styles.input, { height: 60, textAlignVertical: 'top', paddingTop: 8 }]}
                placeholder="เช่น 128/4 ซอยตลาดโต้รุ่ง ถ.ผดุงวิถี ต.ตลาด อ.เมือง จ.มหาสารคาม"
                placeholderTextColor="#71717A"
                multiline
                value={addressText}
                onChangeText={setAddressText}
              />
            </View>

            {/* GPS Coordinates with 1-click location button */}
            <View style={styles.gpsCard}>
              <View style={styles.gpsTopRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.gpsTitle}>พิกัดแผนที่ (Latitude, Longitude)</Text>
                  <Text style={styles.gpsSub}>พิกัดจริงสำหรับการนำทางของไรเดอร์</Text>
                </View>
                <TouchableOpacity
                  style={styles.gpsFetchBtn}
                  onPress={handleUseCurrentLocation}
                  disabled={fetchingGps}
                  activeOpacity={0.8}
                >
                  {fetchingGps ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <TabIcon name="mapPin" color="#FFFFFF" size={13} />
                      <Text style={styles.gpsFetchBtnText}>ใช้พิกัดปัจจุบัน</Text>
                    </View>
                  )}
                </TouchableOpacity>
              </View>

              <View style={styles.rowInputs}>
                <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
                  <Text style={styles.gpsInputLabel}>Latitude (ละติจูด)</Text>
                  <TextInput
                    style={styles.gpsInput}
                    value={lat}
                    onChangeText={setLat}
                    keyboardType="numeric"
                    placeholder="16.1914"
                    placeholderTextColor="#71717A"
                  />
                </View>
                <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
                  <Text style={styles.gpsInputLabel}>Longitude (ลองจิจูด)</Text>
                  <TextInput
                    style={styles.gpsInput}
                    value={lng}
                    onChangeText={setLng}
                    keyboardType="numeric"
                    placeholder="103.2893"
                    placeholderTextColor="#71717A"
                  />
                </View>
              </View>
            </View>

            {/* Storefront Physical Location Photo */}
            <View style={[styles.inputGroup, { marginTop: 14 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#FFFFFF" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายหน้าร้านจริง <Text style={{ color: '#EF4444' }}>(สำหรับยืนยันว่ามีหน้าร้านจริง & ช่วยไรเดอร์หาจุดรับอาหาร) *</Text>
                </Text>
              </View>

              {/* Explanatory banner matching user request */}
              <View style={styles.storefrontNoteCard}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
                  <TabIcon name="info" color="#FFFFFF" size={14} style={{ marginTop: 2 }} />
                  <Text style={[styles.storefrontNoteText, { flex: 1 }]}>
                    <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>คำชี้แจงสำคัญ:</Text> รูปถ่ายนี้ใช้เพื่อ<Text style={{ color: '#FFFFFF', fontWeight: '700' }}>ยืนยันว่ามีสถานที่ตั้งหน้าร้านอยู่จริง</Text> และช่วยให้ไรเดอร์มองเห็นป้าย/จุดสังเกตหน้าร้านเพื่อมารับอาหารได้อย่างถูกต้อง โดยรูปนี้จะ<Text style={{ color: '#FFFFFF', fontWeight: '700' }}>ไม่ถูกนำไปเป็นรูปปกร้านค้าหรือแบนเนอร์</Text> (รูปปกร้านและแบนเนอร์โปรโมชั่น ร้านค้าสามารถเข้าไปอัปโหลดและตกแต่งได้เองที่เมนูโปรไฟล์ร้านค้าภายหลังครับ)
                  </Text>
                </View>
              </View>

              {storefrontPhoto ? (
                <View style={styles.storefrontPreviewCard}>
                  <Image
                    source={{ uri: storefrontPhoto }}
                    style={styles.storefrontImg}
                    resizeMode="cover"
                  />
                  <View style={styles.storefrontActionsRow}>
                    <TouchableOpacity
                      style={styles.storefrontChangeBtn}
                      onPress={handlePickStorefrontImage}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.storefrontChangeBtnText}>เลือกรูปภาพใหม่</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.storefrontClearBtn}
                      onPress={() => setStorefrontPhoto('')}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.storefrontClearBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.storefrontEmptyCard}>
                  <TouchableOpacity
                    style={styles.storefrontUploadArea}
                    onPress={handlePickStorefrontImage}
                    activeOpacity={0.8}
                  >
                    <TabIcon name="camera" color="#FFFFFF" size={32} style={{ marginBottom: 6 }} />
                    <Text style={styles.storefrontUploadTitle}>แตะเพื่อเลือกรูปถ่ายหน้าร้านจริง / ถ่ายภาพ</Text>
                    <Text style={styles.storefrontUploadSub}>ถ่ายให้เห็นป้ายร้านและจุดสังเกตชัดเจน (JPG, PNG)</Text>
                  </TouchableOpacity>

                  {/* Quick select presets for testing */}
                  <View style={styles.storefrontPresetsBox}>
                    <Text style={styles.storefrontPresetsLabel}>หรือเลือกภาพตัวอย่างหน้าร้านสำหรับทดสอบ:</Text>
                    <View style={styles.storefrontPresetsRow}>
                      {[
                        { label: 'หน้าร้านข้าวมันไก่', url: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=600' },
                        { label: 'หน้าร้านก๋วยเตี๋ยว', url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=600' },
                        { label: 'หน้าร้านคาเฟ่/เครื่องดื่ม', url: 'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?q=80&w=600' },
                      ].map((item, idx) => (
                        <TouchableOpacity
                          key={idx}
                          style={styles.presetChip}
                          onPress={() => setStorefrontPhoto(item.url)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.presetChipText}>{item.label}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                </View>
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
                <Text style={styles.sectionTitle}>บัญชีธนาคารสำหรับรับเงินโอนค่าอาหาร</Text>
                <Text style={styles.sectionSub}>
                  ระบบโอนเงินตามยอดที่ร้านค้าแจ้งถอนจริง (On-Demand Payout)
                </Text>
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
                <TabIcon name="search" color="#FFFFFF" size={14} style={{ marginRight: 6 }} />
                <TextInput
                  style={styles.bankSearchInput}
                  placeholder="ค้นหาชื่อธนาคาร (เช่น กสิกร, กรุงศรี, ธกส, ธอส, UOB)..."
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
                    <Text style={styles.noBankFoundText}>
                      ไม่พบธนาคารที่ตรงกับ "{bankSearch}"
                    </Text>
                    <TouchableOpacity
                      onPress={() => setBankSearch('')}
                      style={styles.resetBankBtn}
                    >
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
                ชื่อบัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ต้องตรงกับชื่อผู้สมัครเปิดร้าน) *</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder={fullName || 'เช่น นายสมชาย ค้าขายดี'}
                placeholderTextColor="#71717A"
                value={bankAccountName}
                onChangeText={setBankAccountName}
              />
            </View>

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* SECTION 5: TIERED GP CONTRACT & AGREEMENT                                 */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>5</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>
                  สัญญาและข้อตกลงค่าบริการ GP แบบขั้นบันได (Tiered GP)
                </Text>
                <Text style={styles.sectionSub}>โปรดอ่านข้อตกลงและเงื่อนไขการคิดค่าบริการก่อนยืนยัน</Text>
              </View>
            </View>

            {/* Tiered GP Contract Agreement Box */}
            <View style={styles.contractBox}>
              <View style={styles.contractHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 6 }}>
                  <TabIcon name="book" color="#FFFFFF" size={16} />
                  <Text style={styles.contractTitle}>
                    สัญญาข้อตกลงค่าบริการแพลตฟอร์ม <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text>
                  </Text>
                </View>
                <View style={styles.contractVersionTag}>
                  <Text style={styles.contractVersionText}>สัญญามาตรฐาน 2026</Text>
                </View>
              </View>

              <Text style={styles.contractIntro}>
                แพลตฟอร์ม <Text style={{ color: '#FACC15', fontWeight: '800' }}>Dumri Delivery</Text> เรียกเก็บค่าบริการส่วนแบ่งยอดขาย (GP) จากร้านค้าพาร์ทเนอร์
                โดยคิดอัตราแบบ <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ขั้นบันไดตามจำนวนออเดอร์สะสมต่อเดือน (Monthly Order Volume)</Text> เพื่อความเป็นธรรมและช่วยเหลือร้านค้าขนาดเล็กในรอบเดือนปฏิทิน:
              </Text>

              {/* Tier Breakdown Table */}
              <View style={styles.tierTable}>
                {/* Tier 1 */}
                <View style={[styles.tierRow, styles.tierRowGreen]}>
                  <View style={styles.tierColRank}>
                    <Text style={[styles.tierName, { color: '#FFFFFF' }]}>ขั้นที่ 1 (Tier 1)</Text>
                    <Text style={styles.tierSub}>ร้านเปิดใหม่ / เริ่มต้น</Text>
                  </View>
                  <View style={styles.tierColOrders}>
                    <Text style={styles.tierOrderCount}>0 – 499 ออเดอร์</Text>
                    <Text style={styles.tierOrderSub}>สะสมในเดือนนั้น</Text>
                  </View>
                  <View style={styles.tierColRate}>
                    <Text style={[styles.tierRateText, { color: '#FFFFFF' }]}>หัก GP 5.0%</Text>
                    <Text style={styles.tierPayoutText}>ร้านรับสุทธิ 95%</Text>
                  </View>
                </View>

                {/* Tier 2 */}
                <View style={[styles.tierRow, styles.tierRowYellow]}>
                  <View style={styles.tierColRank}>
                    <Text style={[styles.tierName, { color: '#FFFFFF' }]}>ขั้นที่ 2 (Tier 2)</Text>
                    <Text style={styles.tierSub}>ร้านทั่วไป / ยอดขายเติบโต</Text>
                  </View>
                  <View style={styles.tierColOrders}>
                    <Text style={styles.tierOrderCount}>500 – 999 ออเดอร์</Text>
                    <Text style={styles.tierOrderSub}>สะสมในเดือนนั้น</Text>
                  </View>
                  <View style={styles.tierColRate}>
                    <Text style={[styles.tierRateText, { color: '#FFFFFF' }]}>หัก GP 7.0%</Text>
                    <Text style={styles.tierPayoutText}>ร้านรับสุทธิ 93%</Text>
                  </View>
                </View>

                {/* Tier 3 */}
                <View style={[styles.tierRow, styles.tierRowOrange]}>
                  <View style={styles.tierColRank}>
                    <Text style={[styles.tierName, { color: '#FFFFFF' }]}>ขั้นที่ 3 (Tier 3)</Text>
                    <Text style={styles.tierSub}>ร้านยอดนิยม (High Volume)</Text>
                  </View>
                  <View style={styles.tierColOrders}>
                    <Text style={styles.tierOrderCount}>1,000 ออเดอร์ขึ้นไป</Text>
                    <Text style={styles.tierOrderSub}>สะสมในเดือนนั้น</Text>
                  </View>
                  <View style={styles.tierColRate}>
                    <Text style={[styles.tierRateText, { color: '#FFFFFF' }]}>หัก GP 10.0%</Text>
                    <Text style={styles.tierPayoutText}>ร้านรับสุทธิ 90%</Text>
                  </View>
                </View>
              </View>

              {/* Contract Rules Summary */}
              <View style={styles.rulesList}>
                <Text style={styles.ruleItem}>
                  • <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>การรีเซ็ตรอบเดือน:</Text> เริ่มต้นเดือนใหม่ทุกวันที่ 1 (เวลา 00:00 น. ประเทศไทย) จำนวนออเดอร์จะเริ่มต้นนับใหม่ที่ Tier 1 (5%) เสมอ
                </Text>
                <Text style={styles.ruleItem}>
                  • <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>ฐานคิดค่า GP:</Text> คิดเฉพาะจากยอดค่าอาหารรวม (Subtotal) ไม่มีการหักค่าจัดส่งของไรเดอร์ (ไรเดอร์ได้รับค่าจัดส่งเต็ม 100%)
                </Text>
                <Text style={styles.ruleItem}>
                  • <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>การโอนเงิน (Payout):</Text> รายได้สุทธิสะสมในกระเป๋าเงินร้านค้าทันที และสามารถแจ้งถอนเงินได้ตามยอดจริง แอดมินดำเนินการโอนเข้าบัญชีธนาคารตามยอดถอนจริง
                </Text>
              </View>

              {/* Agreement Checkbox */}
              <TouchableOpacity
                style={styles.checkboxRow}
                onPress={() => setAgreedGpTier(!agreedGpTier)}
                activeOpacity={0.8}
              >
                <View style={[styles.checkboxSquare, agreedGpTier && styles.checkboxSquareChecked]}>
                  {agreedGpTier && <TabIcon name="check" color="#000000" size={14} />}
                </View>
                <Text style={styles.checkboxLabel}>
                  ข้าพเจ้าได้อ่าน เข้าใจ และ<Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ยินยอมยอมรับสัญญาข้อตกลงค่าบริการ GP แบบขั้นบันได (5% / 7% / 10%)</Text> และเงื่อนไขการเป็นร้านค้าพาร์ทเนอร์ของ <Text style={{ color: '#FACC15', fontWeight: '800' }}>Dumri Delivery</Text> ทุกประการ
                </Text>
              </TouchableOpacity>
            </View>

            {/* Submit Button */}
            <TouchableOpacity
              style={[styles.submitBtn, (!agreedGpTier || loading) && styles.submitBtnDisabled]}
              onPress={handleRegister}
              disabled={!agreedGpTier || loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color={agreedGpTier ? '#000000' : '#FFFFFF'} size="small" />
              ) : (
                <Text style={[styles.submitBtnText, !agreedGpTier && styles.submitBtnTextDisabled]}>
                  ยืนยันการสมัครเปิดร้านค้า
                </Text>
              )}
            </TouchableOpacity>

            {/* Bottom Link back to login */}
            <View style={styles.bottomLinkRow}>
              <Text style={styles.bottomLinkSub}>มีบัญชีร้านค้าอยู่แล้ว?</Text>
              <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                <Text style={styles.bottomLinkAction}>เข้าสู่ระบบที่นี่ →</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  navbar: {
    height: 60,
    backgroundColor: '#0A0A0A',
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  backBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
  },
  backBtnText: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '700',
  },
  brandContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandLogo: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLogoText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 16,
  },
  brandTitle: {
    color: '#FACC15',
    fontWeight: '900',
    fontSize: 14,
    letterSpacing: 0.5,
  },
  loginLinkText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 50,
  },
  heroBanner: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 18,
    padding: 20,
    marginBottom: 16,
  },
  heroTag: {
    alignSelf: 'flex-start',
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 10,
  },
  heroTagText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  heroSub: {
    fontSize: 13,
    color: '#A1A1AA',
    lineHeight: 20,
  },
  formCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 18,
    padding: 18,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  sectionBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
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
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  sectionSub: {
    fontSize: 13,
    color: '#E4E4E7',
    marginTop: 2,
  },
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  hintText: {
    color: '#D4D4D8',
    fontSize: 11,
    fontWeight: '500',
  },
  req: {
    color: '#EF4444',
  },
  input: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 10,
    color: '#FFFFFF',
    fontSize: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  divider: {
    height: 1,
    backgroundColor: '#222225',
    marginVertical: 18,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  chipActive: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  chipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  prepRow: {
    flexDirection: 'row',
    gap: 8,
  },
  prepBtn: {
    flex: 1,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  prepBtnActive: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FFFFFF',
  },
  prepBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  prepBtnTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  gpsCard: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 12,
    padding: 12,
    marginBottom: 6,
  },
  gpsTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  gpsTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  gpsSub: {
    fontSize: 11,
    color: '#E4E4E7',
    marginTop: 2,
  },
  gpsFetchBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  gpsFetchBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  gpsInputLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  gpsInput: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    color: '#FFFFFF',
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  bankSelectedBadge: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  bankSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 8,
    paddingHorizontal: 10,
    marginBottom: 10,
    height: 40,
  },
  searchIconText: {
    fontSize: 14,
    marginRight: 6,
  },
  bankSearchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 4,
  },
  clearSearchBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: '#27272A',
    borderRadius: 6,
  },
  clearSearchBtnText: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
  },
  noBankFoundBox: {
    width: '100%',
    padding: 14,
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    gap: 8,
  },
  noBankFoundText: {
    color: '#71717A',
    fontSize: 12,
  },
  resetBankBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#27272A',
    borderRadius: 6,
  },
  resetBankBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  bankChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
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
    fontSize: 12,
    fontWeight: '600',
  },
  bankChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },

  // Contract Styles
  contractBox: {
    backgroundColor: '#151518',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  contractHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  contractTitle: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#FFFFFF',
    flex: 1,
    marginRight: 8,
  },
  contractVersionTag: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  contractVersionText: {
    fontSize: 11.5,
    color: '#E4E4E7',
    fontWeight: '700',
  },
  contractIntro: {
    fontSize: 13.5,
    color: '#FFFFFF',
    lineHeight: 21,
    marginBottom: 14,
  },
  tierTable: {
    gap: 10,
    marginBottom: 14,
  },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  tierRowGreen: {
    borderColor: '#27272A',
    backgroundColor: '#18181B',
  },
  tierRowYellow: {
    borderColor: '#27272A',
    backgroundColor: '#18181B',
  },
  tierRowOrange: {
    borderColor: '#27272A',
    backgroundColor: '#18181B',
  },
  tierColRank: {
    flex: 1.35,
  },
  tierName: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  tierSub: {
    fontSize: 11.5,
    color: '#E4E4E7',
    marginTop: 2,
  },
  tierColOrders: {
    flex: 1.35,
    alignItems: 'center',
  },
  tierOrderCount: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  tierOrderSub: {
    fontSize: 11.5,
    color: '#E4E4E7',
    marginTop: 2,
  },
  tierColRate: {
    flex: 1.3,
    alignItems: 'flex-end',
  },
  tierRateText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  tierPayoutText: {
    fontSize: 11.5,
    color: '#E4E4E7',
    fontWeight: '600',
    marginTop: 2,
  },
  rulesList: {
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingTop: 12,
    gap: 8,
    marginBottom: 16,
  },
  ruleItem: {
    fontSize: 13,
    color: '#FFFFFF',
    lineHeight: 20,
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
  },
  checkboxSquare: {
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
  checkboxSquareChecked: {
    borderColor: '#FACC15',
    backgroundColor: '#FACC15',
  },
  checkMark: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 14,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 13.5,
    color: '#FFFFFF',
    lineHeight: 20,
  },
  submitBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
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
  bottomLinkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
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
  storefrontNoteCard: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  storefrontNoteText: {
    fontSize: 11,
    color: '#D4D4D8',
    lineHeight: 17,
  },
  storefrontPreviewCard: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 12,
    padding: 10,
  },
  storefrontImg: {
    width: '100%',
    height: 180,
    borderRadius: 8,
    backgroundColor: '#0A0A0A',
    marginBottom: 10,
  },
  storefrontActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  storefrontChangeBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  storefrontChangeBtnText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
  },
  storefrontClearBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#2A1416',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    borderRadius: 8,
    alignItems: 'center',
  },
  storefrontClearBtnText: {
    color: '#F87171',
    fontSize: 12,
    fontWeight: '700',
  },
  storefrontEmptyCard: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 12,
    padding: 14,
  },
  storefrontUploadArea: {
    borderWidth: 1.5,
    borderColor: '#3F3F46',
    borderStyle: 'dashed',
    borderRadius: 10,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.02)',
    marginBottom: 12,
  },
  storefrontUploadTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  storefrontUploadSub: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  storefrontPresetsBox: {
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingTop: 10,
  },
  storefrontPresetsLabel: {
    fontSize: 11,
    color: '#A1A1AA',
    marginBottom: 6,
    fontWeight: '600',
  },
  storefrontPresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  presetChipText: {
    fontSize: 11,
    color: '#E4E4E7',
    fontWeight: '600',
  },
});
