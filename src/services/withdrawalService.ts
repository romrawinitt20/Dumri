import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { DemoStore } from './demoStore';
import { AdminNotificationService } from './adminNotificationService';
import { AdminManagementService } from './adminManagementService';
import { sendUserNotification } from './notificationService';
import { resolveGeographyFromInput } from '../constants/thaiGeography';
import { computeTPlusOneSummary, type TPlusOneSummary } from './platformSecurityGuard';
import type { AdminAccountRecord, OwnerPersonalBankConfig } from '../types/database.types';

export type WithdrawalRequesterType = 'rider' | 'merchant';
export type WithdrawalStatus = 'pending' | 'completed' | 'rejected';
export type WithdrawalEventListener = (
  req: WithdrawalRequest,
  action: 'created' | 'approved' | 'rejected'
) => void;

export interface WithdrawalRequest {
  id: string; // e.g. 'WD-20261110-001'
  requester_type: WithdrawalRequesterType;
  requester_id: number;
  requester_name: string;
  requester_phone: string;
  shop_name?: string; // For merchant
  vehicle_plate?: string; // For rider
  requester_zone_id?: number | null;
  requester_zone_name?: string | null;
  amount: number; // ยอดเงินที่ขอถอน (บาท)
  bank_name: string; // e.g. 'ธนาคารกสิกรไทย (KBANK)', 'พร้อมเพย์ (PromptPay)'
  account_number: string; // เลขบัญชีธนาคารหรือพร้อมเพย์ผู้รับเงิน
  account_holder_name: string; // ชื่อเจ้าของบัญชีรับเงิน
  status: WithdrawalStatus; // 'pending' | 'completed' | 'rejected'
  created_at: string; // ISO string
  completed_at?: string;
  rejected_at?: string;
  reject_reason?: string;
  transfer_ref?: string; // e.g. 'TRF-20261110-8842'
  transfer_slip_url?: string; // Uploaded personal bank slip photo URI / Data URL
  sender_bank_name?: string; // Super Admin personal bank used to pay out
  sender_account_number?: string;
  sender_account_holder?: string;
  approved_by_admin_id?: number;
  approved_by_name?: string;
  admin_note?: string;
}

const STORAGE_KEY_WITHDRAWALS = 'dumri_withdrawal_requests_prod_v1';
const STORAGE_KEY_MERCHANT_WALLET = 'dumri_merchant_wallet_prod_v1';

// Initial realistic withdrawal requests
export const INITIAL_WITHDRAWAL_REQUESTS: WithdrawalRequest[] = [];

export class WithdrawalService {
  private static listeners: Set<WithdrawalEventListener> = new Set();
  private static pendingLocks: Set<string> = new Set();

