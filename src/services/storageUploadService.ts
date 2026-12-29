import { supabase, SUPABASE_URL } from '../lib/supabase';
import {
  detectImageMimeFromBytes,
  extractStorageObjectPath,
  formatStorageUploadError,
  getExtensionForImageMime,
  replacePathExtension,
} from '../utils/storageMedia';
import {
  compressImageIfPossible,
  getCompressionPresetConfig,
  type ImageCompressionPreset,
} from '../utils/imageCompression';

export type StorageBucketName =
  | 'payment-slips'
  | 'delivery-proofs'
  | 'menu-items'
  | 'kyc-documents'
  | 'avatars'
  | 'community-sos-media'
  | 'review-photos';

export const BUCKET_MAX_BYTES: Record<StorageBucketName, number> = {
  'review-photos': 524288, // 512 KB
  avatars: 1048576, // 1 MB
  'delivery-proofs': 1572864, // 1.5 MB
  'menu-items': 2097152, // 2 MB
  'payment-slips': 2097152, // 2 MB
  'kyc-documents': 2097152, // 2 MB
  'community-sos-media': 2097152, // 2 MB
};

const BUCKET_DEFAULT_PRESET: Record<StorageBucketName, ImageCompressionPreset> = {
  'review-photos': 'review',
  avatars: 'avatar',
  'delivery-proofs': 'delivery_proof',
  'menu-items': 'menu',
  'payment-slips': 'slip',
  'kyc-documents': 'kyc',
  'community-sos-media': 'delivery_proof',
};

export const PRIVATE_BUCKETS: ReadonlySet<StorageBucketName> = new Set([
  'payment-slips',
  'kyc-documents',
  'community-sos-media',
]);

