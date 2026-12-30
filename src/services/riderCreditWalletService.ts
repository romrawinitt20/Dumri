import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/supabase';
import { StorageUploadService } from './storageUploadService';

const ACCOUNT_WALLET_ENDPOINT = `${SUPABASE_URL}/functions/v1/dumri-account-wallet`;

export interface RiderCreditTransaction {
  id: number;
  order_id: number | null;
  transaction_type: string;
  amount: number;
  balance_after: number;
  description: string;
  external_reference: string | null;
  created_at: string;
}

export interface RiderCreditTopupRequest {
  id: number;
  request_code: string;
  rider_id: number;
  rider_name?: string;
  rider_phone?: string;
  amount: number;
  slip_url: string;
  slip_hash?: string;
  bank_trans_ref?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  verification_mode?: 'auto_slipok' | 'auto_easyslip' | 'manual_admin' | string;
  verified_provider?: string | null;
  reviewer_name?: string | null;
  reject_reason?: string | null;
  reviewed_by?: number | null;
  reviewed_at?: string | null;
  wallet_tx_id?: number | null;
  created_at: string;
}

export interface RiderTopupHistorySummary {
  todayAmount: number;
  todayCount: number;
  monthAmount: number;
  monthCount: number;
  yearAmount: number;
  yearCount: number;
  pendingCount: number;
  pendingAmount: number;
  approvedCount: number;
  approvedAmount: number;
  rejectedCount: number;
  autoVerifiedCount: number;
  manualApprovedCount: number;
}

export interface PlatformPromptPayTarget {
  bankName: string;
  promptPayId: string;
  accountName: string;
}

export interface RiderCreditWalletSnapshot {
  riderId: number;
  creditBalance: number;
  updatedAt: string;
  negativeLimit: number;
  activeCashReserved: number;
  effectiveAvailableCredit: number;
  debtAmount: number;
  negativeSince: string | null;
  debtOverdueAt: string | null;
  isDebtOverdue: boolean;
  isCashBlocked: boolean;
  lockHours: number;
  completedJobs: number;
  isCustomLimit: boolean;
  defaultNegativeLimit: number;
  trustedNegativeLimit: number;
  trustedMinJobs: number;
  transferableEarnings: number;
  transactions: RiderCreditTransaction[];
  topupRequests: RiderCreditTopupRequest[];
  platformPromptPay: PlatformPromptPayTarget;
}

export interface RiderCreditPolicyConfig {
  defaultNegativeLimit: number;
  trustedNegativeLimit: number;
  trustedMinJobs: number;
  lockHours: number;
}

export interface RiderCreditAccountRow {
  riderId: number;
  fullName: string;
  phone: string;
  vehiclePlate: string;
  isOnline: boolean;
  completedJobs: number;
  balance: number;
  negativeLimit: number;
  creditLimitOverride: number | null;
  isCustomLimit: boolean;
  activeCashReserved: number;
  effectiveAvailableCredit: number;
  debtAmount: number;
  negativeSince: string | null;
  debtOverdueAt: string | null;
  isDebtOverdue: boolean;
}

export interface SubmitTopupResult {
  request: RiderCreditTopupRequest;
  autoVerified: boolean;
  provider?: string;
  newCreditBalance?: number;
  fallbackReason?: string;
}

export interface CashAcceptanceEvaluation {
  allowed: boolean;
  reason?: 'debt_overdue' | 'insufficient_credit';
  effectiveAvailable: number;
}

async function getRealJwtOrThrow(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token || '';
  if (!token || token.startsWith('token-')) {
    throw new Error('กรุณาเข้าสู่ระบบด้วยบัญชีจริงของคุณก่อนทำรายการกระเป๋าเครดิตครับ');
  }
  return token;
}

async function callAccountWalletApi<T = any>(payload: Record<string, any>): Promise<T> {
  const jwt = await getRealJwtOrThrow();
  const res = await fetch(ACCOUNT_WALLET_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${jwt}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `เชื่อมต่อระบบกระเป๋าเครดิตไม่สำเร็จ (HTTP ${res.status})`);
  }
  return data as T;
}

export class RiderCreditWalletService {
  private static creditWalletCache = new Map<
    string,
    { data: RiderCreditWalletSnapshot; fetchedAt: number }
  >();
  private static inFlightCreditWallet = new Map<string, Promise<RiderCreditWalletSnapshot>>();

