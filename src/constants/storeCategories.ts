import type { SelectOption } from '../components/CompactSelectDropdown';

export const PARTNER_STORE_CATEGORIES: readonly string[] = [
  'อาหารตามสั่ง',
  'ข้าวมันไก่ / อาหารจานเดียว',
  'ก๋วยเตี๋ยว / บะหมี่',
  'ส้มตำ / ยำ / อาหารอีสาน',
  'เครื่องดื่ม / ชา-กาแฟ',
  'เบเกอรี่ / ของหวาน',
  'อาหารว่าง / ทานเล่น',
  'ร้านขายของสด / ผักผลไม้ / เนื้อสัตว์',
  'ร้านขายของชำ / มินิมาร์ท',
  'ร้านวัสดุก่อสร้าง / อุปกรณ์ช่าง / ฮาร์ดแวร์',
  'ของใช้ในครัวเรือน / เครื่องเขียน / เบ็ดเตล็ด',
  'อื่นๆ',
];

export type StoreCategoryFilterId =
  | 'All'
  | 'Thai'
  | 'Dessert'
  | 'Fresh'
  | 'Grocery'
  | 'Hardware'
  | 'International';

export interface CustomerShopCategoryFilter {
  id: StoreCategoryFilterId;
  labelTh: string;
  labelEn: string;
}

/** Compact customer filter list (>= 5 options, always rendered via CompactSelectDropdown — Rule #53). */
export const CUSTOMER_SHOP_CATEGORY_FILTERS: readonly CustomerShopCategoryFilter[] = [
  { id: 'All', labelTh: '🏪 ร้านค้าและอาหารทั้งหมด', labelEn: '🏪 All Stores & Food' },
  { id: 'Thai', labelTh: '🍛 อาหารไทย / ตามสั่ง / อีสาน', labelEn: '🍛 Thai Food / Dishes' },
  { id: 'Dessert', labelTh: '🧋 เครื่องดื่ม / ของหวาน / เบเกอรี่', labelEn: '🧋 Drinks / Dessert / Bakery' },
  { id: 'Fresh', labelTh: '🥬 ร้านขายของสด / ผักผลไม้ / เนื้อสัตว์', labelEn: '🥬 Fresh Produce / Meat' },
  { id: 'Grocery', labelTh: '🧺 ร้านขายของชำ / มินิมาร์ท', labelEn: '🧺 Grocery / Minimart' },
  { id: 'Hardware', labelTh: '🛠️ วัสดุก่อสร้าง / อุปกรณ์ช่าง', labelEn: '🛠️ Hardware / Tools & Supplies' },
  { id: 'International', labelTh: '🍣 ญี่ปุ่น / พิซซ่า / นานาชาติ', labelEn: '🍣 Japanese / Pizza / Intl' },
];

export function inferStoreCategoryGroup(
  category?: string,
  description?: string,
  name?: string
): StoreCategoryFilterId {
  const combined = `${category || ''} ${description || ''} ${name || ''}`.toLowerCase();
  if (/วัสดุก่อสร้าง|อุปกรณ์ช่าง|ฮาร์ดแวร์|เครื่องมือช่าง|ท่อ|ปูน|สีทาบ้าน|ประปา|ไฟฟ้า|hardware|tool|construction/i.test(combined)) {
    return 'Hardware';
  }
  if (/ของสด|ผักสด|ผักผลไม้|ผลไม้|เนื้อสัตว์|หมูสด|ไก่สด|อาหารทะเล|ปลาสด|ไข่สด|ตลาดสด|fresh|produce|meat|seafood/i.test(combined)) {
    return 'Fresh';
  }
  if (/ของชำ|มินิมาร์ท|โชห่วย|ของใช้ในครัวเรือน|เครื่องเขียน|เบ็ดเตล็ด|grocery|minimart|convenience|stationery/i.test(combined)) {
    return 'Grocery';
  }
  if (/ญี่ปุ่น|ซูชิ|ราเมน|แซลมอน|japan|พิซซ่า|pizza|เบอร์เกอร์|สปาเก็ตตี้|สเต็ก|เกาหลี|korean/i.test(combined)) {
    return 'International';
  }
  if (/หวาน|ของหวาน|ชานม|ชาไข่มุก|กาแฟ|เบเกอรี่|เค้ก|ไอศกรีม|เครื่องดื่ม|dessert|drink|cafe|bakery/i.test(combined)) {
    return 'Dessert';
  }
  return 'Thai';
}

export function buildStoreCategoryDropdownOptions(currentCategory?: string): SelectOption<string>[] {
  const trimmed = String(currentCategory || '').trim();
  const base = PARTNER_STORE_CATEGORIES.map((c) => ({ value: c, label: c }));
  if (trimmed && trimmed !== 'บริการรับซัก-อบผ้า' && !PARTNER_STORE_CATEGORIES.includes(trimmed)) {
    return [{ value: trimmed, label: trimmed }, ...base];
  }
  return base;
}
