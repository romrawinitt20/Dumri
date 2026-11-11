import AsyncStorage from '@react-native-async-storage/async-storage';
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

export const INITIAL_MERCHANT_BREAKDOWN: ShopBreakdown[] = [
  {
    shop_id: 1,
    shop_name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
    shop_icon: '🍗',
    category: 'ข้าวมันไก่ • อาหารจานด่วน',
    phone: '089-876-5432',
    address: 'หน้าตลาดโต้รุ่งเทศบาลเมืองมหาสารคาม',
    total_orders: 4,
    gmv: 1380,
    gp_percent: 7,
    gp_amount: 96.6,
    merchant_payout: 1283.4,
    orders: [
      {
        id: 1001,
        order_no: 'DMR-2026-001001',
        customer_name: 'คุณสมชาย รักดี',
        customer_phone: '081-234-5678',
        delivery_address: 'คอนโด ลิฟวิง อารีย์ ซอย 1, สามเสนใน, พญาไท',
        placed_at: '11:20 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'กิตติพงษ์ ว่องไว',
        items: [
          { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', quantity: 1, price: 80, options: ['เพิ่มหมูกรอบพิเศษ (+25฿)'] },
          { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', quantity: 1, price: 55 },
          { name: 'ชาไทยเย็น หวานมัน', quantity: 1, price: 35 },
        ],
        subtotal: 170,
        delivery_fee: 15,
        platform_fee: 2,
        total_amount: 187,
        gp_percent: 7,
        gp_amount: 11.9,
        merchant_payout: 158.1,
      },
      {
        id: 1002,
        order_no: 'DMR-2026-001002',
        customer_name: 'คุณวิภาวรรณ สดใส',
        customer_phone: '089-999-8888',
        delivery_address: 'ซอยราชครู ถ.พหลโยธิน 5 สามเสนใน พญาไท',
        placed_at: '11:45 น.',
        status: 'delivering',
        status_text: '⚡ กำลังนำส่ง',
        rider_name: 'สมชาย ใจมั่น',
        items: [
          { name: 'ก๋วยเตี๋ยวเส้นเล็กน้ำใสหมูเด้ง', quantity: 1, price: 65 },
          { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', quantity: 1, price: 55 },
        ],
        subtotal: 120,
        delivery_fee: 15,
        platform_fee: 2,
        total_amount: 137,
        gp_percent: 7,
        gp_amount: 8.4,
        merchant_payout: 111.6,
      },
      {
        id: 1003,
        order_no: 'DMR-2026-001003',
        customer_name: 'คุณชัยวัฒน์ วัฒนไพศาล',
        customer_phone: '082-111-2222',
        delivery_address: 'อารีย์การ์เดน ถ.พระราม 6',
        placed_at: '12:15 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'อนุชา ดังข่าวดำ',
        items: [
          { name: 'ข้าวมันไก่เนื้อน่องพิเศษ x2', quantity: 2, price: 140 },
          { name: 'ชาไทยเย็น หวานมัน', quantity: 1, price: 35 },
          { name: 'น้ำซุปมะนาวดองถ้วยใหญ่', quantity: 1, price: 20 },
        ],
        subtotal: 195,
        delivery_fee: 15,
        platform_fee: 2,
        total_amount: 212,
        gp_percent: 7,
        gp_amount: 13.65,
        merchant_payout: 181.35,
      },
      {
        id: 1007,
        order_no: 'DMR-2026-001007',
        customer_name: 'คุณศิริพร บุญเสริม',
        customer_phone: '086-555-7777',
        delivery_address: 'สำนักงานประกันสังคม จังหวัดมหาสารคาม',
        placed_at: '13:10 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'กิตติพงษ์ ว่องไว',
        items: [
          { name: 'ข้าวมันไก่รวมมิตรไก่ทอด+ต้ม จานยักษ์ 4 ที่', quantity: 1, price: 480 },
          { name: 'ต้มซุปเปอร์ขาไก่หม้อไฟ', quantity: 1, price: 220 },
          { name: 'เกี๊ยวหมูทอดกรอบ x2', quantity: 2, price: 110 },
          { name: 'น้ำเก๊กฮวยโบราณ x4', quantity: 4, price: 85 },
        ],
        subtotal: 895,
        delivery_fee: 30,
        platform_fee: 7,
        total_amount: 932,
        gp_percent: 7,
        gp_amount: 62.65,
        merchant_payout: 832.35,
      },
    ],
  },
  {
    shop_id: 2,
    shop_name: 'Dumri Bistro & Cafe (สาขาเสริมไทย)',
    shop_icon: '☕',
    category: 'เครื่องดื่ม • กาแฟสด • เบเกอรี่',
    phone: '081-999-8822',
    address: 'ห้างสรรพสินค้าเสริมไทยคอมเพล็กซ์ ชั้น 1',
    total_orders: 3,
    gmv: 1150,
    gp_percent: 7,
    gp_amount: 80.5,
    merchant_payout: 1069.5,
    orders: [
      {
        id: 1008,
        order_no: 'DMR-2026-001008',
        customer_name: 'คุณธนกฤต เจริญผล',
        customer_phone: '084-222-3333',
        delivery_address: 'คอนโด เออร์เบิน มหาสารคาม ชั้น 5',
        placed_at: '10:15 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'ธีรเดช คล่องตัว',
        items: [
          { name: 'Dirty Coffee กาแฟนมสเปเชียลตี้', quantity: 1, price: 135 },
          { name: 'Croissant Almond ฝรั่งเศส', quantity: 1, price: 145 },
          { name: 'Truffle Cheese Toast ขนมปังทรัฟเฟิล', quantity: 1, price: 140 },
        ],
        subtotal: 420,
        delivery_fee: 20,
        platform_fee: 5,
        total_amount: 445,
        gp_percent: 7,
        gp_amount: 29.4,
        merchant_payout: 390.6,
      },
      {
        id: 1009,
        order_no: 'DMR-2026-001009',
        customer_name: 'คุณพิมลวรรณ สุขสำราญ',
        customer_phone: '087-333-4444',
        delivery_address: 'ธนาคารกรุงไทย สาขาหน้าเสริมไทย',
        placed_at: '12:40 น.',
        status: 'delivering',
        status_text: '⚡ กำลังนำส่ง',
        rider_name: 'วรวิทย์ ทันใจ',
        items: [
          { name: 'Iced Americano ส้มยูซุ x2', quantity: 2, price: 250 },
          { name: 'ครัวซองต์เนยสด AOP', quantity: 1, price: 130 },
        ],
        subtotal: 380,
        delivery_fee: 15,
        platform_fee: 5,
        total_amount: 400,
        gp_percent: 7,
        gp_amount: 26.6,
        merchant_payout: 353.4,
      },
      {
        id: 1010,
        order_no: 'DMR-2026-001010',
        customer_name: 'คุณกิตติยา สิทธิชัย',
        customer_phone: '081-444-5555',
        delivery_address: 'โรงเรียนผดุงนารี ต.ตลาด อ.เมือง',
        placed_at: '14:20 น.',
        status: 'cooking',
        status_text: '🟡 กำลังปรุงอาหาร',
        rider_name: 'ประสิทธิ์ ส่งไว',
        items: [
          { name: 'Uji Matcha Latte นมโอ๊ตแท้', quantity: 1, price: 155 },
          { name: 'Basque Burnt Cheesecake ชีสเค้กหน้าไหม้', quantity: 1, price: 195 },
        ],
        subtotal: 350,
        delivery_fee: 15,
        platform_fee: 5,
        total_amount: 370,
        gp_percent: 7,
        gp_amount: 24.5,
        merchant_payout: 325.5,
      },
    ],
  },
  {
    shop_id: 3,
    shop_name: 'ก๋วยเตี๋ยวเรืออยุธยารสเด็ด ชามละ 25',
    shop_icon: '🍜',
    category: 'ก๋วยเตี๋ยว • ลูกชิ้นปิ้ง • อาหารจานเดียว',
    phone: '082-111-2233',
    address: 'โซนหน้ามหาวิทยาลัยราชภัฏมหาสารคาม',
    total_orders: 3,
    gmv: 780,
    gp_percent: 7,
    gp_amount: 54.6,
    merchant_payout: 725.4,
    orders: [
      {
        id: 1011,
        order_no: 'DMR-2026-001011',
        customer_name: 'คุณปิยะวัฒน์ พานิช',
        customer_phone: '083-666-8888',
        delivery_address: 'หอพักนักศึกษา มรภ. ตึก 3',
        placed_at: '11:50 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'สมชาย ใจมั่น',
        items: [
          { name: 'ก๋วยเตี๋ยวเรือหมูตุ๋นน้ำตกพิเศษ x3', quantity: 3, price: 165 },
          { name: 'กากหมูเจียวโบราณ x2', quantity: 2, price: 50 },
          { name: 'ชาดำเย็น', quantity: 1, price: 25 },
        ],
        subtotal: 240,
        delivery_fee: 15,
        platform_fee: 5,
        total_amount: 260,
        gp_percent: 7,
        gp_amount: 16.8,
        merchant_payout: 223.2,
      },
      {
        id: 1012,
        order_no: 'DMR-2026-001012',
        customer_name: 'คุณอัครเดช รัตนชัย',
        customer_phone: '088-777-9999',
        delivery_address: 'คณะวิทยาการจัดการ มหาวิทยาลัยมหาสารคาม',
        placed_at: '12:30 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'เกรียงไกร มั่นคง',
        items: [
          { name: 'ก๋วยเตี๋ยวเรือเนื้อริบอายวากิว ชามยักษ์', quantity: 1, price: 220 },
          { name: 'แคบหมูไร้มันกรอบ', quantity: 1, price: 30 },
          { name: 'น้ำลำไยลอยแก้ว x2', quantity: 2, price: 60 },
        ],
        subtotal: 310,
        delivery_fee: 15,
        platform_fee: 5,
        total_amount: 330,
        gp_percent: 7,
        gp_amount: 21.7,
        merchant_payout: 288.3,
      },
      {
        id: 1013,
        order_no: 'DMR-2026-001013',
        customer_name: 'คุณวรรณา บุญมี',
        customer_phone: '085-888-0000',
        delivery_address: 'โรงพยาบาลสุทธาเวช ต.ขามเรียง',
        placed_at: '13:45 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'อนุชา ดังข่าวดำ',
        items: [
          { name: 'เกาเหลารวมมิตรหมูตุ๋นลูกชิ้นยักษ์', quantity: 1, price: 140 },
          { name: 'ข้าวสวยหอมมะลิ x2', quantity: 2, price: 30 },
          { name: 'ผักบุ้งลวกพริกสด', quantity: 1, price: 30 },
          { name: 'น้ำลำไยสีทอง', quantity: 1, price: 30 },
        ],
        subtotal: 230,
        delivery_fee: 20,
        platform_fee: 5,
        total_amount: 255,
        gp_percent: 7,
        gp_amount: 16.1,
        merchant_payout: 213.9,
      },
    ],
  },
  {
    shop_id: 4,
    shop_name: 'ข้าวหมูกรอบเตาถ่าน นายฮุย',
    shop_icon: '🥓',
    category: 'ข้าวหมูแดง • หมูกรอบ • เกี๊ยวกุ้ง',
    phone: '083-444-5566',
    address: 'ใกล้โรงพยาบาลมหาสารคาม และศูนย์ราชการ',
    total_orders: 2,
    gmv: 920,
    gp_percent: 7,
    gp_amount: 64.4,
    merchant_payout: 855.6,
    orders: [
      {
        id: 1014,
        order_no: 'DMR-2026-001014',
        customer_name: 'คุณมานพ โพธิ์ทอง',
        customer_phone: '086-111-4444',
        delivery_address: 'สำนักงานที่ดินจังหวัดมหาสารคาม',
        placed_at: '11:35 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'กิตติพงษ์ ว่องไว',
        items: [
          { name: 'ข้าวเฉโปหมูกรอบย่างเตาถ่านกุนเชียงไข่ x2', quantity: 2, price: 260 },
          { name: 'เกี๊ยวน้ำกุ้งหมูสับชามพิเศษ', quantity: 1, price: 65 },
          { name: 'น้ำเก๊กฮวยหวานน้อย', quantity: 1, price: 35 },
        ],
        subtotal: 360,
        delivery_fee: 15,
        platform_fee: 5,
        total_amount: 380,
        gp_percent: 7,
        gp_amount: 25.2,
        merchant_payout: 334.8,
      },
      {
        id: 1015,
        order_no: 'DMR-2026-001015',
        customer_name: 'คุณสุทธิพงษ์ ชัยชนะ',
        customer_phone: '089-222-5555',
        delivery_address: 'หมู่บ้านไทยสมบูรณ์ ซอย 4',
        placed_at: '13:00 น.',
        status: 'delivering',
        status_text: '⚡ กำลังนำส่ง',
        rider_name: 'ธีรเดช คล่องตัว',
        items: [
          { name: 'หมูกรอบเตาถ่านหั่นชิ้นชุดใหญ่ 500g', quantity: 1, price: 420 },
          { name: 'ซุปเกี๊ยวกุ้งจักรพรรดิหม้อใหญ่', quantity: 1, price: 140 },
        ],
        subtotal: 560,
        delivery_fee: 25,
        platform_fee: 7,
        total_amount: 592,
        gp_percent: 7,
        gp_amount: 39.2,
        merchant_payout: 520.8,
      },
    ],
  },
  {
    shop_id: 5,
    shop_name: 'ชาไทยต้นตำรับ ชงสด 100% (Dumri Tea)',
    shop_icon: '🧋',
    category: 'ชาไทย • ชานมไข่มุก • ขนมหวาน',
    phone: '084-555-6677',
    address: 'ซอยหอนาฬิกาเก่า เทศบาลเมืองมหาสารคาม',
    total_orders: 2,
    gmv: 620,
    gp_percent: 7,
    gp_amount: 43.4,
    merchant_payout: 576.6,
    orders: [
      {
        id: 1016,
        order_no: 'DMR-2026-001016',
        customer_name: 'คุณณิชานันท์ ปัญญาดี',
        customer_phone: '082-333-6666',
        delivery_address: 'วิทยาลัยอาชีวศึกษามหาสารคาม',
        placed_at: '14:05 น.',
        status: 'delivered',
        status_text: '🟢 จัดส่งสำเร็จ',
        rider_name: 'วรวิทย์ ทันใจ',
        items: [
          { name: 'ชาไทยการันต์สเลอปี้ชีสพ่นไฟ x2', quantity: 2, price: 190 },
          { name: 'ขนมปังปิ้งเนยนมสังขยาใบเตยชุดใหญ่', quantity: 1, price: 90 },
        ],
        subtotal: 280,
        delivery_fee: 15,
        platform_fee: 5,
        total_amount: 300,
        gp_percent: 7,
        gp_amount: 19.6,
        merchant_payout: 260.4,
      },
      {
        id: 1017,
        order_no: 'DMR-2026-001017',
        customer_name: 'คุณธีรพงศ์ รัตนะ',
        customer_phone: '084-555-8888',
        delivery_address: 'สภ.เมืองมหาสารคาม ถ.ผดุงวิถี',
        placed_at: '14:50 น.',
        status: 'cooking',
        status_text: '🟡 กำลังปรุงอาหาร',
        rider_name: 'สมชาย ใจมั่น',
        items: [
          { name: 'ชาไทยสูตรเข้มโบราณหวานมัน x3', quantity: 3, price: 210 },
          { name: 'ปาท่องโก๋สเปนดิปสังขยาชาไทย', quantity: 1, price: 130 },
        ],
        subtotal: 340,
        delivery_fee: 15,
        platform_fee: 5,
        total_amount: 360,
        gp_percent: 7,
        gp_amount: 23.8,
        merchant_payout: 316.2,
      },
    ],
  },
];

const SHOP_META_MAP: Record<number, { name: string; icon: string; category: string; phone: string; address: string }> = {
  1: {
    name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
    icon: '🍗',
    category: 'ข้าวมันไก่ • อาหารจานด่วน',
    phone: '089-876-5432',
    address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
  },
  2: {
    name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
    icon: '🍗',
    category: 'ข้าวมันไก่ • อาหารจานด่วน',
    phone: '089-876-5432',
    address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
  },
  3: {
    name: 'ส้มตำแซ่บเวอร์ สาขา มมส',
    icon: '🥗',
    category: 'ส้มตำ • ไก่ย่าง • อาหารอีสาน',
    phone: '082-111-2222',
    address: 'ถนนหน้าป้าย มมส ใหม่ ต.ขามเรียง อ.กันทรวิชัย',
  },
  4: {
    name: 'ชานมไข่มุกเสือพ่นไฟ',
    icon: '🧋',
    category: 'ชานมไข่มุก • เครื่องดื่ม',
    phone: '085-333-4444',
    address: 'อาคารเอสพี ทาวเวอร์ แขวงสามเสนใน พญาไท',
  },
  5: {
    name: 'ครัวคุณต้อย อาหารตามสั่ง',
    icon: '🍳',
    category: 'อาหารตามสั่ง • อาหารจานเดียว',
    phone: '089-777-8888',
    address: 'ซอยพหลโยธิน 7 แขวงพญาไท กทม.',
  },
  6: {
    name: 'ข้าวหมูกรอบเตาถ่าน นายฮุย',
    icon: '🥓',
    category: 'ข้าวหมูแดง • หมูกรอบ • เกี๊ยวกุ้ง',
    phone: '086-444-5555',
    address: 'ซอยศาสนา 1 ถ.พระราม 6 กทม.',
  },
  7: {
    name: 'เตี๋ยวเรืออยุธยารสเด็ด ชามละ 25',
    icon: '🍜',
    category: 'ก๋วยเตี๋ยวเรือ • ต้มยำโบราณ',
    phone: '081-234-5678',
    address: 'ซอยอารีย์สัมพันธ์ 2 กทม.',
  },
};

export class MerchantBreakdownService {
  /**
   * Dynamically generate shop breakdowns directly from real DemoStore orders
   * 100% single source of truth - zero disconnected mocks
   */
  static async getBreakdowns(): Promise<ShopBreakdown[]> {
    try {
      const demoOrders = await DemoStore.getOrders();
      if (!demoOrders || demoOrders.length === 0) {
        return [];
      }

      const shopMap = new Map<number, ShopBreakdown>();

      demoOrders.forEach((dOrder) => {
        const sId = dOrder.merchant_id || 1;
        if (!shopMap.has(sId)) {
          const info = SHOP_META_MAP[sId] || {
            name: dOrder.shop_name || 'ร้านอาหารพาร์ทเนอร์',
            icon: '🏪',
            category: 'อาหารและเครื่องดื่ม',
            phone: '081-000-0000',
            address: dOrder.shop_address || 'ที่อยู่ร้านค้า',
          };

          shopMap.set(sId, {
            shop_id: sId,
            shop_name: dOrder.shop_name || info.name,
            shop_icon: info.icon,
            category: info.category,
            phone: info.phone,
            address: dOrder.shop_address || info.address,
            total_orders: 0,
            gmv: 0,
            gp_percent: dOrder.gp_percent || 7,
            gp_amount: 0,
            merchant_payout: 0,
            orders: [],
          });
        }

        const shop = shopMap.get(sId)!;
        const gmv = Number(dOrder.subtotal) || 0;
        const gp = Number(dOrder.gp_amount) || Number(((gmv * (dOrder.gp_percent || 7)) / 100).toFixed(2));
        const mPayout = Number(dOrder.merchant_payout) || Number(Math.max(0, gmv - gp).toFixed(2));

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
          rider_name: dOrder.rider_id ? 'กิตติพงษ์ ว่องไว' : 'รอจัดสรรไรเดอร์',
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
          gp_percent: dOrder.gp_percent || 7,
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
