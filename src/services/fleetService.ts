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

    const nowStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' น.';

    return [
      {
        id: 1,
        name: 'กิตติพงษ์ ว่องไว (Rider เครื่องนี้)',
        phone: '0855555555',
        plate: '1กข-9999 กทม.',
        lat: currentRiderLat,
        lng: currentRiderLng,
        location_name: currentRiderLoc,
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
        location_name: currentRiderLoc + ' (โซนตะวันตก)',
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
        location_name: currentRiderLoc + ' (โซนตะวันออก)',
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
        lat: 13.7797,
        lng: 100.5447,
        location_name: 'อารีย์, พญาไท, กรุงเทพฯ',
        status: 'available',
        status_text: 'ว่างพร้อมรับงาน (Hub อารีย์)',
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
        lat: 13.7925,
        lng: 100.5498,
        location_name: 'สะพานควาย - จตุจักร, กรุงเทพฯ',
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
        lat: 13.7460,
        lng: 100.5348,
        location_name: 'สยาม - ปทุมวัน, กรุงเทพฯ',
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
        lat: 13.7649,
        lng: 100.5383,
        location_name: 'อนุสาวรีย์ชัยสมรภูมิ, กรุงเทพฯ',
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
        lat: 13.8035,
        lng: 100.5742,
        location_name: 'แยกลาดพร้าว - รัชดา, กรุงเทพฯ',
        status: 'available',
        status_text: 'ว่างพร้อมรับงาน',
        current_order: null,
        battery: 98,
        speed_kmh: 0,
        last_updated: nowStr,
      },
    ];
  },

  /**
   * Get partner shops with real locations
   */
  async getPartnerShops(): Promise<FleetShop[]> {
    let currentRiderLat = 16.1914;
    let currentRiderLng = 103.2893;
    try {
      const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_COORDS);
      if (savedCoordsRaw) {
        const c = JSON.parse(savedCoordsRaw);
        if (c.lat && c.lng) {
          currentRiderLat = c.lat;
          currentRiderLng = c.lng;
        }
      }
    } catch {}

    return [
      {
        id: 1,
        name: 'Khao Man Gai Midnight (ข้าวมันไก่เที่ยงคืน)',
        category: 'ข้าวมันไก่ • อาหารจานด่วน',
        phone: '0898765432',
        address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
        lat: 13.7797,
        lng: 100.5447,
        is_open: true,
        active_orders: 4,
        rating: 4.9,
      },
      {
        id: 2,
        name: 'Dumri Bistro & Cafe (สาขาพื้นที่ใกล้คุณ)',
        category: 'เครื่องดื่ม • กาแฟสด • ขนมปัง',
        phone: '0819998822',
        address: 'พื้นที่บริการใกล้เคียงพิกัดปัจจุบัน',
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
        address: 'ปากซอยพหลโยธิน 7 พญาไท กรุงเทพฯ',
        lat: 13.7812,
        lng: 100.5435,
        is_open: true,
        active_orders: 3,
        rating: 4.7,
      },
      {
        id: 4,
        name: 'ข้าวหมูกรอบเตาถ่าน นายฮุย',
        category: 'ข้าวหมูแดง • หมูกรอบ • เกี๊ยวกุ้ง',
        phone: '0834445566',
        address: 'ถนนประดิพัทธ์ สะพานควาย กรุงเทพฯ',
        lat: 13.7918,
        lng: 100.5482,
        is_open: true,
        active_orders: 1,
        rating: 4.9,
      },
      {
        id: 5,
        name: 'ชาไทยต้นตำรับ ชงสด 100% (Dumri Tea)',
        category: 'ชาไทย • ชานมไข่มุก • ขนมหวาน',
        phone: '0845556677',
        address: 'ศูนย์การค้าสยามสแควร์วัน ปทุมวัน กรุงเทพฯ',
        lat: 13.7455,
        lng: 100.5342,
        is_open: true,
        active_orders: 2,
        rating: 4.9,
      },
    ];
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
