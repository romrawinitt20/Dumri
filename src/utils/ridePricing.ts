/**
 * Dumri Ride-Hailing Fare Engine (ระบบคำนวณค่าโดยสารเรียกรถรับ-ส่งคน)
 * Strictly adheres to user specifications:
 * - NO traffic surcharges (ไม่บวกเพิ่มตามสภาพการจราจร ราคาโปร่งใส ยุติธรรม)
 * - Base fare starting rate
 * - Plus 5 THB per kilometer (+5 บาทต่อกิโลเมตร)
 * - Customer platform fee: 2 THB fixed
 * - Driver payout: 100% of ride fare
 */

import { PlatformSettingsService } from '../services/platformSettingsService';
import { calculateFoodDeliveryFee, getParcelPricingConfig } from './pricing';

export interface RideVehicleOption {
  id: 'bike' | 'car';
  name: string;
  icon: string;
  description: string;
  capacity: string;
  baseFare: number;
  baseKm: number;
  ratePerKm: number;
}

export function getRideVehicleOptions(): RideVehicleOption[] {
  const s = PlatformSettingsService.getSettingsSync();
  return [
    {
      id: 'bike',
      name: 'Dumri Bike (รถจักรยานยนต์)',
      icon: '🛵',
      description: 'รวดเร็ว คล่องตัว เหมาะกับการเดินทางคนเดียวในอำเภอ',
      capacity: '1 ที่นั่ง',
      baseFare: s.ride_bike_base_fare ?? 20,
      baseKm: 1.0,
      ratePerKm: s.ride_bike_km_rate ?? 5,
    },
    {
      id: 'car',
      name: 'Dumri Car (รถยนต์ 4 ที่นั่ง)',
      icon: '🚗',
      description: 'เดินทางสะดวก ปลอดภัย แอร์เย็น เหมาะกับครอบครัวหรือข้ามอำเภอ',
      capacity: '4 ที่นั่ง',
      baseFare: s.ride_car_base_fare ?? 35,
      baseKm: 1.0,
      ratePerKm: s.ride_car_km_rate ?? 10,
    },
  ];
}

/**
 * Returns vehicle pricing cards tailored to service type:
 * - Parcel (`parcel`): Bike uses 7-tier Food base (default 15 THB), Car uses Car Express rate (default 35 THB).
 * - Passenger Ride (`ride`): Bike (default 20 THB) & Car (default 35 THB).
 */
export function getServiceVehicleOptions(serviceType: 'ride' | 'parcel' = 'ride'): RideVehicleOption[] {
  if (serviceType !== 'parcel') {
    return getRideVehicleOptions();
  }
  const s = PlatformSettingsService.getSettingsSync();
  const parcelCfg = getParcelPricingConfig();
  return [
    {
      id: 'bike',
      name: 'มอเตอร์ไซค์ส่งพัสดุ',
      icon: '🛵',
      description: 'อิงเรตส่งอาหาร 7 ช่วง + ค่าน้ำหนัก (ไม่เกิน 20 กก.)',
      capacity: 'ไม่เกิน 20 กก.',
      baseFare: Number.isFinite(Number(s.food_base_fare)) ? Math.round(Number(s.food_base_fare)) : 15,
      baseKm: 1.0,
      ratePerKm: Number.isFinite(Number(s.food_tier5_per_km)) ? Number(s.food_tier5_per_km) : 5,
    },
    {
      id: 'car',
      name: 'รถยนต์ส่งพัสดุ',
      icon: '🚗',
      description: 'เหมาะกับกล่องใหญ่ ของเยอะ หรือพัสดุหนักเกิน 20 กก.',
      capacity: 'ของใหญ่ / >20 กก.',
      baseFare: parcelCfg.carBaseFare,
      baseKm: 1.0,
      ratePerKm: parcelCfg.carKmRate,
    },
  ];
}

export const RIDE_VEHICLE_OPTIONS: RideVehicleOption[] = [
  {
    id: 'bike',
    name: 'Dumri Bike (รถจักรยานยนต์)',
    icon: '🛵',
    description: 'รวดเร็ว คล่องตัว เหมาะกับการเดินทางคนเดียวในอำเภอ',
    capacity: '1 ที่นั่ง',
    get baseFare() {
      return PlatformSettingsService.getSettingsSync().ride_bike_base_fare ?? 20;
    },
    baseKm: 1.0,
    get ratePerKm() {
      return PlatformSettingsService.getSettingsSync().ride_bike_km_rate ?? 5;
    },
  } as any,
  {
    id: 'car',
    name: 'Dumri Car (รถยนต์ 4 ที่นั่ง)',
    icon: '🚗',
    description: 'เดินทางสะดวก ปลอดภัย แอร์เย็น เหมาะกับครอบครัวหรือข้ามอำเภอ',
    capacity: '4 ที่นั่ง',
    get baseFare() {
      return PlatformSettingsService.getSettingsSync().ride_car_base_fare ?? 35;
    },
    baseKm: 1.0,
    get ratePerKm() {
      return PlatformSettingsService.getSettingsSync().ride_car_km_rate ?? 10;
    },
  } as any,
];

