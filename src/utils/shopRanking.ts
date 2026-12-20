/**
 * DUMRI Smart Shop Ranking Engine (Option 1 — Approved by Founder)
 * Rules:
 *  1. Hard Partition #1: Open stores (`isOpen === true`) ALWAYS appear before closed stores.
 *  2. Hard Partition #2: Within the same open status, in-range stores (`!isOutOfRange && distanceKm <= 25`)
 *     ALWAYS appear before out-of-range stores.
 *  3. Composite Score (0–100):
 *     - Distance (50 pts): 0–1 km => 50, linear decay 1–5 => 50..34, 5–15 => 34..12, 15–25 => 12..2, >25 => 0
 *     - Bayesian Rating (25 pts): ((ratingAvg * reviewCount + 3.8 * 5) / (reviewCount + 5)) / 5 * 25
 *       (fair 3.8★ prior for new stores so they are not buried unfairly)
 *     - Promo Strength (25 pts): best active in-window promo strength scaled 0..100 × 0.25
 *  4. Tie-breaker: closer `distanceKm` first.
 */
import type { StorePromotion } from '../types/database.types';
import { isPromotionWithinWindow } from '../services/promotionService';
import type { AppLanguage } from '../i18n/customerTranslations';

export interface ShopRankingInput {
  isOpen: boolean;
  distanceKm: number;
  isOutOfRange?: boolean;
  ratingAvg?: number | null;
  rating?: string | number | null;
  reviewCount?: number | null;
  promotions?: StorePromotion[];
}

export interface ShopRankingBreakdown {
  totalScore: number;
  distanceScore: number;
  ratingScore: number;
  promoScore: number;
  bayesianRating: number;
  bestPromo: StorePromotion | null;
  bestPromoBadge: string | null;
}

const BAYESIAN_PRIOR_RATING = 3.8;
const BAYESIAN_PRIOR_WEIGHT = 5;

function parseNumericRating(input: ShopRankingInput): number {
  if (typeof input.ratingAvg === 'number' && Number.isFinite(input.ratingAvg) && input.ratingAvg > 0) {
    return Math.min(5, Math.max(0, input.ratingAvg));
  }
  if (typeof input.rating === 'number' && Number.isFinite(input.rating) && input.rating > 0) {
    return Math.min(5, Math.max(0, input.rating));
  }
  if (typeof input.rating === 'string') {
    const parsed = parseFloat(input.rating);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(5, Math.max(0, parsed));
    }
  }
  return 0;
}

function computeDistanceScore(distanceKm: number): number {
  const d = Number.isFinite(distanceKm) ? Math.max(0, distanceKm) : 99;
  if (d <= 1) return 50;
  if (d <= 5) return 50 - ((d - 1) / 4) * 16; // 50 -> 34
  if (d <= 15) return 34 - ((d - 5) / 10) * 22; // 34 -> 12
  if (d <= 25) return 12 - ((d - 15) / 10) * 10; // 12 -> 2
  return 0;
}

function computeBayesianRating(ratingAvg: number, reviewCount: number): number {
  const count = Number.isFinite(reviewCount) && reviewCount > 0 ? reviewCount : 0;
  const effectiveRating = count > 0 && ratingAvg > 0 ? ratingAvg : BAYESIAN_PRIOR_RATING;
  return (
    (effectiveRating * count + BAYESIAN_PRIOR_RATING * BAYESIAN_PRIOR_WEIGHT) /
    (count + BAYESIAN_PRIOR_WEIGHT)
  );
}

function buildPromoBadge(promo: StorePromotion, lang: AppLanguage = 'th'): string {
  const val = Number(promo.discount_value || 0);
  if (promo.promo_type === 'buy_x_get_free') {
    return lang === 'en' ? '🎁 Free Gift' : '🎁 แถมฟรี';
  }
  if (
    promo.promo_type === 'percent_discount' ||
    (promo.promo_type === 'item_special_price' && promo.discount_unit === 'percent')
  ) {
    return lang === 'en' ? `🔥 -${val}%` : `🔥 ลด ${val}%`;
  }
  return lang === 'en'
    ? `🔥 -฿${val.toLocaleString('en-US')}`
    : `🔥 ลด ฿${val.toLocaleString('en-US')}`;
}

