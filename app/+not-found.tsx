import React, { useEffect } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { APP_VARIANT, isRoleAllowedInCurrentApp } from '../src/config/appVariant';
import { getDefaultAdminRoute } from '../src/utils/adminRoleGuard';

/**
 * Global Not-Found / Unmatched Route Handler
 * Automatically redirects the user to their own role-based home screen.
 */
export default function NotFoundScreen() {
  const router = useRouter();
  const { session, profile, loading, adminAccess, adminAccessLoading } = useAuth();

  useEffect(() => {
    if (loading || (profile?.role === 'admin' && adminAccessLoading)) return;

    if (!session || !profile || !isRoleAllowedInCurrentApp(profile.role)) {
      router.replace(APP_VARIANT === 'admin' ? '/admin/login' : '/(auth)/login');
      return;
    }

    const status = String(profile.status || '').toLowerCase();
    const isPartnerBlocked =
      (profile.role === 'merchant' || profile.role === 'rider') &&
      (status === 'pending' ||
        status === 'rejected' ||
        status === 'suspended' ||
        status === 'needs_revision' ||
        status === 'disqualified');
    const isCustomerBlocked =
      profile.role === 'customer' && (status === 'banned' || status === 'suspended');

    if (isPartnerBlocked || isCustomerBlocked) {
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
        router.replace(getDefaultAdminRoute(adminAccess));
        break;
      case 'customer':
      default:
        router.replace('/(customer)');
        break;
    }
  }, [session, profile, loading, adminAccess, adminAccessLoading, router]);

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
