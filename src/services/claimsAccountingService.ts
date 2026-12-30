import { supabase } from '../lib/supabase';
import type { InvestorPeriodMode } from '../utils/investorDividendRules';

export type ClaimType =
  | 'no_show_return_shop'
  | 'wrong_or_damaged_food'
  | 'rider_fault_comp'
  | 'merchant_fault_comp'
  | 'platform_goodwill'
  | 'other_claim';

export type FaultParty = 'customer' | 'merchant' | 'rider' | 'platform' | 'shared';

export const CLAIM_TYPE_OPTIONS: Array<{ value: ClaimType; label: string; sublabel?: string }> = [
  { value: 'no_show_return_shop', label: 'ลูกค้าไม่รับของ / คืนร้าน (กฎข้อ 26)', sublabel: 'คืนทุนค่าอาหารและจ่ายค่ารอบไรเดอร์' },
  { value: 'wrong_or_damaged_food', label: 'อาหารผิด / หกเสียหายระหว่างส่ง', sublabel: 'ชดเชยลูกค้า/ร้าน/ไรเดอร์' },
  { value: 'merchant_fault_comp', label: 'ความผิดพลาดฝั่งร้านค้า', sublabel: 'ร้านทำผิดเมนูหรือของไม่ครบ' },
  { value: 'rider_fault_comp', label: 'ความผิดพลาดฝั่งไรเดอร์', sublabel: 'ส่งผิดบ้าน/ขับรถทำอาหารเสียหาย' },
  { value: 'platform_goodwill', label: 'เยียวยาพิเศษโดยแพลตฟอร์ม', sublabel: 'ดูแลความพึงพอใจกรณีเหตุสุดวิสัย' },
  { value: 'other_claim', label: 'เคลม/ชดเชยกรณีอื่นๆ', sublabel: 'ระบุรายละเอียดในช่องเหตุผล' },
];

export const FAULT_PARTY_OPTIONS: Array<{ value: FaultParty; label: string }> = [
  { value: 'customer', label: 'ลูกค้า (Customer)' },
  { value: 'merchant', label: 'ร้านค้า (Merchant)' },
  { value: 'rider', label: 'ไรเดอร์ (Rider)' },
  { value: 'platform', label: 'แพลตฟอร์ม / เหตุสุดวิสัย' },
  { value: 'shared', label: 'รับผิดชอบร่วมกัน (Shared)' },
];

export function getClaimTypeLabel(type: string): string {
  return CLAIM_TYPE_OPTIONS.find((o) => o.value === type)?.label || 'เคลม/ชดเชยกรณีอื่นๆ';
}

export function getFaultPartyLabel(party: string): string {
  return FAULT_PARTY_OPTIONS.find((o) => o.value === party)?.label || 'แพลตฟอร์ม';
}

export interface ClaimPayoutItem {
  id: number;
  claim_code: string;
  claim_date: string;
  order_id: number | null;
  order_no: string | null;
  complaint_id: number | null;
  claim_type: ClaimType;
  fault_party: FaultParty;
  payment_collected_by_platform: number;
  rider_id: number | null;
  rider_name: string | null;
  rider_delivery_fee_comp: number;
  rider_food_reimbursement: number;
  merchant_id: number | null;
  merchant_name: string | null;
  merchant_food_payout_comp: number;
  customer_refund_amount: number;
  total_claim_payout: number;
  platform_net_impact: number;
  evidence_photo_url: string | null;
  reason: string;
  status: 'credited' | 'reversed';
  created_at: string;
}

export interface ClaimsReportBucket {
  bucket_key: string;
  label: string;
  orders_count: number;
  gross_revenue: number;
  claims_count: number;
  total_claims_payout: number;
  platform_absorbed_loss: number;
  net_after_claims: number;
}

export interface ClaimsReportData {
  period: {
    mode: InvestorPeriodMode;
    year: number;
    month: number;
    start_date: string;
    end_date: string;
  };
  summary: {
    delivered_orders: number;
    gross_platform_revenue: number;
    claims_count: number;
    rider_delivery_fee_total: number;
    rider_food_reimb_total: number;
    merchant_payout_comp_total: number;
    customer_refund_total: number;
    total_claims_payout: number;
    platform_collected_on_claims: number;
    platform_absorbed_loss: number;
    net_revenue_after_claims: number;
  };
  series: ClaimsReportBucket[];
  recent_claims: ClaimPayoutItem[];
  generated_at: string;
}

