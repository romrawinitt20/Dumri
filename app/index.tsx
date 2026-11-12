import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { makeFontStyle } from '../src/theme/typography';

export default function IndexScreen() {
  const { session, profile, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    if (!session || !profile) {
      router.replace('/(auth)/login');
      return;
    }

    // Role-based routing
    if (
      (profile.status === 'pending' || profile.status === 'rejected') &&
      (profile.role === 'merchant' || profile.role === 'rider')
    ) {
      router.replace('/pending-approval');
      return;
    }

    switch (profile.role) {
      case 'merchant':
        router.replace('/(merchant)');
        break;
      case 'rider':
        router.replace('/(rider)');
        break;
      case 'admin':
        router.replace('/(admin)');
        break;
      case 'customer':
      default:
        router.replace('/(customer)');
        break;
    }
  }, [session, profile, loading, router]);

  return (
    <View style={styles.container}>
      <View style={styles.brandBox}>
        <View style={styles.logoSquare}>
          <Text style={styles.logoText}>D</Text>
        </View>
        <Text style={styles.brandName}>DUM—RI</Text>
        <Text style={styles.brandSlogan}>แอปส่งอาหารที่เป็นธรรมสำหรับทุกคน</Text>
      </View>
      <ActivityIndicator size="large" color="#FACC15" style={styles.spinner} />
      <Text style={styles.loadingText}>กำลังเตรียมระบบ...</Text>

      <TouchableOpacity
        style={styles.manualLoginBtn}
        onPress={() => router.replace('/(auth)/login')}
        activeOpacity={0.8}
      >
        <Text style={styles.manualLoginText}>แตะที่นี่เพื่อเข้าสู่ระบบ / ทดสอบบทบาท →</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0B0B',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  brandBox: {
    alignItems: 'center',
    marginBottom: 40,
  },
  logoSquare: {
    width: 76,
    height: 76,
    borderRadius: 16,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    elevation: 10,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
  },
  logoText: {
    color: '#000000',
    fontSize: 48,
    ...makeFontStyle('900', 'display'),
  },
  brandName: {
    fontSize: 30,
    ...makeFontStyle('900', 'display'),
    color: '#FACC15',
    letterSpacing: 2,
    marginBottom: 6,
  },
  brandSlogan: {
    fontSize: 14,
    color: '#A1A1AA',
  },
  spinner: {
    marginTop: 20,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 13,
    color: '#71717A',
  },
  manualLoginBtn: {
    marginTop: 24,
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },
  manualLoginText: {
    color: '#FACC15',
    fontWeight: '800',
    fontSize: 14,
  },
});
