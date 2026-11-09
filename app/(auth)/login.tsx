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
  SafeAreaView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';

export default function LoginScreen() {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const formatPhoneNumber = (text: string) => {
    return text.replace(/[^0-9]/g, '');
  };

  const handleRequestOtp = async () => {
    const cleanedPhone = formatPhoneNumber(phone);
    if (cleanedPhone.length < 9 || cleanedPhone.length > 10) {
      Alert.alert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุหมายเลขโทรศัพท์ 10 หลัก');
      return;
    }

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
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.container}>
          <View style={styles.headerBox}>
            <View style={styles.logoSquare}>
              <Text style={styles.logoText}>D</Text>
            </View>
            <Text style={styles.brandName}>DUM—RI</Text>
            <Text style={styles.subtitle}>กรอกเบอร์โทรศัพท์เพื่อเข้าสู่ระบบหรือสมัครสมาชิก</Text>
          </View>

          <View style={styles.formBox}>
            <Text style={styles.label}>เบอร์โทรศัพท์มือถือ</Text>
            <View style={styles.inputWrapper}>
              <Text style={styles.countryCode}>🇹🇭 +66</Text>
              <TextInput
                style={styles.input}
                placeholder="0812345678"
                placeholderTextColor="#71717A"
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
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#000000" />
              ) : (
                <Text style={styles.buttonText}>ขอรหัส OTP ทาง SMS</Text>
              )}
            </TouchableOpacity>

            <View style={styles.securityNotice}>
              <Text style={styles.securityText}>
                🔒 รหัส OTP ส่งตรงถึงเบอร์คุณ ปลอดภัย ไม่ต้องจำรหัสผ่าน
              </Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  keyboardContainer: {
    flex: 1,
    backgroundColor: '#050505',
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
  logoSquare: {
    width: 68,
    height: 68,
    borderRadius: 16,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    elevation: 6,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  logoText: {
    color: '#000000',
    fontSize: 42,
    fontWeight: '900',
  },
  brandName: {
    fontSize: 26,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 2,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 13,
    color: '#A1A1AA',
    textAlign: 'center',
    lineHeight: 18,
  },
  formBox: {
    width: '100%',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D4D4D8',
    marginBottom: 8,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    backgroundColor: '#121214',
    paddingHorizontal: 14,
    marginBottom: 20,
  },
  countryCode: {
    fontSize: 15,
    fontWeight: '700',
    color: '#E4E4E7',
    marginRight: 10,
  },
  input: {
    flex: 1,
    height: 52,
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  button: {
    height: 52,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  buttonDisabled: {
    backgroundColor: '#786510',
  },
  buttonText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '900',
  },
  securityNotice: {
    marginTop: 24,
    padding: 14,
    backgroundColor: '#121214',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#222225',
  },
  securityText: {
    fontSize: 12,
    color: '#71717A',
    textAlign: 'center',
    lineHeight: 18,
  },
});
