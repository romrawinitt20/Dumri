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
    // 1. Check local AsyncStorage
    try {
      const cached = await AsyncStorage.getItem(`dumri_rider_profile_${riderId}`);
      const cachedUser = await AsyncStorage.getItem(`dumri_rider_user_${riderId}`);

      if (cached) {
        const parsedProfile = JSON.parse(cached) as RiderProfile;
        const parsedUser = cachedUser ? JSON.parse(cachedUser) : null;

        return {
          profile: parsedProfile,
          fullName: parsedUser?.full_name || 'นายกิตติพงษ์ ว่องไว',
          phone: parsedUser?.phone || '0855555555',
          email: parsedUser?.email || 'test.rider@dumri.app',
          avatarUrl: parsedUser?.avatar_url || 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?q=80&w=200',
        };
      }
    } catch (e) {
      console.warn('Rider cache read error:', e);
    }

    // 2. Try Supabase
    try {
      const { data: rpData } = await supabase
        .from('rider_profiles')
        .select('*')
        .eq('user_id', riderId)
        .single();

      if (rpData) {
        const { data: uData } = await supabase
          .from('users')
          .select('full_name, phone, email, avatar_url')
          .eq('id', riderId)
          .single();

        const profile: RiderProfile = {
          user_id: rpData.user_id,
          national_id: rpData.national_id || '1449900123456',
          license_no: rpData.license_no || '64000123',
          vehicle_plate: rpData.vehicle_plate || '1กข-9999 มหาสารคาม',
          vehicle_type: rpData.vehicle_type || 'มอเตอร์ไซค์',
          vehicle_model: rpData.vehicle_model || 'Honda Wave 125i (สีน้ำเงิน-ดำ)',
          bank_name: rpData.bank_name || 'ไทยพาณิชย์ (SCB)',
          bank_account: rpData.bank_account || '405-2-99881-4',
          bank_account_name: rpData.bank_account_name || uData?.full_name || 'นายกิตติพงษ์ ว่องไว',
          zone_id: rpData.zone_id || 1,
          zone: rpData.zone || 'โซนหลัก (อำเภอเมืองมหาสารคาม)',
          is_online: rpData.is_online ?? true,
          is_verified: rpData.is_verified ?? true,
          rating_avg: rpData.rating_avg || 5.0,
          rating_count: rpData.rating_count || 86,
          completed_jobs: rpData.completed_jobs || 142,
          total_earned: rpData.total_earned || 4260,
          vehicle_photo_url: rpData.vehicle_photo_url || 'https://images.unsplash.com/photo-1558981403-c5f9899a28bc?q=80&w=600',
          driver_license_photo_url: rpData.driver_license_photo_url || 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?q=80&w=600',
          id_card_photo_url: rpData.id_card_photo_url || null,
        };

        return {
          profile,
          fullName: uData?.full_name || 'นายกิตติพงษ์ ว่องไว (ไรเดอร์)',
          phone: uData?.phone || '0855555555',
          email: uData?.email || 'test.rider@dumri.app',
          avatarUrl: uData?.avatar_url || 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?q=80&w=200',
        };
      }
    } catch (e) {
      console.warn('Rider Supabase fetch error, using default mock:', e);
    }

    // 3. Fallback default rider profile
    const defaultProfile: RiderProfile = {
      user_id: riderId,
      national_id: '1449900123456',
      license_no: '64000123',
      vehicle_plate: '1กข-9999 มหาสารคาม',
      vehicle_type: 'มอเตอร์ไซค์',
      vehicle_model: 'Honda Wave 125i (สีน้ำเงิน-ดำ)',
      bank_name: 'ไทยพาณิชย์ (SCB)',
      bank_account: '405-2-99881-4',
      bank_account_name: 'นายกิตติพงษ์ ว่องไว',
      zone_id: 1,
      zone: 'โซนหลัก (อำเภอเมืองมหาสารคาม)',
      is_online: true,
      is_verified: true,
      rating_avg: 5.0,
      rating_count: 86,
      completed_jobs: 142,
      total_earned: 4260,
      vehicle_photo_url: 'https://images.unsplash.com/photo-1558981403-c5f9899a28bc?q=80&w=600',
      driver_license_photo_url: 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?q=80&w=600',
      id_card_photo_url: null,
    };

    return {
      profile: defaultProfile,
      fullName: 'นายกิตติพงษ์ ว่องไว (ไรเดอร์)',
      phone: '0855555555',
      email: 'test.rider@dumri.app',
      avatarUrl: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?q=80&w=200',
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
    try {
      await supabase
        .from('rider_profiles')
        .update({
          vehicle_model: updatedProfile.vehicle_model,
          zone: updatedProfile.zone,
          is_online: updatedProfile.is_online,
        })
        .eq('user_id', riderId);

      if (input.avatarUrl !== undefined) {
        await supabase
          .from('users')
          .update({ avatar_url: input.avatarUrl })
          .eq('id', riderId);
      }
    } catch (e) {
      console.warn('Rider direct update Supabase note:', e);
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
      current_data: {
        full_name: fullName,
        phone,
        national_id: profile.national_id,
        license_no: profile.license_no || '64000123',
        vehicle_plate: profile.vehicle_plate || '1กข-9999 มหาสารคาม',
        vehicle_type: profile.vehicle_type || 'มอเตอร์ไซค์',
        vehicle_model: profile.vehicle_model || '',
        bank_name: profile.bank_name || 'ไทยพาณิชย์ (SCB)',
        bank_account: profile.bank_account || '405-2-99881-4',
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

    // 2. Dispatch real-time alert and push notification to Admin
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
}
