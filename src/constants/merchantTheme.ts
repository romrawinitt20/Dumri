import { Platform } from 'react-native';

/**
 * Unified Clean Theme for DUMRI Merchant Portal
 * Clean, airy ShopeeFood-inspired visual hierarchy × 100% DUMRI Brand Identity
 * (Gold #FACC15 • Deep Navy #0F172A • Crisp White #FFFFFF • Soft Canvas #F6F7F9)
 */
export const MERCHANT_COLORS = {
  // Brand Core
  gold: '#FACC15',
  goldDeep: '#EAB308',
  goldDark: '#CA8A04',
  goldSoft: '#FEF9C3',
  goldTint: '#FEFCE8',
  goldBorder: '#FDE047',

  navy: '#0F172A',
  navySoft: '#1E293B',
  navyMuted: '#334155',

  // Clean Surfaces
  canvas: '#F6F7F9',
  surface: '#FFFFFF',
  surfaceMuted: '#F8FAFC',
  divider: '#EEF1F5',
  border: '#E2E8F0',
  borderStrong: '#CBD5E1',

  // Typography
  textPrimary: '#0F172A',
  textSecondary: '#475569',
  textMuted: '#64748B',
  textSubtle: '#94A3B8',

  // Semantic Accents
  emerald: '#059669',
  emeraldLight: '#10B981',
  emeraldBg: '#ECFDF5',
  emeraldBorder: '#A7F3D0',

  red: '#DC2626',
  redBg: '#FEF2F2',
  redBorder: '#FECACA',

  amber: '#D97706',
  amberBg: '#FFFBEB',
  amberBorder: '#FDE68A',

  blue: '#2563EB',
  blueBg: '#EFF6FF',
  blueBorder: '#BFDBFE',

  purple: '#7C3AED',
  purpleBg: '#F5F3FF',

  teal: '#0D9488',
  tealBg: '#F0FDFA',
} as const;

export const MERCHANT_RADIUS = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const MERCHANT_SPACING = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
} as const;

export const MERCHANT_SHADOW = Platform.select({
  ios: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
  },
  android: {
    elevation: 2,
  },
  default: {
    boxShadow: '0px 2px 10px rgba(15, 23, 42, 0.05)',
  } as any,
});

export const MERCHANT_HERO_SHADOW = Platform.select({
  ios: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
  },
  android: {
    elevation: 5,
  },
  default: {
    boxShadow: '0px 6px 20px rgba(15, 23, 42, 0.14)',
  } as any,
});
