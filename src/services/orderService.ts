import { supabase } from '../lib/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DBOrderItemPayload, DBBundleShopPayload } from '../context/CartContext';
import type { PaymentMethod } from '../types/database.types';
import { DemoStore, type DemoOrder } from './demoStore';
import { MenuService } from './menuService';
import { MerchantProfileService } from './merchantProfileService';
import { StorageUploadService } from './storageUploadService';
import {
  calculateFairMerchantSettlement,
  calculateFoodVat,
  cleanThaiTaxIdDigits,
} from '../utils/vat';
import {
  PlatformSecurityGuard,
} from './platformSecurityGuard';
import {
  calculatePlatformFee,
  calculateMerchantPlatformFee,
  getMerchantGpTier,
  LAUNCH_HUB_COORDINATES,
  MAX_FOOD_DELIVERY_DISTANCE_KM,
  resolveFoodDeliveryDistanceAndFee,
} from '../utils/pricing';
import {
  computeScheduledOrderTimestamps,
  validateScheduledOrderTime,
} from '../utils/scheduledOrder';
import {
  isValidThaiPhone,
  normalizeThaiPhone,
} from '../utils/phoneUtils';

const ORDER_SUMMARY_CACHE_TTL_MS = 60_000;
const ORDER_SUMMARY_CACHE_MAX = 40;
const recentOrderSummaryCache = new Map<number, { summary: any; fetchedAt: number }>();

export function primeOrderSummaryCache(summary: any): void {
  if (!summary || typeof summary !== 'object') return;
  const id = Number(summary.id ?? summary.order?.id);
  if (!Number.isFinite(id) || id <= 0) return;
  if (recentOrderSummaryCache.has(id)) {
    recentOrderSummaryCache.delete(id);
  } else if (recentOrderSummaryCache.size >= ORDER_SUMMARY_CACHE_MAX) {
    const oldestKey = recentOrderSummaryCache.keys().next().value;
    if (oldestKey !== undefined) recentOrderSummaryCache.delete(oldestKey);
  }
  recentOrderSummaryCache.set(id, { summary, fetchedAt: Date.now() });
}

export function getCachedOrderSummarySync(orderId: number): any | null {
  const id = Number(orderId);
  if (!Number.isFinite(id) || id <= 0) return null;
  const entry = recentOrderSummaryCache.get(id);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt >= ORDER_SUMMARY_CACHE_TTL_MS) {
    recentOrderSummaryCache.delete(id);
    return null;
  }
  return entry.summary;
}

export function clearOrderSummaryCache(): void {
  recentOrderSummaryCache.clear();
}

export type OrderQuote = {
  distance_km: number;
  subtotal: number;
  vat_enabled?: boolean;
  vat_rate?: number;
  vat_mode?: 'exclusive' | 'inclusive';
  pre_vat_subtotal?: number;
  vat_amount?: number;
  merchant_tax_id?: string;
  merchant_tax_name?: string;
  merchant_tax_branch?: string;
  delivery_fee: number;
  platform_fee: number;
  total_amount: number;
};

export async function quoteOrder(
  merchantId: number,
  addressId: number,
  items: DBOrderItemPayload[],
  deliveryMode: 'delivery' | 'pickup' = 'delivery',
  customerCoords?: { lat: number; lng: number } | null
): Promise<OrderQuote> {
  const isPickup = deliveryMode === 'pickup';
  const vatCfg = await MerchantProfileService.getMerchantVatConfig(merchantId);

  try {
    const { data, error } = await supabase.rpc('fn_quote_order', {
      p_merchant_id: merchantId,
      p_address_id: addressId,
      p_items: items,
    });

    if (!error && data && data.length > 0) {
      const row = data[0];
      const distance_km = Number(Number(row.distance_km || 0).toFixed(1));
      const subtotal = Number(row.subtotal || 0);
      const vat = calculateFoodVat(subtotal, vatCfg);
      const delivery_fee = isPickup ? 0 : Number(row.delivery_fee || 0);
      const platform_fee = Number(row.platform_fee || 0);
      const total_amount = Number((vat.foodTotalWithVat + delivery_fee + platform_fee).toFixed(2));
      return {
        distance_km,
        subtotal,
        vat_enabled: vat.vatEnabled,
        vat_rate: vat.vatRate,
        vat_mode: vat.vatMode,
        pre_vat_subtotal: vat.preVatAmount,
        vat_amount: vat.vatAmount,
        merchant_tax_id: vat.vatEnabled ? cleanThaiTaxIdDigits(vatCfg.taxId) : '',
        merchant_tax_name: vat.vatEnabled ? vatCfg.taxRegisteredName : '',
        merchant_tax_branch: vat.vatEnabled ? vatCfg.taxBranchCode : '',
        delivery_fee,
        platform_fee,
        total_amount,
      };
    }
  } catch (err: any) {
    console.warn('Supabase quote fallback:', err.message);
  }

  // 1. Calculate REAL distance from live DB merchant coordinates & exact customer coordinates
  const addresses = await DemoStore.getAddresses();
  const addr = addresses.find((a) => a.id === addressId) || addresses[0];
  const shopCoords = await MerchantProfileService.getMerchantCoordinates(merchantId);
  const resolvedCustomerCoords =
    customerCoords && Number.isFinite(customerCoords.lat) && Number.isFinite(customerCoords.lng)
      ? customerCoords
      : addr && Number.isFinite(addr.lat) && Number.isFinite(addr.lng)
        ? { lat: addr.lat, lng: addr.lng }
        : LAUNCH_HUB_COORDINATES.siThat;

  const distQuote = resolveFoodDeliveryDistanceAndFee(shopCoords, resolvedCustomerCoords, deliveryMode);
  const distance_km = distQuote.distanceKm;

  // 2. Calculate delivery fee according to DB pricing_tiers (0 for pickup, real Plan A fee for delivery)
  const delivery_fee = distQuote.deliveryFee;

  // 3. Exact Dumri subtotal (never coerce ฿0 items to ฿60)
  const subtotal = items.reduce((sum, item) => {
    const optExtra = (item.options || []).reduce(
      (s: number, o: { extra_price?: number }) => s + (Number.isFinite(Number(o.extra_price)) ? Math.max(0, Number(o.extra_price)) : 0),
      0
    );
    const itemPrice = typeof item.price === 'number' && Number.isFinite(item.price) ? Math.max(0, item.price) : 60;
    const qty = Number.isFinite(Number(item.quantity)) ? Math.max(1, Math.floor(Number(item.quantity))) : 1;
    return sum + (itemPrice + optExtra) * qty;
  }, 0);

  // 4. Optional Merchant VAT (applied strictly to food subtotal only, NEVER to delivery or platform fee)
  const vat = calculateFoodVat(subtotal, vatCfg);

  // 5. Platform fee (3-tier)
  const platform_fee = calculatePlatformFee(vat.preVatAmount);
  const total_amount = Number((vat.foodTotalWithVat + delivery_fee + platform_fee).toFixed(2));

  return {
    distance_km: isPickup ? 0 : distance_km,
    subtotal: Number(subtotal.toFixed(2)),
    vat_enabled: vat.vatEnabled,
    vat_rate: vat.vatRate,
    vat_mode: vat.vatMode,
    pre_vat_subtotal: vat.preVatAmount,
    vat_amount: vat.vatAmount,
    merchant_tax_id: vat.vatEnabled ? cleanThaiTaxIdDigits(vatCfg.taxId) : '',
    merchant_tax_name: vat.vatEnabled ? vatCfg.taxRegisteredName : '',
    merchant_tax_branch: vat.vatEnabled ? vatCfg.taxBranchCode : '',
    delivery_fee,
    platform_fee,
    total_amount,
  };
}

