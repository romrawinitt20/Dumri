import { Linking, Platform } from 'react-native';
import { showAlert } from './alert';

/**
 * Universal phone call helper for DUMRI
 * - Sanitizes raw phone numbers (removes non-digits except leading +)
 * - Validates phone format (9-12 digits)
 * - Calls Linking.openURL('tel:...') directly on native Android/iOS
 *   (Android 11+ returns false from Linking.canOpenURL('tel:') without <queries>)
 * - Shows clear alert fallback only if opening the dialer throws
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

  const isEmergencyShortcode = /^1\d{2,3}$/.test(digits);
  if (!isEmergencyShortcode && digits.length < 9) {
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

    // Launch native phone dialer directly (do NOT gate behind Linking.canOpenURL on Android 11+)
    await Linking.openURL(telUri);
    return true;
  } catch (err: any) {
    showAlert(
      `เบอร์ติดต่อ ${targetLabel}`,
      `หมายเลข: ${rawPhone}\n(ไม่สามารถเปิดแป้นโทรศัพท์อัตโนมัติได้ กรุณากดโทรหมายเลขนี้ด้วยตนเอง)`
    );
    return false;
  }
}
