import React from 'react';
import { StyleSheet, Text, TouchableOpacity, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { APP_VARIANT } from '../config/appVariant';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type {
  VisualGuideAppId,
  VisualGuideIllustrationKind,
} from '../constants/appVisualUserGuide';
import { makeFontStyle } from '../theme/typography';

export interface ScreenGuideHelpButtonProps {
  app: VisualGuideAppId;
  topic?: VisualGuideIllustrationKind;
  mode?: 'inline' | 'hub';
  compact?: boolean;
  variantStyle?: 'light' | 'dark' | 'floatingCircle' | 'gold';
  labelTh?: string;
  labelEn?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compact header button that pushes the illustrated User Guide screen
 * onto the stack without adding any modal overlay or unmounting current form state.
 * Hard-excluded from the DUMRI BACK Admin app per Founder instruction.
 */
export function ScreenGuideHelpButton({
  app,
  topic,
  mode,
  compact = true,
  variantStyle = 'gold',
  labelTh,
  labelEn,
  style,
}: ScreenGuideHelpButtonProps) {
  const router = useRouter();
  const { profile } = useAuth();
  const { tr } = useLanguage();

  // Strict Admin exclusion (never render inside DUMRI BACK)
  if (APP_VARIANT === 'admin' || profile?.role === 'admin') {
    return null;
  }

  const resolvedMode: 'inline' | 'hub' = mode ?? (topic ? 'inline' : 'hub');

  const handlePress = () => {
    if (app === 'rider') {
      router.push({
        pathname: '/(rider)/guide',
        params: topic
          ? { topic, from: resolvedMode === 'inline' ? 'inline' : 'hub' }
          : { from: 'hub' },
      } as any);
      return;
    }

    router.push({
      pathname: '/user-guide',
      params: topic
        ? { app, topic, from: resolvedMode === 'inline' ? 'inline' : 'hub' }
        : { app, from: 'hub' },
    } as any);
  };

  if (variantStyle === 'floatingCircle') {
    return (
      <TouchableOpacity
        style={[styles.floatingCircle, style]}
        onPress={handlePress}
        activeOpacity={0.82}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={tr('คู่มือหน้านี้', 'Guide for this screen')}
      >
        <Text style={styles.floatingCircleText}>?</Text>
      </TouchableOpacity>
    );
  }

  const containerVariantStyle =
    variantStyle === 'dark'
      ? styles.pillDark
      : variantStyle === 'light'
      ? styles.pillLight
      : styles.pillGold;
  const textVariantStyle =
    variantStyle === 'dark'
      ? styles.textDark
      : variantStyle === 'light'
      ? styles.textLight
      : styles.textGold;

  const text = tr(labelTh ?? '? คู่มือ', labelEn ?? '? Guide');

  return (
    <TouchableOpacity
      style={[styles.pillBase, compact && styles.pillCompact, containerVariantStyle, style]}
      onPress={handlePress}
      activeOpacity={0.82}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel={tr('เปิดคู่มือภาพของหน้านี้', 'Open visual guide for this screen')}
    >
      <Text style={[styles.textBase, compact && styles.textCompact, textVariantStyle]} numberOfLines={1}>
        {text}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  floatingCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
    elevation: 3,
  },
  floatingCircleText: {
    fontSize: 17,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  pillBase: {
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1.2,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pillCompact: {
    height: 32,
    paddingHorizontal: 9,
  },
  pillGold: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  pillLight: {
    backgroundColor: '#FFFFFF',
    borderColor: '#CBD5E1',
  },
  pillDark: {
    backgroundColor: '#0F172A',
    borderColor: '#FACC15',
  },
  textBase: {
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  textCompact: {
    fontSize: 11.5,
  },
  textGold: {
    color: '#854D0E',
  },
  textLight: {
    color: '#0F172A',
  },
  textDark: {
    color: '#FACC15',
  },
});