export async function placeOrder(
  merchantId: number,
  addressId: number,
  items: DBOrderItemPayload[],
  paymentMethod: PaymentMethod,
  note?: string,
  deliveryMode: 'delivery' | 'pickup' = 'delivery',
  options?: {
    discountAmount?: number;
    merchantName?: string;
    customerCoords?: { lat: number; lng: number } | null;
    dropAddress?: string;
    dropDetail?: string;
    contactPhone?: string;
    scheduledFor?: string | null;
  }
): Promise<number> {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('ไม่มีรายการอาหารในตะกร้า กรุณาเลือกอาหารก่อนสั่งซื้อ');
  }

  const isPickup = deliveryMode === 'pickup';
  const effectiveMethod: PaymentMethod = isPickup ? 'promptpay' : paymentMethod;

  // Strict Rule for Pickup: Must pay via system (cannot pay cash on pickup)
  if (isPickup && paymentMethod === 'cash') {
    throw new Error('ออเดอร์รับเองที่ร้าน ต้องชำระเงินผ่านระบบเท่านั้น (ไม่รับชำระเงินสดที่หน้าร้าน)');
  }

  // Resolve customer identity + address BEFORE RPC/fallback so security checks cannot be bypassed
  const addressesPreCheck = await DemoStore.getAddresses();
  const addrPreCheck = addressesPreCheck.find((a) => a.id === addressId) || addressesPreCheck[0];
  let resolvedCustomerId = 0;
  let resolvedCustomerName = addrPreCheck?.contact_name || 'ลูกค้าทั่วไป';
  let profilePhone = '';
  try {
    const rawProfile = await AsyncStorage.getItem('dumri_active_profile');
    if (rawProfile) {
      const p = JSON.parse(rawProfile);
      if (Number(p.id) > 0) resolvedCustomerId = Number(p.id);
      if (p.full_name) resolvedCustomerName = p.full_name;
      if (p.phone) profilePhone = String(p.phone).trim();
    }
  } catch {}
  const candidatePhone =
    options?.contactPhone?.trim() ||
    addrPreCheck?.contact_phone?.trim() ||
    profilePhone;
  if (!resolvedCustomerId) {
    throw new Error('กรุณาเข้าสู่ระบบก่อนทำรายการสั่งซื้อ');
  }
  if (!isValidThaiPhone(candidatePhone)) {
    throw new Error('กรุณาระบุเบอร์โทรศัพท์มือถือไทยที่ติดต่อได้จริง (9–10 หลัก เช่น 0812345678) ก่อนยืนยันคำสั่งซื้อ');
  }
  const resolvedCustomerPhone = normalizeThaiPhone(candidatePhone);

  // Security Check #1 (Anti-Ghost-Ban): Permanently block banned no-show phones (Rule #26)
  await PlatformSecurityGuard.assertCustomerNotBanned(resolvedCustomerPhone);
  if (addrPreCheck?.contact_phone && addrPreCheck.contact_phone !== resolvedCustomerPhone) {
    await PlatformSecurityGuard.assertCustomerNotBanned(addrPreCheck.contact_phone);
  }

  const scheduledForRaw = options?.scheduledFor ? String(options.scheduledFor).trim() : null;
  const scheduledCheck = scheduledForRaw ? validateScheduledOrderTime(scheduledForRaw) : null;
  if (scheduledForRaw && (!scheduledCheck?.valid || !scheduledCheck.timestamps)) {
    throw new Error(scheduledCheck?.error || 'กรุณาเลือกเวลาสั่งล่วงหน้าที่ถูกต้อง');
  }
  const scheduledTimestamps = scheduledCheck?.timestamps || null;

  // Security Check #2 (Anti-Stale-Cart): Block immediate orders if merchant closed their shop
  if (!scheduledTimestamps) {
    const shopIsOpen = await PlatformSecurityGuard.isMerchantOpen(merchantId);
    if (!shopIsOpen) {
      throw new Error('ร้านค้าปิดรับออเดอร์ชั่วคราวแล้ว ไม่สามารถสั่งซื้อได้ในขณะนี้');
    }
  }

  // Preview discount strictly for client pre-flight cash cap; server fn_place_food_order_v2 remains authoritative
  const quote = await quoteOrder(merchantId, addressId, items, deliveryMode, options?.customerCoords);
  if (!isPickup && quote.distance_km > MAX_FOOD_DELIVERY_DISTANCE_KM) {
    throw new Error(
      `อยู่นอกพื้นที่ให้บริการของร้าน (เกิน ${MAX_FOOD_DELIVERY_DISTANCE_KM} กม. — ระยะจริง ${quote.distance_km} กม.) กรุณาปักหมุดภายในระยะ ${MAX_FOOD_DELIVERY_DISTANCE_KM} กม. หรือเปลี่ยนเป็นรับเองที่ร้าน`
    );
  }
  const safeDiscount = Math.max(
    0,
    Math.min(quote.subtotal, Number(options?.discountAmount || 0))
  );
  const netSubtotal = Number(Math.max(0, quote.subtotal - safeDiscount).toFixed(2));
  const preVatSubtotal = Number(quote.pre_vat_subtotal ?? netSubtotal);
  const vatEnabled = Boolean(quote.vat_enabled && Number(quote.vat_amount || 0) > 0);
  const vatRate = vatEnabled ? Number(quote.vat_rate || 0) : 0;
  const vatMode = quote.vat_mode === 'inclusive' ? 'inclusive' : 'exclusive';
  const vatAmount = vatEnabled ? Number(quote.vat_amount || 0) : 0;
  const foodTotalWithVat =
    vatEnabled && vatMode === 'exclusive'
      ? Number((preVatSubtotal + vatAmount).toFixed(2))
      : netSubtotal;
  const netPlatformFee = calculatePlatformFee(preVatSubtotal);
  const netTotalAmount = Number((foodTotalWithVat + quote.delivery_fee + netPlatformFee).toFixed(2));

  // Strict Rule #25: Food delivery cash cap <= 500 THB
  if (!isPickup && effectiveMethod === 'cash' && netTotalAmount > 500) {
    throw new Error('ยอดรวมเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน');
  }

  // Strict Rule #26: Unbanned abusive phones remain PromptPay-only (new customers can now pay cash up to ฿500)
  if (!isPickup && effectiveMethod === 'cash') {
    const cashRestricted =
      (await PlatformSecurityGuard.isPhoneCashRestricted(resolvedCustomerPhone)) ||
      (addrPreCheck?.contact_phone
        ? await PlatformSecurityGuard.isPhoneCashRestricted(addrPreCheck.contact_phone)
        : null);
    if (cashRestricted) {
      throw new Error(
        'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น กรุณาเลือกชำระผ่านพร้อมเพย์ QR (ป้องกันการเทงานเงินสดซ้ำ)'
      );
    }
  }

  // Security Check #3 (Menu Stock Guard): Validate & atomically deduct tracked stock before placing order
  const stockOrderLines = items.map((i) => ({
    menu_item_id: Number(i.item_id),
    qty: Math.max(1, Math.floor(Number(i.quantity) || 1)),
    name: i.name,
  }));
  const stockCheck = await MenuService.deductStockForOrder(merchantId, stockOrderLines);
  if (!stockCheck.ok) {
    throw new Error(stockCheck.message || 'สต็อกสินค้าไม่เพียงพอ กรุณาตรวจสอบรายการอีกครั้ง');
  }

  // Invoke server-authoritative fn_place_food_order_v2 for BOTH delivery (incl. GPS id=999999) AND pickup
  const resolvedDropLat =
    options?.customerCoords?.lat ?? (Number.isFinite(addrPreCheck?.lat) ? addrPreCheck?.lat : null);
  const resolvedDropLng =
    options?.customerCoords?.lng ?? (Number.isFinite(addrPreCheck?.lng) ? addrPreCheck?.lng : null);
  const resolvedDropAddress = options?.dropAddress || addrPreCheck?.address_text || null;
  const resolvedDropDetail = options?.dropDetail || addrPreCheck?.detail || null;
  const resolvedContactPhone = isValidThaiPhone(options?.contactPhone)
    ? normalizeThaiPhone(options?.contactPhone)
    : resolvedCustomerPhone;
  const businessRuleRegex =
    /แบล็คลิสต์|ถูกระงับ|ปิดอยู่|ปิดทำการ|เกิน 500|ไม่สามารถสั่ง|ปิดรับ|ลูกค้าใหม่|บังคับชำระพร้อมเพย์|อยู่นอกพื้นที่|ไม่พร้อมจำหน่าย|รับเองที่ร้าน|สต็อก|คงเหลือ|สั่งล่วงหน้า|72 ชั่วโมง/i;

  try {
    const { data: v2Id, error: v2Err } = await supabase.rpc('fn_place_food_order_v2', {
      p_merchant_id: merchantId,
      p_address_id: isPickup || addressId === 999999 ? null : addressId,
      p_items: items,
      p_payment_method: effectiveMethod,
      p_note: note || '',
      p_delivery_mode: deliveryMode,
      p_drop_lat: isPickup ? null : resolvedDropLat,
      p_drop_lng: isPickup ? null : resolvedDropLng,
      p_drop_address: isPickup ? null : resolvedDropAddress,
      p_drop_detail: isPickup ? null : resolvedDropDetail,
      p_contact_phone: resolvedContactPhone || null,
      p_scheduled_for: scheduledTimestamps ? scheduledTimestamps.scheduledForIso : null,
    });

    if (!v2Err && v2Id) {
      return Number(v2Id);
    }
    throw new Error(
      v2Err?.message || 'ไม่สามารถส่งคำสั่งซื้อไปยังเซิร์ฟเวอร์ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
    );
  } catch (err: any) {
    await MenuService.restoreStockForOrder(merchantId, stockOrderLines);
    if (err?.message) {
      throw err;
    }
    throw new Error('ไม่สามารถส่งคำสั่งซื้อไปยังเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
  }
}

