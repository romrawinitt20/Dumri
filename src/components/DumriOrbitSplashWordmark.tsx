import React, { useEffect, useRef } from 'react';
import {
  View,
  Image,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  StyleProp,
  ViewStyle,
} from 'react-native';
import { useMourningLogoMode } from '../hooks/useMourningLogoMode';

/**
 * Exact 4.00-second splash choreography timing:
 * - 0.00s – 1.80s: Letters D, u, m, r, i orbit in from surrounding angles + 24K gold dot lands over 'i'
 * - 1.80s – 3.80s: Assembled Dumri wordmark holds completely steady for 2.00 full seconds
 * - 3.80s – 4.00s: Smooth 200ms fade transition straight into Login (or home if permanently logged in)
 */
export const SPLASH_ASSEMBLE_MS = 1800;
export const SPLASH_HOLD_MS = 2000;
export const SPLASH_FADE_OUT_MS = 200;
export const SPLASH_HOLD_END_MS = SPLASH_ASSEMBLE_MS + SPLASH_HOLD_MS; // 3800ms
export const SPLASH_TOTAL_MS = SPLASH_HOLD_END_MS + SPLASH_FADE_OUT_MS; // 4000ms

const LOGO_BASE_W = 826;
const LOGO_BASE_H = 221;
const REF_DISPLAY_W = 260;

// Exact pixel-perfect glyph sprites extracted from assets/images/dumri-logo.png
const GLYPH_D = require('../../assets/images/splash/glyph-d.png');
const GLYPH_U = require('../../assets/images/splash/glyph-u.png');
const GLYPH_M = require('../../assets/images/splash/glyph-m.png');
const GLYPH_R = require('../../assets/images/splash/glyph-r.png');
const GLYPH_I = require('../../assets/images/splash/glyph-i.png');
const GLYPH_DOT_GOLD = require('../../assets/images/splash/glyph-dot-gold.png');
const GLYPH_DOT_BW = require('../../assets/images/splash/glyph-dot-bw.png');

interface OrbitGlyphSpec {
  key: 'D' | 'u' | 'm' | 'r' | 'i';
  source: number;
  x: number;
  y: number;
  w: number;
  h: number;
  startX: number;
  startY: number;
  startRotDeg: number;
  startScale: number;
  delay: number;
  duration: number;
}

const LETTER_SPECS: OrbitGlyphSpec[] = [
  {
    key: 'D',
    source: GLYPH_D,
    x: 20,
    y: 31,
    w: 185,
    h: 172,
    startX: -120,
    startY: -62,
    startRotDeg: -18,
    startScale: 0.75,
    delay: 0,
    duration: 1450,
  },
  {
    key: 'u',
    source: GLYPH_U,
    x: 211,
    y: 79,
    w: 155,
    h: 127,
    startX: -70,
    startY: 72,
    startRotDeg: 14,
    startScale: 0.78,
    delay: 80,
    duration: 1450,
  },
  {
    key: 'm',
    source: GLYPH_M,
    x: 363,
    y: 76,
    w: 235,
    h: 127,
    startX: 0,
    startY: -75,
    startRotDeg: -8,
    startScale: 0.72,
    delay: 140,
    duration: 1420,
  },
  {
    key: 'r',
    source: GLYPH_R,
    x: 603,
    y: 76,
    w: 129,
    h: 127,
    startX: 74,
    startY: 72,
    startRotDeg: -14,
    startScale: 0.78,
    delay: 80,
    duration: 1450,
  },
  {
    key: 'i',
    source: GLYPH_I,
    x: 711,
    y: 79,
    w: 80,
    h: 124,
    startX: 120,
    startY: -58,
    startRotDeg: 18,
    startScale: 0.75,
    delay: 0,
    duration: 1450,
  },
];

// Exact golden dot bounding box above 'i' in dumri-logo.png
const DOT_SPEC = {
  x: 753,
  y: 17,
  w: 45,
  h: 44,
  startX: 56,
  startY: -88,
  startScale: 0.2,
  delay: 1280,
  duration: 520, // Finishes cleanly at 1800ms
};

export interface DumriOrbitSplashWordmarkProps {
  width?: number;
  style?: StyleProp<ViewStyle>;
  onAssembleComplete?: () => void;
}

/**
 * Animated DUMRI Splash Wordmark (Option 2 — Orbit / ลอยมารวมจากรอบทิศ)
 * Renders the exact official Dumri typography with a 24K yellow-gold dot over 'i'
 * designed to stay razor-sharp on DUMRI's brand yellow (#FACC15) background.
 */
