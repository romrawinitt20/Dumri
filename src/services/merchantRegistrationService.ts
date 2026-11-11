import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { UserProfile, MerchantProfile } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';
import { sendUserNotification } from './notificationService';

export interface MerchantRegisterInput {
  fullName: string;
  phone: string;
  email?: string;
  password?: string;
  shopName: string;
  category: string;
  description?: string;
  prepTimeMin?: number;
  addressText: string;
  lat: number;
  lng: number;
  bankName: string;
  bankAccount: string;
  bankAccountName: string;
  agreedGpTier: boolean;
  storefrontPhotoUri?: string;
}

export const STORAGE_KEY_PENDING_MERCHANTS = 'dumri_pending_merchants';

export class MerchantRegistrationService {
  /**
   * Register a new merchant with Tiered GP contract agreement (5% / 7% / 10%)
   */
  static async registerMerchant(input: MerchantRegisterInput): Promise<{
    userProfile: UserProfile;
    merchantProfile: MerchantProfile;
  }> {
    if (!input.agreedGpTier) {
      throw new Error('กรุณายินยอมและยอมรับเงื่อนไขสัญญาค่าบริการ GP แบบขั้นบันไดก่อนส่งใบสมัคร');
    }

    const cleanPhone = input.phone.trim().replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      throw new Error('กรุณาระบุเบอร์โทรศัพท์มือถือที่ถูกต้อง (อย่างน้อย 9-10 หลัก)');
    }

    if (!input.shopName.trim()) {
      throw new Error('กรุณาระบุชื่อร้านค้า');
    }

    if (!input.addressText.trim()) {
      throw new Error('กรุณาระบุที่ตั้งร้านค้า');
    }

    if (!input.bankName.trim() || !input.bankAccount.trim()) {
      throw new Error('กรุณาระบุข้อมูลธนาคารและเลขบัญชีสำหรับรับเงินโอนค่าอาหาร');
    }

    const userId = (Date.now() % 90000) + 10000;
    const nowIso = new Date().toISOString();

    const userProfile: UserProfile = {
      id: userId,
      auth_uid: `merchant_uid_${userId}`,
      phone: cleanPhone,
      full_name: input.fullName.trim(),
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'merchant',
      status: 'pending', // Pending admin approval
      avatar_url: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=200',
      created_at: nowIso,
    };

