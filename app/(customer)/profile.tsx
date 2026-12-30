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
import { GoldOdometerCounter } from '../../src/components/DumriNumberMotions';
import { BankLogo } from '../../src/components/BankLogo';
import { CustomerGoogleMapPinPicker } from '../../src/components/CustomerGoogleMapPinPicker';
import {
  DumriCoinService,
  type DumriCoinSummary,
  type DumriCoinLedgerEntry,
} from '../../src/services/dumriCoinService';
import { useUserLocation, getFreshDeviceGps, reverseGeocodeThai } from '../../src/utils/userLocation';
import { showAlert } from '../../src/utils/alert';
import { switchModalSafely } from '../../src/utils/modalTransition';
import { getNameInitials, IMAGE_UPLOAD_SPECS } from '../../src/utils/imageCompression';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { AccountDeletionService } from '../../src/services/accountDeletionService';
import { AccountDeletionModal } from '../../src/components/AccountDeletionModal';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { formatThaiPhoneDisplay, isValidThaiPhone, normalizeThaiPhone } from '../../src/utils/phoneUtils';
import { SosHeaderButton } from '../../src/components/SosHeaderButton';
import { useFeatureFlag } from '../../src/hooks/useFeatureFlag';
import { useLanguage } from '../../src/context/LanguageContext';
import { LanguageTogglePill } from '../../src/components/LanguageTogglePill';

