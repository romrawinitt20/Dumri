import { useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { DemoStore, type DemoOrder } from '../services/demoStore';

type OrderRealtimeOptions = {
  orderId?: number;
  merchantId?: number;
  riderId?: number;
  onUpdate: (payload: any, oldPayload?: any) => void;
  onInsert?: (payload: any) => void;
};

export function useOrderRealtime({
  orderId,
  merchantId,
  riderId,
  onUpdate,
  onInsert,
}: OrderRealtimeOptions) {
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  const onInsertRef = useRef(onInsert);
  onInsertRef.current = onInsert;

  useEffect(() => {
    // 1. Subscribe to DemoStore local / cross-tab broadcast events
    const unsubscribeDemo = DemoStore.subscribeOrders((order: DemoOrder, action) => {
      if (orderId) {
        if (order.id === orderId) {
          onUpdateRef.current(order);
        }
      } else if (merchantId) {
        if (Number(order.merchant_id) === Number(merchantId)) {
          if (action === 'created' && onInsertRef.current) {
            onInsertRef.current(order);
          } else {
            onUpdateRef.current(order);
          }
        }
      } else if (riderId) {
        if (!order.rider_id || order.rider_id === riderId) {
          onUpdateRef.current(order);
        }
      } else {
        if (action === 'created' && onInsertRef.current) {
          onInsertRef.current(order);
        } else {
          onUpdateRef.current(order);
        }
      }
    });

    // 2. Subscribe to Supabase Postgres changes safely with an isolated, unique channel topic
    const baseTopic = orderId
      ? `order_${orderId}`
      : merchantId
      ? `merchant_${merchantId}`
      : riderId
      ? `rider_${riderId}`
      : 'all_orders';

    let disposed = false;
    let channel: any = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;

    const connectChannel = () => {
      if (disposed) return;
      if (channel) {
        try {
          supabase.removeChannel(channel);
        } catch {}
        channel = null;
      }

      const uniqueChannelName = `rt_${baseTopic}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      try {
        channel = supabase.channel(uniqueChannelName);

        if (orderId) {
          channel.on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'orders',
              filter: `id=eq.${orderId}`,
            },
            (payload: any) => {
              onUpdateRef.current(payload.new, payload.old);
            }
          );
        } else if (merchantId) {
          channel
            .on(
              'postgres_changes',
              {
                event: 'INSERT',
                schema: 'public',
                table: 'orders',
                filter: `merchant_id=eq.${merchantId}`,
              },
              (payload: any) => {
                if (onInsertRef.current) onInsertRef.current(payload.new);
                else onUpdateRef.current(payload.new);
              }
            )
            .on(
              'postgres_changes',
              {
                event: 'UPDATE',
                schema: 'public',
                table: 'orders',
                filter: `merchant_id=eq.${merchantId}`,
              },
              (payload: any) => {
                onUpdateRef.current(payload.new, payload.old);
              }
            );
        } else if (riderId) {
          channel.on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'orders',
              filter: `rider_id=eq.${riderId}`,
            },
            (payload: any) => {
              onUpdateRef.current(payload.new, payload.old);
            }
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
              if (payload.eventType === 'INSERT' && onInsertRef.current) {
                onInsertRef.current(payload.new);
              } else {
                onUpdateRef.current(payload.new, payload.old);
              }
            }
          );
        }

        channel.subscribe((status: string) => {
          if (disposed) return;
          if (status === 'SUBSCRIBED') {
            retryAttempt = 0;
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.warn(`[Realtime] Subscription ${status} on ${uniqueChannelName}, scheduling reconnect`);
            const delayMs = Math.min(30_000, 2000 * Math.pow(2, retryAttempt));
            retryAttempt = Math.min(retryAttempt + 1, 5);
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
              if (!disposed) connectChannel();
            }, delayMs);
          }
        });
      } catch (err) {
        console.warn('[Realtime] Failed to create or configure channel:', err);
      }
    };

    connectChannel();

    return () => {
      disposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      unsubscribeDemo();
      if (channel) {
        try {
          supabase.removeChannel(channel);
        } catch (e) {
          console.warn('[Realtime] Error removing channel:', e);
        }
      }
    };
  }, [orderId, merchantId, riderId]);
}
