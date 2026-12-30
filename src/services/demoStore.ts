export interface ShopViewPeriodData {
  views: number;
  orders: number;
  conversionRate: number;
  revenue: number;
  priorViews: number;
  growthPercent: number;
}

export interface ShopViewStats {
  today: number;
  yesterday: number;
  last7Days: number;
  days30: number;
  days90: number;
  month: number;
  lastUpdated: string;
  hourlyToday?: Array<{ hour: number; views: number }>;
  dailyTrend?: Array<{ date: string; views: number }>;
  breakdown: {
    yesterday: ShopViewPeriodData;
    days7: ShopViewPeriodData;
    days30: ShopViewPeriodData;
    days90: ShopViewPeriodData;
  };
}

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { MenuService } from './menuService';
import type { OrderStatus, PaymentMethod, PaymentStatus } from '../types/database.types';
import { calculateMerchantPlatformFee, calculateCustomerPlatformFee, getMerchantGpTier, calculateDeliveryFee } from '../utils/pricing';
import { calculateRideFare } from '../utils/ridePricing';

export type DemoOrder = {
  id: number;
  order_no: string;
  shop_order_seq?: number;
  shop_month_year?: string;
  delivery_mode?: 'delivery' | 'pickup';
  order_type?: 'food' | 'ride' | 'parcel';
  vehicle_type?: 'bike' | 'car';
  bundle_group_id?: string | null;
  bundle_shop_count?: number | null;
  bundle_sequence?: number | null;
  order_note?: string;
  store_landmark?: string;
  shopping_items?: Array<{ name: string; quantity: string; price?: number; checked?: boolean }>;
  customer_id: number;
  merchant_id: number;
  rider_id: number | null;
  rider_name?: string | null;
  rider_phone?: string | null;
  rider_plate?: string | null;
  rider_model?: string | null;
  rider_avatar_url?: string | null;
  rider_rating_avg?: number | null;
  rider_rating_count?: number | null;
  customer_avatar_url?: string | null;
  merchant_avatar_url?: string | null;
  shop_name: string;
  shop_address: string;
  customer_name: string;
  customer_phone: string;
  contact_phone?: string;
  status: OrderStatus;
  delivery_address: string;
  delivery_detail?: string;
  pickup_lat?: number;
  pickup_lng?: number;
  drop_lat?: number;
  drop_lng?: number;
  distance_km: number;
  subtotal: number;
  vat_enabled?: boolean;
  vat_rate?: number;
  vat_mode?: 'exclusive' | 'inclusive';
  pre_vat_subtotal?: number;
  vat_amount?: number;
  merchant_tax_id?: string | null;
  merchant_tax_name?: string | null;
  merchant_tax_branch?: string | null;
  delivery_fee: number;
  platform_fee: number; // Customer platform fee: 2 THB
  merchant_platform_fee?: number; // Tiered platform fee paid by merchant (<200: 2, 200-499: 5, >=500: 7)
  total_amount: number;
  gp_percent: number;
  gp_amount: number;
  merchant_payout: number;
  rider_payout: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  slip_url?: string;
  items: {
    menu_item_id?: number;
    name: string;
    quantity: number;
    price: number;
    options?: string[];
    note?: string;
  }[];
  stock_restored?: boolean;
  placed_at: string;
  is_scheduled?: boolean;
  scheduled_for?: string;
  merchant_alert_at?: string;
  rider_dispatch_at?: string;
  merchant_scheduled_notified_at?: string;
  rider_scheduled_dispatched_at?: string;
  accepted_at?: string;
  ready_at?: string;
  picked_up_at?: string;
  rider_accepted_at?: string;
  completed_at?: string;
  is_approaching?: boolean;
  approaching_at?: string;
  cancel_reason?: string;
  pickup_photo_url?: string;
  delivery_photo_url?: string;
  returned_to_shop?: boolean;
  return_shop_photo_url?: string;
  banned_customer_phone?: string;
  rider_payout_paid?: number;
  rider_food_cost_reimbursed?: number;
  rider_cancel_history?: Array<{
    rider_id: number;
    reason: string;
    cancelled_at: string;
  }>;
};

export type OrderEventListener = (
  order: DemoOrder,
  action: 'created' | 'updated' | 'status_changed'
) => void;

export type DemoAddress = {
  id: number;
  label: string;
  address_text: string;
  detail: string;
  contact_name: string;
  contact_phone: string;
  lat: number;
  lng: number;
  is_default: boolean;
};

export type DemoReview = {
  id: number;
  order_id: number;
  order_no?: string | null;
  customer_id: number;
  customer_name: string;
  customer_avatar_url?: string | null;
  photo_url?: string | null;
  merchant_id: number;
  rating: number; // 1-5
  comment: string;
  tags: string[];
  // Customer review of the rider for the same order (optional)
  rider_id?: number | null;
  rider_rating?: number; // 1-5
  rider_comment?: string;
  reply?: {
    text: string;
    replied_at: string;
  };
  created_at: string;
};

export const STORAGE_KEY_ORDERS = 'dumri_orders_prod_v1';
export const STORAGE_KEY_ADDRESSES = 'dumri_addresses_prod_v1';
export const STORAGE_KEY_WALLET = 'dumri_wallet_prod_v1';
export const STORAGE_KEY_REVIEWS = 'dumri_reviews_prod_v1';

export const LEGACY_DEMO_STORAGE_KEYS = [
  'dumri_demo_orders_v6',
  'dumri_demo_orders_v5',
  'dumri_demo_orders_v4',
  'dumri_demo_orders_v3',
  'dumri_demo_orders_v2',
  'dumri_demo_orders',
  'dumri_demo_reviews_v3',
  'dumri_demo_reviews_v2',
  'dumri_demo_reviews',
  'dumri_demo_addresses_v3',
  'dumri_demo_addresses_v2',
  'dumri_demo_addresses',
  'dumri_demo_wallet_v3',
  'dumri_demo_wallet_v2',
  'dumri_demo_wallet',
  'dumri_monthly_analytics_1year',
  'dumri_sample_rider_seeded',
  'dumri_sample_rider_dismissed',
  'dumri_withdrawal_requests_v1',
  'dumri_merchant_wallet_v1',
  'dumri_merchant_wallet_1',
  'dumri_merchant_wallet_2',
];

const LEGACY_PURGE_DONE_KEY = 'dumri_legacy_demo_purged_v2';
let hasPurgedLegacy = false;
export async function purgeLegacyDemoData(): Promise<void> {
  if (hasPurgedLegacy) return;
  hasPurgedLegacy = true;
  try {
    const alreadyDone = await AsyncStorage.getItem(LEGACY_PURGE_DONE_KEY);
    if (alreadyDone === '1') return;
    await AsyncStorage.multiRemove(LEGACY_DEMO_STORAGE_KEYS);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      LEGACY_DEMO_STORAGE_KEYS.forEach((k) => {
        try {
          window.localStorage.removeItem(k);
        } catch {}
      });
    }
    await AsyncStorage.setItem(LEGACY_PURGE_DONE_KEY, '1');
  } catch {}
}

const INITIAL_REVIEWS: DemoReview[] = [];

const INITIAL_ADDRESSES: DemoAddress[] = [];

/**
 * Normalizes order numbers for every shop to count sequentially from 001
 * and automatically resets to 001 when a new month begins.
 */
export function normalizeMonthlyOrderNumbers(orders: DemoOrder[]): DemoOrder[] {
  const byShopMonth = new Map<string, DemoOrder[]>();

  orders.forEach((o) => {
    const d = o.placed_at ? new Date(o.placed_at) : new Date();
    const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const groupKey = `${o.merchant_id || 0}_${mKey}`;
    if (!byShopMonth.has(groupKey)) byShopMonth.set(groupKey, []);
    byShopMonth.get(groupKey)!.push(o);
  });

  const seqMap = new Map<number, { seq: number; orderNo: string; monthKey: string }>();
  byShopMonth.forEach((groupOrders) => {
    // Sort chronologically ascending so oldest order of the month gets 001
    const sorted = [...groupOrders].sort((a, b) => {
      const timeA = new Date(a.placed_at || 0).getTime();
      const timeB = new Date(b.placed_at || 0).getTime();
      if (timeA !== timeB) return timeA - timeB;
      return a.id - b.id;
    });

    sorted.forEach((ord, index) => {
      const seq = index + 1;
      const orderNo = String(seq).padStart(3, '0');
      const d = ord.placed_at ? new Date(ord.placed_at) : new Date();
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      seqMap.set(ord.id, { seq, orderNo, monthKey });
    });
  });

  return orders.map((o) => {
    const assigned = seqMap.get(o.id);
    if (assigned) {
      return {
        ...o,
        // Never overwrite a real server order_no (e.g. DR... or DMR-...) with local 001/002
        order_no: o.order_no && !/^\d{3,4}$/.test(o.order_no) ? o.order_no : assigned.orderNo,
        shop_order_seq: assigned.seq,
        shop_month_year: assigned.monthKey,
      };
    }
    return o;
  });
}

