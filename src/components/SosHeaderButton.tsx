import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useFeatureFlag } from '../hooks/useFeatureFlag';
import { useUserLocation } from '../utils/userLocation';
import { makeFontStyle } from '../theme/typography';

export interface SosHeaderButtonProps {
  compact?: boolean;
}

/**
 * Rule 31B: Persistent top-right SOS pill placed on every primary Customer screen.
 * Strictly fail-closed behind SOS_ACCIDENT_MODULE regional feature flag so it remains
 * completely hidden during Play Store review unless enabled for pilot districts.
 */
export function SosHeaderButton({ compact = false }: SosHeaderButtonProps) {
  const router = useRouter();
  const { locationName, coords } = useUserLocation();
  const { enabled: sosEnabled } = useFeatureFlag('SOS_ACCIDENT_MODULE', {
    addressText: locationName,
    lat: coords?.lat,
    lng: coords?.lng,
  });

  if (!sosEnabled) return null;

  return (
    <TouchableOpacity
      style={[
        styles.pill,
        compact && styles.pillCompact,
        Platform.OS === 'web' && ({ cursor: 'pointer' } as any),
      ]}
      onPress={() => router.push('/sos' as any)}
      activeOpacity={0.82}
      accessibilityRole="button"
      accessibilityLabel="แจ้งเหตุฉุกเฉิน SOS"
    >
      <View style={styles.dot} />
      <Text style={styles.label}>SOS</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 16,
    gap: 5,
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.28,
    shadowRadius: 4,
    elevation: 3,
  },
  pillCompact: {
    paddingHorizontal: 8,
    height: 29,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  label: {
    fontSize: 12,
    color: '#FFFFFF',
    letterSpacing: 0.6,
    ...makeFontStyle('900'),
  },
});
