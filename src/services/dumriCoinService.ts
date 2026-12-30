import { supabase } from '../lib/supabase';
import { DemoStore } from './demoStore';

/**
 * Dumri Coin Service (แนวคิดเหรียญดำริ)
 *
 * นโยบายและแนวคิดเหรียญดำริ (กำหนดโดยผู้ก่อตั้ง):
 * 1. "10 ออเดอร์ที่มียอดซื้อ 200 บาทขึ้นไป จะเท่ากับ 1 เหรียญดำริ"
 * 2. "จำกัดจำนวนเหรียญดำริทั้งระบบสูงสุดเพียง 1,000,000 เหรียญเท่านั้น"
 * 3. "ใช้เป็นส่วนลดแลกเปลี่ยนค่าส่งและค่าอาหาร และรับสิทธิพิเศษสำหรับสมาชิกผู้ถือเหรียญ"
 * 4. "เมื่อเหรียญออกมาครบ 1,000,000 เหรียญทั้งระบบ จะมีการประกาศสิทธิประโยชน์เพิ่มเติมอีกครั้ง"
 * 5. Anti-Self-Order Guard: ออเดอร์ที่เบอร์ผู้สั่งตรงกับเบอร์ร้านค้าหรือเบอร์ไรเดอร์จะไม่ถูกนับยอดแจกเหรียญ
 */

export const STORAGE_KEY_DUMRI_COINS = 'dumri_customer_coins_v1';
export const ORDERS_PER_COIN = 10;
export const MIN_ORDER_AMOUNT_FOR_COIN = 200; // 200 บาทขึ้นไป
export const MAX_SYSTEM_DUMRI_COINS = 1_000_000; // จำกัด 1 ล้านเหรียญทั้งระบบ

export const DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN = 5;
export const MAX_COINS_PER_ORDER = 2;
export const MIN_ORDER_AMOUNT_FOR_REDEEM = 100;
export const DEFAULT_MONTHLY_COIN_BUDGET_CAP_THB = 3000;
export const DEFAULT_MONTHLY_COIN_BUDGET_ALERT_PCT = 80;

export interface DumriCoinSummary {
  coins: number; // spendable balance (ledger-backed)
  issuedCoins: number;
  redeemedCoins: number;
  maxRedemptionBahtPerCoin: number;
  maxCoinsPerOrder: number;
  minOrderAmountForRedeem: number;
  monthlyBudgetCapThb: number;
  monthlyBudgetUsedThb: number;
  monthlyBudgetRemainingThb: number | null; // null = unlimited (cap === 0)
  monthlyBudgetAlertPct: number;
  earnGpOrdersOnly: boolean;
  systemIssuedCoins: number | null; // null = unknown (offline)
  maxSystemCoins: number;
  totalEligibleOrders: number;
  excludedSelfDealingOrders?: number;
  currentCycleOrders: number; // 0 to 9
  ordersNeededForNextCoin: number; // 1 to 10
  progressPercent: number; // 0 to 100
  minOrderAmount: number;
  ordersPerCoin: number;
  policyNotice: string;
}

const FOUNDER_COIN_POLICY_NOTICE =
  'เหรียญดำริจำกัดจำนวนเพียง 1,000,000 เหรียญทั้งระบบ ใช้เป็นส่วนลดแลกเปลี่ยนค่าส่งและค่าอาหาร พร้อมรับสิทธิพิเศษสำหรับสมาชิกผู้ถือเหรียญ (เมื่อเหรียญออกครบ 1,000,000 เหรียญจะมีการประกาศสิทธิประโยชน์เพิ่มเติมอีกครั้ง)';

function normalizePhoneDigits(raw?: string | null): string {
  const digits = String(raw || '').trim().replace(/[^0-9]/g, '');
  return digits.length >= 9 && digits.length <= 15 ? digits : '';
}

