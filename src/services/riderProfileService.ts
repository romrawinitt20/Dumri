import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { RiderProfile, RiderProfileChangeRequest } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';
import { StorageUploadService } from './storageUploadService';
import {
  extractOwnKycStoragePath,
  isExistingOwnKycStoragePath,
} from '../utils/kycStoragePath';

export const STORAGE_KEY_RIDER_CHANGE_REQUESTS = 'dumri_rider_change_requests';

export interface DirectRiderUpdateInput {
  avatarUrl?: string | null;
  vehicleModel?: string | null;
  zone?: string | null;
  isOnline?: boolean;
  reportEmail?: string | null;
  dailyEmailEnabled?: boolean;
}

export interface SensitiveRiderUpdateInput {
  fullName: string;
  phone: string;
  nationalId?: string;
  licenseNo?: string;
  vehiclePlate: string;
  vehicleType: string;
  vehicleModel?: string;
  motorcyclePlate?: string | null;
  motorcycleModel?: string | null;
  motorcycleLicenseNo?: string | null;
  carPlate?: string | null;
  carModel?: string | null;
  carLicenseNo?: string | null;
  bankName: string;
  bankAccount: string;
  bankAccountName?: string;
  reason?: string;
  driverLicensePhotoUri?: string | null;
  vehiclePhotoUri?: string | null;
  supportingPhotoUri?: string | null;
}

type RiderProfileResult = {
  profile: RiderProfile;
  fullName: string;
  phone: string;
  email: string;
  avatarUrl: string | null;
};

export class RiderProfileService {
  private static readonly RIDER_PROFILE_CACHE_TTL_MS = 25_000;
  private static riderProfileCache = new Map<
    number,
    {
      data: RiderProfileResult;
      fetchedAt: number;
    }
  >();
  private static inFlightRiderProfile = new Map<number, Promise<RiderProfileResult>>();
  private static riderProfileEpoch = new Map<number, number>();
  private static myChangeRequestsCache = new Map<
    string,
    { items: RiderProfileChangeRequest[]; fetchedAt: number }
  >();
  private static inFlightMyChangeRequests = new Map<
    string,
    Promise<RiderProfileChangeRequest[]>
  >();
  private static changeRequestsEpoch = 0;

  private static bumpRiderProfileEpoch(riderId: number): number {
    const next = (this.riderProfileEpoch.get(riderId) || 0) + 1;
    this.riderProfileEpoch.set(riderId, next);
    return next;
  }

  private static invalidateRiderCaches(riderId: number): void {
    this.bumpRiderProfileEpoch(riderId);
    this.riderProfileCache.delete(riderId);
    this.inFlightRiderProfile.delete(riderId);
  }

  private static invalidateMyChangeRequests(riderId?: number): void {
    this.changeRequestsEpoch += 1;
    if (riderId === undefined) {
      this.myChangeRequestsCache.clear();
      this.inFlightMyChangeRequests.clear();
      return;
    }
    const prefix = `${riderId}:`;
    for (const key of Array.from(this.myChangeRequestsCache.keys())) {
      if (key.startsWith(prefix)) this.myChangeRequestsCache.delete(key);
    }
    for (const key of Array.from(this.inFlightMyChangeRequests.keys())) {
      if (key.startsWith(prefix)) this.inFlightMyChangeRequests.delete(key);
    }
  }

  static getCachedRiderProfileSync(riderId: number): RiderProfileResult | null {
    const rId = Number(riderId);
    if (!Number.isFinite(rId) || rId <= 0) return null;
    return this.riderProfileCache.get(rId)?.data ?? null;
  }

  static clearMemoryCache(): void {
    for (const id of new Set([
      ...this.riderProfileCache.keys(),
      ...this.inFlightRiderProfile.keys(),
      ...this.riderProfileEpoch.keys(),
    ])) {
      this.bumpRiderProfileEpoch(id);
    }
    this.riderProfileCache.clear();
    this.inFlightRiderProfile.clear();
    this.invalidateMyChangeRequests();
  }
  private static createEmptyProfile(riderId: number): RiderProfile {
    return {
      user_id: Number.isFinite(riderId) && riderId > 0 ? riderId : 0,
      national_id: '',
      license_no: null,
      vehicle_plate: '',
      vehicle_type: '',
      vehicle_model: null,
      active_vehicle_type: 'motorcycle',
      motorcycle_plate: null,
      motorcycle_model: null,
      motorcycle_photo_url: null,
      motorcycle_license_no: null,
      motorcycle_license_photo_url: null,
      car_plate: null,
      car_model: null,
      car_photo_url: null,
      car_license_no: null,
      car_license_photo_url: null,
      passbook_photo_url: null,
      bank_name: null,
      bank_account: null,
      bank_account_name: null,
      zone_id: null,
      zone: null,
      is_online: false,
      is_verified: false,
      rating_avg: 0,
      rating_count: 0,
      completed_jobs: 0,
      total_earned: 0,
      vehicle_photo_url: null,
      driver_license_photo_url: null,
      id_card_photo_url: null,
      report_email: null,
      daily_email_enabled: true,
    };
  }

