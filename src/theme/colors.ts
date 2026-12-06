/**
 * DUMRI 3-COLOR THEME SPECIFICATION
 * 1. พื้นสีดำ: Pure Black Background & Dark Surface
 * 2. ตัวหนังสือสีขาว: White / Light Gray Typography
 * 3. ปุ่มฟังก์ชั่นสีเหลือง: Dumri Gold / Yellow CTAs & Active Tabs
 * 4. ตัวเลขกำไรสีเขียว: Green Numbers for Profit, Net Income & Payouts
 * 5. รายการหักต่างๆสีแดง: Red Numbers for GP Deductions, Fees & Penalties
 * (Exception: Review page retains star ratings and review layout)
 */

export const Colors = {
  // 1. Black Theme
  background: '#000000',
  backgroundPure: '#000000',
  surface: '#0A0A0C',
  card: '#121214',
  cardElevated: '#18181B',
  border: '#27272A',
  borderDark: '#1E1E22',
  borderLight: '#3F3F46',

  // 2. White Text
  text: '#FFFFFF',
  textSecondary: '#E4E4E7',
  textMuted: '#A1A1AA',
  textSubtle: '#71717A',

  // 3. Yellow Function Buttons & Controls
  primary: '#FACC15',
  primaryText: '#000000',
  primaryHover: '#EAB308',
  buttonInactiveBg: '#18181A',
  buttonInactiveText: '#FFFFFF',
  tabActiveBg: '#FACC15',
  tabActiveText: '#000000',
  tabInactiveBg: '#18181A',
  tabInactiveText: '#FFFFFF',
  switchActive: '#FACC15',

  // 4. Green Numbers (Profit / Net Earnings / Payouts)
  profit: '#22C55E',
  profitText: '#22C55E',
  profitLight: '#4ADE80',
  profitBg: 'rgba(34, 197, 94, 0.12)',

  // 5. Red Numbers (Deductions / GP / Penalties)
  deduction: '#EF4444',
  deductionText: '#EF4444',
  deductionLight: '#F87171',
  deductionBg: 'rgba(239, 68, 68, 0.12)',
};

export default Colors;
