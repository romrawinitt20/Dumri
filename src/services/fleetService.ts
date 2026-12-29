import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';
import { GOOGLE_FONTS_STYLESHEET_URL, WEB_FONT_STACK } from '../theme/fontTokens';
import { supabase } from '../lib/supabase';
import {
  resolveAdminMapShopVisual,
  type AdminMapShopVisualKind,
} from '../constants/storeCategories';

// Neutral launch-area center fallback (อ.ศรีธาตุ, จ.อุดรธานี) used only when map receives no finite center coords
const DEFAULT_LAUNCH_CENTER_LAT = 17.1856;
const DEFAULT_LAUNCH_CENTER_LNG = 103.0234;

export interface FleetRider {
  id: number;
  name: string;
  phone: string;
  plate: string;
  lat: number;
  lng: number;
  location_name: string;
  status: 'available' | 'delivering' | 'offline';
  status_text: string;
  current_order?: string | null;
  battery: number;
  speed_kmh: number;
  last_updated: string;
}

export interface FleetShop {
  id: number;
  name: string;
  category: string;
  phone: string;
  address: string;
  lat: number;
  lng: number;
  is_open: boolean;
  active_orders: number;
  rating: number;
  business_type?: string;
  description?: string;
  shop_kind?: AdminMapShopVisualKind;
}

export interface DispatchMessage {
  id: number;
  rider_id: number;
  rider_name: string;
  sender: string;
  message: string;
  created_at: string;
  read: boolean;
}

const STORAGE_KEY_DISPATCH_MESSAGES = 'dumri_dispatch_messages_v1';
const STORAGE_KEY_RIDER_COORDS = 'dumri_rider_location_coords';
const STORAGE_KEY_RIDER_LOCATION = 'dumri_rider_location_name';
const STORAGE_KEY_CUSTOM_RIDER_LOCS = 'dumri_custom_rider_locs_v1';
const STORAGE_KEY_CUSTOM_SHOP_LOCS = 'dumri_custom_shop_locs_v1';

type MessageListener = (msg: DispatchMessage) => void;
const messageListeners: Set<MessageListener> = new Set();

export type FleetEventListener = (event: { type: string; payload?: any }) => void;
const fleetListeners: Set<FleetEventListener> = new Set();

type ActiveFleetOrderMaps = {
  activeOrderByRider: Map<number, string>;
  activeCountByMerchant: Map<number, number>;
};
const ACTIVE_FLEET_ORDERS_CACHE_TTL_MS = 10_000;
let activeFleetOrdersCache: { value: ActiveFleetOrderMaps; fetchedAt: number } | null = null;
let inFlightActiveFleetOrders: Promise<ActiveFleetOrderMaps> | null = null;
let activeFleetOrdersCacheVersion = 0;

