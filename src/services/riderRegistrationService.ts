import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { UserProfile, RiderProfile } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';
import { sendUserNotification } from './notificationService';

export interface RiderRegisterInput {
  fullName: string;
  phone: string;
  email?: string;
  password?: string;
  nationalId: string;
  licenseNo: string; // บังคับต้องมีใบขับขี่
  vehicleType: string;
  vehiclePlate: string;
  vehicleModel?: string;
  zoneId: number;
  zoneName: string;
  gpsLat?: number;
  gpsLng?: number;
  detectedAddress?: string;
  bankName: string;
  bankAccount: string;
  bankAccountName: string;
  agreedTerms: boolean;
  driverLicensePhotoUri: string; // บังคับอัปโหลดรูปถ่ายใบขับขี่
  idCardPhotoUri?: string;
  vehiclePhotoUri?: string;
}

export const STORAGE_KEY_PENDING_RIDERS = 'dumri_pending_riders';

export class RiderRegistrationService {
  /**
   * Register a new rider with 100% delivery fee guarantee and safety terms
   */
  static async registerRider(input: RiderRegisterInput): Promise<{
    userProfile: UserProfile;
    riderProfile: RiderProfile;
  }> {
    if (!input.agreedTerms) {
      throw new Error('กรุณายินยอมและยอมรับเงื่อนไขสัญญาการเป็นไรเดอร์พาร์ทเนอร์ก่อนส่งใบสมัคร');
    }

    const cleanPhone = input.phone.trim().replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      throw new Error('กรุณาระบุเบอร์โทรศัพท์มือถือที่ถูกต้อง (อย่างน้อย 9-10 หลัก)');
    }

    if (!input.fullName.trim()) {
      throw new Error('กรุณาระบุชื่อ-นามสกุลจริงตามบัตรประชาชน');
    }

    const cleanNationalId = input.nationalId.trim().replace(/[^0-9]/g, '');
    if (!cleanNationalId || cleanNationalId.length !== 13) {
      throw new Error('กรุณาระบุเลขประจำตัวประชาชน 13 หลักให้ถูกต้อง');
    }

    // บังคับต้องมีใบขับขี่ตามคำสั่งผู้ใช้งาน
    if (!input.licenseNo || !input.licenseNo.trim()) {
      throw new Error('กรุณาระบุเลขที่ใบอนุญาตขับขี่ (ผู้สมัครไรเดอร์ทุกคนต้องมีใบขับขี่ที่ถูกต้อง)');
    }

    if (!input.driverLicensePhotoUri || !input.driverLicensePhotoUri.trim()) {
      throw new Error('กรุณาอัปโหลดรูปถ่ายใบอนุญาตขับขี่ (ผู้สมัครไรเดอร์ทุกคนต้องมีและแนบรูปถ่ายใบขับขี่เท่านั้น)');
    }

    if (!input.vehiclePlate.trim()) {
      throw new Error('กรุณาระบุหมายเลขทะเบียนรถและจังหวัด');
    }

    if (!input.bankName.trim() || !input.bankAccount.trim()) {
      throw new Error('กรุณาระบุข้อมูลธนาคารและเลขที่บัญชีสำหรับรับเงินโอนค่ารอบ');
    }

    const userId = (Date.now() % 90000) + 10000;
    const nowIso = new Date().toISOString();

    const userProfile: UserProfile = {
      id: userId,
      auth_uid: `rider_uid_${userId}`,
      phone: cleanPhone,
      full_name: input.fullName.trim(),
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'rider',
      status: 'pending', // Pending admin approval
      avatar_url: input.idCardPhotoUri || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=200',
      created_at: nowIso,
    };

    const riderProfile: RiderProfile = {
      user_id: userId,
      national_id: cleanNationalId,
      license_no: input.licenseNo?.trim() || null,
      vehicle_type: input.vehicleType || 'motorcycle',
      vehicle_plate: input.vehiclePlate.trim(),
      vehicle_model: input.vehicleModel?.trim() || 'รถจักรยานยนต์',
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
      zone_id: input.zoneId || 1,
      zone: input.zoneName || 'เมืองมหาสารคาม',
      is_online: false,
      is_verified: false,
      rating_avg: 5.0,
      rating_count: 0,
      completed_jobs: 0,
      total_earned: 0,
      id_card_photo_url: input.idCardPhotoUri || null,
      driver_license_photo_url: input.driverLicensePhotoUri || null,
      vehicle_photo_url: input.vehiclePhotoUri || null,
    };

