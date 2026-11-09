import { useEffect } from 'react';
import { supabase } from '../lib/supabase';

type OrderRealtimeOptions = {
  orderId?: number;
  merchantId?: number;
  onUpdate: (payload: any) => void;
  onInsert?: (payload: any) => void;
};

export function useOrderRealtime({
  orderId,
  merchantId,
  onUpdate,
  onInsert,
}: OrderRealtimeOptions) {
  useEffect(() => {
    // Generate unique channel name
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
      supabase.removeChannel(channel);
    };
  }, [orderId, merchantId, onUpdate, onInsert]);
}
