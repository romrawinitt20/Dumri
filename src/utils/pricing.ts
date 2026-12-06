/**
 * Dumri Pricing & Distance Engine
 * Strictly aligned with Supabase Database functions (`fn_delivery_fee` & `pricing_tiers`) and Founder Rules:
 * 1. Food Delivery (ส่งอาหาร — แบบ A 7-tier smooth continuous DB schedule, zero jumps):
 *    - 0.00 - 1.00 km  : 15 THB flat
 *    - 1.01 - 1.50 km  : 15 THB + 1 THB per 100m (1.1=16 .. 1.5=20)
 *    - 1.51 - 2.50 km  : 20 THB + 1 THB per 200m (1.7=21, 1.9=22, 2.1=23, 2.3=24, 2.5=25)
 *    - 2.51 - 5.00 km  : 25 THB + 1 THB per 500m (3.0=26, 3.5=27, 4.0=28, 4.5=29, 5.0=30)
 *    - 5.01 - 10.00 km : 30 THB + 5 THB/km (6.0=35, 7.0=40, 10.0=55)
 *    - 10.01 - 15.00 km: 55 THB + 7 THB/km (12.0=69, 15.0=90)
 *    - > 15.00 km      : 90 THB + 10 THB/km (16.0=100, 20.0=140)
 * 2. Ride / Mart / Parcel (เรียกรถ, ฝากซื้อของ, ส่งพัสดุ):
 *    - Motorcycle: starts at 20 THB (0 - 1.0 km), +5 THB/extra km
 *    - Car: starts at 35 THB (0 - 1.0 km), +10 THB/extra km
 *    - Overweight (> 20 kg): +5 THB/extra kg (rounded up)
 * 3. Customer platform fee: 2 THB fixed (adjustable via Super Admin settings)
 * 4. Launch area default hub: อ.ศรีธาตุ (อุดรธานี) & อ.ท่าคันโท (กาฬสินธุ์)
 */

import { PlatformSettingsService } from '../services/platformSettingsService';

// Launch Hub Coordinates: อ.ศรีธาตุ (อุดรธานี) & อ.ท่าคันโท (กาฬสินธุ์)
export const LAUNCH_HUB_COORDINATES = {
  siThat: { lat: 16.9688, lng: 103.2185 },
  thaKhantho: { lat: 16.9412, lng: 103.2498 },
};

// Zero hardcoded mock shop coordinates — live coordinates come exclusively from Supabase `fn_get_public_merchant` / `fn_list_public_merchants`.
export const SHOP_COORDINATES: Record<number, { lat: number; lng: number }> = {};

export const MAX_FOOD_DELIVERY_DISTANCE_KM = 25;

/**
 * Returns the default Si That launch-hub map center ONLY when no live DB merchant coordinates are available.
 * NEVER fabricates synthetic shop-ID coordinate tables or fake offset coordinates.
 */
export function getShopCoordinates(
  _merchantId?: number | null,
  _userLat?: number | null,
  _userLng?: number | null
): { lat: number; lng: number } {
  return { ...LAUNCH_HUB_COORDINATES.siThat };
}

export interface FoodDeliveryDistanceQuote {
  distanceKm: number;
  deliveryFee: number;
  realDeliveryFee: number;
  isOutOfRange: boolean;
  outOfRangeMessage: string;
}

/**
 * Single Source of Truth for Customer <-> Shop Food Delivery distance & fee across ALL screens.
 * - Always computes REAL Haversine distance rounded to 0.1 km (matching Supabase `fn_distance_km`).
 * - Always computes REAL Plan A delivery fee for that exact distance (even when > 25 km).
 * - Flags `isOutOfRange = true` when `deliveryMode === 'delivery'` and `distanceKm > 25`.
 */
