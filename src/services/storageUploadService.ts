import { supabase } from '../lib/supabase';
import {
  detectImageMimeFromBytes,
  formatStorageUploadError,
  getExtensionForImageMime,
  replacePathExtension,
} from '../utils/storageMedia';

export type StorageBucketName =
  | 'payment-slips'
  | 'delivery-proofs'
  | 'menu-items'
  | 'kyc-documents'
  | 'avatars'
  | 'community-sos-media';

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

  const response = await fetch(uri);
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

export const StorageUploadService = {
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
  }): Promise<StorageUploadResult> {
    const { bucket, path, uri, base64, contentType, signedUrlExpiresIn = 60 * 60 * 24 * 7 } = params;

    if (!uri && !base64) {
      throw new Error('ไม่พบไฟล์รูปภาพสำหรับอัปโหลด');
    }

    // If caller already passed a persistent Supabase Storage HTTPS URL, keep it as-is
    if (
      uri &&
      /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\//i.test(uri)
    ) {
      return {
        bucket,
        path,
        url: uri,
        isSigned: uri.includes('/object/sign/'),
      };
    }

    const { bytes, detectedContentType } = await resolveBinaryPayload(uri, base64);
    if (!bytes || bytes.byteLength === 0) {
      throw new Error('ไฟล์รูปภาพมีขนาด 0 ไบต์ ไม่สามารถอัปโหลดได้');
    }
    if (bytes.byteLength > 10 * 1024 * 1024) {
      throw new Error('ขนาดรูปภาพเกิน 10 MB กรุณาเลือกรูปที่ขนาดเล็กลง');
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
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(cleanPath, expiresInSec);
      if (error || !data?.signedUrl) {
        throw new Error(`ไม่สามารถสร้างลิงก์ปลอดภัยสำหรับ ${bucket} ได้: ${error?.message || 'unknown'}`);
      }
      return data.signedUrl;
    }
    const { data } = supabase.storage.from(bucket).getPublicUrl(cleanPath);
    if (!data?.publicUrl) {
      throw new Error(`ไม่สามารถสร้าง URL สาธารณะสำหรับ ${bucket} ได้`);
    }
    return data.publicUrl;
  },

  /**
   * Resolves a stored private slip path or old public-path URL into a working signed URL.
   */
  async resolvePrivateSlipUrl(rawUrlOrPath: string, expiresInSec: number = 3600): Promise<string> {
    const val = (rawUrlOrPath || '').trim();
    if (!val) return '';
    if (val.startsWith('data:') || val.includes('/storage/v1/object/sign/')) {
      return val;
    }
    // Extract bucket-relative path if someone previously saved a /object/public/payment-slips/... URL
    const pubMarker = '/storage/v1/object/public/payment-slips/';
    const idx = val.indexOf(pubMarker);
    const relativePath =
      idx >= 0
        ? decodeURIComponent(val.slice(idx + pubMarker.length).split('?')[0])
        : !/^https?:\/\//i.test(val)
          ? val.replace(/^\/+/, '')
          : '';
    if (relativePath) {
      try {
        return await this.getSignedOrPublicUrl('payment-slips', relativePath, expiresInSec);
      } catch {
        return val;
      }
    }
    return val;
  },

  /**
   * Resolves a stored KYC / storefront / vehicle / passbook photo path or URL into a loadable URL.
   * - Filters out dead local `blob:` / `file:` URIs and non-image KYC hash tokens (`DMR-KYC-...`).
   * - Generates a fresh signed URL for private `kyc-documents` paths so Admins can always view them.
   */
  async resolveKycPhotoUrl(rawUrlOrPath: string | null | undefined, expiresInSec: number = 3600): Promise<string> {
    const val = (rawUrlOrPath || '').trim();
    if (!val) return '';
    // Dead local URIs or hash tokens cannot be rendered on another device (Admin)
    if (
      val.startsWith('blob:') ||
      val.startsWith('file:') ||
      val.startsWith('DMR-KYC-')
    ) {
      return '';
    }
    if (val.startsWith('data:')) {
      return val;
    }

    // Check if value references private `kyc-documents` bucket (raw path, old public URL, or signed URL)
    let kycRelativePath = '';
    const pubMarker = '/storage/v1/object/public/kyc-documents/';
    const signMarker = '/storage/v1/object/sign/kyc-documents/';
    const pubIdx = val.indexOf(pubMarker);
    const signIdx = val.indexOf(signMarker);

    if (pubIdx >= 0) {
      kycRelativePath = decodeURIComponent(val.slice(pubIdx + pubMarker.length).split('?')[0]);
    } else if (signIdx >= 0) {
      kycRelativePath = decodeURIComponent(val.slice(signIdx + signMarker.length).split('?')[0]);
    } else if (!/^https?:\/\//i.test(val)) {
      kycRelativePath = val.replace(/^\/+/, '');
    }

    if (kycRelativePath) {
      try {
        return await this.getSignedOrPublicUrl('kyc-documents', kycRelativePath, expiresInSec);
      } catch {
        // Fallback: if path was actually stored in menu-items public bucket
        if (kycRelativePath.includes('/storefront_')) {
          try {
            return await this.getSignedOrPublicUrl('menu-items', kycRelativePath, expiresInSec);
          } catch {
            return '';
          }
        }
        return '';
      }
    }

    return val;
  },

  // --- RLS-Compliant Bucket Helpers (Verified against live pg_policies) ---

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
    return this.uploadImageToBucket({ bucket: 'payment-slips', path, uri, base64 });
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
    return this.uploadImageToBucket({ bucket: 'payment-slips', path, uri, base64 });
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
    return this.uploadImageToBucket({ bucket: 'delivery-proofs', path, uri, base64 });
  },

  /**
   * Merchant menu or storefront image: `menu-items/<merchantUserId>/<prefix>_<ts>.<ext>`
   * Matches live RLS: folder[1] = fn_my_user_id()
   */
  async uploadMerchantMedia(
    merchantUserId: number,
    prefix: 'menu' | 'cover' | 'storefront',
    uri: string,
    base64?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const rand = Math.random().toString(36).substring(2, 8);
    const path = `${sanitizeSegment(merchantUserId)}/${prefix}_${Date.now()}_${rand}.${ext}`;
    return this.uploadImageToBucket({ bucket: 'menu-items', path, uri, base64 });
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
    return this.uploadImageToBucket({ bucket: 'kyc-documents', path, uri, base64 });
  },

  /**
   * User profile avatar: `avatars/<userId>/avatar_<ts>.<ext>`
   * Matches live RLS policy "Users upload own avatars": folder[1] = fn_my_user_id()
   */
  async uploadAvatar(
    userId: number,
    uri: string,
    base64?: string | null
  ): Promise<StorageUploadResult> {
    const ext = getExtensionFromContentType(base64?.includes('image/png') ? 'image/png' : 'image/jpeg');
    const path = `${sanitizeSegment(userId)}/avatar_${Date.now()}.${ext}`;
    return this.uploadImageToBucket({ bucket: 'avatars', path, uri, base64 });
  },
};
