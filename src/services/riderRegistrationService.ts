import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { UserProfile, RiderProfile } from '../types/database.types';
import { AdminNotificationService } from './adminNotificationService';
import { sendUserNotification } from './notificationService';
import { KycTokenService } from './kycTokenService';
import { StorageUploadService } from './storageUploadService';
import {
  extractOwnKycStoragePath,
  isExistingOwnKycStoragePath,
  isMaskedNationalId,
} from '../utils/kycStoragePath';
import { AuditLogService } from './auditLogService';
import {
  filterOutDisqualifiedPending,
  isDisqualificationReason,
  purgeDisqualifiedUser,
} from './registrationFilter';
import { isSingleRoleApp } from '../config/appVariant';
import { formatAuthErrorMessage } from '../utils/authCopy';

export interface RiderRegisterInput {
  existingUserId?: number;
  existingAuthUid?: string;
  fullName: string;
  phone: string;
  email?: string;
  password?: string;
  nationalId: string;
  licenseNo: string; // บังคับต้องมีใบขับขี่
  vehicleType: string; // 'motorcycle' | 'car' | 'dual'
  vehiclePlate: string;
  vehicleModel?: string;
  zoneId?: number | null;
  zoneName?: string;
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
  passbookPhotoUri?: string;
  licenseExpiryDate?: string;
  idCardExpiryDate?: string;

  // Dual Vehicle Support
  motorcyclePlate?: string;
  motorcycleModel?: string;
  motorcyclePhotoUri?: string;
  motorcycleLicenseNo?: string;
  motorcycleLicensePhotoUri?: string;
  carPlate?: string;
  carModel?: string;
  carPhotoUri?: string;
  carLicenseNo?: string;
  carLicensePhotoUri?: string;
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

    const preservedMaskedNationalId = isMaskedNationalId(input.nationalId)
      ? input.nationalId.trim()
      : null;
    const cleanNationalId = input.nationalId.trim().replace(/[^0-9]/g, '');
    if (!preservedMaskedNationalId && (!cleanNationalId || cleanNationalId.length !== 13)) {
      throw new Error('กรุณาระบุเลขประจำตัวประชาชน 13 หลักให้ถูกต้อง');
    }

    const isDual = input.vehicleType === 'dual';

    // บังคับต้องมีใบขับขี่ตามคำสั่งผู้ใช้งาน
    if (isDual) {
      if (!input.motorcycleLicenseNo?.trim() || !input.motorcycleLicensePhotoUri?.trim()) {
        throw new Error('กรุณาระบุเลขที่และอัปโหลดรูปถ่ายใบขับขี่รถจักรยานยนต์');
      }
      if (!input.carLicenseNo?.trim() || !input.carLicensePhotoUri?.trim()) {
        throw new Error('กรุณาระบุเลขที่และอัปโหลดรูปถ่ายใบขับขี่รถยนต์');
      }
      if (!input.motorcyclePlate?.trim()) {
        throw new Error('กรุณาระบุหมายเลขทะเบียนรถจักรยานยนต์');
      }
      if (!input.carPlate?.trim()) {
        throw new Error('กรุณาระบุหมายเลขทะเบียนรถยนต์');
      }
    } else {
      if (!input.licenseNo || !input.licenseNo.trim()) {
        throw new Error('กรุณาระบุเลขที่ใบอนุญาตขับขี่ (ผู้สมัครไรเดอร์ทุกคนต้องมีใบขับขี่ที่ถูกต้อง)');
      }

      if (!input.driverLicensePhotoUri || !input.driverLicensePhotoUri.trim()) {
        throw new Error('กรุณาอัปโหลดรูปถ่ายใบอนุญาตขับขี่ (ผู้สมัครไรเดอร์ทุกคนต้องมีและแนบรูปถ่ายใบขับขี่เท่านั้น)');
      }

      if (!input.vehiclePlate.trim()) {
        throw new Error('กรุณาระบุหมายเลขทะเบียนรถและจังหวัด');
      }
    }

    if (!input.bankName.trim() || !input.bankAccount.trim()) {
      throw new Error('กรุณาระบุข้อมูลธนาคารและเลขที่บัญชีสำหรับรับเงินโอนค่ารอบ');
    }