export interface RideFareEstimate {
  distanceKm: number;
  durationMinutes: number;
  baseFare: number;
  distanceFare: number;
  weightKg?: number;
  weightFare?: number;
  trafficSurcharge: number; // Strictly 0
  rideFare: number; // Driver earnings (100%)
  customerPlatformFee: number; // Fixed 2 THB
  totalAmountToPay: number; // What customer pays
  driverPayout: number; // 100% of rideFare
  breakdownText: string;
  recommendCar?: boolean; // True if parcel weight > 20 kg
}

/**
 * Calculates ride & parcel fare strictly matching business rules:
 * - Passenger Ride / Mart (`ride` / `mart`): Bike base 20 + 5/km, Car base 35 + 10/km (adjustable by Super Admin).
 * - Express Parcel (`parcel` — Option 1 GrabExpress/Lalamove model):
 *   - Bike card (`vehicleType = 'bike'`): 7-tier smooth Food Delivery table (default 15 THB) + configurable parcel weight surcharge.
 *   - Car card (`vehicleType = 'car'`): dedicated Car Express rate (default 35 + 10/km) + configurable parcel weight surcharge.
 * - Recommends & enforces car service when parcel weight > 20 kg.
 * - Zero traffic surge
 * - +2 THB customer platform fee (adjustable by Super Admin)
 * - Driver payout: 100% of rideFare (including weight surcharge)
 */
export function calculateRideFare(
  distanceKm: number,
  vehicleType: 'bike' | 'car' = 'bike',
  weightKg: number = 0,
  serviceType: 'ride' | 'parcel' | 'mart' = 'ride'
): RideFareEstimate {
  const rawD = Number(distanceKm);
  const d = Number.isFinite(rawD) ? Math.min(500, Math.max(0.3, rawD)) : 1.0;
  const settings = PlatformSettingsService.getSettingsSync();
  const parcelCfg = getParcelPricingConfig();
  const isBike = vehicleType === 'bike';
  const baseKm = 1.0;

  const rawW = Number(weightKg);
  const w = Number.isFinite(rawW) ? Math.min(500, Math.max(0, rawW)) : 0;

  const freeWeightKg = serviceType === 'parcel' ? parcelCfg.freeWeightKg : 20;
  const overweightPerKg = parcelCfg.overweightPerKg;
  const weightFare = w > freeWeightKg ? Math.ceil(w - freeWeightKg) * overweightPerKg : 0;

  let baseFare: number;
  let distanceFare: number;
  let breakdownBaseText: string;

  if (serviceType === 'parcel' && isBike) {
    const foodBase = Number.isFinite(Number(settings.food_base_fare))
      ? Math.round(Number(settings.food_base_fare))
      : 15;
    const foodTotal = calculateFoodDeliveryFee(d);
    baseFare = foodBase;
    distanceFare = Math.max(0, foodTotal - foodBase);
    breakdownBaseText =
      d <= baseKm
        ? `ส่งพัสดุ (เรตอาหาร 7 ช่วง) เริ่มต้น ${foodBase} บาท`
        : `ส่งพัสดุ (เรตอาหาร 7 ช่วง) ${foodBase} บาท + ระยะทาง ${Number(d.toFixed(1))} กม. (+${distanceFare} บาท)`;
  } else if (serviceType === 'parcel' && !isBike) {
    baseFare = parcelCfg.carBaseFare;
    const ratePerKm = parcelCfg.carKmRate;
    distanceFare = d > baseKm ? Math.ceil(d - baseKm) * ratePerKm : 0;
    breakdownBaseText =
      d <= baseKm
        ? `รถยนต์ส่งพัสดุเริ่มต้น ${baseFare} บาท (ไม่เกิน ${baseKm} กม.)`
        : `รถยนต์ส่งพัสดุเริ่มต้น ${baseFare} บาท + ${Math.ceil(d - baseKm)} กม. × ${ratePerKm} บาท/กม. (+${distanceFare} บาท)`;
  } else {
    baseFare = isBike
      ? (settings.ride_bike_base_fare ?? 20)
      : (settings.ride_car_base_fare ?? 35);
    const ratePerKm = isBike
      ? (settings.ride_bike_km_rate ?? 5)
      : (settings.ride_car_km_rate ?? 10);
    distanceFare = d > baseKm ? Math.ceil(d - baseKm) * ratePerKm : 0;
    breakdownBaseText =
      d <= baseKm
        ? `ค่าเริ่มต้น ${baseFare} บาท (ไม่เกิน ${baseKm} กม.)`
        : `ค่าเริ่มต้น ${baseFare} บาท + ${Math.ceil(d - baseKm)} กม. × ${ratePerKm} บาท/กม. (+${distanceFare} บาท)`;
  }

  const trafficSurcharge = 0; // Strictly zero per user requirement
  const rideFare = baseFare + distanceFare + weightFare;
  const customerPlatformFee = settings.ride_fee_enabled
    ? (settings.ride_platform_fee ?? 2)
    : 0;
  const totalAmountToPay = rideFare + customerPlatformFee;
  const driverPayout = rideFare; // Driver keeps 100% of fare (including weight charge)

  // Estimated travel time (average 35 km/h in district town)
  const durationMinutes = Math.max(3, Math.round((d / 35) * 60) + 2);

  let breakdownText = breakdownBaseText;
  if (weightFare > 0) {
    const extraWeightKg = Math.ceil(w - freeWeightKg);
    breakdownText += ` + ค่าน้ำหนักส่วนเกิน ${extraWeightKg} กก. × ${overweightPerKg}฿ (+${weightFare} บาท)`;
  }

  return {
    distanceKm: Number(d.toFixed(1)),
    durationMinutes,
    baseFare,
    distanceFare,
    weightKg: w,
    weightFare,
    trafficSurcharge,
    rideFare,
    customerPlatformFee,
    totalAmountToPay,
    driverPayout,
    breakdownText,
    recommendCar: w > 20,
  };
}