  static invalidateCreditWalletCache(riderId?: number): void {
    if (riderId) {
      this.creditWalletCache.delete(String(riderId));
      this.creditWalletCache.delete('self');
    } else {
      this.creditWalletCache.clear();
    }
  }
  /**
   * Grab / LINE MAN Dual-Wallet Credit Rule:
   * - PromptPay / online orders -> 0฿ credit required
   * - Food / Express CASH orders -> subtotal + customer platform_fee (default 2฿)
   *   (Rider picks up food cashless at store; platform settles merchant T+1 after GP 5%+2฿;
   *    rider collects full cash from customer and keeps 100% delivery fee!)
   * - Ride CASH orders -> customer platform_fee only (default 2฿)
   *   (Preserves Rule #25 Ride unlimited cash)
   */
  static calculateRequiredCashCredit(params: {
    paymentMethod?: string | null;
    serviceType?: string | null;
    subtotal?: number | null;
    platformFee?: number | null;
  }): number {
    const pm = String(params.paymentMethod || 'promptpay').toLowerCase();
    if (pm !== 'cash') return 0;

    const svc = String(params.serviceType || 'food').toLowerCase();
    const fee = Math.max(0, Math.round(Number(params.platformFee ?? 2) * 100) / 100);
    if (svc === 'ride') {
      return fee;
    }
    const sub = Math.max(0, Math.round(Number(params.subtotal ?? 0) * 100) / 100);
    return Math.round((sub + fee) * 100) / 100;
  }

  /**
   * 100% Prepaid Top-Up Rule Evaluator (No Emergency Negative Float):
   * - PromptPay / online jobs (requiredCredit === 0) are ALWAYS allowed when not overdue.
   * - Cash jobs require (balance + negativeLimit - activeCashReserved) >= requiredCredit
   *   where negativeLimit is enforced as 0 by server policy.
   */
  static evaluateCashAcceptance(params: {
    balance: number;
    negativeLimit: number;
    activeCashReserved: number;
    requiredCredit: number;
    isDebtOverdue: boolean;
  }): CashAcceptanceEvaluation {
    const balance = Number(params.balance || 0);
    const negativeLimit = Math.max(0, Number(params.negativeLimit || 0));
    const reserved = Math.max(0, Number(params.activeCashReserved || 0));
    const required = Math.max(0, Number(params.requiredCredit || 0));
    const effectiveAvailable = Math.round((balance + negativeLimit - reserved) * 100) / 100;

    if (params.isDebtOverdue) {
      return {
        allowed: false,
        reason: 'debt_overdue',
        effectiveAvailable,
      };
    }

    if (required <= 0) {
      return {
        allowed: true,
        effectiveAvailable,
      };
    }

    if (effectiveAvailable < required) {
      return {
        allowed: false,
        reason: 'insufficient_credit',
        effectiveAvailable,
      };
    }

    return {
      allowed: true,
      effectiveAvailable,
    };
  }