    let userId = input.existingUserId && input.existingUserId > 0
      ? input.existingUserId
      : (Date.now() % 90000) + 10000;
    let authUid = input.existingAuthUid || `rider_uid_${userId}`;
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
          p_role: 'rider',
          p_full_name: input.fullName.trim(),
          p_phone: cleanPhone,
          p_email: input.email?.trim() || null,
        }
      );
      if (linkErr) {
        throw new Error(
          formatAuthErrorMessage(
            linkErr.message || 'ไม่สามารถเชื่อมต่อข้อมูลบัญชีไรเดอร์กับระบบได้',
            { expectedRole: 'rider', isSingleRoleApp }
          )
        );
      }
      if (linkedUserId && Number(linkedUserId) > 0) {
        userId = Number(linkedUserId);
      }
    }

    const nowIso = new Date().toISOString();

    const maskedNationalId = preservedMaskedNationalId
      ? preservedMaskedNationalId
      : KycTokenService.maskNationalId(cleanNationalId);
    const userProfile: UserProfile = {
      id: userId,
      auth_uid: authUid,
      phone: cleanPhone,
      full_name: input.fullName.trim(),
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'rider',
      status: 'pending', // Pending admin approval
      // Never leak raw national ID card photo as a public avatar_url (PDPA compliance)
      avatar_url: null,
      created_at: nowIso,
    };

    // Upload real KYC photos to private `kyc-documents` Supabase Storage bucket when authenticated,
    // NEVER silently saving dead local blob:/file: URIs to Supabase!
    const uploadRiderKycOrThrow = async (
      kind: string,
      labelTh: string,
      uri?: string
    ): Promise<string | null> => {
      if (!uri) return null;
      if (isExistingOwnKycStoragePath(uri, userId)) {
        return uri.trim();
      }
      const extractedKycPath = extractOwnKycStoragePath(uri, userId);
      if (extractedKycPath) {
        return extractedKycPath;
      }
      if (/^https?:\/\//i.test(uri)) {
        throw new Error(`ไม่อนุญาตให้ใช้ลิงก์ภายนอกสำหรับ${labelTh} กรุณาถ่ายภาพหรือเลือกรูปจากเครื่อง`);
      }
      try {
        const res = await StorageUploadService.uploadKycDocument(userId, kind, uri);
        return res.path;
      } catch (err: any) {
        if (hasAuthenticatedSession) {
          throw new Error(
            err?.message || `อัปโหลด${labelTh}ไม่สำเร็จ กรุณาลองเลือกรูปใหม่อีกครั้ง`
          );
        }
        return null;
      }
    };

    const uploadedIdCardPath = await uploadRiderKycOrThrow('id_card', 'รูปถ่ายบัตรประชาชน', input.idCardPhotoUri);
    const uploadedPassbookPath = await uploadRiderKycOrThrow('passbook', 'รูปถ่ายหน้าสมุดบัญชี', input.passbookPhotoUri);

    let uploadedLicensePath: string | null = null;
    let uploadedVehiclePath: string | null = null;
    let uploadedMotoLicensePath: string | null = null;
    let uploadedCarLicensePath: string | null = null;
    let uploadedMotoVehiclePath: string | null = null;
    let uploadedCarVehiclePath: string | null = null;

    if (isDual) {
      uploadedMotoLicensePath = await uploadRiderKycOrThrow(
        'driver_license_moto',
        'รูปใบขับขี่รถจักรยานยนต์',
        input.motorcycleLicensePhotoUri
      );
      uploadedCarLicensePath = await uploadRiderKycOrThrow(
        'driver_license_car',
        'รูปใบขับขี่รถยนต์',
        input.carLicensePhotoUri
      );
      uploadedMotoVehiclePath = await uploadRiderKycOrThrow(
        'vehicle_moto',
        'รูปรถจักรยานยนต์',
        input.motorcyclePhotoUri
      );
      uploadedCarVehiclePath = await uploadRiderKycOrThrow(
        'vehicle_car',
        'รูปรถยนต์',
        input.carPhotoUri
      );
      uploadedLicensePath = uploadedMotoLicensePath || uploadedCarLicensePath;
      uploadedVehiclePath = uploadedMotoVehiclePath || uploadedCarVehiclePath;
    } else {
      uploadedLicensePath = await uploadRiderKycOrThrow(
        'driver_license',
        'รูปใบอนุญาตขับขี่',
        input.driverLicensePhotoUri
      );
      uploadedVehiclePath = await uploadRiderKycOrThrow(
        'vehicle',
        'รูปถ่ายยานพาหนะ',
        input.vehiclePhotoUri
      );
    }

    const riderProfile: RiderProfile = {
      user_id: userId,
      national_id: maskedNationalId,
      license_no: isDual ? (input.motorcycleLicenseNo?.trim() || input.carLicenseNo?.trim() || null) : (input.licenseNo?.trim() || null),
      vehicle_type: input.vehicleType || 'motorcycle',
      active_vehicle_type: isDual ? 'motorcycle' : (input.vehicleType === 'car' ? 'car' : 'motorcycle'),
      vehicle_plate: isDual ? (input.motorcyclePlate?.trim() || input.vehiclePlate.trim()) : input.vehiclePlate.trim(),
      vehicle_model: isDual ? (input.motorcycleModel?.trim() || 'รถจักรยานยนต์') : (input.vehicleModel?.trim() || 'รถจักรยานยนต์'),
      motorcycle_plate: isDual ? input.motorcyclePlate?.trim() : (input.vehicleType === 'motorcycle' ? input.vehiclePlate.trim() : null),
      motorcycle_model: isDual ? input.motorcycleModel?.trim() : (input.vehicleType === 'motorcycle' ? input.vehicleModel?.trim() : null),
      motorcycle_photo_url: isDual ? uploadedMotoVehiclePath : (input.vehicleType === 'motorcycle' ? uploadedVehiclePath : null),
      motorcycle_license_no: isDual ? input.motorcycleLicenseNo?.trim() : (input.vehicleType === 'motorcycle' ? input.licenseNo?.trim() : null),
      motorcycle_license_photo_url: isDual ? uploadedMotoLicensePath : (input.vehicleType === 'motorcycle' ? uploadedLicensePath : null),
      car_plate: isDual ? input.carPlate?.trim() : (input.vehicleType === 'car' ? input.vehiclePlate.trim() : null),
      car_model: isDual ? input.carModel?.trim() : (input.vehicleType === 'car' ? input.vehicleModel?.trim() : null),
      car_photo_url: isDual ? uploadedCarVehiclePath : (input.vehicleType === 'car' ? uploadedVehiclePath : null),
      car_license_no: isDual ? input.carLicenseNo?.trim() : (input.vehicleType === 'car' ? input.licenseNo?.trim() : null),
      car_license_photo_url: isDual ? uploadedCarLicensePath : (input.vehicleType === 'car' ? uploadedLicensePath : null),
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
      bank_account_name: input.bankAccountName.trim() || null,
      zone_id: input.zoneId ?? null,
      zone: input.zoneName || 'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)',
      is_online: false,
      is_verified: false,
      rating_avg: 0,
      rating_count: 0,
      completed_jobs: 0,
      total_earned: 0,
      id_card_photo_url: uploadedIdCardPath,
      driver_license_photo_url: uploadedLicensePath,
      passbook_photo_url: uploadedPassbookPath,
      id_card_token: input.idCardPhotoUri
        ? KycTokenService.tokenizeVerificationDocument('id_card', input.idCardPhotoUri, userId, cleanNationalId)
        : null,
      driver_license_token: input.driverLicensePhotoUri
        ? KycTokenService.tokenizeVerificationDocument('driver_license', input.driverLicensePhotoUri, userId, input.licenseNo)
        : null,
      vehicle_photo_url: uploadedVehiclePath,
      license_expiry_date: input.licenseExpiryDate || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      id_card_expiry_date: input.idCardExpiryDate || new Date(Date.now() + 730 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    };

    // Rider Partner Agreement Record
    const riderContract = {
      user_id: userId,
      full_name: input.fullName.trim(),
      national_id: maskedNationalId,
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
          title: '🎁 โบนัสพิเศษสะสมเที่ยววิ่ง (Rider Bonus Wallet)',
          description: 'งานเดี่ยวยอดสินค้า ≥ 100 บาท ครบทุก 2 งาน รับโบนัส +1 บาท และงานพ่วงหลายร้าน (2–5 ร้าน) รับโบนัส +1 บาททันทีทุกงาน โอนเข้าบัญชีทุกสิ้นเดือนหรือโยกเข้ากระเป๋าเติมเงินรับงานเงินสดได้ทันที (0฿)',
        },
        {
          title: '💸 กระเป๋าเติมเงินรับงานเงินสด (Prepaid 100%) & ถอนเงินรอบ T+1',
          description: 'ไม่มีเครดิตฉุกเฉินหรือวงเงินติดลบ งานพร้อมเพย์ QR ใช้ยอด 0฿ รับได้ทันที ส่วนงานเงินสดต้องเติมเงินล่วงหน้าหรือโยกค่ารอบวันนี้ฟรี 0฿ และถอนเงินรายได้ในยอดก่อนสรุปรายวันได้ตลอดเวลา (ยอดวันนี้ถอนได้พรุ่งนี้)',
        },
        {
          title: '🛡️ มาตรฐานความปลอดภัย & สุภาพในการบริการ',
          description: 'ผู้ขับขี่ต้องมีใบขับขี่ถูกต้อง สวมหมวกนิรภัยขณะขับขี่ และส่งมอบอาหารให้อยู่ในสภาพสมบูรณ์ที่สุด',
        },
        {
          title: '🔒 คุ้มครองและลบทำลายภาพเอกสาร KYC อัตโนมัติหลังอนุมัติ (PDPA Data Minimization)',
          description: 'เอกสารยืนยันตัวตนอัปโหลดแบบเข้ารหัสในพื้นที่ส่วนตัวเพื่อให้แอดมินตรวจสอบเท่านั้น และระบบจะลบไฟล์ภาพทิ้งถาวรอัตโนมัติทันทีที่อนุมัติ/ปฏิเสธคำขอ (หรือภายใน 14 วันหากคำขอค้าง)',
        },
        {
          title: '⚠️ ตรวจสอบอายุบัตรและการแจ้งเตือนแอดมิน (Document Expiry Watcher)',
          description: 'ไรเดอร์ต้องมีใบขับขี่และบัตรประชาชนที่ยังไม่หมดอายุ หากบัตรหมดอายุระบบจะส่งการแจ้งเตือนไปยังผู้ดูแลระบบทันทีเพื่อระงับการรับงานชั่วคราวจนกว่าจะอัปเดตเอกสาร',
        },
        {
          title: '🕒 บันทึกประวัติการใช้งานและ Log 3 เดือน (Audit Log Retention)',
          description: 'ระบบจัดเก็บบันทึกประวัติการใช้งานและธุรกรรมทั้งหมดเป็นเวลา 3 เดือน (90 วัน) ตาม พ.ร.บ. คอมพิวเตอร์ฯ และลบทำลายอย่างถาวรเมื่อพ้นกำหนด',
        },
      ],
      bank_account_holder: input.bankAccountName.trim(),
      bank_name: input.bankName.trim(),
      bank_account: input.bankAccount.trim(),
    };

    // Log the registration event into Audit Log (Retention 90 days)
    AuditLogService.logActivity({
      category: 'AUTH',
      action: 'สมัครเป็นไรเดอร์พาร์ทเนอร์',
      details: `ไรเดอร์ ${input.fullName.trim()} (${cleanPhone}, ทะเบียน ${input.vehiclePlate.trim()}) ส่งใบสมัครพร้อมยอมรับสัญญาและนโยบายความเป็นส่วนตัว`,
      userId,
      userRole: 'rider',
      userName: input.fullName.trim(),
    }).catch(() => {});

    // 1b. Persist real rider_profiles row in Supabase under authenticated user_id
    try {
      if (!hasAuthenticatedSession) {
        await supabase.rpc('fn_register_profile', {
          p_full_name: input.fullName.trim(),
          p_phone: cleanPhone,
          p_role: 'rider',
          p_email: input.email?.trim() || undefined,
        });
      }

      const { error: rpErr } = await supabase.from('rider_profiles').upsert(
        {
          user_id: userId,
          national_id: maskedNationalId,
          license_no: riderProfile.license_no,
          vehicle_plate: riderProfile.vehicle_plate,
          vehicle_type: riderProfile.vehicle_type,
          active_vehicle_type: riderProfile.active_vehicle_type ?? null,
          vehicle_model: riderProfile.vehicle_model,
          bank_name: riderProfile.bank_name,
          bank_account: riderProfile.bank_account,
          bank_account_name: riderProfile.bank_account_name ?? null,
          zone_id: riderProfile.zone_id,
          zone: riderProfile.zone,
          id_card_photo_url: riderProfile.id_card_photo_url,
          driver_license_photo_url: riderProfile.driver_license_photo_url,
          vehicle_photo_url: riderProfile.vehicle_photo_url,
          passbook_photo_url: riderProfile.passbook_photo_url ?? null,
          motorcycle_plate: riderProfile.motorcycle_plate ?? null,
          motorcycle_model: riderProfile.motorcycle_model ?? null,
          motorcycle_photo_url: riderProfile.motorcycle_photo_url ?? null,
          motorcycle_license_no: riderProfile.motorcycle_license_no ?? null,
          motorcycle_license_photo_url: riderProfile.motorcycle_license_photo_url ?? null,
          car_plate: riderProfile.car_plate ?? null,
          car_model: riderProfile.car_model ?? null,
          car_photo_url: riderProfile.car_photo_url ?? null,
          car_license_no: riderProfile.car_license_no ?? null,
          car_license_photo_url: riderProfile.car_license_photo_url ?? null,
        },
        { onConflict: 'user_id' }
      );
      if (rpErr && hasAuthenticatedSession) {
        throw new Error(`บันทึกข้อมูลไรเดอร์ไม่สำเร็จ: ${rpErr.message}`);
      }
    } catch (err: any) {
      if (hasAuthenticatedSession) {
        throw err;
      }
      console.warn('Supabase rider registration background note:', err?.message);
    }

    // 2. Save to pending admin queue in AsyncStorage (masked PII & tokenized KYC refs only)
    const maskBankAccount = (raw: string): string => {
      const digits = String(raw || '').replace(/[^0-9]/g, '');
      if (!digits) return '';
      if (digits.length <= 4) return '*'.repeat(digits.length);
      return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
    };
    const maskedBankAccount = maskBankAccount(input.bankAccount.trim());
    const localRiderProfile: RiderProfile = {
      ...riderProfile,
      bank_account: maskedBankAccount,
    };
    const localRiderContract = {
      ...riderContract,
      bank_account: maskedBankAccount,
    };

    const pendingItem = {
      user_id: userId,
      full_name: input.fullName.trim(),
      phone: cleanPhone,
      email: input.email?.trim() || `${cleanPhone}@dumri.app`,
      role: 'rider',
      created_at: nowIso,
      title: `${input.fullName.trim()} (ไรเดอร์ใหม่)`,
      info: `บัตร ${maskedNationalId} · ${input.vehicleModel || input.vehicleType} (${input.vehiclePlate.trim()}) · โซน ${input.zoneName}`,
      bank_name: input.bankName.trim(),
      bank_account: maskedBankAccount,
      bank_account_name: input.bankAccountName.trim() || null,
      bank: `${input.bankName.trim()} (${maskedBankAccount})${input.bankAccountName.trim() ? ` · ${input.bankAccountName.trim()}` : ''}`,
      id_card: maskedNationalId,
      vehicle_plate: input.vehiclePlate.trim(),
      vehicle_type: input.vehicleType,
      vehicle_model: input.vehicleModel?.trim() || '-',
      zone: input.zoneName,
      license_no: KycTokenService.maskLicenseNumber(input.licenseNo?.trim() || ''),
      gps_lat: input.gpsLat || null,
      gps_lng: input.gpsLng || null,
      detected_address: input.detectedAddress || null,
      id_card_photo_url: riderProfile.id_card_photo_url,
      driver_license_photo_url: riderProfile.driver_license_photo_url,
      vehicle_photo_url: riderProfile.vehicle_photo_url,
      passbook_photo_url: riderProfile.passbook_photo_url,
      active_vehicle_type: riderProfile.active_vehicle_type,
      motorcycle_plate: riderProfile.motorcycle_plate,
      motorcycle_model: riderProfile.motorcycle_model,
      motorcycle_photo_url: riderProfile.motorcycle_photo_url,
      motorcycle_license_no: riderProfile.motorcycle_license_no,
      motorcycle_license_photo_url: riderProfile.motorcycle_license_photo_url,
      car_plate: riderProfile.car_plate,
      car_model: riderProfile.car_model,
      car_photo_url: riderProfile.car_photo_url,
      car_license_no: riderProfile.car_license_no,
      car_license_photo_url: riderProfile.car_license_photo_url,
      rider_profile: localRiderProfile,
      contract: localRiderContract,
    };

    try {
      const rawPending = await AsyncStorage.getItem(STORAGE_KEY_PENDING_RIDERS);
      const list = rawPending ? JSON.parse(rawPending) : [];
      const idx = list.findIndex(
        (r: any) =>
          r.user_id === userId ||
          (cleanNationalId && r.id_card === cleanNationalId) ||
          (cleanPhone && r.phone === cleanPhone)
      );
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
        const filtered = rejList.filter(
          (item: any) =>
            item.user_id !== userId &&
            item.phone !== cleanPhone &&
            item.id_card !== cleanNationalId
        );
        await AsyncStorage.setItem('dumri_rejected_applications', JSON.stringify(filtered));
      }

      // Set active pending profile (masked sensitive fields only)
      await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(userProfile));
      await AsyncStorage.setItem('dumri_rider_contract', JSON.stringify(localRiderContract));
      await AsyncStorage.setItem(`dumri_rider_profile_${userId}`, JSON.stringify(localRiderProfile));

      // Save to registered users registry for authentication
      const rawReg = await AsyncStorage.getItem('dumri_registered_users_v1');
      const regList = rawReg ? JSON.parse(rawReg) : [];
      const filteredUsers = Array.isArray(regList) ? regList.filter((u: any) => u.phone !== cleanPhone) : [];
      filteredUsers.push(userProfile);
      await AsyncStorage.setItem('dumri_registered_users_v1', JSON.stringify(filteredUsers));

      // 3. Dispatch real-time alert and notification to targeted zone Verifiers + Super Admin
      await AdminNotificationService.notifyNewRider({
        userId,
        fullName: input.fullName.trim(),
        phone: cleanPhone,
        licenseNo: input.licenseNo?.trim(),
        vehiclePlate: input.vehiclePlate.trim(),
        vehicleType: input.vehicleType,
        vehicleModel: input.vehicleModel?.trim(),
        zone: input.zoneName,
        zoneId: riderProfile.zone_id,
        detectedAddress: input.detectedAddress || null,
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
      const parsed = raw ? JSON.parse(raw) : [];
      return await filterOutDisqualifiedPending(Array.isArray(parsed) ? parsed : [], 'rider');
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

      // Notify rider locally (authoritative DB notification is inserted by fn_admin_verify_user)
      await sendUserNotification(userId, {
        type: 'approval',
        title: '🎉 บัญชีไรเดอร์ของคุณได้รับการอนุมัติแล้ว!',
        body: 'ยินดีต้อนรับสู่ทีมจัดส่ง Dumri Delivery บัญชีของคุณพร้อมเปิดสถานะออนไลน์เพื่อรับงานแล้วครับ',
        data: { status: 'active', is_verified: true, role: 'rider' },
        skipDbInsert: true,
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

      // If reason indicates disqualification/cancellation, purge completely instead of setting needs_revision!
      if (isDisqualificationReason(cleanReason)) {
        await this.disqualifyRider(userId, cleanReason);
        return;
      }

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

      // 5. Send notification to rider applicant (local cache; DB notification inserted by RPC)
      await sendUserNotification(userId, {
        type: 'rejection',
        title: '⚠️ ใบสมัครไรเดอร์ไม่ผ่านการอนุมัติ / ขอให้แก้ไขเอกสาร',
        body: `เหตุผล: ${cleanReason} กรุณาตรวจสอบและอัปโหลดรูปถ่ายเอกสารใหม่เพื่อส่งใหม่อีกครั้ง`,
        data: { status: 'rejected', rejection_reason: cleanReason, role: 'rider' },
        skipDbInsert: true,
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

      // Purge completely from pending & rejected queues and record in disqualified archive
      await purgeDisqualifiedUser(userId, 'rider', disqualificationReason);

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
        skipDbInsert: true,
      });
    } catch (err) {
      console.warn('Error disqualifying rider locally:', err);
    }
  }
}
