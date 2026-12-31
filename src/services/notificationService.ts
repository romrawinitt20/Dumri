import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import {
  getActiveSosAlertChannelConfig,
  SOS_ALERT_SIREN_CHANNEL_ID,
  SOS_SIREN_FILENAME,
} from './sosAlertSoundService';
import {
  CHAT_ALERT_CHANNEL_ID,
  ORDER_ALERT_CHANNEL_ID,
  ORDER_ALERT_WAKEUP_CHANNEL_ID,
  hasVerifiedNativeOrderAlertSound,
} from './orderVoiceAlertService';

const RECENT_NOTIF_TTL_MS = 60_000;
const USER_NOTIFS_CACHE_TTL_MS = 5_000;
const recentLocalOsNotifIds = new Map<string, number>();

const userNotificationsCache = new Map<
  string,
  { items: UserNotificationItem[]; fetchedAt: number }
>();
const inFlightUserNotifications = new Map<string, Promise<UserNotificationItem[]>>();

function invalidateUserNotificationsCache(userId: number) {
  const prefix = `${Number(userId)}:`;
  for (const k of Array.from(userNotificationsCache.keys())) {
    if (k.startsWith(prefix)) userNotificationsCache.delete(k);
  }
}

type SharedUserNotifSubscriber = (notif: Record<string, any>) => void;

type SharedUserNotifEntry = {
  channel: any | null;
  subscribers: Set<SharedUserNotifSubscriber>;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  retryAttempt: number;
};

const sharedUserNotifChannels = new Map<number, SharedUserNotifEntry>();

function connectSharedUserNotifChannel(uid: number, entry: SharedUserNotifEntry) {
  if (entry.subscribers.size === 0) return;
  if (entry.channel) {
    try {
      supabase.removeChannel(entry.channel);
    } catch {}
    entry.channel = null;
  }

  const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const channel = supabase
    .channel(`user_notifications_${uid}_${uniqueSuffix}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${uid}`,
      },
      (payload) => {
        invalidateUserNotificationsCache(uid);
        const notif = payload.new as Record<string, any>;
        entry.subscribers.forEach((handler) => {
          try {
            handler(notif);
          } catch {}
        });
      }
    )
    .subscribe((status) => {
      if (sharedUserNotifChannels.get(uid) !== entry || entry.subscribers.size === 0) return;
      if (status === 'SUBSCRIBED') {
        entry.retryAttempt = 0;
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        const delayMs = Math.min(30_000, 2000 * Math.pow(2, entry.retryAttempt));
        entry.retryAttempt = Math.min(entry.retryAttempt + 1, 5);
        if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
        entry.reconnectTimer = setTimeout(() => {
          entry.reconnectTimer = null;
          if (sharedUserNotifChannels.get(uid) === entry && entry.subscribers.size > 0) {
            connectSharedUserNotifChannel(uid, entry);
          }
        }, delayMs);
      }
    });

  entry.channel = channel;
}

function isDuplicateLocalOsNotifId(rawId: unknown): boolean {
  if (rawId === null || rawId === undefined || rawId === '') return false;
  const key = String(rawId);
  const now = Date.now();
  const prev = recentLocalOsNotifIds.get(key);
  if (prev && now - prev < RECENT_NOTIF_TTL_MS) {
    return true;
  }
  recentLocalOsNotifIds.set(key, now);
  if (recentLocalOsNotifIds.size > 200) {
    for (const [k, ts] of recentLocalOsNotifIds.entries()) {
      if (now - ts > RECENT_NOTIF_TTL_MS * 2) {
        recentLocalOsNotifIds.delete(k);
      }
    }
  }
  return false;
}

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
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export type DbNotificationType =
  | 'order'
  | 'payment'
  | 'approval'
  | 'promo'
  | 'complaint'
  | 'system';

/**
 * Map arbitrary client notification types onto valid public.notif_type PostgreSQL enum values.
 */
export function normalizeDbNotificationType(rawType?: string | null): DbNotificationType {
  const t = String(rawType || '').trim().toLowerCase();
  if (t === 'order' || t.includes('order') || t.includes('ride') || t.includes('delivery')) {
    return 'order';
  }
  if (t === 'payment' || t.includes('pay') || t.includes('slip') || t.includes('withdraw') || t.includes('wallet')) {
    return 'payment';
  }
  if (
    t === 'approval' ||
    t.includes('approv') ||
    t.includes('reject') ||
    t.includes('disqualif') ||
    t.includes('verify') ||
    t.includes('registration')
  ) {
    return 'approval';
  }
  if (t === 'promo' || t.includes('promo') || t.includes('coin')) {
    return 'promo';
  }
  if (t === 'complaint' || t.includes('complaint') || t.includes('ticket') || t.includes('support')) {
    return 'complaint';
  }
  return 'system';
}

