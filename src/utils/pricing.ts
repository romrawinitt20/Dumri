/**
 * Dumri Pricing & Distance Engine
 * Strictly aligned with Supabase Database functions:
 * - public.fn_delivery_fee(p_distance, 1) & public.pricing_tiers
 * - public.fn_distance_km(a_lat, a_lng, b_lat, b_lng)
 * - public.fn_platform_fee(subtotal)
 */

export const SHOP_COORDINATES: Record<number, { lat: number; lng: number }> = {
  1: { lat: 13.7785, lng: 100.5430 }, // เส้น • สาย • ดึก (อารีย์ ซอย 2)
  2: { lat: 13.7920, lng: 100.5500 }, // NORI LAB (ประดิพัทธ์)
  3: { lat: 13.7730, lng: 100.5400 }, // เบอร์เกอร์ ทรัฟเฟิล คลับ (ราชครู)
  4: { lat: 13.7750, lng: 100.5490 }, // ตำแซ่บ ครกหลวง (ซอยสายลม)
};

/**
 * Calculates Haversine distance in km between two lat/lng coordinates
 * Exactly matches Supabase fn_distance_km(a_lat, a_lng, b_lat, b_lng)
 */
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const d = R * c;
  return Number(d.toFixed(1));
}

/**
 * Calculates delivery fee based on distance in km
 * Strictly matches database public.fn_delivery_fee(d, 1) and public.pricing_tiers:
 * Tier 1 (0.00 - 1.90 km):  Base 15 THB
 * Tier 2 (1.90 - 3.90 km):  Base 25 THB + 1 THB/km from 2.9 km onward
 * Tier 3 (3.90 - 5.80 km):  Base 30 THB
 * Tier 4 (5.80 - 10.80 km): Base 30 THB + 5 THB/km from 5.8 km onward
 * Tier 5 (10.80 - 15.80 km):Base 55 THB + 7 THB/km from 10.8 km onward
 * Tier 6 (> 15.80 km):      Base 90 THB + 10 THB/km from 15.8 km onward
 */
export function calculateDeliveryFee(distanceKm: number): number {
  const d = Math.max(0, Number(distanceKm) || 0);

  if (d <= 1.9) {
    return 15;
  }
  // 2.0 - 2.9 km: 20 THB as requested
  if (d <= 2.9) {
    return 20;
  }
  if (d <= 3.9) {
    const extra = Math.max(0, d - 2.9) * 1.0;
    return Math.floor(25 + extra);
  }
  if (d <= 5.8) {
    return 30;
  }
  if (d <= 10.8) {
    const extra = Math.max(0, d - 5.8) * 5.0;
    return Math.floor(30 + extra);
  }
  if (d <= 15.8) {
    const extra = Math.max(0, d - 10.8) * 7.0;
    return Math.floor(55 + extra);
  }
  // > 15.8 km
  const extra = Math.max(0, d - 15.8) * 10.0;
  return Math.floor(90 + extra);
}

/**
 * Calculates 3-tier Platform Fee:
 * < 200 THB: 2 THB
 * 200 - 499.99 THB: 5 THB
 * >= 500 THB: 7 THB
 */
export function calculatePlatformFee(subtotal: number): number {
  if (subtotal <= 0) return 0;
  if (subtotal < 200) return 2;
  if (subtotal < 500) return 5;
  return 7;
}
