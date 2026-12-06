import AsyncStorage from '@react-native-async-storage/async-storage';
import { doesOrderMatchZoneFilter } from '../constants/thaiGeography';
import type { SuperAdminZoneFilter } from '../types/database.types';
import { DemoStore } from './demoStore';

export interface MonthlyShopStat {
  shop_id: number;
  shop_name: string;
  shop_icon: string;
  category: string;
  total_orders: number;
  gmv: number;
  gp_percent: number;
  gp_amount: number;
  merchant_payout: number;
  share_percent: number;
}

export interface WeeklyStat {
  week_name: string;
  date_range: string;
  orders: number;
  gmv: number;
  gp_amount: number;
}

export interface MonthData {
  month_id: string; // e.g. '2026-11'
  year_th: string; // '2569'
  month_name_th: string; // 'พฤศจิกายน 2569'
  month_short_th: string; // 'พ.ย. 69'
  is_current: boolean;
  total_gmv: number;
  total_gp: number;
  total_orders: number;
  active_shops: number;
  active_riders: number;
  avg_order_value: number;
  merchant_payout: number;
  growth_mom_percent: number; // compared to previous month
  weekly_stats: WeeklyStat[];
  shop_stats: MonthlyShopStat[];
}

export interface AnnualAnalyticsSummary {
  annual_gmv: number;
  annual_gp: number;
  annual_orders: number;
  annual_growth_percent: number;
  best_month_name: string;
  best_month_gmv: number;
  avg_monthly_gmv: number;
  months: MonthData[];
}

// 12 Months of realistic, satang-accurate Dumri Food Platform data
export const INITIAL_12_MONTHS_DATA: MonthData[] = [];

const STORAGE_KEY_MONTHLY_ANALYTICS = 'dumri_monthly_analytics_1year';