/**
 * Safely schedule an Expo local notification with a hard timeout so Android/iOS
 * NotificationScheduler IPC can NEVER block UI flows (e.g. Admin approve button).
 */
export async function scheduleLocalNotificationSafe(
  request: Notifications.NotificationRequestInput,
  timeoutMs = 1500
): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const schedulePromise = Notifications.scheduleNotificationAsync(request);
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const res = await Promise.race([schedulePromise, timeoutPromise]);
    return typeof res === 'string' ? res : null;
  } catch (err: any) {
    console.warn('Native notification trigger warning:', err?.message);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Dispatch an in-app and device push notification to a specific user (rider, merchant, customer).
 * Never blocks callers on Android local-notification scheduling or background DB logging.
 */
export async function sendUserNotification(
  userId: number,
  params: {
    type: string;
    title: string;
    body: string;
    data?: Record<string, any>;
    skipDbInsert?: boolean;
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

  invalidateUserNotificationsCache(userId);

  // 1. Save to AsyncStorage for specific user
  try {
    const key = `dumri_user_notifications_${userId}`;
    const raw = await AsyncStorage.getItem(key);
    const list: UserNotificationItem[] = raw ? JSON.parse(raw) : [];
    list.unshift(notifItem);
    await AsyncStorage.setItem(key, JSON.stringify(list.slice(0, 100)));
  } catch (err) {
    console.warn('Failed to save user notification locally:', err);
  }

  // 2. Schedule native local notification ONLY if the currently signed-in viewer IS this target user
  // (Prevents Admin approval actions from triggering/blocking on local notifications for another user)
  void (async () => {
    try {
      const rawProfile = await AsyncStorage.getItem('dumri_active_profile');
      const activeProfile = rawProfile ? JSON.parse(rawProfile) : null;
      if (activeProfile && Number(activeProfile.id) === Number(userId)) {
        await scheduleLocalNotificationSafe({
          content: {
            title: params.title,
            body: params.body,
            data: params.data || {},
            sound: true,
          },
          trigger: null,
        });
      }
    } catch (err: any) {
      console.warn('Local viewer notification check note:', err?.message);
    }
  })();

  // 3. Persist to Supabase public.notifications in background (omit string `id` so Postgres generates BIGINT id)
  if (!params.skipDbInsert && Number.isFinite(Number(userId)) && Number(userId) > 0) {
    void Promise.resolve(
      supabase.from('notifications').insert({
        user_id: Number(userId),
        type: normalizeDbNotificationType(params.type),
        title: params.title,
        body: params.body,
        data: {
          ...(params.data || {}),
          client_type: params.type,
        },
        is_read: false,
      })
    )
      .then(({ error }) => {
        if (error) {
          console.warn('Supabase notification insert note:', error.message);
        }
      })
      .catch((err: any) => {
        console.warn('Supabase notification insert warning:', err?.message);
      });
  }

  return notifItem;
}

/**
 * Get all notifications for a specific user (deduplicated with 5s TTL memory cache)
 */
export async function getUserNotifications(
  userId: number,
  limit: number = 30
): Promise<UserNotificationItem[]> {
  const uid = Number(userId);
  const safeLimit =
    Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(100, Math.floor(Number(limit))) : 30;
  const cacheKey = `${uid}:${safeLimit}`;

  if (Number.isFinite(uid) && uid > 0) {
    const cached = userNotificationsCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < USER_NOTIFS_CACHE_TTL_MS) {
      return cached.items;
    }
    const existingFlight = inFlightUserNotifications.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const runFetch = async (): Promise<UserNotificationItem[]> => {
    let localItems: UserNotificationItem[] = [];
    try {
      const key = `dumri_user_notifications_${userId}`;
      const raw = await AsyncStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) localItems = parsed;
      }
    } catch {}

    if (!Number.isFinite(uid) || uid <= 0) {
      return localItems;
    }

    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('id, user_id, type, title, body, data, is_read, created_at')
        .eq('user_id', uid)
        .order('created_at', { ascending: false })
        .limit(safeLimit);

      if (!error && Array.isArray(data) && data.length > 0) {
        const serverItems: UserNotificationItem[] = data.map((row: any) => ({
          id: `srv_${row.id}`,
          user_id: Number(row.user_id),
          type: String(row.data?.client_type || row.type || 'system'),
          title: String(row.title || ''),
          body: String(row.body || ''),
          data: row.data || {},
          is_read: Boolean(row.is_read),
          created_at: String(row.created_at || new Date().toISOString()),
        }));
        const seenTitles = new Set(serverItems.map((s) => `${s.title}|${s.body}`));
        const merged = [
          ...serverItems,
          ...localItems.filter((l) => !seenTitles.has(`${l.title}|${l.body}`)),
        ].slice(0, Math.max(40, safeLimit));
        userNotificationsCache.set(cacheKey, { items: merged, fetchedAt: Date.now() });
        return merged;
      }
    } catch {}

    userNotificationsCache.set(cacheKey, { items: localItems, fetchedAt: Date.now() });
    return localItems;
  };

  if (!Number.isFinite(uid) || uid <= 0) {
    return runFetch();
  }

  const promise = runFetch().finally(() => {
    inFlightUserNotifications.delete(cacheKey);
  });
  inFlightUserNotifications.set(cacheKey, promise);
  return promise;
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
  onNotificationReceived?: (n: any) => void,
  options?: { skipLocalNotification?: boolean }
) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    return () => {};
  }

  let disposed = false;
  // Per-subscription dedup map so a silent listener can NEVER swallow another subscriber's callback
  const seenByThisSub = new Map<string, number>();

  const hasSeenInSub = (rawId: unknown): boolean => {
    if (rawId === null || rawId === undefined || rawId === '') return false;
    const key = String(rawId);
    const now = Date.now();
    const prev = seenByThisSub.get(key);
    if (prev && now - prev < RECENT_NOTIF_TTL_MS) return true;
    seenByThisSub.set(key, now);
    if (seenByThisSub.size > 150) {
      for (const [k, ts] of seenByThisSub.entries()) {
        if (now - ts > RECENT_NOTIF_TTL_MS * 2) seenByThisSub.delete(k);
      }
    }
    return false;
  };

  const subscriber: SharedUserNotifSubscriber = (notif) => {
    if (disposed) return;
    if (notif?.id !== undefined && hasSeenInSub(notif.id)) {
      return;
    }

    const notifData =
      notif?.data && typeof notif.data === 'object' ? notif.data : {};
    const channelId =
      typeof notifData.channel_id === 'string' && notifData.channel_id.trim()
        ? notifData.channel_id.trim()
        : 'default';

    // Trigger native device local notification (deduped globally for OS banner ONLY)
    const notifEvent = String(notifData.event || '').trim().toLowerCase();
    const isSosAlert =
      channelId === 'dumri-sos-emergency-v1' ||
      channelId === SOS_ALERT_SIREN_CHANNEL_ID ||
      notifEvent.startsWith('sos_') ||
      notifEvent.startsWith('admin_sos_');
    const isChatAlertChannel =
      channelId === 'dumri-chat-alert-v1' ||
      channelId === CHAT_ALERT_CHANNEL_ID ||
      notifEvent === 'order_chat_message' ||
      String(notifData.type || '').trim().toLowerCase() === 'order_chat';
    const isOrderAlertChannel =
      channelId === 'dumri-orders-alert-v2' ||
      channelId === 'dumri-orders-alert-v3' ||
      channelId === ORDER_ALERT_CHANNEL_ID ||
      channelId === ORDER_ALERT_WAKEUP_CHANNEL_ID;
    const skipOrderVoiceChannel =
      isOrderAlertChannel &&
      !onNotificationReceived;
    if (
      !options?.skipLocalNotification &&
      !skipOrderVoiceChannel &&
      !isDuplicateLocalOsNotifId(notif?.id)
    ) {
      void (async () => {
        try {
          const sosCh = isSosAlert ? getActiveSosAlertChannelConfig() : null;
          const canUseVoiceWav = hasVerifiedNativeOrderAlertSound();
          const resolvedChannelId = isSosAlert
            ? channelId.startsWith('dumri-sos-emergency')
              ? channelId
              : sosCh!.channelId
            : isChatAlertChannel
            ? CHAT_ALERT_CHANNEL_ID
            : isOrderAlertChannel
            ? canUseVoiceWav
              ? ORDER_ALERT_WAKEUP_CHANNEL_ID
              : ORDER_ALERT_CHANNEL_ID
            : channelId;
          const resolvedSound: string | boolean = isSosAlert
            ? resolvedChannelId === SOS_ALERT_SIREN_CHANNEL_ID
              ? SOS_SIREN_FILENAME
              : sosCh!.sound
            : resolvedChannelId === ORDER_ALERT_WAKEUP_CHANNEL_ID ||
              (channelId === 'dumri-orders-alert-v3' && canUseVoiceWav)
            ? 'dumri_order_alert.wav'
            : true;
          await scheduleLocalNotificationSafe({
            content: {
              title: notif.title || 'อัปเดตคำสั่งซื้อ Dumri',
              body: notif.body || 'มีข้อมูลใหม่เกี่ยวกับคำสั่งซื้อของคุณ',
              data: notifData,
              sound: resolvedSound,
              priority:
                isSosAlert || isOrderAlertChannel || isChatAlertChannel
                  ? Notifications.AndroidNotificationPriority.MAX
                  : Notifications.AndroidNotificationPriority.HIGH,
            },
            trigger: Platform.OS === 'android' ? { channelId: resolvedChannelId } : null,
          });
        } catch (e: any) {
          console.warn('Local notification trigger error:', e.message);
        }
      })();
    }

    if (onNotificationReceived) {
      onNotificationReceived(notif);
    }
  };

  let entry = sharedUserNotifChannels.get(uid);
  if (!entry) {
    entry = {
      channel: null,
      subscribers: new Set(),
      reconnectTimer: null,
      retryAttempt: 0,
    };
    sharedUserNotifChannels.set(uid, entry);
    entry.subscribers.add(subscriber);
    connectSharedUserNotifChannel(uid, entry);
  } else {
    entry.subscribers.add(subscriber);
  }

  return () => {
    disposed = true;
    const activeEntry = sharedUserNotifChannels.get(uid);
    if (activeEntry) {
      activeEntry.subscribers.delete(subscriber);
      if (activeEntry.subscribers.size === 0) {
        sharedUserNotifChannels.delete(uid);
        if (activeEntry.reconnectTimer) {
          clearTimeout(activeEntry.reconnectTimer);
          activeEntry.reconnectTimer = null;
        }
        if (activeEntry.channel) {
          try {
            supabase.removeChannel(activeEntry.channel);
          } catch {}
          activeEntry.channel = null;
        }
      }
    }
  };
}

