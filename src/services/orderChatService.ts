import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';

export type OrderChatSenderRole = 'customer' | 'rider' | 'merchant' | 'system';
export type OrderChatChannel = 'customer_rider' | 'customer_merchant' | 'rider_merchant';

export interface OrderChatMessage {
  id: string;
  order_id: number;
  chat_channel: OrderChatChannel;
  sender_user_id?: number | null;
  sender: OrderChatSenderRole;
  sender_name: string;
  text: string;
  image_url?: string | null;
  created_at: string;
  time_label: string;
  read: boolean;
}

export function resolveOrderChatChannel(
  senderRole: 'customer' | 'rider' | 'merchant',
  targetRole?: string | null
): OrderChatChannel {
  const t = String(targetRole || '').trim().toLowerCase();
  if (senderRole === 'customer') {
    if (t === 'merchant' || t === 'shop' || t === 'store') return 'customer_merchant';
    return 'customer_rider';
  }
  if (senderRole === 'merchant') {
    if (t === 'rider' || t === 'driver') return 'rider_merchant';
    return 'customer_merchant';
  }
  // senderRole === 'rider'
  if (t === 'merchant' || t === 'shop' || t === 'store') return 'rider_merchant';
  return 'customer_rider';
}

export function getChannelsForRole(
  role: 'customer' | 'rider' | 'merchant'
): OrderChatChannel[] {
  if (role === 'customer') return ['customer_rider', 'customer_merchant'];
  if (role === 'merchant') return ['customer_merchant', 'rider_merchant'];
  return ['customer_rider', 'rider_merchant'];
}

export function resolveCanonicalBundleRiderChatOrderId(
  fallbackOrderId: number,
  bundleStops?: ReadonlyArray<{
    id?: number | string | null;
    status?: string | null;
    bundle_sequence?: number | string | null;
  }> | null
): number {
  if (Array.isArray(bundleStops) && bundleStops.length >= 2) {
    const sorted = [...bundleStops].sort(
      (a, b) =>
        Number(a?.bundle_sequence ?? 1) - Number(b?.bundle_sequence ?? 1) ||
        Number(a?.id ?? 0) - Number(b?.id ?? 0)
    );
    const activeStop = sorted.find((s) => {
      const idNum = Number(s?.id);
      const st = String(s?.status || '').trim().toLowerCase();
      return Number.isFinite(idNum) && idNum > 0 && st !== 'cancelled' && st !== 'merchant_rejected';
    });
    if (activeStop) return Number(activeStop.id);

    const firstPositive = sorted.find((s) => {
      const idNum = Number(s?.id);
      return Number.isFinite(idNum) && idNum > 0;
    });
    if (firstPositive) return Number(firstPositive.id);
  }
  return fallbackOrderId;
}

function normalizeChannel(raw?: string | null): OrderChatChannel {
  if (raw === 'customer_merchant' || raw === 'rider_merchant' || raw === 'customer_rider') {
    return raw;
  }
  return 'customer_rider';
}

const STORAGE_KEY_PREFIX = 'dumri_order_chat_v3_';
const chatListeners = new Map<string, Set<(msgs: OrderChatMessage[]) => void>>();
const globalChatListeners = new Set<() => void>();
const realtimeChannels = new Map<string, any>();
const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

