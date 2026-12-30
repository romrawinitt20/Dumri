import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  Platform,
  Image,
  Modal,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import {
  PlatformSettingsService,
  type MerchantEffectiveTierInfo,
} from '../../src/services/platformSettingsService';
import { MerchantStaffService } from '../../src/services/merchantStaffService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import type { MerchantProfileChangeRequest } from '../../src/types/database.types';
import { MerchantPrinterPosModal } from '../../src/components/MerchantPrinterPosModal';
import { ReportIssueModal } from '../../src/components/ReportIssueModal';
import { PartnerHelpGuideModal } from '../../src/components/PartnerHelpGuideModal';
import { AccountDeletionModal } from '../../src/components/AccountDeletionModal';
import { AccountDeletionService } from '../../src/services/accountDeletionService';
import { OrderVoiceAlertService } from '../../src/services/orderVoiceAlertService';
import {
  openAndroidBatteryOptimizationSettings,
  openDeviceAppNotificationSettings,
} from '../../src/services/alertReadinessService';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import {
  MERCHANT_ROLE_LABELS,
  canAccessBranch,
  type MerchantBranch,
  type MerchantStaffMember,
} from '../../src/utils/merchantStaffRbac';
import { makeFontStyle } from '../../src/theme/typography';
import {
  MERCHANT_COLORS,
  MERCHANT_RADIUS,
  MERCHANT_SHADOW,
} from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';
import { switchModalSafely } from '../../src/utils/modalTransition';
import {
  clampMerchantPrepMinutes,
  DEFAULT_MERCHANT_PREP_MIN,
} from '../../src/utils/merchantPrepSla';

type GridItem = {
  id: string;
  label: string;
  icon: TabIconName;
  locked?: boolean;
  onPress: () => void;
};

