import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import type { AppRole } from '../../src/types/database.types';

export default function RegisterScreen() {
  const { phone } = useLocalSearchParams<{ phone: string }>();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AppRole>('customer');
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const { refreshProfile } = useAuth();

  const handleRegister = async () => {
    if (!fullName.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.rpc('fn_register_profile', {
        p_full_name: fullName.trim(),
        p_phone: phone || '',
        p_role: role,
        p_email: email.trim() || undefined,
      });

      if (error) {
        Alert.alert('ลงทะเบียนไม่สำเร็จ', error.message);
        return;
      }

      await refreshProfile();

      if (role === 'customer') {
        router.replace('/(customer)');
      } else {
        router.replace('/pending-approval');
      }
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลงทะเบียนได้');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>สร้างโปรไฟล์ของคุณ</Text>
      <Text style={styles.subtitle}>กรอกข้อมูลเบื้องต้นเพื่อเริ่มต้นใช้งาน ดำริ</Text>

      <Text style={styles.label}>ชื่อ - นามสกุล *</Text>
      <TextInput
        style={styles.input}
        placeholder="สมชาย ใจดี"
        placeholderTextColor="#94A3B8"
        value={fullName}
        onChangeText={setFullName}
        editable={!loading}
      />

      <Text style={styles.label}>อีเมล (ไม่บังคับ)</Text>
      <TextInput
        style={styles.input}
        placeholder="somchai@example.com"
        placeholderTextColor="#94A3B8"
        keyboardType="email-address"
        autoCapitalize="none"
        value={email}
        onChangeText={setEmail}
        editable={!loading}
      />

      <Text style={styles.label}>ประเภทผู้ใช้งาน *</Text>
      <View style={styles.roleContainer}>
        <TouchableOpacity
          style={[styles.roleCard, role === 'customer' && styles.roleCardActive]}
          onPress={() => setRole('customer')}
        >
          <Text style={styles.roleIcon}>🛍️</Text>
          <Text style={[styles.roleTitle, role === 'customer' && styles.roleTitleActive]}>ลูกค้า</Text>
          <Text style={styles.roleDesc}>สั่งอาหารและเครื่องดื่ม</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.roleCard, role === 'merchant' && styles.roleCardActive]}
          onPress={() => setRole('merchant')}
        >
          <Text style={styles.roleIcon}>🍳</Text>
          <Text style={[styles.roleTitle, role === 'merchant' && styles.roleTitleActive]}>ร้านอาหาร</Text>
          <Text style={styles.roleDesc}>เปิดร้านและขายอาหาร</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.roleCard, role === 'rider' && styles.roleCardActive]}
          onPress={() => setRole('rider')}
        >
          <Text style={styles.roleIcon}>🛵</Text>
          <Text style={[styles.roleTitle, role === 'rider' && styles.roleTitleActive]}>ไรเดอร์</Text>
          <Text style={styles.roleDesc}>รับงานและส่งอาหาร</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[styles.button, loading && styles.buttonDisabled]}
        onPress={handleRegister}
        disabled={loading}
      >
        {loading ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Text style={styles.buttonText}>ยืนยันและเริ่มต้นใช้งาน</Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 24,
    backgroundColor: '#FFFFFF',
    flexGrow: 1,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 14,
    color: '#64748B',
    marginBottom: 24,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 8,
  },
  input: {
    height: 50,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
    marginBottom: 18,
  },
  roleContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 28,
  },
  roleCard: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    marginHorizontal: 4,
    backgroundColor: '#F8FAFC',
  },
  roleCardActive: {
    borderColor: '#E11D48',
    backgroundColor: '#FFF1F2',
  },
  roleIcon: {
    fontSize: 26,
    marginBottom: 6,
  },
  roleTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 2,
  },
  roleTitleActive: {
    color: '#E11D48',
  },
  roleDesc: {
    fontSize: 10,
    color: '#64748B',
    textAlign: 'center',
  },
  button: {
    height: 52,
    backgroundColor: '#E11D48',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  buttonDisabled: {
    backgroundColor: '#FDA4AF',
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
