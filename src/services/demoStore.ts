import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { OrderStatus, PaymentMethod, PaymentStatus } from '../types/database.types';

export type DemoOrder = {
  id: number;
  order_no: string;
  customer_id: number;
  merchant_id: number;
  rider_id: number | null;
  shop_name: string;
  shop_address: string;
  customer_name: string;
  customer_phone: string;
  status: OrderStatus;
  delivery_address: string;
  delivery_detail?: string;
  distance_km: number;
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  total_amount: number;
  gp_percent: number;
  gp_amount: number;
  merchant_payout: number;
  rider_payout: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  slip_url?: string;
  items: {
    name: string;
    quantity: number;
    price: number;
    options?: string[];
    note?: string;
  }[];
  placed_at: string;
  completed_at?: string;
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
  customer_id: number;
  customer_name: string;
  merchant_id: number;
  rating: number; // 1-5
  comment: string;
  tags: string[];
  reply?: {
    text: string;
    replied_at: string;
  };
  created_at: string;
};

const STORAGE_KEY_ORDERS = 'dumri_demo_orders_v3';
const STORAGE_KEY_ADDRESSES = 'dumri_demo_addresses_v3';
const STORAGE_KEY_WALLET = 'dumri_demo_wallet_v3';
const STORAGE_KEY_REVIEWS = 'dumri_demo_reviews_v3';

const INITIAL_REVIEWS: DemoReview[] = [
  {
    id: 1,
    order_id: 1001,
    customer_id: 7,
    customer_name: 'สมชาย รักดี',
    merchant_id: 2,
    rating: 5,
    comment: 'ไก่นุ่ม ข้าวมันหอมมาก น้ำจิ้มเต้าเจี้ยวเด็ดสุดๆ สั่งประจำตอนดึกๆ ประทับใจมากครับ ให้เยอะคุ้มราคา 50 บาท',
    tags: ['อร่อยมาก', 'คุ้มค่าคุ้มราคา', 'อาหารตรงปก'],
    reply: {
      text: 'ขอบคุณมากครับคุณสมชาย ยินดีให้บริการเสมอนะครับ ดึกแค่ไหนก็แวะมาได้ครับ 🙏✨',
      replied_at: new Date(Date.now() - 3600 * 1000).toISOString(),
    },
    created_at: new Date(Date.now() - 7200 * 1000).toISOString(),
  },
  {
    id: 2,
    order_id: 1002,
    customer_id: 8,
    customer_name: 'มาลี สดใส',
    merchant_id: 2,
    rating: 5,
    comment: 'ต้มยำแซ่บถึงใจ ซดคล่องคอมาก แพ็กเกจห่อมาดีไม่มีหกเลย ไรเดอร์ส่งไวมาก แนะนำเลยค่ะ!',
    tags: ['แพ็กเกจดีไม่หก', 'อร่อยมาก', 'ส่งไวอาหารร้อน'],
    created_at: new Date(Date.now() - 18000 * 1000).toISOString(),
  },
  {
    id: 3,
    order_id: 1003,
    customer_id: 7,
    customer_name: 'สมชาย รักดี',
    merchant_id: 2,
    rating: 4,
    comment: 'ข้าวมันไก่ทอดกรอบดีมาก เนื้อแน่น แต่น้ำจิ้มหวานไปนิดนึง โดยรวมชอบมากครับ ปริมาณเยอะจุกๆ',
    tags: ['ปริมาณเยอะ', 'คุ้มค่าคุ้มราคา'],
    reply: {
      text: 'ขอบคุณสำหรับคำติชมเรื่องรสชาติน้ำจิ้มนะครับ ทางร้านจะปรับให้กลมกล่อมยิ่งขึ้นครับผม 🙏',
      replied_at: new Date(Date.now() - 40000 * 1000).toISOString(),
    },
    created_at: new Date(Date.now() - 86400 * 1000).toISOString(),
  },
  {
    id: 4,
    order_id: 1004,
    customer_id: 8,
    customer_name: 'มาลี สดใส',
    merchant_id: 2,
    rating: 5,
    comment: 'ให้เยอะมาก คุ้มราคา อิ่มจุกๆ เลย ไก่ชิ้นหนาไม่มีตบแบน ขอบคุณร้านค้ามากค่ะ ขอให้ขายดีๆ',
    tags: ['คุ้มค่าคุ้มราคา', 'ปริมาณเยอะ', 'ไก่ชิ้นหนานุ่ม'],
    created_at: new Date(Date.now() - 172800 * 1000).toISOString(),
  },
  {
    id: 5,
    order_id: 1005,
    customer_id: 44,
    customer_name: 'Romrawin ITT',
    merchant_id: 2,
    rating: 5,
    comment: 'รสชาติติดใจ สั่งเบิ้ล 2 กล่องตลอด น้ำซุปมะนาวดองกลมกล่อมมาก ส่งไวถึงคอนโดอาหารยังร้อนฉ่า',
    tags: ['อร่อยมาก', 'ส่งไวอาหารร้อน'],
    created_at: new Date(Date.now() - 259200 * 1000).toISOString(),
  },
];

