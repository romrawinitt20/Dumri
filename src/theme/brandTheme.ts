/**
 * DUMRI Hybrid Brand Theme: "Obsidian × Carbon Gold" (v7.96)
 * Founder-approved fusion:
 *  - Structure & Surfaces: Style 2 (Obsidian #0A0A0A • Ivory #F6F5F0 • Crisp White #FFFFFF • Warm Border #E5E2D9)
 *  - Warm Gold Accent: Style 1 (#F5B800 • Pressed #D99B00 • Deep Text #9A6B00 • Soft Tint #FFF8E1)
 *  - Financial Summary Cards: Style 1 light surfaces (#FFFFFF + top #F5B800 accent + #F7F7F5 KPI tiles)
 *  - Customer Home Hero Banner: Style 2 Obsidian (#0A0A0A) + Warm Gold (#F5B800) CTA
 *  - Laundry Specialty Accent: Teal Mint (#0F766E / #F0FDFA / #99F6E4)
 */

export const DUMRI_THEME = {
  // Style 1 Warm Gold
  gold: '#F5B800',
  goldPressed: '#D99B00',
  goldText: '#9A6B00',
  goldTint: '#FFF8E1',
  goldUltraSoft: '#FFFDF5',
  goldBorder: '#F5D35C',

  // Style 2 Obsidian Ink
  obsidian: '#0A0A0A',
  charcoal: '#262624',
  muted: '#52524C',
  subtle: '#8C8A82',

  // Style 2 Ivory & Crisp White Surfaces
  canvas: '#F6F5F0',
  surface: '#FFFFFF',
  tileSurface: '#F7F7F5',
  divider: '#ECEAE3',
  border: '#E5E2D9',
  borderStrong: '#D6D3C9',

  // Semantic Accents
  profit: '#15803D',
  profitOnDark: '#4ADE80',
  profitBg: '#ECFDF5',
  profitBorder: '#A7F3D0',

  deduction: '#DC2626',
  deductionOnDark: '#F87171',
  deductionBg: '#FEF2F2',
  deductionBorder: '#FECACA',

  // Laundry Specialty (Teal Mint)
  laundryTeal: '#0F766E',
  laundryTealDark: '#115E59',
  laundryBg: '#F0FDFA',
  laundryBorder: '#99F6E4',
  laundryChipBg: '#CCFBF1',
} as const;

export type DumriTheme = typeof DUMRI_THEME;

export default DUMRI_THEME;
