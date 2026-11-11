import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { DemoStore } from './demoStore';
import { AdminNotificationService } from './adminNotificationService';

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
  amount: number; // ยอดเงินที่ขอถอน (บาท)
  bank_name: string; // e.g. 'ธนาคารกสิกรไทย (KBANK)', 'พร้อมเพย์ (PromptPay)'
  account_number: string; // e.g. '085-555-5555' or '123-4-56789-0'
  account_holder_name: string; // e.g. 'นายกิตติพงษ์ ว่องไว'
  status: WithdrawalStatus; // 'pending' | 'completed' | 'rejected'
  created_at: string; // ISO string
  completed_at?: string;
  rejected_at?: string;
  reject_reason?: string;
  transfer_ref?: string; // e.g. 'TRF-20261110-8842'
  admin_note?: string;
}

const STORAGE_KEY_WITHDRAWALS = 'dumri_withdrawal_requests_v1';
const STORAGE_KEY_MERCHANT_WALLET = 'dumri_merchant_wallet_v1';

// Initial realistic withdrawal requests
export const INITIAL_WITHDRAWAL_REQUESTS: WithdrawalRequest[] = [
  {
    id: 'WD-20261110-001',
    requester_type: 'rider',
    requester_id: 1,
    requester_name: 'กิตติพงษ์ ว่องไว',
    requester_phone: '085-555-5555',
    vehicle_plate: '1กข-9999 กทม.',
    amount: 500,
    bank_name: 'พร้อมเพย์ (PromptPay)',
    account_number: '085-555-5555',
    account_holder_name: 'นายกิตติพงษ์ ว่องไว',
    status: 'pending',
    created_at: '2026-11-10T18:30:00.000Z',
  },
  {
    id: 'WD-20261110-002',
    requester_type: 'merchant',
    requester_id: 1,
    requester_name: 'คุณสมชาย ค้าขายดี',
    shop_name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
    requester_phone: '089-876-5432',
    amount: 1200,
    bank_name: 'ธนาคารไทยพาณิชย์ (SCB)',
    account_number: '405-2-99881-4',
    account_holder_name: 'นายสมชาย ค้าขายดี',
    status: 'pending',
    created_at: '2026-11-10T19:15:00.000Z',
  },
  {
    id: 'WD-20261109-001',
    requester_type: 'rider',
    requester_id: 2,
    requester_name: 'สมชาย ใจมั่น (Dumri Rider 02)',
    requester_phone: '081-234-1234',
    vehicle_plate: '3ขพ-5678 กทม.',
    amount: 450,
    bank_name: 'ธนาคารกสิกรไทย (KBANK)',
    account_number: '028-8-76543-2',
    account_holder_name: 'นายสมชาย ใจมั่น',
    status: 'completed',
    created_at: '2026-11-09T17:20:00.000Z',
    completed_at: '2026-11-09T18:05:00.000Z',
    transfer_ref: 'TRF-20261109-7712',
    admin_note: 'โอนยอดถอนสำเร็จผ่าน K-Biz Admin',
  },
  {
    id: 'WD-20261109-002',
    requester_type: 'merchant',
    requester_id: 2,
    requester_name: 'คุณวิภาวรรณ สดใส',
    shop_name: 'เส้น • สาย • ดึก (ก๋วยเตี๋ยวเรืออยุธยา)',
    requester_phone: '089-999-8888',
    amount: 2400,
    bank_name: 'ธนาคารกรุงเทพ (BBL)',
    account_number: '129-4-88771-0',
    account_holder_name: 'น.ส.วิภาวรรณ สดใส',
    status: 'completed',
    created_at: '2026-11-09T19:40:00.000Z',
    completed_at: '2026-11-09T20:10:00.000Z',
    transfer_ref: 'TRF-20261109-8831',
    admin_note: 'โอนเงินตามยอดถอน ฿2,400 เรียบร้อย',
  },
  {
    id: 'WD-20261108-002',
    requester_type: 'merchant',
    requester_id: 2,
    requester_name: 'คุณสมชาย ค้าขายดี',
    shop_name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
    requester_phone: '089-876-5432',
    amount: 1850,
    bank_name: 'ธนาคารไทยพาณิชย์ (SCB)',
    account_number: '405-2-99881-4',
    account_holder_name: 'นายสมชาย ค้าขายดี',
    status: 'completed',
    created_at: '2026-11-08T14:10:00.000Z',
    completed_at: '2026-11-08T14:45:00.000Z',
    transfer_ref: 'TRF-20261108-5521',
    admin_note: 'โอนเงินตามยอดถอน ฿1,850 เรียบร้อย',
  },
  {
    id: 'WD-20261106-001',
    requester_type: 'merchant',
    requester_id: 2,
    requester_name: 'คุณสมชาย ค้าขายดี',
    shop_name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
    requester_phone: '089-876-5432',
    amount: 2100,
    bank_name: 'ธนาคารไทยพาณิชย์ (SCB)',
    account_number: '405-2-99881-4',
    account_holder_name: 'นายสมชาย ค้าขายดี',
    status: 'completed',
    created_at: '2026-11-06T11:20:00.000Z',
    completed_at: '2026-11-06T11:50:00.000Z',
    transfer_ref: 'TRF-20261106-3392',
    admin_note: 'โอนเงินตามยอดถอน ฿2,100 เรียบร้อย',
  },
];

