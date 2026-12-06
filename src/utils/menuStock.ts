export type MenuStockLike = {
  id?: number;
  name?: string;
  is_available?: boolean;
  track_stock?: boolean | null;
  stock_quantity?: number | null;
};

export type StockOrderLine = {
  menu_item_id: number;
  qty: number;
  name?: string;
};

export type MenuStockStatus = 'unlimited' | 'in_stock' | 'low_stock' | 'out_of_stock';

export const LOW_STOCK_THRESHOLD = 5;
export const CRITICAL_STOCK_THRESHOLD = 2;

export function normalizeMenuStock(
  trackStock?: boolean | null,
  stockQuantity?: number | null
): { track_stock: boolean; stock_quantity: number | null } {
  if (!trackStock) {
    return { track_stock: false, stock_quantity: null };
  }
  const parsed = Number(stockQuantity);
  const safeQty = Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
  return { track_stock: true, stock_quantity: safeQty };
}

export function isMenuItemSoldOut(item: MenuStockLike): boolean {
  if (item.is_available === false) return true;
  if (item.track_stock === true) {
    return Math.max(0, Math.floor(Number(item.stock_quantity ?? 0))) <= 0;
  }
  return false;
}

export function isMenuItemLowStock(
  item: MenuStockLike,
  threshold: number = LOW_STOCK_THRESHOLD
): boolean {
  if (item.track_stock !== true) return false;
  const qty = Math.max(0, Math.floor(Number(item.stock_quantity ?? 0)));
  return qty > 0 && qty <= threshold;
}

export function getMenuStockStatus(
  item: MenuStockLike,
  lowThreshold: number = LOW_STOCK_THRESHOLD
): MenuStockStatus {
  if (item.track_stock !== true) {
    return item.is_available === false ? 'out_of_stock' : 'unlimited';
  }
  const qty = Math.max(0, Math.floor(Number(item.stock_quantity ?? 0)));
  if (qty <= 0 || item.is_available === false) return 'out_of_stock';
  if (qty <= lowThreshold) return 'low_stock';
  return 'in_stock';
}

export function getMaxOrderableQuantity(
  item: MenuStockLike,
  alreadyInCartForSameItem: number = 0
): number {
  const inCart = Math.max(0, Math.floor(Number(alreadyInCartForSameItem || 0)));
  if (item.is_available === false) return 0;
  if (item.track_stock !== true) {
    return Math.max(0, 99 - inCart);
  }
  const available = Math.min(99, Math.max(0, Math.floor(Number(item.stock_quantity ?? 0))));
  return Math.max(0, available - inCart);
}

export function aggregateOrderLines(items: StockOrderLine[]): Map<number, { qty: number; name?: string }> {
  const map = new Map<number, { qty: number; name?: string }>();
  for (const row of items) {
    const id = Number(row.menu_item_id);
    const qty = Math.floor(Number(row.qty));
    if (!Number.isFinite(id) || id <= 0 || !Number.isFinite(qty) || qty <= 0) continue;
    const prev = map.get(id);
    map.set(id, {
      qty: (prev?.qty || 0) + qty,
      name: prev?.name || row.name,
    });
  }
  return map;
}

export function validateOrderItemsStock<T extends MenuStockLike & { id: number; name: string }>(
  menuItems: T[],
  requestedItems: StockOrderLine[]
):
  | { ok: true }
  | {
      ok: false;
      itemId: number;
      itemName: string;
      available: number;
      requested: number;
      message: string;
    } {
  const aggregated = aggregateOrderLines(requestedItems);
  for (const [itemId, req] of aggregated.entries()) {
    const found = menuItems.find((m) => Number(m.id) === itemId);
    if (!found) continue;
    if (found.track_stock === true) {
      const available = Math.max(0, Math.floor(Number(found.stock_quantity ?? 0)));
      if (available < req.qty) {
        return {
          ok: false,
          itemId,
          itemName: found.name,
          available,
          requested: req.qty,
          message:
            available === 0
              ? `เมนู "${found.name}" สินค้าหมดแล้ว กรุณาลบออกจากตะกร้า`
              : `เมนู "${found.name}" คงเหลือเพียง ${available} รายการ (คุณสั่ง ${req.qty} รายการ)`,
        };
      }
    }
  }
  return { ok: true };
}

export function applyLocalStockDeduction<T extends MenuStockLike & { id: number; is_available: boolean }>(
  menuItems: T[],
  requestedItems: StockOrderLine[]
): T[] {
  const aggregated = aggregateOrderLines(requestedItems);
  if (aggregated.size === 0) return menuItems;
  return menuItems.map((item) => {
    const req = aggregated.get(Number(item.id));
    if (!req || item.track_stock !== true) return item;
    const current = Math.max(0, Math.floor(Number(item.stock_quantity ?? 0)));
    const nextQty = Math.max(0, current - req.qty);
    return {
      ...item,
      stock_quantity: nextQty,
      is_available: nextQty === 0 ? false : item.is_available,
    };
  });
}

export function applyLocalStockRestoration<T extends MenuStockLike & { id: number; is_available: boolean }>(
  menuItems: T[],
  restoredItems: StockOrderLine[]
): T[] {
  const aggregated = aggregateOrderLines(restoredItems);
  if (aggregated.size === 0) return menuItems;
  return menuItems.map((item) => {
    const req = aggregated.get(Number(item.id));
    if (!req || item.track_stock !== true) return item;
    const prevQty = Math.max(0, Math.floor(Number(item.stock_quantity ?? 0)));
    const nextQty = prevQty + req.qty;
    return {
      ...item,
      stock_quantity: nextQty,
      is_available: prevQty === 0 && nextQty > 0 ? true : item.is_available,
    };
  });
}
