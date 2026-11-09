import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';

export default function VerifyOtpScreen() {
  const { phone } = useLocalSearchParams<{ phone: string }>();
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const { refreshProfile } = useAuth();

  const handleVerify = async () => {
    if (token.trim().length < 6) {
      Alert.alert('ข้อมูลไม่ถูกต้อง', 'กรุณากรอกรหัส OTP 6 หลัก');
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        phone: phone || '',
        token: token.trim(),
        type: 'sms',
      });

      if (error) {
        Alert.alert('ยืนยันรหัสไม่สำเร็จ', error.message);
        return;
      }

      if (data.session) {
        // Check if user already has an active profile
        const { data: profiles, error: profileErr } = await supabase.rpc('fn_my_profile');
        if (!profileErr && profiles && profiles.length > 0) {
          await refreshProfile();
          const p = profiles[0];
          if (p.status === 'pending' && (p.role === 'merchant' || p.role === 'rider')) {
            router.replace('/pending-approval');
          } else {
            router.replace(
              p.role === 'merchant'
                ? '/(merchant)'
                : p.role === 'rider'
                ? '/(rider)'
                : p.role === 'admin'
                ? '/(admin)'
                : '/(customer)'
            );
          }
        } else {
          // New user -> register profile
          router.replace({
            pathname: '/(auth)/register',
            params: { phone: phone || '' },
          });
        }
      }
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถยืนยัน OTP ได้');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.content}>
        <Text style={styles.title}>กรอกรหัสยืนยัน OTP</Text>
        <Text style={styles.subtitle}>
          ระบบได้ส่งรหัส 6 หลักไปยังหมายเลข {phone}
        </Text>

        <TextInput
          style={styles.otpInput}
          placeholder="••••••"
          placeholderTextColor="#94A3B8"
          keyboardType="number-pad"
          maxLength={6}
          value={token}
          onChangeText={setToken}
          textAlign="center"
          editable={!loading}
        />

        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={handleVerify}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.buttonText}>ยืนยันและเข้าใช้งาน</Text>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    padding: 24,
    justifyContent: 'center',
  },
  content: {
    alignItems: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 32,
    lineHeight: 20,
  },
  otpInput: {
    width: '100%',
    height: 60,
    borderWidth: 2,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    fontSize: 28,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 8,
    backgroundColor: '#F8FAFC',
    marginBottom: 24,
  },
  button: {
    width: '100%',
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
