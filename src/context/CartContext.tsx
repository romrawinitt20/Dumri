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
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  addItem: (item: MenuItem, quantity: number, options: CartItemOption[], note?: string) => void;
  removeItem: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, newQty: number) => void;
  clearCart: () => void;
  setCartMerchant: (id: number, name: string) => void;
  toDBPayload: () => DBOrderItemPayload[];
};

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [merchantId, setMerchantId] = useState<number | null>(null);
  const [merchantName, setMerchantName] = useState<string | null>(null);
  const [items, setItems] = useState<CartItem[]>([]);

  const setCartMerchant = (id: number, name: string) => {
    if (merchantId !== id) {
      // If switching merchant, clear previous cart items to avoid mixing restaurants
      setItems([]);
    }
    setMerchantId(id);
    setMerchantName(name);
  };

  const addItem = (
    item: MenuItem,
    quantity: number,
    options: CartItemOption[],
    note?: string
  ) => {
    setCartMerchant(item.merchant_id, 'ร้านอาหาร');

    const extra = options.reduce((sum, opt) => sum + Number(opt.extra_price || 0), 0);
    const unitPrice = Number(item.price) + extra;
    const lineTotal = unitPrice * quantity;

    // Check if identical item with identical options already in cart
    const sortedOptIds = options.map((o) => o.id).sort().join(',');
    const existingIndex = items.findIndex(
      (ci) =>
        ci.item.id === item.id &&
        ci.options.map((o) => o.id).sort().join(',') === sortedOptIds &&
        ci.note === note
    );

    if (existingIndex >= 0) {
      const updated = [...items];
      updated[existingIndex].quantity += quantity;
      updated[existingIndex].lineTotal = updated[existingIndex].quantity * unitPrice;
      setItems(updated);
    } else {
      const newItem: CartItem = {
        id: `${item.id}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        item,
        quantity,
        options,
        note,
        unitPrice,
        lineTotal,
      };
      setItems((prev) => [...prev, newItem]);
    }
  };

  const removeItem = (cartItemId: string) => {
    setItems((prev) => prev.filter((i) => i.id !== cartItemId));
  };

  const updateQuantity = (cartItemId: string, newQty: number) => {
    if (newQty <= 0) {
      removeItem(cartItemId);
      return;
    }
    setItems((prev) =>
      prev.map((i) => {
        if (i.id === cartItemId) {
          return {
            ...i,
            quantity: newQty,
            lineTotal: i.unitPrice * newQty,
          };
        }
        return i;
      })
    );
  };

  const clearCart = () => {
    setItems([]);
    setMerchantId(null);
    setMerchantName(null);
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
        items,
        itemCount,
        subtotal,
        addItem,
        removeItem,
        updateQuantity,
        clearCart,
        setCartMerchant,
        toDBPayload,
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
