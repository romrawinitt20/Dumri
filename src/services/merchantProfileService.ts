import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { MerchantProfile, MerchantProfileChangeRequest } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';
import { StorageUploadService } from './storageUploadService';
import {
  extractOwnKycStoragePath,
  isExistingOwnKycStoragePath,
} from '../utils/kycStoragePath';
import {
  DEFAULT_MERCHANT_VAT_CONFIG,
  MerchantVatConfig,
  sanitizeVatRate,
} from '../utils/vat';
import { LAUNCH_HUB_COORDINATES } from '../utils/pricing';
import { sanitizeRemoteImageUrl } from '../utils/safeImageUrl';
import { clampMerchantPrepMinutes, DEFAULT_MERCHANT_PREP_MIN } from '../utils/merchantPrepSla';

export const STORAGE_KEY_MERCHANT_CHANGE_REQUESTS = 'dumri_merchant_change_requests';
export const STORAGE_KEY_DELETED_MERCHANT_IDS = 'dumri_deleted_merchant_ids';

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
  storefrontImageUrl?: string | null;
  avatarUrl?: string | null;
  isOpen?: boolean;
  vatEnabled?: boolean;
  vatRate?: number;
  vatMode?: 'exclusive' | 'inclusive';
  taxId?: string | null;
  taxRegisteredName?: string | null;
  taxBranchCode?: string | null;
  reportEmail?: string | null;
  dailyEmailEnabled?: boolean;
}

export interface SensitiveProfileUpdateInput {
  ownerName: string;
  phone: string;
  bankName: string;
  bankAccount: string;
  bankAccountName?: string;
  addressText?: string;
  lat?: number;
  lng?: number;
  locationLandmark?: string;
  reason?: string;
  supportingPhotoUri?: string | null;
  storefrontPhotoUri?: string | null;
}

type MerchantProfileResult = {
  profile: MerchantProfile;
  ownerName: string;
  phone: string;
  email: string;
  avatarUrl: string | null;
};

export class MerchantProfileService {
  private static readonly MERCHANT_PROFILE_CACHE_TTL_MS = 25_000;
  private static coordsCache = new Map<number, { lat: number; lng: number; fetchedAt: number }>();
  private static publicMerchantCache = new Map<number, { row: any; fetchedAt: number }>();
  private static inFlightPublicMerchant = new Map<number, Promise<any | null>>();
  private static merchantProfileCache = new Map<
    number,
    { data: MerchantProfileResult; fetchedAt: number }
  >();
  private static inFlightMerchantProfile = new Map<number, Promise<MerchantProfileResult>>();
  private static merchantProfileEpoch = new Map<number, number>();
  private static myChangeRequestsCache = new Map<
    string,
    { items: MerchantProfileChangeRequest[]; fetchedAt: number }
  >();
  private static inFlightMyChangeRequests = new Map<
    string,
    Promise<MerchantProfileChangeRequest[]>
  >();
  private static changeRequestsEpoch = 0;

  private static bumpMerchantProfileEpoch(merchantId: number): number {
    const next = (this.merchantProfileEpoch.get(merchantId) || 0) + 1;
    this.merchantProfileEpoch.set(merchantId, next);
    return next;
  }

  private static invalidateMyChangeRequests(merchantId?: number): void {
    this.changeRequestsEpoch += 1;
    if (merchantId === undefined) {
      this.myChangeRequestsCache.clear();
      this.inFlightMyChangeRequests.clear();
      return;
    }
    const prefix = `${merchantId}:`;
    for (const key of Array.from(this.myChangeRequestsCache.keys())) {
      if (key.startsWith(prefix)) this.myChangeRequestsCache.delete(key);
    }
    for (const key of Array.from(this.inFlightMyChangeRequests.keys())) {
      if (key.startsWith(prefix)) this.inFlightMyChangeRequests.delete(key);
    }
  }

