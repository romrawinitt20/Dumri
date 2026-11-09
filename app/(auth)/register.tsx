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
  SafeAreaView,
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
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>สร้างโปรไฟล์ของคุณ</Text>
        <Text style={styles.subtitle}>กรอกข้อมูลเพื่อเริ่มต้นใช้งาน ดำริ (Dum-Ri)</Text>

        <Text style={styles.label}>ชื่อ - นามสกุล *</Text>
        <TextInput
          style={styles.input}
          placeholder="สมชาย ใจดี"
          placeholderTextColor="#71717A"
          value={fullName}
          onChangeText={setFullName}
          editable={!loading}
        />

        <Text style={styles.label}>อีเมล (ไม่บังคับ)</Text>
        <TextInput
          style={styles.input}
          placeholder="somchai@example.com"
          placeholderTextColor="#71717A"
          keyboardType="email-address"
          autoCapitalize="none"
          value={email}
          onChangeText={setEmail}
          editable={!loading}
        />

        <Text style={styles.label}>เลือกประเภทผู้ใช้งาน *</Text>
        <View style={styles.roleContainer}>
          <TouchableOpacity
            style={[styles.roleCard, role === 'customer' && styles.roleCardActive]}
            onPress={() => setRole('customer')}
          >
            <Text style={styles.roleIcon}>🛍️</Text>
            <Text style={[styles.roleTitle, role === 'customer' && styles.roleTitleActive]}>
              ลูกค้า
            </Text>
            <Text style={styles.roleDesc}>สั่งอาหาร</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.roleCard, role === 'merchant' && styles.roleCardActive]}
            onPress={() => setRole('merchant')}
          >
            <Text style={styles.roleIcon}>🍳</Text>
            <Text style={[styles.roleTitle, role === 'merchant' && styles.roleTitleActive]}>
              ร้านค้า
            </Text>
            <Text style={styles.roleDesc}>เปิดร้านขายอาหาร</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.roleCard, role === 'rider' && styles.roleCardActive]}
            onPress={() => setRole('rider')}
          >
            <Text style={styles.roleIcon}>🛵</Text>
            <Text style={[styles.roleTitle, role === 'rider' && styles.roleTitleActive]}>
              ไรเดอร์
            </Text>
            <Text style={styles.roleDesc}>รับงานส่งอาหาร</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={handleRegister}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#000000" />
          ) : (
            <Text style={styles.buttonText}>ยืนยันและเริ่มต้นใช้งาน</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  container: {
    padding: 24,
    backgroundColor: '#050505',
    flexGrow: 1,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    color: '#A1A1AA',
    marginBottom: 24,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D4D4D8',
    marginBottom: 8,
  },
  input: {
    height: 50,
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#FFFFFF',
    backgroundColor: '#121214',
    marginBottom: 18,
  },
  roleContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 28,
  },
  roleCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    marginHorizontal: 4,
    backgroundColor: '#121214',
  },
  roleCardActive: {
    borderColor: '#FACC15',
    backgroundColor: 'rgba(250, 204, 21, 0.08)',
  },
  roleIcon: {
    fontSize: 26,
    marginBottom: 6,
  },
  roleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#A1A1AA',
    marginBottom: 2,
  },
  roleTitleActive: {
    color: '#FACC15',
    fontWeight: '800',
  },
  roleDesc: {
    fontSize: 10,
    color: '#71717A',
    textAlign: 'center',
  },
  button: {
    height: 52,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: {
    backgroundColor: '#786510',
  },
  buttonText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
});
