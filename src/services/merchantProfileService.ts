import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { MerchantProfile, MerchantProfileChangeRequest } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';

export const STORAGE_KEY_MERCHANT_CHANGE_REQUESTS = 'dumri_merchant_change_requests';

export interface DirectProfileUpdateInput {
  shopName?: string;
  category?: string;
  description?: string;
  prepTimeMin?: number;
  addressText?: string;
  lat?: number;
  lng?: number;
  coverUrl?: string | null;
  bannerUrl?: string | null;
  avatarUrl?: string | null;
  isOpen?: boolean;
}

export interface SensitiveProfileUpdateInput {
  ownerName: string;
  phone: string;
  bankName: string;
  bankAccount: string;
  bankAccountName?: string;
  reason?: string;
  supportingPhotoUri?: string | null;
}

export class MerchantProfileService {
  /**
   * Get full merchant profile (visuals, general info, and sensitive info)
   */
  static async getMerchantProfile(merchantId: number): Promise<{
    profile: MerchantProfile;
    ownerName: string;
    phone: string;
    email: string;
    avatarUrl: string | null;
  }> {
    // 1. Check local AsyncStorage
    try {
      const cached = await AsyncStorage.getItem(`dumri_merchant_profile_${merchantId}`);
      const cachedUser = await AsyncStorage.getItem(`dumri_merchant_user_${merchantId}`);

      if (cached) {
        const parsedProfile = JSON.parse(cached) as MerchantProfile;
        const parsedUser = cachedUser ? JSON.parse(cachedUser) : null;

        return {
          profile: parsedProfile,
          ownerName: parsedUser?.full_name || parsedProfile.shop_name || 'สมชาย ข้าวมันไก่',
          phone: parsedUser?.phone || parsedProfile.phone || '0898765432',
          email: parsedUser?.email || 'test.merchant@dumri.app',
          avatarUrl: parsedUser?.avatar_url || 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=200',
        };
      }
    } catch (e) {
      console.warn('Cache read error:', e);
    }

    // 2. Try Supabase
    try {
      const { data: mData } = await supabase
        .from('merchant_profiles')
        .select('*')
        .eq('user_id', merchantId)
        .single();

      if (mData) {
        const { data: uData } = await supabase
          .from('users')
          .select('full_name, phone, email, avatar_url')
          .eq('id', merchantId)
          .single();

        const profile: MerchantProfile = {
          user_id: mData.user_id,
          shop_name: mData.shop_name || 'Khao Man Gai Midnight',
          shop_slug: mData.shop_slug || 'khao-man-gai-midnight',
          category: mData.category || 'อาหารจานเดียว',
          description: mData.description || 'ข้าวมันไก่ตอนสูตรเด็ด น้ำจิ้มเต้าเจี้ยวโบราณ ข้าวหอมมะลินุ่ม',
          phone: mData.phone || '0898765432',
          address_text: mData.address_text || 'หน้ามหาวิทยาลัยราชภัฏมหาสารคาม ถ.นครสวรรค์ ต.ตลาด อ.เมือง จ.มหาสารคาม',
          lat: mData.lat || 16.1914,
          lng: mData.lng || 103.2893,
          zone_id: mData.zone_id || 1,
          gp_tier_id: mData.gp_tier_id || 4,
          cover_url: mData.cover_url || 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=800',
          banner_url: mData.banner_url || 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?q=80&w=1200',
          is_open: mData.is_open ?? true,
          is_verified: mData.is_verified ?? true,
          prep_time_min: mData.prep_time_min || 15,
          rating_avg: mData.rating_avg || 4.9,
          rating_count: mData.rating_count || 128,
          bank_name: mData.bank_name || 'ไทยพาณิชย์ (SCB)',
          bank_account: mData.bank_account || '405-2-99881-4',
          bank_account_name: mData.bank_account_name || 'นายสมชาย ค้าขายดี',
          storefront_image_url: mData.storefront_image_url || null,
        };

        return {
          profile,
          ownerName: uData?.full_name || 'นายสมชาย ค้าขายดี (เจ้าของร้าน)',
          phone: uData?.phone || mData.phone || '0898765432',
          email: uData?.email || 'test.merchant@dumri.app',
          avatarUrl: uData?.avatar_url || 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=200',
        };
      }
    } catch (e) {
      console.warn('Supabase fetch error, using default mock:', e);
    }

    // 3. Fallback default profile
    const defaultProfile: MerchantProfile = {
      user_id: merchantId,
      shop_name: 'Khao Man Gai Midnight',
      shop_slug: 'khao-man-gai-midnight',
      category: 'อาหารจานเดียว',
      description: 'ข้าวมันไก่ตอนสูตรลับ น้ำจิ้มเต้าเจี้ยวโบราณ ข้าวหอมมะลินุ่ม ไก่นุ่มฉ่ำ',
      phone: '0898765432',
      address_text: 'หน้ามหาวิทยาลัยราชภัฏมหาสารคาม ถ.นครสวรรค์ ต.ตลาด อ.เมือง จ.มหาสารคาม',
      lat: 16.1914,
      lng: 103.2893,
      zone_id: 1,
      gp_tier_id: 4,
      cover_url: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=800',
      banner_url: 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?q=80&w=1200',
      is_open: true,
      is_verified: true,
      prep_time_min: 15,
      rating_avg: 4.9,
      rating_count: 128,
      bank_name: 'ไทยพาณิชย์ (SCB)',
      bank_account: '405-2-99881-4',
      bank_account_name: 'นายสมชาย ค้าขายดี',
      storefront_image_url: null,
    };

    return {
      profile: defaultProfile,
      ownerName: 'นายสมชาย ค้าขายดี',
      phone: '0898765432',
      email: 'test.merchant@dumri.app',
      avatarUrl: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=200',
    };
  }