export interface StorageUploadResult {
  bucket: StorageBucketName;
  path: string;
  url: string;
  isSigned: boolean;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const sanitized = clean.replace(/[^A-Za-z0-9+/=]/g, '');
  if (typeof atob === 'function') {
    const binary = atob(sanitized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  // Pure JS base64 decode fallback (Hermes without global atob)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  const padding = sanitized.endsWith('==') ? 2 : sanitized.endsWith('=') ? 1 : 0;
  const len = (sanitized.length * 3) / 4 - padding;
  const bytes = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i < sanitized.length; i += 4) {
    const a = lookup[sanitized.charCodeAt(i)];
    const b = lookup[sanitized.charCodeAt(i + 1)];
    const c = lookup[sanitized.charCodeAt(i + 2)];
    const d = lookup[sanitized.charCodeAt(i + 3)];
    bytes[p++] = (a << 2) | (b >> 4);
    if (p < len) bytes[p++] = ((b & 15) << 4) | (c >> 2);
    if (p < len) bytes[p++] = ((c & 3) << 6) | d;
  }
  return bytes;
}

async function resolveBinaryPayload(
  uri: string,
  base64?: string | null
): Promise<{ bytes: Uint8Array; detectedContentType: string }> {
  const uriMimeMatch = uri ? uri.match(/^data:([^;]+);base64,/i) : null;
  const uriMimeHint = uriMimeMatch?.[1] || '';

  if (base64 && base64.trim().length > 0) {
    const b64MimeMatch = base64.match(/^data:([^;]+);base64,/i);
    const bytes = base64ToUint8Array(base64);
    const detectedContentType = detectImageMimeFromBytes(
      bytes,
      b64MimeMatch?.[1] || uriMimeHint || 'image/jpeg'
    );
    return { bytes, detectedContentType };
  }

  if (uri.startsWith('data:')) {
    const bytes = base64ToUint8Array(uri);
    const detectedContentType = detectImageMimeFromBytes(
      bytes,
      uriMimeHint || 'image/jpeg'
    );
    return { bytes, detectedContentType };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(uri, { signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('อ่านไฟล์รูปภาพใช้เวลานานเกินไป (เกิน 15 วินาที) กรุณาลองใหม่');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new Error(`ไม่สามารถอ่านไฟล์รูปภาพได้ (HTTP ${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const headerType = response.headers.get('content-type') || '';
  const detectedContentType = detectImageMimeFromBytes(
    bytes,
    headerType.startsWith('image/') || headerType === 'application/pdf'
      ? headerType
      : 'image/jpeg'
  );
  return {
    bytes,
    detectedContentType,
  };
}

function getExtensionFromContentType(contentType: string): string {
  return getExtensionForImageMime(contentType);
}

async function ensureActiveSupabaseSession(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    let sess = data?.session ?? null;

    if (sess?.access_token && !sess.access_token.startsWith('token-')) {
      const expiresAtSec = Number(sess.expires_at || 0);
      const nowSec = Math.floor(Date.now() / 1000);
      if (expiresAtSec > 0 && expiresAtSec - nowSec < 30) {
        const { data: refreshed } = await supabase.auth.refreshSession();
        if (refreshed?.session?.access_token) {
          sess = refreshed.session;
        }
      }
      return Boolean(sess?.access_token && !sess.access_token.startsWith('token-'));
    }

    // Attempt one silent refresh in case session was persisted in storage
    const { data: refreshed } = await supabase.auth.refreshSession();
    const freshToken = refreshed?.session?.access_token || '';
    return Boolean(freshToken && !freshToken.startsWith('token-'));
  } catch {
    return false;
  }
}

function sanitizeSegment(raw: string | number): string {
  return String(raw || '0').replace(/[^a-zA-Z0-9_-]/g, '');
}

const FALLBACK_PROJECT_STORAGE_ORIGIN = 'https://yenzejmpdxbocgqpvogu.supabase.co';

function getProjectStoragePrefix(): string {
  const base = String(SUPABASE_URL || FALLBACK_PROJECT_STORAGE_ORIGIN)
    .trim()
    .replace(/\/+$/, '');
  return `${base}/storage/v1/object/`;
}

export function isTrustedProjectStorageUrl(
  rawUrl?: string | null,
  allowedBuckets?: ReadonlyArray<StorageBucketName>
): boolean {
  const val = String(rawUrl || '').trim();
  if (!val || val.includes('..')) return false;
  const prefix = getProjectStoragePrefix();
  if (!val.startsWith(prefix)) return false;
  const rest = val.slice(prefix.length);
  const m = rest.match(/^(?:public|sign|authenticated)\/([a-z0-9-]+)\/([^?]+)/i);
  if (!m) return false;
  const bucket = m[1].toLowerCase() as StorageBucketName;
  if (allowedBuckets && allowedBuckets.length > 0 && !allowedBuckets.includes(bucket)) {
    return false;
  }
  try {
    const decodedPath = decodeURIComponent(m[2]);
    if (!decodedPath || decodedPath.includes('..') || decodedPath.startsWith('/')) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const inFlightSignedUrls = new Map<string, Promise<string>>();

function invalidateStorageUrlCache(bucket: StorageBucketName, path: string): void {
  const clean = path.replace(/^\/+/, '');
  const prefix = `${bucket}:${clean}:`;
  for (const k of Array.from(signedUrlCache.keys())) {
    if (k.startsWith(prefix)) signedUrlCache.delete(k);
  }
}

/**
 * Extracts and validates a clean bucket-relative object path for private signing.
 * Matches the exact same safety rules as resolvePrivateSlipUrl / resolveKycPhotoUrl:
 * - Rejects empty values, traversal (`..`), `blob:`, `file:`, `DMR-KYC-`, `data:image/`,
 *   any other non-http(s) scheme, and untrusted external URLs.
 * - For `kyc-documents`, also rejects `/menu-items/` public URLs since those do not need signing.
 * - Enforces `<expectedOwnerUserId>/...` prefix when `expectedOwnerUserId > 0`
 *   (and allows `admin-payouts/...` for `payment-slips`).
 */
export function extractCleanBucketPath(
  bucket: StorageBucketName,
  rawUrlOrPath?: string | null,
  expectedOwnerUserId?: number | null
): string {
  const val = String(rawUrlOrPath || '').trim();
  if (!val) return '';
  if (
    val.includes('..') ||
    val.startsWith('blob:') ||
    val.startsWith('file:') ||
    val.startsWith('DMR-KYC-') ||
    val.startsWith('data:image/') ||
    val.startsWith('data:')
  ) {
    return '';
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(val) && !/^https?:\/\//i.test(val)) {
    return '';
  }

  let relativePath = '';
  if (/^https?:\/\//i.test(val)) {
    if (
      bucket === 'kyc-documents' &&
      /\/storage\/v1\/object\/(?:public|sign|authenticated)\/menu-items\//i.test(val)
    ) {
      return '';
    }
    if (!isTrustedProjectStorageUrl(val, [bucket])) {
      return '';
    }
    const escapedBucket = bucket.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const bucketRegex = new RegExp(
      `\\/storage\\/v1\\/object\\/(?:public|sign|authenticated)\\/${escapedBucket}\\/([^?]+)`,
      'i'
    );
    const match = val.match(bucketRegex);
    if (!match) return '';
    try {
      relativePath = decodeURIComponent(match[1]).replace(/^\/+/, '');
    } catch {
      return '';
    }
  } else {
    try {
      relativePath = decodeURIComponent(val.split('?')[0]).replace(/^\/+/, '');
    } catch {
      return '';
    }
  }

  if (!relativePath || relativePath.includes('..')) {
    return '';
  }

  const ownerIdNum =
    expectedOwnerUserId !== undefined && expectedOwnerUserId !== null
      ? Number(expectedOwnerUserId)
      : 0;
  if (Number.isFinite(ownerIdNum) && ownerIdNum > 0) {
    const firstSeg = relativePath.split('/')[0];
    if (bucket === 'payment-slips') {
      if (firstSeg !== String(ownerIdNum) && firstSeg !== 'admin-payouts') {
        return '';
      }
    } else if (firstSeg !== String(ownerIdNum)) {
      return '';
    }
  }

  return relativePath;
}

export const StorageUploadService = {
  /**
   * Batch-signs unique private bucket object paths (chunked by 100 in parallel)
   * and populates `signedUrlCache` so subsequent single-item resolvers hit memory in 0 ms.
   * No-op for public buckets. Swallows per-chunk errors gracefully.
   */
  async primeBatchSignedUrls(
    bucket: StorageBucketName,
    items: Array<{ raw?: string | null; expectedOwnerUserId?: number | null } | string | null | undefined>,
    expiresInSec: number = 3600
  ): Promise<void> {
    if (!PRIVATE_BUCKETS.has(bucket) || !Array.isArray(items) || items.length === 0) {
      return;
    }

    const now = Date.now();
    const uniquePaths = new Set<string>();
    for (const item of items) {
      const raw = typeof item === 'string' || item == null ? item : item.raw;
      const expectedOwnerUserId =
        item && typeof item === 'object' ? item.expectedOwnerUserId : undefined;
      const cleanPath = extractCleanBucketPath(bucket, raw, expectedOwnerUserId);
      if (!cleanPath) continue;
      const cacheKey = `${bucket}:${cleanPath}:${expiresInSec}`;
      const cached = signedUrlCache.get(cacheKey);
      if (cached && now < cached.expiresAt) continue;
      uniquePaths.add(cleanPath);
    }

    if (uniquePaths.size === 0) return;

    const allPaths = Array.from(uniquePaths);
    const chunks: string[][] = [];
    for (let i = 0; i < allPaths.length; i += 100) {
      chunks.push(allPaths.slice(i, i + 100));
    }

    const ttlMs = Math.min(Math.max(15_000, expiresInSec * 750), 45 * 60_000);
    await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const { data, error } = await supabase.storage
            .from(bucket)
            .createSignedUrls(chunk, expiresInSec);
          if (error || !Array.isArray(data)) return;
          const expiresAt = Date.now() + ttlMs;
          for (const entry of data) {
            if (!entry || entry.error || !entry.signedUrl || !entry.path) continue;
            const entryPath = String(entry.path).replace(/^\/+/, '');
            signedUrlCache.set(`${bucket}:${entryPath}:${expiresInSec}`, {
              url: entry.signedUrl,
              expiresAt,
            });
          }
        } catch {
          // Swallow chunk errors gracefully so missing objects never crash the whole batch
        }
      })
    );
  },
  /**
   * Core binary uploader supporting Web + React Native (iOS/Android) against Supabase Storage.
   * Never silently returns dead local file:// or blob: URIs on upload failure.
   */
  async uploadImageToBucket(params: {
    bucket: StorageBucketName;
    path: string;
    uri: string;
    base64?: string | null;
    contentType?: string;
    signedUrlExpiresIn?: number;
    compressionPreset?: ImageCompressionPreset;
  }): Promise<StorageUploadResult> {
    const {
      bucket,
      path,
      uri,
      base64,
      contentType,
      signedUrlExpiresIn = 60 * 60 * 24 * 7,
      compressionPreset,
    } = params;

    if (!uri && !base64) {
      throw new Error('ไม่พบไฟล์รูปภาพสำหรับอัปโหลด');
    }

    // If caller already passed a persistent Supabase Storage HTTPS URL on THIS project & bucket, keep it as-is
    if (uri && isTrustedProjectStorageUrl(uri, [bucket])) {
      return {
        bucket,
        path,
        url: uri,
        isSigned: uri.includes('/object/sign/'),
      };
    }

    const activePreset = compressionPreset || BUCKET_DEFAULT_PRESET[bucket];
    const presetCfg = getCompressionPresetConfig(activePreset);
    const compressed = await compressImageIfPossible({
      uri,
      base64,
      preset: activePreset,
    });

    const { bytes, detectedContentType } = await resolveBinaryPayload(
      compressed.uri || uri,
      compressed.base64 ?? base64
    );
    if (!bytes || bytes.byteLength === 0) {
      throw new Error('ไฟล์รูปภาพมีขนาด 0 ไบต์ ไม่สามารถอัปโหลดได้');
    }
    const maxBytes = BUCKET_MAX_BYTES[bucket] || presetCfg.maxUploadBytes || 2097152;
    if (bytes.byteLength > maxBytes) {
      const limitLabel = maxBytes < 1048576 ? `${Math.round(maxBytes / 1024)} KB` : `${(maxBytes / 1048576).toFixed(1).replace(/\.0$/, '')} MB`;
      throw new Error(`ขนาดรูปภาพเกิน ${limitLabel} กรุณาเลือกรูปหรือถ่ายภาพให้เล็กลง`);
    }

    const hasLiveSession = await ensureActiveSupabaseSession();
    if (!hasLiveSession) {
      throw new Error(
        formatStorageUploadError(bucket, 'No active Supabase auth session', {
          hasSession: false,
        })
      );
    }

    const finalContentType = contentType || detectedContentType || 'image/jpeg';
    const finalPath = replacePathExtension(path, getExtensionForImageMime(finalContentType));
    const { error: uploadError } = await supabase.storage
      .from(bucket)
      .upload(finalPath, bytes, {
        contentType: finalContentType,
        upsert: true,
      });

    if (uploadError) {
      throw new Error(
        formatStorageUploadError(bucket, uploadError.message, {
          hasSession: true,
        })
      );
    }

    invalidateStorageUrlCache(bucket, finalPath);
    const url = await this.getSignedOrPublicUrl(bucket, finalPath, signedUrlExpiresIn);
    return {
      bucket,
      path: finalPath,
      url,
      isSigned: PRIVATE_BUCKETS.has(bucket),
    };
  },

  /**
   * Returns a signed URL for private buckets (payment-slips, kyc-documents)
   * and a public CDN URL for public buckets (delivery-proofs, menu-items, avatars).
   */
  async getSignedOrPublicUrl(
    bucket: StorageBucketName,
    path: string,
    expiresInSec: number = 60 * 60 * 24 * 7
  ): Promise<string> {
    const cleanPath = path.replace(/^\/+/, '');
    if (PRIVATE_BUCKETS.has(bucket)) {
      const cacheKey = `${bucket}:${cleanPath}:${expiresInSec}`;
      const cached = signedUrlCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.url;
      }
      const inFlight = inFlightSignedUrls.get(cacheKey);
      if (inFlight) {
        return inFlight;
      }

      const flight = (async () => {
        const { data, error } = await supabase.storage
          .from(bucket)
          .createSignedUrl(cleanPath, expiresInSec);
        if (error || !data?.signedUrl) {
          throw new Error(`ไม่สามารถสร้างลิงก์ปลอดภัยสำหรับ ${bucket} ได้: ${error?.message || 'unknown'}`);
        }
        const ttlMs = Math.min(Math.max(15_000, expiresInSec * 750), 45 * 60_000);
        signedUrlCache.set(cacheKey, {
          url: data.signedUrl,
          expiresAt: Date.now() + ttlMs,
        });
        return data.signedUrl;
      })().finally(() => {
        inFlightSignedUrls.delete(cacheKey);
      });
      inFlightSignedUrls.set(cacheKey, flight);
      return flight;
    }
    const { data } = supabase.storage.from(bucket).getPublicUrl(cleanPath);
    if (!data?.publicUrl) {
      throw new Error(`ไม่สามารถสร้าง URL สาธารณะสำหรับ ${bucket} ได้`);
    }
    return data.publicUrl;
  },

  /**
   * Resolves a stored private slip path or old public-path URL into a working signed URL.
   * Strictly enforces owner-folder prefix when expectedOwnerUserId (> 0) is supplied and blocks external URLs.
   */
  async resolvePrivateSlipUrl(
    rawUrlOrPath: string,
    expiresInSec: number = 3600,
    expectedOwnerUserId?: number | null
  ): Promise<string> {
    const val = (rawUrlOrPath || '').trim();
    if (!val) return '';
    if (val.startsWith('data:image/')) {
      return val;
    }
    if (val.includes('..')) {
      return '';
    }
    if (/^https?:\/\//i.test(val) && !isTrustedProjectStorageUrl(val, ['payment-slips'])) {
      return '';
    }

    const pubMarker = '/storage/v1/object/public/payment-slips/';
    const signMarker = '/storage/v1/object/sign/payment-slips/';
    const authMarker = '/storage/v1/object/authenticated/payment-slips/';
    const pubIdx = val.indexOf(pubMarker);
    const signIdx = val.indexOf(signMarker);
    const authIdx = val.indexOf(authMarker);
    let relativePath = '';
    try {
      if (pubIdx >= 0) {
        relativePath = decodeURIComponent(val.slice(pubIdx + pubMarker.length).split('?')[0]).replace(/^\/+/, '');
      } else if (signIdx >= 0) {
        relativePath = decodeURIComponent(val.slice(signIdx + signMarker.length).split('?')[0]).replace(/^\/+/, '');
      } else if (authIdx >= 0) {
        relativePath = decodeURIComponent(val.slice(authIdx + authMarker.length).split('?')[0]).replace(/^\/+/, '');
      } else if (!/^https?:\/\//i.test(val) && !val.startsWith('file:') && !val.startsWith('blob:')) {
        relativePath = decodeURIComponent(val.split('?')[0]).replace(/^\/+/, '');
      }
    } catch {
      return '';
    }

    if (!relativePath || relativePath.includes('..')) {
      return '';
    }

    if (expectedOwnerUserId !== undefined && expectedOwnerUserId !== null && Number(expectedOwnerUserId) > 0) {
      const firstSeg = relativePath.split('/')[0];
      if (firstSeg !== String(Number(expectedOwnerUserId)) && firstSeg !== 'admin-payouts') {
        return '';
      }
    }

    try {
      return await this.getSignedOrPublicUrl('payment-slips', relativePath, expiresInSec);
    } catch {
      return '';
    }
  },

  /**
   * Resolves a stored KYC / storefront / vehicle / passbook photo path or URL into a loadable URL.
   * - Filters out dead local `blob:` / `file:` URIs, non-image KYC hash tokens (`DMR-KYC-...`),
   *   path traversal (`..`), and external untrusted domains (blocks admin IP beacon SSRF/tracking).
   * - When `expectedOwnerUserId` (> 0) is provided, strictly requires `<expectedOwnerUserId>/...` prefix
   *   before calling `createSignedUrl` so an applicant cannot trick an admin into signing another user's KYC!
   */
  async resolveKycPhotoUrl(
    rawUrlOrPath: string | null | undefined,
    expiresInSec: number = 3600,
    expectedOwnerUserId?: number | null
  ): Promise<string> {
    const val = (rawUrlOrPath || '').trim();
    if (!val) return '';
    if (
      val.startsWith('blob:') ||
      val.startsWith('file:') ||
      val.startsWith('DMR-KYC-') ||
      val.includes('..')
    ) {
      return '';
    }
    if (val.startsWith('data:image/')) {
      return val;
    }

    const ownerIdNum =
      expectedOwnerUserId !== undefined && expectedOwnerUserId !== null
        ? Number(expectedOwnerUserId)
        : 0;
    const enforceOwnerPrefix = Number.isFinite(ownerIdNum) && ownerIdNum > 0;

    if (/^https?:\/\//i.test(val)) {
      if (!isTrustedProjectStorageUrl(val, ['kyc-documents', 'menu-items'])) {
        return '';
      }
      const menuMatch = val.match(
        /\/storage\/v1\/object\/(?:public|sign|authenticated)\/menu-items\/([^?]+)/i
      );
      if (menuMatch) {
        try {
          const menuRel = decodeURIComponent(menuMatch[1]).replace(/^\/+/, '');
          if (!menuRel || menuRel.includes('..')) return '';
          if (enforceOwnerPrefix && menuRel.split('/')[0] !== String(ownerIdNum)) {
            return '';
          }
          return val;
        } catch {
          return '';
        }
      }
    }

    let kycRelativePath = '';
    try {
      const kycMatch = val.match(
        /\/storage\/v1\/object\/(?:public|sign|authenticated)\/kyc-documents\/([^?]+)/i
      );
      if (kycMatch) {
        kycRelativePath = decodeURIComponent(kycMatch[1]).replace(/^\/+/, '');
      } else if (!/^https?:\/\//i.test(val)) {
        kycRelativePath = decodeURIComponent(val.split('?')[0]).replace(/^\/+/, '');
      }
    } catch {
      return '';
    }

    if (!kycRelativePath || kycRelativePath.includes('..')) {
      return '';
    }
    if (enforceOwnerPrefix && kycRelativePath.split('/')[0] !== String(ownerIdNum)) {
      return '';
    }

    try {
      return await this.getSignedOrPublicUrl('kyc-documents', kycRelativePath, expiresInSec);
    } catch {
      if (kycRelativePath.includes('/storefront_')) {
        try {
          return await this.getSignedOrPublicUrl('menu-items', kycRelativePath, expiresInSec);
        } catch {
          return '';
        }
      }
      return '';
    }
  },

  // --- RLS-Compliant Bucket Helpers (Verified against live pg_policies) ---

  async deleteStorageObjectByUrl(
    bucket: StorageBucketName,
    rawUrlOrPath?: string | null
  ): Promise<boolean> {
    const rel = extractStorageObjectPath(bucket, rawUrlOrPath);
    if (!rel) return false;
    invalidateStorageUrlCache(bucket, rel);
    try {
      const { error } = await supabase.storage.from(bucket).remove([rel]);
      return !error;
    } catch {
      return false;
    }
  },

  async purgeKycStoragePaths(paths: Array<string | null | undefined>): Promise<number> {
    const unique = Array.from(
      new Set(
        (paths || [])
          .map((p) => extractStorageObjectPath('kyc-documents', p))
          .filter((p): p is string => Boolean(p))
      )
    );
    if (unique.length === 0) return 0;
    unique.forEach((rel) => invalidateStorageUrlCache('kyc-documents', rel));
    try {
      const { data, error } = await supabase.storage.from('kyc-documents').remove(unique);
      if (error) return 0;
      return Array.isArray(data) ? data.length : unique.length;
    } catch {
      return 0;
    }
  },

  /**
   * Permanent ultra-compressed review photo (max 512 KB, 600px, q=0.40)
   */
  async uploadReviewPhoto(
    customerUserId: number,
    orderId: number,
    uri: string,
    base64?: string | null
  ): Promise<StorageUploadResult> {
    const path = `${sanitizeSegment(customerUserId)}/${sanitizeSegment(orderId)}_rev_${Date.now()}.jpg`;
    return this.uploadImageToBucket({
      bucket: 'review-photos',
      path,
      uri,
      base64,
      compressionPreset: 'review',
    });
  },

  /**
   * Customer payment slip: `payment-slips/<customerUserId>/<orderId>/<ts>.<ext>`
   * Matches live RLS: folder[1] = fn_my_user_id() AND folder[2] = orderId
   */
  async uploadCustomerPaymentSlip(
    customerUserId: number,
    orderId: number,
    uri: string,
    base64?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const path = `${sanitizeSegment(customerUserId)}/${sanitizeSegment(orderId)}/slip_${Date.now()}.${ext}`;
    return this.uploadImageToBucket({ bucket: 'payment-slips', path, uri, base64, compressionPreset: 'slip' });
  },

  /**
   * Admin payout transfer slip: `payment-slips/admin-payouts/<withdrawalId>/<ts>.<ext>`
   * Matches live RLS policy "Admins upload payout slips"
   */
  async uploadAdminPayoutSlip(
    withdrawalId: number | string,
    uri: string,
    base64?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const path = `admin-payouts/${sanitizeSegment(withdrawalId)}/payout_${Date.now()}.${ext}`;
    return this.uploadImageToBucket({ bucket: 'payment-slips', path, uri, base64, compressionPreset: 'slip' });
  },

  /**
   * Rider pickup / delivery / return-to-shop proof: `delivery-proofs/<riderUserId>/<orderId>_<kind>_<ts>.<ext>`
   * Matches live RLS: folder[1] = fn_my_user_id()
   */
  async uploadDeliveryProof(
    riderUserId: number,
    orderId: number,
    kind: 'pickup' | 'delivery' | 'return_shop',
    uri: string,
    base64?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const path = `${sanitizeSegment(riderUserId)}/${sanitizeSegment(orderId)}_${kind}_${Date.now()}.${ext}`;
    return this.uploadImageToBucket({ bucket: 'delivery-proofs', path, uri, base64, compressionPreset: 'delivery_proof' });
  },

  /**
   * Merchant menu or storefront image: `menu-items/<merchantUserId>/<prefix>_<ts>.<ext>`
   * Matches live RLS: folder[1] = fn_my_user_id()
   */
  async uploadMerchantMedia(
    merchantUserId: number,
    prefix: 'menu' | 'cover' | 'storefront',
    uri: string,
    base64?: string | null,
    replaceOldUrl?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const rand = Math.random().toString(36).substring(2, 8);
    const path = `${sanitizeSegment(merchantUserId)}/${prefix}_${Date.now()}_${rand}.${ext}`;
    const result = await this.uploadImageToBucket({
      bucket: 'menu-items',
      path,
      uri,
      base64,
      compressionPreset: 'menu',
    });
    if (replaceOldUrl) {
      const oldPath = extractStorageObjectPath('menu-items', replaceOldUrl);
      if (oldPath && oldPath !== result.path) {
        await this.deleteStorageObjectByUrl('menu-items', oldPath).catch(() => {});
      }
    }
    return result;
  },

  /**
   * User KYC document (ID card, driver license, vehicle photo): `kyc-documents/<userId>/<kind>_<ts>.<ext>`
   * Matches live RLS: folder[1] = fn_my_user_id()
   */
  async uploadKycDocument(
    userId: number,
    kind: string,
    uri: string,
    base64?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const path = `${sanitizeSegment(userId)}/${sanitizeSegment(kind)}_${Date.now()}.${ext}`;
    return this.uploadImageToBucket({ bucket: 'kyc-documents', path, uri, base64, compressionPreset: 'kyc' });
  },

  /**
   * User profile avatar (merchant/rider only — customers use initials): `avatars/<userId>/avatar_<ts>.<ext>`
   * Matches live RLS policy "Users upload own avatars": folder[1] = fn_my_user_id()
   */
  async uploadAvatar(
    userId: number,
    uri: string,
    base64?: string | null,
    replaceOldUrl?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const path = `${sanitizeSegment(userId)}/avatar_${Date.now()}.${ext}`;
    const result = await this.uploadImageToBucket({
      bucket: 'avatars',
      path,
      uri,
      base64,
      compressionPreset: 'avatar',
    });
    if (replaceOldUrl) {
      const oldPath = extractStorageObjectPath('avatars', replaceOldUrl);
      if (oldPath && oldPath !== result.path) {
        await this.deleteStorageObjectByUrl('avatars', oldPath).catch(() => {});
      }
    }
    return result;
  },
};
