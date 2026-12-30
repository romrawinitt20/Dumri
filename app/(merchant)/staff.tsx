import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  Platform,
  TextInput,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { MerchantStaffService } from '../../src/services/merchantStaffService';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { TabIcon } from '../../src/components/TabIcon';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import {
  MERCHANT_PERMISSION_CATALOG,
  MERCHANT_ROLE_LABELS,
  canManageTargetStaff,
  getDefaultPermissionsForRole,
  sanitizeStaffPermissions,
  type MerchantBranch,
  type MerchantBranchScope,
  type MerchantStaffMember,
  type MerchantStaffPermissions,
  type MerchantStaffRolePreset,
} from '../../src/utils/merchantStaffRbac';
import { makeFontStyle } from '../../src/theme/typography';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';
import { switchModalSafely } from '../../src/utils/modalTransition';

type ScreenView = 'list' | 'form';
type RoleFilter = 'all' | MerchantStaffRolePreset | 'suspended';

const ASSIGNABLE_ROLES: MerchantStaffRolePreset[] = ['manager', 'supervisor', 'staff'];

export default function MerchantStaffScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { session, isOwner, can, loaded: sessionLoaded } = useMerchantStaffSession();
  const sheetBottomPad = useSafeSheetPadding(18);
  const merchantId = Number(profile?.id || 0);
  const shopName = profile?.full_name || 'ร้านค้า DUMRI';

  const [view, setView] = useState<ScreenView>('list');
  const [loading, setLoading] = useState(true);
  const [staffList, setStaffList] = useState<MerchantStaffMember[]>([]);
  const [branches, setBranches] = useState<MerchantBranch[]>([]);

  // Search & Filter (Screenshot 2)
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [filterSheetVisible, setFilterSheetVisible] = useState(false);

  // Add / Edit Form State (Screenshots 3, 4, 5)
  const [editingStaff, setEditingStaff] = useState<MerchantStaffMember | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPin, setStaffPin] = useState('');
  const [selectedRole, setSelectedRole] = useState<MerchantStaffRolePreset | null>(null);
  const [permissions, setPermissions] = useState<MerchantStaffPermissions>(
    getDefaultPermissionsForRole('staff')
  );
  const [branchScope, setBranchScope] = useState<MerchantBranchScope>('all');
  const [allowedBranchIds, setAllowedBranchIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const savingStaffRef = useRef(false);
  const deletingStaffRef = useRef(false);
  const togglingStaffIdsRef = useRef<Set<number>>(new Set());

  // Bottom Sheets (Screenshots 4 & 5)
  const [roleSheetVisible, setRoleSheetVisible] = useState(false);
  const [draftRole, setDraftRole] = useState<MerchantStaffRolePreset>('staff');
  const [branchSheetVisible, setBranchSheetVisible] = useState(false);
  const [draftScope, setDraftScope] = useState<MerchantBranchScope>('all');
  const [draftBranchIds, setDraftBranchIds] = useState<number[]>([]);

  const loadData = useCallback(async () => {
    if (!merchantId) {
      setStaffList([]);
      setBranches([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [sList, bList] = await Promise.all([
        MerchantStaffService.getStaffList(merchantId),
        MerchantStaffService.getBranches(merchantId, shopName),
      ]);
      setStaffList(sList);
      setBranches(bList);
    } finally {
      setLoading(false);
    }
  }, [merchantId, shopName]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredStaff = useMemo(() => {
    return staffList.filter((s) => {
      if (roleFilter === 'suspended' && s.status !== 'suspended') return false;
      if (
        roleFilter !== 'all' &&
        roleFilter !== 'suspended' &&
        s.role_preset !== roleFilter
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          String(s.staff_name || '').toLowerCase().includes(q) ||
          String(s.staff_phone || '').toLowerCase().includes(q) ||
          String(s.staff_email || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [staffList, roleFilter, searchQuery]);

  const openAddForm = () => {
    setEditingStaff(null);
    setStaffName('');
    setStaffPhone('');
    setStaffEmail('');
    setStaffPin('');
    setSelectedRole(null);
    setPermissions(getDefaultPermissionsForRole('staff'));
    setBranchScope('all');
    setAllowedBranchIds(branches.length > 0 ? [branches[0].id] : []);
    setView('form');
  };

  const openEditForm = (member: MerchantStaffMember) => {
    if (!canManageTargetStaff(session.role, member.role_preset)) {
      showAlert(
        'ไม่สามารถแก้ไขตำแหน่งนี้ได้',
        'คุณสามารถจัดการได้เฉพาะพนักงานที่มีตำแหน่งต่ำกว่าคุณเท่านั้น'
      );
      return;
    }
    setEditingStaff(member);
    setStaffName(member.staff_name);
    setStaffPhone(member.staff_phone);
    setStaffEmail(member.staff_email || '');
    setStaffPin('');
    setSelectedRole(member.role_preset);
    setPermissions(sanitizeStaffPermissions(member.role_preset, member.permissions));
    setBranchScope(member.branch_scope);
    setAllowedBranchIds([...member.allowed_branch_ids]);
    setView('form');
  };

  const openRoleSelector = () => {
    setDraftRole(selectedRole || 'staff');
    setRoleSheetVisible(true);
  };

  const handleHeaderBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(merchant)/profile' as any);
    }
  };

  const handleContinueFromRole = () => {
    setSelectedRole(draftRole);
    setPermissions(getDefaultPermissionsForRole(draftRole));
    setDraftScope(branchScope);
    setDraftBranchIds(
      allowedBranchIds.length > 0
        ? allowedBranchIds
        : branches.length > 0
        ? [branches[0].id]
        : []
    );
    switchModalSafely(
      () => setRoleSheetVisible(false),
      () => setBranchSheetVisible(true)
    );
  };

  const handleConfirmBranchScope = () => {
    if (draftScope === 'selected' && draftBranchIds.length === 0) {
      showAlert('กรุณาเลือกสาขา', 'โปรดเลือกอย่างน้อย 1 สาขาที่อนุญาตให้พนักงานเข้าถึง');
      return;
    }
    setBranchScope(draftScope);
    setAllowedBranchIds(draftScope === 'selected' ? draftBranchIds : []);
    setBranchSheetVisible(false);
  };

  const handleSaveStaff = async () => {
    if (!merchantId || saving || savingStaffRef.current) return;
    if (!selectedRole) {
      showAlert('กรุณาเลือกตำแหน่ง', 'โปรดกด "+ เลือกตำแหน่ง" เพื่อกำหนดสิทธิ์พนักงาน');
      return;
    }
    if (!canManageTargetStaff(session.role, selectedRole)) {
      showAlert('ไม่สามารถกำหนดตำแหน่งนี้ได้', 'คุณสามารถเพิ่มพนักงานได้เฉพาะตำแหน่งที่ต่ำกว่าคุณเท่านั้น');
      return;
    }
    savingStaffRef.current = true;
    setSaving(true);
    try {
      await MerchantStaffService.saveStaffMember(merchantId, {
        id: editingStaff?.id,
        staff_name: staffName.trim(),
        staff_phone: staffPhone.trim(),
        staff_email: staffEmail.trim() || null,
        pin: staffPin.trim() || undefined,
        role_preset: selectedRole,
        branch_scope: branchScope,
        allowed_branch_ids: allowedBranchIds,
        permissions,
        created_by_name: session.actorName,
      });
      await loadData();
      setView('list');
      showAlert(
        'บันทึกสำเร็จ',
        editingStaff
          ? `อัปเดตสิทธิ์ของ "${staffName.trim()}" เรียบร้อยแล้ว`
          : `เพิ่มพนักงาน "${staffName.trim()}" เรียบร้อยแล้ว สามารถสลับเข้าใช้งานได้ทันทีที่หน้าการตั้งค่า`
      );
    } catch (e: any) {
      showAlert('บันทึกไม่สำเร็จ', e?.message || 'กรุณาตรวจสอบข้อมูลอีกครั้ง');
    } finally {
      savingStaffRef.current = false;
      setSaving(false);
    }
  };

  const handleDeleteStaff = async (member: MerchantStaffMember) => {
    if (!merchantId || deletingStaffRef.current) return;
    if (!canManageTargetStaff(session.role, member.role_preset)) {
      showAlert('ไม่มีสิทธิ์ลบพนักงานรายนี้', 'สามารถลบได้เฉพาะตำแหน่งที่ต่ำกว่าคุณ');
      return;
    }
    showAlert(
      'ยืนยันลบพนักงาน',
      `ต้องการลบ "${member.staff_name}" ออกจากร้านใช่หรือไม่?`,
      [
        { text: 'ยกเลิก', style: 'cancel' },
        {
          text: 'ยืนยันลบ',
          style: 'destructive',
          onPress: async () => {
            if (deletingStaffRef.current) return;
            deletingStaffRef.current = true;
            try {
              await MerchantStaffService.deleteStaffMember(merchantId, member.id);
              await loadData();
              setView('list');
            } catch (e: any) {
              showAlert('ลบพนักงานไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
            } finally {
              deletingStaffRef.current = false;
            }
          },
        },
      ]
    );
  };

  if (!sessionLoaded) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={handleHeaderBack}
          >
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>รายชื่อพนักงาน</Text>
          <View style={{ width: 34 }} />
        </View>
        <View style={styles.emptyWrap}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
        </View>
      </SafeAreaView>
    );
  }

  // Hard Guard if someone without permission navigates directly to /(merchant)/staff
  if (!can('can_manage_staff')) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={handleHeaderBack}
          >
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>รายชื่อพนักงาน</Text>
          <View style={{ width: 34 }} />
        </View>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyTitle}>สงวนสิทธิ์เฉพาะเจ้าของร้าน / ผู้จัดการ</Text>
          <Text style={styles.emptySub}>
            บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้เข้าถึงการจัดการรายชื่อพนักงาน
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const canSaveForm =
    Boolean(staffName.trim()) &&
    staffPhone.replace(/\D/g, '').length >= 9 &&
    Boolean(selectedRole) &&
    (Boolean(editingStaff) || staffPin.replace(/\D/g, '').length >= 4);

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* ============================================================
          VIEW 1: STAFF LIST (Screenshot 2)
         ============================================================ */}
      {view === 'list' && (
        <>
          <View style={styles.topHeader}>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={handleHeaderBack}
            >
              <Text style={styles.backArrow}>←</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle}>รายชื่อพนักงาน</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <ScreenGuideHelpButton app="merchant" topic="merchant_staff_rbac" compact />
              <TouchableOpacity
                style={styles.filterIconBtn}
                onPress={() => setFilterSheetVisible(true)}
              >
                <Text style={styles.filterIconText}>
                  {roleFilter === 'all' ? '▽' : '▼'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Clean Search Bar (Screenshot 2) */}
          <View style={styles.searchBarWrap}>
            <TabIcon name="search" size={16} color={MERCHANT_COLORS.textSubtle} />
            <TextInput
              style={styles.searchInput}
              placeholder="ค้นหาด้วยชื่อพนักงานหรือหมายเลขโทรศัพท์"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery ? (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Text style={styles.clearText}>✕</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {loading ? (
            <View style={styles.emptyWrap}>
              <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
            </View>
          ) : filteredStaff.length === 0 ? (
            /* Exact Clean Empty State matching Screenshot 2 */
            <View style={styles.emptyWrap}>
              <View style={styles.emptyAvatarCircle}>
                <TabIcon name="user" size={34} color={MERCHANT_COLORS.textSubtle} />
              </View>
              <Text style={styles.emptyTitle}>
                {staffList.length === 0 ? 'คุณยังไม่มีพนักงาน' : 'ไม่พบพนักงานที่ค้นหา'}
              </Text>
              <Text style={styles.emptySub}>
                {staffList.length === 0
                  ? 'พนักงานที่คุณเพิ่มจะปรากฏที่นี่ โดยสามารถจำกัดสิทธิ์การใช้งานเฉพาะหน้าร้านค้าและแยกสาขาได้'
                  : 'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรองตำแหน่ง'}
              </Text>
              <TouchableOpacity style={styles.emptyAddBtn} onPress={openAddForm}>
                <Text style={styles.emptyAddBtnText}>เพิ่มพนักงาน</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <ScrollView
                style={styles.scrollView}
                contentContainerStyle={styles.listContent}
                showsVerticalScrollIndicator={false}
              >
                {filteredStaff.map((member) => {
                  const roleMeta = MERCHANT_ROLE_LABELS[member.role_preset];
                  const enabledPermCount = MERCHANT_PERMISSION_CATALOG.filter(
                    (p) => member.permissions?.[p.key]
                  ).length;
                  const canEdit = canManageTargetStaff(session.role, member.role_preset);
                  return (
                    <View key={member.id} style={styles.staffCard}>
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() => openEditForm(member)}
                        activeOpacity={0.78}
                      >
                        <View style={styles.staffCardTop}>
                          <Text style={styles.staffNameText}>{member.staff_name}</Text>
                          <View style={[styles.rolePill, { backgroundColor: roleMeta.badgeBg }]}>
                            <Text style={[styles.rolePillText, { color: roleMeta.badgeText }]}>
                              {roleMeta.title}
                            </Text>
                          </View>
                        </View>

                        <Text style={styles.staffPhoneText}>{member.staff_phone}</Text>

                        <View style={styles.staffMetaRow}>
                          <View style={styles.metaChip}>
                            <Text style={styles.metaChipText}>
                              {member.branch_scope === 'all'
                                ? 'ทุกสาขา'
                                : `${member.allowed_branch_ids.length} สาขาที่กำหนด`}
                            </Text>
                          </View>
                          <View style={styles.metaChip}>
                            <Text style={styles.metaChipText}>
                              {enabledPermCount}/8 สิทธิ์หน้าร้าน
                            </Text>
                          </View>
                          {member.status === 'suspended' && (
                            <View
                              style={[
                                styles.metaChip,
                                { backgroundColor: MERCHANT_COLORS.redBg },
                              ]}
                            >
                              <Text
                                style={[styles.metaChipText, { color: MERCHANT_COLORS.red }]}
                              >
                                ระงับใช้งาน
                              </Text>
                            </View>
                          )}
                        </View>
                      </TouchableOpacity>

                      {canEdit && (
                        <DumriSwitch
                          value={member.status === 'active'}
                          onValueChange={async (val) => {
                            if (!merchantId || togglingStaffIdsRef.current.has(member.id)) return;
                            togglingStaffIdsRef.current.add(member.id);
                            try {
                              const updated = await MerchantStaffService.toggleStaffStatus(
                                merchantId,
                                member.id,
                                val
                              );
                              setStaffList(updated);
                            } catch (e: any) {
                              showAlert('เปลี่ยนสถานะพนักงานไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
                            } finally {
                              togglingStaffIdsRef.current.delete(member.id);
                            }
                          }}
                        />
                      )}
                    </View>
                  );
                })}
              </ScrollView>

              <View style={styles.stickyBottomBar}>
                <TouchableOpacity style={styles.saveFullBtn} onPress={openAddForm}>
                  <Text style={styles.saveFullBtnText}>+ เพิ่มพนักงาน</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </>
      )}

      {/* ============================================================
          VIEW 2: ADD / EDIT STAFF FORM (Screenshots 3, 4, 5)
         ============================================================ */}
      {view === 'form' && (
        <>
          <View style={styles.topHeader}>
            <TouchableOpacity style={styles.backBtn} onPress={() => setView('list')}>
              <Text style={styles.backArrow}>←</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle}>
              {editingStaff ? 'แก้ไขสิทธิ์พนักงาน' : 'เพิ่มพนักงาน'}
            </Text>
            <View style={{ width: 34 }} />
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.formScrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Basic Info Card (Screenshot 3) */}
            <View style={styles.formBlock}>
              <Text style={styles.formFieldTitle}>ชื่อพนักงาน *</Text>
              <TextInput
                style={styles.cleanFieldInput}
                placeholder="กรอกชื่อ-นามสกุล"
                placeholderTextColor={MERCHANT_COLORS.textSubtle}
                value={staffName}
                onChangeText={setStaffName}
              />

              <View style={styles.fieldDivider} />

              <Text style={styles.formFieldTitle}>หมายเลขโทรศัพท์ *</Text>
              <TextInput
                style={styles.cleanFieldInput}
                placeholder="08X-XXX-XXXX"
                placeholderTextColor={MERCHANT_COLORS.textSubtle}
                keyboardType="phone-pad"
                value={staffPhone}
                onChangeText={setStaffPhone}
              />

              <View style={styles.fieldDivider} />

              <Text style={styles.formFieldTitle}>
                รหัส PIN พนักงานสำหรับสลับใช้งานหน้าร้าน (4–6 หลัก){editingStaff ? ' (เว้นว่างหากไม่เปลี่ยน)' : ' *'}
              </Text>
              <TextInput
                style={styles.cleanFieldInput}
                placeholder="กำหนดรหัส PIN 4–6 หลัก"
                placeholderTextColor={MERCHANT_COLORS.textSubtle}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={6}
                value={staffPin}
                onChangeText={(v) => setStaffPin(v.replace(/[^0-9]/g, ''))}
              />

              <View style={styles.fieldDivider} />

              <Text style={styles.formFieldTitle}>อีเมล (ไม่บังคับ)</Text>
              <TextInput
                style={styles.cleanFieldInput}
                placeholder="staff@example.com"
                placeholderTextColor={MERCHANT_COLORS.textSubtle}
                keyboardType="email-address"
                autoCapitalize="none"
                value={staffEmail}
                onChangeText={setStaffEmail}
              />
            </View>

            {/* Security Notice Banner (Screenshot 3) */}
            <View style={styles.noticeRow}>
              <Text style={styles.noticeIcon}>ⓘ</Text>
              <Text style={styles.noticeText}>
                พนักงานจะใช้งานได้เฉพาะหน้าร้านค้าตามสิทธิ์ที่เจ้าของร้านกำหนด ไม่สามารถถอนเงิน เปลี่ยนบัญชี หรือเข้าถึงระบบหลังบ้าน DUMRI ได้
              </Text>
            </View>

            {/* Role & Branch Scope Card (Screenshot 3 -> 4 -> 5) */}
            <View style={styles.formBlock}>
              <Text style={styles.formFieldTitle}>ตำแหน่งและสาขาที่เข้าถึง *</Text>

              {!selectedRole ? (
                <TouchableOpacity style={styles.pickRoleBtn} onPress={openRoleSelector}>
                  <Text style={styles.pickRoleBtnText}>+ เลือกตำแหน่ง</Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.selectedSummaryBox}>
                  <View style={styles.summaryLine}>
                    <View>
                      <Text style={styles.summaryLabel}>ตำแหน่ง</Text>
                      <Text style={styles.summaryVal}>
                        {MERCHANT_ROLE_LABELS[selectedRole].title}
                      </Text>
                    </View>
                    <TouchableOpacity onPress={openRoleSelector}>
                      <Text style={styles.changeLinkText}>เปลี่ยนตำแหน่ง</Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.fieldDivider} />

                  <View style={styles.summaryLine}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.summaryLabel}>ขอบเขตสาขา</Text>
                      <Text style={styles.summaryVal}>
                        {branchScope === 'all'
                          ? 'เข้าถึงได้ทุกร้านค้า/สาขา (รวมสาขาในอนาคต)'
                          : `เฉพาะ ${allowedBranchIds.length} สาขาที่เลือก`}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => {
                        setDraftScope(branchScope);
                        setDraftBranchIds(allowedBranchIds);
                        setBranchSheetVisible(true);
                      }}
                    >
                      <Text style={styles.changeLinkText}>เลือกสาขา</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            {/* Granular 8-Permission Matrix (Customizable per Staff!) */}
            {selectedRole && (
              <View style={styles.formBlock}>
                <Text style={styles.formFieldTitle}>
                  สิทธิ์การใช้งานในหน้าร้านค้า (ปรับเปิด/ปิดรายหัวข้อได้)
                </Text>
                <Text style={styles.permSubNote}>
                  ตั้งค่าเริ่มต้นตามตำแหน่ง "{MERCHANT_ROLE_LABELS[selectedRole].title}" แล้ว — เจ้าของร้านสามารถปรับเพิ่มหรือลดรายข้อได้ทันที
                </Text>

                {MERCHANT_PERMISSION_CATALOG.map((perm) => {
                  // Only owners can delegate manage_staff
                  const disabledManageStaff = perm.key === 'can_manage_staff' && !isOwner;
                  return (
                    <View key={perm.key} style={styles.permRow}>
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.permLabel}>{perm.label}</Text>
                        <Text style={styles.permDesc}>{perm.description}</Text>
                      </View>
                      <DumriSwitch
                        value={Boolean(permissions[perm.key])}
                        disabled={disabledManageStaff}
                        onValueChange={(val) =>
                          setPermissions((prev) =>
                            sanitizeStaffPermissions(selectedRole, {
                              ...prev,
                              [perm.key]: val,
                            })
                          )
                        }
                      />
                    </View>
                  );
                })}

                {/* Unbypassable Owner-Only Lock Box */}
                <View style={styles.ownerLockCard}>
                  <Text style={styles.ownerLockTitle}>
                    🔒 สิทธิ์สงวนเฉพาะเจ้าของร้านเท่านั้น (ล็อกถาวร)
                  </Text>
                  <Text style={styles.ownerLockDesc}>
                    • กระเป๋าเงินร้านค้า & การแจ้งถอนเงิน{'\n'}
                    • เปลี่ยนแปลงเลขที่บัญชีธนาคารรับโอน{'\n'}
                    • ลบร้านค้าและบัญชีถาวร
                  </Text>
                </View>
              </View>
            )}

            {editingStaff && (
              <TouchableOpacity
                style={styles.deleteStaffBtn}
                onPress={() => handleDeleteStaff(editingStaff)}
              >
                <Text style={styles.deleteStaffText}>ลบพนักงานรายนี้ออกจากร้าน</Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          <View style={styles.stickyBottomBar}>
            <TouchableOpacity
              style={[styles.saveFullBtn, (!canSaveForm || saving) && styles.saveFullBtnDisabled]}
              onPress={handleSaveStaff}
              disabled={!canSaveForm || saving}
            >
              <Text
                style={[
                  styles.saveFullBtnText,
                  (!canSaveForm || saving) && { color: MERCHANT_COLORS.textSubtle },
                ]}
              >
                {saving ? 'กำลังบันทึก...' : 'บันทึก'}
              </Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {/* ============================================================
          BOTTOM SHEET 1: ROLE SELECTOR (Screenshot 4)
         ============================================================ */}
      <Modal
        visible={roleSheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setRoleSheetVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetTopBar}>
              <View style={{ width: 28 }} />
              <Text style={styles.sheetTitle}>ตำแหน่ง</Text>
              <TouchableOpacity onPress={() => setRoleSheetVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>

            {ASSIGNABLE_ROLES.filter((r) => canManageTargetStaff(session.role, r)).map((role) => {
              const meta = MERCHANT_ROLE_LABELS[role];
              const selected = draftRole === role;
              return (
                <TouchableOpacity
                  key={role}
                  style={[styles.radioCard, selected && styles.radioCardActive]}
                  onPress={() => setDraftRole(role)}
                  activeOpacity={0.8}
                >
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={styles.radioTitle}>{meta.title}</Text>
                    <Text style={styles.radioSub}>{meta.subtitle}</Text>
                  </View>
                  <View style={[styles.radioOuter, selected && styles.radioOuterActive]}>
                    {selected && <View style={styles.radioInner} />}
                  </View>
                </TouchableOpacity>
              );
            })}

            <TouchableOpacity style={styles.saveFullBtn} onPress={handleContinueFromRole}>
              <Text style={styles.saveFullBtnText}>ดำเนินการต่อ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ============================================================
          BOTTOM SHEET 2: BRANCH SCOPE SELECTOR (Screenshot 5)
         ============================================================ */}
      <Modal
        visible={branchSheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setBranchSheetVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetTopBar}>
              <TouchableOpacity
                onPress={() => {
                  switchModalSafely(
                    () => setBranchSheetVisible(false),
                    () => setRoleSheetVisible(true)
                  );
                }}
              >
                <Text style={styles.sheetBack}>‹</Text>
              </TouchableOpacity>
              <Text style={styles.sheetTitle}>เลือกร้านค้า/สาขาที่ให้เข้าถึง</Text>
              <TouchableOpacity onPress={() => setBranchSheetVisible(false)}>
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.radioCard, draftScope === 'all' && styles.radioCardActive]}
              onPress={() => setDraftScope('all')}
            >
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={styles.radioTitle}>เข้าถึงได้ทุกร้านค้า/สาขา</Text>
                <Text style={styles.radioSub}>
                  เข้าถึงได้ทุกร้านค้า/สาขาภายใต้เจ้าของนี้ รวมถึงร้านค้า/สาขาที่จะเปิดเพิ่มในอนาคต
                </Text>
              </View>
              <View style={[styles.radioOuter, draftScope === 'all' && styles.radioOuterActive]}>
                {draftScope === 'all' && <View style={styles.radioInner} />}
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.radioCard, draftScope === 'selected' && styles.radioCardActive]}
              onPress={() => setDraftScope('selected')}
            >
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={styles.radioTitle}>เข้าถึงได้บางร้านค้า/สาขาที่กำหนด</Text>
                <Text style={styles.radioSub}>
                  เลือกร้านค้า/สาขาเฉพาะที่จะให้พนักงานนี้เข้าถึงได้
                </Text>
              </View>
              <View
                style={[styles.radioOuter, draftScope === 'selected' && styles.radioOuterActive]}
              >
                {draftScope === 'selected' && <View style={styles.radioInner} />}
              </View>
            </TouchableOpacity>

            {draftScope === 'selected' && (
              <ScrollView style={{ maxHeight: 180, marginBottom: 10 }}>
                {branches.map((b) => {
                  const checked = draftBranchIds.includes(b.id);
                  return (
                    <TouchableOpacity
                      key={b.id}
                      style={[styles.branchCheckRow, checked && styles.branchCheckRowActive]}
                      onPress={() =>
                        setDraftBranchIds((prev) =>
                          prev.includes(b.id)
                            ? prev.filter((id) => id !== b.id)
                            : [...prev, b.id]
                        )
                      }
                    >
                      <View style={[styles.checkSquare, checked && styles.checkSquareActive]}>
                        {checked && <Text style={styles.checkTick}>✓</Text>}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.branchCheckName}>{b.branch_name}</Text>
                        <Text style={styles.branchCheckSub}>
                          {b.address_text || (b.is_primary ? 'สาขาหลัก' : b.branch_code)}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            <TouchableOpacity style={styles.saveFullBtn} onPress={handleConfirmBranchScope}>
              <Text style={styles.saveFullBtnText}>ดำเนินการต่อ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Filter Bottom Sheet */}
      <Modal
        visible={filterSheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setFilterSheetVisible(false)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFilterSheetVisible(false)} />
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <Text style={[styles.sheetTitle, { marginBottom: 10 }]}>กรองรายชื่อพนักงาน</Text>
            {[
              { k: 'all' as RoleFilter, l: 'ทั้งหมด' },
              { k: 'manager' as RoleFilter, l: 'ผู้จัดการ' },
              { k: 'supervisor' as RoleFilter, l: 'หัวหน้าพนักงาน' },
              { k: 'staff' as RoleFilter, l: 'พนักงานทั่วไป' },
              { k: 'suspended' as RoleFilter, l: 'ระงับใช้งาน' },
            ].map((opt) => (
              <TouchableOpacity
                key={opt.k}
                style={styles.filterOptionRow}
                onPress={() => {
                  setRoleFilter(opt.k);
                  setFilterSheetVisible(false);
                }}
              >
                <Text
                  style={[
                    styles.filterOptionText,
                    roleFilter === opt.k && { color: MERCHANT_COLORS.navy, ...makeFontStyle('800') },
                  ]}
                >
                  {opt.l}
                </Text>
                {roleFilter === opt.k && <Text style={styles.filterTick}>✓</Text>}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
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
  filterIconBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterIconText: {
    fontSize: 16,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
  },
  clearText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textMuted,
    paddingHorizontal: 6,
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emptyAvatarCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: MERCHANT_COLORS.surface,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  emptySub: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  emptyAddBtn: {
    marginTop: 18,
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  emptyAddBtnText: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  scrollView: {
    flex: 1,
  },
  listContent: {
    padding: 12,
    paddingBottom: 24,
    gap: 10,
  },
  staffCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 14,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  staffCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  staffNameText: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  rolePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  rolePillText: {
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  staffPhoneText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 3,
  },
  staffMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  metaChip: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  metaChipText: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  // Form (Screenshot 3)
  formScrollContent: {
    paddingBottom: 28,
    gap: 10,
  },
  formBlock: {
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  formFieldTitle: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  cleanFieldInput: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    paddingVertical: 10,
  },
  fieldDivider: {
    height: 1,
    backgroundColor: MERCHANT_COLORS.divider,
    marginVertical: 8,
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: MERCHANT_COLORS.goldBorder,
  },
  noticeIcon: {
    fontSize: 14,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  noticeText: {
    flex: 1,
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    lineHeight: 17,
    ...makeFontStyle('600'),
  },
  pickRoleBtn: {
    marginTop: 14,
    paddingVertical: 14,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
    alignItems: 'center',
  },
  pickRoleBtnText: {
    fontSize: 15,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  selectedSummaryBox: {
    marginTop: 10,
    padding: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  summaryLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  summaryLabel: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textMuted,
  },
  summaryVal: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    marginTop: 2,
    ...makeFontStyle('800'),
  },
  changeLinkText: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  permSubNote: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 3,
    marginBottom: 8,
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  permLabel: {
    fontSize: 13.5,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  permDesc: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
    lineHeight: 16,
  },
  ownerLockCard: {
    marginTop: 14,
    padding: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.redBg,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.redBorder,
  },
  ownerLockTitle: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('800'),
  },
  ownerLockDesc: {
    fontSize: 11.5,
    color: '#7F1D1D',
    marginTop: 4,
    lineHeight: 18,
  },
  deleteStaffBtn: {
    marginHorizontal: 16,
    marginTop: 6,
    paddingVertical: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.redBorder,
    backgroundColor: MERCHANT_COLORS.redBg,
    alignItems: 'center',
  },
  deleteStaffText: {
    fontSize: 13.5,
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('800'),
  },
  stickyBottomBar: {
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 28 : 14,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  saveFullBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 14,
    alignItems: 'center',
  },
  saveFullBtnDisabled: {
    backgroundColor: MERCHANT_COLORS.border,
  },
  saveFullBtnText: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  // Bottom Sheets (Screenshots 4 & 5)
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
  sheetTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sheetBack: {
    fontSize: 26,
    color: MERCHANT_COLORS.navy,
    paddingHorizontal: 4,
    ...makeFontStyle('700'),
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
  radioCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: MERCHANT_RADIUS.md,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    backgroundColor: MERCHANT_COLORS.surface,
    marginBottom: 10,
  },
  radioCardActive: {
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
  },
  radioTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  radioSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 4,
    lineHeight: 17,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: MERCHANT_COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: {
    borderColor: MERCHANT_COLORS.goldDark,
  },
  radioInner: {
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: MERCHANT_COLORS.goldDark,
  },
  branchCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    marginBottom: 8,
  },
  branchCheckRowActive: {
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
  },
  checkSquare: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: MERCHANT_COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkSquareActive: {
    backgroundColor: MERCHANT_COLORS.gold,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  checkTick: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  branchCheckName: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  branchCheckSub: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textMuted,
  },
  filterOptionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  filterOptionText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  filterTick: {
    fontSize: 15,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('900'),
  },
});