const INITIAL_ADDRESSES: DemoAddress[] = [
  {
    id: 1,
    label: 'คอนโด (บ้าน)',
    address_text: 'คอนโด ลิฟวิง อารีย์ ซอย 1, แขวงสามเสนใน, เขตพญาไท, กรุงเทพฯ 10400',
    detail: 'อาคาร A ชั้น 8 ห้อง 804 (ฝากไว้ที่ล็อบบี้ได้)',
    contact_name: 'สมชาย รักดี',
    contact_phone: '081-234-5678',
    lat: 13.7797,
    lng: 100.5447,
    is_default: true,
  },
  {
    id: 2,
    label: 'ที่ทำงาน (ออฟฟิศ)',
    address_text: 'อาคารเอสพี ทาวเวอร์ ถ.พหลโยธิน แขวงสามเสนใน เขตพญาไท กรุงเทพฯ',
    detail: 'ชั้น 12 แผนกพัฒนาธุรกิจ',
    contact_name: 'สมชาย รักดี',
    contact_phone: '081-234-5678',
    lat: 13.7845,
    lng: 100.5480,
    is_default: false,
  },
];

const INITIAL_ORDERS: DemoOrder[] = [
  {
    id: 1001,
    order_no: 'DMR-2026-001001',
    customer_id: 7,
    merchant_id: 2,
    rider_id: 3,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'สมชาย รักดี',
    customer_phone: '081-234-5678',
    status: 'delivering',
    delivery_address: 'คอนโด ลิฟวิง อารีย์ ซอย 1, สามเสนใน, พญาไท, กทม.',
    delivery_detail: 'ห้อง 804',
    distance_km: 1.2,
    subtotal: 170,
    delivery_fee: 15,
    platform_fee: 2,
    total_amount: 187,
    gp_percent: 7,
    gp_amount: 11.9,
    merchant_payout: 158.1,
    rider_payout: 15,
    payment_method: 'promptpay',
    payment_status: 'paid',
    slip_url: 'https://images.unsplash.com/photo-1554415707-9e49017aed81?q=80&w=400',
    items: [
      { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', quantity: 1, price: 80, options: ['เพิ่มหมูกรอบพิเศษ (+25฿)'] },
      { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', quantity: 1, price: 55 },
      { name: 'ชาไทยเย็น หวานมัน', quantity: 1, price: 35 },
    ],
    placed_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
  },
  {
    id: 1002,
    order_no: 'DMR-2026-001002',
    customer_id: 7,
    merchant_id: 2,
    rider_id: null,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'คุณวิภาวรรณ',
    customer_phone: '089-999-8888',
    status: 'placed',
    delivery_address: 'ซอยราชครู ถ.พหลโยธิน 5 สามเสนใน พญาไท กทม.',
    distance_km: 1.8,
    subtotal: 120,
    delivery_fee: 15,
    platform_fee: 2,
    total_amount: 137,
    gp_percent: 7,
    gp_amount: 8.4,
    merchant_payout: 111.6,
    rider_payout: 15,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ก๋วยเตี๋ยวเส้นเล็กน้ำใสหมูเด้ง', quantity: 1, price: 65 },
      { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', quantity: 1, price: 55 },
    ],
    placed_at: new Date(Date.now() - 8 * 60 * 1000).toISOString(),
  },
  {
    id: 1003,
    order_no: 'DMR-2026-001003',
    customer_id: 7,
    merchant_id: 2,
    rider_id: 3,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'สมชาย รักดี',
    customer_phone: '081-234-5678',
    status: 'delivered',
    delivery_address: 'คอนโด ลิฟวิง อารีย์ ซอย 1, สามเสนใน, พญาไท, กทม.',
    distance_km: 0.8,
    subtotal: 195,
    delivery_fee: 15,
    platform_fee: 2,
    total_amount: 212,
    gp_percent: 7,
    gp_amount: 13.65,
    merchant_payout: 181.35,
    rider_payout: 15,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', quantity: 2, price: 160 },
      { name: 'ชาไทยเย็น หวานมัน', quantity: 1, price: 35 },
    ],
    placed_at: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    completed_at: new Date(Date.now() - 2.5 * 3600 * 1000).toISOString(),
  },
  {
    id: 1004,
    order_no: 'DMR-2026-001004',
    customer_id: 9,
    merchant_id: 2,
    rider_id: 3,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'คุณชัยวัฒน์',
    customer_phone: '082-111-2222',
    status: 'delivered',
    delivery_address: 'อารีย์การ์เดน ถ.พระราม 6 กทม.',
    distance_km: 2.1,
    subtotal: 320,
    delivery_fee: 25,
    platform_fee: 5,
    total_amount: 350,
    gp_percent: 7,
    gp_amount: 22.4,
    merchant_payout: 297.6,
    rider_payout: 25,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', quantity: 3, price: 240 },
      { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', quantity: 1, price: 55 },
      { name: 'ชาไทยเย็น หวานมัน', quantity: 1, price: 25 },
    ],
    placed_at: new Date(Date.now() - 26 * 3600 * 1000).toISOString(),
    completed_at: new Date(Date.now() - 25.5 * 3600 * 1000).toISOString(),
  },
  {
    id: 1005,
    order_no: 'DMR-2026-001005',
    customer_id: 10,
    merchant_id: 2,
    rider_id: 3,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'คุณสุชาดา',
    customer_phone: '085-333-4444',
    status: 'delivered',
    delivery_address: 'ซอยสายลม ถ.พหลโยธิน 8 กทม.',
    distance_km: 2.5,
    subtotal: 450,
    delivery_fee: 25,
    platform_fee: 5,
    total_amount: 480,
    gp_percent: 7,
    gp_amount: 31.5,
    merchant_payout: 418.5,
    rider_payout: 25,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', quantity: 4, price: 320 },
      { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', quantity: 2, price: 110 },
      { name: 'ชาไทยเย็น หวานมัน', quantity: 1, price: 20 },
    ],
    placed_at: new Date(Date.now() - 50 * 3600 * 1000).toISOString(),
    completed_at: new Date(Date.now() - 49.2 * 3600 * 1000).toISOString(),
  },
];

export class DemoStore {
  private static orderListeners = new Set<OrderEventListener>();

  static subscribeOrders(listener: OrderEventListener): () => void {
    this.orderListeners.add(listener);

    let handleStorage: any = null;
    let handleCustom: any = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync' && e.newValue) {
          try {
            const data = JSON.parse(e.newValue);
            listener(data.order, data.action);
          } catch {}
        }
      };
      handleCustom = (e: any) => {
        if (e.detail?.order) {
          listener(e.detail.order, e.detail.action);
        }
      };
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_order_event' as any, handleCustom);
    }

    return () => {
      this.orderListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) window.removeEventListener('dumri_order_event' as any, handleCustom);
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
      } catch {}
    }
  }

  static async getOrders(): Promise<DemoOrder[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ORDERS);
      let orders: DemoOrder[] = raw ? JSON.parse(raw) : INITIAL_ORDERS;
      if (!raw || !Array.isArray(orders) || orders.length === 0) {
        orders = INITIAL_ORDERS;
        await AsyncStorage.setItem(STORAGE_KEY_ORDERS, JSON.stringify(INITIAL_ORDERS));
      }

      // Check if any order is from today; if not, ensure active demo orders have fresh timestamps for today
      const now = new Date();
      const hasToday = orders.some((o) => new Date(o.placed_at).toDateString() === now.toDateString());
      if (!hasToday && orders.length >= 3) {
        orders[0].placed_at = new Date(Date.now() - 25 * 60 * 1000).toISOString();
        orders[1].placed_at = new Date(Date.now() - 45 * 60 * 1000).toISOString();
        orders[2].placed_at = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
        if (orders[2].status === 'delivered') {
          orders[2].completed_at = new Date(Date.now() - 1.5 * 3600 * 1000).toISOString();
        }
        await this.saveOrders(orders);
      }

      return orders;
    } catch {
      return INITIAL_ORDERS;
    }
  }

  static async saveOrders(orders: DemoOrder[]): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEY_ORDERS, JSON.stringify(orders));
    } catch (e) {
      console.warn('Error saving demo orders:', e);
    }
  }

  static async addOrder(newOrder: Omit<DemoOrder, 'id' | 'order_no'>): Promise<DemoOrder> {
    const orders = await this.getOrders();
    const id = Date.now() % 100000;
    const order_no = `DMR-2026-${String(id).padStart(6, '0')}`;
    const fullOrder: DemoOrder = {
      ...newOrder,
      id,
      order_no,
    };
    const updated = [fullOrder, ...orders];
    await this.saveOrders(updated);
    this.notifyOrderChange(fullOrder, 'created');
    return fullOrder;
  }

  static async updateOrderStatus(
    orderId: number,
    status: OrderStatus,
    patch?: Partial<DemoOrder>
  ): Promise<DemoOrder | null> {
    const orders = await this.getOrders();
    const idx = orders.findIndex((o) => o.id === orderId);
    if (idx === -1) return null;

    const previousStatus = orders[idx].status;
    orders[idx] = {
      ...orders[idx],
      status,
      ...patch,
      ...(status === 'delivered' ? { completed_at: new Date().toISOString() } : {}),
    };
    await this.saveOrders(orders);
    this.notifyOrderChange(orders[idx], 'status_changed');

    // Automatically deposit delivery payout to rider wallet & merchant payout to merchant wallet when delivered
    if (status === 'delivered' && previousStatus !== 'delivered') {
      const riderId = orders[idx].rider_id;
      const payout = orders[idx].rider_payout || 0;
      if (riderId && payout > 0) {
        await this.addRiderEarnings(payout, riderId);
      }

      const merchantId = orders[idx].merchant_id;
      const merchantPayout = orders[idx].merchant_payout || 0;
      if (merchantId && merchantPayout > 0) {
        const key = `dumri_merchant_wallet_v1_${merchantId}`;
        const raw = await AsyncStorage.getItem(key);
        const cur = raw !== null ? Number(raw) : 3450;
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
      await AsyncStorage.setItem(STORAGE_KEY_ADDRESSES, JSON.stringify(INITIAL_ADDRESSES));
      return INITIAL_ADDRESSES;
    } catch {
      return INITIAL_ADDRESSES;
    }
  }

  static async addAddress(
    addr: Omit<DemoAddress, 'id' | 'is_default'> & { is_default?: boolean }
  ): Promise<DemoAddress> {
    const list = await this.getAddresses();
    const id = Date.now() % 10000;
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
      const key = riderId ? `${STORAGE_KEY_WALLET}_${riderId}` : STORAGE_KEY_WALLET;
      const raw = await AsyncStorage.getItem(key);
      if (raw !== null) return Number(raw);
      // Default to 0 for any custom or new rider
      return 0;
    } catch {
      return 0;
    }
  }

  static async addRiderEarnings(amount: number, riderId?: number): Promise<number> {
    const key = riderId ? `${STORAGE_KEY_WALLET}_${riderId}` : STORAGE_KEY_WALLET;
    const current = await this.getRiderWalletBalance(riderId);
    const updated = current + amount;
    await AsyncStorage.setItem(key, String(updated));
    return updated;
  }

  static async withdrawRiderWallet(amount: number, riderId?: number): Promise<number> {
    const key = riderId ? `${STORAGE_KEY_WALLET}_${riderId}` : STORAGE_KEY_WALLET;
    const current = await this.getRiderWalletBalance(riderId);
    const updated = Math.max(0, current - amount);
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
    const newReview: DemoReview = {
      ...review,
      id: Date.now() % 100000,
      created_at: new Date().toISOString(),
    };
    const updated = [newReview, ...list];
    await AsyncStorage.setItem(STORAGE_KEY_REVIEWS, JSON.stringify(updated));
    return newReview;
  }

  static async clearAllData(): Promise<void> {
    await AsyncStorage.setItem(STORAGE_KEY_ORDERS, JSON.stringify([]));
    await AsyncStorage.setItem(STORAGE_KEY_REVIEWS, JSON.stringify([]));
    await AsyncStorage.setItem(STORAGE_KEY_WALLET, '0');
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('dumri_cross_tab_sync', JSON.stringify({ action: 'reset', timestamp: Date.now() }));
        window.dispatchEvent(new CustomEvent('dumri_order_event', { detail: { action: 'reset' } }));
      } catch {}
    }
    this.orderListeners.forEach((fn) => {
      try {
        fn({} as any, 'status_changed');
      } catch {}
    });
  }

  static async runFullSimulation(): Promise<{ order: DemoOrder; review: DemoReview }> {
    // 1. Reset all data to clean slate (0 data)
    await this.clearAllData();

    // 2. Customer places order:
    // 1x บะหมี่ต้มยำหมูกรอบพิเศษ (80฿), 1x เกี๊ยวหมูทอดกรอบ (55฿), 1x ชาไทยเย็น (35฿)
    // Distance: 2.2 km -> Delivery fee: 20฿ (Tier 2.0-2.9 km = 20฿)
    // Subtotal: 170฿ -> Platform fee: 2฿ (< 200฿ = 2฿)
    // Total: 192฿
    // GP 7%: 11.90฿ -> Merchant payout: 158.10฿
    // Rider payout: 20฿ (100% of delivery fee)
    const newOrder = await this.addOrder({
      customer_id: 7,
      merchant_id: 2,
      rider_id: null,
      shop_name: 'Khao Man Gai Midnight',
      shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
      customer_name: 'สมชาย รักดี',
      customer_phone: '081-234-5678',
      status: 'placed',
      delivery_address: 'คอนโด ลิฟวิง อารีย์ ซอย 1, แขวงสามเสนใน, พญาไท, กรุงเทพฯ 10400',
      delivery_detail: 'อาคาร A ชั้น 8 ห้อง 804',
      distance_km: 2.2,
      subtotal: 170,
      delivery_fee: 20,
      platform_fee: 2,
      total_amount: 192,
      gp_percent: 7,
      gp_amount: 11.9,
      merchant_payout: 158.1,
      rider_payout: 20,
      payment_method: 'promptpay',
      payment_status: 'paid',
      items: [
        { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', quantity: 1, price: 80, options: ['เพิ่มหมูกรอบพิเศษ (+25฿)'] },
        { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', quantity: 1, price: 55 },
        { name: 'ชาไทยเย็น หวานมัน', quantity: 1, price: 35 },
      ],
      placed_at: new Date().toISOString(),
    });

    // 3. Merchant receives & accepts order, starts cooking
    await this.updateOrderStatus(newOrder.id, 'preparing');

    // 4. Merchant finishes cooking, marks ready for pickup
    await this.updateOrderStatus(newOrder.id, 'ready_for_pickup');

    // 5. Rider receives job, accepts
    await this.updateOrderStatus(newOrder.id, 'rider_assigned', { rider_id: 3 });

    // 6. Rider picks up from shop, delivers
    await this.updateOrderStatus(newOrder.id, 'delivering');

    // 7. Rider delivers successfully, gets 100% of delivery fee into wallet automatically
    const completed = await this.updateOrderStatus(newOrder.id, 'delivered');

    // 8. Customer reviews
    const review = await this.submitReview({
      order_id: newOrder.id,
      customer_id: 7,
      customer_name: 'สมชาย รักดี',
      merchant_id: 2,
      rating: 5,
      comment: 'อาหารอร่อยมาก ร้อนๆ เลย เกี๊ยวทอดกรอบสุดๆ ไรเดอร์ส่งไวมากครับ ประทับใจ!',
      tags: ['อร่อยมาก', 'ส่งไวอาหารร้อน', 'อาหารตรงปก'],
    });

    return { order: completed || newOrder, review };
  }
}
