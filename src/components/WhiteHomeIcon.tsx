import React from 'react';
import { StyleProp, ViewStyle, ImageStyle } from 'react-native';
import { TabIcon } from './TabIcon';

export interface WhiteHomeIconProps {
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle | ImageStyle>;
}

export function WhiteHomeIcon({ size = 18, color = '#FFFFFF', style }: WhiteHomeIconProps) {
  return <TabIcon name="home" size={size} color={color} style={style} />;
}

export default WhiteHomeIcon;
