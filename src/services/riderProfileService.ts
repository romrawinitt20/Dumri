import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { RiderProfile, RiderProfileChangeRequest } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';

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
  bankName: string;
  bankAccount: string;
  bankAccountName?: string;
  reason?: string;
  driverLicensePhotoUri?: string | null;
  vehiclePhotoUri?: string | null;
  supportingPhotoUri?: string | null;
}

export class RiderProfileService {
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

    // 1. Online-first: Fetch authoritative rider profile & user info from Supabase
    try {
      const { data: rpData } = await supabase
        .from('rider_profiles')
        .select('*')
        .eq('user_id', rId)
        .maybeSingle();

      if (rpData) {
        const { data: uData } = await supabase
          .from('users')
          .select('full_name, phone, email, avatar_url')
          .eq('id', rId)
          .maybeSingle();

        const profile: RiderProfile = {
          user_id: Number(rpData.user_id) || rId,
          national_id: rpData.national_id || '',
          license_no: rpData.license_no || null,
          vehicle_plate: rpData.vehicle_plate || '',
          vehicle_type: rpData.vehicle_type || '',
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

        const result = {
          profile,
          fullName: uData?.full_name || '',
          phone: uData?.phone || '',
          email: uData?.email || '',
          avatarUrl: uData?.avatar_url || null,
        };

        await AsyncStorage.setItem(`dumri_rider_profile_${rId}`, JSON.stringify(profile)).catch(() => {});
        await AsyncStorage.setItem(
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
      vehicle_model: input.vehicleModel !== undefined ? input.vehicleModel?.trim() : profile.vehicle_model,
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

    // Try sync with Supabase
    const { error: rpErr } = await supabase
      .from('rider_profiles')
      .update({
        vehicle_model: updatedProfile.vehicle_model,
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

    return updatedProfile;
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
    if (cleanBankName !== (profile.bank_name || '') || cleanBankAccount !== (profile.bank_account || '')) {
      changedFields.push('ข้อมูลบัญชีธนาคาร');
    }
    if (input.driverLicensePhotoUri) changedFields.push('รูปถ่ายใบขับขี่');
    if (input.vehiclePhotoUri) changedFields.push('รูปถ่ายยานพาหนะ');

    if (changedFields.length === 0) {
      throw new Error('ไม่พบการเปลี่ยนแปลงในข้อมูลสำคัญ (ชื่อ, เบอร์โทร, ใบขับขี่, ทะเบียนรถ หรือบัญชีธนาคาร)');
    }

    const nowIso = new Date().toISOString();
    const requestId = `rchg_${Date.now()}_${riderId}`;

    const request: RiderProfileChangeRequest = {
      id: requestId,
      rider_id: riderId,
      rider_name: fullName,
      zone_id: profile.zone_id ?? null,
      zone: profile.zone ?? null,
      current_data: {
        full_name: fullName,
        phone,
        national_id: profile.national_id,
        license_no: profile.license_no || '',
        vehicle_plate: profile.vehicle_plate || '',
        vehicle_type: profile.vehicle_type || '',
        vehicle_model: profile.vehicle_model || '',
        bank_name: profile.bank_name || '',
        bank_account: profile.bank_account || '',
        bank_account_name: profile.bank_account_name || fullName,
      },
      requested_data: {
        full_name: cleanFullName,
        phone: cleanPhone,
        national_id: input.nationalId?.trim() || profile.national_id,
        license_no: cleanLicense,
        vehicle_plate: cleanPlate,
        vehicle_type: cleanVehicleType,
        vehicle_model: input.vehicleModel?.trim() || profile.vehicle_model,
        bank_name: cleanBankName,
        bank_account: cleanBankAccount,
        bank_account_name: cleanAccountName,
        reason: input.reason?.trim() || 'ขอแก้ไขข้อมูลสำคัญเพื่อความถูกต้องในการรับงานและรับเงินค่ารอบ',
        driver_license_photo_url: input.driverLicensePhotoUri || profile.driver_license_photo_url,
        vehicle_photo_url: input.vehiclePhotoUri || profile.vehicle_photo_url,
        supporting_photo_url: input.supportingPhotoUri || null,
      },
      status: 'pending',
      created_at: nowIso,
    };

    // 1. Save to pending requests in AsyncStorage
    const allRequests = await this.getAllChangeRequests();
    // Replace any existing pending request for this rider
    const filtered = allRequests.filter(
      (r) => !(r.rider_id === riderId && r.status === 'pending')
    );
    filtered.unshift(request);
    await AsyncStorage.setItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS, JSON.stringify(filtered));

    // 2. Dispatch real-time alert and push notification to targeted zone Verifiers + Super Admin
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

    return request;
  }

  /**
   * Get active pending change request for a specific rider
   */
  static async getActiveChangeRequest(
    riderId: number
  ): Promise<RiderProfileChangeRequest | null> {
    const list = await this.getAllChangeRequests();
    return list.find((r) => r.rider_id === riderId && r.status === 'pending') || null;
  }

  /**
   * Get latest change request (pending, approved, or rejected) for display
   */
  static async getLatestChangeRequest(
    riderId: number
  ): Promise<RiderProfileChangeRequest | null> {
    const list = await this.getAllChangeRequests();
    return list.find((r) => r.rider_id === riderId) || null;
  }

  /**
   * Get all pending change requests for Admin review
   */
  static async getPendingChangeRequests(): Promise<RiderProfileChangeRequest[]> {
    const list = await this.getAllChangeRequests();
    return list.filter((r) => r.status === 'pending');
  }

  /**
   * Get all change requests (internal helper)
   */
  static async getAllChangeRequests(): Promise<RiderProfileChangeRequest[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Admin approves sensitive rider profile update request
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

    await AsyncStorage.setItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS, JSON.stringify(allRequests));

    // Apply the approved changes to the rider's live profile
    const { profile, email, avatarUrl } = await this.getRiderProfile(req.rider_id);

    const updatedProfile: RiderProfile = {
      ...profile,
      license_no: req.requested_data.license_no || profile.license_no,
      vehicle_plate: req.requested_data.vehicle_plate || profile.vehicle_plate,
      vehicle_type: req.requested_data.vehicle_type || profile.vehicle_type,
      vehicle_model: req.requested_data.vehicle_model || profile.vehicle_model,
      bank_name: req.requested_data.bank_name || profile.bank_name,
      bank_account: req.requested_data.bank_account || profile.bank_account,
      bank_account_name: req.requested_data.bank_account_name || req.requested_data.full_name,
      driver_license_photo_url: req.requested_data.driver_license_photo_url || profile.driver_license_photo_url,
      vehicle_photo_url: req.requested_data.vehicle_photo_url || profile.vehicle_photo_url,
    };

    const updatedUser = {
      full_name: req.requested_data.full_name,
      phone: req.requested_data.phone,
      email,
      avatar_url: avatarUrl,
    };

    await AsyncStorage.setItem(`dumri_rider_profile_${req.rider_id}`, JSON.stringify(updatedProfile));
    await AsyncStorage.setItem(`dumri_rider_user_${req.rider_id}`, JSON.stringify(updatedUser));

    // Sync to Supabase
    try {
      await supabase
        .from('rider_profiles')
        .update({
          license_no: updatedProfile.license_no,
          vehicle_plate: updatedProfile.vehicle_plate,
          vehicle_type: updatedProfile.vehicle_type,
          vehicle_model: updatedProfile.vehicle_model,
          bank_name: updatedProfile.bank_name,
          bank_account: updatedProfile.bank_account,
          driver_license_photo_url: updatedProfile.driver_license_photo_url,
          vehicle_photo_url: updatedProfile.vehicle_photo_url,
        })
        .eq('user_id', req.rider_id);

      await supabase
        .from('users')
        .update({
          full_name: updatedUser.full_name,
          phone: updatedUser.phone,
        })
        .eq('id', req.rider_id);

      // Notify rider
      await supabase.from('notifications').insert({
        user_id: req.rider_id,
        type: 'approval',
        title: '✅ อนุมัติการแก้ไขข้อมูลสำคัญเรียบร้อยแล้ว',
        body: `แอดมินได้อนุมัติการแก้ไขข้อมูลสำคัญ (ใบขับขี่ / ทะเบียนรถ / เบอร์โทร / บัญชีรับเงิน) ของคุณเรียบร้อยแล้ว ข้อมูลใหม่มีผลใช้งานทันที`,
        is_read: false,
        created_at: nowIso,
      });
    } catch (e) {
      console.warn('Approve rider change request Supabase sync note:', e);
    }
  }

  /**
   * Admin rejects sensitive rider profile update request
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
    req.rejection_reason = rejectionReason.trim() || 'ข้อมูลไม่ตรงกับหลักฐานหรือเอกสารภาพถ่ายไม่ชัดเจน';
    req.reviewed_at = nowIso;
    req.reviewed_by = adminId ? `Admin #${adminId}` : 'ผู้ดูแลระบบ ดำริ (Admin)';

    await AsyncStorage.setItem(STORAGE_KEY_RIDER_CHANGE_REQUESTS, JSON.stringify(allRequests));

    // Notify rider about rejection
    try {
      await supabase.from('notifications').insert({
        user_id: req.rider_id,
        type: 'rejection',
        title: '❌ คำขอแก้ไขข้อมูลสำคัญไม่ผ่านการอนุมัติ',
        body: `คำขอแก้ไขข้อมูลสำคัญของคุณถูกปฏิเสธเนื่องจาก: ${req.rejection_reason} กรุณาตรวจสอบและส่งใหม่อีกครั้ง`,
        is_read: false,
        created_at: nowIso,
      });
    } catch (e) {
      console.warn('Reject rider change request Supabase sync note:', e);
    }
  }

  /**
   * Switch active vehicle for dual-vehicle riders (1-second switcher)
   * Safety rule: Cannot switch vehicle if rider currently has an active delivery!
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

    const isMotorcycle = targetType === 'motorcycle';
    const newPlate = isMotorcycle
      ? (profile.motorcycle_plate || profile.vehicle_plate)
      : (profile.car_plate || profile.vehicle_plate);
    const newModel = isMotorcycle
      ? (profile.motorcycle_model || profile.vehicle_model)
      : (profile.car_model || profile.vehicle_model);
    const newPhoto = isMotorcycle
      ? (profile.motorcycle_photo_url || profile.vehicle_photo_url)
      : (profile.car_photo_url || profile.vehicle_photo_url);

    const updatedProfile: RiderProfile = {
      ...profile,
      active_vehicle_type: targetType,
      vehicle_type: targetType,
      vehicle_plate: newPlate,
      vehicle_model: newModel,
      vehicle_photo_url: newPhoto,
    };

    await AsyncStorage.setItem(`dumri_rider_profile_${userId}`, JSON.stringify(updatedProfile));

    try {
      await supabase
        .from('rider_profiles')
        .update({
          active_vehicle_type: targetType,
          vehicle_plate: newPlate,
          vehicle_model: newModel,
        })
        .eq('user_id', userId);
    } catch (e) {
      console.warn('Switch vehicle Supabase update note:', e);
    }

    return updatedProfile;
  }
}