  /**
   * Update non-sensitive profile info immediately without admin approval
   * (รูปปก, รูปแบนเนอร์, โลโก้, รายละเอียดร้าน, เวลาเตรียมอาหาร ฯลฯ)
   */
  static async updateDirectProfile(
    merchantId: number,
    input: DirectProfileUpdateInput
  ): Promise<MerchantProfile> {
    const { profile, ownerName, phone, email, avatarUrl } = await this.getMerchantProfile(merchantId);

    const updatedProfile: MerchantProfile = {
      ...profile,
      shop_name: input.shopName !== undefined ? input.shopName.trim() : profile.shop_name,
      category: input.category !== undefined ? input.category : profile.category,
      description: input.description !== undefined ? input.description.trim() : profile.description,
      prep_time_min: input.prepTimeMin !== undefined ? input.prepTimeMin : profile.prep_time_min,
      address_text: input.addressText !== undefined ? input.addressText.trim() : profile.address_text,
      lat: input.lat !== undefined ? input.lat : profile.lat,
      lng: input.lng !== undefined ? input.lng : profile.lng,
      cover_url: input.coverUrl !== undefined ? input.coverUrl : profile.cover_url,
      banner_url: input.bannerUrl !== undefined ? input.bannerUrl : profile.banner_url,
      is_open: input.isOpen !== undefined ? input.isOpen : profile.is_open,
    };

    const updatedUser = {
      full_name: ownerName,
      phone,
      email,
      avatar_url: input.avatarUrl !== undefined ? input.avatarUrl : avatarUrl,
    };

    // Save to AsyncStorage
    await AsyncStorage.setItem(`dumri_merchant_profile_${merchantId}`, JSON.stringify(updatedProfile));
    await AsyncStorage.setItem(`dumri_merchant_user_${merchantId}`, JSON.stringify(updatedUser));

    // Try sync with Supabase
    try {
      await supabase.from('merchant_profiles').upsert({
        user_id: merchantId,
        shop_name: updatedProfile.shop_name,
        category: updatedProfile.category,
        description: updatedProfile.description,
        prep_time_min: updatedProfile.prep_time_min,
        address_text: updatedProfile.address_text,
        lat: updatedProfile.lat,
        lng: updatedProfile.lng,
        cover_url: updatedProfile.cover_url,
        is_open: updatedProfile.is_open,
      });

      if (input.avatarUrl !== undefined) {
        await supabase
          .from('users')
          .update({ avatar_url: input.avatarUrl })
          .eq('id', merchantId);
      }
    } catch (e) {
      console.warn('Direct update Supabase note:', e);
    }

    return updatedProfile;
  }

