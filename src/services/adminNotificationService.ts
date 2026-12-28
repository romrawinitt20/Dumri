import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { scheduleLocalNotificationSafe } from './notificationService';
import { AdminManagementService } from './adminManagementService';
import { resolveAdminNotificationRoute } from '../utils/notificationDeepLink';
import {
  doesLocationMatchZoneFilter,
  isLocationInAdminScope,
  resolveGeographyFromInput,
} from '../constants/thaiGeography';
import type {
  AdminAccountRecord,
  AdminCapability,
  SuperAdminZoneFilter,
} from '../types/database.types';

export type AdminNotificationType =
  | 'merchant_registration'
  | 'rider_registration'
  | 'merchant_change_request'
  | 'rider_change_request'
  | 'payment_slip'
  | 'withdrawal_request'
  | 'rider_credit_topup'
  | 'refund_request'
  | 'sos_incident'
  | 'complaint_ticket'
  | 'rider_document_expired'
  | 'general';

export interface AdminNotificationGeo {
  zone_id?: number | null;
  zone_name?: string | null;
  province_code?: string | null;
  province_name?: string | null;
  district_code?: string | null;
  district_name?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export interface AdminNotification {
  id: string;
  type: AdminNotificationType;
  required_capability?: AdminCapability;
  title: string;
  body: string;
  data?: any;
  geo?: AdminNotificationGeo;
  target_admin_ids?: number[];
  read_by_admin_ids?: number[];
  created_at: string;
  is_read: boolean;
  action_url?: string;
}

export const STORAGE_KEY_ADMIN_NOTIFS = 'dumri_admin_notifications';

export type AdminNotifListener = () => void;
const notifListeners: Set<AdminNotifListener> = new Set();

export function getRequiredCapabilityForNotificationType(
  type: AdminNotificationType
): AdminCapability {
  switch (type) {
    case 'withdrawal_request':
    case 'rider_credit_topup':
    case 'refund_request':
      return 'approve_withdrawals';
    case 'complaint_ticket':
    case 'sos_incident':
      return 'handle_complaints';
    case 'general':
      return 'view_overview';
    case 'merchant_registration':
    case 'rider_registration':
    case 'merchant_change_request':
    case 'rider_change_request':
    case 'payment_slip':
    default:
      return 'verify_entities';
  }
}

function buildEffectiveGeo(notif: Partial<AdminNotification>): AdminNotificationGeo {
  const rawGeo = notif.geo || {};
  const d = notif.data || {};
  const input = {
    zone_id: rawGeo.zone_id ?? d.zone_id ?? d.zoneId ?? null,
    zone_name: rawGeo.zone_name ?? d.zone_name ?? d.zone ?? null,
    province_name: rawGeo.province_name ?? d.province_name ?? d.provinceName ?? null,
    district_name: rawGeo.district_name ?? d.district_name ?? d.districtName ?? null,
    address:
      rawGeo.address ??
      d.addressText ??
      d.address_text ??
      d.detectedAddress ??
      d.locationText ??
      d.address ??
      null,
    lat: rawGeo.lat ?? d.lat ?? d.gpsLat ?? null,
    lng: rawGeo.lng ?? d.lng ?? d.gpsLng ?? null,
  };
  const resolved = resolveGeographyFromInput(input);
  return {
    zone_id: rawGeo.zone_id ?? resolved.zone_id,
    zone_name: rawGeo.zone_name ?? resolved.zone_name,
    province_code: rawGeo.province_code ?? resolved.province_code,
    province_name: rawGeo.province_name ?? resolved.province_name,
    district_code: rawGeo.district_code ?? resolved.district_code,
    district_name: rawGeo.district_name ?? resolved.district_name,
    address: input.address,
    lat: input.lat,
    lng: input.lng,
  };
}

export function isNotificationVisibleToAdmin(
  admin: AdminAccountRecord | null | undefined,
  notif: AdminNotification
): boolean {
  if (!admin || !admin.is_active || admin.account_status !== 'active') {
    return false;
  }

  // Super Admin strictly sees EVERY notification across all roles & zones
  if (admin.sub_role === 'super_admin') {
    return true;
  }

  const reqCap =
    notif.required_capability || getRequiredCapabilityForNotificationType(notif.type);

  // Enforce strict role separation (e.g. payout only Super Admin, complaint only Support, verify only Verifier)
  if (!AdminManagementService.hasCapability(admin, reqCap)) {
    return false;
  }

  // Enforce strict geographic zone isolation (default-deny for unlocated or other-zone notifications)
  const effectiveGeo = buildEffectiveGeo(notif);
  return isLocationInAdminScope(admin, effectiveGeo);
}

export function isNotificationReadForAdmin(
  admin: AdminAccountRecord | null | undefined,
  notif: AdminNotification
): boolean {
  if (!admin) return notif.is_read;
  if (Array.isArray(notif.read_by_admin_ids)) {
    return notif.read_by_admin_ids.includes(admin.user_id);
  }
  return admin.sub_role === 'super_admin' ? Boolean(notif.is_read) : false;
}

const EXPIRED_DOC_CHECK_TTL_MS = 15 * 60_000;
let lastExpiredDocCheckAt = 0;
let lastExpiredDocCheckResult: {
  expiredCount: number;
  expiredRiders: Array<{
    riderId: number;
    fullName: string;
    docType: 'driving_license' | 'id_card';
    expiryDate: string;
  }>;
} = { expiredCount: 0, expiredRiders: [] };

export class AdminNotificationService {
  static subscribe(listener: AdminNotifListener): () => void {
    notifListeners.add(listener);
    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync_admin_notifs') listener();
      };
      handleCustom = () => listener();
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_admin_notifs_event' as any, handleCustom);
    }

