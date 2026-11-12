import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';
import { GOOGLE_FONTS_STYLESHEET_URL, WEB_FONT_STACK } from '../theme/fontTokens';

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

export const FleetService = {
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
   * Get all live riders in fleet, combining real device GPS coordinates with active fleet
   */
  async getOnlineRiders(): Promise<FleetRider[]> {
    let currentRiderLat = 16.1914;
    let currentRiderLng = 103.2893;
    let currentRiderLoc = 'มหาสารคาม';

    try {
      const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_COORDS);
      const savedName = await AsyncStorage.getItem(STORAGE_KEY_RIDER_LOCATION);
      if (savedCoordsRaw) {
        const c = JSON.parse(savedCoordsRaw);
        if (c.lat && c.lng) {
          currentRiderLat = c.lat;
          currentRiderLng = c.lng;
        }
      }
      if (savedName) currentRiderLoc = savedName;
    } catch {}

    let customRiders: Record<number, { lat: number; lng: number; location_name?: string }> = {};
    try {
      const customRaw = await AsyncStorage.getItem(STORAGE_KEY_CUSTOM_RIDER_LOCS);
      if (customRaw) customRiders = JSON.parse(customRaw);
    } catch {}

    let isRider1Online = true;
    try {
      const isOnlineRaw = await AsyncStorage.getItem('dumri_rider_is_online');
      const isTrackingRaw = await AsyncStorage.getItem('dumri_rider_tracking_active');
      if (isOnlineRaw !== null) {
        isRider1Online = isOnlineRaw === 'true' && isTrackingRaw !== 'false';
      }
    } catch {}

    const nowStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' น.';

    const defaultRiders: FleetRider[] = [
      {
        id: 1,
        name: 'กิตติพงษ์ ว่องไว (Rider เครื่องนี้)',
        phone: '0855555555',
        plate: '1กข-9999 กทม.',
        lat: currentRiderLat,
        lng: currentRiderLng,
        location_name: isRider1Online
          ? currentRiderLoc + ' (จุดประจำการสด GPS)'
          : currentRiderLoc + ' (ปิดรับงาน - ปิดแชร์ตำแหน่ง)',
        status: isRider1Online ? 'available' : 'offline',
        status_text: isRider1Online
          ? 'ว่างพร้อมรับงาน (ส่งพิกัดสดทุก 1 ชม.)'
          : 'ปิดรับงาน (ปิดการแชร์ตำแหน่ง)',
        current_order: null,
        battery: isRider1Online ? 94 : 0,
        speed_kmh: 0,
        last_updated: nowStr,
      },
      {
        id: 2,
        name: 'สมชาย ใจมั่น (Dumri Rider 02)',
        phone: '0812341234',
        plate: '3ขพ-5678 กทม.',
        lat: Number((currentRiderLat + 0.0075).toFixed(4)),
        lng: Number((currentRiderLng - 0.0062).toFixed(4)),
        location_name: currentRiderLoc + ' (โซนตะวันตก / เสริมไทย)',
        status: 'delivering',
        status_text: 'กำลังนำส่งอาหาร',
        current_order: '#DMR-2026-002957',
        battery: 78,
        speed_kmh: 32,
        last_updated: nowStr,
      },
      {
        id: 3,
        name: 'อนุชา สิงห์ทอง (Dumri Rider 03)',
        phone: '0867778899',
        plate: '4กล-8899 กทม.',
        lat: Number((currentRiderLat - 0.0084).toFixed(4)),
        lng: Number((currentRiderLng + 0.0091).toFixed(4)),
        location_name: currentRiderLoc + ' (โซนตะวันออก / หน้า มมส.)',
        status: 'available',
        status_text: 'ว่างพร้อมรับงาน',
        current_order: null,
        battery: 85,
        speed_kmh: 15,
        last_updated: nowStr,
      },
      {
        id: 4,
        name: 'ธนากร มุ่งเจริญ (Dumri Rider 04)',
        phone: '0823334444',
        plate: '9ผค-1122 กทม.',
        lat: Number((currentRiderLat + 0.0115).toFixed(4)),
        lng: Number((currentRiderLng + 0.0042).toFixed(4)),
        location_name: currentRiderLoc + ' (โซนเหนือ / หอนาฬิกา)',
        status: 'available',
        status_text: 'ว่างพร้อมรับงาน (Hub หอนาฬิกา)',
        current_order: null,
        battery: 91,
        speed_kmh: 0,
        last_updated: nowStr,
      },
      {
        id: 5,
        name: 'ธีรเดช คล่องแคล่ว (Dumri Rider 05)',
        phone: '0891239876',
        plate: '7กย-4321 กทม.',
        lat: Number((currentRiderLat - 0.0068).toFixed(4)),
        lng: Number((currentRiderLng - 0.0075).toFixed(4)),
        location_name: currentRiderLoc + ' (โซนใต้ / รพ.ศูนย์)',
        status: 'delivering',
        status_text: 'กำลังไปรับอาหารที่ร้าน',
        current_order: '#DMR-2026-001001',
        battery: 64,
        speed_kmh: 40,
        last_updated: nowStr,
      },
      {
        id: 6,
        name: 'ประสิทธิ์ รวดเร็ว (Dumri Rider 06)',
        phone: '0875551212',
        plate: '2ฬภ-7766 กทม.',
        lat: Number((currentRiderLat + 0.0035).toFixed(4)),
        lng: Number((currentRiderLng + 0.0108).toFixed(4)),
        location_name: currentRiderLoc + ' (โซน มรภ.มหาสารคาม)',
        status: 'available',
        status_text: 'ว่างพร้อมรับงาน',
        current_order: null,
        battery: 89,
        speed_kmh: 12,
        last_updated: nowStr,
      },
      {
        id: 7,
        name: 'วรวิทย์ ว่องไว (Dumri Rider 07)',
        phone: '0834449911',
        plate: '5วว-3344 กทม.',
        lat: Number((currentRiderLat - 0.0112).toFixed(4)),
        lng: Number((currentRiderLng - 0.0035).toFixed(4)),
        location_name: currentRiderLoc + ' (โซนแก่งเลิงจาน)',
        status: 'delivering',
        status_text: 'กำลังนำส่งให้ลูกค้า',
        current_order: '#DMR-2026-001002',
        battery: 72,
        speed_kmh: 28,
        last_updated: nowStr,
      },
      {
        id: 8,
        name: 'เกรียงไกร ชัยชนะ (Dumri Rider 08)',
        phone: '0859990022',
        plate: '8กง-9988 กทม.',
        lat: Number((currentRiderLat + 0.0082).toFixed(4)),
        lng: Number((currentRiderLng + 0.0086).toFixed(4)),
        location_name: currentRiderLoc + ' (โซน บขส. มหาสารคาม)',
        status: 'available',
        status_text: 'ว่างพร้อมรับงาน',
        current_order: null,
        battery: 98,
        speed_kmh: 0,
        last_updated: nowStr,
      },
    ];

    // Apply any customized locations
    return defaultRiders.map((r) => {
      if (customRiders[r.id]) {
        return {
          ...r,
          lat: customRiders[r.id].lat,
          lng: customRiders[r.id].lng,
          location_name: customRiders[r.id].location_name || r.location_name,
        };
      }
      return r;
    });
  },

  /**
   * Get partner shops with real locations
   */
  async getPartnerShops(): Promise<FleetShop[]> {
    let currentRiderLat = 16.1914;
    let currentRiderLng = 103.2893;
    let currentRiderLoc = 'มหาสารคาม';
    try {
      const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_COORDS);
      const savedName = await AsyncStorage.getItem(STORAGE_KEY_RIDER_LOCATION);
      if (savedCoordsRaw) {
        const c = JSON.parse(savedCoordsRaw);
        if (c.lat && c.lng) {
          currentRiderLat = c.lat;
          currentRiderLng = c.lng;
        }
      }
      if (savedName) currentRiderLoc = savedName;
    } catch {}

    let customShops: Record<number, { lat: number; lng: number; address?: string }> = {};
    try {
      const customRaw = await AsyncStorage.getItem(STORAGE_KEY_CUSTOM_SHOP_LOCS);
      if (customRaw) customShops = JSON.parse(customRaw);
    } catch {}

    const defaultShops: FleetShop[] = [
      {
        id: 1,
        name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
        category: 'ข้าวมันไก่ • อาหารจานด่วน',
        phone: '0898765432',
        address: currentRiderLoc + ' (หน้าตลาดโต้รุ่งเทศบาล)',
        lat: Number((currentRiderLat + 0.0032).toFixed(4)),
        lng: Number((currentRiderLng - 0.0028).toFixed(4)),
        is_open: true,
        active_orders: 4,
        rating: 4.9,
      },
      {
        id: 2,
        name: 'Dumri Bistro & Cafe (สาขาเสริมไทย)',
        category: 'เครื่องดื่ม • กาแฟสด • เบเกอรี่',
        phone: '0819998822',
        address: currentRiderLoc + ' (เสริมไทยคอมเพล็กซ์ ชั้น 1)',
        lat: Number((currentRiderLat + 0.0042).toFixed(4)),
        lng: Number((currentRiderLng + 0.0038).toFixed(4)),
        is_open: true,
        active_orders: 2,
        rating: 4.8,
      },
      {
        id: 3,
        name: 'ก๋วยเตี๋ยวเรืออยุธยารสเด็ด ชามละ 25',
        category: 'ก๋วยเตี๋ยว • ลูกชิ้นปิ้ง',
        phone: '0821112233',
        address: currentRiderLoc + ' (โซนหน้ามหาวิทยาลัย)',
        lat: Number((currentRiderLat - 0.0045).toFixed(4)),
        lng: Number((currentRiderLng + 0.0052).toFixed(4)),
        is_open: true,
        active_orders: 3,
        rating: 4.7,
      },
      {
        id: 4,
        name: 'ข้าวหมูกรอบเตาถ่าน นายฮุย',
        category: 'ข้าวหมูแดง • หมูกรอบ • เกี๊ยวกุ้ง',
        phone: '0834445566',
        address: currentRiderLoc + ' (ใกล้ศูนย์ราชการ / รพ.)',
        lat: Number((currentRiderLat + 0.0065).toFixed(4)),
        lng: Number((currentRiderLng - 0.0048).toFixed(4)),
        is_open: true,
        active_orders: 1,
        rating: 4.9,
      },
      {
        id: 5,
        name: 'ชาไทยต้นตำรับ ชงสด 100% (Dumri Tea)',
        category: 'ชาไทย • ชานมไข่มุก • ขนมหวาน',
        phone: '0845556677',
        address: currentRiderLoc + ' (ซอยหอนาฬิกาเก่า)',
        lat: Number((currentRiderLat - 0.0025).toFixed(4)),
        lng: Number((currentRiderLng - 0.0062).toFixed(4)),
        is_open: true,
        active_orders: 2,
        rating: 4.9,
      },
    ];

    return defaultShops.map((s) => {
      if (customShops[s.id]) {
        return {
          ...s,
          lat: customShops[s.id].lat,
          lng: customShops[s.id].lng,
          address: customShops[s.id].address || s.address,
        };
      }
      return s;
    });
  },

  /**
   * Set and persist a rider's online status (opening or closing job acceptance)
   */
  async setRiderOnlineStatus(riderId: number, isOnline: boolean) {
    if (riderId === 1) {
      await AsyncStorage.setItem('dumri_rider_is_online', isOnline ? 'true' : 'false');
      await AsyncStorage.setItem('dumri_rider_tracking_active', isOnline ? 'true' : 'false');
      if (!isOnline) {
        await AsyncStorage.removeItem('dumri_rider_next_gps_sync');
      }
    }
    this.notifyFleetChange({ type: 'RIDER_STATUS_CHANGED', payload: { riderId, isOnline } });
  },

  /**
   * Update and persist a rider's designated location
   */
  async updateRiderLocation(riderId: number, lat: number, lng: number, locationName?: string) {
    let customRiders: Record<number, any> = {};
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_CUSTOM_RIDER_LOCS);
      if (raw) customRiders = JSON.parse(raw);
    } catch {}
    customRiders[riderId] = { lat: Number(lat.toFixed(4)), lng: Number(lng.toFixed(4)), location_name: locationName };
    await AsyncStorage.setItem(STORAGE_KEY_CUSTOM_RIDER_LOCS, JSON.stringify(customRiders));

    // If updating rider 1 (device rider), also sync with device coords
    if (riderId === 1) {
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify({ lat, lng }));
      if (locationName) await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, locationName);
    }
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
    customShops[shopId] = { lat: Number(lat.toFixed(4)), lng: Number(lng.toFixed(4)), address };
    await AsyncStorage.setItem(STORAGE_KEY_CUSTOM_SHOP_LOCS, JSON.stringify(customShops));
    this.notifyFleetChange({ type: 'SHOP_LOCATION_CHANGED', payload: { shopId, lat, lng, address } });
  },

  /**
   * Smart auto-distribution of ALL riders and shops around the active GPS center
   */
  async autoDistributeAllLocations(centerLat?: number, centerLng?: number, baseName?: string) {
    let lat = centerLat || 16.1914;
    let lng = centerLng || 103.2893;
    let loc = baseName || 'มหาสารคาม';
    try {
      const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_COORDS);
      const savedName = await AsyncStorage.getItem(STORAGE_KEY_RIDER_LOCATION);
      if (savedCoordsRaw) {
        const c = JSON.parse(savedCoordsRaw);
        if (c.lat && c.lng) {
          lat = c.lat;
          lng = c.lng;
        }
      }
      if (savedName) loc = savedName;
    } catch {}

    const customRiders: Record<number, any> = {
      1: { lat: Number(lat.toFixed(4)), lng: Number(lng.toFixed(4)), location_name: `${loc} (จุดประจำการสด GPS)` },
      2: { lat: Number((lat + 0.0075).toFixed(4)), lng: Number((lng - 0.0062).toFixed(4)), location_name: `${loc} (โซนตะวันตก / เสริมไทย)` },
      3: { lat: Number((lat - 0.0084).toFixed(4)), lng: Number((lng + 0.0091).toFixed(4)), location_name: `${loc} (โซนตะวันออก / หน้า มมส.)` },
      4: { lat: Number((lat + 0.0115).toFixed(4)), lng: Number((lng + 0.0042).toFixed(4)), location_name: `${loc} (โซนเหนือ / หอนาฬิกา)` },
      5: { lat: Number((lat - 0.0068).toFixed(4)), lng: Number((lng - 0.0075).toFixed(4)), location_name: `${loc} (โซนใต้ / รพ.ศูนย์)` },
      6: { lat: Number((lat + 0.0035).toFixed(4)), lng: Number((lng + 0.0108).toFixed(4)), location_name: `${loc} (โซน มรภ.มหาสารคาม)` },
      7: { lat: Number((lat - 0.0112).toFixed(4)), lng: Number((lng - 0.0035).toFixed(4)), location_name: `${loc} (โซนแก่งเลิงจาน)` },
      8: { lat: Number((lat + 0.0082).toFixed(4)), lng: Number((lng + 0.0086).toFixed(4)), location_name: `${loc} (โซน บขส. มหาสารคาม)` },
    };

    const customShops: Record<number, any> = {
      1: { lat: Number((lat + 0.0032).toFixed(4)), lng: Number((lng - 0.0028).toFixed(4)), address: `${loc} (หน้าตลาดโต้รุ่งเทศบาล)` },
      2: { lat: Number((lat + 0.0042).toFixed(4)), lng: Number((lng + 0.0038).toFixed(4)), address: `${loc} (สาขาเสริมไทยคอมเพล็กซ์)` },
      3: { lat: Number((lat - 0.0045).toFixed(4)), lng: Number((lng + 0.0052).toFixed(4)), address: `${loc} (โซนหน้ามหาวิทยาลัย)` },
      4: { lat: Number((lat + 0.0065).toFixed(4)), lng: Number((lng - 0.0048).toFixed(4)), address: `${loc} (โซนศูนย์ราชการ / รพ.)` },
      5: { lat: Number((lat - 0.0025).toFixed(4)), lng: Number((lng - 0.0062).toFixed(4)), address: `${loc} (ซอยหอนาฬิกาเก่า)` },
    };

    await AsyncStorage.setItem(STORAGE_KEY_CUSTOM_RIDER_LOCS, JSON.stringify(customRiders));
    await AsyncStorage.setItem(STORAGE_KEY_CUSTOM_SHOP_LOCS, JSON.stringify(customShops));
  },

  /**
   * Reset all custom locations back to default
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
    initialTab: 'all' | 'riders' | 'shops' = 'riders'
  ): string {
    const ridersJson = JSON.stringify(riders);
    const shopsJson = JSON.stringify(shops);
    const focusTargetJson = JSON.stringify(focusTarget || null);
    const initialTabJson = JSON.stringify(initialTab || 'riders');

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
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
    }
    #map {
      width: 100%;
      height: 100%;
      min-height: 340px;
      background: #0A0A0C;
    }

    /* Floating Google Layer Switcher */
    .layer-controls {
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 1000;
      display: flex;
      gap: 6px;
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
      padding: 6px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.2s;
    }
    .layer-btn.active {
      background: #FACC15;
      color: #000;
      font-weight: 900;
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
      background: #2563EB;
      border-color: #FFFFFF;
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
    .popup-gmap-btn {
      display: block;
      background: #2563EB;
      color: #FFFFFF;
      text-align: center;
      text-decoration: none;
      padding: 6px 10px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 800;
      margin-top: 6px;
      transition: background 0.2s;
    }
    .popup-gmap-btn:hover {
      background: #1D4ED8;
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <!-- Layer Switcher (Google Roadmap / Google Satellite) -->
  <div class="layer-controls">
    <button id="btn-roadmap" class="layer-btn active" onclick="switchLayer('roadmap')">🗺️ Google แผนที่ถนน</button>
    <button id="btn-satellite" class="layer-btn" onclick="switchLayer('satellite')">🛰️ Google ดาวเทียม</button>
  </div>

  <script>
    var riders = ${ridersJson};
    var shops = ${shopsJson};
    var centerLat = ${centerLat};
    var centerLng = ${centerLng};
    var initialFocus = ${focusTargetJson};
    var initialTab = ${initialTabJson};

    var map = L.map('map', { zoomControl: true }).setView([centerLat, centerLng], 14);

    // Invalidate size once DOM layout is settled inside iframe
    setTimeout(function() {
      try { map.invalidateSize(); } catch (e) {}
    }, 200);
    window.addEventListener('resize', function() {
      try { map.invalidateSize(); } catch (e) {}
    });

    // Genuine Google Maps Tile Layers
    var googleRoadmap = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps'
    });

    var googleSatellite = L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google Maps Satellite'
    });

    // Default to Google Maps Roadmap
    googleRoadmap.addTo(map);
    var currentLayer = googleRoadmap;

    function switchLayer(type) {
      if (type === 'roadmap') {
        map.removeLayer(googleSatellite);
        map.addLayer(googleRoadmap);
        currentLayer = googleRoadmap;
        document.getElementById('btn-roadmap').classList.add('active');
        document.getElementById('btn-satellite').classList.remove('active');
      } else {
        map.removeLayer(googleRoadmap);
        map.addLayer(googleSatellite);
        currentLayer = googleSatellite;
        document.getElementById('btn-satellite').classList.add('active');
        document.getElementById('btn-roadmap').classList.remove('active');
      }
    }

    var riderMarkers = [];
    var shopMarkers = [];
    var markerMap = {};
    var coordMap = {};

    // Build Live Online Rider Markers
    riders.forEach(function(r) {
      var isDevice = r.id === 1;
      var isOffline = r.status === 'offline';
      var isDelivering = r.status === 'delivering';
      var radarCls = isOffline ? '' : (isDevice ? 'radar-red' : isDelivering ? 'radar-yellow' : 'radar-green');
      var pinCls = isOffline ? 'pin-rider-offline' : (isDevice ? 'pin-rider-device' : isDelivering ? 'pin-rider-delivering' : 'pin-rider-avail');
      var shortName = r.name.split(' ')[0];

      var iconHtml =
        '<div class="custom-marker-wrapper" id="marker-wrapper-rider-' + r.id + '">' +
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

      var m = L.marker([r.lat, r.lng], { icon: icon });

      var popupHtml =
        '<div class="popup-container">' +
          '<div class="popup-header">' +
            '<span class="popup-title">🛵 ' + r.name + '</span>' +
            '<span class="popup-badge ' + (isOffline ? 'badge-grey' : r.status === 'available' ? 'badge-green' : 'badge-yellow') + '">' +
              (isOffline ? '🔴 ปิดรับงาน (ปิดแชร์พิกัด)' : r.status === 'available' ? '🟢 ออนไลน์พร้อมวิ่ง' : '⚡ กำลังส่ง') +
            '</span>' +
          '</div>' +
          '<div class="popup-row">📍 <b>จุดประจำการ:</b> ' + r.location_name + '</div>' +
          '<div class="popup-row">🌐 <b>พิกัด Google:</b> ' + (isOffline ? 'ปิดการแชร์พิกัด' : r.lat.toFixed(4) + ', ' + r.lng.toFixed(4)) + '</div>' +
          (isOffline
            ? '<div class="popup-sub" style="color: #F87171; margin-top: 6px;">🛑 ไรเดอร์ปิดรับงานแล้ว ระบบหยุดการติดตามตำแหน่งเรียลไทม์</div>'
            : '<div class="popup-row">🔋 <b>แบตเตอรี่:</b> ' + r.battery + '% | ⚡ <b>ความเร็ว:</b> ' + r.speed_kmh + ' กม./ชม.</div>' +
              '<div class="popup-sub">ทะเบียน: ' + r.plate + ' • โทร: ' + r.phone + ' • อัปเดตพิกัดสดทุก 1 ชม.</div>') +
          '<button type="button" class="popup-action-btn popup-msg-btn" data-rider-id="' + r.id + '">' +
            '💬 ส่งข้อความวิทยุสื่อสารหาไรเดอร์' +
          '</button>' +
          '<a href="https://www.google.com/maps/search/?api=1&query=' + r.lat + ',' + r.lng + '" target="_blank" class="popup-gmap-btn">' +
            '🗺️ เปิดดูบน Google Maps เต็มจอ ↗' +
          '</a>' +
        '</div>';

      m.bindPopup(popupHtml, { minWidth: 230 });
      riderMarkers.push(m);
      markerMap['rider_' + r.id] = m;
      coordMap['rider_' + r.id] = [r.lat, r.lng];
    });

    // Build Live Partner Shop Markers
    shops.forEach(function(s) {
      var iconHtml =
        '<div class="custom-marker-wrapper" id="marker-wrapper-shop-' + s.id + '">' +
          '<div class="pin-circle pin-shop">🏪</div>' +
          '<div class="pin-label-pill">' +
            '<span>' + s.name.split(' ')[0] + '</span>' +
          '</div>' +
        '</div>';

      var icon = L.divIcon({
        className: 'shop-marker-container',
        html: iconHtml,
        iconSize: [60, 52],
        iconAnchor: [30, 20]
      });

      var m = L.marker([s.lat, s.lng], { icon: icon });

      var popupHtml =
        '<div class="popup-container">' +
          '<div class="popup-header">' +
            '<span class="popup-title">🏪 ' + s.name + '</span>' +
            '<span class="popup-badge badge-blue">เปิดร้านค้า</span>' +
          '</div>' +
          '<div class="popup-row">🍽️ <b>หมวดหมู่:</b> ' + s.category + ' | <span style="color: #FACC15;">★</span> ' + s.rating + '</div>' +
          '<div class="popup-row">📍 <b>ที่อยู่:</b> ' + s.address + '</div>' +
          '<div class="popup-row">🌐 <b>พิกัด Google:</b> ' + s.lat.toFixed(4) + ', ' + s.lng.toFixed(4) + '</div>' +
          '<div class="popup-sub">📦 ออเดอร์กำลังทำ: ' + s.active_orders + ' รายการ • โทร: ' + s.phone + '</div>' +
          '<a href="tel:' + s.phone + '" class="popup-action-btn popup-call-btn">' +
            '📞 โทรหาร้านค้า (' + s.phone + ')' +
          '</a>' +
          '<a href="https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lng + '" target="_blank" class="popup-gmap-btn">' +
            '🗺️ เปิดดูบน Google Maps เต็มจอ ↗' +
          '</a>' +
        '</div>';

      m.bindPopup(popupHtml, { minWidth: 230 });
      shopMarkers.push(m);
      markerMap['shop_' + s.id] = m;
      coordMap['shop_' + s.id] = [s.lat, s.lng];
    });

    var riderLayerGroup = L.featureGroup(riderMarkers);
    var shopLayerGroup = L.featureGroup(shopMarkers);
    var currentTab = initialTab || 'riders';

    function applyTabFilter(tab, shouldFit) {
      currentTab = tab || currentTab;
      document.querySelectorAll('.focused-ring').forEach(function(el) {
        el.classList.remove('focused-ring');
      });

      if (currentTab === 'riders') {
        if (!map.hasLayer(riderLayerGroup)) map.addLayer(riderLayerGroup);
        if (map.hasLayer(shopLayerGroup)) map.removeLayer(shopLayerGroup);
        if (shouldFit && riderMarkers.length > 0) {
          map.fitBounds(riderLayerGroup.getBounds().pad(0.12));
        }
      } else if (currentTab === 'shops') {
        if (!map.hasLayer(shopLayerGroup)) map.addLayer(shopLayerGroup);
        if (map.hasLayer(riderLayerGroup)) map.removeLayer(riderLayerGroup);
        if (shouldFit && shopMarkers.length > 0) {
          map.fitBounds(shopLayerGroup.getBounds().pad(0.12));
        }
      } else { // 'all'
        if (!map.hasLayer(riderLayerGroup)) map.addLayer(riderLayerGroup);
        if (!map.hasLayer(shopLayerGroup)) map.addLayer(shopLayerGroup);
        if (shouldFit) {
          var allMarkers = riderMarkers.concat(shopMarkers);
          if (allMarkers.length > 0) {
            map.fitBounds(L.featureGroup(allMarkers).getBounds().pad(0.12));
          }
        }
      }
    }

    // Apply initial tab filter
    applyTabFilter(currentTab, false);

    function focusOn(type, id, zoom) {
      // Ensure target layer group is visible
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
        var z = zoom || 16;
        map.flyTo(coords, z, {
          animate: true,
          duration: 0.75
        });
        setTimeout(function() {
          marker.openPopup();
        }, 400);

        document.querySelectorAll('.focused-ring').forEach(function(el) {
          el.classList.remove('focused-ring');
        });

        var el = marker.getElement();
        if (el) {
          el.classList.add('focused-ring');
        }
      }
    }

    function fitAll() {
      applyTabFilter(currentTab, true);
    }

    // Delegated click listener for popup buttons (avoids nested quote escaping)
    document.addEventListener('click', function(e) {
      var target = e.target;
      if (!target) return;
      var msgBtn = target.closest ? target.closest('.popup-msg-btn') : null;
      if (msgBtn) {
        var rId = parseInt(msgBtn.getAttribute('data-rider-id'), 10);
        if (!isNaN(rId) && window.parent) {
          window.parent.postMessage({ type: 'OPEN_MESSAGE', riderId: rId }, '*');
        }
      }
    });

    window.addEventListener('message', function(event) {
      if (!event.data) return;
      if (event.data.type === 'FOCUS_MARKER') {
        focusOn(event.data.targetType, event.data.targetId, event.data.zoom);
      } else if (event.data.type === 'FIT_ALL_BOUNDS') {
        fitAll();
      } else if (event.data.type === 'SET_TAB_FILTER') {
        applyTabFilter(event.data.tab, event.data.fit !== false);
      }
    });

    if (initialFocus && markerMap[initialFocus.type + '_' + initialFocus.id]) {
      setTimeout(function() {
        focusOn(initialFocus.type, initialFocus.id, initialFocus.zoom || 16);
      }, 350);
    } else {
      setTimeout(function() {
        applyTabFilter(currentTab, true);
      }, 250);
    }

    if (window.parent) {
      try {
        window.parent.postMessage({ type: 'MAP_READY' }, '*');
      } catch (e) {}
    }
  </script>
