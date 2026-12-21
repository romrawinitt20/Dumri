import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';

export type OrderChatSenderRole = 'customer' | 'rider' | 'merchant' | 'system';

export interface OrderChatMessage {
  id: string;
  order_id: number;
  sender_user_id?: number | null;
  sender: OrderChatSenderRole;
  sender_name: string;
  text: string;
  image_url?: string | null;
  created_at: string;
  time_label: string;
  read: boolean;
}

const STORAGE_KEY_PREFIX = 'dumri_order_chat_v2_';
const chatListeners = new Map<number, Set<(msgs: OrderChatMessage[]) => void>>();
const globalChatListeners = new Set<() => void>();
const realtimeChannels = new Map<number, any>();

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

function mapDbRow(row: any): OrderChatMessage {
  const createdAt = String(row.created_at || new Date().toISOString());
  const roleRaw = String(row.sender_role || 'system');
  const sender: OrderChatSenderRole =
    roleRaw === 'customer' || roleRaw === 'rider' || roleRaw === 'merchant' || roleRaw === 'system'
      ? roleRaw
      : 'system';
  return {
    id: String(row.id),
    order_id: Number(row.order_id),
    sender_user_id: row.sender_user_id ? Number(row.sender_user_id) : null,
    sender,
    sender_name: String(row.sender_name || sender),
    text: String(row.message || ''),
    image_url: row.image_url ? String(row.image_url) : null,
    created_at: createdAt,
    time_label: formatTime(createdAt),
    read: Boolean(row.is_read),
  };
}

