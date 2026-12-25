import { calculateFoodDeliveryFee } from './pricing';

export type LaundryProviderMode = 'owner_managed' | 'open_self_service';
export type LaundryServiceMode = 'wash_dry' | 'wash_dry_fold';
export type LaundryOrderStatus =
  | 'pending_washer'
  | 'pickup_in_progress'
  | 'received_inspecting_payment'
  | 'waiting_machine'
  | 'washing'
  | 'drying'
  | 'ready_for_return'
  | 'returning'
  | 'completed'
  | 'cancelled';

export interface LaundryMachineTier {
  id?: number;
  merchant_id?: number;
  tier_code: string;
  label: string;
  max_weight_kg: number;
  wash_price: number;
  wash_duration_min: number;
  dry_price: number;
  dry_duration_min: number;
  sort_order?: number;
}

/** Standard coin-laundromat drum preset templates for partner setup (NEVER fabricated live shops). */
export const DEFAULT_LAUNDRY_TIERS: LaundryMachineTier[] = [
  {
    tier_code: '9kg',
    label: 'ถังเล็ก ไม่เกิน 9 กก.',
    max_weight_kg: 9,
    wash_price: 40,
    wash_duration_min: 25,
    dry_price: 30,
    dry_duration_min: 25,
    sort_order: 1,
  },
  {
    tier_code: '14kg',
    label: 'ถังกลาง 10–14 กก.',
    max_weight_kg: 14,
    wash_price: 50,
    wash_duration_min: 30,
    dry_price: 40,
    dry_duration_min: 30,
    sort_order: 2,
  },
  {
    tier_code: '18kg',
    label: 'ถังใหญ่ 15–18 กก.',
    max_weight_kg: 18,
    wash_price: 60,
    wash_duration_min: 35,
    dry_price: 50,
    dry_duration_min: 35,
    sort_order: 3,
  },
  {
    tier_code: '20kg',
    label: 'ถังจัมโบ้ 19–20 กก.',
    max_weight_kg: 20,
    wash_price: 70,
    wash_duration_min: 35,
    dry_price: 50,
    dry_duration_min: 40,
    sort_order: 4,
  },
];

export const LAUNDRY_WEIGHT_OPTIONS: Array<{
  label: string;
  value: number;
  tierCode: string;
  sublabel: string;
}> = [
  { label: 'ไม่เกิน 5 กก. (ผ้าซักรายวัน)', value: 5, tierCode: '9kg', sublabel: 'แนะนำถัง 9 กก.' },
  { label: '6–9 กก. (ผ้า 1 ตะกร้ามาตรฐาน)', value: 9, tierCode: '9kg', sublabel: 'แนะนำถัง 9 กก.' },
  { label: '10–14 กก. (ผ้าครอบครัว / ผ้านวมบาง)', value: 14, tierCode: '14kg', sublabel: 'แนะนำถัง 14 กก.' },
  { label: '15–18 กก. (ผ้าเยอะ / ผ้านวม 6 ฟุต)', value: 18, tierCode: '18kg', sublabel: 'แนะนำถัง 18 กก.' },
  { label: '19–20 กก. (เต็มพิกัดขนส่งมาตรฐาน)', value: 20, tierCode: '20kg', sublabel: 'แนะนำถัง 20 กก.' },
  { label: '22 กก. (เกิน 20 กก. บวก +5฿/กก.)', value: 22, tierCode: '20kg', sublabel: 'แนะนำแยกถัง / รถยนต์' },
  { label: '25 กก. (เกิน 20 กก. บวก +5฿/กก.)', value: 25, tierCode: '20kg', sublabel: 'แนะนำแยกถัง / รถยนต์' },
];

export const LAUNDRY_SACHET_QTY_OPTIONS = [
  { label: '0 ซอง (ใส่ตะกร้ามาเอง)', value: 0 },
  { label: '1 ซอง', value: 1 },
  { label: '2 ซอง', value: 2 },
  { label: '3 ซอง', value: 3 },
  { label: '4 ซอง', value: 4 },
  { label: '5 ซอง', value: 5 },
];

export const LAUNDRY_STATUS_META: Record<
  LaundryOrderStatus,
  { label: string; badgeBg: string; badgeText: string; stepIndex: number }
