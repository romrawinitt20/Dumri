/**
 * Helpers for safely handling relative `kyc-documents` Supabase Storage paths
 * (`<userId>/<filename>.<ext>`) and masked Thai National IDs (`1-2345-XXXXX-XX-9`)
 * during partner application revision resubmission and profile change requests.
 */

const OWN_KYC_RELATIVE_PATH_REGEX = /^\d+\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/i;

export function isExistingOwnKycStoragePath(
  uri: string | null | undefined,
  userId: number
): boolean {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return false;
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  if (
    /^(file|content|blob|data|https?):/i.test(trimmed) ||
    trimmed.startsWith('/') ||
    trimmed.includes('..') ||
    trimmed.includes('\\')
  ) {
    return false;
  }
  if (!trimmed.startsWith(`${uid}/`)) return false;
  return OWN_KYC_RELATIVE_PATH_REGEX.test(trimmed);
}

export function extractOwnKycStoragePath(
  uri: string | null | undefined,
  userId: number
): string | null {
  if (typeof uri !== 'string') return null;
  const trimmed = uri.trim();
  if (!trimmed) return null;
  if (isExistingOwnKycStoragePath(trimmed, userId)) {
    return trimmed;
  }
  const markers = [
    '/storage/v1/object/sign/kyc-documents/',
    '/storage/v1/object/public/kyc-documents/',
  ];
  for (const marker of markers) {
    const idx = trimmed.indexOf(marker);
    if (idx >= 0) {
      try {
        const candidate = decodeURIComponent(
          trimmed.slice(idx + marker.length).split('?')[0]
        ).replace(/^\/+/, '');
        if (isExistingOwnKycStoragePath(candidate, userId)) {
          return candidate;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function isMaskedNationalId(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^\d-\d{4}-X{5}-[X\d]{2}-\d$/i.test(trimmed)) return true;
  return /[X*]{3,}/i.test(trimmed) && /\d/.test(trimmed);
}
