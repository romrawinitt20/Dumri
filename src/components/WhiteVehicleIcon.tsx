import React from 'react';
import Svg, { Path, Circle } from 'react-native-svg';

export interface WhiteVehicleIconProps {
  type: 'motorcycle' | 'car';
  size?: number;
}

/**
 * Standard High-Contrast Bold White Vehicle Icons for Dumri Ride
 * Unified across Web, Android, and iOS via react-native-svg.
 */
export function WhiteVehicleIcon({ type, size = 26 }: WhiteVehicleIconProps) {
  if (type === 'motorcycle') {
    const w = size;
    const h = Math.round(size * 0.72);
    return (
      <Svg width={w} height={h} viewBox="0 0 28 20" fill="none">
        <Circle cx="6" cy="14" r="4.5" stroke="#FFFFFF" strokeWidth={2.6} fill="#18181B" />
        <Circle cx="6" cy="14" r="1.5" fill="#FFFFFF" />
        <Circle cx="22" cy="14" r="4.5" stroke="#FFFFFF" strokeWidth={2.6} fill="#18181B" />
        <Circle cx="22" cy="14" r="1.5" fill="#FFFFFF" />
        <Path
          d="M6 14L10.5 8H15.5L18.5 12.5H21"
          stroke="#FFFFFF"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M22 14L18.5 5H15.5"
          stroke="#FFFFFF"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M9 8C9 6.2 11 5.8 13.5 5.8H16"
          stroke="#FFFFFF"
          strokeWidth={2.6}
          strokeLinecap="round"
        />
      </Svg>
    );
  }

  const w = Math.round(size * 1.15);
  const h = Math.round(size * 0.72);
  return (
    <Svg width={w} height={h} viewBox="0 0 32 20" fill="none">
      <Path
        d="M3 13L5.5 6.5C6.2 5 7.8 4 9.5 4H22.5C24.2 4 25.8 5 26.5 6.5L29 13C30 13.5 30.5 14.5 30.5 15.5C30.5 16.5 29.8 17 29 17H27"
        stroke="#FFFFFF"
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx="8.5" cy="16" r="3" stroke="#FFFFFF" strokeWidth={2.6} fill="#18181B" />
      <Circle cx="8.5" cy="16" r="1" fill="#FFFFFF" />
      <Path d="M11.5 16H20.5" stroke="#FFFFFF" strokeWidth={2.6} strokeLinecap="round" />
      <Circle cx="23.5" cy="16" r="3" stroke="#FFFFFF" strokeWidth={2.6} fill="#18181B" />
      <Circle cx="23.5" cy="16" r="1" fill="#FFFFFF" />
      <Path d="M2 16H5.5" stroke="#FFFFFF" strokeWidth={2.6} strokeLinecap="round" />
      <Path d="M6.5 9.5H25.5" stroke="#FFFFFF" strokeWidth={2.2} strokeLinecap="round" />
      <Path d="M16 4.5V9.5" stroke="#FFFFFF" strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

export default WhiteVehicleIcon;