> = {
  pending_washer: {
    label: 'รอพาร์ทเนอร์รับงาน',
    badgeBg: '#FEF9C3',
    badgeText: '#A16207',
    stepIndex: 0,
  },
  pickup_in_progress: {
    label: 'ไรเดอร์กำลังไปรับผ้า (ขา 1)',
    badgeBg: '#E0F2FE',
    badgeText: '#0369A1',
    stepIndex: 1,
  },
  received_inspecting_payment: {
    label: 'ถึงร้านซัก · รอชำระ QR',
    badgeBg: '#FEF3C7',
    badgeText: '#B45309',
    stepIndex: 2,
  },
  waiting_machine: {
    label: 'รอเครื่องซักว่าง (ยังไม่นับเวลา)',
    badgeBg: '#F1F5F9',
    badgeText: '#334155',
    stepIndex: 3,
  },
  washing: {
    label: 'กำลังซักผ้า',
    badgeBg: '#E0F2FE',
    badgeText: '#0284C7',
    stepIndex: 4,
  },
  drying: {
    label: 'กำลังอบผ้า',
    badgeBg: '#FEF3C7',
    badgeText: '#D97706',
    stepIndex: 5,
  },
  ready_for_return: {
    label: 'พร้อมส่งคืน · หาไรเดอร์ขา 2',
    badgeBg: '#ECFDF5',
    badgeText: '#047857',
    stepIndex: 6,
  },
  returning: {
    label: 'ไรเดอร์กำลังนำผ้าส่งคืน (ขา 2)',
    badgeBg: '#E0F2FE',
    badgeText: '#0369A1',
    stepIndex: 7,
  },
  completed: {
    label: 'ส่งมอบผ้าเรียบร้อย',
    badgeBg: '#ECFDF5',
    badgeText: '#059669',
    stepIndex: 8,
  },
  cancelled: {
    label: 'ยกเลิกออเดอร์',
    badgeBg: '#FEF2F2',
    badgeText: '#DC2626',
    stepIndex: -1,
  },
};

export interface LaundryQuoteInput {
  distanceKm: number;
  weightKg: number;
  washCoinFee: number;
  dryCoinFee: number;
  detergentQty: number;
  detergentUnitPrice: number;
  softenerQty: number;
  softenerUnitPrice: number;
  serviceMode: LaundryServiceMode;
  washDryServiceFee?: number;
  washDryFoldServiceFee?: number;
  customerPlatformFee?: number;
  merchantPlatformFee?: number;
  overweightRatePerKg?: number;
}

export interface LaundryQuoteResult {
  distanceKm: number;
  weightKg: number;
  overweightKg: number;
  overweightFeePerLeg: number;
  baseLegFee: number;
  leg1DeliveryFee: number;
  leg2DeliveryFee: number;
  deliveryTotal: number;
  washCoinFee: number;
  dryCoinFee: number;
  coinTotal: number;
  sachetTotal: number;
  serviceFee: number;
  customerPlatformFee: number;
  merchantPlatformFee: number;
  totalAmount: number;
  merchantPayout: number;
}

export function calculateLaundryQuote(input: LaundryQuoteInput): LaundryQuoteResult {
  const safeDist = Math.max(0, Number(input.distanceKm || 0));
  const safeWeight = Math.max(0.5, Number(input.weightKg || 0));
  const overweightRate = Math.max(0, Number(input.overweightRatePerKg ?? 5));
  const overweightKg = safeWeight > 20 ? Math.ceil(safeWeight - 20) : 0;
  const overweightFeePerLeg = overweightKg * overweightRate;

  const baseLegFee = calculateFoodDeliveryFee(safeDist);
  const leg1DeliveryFee = baseLegFee + overweightFeePerLeg;
  const leg2DeliveryFee = baseLegFee + overweightFeePerLeg;
  const deliveryTotal = leg1DeliveryFee + leg2DeliveryFee;

  const washCoinFee = Math.max(0, Number(input.washCoinFee || 0));
  const dryCoinFee = Math.max(0, Number(input.dryCoinFee || 0));
  const coinTotal = Number((washCoinFee + dryCoinFee).toFixed(2));

  const dQty = Math.max(0, Math.floor(Number(input.detergentQty || 0)));
  const sQty = Math.max(0, Math.floor(Number(input.softenerQty || 0)));
  const dUnit = Math.max(0, Number(input.detergentUnitPrice ?? 5));
  const sUnit = Math.max(0, Number(input.softenerUnitPrice ?? 5));
  const sachetTotal = Number((dQty * dUnit + sQty * sUnit).toFixed(2));

  const serviceFee =
    input.serviceMode === 'wash_dry_fold'
      ? Number(input.washDryFoldServiceFee ?? 35)
      : Number(input.washDryServiceFee ?? 25);

  const customerPlatformFee = Number(input.customerPlatformFee ?? 2);
  const merchantPlatformFee = Number(input.merchantPlatformFee ?? 2);

  // GP 0% pass-through on machine coins & sachets; only fixed platform fee (2 THB)
  const totalAmount = Number(
    (coinTotal + sachetTotal + serviceFee + deliveryTotal + customerPlatformFee).toFixed(2)
  );
  const merchantPayout = Math.max(
    0,
    Number((coinTotal + sachetTotal + serviceFee - merchantPlatformFee).toFixed(2))
  );

  return {
    distanceKm: Number(safeDist.toFixed(1)),
    weightKg: safeWeight,
    overweightKg,
    overweightFeePerLeg,
    baseLegFee,
    leg1DeliveryFee,
    leg2DeliveryFee,
    deliveryTotal,
    washCoinFee,
    dryCoinFee,
    coinTotal,
    sachetTotal,
    serviceFee,
    customerPlatformFee,
    merchantPlatformFee,
    totalAmount,
    merchantPayout,
  };
}

export function computeCountdownRemainingSec(
  endsAtIso?: string | null,
  nowMs: number = Date.now()
): number {
  if (!endsAtIso) return 0;
  const endMs = new Date(endsAtIso).getTime();
  if (!Number.isFinite(endMs)) return 0;
  return Math.max(0, Math.ceil((endMs - nowMs) / 1000));
}

export function formatCountdownMMSS(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