function isNetworkErrorMessage(msg: string): boolean {
  return /failed to fetch|network|fetch failed|timeout/i.test(msg);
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
    const safeOrderId = Number(orderId);
    if (!Number.isFinite(safeOrderId) || safeOrderId <= 0) return [];

    try {
      const { data, error } = await supabase
        .from('order_chat_messages')
        .select('id, order_id, sender_user_id, sender_role, sender_name, message, image_url, is_read, created_at')
        .eq('order_id', safeOrderId)
        .order('created_at', { ascending: false })
        .limit(150);

      if (!error && Array.isArray(data)) {
        const mapped = data.reverse().map(mapDbRow);
        await AsyncStorage.setItem(this.getStorageKey(safeOrderId), JSON.stringify(mapped)).catch(() => {});
        return mapped;
      }
      if (error && !isNetworkErrorMessage(error.message || '')) {
        return [];
      }
    } catch {}

    try {
      const raw = await AsyncStorage.getItem(this.getStorageKey(safeOrderId));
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
    sender: 'customer' | 'rider' | 'merchant',
    senderName: string,
    orderContext?: {
      orderNo?: string;
      orderType?: string;
      shopName?: string;
      riderName?: string;
      imageUrl?: string | null;
      senderUserId?: number | null;
    }
  ): Promise<OrderChatMessage> {
    const safeOrderId = Number(orderId);
    const cleanText = String(text || '').trim();
    const imageUrl = orderContext?.imageUrl ? String(orderContext.imageUrl).trim() : null;
    if (!Number.isFinite(safeOrderId) || safeOrderId <= 0) {
      throw new Error('รหัสคำสั่งซื้อไม่ถูกต้อง');
    }
    if (!cleanText && !imageUrl) {
      throw new Error('กรุณาพิมพ์ข้อความหรือแนบรูปภาพก่อนส่ง');
    }

    let senderUserId = orderContext?.senderUserId ? Number(orderContext.senderUserId) : 0;
    if (!senderUserId) {
      const { data: authData } = await supabase.auth.getUser();
      const authUid = authData?.user?.id;
      if (!authUid) {
        throw new Error('กรุณาเข้าสู่ระบบก่อนส่งข้อความแชท');
      }
      const { data: userRow, error: uErr } = await supabase
        .from('users')
        .select('id')
        .eq('auth_uid', authUid)
        .maybeSingle();
      if (uErr || !userRow?.id) {
        throw new Error('ไม่พบข้อมูลบัญชีผู้ส่งข้อความ');
      }
      senderUserId = Number(userRow.id);
    }

    const { data: inserted, error: insErr } = await supabase
      .from('order_chat_messages')
      .insert({
        order_id: safeOrderId,
        sender_user_id: senderUserId,
        sender_role: sender,
        sender_name: String(senderName || sender).slice(0, 120),
        message: cleanText,
        image_url: imageUrl,
        is_read: false,
      })
      .select('id, order_id, sender_user_id, sender_role, sender_name, message, image_url, is_read, created_at')
      .single();

    if (insErr || !inserted) {
      throw new Error(insErr?.message || 'ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }

    const newMsg = mapDbRow(inserted);
    const current = await this.getMessages(safeOrderId, orderContext);
    const merged = current.some((m) => m.id === newMsg.id) ? current : [...current, newMsg];
    await AsyncStorage.setItem(this.getStorageKey(safeOrderId), JSON.stringify(merged)).catch(() => {});
    this.notify(safeOrderId, merged);

    return newMsg;
  },

  async markAsRead(orderId: number, readerRole: 'customer' | 'rider' | 'merchant'): Promise<void> {
    const safeOrderId = Number(orderId);
    if (!Number.isFinite(safeOrderId) || safeOrderId <= 0) return;
    try {
      // Check cached messages first; avoid pointless UPDATE + notify storms when 0 unread exist
      let cachedList: OrderChatMessage[] | null = null;
      let hadLocalUnread = false;
      const raw = await AsyncStorage.getItem(this.getStorageKey(safeOrderId));
      if (raw) {
        const list: OrderChatMessage[] = JSON.parse(raw);
        if (Array.isArray(list)) {
          cachedList = list;
          hadLocalUnread = list.some((m) => m.sender !== readerRole && !m.read);
        }
      }

      const { data: updatedRows, error: updErr } = await supabase
        .from('order_chat_messages')
        .update({ is_read: true })
        .eq('order_id', safeOrderId)
        .neq('sender_role', readerRole)
        .eq('is_read', false)
        .select('id');

      const dbUpdatedCount = !updErr && Array.isArray(updatedRows) ? updatedRows.length : 0;
      if (dbUpdatedCount === 0 && !hadLocalUnread) {
        return;
      }

      let notified = false;
      if (cachedList) {
        const updated = cachedList.map((m) => (m.sender !== readerRole ? { ...m, read: true } : m));
        await AsyncStorage.setItem(this.getStorageKey(safeOrderId), JSON.stringify(updated)).catch(() => {});
        this.notify(safeOrderId, updated);
        notified = true;
      }
      if (!notified) {
        globalChatListeners.forEach((fn) => {
          try {
            fn();
          } catch {}
        });
      }
    } catch {}
  },

  async getUnreadCountForRole(
    orderIds: number[],
    readerRole: 'customer' | 'rider' | 'merchant'
  ): Promise<number> {
    const validIds = orderIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (validIds.length === 0) return 0;
    try {
      const { count, error } = await supabase
        .from('order_chat_messages')
        .select('id', { count: 'exact', head: true })
        .in('order_id', validIds)
        .neq('sender_role', readerRole)
        .eq('is_read', false);
      if (!error) return Number(count || 0);
    } catch {}

    let total = 0;
    for (const id of validIds) {
      try {
        const raw = await AsyncStorage.getItem(this.getStorageKey(id));
        if (raw) {
          const list: OrderChatMessage[] = JSON.parse(raw);
          total += list.filter((m) => m.sender !== readerRole && !m.read).length;
        }
      } catch {}
    }
    return total;
  },

  async hasAnyUnreadForCustomer(orderIds: number[]): Promise<boolean> {
    const count = await this.getUnreadCountForRole(orderIds, 'customer');
    return count > 0;
  },

  subscribe(orderId: number, callback: (msgs: OrderChatMessage[]) => void): () => void {
    const safeOrderId = Number(orderId);
    if (!chatListeners.has(safeOrderId)) {
      chatListeners.set(safeOrderId, new Set());
    }
    chatListeners.get(safeOrderId)!.add(callback);

    if (!realtimeChannels.has(safeOrderId) && Number.isFinite(safeOrderId) && safeOrderId > 0) {
      try {
        const channel = supabase
          .channel(`order_chat_${safeOrderId}_${Date.now()}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'order_chat_messages',
              filter: `order_id=eq.${safeOrderId}`,
            },
            async () => {
              const latest = await this.getMessages(safeOrderId);
              this.notify(safeOrderId, latest);
            }
          )
          .subscribe((status) => {
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              if (realtimeChannels.get(safeOrderId) === channel) {
                realtimeChannels.delete(safeOrderId);
                try {
                  supabase.removeChannel(channel);
                } catch {}
              }
            }
          });
        realtimeChannels.set(safeOrderId, channel);
      } catch {}
    }

    return () => {
      const set = chatListeners.get(safeOrderId);
      set?.delete(callback);
      if (!set || set.size === 0) {
        chatListeners.delete(safeOrderId);
        const ch = realtimeChannels.get(safeOrderId);
        if (ch) {
          realtimeChannels.delete(safeOrderId);
          try {
            supabase.removeChannel(ch);
          } catch {}
        }
      }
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
