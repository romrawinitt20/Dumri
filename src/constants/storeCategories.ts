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

export type AdminMapShopVisualKind = 'food' | 'drink' | 'laundry' | 'grocery' | 'hardware';

export interface AdminMapShopVisualMeta {
  kind: AdminMapShopVisualKind;
  icon: string;
  labelTh: string;
  pinBgColor: string;
  badgeBgColor: string;
  badgeBorderColor: string;
}

export const ADMIN_MAP_SHOP_VISUALS: Record<AdminMapShopVisualKind, AdminMapShopVisualMeta> = {
  food: {
    kind: 'food',
    icon: '🍽️',
    labelTh: 'ร้านอาหาร',
    pinBgColor: '#E11D48',
    badgeBgColor: '#FFE4E6',
    badgeBorderColor: '#FDA4AF',
  },
  drink: {
    kind: 'drink',
    icon: '🧋',
    labelTh: 'เครื่องดื่ม/คาเฟ่',
    pinBgColor: '#9333EA',
    badgeBgColor: '#F3E8FF',
    badgeBorderColor: '#D8B4FE',
  },
  laundry: {
    kind: 'laundry',
    icon: '🧺',
    labelTh: 'ร้านซัก-อบผ้า',
    pinBgColor: '#0284C7',
    badgeBgColor: '#E0F2FE',
    badgeBorderColor: '#7DD3FC',
  },
  grocery: {
    kind: 'grocery',
    icon: '🛒',
    labelTh: 'ร้านของชำ/ของสด',
    pinBgColor: '#0D9488',
    badgeBgColor: '#CCFBF1',
    badgeBorderColor: '#5EEAD4',
  },
  hardware: {
    kind: 'hardware',
    icon: '🛠️',
    labelTh: 'ร้านวัสดุ/อุปกรณ์',
    pinBgColor: '#4F46E5',
    badgeBgColor: '#EEF2FF',
    badgeBorderColor: '#A5B4FC',
  },
};

const LAUNDRY_VISUAL_RE = /ซัก|อบผ้า|ซักอบรีด|ร้านซัก|ตู้ซัก|รีดผ้า|laundry|wash/i;
const HARDWARE_VISUAL_RE =
  /วัสดุก่อสร้าง|อุปกรณ์ช่าง|ฮาร์ดแวร์|เครื่องมือ|อุปกรณ์ไฟฟ้า|อุปกรณ์ประปา|อุปกรณ์เกษตร|ร้านอุปกรณ์|ร้านวัสดุ|อุปกรณ์|ท่อ|ปูน|สีทาบ้าน|น็อต|สกรู|ประปา|ไฟฟ้า|hardware|tool|construction|equipment/i;
const GROCERY_VISUAL_RE =
  /ของชำ|มินิมาร์ท|โชห่วย|ของสด|ผักสด|ผักผลไม้|ผลไม้|เนื้อสัตว์|หมูสด|ไก่สด|อาหารทะเล|ปลาสด|ไข่สด|ตลาดสด|ของใช้ในครัวเรือน|เครื่องเขียน|เบ็ดเตล็ด|ซุปเปอร์|ซูเปอร์|grocery|minimart|convenience|fresh|produce|meat|seafood|stationery/i;
const DRINK_VISUAL_RE =
  /เครื่องดื่ม|ชา-กาแฟ|ชานม|ชาไข่มุก|กาแฟ|คาเฟ่|น้ำปั่น|สมูทตี้|น้ำผลไม้|เบเกอรี่|ของหวาน|เค้ก|ไอศกรีม|ขนมหวาน|drink|beverage|cafe|coffee|tea|boba|bakery|dessert/i;
const FOOD_VISUAL_RE =
  /อาหาร|ข้าวมันไก่|ก๋วยเตี๋ยว|บะหมี่|ส้มตำ|ยำ|อีสาน|ทานเล่น|ตามสั่ง|พิซซ่า|ซูชิ|ราเมน|สเต็ก|เบอร์เกอร์|ไก่ทอด|หมูกระทะ|ชาบู|food|restaurant|noodle/i;
const GENERIC_CATEGORY_SET = new Set(['', 'อื่นๆ', 'อื่น ๆ', 'other', 'ร้านค้า', 'ร้านอาหาร']);

function matchVisualKind(text: string, allowFoodMatch: boolean): AdminMapShopVisualKind | null {
  if (!text) return null;
  if (LAUNDRY_VISUAL_RE.test(text)) return 'laundry';
  if (HARDWARE_VISUAL_RE.test(text)) return 'hardware';
  if (GROCERY_VISUAL_RE.test(text)) return 'grocery';
  if (DRINK_VISUAL_RE.test(text)) return 'drink';
  if (allowFoodMatch && FOOD_VISUAL_RE.test(text)) return 'food';
  return null;
}

export function resolveAdminMapShopVisual(input: {
  category?: string | null;
  businessType?: string | null;
  description?: string | null;
  name?: string | null;
}): AdminMapShopVisualMeta {
  if (String(input.businessType || '').trim().toLowerCase() === 'laundry') {
    return ADMIN_MAP_SHOP_VISUALS.laundry;
  }
  const cat = String(input.category || '').trim().toLowerCase();
  if (cat && !GENERIC_CATEGORY_SET.has(cat)) {
    const matchedCat = matchVisualKind(cat, true);
    if (matchedCat) return ADMIN_MAP_SHOP_VISUALS[matchedCat];
  }
  const fallbackText = `${input.name || ''} ${input.description || ''}`.toLowerCase();
  const matchedFallback = matchVisualKind(fallbackText, false);
  if (matchedFallback) return ADMIN_MAP_SHOP_VISUALS[matchedFallback];
  return ADMIN_MAP_SHOP_VISUALS.food;
}