export function resolveFoodDeliveryDistanceAndFee(
  shopCoords: { lat: number; lng: number },
  customerCoords: { lat: number; lng: number },
  deliveryMode: 'delivery' | 'pickup' = 'delivery'
): FoodDeliveryDistanceQuote {
  const distanceKm = calculateDistanceKm(
    shopCoords.lat,
    shopCoords.lng,
    customerCoords.lat,
    customerCoords.lng
  );
  const realDeliveryFee = calculateFoodDeliveryFee(distanceKm);
  const isPickup = deliveryMode === 'pickup';
  const isOutOfRange = !isPickup && distanceKm > MAX_FOOD_DELIVERY_DISTANCE_KM;
  return {
    distanceKm,
    deliveryFee: isPickup ? 0 : realDeliveryFee,
    realDeliveryFee,
    isOutOfRange,
    outOfRangeMessage: isOutOfRange
      ? `อยู่นอกพื้นที่ให้บริการของร้าน (เกิน ${MAX_FOOD_DELIVERY_DISTANCE_KM} กม.)`
      : '',
  };
}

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
  const clampedA = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
  const d = R * c;
  return Number.isFinite(d) ? Number(d.toFixed(1)) : 0;
}

/**
 * Canonical Plan A Smooth 7-Tier Food Delivery Pricing Table
 * (strictly mirrored with Supabase `public.pricing_tiers` v1 & `public.fn_delivery_fee`)
 */
export const FOOD_DELIVERY_TIERS = [
  { minKm: 0.0, maxKm: 1.0, baseFare: 15, baseAtKm: null, perKmRate: 0, label: '0 - 1.0 กม.', detail: '15 บาท คงที่' },
  { minKm: 1.0, maxKm: 1.5, baseFare: 15, baseAtKm: 1.0, perKmRate: 10, label: '1.01 - 1.5 กม.', detail: '15฿ + 1฿ ทุก 100 ม. (ถึง 20฿)' },
  { minKm: 1.5, maxKm: 2.5, baseFare: 20, baseAtKm: 1.5, perKmRate: 5, label: '1.51 - 2.5 กม.', detail: '20฿ + 1฿ ทุก 200 ม. (ถึง 25฿)' },
  { minKm: 2.5, maxKm: 5.0, baseFare: 25, baseAtKm: 2.5, perKmRate: 2, label: '2.51 - 5.0 กม.', detail: '25฿ + 1฿ ทุก 500 ม. (ถึง 30฿)' },
  { minKm: 5.0, maxKm: 10.0, baseFare: 30, baseAtKm: 5.0, perKmRate: 5, label: '5.01 - 10.0 กม.', detail: '30฿ + 5฿/กม. (ถึง 55฿)' },
  { minKm: 10.0, maxKm: 15.0, baseFare: 55, baseAtKm: 10.0, perKmRate: 7, label: '10.01 - 15.0 กม.', detail: '55฿ + 7฿/กม. (ถึง 90฿)' },
  { minKm: 15.0, maxKm: null, baseFare: 90, baseAtKm: 15.0, perKmRate: 10, label: 'มากกว่า 15.0 กม.', detail: '90฿ + 10฿/กม.' },
] as const;

/**
 * Calculates Food Delivery fee matching live Supabase `public.fn_delivery_fee(p_distance)` bit-for-bit (Plan A).
 */
export function calculateFoodDeliveryFee(distanceKm: number): number {
  const rawD = Number(distanceKm);
  const d = Number.isFinite(rawD) ? Math.min(5000, Math.max(0, rawD)) : 0;

  if (d <= 1.0) {
    return 15;
  }
  if (d <= 1.5) {
    const extraMeters = Math.round(Math.max(0, d - 1.0) * 1000);
    return 15 + Math.ceil(extraMeters / 100);
  }
  if (d <= 2.5) {
    const extraMeters = Math.round(Math.max(0, d - 1.5) * 1000);
    return 20 + Math.ceil(extraMeters / 200);
  }
  if (d <= 5.0) {
    const extraMeters = Math.round(Math.max(0, d - 2.5) * 1000);
    return 25 + Math.ceil(extraMeters / 500);
  }
  if (d <= 10.0) {
    const extraKm = Math.max(0, d - 5.0);
    return Math.trunc(Number((30 + extraKm * 5).toFixed(6)));
  }
  if (d <= 15.0) {
    const extraKm = Math.max(0, d - 10.0);
    return Math.trunc(Number((55 + extraKm * 7).toFixed(6)));
  }
  const extraKm = Math.max(0, d - 15.0);
  return Math.trunc(Number((90 + extraKm * 10).toFixed(6)));
}