export default function CustomerProfileScreen() {
  const router = useRouter();
  const { tr } = useLanguage();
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
  const { enabled: rideEnabled } = useFeatureFlag('RIDE_SERVICE_ENABLED', {
    addressText: userLocationName,
    lat: userCoords?.lat,
    lng: userCoords?.lng,
  });
  const [activeModal, setActiveModal] = useState<'addresses' | 'payments' | 'settings' | 'rewards' | null>(null);

  const [nameInput, setNameInput] = useState(profile?.full_name || '');
  const [phoneInput, setPhoneInput] = useState(
    isValidThaiPhone(profile?.phone) ? normalizeThaiPhone(profile?.phone) : ''
  );
  const [emailInput, setEmailInput] = useState(profile?.email || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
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
    issuedCoins: 0,
    redeemedCoins: 0,
    maxRedemptionBahtPerCoin: 5,
    maxCoinsPerOrder: 2,
    minOrderAmountForRedeem: 100,
    monthlyBudgetCapThb: 3000,
    monthlyBudgetUsedThb: 0,
    monthlyBudgetRemainingThb: 3000,
    monthlyBudgetAlertPct: 80,
    earnGpOrdersOnly: true,
    systemIssuedCoins: null,
    maxSystemCoins: 1_000_000,
    totalEligibleOrders: 0,
    currentCycleOrders: 0,
    ordersNeededForNextCoin: 10,
    progressPercent: 0,
    minOrderAmount: 200,
    ordersPerCoin: 10,
    policyNotice: '',
  });
  const [coinLedger, setCoinLedger] = useState<DumriCoinLedgerEntry[]>([]);
  const [coinLedgerLoading, setCoinLedgerLoading] = useState(false);

  useEffect(() => {
    loadAddresses();
    DumriCoinService.getCoinSummary(profile?.id).then(setCoinSummary);
  }, [profile?.id]);

  // v7.41: refresh ledger-backed balance + history whenever the coin modal opens
  useEffect(() => {
    if (activeModal !== 'rewards') return;
    let alive = true;
    setCoinLedgerLoading(true);
    Promise.all([
      DumriCoinService.getCoinSummary(profile?.id),
      DumriCoinService.getCoinLedger(50),
    ])
      .then(([summary, ledger]) => {
        if (!alive) return;
        setCoinSummary(summary);
        setCoinLedger(ledger);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setCoinLedgerLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeModal, profile?.id]);

  const formatCoinLedgerLabel = (entry: DumriCoinLedgerEntry): string => {
    const n = Math.abs(Number(entry.coins_delta) || 0);
    if (entry.entry_type === 'issue') return tr(`+${n} ได้รับเหรียญ`, `+${n} coin(s) earned`);
    if (entry.entry_type === 'redeem') return tr(`-${n} ใช้เป็นส่วนลด`, `-${n} used as discount`);
    const sign = (Number(entry.coins_delta) || 0) >= 0 ? '+' : '-';
    return tr(`${sign}${n} คืนเหรียญ/ปรับยอด`, `${sign}${n} restored/adjusted`);
  };

  const formatCoinLedgerDate = (iso: string | null): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('th-TH', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  };

  const loadAddresses = async () => {
    try {
      setLoadingAddresses(true);
      const list = await getUserAddresses();
      setAddresses(list);
    } catch {} finally {
      setLoadingAddresses(false);
    }
  };

  const reopenAddressesAfterFormRef = useRef(false);

  const closeFormModal = () => {
    if (reopenAddressesAfterFormRef.current) {
      reopenAddressesAfterFormRef.current = false;
      switchModalSafely(
        () => setFormModalVisible(false),
        () => setActiveModal('addresses')
      );
    } else {
      setFormModalVisible(false);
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
    setFormIsDefault(addresses.length === 0);
    setFormMapSyncVersion((v) => v + 1);
    formPinTouchedRef.current = false;
    formAddressManuallyEditedRef.current = false;
    if (activeModal === 'addresses') {
      reopenAddressesAfterFormRef.current = true;
      switchModalSafely(
        () => setActiveModal(null),
        () => setFormModalVisible(true)
      );
    } else {
      reopenAddressesAfterFormRef.current = false;
      setFormModalVisible(true);
    }
  };

  const handleOpenEdit = (addr: Address) => {
    setEditingAddr(addr);
    setFormLabel(addr.label || 'บ้าน / ที่พัก');
    setFormAddressText(addr.address_text || '');
    setFormDetail(addr.detail || '');
    setFormLat(Number(addr.lat) || userCoords.lat);
    setFormLng(Number(addr.lng) || userCoords.lng);
    setFormPinConfirmed(true);
    setFormIsDefault(Boolean(addr.is_default));
    setFormMapSyncVersion((v) => v + 1);
    formPinTouchedRef.current = false;
    formAddressManuallyEditedRef.current = false;
    if (activeModal === 'addresses') {
      reopenAddressesAfterFormRef.current = true;
      switchModalSafely(
        () => setActiveModal(null),
        () => setFormModalVisible(true)
      );
    } else {
      reopenAddressesAfterFormRef.current = false;
      setFormModalVisible(true);
    }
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
      showAlert(tr('แจ้งเตือน', 'Notice'), tr('ไม่สามารถเชื่อมต่อสัญญาณ GPS ได้ในขณะนี้', 'Unable to connect to GPS signal right now.'));
    } finally {
      setRefreshingFormGps(false);
    }
  };

  const handleSaveForm = async () => {
    if (!formAddressText.trim()) {
      showAlert(tr('ข้อมูลไม่ครบถ้วน', 'Missing Information'), tr('กรุณาระบุที่อยู่สำหรับจัดส่ง', 'Please enter a delivery address.'));
      return;
    }

    try {
      setSavingAddress(true);
      if (editingAddr) {
        await updateUserAddress(editingAddr.id, {
          label: formLabel.trim() || tr('บ้าน / ที่พัก', 'Home / Place'),
          address_text: formAddressText.trim(),
          detail: formDetail.trim() || null,
          contact_name: profile?.full_name || tr('ลูกค้า Dumri', 'DUMRI Customer'),
          contact_phone: profile?.phone || '',
          lat: formLat,
          lng: formLng,
          is_default: formIsDefault || editingAddr.is_default,
        });
        if (formIsDefault && !editingAddr.is_default) {
          await setDefaultUserAddress(editingAddr.id);
        }
      } else {
        const shouldDefault = formIsDefault || addresses.length === 0;
        const created = await saveAddress({
          label: formLabel.trim() || tr('บ้าน / ที่พัก', 'Home / Place'),
          address_text: formAddressText.trim(),
          detail: formDetail.trim() || null,
          contact_name: profile?.full_name || tr('ลูกค้า Dumri', 'DUMRI Customer'),
          contact_phone: profile?.phone || '',
          lat: formLat,
          lng: formLng,
          is_default: shouldDefault,
        });
        if (shouldDefault && created?.id && addresses.length > 0) {
          await setDefaultUserAddress(created.id);
        }
      }
      closeFormModal();
      await loadAddresses();
    } catch (err: any) {
      showAlert(tr('เกิดข้อผิดพลาด', 'Error'), err.message);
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

  const handleSetDefaultAddress = async (addr: Address) => {
    try {
      setLoadingAddresses(true);
      await setDefaultUserAddress(addr.id);
      if (Number.isFinite(Number(addr.lat)) && Number.isFinite(Number(addr.lng))) {
        setManualLocation(addr.address_text, {
          lat: Number(addr.lat),
          lng: Number(addr.lng),
        });
      }
      await loadAddresses();
    } catch (err: any) {
      setLoadingAddresses(false);
      showAlert(
        tr('เกิดข้อผิดพลาด', 'Error'),
        err?.message || tr('ไม่สามารถตั้งเป็นที่อยู่หลักได้', 'Could not set default address.')
      );
    }
  };

  const handleSignOut = async () => {
    await signOut();
    router.replace('/(auth)/login');
  };

  const customerInitials = getNameInitials(profile?.full_name);

  const handlePickAvatar = async () => {
    if (!profile?.id || uploadingAvatar) return;
    try {
      const asset = await pickImageWithSourceChoice({
        title: tr('เปลี่ยนรูปโปรไฟล์', 'Change Profile Photo'),
        message: tr(
          'เลือกรูปจากกล้องหรืออัลบั้ม (บีบอัดอัตโนมัติ ≤ 1 MB)',
          'Choose from camera or gallery (auto-compressed ≤ 1 MB)'
        ),
        aspect: [1, 1],
        allowsEditing: true,
        preset: 'avatar',
        base64: true,
      });
      if (!asset?.uri) return;
      setUploadingAvatar(true);
      const uploaded = await StorageUploadService.uploadAvatar(
        profile.id,
        asset.uri,
        asset.base64,
        profile.avatar_url || null
      );
      await updateProfile({ avatar_url: uploaded.url });
      showAlert(
        tr('สำเร็จ', 'Updated'),
        tr('อัปเดตรูปโปรไฟล์เรียบร้อยแล้ว', 'Your profile photo has been updated.')
      );
    } catch (err: any) {
      showAlert(
        tr('อัปโหลดรูปไม่สำเร็จ', 'Upload Failed'),
        err?.message || tr('ไม่สามารถอัปโหลดรูปโปรไฟล์ได้ กรุณาลองใหม่อีกครั้ง', 'Could not upload profile photo. Please try again.')
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfileSettings = async () => {
    const cleanName = nameInput.trim();
    const rawPhone = phoneInput.trim();
    const cleanEmail = emailInput.trim().toLowerCase();

    if (!cleanName) {
      showAlert(tr('แจ้งเตือน', 'Notice'), tr('กรุณาระบุชื่อ-นามสกุล', 'Please enter your full name.'));
      return;
    }

    if (rawPhone || isValidThaiPhone(profile?.phone)) {
      if (!isValidThaiPhone(rawPhone)) {
        showAlert(tr('ข้อมูลไม่ถูกต้อง', 'Invalid Input'), tr('กรุณาระบุเบอร์โทรศัพท์ไทยให้ถูกต้อง (9-10 หลัก เช่น 0812345678)', 'Please enter a valid 9-10 digit Thai mobile number (e.g. 0812345678).'));
        return;
      }
    }

    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      showAlert(tr('ข้อมูลไม่ถูกต้อง', 'Invalid Input'), tr('รูปแบบอีเมลไม่ถูกต้อง', 'Invalid email address format.'));
      return;
    }

    try {
      setSavingProfile(true);
      await updateProfile({
        full_name: cleanName,
        ...(rawPhone ? { phone: normalizeThaiPhone(rawPhone) } : {}),
        email: cleanEmail,
      });
      showAlert(tr('สำเร็จ', 'Saved'), tr('บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว', 'Your profile details have been updated.'));
      setActiveModal(null);
    } catch (err: any) {
      showAlert(tr('เกิดข้อผิดพลาด', 'Error'), err?.message || tr('ไม่สามารถบันทึกข้อมูลได้', 'Could not save profile details.'));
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
          {/* Customer Profile Photo (tappable to upload) */}
          <TouchableOpacity
            style={styles.avatarWrapper}
            onPress={handlePickAvatar}
            disabled={uploadingAvatar}
            activeOpacity={0.85}
          >
            {profile?.avatar_url ? (
              <Image source={{ uri: profile.avatar_url }} style={styles.avatarImage} />
            ) : (
              <View style={[styles.avatarCircle, styles.initialsAvatarCircle]}>
                <Text style={styles.initialsAvatarText}>{customerInitials}</Text>
              </View>
            )}
            <View style={styles.avatarCameraBadge}>
              {uploadingAvatar ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={{ fontSize: 11 }}>📷</Text>
              )}
            </View>
          </TouchableOpacity>

          <View style={styles.userInfoMiddle}>
            <Text style={styles.userNameText} numberOfLines={1}>
              {profile?.full_name || tr('ผู้ใช้งาน DUMRI', 'DUMRI Customer')}
            </Text>
            {hasValidPhone ? (
              <Text style={styles.userPhoneText}>{displayPhone}</Text>
            ) : (
              <TouchableOpacity
                style={styles.missingPhonePill}
                onPress={openSettingsModal}
                activeOpacity={0.8}
              >
                <Text style={styles.missingPhonePillText}>
                  {tr('⚠️ ยังไม่ได้ระบุเบอร์โทร • แตะเพื่อเพิ่ม', '⚠️ Phone not added • Tap to add')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <SosHeaderButton />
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
              <Text style={styles.rewardsBrandLabel}>
                {tr('เหรียญดำริ (Dumri Coin)', 'DUMRI Coin Rewards')}
              </Text>
            </View>
            <View style={[styles.pointsRow, { alignItems: 'center', gap: 8 }]}>
              <GoldOdometerCounter value={coinSummary.coins} minDigits={3} size="sm" />
              <Text style={styles.pointsUnitText}>{tr('เหรียญ', 'Coins')}</Text>
            </View>
            <Text style={styles.coinHintText}>
              {tr(
                `10 ออเดอร์ (ยอด 200฿+) = 1 เหรียญ • รอบนี้ ${coinSummary.currentCycleOrders}/10`,
                `10 orders (฿200+) = 1 Coin • Cycle ${coinSummary.currentCycleOrders}/10`
              )}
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
              <Text style={styles.menuLabel}>
                {tr('โปรไฟล์ช่างประจำถิ่น / อาสาสมัครกู้ชีพ', 'Local Technician / Volunteer Profile')}
              </Text>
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
            <Text style={styles.menuLabel}>{tr('ประวัติคำสั่งซื้อของฉัน', 'My Order History')}</Text>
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
            <Text style={styles.menuLabel}>{tr('ที่อยู่จัดส่งของฉัน', 'Saved Addresses')}</Text>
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
            <Text style={styles.menuLabel}>{tr('ช่องทางการชำระเงิน', 'Payment Methods')}</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => router.push('/user-guide?app=customer' as any)}
            activeOpacity={0.75}
          >
            <View style={[styles.menuIconWrap, { backgroundColor: '#FEF9C3' }]}>
              <Text style={{ fontSize: 16 }}>📖</Text>
            </View>
            <Text style={styles.menuLabel}>
              {tr('คู่มือการใช้งานแอป (ภาพประกอบ)', 'App Visual User Guide')}
            </Text>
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
            <Text style={styles.menuLabel}>{tr('ศูนย์ช่วยเหลือและติดต่อเรา', 'Help Centre & Support')}</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>

          {/* Language Switcher Row */}
          <View style={styles.menuRow}>
            <View style={[styles.menuIconWrap, { backgroundColor: '#FEF9C3' }]}>
              <Text style={{ fontSize: 16 }}>🌐</Text>
            </View>
            <Text style={styles.menuLabel}>
              {tr('ภาษาของแอป (ภาษา / Language)', 'App Language (ภาษา / Language)')}
            </Text>
            <LanguageTogglePill compact />
          </View>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={openSettingsModal}
            activeOpacity={0.75}
          >
            <View style={styles.menuIconWrap}>
              <CleanLineIcon name="settings" size={20} color="#111827" />
            </View>
            <Text style={styles.menuLabel}>{tr('ตั้งค่าบัญชีผู้ใช้งาน', 'Account Settings')}</Text>
            <CleanLineIcon name="chevron-right" size={18} color="#374151" />
          </TouchableOpacity>
        </View>

        {/* Sign Out Button */}
        <TouchableOpacity
          style={styles.signOutButton}
          onPress={handleSignOut}
          activeOpacity={0.85}
        >
          <Text style={styles.signOutButtonText}>{tr('ออกจากระบบ', 'Sign Out')}</Text>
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
            {tr('🗑️ ลบบัญชีผู้ใช้ถาวร', '🗑️ Delete Account Permanently')}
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
              <Text style={styles.modalTitle}>{tr('ที่อยู่จัดส่งของฉัน', 'My Saved Addresses')}</Text>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {loadingAddresses ? (
              <ActivityIndicator color="#FACC15" style={{ marginVertical: 20 }} />
            ) : (
              <ScrollView style={{ maxHeight: 320 }}>
                {addresses.map((addr) => (
                  <View
                    key={addr.id}
                    style={[
                      styles.addressCard,
                      addr.is_default && {
                        borderColor: '#FACC15',
                        backgroundColor: '#FFFBEB',
                      },
                    ]}
                  >
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={styles.addressLabel}>{addr.label}</Text>
                        {addr.is_default ? (
                          <View
                            style={{
                              backgroundColor: '#FEF08A',
                              borderWidth: 1,
                              borderColor: '#FACC15',
                              borderRadius: 999,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                            }}
                          >
                            <Text style={{ fontSize: 10.5, color: '#854D0E', ...makeFontStyle('800') }}>
                              {tr('✓ ที่อยู่หลัก', '✓ Default')}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.addressText}>{addr.address_text}</Text>
                      {!addr.is_default && (
                        <TouchableOpacity
                          style={{
                            marginTop: 8,
                            alignSelf: 'flex-start',
                            backgroundColor: '#FFFFFF',
                            borderWidth: 1,
                            borderColor: '#CBD5E1',
                            borderRadius: 999,
                            paddingHorizontal: 10,
                            paddingVertical: 4,
                          }}
                          onPress={() => void handleSetDefaultAddress(addr)}
                          activeOpacity={0.8}
                        >
                          <Text style={{ fontSize: 11.5, color: '#0F172A', ...makeFontStyle('700') }}>
                            {tr('⭐ ตั้งเป็นที่อยู่หลัก', '⭐ Set as Default')}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                      <TouchableOpacity onPress={() => handleOpenEdit(addr)}>
                        <Text style={styles.editText}>{tr('แก้ไข', 'Edit')}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          showAlert(
                            tr('ยืนยันลบที่อยู่', 'Confirm Delete Address'),
                            tr(
                              'ต้องการลบที่อยู่นี้ออกจากรายการที่บันทึกไว้ใช่หรือไม่?',
                              'Are you sure you want to delete this saved address?'
                            ),
                            [
                              { text: tr('ยกเลิก', 'Cancel'), style: 'cancel' },
                              {
                                text: tr('ยืนยันลบ', 'Delete'),
                                style: 'destructive',
                                onPress: () => handleDeleteAddress(addr.id),
                              },
                            ]
                          );
                        }}
                      >
                        <Text style={styles.deleteText}>{tr('ลบ', 'Delete')}</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}

            <TouchableOpacity style={styles.yellowModalBtn} onPress={handleOpenAdd}>
              <Text style={styles.yellowModalBtnText}>{tr('+ เพิ่มที่อยู่จัดส่งใหม่', '+ Add New Address')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add/Edit Address Form Modal */}
      <Modal
        visible={formModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeFormModal}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalSheet, { maxHeight: '92%', paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>
                {editingAddr ? tr('แก้ไขที่อยู่จัดส่ง', 'Edit Address') : tr('เพิ่มที่อยู่จัดส่งใหม่', 'Add New Address')}
              </Text>
              <TouchableOpacity onPress={closeFormModal}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <TextInput
                style={styles.modalInput}
                placeholder={tr('ชื่อสถานที่ (เช่น บ้าน, ที่ทำงาน)', 'Label (e.g. Home, Office)')}
                value={formLabel}
                onChangeText={setFormLabel}
              />

              {/* Embedded Live Map Pin Picker */}
              <View style={{ borderRadius: 14, marginVertical: 8 }}>
                <CustomerGoogleMapPinPicker
                  lat={formLat}
                  lng={formLng}
                  addressLabel={formLabel || tr('หมุดจัดส่ง', 'Delivery Pin')}
                  height={210}
                  isPinConfirmed={formPinConfirmed}
                  syncVersion={formMapSyncVersion}
                  gpsAccuracy={formGpsAccuracy}
                  showConfirmBar={true}
                  isRefreshingGps={refreshingFormGps}
                  confirmButtonLabel={tr('✓ ยืนยันหมุดจัดส่งนี้', '✓ Confirm Delivery Pin')}
                  refreshGpsLabel={tr('🔄 พิกัด GPS เครื่อง', '🔄 Device GPS')}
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
                placeholder={tr('ที่อยู่โดยละเอียด (บ้านเลขที่, ซอย, ถนน)', 'Full street address (house no., street)')}
                value={formAddressText}
                onChangeText={(t) => {
                  formAddressManuallyEditedRef.current = true;
                  setFormAddressText(t);
                }}
              />
              <TextInput
                style={styles.modalInput}
                placeholder={tr('จุดสังเกต / อาคาร / ชั้น', 'Landmark / Building / Floor')}
                value={formDetail}
                onChangeText={setFormDetail}
              />

              <TouchableOpacity
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  borderRadius: 12,
                  backgroundColor: formIsDefault ? '#FEF9C3' : '#F8FAFC',
                  borderWidth: 1,
                  borderColor: formIsDefault ? '#FACC15' : '#E2E8F0',
                  marginBottom: 8,
                }}
                onPress={() => setFormIsDefault((prev) => !prev)}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 13.5, color: '#0F172A', ...makeFontStyle('700') }}>
                  {tr('ตั้งเป็นที่อยู่หลัก', 'Set as Default Address')}
                </Text>
                <Text style={{ fontSize: 14, color: formIsDefault ? '#15803D' : '#94A3B8', ...makeFontStyle('800') }}>
                  {formIsDefault ? '✓' : '○'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.yellowModalBtn, { marginTop: 8 }]}
                onPress={handleSaveForm}
                disabled={savingAddress}
              >
                <Text style={styles.yellowModalBtnText}>
                  {savingAddress ? tr('กำลังบันทึก...', 'Saving...') : tr('บันทึกที่อยู่', 'Save Address')}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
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
              <Text style={styles.modalTitle}>{tr('ช่องทางการชำระเงิน', 'Payment Methods')}</Text>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.addressCard}>
              <View style={{ marginRight: 12 }}>
                <BankLogo bankId="PROMPTPAY" size={32} style={{ borderRadius: 16 }} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.addressLabel}>
                  {tr('พร้อมเพย์ QR', 'PromptPay QR')}
                </Text>
                <Text style={styles.addressText}>
                  {tr('สแกนจ่ายตามยอดจริง ตรวจสลิปอัตโนมัติ', 'Auto-verified exact transfer')}
                </Text>
              </View>
            </View>

            <View style={styles.addressCard}>
              <View style={{ marginRight: 12 }}>
                <CleanLineIcon name="card" size={24} color="#111827" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.addressLabel}>{tr('เงินสดปลายทาง', 'Cash on Delivery')}</Text>
                <Text style={styles.addressText}>
                  {rideEnabled
                    ? tr('เรียกรถไม่จำกัดยอด • อาหาร/พัสดุไม่เกิน ฿500', 'Unlimited rides • Food/parcel ≤ ฿500')
                    : tr('อาหารและพัสดุไม่เกิน ฿500', 'Food & parcel ≤ ฿500')}
                </Text>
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
                <Text style={styles.modalTitle}>{tr('แนวคิดเหรียญดำริ (Dumri Coin)', 'DUMRI Coin Rewards')}</Text>
              </View>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Current Balance & 3D Coin Card */}
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            <View style={styles.coinBalanceCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View>
                  <Text style={styles.coinBalanceLabel}>{tr('เหรียญดำริที่ใช้ได้ของคุณ', 'Your spendable DUMRI Coins')}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <GoldOdometerCounter value={coinSummary.coins} minDigits={3} size="md" />
                    <Text style={styles.coinBalanceUnit}>{tr('เหรียญ', 'Coins')}</Text>
                  </View>
                  <View style={{ marginTop: 10 }}>
                    <Text style={[styles.coinBalanceLabel, { color: '#FDE68A', marginBottom: 4 }]}>
                      {tr('เหรียญที่ออกแล้วทั้งระบบ (เพดาน 1,000,000 เหรียญ)', 'Total issued / 1,000,000 system cap')}
                    </Text>
                    <GoldOdometerCounter
                      value={Number(coinSummary.systemIssuedCoins ?? coinSummary.issuedCoins ?? 0)}
                      minDigits={6}
                      size="sm"
                    />
                  </View>
                  <Text style={[styles.coinBalanceLabel, { marginTop: 4 }]}>
                    {tr(
                      `ได้รับทั้งหมด ${coinSummary.issuedCoins} • ใช้ไปแล้ว ${coinSummary.redeemedCoins}`,
                      `Earned ${coinSummary.issuedCoins} • Used ${coinSummary.redeemedCoins}`
                    )}
                  </Text>
                  <Text style={[styles.coinBalanceLabel, { marginTop: 2, color: '#FDE68A' }]}>
                    {tr(
                      `1 เหรียญ ลดได้สูงสุด ฿${coinSummary.maxRedemptionBahtPerCoin} • ใช้ได้สูงสุด ${coinSummary.maxCoinsPerOrder} เหรียญ/บิล (ยอด ≥ ฿${coinSummary.minOrderAmountForRedeem})`,
                      `Up to ฿${coinSummary.maxRedemptionBahtPerCoin}/coin • Max ${coinSummary.maxCoinsPerOrder}/order (min ฿${coinSummary.minOrderAmountForRedeem})`
                    )}
                  </Text>
                  <Text style={[styles.coinBalanceLabel, { marginTop: 2, color: '#FEF08A', fontSize: 10.5 }]}>
                    {tr(
                      `สะสมเฉพาะออเดอร์ร้านค้าที่มี GP (ค่าสินค้า ≥ ฿${coinSummary.minOrderAmount} ไม่รวมค่าส่ง)`,
                      `Earned on GP partner-store orders (subtotal ≥ ฿${coinSummary.minOrderAmount})`
                    )}
                  </Text>
                </View>
                <DumriCoin3DSvg size={52} />
              </View>

              {/* Progress towards next coin */}
              <View style={styles.coinProgressSection}>
                <View style={styles.coinProgressRow}>
                  <Text style={styles.coinProgressText}>
                    {tr('สะสมรอบนี้: ', 'Current cycle: ')}
                    <Text style={{ color: '#FACC15', ...makeFontStyle('800') }}>
                      {tr(`${coinSummary.currentCycleOrders}/10 ออเดอร์`, `${coinSummary.currentCycleOrders}/10 orders`)}
                    </Text>
                  </Text>
                  <Text style={styles.coinProgressSub}>
                    {tr(`อีก ${coinSummary.ordersNeededForNextCoin} ออเดอร์ รับ 1 เหรียญ`, `${coinSummary.ordersNeededForNextCoin} more for 1 Coin`)}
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
                <Text style={[styles.coinBalanceLabel, { marginTop: 8 }]}>
                  {coinSummary.systemIssuedCoins != null
                    ? tr(
                        `เหรียญออกแล้วทั้งระบบ ${coinSummary.systemIssuedCoins.toLocaleString('th-TH')} / ${coinSummary.maxSystemCoins.toLocaleString('th-TH')} เหรียญ`,
                        `System issued ${coinSummary.systemIssuedCoins.toLocaleString('en-US')} / ${coinSummary.maxSystemCoins.toLocaleString('en-US')} coins`
                      )
                    : tr(
                        `จำกัดทั้งระบบ ${coinSummary.maxSystemCoins.toLocaleString('th-TH')} เหรียญ (ยังโหลดยอดรวมทั้งระบบไม่ได้)`,
                        `Capped at ${coinSummary.maxSystemCoins.toLocaleString('en-US')} coins (system total unavailable)`
                      )}
                </Text>
              </View>
            </View>

            {/* v7.41 Coin history (ledger) */}
            <View style={styles.coinPolicyNoticeBox}>
              <Text style={styles.coinPolicyNoticeTitle}>{tr('🧾 ประวัติเหรียญดำริ', '🧾 Coin History')}</Text>
              {coinLedgerLoading ? (
                <ActivityIndicator size="small" color="#CA8A04" style={{ marginVertical: 8 }} />
              ) : coinLedger.length === 0 ? (
                <Text style={styles.coinPolicyNoticeText}>
                  {tr('ยังไม่มีประวัติเหรียญในระบบ', 'No coin history yet')}
                </Text>
              ) : (
                coinLedger.map((entry) => (
                  <View
                    key={String(entry.id)}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingVertical: 6,
                      borderTopWidth: 1,
                      borderTopColor: '#E5E7EB',
                    }}
                  >
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text
                        style={{
                          fontSize: 12.5,
                          color:
                            entry.entry_type === 'issue'
                              ? '#15803D'
                              : entry.entry_type === 'redeem'
                              ? '#B45309'
                              : '#374151',
                          ...makeFontStyle('800'),
                        }}
                      >
                        {formatCoinLedgerLabel(entry)}
                      </Text>
                      {entry.order_no || entry.note ? (
                        <Text style={{ fontSize: 11, color: '#6B7280', ...makeFontStyle('500') }} numberOfLines={1}>
                          {[entry.order_no ? `#${entry.order_no}` : '', entry.note || ''].filter(Boolean).join(' • ')}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={{ fontSize: 11, color: '#6B7280', ...makeFontStyle('500') }}>
                      {formatCoinLedgerDate(entry.created_at)}
                    </Text>
                  </View>
                ))
              )}
            </View>

            {/* Dumri Coin Accumulation Rules */}
            <View style={styles.coinRulesBox}>
              <Text style={styles.coinRulesTitle}>
                {tr('📋 แนวคิดและเงื่อนไขการสะสมเหรียญดำริ', '📋 DUMRI Coin Earning Rules')}
              </Text>
              <Text style={styles.coinRuleBullet}>
                {tr('• จำกัดจำนวนสูงสุดเพียง ', '• Strictly capped at ')}
                <Text style={styles.boldHighlight}>{tr('1,000,000 เหรียญ', '1,000,000 Coins')}</Text>
                {tr(' ทั้งระบบเท่านั้น', ' platform-wide')}
              </Text>
              <Text style={styles.coinRuleBullet}>
                {tr('• ทุกๆ ', '• Every ')}
                <Text style={styles.boldHighlight}>{tr('10 ออเดอร์', '10 orders')}</Text>
                {tr(' ที่มียอดซื้อตั้งแต่ ', ' of at least ')}
                <Text style={styles.boldHighlight}>{tr('200 บาทขึ้นไป', '฿200')}</Text>
                {tr(' จะได้รับ ', ' earns ')}
                <Text style={styles.boldHighlight}>{tr('1 เหรียญดำริ', '1 DUMRI Coin')}</Text>
              </Text>
              <Text style={styles.coinRuleBullet}>
                {tr('• รวมการใช้งานบริการที่เปิดให้บริการในพื้นที่ ทั้ง ', '• Counts across active services: ')}
                <Text style={styles.boldHighlight}>{tr('สั่งอาหาร (Food)', 'Food')}</Text>
                {rideEnabled ? (
                  <>
                    , <Text style={styles.boldHighlight}>{tr('เรียกรถ (Ride)', 'Ride')}</Text>
                  </>
                ) : null}{' '}
                {tr('และ ', '& ')}
                <Text style={styles.boldHighlight}>{tr('ส่งพัสดุด่วน (Express)', 'Express Parcel')}</Text>
              </Text>
            </View>

            {/* Policy Status Notice */}
            <View style={styles.coinPolicyNoticeBox}>
              <Text style={styles.coinPolicyNoticeTitle}>
                {tr('🪙 สิทธิพิเศษของผู้ถือเหรียญดำริ', '🪙 Coin Holder Perks')}
              </Text>
              <Text style={styles.coinPolicyNoticeText}>
                {tr(
                  'ใช้เป็นส่วนลดแลกเปลี่ยนค่าส่งและค่าอาหาร พร้อมรับสิทธิพิเศษสำหรับสมาชิกผู้ถือเหรียญตามที่แพลตฟอร์มกำหนด และเมื่อเหรียญออกครบ 1,000,000 เหรียญทั้งระบบ จะมีการประกาศสิทธิประโยชน์เพิ่มเติมอีกครั้ง',
                  'Redeem Coins for food & delivery discounts and enjoy exclusive member benefits as announced by DUMRI.'
                )}
              </Text>
            </View>
            </ScrollView>

            <TouchableOpacity
              style={[styles.yellowModalBtn, { marginTop: 14 }]}
              onPress={() => setActiveModal(null)}
              activeOpacity={0.85}
            >
              <Text style={styles.yellowModalBtnText}>{tr('รับทราบแนวคิดเหรียญดำริ', 'Got It')}</Text>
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
              <Text style={styles.modalTitle}>{tr('ตั้งค่าบัญชีผู้ใช้งาน', 'Account Settings')}</Text>
              <TouchableOpacity onPress={() => setActiveModal(null)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Profile Photo Upload */}
              <View style={styles.settingsAvatarSection}>
                <TouchableOpacity
                  style={styles.settingsAvatarWrapper}
                  onPress={handlePickAvatar}
                  disabled={uploadingAvatar}
                  activeOpacity={0.85}
                >
                  {profile?.avatar_url ? (
                    <Image source={{ uri: profile.avatar_url }} style={styles.settingsAvatarImg} />
                  ) : (
                    <View
                      style={[
                        styles.avatarCircle,
                        styles.initialsAvatarCircle,
                        { width: 84, height: 84, borderRadius: 42, marginRight: 0 },
                      ]}
                    >
                      <Text style={[styles.initialsAvatarText, { fontSize: 32 }]}>{customerInitials}</Text>
                    </View>
                  )}
                  <View style={styles.settingsCameraBadge}>
                    {uploadingAvatar ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={{ fontSize: 13 }}>📷</Text>
                    )}
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.settingsUploadBtn}
                  onPress={handlePickAvatar}
                  disabled={uploadingAvatar}
                  activeOpacity={0.85}
                >
                  <Text style={styles.settingsUploadBtnText}>
                    {uploadingAvatar
                      ? tr('กำลังอัปโหลด...', 'Uploading...')
                      : tr('📷 เปลี่ยนรูปโปรไฟล์', '📷 Change Photo')}
                  </Text>
                </TouchableOpacity>
                <Text style={{ fontSize: 11.5, color: '#6B7280', marginTop: 6, textAlign: 'center', ...makeFontStyle('500') }}>
                  {tr(
                    IMAGE_UPLOAD_SPECS.avatar.label,
                    '1:1 ratio • 600×600 px recommended (auto-compressed ≤ 1 MB)'
                  )}
                </Text>
              </View>

              <View style={styles.addressCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.addressLabel}>{tr('ชื่อ-นามสกุล *', 'Full Name *')}</Text>
                  <TextInput
                    style={styles.nameTextInput}
                    value={nameInput}
                    onChangeText={setNameInput}
                    placeholder={tr('ระบุชื่อ-นามสกุลของคุณ', 'Enter your full name')}
                    placeholderTextColor="#9CA3AF"
                  />
                </View>
              </View>

              <View style={styles.addressCard}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <Text style={[styles.addressLabel, { marginBottom: 0 }]}>{tr('เบอร์โทรศัพท์', 'Phone Number')}</Text>
                    <View style={hasValidPhone ? styles.phoneStatusBadgeOk : styles.phoneStatusBadgeWarn}>
                      <Text style={hasValidPhone ? styles.phoneStatusBadgeTextOk : styles.phoneStatusBadgeTextWarn}>
                        {hasValidPhone ? tr('✓ บันทึกแล้ว', '✓ Saved') : tr('ยังไม่ได้ระบุ', 'Not set')}
                      </Text>
                    </View>
                  </View>
                  <TextInput
                    style={styles.nameTextInput}
                    value={phoneInput}
                    onChangeText={setPhoneInput}
                    keyboardType="phone-pad"
                    maxLength={12}
                    placeholder={tr('กรอกเบอร์มือถือ 10 หลัก (เช่น 0812345678)', 'Enter 10-digit mobile number (e.g. 0812345678)')}
                    placeholderTextColor="#9CA3AF"
                  />
                </View>
              </View>

              <View style={styles.addressCard}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.addressLabel, { marginBottom: 6 }]}>{tr('อีเมล (ไม่บังคับ)', 'Email (optional)')}</Text>
                  <TextInput
                    style={styles.nameTextInput}
                    value={emailInput}
                    onChangeText={setEmailInput}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    placeholder={tr('เช่น example@gmail.com', 'e.g. example@gmail.com')}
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
                  <Text style={styles.yellowModalBtnText}>{tr('💾 บันทึกข้อมูลส่วนตัว', '💾 Save Changes')}</Text>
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
                  {tr('ออกจากระบบ', 'Sign Out')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.yellowModalBtn,
                  { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FCA5A5' },
                ]}
                onPress={() =>
                  switchModalSafely(
                    () => setActiveModal(null),
                    () => setActiveModal('delete_account' as any)
                  )
                }
              >
                <Text style={[styles.yellowModalBtnText, { color: '#DC2626' }]}>
                  {tr('🗑️ ลบบัญชีผู้ใช้ถาวร', '🗑️ Delete Account Permanently')}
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
        accountLabel={profile?.full_name || profile?.phone || tr('บัญชีลูกค้าของคุณ', 'Your customer account')}
        onClose={() => setActiveModal(null)}
        onConfirmDelete={async (reason) => {
          if (!profile?.id) {
            showAlert(tr('ไม่พบข้อมูลบัญชี', 'Account Not Found'), tr('กรุณาเข้าสู่ระบบใหม่อีกครั้ง', 'Please sign in again.'));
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
              tr('ลบบัญชีเรียบร้อยแล้ว', 'Account Deleted'),
              tr(
                'ข้อมูลส่วนตัว ที่อยู่ และบัญชีลูกค้าของคุณถูกลบออกจากระบบ Dumri ถาวรเรียบร้อยแล้วครับ',
                'Your profile, addresses, and account have been permanently deleted from DUMRI.'
              )
            );
            router.replace('/(auth)/login');
          } catch (err: any) {
            showAlert(
              tr('ไม่สามารถลบบัญชีได้', 'Deletion Failed'),
              err?.message || tr('เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง', 'An error occurred. Please try again.')
            );
          }
        }}
      />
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
  initialsAvatarCircle: {
    backgroundColor: '#0F172A',
    borderWidth: 2,
    borderColor: '#FACC15',
  },
  initialsAvatarText: {
    color: '#FACC15',
    fontSize: 26,
    ...makeFontStyle('900'),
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
