import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { DemoStore } from '../../src/services/demoStore';
import { useAuth } from '../../src/context/AuthContext';
import { makeFontStyle } from '../../src/theme/typography';
import { getOrderDisplayMeta } from '../../src/utils/orderDisplayHelper';
import { LaundryService } from '../../src/services/laundryService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { LAUNDRY_STATUS_META } from '../../src/utils/laundryPricing';
import { ServiceTileSvgIcon } from '../../src/components/CustomerGrabIcons';
import { SosHeaderButton } from '../../src/components/SosHeaderButton';
import { useFeatureFlag } from '../../src/hooks/useFeatureFlag';
import type { OrderStatus } from '../../src/types/database.types';
import { useLanguage } from '../../src/context/LanguageContext';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';

type OrderListItem = {
  id: number;
  order_no: string | null;
  status: OrderStatus;
  total_amount: number;
  placed_at: string | null;
  created_at: string;
  payment_method: string;
  payment_status: string;
  delivery_mode?: 'delivery' | 'pickup' | string | null;
  is_scheduled?: boolean | null;
  order_type?: 'food' | 'ride' | 'parcel' | 'laundry';
  bundle_group_id?: string | null;
  bundle_sequence?: number | null;
  bundle_shop_count?: number | null;
  isBundle?: boolean;
  isLaundry?: boolean;
  laundryId?: number;
  laundryStatusLabel?: string;
  laundryBadgeBg?: string;
  laundryBadgeText?: string;
  shop_name?: string;
  merchant_profiles?: {
    shop_name: string;
  } | null;
};

// Module-level SWR cache keyed by customerId so revisiting Orders renders in 0 ms
const customerOrdersCache = new Map<number, OrderListItem[]>();
registerScreenCacheClearer('customer:orders', () => {
  customerOrdersCache.clear();
});

