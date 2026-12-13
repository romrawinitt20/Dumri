import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import {
  AdminManagementService,
  getAdminSubRoleLabel,
} from '../../src/services/adminManagementService';
import {
  buildAreaScopeFromSelection,
  doesAdminCoverZoneFilter,
  formatAdminAreaScope,
  getProvinceByCode,
  MAX_ADMIN_PROVINCES,
  THAI_PROVINCES,
} from '../../src/constants/thaiGeography';
import {
  SuperAdminZoneFilterBar,
  useSuperAdminZoneFilter,
} from '../../src/components/SuperAdminZoneFilterBar';
import {
  ProvinceMultiSelectDropdown,
  DistrictMultiSelectDropdown,
} from '../../src/components/GeoScopeSelectDropdown';
import { TabIcon } from '../../src/components/TabIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { showAlert } from '../../src/utils/alert';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import {
  AdminAccessAuditEntry,
  AdminAccountRecord,
  OwnerPersonalBankConfig,
} from '../../src/types/database.types';
import { SuperAdminFeeSettingsModal } from '../../src/components/SuperAdminFeeSettingsModal';
import { AdminBannedPhonesPanel } from '../../src/components/AdminBannedPhonesPanel';
import { THAI_BANKS } from '../../src/constants/banks';
import { BankLogo } from '../../src/components/BankLogo';
import {
  PlatformSettingsService,
  type PlatformFinancialSettings,
} from '../../src/services/platformSettingsService';

