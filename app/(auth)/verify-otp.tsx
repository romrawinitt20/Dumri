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
  SafeAreaView,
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
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.content}>
          <Text style={styles.title}>กรอกรหัสยืนยัน OTP</Text>
          <Text style={styles.subtitle}>
            ระบบส่งรหัส 6 หลักไปยังหมายเลข {phone}
          </Text>

          <TextInput
            style={styles.otpInput}
            placeholder="••••••"
            placeholderTextColor="#52525B"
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
              <ActivityIndicator color="#000000" />
            ) : (
              <Text style={styles.buttonText}>ยืนยันและเข้าใช้งาน</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  container: {
    flex: 1,
    backgroundColor: '#050505',
    padding: 24,
    justifyContent: 'center',
  },
  content: {
    alignItems: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    color: '#A1A1AA',
    textAlign: 'center',
    marginBottom: 32,
    lineHeight: 20,
  },
  otpInput: {
    width: '100%',
    height: 60,
    borderWidth: 1.5,
    borderColor: '#3F3F46',
    borderRadius: 14,
    fontSize: 28,
    fontWeight: '800',
    color: '#FACC15',
    letterSpacing: 8,
    backgroundColor: '#121214',
    marginBottom: 24,
  },
  button: {
    width: '100%',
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
