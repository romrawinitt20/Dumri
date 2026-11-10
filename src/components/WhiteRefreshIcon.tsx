import React from 'react';
import { StyleProp, ViewStyle, ImageStyle } from 'react-native';
import { TabIcon } from './TabIcon';

export interface WhiteRefreshIconProps {
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle | ImageStyle>;
}

/**
 * WhiteRefreshIcon renders a pure white vector refresh icon (circular arrows)
 * ensuring consistent white styling across all header bars.
 */
export function WhiteRefreshIcon({
  size = 16,
  color = '#FFFFFF',
  style,
}: WhiteRefreshIconProps) {
  return <TabIcon name="refresh" size={size} color={color} style={style} />;
}

export default WhiteRefreshIcon;