/**
 * Calculates delivery fee based on service type, distance in km, vehicle, and optional parcel weight in kg.
 * - Food delivery (`serviceType = 'food'`, default): follows 8-tier DB formula starting at 15 THB (0 - 1.0 km).
 * - Ride / Mart / Parcel (`serviceType = 'ride' | 'mart' | 'parcel'` or `vehicleType = 'car'`):
 *   - Motorcycle: Base 20 THB (0 - 1.0 km) + 5 THB per extra km (adjustable by Super Admin)
 *   - Car / Large Parcel: Base 35 THB (0 - 1.0 km) + 10 THB per extra km (adjustable by Super Admin)
 *   - Overweight Surcharge (> 20 kg): +5 THB per extra kg (rounded up)
 * - Rider payout: 100% of delivery fee
 */
export function calculateDeliveryFee(
  distanceKm: number,
  vehicleType: 'bike' | 'car' = 'bike',
  weightKg: number = 0,
  serviceType: 'food' | 'ride' | 'mart' | 'parcel' = 'food'
): number {
  const rawD = Number(distanceKm);
  const d = Number.isFinite(rawD) ? Math.min(5000, Math.max(0, rawD)) : 0;
  const rawW = Number(weightKg);
  const w = Number.isFinite(rawW) ? Math.min(500, Math.max(0, rawW)) : 0;
  const weightSurcharge = w > 20 ? Math.ceil(w - 20) * 5 : 0;

  if (serviceType === 'food' && vehicleType === 'bike' && w <= 0) {
    return calculateFoodDeliveryFee(d);
  }

  const settings = PlatformSettingsService.getSettingsSync();
  const baseKm = 1.0;

  if (vehicleType === 'car') {
    const baseFare = Number.isFinite(Number(settings.ride_car_base_fare)) ? Number(settings.ride_car_base_fare) : 35;
    const ratePerKm = Number.isFinite(Number(settings.ride_car_km_rate)) ? Number(settings.ride_car_km_rate) : 10;
    const distanceFare = d > baseKm ? Math.ceil(d - baseKm) * ratePerKm : 0;
    return baseFare + distanceFare + weightSurcharge;
  }

  // Ride / Mart / Parcel Motorcycle Rate: starts at 20 THB (0 - 1.0 km) + 5 THB/km
  const bikeBaseFare = Number.isFinite(Number(settings.ride_bike_base_fare)) ? Number(settings.ride_bike_base_fare) : 20;
  const bikeRatePerKm = Number.isFinite(Number(settings.ride_bike_km_rate)) ? Number(settings.ride_bike_km_rate) : 5;
  const bikeDistanceFare = d > baseKm ? Math.ceil(d - baseKm) * bikeRatePerKm : 0;

  return bikeBaseFare + bikeDistanceFare + weightSurcharge;
}

/**
 * Returns human-readable breakdown text of delivery fare
 */
export function getDeliveryFeeBreakdown(
  distanceKm: number,
  vehicleType: 'bike' | 'car' = 'bike',
  weightKg: number = 0,
  serviceType: 'food' | 'ride' | 'mart' | 'parcel' = 'food'
): string {
  const rawD = Number(distanceKm);
  const d = Number.isFinite(rawD) ? Math.min(500, Math.max(0, rawD)) : 0;
  const rawW = Number(weightKg);
  const w = Number.isFinite(rawW) ? Math.min(500, Math.max(0, rawW)) : 0;
  const weightSuffix =
    w > 20 ? ` + ค่าน้ำหนักส่วนเกิน ${Math.ceil(w - 20)} กก. × 5฿` : '';

  if (serviceType === 'food' && vehicleType === 'bike' && w <= 0) {
    if (d <= 1.0) return 'ส่งอาหารเริ่มต้น 15 บาท (0 - 1.0 กม.)';
    if (d <= 1.5) return `ส่งอาหาร 15฿ + ${Math.ceil(Math.round((d - 1.0) * 1000) / 100)}฿ (+1฿ ทุก 100 ม.)`;
    if (d <= 2.5) return `ส่งอาหาร 20฿ + ${Math.ceil(Math.round((d - 1.5) * 1000) / 200)}฿ (+1฿ ทุก 200 ม.)`;
    if (d <= 5.0) return `ส่งอาหาร 25฿ + ${Math.ceil(Math.round((d - 2.5) * 1000) / 500)}฿ (+1฿ ทุก 500 ม.)`;
    if (d <= 10.0) return 'ส่งอาหาร 30฿ + 5฿/กม. (ช่วง 5.01 - 10.0 กม.)';
    if (d <= 15.0) return 'ส่งอาหาร 55฿ + 7฿/กม. (ช่วง 10.01 - 15.0 กม.)';
    return 'ส่งอาหาร 90฿ + 10฿/กม. (เกิน 15.0 กม.)';
  }

  const settings = PlatformSettingsService.getSettingsSync();
  if (vehicleType === 'car') {
    const baseFare = Number.isFinite(Number(settings.ride_car_base_fare)) ? Number(settings.ride_car_base_fare) : 35;
    const rate = Number.isFinite(Number(settings.ride_car_km_rate)) ? Number(settings.ride_car_km_rate) : 10;
    const baseText =
      d <= 1.0
        ? `ค่าเริ่มต้น ${baseFare} บาท (1 กม. แรก)`
        : `ค่าเริ่มต้น ${baseFare} บาท + ${Math.ceil(d - 1.0)} กม. × ${rate} บาท/กม.`;
    return `${baseText}${weightSuffix}`;
  }
  const bikeBase = Number.isFinite(Number(settings.ride_bike_base_fare)) ? Number(settings.ride_bike_base_fare) : 20;
  const bikeRate = Number.isFinite(Number(settings.ride_bike_km_rate)) ? Number(settings.ride_bike_km_rate) : 5;
  const bikeText =
    d <= 1.0
      ? `ค่าเริ่มต้น ${bikeBase} บาท (1 กม. แรก)`
      : `ค่าเริ่มต้น ${bikeBase} บาท + ${Math.ceil(d - 1.0)} กม. × ${bikeRate} บาท/กม.`;
  return `${bikeText}${weightSuffix}`;
}

