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
} from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../../src/context/AuthContext';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { BankLogo } from '../../src/components/BankLogo';
import {
  MerchantProfileService,
  DirectProfileUpdateInput,
  SensitiveProfileUpdateInput,
} from '../../src/services/merchantProfileService';
import type { MerchantProfile, MerchantProfileChangeRequest } from '../../src/types/database.types';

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

const FOOD_CATEGORIES = [
  'อาหารจานเดียว',
  'ก๋วยเตี๋ยว / บะหมี่',
  'ส้มตำ / ยำ / อาหารอีสาน',
  'เครื่องดื่ม & ชานม',
  'กาแฟ & คาเฟ่',
  'ของหวาน & เบเกอรี่',
  'อาหารตามสั่ง',
  'ฟาสต์ฟู้ด / เบอร์เกอร์',
  'อาหารญี่ปุ่น / เกาหลี',
  'ของทานเล่น & ปิ้งย่าง',
];

export default function MerchantProfileScreen() {
  const router = useRouter();
  const { profile: authProfile } = useAuth();
  const merchantId = authProfile?.id || 2;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Original data from server/storage
  const [originalProfile, setOriginalProfile] = useState<MerchantProfile | null>(null);
  const [originalOwnerName, setOriginalOwnerName] = useState('');
  const [originalPhone, setOriginalPhone] = useState('');

  // 1. Visual & Branding Fields (Direct Update)
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  // 2. General Store Fields (Direct Update)
  const [shopName, setShopName] = useState('');
  const [category, setCategory] = useState(FOOD_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [prepTimeMin, setPrepTimeMin] = useState(15);
  const [addressText, setAddressText] = useState('');

  // 3. Sensitive Fields (Require Admin Approval)
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [bankName, setBankName] = useState('ไทยพาณิชย์ (SCB)');
  const [bankAccount, setBankAccount] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [supportingPhoto, setSupportingPhoto] = useState<string | null>(null);

  // 4. Pending / Latest Change Request
  const [activeRequest, setActiveRequest] = useState<MerchantProfileChangeRequest | null>(null);
  const [latestRequest, setLatestRequest] = useState<MerchantProfileChangeRequest | null>(null);

  // 5. Sensitive Edit Mode Toggle
  const [isEditingSensitive, setIsEditingSensitive] = useState(false);
  const [submittingSensitive, setSubmittingSensitive] = useState(false);

  useEffect(() => {
    loadData();
  }, [merchantId]);

  const loadData = async () => {
    try {
      setLoading(true);
      const data = await MerchantProfileService.getMerchantProfile(merchantId);
      const mProfile = data.profile;

      setOriginalProfile(mProfile);
      setOriginalOwnerName(data.ownerName);
      setOriginalPhone(data.phone);

      // Visuals
      setCoverUrl(mProfile.cover_url || null);
      setBannerUrl(mProfile.banner_url || null);
      setAvatarUrl(data.avatarUrl);

      // General
      setShopName(mProfile.shop_name || '');
      setCategory(mProfile.category || FOOD_CATEGORIES[0]);
      setDescription(mProfile.description || '');
      setPrepTimeMin(mProfile.prep_time_min || 15);
      setAddressText(mProfile.address_text || '');

      // Sensitive
      setOwnerName(data.ownerName || '');
      setPhone(data.phone || '');
      setBankName(mProfile.bank_name || 'ไทยพาณิชย์ (SCB)');
      setBankAccount(mProfile.bank_account || '');
      setBankAccountName(mProfile.bank_account_name || data.ownerName || '');

      // Check change requests
      const actReq = await MerchantProfileService.getActiveChangeRequest(merchantId);
      setActiveRequest(actReq);

      const latReq = await MerchantProfileService.getLatestChangeRequest(merchantId);
      setLatestRequest(latReq);
    } catch (err: any) {
      console.warn('Error loading profile:', err?.message);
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
  const handlePickCoverImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปภาพหน้าปก');
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setCoverUrl(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปภาพหน้าปกได้');
    }
  };

  const handlePickBannerImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปภาพแบนเนอร์');
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [21, 9],
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setBannerUrl(result.assets[0].uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปภาพแบนเนอร์ได้');
    }
  };

  const handlePickAvatar = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปโลโก้ร้าน');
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
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปโลโก้ร้านได้');
    }
  };

  const handlePickSupportingPhoto = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อแนบหลักฐานสมุดบัญชี');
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
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปเอกสารได้');
    }
  };

  // Check if sensitive fields changed
  const hasSensitiveChanges = () => {
    if (!originalProfile) return false;
    const cleanPhone = phone.trim().replace(/[^0-9]/g, '');
    const cleanOrigPhone = originalPhone.trim().replace(/[^0-9]/g, '');
    const cleanOwner = ownerName.trim();
    const cleanOrigOwner = originalOwnerName.trim();
    const cleanBankName = bankName.trim();
    const cleanOrigBankName = (originalProfile.bank_name || '').trim();
    const cleanAccount = bankAccount.trim().replace(/[^0-9-]/g, '');
    const cleanOrigAccount = (originalProfile.bank_account || '').trim().replace(/[^0-9-]/g, '');

    return (
      cleanPhone !== cleanOrigPhone ||
      cleanOwner !== cleanOrigOwner ||
      cleanBankName !== cleanOrigBankName ||
      cleanAccount !== cleanOrigAccount
    );
  };

  // 1. Save direct branding and general store information (มีผลทันที)
  const handleSaveGeneralInfo = async () => {
    try {
      setSaving(true);

      if (!shopName.trim()) {
        showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อร้านค้า');
        return;
      }

      const directInput: DirectProfileUpdateInput = {
        shopName: shopName.trim(),
        category,
        description: description.trim(),
        prepTimeMin,
        addressText: addressText.trim(),
        coverUrl,
        bannerUrl,
        avatarUrl,
      };

      await MerchantProfileService.updateDirectProfile(merchantId, directInput);
      showAlert('บันทึกสำเร็จ', 'อัปเดตข้อมูลร้านค้า รูปภาพหน้าปก และรูปภาพแบนเนอร์เรียบร้อยแล้ว (มีผลทันที)');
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
      if (!bankAccount.trim()) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเลขที่บัญชีธนาคาร');
        return;
      }
      if (!ownerName.trim()) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุชื่อเจ้าของร้าน');
        return;
      }

      const cleanOwner = ownerName.trim();
      const cleanBankName = bankName.trim();
      const cleanBankAccount = bankAccount.trim().replace(/[^0-9-]/g, '');

      // Check if anything actually changed compared to current approved data
      const hasChange =
        cleanPhone !== originalPhone.trim().replace(/[^0-9]/g, '') ||
        cleanOwner !== originalOwnerName.trim() ||
        cleanBankName !== (originalProfile?.bank_name || '').trim() ||
        cleanBankAccount !== (originalProfile?.bank_account || '').trim().replace(/[^0-9-]/g, '');

      if (!hasChange) {
        showAlert('ไม่พบการเปลี่ยนแปลง', 'ข้อมูลที่ระบุตรงกับข้อมูลที่อนุมัติแล้วในปัจจุบัน ไม่จำเป็นต้องยื่นคำขอใหม่ครับ');
        setIsEditingSensitive(false);
        return;
      }

      const sensitiveInput: SensitiveProfileUpdateInput = {
        ownerName: cleanOwner,
        phone: cleanPhone,
        bankName: cleanBankName,
        bankAccount: cleanBankAccount,
        bankAccountName: bankAccountName.trim() || cleanOwner,
        reason: changeReason.trim(),
        supportingPhotoUri: supportingPhoto,
      };

      const newRequest = await MerchantProfileService.requestSensitiveProfileUpdate(
        merchantId,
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
        <ActivityIndicator size="large" color="#FACC15" />
        <Text style={styles.loadingText}>กำลังโหลดโปรไฟล์ร้านค้า...</Text>
      </View>
    );
  }

  const sensitiveChanged = hasSensitiveChanges();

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
                router.replace('/(merchant)');
              }
            }}
            activeOpacity={0.8}
            accessibilityLabel="ย้อนกลับ"
          >
            <Text style={styles.backBtnText}>←</Text>
          </TouchableOpacity>
          <View>
            <Text style={styles.headerTitle}>โปรไฟล์ร้านค้า</Text>
            <Text style={styles.headerSub}>แก้ไขข้อมูล, รูปปก, รูปแบนเนอร์ และข้อมูลบัญชี</Text>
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
        {/* SECTION 1: VISUAL BRANDING (รูปหน้าปก, แบนเนอร์, โลโก้)                  */}
        {/* ========================================================================= */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.badgeNeutral}>
              <Text style={styles.badgeText}>1</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>รูปภาพร้านค้าและแบนเนอร์</Text>
              <Text style={styles.sectionSub}>เปลี่ยนรูปปก รูปแบนเนอร์โปรโมท และโลโก้ร้าน (มีผลทันที)</Text>
            </View>
          </View>

          {/* 1.1 Shop Cover Image */}
          <View style={styles.imageGroup}>
            <View style={styles.imageLabelRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="camera" color="#FFFFFF" size={14} />
                <Text style={styles.imageLabel}>รูปภาพหน้าปกหลัก (Shop Cover - 16:9)</Text>
              </View>
              <Text style={styles.instantTag}>มีผลทันที</Text>
            </View>
            <View style={styles.coverBox}>
              {coverUrl ? (
                <Image source={{ uri: coverUrl }} style={styles.coverImage} resizeMode="cover" />
              ) : (
                <View style={styles.emptyImageBox}>
                  <TabIcon name="shop" color="#FFFFFF" size={32} style={{ marginBottom: 4 }} />
                  <Text style={styles.emptyImageText}>ยังไม่มีรูปภาพหน้าปก</Text>
                </View>
              )}
              <View style={styles.imageOverlayButtons}>
                <TouchableOpacity
                  style={styles.imageActionBtn}
                  onPress={handlePickCoverImage}
                  activeOpacity={0.8}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TabIcon name="camera" color="#FFFFFF" size={14} />
                    <Text style={styles.imageActionText}>เปลี่ยนรูปหน้าปก</Text>
                  </View>
                </TouchableOpacity>
                {coverUrl && (
                  <TouchableOpacity
                    style={[styles.imageActionBtn, styles.deleteBtn]}
                    onPress={() => setCoverUrl(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.deleteBtnText}>ลบรูป</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>

          {/* 1.2 Shop Banner Image */}
          <View style={styles.imageGroup}>
            <View style={styles.imageLabelRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="camera" color="#FFFFFF" size={14} />
                <Text style={styles.imageLabel}>รูปภาพแบนเนอร์โปรโมท (Shop Banner - Wide)</Text>
              </View>
              <Text style={styles.instantTag}>มีผลทันที</Text>
            </View>
            <View style={styles.bannerBox}>
              {bannerUrl ? (
                <Image source={{ uri: bannerUrl }} style={styles.bannerImage} resizeMode="cover" />
              ) : (
                <View style={styles.emptyImageBox}>
                  <TabIcon name="shop" color="#FFFFFF" size={32} style={{ marginBottom: 4 }} />
                  <Text style={styles.emptyImageText}>ยังไม่มีรูปแบนเนอร์โปรโมท</Text>
                </View>
              )}
              <View style={styles.imageOverlayButtons}>
                <TouchableOpacity
                  style={styles.imageActionBtn}
                  onPress={handlePickBannerImage}
                  activeOpacity={0.8}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TabIcon name="camera" color="#FFFFFF" size={14} />
                    <Text style={styles.imageActionText}>เปลี่ยนรูปแบนเนอร์</Text>
                  </View>
                </TouchableOpacity>
                {bannerUrl && (
                  <TouchableOpacity
                    style={[styles.imageActionBtn, styles.deleteBtn]}
                    onPress={() => setBannerUrl(null)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.deleteBtnText}>ลบรูป</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>

          {/* 1.3 Shop Avatar / Logo */}
          <View style={styles.avatarRow}>
            <View style={styles.avatarBox}>
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
              ) : (
                <View style={[styles.avatarImage, styles.emptyAvatar]}>
                  <TabIcon name="shop" color="#FFFFFF" size={24} />
                </View>
              )}
            </View>
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={styles.imageLabel}>โลโก้ / รูปโปรไฟล์ร้านค้า</Text>
              <Text style={styles.hintText}>แสดงเป็นไอคอนร้านค้าบนหน้ารายการร้านและออเดอร์</Text>
              <TouchableOpacity
                style={styles.smallActionBtn}
                onPress={handlePickAvatar}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <TabIcon name="camera" color="#FFFFFF" size={14} />
                  <Text style={styles.smallActionBtnText}>เลือกรูปโลโก้ใหม่</Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ========================================================================= */}
        {/* SECTION 2: GENERAL STORE INFO (ข้อมูลทั่วไป - บันทึกได้ทันที)             */}
        {/* ========================================================================= */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.badgeNeutral}>
              <Text style={styles.badgeText}>2</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>ข้อมูลร้านค้าทั่วไป</Text>
              <Text style={styles.sectionSub}>ชื่อร้าน, หมวดหมู่ และเวลาเตรียมอาหาร (แก้ไขมีผลทันที)</Text>
            </View>
          </View>

          {/* Shop Name */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              ชื่อร้านค้า <Text style={styles.instantNote}>(มีผลทันที)</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น ข้าวมันไก่ตอน มิดไนท์"
              placeholderTextColor="#71717A"
              value={shopName}
              onChangeText={setShopName}
            />
          </View>

          {/* Category Chips */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>หมวดหมู่อาหารหลัก</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll}>
              {FOOD_CATEGORIES.map((cat) => {
                const isSelected = category === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    style={[styles.catChip, isSelected && styles.catChipActive]}
                    onPress={() => setCategory(cat)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.catChipText, isSelected && styles.catChipTextActive]}>
                      {cat}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Description */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>สโลแกน / คำอธิบายร้านค้า</Text>
            <TextInput
              style={[styles.input, { height: 75, textAlignVertical: 'top' }]}
              placeholder="แนะนำเมนูเด่น จุดเด่น หรือความอร่อยของร้าน"
              placeholderTextColor="#71717A"
              multiline
              numberOfLines={3}
              value={description}
              onChangeText={setDescription}
            />
          </View>

          {/* Prep Time */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>เวลาเตรียมอาหารโดยประมาณ (นาที)</Text>
            <View style={styles.prepTimeRow}>
              {[10, 15, 20, 30].map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.prepTimeBtn, prepTimeMin === t && styles.prepTimeBtnActive]}
                  onPress={() => setPrepTimeMin(t)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.prepTimeBtnText, prepTimeMin === t && styles.prepTimeBtnTextActive]}>
                    {t} นาที
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Address */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>ที่อยู่และตำแหน่งร้านค้า</Text>
            <TextInput
              style={styles.input}
              placeholder="ระบุที่อยู่ร้านค้า จุดสังเกต หรือพิกัด"
              placeholderTextColor="#71717A"
              value={addressText}
              onChangeText={setAddressText}
            />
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
              มีคำขอแก้ไขข้อมูลสำคัญ (เบอร์โทร / บัญชีรับเงิน / เจ้าของร้าน)
            </Text>
            <Text style={styles.pendingSub}>
              เพื่อความปลอดภัยทางการเงิน ข้อมูลเดิมยังคงมีผลใช้งานอยู่ จนกว่าแอดมินจะตรวจสอบและอนุมัติคำขอ
            </Text>

            <View style={styles.diffTable}>
              {activeRequest.requested_data.owner_name !== activeRequest.current_data.owner_name && (
                <View style={styles.diffRow}>
                  <Text style={styles.diffLabel}>เจ้าของร้าน:</Text>
                  <Text style={styles.diffCurrent}>{activeRequest.current_data.owner_name}</Text>
                  <Text style={styles.diffArrow}>➔</Text>
                  <Text style={styles.diffRequested}>{activeRequest.requested_data.owner_name}</Text>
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
              ท่านสามารถแก้ไขข้อมูลให้ถูกต้องและแนบรูปภาพสมุดบัญชีเพื่อยื่นคำขอใหม่ได้ด้านล่าง
            </Text>
          </View>
        )}

        {/* ========================================================================= */}
        {/* SECTION 3: SENSITIVE INFO (ข้อมูลสำคัญประจำร้านค้า - โชว์อย่างเดียว)       */}
        {/* ========================================================================= */}
        {!isEditingSensitive ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <View style={styles.badgeNeutral}>
                <Text style={styles.badgeText}>3</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={styles.sectionTitle}>ข้อมูลสำคัญประจำร้านค้า</Text>
                  <View style={styles.verifiedBadge}>
                    <TabIcon name="check" color="#4ADE80" size={12} />
                    <Text style={styles.verifiedBadgeText}>อนุมัติแล้ว</Text>
                  </View>
                </View>
                <Text style={styles.sectionSub}>เบอร์โทรศัพท์, ข้อมูลบัญชีรับเงินโอน และชื่อเจ้าของร้าน</Text>
              </View>
            </View>

            {/* Read-Only Information Display Cards (โชว์อย่างเดียว) */}
            <View style={styles.readOnlyContainer}>
              {/* 3.1 Owner Name */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="user" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ชื่อ-นามสกุลจริงเจ้าของร้าน</Text>
                  <Text style={styles.readOnlyValue}>{originalOwnerName || 'นายสมชาย ค้าขายดี'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.2 Phone */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="phone" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>เบอร์โทรศัพท์มือถือติดต่อร้านค้า</Text>
                  <Text style={styles.readOnlyValue}>{originalPhone || '0898765432'}</Text>
                </View>
              </View>

              <View style={styles.readOnlyDivider} />

              {/* 3.3 Bank Name & Account */}
              <View style={styles.readOnlyRow}>
                <View style={styles.readOnlyIconBox}>
                  <TabIcon name="bank" color="#FFFFFF" size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.readOnlyLabel}>ธนาคารและเลขที่บัญชีรับเงินโอนค่าอาหาร</Text>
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
                    ชื่อบัญชี: {originalProfile?.bank_account_name || originalOwnerName || 'นายสมชาย ค้าขายดี'}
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
                  setOwnerName(originalOwnerName);
                  setPhone(originalPhone);
                  setBankName(originalProfile?.bank_name || 'ไทยพาณิชย์ (SCB)');
                  setBankAccount(originalProfile?.bank_account || '');
                  setBankAccountName(originalProfile?.bank_account_name || originalOwnerName);
                  setChangeReason('');
                  setSupportingPhoto(null);
                  setIsEditingSensitive(true);
                }}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                  <TabIcon name="edit" color="#FFFFFF" size={16} />
                  <Text style={styles.openEditBtnText}>ขอแก้ไขข้อมูลสำคัญ (เบอร์โทร / บัญชี / เจ้าของ)</Text>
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
                  ยื่นคำขอแก้ไขข้อมูลสำคัญ <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
                </Text>
                <Text style={styles.sectionSub}>กรอกข้อมูลใหม่ที่ต้องการเปลี่ยน ระบบจะส่งเรื่องไปที่แอดมินทันที</Text>
              </View>
            </View>

            {/* Security Alert Banner */}
            <View style={styles.securityBanner}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <TabIcon name="shield" color="#FFFFFF" size={16} style={{ marginTop: 2 }} />
                <Text style={[styles.securityBannerText, { flex: 1 }]}>
                  <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>ข้อกำหนดความปลอดภัย:</Text>{' '}
                  เมื่อกดส่งคำขอ ระบบจะส่งการแจ้งเตือนไปยังหน้าแอดมินเพื่อตรวจสอบความถูกต้องทันที โดยข้อมูลเดิมจะยังคงถูกใช้งานต่อไปจนกว่าแอดมินจะอนุมัติ
                </Text>
              </View>
            </View>

            {/* Owner Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อ-นามสกุลจริงเจ้าของร้าน <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น นายสมชาย ค้าขายดี"
                placeholderTextColor="#71717A"
                value={ownerName}
                onChangeText={setOwnerName}
              />
            </View>

            {/* Phone */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เบอร์โทรศัพท์ติดต่อ <Text style={{ color: '#EF4444' }}>(9-10 หลัก) * (ต้องผ่านการอนุมัติ)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 0898765432"
                placeholderTextColor="#71717A"
                keyboardType="phone-pad"
                maxLength={10}
                value={phone}
                onChangeText={setPhone}
              />
            </View>

            {/* Bank Selector */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ธนาคารสำหรับรับเงินโอนค่าอาหาร <Text style={{ color: '#EF4444' }}>(ต้องผ่านการอนุมัติ)</Text>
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

            {/* Account Holder Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อบัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ต้องตรงกับชื่อผู้รับเงิน)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น นายสมชาย ค้าขายดี"
                placeholderTextColor="#71717A"
                value={bankAccountName}
                onChangeText={setBankAccountName}
              />
            </View>

            {/* Supporting Photo */}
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
                      <Text style={styles.imageActionText}>เปลี่ยนรูปเอกสาร</Text>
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
                placeholder="เช่น อัปเดตเบอร์ติดต่อใหม่ของร้าน, เปลี่ยนบัญชีรับเงิน"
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

        {/* Main Save Button for General Store Info & Visuals */}
        <TouchableOpacity
          style={[styles.saveBtn, saving && { opacity: 0.7 }]}
          onPress={handleSaveGeneralInfo}
          disabled={saving}
          activeOpacity={0.8}
        >
          {saving ? (
            <ActivityIndicator color="#000000" />
          ) : (
            <Text style={styles.saveBtnText}>บันทึกรูปภาพและข้อมูลร้านค้า (มีผลทันที)</Text>
          )}
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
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
  imageGroup: {
    marginBottom: 16,
  },
  imageLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  imageLabel: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
  },
  instantTag: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '700',
    backgroundColor: 'rgba(74, 222, 128, 0.1)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  coverBox: {
    width: '100%',
    height: 180,
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    overflow: 'hidden',
    position: 'relative',
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  bannerBox: {
    width: '100%',
    height: 130,
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    overflow: 'hidden',
    position: 'relative',
  },
  bannerImage: {
    width: '100%',
    height: '100%',
  },
  emptyImageBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyImageIcon: {
    fontSize: 32,
    marginBottom: 4,
  },
  emptyImageText: {
    color: '#71717A',
    fontSize: 12,
  },
  imageOverlayButtons: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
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
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  avatarBox: {
    width: 68,
    height: 68,
    borderRadius: 34,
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
  hintText: {
    color: '#71717A',
    fontSize: 11,
    marginTop: 2,
    marginBottom: 8,
  },
  smallActionBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  smallActionBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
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
  instantNote: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '600',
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
  chipsScroll: {
    flexDirection: 'row',
    marginTop: 2,
  },
  catChip: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginRight: 8,
  },
  catChipActive: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  catChipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  catChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  prepTimeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  prepTimeBtn: {
    flex: 1,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  prepTimeBtnActive: {
    backgroundColor: '#27272A',
    borderColor: '#FFFFFF',
  },
  prepTimeBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  prepTimeBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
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
  sensitiveAlertBox: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  sensitiveAlertTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  sensitiveAlertText: {
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 17,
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

  // Read-Only Display Styles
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
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    padding: 12,
  },
  pendingNoticeInlineTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  pendingNoticeInlineSub: {
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 17,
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
});