export interface PlaceMultiShopBundleOrderParams {
  shops: DBBundleShopPayload[];
  addressId: number;
  paymentMethod: PaymentMethod;
  note?: string;
  customerCoords?: { lat: number; lng: number } | null;
  dropAddress?: string;
  dropDetail?: string;
  contactPhone?: string;
}

export interface MultiShopBundlePlacedStop {
  order_id: number;
  merchant_id: number;
  shop_name: string;
  sequence: number;
  hop_distance_km: number;
  delivery_fee: number;
  food_total: number;
  platform_fee: number;
  sub_total_amount: number;
}

export interface PlaceMultiShopBundleOrderResult {
  bundleGroupId: string;
  primaryOrderId: number;
  orderIds: number[];
  shopCount: number;
  baseDistanceKm: number;
  baseDeliveryFee: number;
  totalDeliveryFee: number;
  totalFoodAmount: number;
  platformFee: number;
  grandTotal: number;
  stops: MultiShopBundlePlacedStop[];
}

export async function placeMultiShopBundleOrder(
  params: PlaceMultiShopBundleOrderParams
): Promise<PlaceMultiShopBundleOrderResult> {
  if (!Array.isArray(params.shops) || params.shops.length < 1 || params.shops.length > 5) {
    throw new Error('สามารถเลือกสั่งพ่วงได้ตั้งแต่ 1 ถึงสูงสุด 5 ร้านค้าต่อครั้งเท่านั้น');
  }

  const addressesPreCheck = await DemoStore.getAddresses();
  const addrPreCheck =
    addressesPreCheck.find((a) => a.id === params.addressId) || addressesPreCheck[0];
  let resolvedCustomerId = 0;
  let profilePhone = '';
  try {
    const rawProfile = await AsyncStorage.getItem('dumri_active_profile');
    if (rawProfile) {
      const p = JSON.parse(rawProfile);
      if (Number(p.id) > 0) resolvedCustomerId = Number(p.id);
      if (p.phone) profilePhone = String(p.phone).trim();
    }
  } catch {}

  const candidatePhone =
    params.contactPhone?.trim() ||
    addrPreCheck?.contact_phone?.trim() ||
    profilePhone;

  if (!resolvedCustomerId) {
    throw new Error('กรุณาเข้าสู่ระบบก่อนทำรายการสั่งซื้อ');
  }
  if (!isValidThaiPhone(candidatePhone)) {
    throw new Error('กรุณาระบุเบอร์โทรศัพท์มือถือไทยที่ติดต่อได้จริง (9–10 หลัก เช่น 0812345678) ก่อนยืนยันคำสั่งซื้อ');
  }
  const resolvedCustomerPhone = normalizeThaiPhone(candidatePhone);

  await PlatformSecurityGuard.assertCustomerNotBanned(resolvedCustomerPhone);
  if (addrPreCheck?.contact_phone && addrPreCheck.contact_phone !== resolvedCustomerPhone) {
    await PlatformSecurityGuard.assertCustomerNotBanned(addrPreCheck.contact_phone);
  }

  if (params.paymentMethod === 'cash') {
    const cashRestricted =
      (await PlatformSecurityGuard.isPhoneCashRestricted(resolvedCustomerPhone)) ||
      (addrPreCheck?.contact_phone
        ? await PlatformSecurityGuard.isPhoneCashRestricted(addrPreCheck.contact_phone)
        : false);
    if (cashRestricted) {
      throw new Error(
        'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น กรุณาเลือกชำระผ่านพร้อมเพย์ QR'
      );
    }
  }

  const resolvedDropLat =
    params.customerCoords?.lat ?? (Number.isFinite(addrPreCheck?.lat) ? addrPreCheck.lat : null);
  const resolvedDropLng =
    params.customerCoords?.lng ?? (Number.isFinite(addrPreCheck?.lng) ? addrPreCheck.lng : null);
  const resolvedDropAddress = params.dropAddress || addrPreCheck?.address_text || null;
  const resolvedDropDetail = params.dropDetail || addrPreCheck?.detail || null;
  const resolvedContactPhone = isValidThaiPhone(params.contactPhone)
    ? normalizeThaiPhone(params.contactPhone)
    : resolvedCustomerPhone;

  const rpcShopsPayload = params.shops.map((s) => ({
    merchant_id: Number(s.merchant_id),
    note: s.note || '',
    items: (s.items || []).map((it) => ({
      item_id: Number(it.item_id),
      quantity: Math.max(1, Math.floor(Number(it.quantity) || 1)),
      option_ids: Array.isArray(it.option_ids) ? it.option_ids.map(Number) : [],
      note: it.note || '',
    })),
  }));

  const { data, error } = await supabase.rpc('fn_place_multi_shop_food_order', {
    p_shops: rpcShopsPayload,
    p_address_id: params.addressId === 999999 ? null : params.addressId,
    p_payment_method: params.paymentMethod,
    p_note: params.note || '',
    p_drop_lat: resolvedDropLat,
    p_drop_lng: resolvedDropLng,
    p_drop_address: resolvedDropAddress,
    p_drop_detail: resolvedDropDetail,
    p_contact_phone: resolvedContactPhone,
  });

  if (error || !data) {
    throw new Error(
      error?.message ||
        'ไม่สามารถสร้างคำสั่งซื้อพ่วงหลายร้านได้ กรุณาตรวจสอบร้านที่เปิดอยู่และระยะห่างแล้วลองใหม่'
    );
  }

  const res: any = Array.isArray(data) ? data[0] : data;
  const primaryOrderId = Number(res?.primary_order_id || 0);
  if (!primaryOrderId) {
    throw new Error('ระบบไม่ได้ส่งคืนรหัสคำสั่งซื้อหลักของชุดสั่งพ่วง');
  }

  return {
    bundleGroupId: String(res.bundle_group_id || ''),
    primaryOrderId,
    orderIds: Array.isArray(res.order_ids)
      ? res.order_ids.map((oid: any) => Number(oid)).filter((n: number) => n > 0)
      : [primaryOrderId],
    shopCount: Number(res.shop_count || params.shops.length),
    baseDistanceKm: Number(res.base_distance_km || 0),
    baseDeliveryFee: Number(res.base_delivery_fee || 0),
    totalDeliveryFee: Number(res.total_delivery_fee || 0),
    totalFoodAmount: Number(res.total_food_amount || 0),
    platformFee: Number(res.platform_fee ?? 2),
    grandTotal: Number(res.grand_total || 0),
    stops: Array.isArray(res.stops) ? res.stops : [],
  };
}

