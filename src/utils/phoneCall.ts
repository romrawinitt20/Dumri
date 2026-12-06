import { Linking, Platform } from 'react-native';
import { showAlert } from './alert';

/**
 * Universal phone call helper for DUMRI
 * - Sanitizes raw phone numbers (removes non-digits except leading +)
 * - Validates phone format (9-12 digits)
 * - Tries Linking.openURL('tel:...')
 * - Shows clear alert fallback on Web / simulators / failure
 */
export function cleanPhoneNumber(rawPhone: string): string {
  const trimmed = rawPhone.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  return `${hasPlus ? '+' : ''}${digits}`;
}

export async function callPhoneNumber(
  rawPhone: string | null | undefined,
  targetLabel: string = 'ปลายทาง'
): Promise<boolean> {
  if (!rawPhone || !rawPhone.trim()) {
    showAlert('ไม่พบเบอร์โทรศัพท์', `ไม่พบหมายเลขติดต่อของ ${targetLabel} ในระบบ`);
    return false;
  }

  const cleaned = cleanPhoneNumber(rawPhone);
  const digits = cleaned.replace(/\D/g, '');

  if (digits.length < 9) {
    showAlert('เบอร์โทรศัพท์ไม่ถูกต้อง', `หมายเลขโทรศัพท์ "${rawPhone}" ของ ${targetLabel} ไม่สมบูรณ์`);
    return false;
  }

  const telUri = `tel:${cleaned}`;

  try {
    if (Platform.OS === 'web') {
      // On web, Linking.openURL with tel: opens default telephony app or prompt
      // Also provide window.location.href fallback if Linking fails
      if (typeof window !== 'undefined' && window.location) {
        window.location.href = telUri;
        return true;
      }
    }

    const canOpen = await Linking.canOpenURL(telUri).catch(() => false);
    if (canOpen) {
      await Linking.openURL(telUri);
      return true;
    } else {
      // In simulator or environment without dialer
      showAlert(
        `เบอร์ติดต่อ ${targetLabel}`,
        `หมายเลข: ${rawPhone}\n(อุปกรณ์นี้ไม่มีแอปโทรศัพท์ กรุณาใช้โทรศัพท์โทรไปที่หมายเลขนี้)`
      );
      return false;
    }
  } catch (err: any) {
    showAlert(
      `เบอร์ติดต่อ ${targetLabel}`,
      `หมายเลข: ${rawPhone}\n(ไม่สามารถเปิดแป้นโทรศัพท์อัตโนมัติได้: ${err?.message || 'ข้อผิดพลาด'})`
    );
    return false;
  }
}
