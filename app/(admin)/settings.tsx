import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';
import { TabIcon, type TabIconName } from '../../src/components/TabIcon';
import { DumriPolicyModal, type PolicyTab } from '../../src/components/DumriPolicyModal';
import { ZoneUnlockModal } from '../../src/components/ZoneUnlockModal';
import { SuperAdminFeeSettingsModal } from '../../src/components/SuperAdminFeeSettingsModal';
import { SystemFeatureFlagsModal } from '../../src/components/SystemFeatureFlagsModal';
import {
  AdminManagementService,
  getAdminSubRoleLabel,
} from '../../src/services/adminManagementService';
import { formatAdminAreaScope } from '../../src/constants/thaiGeography';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../../src/constants/merchantTheme';
import { makeFontStyle } from '../../src/theme/typography';

interface SettingTile {
  id: string;
  label: string;
  icon: TabIconName;
  iconColor: string;
  tileBg: string;
  onPress: () => void;
}

export default function AdminSettingsScreen() {
  const router = useRouter();
  const { adminAccess, signOut } = useAuth();
  const [zoneUnlockVisible, setZoneUnlockVisible] = useState(false);
  const [feeModalVisible, setFeeModalVisible] = useState(false);
  const [feeModalTab, setFeeModalTab] = useState<'all' | 'delivery' | 'gp'>('all');
  const [featureFlagsVisible, setFeatureFlagsVisible] = useState(false);
  const [policyVisible, setPolicyVisible] = useState(false);
  const [policyTab, setPolicyTab] = useState<PolicyTab>('terms');

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin';
  const canAppUsage = AdminManagementService.hasCapability(adminAccess, 'view_app_usage');
  const canVerify = AdminManagementService.hasCapability(adminAccess, 'verify_entities');
  const canWithdraw = AdminManagementService.hasCapability(adminAccess, 'approve_withdrawals');
  const canComplaints = AdminManagementService.hasCapability(adminAccess, 'handle_complaints');
  const canLedger = AdminManagementService.hasCapability(adminAccess, 'view_ledger');
  const canManageAdmins = AdminManagementService.hasCapability(adminAccess, 'manage_admins');

  useEffect(() => {
    if (adminAccess && !isSuperAdmin) {
      router.replace(getDefaultAdminRoute(adminAccess) as any);
    }
  }, [adminAccess, isSuperAdmin, router]);

  const tiles: SettingTile[] = [
    ...(canManageAdmins
      ? [
          {
            id: 'admins',
            label: 'ทีมแอดมิน & โซน',
            icon: 'shield' as TabIconName,
            iconColor: MERCHANT_COLORS.navy,
            tileBg: MERCHANT_COLORS.goldSoft,
            onPress: () => router.push('/(admin)/admins' as any),
          },
          {
            id: 'zones',
            label: 'ปลดล็อกพื้นที่',
            icon: 'mapPin' as TabIconName,
            iconColor: MERCHANT_COLORS.blue,
            tileBg: MERCHANT_COLORS.blueBg,
            onPress: () => setZoneUnlockVisible(true),
          },
          {
            id: 'fees',
            label: 'ตั้งค่า GP/ค่าระบบ',
            icon: 'percent' as TabIconName,
            iconColor: MERCHANT_COLORS.red,
            tileBg: MERCHANT_COLORS.redBg,
            onPress: () => {
              setFeeModalTab('all');
              setFeeModalVisible(true);
            },
          },
          {
            id: 'delivery_rates',
            label: 'ปรับแก้ค่าส่งทุกบริการ',
            icon: 'scooter' as TabIconName,
            iconColor: '#B45309',
            tileBg: '#FEF9C3',
            onPress: () => {
              setFeeModalTab('delivery');
              setFeeModalVisible(true);
            },
          },
        ]
      : []),
    ...(canLedger
      ? [
          {
            id: 'compliance',
            label: 'หลักฐานหน่วยงานรัฐ',
            icon: 'bank' as TabIconName,
            iconColor: MERCHANT_COLORS.emerald,
            tileBg: MERCHANT_COLORS.emeraldBg,
            onPress: () => router.push('/(admin)/compliance' as any),
          },
          {
            id: 'ledger',
            label: 'บัญชี & ภาษี',
            icon: 'orders' as TabIconName,
            iconColor: MERCHANT_COLORS.blue,
            tileBg: MERCHANT_COLORS.blueBg,
            onPress: () => router.push('/(admin)/ledger' as any),
          },
        ]
      : []),
    ...(canVerify || canWithdraw
      ? [
          {
            id: 'verify',
            label: canWithdraw ? 'ตรวจ & โอนเงิน' : 'ตรวจอนุมัติ',
            icon: 'check' as TabIconName,
            iconColor: MERCHANT_COLORS.teal,
            tileBg: MERCHANT_COLORS.tealBg,
            onPress: () => router.push('/(admin)/verify' as any),
          },
        ]
      : []),
    ...(canVerify || canComplaints || isSuperAdmin
      ? [
          {
            id: 'community_sos',
            label: 'ชุมชน & SOS',
            icon: 'shield' as TabIconName,
            iconColor: '#DC2626',
            tileBg: '#FEF2F2',
            onPress: () => router.push('/(admin)/community-sos' as any),
          },
        ]
      : []),
    ...(canComplaints
      ? [
          {
            id: 'complaints',
            label: 'เรื่องร้องเรียน',
            icon: 'bell' as TabIconName,
            iconColor: MERCHANT_COLORS.amber,
            tileBg: MERCHANT_COLORS.amberBg,
            onPress: () => router.push('/(admin)/complaints' as any),
          },
        ]
      : []),
    {
      id: 'policy_guide',
      label: 'คู่มือกฎ & เกณฑ์เคลม',
      icon: 'book' as TabIconName,
      iconColor: '#0369A1',
      tileBg: '#E0F2FE',
      onPress: () => router.push('/(admin)/policy-guide' as any),
    },
    ...(canAppUsage
      ? [
          {
            id: 'app_usage',
            label: 'คนใช้งาน 3 แอป',
            icon: 'analytics' as TabIconName,
            iconColor: '#1D4ED8',
            tileBg: '#DBEAFE',
            onPress: () => router.push('/(admin)/app-usage' as any),
          },
        ]
      : []),
    ...(isSuperAdmin
      ? [
          {
            id: 'investors_manage',
            label: 'รายงานผู้ถือหุ้น & ปันผล',
            icon: 'shareholders' as TabIconName,
            iconColor: MERCHANT_COLORS.navy,
            tileBg: MERCHANT_COLORS.goldSoft,
            onPress: () => router.push('/(admin)/investors-manage' as any),
          },
          {
            id: 'feature_flags',
            label: 'เปิด-ปิดฟีเจอร์',
            icon: 'settings' as TabIconName,
            iconColor: MERCHANT_COLORS.navy,
            tileBg: MERCHANT_COLORS.goldSoft,
            onPress: () => setFeatureFlagsVisible(true),
          },
        ]
      : []),
  ];

  if (!isSuperAdmin) return null;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          activeOpacity={0.75}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>การตั้งค่าระบบแอดมิน</Text>
        <View style={{ width: 34 }} />
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Identity Header */}
        <View style={styles.identityCard}>
          <View style={styles.avatarCircle}>
            <TabIcon name="shield" size={22} color={MERCHANT_COLORS.gold} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.adminName} numberOfLines={1}>
              {adminAccess?.full_name || 'ผู้ดูแลระบบ DUMRI'}
            </Text>
            <Text style={styles.adminSub} numberOfLines={1}>
              {adminAccess ? getAdminSubRoleLabel(adminAccess.sub_role) : 'แอดมิน'} •{' '}
              {formatAdminAreaScope(adminAccess?.area_scope)}
            </Text>
          </View>
        </View>

        {/* Clean 4-Column Settings Icon Grid */}
        <View style={styles.gridCard}>
          <View style={styles.gridWrap}>
            {tiles.map((tile) => (
              <TouchableOpacity
                key={tile.id}
                style={styles.gridItem}
                onPress={tile.onPress}
                activeOpacity={0.75}
              >
                <View style={[styles.tileIconBox, { backgroundColor: tile.tileBg }]}>
                  <TabIcon name={tile.icon} size={22} color={tile.iconColor} />
                </View>
                <Text style={styles.tileLabel} numberOfLines={2}>
                  {tile.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Governance & Legal Documents Group */}
        <Text style={styles.groupTitle}>กฎหมาย เอกสารกำกับดูแล และบัญชี</Text>
        <View style={styles.listCard}>
          {canLedger && (
            <TouchableOpacity
              style={styles.listRow}
              onPress={() => router.push('/(admin)/compliance' as any)}
              activeOpacity={0.75}
            >
              <Text style={styles.listRowLabel}>ศูนย์หลักฐานสรรพากร • e-Payment • ETDA • เหรียญ</Text>
              <Text style={styles.chevron}>›</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.listRow}
            onPress={() => {
              setPolicyTab('terms');
              setPolicyVisible(true);
            }}
            activeOpacity={0.75}
          >
            <Text style={styles.listRowLabel}>ข้อกำหนดการให้บริการ &amp; สัญญาตัวแทนรับชำระเงิน</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.listRow}
            onPress={() => {
              setPolicyTab('privacy');
              setPolicyVisible(true);
            }}
            activeOpacity={0.75}
          >
            <Text style={styles.listRowLabel}>นโยบายความเป็นส่วนตัว (PDPA)</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.listRow, { borderBottomWidth: 0 }]}
            onPress={async () => {
              await signOut();
              router.replace('/admin/login' as any);
            }}
            activeOpacity={0.75}
          >
            <Text style={[styles.listRowLabel, { color: MERCHANT_COLORS.red }]}>ออกจากระบบแอดมิน</Text>
            <Text style={[styles.chevron, { color: MERCHANT_COLORS.red }]}>›</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <ZoneUnlockModal
        visible={zoneUnlockVisible}
        onClose={() => setZoneUnlockVisible(false)}
      />

      <SuperAdminFeeSettingsModal
        visible={feeModalVisible}
        initialTab={feeModalTab}
        onClose={() => setFeeModalVisible(false)}
        adminAccess={adminAccess}
      />

      <SystemFeatureFlagsModal
        visible={featureFlagsVisible}
        onClose={() => setFeatureFlagsVisible(false)}
        adminAccess={adminAccess}
      />

      <DumriPolicyModal
        visible={policyVisible}
        initialTab={policyTab}
        onClose={() => setPolicyVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 18,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  headerTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 14,
  },
  identityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    padding: 14,
  },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: MERCHANT_COLORS.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminName: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  adminSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  gridCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    paddingVertical: 16,
    paddingHorizontal: 8,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  gridItem: {
    width: '25%',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  tileIconBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  tileLabel: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textPrimary,
    textAlign: 'center',
    ...makeFontStyle('700'),
  },
  groupTitle: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    paddingHorizontal: 4,
    marginTop: 2,
    ...makeFontStyle('700'),
  },
  listCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  listRowLabel: {
    fontSize: 13.5,
    color: MERCHANT_COLORS.textPrimary,
    flex: 1,
    paddingRight: 8,
    ...makeFontStyle('600'),
  },
  chevron: {
    fontSize: 18,
    color: MERCHANT_COLORS.textSubtle,
    ...makeFontStyle('700'),
  },
});
