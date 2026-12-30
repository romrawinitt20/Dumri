/**
 * DUMRI Visual User Guide Knowledge Base (v7.81)
 * Strictly covers 3 non-admin apps: Customer (Dumri), Rider (Dumri Rider), Merchant (Dumri Merchant).
 * Admin app (DUMRI BACK) is intentionally excluded per Founder instruction.
 */

export type VisualGuideAppId = 'customer' | 'rider' | 'merchant';

export type VisualGuideIllustrationKind =
  // Customer (12)
  | 'customer_home'
  | 'customer_shop'
  | 'customer_cart_multishop'
  | 'customer_checkout'
  | 'customer_order_tracking'
  | 'customer_passenger_ride'
  | 'customer_ride_parcel'
  | 'customer_laundry'
  | 'customer_sos_emergency'
  | 'customer_community_services'
  | 'customer_volunteer_sos'
  | 'customer_account'
  // Rider (9)
  | 'rider_job_board'
  | 'rider_wallets'
  | 'rider_pickup'
  | 'rider_dropoff_chat'
  | 'rider_unreachable_rule26'
  | 'rider_passenger_ride'
  | 'rider_laundry_2leg'
  | 'rider_volunteer_sos'
  | 'rider_profile_kyc'
  // Merchant (7)
  | 'merchant_hub'
  | 'merchant_orders'
  | 'merchant_menu_stock'
  | 'merchant_laundry'
  | 'merchant_wallet_insights'
  | 'merchant_profile_pos'
  | 'merchant_staff_rbac';

export interface VisualGuideCallout {
  step: 1 | 2 | 3 | 4;
  badge: '①' | '②' | '③' | '④';
  titleTh: string;
  titleEn: string;
  detailTh: string;
  detailEn: string;
}

export interface VisualGuideCategory {
  id: string;
  labelTh: string;
  labelEn: string;
  sublabelTh?: string;
  sublabelEn?: string;
}

export interface VisualGuideTopic {
  id: VisualGuideIllustrationKind;
  app: VisualGuideAppId;
  order: number;
  categoryId: string;
  categoryLabelTh: string;
  categoryLabelEn: string;
  screenNameTh: string;
  screenNameEn: string;
  summaryTh: string;
  summaryEn: string;
  phaseBadgeTh?: string;
  phaseBadgeEn?: string;
  callouts: [
    VisualGuideCallout,
    VisualGuideCallout,
    VisualGuideCallout,
    VisualGuideCallout,
  ];
  proTipsTh: string[];
  proTipsEn: string[];
  deepLinkRoute?: string;
  deepLinkLabelTh?: string;
  deepLinkLabelEn?: string;
  keywords: string[];
}

export const VISUAL_GUIDE_CATEGORIES: Record<VisualGuideAppId, VisualGuideCategory[]> = {
  customer: [
    { id: 'all', labelTh: 'ทั้งหมด (12 หน้า)', labelEn: 'All Screens (12)', sublabelTh: 'แสดงคู่มือลูกค้าทุกหน้า (รวมระบบเตรียมเปิด)', sublabelEn: 'Show all customer screens incl. Phase-2' },
    { id: 'home_shop', labelTh: 'หน้าแรก & เลือกร้านค้า', labelEn: 'Home & Store Menu' },
    { id: 'cart_pay', labelTh: 'ตะกร้าพ่วง 5 ร้าน & ชำระเงิน', labelEn: '5-Store Bundle & Pay' },
    { id: 'tracking', labelTh: 'ติดตามออเดอร์ & แชทสด', labelEn: 'Tracking & Live Chat' },
    { id: 'ride_services', labelTh: 'เรียกรถส่งคน · ส่งพัสดุ · ซัก-อบผ้า', labelEn: 'Ride · Parcel · Laundry' },
    { id: 'sos_community', labelTh: 'แจ้งเหตุฉุกเฉิน SOS & บริการชุมชน', labelEn: 'Emergency SOS & Community' },
    { id: 'account', labelTh: 'บัญชี · ที่อยู่ · เหรียญดำริ', labelEn: 'Account & DUMRI Coins' },
  ],
  rider: [
    { id: 'all', labelTh: 'ทั้งหมด (9 หน้า)', labelEn: 'All Screens (9)', sublabelTh: 'แสดงคู่มือไรเดอร์ทุกหน้า (รวมส่งคน & กู้ชีพ)', sublabelEn: 'Show all rider screens incl. Ride & SOS' },
    { id: 'jobs', labelTh: 'กระดานรับงาน & คลื่นรัศมี', labelEn: 'Job Board & Smart Wave' },
    { id: 'wallets', labelTh: 'กระเป๋าเงิน 2 ระบบ & โบนัส', labelEn: '2 Wallets & Bonus' },
    { id: 'delivery_rule26', labelTh: 'นำทาง · ถ่ายรูปส่ง · กฎข้อ 26', labelEn: 'Nav · Proof · Rule #26' },
    { id: 'passenger_sos', labelTh: 'งานรับ-ส่งคน & อาสากู้ชีพ SOS', labelEn: 'Passenger Ride & SOS Volunteer' },
    { id: 'laundry_profile', labelTh: 'งานซักผ้า 2 ขา & โปรไฟล์รถ', labelEn: 'Laundry 2-Leg & Profile' },
  ],
  merchant: [
    { id: 'all', labelTh: 'ทั้งหมด (7 หน้า)', labelEn: 'All Screens (7)', sublabelTh: 'แสดงคู่มือร้านค้าทุกหน้า', sublabelEn: 'Show every merchant screen' },
    { id: 'hub_orders', labelTh: 'หน้าหลัก & รับออเดอร์ครัว', labelEn: 'Store Hub & Orders' },
    { id: 'menu_laundry', labelTh: 'เมนู · สต็อก · โหมดร้านซักผ้า', labelEn: 'Menu · Stock · Laundry' },
    { id: 'wallet_insights', labelTh: 'กระเป๋าเงิน GP 3/7/10% & เชิงลึก', labelEn: 'Wallet GP 3/7/10% & Insights' },
    { id: 'profile_staff', labelTh: 'ข้อมูลร้าน · เครื่องปริ้น · พนักงาน PIN', labelEn: 'Profile · POS · Staff PIN' },
  ],
};