export default function AdminManagementScreen() {
  const router = useRouter();
  const { adminAccess, refreshProfile, refreshAdminAccess } = useAuth();
  const [zoneFilter, setZoneFilter] = useSuperAdminZoneFilter();
  const sheetBottomPad = useSafeSheetPadding(16);

  const canManageAdmins = AdminManagementService.hasCapability(adminAccess, 'manage_admins');

  const [admins, setAdmins] = useState<AdminAccountRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAccessAuditEntry[]>([]);
  const [ownerBank, setOwnerBank] = useState<OwnerPersonalBankConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [roleFilter, setRoleFilter] = useState<'all' | 'super_admin' | 'verifier' | 'support'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Create / Edit Admin Modal
  const [formModalVisible, setFormModalVisible] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<AdminAccountRecord | null>(null);
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formSubRole, setFormSubRole] = useState<'verifier' | 'support'>('verifier');
  const [formScopeMode, setFormScopeMode] = useState<'province' | 'districts'>('districts');
  const [formProvinceCodes, setFormProvinceCodes] = useState<string[]>(['41', '46']);
  const [formDistrictCodes, setFormDistrictCodes] = useState<string[]>(['4117', '4614']);
  const [savingAdmin, setSavingAdmin] = useState(false);

  // Owner Personal Bank Modal
  const [bankModalVisible, setBankModalVisible] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolderName, setAccountHolderName] = useState('');
  const [promptpayId, setPromptpayId] = useState('');
  const [bankNote, setBankNote] = useState('');
  const [savingBank, setSavingBank] = useState(false);

  // Platform Fee & GP Settings Modal
  const [feeSettingsModalVisible, setFeeSettingsModalVisible] = useState(false);
  const [platformSettings, setPlatformSettings] = useState<PlatformFinancialSettings>(
    PlatformSettingsService.getSettingsSync()
  );

  const loadData = async () => {
    if (!canManageAdmins) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const [admList, auditList, bankCfg, pSettings] = await Promise.all([
        AdminManagementService.getAllAdmins(),
        AdminManagementService.getAuditLogs(),
        AdminManagementService.getOwnerBankConfig(),
        PlatformSettingsService.getSettings(),
      ]);
      setAdmins(admList);
      setAuditLogs(auditList);
      setOwnerBank(bankCfg);
      setPlatformSettings(pSettings);
    } catch (err: any) {
      console.warn('Error loading admin management data:', err?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadData();
    const unsub = AdminManagementService.subscribe(() => {
      loadData();
    });
    const unsubFees = PlatformSettingsService.subscribe((s) => {
      setPlatformSettings(s);
    });
    return () => {
      unsub();
      unsubFees();
    };
  }, []);

  const selectedProvinces = useMemo(
    () =>
      formProvinceCodes
        .map((code) => getProvinceByCode(code))
        .filter((p): p is NonNullable<ReturnType<typeof getProvinceByCode>> => Boolean(p)),
    [formProvinceCodes]
  );

  const previewScopeLabel = useMemo(() => {
    try {
      const built = buildAreaScopeFromSelection({
        subRole: formSubRole,
        mode: formScopeMode,
        provinceCodes: formProvinceCodes,
        districtCodes: formScopeMode === 'districts' ? formDistrictCodes : [],
      });
      return formatAdminAreaScope(built);
    } catch (e: any) {
      return e?.message || 'กรุณาเลือกพื้นที่รับผิดชอบ';
    }
  }, [formSubRole, formScopeMode, formProvinceCodes, formDistrictCodes]);

  const filteredAdmins = useMemo(() => {
    return admins.filter((a) => {
      if (a.sub_role === 'investor') return false;
      if (roleFilter !== 'all' && a.sub_role !== roleFilter) return false;
      if (zoneFilter.mode !== 'all' && !doesAdminCoverZoneFilter(a, zoneFilter)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const scopeStr = formatAdminAreaScope(a.area_scope).toLowerCase();
        return (
          a.full_name.toLowerCase().includes(q) ||
          a.email.toLowerCase().includes(q) ||
          a.phone.toLowerCase().includes(q) ||
          scopeStr.includes(q)
        );
      }
      return true;
    });
  }, [admins, roleFilter, zoneFilter, searchQuery]);

  const openCreateModal = () => {
    setEditingAdmin(null);
    setFormName('');
    setFormPhone('');
    setFormEmail('');
    setFormPassword('');
    setFormSubRole('verifier');
    setFormScopeMode('districts');
    setFormProvinceCodes(['41']);
    setFormDistrictCodes(['4117']);
    setFormModalVisible(true);
  };

  const openEditModal = (adm: AdminAccountRecord) => {
    if (adm.sub_role === 'investor') {
      showAlert('จัดการผู้ลงทุน', 'กรุณาแก้ไขสัดส่วนหุ้นและบัญชีผู้ลงทุนผ่านเมนู "ตั้งค่า > ผู้ลงทุน & ปันผล"');
      return;
    }
    setEditingAdmin(adm);
    setFormName(adm.full_name);
    setFormPhone(adm.phone);
    setFormEmail(adm.email);
    setFormPassword('');
    if (adm.sub_role === 'super_admin') {
      setFormSubRole('verifier');
      setFormScopeMode('province');
      setFormProvinceCodes(['41']);
      setFormDistrictCodes([]);
    } else {
      setFormSubRole(adm.sub_role === 'support' ? 'support' : 'verifier');
      const scopeMode = adm.area_scope.mode === 'province' ? 'province' : 'districts';
      setFormScopeMode(scopeMode);
      const provs =
        adm.area_scope.province_codes && adm.area_scope.province_codes.length > 0
          ? adm.area_scope.province_codes
          : adm.area_scope.province_code
          ? [adm.area_scope.province_code]
          : ['41'];
      setFormProvinceCodes(provs.slice(0, MAX_ADMIN_PROVINCES));
      setFormDistrictCodes(adm.area_scope.district_codes || []);
    }
    setFormModalVisible(true);
  };

  const handleToggleProvince = (code: string) => {
    const prov = getProvinceByCode(code);
    if (!prov) return;

    setFormProvinceCodes((prev) => {
      if (prev.includes(code)) {
        if (prev.length <= 1) {
          showAlert('ต้องเลือกอย่างน้อย 1 จังหวัด', 'แอดมินต้องมีอย่างน้อย 1 จังหวัดในขอบเขตพื้นที่ดูแล');
          return prev;
        }
        const nextProvs = prev.filter((c) => c !== code);
        const removedDistrictCodes = new Set(prov.districts.map((d) => d.code));
        setFormDistrictCodes((currDists) => currDists.filter((d) => !removedDistrictCodes.has(d)));
        return nextProvs;
      }

      if (prev.length >= MAX_ADMIN_PROVINCES) {
        showAlert(
          `เลือกได้สูงสุด ${MAX_ADMIN_PROVINCES} จังหวัด`,
          'แอดมิน 1 คนดูแลข้ามจังหวัดได้สูงสุดไม่เกิน 2 จังหวัด (แตะจังหวัดที่เลือกไว้เพื่อยกเลิกก่อนเลือกใหม่)'
        );
        return prev;
      }

      const nextProvs = [...prev, code];
      if (formScopeMode === 'districts' && prov.districts[0]) {
        setFormDistrictCodes((currDists) =>
          currDists.includes(prov.districts[0].code) ? currDists : [...currDists, prov.districts[0].code]
        );
      }
      return nextProvs;
    });
  };

  const handleToggleDistrict = (dCode: string) => {
    setFormDistrictCodes((prev) => {
      if (prev.includes(dCode)) {
        return prev.filter((c) => c !== dCode);
      }
      return [...prev, dCode];
    });
  };

  const handleSetDistrictsForProvince = (pCode: string, nextCodes: string[]) => {
    const prov = getProvinceByCode(pCode);
    if (!prov) return;
    const provDistrictCodes = new Set(prov.districts.map((d) => d.code));
    setFormDistrictCodes((prev) => {
      const otherDistricts = prev.filter((d) => !provDistrictCodes.has(d));
      return [...otherDistricts, ...nextCodes];
    });
  };

  const handleSaveAdmin = async () => {
    try {
      setSavingAdmin(true);
      if (editingAdmin && editingAdmin.sub_role === 'super_admin') {
        const updatedOwner = await AdminManagementService.updateSuperAdminCredentials(adminAccess, {
          fullName: formName,
          phone: formPhone,
          email: formEmail,
          password: formPassword,
        });
        await Promise.all([refreshProfile(), refreshAdminAccess()]);
        showAlert(
          'บันทึกข้อมูล Super Admin ขึ้น Supabase สำเร็จ',
          `ข้อมูลอัปเดตทั้ง Supabase Auth และฐานข้อมูลจริงเรียบร้อยแล้ว:\n• ชื่อ: ${updatedOwner.full_name}\n• อีเมล: ${updatedOwner.email}\n• เบอร์โทร: ${updatedOwner.phone}${
            formPassword.trim() ? '\n• รหัสผ่าน: เปลี่ยนรหัสผ่านใหม่เรียบร้อย (ใช้รหัสใหม่เข้าสู่ระบบได้ทันที)' : ''
          }`
        );
      } else if (editingAdmin) {
        const updated = await AdminManagementService.updateAdminRoleAndScope(
          adminAccess,
          editingAdmin.user_id,
          {
            fullName: formName,
            phone: formPhone,
            email: formEmail,
            password: formPassword,
            subRole: formSubRole,
            scopeMode: formScopeMode,
            provinceCodes: formProvinceCodes,
            districtCodes: formScopeMode === 'districts' ? formDistrictCodes : [],
          }
        );
        showAlert(
          'อัปเดตข้อมูล สิทธิ์ และโซนสำเร็จ',
          `${updated.full_name}\n• อีเมล: ${updated.email}\n• โทร: ${updated.phone}\n• ตำแหน่ง: ${getAdminSubRoleLabel(updated.sub_role)}\n• พื้นที่: ${formatAdminAreaScope(updated.area_scope)}`
        );
      } else {
        const created = await AdminManagementService.createAdmin(adminAccess, {
          fullName: formName,
          phone: formPhone,
          email: formEmail,
          password: formPassword,
          subRole: formSubRole,
          scopeMode: formScopeMode,
          provinceCodes: formProvinceCodes,
          districtCodes: formScopeMode === 'districts' ? formDistrictCodes : [],
        });
        showAlert(
          'สร้างบัญชีแอดมินสำเร็จ',
          `เพิ่ม "${created.full_name}" เข้าระบบแล้ว\n• อีเมลล็อกอิน: ${created.email}\n• รหัสผ่าน: (ตั้งค่าตามที่ระบุเรียบร้อยแล้ว)\n• ตำแหน่ง: ${getAdminSubRoleLabel(created.sub_role)}\n• ขอบเขต: ${formatAdminAreaScope(created.area_scope)}`
        );
      }
      setFormModalVisible(false);
      await loadData();
    } catch (err: any) {
      showAlert('ไม่สามารถบันทึกได้', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleToggleActive = async (adm: AdminAccountRecord) => {
    try {
      const updated = await AdminManagementService.toggleAdminActive(adminAccess, adm.user_id);
      showAlert(
        updated.is_active ? 'เปิดใช้งานบัญชีแล้ว' : 'ระงับสิทธิ์ชั่วคราวแล้ว',
        `${updated.full_name} (${updated.is_active ? 'พร้อมเข้าสู่ระบบ' : 'ถูกระงับไม่ให้เข้าสู่ระบบแอดมิน'})`
      );
      await loadData();
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err?.message);
    }
  };

  const handleDeleteAdmin = (adm: AdminAccountRecord) => {
    showAlert(
      'ยืนยันลบผู้ดูแลระบบ',
      `ต้องการลบบัญชี "${adm.full_name}" (${getAdminSubRoleLabel(adm.sub_role)}) ออกจากระบบถาวรหรือไม่?\nบัญชีนี้จะไม่สามารถล็อกอินเข้าหน้าแอดมินได้อีกต่อไป`,
      [
        { text: 'ยกเลิก', style: 'cancel' },
        {
          text: 'ลบแอดมินถาวร',
          style: 'destructive',
          onPress: async () => {
            try {
              await AdminManagementService.deleteAdmin(adminAccess, adm.user_id);
              showAlert('ลบแอดมินสำเร็จ', `ลบบัญชี ${adm.full_name} ออกจากฐานข้อมูลผู้ดูแลระบบแล้ว`);
              await loadData();
            } catch (err: any) {
              showAlert('ไม่สามารถลบได้', err?.message);
            }
          },
        },
      ]
    );
  };

  const openBankConfigModal = () => {
    if (!ownerBank) return;
    setBankName(ownerBank.bank_name);
    setAccountNumber(ownerBank.account_number);
    setAccountHolderName(ownerBank.account_holder_name);
    setPromptpayId(ownerBank.promptpay_id || '');
    setBankNote(ownerBank.note || '');
    setBankModalVisible(true);
  };

  const handleSaveBankConfig = async () => {
    try {
      setSavingBank(true);
      await AdminManagementService.updateOwnerBankConfig(adminAccess, {
        bank_name: bankName,
        account_number: accountNumber,
        account_holder_name: accountHolderName,
        promptpay_id: promptpayId,
        note: bankNote,
      });
      setBankModalVisible(false);
      showAlert(
        'บันทึกบัญชีส่วนตัวขึ้น Supabase สำเร็จ',
        'ข้อมูลบัญชีธนาคารและ PromptPay รับ-จ่ายเงินถูกบันทึกบนฐานข้อมูลกลาง (Supabase) เรียบร้อยแล้ว และจะซิงก์ไปแสดงที่หน้าชำระเงินลูกค้าทุกเครื่องทันที'
      );
      await loadData();
    } catch (err: any) {
      showAlert('ไม่สามารถบันทึกได้', err?.message);
    } finally {
      setSavingBank(false);
    }
  };

  if (!canManageAdmins) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
        <View style={styles.deniedBox}>
          <TabIcon name="shield" size={44} color="#EF4444" />
          <Text style={styles.deniedTitle}>จำกัดสิทธิ์เฉพาะ Super Admin</Text>
          <Text style={styles.deniedSub}>
            แอดมินประจำโซนไม่สามารถสร้าง ลบ หรือแก้ไขตำแหน่ง สิทธิ์ และขอบเขตโซนของตนเองหรือผู้อื่นได้
          </Text>
          <TouchableOpacity style={styles.deniedBtn} onPress={() => router.replace('/(admin)')}>
            <Text style={styles.deniedBtnText}>กลับไปหน้าภาพรวมโซนของคุณ</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
      {/* Top Navbar */}
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="จัดการผู้ดูแลระบบ"
          pageSubtitle="Super Admin • สร้าง/ลบแอดมิน กำหนดตำแหน่ง โซนดูแล และบัญชีรับเงิน"
          style={{ flex: 1 }}
        />
        <View style={styles.headerActions}>
          <TouchableOpacity style={styles.iconBtn} onPress={() => router.replace('/(admin)')}>
            <WhiteHomeIcon size={20} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => {
              setRefreshing(true);
              loadData();
            }}
          >
            <WhiteRefreshIcon size={20} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadData} tintColor="#FACC15" />}
      >
        {/* 1. Anti-self-registration security banner */}
        <View style={styles.securityNoticeCard}>
          <TabIcon name="shield" size={20} color="#0F172A" />
          <View style={{ flex: 1 }}>
            <Text style={styles.securityNoticeTitle}>ระบบปิดการสมัครแอดมินด้วยตนเอง (Owner-Only Provisioning)</Text>
            <Text style={styles.securityNoticeSub}>
              แอดมินไม่สามารถสมัครเองในหน้าลงทะเบียนทั่วไปได้ บัญชีทุกบัญชีต้องสร้างและกำหนดโซนจากหน้านี้ โดยอิงโครงสร้างเดียวกับฐานข้อมูลกลาง
            </Text>
          </View>
        </View>

        {/* 2. Owner Personal Bank Settlement Config */}
        <View style={styles.bankConfigCard}>
          <View style={styles.bankConfigTop}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <View style={styles.bankIconBox}>
                <TabIcon name="bank" size={20} color="#0F172A" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.bankConfigTitle}>บัญชีส่วนตัว Super Admin สำหรับจ่ายยอดถอน (ช่วงเริ่มต้น)</Text>
                <Text style={styles.bankConfigSub}>
                  ระบบแสดงบัญชีนี้เป็นบัญชีต้นทางเมื่อคุณกดโอนเงินให้ร้านค้า/ไรเดอร์ พร้อมแนบสลิปหรือเลขที่การโอน
                </Text>
              </View>
            </View>
            <TouchableOpacity style={styles.editBankBtn} onPress={openBankConfigModal}>
              <Text style={styles.editBankBtnText}>แก้ไขบัญชี</Text>
            </TouchableOpacity>
          </View>

          {ownerBank && (
            <View style={styles.bankDetailBox}>
              <Text style={styles.bankDetailLine}>
                ธนาคาร: <Text style={styles.bankDetailBold}>{ownerBank.bank_name}</Text>
              </Text>
              <Text style={styles.bankDetailLine}>
                เลขบัญชี: <Text style={styles.bankDetailBold}>{ownerBank.account_number}</Text>
                {ownerBank.promptpay_id ? `  •  PromptPay: ${ownerBank.promptpay_id}` : ''}
              </Text>
              <Text style={styles.bankDetailLine}>
                ชื่อบัญชี: <Text style={styles.bankDetailBold}>{ownerBank.account_holder_name}</Text>
              </Text>
            </View>
          )}
        </View>

        {/* 2.2 Admin Banned Phones & Unban Management Panel (Rule #26) */}
        <AdminBannedPhonesPanel adminAccess={adminAccess} />

        {/* 2.5 Platform GP & Fee Settings Card (Super Admin Exclusive) */}
        {adminAccess?.sub_role === 'super_admin' && (
          <View style={styles.feeSettingsCard}>
            <View style={styles.feeSettingsHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                <View style={styles.feeSettingsIconBox}>
                  <TabIcon name="wallet" size={20} color="#0F172A" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.feeSettingsTitle}>โครงสร้าง GP และค่าธรรมเนียมระบบ (Super Admin Exclusive)</Text>
                  <Text style={styles.feeSettingsSub}>
                    กำหนดอัตรา GP ร้านค้า และเลือกว่าฝั่งลูกค้าหรือร้านค้าต้องจ่ายค่าบริการระบบจำนวนเท่าใด
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.editFeeBtn}
                onPress={() => setFeeSettingsModalVisible(true)}
              >
                <Text style={styles.editFeeBtnText}>🛠️ ตั้งค่าระบบ</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.feeSettingsGrid}>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>อัตรา GP ร้านค้า (ขั้นบันได):</Text>
                <Text style={styles.feeItemValue}>
                  {platformSettings.gp_tier_1_percent || 5}% / {platformSettings.gp_tier_2_percent || platformSettings.gp_percent || 7}% / {platformSettings.gp_tier_3_percent || 10}%
                </Text>
              </View>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>ค่าบริการลูกค้า:</Text>
                <Text style={styles.feeItemValue}>
                  {platformSettings.customer_fee_enabled
                    ? `${platformSettings.customer_fee_amount} ฿/ออเดอร์`
                    : 'ฟรี (0฿)'}
                </Text>
              </View>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>ค่าบริการร้านค้า:</Text>
                <Text style={styles.feeItemValue}>
                  {!platformSettings.merchant_fee_enabled
                    ? 'ฟรี (ไม่เก็บ)'
                    : platformSettings.merchant_fee_type === 'flat'
                    ? `${platformSettings.merchant_flat_fee} ฿ คงที่`
                    : `ขั้นบันได (${platformSettings.merchant_tier_1_fee}/${platformSettings.merchant_tier_2_fee}/${platformSettings.merchant_tier_3_fee} ฿)`}
                </Text>
              </View>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>ค่าจัดส่งให้ไรเดอร์:</Text>
                <Text style={[styles.feeItemValue, { color: '#15803D' }]}>100% เต็ม</Text>
              </View>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>🍽️ ค่าส่งอาหาร (แบบ A ไหลลื่น):</Text>
                <Text style={styles.feeItemValue}>
                  เริ่ม 15 ฿ (+1฿/100ม. → +1฿/200ม. → +1฿/500ม. ถึง 30฿)
                </Text>
              </View>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>🛵 เรียกรถ/ซื้อของ/พัสดุ (มอเตอร์ไซค์):</Text>
                <Text style={styles.feeItemValue}>
                  เริ่ม {platformSettings.ride_bike_base_fare ?? 20} ฿ (+{platformSettings.ride_bike_km_rate ?? 5} ฿/กม.)
                </Text>
              </View>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>🚗 เรียกรถ/ซื้อของ/พัสดุ (รถยนต์):</Text>
                <Text style={styles.feeItemValue}>
                  เริ่ม {platformSettings.ride_car_base_fare ?? 35} ฿ (+{platformSettings.ride_car_km_rate ?? 10} ฿/กม.)
                </Text>
              </View>
              <View style={styles.feeItem}>
                <Text style={styles.feeItemLabel}>🛡️ ค่าระบบเรียกรถ (คนขับรับ 100%):</Text>
                <Text style={[styles.feeItemValue, { color: '#15803D' }]}>
                  {platformSettings.ride_platform_fee ?? 2} ฿/เที่ยว
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* 3. Create Admin CTA & Search */}
        <View style={styles.actionToolbar}>
          <TouchableOpacity style={styles.createAdminBtn} onPress={openCreateModal} activeOpacity={0.85}>
            <Text style={styles.createAdminBtnText}>+ สร้างบัญชีแอดมิน & กำหนดโซนใหม่</Text>
          </TouchableOpacity>

          <View style={styles.statsMiniRow}>
            <View style={styles.miniStat}>
              <Text style={styles.miniStatNum}>{admins.length}</Text>
              <Text style={styles.miniStatLabel}>ทั้งหมด</Text>
            </View>
            <View style={styles.miniStat}>
              <Text style={[styles.miniStatNum, { color: '#0369A1' }]}>
                {admins.filter((a) => a.sub_role === 'verifier').length}
              </Text>
              <Text style={styles.miniStatLabel}>แอดมินตรวจสอบ</Text>
            </View>
            <View style={styles.miniStat}>
              <Text style={[styles.miniStatNum, { color: '#C2410C' }]}>
                {admins.filter((a) => a.sub_role === 'support').length}
              </Text>
              <Text style={styles.miniStatLabel}>รับเรื่องร้องเรียน</Text>
            </View>
          </View>
        </View>

        <SuperAdminZoneFilterBar
          visible={adminAccess?.sub_role === 'super_admin'}
          filter={zoneFilter}
          onChange={setZoneFilter}
          compact
          summaryText={
            zoneFilter.mode === 'all'
              ? `แสดงแอดมินทั้งหมด (${filteredAdmins.length}/${admins.length} คน)`
              : `เฉพาะผู้ดูแลโซน ${zoneFilter.label} (${filteredAdmins.length}/${admins.length} คน)`
          }
        />

        {/* Filter Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {[
            { id: 'all', label: 'ทั้งหมด' },
            { id: 'super_admin', label: 'Super Admin' },
            { id: 'verifier', label: 'แอดมินตรวจสอบ' },
            { id: 'support', label: 'แอดมินรับเรื่องร้องเรียน' },
          ].map((tab) => {
            const active = roleFilter === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                style={[styles.filterPill, active && styles.filterPillActive]}
                onPress={() => setRoleFilter(tab.id as any)}
              >
                <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <TextInput
          style={styles.searchInput}
          placeholder="ค้นหาชื่อ, อีเมล, เบอร์โทร หรือชื่อจังหวัด/อำเภอที่ดูแล..."
          placeholderTextColor="#94A3B8"
          value={searchQuery}
          onChangeText={setSearchQuery}
        />

        {/* 4. Admins List */}
        {loading ? (
          <ActivityIndicator size="large" color="#FACC15" style={{ marginVertical: 24 }} />
        ) : (
          filteredAdmins.map((adm) => {
            const isOwner = adm.sub_role === 'super_admin';
            const isVerifier = adm.sub_role === 'verifier';
            return (
              <View key={adm.user_id} style={[styles.adminCard, !adm.is_active && styles.adminCardSuspended]}>
                <View style={styles.adminCardTop}>
                  <View style={styles.roleBadgeRow}>
                    <View
                      style={[
                        styles.rolePill,
                        isOwner ? styles.rolePillOwner : isVerifier ? styles.rolePillVerifier : styles.rolePillSupport,
                      ]}
                    >
                      <Text
                        style={[
                          styles.rolePillText,
                          isOwner ? { color: '#B45309' } : isVerifier ? { color: '#0369A1' } : { color: '#C2410C' },
                        ]}
                      >
                        {isOwner ? 'SUPER ADMIN' : isVerifier ? 'แอดมินตรวจสอบ' : 'แอดมินรับเรื่องร้องเรียน'}
                      </Text>
                    </View>

                    <View style={[styles.statusBadge, adm.is_active ? styles.statusActive : styles.statusInactive]}>
                      <Text style={[styles.statusText, adm.is_active ? { color: '#15803D' } : { color: '#EF4444' }]}>
                        {adm.is_active ? 'ใช้งานปกติ' : 'ระงับสิทธิ์'}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.adminIdText}>ID #{adm.user_id}</Text>
                </View>

                <Text style={styles.adminName}>{adm.full_name}</Text>
                <Text style={styles.adminContact}>
                  อีเมล: {adm.email} • โทร: {adm.phone}
                </Text>

                {/* Area Scope Banner */}
                <View style={styles.scopeBox}>
                  <TabIcon name="mapPin" size={16} color="#0F172A" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.scopeLabel}>
                      ขอบเขตพื้นที่ดูแล ({adm.area_scope.mode === 'all' ? 'ทุกโซน' : adm.area_scope.mode === 'province' ? 'โหมดทั้งจังหวัด (สูงสุด 2 จ.)' : 'โหมดรายอำเภอ (ข้ามจังหวัดได้ สูงสุด 2 จ.)'}):
                    </Text>
                    <Text style={styles.scopeValue}>{formatAdminAreaScope(adm.area_scope)}</Text>
                  </View>
                </View>

                {/* Permissions Matrix Preview */}
                <View style={styles.permTagsRow}>
                  {isOwner ? (
                    <View style={[styles.permTag, { borderColor: '#FDE047' }]}>
                      <Text style={[styles.permTagText, { color: '#B45309' }]}>
                        เข้าถึงทุกโซน • สร้าง/ลบแอดมิน • อนุมัติโอนเงิน & ดูบัญชี & รายได้ระบบ
                      </Text>
                    </View>
                  ) : isVerifier ? (
                    <>
                      <View style={styles.permTag}>
                        <Text style={styles.permTagText}>อนุมัติร้านค้า & ไรเดอร์ในโซน</Text>
                      </View>
                      <View style={styles.permTag}>
                        <Text style={styles.permTagText}>ตรวจแก้ไขบัญชี & สลิปในโซน</Text>
                      </View>
                      <View style={[styles.permTag, { borderColor: '#CBD5E1' }]}>
                        <Text style={[styles.permTagText, { color: '#475569' }]}>จำกัดห้ามโอนเงิน/เข้าบัญชีรายได้ระบบ</Text>
                      </View>
                    </>
                  ) : (
                    <>
                      <View style={styles.permTag}>
                        <Text style={styles.permTagText}>รับเรื่องร้องเรียน & ประสานงานในโซน</Text>
                      </View>
                      <View style={styles.permTag}>
                        <Text style={styles.permTagText}>ติดต่อลูกค้า-ร้าน-ไรเดอร์ & ปิดเคส</Text>
                      </View>
                      <View style={[styles.permTag, { borderColor: '#CBD5E1' }]}>
                        <Text style={[styles.permTagText, { color: '#475569' }]}>จำกัดห้ามอนุมัติร้าน/โอนเงิน</Text>
                      </View>
                    </>
                  )}
                </View>

                {/* Controls (Owner can edit own credentials; staff can edit all fields, suspend, or delete) */}
                {isOwner ? (
                  <View style={styles.adminActionsRow}>
                    <TouchableOpacity style={styles.editBtn} onPress={() => openEditModal(adm)}>
                      <Text style={styles.editBtnText}>แก้ไขข้อมูล / Email / รหัสผ่าน (Super Admin)</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={styles.adminActionsRow}>
                    <TouchableOpacity style={styles.editBtn} onPress={() => openEditModal(adm)}>
                      <Text style={styles.editBtnText}>แก้ไขข้อมูล / สิทธิ์ / โซน</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.toggleBtn} onPress={() => handleToggleActive(adm)}>
                      <Text style={styles.toggleBtnText}>{adm.is_active ? 'ระงับชั่วคราว' : 'เปิดใช้งาน'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.deleteBtn} onPress={() => handleDeleteAdmin(adm)}>
                      <Text style={styles.deleteBtnText}>ลบแอดมิน</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })
        )}

        {/* 5. Admin Access Audit Trail */}
        <View style={styles.auditSection}>
          <Text style={styles.auditTitle}>ประวัติการเปลี่ยนแปลงสิทธิ์แอดมิน (Admin Access Audit)</Text>
          {auditLogs.slice(0, 12).map((log) => (
            <View key={log.id} style={styles.auditRow}>
              <View style={styles.auditTop}>
                <Text style={styles.auditAction}>{log.action}</Text>
                <Text style={styles.auditTime}>
                  {new Date(log.created_at).toLocaleString('th-TH', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Text>
              </View>
              <Text style={styles.auditDetail}>
                โดย {log.actor_name} → เป้าหมาย: <Text style={{ color: '#0F172A', fontWeight: '700' }}>{log.target_name}</Text>
              </Text>
              {log.new_summary ? (
                <Text style={styles.auditSummary}>{log.new_summary}</Text>
              ) : null}
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Modal: Create / Edit Admin */}
      <Modal
        visible={formModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFormModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingAdmin
                  ? `แก้ไขข้อมูล & สิทธิ์: ${editingAdmin.full_name}`
                  : 'สร้างบัญชีแอดมินประจำโซนใหม่'}
              </Text>
              <TouchableOpacity onPress={() => setFormModalVisible(false)}>
                <TabIcon name="close" size={20} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 540 }} keyboardShouldPersistTaps="handled">
              {/* Credentials (Full Name, Phone, Email, Password — ALL editable by Super Admin) */}
              <Text style={styles.fieldLabel}>ชื่อ-นามสกุลผู้ดูแลระบบ</Text>
              <TextInput
                style={styles.fieldInput}
                placeholder="เช่น นายสมศักดิ์ ดูแลท่าคันโท"
                placeholderTextColor="#94A3B8"
                value={formName}
                onChangeText={setFormName}
              />

              <Text style={styles.fieldLabel}>เบอร์โทรศัพท์ (9-10 หลัก)</Text>
              <TextInput
                style={styles.fieldInput}
                placeholder="08xxxxxxxx"
                placeholderTextColor="#94A3B8"
                keyboardType="phone-pad"
                value={formPhone}
                onChangeText={setFormPhone}
              />

              <Text style={styles.fieldLabel}>อีเมลสำหรับเข้าสู่ระบบ (Email)</Text>
              <TextInput
                style={styles.fieldInput}
                placeholder="เช่น verifier.kalasin@dumri.app"
                placeholderTextColor="#94A3B8"
                keyboardType="email-address"
                autoCapitalize="none"
                value={formEmail}
                onChangeText={setFormEmail}
              />

              <Text style={styles.fieldLabel}>
                {editingAdmin ? 'ตั้งรหัสผ่านใหม่ (เว้นว่างหากใช้รหัสผ่านเดิม)' : 'กำหนดรหัสผ่านสำหรับล็อกอิน'}
              </Text>
              <TextInput
                style={styles.fieldInput}
                placeholder={editingAdmin ? 'กรอกอย่างน้อย 6 ตัวอักษรหากต้องการเปลี่ยนรหัสผ่าน' : 'อย่างน้อย 6 ตัวอักษร'}
                placeholderTextColor="#94A3B8"
                secureTextEntry
                autoCapitalize="none"
                value={formPassword}
                onChangeText={setFormPassword}
              />

              {editingAdmin?.sub_role === 'super_admin' ? (
                <View style={[styles.wholeProvBanner, { marginTop: 12, backgroundColor: '#F0FDF4', borderColor: '#86EFAC' }]}>
                  <Text style={[styles.wholeProvBannerText, { color: '#166534' }]}>
                    🛡️ บัญชีนี้คือ SUPER ADMIN (เจ้าของระบบ): การเปลี่ยนแปลงชื่อ เบอร์โทร อีเมล และรหัสผ่านจะบันทึกขึ้น Supabase Auth + ฐานข้อมูลจริง (public.users) และบันทึก Audit Log ทันที โดยสิทธิ์เจ้าของระบบทุกโซนยังคงอยู่ครบถ้วน
                  </Text>
                </View>
              ) : (
                <>
                  {/* Sub-role Selection */}
                  <Text style={styles.fieldLabel}>1. เลือกตำแหน่งและสิทธิ์ดูแล</Text>
                  <View style={styles.subRoleCol}>
                    <TouchableOpacity
                      style={[styles.subRoleOption, formSubRole === 'verifier' && styles.subRoleOptionActive]}
                      onPress={() => setFormSubRole('verifier')}
                    >
                      <Text style={[styles.subRoleTitle, formSubRole === 'verifier' && styles.subRoleTitleActive]}>
                        แอดมินตรวจสอบ (Verification Admin)
                      </Text>
                      <Text style={[styles.subRoleDesc, formSubRole === 'verifier' && styles.subRoleDescActive]}>
                        ตรวจสอบเอกสาร/หน้าร้าน/ใบขับขี่ และอนุมัติร้านค้า & ไรเดอร์เฉพาะในโซนที่กำหนด
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.subRoleOption, formSubRole === 'support' && styles.subRoleOptionActive]}
                      onPress={() => setFormSubRole('support')}
                    >
                      <Text style={[styles.subRoleTitle, formSubRole === 'support' && styles.subRoleTitleActive]}>
                        แอดมินรับเรื่องร้องเรียนแก้ปัญหา (Complaints / Support Admin)
                      </Text>
                      <Text style={[styles.subRoleDesc, formSubRole === 'support' && styles.subRoleDescActive]}>
                        รับเรื่องร้องเรียน ติดต่อประสานงานลูกค้า-ร้านค้า-ไรเดอร์ และแก้ไขปัญหาเฉพาะในโซนที่กำหนด
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {/* Multi-province / Cross-province Geographic Scope */}
                  <Text style={styles.fieldLabel}>2. กำหนดโซนพื้นที่ดูแล (ดูแลข้ามจังหวัดได้ สูงสุด 2 จังหวัด)</Text>
                  <View style={styles.scopeModeRow}>
                    <TouchableOpacity
                      style={[styles.scopeModeBtn, formScopeMode === 'districts' && styles.scopeModeBtnActive]}
                      onPress={() => {
                        setFormScopeMode('districts');
                        if (formDistrictCodes.length === 0 && selectedProvinces[0]?.districts[0]) {
                          setFormDistrictCodes([selectedProvinces[0].districts[0].code]);
                        }
                      }}
                    >
                      <Text style={[styles.scopeModeText, formScopeMode === 'districts' && styles.scopeModeTextActive]}>
                        เลือกอำเภอ (ข้ามจังหวัดได้ ≤ 2 จ.)
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.scopeModeBtn, formScopeMode === 'province' && styles.scopeModeBtnActive]}
                      onPress={() => {
                        setFormScopeMode('province');
                        setFormDistrictCodes([]);
                      }}
                    >
                      <Text style={[styles.scopeModeText, formScopeMode === 'province' && styles.scopeModeTextActive]}>
                        ทั้งจังหวัด (เลือกได้ 1–2 จังหวัด)
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {/* Multi-Province Selection Dropdown */}
                  <ProvinceMultiSelectDropdown
                    selectedCodes={formProvinceCodes}
                    maxProvinces={MAX_ADMIN_PROVINCES}
                    onToggleProvince={handleToggleProvince}
                    label={`เลือกจังหวัดที่ดูแล (สูงสุด ${MAX_ADMIN_PROVINCES} จังหวัด)`}
                  />

                  {/* Cross-province District multi-select dropdowns grouped per selected province */}
                  {formScopeMode === 'districts' ? (
                    <View style={{ marginTop: 8, gap: 10 }}>
                      {selectedProvinces.map((prov) => (
                        <DistrictMultiSelectDropdown
                          key={prov.code}
                          provinceCode={prov.code}
                          selectedDistrictCodes={formDistrictCodes}
                          onToggleDistrict={handleToggleDistrict}
                          onSetDistrictsForProvince={handleSetDistrictsForProvince}
                        />
                      ))}
                    </View>
                  ) : null}

                  <View style={styles.wholeProvBanner}>
                    <Text style={styles.wholeProvBannerText}>
                      📍 สรุปขอบเขตพื้นที่ดูแล: {previewScopeLabel}
                    </Text>
                  </View>
                </>
              )}
            </ScrollView>

            <View style={[styles.modalFooter, { paddingBottom: sheetBottomPad }]}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setFormModalVisible(false)}>
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalSaveBtn}
                disabled={savingAdmin}
                onPress={handleSaveAdmin}
              >
                {savingAdmin ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.modalSaveText}>
                    {editingAdmin ? 'บันทึกการเปลี่ยนแปลง' : 'สร้างแอดมินทันที'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal: Edit Owner Personal Bank Account */}
      <Modal
        visible={bankModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setBankModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>ตั้งค่าบัญชีส่วนตัว Super Admin สำหรับโอนจ่าย</Text>
              <TouchableOpacity onPress={() => setBankModalVisible(false)}>
                <TabIcon name="close" size={20} color="#475569" />
              </TouchableOpacity>
            </View>

            <Text style={styles.fieldLabel}>ชื่อธนาคาร</Text>
            <TextInput
              style={styles.fieldInput}
              value={bankName}
              onChangeText={setBankName}
              placeholder="เช่น ธนาคารกสิกรไทย (KBank)"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.fieldLabel}>เลขที่บัญชี</Text>
            <TextInput
              style={styles.fieldInput}
              value={accountNumber}
              onChangeText={setAccountNumber}
              placeholder="xxx-x-xxxxx-x"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.fieldLabel}>ชื่อบัญชี</Text>
            <TextInput
              style={styles.fieldInput}
              value={accountHolderName}
              onChangeText={setAccountHolderName}
              placeholder="ชื่อ-นามสกุล เจ้าของบัญชี"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.fieldLabel}>PromptPay (ถ้ามี)</Text>
            <TextInput
              style={styles.fieldInput}
              value={promptpayId}
              onChangeText={setPromptpayId}
              placeholder="08xxxxxxxx"
              placeholderTextColor="#94A3B8"
            />

            <View style={[styles.modalFooter, { paddingBottom: sheetBottomPad }]}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setBankModalVisible(false)}>
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSaveBtn} disabled={savingBank} onPress={handleSaveBankConfig}>
                {savingBank ? <ActivityIndicator color="#000000" /> : <Text style={styles.modalSaveText}>บันทึกบัญชี</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Super Admin Financial Settings Modal */}
      <SuperAdminFeeSettingsModal
        visible={feeSettingsModalVisible}
        onClose={() => setFeeSettingsModalVisible(false)}
        adminAccess={adminAccess}
        onSaved={setPlatformSettings}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 16,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 12,
  },
  headerTitle: { color: '#0F172A', fontSize: 18, ...makeFontStyle('900') },
  headerSub: { color: '#475569', fontSize: 12, marginTop: 2, ...makeFontStyle('500') },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: { padding: 16, paddingBottom: 40, gap: 14 },
  securityNoticeCard: {
    flexDirection: 'row',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#FDE047',
    alignItems: 'flex-start',
  },
  securityNoticeTitle: { color: '#B45309', fontSize: 13, ...makeFontStyle('800') },
  securityNoticeSub: { color: '#334155', fontSize: 12, marginTop: 3, lineHeight: 18 },
  bankConfigCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#86EFAC',
    padding: 14,
    gap: 12,
  },
  bankConfigTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  bankIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bankConfigTitle: { color: '#15803D', fontSize: 13, ...makeFontStyle('800') },
  bankConfigSub: { color: '#475569', fontSize: 11, marginTop: 2 },
  editBankBtn: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#22C55E',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  editBankBtnText: { color: '#15803D', fontSize: 12, ...makeFontStyle('800') },
  bankDetailBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 10,
    gap: 4,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  bankDetailLine: { color: '#475569', fontSize: 12 },
  bankDetailBold: { color: '#0F172A', ...makeFontStyle('800') },
  feeSettingsCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#FDE047',
    padding: 14,
    gap: 12,
  },
  feeSettingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  feeSettingsIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  feeSettingsTitle: {
    color: '#B45309',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  feeSettingsSub: {
    color: '#475569',
    fontSize: 11,
    marginTop: 2,
    lineHeight: 16,
  },
  editFeeBtn: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  editFeeBtnText: {
    color: '#B45309',
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  feeSettingsGrid: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FDE047',
    gap: 6,
  },
  feeItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  feeItemLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
  },
  feeItemValue: {
    color: '#B45309',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  actionToolbar: { gap: 10 },
  createAdminBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  createAdminBtnText: { color: '#000000', fontSize: 14, ...makeFontStyle('900') },
  statsMiniRow: { flexDirection: 'row', gap: 10 },
  miniStat: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 10,
    alignItems: 'center',
  },
  miniStatNum: { color: '#0F172A', fontSize: 18, ...makeFontStyle('900', 'inter') },
  miniStatLabel: { color: '#475569', fontSize: 11, marginTop: 2 },
  filterRow: { gap: 8 },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterPillActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  filterPillText: { color: '#475569', fontSize: 12, ...makeFontStyle('700') },
  filterPillTextActive: { color: '#000000', ...makeFontStyle('800') },
  searchInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: '#0F172A',
    fontSize: 13,
  },
  adminCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  adminCardSuspended: { borderColor: '#FCA5A5', opacity: 0.8 },
  adminCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  roleBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rolePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  rolePillOwner: { backgroundColor: '#FEF9C3', borderColor: '#FDE047' },
  rolePillVerifier: { backgroundColor: '#DBEAFE', borderColor: '#7DD3FC' },
  rolePillSupport: { backgroundColor: '#FEF9C3', borderColor: '#C2410C' },
  rolePillText: { fontSize: 11, ...makeFontStyle('800') },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusActive: { backgroundColor: '#DCFCE7' },
  statusInactive: { backgroundColor: '#FEE2E2' },
  statusText: { fontSize: 11, ...makeFontStyle('700') },
  adminIdText: { color: '#64748B', fontSize: 11, ...makeFontStyle('700', 'inter') },
  adminName: { color: '#0F172A', fontSize: 16, ...makeFontStyle('800') },
  adminContact: { color: '#475569', fontSize: 12 },
  scopeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  scopeLabel: { color: '#475569', fontSize: 11 },
  scopeValue: { color: '#0F172A', fontSize: 13, ...makeFontStyle('800'), marginTop: 1 },
  permTagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  permTag: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  permTagText: { color: '#334155', fontSize: 11 },
  adminActionsRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  editBtn: {
    flex: 1.3,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  editBtnText: { color: '#0369A1', fontSize: 12, ...makeFontStyle('800') },
  toggleBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  toggleBtnText: { color: '#B45309', fontSize: 12, ...makeFontStyle('700') },
  deleteBtn: {
    flex: 0.9,
    backgroundColor: '#FEE2E2',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  deleteBtnText: { color: '#DC2626', fontSize: 12, ...makeFontStyle('800') },
  auditSection: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 10,
    marginTop: 6,
  },
  auditTitle: { color: '#B45309', fontSize: 14, ...makeFontStyle('800') },
  auditRow: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    gap: 3,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  auditTop: { flexDirection: 'row', justifyContent: 'space-between' },
  auditAction: { color: '#0369A1', fontSize: 11, ...makeFontStyle('800', 'inter') },
  auditTime: { color: '#64748B', fontSize: 11 },
  auditDetail: { color: '#475569', fontSize: 12 },
  auditSummary: { color: '#334155', fontSize: 11 },
  deniedBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 12 },
  deniedTitle: { color: '#0F172A', fontSize: 20, ...makeFontStyle('900'), textAlign: 'center' },
  deniedSub: { color: '#475569', fontSize: 13, textAlign: 'center', lineHeight: 20 },
  deniedBtn: {
    marginTop: 8,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  deniedBtnText: { color: '#000000', fontSize: 14, ...makeFontStyle('900') },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalBox: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: '#F8FAFC',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    gap: 10,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  modalTitle: { color: '#0F172A', fontSize: 16, ...makeFontStyle('900'), flex: 1, marginRight: 8 },
  fieldLabel: { color: '#0F172A', fontSize: 12, ...makeFontStyle('800'), marginTop: 8, marginBottom: 4 },
  fieldSubLabel: { color: '#475569', fontSize: 12, marginTop: 8, marginBottom: 6 },
  fieldInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#0F172A',
    fontSize: 14,
  },
  subRoleCol: { gap: 8 },
  subRoleOption: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
  },
  subRoleOptionActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  subRoleTitle: { color: '#0F172A', fontSize: 13, ...makeFontStyle('800') },
  subRoleTitleActive: { color: '#000000', fontSize: 13, ...makeFontStyle('900') },
  subRoleDesc: { color: '#475569', fontSize: 11, marginTop: 3 },
  subRoleDescActive: { color: '#18181B', fontSize: 11, marginTop: 3, ...makeFontStyle('700') },
  scopeModeRow: { flexDirection: 'row', gap: 8 },
  scopeModeBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  scopeModeBtnActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  scopeModeText: { color: '#475569', fontSize: 12, ...makeFontStyle('700') },
  scopeModeTextActive: { color: '#000000', ...makeFontStyle('900') },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  geoChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  geoChipActive: { backgroundColor: '#FACC15', borderColor: '#FACC15' },
  geoDistrictActive: { backgroundColor: '#DCFCE7', borderColor: '#22C55E' },
  geoChipText: { color: '#334155', fontSize: 12 },
  geoChipTextActive: { color: '#000000', ...makeFontStyle('800') },
  wholeProvBanner: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 10,
    padding: 10,
    marginTop: 8,
  },
  wholeProvBannerText: { color: '#15803D', fontSize: 12, lineHeight: 18 },
  modalFooter: { flexDirection: 'row', gap: 10, marginTop: 10 },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCancelText: { color: '#0F172A', fontSize: 14, ...makeFontStyle('700') },
  modalSaveBtn: {
    flex: 1.5,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalSaveText: { color: '#000000', fontSize: 14, ...makeFontStyle('900') },
});
