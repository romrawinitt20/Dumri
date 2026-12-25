import { Platform } from 'react-native';

/**
 * Safely transitions from one React Native `<Modal>` to another on iOS (`UIKit`).
 *
 * On iOS, calling `setModalA(false)` and `setModalB(true)` in the same tick
 * attempts to present a new `UIViewController` while the previous modal controller
 * is still mid-dismissal (~350ms), causing UIKit to silently drop the presentation.
 */
export function switchModalSafely(
  closeCurrent: () => void,
  openNext: () => void,
  iosDelayMs = 380
): void {
  closeCurrent();
  if (Platform.OS === 'ios') {
    setTimeout(() => {
      openNext();
    }, iosDelayMs);
  } else {
    setTimeout(() => {
      openNext();
    }, 40);
  }
}