export default function CustomerOrdersScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { profile } = useAuth();
  const { enabled: rideEnabled } = useFeatureFlag('RIDE_SERVICE_ENABLED');
  const currentCustomerId = Number(profile?.id || 0);
  const [orders, setOrders] = useState<OrderListItem[]>(() =>
    currentCustomerId > 0 ? customerOrdersCache.get(currentCustomerId) ?? [] : []
  );
  const [loading, setLoading] = useState<boolean>(
    () => currentCustomerId > 0 && !customerOrdersCache.has(currentCustomerId)
  );
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');

  useEffect(() => {
    if (currentCustomerId > 0 && customerOrdersCache.has(currentCustomerId)) {
      setOrders(customerOrdersCache.get(currentCustomerId) ?? []);
      setLoading(false);
    } else if (currentCustomerId <= 0) {
      setOrders([]);
      setLoading(false);
    }
    fetchOrders();
    const unsubscribe = DemoStore.subscribeOrders(() => {
      fetchOrders();
    });
    const unsubLaundry = profile?.id
      ? LaundryService.subscribeLaundryOrders(
          () => {
            fetchOrders();
          },
          { customerId: Number(profile.id), debounceMs: 300 }
        )
      : () => {};
    return () => {
      unsubscribe();
      unsubLaundry();
    };
  }, [profile?.id]);

  const fetchOrders = async () => {
    try {
      const customerId = profile?.id;
      const numericCustomerId = Number(customerId || 0);
      if (!customerId || !Number.isFinite(numericCustomerId) || numericCustomerId <= 0) {
        setOrders([]);
        setLoading(false);
        return;
      }

      if (!customerOrdersCache.has(numericCustomerId)) {
        setLoading(true);
      }

      // Single parallel fetch: orders (with joined merchant_profiles.shop_name, capped at 80) + laundry orders
      const [ordersResult, laundryList] = await Promise.all([
        supabase
          .from('orders')
          .select(
            'id, order_no, merchant_id, service_type, vehicle_type, delivery_mode, is_scheduled, status, total_amount, placed_at, payment_method, payment_status, pickup_address, bundle_group_id, bundle_sequence, bundle_shop_count, merchant_profiles(shop_name)'
          )
          .eq('customer_id', customerId)
          .order('placed_at', { ascending: false })
          .limit(80),
        LaundryService.listCustomerOrders(customerId).catch(() => []),
      ]);

      const mapById = new Map<number, OrderListItem>();

      if (!ordersResult.error && Array.isArray(ordersResult.data)) {
        const missingMerchantIds = new Set<number>();
        for (const row of ordersResult.data as any[]) {
          const mId = Number(row.merchant_id || 0);
          const svcType = row.service_type || 'food';
          const joinedShopName = Array.isArray(row.merchant_profiles)
            ? row.merchant_profiles[0]?.shop_name
            : row.merchant_profiles?.shop_name;
          const cachedShopName =
            mId > 0 ? MerchantProfileService.getCachedPublicMerchantSync(mId)?.shop_name : null;
          if (!joinedShopName && !cachedShopName && mId > 0 && svcType === 'food') {
            missingMerchantIds.add(mId);
          }
        }
        const resolvedShopNames = new Map<number, string>();
        if (missingMerchantIds.size > 0) {
          await Promise.all(
            Array.from(missingMerchantIds).slice(0, 12).map(async (mId) => {
              try {
                const pub = await MerchantProfileService.getPublicMerchant(mId);
                if (pub?.shop_name) resolvedShopNames.set(mId, String(pub.shop_name));
              } catch {}
            })
          );
        }

        for (const row of ordersResult.data as any[]) {
          const mId = Number(row.merchant_id || 0);
          const svcType = row.service_type || 'food';
          const joinedShopName = Array.isArray(row.merchant_profiles)
            ? row.merchant_profiles[0]?.shop_name
            : row.merchant_profiles?.shop_name;
          const cachedShopName =
            mId > 0 ? MerchantProfileService.getCachedPublicMerchantSync(mId)?.shop_name : null;
          const resolvedName =
            joinedShopName ||
            cachedShopName ||
            resolvedShopNames.get(mId) ||
            (svcType === 'parcel'
              ? tr('บริการส่งพัสดุด่วน Dumri Express', 'Dumri Express Parcel')
              : svcType === 'ride'
              ? row.vehicle_type === 'car'
                ? tr('บริการเรียกรถยนต์ Dumri Car', 'Dumri Car Ride')
                : tr('บริการเรียกวิน Dumri Bike', 'Dumri Bike Ride')
              : row.pickup_address || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant'));
          mapById.set(Number(row.id), {
            id: Number(row.id),
            order_no: row.order_no,
            status: row.status,
            total_amount: Number(row.total_amount || 0),
            placed_at: row.placed_at,
            created_at: row.placed_at || new Date().toISOString(),
            payment_method: row.payment_method,
            payment_status: row.payment_status,
            delivery_mode: row.delivery_mode || 'delivery',
            is_scheduled: Boolean(row.is_scheduled),
            order_type: svcType,
            bundle_group_id: row.bundle_group_id || null,
            bundle_sequence: row.bundle_sequence != null ? Number(row.bundle_sequence) : null,
            bundle_shop_count: row.bundle_shop_count != null ? Number(row.bundle_shop_count) : null,
            shop_name: resolvedName,
            merchant_profiles: { shop_name: resolvedName },
          });
        }
      } else {
        // Fallback to local DemoStore cache only when the Supabase orders query errors
        const demoOrders = await DemoStore.getOrders();
        demoOrders
          .filter((d) => Number(d.customer_id) === numericCustomerId)
          .forEach((d) => {
            mapById.set(d.id, {
              id: d.id,
              order_no: d.order_no,
              status: d.status,
              total_amount: d.total_amount,
              placed_at: d.placed_at,
              created_at: d.placed_at || new Date().toISOString(),
              payment_method: d.payment_method,
              payment_status: d.payment_status,
              delivery_mode: d.delivery_mode || 'delivery',
              is_scheduled: Boolean(d.is_scheduled),
              order_type: d.order_type,
              shop_name: d.shop_name,
              merchant_profiles: { shop_name: d.shop_name },
            });
          });
      }

      if (Array.isArray(laundryList) && laundryList.length > 0) {
        const laundryLedgerIds = new Set<number>();
        laundryList.forEach((l) => {
          if (l.ledger_order_id) laundryLedgerIds.add(Number(l.ledger_order_id));
        });
        laundryLedgerIds.forEach((lid) => mapById.delete(lid));

        laundryList.forEach((l) => {
          const meta = LAUNDRY_STATUS_META[l.status] || LAUNDRY_STATUS_META.pending_washer;
          const mappedStatus: OrderStatus =
            l.status === 'completed'
              ? 'delivered'
              : l.status === 'cancelled'
              ? 'cancelled'
              : l.status === 'pickup_in_progress' || l.status === 'returning'
              ? 'delivering'
              : 'preparing';

          mapById.set(-Number(l.id), {
            id: l.id,
            order_no: l.order_no,
            status: mappedStatus,
            total_amount: Number(l.total_amount || 0),
            placed_at: l.created_at,
            created_at: l.created_at,
            payment_method: l.payment_method,
            payment_status: l.payment_status === 'paid' ? 'paid' : 'unpaid',
            order_type: 'laundry',
            isLaundry: true,
            laundryId: l.id,
            laundryStatusLabel: meta.label,
            laundryBadgeBg: meta.badgeBg,
            laundryBadgeText: meta.badgeText,
            shop_name: l.shop_name,
            merchant_profiles: { shop_name: l.shop_name },
          });
        });
      }

      // Collapse sibling sub-orders sharing a Multi-Shop bundle_group_id into 1 unified bundle card
      const allItems = Array.from(mapById.values());
      const bundleGroups = new Map<string, OrderListItem[]>();
      const standaloneItems: OrderListItem[] = [];

      for (const item of allItems) {
        const grp = !item.isLaundry && item.bundle_group_id ? String(item.bundle_group_id).trim() : '';
        if (grp) {
          const arr = bundleGroups.get(grp) || [];
          arr.push(item);
          bundleGroups.set(grp, arr);
        } else {
          standaloneItems.push(item);
        }
      }

      for (const [grp, members] of bundleGroups.entries()) {
        if (members.length <= 1) {
          standaloneItems.push(...members);
          continue;
        }
        const sortedMembers = [...members].sort(
          (a, b) => (a.bundle_sequence ?? 99) - (b.bundle_sequence ?? 99) || a.id - b.id
        );
        const surviving = sortedMembers.filter(
          (m) => !['cancelled', 'rejected', 'merchant_rejected'].includes(m.status)
        );
        const lead = surviving[0] || sortedMembers[0];
        const displayShops = (surviving.length > 0 ? surviving : sortedMembers)
          .map((m) => m.shop_name)
          .filter(Boolean);
        const combinedTotal = Number(
          (surviving.length > 0 ? surviving : sortedMembers)
            .reduce((sum, m) => sum + Number(m.total_amount || 0), 0)
            .toFixed(2)
        );
        const combinedLabel =
          surviving.length > 0 && surviving.length < sortedMembers.length
            ? tr(
                `🛍️ สั่งพ่วง (${surviving.length}/${sortedMembers.length} ร้าน): ${displayShops.join(' + ')}`,
                `🛍️ Bundle (${surviving.length}/${sortedMembers.length} Stores): ${displayShops.join(' + ')}`
              )
            : tr(
                `🛍️ สั่งพ่วง ${sortedMembers.length} ร้าน: ${displayShops.join(' + ')}`,
                `🛍️ ${sortedMembers.length}-Store Bundle: ${displayShops.join(' + ')}`
              );

        standaloneItems.push({
          ...lead,
          order_no: grp,
          total_amount: combinedTotal,
          isBundle: true,
          shop_name: combinedLabel,
          merchant_profiles: { shop_name: combinedLabel },
        });
      }

      const merged = standaloneItems.sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      customerOrdersCache.set(numericCustomerId, merged);
      setOrders(merged);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const getStatusChip = (status: OrderStatus, item?: Partial<OrderListItem>) => {
    if (['delivered', 'completed'].includes(status)) {
      return { label: tr('สำเร็จแล้ว', 'Completed'), bg: '#DCFCE7', text: '#166534' };
    }
    if (['cancelled', 'rejected', 'merchant_rejected'].includes(status)) {
      return { label: tr('ยกเลิกแล้ว', 'Cancelled'), bg: '#FEE2E2', text: '#991B1B' };
    }
    if (status === 'pending_payment') {
      return { label: tr('รอชำระเงิน', 'Awaiting Payment'), bg: '#FFEDD5', text: '#C2410C' };
    }
    if (status === 'placed') {
      if (item?.is_scheduled) {
        return {
          label: tr('สั่งล่วงหน้า (รอถึงเวลานัด)', 'Scheduled'),
          bg: '#EEF2FF',
          text: '#3730A3',
        };
      }
      return { label: tr('รอร้านรับออเดอร์', 'Waiting for Store'), bg: '#EFF6FF', text: '#1D4ED8' };
    }
    if (status === 'merchant_accepted' || status === 'preparing') {
      return { label: tr('กำลังเตรียม', 'Preparing'), bg: '#FEF9C3', text: '#92400E' };
    }
    if (status === 'ready_for_pickup') {
      if (item?.delivery_mode === 'pickup') {
        return {
          label: tr('อาหารเสร็จแล้ว (รับที่ร้าน)', 'Ready for Pickup'),
          bg: '#DCFCE7',
          text: '#15803D',
        };
      }
      return { label: tr('รอไรเดอร์เข้ารับ', 'Ready for Rider'), bg: '#E0F2FE', text: '#0369A1' };
    }
    if (status === 'rider_assigned') {
      return {
        label: tr('ไรเดอร์กำลังไปรับ', 'Rider Heading to Store'),
        bg: '#E0E7FF',
        text: '#4338CA',
      };
    }
    if (['picked_up', 'delivering', 'arriving'].includes(status)) {
      return { label: tr('กำลังเดินทาง', 'On the way'), bg: '#FEF08A', text: '#854D0E' };
    }
    return { label: tr('กำลังเตรียม', 'Preparing'), bg: '#FEF9C3', text: '#92400E' };
  };

  const filteredOrders = orders.filter((o) => {
    if (activeTab === 'active') {
      return !['delivered', 'completed', 'cancelled', 'rejected', 'merchant_rejected'].includes(o.status);
    }
    if (activeTab === 'completed') {
      return ['delivered', 'completed'].includes(o.status);
    }
    if (activeTab === 'cancelled') {
      return ['cancelled', 'rejected', 'merchant_rejected'].includes(o.status);
    }
    return true;
  });

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      <View style={styles.topHeader}>
        <Text style={styles.headerTitle}>{tr('รายการคำสั่งซื้อ', 'Your Orders')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <SosHeaderButton />
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              fetchOrders();
            }}
          >
            <Text style={styles.refreshText}>{tr('↻ รีเฟรช', '↻ Refresh')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Filter Pills */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, marginBottom: 14 }}
        contentContainerStyle={styles.tabsRow}
      >
        {[
          { key: 'all', label: tr('ทั้งหมด', 'All') },
          { key: 'active', label: tr('กำลังดำเนินการ', 'Active') },
          { key: 'completed', label: tr('สำเร็จแล้ว', 'Completed') },
          { key: 'cancelled', label: tr('ยกเลิกแล้ว', 'Cancelled') },
        ].map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tabPill, isActive && styles.tabPillActive]}
              onPress={() => setActiveTab(tab.key as any)}
            >
              <Text style={[styles.tabPillText, isActive && styles.tabPillTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {loading && orders.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#FACC15" />
        </View>
      ) : filteredOrders.length === 0 ? (
        <View style={styles.centerBox}>
          <View style={styles.emptyCircle}>
            <Text style={{ fontSize: 38 }}>📋</Text>
          </View>
          <Text style={styles.emptyTitle}>{tr('ยังไม่มีรายการคำสั่งซื้อ', 'No orders yet')}</Text>
          <Text style={styles.emptySub}>
            {rideEnabled
              ? tr('ประวัติการสั่งอาหาร สินค้าร้านค้า และการเรียกรถของคุณจะแสดงที่นี่', 'Your store order and ride history will appear here.')
              : tr('ประวัติการสั่งอาหาร สินค้าร้านค้า ส่งพัสดุ และซัก-อบผ้าของคุณจะแสดงที่นี่', 'Your food, store, express, and laundry order history will appear here.')}
          </Text>
          <TouchableOpacity
            style={styles.orderNowBtn}
            onPress={() => router.push('/(customer)')}
          >
            <Text style={styles.orderNowBtnText}>{tr('สั่งอาหารเลย', 'Order Food Now')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                fetchOrders();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {filteredOrders.map((item) => {
            const chip = item.isLaundry
              ? {
                  label: item.laundryStatusLabel || tr('ซัก-อบผ้า', 'Laundry'),
                  bg: item.laundryBadgeBg || '#E0F2FE',
                  text: item.laundryBadgeText || '#0369A1',
                }
              : getStatusChip(item.status, item);
            const meta = getOrderDisplayMeta(item, language);
            const title =
              item.merchant_profiles?.shop_name || item.shop_name || tr('ร้านอาหารพาร์ทเนอร์', 'Partner Restaurant');

            return (
              <TouchableOpacity
                key={`${item.isLaundry ? 'ld' : 'ord'}-${item.id}`}
                style={[
                  styles.orderCard,
                  Platform.OS === 'web' && ({ cursor: 'pointer' } as any),
                ]}
                onPress={() =>
                  router.push(item.isLaundry ? (`/laundry-order?id=${item.laundryId}` as any) : `/order?id=${item.id}`)
                }
                activeOpacity={0.85}
              >
                <View style={[styles.cardLeftIcon, item.isLaundry && { backgroundColor: '#E0F2FE' }]}>
                  {item.isLaundry ? (
                    <ServiceTileSvgIcon type="laundry" size={26} />
                  ) : (
                    <Text style={{ fontSize: 22 }}>{meta.shopEmoji}</Text>
                  )}
                </View>

                <View style={styles.cardMiddle}>
                  <View style={styles.cardTopRow}>
                    <Text style={styles.cardShopName} numberOfLines={1}>
                      {title}
                    </Text>
                    <Text style={styles.cardAmount}>฿{item.total_amount}</Text>
                  </View>

                  <Text style={styles.cardOrderNo}>
                    {tr('ออเดอร์', 'Order')} #{item.order_no || item.id} •{' '}
                    {new Date(item.created_at).toLocaleTimeString(language === 'en' ? 'en-US' : 'th-TH', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>

                  <View style={styles.cardBottomRow}>
                    <View style={[styles.statusBadge, { backgroundColor: chip.bg }]}>
                      <Text style={[styles.statusBadgeText, { color: chip.text }]}>
                        {chip.label}
                      </Text>
                    </View>
                    <Text style={styles.trackLinkText}>{tr('ดูสถานะ ›', 'Track ›')}</Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'web' ? 16 : 10,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 24,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  refreshBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
  },
  refreshText: {
    fontSize: 12.5,
    color: '#374151',
    ...makeFontStyle('700'),
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    gap: 8,
  },
  tabPill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
  },
  tabPillActive: {
    backgroundColor: '#FACC15',
  },
  tabPillText: {
    fontSize: 13,
    color: '#4B5563',
    ...makeFontStyle('700'),
  },
  tabPillTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emptyCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 18,
    color: '#111827',
    marginBottom: 6,
    ...makeFontStyle('800'),
  },
  emptySub: {
    fontSize: 13.5,
    color: '#6B7280',
    textAlign: 'center',
    marginBottom: 20,
  },
  orderNowBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 28,
    paddingVertical: 13,
    borderRadius: 24,
  },
  orderNowBtnText: {
    fontSize: 14.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 90,
    gap: 12,
  },
  orderCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cardLeftIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  cardMiddle: {
    flex: 1,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  cardShopName: {
    fontSize: 15.5,
    color: '#111827',
    flex: 1,
    marginRight: 8,
    ...makeFontStyle('800'),
  },
  cardAmount: {
    fontSize: 15.5,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  cardOrderNo: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 8,
    ...makeFontStyle('500'),
  },
  cardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 10,
  },
  statusBadgeText: {
    fontSize: 11.5,
    ...makeFontStyle('800'),
  },
  trackLinkText: {
    fontSize: 13,
    color: '#D97706',
    ...makeFontStyle('800'),
  },
});
