export interface OrderDisplayMeta {
  typeTag: string;
  shopEmoji: string;
  vehicleTileType: 'bike' | 'car';
  serviceType: 'food' | 'bike' | 'car' | 'mart' | 'parcel' | 'laundry';
  driverLabel: string;
}

export function getOrderDisplayMeta(order: any): OrderDisplayMeta {
  if (!order) {
    return {
      typeTag: '🍲 อาหารเดลิเวอรี',
      shopEmoji: '🍲',
      vehicleTileType: 'bike',
      serviceType: 'food',
      driverLabel: 'ไรเดอร์',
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
      typeTag: 'ซัก-อบผ้า DUMRI',
      shopEmoji: '🧺',
      vehicleTileType: vehicle === 'car' ? 'car' : 'bike',
      serviceType: 'laundry',
      driverLabel: vehicle === 'car' ? 'คนขับ' : 'ไรเดอร์',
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
      typeTag: isCar ? '📦 ส่งพัสดุด่วน (รถยนต์)' : '📦 ส่งพัสดุด่วน (มอเตอร์ไซค์)',
      shopEmoji: '📦',
      vehicleTileType: isCar ? 'car' : 'bike',
      serviceType: 'parcel',
      driverLabel: isCar ? 'คนขับ' : 'ไรเดอร์',
    };
  }

  if (isRide) {
    if (isCar) {
      return {
        typeTag: '🚗 บริการเรียกรถยนต์ (4 ที่นั่ง)',
        shopEmoji: '🚗',
        vehicleTileType: 'car',
        serviceType: 'car',
        driverLabel: 'คนขับ',
      };
    }
    return {
      typeTag: '🛵 บริการเรียกวิน (มอเตอร์ไซค์)',
      shopEmoji: '🛵',
      vehicleTileType: 'bike',
      serviceType: 'bike',
      driverLabel: 'ไรเดอร์',
    };
  }

  if (isMart) {
    return {
      typeTag: '🛍️ ฝากซื้อของมาร์ท',
      shopEmoji: '🛒',
      vehicleTileType: isCar ? 'car' : 'bike',
      serviceType: 'mart',
      driverLabel: isCar ? 'คนขับ' : 'ไรเดอร์',
    };
  }

  return {
    typeTag: '🍲 อาหารเดลิเวอรี',
    shopEmoji: '🍲',
    vehicleTileType: 'bike',
    serviceType: 'food',
    driverLabel: 'ไรเดอร์',
  };
}
