import React from 'react';
import { ScrollView, StyleSheet, View, Text, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { DumriHQLiveCommandCenter } from '../../src/components/DumriHQLiveCommandCenter';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { TabIcon } from '../../src/components/TabIcon';
import { makeFontStyle } from '../../src/theme/typography';
import { useAuth } from '../../src/context/AuthContext';
import { AdminManagementService } from '../../src/services/adminManagementService';
import { getDefaultAdminRoute } from '../../src/utils/adminRoleGuard';

export default function SuperAdminHQScreen() {
  const router = useRouter();
  const { adminAccess } = useAuth();
  const canAccessHQ = AdminManagementService.hasCapability(adminAccess, 'manage_admins');

  if (!canAccessHQ) {
    return (
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 12 }}>
          <TabIcon name="shield" size={44} color="#EF4444" />
          <Text style={{ color: '#0F172A', fontSize: 18, ...makeFontStyle('900'), textAlign: 'center' }}>
            จำกัดสิทธิ์เฉพาะ Super Admin (CEO) เท่านั้น
          </Text>
          <Text style={{ color: '#64748B', fontSize: 13, textAlign: 'center' }}>
            ศูนย์บัญชาการ Dumri HQ สามารถเข้าถึงได้เฉพาะเจ้าของระบบระดับ Super Admin เท่านั้น
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: '#FACC15', paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, marginTop: 6 }}
            onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}
          >
            <Text style={{ color: '#000000', fontSize: 14, ...makeFontStyle('900') }}>กลับหน้าภาพรวม</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.topHeader}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.replace(getDefaultAdminRoute(adminAccess) as any)}>
            <Text style={{ color: '#0F172A', fontSize: 18, ...makeFontStyle('900') }}>←</Text>
          </TouchableOpacity>
          <DumriHeaderLogo />
          <View style={styles.hqBadge}>
            <Text style={styles.hqBadgeText}>HQ Command Center</Text>
          </View>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
        <DumriHQLiveCommandCenter />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  topHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hqBadge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  hqBadgeText: {
    color: '#854D0E',
    fontSize: 11,
    ...makeFontStyle('900'),
  },
});
