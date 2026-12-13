import type { AppLanguage } from '../i18n/customerTranslations';

export interface OrderDisplayMeta {
  typeTag: string;
  shopEmoji: string;
  vehicleTileType: 'bike' | 'car';
  serviceType: 'food' | 'bike' | 'car' | 'mart' | 'parcel' | 'laundry';
  driverLabel: string;
}

export function getOrderDisplayMeta(order: any, lang: AppLanguage = 'th'): OrderDisplayMeta {
  const isEn = lang === 'en';
  if (!order) {
    return {
      typeTag: isEn ? '🍲 Food Delivery' : '🍲 อาหารเดลิเวอรี',
      shopEmoji: '🍲',
      vehicleTileType: 'bike',
      serviceType: 'food',
      driverLabel: isEn ? 'Rider' : 'ไรเดอร์',
    };
  }

  const shopName = String(order?.shop_name || order?.merchant_profiles?.shop_name || '');
  const vehicle = String(order?.vehicle_type || '').toLowerCase();
  const orderType = String(order?.order_type || order?.service_type || '').toLowerCase();
  const orderNo = String(order?.order_no || '');
  const gpExclusionReason = String(order?.gp_exclusion_reason || '');

  if (
    orderType === 'laundry' ||
    orderNo.startsWith('LD-') ||
    gpExclusionReason.includes('Laundry') ||
    shopName.includes('ซัก-อบ')
  ) {
    return {
      typeTag: isEn ? '🧺 DUMRI Wash & Dry' : 'ซัก-อบผ้า DUMRI',
      shopEmoji: '🧺',
      vehicleTileType: vehicle === 'car' ? 'car' : 'bike',
      serviceType: 'laundry',
      driverLabel: vehicle === 'car' ? (isEn ? 'Driver' : 'คนขับ') : (isEn ? 'Rider' : 'ไรเดอร์'),
    };
  }

  const isParcel =
    orderType === 'parcel' ||
    shopName.includes('ส่งพัสดุ') ||
    shopName.includes('Express') ||
    shopName.includes('พัสดุ');

  const isMart =
    orderType === 'mart' ||
    shopName.includes('มาร์ท') ||
    shopName.includes('ตลาด') ||
    shopName.includes('ฝากซื้อ');

  const isCar =
    vehicle === 'car' ||
    shopName.includes('รถยนต์') ||
    shopName.includes('Dumri Car') ||
    shopName.includes('ชิ้นใหญ่') ||
    shopName.includes('4 ที่นั่ง');

  const isRide =
    (orderType === 'ride' || (!isMart && !isParcel && (shopName.includes('เรียกรถ') || shopName.includes('เดินทาง') || shopName.includes('วิน')))) &&
    !isParcel;

  if (isParcel) {
    return {
      typeTag: isCar
        ? isEn
          ? '📦 Express Parcel (Car)'
          : '📦 ส่งพัสดุด่วน (รถยนต์)'
        : isEn
        ? '📦 Express Parcel (Bike)'
        : '📦 ส่งพัสดุด่วน (มอเตอร์ไซค์)',
      shopEmoji: '📦',
      vehicleTileType: isCar ? 'car' : 'bike',
      serviceType: 'parcel',
      driverLabel: isCar ? (isEn ? 'Driver' : 'คนขับ') : (isEn ? 'Rider' : 'ไรเดอร์'),
    };
  }

  if (isRide) {
    if (isCar) {
      return {
        typeTag: isEn ? '🚗 Car Ride (4 Seats)' : '🚗 บริการเรียกรถยนต์ (4 ที่นั่ง)',
        shopEmoji: '🚗',
        vehicleTileType: 'car',
        serviceType: 'car',
        driverLabel: isEn ? 'Driver' : 'คนขับ',
      };
    }
    return {
      typeTag: isEn ? '🛵 Motorbike Ride' : '🛵 บริการเรียกวิน (มอเตอร์ไซค์)',
      shopEmoji: '🛵',
      vehicleTileType: 'bike',
      serviceType: 'bike',
      driverLabel: isEn ? 'Rider' : 'ไรเดอร์',
    };
  }

  if (isMart) {
    return {
      typeTag: isEn ? '🛍️ Fresh Mart Shopping' : '🛍️ ฝากซื้อของมาร์ท',
      shopEmoji: '🛒',
      vehicleTileType: isCar ? 'car' : 'bike',
      serviceType: 'mart',
      driverLabel: isCar ? (isEn ? 'Driver' : 'คนขับ') : (isEn ? 'Rider' : 'ไรเดอร์'),
    };
  }

  return {
    typeTag: isEn ? '🍲 Food Delivery' : '🍲 อาหารเดลิเวอรี',
    shopEmoji: '🍲',
    vehicleTileType: 'bike',
    serviceType: 'food',
    driverLabel: isEn ? 'Rider' : 'ไรเดอร์',
  };
}
