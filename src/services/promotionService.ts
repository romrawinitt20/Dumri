import { supabase } from '../lib/supabase';
import type { StorePromotion, PromotionType, PromoDiscountUnit } from '../types/database.types';
import type { AppLanguage } from '../i18n/customerTranslations';

export const DEFAULT_MERCHANT_PROMOTIONS: StorePromotion[] = [];

type PromotionListener = (promos: StorePromotion[], merchantId?: number) => void;
const listeners: Set<PromotionListener> = new Set();
const PROMO_CACHE_TTL_MS = 30_000;
const cacheByMerchant = new Map<number, StorePromotion[]>();
const promoFetchedAt = new Map<number, number>();
const inFlightPromos = new Map<number, Promise<StorePromotion[]>>();
const activePromoCache = new Map<number, { items: StorePromotion[]; fetchedAt: number }>();
const inFlightActivePromos = new Map<number, Promise<StorePromotion[]>>();
let allActivePromoCache: { map: Record<number, StorePromotion[]>; fetchedAt: number } | null = null;
let inFlightAllActivePromos: Promise<Record<number, StorePromotion[]>> | null = null;
let promoCacheVersion = 0;

function invalidatePromotionCaches(merchantId?: number) {
  promoCacheVersion += 1;
  if (merchantId) {
    promoFetchedAt.delete(merchantId);
    activePromoCache.delete(merchantId);
  } else {
    promoFetchedAt.clear();
    activePromoCache.clear();
  }
  allActivePromoCache = null;
}

