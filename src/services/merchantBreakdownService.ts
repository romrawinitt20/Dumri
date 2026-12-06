import { doesOrderMatchZoneFilter } from '../constants/thaiGeography';
import { supabase } from '../lib/supabase';
import type { SuperAdminZoneFilter } from '../types/database.types';
import { DemoStore } from './demoStore';

export interface BreakdownOrderItem {
  name: string;
  quantity: number;
  price: number;
  options?: string[];
}

export interface BreakdownOrder {
  id: number;
  order_no: string;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  placed_at: string;
  status: 'delivered' | 'delivering' | 'cooking';
  status_text: string;
  rider_name: string;
  items: BreakdownOrderItem[];
  subtotal: number; // GMV
  delivery_fee: number;
  platform_fee: number;
  total_amount: number;
  gp_percent: number;
  gp_amount: number;
  merchant_payout: number;
}

export interface ShopBreakdown {
  shop_id: number;
  shop_name: string;
  shop_icon: string;
  category: string;
  phone: string;
  address: string;
  total_orders: number;
  gmv: number;
  gp_percent: number;
  gp_amount: number;
  merchant_payout: number;
  orders: BreakdownOrder[];
}

export const INITIAL_MERCHANT_BREAKDOWN: ShopBreakdown[] = [];

export class MerchantBreakdownService {
  /**
   * Dynamically generate shop breakdowns directly from real live orders & Supabase profiles
   * 100% single source of truth - zero hardcoded mocks
   */
  static async getBreakdowns(zoneFilter?: SuperAdminZoneFilter | null): Promise<ShopBreakdown[]> {
    try {
      const allOrders = await DemoStore.getOrders();
      const demoOrders =
        zoneFilter && zoneFilter.mode !== 'all'
          ? allOrders.filter((o) => doesOrderMatchZoneFilter(zoneFilter, o))
          : allOrders;
      if (!demoOrders || demoOrders.length === 0) {
        return [];
      }

      const merchantIds = Array.from(
        new Set(demoOrders.map((o) => Number(o.merchant_id)).filter((id) => Number.isFinite(id) && id > 0))
      );
      const riderIds = Array.from(
        new Set(demoOrders.map((o) => Number(o.rider_id)).filter((id) => Number.isFinite(id) && id > 0))
      );

      const merchantMetaMap = new Map<
        number,
        { shop_name: string; category: string; phone: string; address_text: string }
      >();
      const riderNameMap = new Map<number, string>();

      try {
        if (merchantIds.length > 0) {
          const { data: mRows } = await supabase
            .from('merchant_profiles')
            .select('user_id, shop_name, category, phone, address_text')
            .in('user_id', merchantIds);
          if (Array.isArray(mRows)) {
            mRows.forEach((row: any) => {
              const uid = Number(row.user_id);
              if (uid > 0) {
                merchantMetaMap.set(uid, {
                  shop_name: String(row.shop_name || ''),
                  category: String(row.category || ''),
                  phone: String(row.phone || ''),
                  address_text: String(row.address_text || ''),
                });
              }
            });
          }
        }
        if (riderIds.length > 0) {
          const { data: rUsers } = await supabase
            .from('users')
            .select('id, full_name')
            .in('id', riderIds);
          if (Array.isArray(rUsers)) {
            rUsers.forEach((u: any) => {
              const uid = Number(u.id);
              if (uid > 0 && u.full_name) {
                riderNameMap.set(uid, String(u.full_name));
              }
            });
          }
        }
      } catch (e) {
        console.warn('MerchantBreakdown live metadata fetch warning:', e);
      }

      const shopMap = new Map<number, ShopBreakdown>();

      demoOrders.forEach((dOrder) => {
        const sId = Number(dOrder.merchant_id);
        if (!Number.isFinite(sId) || sId <= 0) return;

        const effectiveGpPct =
          dOrder.gp_percent !== null && dOrder.gp_percent !== undefined
            ? Number(dOrder.gp_percent)
            : 5;

        if (!shopMap.has(sId)) {
          const liveMeta = merchantMetaMap.get(sId);
          shopMap.set(sId, {
            shop_id: sId,
            shop_name: liveMeta?.shop_name || dOrder.shop_name || `ร้านค้า #${sId}`,
            shop_icon: '🏪',
            category: liveMeta?.category || '',
            phone: liveMeta?.phone || '',
            address: liveMeta?.address_text || dOrder.shop_address || '',
            total_orders: 0,
            gmv: 0,
            gp_percent: effectiveGpPct,
            gp_amount: 0,
            merchant_payout: 0,
            orders: [],
          });
        }

        const shop = shopMap.get(sId)!;
        const gmv = Number(dOrder.subtotal) || 0;
        const gp =
          dOrder.gp_amount !== null && dOrder.gp_amount !== undefined
            ? Number(dOrder.gp_amount)
            : Number(((gmv * effectiveGpPct) / 100).toFixed(2));
        const mPayout =
          dOrder.merchant_payout !== null && dOrder.merchant_payout !== undefined
            ? Number(dOrder.merchant_payout)
            : Number(Math.max(0, gmv - gp).toFixed(2));

        const rId = Number(dOrder.rider_id);
        const riderName =
          Number.isFinite(rId) && rId > 0
            ? riderNameMap.get(rId) || `ไรเดอร์ #${rId}`
            : 'รอจัดสรรไรเดอร์';

        shop.orders.push({
          id: dOrder.id,
          order_no: dOrder.order_no,
          customer_name: dOrder.customer_name,
          customer_phone: dOrder.customer_phone,
          delivery_address: dOrder.delivery_address,
          placed_at:
            new Date(dOrder.placed_at).toLocaleTimeString('th-TH', {
              hour: '2-digit',
              minute: '2-digit',
            }) + ' น.',
          status: (dOrder.status === 'delivered'
            ? 'delivered'
            : dOrder.status === 'delivering'
            ? 'delivering'
            : 'cooking') as any,
          status_text:
            dOrder.status === 'delivered'
              ? '🟢 จัดส่งสำเร็จ'
              : dOrder.status === 'delivering'
              ? '⚡ กำลังนำส่ง'
              : '🟡 กำลังปรุงอาหาร',
          rider_name: riderName,
          items: dOrder.items.map((it) => ({
            name: it.name,
            quantity: it.quantity,
            price: it.price,
            options: it.options,
          })),
          subtotal: gmv,
          delivery_fee: dOrder.delivery_fee,
          platform_fee: dOrder.platform_fee,
          total_amount: dOrder.total_amount,
          gp_percent: effectiveGpPct,
          gp_amount: gp,
          merchant_payout: mPayout,
        });

        shop.total_orders += 1;
        shop.gmv = Number((shop.gmv + gmv).toFixed(2));
        shop.gp_amount = Number((shop.gp_amount + gp).toFixed(2));
        shop.merchant_payout = Number((shop.merchant_payout + mPayout).toFixed(2));
      });

      return Array.from(shopMap.values());
    } catch {
      return [];
    }
  }

  static getTotals(data: ShopBreakdown[]) {
    return data.reduce(
      (acc, shop) => {
        acc.total_orders += shop.total_orders;
        acc.total_gmv += shop.gmv;
        acc.total_gp += shop.gp_amount;
        acc.total_payout += shop.merchant_payout;
        return acc;
      },
      {
        total_shops: data.length,
        total_orders: 0,
        total_gmv: 0,
        total_gp: 0,
        total_payout: 0,
      }
    );
  }
}
