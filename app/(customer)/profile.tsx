import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  ScrollView,
  Modal,
  Alert,
  TextInput,
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import {
  getUserAddresses,
  saveAddress,
  updateUserAddress,
  deleteUserAddress,
  setDefaultUserAddress,
  type Address,
} from '../../src/services/addressService';
import { GiftBox3DSvg, CleanLineIcon, DumriCoin3DSvg } from '../../src/components/CustomerGrabIcons';
import { CustomerGoogleMapPinPicker } from '../../src/components/CustomerGoogleMapPinPicker';
import { DumriCoinService, type DumriCoinSummary } from '../../src/services/dumriCoinService';
import { useUserLocation, getFreshDeviceGps, reverseGeocodeThai } from '../../src/utils/userLocation';
import { showAlert } from '../../src/utils/alert';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { AccountDeletionService } from '../../src/services/accountDeletionService';
import { AccountDeletionModal } from '../../src/components/AccountDeletionModal';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { formatThaiPhoneDisplay, isValidThaiPhone, normalizeThaiPhone } from '../../src/utils/phoneUtils';
import { SosHeaderButton } from '../../src/components/SosHeaderButton';
import { useFeatureFlag } from '../../src/hooks/useFeatureFlag';

export default function CustomerProfileScreen() {
  const router = useRouter();
  const { profile, signOut, updateProfile } = useAuth();
  const {
    coords: userCoords,
    locationName: userLocationName,
    accuracy: userGpsAccuracy,
    isPinnedManually,
    refreshLocation,
    setManualLocation,
  } = useUserLocation();
  const { enabled: communityEnabled } = useFeatureFlag('COMMUNITY_SERVICE_ENABLED', {
    addressText: userLocationName,
    lat: userCoords?.lat,
    lng: userCoords?.lng,
  });
  const { enabled: sosEnabled } = useFeatureFlag('SOS_ACCIDENT_MODULE', {
    addressText: userLocationName,
    lat: userCoords?.lat,
    lng: userCoords?.lng,
  });
  const [activeModal, setActiveModal] = useState<'addresses' | 'payments' | 'settings' | 'rewards' | null>(null);

  const [avatarPickerVisible, setAvatarPickerVisible] = useState(false);
  const [nameInput, setNameInput] = useState(profile?.full_name || '');
  const [phoneInput, setPhoneInput] = useState(
    isValidThaiPhone(profile?.phone) ? normalizeThaiPhone(profile?.phone) : ''
  );
  const [emailInput, setEmailInput] = useState(profile?.email || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const sheetBottomPadding = useSafeSheetPadding(24);

  useEffect(() => {
    if (profile?.full_name) {
      setNameInput(profile.full_name);
    }
    setPhoneInput(isValidThaiPhone(profile?.phone) ? normalizeThaiPhone(profile?.phone) : '');
    setEmailInput(profile?.email || '');
  }, [profile?.full_name, profile?.phone, profile?.email]);

  const openSettingsModal = () => {
    setNameInput(profile?.full_name || '');
    setPhoneInput(isValidThaiPhone(profile?.phone) ? normalizeThaiPhone(profile?.phone) : '');
    setEmailInput(profile?.email || '');
    setActiveModal('settings');
  };

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loadingAddresses, setLoadingAddresses] = useState(false);

  const [formModalVisible, setFormModalVisible] = useState(false);
  const [editingAddr, setEditingAddr] = useState<Address | null>(null);
  const [formLabel, setFormLabel] = useState('บ้าน / ที่พัก');
  const [formAddressText, setFormAddressText] = useState('');
  const [formDetail, setFormDetail] = useState('');
  const [formLat, setFormLat] = useState<number>(userCoords.lat);
  const [formLng, setFormLng] = useState<number>(userCoords.lng);
  const [formPinConfirmed, setFormPinConfirmed] = useState<boolean>(false);
  const [formIsDefault, setFormIsDefault] = useState<boolean>(true);
  const [formMapSyncVersion, setFormMapSyncVersion] = useState<number>(0);
  const [refreshingFormGps, setRefreshingFormGps] = useState<boolean>(false);
  const [formGpsAccuracy, setFormGpsAccuracy] = useState<number | null>(userGpsAccuracy);
  const [savingAddress, setSavingAddress] = useState(false);
  const formPinTouchedRef = useRef<boolean>(false);
  const formAddressManuallyEditedRef = useRef<boolean>(false);

  const [coinSummary, setCoinSummary] = useState<DumriCoinSummary>({
    coins: 0,
    maxSystemCoins: 1_000_000,
    totalEligibleOrders: 0,
    currentCycleOrders: 0,
    ordersNeededForNextCoin: 10,
    progressPercent: 0,
    minOrderAmount: 200,
    ordersPerCoin: 10,
    policyNotice: '',
  });

  useEffect(() => {
    loadAddresses();
    DumriCoinService.getCoinSummary(profile?.id).then(setCoinSummary);
  }, [profile?.id]);

  const loadAddresses = async () => {
    try {
      setLoadingAddresses(true);
      const list = await getUserAddresses();
      setAddresses(list);
    } catch {} finally {
      setLoadingAddresses(false);
    }
  };

  const handleOpenAdd = () => {
    setEditingAddr(null);
    setFormLabel('บ้าน / ที่พัก');
    setFormAddressText(userLocationName && !userLocationName.includes('กำลังจับ') ? userLocationName : '');
    setFormDetail('');
    setFormLat(userCoords.lat);
    setFormLng(userCoords.lng);
    setFormPinConfirmed(false);
    setFormMapSyncVersion((v) => v + 1);
    formPinTouchedRef.current = false;
    formAddressManuallyEditedRef.current = false;
    setFormModalVisible(true);
  };

  const handleOpenEdit = (addr: Address) => {
    setEditingAddr(addr);
    setFormLabel(addr.label || 'บ้าน / ที่พัก');
    setFormAddressText(addr.address_text || '');
    setFormDetail(addr.detail || '');
    setFormLat(Number(addr.lat) || userCoords.lat);
    setFormLng(Number(addr.lng) || userCoords.lng);
    setFormPinConfirmed(true);
    setFormMapSyncVersion((v) => v + 1);
    formPinTouchedRef.current = false;
    formAddressManuallyEditedRef.current = false;
    setFormModalVisible(true);
  };

  const handleRefreshFormGps = async () => {
    try {
      setRefreshingFormGps(true);
      const fresh = await getFreshDeviceGps();
      if (fresh) {
        setFormLat(fresh.coords.lat);
        setFormLng(fresh.coords.lng);
        setFormPinConfirmed(false);
        setFormGpsAccuracy(fresh.accuracy ?? null);
        setFormMapSyncVersion((v) => v + 1);
        formPinTouchedRef.current = false;
        const addrName = await reverseGeocodeThai(fresh.coords.lat, fresh.coords.lng);
        if (!formAddressManuallyEditedRef.current) {
          setFormAddressText(addrName);
        }
      }
    } catch {
      showAlert('แจ้งเตือน', 'ไม่สามารถเชื่อมต่อสัญญาณ GPS ได้ในขณะนี้');
    } finally {
      setRefreshingFormGps(false);
    }
  };

  const handleSaveForm = async () => {
    if (!formAddressText.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุที่อยู่สำหรับจัดส่ง');
      return;
    }

    try {
      setSavingAddress(true);
      if (editingAddr) {
        await updateUserAddress(editingAddr.id, {
          label: formLabel.trim() || 'บ้าน / ที่พัก',
          address_text: formAddressText.trim(),
          detail: formDetail.trim() || null,
          contact_name: profile?.full_name || 'ลูกค้า Dumri',
          contact_phone: profile?.phone || '',
          lat: formLat,
          lng: formLng,
          is_default: editingAddr.is_default,
        });
      } else {
        await saveAddress({
          label: formLabel.trim() || 'บ้าน / ที่พัก',
          address_text: formAddressText.trim(),
          detail: formDetail.trim() || null,
          contact_name: profile?.full_name || 'ลูกค้า Dumri',
          contact_phone: profile?.phone || '',
          lat: formLat,
          lng: formLng,
          is_default: addresses.length === 0,
        });
      }
      setFormModalVisible(false);
      await loadAddresses();
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message);
    } finally {
      setSavingAddress(false);
    }
  };

  const handleDeleteAddress = async (id: number) => {
    try {
      await deleteUserAddress(id);
      await loadAddresses();
    } catch {}
  };

  const handleSignOut = async () => {
    await signOut();
    router.replace('/(auth)/login');
  };

  const handlePickFromGallery = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปโปรไฟล์');
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
        base64: true,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        let finalAvatarUrl = asset.uri;
        if (profile?.id) {
          const uploaded = await StorageUploadService.uploadAvatar(
            profile.id,
            asset.uri,
            asset.base64
          );
          finalAvatarUrl = uploaded.url;
        }
        await updateProfile({ avatar_url: finalAvatarUrl });
        setAvatarPickerVisible(false);
        showAlert('สำเร็จ', 'อัปโหลดและอัปเดตรูปภาพโปรไฟล์ขึ้นระบบเรียบร้อยแล้ว');
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handleTakePhoto = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== 'granted') {
          showAlert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงกล้องเพื่อถ่ายรูปโปรไฟล์');
          return;
        }
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
        base64: true,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        let finalAvatarUrl = asset.uri;
        if (profile?.id) {
          const uploaded = await StorageUploadService.uploadAvatar(
            profile.id,
            asset.uri,
            asset.base64
          );
          finalAvatarUrl = uploaded.url;
        }
        await updateProfile({ avatar_url: finalAvatarUrl });
        setAvatarPickerVisible(false);
        showAlert('สำเร็จ', 'อัปโหลดและอัปเดตรูปภาพโปรไฟล์ขึ้นระบบเรียบร้อยแล้ว');
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถถ่ายรูปได้');
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      await updateProfile({ avatar_url: '' });
      setAvatarPickerVisible(false);
      showAlert('สำเร็จ', 'เปลี่ยนกลับเป็นรูปไอคอนคนเรียบร้อยแล้ว');
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถลบรูปภาพได้');
    }
  };

  const handleSaveProfileSettings = async () => {
    const cleanName = nameInput.trim();
    const rawPhone = phoneInput.trim();
    const cleanEmail = emailInput.trim().toLowerCase();

    if (!cleanName) {
      showAlert('แจ้งเตือน', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }

    if (rawPhone || isValidThaiPhone(profile?.phone)) {
      if (!isValidThaiPhone(rawPhone)) {
        showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์ไทยให้ถูกต้อง (9-10 หลัก เช่น 0812345678)');
        return;
      }
    }

    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'รูปแบบอีเมลไม่ถูกต้อง');
      return;
    }

    try {
      setSavingProfile(true);
      await updateProfile({
        full_name: cleanName,
        ...(rawPhone ? { phone: normalizeThaiPhone(rawPhone) } : {}),
        email: cleanEmail,
      });
      showAlert('สำเร็จ', 'บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว');
      setActiveModal(null);
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถบันทึกข้อมูลได้');
    } finally {
      setSavingProfile(false);
    }
  };

  const hasValidPhone = isValidThaiPhone(profile?.phone);
  const displayPhone = formatThaiPhoneDisplay(profile?.phone);

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Profile Header */}
        <View style={styles.profileHeaderRow}>
          <TouchableOpacity
            style={styles.avatarWrapper}
            onPress={() => setAvatarPickerVisible(true)}
            activeOpacity={0.8}
          >
            {profile?.avatar_url ? (
              <Image source={{ uri: profile.avatar_url }} style={styles.avatarImage} />
            ) : (
              <View style={styles.avatarCircle}>
                <CleanLineIcon name="user" size={32} color="#9CA3AF" />
              </View>
            )}
            <View style={styles.avatarCameraBadge}>
              <CleanLineIcon name="camera" size={12} color="#FFFFFF" />
            </View>
          </TouchableOpacity>

          <View style={styles.userInfoMiddle}>
            <Text style={styles.userNameText} numberOfLines={1}>
              {profile?.full_name || 'ผู้ใช้งาน DUMRI'}
            </Text>
            {hasValidPhone ? (
              <Text style={styles.userPhoneText}>{displayPhone}</Text>
            ) : (
              <TouchableOpacity
                style={styles.missingPhonePill}
                onPress={openSettingsModal}
                activeOpacity={0.8}
              >
                <Text style={styles.missingPhonePillText}>⚠️ ยังไม่ได้ระบุเบอร์โทร • แตะเพื่อเพิ่ม</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={() => setAvatarPickerVisible(true)}
              style={styles.changePhotoTextBtn}
            >
              <Text style={styles.changePhotoText}>📷 เพิ่ม/เปลี่ยนรูปภาพ</Text>
            </TouchableOpacity>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <SosHeaderButton compact />
            <TouchableOpacity
              style={styles.gearBtn}
              onPress={openSettingsModal}
              activeOpacity={0.75}
            >
              <CleanLineIcon name="settings" size={22} color="#111827" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Dumri Coins Dark Luxury Card with 3D Coin SVG */}
        <TouchableOpacity
          style={[
            styles.rewardsCard,
            Platform.OS === 'web' &&
              ({
                backgroundImage:
                  'linear-gradient(125deg, #27272A 0%, #18181B 60%, #09090B 100%)',
              } as any),
          ]}
          onPress={() => setActiveModal('rewards')}
          activeOpacity={0.9}
        >
          <View style={styles.rewardsLeft}>
            <View style={styles.rewardsBadgeRow}>
              <View style={styles.crownCircle}>
                <Text style={{ fontSize: 11 }}>🪙</Text>
              </View>
              <Text style={styles.rewardsBrandLabel}>เหรียญดำริ (Dumri Coin)</Text>
            </View>
            <View style={styles.pointsRow}>
              <Text style={styles.pointsBigNumber}>{coinSummary.coins}</Text>
              <Text style={styles.pointsUnitText}>เหรียญ</Text>
            </View>
            <Text style={styles.coinHintText}>
              10 ออเดอร์ (ยอด 200฿+) = 1 เหรียญ • รอบนี้ {coinSummary.currentCycleOrders}/10
            </Text>
          </View>

          <View style={styles.rewardsRight}>
            <DumriCoin3DSvg size={56} />
            <CleanLineIcon name="chevron-right" size={18} color="#64748B" />
          </View>
        </TouchableOpacity>

        {/* Menu List Items */}
        <View style={styles.menuListContainer}>
          {(communityEnabled || sosEnabled) && (
            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => router.push('/community-profile' as any)}
              activeOpacity={0.75}
            >
              <View style={[styles.menuIconWrap, { backgroundColor: '#FEF9C3' }]}>
                <CleanLineIcon name="user" size={20} color="#854D0E" />
              </View>
              <Text style={styles.menuLabel}>โปรไฟล์ช่างประจำถิ่น / อาสาสมัครกู้ชีพ</Text>
              <CleanLineIcon name="chevron-right" size={18} color="#374151" />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => router.push('/(customer)/orders')}
            activeOpacity={0.75}
          >
            <View style={styles.menuIconWrap}>
              <CleanLineIcon name="orders" size={20} color="#111827" />
            </View>
            <Text style={styles.menuLabel}>ประวัติคำสั่งซื้อของฉัน</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveModal('addresses')}
            activeOpacity={0.75}
          >
            <View style={styles.menuIconWrap}>
              <CleanLineIcon name="pin" size={20} color="#111827" />
            </View>
            <Text style={styles.menuLabel}>ที่อยู่จัดส่งของฉัน</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveModal('payments')}
            activeOpacity={0.75}
          >
            <View style={styles.menuIconWrap}>
              <CleanLineIcon name="card" size={20} color="#111827" />
            </View>
            <Text style={styles.menuLabel}>ช่องทางการชำระเงิน</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => router.push('/(customer)/support')}
            activeOpacity={0.75}
          >
            <View style={styles.menuIconWrap}>
              <CleanLineIcon name="help" size={20} color="#111827" />
            </View>
            <Text style={styles.menuLabel}>ศูนย์ช่วยเหลือและติดต่อเรา</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={openSettingsModal}
            activeOpacity={0.75}
          >
            <View style={styles.menuIconWrap}>
              <CleanLineIcon name="settings" size={20} color="#111827" />
            </View>
            <Text style={styles.menuLabel}>ตั้งค่าบัญชีผู้ใช้งาน</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>
        </View>

        {/* Sign Out Button */}
        <TouchableOpacity
          style={styles.signOutButton}
          onPress={handleSignOut}
          activeOpacity={0.85}
        >
          <Text style={styles.signOutButtonText}>ออกจากระบบ</Text>
        </TouchableOpacity>

        {/* Danger Zone: Permanently Delete Customer Account (PDPA & Google Play) */}
        <TouchableOpacity
          style={{
            marginTop: 10,
            marginBottom: 20,
            backgroundColor: '#FFF5F5',
            borderWidth: 1,
            borderColor: '#FECACA',
            borderRadius: 12,
            paddingVertical: 12,
            alignItems: 'center',
          }}
          onPress={() => setActiveModal('delete_account' as any)}
          activeOpacity={0.8}
        >
          <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#DC2626' }}>
            🗑️ ลบบัญชีผู้ใช้ถาวร
          </Text>
        </TouchableOpacity>
      </ScrollView>

      {/* My Addresses Modal */}
      <Modal
        visible={activeModal === 'addresses'}
        transparent
        animationType="slide"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>ที่อยู่จัดส่งของฉัน</Text>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {loadingAddresses ? (
              <ActivityIndicator color="#FACC15" style={{ marginVertical: 20 }} />
            ) : (
              <ScrollView style={{ maxHeight: 320 }}>
                {addresses.map((addr) => (
                  <View key={addr.id} style={styles.addressCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.addressLabel}>{addr.label}</Text>
                      <Text style={styles.addressText}>{addr.address_text}</Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <TouchableOpacity onPress={() => handleOpenEdit(addr)}>
                        <Text style={styles.editText}>แก้ไข</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDeleteAddress(addr.id)}>
                        <Text style={styles.deleteText}>ลบ</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}

            <TouchableOpacity style={styles.yellowModalBtn} onPress={handleOpenAdd}>
              <Text style={styles.yellowModalBtnText}>+ เพิ่มที่อยู่จัดส่งใหม่</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add/Edit Address Form Modal */}
      <Modal
        visible={formModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setFormModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { maxHeight: '92%', paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>
                {editingAddr ? 'แก้ไขที่อยู่จัดส่ง' : 'เพิ่มที่อยู่จัดส่งใหม่'}
              </Text>
              <TouchableOpacity onPress={() => setFormModalVisible(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <TextInput
                style={styles.modalInput}
                placeholder="ชื่อสถานที่ (เช่น บ้าน, ที่ทำงาน)"
                value={formLabel}
                onChangeText={setFormLabel}
              />

              {/* Embedded Live Map Pin Picker */}
              <View style={{ borderRadius: 14, marginVertical: 8 }}>
                <CustomerGoogleMapPinPicker
                  lat={formLat}
                  lng={formLng}
                  addressLabel={formLabel || 'หมุดจัดส่ง'}
                  height={210}
                  isPinConfirmed={formPinConfirmed}
                  syncVersion={formMapSyncVersion}
                  gpsAccuracy={formGpsAccuracy}
                  showConfirmBar={true}
                  isRefreshingGps={refreshingFormGps}
                  confirmButtonLabel="✓ ยืนยันหมุดจัดส่งนี้"
                  refreshGpsLabel="🔄 พิกัด GPS เครื่อง"
                  onPinChange={(coords) => {
                    formPinTouchedRef.current = true;
                    setFormLat(coords.lat);
                    setFormLng(coords.lng);
                    if (coords.addressText && !formAddressManuallyEditedRef.current) {
                      setFormAddressText(coords.addressText);
                    }
                  }}
                  onConfirmPin={(confirmed) => {
                    setFormLat(confirmed.lat);
                    setFormLng(confirmed.lng);
                    setFormPinConfirmed(true);
                    if (confirmed.addressText && !formAddressManuallyEditedRef.current) {
                      setFormAddressText(confirmed.addressText);
                    }
                  }}
                  onRequestGpsRefresh={handleRefreshFormGps}
                />
              </View>

              <TextInput
                style={styles.modalInput}
                placeholder="ที่อยู่โดยละเอียด (บ้านเลขที่, ซอย, ถนน)"
                value={formAddressText}
                onChangeText={(t) => {
                  formAddressManuallyEditedRef.current = true;
                  setFormAddressText(t);
                }}
              />
              <TextInput
                style={styles.modalInput}
                placeholder="จุดสังเกต / อาคาร / ชั้น"
                value={formDetail}
                onChangeText={setFormDetail}
              />

              <TouchableOpacity
                style={[styles.yellowModalBtn, { marginTop: 8 }]}
                onPress={handleSaveForm}
                disabled={savingAddress}
              >
                <Text style={styles.yellowModalBtnText}>
                  {savingAddress ? 'กำลังบันทึก...' : 'บันทึกที่อยู่'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Payment Methods Modal */}
      <Modal
        visible={activeModal === 'payments'}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>ช่องทางการชำระเงิน</Text>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.addressCard}>
              <View style={{ marginRight: 12 }}>
                <CleanLineIcon name="wallet" size={24} color="#111827" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.addressLabel}>พร้อมเพย์ QR (PromptPay อัตโนมัติ)</Text>
                <Text style={styles.addressText}>โอนตรงตามยอดบิล ตรวจสลิปอัตโนมัติใน 1–3 วินาที • ช่องทางหลัก</Text>
              </View>
            </View>

            <View style={styles.addressCard}>
              <View style={{ marginRight: 12 }}>
                <CleanLineIcon name="card" size={24} color="#111827" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.addressLabel}>ชำระเงินสดปลายทาง</Text>
                <Text style={styles.addressText}>งานรับ-ส่งผู้โดยสารไม่จำกัดยอด • ส่งอาหารและส่งของไม่เกิน ฿500</Text>
              </View>
            </View>
          </View>
        </View>
      </Modal>

      {/* Dumri Coins Concept Modal */}
      <Modal
        visible={activeModal === 'rewards'}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { maxHeight: '90%', paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <DumriCoin3DSvg size={26} />
                <Text style={styles.modalTitle}>แนวคิดเหรียญดำริ (Dumri Coin)</Text>
              </View>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Current Balance & 3D Coin Card */}
            <View style={styles.coinBalanceCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View>
                  <Text style={styles.coinBalanceLabel}>เหรียญดำริสะสมของคุณ</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 2 }}>
                    <Text style={styles.coinBalanceNumber}>{coinSummary.coins}</Text>
                    <Text style={styles.coinBalanceUnit}>เหรียญ</Text>
                  </View>
                </View>
                <DumriCoin3DSvg size={52} />
              </View>

              {/* Progress towards next coin */}
              <View style={styles.coinProgressSection}>
                <View style={styles.coinProgressRow}>
                  <Text style={styles.coinProgressText}>
                    สะสมรอบนี้:{' '}
                    <Text style={{ color: '#FACC15', ...makeFontStyle('800') }}>
                      {coinSummary.currentCycleOrders}/10 ออเดอร์
                    </Text>
                  </Text>
                  <Text style={styles.coinProgressSub}>
                    อีก {coinSummary.ordersNeededForNextCoin} ออเดอร์ รับ 1 เหรียญ
                  </Text>
                </View>
                <View style={styles.coinProgressBarTrack}>
                  <View
                    style={[
                      styles.coinProgressBarFill,
                      { width: `${coinSummary.progressPercent}%` },
                    ]}
                  />
                </View>
              </View>
            </View>

            {/* Dumri Coin Accumulation Rules */}
            <View style={styles.coinRulesBox}>
              <Text style={styles.coinRulesTitle}>📋 แนวคิดและเงื่อนไขการสะสมเหรียญดำริ</Text>
              <Text style={styles.coinRuleBullet}>
                • จำกัดจำนวนสูงสุดเพียง <Text style={styles.boldHighlight}>1,000,000 เหรียญ</Text> ทั้งระบบเท่านั้น
              </Text>
              <Text style={styles.coinRuleBullet}>
                • ทุกๆ <Text style={styles.boldHighlight}>10 ออเดอร์</Text> ที่มียอดซื้อตั้งแต่ <Text style={styles.boldHighlight}>200 บาทขึ้นไป</Text> จะได้รับ <Text style={styles.boldHighlight}>1 เหรียญดำริ</Text>
              </Text>
              <Text style={styles.coinRuleBullet}>
                • รวมการใช้งานทุกบริการ ทั้ง <Text style={styles.boldHighlight}>สั่งอาหาร (Food)</Text>, <Text style={styles.boldHighlight}>เรียกรถ (Ride)</Text>, <Text style={styles.boldHighlight}>ซื้อของตลาดสด (Mart)</Text> และ <Text style={styles.boldHighlight}>ส่งพัสดุด่วน (Express)</Text>
              </Text>
            </View>

            {/* Policy Status Notice */}
            <View style={styles.coinPolicyNoticeBox}>
              <Text style={styles.coinPolicyNoticeTitle}>🪙 สิทธิพิเศษของผู้ถือเหรียญดำริ</Text>
              <Text style={styles.coinPolicyNoticeText}>
                ใช้เป็นส่วนลดแลกเปลี่ยนค่าส่งและค่าอาหาร พร้อมรับสิทธิพิเศษสำหรับสมาชิกผู้ถือเหรียญตามที่แพลตฟอร์มกำหนด และเมื่อเหรียญออกครบ 1,000,000 เหรียญทั้งระบบ จะมีการประกาศสิทธิประโยชน์เพิ่มเติมอีกครั้ง
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.yellowModalBtn, { marginTop: 14 }]}
              onPress={() => setActiveModal(null)}
              activeOpacity={0.85}
            >
              <Text style={styles.yellowModalBtnText}>รับทราบแนวคิดเหรียญดำริ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Settings Modal */}
      <Modal
        visible={activeModal === 'settings'}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveModal(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={[styles.modalSheet, { maxHeight: '90%', paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>ตั้งค่าบัญชีผู้ใช้งาน</Text>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Profile Avatar Edit Section */}
              <View style={styles.settingsAvatarSection}>
                <TouchableOpacity
                  style={styles.settingsAvatarWrapper}
                  onPress={() => setAvatarPickerVisible(true)}
                  activeOpacity={0.8}
                >
                  {profile?.avatar_url ? (
                    <Image source={{ uri: profile.avatar_url }} style={styles.settingsAvatarImg} />
                  ) : (
                    <View style={[styles.avatarCircle, { width: 84, height: 84, borderRadius: 42, marginRight: 0 }]}>
                      <CleanLineIcon name="user" size={44} color="#9CA3AF" />
                    </View>
                  )}
                  <View style={styles.settingsCameraBadge}>
                    <CleanLineIcon name="camera" size={15} color="#FFFFFF" />
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.settingsUploadBtn}
                  onPress={() => setAvatarPickerVisible(true)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.settingsUploadBtnText}>📷 เปลี่ยนรูปภาพโปรไฟล์</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.addressCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.addressLabel}>ชื่อ-นามสกุล *</Text>
                  <TextInput
                    style={styles.nameTextInput}
                    value={nameInput}
                    onChangeText={setNameInput}
                    placeholder="ระบุชื่อ-นามสกุลของคุณ"
                    placeholderTextColor="#9CA3AF"
                  />
                </View>
              </View>

              <View style={styles.addressCard}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <Text style={[styles.addressLabel, { marginBottom: 0 }]}>เบอร์โทรศัพท์</Text>
                    <View style={hasValidPhone ? styles.phoneStatusBadgeOk : styles.phoneStatusBadgeWarn}>
                      <Text style={hasValidPhone ? styles.phoneStatusBadgeTextOk : styles.phoneStatusBadgeTextWarn}>
                        {hasValidPhone ? '✓ บันทึกแล้ว' : 'ยังไม่ได้ระบุ'}
                      </Text>
                    </View>
                  </View>
                  <TextInput
                    style={styles.nameTextInput}
                    value={phoneInput}
                    onChangeText={setPhoneInput}
                    keyboardType="phone-pad"
                    maxLength={12}
                    placeholder="กรอกเบอร์มือถือ 10 หลัก (เช่น 0812345678)"
                    placeholderTextColor="#9CA3AF"
                  />
                </View>
              </View>

              <View style={styles.addressCard}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.addressLabel, { marginBottom: 6 }]}>อีเมล (ไม่บังคับ)</Text>
                  <TextInput
                    style={styles.nameTextInput}
                    value={emailInput}
                    onChangeText={setEmailInput}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    placeholder="เช่น example@gmail.com"
                    placeholderTextColor="#9CA3AF"
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.yellowModalBtn, { marginBottom: 10 }]}
                onPress={handleSaveProfileSettings}
                disabled={savingProfile}
                activeOpacity={0.85}
              >
                {savingProfile ? (
                  <ActivityIndicator size="small" color="#111827" />
                ) : (
                  <Text style={styles.yellowModalBtnText}>💾 บันทึกข้อมูลส่วนตัว</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.yellowModalBtn, { backgroundColor: '#FEE2E2', marginBottom: 8 }]}
                onPress={() => {
                  setActiveModal(null);
                  handleSignOut();
                }}
              >
                <Text style={[styles.yellowModalBtnText, { color: '#991B1B' }]}>
                  ออกจากระบบ
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.yellowModalBtn,
                  { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FCA5A5' },
                ]}
                onPress={() => setActiveModal('delete_account' as any)}
              >
                <Text style={[styles.yellowModalBtnText, { color: '#DC2626' }]}>
                  🗑️ ลบบัญชีผู้ใช้ถาวร
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Unified PDPA Account Deletion Modal */}
      <AccountDeletionModal
        visible={(activeModal as string) === 'delete_account'}
        role="customer"
        accountLabel={profile?.full_name || profile?.phone || 'บัญชีลูกค้าของคุณ'}
        onClose={() => setActiveModal(null)}
        onConfirmDelete={async (reason) => {
          if (!profile?.id) {
            showAlert('ไม่พบข้อมูลบัญชี', 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
            return;
          }
          try {
            await AccountDeletionService.deleteCurrentAccount({
              userId: profile.id,
              role: 'customer',
              reason,
            });
            setActiveModal(null);
            await signOut();
            showAlert(
              'ลบบัญชีเรียบร้อยแล้ว',
              'ข้อมูลส่วนตัว ที่อยู่ และบัญชีลูกค้าของคุณถูกลบออกจากระบบ Dumri ถาวรเรียบร้อยแล้วครับ'
            );
            router.replace('/(auth)/login');
          } catch (err: any) {
            showAlert('ไม่สามารถลบบัญชีได้', err?.message || 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง');
          }
        }}
      />

      {/* Modal: เลือกรูปภาพ / ถ่ายรูปโปรไฟล์ */}
      <Modal
        visible={avatarPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAvatarPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { maxHeight: '88%', paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>เลือกรูปภาพโปรไฟล์</Text>
              <TouchableOpacity onPress={() => setAvatarPickerVisible(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Current avatar preview */}
            <View style={{ alignItems: 'center', marginVertical: 14 }}>
              {profile?.avatar_url ? (
                <Image source={{ uri: profile.avatar_url }} style={styles.previewAvatarLarge} />
              ) : (
                <View style={[styles.avatarCircle, { width: 90, height: 90, borderRadius: 45, marginRight: 0 }]}>
                  <CleanLineIcon name="user" size={48} color="#9CA3AF" />
                </View>
              )}
              <Text style={{ fontSize: 13, color: '#6B7280', marginTop: 8, ...makeFontStyle('500') }}>
                รูปภาพที่ใช้แสดงในระบบ Dumri
              </Text>
            </View>

            {/* Action Buttons: Camera & Gallery */}
            <View style={{ gap: 10, marginVertical: 6 }}>
              <TouchableOpacity
                style={styles.pickerActionBtn}
                onPress={handleTakePhoto}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 24 }}>📸</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickerActionTitle}>ถ่ายรูปด้วยกล้อง</Text>
                  <Text style={styles.pickerActionSub}>เปิดกล้องเพื่อถ่ายภาพหน้าตรงของคุณทันที</Text>
                </View>
                <CleanLineIcon name="chevron-right" size={18} color="#9CA3AF" />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.pickerActionBtn}
                onPress={handlePickFromGallery}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 24 }}>🖼️</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickerActionTitle}>เลือกจากคลังรูปภาพ</Text>
                  <Text style={styles.pickerActionSub}>เลือกรูปถ่ายจากอัลบั้มในอุปกรณ์ของคุณ</Text>
                </View>
                <CleanLineIcon name="chevron-right" size={18} color="#9CA3AF" />
              </TouchableOpacity>

              {Boolean(profile?.avatar_url) && (
                <TouchableOpacity
                  style={[styles.pickerActionBtn, { borderColor: '#FEE2E2', backgroundColor: '#FEF2F2' }]}
                  onPress={handleRemoveAvatar}
                  activeOpacity={0.8}
                >
                  <Text style={{ fontSize: 24 }}>👤</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.pickerActionTitle, { color: '#DC2626' }]}>ใช้รูปไอคอนคนเริ่มต้น</Text>
                    <Text style={styles.pickerActionSub}>นำรูปภาพออก และเปลี่ยนกลับเป็นไอคอนคน</Text>
                  </View>
                  <CleanLineIcon name="trash" size={18} color="#DC2626" />
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              style={[styles.yellowModalBtn, { backgroundColor: '#F3F4F6', marginTop: 16 }]}
              onPress={() => setAvatarPickerVisible(false)}
            >
              <Text style={[styles.yellowModalBtnText, { color: '#4B5563' }]}>
                ปิดหน้าต่าง
              </Text>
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
    backgroundColor: '#FFFFFF',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 22,
    paddingTop: Platform.OS === 'web' ? 20 : 14,
    paddingBottom: 100,
  },
  profileHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 22,
  },
  avatarWrapper: {
    position: 'relative',
    marginRight: 16,
  },
  avatarImage: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: '#FACC15',
    backgroundColor: '#F3F4F6',
  },
  avatarCameraBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    backgroundColor: '#F59E0B',
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  changePhotoTextBtn: {
    marginTop: 3,
  },
  changePhotoText: {
    fontSize: 12,
    color: '#D97706',
    ...makeFontStyle('700'),
  },
  settingsAvatarSection: {
    alignItems: 'center',
    marginBottom: 16,
    paddingVertical: 4,
  },
  settingsAvatarWrapper: {
    position: 'relative',
    marginBottom: 10,
  },
  settingsAvatarImg: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 2.5,
    borderColor: '#FACC15',
    backgroundColor: '#F3F4F6',
  },
  settingsCameraBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    backgroundColor: '#F59E0B',
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  settingsUploadBtn: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  settingsUploadBtnText: {
    fontSize: 13,
    color: '#B45309',
    ...makeFontStyle('700'),
  },
  nameTextInput: {
    fontSize: 15,
    color: '#111827',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
    ...makeFontStyle('600'),
  },
  missingPhonePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 2,
    marginBottom: 4,
  },
  missingPhonePillText: {
    fontSize: 12,
    color: '#B45309',
    ...makeFontStyle('700'),
  },
  phoneStatusBadgeOk: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  phoneStatusBadgeTextOk: {
    fontSize: 11.5,
    color: '#15803D',
    ...makeFontStyle('700'),
  },
  phoneStatusBadgeWarn: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  phoneStatusBadgeTextWarn: {
    fontSize: 11.5,
    color: '#B45309',
    ...makeFontStyle('700'),
  },
  previewAvatarLarge: {
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 3,
    borderColor: '#FACC15',
    backgroundColor: '#F3F4F6',
  },
  pickerActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 12,
  },
  pickerActionTitle: {
    fontSize: 14.5,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  pickerActionSub: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
    ...makeFontStyle('400'),
  },
  modalSectionTitle: {
    fontSize: 13.5,
    color: '#374151',
    marginBottom: 10,
    ...makeFontStyle('700'),
  },

  avatarCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  userInfoMiddle: {
    flex: 1,
  },
  userNameText: {
    fontSize: 20,
    color: '#111827',
    marginBottom: 3,
    ...makeFontStyle('800'),
  },
  userPhoneText: {
    fontSize: 13.5,
    color: '#6B7280',
    ...makeFontStyle('500'),
  },
  gearBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rewardsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#27272A',
    borderRadius: 20,
    paddingHorizontal: 22,
    paddingVertical: 18,
    marginBottom: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 5,
  },
  rewardsLeft: {
    flex: 1,
  },
  rewardsBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 7,
  },
  crownCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rewardsBrandLabel: {
    fontSize: 13.5,
    color: '#FDE047',
    ...makeFontStyle('700'),
  },
  pointsRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  pointsBigNumber: {
    fontSize: 30,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  pointsUnitText: {
    fontSize: 16,
    color: '#D4D4D8',
    ...makeFontStyle('600'),
  },
  coinHintText: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 4,
    ...makeFontStyle('500'),
  },
  rewardsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  menuListContainer: {
    marginTop: 4,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  menuIconWrap: {
    width: 36,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  menuLabel: {
    flex: 1,
    fontSize: 15.5,
    color: '#111827',
    ...makeFontStyle('600'),
  },
  signOutButton: {
    marginTop: 28,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
  },
  signOutButtonText: {
    fontSize: 14,
    color: '#EF4444',
    ...makeFontStyle('700'),
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  modalCloseText: {
    fontSize: 18,
    color: '#6B7280',
    padding: 4,
  },
  addressCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 10,
  },
  addressLabel: {
    fontSize: 14.5,
    color: '#111827',
    marginBottom: 2,
    ...makeFontStyle('800'),
  },
  addressText: {
    fontSize: 13,
    color: '#6B7280',
  },
  editText: {
    fontSize: 13,
    color: '#D97706',
    ...makeFontStyle('700'),
  },
  deleteText: {
    fontSize: 13,
    color: '#EF4444',
    ...makeFontStyle('700'),
  },
  yellowModalBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 14,
    borderRadius: 24,
    alignItems: 'center',
    marginTop: 8,
  },
  yellowModalBtnText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  modalInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
    marginBottom: 10,
  },
  // Dumri Coin Modal Styles
  coinBalanceCard: {
    backgroundColor: '#18181B',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  coinBalanceLabel: {
    fontSize: 12.5,
    color: '#A1A1AA',
    ...makeFontStyle('600'),
  },
  coinBalanceNumber: {
    fontSize: 32,
    color: '#FACC15',
    ...makeFontStyle('900'),
  },
  coinBalanceUnit: {
    fontSize: 15,
    color: '#E4E4E7',
    ...makeFontStyle('600'),
  },
  coinProgressSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  coinProgressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  coinProgressText: {
    fontSize: 12.5,
    color: '#E4E4E7',
    ...makeFontStyle('500'),
  },
  coinProgressSub: {
    fontSize: 11.5,
    color: '#FACC15',
    ...makeFontStyle('700'),
  },
  coinProgressBarTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#27272A',
    overflow: 'hidden',
  },
  coinProgressBarFill: {
    height: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 4,
  },
  coinRulesBox: {
    backgroundColor: '#FEF9C3',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  coinRulesTitle: {
    fontSize: 13.5,
    color: '#854D0E',
    marginBottom: 6,
    ...makeFontStyle('800'),
  },
  coinRuleBullet: {
    fontSize: 12.5,
    color: '#713F12',
    lineHeight: 18,
    marginBottom: 4,
    ...makeFontStyle('500'),
  },
  coinPolicyNoticeBox: {
    backgroundColor: '#F3F4F6',
    borderRadius: 14,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  coinPolicyNoticeTitle: {
    fontSize: 13.5,
    color: '#374151',
    marginBottom: 4,
    ...makeFontStyle('800'),
  },
  coinPolicyNoticeText: {
    fontSize: 12,
    color: '#4B5563',
    lineHeight: 18,
    ...makeFontStyle('400'),
  },
  boldHighlight: {
    ...makeFontStyle('800'),
  },
});
