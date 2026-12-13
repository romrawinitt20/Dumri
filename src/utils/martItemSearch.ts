export interface MartCatalogItem {
  name: string;
  nameEn: string;
  quantity: string;
  quantityEn: string;
  icon: string;
  category: string;
  aliases?: string[];
}

export interface MartRecentItem {
  name: string;
  quantity: string;
  usedAt: number;
}

export interface MartItemSuggestion extends MartCatalogItem {
  matchKind: 'recent' | 'exact' | 'similar';
  score: number;
}

export const MART_ITEM_CATALOG: MartCatalogItem[] = [
  // ผักสด & สมุนไพร (Fresh Vegetables & Herbs)
  { name: 'มะนาวแป้นสด', nameEn: 'Fresh Limes', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍋', category: 'veg', aliases: ['มะนาว', 'ลูกมะนาว', 'lime', 'limes'] },
  { name: 'พริกขี้หนูสด', nameEn: 'Bird Eye Chilies', quantity: '5 ขีด', quantityEn: '500 g', icon: '🌶️', category: 'veg', aliases: ['พริก', 'พริกสด', 'chili', 'chillies'] },
  { name: 'พริกแดงจินดา', nameEn: 'Red Jinda Chilies', quantity: '5 ขีด', quantityEn: '500 g', icon: '🌶️', category: 'veg', aliases: ['พริกแดง', 'จินดา', 'red chili'] },
  { name: 'พริกหยวก', nameEn: 'Sweet Peppers', quantity: '5 ขีด', quantityEn: '500 g', icon: '🫑', category: 'veg', aliases: ['sweet pepper'] },
  { name: 'ผักสดหอม', nameEn: 'Fresh Herbs & Veggies', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥬', category: 'veg', aliases: ['ผักหอม', 'ผักชีต้นหอม', 'herbs'] },
  { name: 'ต้นหอม', nameEn: 'Spring Onions', quantity: '1 กำ', quantityEn: '1 bunch', icon: '🧅', category: 'veg', aliases: ['scallion', 'green onion'] },
  { name: 'ผักชีไทย', nameEn: 'Coriander / Cilantro', quantity: '1 กำ', quantityEn: '1 bunch', icon: '🌿', category: 'veg', aliases: ['ผักชี', 'cilantro', 'coriander'] },
  { name: 'กระเทียมไทย', nameEn: 'Thai Garlic', quantity: '5 ขีด', quantityEn: '500 g', icon: '🧄', category: 'veg', aliases: ['กระเทียม', 'garlic'] },
  { name: 'หอมแดง', nameEn: 'Shallots', quantity: '5 ขีด', quantityEn: '500 g', icon: '🧅', category: 'veg', aliases: ['หัวหอมแดง', 'shallot'] },
  { name: 'หอมหัวใหญ่', nameEn: 'Onions', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🧅', category: 'veg', aliases: ['หัวหอมใหญ่', 'onion'] },
  { name: 'ใบกะเพรา', nameEn: 'Holy Basil', quantity: '1 กำ', quantityEn: '1 bunch', icon: '🌿', category: 'veg', aliases: ['กะเพรา', 'กระเพรา', 'basil'] },
  { name: 'ใบโหระพา', nameEn: 'Sweet Basil', quantity: '1 กำ', quantityEn: '1 bunch', icon: '🌿', category: 'veg', aliases: ['โหระพา', 'sweet basil'] },
  { name: 'ข่าสด', nameEn: 'Fresh Galangal', quantity: '5 ขีด', quantityEn: '500 g', icon: '🫚', category: 'veg', aliases: ['ข่า', 'galangal'] },
  { name: 'ตะไคร้', nameEn: 'Lemongrass', quantity: '1 กำ', quantityEn: '1 bunch', icon: '🌿', category: 'veg', aliases: ['lemongrass'] },
  { name: 'ใบมะกรูด', nameEn: 'Kaffir Lime Leaves', quantity: '1 ถุง', quantityEn: '1 bag', icon: '🍃', category: 'veg', aliases: ['มะกรูด', 'kaffir lime'] },
  { name: 'ผักบุ้งจีน', nameEn: 'Morning Glory', quantity: '1 กำ', quantityEn: '1 bunch', icon: '🥬', category: 'veg', aliases: ['ผักบุ้ง', 'morning glory'] },
  { name: 'คะน้าสด', nameEn: 'Chinese Kale (Kana)', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥬', category: 'veg', aliases: ['คะน้า', 'kale'] },
  { name: 'ผักกวางตุ้ง', nameEn: 'Bok Choy / Choi Sum', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥬', category: 'veg', aliases: ['กวางตุ้ง'] },
  { name: 'กะหล่ำปลี', nameEn: 'Cabbage', quantity: '1 หัว', quantityEn: '1 head', icon: '🥬', category: 'veg', aliases: ['cabbage'] },
  { name: 'ผักกาดขาว', nameEn: 'Napa Cabbage', quantity: '1 หัว', quantityEn: '1 head', icon: '🥬', category: 'veg', aliases: ['ผักกาด'] },
  { name: 'แตงกวา', nameEn: 'Cucumbers', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥒', category: 'veg', aliases: ['cucumber'] },
  { name: 'มะเขือเทศ', nameEn: 'Tomatoes', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍅', category: 'veg', aliases: ['tomato', 'tomatoes'] },
  { name: 'มะเขือเปราะ', nameEn: 'Thai Eggplants', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍆', category: 'veg', aliases: ['มะเขือ'] },
  { name: 'มะละกอดิบ', nameEn: 'Green Papaya', quantity: '1 ลูก', quantityEn: '1 pc', icon: '🥗', category: 'veg', aliases: ['มะละกอส้มตำ', 'papaya'] },
  { name: 'ถั่วฝักยาว', nameEn: 'Yardlong Beans', quantity: '1 กำ', quantityEn: '1 bunch', icon: '🫛', category: 'veg', aliases: ['ถั่ว'] },
  { name: 'ถั่วงอก', nameEn: 'Bean Sprouts', quantity: '5 ขีด', quantityEn: '500 g', icon: '🌱', category: 'veg', aliases: ['sprouts'] },
  { name: 'เห็ดนางฟ้า', nameEn: 'Oyster Mushrooms', quantity: '5 ขีด', quantityEn: '500 g', icon: '🍄', category: 'veg', aliases: ['เห็ด'] },
  { name: 'เห็ดเข็มทอง', nameEn: 'Enoki Mushrooms', quantity: '2 ห่อ', quantityEn: '2 packs', icon: '🍄', category: 'veg', aliases: ['enoki'] },
  { name: 'ฟักทอง', nameEn: 'Pumpkin', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🎃', category: 'veg', aliases: ['pumpkin'] },
  { name: 'ขิงสด', nameEn: 'Fresh Ginger', quantity: '5 ขีด', quantityEn: '500 g', icon: '🫚', category: 'veg', aliases: ['ขิง', 'ginger'] },
  { name: 'แครอท', nameEn: 'Carrots', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥕', category: 'veg', aliases: ['carrot'] },

  // เนื้อสัตว์ ไข่ & อาหารทะเล (Meats, Eggs & Seafood)
  { name: 'เนื้อหมูสันใน', nameEn: 'Pork Tenderloin', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥩', category: 'meat', aliases: ['หมู', 'เนื้อหมู', 'หมูสด', 'pork'] },
  { name: 'หมูสามชั้น', nameEn: 'Pork Belly', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥓', category: 'meat', aliases: ['สามชั้น', 'pork belly'] },
  { name: 'หมูสับ / หมูบด', nameEn: 'Minced Pork', quantity: '5 ขีด', quantityEn: '500 g', icon: '🥩', category: 'meat', aliases: ['หมูสับ', 'หมูบด', 'minced pork'] },
  { name: 'ซี่โครงหมู', nameEn: 'Pork Ribs', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍖', category: 'meat', aliases: ['กระดูกหมู', 'ribs'] },
  { name: 'อกไก่สด', nameEn: 'Chicken Breast', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍗', category: 'meat', aliases: ['ไก่สด', 'ไก่', 'chicken'] },
  { name: 'น่องไก่ / สะโพกไก่', nameEn: 'Chicken Drumsticks / Thighs', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍗', category: 'meat', aliases: ['น่องไก่', 'สะโพกไก่'] },
  { name: 'เนื้อวัวสด', nameEn: 'Fresh Beef', quantity: '5 ขีด', quantityEn: '500 g', icon: '🥩', category: 'meat', aliases: ['เนื้อวัว', 'beef'] },
  { name: 'ไข่ไก่เบอร์ 2', nameEn: 'Chicken Eggs (#2)', quantity: '1 แผง', quantityEn: '1 tray', icon: '🥚', category: 'meat', aliases: ['ไข่ไก่', 'ไข่', 'egg', 'eggs'] },
  { name: 'ไข่เป็ดสด', nameEn: 'Duck Eggs', quantity: '1 แผง', quantityEn: '1 tray', icon: '🥚', category: 'meat', aliases: ['ไข่เป็ด', 'duck eggs'] },
  { name: 'ปลาทูนึ่ง', nameEn: 'Steamed Mackerel', quantity: '2 เข่ง', quantityEn: '2 baskets', icon: '🐟', category: 'meat', aliases: ['ปลาทู', 'mackerel'] },
  { name: 'ปลานิลสด', nameEn: 'Fresh Tilapia', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🐟', category: 'meat', aliases: ['ปลานิล', 'ปลา', 'tilapia'] },
  { name: 'ปลาดุกสด', nameEn: 'Fresh Catfish', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🐟', category: 'meat', aliases: ['ปลาดุก', 'catfish'] },
  { name: 'กุ้งสด', nameEn: 'Fresh Shrimp / Prawns', quantity: '5 ขีด', quantityEn: '500 g', icon: '🦐', category: 'meat', aliases: ['กุ้งขาว', 'กุ้ง', 'shrimp', 'prawns'] },
  { name: 'ปลาหมึกสด', nameEn: 'Fresh Squid', quantity: '5 ขีด', quantityEn: '500 g', icon: '🦑', category: 'meat', aliases: ['ปลาหมึก', 'squid'] },
  { name: 'หมูยอ', nameEn: 'Vietnamese Pork Sausage', quantity: '2 แท่ง', quantityEn: '2 sticks', icon: '🍖', category: 'meat', aliases: ['หมูยออุบล'] },
  { name: 'ลูกชิ้นหมู / เนื้อ', nameEn: 'Pork / Beef Meatballs', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍡', category: 'meat', aliases: ['ลูกชิ้น', 'meatballs'] },
  { name: 'ไส้กรอก', nameEn: 'Sausages', quantity: '1 แพ็ก', quantityEn: '1 pack', icon: '🌭', category: 'meat', aliases: ['ฮอทดอก', 'sausage'] },

  // ของแห้ง เครื่องปรุง & ข้าวสาร (Pantry, Seasonings & Rice)
  { name: 'น้ำมันพืช', nameEn: 'Cooking Oil', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🍾', category: 'pantry', aliases: ['น้ำมันปาล์ม', 'น้ำมันถั่วเหลือง', 'oil', 'cooking oil'] },
  { name: 'กะปิแท้', nameEn: 'Shrimp Paste (Kapi)', quantity: '1 กระปุก', quantityEn: '1 jar', icon: '🦐', category: 'pantry', aliases: ['กะปิ', 'kapi', 'shrimp paste'] },
  { name: 'น้ำปลาแท้', nameEn: 'Fish Sauce', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🧂', category: 'pantry', aliases: ['น้ำปลา', 'fish sauce'] },
  { name: 'ซอสหอยนางรม', nameEn: 'Oyster Sauce', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🍾', category: 'pantry', aliases: ['น้ำมันหอย', 'oyster sauce'] },
  { name: 'ซีอิ๊วขาว', nameEn: 'Light Soy Sauce', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🍾', category: 'pantry', aliases: ['ซีอิ๊ว', 'ซอสปรุงรส', 'soy sauce'] },
  { name: 'ซอสฝาเขียวปรุงรส', nameEn: 'Seasoning Sauce', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🍾', category: 'pantry', aliases: ['ซอสภูเขาทอง', 'ซอสแม็กกี้'] },
  { name: 'น้ำปลาร้าต้มสุก', nameEn: 'Boiled Fermented Fish Sauce', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🍾', category: 'pantry', aliases: ['น้ำปลาร้า', 'ปลาร้า'] },
  { name: 'น้ำตาลทราย', nameEn: 'Granulated Sugar', quantity: '1 ถุง', quantityEn: '1 kg bag', icon: '🧂', category: 'pantry', aliases: ['น้ำตาล', 'sugar'] },
  { name: 'น้ำตาลปี๊บ', nameEn: 'Palm Sugar', quantity: '5 ขีด', quantityEn: '500 g', icon: '🍯', category: 'pantry', aliases: ['palm sugar'] },
  { name: 'เกลือป่น', nameEn: 'Salt', quantity: '1 ถุง', quantityEn: '1 bag', icon: '🧂', category: 'pantry', aliases: ['เกลือ', 'salt'] },
  { name: 'ผงปรุงรส (รสดี/คนอร์)', nameEn: 'Seasoning Powder', quantity: '1 ซอง', quantityEn: '1 pack', icon: '🧂', category: 'pantry', aliases: ['รสดี', 'คนอร์', 'ผงชูรส'] },
  { name: 'พริกแห้ง', nameEn: 'Dried Chilies', quantity: '2 ขีด', quantityEn: '200 g', icon: '🌶️', category: 'pantry', aliases: ['dried chili'] },
  { name: 'พริกแกงเผ็ด', nameEn: 'Red Curry Paste', quantity: '2 ขีด', quantityEn: '200 g', icon: '🥣', category: 'pantry', aliases: ['พริกแกง', 'เครื่องแกง', 'curry paste'] },
  { name: 'พริกไทยป่น', nameEn: 'Ground Pepper', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🧂', category: 'pantry', aliases: ['พริกไทย', 'pepper'] },
  { name: 'น้ำส้มสายชู', nameEn: 'Vinegar', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🍾', category: 'pantry', aliases: ['vinegar'] },
  { name: 'กะทิกล่อง', nameEn: 'Coconut Milk Carton', quantity: '2 กล่อง', quantityEn: '2 cartons', icon: '🥥', category: 'pantry', aliases: ['กะทิ', 'น้ำกะทิ', 'coconut milk'] },
  { name: 'ข้าวสารหอมมะลิ', nameEn: 'Jasmine Rice', quantity: '5 กิโล', quantityEn: '5 kg bag', icon: '🌾', category: 'pantry', aliases: ['ข้าวสาร', 'ข้าวเจ้า', 'jasmine rice', 'rice'] },
  { name: 'ข้าวเหนียวดิบ', nameEn: 'Raw Sticky Rice', quantity: '5 กิโล', quantityEn: '5 kg bag', icon: '🌾', category: 'pantry', aliases: ['ข้าวเหนียว', 'sticky rice'] },
  { name: 'วุ้นเส้น', nameEn: 'Glass Noodles', quantity: '2 ห่อ', quantityEn: '2 packs', icon: '🍜', category: 'pantry', aliases: ['glass noodles'] },
  { name: 'บะหมี่กึ่งสำเร็จรูป (มาม่า)', nameEn: 'Instant Noodles', quantity: '1 แพ็ก', quantityEn: '1 multipack', icon: '🍜', category: 'pantry', aliases: ['มาม่า', 'ไวไว', 'ยำยำ', 'noodles'] },
  { name: 'เส้นเล็ก / เส้นก๋วยเตี๋ยว', nameEn: 'Rice Noodles', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍜', category: 'pantry', aliases: ['เส้นเล็ก', 'เส้นใหญ่', 'เส้นหมี่'] },
  { name: 'ขนมจีน', nameEn: 'Fermented Rice Noodles (Khanom Jeen)', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍜', category: 'pantry', aliases: ['เส้นขนมจีน'] },
  { name: 'เต้าหู้ไข่', nameEn: 'Egg Tofu', quantity: '2 หลอด', quantityEn: '2 tubes', icon: '🟨', category: 'pantry', aliases: ['เต้าหู้', 'tofu'] },
  { name: 'ถ่านหุงต้ม', nameEn: 'Charcoal', quantity: '1 ถุง', quantityEn: '1 bag', icon: '🪨', category: 'pantry', aliases: ['ถ่าน'] },

  // ผลไม้ & เครื่องดื่ม (Fruits & Drinks)
  { name: 'กล้วยน้ำว้า', nameEn: 'Cultivated Bananas', quantity: '1 หวี', quantityEn: '1 bunch', icon: '🍌', category: 'fruit', aliases: ['กล้วย', 'banana'] },
  { name: 'แตงโม', nameEn: 'Watermelon', quantity: '1 ลูก', quantityEn: '1 pc', icon: '🍉', category: 'fruit', aliases: ['watermelon'] },
  { name: 'มะม่วงสุก / ดิบ', nameEn: 'Mangoes', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🥭', category: 'fruit', aliases: ['มะม่วง', 'mango'] },
  { name: 'ส้มเขียวหวาน', nameEn: 'Tangerines / Oranges', quantity: '1 กิโล', quantityEn: '1 kg', icon: '🍊', category: 'fruit', aliases: ['ส้ม', 'orange'] },
  { name: 'สับปะรด', nameEn: 'Pineapple', quantity: '1 ลูก', quantityEn: '1 pc', icon: '🍍', category: 'fruit', aliases: ['pineapple'] },
  { name: 'น้ำดื่มแพ็ก', nameEn: 'Drinking Water Pack', quantity: '1 แพ็ก', quantityEn: '1 pack', icon: '💧', category: 'drink', aliases: ['น้ำเปล่า', 'น้ำดื่ม', 'water'] },
  { name: 'น้ำแข็งหลอด', nameEn: 'Ice Bag', quantity: '2 ถุง', quantityEn: '2 bags', icon: '🧊', category: 'drink', aliases: ['น้ำแข็ง', 'ice'] },
  { name: 'นมสด / นมกล่อง UHT', nameEn: 'Fresh Milk / UHT Milk', quantity: '1 แพ็ก', quantityEn: '1 pack', icon: '🥛', category: 'drink', aliases: ['นม', 'นมจืด', 'milk'] },
  { name: 'กาแฟกระป๋อง / ชง', nameEn: 'Canned / Instant Coffee', quantity: '1 แพ็ก', quantityEn: '1 pack', icon: '☕', category: 'drink', aliases: ['กาแฟ', 'coffee'] },

  // ของใช้จำเป็นในบ้าน (Household & Personal Care)
  { name: 'กระดาษทิชชู่', nameEn: 'Tissue Paper', quantity: '1 แพ็ก', quantityEn: '1 pack', icon: '🧻', category: 'home', aliases: ['ทิชชู่', 'กระดาษชำระ', 'tissue'] },
  { name: 'น้ำยาล้างจาน', nameEn: 'Dishwashing Liquid', quantity: '1 ถุง', quantityEn: '1 pouch', icon: '🧴', category: 'home', aliases: ['ซันไลต์', 'ล้างจาน', 'dish soap'] },
  { name: 'ผงซักฟอก', nameEn: 'Laundry Detergent', quantity: '1 ถุง', quantityEn: '1 bag', icon: '🫧', category: 'home', aliases: ['แฟ้บ', 'บรีส', 'detergent'] },
  { name: 'น้ำยาปรับผ้านุ่ม', nameEn: 'Fabric Softener', quantity: '1 ถุง', quantityEn: '1 pouch', icon: '🧺', category: 'home', aliases: ['ปรับผ้านุ่ม', 'softener'] },
  { name: 'สบู่ / ครีมอาบน้ำ', nameEn: 'Soap / Body Wash', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🧼', category: 'home', aliases: ['สบู่', 'soap'] },
  { name: 'แชมพูสระผม', nameEn: 'Shampoo', quantity: '1 ขวด', quantityEn: '1 bottle', icon: '🧴', category: 'home', aliases: ['ยาสระผม', 'แชมพู', 'shampoo'] },
  { name: 'ยาสีฟัน', nameEn: 'Toothpaste', quantity: '1 หลอด', quantityEn: '1 tube', icon: '🪥', category: 'home', aliases: ['toothpaste'] },
  { name: 'ถุงขยะ', nameEn: 'Trash Bags', quantity: '1 แพ็ก', quantityEn: '1 roll', icon: '🗑️', category: 'home', aliases: ['ถุงดำ', 'trash bag'] },
  { name: 'ยาพาราเซตามอล', nameEn: 'Paracetamol Pain Reliever', quantity: '1 แผง', quantityEn: '1 strip', icon: '💊', category: 'home', aliases: ['พารา', 'ยาแก้ไข้', 'ทิฟฟี่', 'paracetamol'] },
];

export function stripThaiToneMarks(text: string): string {
  return String(text || '').replace(/[\u0E48-\u0E4C]/g, '');
}

function stripThaiCombiningMarks(text: string): string {
  return String(text || '').replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '');
}

export function normalizeMartQuery(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[()[\]{}.,'"!?/\\\-_:;#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function diceBigramSimilarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  const aBigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    aBigrams.set(bg, (aBigrams.get(bg) || 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = aBigrams.get(bg) || 0;
    if (count > 0) {
      intersection += 1;
      aBigrams.set(bg, count - 1);
    }
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= n; j++) {
      const cost = ca === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function levenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return Math.max(0, 1 - levenshteinDistance(a, b) / maxLen);
}

function bestWindowSimilarity(q: string, target: string): number {
  if (!q || !target) return 0;
  if (target.length <= q.length + 2) {
    return Math.max(diceBigramSimilarity(q, target), levenshteinSimilarity(q, target));
  }

  let best = 0;
  const winSizes = new Set<number>([
    Math.max(2, q.length - 1),
    Math.max(2, q.length),
    Math.min(target.length, q.length + 1),
  ]);

  for (const wSize of winSizes) {
    if (wSize > target.length) continue;
    for (let i = 0; i <= target.length - wSize; i++) {
      const sub = target.slice(i, i + wSize);
      const sim = Math.max(diceBigramSimilarity(q, sub), levenshteinSimilarity(q, sub));
      if (sim > best) best = sim;
    }
  }
  return best;
}

function scoreFieldMatch(
  qNorm: string,
  qTone: string,
  qSkel: string,
  fieldText: string
): { score: number; kind: 'exact' | 'similar' } {
  const fNorm = normalizeMartQuery(fieldText);
  if (!fNorm) return { score: 0, kind: 'similar' };

  if (fNorm === qNorm) return { score: 1.0, kind: 'exact' };
  if (fNorm.startsWith(qNorm)) return { score: 0.95, kind: 'exact' };
  if (fNorm.includes(qNorm)) return { score: 0.87, kind: 'exact' };

  const fTone = normalizeMartQuery(stripThaiToneMarks(fieldText));
  if (qTone && fTone) {
    if (fTone === qTone) return { score: 0.84, kind: 'similar' };
    if (fTone.startsWith(qTone)) return { score: 0.81, kind: 'similar' };
    if (fTone.includes(qTone)) return { score: 0.78, kind: 'similar' };
  }

  if (qTone.length < 2) {
    return { score: 0, kind: 'similar' };
  }

  const toneWords = fTone ? fTone.split(' ') : [];
  let fuzzy = bestWindowSimilarity(qTone, fTone);
  for (const w of toneWords) {
    if (w.length >= 2) {
      const ws = bestWindowSimilarity(qTone, w);
      if (ws > fuzzy) fuzzy = ws;
    }
  }

  if (qSkel.length >= 2) {
    const fSkel = normalizeMartQuery(stripThaiCombiningMarks(fieldText));
    if (fSkel) {
      const skelSim = bestWindowSimilarity(qSkel, fSkel) * 0.9;
      if (skelSim > fuzzy) fuzzy = skelSim;
    }
  }

  // Slight boost if leading consonant matches cleanly for short fuzzy typos
  if (fuzzy >= 0.32 && qTone[0] && fTone[0] && qTone[0] === fTone[0]) {
    fuzzy = Math.min(0.76, fuzzy + 0.06);
  }

  const capped = Math.min(0.76, Number(fuzzy.toFixed(3)));
  return {
    score: capped >= 0.36 ? capped : 0,
    kind: 'similar',
  };
}

export function searchMartItemSuggestions(
  query: string,
  options?: {
    language?: 'th' | 'en';
    recentItems?: MartRecentItem[];
    excludeNames?: string[];
    limit?: number;
  }
): MartItemSuggestion[] {
  const qNorm = normalizeMartQuery(query);
  if (!qNorm) return [];

  const qTone = normalizeMartQuery(stripThaiToneMarks(qNorm));
  const qSkel = normalizeMartQuery(stripThaiCombiningMarks(qNorm));
  const lang = options?.language === 'en' ? 'en' : 'th';
  const limit = Math.max(1, Math.min(20, options?.limit ?? 8));

  const excludedSet = new Set<string>();
  for (const ex of options?.excludeNames || []) {
    const k1 = normalizeMartQuery(ex);
    const k2 = normalizeMartQuery(stripThaiToneMarks(ex));
    if (k1) excludedSet.add(k1);
    if (k2) excludedSet.add(k2);
  }

  const isExcluded = (nameTh: string, nameEn?: string): boolean => {
    const thNorm = normalizeMartQuery(nameTh);
    const thTone = normalizeMartQuery(stripThaiToneMarks(nameTh));
    if (excludedSet.has(thNorm) || excludedSet.has(thTone)) return true;
    if (nameEn) {
      const enNorm = normalizeMartQuery(nameEn);
      if (excludedSet.has(enNorm)) return true;
    }
    return false;
  };

  const results: MartItemSuggestion[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (item: MartItemSuggestion) => {
    const key = normalizeMartQuery(stripThaiToneMarks(item.name));
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    results.push(item);
  };

  // 1. Recent user-purchased items matching query rank first
  const recentSorted = [...(options?.recentItems || [])].sort(
    (a, b) => (b.usedAt || 0) - (a.usedAt || 0)
  );
  for (const rec of recentSorted) {
    if (!rec?.name || isExcluded(rec.name)) continue;
    const match = scoreFieldMatch(qNorm, qTone, qSkel, rec.name);
    if (match.score >= 0.36) {
      pushUnique({
        name: rec.name,
        nameEn: rec.name,
        quantity: rec.quantity || '1 กิโล',
        quantityEn: rec.quantity || '1 kg',
        icon: '🕒',
        category: 'recent',
        matchKind: 'recent',
        score: Number((match.score + 0.5).toFixed(3)),
      });
    }
  }

  // 2. Bilingual Thai + English catalog search (exact, tone-stripped & fuzzy typos)
  for (let idx = 0; idx < MART_ITEM_CATALOG.length; idx++) {
    const item = MART_ITEM_CATALOG[idx];
    if (isExcluded(item.name, item.nameEn)) continue;

    const primaryText = lang === 'en' ? item.nameEn : item.name;
    const secondaryText = lang === 'en' ? item.name : item.nameEn;

    const primaryRes = scoreFieldMatch(qNorm, qTone, qSkel, primaryText);
    const secondaryRaw = scoreFieldMatch(qNorm, qTone, qSkel, secondaryText);
    const secondaryRes = {
      score: Number((secondaryRaw.score * 0.96).toFixed(3)),
      kind: secondaryRaw.kind,
    };

    let bestScore = primaryRes.score;
    let bestKind: 'exact' | 'similar' = primaryRes.kind;

    if (secondaryRes.score > bestScore) {
      bestScore = secondaryRes.score;
      bestKind = secondaryRes.kind;
    }

    if (Array.isArray(item.aliases)) {
      for (const alias of item.aliases) {
        const aliasRes = scoreFieldMatch(qNorm, qTone, qSkel, alias);
        const weighted = Number((aliasRes.score * 0.94).toFixed(3));
        if (weighted > bestScore) {
          bestScore = weighted;
          bestKind = aliasRes.kind;
        }
      }
    }

    if (bestScore >= 0.36) {
      pushUnique({
        ...item,
        matchKind: bestKind,
        score: Number((bestScore + Math.max(0, (MART_ITEM_CATALOG.length - idx) * 0.0001)).toFixed(4)),
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}
