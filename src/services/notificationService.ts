import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';

export interface UserNotificationItem {
  id: string;
  user_id: number;
  type: string;
  title: string;
  body: string;
  data?: Record<string, any>;
  is_read: boolean;
  created_at: string;
}

// Configure notification behavior when app is in foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

/**
 * Dispatch an in-app and device push notification to a specific user (rider, merchant, customer)
 */
export async function sendUserNotification(
  userId: number,
  params: {
    type: string;
    title: string;
    body: string;
    data?: Record<string, any>;
  }
): Promise<UserNotificationItem> {
  const notifItem: UserNotificationItem = {
    id: `notif_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    user_id: userId,
    type: params.type,
    title: params.title,
    body: params.body,
    data: params.data || {},
    is_read: false,
    created_at: new Date().toISOString(),
  };

  // 1. Save to AsyncStorage for specific user
  try {
    const key = `dumri_user_notifications_${userId}`;
    const raw = await AsyncStorage.getItem(key);
    const list: UserNotificationItem[] = raw ? JSON.parse(raw) : [];
    list.unshift(notifItem);
    await AsyncStorage.setItem(key, JSON.stringify(list));
  } catch (err) {
    console.warn('Failed to save user notification locally:', err);
  }

  // 2. Schedule native / local notification on device
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: params.title,
        body: params.body,
        data: params.data || {},
        sound: true,
      },
      trigger: null,
    });
  } catch (err: any) {
    console.warn('Native notification trigger warning:', err?.message);
  }

  // 3. Save to Supabase notifications table in background
  try {
    await supabase.from('notifications').insert(notifItem);
  } catch (err: any) {
    console.warn('Supabase notification insert warning:', err?.message);
  }

  return notifItem;
}

/**
 * Get all notifications for a specific user
 */
export async function getUserNotifications(userId: number): Promise<UserNotificationItem[]> {
  try {
    const key = `dumri_user_notifications_${userId}`;
    const raw = await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function registerForPushNotificationsAsync(): Promise<string | null> {
  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.warn('Failed to get push notification permission');
      return null;
    }

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Dumri Delivery Updates',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#FACC15',
      });
    }

    return 'granted';
  } catch (err: any) {
    console.warn('Error setting up notifications:', err.message);
    return null;
  }
}

export function subscribeToUserNotifications(
  userId: number,
  onNotificationReceived?: (n: any) => void
) {
  const channel = supabase
    .channel(`user_notifications_${userId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${userId}`,
      },
      async (payload) => {
        const notif = payload.new;

        // Trigger native device local notification
        try {
          await Notifications.scheduleNotificationAsync({
            content: {
              title: notif.title || 'อัปเดตคำสั่งซื้อ Dumri',
              body: notif.body || 'มีข้อมูลใหม่เกี่ยวกับคำสั่งซื้อของคุณ',
              data: notif.data || {},
            },
            trigger: null, // show immediately
          });
        } catch (e: any) {
          console.warn('Local notification trigger error:', e.message);
        }

        if (onNotificationReceived) {
          onNotificationReceived(notif);
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