export default function MerchantSettingsScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const { session, isOwner, isStaff, can, loaded: sessionLoaded, refresh: refreshSession } = useMerchantStaffSession();
  const sheetBottomPad = useSafeSheetPadding(18);
  const [effectiveTier, setEffectiveTier] = useState<MerchantEffectiveTierInfo>(() => {
    const syncS = PlatformSettingsService.getSettingsSync();
    const base = PlatformSettingsService.getMerchantGpTier(0);
    return {
      ...base,
      source: 'monthly_orders',
      merchantFeeAmount:
        syncS.merchant_fee_enabled && syncS.merchant_fee_type !== 'none'
          ? syncS.merchant_flat_fee ?? 2
          : 0,
      tierLadder: [
        {
          tier: 1,
          label: 'ขั้น 1: ร้านใหม่',
          rangeText: `0 - ${(syncS.gp_tier_1_max_orders || 500) - 1} ออเดอร์/เดือน`,
          gpPercent: syncS.gp_tier_1_percent ?? 3,
          isCurrent: true,
        },
        {
          tier: 2,
          label: 'ขั้น 2: ร้านทั่วไป',
          rangeText: `${syncS.gp_tier_1_max_orders || 500} - ${(syncS.gp_tier_2_max_orders || 1000) - 1} ออเดอร์/เดือน`,
          gpPercent: syncS.gp_tier_2_percent ?? 7,
          isCurrent: false,
        },
        {
          tier: 3,
          label: 'ขั้น 3: ร้านยอดนิยม',
          rangeText: `${syncS.gp_tier_2_max_orders || 1000}+ ออเดอร์/เดือน`,
          gpPercent: syncS.gp_tier_3_percent ?? 10,
          isCurrent: false,
        },
      ],
    };
  });
  const merchantId = Number(profile?.id || 0);
  const ownerName = profile?.full_name || 'เจ้าของร้าน';
  const cachedProf = merchantId
    ? MerchantProfileService.getCachedMerchantProfileSync(merchantId)
    : null;
  const mountedMerchantRef = useRef<number>(merchantId);
  mountedMerchantRef.current = merchantId;

  const [loading, setLoading] = useState(true);
  const [platformTierLoaded, setPlatformTierLoaded] = useState(false);
  const [shopName, setShopName] = useState(cachedProf?.profile.shop_name || ownerName);
  const [shopAddress, setShopAddress] = useState(cachedProf?.profile.address_text || '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(
    cachedProf?.avatarUrl || cachedProf?.profile.cover_url || null
  );
  const [branches, setBranches] = useState<MerchantBranch[]>([]);
  const [staffList, setStaffList] = useState<MerchantStaffMember[]>([]);
  const [myChangeRequests, setMyChangeRequests] = useState<MerchantProfileChangeRequest[]>([]);
  const canViewBankChangeRequests = isOwner && can('edit_bank_account');
  const savingOrderSettingsRef = useRef(false);
  const creatingBranchRef = useRef(false);
  const switchingAccountRef = useRef(false);
  const savingPinRef = useRef(false);
  const [savingPin, setSavingPin] = useState(false);

  // Modals
  const [orderSettingsVisible, setOrderSettingsVisible] = useState(false);
  const [autoAccept, setAutoAccept] = useState(() => {
    const raw = (cachedProf?.profile as any)?.auto_accept_orders;
    return typeof raw === 'boolean' ? raw : false;
  });
  const [prepMinInput, setPrepMinInput] = useState(() =>
    String(
      cachedProf?.profile.prep_time_min
        ? clampMerchantPrepMinutes(cachedProf.profile.prep_time_min)
        : DEFAULT_MERCHANT_PREP_MIN
    )
  );
  const [savingOrderSettings, setSavingOrderSettings] = useState(false);

  const [notifModalVisible, setNotifModalVisible] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [testingVoice, setTestingVoice] = useState(false);

  const [printerModalVisible, setPrinterModalVisible] = useState(false);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [helpGuideVisible, setHelpGuideVisible] = useState(false);
  const [requestsModalVisible, setRequestsModalVisible] = useState(false);
  const [policyModalVisible, setPolicyModalVisible] = useState(false);
  const [aboutModalVisible, setAboutModalVisible] = useState(false);

  // Add Branch Modal (Owner only)
  const [addBranchVisible, setAddBranchVisible] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [newBranchPhone, setNewBranchPhone] = useState('');
  const [creatingBranch, setCreatingBranch] = useState(false);

  // Switch Branch Modal
  const [switchBranchVisible, setSwitchBranchVisible] = useState(false);

  // Switch Account (Owner <-> Staff) & Owner PIN Modal
  const [accountModalVisible, setAccountModalVisible] = useState(false);
  const [selectedSwitchTarget, setSelectedSwitchTarget] = useState<'owner' | MerchantStaffMember | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [changingOwnerPin, setChangingOwnerPin] = useState(false);
  const [newOwnerPin, setNewOwnerPin] = useState('');

  // PDPA Account Deletion Modal (Owner ONLY)
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deletingStore, setDeletingStore] = useState(false);

  const loadData = useCallback(async () => {
    if (!merchantId) {
      setPlatformTierLoaded(true);
      setLoading(false);
      return;
    }
    const warm = MerchantProfileService.getCachedMerchantProfileSync(merchantId);
    const fallbackName = warm?.profile.shop_name || ownerName;
    const fallbackAddr = warm?.profile.address_text || '';
    try {
      // Wait for BOTH MerchantProfileService and PlatformSettingsService before showing form
      const [profRes, branchRows, staffRows, savedVoiceOn, resolvedTier] = await Promise.all([
        MerchantProfileService.getMerchantProfile(merchantId),
        MerchantStaffService.getBranches(merchantId, fallbackName, fallbackAddr),
        MerchantStaffService.getStaffList(merchantId),
        OrderVoiceAlertService.isMerchantVoiceEnabled(),
        PlatformSettingsService.resolveMerchantEffectiveTier(merchantId).catch(() => null),
      ]);
      if (mountedMerchantRef.current !== merchantId) return;

      const resolvedName = profRes.profile.shop_name || ownerName;
      const resolvedAddr = profRes.profile.address_text || '';
      setShopName(resolvedName);
      setShopAddress(resolvedAddr);
      setAvatarUrl(profRes.avatarUrl || profRes.profile.cover_url || null);
      setBranches(branchRows);
      setStaffList(staffRows);
      setVoiceEnabled(savedVoiceOn);
      if (resolvedTier) {
        setEffectiveTier(resolvedTier);
      }
      setPlatformTierLoaded(true);

      const curBranch =
        branchRows.find((b) => b.id === session.activeBranchId) || branchRows[0];
      const profilePrep = Number(profRes.profile.prep_time_min || 0);
      const profileAutoAccept = (profRes.profile as any)?.auto_accept_orders;
      if (curBranch) {
        if (curBranch.is_primary) {
          setAutoAccept(
            typeof profileAutoAccept === 'boolean'
              ? profileAutoAccept
              : curBranch.auto_accept_orders
          );
          setPrepMinInput(
            String(
              clampMerchantPrepMinutes(
                profilePrep > 0 ? profilePrep : curBranch.prep_time_min
              )
            )
          );
        } else {
          setAutoAccept(Boolean(curBranch.auto_accept_orders));
          setPrepMinInput(String(clampMerchantPrepMinutes(curBranch.prep_time_min)));
        }
      }
    } catch (e) {
      console.warn('Settings load warning:', e);
    } finally {
      if (mountedMerchantRef.current === merchantId) {
        setPlatformTierLoaded(true);
        setLoading(false);
      }
    }
  }, [merchantId, ownerName, session.activeBranchId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!canViewBankChangeRequests) {
      setMyChangeRequests((prev) => (prev.length === 0 ? prev : []));
    }
  }, [canViewBankChangeRequests]);

  const activeBranch =
    branches.find((b) => b.id === session.activeBranchId) || branches[0] || null;
  const accessibleBranches = branches.filter((b) => canAccessBranch(session, b.id));
  const activeRoleMeta = MERCHANT_ROLE_LABELS[session.role];

  const handleSaveOrderSettings = async () => {
    if (!can('can_toggle_open_hours')) {
      showAlert('ไม่มีสิทธิ์เข้าถึง', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์เปิด-ปิดร้านเท่านั้น');
      return;
    }
    if (!activeBranch || !merchantId || savingOrderSettingsRef.current) return;
    savingOrderSettingsRef.current = true;
    setSavingOrderSettings(true);
    try {
      const parsedMin = clampMerchantPrepMinutes(prepMinInput);
      const updated = await MerchantStaffService.updateBranchOrderSettings(
        merchantId,
        activeBranch.id,
        { auto_accept_orders: autoAccept, prep_time_min: parsedMin }
      );
      if (activeBranch.is_primary) {
        await MerchantProfileService.updateDirectProfile(merchantId, {
          prepTimeMin: parsedMin,
        }).catch(() => {});
      }
      setPrepMinInput(String(parsedMin));
      setBranches(updated);
      setOrderSettingsVisible(false);
      showAlert('บันทึกสำเร็จ', 'อัปเดตตั้งค่าคำสั่งซื้อเรียบร้อยแล้ว');
    } catch (e: any) {
      showAlert('บันทึกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingOrderSettingsRef.current = false;
      setSavingOrderSettings(false);
    }
  };

  const handleCreateBranch = async () => {
    if (!merchantId) return;
    if (!isOwner) {
      showAlert('สงวนสิทธิ์เจ้าของร้าน', 'เฉพาะเจ้าของร้านเท่านั้นที่สามารถเพิ่มสาขาใหม่ได้');
      return;
    }
    if (creatingBranchRef.current) return;
    if (!newBranchName.trim()) {
      showAlert('กรุณากรอกชื่อสาขา', 'เช่น Dum-Ri Coffee (สาขาศรีธาตุ)');
      return;
    }
    creatingBranchRef.current = true;
    setCreatingBranch(true);
    try {
      const created = await MerchantStaffService.createBranch(merchantId, {
        branch_name: newBranchName.trim(),
        address_text: newBranchAddress.trim(),
        phone: newBranchPhone.trim(),
      });
      setBranches((prev) => [...prev, created]);
      setNewBranchName('');
      setNewBranchAddress('');
      setNewBranchPhone('');
      setAddBranchVisible(false);
      showAlert('เพิ่มสาขาสำเร็จ', `สร้างสาขา "${created.branch_name}" เรียบร้อยแล้ว สามารถกำหนดพนักงานประจำสาขาได้ทันที`);
    } catch (e: any) {
      showAlert('เพิ่มสาขาไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      creatingBranchRef.current = false;
      setCreatingBranch(false);
    }
  };

  const handleConfirmAccountSwitch = async () => {
    if (!selectedSwitchTarget || !merchantId || switchingAccountRef.current) return;
    if (pinInput.replace(/\D/g, '').length < 4) {
      showAlert('กรุณากรอกรหัส PIN', 'โปรดกรอกรหัส PIN 4 หลักเพื่อยืนยันตัวตน');
      return;
    }
    switchingAccountRef.current = true;
    setSwitchingAccount(true);
    try {
      if (selectedSwitchTarget === 'owner') {
        await MerchantStaffService.switchBackToOwner(merchantId, pinInput, ownerName);
        showAlert('สลับเป็นเจ้าของร้านแล้ว', 'ปลดล็อกสิทธิ์การจัดการร้านค้าครบเต็มรูปแบบแล้ว');
      } else {
        await MerchantStaffService.switchToStaffByPin(
          merchantId,
          selectedSwitchTarget.id,
          pinInput
        );
        showAlert(
          'สลับเข้าสู่โหมดพนักงานแล้ว',
          `กำลังใช้งานในชื่อ "${selectedSwitchTarget.staff_name}" (${
            MERCHANT_ROLE_LABELS[selectedSwitchTarget.role_preset].title
          }) ระบบล็อกสิทธิ์ตามที่เจ้าของร้านกำหนดเรียบร้อยแล้ว`
        );
      }
      setPinInput('');
      setSelectedSwitchTarget(null);
      setAccountModalVisible(false);
      await refreshSession();
    } catch (e: any) {
      showAlert('ยืนยันตัวตนไม่สำเร็จ', e?.message || 'รหัส PIN ไม่ถูกต้อง');
    } finally {
      switchingAccountRef.current = false;
      setSwitchingAccount(false);
    }
  };

  const handleSaveOwnerPin = async () => {
    if (!isOwner) {
      showAlert('สงวนสิทธิ์เจ้าของร้าน', 'เฉพาะเจ้าของร้านเท่านั้นที่สามารถตั้งหรือเปลี่ยนรหัส PIN ได้');
      return;
    }
    if (!merchantId || savingPinRef.current) return;
    savingPinRef.current = true;
    setSavingPin(true);
    try {
      await MerchantStaffService.setOwnerPin(merchantId, newOwnerPin);
      setNewOwnerPin('');
      setChangingOwnerPin(false);
      showAlert('ตั้งรหัส PIN สำเร็จ', 'บันทึกรหัส PIN เจ้าของร้านใหม่เรียบร้อยแล้ว');
    } catch (e: any) {
      showAlert('ไม่สามารถตั้งรหัส PIN ได้', e?.message || 'กรุณากรอกตัวเลข 4–6 หลัก');
    } finally {
      savingPinRef.current = false;
      setSavingPin(false);
    }
  };

  const handleUnifiedDeleteMerchant = async (reason: string) => {
    if (!isOwner || !merchantId) return;
    try {
      setDeletingStore(true);
      await AccountDeletionService.deleteCurrentAccount({
        userId: merchantId,
        role: 'merchant',
        reason,
      });
      setDeleteModalVisible(false);
      await signOut();
      showAlert(
        'ลบร้านค้าและบัญชีเรียบร้อยแล้ว',
        'ข้อมูลร้านค้า เมนูอาหาร และบัญชีร้านค้าของคุณถูกลบออกจากระบบ DUMRI ถาวรเรียบร้อยแล้ว'
      );
      router.replace('/(auth)/login');
    } catch (err: any) {
      showAlert('ไม่สามารถลบร้านค้าได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setDeletingStore(false);
    }
  };

  // Clean 4×2 Settings Grid (Matches Screenshot 1 in DUMRI Clean Theme)
  const settingsGrid: GridItem[] = [
    {
      id: 'store-info',
      label: 'ข้อมูลร้านค้า/สาขา',
      icon: 'shop',
      onPress: () => router.push('/(merchant)/profile' as any),
    },
    {
      id: 'order-settings',
      label: 'ตั้งค่าคำสั่งซื้อ',
      icon: 'orders',
      locked: !can('can_toggle_open_hours'),
      onPress: () => {
        if (!can('can_toggle_open_hours')) {
          showAlert('ไม่มีสิทธิ์เข้าถึง', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์เปิด-ปิดร้านเท่านั้น');
          return;
        }
        setOrderSettingsVisible(true);
      },
    },
    {
      id: 'notifications',
      label: 'ตั้งค่าการแจ้งเตือน',
      icon: 'bell',
      onPress: () => setNotifModalVisible(true),
    },
    {
      id: 'printer',
      label: 'เครื่องพิมพ์ของฉัน',
      icon: 'settings',
      onPress: () => setPrinterModalVisible(true),
    },
    {
      id: 'bank',
      label: 'เลขที่บัญชี',
      icon: 'bank',
      locked: !can('edit_bank_account'),
      onPress: () => {
        if (!can('edit_bank_account')) {
          showAlert('สิทธิ์เฉพาะเจ้าของร้าน', 'พนักงานไม่สามารถดูหรือแก้ไขเลขที่บัญชีธนาคารได้');
          return;
        }
        router.push('/(merchant)/profile?section=bank_kyc' as any);
      },
    },
    {
      id: 'add-branch',
      label: 'เพิ่มร้านค้า/สาขาใหม่',
      icon: 'mapPin',
      locked: !isOwner,
      onPress: () => {
        if (!isOwner) {
          showAlert('สิทธิ์เฉพาะเจ้าของร้าน', 'เฉพาะเจ้าของร้านเท่านั้นที่สามารถสร้างสาขาใหม่ได้');
          return;
        }
        setAddBranchVisible(true);
      },
    },
    {
      id: 'requests',
      label: 'คำขอของฉัน',
      icon: 'book',
      onPress: () => {
        if (merchantId && canViewBankChangeRequests) {
          MerchantProfileService.getMyChangeRequests(merchantId)
            .then(setMyChangeRequests)
            .catch(() => {});
        } else {
          setMyChangeRequests([]);
        }
        setRequestsModalVisible(true);
      },
    },
    {
      id: 'help',
      label: 'ศูนย์ช่วยเหลือ',
      icon: 'info',
      onPress: () => setReportModalVisible(true),
    },
    {
      id: 'visual-user-guide',
      label: 'คู่มือการใช้งานแอปร้านค้า (ภาพประกอบ)',
      icon: 'book',
      onPress: () => router.push('/user-guide?app=merchant' as any),
    },
    {
      id: 'problem-guide',
      label: 'คู่มือแก้ปัญหา & กฎเคลม',
      icon: 'book',
      onPress: () => setHelpGuideVisible(true),
    },
  ];

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Clean Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => router.push('/(merchant)' as any)}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>การตั้งค่า</Text>
        <View style={{ width: 34 }} />
      </View>

      {loading || !platformTierLoaded || !sessionLoaded ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
        </View>
      ) : (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Store Identity Banner (Screenshot 1 Top) */}
          <View style={styles.storeIdentityCard}>
            <Image
              source={{
                uri:
                  avatarUrl ||
                  'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=200',
              }}
              style={styles.storeLogo}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.storeNameText} numberOfLines={1}>
                {activeBranch?.branch_name || shopName}
              </Text>
              <Text style={styles.storeAddrText} numberOfLines={1}>
                {activeBranch?.address_text || shopAddress || 'ร้านค้าพาร์ทเนอร์ DUMRI'}
              </Text>
              <View style={styles.activeActorRow}>
                <View
                  style={[
                    styles.roleBadge,
                    { backgroundColor: activeRoleMeta.badgeBg },
                  ]}
                >
                  <Text
                    style={[styles.roleBadgeText, { color: activeRoleMeta.badgeText }]}
                  >
                    {activeRoleMeta.title}: {session.actorName}
                  </Text>
                </View>
                {branches.length > 1 && (
                  <View style={styles.branchCountPill}>
                    <Text style={styles.branchCountText}>{branches.length} สาขา</Text>
                  </View>
                )}
              </View>
            </View>
          </View>

          {/* Clean 4×2 White Icon Grid Card (Screenshot 1) */}
          <View style={styles.gridCard}>
            <View style={styles.gridWrap}>
              {settingsGrid.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={[styles.gridTile, item.locked && { opacity: 0.45 }]}
                  onPress={item.onPress}
                  activeOpacity={0.75}
                >
                  <View style={styles.gridIconBox}>
                    <TabIcon name={item.icon} size={22} color={MERCHANT_COLORS.navy} />
                    {item.locked && (
                      <View style={styles.lockCorner}>
                        <Text style={styles.lockCornerText}>🔒</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.gridLabel} numberOfLines={2}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Group 1: บัญชีของฉัน / พนักงานของฉัน / เปลี่ยนร้านค้า-สาขา (Screenshot 1) */}
          <View style={styles.listGroup}>
            <TouchableOpacity
              style={styles.listRow}
              onPress={() => {
                setSelectedSwitchTarget(null);
                setPinInput('');
                setAccountModalVisible(true);
              }}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>บัญชีของฉัน</Text>
              <View style={styles.listRowRight}>
                <Text style={styles.listRowHint} numberOfLines={1}>
                  {activeRoleMeta.title}: {session.actorName}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.listRow}
              onPress={() => {
                if (!can('can_manage_staff')) {
                  showAlert(
                    'ไม่มีสิทธิ์จัดการพนักงาน',
                    'เฉพาะเจ้าของร้านหรือผู้จัดการที่ได้รับอนุญาตเท่านั้น'
                  );
                  return;
                }
                router.push('/(merchant)/staff' as any);
              }}
              activeOpacity={0.75}
            >
              <Text
                style={[
                  styles.listRowTitle,
                  !can('can_manage_staff') && { color: MERCHANT_COLORS.textSubtle },
                ]}
              >
                พนักงานของฉัน
              </Text>
              <View style={styles.listRowRight}>
                <Text style={styles.listRowHint}>
                  {can('can_manage_staff') ? `${staffList.length} คน` : '🔒 ล็อก'}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.listRow, { borderBottomWidth: 0 }]}
              onPress={() => setSwitchBranchVisible(true)}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowTitle}>เปลี่ยนร้านค้า/สาขา</Text>
              <View style={styles.listRowRight}>
                <Text style={styles.listRowHint} numberOfLines={1}>
                  {activeBranch?.branch_name || 'สาขาหลัก'}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Group 2: นโยบาย / เกี่ยวกับ DUMRI / ออกจากระบบ / ลบบัญชี (Owner Only!) */}
          <View style={styles.listGroup}>
            <TouchableOpacity
              style={styles.listRow}
              onPress={() => setPolicyModalVisible(true)}
            >
              <Text style={styles.listRowTitle}>นโยบายของเรา</Text>
              <Text style={styles.rowChevron}>›</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.listRow}
              onPress={() => setAboutModalVisible(true)}
            >
              <Text style={styles.listRowTitle}>เกี่ยวกับ DUMRI</Text>
              <Text style={styles.rowChevron}>›</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.listRow, !isOwner && { borderBottomWidth: 0 }]}
              onPress={async () => {
                await signOut();
                router.replace('/(auth)/login');
              }}
            >
              <Text style={styles.listRowTitle}>ออกจากระบบ</Text>
              <Text style={styles.rowChevron}>›</Text>
            </TouchableOpacity>

            {/* STRICT OWNER-ONLY: Staff NEVER see or access store deletion */}
            {isOwner && (
              <TouchableOpacity
                style={[styles.listRow, { borderBottomWidth: 0 }]}
                onPress={() => setDeleteModalVisible(true)}
              >
                <Text style={[styles.listRowTitle, { color: MERCHANT_COLORS.red }]}>
                  ลบร้านค้าและบัญชีถาวร
                </Text>
                <Text style={[styles.rowChevron, { color: MERCHANT_COLORS.red }]}>›</Text>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      )}

      {/* Modal: Order Settings (Auto-Accept & Prep Time) */}
      <Modal
        visible={orderSettingsVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setOrderSettingsVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>ตั้งค่าคำสั่งซื้อ ({activeBranch?.branch_name})</Text>
              <TouchableOpacity onPress={() => setOrderSettingsVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchLabel}>รับออเดอร์อัตโนมัติ</Text>
                <Text style={styles.switchSub}>
                  รับคำสั่งซื้อเข้าคิวปรุงอาหารทันทีโดยไม่ต้องกดยืนยันทีละบิล
                </Text>
              </View>
              <DumriSwitch value={autoAccept} onValueChange={setAutoAccept} />
            </View>
            <Text style={styles.fieldLabel}>เวลาเตรียมอาหารพื้นฐาน 1–2 ชิ้น (5–30 นาที)</Text>
            <TextInput
              style={styles.textInput}
              keyboardType="number-pad"
              maxLength={2}
              value={prepMinInput}
              onChangeText={(v) => setPrepMinInput(v.replace(/[^0-9]/g, ''))}
              placeholder="10"
            />
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleSaveOrderSettings}
              disabled={savingOrderSettings}
            >
              <Text style={styles.primaryBtnText}>
                {savingOrderSettings ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal: Notification & Voice Settings */}
      <Modal
        visible={notifModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setNotifModalVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>ตั้งค่าการแจ้งเตือนออเดอร์</Text>
              <TouchableOpacity onPress={() => setNotifModalVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchLabel}>เสียงแจ้งเตือนออเดอร์เข้า</Text>
                <Text style={styles.switchSub}>
                  แจ้งเตือนด้วยเสียงภาษาไทยทันทีเมื่อมีคำสั่งซื้อใหม่
                </Text>
              </View>
              <DumriSwitch
                value={voiceEnabled}
                onValueChange={(val) => {
                  setVoiceEnabled(val);
                  void OrderVoiceAlertService.setMerchantVoiceEnabled(val);
                }}
              />
            </View>
            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 14 }]}
              onPress={async () => {
                if (testingVoice) return;
                setTestingVoice(true);
                try {
                  const res = await OrderVoiceAlertService.testSingleVoiceAlert();
                  if (!res.played) {
                    showAlert(
                      'ทดสอบเสียงแจ้งเตือน',
                      'ส่งสัญญาณแจ้งเตือนแล้ว หากไม่ได้ยินเสียง กรุณาตรวจสอบว่าเปิดระดับเสียงสื่อ (Media Volume) และไม่ได้ปิดเสียงเครื่องครับ'
                    );
                  }
                } catch {
                  showAlert(
                    'ทดสอบเสียงแจ้งเตือน',
                    'ส่งสัญญาณแจ้งเตือนแล้ว หากไม่ได้ยินเสียง กรุณาตรวจสอบว่าเปิดระดับเสียงสื่อ (Media Volume) และไม่ได้ปิดเสียงเครื่องครับ'
                  );
                } finally {
                  setTimeout(() => setTestingVoice(false), 1600);
                }
              }}
            >
              <Text style={styles.primaryBtnText}>
                {testingVoice ? 'กำลังทดสอบเสียง...' : 'ทดสอบเสียงแจ้งเตือนตอนนี้'}
              </Text>
            </TouchableOpacity>
            {Platform.OS !== 'web' && (
              <View style={{ marginTop: 10, gap: 8 }}>
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => {
                    void openDeviceAppNotificationSettings('merchant');
                  }}
                >
                  <Text style={styles.secondaryBtnText}>
                    🔔 เปิดหน้าตั้งค่าแจ้งเตือนของเครื่อง
                  </Text>
                </TouchableOpacity>
                {Platform.OS === 'android' && (
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => {
                      void openAndroidBatteryOptimizationSettings();
                    }}
                  >
                    <Text style={styles.secondaryBtnText}>
                      🔋 ตั้งค่าแบตเตอรี่ "ไม่จำกัด" (Android)
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Modal: Add New Branch (Owner Only) */}
      <Modal
        visible={addBranchVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAddBranchVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>เพิ่มร้านค้า / สาขาใหม่</Text>
              <TouchableOpacity onPress={() => setAddBranchVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.switchSub}>
              สร้างสาขาใหม่ภายใต้บัญชีเจ้าของร้านเดียวกัน เพื่อแยกคิวและกำหนดสิทธิ์พนักงานรายสาขา
            </Text>
            <Text style={styles.fieldLabel}>ชื่อสาขา *</Text>
            <TextInput
              style={styles.textInput}
              placeholder="เช่น Dum-Ri Coffee (สาขาศรีธาตุ)"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              value={newBranchName}
              onChangeText={setNewBranchName}
            />
            <Text style={styles.fieldLabel}>ที่อยู่สาขา</Text>
            <TextInput
              style={styles.textInput}
              placeholder="ตำบล อำเภอ จังหวัด"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              value={newBranchAddress}
              onChangeText={setNewBranchAddress}
            />
            <Text style={styles.fieldLabel}>เบอร์โทรประจำสาขา</Text>
            <TextInput
              style={styles.textInput}
              placeholder="08X-XXX-XXXX"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              keyboardType="phone-pad"
              value={newBranchPhone}
              onChangeText={setNewBranchPhone}
            />
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleCreateBranch}
              disabled={creatingBranch}
            >
              <Text style={styles.primaryBtnText}>
                {creatingBranch ? 'กำลังสร้างสาขา...' : 'สร้างสาขาใหม่'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal: Switch Branch (Scoped by Staff Permissions!) */}
      <Modal
        visible={switchBranchVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSwitchBranchVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>เปลี่ยนร้านค้า / สาขา</Text>
              <TouchableOpacity onPress={() => setSwitchBranchVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>
            {accessibleBranches.map((b) => {
              const selected = b.id === activeBranch?.id;
              return (
                <TouchableOpacity
                  key={b.id}
                  style={[styles.branchPickRow, selected && styles.branchPickRowActive]}
                  onPress={async () => {
                    if (!merchantId) return;
                    try {
                      await MerchantStaffService.switchActiveBranch(merchantId, b.id, ownerName);
                      setSwitchBranchVisible(false);
                      await refreshSession();
                    } catch (e: any) {
                      showAlert('สลับสาขาไม่สำเร็จ', e?.message);
                    }
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.branchPickName}>
                      {b.branch_name} {b.is_primary ? '(สาขาหลัก)' : ''}
                    </Text>
                    <Text style={styles.branchPickSub}>
                      {b.address_text || b.branch_code || 'เปิดใช้งานปกติ'}
                    </Text>
                  </View>
                  {selected && <Text style={styles.tickText}>✓</Text>}
                </TouchableOpacity>
              );
            })}
            {isOwner && (
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => {
                  switchModalSafely(
                    () => setSwitchBranchVisible(false),
                    () => setAddBranchVisible(true)
                  );
                }}
              >
                <Text style={styles.secondaryBtnText}>+ เพิ่มสาขาใหม่</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

      {/* Modal: Account & Owner ↔ Staff Switcher (Shared Store Device PIN) */}
      <Modal
        visible={accountModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAccountModalVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>บัญชีผู้ใช้งานในร้าน (เจ้าของ ↔ พนักงาน)</Text>
              <TouchableOpacity onPress={() => setAccountModalVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.switchSub}>
              ใช้สำหรับสลับโหมดผู้ใช้งานบนเครื่องรับออเดอร์หน้าร้าน (จำกัดสิทธิ์ตามตำแหน่งพนักงานจริง 100%)
            </Text>

            <ScrollView style={{ maxHeight: 260, marginTop: 10 }}>
              {/* Owner Row */}
              <TouchableOpacity
                style={[
                  styles.branchPickRow,
                  selectedSwitchTarget === 'owner' && styles.branchPickRowActive,
                ]}
                onPress={() => {
                  if (isOwner) return;
                  setSelectedSwitchTarget('owner');
                  setPinInput('');
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.branchPickName}>👑 เจ้าของร้าน ({ownerName})</Text>
                  <Text style={styles.branchPickSub}>
                    {isOwner ? 'กำลังใช้งานอยู่ขณะนี้ • สิทธิ์เต็มรูปแบบ' : 'แตะเพื่อสลับกลับเป็นเจ้าของร้าน (ใช้ PIN เจ้าของ)'}
                  </Text>
                </View>
                {isOwner && <Text style={styles.tickText}>✓</Text>}
              </TouchableOpacity>

              {/* Active Staff Members */}
              {staffList
                .filter((s) => s.status === 'active')
                .map((st) => {
                  const isCurrent = isStaff && session.staffId === st.id;
                  const isPicked =
                    selectedSwitchTarget !== 'owner' && selectedSwitchTarget?.id === st.id;
                  return (
                    <TouchableOpacity
                      key={st.id}
                      style={[
                        styles.branchPickRow,
                        (isCurrent || isPicked) && styles.branchPickRowActive,
                      ]}
                      onPress={() => {
                        if (isCurrent) return;
                        setSelectedSwitchTarget(st);
                        setPinInput('');
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.branchPickName}>
                          {st.staff_name} ({MERCHANT_ROLE_LABELS[st.role_preset].title})
                        </Text>
                        <Text style={styles.branchPickSub}>
                          {st.staff_phone} •{' '}
                          {st.branch_scope === 'all'
                            ? 'เข้าได้ทุกสาขา'
                            : `${st.allowed_branch_ids.length} สาขาที่กำหนด`}
                        </Text>
                      </View>
                      {isCurrent && <Text style={styles.tickText}>✓</Text>}
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>

            {selectedSwitchTarget && (
              <View style={styles.pinConfirmBox}>
                <Text style={styles.fieldLabel}>
                  กรอกรหัส PIN เพื่อเข้าใช้งานในชื่อ{' '}
                  {selectedSwitchTarget === 'owner'
                    ? 'เจ้าของร้าน (ใช้ PIN เจ้าของร้าน)'
                    : selectedSwitchTarget.staff_name}
                </Text>
                <TextInput
                  style={styles.textInput}
                  placeholder="กรอกรหัส PIN 4 หลัก"
                  placeholderTextColor={MERCHANT_COLORS.textSubtle}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={6}
                  value={pinInput}
                  onChangeText={(v) => setPinInput(v.replace(/[^0-9]/g, ''))}
                />
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleConfirmAccountSwitch}
                  disabled={switchingAccount}
                >
                  <Text style={styles.primaryBtnText}>
                    {switchingAccount ? 'กำลังยืนยัน...' : 'ยืนยันสลับผู้ใช้งาน'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {isOwner && (
              <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: MERCHANT_COLORS.divider }}>
                {changingOwnerPin ? (
                  <View style={{ gap: 8 }}>
                    <Text style={styles.fieldLabel}>ตั้งรหัส PIN เจ้าของร้านใหม่ (4–6 หลัก)</Text>
                    <TextInput
                      style={styles.textInput}
                      placeholder="กรอกรหัส PIN 4–6 หลัก"
                      keyboardType="number-pad"
                      secureTextEntry
                      maxLength={6}
                      value={newOwnerPin}
                      onChangeText={(v) => setNewOwnerPin(v.replace(/[^0-9]/g, ''))}
                    />
                    <TouchableOpacity
                      style={[styles.primaryBtn, savingPin && { opacity: 0.6 }]}
                      onPress={handleSaveOwnerPin}
                      disabled={savingPin}
                    >
                      <Text style={styles.primaryBtnText}>
                        {savingPin ? 'กำลังบันทึก...' : 'บันทึกรหัส PIN เจ้าของร้าน'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => setChangingOwnerPin(true)}
                  >
                    <Text style={styles.secondaryBtnText}>🔒 เปลี่ยนรหัส PIN เจ้าของร้าน</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Modal: My Requests */}
      <Modal
        visible={requestsModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setRequestsModalVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>คำขอของฉัน & สาขา</Text>
              <TouchableOpacity onPress={() => setRequestsModalVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              {canViewBankChangeRequests ? (
                <>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                      คำขอเปลี่ยนบัญชี / ข้อมูลสำคัญ ({myChangeRequests.length})
                    </Text>
                    <TouchableOpacity
                      onPress={() => {
                        setRequestsModalVisible(false);
                        router.push('/(merchant)/profile?section=bank_kyc' as any);
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#B45309' }}>
                        + ยื่นคำขอใหม่
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {myChangeRequests.length === 0 ? (
                    <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>
                      ยังไม่มีประวัติคำขอแก้ไขข้อมูลบัญชีธนาคารหรือข้อมูลสำคัญ
                    </Text>
                  ) : (
                    myChangeRequests.map((req) => (
                      <View key={req.id} style={styles.branchPickRow}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={styles.branchPickName}>
                            {req.requested_data.bank_name} • {req.requested_data.bank_account}
                          </Text>
                          <Text style={styles.branchPickSub}>
                            {req.requested_data.bank_account_name || req.requested_data.owner_name}
                          </Text>
                          {req.status === 'rejected' && req.rejection_reason ? (
                            <Text style={{ fontSize: 11.5, color: '#DC2626', marginTop: 2 }}>
                              เหตุผล: {req.rejection_reason}
                            </Text>
                          ) : null}
                        </View>
                        <View
                          style={[
                            styles.activePill,
                            req.status === 'pending' && { backgroundColor: '#FEF3C7' },
                            req.status === 'rejected' && { backgroundColor: '#FEE2E2' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.activePillText,
                              req.status === 'pending' && { color: '#92400E' },
                              req.status === 'rejected' && { color: '#991B1B' },
                            ]}
                          >
                            {req.status === 'pending'
                              ? 'รออนุมัติ'
                              : req.status === 'approved'
                              ? 'อนุมัติแล้ว'
                              : 'ไม่อนุมัติ'}
                          </Text>
                        </View>
                      </View>
                    ))
                  )}
                </>
              ) : (
                <View style={styles.branchPickRow}>
                  <Text style={{ fontSize: 12.5, color: '#64748B', lineHeight: 18 }}>
                    🔒 ประวัติคำขอเปลี่ยนบัญชีธนาคารและข้อมูลสำคัญ (KYC) สงวนสิทธิ์เฉพาะเจ้าของร้านเท่านั้น
                  </Text>
                </View>
              )}

              <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 12, marginBottom: 8 }}>
                สาขาของร้าน ({branches.length} สาขา)
              </Text>
              {branches.map((b) => (
                <View key={b.id} style={styles.branchPickRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.branchPickName}>{b.branch_name}</Text>
                    <Text style={styles.branchPickSub}>{b.address_text || b.branch_code}</Text>
                  </View>
                  <View style={styles.activePill}>
                    <Text style={styles.activePillText}>เปิดใช้งานแล้ว</Text>
                  </View>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Modal: Policy & About */}
      <Modal
        visible={policyModalVisible || aboutModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setPolicyModalVisible(false);
          setAboutModalVisible(false);
        }}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                {policyModalVisible ? 'นโยบายร้านค้าพาร์ทเนอร์ DUMRI' : 'เกี่ยวกับ DUMRI Merchant'}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setPolicyModalVisible(false);
                  setAboutModalVisible(false);
                }}
              >
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>
            {policyModalVisible ? (
              <ScrollView style={{ maxHeight: 390 }} showsVerticalScrollIndicator={false}>
                <View style={styles.tierHighlightBox}>
                  <Text style={styles.tierHighlightLabel}>ระดับร้านค้าของคุณในระบบตอนนี้</Text>
                  <Text style={styles.tierHighlightTitle}>
                    {effectiveTier.tierName} • GP {effectiveTier.gpPercent}% + ค่าระบบ ฿{effectiveTier.merchantFeeAmount}/ออเดอร์
                  </Text>
                  <Text style={styles.tierHighlightSub}>
                    {effectiveTier.source === 'assigned_tier'
                      ? 'กำหนดระดับตรงจากโปรไฟล์ร้านค้าในระบบ'
                      : `คำนวณจากยอดขายเดือนนี้ (${effectiveTier.monthlyOrders} ออเดอร์)`}
                  </Text>
                </View>

                <View style={styles.tierLadderBox}>
                  <Text style={styles.tierLadderHeader}>โครงสร้างขั้นบันได GP ของร้านค้า DUMRI</Text>
                  {effectiveTier.tierLadder.map((row) => (
                    <View
                      key={row.tier}
                      style={[styles.tierLadderRow, row.isCurrent && styles.tierLadderRowActive]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.tierLadderLabel}>
                          {row.label} {row.isCurrent ? '(ระดับปัจจุบันของร้าน)' : ''}
                        </Text>
                        <Text style={styles.tierLadderRange}>{row.rangeText}</Text>
                      </View>
                      <Text style={[styles.tierLadderPercent, row.isCurrent && { color: MERCHANT_COLORS.navy }]}>
                        GP {row.gpPercent}%
                      </Text>
                    </View>
                  ))}
                </View>

                <Text style={styles.policyBody}>
                  • ไม่มีค่าโฆษณาแฝงและไม่มีการบังคับร่วมโปรโมชัน{'\n\n'}
                  • โอนเงินตามยอดแจ้งถอนจริงเข้าบัญชีที่ยืนยันตัวตน (ยอดก่อนสรุปรายวันถอนได้ตลอด ยอดขายวันนี้ถอนได้วันพรุ่งนี้){'\n\n'}
                  • ระบบสิทธิ์พนักงานร้านค้าแยกขาดจากระบบแพลตฟอร์ม DUMRI 100% พนักงานไม่สามารถถอนเงิน แก้บัญชีธนาคาร หรือลบร้านค้าได้{'\n\n'}
                  • คุ้มครองข้อมูลส่วนบุคคลและความปลอดภัยบัญชีร้านค้าอย่างเข้มงวด
                </Text>
              </ScrollView>
            ) : (
              <Text style={styles.policyBody}>
                DUMRI (ดำริ) แพลตฟอร์มเดลิเวอรีเพื่อชุมชนไทย{'\n'}
                เวอร์ชันแอปพาร์ทเนอร์: 1.0.0
              </Text>
            )}
            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 16 }]}
              onPress={() => {
                setPolicyModalVisible(false);
                setAboutModalVisible(false);
              }}
            >
              <Text style={styles.primaryBtnText}>ปิด</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Preserved Hardware, Support & Owner-Only PDPA Deletion Modals */}
      <MerchantPrinterPosModal
        visible={printerModalVisible}
        onClose={() => setPrinterModalVisible(false)}
        merchantId={merchantId}
        shopName={activeBranch?.branch_name || shopName}
      />

      <ReportIssueModal
        visible={reportModalVisible}
        onClose={() => setReportModalVisible(false)}
        reporterRole="merchant"
        reporterId={merchantId}
        reporterName={session.actorName}
        reporterPhone={profile?.phone || ''}
        merchantId={merchantId}
        merchantName={activeBranch?.branch_name || shopName}
      />

      <PartnerHelpGuideModal
        visible={helpGuideVisible}
        onClose={() => setHelpGuideVisible(false)}
        audience="merchant"
        onContactSupport={() => {
          switchModalSafely(
            () => setHelpGuideVisible(false),
            () => setReportModalVisible(true)
          );
        }}
      />

      {isOwner && (
        <AccountDeletionModal
          visible={deleteModalVisible}
          role="merchant"
          accountLabel={shopName}
          onClose={() => {
            if (!deletingStore) setDeleteModalVisible(false);
          }}
          onConfirmDelete={handleUnifiedDeleteMerchant}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? 38 : 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  backBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 22,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  headerTitle: {
    fontSize: 18,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 32,
    gap: 10,
  },
  storeIdentityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  storeLogo: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: MERCHANT_COLORS.canvas,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  storeNameText: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  storeAddrText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  activeActorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    flexWrap: 'wrap',
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  roleBadgeText: {
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  branchCountPill: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: MERCHANT_RADIUS.pill,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
  },
  branchCountText: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  gridCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    marginHorizontal: 12,
    borderRadius: MERCHANT_RADIUS.lg,
    paddingVertical: 14,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    ...MERCHANT_SHADOW,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  gridTile: {
    width: '25%',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 4,
  },
  gridIconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    position: 'relative',
  },
  lockCorner: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: 9,
    padding: 1,
  },
  lockCornerText: {
    fontSize: 10,
  },
  gridLabel: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textPrimary,
    textAlign: 'center',
    lineHeight: 15,
    ...makeFontStyle('600'),
  },
  listGroup: {
    backgroundColor: MERCHANT_COLORS.surface,
    marginHorizontal: 12,
    borderRadius: MERCHANT_RADIUS.md,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  listRowTitle: {
    fontSize: 14.5,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  listRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '55%',
  },
  listRowHint: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
  },
  rowChevron: {
    fontSize: 18,
    color: MERCHANT_COLORS.textSubtle,
  },
  // Modals
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    paddingBottom: Platform.OS === 'ios' ? 32 : 22,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  sheetClose: {
    fontSize: 16,
    color: MERCHANT_COLORS.textMuted,
    padding: 4,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  switchLabel: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  switchSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
    lineHeight: 17,
  },
  fieldLabel: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.textSecondary,
    marginTop: 10,
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  textInput: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    backgroundColor: MERCHANT_COLORS.surface,
    marginBottom: 10,
  },
  primaryBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.borderStrong,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 8,
  },
  secondaryBtnText: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  branchPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 13,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    backgroundColor: MERCHANT_COLORS.surface,
    marginBottom: 8,
  },
  branchPickRowActive: {
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
  },
  branchPickName: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  branchPickSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  tickText: {
    fontSize: 16,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('900'),
  },
  pinConfirmBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  activePill: {
    backgroundColor: MERCHANT_COLORS.emeraldBg,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  activePillText: {
    fontSize: 11,
    color: MERCHANT_COLORS.emerald,
    ...makeFontStyle('800'),
  },
  policyBody: {
    fontSize: 13.5,
    color: MERCHANT_COLORS.textSecondary,
    lineHeight: 21,
  },
  tierHighlightBox: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldDeep,
    borderRadius: MERCHANT_RADIUS.sm,
    padding: 12,
    marginBottom: 12,
  },
  tierHighlightLabel: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('700'),
  },
  tierHighlightTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    marginTop: 2,
    ...makeFontStyle('800'),
  },
  tierHighlightSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  tierLadderBox: {
    backgroundColor: MERCHANT_COLORS.canvas,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    borderRadius: MERCHANT_RADIUS.sm,
    padding: 10,
    marginBottom: 12,
    gap: 6,
  },
  tierLadderHeader: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.navy,
    marginBottom: 2,
    ...makeFontStyle('700'),
  },
  tierLadderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  tierLadderRowActive: {
    backgroundColor: MERCHANT_COLORS.goldSoft,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  tierLadderLabel: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  tierLadderRange: {
    fontSize: 11,
    color: MERCHANT_COLORS.textMuted,
  },
  tierLadderPercent: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('800'),
  },
});
