import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { computeSlipFingerprint } from '../services/platformSecurityGuard';
import { showAlert } from './alert';

export interface PickedSlipAsset {
  uri: string;
  base64: string | null;
  ext: 'png' | 'jpg' | 'webp';
}

export interface PreparedSlipPayload {
  slipContentHash: string;
  base64: string | null;
  ext: 'png' | 'jpg' | 'webp';
}

function detectSlipExtension(uri: string, mimeType?: string | null): 'png' | 'jpg' | 'webp' {
  const lowerMime = String(mimeType || '').toLowerCase();
  const lowerUri = String(uri || '').toLowerCase();
  if (lowerMime.includes('png') || lowerUri.endsWith('.png') || lowerUri.startsWith('data:image/png')) {
    return 'png';
  }
  if (lowerMime.includes('webp') || lowerUri.endsWith('.webp') || lowerUri.startsWith('data:image/webp')) {
    return 'webp';
  }
  return 'jpg';
}

function bytesToBase64(bytes: Uint8Array): string | null {
  if (typeof btoa !== 'function') return null;
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode(...Array.from(slice));
  }
  return btoa(binary);
}

function hashBytesFnv1a(bytes: Uint8Array): string {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(bytes.length / 2048));
  for (let i = 0; i < bytes.length; i += step) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `bytes:${h.toString(16)}:${bytes.length}`;
}

/**
 * Picks a bank transfer slip image WITHOUT cropping (`allowsEditing: false`)
 * so the Bank of Thailand Mini-QR in the bottom-right corner is never clipped.
 */
export async function pickSlipImageAsset(): Promise<PickedSlipAsset | null> {
  if (Platform.OS !== 'web') {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      showAlert('แจ้งเตือนสิทธิ์รูปภาพ', 'กรุณาอนุญาตการเข้าถึงอัลบั้มภาพเพื่อแนบสลิปโอนเงิน');
      return null;
    }
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 0.9,
    base64: true,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const asset = result.assets[0];
  return {
    uri: asset.uri,
    base64: asset.base64 ? asset.base64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '') : null,
    ext: detectSlipExtension(asset.uri, asset.mimeType),
  };
}

/**
 * Computes deterministic byte content hash (anti-duplicate) and ensures clean base64 image bytes
 * for real-time SlipOK bank verification across Web, Android, and iOS.
 */
export async function prepareSlipPayload(
  uri: string,
  preloadedBase64?: string | null
): Promise<PreparedSlipPayload> {
  const ext = detectSlipExtension(uri);
  let slipContentHash = computeSlipFingerprint(uri);
  let finalBase64 = preloadedBase64
    ? preloadedBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '').trim()
    : null;

  try {
    const resp = await fetch(uri);
    const buf = await resp.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length > 0) {
      slipContentHash = hashBytesFnv1a(bytes);
      if (!finalBase64 && bytes.length <= 5.5 * 1024 * 1024) {
        finalBase64 = bytesToBase64(bytes);
      }
    }
  } catch {
    if (finalBase64 && finalBase64.length > 32) {
      slipContentHash = computeSlipFingerprint(`${finalBase64.slice(0, 512)}:${finalBase64.length}:${finalBase64.slice(-256)}`);
    }
  }

  return {
    slipContentHash,
    base64: finalBase64,
    ext,
  };
}
