import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';
import { useLanguage } from '../context/LanguageContext';
import { makeFontStyle } from '../theme/typography';

interface Props {
  compact?: boolean;
  variant?: 'light' | 'dark';
  style?: StyleProp<ViewStyle>;
}

export const LanguageTogglePill: React.FC<Props> = ({
  compact = false,
  variant = 'light',
  style,
}) => {
  const { language, setLanguage } = useLanguage();
  const isDarkSurface = variant === 'dark';

  return (
    <View
      style={[
        styles.wrap,
        compact && styles.wrapCompact,
        isDarkSurface && styles.wrapDark,
        style,
      ]}
      accessibilityRole="radiogroup"
      accessibilityLabel="Language switcher TH EN"
    >
      {(['th', 'en'] as const).map((code) => {
        const active = language === code;
        return (
          <TouchableOpacity
            key={code}
            style={[
              styles.btn,
              compact && styles.btnCompact,
              active && (isDarkSurface ? styles.btnActiveDark : styles.btnActive),
            ]}
            onPress={() => {
              void setLanguage(code);
            }}
            activeOpacity={0.82}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
          >
            <Text
              style={[
                styles.label,
                compact && styles.labelCompact,
                isDarkSurface && styles.labelOnDarkSurface,
                active && (isDarkSurface ? styles.labelActiveDark : styles.labelActive),
              ]}
            >
              {code === 'th' ? 'TH' : 'EN'}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F7F5',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderRadius: 999,
    padding: 2,
    gap: 2,
  },
  wrapCompact: {
    padding: 2,
  },
  wrapDark: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
  },
  btn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnCompact: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  btnActive: {
    backgroundColor: '#0A0A0A',
  },
  btnActiveDark: {
    backgroundColor: '#F5B800',
  },
  label: {
    fontSize: 11.5,
    color: '#475569',
    ...makeFontStyle('800'),
  },
  labelCompact: {
    fontSize: 10.5,
  },
  labelOnDarkSurface: {
    color: '#E5E2D9',
  },
  labelActive: {
    color: '#F5B800',
  },
  labelActiveDark: {
    color: '#0A0A0A',
  },
});