/**
 * Local landmarks & destinations in Amphoe Si That & Amphoe Tha Khantho
 */
export const LOCAL_RIDE_LANDMARKS = [
  // อ.ศรีธาตุ (อุดรธานี)
  {
    id: 'st-market',
    district: 'ศรีธาตุ',
    name: 'ตลาดสดเทศบาลศรีธาตุ',
    address: 'ถ.ทางหลวง 2023 ต.ศรีธาตุ อ.ศรีธาตุ จ.อุดรธานี',
    lat: 16.9741,
    lng: 103.2216,
    tag: 'ตลาด & ชุมชน',
  },
  {
    id: 'st-hospital',
    district: 'ศรีธาตุ',
    name: 'โรงพยาบาลศรีธาตุ',
    address: '27 ม.13 ต.จำปี อ.ศรีธาตุ จ.อุดรธานี (X5JP+65W)',
    lat: 16.980619,
    lng: 103.185451,
    tag: 'สถานพยาบาล',
  },
  {
    id: 'st-office',
    district: 'ศรีธาตุ',
    name: 'ที่ว่าการอำเภอศรีธาตุ',
    address: 'ต.ศรีธาตุ อ.ศรีธาตุ จ.อุดรธานี',
    lat: 16.9960,
    lng: 103.2240,
    tag: 'สถานที่ราชการ',
  },
  {
    id: 'st-school',
    district: 'ศรีธาตุ',
    name: 'โรงเรียนศรีธาตุพิทยาคม',
    address: 'ต.ศรีธาตุ อ.ศรีธาตุ จ.อุดรธานี',
    lat: 17.0020,
    lng: 103.2260,
    tag: 'สถานศึกษา',
  },

  // อ.ท่าคันโท (กาฬสินธุ์)
  {
    id: 'tk-market',
    district: 'ท่าคันโท',
    name: 'ตลาดสดเทศบาลท่าคันโท',
    address: 'ต.ท่าคันโท อ.ท่าคันโท จ.กาฬสินธุ์',
    lat: 16.9030,
    lng: 103.2450,
    tag: 'ตลาด & ชุมชน',
  },
  {
    id: 'tk-hospital',
    district: 'ท่าคันโท',
    name: 'โรงพยาบาลท่าคันโท',
    address: 'ต.ท่าคันโท อ.ท่าคันโท จ.กาฬสินธุ์',
    lat: 16.9080,
    lng: 103.2410,
    tag: 'สถานพยาบาล',
  },
  {
    id: 'tk-office',
    district: 'ท่าคันโท',
    name: 'ที่ว่าการอำเภอท่าคันโท',
    address: 'ต.ท่าคันโท อ.ท่าคันโท จ.กาฬสินธุ์',
    lat: 16.9010,
    lng: 103.2470,
    tag: 'สถานที่ราชการ',
  },
  {
    id: 'tk-temple',
    district: 'ท่าคันโท',
    name: 'วัดดงคันโท (วัดป่าท่าคันโท)',
    address: 'ต.ท่าคันโท อ.ท่าคันโท จ.กาฬสินธุ์',
    lat: 16.8950,
    lng: 103.2500,
    tag: 'วัด & วัฒนธรรม',
  },
];
