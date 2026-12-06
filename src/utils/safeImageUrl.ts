const EPHEMERAL_LOCAL_IMAGE_PREFIXES = [
  'blob:',
  'file:',
  'content:',
  'ph:',
  'assets-library:',
];

/**
 * Returns true if the URI points to an ephemeral local/browser object URL
 * (e.g. `blob:http://localhost:...`, `file:///...`) that breaks across sessions or devices.
 */
export function isEphemeralLocalImageUri(uri?: string | null): boolean {
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim().toLowerCase();
  if (!trimmed) return false;
  return EPHEMERAL_LOCAL_IMAGE_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/**
 * Validates that a remote image URL is safe to persist and render across devices.
 * Strips blank strings, literal `'null'`/`'undefined'`, and dead `blob:`/`file:` URIs.
 */
export function sanitizeRemoteImageUrl(uri?: string | null): string | null {
  if (typeof uri !== 'string') return null;
  const trimmed = uri.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'undefined') return null;
  if (isEphemeralLocalImageUri(trimmed)) return null;

  if (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('data:image/')
  ) {
    return trimmed;
  }

  return null;
}