function mapRow(row: any): StorePromotion {
  return {
    id: Number(row.id),
    merchant_id: Number(row.merchant_id),
    title: String(row.title || ''),
    description: String(row.description || ''),
    promo_type: String(row.promo_type || 'min_spend_discount') as PromotionType,
    discount_value: Number(row.discount_value || 0),
    discount_unit:
      row.discount_unit === 'percent' || row.promo_type === 'percent_discount'
        ? 'percent'
        : 'baht',
    min_order_amount: Number(row.min_order_amount || 0),
    target_menu_ids: Array.isArray(row.target_menu_ids)
      ? row.target_menu_ids.map((id: any) => Number(id)).filter((n: number) => Number.isFinite(n) && n > 0)
      : [],
    free_item_name: row.free_item_name ? String(row.free_item_name) : undefined,
    is_active: Boolean(row.is_active),
    starts_at: row.starts_at ? String(row.starts_at) : null,
    ends_at: row.ends_at ? String(row.ends_at) : null,
    view_count: Number(row.view_count || 0),
    unique_viewer_count: Number(row.unique_viewer_count || 0),
    order_used_count: Number(row.order_used_count || 0),
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

export function isPromotionWithinWindow(p: StorePromotion, nowMs = Date.now()): boolean {
  if (!p.is_active) return false;
  if (p.starts_at) {
    const s = Date.parse(p.starts_at);
    if (Number.isFinite(s) && s > nowMs) return false;
  }
  if (p.ends_at) {
    const e = Date.parse(p.ends_at);
    if (Number.isFinite(e) && e < nowMs) return false;
  }
  return true;
}

export function getPromotionTypeLabel(type: PromotionType, lang: AppLanguage = 'th'): string {
  if (lang === 'en') {
    switch (type) {
      case 'item_special_price':
        return 'Item Discount';
      case 'percent_discount':
        return 'Spend & Save %';
      case 'buy_x_get_free':
        return 'Free Gift';
      case 'fixed_discount':
      case 'min_spend_discount':
      default:
        return 'Instant Discount';
    }
  }
  switch (type) {
    case 'item_special_price':
      return 'ลดราคาเมนู';
    case 'percent_discount':
      return 'สั่งครบลด %';
    case 'buy_x_get_free':
      return 'สั่งครบแถมฟรี';
    case 'fixed_discount':
    case 'min_spend_discount':
    default:
      return 'สั่งครบลดทันที';
  }
}

export function getItemPromoDiscountAmount(
  unitPrice: number,
  promo: Pick<StorePromotion, 'promo_type' | 'discount_value' | 'discount_unit'>
): number {
  const rawVal = Math.max(0, Number(promo.discount_value || 0));
  const safePrice = Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 0;
  if (promo.promo_type === 'item_special_price' && promo.discount_unit === 'percent') {
    const pct = Math.min(100, rawVal);
    const amount = Math.round(safePrice * (pct / 100) * 100) / 100;
    return safePrice > 0 ? Math.min(safePrice, amount) : 0;
  }
  return safePrice > 0 ? Math.min(safePrice, rawVal) : rawVal;
}

export function getItemPromoShortBadge(
  promo: Pick<StorePromotion, 'promo_type' | 'discount_value' | 'discount_unit'>,
  lang: AppLanguage = 'th'
): string {
  const val = Number(promo.discount_value || 0);
  if (promo.discount_unit === 'percent') {
    return lang === 'en' ? `-${val}%` : `ลด ${val}%`;
  }
  return lang === 'en' ? `-฿${val.toLocaleString('en-US')}` : `ลด ฿${val.toLocaleString('en-US')}`;
}

export function getPromotionSummaryText(p: StorePromotion, lang: AppLanguage = 'th'): string {
  if (lang === 'en') {
    if (p.promo_type === 'item_special_price') {
      const count = p.target_menu_ids?.length || 0;
      const val = Number(p.discount_value || 0);
      const unitTxt =
        p.discount_unit === 'percent'
          ? `${val}% off/item`
          : `฿${val.toLocaleString('en-US')} off/item`;
      return `${unitTxt}${count > 0 ? ` (${count} ${count === 1 ? 'item' : 'items'})` : ''}`;
    }
    if (p.promo_type === 'percent_discount') {
      const min = Number(p.min_order_amount || 0);
      return `${min > 0 ? `Min ฿${min} • ` : ''}${Number(p.discount_value || 0)}% off`;
    }
    if (p.promo_type === 'buy_x_get_free') {
      const min = Number(p.min_order_amount || 0);
      return `${min > 0 ? `Min ฿${min} • ` : ''}Free ${p.free_item_name || 'gift item'}`;
    }
    const min = Number(p.min_order_amount || 0);
    return `${min > 0 ? `Min ฿${min} • ` : ''}฿${Number(p.discount_value || 0).toLocaleString('en-US')} off`;
  }
  if (p.promo_type === 'item_special_price') {
    const count = p.target_menu_ids?.length || 0;
    const val = Number(p.discount_value || 0);
    const unitTxt = p.discount_unit === 'percent' ? `ลด ${val}%/ชิ้น` : `ลด ฿${val.toLocaleString('en-US')}/ชิ้น`;
    return `${unitTxt}${count > 0 ? ` (${count} เมนู)` : ''}`;
  }
  if (p.promo_type === 'percent_discount') {
    const min = Number(p.min_order_amount || 0);
    return `${min > 0 ? `สั่งครบ ฿${min} ` : ''}ลด ${Number(p.discount_value || 0)}%`;
  }
  if (p.promo_type === 'buy_x_get_free') {
    const min = Number(p.min_order_amount || 0);
    return `${min > 0 ? `สั่งครบ ฿${min} ` : ''}แถมฟรี ${p.free_item_name || 'ของแถมจากร้าน'}`;
  }
  const min = Number(p.min_order_amount || 0);
  return `${min > 0 ? `สั่งครบ ฿${min} ` : ''}ลด ฿${Number(p.discount_value || 0).toLocaleString('en-US')}`;
}

export class PromotionService {
  static clearMemoryCache(): void {
    promoCacheVersion += 1;
    cacheByMerchant.clear();
    promoFetchedAt.clear();
    inFlightPromos.clear();
    activePromoCache.clear();
    inFlightActivePromos.clear();
    allActivePromoCache = null;
    inFlightAllActivePromos = null;
  }

  static subscribe(listener: PromotionListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  private static notifyListeners(promos: StorePromotion[], merchantId?: number) {
    if (merchantId) {
      cacheByMerchant.set(merchantId, promos);
    }
    listeners.forEach((fn) => {
      try {
        fn(promos, merchantId);
      } catch (err) {
        console.warn('Error in promotion listener:', err);
      }
    });
  }

  /**
   * Fetch all promotions for a merchant directly from live Supabase (30s TTL + in-flight dedup)
   */
  static async getPromotions(merchantId: number): Promise<StorePromotion[]> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return [];
    const fetchedAt = promoFetchedAt.get(merchantId) || 0;
    if (fetchedAt > 0 && Date.now() - fetchedAt < PROMO_CACHE_TTL_MS) {
      return cacheByMerchant.get(merchantId) || [];
    }
    const inFlight = inFlightPromos.get(merchantId);
    if (inFlight) {
      return inFlight;
    }

    const startVersion = promoCacheVersion;
    const flight = (async () => {
      const { data, error } = await supabase
        .from('merchant_promotions')
        .select(
          'id, merchant_id, title, description, promo_type, discount_value, discount_unit, min_order_amount, target_menu_ids, free_item_name, is_active, starts_at, ends_at, view_count, unique_viewer_count, order_used_count, created_at, updated_at'
        )
        .eq('merchant_id', merchantId)
        .order('is_active', { ascending: false })
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('PromotionService.getPromotions warning:', error.message);
        return cacheByMerchant.get(merchantId) || [];
      }
      const mapped = (data || []).map(mapRow);
      if (promoCacheVersion === startVersion) {
        cacheByMerchant.set(merchantId, mapped);
        promoFetchedAt.set(merchantId, Date.now());
      }
      return mapped;
    })().finally(() => {
      if (inFlightPromos.get(merchantId) === flight) {
        inFlightPromos.delete(merchantId);
      }
    });
    inFlightPromos.set(merchantId, flight);
    return flight;
  }

  /**
   * Fetch currently active & in-window promotions for a merchant (30s TTL + in-flight dedup)
   */
  static async getActivePromotions(merchantId: number): Promise<StorePromotion[]> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return [];
    const cached = activePromoCache.get(merchantId);
    if (cached && Date.now() - cached.fetchedAt < PROMO_CACHE_TTL_MS) {
      return cached.items;
    }
    const inFlight = inFlightActivePromos.get(merchantId);
    if (inFlight) {
      return inFlight;
    }

    const startVersion = promoCacheVersion;
    const flight = (async () => {
      const { data, error } = await supabase
        .from('merchant_promotions')
        .select(
          'id, merchant_id, title, description, promo_type, discount_value, discount_unit, min_order_amount, target_menu_ids, free_item_name, is_active, starts_at, ends_at, view_count, unique_viewer_count, order_used_count, created_at, updated_at'
        )
        .eq('merchant_id', merchantId)
        .eq('is_active', true)
        .order('created_at', { ascending: false });

      if (error) {
        return (cacheByMerchant.get(merchantId) || []).filter((p) => isPromotionWithinWindow(p));
      }
      const nowMs = Date.now();
      const filtered = (data || []).map(mapRow).filter((p) => isPromotionWithinWindow(p, nowMs));
      if (promoCacheVersion === startVersion) {
        activePromoCache.set(merchantId, { items: filtered, fetchedAt: nowMs });
      }
      return filtered;
    })().finally(() => {
      if (inFlightActivePromos.get(merchantId) === flight) {
        inFlightActivePromos.delete(merchantId);
      }
    });
    inFlightActivePromos.set(merchantId, flight);
    return flight;
  }

  /**
   * Batch fetch active in-window promotions for multiple merchants in ONE query for uncached IDs.
   */
  static async getActivePromotionsForMerchants(
    merchantIds: ReadonlyArray<number>
  ): Promise<Record<number, StorePromotion[]>> {
    const result: Record<number, StorePromotion[]> = {};
    const missingIds: number[] = [];
    const nowMs = Date.now();
    const seen = new Set<number>();

    for (const rawId of merchantIds || []) {
      const id = Number(rawId);
      if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      const cached = activePromoCache.get(id);
      if (cached && nowMs - cached.fetchedAt < PROMO_CACHE_TTL_MS) {
        result[id] = cached.items;
      } else {
        missingIds.push(id);
      }
    }

    if (missingIds.length === 0) {
      return result;
    }

    const startVersion = promoCacheVersion;
    const { data, error } = await supabase
      .from('merchant_promotions')
      .select(
        'id, merchant_id, title, description, promo_type, discount_value, discount_unit, min_order_amount, target_menu_ids, free_item_name, is_active, starts_at, ends_at, view_count, unique_viewer_count, order_used_count, created_at, updated_at'
      )
      .in('merchant_id', missingIds)
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    const grouped: Record<number, StorePromotion[]> = {};
    for (const id of missingIds) grouped[id] = [];

    if (!error && Array.isArray(data)) {
      const checkMs = Date.now();
      for (const raw of data) {
        const p = mapRow(raw);
        if (!isPromotionWithinWindow(p, checkMs)) continue;
        if (!grouped[p.merchant_id]) grouped[p.merchant_id] = [];
        grouped[p.merchant_id].push(p);
      }
      for (const id of missingIds) {
        if (promoCacheVersion === startVersion) {
          activePromoCache.set(id, { items: grouped[id], fetchedAt: checkMs });
        }
        result[id] = grouped[id];
      }
    } else {
      for (const id of missingIds) {
        result[id] = (cacheByMerchant.get(id) || []).filter((p) => isPromotionWithinWindow(p, nowMs));
      }
    }

    return result;
  }

  /**
   * Fetch active in-window promotions across all merchants for customer promotions listing (30s TTL + dedup)
   */
  static async getAllActivePromotionsMap(): Promise<Record<number, StorePromotion[]>> {
    if (allActivePromoCache && Date.now() - allActivePromoCache.fetchedAt < PROMO_CACHE_TTL_MS) {
      return allActivePromoCache.map;
    }
    if (inFlightAllActivePromos) {
      return inFlightAllActivePromos;
    }

    const startVersion = promoCacheVersion;
    const flight = (async () => {
      const map: Record<number, StorePromotion[]> = {};
      const { data, error } = await supabase
        .from('merchant_promotions')
        .select(
          'id, merchant_id, title, description, promo_type, discount_value, discount_unit, min_order_amount, target_menu_ids, free_item_name, is_active, starts_at, ends_at, view_count, unique_viewer_count, order_used_count, created_at, updated_at'
        )
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(200);

      if (error || !Array.isArray(data)) return map;
      const nowMs = Date.now();
      for (const raw of data) {
        const p = mapRow(raw);
        if (!isPromotionWithinWindow(p, nowMs)) continue;
        if (!map[p.merchant_id]) map[p.merchant_id] = [];
        map[p.merchant_id].push(p);
      }
      if (promoCacheVersion === startVersion) {
        for (const [merchantIdKey, items] of Object.entries(map)) {
          const mid = Number(merchantIdKey);
          if (Number.isFinite(mid) && mid > 0) {
            activePromoCache.set(mid, { items, fetchedAt: nowMs });
          }
        }
        allActivePromoCache = { map, fetchedAt: nowMs };
      }
      return map;
    })().finally(() => {
      if (inFlightAllActivePromos === flight) {
        inFlightAllActivePromos = null;
      }
    });
    inFlightAllActivePromos = flight;
    return flight;
  }

  /**
   * Create or update a merchant-funded promotion in Supabase (no platform promo codes per Rule #30)
   */
  static async savePromotion(
    promo: Omit<StorePromotion, 'id' | 'created_at'> & { id?: number },
    merchantId: number
  ): Promise<StorePromotion> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    const cleanTitle = String(promo.title || '').trim();
    if (!cleanTitle) {
      throw new Error('กรุณากรอกชื่อโปรโมชั่น');
    }
    const rawDiscount = Number(promo.discount_value);
    const safeDiscount = Number.isFinite(rawDiscount) ? Math.max(0, rawDiscount) : 0;
    const effectiveUnit: PromoDiscountUnit =
      promo.promo_type === 'percent_discount'
        ? 'percent'
        : promo.promo_type === 'item_special_price' && promo.discount_unit === 'percent'
        ? 'percent'
        : 'baht';
    const boundedDiscount = effectiveUnit === 'percent' ? Math.min(100, safeDiscount) : safeDiscount;
    const rawMinSpend = Number(promo.min_order_amount);
    const safeMinSpend = Number.isFinite(rawMinSpend) ? Math.max(0, rawMinSpend) : 0;

    const payload = {
      merchant_id: merchantId,
      title: cleanTitle,
      description: String(promo.description || '').trim(),
      promo_type: promo.promo_type,
      discount_value: promo.promo_type === 'buy_x_get_free' ? 0 : boundedDiscount,
      discount_unit: promo.promo_type === 'buy_x_get_free' ? 'baht' : effectiveUnit,
      min_order_amount: promo.promo_type === 'item_special_price' ? 0 : safeMinSpend,
      target_menu_ids:
        promo.promo_type === 'item_special_price' && Array.isArray(promo.target_menu_ids)
          ? promo.target_menu_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
          : [],
      free_item_name:
        promo.promo_type === 'buy_x_get_free'
          ? String(promo.free_item_name || '').trim() || null
          : null,
      is_active: promo.is_active ?? true,
      starts_at: promo.starts_at || null,
      ends_at: promo.ends_at || null,
    };

    let savedRow: any;
    if (promo.id && promo.id > 0) {
      const { data, error } = await supabase
        .from('merchant_promotions')
        .update(payload)
        .eq('id', promo.id)
        .eq('merchant_id', merchantId)
        .select()
        .single();
      if (error) throw new Error(error.message || 'ไม่สามารถแก้ไขโปรโมชั่นได้');
      savedRow = data;
    } else {
      const { data, error } = await supabase
        .from('merchant_promotions')
        .insert(payload)
        .select()
        .single();
      if (error) throw new Error(error.message || 'ไม่สามารถสร้างโปรโมชั่นได้');
      savedRow = data;
    }

    const mapped = mapRow(savedRow);
    invalidatePromotionCaches(merchantId);
    const refreshed = await this.getPromotions(merchantId);
    this.notifyListeners(refreshed, merchantId);
    return mapped;
  }

  static async toggleActive(
    promoId: number,
    isActive: boolean,
    merchantId: number
  ): Promise<boolean> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return false;
    const { error } = await supabase
      .from('merchant_promotions')
      .update({ is_active: isActive })
      .eq('id', promoId)
      .eq('merchant_id', merchantId);
    if (error) throw new Error(error.message || 'ไม่สามารถเปลี่ยนสถานะโปรโมชั่นได้');
    invalidatePromotionCaches(merchantId);
    const refreshed = await this.getPromotions(merchantId);
    this.notifyListeners(refreshed, merchantId);
    return true;
  }

  static async deletePromotion(promoId: number, merchantId: number): Promise<boolean> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return false;
    const { error } = await supabase
      .from('merchant_promotions')
      .delete()
      .eq('id', promoId)
      .eq('merchant_id', merchantId);
    if (error) throw new Error(error.message || 'ไม่สามารถลบโปรโมชั่นได้');
    invalidatePromotionCaches(merchantId);
    const refreshed = await this.getPromotions(merchantId);
    this.notifyListeners(refreshed, merchantId);
    return true;
  }

  /**
   * Track a customer tapping/viewing a merchant promotion (server deduplicates self-views & 30s bursts)
   */
  static async trackPromotionView(
    promoId: number
  ): Promise<{ view_count: number; unique_viewer_count: number } | null> {
    if (!Number.isFinite(promoId) || promoId <= 0) return null;
    try {
      const { data, error } = await supabase.rpc('fn_track_promotion_view', {
        p_promotion_id: promoId,
      });
      if (error || !data) return null;
      return {
        view_count: Number((data as any).view_count || 0),
        unique_viewer_count: Number((data as any).unique_viewer_count || 0),
      };
    } catch {
      return null;
    }
  }

  static async getPromotionsForMerchant(merchantId: number): Promise<StorePromotion[]> {
    return this.getPromotions(merchantId);
  }

  static async getActivePromotionsForMerchant(merchantId: number): Promise<StorePromotion[]> {
    return this.getActivePromotions(merchantId);
  }

  static async createPromotion(
    promo: Omit<StorePromotion, 'id' | 'created_at'> & { id?: number },
    merchantId: number
  ): Promise<StorePromotion> {
    return this.savePromotion(promo, merchantId);
  }

  static async togglePromotionActive(
    promoId: number,
    isActive: boolean,
    merchantId: number
  ): Promise<StorePromotion> {
    await this.toggleActive(promoId, isActive, merchantId);
    const all = await this.getPromotions(merchantId);
    return all.find((p) => p.id === promoId)!;
  }

  /**
   * Mirrors server `fn_calc_merchant_promo_discount` for accurate checkout preview (no promo codes needed).
   */
  static calculateDiscount({
    subtotal,
    cartItems = [],
    items,
    promotions = [],
  }: {
    subtotal: number;
    cartItems?: any[];
    items?: any[];
    promotions?: StorePromotion[];
    promoCode?: string;
  }): {
    discountAmount: number;
    netSubtotal: number;
    appliedPromotion: StorePromotion | null;
    freeGiftText: string | null;
    freeGiftItem: string | null;
    isValid: boolean;
    errorMessage?: string;
    explanation: string;
  } {
    const effectiveCartItems = items && items.length > 0 ? items : cartItems;
    const nowMs = Date.now();
    const activePromos = promotions.filter((p) => isPromotionWithinWindow(p, nowMs));
    const safeSubtotal = Number.isFinite(subtotal) ? Math.max(0, subtotal) : 0;

    let bestDiscount = 0;
    let bestPromo: StorePromotion | null = null;
    let bestGift: string | null = null;

    if (safeSubtotal > 0) {
      for (const p of activePromos) {
        let candDisc = 0;
        let candGift: string | null = null;

        if (p.promo_type === 'item_special_price') {
          const targetIds = new Set((p.target_menu_ids || []).map(Number));
          if (targetIds.size > 0) {
            let totalItemDisc = 0;
            for (const ci of effectiveCartItems) {
              const id = Number(ci?.item?.id ?? ci?.item_id ?? ci?.menu_item_id ?? 0);
              if (!targetIds.has(id)) continue;
              const unitPrice = Number(ci?.item?.price ?? ci?.unit_price ?? ci?.price ?? 0);
              const qty = Math.max(1, Math.min(99, Number(ci?.quantity || 1)));
              const perItemOff = getItemPromoDiscountAmount(unitPrice, p);
              totalItemDisc += perItemOff * qty;
            }
            candDisc = Math.min(safeSubtotal, Math.round(totalItemDisc * 100) / 100);
          }
        } else if (p.promo_type === 'min_spend_discount' || p.promo_type === 'fixed_discount') {
          if (safeSubtotal >= Math.max(0, Number(p.min_order_amount || 0))) {
            candDisc = Math.min(
              safeSubtotal,
              Math.round(Math.max(0, Number(p.discount_value || 0)) * 100) / 100
            );
          }
        } else if (p.promo_type === 'percent_discount') {
          if (safeSubtotal >= Math.max(0, Number(p.min_order_amount || 0))) {
            const pct = Math.min(100, Math.max(0, Number(p.discount_value || 0)));
            candDisc = Math.min(safeSubtotal, Math.round(safeSubtotal * (pct / 100) * 100) / 100);
          }
        } else if (p.promo_type === 'buy_x_get_free') {
          if (safeSubtotal >= Math.max(0, Number(p.min_order_amount || 0))) {
            candGift = String(p.free_item_name || '').trim() || null;
          }
        }

        if (candDisc > bestDiscount || (!bestPromo && candGift)) {
          bestDiscount = candDisc;
          bestPromo = p;
          bestGift = candGift;
        }
      }
    }

    const netSubtotal = Math.max(0, Math.round((safeSubtotal - bestDiscount) * 100) / 100);
    return {
      discountAmount: bestDiscount,
      netSubtotal,
      appliedPromotion: bestPromo,
      freeGiftText: bestGift,
      freeGiftItem: bestGift,
      isValid: Boolean(bestPromo && (bestDiscount > 0 || bestGift)),
      explanation: bestPromo ? getPromotionSummaryText(bestPromo) : '',
    };
  }
}