const INITIAL_ORDERS_RAW: DemoOrder[] = [];
const INITIAL_ORDERS: DemoOrder[] = [];

/**
 * Counts distinct rider active tasks by grouping multi-shop bundle legs under their shared bundle_group_id
 * so a 4- or 5-shop bundle counts as 1 bundle task (up to 3 distinct tasks allowed).
 */
export function countDistinctRiderActiveTasks(
  orders: Array<{ id?: number | string | null; bundle_group_id?: string | null }>
): number {
  const seen = new Set<string>();
  for (const o of orders) {
    if (!o) continue;
    const key = o.bundle_group_id
      ? String(o.bundle_group_id)
      : `single_${String(o.id ?? '')}`;
    seen.add(key);
  }
  return seen.size;
}

export class DemoStore {
  private static orderListeners = new Set<OrderEventListener>();
  private static ordersCache: { items: DemoOrder[]; fetchedAt: number } | null = null;
  private static inFlightGetOrders: Promise<DemoOrder[]> | null = null;
  private static riderReviewSummaryCache = new Map<
    number,
    {
      data: { average: number; count: number; newCount: number; latestComment: string | null };
      fetchedAt: number;
    }
  >();
  private static inFlightRiderReviewSummary = new Map<
    number,
    Promise<{ average: number; count: number; newCount: number; latestComment: string | null }>
  >();

  static getCachedOrdersLocal(): DemoOrder[] {
    return this.ordersCache ? this.ordersCache.items : [];
  }

  static invalidateOrdersCache(): void {
    this.ordersCache = null;
    this.inFlightGetOrders = null;
  }

  static clearMemoryCache(): void {
    this.ordersCache = null;
    this.inFlightGetOrders = null;
    this.riderReviewSummaryCache.clear();
    this.inFlightRiderReviewSummary.clear();
  }

  static invalidateRiderActiveOrdersCache(_riderId?: number): void {
    this.invalidateOrdersCache();
  }

