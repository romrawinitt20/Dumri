import React, { createContext, useContext, useState, useMemo } from 'react';
import type { MenuItem } from '../types/database.types';
import { showAlert } from '../utils/alert';
import { MAX_BUNDLE_SHOPS } from '../utils/multiShopBundle';

export type CartItemOption = {
  id: number;
  name: string;
  extra_price: number;
};

export type CartItem = {
  id: string; // unique cart line id
  item: MenuItem;
  merchantId: number;
  merchantName: string;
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

export type CartShopBucket = {
  merchantId: number;
  merchantName: string;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
};

export type DBBundleShopPayload = {
  merchant_id: number;
  merchant_name: string;
  items: DBOrderItemPayload[];
  note?: string;
};

type CartContextType = {
  merchantId: number | null;
  merchantName: string | null;
  shopBuckets: CartShopBucket[];
  shopCount: number;
  isMultiShop: boolean;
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
  removeShopBucket: (targetMerchantId: number) => void;
  updateQuantity: (cartItemId: string, newQty: number) => void;
  clearCart: () => void;
  setCartMerchant: (id: number, name: string) => void;
  toDBPayload: (forMerchantId?: number) => DBOrderItemPayload[];
  toBundleDBPayload: (globalNote?: string) => DBBundleShopPayload[];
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
  const [activeMerchantId, setActiveMerchantId] = useState<number | null>(null);
  const [merchantNameMap, setMerchantNameMap] = useState<Record<number, string>>({});
  const [deliveryModeState, setDeliveryModeState] = useState<'delivery' | 'pickup'>('delivery');
  const [items, setItems] = useState<CartItem[]>([]);
  const [orderNote, setOrderNote] = useState<string>('');
  const [requestCutlery, setRequestCutlery] = useState<boolean>(false);
  const [orderScheduleModeState, setOrderScheduleModeState] = useState<'now' | 'scheduled'>('now');
  const [scheduledForIso, setScheduledForIso] = useState<string | null>(null);

  const shopBuckets = useMemo<CartShopBucket[]>(() => {
    const map = new Map<number, CartShopBucket>();
    for (const ci of items) {
      const mid = Number(ci.merchantId || ci.item?.merchant_id || 0);
      if (!mid) continue;
      let bucket = map.get(mid);
      if (!bucket) {
        bucket = {
          merchantId: mid,
          merchantName:
            merchantNameMap[mid] ||
            (ci.merchantName && ci.merchantName !== 'ร้านอาหาร' ? ci.merchantName : '') ||
            'ร้านอาหาร',
          items: [],
          itemCount: 0,
          subtotal: 0,
        };
        map.set(mid, bucket);
      }
      bucket.items.push(ci);
      bucket.itemCount += ci.quantity;
      bucket.subtotal = Number((bucket.subtotal + ci.lineTotal).toFixed(2));
    }
    return Array.from(map.values());
  }, [items, merchantNameMap]);

  const shopCount = shopBuckets.length;
  const isMultiShop = shopCount >= 2;

  // Multi-shop bundles are always immediate rider delivery (open shops only)
  const deliveryMode: 'delivery' | 'pickup' = isMultiShop ? 'delivery' : deliveryModeState;
  const orderScheduleMode: 'now' | 'scheduled' = isMultiShop ? 'now' : orderScheduleModeState;

  const setDeliveryMode = (mode: 'delivery' | 'pickup') => {
    if (isMultiShop && mode === 'pickup') {
      showAlert(
        'ออเดอร์สั่งพ่วงหลายร้าน',
        'การสั่งซื้อหลายร้านในครั้งเดียวรองรับเฉพาะการจัดส่งโดยไรเดอร์ (เดลิเวอรี) เท่านั้นครับ'
      );
      setDeliveryModeState('delivery');
      return;
    }
    setDeliveryModeState(mode);
  };

  const setOrderSchedule = (mode: 'now' | 'scheduled', nextIso: string | null) => {
    if (isMultiShop && mode === 'scheduled') {
      showAlert(
        'ออเดอร์สั่งพ่วงหลายร้าน',
        'การสั่งพ่วงหลายร้านรองรับเฉพาะร้านที่เปิดให้บริการทันทีในขณะนี้ครับ'
      );
      setOrderScheduleModeState('now');
      setScheduledForIso(null);
      return;
    }
    setOrderScheduleModeState(mode);
    setScheduledForIso(mode === 'scheduled' ? nextIso : null);
  };

  /**
   * Preserves existing multi-shop cart items (up to MAX_BUNDLE_SHOPS = 5 merchants)
   * when browsing another restaurant!
   */
  const setCartMerchant = (id: number, name: string) => {
    const mid = Number(id);
    if (!Number.isFinite(mid) || mid <= 0) return;
    setActiveMerchantId(mid);
    if (name && name.trim() && name.trim() !== 'ร้านอาหาร') {
      setMerchantNameMap((prev) => ({
        ...prev,
        [mid]: name.trim(),
      }));
    }
  };

  const addItem = (
    item: MenuItem,
    quantity: number,
    options: CartItemOption[],
    note?: string,
    merchantNameOverride?: string
  ) => {
    const targetMid = Number(item.merchant_id || activeMerchantId || 0);
    if (!Number.isFinite(targetMid) || targetMid <= 0) return;

    const existingMerchants = new Set<number>();
    for (const ci of items) {
      const m = Number(ci.merchantId || ci.item?.merchant_id || 0);
      if (m > 0) existingMerchants.add(m);
    }

    if (!existingMerchants.has(targetMid) && existingMerchants.size >= MAX_BUNDLE_SHOPS) {
      showAlert(
        `เลือกครบสูงสุด ${MAX_BUNDLE_SHOPS} ร้านค้าแล้ว`,
        `คุณสามารถเลือกสั่งพ่วงได้สูงสุด ${MAX_BUNDLE_SHOPS} ร้านค้าต่อครั้ง หากต้องการเพิ่มร้านนี้ กรุณาลบร้านใดร้านหนึ่งในตะกร้าออกก่อนครับ`
      );
      return;
    }

    const cleanShopName =
      (merchantNameOverride && merchantNameOverride.trim() !== 'ร้านอาหาร'
        ? merchantNameOverride.trim()
        : '') ||
      merchantNameMap[targetMid] ||
      'ร้านอาหาร';

    setActiveMerchantId(targetMid);
    if (cleanShopName && cleanShopName !== 'ร้านอาหาร') {
      setMerchantNameMap((prev) => ({ ...prev, [targetMid]: cleanShopName }));
    }

    const safeQty = Number.isFinite(quantity) ? Math.min(99, Math.max(1, Math.floor(quantity))) : 1;
    const basePrice = Number.isFinite(Number(item.price)) ? Math.max(0, Number(item.price)) : 0;
    const extra = options.reduce((sum, opt) => {
      const optPrice = Number(opt.extra_price);
      return sum + (Number.isFinite(optPrice) && optPrice >= 0 ? optPrice : 0);
    }, 0);
    const unitPrice = Number((basePrice + extra).toFixed(2));
    const normalizedNote = note?.trim() || undefined;
    const sortedOptIds = options.map((o) => o.id).sort((a, b) => a - b).join(',');

    setItems((prev) => {
      const distinctPrev = new Set(prev.map((ci) => Number(ci.merchantId || ci.item?.merchant_id || 0)));
      if (!distinctPrev.has(targetMid) && distinctPrev.size >= MAX_BUNDLE_SHOPS) {
        return prev;
      }

      const isTracked = item.track_stock === true;
      const maxStock = isTracked
        ? Math.max(0, Math.min(99, Math.floor(Number(item.stock_quantity ?? 0))))
        : 99;
      if (isTracked && maxStock <= 0) {
        return prev;
      }

      const existingTotalForItem = prev
        .filter((ci) => ci.item.id === item.id && Number(ci.merchantId) === targetMid)
        .reduce((sum, ci) => sum + ci.quantity, 0);
      const remainingCanAdd = Math.max(0, maxStock - existingTotalForItem);
      if (remainingCanAdd <= 0) {
        return prev;
      }
      const allowedAddQty = Math.min(safeQty, remainingCanAdd);

      const existingIndex = prev.findIndex(
        (ci) =>
          Number(ci.merchantId) === targetMid &&
          ci.item.id === item.id &&
          ci.options.map((o) => o.id).sort((a, b) => a - b).join(',') === sortedOptIds &&
          (ci.note?.trim() || undefined) === normalizedNote
      );

      let nextList: CartItem[];
      if (existingIndex >= 0) {
        nextList = prev.map((ci, idx) => {
          if (idx !== existingIndex) return ci;
          const nextQty = Math.min(99, ci.quantity + allowedAddQty);
          return {
            ...ci,
            item,
            merchantName: cleanShopName !== 'ร้านอาหาร' ? cleanShopName : ci.merchantName,
            quantity: nextQty,
            unitPrice,
            lineTotal: Number((unitPrice * nextQty).toFixed(2)),
          };
        });
      } else {
        const newItem: CartItem = {
          id: `${targetMid}-${item.id}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          item,
          merchantId: targetMid,
          merchantName: cleanShopName,
          quantity: allowedAddQty,
          options,
          note: normalizedNote,
          unitPrice,
          lineTotal: Number((unitPrice * allowedAddQty).toFixed(2)),
        };
        nextList = [...prev, newItem];
      }

      const nextMerchants = new Set(nextList.map((ci) => Number(ci.merchantId || ci.item?.merchant_id || 0)));
      if (nextMerchants.size >= 2) {
        setDeliveryModeState('delivery');
        setOrderScheduleModeState('now');
        setScheduledForIso(null);
      }
      return nextList;
    });
  };

  const removeItem = (cartItemId: string) => {
    setItems((prev) => prev.filter((i) => i.id !== cartItemId));
  };

  const removeShopBucket = (targetMerchantId: number) => {
    const mid = Number(targetMerchantId);
    setItems((prev) => prev.filter((i) => Number(i.merchantId || i.item?.merchant_id) !== mid));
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
          .filter(
            (i) =>
              i.item.id === target.item.id &&
              Number(i.merchantId) === Number(target.merchantId) &&
              i.id !== cartItemId
          )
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
    setActiveMerchantId(null);
    setOrderNote('');
    setRequestCutlery(false);
    setOrderScheduleModeState('now');
    setScheduledForIso(null);
  };

  const primaryMerchantId = useMemo(() => {
    if (shopBuckets.length > 0) {
      if (activeMerchantId && shopBuckets.some((b) => b.merchantId === activeMerchantId)) {
        return activeMerchantId;
      }
      return shopBuckets[0].merchantId;
    }
    return activeMerchantId;
  }, [shopBuckets, activeMerchantId]);

  const primaryMerchantName = useMemo(() => {
    if (!primaryMerchantId) return null;
    const matched = shopBuckets.find((b) => b.merchantId === primaryMerchantId);
    if (matched?.merchantName) return matched.merchantName;
    return merchantNameMap[primaryMerchantId] || null;
  }, [primaryMerchantId, shopBuckets, merchantNameMap]);

  const itemCount = useMemo(() => items.reduce((sum, i) => sum + i.quantity, 0), [items]);

  const subtotal = useMemo(
    () => Number(items.reduce((sum, i) => sum + i.lineTotal, 0).toFixed(2)),
    [items]
  );

  const toDBPayload = (forMerchantId?: number): DBOrderItemPayload[] => {
    const filtered =
      forMerchantId && forMerchantId > 0
        ? items.filter((i) => Number(i.merchantId || i.item?.merchant_id) === Number(forMerchantId))
        : items;
    return filtered.map((i) => ({
      item_id: i.item.id,
      quantity: i.quantity,
      option_ids: i.options.map((o) => o.id),
      note: i.note?.trim() || undefined,
      name: i.item.name,
      price: i.item.price,
      options: i.options,
    }));
  };

  const toBundleDBPayload = (globalNote?: string): DBBundleShopPayload[] => {
    return shopBuckets.map((bucket) => ({
      merchant_id: bucket.merchantId,
      merchant_name: bucket.merchantName,
      items: bucket.items.map((i) => ({
        item_id: i.item.id,
        quantity: i.quantity,
        option_ids: i.options.map((o) => o.id),
        note: i.note?.trim() || undefined,
        name: i.item.name,
        price: i.item.price,
        options: i.options,
      })),
      note: globalNote?.trim() || undefined,
    }));
  };

  return (
    <CartContext.Provider
      value={{
        merchantId: primaryMerchantId,
        merchantName: primaryMerchantName,
        shopBuckets,
        shopCount,
        isMultiShop,
        deliveryMode,
        setDeliveryMode,
        items,
        itemCount,
        subtotal,
        addItem,
        removeItem,
        removeShopBucket,
        updateQuantity,
        clearCart,
        setCartMerchant,
        toDBPayload,
        toBundleDBPayload,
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