/**
 * Sync OS app launcher badge count and clear notification tray when count reaches 0.
 */
export async function clearDeviceNotificationsAndBadge(badgeCount = 0): Promise<void> {
  if (Platform.OS === 'web') return;
  const safeCount = Math.max(0, Math.floor(Number(badgeCount) || 0));
  try {
    await Notifications.setBadgeCountAsync(safeCount);
  } catch {}
  if (safeCount === 0) {
    try {
      await Notifications.dismissAllNotificationsAsync();
    } catch {}
  }
}

/**
 * Mark unread notifications for a user as read in Supabase & local AsyncStorage cache.
 */
export async function markUserNotificationsRead(
  userId: number,
  types?: DbNotificationType[]
): Promise<void> {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return;
  invalidateUserNotificationsCache(uid);
  try {
    let query = supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', uid)
      .eq('is_read', false);
    if (Array.isArray(types) && types.length > 0) {
      query = query.in('type', types);
    }
    await query;
  } catch {}
  try {
    const key = `dumri_user_notifications_${uid}`;
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      const list: UserNotificationItem[] = JSON.parse(raw);
      if (Array.isArray(list)) {
        const typeSet = types?.length ? new Set(types.map((t) => String(t).toLowerCase())) : null;
        const updated = list.map((item) => {
          if (item.is_read) return item;
          if (!typeSet || typeSet.has(normalizeDbNotificationType(item.type))) {
            return { ...item, is_read: true };
          }
          return item;
        });
        await AsyncStorage.setItem(key, JSON.stringify(updated));
      }
    }
  } catch {}
}