  static subscribeOrders(listener: OrderEventListener): () => void {
    this.orderListeners.add(listener);

    let handleStorage: any = null;
    let bc: any = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      // Cross-tab only (in-tab subscribers are already notified directly via orderListeners)
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync' && e.newValue) {
          try {
            const data = JSON.parse(e.newValue);
            listener(data.order, data.action);
          } catch {}
        }
      };
      window.addEventListener('storage', handleStorage);

      if (typeof BroadcastChannel !== 'undefined') {
        try {
          bc = new BroadcastChannel('dumri_sync_channel');
          bc.onmessage = (ev: MessageEvent) => {
            if (ev.data?.order) {
              listener(ev.data.order, ev.data.action);
            }
          };
        } catch {}
      }
    }

    return () => {
      this.orderListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (bc) {
          try {
            bc.close();
          } catch {}
        }
      }
    };
  }

  static notifyOrderChange(
    order: DemoOrder,
    action: 'created' | 'updated' | 'status_changed'
  ): void {
    this.orderListeners.forEach((fn) => {
      try {
        fn(order, action);
      } catch (err) {
        console.warn('Order listener error:', err);
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('dumri_order_event', { detail: { order, action } })
        );
        window.localStorage.setItem(
          'dumri_cross_tab_sync',
          JSON.stringify({ order, action, timestamp: Date.now() })
        );
        if (typeof BroadcastChannel !== 'undefined') {
          const channel = new BroadcastChannel('dumri_sync_channel');
          channel.postMessage({ order, action, timestamp: Date.now() });
          channel.close();
        }
      } catch {}
    }
  }

  static async purgeLegacyDemoStorage(): Promise<void> {
    await purgeLegacyDemoData();
  }

  static async getOrders(options?: { forceRefresh?: boolean }): Promise<DemoOrder[]> {
    const forceRefresh = Boolean(options?.forceRefresh);
    if (!forceRefresh && this.ordersCache && Date.now() - this.ordersCache.fetchedAt < 4_000) {
      return this.ordersCache.items;
    }
    if (!forceRefresh && this.inFlightGetOrders) {
      return this.inFlightGetOrders;
    }
    const flight = this.fetchOrdersInternal().finally(() => {
      if (this.inFlightGetOrders === flight) {
        this.inFlightGetOrders = null;
      }
    });
    this.inFlightGetOrders = flight;
    return flight;
  }

  private static async fetchOrdersInternal(): Promise<DemoOrder[]> {
    try {
      await purgeLegacyDemoData();
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ORDERS);
      let orders: DemoOrder[] = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(orders)) {
        orders = [];
      }

      // Sync any orders from Supabase cloud database
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      try {
        const fetchOrdersPromise = supabase
          .from('orders')
          .select('*')
          .order('placed_at', { ascending: false })
          .limit(100);
        const ordersTimeout = new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Supabase orders timeout')), 6000);
        });
        const { data: dbOrders, error: dbOrdersErr }: any = await Promise.race([fetchOrdersPromise, ordersTimeout]);
        if (!dbOrdersErr && Array.isArray(dbOrders) && dbOrders.length === 0) {
          // Rule #52: When authenticated and Supabase genuinely has 0 orders, purge stale cached test orders
          try {
            const { data: sessData } = await supabase.auth.getSession();
            if (sessData?.session?.user && orders.length > 0) {
              orders = [];
              await this.saveOrders([]);
            }
          } catch {}
        } else if (!dbOrdersErr && Array.isArray(dbOrders) && dbOrders.length > 0) {
          const metaMap = new Map<number, any>();
          try {
            const ids = dbOrders
              .map((d: any) => Number(d.id))
              .filter((id: number) => Number.isFinite(id) && id > 0);
            if (ids.length > 0) {
              let metaTimer: ReturnType<typeof setTimeout> | null = null;
              try {
                const metaPromise = supabase.rpc('fn_get_orders_participant_meta', {
                  p_order_ids: ids,
                });
                const metaTimeout = new Promise((_, reject) => {
                  metaTimer = setTimeout(() => reject(new Error('meta timeout')), 5000);
                });
                const { data: metaRows, error: metaErr }: any = await Promise.race([
                  metaPromise,
                  metaTimeout,
                ]);
                if (!metaErr && Array.isArray(metaRows)) {
                  metaRows.forEach((mr: any) => {
                    if (mr && mr.order_id != null) {
                      metaMap.set(Number(mr.order_id), mr);
                    }
                  });
                }
              } finally {
                if (metaTimer) clearTimeout(metaTimer);
              }
            }
          } catch {}

          const dbIdSet = new Set(dbOrders.map((d: any) => d.id));
          // Rule #52: Purge all ghost mock orders not in Supabase database
          const preCount = orders.length;
          orders = orders.filter((o) => dbIdSet.has(o.id));
          let hasChange = orders.length !== preCount;
          const localMap = new Map(orders.map((o) => [o.id, o]));
          dbOrders.forEach((dbo: any) => {
            const meta = metaMap.get(Number(dbo.id));
            if (!localMap.has(dbo.id)) {
              hasChange = true;
              orders.unshift({
                id: dbo.id,
                order_no: dbo.order_no || `DMR-${new Date().getFullYear()}-${dbo.id}`,
                order_type: dbo.service_type || 'food',
                bundle_group_id: dbo.bundle_group_id || null,
                bundle_shop_count:
                  dbo.bundle_shop_count != null ? Number(dbo.bundle_shop_count) : null,
                bundle_sequence:
                  dbo.bundle_sequence != null ? Number(dbo.bundle_sequence) : null,
                customer_id: dbo.customer_id,
                merchant_id: dbo.merchant_id,
                rider_id: dbo.rider_id,
                rider_name: meta?.rider_name || null,
                rider_phone: meta?.rider_phone || null,
                rider_plate: meta?.rider_plate || null,
                rider_model: meta?.rider_model || null,
                rider_avatar_url: meta?.rider_avatar_url || null,
                rider_rating_avg: meta?.rider_rating_avg != null ? Number(meta.rider_rating_avg) : null,
                rider_rating_count: meta?.rider_rating_count != null ? Number(meta.rider_rating_count) : null,
                customer_avatar_url: meta?.customer_avatar_url || null,
                merchant_avatar_url: meta?.merchant_avatar_url || null,
                delivery_mode: dbo.delivery_mode === 'pickup' ? 'pickup' : 'delivery',
                shop_name: meta?.shop_name || dbo.pickup_address || 'ร้านอาหารพาร์ทเนอร์',
                shop_address: meta?.shop_address || dbo.pickup_address || 'ที่อยู่ร้านค้า',
                customer_name: meta?.customer_name || dbo.drop_detail || 'ลูกค้า Dumri',
                customer_phone: dbo.contact_phone || meta?.customer_phone || '',
                contact_phone: dbo.contact_phone || meta?.customer_phone || '',
                status: dbo.status,
                delivery_address: dbo.drop_address || 'ที่อยู่จัดส่งลูกค้า',
                delivery_detail: dbo.drop_detail || undefined,
                distance_km: Number.isFinite(Number(dbo.distance_km)) ? Number(dbo.distance_km) : 0,
                subtotal: Number.isFinite(Number(dbo.subtotal)) ? Number(dbo.subtotal) : 0,
                delivery_fee: dbo.delivery_fee !== null && dbo.delivery_fee !== undefined && Number.isFinite(Number(dbo.delivery_fee)) ? Number(dbo.delivery_fee) : 0,
                platform_fee: dbo.platform_fee !== null && dbo.platform_fee !== undefined && Number.isFinite(Number(dbo.platform_fee)) ? Number(dbo.platform_fee) : 2,
                merchant_platform_fee: dbo.merchant_platform_fee !== null && dbo.merchant_platform_fee !== undefined && Number.isFinite(Number(dbo.merchant_platform_fee)) ? Number(dbo.merchant_platform_fee) : 2,
                total_amount: Number.isFinite(Number(dbo.total_amount)) ? Number(dbo.total_amount) : 0,
                gp_percent: dbo.gp_percent !== null && dbo.gp_percent !== undefined && Number.isFinite(Number(dbo.gp_percent)) ? Number(dbo.gp_percent) : 5,
                gp_amount: Number.isFinite(Number(dbo.gp_amount)) ? Number(dbo.gp_amount) : 0,
                merchant_payout: Number.isFinite(Number(dbo.merchant_payout)) ? Number(dbo.merchant_payout) : 0,
                rider_payout: dbo.rider_payout !== null && dbo.rider_payout !== undefined && Number.isFinite(Number(dbo.rider_payout)) ? Number(dbo.rider_payout) : 0,
                payment_method: dbo.payment_method || 'promptpay',
                payment_status: dbo.payment_status || 'unpaid',
                slip_url: dbo.slip_url || undefined,
                pickup_photo_url: dbo.pickup_photo_url || undefined,
                delivery_photo_url: dbo.delivery_photo_url || undefined,
                cancel_reason: dbo.cancel_reason || undefined,
                items: [],
                placed_at: dbo.placed_at || dbo.created_at || new Date().toISOString(),
                is_scheduled: Boolean(dbo.is_scheduled),
                scheduled_for: dbo.scheduled_for || undefined,
                merchant_alert_at: dbo.merchant_alert_at || undefined,
                rider_dispatch_at: dbo.rider_dispatch_at || undefined,
                merchant_scheduled_notified_at: dbo.merchant_scheduled_notified_at || undefined,
                rider_scheduled_dispatched_at: dbo.rider_scheduled_dispatched_at || undefined,
                accepted_at: dbo.accepted_at || undefined,
                ready_at: dbo.ready_at || undefined,
                picked_up_at: dbo.picked_up_at || undefined,
                rider_accepted_at: dbo.rider_accepted_at || undefined,
                completed_at: dbo.delivered_at || undefined,
              });
            } else {
              const local = localMap.get(dbo.id)!;
              if (dbo.order_no && local.order_no !== dbo.order_no) {
                local.order_no = dbo.order_no;
                hasChange = true;
              }
              if ((dbo.bundle_group_id || null) !== (local.bundle_group_id || null)) {
                local.bundle_group_id = dbo.bundle_group_id || null;
                hasChange = true;
              }
              const nextBundleCount =
                dbo.bundle_shop_count != null ? Number(dbo.bundle_shop_count) : null;
              if ((local.bundle_shop_count ?? null) !== nextBundleCount) {
                local.bundle_shop_count = nextBundleCount;
                hasChange = true;
              }
              const nextBundleSeq =
                dbo.bundle_sequence != null ? Number(dbo.bundle_sequence) : null;
              if ((local.bundle_sequence ?? null) !== nextBundleSeq) {
                local.bundle_sequence = nextBundleSeq;
                hasChange = true;
              }
              if (dbo.drop_detail && local.delivery_detail !== dbo.drop_detail) {
                local.delivery_detail = dbo.drop_detail;
                hasChange = true;
              }
              const hydratedPhone = dbo.contact_phone || meta?.customer_phone || '';
              if (hydratedPhone && local.customer_phone !== hydratedPhone) {
                local.customer_phone = hydratedPhone;
                local.contact_phone = hydratedPhone;
                hasChange = true;
              } else if (hydratedPhone && local.contact_phone !== hydratedPhone) {
                local.contact_phone = hydratedPhone;
                hasChange = true;
              }
              if (local.status !== dbo.status) {
                local.status = dbo.status;
                if (dbo.delivered_at) local.completed_at = dbo.delivered_at;
                hasChange = true;
              }
              if (dbo.accepted_at && local.accepted_at !== dbo.accepted_at) {
                local.accepted_at = dbo.accepted_at;
                hasChange = true;
              }
              if (dbo.ready_at && local.ready_at !== dbo.ready_at) {
                local.ready_at = dbo.ready_at;
                hasChange = true;
              }
              if (dbo.picked_up_at && local.picked_up_at !== dbo.picked_up_at) {
                local.picked_up_at = dbo.picked_up_at;
                hasChange = true;
              }
              if (Boolean(dbo.is_scheduled) !== Boolean(local.is_scheduled)) {
                local.is_scheduled = Boolean(dbo.is_scheduled);
                local.scheduled_for = dbo.scheduled_for || local.scheduled_for;
                local.merchant_alert_at = dbo.merchant_alert_at || local.merchant_alert_at;
                local.rider_dispatch_at = dbo.rider_dispatch_at || local.rider_dispatch_at;
                hasChange = true;
              }
              if (
                dbo.merchant_scheduled_notified_at &&
                local.merchant_scheduled_notified_at !== dbo.merchant_scheduled_notified_at
              ) {
                local.merchant_scheduled_notified_at = dbo.merchant_scheduled_notified_at;
                hasChange = true;
              }
              if (
                dbo.rider_scheduled_dispatched_at &&
                local.rider_scheduled_dispatched_at !== dbo.rider_scheduled_dispatched_at
              ) {
                local.rider_scheduled_dispatched_at = dbo.rider_scheduled_dispatched_at;
                hasChange = true;
              }
              if (meta) {
                const applyIfChanged = (key: keyof DemoOrder, val: any) => {
                  if (val !== undefined && val !== null && (local as any)[key] !== val) {
                    (local as any)[key] = val;
                    hasChange = true;
                  }
                };
                if (meta.shop_name) applyIfChanged('shop_name', meta.shop_name);
                if (meta.shop_address) applyIfChanged('shop_address', meta.shop_address);
                if (meta.rider_name) applyIfChanged('rider_name', meta.rider_name);
                if (meta.rider_phone) applyIfChanged('rider_phone', meta.rider_phone);
                if (meta.rider_plate) applyIfChanged('rider_plate', meta.rider_plate);
                if (meta.rider_model) applyIfChanged('rider_model', meta.rider_model);
                if (meta.rider_avatar_url) applyIfChanged('rider_avatar_url', meta.rider_avatar_url);
                if (meta.rider_rating_avg != null) applyIfChanged('rider_rating_avg', Number(meta.rider_rating_avg));
                if (meta.rider_rating_count != null) applyIfChanged('rider_rating_count', Number(meta.rider_rating_count));
                if (meta.customer_name) applyIfChanged('customer_name', meta.customer_name);
                if (meta.customer_avatar_url) applyIfChanged('customer_avatar_url', meta.customer_avatar_url);
                if (meta.merchant_avatar_url) applyIfChanged('merchant_avatar_url', meta.merchant_avatar_url);
              }
              if (dbo.rider_id !== undefined && local.rider_id !== dbo.rider_id) {
                local.rider_id = dbo.rider_id;
                hasChange = true;
              }
              if (dbo.payment_status && local.payment_status !== dbo.payment_status) {
                local.payment_status = dbo.payment_status;
                hasChange = true;
              }
              if (dbo.slip_url && (local as any).slip_url !== dbo.slip_url) {
                (local as any).slip_url = dbo.slip_url;
                hasChange = true;
              }
              if (dbo.pickup_photo_url && (local as any).pickup_photo_url !== dbo.pickup_photo_url) {
                (local as any).pickup_photo_url = dbo.pickup_photo_url;
                hasChange = true;
              }
              if (dbo.delivery_photo_url && (local as any).delivery_photo_url !== dbo.delivery_photo_url) {
                (local as any).delivery_photo_url = dbo.delivery_photo_url;
                hasChange = true;
              }
              if (dbo.cancel_reason && (local as any).cancel_reason !== dbo.cancel_reason) {
                (local as any).cancel_reason = dbo.cancel_reason;
                hasChange = true;
              }
            }
          });
          if (hasChange) {
            await this.saveOrders(orders);
          }
        }
      } catch (cloudErr) {
        // Fallback silently if offline
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }

      // Populate per-shop monthly sequence counters without overwriting authoritative server order_no
      const needsSeqMigration = orders.some((o) => !o.shop_order_seq);
      if (needsSeqMigration) {
        orders = normalizeMonthlyOrderNumbers(orders);
        await this.saveOrders(orders);
      }

      this.ordersCache = { items: orders, fetchedAt: Date.now() };
      return orders;
    } catch {
      return INITIAL_ORDERS;
    }
  }

  static async saveOrders(orders: DemoOrder[]): Promise<void> {
    this.ordersCache = { items: orders, fetchedAt: Date.now() };
    try {
      await AsyncStorage.setItem(STORAGE_KEY_ORDERS, JSON.stringify(orders));
    } catch (e) {
      console.warn('Error saving demo orders:', e);
    }
  }

  /**
   * Retrieves total monthly orders and latest order sequence for a shop.
   */
  static async getShopMonthlyOrderStats(
    merchantId: number,
    targetDate: Date = new Date()
  ): Promise<{ count: number; monthKey: string; latestOrderNo: string }> {
    const orders = await this.getOrders();
    const year = targetDate.getFullYear();
    const month = targetDate.getMonth() + 1;
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;

    const shopOrdersThisMonth = orders.filter((o) => {
      if ((o.merchant_id || 0) !== merchantId) return false;
      const od = o.placed_at ? new Date(o.placed_at) : new Date();
      const oMonthKey = `${od.getFullYear()}-${String(od.getMonth() + 1).padStart(2, '0')}`;
      return oMonthKey === monthKey;
    });

    const count = shopOrdersThisMonth.length;
    return {
      count,
      monthKey,
      latestOrderNo: count > 0 ? String(count).padStart(3, '0') : '000',
    };
  }

  static async addOrder(newOrder: Omit<DemoOrder, 'id' | 'order_no'>): Promise<DemoOrder> {
    const orders = await this.getOrders();
    const existingIds = new Set(orders.map((o) => Number(o.id)));
    let id = (Math.floor(Date.now() / 10) % 1900000000) + 100000 + Math.floor(Math.random() * 999);
    while (existingIds.has(id)) {
      id += 1;
    }

    // Calculate shop order sequence for current month (counts from 1 and resets when month ends)
    const placedDate = newOrder.placed_at ? new Date(newOrder.placed_at) : new Date();
    const targetMonthKey = `${placedDate.getFullYear()}-${String(placedDate.getMonth() + 1).padStart(2, '0')}`;
    const targetMerchantId = newOrder.merchant_id || 0;

    const existingMonthOrders = orders.filter((o) => {
      if ((o.merchant_id || 0) !== targetMerchantId) return false;
      const od = o.placed_at ? new Date(o.placed_at) : new Date();
      const oMonthKey = `${od.getFullYear()}-${String(od.getMonth() + 1).padStart(2, '0')}`;
      return oMonthKey === targetMonthKey;
    });

    const shop_order_seq = existingMonthOrders.length + 1;
    const order_no = String(shop_order_seq).padStart(3, '0');

    const isPickup = newOrder.delivery_mode === 'pickup';
    const subtotal = Number.isFinite(Number(newOrder.subtotal)) ? Math.max(0, Number(newOrder.subtotal)) : 0;
    const isRide = newOrder.order_type === 'ride';
    const customerPlatformFee = newOrder.platform_fee ?? (isRide ? 2 : calculateCustomerPlatformFee(subtotal));
    const merchantPlatformFee = isRide ? 0 : (newOrder.merchant_platform_fee ?? calculateMerchantPlatformFee(subtotal));
    const monthlyCount = existingMonthOrders.filter(
      (o) => o.status !== 'cancelled' && o.status !== 'merchant_rejected'
    ).length;
    const tierInfo = getMerchantGpTier(monthlyCount);
    const gpPercent = isRide ? 0 : (newOrder.gp_percent ?? tierInfo.gpPercent);
    const gpAmount = isRide ? 0 : (newOrder.gp_amount ?? Number(((subtotal * gpPercent) / 100).toFixed(2)));
    const merchantPayout = isRide ? 0 : (newOrder.merchant_payout ?? Number(Math.max(0, subtotal - gpAmount - merchantPlatformFee).toFixed(2)));
    const deliveryFee = isPickup ? 0 : (Number.isFinite(Number(newOrder.delivery_fee)) ? Math.max(0, Number(newOrder.delivery_fee)) : 0);
    const riderPayout = isPickup ? 0 : (newOrder.rider_payout ?? deliveryFee);
    const totalAmount = isPickup
      ? (newOrder.total_amount ?? Number((subtotal + customerPlatformFee).toFixed(2)))
      : (newOrder.total_amount ?? Number((subtotal + deliveryFee + customerPlatformFee).toFixed(2)));
    const paymentMethod = isPickup ? 'promptpay' : (newOrder.payment_method || 'promptpay');
    const paymentStatus = newOrder.payment_status || 'unpaid';

    const fullOrder: DemoOrder = {
      ...newOrder,
      id,
      order_no,
      shop_order_seq,
      shop_month_year: targetMonthKey,
      delivery_mode: newOrder.delivery_mode || 'delivery',
      rider_id: isPickup ? null : newOrder.rider_id,
      delivery_fee: deliveryFee,
      rider_payout: riderPayout,
      total_amount: totalAmount,
      payment_status: paymentStatus,
      payment_method: paymentMethod,
      platform_fee: customerPlatformFee,
      merchant_platform_fee: merchantPlatformFee,
      gp_percent: gpPercent,
      gp_amount: gpAmount,
      merchant_payout: merchantPayout,
    };
    const updated = [fullOrder, ...orders];
    await this.saveOrders(updated);
    this.invalidateOrdersCache();
    this.notifyOrderChange(fullOrder, 'created');

    // Sync order creation to Supabase Cloud Database (only for valid merchant_id > 0)
    if (fullOrder.merchant_id > 0) {
      try {
        supabase
          .from('orders')
          .insert({
            id,
            order_no,
            customer_id: fullOrder.customer_id,
            merchant_id: fullOrder.merchant_id,
            rider_id: fullOrder.rider_id ?? null,
            status: fullOrder.status || 'placed',
            pickup_lat: fullOrder.pickup_lat ?? 16.9688,
            pickup_lng: fullOrder.pickup_lng ?? 103.2185,
            pickup_address: fullOrder.shop_address || 'ที่อยู่ร้านค้า',
            drop_lat: fullOrder.drop_lat ?? 16.971,
            drop_lng: fullOrder.drop_lng ?? 103.221,
            drop_address: fullOrder.delivery_address || 'ที่อยู่จัดส่งลูกค้า',
            distance_km: fullOrder.distance_km ?? 0,
            pricing_version: 1,
            delivery_fee: fullOrder.delivery_fee ?? 0,
            subtotal: fullOrder.subtotal ?? 0,
            platform_fee: fullOrder.platform_fee ?? 0,
            merchant_platform_fee: fullOrder.merchant_platform_fee ?? 0,
            delivery_mode: fullOrder.delivery_mode || 'delivery',
            total_amount: fullOrder.total_amount ?? 0,
            gp_percent: fullOrder.gp_percent ?? gpPercent,
            gp_amount: fullOrder.gp_amount ?? 0,
            merchant_payout: fullOrder.merchant_payout ?? 0,
            rider_payout: fullOrder.rider_payout ?? 0,
            payment_method: fullOrder.payment_method || 'promptpay',
            payment_status: fullOrder.payment_status || 'unpaid',
            placed_at: fullOrder.placed_at || new Date().toISOString(),
            is_scheduled: Boolean(fullOrder.is_scheduled),
            scheduled_for: fullOrder.scheduled_for ?? null,
            merchant_alert_at: fullOrder.merchant_alert_at ?? null,
            rider_dispatch_at: fullOrder.rider_dispatch_at ?? null,
            payment_plan: 'full',
            gp_excluded: false,
          })
          .then(({ error }: any) => {
            if (error) console.warn('Supabase order insert sync note:', error.message);
          });
      } catch (e) {
        console.warn('Supabase cloud insert error:', e);
      }
    }

    return fullOrder;
  }

  private static acceptLocks: Set<string> = new Set();

  /**
   * Atomically claim an order for a rider (prevents double-accept race conditions & >3 active jobs).
   */
  static async acceptOrderAtomically(
    orderId: number | string,
    riderId: number
  ): Promise<DemoOrder> {
    const numericId = Number(orderId);
    if (!Number.isFinite(numericId) || numericId <= 0) {
      throw new Error('รหัสคำสั่งซื้อไม่ถูกต้อง');
    }
    const orderLockKey = `order:${numericId}`;
    const riderLockKey = `rider:${Number(riderId)}`;
    if (this.acceptLocks.has(orderLockKey) || this.acceptLocks.has(riderLockKey)) {
      throw new Error('กำลังดำเนินการรับงานอยู่ กรุณารอสักครู่');
    }
    this.acceptLocks.add(orderLockKey);
    this.acceptLocks.add(riderLockKey);

    try {
      this.invalidateRiderActiveOrdersCache(Number(riderId));
      const orders = await this.getOrders({ forceRefresh: true });
      const idx = orders.findIndex((o) => Number(o.id) === numericId);
      if (idx === -1) {
        throw new Error('ไม่พบคำสั่งซื้อนี้ในระบบ');
      }

      const target = orders[idx];
      if (['delivered', 'cancelled', 'merchant_rejected'].includes(target.status)) {
        throw new Error('คำสั่งซื้อนี้ถูกยกเลิกหรือปิดงานไปแล้ว ไม่สามารถรับงานได้');
      }
      if (target.delivery_mode === 'pickup') {
        throw new Error('คำสั่งซื้อนี้เป็นแบบลูกค้ารับเองที่ร้าน ไม่ต้องใช้ไรเดอร์');
      }
      if (target.rider_id && Number(target.rider_id) !== Number(riderId)) {
        throw new Error('งานนี้มีไรเดอร์ท่านอื่นกดรับไปแล้วครับ');
      }

      const targetBundleId = target.bundle_group_id ? String(target.bundle_group_id) : null;
      const otherActiveJobs = orders.filter(
        (o) =>
          Number(o.id) !== numericId &&
          (!targetBundleId || String(o.bundle_group_id || '') !== targetBundleId) &&
          o.delivery_mode !== 'pickup' &&
          ['rider_assigned', 'picked_up', 'delivering'].includes(o.status) &&
          Number(o.rider_id) === Number(riderId)
      );
      if (countDistinctRiderActiveTasks(otherActiveJobs) >= 3) {
        throw new Error('คุณมีงานค้างในคิวครบสูงสุด 3 งานแล้ว กรุณาปิดงานเดิมก่อนรับงานใหม่');
      }

      const updated = await this.updateOrderStatus(numericId, 'rider_assigned', {
        rider_id: riderId,
        rider_accepted_at: new Date().toISOString(),
      });
      this.invalidateRiderActiveOrdersCache(Number(riderId));
      if (!updated) {
        throw new Error('ไม่สามารถบันทึกการรับงานได้');
      }
      return updated;
    } finally {
      this.acceptLocks.delete(orderLockKey);
      this.acceptLocks.delete(riderLockKey);
    }
  }

  /**
   * Rule #26: Rider cancels an assigned job with mandatory reason (zero compensation).
   * If the merchant already accepted/is cooking, re-queues the order with rider_id = null so another rider can pick it up.
   */
  static async riderCancelOrderWithReason(
    orderId: number | string,
    riderId: number,
    reason: string
  ): Promise<{ order: DemoOrder; requeuedForNextRider: boolean }> {
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) {
      throw new Error('กรุณาระบุเหตุผลการยกเลิกงานอย่างน้อย 3 ตัวอักษร');
    }

    const numericId = Number(orderId);
    if (!Number.isFinite(numericId) || numericId <= 0) {
      throw new Error('รหัสคำสั่งซื้อไม่ถูกต้อง');
    }
    const orders = await this.getOrders();
    const idx = orders.findIndex((o) => Number(o.id) === numericId);
    const existing = idx >= 0 ? orders[idx] : null;

    if (existing) {
      if (['delivered', 'cancelled', 'merchant_rejected'].includes(existing.status)) {
        throw new Error('ออเดอร์นี้ปิดงานหรือยกเลิกไปแล้ว');
      }
      if (['picked_up', 'delivering'].includes(existing.status)) {
        throw new Error(
          'ไม่สามารถยกเลิกงานหลังรับอาหารจากร้านแล้วได้ (หากติดต่อลูกค้าไม่ได้ กรุณาโทร 3 สาย + รอ 10 นาที และนำอาหารส่งคืนร้าน)'
        );
      }
    }

    const prevHistory = Array.isArray(existing?.rider_cancel_history)
      ? existing.rider_cancel_history
      : [];
    const nextHistory = [
      ...prevHistory,
      {
        rider_id: riderId,
        reason: cleanReason,
        cancelled_at: new Date().toISOString(),
      },
    ];

    const shopAlreadyWorking =
      Boolean(existing && existing.merchant_id > 0) &&
      ['merchant_accepted', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'delivering'].includes(
        existing?.status || 'rider_assigned'
      );

    // Re-queue via authoritative server RPC (supports live Supabase orders not present in local DemoStore & atomic Multi-Shop bundle unassign)
    let nextStatus: OrderStatus = shopAlreadyWorking ? 'preparing' : 'placed';
    const { data: rpcCancelData, error: cancelRpcErr } = await supabase.rpc(
      'fn_rider_cancel_job_with_reason',
      {
        p_order_id: numericId,
        p_reason: cleanReason,
      }
    );
    if (cancelRpcErr) {
      throw new Error(cancelRpcErr.message || 'ไม่สามารถยกเลิกและส่งต่องานบนเซิร์ฟเวอร์ได้');
    }
    if (rpcCancelData?.requeued_status) {
      nextStatus = rpcCancelData.requeued_status as OrderStatus;
    }

    const unassignedIds: number[] = Array.isArray(rpcCancelData?.unassigned_order_ids)
      ? rpcCancelData.unassigned_order_ids
          .map((id: any) => Number(id))
          .filter((id: number) => Number.isFinite(id) && id > 0)
      : [numericId];

    let updated: DemoOrder | null = null;
    for (const targetId of unassignedIds) {
      const hasLocal = orders.some((o) => Number(o.id) === targetId);
      if (hasLocal) {
        const res = await this.updateOrderStatus(targetId, nextStatus, {
          rider_id: null,
          rider_accepted_at: undefined,
          rider_cancel_history: nextHistory,
          cancel_reason: `ไรเดอร์ขอยกเลิกงานและส่งต่อให้ไรเดอร์ท่านอื่น: ${cleanReason}`,
        });
        if (targetId === numericId) updated = res;
      }
    }

    if (!updated) {
      this.invalidateOrdersCache();
      const fallbackOrder = ({
        ...(existing || {}),
        id: numericId,
        status: nextStatus,
        rider_id: null,
        cancel_reason: `ไรเดอร์ขอยกเลิกงานและส่งต่อให้ไรเดอร์ท่านอื่น: ${cleanReason}`,
      } as unknown) as DemoOrder;
      this.notifyOrderChange(fallbackOrder, 'status_changed');
      return {
        order: fallbackOrder,
        requeuedForNextRider: true,
      };
    }

    this.invalidateOrdersCache();
    return { order: updated, requeuedForNextRider: true };
  }

  static async updateOrderStatus(
    orderId: number | string,
    status: OrderStatus,
    patch?: Partial<DemoOrder>
  ): Promise<DemoOrder | null> {
    const numericId = Number(orderId);
    const orders = await this.getOrders();
    const idx = orders.findIndex((o) => Number(o.id) === numericId);
    if (idx === -1) return null;

    const previousStatus = orders[idx].status;
    // Prevent reverting terminal states (stops double-payouts and post-cancellation resurrection)
    const terminalStatuses: OrderStatus[] = ['delivered', 'cancelled', 'merchant_rejected'];
    if (terminalStatuses.includes(previousStatus) && status !== previousStatus) {
      console.warn(`[DemoStore] Blocked illegal transition from terminal status ${previousStatus} -> ${status}`);
      return orders[idx];
    }

    const shouldRestoreStock =
      (status === 'cancelled' || status === 'merchant_rejected') &&
      !terminalStatuses.includes(previousStatus) &&
      !orders[idx].stock_restored &&
      orders[idx].merchant_id > 0 &&
      Array.isArray(orders[idx].items) &&
      orders[idx].items.length > 0;

    const nowIso = new Date().toISOString();
    const isAcceptTransition = status === 'merchant_accepted' || status === 'preparing';
    orders[idx] = {
      ...orders[idx],
      status,
      ...patch,
      ...(isAcceptTransition && !orders[idx].accepted_at ? { accepted_at: nowIso } : {}),
      ...(status === 'ready_for_pickup' && !orders[idx].ready_at ? { ready_at: nowIso } : {}),
      ...((status === 'picked_up' || status === 'delivering') && !orders[idx].picked_up_at
        ? { picked_up_at: nowIso }
        : {}),
      ...(shouldRestoreStock ? { stock_restored: true } : {}),
      ...(status === 'delivered' && previousStatus !== 'delivered' ? { completed_at: nowIso } : {}),
    };
    await this.saveOrders(orders);
    this.invalidateOrdersCache();
    this.notifyOrderChange(orders[idx], 'status_changed');

    if (shouldRestoreStock) {
      const restoreLines = orders[idx].items
        .filter((it) => Number(it.menu_item_id) > 0 && Number(it.quantity) > 0)
        .map((it) => ({
          menu_item_id: Number(it.menu_item_id),
          qty: Math.max(1, Math.floor(Number(it.quantity))),
          name: it.name,
        }));
      if (restoreLines.length > 0) {
        MenuService.restoreStockForOrder(orders[idx].merchant_id, restoreLines).catch((e) =>
          console.warn('Stock restore warning:', e)
        );
      }
    }

    // Sync order update to Supabase Cloud Database
    try {
      const updatePayload: any = {
        status,
        ...(status === 'delivered' ? { delivered_at: new Date().toISOString() } : {}),
      };
      if (patch?.payment_status) updatePayload.payment_status = patch.payment_status;
      if (patch?.rider_id !== undefined) updatePayload.rider_id = patch.rider_id;
      if (patch?.pickup_photo_url) updatePayload.pickup_photo_url = patch.pickup_photo_url;
      if (patch?.delivery_photo_url) updatePayload.delivery_photo_url = patch.delivery_photo_url;
      if (patch?.cancel_reason) updatePayload.cancel_reason = patch.cancel_reason;

      supabase
        .from('orders')
        .update(updatePayload)
        .eq('id', orderId)
        .then(({ error }: any) => {
          if (error) console.warn('Supabase order status update sync note:', error.message);
        });
    } catch (e) {
      console.warn('Supabase cloud update error:', e);
    }

    // Automatically deposit delivery payout to rider wallet & merchant payout to canonical merchant wallet when delivered
    if (status === 'delivered' && previousStatus !== 'delivered') {
      const riderId = orders[idx].rider_id;
      const payout = orders[idx].rider_payout || 0;
      if (riderId && payout > 0 && orders[idx].delivery_mode !== 'pickup') {
        await this.addRiderEarnings(payout, riderId);
      }

      const merchantId = orders[idx].merchant_id;
      const merchantPayout = orders[idx].merchant_payout || 0;
      const isOnlinePaidOrder =
        orders[idx].payment_method !== 'cash' && orders[idx].payment_status === 'paid';
      // Credit merchant online wallet ONLY for non-cash PromptPay/transfer paid orders (prevents double-pay on cash orders!)
      if (merchantId > 0 && merchantPayout > 0 && isOnlinePaidOrder) {
        const key = `dumri_merchant_wallet_prod_v1_${merchantId}`;
        const raw = await AsyncStorage.getItem(key);
        const cur = raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : 0;
        const updated = Number((cur + merchantPayout).toFixed(2));
        await AsyncStorage.setItem(key, String(updated));
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          try {
            window.dispatchEvent(
              new CustomEvent('dumri_merchant_wallet_event', {
                detail: { merchantId, balance: updated },
              })
            );
            window.localStorage.setItem(
              'dumri_cross_tab_sync_merchant_wallet',
              JSON.stringify({ merchantId, balance: updated, timestamp: Date.now() })
            );
          } catch {}
        }
      }
    }

    return orders[idx];
  }

  static async getAddresses(): Promise<DemoAddress[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ADDRESSES);
      if (raw) return JSON.parse(raw);
      return [];
    } catch {
      return [];
    }
  }

  static async addAddress(
    addr: Omit<DemoAddress, 'id' | 'is_default'> & { is_default?: boolean }
  ): Promise<DemoAddress> {
    const list = await this.getAddresses();
    const existingIds = new Set(list.map((a) => Number(a.id)));
    let id = (Math.floor(Date.now() / 10) % 1900000000) + 10000 + Math.floor(Math.random() * 999);
    while (existingIds.has(id)) {
      id += 1;
    }
    const shouldBeDefault = addr.is_default !== undefined ? addr.is_default : (list.length === 0);
    if (shouldBeDefault) {
      list.forEach((a) => {
        a.is_default = false;
      });
    }
    const newAddress: DemoAddress = {
      ...addr,
      id,
      is_default: shouldBeDefault,
    };
    const updated = [newAddress, ...list];
    await AsyncStorage.setItem(STORAGE_KEY_ADDRESSES, JSON.stringify(updated));
    return newAddress;
  }

  static async upsertSpecialAddress(address: DemoAddress): Promise<DemoAddress> {
    const list = await this.getAddresses();
    const idx = list.findIndex((a) => a.id === address.id);
    let updated: DemoAddress[];
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...address };
      updated = [...list];
    } else {
      updated = [address, ...list];
    }
    await AsyncStorage.setItem(STORAGE_KEY_ADDRESSES, JSON.stringify(updated));
    return address;
  }

  static async updateAddress(
    id: number,
    patch: Partial<Omit<DemoAddress, 'id'>>
  ): Promise<DemoAddress | null> {
    const list = await this.getAddresses();
    const idx = list.findIndex((a) => a.id === id);
    if (idx === -1) return null;

    if (patch.is_default) {
      list.forEach((a) => {
        a.is_default = a.id === id;
      });
    }

    list[idx] = { ...list[idx], ...patch };
    await AsyncStorage.setItem(STORAGE_KEY_ADDRESSES, JSON.stringify(list));
    return list[idx];
  }

  static async deleteAddress(id: number): Promise<void> {
    const list = await this.getAddresses();
    const updated = list.filter((a) => a.id !== id);
    if (updated.length > 0 && !updated.some((a) => a.is_default)) {
      updated[0].is_default = true;
    }
    await AsyncStorage.setItem(STORAGE_KEY_ADDRESSES, JSON.stringify(updated));
  }

  static async setDefaultAddress(id: number): Promise<void> {
    const list = await this.getAddresses();
    const updated = list.map((a) => ({
      ...a,
      is_default: a.id === id,
    }));
    await AsyncStorage.setItem(STORAGE_KEY_ADDRESSES, JSON.stringify(updated));
  }

  static async getRiderWalletBalance(riderId?: number): Promise<number> {
    try {
      const targetRiderId = Number(riderId || 0);
      if (!Number.isFinite(targetRiderId) || targetRiderId <= 0) return 0;
      const key = `${STORAGE_KEY_WALLET}_${targetRiderId}`;
      const orders = await this.getOrders();

      // Rule: เงินค่ารอบจะเข้ากระเป๋าเมื่อส่งสำเร็จจบขั้นตอน (status === 'delivered') — ไม่มีการหักค่าระบบจากไรเดอร์
      const deliveredOrders = orders.filter(
        (o) =>
          o.delivery_mode !== 'pickup' &&
          Number(o.rider_id) === targetRiderId &&
          o.status === 'delivered'
      );

      // Clean slate for rider wallet: starts at 0฿ (strictly linked to verified PromptPay job payouts & Rule #26 reimbursements)
      let promptpayEarnings = 0;

      deliveredOrders.forEach((o) => {
        if (o.payment_method !== 'cash' && o.payment_status === 'paid') {
          promptpayEarnings += Number(o.rider_payout) || 0;
        }
      });

      // Rule #26 (Option A): Include verified returned-to-shop reimbursements (food advance + round fee)
      let rule26Reimbursements = 0;
      orders
        .filter(
          (o) =>
            o.delivery_mode !== 'pickup' &&
            Number(o.rider_id) === targetRiderId &&
            o.status === 'cancelled' &&
            o.returned_to_shop === true
        )
        .forEach((o) => {
          rule26Reimbursements +=
            (Number(o.rider_payout_paid) || 0) +
            (Number(o.rider_food_cost_reimbursed) || 0);
        });

      // Bonus: 1 THB per 2 qualifying delivered food/service orders (subtotal >= 100 THB, excluding Laundry mirror orders)
      const qualifyingOrders = deliveredOrders.filter((o) => {
        const ordNo = String(o.order_no || '');
        if (ordNo.startsWith('LD-') || ordNo.startsWith('LDR-')) return false;
        if ((o as any).gp_exclusion_reason === 'DUMRI Laundry GP 0% pass-through') return false;
        return (o.subtotal || 0) >= 100;
      }).length;
      const bonusEarnings = Math.floor(qualifyingOrders / 2);

      // Deduct withdrawals (pending or completed, excluding rejected) from canonical WithdrawalService storage key
      let totalWithdrawn = 0;
      try {
        const rawW = await AsyncStorage.getItem('dumri_withdrawal_requests_prod_v1');
        if (rawW) {
          const wList = JSON.parse(rawW);
          if (Array.isArray(wList)) {
            totalWithdrawn = wList
              .filter(
                (w: any) =>
                  w.requester_type === 'rider' &&
                  Number(w.requester_id) === targetRiderId &&
                  w.status !== 'rejected'
              )
              .reduce((sum: number, w: any) => {
                const amt = Number(w.amount);
                return sum + (Number.isFinite(amt) && amt > 0 ? amt : 0);
              }, 0);
          }
        }
      } catch {}

      const computedBalance = Math.max(
        0,
        Number(
          (
            promptpayEarnings +
            rule26Reimbursements +
            bonusEarnings -
            totalWithdrawn
          ).toFixed(2)
        )
      );
      await AsyncStorage.setItem(key, String(computedBalance));
      return computedBalance;
    } catch {
      return 0;
    }
  }

  static async topUpRiderWallet(_amount: number, _riderId?: number): Promise<number> {
    throw new Error('ระบบไม่อนุญาตให้เติมเครดิตเองโดยไม่มีการยืนยันยอดโอนผ่านธนาคาร (ป้องกันการสร้างยอดเงินเท็จ)');
  }

  static async addRiderEarnings(amount: number, riderId?: number): Promise<number> {
    return this.getRiderWalletBalance(riderId);
  }

  static async withdrawRiderWallet(amount: number, riderId?: number): Promise<number> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('จำนวนเงินที่ถอนต้องมากกว่า 0 บาท');
    }
    const key = riderId ? `${STORAGE_KEY_WALLET}_${riderId}` : STORAGE_KEY_WALLET;
    const current = await this.getRiderWalletBalance(riderId);
    if (amount > current) {
      throw new Error(`ยอดเงินในกระเป๋าไม่เพียงพอ (คงเหลือ ฿${current.toLocaleString()})`);
    }
    const updated = Math.max(0, Number((current - amount).toFixed(2)));
    await AsyncStorage.setItem(key, String(updated));
    return updated;
  }

  static async getReviews(merchantId?: number): Promise<DemoReview[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_REVIEWS);
      let list: DemoReview[] = raw !== null ? JSON.parse(raw) : INITIAL_REVIEWS;
      if (merchantId) {
        list = list.filter((r) => r.merchant_id === merchantId);
      }
      return list;
    } catch {
      return [];
    }
  }

  static async addReviewReply(
    reviewId: number,
    replyText: string
  ): Promise<DemoReview | null> {
    const list = await this.getReviews();
    const idx = list.findIndex((r) => r.id === reviewId);
    if (idx === -1) return null;
    list[idx] = {
      ...list[idx],
      reply: {
        text: replyText,
        replied_at: new Date().toISOString(),
      },
    };
    await AsyncStorage.setItem(STORAGE_KEY_REVIEWS, JSON.stringify(list));
    return list[idx];
  }

  static async submitReview(
    review: Omit<DemoReview, 'id' | 'created_at'>
  ): Promise<DemoReview> {
    const list = await this.getReviews();
    const existingIdx = list.findIndex((r) => Number(r.order_id) === Number(review.order_id));
    if (existingIdx >= 0) {
      const updatedReview: DemoReview = {
        ...list[existingIdx],
        ...review,
      };
      list[existingIdx] = updatedReview;
      await AsyncStorage.setItem(STORAGE_KEY_REVIEWS, JSON.stringify(list));
      return updatedReview;
    }
    const existingIds = new Set(list.map((r) => Number(r.id)));
    let id = (Math.floor(Date.now() / 10) % 1900000000) + 100000 + Math.floor(Math.random() * 999);
    while (existingIds.has(id)) {
      id += 1;
    }
    const newReview: DemoReview = {
      ...review,
      id,
      created_at: new Date().toISOString(),
    };
    const updated = [newReview, ...list];
    await AsyncStorage.setItem(STORAGE_KEY_REVIEWS, JSON.stringify(updated));
    return newReview;
  }

  /**
   * Rider review summary from customers (live reviews only, zero fake baseline).
   */
  static async getRiderReviewSummary(riderId?: number): Promise<{
    average: number;
    count: number;
    newCount: number;
    latestComment: string | null;
  }> {
    const targetRiderId = Number(riderId || 0);
    if (!Number.isFinite(targetRiderId) || targetRiderId <= 0) {
      return { average: 0, count: 0, newCount: 0, latestComment: null };
    }

    const cached = this.riderReviewSummaryCache.get(targetRiderId);
    if (cached && Date.now() - cached.fetchedAt < 15_000) {
      return cached.data;
    }

    const inFlight = this.inFlightRiderReviewSummary.get(targetRiderId);
    if (inFlight) {
      return inFlight;
    }

    const flight = this.fetchRiderReviewSummaryInternal(targetRiderId)
      .then((res) => {
        this.riderReviewSummaryCache.set(targetRiderId, { data: res, fetchedAt: Date.now() });
        return res;
      })
      .finally(() => {
        this.inFlightRiderReviewSummary.delete(targetRiderId);
      });
    this.inFlightRiderReviewSummary.set(targetRiderId, flight);
    return flight;
  }

  private static async fetchRiderReviewSummaryInternal(targetRiderId: number): Promise<{
    average: number;
    count: number;
    newCount: number;
    latestComment: string | null;
  }> {
    try {

      // 1. Live Supabase reviews table (authoritative source of truth)
      try {
        const { data: dbRevs, error: dbErr } = await supabase
          .from('reviews')
          .select('rating, comment, created_at')
          .eq('target_type', 'rider')
          .eq('target_id', targetRiderId)
          .eq('is_hidden', false)
          .order('created_at', { ascending: false })
          .limit(200);

        if (!dbErr && Array.isArray(dbRevs) && dbRevs.length > 0) {
          const count = dbRevs.length;
          const sum = dbRevs.reduce((s: number, r: any) => s + Number(r.rating || 0), 0);
          const sevenDaysAgo = Date.now() - 7 * 24 * 3600 * 1000;
          const newCount = dbRevs.filter(
            (r: any) => new Date(r.created_at || 0).getTime() >= sevenDaysAgo
          ).length;
          const latestComment =
            dbRevs.find((r: any) => r.comment && String(r.comment).trim())?.comment || null;
          return {
            average: Math.floor((sum / count) * 10) / 10,
            count,
            newCount,
            latestComment,
          };
        }

        const { data: rp } = await supabase
          .from('rider_profiles')
          .select('rating_avg, rating_count')
          .eq('user_id', targetRiderId)
          .maybeSingle();
        if (rp && Number(rp.rating_count || 0) > 0) {
          return {
            average: Math.floor(Number(rp.rating_avg || 0) * 10) / 10,
            count: Number(rp.rating_count || 0),
            newCount: 0,
            latestComment: null,
          };
        }
      } catch {}

      // 2. Local fallback cache
      const list = await this.getReviews();
      const riderReviews = list.filter(
        (r) =>
          typeof r.rider_rating === 'number' &&
          r.rider_rating > 0 &&
          Number(r.rider_id) === targetRiderId
      );
      if (riderReviews.length === 0) {
        return {
          average: 0,
          count: 0,
          newCount: 0,
          latestComment: null,
        };
      }
      const newSum = riderReviews.reduce((s, r) => s + (r.rider_rating || 0), 0);
      const count = riderReviews.length;
      const rawAvg = newSum / count;
      return {
        average: Math.floor(rawAvg * 10) / 10,
        count,
        newCount: riderReviews.length,
        latestComment: riderReviews[0]?.rider_comment || null,
      };
    } catch {
      return {
        average: 0,
        count: 0,
        newCount: 0,
        latestComment: null,
      };
    }
  }

  static async clearAllData(): Promise<void> {
    await this.resetToCleanProduction();
  }

  /**
   * Reset the store to 100% clean production slate (Zero Mock Data)
   * Wipes all demo orders, mock reviews, dummy addresses, and simulated wallet balance.
   */
  static async resetToCleanProduction(): Promise<void> {
    await purgeLegacyDemoData();
    this.invalidateOrdersCache();
    this.riderReviewSummaryCache.clear();
    await AsyncStorage.setItem(STORAGE_KEY_ORDERS, JSON.stringify([]));
    await AsyncStorage.setItem(STORAGE_KEY_REVIEWS, JSON.stringify([]));
    await AsyncStorage.setItem(STORAGE_KEY_ADDRESSES, JSON.stringify([]));
    await AsyncStorage.setItem(STORAGE_KEY_WALLET, '0');
    this.shopViews = {};

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        LEGACY_DEMO_STORAGE_KEYS.forEach((k) => {
          try {
            window.localStorage.removeItem(k);
          } catch {}
        });
        window.localStorage.removeItem(STORAGE_KEY_ORDERS);
        window.localStorage.removeItem(STORAGE_KEY_REVIEWS);
        window.localStorage.removeItem(STORAGE_KEY_ADDRESSES);
        window.localStorage.removeItem(STORAGE_KEY_WALLET);
        window.localStorage.setItem(
          'dumri_cross_tab_sync',
          JSON.stringify({ action: 'reset', timestamp: Date.now() })
        );
        window.dispatchEvent(new CustomEvent('dumri_order_event', { detail: { action: 'reset' } }));
      } catch {}
    }

    this.orderListeners.forEach((fn) => {
      try {
        fn({} as any, 'status_changed');
      } catch {}
    });
  }

  private static createDefaultShopViews(todayViews: number = 0, last7: number = 0, monthViews: number = 0): ShopViewStats {
    const yesterdayViews = 0;
    const days30Views = monthViews;
    const days90Views = monthViews;

    return {
      today: todayViews,
      yesterday: yesterdayViews,
      last7Days: last7,
      days30: days30Views,
      days90: days90Views,
      month: monthViews,
      lastUpdated: new Date().toISOString(),
      breakdown: {
        yesterday: {
          views: 0,
          orders: 0,
          conversionRate: 0,
          revenue: 0,
          priorViews: 0,
          growthPercent: 0,
        },
        days7: {
          views: last7,
          orders: 0,
          conversionRate: 0,
          revenue: 0,
          priorViews: 0,
          growthPercent: 0,
        },
        days30: {
          views: days30Views,
          orders: 0,
          conversionRate: 0,
          revenue: 0,
          priorViews: 0,
          growthPercent: 0,
        },
        days90: {
          views: days90Views,
          orders: 0,
          conversionRate: 0,
          revenue: 0,
          priorViews: 0,
          growthPercent: 0,
        },
      },
    };
  }

  private static shopViews: Record<number, ShopViewStats> = {};

  private static viewListeners = new Set<(merchantId: number, stats: ShopViewStats) => void>();

  static subscribeShopViews(listener: (merchantId: number, stats: ShopViewStats) => void): () => void {
    this.viewListeners.add(listener);
    return () => {
      this.viewListeners.delete(listener);
    };
  }

  static async recordShopView(merchantId: number): Promise<ShopViewStats> {
    const mId = Number(merchantId);
    if (Number.isFinite(mId) && mId > 0) {
      Promise.resolve(supabase.rpc('fn_record_merchant_shop_view', { p_merchant_id: mId })).catch(
        () => {}
      );
    }
    if (!this.shopViews[mId]) {
      this.shopViews[mId] = this.createDefaultShopViews(1, 1, 1);
    } else {
      const s = this.shopViews[mId];
      s.today += 1;
      s.last7Days += 1;
      s.days30 += 1;
      s.days90 += 1;
      s.month += 1;
      s.breakdown.days7.views += 1;
      s.breakdown.days30.views += 1;
      s.breakdown.days90.views += 1;
      s.lastUpdated = new Date().toISOString();
    }
    const updated = { ...this.shopViews[mId] };
    this.viewListeners.forEach((fn) => {
      try { fn(mId, updated); } catch {}
    });
    return updated;
  }

  static async fetchShopViewStats(merchantId: number): Promise<ShopViewStats> {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) {
      return this.createDefaultShopViews(0, 0, 0);
    }
    try {
      const { data, error } = await supabase.rpc('fn_get_merchant_shop_view_stats', {
        p_merchant_id: mId,
      });
      if (!error && data && typeof data === 'object') {
        const d: any = data;
        const today = Number(d.today || 0);
        const yesterday = Number(d.yesterday || 0);
        const last7Days = Number(d.last7Days || 0);
        const days30 = Number(d.days30 || d.month || 0);
        const days90 = Number(d.days90 || days30 || 0);
        const stats: ShopViewStats = {
          today,
          yesterday,
          last7Days,
          days30,
          days90,
          month: days30,
          lastUpdated: d.lastUpdated || new Date().toISOString(),
          hourlyToday: Array.isArray(d.hourlyToday) ? d.hourlyToday : [],
          dailyTrend: Array.isArray(d.dailyTrend) ? d.dailyTrend : [],
          breakdown: {
            yesterday: {
              views: yesterday,
              orders: 0,
              conversionRate: 0,
              revenue: 0,
              priorViews: 0,
              growthPercent: 0,
            },
            days7: {
              views: last7Days,
              orders: 0,
              conversionRate: 0,
              revenue: 0,
              priorViews: 0,
              growthPercent: 0,
            },
            days30: {
              views: days30,
              orders: 0,
              conversionRate: 0,
              revenue: 0,
              priorViews: 0,
              growthPercent: 0,
            },
            days90: {
              views: days90,
              orders: 0,
              conversionRate: 0,
              revenue: 0,
              priorViews: 0,
              growthPercent: 0,
            },
          },
        };
        this.shopViews[mId] = stats;
        return stats;
      }
    } catch {}
    return this.getShopViewStats(mId);
  }

  static getShopViewStats(merchantId: number): ShopViewStats {
    if (!this.shopViews[merchantId]) {
      this.shopViews[merchantId] = this.createDefaultShopViews(0, 0, 0);
    }
    return { ...this.shopViews[merchantId] };
  }
}
