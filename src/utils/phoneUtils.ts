/**
 * Shared Thai & OAuth synthetic phone normalization and validation helpers.
 */

export function isSyntheticOAuthPhone(raw?: string | null): boolean {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return false;
  return /[a-zA-Z]/.test(trimmed);
}

export function normalizeThaiPhone(raw?: string | null): string {
  if (isSyntheticOAuthPhone(raw)) return '';
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('66') && digits.length === 11) {
    digits = `0${digits.slice(2)}`;
  }
  return digits;
}

export function isValidThaiPhone(raw?: string | null): boolean {
  const normalized = normalizeThaiPhone(raw);
  return /^0\d{8,9}$/.test(normalized);
}

export function formatThaiPhoneDisplay(raw?: string | null): string {
  const normalized = normalizeThaiPhone(raw);
  if (!/^0\d{8,9}$/.test(normalized)) return '';
  if (normalized.length === 10) {
    return normalized.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3');
  }
  return normalized.replace(/(\d{2})(\d{3})(\d{4})/, '$1-$2-$3');
}