export function isSelfOrderByPhone(order: {
  customer_id?: number | null;
  merchant_id?: number | null;
  rider_id?: number | null;
  customer_phone?: string | null;
  contact_phone?: string | null;
  merchant_phone?: string | null;
  shop_phone?: string | null;
  rider_phone?: string | null;
}): boolean {
  if (
    order.customer_id &&
    ((order.merchant_id && Number(order.customer_id) === Number(order.merchant_id)) ||
      (order.rider_id && Number(order.customer_id) === Number(order.rider_id)))
  ) {
    return true;
  }
  const custPhone = normalizePhoneDigits(order.customer_phone || order.contact_phone);
  if (!custPhone) return false;
  const merchPhone = normalizePhoneDigits(order.merchant_phone || order.shop_phone);
  const riderPhone = normalizePhoneDigits(order.rider_phone);
  return Boolean(
    (merchPhone && custPhone === merchPhone) ||
      (riderPhone && custPhone === riderPhone)
  );
}

export type DumriCoinLedgerEntryType = 'issue' | 'redeem' | 'adjust';

export interface DumriCoinLedgerEntry {
  id: number | string;
  entry_type: DumriCoinLedgerEntryType;
  coins_delta: number;
  order_id: number | null;
  order_no: string | null;
  note: string | null;
  created_at: string | null;
}

export interface DumriCoinRedeemResult {
  ok: boolean;
  coins_redeemed: number;
  discount_amount: number;
  new_total_amount: number;
  balance_after: number;
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Preview of the platform-funded discount enforcing 4-layer budget guardrails. */
export function previewCoinDiscount(
  coins: number,
  maxBahtPerCoin: number,
  totalAmount: number,
  opts?: {
    maxCoinsPerOrder?: number;
    minOrderAmountForRedeem?: number;
    monthlyBudgetRemainingThb?: number | null;
  }
): number {
  const maxCoins = Math.max(1, Math.min(5, Math.floor(toNum(opts?.maxCoinsPerOrder, MAX_COINS_PER_ORDER))));
  const c = Math.max(0, Math.min(maxCoins, Math.floor(toNum(coins))));
  const cap = Math.max(0, toNum(maxBahtPerCoin));
  const total = toNum(totalAmount);
  const minRedeem = Math.max(0, toNum(opts?.minOrderAmountForRedeem, 0));
  if (minRedeem > 0 && total < minRedeem) return 0;
  const room = Math.max(0, total - 1);
  let discount = Math.max(0, Math.min(c * cap, room));
  if (opts?.monthlyBudgetRemainingThb != null && Number.isFinite(Number(opts.monthlyBudgetRemainingThb))) {
    discount = Math.min(discount, Math.max(0, toNum(opts.monthlyBudgetRemainingThb)));
  }
  return Math.max(0, Math.round(discount * 100) / 100);
}

function buildSummary(
  baseOrders: number,
  excludedSelfDealingOrders = 0,
  overrides: Partial<DumriCoinSummary> = {}
): DumriCoinSummary {
  const safeBase = Math.max(0, Math.floor(Number(baseOrders) || 0));
  const derivedIssued = Math.floor(safeBase / ORDERS_PER_COIN);
  const currentCycleOrders = overrides.currentCycleOrders ?? safeBase % ORDERS_PER_COIN;
  const ordersNeededForNextCoin = overrides.ordersNeededForNextCoin ?? ORDERS_PER_COIN - currentCycleOrders;
  const progressPercent = Math.round((currentCycleOrders / ORDERS_PER_COIN) * 100);
  const issuedCoins = overrides.issuedCoins ?? derivedIssued;
  const redeemedCoins = overrides.redeemedCoins ?? 0;
  const coins = overrides.coins ?? Math.max(0, issuedCoins - redeemedCoins);

  return {
    coins,
    issuedCoins,
    redeemedCoins,
    maxRedemptionBahtPerCoin: overrides.maxRedemptionBahtPerCoin ?? DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN,
    maxCoinsPerOrder: overrides.maxCoinsPerOrder ?? MAX_COINS_PER_ORDER,
    minOrderAmountForRedeem: overrides.minOrderAmountForRedeem ?? MIN_ORDER_AMOUNT_FOR_REDEEM,
    monthlyBudgetCapThb: overrides.monthlyBudgetCapThb ?? DEFAULT_MONTHLY_COIN_BUDGET_CAP_THB,
    monthlyBudgetUsedThb: overrides.monthlyBudgetUsedThb ?? 0,
    monthlyBudgetRemainingThb:
      overrides.monthlyBudgetRemainingThb !== undefined
        ? overrides.monthlyBudgetRemainingThb
        : DEFAULT_MONTHLY_COIN_BUDGET_CAP_THB,
    monthlyBudgetAlertPct: overrides.monthlyBudgetAlertPct ?? DEFAULT_MONTHLY_COIN_BUDGET_ALERT_PCT,
    earnGpOrdersOnly: overrides.earnGpOrdersOnly ?? true,
    systemIssuedCoins: overrides.systemIssuedCoins ?? null,
    maxSystemCoins: overrides.maxSystemCoins ?? MAX_SYSTEM_DUMRI_COINS,
    totalEligibleOrders: safeBase,
    excludedSelfDealingOrders,
    currentCycleOrders,
    ordersNeededForNextCoin,
    progressPercent,
    minOrderAmount: overrides.minOrderAmount ?? MIN_ORDER_AMOUNT_FOR_COIN,
    ordersPerCoin: ORDERS_PER_COIN,
    policyNotice: FOUNDER_COIN_POLICY_NOTICE,
  };
}

export class DumriCoinService {
  private static readonly COIN_CACHE_TTL_MS = 15_000;
  private static coinSummaryCache = new Map<number, { summary: DumriCoinSummary; fetchedAt: number }>();
  private static inFlightCoinSummary = new Map<number, Promise<DumriCoinSummary>>();
  private static cacheVersion = 0;