/**
 * Customer Fixed Platform Fee Fallback Constant:
 * ลูกค้าจ่ายแค่ออเดอร์ละ 2 บาทเท่านั้น (Fixed 2 THB per order for customers)
 */
export const CUSTOMER_PLATFORM_FEE = 2;

/**
 * Calculates Customer Platform Fee dynamically from Super Admin live settings:
 * ลูกค้าจ่ายเพียงออเดอร์ละ 2 บาท (หรือตามที่ Super Admin ตั้งค่าไว้)
 */
export function calculateCustomerPlatformFee(subtotal: number): number {
  return PlatformSettingsService.calculateCustomerPlatformFee(subtotal);
}

/**
 * Calculates Merchant Platform Fee dynamically from Super Admin live settings (ขั้นบันได / คงที่ / ยกเว้น):
 * - ยอดขายอาหาร < 200 THB: 2 THB (ค่าเริ่มต้น)
 * - ยอดขายอาหาร 200 - 499.99 THB: 5 THB (ค่าเริ่มต้น)
 * - ยอดขายอาหาร >= 500 THB: 7 THB (ค่าเริ่มต้น)
 */
export function calculateMerchantPlatformFee(subtotal: number): number {
  return PlatformSettingsService.calculateMerchantPlatformFee(subtotal);
}

/**
 * Calculates Net Merchant Payout after deducting live GP and Platform Fee:
 * ร้านค้ารับสุทธิ = ยอดขายอาหาร - GP% - ค่าบริการระบบ
 */
export function calculateMerchantPayout(
  subtotal: number,
  monthlyOrdersOrGpPercent?: number
): {
  gpPercent: number;
  gpAmount: number;
  merchantPlatformFee: number;
  merchantPayout: number;
  tierInfo?: import('../services/platformSettingsService').MerchantGpTierInfo;
} {
  return PlatformSettingsService.calculateMerchantPayout(subtotal, monthlyOrdersOrGpPercent);
}

/**
 * Resolves Merchant Tiered GP Rate based on monthly order count:
 * - 0 - 499 orders: Tier 1 (ร้านใหม่ 5%)
 * - 500 - 999 orders: Tier 2 (ร้านทั่วไป 7%)
 * - 1,000+ orders: Tier 3 (ร้านยอดนิยม 10%)
 */
export function getMerchantGpTier(monthlyOrders: number = 0) {
  return PlatformSettingsService.getMerchantGpTier(monthlyOrders);
}

/**
 * Calculates Platform Fee for customer (retained for backward compatibility):
 * ลูกค้าจ่ายแค่ออเดอร์ละ 2 บาทเท่านั้น
 */
export function calculatePlatformFee(subtotal: number): number {
  return calculateCustomerPlatformFee(subtotal);
}
