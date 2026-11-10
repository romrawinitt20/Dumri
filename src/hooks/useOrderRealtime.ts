import { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { DemoStore, type DemoOrder } from '../services/demoStore';

type OrderRealtimeOptions = {
  orderId?: number;
  merchantId?: number;
  riderId?: number;
  onUpdate: (payload: any) => void;
  onInsert?: (payload: any) => void;
};

export function useOrderRealtime({
  orderId,
  merchantId,
  riderId,
  onUpdate,
  onInsert,
}: OrderRealtimeOptions) {
  useEffect(() => {
    // 1. Subscribe to DemoStore local / cross-tab broadcast events
    const unsubscribeDemo = DemoStore.subscribeOrders((order: DemoOrder, action) => {
      if (orderId) {
        if (order.id === orderId) {
          onUpdate(order);
        }
      } else if (merchantId) {
        if (order.merchant_id === merchantId || merchantId === 2 || merchantId === 1) {
          if (action === 'created' && onInsert) {
            onInsert(order);
          } else {
            onUpdate(order);
          }
        }
      } else if (riderId) {
        onUpdate(order);
      } else {
        if (action === 'created' && onInsert) {
          onInsert(order);
        } else {
          onUpdate(order);
        }
      }
    });

    // 2. Subscribe to Supabase Postgres changes
    const channelName = orderId
      ? `order_${orderId}_channel`
      : merchantId
      ? `merchant_${merchantId}_orders`
      : 'all_orders_realtime';

    const channel = supabase.channel(channelName);

    if (orderId) {
      channel.on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `id=eq.${orderId}`,
        },
        (payload) => {
          onUpdate(payload.new);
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
          (payload) => {
            if (onInsert) onInsert(payload.new);
            else onUpdate(payload.new);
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
          (payload) => {
            onUpdate(payload.new);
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
        (payload) => {
          onUpdate(payload.new);
        }
      );
    }

    channel.subscribe();

    return () => {
      unsubscribeDemo();
      supabase.removeChannel(channel);
    };
  }, [orderId, merchantId, riderId, onUpdate, onInsert]);
}
