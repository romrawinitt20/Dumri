import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, SafeAreaView, Platform } from 'react-native';
import { useAuth } from '../../src/context/AuthContext';

export default function CustomerProfileScreen() {
  const { profile, signOut } = useAuth();

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>ข้อมูลส่วนตัว</Text>
      </View>

      <View style={styles.container}>
        <View style={styles.avatarCard}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>
              {profile?.full_name?.charAt(0) || 'D'}
            </Text>
          </View>
          <Text style={styles.name}>{profile?.full_name || 'ลูกค้า Dumri'}</Text>
          <Text style={styles.phone}>{profile?.phone || '08X-XXX-XXXX'}</Text>
          <View style={styles.roleTag}>
            <Text style={styles.roleTagText}>ลูกค้าทั่วไป</Text>
          </View>
        </View>

        <View style={styles.menuCard}>
          <TouchableOpacity style={styles.menuRow}>
            <Text style={styles.menuText}>📍 ที่อยู่จัดส่งของฉัน</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
          <View style={styles.divider} />
          <TouchableOpacity style={styles.menuRow}>
            <Text style={styles.menuText}>💬 ความช่วยเหลือ & แจ้งปัญหา</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
          <View style={styles.divider} />
          <TouchableOpacity style={styles.menuRow}>
            <Text style={styles.menuText}>📜 ข้อกำหนดการใช้งานและความเป็นธรรม</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
  },
  container: {
    flex: 1,
    padding: 16,
  },
  avatarCard: {
    alignItems: 'center',
    paddingVertical: 24,
    backgroundColor: '#121214',
    borderRadius: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#222225',
  },
  avatarCircle: {
    width: 74,
    height: 74,
    borderRadius: 22,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  avatarText: {
    color: '#000000',
    fontSize: 34,
    fontWeight: '900',
  },
  name: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  phone: {
    fontSize: 13,
    color: '#A1A1AA',
    marginBottom: 10,
  },
  roleTag: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 20,
  },
  roleTagText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  menuCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    paddingHorizontal: 16,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#222225',
  },
  menuRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
  },
  menuText: {
    fontSize: 14,
    color: '#E4E4E7',
    fontWeight: '600',
  },
  chevron: {
    fontSize: 20,
    color: '#71717A',
  },
  divider: {
    height: 1,
    backgroundColor: '#1F1F23',
  },
  logoutButton: {
    height: 50,
    backgroundColor: '#1F1214',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    marginTop: 'auto',
  },
  logoutText: {
    color: '#EF4444',
    fontSize: 15,
    fontWeight: '700',
  },
});
