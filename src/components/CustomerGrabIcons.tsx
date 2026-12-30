import React from 'react';
import { Platform, View, Text, StyleSheet, Image } from 'react-native';
import Svg, { Path, Circle, Rect, Line, Ellipse, Polyline } from 'react-native-svg';
import { makeFontStyle } from '../theme/typography';
import { useMourningLogoMode } from '../hooks/useMourningLogoMode';

export const DUMRI_LOGO_IMAGE_SOURCE = require('../../assets/images/dumri-logo.png');
export const DUMRI_LOGO_BW_IMAGE_SOURCE = require('../../assets/images/dumri-logo-bw.png');
export const DUMRI_COIN_GOLD_IMAGE_SOURCE = require('../../assets/images/dumri-coin-gold.png');

/**
 * DumriTitleWord: Renders "Dumri" with upright bold typography and a vibrant yellow dot over the 'i'
 * Specifically fulfills the brand motif where the black dot on 'i' is replaced by yellow (#FACC15).
 */
export function DumriTitleWord({
  size = 22,
  color = '#0F172A',
  dotColor = '#FACC15',
  variant = 'dot',
}: {
  size?: number;
  color?: string;
  dotColor?: string;
  variant?: 'dot' | 'heart';
}) {
  const mourningMode = useMourningLogoMode();
  const isDarkNavyText = !color || color === '#0F172A' || color === '#0B192C' || color === '#111827';
  const resolvedColor = mourningMode && isDarkNavyText ? '#111111' : color;
  const isGoldDot =
    !dotColor || dotColor === '#FACC15' || dotColor === '#FFC700' || dotColor === '#EAB308';
  const resolvedDotColor =
    mourningMode && isGoldDot ? (isDarkNavyText ? '#737373' : '#BDBDBD') : dotColor;

  const dotSize = Math.max(5, Math.round(size * 0.24));
  const dotTop = Platform.OS === 'web' ? Math.round(size * 0.22) : Math.round(size * 0.18);
  const heartSize = Math.round(size * 0.38);

  return (
    <View style={styles.titleWordContainer}>
      <Text
        style={[
          styles.titleWordStem,
          {
            fontSize: size,
            lineHeight: Math.round(size * 1.2),
            color: resolvedColor,
          },
        ]}
      >
        Dumr
      </Text>
      <View style={styles.titleWordDotlessWrap}>
        <Text
          style={[
            styles.titleWordStem,
            {
              fontSize: size,
              lineHeight: Math.round(size * 1.2),
              color: resolvedColor,
            },
          ]}
        >
          {'\u0131'}
        </Text>
        {variant === 'heart' ? (
          <View
            style={[
              styles.titleWordHeartWrap,
              {
                top: Math.round(size * 0.08),
                width: heartSize,
                height: heartSize,
              },
            ]}
          >
            {Platform.OS === 'web' ? (
              <svg
                width={heartSize}
                height={heartSize}
                viewBox="0 0 24 24"
                fill={resolvedDotColor}
                style={{ display: 'block' }}
              >
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
              </svg>
            ) : (
              <Text style={{ fontSize: heartSize * 0.8, color: resolvedDotColor }}>💛</Text>
            )}
          </View>
        ) : (
          <View
            style={[
              styles.titleWordDot,
              {
                top: dotTop,
                width: dotSize,
                height: dotSize,
                borderRadius: dotSize / 2,
                backgroundColor: resolvedDotColor,
              },
            ]}
          />
        )}
      </View>
    </View>
  );
}

/**
 * Dumri Italic Brand Logo with Yellow Dot over the 'i'
 * Matches the official brand logo with ultra-crisp vector typography and yellow dot
 */
