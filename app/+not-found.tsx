import React, { useEffect } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { APP_VARIANT, isRoleAllowedInCurrentApp } from '../src/config/appVariant';

/**
 * Global Not-Found / Unmatched Route Handler
 * Automatically redirects the user to their own role-based home screen.
 */
export default function NotFoundScreen() {
  const router = useRouter();
  const { session, profile, loading } = useAuth();

  useEffect(() => {
    if (loading) return;

    if (!session || !profile || !isRoleAllowedInCurrentApp(profile.role)) {
      router.replace(APP_VARIANT === 'admin' ? '/admin/login' : '/(auth)/login');
      return;
    }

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
      <ActivityIndicator size="large" color="#FACC15" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