export const VISUAL_GUIDE_TOPICS: VisualGuideTopic[] = [
  // =========================================================================
  // CUSTOMER APP (Dumri — 8 Screens)
  // =========================================================================
  {
    id: 'customer_home',
    app: 'customer',
    order: 1,
    categoryId: 'home_shop',
    categoryLabelTh: 'หน้าแรก & เลือกร้านค้า',
    categoryLabelEn: 'Home & Store Menu',
    screenNameTh: 'หน้าแรก · ปักหมุด GPS & หมวดหมู่ร้านค้า',
    screenNameEn: 'Home · GPS Pin & Store Categories',
    summaryTh: 'เลือกบริการหลัก ปรับหมุดรับของบนแผนที่ และค้นหาร้านพาร์ทเนอร์ครบทุกหมวดทั้งอาหาร ของสด ของชำ และวัสดุอุปกรณ์',
    summaryEn: 'Switch between DUMRI services, fine-tune your GPS drop-off pin, and browse partner stores across food, fresh produce, groceries, and hardware.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ปุ่มภาษา · ตะกร้า · แจ้งเตือน & คู่มือ (?)',
        titleEn: 'Language, Cart, Alerts & Guide (?)',
        detailTh: 'มุมขวาบนสลับภาษาไทย/อังกฤษ เปิดตะกร้าสินค้า ดูการแจ้งเตือน และกดปุ่ม ? คู่มือเพื่อเปิดภาพสอนได้ทุกเวลาโดยไม่หลุดหน้าเดิม',
        detailEn: 'Switch TH/EN, open your cart, view alerts, or tap ? Guide anytime without losing your place.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'ตรวจและขยับหมุดรับของจริง (Google Maps)',
        titleEn: 'Verify & Adjust Real GPS Pin',
        detailTh: 'ระบบจับพิกัด GPS ปัจจุบันให้ทันที กดปุ่ม "ดูแมพ / ขยับหมุด" เพื่อลากหมุดไปหน้าบ้านให้แม่นยำ ช่วยคำนวณค่าส่งตามระยะทางจริง 7 ช่วง',
        detailEn: 'GPS auto-detects your location. Tap Map/Pin to drag to your exact gate for fair 7-tier delivery pricing.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'บริการหลักของดำริ (สั่งอาหาร / เรียกรถ / ส่งพัสดุ / ซัก-อบผ้า)',
        titleEn: 'Core Services (Food / Ride / Parcel / Laundry)',
        detailTh: 'เลือกเข้าสู่หน้าสั่งอาหาร-ซื้อของจากร้านพาร์ทเนอร์, เรียกรถมอเตอร์ไซค์/รถยนต์, ส่งพัสดุด่วน หรือบริการรับ-ส่งซัก-อบผ้า 2 ขาได้ในแตะเดียว',
        detailEn: 'One-tap entry into partner store ordering, motorcycle/car rides, express parcel delivery, and 2-leg wash & dry laundry.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'กรองหมวดร้านพาร์ทเนอร์แบบ Dropdown กะทัดรัด',
        titleEn: 'Compact Partner Store Category Dropdown',
        detailTh: 'ในหน้าเลือกร้านค้า ใช้ดรอปดาวน์แนวตั้งค้นหาได้เพื่อเลือกหมวด อาหาร เครื่องดื่ม ของสด ร้านชำ/มินิมาร์ท หรือวัสดุอุปกรณ์ พร้อมสลับโหมดเดลิเวอรี/รับเองที่ร้าน',
        detailEn: 'Filter food, drinks, fresh produce, groceries, or hardware via the searchable dropdown and toggle Delivery vs Self Pick-up.',
      },
    ],
    proTipsTh: [
      'ค่าส่งอาหารและพัสดุมอเตอร์ไซค์เริ่มต้น 15 บาท (0–1.0 กม.) คิดแบบขั้นบันไดไหลลื่น 7 ช่วง ไม่มีบวกค่าอาหารเพิ่ม',
      'หากร้านพาร์ทเนอร์อยู่ห่างเกิน 25 กม. ระบบจะแจ้งเตือนนอกพื้นที่ส่งทันที เพื่อให้คุณเปลี่ยนเป็นรับเองที่ร้านหรือขยับหมุดก่อนสั่ง',
    ],
    proTipsEn: [
      'Food and motorcycle parcel delivery start at ฿15 (0–1.0 km) using a smooth 7-tier distance table with zero menu markup.',
      'Stores farther than 25 km display an out-of-range warning so you can switch to Self Pick-up or adjust your pin.',
    ],
    deepLinkRoute: '/(customer)',
    deepLinkLabelTh: 'ไปที่หน้าแรก Dumri',
    deepLinkLabelEn: 'Go to Customer Home',
    keywords: ['หน้าแรก', 'gps', 'หมุด', 'แผนที่', 'หมวดหมู่', 'อาหาร', 'ของสด', 'ของชำ', 'วัสดุอุปกรณ์', 'รับเอง', 'home', 'pin', 'categories'],
  },
  {
    id: 'customer_shop',
    app: 'customer',
    order: 2,
    categoryId: 'home_shop',
    categoryLabelTh: 'หน้าแรก & เลือกร้านค้า',
    categoryLabelEn: 'Home & Store Menu',
    screenNameTh: 'หน้าร้านค้า · เลือกเมนู, รับเอง & สั่งล่วงหน้า',
    screenNameEn: 'Storefront · Menu, Pick-up & Pre-order',
    summaryTh: 'ดูรีวิวจริง เลือกวิธีรับอาหาร (เดลิเวอรี/รับเองที่ร้าน) และสั่งล่วงหน้าได้แม้ร้านกำลังปิดอยู่',
    summaryEn: 'Browse live menus, choose Delivery or Self Pick-up, and schedule a Pre-order automatically when a store is closed.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'รูปหน้าร้าน · ถูกใจ · แชร์ & ปุ่ม ? คู่มือ',
        titleEn: 'Cover Photo, Favorite, Share & ? Guide',
        detailTh: 'กดหัวใจบันทึกร้านโปรดไว้เรียกดูเร็วในหน้าเลือกร้าน กดแชร์ส่งต่อลิงก์ร้านให้เพื่อน หรือกดปุ่มวงกลม ? เพื่อดูวิธีใช้งานหน้าร้านทันที',
        detailEn: 'Tap the heart to save favorites, share store details, or tap ? for this screen’s visual instructions.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'สลับเดลิเวอรี หรือ รับเองที่ร้าน (ฟรี ฿0)',
        titleEn: 'Switch Delivery vs Self Pick-up (฿0)',
        detailTh: 'ต้องการแวะรับเองที่หน้าร้าน เลือก "รับเองที่ร้าน (Pick-up)" ค่าจัดส่งเหลือ ฿0 และมีแถบสถานะแจ้งเตือนเมื่อร้านเตรียมอาหารเสร็จ',
        detailEn: 'Choose Self Pick-up for ฿0 delivery fee and receive an instant ready-for-pickup alert from the store.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'ร้านปิดอยู่ก็สั่งได้! สลับเป็น "สั่งล่วงหน้า" อัตโนมัติ',
        titleEn: 'Closed Store Auto-Preorder Mode',
        detailTh: 'เมื่อกดเข้าร้านที่กำลังปิด ระบบสลับแท็บเป็น 📅 สั่งล่วงหน้า ให้อัตโนมัติ เลือกวันวันนี้/พรุ่งนี้ และช่วงเวลาที่ร้านเปิดผ่านดรอปดาวน์ได้ทันที',
        detailEn: 'Entering a closed store automatically switches to Pre-order so you can pick an open-hours slot today or tomorrow.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'เลือกเมนู · ตัวเลือกเสริม & แถบตะกร้าด้านล่าง',
        titleEn: 'Menu Options & Sticky Cart Bar',
        detailTh: 'แตะรายการเพื่อเลือกท็อปปิ้ง/ระดับความหวาน/หมายเหตุ แล้วกดเพิ่มลงตะกร้า ระบบจะโชว์จำนวนและยอดรวมสดที่แถบเหลืองด้านล่าง',
        detailEn: 'Customize options, add cooking notes, and watch live item count and subtotal update in the bottom yellow bar.',
      },
    ],
    proTipsTh: [
      'ออเดอร์สั่งล่วงหน้า ระบบแจ้งเตือนร้านก่อนถึงเวลาและเรียกไรเดอร์เข้ารับก่อนเวลานัดรับ 40 นาทีอัตโนมัติ',
      'ไม่สามารถสั่งพ่วงร้านที่กำลังปิดกับร้านที่เปิดอยู่ในตะกร้าเดียวกันได้ ให้เคลียร์ตะกร้าก่อนสั่งล่วงหน้าร้านปิด',
    ],
    proTipsEn: [
      'Pre-orders alert the store ahead of time and dispatch a rider 40 minutes before your selected receive time.',
      'Closed pre-order stores cannot be bundled with open stores; clear your cart first when switching.',
    ],
    deepLinkRoute: '/(customer)',
    deepLinkLabelTh: 'กลับไปเลือกร้านค้า',
    deepLinkLabelEn: 'Browse Stores',
    keywords: ['ร้านค้า', 'เมนู', 'สั่งล่วงหน้า', 'ร้านปิด', 'รับเอง', 'pickup', 'preorder', 'shop', 'menu', 'ท็อปปิ้ง'],
  },
  {
    id: 'customer_cart_multishop',
    app: 'customer',
    order: 3,
    categoryId: 'cart_pay',
    categoryLabelTh: 'ตะกร้าพ่วง 5 ร้าน & ชำระเงิน',
    categoryLabelEn: '5-Store Bundle & Pay',
    screenNameTh: 'ตะกร้าสินค้า & สั่งพ่วงสูงสุด 5 ร้านในรอบเดียว',
    screenNameEn: 'Cart & Multi-Shop Bundle (Up to 5 Stores)',
    summaryTh: 'รวมอาหารและสินค้าจากร้านที่เปิดอยู่ได้สูงสุด 5 ร้านในรัศมี 5 กม. จ่ายค่าระบบแค่ครั้งเดียว 2 บาท',
    summaryEn: 'Combine up to 5 open stores within 5 km in one order with a single ฿2 platform fee and optimized pickup stops.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ปุ่ม "+ เลือกร้านเพิ่ม" (สูงสุด 5 ร้าน)',
        titleEn: 'Add More Stores (Up to 5 Open Shops)',
        detailTh: 'เฉพาะโหมดเดลิเวอรีและสั่งทันที สามารถกดเลือกเพิ่มร้านที่เปิดอยู่ในระยะห่างกันไม่เกิน 5 กม. แต่ละการ์ดจะโชว์ป้าย +฿5 หรือราคาตามระยะจริงสดๆ',
        detailEn: 'In immediate Delivery mode, tap to add open stores within 5 km. Each card shows live +฿5 / distance-based stop fees.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'เรียงลำดับจุดแวะอัตโนมัติ ไม่ย้อนศร',
        titleEn: 'Auto-Ordered Stops (No Backtracking)',
        detailTh: 'ระบบจัดลำดับจุดรับร้านที่ 1 → 2 → 3 → ... ให้ไรเดอร์วิ่งไปทิศทางเดียวถึงบ้านคุณ และสามารถกด "ลบร้าน" เฉพาะร้านได้ตามต้องการ',
        detailEn: 'Stops are automatically sequenced 1 → 2 → 3 toward your pin. Remove any store individually at any time.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'สูตรค่าส่งพ่วงยุติธรรม + ค่าระบบครั้งเดียว ฿2',
        titleEn: 'Fair Bundle Fee + Single ฿2 System Fee',
        detailTh: 'ค่าส่งหลักคิดตามตาราง 7 ช่วง (อิงระยะไกลสุดของร้านต้นทาง/สุดท้ายถึงคุณ) + ค่าแวะระหว่างร้าน ≤ 1.0 กม. คิด +5฿ | เกิน 1.0 กม. คิด 5฿ + ส่วนเกิน กม. ละ 5฿',
        detailEn: 'Base 7-tier fee (max distance of first/last stop to you) plus inter-shop fee: +฿5 up to 1 km, then +฿5/km.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ปรับจำนวน · ช้อนส้อม & ไปหน้ายืนยันคำสั่งซื้อ',
        titleEn: 'Quantity, Cutlery & Proceed to Checkout',
        detailTh: 'ปรับจำนวน +/- ระบุความต้องการรับช้อนส้อม ตรวจยอดรวมก่อนกดปุ่มเหลือง "ไปหน้ายืนยันคำสั่งซื้อ"',
        detailEn: 'Adjust quantities, toggle cutlery, review the clear subtotal, and proceed to Checkout.',
      },
    ],
    proTipsTh: [
      'หากร้านใดร้านหนึ่งในออเดอร์พ่วงปฏิเสธ ระบบจะตัดคืนเงินเฉพาะร้านนั้นทันทีโดยไม่กระทบออเดอร์ร้านอื่น',
      'ออเดอร์พ่วงตั้งแต่ 3 ร้านขึ้นไป ระบบจะล็อกคิวไรเดอร์ให้ส่งชุดนี้ของคุณจบก่อน ไม่รับงานอื่นซ้อน',
    ],
    proTipsEn: [
      'If one store rejects its part of a bundle, only that store is refunded without canceling the other stores.',
      'Bundles with 3+ stores lock the rider’s queue so your order is prioritized with zero extra stacking.',
    ],
    deepLinkRoute: '/cart',
    deepLinkLabelTh: 'เปิดตะกร้าสินค้า',
    deepLinkLabelEn: 'Open Cart',
    keywords: ['ตะกร้า', 'สั่งพ่วง', 'หลายร้าน', '5 ร้าน', '5 กม', 'ค่าส่ง', 'ค่าระบบ', 'cart', 'bundle', 'multishop'],
  },
  {
    id: 'customer_checkout',
    app: 'customer',
    order: 4,
    categoryId: 'cart_pay',
    categoryLabelTh: 'ตะกร้าพ่วง 5 ร้าน & ชำระเงิน',
    categoryLabelEn: '5-Store Bundle & Pay',
    screenNameTh: 'ยืนยันคำสั่งซื้อ · QR พร้อมเพย์, เงินสด & เหรียญดำริ',
    screenNameEn: 'Checkout · PromptPay QR, Cash & DUMRI Coins',
    summaryTh: 'เลือกวิธีชำระเงิน ใช้เหรียญดำริเป็นส่วนลด และกำหนดจุดวางอาหารหากไม่สะดวกออกมารับเอง',
    summaryEn: 'Choose PromptPay QR or Cash (≤฿500), apply DUMRI Coin discounts, and pick handoff vs unattended drop-off.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'เลือกเวลารับ & ตรวจหมุดจัดส่งให้ตรงหน้าบ้าน',
        titleEn: 'Receive Time & Final Delivery Pin',
        detailTh: 'ตรวจสอบว่าเป็นสั่งทันทีหรือสั่งล่วงหน้า เลือกที่อยู่จากที่บันทึกไว้หรือขยับหมุดให้ตรงจุดรับ พร้อมใส่หมายเหตุจุดสังเกตให้ไรเดอร์',
        detailEn: 'Confirm Order Now vs Pre-order, select a saved address or fine-tune the pin, and add helpful landmarks.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'เลือกชำระ PromptPay QR หรือ เงินสด (ไม่เกิน ฿500)',
        titleEn: 'PromptPay QR vs Cash (≤ ฿500 Cap)',
        detailTh: 'งานอาหารและพัสดุเลือกจ่ายเงินสดได้ไม่เกิน 500 บาท (สั่งพ่วงหลายร้านจ่ายรวม QR ใบเดียวสะดวกสุด) พร้อมระบบตรวจสลิป SHA-256 อัตโนมัติกันสลิปซ้ำ',
        detailEn: 'Food & parcel cash orders are capped at ฿500. Multi-shop bundles use one combined PromptPay QR with auto slip verification.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'ใช้เหรียญดำริแลกส่วนลดค่าอาหาร/ค่าส่ง',
        titleEn: 'Redeem DUMRI Coins for Discounts',
        detailTh: 'หากมีเหรียญดำริสะสม สามารถเปิดใช้ส่วนลดในรายการชำระผ่านพร้อมเพย์ QR ได้ทันที (ค่าเริ่มต้น: ยอดขั้นต่ำ 100฿, สูงสุด 2 เหรียญ/ออเดอร์, มูลค่าสูงสุด 5฿/เหรียญ) เห็นส่วนลดชัดเจนก่อนกดยืนยัน',
        detailEn: 'Redeem DUMRI Coins on PromptPay QR orders (default: min order ฿100, up to 2 coins/order, max ฿5/coin) with the discount shown clearly before confirming.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'วิธีรับอาหาร: รับกับมือ หรือ ฝากวางไว้ (ส่งรูปแชท)',
        titleEn: 'Handoff vs Leave at Spot (Chat Photo)',
        detailTh: 'หากไม่อยู่หน้าบ้าน เลือก "ฝากวางไว้" ไรเดอร์จะวางตามจุดที่ระบุ ถ่ายรูปสดส่งเข้าแชทอัตโนมัติ และปิดงานได้เรียบร้อย',
        detailEn: 'Choose Leave at Spot when busy so the rider places your order safely, sends a live proof photo to chat, and completes delivery.',
      },
    ],
    proTipsTh: [
      'กรณียอดอาหาร/พัสดุเกิน 500 บาท หรือเบอร์ที่เคยถูกปลดแบนแบบบังคับโอน ระบบจะให้ชำระผ่าน PromptPay QR เท่านั้น',
      'ออเดอร์อาหาร/ร้านค้าพาร์ทเนอร์ที่มี GP สำเร็จ ยอดสินค้า ≥ 200 บาท (ไม่รวมค่าส่งและบริการ GP 0%) สะสมครบทุก 10 ออเดอร์ รับฟรี 1 เหรียญดำริ (เพดานทั้งระบบ 1,000,000 เหรียญ)',
    ],
    proTipsEn: [
      'Food/parcel orders above ฿500 (or accounts unbanned as QR-only) require PromptPay QR payment.',
      'Earn 1 DUMRI Coin for every 10 completed GP-bearing partner store/food orders with goods subtotal ≥ ฿200 (excludes delivery fees & 0%-GP services; capped at 1,000,000 coins system-wide).',
    ],
    deepLinkRoute: '/checkout',
    deepLinkLabelTh: 'ไปหน้ายืนยันคำสั่งซื้อ',
    deepLinkLabelEn: 'Go to Checkout',
    keywords: ['ชำระเงิน', 'จ่ายเงิน', 'qr', 'พร้อมเพย์', 'เงินสด', '500', 'เหรียญดำริ', 'ส่วนลด', 'ฝากวาง', 'checkout', 'promptpay', 'coin'],
  },
  {
    id: 'customer_order_tracking',
    app: 'customer',
    order: 5,
    categoryId: 'tracking',
    categoryLabelTh: 'ติดตามออเดอร์ & แชทสด',
    categoryLabelEn: 'Tracking & Live Chat',
    screenNameTh: 'ติดตามออเดอร์สด · แผนที่ไรเดอร์, แชท & ยกเลิก',
    screenNameEn: 'Live Order Tracking · Map, Chat & Cancel',
    summaryTh: 'ดูตำแหน่งไรเดอร์สดเมื่อใกล้ถึง แชท-โทรแยกห้องร้านค้าและไรเดอร์ และตรวจสอบรูปหลักฐานส่งมอบ',
    summaryEn: 'Watch your rider live as they approach, use isolated chats/calls for store vs rider, and view delivery proof photos.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'แถบสถานะเรียลไทม์ & เวลานับถอยหลังเตรียมอาหาร',
        titleEn: 'Live Status & Prep SLA Countdown',
        detailTh: 'ติดตามตั้งแต่รอร้านยืนยัน กำลังปรุง อาหารพร้อม จนถึงส่งมอบ พร้อมตัวนับเวลาเตรียมอาหารที่ซิงก์ตรงกับฝั่งร้านค้า',
        detailEn: 'Track every stage from placed to delivered with a live prep countdown synced to the store.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'แผนที่ติดตามไรเดอร์อัตโนมัติเมื่อใกล้ถึง',
        titleEn: 'Proximity Live Rider Map',
        detailTh: 'เมื่อไรเดอร์เข้าใกล้ภายใน 2 นาที หรือ ≤ 300 ม. แผนที่สดจะขยายให้เห็นไอคอนไรเดอร์วิ่งตามเส้นทางจริงแบบอัตโนมัติ พร้อมปุ่มรีเฟรช/กางเต็มจอ',
        detailEn: 'When the rider is within ~2 min or 300 m, the live map automatically opens with real-time rider movement.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'แยกห้องแชทและโทรหา "ร้านค้า" กับ "ไรเดอร์" ชัดเจน',
        titleEn: 'Isolated Store vs Rider Chat & Call',
        detailTh: 'ข้อความและสายโทรแยกห้องกันเด็ดขาด (ห้องร้านค้าเปิดทันที ห้องไรเดอร์เปิดเมื่อมีไรเดอร์รับงานแล้ว) รองรับรูปถ่ายยืนยันการวางของในแชท',
        detailEn: 'Store and rider chats are strictly separated. Rider chat unlocks once assigned and receives live drop-off proof photos.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ยกเลิกก่อนร้านรับ · ดูรูปหลักฐาน & ให้คะแนนรีวิว',
        titleEn: 'Pre-Accept Cancel, Proof Photo & Review',
        detailTh: 'ยกเลิกออเดอร์ได้เฉพาะก่อนร้านกดรับเท่านั้น เมื่อส่งสำเร็จเปิดดูรูปหลักฐานเต็มจอ กดรีวิวให้ดาว หรือยื่นขอคืนเงินหากมีปัญหา',
        detailEn: 'Orders can only be canceled before merchant acceptance. After delivery, inspect the proof photo and leave a rating.',
      },
    ],
    proTipsTh: [
      'หากไรเดอร์โทรหาแล้วคุณไม่สะดวกลงมารับ ให้พิมพ์แจ้งในแชทว่าให้วางของตรงไหน ไรเดอร์จะถ่ายรูปส่งลงแชทแล้วปิดงานให้ทันที',
      'กรณีลูกค้าไม่รับสายและไม่ตอบแชทครบ 3 สาย + รอครบ 10 นาทีตาม GPS จริง ไรเดอร์ต้องนำของคืนร้าน ระบบแจ้งเตือนลูกค้า (1/3, 2/3, 3/3) และแบนเบอร์เมื่อไม่รับของติดต่อกันครบ 3 ครั้ง (รับของสำเร็จคั่นกลางรีเซ็ตเป็น 0)',
    ],
    proTipsEn: [
      'If you cannot come down when the rider arrives, message your drop-off spot in chat so they can leave it with a photo proof.',
      'Unreachable orders (3 calls + 10 min wait at real GPS) are returned to the store; each no-show notifies the customer (1/3, 2/3, 3/3) and 3 consecutive no-shows trigger a phone ban (reset to 0 upon a successful delivery).',
    ],
    deepLinkRoute: '/(customer)/orders',
    deepLinkLabelTh: 'ดูรายการสั่งซื้อของฉัน',
    deepLinkLabelEn: 'View My Orders',
    keywords: ['ติดตาม', 'แผนที่', 'แชท', 'โทร', 'ยกเลิก', 'รูปหลักฐาน', 'รีวิว', 'order', 'tracking', 'chat', 'call', 'cancel'],
  },
  {
    id: 'customer_passenger_ride',
    app: 'customer',
    order: 6,
    categoryId: 'ride_services',
    categoryLabelTh: 'เรียกรถส่งคน · ส่งพัสดุ · ซัก-อบผ้า',
    categoryLabelEn: 'Ride · Parcel · Laundry',
    screenNameTh: 'เรียกรถรับ-ส่งผู้โดยสาร (งานส่งคน • มอเตอร์ไซค์ & รถยนต์ 4 ที่นั่ง)',
    screenNameEn: 'Passenger Ride (Motorcycle & 4-Seat Car)',
    summaryTh: 'เลือกจุดรับ-ปลายทางจากช่องค้นหาหรือเลื่อนหมุดบนแผนที่ ราคาโปร่งใสไม่คูณพุ่ง และจ่ายเงินสดได้ไม่จำกัดเพดาน',
    summaryEn: 'Search or pin pickup and drop-off points on the map with transparent fares, zero surge multipliers, and uncapped cash payment.',
    phaseBadgeTh: 'เปิดตามพื้นที่ / รอใบอนุญาตขนส่ง (DLT)',
    phaseBadgeEn: 'Regional Rollout / Pending DLT License',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'จุดรับ GPS อัตโนมัติ & ค้นหา/ปักหมุดปลายทางบนแมพ',
        titleEn: 'Auto GPS Pickup & Map Destination Picker',
        detailTh: 'ระบบจับพิกัดปัจจุบันเป็นจุดรับให้อัตโนมัติ พิมพ์ค้นหาปลายทางหรือกดปุ่ม "แผนที่" ลากหมุดตรงหน้าอาคารพร้อมดูเส้นทางสีเหลืองสด',
        detailEn: 'GPS auto-fills pickup. Search a destination or drag the map pin to the exact entrance with a live yellow route preview.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'เลือกมอเตอร์ไซค์ (20฿) หรือ รถยนต์ 4 ที่นั่ง (35฿)',
        titleEn: 'Motorcycle (฿20) or 4-Seat Car (฿35)',
        detailTh: 'มอเตอร์ไซค์เริ่ม 20฿ (1 กม. แรก +5฿/กม.) • รถยนต์เริ่ม 35฿ (1 กม. แรก +10฿/กม.) + ค่าระบบ 2฿ ไม่มีราคาพุ่งคูณหลายเท่า',
        detailEn: 'Bike starts at ฿20 (+฿5/km after 1 km); Car starts at ฿35 (+฿10/km after 1 km) + ฿2 fee with zero surge pricing.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'งานรับ-ส่งคน จ่ายเงินสดไม่จำกัดเพดาน หรือ QR พร้อมเพย์',
        titleEn: 'Uncapped Cash or PromptPay QR (+ Coins)',
        detailTh: 'เฉพาะบริการรับ-ส่งผู้โดยสาร สามารถจ่ายเงินสดได้เต็มยอดโดยไม่ติดเพดาน 500฿ หรือเลือกสแกน PromptPay QR พร้อมใช้เหรียญดำริลดได้',
        detailEn: 'Passenger rides have no ฿500 cash cap. You can also pay via PromptPay QR and apply DUMRI Coin discounts.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'การ์ดข้อมูลคนขับ · ทะเบียนรถ & ติดตามรถสด',
        titleEn: 'Matched Driver Card & Live Tracking',
        detailTh: 'หลังจับคู่จะแสดงรูป ทะเบียน รุ่นรถ คะแนนรีวิว ปุ่มแชท/โทรตรง และแผนที่สดติดตามคนขับตั้งแต่วินาทีที่คนขับกดรับงาน',
        detailEn: 'Once matched, view driver photo, plate, model, chat/call controls, and live map tracking right from acceptance.',
      },
    ],
    proTipsTh: [
      'เมนูเรียกรถรับ-ส่งผู้โดยสารจะเปิดให้บริการรายพื้นที่หลังได้รับอนุญาตจากกรมการขนส่งทางบก (DLT) เรียบร้อยแล้ว',
      'กดปุ่ม "? คู่มือ" ในหน้าจอปิดชั่วคราวหรือหน้าระหว่างเรียกรถได้ตลอดโดยไม่หลุดจากเส้นทางที่เลือกไว้',
    ],
    proTipsEn: [
      'Passenger rides unlock regionally once DLT licensing is complete.',
      'Tap ? Guide from either the paused gate or active booking screen anytime.',
    ],
    deepLinkRoute: '/ride',
    deepLinkLabelTh: 'ไปที่หน้าเรียกรถรับ-ส่งผู้โดยสาร',
    deepLinkLabelEn: 'Open Passenger Ride',
    keywords: ['เรียกรถ', 'งานส่งคน', 'รับส่งคน', 'ผู้โดยสาร', 'วิน', 'มอเตอร์ไซค์', 'รถยนต์', '20 บาท', '35 บาท', 'ไม่จำกัดเงินสด', 'dlt', 'ride', 'passenger'],
  },
  {
    id: 'customer_ride_parcel',
    app: 'customer',
    order: 7,
    categoryId: 'ride_services',
    categoryLabelTh: 'เรียกรถส่งคน · ส่งพัสดุ · ซัก-อบผ้า',
    categoryLabelEn: 'Ride · Parcel · Laundry',
    screenNameTh: 'ส่งพัสดุด่วน (Express • ตาราง 7 ช่วงเริ่ม 15฿ + คิดน้ำหนัก)',
    screenNameEn: 'Express Parcel (7-Tier from ฿15 + Weight)',
    summaryTh: 'ส่งของด่วนในพื้นที่เลือกได้ทั้งมอเตอร์ไซค์และรถยนต์ คำนวณค่าส่งตามระยะจริงและน้ำหนักส่วนเกินโปร่งใส',
    summaryEn: 'Send local parcels by motorcycle or car with transparent 7-tier distance and overweight pricing.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ปักหมุดจุดรับ-จุดส่งพัสดุ & เบอร์โทรผู้รับจริง',
        titleEn: 'Pickup/Drop Pins & Recipient Contact',
        detailTh: 'ระบุหมุดรับของและปลายทางให้แม่นยำพร้อมเบอร์โทรผู้รับที่ติดต่อได้จริง เพื่อให้ไรเดอร์ประสานการส่งมอบรวดเร็ว',
        detailEn: 'Pin exact pickup and drop-off locations and include an active recipient phone number.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'มอเตอร์ไซค์ (ตาราง 7 ช่วงเริ่ม 15฿) vs รถยนต์ (35฿)',
        titleEn: 'Bike (7-Tier from ฿15) vs Car (฿35)',
        detailTh: 'มอเตอร์ไซค์ส่งของอิงตารางค่าส่งอาหาร 7 ช่วงเริ่ม 15฿ • รถยนต์ส่งของเริ่ม 35฿ (1 กม. แรก +10฿/กม.) คุ้มค่าไม่เอาเปรียบคนขับ',
        detailEn: 'Bike parcels follow the 7-tier food delivery table starting at ฿15; Car parcels start at ฿35 (+฿10/km after 1 km).',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'เกณฑ์น้ำหนัก: ฟรี ≤ 20 กก. • เกินคิด +5฿/กก.',
        titleEn: 'Weight Rule: Free ≤ 20 kg • +฿5/kg Extra',
        detailTh: 'เลือกช่วงน้ำหนักผ่าน Dropdown หรือกรอกเลขจริง น้ำหนักเกิน 20 กก. ระบบบวก +5฿/กก. และแนะนำเปลี่ยนเป็นรถยนต์อัตโนมัติ',
        detailEn: 'Use the weight dropdown or enter exact kg. Over 20 kg adds +฿5/kg and auto-suggests switching to Car.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'จำกัดเงินสด ≤ 500฿ & ถ่ายรูปหลักฐานรับ-ส่งทุกชิ้น',
        titleEn: 'Cash Cap ≤ ฿500 & Pickup/Drop Proof Photos',
        detailTh: 'งานส่งพัสดุเก็บเงินสดไม่เกิน 500฿ (เกินให้ชำระ PromptPay QR) พร้อมบังคับถ่ายรูปสดทั้งตอนรับพัสดุและตอนส่งถึงมือผู้รับ',
        detailEn: 'Parcel COD is capped at ฿500 (QR above ฿500) with mandatory live pickup and delivery proof photos.',
      },
    ],
    proTipsTh: [
      'กรุณาแพ็กพัสดุที่แตกหักง่ายให้แน่นหนาและห้ามส่งสิ่งของผิดกฎหมายหรือวัตถุอันตราย',
      'ตรวจสอบหมุดผู้รับและแจ้งปลายทางเตรียมรับสายก่อนเรียกไรเดอร์เพื่อลดการตีกลับ',
    ],
    proTipsEn: [
      'Pack fragile items securely and never ship prohibited or hazardous goods.',
      'Notify the recipient ahead of arrival so handoff goes smoothly.',
    ],
    deepLinkRoute: '/ride?service=parcel',
    deepLinkLabelTh: 'เปิดหน้าส่งพัสดุด่วน (Express)',
    deepLinkLabelEn: 'Open Express Parcel',
    keywords: ['ส่งพัสดุ', 'ส่งของ', 'express', 'น้ำหนัก', '20 กก', '5 บาท', '15 บาท', '500', 'parcel', 'weight'],
  },
  {
    id: 'customer_laundry',
    app: 'customer',
    order: 8,
    categoryId: 'ride_services',
    categoryLabelTh: 'เรียกรถส่งคน · ส่งพัสดุ · ซัก-อบผ้า',
    categoryLabelEn: 'Ride · Parcel · Laundry',
    screenNameTh: 'บริการซัก-อบผ้า 2 ขา · เลือกถัง & จ่าย QR ทันที',
    screenNameEn: '2-Leg Laundry · Drum Picker & Instant QR',
    summaryTh: 'เลือกขนาดถังและซองน้ำยาของร้าน สั่งปุ๊บสแกนจ่าย QR ทันที และชำระส่วนต่าง -DIFF ได้หากผ้าเกินน้ำหนัก',
    summaryEn: 'Pick your washer’s drum size and detergent sachets, pay PromptPay QR instantly on ordering, and handle any overweight -DIFF QR seamlessly.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'เลือกร้านซักผ้า/พาร์ทเนอร์ผ่าน KYC & พิกัดรับผ้า',
        titleEn: 'KYC-Verified Washer & Pickup Pin',
        detailTh: 'เลือกจากร้านดูแลเองหรือพาร์ทเนอร์อิสระ @ ตู้สะดวกซัก 24 ชม. ผ่าน Dropdown กะทัดรัด ระบบคำนวณค่าส่ง 2 ขา (ขารับ + ขาส่งคืน) ให้ชัดเจน',
        detailEn: 'Choose a verified laundry shop or KYC partner from the dropdown with clear 2-leg pickup and return delivery fees.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'เลือกขนาดถังซัก-อบ & ซองน้ำยาเองได้ตั้งแต่แรก',
        titleEn: 'Select Drum Size & Detergent Sachets',
        detailTh: 'ร้านซักตั้งขนาดถัง น้ำหนัก และราคาไว้ชัดเจน — ค่าบริการคนซัก ซัก-อบ 25฿ / ซัก-อบ-พับ 35฿ (GP ค่าตู้และซองน้ำยา 0% • ค่าระบบ 2฿) เลือกขนาดถังและน้ำยาแล้วเห็นยอดรวมทันที',
        detailEn: 'Pick from configured drum tiers and sachets — washer service ฿25 (wash-dry) / ฿35 (wash-dry-fold) (0% GP on machine coins & sachets • ฿2 platform fee).',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'สั่งปุ๊บเปิด QR พร้อมเพย์จ่ายได้ทันที',
        titleEn: 'Instant PromptPay QR Right After Order',
        detailTh: 'ไม่ต้องรอร้านกดส่งบิลรอบแรก เมื่อผ้าถึงร้านและชำระ QR แล้ว คนซักจะถ่ายรูปนำผ้าลงถังและเริ่มซักพร้อมตัวนับเวลาถอยหลังให้ทันที',
        detailEn: 'Scan the PromptPay QR immediately after placing the order so washing starts the moment your basket arrives.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ถ้าน้ำหนักเกิน: แจ้งปรับราคา & QR ส่วนต่าง (-DIFF)',
        titleEn: 'Overweight Adjustment & -DIFF QR',
        detailTh: 'หากร้านแจ้งว่าผ้าหนักเกินถังที่เลือก (ยังไม่จ่าย = อัปเดต QR เดิม • จ่ายแล้ว = เปิด QR ส่วนต่าง -DIFF) ต้องชำระส่วนต่างให้ครบก่อนไรเดอร์ขา 2 นำผ้าคืน',
        detailEn: 'If actual weight exceeds the drum, an unpaid QR updates in place or a separate -DIFF QR opens to settle before Leg 2 return.',
      },
    ],
    proTipsTh: [
      'ในหน้าติดตามออเดอร์ซักผ้า มีภาพถ่ายหลักฐานครบ 6 ขั้นตอน ตั้งแต่ตะกร้าก่อนส่ง ไรเดอร์ขา 1 คนซักลงถัง แพ็กถุง จนถึงไรเดอร์ขา 2 ส่งมอบถึงมือ',
      'ค่าส่งน้ำหนักผ้าส่วนเกินจากเกณฑ์จะแสดงแยกชัดเจนในใบสรุปยอดก่อนยืนยันเสมอ',
    ],
    proTipsEn: [
      'Order tracking displays up to 6 proof photos covering basket pickup, machine loading, clean packing, and doorstep return.',
      'Any overweight delivery fee adjustment is clearly itemized before confirmation.',
    ],
    deepLinkRoute: '/laundry',
    deepLinkLabelTh: 'เปิดบริการซัก-อบผ้า',
    deepLinkLabelEn: 'Open Laundry Service',
    keywords: ['ซักผ้า', 'อบผ้า', 'ถังซัก', 'น้ำยา', 'diff', 'ส่วนต่าง', '25 บาท', '35 บาท', 'laundry', 'wash', 'dry'],
  },
  {
    id: 'customer_sos_emergency',
    app: 'customer',
    order: 9,
    categoryId: 'sos_community',
    categoryLabelTh: 'แจ้งเหตุฉุกเฉิน SOS & บริการชุมชน',
    categoryLabelEn: 'Emergency SOS & Community',
    screenNameTh: 'แจ้งเหตุฉุกเฉิน SOS กู้ชีพ & แชร์พิกัดสดทุก 5 วินาที',
    screenNameEn: 'Emergency SOS Rescue & 5s Live GPS',
    summaryTh: 'โทรสายด่วนรัฐ 1669/191 ได้ทันที พร้อมส่งสัญญาณ SOS อุบัติเหตุและพิกัด GPS สดถึงอาสาสมัครกู้ชีพในพื้นที่',
    summaryEn: 'Instant 1669/191 emergency hotlines plus live accident SOS dispatch with 5-second GPS streaming to local rescue volunteers.',
    phaseBadgeTh: 'ระบบฉุกเฉิน • เปิดตามพื้นที่ความพร้อม',
    phaseBadgeEn: 'Emergency Module • Regional Rollout',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'สายด่วนรัฐโทรออกทันที (1669 / 191) & แจ้งเหตุแทนผู้อื่น',
        titleEn: 'State Hotlines (1669 / 191) & Bystander SOS',
        detailTh: 'กดโทร 1669 (กู้ชีพ) หรือ 191 (เหตุด่วน) ได้ตลอดแม้ยังไม่เปิดโซน และใช้สวิตช์ Bystander SOS เพื่อแจ้งเหตุแทนผู้ประสบเหตุที่ไม่สามารถใช้มือถือได้',
        detailEn: 'Call 1669 or 191 anytime, even before regional activation. Toggle Bystander SOS when reporting on someone else’s behalf.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'พิมพ์อาการ/ถ่ายรูปจุดเกิดเหตุ + Dropdown รถ/ผู้บาดเจ็บ',
        titleEn: 'Details or Photo + Vehicle/Injured Dropdowns',
        detailTh: 'ระบุรายละเอียดหรือถ่ายรูปอย่างน้อย 1 อย่าง เลือกจำนวนรถ/ผู้บาดเจ็บผ่าน Dropdown (ไม่บังคับ) ตรวจหมุดและกดยืนยัน มี AI ช่วยคัดกรองความรุนแรง',
        detailEn: 'Add a description or scene photo, optional vehicle/injury counts via dropdown, verify the map pin, and confirm.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'แชร์พิกัด GPS ทุก 5 วินาที • ขยายรัศมี 10 กม. → 30 กม.',
        titleEn: '5s Live GPS • Auto-Expand 10 km → 30 km',
        detailTh: 'หลังส่งเหตุ ระบบส่งเสียงไซเรนปลุกอาสากู้ชีพในรัศมี 10 กม. พร้อมพิกัดสดทุก 5 วินาที หากเกิน 2 นาทียังไม่มีคนรับจะขยายเป็น 30 กม. อัตโนมัติ',
        detailEn: 'Alerts nearby rescue volunteers within 10 km with 5s live GPS. Unclaimed cases auto-expand to 30 km after 2 minutes.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'กฎก่อนยกเลิก: โทรตรงผู้รับเคสก่อน (ข้อ 31) & ลบข้อมูล 90 วัน',
        titleEn: 'Call-Before-Cancel Rule & 90-Day PDPA Purge',
        detailTh: 'หากมีอาสากู้ชีพรับเคสแล้ว ต้องกดโทรตรงติดต่อผู้รับเคสก่อนจึงจะยกเลิกได้ เมื่อปิดเคสระบบหยุดส่ง GPS ทันที และลบข้อมูลตาม PDPA ใน 90 วัน',
        detailEn: 'Once a responder accepts, you must call them directly before cancelling. GPS stops immediately on closure (90-day retention).',
      },
    ],
    proTipsTh: [
      'หากเป็นเหตุอันตรายถึงชีวิต กรุณาโทร 1669 หรือ 191 ควบคู่ไปกับการส่งสัญญาณ SOS เสมอ',
      'ระบบในเฟสนี้เปิดเฉพาะโมดูลอุบัติเหตุ/กู้ชีพ (ยังรอความพร้อมข้อตกลงท้องถิ่นสำหรับโมดูลแจ้งเหตุร้ายตำรวจ)',
    ],
    proTipsEn: [
      'For life-threatening emergencies, always call 1669 or 191 immediately alongside SOS dispatch.',
      'Phase 1 focuses strictly on accident/medical rescue volunteer dispatch.',
    ],
    deepLinkRoute: '/sos',
    deepLinkLabelTh: 'ไปที่หน้าแจ้งเหตุฉุกเฉิน SOS',
    deepLinkLabelEn: 'Open Emergency SOS',
    keywords: ['sos', 'ฉุกเฉิน', 'กู้ชีพ', 'อุบัติเหตุ', '1669', '191', '5 วินาที', '10 กม', '30 กม', 'bystander', 'emergency'],
  },
  {
    id: 'customer_community_services',
    app: 'customer',
    order: 10,
    categoryId: 'sos_community',
    categoryLabelTh: 'แจ้งเหตุฉุกเฉิน SOS & บริการชุมชน',
    categoryLabelEn: 'Emergency SOS & Community',
    screenNameTh: 'บริการชุมชน & ห้องข้อตกลงช่างประจำถิ่น (ตัวกลางฟรี 0฿ • ห้ามมัดจำ)',
    screenNameEn: 'Community Services & Chat Agreements (0฿ • No Deposit)',
    summaryTh: 'ค้นหาช่างประจำถิ่น 6 หมวดในรัศมี 15 กม. ตกลงงานผ่านแชท แนบรูปก่อน-หลังทำ และจ่ายเงินเมื่อเสร็จงานเท่านั้น',
    summaryEn: 'Find local technicians across 6 categories within 15 km, agree in chat with before/after photos, and pay only upon completion.',
    phaseBadgeTh: 'เปิดตามพื้นที่ • ตัวกลางฟรี 0฿',
    phaseBadgeEn: 'Regional Rollout • 0฿ Fee',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ค้นหาช่าง 6 หมวด (15 กม.) & 🚨 โหมดเร่งด่วน',
        titleEn: '6 Categories (15 km) & Emergency Sort',
        detailTh: 'กรองช่างปะยาง ประปา/ไฟ แอร์ เกษตรด่วน ไอที และแรงงานทั่วไปผ่าน Dropdown เปิดโหมดเร่งด่วนเพื่อเรียงช่างใกล้พิกัดที่สุดก่อน',
        detailEn: 'Filter 6 local categories via dropdown and toggle Emergency mode to sort nearest available technicians first.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'กฎเหล็กข้อ 24: ตัวกลางฟรี 0 บาท & ห้ามโอนมัดจำเด็ดขาด',
        titleEn: 'Rule #24: 0฿ Fee & Strictly Zero Deposits',
        detailTh: 'DUMRI เป็นตัวกลางให้ฟรี 0 บาท ห้ามโอนมัดจำล่วงหน้าให้ช่างทุกกรณี จ่ายค่าจ้างเมื่อเสร็จงานเท่านั้น พบเรียกมัดจำกดรายงานลบบัญชีถาวรทันที',
        detailEn: 'Zero platform fee and zero upfront deposits. Pay only when work is done; report deposit requests for permanent removal.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'ห้องข้อตกลงงาน · ราคาตกลง · รูปก่อนทำ-หลังทำ',
        titleEn: 'Agreement Chat & Before/After Photos',
        detailTh: 'โทรตรงและส่งข้อความตกลงราคา/วันนัดในห้องข้อตกลง ช่างแนบรูปก่อนและหลังทำงานไว้เป็นหลักฐาน ยกเลิกหลังช่างรับงานเกิน 10 นาทีนับเตือนครบ 3 ครั้งระงับ 3 เดือน',
        detailEn: 'Confirm price and date in chat with before/after photos. Late cancellations (>10 min after acceptance) carry a 3-strike 3-month ban.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'รีวิวสองทาง Blind Review & ปลดสถานะช่างเป็น "ว่าง"',
        titleEn: 'Blind Review & Unlock Technician Availability',
        detailTh: 'เมื่อเสร็จงานทั้งลูกค้าและช่างต่างให้คะแนนกัน (เปิดแสดงคะแนนพร้อมกันเพื่อความยุติธรรม) แล้วคืนสถานะช่างให้กลับมารับงานใหม่ได้',
        detailEn: 'Both sides submit blind reviews revealed together, returning the technician back to Available status.',
      },
    ],
    proTipsTh: [
      'งานบริการชุมชนเน้นงานขนาดเล็ก–กลางที่ทำจบในวันเดียว และยอดค่าจ้างไม่นับรวมในระบบสะสมเหรียญดำริ',
      'บันทึกหลักฐานการตกลงราคาไว้ในห้องแชทก่อนให้ช่างเริ่มงานทุกครั้งเพื่อป้องกันความเข้าใจคลาดเคลื่อน',
    ],
    proTipsEn: [
      'Community jobs focus on same-day small/medium tasks and do not count toward DUMRI Coin accumulation.',
      'Always confirm the agreed scope and price inside the agreement chat before work starts.',
    ],
    deepLinkRoute: '/community',
    deepLinkLabelTh: 'ไปที่หน้าบริการชุมชน',
    deepLinkLabelEn: 'Open Community Services',
    keywords: ['บริการชุมชน', 'ช่าง', 'ซ่อมบ้าน', 'ปะยาง', 'ล้างแอร์', '0 บาท', 'ห้ามมัดจำ', 'มัดจำ', 'ข้อตกลง', 'blind review', 'community'],
  },
  {
    id: 'customer_volunteer_sos',
    app: 'customer',
    order: 11,
    categoryId: 'sos_community',
    categoryLabelTh: 'แจ้งเหตุฉุกเฉิน SOS & บริการชุมชน',
    categoryLabelEn: 'Emergency SOS & Community',
    screenNameTh: 'โปรไฟล์ช่างประจำถิ่น & อาสากู้ชีพรับเคสฉุกเฉิน SOS',
    screenNameEn: 'Technician Profile & Rescue Volunteer SOS Queue',
    summaryTh: 'สมัครเป็นช่างชุมชนหรืออาสากู้ชีพ (ไรเดอร์ใช้ KYC เดิมอนุมัติทันที) พร้อมคิวรับเหตุ SOS และนำทางพิกัดสด 5 วินาที',
    summaryEn: 'Register as a local technician or rescue volunteer (fast-tracked for approved riders) with a live SOS queue and 5s GPS Google Maps nav.',
    phaseBadgeTh: 'เปิดตามพื้นที่ • ฟรีค่าธรรมเนียม 0฿',
    phaseBadgeEn: 'Regional Rollout • 0฿ Platform Fee',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'สมัคร & ยืนยันตัวตน (ไรเดอร์ใช้ KYC เดิม • ห้ามซ้อน < 200 ม.)',
        titleEn: 'KYC Registration (Rider Reuse • 200m Guard)',
        detailTh: 'ไรเดอร์ที่ผ่านอนุมัติแล้วใช้ KYC เดิมได้เลย งานเฉพาะทาง/กู้ชีพแนบใบอบรม ระบบลบรูปบัตรประชาชนทันทีหลังอนุมัติ และกันออนไลน์หมวดเดียวกันซ้อนต่ำกว่า 200 ม.',
        detailEn: 'Approved riders reuse existing KYC. Specialized/rescue roles attach training certificates; ID photos purge after approval.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'เสียงไซเรนฉุกเฉิน SOS แยกจากเสียงออเดอร์ 100%',
        titleEn: 'Distinct 2-Tone SOS Siren & Voice Alert',
        detailTh: 'เมื่อมีเหตุฉุกเฉินในพื้นที่ แอปดังเสียงไซเรน 2 ความถี่ตามด้วยเสียงพูดไทยสรุปจุดเกิดเหตุ แยกขาดจากเสียงรับออเดอร์อาหาร',
        detailEn: 'Incoming SOS incidents trigger a distinct 2-tone siren plus Thai speech summary, completely separate from order chimes.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'คิวเคส SOS สด · โหมดมอไซค์/รถยนต์ & นำทางพิกัด 5 วินาที',
        titleEn: 'Live SOS Queue & 5s GPS Google Maps Nav',
        detailTh: 'ดูรูปจุดเกิดเหตุและสรุป AI เลือกโหมด "มอเตอร์ไซค์" หรือ "รถยนต์/กู้ชีพ" แล้วกดนำทาง Google Maps ซึ่งดึงพิกัด 5 วินาทีล่าสุดแม่นยำ',
        detailEn: 'Inspect scene photo and AI summary, pick Bike or Car/Rescue mode, and launch Google Maps from the latest 5s GPS ping.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'อัปเดตสถานะช่วยเหลือหน้างานจนปิดเคส',
        titleEn: 'Update Rescue Status Through Closure',
        detailTh: 'กด "รับเคส" → "ถึงจุดเกิดเหตุ" → "ช่วยเหลือเสร็จสิ้น" (หรือ "แจ้งเหตุเท็จ") เพื่อให้ศูนย์เฝ้าดูบันทึกเวลาและหยุด GPS ผู้แจ้งทันที',
        detailEn: 'Progress the case from Accepted → Arrived → Resolved (or False Alarm) to log timestamps and stop the caller’s live GPS.',
      },
    ],
    proTipsTh: [
      'ไม่มีค่าธรรมเนียมแพลตฟอร์มและไม่มีโควตารายวัน แต่ต้องกดยอมรับคำมั่นไม่เรียกเก็บเงินมัดจำจากลูกค้า',
      'หากแอดมินส่งคำขอให้แก้ไขเอกสาร จะมีแถบสีเหลืองแจ้งเหตุผลชัดเจนด้านบนโปรไฟล์ให้แนบใหม่ได้ทันที',
    ],
    proTipsEn: [
      'Zero platform fees and no daily quotas; providers pledge zero upfront deposits.',
      'If an admin requests KYC revisions, the exact reason appears at the top of your profile.',
    ],
    deepLinkRoute: '/community-profile',
    deepLinkLabelTh: 'ไปที่โปรไฟล์ช่าง & อาสากู้ชีพ',
    deepLinkLabelEn: 'Open Tech / Volunteer Profile',
    keywords: ['อาสากู้ชีพ', 'โปรไฟล์ช่าง', 'สมัครช่าง', 'คิว sos', 'ไซเรน', 'kyc', '200 ม', 'volunteer', 'rescue'],
  },
  {
    id: 'customer_account',
    app: 'customer',
    order: 12,
    categoryId: 'account',
    categoryLabelTh: 'บัญชี · ที่อยู่ · เหรียญดำริ',
    categoryLabelEn: 'Account & DUMRI Coins',
    screenNameTh: 'บัญชีของฉัน · เหรียญดำริ, ที่อยู่ & ศูนย์ช่วยเหลือ',
    screenNameEn: 'My Account · DUMRI Coins, Addresses & Support',
    summaryTh: 'เช็กยอดและประวัติเหรียญดำริ จัดการที่อยู่จัดส่งหลายแห่ง สลับภาษา และติดต่อแอดมินได้ตลอด 24 ชม.',
    summaryEn: 'Check your DUMRI Coin balance and ledger, manage saved addresses, switch languages, or message 24/7 support.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'การ์ดเหรียญดำริ (ดอกบัวทอง • เพดาน 1,000,000 เหรียญ)',
        titleEn: 'DUMRI Coin Balance (1,000,000 Cap)',
        detailTh: 'แสดงจำนวนเหรียญที่ใช้เป็นส่วนลดได้ ยอดเหรียญที่ออกแล้วทั้งระบบ (เพดาน 1,000,000 เหรียญ) และประวัติรับ/ใช้เหรียญแบบโปร่งใส',
        detailEn: 'Track spendable DUMRI Coins, platform-wide issued count (1,000,000 cap), and your full coin ledger history.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'ที่อยู่จัดส่งของฉัน (ตั้งที่อยู่หลัก & ขยับหมุด)',
        titleEn: 'Saved Addresses & Default Pin',
        detailTh: 'เพิ่ม แก้ไข หรือตั้งที่อยู่หลัก (บ้าน/ที่ทำงาน) พร้อมหมุด Google Maps จริงเพื่อให้หน้ายืนยันคำสั่งซื้อดึงพิกัดอัตโนมัติ',
        detailEn: 'Save multiple delivery addresses with exact map pins and choose a default address for faster checkout.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'คู่มือภาพ · ศูนย์ช่วยเหลือ & แจ้งปัญหาแอดมิน',
        titleEn: 'Visual Guide & 24/7 Admin Support',
        detailTh: 'เปิดคู่มือภาพครบทุกหน้าได้จากที่นี่ หรือกด "ศูนย์ช่วยเหลือ" เพื่อเปิดแชทติดตามเรื่องร้องเรียน เงินคืน และคำถามกับทีมแอดมิน',
        detailEn: 'Open this visual guide anytime or jump into Support to file tickets and chat directly with the DUMRI team.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ตั้งค่าบัญชี · สลับภาษา & ลบบัญชีตามสิทธิ์ PDPA',
        titleEn: 'Account Settings, Language & PDPA Deletion',
        detailTh: 'อัปเดตรูปโปรไฟล์ ชื่อ เบอร์โทร อีเมล สลับภาษา TH/EN ออกจากระบบ หรือยื่นลบบัญชีถาวรได้เองตามมาตรฐาน PDPA',
        detailEn: 'Edit profile details, switch TH/EN, sign out, or permanently delete your account per PDPA standards.',
      },
    ],
    proTipsTh: [
      'เหรียญดำริใช้เป็นส่วนลดค่าส่ง/ค่าอาหารและสิทธิพิเศษสำหรับผู้ถือเหรียญ โดยจำกัดทั้งระบบ 1,000,000 เหรียญเท่านั้น',
      'ข้อมูลบัญชีของคุณจะล็อกอินค้างไว้ต่อเนื่องอัตโนมัติ ไม่ต้องเข้าสู่ระบบใหม่จนกว่าจะกดออกจากระบบเอง',
    ],
    proTipsEn: [
      'DUMRI Coins provide food/delivery discounts and member perks, strictly capped at 1,000,000 coins system-wide.',
      'Your session persists automatically until you explicitly tap Sign Out.',
    ],
    deepLinkRoute: '/(customer)/profile',
    deepLinkLabelTh: 'ไปที่หน้าบัญชีของฉัน',
    deepLinkLabelEn: 'Go to My Account',
    keywords: ['บัญชี', 'โปรไฟล์', 'เหรียญดำริ', '1000000', 'ที่อยู่', 'ภาษา', 'ช่วยเหลือ', 'ลบบัญชี', 'pdpa', 'profile', 'coin'],
  },

  // =========================================================================
  // RIDER APP (Dumri Rider — 7 Screens)
  // =========================================================================
  {
    id: 'rider_job_board',
    app: 'rider',
    order: 1,
    categoryId: 'jobs',
    categoryLabelTh: 'กระดานรับงาน & คลื่นรัศมี',
    categoryLabelEn: 'Job Board & Smart Wave',
    screenNameTh: 'กระดานรับงาน · ออนไลน์, คลื่นรัศมี 2 จังหวะ & สลับรถ',
    screenNameEn: 'Job Board · Online, Smart Wave & Dual Vehicle',
    summaryTh: 'เปิด/ปิดรับงาน สลับโหมดมอเตอร์ไซค์/รถยนต์ และรับงานใกล้ร้านที่สุดผ่านระบบคลื่นรัศมีอัจฉริยะ',
    summaryEn: 'Toggle online availability, switch between bike and car modes, and receive nearby orders via 2-stage Smart Wave dispatch.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'สวิตช์ออนไลน์ & เช็กความพร้อมแจ้งเตือน/แบตเตอรี่',
        titleEn: 'Online Switch & Alert Readiness Gate',
        detailTh: 'ก่อนเปิดรับงาน ระบบจะเช็กสิทธิ์แจ้งเตือนและโหมดแบตเตอรี่ "ไม่จำกัด" เพื่อให้เสียงเตือนออเดอร์ดังแม่นยำไม่พลาดงาน',
        detailEn: 'Going online checks OS notification permissions and unrestricted battery settings so job alerts ring reliably.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'ระบบคลื่นรัศมี 2 จังหวะ (Smart Wave Dispatch)',
        titleEn: '2-Stage Smart Wave Dispatch',
        detailTh: 'คลื่นที่ 1 (20 วินาทีแรก): ให้สิทธิ์ไรเดอร์ใกล้ร้านที่สุด ≤ 3 กม. (สูงสุด 5 คน) • คลื่นที่ 2: ขยายเปิดกระดานรวมในรัศมี ≤ 15 กม. เรียงจากใกล้สุดก่อน',
        detailEn: 'Wave 1 (first 20s) prioritizes up to 5 closest riders within 3 km; Wave 2 opens the board up to 15 km sorted by distance.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'สลับโหมด มอเตอร์ไซค์ / รถยนต์ (โปรไฟล์ 2 คัน)',
        titleEn: 'Dual-Vehicle Mode Switcher',
        detailTh: 'ไรเดอร์ที่ลงทะเบียนและอนุมัติรถ 2 ประเภท สามารถสลับโหมดรับงานอาหาร/พัสดุเล็ก (มอไซค์) หรือรับ-ส่งผู้โดยสาร/พัสดุ >20 กก. (รถยนต์) ได้ทันที',
        detailEn: 'Approved dual-vehicle riders can switch between Motorcycle (food/small parcels) and Car (passengers/heavy >20 kg parcels).',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ป้ายงานพ่วงหลายร้าน (2–5 ร้าน) & แจ้งยอดเติมเงินที่ขาด',
        titleEn: 'Multi-Shop Bundle & Cash Credit Notice',
        detailTh: 'งานพ่วง 3 ร้านขึ้นไปล็อกคิวให้วิ่งชุดนี้จบก่อน (ค่ารอบ 100% + ค่าแวะร้าน) หากเป็นงานเงินสดที่เครดิตไม่พอ ระบบแสดงยอดเติมที่ขาดพร้อมปุ่มเติมทันที',
        detailEn: '3+ store bundles lock your queue with 100% base + hop fees. Cash jobs needing more credit show the exact shortfall with a top-up link.',
      },
    ],
    proTipsTh: [
      'รับคิวพร้อมกันได้สูงสุด 3 งาน (นับรวมขาซัก-อบผ้าด้วย) เพื่อส่งมอบรวดเร็วและอาหารไม่เย็น',
      'งานพร้อมเพย์ QR ใช้ยอดกระเป๋าเติมเงิน ฿0 ก็กดรับงานได้ทันที',
    ],
    proTipsEn: [
      'Maximum 3 concurrent active jobs (including laundry legs) to maintain fast, hot deliveries.',
      'PromptPay QR jobs require ฿0 Prepaid cash credit and can be accepted immediately.',
    ],
    deepLinkRoute: '/(rider)',
    deepLinkLabelTh: 'ไปที่กระดานรับงาน',
    deepLinkLabelEn: 'Go to Job Board',
    keywords: ['กระดานงาน', 'ออนไลน์', 'คลื่นรัศมี', 'smart wave', '3 กม', '15 กม', 'สลับรถ', 'มอเตอร์ไซค์', 'รถยนต์', 'พ่วง'],
  },
  {
    id: 'rider_wallets',
    app: 'rider',
    order: 2,
    categoryId: 'wallets',
    categoryLabelTh: 'กระเป๋าเงิน 2 ระบบ & โบนัส',
    categoryLabelEn: '2 Wallets & Bonus',
    screenNameTh: 'กระเป๋าเงิน 2 ระบบ · เติมเงินรับงานสด, T+1 & โบนัส',
    screenNameEn: '2-Wallet System · Prepaid Credit, T+1 & Bonus',
    summaryTh: 'แยกชัดระหว่างกระเป๋ารายได้ (ค่ารอบ 100% ถอน T+1) กระเป๋าเติมเงินรับงานสด (Prepaid) และกระเป๋าโบนัส',
    summaryEn: 'Clear separation between your Earnings Wallet (100% payout, T+1), Prepaid Cash-Job Credit Wallet, and Rider Bonus Wallet.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'กระเป๋ารายได้ (ค่ารอบ 100% ไม่หัก GP • ถอน T+1)',
        titleEn: 'Earnings Wallet (100% Fee, T+1 Withdrawal)',
        detailTh: 'ยอดค่ารอบก่อนสรุปรายวันถอนเข้าบัญชีธนาคาร/พร้อมเพย์ได้ตลอด ส่วนยอดที่วิ่งเสร็จวันนี้จะปลดล็อกให้ถอนได้ในวันพรุ่งนี้ (T+1)',
        detailEn: 'Prior settled earnings are withdrawable anytime; today’s completed earnings unlock for bank withdrawal tomorrow (T+1).',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'กระเป๋าเติมเงินรับงานเงินสด (Prepaid 100%)',
        titleEn: 'Prepaid Cash-Job Credit Wallet',
        detailTh: 'ใช้สำหรับรับงานเงินสด (ไม่มีวงเงินติดลบ/เครดิตฉุกเฉิน) เติมเงินผ่าน QR ได้ตั้งแต่ ฿20–฿50,000 ระบบหักยอดอัตโนมัติแทนการควักเงินสดหน้าร้าน (ร้านค้าไม่ต้องจับเงินสดหน้าร้าน)',
        detailEn: 'Funds cash-on-delivery orders with zero negative credit. Top up via PromptPay QR (฿20–฿50,000); COD orders settle automatically from Prepaid (cashless store pickup).',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'โยกค่ารอบวันนี้ → กระเป๋าเติมเงิน ฟรี ฿0',
        titleEn: 'Instant ฿0 Earnings-to-Credit Transfer',
        detailTh: 'ไม่ต้องโอนเงินใหม่! แตะปุ่มโยกเงินจากกระเป๋ารายได้เข้ากระเป๋าเติมเงินรับงานสดได้ทันทีแบบเรียลไทม์ ไม่มีค่าธรรมเนียม',
        detailEn: 'Convert your earned balance straight into Prepaid cash-job credit instantly with ฿0 fee.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'กระเป๋าโบนัสไรเดอร์ (จ่ายสิ้นเดือน / แปลงเป็นเครดิต)',
        titleEn: 'Rider Bonus Wallet (Monthly or Credit)',
        detailTh: 'วิ่งงานเดี่ยวยอด ≥ 100฿ ครบ 2 งาน รับโบนัส +1฿ • งานพ่วงหลายร้านรับโบนัส +1฿ ทันที รอโอนสิ้นเดือนหรือแปลงเป็นเครดิตไว้รับงานสดได้',
        detailEn: 'Every 2 single jobs ≥ ฿100 earn +฿1, and every multi-shop bundle earns +฿1 instantly. Paid monthly or convertible to credit.',
      },
    ],
    proTipsTh: [
      'ไรเดอร์ได้รับค่ารอบจัดส่งเต็ม 100% ไม่มีการหักเปอร์เซ็นต์ GP จากค่าส่งแม้แต่บาทเดียว',
      'เงินคืนต้นทุนอาหารจากเคสลูกค้าไม่รับของ (กฎข้อ 26) จะถูกบันทึกและแสดงแยกชัดเจนในประวัติเงินเคลม',
    ],
    proTipsEn: [
      'Riders keep 100% of delivery fees with 0% GP deducted.',
      'Reimbursed food costs from Rule #26 no-show cases appear transparently in your claim history.',
    ],
    deepLinkRoute: '/(rider)/wallet',
    deepLinkLabelTh: 'เปิดกระเป๋าเงินไรเดอร์',
    deepLinkLabelEn: 'Open Rider Wallet',
    keywords: ['กระเป๋าเงิน', 'เติมเงิน', 'prepaid', 'งานสด', 'ถอนเงิน', 't+1', 'โยกเงิน', 'โบนัส', '100', 'wallet', 'bonus'],
  },
  {
    id: 'rider_pickup',
    app: 'rider',
    order: 3,
    categoryId: 'delivery_rule26',
    categoryLabelTh: 'นำทาง · ถ่ายรูปส่ง · กฎข้อ 26',
    categoryLabelEn: 'Nav · Proof · Rule #26',
    screenNameTh: 'รับงาน & เข้ารับอาหาร · นำทาง Google Maps & รูปสด',
    screenNameEn: 'Active Job Pickup · Google Maps & Live Photo',
    summaryTh: 'กดเปิด Google Maps เสียงไทยนำทางตรงถึงร้าน ตรวจเช็กรายการอาหารครบ และถ่ายรูปสดยืนยันรับของทุกออเดอร์',
    summaryEn: 'Launch turn-by-turn Thai Google Maps directly to the store, verify every item, and capture the mandatory live pickup photo.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'การ์ดนำทาง Google Maps (เสียงไทย • เลือกโหมดรถตรง)',
        titleEn: 'Google Maps Direct Navigation (Thai Voice)',
        detailTh: 'แตะปุ่ม "เปิดนำทางด้วย Google Maps" ระบบส่งพิกัดร้านแม่นยำตามโหมดมอเตอร์ไซค์หรือรถยนต์พร้อมเสียงนำทางภาษาไทยทันที',
        detailEn: 'Tap to launch native Google Maps directly to the verified store pin in motorcycle or car mode with Thai voice guidance.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'สลับจุดรับหลายร้าน & เช็กคิวงานทั้งหมด',
        titleEn: 'Bundle Stops & Queue Switcher',
        detailTh: 'หากเป็นงานพ่วง 2–5 ร้าน หรือมีคิวซ้อน ให้ดูลำดับ "จุดที่ 1 → จุดที่ 2" ระบบจะพานำทางไปร้านถัดไปอัตโนมัติหลังกดรับของร้านแรกแล้ว',
        detailEn: 'For 2–5 store bundles, completing pickup at Stop 1 automatically advances navigation to Stop 2 before heading to the customer.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'โทร/แชทหาร้าน & ตรวจจำนวนกล่อง/รายการอาหาร',
        titleEn: 'Call/Chat Store & Verify Items',
        detailTh: 'ตรวจเลขที่ออเดอร์ จำนวนกล่อง และหมายเหตุลูกค้าให้ตรงกับใบสั่ง ก่อนรับถุงจากร้าน (งานเงินสดหักจากกระเป๋า Prepaid อัตโนมัติ ไม่ต้องควักเงินสดจ่ายหน้าร้าน)',
        detailEn: 'Match the order number, item count, and special notes before picking up the bag (COD orders settle automatically from your Prepaid wallet — cashless store pickup).',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ถ่ายรูปสดยืนยันการรับของ (บังคับทุกออเดอร์)',
        titleEn: 'Mandatory Live Pickup Proof Photo',
        detailTh: 'ถ่ายรูปถุงอาหาร/พัสดุสดๆ ผ่านกล้องทุกครั้งก่อนกด "รับสินค้าแล้ว" เพื่อเป็นหลักฐานป้องกันข้อพิพาทอาหารผิดหรือตกหล่น',
        detailEn: 'Snap a live photo of the sealed bag/parcel before marking Picked Up to protect against missing-item disputes.',
      },
    ],
    proTipsTh: [
      'ระหว่างร้านกำลังปรุง คุณจะเห็นแถบแจ้งเตือนเมื่อร้านกด "เตรียมเสร็จแล้ว" ทันทีพร้อมเสียงเตือนเฉพาะ',
      'กดปุ่ม "? ภาพสอน" หรือ "คู่มือ" มุมขวาบนได้ตลอดโดยไม่หลุดจากหน้าจอนำทางงาน',
    ],
    proTipsEn: [
      'Receive an instant alert the moment the store taps Ready for Pickup.',
      'Tap the header help button anytime without losing your active delivery state.',
    ],
    deepLinkRoute: '/(rider)/active-job',
    deepLinkLabelTh: 'ไปที่หน้างานที่กำลังส่ง',
    deepLinkLabelEn: 'Open Active Job',
    keywords: ['รับของ', 'นำทาง', 'google maps', 'เสียงไทย', 'ถ่ายรูปรับ', 'active job', 'pickup', 'พ่วงหลายร้าน'],
  },
  {
    id: 'rider_dropoff_chat',
    app: 'rider',
    order: 4,
    categoryId: 'delivery_rule26',
    categoryLabelTh: 'นำทาง · ถ่ายรูปส่ง · กฎข้อ 26',
    categoryLabelEn: 'Nav · Proof · Rule #26',
    screenNameTh: 'ส่งมอบลูกค้า · รูปหลักฐานซิงก์แชทอัตโนมัติ',
    screenNameEn: 'Drop-Off & 2-Way Chat Photo Proof Sync',
    summaryTh: 'นำทางส่งถึงจุดหมาย ถ่ายรูปส่งมอบสดทุกออเดอร์ (ซิงก์เข้าแชทลูกค้าอัตโนมัติ) และปิดงานรับค่ารอบ 100%',
    summaryEn: 'Navigate to the drop-off pin, take the mandatory live proof photo (auto-synced to customer chat), and close the job.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'นำทางจุดส่งลูกค้า & ดูหมายเหตุฝากวางของ',
        titleEn: 'Customer Pin Navigation & Drop Notes',
        detailTh: 'กดเปิด Google Maps มุ่งสู่หมุดลูกค้า อ่านหมายเหตุบ้านเลขที่/จุดสังเกต และดูว่าลูกค้าเลือก "รับกับมือ" หรือ "ฝากวางไว้"',
        detailEn: 'Launch Google Maps to the customer’s pin and check whether handoff or Leave at Spot was selected.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'แชทและโทรหาลูกค้าแยกจากร้านค้า 100%',
        titleEn: 'Dedicated Customer Chat & Call',
        detailTh: 'กดปุ่มโทรออกแป้นโทรเครื่องจริงหรือแชทสอบถามทางเข้าได้ทันที หากลูกค้าแจ้งในแชทให้วางไว้จุดใด ให้เก็บหลักฐานแชทไว้เป็นสำคัญ',
        detailEn: 'Call directly via native dialer or confirm drop-off instructions inside the isolated customer-rider chat.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'ถ่ายรูปสดส่งมอบ → ซิงก์เข้าห้องแชทลูกค้าทันที',
        titleEn: 'Live Proof Photo Auto-Synced to Chat',
        detailTh: 'ถ่ายรูปการส่งมอบถึงมือหรือจุดที่ลูกค้าอนุญาตให้วางไว้ รูปจะถูกแนบทั้งในระบบปิดงานและส่งเข้าแชทลูกค้าอัตโนมัติในครั้งเดียว',
        detailEn: 'Your live drop-off photo is saved to the order record and posted to customer chat automatically.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ตรวจยอดเก็บเงินสด (ถ้ามี) & กด "ส่งสำเร็จ"',
        titleEn: 'Confirm Cash & Complete Delivery',
        detailTh: 'สำหรับงานเงินสด ตรวจยอดเรียกเก็บจากลูกค้าให้ครบ (Food/Express ≤ 500฿, Ride ไม่จำกัด) แล้วกดปิดงานเพื่อรับค่ารอบเข้ากระเป๋าทันที',
        detailEn: 'Collect exact cash if COD, then tap Complete Delivery to credit 100% of your delivery fee instantly.',
      },
    ],
    proTipsTh: [
      'หากลูกค้าคอนเฟิร์มในแชทหรือรับสายให้วางของไว้จุดที่ระบุ ถ่ายรูปเห็นอาหารและจุดวางชัดเจนแล้วกดจบงานได้เลย ไม่ต้องรอครบ 10 นาที',
      'อย่าลืมกด "ส่งสำเร็จ" เฉพาะเมื่อวางของและรับเงินครบจริงเท่านั้น',
    ],
    proTipsEn: [
      'When a customer confirms via phone or chat to leave the order at a spot, capture a clear photo and complete the job immediately.',
      'Only tap Complete Delivery after handoff/placement and exact cash collection.',
    ],
    deepLinkRoute: '/(rider)/active-job',
    deepLinkLabelTh: 'ไปที่หน้าส่งมอบงาน',
    deepLinkLabelEn: 'Open Active Job',
    keywords: ['ส่งของ', 'ส่งสำเร็จ', 'รูปแชท', 'วางของ', 'หลักฐาน', 'เก็บเงินสด', 'dropoff', 'proof', 'chat'],
  },
  {
    id: 'rider_unreachable_rule26',
    app: 'rider',
    order: 5,
    categoryId: 'delivery_rule26',
    categoryLabelTh: 'นำทาง · ถ่ายรูปส่ง · กฎข้อ 26',
    categoryLabelEn: 'Nav · Proof · Rule #26',
    screenNameTh: 'กรณีติดต่อลูกค้าไม่ได้ (กฎข้อ 26 • คืนร้านได้เงินคืน)',
    screenNameEn: 'Customer Unreachable Flow (Rule #26 Return)',
    summaryTh: 'ขั้นตอนป้องกันไรเดอร์ขาดทุน: เช็ก GPS จริง โทร ≥ 3 สาย รอ 10 นาที และถ่ายรูปคืนร้านเพื่อรับคืนทุน + ค่ารอบ',
    summaryEn: 'Rider protection workflow: verify real GPS, call ≥ 3 times, wait 10 minutes, and snap a return-to-shop photo to receive full food refund + delivery fee.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ยืนยันพิกัด GPS จริง ณ จุดส่งของลูกค้า',
        titleEn: 'Verify Real GPS at Drop-Off Pin',
        detailTh: 'ระบบจะตรวจสอบว่าคุณเดินทางมาถึงพิกัดจุดส่งของลูกค้าจริง เพื่อเปิดสิทธิ์บันทึกเคสลูกค้าไม่รับสายและคุ้มครองค่ารอบ',
        detailEn: 'The app validates your live GPS position at the customer’s pin before enabling the unreachable timer.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'โทรอย่างน้อย 3 สาย + รอครบ 10 นาที',
        titleEn: 'Call ≥ 3 Times + Wait 10 Minutes',
        detailTh: 'กดโทรผ่านปุ่มในแอปเพื่อให้ระบบบันทึกจำนวนสาย (อย่างน้อย 3 สาย) และปล่อยเวลารอนับถอยหลังครบ 10 นาที พร้อมทักแชททิ้งไว้',
        detailEn: 'Place at least 3 logged calls through the app and wait the full 10-minute countdown while sending a chat message.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'เช็กคำตอบลูกค้า: ตอบแชท = วางถ่ายรูป / เงียบ = คืนร้าน',
        titleEn: 'Answered vs Silent Branching',
        detailTh: 'ถ้ารับสายหรือแจ้งในแชทให้วางของ ➔ วางถ่ายรูปส่งจบงานได้เลย แต่ถ้าไม่รับสายและไม่แจ้งในแชท ➔ กดเข้าสู่ขั้นตอนนำอาหารกลับคืนร้าน',
        detailEn: 'If the customer answers or messages a spot, leave with photo and close. If completely silent, begin return-to-store.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'GPS กลับถึงร้าน + ถ่ายรูปคืนอาหาร → รับทุนคืน + ค่ารอบ',
        titleEn: 'Return to Store GPS + Live Photo = Refund',
        detailTh: 'นำของกลับไปคืนร้านค้า เช็ก GPS หน้าร้านและถ่ายรูปสดคืนอาหารให้ร้าน ไรเดอร์และร้านค้ายังได้รับเงินชดเชยครบทุกครั้งที่ทำตามขั้นตอน GPS + รูปถ่าย (คืนเงินทุนค่าอาหารที่สำรองจ่าย + จ่ายค่ารอบ) ส่วนลูกค้าจะได้รับแจ้งเตือน 1/3, 2/3, 3/3 และแบนเบอร์เมื่อไม่รับของติดต่อกันครบ 3 ครั้ง (รับสำเร็จคั่นกลางรีเซ็ตเป็น 0)',
        detailEn: 'Once GPS confirms you are back at the store with a live return photo, DUMRI refunds your food advance plus delivery fee every time. Each no-show notifies the customer (1/3, 2/3, 3/3) and 3 consecutive no-shows trigger a ban (reset to 0 on a delivered order).',
      },
    ],
    proTipsTh: [
      'ห้ามนำอาหารไปทิ้งหรือรับประทานเองโดยไม่คืนร้าน เพราะระบบต้องใช้พิกัด GPS ร้านและรูปคืนอาหารในการอนุมัติเงินชดเชย',
      'แอดมินสามารถแบนเองได้ทันที หรือพิจารณาปลดแบนเบอร์ลูกค้าภายหลังพร้อมบันทึก Audit Log โดยค่าเริ่มต้นจะบังคับโอน PromptPay QR เท่านั้นเพื่อกันเทงานซ้ำ',
    ],
    proTipsEn: [
      'Always return the order to the store with GPS and photo proof so compensation can be approved.',
      'Admins may later unban customers under QR-only payment enforcement to prevent repeat cash no-shows.',
    ],
    deepLinkRoute: '/(rider)/guide?q=ติดต่อลูกค้าไม่ได้',
    deepLinkLabelTh: 'ดูรายละเอียดกฎเคลมข้อนี้',
    deepLinkLabelEn: 'View Rule #26 Details',
    keywords: ['กฎข้อ 26', 'ติดต่อไม่ได้', 'ไม่รับสาย', '3 สาย', '10 นาที', 'คืนร้าน', 'คืนเงินทุน', 'แบนเบอร์', 'no show', 'rule 26'],
  },
  {
    id: 'rider_passenger_ride',
    app: 'rider',
    order: 6,
    categoryId: 'passenger_sos',
    categoryLabelTh: 'งานรับ-ส่งคน & อาสากู้ชีพ SOS',
    categoryLabelEn: 'Passenger Ride & SOS Volunteer',
    screenNameTh: 'งานรับ-ส่งผู้โดยสาร (งานส่งคน • มอเตอร์ไซค์ & รถยนต์)',
    screenNameEn: 'Passenger Ride Jobs (Bike & Car)',
    summaryTh: 'รับงานส่งคนเต็ม 100% ไม่หัก GP เงินสดไม่มีเพดาน 500฿ และไม่ต้องถ่ายรูปรับของเหมือนงานส่งอาหาร',
    summaryEn: 'Keep 100% of passenger fares (0% GP) with uncapped cash payment and a streamlined boarding flow.',
    phaseBadgeTh: 'เปิดตามพื้นที่ / รอใบอนุญาตขนส่ง (DLT)',
    phaseBadgeEn: 'Regional Rollout / Pending DLT License',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'สลับโหมดรถรับงานส่งคน (รับค่าโดยสาร 100% ไม่หัก GP)',
        titleEn: 'Dual Vehicle Mode (100% Fare Payout)',
        detailTh: 'มอเตอร์ไซค์เริ่ม 20฿ (+5฿/กม. หลัง กม. แรก) • รถยนต์เริ่ม 35฿ (+10฿/กม. หลัง กม. แรก) ไรเดอร์ได้เต็ม 100% ไม่หัก GP',
        detailEn: 'Bike starts at ฿20 (+฿5/km); Car starts at ฿35 (+฿10/km). Drivers keep 100% with 0% GP deducted.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'งานส่งคนเงินสดไม่จำกัดเพดาน • กันเครดิตแค่ค่าระบบ 2฿',
        titleEn: 'Uncapped Ride Cash • ฿2 System Fee Reserve',
        detailTh: 'งาน QR ใช้ยอดเติม ฿0 รับได้ทันที ส่วนงานเงินสดผู้โดยสารไม่มีเพดาน 500฿ และระบบกันเงินในกระเป๋าเติมเงินเฉพาะค่าระบบ 2฿ เท่านั้น',
        detailEn: 'QR rides need ฿0 credit. Cash rides have no ฿500 cap and only reserve the ฿2 platform fee from Prepaid credit.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'นำทางไปจุดรับผู้โดยสาร → กด "ผู้โดยสารขึ้นรถแล้ว"',
        titleEn: 'Navigate to Pickup → Tap Boarded',
        detailTh: 'ใช้ปุ่มนำทาง Google Maps เสียงไทยไปถึงจุดนัดรับ พูดยืนยันชื่อและกด "ผู้โดยสารขึ้นรถแล้ว" เพื่อออกเดินทางได้เลย (ไม่ต้องถ่ายรูปรับถุงอาหาร)',
        detailEn: 'Navigate via Google Maps, confirm rider name, and tap Passenger Boarded to start the trip (no food bag photo needed).',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ส่งพิกัด GPS สด → ถึงที่หมายปิดงานรับค่าโดยสาร',
        titleEn: 'Live Trip GPS & Complete Drop-Off',
        detailTh: 'ระหว่างเดินทางระบบแชร์พิกัดให้ผู้โดยสารดูสดบนแผนที่ เมื่อถึงปลายทางเก็บค่าโดยสารตามหน้าจอแล้วกดปิดงานเพื่อรับยอดเข้ากระเป๋า',
        detailEn: 'Your live GPS streams during the trip. Collect the displayed fare at arrival and tap Complete Ride.',
      },
    ],
    proTipsTh: [
      'สวมหมวกกันน็อกและเตรียมหมวกสำรองให้ผู้โดยสารทุกเที่ยวสำหรับงานมอเตอร์ไซค์เพื่อความปลอดภัยสูงสุด',
      'งานส่งคนจะเปิดให้กดรับได้เฉพาะในพื้นที่ที่ผ่านการเปิดระบบและใบอนุญาตขนส่ง (DLT) แล้วเท่านั้น',
    ],
    proTipsEn: [
      'Always carry a clean spare helmet on motorcycle rides for passenger safety.',
      'Passenger ride jobs appear only in areas cleared for DLT-compliant rollout.',
    ],
    deepLinkRoute: '/(rider)',
    deepLinkLabelTh: 'กลับหน้ากระดานรับงาน',
    deepLinkLabelEn: 'Go to Job Board',
    keywords: ['ส่งคน', 'ผู้โดยสาร', 'เรียกรถ', 'วิน', 'รถยนต์', '20 บาท', '35 บาท', 'ไม่จำกัดเงินสด', 'dlt', 'ride', 'passenger'],
  },
  {
    id: 'rider_laundry_2leg',
    app: 'rider',
    order: 7,
    categoryId: 'laundry_profile',
    categoryLabelTh: 'งานซักผ้า 2 ขา & โปรไฟล์รถ',
    categoryLabelEn: 'Laundry 2-Leg & Profile',
    screenNameTh: 'รับงานซัก-อบผ้า 2 ขา (ขา 1 ส่งซัก / ขา 2 ส่งคืน)',
    screenNameEn: '2-Leg Laundry Delivery (Leg 1 & Leg 2)',
    summaryTh: 'รับ-ส่งตะกร้าผ้าแยกเป็น 2 ขาชัดเจน พร้อมถ่ายรูปหลักฐานและเช็กการชำระส่วนต่างก่อนส่งคืนลูกค้า',
    summaryEn: 'Handle laundry pickup (Leg 1) and clean return (Leg 2) with required photo proofs and automatic -DIFF payment gating.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'งานขา 1: รับตะกร้าผ้าจากลูกค้า → ส่งให้ร้านซัก',
        titleEn: 'Leg 1: Customer Basket → Laundry Shop',
        detailTh: 'ตรวจดูจำนวนตะกร้า/น้ำหนักโดยประมาณ ถ่ายรูปสดตอนรับผ้าจากบ้านลูกค้า และถ่ายรูปยืนยันเมื่อนำผ้าส่งมอบถึงร้านซัก/จุดเครื่องซัก',
        detailEn: 'Verify basket count, snap pickup proof at the customer’s home, and take drop-off proof upon handing it to the washer.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'รับค่ารอบแยกตามขาเต็ม 100%',
        titleEn: '100% Delivery Fee Per Leg',
        detailTh: 'ขา 1 และขา 2 จ่ายค่ารอบตามตารางระยะทาง 7 ช่วงเต็ม 100% (ไม่หัก GP) จบขาไหนรับเงินเข้ากระเป๋ารายได้ทันที',
        detailEn: 'Each leg pays 100% of the 7-tier delivery fee immediately upon completing that leg.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'งานขา 2: รับผ้าสะอาดแพ็กถุง → นำส่งคืนลูกค้า',
        titleEn: 'Leg 2: Clean Bag → Customer Home',
        detailTh: 'เมื่องานซักเสร็จ ร้านกดพร้อมส่ง ระบบกระจายงานขา 2 เข้ากระดานให้ไรเดอร์ใกล้ร้านรับถุงสะอาดไปคืนถึงหน้าบ้านลูกค้า',
        detailEn: 'When washing and drying finish, Leg 2 dispatches nearby riders to return the sealed clean bag to the customer.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'เช็กสถานะชำระเงิน / ส่วนต่าง -DIFF ก่อนส่งมอบคืน',
        titleEn: 'Verify Paid / -DIFF Status Before Handoff',
        detailTh: 'หากมีบิลส่วนต่างน้ำหนักเพิ่ม (-DIFF) ระบบจะแจ้งสถานะให้ลูกค้าสแกนจ่ายผ่านแอปจนครบก่อนกดส่งมอบผ้าคืน ปลอดภัยทั้งร้านและไรเดอร์',
        detailEn: 'Any overweight -DIFF QR balance must show Paid in the app before finalizing Leg 2 delivery.',
      },
    ],
    proTipsTh: [
      'งานซัก-อบผ้าแต่ละขาถูกนับรวมในโควตาคิวสูงสุด 3 งานพร้อมกันของไรเดอร์อย่างเป็นธรรม',
      'โปรดระวังไม่วางถุงผ้าสะอาดสัมผัสพื้นเปียกหรือฝุ่น และถ่ายรูปจุดส่งมอบให้เห็นชัดเจนทุกครั้ง',
    ],
    proTipsEn: [
      'Each active laundry leg counts toward your 3-job concurrent cap.',
      'Keep clean laundry bags off wet or dusty surfaces and capture clear return proof photos.',
    ],
    deepLinkRoute: '/(rider)',
    deepLinkLabelTh: 'กลับกระดานรับงานซักผ้า',
    deepLinkLabelEn: 'Go to Job Board',
    keywords: ['ซักผ้า', 'ขา 1', 'ขา 2', 'ส่งผ้าคืน', 'diff', 'ตะกร้าผ้า', 'laundry', 'leg1', 'leg2'],
  },
  {
    id: 'rider_volunteer_sos',
    app: 'rider',
    order: 8,
    categoryId: 'passenger_sos',
    categoryLabelTh: 'งานรับ-ส่งคน & อาสากู้ชีพ SOS',
    categoryLabelEn: 'Passenger Ride & SOS Volunteer',
    screenNameTh: 'อาสากู้ชีพรับเหตุฉุกเฉิน SOS & ช่างชุมชน (สิทธิ์ KYC ไรเดอร์)',
    screenNameEn: 'Rescue Volunteer SOS & Community Tech (Rider KYC)',
    summaryTh: 'ไรเดอร์ที่ผ่านอนุมัติแล้วใช้ KYC เดิมสมัครอาสากู้ชีพหรือช่างเสริมรายได้ 0฿ ได้ทันที พร้อมไซเรนแยกเสียง',
    summaryEn: 'Approved riders reuse existing KYC to join rescue SOS dispatch or 0%-fee local side jobs with a dedicated emergency siren.',
    phaseBadgeTh: 'เปิดตามพื้นที่ • จิตอาสา & อาชีพเสริม 0฿',
    phaseBadgeEn: 'Regional Rollout • Volunteer & 0฿ Side Work',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ใช้ KYC ไรเดอร์เดิมอนุมัติไว (แนบใบอบรมถ้าเป็นกู้ชีพ)',
        titleEn: 'Fast-Track Existing Rider KYC',
        detailTh: 'ไม่ต้องถ่ายบัตรประชาชนซ้ำ เพียงกรอกโปรไฟล์ในหน้า "ช่างประจำถิ่น & อาสากู้ชีพ" (หากเลือกกู้ชีพ/ช่างเฉพาะทางให้แนบใบอบรม)',
        detailEn: 'Skip re-uploading your ID card. Open the Tech/Volunteer profile screen and attach a training cert if applying as rescue.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'ไซเรนฉุกเฉิน SOS แยกขาดจากเสียงรับออเดอร์ 100%',
        titleEn: 'Dedicated SOS Siren vs Order Alert',
        detailTh: 'ระบบใช้เสียงไซเรน 2 ความถี่และเสียงพูดไทยแจ้งจุดเกิดเหตุ เพื่อให้รู้ทันทีว่าเป็นเคสช่วยเหลือชีวิต ไม่สับสนกับออเดอร์อาหาร',
        detailEn: '2-tone sirens and Thai voice prompts immediately distinguish life-safety SOS alerts from food orders.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'เลือกมอเตอร์ไซค์/รถยนต์ & นำทางพิกัด 5 วินาทีล่าสุด',
        titleEn: 'Bike/Car Nav From Latest 5s GPS',
        detailTh: 'กดรับเคสและเปิดนำทาง Google Maps ซึ่งดึงพิกัด 5 วินาทีล่าสุดของผู้ประสบเหตุ ช่วยเข้าถึงจุดเกิดเหตุได้รวดเร็วแม่นยำ',
        detailEn: 'Accept incidents and launch Google Maps directly to the reporter’s latest 5-second GPS coordinate.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ปิดเคสกู้ชีพ & รับงานช่างเสริมตัวกลางฟรี 0฿ ห้ามมัดจำ',
        titleEn: 'Close Case & 0฿ Deposit-Free Side Work',
        detailTh: 'กดอัปเดตถึงจุดเกิดเหตุและปิดเคสเมื่อเรียบร้อย ส่วนงานช่างชุมชนรับค่าแรงเต็ม 100% (ห้ามเรียกเก็บมัดจำล่วงหน้าจากลูกค้าเด็ดขาด)',
        detailEn: 'Log arrival and resolution cleanly. Side technician jobs keep 100% of agreed labor pay with zero upfront deposits.',
      },
    ],
    proTipsTh: [
      'ตรวจสอบให้แน่ใจว่าเปิดสิทธิ์แจ้งเตือนและแบตเตอรี่ไม่จำกัด เพื่อให้เสียงไซเรนฉุกเฉินดังทันท่วงที',
      'กดเข้าโปรไฟล์ช่างและอาสากู้ชีพได้จากเมนูลูกค้า หรือค้นหาในหน้าโปรไฟล์ไรเดอร์เมื่อพื้นที่เปิดใช้งาน',
    ],
    proTipsEn: [
      'Keep notification permissions and unrestricted battery enabled so SOS sirens ring instantly.',
      'Re-use your verified rider status safely with zero platform fees.',
    ],
    deepLinkRoute: '/(rider)/profile',
    deepLinkLabelTh: 'ไปที่หน้าโปรไฟล์ไรเดอร์',
    deepLinkLabelEn: 'Go to Rider Profile',
    keywords: ['อาสากู้ชีพ', 'กู้ชีพ', 'sos', 'ฉุกเฉิน', 'ไซเรน', 'kyc ไรเดอร์', 'ช่างชุมชน', '0 บาท', 'volunteer', 'rescue'],
  },
  {
    id: 'rider_profile_kyc',
    app: 'rider',
    order: 9,
    categoryId: 'laundry_profile',
    categoryLabelTh: 'งานซักผ้า 2 ขา & โปรไฟล์รถ',
    categoryLabelEn: 'Laundry 2-Leg & Profile',
    screenNameTh: 'โปรไฟล์ไรเดอร์ · ขอเปลี่ยนรถ/เอกสาร & พิมพ์ใบสมัคร',
    screenNameEn: 'Rider Profile · Vehicle/Doc Changes & PDF',
    summaryTh: 'แก้ไขรูปโปรไฟล์ ตรวจข้อมูลรถ 1–2 คัน ยื่นคำขอเปลี่ยนทะเบียน/บัญชีธนาคารให้แอดมินอนุมัติ และพิมพ์ใบสมัคร A4',
    summaryEn: 'Update your avatar, manage 1–2 approved vehicles, submit admin-reviewed license/bank changes, and export your A4 PDF application.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'รูปโปรไฟล์ไรเดอร์ (อัปเดตได้ทันที)',
        titleEn: 'Rider Profile Photo',
        detailTh: 'ใช้รูปหน้าตรงชัดเจน ไม่สวมหมวกกันน็อกปิดหน้า เพื่อให้ลูกค้าและร้านค้าจดจำตัวตนได้ถูกต้องเพื่อความปลอดภัย',
        detailEn: 'Upload a clear portrait without a helmet so customers and stores can verify your identity.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'ข้อมูลยานพาหนะ (รองรับ 1 คัน หรือคู่ 2 คัน มอไซค์+รถ)',
        titleEn: 'Vehicle Details (Single or Dual Bike+Car)',
        detailTh: 'แสดงรุ่นรถ ทะเบียน และใบขับขี่ของยานพาหนะที่ผ่านการตรวจสอบแล้วทั้งหมด',
        detailEn: 'Displays approved motorcycle and/or car models, plates, and driving license records.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'ยื่นคำขอเปลี่ยนข้อมูลสำคัญ / บัญชีรับเงิน (รอแอดมิน)',
        titleEn: 'Admin-Approved Sensitive Change Requests',
        detailTh: 'การเปลี่ยนทะเบียน รุ่นรถ ใบขับขี่ หรือเลขบัญชีธนาคารต้องแนบเหตุผล/รูปหลักฐานให้แอดมินอนุมัติ ข้อมูลเดิมยังใช้รับงานต่อได้จนกว่าจะอนุมัติ',
        detailEn: 'Changes to plates, licenses, or bank accounts require admin approval while your existing info stays active.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'เช็กความพร้อมแจ้งเตือน & พิมพ์ใบสมัคร/สัญญา A4 PDF',
        titleEn: 'Alert Diagnostics & A4 PDF Copy',
        detailTh: 'กดเข้าดูหน้าตั้งค่าแจ้งเตือน/แบตเตอรี่ได้ทุกเวลา และดาวน์โหลดสำเนาใบสมัครขนาด A4 ไว้เป็นหลักฐานได้ทันที',
        detailEn: 'Recheck alert readiness anytime or print/save your A4 partner application PDF.',
      },
    ],
    proTipsTh: [
      'ตรวจสอบเลขบัญชีและชื่อบัญชีธนาคารให้ตรงกับชื่อจริงผู้สมัครเสมอ เพื่อให้โอนถอน T+1 ผ่านไวไม่ถูกตีกลับ',
      'หากพบปัญหาบัญชีหรือต้องการแก้เอกสารเพิ่มเติม ใช้ปุ่มแจ้งปัญหา/คู่มือในหน้านี้ได้เลย',
    ],
    proTipsEn: [
      'Ensure bank account names exactly match your legal name for smooth T+1 payouts.',
      'Use the built-in support or guide links if a document needs updating.',
    ],
    deepLinkRoute: '/(rider)/profile',
    deepLinkLabelTh: 'ไปที่โปรไฟล์ไรเดอร์',
    deepLinkLabelEn: 'Go to Rider Profile',
    keywords: ['โปรไฟล์', 'เปลี่ยนรถ', 'ทะเบียน', 'บัญชีธนาคาร', 'ใบขับขี่', 'kyc', 'pdf', 'a4', 'profile'],
  },

  // =========================================================================
  // MERCHANT APP (Dumri Merchant — 7 Screens)
  // =========================================================================
  {
    id: 'merchant_hub',
    app: 'merchant',
    order: 1,
    categoryId: 'hub_orders',
    categoryLabelTh: 'หน้าหลัก & รับออเดอร์ครัว',
    categoryLabelEn: 'Store Hub & Orders',
    screenNameTh: 'หน้าหลักร้านค้า · ยอดขาย, สวิตช์เปิด-ปิด & ทดสอบเสียง',
    screenNameEn: 'Store Hub · Sales, Open Toggle & Voice Alert Test',
    summaryTh: 'ศูนย์รวมข้อมูลประจำวัน ดูยอดขาย-สุทธิ คะแนนคุณภาพร้าน กดเปิด/ปิดร้านด่วน และทดสอบเสียงเรียกออเดอร์ไทย',
    summaryEn: 'Daily command center showing live sales, net payout, store quality score, quick open/close toggle, and Thai voice alert test.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ปุ่มเปิด/ปิดร้านด่วน & เช็กความพร้อมเสียงแจ้งเตือน',
        titleEn: 'Quick Open/Close & Alert Gate',
        detailTh: 'แสดงสถานะร้านสดตามเวลาทำการ 7 วัน ก่อนกดเปิดร้านระบบจะเช็กสิทธิ์แจ้งเตือนและแบตเตอรี่ให้พร้อมรับออเดอร์เสมอ',
        detailEn: 'Shows live open/closed status synced with 7-day hours and verifies alert permissions before opening.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'การ์ดยอดขายวันนี้ · ยอดสุทธิ & คะแนนคุณภาพร้าน',
        titleEn: 'Today’s Sales, Net & Quality Score',
        detailTh: 'ดูยอดขายรวม ยอดรับสุทธิหลังหัก GP 3%/7%/10% + ค่าระบบ 2฿ (ร้านซัก GP 0% ค่าตู้) พร้อมคะแนนความเร็วในการเตรียมอาหาร (เต็ม 100)',
        detailEn: 'Live gross and net earnings after 3%/7%/10% GP + ฿2 fee (laundry: 0% machine GP) plus your quality score out of 100.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'แบนเนอร์เตือนออเดอร์ใหม่รอรับ & ตารางเมนูจัดการ 4 คอลัมน์',
        titleEn: 'Pending Order Alert & 4-Column Tool Grid',
        detailTh: 'เมื่อมีออเดอร์ใหม่จะเด้งแถบเหลืองบนสุด แตะตรงเข้าคิวทันที ส่วนตารางไอคอนรวมเมนู สต็อก กระเป๋าเงิน พนักงาน เครื่องปริ้น และคู่มือไว้ครบ',
        detailEn: 'New orders highlight in a yellow pulse banner. Jump straight to menu, stock, wallet, staff, printer, and guides below.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ปุ่มทดสอบเสียงเตือนภาษาไทย & คู่มือภาพ',
        titleEn: 'Thai Voice Test & Visual Guide Entry',
        detailTh: 'กด "ทดสอบเสียง" ก่อนเปิดร้านทุกเช้าเพื่อเช็กความดังลำโพง และกด "คู่มือใช้งานแอป" หรือปุ่ม ? ด้านบนเพื่อเปิดภาพสอนทุกหน้า',
        detailEn: 'Run the morning voice alert check before opening and launch the illustrated guide anytime.',
      },
    ],
    proTipsTh: [
      'รองรับร้านพาร์ทเนอร์ทุกหมวด ไม่ใช่แค่อาหาร — ทั้งของสด ร้านชำ/มินิมาร์ท ร้านเครื่องดื่ม และร้านวัสดุอุปกรณ์',
      'ไม่มีค่าโฆษณาแฝง ไม่มีโค้ดส่วนลดบังคับร้านร่วมจ่าย หัก GP 3%/7%/10% และค่าระบบ 2฿ เฉพาะยอดที่ขายได้จริง',
    ],
    proTipsEn: [
      'Supports all partner store categories: food, drinks, fresh produce, groceries, and hardware supplies.',
      'Zero hidden ad fees or forced promo subsidies—only tiered 3%/7%/10% GP and ฿2 fee on completed sales.',
    ],
    deepLinkRoute: '/(merchant)',
    deepLinkLabelTh: 'ไปที่หน้าหลักร้านค้า',
    deepLinkLabelEn: 'Go to Store Hub',
    keywords: ['หน้าหลักร้าน', 'ยอดขาย', 'เปิดร้าน', 'ปิดร้าน', 'คะแนนคุณภาพ', 'ทดสอบเสียง', 'hub', 'gp'],
  },
  {
    id: 'merchant_orders',
    app: 'merchant',
    order: 2,
    categoryId: 'hub_orders',
    categoryLabelTh: 'หน้าหลัก & รับออเดอร์ครัว',
    categoryLabelEn: 'Store Hub & Orders',
    screenNameTh: 'จัดการคำสั่งซื้อ · รับออเดอร์, นับถอยหลัง & เสร็จพร้อมส่ง',
    screenNameEn: 'Orders · Accept, Prep SLA & Ready for Pickup',
    summaryTh: 'รับงานเข้าครัว ดูเวลานับถอยหลัง แยกแท็บสั่งล่วงหน้าและรับเองที่ร้าน และแจ้งไรเดอร์เมื่อทำเสร็จ',
    summaryEn: 'Accept incoming orders, monitor prep SLA countdowns, handle pre-orders/self pick-up, and alert riders when food is ready.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: '4 แท็บคิวชัดเจน: กำลังเตรียม / สั่งล่วงหน้า / พร้อมส่ง / ประวัติ',
        titleEn: '4 Clear Queues: Preparing / Scheduled / Ready / History',
        detailTh: 'แยกออเดอร์ที่ต้องทำตอนนี้กับออเดอร์สั่งล่วงหน้าไว้อย่างเป็นระเบียบ ไม่สับสนคิว พร้อมปุ่มค้นหาเลขที่ออเดอร์หรือชื่อลูกค้า',
        detailEn: 'Separate urgent orders from future pre-orders cleanly, with instant search by order no. or customer name.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'ปุ่มกดรับออเดอร์ (ภายใน 10 นาที) & SLA นับถอยหลัง',
        titleEn: 'Accept Within 10 Min & Prep SLA Timer',
        detailTh: 'ออเดอร์ใหม่ต้องกดรับภายใน 10 นาที (หากเลยเวลา ระบบยกเลิกและคืนสต็อก/สร้างคำขอคืนเงินอัตโนมัติ) รับแล้วจะเริ่มนับถอยหลังเวลาเตรียมอาหาร',
        detailEn: 'Accept within 10 minutes to prevent auto-cancellation & stock rollback. Accepted orders display a live prep timer.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'แยกป้ายรับเองที่ร้าน (Pick-up) & แชท/โทรลูกค้า-ไรเดอร์',
        titleEn: 'Self Pick-up Badge & Isolated Chat/Call',
        detailTh: 'ดูป้าย "รับเองที่ร้าน" หรือ "จัดส่ง" ชัดเจน พร้อมปุ่มแชทแยกห้องระหว่างลูกค้ากับไรเดอร์ และหมายเหตุพิเศษของลูกค้า',
        detailEn: 'Clearly labeled Self Pick-up vs Delivery orders with separate chats and calls for customers and riders.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'กด "เตรียมเสร็จแล้ว" ปลุกไรเดอร์เข้ามารับทันที',
        titleEn: 'Tap "Ready" to Notify Rider Immediately',
        detailTh: 'แม้ไรเดอร์จะกดรับงานล่วงหน้าระหว่างร้านกำลังปรุง การ์ดยังอยู่แท็บกำลังเตรียมจนกว่าคุณจะกด "เตรียมเสร็จแล้ว" เพื่อยิงเสียงแจ้งไรเดอร์',
        detailEn: 'Even if a rider is already assigned, the card stays in Preparing until you tap Ready to dispatch the pickup alert.',
      },
    ],
    proTipsTh: [
      'ตั้งเวลาเตรียมมาตรฐานได้ที่หน้าตั้งค่า (1–2 ชิ้นตามเวลาหลัก ชิ้นที่ 3+ เพิ่มอัตโนมัติ +2 นาที/ชิ้น สูงสุด 40 นาที)',
      'กดไอคอนฟันเฟืองมุมขวาบนเพื่อเชื่อมต่อเครื่องปริ้นใบเสร็จ Bluetooth/Wi-Fi พิมพ์ใบครัวอัตโนมัติได้ทันที',
    ],
    proTipsEn: [
      'Tune your base prep time in Settings; extra items beyond 2 pieces automatically add +2 min/item (up to 40 min).',
      'Tap the top-right gear icon to configure Bluetooth/Wi-Fi kitchen receipt auto-printing.',
    ],
    deepLinkRoute: '/(merchant)/orders',
    deepLinkLabelTh: 'ไปที่หน้าคำสั่งซื้อ',
    deepLinkLabelEn: 'Go to Orders',
    keywords: ['คำสั่งซื้อ', 'รับออเดอร์', 'เตรียมเสร็จ', 'สั่งล่วงหน้า', 'รับเอง', 'นับถอยหลัง', 'sla', 'orders', 'ready'],
  },
  {
    id: 'merchant_menu_stock',
    app: 'merchant',
    order: 3,
    categoryId: 'menu_laundry',
    categoryLabelTh: 'เมนู · สต็อก · โหมดร้านซักผ้า',
    categoryLabelEn: 'Menu · Stock · Laundry',
    screenNameTh: 'จัดการเมนู/สินค้า · ตัวเลือกเสริม & สต็อกตัดอัตโนมัติ',
    screenNameEn: 'Menu/Catalog · Options & Auto-Stock',
    summaryTh: 'เพิ่มแก้ไขสินค้า จัดหมวดหมู่ ตั้งกลุ่มตัวเลือกเสริม และเลือกเปิดตัดสต็อก +/- ที่ปิดขายอัตโนมัติเมื่อเหลือ 0',
    summaryEn: 'Add/edit items, organize categories, attach option groups, and toggle +/- tracked stock that auto-closes items at 0.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'สลับแท็บ: รายการเมนู / กลุ่มตัวเลือก / โปรโมชั่นร้าน',
        titleEn: 'Tabs: Items / Option Groups / Promotions',
        detailTh: 'จัดการทุกสินค้า (อาหาร ของสด ของชำ หรือวัสดุ) สร้างกลุ่มตัวเลือกเสริมเช่น ขนาด/ระดับหวาน/สี และตั้งโปรโมชั่นร้านได้ในหน้าเดียว',
        detailEn: 'Manage products, required/optional add-on groups, and store promotions in one streamlined view.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'เพิ่มหมวดหมู่สินค้า & จัดลำดับการแสดงผล',
        titleEn: 'Categories & Search',
        detailTh: 'เพิ่ม เปลี่ยนชื่อ หรือลบหมวดหมู่ว่าง (ป้องกันลบหมวดที่ยังมีสินค้าอยู่) พร้อมช่องค้นหาชื่อเมนูด้านบน',
        detailEn: 'Create, rename, or clean up empty categories and quickly filter items with the top search icon.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'สต็อกยืดหยุ่น: ไม่จำกัด หรือ เปิดตัดสต็อก +/-',
        titleEn: 'Flexible Stock: Unlimited vs Tracked +/-',
        detailTh: 'สินค้าทั่วไปตั้ง "ไม่จำกัด" ได้ ส่วนของทำจำนวนจำกัดต่อวันเปิด "กำหนดสต็อก" ใส่จำนวนเริ่มต้น ระบบตัดอัตโนมัติเมื่อลูกค้าสั่ง',
        detailEn: 'Keep everyday items unlimited or enable tracked stock counts that deduct automatically on every order.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ปิดขายอัตโนมัติเมื่อเหลือ 0 & ปุ่มเปิด/ปิดด่วน',
        titleEn: 'Auto Sold-Out at 0 & Instant Toggle',
        detailTh: 'สต็อกถึง 0 เมื่อไรเมนูขึ้น "หมด" ทันที ป้องกันลูกค้าสั่งของที่ไม่มี และสามารถกดเติมจำนวน หรือสวิตช์พักขายชั่วคราวได้ในแตะเดียว',
        detailEn: 'Items mark Sold Out automatically at 0 to prevent overselling. Restock or pause items with one tap.',
      },
    ],
    proTipsTh: [
      'เมนูที่ถูกยกเลิกออเดอร์เพราะร้านไม่ทันรับใน 10 นาที ระบบจะคืนจำนวนสต็อกกลับเข้าคลังร้านให้อัตโนมัติ',
      'ใช้รูปถ่ายจริงที่สว่างคมชัด อัปโหลดในแอปจะบีบอัดขนาดอัตโนมัติให้ลูกค้าโหลดไวไม่เปลืองเน็ต',
    ],
    proTipsEn: [
      'Auto-canceled unaccepted orders automatically restore tracked stock back to your inventory.',
      'Bright real photos auto-compress on upload so customer menus load swiftly.',
    ],
    deepLinkRoute: '/(merchant)/menu',
    deepLinkLabelTh: 'ไปที่หน้าจัดการเมนู & สต็อก',
    deepLinkLabelEn: 'Go to Menu & Stock',
    keywords: ['เมนู', 'สินค้า', 'สต็อก', 'ของหมด', 'ตัวเลือก', 'ท็อปปิ้ง', 'หมวดหมู่', 'menu', 'stock', 'option'],
  },
  {
    id: 'merchant_laundry',
    app: 'merchant',
    order: 4,
    categoryId: 'menu_laundry',
    categoryLabelTh: 'เมนู · สต็อก · โหมดร้านซักผ้า',
    categoryLabelEn: 'Menu · Stock · Laundry',
    screenNameTh: 'โหมดร้านซัก-อบผ้า · ตรวจ QR, ปรับน้ำหนัก -DIFF & ถังซัก',
    screenNameEn: 'Laundry Mode · QR Check, -DIFF & Drum Setup',
    summaryTh: 'ตั้งค่าขนาดถังซักและน้ำยาเอง ตรวจยอด QR จ่ายแล้วก่อนหยอดเหรียญ และกดปรับราคาส่วนต่างหากน้ำหนักเกิน',
    summaryEn: 'Configure drum tiers and detergent prices, confirm QR payment before starting machines, and send -DIFF overweight charges when needed.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: '2 แท็บ: "งานซักผ้า" และ "ตั้งค่าถังซัก & ซองน้ำยา"',
        titleEn: '2 Tabs: Laundry Jobs & Drum/Sachet Settings',
        detailTh: 'กำหนดขนาดถัง น้ำหนักสูงสุด และราคาซัก/อบของร้านไว้ล่วงหน้า — ค่าบริการคนซัก ซัก-อบ 25฿ / ซัก-อบ-พับ 35฿ (GP ค่าตู้และซองน้ำยา 0% • ค่าระบบ 2฿) ให้ลูกค้าเลือกเองได้ทันที',
        detailEn: 'Pre-configure drum tiers, weights, and sachet prices — washer service ฿25 (wash-dry) / ฿35 (wash-dry-fold) (0% GP on machine coins & sachets • ฿2 platform fee).',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'ตรวจป้าย "ชำระ QR แล้ว" ก่อนหยอดเหรียญเริ่มซัก',
        titleEn: 'Verify QR Paid Before Loading Machine',
        detailTh: 'เมื่อผ้าถึงร้าน ถ้าน้ำหนักปกติและลูกค้าจ่าย QR แล้ว กดถ่ายรูปลงถังเริ่มซักได้ทันที (หากยังไม่จ่าย ระบบเตือนให้กดส่งแจ้งเตือนลูกค้าก่อน กันควักค่าหยอดตู้ฟรี)',
        detailEn: 'Start washing immediately once QR is paid; otherwise tap Remind Customer so you never advance coin fees unpaid.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'ปุ่ม ⚖️ แจ้งปรับเพิ่มน้ำหนัก/ราคา (-DIFF QR)',
        titleEn: '⚖️ Overweight Adjustment (-DIFF QR)',
        detailTh: 'หากผ้าจริงหนักเกินถังที่เลือก กดแจ้งปรับเพิ่ม: ยังไม่จ่าย = อัปเดตยอด QR ใบเดิม • จ่ายแล้ว = เริ่มซักได้เลยและเปิด QR ส่วนต่าง -DIFF ให้ลูกค้าจ่ายก่อนขา 2 คืนผ้า',
        detailEn: 'Adjust actual weight cleanly: unpaid bills update in place; already-paid bills trigger a -DIFF QR due before Leg 2 return.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'จับเวลาซัก/อบ & กดแพ็กเสร็จเรียกไรเดอร์ขา 2',
        titleEn: 'Wash/Dry Timers & Call Leg 2 Rider',
        detailTh: 'มีตัวนับเวลาซัก-อบสด ปุ่มต่อเวลาอบ +10 นาที และถ่ายรูปถุงผ้าสะอาดกดพร้อมส่งเพื่อกระจายงานให้ไรเดอร์ขา 2 มารับไปคืนลูกค้า',
        detailEn: 'Use live wash/dry timers (+10 min extend option) and capture a clean-bag photo to summon a Leg 2 rider.',
      },
    ],
    proTipsTh: [
      'หากลูกค้าไม่ชำระ QR เกิน 30 นาทีหลังแจ้งน้ำหนักจริง สามารถกดยกเลิกงานค้างเพื่อเคลียร์คิวเครื่องซักได้',
      'มีปุ่มโทรหาลูกค้าและไรเดอร์ขา 1 / ขา 2 แยกชัดเจนอยู่บนการ์ดงานทุกใบ',
    ],
    proTipsEn: [
      'Unpaid QR orders past 30 minutes after weight adjustment can be canceled to free machine capacity.',
      'Direct call buttons for the customer and Leg 1/Leg 2 riders appear on every job card.',
    ],
    deepLinkRoute: '/(merchant)/laundry',
    deepLinkLabelTh: 'ไปที่หน้างานซัก-อบผ้า',
    deepLinkLabelEn: 'Go to Laundry Jobs',
    keywords: ['ร้านซักผ้า', 'ถังซัก', 'น้ำยา', 'ปรับน้ำหนัก', 'diff', '25 บาท', '2 บาท', 'laundry', 'washer'],
  },
  {
    id: 'merchant_wallet_insights',
    app: 'merchant',
    order: 5,
    categoryId: 'wallet_insights',
    categoryLabelTh: 'กระเป๋าเงิน GP 3/7/10% & เชิงลึก',
    categoryLabelEn: 'Wallet GP 3/7/10% & Insights',
    screenNameTh: 'กระเป๋าเงิน (GP 3/7/10%) & ข้อมูลเชิงลึก 5 แท็บ',
    screenNameEn: 'Wallet (GP 3/7/10%) & 5-Tab Insights',
    summaryTh: 'ตรวจสอบรายได้สุทธิขั้นบันได แจ้งถอนยอด T+1 ดูสลิปโอนคืนจากแอดมิน และวิเคราะห์ 10 เมนูขายดี',
    summaryEn: 'Review tiered net earnings, submit T+1 withdrawals, view admin payout slips, and analyze top-10 bestsellers across 5 insight tabs.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'สลับโหมด: กระเป๋าเงิน (เฉพาะเจ้าของ) / ข้อมูลเชิงลึก',
        titleEn: 'Switch Wallet (Owner-Only) vs Insights',
        detailTh: 'บัญชีพนักงานถูกปิดกั้นไม่ให้เห็นกระเป๋าเงินและเลขบัญชีรับเงินอัตโนมัติ เจ้าของร้านสลับดูยอดเงินและรายงานเชิงลึกได้จากปุ่มบนขวา',
        detailEn: 'Wallet balances and withdrawals are strictly Owner-only; staff cannot access financial withdrawal screens.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'โครงสร้างค่าบริการโปร่งใส GP 3% / 7% / 10% + ฿2',
        titleEn: 'Transparent GP 3% / 7% / 10% + ฿2 Fee',
        detailTh: 'แสดงระดับ GP ขั้นบันไดปัจจุบันของร้าน (3% / 7% / 10% ปรับเปลี่ยนได้ในระบบแอดมิน) + ค่าระบบ 2฿/ออเดอร์ แบบตรวจสอบย้อนกลับได้ทุกบิล',
        detailEn: 'Clearly displays your active tiered GP rate (3% / 7% / 10%) plus the ฿2 platform fee per completed order.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'แจ้งถอนเงิน T+1 & เปิดดูสลิปโอนจากแอดมิน',
        titleEn: 'T+1 Withdrawal & Payout Slip Viewer',
        detailTh: 'ยอดขายก่อนสรุปรายวันแจ้งถอนได้ตลอด ยอดขายวันนี้ถอนได้วันพรุ่งนี้ พร้อมตัวกรองประวัติถอนเงินและกดดูรูปสลิปโอนจริงได้ทันที',
        detailEn: 'Withdraw prior settled balances anytime (today’s sales unlock tomorrow) and inspect verified admin transfer slips.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ข้อมูลเชิงลึก 5 แท็บ & อันดับ 10 เมนูขายดี',
        titleEn: '5-Tab Insights & Top 10 Bestsellers',
        detailTh: 'วิเคราะห์ยอดเข้าชมร้าน อัตราสั่งซื้อ ลูกค้าใหม่/ลูกค้าประจำ และยอดขายช่วงวันนี้/7 วัน/30 วัน/90 วัน เพื่อปรับสต็อกให้แม่นยำ',
        detailEn: 'Track views, conversion, new vs repeat customers, and bestsellers across today, 7d, 30d, and 90d.',
      },
    ],
    proTipsTh: [
      'กรณีลูกค้าไม่รับของ (กฎข้อ 26) เงินชดเชยร้านค้าที่อนุมัติแล้วจะถูกรวมอยู่ในรายงานยอดสุทธิของร้านอย่างถูกต้อง',
      'ยอดที่มีเครื่องหมายรอดำเนินการจะถูกหักกันไว้ชั่วคราวระหว่างรอแอดมินโอน เพื่อไม่ให้แจ้งถอนซ้ำซ้อน',
    ],
    proTipsEn: [
      'Approved Rule #26 merchant compensations are automatically counted in your net sales report.',
      'Pending withdrawals reserve the requested amount to prevent duplicate payout requests.',
    ],
    deepLinkRoute: '/(merchant)/reports?mode=wallet',
    deepLinkLabelTh: 'ไปที่กระเป๋าเงิน & รายงาน',
    deepLinkLabelEn: 'Open Wallet & Insights',
    keywords: ['กระเป๋าเงิน', 'ถอนเงิน', 'gp', '3%', '7%', '10%', '2 บาท', 't+1', 'เชิงลึก', 'ขายดี', 'wallet', 'insights'],
  },
  {
    id: 'merchant_profile_pos',
    app: 'merchant',
    order: 6,
    categoryId: 'profile_staff',
    categoryLabelTh: 'ข้อมูลร้าน · เครื่องปริ้น · พนักงาน PIN',
    categoryLabelEn: 'Profile · POS · Staff PIN',
    screenNameTh: 'ข้อมูลร้าน · เวลาทำการ 7 วัน, POS, VAT & ย้ายหมุด',
    screenNameEn: 'Store Profile · 7-Day Hours, POS, VAT & Pin',
    summaryTh: 'ตั้งเวลาเปิด-ปิด 7 วัน อัปโหลดรูปหน้าร้าน ตั้งเครื่องปริ้นใบเสร็จ Bluetooth/Wi-Fi VAT และยื่นขอเปลี่ยนหมุด/บัญชี',
    summaryEn: 'Set 7-day schedules, upload storefront photos, pair Bluetooth/Wi-Fi POS printers, manage VAT, and request admin-approved pin or bank changes.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'หมวดหมู่ร้านค้า 12 ประเภท & รูปหน้าปก/หน้าร้าน',
        titleEn: '12 Store Categories & Photos',
        detailTh: 'เลือกหมวดหมู่ร้านที่ตรงจริงผ่าน Dropdown (อาหาร เครื่องดื่ม ของสด ร้านชำ/มินิมาร์ท วัสดุอุปกรณ์ ฯลฯ) และอัปเดตรูปหน้าร้านให้น่ากดสั่ง',
        detailEn: 'Choose from 12 accurate partner store categories via dropdown and keep cover/storefront photos inviting.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: 'เวลาเปิด-ปิด 7 วัน (มีผลทันที & ใช้กับสั่งล่วงหน้า)',
        titleEn: '7-Day Operating Hours (Instant Sync)',
        detailTh: 'กำหนดวันเปิด-ปิดและเวลาเปิด-ปิดแยกรายวัน ระบบนำไปคำนวณสล็อต "สั่งล่วงหน้า" ให้ลูกค้าและเปิด/ปิดหน้าร้านอัตโนมัติ',
        detailEn: 'Set per-day schedules; changes apply immediately and drive available customer Pre-order time slots.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'เครื่องปริ้นใบเสร็จ/POS & ตั้งค่าภาษี VAT (ABB)',
        titleEn: 'Bluetooth/Wi-Fi Printer & VAT (ABB)',
        detailTh: 'เชื่อมต่อเครื่องปริ้นความร้อนสั่งพิมพ์อัตโนมัติตอนออเดอร์เข้าหรือตอนกดรับ พร้อมตั้งค่าร้านจดทะเบียน VAT (รวมในราคา/บวกเพิ่ม)',
        detailEn: 'Connect thermal printers for auto-print on incoming/accepted orders and configure VAT inclusive/exclusive invoicing.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'ยื่นขอเปลี่ยนหมุด GPS ร้าน / บัญชีธนาคาร (รอแอดมิน)',
        titleEn: 'Admin-Approved GPS Pin & Bank Changes',
        detailTh: 'การย้ายพิกัดหน้าร้านหรือเปลี่ยนบัญชีรับเงินต้องส่งคำขอให้แอดมินตรวจสอบ ป้องกันการสวมสิทธิ์และช่วยให้ไรเดอร์ปักหมุดถูกจริง',
        detailEn: 'Relocating the store pin or updating bank details requires admin review to protect payouts and rider navigation.',
      },
    ],
    proTipsTh: [
      'เมนู "ลบร้านค้าและบัญชีถาวร" จะแสดงเฉพาะบัญชีเจ้าของร้าน (Owner) เท่านั้น พนักงานไม่สามารถลบได้',
      'ตรวจสอบหมุดร้านให้ตรงหน้าร้านจริงเสมอ เพราะค่าส่งลูกค้าและระยะคลื่นไรเดอร์ 3 กม. อิงจากหมุดนี้',
    ],
    proTipsEn: [
      'Account deletion is strictly visible to the Owner and hidden from all staff accounts.',
      'Accurate store pins ensure exact delivery pricing and proper 3 km Smart Wave rider dispatch.',
    ],
    deepLinkRoute: '/(merchant)/profile',
    deepLinkLabelTh: 'ไปที่ข้อมูลร้านค้า',
    deepLinkLabelEn: 'Go to Store Profile',
    keywords: ['ข้อมูลร้าน', 'เวลาทำการ', '7 วัน', 'เครื่องปริ้น', 'pos', 'bluetooth', 'vat', 'ย้ายหมุด', 'บัญชีธนาคาร', 'profile'],
  },
  {
    id: 'merchant_staff_rbac',
    app: 'merchant',
    order: 7,
    categoryId: 'profile_staff',
    categoryLabelTh: 'ข้อมูลร้าน · เครื่องปริ้น · พนักงาน PIN',
    categoryLabelEn: 'Profile · POS · Staff PIN',
    screenNameTh: 'พนักงาน & สาขา · สิทธิ์ 3 บทบาท & สลับด้วย PIN 4 หลัก',
    screenNameEn: 'Staff & Multi-Branch · 3 Roles & 4-Digit PIN',
    summaryTh: 'เพิ่มพนักงานแยกตามสาขา กำหนดสิทธิ์ 8 รายการ และสลับผู้ใช้งานบนเครื่องเดียวกันด้วยรหัส PIN 4 หลัก',
    summaryEn: 'Add staff per branch, assign 3 role presets across 8 granular permissions, and switch active operators on shared devices with a 4-digit PIN.',
    callouts: [
      {
        step: 1,
        badge: '①',
        titleTh: 'ค้นหา & กรองรายชื่อพนักงานตามบทบาท/สาขา',
        titleEn: 'Search & Filter Staff List',
        detailTh: 'ค้นหาจากชื่อพนักงานหรือเบอร์โทรศัพท์ พร้อมปุ่มกรองบทบาทมุมขวาบน เห็นชัดว่าใครดูแลสาขาไหนอยู่',
        detailEn: 'Find staff by name or phone and filter by role preset across your store branches.',
      },
      {
        step: 2,
        badge: '②',
        titleTh: '3 บทบาทสำเร็จรูป & 8 สิทธิ์ละเอียด (RBAC)',
        titleEn: '3 Roles & 8 Granular Permissions',
        detailTh: 'เลือกระหว่างผู้จัดการ / แคชเชียร์-รับออเดอร์ / ครัว-สต็อก โดยเจ้าของล็อกไม่ให้พนักงานเข้าถึงกระเป๋าเงิน เลขบัญชี และการลบร้านได้ 100%',
        detailEn: 'Assign Manager, Cashier, or Kitchen roles with 8 permission flags. Wallet, bank editing, and store deletion remain Owner-only.',
      },
      {
        step: 3,
        badge: '③',
        titleTh: 'ตั้งรหัส PIN 4 หลัก สลับบัญชีในเครื่องเดียวได้ทันที',
        titleEn: '4-Digit PIN Switcher on Shared Tablet',
        detailTh: 'พนักงานเข้าเครื่องหน้าร้านด้วยการกดชื่อตัวเอง + กรอก PIN 4 หลัก ในหน้า "การตั้งค่า" โดยไม่ต้องออกจากระบบหลักของร้าน',
        detailEn: 'Staff switch into their scoped permissions via 4-digit PIN inside Settings without signing out the store device.',
      },
      {
        step: 4,
        badge: '④',
        titleTh: 'เพิ่มสาขาใหม่ (เฉพาะเจ้าของร้าน) & แยกตั้งค่ารายสาขา',
        titleEn: 'Multi-Branch Management (Owner-Only)',
        detailTh: 'เจ้าของร้านสามารถสร้างสาขาเพิ่มเติม ตั้งรับออเดอร์อัตโนมัติ/เวลาเตรียมแยกสาขา และกำหนดพนักงานประจำแต่ละสาขาได้อิสระ',
        detailEn: 'Owners can add new branches, customize auto-accept/prep time per branch, and assign staff selectively.',
      },
    ],
    proTipsTh: [
      'ควรตั้ง PIN 4 หลักเฉพาะตัวให้พนักงานแต่ละคน และเปลี่ยนทันทีเมื่อมีพนักงานลาออก',
      'เจ้าของร้านสามารถสลับกลับโหมดเจ้าของเต็มสิทธิ์ได้ตลอดด้วย PIN เจ้าของร้าน',
    ],
    proTipsEn: [
      'Issue unique 4-digit PINs per employee and deactivate/update PINs immediately when staff leave.',
      'Switch back to full Owner mode anytime using the owner PIN.',
    ],
    deepLinkRoute: '/(merchant)/staff',
    deepLinkLabelTh: 'ไปที่รายชื่อพนักงาน',
    deepLinkLabelEn: 'Go to Staff List',
    keywords: ['พนักงาน', 'pin', '4 หลัก', 'สิทธิ์', 'rbac', 'สาขา', 'ผู้จัดการ', 'แคชเชียร์', 'ครัว', 'staff'],
  },
];