export class MonthlyAnalyticsService {
  /**
   * Dynamically calculate 12-month analytics directly from real DemoStore orders
   * 100% single source of truth - zero disconnected mocks
   */
  static async getAnnualData(zoneFilter?: SuperAdminZoneFilter | null): Promise<AnnualAnalyticsSummary> {
    try {
      const rawOrders = await DemoStore.getOrders();
      const isFiltered = Boolean(zoneFilter && zoneFilter.mode !== 'all');
      const orders = isFiltered
        ? rawOrders.filter((o) => doesOrderMatchZoneFilter(zoneFilter, o))
        : rawOrders;
      const thaiMonths = [
        'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
        'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
      ];
      const thaiShort = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonthIndex = now.getMonth();
      const yearTh = String(currentYear + 543);
      const yearShortTh = yearTh.slice(-2);

      // Compute chronologically (Jan -> Dec) first so real MoM growth can compare against month m - 1
      const chronologicalMonths: MonthData[] = [];

      for (let m = 0; m < 12; m++) {
        const mNum = m + 1;
        const mStr = String(mNum).padStart(2, '0');
        const monthId = `${currentYear}-${mStr}`;
        const isCurrent = m === currentMonthIndex;

        const monthOrders = orders.filter((o) => {
          const d = new Date(o.placed_at);
          return d.getFullYear() === currentYear && d.getMonth() === m;
        });

        const total_orders = monthOrders.length;
        const total_gmv = Number(monthOrders.reduce((sum, o) => sum + (Number(o.subtotal) || 0), 0).toFixed(2));
        const total_gp = Number(monthOrders.reduce((sum, o) => sum + (Number(o.gp_amount) || 0), 0).toFixed(2));
        const merchant_payout = Number(
          monthOrders.reduce(
            (sum, o) => sum + (Number(o.merchant_payout) || Math.max(0, (Number(o.subtotal) || 0) - (Number(o.gp_amount) || 0))),
            0
          ).toFixed(2)
        );
        const avg_order_value = total_orders > 0 ? Number((total_gmv / total_orders).toFixed(2)) : 0;

        const prevMonthGmv = m > 0 ? chronologicalMonths[m - 1].total_gmv : 0;
        const growth_mom_percent =
          prevMonthGmv > 0
            ? Number((((total_gmv - prevMonthGmv) / prevMonthGmv) * 100).toFixed(1))
            : 0;

        // Group by shops for shop_stats
        const shopMap = new Map<number, { name: string; count: number; gmv: number; gp: number; payout: number }>();
        monthOrders.forEach((o) => {
          const sId = Number(o.merchant_id) || 0;
          if (!shopMap.has(sId)) {
            shopMap.set(sId, { name: o.shop_name || 'ร้านค้า', count: 0, gmv: 0, gp: 0, payout: 0 });
          }
          const s = shopMap.get(sId)!;
          s.count += 1;
          s.gmv += Number(o.subtotal) || 0;
          s.gp += Number(o.gp_amount) || 0;
          s.payout += Number(o.merchant_payout) || 0;
        });

        const shop_stats: MonthlyShopStat[] = Array.from(shopMap.entries()).map(([id, s]) => ({
          shop_id: id,
          shop_name: s.name,
          shop_icon: '🏪',
          category: 'ร้านอาหารพาร์ทเนอร์',
          total_orders: s.count,
          gmv: Number(s.gmv.toFixed(2)),
          gp_percent: s.gmv > 0 ? Number(((s.gp / s.gmv) * 100).toFixed(1)) : 0,
          gp_amount: Number(s.gp.toFixed(2)),
          merchant_payout: Number(s.payout.toFixed(2)),
          share_percent: total_gmv > 0 ? Number(((s.gmv / total_gmv) * 100).toFixed(1)) : 0,
        }));

        // Group by weeks for weekly_stats
        const w1Orders = monthOrders.filter((o) => new Date(o.placed_at).getDate() <= 7);
        const w2Orders = monthOrders.filter((o) => {
          const dt = new Date(o.placed_at).getDate();
          return dt >= 8 && dt <= 14;
        });
        const w3Orders = monthOrders.filter((o) => {
          const dt = new Date(o.placed_at).getDate();
          return dt >= 15 && dt <= 21;
        });
        const w4Orders = monthOrders.filter((o) => new Date(o.placed_at).getDate() >= 22);

        const buildWeek = (name: string, range: string, wOrders: typeof monthOrders): WeeklyStat => {
          const wGmv = wOrders.reduce((sum, o) => sum + (Number(o.subtotal) || 0), 0);
          const wGp = wOrders.reduce((sum, o) => sum + (Number(o.gp_amount) || 0), 0);
          return {
            week_name: name,
            date_range: range,
            orders: wOrders.length,
            gmv: Number(wGmv.toFixed(2)),
            gp_amount: Number(wGp.toFixed(2)),
          };
        };

        const weekly_stats: WeeklyStat[] = [
          buildWeek('สัปดาห์ที่ 1', `1 - 7 ${thaiShort[m]} ${yearShortTh}`, w1Orders),
          buildWeek('สัปดาห์ที่ 2', `8 - 14 ${thaiShort[m]} ${yearShortTh}`, w2Orders),
          buildWeek('สัปดาห์ที่ 3', `15 - 21 ${thaiShort[m]} ${yearShortTh}`, w3Orders),
          buildWeek('สัปดาห์ที่ 4', `22 - 31 ${thaiShort[m]} ${yearShortTh}`, w4Orders),
        ];

        chronologicalMonths.push({
          month_id: monthId,
          year_th: yearTh,
          month_name_th: `${thaiMonths[m]} ${yearTh}`,
          month_short_th: `${thaiShort[m]} ${yearShortTh}`,
          is_current: isCurrent,
          total_gmv,
          total_gp,
          total_orders,
          active_shops: shop_stats.length,
          active_riders: new Set(monthOrders.map((o) => o.rider_id).filter(Boolean)).size,
          avg_order_value,
          merchant_payout,
          growth_mom_percent,
          weekly_stats,
          shop_stats,
        });
      }

      const months = [...chronologicalMonths].reverse();

      const totalGmv = Number(months.reduce((sum, m) => sum + m.total_gmv, 0).toFixed(2));
      const totalGp = Number(months.reduce((sum, m) => sum + m.total_gp, 0).toFixed(2));
      const totalOrders = months.reduce((sum, m) => sum + m.total_orders, 0);

      // Compute real YoY annual growth against previous year's actual orders (0 when no prior year data)
      const prevYearGmv = Number(
        orders
          .filter((o) => new Date(o.placed_at).getFullYear() === currentYear - 1)
          .reduce((sum, o) => sum + (Number(o.subtotal) || 0), 0)
          .toFixed(2)
      );
      const annualGrowthPercent =
        prevYearGmv > 0 ? Number((((totalGmv - prevYearGmv) / prevYearGmv) * 100).toFixed(1)) : 0;

      const bestMonth = [...months].sort((a, b) => b.total_gmv - a.total_gmv)[0] || months[0];

      return {
        annual_gmv: totalGmv,
        annual_gp: totalGp,
        annual_orders: totalOrders,
        annual_growth_percent: annualGrowthPercent,
        best_month_name: totalGmv > 0 && bestMonth ? bestMonth.month_name_th : '-',
        best_month_gmv: totalGmv > 0 && bestMonth ? bestMonth.total_gmv : 0,
        avg_monthly_gmv: totalGmv > 0 ? Math.round(totalGmv / 12) : 0,
        months,
      };
    } catch (e) {
      console.warn('Error loading annual analytics:', e);
      return {
        annual_gmv: 0,
        annual_gp: 0,
        annual_orders: 0,
        annual_growth_percent: 0,
        best_month_name: '-',
        best_month_gmv: 0,
        avg_monthly_gmv: 0,
        months: [],
      };
    }
  }
}