  /**
   * Submit sensitive profile update request requiring Admin approval
   * (เบอร์โทร, บัญชีธนาคาร, ชื่อเจ้าของร้าน)
   */
  static async requestSensitiveProfileUpdate(
    merchantId: number,
    input: SensitiveProfileUpdateInput
  ): Promise<MerchantProfileChangeRequest> {
    const { profile, ownerName, phone } = await this.getMerchantProfile(merchantId);

    const cleanPhone = input.phone.trim().replace(/[^0-9]/g, '');
    const cleanOwnerName = input.ownerName.trim();
    const cleanBankName = input.bankName.trim();
    const cleanBankAccount = input.bankAccount.trim().replace(/[^0-9-]/g, '');
    const cleanAccountName = input.bankAccountName?.trim() || cleanOwnerName;

    // Detect changed sensitive fields
    const changedFields: string[] = [];
    if (cleanOwnerName !== ownerName) changedFields.push('ชื่อเจ้าของร้าน');
    if (cleanPhone !== phone) changedFields.push('เบอร์โทรศัพท์');
    if (cleanBankName !== (profile.bank_name || '') || cleanBankAccount !== (profile.bank_account || '')) {
      changedFields.push('ข้อมูลบัญชีธนาคาร');
    }

    if (changedFields.length === 0) {
      throw new Error('ไม่พบการเปลี่ยนแปลงในข้อมูลสำคัญ (เบอร์โทร, บัญชีธนาคาร, หรือชื่อเจ้าของ)');
    }

    const nowIso = new Date().toISOString();
    const requestId = `chg_${Date.now()}_${merchantId}`;

    const request: MerchantProfileChangeRequest = {
      id: requestId,
      merchant_id: merchantId,
      shop_name: profile.shop_name,
      current_data: {
        owner_name: ownerName,
        phone,
        bank_name: profile.bank_name || 'ไทยพาณิชย์ (SCB)',
        bank_account: profile.bank_account || '405-2-99881-4',
        bank_account_name: profile.bank_account_name || ownerName,
      },
      requested_data: {
        owner_name: cleanOwnerName,
        phone: cleanPhone,
        bank_name: cleanBankName,
        bank_account: cleanBankAccount,
        bank_account_name: cleanAccountName,
        reason: input.reason?.trim() || 'ขอแก้ไขข้อมูลสำคัญเพื่อความถูกต้องในการรับเงินและติดต่อ',
        supporting_photo_url: input.supportingPhotoUri || null,
      },
      status: 'pending',
      created_at: nowIso,
    };

    // 1. Save to pending requests in AsyncStorage
    const allRequests = await this.getAllChangeRequests();
    // Replace any existing pending request for this merchant
    const filtered = allRequests.filter(
      (r) => !(r.merchant_id === merchantId && r.status === 'pending')
    );
    filtered.unshift(request);
    await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS, JSON.stringify(filtered));

    // 2. Dispatch real-time alert and push notification to Admin
    await AdminNotificationService.notifyMerchantChangeRequest({
      requestId,
      merchantId,
      shopName: profile.shop_name,
      ownerName: cleanOwnerName,
      phone: cleanPhone,
      bankName: cleanBankName,
      bankAccount: cleanBankAccount,
      changedFields,
    });