export function getVisualGuideTopicsByApp(app: VisualGuideAppId): VisualGuideTopic[] {
  return VISUAL_GUIDE_TOPICS.filter((t) => t.app === app).sort((a, b) => a.order - b.order);
}

export function getVisualGuideCategoriesByApp(
  app: VisualGuideAppId,
  lang: 'th' | 'en' = 'th'
): Array<{ value: string; label: string; sublabel?: string }> {
  return (VISUAL_GUIDE_CATEGORIES[app] || []).map((c) => ({
    value: c.id,
    label: lang === 'en' ? c.labelEn : c.labelTh,
    sublabel: lang === 'en' ? c.sublabelEn : c.sublabelTh,
  }));
}

export function getVisualGuideTopicById(
  id?: string | null
): VisualGuideTopic | undefined {
  if (!id) return undefined;
  return VISUAL_GUIDE_TOPICS.find((t) => t.id === id);
}

function normalizeQuery(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u0E48-\u0E4C]/g, '')
    .trim();
}

export function searchVisualGuideTopics(
  app: VisualGuideAppId,
  query: string,
  categoryId = 'all'
): VisualGuideTopic[] {
  const base = getVisualGuideTopicsByApp(app).filter(
    (t) => categoryId === 'all' || t.categoryId === categoryId
  );
  const q = normalizeQuery(query);
  if (!q) return base;
  return base.filter((t) => {
    const haystack = normalizeQuery(
      [
        t.screenNameTh,
        t.screenNameEn,
        t.summaryTh,
        t.summaryEn,
        t.categoryLabelTh,
        t.categoryLabelEn,
        ...t.keywords,
        ...t.callouts.flatMap((c) => [c.titleTh, c.detailTh, c.titleEn, c.detailEn]),
        ...t.proTipsTh,
      ].join(' ')
    );
    return haystack.includes(q);
  });
}