/**
 * Mark a single notification as read in Supabase & local AsyncStorage cache.
 */
export async function markSingleUserNotificationRead(
  userId: number,
  rawNotifId: string | number
): Promise<void> {
  const uid = Number(userId);
  const idStr = String(rawNotifId || '').trim();
  if (!Number.isFinite(uid) || uid <= 0 || !idStr) return;
  invalidateUserNotificationsCache(uid);
  const dbNumericId = idStr.startsWith('srv_') ? Number(idStr.slice(4)) : Number(idStr);
  if (Number.isFinite(dbNumericId) && dbNumericId > 0) {
    try {
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', uid)
        .eq('id', dbNumericId);
    } catch {}
  }
  try {
    const key = `dumri_user_notifications_${uid}`;
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      const list: UserNotificationItem[] = JSON.parse(raw);
      if (Array.isArray(list)) {
        const updated = list.map((item) =>
          String(item.id) === idStr ? { ...item, is_read: true } : item
        );
        await AsyncStorage.setItem(key, JSON.stringify(updated));
      }
    }
  } catch {}
}

/**
 * Count unread notifications in Supabase for a specific user.
 */
export async function getUnreadNotificationCount(userId: number): Promise<number> {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return 0;
  try {
    const { count, error } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('is_read', false);
    if (!error) return Number(count || 0);
  } catch {}
  return 0;
}