    return request;
  }

  /**
   * Get active pending change request for a specific merchant
   */
  static async getActiveChangeRequest(
    merchantId: number
  ): Promise<MerchantProfileChangeRequest | null> {
    const list = await this.getAllChangeRequests();
    return list.find((r) => r.merchant_id === merchantId && r.status === 'pending') || null;
  }

  /**
   * Get latest change request (pending, approved, or rejected) for display
   */
  static async getLatestChangeRequest(
    merchantId: number
  ): Promise<MerchantProfileChangeRequest | null> {
    const list = await this.getAllChangeRequests();
    return list.find((r) => r.merchant_id === merchantId) || null;
  }

  /**
   * Get all pending change requests for Admin review
   */
  static async getPendingChangeRequests(): Promise<MerchantProfileChangeRequest[]> {
    const list = await this.getAllChangeRequests();
    return list.filter((r) => r.status === 'pending');
  }

  /**
   * Get all change requests (internal helper)
   */
  static async getAllChangeRequests(): Promise<MerchantProfileChangeRequest[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Admin approves sensitive profile update request
   */
  static async approveChangeRequest(requestId: string, adminId?: number): Promise<void> {
    const allRequests = await this.getAllChangeRequests();
    const req = allRequests.find((r) => r.id === requestId);

    if (!req) {
      throw new Error('ไม่พบคำขอแก้ไขข้อมูลนี้');
    }
    if (req.status !== 'pending') {
      throw new Error('คำขอนี้ได้รับการดำเนินการไปแล้ว');
    }

    const nowIso = new Date().toISOString();
    req.status = 'approved';
    req.reviewed_at = nowIso;
    req.reviewed_by = adminId ? `Admin #${adminId}` : 'ผู้ดูแลระบบ ดำริ (Admin)';

    await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS, JSON.stringify(allRequests));

    // Apply the approved changes to the merchant's live profile
    const { profile, email, avatarUrl } = await this.getMerchantProfile(req.merchant_id);

    const updatedProfile: MerchantProfile = {
      ...profile,
      phone: req.requested_data.phone,
      bank_name: req.requested_data.bank_name,
      bank_account: req.requested_data.bank_account,
      bank_account_name: req.requested_data.bank_account_name || req.requested_data.owner_name,
    };

    const updatedUser = {
      full_name: req.requested_data.owner_name,
      phone: req.requested_data.phone,
      email,
      avatar_url: avatarUrl,
    };

    await AsyncStorage.setItem(`dumri_merchant_profile_${req.merchant_id}`, JSON.stringify(updatedProfile));
    await AsyncStorage.setItem(`dumri_merchant_user_${req.merchant_id}`, JSON.stringify(updatedUser));

    // Sync to Supabase
    try {
      await supabase
        .from('merchant_profiles')
        .update({
          phone: updatedProfile.phone,
          bank_name: updatedProfile.bank_name,
          bank_account: updatedProfile.bank_account,
        })
        .eq('user_id', req.merchant_id);

      await supabase
        .from('users')
        .update({
          full_name: updatedUser.full_name,
          phone: updatedUser.phone,
        })
        .eq('id', req.merchant_id);

      // Notify merchant
      await supabase.from('notifications').insert({
        user_id: req.merchant_id,
        type: 'approval',
        title: '✅ อนุมัติการแก้ไขข้อมูลสำคัญเรียบร้อยแล้ว',
        body: `แอดมินได้อนุมัติการแก้ไขข้อมูลสำคัญ (เบอร์โทร / บัญชีรับเงิน / ชื่อเจ้าของ) ของร้าน "${req.shop_name}" เรียบร้อยแล้ว ข้อมูลใหม่มีผลใช้งานทันที`,
        is_read: false,
        created_at: nowIso,
      });
    } catch (e) {
      console.warn('Approve change request Supabase sync note:', e);
    }
  }

  /**
   * Admin rejects sensitive profile update request
   */
  static async rejectChangeRequest(
    requestId: string,
    rejectionReason: string,
    adminId?: number
  ): Promise<void> {
    const allRequests = await this.getAllChangeRequests();
    const req = allRequests.find((r) => r.id === requestId);

    if (!req) {
      throw new Error('ไม่พบคำขอแก้ไขข้อมูลนี้');
    }
    if (req.status !== 'pending') {
      throw new Error('คำขอนี้ได้รับการดำเนินการไปแล้ว');
    }

    const nowIso = new Date().toISOString();
    req.status = 'rejected';
    req.rejection_reason = rejectionReason.trim() || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารไม่ชัดเจน';
    req.reviewed_at = nowIso;
    req.reviewed_by = adminId ? `Admin #${adminId}` : 'ผู้ดูแลระบบ ดำริ (Admin)';

    await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS, JSON.stringify(allRequests));

    // Notify merchant about rejection
    try {
      await supabase.from('notifications').insert({
        user_id: req.merchant_id,
        type: 'rejection',
        title: '❌ คำขอแก้ไขข้อมูลสำคัญไม่ผ่านการอนุมัติ',
        body: `คำขอแก้ไขข้อมูลสำคัญของร้าน "${req.shop_name}" ถูกปฏิเสธเนื่องจาก: ${req.rejection_reason} กรุณาตรวจสอบและส่งใหม่อีกครั้ง`,
        is_read: false,
        created_at: nowIso,
      });
    } catch (e) {
      console.warn('Reject change request Supabase sync note:', e);
    }
  }
}