export async function submitPayment(
  orderId: number,
  paymentMethod: PaymentMethod,
  slipUrl: string,
  slipContentHash?: string,
  bankTransRef?: string
): Promise<number> {
  if (!slipUrl || !slipUrl.trim()) {
    throw new Error('กรุณาแนบรูปสลิปการโอนเงินก่อนยืนยันการชำระเงิน');
  }

  const ordersPre = await DemoStore.getOrders();
  const existingPre = ordersPre.find((o) => Number(o.id) === Number(orderId));
  if (existingPre && ['cancelled', 'merchant_rejected', 'delivered'].includes(existingPre.status)) {
    throw new Error('คำสั่งซื้อนี้ถูกยกเลิกหรือปิดงานแล้ว ไม่สามารถแนบสลิปได้');
  }

  // Security Check #4 (Anti-Slip-Replay): Reject reusing the same PromptPay slip image across different orders
  const slipProof = await PlatformSecurityGuard.checkAndRegisterSlipProof({
    orderId,
    slipUri: slipUrl.trim(),
    amount: existingPre?.total_amount,
    contentHash: slipContentHash,
    bankTransRef,
  });

  const { data, error } = await supabase.rpc('fn_submit_payment', {
    p_order_id: orderId,
    p_method: paymentMethod,
    p_slip_url: slipUrl.trim(),
    p_slip_hash: slipProof.fingerprint,
    p_bank_trans_ref: bankTransRef || null,
  });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถบันทึกหลักฐานการชำระเงินบนเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
  }

  // Keep pending_payment until SlipOK or Admin actually approves payment (prevents fake-slip kitchen cook scam!)
  const orders = await DemoStore.getOrders();
  const existing = orders.find((o) => Number(o.id) === Number(orderId));
  const nextStatus = existing ? existing.status : 'pending_payment';
  await DemoStore.updateOrderStatus(orderId, nextStatus, {
    payment_status: 'pending_verify',
    slip_url: slipUrl.trim(),
  });
  recentOrderSummaryCache.delete(Number(orderId));
  return Number(data || orderId);
}

