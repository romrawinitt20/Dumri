import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { makeFontStyle } from '../theme/typography';

export type QuickToastTone = 'success' | 'info' | 'warning';

interface QuickToastPayload {
  id: number;
  message: string;
  tone: QuickToastTone;
  durationMs: number;
}

type ToastListener = (payload: QuickToastPayload) => void;

const listeners = new Set<ToastListener>();
let nextToastId = 1;

/**
 * Show a sleek non-blocking 2-second auto-dismiss toast banner near the top of the screen.
 * Replaces repetitive blocking "อัปเดตสำเร็จ / OK" popups while keeping taps unobstructed.
 */
export function showQuickToast(
  message: string,
  tone: QuickToastTone = 'success',
  durationMs: number = 2000
): void {
  const clean = String(message || '').trim();
  if (!clean) return;
  const payload: QuickToastPayload = {
    id: nextToastId++,
    message: clean,
    tone,
    durationMs: Math.max(900, Math.min(6000, Number(durationMs) || 2000)),
  };
  listeners.forEach((fn) => {
    try {
      fn(payload);
    } catch {}
  });
}

const TONE_THEME: Record<QuickToastTone, { bg: string; border: string; badge: string }> = {
  success: { bg: '#064E3B', border: '#10B981', badge: '✓' },
  info: { bg: '#0F172A', border: '#38BDF8', badge: 'ℹ' },
  warning: { bg: '#78350F', border: '#F59E0B', badge: '!' },
};

export function QuickToastHost() {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<QuickToastPayload | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-16)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onToast: ToastListener = (payload) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setToast(payload);
      opacity.stopAnimation();
      translateY.stopAnimation();
      opacity.setValue(0);
      translateY.setValue(-14);

      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();

      timerRef.current = setTimeout(() => {
        Animated.parallel([
          Animated.timing(opacity, {
            toValue: 0,
            duration: 220,
            useNativeDriver: true,
          }),
          Animated.timing(translateY, {
            toValue: -12,
            duration: 220,
            useNativeDriver: true,
          }),
        ]).start(({ finished }) => {
          if (finished) {
            setToast((curr) => (curr && curr.id === payload.id ? null : curr));
          }
        });
      }, payload.durationMs);
    };

    listeners.add(onToast);
    return () => {
      listeners.delete(onToast);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [opacity, translateY]);

  if (!toast) return null;

  const palette = TONE_THEME[toast.tone] || TONE_THEME.success;

  return (
    <View
      pointerEvents="none"
      style={[styles.overlay, { top: Math.max(14, insets.top + 12) }]}
    >
      <Animated.View
        style={[
          styles.pill,
          {
            backgroundColor: palette.bg,
            borderColor: palette.border,
            opacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <View style={[styles.badgeCircle, { backgroundColor: palette.border }]}>
          <Text style={styles.badgeText}>{palette.badge}</Text>
        </View>
        <Text style={styles.message} numberOfLines={2}>
          {toast.message}
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 9999,
    elevation: 20,
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: 420,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1.2,
    gap: 9,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 12,
    elevation: 10,
  },
  badgeCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  message: {
    color: '#FFFFFF',
    fontSize: 13.5,
    flexShrink: 1,
    ...makeFontStyle('700'),
  },
});
