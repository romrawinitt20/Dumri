import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/supabase';
import type { DeletableAccountRole } from '../components/AccountDeletionModal';

const ACCOUNT_WALLET_ENDPOINT = `${SUPABASE_URL}/functions/v1/dumri-account-wallet`;

export interface DeleteAccountResult {
  ok: boolean;
  userId: number;
  role: string;
  mode: 'hard_deleted' | 'anonymized_pdpa';
  deletedFromCloud: boolean;
  bannedHistoryPreserved: boolean;
}

export interface PublicDeletionRequestResult {
  ok: boolean;
  requestCode: string;
  status: string;
  slaText: string;
}

export class AccountDeletionService {
  /**
   * Permanently delete or PDPA-anonymize the authenticated user's account
   * (Customer, Rider, or Merchant) via `dumri-account-wallet` Edge Function.
   *
   * Enforces server-side:
   * 1. Blocks if active orders exist
   * 2. Blocks if pending T+1 withdrawals or positive rider credit balance exist
   * 3. Preserves `banned_phones` anti-fraud history (Founder Rule #26)
   * 4. Hard-deletes clean accounts or PDPA-anonymizes accounts with historical ledgers
   */
  static async deleteCurrentAccount(params: {
    userId: number;
    role: DeletableAccountRole;
    reason?: string;
  }): Promise<DeleteAccountResult> {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;

    if (!accessToken || accessToken.startsWith('token-')) {
      throw new Error(
        'กรุณาออกจากระบบแล้วเข้าสู่ระบบด้วยบัญชีจริงของคุณใหม่ก่อนทำการลบบัญชีถาวรครับ'
      );
    }

    const res = await fetch(ACCOUNT_WALLET_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        action: 'delete_user_account',
        userId: params.userId,
        reason: params.reason || '',
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      throw new Error(
        data?.error || `ไม่สามารถลบบัญชีบนระบบคลาวด์ได้ (HTTP ${res.status})`
      );
    }

    // Clear local cached profile/settings cleanly
    try {
      await AsyncStorage.multiRemove([
        `dumri_merchant_profile_v1_${params.userId}`,
        `dumri_rider_profile_v1_${params.userId}`,
        `dumri_wallet_v3_${params.userId}`,
        'dumri_demo_addresses_v3',
      ]);
    } catch {}

    return data as DeleteAccountResult;
  }

  /**
   * Public web PDPA Account Deletion Request (Google Play Data Safety /delete-account URL).
   * Works even if the user already uninstalled the app and is not logged in.
   */
  static async submitPublicDeletionRequest(params: {
    phone?: string;
    email?: string;
    role: DeletableAccountRole;
    reason?: string;
  }): Promise<PublicDeletionRequestResult> {
    const res = await fetch(ACCOUNT_WALLET_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({
        action: 'submit_public_deletion_request',
        phone: params.phone?.trim() || '',
        email: params.email?.trim() || '',
        role: params.role,
        reason: params.reason?.trim() || '',
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      throw new Error(
        data?.error || `ส่งคำขอลบบัญชีไม่สำเร็จ (HTTP ${res.status})`
      );
    }

    return data as PublicDeletionRequestResult;
  }
}