  /**
   * Generates a strong SHA-256 fingerprint of the uploaded slip content to prevent duplicate slip reuse.
   */
  static async computeSlipHash(slipDataOrUri: string, amount: number): Promise<string> {
    const normalized = `${slipDataOrUri.slice(0, 65536)}|${Math.round(amount * 100)}`;
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
        const bytes = new TextEncoder().encode(normalized);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      }
    } catch {}

    // Deterministic 64-bit FNV-1a dual-lane fallback for RN environments without crypto.subtle
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= ch ^ (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return `slip_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${normalized.length.toString(16)}`;
  }

  static async getCreditWallet(riderId?: number): Promise<RiderCreditWalletSnapshot> {
    const key = riderId ? String(riderId) : 'self';
    const cached = this.creditWalletCache.get(key);
    if (cached && Date.now() - cached.fetchedAt < 4_000) {
      return cached.data;
    }
    const inFlight = this.inFlightCreditWallet.get(key);
    if (inFlight) {
      return inFlight;
    }
    const flight = callAccountWalletApi<RiderCreditWalletSnapshot>({
      action: 'get_rider_credit_wallet',
      ...(riderId ? { riderId } : {}),
    })
      .then((res) => {
        this.creditWalletCache.set(key, { data: res, fetchedAt: Date.now() });
        return res;
      })
      .finally(() => {
        this.inFlightCreditWallet.delete(key);
      });
    this.inFlightCreditWallet.set(key, flight);
    return flight;
  }

  static async submitTopupRequest(params: {
    riderId: number;
    riderName?: string;
    riderPhone?: string;
    amount: number;
    slipUri: string;
    slipBase64?: string | null;
    slipFingerprintSource?: string;
    bankTransRef?: string;
    qrPayload?: string;
  }): Promise<SubmitTopupResult> {
    let finalSlipUrl = params.slipUri;
    if (finalSlipUrl && !/^https?:\/\//i.test(finalSlipUrl)) {
      const topupRef = `topup_${Date.now()}`;
      const uploaded = await StorageUploadService.uploadImageToBucket({
        bucket: 'payment-slips',
        path: `${params.riderId}/credit_topups/${topupRef}.jpg`,
        uri: finalSlipUrl,
        base64: params.slipBase64,
        compressionPreset: 'slip',
      });
      if (!uploaded?.path) {
        throw new Error('ไม่สามารถอัปโหลดรูปสลิปขึ้นระบบได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่ครับ');
      }
      finalSlipUrl = uploaded.path;
    }

    const slipHash = await this.computeSlipHash(
      params.slipFingerprintSource || params.slipBase64 || params.slipUri,
      params.amount
    );

    const res = await callAccountWalletApi<{
      ok: true;
      request: RiderCreditTopupRequest;
      autoVerified?: boolean;
      provider?: string;
      newCreditBalance?: number;
      fallbackReason?: string;
    }>({
      action: 'submit_rider_credit_topup',
      riderId: params.riderId,
      riderName: params.riderName,
      riderPhone: params.riderPhone,
      amount: params.amount,
      slipUrl: finalSlipUrl,
      slipBase64: params.slipBase64 || undefined,
      qrPayload: params.qrPayload || undefined,
      slipHash,
      bankTransRef: params.bankTransRef || '',
    });

    this.invalidateCreditWalletCache(params.riderId);
    return {
      request: res.request,
      autoVerified: Boolean(res.autoVerified),
      provider: res.provider,
      newCreditBalance: res.newCreditBalance,
      fallbackReason: res.fallbackReason,
    };
  }

  static async transferEarningsToCredit(amount: number): Promise<{
    transferRef: string;
    transferredAmount: number;
    newCreditBalance: number;
    remainingEarnings: number;
  }> {
    const res = await callAccountWalletApi({
      action: 'transfer_rider_earnings_to_credit',
      amount,
    });
    this.invalidateCreditWalletCache();
    return res;
  }

  static async listTopupRequests(status?: 'pending' | 'approved' | 'rejected'): Promise<RiderCreditTopupRequest[]> {
    const res = await this.listTopupHistory({ status });
    return res.items;
  }

  static async listTopupHistory(params?: {
    status?: 'all' | 'pending' | 'approved' | 'rejected';
    year?: number;
    month?: number;
    search?: string;
    limit?: number;
  }): Promise<{ items: RiderCreditTopupRequest[]; summary: RiderTopupHistorySummary }> {
    const res = await callAccountWalletApi<{
      ok: true;
      items: RiderCreditTopupRequest[];
      summary?: RiderTopupHistorySummary;
    }>({
      action: 'list_rider_credit_topups',
      ...(params?.status && params.status !== 'all' ? { status: params.status } : {}),
      ...(params?.year ? { year: params.year } : {}),
      ...(params?.month ? { month: params.month } : {}),
      ...(params?.search ? { search: params.search } : {}),
      limit: params?.limit || 150,
    });
    return {
      items: res.items || [],
      summary: res.summary || {
        todayAmount: 0,
        todayCount: 0,
        monthAmount: 0,
        monthCount: 0,
        yearAmount: 0,
        yearCount: 0,
        pendingCount: 0,
        pendingAmount: 0,
        approvedCount: 0,
        approvedAmount: 0,
        rejectedCount: 0,
        autoVerifiedCount: 0,
        manualApprovedCount: 0,
      },
    };
  }

  static async reviewTopupRequest(params: {
    id: number;
    decision: 'approved' | 'rejected';
    rejectReason?: string;
    bankTransRef?: string;
  }): Promise<{ ok: true; id: number; status: string; newCreditBalance?: number }> {
    const res = await callAccountWalletApi({
      action: 'review_rider_credit_topup',
      id: params.id,
      decision: params.decision,
      rejectReason: params.rejectReason || '',
      bankTransRef: params.bankTransRef || '',
    });
    this.invalidateCreditWalletCache();
    return res;
  }

  static async listRiderCreditAccounts(): Promise<{
    policy: RiderCreditPolicyConfig;
    accounts: RiderCreditAccountRow[];
  }> {
    const res = await callAccountWalletApi<{
      ok: true;
      policy: RiderCreditPolicyConfig;
      accounts: RiderCreditAccountRow[];
    }>({
      action: 'list_rider_credit_accounts',
    });
    return {
      policy: res.policy || {
        defaultNegativeLimit: 0,
        trustedNegativeLimit: 0,
        trustedMinJobs: 20,
        lockHours: 24,
      },
      accounts: res.accounts || [],
    };
  }

  static async setRiderCreditLimit(params: {
    riderId: number;
    creditLimit: number | null;
    reason: string;
  }): Promise<{
    ok: true;
    riderId: number;
    creditLimitOverride: number | null;
    effectiveNegativeLimit: number;
    effectiveAvailableCredit: number;
  }> {
    const res = await callAccountWalletApi({
      action: 'set_rider_credit_limit',
      riderId: params.riderId,
      creditLimit: params.creditLimit,
      reason: params.reason,
    });
    this.invalidateCreditWalletCache(params.riderId);
    return res;
  }

  static async updateRiderCreditPolicy(
    policy: RiderCreditPolicyConfig
  ): Promise<{ ok: true; policy: RiderCreditPolicyConfig }> {
    const res = await callAccountWalletApi({
      action: 'update_rider_credit_policy',
      ...policy,
    });
    this.invalidateCreditWalletCache();
    return res;
  }

  static clearMemoryCache(): void {
    this.invalidateCreditWalletCache();
  }
}
