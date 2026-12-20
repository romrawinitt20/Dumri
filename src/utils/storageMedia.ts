/**
 * Pure binary MIME detection and Thai error formatting helpers for Supabase Storage uploads.
 * Works identically on Web, React Native (Hermes), and Node.js.
 */

export function detectImageMimeFromBytes(
  bytes: Uint8Array,
  fallbackMime: string = 'image/jpeg'
): string {
  if (bytes && bytes.byteLength >= 4) {
    // PNG: 89 50 4E 47
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return 'image/png';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // GIF: 47 49 46 38
    if (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    ) {
      return 'image/gif';
    }
    // PDF: 25 50 44 46 (%PDF)
    if (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46
    ) {
      return 'application/pdf';
    }
    // WebP: RIFF....WEBP
    if (
      bytes.byteLength >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }

  const normalized = String(fallbackMime || '').trim().toLowerCase();
  if (normalized.startsWith('image/') || normalized === 'application/pdf') {
    return normalized;
  }
  return 'image/jpeg';
}

export function getExtensionForImageMime(contentType: string): string {
  const mime = String(contentType || '').trim().toLowerCase();
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('pdf')) return 'pdf';
  return 'jpg';
}

export function replacePathExtension(path: string, ext: string): string {
  const cleanExt = String(ext || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
  if (/\.[a-z0-9]{2,5}$/i.test(path)) {
    return path.replace(/\.[a-z0-9]{2,5}$/i, `.${cleanExt}`);
  }
  return `${path}.${cleanExt}`;
}

export function extractStorageObjectPath(
  bucket: string,
  rawUrlOrPath: string | null | undefined
): string | null {
  const val = String(rawUrlOrPath || '').trim();
  if (!val || !bucket) return null;
  if (
    val.startsWith('data:') ||
    val.startsWith('blob:') ||
    val.startsWith('file:') ||
    val.startsWith('DMR-KYC-')
  ) {
    return null;
  }
  const pubMarker = `/storage/v1/object/public/${bucket}/`;
  const signMarker = `/storage/v1/object/sign/${bucket}/`;
  let rel = '';
  const pubIdx = val.indexOf(pubMarker);
  const signIdx = val.indexOf(signMarker);
  if (pubIdx >= 0) {
    rel = decodeURIComponent(val.slice(pubIdx + pubMarker.length).split('?')[0]);
  } else if (signIdx >= 0) {
    rel = decodeURIComponent(val.slice(signIdx + signMarker.length).split('?')[0]);
  } else if (/^https?:\/\//i.test(val)) {
    return null;
  } else {
    rel = val.split('?')[0];
  }
  rel = rel.replace(/^\/+/, '');
  if (!rel || rel.includes('..')) return null;
  return rel;
}

export function formatStorageUploadError(
  bucket: string,
  rawMessage: string,
  context: { hasSession: boolean }
): string {
  const msg = String(rawMessage || '').trim();
  if (!context.hasSession) {
    return 'เซสชันยืนยันตัวตนไม่สมบูรณ์หรือหมดอายุ กรุณาเข้าสู่ระบบด้วยบัญชีจริงอีกครั้งก่อนอัปโหลดรูปภาพ';
  }
  if (/row-level security|violates row-level security|permission denied|unauthorized/i.test(msg)) {
    return `บัญชีที่เข้าสู่ระบบอยู่ตอนนี้ไม่มีสิทธิ์อัปโหลดไปยัง ${bucket} (หากสลับบัญชีทดสอบ กรุณาเข้าสู่ระบบด้วยบัญชี Super Admin หรือบัญชีเจ้าของร้านนี้โดยตรง)`;
  }
  if (/mime type|not supported/i.test(msg)) {
    return 'ชนิดไฟล์รูปภาพไม่รองรับ กรุณาเลือกรูปแบบ JPG, PNG หรือ WebP';
  }
  if (/exceeded|maximum allowed size|payload too large|413/i.test(msg)) {
    return 'ขนาดรูปภาพเกินขีดจำกัดของระบบ กรุณาเลือกรูปที่ขนาดเล็กลง';
  }
  return `อัปโหลดรูปภาพไปยัง ${bucket} ไม่สำเร็จ: ${msg || 'กรุณาลองใหม่อีกครั้ง'}`;
}
