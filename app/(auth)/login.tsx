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
  ScrollView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';

export default function LoginScreen() {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const formatPhoneNumber = (text: string) => {
    // Only allow numbers
    const cleaned = text.replace(/[^0-9]/g, '');
    return cleaned;
  };

  const handleRequestOtp = async () => {
    const cleanedPhone = formatPhoneNumber(phone);
    if (cleanedPhone.length < 9 || cleanedPhone.length > 10) {
      Alert.alert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุหมายเลขโทรศัพท์ 10 หลัก');
      return;
    }

    // Format phone number to international E.164 (+66...)
    let formattedPhone = cleanedPhone;
    if (formattedPhone.startsWith('0')) {
      formattedPhone = '+66' + formattedPhone.slice(1);
    } else if (!formattedPhone.startsWith('+')) {
      formattedPhone = '+66' + formattedPhone;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: formattedPhone,
      });

      if (error) {
        Alert.alert('ขอ OTP ไม่สำเร็จ', error.message);
        return;
      }

      router.push({
        pathname: '/(auth)/verify-otp',
        params: { phone: formattedPhone },
      });
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถส่ง OTP ได้');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardContainer}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.headerBox}>
          <View style={styles.logoCircle}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <Text style={styles.title}>ยินดีต้อนรับสู่ ดำริ</Text>
          <Text style={styles.subtitle}>กรอกเบอร์โทรศัพท์เพื่อเข้าสู่ระบบหรือสมัครสมาชิก</Text>
        </View>

        <View style={styles.formBox}>
          <Text style={styles.label}>เบอร์โทรศัพท์มือถือ</Text>
          <View style={styles.inputWrapper}>
            <Text style={styles.countryCode}>🇹🇭 +66</Text>
            <TextInput
              style={styles.input}
              placeholder="0812345678"
              placeholderTextColor="#94A3B8"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
              maxLength={10}
              editable={!loading}
            />
          </View>

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleRequestOtp}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.buttonText}>ขอรหัส OTP ทาง SMS</Text>
            )}
          </TouchableOpacity>

          <View style={styles.securityNotice}>
            <Text style={styles.securityText}>
              🔒 ระบบส่งรหัส OTP แบบใช้ครั้งเดียวเพื่อความปลอดภัยสูงสุดของบัญชีคุณ
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  keyboardContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  container: {
    flexGrow: 1,
    padding: 24,
    justifyContent: 'center',
  },
  headerBox: {
    alignItems: 'center',
    marginBottom: 36,
  },
  logoCircle: {
    width: 68,
    height: 68,
    borderRadius: 20,
    backgroundColor: '#E11D48',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    elevation: 4,
    shadowColor: '#E11D48',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  logoText: {
    color: '#FFFFFF',
    fontSize: 36,
    fontWeight: '900',
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
  },
  formBox: {
    width: '100%',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 8,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    marginBottom: 20,
  },
  countryCode: {
    fontSize: 15,
    fontWeight: '700',
    color: '#334155',
    marginRight: 10,
  },
  input: {
    flex: 1,
    height: 52,
    fontSize: 16,
    color: '#0F172A',
    fontWeight: '600',
  },
  button: {
    height: 52,
    backgroundColor: '#E11D48',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#E11D48',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
  },
  buttonDisabled: {
    backgroundColor: '#FDA4AF',
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  securityNotice: {
    marginTop: 24,
    padding: 12,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
  },
  securityText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
  },
});
