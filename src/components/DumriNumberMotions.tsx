import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Path, Polygon } from 'react-native-svg';
import { makeFontStyle } from '../theme/typography';

// ---------------------------------------------------------------------------
// 1A (#26 Badge + #09 Pop): Swinging Bell + Spring-Pop Unread Badge
// ---------------------------------------------------------------------------
export interface AnimatedBellBadgeProps {
  count: number;
  size?: number;
  bellColor?: string;
  badgeBg?: string;
  badgeTextColor?: string;
  bellFill?: string;
}

export function AnimatedBellBadge({
  count,
  size = 22,
  bellColor = '#0F172A',
  badgeBg = '#DC2626',
  badgeTextColor = '#FFFFFF',
  bellFill = '#FEF9C3',
}: AnimatedBellBadgeProps) {
  const safeCount = Math.max(0, Math.floor(Number(count) || 0));
  const prevCountRef = useRef(safeCount);
  const swingAnim = useRef(new Animated.Value(0)).current;
  const popAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = safeCount;
    if (safeCount > 0 && safeCount > prev) {
      swingAnim.setValue(0);
      popAnim.setValue(0.55);
      Animated.parallel([
        Animated.sequence([
          Animated.timing(swingAnim, { toValue: -1, duration: 85, useNativeDriver: true }),
          Animated.timing(swingAnim, { toValue: 1, duration: 110, useNativeDriver: true }),
          Animated.timing(swingAnim, { toValue: -0.55, duration: 95, useNativeDriver: true }),
          Animated.timing(swingAnim, { toValue: 0.35, duration: 85, useNativeDriver: true }),
          Animated.timing(swingAnim, { toValue: 0, duration: 80, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.spring(popAnim, {
            toValue: 1.25,
            speed: 28,
            bounciness: 14,
            useNativeDriver: true,
          }),
          Animated.spring(popAnim, {
            toValue: 1,
            speed: 24,
            bounciness: 8,
            useNativeDriver: true,
          }),
        ]),
      ]).start();
    }
  }, [safeCount, swingAnim, popAnim]);

  const rotate = swingAnim.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-16deg', '16deg'],
  });

  const displayLabel = safeCount > 99 ? '99+' : String(safeCount);

  return (
    <View style={styles.bellWrap}>
      <Animated.View style={{ transform: [{ rotate }] }}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"
            fill={safeCount > 0 ? bellFill : 'none'}
            stroke={bellColor}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M13.73 21a2 2 0 0 1-3.46 0"
            stroke={bellColor}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>

      {safeCount > 0 && (
        <Animated.View
          style={[
            styles.bellBadgePill,
            { backgroundColor: badgeBg, transform: [{ scale: popAnim }] },
          ]}
        >
          <Text style={[styles.bellBadgeText, { color: badgeTextColor }]}>
            {displayLabel}
          </Text>
        </Animated.View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 2A (#14 Countdown + #16 Ring): Circular SLA Countdown Ring (Food & Laundry)
// ---------------------------------------------------------------------------
export interface CountdownRingBadgeProps {
  remainingSec: number;
  totalSec: number;
  formattedClock: string;
  state?: 'waiting' | 'normal' | 'warning' | 'overdue';
  size?: number;
  subLabel?: string;
  strokeWidth?: number;
}

export function CountdownRingBadge({
  remainingSec,
  totalSec,
  formattedClock,
  state,
  size = 44,
  subLabel,
  strokeWidth = 4.5,
}: CountdownRingBadgeProps) {
  const safeSize = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : 44;
  const safeStroke = Number.isFinite(Number(strokeWidth)) && Number(strokeWidth) > 0 ? Number(strokeWidth) : 4.5;
  const safeRem = Number.isFinite(Number(remainingSec)) ? Number(remainingSec) : 0;
  const safeTotal = Number.isFinite(Number(totalSec)) && Number(totalSec) > 0 ? Number(totalSec) : 1;
  const resolvedState: 'waiting' | 'normal' | 'warning' | 'overdue' =
    state ??
    (safeRem <= 0
      ? 'overdue'
      : safeRem <= 120
      ? 'warning'
      : 'normal');

  const rawRatio = safeRem / safeTotal;
  const ratio =
    resolvedState === 'overdue'
      ? 1
      : Number.isFinite(rawRatio)
      ? Math.max(0, Math.min(1, rawRatio))
      : 0;

  const radius = Math.max(2, (safeSize - safeStroke) / 2);
  const circumference = 2 * Math.PI * radius;
  const rawDashOffset = circumference * (1 - ratio);
  const dashOffset = Number.isFinite(rawDashOffset) ? rawDashOffset : 0;

  const ringColor =
    resolvedState === 'overdue'
      ? '#DC2626'
      : resolvedState === 'warning'
      ? '#F59E0B'
      : '#10B981';

  const trackColor =
    resolvedState === 'overdue'
      ? '#FEE2E2'
      : resolvedState === 'warning'
      ? '#FEF3C7'
      : '#DCFCE7';

  const textColor =
    resolvedState === 'overdue'
      ? '#B91C1C'
      : resolvedState === 'warning'
      ? '#92400E'
      : '#065F46';

  const fontSize = Math.max(9.5, Math.min(12.5, safeSize * 0.24));

  return (
    <View style={[styles.ringContainer, { width: safeSize, height: safeSize }]}>
      <Svg width={safeSize} height={safeSize} viewBox={`0 0 ${safeSize} ${safeSize}`}>
        <Circle
          cx={safeSize / 2}
          cy={safeSize / 2}
          r={radius}
          fill="#FFFFFF"
          stroke={trackColor}
          strokeWidth={safeStroke}
        />
        <Circle
          cx={safeSize / 2}
          cy={safeSize / 2}
          r={radius}
          fill="none"
          stroke={ringColor}
          strokeWidth={safeStroke}
          strokeLinecap="round"
          strokeDasharray={`${circumference.toFixed(1)} ${circumference.toFixed(1)}`}
          strokeDashoffset={dashOffset.toFixed(1)}
          rotation={-90}
          origin={`${safeSize / 2}, ${safeSize / 2}`}
        />
      </Svg>
      <View style={styles.ringCenter}>
        <Text
          style={[
            styles.ringClockText,
            { color: textColor, fontSize },
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {formattedClock}
        </Text>
        {subLabel ? (
          <Text style={[styles.ringSubText, { color: textColor }]} numberOfLines={1}>
            {subLabel}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 3A (#14 Countdown): DUMRI Yellow-Gold Rider Urgent Wave-1 Ring (20s / 10m)
// ---------------------------------------------------------------------------
export interface RiderUrgentCountdownRingProps {
  remainingSec: number;
  totalSec?: number;
  size?: number;
  unitLabel?: string;
  centerText?: string;
  activeColor?: string;
  trackColor?: string;
}

export function RiderUrgentCountdownRing({
  remainingSec,
  totalSec = 20,
  size = 38,
  unitLabel = 'วิ',
  centerText,
  activeColor = '#EAB308',
  trackColor = '#FEF9C3',
}: RiderUrgentCountdownRingProps) {
  const safeSize = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : 38;
  const safeTotal = Number.isFinite(Number(totalSec)) && Number(totalSec) > 0 ? Number(totalSec) : 1;
  const safeRem = Number.isFinite(Number(remainingSec)) ? Math.max(0, Math.floor(Number(remainingSec))) : 0;
  const rawRatio = safeRem / safeTotal;
  const ratio = Number.isFinite(rawRatio) ? Math.max(0, Math.min(1, rawRatio)) : 0;
  const strokeWidth = Math.max(3.5, safeSize * 0.11);
  const radius = Math.max(2, (safeSize - strokeWidth) / 2);
  const circumference = 2 * Math.PI * radius;
  const rawDashOffset = circumference * (1 - ratio);
  const dashOffset = Number.isFinite(rawDashOffset) ? rawDashOffset : 0;
  const label = centerText ?? `${safeRem}${unitLabel}`;
  const fontSize = Math.max(9, Math.min(12.5, label.length > 4 ? safeSize * 0.21 : safeSize * 0.27));

  return (
    <View style={[styles.ringContainer, { width: safeSize, height: safeSize }]}>
      <Svg width={safeSize} height={safeSize} viewBox={`0 0 ${safeSize} ${safeSize}`}>
        <Circle
          cx={safeSize / 2}
          cy={safeSize / 2}
          r={radius}
          fill="#FFFFFF"
          stroke={trackColor}
          strokeWidth={strokeWidth}
        />
        <Circle
          cx={safeSize / 2}
          cy={safeSize / 2}
          r={radius}
          fill="none"
          stroke={activeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${circumference.toFixed(1)} ${circumference.toFixed(1)}`}
          strokeDashoffset={dashOffset.toFixed(1)}
          rotation={-90}
          origin={`${safeSize / 2}, ${safeSize / 2}`}
        />
      </Svg>
      <View style={styles.ringCenter}>
        <Text
          style={[styles.ringClockText, { color: '#0F172A', fontSize }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {label}
        </Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 4A (#24 Stepper): Vertical Slide-Up / Slide-Down Quantity Number
// ---------------------------------------------------------------------------
export interface AnimatedSlideNumberProps {
  value: number;
  textStyle?: StyleProp<TextStyle>;
  prefix?: string;
  suffix?: string;
}

export function AnimatedSlideNumber({
  value,
  textStyle,
  prefix = '',
  suffix = '',
}: AnimatedSlideNumberProps) {
  const prevRef = useRef(value);
  const slideY = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = value;
    if (prev !== value) {
      const increasing = value > prev;
      slideY.setValue(increasing ? 10 : -10);
      opacity.setValue(0.25);
      Animated.parallel([
        Animated.timing(slideY, {
          toValue: 0,
          duration: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 190,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [value, slideY, opacity]);

  return (
    <View style={styles.slideClip}>
      <Animated.Text
        style={[
          textStyle,
          styles.tabularText,
          { opacity, transform: [{ translateY: slideY }] },
        ]}
      >
        {prefix}
        {value}
        {suffix}
      </Animated.Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 5A (#05 Digit Roll + #19 Price Drop): Per-Digit Rolling Currency & Price Drop
// ---------------------------------------------------------------------------
function AnimatedSlideDigit({
  char,
  direction,
  textStyle,
}: {
  char: string;
  direction: 1 | -1;
  textStyle?: StyleProp<TextStyle>;
}) {
  const prevRef = useRef(char);
  const slideY = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (prevRef.current !== char) {
      prevRef.current = char;
      if (/\d/.test(char)) {
        slideY.setValue(direction > 0 ? 11 : -11);
        opacity.setValue(0.2);
        Animated.parallel([
          Animated.timing(slideY, {
            toValue: 0,
            duration: 230,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(opacity, {
            toValue: 1,
            duration: 200,
            useNativeDriver: true,
          }),
        ]).start();
      }
    }
  }, [char, direction, slideY, opacity]);

  return (
    <Animated.Text
      style={[
        textStyle,
        styles.tabularText,
        { opacity, transform: [{ translateY: slideY }] },
      ]}
    >
      {char}
    </Animated.Text>
  );
}

export interface RollingCurrencyTextProps {
  amount: number | string;
  prefix?: string;
  suffix?: string;
  textStyle?: StyleProp<TextStyle>;
  decimals?: number;
}

export function RollingCurrencyText({
  amount,
  prefix = '฿',
  suffix = '',
  textStyle,
  decimals,
}: RollingCurrencyTextProps) {
  const numericVal = typeof amount === 'number' ? amount : Number(String(amount).replace(/,/g, ''));
  const safeVal = Number.isFinite(numericVal) ? numericVal : 0;
  const isNegative = safeVal < 0;
  const absVal = Math.abs(safeVal);
  const prevNumericRef = useRef(safeVal);
  const direction: 1 | -1 = safeVal < prevNumericRef.current ? -1 : 1;

  useEffect(() => {
    if (Number.isFinite(numericVal)) {
      prevNumericRef.current = numericVal;
    }
  }, [numericVal]);

  const absFormatted = useMemo(() => {
    if (typeof decimals === 'number' && Number.isFinite(numericVal)) {
      return absVal.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
    }
    if (typeof amount === 'number' && Number.isFinite(amount)) {
      return Number.isInteger(absVal)
        ? absVal.toLocaleString('en-US')
        : Number(absVal.toFixed(2)).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          });
    }
    return String(amount ?? '0').replace(/^-/, '');
  }, [amount, decimals, numericVal, absVal]);

  const { outerMargins, innerTextStyle } = useMemo(() => {
    const flat = (StyleSheet.flatten(textStyle) || {}) as Record<string, any>;
    const marginKeys = new Set([
      'margin',
      'marginTop',
      'marginBottom',
      'marginVertical',
      'marginHorizontal',
      'marginLeft',
      'marginRight',
    ]);
    const margins: Record<string, any> = {};
    const rest: Record<string, any> = {};
    for (const [k, v] of Object.entries(flat)) {
      if (marginKeys.has(k)) {
        margins[k] = v;
      } else {
        rest[k] = v;
      }
    }
    rest.includeFontPadding = false;
    return { outerMargins: margins as ViewStyle, innerTextStyle: rest as TextStyle };
  }, [textStyle]);

  const chars = absFormatted.split('');
  const totalLen = chars.length;
  const displayPrefix = `${isNegative ? '-' : ''}${prefix}`;

  return (
    <View
      style={[styles.rollingRow, outerMargins]}
      accessibilityLabel={`${displayPrefix}${absFormatted}${suffix}`}
    >
      {displayPrefix ? <Text style={[innerTextStyle, styles.tabularText]}>{displayPrefix}</Text> : null}
      {chars.map((ch, idx) => (
        <AnimatedSlideDigit
          key={`d-${totalLen - idx}`}
          char={ch}
          direction={direction}
          textStyle={innerTextStyle}
        />
      ))}
      {suffix ? <Text style={[innerTextStyle, styles.tabularText]}>{suffix}</Text> : null}
    </View>
  );
}

export interface PriceDropTagProps {
  originalPrice: number | string;
  discountedPrice: number | string;
  prefix?: string;
  oldStyle?: StyleProp<TextStyle>;
  newStyle?: StyleProp<TextStyle>;
}

export function PriceDropTag({
  originalPrice,
  discountedPrice,
  prefix = '฿',
  oldStyle,
  newStyle,
}: PriceDropTagProps) {
  const popScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    popScale.setValue(0.86);
    Animated.spring(popScale, {
      toValue: 1,
      speed: 24,
      bounciness: 12,
      useNativeDriver: true,
    }).start();
  }, [discountedPrice, popScale]);

  return (
    <View style={styles.priceDropRow}>
      <Animated.Text
        style={[
          styles.priceDropNew,
          newStyle,
          styles.tabularText,
          { transform: [{ scale: popScale }] },
        ]}
      >
        {prefix}
        {discountedPrice}
      </Animated.Text>
      <Text style={[styles.priceDropOld, oldStyle, styles.tabularText]}>
        {prefix}
        {originalPrice}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 5B (#02 Odometer): Mechanical 24K Gold Drum Counter (DUMRI Coin Exclusive)
// ---------------------------------------------------------------------------
const ODO_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function OdometerDrum({
  digit,
  isGold,
  cellHeight,
  width,
  fontSize,
}: {
  digit: number;
  isGold: boolean;
  cellHeight: number;
  width: number;
  fontSize: number;
}) {
  const safeDigit = Math.max(0, Math.min(9, Math.floor(Number(digit) || 0)));
  const translateY = useRef(new Animated.Value(-safeDigit * cellHeight)).current;

  useEffect(() => {
    Animated.timing(translateY, {
      toValue: -safeDigit * cellHeight,
      duration: 380,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [safeDigit, cellHeight, translateY]);

  return (
    <View
      style={[
        styles.odoDrum,
        isGold && styles.odoDrumGold,
        { width, height: cellHeight },
      ]}
    >
      <Animated.View style={{ transform: [{ translateY }] }}>
        {ODO_DIGITS.map((d) => (
          <View
            key={d}
            style={{ height: cellHeight, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text
              style={[
                styles.odoText,
                isGold && styles.odoTextGold,
                { fontSize, lineHeight: Math.round(fontSize * 1.25), includeFontPadding: false },
              ]}
            >
              {d}
            </Text>
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

export interface GoldOdometerCounterProps {
  value: number;
  minDigits?: number;
  size?: 'sm' | 'md';
}

export function GoldOdometerCounter({
  value,
  minDigits = 3,
  size = 'sm',
}: GoldOdometerCounterProps) {
  const safeVal = Math.max(0, Math.floor(Number(value) || 0));
  const str = String(safeVal).padStart(minDigits, '0');
  const dims =
    size === 'md'
      ? { width: 26, cellHeight: 36, fontSize: 19, gap: 4 }
      : { width: 20, cellHeight: 28, fontSize: 14.5, gap: 3 };

  return (
    <View
      style={[styles.odoRow, { gap: dims.gap }]}
      accessibilityLabel={String(safeVal)}
    >
      {str.split('').map((ch, idx) => (
        <OdometerDrum
          key={`odo-${str.length - idx}`}
          digit={Number(ch)}
          isGold={idx === str.length - 1}
          width={dims.width}
          cellHeight={dims.cellHeight}
          fontSize={dims.fontSize}
        />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 6B (#23 Big Count + #21 Bar Labels): Admin Morning KPI + Real 5-Day Mini Bars
// ---------------------------------------------------------------------------
export interface MiniBarPoint {
  label: string;
  value: number;
  display?: string;
}

export interface AdminBigCountWithBarsProps {
  valueText: string;
  unitText?: string;
  valueStyle?: StyleProp<TextStyle>;
  unitStyle?: StyleProp<TextStyle>;
  bars: MiniBarPoint[];
  accentColor?: string;
  barBaseColor?: string;
  alignEnd?: boolean;
}

export function AdminBigCountWithBars({
  valueText,
  unitText,
  valueStyle,
  unitStyle,
  bars,
  accentColor = '#FACC15',
  barBaseColor = 'rgba(255,255,255,0.28)',
  alignEnd = false,
}: AdminBigCountWithBarsProps) {
  const entranceAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    entranceAnim.setValue(0);
    Animated.timing(entranceAnim, {
      toValue: 1,
      duration: 380,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [valueText, entranceAnim]);

  const maxBarVal = Math.max(
    1,
    ...bars.map((b) => (Number.isFinite(b.value) && b.value > 0 ? b.value : 0))
  );

  const translateY = entranceAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [6, 0],
  });

  return (
    <View style={[styles.kpiWrap, alignEnd && { alignItems: 'flex-end' }]}>
      <Animated.Text
        style={[
          valueStyle,
          styles.tabularText,
          { opacity: entranceAnim, transform: [{ translateY }] },
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {valueText}
        {unitText ? <Text style={unitStyle}> {unitText}</Text> : null}
      </Animated.Text>

      <View style={[styles.miniBarsRow, alignEnd && { alignSelf: 'flex-end' }]}>
        {bars.map((bar, idx) => {
          const isToday = idx === bars.length - 1;
          const safeV = Number.isFinite(bar.value) && bar.value > 0 ? bar.value : 0;
          const barH = safeV > 0 ? Math.max(5, Math.round((safeV / maxBarVal) * 24)) : 3;
          const topLabel = bar.display ?? (safeV >= 1000 ? `${(safeV / 1000).toFixed(1)}k` : String(safeV));
          return (
            <View key={`mb-${idx}-${bar.label}`} style={styles.miniBarCol}>
              <Text
                style={[
                  styles.miniBarValText,
                  isToday && { color: accentColor },
                ]}
                numberOfLines={1}
              >
                {topLabel}
              </Text>
              <View
                style={[
                  styles.miniBarFill,
                  {
                    height: barH,
                    backgroundColor: isToday ? accentColor : barBaseColor,
                  },
                ]}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 7A (#25 Like +1 + #27 Rating): Popping Heart with +1 Float & Sequential Stars
// ---------------------------------------------------------------------------
export interface AnimatedHeartLikeButtonProps {
  active: boolean;
  onPress: () => void;
  size?: number;
  containerStyle?: StyleProp<ViewStyle>;
  inactiveColor?: string;
  activeColor?: string;
  accessibilityLabel?: string;
  showPlusOne?: boolean;
}

export function AnimatedHeartLikeButton({
  active,
  onPress,
  size = 20,
  containerStyle,
  inactiveColor = '#111827',
  activeColor = '#DC2626',
  accessibilityLabel,
  showPlusOne = true,
}: AnimatedHeartLikeButtonProps) {
  const prevRef = useRef(active);
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const plusY = useRef(new Animated.Value(0)).current;
  const plusOpacity = useRef(new Animated.Value(0)).current;
  const [showFloat, setShowFloat] = useState(false);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = active;
    if (prev !== active) {
      scaleAnim.setValue(0.7);
      Animated.sequence([
        Animated.spring(scaleAnim, {
          toValue: 1.24,
          speed: 30,
          bounciness: 14,
          useNativeDriver: true,
        }),
        Animated.spring(scaleAnim, {
          toValue: 1,
          speed: 24,
          bounciness: 8,
          useNativeDriver: true,
        }),
      ]).start();

      if (active && showPlusOne) {
        setShowFloat(true);
        plusY.setValue(0);
        plusOpacity.setValue(1);
        Animated.parallel([
          Animated.timing(plusY, {
            toValue: -20,
            duration: 600,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(plusOpacity, {
            toValue: 0,
            duration: 600,
            useNativeDriver: true,
          }),
        ]).start(() => setShowFloat(false));
      }
    }
  }, [active, showPlusOne, scaleAnim, plusY, plusOpacity]);

  return (
    <TouchableOpacity
      style={[styles.heartBtnWrap, containerStyle]}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityLabel={accessibilityLabel}
    >
      {showFloat && (
        <Animated.Text
          pointerEvents="none"
          style={[
            styles.plusOneFloat,
            { color: activeColor, opacity: plusOpacity, transform: [{ translateY: plusY }] },
          ]}
        >
          +1
        </Animated.Text>
      )}
      <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
            fill={active ? activeColor : 'none'}
            stroke={active ? activeColor : inactiveColor}
            strokeWidth={2}
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>
    </TouchableOpacity>
  );
}

export interface AnimatedStarRatingRowProps {
  rating: number | string;
  size?: number;
  interactive?: boolean;
  onSelectRating?: (r: number) => void;
  gap?: number;
}

export function AnimatedStarRatingRow({
  rating,
  size = 15,
  interactive = false,
  onSelectRating,
  gap = 2,
}: AnimatedStarRatingRowProps) {
  const numericRating = Number(rating);
  const filledCount = Number.isFinite(numericRating) && numericRating > 0
    ? Math.max(0, Math.min(5, Math.round(numericRating)))
    : 0;
  const starAnims = useRef([0, 1, 2, 3, 4].map(() => new Animated.Value(1))).current;

  useEffect(() => {
    const seq = starAnims.map((anim, idx) => {
      if (idx >= filledCount) {
        anim.setValue(1);
        return Animated.delay(0);
      }
      anim.setValue(0.6);
      return Animated.sequence([
        Animated.delay(idx * 45),
        Animated.spring(anim, {
          toValue: 1,
          speed: 26,
          bounciness: 12,
          useNativeDriver: true,
        }),
      ]);
    });
    Animated.parallel(seq).start();
  }, [filledCount, starAnims]);

  return (
    <View style={[styles.starsRow, { gap }]}>
      {[1, 2, 3, 4, 5].map((starNum, idx) => {
        const isFilled = starNum <= filledCount;
        const starSvg = (
          <Animated.View style={{ transform: [{ scale: starAnims[idx] }] }}>
            <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
              <Polygon
                points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"
                fill={isFilled ? '#FACC15' : '#E2E8F0'}
                stroke={isFilled ? '#CA8A04' : '#CBD5E1'}
                strokeWidth={1.4}
                strokeLinejoin="round"
              />
            </Svg>
          </Animated.View>
        );

        if (interactive && onSelectRating) {
          return (
            <TouchableOpacity
              key={`st-${starNum}`}
              onPress={() => onSelectRating(starNum)}
              activeOpacity={0.75}
              hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
            >
              {starSvg}
            </TouchableOpacity>
          );
        }
        return <View key={`st-${starNum}`}>{starSvg}</View>;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bellWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBadgePill: {
    position: 'absolute',
    top: -6,
    right: -8,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  bellBadgeText: {
    fontSize: 10,
    lineHeight: 12,
    fontVariant: ['tabular-nums'],
    ...makeFontStyle('800'),
  },
  ringContainer: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCenter: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  ringClockText: {
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    ...makeFontStyle('900'),
  },
  ringSubText: {
    fontSize: 8.5,
    lineHeight: 10,
    ...makeFontStyle('700'),
  },
  slideClip: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  rollingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  priceDropRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  priceDropNew: {
    fontSize: 15,
    color: '#15803D',
    ...makeFontStyle('800'),
  },
  priceDropOld: {
    fontSize: 12,
    color: '#9CA3AF',
    textDecorationLine: 'line-through',
    ...makeFontStyle('500'),
  },
  odoRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  odoDrum: {
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
  },
  odoDrumGold: {
    backgroundColor: '#D4AF37',
    borderColor: '#FEF08A',
  },
  odoText: {
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    lineHeight: 22,
    ...makeFontStyle('900'),
  },
  odoTextGold: {
    color: '#0F172A',
  },
  kpiWrap: {
    width: '100%',
    gap: 5,
  },
  miniBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    paddingTop: 4,
    minHeight: 40,
  },
  miniBarCol: {
    alignItems: 'center',
    justifyContent: 'flex-end',
    minWidth: 16,
    gap: 2,
  },
  miniBarValText: {
    fontSize: 8.5,
    lineHeight: 10,
    color: 'rgba(255,255,255,0.72)',
    fontVariant: ['tabular-nums'],
    ...makeFontStyle('700'),
  },
  miniBarFill: {
    width: 10,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  heartBtnWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusOneFloat: {
    position: 'absolute',
    top: -12,
    fontSize: 12,
    zIndex: 20,
    ...makeFontStyle('900'),
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
