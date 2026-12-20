import React, { createContext, useContext, useState, useMemo } from 'react';
import type { MenuItem, OptionItem } from '../types/database.types';

export type CartItemOption = {
  id: number;
  name: string;
  extra_price: number;
};

export type CartItem = {
  id: string; // unique cart line id
  item: MenuItem;
  quantity: number;
  options: CartItemOption[];
  note?: string;
  unitPrice: number; // item price + options extra
  lineTotal: number;
};

export type DBOrderItemPayload = {
  item_id: number;
  quantity: number;
  option_ids: number[];
  note?: string;
  name?: string;
  price?: number;
  options?: CartItemOption[];
};

type CartContextType = {
  merchantId: number | null;
  merchantName: string | null;
  deliveryMode: 'delivery' | 'pickup';
  setDeliveryMode: (mode: 'delivery' | 'pickup') => void;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  addItem: (
    item: MenuItem,
    quantity: number,
    options: CartItemOption[],
    note?: string,
    merchantNameOverride?: string
  ) => void;
  removeItem: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, newQty: number) => void;
  clearCart: () => void;
  setCartMerchant: (id: number, name: string) => void;
  toDBPayload: () => DBOrderItemPayload[];
  orderNote: string;
  setOrderNote: (note: string) => void;
  requestCutlery: boolean;
  setRequestCutlery: (req: boolean) => void;
  orderScheduleMode: 'now' | 'scheduled';
  scheduledForIso: string | null;
  setOrderSchedule: (mode: 'now' | 'scheduled', scheduledForIso: string | null) => void;
};

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [merchantId, setMerchantId] = useState<number | null>(null);
  const [merchantName, setMerchantName] = useState<string | null>(null);
  const [deliveryMode, setDeliveryMode] = useState<'delivery' | 'pickup'>('delivery');
  const [items, setItems] = useState<CartItem[]>([]);
  const [orderNote, setOrderNote] = useState<string>('');
  const [requestCutlery, setRequestCutlery] = useState<boolean>(false);
  const [orderScheduleMode, setOrderScheduleMode] = useState<'now' | 'scheduled'>('now');
  const [scheduledForIso, setScheduledForIso] = useState<string | null>(null);

  const setOrderSchedule = (mode: 'now' | 'scheduled', nextIso: string | null) => {
    setOrderScheduleMode(mode);
    setScheduledForIso(mode === 'scheduled' ? nextIso : null);
  };

  const setCartMerchant = (id: number, name: string) => {
    if (merchantId !== id) {
      // If switching merchant, clear previous cart items to avoid mixing restaurants
      setItems([]);
      setOrderNote('');
      setRequestCutlery(false);
      setOrderScheduleMode('now');
      setScheduledForIso(null);
    }
    setMerchantId(id);
    setMerchantName(name);
  };

  const addItem = (
    item: MenuItem,
    quantity: number,
    options: CartItemOption[],
    note?: string,
    merchantNameOverride?: string
  ) => {
    const safeQty = Number.isFinite(quantity) ? Math.min(99, Math.max(1, Math.floor(quantity))) : 1;
    const basePrice = Number.isFinite(Number(item.price)) ? Math.max(0, Number(item.price)) : 0;
    const extra = options.reduce((sum, opt) => {
      const optPrice = Number(opt.extra_price);
      return sum + (Number.isFinite(optPrice) && optPrice >= 0 ? optPrice : 0);
    }, 0);
    const unitPrice = Number((basePrice + extra).toFixed(2));
    const normalizedNote = note?.trim() || undefined;
    const sortedOptIds = options.map((o) => o.id).sort((a, b) => a - b).join(',');

    if (merchantId !== item.merchant_id) {
      setMerchantId(item.merchant_id);
      setMerchantName((prev) => merchantNameOverride || prev || 'ร้านอาหาร');
    } else if (merchantNameOverride && (!merchantName || merchantName === 'ร้านอาหาร')) {
      setMerchantName(merchantNameOverride);
    }

    setItems((prev) => {
      // If switching merchant, start fresh with only the new merchant's items
      const baseList =
        prev.length > 0 && prev[0].item.merchant_id !== item.merchant_id ? [] : prev;

      const isTracked = item.track_stock === true;
      const maxStock = isTracked
        ? Math.max(0, Math.min(99, Math.floor(Number(item.stock_quantity ?? 0))))
        : 99;
      if (isTracked && maxStock <= 0) {
        return baseList;
      }

      const existingTotalForItem = baseList
        .filter((ci) => ci.item.id === item.id)
        .reduce((sum, ci) => sum + ci.quantity, 0);
      const remainingCanAdd = Math.max(0, maxStock - existingTotalForItem);
      if (remainingCanAdd <= 0) {
        return baseList;
      }
      const allowedAddQty = Math.min(safeQty, remainingCanAdd);

      const existingIndex = baseList.findIndex(
        (ci) =>
          ci.item.id === item.id &&
          ci.options.map((o) => o.id).sort((a, b) => a - b).join(',') === sortedOptIds &&
          (ci.note?.trim() || undefined) === normalizedNote
      );

      if (existingIndex >= 0) {
        return baseList.map((ci, idx) => {
          if (idx !== existingIndex) return ci;
          const nextQty = Math.min(99, ci.quantity + allowedAddQty);
          return {
            ...ci,
            item,
            quantity: nextQty,
            unitPrice,
            lineTotal: Number((unitPrice * nextQty).toFixed(2)),
          };
        });
      }

      const newItem: CartItem = {
        id: `${item.id}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        item,
        quantity: allowedAddQty,
        options,
        note: normalizedNote,
        unitPrice,
        lineTotal: Number((unitPrice * allowedAddQty).toFixed(2)),
      };
      return [...baseList, newItem];
    });
  };

  const removeItem = (cartItemId: string) => {
    setItems((prev) => prev.filter((i) => i.id !== cartItemId));
  };

  const updateQuantity = (cartItemId: string, newQty: number) => {
    if (!Number.isFinite(newQty) || newQty <= 0) {
      removeItem(cartItemId);
      return;
    }
    const desiredQty = Math.min(99, Math.floor(newQty));
    setItems((prev) => {
      const target = prev.find((i) => i.id === cartItemId);
      if (!target) return prev;
      let clampedQty = desiredQty;
      if (target.item.track_stock === true) {
        const maxStock = Math.max(0, Math.min(99, Math.floor(Number(target.item.stock_quantity ?? 0))));
        const otherLinesQty = prev
          .filter((i) => i.item.id === target.item.id && i.id !== cartItemId)
          .reduce((sum, i) => sum + i.quantity, 0);
        const maxForLine = Math.max(0, maxStock - otherLinesQty);
        if (maxForLine <= 0) {
          return prev.filter((i) => i.id !== cartItemId);
        }
        clampedQty = Math.min(desiredQty, maxForLine);
      }
      return prev.map((i) => {
        if (i.id === cartItemId) {
          return {
            ...i,
            quantity: clampedQty,
            lineTotal: Number((i.unitPrice * clampedQty).toFixed(2)),
          };
        }
        return i;
      });
    });
  };

  const clearCart = () => {
    setItems([]);
    setMerchantId(null);
    setMerchantName(null);
    setOrderNote('');
    setRequestCutlery(false);
    setOrderScheduleMode('now');
    setScheduledForIso(null);
  };

  const itemCount = useMemo(() => items.reduce((sum, i) => sum + i.quantity, 0), [items]);

  const subtotal = useMemo(
    () => Number(items.reduce((sum, i) => sum + i.lineTotal, 0).toFixed(2)),
    [items]
  );

  // Formats payload strictly according to Supabase fn_calc_subtotal / fn_place_order
  const toDBPayload = (): DBOrderItemPayload[] => {
    return items.map((i) => ({
      item_id: i.item.id,
      quantity: i.quantity,
      option_ids: i.options.map((o) => o.id),
      note: i.note?.trim() || undefined,
      name: i.item.name,
      price: i.item.price,
      options: i.options,
    }));
  };

  return (
    <CartContext.Provider
      value={{
        merchantId,
        merchantName,
        deliveryMode,
        setDeliveryMode,
        items,
        itemCount,
        subtotal,
        addItem,
        removeItem,
        updateQuantity,
        clearCart,
        setCartMerchant,
        toDBPayload,
        orderNote,
        setOrderNote,
        requestCutlery,
        setRequestCutlery,
        orderScheduleMode,
        scheduledForIso,
        setOrderSchedule,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}