  static getCachedPublicMerchantSync(merchantId: number): any | null {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) return null;
    return this.publicMerchantCache.get(mId)?.row ?? null;
  }

  static getCachedMerchantProfileSync(merchantId: number): MerchantProfileResult | null {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) return null;
    return this.merchantProfileCache.get(mId)?.data ?? null;
  }

  static clearMemoryCache(): void {
    for (const id of new Set([
      ...this.merchantProfileCache.keys(),
      ...this.inFlightMerchantProfile.keys(),
      ...this.merchantProfileEpoch.keys(),
    ])) {
      this.bumpMerchantProfileEpoch(id);
    }
    this.coordsCache.clear();
    this.publicMerchantCache.clear();
    this.inFlightPublicMerchant.clear();
    this.merchantProfileCache.clear();
    this.inFlightMerchantProfile.clear();
    this.invalidateMyChangeRequests();
  }

  static primePublicMerchantCache(rows: ReadonlyArray<any>): void {
    const now = Date.now();
    for (const row of rows || []) {
      const mId = Number(row?.user_id ?? row?.merchant_id ?? row?.id);
      if (!Number.isFinite(mId) || mId <= 0) continue;
      this.publicMerchantCache.set(mId, { row, fetchedAt: now });
      const mLat = Number(row?.lat);
      const mLng = Number(row?.lng);
      if (Number.isFinite(mLat) && Number.isFinite(mLng) && mLat !== 0 && mLng !== 0) {
        this.coordsCache.set(mId, { lat: mLat, lng: mLng, fetchedAt: now });
      }
    }
  }

  private static invalidateMerchantCaches(merchantId: number): void {
    this.bumpMerchantProfileEpoch(merchantId);
    this.publicMerchantCache.delete(merchantId);
    this.coordsCache.delete(merchantId);
    this.merchantProfileCache.delete(merchantId);
    this.inFlightMerchantProfile.delete(merchantId);
    this.invalidateMyChangeRequests(merchantId);
  }

  static primeMerchantCoordinatesCache(merchantId: number, lat: number, lng: number): void {
    if (Number.isFinite(merchantId) && merchantId > 0 && Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
      this.coordsCache.set(merchantId, { lat: Number(lat), lng: Number(lng), fetchedAt: Date.now() });
    }
  }

  static getCachedMerchantCoordinates(merchantId: number): { lat: number; lng: number } | null {
    const cached = this.coordsCache.get(merchantId);
    if (!cached) return null;
    return { lat: cached.lat, lng: cached.lng };
  }

  private static createEmptyProfile(merchantId: number): MerchantProfile {
    let effectiveDefaultIsOpen = false;
    try {
      if (Number.isFinite(merchantId) && merchantId > 0 && typeof window !== 'undefined' && window?.localStorage) {
        const localSaved = window.localStorage.getItem(`dumri_merchant_is_open_${merchantId}`);
        if (localSaved === 'true') effectiveDefaultIsOpen = true;
        else if (localSaved === 'false') effectiveDefaultIsOpen = false;
      }
    } catch {}

    return {
      user_id: Number.isFinite(merchantId) && merchantId > 0 ? merchantId : 0,
      shop_name: '',
      shop_slug: '',
      category: null,
      description: null,
      phone: '',
      address_text: '',
      lat: 0,
      lng: 0,
      zone_id: null,
      gp_tier_id: null,
      cover_url: null,
      banner_url: null,
      is_open: effectiveDefaultIsOpen,
      is_verified: false,
      prep_time_min: DEFAULT_MERCHANT_PREP_MIN,
      rating_avg: 0,
      rating_count: 0,
      bank_name: null,
      bank_account: null,
      bank_account_name: null,
      business_type: 'food',
      storefront_image_url: null,
      vat_enabled: false,
      vat_rate: 7,
      vat_mode: 'exclusive',
      tax_id: null,
      tax_registered_name: null,
      tax_branch_code: 'สำนักงานใหญ่',
      report_email: null,
      daily_email_enabled: true,
    };
  }

  /**
   * Fetches non-sensitive public storefront fields via RLS-safe `fn_get_public_merchant` RPC
   * (protects merchant bank_name/bank_account/report_email under PDPA).
   */
  static async getPublicMerchant(merchantId: number): Promise<any | null> {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) return null;

    const cached = this.publicMerchantCache.get(mId);
    if (cached && Date.now() - cached.fetchedAt < 60_000) {
      return cached.row;
    }

    const inFlight = this.inFlightPublicMerchant.get(mId);
    if (inFlight) {
      return inFlight;
    }

    const flight = (async () => {
      try {
        const { data, error } = await supabase.rpc('fn_get_public_merchant', {
          p_merchant_id: mId,
        });
        if (!error && data) {
          const row = Array.isArray(data) ? data[0] : data;
          if (row && Number(row.user_id) > 0) {
            this.publicMerchantCache.set(mId, { row, fetchedAt: Date.now() });
            const mLat = Number(row.lat);
            const mLng = Number(row.lng);
            if (Number.isFinite(mLat) && Number.isFinite(mLng) && mLat !== 0 && mLng !== 0) {
              this.primeMerchantCoordinatesCache(mId, mLat, mLng);
            }
            return row;
          }
        }
      } catch {}
      return null;
    })().finally(() => {
      this.inFlightPublicMerchant.delete(mId);
    });
    this.inFlightPublicMerchant.set(mId, flight);
    return flight;
  }

  /**
   * Resolves a merchant's REAL GPS coordinates via `fn_get_public_merchant` RPC first
   * (with 2-minute memory cache + local fallback) so Home, Shop, Cart, Checkout, and OrderService
   * ALWAYS calculate the exact same distance & delivery fee without touching private bank columns.
   */
  static async getMerchantCoordinates(merchantId: number): Promise<{ lat: number; lng: number }> {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) {
      return { ...LAUNCH_HUB_COORDINATES.siThat };
    }

    const cached = this.coordsCache.get(mId);
    if (cached && Date.now() - cached.fetchedAt < 120_000) {
      return { lat: cached.lat, lng: cached.lng };
    }

    const publicRow = await this.getPublicMerchant(mId);
    if (publicRow) {
      const mLat = Number(publicRow.lat);
      const mLng = Number(publicRow.lng);
      if (Number.isFinite(mLat) && Number.isFinite(mLng) && mLat !== 0 && mLng !== 0) {
        this.primeMerchantCoordinatesCache(mId, mLat, mLng);
        return { lat: mLat, lng: mLng };
      }
    }

    try {
      const cachedProf = await AsyncStorage.getItem(`dumri_merchant_profile_${mId}`);
      if (cachedProf) {
        const p = JSON.parse(cachedProf);
        const mLat = Number(p?.lat);
        const mLng = Number(p?.lng);
        if (Number.isFinite(mLat) && Number.isFinite(mLng) && mLat !== 0 && mLng !== 0) {
          this.primeMerchantCoordinatesCache(mId, mLat, mLng);
          return { lat: mLat, lng: mLng };
        }
      }
    } catch {}

    try {
      const rawPending = await AsyncStorage.getItem('dumri_pending_merchants');
      if (rawPending) {
        const list = JSON.parse(rawPending);
        if (Array.isArray(list)) {
          const match = list.find((item: any) => Number(item?.user_id) === mId);
          const p = match?.merchant_profile || match;
          const mLat = Number(p?.lat);
          const mLng = Number(p?.lng);
          if (Number.isFinite(mLat) && Number.isFinite(mLng) && mLat !== 0 && mLng !== 0) {
            this.primeMerchantCoordinatesCache(mId, mLat, mLng);
            return { lat: mLat, lng: mLng };
          }
        }
      }
    } catch {}

    return { ...LAUNCH_HUB_COORDINATES.siThat };
  }

  /**
   * Reads a merchant's optional VAT & Tax ID configuration via `fn_get_public_merchant` RPC first
   * (with local cache fallback). Always returns vatEnabled=false for standard non-VAT shops.
   */
  static async getMerchantVatConfig(merchantId: number): Promise<MerchantVatConfig> {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) return { ...DEFAULT_MERCHANT_VAT_CONFIG };

    const publicRow = await this.getPublicMerchant(mId);
    if (publicRow) {
      const rawEnabled = publicRow.vat_enabled ?? publicRow.vat_registered;
      const rawMode = publicRow.vat_mode ?? publicRow.pricing_vat_mode;
      return {
        vatEnabled: Boolean(rawEnabled),
        vatRate:
          publicRow.vat_rate !== undefined && publicRow.vat_rate !== null
            ? sanitizeVatRate(publicRow.vat_rate)
            : 7,
        vatMode: rawMode === 'inclusive' ? 'inclusive' : 'exclusive',
        taxId: String(publicRow.tax_id || ''),
        taxRegisteredName: String(publicRow.tax_registered_name || publicRow.shop_name || ''),
        taxBranchCode: String(publicRow.tax_branch_code || 'สำนักงานใหญ่'),
      };
    }

    try {
      const cached = await AsyncStorage.getItem(`dumri_merchant_profile_${mId}`);
      if (cached) {
        const p = JSON.parse(cached) as MerchantProfile;
        return {
          vatEnabled: Boolean(p.vat_enabled),
          vatRate: p.vat_rate !== undefined && p.vat_rate !== null ? sanitizeVatRate(p.vat_rate) : 7,
          vatMode: p.vat_mode === 'inclusive' ? 'inclusive' : 'exclusive',
          taxId: String(p.tax_id || ''),
          taxRegisteredName: String(p.tax_registered_name || p.shop_name || ''),
          taxBranchCode: String(p.tax_branch_code || 'สำนักงานใหญ่'),
        };
      }
    } catch {}

    return { ...DEFAULT_MERCHANT_VAT_CONFIG };
  }

  /**
   * Get full merchant profile (owner/admin direct query -> public RPC fallback -> local cache -> clean empty state)
   */
  static async getMerchantProfile(merchantId: number): Promise<MerchantProfileResult> {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) {
      return {
        profile: this.createEmptyProfile(0),
        ownerName: '',
        phone: '',
        email: '',
        avatarUrl: null,
      };
    }

    const cached = this.merchantProfileCache.get(mId);
    if (cached && Date.now() - cached.fetchedAt < this.MERCHANT_PROFILE_CACHE_TTL_MS) {
      return cached.data;
    }

    const inFlight = this.inFlightMerchantProfile.get(mId);
    if (inFlight) {
      return inFlight;
    }

    const startEpoch = this.merchantProfileEpoch.get(mId) || 0;
    const flight = this.fetchMerchantProfileInternal(mId, startEpoch).finally(() => {
      if (this.inFlightMerchantProfile.get(mId) === flight) {
        this.inFlightMerchantProfile.delete(mId);
      }
    });
    this.inFlightMerchantProfile.set(mId, flight);
    return flight;
  }

  private static async fetchMerchantProfileInternal(
    mId: number,
    startEpoch: number
  ): Promise<MerchantProfileResult> {
    // 1. Online-first: Try owner/admin direct SELECT on merchant_profiles + users in parallel
    try {
      const [mRes, uRes] = await Promise.all([
        supabase
          .from('merchant_profiles')
          .select('*')
          .eq('user_id', mId)
          .maybeSingle(),
        supabase
          .from('users')
          .select('full_name, phone, email, avatar_url')
          .eq('id', mId)
          .maybeSingle(),
      ]);

      const mData = mRes.data;
      const uData = uRes.data;

      if (mData) {
        const effectiveIsOpen = Boolean(mData.is_open);
        try {
          if (typeof window !== 'undefined' && window?.localStorage) {
            window.localStorage.setItem(
              `dumri_merchant_is_open_${mId}`,
              effectiveIsOpen ? 'true' : 'false'
            );
          }
        } catch {}

        const profile: MerchantProfile = {
          user_id: Number(mData.user_id) || mId,
          shop_name: mData.shop_name || '',
          shop_slug: mData.shop_slug || '',
          category: mData.category || null,
          description: mData.description || null,
          phone: mData.phone || uData?.phone || '',
          address_text: mData.address_text || '',
          lat: Number.isFinite(Number(mData.lat)) ? Number(mData.lat) : 0,
          lng: Number.isFinite(Number(mData.lng)) ? Number(mData.lng) : 0,
          zone_id: mData.zone_id ?? null,
          gp_tier_id: mData.gp_tier_id ?? null,
          cover_url: sanitizeRemoteImageUrl(mData.cover_url),
          banner_url:
            sanitizeRemoteImageUrl(mData.storefront_image_url) ||
            sanitizeRemoteImageUrl(mData.banner_url),
          is_open: effectiveIsOpen,
          is_verified: Boolean(mData.is_verified),
          prep_time_min: clampMerchantPrepMinutes(mData.prep_time_min),
          rating_avg: Number(mData.rating_avg ?? 0),
          rating_count: Number(mData.rating_count ?? 0),
          bank_name: mData.bank_name || null,
          bank_account: mData.bank_account || null,
          bank_account_name: mData.bank_account_name || uData?.full_name || null,
          business_type: mData.business_type === 'laundry' ? 'laundry' : 'food',
          storefront_image_url: sanitizeRemoteImageUrl(mData.storefront_image_url),
          vat_enabled: Boolean(mData.vat_enabled),
          vat_rate: mData.vat_rate !== undefined && mData.vat_rate !== null ? Number(mData.vat_rate) : 7,
          vat_mode: mData.vat_mode === 'inclusive' ? 'inclusive' : 'exclusive',
          tax_id: mData.tax_id || null,
          tax_registered_name: mData.tax_registered_name || null,
          tax_branch_code: mData.tax_branch_code || 'สำนักงานใหญ่',
          report_email: mData.report_email || uData?.email || null,
          daily_email_enabled: mData.daily_email_enabled ?? true,
        };

        const result: MerchantProfileResult = {
          profile,
          ownerName: uData?.full_name || '',
          phone: uData?.phone || mData.phone || '',
          email: uData?.email || '',
          avatarUrl: uData?.avatar_url || null,
        };

        if ((this.merchantProfileEpoch.get(mId) || 0) === startEpoch) {
          this.merchantProfileCache.set(mId, { data: result, fetchedAt: Date.now() });
        }
        AsyncStorage.setItem(`dumri_merchant_profile_${mId}`, JSON.stringify(profile)).catch(() => {});
        AsyncStorage.setItem(
          `dumri_merchant_user_${mId}`,
          JSON.stringify({
            full_name: result.ownerName,
            phone: result.phone,
            email: result.email,
            avatar_url: result.avatarUrl,
          })
        ).catch(() => {});

        return result;
      }
    } catch (e) {
      console.warn('Supabase merchant_profiles fetch note:', e);
    }

    // 2. Customer-safe public RPC fallback (`fn_get_public_merchant`, zero private bank columns)
    const publicRow = await this.getPublicMerchant(mId);
    if (publicRow) {
      const profile: MerchantProfile = {
        ...this.createEmptyProfile(mId),
        user_id: Number(publicRow.user_id) || mId,
        shop_name: publicRow.shop_name || '',
        shop_slug: publicRow.shop_slug || '',
        category: publicRow.category || null,
        description: publicRow.description || null,
        phone: publicRow.phone || '',
        address_text: publicRow.address_text || '',
        lat: Number.isFinite(Number(publicRow.lat)) ? Number(publicRow.lat) : 0,
        lng: Number.isFinite(Number(publicRow.lng)) ? Number(publicRow.lng) : 0,
        zone_id: publicRow.zone_id ?? null,
        cover_url: sanitizeRemoteImageUrl(publicRow.cover_url),
        business_type: publicRow.business_type === 'laundry' ? 'laundry' : 'food',
        banner_url:
          sanitizeRemoteImageUrl(publicRow.storefront_image_url) ||
          sanitizeRemoteImageUrl(publicRow.cover_url),
        storefront_image_url: sanitizeRemoteImageUrl(publicRow.storefront_image_url),
        is_open: Boolean(publicRow.is_open),
        is_verified: Boolean(publicRow.is_verified),
        prep_time_min: clampMerchantPrepMinutes(publicRow.prep_time_min),
        rating_avg: Number(publicRow.rating_avg ?? 0),
        rating_count: Number(publicRow.rating_count ?? publicRow.review_count ?? 0),
        vat_enabled: Boolean(publicRow.vat_enabled ?? publicRow.vat_registered),
        vat_rate:
          publicRow.vat_rate !== undefined && publicRow.vat_rate !== null
            ? Number(publicRow.vat_rate)
            : 7,
        vat_mode:
          (publicRow.vat_mode ?? publicRow.pricing_vat_mode) === 'inclusive'
            ? 'inclusive'
            : 'exclusive',
        tax_id: publicRow.tax_id || null,
        tax_registered_name: publicRow.tax_registered_name || null,
        tax_branch_code: publicRow.tax_branch_code || 'สำนักงานใหญ่',
      };
      const result: MerchantProfileResult = {
        profile,
        ownerName: '',
        phone: publicRow.phone || '',
        email: '',
        avatarUrl: null,
      };
      if ((this.merchantProfileEpoch.get(mId) || 0) === startEpoch) {
        this.merchantProfileCache.set(mId, { data: result, fetchedAt: Date.now() });
      }
      return result;
    }

    // 3. Offline local AsyncStorage fallback (zero mock defaults)
    try {
      const cached = await AsyncStorage.getItem(`dumri_merchant_profile_${mId}`);
      const cachedUser = await AsyncStorage.getItem(`dumri_merchant_user_${mId}`);

      if (cached) {
        const parsedProfile = JSON.parse(cached) as MerchantProfile;
        const parsedUser = cachedUser ? JSON.parse(cachedUser) : null;

        return {
          profile: {
            ...this.createEmptyProfile(mId),
            ...parsedProfile,
            user_id: mId,
          },
          ownerName: parsedUser?.full_name || '',
          phone: parsedUser?.phone || parsedProfile.phone || '',
          email: parsedUser?.email || '',
          avatarUrl: parsedUser?.avatar_url || null,
        };
      }
    } catch (e) {
      console.warn('Cache read error:', e);
    }

    // 4. Clean empty state when no record exists
    return {
      profile: this.createEmptyProfile(mId),
      ownerName: '',
      phone: '',
      email: '',
      avatarUrl: null,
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

    const resolveSafeMediaField = (
      nextVal: string | null | undefined,
      currentVal: string | null | undefined,
      fieldName: string
    ): string | null => {
      if (nextVal === undefined) return sanitizeRemoteImageUrl(currentVal);
      if (nextVal === null || String(nextVal).trim() === '') return null;
      const sanitized = sanitizeRemoteImageUrl(nextVal);
      if (!sanitized) {
        console.warn(`Blocked ephemeral local image URI for ${fieldName}`);
        return sanitizeRemoteImageUrl(currentVal);
      }
      return sanitized;
    };

    const safeStorefrontUrl = resolveSafeMediaField(
      input.storefrontImageUrl !== undefined ? input.storefrontImageUrl : input.bannerUrl,
      profile.storefront_image_url ?? profile.banner_url,
      'storefront_image_url'
    );

    const updatedProfile: MerchantProfile = {
      ...profile,
      shop_name: input.shopName !== undefined ? input.shopName.trim() : profile.shop_name,
      category: input.category !== undefined ? input.category : profile.category,
      description: input.description !== undefined ? input.description.trim() : profile.description,
      prep_time_min:
        input.prepTimeMin !== undefined
          ? clampMerchantPrepMinutes(input.prepTimeMin)
          : clampMerchantPrepMinutes(profile.prep_time_min),
      address_text:
        !profile.is_verified && input.addressText !== undefined
          ? input.addressText.trim()
          : profile.address_text,
      lat: !profile.is_verified && input.lat !== undefined ? input.lat : profile.lat,
      lng: !profile.is_verified && input.lng !== undefined ? input.lng : profile.lng,
      cover_url: resolveSafeMediaField(input.coverUrl, profile.cover_url, 'cover_url'),
      banner_url: safeStorefrontUrl,
      storefront_image_url: safeStorefrontUrl,
      is_open: input.isOpen !== undefined ? input.isOpen : profile.is_open,
      vat_enabled: input.vatEnabled !== undefined ? Boolean(input.vatEnabled) : Boolean(profile.vat_enabled),
      vat_rate:
        input.vatRate !== undefined
          ? sanitizeVatRate(input.vatRate)
          : profile.vat_rate ?? 7,
      vat_mode:
        input.vatMode !== undefined
          ? input.vatMode
          : profile.vat_mode === 'inclusive'
          ? 'inclusive'
          : 'exclusive',
      tax_id:
        input.taxId !== undefined
          ? (input.taxId || '').replace(/[^0-9]/g, '') || null
          : profile.tax_id || null,
      tax_registered_name:
        input.taxRegisteredName !== undefined
          ? (input.taxRegisteredName || '').trim() || null
          : profile.tax_registered_name || null,
      tax_branch_code:
        input.taxBranchCode !== undefined
          ? (input.taxBranchCode || '').trim() || 'สำนักงานใหญ่'
          : profile.tax_branch_code || 'สำนักงานใหญ่',
      report_email:
        input.reportEmail !== undefined
          ? (input.reportEmail || '').trim().toLowerCase() || null
          : profile.report_email || null,
      daily_email_enabled:
        input.dailyEmailEnabled !== undefined
          ? Boolean(input.dailyEmailEnabled)
          : profile.daily_email_enabled ?? true,
    };

    const updatedUser = {
      full_name: ownerName,
      phone,
      email,
      avatar_url: resolveSafeMediaField(input.avatarUrl, avatarUrl, 'avatar_url'),
    };

    // Save to AsyncStorage
    await AsyncStorage.setItem(`dumri_merchant_profile_${merchantId}`, JSON.stringify(updatedProfile));
    await AsyncStorage.setItem(`dumri_merchant_user_${merchantId}`, JSON.stringify(updatedUser));

    // Try sync with Supabase (prefer direct UPDATE on existing row; fall back to UPSERT only if missing)
    try {
      const dbPayload: Record<string, any> = {
        shop_name: updatedProfile.shop_name,
        category: updatedProfile.category,
        description: updatedProfile.description,
        prep_time_min: updatedProfile.prep_time_min,
        ...(!profile.is_verified
          ? {
              address_text: updatedProfile.address_text,
              lat: updatedProfile.lat,
              lng: updatedProfile.lng,
            }
          : {}),
        cover_url: updatedProfile.cover_url,
        storefront_image_url: updatedProfile.storefront_image_url ?? null,
        is_open: updatedProfile.is_open,
        vat_enabled: updatedProfile.vat_enabled ?? false,
        vat_rate: updatedProfile.vat_rate ?? 7,
        vat_mode: updatedProfile.vat_mode ?? 'exclusive',
        tax_id: updatedProfile.tax_id ?? null,
        tax_registered_name: updatedProfile.tax_registered_name ?? null,
        tax_branch_code: updatedProfile.tax_branch_code ?? 'สำนักงานใหญ่',
        report_email: updatedProfile.report_email ?? null,
        daily_email_enabled: updatedProfile.daily_email_enabled ?? true,
      };

      const { data: updatedRows, error: updErr } = await supabase
        .from('merchant_profiles')
        .update(dbPayload)
        .eq('user_id', merchantId)
        .select('user_id');

      if (updErr) {
        console.warn('Direct update merchant_profiles error:', updErr.message);
      } else if (!updatedRows || updatedRows.length === 0) {
        const { error: upsErr } = await supabase.from('merchant_profiles').upsert({
          user_id: merchantId,
          ...dbPayload,
        });
        if (upsErr) {
          console.warn('Direct upsert merchant_profiles error:', upsErr.message);
        }
      }

      if (input.avatarUrl !== undefined) {
        const { error: userErr } = await supabase
          .from('users')
          .update({ avatar_url: input.avatarUrl })
          .eq('id', merchantId);
        if (userErr) {
          console.warn('Direct update users.avatar_url error:', userErr.message);
        }
      }
    } catch (e) {
      console.warn('Direct update Supabase note:', e);
    }

    this.invalidateMerchantCaches(merchantId);
    return updatedProfile;
  }

  private static async primeChangeRequestKycPhotos(rows: ReadonlyArray<any>): Promise<void> {
    const batchItems: Array<{ raw: string; expectedOwnerUserId: number | null }> = [];
    for (const row of rows) {
      const rd =
        row?.requested_data && typeof row.requested_data === 'object' ? row.requested_data : {};
      if (rd.supporting_photo_url) {
        batchItems.push({
          raw: String(rd.supporting_photo_url),
          expectedOwnerUserId: Number(row?.partner_user_id || 0) || null,
        });
      }
    }
    if (batchItems.length === 0) return;
    try {
      await StorageUploadService.primeBatchSignedUrls('kyc-documents', batchItems, 3600);
    } catch {}
  }

  private static async mapDbChangeRow(
    row: any,
    options?: { signPhotos?: boolean }
  ): Promise<MerchantProfileChangeRequest> {
    const signPhotos = options?.signPhotos !== false;
    const cd = row?.current_data && typeof row.current_data === 'object' ? row.current_data : {};
    const rd = row?.requested_data && typeof row.requested_data === 'object' ? row.requested_data : {};
    const partnerOwnerId = Number(row?.partner_user_id || 0) || null;
    let resolvedSupportUrl: string | null = null;
    if (signPhotos && rd.supporting_photo_url) {
      const signed = await StorageUploadService.resolveKycPhotoUrl(
        String(rd.supporting_photo_url),
        3600,
        partnerOwnerId
      );
      resolvedSupportUrl = signed || null;
    }
    const resolvedStorefrontUrl: string | null = sanitizeRemoteImageUrl(rd.storefront_photo_url) || null;
    const status =
      row?.status === 'approved' || row?.status === 'rejected' ? row.status : 'pending';
    return {
      id: String(row?.id || ''),
      merchant_id: Number(row?.partner_user_id || 0),
      shop_name: String(
        row?.display_name || rd.shop_name || cd.shop_name || `ร้านค้า #${row?.partner_user_id || ''}`
      ),
      zone_id: row?.zone_id ?? null,
      address_text: rd.address_text || cd.address_text || null,
      current_data: {
        owner_name: String(cd.owner_name || ''),
        phone: String(cd.phone || ''),
        bank_name: String(cd.bank_name || ''),
        bank_account: String(cd.bank_account || ''),
        bank_account_name: String(cd.bank_account_name || cd.owner_name || ''),
        address_text: String(cd.address_text || ''),
        lat: Number(cd.lat || 0),
        lng: Number(cd.lng || 0),
      },
      requested_data: {
        owner_name: String(rd.owner_name || ''),
        phone: String(rd.phone || ''),
        bank_name: String(rd.bank_name || ''),
        bank_account: String(rd.bank_account || ''),
        bank_account_name: String(rd.bank_account_name || rd.owner_name || ''),
        address_text: rd.address_text ? String(rd.address_text) : undefined,
        lat: rd.lat !== undefined ? Number(rd.lat) : undefined,
        lng: rd.lng !== undefined ? Number(rd.lng) : undefined,
        location_landmark: rd.location_landmark ? String(rd.location_landmark) : undefined,
        reason: rd.reason ? String(rd.reason) : undefined,
        supporting_photo_url: resolvedSupportUrl,
        storefront_photo_url: resolvedStorefrontUrl,
      },
      status,
      rejection_reason: row?.rejection_reason ? String(row.rejection_reason) : undefined,
      created_at: String(row?.created_at || new Date().toISOString()),
      reviewed_at: row?.reviewed_at ? String(row.reviewed_at) : undefined,
      reviewed_by: row?.reviewed_by_name
        ? String(row.reviewed_by_name)
        : row?.reviewed_by
        ? `Admin #${row.reviewed_by}`
        : undefined,
    };
  }

  /**
   * Submit sensitive profile update request requiring Admin approval
   * (เบอร์โทร, บัญชีธนาคาร, ชื่อเจ้าของร้าน, ที่อยู่/พิกัดร้าน)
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

    const cleanAddressText = input.addressText !== undefined ? input.addressText.trim() : (profile.address_text || '');
    const cleanLat = input.lat !== undefined ? input.lat : (profile.lat || 0);
    const cleanLng = input.lng !== undefined ? input.lng : (profile.lng || 0);
    const cleanLandmark = input.locationLandmark?.trim();

    // Detect changed sensitive fields
    const changedFields: string[] = [];
    if (cleanOwnerName !== ownerName) changedFields.push('ชื่อเจ้าของร้าน');
    if (cleanPhone !== phone) changedFields.push('เบอร์โทรศัพท์');
    if (
      cleanBankName !== (profile.bank_name || '') ||
      cleanBankAccount !== (profile.bank_account || '') ||
      cleanAccountName !== (profile.bank_account_name || ownerName)
    ) {
      changedFields.push('ข้อมูลบัญชีธนาคาร');
    }
    if (cleanAddressText !== (profile.address_text || '')) {
      changedFields.push('ที่อยู่ร้านค้า');
    }
    if (Math.abs(cleanLat - (profile.lat || 0)) > 0.0001 || Math.abs(cleanLng - (profile.lng || 0)) > 0.0001) {
      changedFields.push('ตำแหน่งปักหมุดร้านค้า (GPS)');
    }
    if (input.supportingPhotoUri) {
      changedFields.push('หลักฐานหน้าสมุดบัญชี / เอกสาร');
    }
    if (input.storefrontPhotoUri) {
      changedFields.push('รูปถ่ายหน้าร้านประกอบตำแหน่งใหม่');
    }

    if (changedFields.length === 0) {
      throw new Error('ไม่พบการเปลี่ยนแปลงในข้อมูลสำคัญ (เบอร์โทร, บัญชีธนาคาร, ชื่อเจ้าของ, หรือที่อยู่และตำแหน่งปักหมุดร้านค้า)');
    }

    const { data: sessData } = await supabase.auth.getSession();
    const hasLiveSession = Boolean(
      sessData?.session?.user &&
        sessData.session.access_token &&
        !sessData.session.access_token.startsWith('token-')
    );

    let persistedSupportPhotoPath: string | null = null;
    if (input.supportingPhotoUri) {
      const existingPath = isExistingOwnKycStoragePath(input.supportingPhotoUri, merchantId)
        ? input.supportingPhotoUri.trim()
        : extractOwnKycStoragePath(input.supportingPhotoUri, merchantId);
      if (existingPath) {
        persistedSupportPhotoPath = existingPath;
      } else if (hasLiveSession && !/^https?:\/\//i.test(input.supportingPhotoUri)) {
        const uploaded = await StorageUploadService.uploadKycDocument(
          merchantId,
          'merchant_bank_kyc',
          input.supportingPhotoUri
        );
        persistedSupportPhotoPath = uploaded.path;
      } else if (!/^https?:\/\//i.test(input.supportingPhotoUri)) {
        persistedSupportPhotoPath = input.supportingPhotoUri;
      } else {
        throw new Error('กรุณาเลือกรูปถ่ายหลักฐานจากเครื่องของคุณเพื่ออัปโหลดเข้าสู่ระบบ');
      }
    }

    let persistedStorefrontPhotoUrl: string | null = null;
    if (input.storefrontPhotoUri) {
      const safeRemote = sanitizeRemoteImageUrl(input.storefrontPhotoUri);
      if (safeRemote && /^https?:\/\//i.test(input.storefrontPhotoUri)) {
        persistedStorefrontPhotoUrl = safeRemote;
      } else if (hasLiveSession && !/^https?:\/\//i.test(input.storefrontPhotoUri)) {
        const up = await StorageUploadService.uploadMerchantMedia(
          merchantId,
          'storefront',
          input.storefrontPhotoUri
        );
        persistedStorefrontPhotoUrl = up.url;
      } else if (!/^https?:\/\//i.test(input.storefrontPhotoUri)) {
        persistedStorefrontPhotoUrl = input.storefrontPhotoUri;
      }
    }

    const currentData = {
      owner_name: ownerName,
      phone,
      bank_name: profile.bank_name || '',
      bank_account: profile.bank_account || '',
      bank_account_name: profile.bank_account_name || ownerName,
      address_text: profile.address_text || '',
      lat: profile.lat || 0,
      lng: profile.lng || 0,
    };

    const requestedData = {
      owner_name: cleanOwnerName,
      phone: cleanPhone,
      bank_name: cleanBankName,
      bank_account: cleanBankAccount,
      bank_account_name: cleanAccountName,
      address_text: cleanAddressText,
      lat: cleanLat,
      lng: cleanLng,
      location_landmark: cleanLandmark,
      reason: input.reason?.trim() || 'ขอแก้ไขข้อมูลสำคัญ / ที่อยู่และหมุดร้านค้า / บัญชีธนาคารเพื่อความถูกต้อง',
      supporting_photo_url: persistedSupportPhotoPath,
      storefront_photo_url: persistedStorefrontPhotoUrl,
    };

    if (hasLiveSession) {
      const { data: rpcRow, error: rpcErr } = await supabase.rpc(
        'fn_partner_submit_profile_change_request',
        {
          p_partner_role: 'merchant',
          p_current_data: currentData,
          p_requested_data: requestedData,
          p_changed_fields: changedFields,
        }
      );
      if (rpcErr) {
        throw new Error(rpcErr.message || 'ไม่สามารถส่งคำขอแก้ไขข้อมูลสำคัญได้');
      }
      const mapped = await this.mapDbChangeRow(rpcRow);
      const localList = await this.getLocalChangeRequests();
      const filtered = localList.filter(
        (r) => !(r.merchant_id === merchantId && r.status === 'pending') && r.id !== mapped.id
      );
      filtered.unshift(mapped);
      await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS, JSON.stringify(filtered)).catch(() => {});
      this.invalidateMerchantCaches(merchantId);
      return mapped;
    }

    const nowIso = new Date().toISOString();
    const requestId = `chg_${Date.now()}_${merchantId}`;

    const request: MerchantProfileChangeRequest = {
      id: requestId,
      merchant_id: merchantId,
      shop_name: profile.shop_name,
      zone_id: profile.zone_id ?? null,
      address_text: profile.address_text ?? null,
      current_data: currentData,
      requested_data: requestedData,
      status: 'pending',
      created_at: nowIso,
    };

    const allRequests = await this.getLocalChangeRequests();
    const filtered = allRequests.filter(
      (r) => !(r.merchant_id === merchantId && r.status === 'pending')
    );
    filtered.unshift(request);
    await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS, JSON.stringify(filtered));

    await AdminNotificationService.notifyMerchantChangeRequest({
      requestId,
      merchantId,
      shopName: profile.shop_name,
      ownerName: cleanOwnerName,
      phone: cleanPhone,
      bankName: cleanBankName,
      bankAccount: cleanBankAccount,
      changedFields,
      zoneId: profile.zone_id ?? null,
      addressText: profile.address_text ?? null,
      lat: profile.lat ?? null,
      lng: profile.lng ?? null,
    });

    this.invalidateMerchantCaches(merchantId);
    return request;
  }

  /**
   * List authenticated merchant's own change requests from Supabase DB first
   */
  static async getMyChangeRequests(
    merchantId: number,
    options?: { signPhotos?: boolean; limit?: number }
  ): Promise<MerchantProfileChangeRequest[]> {
    const mId = Number(merchantId);
    const signPhotos = options?.signPhotos !== false;
    const limit = Math.max(1, Math.min(100, Number(options?.limit ?? 20)));
    const cacheKey = `${mId}:${signPhotos ? '1' : '0'}:${limit}`;
    const cached = this.myChangeRequestsCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 5_000) {
      return cached.items;
    }
    const inFlight = this.inFlightMyChangeRequests.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }
    const startEpoch = this.changeRequestsEpoch;
    const flight = (async () => {
      try {
        const { data: sessData } = await supabase.auth.getSession();
        if (sessData?.session?.user) {
          const { data, error } = await supabase.rpc('fn_partner_list_my_change_requests', {
            p_limit: limit,
          });
          if (!error && Array.isArray(data)) {
            const merchantRows = data
              .filter((r: any) => !r?.partner_role || r.partner_role === 'merchant')
              .slice(0, limit);
            if (signPhotos) {
              await this.primeChangeRequestKycPhotos(merchantRows);
            }
            const mapped = await Promise.all(
              merchantRows.map((r: any) => this.mapDbChangeRow(r, { signPhotos }))
            );
            if (this.changeRequestsEpoch === startEpoch) {
              this.myChangeRequestsCache.set(cacheKey, { items: mapped, fetchedAt: Date.now() });
            }
            return mapped;
          }
        }
      } catch {}
      const local = await this.getLocalChangeRequests();
      const filtered = local.filter((r) => Number(r.merchant_id) === mId).slice(0, limit);
      if (this.changeRequestsEpoch === startEpoch) {
        this.myChangeRequestsCache.set(cacheKey, { items: filtered, fetchedAt: Date.now() });
      }
      return filtered;
    })().finally(() => {
      if (this.inFlightMyChangeRequests.get(cacheKey) === flight) {
        this.inFlightMyChangeRequests.delete(cacheKey);
      }
    });
    this.inFlightMyChangeRequests.set(cacheKey, flight);
    return flight;
  }

  /**
   * Get active pending change request for a specific merchant
   */
  static async getActiveChangeRequest(
    merchantId: number
  ): Promise<MerchantProfileChangeRequest | null> {
    const list = await this.getMyChangeRequests(merchantId);
    return list.find((r) => r.status === 'pending') || null;
  }

  /**
   * Get latest change request (pending, approved, or rejected) for display
   */
  static async getLatestChangeRequest(
    merchantId: number
  ): Promise<MerchantProfileChangeRequest | null> {
    const list = await this.getMyChangeRequests(merchantId, { signPhotos: false, limit: 5 });
    return list[0] || null;
  }

  /**
   * Get all pending change requests for Admin review (cross-device Supabase DB-first)
   */
  static async getPendingChangeRequests(
    options?: { signPhotos?: boolean; limit?: number }
  ): Promise<MerchantProfileChangeRequest[]> {
    const signPhotos = options?.signPhotos !== false;
    const limit = Math.max(1, Math.min(200, Number(options?.limit ?? 100)));
    try {
      const { data: sessData } = await supabase.auth.getSession();
      if (sessData?.session?.user) {
        const { data, error } = await supabase.rpc('fn_admin_list_partner_change_requests', {
          p_partner_role: 'merchant',
          p_status: 'pending',
          p_limit: limit,
        });
        if (!error && Array.isArray(data)) {
          if (signPhotos) {
            await this.primeChangeRequestKycPhotos(data);
          }
          const mapped = await Promise.all(
            data.map((r: any) => this.mapDbChangeRow(r, { signPhotos }))
          );
          if (signPhotos && limit >= 100) {
            AsyncStorage.setItem(
              STORAGE_KEY_MERCHANT_CHANGE_REQUESTS,
              JSON.stringify(mapped)
            ).catch(() => {});
          }
          return mapped;
        }
      }
    } catch {}
    const list = await this.getLocalChangeRequests();
    return list.filter((r) => r.status === 'pending').slice(0, limit);
  }

  private static async getLocalChangeRequests(): Promise<MerchantProfileChangeRequest[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Get all change requests (internal/admin helper)
   */
  static async getAllChangeRequests(): Promise<MerchantProfileChangeRequest[]> {
    try {
      const { data: sessData } = await supabase.auth.getSession();
      if (sessData?.session?.user) {
        const { data, error } = await supabase.rpc('fn_admin_list_partner_change_requests', {
          p_partner_role: 'merchant',
          p_status: 'all',
          p_limit: 100,
        });
        if (!error && Array.isArray(data)) {
          await this.primeChangeRequestKycPhotos(data);
          return Promise.all(data.map((r: any) => this.mapDbChangeRow(r)));
        }
      }
    } catch {}
    return this.getLocalChangeRequests();
  }

  /**
   * Admin approves sensitive profile update request
   */
  static async approveChangeRequest(requestId: string, adminId?: number): Promise<void> {
    const trimmedId = String(requestId || '').trim();
    const { data: sessData } = await supabase.auth.getSession();
    if (sessData?.session?.user && /^\d+$/.test(trimmedId)) {
      const { error: rpcErr } = await supabase.rpc('fn_admin_resolve_partner_change_request', {
        p_request_id: Number(trimmedId),
        p_approve: true,
        p_reject_reason: null,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message || 'ไม่สามารถอนุมัติคำขอแก้ไขข้อมูลร้านค้าได้');
      }
      this.clearMemoryCache();
      const localList = await this.getLocalChangeRequests();
      const updatedLocal = localList.map((r) =>
        r.id === trimmedId
          ? {
              ...r,
              status: 'approved' as const,
              reviewed_at: new Date().toISOString(),
              reviewed_by: adminId ? `Admin #${adminId}` : 'Admin',
            }
          : r
      );
      await AsyncStorage.setItem(
        STORAGE_KEY_MERCHANT_CHANGE_REQUESTS,
        JSON.stringify(updatedLocal)
      ).catch(() => {});
      return;
    }

    this.clearMemoryCache();
    const allRequests = await this.getLocalChangeRequests();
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
  }

  /**
   * Admin rejects sensitive profile update request
   */
  static async rejectChangeRequest(
    requestId: string,
    rejectionReason: string,
    adminId?: number
  ): Promise<void> {
    const cleanReason =
      (rejectionReason || '').trim() || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารไม่ชัดเจน';
    const trimmedId = String(requestId || '').trim();
    const { data: sessData } = await supabase.auth.getSession();
    if (sessData?.session?.user && /^\d+$/.test(trimmedId)) {
      const { error: rpcErr } = await supabase.rpc('fn_admin_resolve_partner_change_request', {
        p_request_id: Number(trimmedId),
        p_approve: false,
        p_reject_reason: cleanReason,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message || 'ไม่สามารถปฏิเสธคำขอแก้ไขข้อมูลร้านค้าได้');
      }
      this.invalidateMyChangeRequests();
      const localList = await this.getLocalChangeRequests();
      const updatedLocal = localList.map((r) =>
        r.id === trimmedId
          ? {
              ...r,
              status: 'rejected' as const,
              rejection_reason: cleanReason,
              reviewed_at: new Date().toISOString(),
              reviewed_by: adminId ? `Admin #${adminId}` : 'Admin',
            }
          : r
      );
      await AsyncStorage.setItem(
        STORAGE_KEY_MERCHANT_CHANGE_REQUESTS,
        JSON.stringify(updatedLocal)
      ).catch(() => {});
      return;
    }

    this.clearMemoryCache();
    const allRequests = await this.getLocalChangeRequests();
    const req = allRequests.find((r) => r.id === requestId);

    if (!req) {
      throw new Error('ไม่พบคำขอแก้ไขข้อมูลนี้');
    }
    if (req.status !== 'pending') {
      throw new Error('คำขอนี้ได้รับการดำเนินการไปแล้ว');
    }

    const nowIso = new Date().toISOString();
    req.status = 'rejected';
    req.rejection_reason = cleanReason;
    req.reviewed_at = nowIso;
    req.reviewed_by = adminId ? `Admin #${adminId}` : 'ผู้ดูแลระบบ ดำริ (Admin)';

    await AsyncStorage.setItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS, JSON.stringify(allRequests));
  }

  /**
   * Read list of permanently deleted merchant IDs (to prevent stale local caches from resurrecting them)
   */
  static async getDeletedMerchantIds(): Promise<number[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_DELETED_MERCHANT_IDS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isFinite(n)) : [];
    } catch {
      return [];
    }
  }

  /**
   * Permanently delete a merchant store from the system (Supabase Cloud + all local caches)
   * Blocks safely if active in-flight customer orders exist.
   */
  static async deleteMerchantStore(
    merchantId: number,
    options?: { shopName?: string; reason?: string }
  ): Promise<{ ok: boolean; mode: string; deletedFromCloud: boolean }> {
    const anonKey =
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
      'sb_publishable_SgkI9eW5A5VxcR4BrG9Wwg_oCaccrNi';
    let authHeader = `Bearer ${anonKey}`;
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        authHeader = `Bearer ${data.session.access_token}`;
      }
    } catch {}

    // 1. Delete permanently on Supabase Cloud via Service Role Edge Function (dumri-account-wallet)
    const walletEdgeUrl = `${(
      process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://yenzejmpdxbocgqpvogu.supabase.co'
    ).replace(/\/+$/, '')}/functions/v1/dumri-account-wallet`;
    let deletedFromCloud = false;
    let mode = 'local_deleted';
    try {
      const resp = await fetch(walletEdgeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
          Authorization: authHeader,
        },
        body: JSON.stringify({
          action: 'delete_merchant_store',
          merchantId,
          shopName: options?.shopName || '',
          reason: options?.reason || '',
        }),
      });

      const data = await resp.json().catch(() => null);
      if (!resp.ok || data?.ok === false) {
        throw new Error(data?.error || `ไม่สามารถลบร้านค้าบนระบบคลาวด์ได้ (HTTP ${resp.status})`);
      }

      deletedFromCloud = Boolean(data?.deletedFromCloud);
      mode = String(data?.mode || 'hard_deleted');
    } catch (err: any) {
      if (
        err?.message &&
        (err.message.includes('ออเดอร์') ||
          err.message.includes('รหัสร้านค้า') ||
          err.message.includes('HTTP 409'))
      ) {
        throw err;
      }
      const { error: directErr } = await supabase
        .from('merchant_profiles')
        .delete()
        .eq('user_id', merchantId);
      if (!directErr) {
        deletedFromCloud = true;
        mode = 'hard_deleted';
      } else {
        throw new Error(
          err?.message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อลบร้านค้าได้ กรุณาลองใหม่อีกครั้ง'
        );
      }
    }

    // 2. Purge ALL local AsyncStorage & Web localStorage caches for this merchant
    try {
      await AsyncStorage.multiRemove([
        `dumri_merchant_profile_${merchantId}`,
        `dumri_merchant_user_${merchantId}`,
        `dumri_merchant_is_open_${merchantId}`,
        `dumri_merchant_menu_${merchantId}`,
        `dumri_merchant_schedule_${merchantId}`,
        'dumri_merchant_contract',
        'dumri_active_profile',
        'dumri_demo_role',
      ]);

      const rawPending = await AsyncStorage.getItem('dumri_pending_merchants');
      if (rawPending) {
        const list = JSON.parse(rawPending);
        if (Array.isArray(list)) {
          await AsyncStorage.setItem(
            'dumri_pending_merchants',
            JSON.stringify(list.filter((m: any) => Number(m?.user_id) !== merchantId))
          );
        }
      }

      const rawReg = await AsyncStorage.getItem('dumri_registered_users_v1');
      if (rawReg) {
        const list = JSON.parse(rawReg);
        if (Array.isArray(list)) {
          await AsyncStorage.setItem(
            'dumri_registered_users_v1',
            JSON.stringify(list.filter((u: any) => Number(u?.id) !== merchantId))
          );
        }
      }

      const rawChg = await AsyncStorage.getItem(STORAGE_KEY_MERCHANT_CHANGE_REQUESTS);
      if (rawChg) {
        const list = JSON.parse(rawChg);
        if (Array.isArray(list)) {
          await AsyncStorage.setItem(
            STORAGE_KEY_MERCHANT_CHANGE_REQUESTS,
            JSON.stringify(list.filter((r: any) => Number(r?.merchant_id) !== merchantId))
          );
        }
      }

      const prevDeleted = await this.getDeletedMerchantIds();
      if (!prevDeleted.includes(merchantId)) {
        await AsyncStorage.setItem(
          STORAGE_KEY_DELETED_MERCHANT_IDS,
          JSON.stringify([...prevDeleted, merchantId])
        );
      }

      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          window.localStorage.removeItem(`dumri_merchant_is_open_${merchantId}`);
        } catch {}
      }
      this.invalidateMerchantCaches(merchantId);
    } catch (e) {
      console.warn('Local merchant purge warning:', e);
    }

    return { ok: true, mode, deletedFromCloud };
  }
}
