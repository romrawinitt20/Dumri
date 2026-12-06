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

export interface DumriCoinSummary {
  coins: number;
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

function buildSummary(baseOrders: number, excludedSelfDealingOrders = 0): DumriCoinSummary {
  const safeBase = Math.max(0, Math.floor(Number(baseOrders) || 0));
  const coins = Math.floor(safeBase / ORDERS_PER_COIN);
  const currentCycleOrders = safeBase % ORDERS_PER_COIN;
  const ordersNeededForNextCoin = ORDERS_PER_COIN - currentCycleOrders;
  const progressPercent = Math.round((currentCycleOrders / ORDERS_PER_COIN) * 100);

  return {
    coins,
    maxSystemCoins: MAX_SYSTEM_DUMRI_COINS,
    totalEligibleOrders: safeBase,
    excludedSelfDealingOrders,
    currentCycleOrders,
    ordersNeededForNextCoin,
    progressPercent,
    minOrderAmount: MIN_ORDER_AMOUNT_FOR_COIN,
    ordersPerCoin: ORDERS_PER_COIN,
    policyNotice: FOUNDER_COIN_POLICY_NOTICE,
  };
}

export class DumriCoinService {
  /**
   * Get current customer's Dumri Coin balance and accumulation progress.
   * Authoritative server-side RPC fn_customer_coin_summary enforces anti-self-order phone matching.
   */
  static async getCoinSummary(customerId?: number): Promise<DumriCoinSummary> {
    try {
      if (!customerId || !Number.isFinite(Number(customerId)) || Number(customerId) <= 0) {
        return buildSummary(0, 0);
      }

      // 1. Primary: Authoritative Supabase PostgreSQL RPC (excludes same-phone self-dealing orders)
      try {
        const { data: sessData } = await supabase.auth.getSession();
        const liveToken = sessData?.session?.access_token;
        if (liveToken && !liveToken.startsWith('token-')) {
          const { data: rpcData, error: rpcErr } = await supabase.rpc('fn_customer_coin_summary', {
            p_customer_id: Number(customerId),
          });
          if (!rpcErr && rpcData && typeof rpcData === 'object') {
            return buildSummary(
              Number((rpcData as any).total_eligible_orders || 0),
              Number((rpcData as any).excluded_self_dealing_orders || 0)
            );
          }
        }
      } catch {}

      // 2. Fallback: local DemoStore orders with identical anti-self-order phone check
      const allOrders = await DemoStore.getOrders();
      let excludedSelfDealing = 0;

      const eligibleOrders = allOrders.filter((o: any) => {
        if (o.status !== 'delivered') return false;
        if (o.payment_method !== 'cash' && o.payment_status !== 'paid') return false;
        if (Number(o.customer_id) !== Number(customerId)) return false;
        const total = Number(o.total_amount ?? o.subtotal ?? 0);
        if (!Number.isFinite(total) || total < MIN_ORDER_AMOUNT_FOR_COIN) return false;
        if (isSelfOrderByPhone(o)) {
          excludedSelfDealing += 1;
          return false;
        }
        return true;
      });

      return buildSummary(eligibleOrders.length, excludedSelfDealing);
    } catch (err) {
      console.warn('[DumriCoinService] Failed to calculate coin summary:', err);
      return buildSummary(0, 0);
    }
  }
}