export function DumriOrbitSplashWordmark({
  width = 240,
  style,
  onAssembleComplete,
}: DumriOrbitSplashWordmarkProps) {
  const mourningMode = useMourningLogoMode();
  const height = Math.round(width * (LOGO_BASE_H / LOGO_BASE_W));
  const sx = width / LOGO_BASE_W;
  const sy = height / LOGO_BASE_H;
  const offsetScale = width / REF_DISPLAY_W;
  const useNativeDriver = Platform.OS !== 'web';

  const letterProgress = useRef(LETTER_SPECS.map(() => new Animated.Value(0))).current;
  const dotProgress = useRef(new Animated.Value(0)).current;
  const dotOpacity = useRef(new Animated.Value(0)).current;
  const glintProgress = useRef(new Animated.Value(0)).current;
  const onAssembleCompleteRef = useRef(onAssembleComplete);
  onAssembleCompleteRef.current = onAssembleComplete;

  useEffect(() => {
    const letterAnims = LETTER_SPECS.map((spec, idx) =>
      Animated.sequence([
        Animated.delay(spec.delay),
        Animated.timing(letterProgress[idx], {
          toValue: 1,
          duration: spec.duration,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
      ])
    );

    const dotMotionAnim = Animated.sequence([
      Animated.delay(DOT_SPEC.delay),
      Animated.parallel([
        Animated.timing(dotProgress, {
          toValue: 1,
          duration: DOT_SPEC.duration,
          easing: Easing.out(Easing.back(1.7)),
          useNativeDriver,
        }),
        Animated.timing(dotOpacity, {
          toValue: 1,
          duration: Math.round(DOT_SPEC.duration * 0.45),
          easing: Easing.out(Easing.quad),
          useNativeDriver,
        }),
      ]),
    ]);

    const glintAnim = Animated.sequence([
      Animated.delay(1720),
      Animated.timing(glintProgress, {
        toValue: 1,
        duration: 520,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }),
    ]);

    const assembleGroup = Animated.parallel([...letterAnims, dotMotionAnim]);
    assembleGroup.start(({ finished }) => {
      if (finished) {
        onAssembleCompleteRef.current?.();
      }
    });
    glintAnim.start();

    return () => {
      assembleGroup.stop();
      glintAnim.stop();
    };
  }, [dotOpacity, dotProgress, glintProgress, letterProgress, useNativeDriver]);

  const dotLeft = DOT_SPEC.x * sx;
  const dotTop = DOT_SPEC.y * sy;
  const dotWidth = Math.max(12, DOT_SPEC.w * sx);
  const dotHeight = Math.max(12, DOT_SPEC.h * sy);

  const dotTranslateX = dotProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [DOT_SPEC.startX * offsetScale, 0],
  });
  const dotTranslateY = dotProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [DOT_SPEC.startY * offsetScale, 0],
  });
  const dotScale = dotProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [DOT_SPEC.startScale, 1],
  });

  const glintOpacity = glintProgress.interpolate({
    inputRange: [0, 0.15, 1],
    outputRange: [0, 0.9, 0],
  });
  const glintScale = glintProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.85, 2.05],
  });

  return (
    <View
      style={[styles.canvas, { width, height }, style]}
      accessible
      accessibilityLabel="Dumri"
    >
      {LETTER_SPECS.map((spec, idx) => {
        const p = letterProgress[idx];
        const translateX = p.interpolate({
          inputRange: [0, 1],
          outputRange: [spec.startX * offsetScale, 0],
        });
        const translateY = p.interpolate({
          inputRange: [0, 1],
          outputRange: [spec.startY * offsetScale, 0],
        });
        const rotate = p.interpolate({
          inputRange: [0, 1],
          outputRange: [`${spec.startRotDeg}deg`, '0deg'],
        });
        const scale = p.interpolate({
          inputRange: [0, 1],
          outputRange: [spec.startScale, 1],
        });
        const opacity = p.interpolate({
          inputRange: [0, 0.45, 1],
          outputRange: [0, 1, 1],
        });

        return (
          <Animated.View
            key={spec.key}
            style={{
              position: 'absolute',
              left: spec.x * sx,
              top: spec.y * sy,
              width: spec.w * sx,
              height: spec.h * sy,
              opacity,
              transform: [{ translateX }, { translateY }, { rotate }, { scale }],
            }}
          >
            <Image
              source={spec.source}
              style={[styles.fullImg, mourningMode ? styles.mourningGlyphTint : undefined]}
              resizeMode="contain"
            />
          </Animated.View>
        );
      })}

      {/* Subtle golden glint ring when the dot lands over 'i' */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: dotLeft - 4,
          top: dotTop - 4,
          width: dotWidth + 8,
          height: dotHeight + 8,
          borderRadius: 9999,
          borderWidth: 2,
          borderColor: 'rgba(255, 255, 255, 0.92)',
          opacity: glintOpacity,
          transform: [{ scale: glintScale }],
        }}
      />

      {/* Official 24K yellow-gold dot above 'i' */}
      <Animated.View
        style={{
          position: 'absolute',
          left: dotLeft,
          top: dotTop,
          width: dotWidth,
          height: dotHeight,
          opacity: dotOpacity,
          transform: [
            { translateX: dotTranslateX },
            { translateY: dotTranslateY },
            { scale: dotScale },
          ],
        }}
      >
        <Image
          source={mourningMode ? GLYPH_DOT_BW : GLYPH_DOT_GOLD}
          style={styles.fullImg}
          resizeMode="contain"
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: {
    position: 'relative',
    overflow: 'visible',
  },
  fullImg: {
    width: '100%',
    height: '100%',
  },
  mourningGlyphTint: {
    tintColor: '#111111',
  },
});