export class WithdrawalService {
  private static listeners: Set<WithdrawalEventListener> = new Set();

  /**
   * Subscribe to real-time withdrawal events (across components and browser tabs)
   */
  static subscribe(listener: WithdrawalEventListener): () => void {
    this.listeners.add(listener);
    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync_withdrawal' && e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            listener(parsed.req, parsed.action);
          } catch {}
        }
      };
      handleCustom = (e: any) => {
        if (e.detail) {
          listener(e.detail.req, e.detail.action);
        }
      };
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_withdrawal_event' as any, handleCustom);
    }

    return () => {
      this.listeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) window.removeEventListener('dumri_withdrawal_event' as any, handleCustom);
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
  }): Promise<WithdrawalRequest> {
    const list = await this.getAllRequests();

    // Check available balance before creating request
    if (params.requester_type === 'rider') {
      const balance = await DemoStore.getRiderWalletBalance(params.requester_id);
      if (params.amount > balance) {
        throw new Error(`ยอดเงินในกระเป๋าไม่เพียงพอ (คงเหลือ ฿${balance.toLocaleString()})`);
      }
      // Deduct balance to reserve for withdrawal
      await DemoStore.withdrawRiderWallet(params.amount, params.requester_id);
    } else {
      const balance = await this.getMerchantWalletBalance(params.requester_id);
      if (params.amount > balance) {
        throw new Error(`ยอดเงินพร้อมถอนของร้านค้าไม่เพียงพอ (คงเหลือ ฿${balance.toLocaleString()})`);
      }
      // Deduct merchant wallet
      await this.withdrawMerchantWallet(params.amount, params.requester_id);
    }

    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
    const randSuffix = Math.floor(100 + Math.random() * 900);
    const newId = `WD-${dateStr}-${randSuffix}`;

    const newRequest: WithdrawalRequest = {
      id: newId,
      requester_type: params.requester_type,
      requester_id: params.requester_id,
      requester_name: params.requester_name,
      requester_phone: params.requester_phone,
      shop_name: params.shop_name,
      vehicle_plate: params.vehicle_plate,
      amount: params.amount,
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
      });
    } catch (e) {
      console.warn('Admin withdrawal notification error:', e);
    }

    return newRequest;
  }

  /**
   * Admin approves and marks withdrawal as transferred
   */
  static async approveAndTransfer(
    id: string,
    transferRef?: string,
    adminNote?: string
  ): Promise<WithdrawalRequest> {
    const list = await this.getAllRequests();
    const idx = list.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error('ไม่พบรายการคำขอถอนเงินนี้');
    }

    const ref = transferRef || `TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    list[idx] = {
      ...list[idx],
      status: 'completed',
      completed_at: new Date().toISOString(),
      transfer_ref: ref,
      admin_note: adminNote || `โอนเงินตามยอดถอน ฿${list[idx].amount.toLocaleString()} เรียบร้อยแล้ว`,
    };

    await AsyncStorage.setItem(STORAGE_KEY_WITHDRAWALS, JSON.stringify(list));
    this.notifyChange(list[idx], 'approved');
    return list[idx];
  }

  /**
   * Admin rejects withdrawal request (funds refunded back to rider/merchant wallet)
   */
  static async rejectWithdrawal(id: string, reason: string): Promise<WithdrawalRequest> {
    const list = await this.getAllRequests();
    const idx = list.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error('ไม่พบรายการคำขอถอนเงินนี้');
    }

    const req = list[idx];
    if (req.status === 'completed') {
      throw new Error('ไม่สามารถปฏิเสธรายการที่โอนเงินสำเร็จแล้วได้');
    }

    // Refund funds back to the requester's wallet
    if (req.requester_type === 'rider') {
      await DemoStore.addRiderEarnings(req.amount, req.requester_id);
    } else {
      await this.addMerchantEarnings(req.amount, req.requester_id);
    }

    list[idx] = {
      ...req,
      status: 'rejected',
      rejected_at: new Date().toISOString(),
      reject_reason: reason || 'ข้อมูลบัญชีไม่ถูกต้อง กรุณาติดต่อแอดมิน',
    };

    await AsyncStorage.setItem(STORAGE_KEY_WITHDRAWALS, JSON.stringify(list));
    this.notifyChange(list[idx], 'rejected');
    return list[idx];
  }

  /**
   * Merchant Wallet Balance helpers
   */
  static async getMerchantWalletBalance(merchantId: number = 1): Promise<number> {
    try {
      const key = `${STORAGE_KEY_MERCHANT_WALLET}_${merchantId}`;
      const raw = await AsyncStorage.getItem(key);
      if (raw !== null) return Number(raw);
      // Default initial balance for demo shop (฿3,450.00)
      const defaultBal = 3450;
      await AsyncStorage.setItem(key, String(defaultBal));
      return defaultBal;
    } catch {
      return 3450;
    }
  }

  static async addMerchantEarnings(amount: number, merchantId: number = 1): Promise<number> {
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

  static async withdrawMerchantWallet(amount: number, merchantId: number = 1): Promise<number> {
    const key = `${STORAGE_KEY_MERCHANT_WALLET}_${merchantId}`;
    const current = await this.getMerchantWalletBalance(merchantId);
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
