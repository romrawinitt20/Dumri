import type { AppLanguage } from '../i18n/customerTranslations';

const EXACT_OPTION_MAP: Record<string, string> = {
  // Option group titles
  'ระดับความหวาน': 'Sweetness Level',
  'ความหวาน': 'Sweetness',
  'ระดับความเผ็ด': 'Spiciness Level',
  'ความเผ็ด': 'Spiciness',
  'ประเภทเครื่องดื่ม': 'Drink Style',
  'อุณหภูมิ': 'Temperature',
  'ขนาด': 'Size',
  'ขนาดแก้ว': 'Cup Size',
  'ขนาดจาน': 'Portion Size',
  'เส้น': 'Noodle Type',
  'เลือกเส้น': 'Choose Noodle',
  'เนื้อสัตว์': 'Meat / Protein',
  'เลือกเนื้อสัตว์': 'Choose Protein',
  'ท็อปปิ้ง': 'Toppings',
  'ท็อปปิ้งเพิ่มเติม': 'Extra Toppings',
  'เพิ่มเติม': 'Add-ons',
  'เพิ่มพิเศษ': 'Extras',
  'ตัวเลือกเสริม': 'Add-ons',
  'เครื่องเคียง': 'Side Dishes',
  'ซอส': 'Sauce',
  'น้ำจิ้ม': 'Dipping Sauce',
  'บรรจุภัณฑ์': 'Packaging',
  'ชนิดนม': 'Milk Type',
  'ช็อตกาแฟ': 'Espresso Shot',

  // Sweetness options (with or without attached % or spaces)
  'ไม่หวาน': 'No Sugar (0%)',
  'ไม่หวาน0%': 'No Sugar (0%)',
  'ไม่หวาน 0%': 'No Sugar (0%)',
  'หวานน้อยมาก': 'Very Less Sweet (25%)',
  'หวานน้อยมาก25%': 'Very Less Sweet (25%)',
  'หวานน้อยมาก 25%': 'Very Less Sweet (25%)',
  'หวานน้อย': 'Less Sweet (50%)',
  'หวานน้อย50%': 'Less Sweet (50%)',
  'หวานน้อย 50%': 'Less Sweet (50%)',
  'หวานกลาง': 'Medium Sweet (75%)',
  'หวานกลาง75%': 'Medium Sweet (75%)',
  'หวานกลาง 75%': 'Medium Sweet (75%)',
  'หวานปกติ': 'Normal Sweet (100%)',
  'หวานปกติ100%': 'Normal Sweet (100%)',
  'หวานปกติ 100%': 'Normal Sweet (100%)',
  'หวานมาก': 'Extra Sweet (125%)',
  'หวานมาก125%': 'Extra Sweet (125%)',
  'หวานมาก 125%': 'Extra Sweet (125%)',

  // Spiciness options
  'ไม่เผ็ด': 'Not Spicy',
  'เผ็ดน้อย': 'Mild Spicy',
  'เผ็ดกลาง': 'Medium Spicy',
  'เผ็ดปกติ': 'Regular Spicy',
  'เผ็ดมาก': 'Very Spicy',
  'เผ็ดพิเศษ': 'Extra Spicy',

  // Temperature / drink style
  'ร้อน': 'Hot',
  'เย็น': 'Iced',
  'ปั่น': 'Blended',
  'แยกน้ำแข็ง': 'Separate Ice',
  'น้ำแข็งน้อย': 'Less Ice',
  'ไม่ใส่น้ำแข็ง': 'No Ice',

  // Sizes & portions
  'ธรรมดา': 'Regular',
  'พิเศษ': 'Large / Special',
  'จัมโบ้': 'Jumbo',
  'เล็ก': 'Small',
  'กลาง': 'Medium',
  'ใหญ่': 'Large',

  // Popular Thai food add-ons
  'ไข่ดาว': 'Fried Egg',
  'ไข่เจียว': 'Omelette',
  'ไข่ต้ม': 'Boiled Egg',
  'ไข่ข้น': 'Creamy Egg',
  'ไข่มุก': 'Boba Pearls',
  'วิปครีม': 'Whipped Cream',
  'เพิ่มช็อต': 'Extra Espresso Shot',
  'แยกน้ำซุป': 'Separate Broth',
  'แยกกับข้าว': 'Separate Dishes',
  'แยกซอส': 'Sauce on the Side',
  'ไม่ใส่ผัก': 'No Vegetables',
  'ไม่ใส่ผักชี': 'No Coriander',
  'ไม่ใส่กระเทียม': 'No Garlic',
  'ไม่ใส่ถั่ว': 'No Peanuts',
  'ไม่ใส่ผงชูรส': 'No MSG',
  'ข้าวสวย': 'Steamed Rice',
  'เพิ่มข้าว': 'Extra Rice',
  'หมูกรอบ': 'Crispy Pork',
  'หมูสับ': 'Minced Pork',
  'หมูชิ้น': 'Sliced Pork',
  'ไก่': 'Chicken',
  'เนื้อ': 'Beef',
  'กุ้ง': 'Shrimp',
  'หมึก': 'Squid',
  'ทะเล': 'Seafood',
  'นมสด': 'Fresh Milk',
  'นมโอ๊ต': 'Oat Milk',
  'นมอัลมอนด์': 'Almond Milk',
  'นมข้น': 'Condensed Milk',
  'ช้อนส้อม': 'Cutlery',
  'ไม่รับช้อนส้อม': 'No Cutlery',
  'รับช้อนส้อม': 'With Cutlery',
  'เส้นเล็ก': 'Thin Rice Noodles',
  'เส้นใหญ่': 'Wide Rice Noodles',
  'เส้นหมี่': 'Rice Vermicelli',
  'บะหมี่': 'Egg Noodles',
  'วุ้นเส้น': 'Glass Noodles',
  'มาม่า': 'Instant Noodles',
  'เกาเหลา': 'No Noodles (Soup Only)',
};