  static getCachedCoinSummarySync(customerId?: number): DumriCoinSummary | null {
    const id = Number(customerId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const cached = this.coinSummaryCache.get(id);
    if (!cached) return null;
    if (Date.now() - cached.fetchedAt >= this.COIN_CACHE_TTL_MS) return null;
    return cached.summary;
  }

  static clearMemoryCache(): void {
    this.cacheVersion += 1;
    this.coinSummaryCache.clear();
    this.inFlightCoinSummary.clear();
  }

  /**
   * Get current customer's Dumri Coin balance and accumulation progress.
   * Authoritative server-side RPC fn_customer_coin_summary enforces anti-self-order phone matching.
   */
  static async getCoinSummary(customerId?: number): Promise<DumriCoinSummary> {
    if (!customerId || !Number.isFinite(Number(customerId)) || Number(customerId) <= 0) {
      return buildSummary(0, 0);
    }
    const id = Number(customerId);
    const cached = this.getCachedCoinSummarySync(id);
    if (cached) return cached;
    const existingFlight = this.inFlightCoinSummary.get(id);
    if (existingFlight) return existingFlight;

    const startVersion = this.cacheVersion;
    const flight = (async (): Promise<DumriCoinSummary> => {
      try {
        // 1. Primary: Authoritative Supabase PostgreSQL RPC (excludes same-phone self-dealing orders)
        try {
          const { data: sessData } = await supabase.auth.getSession();
          const liveToken = sessData?.session?.access_token;
          if (liveToken && !liveToken.startsWith('token-')) {
            const { data: rpcData, error: rpcErr } = await supabase.rpc('fn_customer_coin_summary', {
              p_customer_id: id,
            });
            if (!rpcErr && rpcData && typeof rpcData === 'object') {
              const d = rpcData as any;
              const overrides: Partial<DumriCoinSummary> = {};
              if (d.coins != null) overrides.coins = Math.max(0, Math.floor(toNum(d.coins)));
              if (d.issued_coins != null) overrides.issuedCoins = Math.max(0, Math.floor(toNum(d.issued_coins)));
              if (d.redeemed_coins != null) overrides.redeemedCoins = Math.max(0, Math.floor(toNum(d.redeemed_coins)));
              if (d.current_cycle_orders != null) {
                overrides.currentCycleOrders = Math.max(0, Math.min(ORDERS_PER_COIN - 1, Math.floor(toNum(d.current_cycle_orders))));
              }
              if (d.orders_needed_for_next_coin != null) {
                overrides.ordersNeededForNextCoin = Math.max(1, Math.floor(toNum(d.orders_needed_for_next_coin, ORDERS_PER_COIN)));
              }
              if (d.max_redemption_baht_per_coin != null) {
                overrides.maxRedemptionBahtPerCoin = Math.max(0, toNum(d.max_redemption_baht_per_coin, DEFAULT_MAX_REDEMPTION_BAHT_PER_COIN));
              }
              if (d.max_coins_per_order != null) {
                overrides.maxCoinsPerOrder = Math.max(1, Math.min(5, Math.floor(toNum(d.max_coins_per_order, MAX_COINS_PER_ORDER))));
              }
              if (d.min_order_amount_for_earn != null) {
                overrides.minOrderAmount = Math.max(50, toNum(d.min_order_amount_for_earn, MIN_ORDER_AMOUNT_FOR_COIN));
              }
              if (d.min_order_amount_for_redeem != null) {
                overrides.minOrderAmountForRedeem = Math.max(0, toNum(d.min_order_amount_for_redeem, MIN_ORDER_AMOUNT_FOR_REDEEM));
              }
              if (d.monthly_budget_cap_thb != null) {
                overrides.monthlyBudgetCapThb = Math.max(0, toNum(d.monthly_budget_cap_thb, DEFAULT_MONTHLY_COIN_BUDGET_CAP_THB));
              }
              if (d.monthly_budget_used_thb != null) {
                overrides.monthlyBudgetUsedThb = Math.max(0, toNum(d.monthly_budget_used_thb, 0));
              }
              if (d.monthly_budget_remaining_thb === null) {
                overrides.monthlyBudgetRemainingThb = null;
              } else if (d.monthly_budget_remaining_thb != null) {
                overrides.monthlyBudgetRemainingThb = Math.max(0, toNum(d.monthly_budget_remaining_thb, 0));
              }
              if (d.monthly_budget_alert_pct != null) {
                overrides.monthlyBudgetAlertPct = Math.max(50, Math.min(99, Math.floor(toNum(d.monthly_budget_alert_pct, DEFAULT_MONTHLY_COIN_BUDGET_ALERT_PCT))));
              }
              if (d.earn_gp_orders_only != null) {
                overrides.earnGpOrdersOnly = Boolean(d.earn_gp_orders_only);
              }
              if (d.system_issued_coins != null) overrides.systemIssuedCoins = Math.max(0, Math.floor(toNum(d.system_issued_coins)));
              if (d.max_system_coins != null) overrides.maxSystemCoins = Math.max(1, Math.floor(toNum(d.max_system_coins, MAX_SYSTEM_DUMRI_COINS)));
              const summary = buildSummary(
                toNum(d.total_eligible_orders),
                toNum(d.excluded_self_dealing_orders),
                overrides
              );
              if (this.cacheVersion === startVersion) {
                this.coinSummaryCache.set(id, { summary, fetchedAt: Date.now() });
              }
              return summary;
            }
          }
        } catch {}

        // 2. Fallback: local DemoStore orders with identical anti-self-order phone check
        const allOrders = await DemoStore.getOrders();
        let excludedSelfDealing = 0;

        const eligibleOrders = allOrders.filter((o: any) => {
          if (o.status !== 'delivered') return false;
          if (o.payment_method !== 'cash' && o.payment_status !== 'paid') return false;
          if (Number(o.customer_id) !== id) return false;
          // Layer 1 (v7.94): count ONLY GP-bearing partner-store/food orders using goods subtotal (exclude delivery fee & GP-0% services)
          const svcType = String(o.service_type || 'food').toLowerCase();
          if (svcType !== 'food') return false;
          if (!o.merchant_id || Number(o.merchant_id) <= 0) return false;
          if (o.gp_excluded === true) return false;
          if (String(o.order_no || '').startsWith('LD-')) return false;
          const subtotalOnly = Number(o.subtotal ?? 0);
          if (!Number.isFinite(subtotalOnly) || subtotalOnly < MIN_ORDER_AMOUNT_FOR_COIN) return false;
          if (isSelfOrderByPhone(o)) {
            excludedSelfDealing += 1;
            return false;
          }
          return true;
        });

        const fallbackSummary = buildSummary(eligibleOrders.length, excludedSelfDealing);
        if (this.cacheVersion === startVersion) {
          this.coinSummaryCache.set(id, { summary: fallbackSummary, fetchedAt: Date.now() });
        }
        return fallbackSummary;
      } catch (err) {
        console.warn('[DumriCoinService] Failed to calculate coin summary:', err);
        return buildSummary(0, 0);
      }
    })().finally(() => {
      if (this.inFlightCoinSummary.get(id) === flight) {
        this.inFlightCoinSummary.delete(id);
      }
    });
    this.inFlightCoinSummary.set(id, flight);
    return flight;
  }

  /**
   * Ledger history for the signed-in customer (server: fn_customer_coin_ledger).
   * Returns [] when offline/demo — never fabricates entries.
   */
  static async getCoinLedger(limit = 50): Promise<DumriCoinLedgerEntry[]> {
    try {
      const { data: sessData } = await supabase.auth.getSession();
      const liveToken = sessData?.session?.access_token;
      if (!liveToken || liveToken.startsWith('token-')) return [];
      const { data, error } = await supabase.rpc('fn_customer_coin_ledger', {
        p_limit: Math.max(1, Math.min(200, Math.floor(toNum(limit, 50)))),
      });
      if (error || !Array.isArray(data)) return [];
      return (data as any[]).map((r) => {
        const t = String(r?.entry_type || 'adjust');
        return {
          id: r?.id ?? `${t}-${r?.created_at ?? ''}`,
          entry_type: (t === 'issue' || t === 'redeem' ? t : 'adjust') as DumriCoinLedgerEntryType,
          coins_delta: Math.trunc(toNum(r?.coins_delta)),
          order_id: r?.order_id != null ? toNum(r.order_id) : null,
          order_no: r?.order_no != null ? String(r.order_no) : null,
          note: r?.note != null ? String(r.note) : null,
          created_at: r?.created_at != null ? String(r.created_at) : null,
        };
      });
    } catch (err) {
      console.warn('[DumriCoinService] Failed to load coin ledger:', err);
      return [];
    }
  }

  /**
   * Redeem coins as a platform-funded discount on a PromptPay order still in pending_payment.
   * Server: fn_customer_redeem_coins_on_order. Throws the server's Thai message on failure.
   */
  static async redeemCoinsOnOrder(
    orderId: number,
    coins: number,
    maxCoinsAllowed = 5
  ): Promise<DumriCoinRedeemResult> {
    const oid = Math.floor(toNum(orderId));
    const c = Math.floor(toNum(coins));
    const safeMax = Math.max(1, Math.min(5, Math.floor(toNum(maxCoinsAllowed, 5))));
    if (!oid || oid <= 0) throw new Error('ไม่พบเลขออเดอร์สำหรับใช้เหรียญดำริ');
    if (c < 1 || c > safeMax) {
      throw new Error(`ใช้เหรียญดำริได้ 1-${safeMax} เหรียญต่อออเดอร์`);
    }
    const { data, error } = await supabase.rpc('fn_customer_redeem_coins_on_order', {
      p_order_id: oid,
      p_coins: c,
    });
    if (error) {
      throw new Error(error.message || 'ใช้เหรียญดำริไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
    const d = (data || {}) as any;
    if (d.ok === false) {
      throw new Error(String(d.message || d.error || 'ใช้เหรียญดำริไม่สำเร็จ'));
    }
    this.clearMemoryCache();
    return {
      ok: true,
      coins_redeemed: Math.floor(toNum(d.coins_redeemed, c)),
      discount_amount: toNum(d.discount_amount),
      new_total_amount: toNum(d.new_total_amount),
      balance_after: Math.max(0, Math.floor(toNum(d.balance_after))),
    };
  }
}
