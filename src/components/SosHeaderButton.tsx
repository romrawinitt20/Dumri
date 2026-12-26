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
 * Prominent high-contrast red SOS emergency button for secondary Customer headers.
 * Strictly fail-closed behind SOS_ACCIDENT_MODULE regional feature flag so it remains
 * completely hidden until enabled for pilot districts.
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
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel="แจ้งเหตุฉุกเฉิน SOS"
    >
      <View style={[styles.iconCircle, compact && styles.iconCircleCompact]}>
        <Text style={[styles.iconEmoji, compact && styles.iconEmojiCompact]}>🚨</Text>
      </View>
      <Text style={[styles.label, compact && styles.labelCompact]}>SOS</Text>
    </TouchableOpacity>
  );
}

/**
 * Full-width prominent red SOS emergency bar placed on the Customer Home screen
 * cleanly separated from the top navigation icons so nothing crowds on iPhone 375px.
 * Strictly fail-closed behind SOS_ACCIDENT_MODULE.
 */
export function SosHomeEmergencyBar() {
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
        styles.homeBar,
        Platform.OS === 'web' && ({ cursor: 'pointer' } as any),
      ]}
      onPress={() => router.push('/sos' as any)}
      activeOpacity={0.86}
      accessibilityRole="button"
      accessibilityLabel="แจ้งเหตุฉุกเฉิน SOS กู้ชีพ"
    >
      <View style={styles.homeBarIconWrap}>
        <Text style={styles.homeBarIcon}>🚨</Text>
      </View>
      <View style={styles.homeBarBody}>
        <Text style={styles.homeBarTitle} numberOfLines={1}>
          แจ้งเหตุฉุกเฉิน SOS กู้ชีพ
        </Text>
        <Text style={styles.homeBarSub} numberOfLines={1}>
          ส่งพิกัด GPS สดถึงอาสาในพื้นที่ทันที
        </Text>
      </View>
      <View style={styles.homeBarCta}>
        <Text style={styles.homeBarCtaText}>แจ้งเหตุ ›</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DC2626',
    borderWidth: 2,
    borderColor: '#FEE2E2',
    paddingHorizontal: 13,
    minWidth: 82,
    height: 38,
    borderRadius: 19,
    gap: 6,
    shadowColor: '#B91C1C',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.32,
    shadowRadius: 6,
    elevation: 4,
  },
  pillCompact: {
    paddingHorizontal: 11,
    minWidth: 74,
    height: 34,
    borderRadius: 17,
    gap: 5,
  },
  iconCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleCompact: {
    width: 19,
    height: 19,
    borderRadius: 10,
  },
  iconEmoji: {
    fontSize: 12,
    lineHeight: 14,
  },
  iconEmojiCompact: {
    fontSize: 11,
    lineHeight: 13,
  },
  label: {
    fontSize: 13.5,
    color: '#FFFFFF',
    letterSpacing: 0.7,
    ...makeFontStyle('900'),
  },
  labelCompact: {
    fontSize: 12.5,
    letterSpacing: 0.5,
  },
  homeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    borderRadius: 14,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
    gap: 10,
    shadowColor: '#B91C1C',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  homeBarIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  homeBarIcon: {
    fontSize: 18,
    lineHeight: 21,
  },
  homeBarBody: {
    flex: 1,
    minWidth: 0,
  },
  homeBarTitle: {
    fontSize: 14,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  homeBarSub: {
    fontSize: 11.5,
    color: '#FEE2E2',
    ...makeFontStyle('600'),
  },
  homeBarCta: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 12,
    flexShrink: 0,
  },
  homeBarCtaText: {
    fontSize: 12.5,
    color: '#DC2626',
    ...makeFontStyle('900'),
  },
});
