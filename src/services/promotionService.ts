import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { StorePromotion, PromotionType, MenuItem } from '../types/database.types';

const STORAGE_KEY_PROMOTIONS = 'dumri_merchant_promotions_v1';

// Clean initial slate: No hardcoded mock promotions
export const DEFAULT_MERCHANT_PROMOTIONS: StorePromotion[] = [];

type PromotionListener = (promos: StorePromotion[]) => void;
const listeners: Set<PromotionListener> = new Set();

export class PromotionService {
  /**
   * Subscribe to real-time promotion changes
   */
  static subscribe(listener: PromotionListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  private static notifyListeners(promos: StorePromotion[]) {
    listeners.forEach((fn) => {
      try {
        fn(promos);
      } catch (err) {
        console.warn('Error in promotion listener:', err);
      }
    });
  }

  /**
   * Read ALL merchants' promotions from storage (prevents multi-tenant overwrite)
   */
  private static async getAllStoredPromotions(): Promise<StorePromotion[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PROMOTIONS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Error reading promotions from storage:', e);
    }
    return [];
  }

  /**
   * Get all promotions for a merchant
   */
  static async getPromotions(merchantId: number): Promise<StorePromotion[]> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return [];
    const all = await this.getAllStoredPromotions();
    return all.filter((p) => p.merchant_id === merchantId);
  }

  /**
   * Get active promotions for customer shopping
   */
  static async getActivePromotions(merchantId: number): Promise<StorePromotion[]> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return [];
    const all = await this.getPromotions(merchantId);
    return all.filter((p) => p.is_active);
  }

  /**
   * Save all promotions to storage
   */
  private static async saveAllPromotions(promos: StorePromotion[]) {
    await AsyncStorage.setItem(STORAGE_KEY_PROMOTIONS, JSON.stringify(promos));
    this.notifyListeners(promos);
  }

  /**
   * Create or update a promotion (strictly preserves other merchants' promotions)
   */
  static async savePromotion(
    promo: Omit<StorePromotion, 'id' | 'created_at'> & { id?: number },
    merchantId: number
  ): Promise<StorePromotion> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    const rawDiscount = Number(promo.discount_value);
    const safeDiscount = Number.isFinite(rawDiscount) ? Math.max(0, rawDiscount) : 0;
    const boundedDiscount =
      promo.promo_type === 'percent_discount' ? Math.min(100, safeDiscount) : safeDiscount;
    const rawMinSpend = Number(promo.min_order_amount);
    const safeMinSpend = Number.isFinite(rawMinSpend) ? Math.max(0, rawMinSpend) : 0;

    const allStored = await this.getAllStoredPromotions();

    if (promo.id) {
      const updated = allStored.map((p) =>
        p.id === promo.id && p.merchant_id === merchantId
          ? {
              ...p,
              ...promo,
              discount_value: boundedDiscount,
              min_order_amount: safeMinSpend,
              merchant_id: merchantId,
            }
          : p
      );
      await this.saveAllPromotions(updated);
      return updated.find((p) => p.id === promo.id && p.merchant_id === merchantId)!;
    } else {
      const newPromo: StorePromotion = {
        ...promo,
        discount_value: boundedDiscount,
        min_order_amount: safeMinSpend,
        id: Date.now() * 10 + Math.floor(Math.random() * 10),
        merchant_id: merchantId,
        is_active: promo.is_active ?? true,
        created_at: new Date().toISOString(),
      };
      const updated = [newPromo, ...allStored];
      await this.saveAllPromotions(updated);
      return newPromo;
    }
  }

  /**
   * Toggle promotion active status (strictly preserves other merchants' promotions)
   */
  static async toggleActive(promoId: number, isActive: boolean, merchantId: number): Promise<boolean> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return false;
    const allStored = await this.getAllStoredPromotions();
    const updated = allStored.map((p) =>
      p.id === promoId && p.merchant_id === merchantId ? { ...p, is_active: isActive } : p
    );
    await this.saveAllPromotions(updated);
    return true;
  }

  /**
   * Delete a promotion (strictly preserves other merchants' promotions)
   */
  static async deletePromotion(promoId: number, merchantId: number): Promise<boolean> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return false;
    const allStored = await this.getAllStoredPromotions();
    const updated = allStored.filter((p) => !(p.id === promoId && p.merchant_id === merchantId));
    await this.saveAllPromotions(updated);
    return true;
  }

  /**
   * Alias: getPromotionsForMerchant
   */
  static async getPromotionsForMerchant(merchantId: number): Promise<StorePromotion[]> {
    return this.getPromotions(merchantId);
  }

  /**
   * Alias: getActivePromotionsForMerchant
   */
  static async getActivePromotionsForMerchant(merchantId: number): Promise<StorePromotion[]> {
    return this.getActivePromotions(merchantId);
  }

  /**
   * Alias: createPromotion
   */
  static async createPromotion(
    promo: Omit<StorePromotion, 'id' | 'created_at'> & { id?: number },
    merchantId: number
  ): Promise<StorePromotion> {
    return this.savePromotion(promo, merchantId);
  }

  /**
   * Alias: togglePromotionActive
   */
  static async togglePromotionActive(
    promoId: number,
    isActive: boolean,
    merchantId: number
  ): Promise<StorePromotion> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    await this.toggleActive(promoId, isActive, merchantId);
    const all = await this.getPromotions(merchantId);
    return all.find((p) => p.id === promoId)!;
  }

  /**
   * Calculate promotion discount for cart / checkout
   */
  static calculateDiscount({
    subtotal,
    cartItems = [],
    items,
    promotions = [],
    promoCode = '',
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
    const activePromos = promotions.filter((p) => p.is_active);
    let bestDiscount = 0;
    let appliedPromo: StorePromotion | null = null;
    let freeGiftText: string | null = null;
    let explanation = '';

    const safeSubtotal = Number.isFinite(subtotal) ? Math.max(0, subtotal) : 0;

    // 1. Check if user typed a specific code
    const trimmedCode = promoCode.trim().toUpperCase();
    if (trimmedCode) {
      const matched = activePromos.find(
        (p) => p.promo_code && p.promo_code.trim().toUpperCase() === trimmedCode
      );
      if (matched) {
        const minSpend = Math.max(0, Number(matched.min_order_amount) || 0);
        const rawVal = Math.max(0, Number(matched.discount_value) || 0);
        if (safeSubtotal >= minSpend) {
          if (matched.promo_type === 'percent_discount') {
            const pct = Math.min(100, rawVal);
            bestDiscount = Math.min(safeSubtotal, Math.round(safeSubtotal * (pct / 100)));
          } else {
            bestDiscount = Math.min(safeSubtotal, rawVal);
          }
          appliedPromo = matched;
          explanation = `ใช้โค้ด ${matched.promo_code}: ลด ฿${bestDiscount}`;
          if (matched.promo_type === 'buy_x_get_free' && matched.free_item_name) {
            freeGiftText = matched.free_item_name;
          }
          return {
            discountAmount: bestDiscount,
            netSubtotal: Math.max(0, safeSubtotal - bestDiscount),
            appliedPromotion: appliedPromo,
            freeGiftText,
            freeGiftItem: freeGiftText,
            isValid: true,
            explanation,
          };
        } else {
          return {
            discountAmount: 0,
            netSubtotal: safeSubtotal,
            appliedPromotion: null,
            freeGiftText: null,
            freeGiftItem: null,
            isValid: false,
            errorMessage: `โค้ด ${matched.promo_code} ต้องสั่งซื้อขั้นต่ำ ฿${minSpend}`,
            explanation: `โค้ด ${matched.promo_code} ต้องสั่งซื้อขั้นต่ำ ฿${minSpend}`,
          };
        }
      }
    }

    // 2. Auto-apply best available store promotion
    for (const promo of activePromos) {
      let potentialDiscount = 0;
      let gift: string | null = null;
      const minSpend = Math.max(0, Number(promo.min_order_amount) || 0);
      const rawVal = Math.max(0, Number(promo.discount_value) || 0);

      // Condition: Min spend met
      if (safeSubtotal < minSpend) continue;

      if (promo.promo_type === 'min_spend_discount' || promo.promo_type === 'fixed_discount') {
        potentialDiscount = Math.min(safeSubtotal, rawVal);
      } else if (promo.promo_type === 'percent_discount') {
        const pct = Math.min(100, rawVal);
        potentialDiscount = Math.min(safeSubtotal, Math.round(safeSubtotal * (pct / 100)));
      } else if (promo.promo_type === 'item_special_price') {
        // Check if any cart item matches target_menu_ids
        if (promo.target_menu_ids && promo.target_menu_ids.length > 0) {
          const matchingItems = effectiveCartItems.filter((ci) => {
            const rawId = ci.item?.id ?? ci.menu_item_id ?? ci.id;
            return promo.target_menu_ids!.includes(rawId);
          });
          if (matchingItems.length > 0) {
            const maxItemDiscount = matchingItems.reduce((acc, ci) => {
              const qty = Math.max(1, Number(ci.quantity) || 1);
              const unitP = Math.max(0, Number(ci.unitPrice ?? ci.item?.price ?? ci.price) || 0);
              return acc + Math.min(unitP, rawVal) * qty;
            }, 0);
            potentialDiscount = Math.min(safeSubtotal, maxItemDiscount);
          }
        }
      } else if (promo.promo_type === 'buy_x_get_free') {
        if (promo.target_menu_ids && promo.target_menu_ids.length > 0) {
          const hasItem = effectiveCartItems.some((ci) => {
            const rawId = ci.item?.id ?? ci.menu_item_id ?? ci.id;
            return promo.target_menu_ids!.includes(rawId);
          });
          if (hasItem && promo.free_item_name) {
            gift = promo.free_item_name;
            potentialDiscount = Math.min(safeSubtotal, rawVal);
          }
        }
      }

      if (potentialDiscount > bestDiscount) {
        bestDiscount = potentialDiscount;
        appliedPromo = promo;
        if (gift) freeGiftText = gift;
      } else if (gift && !freeGiftText) {
        freeGiftText = gift;
        if (!appliedPromo) {
          appliedPromo = promo;
        }
      }
    }

    if (appliedPromo) {
      explanation = `โปรโมชั่น ${appliedPromo.title}: ลด ฿${bestDiscount}`;
      if (freeGiftText) {
        explanation += ` + แถมฟรี ${freeGiftText}`;
      }
    }

    return {
      discountAmount: bestDiscount,
      netSubtotal: Math.max(0, safeSubtotal - bestDiscount),
      appliedPromotion: appliedPromo,
      freeGiftText,
      freeGiftItem: freeGiftText,
      isValid: Boolean(appliedPromo),
      explanation: explanation || 'ไม่มีโปรโมชั่นที่ตรงเงื่อนไข',
    };
  }
}
