import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { supabase } from '../lib/supabase';

export interface AdminNotification {
  id: string;
  type:
    | 'merchant_registration'
    | 'rider_registration'
    | 'merchant_change_request'
    | 'rider_change_request'
    | 'payment_slip'
    | 'withdrawal_request'
    | 'general';
  title: string;
  body: string;
  data?: any;
  created_at: string;
  is_read: boolean;
  action_url?: string;
}

export const STORAGE_KEY_ADMIN_NOTIFS = 'dumri_admin_notifications';

export class AdminNotificationService {
  /**
   * Send notification to admin when a new merchant completes registration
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
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const notif: AdminNotification = {
      id: `notif_m_${Date.now()}_${params.userId}`,
      type: 'merchant_registration',
      title: `🚨 ร้านค้าใหม่รออนุมัติ: ${params.shopName}`,
      body: `ร้าน "${params.shopName}" (${params.fullName}, โทร: ${params.phone}) ส่งใบสมัครพร้อมภาพถ่ายหน้าร้านและสัญญารับ GP ขั้นบันได (5%-10%) รอตรวจสอบและอนุมัติ`,
      data: {
        userId: params.userId,
        shopName: params.shopName,
        fullName: params.fullName,
        phone: params.phone,
        category: params.category,
        bank: `${params.bankName} (${params.bankAccount})`,
        storefrontPhotoUri: params.storefrontPhotoUri,
        created_at: nowIso,
      },
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=merchants',
    };

    await this.saveAndDispatch(notif);
    return notif;
  }

  /**
   * Send notification to admin when a new rider registers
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
    gpsLat?: number;
    gpsLng?: number;
    driverLicensePhotoUri?: string;
    idCardPhotoUri?: string;
    vehiclePhotoUri?: string;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const notif: AdminNotification = {
      id: `notif_r_${Date.now()}_${params.userId}`,
      type: 'rider_registration',
      title: `🛵 ไรเดอร์ใหม่รออนุมัติ: ${params.fullName}`,
      body: `ไรเดอร์ ${params.fullName} (${params.phone}, ทะเบียน ${params.vehiclePlate}) แนบรูปถ่ายใบขับขี่ (เลขที่ ${params.licenseNo || '-'}) และพิกัดโซน ${params.zone || 'เมืองมหาสารคาม'} รอแอดมินตรวจสอบเอกสารและอนุมัติ`,
      data: {
        userId: params.userId,
        fullName: params.fullName,
        phone: params.phone,
        licenseNo: params.licenseNo,
        vehiclePlate: params.vehiclePlate,
        vehicleType: params.vehicleType,
        vehicleModel: params.vehicleModel,
        zone: params.zone,
        gpsLat: params.gpsLat,
        gpsLng: params.gpsLng,
        driverLicensePhotoUri: params.driverLicensePhotoUri,
        idCardPhotoUri: params.idCardPhotoUri,
        vehiclePhotoUri: params.vehiclePhotoUri,
        created_at: nowIso,
      },
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=riders',
    };

    await this.saveAndDispatch(notif);
    return notif;
  }

  /**
   * Send notification to admin when a merchant requests critical profile updates (phone, bank, owner name)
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
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const notif: AdminNotification = {
      id: `notif_chg_${Date.now()}_${params.merchantId}`,
      type: 'merchant_change_request',
      title: `📝 ร้านค้าขอแก้ข้อมูลสำคัญ: ${params.shopName}`,
      body: `ร้าน "${params.shopName}" ขอแก้ไข ${params.changedFields.join(', ')} (โทร: ${params.phone}, บัญชี: ${params.bankName} ${params.bankAccount}) รอแอดมินตรวจสอบและอนุมัติ`,
      data: {
        requestId: params.requestId,
        merchantId: params.merchantId,
        shopName: params.shopName,
        ownerName: params.ownerName,
        phone: params.phone,
        bankName: params.bankName,
        bankAccount: params.bankAccount,
        changedFields: params.changedFields,
        created_at: nowIso,
      },
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=merchant_edits',
    };

    await this.saveAndDispatch(notif);
    return notif;
  }

  /**
   * Send notification to admin when a rider requests critical profile updates (license, vehicle plate, phone, bank, name)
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
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const notif: AdminNotification = {
      id: `notif_rchg_${Date.now()}_${params.riderId}`,
      type: 'rider_change_request',
      title: `🛵 ไรเดอร์ขอแก้ข้อมูลสำคัญ: ${params.riderName}`,
      body: `ไรเดอร์ "${params.riderName}" ขอแก้ไข ${params.changedFields.join(', ')} (โทร: ${params.phone}, ทะเบียน: ${params.vehiclePlate}, บัญชี: ${params.bankName} ${params.bankAccount}) รอแอดมินตรวจสอบและอนุมัติ`,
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
        created_at: nowIso,
      },
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=rider_edits',
    };

    await this.saveAndDispatch(notif);
    return notif;
  }

  /**
   * Send notification to admin when a withdrawal request is submitted
   */
  static async notifyNewWithdrawal(params: {
    withdrawalId: string;
    requesterType: 'rider' | 'merchant';
    requesterName: string;
    amount: number;
    bankName: string;
    accountNumber: string;
  }): Promise<AdminNotification> {
    const nowIso = new Date().toISOString();
    const typeLabel = params.requesterType === 'rider' ? '🛵 ไรเดอร์' : '🏪 ร้านค้า';
    const notif: AdminNotification = {
      id: `notif_w_${Date.now()}_${params.withdrawalId}`,
      type: 'withdrawal_request',
      title: `💸 ${typeLabel} แจ้งถอนเงิน: ฿${params.amount.toLocaleString()}`,
      body: `${params.requesterName} แจ้งถอนเงิน ฿${params.amount.toLocaleString()} โอนเข้า ${params.bankName} (${params.accountNumber}) รอแอดมินดำเนินการโอนเงิน`,
      data: {
        withdrawalId: params.withdrawalId,
        requesterType: params.requesterType,
        requesterName: params.requesterName,
        amount: params.amount,
        bankName: params.bankName,
        accountNumber: params.accountNumber,
        created_at: nowIso,
      },
      created_at: nowIso,
      is_read: false,
      action_url: '/(admin)/verify?tab=withdrawals',
    };

    await this.saveAndDispatch(notif);
    return notif;
  }

