import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { resolveGeographyFromInput } from '../constants/thaiGeography';
import type { UserProfile, MerchantProfile } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';
import { KycTokenService } from './kycTokenService';
import { StorageUploadService } from './storageUploadService';
import {
  extractOwnKycStoragePath,
  isExistingOwnKycStoragePath,
  isMaskedNationalId,
} from '../utils/kycStoragePath';
import { sendUserNotification } from './notificationService';
import {
  filterOutDisqualifiedPending,
  isDisqualificationReason,
  purgeDisqualifiedUser,
} from './registrationFilter';
import { isSingleRoleApp } from '../config/appVariant';
import { formatAuthErrorMessage } from '../utils/authCopy';
import { LaundryService } from './laundryService';
import {
  DEFAULT_LAUNDRY_TIERS,
  type LaundryMachineTier,
  type LaundryProviderMode,
} from '../utils/laundryPricing';
import { sanitizeRemoteImageUrl } from '../utils/safeImageUrl';

export interface MerchantRegisterInput {
  existingUserId?: number;
  existingAuthUid?: string;
  fullName: string;
  phone: string;
  email?: string;
  password?: string;
  shopName: string;
  category: string;
  businessType?: 'food' | 'laundry';
  laundryProviderMode?: LaundryProviderMode;
  detergentSachetPrice?: number;
  softenerSachetPrice?: number;
  laundrySupportsFold?: boolean;
  laundryTiers?: LaundryMachineTier[];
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
  nationalId?: string;
  idCardPhotoUri?: string;
  passbookPhotoUri?: string;
  vatEnabled?: boolean;
  vatRate?: number;
  vatMode?: 'exclusive' | 'inclusive';
  taxId?: string;
  taxRegisteredName?: string;
  taxBranchCode?: string;
}

export const STORAGE_KEY_PENDING_MERCHANTS = 'dumri_pending_merchants';

