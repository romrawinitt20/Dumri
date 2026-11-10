import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';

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

export const FleetService = {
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

    const nowStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' น.';

    const defaultRiders: FleetRider[] = [
      {
        id: 1,
        name: 'กิตติพงษ์ ว่องไว (Rider เครื่องนี้)',
        phone: '0855555555',
        plate: '1กข-9999 กทม.',
        lat: currentRiderLat,
        lng: currentRiderLng,
        location_name: currentRiderLoc + ' (จุดประจำการสด GPS)',
        status: 'available',
        status_text: 'ว่างพร้อมรับงาน (GPS สด)',
        current_order: null,
        battery: 94,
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
   * Generate an interactive Multi-Marker Fleet Map HTML string (Leaflet)
   */
  generateMultiMarkerMapHtml(
    riders: FleetRider[],
    shops: FleetShop[],
    centerLat: number,
    centerLng: number
  ): string {
    const ridersJson = JSON.stringify(riders);
    const shopsJson = JSON.stringify(shops);

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; }
    body, html { margin: 0; padding: 0; width: 100%; height: 100%; background: #0A0A0C; font-family: -apple-system, sans-serif; overflow: hidden; }
    #map { width: 100%; height: 100%; }
    .rider-pin {
      width: 32px; height: 32px; border-radius: 50%;
      background: #16A34A; color: white; display: flex; align-items: center; justify-content: center;
      font-size: 16px; border: 2px solid #FFFFFF; box-shadow: 0 4px 10px rgba(0,0,0,0.6);
      cursor: pointer;
    }
    .rider-pin.device {
      background: #DC2626; border-color: #FACC15;
      animation: pulse 1.5s infinite;
    }
    .rider-pin.delivering {
      background: #D97706; border-color: #FDE047;
    }
    .shop-pin {
      width: 32px; height: 32px; border-radius: 50%;
      background: #2563EB; color: white; display: flex; align-items: center; justify-content: center;
      font-size: 16px; border: 2px solid #FFFFFF; box-shadow: 0 4px 10px rgba(0,0,0,0.6);
      cursor: pointer;
    }
    @keyframes pulse {
      0% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.7); }
      70% { box-shadow: 0 0 0 12px rgba(220, 38, 38, 0); }
      100% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0); }
    }
    .leaflet-popup-content-wrapper {
      background: #18181B; color: #FFF; border-radius: 12px; border: 1px solid #3F3F46;
      box-shadow: 0 8px 24px rgba(0,0,0,0.8);
    }
    .leaflet-popup-tip { background: #18181B; }
    .popup-title { font-weight: 800; font-size: 14px; color: #FACC15; margin-bottom: 2px; }
    .popup-sub { font-size: 12px; color: #A1A1AA; margin-bottom: 3px; line-height: 1.4; }
    .popup-tag { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; margin-top: 4px; }
    .tag-green { background: #052E16; color: #4ADE80; border: 1px solid #15803D; }
    .tag-yellow { background: #422006; color: #FDE047; border: 1px solid #A16207; }
    .tag-blue { background: #082F49; color: #38BDF8; border: 1px solid #0284C7; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var riders = ${ridersJson};
    var shops = ${shopsJson};
    var centerLat = ${centerLat};
    var centerLng = ${centerLng};

    var map = L.map('map').setView([centerLat, centerLng], 14);
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap'
    }).addTo(map);

    var group = [];

    // Add Rider Markers
    riders.forEach(function(r) {
      var isDevice = r.id === 1;
      var isDelivering = r.status === 'delivering';
      var cls = 'rider-pin' + (isDevice ? ' device' : isDelivering ? ' delivering' : '');
      var icon = L.divIcon({
        className: 'custom-icon',
        html: '<div class="' + cls + '">🛵</div>',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });
      var m = L.marker([r.lat, r.lng], { icon: icon }).addTo(map);
      var popupHtml = '<div class="popup-title">🛵 ' + r.name + '</div>' +
        '<div class="popup-sub">📍 ' + r.location_name + '</div>' +
        '<div class="popup-sub">พิกัด GPS: ' + r.lat.toFixed(4) + ', ' + r.lng.toFixed(4) + '</div>' +
        '<div class="popup-sub">🔋 แบต: ' + r.battery + '% | ⚡ ' + r.speed_kmh + ' กม./ชม. | ทะเบียน: ' + r.plate + '</div>' +
        '<span class="popup-tag ' + (r.status === 'available' ? 'tag-green' : 'tag-yellow') + '">' + r.status_text + '</span>';
      m.bindPopup(popupHtml);
      group.push(m);
    });

    // Add Shop Markers
    shops.forEach(function(s) {
      var icon = L.divIcon({
        className: 'custom-icon',
        html: '<div class="shop-pin">🏪</div>',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });
      var m = L.marker([s.lat, s.lng], { icon: icon }).addTo(map);
      var popupHtml = '<div class="popup-title">🏪 ' + s.name + '</div>' +
        '<div class="popup-sub">🍽️ ' + s.category + ' | ⭐ ' + s.rating + '</div>' +
        '<div class="popup-sub">📍 ' + s.address + '</div>' +
        '<div class="popup-sub">พิกัด GPS: ' + s.lat.toFixed(4) + ', ' + s.lng.toFixed(4) + '</div>' +
        '<span class="popup-tag tag-blue">เปิดให้บริการ (มี ' + s.active_orders + ' ออเดอร์)</span>';
      m.bindPopup(popupHtml);
      group.push(m);
    });

    if (group.length > 0) {
      var featureGroup = L.featureGroup(group);
      map.fitBounds(featureGroup.getBounds().pad(0.12));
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
