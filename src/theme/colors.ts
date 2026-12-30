/**
 * DUMRI BRAND THEME — Hybrid "Obsidian × Carbon Gold" (v7.96)
 * 1. Obsidian Black (#0A0A0A) & Warm Charcoal (#262624)
 * 2. Warm Gold CTA (#F5B800) / Pressed (#D99B00) / Deep Gold Text (#9A6B00)
 * 3. Ivory Canvas (#F6F5F0), Crisp White Cards (#FFFFFF), Warm Border (#E5E2D9)
 * 4. Profit Green (#15803D light / #4ADE80 dark)
 * 5. Deduction / GP Red (#DC2626 light / #F87171 dark)
 */

export { DUMRI_THEME } from './brandTheme';

export const Colors = {
  // 1. Obsidian Black Theme (Dark Surface Tokens)
  background: '#0A0A0A',
  backgroundPure: '#0A0A0A',
  surface: '#141413',
  card: '#1C1B18',
  cardElevated: '#262624',
  border: '#2E2D29',
  borderDark: '#1E1D1A',
  borderLight: '#3F3F3A',

  // 2. White / Warm Ivory Text (for dark surfaces)
  text: '#FFFFFF',
  textSecondary: '#E7E5E0',
  textMuted: '#A8A59D',
  textSubtle: '#8C8A82',

  // 3. Warm Gold Function Buttons & Controls
  primary: '#F5B800',
  primaryText: '#0A0A0A',
  primaryHover: '#D99B00',
  buttonInactiveBg: '#1C1B18',
  buttonInactiveText: '#FFFFFF',
  tabActiveBg: '#F5B800',
  tabActiveText: '#0A0A0A',
  tabInactiveBg: '#1C1B18',
  tabInactiveText: '#FFFFFF',
  switchActive: '#F5B800',

  // 4. Green Numbers (Profit / Net Earnings / Payouts)
  profit: '#22C55E',
  profitText: '#4ADE80',
  profitTextOnLight: '#15803D',
  profitLight: '#4ADE80',
  profitBg: 'rgba(34, 197, 94, 0.12)',

  // 5. Red Numbers (Deductions / GP / Penalties)
  deduction: '#EF4444',
  deductionText: '#F87171',
  deductionTextOnLight: '#DC2626',
  deductionLight: '#F87171',
  deductionBg: 'rgba(239, 68, 68, 0.12)',
};

export default Colors;
