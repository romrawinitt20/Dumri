export type AppLanguage = 'th' | 'en';

export const DEFAULT_APP_LANGUAGE: AppLanguage = 'th';
export const LANGUAGE_STORAGE_KEY = 'dumri_customer_language_v1';

export const CUSTOMER_TRANSLATIONS = {
  th: {
    'lang.label': 'ภาษา / Language',
    'lang.th': 'ไทย',
    'lang.en': 'English',

    'nav.home': 'หน้าแรก',
    'nav.orders': 'รายการสั่งซื้อ',
    'nav.messages': 'ข้อความ',
    'nav.account': 'บัญชีของฉัน',

    'common.back': '← กลับ',
    'common.close': 'ปิด',
    'common.cancel': 'ยกเลิก',
    'common.confirm': 'ยืนยัน',
    'common.save': 'บันทึก',
    'common.edit': 'แก้ไข',
    'common.delete': 'ลบ',
    'common.search': 'ค้นหา',
    'common.loading': 'กำลังโหลด...',
    'common.retry': 'ลองใหม่',
    'common.baht': '฿',
    'common.km': 'กม.',
    'common.min': 'นาที',
    'common.items': 'รายการ',
    'common.pieces': 'ชิ้น',
    'common.free': 'ฟรี ฿0',
    'common.error': 'เกิดข้อผิดพลาด',
    'common.notice': 'แจ้งเตือน',
    'common.see_all': 'ดูทั้งหมด ›',

    'auth.subtitle_customer': 'บริการส่งอาหาร ช้อปของสด และส่งพัสดุในพื้นที่',
    'auth.login_title': 'เข้าสู่ระบบลูกค้า DUMRI',
    'auth.register_title': 'สมัครบัญชีผู้ใช้ DUMRI',
    'auth.phone_label': 'เบอร์โทรศัพท์มือถือ',
    'auth.email_label': 'อีเมล',
    'auth.password_label': 'รหัสผ่าน',
    'auth.fullname_label': 'ชื่อ-นามสกุล',
    'auth.send_otp': 'เข้าสู่ระบบด้วยเบอร์โทร (OTP)',
    'auth.continue_google': 'ดำเนินการต่อด้วย Google',
    'auth.continue_facebook': 'ดำเนินการต่อด้วย Facebook',
    'auth.continue_email': 'เข้าสู่ระบบด้วยอีเมล',
    'auth.forgot_password': 'ลืมรหัสผ่าน?',
    'auth.verify_otp_title': 'ยืนยันรหัส OTP',
    'auth.verify_otp_btn': 'ยืนยันรหัส OTP',
    'auth.resend_otp': 'ส่งรหัสอีกครั้ง',
    'auth.logout': 'ออกจากระบบ',

    'home.search_placeholder': 'ค้นหาร้านอาหาร เมนู หรือบริการ...',
    'home.delivery': 'เดลิเวอรี',
    'home.pickup': 'รับเองที่ร้าน',
    'home.food': 'สั่งอาหาร',
    'home.mart': 'ฝากซื้อของมาร์ท',
    'home.express': 'ส่งพัสดุ Express',
    'home.laundry': 'ซัก-อบผ้า',
    'home.community': 'บริการชุมชน',
    'home.popular_shops': 'ร้านยอดนิยมแนะนำ',
    'home.nearby_shops': 'ร้านอาหารใกล้คุณ',
    'home.out_of_range': 'อยู่นอกพื้นที่ส่ง (เกิน 25 กม.)',

    'shop.menu': 'เมนูอาหาร',
    'shop.reviews': 'รีวิวร้านค้า',
    'shop.info': 'ข้อมูลร้าน',
    'shop.prep_time': 'เตรียมอาหาร',
    'shop.delivery_fee': 'ค่าส่งระยะนี้',
    'shop.view_cart': 'ดูตะกร้าสินค้า',
    'shop.add_to_cart': 'เพิ่มลงตะกร้า',

    'schedule.order_now': '⚡ สั่งทันที',
    'schedule.pre_order': '📅 สั่งล่วงหน้า',
    'schedule.today': 'วันนี้',
    'schedule.tomorrow': 'พรุ่งนี้',
    'schedule.select_time': 'เลือกเวลารับอาหาร',

    'cart.title': 'ตะกร้าอาหาร',
    'cart.empty': 'ยังไม่มีรายการอาหารในตะกร้า',
    'cart.checkout': 'ไปหน้าชำระเงิน',

    'checkout.title': 'ยืนยันคำสั่งซื้อ',
    'checkout.place_order': 'ยืนยันสั่งซื้อ',
    'checkout.payment_method': 'วิธีการชำระเงิน',
    'checkout.promptpay': 'พร้อมเพย์ QR',
    'checkout.cash': 'เงินสดปลายทาง',
    'checkout.subtotal': 'ค่าอาหาร',
    'checkout.delivery_fee': 'ค่าจัดส่ง',
    'checkout.platform_fee': 'ค่าบริการระบบ',
    'checkout.total': 'ยอดชำระสุทธิ',

    'order.tracking_title': 'ติดตามคำสั่งซื้อ',
    'order.cancel_order': 'ยกเลิกคำสั่งซื้อ',
    'order.rate_review': 'ให้คะแนน & รีวิว',
    'order.call_rider': 'โทรหาไรเดอร์',
    'order.call_shop': 'โทรหาร้านค้า',

    'status.pending_payment': 'รอชำระเงิน / แนบสลิป',
    'status.placed': 'ส่งคำสั่งซื้อแล้ว รอยืนยัน',
    'status.merchant_accepted': 'ร้านค้ารับออเดอร์แล้ว',
    'status.preparing': 'กำลังปรุงอาหารสดใหม่',
    'status.ready_for_pickup': 'อาหารพร้อมส่ง รอไรเดอร์',
    'status.rider_assigned': 'ไรเดอร์กำลังเดินทางไปร้าน',
    'status.picked_up': 'ไรเดอร์รับของแล้ว กำลังไปส่ง',
    'status.delivering': 'ไรเดอร์กำลังนำส่งถึงคุณ',
    'status.delivered': 'จัดส่งสำเร็จเรียบร้อยแล้ว',
    'status.cancelled': 'ยกเลิกคำสั่งซื้อแล้ว',
    'status.merchant_rejected': 'ร้านค้าปฏิเสธออเดอร์',

    'profile.title': 'บัญชีของฉัน',
    'profile.addresses': 'ที่อยู่จัดส่งของฉัน',
    'profile.payments': 'วิธีชำระเงินของฉัน',
    'profile.rewards': 'เหรียญ DUMRI & สิทธิพิเศษ',
    'profile.edit_profile': 'แก้ไขข้อมูลบัญชี',
    'profile.delete_account': '🗑️ ลบบัญชีผู้ใช้ถาวร',

    'support.title': 'ข้อความ & ติดต่อ',
    'mart.title': 'มาร์ท • ฝากซื้อของสด',
    'express.title': 'ส่งพัสดุ Express',
    'laundry.title': 'บริการซัก-อบผ้า DUMRI',
  },
  en: {
    'lang.label': 'Language / ภาษา',
    'lang.th': 'ไทย',
    'lang.en': 'English',

    'nav.home': 'Home',
    'nav.orders': 'Orders',
    'nav.messages': 'Messages',
    'nav.account': 'Account',

    'common.back': '← Back',
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.confirm': 'Confirm',
    'common.save': 'Save',
    'common.edit': 'Edit',
    'common.delete': 'Delete',
    'common.search': 'Search',
    'common.loading': 'Loading...',
    'common.retry': 'Try again',
    'common.baht': '฿',
    'common.km': 'km',
    'common.min': 'min',
    'common.items': 'items',
    'common.pieces': 'pcs',
    'common.free': 'Free ฿0',
    'common.error': 'Error',
    'common.notice': 'Notice',
    'common.see_all': 'See all ›',

    'auth.subtitle_customer': 'Local food delivery, fresh mart shopping, and parcel express',
    'auth.login_title': 'Sign in to DUMRI',
    'auth.register_title': 'Create DUMRI Account',
    'auth.phone_label': 'Mobile Phone Number',
    'auth.email_label': 'Email Address',
    'auth.password_label': 'Password',
    'auth.fullname_label': 'Full Name',
    'auth.send_otp': 'Continue with Phone (OTP)',
    'auth.continue_google': 'Continue with Google',
    'auth.continue_facebook': 'Continue with Facebook',
    'auth.continue_email': 'Sign in with Email',
    'auth.forgot_password': 'Forgot password?',
    'auth.verify_otp_title': 'Verify OTP Code',
    'auth.verify_otp_btn': 'Verify OTP',
    'auth.resend_otp': 'Resend code',
    'auth.logout': 'Sign Out',

    'home.search_placeholder': 'Search restaurants, dishes, or services...',
    'home.delivery': 'Delivery',
    'home.pickup': 'Self Pick-up',
    'home.food': 'Food',
    'home.mart': 'Fresh Mart',
    'home.express': 'Express Parcel',
    'home.laundry': 'Wash & Dry',
    'home.community': 'Community',
    'home.popular_shops': 'Popular Near You',
    'home.nearby_shops': 'Nearby Restaurants',
    'home.out_of_range': 'Outside delivery area (> 25 km)',

    'shop.menu': 'Menu',
    'shop.reviews': 'Reviews',
    'shop.info': 'Store Info',
    'shop.prep_time': 'Prep time',
    'shop.delivery_fee': 'Delivery fee',
    'shop.view_cart': 'View Cart',
    'shop.add_to_cart': 'Add to Cart',

    'schedule.order_now': '⚡ Order Now',
    'schedule.pre_order': '📅 Pre-order',
    'schedule.today': 'Today',
    'schedule.tomorrow': 'Tomorrow',
    'schedule.select_time': 'Choose receive time',

    'cart.title': 'Food Cart',
    'cart.empty': 'Your cart is empty',
    'cart.checkout': 'Proceed to Checkout',

    'checkout.title': 'Confirm Order',
    'checkout.place_order': 'Place Order',
    'checkout.payment_method': 'Payment Method',
    'checkout.promptpay': 'PromptPay QR',
    'checkout.cash': 'Cash on Delivery',
    'checkout.subtotal': 'Food Subtotal',
    'checkout.delivery_fee': 'Delivery Fee',
    'checkout.platform_fee': 'Platform Fee',
    'checkout.total': 'Total Amount',

    'order.tracking_title': 'Track Order',
    'order.cancel_order': 'Cancel Order',
    'order.rate_review': 'Rate & Review',
    'order.call_rider': 'Call Rider',
    'order.call_shop': 'Call Store',

    'status.pending_payment': 'Awaiting Payment / Slip',
    'status.placed': 'Order Placed • Awaiting Confirmation',
    'status.merchant_accepted': 'Store Accepted Order',
    'status.preparing': 'Preparing Fresh Food',
    'status.ready_for_pickup': 'Food Ready • Waiting for Rider',
    'status.rider_assigned': 'Rider Heading to Store',
    'status.picked_up': 'Picked Up • On the Way',
    'status.delivering': 'Delivering to You',
    'status.delivered': 'Delivered Successfully',
    'status.cancelled': 'Order Cancelled',
    'status.merchant_rejected': 'Store Declined Order',

    'profile.title': 'My Account',
    'profile.addresses': 'My Delivery Addresses',
    'profile.payments': 'Payment Methods',
    'profile.rewards': 'DUMRI Coins & Perks',
    'profile.edit_profile': 'Edit Account Details',
    'profile.delete_account': '🗑️ Delete Account Permanently',

    'support.title': 'Messages & Support',
    'mart.title': 'Mart • Fresh Shopping',
    'express.title': 'Express Parcel',
    'laundry.title': 'DUMRI Wash & Dry',
  },
} as const;

export type CustomerTranslationKey = keyof typeof CUSTOMER_TRANSLATIONS.th;

export function normalizeAppLanguage(raw?: string | null): AppLanguage {
  const val = String(raw || '').trim().toLowerCase();
  return val === 'en' ? 'en' : 'th';
}

export function translateCustomerKey(
  lang: AppLanguage,
  key: CustomerTranslationKey,
  vars?: Record<string, string | number>
): string {
  const table = CUSTOMER_TRANSLATIONS[lang] || CUSTOMER_TRANSLATIONS.th;
  let template: string = table[key] ?? CUSTOMER_TRANSLATIONS.th[key] ?? String(key);
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v));
    }
  }
  return template;
}

export function pickLocalizedText(lang: AppLanguage, thText: string, enText: string): string {
  return lang === 'en' ? enText : thText;
}

export function getOrderStatusLabelLocalized(status: string, lang: AppLanguage = 'th'): string {
  const key = `status.${String(status || '').trim()}` as CustomerTranslationKey;
  if (key in CUSTOMER_TRANSLATIONS.th) {
    return translateCustomerKey(lang, key);
  }
  return String(status || '');
}