export interface RecordClaimPayoutInput {
  orderId?: number | null;
  orderNo?: string | null;
  complaintId?: number | null;
  claimType: ClaimType;
  faultParty: FaultParty;
  riderId?: number | null;
  riderDeliveryFeeComp?: number;
  riderFoodReimbursement?: number;
  merchantId?: number | null;
  merchantFoodPayoutComp?: number;
  customerRefundAmount?: number;
  paymentCollected?: number;
  reason: string;
}

export interface NoShowReturnResult {
  ok: boolean;
  claim_id: number;
  claim_code: string;
  order_id: number;
  rider_delivery_fee_comp: number;
  rider_food_reimbursement: number;
  merchant_food_payout_comp: number;
  payment_collected_by_platform: number;
  total_claim_payout: number;
  platform_net_impact: number;
  phone_banned?: boolean;
  consecutive_no_shows?: number;
  no_show_ban_threshold?: number;
}

function mapClaimRow(raw: any): ClaimPayoutItem {
  return {
    id: Number(raw?.id || 0),
    claim_code: String(raw?.claim_code || ''),
    claim_date: String(raw?.claim_date || ''),
    order_id: raw?.order_id ? Number(raw.order_id) : null,
    order_no: raw?.order_no ? String(raw.order_no) : null,
    complaint_id: raw?.complaint_id ? Number(raw.complaint_id) : null,
    claim_type: String(raw?.claim_type || 'other_claim') as ClaimType,
    fault_party: String(raw?.fault_party || 'platform') as FaultParty,
    payment_collected_by_platform: Number(raw?.payment_collected_by_platform || 0),
    rider_id: raw?.rider_id ? Number(raw.rider_id) : null,
    rider_name: raw?.rider_name ? String(raw.rider_name) : null,
    rider_delivery_fee_comp: Number(raw?.rider_delivery_fee_comp || 0),
    rider_food_reimbursement: Number(raw?.rider_food_reimbursement || 0),
    merchant_id: raw?.merchant_id ? Number(raw.merchant_id) : null,
    merchant_name: raw?.merchant_name ? String(raw.merchant_name) : null,
    merchant_food_payout_comp: Number(raw?.merchant_food_payout_comp || 0),
    customer_refund_amount: Number(raw?.customer_refund_amount || 0),
    total_claim_payout: Number(raw?.total_claim_payout || 0),
    platform_net_impact: Number(raw?.platform_net_impact || 0),
    evidence_photo_url: raw?.evidence_photo_url ? String(raw.evidence_photo_url) : null,
    reason: String(raw?.reason || ''),
    status: raw?.status === 'reversed' ? 'reversed' : 'credited',
    created_at: String(raw?.created_at || new Date().toISOString()),
  };
}

export class ClaimsAccountingService {
  /**
   * Authoritative Rule #26 rider return-to-shop claim & immediate partner wallet credit.
   * Throws on server rejection (never fakes payout).
   */
  static async completeNoShowReturn(params: {
    orderId: number;
    returnPhotoUrl: string;
    riderLat: number;
    riderLng: number;
    callCount: number;
    waitedSeconds: number;
  }): Promise<NoShowReturnResult> {
    const { data, error } = await supabase.rpc('fn_rider_complete_no_show_return', {
      p_order_id: params.orderId,
      p_return_photo_url: params.returnPhotoUrl,
      p_rider_lat: params.riderLat,
      p_rider_lng: params.riderLng,
      p_call_count: params.callCount,
      p_waited_seconds: params.waitedSeconds,
    });
    if (error || !data) {
      throw new Error(error?.message || 'ไม่สามารถบันทึกการคืนอาหารและโอนเงินคืนบนเซิร์ฟเวอร์ได้');
    }
    const r = data as Record<string, any>;
    return {
      ok: Boolean(r.ok),
      claim_id: Number(r.claim_id || 0),
      claim_code: String(r.claim_code || ''),
      order_id: Number(r.order_id || params.orderId),
      rider_delivery_fee_comp: Number(r.rider_delivery_fee_comp || 0),
      rider_food_reimbursement: Number(r.rider_food_reimbursement || 0),
      merchant_food_payout_comp: Number(r.merchant_food_payout_comp || 0),
      payment_collected_by_platform: Number(r.payment_collected_by_platform || 0),
      total_claim_payout: Number(r.total_claim_payout || 0),
      platform_net_impact: Number(r.platform_net_impact || 0),
      phone_banned: Boolean(r.phone_banned),
      consecutive_no_shows: Number(r.consecutive_no_shows || 0),
      no_show_ban_threshold: Number(r.no_show_ban_threshold || 3),
    };
  }

