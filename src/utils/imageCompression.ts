import { Platform } from 'react-native';

export type ImageCompressionPreset =
  | 'delivery_proof'
  | 'chat'
  | 'review'
  | 'menu'
  | 'banner'
  | 'vehicle'
  | 'slip'
  | 'kyc'
  | 'avatar';

export interface ImageCompressionPresetConfig {
  maxDimension: number;
  quality: number;
  maxUploadBytes: number;
}

export interface ImageUploadSpec {
  aspect: [number, number];
  recommendedSize: string;
  maxSizeLabel: string;
  label: string;
}

export const IMAGE_COMPRESSION_PRESETS: Record<
  ImageCompressionPreset,
  ImageCompressionPresetConfig
> = {
  delivery_proof: { maxDimension: 800, quality: 0.45, maxUploadBytes: 1572864 }, // 1.5 MB
  chat: { maxDimension: 800, quality: 0.45, maxUploadBytes: 1572864 }, // 1.5 MB
  review: { maxDimension: 600, quality: 0.4, maxUploadBytes: 524288 }, // 512 KB
  menu: { maxDimension: 800, quality: 0.58, maxUploadBytes: 2097152 }, // 2 MB
  banner: { maxDimension: 1200, quality: 0.58, maxUploadBytes: 2097152 }, // 2 MB
  vehicle: { maxDimension: 1024, quality: 0.55, maxUploadBytes: 2097152 }, // 2 MB
  slip: { maxDimension: 900, quality: 0.6, maxUploadBytes: 2097152 }, // 2 MB
  kyc: { maxDimension: 900, quality: 0.55, maxUploadBytes: 2097152 }, // 2 MB
  avatar: { maxDimension: 400, quality: 0.5, maxUploadBytes: 1048576 }, // 1 MB
};

/**
 * Grab / LINE MAN standard recommended specs shown directly on upload screens.
 */
export const IMAGE_UPLOAD_SPECS: Record<'avatar' | 'banner' | 'menu' | 'vehicle' | 'kyc', ImageUploadSpec> = {
  avatar: {
    aspect: [1, 1],
    recommendedSize: '600×600 px',
    maxSizeLabel: '≤ 1 MB',
    label: 'สัดส่วน 1:1 • แนะนำ 600×600 px (บีบอัดอัตโนมัติ ≤ 1 MB)',
  },
  banner: {
    aspect: [16, 9],
    recommendedSize: '1200×675 px',
    maxSizeLabel: '≤ 2 MB',
    label: 'สัดส่วน 16:9 • แนะนำ 1200×675 px (บีบอัดอัตโนมัติ ≤ 2 MB)',
  },
  menu: {
    aspect: [1, 1],
    recommendedSize: '800×800 px',
    maxSizeLabel: '≤ 2 MB',
    label: 'สัดส่วน 1:1 • แนะนำ 800×800 px (บีบอัดอัตโนมัติ ≤ 2 MB)',
  },
  vehicle: {
    aspect: [4, 3],
    recommendedSize: '1024×768 px',
    maxSizeLabel: '≤ 2 MB',
    label: 'สัดส่วน 4:3 • แนะนำ 1024×768 px (บีบอัดอัตโนมัติ ≤ 2 MB)',
  },
  kyc: {
    aspect: [4, 3],
    recommendedSize: '1024×768 px',
    maxSizeLabel: '≤ 2 MB',
    label: 'สัดส่วน 4:3 • แนะนำ 1024×768 px (บีบอัดอัตโนมัติ ≤ 2 MB)',
  },
};

export function getCompressionPresetConfig(
  preset?: ImageCompressionPreset
): ImageCompressionPresetConfig {
  if (!preset) {
    return { maxDimension: 800, quality: 0.55, maxUploadBytes: 2097152 };
  }
  return IMAGE_COMPRESSION_PRESETS[preset] || IMAGE_COMPRESSION_PRESETS.menu;
}

/**
 * Generates compact Thai or Latin initials for customer avatars (no avatar file stored).
 */