    return () => {
      notifListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) window.removeEventListener('dumri_admin_notifs_event' as any, handleCustom);
      }
    };
  }

  private static emitChange() {
    notifListeners.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.warn('AdminNotif listener error:', e);
      }
    });
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('dumri_admin_notifs_event'));
        window.localStorage.setItem('dumri_cross_tab_sync_admin_notifs', String(Date.now()));
      } catch {}
    }
  }

  /**
   * Resolve exact recipient admin user IDs matching this notification's role + geography (+ Super Admin).
   */
  static async resolveTargetAdminIds(notif: AdminNotification): Promise<number[]> {
    try {
      const admins = await AdminManagementService.getAllAdmins();
      const matched = admins
        .filter((adm) => isNotificationVisibleToAdmin(adm, notif))
        .map((adm) => adm.user_id);
      return matched;
    } catch {
      return [];
    }
  }

  /**
   * Send notification when a new merchant completes registration (routes to zone Verifiers + Super Admin)
   */
  static async notifyNewMerchant(params: {
    userId: number;
    fullName: string;
    phone: string;
    shopName: string;
    category: string;
    bankName: string;
    bankAccount: string;
    storefrontPhotoUri?: string;
    addressText?: string | null;
    zoneId?: number | null;
    provinceName?: string | null;
    districtName?: string | null;
    lat?: number | null;
    lng?: number | null;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const geo = buildEffectiveGeo({
      geo: {
        zone_id: params.zoneId,
        province_name: params.provinceName,
        district_name: params.districtName,
        address: params.addressText || params.shopName,
        lat: params.lat,
        lng: params.lng,
      },
    });
    const zoneTag = geo.district_name || geo.province_name || 'รอระบุโซน';

    const notif: AdminNotification = {
      id: `notif_m_${Date.now()}_${params.userId}`,
      type: 'merchant_registration',
      required_capability: 'verify_entities',
      title: `🚨 ร้านค้าใหม่รออนุมัติ (${zoneTag}): ${params.shopName}`,
      body: `ร้าน "${params.shopName}" (${params.fullName}, โทร: ${params.phone}) ส่งใบสมัครพร้อมภาพถ่ายหน้าร้านและสัญญารับ GP ขั้นบันได (5%-10%) รอตรวจสอบและอนุมัติ`,
      data: {
        userId: params.userId,
        shopName: params.shopName,
        fullName: params.fullName,
        phone: params.phone,
        category: params.category,
        bank: `${params.bankName} (${params.bankAccount})`,
        storefrontPhotoUri: params.storefrontPhotoUri,
        addressText: params.addressText || null,
        zoneId: geo.zone_id,
        created_at: nowIso,
      },
      geo,
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=merchants',
    };

    return await this.saveAndDispatch(notif);
  }

  /**
   * Send notification when a new rider registers (routes to zone Verifiers + Super Admin)
   */
  static async notifyNewRider(params: {
    userId: number;
    fullName: string;
    phone: string;
    licenseNo?: string;
    vehiclePlate: string;
    vehicleType?: string;
    vehicleModel?: string;
    zone?: string;
    zoneId?: number | null;
    detectedAddress?: string | null;
    gpsLat?: number;
    gpsLng?: number;
    driverLicensePhotoUri?: string;
    idCardPhotoUri?: string;
    vehiclePhotoUri?: string;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const geo = buildEffectiveGeo({
      geo: {
        zone_id: params.zoneId,
        zone_name: params.zone,
        address: params.detectedAddress || params.zone,
        lat: params.gpsLat,
        lng: params.gpsLng,
      },
    });
    const zoneTag = geo.district_name || geo.province_name || params.zone || 'รอระบุโซน';

    const notif: AdminNotification = {
      id: `notif_r_${Date.now()}_${params.userId}`,
      type: 'rider_registration',
      required_capability: 'verify_entities',
      title: `🛵 ไรเดอร์ใหม่รออนุมัติ (${zoneTag}): ${params.fullName}`,
      body: `ไรเดอร์ ${params.fullName} (${params.phone}, ทะเบียน ${params.vehiclePlate}) แนบรูปถ่ายใบขับขี่ (เลขที่ ${params.licenseNo || '-'}) โซน ${zoneTag} รอตรวจสอบและอนุมัติ`,
      data: {
        userId: params.userId,
        fullName: params.fullName,
        phone: params.phone,
        licenseNo: params.licenseNo,
        vehiclePlate: params.vehiclePlate,
        vehicleType: params.vehicleType,
        vehicleModel: params.vehicleModel,
        zone: params.zone,
        detectedAddress: params.detectedAddress || null,
        gpsLat: params.gpsLat,
        gpsLng: params.gpsLng,
        driverLicensePhotoUri: params.driverLicensePhotoUri,
        idCardPhotoUri: params.idCardPhotoUri,
        vehiclePhotoUri: params.vehiclePhotoUri,
        created_at: nowIso,
      },
      geo,
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=riders',
    };

    return await this.saveAndDispatch(notif);
  }

  /**
   * Send notification when a merchant requests critical profile updates (routes to zone Verifiers + Super Admin)
   */
  static async notifyMerchantChangeRequest(params: {
    requestId: string;
    merchantId: number;
    shopName: string;
    ownerName: string;
    phone: string;
    bankName: string;
    bankAccount: string;
    changedFields: string[];
    zoneId?: number | null;
    addressText?: string | null;
    provinceName?: string | null;
    districtName?: string | null;
    lat?: number | null;
    lng?: number | null;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const geo = buildEffectiveGeo({
      geo: {
        zone_id: params.zoneId,
        province_name: params.provinceName,
        district_name: params.districtName,
        address: params.addressText || params.shopName,
        lat: params.lat,
        lng: params.lng,
      },
    });
    const zoneTag = geo.district_name || geo.province_name || 'เฉพาะโซน';

    const notif: AdminNotification = {
      id: `notif_chg_${Date.now()}_${params.merchantId}`,
      type: 'merchant_change_request',
      required_capability: 'verify_entities',
      title: `📝 ร้านค้าขอแก้ข้อมูลสำคัญ (${zoneTag}): ${params.shopName}`,
      body: `ร้าน "${params.shopName}" ขอแก้ไข ${params.changedFields.join(', ')} (โทร: ${params.phone}, บัญชี: ${params.bankName} ${params.bankAccount}) รอตรวจสอบและอนุมัติ`,
      data: {
        requestId: params.requestId,
        merchantId: params.merchantId,
        shopName: params.shopName,
        ownerName: params.ownerName,
        phone: params.phone,
        bankName: params.bankName,
        bankAccount: params.bankAccount,
        changedFields: params.changedFields,
        addressText: params.addressText || null,
        zoneId: geo.zone_id,
        created_at: nowIso,
      },
      geo,
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=merchant_edits',
    };

    return await this.saveAndDispatch(notif);
  }

  /**
   * Send notification when a rider requests critical profile updates (routes to zone Verifiers + Super Admin)
   */
  static async notifyRiderChangeRequest(params: {
    requestId: string;
    riderId: number;
    riderName: string;
    phone: string;
    licenseNo?: string;
    vehiclePlate: string;
    bankName: string;
    bankAccount: string;
    changedFields: string[];
    zoneId?: number | null;
    zone?: string | null;
    addressText?: string | null;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const geo = buildEffectiveGeo({
      geo: {
        zone_id: params.zoneId,
        zone_name: params.zone,
        address: params.addressText || params.zone || params.vehiclePlate,
      },
    });
    const zoneTag = geo.district_name || geo.province_name || 'เฉพาะโซน';

    const notif: AdminNotification = {
      id: `notif_rchg_${Date.now()}_${params.riderId}`,
      type: 'rider_change_request',
      required_capability: 'verify_entities',
      title: `🛵 ไรเดอร์ขอแก้ข้อมูลสำคัญ (${zoneTag}): ${params.riderName}`,
      body: `ไรเดอร์ "${params.riderName}" ขอแก้ไข ${params.changedFields.join(', ')} (โทร: ${params.phone}, ทะเบียน: ${params.vehiclePlate}, บัญชี: ${params.bankName} ${params.bankAccount}) รอตรวจสอบและอนุมัติ`,
      data: {
        requestId: params.requestId,
        riderId: params.riderId,
        riderName: params.riderName,
        phone: params.phone,
        licenseNo: params.licenseNo,
        vehiclePlate: params.vehiclePlate,
        bankName: params.bankName,
        bankAccount: params.bankAccount,
        changedFields: params.changedFields,
        zone: params.zone || null,
        zoneId: geo.zone_id,
        created_at: nowIso,
      },
      geo,
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=rider_edits',
    };

    return await this.saveAndDispatch(notif);
  }

  /**
   * Send notification when a withdrawal request is submitted (STRICTLY Super Admin only)
   */
  static async notifyNewWithdrawal(params: {
    withdrawalId: string;
    requesterType: 'rider' | 'merchant';
    requesterName: string;
    amount: number;
    bankName: string;
    accountNumber: string;
    zoneId?: number | null;
    zoneName?: string | null;
    locationText?: string | null;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const typeLabel = params.requesterType === 'rider' ? '🛵 ไรเดอร์' : '🏪 ร้านค้า';
    const geo = buildEffectiveGeo({
      geo: {
        zone_id: params.zoneId,
        zone_name: params.zoneName,
        address: params.locationText || params.zoneName,
      },
    });

    const notif: AdminNotification = {
      id: `notif_w_${Date.now()}_${params.withdrawalId}`,
      type: 'withdrawal_request',
      required_capability: 'approve_withdrawals',
      title: `💸 ${typeLabel} แจ้งถอนเงิน: ฿${params.amount.toLocaleString()}`,
      body: `${params.requesterName} แจ้งถอนเงิน ฿${params.amount.toLocaleString()} โอนเข้า ${params.bankName} (${params.accountNumber}) · เฉพาะ Super Admin`,
      data: {
        withdrawalId: params.withdrawalId,
        requesterType: params.requesterType,
        requesterName: params.requesterName,
        amount: params.amount,
        bankName: params.bankName,
        accountNumber: params.accountNumber,
        zone_name: geo.zone_name,
        created_at: nowIso,
      },
      geo,
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=withdrawals',
    };

    return await this.saveAndDispatch(notif);
  }

  /**
   * Send notification when a complaint/dispute ticket is created (routes strictly to zone Support + Super Admin)
   */
  static async notifyNewComplaint(params: {
    complaintId: number;
    ticketCode: string;
    subject: string;
    categoryLabel: string;
    reporterName: string;
    orderNo?: string | null;
    zoneId?: number | null;
    zoneName?: string | null;
    provinceName?: string | null;
    districtName?: string | null;
    addressText?: string | null;
    lat?: number | null;
    lng?: number | null;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const geo = buildEffectiveGeo({
      geo: {
        zone_id: params.zoneId,
        zone_name: params.zoneName,
        province_name: params.provinceName,
        district_name: params.districtName,
        address: params.addressText || params.zoneName,
        lat: params.lat ?? null,
        lng: params.lng ?? null,
      },
    });
    const zoneTag = geo.district_name || geo.province_name || params.zoneName || 'ในโซน';

    const notif: AdminNotification = {
      id: `notif_cmp_${params.complaintId}_${Date.now()}`,
      type: 'complaint_ticket',
      required_capability: 'handle_complaints',
      title: `📣 เรื่องร้องเรียนใหม่ (${zoneTag}): ${params.subject}`,
      body: `${params.reporterName} แจ้งเรื่อง${params.categoryLabel}${params.orderNo ? ` · ออเดอร์ ${params.orderNo}` : ''}`,
      data: {
        complaint_id: params.complaintId,
        ticket_code: params.ticketCode,
        zone_name: geo.zone_name,
        province_name: geo.province_name,
        district_name: geo.district_name,
        created_at: nowIso,
      },
      geo,
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/complaints',
    };

    return await this.saveAndDispatch(notif);
  }

  /**
   * Send notification when a rider's document (ID card or Driving License) has expired
   * "เมื่อบัตรหมดอายุถึงแจ้งเตือนที่แอดมินว่าบัตรของไรเดอคนนี้หมดอายุแล้ว"
   */
  static async notifyRiderDocumentExpired(params: {
    riderId: number;
    fullName: string;
    phone: string;
    vehiclePlate: string;
    documentType: 'driving_license' | 'id_card';
    documentNumber: string;
    expiryDate: string;
    zoneId?: number | null;
    zoneName?: string | null;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const docName = params.documentType === 'driving_license' ? 'ใบอนุญาตขับขี่' : 'บัตรประจำตัวประชาชน';
    const notifId = `notif_exp_${params.riderId}_${params.documentType}_${params.expiryDate}`;

    // Prevent duplicate alert spam
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ADMIN_NOTIFS);
      const existing: AdminNotification[] = raw ? JSON.parse(raw) : [];
      const alreadyNotified = existing.some(
        (n) =>
          n.id === notifId ||
          (n.data?.riderId === params.riderId &&
            n.data?.documentType === params.documentType &&
            n.type === 'rider_document_expired')
      );
      if (alreadyNotified) {
        return existing.find(
          (n) => n.data?.riderId === params.riderId && n.type === 'rider_document_expired'
        )!;
      }
    } catch {}

    const geo = buildEffectiveGeo({
      geo: {
        zone_id: params.zoneId,
        zone_name: params.zoneName,
        address: params.zoneName || 'ไม่ระบุโซน',
      },
    });

    const notif: AdminNotification = {
      id: notifId,
      type: 'rider_document_expired',
      required_capability: 'verify_entities',
      title: `⚠️ บัตรของไรเดอร์หมดอายุแล้ว (${params.fullName})`,
      body: `บัตร${docName} ของไรเดอร์ ${params.fullName} (เบอร์: ${params.phone}, ทะเบียน: ${params.vehiclePlate}) เลขที่ ${params.documentNumber} หมดอายุแล้วเมื่อ ${params.expiryDate} กรุณาตรวจสอบหรือระงับการรับงานชั่วคราวเพื่อความปลอดภัย`,
      data: {
        riderId: params.riderId,
        fullName: params.fullName,
        phone: params.phone,
        vehiclePlate: params.vehiclePlate,
        documentType: params.documentType,
        documentNumber: params.documentNumber,
        expiryDate: params.expiryDate,
        created_at: nowIso,
      },
      geo,
      created_at: nowIso,
      is_read: false,
      action_url: `/(admin)/verify?tab=riders&riderId=${params.riderId}`,
    };

    return await this.saveAndDispatch(notif);
  }

  /**
   * Scan live Supabase `rider_profiles` for expired documents and notify admins automatically.
   * Returns cleanly with 0 alerts when there are no expired documents or no riders yet.
   */
  static async checkAndNotifyExpiredRiderDocuments(): Promise<{
    expiredCount: number;
    expiredRiders: Array<{
      riderId: number;
      fullName: string;
      docType: 'driving_license' | 'id_card';
      expiryDate: string;
    }>;
  }> {
    const nowMs = Date.now();
    if (lastExpiredDocCheckAt > 0 && nowMs - lastExpiredDocCheckAt < EXPIRED_DOC_CHECK_TTL_MS) {
      return lastExpiredDocCheckResult;
    }

    const today = new Date().toISOString().split('T')[0];
    const expiredList: Array<{
      riderId: number;
      fullName: string;
      docType: 'driving_license' | 'id_card';
      expiryDate: string;
    }> = [];

    try {
      const { data: riderRows, error } = await supabase
        .from('rider_profiles')
        .select(
          'user_id, vehicle_plate, zone_id, zone, license_no, national_id, license_expiry_date, id_card_expiry_date'
        )
        .limit(500);

      if (error || !Array.isArray(riderRows) || riderRows.length === 0) {
        if (!error) {
          lastExpiredDocCheckAt = nowMs;
          lastExpiredDocCheckResult = { expiredCount: 0, expiredRiders: [] };
        }
        return { expiredCount: 0, expiredRiders: [] };
      }

      const candidates = (riderRows as any[]).filter((row) => {
        const licExp = typeof row.license_expiry_date === 'string' ? row.license_expiry_date.slice(0, 10) : '';
        const idExp = typeof row.id_card_expiry_date === 'string' ? row.id_card_expiry_date.slice(0, 10) : '';
        return (licExp && licExp < today) || (idExp && idExp < today);
      });

      if (candidates.length === 0) {
        lastExpiredDocCheckAt = nowMs;
        lastExpiredDocCheckResult = { expiredCount: 0, expiredRiders: [] };
        return { expiredCount: 0, expiredRiders: [] };
      }

      const userIds = candidates.map((r) => Number(r.user_id)).filter((id) => Number.isFinite(id) && id > 0);
      const userMap = new Map<number, { full_name?: string | null; phone?: string | null }>();
      if (userIds.length > 0) {
        const { data: usersData } = await supabase
          .from('users')
          .select('id, full_name, phone')
          .in('id', userIds);
        if (Array.isArray(usersData)) {
          usersData.forEach((u: any) => userMap.set(Number(u.id), u));
        }
      }

      for (const r of candidates) {
        const riderId = Number(r.user_id);
        const userInfo = userMap.get(riderId);
        const fullName = String(userInfo?.full_name || `ไรเดอร์ #${riderId}`);
        const phone = String(userInfo?.phone || '');
        const vehiclePlate = String(r.vehicle_plate || '-');
        const zoneId = r.zone_id != null ? Number(r.zone_id) : null;
        const zoneName = r.zone ? String(r.zone) : null;

        const licExp = typeof r.license_expiry_date === 'string' ? r.license_expiry_date.slice(0, 10) : '';
        if (licExp && licExp < today) {
          expiredList.push({
            riderId,
            fullName,
            docType: 'driving_license',
            expiryDate: licExp,
          });
          await this.notifyRiderDocumentExpired({
            riderId,
            fullName,
            phone,
            vehiclePlate,
            documentType: 'driving_license',
            documentNumber: String(r.license_no || '-'),
            expiryDate: licExp,
            zoneId,
            zoneName,
          });
        }

        const idExp = typeof r.id_card_expiry_date === 'string' ? r.id_card_expiry_date.slice(0, 10) : '';
        if (idExp && idExp < today) {
          expiredList.push({
            riderId,
            fullName,
            docType: 'id_card',
            expiryDate: idExp,
          });
          await this.notifyRiderDocumentExpired({
            riderId,
            fullName,
            phone,
            vehiclePlate,
            documentType: 'id_card',
            documentNumber: String(r.national_id || '-'),
            expiryDate: idExp,
            zoneId,
            zoneName,
          });
        }
      }
    } catch {
      return { expiredCount: 0, expiredRiders: [] };
    }

    const res = {
      expiredCount: expiredList.length,
      expiredRiders: expiredList,
    };
    lastExpiredDocCheckAt = nowMs;
    lastExpiredDocCheckResult = res;
    return res;
  }

  static async saveAndDispatch(notif: AdminNotification): Promise<AdminNotification> {
    const resolvedCap =
      notif.required_capability || getRequiredCapabilityForNotificationType(notif.type);
    const effectiveGeo = buildEffectiveGeo(notif);

    const enrichedDraft: AdminNotification = {
      ...notif,
      required_capability: resolvedCap,
      geo: effectiveGeo,
      read_by_admin_ids: Array.isArray(notif.read_by_admin_ids) ? notif.read_by_admin_ids : [],
    };

    const targetIds = await this.resolveTargetAdminIds(enrichedDraft);
    const enriched: AdminNotification = {
      ...enrichedDraft,
      target_admin_ids: targetIds,
    };

    // 1. Save in shared AsyncStorage feed (with target metadata for strict per-admin filtering)
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ADMIN_NOTIFS);
      const list: AdminNotification[] = raw ? JSON.parse(raw) : [];
      list.unshift(enriched);
      await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(list.slice(0, 100)));
    } catch (e) {
      console.warn('AsyncStorage admin notif save error:', e);
    }

    // 2. Fan out Supabase DB notification rows strictly to targeted zone admins + Super Admin
    try {
      const rows = targetIds.map((targetUserId) => ({
        user_id: targetUserId,
        type: 'approval',
        title: enriched.title,
        body: enriched.body,
        data: {
          ...enriched.data,
          notif_type: enriched.type,
          required_capability: enriched.required_capability,
          geo: enriched.geo,
          action_url: enriched.action_url,
          target_admin_ids: targetIds,
        },
        is_read: false,
        created_at: enriched.created_at,
      }));
      if (rows.length > 0) {
        await supabase.from('notifications').insert(rows);
      }
    } catch (supabaseErr: any) {
      console.warn('Supabase admin notification insert note:', supabaseErr?.message);
    }

    // 3. Fire local device popup ONLY if the currently signed-in viewer is an admin in this notification's target audience
    try {
      let viewerMatches = false;
      const rawProfile = await AsyncStorage.getItem('dumri_active_profile');
      if (rawProfile) {
        const viewerProfile = JSON.parse(rawProfile);
        if (viewerProfile?.role === 'admin') {
          const viewerAdmin = await AdminManagementService.resolveAdminByUserProfile(viewerProfile);
          viewerMatches = isNotificationVisibleToAdmin(viewerAdmin, enriched);
        }
      }
      if (viewerMatches) {
        void scheduleLocalNotificationSafe({
          content: {
            title: enriched.title,
            body: enriched.body,
            data: {
              url: enriched.action_url,
              ...enriched.data,
            },
          },
          trigger: null,
        });
      }
    } catch (pushErr: any) {
      console.warn('Expo scheduleNotification note:', pushErr?.message);
    }

    this.emitChange();
    return enriched;
  }

  /**
   * Retrieve notifications strictly scoped to a specific signed-in admin (Super Admin sees all).
   * Merges real Supabase `public.notifications` rows with any local fallback alerts.
   */
  static async getNotificationsForAdmin(
    admin: AdminAccountRecord | null | undefined,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<AdminNotification[]> {
    if (!admin || !admin.is_active || admin.account_status !== 'active') {
      return [];
    }
    const useSuperAdminZoneFilter =
      admin.sub_role === 'super_admin' && Boolean(zoneFilter && zoneFilter.mode !== 'all');
    const localAll = await this.getNotifications();
    const scopedLocal = localAll
      .filter((n) => {
        if (!isNotificationVisibleToAdmin(admin, n)) return false;
        if (
          useSuperAdminZoneFilter &&
          !doesLocationMatchZoneFilter(zoneFilter, buildEffectiveGeo(n))
        ) {
          return false;
        }
        return true;
      })
      .map((n) => ({
        ...n,
        is_read: isNotificationReadForAdmin(admin, n),
      }));

    let serverNotifs: AdminNotification[] = [];
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('id, user_id, type, title, body, order_id, data, is_read, created_at')
        .eq('user_id', admin.user_id)
        .order('created_at', { ascending: false })
        .limit(60);

      if (!error && Array.isArray(data)) {
        serverNotifs = data.map((row: any) => {
          const nd = row.data && typeof row.data === 'object' ? row.data : {};
          const ev = String(nd.event || '').toLowerCase();
          let mappedType: AdminNotificationType = 'general';
          let defaultAction = '/(admin)';
          if (ev.includes('topup') || ev.includes('credit')) {
            mappedType = 'rider_credit_topup';
            defaultAction = '/(admin)/ledger?tab=rider_topups';
          } else if (ev.includes('refund')) {
            mappedType = 'refund_request';
            defaultAction = '/(admin)/ledger?tab=refunds';
          } else if (ev.includes('sos')) {
            mappedType = 'sos_incident';
            defaultAction = '/(admin)/community-sos';
          } else if (ev.includes('complaint') || row.type === 'complaint') {
            mappedType = 'complaint_ticket';
            defaultAction = '/(admin)/complaints';
          } else if (
            ev.includes('merchant_change') ||
            (ev.includes('change_request') && String(nd.partner_type || nd.role || '') === 'merchant')
          ) {
            mappedType = 'merchant_change_request';
            defaultAction = '/(admin)/verify?tab=merchant_edits';
          } else if (
            ev.includes('rider_change') ||
            (ev.includes('change_request') && String(nd.partner_type || nd.role || '') === 'rider')
          ) {
            mappedType = 'rider_change_request';
            defaultAction = '/(admin)/verify?tab=rider_edits';
          } else if (ev.includes('merchant_application')) {
            mappedType = 'merchant_registration';
            defaultAction = '/(admin)/verify?tab=merchants';
          } else if (ev.includes('rider_application')) {
            mappedType = 'rider_registration';
            defaultAction = '/(admin)/verify?tab=riders';
          } else if (ev.includes('withdrawal')) {
            mappedType = 'withdrawal_request';
            defaultAction = '/(admin)/verify?tab=withdrawals';
          } else if (row.type === 'payment') {
            mappedType = 'payment_slip';
            defaultAction = '/(admin)/verify?tab=slips';
          }

          const safeActionUrl = resolveAdminNotificationRoute({
            ...nd,
            action_url: nd.action_url || defaultAction,
          });

          return {
            id: `db_${row.id}`,
            type: mappedType,
            required_capability: getRequiredCapabilityForNotificationType(mappedType),
            title: String(row.title || 'แจ้งเตือนระบบ DUMRI'),
            body: String(row.body || ''),
            data: { ...nd, db_notification_id: row.id, order_id: row.order_id },
            target_admin_ids: [admin.user_id],
            read_by_admin_ids: row.is_read ? [admin.user_id] : [],
            created_at: String(row.created_at || new Date().toISOString()),
            is_read: Boolean(row.is_read),
            action_url: safeActionUrl,
          };
        });
      }
    } catch {}

    const seenServerKeys = new Set(serverNotifs.map((n) => `${n.title}|${n.body}`));
    const merged = [
      ...serverNotifs,
      ...scopedLocal.filter((l) => !seenServerKeys.has(`${l.title}|${l.body}`)),
    ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    return merged.slice(0, 80);
  }

  /**
   * Raw retrieve (prefer getNotificationsForAdmin for scoped UI display)
   */
  static async getNotifications(): Promise<AdminNotification[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ADMIN_NOTIFS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Get unread notification counts separated by categories for a specific admin
   */
  static async getCategorizedCountsForAdmin(
    admin: AdminAccountRecord | null | undefined,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<{
    merchants: number;
    riders: number;
    merchant_edits: number;
    rider_edits: number;
    withdrawals: number;
    slips: number;
    complaints: number;
    total: number;
  }> {
    const list = await this.getNotificationsForAdmin(admin, zoneFilter);
    const unread = list.filter((n) => !isNotificationReadForAdmin(admin, n));
    const merchants = unread.filter((n) => n.type === 'merchant_registration').length;
    const riders = unread.filter((n) => n.type === 'rider_registration').length;
    const merchant_edits = unread.filter((n) => n.type === 'merchant_change_request').length;
    const rider_edits = unread.filter((n) => n.type === 'rider_change_request').length;
    const withdrawals = unread.filter((n) => n.type === 'withdrawal_request').length;
    const slips = unread.filter((n) => n.type === 'payment_slip').length;
    const complaints = unread.filter((n) => n.type === 'complaint_ticket').length;

    return {
      merchants,
      riders,
      merchant_edits,
      rider_edits,
      withdrawals,
      slips,
      complaints,
      total: unread.length,
    };
  }

  static async getCategorizedCounts(): Promise<{
    merchants: number;
    riders: number;
    merchant_edits: number;
    rider_edits: number;
    withdrawals: number;
    slips: number;
    complaints: number;
    total: number;
  }> {
    const list = await this.getNotifications();
    const unread = list.filter((n) => !n.is_read);
    return {
      merchants: unread.filter((n) => n.type === 'merchant_registration').length,
      riders: unread.filter((n) => n.type === 'rider_registration').length,
      merchant_edits: unread.filter((n) => n.type === 'merchant_change_request').length,
      rider_edits: unread.filter((n) => n.type === 'rider_change_request').length,
      withdrawals: unread.filter((n) => n.type === 'withdrawal_request').length,
      slips: unread.filter((n) => n.type === 'payment_slip').length,
      complaints: unread.filter((n) => n.type === 'complaint_ticket').length,
      total: unread.length,
    };
  }

  /**
   * Internal helper to mark all notifications matching a predicate as read for one admin
   * without duplicate storage writes or spurious change events.
   */
  private static async markMatchingAsReadForAdmin(
    admin: AdminAccountRecord | null | undefined,
    predicate: (n: AdminNotification) => boolean
  ): Promise<number> {
    if (!admin) return 0;
    try {
      const list = await this.getNotifications();
      let changedCount = 0;
      const updated = list.map((n) => {
        if (!predicate(n)) return n;
        if (isNotificationReadForAdmin(admin, n)) return n;
        changedCount += 1;
        const readSet = Array.from(new Set([...(n.read_by_admin_ids || []), admin.user_id]));
        return {
          ...n,
          read_by_admin_ids: readSet,
          is_read: admin.sub_role === 'super_admin' ? true : n.is_read,
        };
      });
      if (changedCount > 0) {
        await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(updated));
        this.emitChange();
      }
      return changedCount;
    } catch (e) {
      console.warn('markMatchingAsReadForAdmin error:', e);
      return 0;
    }
  }

  /**
   * Mark all notifications visible to this admin as read (independent per-admin read state)
   */
  static async markAllAsReadForAdmin(admin: AdminAccountRecord | null | undefined): Promise<void> {
    if (!admin) return;
    try {
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', admin.user_id)
        .eq('is_read', false);
    } catch {}
    await this.markMatchingAsReadForAdmin(admin, (n) => isNotificationVisibleToAdmin(admin, n));
    this.emitChange();
  }

  /**
   * Mark specific notification IDs as read for a specific admin
   */
  static async markNotificationIdsAsReadForAdmin(
    admin: AdminAccountRecord | null | undefined,
    ids: string[]
  ): Promise<number> {
    if (!admin || !Array.isArray(ids) || ids.length === 0) return 0;
    const dbIds = ids
      .filter((id) => id.startsWith('db_'))
      .map((id) => Number(id.slice(3)))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (dbIds.length > 0) {
      try {
        await supabase
          .from('notifications')
          .update({ is_read: true })
          .eq('user_id', admin.user_id)
          .in('id', dbIds);
      } catch {}
    }
    const idSet = new Set(ids.filter(Boolean));
    if (idSet.size === 0) return 0;
    const changed = await this.markMatchingAsReadForAdmin(admin, (n) => idSet.has(n.id));
    if (dbIds.length > 0 && changed === 0) this.emitChange();
    return changed + dbIds.length;
  }

  /**
   * Mark notifications of given types (optionally scoped by Super Admin zone filter) as read for a specific admin
   * across BOTH Supabase `public.notifications` (`db_*`) and local AsyncStorage notifications.
   */
  static async markTypesAsReadForAdmin(
    admin: AdminAccountRecord | null | undefined,
    types: AdminNotificationType[],
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<number> {
    if (!admin || !Array.isArray(types) || types.length === 0) return 0;
    const typeSet = new Set(types);
    const useSuperAdminZoneFilter =
      admin.sub_role === 'super_admin' && Boolean(zoneFilter && zoneFilter.mode !== 'all');
    const matchesPredicate = (n: AdminNotification): boolean => {
      if (!typeSet.has(n.type)) return false;
      if (!isNotificationVisibleToAdmin(admin, n)) return false;
      if (
        useSuperAdminZoneFilter &&
        !doesLocationMatchZoneFilter(zoneFilter, buildEffectiveGeo(n))
      ) {
        return false;
      }
      return true;
    };

    let dbUpdated = 0;
    try {
      const merged = await this.getNotificationsForAdmin(admin, zoneFilter);
      const dbIds = merged
        .filter((n) => n.id.startsWith('db_') && !isNotificationReadForAdmin(admin, n) && matchesPredicate(n))
        .map((n) => Number(n.id.slice(3)))
        .filter((num) => Number.isFinite(num) && num > 0);
      if (dbIds.length > 0) {
        await supabase
          .from('notifications')
          .update({ is_read: true })
          .eq('user_id', admin.user_id)
          .in('id', dbIds);
        dbUpdated = dbIds.length;
      }
    } catch {}

    const localChanged = await this.markMatchingAsReadForAdmin(admin, matchesPredicate);
    if (dbUpdated > 0 && localChanged === 0) {
      this.emitChange();
    }
    return localChanged + dbUpdated;
  }

  /**
   * Mark notifications linked to a specific entity/record (registration, change request, withdrawal, slip, or complaint)
   * as read for one admin across BOTH Supabase `public.notifications` (`db_*`) and local AsyncStorage notifications.
   */
  static async markEntityAsReadForAdmin(
    admin: AdminAccountRecord | null | undefined,
    matcher: {
      type?: AdminNotificationType;
      entityId?: number | string | null;
      requestId?: string | null;
      ticketCode?: string | null;
      complaintId?: number | string | null;
      withdrawalId?: string | null;
      paymentId?: number | string | null;
    }
  ): Promise<number> {
    if (!admin) return 0;
    const matchesEntity = (n: AdminNotification): boolean => {
      if (!isNotificationVisibleToAdmin(admin, n)) return false;
      if (matcher.type && n.type !== matcher.type) return false;
      const d = n.data || {};
      if (matcher.complaintId !== undefined && matcher.complaintId !== null) {
        if (String(d.complaint_id ?? d.complaintId ?? '') === String(matcher.complaintId)) {
          return true;
        }
      }
      if (matcher.ticketCode && String(d.ticket_code ?? d.ticketCode ?? '') === String(matcher.ticketCode)) {
        return true;
      }
      if (matcher.withdrawalId && String(d.withdrawalId ?? d.withdrawal_id ?? d.request_code ?? '') === String(matcher.withdrawalId)) {
        return true;
      }
      if (matcher.requestId && String(d.requestId ?? d.request_id ?? '') === String(matcher.requestId)) {
        return true;
      }
      if (matcher.paymentId !== undefined && matcher.paymentId !== null) {
        if (
          String(d.payment_id ?? d.paymentId ?? d.laundry_order_id ?? '') === String(matcher.paymentId)
        ) {
          return true;
        }
      }
      if (matcher.entityId !== undefined && matcher.entityId !== null) {
        const target = String(matcher.entityId);
        const candidates = [
          d.userId,
          d.user_id,
          d.merchantId,
          d.merchant_id,
          d.riderId,
          d.rider_id,
          d.partner_user_id,
          d.id,
        ]
          .filter((v) => v !== undefined && v !== null)
          .map((v) => String(v));
        if (candidates.includes(target)) return true;
      }
      return false;
    };

    let dbUpdated = 0;
    try {
      const merged = await this.getNotificationsForAdmin(admin);
      const dbIds = merged
        .filter((n) => n.id.startsWith('db_') && !isNotificationReadForAdmin(admin, n) && matchesEntity(n))
        .map((n) => Number(n.id.slice(3)))
        .filter((num) => Number.isFinite(num) && num > 0);
      if (dbIds.length > 0) {
        await supabase
          .from('notifications')
          .update({ is_read: true })
          .eq('user_id', admin.user_id)
          .in('id', dbIds);
        dbUpdated = dbIds.length;
      }
    } catch {}

    const localChanged = await this.markMatchingAsReadForAdmin(admin, matchesEntity);
    if (dbUpdated > 0 && localChanged === 0) {
      this.emitChange();
    }
    return localChanged + dbUpdated;
  }

  /**
   * Mark single notification as read for a specific admin (updates BOTH Supabase `db_*` row and local cache)
   */
  static async markAsReadForAdmin(
    admin: AdminAccountRecord | null | undefined,
    id: string
  ): Promise<void> {
    if (!admin || !id) return;
    await this.markNotificationIdsAsReadForAdmin(admin, [id]);
  }

  static async markAllAsRead(): Promise<void> {
    try {
      const list = await this.getNotifications();
      const updated = list.map((n) => ({
        ...n,
        is_read: true,
        read_by_admin_ids: Array.from(new Set([...(n.read_by_admin_ids || []), 1])),
      }));
      await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(updated));
      this.emitChange();
    } catch (e) {
      console.warn('markAllAsRead error:', e);
    }
  }

  static async markAsRead(id: string): Promise<void> {
    try {
      const list = await this.getNotifications();
      const updated = list.map((n) =>
        n.id === id
          ? {
              ...n,
              is_read: true,
              read_by_admin_ids: Array.from(new Set([...(n.read_by_admin_ids || []), 1])),
            }
          : n
      );
      await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(updated));
      this.emitChange();
    } catch (e) {
      console.warn('markAsRead error:', e);
    }
  }
}