  private static async saveAndDispatch(notif: AdminNotification) {
    // 1. Save locally in AsyncStorage
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ADMIN_NOTIFS);
      const list: AdminNotification[] = raw ? JSON.parse(raw) : [];
      list.unshift(notif);
      await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(list.slice(0, 50)));
    } catch (e) {
      console.warn('AsyncStorage admin notif save error:', e);
    }

    // 2. Insert into Supabase notifications table for admin
    try {
      await supabase.from('notifications').insert({
        user_id: 1, // Admin account
        type: 'approval',
        title: notif.title,
        body: notif.body,
        data: notif.data,
        is_read: false,
        created_at: notif.created_at,
      });
    } catch (supabaseErr: any) {
      console.warn('Supabase admin notification insert note:', supabaseErr?.message);
    }

    // 3. Trigger local device notification
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: notif.title,
          body: notif.body,
          data: {
            url: notif.action_url,
            ...notif.data,
          },
        },
        trigger: null,
      });
    } catch (pushErr: any) {
      console.warn('Expo scheduleNotification note:', pushErr?.message);
    }
  }

  /**
   * Retrieve all admin notifications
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
   * Get unread notification counts separated by categories
   */
  static async getCategorizedCounts(): Promise<{
    merchants: number;
    riders: number;
    merchant_edits: number;
    rider_edits: number;
    withdrawals: number;
    slips: number;
    total: number;
  }> {
    const list = await this.getNotifications();
    const unread = list.filter((n) => !n.is_read);
    const merchants = unread.filter((n) => n.type === 'merchant_registration').length;
    const riders = unread.filter((n) => n.type === 'rider_registration').length;
    const merchant_edits = unread.filter((n) => n.type === 'merchant_change_request').length;
    const rider_edits = unread.filter((n) => n.type === 'rider_change_request').length;
    const withdrawals = unread.filter((n) => n.type === 'withdrawal_request').length;
    const slips = unread.filter((n) => n.type === 'payment_slip').length;

    return {
      merchants,
      riders,
      merchant_edits,
      rider_edits,
      withdrawals,
      slips,
      total: unread.length,
    };
  }

  /**
   * Mark all notifications as read
   */
  static async markAllAsRead(): Promise<void> {
    try {
      const list = await this.getNotifications();
      const updated = list.map((n) => ({ ...n, is_read: true }));
      await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(updated));
    } catch (e) {
      console.warn('markAllAsRead error:', e);
    }
  }

  /**
   * Mark single notification as read
   */
  static async markAsRead(id: string): Promise<void> {
    try {
      const list = await this.getNotifications();
      const updated = list.map((n) => (n.id === id ? { ...n, is_read: true } : n));
      await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(updated));
    } catch (e) {
      console.warn('markAsRead error:', e);
    }
  }
}
