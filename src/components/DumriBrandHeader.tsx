import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  StyleProp,
  ViewStyle,
  ImageStyle,
} from 'react-native';
import { useRouter } from 'expo-router';

import { DumriLogoWordmark } from './CustomerGrabIcons';
import { useMourningLogoMode } from '../hooks/useMourningLogoMode';

/**
 * Official Dumri Logo Asset (Image 2)
 */
export const DUMRI_LOGO_SOURCE = require('../../assets/images/dumri-logo.png');
export const DUMRI_LOGO_BW_SOURCE = require('../../assets/images/dumri-logo-bw.png');

/**
 * Official Dumri Splash Logo Asset (Deep Navy wordmark with crisp white dot over 'i' for #FACC15 yellow background)
 */
export const DUMRI_SPLASH_LOGO_SOURCE = require('../../assets/images/dumri-logo-splash.png');
export const DUMRI_SPLASH_LOGO_BW_SOURCE = require('../../assets/images/dumri-logo-splash-bw.png');

/**
 * Official Dumri Splash Logo Image Component
 * Optimized for DUMRI brand yellow (#FACC15) full-bleed splash screen
 */
export function DumriSplashLogo({
  width = 196,
  height,
  style,
}: {
  width?: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const mourningMode = useMourningLogoMode();
  const aspectRatio = 826 / 221;
  const resolvedWidth = width ?? (height ? Math.round(height * aspectRatio) : 196);
  const resolvedHeight = height ?? Math.round(resolvedWidth / aspectRatio);
  return (
    <View style={style}>
      <Image
        source={mourningMode ? DUMRI_SPLASH_LOGO_BW_SOURCE : DUMRI_SPLASH_LOGO_SOURCE}
        style={{ width: resolvedWidth, height: resolvedHeight }}
        resizeMode="contain"
        accessibilityLabel="Dumri"
      />
    </View>
  );
}

/**
 * Official Dumri Logo Image Component
 * Renders high-resolution crisp Dumri brand logo with perfectly aligned yellow dot tittle
 */
export function DumriLogoImage({
  height = 36,
  width,
  style,
}: {
  height?: number;
  width?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const mourningMode = useMourningLogoMode();
  const aspectRatio = 826 / 221;
  const calculatedWidth = width ?? Math.round(height * aspectRatio);
  return (
    <View style={style}>
      <Image
        source={mourningMode ? DUMRI_LOGO_BW_SOURCE : DUMRI_LOGO_SOURCE}
        style={{ width: calculatedWidth, height }}
        resizeMode="contain"
      />
    </View>
  );
}

export interface DumriHeaderLogoProps {
  pageTitle?: string;
  pageSubtitle?: string;
  badgeSize?: number;
  showDot?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  theme?: 'light' | 'dark';
}

/**
 * Standardized Brand Logo Header: [Dumri Logo Image] • <ชื่อหน้า>
 * Mandated Brand Standard with official Dumri wordmark & heart logo
 */
export function DumriHeaderLogo({
  pageTitle,
  pageSubtitle,
  badgeSize = 28,
  showDot = true,
  onPress,
  style,
  theme = 'light',
}: DumriHeaderLogoProps) {
  const mourningMode = useMourningLogoMode();
  const isLight = theme === 'light';
  const content = (
    <View style={[styles.brandContainer, style]}>
      {/* Official Dumri Logo Image (Image 2) */}
      <DumriLogoImage height={badgeSize} />

      {(pageTitle || pageSubtitle) ? (
        <View style={styles.textColumn}>
          <View style={styles.titleRow}>
            {pageTitle ? (
              <>
                {showDot && (
                  <Text
                    style={[
                      styles.brandDivider,
                      mourningMode && styles.brandDividerMourning,
                    ]}
                  >
                    •
                  </Text>
                )}
                <Text
                  style={[
                    styles.pageTitle,
                    isLight && styles.pageTitleLight,
                  ]}
                  numberOfLines={1}
                >
                  {pageTitle}
                </Text>
              </>
            ) : null}
          </View>

          {pageSubtitle ? (
            <Text
              style={[
                styles.pageSubtitle,
                isLight && styles.pageSubtitleLight,
              ]}
              numberOfLines={1}
            >
              {pageSubtitle}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  if (onPress) {
    return (
      <TouchableOpacity activeOpacity={0.8} onPress={onPress}>
        {content}
      </TouchableOpacity>
    );
  }

  return content;
}

export interface DumriBrandHeaderProps {
  pageTitle?: string;
  pageSubtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  rightElement?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function DumriBrandHeader({
  pageTitle,
  pageSubtitle,
  showBack = false,
  onBack,
  rightElement,
  style,
}: DumriBrandHeaderProps) {
  const router = useRouter();

  return (
    <View style={[styles.headerBar, style]}>
      <View style={styles.headerLeft}>
        {showBack && (
          <TouchableOpacity
            style={styles.backBtn}
            onPress={
              onBack ||
              (() => {
                if (router.canGoBack()) router.back();
                else router.replace('/');
              })
            }
            activeOpacity={0.7}
            accessibilityLabel="ย้อนกลับ"
          >
            <Text style={styles.backBtnText}>←</Text>
          </TouchableOpacity>
        )}
        <DumriHeaderLogo pageTitle={pageTitle} pageSubtitle={pageSubtitle} />
      </View>

      {rightElement && <View style={styles.headerRight}>{rightElement}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#09090B',
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  backBtn: {
    marginRight: 10,
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnText: {
    color: '#FACC15',
    fontSize: 16,
    fontWeight: '900',
  },
  brandContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  logoBadge: {
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
  },
  logoBadgeText: {
    color: '#000000',
    fontWeight: '900',
    includeFontPadding: false,
  },
  textColumn: {
    flexShrink: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
  },
  brandTitle: {
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1.2,
    color: '#FFFFFF',
  },
  brandDivider: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '900',
    marginHorizontal: 5,
  },
  brandDividerMourning: {
    color: '#737373',
  },
  pageTitle: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  pageTitleLight: {
    color: '#111827',
  },
  pageSubtitle: {
    color: '#A1A1AA',
    fontSize: 10,
    marginTop: 1,
  },
  pageSubtitleLight: {
    color: '#334155',
    fontWeight: '600',
  },
});