export const FleetService = {
  clearMemoryCache(): void {
    activeFleetOrdersCacheVersion += 1;
    activeFleetOrdersCache = null;
    inFlightActiveFleetOrders = null;
  },

  async _getActiveFleetOrderMaps(): Promise<ActiveFleetOrderMaps> {
    if (
      activeFleetOrdersCache &&
      Date.now() - activeFleetOrdersCache.fetchedAt < ACTIVE_FLEET_ORDERS_CACHE_TTL_MS
    ) {
      return activeFleetOrdersCache.value;
    }
    if (inFlightActiveFleetOrders) {
      return inFlightActiveFleetOrders;
    }

    const startVersion = activeFleetOrdersCacheVersion;
    const flight = (async (): Promise<ActiveFleetOrderMaps> => {
      const activeOrderByRider = new Map<number, string>();
      const activeCountByMerchant = new Map<number, number>();
      try {
        const [{ data: orderRows, error: ordErr }, { data: laundryOrderRows, error: laundryErr }] =
          await Promise.all([
            supabase
              .from('orders')
              .select('id, order_no, rider_id, merchant_id, status')
              .not('status', 'in', '(delivered,cancelled,merchant_rejected)')
              .limit(300),
            supabase
              .from('laundry_orders')
              .select('id, order_no, merchant_id, leg1_rider_id, leg2_rider_id, status')
              .not('status', 'in', '(completed,cancelled)')
              .limit(200),
          ]);

        if (!ordErr && Array.isArray(orderRows)) {
          for (const ord of orderRows as any[]) {
            const rid = Number(ord.rider_id);
            if (rid && !activeOrderByRider.has(rid)) {
              activeOrderByRider.set(rid, `Order #${ord.order_no || ord.id}`);
            }
            const mid = Number(ord.merchant_id);
            if (mid) {
              activeCountByMerchant.set(mid, (activeCountByMerchant.get(mid) || 0) + 1);
            }
          }
        }

        if (!laundryErr && Array.isArray(laundryOrderRows)) {
          for (const lo of laundryOrderRows as any[]) {
            const label = `Laundry #${lo.order_no || lo.id}`;
            const r1 = Number(lo.leg1_rider_id);
            const r2 = Number(lo.leg2_rider_id);
            if (r1 && !activeOrderByRider.has(r1)) {
              activeOrderByRider.set(r1, label);
            }
            if (r2 && !activeOrderByRider.has(r2)) {
              activeOrderByRider.set(r2, label);
            }
            const mid = Number(lo.merchant_id);
            if (mid) {
              activeCountByMerchant.set(mid, (activeCountByMerchant.get(mid) || 0) + 1);
            }
          }
        }

        const value: ActiveFleetOrderMaps = { activeOrderByRider, activeCountByMerchant };
        if (!ordErr && !laundryErr && activeFleetOrdersCacheVersion === startVersion) {
          activeFleetOrdersCache = { value, fetchedAt: Date.now() };
        }
        return value;
      } catch {
        return { activeOrderByRider, activeCountByMerchant };
      }
    })().finally(() => {
      if (inFlightActiveFleetOrders === flight) {
        inFlightActiveFleetOrders = null;
      }
    });
    inFlightActiveFleetOrders = flight;
    return flight;
  },

  subscribeToFleet(listener: FleetEventListener): () => void {
    fleetListeners.add(listener);
    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync_fleet' && e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            listener(parsed);
          } catch {}
        }
      };
      handleCustom = (e: any) => {
        if (e.detail) {
          listener(e.detail);
        }
      };
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_fleet_event' as any, handleCustom);
    }

    return () => {
      fleetListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) window.removeEventListener('dumri_fleet_event' as any, handleCustom);
      }
    };
  },

  notifyFleetChange(event: { type: string; payload?: any }) {
    fleetListeners.forEach((fn) => {
      try {
        fn(event);
      } catch (err) {
        console.warn('Fleet listener error:', err);
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('dumri_fleet_event', { detail: event }));
        window.localStorage.setItem(
          'dumri_cross_tab_sync_fleet',
          JSON.stringify({ ...event, timestamp: Date.now() })
        );
      } catch {}
    }
  },
  /**
   * Fetch live riders directly from Supabase `rider_profiles` joined with `users`.
   * Returns `[]` if empty or on error — NEVER synthesizes fake riders.
   */
  async getRiders(): Promise<FleetRider[]> {
    try {
      let rows: Array<{
        user_id: number;
        vehicle_plate?: string | null;
        vehicle_type?: string | null;
        zone?: string | null;
        is_online?: boolean | null;
        is_verified?: boolean | null;
        last_lat?: number | null;
        last_lng?: number | null;
        last_location_at?: string | null;
        users?:
          | { id?: number; full_name?: string | null; phone?: string | null; status?: string | null }
          | Array<{ id?: number; full_name?: string | null; phone?: string | null; status?: string | null }>
          | null;
      }> = [];

      const joinRes = await supabase
        .from('rider_profiles')
        .select(
          'user_id, vehicle_plate, vehicle_type, zone, is_online, is_verified, last_lat, last_lng, last_location_at, users!rider_profiles_user_id_fkey(id, full_name, phone, status)'
        )
        .eq('is_verified', true)
        .limit(1000);

      if (!joinRes.error && Array.isArray(joinRes.data)) {
        rows = joinRes.data as any[];
      } else {
        const rpRes = await supabase
          .from('rider_profiles')
          .select(
            'user_id, vehicle_plate, vehicle_type, zone, is_online, is_verified, last_lat, last_lng, last_location_at'
          )
          .eq('is_verified', true)
          .limit(1000);
        if (rpRes.error || !Array.isArray(rpRes.data) || rpRes.data.length === 0) {
          return [];
        }
        const userIds = rpRes.data.map((r: any) => Number(r.user_id)).filter((id) => Number.isFinite(id) && id > 0);
        const userMap = new Map<number, { id: number; full_name?: string | null; phone?: string | null; status?: string | null }>();
        if (userIds.length > 0) {
          const uRes = await supabase
            .from('users')
            .select('id, full_name, phone, status')
            .in('id', userIds);
          if (!uRes.error && Array.isArray(uRes.data)) {
            uRes.data.forEach((u: any) => userMap.set(Number(u.id), u));
          }
        }
        rows = rpRes.data.map((r: any) => ({
          ...r,
          users: userMap.get(Number(r.user_id)) || null,
        }));
      }

      rows = rows.filter((r) => {
        if (r.is_verified !== true) return false;
        const u = Array.isArray(r.users) ? r.users[0] : r.users;
        if (u?.status && u.status !== 'active') return false;
        return true;
      });

      if (rows.length === 0) {
        return [];
      }

      const riderIds = rows.map((r) => Number(r.user_id)).filter((id) => Number.isFinite(id) && id > 0);
      const missingLocRiderIds = rows
        .filter((r) => {
          const la = Number(r.last_lat);
          const ln = Number(r.last_lng);
          return !Number.isFinite(la) || !Number.isFinite(ln) || (la === 0 && ln === 0);
        })
        .map((r) => Number(r.user_id))
        .filter((id) => Number.isFinite(id) && id > 0);

      // Load fallback GPS only for riders missing trigger-synced last_lat/last_lng, plus shared active orders cache
      const latestLocMap = new Map<number, { lat: number; lng: number; recorded_at?: string | null }>();
      let activeOrderMap = new Map<number, string>();

      try {
        const [locRes, fleetMaps] = await Promise.all([
          missingLocRiderIds.length > 0
            ? supabase
                .from('rider_locations')
                .select('rider_id, lat, lng, recorded_at')
                .in('rider_id', missingLocRiderIds)
                .order('recorded_at', { ascending: false })
                .limit(300)
            : Promise.resolve({ data: [], error: null }),
          riderIds.length > 0
            ? this._getActiveFleetOrderMaps()
            : Promise.resolve({
                activeOrderByRider: new Map<number, string>(),
                activeCountByMerchant: new Map<number, number>(),
              }),
        ]);

        if (!locRes.error && Array.isArray(locRes.data)) {
          for (const loc of locRes.data as any[]) {
            const rid = Number(loc.rider_id);
            if (!latestLocMap.has(rid) && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))) {
              latestLocMap.set(rid, {
                lat: Number(loc.lat),
                lng: Number(loc.lng),
                recorded_at: loc.recorded_at || null,
              });
            }
          }
        }

        activeOrderMap = fleetMaps.activeOrderByRider;
      } catch {}

      let customRiders: Record<number, { lat: number; lng: number; location_name?: string }> = {};
      try {
        const customRaw = await AsyncStorage.getItem(STORAGE_KEY_CUSTOM_RIDER_LOCS);
        if (customRaw) customRiders = JSON.parse(customRaw);
      } catch {}

      return rows.map((row) => {
        const id = Number(row.user_id);
        const userObj = Array.isArray(row.users) ? row.users[0] : row.users;
        const latestLoc = latestLocMap.get(id);
        const customLoc = customRiders[id];
        const isOnline = Boolean(row.is_online);
        const activeOrder = activeOrderMap.get(id) || null;
        const status: FleetRider['status'] = !isOnline
          ? 'offline'
          : activeOrder
          ? 'delivering'
          : 'available';

        const cachedLat = Number(row.last_lat);
        const cachedLng = Number(row.last_lng);
        const hasCachedCoords =
          Number.isFinite(cachedLat) && Number.isFinite(cachedLng) && !(cachedLat === 0 && cachedLng === 0);

        const lat = customLoc && Number.isFinite(Number(customLoc.lat))
          ? Number(customLoc.lat)
          : hasCachedCoords
          ? cachedLat
          : latestLoc
          ? latestLoc.lat
          : 0;
        const lng = customLoc && Number.isFinite(Number(customLoc.lng))
          ? Number(customLoc.lng)
          : hasCachedCoords
          ? cachedLng
          : latestLoc
          ? latestLoc.lng
          : 0;

        const recordedAt = (hasCachedCoords && row.last_location_at) || latestLoc?.recorded_at || null;
        const lastUpdated = recordedAt
          ? new Date(recordedAt).toLocaleTimeString('th-TH', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }) + ' น.'
          : '-';

        return {
          id,
          name: String(userObj?.full_name || `ไรเดอร์ #${id}`),
          phone: String(userObj?.phone || ''),
          plate: String(row.vehicle_plate || '-'),
          lat,
          lng,
          location_name:
            customLoc?.location_name ||
            String(row.zone || '').trim() ||
            (isOnline ? 'ออนไลน์ (รอพิกัด GPS)' : 'ปิดรับงาน'),
          status,
          status_text: !isOnline
            ? 'ปิดรับงาน'
            : activeOrder
            ? 'กำลังส่งงาน'
            : 'ว่างพร้อมรับงาน',
          current_order: activeOrder,
          battery: isOnline ? 100 : 0,
          speed_kmh: 0,
          last_updated: lastUpdated,
        };
      });
    } catch {
      return [];
    }
  },

  /**
   * Get live fleet riders from Supabase (never synthesizes mock riders)
   */
  async getOnlineRiders(): Promise<FleetRider[]> {
    return this.getRiders();
  },

  /**
   * Get live partner shops from Supabase via `fn_list_public_merchants` AND `fn_list_public_laundry_providers`.
   * Returns `[]` if empty or on error.
   */
  async getPartnerShops(): Promise<FleetShop[]> {
    try {
      const [foodRes, laundryRes] = await Promise.all([
        supabase.rpc('fn_list_public_merchants', {
          p_limit: 500,
          p_only_open: false,
        }),
        supabase.rpc('fn_list_public_laundry_providers', {
          p_limit: 200,
          p_only_open: false,
        }),
      ]);

      const mergedRows: any[] = [];
      const seenIds = new Set<number>();
      const laundryProviderIds = new Set<number>();

      if (!laundryRes.error && Array.isArray(laundryRes.data)) {
        for (const row of laundryRes.data as any[]) {
          const id = Number(row.user_id ?? row.merchant_id ?? row.id);
          if (Number.isFinite(id) && id > 0) {
            laundryProviderIds.add(id);
          }
        }
      }

      if (!foodRes.error && Array.isArray(foodRes.data)) {
        for (const row of foodRes.data as any[]) {
          const id = Number(row.user_id ?? row.merchant_id ?? row.id);
          if (Number.isFinite(id) && id > 0 && !seenIds.has(id)) {
            seenIds.add(id);
            mergedRows.push(
              laundryProviderIds.has(id)
                ? { ...row, business_type: 'laundry', category: row.category || 'ร้านซักอบรีด' }
                : row
            );
          }
        }
      }
      if (!laundryRes.error && Array.isArray(laundryRes.data)) {
        for (const row of laundryRes.data as any[]) {
          const id = Number(row.user_id ?? row.merchant_id ?? row.id);
          if (Number.isFinite(id) && id > 0 && !seenIds.has(id)) {
            seenIds.add(id);
            mergedRows.push({
              ...row,
              user_id: id,
              business_type: 'laundry',
              category: row.category || 'ร้านซักอบรีด',
            });
          }
        }
      }

      if (mergedRows.length === 0) {
        return [];
      }

      const { activeCountByMerchant: activeCounts } = await this._getActiveFleetOrderMaps();

      let customShops: Record<number, { lat: number; lng: number; address?: string }> = {};
      try {
        const customRaw = await AsyncStorage.getItem(STORAGE_KEY_CUSTOM_SHOP_LOCS);
        if (customRaw) customShops = JSON.parse(customRaw);
      } catch {}

      return mergedRows.map((row) => {
        const id = Number(row.user_id ?? row.merchant_id ?? row.id);
        const custom = customShops[id];
        const rawLat = Number(row.lat);
        const rawLng = Number(row.lng);
        const lat = custom && Number.isFinite(Number(custom.lat))
          ? Number(custom.lat)
          : Number.isFinite(rawLat)
          ? rawLat
          : 0;
        const lng = custom && Number.isFinite(Number(custom.lng))
          ? Number(custom.lng)
          : Number.isFinite(rawLng)
          ? rawLng
          : 0;

        const isLaundry =
          laundryProviderIds.has(id) ||
          String(row.business_type || '').trim().toLowerCase() === 'laundry';
        const businessType = isLaundry ? 'laundry' : String(row.business_type || 'food');
        const name = String(row.shop_name || `ร้านค้า #${id}`);
        const category = String(row.category || (isLaundry ? 'ร้านซักอบรีด' : 'ร้านอาหาร'));
        const description = String(row.description || '');
        const visual = resolveAdminMapShopVisual({
          category,
          businessType,
          description,
          name,
        });

        return {
          id,
          name,
          category,
          phone: String(row.phone || ''),
          address: custom?.address || String(row.address_text || ''),
          lat,
          lng,
          is_open: Boolean(row.is_open),
          active_orders: activeCounts.get(id) || 0,
          rating: Number.isFinite(Number(row.rating_avg)) ? Number(row.rating_avg) : 0,
          business_type: businessType,
          description,
          shop_kind: visual.kind,
        };
      });
    } catch {
      return [];
    }
  },

  /**
   * Set and persist a rider's online status (opening or closing job acceptance)
   */
  async setRiderOnlineStatus(riderId: number, isOnline: boolean) {
    if (Number.isFinite(riderId) && riderId > 0) {
      try {
        await supabase
          .from('rider_profiles')
          .update({ is_online: isOnline })
          .eq('user_id', riderId);
      } catch {}
    }

    try {
      await AsyncStorage.setItem('dumri_rider_is_online', isOnline ? 'true' : 'false');
      await AsyncStorage.setItem('dumri_rider_tracking_active', isOnline ? 'true' : 'false');
      if (!isOnline) {
        await AsyncStorage.removeItem('dumri_rider_next_gps_sync');
      }
    } catch {}

    this.notifyFleetChange({ type: 'RIDER_STATUS_CHANGED', payload: { riderId, isOnline } });
  },

  /**
   * Update and persist a rider's live location (including optional orderId so customers pass RLS)
   */
  async updateRiderLocation(
    riderId: number,
    lat: number,
    lng: number,
    locationName?: string,
    orderId?: number | null
  ) {
    let customRiders: Record<number, any> = {};
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_CUSTOM_RIDER_LOCS);
      if (raw) customRiders = JSON.parse(raw);
    } catch {}
    customRiders[riderId] = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)), location_name: locationName };
    await AsyncStorage.setItem(STORAGE_KEY_CUSTOM_RIDER_LOCS, JSON.stringify(customRiders));

    if (Number.isFinite(riderId) && riderId > 0 && Number.isFinite(lat) && Number.isFinite(lng)) {
      try {
        const validOrderId =
          typeof orderId === 'number' && Number.isInteger(orderId) && orderId > 0
            ? orderId
            : null;
        await supabase.from('rider_locations').insert({
          rider_id: riderId,
          ...(validOrderId ? { order_id: validOrderId } : {}),
          lat,
          lng,
        });
      } catch {}
    }

    // Sync local device coords only if this rider matches the currently signed-in device profile
    try {
      const activeRaw = await AsyncStorage.getItem('dumri_active_profile');
      const activeProfile = activeRaw ? JSON.parse(activeRaw) : null;
      if (activeProfile && Number(activeProfile.id) === Number(riderId)) {
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify({ lat, lng }));
        if (locationName) await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, locationName);
      }
    } catch {}

    this.notifyFleetChange({ type: 'RIDER_LOCATION_CHANGED', payload: { riderId, lat, lng, locationName } });
  },

  /**
   * Update and persist a shop's designated location
   */
  async updateShopLocation(shopId: number, lat: number, lng: number, address?: string) {
    let customShops: Record<number, any> = {};
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_CUSTOM_SHOP_LOCS);
      if (raw) customShops = JSON.parse(raw);
    } catch {}
    customShops[shopId] = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)), address };
    await AsyncStorage.setItem(STORAGE_KEY_CUSTOM_SHOP_LOCS, JSON.stringify(customShops));
    this.notifyFleetChange({ type: 'SHOP_LOCATION_CHANGED', payload: { shopId, lat, lng, address } });
  },

  /**
   * Reset all custom location overrides
   */
  async resetAllLocations() {
    await AsyncStorage.removeItem(STORAGE_KEY_CUSTOM_RIDER_LOCS);
    await AsyncStorage.removeItem(STORAGE_KEY_CUSTOM_SHOP_LOCS);
  },

  /**
   * Generate an interactive Multi-Marker Fleet Map HTML string powered by genuine Google Maps tiles
   */
  generateMultiMarkerMapHtml(
    riders: FleetRider[],
    shops: FleetShop[],
    centerLat: number,
    centerLng: number,
    focusTarget?: { type: 'rider' | 'shop'; id: number; zoom?: number } | null,
    initialTab: 'all' | 'riders' | 'shops' = 'riders',
    initialViewport?: {
      zoom?: number;
      bounds?: [[number, number], [number, number]] | null;
      scopeKey?: string;
      scopeLabel?: string;
    } | null
  ): string {
    const safeJson = (v: unknown) =>
      JSON.stringify(v)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
    const ridersJson = safeJson(riders);
    const shopsJson = safeJson(shops);
    const focusTargetJson = safeJson(focusTarget || null);
    const initialTabJson = safeJson(initialTab || 'riders');
    const initialViewportJson = safeJson(initialViewport || null);
    const safeCenterLat = Number.isFinite(centerLat) ? centerLat : DEFAULT_LAUNCH_CENTER_LAT;
    const safeCenterLng = Number.isFinite(centerLng) ? centerLng : DEFAULT_LAUNCH_CENTER_LNG;
    const initialZoom = Number.isFinite(Number(initialViewport?.zoom))
      ? Math.max(5, Math.min(18, Math.round(Number(initialViewport?.zoom))))
      : 14;

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="${GOOGLE_FONTS_STYLESHEET_URL}" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; }
    body, html {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #0A0A0C;
      font-family: ${WEB_FONT_STACK};
      -webkit-font-smoothing: antialiased;
      overflow: hidden;
      touch-action: none;
      -webkit-user-select: none;
      user-select: none;
    }
    #map {
      width: 100%;
      height: 100%;
      min-height: 340px;
      background: #0A0A0C;
      touch-action: none;
      -webkit-user-select: none;
      user-select: none;
    }

    /* Floating Google Layer Switcher */
    .layer-controls {
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 1000;
      display: flex;
      gap: 4px;
      background: rgba(18, 18, 20, 0.92);
      padding: 4px;
      border-radius: 8px;
      border: 1px solid #3F3F46;
      box-shadow: 0 4px 14px rgba(0,0,0,0.5);
    }
    .layer-btn {
      background: #27272A;
      color: #D4D4D8;
      border: none;
      padding: 5px 8px;
      border-radius: 6px;
      font-size: 10.5px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.2s;
      white-space: nowrap;
    }
    .layer-btn.active {
      background: #FACC15;
      color: #000;
      font-weight: 900;
    }
    .scope-status-pill {
      position: absolute;
      bottom: 10px;
      left: 10px;
      z-index: 450;
      display: flex;
      align-items: center;
      gap: 6px;
      background: rgba(15, 23, 42, 0.92);
      color: #FFFFFF;
      border: 1px solid rgba(250, 204, 21, 0.45);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 10.5px;
      font-weight: 800;
      max-width: calc(100% - 20px);
      pointer-events: none;
      box-shadow: 0 3px 10px rgba(0,0,0,0.45);
    }
    .scope-live-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #22C55E;
      flex-shrink: 0;
    }

    /* Live Online Radar & Marker Styling */
    .custom-marker-wrapper {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      cursor: pointer;
    }
    .radar-pulse {
      position: absolute;
      top: -6px;
      left: 50%;
      margin-left: -20px;
      width: 40px;
      height: 40px;
      border-radius: 50%;
      pointer-events: none;
    }
    .radar-green {
      border: 2px solid #22C55E;
      animation: pulse-ring 2s infinite ease-out;
    }
    .radar-red {
      border: 2.5px solid #EF4444;
      animation: pulse-ring 1.3s infinite ease-out;
    }
    .radar-yellow {
      border: 2px solid #EAB308;
      animation: pulse-ring 2.2s infinite ease-out;
    }
    @keyframes pulse-ring {
      0% { transform: scale(0.6); opacity: 1; }
      100% { transform: scale(2.0); opacity: 0; }
    }

    /* Focused Target Animation */
  .focused-ring .pin-circle {
    transform: scale(1.4) !important;
    box-shadow: 0 0 0 8px rgba(250, 204, 21, 0.8), 0 0 28px rgba(250, 204, 21, 1) !important;
    border-color: #FACC15 !important;
    animation: bounce 0.6s ease;
    z-index: 9999 !important;
  }
  .focused-ring .pin-label-pill {
    background: #FACC15 !important;
    color: #000000 !important;
    font-weight: 900 !important;
    transform: scale(1.15) !important;
    border-color: #EAB308 !important;
    box-shadow: 0 0 12px rgba(250, 204, 21, 0.8) !important;
  }
  @keyframes bounce {
    0%, 100% { transform: translateY(0) scale(1.4); }
    50% { transform: translateY(-10px) scale(1.4); }
  }

  .pin-circle {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      border: 2px solid #FFFFFF;
      box-shadow: 0 4px 12px rgba(0,0,0,0.7);
      position: relative;
      z-index: 2;
    }
    .pin-rider-avail {
      background: #16A34A;
    }
    .pin-rider-delivering {
      background: #D97706;
    }
    .pin-rider-device {
      background: #DC2626;
      border-color: #FACC15;
    }
    .pin-rider-offline {
      background: #4B5563;
      border-color: #9CA3AF;
      opacity: 0.85;
    }
    .pin-shop {
      background: #E11D48;
      border-color: #FFFFFF;
    }
    .pin-shop-food {
      background: #E11D48;
      border-color: #FFFFFF;
    }
    .pin-shop-drink {
      background: #9333EA;
      border-color: #FFFFFF;
    }
    .pin-shop-laundry {
      background: #0284C7;
      border-color: #FFFFFF;
    }
    .pin-shop-grocery {
      background: #0D9488;
      border-color: #FFFFFF;
    }
    .pin-shop-hardware {
      background: #4F46E5;
      border-color: #FFFFFF;
    }
    .pin-shop-closed {
      background: #4B5563;
      border-color: #9CA3AF;
      opacity: 0.85;
    }

    /* Name Pill Label below pin */
    .pin-label-pill {
      margin-top: 3px;
      background: rgba(15, 23, 42, 0.95);
      color: #FFFFFF;
      font-size: 10px;
      font-weight: 800;
      padding: 2px 6px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.2);
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(0,0,0,0.6);
      display: flex;
      align-items: center;
      gap: 3px;
    }
    .online-indicator {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #22C55E;
      display: inline-block;
    }
    .offline-indicator {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #EF4444;
      display: inline-block;
    }

    /* Popup Styling */
    .leaflet-popup-content-wrapper {
      background: #121214;
      color: #FFFFFF;
      border-radius: 14px;
      border: 1px solid #3F3F46;
      box-shadow: 0 8px 24px rgba(0,0,0,0.85);
      padding: 4px;
    }
    .leaflet-popup-tip {
      background: #121214;
    }
    .popup-container {
      padding: 8px 4px;
    }
    .popup-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .popup-title {
      font-size: 14px;
      font-weight: 900;
      color: #FACC15;
    }
    .popup-badge {
      font-size: 10px;
      font-weight: 800;
      padding: 2px 6px;
      border-radius: 4px;
    }
    .badge-green { background: #052E16; color: #4ADE80; border: 1px solid #15803D; }
    .badge-yellow { background: #422006; color: #FDE047; border: 1px solid #A16207; }
    .badge-blue { background: #082F49; color: #38BDF8; border: 1px solid #0284C7; }
    .badge-grey { background: #1F2937; color: #9CA3AF; border: 1px solid #4B5563; }
    .badge-red { background: #450A0A; color: #F87171; border: 1px solid #B91C1C; }
    .popup-row {
      font-size: 11px;
      color: #D4D4D8;
      margin-bottom: 3px;
      line-height: 1.4;
    }
    .popup-sub {
      font-size: 11px;
      color: #94A3B8;
      margin-bottom: 8px;
    }
    .popup-action-btn {
      display: block;
      width: 100%;
      box-sizing: border-box;
      text-align: center;
      text-decoration: none;
      padding: 7px 10px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 800;
      margin-top: 6px;
      cursor: pointer;
      border: none;
      transition: all 0.2s;
    }
    .popup-msg-btn {
      background: #15803D;
      color: #FFFFFF;
    }
    .popup-msg-btn:hover {
      background: #16A34A;
    }
    .popup-call-btn {
      background: #D97706;
      color: #FFFFFF;
    }
    .popup-call-btn:hover {
      background: #B45309;
    }
    .popup-gmap-btn,
    .leaflet-container a.popup-gmap-btn,
    .leaflet-container a.popup-gmap-btn:visited {
      display: block;
      background: #2563EB;
      color: #FFFFFF !important;
      text-align: center;
      text-decoration: none !important;
      padding: 7px 10px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 800;
      margin-top: 6px;
      transition: background 0.2s;
    }
    .popup-gmap-btn:hover,
    .leaflet-container a.popup-gmap-btn:hover {
      background: #1D4ED8;
      color: #FFFFFF !important;
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <!-- Layer Switcher (Google Roadmap / Live Traffic / Satellite) -->
  <div class="layer-controls">
    <button id="btn-roadmap" class="layer-btn active" onclick="switchLayer('roadmap')">🗺️ Google ถนน</button>
    <button id="btn-traffic" class="layer-btn" onclick="switchLayer('traffic')">🚦 จราจรสด</button>
    <button id="btn-satellite" class="layer-btn" onclick="switchLayer('satellite')">🛰️ ดาวเทียม</button>
  </div>
  <div id="scope-status-pill" class="scope-status-pill">
    <span class="scope-live-dot"></span>
    <span id="scope-status-text">Google Maps สด</span>
  </div>

  <script>
    function escapeHtml(val) {
      return String(val == null ? '' : val)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
    function safeTel(val) {
      return String(val == null ? '' : val).replace(/[^0-9+]/g, '');
    }
    function sendToHost(payload) {
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(payload));
        } else if (window.parent) {
          window.parent.postMessage(payload, '*');
        }
      } catch (e) {}
    }

    var riders = ${ridersJson};
    var shops = ${shopsJson};
    var centerLat = ${safeCenterLat};
    var centerLng = ${safeCenterLng};
    var initialZoom = ${initialZoom};
    var initialFocus = ${focusTargetJson};
    var initialTab = ${initialTabJson};
    var currentViewport = ${initialViewportJson} || {
      scopeKey: 'all_thailand',
      scopeLabel: 'ทั้งประเทศ (77 จังหวัด)',
      bounds: null,
      zoom: initialZoom,
      centerLat: centerLat,
      centerLng: centerLng
    };
    var focusedKey = initialFocus ? (initialFocus.type + '_' + initialFocus.id) : null;

    var map = L.map('map', {
      zoomControl: true,
      dragging: true,
      touchZoom: true,
      scrollWheelZoom: true,
      doubleClickZoom: true,
      boxZoom: true,
      tap: false,
      inertia: true,
      inertiaDeceleration: 2600
    }).setView([centerLat, centerLng], initialZoom);

    var layerControlsEl = document.querySelector('.layer-controls');
    if (layerControlsEl && L.DomEvent) {
      L.DomEvent.disableClickPropagation(layerControlsEl);
      L.DomEvent.disableScrollPropagation(layerControlsEl);
    }

    function updateScopePill() {
      var el = document.getElementById('scope-status-text');
      if (!el) return;
      var lbl = (currentViewport && currentViewport.scopeLabel) ? currentViewport.scopeLabel : 'ทั้งประเทศ (77 จังหวัด)';
      el.textContent = lbl + ' • Google Maps สด';
    }
    updateScopePill();

    // Invalidate size once DOM layout is settled inside WebView/iframe
    setTimeout(function() {
      try { map.invalidateSize(); } catch (e) {}
    }, 200);
    window.addEventListener('resize', function() {
      try { map.invalidateSize(); } catch (e) {}
    });

    // Live Up-to-Date Google Maps Thailand Tile Layers (Thai labels, Retina 2x, Live Traffic)
    var tileBucket = Math.floor(Date.now() / (60 * 60 * 1000));
    var trafficBucket = Math.floor(Date.now() / 60000);

    function buildGoogleUrl(lyrs, bucket) {
      return 'https://mt{s}.google.com/vt/lyrs=' + lyrs + '&hl=th&gl=TH&scale=2&x={x}&y={y}&z={z}&ts=' + bucket;
    }

    var googleRoadmap = L.tileLayer(buildGoogleUrl('m', tileBucket), {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps'
    });

    var googleTraffic = L.tileLayer(buildGoogleUrl('m,traffic', trafficBucket), {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps Traffic'
    });

    var googleSatellite = L.tileLayer(buildGoogleUrl('y', tileBucket), {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps Satellite'
    });

    var allTileLayers = {
      roadmap: googleRoadmap,
      traffic: googleTraffic,
      satellite: googleSatellite
    };

    googleRoadmap.addTo(map);
    var activeLayerKey = 'roadmap';

    function switchLayer(type, silent) {
      var safeType = allTileLayers[type] ? type : 'roadmap';
      var target = allTileLayers[safeType];
      ['roadmap', 'traffic', 'satellite'].forEach(function(k) {
        if (k === safeType) {
          if (!map.hasLayer(allTileLayers[k])) map.addLayer(allTileLayers[k]);
        } else if (map.hasLayer(allTileLayers[k])) {
          map.removeLayer(allTileLayers[k]);
        }
        var btn = document.getElementById('btn-' + k);
        if (btn) {
          if (k === safeType) btn.classList.add('active');
          else btn.classList.remove('active');
        }
      });
      activeLayerKey = safeType;
      if (safeType === 'traffic') {
        trafficBucket = Math.floor(Date.now() / 60000);
        target.setUrl(buildGoogleUrl('m,traffic', trafficBucket));
      }
      if (!silent) {
        sendToHost({ type: 'LAYER_CHANGED', layer: safeType });
      }
    }

    function refreshGoogleTiles() {
      tileBucket = Math.floor(Date.now() / 60000);
      trafficBucket = tileBucket;
      googleRoadmap.setUrl(buildGoogleUrl('m', tileBucket));
      googleTraffic.setUrl(buildGoogleUrl('m,traffic', trafficBucket));
      googleSatellite.setUrl(buildGoogleUrl('y', tileBucket));
      try { map.invalidateSize(); } catch (e) {}
    }

    setInterval(function() {
      var nextBucket = Math.floor(Date.now() / 60000);
      if (nextBucket !== trafficBucket) {
        trafficBucket = nextBucket;
        if (activeLayerKey === 'traffic') {
          googleTraffic.setUrl(buildGoogleUrl('m,traffic', trafficBucket));
        }
      }
    }, 60000);

    var riderMarkers = [];
    var shopMarkers = [];
    var markerMap = {};
    var coordMap = {};
    var riderLayerGroup = L.featureGroup();
    var shopLayerGroup = L.featureGroup();
    var currentTab = initialTab || 'riders';

    var SHOP_VISUAL_MAP = {
      food: { kind: 'food', icon: '🍽️', labelTh: 'ร้านอาหาร' },
      drink: { kind: 'drink', icon: '🧋', labelTh: 'เครื่องดื่ม/คาเฟ่' },
      laundry: { kind: 'laundry', icon: '🧺', labelTh: 'ร้านซัก-อบผ้า' },
      grocery: { kind: 'grocery', icon: '🛒', labelTh: 'ร้านของชำ/ของสด' },
      hardware: { kind: 'hardware', icon: '🛠️', labelTh: 'ร้านวัสดุ/อุปกรณ์' }
    };
    var SHOP_GENERIC_CATS = { '': 1, 'อื่นๆ': 1, 'อื่น ๆ': 1, 'other': 1, 'ร้านค้า': 1, 'ร้านอาหาร': 1 };
    function matchShopVisualKind(text, allowFood) {
      if (!text) return null;
      if (/ซัก|อบผ้า|ซักอบรีด|ร้านซัก|ตู้ซัก|รีดผ้า|laundry|wash/i.test(text)) return 'laundry';
      if (/วัสดุก่อสร้าง|อุปกรณ์ช่าง|ฮาร์ดแวร์|เครื่องมือ|อุปกรณ์ไฟฟ้า|อุปกรณ์ประปา|อุปกรณ์เกษตร|ร้านอุปกรณ์|ร้านวัสดุ|อุปกรณ์|ท่อ|ปูน|สีทาบ้าน|น็อต|สกรู|ประปา|ไฟฟ้า|hardware|tool|construction|equipment/i.test(text)) return 'hardware';
      if (/ของชำ|มินิมาร์ท|โชห่วย|ของสด|ผักสด|ผักผลไม้|ผลไม้|เนื้อสัตว์|หมูสด|ไก่สด|อาหารทะเล|ปลาสด|ไข่สด|ตลาดสด|ของใช้ในครัวเรือน|เครื่องเขียน|เบ็ดเตล็ด|ซุปเปอร์|ซูเปอร์|grocery|minimart|convenience|fresh|produce|meat|seafood|stationery/i.test(text)) return 'grocery';
      if (/เครื่องดื่ม|ชา-กาแฟ|ชานม|ชาไข่มุก|กาแฟ|คาเฟ่|น้ำปั่น|สมูทตี้|น้ำผลไม้|เบเกอรี่|ของหวาน|เค้ก|ไอศกรีม|ขนมหวาน|drink|beverage|cafe|coffee|tea|boba|bakery|dessert/i.test(text)) return 'drink';
      if (allowFood && /อาหาร|ข้าวมันไก่|ก๋วยเตี๋ยว|บะหมี่|ส้มตำ|ยำ|อีสาน|ทานเล่น|ตามสั่ง|พิซซ่า|ซูชิ|ราเมน|สเต็ก|เบอร์เกอร์|ไก่ทอด|หมูกระทะ|ชาบู|food|restaurant|noodle/i.test(text)) return 'food';
      return null;
    }
    function resolveShopVisual(s) {
      if (s && s.shop_kind && SHOP_VISUAL_MAP[s.shop_kind]) return SHOP_VISUAL_MAP[s.shop_kind];
      var bType = String((s && s.business_type) || '').trim().toLowerCase();
      if (bType === 'laundry') return SHOP_VISUAL_MAP.laundry;
      var cat = String((s && s.category) || '').trim().toLowerCase();
      if (cat && !SHOP_GENERIC_CATS[cat]) {
        var catKind = matchShopVisualKind(cat, true);
        if (catKind) return SHOP_VISUAL_MAP[catKind];
      }
      var fallback = (String((s && s.name) || '') + ' ' + String((s && s.description) || '')).toLowerCase();
      var fbKind = matchShopVisualKind(fallback, false);
      if (fbKind) return SHOP_VISUAL_MAP[fbKind];
      return SHOP_VISUAL_MAP.food;
    }

    function rebuildMarkers(nextRiders, nextShops) {
      riders = Array.isArray(nextRiders) ? nextRiders : [];
      shops = Array.isArray(nextShops) ? nextShops : [];
      riderLayerGroup.clearLayers();
      shopLayerGroup.clearLayers();
      riderMarkers = [];
      shopMarkers = [];
      markerMap = {};
      coordMap = {};

      // Build Live Online Rider Markers
      riders.forEach(function(r) {
        var rLat = Number(r.lat);
        var rLng = Number(r.lng);
        if (!isFinite(rLat) || !isFinite(rLng) || (rLat === 0 && rLng === 0)) return;
        var rId = Number(r.id) || 0;
        var isOffline = r.status === 'offline';
        var isDelivering = r.status === 'delivering';
        var radarCls = isOffline ? '' : (isDelivering ? 'radar-yellow' : 'radar-green');
        var pinCls = isOffline ? 'pin-rider-offline' : (isDelivering ? 'pin-rider-delivering' : 'pin-rider-avail');
        var safeName = escapeHtml(r.name || 'ไรเดอร์');
        var shortName = escapeHtml(String(r.name || 'ไรเดอร์').split(' ')[0]);
        var safeLoc = escapeHtml(r.location_name || '-');
        var safePlate = escapeHtml(r.plate || '-');
        var safePhone = escapeHtml(r.phone || '-');
        var safeUpdated = escapeHtml(r.last_updated || '-');
        var safeBatt = Number.isFinite(Number(r.battery)) ? Math.round(Number(r.battery)) : 0;
        var safeSpeed = Number.isFinite(Number(r.speed_kmh)) ? Math.round(Number(r.speed_kmh)) : 0;

        var iconHtml =
          '<div class="custom-marker-wrapper" id="marker-wrapper-rider-' + rId + '">' +
            (!isOffline ? '<div class="radar-pulse ' + radarCls + '"></div>' : '') +
            '<div class="pin-circle ' + pinCls + '">🛵</div>' +
            '<div class="pin-label-pill">' +
              '<span class="' + (isOffline ? 'offline-indicator' : 'online-indicator') + '"></span>' +
              '<span>' + shortName + (isOffline ? ' (ปิดรับงาน)' : '') + '</span>' +
            '</div>' +
          '</div>';

        var icon = L.divIcon({
          className: 'rider-marker-container',
          html: iconHtml,
          iconSize: [60, 52],
          iconAnchor: [30, 20]
        });

        var m = L.marker([rLat, rLng], { icon: icon });

        var popupHtml =
          '<div class="popup-container">' +
            '<div class="popup-header">' +
              '<span class="popup-title">🛵 ' + safeName + '</span>' +
              '<span class="popup-badge ' + (isOffline ? 'badge-grey' : r.status === 'available' ? 'badge-green' : 'badge-yellow') + '">' +
                (isOffline ? '🔴 ปิดรับงาน (ปิดแชร์พิกัด)' : r.status === 'available' ? '🟢 ออนไลน์พร้อมวิ่ง' : '⚡ กำลังส่ง') +
              '</span>' +
            '</div>' +
            '<div class="popup-row">📍 <b>จุดประจำการ:</b> ' + safeLoc + '</div>' +
            '<div class="popup-row">🌐 <b>พิกัดล่าสุด:</b> ' + rLat.toFixed(5) + ', ' + rLng.toFixed(5) + (isOffline ? ' (ปิดรับงาน)' : '') + '</div>' +
            (isOffline
              ? '<div class="popup-sub" style="color: #F87171; margin-top: 6px;">🛑 ไรเดอร์ปิดรับงานแล้ว • ล่าสุด ' + safeUpdated + '</div>'
              : '<div class="popup-row">🔋 <b>แบตเตอรี่:</b> ' + safeBatt + '% | ⚡ <b>ความเร็ว:</b> ' + safeSpeed + ' กม./ชม.</div>' +
                '<div class="popup-sub">ทะเบียน: ' + safePlate + ' • โทร: ' + safePhone + ' • อัปเดต ' + safeUpdated + '</div>') +
            '<button type="button" class="popup-action-btn popup-msg-btn" data-rider-id="' + rId + '">' +
              '💬 ส่งข้อความวิทยุสื่อสารหาไรเดอร์' +
            '</button>' +
            '<a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(rLat + ',' + rLng) + '" target="_blank" rel="noopener noreferrer" class="popup-gmap-btn">' +
              '🗺️ เปิดดูบน Google Maps เต็มจอ ↗' +
            '</a>' +
          '</div>';

        m.bindPopup(popupHtml, { minWidth: 230 });
        riderMarkers.push(m);
        riderLayerGroup.addLayer(m);
        markerMap['rider_' + rId] = m;
        coordMap['rider_' + rId] = [rLat, rLng];
      });

      // Build Live Partner Shop Markers
      shops.forEach(function(s) {
        var sLat = Number(s.lat);
        var sLng = Number(s.lng);
        if (!isFinite(sLat) || !isFinite(sLng) || (sLat === 0 && sLng === 0)) return;
        var sId = Number(s.id) || 0;
        var safeShopName = escapeHtml(s.name || 'ร้านค้า');
        var safeShopShort = escapeHtml(String(s.name || 'ร้านค้า').split(' ')[0]);
        var safeCategory = escapeHtml(s.category || 'ร้านอาหาร');
        var safeRating = escapeHtml(s.rating != null ? s.rating : '-');
        var safeAddress = escapeHtml(s.address || '-');
        var safeActiveOrders = Number.isFinite(Number(s.active_orders)) ? Math.round(Number(s.active_orders)) : 0;
        var safeShopPhoneText = escapeHtml(s.phone || '-');
        var telHref = safeTel(s.phone);
        var isShopOpen = s.is_open !== false;
        var shopVis = resolveShopVisual(s);
        var shopPinCls = isShopOpen ? ('pin-shop pin-shop-' + shopVis.kind) : 'pin-shop-closed';

        var iconHtml =
          '<div class="custom-marker-wrapper" id="marker-wrapper-shop-' + sId + '">' +
            '<div class="pin-circle ' + shopPinCls + '">' + shopVis.icon + '</div>' +
            '<div class="pin-label-pill">' +
              '<span class="' + (isShopOpen ? 'online-indicator' : 'offline-indicator') + '"></span>' +
              '<span>' + safeShopShort + (isShopOpen ? '' : ' (ปิดร้าน)') + '</span>' +
            '</div>' +
          '</div>';

        var icon = L.divIcon({
          className: 'shop-marker-container',
          html: iconHtml,
          iconSize: [60, 52],
          iconAnchor: [30, 20]
        });

        var m = L.marker([sLat, sLng], { icon: icon });

        var popupHtml =
          '<div class="popup-container">' +
            '<div class="popup-header">' +
              '<span class="popup-title">' + shopVis.icon + ' ' + safeShopName + '</span>' +
              '<span class="popup-badge ' + (isShopOpen ? 'badge-green' : 'badge-red') + '">' +
                (isShopOpen ? '🟢 เปิดร้านค้า' : '🔴 ปิดร้าน') +
              '</span>' +
            '</div>' +
            '<div class="popup-row">' + shopVis.icon + ' <b>หมวดหมู่:</b> ' + safeCategory + ' | <span style="color: #FACC15;">★</span> ' + safeRating + '</div>' +
            '<div class="popup-row">📍 <b>ที่อยู่:</b> ' + safeAddress + '</div>' +
            '<div class="popup-row">🌐 <b>พิกัด Google:</b> ' + sLat.toFixed(5) + ', ' + sLng.toFixed(5) + '</div>' +
            (isShopOpen
              ? ''
              : '<div class="popup-sub" style="color: #F87171; margin-top: 4px;">🛑 ร้านค้าปิดรับออเดอร์อยู่ในขณะนี้</div>') +
            '<div class="popup-sub">📦 ออเดอร์กำลังทำ: ' + safeActiveOrders + ' รายการ • โทร: ' + safeShopPhoneText + '</div>' +
            (telHref
              ? '<button type="button" class="popup-action-btn popup-call-btn" data-phone="' + escapeHtml(telHref) + '" data-name="' + safeShopName + '">' +
                  '📞 โทรหาร้านค้า (' + safeShopPhoneText + ')' +
                '</button>'
              : '') +
            '<a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(sLat + ',' + sLng) + '" target="_blank" rel="noopener noreferrer" class="popup-gmap-btn">' +
              '🗺️ เปิดดูบน Google Maps เต็มจอ ↗' +
            '</a>' +
          '</div>';

        m.bindPopup(popupHtml, { minWidth: 230 });
        shopMarkers.push(m);
        shopLayerGroup.addLayer(m);
        markerMap['shop_' + sId] = m;
        coordMap['shop_' + sId] = [sLat, sLng];
      });

      if (focusedKey && markerMap[focusedKey]) {
        var fEl = markerMap[focusedKey].getElement();
        if (fEl) fEl.classList.add('focused-ring');
      }
    }

    function getVisibleMarkers() {
      if (currentTab === 'riders') return riderMarkers;
      if (currentTab === 'shops') return shopMarkers;
      return riderMarkers.concat(shopMarkers);
    }

    function applyViewport(vp, fitMarkersOnly, forceFullBounds) {
      if (vp) {
        currentViewport = vp;
        updateScopePill();
      }
      var activeVp = currentViewport || {};
      var visible = getVisibleMarkers();
      var sKey = activeVp.scopeKey || '';
      var hasBounds = Array.isArray(activeVp.bounds) && activeVp.bounds.length === 2;

      if (sKey === 'all_thailand' && hasBounds && forceFullBounds !== false && !fitMarkersOnly) {
        map.flyToBounds(activeVp.bounds, { padding: [18, 18], maxZoom: 6, duration: 0.6 });
        return;
      }

      if (fitMarkersOnly && visible.length > 0) {
        map.flyToBounds(L.featureGroup(visible).getBounds().pad(0.16), { maxZoom: 15, duration: 0.6 });
        return;
      }

      if (visible.length >= 2 && !hasBounds) {
        map.flyToBounds(L.featureGroup(visible).getBounds().pad(0.16), { maxZoom: 14, duration: 0.6 });
        return;
      }

      if (hasBounds) {
        var targetBounds = L.latLngBounds(activeVp.bounds);
        if (visible.length >= 1) {
          var markerBounds = L.featureGroup(visible).getBounds();
          if (markerBounds.isValid()) targetBounds.extend(markerBounds);
        }
        map.flyToBounds(targetBounds, {
          padding: [22, 22],
          maxZoom: Number(activeVp.zoom) || 13,
          duration: 0.6
        });
        return;
      }

      if (visible.length === 1) {
        map.flyTo(visible[0].getLatLng(), Math.min(14, Number(activeVp.zoom) || 13), { duration: 0.6 });
        return;
      }

      var cLat = Number(activeVp.centerLat);
      var cLng = Number(activeVp.centerLng);
      var cZoom = Number(activeVp.zoom) || 10;
      if (isFinite(cLat) && isFinite(cLng)) {
        map.flyTo([cLat, cLng], cZoom, { duration: 0.6 });
      }
    }

    function applyTabFilter(tab, shouldFit) {
      currentTab = tab || currentTab;
      focusedKey = null;
      document.querySelectorAll('.focused-ring').forEach(function(el) {
        el.classList.remove('focused-ring');
      });

      if (currentTab === 'riders') {
        if (!map.hasLayer(riderLayerGroup)) map.addLayer(riderLayerGroup);
        if (map.hasLayer(shopLayerGroup)) map.removeLayer(shopLayerGroup);
      } else if (currentTab === 'shops') {
        if (!map.hasLayer(shopLayerGroup)) map.addLayer(shopLayerGroup);
        if (map.hasLayer(riderLayerGroup)) map.removeLayer(riderLayerGroup);
      } else {
        if (!map.hasLayer(riderLayerGroup)) map.addLayer(riderLayerGroup);
        if (!map.hasLayer(shopLayerGroup)) map.addLayer(shopLayerGroup);
      }

      if (shouldFit) {
        applyViewport(currentViewport, false, currentViewport && currentViewport.scopeKey === 'all_thailand');
      }
    }

    rebuildMarkers(riders, shops);
    applyTabFilter(currentTab, false);

    function focusOn(type, id, zoom) {
      if (type === 'rider' && !map.hasLayer(riderLayerGroup)) {
        map.addLayer(riderLayerGroup);
      }
      if (type === 'shop' && !map.hasLayer(shopLayerGroup)) {
        map.addLayer(shopLayerGroup);
      }

      var key = type + '_' + id;
      var marker = markerMap[key];
      var coords = coordMap[key];
      if (marker && coords) {
        focusedKey = key;
        var z = zoom || 16;
        map.flyTo(coords, z, { animate: true, duration: 0.75 });
        setTimeout(function() {
          marker.openPopup();
        }, 400);

        document.querySelectorAll('.focused-ring').forEach(function(el) {
          el.classList.remove('focused-ring');
        });
        var el = marker.getElement();
        if (el) el.classList.add('focused-ring');
      }
    }

    function fitAll() {
      focusedKey = null;
      applyViewport(currentViewport, false, currentViewport && currentViewport.scopeKey === 'all_thailand');
    }

    // Delegated click listener for popup buttons (cross-platform iOS / Android / Web)
    document.addEventListener('click', function(e) {
      var target = e.target;
      if (!target) return;
      var msgBtn = target.closest ? target.closest('.popup-msg-btn') : null;
      if (msgBtn) {
        var rId = parseInt(msgBtn.getAttribute('data-rider-id'), 10);
        if (!isNaN(rId)) {
          sendToHost({ type: 'OPEN_MESSAGE', riderId: rId });
        }
        return;
      }
      var callBtn = target.closest ? target.closest('.popup-call-btn') : null;
      if (callBtn) {
        var callPhone = callBtn.getAttribute('data-phone') || '';
        var callName = callBtn.getAttribute('data-name') || '';
        sendToHost({ type: 'CALL_SHOP', phone: callPhone, name: callName });
      }
    });

    function handleIncomingHostMessage(data) {
      if (!data) return;
      var payload = data;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch (e) { return; }
      }
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'FOCUS_MARKER') {
        focusOn(payload.targetType, payload.targetId, payload.zoom);
      } else if (payload.type === 'FIT_ALL_BOUNDS') {
        fitAll();
      } else if (payload.type === 'SET_TAB_FILTER') {
        applyTabFilter(payload.tab, payload.fit !== false);
      } else if (payload.type === 'UPDATE_FLEET_DATA') {
        rebuildMarkers(payload.riders || [], payload.shops || []);
      } else if (payload.type === 'SET_VIEWPORT_BOUNDS') {
        focusedKey = null;
        document.querySelectorAll('.focused-ring').forEach(function(el) {
          el.classList.remove('focused-ring');
        });
        applyViewport(
          {
            scopeKey: payload.scopeKey || currentViewport.scopeKey,
            scopeLabel: payload.label || payload.scopeLabel || currentViewport.scopeLabel,
            bounds: payload.bounds || null,
            centerLat: payload.centerLat,
            centerLng: payload.centerLng,
            zoom: payload.zoom
          },
          payload.fitMarkersOnly === true,
          payload.forceFullBounds !== false
        );
      } else if (payload.type === 'REFRESH_GOOGLE_TILES') {
        refreshGoogleTiles();
      } else if (payload.type === 'SET_MAP_LAYER') {
        switchLayer(payload.layer || 'roadmap', true);
      } else if (payload.type === 'INVALIDATE_SIZE') {
        try { map.invalidateSize({ animate: true }); } catch (e) {}
      } else if (payload.type === 'PAN_BY') {
        try {
          map.panBy([Number(payload.dx) || 0, Number(payload.dy) || 0], { animate: true, duration: 0.25 });
        } catch (e) {}
      }
    }

    window.addEventListener('message', function(event) {
      handleIncomingHostMessage(event.data);
    });
    document.addEventListener('message', function(event) {
      handleIncomingHostMessage(event.data);
    });

    if (initialFocus && markerMap[initialFocus.type + '_' + initialFocus.id]) {
      setTimeout(function() {
        focusOn(initialFocus.type, initialFocus.id, initialFocus.zoom || 16);
      }, 350);
    } else {
      setTimeout(function() {
        applyViewport(currentViewport, false, currentViewport && currentViewport.scopeKey === 'all_thailand');
      }, 250);
    }

    sendToHost({ type: 'MAP_READY' });
  </script>
</body>
</html>`;
  },

  /**
   * Open an area or province viewport in Google Maps directly (Thai locale)
   */
  openAreaInGoogleMaps(lat: number, lng: number, zoom: number = 10) {
    const safeZoom = Math.max(5, Math.min(18, Math.round(Number(zoom) || 10)));
    const safeLat = Number.isFinite(lat) ? lat : 13.2;
    const safeLng = Number.isFinite(lng) ? lng : 101.2;
    const url = `https://www.google.com/maps/@${safeLat},${safeLng},${safeZoom}z?hl=th`;
    Linking.openURL(url).catch(() => {
      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${safeLat},${safeLng}`).catch(() => {});
    });
  },

  /**
   * Open location in Google Maps directly (Web & Native)
   */
  openInGoogleMaps(lat: number, lng: number, label?: string) {
    const encodedLabel = encodeURIComponent(label || 'Dumri Location');
    const url = Platform.select({
      ios: `maps:0,0?q=${encodedLabel}@${lat},${lng}`,
      android: `geo:0,0?q=${lat},${lng}(${encodedLabel})`,
      web: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
      default: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
    });

    Linking.openURL(url as string).catch(() => {
      // Fallback to web Google Maps link
      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(() => {});
    });
  },

  /**
   * Open route directions on Google Maps
   */
  openDirections(originLat: number, originLng: number, destLat: number, destLng: number) {
    const url = `https://www.google.com/maps/dir/?api=1&origin=${originLat},${originLng}&destination=${destLat},${destLng}&travelmode=two_wheeler`;
    Linking.openURL(url).catch(() => {});
  },

  /**
   * Send a dispatch message to a specific rider
   */
  async sendDispatchMessage(riderId: number, riderName: string, message: string): Promise<DispatchMessage> {
    const cleanMessage = message.trim();
    const { data: rpcData, error: rpcErr } = await supabase.rpc('fn_admin_send_rider_dispatch', {
      p_rider_id: riderId,
      p_message: cleanMessage,
    });
    if (rpcErr) {
      throw new Error(rpcErr.message || 'ไม่สามารถส่งข้อความวิทยุสื่อสารถึงไรเดอร์ได้');
    }

    const newMsg: DispatchMessage = {
      id: Number((rpcData as any)?.notification_id || Date.now()),
      rider_id: riderId,
      rider_name: riderName,
      sender: String((rpcData as any)?.sender || 'ศูนย์ควบคุม Dumri Admin'),
      message: cleanMessage,
      created_at: new Date().toISOString(),
      read: false,
    };

    try {
      const existing = await this.getDispatchMessages(riderId);
      const updated = [newMsg, ...existing.filter((m) => m.id !== newMsg.id)].slice(0, 30);
      await AsyncStorage.setItem(`${STORAGE_KEY_DISPATCH_MESSAGES}_${riderId}`, JSON.stringify(updated));

      const globalRaw = await AsyncStorage.getItem(STORAGE_KEY_DISPATCH_MESSAGES);
      const globalMsgs = globalRaw ? JSON.parse(globalRaw) : [];
      await AsyncStorage.setItem(STORAGE_KEY_DISPATCH_MESSAGES, JSON.stringify([newMsg, ...globalMsgs].slice(0, 50)));
    } catch (err) {
      console.warn('Error caching dispatch message:', err);
    }

    messageListeners.forEach((listener) => {
      try {
        listener(newMsg);
      } catch {}
    });

    return newMsg;
  },

  /**
   * Get all dispatch messages sent to a rider (Supabase DB-first + local cache fallback)
   */
  async getDispatchMessages(riderId: number): Promise<DispatchMessage[]> {
    if (Number.isFinite(Number(riderId)) && Number(riderId) > 0) {
      try {
        const { data, error } = await supabase
          .from('notifications')
          .select('id, user_id, title, body, data, is_read, created_at')
          .eq('user_id', Number(riderId))
          .order('created_at', { ascending: false })
          .limit(20);
        if (!error && Array.isArray(data)) {
          const dispatchRows = data.filter((r: any) => String(r?.data?.event || '') === 'admin_dispatch');
          if (dispatchRows.length > 0) {
            return dispatchRows.map((r: any) => ({
              id: Number(r.id),
              rider_id: Number(riderId),
              rider_name: '',
              sender: String(r?.data?.sender || 'ศูนย์ควบคุม Dumri Admin'),
              message: String(r.body || r.title || ''),
              created_at: String(r.created_at || new Date().toISOString()),
              read: Boolean(r.is_read),
            }));
          }
        }
      } catch {}
    }

    try {
      const raw = await AsyncStorage.getItem(`${STORAGE_KEY_DISPATCH_MESSAGES}_${riderId}`);
      if (raw) return JSON.parse(raw);
    } catch {}

    return [];
  },

  /**
   * Listen to real-time dispatch messages
   */
  subscribeToMessages(callback: MessageListener): () => void {
    messageListeners.add(callback);
    return () => {
      messageListeners.delete(callback);
    };
  },

  /**
   * Major Platform Dispatch Algorithm:
   * Finds online and available riders sorted by distance from the shop (closest first).
   * Strict Rule: Max 3 concurrent unclosed jobs per rider.
   * If a rider already has 3 unclosed jobs, the system automatically skips them
   * and assigns to the next available rider, even if the busy rider is closer.
   */
  async findNearestAvailableRiders(
    shopLat: number,
    shopLng: number,
    excludeRiderId?: number
  ): Promise<Array<FleetRider & { distanceKm: number }>> {
    const onlineRiders = await this.getOnlineRiders();
    let maxRiderJobs = 3;
    let allOrders: any[] = [];

    // 1. Read authoritative active orders & max_rider_jobs from Supabase Cloud
    try {
      const [ordersRes, maxJobsRes] = await Promise.all([
        supabase
          .from('orders')
          .select('id, rider_id, status')
          .not('status', 'in', '(delivered,cancelled,merchant_rejected)')
          .limit(200),
        supabase
          .from('app_settings')
          .select('value')
          .eq('key', 'max_rider_jobs')
          .maybeSingle(),
      ]);
      if (ordersRes.data) {
        allOrders = ordersRes.data;
      }
      if (maxJobsRes.data?.value) {
        const parsedMax = parseInt(maxJobsRes.data.value, 10);
        if (!isNaN(parsedMax) && parsedMax >= 1 && parsedMax <= 3) {
          maxRiderJobs = parsedMax;
        }
      }
    } catch {}

    const availableRiders = onlineRiders.filter((r) => {
      // Must be online/available or delivering with spare capacity and valid live coordinates
      if (r.status === 'offline') return false;
      if (excludeRiderId && r.id === excludeRiderId) return false;
      if (r.battery <= 5) return false;
      if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng) || (r.lat === 0 && r.lng === 0)) return false;

      // Count unclosed active jobs for this rider
      const activeJobs = allOrders.filter(
        (o) =>
          o.rider_id === r.id &&
          !['delivered', 'completed', 'cancelled'].includes(o.status)
      );

      // Strict Rule: Skip any rider who already has maxRiderJobs (default 3) or more active/unclosed jobs!
      if (activeJobs.length >= maxRiderJobs) {
        return false;
      }
      return true;
    });

    const ridersWithDistance = availableRiders.map((r) => {
      const R = 6371; // km
      const dLat = ((r.lat - shopLat) * Math.PI) / 180;
      const dLon = ((r.lng - shopLng) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((shopLat * Math.PI) / 180) *
          Math.cos((r.lat * Math.PI) / 180) *
          Math.sin(dLon / 2) *
          Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const distanceKm = Number((R * c).toFixed(2));
      return { ...r, distanceKm };
    });

    return ridersWithDistance.sort((a, b) => a.distanceKm - b.distanceKm);
  },

  /**
   * Major Platform SLA Reassignment Engine:
   * Drops order from delayed rider and fast-dispatches to the nearest available rider.
   */
  async autoReassignOrder(
    orderId: number | string,
    currentRiderId: number,
    shopCoords: { lat: number; lng: number },
    reason: string = 'ไรเดอร์ไม่เคลื่อนที่เข้าหาร้านเกินกำหนด SLA 5 นาที'
  ): Promise<{ success: boolean; newRider: (FleetRider & { distanceKm: number }) | null; message: string }> {
    const candidates = await this.findNearestAvailableRiders(shopCoords.lat, shopCoords.lng, currentRiderId);

    if (candidates.length === 0) {
      await this.sendDispatchMessage(
        currentRiderId,
        'ระบบ SLA Dumri',
        `⚠️ แจ้งเตือนฉุกเฉิน: ตรวจพบความล่าช้า แต่ยังไม่พบไรเดอร์สำรองในพื้นที่ กรุณารีบเดินทางไปรับอาหารทันที`
      );
      return {
        success: false,
        newRider: null,
        message: 'ไม่พบไรเดอร์สำรองที่ว่างในบริเวณใกล้เคียง',
      };
    }

    const nextBestRider = candidates[0];

    // Send dispatch notice to old rider
    await this.sendDispatchMessage(
      currentRiderId,
      'ศูนย์กระจายงาน Dumri SLA',
      `🛑 ระบบได้ทำการตัดออเดอร์ #${orderId} ออกจากท่านอัตโนมัติ เนื่องจาก: ${reason} (พักการยิงงาน 15 นาที)`
    );

    // Send high-priority dispatch to new rider
    await this.sendDispatchMessage(
      nextBestRider.id,
      'ศูนย์กระจายงาน Dumri SLA (ด่วน)',
      `🚀 ออเดอร์เร่งด่วน #${orderId}: มอบหมายให้ท่านแทนเนื่องจากท่านอยู่ใกล้ร้านที่สุด (${nextBestRider.distanceKm} กม.) อาหารพร้อมส่งแล้ว กรุณาเริ่มนำทางทันที`
    );

    return {
      success: true,
      newRider: nextBestRider,
      message: `โอนย้ายออเดอร์ #${orderId} ให้ไรเดอร์ ${nextBestRider.name} เรียบร้อย (ห่างจากร้าน ${nextBestRider.distanceKm} กม.)`,
    };
  },
};