export async function getOrderDetail(orderId: number | string) {
  const numericId = Number(orderId);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    throw new Error('รหัสคำสั่งซื้อไม่ถูกต้อง');
  }

  let hasLiveSession = false;
  try {
    const { data: sessData } = await supabase.auth.getSession();
    hasLiveSession = Boolean(
      sessData?.session?.user &&
        sessData.session.access_token &&
        !sessData.session.access_token.startsWith('token-')
    );
  } catch {}

  const fetchOrderDetailRpc = async (): Promise<any | null> => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      const rpcPromise = supabase.rpc('fn_order_detail', { p_order_id: numericId });
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Supabase fn_order_detail timeout')), 5000);
      });
      const { data, error }: any = await Promise.race([rpcPromise, timeoutPromise]);
      if (!error && data) {
        return Array.isArray(data) ? data[0] : data;
      }
      return null;
    } catch {
      return null;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  let dbData: any = null;
  let demoFound: DemoOrder | undefined = undefined;

  if (hasLiveSession) {
    // Live session: call authoritative fn_order_detail FIRST without triggering DemoStore.getOrders()
    dbData = await fetchOrderDetailRpc();
    const cachedOrders = DemoStore.getCachedOrdersLocal();
    demoFound = cachedOrders.find((o) => Number(o.id) === numericId);
    if (!dbData && !demoFound) {
      const orders = await DemoStore.getOrders();
      demoFound = orders.find((o) => Number(o.id) === numericId);
    }
  } else {
    const orders = await DemoStore.getOrders();
    demoFound = orders.find((o) => Number(o.id) === numericId);
    dbData = await fetchOrderDetailRpc();
  }

  // 3. Normalize & reconcile fields
  if (demoFound) {
    let hasReview = Boolean(dbData?.has_review);
    if (!dbData) {
      try {
        const reviews = await DemoStore.getReviews(demoFound.merchant_id);
        hasReview = reviews.some((r) => Number(r.order_id) === numericId);
      } catch {}
    }

    const row = dbData || demoFound || {};
    const resolvedServiceType = String(
      dbData?.service_type ||
        (dbData as any)?.order?.service_type ||
        (demoFound as any)?.service_type ||
        demoFound.order_type ||
        ''
    ).toLowerCase();
    const resolvedDeliveryMode =
      (row as any).delivery_mode || (demoFound as any)?.delivery_mode || 'delivery';
    const isPickup = resolvedDeliveryMode === 'pickup';
    const isParcelOrder =
      resolvedServiceType === 'parcel' ||
      resolvedServiceType === 'express' ||
      demoFound.order_type === 'parcel';
    const isRideOrder =
      !isParcelOrder &&
      (resolvedServiceType === 'ride' ||
        demoFound.order_type === 'ride' ||
        Boolean(demoFound.shop_name && demoFound.shop_name.includes('บริการเรียกรถ')));
    const resolvedMerchantId =
      dbData?.merchant_id !== undefined ? dbData.merchant_id : demoFound.merchant_id ?? null;
    const rawSubtotalVal = dbData?.subtotal ?? demoFound.subtotal;
    const orderSubtotal = isRideOrder || isParcelOrder
      ? Number(dbData?.subtotal ?? 0) || 0
      : (Number.isFinite(Number(rawSubtotalVal))
          ? Number(rawSubtotalVal)
          : (demoFound.items || []).reduce((s, it) => s + it.price * it.quantity, 0));
    const rawDeliveryVal = dbData?.delivery_fee ?? demoFound.delivery_fee;
    const orderDeliveryFee = isPickup
      ? 0
      : (rawDeliveryVal !== null && rawDeliveryVal !== undefined && Number.isFinite(Number(rawDeliveryVal))
          ? Number(rawDeliveryVal)
          : (isRideOrder || isParcelOrder ? 20 : 15));
    const rawPlatformVal = dbData?.platform_fee ?? demoFound.platform_fee;
    const orderPlatformFee = Number.isFinite(Number(rawPlatformVal)) ? Number(rawPlatformVal) : 2;
    const coinRedeemed = Number(dbData?.coin_redeemed ?? (demoFound as any)?.coin_redeemed ?? 0);
    const coinDiscountAmount = Number(
      dbData?.coin_discount_amount ?? (demoFound as any)?.coin_discount_amount ?? 0
    );
    const rawTotalVal = dbData?.total_amount ?? demoFound.total_amount;
    const orderTotalAmount = Number.isFinite(Number(rawTotalVal)) && Number(rawTotalVal) > 0
      ? Number(rawTotalVal)
      : Math.max(
          0,
          (isRideOrder || isParcelOrder
            ? orderDeliveryFee + orderPlatformFee
            : orderSubtotal + orderDeliveryFee + orderPlatformFee) - coinDiscountAmount
        );
    const orderPlacedAt = dbData?.placed_at || demoFound.placed_at || new Date().toISOString();
    const orderDropAddress = dbData?.drop_address || demoFound.delivery_address || '';

    const currentStatus = dbData?.status || demoFound.status;
    const currentPaymentStatus = dbData?.payment_status || demoFound.payment_status || 'unpaid';
    const isApproaching = Boolean(demoFound.is_approaching || dbData?.is_approaching);

    const pickupLat = dbData?.pickup_lat ?? demoFound.pickup_lat ?? LAUNCH_HUB_COORDINATES.siThat.lat;
    const pickupLng = dbData?.pickup_lng ?? demoFound.pickup_lng ?? LAUNCH_HUB_COORDINATES.siThat.lng;
    const dropLat = dbData?.drop_lat ?? demoFound.drop_lat ?? pickupLat;
    const dropLng = dbData?.drop_lng ?? demoFound.drop_lng ?? pickupLng;

    const resolvedOrderType =
      (isParcelOrder
        ? 'parcel'
        : isRideOrder
        ? 'ride'
        : demoFound.order_type || 'food');
    const resolvedVehicleType =
      dbData?.vehicle_type || demoFound.vehicle_type || 'motorcycle';
    const resolvedShoppingItems = Array.isArray(dbData?.shopping_items)
      ? dbData.shopping_items
      : Array.isArray((demoFound as any)?.shopping_items)
      ? (demoFound as any).shopping_items
      : [];
    const resolvedShopName = dbData?.shop_name || demoFound.shop_name || 'ร้านอาหาร Dumri';
    const resolvedShopAddress = demoFound.shop_address || dbData?.pickup_address || '';
    const resolvedMerchantPhone = dbData?.shop_phone || dbData?.merchant_phone || '';
    const resolvedRiderId = dbData?.rider_id ?? demoFound.rider_id;
    const resolvedRiderName = resolvedRiderId
      ? (dbData?.rider_name || (demoFound as any)?.rider_name || null)
      : null;
    const resolvedRiderPhone = resolvedRiderId
      ? (dbData?.rider_phone || (demoFound as any)?.rider_phone || null)
      : null;
    const resolvedRiderPlate = resolvedRiderId
      ? (dbData?.rider_plate || (demoFound as any)?.rider_plate || null)
      : null;
    const resolvedRiderModel = resolvedRiderId
      ? (dbData?.rider_model || (demoFound as any)?.rider_model || null)
      : null;
    const resolvedRiderAvatarUrl = resolvedRiderId
      ? (dbData?.rider_avatar_url || (demoFound as any)?.rider_avatar_url || null)
      : null;
    const resolvedRiderRatingAvg = resolvedRiderId
      ? Number(dbData?.rider_rating_avg ?? (demoFound as any)?.rider_rating_avg ?? 0)
      : 0;
    const resolvedRiderRatingCount = resolvedRiderId
      ? Number(dbData?.rider_rating_count ?? (demoFound as any)?.rider_rating_count ?? 0)
      : 0;
    const resolvedCustomerName = dbData?.customer_name || demoFound.customer_name || 'ลูกค้า Dumri';
    const resolvedCustomerAvatarUrl =
      dbData?.customer_avatar_url || (demoFound as any)?.customer_avatar_url || null;
    const resolvedMerchantAvatarUrl =
      dbData?.merchant_avatar_url || (demoFound as any)?.merchant_avatar_url || null;

    const formatTimelineTime = (iso?: string | null): string => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    };

    const resolvedTimeline = Array.isArray(dbData?.timeline)
      ? dbData.timeline
      : isPickup
        ? [
            { status: 'placed', title: 'สั่งซื้อสำเร็จ', time: formatTimelineTime(dbData?.placed_at || orderPlacedAt) },
            { status: 'merchant_accepted', title: 'ยืนยันร้าน', time: formatTimelineTime(dbData?.accepted_at) },
            { status: 'preparing', title: 'กำลังเตรียม', time: formatTimelineTime(dbData?.accepted_at) },
            { status: 'ready_for_pickup', title: 'พร้อมรับที่ร้าน', time: formatTimelineTime(dbData?.ready_at || demoFound.ready_at) },
            { status: 'delivered', title: 'รับอาหารแล้ว', time: formatTimelineTime(dbData?.delivered_at || demoFound.completed_at) },
          ]
        : [
            { status: 'placed', title: 'สั่งซื้อสำเร็จ', time: formatTimelineTime(dbData?.placed_at || orderPlacedAt) },
            { status: 'merchant_accepted', title: 'ร้านค้ารับออเดอร์', time: formatTimelineTime(dbData?.accepted_at) },
            { status: 'preparing', title: 'กำลังปรุงอาหาร', time: formatTimelineTime(dbData?.accepted_at) },
            { status: 'rider_assigned', title: 'ไรเดอร์รับงาน', time: formatTimelineTime(demoFound.rider_accepted_at || dbData?.rider_accepted_at) },
            { status: 'delivering', title: 'กำลังนำส่ง', time: formatTimelineTime(dbData?.picked_up_at) },
            { status: 'delivered', title: 'ส่งเรียบร้อย', time: formatTimelineTime(dbData?.delivered_at || demoFound.completed_at) },
          ];

    const resolvedOrderNo = dbData?.order_no || demoFound.order_no || `DMR-${demoFound.id}`;
    const resolvedDropDetail = dbData?.drop_detail ?? demoFound.delivery_detail;
    const resolvedContactPhone =
      dbData?.contact_phone ||
      dbData?.customer_phone ||
      (demoFound.customer_phone && demoFound.customer_phone !== '-' ? demoFound.customer_phone : '');
    const resolvedItems =
      Array.isArray(dbData?.items) && dbData.items.length > 0
        ? dbData.items.map((it: any, idx: number) => {
            const qty = Number(it.quantity ?? it.qty ?? 1) || 1;
            const unitPrice = Number(it.price ?? it.unit_price ?? 0) || 0;
            const lineTotal =
              it.line_total != null && Number.isFinite(Number(it.line_total))
                ? Number(it.line_total)
                : unitPrice * qty;
            return {
              id: Number(it.id || idx + 1),
              item_name: String(it.item_name || it.name || 'รายการสินค้า'),
              quantity: qty,
              price: unitPrice,
              line_total: lineTotal,
              note: it.note || '',
              options: Array.isArray(it.options)
                ? it.options.map((opt: any) =>
                    typeof opt === 'string'
                      ? opt
                      : opt?.option_name || opt?.name || String(opt)
                  )
                : [],
            };
          })
        : Array.isArray(demoFound.items) && demoFound.items.length > 0
        ? (demoFound.items || []).map((item, idx) => ({
            id: idx + 1,
            item_name: item.name,
            quantity: item.quantity,
            price: item.price,
            line_total: item.price * item.quantity,
            note: item.note,
            options: (item.options || []).map((opt: any) =>
              typeof opt === 'string' ? opt : opt?.name || String(opt)
            ),
          }))
        : resolvedShoppingItems.map((si: any, idx: number) => ({
            id: idx + 1,
            item_name: String(si?.name || si?.item_name || 'รายการสินค้า'),
            quantity: Math.max(1, Number(si?.quantity ?? si?.qty ?? 1) || 1),
            price: 0,
            line_total: 0,
            note: si?.note || '',
            options: [],
          }));

    const resolvedMerchantPlatformFee = !resolvedMerchantId
      ? 0
      : Number(dbData?.merchant_platform_fee ?? demoFound.merchant_platform_fee ?? 2);

    const resolvedMerchantDetail = {
      id: demoFound.id,
      order_no: resolvedOrderNo,
      order_type: resolvedOrderType,
      service_type: resolvedServiceType || resolvedOrderType,
      delivery_mode: (row as any).delivery_mode || (demoFound as any)?.delivery_mode || 'delivery',
      vehicle_type: resolvedVehicleType,
      status: currentStatus,
      customer_id: dbData?.customer_id ?? demoFound.customer_id,
      merchant_id: resolvedMerchantId,
      rider_id: resolvedRiderId,
      subtotal: orderSubtotal,
      vat_enabled: Boolean((row as any).vat_enabled ?? (demoFound as any)?.vat_enabled ?? false),
      vat_rate: Number((row as any).vat_rate ?? (demoFound as any)?.vat_rate ?? 0),
      vat_mode: ((row as any).vat_mode || (demoFound as any)?.vat_mode || 'exclusive') as 'exclusive' | 'inclusive',
      pre_vat_subtotal: Number((row as any).pre_vat_subtotal ?? (demoFound as any)?.pre_vat_subtotal ?? orderSubtotal),
      vat_amount: Number((row as any).vat_amount ?? (demoFound as any)?.vat_amount ?? 0),
      delivery_fee: orderDeliveryFee,
      platform_fee: orderPlatformFee,
      merchant_platform_fee: resolvedMerchantPlatformFee,
      coin_redeemed: coinRedeemed,
      coin_discount_amount: coinDiscountAmount,
      shopping_items: resolvedShoppingItems,
      merchant_promotion_id: dbData?.merchant_promotion_id ?? (demoFound as any).merchant_promotion_id ?? null,
      merchant_discount_amount: Number(
        dbData?.merchant_discount_amount ?? (demoFound as any).merchant_discount_amount ?? 0
      ),
      merchant_promotion_title:
        dbData?.merchant_promotion_title ?? (demoFound as any).merchant_promotion_title ?? null,
      merchant_free_item_name:
        dbData?.merchant_free_item_name ?? (demoFound as any).merchant_free_item_name ?? null,
      total_amount: orderTotalAmount,
      payment_method: demoFound.payment_method || 'promptpay',
      payment_status: currentPaymentStatus,
      has_pending_payment: Boolean(dbData?.has_pending_payment),
      latest_payment_status: dbData?.latest_payment_status || null,
      refund_status: dbData?.refund_status || null,
      refund_amount: Number(dbData?.refund_amount ?? 0),
      bundle_coins_restored: Number(dbData?.bundle_coins_restored ?? 0),
      pickup_photo_url: dbData?.pickup_photo_url || (demoFound as any).pickup_photo_url || null,
      delivery_photo_url: dbData?.delivery_photo_url || (demoFound as any).delivery_photo_url || null,
      return_shop_photo_url: dbData?.return_shop_photo_url || (demoFound as any).return_shop_photo_url || null,
      slip_url: demoFound.slip_url || dbData?.slip_url,
      shop_name: resolvedShopName,
      shop_address: resolvedShopAddress,
      pickup_address: resolvedShopAddress,
      drop_address: orderDropAddress,
      delivery_address: orderDropAddress,
      pickup_lat: pickupLat,
      pickup_lng: pickupLng,
      drop_lat: dropLat,
      drop_lng: dropLng,
      drop_detail: resolvedDropDetail,
      contact_phone: resolvedContactPhone,
      distance_km: Number(dbData?.distance_km ?? demoFound.distance_km) || 0,
      placed_at: orderPlacedAt,
      created_at: orderPlacedAt,
      is_scheduled: Boolean(dbData?.is_scheduled || demoFound.is_scheduled),
      scheduled_for: dbData?.scheduled_for || demoFound.scheduled_for || null,
      merchant_alert_at:
        dbData?.merchant_alert_at ||
        demoFound.merchant_alert_at ||
        (dbData?.scheduled_for || demoFound.scheduled_for
          ? computeScheduledOrderTimestamps(dbData?.scheduled_for || demoFound.scheduled_for!)
              ?.merchantAlertAtIso || null
          : null),
      rider_dispatch_at:
        dbData?.rider_dispatch_at ||
        demoFound.rider_dispatch_at ||
        (dbData?.scheduled_for || demoFound.scheduled_for
          ? computeScheduledOrderTimestamps(dbData?.scheduled_for || demoFound.scheduled_for!)
              ?.riderDispatchAtIso || null
          : null),
      merchant_scheduled_notified_at:
        dbData?.merchant_scheduled_notified_at || demoFound.merchant_scheduled_notified_at || null,
      rider_scheduled_dispatched_at:
        dbData?.rider_scheduled_dispatched_at || demoFound.rider_scheduled_dispatched_at || null,
      accepted_at: dbData?.accepted_at || demoFound.accepted_at || null,
      ready_at: dbData?.ready_at || demoFound.ready_at || null,
      picked_up_at: dbData?.picked_up_at || demoFound.picked_up_at || null,
      delivered_at: dbData?.delivered_at || demoFound.completed_at || null,
      merchant_name: resolvedShopName,
      merchant_phone: resolvedMerchantPhone,
      shop_phone: resolvedMerchantPhone,
      merchant_avatar_url: resolvedMerchantAvatarUrl,
      customer_name: resolvedCustomerName,
      customer_avatar_url: resolvedCustomerAvatarUrl,
      rider_name: resolvedRiderName,
      rider_phone: resolvedRiderPhone,
      rider_plate: resolvedRiderPlate,
      rider_model: resolvedRiderModel,
      rider_avatar_url: resolvedRiderAvatarUrl,
      rider_rating_avg: resolvedRiderRatingAvg,
      rider_rating_count: resolvedRiderRatingCount,
      has_review: Boolean(dbData?.has_review || hasReview),
      is_approaching: isApproaching,
      approaching_at: dbData?.approaching_at || demoFound.approaching_at,
      cancel_reason: dbData?.cancel_reason || demoFound.cancel_reason,
      bundle_group_id: dbData?.bundle_group_id || (demoFound as any)?.bundle_group_id || null,
      bundle_sequence: Number(dbData?.bundle_sequence ?? (demoFound as any)?.bundle_sequence ?? 1),
      bundle_shop_count: Number(dbData?.bundle_shop_count ?? (demoFound as any)?.bundle_shop_count ?? 1),
      bundle_hop_distance_km: Number(dbData?.bundle_hop_distance_km ?? 0),
      bundle_hop_fee: Number(dbData?.bundle_hop_fee ?? 0),
      bundle_payable_total: Number(dbData?.bundle_payable_total ?? orderTotalAmount),
      bundle_orders: Array.isArray(dbData?.bundle_orders) ? dbData.bundle_orders : [],
      items: resolvedItems,
      order: {
        id: demoFound.id,
        order_no: resolvedOrderNo,
        order_type: resolvedOrderType,
        service_type: resolvedServiceType || resolvedOrderType,
        merchant_id: resolvedMerchantId,
        delivery_mode: (row as any).delivery_mode || (demoFound as any)?.delivery_mode || 'delivery',
        vehicle_type: resolvedVehicleType,
        status: currentStatus,
        subtotal: orderSubtotal,
        vat_enabled: Boolean((row as any).vat_enabled ?? (demoFound as any)?.vat_enabled ?? false),
        vat_rate: Number((row as any).vat_rate ?? (demoFound as any)?.vat_rate ?? 0),
        vat_mode: ((row as any).vat_mode || (demoFound as any)?.vat_mode || 'exclusive') as 'exclusive' | 'inclusive',
        pre_vat_subtotal: Number((row as any).pre_vat_subtotal ?? (demoFound as any)?.pre_vat_subtotal ?? orderSubtotal),
        vat_amount: Number((row as any).vat_amount ?? (demoFound as any)?.vat_amount ?? 0),
        delivery_fee: orderDeliveryFee,
        platform_fee: orderPlatformFee,
        merchant_platform_fee: resolvedMerchantPlatformFee,
        coin_redeemed: coinRedeemed,
        coin_discount_amount: coinDiscountAmount,
        shopping_items: resolvedShoppingItems,
        merchant_promotion_id: dbData?.merchant_promotion_id ?? (demoFound as any).merchant_promotion_id ?? null,
        merchant_discount_amount: Number(
          dbData?.merchant_discount_amount ?? (demoFound as any).merchant_discount_amount ?? 0
        ),
        merchant_promotion_title:
          dbData?.merchant_promotion_title ?? (demoFound as any).merchant_promotion_title ?? null,
        merchant_free_item_name:
          dbData?.merchant_free_item_name ?? (demoFound as any).merchant_free_item_name ?? null,
        total_amount: orderTotalAmount,
        payment_method: demoFound.payment_method || 'promptpay',
        payment_status: currentPaymentStatus,
        has_pending_payment: Boolean(dbData?.has_pending_payment),
        latest_payment_status: dbData?.latest_payment_status || null,
        refund_status: dbData?.refund_status || null,
      refund_amount: Number(dbData?.refund_amount ?? 0),
      bundle_coins_restored: Number(dbData?.bundle_coins_restored ?? 0),
        pickup_photo_url: dbData?.pickup_photo_url || (demoFound as any).pickup_photo_url || null,
        delivery_photo_url: dbData?.delivery_photo_url || (demoFound as any).delivery_photo_url || null,
        return_shop_photo_url: dbData?.return_shop_photo_url || (demoFound as any).return_shop_photo_url || null,
        slip_url: demoFound.slip_url,
        pickup_address: resolvedShopAddress,
        drop_address: orderDropAddress,
        delivery_address: orderDropAddress,
        pickup_lat: pickupLat,
        pickup_lng: pickupLng,
        drop_lat: dropLat,
        drop_lng: dropLng,
        drop_detail: resolvedDropDetail,
        distance_km: Number(dbData?.distance_km ?? demoFound.distance_km) || 0,
        placed_at: orderPlacedAt,
        created_at: orderPlacedAt,
        is_scheduled: Boolean(dbData?.is_scheduled || demoFound.is_scheduled),
        scheduled_for: dbData?.scheduled_for || demoFound.scheduled_for || null,
        merchant_alert_at:
          dbData?.merchant_alert_at ||
          demoFound.merchant_alert_at ||
          (dbData?.scheduled_for || demoFound.scheduled_for
            ? computeScheduledOrderTimestamps(dbData?.scheduled_for || demoFound.scheduled_for!)
                ?.merchantAlertAtIso || null
            : null),
        rider_dispatch_at:
          dbData?.rider_dispatch_at ||
          demoFound.rider_dispatch_at ||
          (dbData?.scheduled_for || demoFound.scheduled_for
            ? computeScheduledOrderTimestamps(dbData?.scheduled_for || demoFound.scheduled_for!)
                ?.riderDispatchAtIso || null
            : null),
        merchant_scheduled_notified_at:
          dbData?.merchant_scheduled_notified_at || demoFound.merchant_scheduled_notified_at || null,
        rider_scheduled_dispatched_at:
          dbData?.rider_scheduled_dispatched_at || demoFound.rider_scheduled_dispatched_at || null,
        accepted_at: dbData?.accepted_at || demoFound.accepted_at || null,
        ready_at: dbData?.ready_at || demoFound.ready_at || null,
        picked_up_at: dbData?.picked_up_at || demoFound.picked_up_at || null,
        delivered_at: dbData?.delivered_at || demoFound.completed_at || null,
        merchant_name: resolvedShopName,
        merchant_phone: resolvedMerchantPhone,
        shop_phone: resolvedMerchantPhone,
        merchant_avatar_url: resolvedMerchantAvatarUrl,
        customer_name: resolvedCustomerName,
        customer_avatar_url: resolvedCustomerAvatarUrl,
        rider_name: resolvedRiderName,
        rider_phone: resolvedRiderPhone,
        rider_plate: resolvedRiderPlate,
        rider_model: resolvedRiderModel,
        rider_avatar_url: resolvedRiderAvatarUrl,
        rider_rating_avg: resolvedRiderRatingAvg,
        rider_rating_count: resolvedRiderRatingCount,
        is_approaching: isApproaching,
        approaching_at: demoFound.approaching_at,
        bundle_group_id: dbData?.bundle_group_id || (demoFound as any)?.bundle_group_id || null,
        bundle_sequence: Number(dbData?.bundle_sequence ?? (demoFound as any)?.bundle_sequence ?? 1),
        bundle_shop_count: Number(dbData?.bundle_shop_count ?? (demoFound as any)?.bundle_shop_count ?? 1),
        bundle_hop_distance_km: Number(dbData?.bundle_hop_distance_km ?? 0),
        bundle_hop_fee: Number(dbData?.bundle_hop_fee ?? 0),
        bundle_payable_total: Number(dbData?.bundle_payable_total ?? orderTotalAmount),
        bundle_orders: Array.isArray(dbData?.bundle_orders) ? dbData.bundle_orders : [],
      },
      timeline: resolvedTimeline,
    };
    primeOrderSummaryCache(resolvedMerchantDetail);
    return resolvedMerchantDetail;
  }

  if (dbData) {
    const row = dbData;
    const rawSubtotal = Number((row as any).subtotal ?? (row as any).order?.subtotal ?? 0);
    const resolvedDeliveryMode =
      (row as any).delivery_mode ||
      (row as any).order?.delivery_mode ||
      (demoFound as any)?.delivery_mode ||
      'delivery';
    const resolvedVatEnabled = Boolean(
      (row as any).vat_enabled ?? (row as any).order?.vat_enabled ?? false
    );
    const resolvedVatRate = Number(
      (row as any).vat_rate ?? (row as any).order?.vat_rate ?? 0
    );
    const resolvedVatMode = (
      (row as any).vat_mode ||
      (row as any).order?.vat_mode ||
      'exclusive'
    ) as 'exclusive' | 'inclusive';
    const resolvedPreVatSubtotal = Number(
      (row as any).pre_vat_subtotal ??
        (row as any).order?.pre_vat_subtotal ??
        rawSubtotal
    );
    const resolvedVatAmount = Number(
      (row as any).vat_amount ?? (row as any).order?.vat_amount ?? 0
    );
    const resolvedMerchantDiscount = Number(
      (row as any).merchant_discount_amount ??
        (row as any).order?.merchant_discount_amount ??
        0
    );
    const resolvedMerchantPromoTitle =
      (row as any).merchant_promotion_title ??
      (row as any).order?.merchant_promotion_title ??
      null;
    const dbServiceType = String(
      (row as any).service_type || (row as any).order?.service_type || (row as any).order_type || 'food'
    ).toLowerCase();
    const dbOrderType =
      dbServiceType === 'express' ? 'parcel' : dbServiceType;
    const dbShoppingItems = Array.isArray((row as any).shopping_items)
      ? (row as any).shopping_items
      : Array.isArray((row as any).order?.shopping_items)
      ? (row as any).order.shopping_items
      : [];
    const dbItems =
      Array.isArray(dbData.items) && dbData.items.length > 0
        ? dbData.items
        : dbShoppingItems.map((si: any, idx: number) => ({
            id: idx + 1,
            item_name: String(si?.name || si?.item_name || 'รายการสินค้า'),
            quantity: Math.max(1, Number(si?.quantity ?? si?.qty ?? 1) || 1),
            price: 0,
            line_total: 0,
            note: si?.note || '',
            options: [],
          }));
    const dbCoinRedeemed = Number(
      (row as any).coin_redeemed ?? (row as any).order?.coin_redeemed ?? 0
    );
    const dbCoinDiscount = Number(
      (row as any).coin_discount_amount ?? (row as any).order?.coin_discount_amount ?? 0
    );
    const dbMerchantFee = !(row as any).merchant_id
      ? 0
      : Number((row as any).merchant_platform_fee ?? 2);

    const resolvedDbDetail = {
      ...dbData,
      service_type: dbServiceType,
      order_type: dbData.order_type || dbOrderType,
      shopping_items: dbShoppingItems,
      items: dbItems,
      coin_redeemed: dbCoinRedeemed,
      coin_discount_amount: dbCoinDiscount,
      merchant_platform_fee: dbMerchantFee,
      delivery_mode: resolvedDeliveryMode,
      vat_enabled: resolvedVatEnabled,
      vat_rate: resolvedVatRate,
      vat_mode: resolvedVatMode,
      pre_vat_subtotal: resolvedPreVatSubtotal,
      vat_amount: resolvedVatAmount,
      merchant_discount_amount: resolvedMerchantDiscount,
      merchant_promotion_title: resolvedMerchantPromoTitle,
      has_pending_payment: Boolean(dbData.has_pending_payment),
      latest_payment_status: dbData.latest_payment_status || null,
      refund_status: dbData.refund_status || null,
      refund_amount: Number(dbData.refund_amount ?? 0),
      bundle_coins_restored: Number(dbData.bundle_coins_restored ?? 0),
      pickup_photo_url: dbData.pickup_photo_url || null,
      delivery_photo_url: dbData.delivery_photo_url || null,
      return_shop_photo_url: dbData.return_shop_photo_url || null,
      rider_avatar_url: dbData.rider_avatar_url || null,
      rider_rating_avg: Number(dbData.rider_rating_avg || 0),
      rider_rating_count: Number(dbData.rider_rating_count || 0),
      rider_model: dbData.rider_model || null,
      customer_name: dbData.customer_name || 'ลูกค้า Dumri',
      customer_avatar_url: dbData.customer_avatar_url || null,
      merchant_avatar_url: dbData.merchant_avatar_url || null,
      order: {
        ...(dbData.order || dbData),
        service_type: dbServiceType,
        order_type: (dbData.order || dbData)?.order_type || dbOrderType,
        shopping_items: dbShoppingItems,
        items: dbItems,
        coin_redeemed: dbCoinRedeemed,
        coin_discount_amount: dbCoinDiscount,
        merchant_platform_fee: dbMerchantFee,
        delivery_mode: resolvedDeliveryMode,
        vat_enabled: resolvedVatEnabled,
        vat_rate: resolvedVatRate,
        vat_mode: resolvedVatMode,
        pre_vat_subtotal: resolvedPreVatSubtotal,
        vat_amount: resolvedVatAmount,
        merchant_discount_amount: resolvedMerchantDiscount,
        merchant_promotion_title: resolvedMerchantPromoTitle,
        has_pending_payment: Boolean(dbData.has_pending_payment),
        latest_payment_status: dbData.latest_payment_status || null,
        refund_status: dbData.refund_status || null,
      refund_amount: Number(dbData.refund_amount ?? 0),
      bundle_coins_restored: Number(dbData.bundle_coins_restored ?? 0),
        pickup_photo_url: dbData.pickup_photo_url || null,
        delivery_photo_url: dbData.delivery_photo_url || null,
        return_shop_photo_url: dbData.return_shop_photo_url || null,
        rider_avatar_url: dbData.rider_avatar_url || null,
        rider_model: dbData.rider_model || null,
        customer_name: dbData.customer_name || 'ลูกค้า Dumri',
        customer_avatar_url: dbData.customer_avatar_url || null,
        merchant_avatar_url: dbData.merchant_avatar_url || null,
      },
    };
    primeOrderSummaryCache(resolvedDbDetail);
    return resolvedDbDetail;
  }

  throw new Error(`ไม่พบข้อมูลคำสั่งซื้อ #${orderId}`);
}

