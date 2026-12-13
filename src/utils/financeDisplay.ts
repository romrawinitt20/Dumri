/**
 * Formats a THB amount cleanly with 2 decimal places (`0.00`, `1,250.00`).
 */
export function formatBahtAmount(amount: number): string {
  const num = Number(amount || 0);
  const safe = Number.isFinite(num) ? num : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Formats a signed currency display so exact zero always renders as `0.00 ฿`
 * instead of `-0.00 ฿` or `+0.00 ฿`.
 */
export function formatSignedBaht(amount: number, sign: '-' | '+' | 'none' = 'none'): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 0.005) {
    return '0.00 ฿';
  }
  const absFormatted = formatBahtAmount(Math.abs(num));
  if (sign === 'none') {
    return num < 0 ? `-${absFormatted} ฿` : `${absFormatted} ฿`;
  }
  return `${sign}${absFormatted} ฿`;
}
