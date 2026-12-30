import { Platform } from 'react-native';

/**
 * Unified Clean Theme for DUMRI Merchant & Admin Portals (v7.96)
 * Hybrid "Obsidian × Carbon Gold":
 * (Warm Gold #F5B800 • Obsidian #0A0A0A • Crisp White #FFFFFF • Ivory Canvas #F6F5F0 • Warm Border #E5E2D9)
 */
export const MERCHANT_COLORS = {
  // Brand Core (Style 1 Warm Gold + Style 2 Obsidian Ink)
  gold: '#F5B800',
  goldDeep: '#D99B00',
  goldDark: '#9A6B00',
  goldSoft: '#FFF8E1',
  goldTint: '#FFFDF5',
  goldBorder: '#F5D35C',

  navy: '#0F172A',
  navySoft: '#1E293B',
  navyMuted: '#334155',

  // Clean Ivory & White Surfaces
  canvas: '#F6F5F0',
  surface: '#FFFFFF',
  surfaceMuted: '#F7F7F5',
  divider: '#ECEAE3',
  border: '#E5E2D9',
  borderStrong: '#D6D3C9',

  // Typography
  textPrimary: '#0F172A',
  textSecondary: '#3F3F3A',
  textMuted: '#52524C',
  textSubtle: '#8C8A82',

  // Semantic Accents
  emerald: '#15803D',
  emeraldLight: '#10B981',
  emeraldBg: '#ECFDF5',
  emeraldBorder: '#A7F3D0',

  red: '#DC2626',
  redBg: '#FEF2F2',
  redBorder: '#FECACA',

  amber: '#D97706',
  amberBg: '#FFF8E1',
  amberBorder: '#F5D35C',

  blue: '#2563EB',
  blueBg: '#EFF6FF',
  blueBorder: '#BFDBFE',

  purple: '#7C3AED',
  purpleBg: '#F5F3FF',

  teal: '#0F766E',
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
