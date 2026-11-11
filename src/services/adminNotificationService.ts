import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { supabase } from '../lib/supabase';

export interface AdminNotification {
  id: string;
  type: 'merchant_registration' | 'rider_registration' | 'payment_slip' | 'withdrawal_request' | 'general';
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
      action_url: '/(admin)/verify?tab=users',
    };

    // 1. Save locally in AsyncStorage for fast reactive UI
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_ADMIN_NOTIFS);
      const list: AdminNotification[] = raw ? JSON.parse(raw) : [];
      list.unshift(notif);
      await AsyncStorage.setItem(STORAGE_KEY_ADMIN_NOTIFS, JSON.stringify(list.slice(0, 50)));
    } catch (e) {
      console.warn('AsyncStorage admin notif save error:', e);
    }

    // 2. Insert into Supabase notifications table for admin (user_id = 1)
    try {
      await supabase.from('notifications').insert({
        user_id: 1, // Admin account
        type: 'approval',
        title: notif.title,
        body: notif.body,
        data: notif.data,
        is_read: false,
        created_at: nowIso,
      });
    } catch (supabaseErr: any) {
      console.warn('Supabase admin notification insert note:', supabaseErr?.message);
    }

    // 3. Trigger local device notification if permitted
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

    return notif;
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
   * Get unread notification count
   */
  static async getUnreadCount(): Promise<number> {
    const list = await this.getNotifications();
    return list.filter((n) => !n.is_read).length;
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