    const shopSlug = input.shopName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-+/g, '-') || `shop-${userId}`;

    const merchantProfile: MerchantProfile = {
      user_id: userId,
      shop_name: input.shopName.trim(),
      shop_slug: shopSlug,
      category: input.category || 'อาหารจานเดียว',
      description: input.description?.trim() || 'ร้านอาหารพาร์ทเนอร์ Dumri Delivery',
      phone: cleanPhone,
      address_text: input.addressText.trim(),
      lat: input.lat || 16.1914,
      lng: input.lng || 103.2893,
      zone_id: 1,
      gp_tier_id: 4, // Tier 1 (ร้านใหม่ 5% min_monthly_orders: 0)
      cover_url: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=600',
      is_open: true,
      is_verified: false,
      prep_time_min: input.prepTimeMin || 15,
      rating_avg: 5.0,
      rating_count: 0,
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
      storefront_image_url: input.storefrontPhotoUri || null,
    };

    // Contract agreement record metadata
    const contractAgreement = {
      user_id: userId,
      shop_name: input.shopName.trim(),
      agreed_at: nowIso,
      tiered_gp_schema: [
        { tier: 1, name: 'ร้านใหม่ / เริ่มต้น', min_orders: 0, max_orders: 499, gp_percent: 5.0 },
        { tier: 2, name: 'ร้านทั่วไป', min_orders: 500, max_orders: 999, gp_percent: 7.0 },
        { tier: 3, name: 'ร้านยอดนิยม', min_orders: 1000, max_orders: null, gp_percent: 10.0 },
      ],
      initial_tier: 1,
      initial_gp_percent: 5.0,
      bank_account_holder: input.bankAccountName.trim() || input.fullName.trim(),
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
      payout_rule: 'On-demand withdrawal transfer by Admin (โอนตามยอดถอนจริง)',
    };

    // 1. Try Supabase registration in background
    try {
      await supabase.rpc('fn_register_profile', {
        p_full_name: input.fullName.trim(),
        p_phone: cleanPhone,
        p_role: 'merchant',
        p_email: input.email?.trim() || undefined,
      });

      await supabase.from('merchant_profiles').upsert({
        user_id: userId,
        shop_name: merchantProfile.shop_name,
        shop_slug: merchantProfile.shop_slug,
        category: merchantProfile.category,
        description: merchantProfile.description,
        phone: cleanPhone,
        address_text: merchantProfile.address_text,
        lat: merchantProfile.lat,
        lng: merchantProfile.lng,
        bank_name: merchantProfile.bank_name,
        bank_account: merchantProfile.bank_account,
        gp_tier_id: 4,
        is_verified: false,
        prep_time_min: merchantProfile.prep_time_min,
        storefront_image_url: merchantProfile.storefront_image_url,
      });
    } catch (err: any) {
      console.warn('Supabase merchant registration background note:', err?.message);
    }

    // 2. Save to pending admin queue in AsyncStorage
    const pendingItem = {
      user_id: userId,
      full_name: input.fullName.trim(),
      phone: cleanPhone,
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'merchant',
      created_at: nowIso,
      title: input.shopName.trim(),
      info: `หมวด: ${input.category} · ${input.addressText.trim()} (GP ขั้นบันได 5%-10%)`,
      bank: `${input.bankName.trim()} (${input.bankAccount.trim()}) · ${input.bankAccountName || input.fullName}`,
      storefront_image_url: input.storefrontPhotoUri || null,
      merchant_profile: merchantProfile,
      contract: contractAgreement,
    };

    try {
      const rawPending = await AsyncStorage.getItem(STORAGE_KEY_PENDING_MERCHANTS);
      const list = rawPending ? JSON.parse(rawPending) : [];
      const idx = list.findIndex((m: any) => m.user_id === userId);
      const pendingData = {
        ...pendingItem,
        status: 'pending',
        rejection_reason: undefined,
        rejected_at: undefined,
      };
      if (idx !== -1) {
        list[idx] = pendingData;
      } else {
        list.push(pendingData);
      }
      await AsyncStorage.setItem(STORAGE_KEY_PENDING_MERCHANTS, JSON.stringify(list));

      // Remove from rejected applications list if previously rejected (resubmitted)
      const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
      if (rawRejected) {
        const rejList = JSON.parse(rawRejected);
        const filtered = rejList.filter((item: any) => item.user_id !== userId);
        await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
      }

      // Also set as active pending profile for AuthContext
      await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(userProfile));
      await AsyncStorage.setItem('dumri_merchant_contract', JSON.stringify(contractAgreement));
      await AsyncStorage.setItem(`dumri_merchant_profile_${userId}`, JSON.stringify(merchantProfile));

      // 3. Dispatch real-time alert and notification to Admin screen
      await AdminNotificationService.notifyNewMerchant({
        userId,
        fullName: input.fullName.trim(),
        phone: cleanPhone,
        shopName: input.shopName.trim(),
        category: input.category,
        bankName: input.bankName.trim(),
        bankAccount: input.bankAccount.trim(),
        storefrontPhotoUri: input.storefrontPhotoUri,
      });
    } catch (err: any) {
      console.warn('AsyncStorage pending save error:', err);
    }

    return {
      userProfile,
      merchantProfile,
    };
  }

  /**
   * Get all pending merchants for Admin verification
   */
  static async getPendingMerchants(): Promise<any[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_MERCHANTS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Approve a merchant by Admin
   */
  static async approveMerchant(userId: number): Promise<void> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_MERCHANTS);
      if (raw) {
        const list = JSON.parse(raw);
        const filtered = list.filter((m: any) => m.user_id !== userId);
        await AsyncStorage.setItem(STORAGE_KEY_PENDING_MERCHANTS, JSON.stringify(filtered));
      }

      // Remove from rejected applications if present
      const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
      if (rawRejected) {
        const rejList = JSON.parse(rawRejected);
        const filtered = rejList.filter((item: any) => item.user_id !== userId);
        await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
      }

      // If active user is this merchant, update status to active
      const activeRaw = await AsyncStorage.getItem('dumri_active_profile');
      if (activeRaw) {
        const active = JSON.parse(activeRaw);
        if (active.id === userId) {
          active.status = 'active';
          await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(active));
        }
      }

      // Update merchant profile verification status
      const profRaw = await AsyncStorage.getItem(`dumri_merchant_profile_${userId}`);
      if (profRaw) {
        const prof = JSON.parse(profRaw);
        prof.is_verified = true;
        await AsyncStorage.setItem(`dumri_merchant_profile_${userId}`, JSON.stringify(prof));
      }

      // Notify merchant that account is approved
      await sendUserNotification(userId, {
        type: 'approval',
        title: '🎉 บัญชีร้านค้าของคุณได้รับการอนุมัติแล้ว!',
        body: 'ยินดีต้อนรับสู่ Dumri Delivery ร้านอาหารของคุณเปิดให้บริการและพร้อมรับออเดอร์แล้วครับ',
        data: { status: 'active', is_verified: true, role: 'merchant' },
      });
    } catch (err) {
      console.warn('Error approving merchant locally:', err);
    }
  }

  /**
   * Reject a merchant application with a reason / request document edits (Status: รอแก้ไข)
   */
  static async rejectMerchant(userId: number, reason: string): Promise<void> {
    try {
      const cleanReason = reason.trim() || 'เอกสารไม่ชัดเจนหรือไม่ครบถ้วนตามเงื่อนไข กรุณาแก้ไขและส่งใหม่';
      const nowIso = new Date().toISOString();

      // 1. Update status in pending merchants to 'needs_revision' (keep visible in Admin verify)
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_MERCHANTS);
      const list = raw ? JSON.parse(raw) : [];
      const idx = list.findIndex((m: any) => m.user_id === userId);
      if (idx !== -1) {
        list[idx].status = 'needs_revision';
        list[idx].rejection_reason = cleanReason;
        list[idx].rejected_at = nowIso;
      } else {
        list.push({
          user_id: userId,
          role: 'merchant',
          status: 'needs_revision',
          rejection_reason: cleanReason,
          rejected_at: nowIso,
        });
      }
      await AsyncStorage.setItem(STORAGE_KEY_PENDING_MERCHANTS, JSON.stringify(list));

      // 2. Also keep in rejected applications for audit tracking
      const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
      const rejectedList = rawRejected ? JSON.parse(rawRejected) : [];
      const rejIdx = rejectedList.findIndex((item: any) => item.user_id === userId);
      const rejItem = {
        user_id: userId,
        role: 'merchant',
        status: 'needs_revision',
        rejection_reason: cleanReason,
        rejected_at: nowIso,
      };
      if (rejIdx !== -1) {
        rejectedList[rejIdx] = rejItem;
      } else {
        rejectedList.push(rejItem);
      }
      await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(rejectedList));

      // 3. Update active profile if currently logged in
      const activeRaw = await AsyncStorage.getItem('dumri_active_profile');
      if (activeRaw) {
        const active = JSON.parse(activeRaw);
        if (active.id === userId) {
          active.status = 'rejected';
          active.rejection_reason = cleanReason;
          await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(active));
        }
      }

      // 4. Update merchant profile with rejection reason
      const profRaw = await AsyncStorage.getItem(`dumri_merchant_profile_${userId}`);
      if (profRaw) {
        const prof = JSON.parse(profRaw);
        prof.is_verified = false;
        prof.status = 'needs_revision';
        prof.rejection_reason = cleanReason;
        await AsyncStorage.setItem(`dumri_merchant_profile_${userId}`, JSON.stringify(prof));
      }

      // 5. Send notification to merchant applicant (Push + In-app + Supabase)
      await sendUserNotification(userId, {
        type: 'rejection',
        title: '⚠️ ใบสมัครร้านอาหารไม่ผ่านการอนุมัติ / ขอให้แก้ไขเอกสาร',
        body: `เหตุผล: ${cleanReason} กรุณาเข้าสู่ระบบเพื่อแก้ไขและส่งเอกสารใหม่`,
        data: { status: 'needs_revision', rejection_reason: cleanReason, role: 'merchant' },
      });
    } catch (err) {
      console.warn('Error rejecting merchant locally:', err);
    }
  }

  /**
   * Disqualify a merchant application completely without revision (ไม่ผ่านคุณสมบัติ - ยกเลิกแล้วนำออกจากรายการทันที)
   * Purges application from pending list so it disappears completely from Admin verification screen
   */
  static async disqualifyMerchant(userId: number, reason?: string): Promise<void> {
    try {
      const disqualificationReason = reason?.trim() || 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด';
      const nowIso = new Date().toISOString();

      // 1. Remove completely from pending merchants so it disappears from Admin verification
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_MERCHANTS);
      if (raw) {
        const list = JSON.parse(raw);
        const filtered = list.filter((m: any) => m.user_id !== userId);
        await AsyncStorage.setItem(STORAGE_KEY_PENDING_MERCHANTS, JSON.stringify(filtered));
      }

      // 2. Record in disqualified applications archive
      const rawArchived = await AsyncStorage.getItem('dumri_disqualified_applications');
      const archivedList = rawArchived ? JSON.parse(rawArchived) : [];
      const archIdx = archivedList.findIndex((item: any) => item.user_id === userId);
      const archItem = {
        user_id: userId,
        role: 'merchant',
        status: 'disqualified',
        reason: disqualificationReason,
        disqualified_at: nowIso,
      };
      if (archIdx !== -1) {
        archivedList[archIdx] = archItem;
      } else {
        archivedList.unshift(archItem);
      }
      await AsyncStorage.setItem('dumri_disqualified_applications', JSON.stringify(archivedList));

      // 3. Remove from rejected applications if present
      const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
      if (rawRejected) {
        const rejList = JSON.parse(rawRejected);
        const filtered = rejList.filter((item: any) => item.user_id !== userId);
        await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
      }

      // 4. Update active profile if currently logged in
      const activeRaw = await AsyncStorage.getItem('dumri_active_profile');
      if (activeRaw) {
        const active = JSON.parse(activeRaw);
        if (active.id === userId) {
          active.status = 'disqualified';
          active.rejection_reason = disqualificationReason;
          await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(active));
        }
      }

      // 5. Update merchant profile
      const profRaw = await AsyncStorage.getItem(`dumri_merchant_profile_${userId}`);
      if (profRaw) {
        const prof = JSON.parse(profRaw);
        prof.is_verified = false;
        prof.status = 'disqualified';
        prof.rejection_reason = disqualificationReason;
        await AsyncStorage.setItem(`dumri_merchant_profile_${userId}`, JSON.stringify(prof));
      }

      // 6. Send notification to merchant applicant
      await sendUserNotification(userId, {
        type: 'rejection',
        title: '❌ ใบสมัครไม่ผ่านคุณสมบัติ',
        body: `ใบสมัครเปิดร้านอาหารของคุณไม่ผ่านการพิจารณา (${disqualificationReason})`,
        data: { status: 'disqualified', role: 'merchant' },
      });
    } catch (err) {
      console.warn('Error disqualifying merchant locally:', err);
    }
  }
}