</body>
</html>`;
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
      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`);
    });
  },

  /**
   * Open route directions on Google Maps
   */
  openDirections(originLat: number, originLng: number, destLat: number, destLng: number) {
    const url = `https://www.google.com/maps/dir/?api=1&origin=${originLat},${originLng}&destination=${destLat},${destLng}&travelmode=two_wheeler`;
    Linking.openURL(url);
  },

  /**
   * Send a dispatch message to a specific rider
   */
  async sendDispatchMessage(riderId: number, riderName: string, message: string): Promise<DispatchMessage> {
    const newMsg: DispatchMessage = {
      id: Date.now(),
      rider_id: riderId,
      rider_name: riderName,
      sender: 'ศูนย์ควบคุม Dumri Admin',
      message: message.trim(),
      created_at: new Date().toISOString(),
      read: false,
    };

    try {
      const existing = await this.getDispatchMessages(riderId);
      const updated = [newMsg, ...existing];
      await AsyncStorage.setItem(`${STORAGE_KEY_DISPATCH_MESSAGES}_${riderId}`, JSON.stringify(updated));

      // Also append to global dispatch log
      const globalRaw = await AsyncStorage.getItem(STORAGE_KEY_DISPATCH_MESSAGES);
      const globalMsgs = globalRaw ? JSON.parse(globalRaw) : [];
      await AsyncStorage.setItem(STORAGE_KEY_DISPATCH_MESSAGES, JSON.stringify([newMsg, ...globalMsgs].slice(0, 50)));
    } catch (err) {
      console.warn('Error saving dispatch message:', err);
    }

    // Trigger listeners
    messageListeners.forEach((listener) => {
      try {
        listener(newMsg);
      } catch {}
    });

    return newMsg;
  },

  /**
   * Get all messages sent to a rider
   */
  async getDispatchMessages(riderId: number): Promise<DispatchMessage[]> {
    try {
      const raw = await AsyncStorage.getItem(`${STORAGE_KEY_DISPATCH_MESSAGES}_${riderId}`);
      if (raw) return JSON.parse(raw);
    } catch {}

    // Default mock history for realism
    return [
      {
        id: Date.now() - 3600000,
        rider_id: riderId,
        rider_name: '',
        sender: 'ศูนย์ควบคุม Dumri Admin',
        message: 'ยินดีต้อนรับเข้าสู่กะวิ่งงาน Dumri วันนี้ สัญญาณดาวเทียม GPS เชื่อมต่อเรียบร้อย',
        created_at: new Date(Date.now() - 3600000).toISOString(),
        read: true,
      },
    ];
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
};