function roomKey(orderId: number, channel: OrderChatChannel): string {
  return `${orderId}:${channel}`;
}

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
    chat_channel: normalizeChannel(row.chat_channel),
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
  getStorageKey(orderId: number, channel: OrderChatChannel = 'customer_rider'): string {
    return `${STORAGE_KEY_PREFIX}${orderId}_${channel}`;
  },

  async getMessages(
    orderId: number,
    orderContext?: {
      orderNo?: string;
      orderType?: string;
      shopName?: string;
      riderName?: string;
      channel?: OrderChatChannel;
    }
  ): Promise<OrderChatMessage[]> {
    const safeOrderId = Number(orderId);
    if (!Number.isFinite(safeOrderId) || safeOrderId <= 0) return [];
    const safeChannel = normalizeChannel(orderContext?.channel);

    try {
      const { data, error } = await supabase
        .from('order_chat_messages')
        .select(
          'id, order_id, chat_channel, sender_user_id, sender_role, sender_name, message, image_url, is_read, created_at'
        )
        .eq('order_id', safeOrderId)
        .eq('chat_channel', safeChannel)
        .order('created_at', { ascending: false })
        .limit(150);

      if (!error && Array.isArray(data)) {
        const mapped = data.reverse().map(mapDbRow);
        await AsyncStorage.setItem(
          this.getStorageKey(safeOrderId, safeChannel),
          JSON.stringify(mapped)
        ).catch(() => {});
        return mapped;
      }
      if (error && !isNetworkErrorMessage(error.message || '')) {
        return [];
      }
    } catch {}

    try {
      const raw = await AsyncStorage.getItem(this.getStorageKey(safeOrderId, safeChannel));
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
      channel?: OrderChatChannel;
      targetRole?: string | null;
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

    const safeChannel: OrderChatChannel = orderContext?.channel
      ? normalizeChannel(orderContext.channel)
      : resolveOrderChatChannel(sender, orderContext?.targetRole);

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
        chat_channel: safeChannel,
        sender_user_id: senderUserId,
        sender_role: sender,
        sender_name: String(senderName || sender).slice(0, 120),
        message: cleanText,
        image_url: imageUrl,
        is_read: false,
      })
      .select(
        'id, order_id, chat_channel, sender_user_id, sender_role, sender_name, message, image_url, is_read, created_at'
      )
      .single();

    if (insErr || !inserted) {
      const rawMsg = String(insErr?.message || '');
      if (/row-level security/i.test(rawMsg) && (safeChannel === 'customer_rider' || safeChannel === 'rider_merchant')) {
        throw new Error('ยังไม่มีไรเดอร์รับออเดอร์นี้ กรุณารอไรเดอร์รับงานก่อนส่งข้อความถึงไรเดอร์');
      }
      throw new Error(rawMsg || 'ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }

    const newMsg = mapDbRow(inserted);
    const current = await this.getMessages(safeOrderId, { ...orderContext, channel: safeChannel });
    const merged = current.some((m) => m.id === newMsg.id) ? current : [...current, newMsg];
    await AsyncStorage.setItem(
      this.getStorageKey(safeOrderId, safeChannel),
      JSON.stringify(merged)
    ).catch(() => {});
    this.notify(safeOrderId, merged, safeChannel);

    return newMsg;
  },

  async markAsRead(
    orderId: number,
    readerRole: 'customer' | 'rider' | 'merchant',
    channel?: OrderChatChannel
  ): Promise<void> {
    const safeOrderId = Number(orderId);
    if (!Number.isFinite(safeOrderId) || safeOrderId <= 0) return;
    const safeChannel: OrderChatChannel = channel
      ? normalizeChannel(channel)
      : readerRole === 'merchant'
        ? 'customer_merchant'
        : 'customer_rider';

    try {
      // Check cached messages first; avoid pointless UPDATE + notify storms when 0 unread exist
      let cachedList: OrderChatMessage[] | null = null;
      let hadLocalUnread = false;
      const raw = await AsyncStorage.getItem(this.getStorageKey(safeOrderId, safeChannel));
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
        .eq('chat_channel', safeChannel)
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
        await AsyncStorage.setItem(
          this.getStorageKey(safeOrderId, safeChannel),
          JSON.stringify(updated)
        ).catch(() => {});
        this.notify(safeOrderId, updated, safeChannel);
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
    const myChannels = getChannelsForRole(readerRole);
    try {
      const { count, error } = await supabase
        .from('order_chat_messages')
        .select('id', { count: 'exact', head: true })
        .in('order_id', validIds)
        .in('chat_channel', myChannels)
        .neq('sender_role', readerRole)
        .eq('is_read', false);
      if (!error) return Number(count || 0);
    } catch {}

    let total = 0;
    for (const id of validIds) {
      for (const ch of myChannels) {
        try {
          const raw = await AsyncStorage.getItem(this.getStorageKey(id, ch));
          if (raw) {
            const list: OrderChatMessage[] = JSON.parse(raw);
            total += list.filter((m) => m.sender !== readerRole && !m.read).length;
          }
        } catch {}
      }
    }
    return total;
  },

  async hasAnyUnreadForCustomer(orderIds: number[]): Promise<boolean> {
    const count = await this.getUnreadCountForRole(orderIds, 'customer');
    return count > 0;
  },

  subscribe(
    orderId: number,
    callback: (msgs: OrderChatMessage[]) => void,
    channel: OrderChatChannel = 'customer_rider'
  ): () => void {
    const safeOrderId = Number(orderId);
    const safeChannel = normalizeChannel(channel);
    const key = roomKey(safeOrderId, safeChannel);
    if (!chatListeners.has(key)) {
      chatListeners.set(key, new Set());
    }
    chatListeners.get(key)!.add(callback);

    const ensureRealtimeChannel = () => {
      if (
        realtimeChannels.has(key) ||
        !Number.isFinite(safeOrderId) ||
        safeOrderId <= 0 ||
        (chatListeners.get(key)?.size ?? 0) === 0
      ) {
        return;
      }
      try {
        const rtChannel = supabase
          .channel(`order_chat_${safeOrderId}_${safeChannel}_${Date.now()}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'order_chat_messages',
              filter: `order_id=eq.${safeOrderId}`,
            },
            async (payload: any) => {
              const incomingChannel = payload?.new?.chat_channel;
              if (incomingChannel && incomingChannel !== safeChannel) {
                return;
              }
              const latest = await this.getMessages(safeOrderId, { channel: safeChannel });
              this.notify(safeOrderId, latest, safeChannel);
            }
          )
          .subscribe((status) => {
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              if (realtimeChannels.get(key) === rtChannel) {
                realtimeChannels.delete(key);
                try {
                  supabase.removeChannel(rtChannel);
                } catch {}
              }
              if (
                (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') &&
                (chatListeners.get(key)?.size ?? 0) > 0
              ) {
                const prevTimer = reconnectTimers.get(key);
                if (prevTimer) clearTimeout(prevTimer);
                const timer = setTimeout(() => {
                  reconnectTimers.delete(key);
                  if ((chatListeners.get(key)?.size ?? 0) === 0) return;
                  void this.getMessages(safeOrderId, { channel: safeChannel })
                    .then((latest) => {
                      this.notify(safeOrderId, latest, safeChannel);
                    })
                    .catch(() => {});
                  ensureRealtimeChannel();
                }, 2000);
                reconnectTimers.set(key, timer);
              }
            }
          });
        realtimeChannels.set(key, rtChannel);
      } catch {}
    };

    ensureRealtimeChannel();

    return () => {
      const set = chatListeners.get(key);
      set?.delete(callback);
      if (!set || set.size === 0) {
        chatListeners.delete(key);
        const timer = reconnectTimers.get(key);
        if (timer) {
          clearTimeout(timer);
          reconnectTimers.delete(key);
        }
        const ch = realtimeChannels.get(key);
        if (ch) {
          realtimeChannels.delete(key);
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

  notify(
    orderId: number,
    msgs: OrderChatMessage[],
    channel: OrderChatChannel = 'customer_rider'
  ) {
    const safeChannel = normalizeChannel(channel);
    const listeners = chatListeners.get(roomKey(orderId, safeChannel));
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