  /**
   * Get full rider profile (visuals, vehicle info, and sensitive info)
   */
  static async getRiderProfile(riderId: number): Promise<{
    profile: RiderProfile;
    fullName: string;
    phone: string;
    email: string;
    avatarUrl: string | null;
  }> {
    const rId = Number(riderId);
    if (!Number.isFinite(rId) || rId <= 0) {
      return {
        profile: this.createEmptyProfile(0),
        fullName: '',
        phone: '',
        email: '',
        avatarUrl: null,
      };
    }

    const cached = this.riderProfileCache.get(rId);
    if (cached && Date.now() - cached.fetchedAt < this.RIDER_PROFILE_CACHE_TTL_MS) {
      return cached.data;
    }
    const inFlight = this.inFlightRiderProfile.get(rId);
    if (inFlight) {
      return inFlight;
    }

    const startEpoch = this.riderProfileEpoch.get(rId) || 0;
    const flight = this.fetchRiderProfileInternal(rId, startEpoch).finally(() => {
      if (this.inFlightRiderProfile.get(rId) === flight) {
        this.inFlightRiderProfile.delete(rId);
      }
    });
    this.inFlightRiderProfile.set(rId, flight);
    return flight;
  }

  private static async fetchRiderProfileInternal(
    rId: number,
    startEpoch: number
  ): Promise<RiderProfileResult> {
    // 1. Online-first: Fetch authoritative rider profile & user info from Supabase in parallel
    try {
      const [rpRes, uRes] = await Promise.all([
        supabase
          .from('rider_profiles')
          .select('*')
          .eq('user_id', rId)
          .maybeSingle(),
        supabase
          .from('users')
          .select('full_name, phone, email, avatar_url')
          .eq('id', rId)
          .maybeSingle(),
      ]);

      const rpData = rpRes.data;
      const uData = uRes.data;

      if (rpData) {
        const profile: RiderProfile = {
          user_id: Number(rpData.user_id) || rId,
          national_id: rpData.national_id || '',
          license_no: rpData.license_no || null,
          vehicle_plate: rpData.vehicle_plate || '',
          vehicle_type:
            rpData.vehicle_type === 'dual' || (rpData.motorcycle_plate && rpData.car_plate)
              ? 'dual'
              : rpData.vehicle_type || '',
          vehicle_model: rpData.vehicle_model || null,
          active_vehicle_type:
            rpData.active_vehicle_type === 'car' ? 'car' : 'motorcycle',
          motorcycle_plate: rpData.motorcycle_plate || null,
          motorcycle_model: rpData.motorcycle_model || null,
          motorcycle_photo_url: rpData.motorcycle_photo_url || null,
          motorcycle_license_no: rpData.motorcycle_license_no || null,
          motorcycle_license_photo_url: rpData.motorcycle_license_photo_url || null,
          car_plate: rpData.car_plate || null,
          car_model: rpData.car_model || null,
          car_photo_url: rpData.car_photo_url || null,
          car_license_no: rpData.car_license_no || null,
          car_license_photo_url: rpData.car_license_photo_url || null,
          passbook_photo_url: rpData.passbook_photo_url || null,
          bank_name: rpData.bank_name || null,
          bank_account: rpData.bank_account || null,
          bank_account_name: rpData.bank_account_name || uData?.full_name || null,
          zone_id: rpData.zone_id ?? null,
          zone: rpData.zone || null,
          is_online: Boolean(rpData.is_online),
          is_verified: Boolean(rpData.is_verified),
          rating_avg: Number(rpData.rating_avg ?? 0),
          rating_count: Number(rpData.rating_count ?? 0),
          completed_jobs: Number(rpData.completed_jobs ?? 0),
          total_earned: Number(rpData.total_earned ?? 0),
          vehicle_photo_url: rpData.vehicle_photo_url || null,
          driver_license_photo_url: rpData.driver_license_photo_url || null,
          id_card_photo_url: rpData.id_card_photo_url || null,
          report_email: rpData.report_email || uData?.email || null,
          daily_email_enabled: rpData.daily_email_enabled ?? true,
        };

        const result: RiderProfileResult = {
          profile,
          fullName: uData?.full_name || '',
          phone: uData?.phone || '',
          email: uData?.email || '',
          avatarUrl: uData?.avatar_url || null,
        };

        if ((this.riderProfileEpoch.get(rId) || 0) === startEpoch) {
          this.riderProfileCache.set(rId, { data: result, fetchedAt: Date.now() });
        }
        AsyncStorage.setItem(`dumri_rider_profile_${rId}`, JSON.stringify(profile)).catch(() => {});
        AsyncStorage.setItem(
          `dumri_rider_user_${rId}`,
          JSON.stringify({
            full_name: result.fullName,
            phone: result.phone,
            email: result.email,
            avatar_url: result.avatarUrl,
          })
        ).catch(() => {});

        return result;
      }
    } catch (e) {
      console.warn('Rider Supabase fetch error:', e);
    }

    // 2. Offline cache fallback (strictly scoped to rId, zero mock fallbacks)
    try {
      const cached = await AsyncStorage.getItem(`dumri_rider_profile_${rId}`);
      const cachedUser = await AsyncStorage.getItem(`dumri_rider_user_${rId}`);

      if (cached) {
        const parsedProfile = JSON.parse(cached) as RiderProfile;
        const parsedUser = cachedUser ? JSON.parse(cachedUser) : null;

        return {
          profile: {
            ...this.createEmptyProfile(rId),
            ...parsedProfile,
            user_id: rId,
          },
          fullName: parsedUser?.full_name || '',
          phone: parsedUser?.phone || '',
          email: parsedUser?.email || '',
          avatarUrl: parsedUser?.avatar_url || null,
        };
      }
    } catch (e) {
      console.warn('Rider cache read error:', e);
    }

    // 3. Clean empty state when no profile exists in DB or cache
    return {
      profile: this.createEmptyProfile(rId),
      fullName: '',
      phone: '',
      email: '',
      avatarUrl: null,
    };
  }