export class MerchantRegistrationService {
  /**
   * Register a new merchant with Tiered GP contract agreement (3% / 7% / 10%)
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

    let userId = input.existingUserId && input.existingUserId > 0
      ? input.existingUserId
      : (Date.now() % 90000) + 10000;
    let authUid = input.existingAuthUid || `merchant_uid_${userId}`;
    let hasAuthenticatedSession = false;

    // 1. If authenticated with a real Supabase Auth JWT (OAuth or freshly registered user),
    //    link their real public.users row via fn_link_partner_application so user_id matches RLS!
    const { data: sessData } = await supabase.auth.getSession();
    const liveSession = sessData?.session;
    if (
      liveSession?.user &&
      liveSession.access_token &&
      !liveSession.access_token.startsWith('token-')
    ) {
      hasAuthenticatedSession = true;
      authUid = liveSession.user.id;
      const { data: linkedUserId, error: linkErr } = await supabase.rpc(
        'fn_link_partner_application',
        {
          p_role: 'merchant',
          p_full_name: input.fullName.trim(),
          p_phone: cleanPhone,
          p_email: input.email?.trim() || null,
        }
      );
      if (linkErr) {
        throw new Error(
          formatAuthErrorMessage(
            linkErr.message || 'ไม่สามารถเชื่อมต่อข้อมูลบัญชีร้านค้ากับระบบได้',
            { expectedRole: 'merchant', isSingleRoleApp }
          )
        );
      }
      if (linkedUserId && Number(linkedUserId) > 0) {
        userId = Number(linkedUserId);
      }
    }

    const nowIso = new Date().toISOString();

    const userProfile: UserProfile = {
      id: userId,
      auth_uid: authUid,
      phone: cleanPhone,
      full_name: input.fullName.trim(),
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'merchant',
      status: 'pending', // Pending admin approval
      avatar_url: null,
      created_at: nowIso,
    };

    const shopSlug = input.shopName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-+/g, '-') || `shop-${userId}`;

    if (!Number.isFinite(Number(input.lat)) || !Number.isFinite(Number(input.lng)) || (Number(input.lat) === 0 && Number(input.lng) === 0)) {
      throw new Error('กรุณาปักหมุดตำแหน่งร้านค้าบนแผนที่หรือกดใช้พิกัด GPS ปัจจุบันก่อนส่งใบสมัคร');
    }

    const resolvedGeo = resolveGeographyFromInput({
      address: input.addressText.trim(),
      lat: Number(input.lat),
      lng: Number(input.lng),
    });

    let persistedStorefrontUrl: string | null = null;
    if (input.storefrontPhotoUri) {
      const existingStorefrontKycPath = isExistingOwnKycStoragePath(input.storefrontPhotoUri, userId)
        ? input.storefrontPhotoUri.trim()
        : extractOwnKycStoragePath(input.storefrontPhotoUri, userId);
      const safeStorefrontRemote = sanitizeRemoteImageUrl(input.storefrontPhotoUri);
      if (existingStorefrontKycPath) {
        persistedStorefrontUrl = existingStorefrontKycPath;
      } else if (safeStorefrontRemote && /^https?:\/\//i.test(input.storefrontPhotoUri)) {
        persistedStorefrontUrl = safeStorefrontRemote;
      } else if (!/^https?:\/\//i.test(input.storefrontPhotoUri)) {
        try {
          const uploadedStorefront = await StorageUploadService.uploadMerchantMedia(
            userId,
            'storefront',
            input.storefrontPhotoUri
          );
          persistedStorefrontUrl = uploadedStorefront.url;
        } catch (storefrontErr: any) {
          // Fallback to private kyc-documents bucket (always writable by own user_id)
          try {
            const uploadedFallback = await StorageUploadService.uploadKycDocument(
              userId,
              'storefront',
              input.storefrontPhotoUri
            );
            persistedStorefrontUrl = uploadedFallback.path;
          } catch (fallbackErr: any) {
            if (hasAuthenticatedSession) {
              throw new Error(
                fallbackErr?.message ||
                  storefrontErr?.message ||
                  'อัปโหลดรูปถ่ายหน้าร้านไม่สำเร็จ กรุณาลองเลือกรูปใหม่อีกครั้ง'
              );
            }
          }
        }
      }
    }

    let persistedIdCardPath: string | null = null;
    if (input.idCardPhotoUri) {
      const existingIdKycPath = isExistingOwnKycStoragePath(input.idCardPhotoUri, userId)
        ? input.idCardPhotoUri.trim()
        : extractOwnKycStoragePath(input.idCardPhotoUri, userId);
      const isExternalIdUri = /^https?:\/\//i.test(input.idCardPhotoUri);
      if (existingIdKycPath) {
        persistedIdCardPath = existingIdKycPath;
      } else if (isExternalIdUri) {
        throw new Error('ไม่อนุญาตให้ใช้ลิงก์ภายนอกสำหรับรูปถ่ายบัตรประชาชน กรุณาเลือกรูปจากเครื่อง');
      } else {
        try {
          const uploadedId = await StorageUploadService.uploadKycDocument(
            userId,
            'id_card',
            input.idCardPhotoUri
          );
          persistedIdCardPath = uploadedId.path;
        } catch (idErr: any) {
          if (hasAuthenticatedSession) {
            throw new Error(
              idErr?.message || 'อัปโหลดรูปถ่ายบัตรประชาชนไม่สำเร็จ กรุณาลองเลือกรูปใหม่อีกครั้ง'
            );
          }
        }
      }
    }

    let persistedPassbookPath: string | null = null;
    if (input.passbookPhotoUri) {
      const existingPbKycPath = isExistingOwnKycStoragePath(input.passbookPhotoUri, userId)
        ? input.passbookPhotoUri.trim()
        : extractOwnKycStoragePath(input.passbookPhotoUri, userId);
      const isExternalPbUri = /^https?:\/\//i.test(input.passbookPhotoUri);
      if (existingPbKycPath) {
        persistedPassbookPath = existingPbKycPath;
      } else if (isExternalPbUri) {
        throw new Error('ไม่อนุญาตให้ใช้ลิงก์ภายนอกสำหรับรูปถ่ายหน้าสมุดบัญชี กรุณาเลือกรูปจากเครื่อง');
      } else {
        try {
          const uploadedPassbook = await StorageUploadService.uploadKycDocument(
            userId,
            'passbook',
            input.passbookPhotoUri
          );
          persistedPassbookPath = uploadedPassbook.path;
        } catch (pbErr: any) {
          if (hasAuthenticatedSession) {
            throw new Error(
              pbErr?.message || 'อัปโหลดรูปถ่ายหน้าสมุดบัญชีไม่สำเร็จ กรุณาลองเลือกรูปใหม่อีกครั้ง'
            );
          }
        }
      }
    }

    const cleanBankAccountName = input.bankAccountName.trim();
    const preservedMaskedMerchantId = isMaskedNationalId(input.nationalId)
      ? input.nationalId!.trim()
      : null;
    const cleanNationalId = preservedMaskedMerchantId
      ? preservedMaskedMerchantId
      : input.nationalId
      ? input.nationalId.replace(/[^0-9]/g, '')
      : null;

    const merchantProfile: MerchantProfile = {
      user_id: userId,
      shop_name: input.shopName.trim(),
      shop_slug: shopSlug,
      category: input.category || 'อาหารจานเดียว',
      description: input.description?.trim() || 'ร้านอาหารพาร์ทเนอร์ Dumri Delivery',
      phone: cleanPhone,
      address_text: input.addressText.trim(),
      lat: Number(input.lat),
      lng: Number(input.lng),
      zone_id: resolvedGeo.zone_id ?? null,
      gp_tier_id: null,
      cover_url: persistedStorefrontUrl,
      is_open: false,
      is_verified: false,
      prep_time_min: input.prepTimeMin || 15,
      rating_avg: 0,
      rating_count: 0,
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
      bank_account_name: cleanBankAccountName || null,
      national_id: cleanNationalId,
      storefront_image_url: persistedStorefrontUrl,
      id_card_photo_url: persistedIdCardPath,
      passbook_photo_url: persistedPassbookPath,
      vat_enabled: Boolean(input.vatEnabled),
      vat_rate: input.vatEnabled ? Number(input.vatRate ?? 7) : 7,
      vat_mode: input.vatMode === 'inclusive' ? 'inclusive' : 'exclusive',
      tax_id: input.taxId ? input.taxId.replace(/[^0-9]/g, '') : null,
      tax_registered_name: input.taxRegisteredName?.trim() || null,
      tax_branch_code: input.taxBranchCode?.trim() || 'สำนักงานใหญ่',
    };

    // Contract agreement record metadata
    const contractAgreement = {
      user_id: userId,
      shop_name: input.shopName.trim(),
      agreed_at: nowIso,
      tiered_gp_schema: [
        { tier: 1, name: 'ร้านใหม่ / เริ่มต้น', min_orders: 0, max_orders: 499, gp_percent: 3.0 },
        { tier: 2, name: 'ร้านทั่วไป', min_orders: 500, max_orders: 999, gp_percent: 7.0 },
        { tier: 3, name: 'ร้านยอดนิยม', min_orders: 1000, max_orders: null, gp_percent: 10.0 },
      ],
      initial_tier: 1,
      initial_gp_percent: 3.0,
      bank_account_holder: cleanBankAccountName,
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
      payout_rule: 'On-demand withdrawal transfer by Admin (โอนตามยอดถอนจริง)',
    };

    // 1b. Persist real merchant_profiles row in Supabase under authenticated user_id
    try {
      if (!hasAuthenticatedSession) {
        await supabase.rpc('fn_register_profile', {
          p_full_name: input.fullName.trim(),
          p_phone: cleanPhone,
          p_role: 'merchant',
          p_email: input.email?.trim() || undefined,
        });
      }

      const { error: mpErr } = await supabase.from('merchant_profiles').upsert(
        {
          user_id: userId,
          shop_name: merchantProfile.shop_name,
          shop_slug: merchantProfile.shop_slug,
          category: merchantProfile.category,
          description: merchantProfile.description,
          phone: cleanPhone,
          address_text: merchantProfile.address_text,
          lat: merchantProfile.lat,
          lng: merchantProfile.lng,
          zone_id: merchantProfile.zone_id,
          bank_name: merchantProfile.bank_name,
          bank_account: merchantProfile.bank_account,
          bank_account_name: merchantProfile.bank_account_name ?? null,
          national_id: merchantProfile.national_id ?? null,
          is_open: false,
          prep_time_min: merchantProfile.prep_time_min,
          cover_url: merchantProfile.cover_url,
          storefront_image_url: merchantProfile.storefront_image_url,
          id_card_photo_url: merchantProfile.id_card_photo_url ?? null,
          passbook_photo_url: merchantProfile.passbook_photo_url ?? null,
          vat_enabled: merchantProfile.vat_enabled ?? false,
          vat_rate: merchantProfile.vat_rate ?? 7,
          vat_mode: merchantProfile.vat_mode ?? 'exclusive',
          tax_id: merchantProfile.tax_id ?? null,
          tax_registered_name: merchantProfile.tax_registered_name ?? null,
          tax_branch_code: merchantProfile.tax_branch_code ?? 'สำนักงานใหญ่',
          business_type: input.businessType === 'laundry' ? 'laundry' : 'food',
          laundry_provider_mode:
            input.businessType === 'laundry'
              ? input.laundryProviderMode || 'open_self_service'
              : null,
          detergent_sachet_price:
            input.businessType === 'laundry' ? Number(input.detergentSachetPrice ?? 5) : 5,
          softener_sachet_price:
            input.businessType === 'laundry' ? Number(input.softenerSachetPrice ?? 5) : 5,
        },
        { onConflict: 'user_id' }
      );
      if (mpErr && hasAuthenticatedSession) {
        throw new Error(`บันทึกข้อมูลร้านค้าไม่สำเร็จ: ${mpErr.message}`);
      }

      if (input.businessType === 'laundry' && hasAuthenticatedSession) {
        const customTiers =
          Array.isArray(input.laundryTiers) && input.laundryTiers.length > 0
            ? input.laundryTiers
            : DEFAULT_LAUNDRY_TIERS;
        await LaundryService.saveMerchantLaundryConfig(userId, {
          providerMode: input.laundryProviderMode || 'open_self_service',
          spotName: input.shopName.trim(),
          addressText: input.addressText.trim(),
          lat: Number(input.lat),
          lng: Number(input.lng),
          detergentSachetPrice: Number(input.detergentSachetPrice ?? 5),
          softenerSachetPrice: Number(input.softenerSachetPrice ?? 5),
          supportsFold: input.laundrySupportsFold !== false,
          tiers: customTiers.map((t, idx) => ({
            ...t,
            merchant_id: userId,
            sort_order: idx + 1,
          })),
        });
      }
    } catch (err: any) {
      if (hasAuthenticatedSession) {
        throw err;
      }
      console.warn('Supabase merchant registration background note:', err?.message);
    }

    // 2. Save masked summary to pending admin queue in AsyncStorage (never store plaintext password, raw 13-digit ID, or raw bank account!)
    const maskBankAccount = (raw: string): string => {
      const digits = String(raw || '').replace(/[^0-9]/g, '');
      if (!digits) return '';
      if (digits.length <= 4) return '*'.repeat(digits.length);
      return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
    };
    const maskedNationalId = preservedMaskedMerchantId
      ? preservedMaskedMerchantId
      : cleanNationalId
      ? KycTokenService.maskNationalId(cleanNationalId)
      : null;
    const maskedBankAccount = maskBankAccount(input.bankAccount.trim());
    const localMerchantProfile: MerchantProfile = {
      ...merchantProfile,
      national_id: maskedNationalId,
      bank_account: maskedBankAccount,
    };
    const localContractAgreement = {
      ...contractAgreement,
      bank_account: maskedBankAccount,
    };

    const pendingItem = {
      user_id: userId,
      full_name: input.fullName.trim(),
      phone: cleanPhone,
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'merchant',
      created_at: nowIso,
      title: input.shopName.trim(),
      info: `หมวด: ${input.category} · ${input.addressText.trim()} (GP ขั้นบันได 3% / 7% / 10%)`,
      bank_name: input.bankName.trim(),
      bank_account: maskedBankAccount,
      bank_account_name: cleanBankAccountName || null,
      bank: `${input.bankName.trim()} (${maskedBankAccount})${cleanBankAccountName ? ` · ${cleanBankAccountName}` : ''}`,
      storefront_image_url: persistedStorefrontUrl,
      id_card_photo_url: persistedIdCardPath,
      passbook_photo_url: persistedPassbookPath,
      national_id: maskedNationalId,
      merchant_profile: localMerchantProfile,
      contract: localContractAgreement,
    };

    try {
      const rawPending = await AsyncStorage.getItem(STORAGE_KEY_PENDING_MERCHANTS);
      const list = rawPending ? JSON.parse(rawPending) : [];
      const idx = list.findIndex((m: any) => m.user_id === userId || m.phone === cleanPhone);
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
        const filtered = rejList.filter((item: any) => item.user_id !== userId && item.phone !== cleanPhone);
        await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
      }

      // Also set as active pending profile for AuthContext (masked sensitive fields only)
      await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(userProfile));
      await AsyncStorage.setItem('dumri_merchant_contract', JSON.stringify(localContractAgreement));
      await AsyncStorage.setItem(`dumri_merchant_profile_${userId}`, JSON.stringify(localMerchantProfile));

      // Save to registered users registry for authentication
      const rawReg = await AsyncStorage.getItem('dumri_registered_users_v1');
      const regList = rawReg ? JSON.parse(rawReg) : [];
      const filteredUsers = Array.isArray(regList) ? regList.filter((u: any) => u.phone !== cleanPhone) : [];
      filteredUsers.push(userProfile);
      await AsyncStorage.setItem('dumri_registered_users_v1', JSON.stringify(filteredUsers));

      // 3. Dispatch real-time alert and notification to targeted zone Verifiers + Super Admin
      await AdminNotificationService.notifyNewMerchant({
        userId,
        fullName: input.fullName.trim(),
        phone: cleanPhone,
        shopName: input.shopName.trim(),
        category: input.category,
        bankName: input.bankName.trim(),
        bankAccount: maskedBankAccount,
        storefrontPhotoUri: persistedStorefrontUrl || undefined,
        addressText: merchantProfile.address_text,
        zoneId: merchantProfile.zone_id,
        provinceName: resolvedGeo.province_name,
        districtName: resolvedGeo.district_name,
        lat: merchantProfile.lat,
        lng: merchantProfile.lng,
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
      const parsed = raw ? JSON.parse(raw) : [];
      return await filterOutDisqualifiedPending(Array.isArray(parsed) ? parsed : [], 'merchant');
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

      // Notify merchant locally (authoritative DB notification is inserted by fn_admin_verify_user)
      await sendUserNotification(userId, {
        type: 'approval',
        title: '🎉 บัญชีร้านค้าของคุณได้รับการอนุมัติแล้ว!',
        body: 'ยินดีต้อนรับสู่ Dumri Delivery ร้านอาหารของคุณเปิดให้บริการและพร้อมรับออเดอร์แล้วครับ',
        data: { status: 'active', is_verified: true, role: 'merchant' },
        skipDbInsert: true,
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

      // If reason indicates disqualification/cancellation, purge completely instead of setting needs_revision!
      if (isDisqualificationReason(cleanReason)) {
        await this.disqualifyMerchant(userId, cleanReason);
        return;
      }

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

      // 5. Send notification to merchant applicant (local cache; DB notification inserted by RPC)
      await sendUserNotification(userId, {
        type: 'rejection',
        title: '⚠️ ใบสมัครร้านอาหารไม่ผ่านการอนุมัติ / ขอให้แก้ไขเอกสาร',
        body: `เหตุผล: ${cleanReason} กรุณาเข้าสู่ระบบเพื่อแก้ไขและส่งเอกสารใหม่`,
        data: { status: 'needs_revision', rejection_reason: cleanReason, role: 'merchant' },
        skipDbInsert: true,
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

      // Purge completely from pending & rejected queues and record in disqualified archive
      await purgeDisqualifiedUser(userId, 'merchant', disqualificationReason);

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
        skipDbInsert: true,
      });
    } catch (err) {
      console.warn('Error disqualifying merchant locally:', err);
    }
  }
}
