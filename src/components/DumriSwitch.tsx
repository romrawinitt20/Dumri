import React from 'react';
import { Switch, SwitchProps, StyleProp, ViewStyle } from 'react-native';

export interface DumriSwitchProps extends Omit<SwitchProps, 'trackColor' | 'thumbColor'> {
  value: boolean;
  onValueChange?: (val: boolean) => void;
  disabled?: boolean;
  activeColor?: string;
  inactiveColor?: string;
  inactiveThumbColor?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * DumriSwitch ensures single unified color on both track and thumb
 * across Web, iOS, and Android without default browser/teal color fallbacks.
 */
export function DumriSwitch({
  value,
  onValueChange,
  disabled = false,
  activeColor = '#FACC15',
  inactiveColor = '#27272A',
  inactiveThumbColor = '#71717A',
  style,
  ...rest
}: DumriSwitchProps) {
  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      trackColor={{ false: inactiveColor, true: activeColor }}
      thumbColor={value ? activeColor : inactiveThumbColor}
      {...({
        activeThumbColor: activeColor,
        activeTrackColor: activeColor,
      } as any)}
      style={style}
      {...rest}
    />
  );
}

export default DumriSwitch;