  /**
   * Update non-sensitive profile info immediately without admin approval
   * (รูปโปรไฟล์, รุ่นรถ, พื้นที่วิ่งงาน, สถานะรับงาน)
   */
  static async updateDirectProfile(
    riderId: number,
    input: DirectRiderUpdateInput
  ): Promise<RiderProfile> {
    const { profile, fullName, phone, email, avatarUrl } = await this.getRiderProfile(riderId);

    const updatedProfile: RiderProfile = {
      ...profile,
      vehicle_model:
        !profile.is_verified && input.vehicleModel !== undefined
          ? input.vehicleModel?.trim()
          : profile.vehicle_model,
      zone: input.zone !== undefined ? input.zone : profile.zone,
      is_online: input.isOnline !== undefined ? input.isOnline : profile.is_online,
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
      full_name: fullName,
      phone,
      email,
      avatar_url: input.avatarUrl !== undefined ? input.avatarUrl : avatarUrl,
    };

    // Save to AsyncStorage
    await AsyncStorage.setItem(`dumri_rider_profile_${riderId}`, JSON.stringify(updatedProfile));
    await AsyncStorage.setItem(`dumri_rider_user_${riderId}`, JSON.stringify(updatedUser));

    // Try sync with Supabase (never touch locked vehicle_model on verified riders; changes go through Admin Approval)
    const { error: rpErr } = await supabase
      .from('rider_profiles')
      .update({
        ...(profile.is_verified ? {} : { vehicle_model: updatedProfile.vehicle_model }),
        zone: updatedProfile.zone,
        is_online: updatedProfile.is_online,
        report_email: updatedProfile.report_email ?? null,
        daily_email_enabled: updatedProfile.daily_email_enabled ?? true,
      })
      .eq('user_id', riderId);

    if (rpErr) {
      console.warn('Rider direct update Supabase note:', rpErr);
    }

    if (input.avatarUrl !== undefined) {
      const { error: uErr } = await supabase
        .from('users')
        .update({ avatar_url: input.avatarUrl })
        .eq('id', riderId);
      if (uErr) {
        throw new Error(uErr.message || 'ไม่สามารถบันทึกรูปโปรไฟล์ลงฐานข้อมูลได้');
      }
    }

    this.invalidateRiderCaches(riderId);
    return updatedProfile;
  }

