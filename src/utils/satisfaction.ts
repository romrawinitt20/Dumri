/**
 * Dumri Satisfaction & Rating Color Threshold Helper
 * Rule:
 * - สูงกว่า 70% (>= 70%): สีเขียว (#22C55E)
 * - 40 - 69%: สีส้ม (#F97316)
 * - ต่ำกว่า 40%: สีแดง (#EF4444)
 */

export interface SatisfactionTheme {
  percent: number;
  color: string;
  bgColor: string;
  borderColor: string;
  icon: string;
  label: string;
  category: 'high' | 'medium' | 'low';
}

export function getSatisfactionColor(percent: number): string {
  const safePercent = Math.min(100, Math.max(0, Math.round(percent)));
  if (safePercent >= 70) return '#22C55E'; // เขียว (สูงกว่า 70%)
  if (safePercent >= 40) return '#F97316'; // ส้ม (40 - 69%)
  return '#EF4444'; // แดง (ต่ำกว่า 40%)
}

export function getSatisfactionTheme(percent: number): SatisfactionTheme {
  const safePercent = Math.min(100, Math.max(0, Math.round(percent)));

  if (safePercent >= 70) {
    return {
      percent: safePercent,
      color: '#22C55E', // เขียว
      bgColor: 'rgba(34, 197, 94, 0.15)',
      borderColor: 'rgba(34, 197, 94, 0.4)',
      icon: '💚',
      label: 'พึงพอใจมาก',
      category: 'high',
    };
  }

  if (safePercent >= 40) {
    return {
      percent: safePercent,
      color: '#F97316', // ส้ม
      bgColor: 'rgba(249, 115, 22, 0.15)',
      borderColor: 'rgba(249, 115, 22, 0.4)',
      icon: '🧡',
      label: 'พึงพอใจปานกลาง',
      category: 'medium',
    };
  }

  return {
    percent: safePercent,
    color: '#EF4444', // แดง
    bgColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: 'rgba(239, 68, 68, 0.4)',
    icon: '❤️',
    label: 'ควรปรับปรุง',
    category: 'low',
  };
}
