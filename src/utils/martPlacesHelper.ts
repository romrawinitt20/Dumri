export interface MartOrderedPlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  orderCount: number;
}

/**
 * Extracts a clean store name & address from `orders.pickup_address` saved by Mart orders.
 */
export function parseMartPickupLabel(pickupAddress: string): { name: string; address: string } {
  const raw = String(pickupAddress || '').trim();
  if (!raw) {
    return { name: '', address: '' };
  }

  const parenMatch = raw.match(/^บริการฝากซื้อของ\s*\(([^)]+)\)/);
  const parts = raw.split(' — ');
  const name = (parenMatch?.[1] || parts[0] || raw).trim();
  const rawAddr = (parts.length > 1 ? parts.slice(1).join(' — ') : raw).trim();
  const address = rawAddr.replace(/\s*\(จุดสังเกต\/แผง:[^)]*\)\s*$/, '').trim();

  return { name, address };
}

/**
 * Builds a Mart place entry directly from customer-typed text + active map coordinates.
 */
export function buildTypedShopMarket(
  queryText: string,
  coords: { lat: number; lng: number },
  addressFallback?: string
): {
  id: string;
  name: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
} {
  const cleanName = String(queryText || '').trim();
  const safeLat = Number.isFinite(coords.lat) ? coords.lat : 16.9688;
  const safeLng = Number.isFinite(coords.lng) ? coords.lng : 103.2185;
  const cleanAddr =
    String(addressFallback || '').trim() ||
    `ปักหมุดจุดซื้อตามตำแหน่งร้านบนแผนที่ (${safeLat.toFixed(5)}, ${safeLng.toFixed(5)})`;

  return {
    id: `typed-${Date.now()}`,
    name: cleanName,
    category: 'ร้านค้าที่ลูกค้าพิมพ์/ปักหมุดเอง',
    address: cleanAddr,
    lat: safeLat,
    lng: safeLng,
  };
}