  private static async primeChangeRequestKycPhotos(rows: ReadonlyArray<any>): Promise<void> {
    const batchItems: Array<{ raw: string; expectedOwnerUserId: number | null }> = [];
    for (const row of rows) {
      const rd =
        row?.requested_data && typeof row.requested_data === 'object' ? row.requested_data : {};
      const ownerId = Number(row?.partner_user_id || 0) || null;
      for (const rawVal of [
        rd.driver_license_photo_url,
        rd.vehicle_photo_url,
        rd.supporting_photo_url,
      ]) {
        if (rawVal) {
          batchItems.push({
            raw: String(rawVal),
            expectedOwnerUserId: ownerId,
          });
        }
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
  ): Promise<RiderProfileChangeRequest> {
    const signPhotos = options?.signPhotos !== false;
    const cd = row?.current_data && typeof row.current_data === 'object' ? row.current_data : {};
    const rd = row?.requested_data && typeof row.requested_data === 'object' ? row.requested_data : {};
    const partnerOwnerId = Number(row?.partner_user_id || 0) || null;
    const resolveOptionalKyc = async (raw?: string | null) => {
      if (!signPhotos || !raw) return null;
      const signed = await StorageUploadService.resolveKycPhotoUrl(
        String(raw),
        3600,
        partnerOwnerId
      );
      return signed || null;
    };
    const [resolvedLicensePhoto, resolvedVehiclePhoto, resolvedSupportPhoto] = signPhotos
      ? await Promise.all([
          resolveOptionalKyc(rd.driver_license_photo_url),
          resolveOptionalKyc(rd.vehicle_photo_url),
          resolveOptionalKyc(rd.supporting_photo_url),
        ])
      : [null, null, null];
    const status =
      row?.status === 'approved' || row?.status === 'rejected' ? row.status : 'pending';
    return {
      id: String(row?.id || ''),
      rider_id: Number(row?.partner_user_id || 0),
      rider_name: String(
        row?.display_name || rd.full_name || cd.full_name || `ไรเดอร์ #${row?.partner_user_id || ''}`
      ),
      zone_id: row?.zone_id ?? null,
      zone: row?.zone_name ?? null,
      current_data: {
        full_name: String(cd.full_name || ''),
        phone: String(cd.phone || ''),
        national_id: cd.national_id || null,
        license_no: cd.license_no || '',
        vehicle_plate: String(cd.vehicle_plate || ''),
        vehicle_type: String(cd.vehicle_type || ''),
        vehicle_model: cd.vehicle_model || '',
        motorcycle_plate: cd.motorcycle_plate || null,
        motorcycle_model: cd.motorcycle_model || null,
        motorcycle_license_no: cd.motorcycle_license_no || null,
        car_plate: cd.car_plate || null,
        car_model: cd.car_model || null,
        car_license_no: cd.car_license_no || null,
        bank_name: String(cd.bank_name || ''),
        bank_account: String(cd.bank_account || ''),
        bank_account_name: cd.bank_account_name || cd.full_name || '',
      },
      requested_data: {
        full_name: String(rd.full_name || ''),
        phone: String(rd.phone || ''),
        national_id: rd.national_id || null,
        license_no: rd.license_no || '',
        vehicle_plate: String(rd.vehicle_plate || ''),
        vehicle_type: String(rd.vehicle_type || ''),
        vehicle_model: rd.vehicle_model || '',
        motorcycle_plate: rd.motorcycle_plate || null,
        motorcycle_model: rd.motorcycle_model || null,
        motorcycle_license_no: rd.motorcycle_license_no || null,
        car_plate: rd.car_plate || null,
        car_model: rd.car_model || null,
        car_license_no: rd.car_license_no || null,
        bank_name: String(rd.bank_name || ''),
        bank_account: String(rd.bank_account || ''),
        bank_account_name: rd.bank_account_name || rd.full_name || '',
        reason: rd.reason ? String(rd.reason) : undefined,
        driver_license_photo_url: resolvedLicensePhoto,
        vehicle_photo_url: resolvedVehiclePhoto,
        supporting_photo_url: resolvedSupportPhoto,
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
   * (เบอร์โทร, เลขใบขับขี่, ทะเบียนรถ, บัญชีธนาคาร, ชื่อจริง)
   */
  static async requestSensitiveProfileUpdate(
    riderId: number,
    input: SensitiveRiderUpdateInput
  ): Promise<RiderProfileChangeRequest> {
    const { profile, fullName, phone } = await this.getRiderProfile(riderId);

    const cleanPhone = input.phone.trim().replace(/[^0-9]/g, '');
    const cleanFullName = input.fullName.trim();
    const cleanLicense = input.licenseNo?.trim() || '';
    const cleanPlate = input.vehiclePlate.trim();
    const cleanVehicleType = input.vehicleType.trim();
    const cleanMotoPlate =
      input.motorcyclePlate !== undefined
        ? (input.motorcyclePlate || '').trim()
        : profile.motorcycle_plate || '';
    const cleanMotoModel =
      input.motorcycleModel !== undefined
        ? (input.motorcycleModel || '').trim()
        : profile.motorcycle_model || '';
    const cleanMotoLicense =
      input.motorcycleLicenseNo !== undefined
        ? (input.motorcycleLicenseNo || '').trim()
        : profile.motorcycle_license_no || '';
    const cleanCarPlate =
      input.carPlate !== undefined
        ? (input.carPlate || '').trim()
        : profile.car_plate || '';
    const cleanCarModel =
      input.carModel !== undefined
        ? (input.carModel || '').trim()
        : profile.car_model || '';
    const cleanCarLicense =
      input.carLicenseNo !== undefined
        ? (input.carLicenseNo || '').trim()
        : profile.car_license_no || '';
    const cleanBankName = input.bankName.trim();
    const cleanBankAccount = input.bankAccount.trim().replace(/[^0-9-]/g, '');
    const cleanAccountName = input.bankAccountName?.trim() || cleanFullName;

    // Detect changed sensitive fields
    const changedFields: string[] = [];
    if (cleanFullName !== fullName) changedFields.push('ชื่อ-นามสกุลจริง');
    if (cleanPhone !== phone) changedFields.push('เบอร์โทรศัพท์');
    if (cleanLicense !== (profile.license_no || '')) changedFields.push('เลขที่ใบอนุญาตขับขี่');
    if (cleanPlate !== (profile.vehicle_plate || '')) changedFields.push('หมายเลขทะเบียนรถ');
    if (cleanVehicleType !== (profile.vehicle_type || '')) changedFields.push('ประเภทยานพาหนะ');
    if (
      input.vehicleModel !== undefined &&
      input.vehicleModel.trim() !== (profile.vehicle_model || '').trim()
    ) {
      changedFields.push('ยี่ห้อ/รุ่น/สีรถ');
    }
    if (
      cleanMotoPlate !== (profile.motorcycle_plate || '') ||
      cleanMotoModel !== (profile.motorcycle_model || '') ||
      cleanMotoLicense !== (profile.motorcycle_license_no || '')
    ) {
      changedFields.push('ข้อมูลรถจักรยานยนต์ (โหมด 2 คัน)');
    }
    if (
      cleanCarPlate !== (profile.car_plate || '') ||
      cleanCarModel !== (profile.car_model || '') ||
      cleanCarLicense !== (profile.car_license_no || '')
    ) {
      changedFields.push('ข้อมูลรถยนต์ (โหมด 2 คัน)');
    }
    if (
      cleanBankName !== (profile.bank_name || '') ||
      cleanBankAccount !== (profile.bank_account || '') ||
      cleanAccountName !== (profile.bank_account_name || fullName)
    ) {
      changedFields.push('ข้อมูลบัญชีธนาคาร');
    }
    if (input.driverLicensePhotoUri) changedFields.push('รูปถ่ายใบขับขี่');
    if (input.vehiclePhotoUri) changedFields.push('รูปถ่ายยานพาหนะ');
    if (input.supportingPhotoUri) changedFields.push('รูปเอกสาร/หน้าสมุดบัญชี');

    if (changedFields.length === 0) {
      throw new Error('ไม่พบการเปลี่ยนแปลงในข้อมูลสำคัญ (ชื่อ, เบอร์โทร, ใบขับขี่, ทะเบียนรถ หรือบัญชีธนาคาร)');
    }

    const { data: sessData } = await supabase.auth.getSession();
    const hasLiveSession = Boolean(
      sessData?.session?.user &&
        sessData.session.access_token &&
        !sessData.session.access_token.startsWith('token-')
    );

    const uploadOrKeepKyc = async (
      kind: string,
      rawUri?: string | null
    ): Promise<string | null> => {
      if (!rawUri) return null;
      const existing = isExistingOwnKycStoragePath(rawUri, riderId)
        ? rawUri.trim()
        : extractOwnKycStoragePath(rawUri, riderId);
      if (existing) return existing;
      if (/^https?:\/\//i.test(rawUri)) {
        throw new Error('กรุณาเลือกรูปถ่ายเอกสารจากเครื่องของคุณเพื่ออัปโหลดเข้าสู่ระบบ');
      }
      if (hasLiveSession) {
        const uploaded = await StorageUploadService.uploadKycDocument(riderId, kind, rawUri);
        return uploaded.path;
      }
      return rawUri;
    };

    const [persistedLicensePath, persistedVehiclePath, persistedSupportPath] = await Promise.all([
      uploadOrKeepKyc('rider_edit_license', input.driverLicensePhotoUri),
      uploadOrKeepKyc('rider_edit_vehicle', input.vehiclePhotoUri),
      uploadOrKeepKyc('rider_edit_support', input.supportingPhotoUri),
    ]);

    const currentData = {
      full_name: fullName,
      phone,
      national_id: profile.national_id,
      license_no: profile.license_no || '',
      vehicle_plate: profile.vehicle_plate || '',
      vehicle_type: profile.vehicle_type || '',
      vehicle_model: profile.vehicle_model || '',
      motorcycle_plate: profile.motorcycle_plate || null,
      motorcycle_model: profile.motorcycle_model || null,
      motorcycle_license_no: profile.motorcycle_license_no || null,
      car_plate: profile.car_plate || null,
      car_model: profile.car_model || null,
      car_license_no: profile.car_license_no || null,
      bank_name: profile.bank_name || '',
      bank_account: profile.bank_account || '',
      bank_account_name: profile.bank_account_name || fullName,
    };

    const requestedData = {
      full_name: cleanFullName,
      phone: cleanPhone,
      national_id: input.nationalId?.trim() || profile.national_id,
      license_no: cleanLicense,
      vehicle_plate: cleanPlate,
      vehicle_type: cleanVehicleType,
      vehicle_model: input.vehicleModel?.trim() || profile.vehicle_model,
      motorcycle_plate:
        cleanVehicleType === 'dual' ? cleanMotoPlate || null : profile.motorcycle_plate || null,
      motorcycle_model:
        cleanVehicleType === 'dual' ? cleanMotoModel || null : profile.motorcycle_model || null,
      motorcycle_license_no:
        cleanVehicleType === 'dual'
          ? cleanMotoLicense || null
          : profile.motorcycle_license_no || null,
      car_plate: cleanVehicleType === 'dual' ? cleanCarPlate || null : profile.car_plate || null,
      car_model: cleanVehicleType === 'dual' ? cleanCarModel || null : profile.car_model || null,
      car_license_no:
        cleanVehicleType === 'dual' ? cleanCarLicense || null : profile.car_license_no || null,
      bank_name: cleanBankName,
      bank_account: cleanBankAccount,
      bank_account_name: cleanAccountName,
      reason: input.reason?.trim() || 'ขอแก้ไขข้อมูลสำคัญเพื่อความถูกต้องในการรับงานและรับเงินค่ารอบ',
      driver_license_photo_url: persistedLicensePath || profile.driver_license_photo_url,
      vehicle_photo_url: persistedVehiclePath || profile.vehicle_photo_url,
      supporting_photo_url: persistedSupportPath,
    };

    if (hasLiveSession) {
      const { data: rpcRow, error: rpcErr } = await supabase.rpc(
        'fn_partner_submit_profile_change_request',
        {
          p_partner_role: 'rider',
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
        (r) => !(r.rider_id === riderId && r.status === 'pending') && r.id !== mapped.id
      );
      filtered.unshift(mapped);
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS, JSON.stringify(filtered)).catch(() => {});
      this.invalidateRiderCaches(riderId);
      this.invalidateMyChangeRequests(riderId);
      return mapped;
    }

    const nowIso = new Date().toISOString();
    const requestId = `rchg_${Date.now()}_${riderId}`;

    const request: RiderProfileChangeRequest = {
      id: requestId,
      rider_id: riderId,
      rider_name: fullName,
      zone_id: profile.zone_id ?? null,
      zone: profile.zone ?? null,
      current_data: currentData,
      requested_data: requestedData,
      status: 'pending',
      created_at: nowIso,
    };

    const allRequests = await this.getLocalChangeRequests();
    const filtered = allRequests.filter(
      (r) => !(r.rider_id === riderId && r.status === 'pending')
    );
    filtered.unshift(request);
    await AsyncStorage.setItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS, JSON.stringify(filtered));

    await AdminNotificationService.notifyRiderChangeRequest({
      requestId,
      riderId,
      riderName: cleanFullName,
      phone: cleanPhone,
      licenseNo: cleanLicense,
      vehiclePlate: cleanPlate,
      bankName: cleanBankName,
      bankAccount: cleanBankAccount,
      changedFields,
      zoneId: profile.zone_id ?? null,
      zone: profile.zone ?? null,
    });

    this.invalidateRiderCaches(riderId);
    this.invalidateMyChangeRequests(riderId);
    return request;
  }

  /**
   * List authenticated rider's own change requests from Supabase DB first
   */
  static async getMyChangeRequests(
    riderId: number,
    options?: { signPhotos?: boolean; limit?: number }
  ): Promise<RiderProfileChangeRequest[]> {
    const rId = Number(riderId);
    const signPhotos = options?.signPhotos !== false;
    const limit = Math.max(1, Math.min(100, Number(options?.limit ?? 20)));
    const cacheKey = `${rId}:${signPhotos ? '1' : '0'}:${limit}`;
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
            const riderRows = data
              .filter((r: any) => !r?.partner_role || r.partner_role === 'rider')
              .slice(0, limit);
            if (signPhotos) {
              await this.primeChangeRequestKycPhotos(riderRows);
            }
            const mapped = await Promise.all(
              riderRows.map((r: any) => this.mapDbChangeRow(r, { signPhotos }))
            );
            if (this.changeRequestsEpoch === startEpoch) {
              this.myChangeRequestsCache.set(cacheKey, { items: mapped, fetchedAt: Date.now() });
            }
            return mapped;
          }
        }
      } catch {}
      const local = await this.getLocalChangeRequests();
      const filtered = local.filter((r) => Number(r.rider_id) === rId).slice(0, limit);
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
   * Get active pending change request for a specific rider
   */
  static async getActiveChangeRequest(
    riderId: number
  ): Promise<RiderProfileChangeRequest | null> {
    const list = await this.getMyChangeRequests(riderId, { signPhotos: false, limit: 5 });
    return list.find((r) => r.status === 'pending') || null;
  }

  /**
   * Get latest change request (pending, approved, or rejected) for display
   */
  static async getLatestChangeRequest(
    riderId: number
  ): Promise<RiderProfileChangeRequest | null> {
    const list = await this.getMyChangeRequests(riderId, { signPhotos: false, limit: 5 });
    return list[0] || null;
  }

  /**
   * Get all pending change requests for Admin review (cross-device Supabase DB-first)
   */
  static async getPendingChangeRequests(
    options?: { signPhotos?: boolean; limit?: number }
  ): Promise<RiderProfileChangeRequest[]> {
    const signPhotos = options?.signPhotos !== false;
    const limit = Math.max(1, Math.min(200, Number(options?.limit ?? 100)));
    try {
      const { data: sessData } = await supabase.auth.getSession();
      if (sessData?.session?.user) {
        const { data, error } = await supabase.rpc('fn_admin_list_partner_change_requests', {
          p_partner_role: 'rider',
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
              STORAGE_KEY_RIDER_CHANGE_REQUESTS,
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

  private static async getLocalChangeRequests(): Promise<RiderProfileChangeRequest[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Get all change requests (internal/admin helper)
   */
  static async getAllChangeRequests(): Promise<RiderProfileChangeRequest[]> {
    try {
      const { data: sessData } = await supabase.auth.getSession();
      if (sessData?.session?.user) {
        const { data, error } = await supabase.rpc('fn_admin_list_partner_change_requests', {
          p_partner_role: 'rider',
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
   * Admin approves sensitive rider profile update request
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
        throw new Error(rpcErr.message || 'ไม่สามารถอนุมัติคำขอแก้ไขข้อมูลไรเดอร์ได้');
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
        STORAGE_KEY_RIDER_CHANGE_REQUESTS,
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

    await AsyncStorage.setItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS, JSON.stringify(allRequests));
  }

  /**
   * Admin rejects sensitive rider profile update request
   */
  static async rejectChangeRequest(
    requestId: string,
    rejectionReason: string,
    adminId?: number
  ): Promise<void> {
    const cleanReason =
      (rejectionReason || '').trim() || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารภาพถ่ายไม่ชัดเจน';
    const trimmedId = String(requestId || '').trim();
    const { data: sessData } = await supabase.auth.getSession();
    if (sessData?.session?.user && /^\d+$/.test(trimmedId)) {
      const { error: rpcErr } = await supabase.rpc('fn_admin_resolve_partner_change_request', {
        p_request_id: Number(trimmedId),
        p_approve: false,
        p_reject_reason: cleanReason,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message || 'ไม่สามารถปฏิเสธคำขอแก้ไขข้อมูลไรเดอร์ได้');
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
        STORAGE_KEY_RIDER_CHANGE_REQUESTS,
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

    await AsyncStorage.setItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS, JSON.stringify(allRequests));
  }

  /**
   * Switch active vehicle for dual-vehicle riders (1-second switcher)
   * Safety rule: Cannot switch vehicle if rider currently has an active delivery or laundry leg,
   * and NEVER overwrites vehicle_type ('dual' is preserved permanently).
   */
  static async switchActiveVehicle(
    userId: number,
    targetType: 'motorcycle' | 'car',
    activeOrderCount: number = 0
  ): Promise<RiderProfile> {
    if (activeOrderCount > 0) {
      throw new Error('ไม่สามารถสลับคันขับระหว่างกำลังจัดส่งออเดอร์ได้ กรุณาส่งมอบงานให้เสร็จสิ้นก่อนครับ');
    }

    const rData = await this.getRiderProfile(userId);
    const profile = rData.profile;

    const preservedVehicleType =
      profile.vehicle_type === 'dual' || (profile.motorcycle_plate && profile.car_plate)
        ? 'dual'
        : profile.vehicle_type;

    const nextActiveMode: 'motorcycle' | 'car' = targetType;
    const isMotorcycle = nextActiveMode === 'motorcycle';
    const newPlate = isMotorcycle
      ? (profile.motorcycle_plate || profile.vehicle_plate)
      : (profile.car_plate || profile.vehicle_plate);
    const newModel = isMotorcycle
      ? (profile.motorcycle_model || profile.vehicle_model)
      : (profile.car_model || profile.vehicle_model);
    const newPhoto = isMotorcycle
      ? (profile.motorcycle_photo_url || profile.vehicle_photo_url)
      : (profile.car_photo_url || profile.vehicle_photo_url);

    let resolvedPlate = newPlate;
    let resolvedModel = newModel;

    const { data: sessData } = await supabase.auth.getSession();
    const hasLiveSession = Boolean(
      sessData?.session?.user &&
        sessData.session.access_token &&
        !sessData.session.access_token.startsWith('token-')
    );

    if (hasLiveSession) {
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'fn_rider_switch_active_vehicle',
        { p_target_vehicle: nextActiveMode }
      );
      if (rpcErr) {
        const errMsg = String(rpcErr.message || '');
        const isMissingFn =
          rpcErr.code === 'PGRST202' ||
          /could not find the function|fn_rider_switch_active_vehicle/i.test(errMsg);
        if (!isMissingFn) {
          throw new Error(
            errMsg || 'ไม่สามารถสลับโหมดยานพาหนะได้ กรุณาตรวจสอบงานที่กำลังจัดส่งอยู่ครับ'
          );
        }
        // Fallback only when RPC does not exist yet: update active_vehicle_type/plate/model WITHOUT touching vehicle_type
        const { error: fbErr } = await supabase
          .from('rider_profiles')
          .update({
            active_vehicle_type: nextActiveMode,
            vehicle_plate: newPlate,
            vehicle_model: newModel,
          })
          .eq('user_id', userId);
        if (fbErr) {
          console.warn('Switch vehicle fallback Supabase update note:', fbErr);
        }
      } else if (rpcData && typeof rpcData === 'object') {
        const row: any = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        if (row?.vehicle_plate) resolvedPlate = String(row.vehicle_plate);
        if (row?.vehicle_model) resolvedModel = String(row.vehicle_model);
      }
    } else {
      try {
        await supabase
          .from('rider_profiles')
          .update({
            active_vehicle_type: nextActiveMode,
            vehicle_plate: newPlate,
            vehicle_model: newModel,
          })
          .eq('user_id', userId);
      } catch (e) {
        console.warn('Switch vehicle Supabase update note:', e);
      }
    }

    const updatedProfile: RiderProfile = {
      ...profile,
      vehicle_type: preservedVehicleType,
      active_vehicle_type: nextActiveMode,
      vehicle_plate: resolvedPlate,
      vehicle_model: resolvedModel,
      vehicle_photo_url: newPhoto,
    };

    await AsyncStorage.setItem(`dumri_rider_profile_${userId}`, JSON.stringify(updatedProfile));
    this.invalidateRiderCaches(userId);

    return updatedProfile;
  }
}
