import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';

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
    if (profile.status === 'pending' && (profile.role === 'merchant' || profile.role === 'rider')) {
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
        <View style={styles.logoCircle}>
          <Text style={styles.logoText}>D</Text>
        </View>
        <Text style={styles.brandName}>ดำริ (Dum-Ri)</Text>
        <Text style={styles.brandSlogan}>แอปส่งอาหารที่เป็นธรรมสำหรับทุกคน</Text>
      </View>
      <ActivityIndicator size="large" color="#E11D48" style={styles.spinner} />
      <Text style={styles.loadingText}>กำลังเตรียมระบบ...</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  brandBox: {
    alignItems: 'center',
    marginBottom: 40,
  },
  logoCircle: {
    width: 80,
    height: 80,
    borderRadius: 24,
    backgroundColor: '#E11D48',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#E11D48',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 8,
    marginBottom: 16,
  },
  logoText: {
    color: '#FFFFFF',
    fontSize: 44,
    fontWeight: '900',
  },
  brandName: {
    fontSize: 28,
    fontWeight: '800',
    color: '#1E293B',
    marginBottom: 6,
  },
  brandSlogan: {
    fontSize: 14,
    color: '#64748B',
  },
  spinner: {
    marginTop: 20,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 13,
    color: '#94A3B8',
  },
});