export function DumriLogoWordmark({
  size = 38,
  color = '#0F172A',
  dotColor = '#FACC15',
  heartColor,
  variant = 'dot',
}: {
  size?: number;
  color?: string;
  dotColor?: string;
  heartColor?: string;
  variant?: 'dot' | 'heart';
}) {
  const mourningMode = useMourningLogoMode();
  const activeDotColor = dotColor || heartColor || '#FACC15';

  // For the standard brand logo, use the official high-resolution, ultra-crisp transparent PNG image
  // with mathematically aligned dot and natural tittle spacing (switching to monochrome B&W when mourningMode is active)
  const isDefaultDarkNavy =
    !color || color === '#0F172A' || color === '#0B192C' || color === '#111827' || color === '#0A0A0A';
  const isGoldDot =
    !dotColor ||
    dotColor === '#FACC15' ||
    dotColor === '#FFC700' ||
    dotColor === '#EAB308' ||
    dotColor === '#F5B800' ||
    dotColor === '#D99B00';
  if (variant === 'dot' && isDefaultDarkNavy && isGoldDot) {
    const aspectRatio = 826 / 221;
    const width = Math.round(size * aspectRatio);
    return (
      <View style={styles.logoWordmarkContainer}>
        <Image
          source={mourningMode ? DUMRI_LOGO_BW_IMAGE_SOURCE : DUMRI_LOGO_IMAGE_SOURCE}
          style={{ width, height: size }}
          resizeMode="contain"
        />
      </View>
    );
  }

  const resolvedTextColor = mourningMode && isDefaultDarkNavy ? '#111111' : color;
  const resolvedDotColor =
    mourningMode && isGoldDot
      ? isDefaultDarkNavy
        ? '#737373'
        : '#BDBDBD'
      : activeDotColor;

  // Yellow circular dot as the tittle / head of the letter 'i' (vector fallback)
  const dotSize = Math.max(5, Math.round(size * 0.20));
  // Naturally spaced right above the dotless-i stem (matches authentic tittle spacing)
  const dotTop = Platform.OS === 'web' ? Math.round(size * 0.22) : Math.round(size * 0.20);
  // Aligned with the 15-degree stem slant axis
  const dotShiftX = Math.round(size * 0.02);

  // Fallback heart calculations (if variant === 'heart' is requested)
  const heartSize = Math.max(9, Math.round(size * 0.35));
  const heartTop = Math.round(size * 0.08);
  const heartRight = -Math.round(size * 0.135);

  return (
    <View style={styles.logoWordmarkContainer}>
      <Text
        style={[
          styles.logoWordmarkText,
          {
            fontSize: size,
            lineHeight: Math.round(size * 1.15),
            color: resolvedTextColor,
          },
        ]}
      >
        Dumr
      </Text>
      {/* Dotless i with dot acting as the head of the letter 'i' */}
      <View style={styles.logoDotlessIWrap}>
        <Text
          style={[
            styles.logoWordmarkText,
            {
              fontSize: size,
              lineHeight: Math.round(size * 1.15),
              color: resolvedTextColor,
            },
          ]}
        >
          {'\u0131'}
        </Text>
        {variant === 'heart' ? (
          <View
            style={[
              styles.logoHeartWrap,
              {
                top: heartTop,
                right: heartRight,
                width: heartSize,
                height: heartSize,
              },
            ]}
          >
            {Platform.OS === 'web' ? (
              <svg
                width={heartSize}
                height={heartSize}
                viewBox="0 0 24 24"
                fill={resolvedDotColor}
                style={{ display: 'block', overflow: 'visible' }}
              >
                <path
                  transform="rotate(10 12 12)"
                  d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                />
              </svg>
            ) : (
              <Text style={{ fontSize: heartSize * 0.85, color: resolvedDotColor }}>💛</Text>
            )}
          </View>
        ) : (
          <View
            style={[
              styles.logoDotWrap,
              {
                top: dotTop,
                width: dotSize,
                height: dotSize,
                borderRadius: dotSize / 2,
                backgroundColor: resolvedDotColor,
                transform: [{ translateX: dotShiftX }],
              },
            ]}
          >
            {Platform.OS === 'web' ? (
              <svg
                width={dotSize}
                height={dotSize}
                viewBox={`0 0 ${dotSize} ${dotSize}`}
                style={{ display: 'block' }}
              >
                <circle
                  cx={dotSize / 2}
                  cy={dotSize / 2}
                  r={dotSize / 2}
                  fill={resolvedDotColor}
                />
              </svg>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

/**
 * Service Tile Icons (Food, Bike, Car, Express, Laundry, Community)
 * Unified DUMRI Clean Duotone vector illustrations across Web, Android, and iOS via react-native-svg
 */
export function ServiceTileSvgIcon({
  type,
  size = 32,
}: {
  type: 'food' | 'ride' | 'bike' | 'car' | 'express' | 'laundry' | 'community';
  size?: number;
}) {
  if (type === 'ride') {
    return (
      <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
        <Circle cx="18" cy="18" r="15" fill="#FEF9C3" />
        {/* Passenger Car (Right-Back) */}
        <Path
          d="M15 14l2.2-5.2A2.2 2.2 0 0 1 19.2 7.4h7.1a2.2 2.2 0 0 1 2 1.4L30.5 14"
          fill="#F1F5F9"
          stroke="#111827"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        <Path d="M22.7 7.6V14" stroke="#CBD5E1" strokeWidth={1.1} strokeLinecap="round" />
        <Rect
          x="12.5"
          y="13.8"
          width="20.5"
          height="7.5"
          rx="2.6"
          fill="#FFFFFF"
          stroke="#111827"
          strokeWidth={1.8}
        />
        <Rect x="14.5" y="21" width="3.8" height="2.8" rx="1" fill="#111827" />
        <Rect x="27" y="21" width="3.8" height="2.8" rx="1" fill="#111827" />
        <Circle cx="16.4" cy="17.2" r="1.25" fill="#FACC15" stroke="#111827" strokeWidth={0.7} />
        <Circle cx="29.1" cy="17.2" r="1.25" fill="#FACC15" stroke="#111827" strokeWidth={0.7} />
        <Line x1="19.6" y1="17.6" x2="25.9" y2="17.6" stroke="#111827" strokeWidth={1.6} strokeLinecap="round" />
        {/* White separation halo behind Motorcycle */}
        <Path
          d="M3 26.8a4.2 4.2 0 0 1 7.6-2.4h3.2l1.6-4.8h1.9l-1-3.2h3.4v2.6l1.3 4.8a4.2 4.2 0 1 1-4.8 4.4H11a4.2 4.2 0 0 1-8-1.4Z"
          fill="#FFFFFF"
          stroke="#FFFFFF"
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        {/* Passenger Motorcycle / Scooter (Left-Front) */}
        <Path
          d="M5.6 25.8h7.5l2.5-6h2.6l1.9 6h-2.6"
          fill="#FACC15"
          stroke="#111827"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M7.2 21.2h5.2l1.1 4.6H6.1l1.1-4.6Z"
          fill="#FFFFFF"
          stroke="#111827"
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
        <Path d="M15.4 16.5h3.2M17 16.5l1.1 3.6" stroke="#111827" strokeWidth={1.8} strokeLinecap="round" />
        <Circle cx="6.8" cy="26.8" r="3.2" fill="#1F2937" stroke="#111827" strokeWidth={1.6} />
        <Circle cx="6.8" cy="26.8" r="1.2" fill="#FACC15" />
        <Circle cx="18.6" cy="26.8" r="3.2" fill="#1F2937" stroke="#111827" strokeWidth={1.6} />
        <Circle cx="18.6" cy="26.8" r="1.2" fill="#FACC15" />
      </Svg>
    );
  }
  if (type === 'community') {
    return (
      <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
        <Circle cx="18" cy="18" r="14" fill="#FEF9C3" />
        <Rect x="7" y="13" width="22" height="15" rx="4" fill="#FFFFFF" stroke="#0F172A" strokeWidth={2.1} />
        <Path d="M13 13v-2.2A2.2 2.2 0 0 1 15.2 8.6h5.6A2.2 2.2 0 0 1 23 10.8V13" stroke="#0F172A" strokeWidth={2.1} strokeLinecap="round" />
        <Rect x="7" y="13" width="22" height="5.5" rx="2.5" fill="#FACC15" stroke="#0F172A" strokeWidth={1.9} />
        <Circle cx="18" cy="22" r="2.6" fill="#0F172A" />
      </Svg>
    );
  }
  if (type === 'laundry') {
    return (
      <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
        <Rect x="6" y="4" width="24" height="28" rx="5.5" fill="#FFFFFF" stroke="#111827" strokeWidth={2.1} />
        <Rect x="6" y="4" width="24" height="6.5" rx="4" fill="#F5B800" stroke="#111827" strokeWidth={2} />
        <Circle cx="10.5" cy="7.3" r="1.1" fill="#111827" />
        <Rect x="21" y="6.2" width="6" height="2.2" rx="1.1" fill="#111827" />
        <Circle cx="18" cy="20.5" r="8.2" fill="#0F172A" stroke="#111827" strokeWidth={1.6} />
        <Circle cx="18" cy="20.5" r="5.8" fill="#2DD4BF" />
        <Path d="M12.5 20.5c1.8-2.2 3.8-2.2 5.5 0 1.7 2.2 3.7 2.2 5.5 0-.3 3.2-2.7 5.5-5.5 5.5-2.8 0-5.2-2.3-5.5-5.5Z" fill="#0F766E" />
        <Circle cx="26.5" cy="11.5" r="3.4" fill="#F5B800" stroke="#FFFFFF" strokeWidth={1.2} />
      </Svg>
    );
  }
  if (type === 'food') {
    return (
      <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
        <Circle cx="18" cy="18" r="14" fill="#FACC15" fillOpacity={0.35} />
        <Path
          d="M11 7v8c0 1.8 1.2 3.2 2.8 3.5V29a1.2 1.2 0 0 0 2.4 0V18.5c1.6-.3 2.8-1.7 2.8-3.5V7"
          stroke="#111827"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path d="M13.8 7v5.5M16.2 7v5.5" stroke="#111827" strokeWidth={1.8} strokeLinecap="round" />
        <Path
          d="M24.5 7c-2.2 0-3.8 2.2-3.8 5 0 2.3 1.2 4.2 2.8 4.8V29a1 1 0 0 0 2 0V16.8c1.6-.6 2.8-2.5 2.8-4.8 0-2.8-1.6-5-3.8-5Z"
          fill="#FACC15"
          stroke="#111827"
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
      </Svg>
    );
  }

  if (type === 'bike') {
    return (
      <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
        <Rect x="5" y="11" width="8" height="7" rx="1.5" fill="#FACC15" stroke="#111827" strokeWidth={2} />
        <Path
          d="M9 24h10l3.5-8h3.5l2.5 8H25"
          fill="#FFFFFF"
          stroke="#111827"
          strokeWidth={2.1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path d="M11 18h7l1.5 6H9.5L11 18Z" fill="#FFFFFF" stroke="#111827" strokeWidth={2} />
        <Path d="M22.5 11h4M24.5 11l1.5 5" stroke="#111827" strokeWidth={2.2} strokeLinecap="round" />
        <Circle cx="9.5" cy="25.5" r="4" fill="#1F2937" stroke="#111827" strokeWidth={2} />
        <Circle cx="9.5" cy="25.5" r="1.5" fill="#FACC15" />
        <Circle cx="26.5" cy="25.5" r="4" fill="#1F2937" stroke="#111827" strokeWidth={2} />
        <Circle cx="26.5" cy="25.5" r="1.5" fill="#FACC15" />
      </Svg>
    );
  }

  if (type === 'car') {
    return (
      <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
        <Path
          d="M9 17l2.8-6.5A2.5 2.5 0 0 1 14.1 9h7.8a2.5 2.5 0 0 1 2.3 1.5L27 17"
          fill="#F1F5F9"
          stroke="#111827"
          strokeWidth={2.1}
        />
        <Path d="M18 9v8" stroke="#CBD5E1" strokeWidth={1.4} strokeLinecap="round" />
        <Rect x="6" y="16.5" width="24" height="8.5" rx="3" fill="#FFFFFF" stroke="#111827" strokeWidth={2.1} />
        <Rect x="8" y="24" width="4.5" height="3.5" rx="1.2" fill="#111827" />
        <Rect x="23.5" y="24" width="4.5" height="3.5" rx="1.2" fill="#111827" />
        <Circle cx="10.5" cy="20.5" r="1.5" fill="#FACC15" stroke="#111827" strokeWidth={0.8} />
        <Circle cx="25.5" cy="20.5" r="1.5" fill="#FACC15" stroke="#111827" strokeWidth={0.8} />
        <Line x1="14.5" y1="21" x2="21.5" y2="21" stroke="#111827" strokeWidth={2} strokeLinecap="round" />
      </Svg>
    );
  }

  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <Path
        d="M18 6L30 12.5V24.5L18 31L6 24.5V12.5L18 6Z"
        fill="#FACC15"
        stroke="#111827"
        strokeWidth={2.1}
        strokeLinejoin="round"
      />
      <Path d="M18 6L30 12.5L18 19L6 12.5L18 6Z" fill="#FEF08A" stroke="#111827" strokeWidth={2} strokeLinejoin="round" />
      <Path d="M18 19V31" stroke="#111827" strokeWidth={2.1} />
      <Path d="M12 9.2L24 15.8V20L12 13.5V9.2Z" fill="#F59E0B" stroke="#111827" strokeWidth={1.6} strokeLinejoin="round" />
    </Svg>
  );
}

/**
 * Cuisine Category Icons (Thai, Japanese, Pizza, Dessert, More)
 * Unified across Web, Android, and iOS via react-native-svg
 */
export function CuisineSvgIcon({
  type,
  size = 28,
}: {
  type: 'Thai' | 'Japanese' | 'Pizza' | 'Dessert' | 'All';
  size?: number;
}) {
  if (type === 'Thai') {
    return (
      <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
        <Path d="M4 15h20c0 5.5-4.5 9-10 9s-10-3.5-10-9Z" fill="#F59E0B" stroke="#111827" strokeWidth={1.8} />
        <Path d="M6 15c2-3 5-4 8-2s5 1 8-1" stroke="#111827" strokeWidth={1.8} strokeLinecap="round" />
        <Path d="M11 7c0 1.5-1 2.5-1 4M15 6c0 1.5-1 2.5-1 4M19 7c0 1.5-1 2.5-1 4" stroke="#D97706" strokeWidth={1.6} strokeLinecap="round" />
      </Svg>
    );
  }

  if (type === 'Japanese') {
    return (
      <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
        <Ellipse cx="14" cy="16" rx="9" ry="6" fill="#1F2937" stroke="#111827" strokeWidth={1.8} />
        <Ellipse cx="14" cy="14.5" rx="7" ry="4" fill="#FFFFFF" />
        <Circle cx="14" cy="14.5" r="2.8" fill="#EF4444" />
        <Line x1="4" y1="8" x2="24" y2="5" stroke="#92400E" strokeWidth={2} strokeLinecap="round" />
      </Svg>
    );
  }

  if (type === 'Pizza') {
    return (
      <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
        <Path d="M14 4L24 22C18 24.5 10 24.5 4 22L14 4Z" fill="#FACC15" stroke="#111827" strokeWidth={1.8} strokeLinejoin="round" />
        <Path d="M5.5 19.5C11 22 17 22 22.5 19.5" stroke="#D97706" strokeWidth={2.5} strokeLinecap="round" />
        <Circle cx="14" cy="13" r="1.8" fill="#EF4444" />
        <Circle cx="11.5" cy="17.5" r="1.6" fill="#EF4444" />
        <Circle cx="16.8" cy="17" r="1.6" fill="#EF4444" />
      </Svg>
    );
  }

  if (type === 'Dessert') {
    return (
      <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
        <Path d="M6 15h16c-.8 5-4 8-8 8s-7.2-3-8-8Z" fill="#FACC15" stroke="#111827" strokeWidth={1.8} />
        <Circle cx="11" cy="12" r="3.5" fill="#FDE047" stroke="#111827" strokeWidth={1.6} />
        <Circle cx="17" cy="12" r="3.5" fill="#F59E0B" stroke="#111827" strokeWidth={1.6} />
        <Circle cx="14" cy="8.5" r="2" fill="#EF4444" />
      </Svg>
    );
  }

  return (
    <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
      <Rect x="5" y="5" width="7" height="7" rx="2" fill="#FACC15" stroke="#111827" strokeWidth={1.8} />
      <Rect x="16" y="5" width="7" height="7" rx="2" fill="#FEF08A" stroke="#111827" strokeWidth={1.8} />
      <Rect x="5" y="16" width="7" height="7" rx="2" fill="#FEF08A" stroke="#111827" strokeWidth={1.8} />
      <Rect x="16" y="16" width="7" height="7" rx="2" fill="#FACC15" stroke="#111827" strokeWidth={1.8} />
    </Svg>
  );
}

/**
 * 3D Yellow Gift Box SVG Illustration for Promo Banners & Dumri Rewards Card
 */
export function GiftBox3DSvg({ size = 64 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 72 72" fill="none">
      <Ellipse cx="36" cy="64" rx="24" ry="5" fill="#D97706" fillOpacity={0.22} />
      <Path d="M14 30h44v28a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V30Z" fill="#FEF08A" stroke="#F59E0B" strokeWidth={1.8} />
      <Path d="M36 30h22v28a4 4 0 0 1-4 4H36V30Z" fill="#FDE047" />
      <Rect x="31" y="30" width="10" height="32" fill="#F59E0B" />
      <Rect x="10" y="21" width="52" height="10" rx="2.5" fill="#FFFFFF" stroke="#F59E0B" strokeWidth={1.8} />
      <Rect x="31" y="21" width="10" height="10" fill="#D97706" />
      <Path
        d="M36 21C31 11 20 11 22 18C23.5 21 31 21 36 21Z"
        fill="#F59E0B"
        stroke="#B45309"
        strokeWidth={1.5}
      />
      <Path
        d="M36 21C41 11 52 11 50 18C48.5 21 41 21 36 21Z"
        fill="#FACC15"
        stroke="#B45309"
        strokeWidth={1.5}
      />
      <Circle cx="36" cy="20" r="3.5" fill="#B45309" />
    </Svg>
  );
}

/**
 * 3D Monochrome Gold Dumri Coin SVG Illustration (เหรียญ DUMRI ดำริ — ตัว D สีทองวางบนดอกบัวสีทอง)
 * Used in Customer Profile and Loyalty Rewards Section (SVG on Web, transparent PNG on iOS/Android)
 */
export function DumriCoin3DSvg({ size = 64 }: { size?: number }) {
  const rawId = React.useId();
  const uid = `dmrCoin_${rawId.replace(/[^a-zA-Z0-9_]/g, '')}`;

  if (Platform.OS !== 'web') {
    return (
      <Image
        source={DUMRI_COIN_GOLD_IMAGE_SOURCE}
        style={{ width: size, height: size }}
        resizeMode="contain"
      />
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <defs>
        {/* 3D Extruded Gold Coin Edge */}
        <linearGradient id={`${uid}_edge`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#6B3B03" />
          <stop offset="22%" stopColor="#CA8A04" />
          <stop offset="48%" stopColor="#FDE047" />
          <stop offset="72%" stopColor="#B47607" />
          <stop offset="100%" stopColor="#613402" />
        </linearGradient>

        {/* Outer Raised 24K Gold Rim */}
        <linearGradient id={`${uid}_rim`} x1="15%" y1="8%" x2="85%" y2="92%">
          <stop offset="0%" stopColor="#FFF5C0" />
          <stop offset="24%" stopColor="#FDE047" />
          <stop offset="54%" stopColor="#EAB308" />
          <stop offset="82%" stopColor="#B47607" />
          <stop offset="100%" stopColor="#784503" />
        </linearGradient>

        {/* Satin Recessed Gold Coin Field (pure warm gold depth so embossed gold D & lotus gleam) */}
        <radialGradient id={`${uid}_field`} cx="36%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#F2C029" />
          <stop offset="40%" stopColor="#D19105" />
          <stop offset="80%" stopColor="#9E6204" />
          <stop offset="100%" stopColor="#764503" />
        </radialGradient>

        {/* Mirror-Bright Raised 24K Gold Relief (for D & center lotus petals) */}
        <linearGradient id={`${uid}_relief`} x1="16%" y1="6%" x2="84%" y2="94%">
          <stop offset="0%" stopColor="#FFF6C4" />
          <stop offset="30%" stopColor="#FDE047" />
          <stop offset="65%" stopColor="#EAB308" />
          <stop offset="100%" stopColor="#B47607" />
        </linearGradient>

        {/* Sculpted Satin Gold for Outer Lotus Petals */}
        <linearGradient id={`${uid}_petalSide`} x1="10%" y1="10%" x2="90%" y2="90%">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="48%" stopColor="#EAB308" />
          <stop offset="100%" stopColor="#925A04" />
        </linearGradient>

        {/* Diagonal Gold Luster Sweep */}
        <linearGradient id={`${uid}_sheen`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFF9DB" stopOpacity="0.42" />
          <stop offset="36%" stopColor="#FEF08A" stopOpacity="0.12" />
          <stop offset="56%" stopColor="#FEF08A" stopOpacity="0" />
          <stop offset="100%" stopColor="#FFF9DB" stopOpacity="0" />
        </linearGradient>

        <clipPath id={`${uid}_clip`}>
          <circle cx="50" cy="48" r="41.5" />
        </clipPath>
      </defs>

      {/* Soft Ground Drop Shadow */}
      <ellipse cx="50" cy="93.5" rx="28" ry="3.6" fill="#000000" fillOpacity="0.28" />

      {/* 3D Minted Gold Coin Thickness */}
      <circle cx="50" cy="52.4" r="42" fill={`url(#${uid}_edge)`} />
      <circle cx="50" cy="50.5" r="42" fill="#B47607" fillOpacity="0.45" />

      {/* Outer Raised Gold Coin Face */}
      <circle
        cx="50"
        cy="48"
        r="42"
        fill={`url(#${uid}_rim)`}
        stroke="#FEF08A"
        strokeOpacity="0.6"
        strokeWidth="0.9"
      />

      {/* Minted Royal Beaded Gold Border Ring */}
      <circle
        cx="50"
        cy="48.5"
        r="38.2"
        stroke="#713F04"
        strokeOpacity="0.62"
        strokeWidth="2"
        strokeDasharray="1.7 3.1"
        strokeLinecap="round"
        fill="none"
      />
      <circle
        cx="50"
        cy="48"
        r="38.2"
        stroke="#FEF08A"
        strokeOpacity="0.92"
        strokeWidth="1.45"
        strokeDasharray="1.7 3.1"
        strokeLinecap="round"
        fill="none"
      />

      {/* Recessed Satin Gold Inner Field */}
      <circle cx="50" cy="48" r="34.8" fill={`url(#${uid}_field)`} stroke="#6B3B03" strokeWidth="1.25" />
      <circle cx="50" cy="48" r="33.8" stroke="#FEF08A" strokeOpacity="0.42" strokeWidth="0.7" fill="none" />

      {/* Deep-Gold Carved Relief Shadow Under Golden Lotus */}
      <g transform="translate(0.9, 1.5)" fill="#613402" fillOpacity="0.66">
        <path d="M 32.5 73.8 Q 50 78.6 67.5 73.8 Q 50 76.2 32.5 73.8 Z" />
        <path d="M 46.8 71.5 C 36 71.5 26 66.8 23 58.2 C 30.8 58.6 39.5 62.6 46.2 68.8 Z" />
        <path d="M 53.2 71.5 C 64 71.5 74 66.8 77 58.2 C 69.2 58.6 60.5 62.6 53.8 68.8 Z" />
        <path d="M 48.2 72.4 C 38 71 30.8 63.8 30 54.4 C 36.8 56.5 43.2 61.8 47.7 69.2 Z" />
        <path d="M 51.8 72.4 C 62 71 69.2 63.8 70 54.4 C 63.2 56.5 56.8 61.8 52.3 69.2 Z" />
        <path d="M 49.2 72.8 C 42.6 70 39 63 40.3 55 C 45 58.3 48 64.5 49.6 70.6 Z" />
        <path d="M 50.8 72.8 C 57.4 70 61 63 59.7 55 C 55 58.3 52 64.5 50.4 70.6 Z" />
        <path d="M 50 53.8 C 54.2 60 54.8 67.6 50 73.5 C 45.2 67.6 45.8 60 50 53.8 Z" />
      </g>

      {/* Sculpted Monochrome Gold Blooming Lotus Pedestal (ดอกบัวสีทอง) */}
      <g>
        <path
          d="M 46.8 71.5 C 36 71.5 26 66.8 23 58.2 C 30.8 58.6 39.5 62.6 46.2 68.8 Z"
          fill={`url(#${uid}_petalSide)`}
          stroke="#FEF08A"
          strokeOpacity="0.65"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />
        <path
          d="M 53.2 71.5 C 64 71.5 74 66.8 77 58.2 C 69.2 58.6 60.5 62.6 53.8 68.8 Z"
          fill={`url(#${uid}_petalSide)`}
          stroke="#FEF08A"
          strokeOpacity="0.65"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />
        <path
          d="M 48.2 72.4 C 38 71 30.8 63.8 30 54.4 C 36.8 56.5 43.2 61.8 47.7 69.2 Z"
          fill={`url(#${uid}_relief)`}
          stroke="#FEF3C7"
          strokeOpacity="0.72"
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
        <path
          d="M 51.8 72.4 C 62 71 69.2 63.8 70 54.4 C 63.2 56.5 56.8 61.8 52.3 69.2 Z"
          fill={`url(#${uid}_relief)`}
          stroke="#FEF3C7"
          strokeOpacity="0.72"
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
        <path
          d="M 49.2 72.8 C 42.6 70 39 63 40.3 55 C 45 58.3 48 64.5 49.6 70.6 Z"
          fill={`url(#${uid}_petalSide)`}
          stroke="#FEF08A"
          strokeOpacity="0.75"
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
        <path
          d="M 50.8 72.8 C 57.4 70 61 63 59.7 55 C 55 58.3 52 64.5 50.4 70.6 Z"
          fill={`url(#${uid}_petalSide)`}
          stroke="#FEF08A"
          strokeOpacity="0.75"
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
        <path
          d="M 50 53.8 C 54.2 60 54.8 67.6 50 73.5 C 45.2 67.6 45.8 60 50 53.8 Z"
          fill={`url(#${uid}_relief)`}
          stroke="#FFF6C4"
          strokeOpacity="0.82"
          strokeWidth="0.7"
          strokeLinejoin="round"
        />
        <path
          d="M 32.5 73.8 Q 50 78.6 67.5 73.8 Q 50 76.2 32.5 73.8 Z"
          fill={`url(#${uid}_relief)`}
          opacity="0.9"
        />
      </g>

      {/* Deep-Gold Carved Relief Drop Shadow Under 'D' */}
      <path
        d="M 35 23.2 L 49.6 23.2 C 60.2 23.2 66.8 29.8 66.8 38.85 C 66.8 47.9 60.2 54.5 49.6 54.5 L 35 54.5 L 35 51.9 C 37.1 51.6 37.9 50.9 37.9 49.3 L 37.9 28.4 C 37.9 26.8 37.1 26.1 35 25.8 Z M 44.3 28.9 L 44.3 48.8 L 49.3 48.8 C 56 48.8 59.8 44.8 59.8 38.85 C 59.8 32.9 56 28.9 49.3 28.9 Z"
        fillRule="evenodd"
        fill="#613402"
        fillOpacity="0.74"
        transform="translate(1.1, 1.7)"
      />

      {/* Raised Solid-Gold Sculpted 'D' Resting Directly on Lotus */}
      <path
        d="M 35 23.2 L 49.6 23.2 C 60.2 23.2 66.8 29.8 66.8 38.85 C 66.8 47.9 60.2 54.5 49.6 54.5 L 35 54.5 L 35 51.9 C 37.1 51.6 37.9 50.9 37.9 49.3 L 37.9 28.4 C 37.9 26.8 37.1 26.1 35 25.8 Z M 44.3 28.9 L 44.3 48.8 L 49.3 48.8 C 56 48.8 59.8 44.8 59.8 38.85 C 59.8 32.9 56 28.9 49.3 28.9 Z"
        fillRule="evenodd"
        fill={`url(#${uid}_relief)`}
        stroke="#FEF08A"
        strokeOpacity="0.82"
        strokeWidth="0.75"
        strokeLinejoin="round"
      />

      {/* Diagonal Metallic Gold Luster Sweep */}
      <g clipPath={`url(#${uid}_clip)`}>
        <path d="M 6 24 C 24 8 56 6 88 20 L 76 34 C 50 22 28 24 10 42 Z" fill={`url(#${uid}_sheen)`} />
      </g>
    </svg>
  );
}

/**
 * Top-Down / Isometric Rider Scooter Marker for Live Map Tracking
 * Unified across Web, Android, and iOS via react-native-svg
 */
export function MapRiderScooterSvg({ size = 44 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <Ellipse cx="24" cy="41" rx="14" ry="4.5" fill="#000000" fillOpacity={0.22} />
      <Circle cx="13" cy="34" r="5.5" fill="#18181B" stroke="#111827" strokeWidth={2} />
      <Circle cx="13" cy="34" r="2" fill="#FACC15" />
      <Circle cx="35" cy="34" r="5.5" fill="#18181B" stroke="#111827" strokeWidth={2} />
      <Circle cx="35" cy="34" r="2" fill="#FACC15" />
      <Rect x="6" y="15" width="11" height="10" rx="2" fill="#FACC15" stroke="#111827" strokeWidth={2} />
      <Path
        d="M12 33h15l5-11h3l2 11h-3"
        fill="#FACC15"
        stroke="#111827"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M15 24h11l2 9H13l2-9Z" fill="#FACC15" stroke="#111827" strokeWidth={2} />
      <Circle cx="23" cy="12" r="4.5" fill="#FACC15" stroke="#111827" strokeWidth={2} />
      <Path d="M19 17c1.5-1 5.5-1 7 1l3 4h-9l-1-5Z" fill="#18181B" />
      <Path d="M29 16h5M31.5 16l2 6" stroke="#111827" strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

/**
 * Clean Crisp Line Icons for Headers, Lists, Checkout, and Profile
 * Unified across Web, Android, and iOS via react-native-svg
 */
export function CleanLineIcon({
  name,
  size = 20,
  color = '#111827',
}: {
  name:
    | 'arrow-left'
    | 'heart'
    | 'heart-filled'
    | 'share'
    | 'search'
    | 'pin'
    | 'clock'
    | 'phone'
    | 'chat'
    | 'trash'
    | 'orders'
    | 'wallet'
    | 'card'
    | 'help'
    | 'settings'
    | 'target'
    | 'home'
    | 'work'
    | 'plus-circle'
    | 'chevron-right'
    | 'chevron-down'
    | 'camera'
    | 'book'
    | 'globe'
    | 'user';
  size?: number;
  color?: string;
}) {
  switch (name) {
    case 'arrow-left':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M19 12H5M12 19l-7-7 7-7" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'heart':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case 'heart-filled':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="#EF4444">
          <Path
            d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
            fill="#EF4444"
            stroke="#EF4444"
            strokeWidth={2}
          />
        </Svg>
      );
    case 'share':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'search':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="11" cy="11" r="7.5" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
          <Line x1="20" y1="20" x2="16.35" y2="16.35" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );
    case 'pin':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2.1} />
          <Circle cx="12" cy="10" r="3" fill="#FFFFFF" stroke={color} strokeWidth={2.1} />
        </Svg>
      );
    case 'clock':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="9" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
          <Polyline points="12,7 12,12 15.5,14" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'phone':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92z"
            fill={color}
            fillOpacity={0.14}
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case 'chat':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <Line x1="8" y1="9" x2="16" y2="9" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="8" y1="13" x2="13" y2="13" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      );
    case 'trash':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polyline points="3,6 5,6 21,6" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );
    case 'orders':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="4" y="3" width="16" height="18" rx="2.5" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
          <Line x1="8" y1="8" x2="16" y2="8" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="8" y1="12" x2="16" y2="12" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="8" y1="16" x2="13" y2="16" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );
    case 'wallet':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="2" y="5" width="20" height="15" rx="3" fill="#FACC15" stroke={color} strokeWidth={2} />
          <Path d="M16 11h6v4h-6a2 2 0 0 1 0-4z" fill="#FEF08A" stroke={color} strokeWidth={1.8} />
          <Circle cx="18" cy="13" r="1" fill={color} />
        </Svg>
      );
    case 'card':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="2" y="5" width="20" height="14" rx="2.5" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
          <Line x1="2" y1="10" x2="22" y2="10" stroke={color} strokeWidth={2} />
        </Svg>
      );
    case 'help':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="9.5" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
          <Path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Circle cx="12" cy="17" r="1" fill={color} />
        </Svg>
      );
    case 'settings':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
            fill={color}
            fillOpacity={0.14}
            stroke={color}
            strokeWidth={2}
          />
          <Circle cx="12" cy="12" r="3" fill="#FFFFFF" stroke={color} strokeWidth={2} />
        </Svg>
      );
    case 'target':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="7" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
          <Circle cx="12" cy="12" r="2.5" fill={color} />
          <Line x1="12" y1="2" x2="12" y2="5" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="12" y1="19" x2="12" y2="22" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="2" y1="12" x2="5" y2="12" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="19" y1="12" x2="22" y2="12" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );
    case 'home':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M3 10L12 3l9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10z" fill="#FEF08A" stroke={color} strokeWidth={1.9} />
          <Path d="M9 21v-6h6v6" fill="#FFFFFF" stroke={color} strokeWidth={1.9} />
        </Svg>
      );
    case 'work':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="3" y="7" width="18" height="13" rx="2" fill="#FEF08A" stroke={color} strokeWidth={1.9} />
          <Path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" stroke={color} strokeWidth={1.9} />
        </Svg>
      );
    case 'plus-circle':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="9" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={1.9} />
          <Line x1="12" y1="8" x2="12" y2="16" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="8" y1="12" x2="16" y2="12" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      );
    case 'chevron-right':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polyline points="9,18 15,12 9,6" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'chevron-down':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polyline points="6,9 12,15 18,9" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'camera':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx="12" cy="13" r="4" fill="#FFFFFF" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'book':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M2 4.5A2.5 2.5 0 0 1 4.5 2H10a2.5 2.5 0 0 1 2 1 2.5 2.5 0 0 1 2-1h5.5A2.5 2.5 0 0 1 22 4.5v14a1 1 0 0 1-1 1h-6.5a2.5 2.5 0 0 0-2.5 2 2.5 2.5 0 0 0-2.5-2H3a1 1 0 0 1-1-1v-14z"
            fill={color}
            fillOpacity={0.12}
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line x1="12" y1="3.5" x2="12" y2="20.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      );
    case 'globe':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="9.5" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
          <Line x1="2.8" y1="12" x2="21.2" y2="12" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Ellipse cx="12" cy="12" rx="4.2" ry="9.5" stroke={color} strokeWidth={1.9} />
        </Svg>
      );
    case 'user':
    default:
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="8" r="4" fill={color} fillOpacity={0.18} stroke={color} strokeWidth={1.9} />
          <Path d="M4.5 20.5c0-3.8 3.4-6.5 7.5-6.5s7.5 2.7 7.5 6.5" fill={color} fillOpacity={0.18} stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      );
  }
}

