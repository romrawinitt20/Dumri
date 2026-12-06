import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export interface OrderChatMessage {
  id: string;
  order_id: number;
  sender: 'customer' | 'rider' | 'system';
  sender_name: string;
  text: string;
  created_at: string;
  time_label: string;
  read: boolean;
}

const STORAGE_KEY_PREFIX = 'dumri_order_chat_v2_';
const chatListeners = new Map<number, Set<(msgs: OrderChatMessage[]) => void>>();
const globalChatListeners = new Set<() => void>();

function formatTime(isoDate: string): string {
  try {
    const d = new Date(isoDate);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  } catch {
    return 'เมื่อสักครู่';
  }
}

export const OrderChatService = {
  getStorageKey(orderId: number): string {
    return `${STORAGE_KEY_PREFIX}${orderId}`;
  },

  async getMessages(orderId: number, _orderContext?: {
    orderNo?: string;
    orderType?: string;
    shopName?: string;
    riderName?: string;
  }): Promise<OrderChatMessage[]> {
    try {
      const raw = await AsyncStorage.getItem(this.getStorageKey(orderId));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}

    return [];
  },

  async sendMessage(
    orderId: number,
    text: string,
    sender: 'customer' | 'rider',
    senderName: string,
    orderContext?: {
      orderNo?: string;
      orderType?: string;
      shopName?: string;
      riderName?: string;
    }
  ): Promise<OrderChatMessage> {
    const current = await this.getMessages(orderId, orderContext);
    const now = new Date();
    const newMsg: OrderChatMessage = {
      id: `msg_${orderId}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      order_id: orderId,
      sender,
      sender_name: senderName,
      text: text.trim(),
      created_at: now.toISOString(),
      time_label: formatTime(now.toISOString()),
      read: sender === 'customer',
    };

    const next = [...current, newMsg];
    await AsyncStorage.setItem(this.getStorageKey(orderId), JSON.stringify(next));
    this.notify(orderId, next);

    return newMsg;
  },

  async hasAnyUnreadForCustomer(orderIds: number[]): Promise<boolean> {
    for (const id of orderIds) {
      try {
        const raw = await AsyncStorage.getItem(this.getStorageKey(id));
        if (raw) {
          const list: OrderChatMessage[] = JSON.parse(raw);
          if (list.some((m) => (m.sender === 'rider' || m.sender === 'system') && !m.read)) {
            return true;
          }
        }
      } catch {}
    }
    return false;
  },

  subscribe(orderId: number, callback: (msgs: OrderChatMessage[]) => void): () => void {
    if (!chatListeners.has(orderId)) {
      chatListeners.set(orderId, new Set());
    }
    chatListeners.get(orderId)!.add(callback);

    return () => {
      chatListeners.get(orderId)?.delete(callback);
    };
  },

  subscribeGlobal(callback: () => void): () => void {
    globalChatListeners.add(callback);
    return () => {
      globalChatListeners.delete(callback);
    };
  },

  notify(orderId: number, msgs: OrderChatMessage[]) {
    const listeners = chatListeners.get(orderId);
    if (listeners) {
      listeners.forEach((fn) => {
        try {
          fn(msgs);
        } catch {}
      });
    }
    globalChatListeners.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  },
};
