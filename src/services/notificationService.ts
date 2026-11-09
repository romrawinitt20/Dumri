import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';

// Configure notification behavior when app is in foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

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
