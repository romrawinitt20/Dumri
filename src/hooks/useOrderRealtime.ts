import { useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { DemoStore, type DemoOrder } from '../services/demoStore';

export type UseOrderRealtimeOptions = {
  orderId?: number;
  merchantId?: number;
  riderId?: number;
  debounceMs?: number;
  allowAll?: boolean;
  onUpdate: (payload: any, oldPayload?: any) => void;
  onInsert?: (payload: any) => void;
};

type OrderRealtimeSubscriber = {
  onUpdate: (payload: any, oldPayload?: any) => void;
  onInsert?: (payload: any) => void;
};

type SharedTopicEntry = {
  channel: any | null;
  subscribers: Set<OrderRealtimeSubscriber>;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  retryAttempt: number;
  mode: 'order' | 'merchant' | 'rider' | 'all';
  filterId: number;
};

const sharedTopics = new Map<string, SharedTopicEntry>();

function toPositiveId(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function connectSharedTopic(topicKey: string, entry: SharedTopicEntry) {
  if (entry.subscribers.size === 0) return;
  if (entry.channel) {
    try {
      supabase.removeChannel(entry.channel);
    } catch {}
    entry.channel = null;
  }

  const uniqueChannelName = `rt_${topicKey}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  try {
    const channel = supabase.channel(uniqueChannelName);

    const dispatchUpdate = (newRow: any, oldRow?: any) => {
      entry.subscribers.forEach((sub) => {
        try {
          sub.onUpdate(newRow, oldRow);
        } catch {}
      });
    };

    const dispatchInsert = (newRow: any) => {
      entry.subscribers.forEach((sub) => {
        try {
          if (sub.onInsert) sub.onInsert(newRow);
          else sub.onUpdate(newRow);
        } catch {}
      });
    };

    if (entry.mode === 'order') {
      channel.on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `id=eq.${entry.filterId}`,
        },
        (payload: any) => dispatchUpdate(payload.new, payload.old)
      );
    } else if (entry.mode === 'merchant') {
      channel
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'orders',
            filter: `merchant_id=eq.${entry.filterId}`,
          },
          (payload: any) => dispatchInsert(payload.new)
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'orders',
            filter: `merchant_id=eq.${entry.filterId}`,
          },
          (payload: any) => dispatchUpdate(payload.new, payload.old)
        );
    } else if (entry.mode === 'rider') {
      const riderId = entry.filterId;
      channel.on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `rider_id=eq.${riderId}`,
        },
        (payload: any) => dispatchUpdate(payload.new, payload.old)
      );
    } else {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
        },
        (payload: any) => {
          if (payload.eventType === 'INSERT') {
            dispatchInsert(payload.new);
          } else {
            dispatchUpdate(payload.new, payload.old);
          }
        }
      );
    }

    entry.channel = channel;

    channel.subscribe((status: string) => {
      if (sharedTopics.get(topicKey) !== entry || entry.subscribers.size === 0) return;
      if (status === 'SUBSCRIBED') {
        entry.retryAttempt = 0;
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        console.warn(`[Realtime] Subscription ${status} on ${uniqueChannelName}, scheduling reconnect`);
        const delayMs = Math.min(30_000, 2000 * Math.pow(2, entry.retryAttempt));
        entry.retryAttempt = Math.min(entry.retryAttempt + 1, 5);
        if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
        entry.reconnectTimer = setTimeout(() => {
          entry.reconnectTimer = null;
          if (sharedTopics.get(topicKey) === entry && entry.subscribers.size > 0) {
            connectSharedTopic(topicKey, entry);
          }
        }, delayMs);
      }
    });
  } catch (err) {
    console.warn('[Realtime] Failed to create or configure channel:', err);
  }
}

export function useOrderRealtime({
  orderId,
  merchantId,
  riderId,
  debounceMs = 0,
  allowAll = false,
  onUpdate,
  onInsert,
}: UseOrderRealtimeOptions) {
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  const onInsertRef = useRef(onInsert);
  onInsertRef.current = onInsert;

  const validOrderId = toPositiveId(orderId);
  const validMerchantId = toPositiveId(merchantId);
  const validRiderId = toPositiveId(riderId);
  const safeDebounceMs = Number.isFinite(Number(debounceMs)) && Number(debounceMs) > 0
    ? Math.floor(Number(debounceMs))
    : 0;

  useEffect(() => {
    // Refuse unfiltered global subscriptions unless caller explicitly opts into allowAll
    if (!validOrderId && !validMerchantId && !validRiderId && !allowAll) {
      return;
    }

    let updateTimer: ReturnType<typeof setTimeout> | null = null;
    let insertTimer: ReturnType<typeof setTimeout> | null = null;

    const invokeUpdate = (newPayload: any, oldPayload?: any) => {
      if (safeDebounceMs > 0) {
        if (updateTimer) clearTimeout(updateTimer);
        updateTimer = setTimeout(() => {
          updateTimer = null;
          onUpdateRef.current(newPayload, oldPayload);
        }, safeDebounceMs);
      } else {
        onUpdateRef.current(newPayload, oldPayload);
      }
    };

    const invokeInsert = (newPayload: any) => {
      if (safeDebounceMs > 0) {
        if (insertTimer) clearTimeout(insertTimer);
        insertTimer = setTimeout(() => {
          insertTimer = null;
          if (onInsertRef.current) onInsertRef.current(newPayload);
          else onUpdateRef.current(newPayload);
        }, safeDebounceMs);
      } else if (onInsertRef.current) {
        onInsertRef.current(newPayload);
      } else {
        onUpdateRef.current(newPayload);
      }
    };

    // 1. Subscribe to DemoStore local / cross-tab broadcast events
    const unsubscribeDemo = DemoStore.subscribeOrders((order: DemoOrder, action) => {
      if (validOrderId) {
        if (Number(order.id) === validOrderId) {
          invokeUpdate(order);
        }
      } else if (validMerchantId) {
        if (Number(order.merchant_id) === validMerchantId) {
          if (action === 'created') invokeInsert(order);
          else invokeUpdate(order);
        }
      } else if (validRiderId) {
        if (!order.rider_id || Number(order.rider_id) === validRiderId) {
          invokeUpdate(order);
        }
      } else if (allowAll) {
        if (action === 'created') invokeInsert(order);
        else invokeUpdate(order);
      }
    });

    // 2. Multiplex 1 ref-counted Supabase Realtime channel per topicKey across mounted consumers
    const mode: SharedTopicEntry['mode'] = validOrderId
      ? 'order'
      : validMerchantId
      ? 'merchant'
      : validRiderId
      ? 'rider'
      : 'all';
    const filterId = validOrderId || validMerchantId || validRiderId || 0;
    const topicKey = validOrderId
      ? `order_${validOrderId}`
      : validMerchantId
      ? `merchant_orders_${validMerchantId}`
      : validRiderId
      ? `rider_orders_${validRiderId}`
      : 'all_orders';

    const subscriber: OrderRealtimeSubscriber = {
      onUpdate: invokeUpdate,
      onInsert: onInsertRef.current ? invokeInsert : undefined,
    };

    let entry = sharedTopics.get(topicKey);
    if (!entry) {
      entry = {
        channel: null,
        subscribers: new Set(),
        reconnectTimer: null,
        retryAttempt: 0,
        mode,
        filterId,
      };
      sharedTopics.set(topicKey, entry);
      entry.subscribers.add(subscriber);
      connectSharedTopic(topicKey, entry);
    } else {
      entry.subscribers.add(subscriber);
    }

    return () => {
      if (updateTimer) {
        clearTimeout(updateTimer);
        updateTimer = null;
      }
      if (insertTimer) {
        clearTimeout(insertTimer);
        insertTimer = null;
      }
      unsubscribeDemo();

      const activeEntry = sharedTopics.get(topicKey);
      if (activeEntry) {
        activeEntry.subscribers.delete(subscriber);
        if (activeEntry.subscribers.size === 0) {
          sharedTopics.delete(topicKey);
          if (activeEntry.reconnectTimer) {
            clearTimeout(activeEntry.reconnectTimer);
            activeEntry.reconnectTimer = null;
          }
          if (activeEntry.channel) {
            try {
              supabase.removeChannel(activeEntry.channel);
            } catch (e) {
              console.warn('[Realtime] Error removing channel:', e);
            }
            activeEntry.channel = null;
          }
        }
      }
    };
  }, [validOrderId, validMerchantId, validRiderId, allowAll, safeDebounceMs]);
}