export async function cancelOrderByCustomer(orderId: number | string, reason: string): Promise<void> {
  const numericId = Number(orderId);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    throw new Error('รหัสคำสั่งซื้อไม่ถูกต้อง');
  }

  // Rule #26: Customer can cancel ONLY before merchant accepts (status in 'placed', 'pending_payment').
  // For paid pre-acceptance orders, fn_cancel_order_by_customer atomically restores stock and queues refund_requests.
  const orders = await DemoStore.getOrders();
  const current = orders.find((o) => Number(o.id) === numericId);
  if (current) {
    if (current.status !== 'placed' && current.status !== 'pending_payment') {
      throw new Error('ร้านค้ากดรับออเดอร์และเริ่มดำเนินการแล้ว ไม่สามารถยกเลิกคำสั่งซื้อได้');
    }
  }

  const { error } = await supabase.rpc('fn_cancel_order_by_customer', {
    p_order_id: numericId,
    p_reason: reason,
  });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถยกเลิกคำสั่งซื้อบนเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
  }

  await DemoStore.updateOrderStatus(numericId, 'cancelled', {
    cancel_reason: reason,
    ...(current?.payment_status === 'paid' ? ({ refund_status: 'requested' } as any) : {}),
  });
  recentOrderSummaryCache.delete(numericId);
}

