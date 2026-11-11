import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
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

const STORAGE_KEY_ORDERS = 'dumri_demo_orders_v4';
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
    rider_id: 1,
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
    placed_at: '2026-11-11T11:20:00.000Z',
    completed_at: '2026-11-11T11:45:00.000Z',
  },
  {
    id: 1004,
    order_no: 'DMR-2026-001004',
    customer_id: 9,
    merchant_id: 3,
    rider_id: 2,
    shop_name: 'ส้มตำแซ่บเวอร์ สาขา มมส',
    shop_address: 'ถนนหน้าป้าย มมส ใหม่ ต.ขามเรียง อ.กันทรวิชัย',
    customer_name: 'คุณชัยวัฒน์',
    customer_phone: '082-111-2222',
    status: 'delivered',
    delivery_address: 'หอพักซิตี้ปาร์ค ถ.มหาชัยโคกศรี มหาสารคาม',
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
      { name: 'ส้มตำปูปลาร้าแซ่บนัว', quantity: 2, price: 140 },
      { name: 'ไก่ย่างสมุนไพรเขาสวนกวาง', quantity: 1, price: 120 },
      { name: 'ข้าวเหนียวเขี้ยวงู', quantity: 3, price: 60 },
    ],
    placed_at: '2026-11-11T10:05:00.000Z',
    completed_at: '2026-11-11T10:30:00.000Z',
  },
  {
    id: 1005,
    order_no: 'DMR-2026-001005',
    customer_id: 10,
    merchant_id: 4,
    rider_id: 3,
    shop_name: 'ชานมไข่มุกเสือพ่นไฟ',
    shop_address: 'อาคารเอสพี ทาวเวอร์ แขวงสามเสนใน พญาไท',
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
      { name: 'ชานมไต้หวันพ่นไฟ บราวน์ชูการ์', quantity: 3, price: 270 },
      { name: 'ชาเขียวมัทฉะลาเต้เย็น', quantity: 2, price: 180 },
    ],
    placed_at: '2026-11-10T17:40:00.000Z',
    completed_at: '2026-11-10T18:15:00.000Z',
  },
  {
    id: 1006,
    order_no: 'DMR-2026-001006',
    customer_id: 11,
    merchant_id: 5,
    rider_id: 4,
    shop_name: 'ครัวคุณต้อย อาหารตามสั่ง',
    shop_address: 'ซอยพหลโยธิน 7 แขวงพญาไท กทม.',
    customer_name: 'คุณอนันต์',
    customer_phone: '086-444-5555',
    status: 'delivered',
    delivery_address: 'พหลโยธินเพลส ซอยพหลโยธิน 8 กทม.',
    distance_km: 1.5,
    subtotal: 280,
    delivery_fee: 20,
    platform_fee: 5,
    total_amount: 305,
    gp_percent: 7,
    gp_amount: 19.6,
    merchant_payout: 260.4,
    rider_payout: 20,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'กะเพราหมูกรอบไข่ดาวคู่', quantity: 2, price: 180 },
      { name: 'ต้มยำกุ้งน้ำข้นชามใหญ่', quantity: 1, price: 100 },
    ],
    placed_at: '2026-11-10T11:25:00.000Z',
    completed_at: '2026-11-10T12:00:00.000Z',
  },
  {
    id: 1007,
    order_no: 'DMR-2026-001007',
    customer_id: 12,
    merchant_id: 6,
    rider_id: 5,
    shop_name: 'ข้าวหมูกรอบนายฮุย',
    shop_address: 'ถนนราชดำเนิน แขวงบวรนิเวศ พระนคร',
    customer_name: 'คุณพิมพ์ใจ',
    customer_phone: '087-555-6666',
    status: 'delivered',
    delivery_address: 'ซอยอารีย์สัมพันธ์ 1 แขวงสามเสนใน กทม.',
    distance_km: 3.2,
    subtotal: 560,
    delivery_fee: 30,
    platform_fee: 7,
    total_amount: 597,
    gp_percent: 7,
    gp_amount: 39.2,
    merchant_payout: 520.8,
    rider_payout: 30,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวหมูกรอบกุนเชียงจัมโบ้', quantity: 4, price: 440 },
      { name: 'ซุปกระดูกหมูตุ๋นยาจีน', quantity: 2, price: 120 },
    ],
    placed_at: '2026-11-09T17:00:00.000Z',
    completed_at: '2026-11-09T17:30:00.000Z',
  },
  {
    id: 1008,
    order_no: 'DMR-2026-001008',
    customer_id: 13,
    merchant_id: 7,
    rider_id: 6,
    shop_name: 'เตี๋ยวเรืออยุธยารสเด็ด',
    shop_address: 'ซอยอารีย์ 1 แขวงสามเสนใน พญาไท',
    customer_name: 'คุณภาณุพงศ์',
    customer_phone: '088-666-7777',
    status: 'delivered',
    delivery_address: 'อาคารโนเบิลรีเฟล็กซ์ พญาไท กทม.',
    distance_km: 1.1,
    subtotal: 240,
    delivery_fee: 15,
    platform_fee: 5,
    total_amount: 260,
    gp_percent: 7,
    gp_amount: 16.8,
    merchant_payout: 223.2,
    rider_payout: 15,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ก๋วยเตี๋ยวเรือเนื้อริบอายน้ำตก', quantity: 3, price: 210 },
      { name: 'กากหมูเจียวโบราณ', quantity: 1, price: 30 },
    ],
    placed_at: '2026-11-08T11:20:00.000Z',
    completed_at: '2026-11-08T11:50:00.000Z',
  },
  {
    id: 1009,
    order_no: 'DMR-2026-001009',
    customer_id: 14,
    merchant_id: 2,
    rider_id: 1,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'คุณกัญญารัตน์',
    customer_phone: '089-777-8888',
    status: 'delivered',
    delivery_address: 'คอนโดเซ็นทริค อารีย์ สเตชั่น กทม.',
    distance_km: 2.8,
    subtotal: 620,
    delivery_fee: 30,
    platform_fee: 7,
    total_amount: 657,
    gp_percent: 7,
    gp_amount: 43.4,
    merchant_payout: 576.6,
    rider_payout: 30,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวมันไก่ผสมรวมไก่ตอน+ไก่ทอด', quantity: 5, price: 500 },
      { name: 'ซุปมะนาวดองโครงไก่', quantity: 2, price: 120 },
    ],
    placed_at: '2026-10-31T11:40:00.000Z',
    completed_at: '2026-10-31T12:10:00.000Z',
  },
  {
    id: 1010,
    order_no: 'DMR-2026-001010',
    customer_id: 15,
    merchant_id: 3,
    rider_id: 2,
    shop_name: 'ส้มตำแซ่บเวอร์ สาขา มมส',
    shop_address: 'ถนนหน้าป้าย มมส ใหม่ ต.ขามเรียง',
    customer_name: 'คุณธวัชชัย',
    customer_phone: '080-888-9999',
    status: 'delivered',
    delivery_address: 'หอพักวรรณภา ใกล้ ม.มหาสารคาม',
    distance_km: 1.9,
    subtotal: 380,
    delivery_fee: 20,
    platform_fee: 5,
    total_amount: 405,
    gp_percent: 7,
    gp_amount: 26.6,
    merchant_payout: 353.4,
    rider_payout: 20,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ตำข้าวโพดไข่เค็ม', quantity: 2, price: 160 },
      { name: 'คอหมูย่างน้ำผึ้งแท้', quantity: 1, price: 140 },
      { name: 'ต้มแซ่บกระดูกอ่อน', quantity: 1, price: 80 },
    ],
    placed_at: '2026-10-20T18:10:00.000Z',
    completed_at: '2026-10-20T18:40:00.000Z',
  },
  {
    id: 1011,
    order_no: 'DMR-2026-001011',
    customer_id: 16,
    merchant_id: 5,
    rider_id: 3,
    shop_name: 'ครัวคุณต้อย อาหารตามสั่ง',
    shop_address: 'ซอยพหลโยธิน 7 แขวงพญาไท กทม.',
    customer_name: 'คุณวรัญญา',
    customer_phone: '081-999-0000',
    status: 'delivered',
    delivery_address: 'อาคารชินวัตรทาวเวอร์ 2 ถ.พหลโยธิน กทม.',
    distance_km: 2.2,
    subtotal: 490,
    delivery_fee: 25,
    platform_fee: 5,
    total_amount: 520,
    gp_percent: 7,
    gp_amount: 34.3,
    merchant_payout: 455.7,
    rider_payout: 25,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวผัดต้มยำกุ้งแม่น้ำ', quantity: 3, price: 330 },
      { name: 'แกงส้มชะอมกุ้งสด', quantity: 1, price: 160 },
    ],
    placed_at: '2026-10-12T11:00:00.000Z',
    completed_at: '2026-10-12T11:30:00.000Z',
  },
  {
    id: 1012,
    order_no: 'DMR-2026-001012',
    customer_id: 17,
    merchant_id: 4,
    rider_id: 4,
    shop_name: 'ชานมไข่มุกเสือพ่นไฟ',
    shop_address: 'อาคารเอสพี ทาวเวอร์ แขวงสามเสนใน พญาไท',
    customer_name: 'คุณณัฐนนท์',
    customer_phone: '082-000-1111',
    status: 'delivered',
    delivery_address: 'ซอยอารีย์สัมพันธ์ 5 แขวงสามเสนใน กทม.',
    distance_km: 2.9,
    subtotal: 510,
    delivery_fee: 30,
    platform_fee: 7,
    total_amount: 547,
    gp_percent: 7,
    gp_amount: 35.7,
    merchant_payout: 474.3,
    rider_payout: 30,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ชานมบราวน์ชูการ์ชีสเค้ก', quantity: 3, price: 360 },
      { name: 'ชาอู่หลงพีชเจลลี่', quantity: 1, price: 150 },
    ],
    placed_at: '2026-09-28T11:30:00.000Z',
    completed_at: '2026-09-28T12:00:00.000Z',
  },
  {
    id: 1013,
    order_no: 'DMR-2026-001013',
    customer_id: 18,
    merchant_id: 6,
    rider_id: 5,
    shop_name: 'ข้าวหมูกรอบนายฮุย',
    shop_address: 'ถนนราชดำเนิน แขวงบวรนิเวศ พระนคร',
    customer_name: 'คุณศิริพร',
    customer_phone: '083-111-2222',
    status: 'delivered',
    delivery_address: 'ซอยศาสนา ถ.พระราม 6 กทม.',
    distance_km: 1.4,
    subtotal: 260,
    delivery_fee: 15,
    platform_fee: 5,
    total_amount: 280,
    gp_percent: 7,
    gp_amount: 18.2,
    merchant_payout: 241.8,
    rider_payout: 15,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวหมูกรอบล้วนพิเศษ', quantity: 2, price: 200 },
      { name: 'น้ำกระเจี๊ยบพุทราจีน', quantity: 2, price: 60 },
    ],
    placed_at: '2026-09-14T16:50:00.000Z',
    completed_at: '2026-09-14T17:20:00.000Z',
  },
  {
    id: 1014,
    order_no: 'DMR-2026-001014',
    customer_id: 19,
    merchant_id: 7,
    rider_id: 6,
    shop_name: 'เตี๋ยวเรืออยุธยารสเด็ด',
    shop_address: 'ซอยอารีย์ 1 แขวงสามเสนใน พญาไท',
    customer_name: 'คุณศรัณย์',
    customer_phone: '084-222-3333',
    status: 'delivered',
    delivery_address: 'คอนโด ดิ เออเบิร์น พญาไท กทม.',
    distance_km: 3.5,
    subtotal: 680,
    delivery_fee: 35,
    platform_fee: 7,
    total_amount: 722,
    gp_percent: 7,
    gp_amount: 47.6,
    merchant_payout: 632.4,
    rider_payout: 35,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'หม้อไฟเตี๋ยวเรือรวมเนื้อวากิว', quantity: 1, price: 490 },
      { name: 'ลวกจิ้มลูกชิ้นเอ็นเนื้อ', quantity: 1, price: 120 },
      { name: 'แคบหมูโบราณ', quantity: 2, price: 70 },
    ],
    placed_at: '2026-08-30T11:55:00.000Z',
    completed_at: '2026-08-30T12:30:00.000Z',
  },
  {
    id: 1015,
    order_no: 'DMR-2026-001015',
    customer_id: 20,
    merchant_id: 2,
    rider_id: 1,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'คุณพงศกร',
    customer_phone: '085-333-4444',
    status: 'delivered',
    delivery_address: 'ซอยอินทามระ 4 ถ.สุทธิสารวินิจฉัย กทม.',
    distance_km: 1.8,
    subtotal: 340,
    delivery_fee: 20,
    platform_fee: 5,
    total_amount: 365,
    gp_percent: 7,
    gp_amount: 23.8,
    merchant_payout: 316.2,
    rider_payout: 20,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวมันไก่ตอนเนื้อน่องพิเศษ', quantity: 3, price: 270 },
      { name: 'ตับไก่ลวกจิ้มน้ำส้มพริกดอง', quantity: 1, price: 70 },
    ],
    placed_at: '2026-08-16T17:40:00.000Z',
    completed_at: '2026-08-16T18:10:00.000Z',
  },
  {
    id: 1016,
    order_no: 'DMR-2026-001016',
    customer_id: 21,
    merchant_id: 3,
    rider_id: 2,
    shop_name: 'ส้มตำแซ่บเวอร์ สาขา มมส',
    shop_address: 'ถนนหน้าป้าย มมส ใหม่ ต.ขามเรียง',
    customer_name: 'คุณกิตติศักดิ์',
    customer_phone: '086-444-5555',
    status: 'delivered',
    delivery_address: 'หอพักเสริมไทยคอมเพล็กซ์ มหาสารคาม',
    distance_km: 2.3,
    subtotal: 420,
    delivery_fee: 25,
    platform_fee: 5,
    total_amount: 450,
    gp_percent: 7,
    gp_amount: 29.4,
    merchant_payout: 390.6,
    rider_payout: 25,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ตำถาดแซ่บเวอร์เครื่องแน่น', quantity: 1, price: 250 },
      { name: 'หมูยอทอดพริกไทยดำ', quantity: 1, price: 120 },
      { name: 'แคบหมูไร้มัน', quantity: 1, price: 50 },
    ],
    placed_at: '2026-07-29T11:15:00.000Z',
    completed_at: '2026-07-29T11:45:00.000Z',
  },
  {
    id: 1017,
    order_no: 'DMR-2026-001017',
    customer_id: 22,
    merchant_id: 5,
    rider_id: 3,
    shop_name: 'ครัวคุณต้อย อาหารตามสั่ง',
    shop_address: 'ซอยพหลโยธิน 7 แขวงพญาไท กทม.',
    customer_name: 'คุณจิราภรณ์',
    customer_phone: '087-555-6666',
    status: 'delivered',
    delivery_address: 'อาคารพหลโยธินเพลส กทม.',
    distance_km: 2.7,
    subtotal: 590,
    delivery_fee: 30,
    platform_fee: 7,
    total_amount: 627,
    gp_percent: 7,
    gp_amount: 41.3,
    merchant_payout: 548.7,
    rider_payout: 30,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ปลากะพงทอดน้ำปลาจานใหญ่', quantity: 1, price: 380 },
      { name: 'ต้มยำโป๊ะแตกทะเลรวม', quantity: 1, price: 210 },
    ],
    placed_at: '2026-07-12T17:15:00.000Z',
    completed_at: '2026-07-12T17:50:00.000Z',
  },
  {
    id: 1018,
    order_no: 'DMR-2026-001018',
    customer_id: 23,
    merchant_id: 4,
    rider_id: 4,
    shop_name: 'ชานมไข่มุกเสือพ่นไฟ',
    shop_address: 'อาคารเอสพี ทาวเวอร์ แขวงสามเสนใน พญาไท',
    customer_name: 'คุณธิดารัตน์',
    customer_phone: '088-666-7777',
    status: 'delivered',
    delivery_address: 'ซอยสายลม 1 ถ.พหลโยธิน 8 กทม.',
    distance_km: 1.6,
    subtotal: 310,
    delivery_fee: 20,
    platform_fee: 5,
    total_amount: 335,
    gp_percent: 7,
    gp_amount: 21.7,
    merchant_payout: 288.3,
    rider_payout: 20,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ดาร์กโกโก้ลาวานมสด', quantity: 2, price: 190 },
      { name: 'ชามะนาวฮันนี่เลมอน', quantity: 1, price: 120 },
    ],
    placed_at: '2026-06-28T11:45:00.000Z',
    completed_at: '2026-06-28T12:15:00.000Z',
  },
  {
    id: 1019,
    order_no: 'DMR-2026-001019',
    customer_id: 24,
    merchant_id: 6,
    rider_id: 5,
    shop_name: 'ข้าวหมูกรอบนายฮุย',
    shop_address: 'ถนนราชดำเนิน แขวงบวรนิเวศ พระนคร',
    customer_name: 'คุณอรรถพล',
    customer_phone: '089-777-8888',
    status: 'delivered',
    delivery_address: 'ซอยอารีย์ 4 แขวงสามเสนใน กทม.',
    distance_km: 2.4,
    subtotal: 480,
    delivery_fee: 25,
    platform_fee: 5,
    total_amount: 510,
    gp_percent: 7,
    gp_amount: 33.6,
    merchant_payout: 446.4,
    rider_payout: 25,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวเฉโป (หมูกรอบ หมูดำ เป็ด)', quantity: 3, price: 390 },
      { name: 'เกี๊ยวน้ำกุ้งหมูสับ', quantity: 1, price: 90 },
    ],
    placed_at: '2026-06-14T18:00:00.000Z',
    completed_at: '2026-06-14T18:30:00.000Z',
  },
  {
    id: 1020,
    order_no: 'DMR-2026-001020',
    customer_id: 25,
    merchant_id: 7,
    rider_id: 6,
    shop_name: 'เตี๋ยวเรืออยุธยารสเด็ด',
    shop_address: 'ซอยอารีย์ 1 แขวงสามเสนใน พญาไท',
    customer_name: 'คุณสุรชัย',
    customer_phone: '080-888-9999',
    status: 'delivered',
    delivery_address: 'ซอยเสนารวม ถ.พหลโยธิน 11 กทม.',
    distance_km: 3.1,
    subtotal: 550,
    delivery_fee: 30,
    platform_fee: 7,
    total_amount: 587,
    gp_percent: 7,
    gp_amount: 38.5,
    merchant_payout: 511.5,
    rider_payout: 30,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'บะหมี่เป๊าะเรือแห้งต้มยำ', quantity: 4, price: 360 },
      { name: 'ลูกชิ้นปิ้งน้ำจิ้มมะขาม', quantity: 2, price: 140 },
      { name: 'น้ำเก๊กฮวยโบราณ', quantity: 1, price: 50 },
    ],
    placed_at: '2026-05-27T11:25:00.000Z',
    completed_at: '2026-05-27T12:00:00.000Z',
  },
  {
    id: 1021,
    order_no: 'DMR-2026-001021',
    customer_id: 26,
    merchant_id: 2,
    rider_id: 1,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'คุณดารินทร์',
    customer_phone: '081-999-0000',
    status: 'delivered',
    delivery_address: 'คอนโด โนเบิล รีวอลฟ์ อารีย์ กทม.',
    distance_km: 1.3,
    subtotal: 290,
    delivery_fee: 15,
    platform_fee: 5,
    total_amount: 310,
    gp_percent: 7,
    gp_amount: 20.3,
    merchant_payout: 269.7,
    rider_payout: 15,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวมันไก่ต้มพิเศษเนื้อสะโพก', quantity: 2, price: 200 },
      { name: 'ซุปเยื่อไผ่ตุ๋นยาจีน', quantity: 1, price: 90 },
    ],
    placed_at: '2026-05-15T16:45:00.000Z',
    completed_at: '2026-05-15T17:15:00.000Z',
  },
  {
    id: 1022,
    order_no: 'DMR-2026-001022',
    customer_id: 27,
    merchant_id: 3,
    rider_id: 2,
    shop_name: 'ส้มตำแซ่บเวอร์ สาขา มมส',
    shop_address: 'ถนนหน้าป้าย มมส ใหม่ ต.ขามเรียง',
    customer_name: 'คุณพัชราภา',
    customer_phone: '082-000-1111',
    status: 'delivered',
    delivery_address: 'หอพักสุขสมบูรณ์ มหาสารคาม',
    distance_km: 2.0,
    subtotal: 410,
    delivery_fee: 20,
    platform_fee: 5,
    total_amount: 435,
    gp_percent: 7,
    gp_amount: 28.7,
    merchant_payout: 381.3,
    rider_payout: 20,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ตำหลวงพระบางกะปิหอม', quantity: 2, price: 160 },
      { name: 'ไส้กรอกอีสานย่างเตาถ่าน', quantity: 2, price: 160 },
      { name: 'แคบหมูโบราณ', quantity: 1, price: 90 },
    ],
    placed_at: '2026-04-26T11:50:00.000Z',
    completed_at: '2026-04-26T12:20:00.000Z',
  },
  {
    id: 1023,
    order_no: 'DMR-2026-001023',
    customer_id: 28,
    merchant_id: 5,
    rider_id: 3,
    shop_name: 'ครัวคุณต้อย อาหารตามสั่ง',
    shop_address: 'ซอยพหลโยธิน 7 แขวงพญาไท กทม.',
    customer_name: 'คุณวีรยุทธ',
    customer_phone: '083-111-2222',
    status: 'delivered',
    delivery_address: 'อาคารเอสเอ็มทาวเวอร์ สนามเป้า กทม.',
    distance_km: 3.4,
    subtotal: 640,
    delivery_fee: 35,
    platform_fee: 7,
    total_amount: 682,
    gp_percent: 7,
    gp_amount: 44.8,
    merchant_payout: 595.2,
    rider_payout: 35,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'กุ้งแม่น้ำทอดกระเทียมพริกไทย', quantity: 1, price: 420 },
      { name: 'แกงจืดเต้าหู้หมูสับสาหร่าย', quantity: 1, price: 120 },
      { name: 'ข้าวหอมมะลิ', quantity: 4, price: 100 },
    ],
    placed_at: '2026-04-10T17:20:00.000Z',
    completed_at: '2026-04-10T18:00:00.000Z',
  },
  {
    id: 1024,
    order_no: 'DMR-2026-001024',
    customer_id: 29,
    merchant_id: 4,
    rider_id: 4,
    shop_name: 'ชานมไข่มุกเสือพ่นไฟ',
    shop_address: 'อาคารเอสพี ทาวเวอร์ แขวงสามเสนใน พญาไท',
    customer_name: 'คุณลลิตา',
    customer_phone: '084-222-3333',
    status: 'delivered',
    delivery_address: 'ซอยราชครู ถ.พหลโยธิน 5 กทม.',
    distance_km: 1.7,
    subtotal: 360,
    delivery_fee: 20,
    platform_fee: 5,
    total_amount: 385,
    gp_percent: 7,
    gp_amount: 25.2,
    merchant_payout: 334.8,
    rider_payout: 20,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ชานมเอิร์ลเกรย์พ่นไฟ', quantity: 2, price: 240 },
      { name: 'ชามะลิชีสครีมโฟม', quantity: 1, price: 120 },
    ],
    placed_at: '2026-03-27T11:10:00.000Z',
    completed_at: '2026-03-27T11:40:00.000Z',
  },
  {
    id: 1025,
    order_no: 'DMR-2026-001025',
    customer_id: 30,
    merchant_id: 6,
    rider_id: 5,
    shop_name: 'ข้าวหมูกรอบนายฮุย',
    shop_address: 'ถนนราชดำเนิน แขวงบวรนิเวศ พระนคร',
    customer_name: 'คุณวชิรวิทย์',
    customer_phone: '085-333-4444',
    status: 'delivered',
    delivery_address: 'ซอยอารีย์ 5 ใกล้ รร.สวนบัว กทม.',
    distance_km: 2.6,
    subtotal: 500,
    delivery_fee: 25,
    platform_fee: 7,
    total_amount: 532,
    gp_percent: 7,
    gp_amount: 35.0,
    merchant_payout: 465.0,
    rider_payout: 25,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวหมูแดงหมูกรอบพรีเมียม', quantity: 4, price: 440 },
      { name: 'ซุปเยื่อไผ่กระดูกหมู', quantity: 1, price: 60 },
    ],
    placed_at: '2026-03-12T17:10:00.000Z',
    completed_at: '2026-03-12T17:45:00.000Z',
  },
  {
    id: 1026,
    order_no: 'DMR-2026-001026',
    customer_id: 31,
    merchant_id: 7,
    rider_id: 6,
    shop_name: 'เตี๋ยวเรืออยุธยารสเด็ด',
    shop_address: 'ซอยอารีย์ 1 แขวงสามเสนใน พญาไท',
    customer_name: 'คุณอัญชลี',
    customer_phone: '086-444-5555',
    status: 'delivered',
    delivery_address: 'ซอยศาสนา 1 ถ.พระราม 6 กทม.',
    distance_km: 2.3,
    subtotal: 440,
    delivery_fee: 25,
    platform_fee: 5,
    total_amount: 470,
    gp_percent: 7,
    gp_amount: 30.8,
    merchant_payout: 409.2,
    rider_payout: 25,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'เกาเหลาหม้อไฟหมูคุโรบูตะ', quantity: 1, price: 320 },
      { name: 'กากหมูเจียวโบราณ', quantity: 2, price: 60 },
      { name: 'ข้าวสวยหอมมะลิ', quantity: 3, price: 60 },
    ],
    placed_at: '2026-02-25T11:40:00.000Z',
    completed_at: '2026-02-25T12:10:00.000Z',
  },
  {
    id: 1027,
    order_no: 'DMR-2026-001027',
    customer_id: 32,
    merchant_id: 2,
    rider_id: 1,
    shop_name: 'Khao Man Gai Midnight',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: 'คุณกมลวรรณ',
    customer_phone: '087-555-6666',
    status: 'delivered',
    delivery_address: 'ซอยอารีย์สัมพันธ์ 2 กทม.',
    distance_km: 1.2,
    subtotal: 270,
    delivery_fee: 15,
    platform_fee: 5,
    total_amount: 290,
    gp_percent: 7,
    gp_amount: 18.9,
    merchant_payout: 251.1,
    rider_payout: 15,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวมันไก่ทอดกรอบซอสน้ำจิ้มแจ่ว', quantity: 2, price: 180 },
      { name: 'ซุปสาหร่ายเต้าหู้ไข่', quantity: 1, price: 90 },
    ],
    placed_at: '2026-02-11T17:50:00.000Z',
    completed_at: '2026-02-11T18:20:00.000Z',
  },
  {
    id: 1028,
    order_no: 'DMR-2026-001028',
    customer_id: 33,
    merchant_id: 3,
    rider_id: 2,
    shop_name: 'ส้มตำแซ่บเวอร์ สาขา มมส',
    shop_address: 'ถนนหน้าป้าย มมส ใหม่ ต.ขามเรียง',
    customer_name: 'คุณเฉลิมชัย',
    customer_phone: '088-666-7777',
    status: 'delivered',
    delivery_address: 'คอนโดกัลปพฤกษ์ มหาสารคาม',
    distance_km: 3.0,
    subtotal: 530,
    delivery_fee: 30,
    platform_fee: 7,
    total_amount: 567,
    gp_percent: 7,
    gp_amount: 37.1,
    merchant_payout: 492.9,
    rider_payout: 30,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ตำป่าหมูยอปลาร้าเข้มข้น', quantity: 2, price: 200 },
      { name: 'ลาบเป็ดอุดรหนังกรอบ', quantity: 1, price: 180 },
      { name: 'ต้มแซ่บกระดูกอ่อนหม้อไฟ', quantity: 1, price: 150 },
    ],
    placed_at: '2026-01-28T11:20:00.000Z',
    completed_at: '2026-01-28T12:00:00.000Z',
  },
  {
    id: 1029,
    order_no: 'DMR-2026-001029',
    customer_id: 34,
    merchant_id: 5,
    rider_id: 3,
    shop_name: 'ครัวคุณต้อย อาหารตามสั่ง',
    shop_address: 'ซอยพหลโยธิน 7 แขวงพญาไท กทม.',
    customer_name: 'คุณจิรเดช',
    customer_phone: '089-777-8888',
    status: 'delivered',
    delivery_address: 'อาคารชินวัตร 1 ถ.พหลโยธิน กทม.',
    distance_km: 1.8,
    subtotal: 350,
    delivery_fee: 20,
    platform_fee: 5,
    total_amount: 375,
    gp_percent: 7,
    gp_amount: 24.5,
    merchant_payout: 325.5,
    rider_payout: 20,
    payment_method: 'promptpay',
    payment_status: 'paid',
    items: [
      { name: 'ข้าวราดกะเพราทะเลรวมไข่ดาว', quantity: 2, price: 220 },
      { name: 'ต้มข่าไก่กะทิสด', quantity: 1, price: 130 },
    ],
    placed_at: '2026-01-14T17:00:00.000Z',
    completed_at: '2026-01-14T17:30:00.000Z',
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
      if (!raw || !Array.isArray(orders) || orders.length < INITIAL_ORDERS.length) {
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

      // Sync any orders from Supabase cloud database
      try {
        const { data: dbOrders } = await supabase.from('orders').select('*').order('placed_at', { ascending: false });
        if (dbOrders && dbOrders.length > 0) {
          const localMap = new Map(orders.map((o) => [o.id, o]));
          let hasChange = false;
          dbOrders.forEach((dbo: any) => {
            if (!localMap.has(dbo.id)) {
              hasChange = true;
              orders.unshift({
                id: dbo.id,
                order_no: dbo.order_no || `DMR-2026-${dbo.id}`,
                customer_id: dbo.customer_id,
                merchant_id: dbo.merchant_id,
                rider_id: dbo.rider_id,
                shop_name: dbo.pickup_address || 'ร้านอาหารพาร์ทเนอร์',
                shop_address: dbo.pickup_address || 'ที่อยู่ร้านค้า',
                customer_name: dbo.drop_detail || 'ลูกค้า Dumri',
                customer_phone: dbo.contact_phone || '-',
                status: dbo.status,
                delivery_address: dbo.drop_address || 'ที่อยู่จัดส่งลูกค้า',
                distance_km: Number(dbo.distance_km) || 1.5,
                subtotal: Number(dbo.subtotal) || 0,
                delivery_fee: Number(dbo.delivery_fee) || 15,
                platform_fee: Number(dbo.platform_fee) || 2,
                total_amount: Number(dbo.total_amount) || 0,
                gp_percent: Number(dbo.gp_percent) || 7,
                gp_amount: Number(dbo.gp_amount) || 0,
                merchant_payout: Number(dbo.merchant_payout) || 0,
                rider_payout: Number(dbo.rider_payout) || 15,
                payment_method: dbo.payment_method || 'promptpay',
                payment_status: dbo.payment_status || 'paid',
                items: [],
                placed_at: dbo.placed_at || new Date().toISOString(),
                completed_at: dbo.delivered_at || null,
              });
            } else {
              const local = localMap.get(dbo.id)!;
              if (local.status !== dbo.status) {
                local.status = dbo.status;
                if (dbo.delivered_at) local.completed_at = dbo.delivered_at;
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

    // Sync order creation to Supabase Cloud Database
    try {
      supabase
        .from('orders')
        .insert({
          id,
          order_no,
          customer_id: fullOrder.customer_id || 7,
          merchant_id: fullOrder.merchant_id || 2,
          rider_id: fullOrder.rider_id || null,
          status: fullOrder.status || 'placed',
          pickup_lat: 16.1914,
          pickup_lng: 103.2893,
          pickup_address: fullOrder.shop_address || 'ที่อยู่ร้านค้า',
          drop_lat: 16.195,
          drop_lng: 103.292,
          drop_address: fullOrder.delivery_address || 'ที่อยู่จัดส่งลูกค้า',
          distance_km: fullOrder.distance_km || 1.5,
          pricing_version: 1,
          delivery_fee: fullOrder.delivery_fee || 15,
          subtotal: fullOrder.subtotal || 0,
          platform_fee: fullOrder.platform_fee || 2,
          total_amount: fullOrder.total_amount || 0,
          gp_percent: fullOrder.gp_percent || 7,
          gp_amount: fullOrder.gp_amount || 0,
          merchant_payout: fullOrder.merchant_payout || 0,
          rider_payout: fullOrder.rider_payout || 15,
          payment_method: fullOrder.payment_method || 'promptpay',
          payment_status: fullOrder.payment_status || 'paid',
          placed_at: fullOrder.placed_at || new Date().toISOString(),
          payment_plan: 'full',
          gp_excluded: false,
        })
        .then(({ error }: any) => {
          if (error) console.warn('Supabase order insert sync note:', error.message);
        });
    } catch (e) {
      console.warn('Supabase cloud insert error:', e);
    }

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

    // Sync order update to Supabase Cloud Database
    try {
      const updatePayload: any = {
        status,
        ...(status === 'delivered' ? { delivered_at: new Date().toISOString() } : {}),
      };
      if (patch?.payment_status) updatePayload.payment_status = patch.payment_status;
      if (patch?.rider_id) updatePayload.rider_id = patch.rider_id;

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