const styles = StyleSheet.create({
  logoWordmarkContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
    position: 'relative',
    display: 'inline-flex' as any,
  },
  logoWordmarkText: {
    color: '#0F172A',
    fontWeight: '900',
    fontStyle: 'italic',
    letterSpacing: -0.5,
    fontFamily: Platform.OS === 'web'
      ? "'Plus Jakarta Sans', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
      : undefined,
    includeFontPadding: false,
  },
  logoDotlessIWrap: {
    position: 'relative',
    display: Platform.OS === 'web' ? ('inline-flex' as any) : undefined,
  },
  logoHeartWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoDotWrap: {
    position: 'absolute',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.35,
    shadowRadius: 1.5,
    elevation: 2,
  },
  titleWordContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
    display: Platform.OS === 'web' ? ('inline-flex' as any) : undefined,
  },
  titleWordStem: {
    fontWeight: '800',
    letterSpacing: -0.3,
    fontFamily: Platform.OS === 'web'
      ? "'Plus Jakarta Sans', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
      : undefined,
    includeFontPadding: false,
  },
  titleWordDotlessWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  titleWordDot: {
    position: 'absolute',
    alignSelf: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.4,
    shadowRadius: 1.5,
    elevation: 2,
  },
  titleWordHeartWrap: {
    position: 'absolute',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nativeLogoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  nativeLogoText: {
    color: '#111827',
    fontStyle: 'italic',
    ...makeFontStyle('900', 'display'),
  },
  nativeHeart: {
    fontSize: 10,
    marginLeft: -8,
    marginTop: 2,
  },
  nativeScooterBubble: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FEF08A',
    borderWidth: 2,
    borderColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