  /**
   * Subscribe to real-time withdrawal events (across components and browser tabs)
   */
  static subscribe(listener: WithdrawalEventListener): () => void {
    this.listeners.add(listener);
    let handleStorage: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      // Cross-tab only (in-tab subscribers are notified directly via listeners Set)
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync_withdrawal' && e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            listener(parsed.req, parsed.action);
          } catch {}
        }
      };
      window.addEventListener('storage', handleStorage);
    }

    return () => {
      this.listeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
      }
    };
  }

  static notifyChange(req: WithdrawalRequest, action: 'created' | 'approved' | 'rejected'): void {
    this.listeners.forEach((fn) => {
      try {
        fn(req, action);
      } catch (err) {
        console.warn('Withdrawal listener error:', err);
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('dumri_withdrawal_event', { detail: { req, action } })
        );
        window.localStorage.setItem(
          'dumri_cross_tab_sync_withdrawal',
          JSON.stringify({ req, action, timestamp: Date.now() })
        );
      } catch {}
    }
  }

  /**
   * Get all withdrawal requests with optional filters
   */
  static async getAllRequests(filter?: {
    status?: WithdrawalStatus;
    requester_type?: WithdrawalRequesterType;
    requester_id?: number;
  }): Promise<WithdrawalRequest[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_WITHDRAWALS);
      let list: WithdrawalRequest[] = raw ? JSON.parse(raw) : INITIAL_WITHDRAWAL_REQUESTS;
      if (!raw) {
        await AsyncStorage.setItem(STORAGE_KEY_WITHDRAWALS, JSON.stringify(INITIAL_WITHDRAWAL_REQUESTS));
      }

      if (filter?.status) {
        list = list.filter((r) => r.status === filter.status);
      }
      if (filter?.requester_type) {
        list = list.filter((r) => r.requester_type === filter.requester_type);
      }
      if (filter?.requester_id !== undefined) {
        list = list.filter((r) => r.requester_id === filter.requester_id);
      }

      // Sort newest first
      return list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    } catch {
      return INITIAL_WITHDRAWAL_REQUESTS;
    }
  }

  /**
   * Summary counts for Admin notification banner
   */
  static async getPendingSummary(): Promise<{
    count: number;
    totalAmount: number;
    riderCount: number;
    merchantCount: number;
  }> {
    const all = await this.getAllRequests();
    const pending = all.filter((r) => r.status === 'pending');
    const totalAmount = pending.reduce((sum, r) => sum + r.amount, 0);
    const riderCount = pending.filter((r) => r.requester_type === 'rider').length;
    const merchantCount = pending.filter((r) => r.requester_type === 'merchant').length;

    return {
      count: pending.length,
      totalAmount,
      riderCount,
      merchantCount,
    };
  }

  /**
   * Rule #24 (T+1 Daily Settlement):
   * Compute withdrawable balance (settled prior to today) vs today's unsettled earnings (withdrawable tomorrow).
   */
  static async getWithdrawableSummary(
    requesterType: WithdrawalRequesterType,
    requesterId: number
  ): Promise<TPlusOneSummary> {
    const [totalBalance, orders] = await Promise.all([
      requesterType === 'rider'
        ? DemoStore.getRiderWalletBalance(requesterId)
        : this.getMerchantWalletBalance(requesterId),
      DemoStore.getOrders(),
    ]);
    return computeTPlusOneSummary({
      totalBalance,
      orders,
      requesterType,
      requesterId,
    });
  }

  /**
   * Create a new on-demand withdrawal request (by Rider or Merchant)
   */
  static async createWithdrawalRequest(params: {
    requester_type: WithdrawalRequesterType;
    requester_id: number;
    requester_name: string;
    requester_phone: string;
    shop_name?: string;
    vehicle_plate?: string;
    amount: number;
    bank_name: string;
    account_number: string;
    account_holder_name: string;
    requester_zone_id?: number;
    requester_zone_name?: string;
    locationText?: string;
  }): Promise<WithdrawalRequest> {
    const amount = Number(params.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('จำนวนเงินที่ขอถอนต้องมากกว่า 0 บาท');
    }
    const safeAmount = Number(amount.toFixed(2));
    const lockKey = `create:${params.requester_type}:${params.requester_id}`;
    if (this.pendingLocks.has(lockKey)) {
      throw new Error('กำลังดำเนินการส่งคำขอถอนเงิน กรุณารอสักครู่');
    }
    this.pendingLocks.add(lockKey);

    try {
      const list = await this.getAllRequests();

      // Security Check #3 (Founder Rule #24 — T+1 Daily Settlement):
      // Only balance earned BEFORE today's daily cutoff is withdrawable; today's earnings unlock tomorrow.
      const tPlusOne = await this.getWithdrawableSummary(
        params.requester_type,
        params.requester_id
      );

      if (safeAmount > tPlusOne.withdrawableAmount) {
        if (tPlusOne.lockedTodayAmount > 0 && safeAmount <= tPlusOne.totalBalance) {
          throw new Error(
            `ตามกฎการสรุปยอดรายวัน (T+1): ยอดพร้อมถอนก่อนสรุปรายวันคือ ฿${tPlusOne.withdrawableAmount.toLocaleString()} (ยอดของวันนี้ ฿${tPlusOne.lockedTodayAmount.toLocaleString()} จะปลดล็อกให้ถอนได้ในวันพรุ่งนี้หลัง 00:00 น.)`
          );
        }
        throw new Error(
          params.requester_type === 'rider'
            ? `ยอดเงินพร้อมถอนในกระเป๋าไม่เพียงพอ (พร้อมถอน ฿${tPlusOne.withdrawableAmount.toLocaleString()} / ยอดรวม ฿${tPlusOne.totalBalance.toLocaleString()})`
            : `ยอดเงินพร้อมถอนของร้านค้าไม่เพียงพอ (พร้อมถอน ฿${tPlusOne.withdrawableAmount.toLocaleString()} / ยอดรวม ฿${tPlusOne.totalBalance.toLocaleString()})`
        );
      }

      // Sync to PostgreSQL server-side T+1 withdrawal RPC (propagate ALL server-side business/auth blocks!)
      try {
        const { error: rpcErr } = await supabase.rpc('fn_request_withdrawal', {
          p_requester_type: params.requester_type,
          p_amount: safeAmount,
          p_bank_name: params.bank_name,
          p_account_number: params.account_number,
          p_account_holder_name: params.account_holder_name,
        });
        if (rpcErr && rpcErr.message) {
          const isNetworkOrMissingFn = /failed to fetch|network|fetch failed|could not find the function/i.test(
            rpcErr.message
          );
          if (!isNetworkOrMissingFn) {
            throw new Error(rpcErr.message);
          }
        }
      } catch (rpcCatch: any) {
        const msg = String(rpcCatch?.message || '');
        const isNetworkOrMissingFn = /failed to fetch|network|fetch failed|could not find the function/i.test(msg);
        if (msg && !isNetworkOrMissingFn) {
          throw rpcCatch;
        }
      }

      // Deduct balance to reserve for withdrawal
      if (params.requester_type === 'rider') {
        await DemoStore.withdrawRiderWallet(safeAmount, params.requester_id);
      } else {
        await this.withdrawMerchantWallet(safeAmount, params.requester_id);
      }

      const now = new Date();
      const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
      const uniquePart = `${Date.now().toString(36).slice(-4).toUpperCase()}${Math.floor(10 + Math.random() * 90)}`;
      const newId = `WD-${dateStr}-${uniquePart}`;

      const geo = resolveGeographyFromInput({
        zone_id: params.requester_zone_id,
        zone_name: params.requester_zone_name,
        address: [params.requester_zone_name, params.locationText, params.shop_name, params.vehicle_plate]
          .filter(Boolean)
          .join(' '),
      });

      const newRequest: WithdrawalRequest = {
        id: newId,
        requester_type: params.requester_type,
        requester_id: params.requester_id,
        requester_name: params.requester_name,
        requester_phone: params.requester_phone,
        shop_name: params.shop_name,
        vehicle_plate: params.vehicle_plate,
        requester_zone_id: params.requester_zone_id ?? geo.zone_id ?? null,
        requester_zone_name:
          params.requester_zone_name ??
          (geo.district_name && geo.province_name
            ? `${geo.district_name}, ${geo.province_name}`
            : geo.province_name || 'โซนหลัก'),
        amount: safeAmount,
        bank_name: params.bank_name,
        account_number: params.account_number,
        account_holder_name: params.account_holder_name,
        status: 'pending',
        created_at: now.toISOString(),
      };

      const updated = [newRequest, ...list];
      await AsyncStorage.setItem(STORAGE_KEY_WITHDRAWALS, JSON.stringify(updated));
      this.notifyChange(newRequest, 'created');

      // Notify Admin center
      try {
        await AdminNotificationService.notifyNewWithdrawal({
          withdrawalId: newRequest.id,
          requesterType: newRequest.requester_type,
          requesterName: newRequest.requester_name,
          amount: newRequest.amount,
          bankName: newRequest.bank_name,
          accountNumber: newRequest.account_number,
          zoneId: newRequest.requester_zone_id,
          zoneName: newRequest.requester_zone_name,
          locationText: params.locationText || params.shop_name || null,
        });
      } catch (e) {
        console.warn('Admin withdrawal notification error:', e);
      }

      return newRequest;
    } finally {
      this.pendingLocks.delete(lockKey);
    }
  }

  /**
   * Super Admin approves and marks withdrawal as transferred using personal/company account proof
   */
  static async approveAndTransfer(
    id: string,
    transferRef?: string,
    adminNote?: string,
    proof?: {
      transferSlipUrl?: string | null;
      requireProof?: boolean;
      actingAdmin?: AdminAccountRecord | null;
      senderBank?: OwnerPersonalBankConfig | null;
    }
  ): Promise<WithdrawalRequest> {
    if (!proof?.actingAdmin || proof.actingAdmin.sub_role !== 'super_admin' || !proof.actingAdmin.is_active) {
      throw new Error('เฉพาะ Super Admin (เจ้าของระบบ) เท่านั้นที่สามารถอนุมัติและโอนเงินคำขอถอนได้');
    }

    const cleanRef = transferRef?.trim() || '';
    const cleanSlipUrl = proof?.transferSlipUrl?.trim() || '';

    if (proof?.requireProof && !cleanRef && !cleanSlipUrl) {
      throw new Error('กรุณาแนบรูปสลิปการโอนเงิน หรือกรอกเลขที่อ้างอิงการโอนอย่างน้อย 1 อย่างก่อนกดยืนยันโอนสำเร็จ');
    }

    const lockKey = `resolve:${id}`;
    if (this.pendingLocks.has(lockKey)) {
      throw new Error('รายการนี้กำลังดำเนินการอยู่ กรุณารอสักครู่');
    }
    this.pendingLocks.add(lockKey);

    try {
      const list = await this.getAllRequests();
      const idx = list.findIndex((r) => r.id === id);
      if (idx === -1) {
        throw new Error('ไม่พบรายการคำขอถอนเงินนี้');
      }
      if (list[idx].status !== 'pending') {
        throw new Error(
          list[idx].status === 'completed'
            ? 'รายการนี้ถูกโอนเงินเรียบร้อยแล้ว'
            : 'ไม่สามารถอนุมัติรายการที่ถูกปฏิเสธและคืนยอดไปแล้วได้'
        );
      }

      const finalRef =
        cleanRef ||
        (cleanSlipUrl
          ? `SLIP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
          : `TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`);

      // Sync approval to authoritative PostgreSQL fn_admin_resolve_withdrawal when DB numeric ID exists
      const numericWithdrawalId = Number(String(id).replace(/[^0-9]/g, ''));
      if (/^\d+$/.test(String(id)) && Number.isFinite(numericWithdrawalId) && numericWithdrawalId > 0) {
        const { error: rpcErr } = await supabase.rpc('fn_admin_resolve_withdrawal', {
          p_withdrawal_id: numericWithdrawalId,
          p_decision: 'approve',
          p_transfer_ref: finalRef,
          p_transfer_slip_url: cleanSlipUrl || null,
          p_note: adminNote?.trim() || null,
        });
        if (rpcErr && rpcErr.message && !/failed to fetch|network/i.test(rpcErr.message)) {
          throw new Error(rpcErr.message);
        }
      }

      const sender = proof?.senderBank ?? (await AdminManagementService.getOwnerBankConfig());
      const completedReq: WithdrawalRequest = {
        ...list[idx],
        status: 'completed',
        completed_at: new Date().toISOString(),
        transfer_ref: finalRef,
        transfer_slip_url: cleanSlipUrl || undefined,
        sender_bank_name: sender?.bank_name || list[idx].sender_bank_name || 'บัญชีส่วนตัว Super Admin',
        sender_account_number: sender?.account_number || list[idx].sender_account_number,
        sender_account_holder: sender?.account_holder_name || list[idx].sender_account_holder,
        approved_by_admin_id: proof.actingAdmin.user_id,
        approved_by_name: proof.actingAdmin.full_name || 'Super Admin',
        admin_note:
          adminNote?.trim() ||
          `โอนเงิน ฿${list[idx].amount.toLocaleString()} เข้า ${list[idx].bank_name} (${list[idx].account_number}) เรียบร้อยแล้ว`,
      };

      list[idx] = completedReq;
      await AsyncStorage.setItem(STORAGE_KEY_WITHDRAWALS, JSON.stringify(list));

      // Notify requester via shared notification service
      try {
        await sendUserNotification(completedReq.requester_id, {
          type: 'payment',
          title: `✅ โอนเงินถอน ฿${completedReq.amount.toLocaleString()} สำเร็จแล้ว`,
          body: `Super Admin ได้โอนเงินเข้าบัญชี ${completedReq.bank_name} (${completedReq.account_number}) แล้ว · เลขอ้างอิง: ${completedReq.transfer_ref}${completedReq.transfer_slip_url ? ' (มีสลิปแนบแล้ว)' : ''}`,
          data: {
            withdrawal_id: completedReq.id,
            transfer_ref: completedReq.transfer_ref,
            transfer_slip_url: completedReq.transfer_slip_url,
            amount: completedReq.amount,
          },
        });
      } catch {}

      this.notifyChange(list[idx], 'approved');
      return list[idx];
    } finally {
      this.pendingLocks.delete(lockKey);
    }
  }

  /**
   * Super Admin rejects withdrawal request (funds refunded back to rider/merchant wallet)
   */
  static async rejectWithdrawal(
    id: string,
    reason: string,
    actingAdmin?: AdminAccountRecord | null
  ): Promise<WithdrawalRequest> {
    if (!actingAdmin || actingAdmin.sub_role !== 'super_admin' || !actingAdmin.is_active) {
      throw new Error('เฉพาะ Super Admin เท่านั้นที่สามารถจัดการคำขอถอนเงินได้');
    }

    const lockKey = `resolve:${id}`;
    if (this.pendingLocks.has(lockKey)) {
      throw new Error('รายการนี้กำลังดำเนินการอยู่ กรุณารอสักครู่');
    }
    this.pendingLocks.add(lockKey);

    try {
      const list = await this.getAllRequests();
      const idx = list.findIndex((r) => r.id === id);
      if (idx === -1) {
        throw new Error('ไม่พบรายการคำขอถอนเงินนี้');
      }

      const req = list[idx];
      if (req.status !== 'pending') {
        throw new Error(
          req.status === 'completed'
            ? 'ไม่สามารถปฏิเสธรายการที่โอนเงินสำเร็จแล้วได้'
            : 'รายการนี้ถูกปฏิเสธและคืนยอดเรียบร้อยแล้ว'
        );
      }

      // Sync rejection to authoritative PostgreSQL fn_admin_resolve_withdrawal when DB numeric ID exists
      const numericRejectId = Number(String(id).replace(/[^0-9]/g, ''));
      if (/^\d+$/.test(String(id)) && Number.isFinite(numericRejectId) && numericRejectId > 0) {
        const { error: rpcErr } = await supabase.rpc('fn_admin_resolve_withdrawal', {
          p_withdrawal_id: numericRejectId,
          p_decision: 'reject',
          p_transfer_ref: null,
          p_transfer_slip_url: null,
          p_note: reason || 'ข้อมูลบัญชีไม่ถูกต้อง กรุณาติดต่อแอดมิน',
        });
        if (rpcErr && rpcErr.message && !/failed to fetch|network/i.test(rpcErr.message)) {
          throw new Error(rpcErr.message);
        }
      }

      // Mark rejected BEFORE refunding so concurrent callers cannot double-refund
      list[idx] = {
        ...req,
        status: 'rejected',
        rejected_at: new Date().toISOString(),
        reject_reason: reason || 'ข้อมูลบัญชีไม่ถูกต้อง กรุณาติดต่อแอดมิน',
        approved_by_admin_id: actingAdmin.user_id,
        approved_by_name: actingAdmin.full_name || 'Super Admin',
      };
      await AsyncStorage.setItem(STORAGE_KEY_WITHDRAWALS, JSON.stringify(list));

      // Refund funds back to the requester's wallet
      if (req.requester_type === 'rider') {
        await DemoStore.addRiderEarnings(req.amount, req.requester_id);
      } else {
        await this.addMerchantEarnings(req.amount, req.requester_id);
      }

      try {
        await sendUserNotification(req.requester_id, {
          type: 'payment',
          title: `⚠️ คำขอถอนเงิน ฿${req.amount.toLocaleString()} ไม่ได้รับการอนุมัติ`,
          body: `เหตุผล: ${list[idx].reject_reason} (ระบบคืนยอดกลับเข้ากระเป๋าของคุณแล้ว)`,
          data: { withdrawal_id: req.id },
        });
      } catch {}

      this.notifyChange(list[idx], 'rejected');
      return list[idx];
    } finally {
      this.pendingLocks.delete(lockKey);
    }
  }

  /**
   * Merchant Wallet Balance helpers
   */
  static async getMerchantWalletBalance(merchantId: number): Promise<number> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return 0;
    try {
      const key = `${STORAGE_KEY_MERCHANT_WALLET}_${merchantId}`;
      const raw = await AsyncStorage.getItem(key);
      if (raw !== null) {
        const parsed = Number(raw);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
      }
      const defaultBal = 0;
      await AsyncStorage.setItem(key, String(defaultBal));
      return defaultBal;
    } catch {
      return 0;
    }
  }

  static async addMerchantEarnings(amount: number, merchantId: number): Promise<number> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('จำนวนเงินต้องมากกว่า 0 บาท');
    }
    const key = `${STORAGE_KEY_MERCHANT_WALLET}_${merchantId}`;
    const current = await this.getMerchantWalletBalance(merchantId);
    const updated = Number((current + amount).toFixed(2));
    await AsyncStorage.setItem(key, String(updated));
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('dumri_merchant_wallet_event', { detail: { merchantId, balance: updated } }));
        window.localStorage.setItem('dumri_cross_tab_sync_merchant_wallet', JSON.stringify({ merchantId, balance: updated, timestamp: Date.now() }));
      } catch {}
    }
    return updated;
  }

  static async withdrawMerchantWallet(amount: number, merchantId: number): Promise<number> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('จำนวนเงินที่ถอนต้องมากกว่า 0 บาท');
    }
    const key = `${STORAGE_KEY_MERCHANT_WALLET}_${merchantId}`;
    const current = await this.getMerchantWalletBalance(merchantId);
    if (amount > current) {
      throw new Error(`ยอดเงินพร้อมถอนของร้านค้าไม่เพียงพอ (คงเหลือ ฿${current.toLocaleString()})`);
    }
    const updated = Math.max(0, Number((current - amount).toFixed(2)));
    await AsyncStorage.setItem(key, String(updated));
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('dumri_merchant_wallet_event', { detail: { merchantId, balance: updated } }));
        window.localStorage.setItem('dumri_cross_tab_sync_merchant_wallet', JSON.stringify({ merchantId, balance: updated, timestamp: Date.now() }));
      } catch {}
    }
    return updated;
  }
}