  /**
   * Admin records claim compensation payout; credits rider & merchant withdrawable wallets immediately.
   */
  static async recordClaimPayout(input: RecordClaimPayoutInput): Promise<{
    ok: boolean;
    id: number;
    claim_code: string;
    total_claim_payout: number;
    platform_net_impact: number;
  }> {
    const { data, error } = await supabase.rpc('fn_admin_record_claim_payout', {
      p_order_id: input.orderId ?? null,
      p_order_no: input.orderNo?.trim() || null,
      p_complaint_id: input.complaintId ?? null,
      p_claim_type: input.claimType,
      p_fault_party: input.faultParty,
      p_rider_id: input.riderId ?? null,
      p_rider_delivery_fee_comp: Number(input.riderDeliveryFeeComp || 0),
      p_rider_food_reimbursement: Number(input.riderFoodReimbursement || 0),
      p_merchant_id: input.merchantId ?? null,
      p_merchant_food_payout_comp: Number(input.merchantFoodPayoutComp || 0),
      p_customer_refund_amount: Number(input.customerRefundAmount || 0),
      p_payment_collected: Number(input.paymentCollected || 0),
      p_reason: input.reason.trim(),
    });
    if (error || !data) {
      throw new Error(error?.message || 'ไม่สามารถบันทึกการจ่ายเคลมได้');
    }
    const r = data as Record<string, any>;
    return {
      ok: Boolean(r.ok),
      id: Number(r.id || 0),
      claim_code: String(r.claim_code || ''),
      total_claim_payout: Number(r.total_claim_payout || 0),
      platform_net_impact: Number(r.platform_net_impact || 0),
    };
  }

  static async getClaimsReport(params: {
    period: InvestorPeriodMode;
    year: number;
    month: number;
  }): Promise<ClaimsReportData> {
    const { data, error } = await supabase.rpc('fn_admin_claims_report', {
      p_period: params.period,
      p_year: params.year,
      p_month: params.month,
    });
    if (error || !data) {
      throw new Error(error?.message || 'ไม่สามารถโหลดรายงานการเคลมได้');
    }
    const d = data as Record<string, any>;
    const period = d.period || {};
    const summary = d.summary || {};
    return {
      period: {
        mode: period.mode === 'daily' || period.mode === 'yearly' ? period.mode : 'monthly',
        year: Number(period.year || params.year),
        month: Number(period.month || params.month),
        start_date: String(period.start_date || ''),
        end_date: String(period.end_date || ''),
      },
      summary: {
        delivered_orders: Number(summary.delivered_orders || 0),
        gross_platform_revenue: Number(summary.gross_platform_revenue || 0),
        claims_count: Number(summary.claims_count || 0),
        rider_delivery_fee_total: Number(summary.rider_delivery_fee_total || 0),
        rider_food_reimb_total: Number(summary.rider_food_reimb_total || 0),
        merchant_payout_comp_total: Number(summary.merchant_payout_comp_total || 0),
        customer_refund_total: Number(summary.customer_refund_total || 0),
        total_claims_payout: Number(summary.total_claims_payout || 0),
        platform_collected_on_claims: Number(summary.platform_collected_on_claims || 0),
        platform_absorbed_loss: Number(summary.platform_absorbed_loss || 0),
        net_revenue_after_claims: Number(summary.net_revenue_after_claims || 0),
      },
      series: Array.isArray(d.series)
        ? d.series.map((row: any) => ({
            bucket_key: String(row.bucket_key || ''),
            label: String(row.label || ''),
            orders_count: Number(row.orders_count || 0),
            gross_revenue: Number(row.gross_revenue || 0),
            claims_count: Number(row.claims_count || 0),
            total_claims_payout: Number(row.total_claims_payout || 0),
            platform_absorbed_loss: Number(row.platform_absorbed_loss || 0),
            net_after_claims: Number(row.net_after_claims || 0),
          }))
        : [],
      recent_claims: Array.isArray(d.recent_claims) ? d.recent_claims.map(mapClaimRow) : [],
      generated_at: String(d.generated_at || new Date().toISOString()),
    };
  }

  static async getMyPartnerClaims(
    role: 'rider' | 'merchant',
    userId: number
  ): Promise<ClaimPayoutItem[]> {
    if (!Number.isFinite(userId) || userId <= 0) return [];
    const col = role === 'rider' ? 'rider_id' : 'merchant_id';
    const { data, error } = await supabase
      .from('platform_claim_payouts')
      .select('*')
      .eq(col, userId)
      .eq('status', 'credited')
      .order('created_at', { ascending: false })
      .limit(30);
    if (error || !Array.isArray(data)) return [];
    return data.map(mapClaimRow);
  }
}