export function computePromotionStrength(
  promotions: StorePromotion[] = [],
  nowMs = Date.now(),
  lang: AppLanguage = 'th'
): { rawStrength: number; bestPromo: StorePromotion | null; bestPromoBadge: string | null } {
  let bestRaw = 0;
  let bestPromo: StorePromotion | null = null;

  for (const p of promotions) {
    if (!p || !isPromotionWithinWindow(p, nowMs)) continue;
    let raw = 0;
    const val = Math.max(0, Number(p.discount_value || 0));

    if (p.promo_type === 'percent_discount') {
      raw = Math.min(100, (Math.min(100, val) / 25) * 100);
    } else if (p.promo_type === 'item_special_price') {
      if (p.discount_unit === 'percent') {
        raw = Math.min(100, (Math.min(100, val) / 25) * 100);
      } else {
        raw = Math.min(100, (val / 25) * 100);
      }
    } else if (p.promo_type === 'min_spend_discount' || p.promo_type === 'fixed_discount') {
      const denom = Math.max(100, Number(p.min_order_amount || 0));
      const effPct = (val / denom) * 100;
      raw = Math.min(100, (effPct / 25) * 100);
    } else if (p.promo_type === 'buy_x_get_free') {
      raw = 55;
    }

    if (raw > bestRaw || (!bestPromo && raw > 0)) {
      bestRaw = raw;
      bestPromo = p;
    }
  }

  return {
    rawStrength: Number(bestRaw.toFixed(2)),
    bestPromo,
    bestPromoBadge: bestPromo ? buildPromoBadge(bestPromo, lang) : null,
  };
}

export function computeShopRankingScore(
  input: ShopRankingInput,
  nowMs = Date.now(),
  lang: AppLanguage = 'th'
): ShopRankingBreakdown {
  const distanceScore = computeDistanceScore(input.distanceKm);
  const reviewCount = Math.max(0, Number(input.reviewCount || 0));
  const ratingAvg = parseNumericRating(input);
  const bayesianRating = computeBayesianRating(ratingAvg, reviewCount);
  const ratingScore = (bayesianRating / 5) * 25;
  const promoInfo = computePromotionStrength(input.promotions || [], nowMs, lang);
  const promoScore = promoInfo.rawStrength * 0.25;
  const totalScore = distanceScore + ratingScore + promoScore;

  return {
    totalScore: Number(totalScore.toFixed(4)),
    distanceScore: Number(distanceScore.toFixed(4)),
    ratingScore: Number(ratingScore.toFixed(4)),
    promoScore: Number(promoScore.toFixed(4)),
    bayesianRating: Number(bayesianRating.toFixed(3)),
    bestPromo: promoInfo.bestPromo,
    bestPromoBadge: promoInfo.bestPromoBadge,
  };
}

export function compareRankedShops<T extends ShopRankingInput>(a: T, b: T): number {
  // Hard Partition #1: Open stores ALWAYS before closed stores
  if (a.isOpen !== b.isOpen) {
    return a.isOpen ? -1 : 1;
  }

  // Hard Partition #2: In-range stores (<=25 km) before out-of-range within same open status
  const aOor = Boolean(a.isOutOfRange) || a.distanceKm > 25;
  const bOor = Boolean(b.isOutOfRange) || b.distanceKm > 25;
  if (aOor !== bOor) {
    return aOor ? 1 : -1;
  }

  // Composite Score (Distance 50% + Bayesian Rating 25% + Promo Strength 25%)
  const scoreA = computeShopRankingScore(a).totalScore;
  const scoreB = computeShopRankingScore(b).totalScore;
  if (Math.abs(scoreB - scoreA) > 0.0001) {
    return scoreB - scoreA;
  }

  // Tie-breaker: closer store first
  return a.distanceKm - b.distanceKm;
}

export function splitOpenAndClosedShops<T extends { isOpen: boolean }>(shops: T[]): {
  openShops: T[];
  closedShops: T[];
  homeHighlightShops: T[];
} {
  const openShops = shops.filter((s) => s.isOpen);
  const closedShops = shops.filter((s) => !s.isOpen);
  return {
    openShops,
    closedShops,
    homeHighlightShops: openShops.length > 0 ? openShops : closedShops,
  };
}