export async function cancelBundleUnacceptedOrdersByCustomer(
  bundleGroupId: string,
  reason: string
): Promise<{ cancelled_order_ids: number[]; cancelled_count: number }> {
  const cleanGroup = String(bundleGroupId || '').trim();
  if (!cleanGroup) {
    throw new Error('ไม่พบรหัสชุดคำสั่งซื้อพ่วง');
  }
  const { data, error } = await supabase.rpc('fn_cancel_bundle_unaccepted_orders_by_customer', {
    p_bundle_group_id: cleanGroup,
    p_reason: reason,
  });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถยกเลิกร้านที่ยังไม่กดรับในชุดสั่งพ่วงได้');
  }
  const cancelledIds: number[] = Array.isArray((data as any)?.cancelled_order_ids)
    ? (data as any).cancelled_order_ids.map((id: any) => Number(id)).filter((id: number) => id > 0)
    : [];
  for (const cid of cancelledIds) {
    await DemoStore.updateOrderStatus(cid, 'cancelled', { cancel_reason: reason }).catch(() => {});
  }
  return {
    cancelled_order_ids: cancelledIds,
    cancelled_count: Number((data as any)?.cancelled_count || cancelledIds.length),
  };
}

export async function requestOrderRefund(
  orderId: number | string,
  reason: string
): Promise<{ success: boolean; status?: string; refund_id?: number; message?: string }> {
  const numericId = Number(orderId);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    throw new Error('รหัสคำสั่งซื้อไม่ถูกต้อง');
  }
  const { data, error } = await supabase.rpc('fn_customer_request_refund', {
    p_order_id: numericId,
    p_reason: (reason || 'ขอคืนเงินออเดอร์ที่ถูกยกเลิก').trim(),
  });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถส่งคำขอคืนเงินได้ กรุณาลองใหม่อีกครั้ง');
  }
  return (data || { success: true }) as any;
}

