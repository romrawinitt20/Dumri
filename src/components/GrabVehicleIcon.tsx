import React from 'react';
import { View, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import Svg, { Path, Circle, Ellipse, Rect, Line } from 'react-native-svg';

export interface GrabVehicleIconProps {
  type: 'bike' | 'car' | 'sports_car';
  size?: number;
  width?: number;
  height?: number;
  color?: string;
  accentColor?: string;
  badgeBg?: string;
  borderColor?: string;
  selected?: boolean;
  noBorder?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Standardized Cross-Platform Vehicle Icons (Web + Android + iOS via react-native-svg)
 */
export function GrabVehicleIcon({
  type,
  size = 48,
  width,
  height,
  color = '#FFFFFF',
  accentColor = '#00B14F',
  badgeBg,
  borderColor,
  selected = false,
  noBorder = false,
  style,
}: GrabVehicleIconProps) {
  const isCar = type === 'car' || type === 'sports_car';
  const boxWidth = width || size;
  const boxHeight = height || size;

  const resolvedBg = badgeBg || (selected ? '#242008' : '#18181B');
  const resolvedBorder = borderColor || (selected ? '#FACC15' : noBorder ? 'transparent' : '#27272A');

  return (
    <View
      style={[
        styles.blockWrapper,
        {
          width: boxWidth,
          height: boxHeight,
          backgroundColor: resolvedBg,
          borderColor: resolvedBorder,
        },
        selected && styles.blockSelected,
        style,
      ]}
    >
      {isCar ? (
        <Svg
          width={Math.round(boxWidth * 0.84)}
          height={Math.round(boxHeight * 0.52)}
          viewBox="0 0 100 50"
          fill="none"
        >
          <Ellipse cx="50" cy="44" rx="44" ry="3.5" fill="#000000" fillOpacity={0.65} />
          <Path d="M15 39C15 33.5 19.5 29 25 29C30.5 29 35 33.5 35 39H15Z" fill="#090D16" />
          <Path d="M67 39C67 33.5 71.5 29 77 29C82.5 29 87 33.5 87 39H67Z" fill="#090D16" />
          <Path
            d="M4 31C4 29.5 5 28.5 7 28L15 25.5L25 14C27.5 11 31.5 9.5 36.5 9.5H57C61 9.5 65.5 11.5 68 14.5L78.5 24.5L89 27C93.5 28 96 30 96 33V36.5C96 38 95 39 93.5 39H86.5C86 34 82 30 77 30C72 30 68 34 67.5 39H34.5C34 34 30 30 25 30C20 30 16 34 15.5 39H7C5 39 4 38 4 36.5V31Z"
            fill={color}
          />
          <Path
            d="M4 36.5C4 38 5 39 7 39H15.5C16 34.5 19.8 31 25 31C30.2 31 34 34.5 34.5 39H67.5C68 34.5 71.8 31 77 31C82.2 31 86 34.5 86.5 39H93.5C95 39 96 38 96 36.5V37.5C96 38.5 95 39.5 93.5 39.5H86.5C86 35 82 31.5 77 31.5C72 31.5 68 35 67.5 39.5H34.5C34 35 30 31.5 25 31.5C20 31.5 16 35 15.5 39.5H7C5 39.5 4 38.5 4 37.5V36.5Z"
            fill="#334155"
          />
          <Path d="M26.5 15.5L18.5 24.5H50V11H36.5C32.5 11 29 12.5 26.5 15.5Z" fill="#0F172A" />
          <Path d="M52 11V24.5H75.5L66.5 15C64.5 12.5 60.5 11 57 11H52Z" fill="#0F172A" />
          <Rect x="50" y="11" width="2" height="13.5" fill="#1E293B" />
          <Rect x="36" y="11" width="1.5" height="13.5" fill="#1E293B" />
          <Path d="M28 14.5L34 23" stroke="#64748B" strokeWidth={1.2} strokeLinecap="round" strokeOpacity={0.6} />
          <Path d="M56 13.5L64 23" stroke="#64748B" strokeWidth={1.2} strokeLinecap="round" strokeOpacity={0.6} />
          <Path d="M50 23.5H47C46 23.5 45.5 22.8 46 22L47.5 20.5H50V23.5Z" fill="#E2E8F0" />
          <Rect x="47" y="23" width="3" height="1" fill="#0F172A" />
          <Path d="M16 26.5H82" stroke="#CBD5E1" strokeWidth={0.8} strokeLinecap="round" />
          <Rect x="38" y="27" width="5" height="1.2" rx="0.6" fill="#94A3B8" />
          <Rect x="56" y="27" width="5" height="1.2" rx="0.6" fill="#94A3B8" />
          <Path d="M89 27L95.5 29.5V32L88 29.5L89 27Z" fill="#38BDF8" />
          <Path d="M91 28.5L95.5 29.8" stroke="#FFFFFF" strokeWidth={1} strokeLinecap="round" />
          <Path d="M4.5 29.5L10 27.5V30L4.5 32V29.5Z" fill="#EF4444" />
          <Circle cx="5" cy="30.5" r="1" fill="#FCA5A5" />
          <Circle cx="25" cy="39" r="8" fill="#0F172A" />
          <Circle cx="25" cy="39" r="6" stroke="#94A3B8" strokeWidth={1.6} fill="#1E293B" />
          <Circle cx="25" cy="39" r="2.5" fill="#E2E8F0" />
          <Circle cx="25" cy="39" r="1.2" fill="#0F172A" />
          <Line x1="25" y1="33" x2="25" y2="45" stroke="#CBD5E1" strokeWidth={1.2} />
          <Line x1="19" y1="39" x2="31" y2="39" stroke="#CBD5E1" strokeWidth={1.2} />
          <Circle cx="77" cy="39" r="8" fill="#0F172A" />
          <Circle cx="77" cy="39" r="6" stroke="#94A3B8" strokeWidth={1.6} fill="#1E293B" />
          <Circle cx="77" cy="39" r="2.5" fill="#E2E8F0" />
          <Circle cx="77" cy="39" r="1.2" fill="#0F172A" />
          <Line x1="77" y1="33" x2="77" y2="45" stroke="#CBD5E1" strokeWidth={1.2} />
          <Line x1="71" y1="39" x2="83" y2="39" stroke="#CBD5E1" strokeWidth={1.2} />
        </Svg>
      ) : (
        <Svg
          width={Math.round(boxWidth * 0.84)}
          height={Math.round(boxHeight * 0.54)}
          viewBox="0 0 100 54"
          fill="none"
        >
          <Ellipse cx="50" cy="48" rx="42" ry="3" fill="#000000" fillOpacity={0.65} />
          <Circle cx="20" cy="40" r="10" fill="#0F172A" />
          <Circle cx="20" cy="40" r="7.2" stroke="#64748B" strokeWidth={1.8} fill="#1E293B" />
          <Circle cx="20" cy="40" r="3.2" fill="#94A3B8" />
          <Circle cx="20" cy="40" r="1.5" fill="#0F172A" />
          <Path d="M16 41L36 34C37 33.6 38 34.2 38 35.2V37C38 37.8 37.2 38.5 36.5 38.8L18 45H16V41Z" fill="#334155" />
          <Path d="M22 38L35 34.5" stroke="#94A3B8" strokeWidth={1.2} strokeLinecap="round" />
          <Circle cx="80" cy="40" r="10" fill="#0F172A" />
          <Circle cx="80" cy="40" r="7.2" stroke="#64748B" strokeWidth={1.8} fill="#1E293B" />
          <Circle cx="80" cy="40" r="3.2" fill="#94A3B8" />
          <Circle cx="80" cy="40" r="1.5" fill="#0F172A" />
          <Path d="M80 40L71 22" stroke="#94A3B8" strokeWidth={2.6} strokeLinecap="round" />
          <Path d="M78 40L70 23" stroke="#CBD5E1" strokeWidth={1.2} strokeLinecap="round" />
          <Path d="M70 33C70 28 75 25 81 26L87 31C83 29 74 30 70 33Z" fill={color} />
          <Path
            d="M20 32C20 28 24 24 28 23L45 22L57 26L65 31L68 37H52L46 32H35L28 35L20 32Z"
            fill={color}
          />
          <Path d="M35 36H56L59 39H32L35 36Z" fill="#1E293B" />
          <Path d="M46 32H64L66 35H48L46 32Z" fill="#0F172A" />
          <Path
            d="M26 23C27 20 33 19 40 19.5L56 22C57.5 22.5 57 25 54 25.5L38 25L27 24.5C26 24.5 25.5 23.8 26 23Z"
            fill="#0F172A"
          />
          <Path d="M38 21.5L39 24.5" stroke="#475569" strokeWidth={0.8} />
          <Path d="M64 26L72 15L78 19L84 27L82 31L73 28L64 26Z" fill={color} />
          <Path d="M68 15L74 7L77 12L72 17L68 15Z" fill="#0F172A" />
          <Path d="M70 14L74 8" stroke="#64748B" strokeWidth={1} strokeLinecap="round" strokeOpacity={0.6} />
          <Path d="M66 16H70L68 18H64L66 16Z" fill="#334155" />
          <Path d="M67 15L64 9H61L63 11L65 15" stroke="#94A3B8" strokeWidth={1.2} strokeLinecap="round" fill="none" />
          <Path d="M80 25L84 27L82 29L78 28L80 25Z" fill="#38BDF8" />
          <Path d="M81 26.5L83.5 27.5" stroke="#FFFFFF" strokeWidth={0.8} strokeLinecap="round" />
          <Path d="M19 26L25 23V25L21 28L19 26Z" fill="#EF4444" />
          <Path d="M20 23L27 20H30L26 22H21L20 23Z" fill="#64748B" />
          <Path d="M38 27L48 27" stroke={accentColor} strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  blockWrapper: {
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  blockSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#242008',
  },
});