export function getNameInitials(fullName?: string | null): string {
  const clean = String(fullName || '').trim();
  if (!clean) return 'D';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && /^[A-Za-z]/.test(parts[0]) && /^[A-Za-z]/.test(parts[1])) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  // Thai leading vowels (เ แ โ ใ ไ) combine awkwardly when isolated; pick first non-leading-vowel consonant if available
  const firstWord = parts[0];
  if (/^[เแโใไ]/.test(firstWord) && firstWord.length >= 2) {
    return firstWord.slice(0, 2);
  }
  const chars = Array.from(firstWord);
  if (chars.length === 0) return 'D';
  return /^[A-Za-z]$/.test(chars[0]) ? chars[0].toUpperCase() : chars[0];
}

function compressOnWeb(
  uri: string,
  base64: string | null | undefined,
  cfg: ImageCompressionPresetConfig
): Promise<{ uri: string; base64?: string | null; contentType?: string } | null> {
  return new Promise((resolve) => {
    try {
      if (typeof document === 'undefined' || typeof Image === 'undefined') {
        resolve(null);
        return;
      }
      const src =
        base64 && base64.trim().length > 0
          ? base64.startsWith('data:')
            ? base64
            : `data:image/jpeg;base64,${base64}`
          : uri;
      if (!src) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width || 0;
          const origH = img.naturalHeight || img.height || 0;
          if (!origW || !origH) {
            resolve(null);
            return;
          }
          const scale = Math.min(1, cfg.maxDimension / Math.max(origW, origH));
          const targetW = Math.max(1, Math.round(origW * scale));
          const targetH = Math.max(1, Math.round(origH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          let q = cfg.quality;
          let dataUrl = canvas.toDataURL('image/jpeg', q);
          let pureBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          // Step down JPEG quality cleanly if still above bucket max byte cap (floor at 0.35)
          while (Math.ceil((pureBase64.length * 3) / 4) > cfg.maxUploadBytes && q > 0.35) {
            q = Math.max(0.35, Number((q - 0.08).toFixed(2)));
            dataUrl = canvas.toDataURL('image/jpeg', q);
            pureBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          }
          resolve({
            uri: dataUrl,
            base64: pureBase64,
            contentType: 'image/jpeg',
          });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    } catch {
      resolve(null);
    }
  });
}

function tryOptionalNativeManipulator(): any | null {
  try {
    // Dynamic lookup avoids Metro static resolution failures on OTA builds without expo-image-manipulator
    const g: any = typeof globalThis !== 'undefined' ? globalThis : {};
    if (g?.__DUMRI_IMAGE_MANIPULATOR__) {
      return g.__DUMRI_IMAGE_MANIPULATOR__;
    }
    const expoCore: any = g?.expo?.modules?.ExpoImageManipulator;
    if (expoCore && typeof expoCore.manipulateAsync === 'function') {
      return expoCore;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * OTA-safe image compression helper.
 * - On Web: resizes proportionally via HTML canvas and encodes JPEG at preset quality.
 * - On Native: uses optional expo-image-manipulator runtime hook if present in a future build,
 *   otherwise gracefully returns the original picker-compressed asset without breaking current OTA builds.
 */
export async function compressImageIfPossible(params: {
  uri: string;
  base64?: string | null;
  preset?: ImageCompressionPreset;
}): Promise<{ uri: string; base64?: string | null; contentType?: string }> {
  const { uri, base64, preset } = params;
  const cfg = getCompressionPresetConfig(preset);

  if (!uri || /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\//i.test(uri)) {
    return { uri, base64 };
  }

  if (Platform.OS === 'web') {
    const compressed = await compressOnWeb(uri, base64, cfg);
    if (compressed) {
      return compressed;
    }
    return { uri, base64 };
  }

  try {
    const manipulator = tryOptionalNativeManipulator();
    if (manipulator && typeof manipulator.manipulateAsync === 'function') {
      const result = await manipulator.manipulateAsync(
        uri,
        [{ resize: { width: cfg.maxDimension } }],
        {
          compress: cfg.quality,
          format: manipulator?.SaveFormat?.JPEG ?? 'jpeg',
          base64: Boolean(base64),
        }
      );
      if (result?.uri) {
        return {
          uri: result.uri,
          base64: result.base64 ?? base64,
          contentType: 'image/jpeg',
        };
      }
    }
  } catch {
    // Graceful fallback to original picker-compressed asset
  }

  return { uri, base64 };
}