export async function getOrderRefundStatus(orderId: number | string): Promise<{
  status: string | null;
  amount?: number;
  note?: string | null;
  created_at?: string | null;
} | null> {
  const numericId = Number(orderId);
  if (!Number.isFinite(numericId) || numericId <= 0) return null;
  const { data, error } = await supabase.rpc('fn_customer_refund_status', {
    p_order_id: numericId,
  });
  if (error || !data) return null;
  return data as any;
}

export interface AdminRefundRequestItem {
  refund_id: number;
  order_id: number;
  order_no: string | null;
  order_status?: string | null;
  shop_name?: string | null;
  payment_id: number;
  payment_method?: string | null;
  customer_id: number;
  customer_name: string;
  customer_phone?: string | null;
  amount: number;
  reason: string;
  refund_status: 'requested' | 'refunded' | 'rejected' | string;
  requested_at: string;
  resolved_at?: string | null;
  resolved_by?: number | null;
  resolved_by_name?: string | null;
  external_reference?: string | null;
  admin_note?: string | null;
}

export async function listAdminRefundRequests(
  status?: 'all' | 'requested' | 'refunded' | 'rejected',
  limit: number = 100
): Promise<AdminRefundRequestItem[]> {
  const { data, error } = await supabase.rpc('fn_admin_list_refund_requests_v2', {
    p_status: status && status !== 'all' ? status : null,
    p_limit: Math.max(1, Math.min(200, limit)),
  });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถโหลดรายการคำขอคืนเงินได้');
  }
  return Array.isArray(data) ? (data as AdminRefundRequestItem[]) : [];
}

export async function resolveAdminRefundRequest(params: {
  refundId: number;
  refunded: boolean;
  externalReference?: string;
  note?: string;
}): Promise<void> {
  const { error } = await supabase.rpc('fn_admin_resolve_refund', {
    p_refund_id: params.refundId,
    p_refunded: params.refunded,
    p_external_reference: params.externalReference?.trim() || null,
    p_note: params.note?.trim() || null,
  });
  if (error) {
    throw new Error(error.message || 'ไม่สามารถดำเนินการคำขอคืนเงินได้');
  }
}

export interface PlaceServiceOrderPayload {
  serviceType: 'ride' | 'parcel';
  vehicleType: 'motorcycle' | 'car';
  pickupLat: number;
  pickupLng: number;
  pickupAddress: string;
  dropLat: number;
  dropLng: number;
  dropAddress: string;
  dropDetail?: string;
  contactPhone?: string;
  paymentMethod: PaymentMethod;
  distanceKm: number;
  parcelWeightKg?: number;
  shoppingItems?: Array<{ name: string; quantity: string | number }>;
  note?: string;
}

export interface PlaceServiceOrderResult {
  orderId: number;
  orderNo: string;
  distanceKm: number;
  deliveryFee: number;
  platformFee: number;
  totalAmount: number;
  status: string;
}

export async function placeServiceOrder(
  payload: PlaceServiceOrderPayload
): Promise<PlaceServiceOrderResult> {
  const { data, error } = await supabase.rpc('fn_place_service_order', {
    p_service_type: payload.serviceType,
    p_vehicle_type: payload.vehicleType,
    p_pickup_lat: payload.pickupLat,
    p_pickup_lng: payload.pickupLng,
    p_pickup_address: payload.pickupAddress,
    p_drop_lat: payload.dropLat,
    p_drop_lng: payload.dropLng,
    p_drop_address: payload.dropAddress,
    p_drop_detail: payload.dropDetail || null,
    p_contact_phone: payload.contactPhone || null,
    p_payment_method: payload.paymentMethod,
    p_distance_km: payload.distanceKm,
    p_parcel_weight_kg: payload.parcelWeightKg ?? 0,
    p_shopping_items: payload.shoppingItems || [],
    p_note: payload.note || null,
  });

  if (error) {
    throw new Error(error.message || 'ไม่สามารถสร้างคำสั่งบริการบนฐานข้อมูลกลางได้');
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.order_id) {
    throw new Error('ระบบไม่ได้ส่งคืนหมายเลขคำสั่งซื้อจากฐานข้อมูลกลาง');
  }

  return {
    orderId: Number(row.order_id),
    orderNo: String(row.order_no || `DMR-${row.order_id}`),
    distanceKm: Number(row.distance_km || payload.distanceKm),
    deliveryFee: Number(row.delivery_fee || 0),
    platformFee: Number(row.platform_fee || 2),
    totalAmount: Number(row.total_amount || 0),
    status: String(row.status || 'placed'),
  };
}

export async function uploadPaymentSlip(
  userId: number,
  orderId: number,
  fileUri: string,
  _fileExt: string = 'jpg',
  base64?: string | null
): Promise<string> {
  if (!fileUri || !fileUri.trim()) {
    throw new Error('กรุณาเลือกรูปภาพสลิปการโอนเงิน');
  }

  const uploaded = await StorageUploadService.uploadCustomerPaymentSlip(
    userId,
    orderId,
    fileUri,
    base64
  );
  // Return storage object path (matches fn_submit_payment regex `^<userId>/<orderId>/[^/]+$`)
  return uploaded.path;
}

export async function updateOrderStatus(orderId: number | string, status: any, patch?: any) {
  recentOrderSummaryCache.delete(Number(orderId));
  return DemoStore.updateOrderStatus(orderId, status, patch);
}

export const OrderService = {
  quoteOrder,
  placeOrder,
  placeMultiShopBundleOrder,
  placeServiceOrder,
  submitPayment,
  getOrderDetail,
  cancelOrderByCustomer,
  cancelBundleUnacceptedOrdersByCustomer,
  uploadPaymentSlip,
  updateOrderStatus,
  primeOrderSummaryCache,
  getCachedOrderSummarySync,
  clearOrderSummaryCache,
};