const PATTERN_RULES: Array<{ re: RegExp; replace: (...args: string[]) => string }> = [
  { re: /^ไม่หวาน\s*\(?(\d+%)\)?$/i, replace: (_m, pct) => `No Sugar (${pct})` },
  { re: /^หวานน้อยมาก\s*\(?(\d+%)\)?$/i, replace: (_m, pct) => `Very Less Sweet (${pct})` },
  { re: /^หวานน้อย\s*\(?(\d+%)\)?$/i, replace: (_m, pct) => `Less Sweet (${pct})` },
  { re: /^หวานกลาง\s*\(?(\d+%)\)?$/i, replace: (_m, pct) => `Medium Sweet (${pct})` },
  { re: /^หวานปกติ\s*\(?(\d+%)\)?$/i, replace: (_m, pct) => `Normal Sweet (${pct})` },
  { re: /^หวานมาก\s*\(?(\d+%)\)?$/i, replace: (_m, pct) => `Extra Sweet (${pct})` },
  { re: /^เพิ่ม(.+)$/i, replace: (_m, rest) => `Extra ${EXACT_OPTION_MAP[rest.trim()] || rest.trim()}` },
  { re: /^ไม่ใส่(.+)$/i, replace: (_m, rest) => `No ${EXACT_OPTION_MAP[rest.trim()] || rest.trim()}` },
  { re: /^แยก(.+)$/i, replace: (_m, rest) => `Separate ${EXACT_OPTION_MAP[rest.trim()] || rest.trim()}` },
];

/**
 * Translates common Thai food/drink option group titles and choice names into English
 * when `lang === 'en'`. Unrecognized custom merchant labels remain untouched safely.
 */
export function translateFoodOptionText(raw: string | null | undefined, lang: AppLanguage): string {
  const input = String(raw || '');
  if (!input || lang !== 'en') return input;

  const trimmed = input.trim();
  if (!trimmed) return input;

  if (EXACT_OPTION_MAP[trimmed]) {
    return EXACT_OPTION_MAP[trimmed];
  }

  const compact = trimmed.replace(/\s+/g, '');
  if (EXACT_OPTION_MAP[compact]) {
    return EXACT_OPTION_MAP[compact];
  }

  for (const rule of PATTERN_RULES) {
    if (rule.re.test(trimmed)) {
      return trimmed.replace(rule.re, rule.replace);
    }
  }

  return input;
}
