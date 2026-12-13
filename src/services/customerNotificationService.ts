import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { playWebAudioChime } from './orderVoiceAlertService';
import { getExpoSpeechThaiLanguage } from '../utils/speechLocale';

export type CustomerNotificationType =
  | 'merchant_accepted'
  | 'rider_assigned'
  | 'rider_approaching'
  | 'delivered';

export interface CustomerToastPayload {
  id: string;
  type: CustomerNotificationType;
  title: string;
  message: string;
  orderId?: number;
  orderNo?: string;
  timestamp: string;
}

type ToastListener = (toast: CustomerToastPayload) => void;
const toastListeners = new Set<ToastListener>();

export class CustomerNotificationService {
  /**
   * Subscribe to customer notification toast events
   */
  static subscribe(listener: ToastListener): () => void {
    toastListeners.add(listener);
    return () => {
      toastListeners.delete(listener);
    };
  }

  /**
   * Play speech or audio chime for customer events
   */
  static playAlertSound(type: CustomerNotificationType, customText?: string): void {
    // 1. Play musical chime
    try {
      playWebAudioChime();
    } catch {}

    // 2. Play polite Thai speech alert
    let spokenText = customText;
    if (!spokenText) {
      switch (type) {
        case 'merchant_accepted':
          spokenText = 'ร้านค้ารับออเดอร์แล้วครับ กำลังปรุงอาหารสดใหม่';
          break;
        case 'rider_assigned':
          spokenText = 'คนขับรับออเดอร์แล้วครับ กำลังเดินทางไปรับอาหาร';
          break;
        case 'rider_approaching':
          spokenText = 'ไรเดอร์ใกล้ถึงแล้วครับ อีกประมาณ 2 นาทีจะถึงจุดส่งของคุณ';
          break;
        case 'delivered':
          spokenText = 'จัดส่งอาหารสำเร็จแล้วครับ ขอให้อร่อยกับมื้ออาหารนะครับ';
          break;
      }
    }

    try {
      if (spokenText) {
        Speech.stop();
        Speech.speak(spokenText, {
          language: getExpoSpeechThaiLanguage(Platform.OS),
          pitch: 1.05,
          rate: 1.0,
        });
      }
    } catch (err) {
      console.warn('Speech alert warning:', err);
    }
  }

  /**
   * Dispatch notification toast & sound
   */
  static notify(
    type: CustomerNotificationType,
    order: { id?: number; order_no?: string; shop_name?: string }
  ): void {
    let title = '';
    let message = '';

    const orderRef = order.order_no || `#${order.id || ''}`;
    const shop = order.shop_name || 'ร้านค้า';

    switch (type) {
      case 'merchant_accepted':
        title = '👨‍🍳 ร้านค้ารับออเดอร์แล้ว!';
        message = `${shop} ยืนยันรับออเดอร์ ${orderRef} และกำลังเริ่มปรุงอาหารสดใหม่`;
        break;
      case 'rider_assigned':
        title = '🛵 คนขับรับออเดอร์แล้ว!';
        message = `ไรเดอร์รับงานออเดอร์ ${orderRef} แล้ว กำลังเดินทางไปร้านและเตรียมนำส่ง`;
        break;
      case 'rider_approaching':
        title = '⏰ ไรเดอร์ใกล้ถึงแล้ว! (อีก 2 นาที)';
        message = `ไรเดอร์กำลังจะถึงจุดส่งอาหาร ${orderRef} ในอีกประมาณ 2 นาที โปรดเตรียมตัวรับอาหาร`;
        break;
      case 'delivered':
        title = '🎉 จัดส่งอาหารสำเร็จ!';
        message = `ออเดอร์ ${orderRef} จัดส่งถึงมือเรียบร้อยแล้ว ขอให้อร่อยกับมื้อนี้ครับ`;
        break;
    }

    const payload: CustomerToastPayload = {
      id: `${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type,
      title,
      message,
      orderId: order.id,
      orderNo: order.order_no,
      timestamp: new Date().toISOString(),
    };

    // Play sound & voice
    this.playAlertSound(type);

    // Notify in-memory listeners
    toastListeners.forEach((fn) => {
      try {
        fn(payload);
      } catch {}
    });

    // Dispatch global web event for cross-tab / cross-window listeners
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('dumri_customer_toast', { detail: payload })
      );
    }
  }
}