    // Rider Partner Agreement Record
    const riderContract = {
      user_id: userId,
      full_name: input.fullName.trim(),
      national_id: cleanNationalId,
      license_no: input.licenseNo?.trim() || '-',
      vehicle_plate: input.vehiclePlate.trim(),
      vehicle_type: input.vehicleType,
      vehicle_model: input.vehicleModel?.trim() || '-',
      zone: input.zoneName,
      agreed_at: nowIso,
      clauses: [
        {
          title: '🛵 100% ค่าส่งเป็นของไรเดอร์ (Rider Compensation)',
          description: 'แพลตฟอร์ม Dumri Delivery ไม่หักเปอร์เซ็นต์ GP จากค่าจัดส่ง ค่าส่งตามระยะทางทั้งหมดโอนเข้ากระเป๋าเงินไรเดอร์เต็ม 100%',
        },
        {
          title: '🎁 โบนัสพิเศษสะสมเที่ยววิ่ง (Rider Bonus)',
          description: 'รับโบนัสสะสม 1 บาท ต่อทุก 2 ออเดอร์ที่จัดส่งสำเร็จตามรอบส่งเสริมการขับขี่',
        },
        {
          title: '💸 เบิกถอนเงินรายวัน On-Demand Payout',
          description: 'สามารถทำรายการแจ้งถอนเงินค่ารอบและโบนัสสะสมเข้าบัญชีธนาคารได้ทุกเมื่อ แอดมินดำเนินการโอนเงินให้โดยตรง',
        },
        {
          title: '🛡️ มาตรฐานความปลอดภัย & สุภาพในการบริการ',
          description: 'ผู้ขับขี่ต้องมีใบขับขี่ถูกต้อง สวมหมวกนิรภัยขณะขับขี่ และส่งมอบอาหารให้อยู่ในสภาพสมบูรณ์ที่สุด',
        },
      ],
      bank_account_holder: input.bankAccountName.trim() || input.fullName.trim(),
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
    };

    // 1. Try Supabase registration in background
    try {
      await supabase.rpc('fn_register_profile', {
        p_full_name: input.fullName.trim(),
        p_phone: cleanPhone,
        p_role: 'rider',
        p_email: input.email?.trim() || undefined,
      });

      await supabase.from('rider_profiles').upsert({
        user_id: userId,
        national_id: cleanNationalId,
        license_no: riderProfile.license_no,
        vehicle_plate: riderProfile.vehicle_plate,
        vehicle_type: riderProfile.vehicle_type,
        vehicle_model: riderProfile.vehicle_model,
        bank_name: riderProfile.bank_name,
        bank_account: riderProfile.bank_account,
        zone_id: riderProfile.zone_id,
        zone: riderProfile.zone,
        is_verified: false,
        is_online: false,
        rating_avg: 5.0,
        rating_count: 0,
        completed_jobs: 0,
        total_earned: 0,
        id_card_photo_url: riderProfile.id_card_photo_url,
        driver_license_photo_url: riderProfile.driver_license_photo_url,
        vehicle_photo_url: riderProfile.vehicle_photo_url,
      });
    } catch (err: any) {
      console.warn('Supabase rider registration background note:', err?.message);
    }

    // 2. Save to pending admin queue in AsyncStorage
    const pendingItem = {
      user_id: userId,
      full_name: input.fullName.trim(),
      phone: cleanPhone,
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'rider',
      created_at: nowIso,
      title: `${input.fullName.trim()} (ไรเดอร์ใหม่)`,
      info: `บัตร ${cleanNationalId} · ${input.vehicleModel || input.vehicleType} (${input.vehiclePlate.trim()}) · โซน ${input.zoneName}`,
      bank: `${input.bankName.trim()} (${input.bankAccount.trim()}) · ${input.bankAccountName || input.fullName}`,
      id_card: cleanNationalId,
      vehicle_plate: input.vehiclePlate.trim(),
      vehicle_type: input.vehicleType,
      vehicle_model: input.vehicleModel?.trim() || '-',
      zone: input.zoneName,
      license_no: input.licenseNo?.trim() || '-',
      gps_lat: input.gpsLat || null,
      gps_lng: input.gpsLng || null,
      detected_address: input.detectedAddress || null,
      id_card_photo_url: input.idCardPhotoUri || null,
      driver_license_photo_url: input.driverLicensePhotoUri || null,
      vehicle_photo_url: input.vehiclePhotoUri || null,
      rider_profile: riderProfile,
      contract: riderContract,
    };

