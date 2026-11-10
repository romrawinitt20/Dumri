import { Alert as RNAlert, Platform } from 'react-native';

export type AlertButton = {
  text?: string;
  onPress?: () => void;
  style?: 'default' | 'cancel' | 'destructive';
};

/**
 * Cross-platform Alert helper that works reliably on both Native and Web.
 * On Web, React Native Web's Alert.alert is an empty no-op.
 * This helper uses window.alert / window.confirm and properly executes callbacks.
 */
export function showAlert(
  title: string,
  message?: string,
  buttons?: AlertButton[]
): void {
  const fullMessage = title + (message ? `\n\n${message}` : '');

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    // If there is a cancel button, use window.confirm
    const cancelBtn = buttons?.find((b) => b.style === 'cancel');
    const okBtn = buttons?.find((b) => b.style !== 'cancel') || buttons?.[0];

    if (cancelBtn) {
      const confirmed = window.confirm(fullMessage);
      if (confirmed && okBtn?.onPress) {
        okBtn.onPress();
      } else if (!confirmed && cancelBtn?.onPress) {
        cancelBtn.onPress();
      }
      return;
    }

    // Default single or OK button
    window.alert(fullMessage);
    if (okBtn?.onPress) {
      okBtn.onPress();
    }
    return;
  }

  // Native iOS / Android
  RNAlert.alert(title, message, buttons);
}