    try {
      const rawPending = await AsyncStorage.getItem(STORAGE_KEY_PENDING_RIDERS);
      const list = rawPending ? JSON.parse(rawPending) : [];
      const idx = list.findIndex((r: any) => r.user_id === userId);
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
      await AsyncStorage.setItem(STORAGE_KEY_PENDING_RIDERS, JSON.stringify(list));

      // Remove from rejected applications list if previously rejected (resubmitted)
      const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
      if (rawRejected) {
        const rejList = JSON.parse(rawRejected);
        const filtered = rejList.filter((item: any) => item.user_id !== userId);
        await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
      }

      // Set active pending profile
      await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(userProfile));
      await AsyncStorage.setItem('dumri_rider_contract', JSON.stringify(riderContract));
      await AsyncStorage.setItem(`dumri_rider_profile_${userId}`, JSON.stringify(riderProfile));

      // 3. Dispatch real-time alert and notification to Admin screen
      await AdminNotificationService.notifyNewRider({
        userId,
        fullName: input.fullName.trim(),
        phone: cleanPhone,
        licenseNo: input.licenseNo?.trim(),
        vehiclePlate: input.vehiclePlate.trim(),
        vehicleType: input.vehicleType,
        vehicleModel: input.vehicleModel?.trim(),
        zone: input.zoneName,
        gpsLat: input.gpsLat,
        gpsLng: input.gpsLng,
        driverLicensePhotoUri: input.driverLicensePhotoUri,
        idCardPhotoUri: input.idCardPhotoUri,
        vehiclePhotoUri: input.vehiclePhotoUri,
      });
    } catch (err: any) {
      console.warn('AsyncStorage pending save error:', err);
    }

    return {
      userProfile,
      riderProfile,
    };
  }

  /**
   * Get all pending riders for Admin verification
   */
  static async getPendingRiders(): Promise<any[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_RIDERS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Approve a rider by Admin
   */
  static async approveRider(userId: number): Promise<void> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_RIDERS);
      if (raw) {
        const list = JSON.parse(raw);
        const filtered = list.filter((r: any) => r.user_id !== userId);
        await AsyncStorage.setItem(STORAGE_KEY_PENDING_RIDERS, JSON.stringify(filtered));
      }

      // Remove from rejected applications if present
      const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
      if (rawRejected) {
        const rejList = JSON.parse(rawRejected);
        const filtered = rejList.filter((item: any) => item.user_id !== userId);
        await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
      }

      // If active user is this rider, update status to active
      const activeRaw = await AsyncStorage.getItem('dumri_active_profile');
      if (activeRaw) {
        const active = JSON.parse(activeRaw);
        if (active.id === userId) {
          active.status = 'active';
          await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(active));
        }
      }

      // Update rider profile verification status
      const profRaw = await AsyncStorage.getItem(`dumri_rider_profile_${userId}`);
      if (profRaw) {
        const prof = JSON.parse(profRaw);
        prof.is_verified = true;
        await AsyncStorage.setItem(`dumri_rider_profile_${userId}`, JSON.stringify(prof));
      }

      // Notify rider that account is approved
      await sendUserNotification(userId, {
        type: 'approval',
        title: '🎉 บัญชีไรเดอร์ของคุณได้รับการอนุมัติแล้ว!',
        body: 'ยินดีต้อนรับสู่ทีมจัดส่ง Dumri Delivery บัญชีของคุณพร้อมเปิดสถานะออนไลน์เพื่อรับงานแล้วครับ',
        data: { status: 'active', is_verified: true, role: 'rider' },
      });
    } catch (err) {
      console.warn('Error approving rider locally:', err);
    }
  }

  /**
   * Reject a rider application with a reason / request document edits (Status: รอแก้ไข)
   */
  static async rejectRider(userId: number, reason: string): Promise<void> {
    try {
      const cleanReason = reason.trim() || 'เอกสารภาพถ่ายใบขับขี่หรือข้อมูลไม่ชัดเจน กรุณาแก้ไขและส่งใหม่';
      const nowIso = new Date().toISOString();

      // 1. Update in pending riders list to status 'needs_revision' (keep visible in Admin verify)
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_RIDERS);
      const list = raw ? JSON.parse(raw) : [];
      const idx = list.findIndex((r: any) => r.user_id === userId);
      if (idx !== -1) {
        list[idx].status = 'needs_revision';
        list[idx].rejection_reason = cleanReason;
        list[idx].rejected_at = nowIso;
      } else {
        list.push({
          user_id: userId,
          role: 'rider',
          status: 'needs_revision',
          rejection_reason: cleanReason,
          rejected_at: nowIso,
        });
      }
      await AsyncStorage.setItem(STORAGE_KEY_PENDING_RIDERS, JSON.stringify(list));

      // 2. Also keep in rejected applications for audit tracking
      const rawRejected = await AsyncStorage.getItem('dumri_rejected_applications');
      const rejectedList = rawRejected ? JSON.parse(rawRejected) : [];
      const rejIdx = rejectedList.findIndex((item: any) => item.user_id === userId);
      const rejItem = {
        user_id: userId,
        role: 'rider',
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

      // 4. Update rider profile with rejection reason
      const profRaw = await AsyncStorage.getItem(`dumri_rider_profile_${userId}`);
      if (profRaw) {
        const prof = JSON.parse(profRaw);
        prof.is_verified = false;
        prof.status = 'needs_revision';
        prof.rejection_reason = cleanReason;
        await AsyncStorage.setItem(`dumri_rider_profile_${userId}`, JSON.stringify(prof));
      }

      // 5. Send notification to rider applicant (Push + In-app + Supabase)
      await sendUserNotification(userId, {
        type: 'rejection',
        title: '⚠️ ใบสมัครไรเดอร์ไม่ผ่านการอนุมัติ / ขอให้แก้ไขเอกสาร',
        body: `เหตุผล: ${cleanReason} กรุณาตรวจสอบและอัปโหลดรูปถ่ายเอกสารใหม่เพื่อส่งใหม่อีกครั้ง`,
        data: { status: 'rejected', rejection_reason: cleanReason, role: 'rider' },
      });
    } catch (err) {
      console.warn('Error rejecting rider locally:', err);
    }
  }

  /**
   * Disqualify a rider application completely without revision (ไม่ผ่านคุณสมบัติ - ยกเลิกแล้วนำออกจากรายการทันที)
   * Purges application from pending list so it disappears completely from Admin verification screen
   */
  static async disqualifyRider(userId: number, reason?: string): Promise<void> {
    try {
      const disqualificationReason = reason?.trim() || 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด';
      const nowIso = new Date().toISOString();

      // 1. Remove completely from pending riders so it disappears from Admin verification
      const raw = await AsyncStorage.getItem(STORAGE_KEY_PENDING_RIDERS);
      if (raw) {
        const list = JSON.parse(raw);
        const filtered = list.filter((r: any) => r.user_id !== userId);
        await AsyncStorage.setItem(STORAGE_KEY_PENDING_RIDERS, JSON.stringify(filtered));
      }

      // 2. Record in disqualified applications archive
      const rawArchived = await AsyncStorage.getItem('dumri_disqualified_applications');
      const archivedList = rawArchived ? JSON.parse(rawArchived) : [];
      const archIdx = archivedList.findIndex((item: any) => item.user_id === userId);
      const archItem = {
        user_id: userId,
        role: 'rider',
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

      // 5. Update rider profile
      const profRaw = await AsyncStorage.getItem(`dumri_rider_profile_${userId}`);
      if (profRaw) {
        const prof = JSON.parse(profRaw);
        prof.is_verified = false;
        prof.status = 'disqualified';
        prof.rejection_reason = disqualificationReason;
        await AsyncStorage.setItem(`dumri_rider_profile_${userId}`, JSON.stringify(prof));
      }

      // 6. Send notification to rider applicant
      await sendUserNotification(userId, {
        type: 'rejection',
        title: '❌ ใบสมัครไม่ผ่านคุณสมบัติ',
        body: `ใบสมัครไรเดอร์ของคุณไม่ผ่านการพิจารณา (${disqualificationReason})`,
        data: { status: 'disqualified', role: 'rider' },
      });
    } catch (err) {
      console.warn('Error disqualifying rider locally:', err);
    }
  }
}
