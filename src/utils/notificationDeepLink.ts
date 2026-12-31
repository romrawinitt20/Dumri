import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const KNOWN_ADMIN_SLUGS = new Set([
  '/(admin)',
  '/(admin)/index',
  '/(admin)/admins',
  '/(admin)/app-usage',
  '/(admin)/community-sos',
  '/(admin)/complaints',
  '/(admin)/compliance',
  '/(admin)/investor',
  '/(admin)/investor-daily',
  '/(admin)/investor-summary',
  '/(admin)/investors-manage',
  '/(admin)/ledger',
  '/(admin)/policy-guide',
  '/(admin)/settings',
  '/(admin)/verify',
]);

function isKnownAdminRoutePathname(pathname: string | null | undefined): boolean {
  if (typeof pathname !== 'string') return false;
  const clean = pathname.split('?')[0].trim().replace(/\/+$/, '');
  return KNOWN_ADMIN_SLUGS.has(clean);
}

export type PartnerAlertRole = 'merchant' | 'rider' | 'customer' | 'admin';

const handledNotificationIds = new Set<string>();

function storageKeyForRole(role: PartnerAlertRole): string {
  return `dumri_last_handled_notif_id_${role}`;
}

export function extractNotificationResponseData(
  response: Notifications.NotificationResponse | null | undefined
): Record<string, any> {
  const raw = response?.notification?.request?.content?.data;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, any>;
  }
  return {};
}

export function extractNotificationResponseId(
  response: Notifications.NotificationResponse | null | undefined
): string {
  const reqId = String(response?.notification?.request?.identifier || '').trim();
  const data = extractNotificationResponseData(response);
  const notifId = data?.notification_id != null ? String(data.notification_id) : '';
  const orderId =
    data?.order_id != null
      ? String(data.order_id)
      : data?.orderId != null
      ? String(data.orderId)
      : '';
  const event = String(data?.event || data?.type || '').trim();
  if (reqId) return reqId;
  if (notifId) return `notif_${notifId}`;
  if (orderId || event) return `evt_${event}_${orderId}`;
  return '';
}

export function resolveChatNotificationRoute(
  data: Record<string, any> | null | undefined,
  role?: PartnerAlertRole
): string | null {
  const payload = data && typeof data === 'object' ? data : {};
  const tag = String(payload.event || payload.type || '')
    .trim()
    .toLowerCase();
  const oid = Number(payload.order_id ?? payload.orderId ?? 0);
  if (oid > 0 && (tag === 'order_chat_message' || tag.includes('chat'))) {
    let rawTarget = String(payload.target || '').trim().toLowerCase();
    if (!rawTarget && role && payload.channel_type) {
      const ch = String(payload.channel_type).trim().toLowerCase();
      if (ch === 'customer_rider') rawTarget = role === 'customer' ? 'rider' : 'customer';
      else if (ch === 'customer_merchant') rawTarget = role === 'customer' ? 'merchant' : 'customer';
      else if (ch === 'rider_merchant') rawTarget = role === 'rider' ? 'merchant' : 'rider';
    }
    const targetParam =
      rawTarget === 'merchant' || rawTarget === 'rider' || rawTarget === 'customer'
        ? `&target=${rawTarget}`
        : '';
    return `/chat?orderId=${oid}${targetParam}`;
  }
  return null;
}

export function resolveMerchantNotificationRoute(
  data: Record<string, any> | null | undefined,
  businessType: 'food' | 'laundry' = 'food'
): string {
  const payload = data && typeof data === 'object' ? data : {};
  const chatRoute = resolveChatNotificationRoute(payload, 'merchant');
  if (chatRoute) return chatRoute;
  const eventStr = String(payload.event || '').trim().toLowerCase();
  const serviceTypeStr = String(payload.service_type || '').trim().toLowerCase();
  const tag = String(payload.event || payload.type || payload.service_type || '')
    .trim()
    .toLowerCase();
  if (eventStr === 'merchant_new_review' || tag.includes('review')) {
    return '/(merchant)/reviews';
  }
  const laundryOrderId = Number(payload.laundry_order_id ?? payload.laundryOrderId ?? 0);
  if (
    businessType === 'laundry' ||
    laundryOrderId > 0 ||
    serviceTypeStr === 'laundry' ||
    eventStr.startsWith('laundry_') ||
    tag.includes('laundry')
  ) {
    return '/(merchant)/laundry';
  }
  return '/(merchant)/orders';
}

export function resolveRiderNotificationRoute(
  data: Record<string, any> | null | undefined
): string {
  const payload = data && typeof data === 'object' ? data : {};
  const chatRoute = resolveChatNotificationRoute(payload, 'rider');
  if (chatRoute) return chatRoute;
  const tag = String(payload.event || payload.type || '')
    .trim()
    .toLowerCase();
  const orderId = Number(payload.order_id ?? payload.orderId ?? 0);
  if (tag === 'rider_new_review' || tag.includes('review')) {
    return '/(rider)/profile';
  }
  if (
    tag.startsWith('rider_topup') ||
    tag.includes('topup') ||
    tag.includes('wallet') ||
    tag.includes('bonus') ||
    tag.includes('claim_code') ||
    (tag === 'payment' && !(orderId > 0))
  ) {
    return '/(rider)/wallet';
  }
  if (
    tag.includes('food_ready') ||
    tag.includes('ready_for_pickup') ||
    tag.includes('chat') ||
    tag.includes('active_job')
  ) {
    return orderId > 0
      ? `/(rider)/active-job?orderId=${String(orderId)}`
      : '/(rider)/active-job';
  }
  return '/(rider)';
}

export function resolveAdminNotificationRoute(
  data: Record<string, any> | null | undefined
): string {
  const payload = data && typeof data === 'object' ? data : {};
  const tag = String(payload.event || payload.type || '')
    .trim()
    .toLowerCase();
  const actionUrl = String(payload.action_url || payload.actionUrl || '').trim();
  if (actionUrl === '/(admin)/community-sos' && tag.includes('sos')) {
    return '/(admin)/community-sos?tab=sos';
  }
  if (
    /^\/\(admin\)(?:\/[a-zA-Z0-9_-]+)*(?:\?[a-zA-Z0-9_=&%-]*)?$/.test(actionUrl) &&
    isKnownAdminRoutePathname(actionUrl)
  ) {
    return actionUrl;
  }
  if (tag.includes('topup') || tag.includes('credit')) {
    return '/(admin)/ledger?tab=rider_topups';
  }
  if (tag.includes('refund')) {
    return '/(admin)/ledger?tab=refunds';
  }
  if (tag.includes('sos')) {
    return '/(admin)/community-sos?tab=sos';
  }
  if (tag.includes('complaint')) {
    return '/(admin)/complaints';
  }
  if (tag.includes('merchant_application') || tag.includes('merchant_registration')) {
    return '/(admin)/verify?tab=merchants';
  }
  if (tag.includes('rider_application') || tag.includes('rider_registration')) {
    return '/(admin)/verify?tab=riders';
  }
  if (tag.includes('withdrawal')) {
    return '/(admin)/verify?tab=withdrawals';
  }
  if (tag.includes('slip') || tag.includes('payment')) {
    return '/(admin)/verify?tab=slips';
  }
  return '/(admin)';
}

export function resolveCustomerNotificationRoute(
  data: Record<string, any> | null | undefined
): string {
  const payload = data && typeof data === 'object' ? data : {};
  const chatRoute = resolveChatNotificationRoute(payload, 'customer');
  if (chatRoute) return chatRoute;

  const tag = String(payload.event || payload.type || payload.client_type || '')
    .trim()
    .toLowerCase();
  const incidentId = Number(payload.incident_id ?? payload.incidentId ?? 0);
  if (
    tag === 'sos_nearby_alert' ||
    tag.includes('sos_nearby') ||
    tag.includes('sos_volunteer')
  ) {
    return incidentId > 0
      ? `/community-profile?incidentId=${incidentId}`
      : '/community-profile';
  }
  if (
    tag.startsWith('sos_') ||
    tag === 'sos' ||
    String(payload.action_url || payload.actionUrl || '').trim() === '/sos'
  ) {
    return incidentId > 0 ? `/sos?incidentId=${incidentId}` : '/sos';
  }

  const complaintId = Number(
    payload.complaint_id ?? payload.complaintId ?? payload.ticket_id ?? payload.ticketId ?? 0
  );
  const complaintOrderId = Number(payload.order_id ?? payload.orderId ?? 0);
  if (complaintId > 0 || tag.includes('complaint') || tag.includes('ticket')) {
    const query: string[] = [];
    if (complaintOrderId > 0) query.push(`orderId=${complaintOrderId}`);
    if (complaintId > 0) query.push(`complaintId=${complaintId}`);
    query.push('openTicket=1');
    return `/(customer)/support?${query.join('&')}`;
  }
  if (tag.includes('community')) {
    return '/community';
  }
  if (tag.includes('coin')) {
    return '/(customer)/profile';
  }

  const laundryId = Number(payload.laundry_order_id ?? payload.laundryOrderId ?? 0);
  if (laundryId > 0) {
    return `/laundry-order?id=${laundryId}`;
  }
  const orderId = Number(payload.order_id ?? payload.orderId ?? 0);
  if (orderId > 0) {
    return `/order?id=${orderId}`;
  }
  return '/(customer)/orders';
}

/**
 * Mark a warm/foreground notification response as handled so the same tap
 * cannot be re-consumed if cold-start check runs concurrently.
 * Returns true if this response has NOT been handled before.
 */
export function markNotificationResponseHandled(
  role: PartnerAlertRole,
  response: Notifications.NotificationResponse | null | undefined
): boolean {
  const id = extractNotificationResponseId(response);
  if (!id) return true;
  const scopedKey = `${role}:${id}`;
  if (handledNotificationIds.has(scopedKey)) {
    return false;
  }
  handledNotificationIds.add(scopedKey);
  if (handledNotificationIds.size > 120) {
    const first = handledNotificationIds.values().next().value;
    if (first) handledNotificationIds.delete(first);
  }
  void AsyncStorage.setItem(storageKeyForRole(role), id).catch(() => {});
  return true;
}

/**
 * Cold-Start Deep Link consumer (getLastNotificationResponseAsync).
 * Safely catches notification taps that launched the app from a killed/closed state
 * and deduplicates via memory + AsyncStorage so layout re-mounts NEVER loop.
 */
export async function consumeColdStartNotificationResponse(
  role: PartnerAlertRole,
  onNavigate: (data: Record<string, any>) => void
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (typeof Notifications.getLastNotificationResponseAsync !== 'function') {
    return false;
  }

  try {
    const response = await Notifications.getLastNotificationResponseAsync();
    if (!response) return false;

    const id = extractNotificationResponseId(response);
    const scopedKey = id ? `${role}:${id}` : '';
    if (scopedKey && handledNotificationIds.has(scopedKey)) {
      return false;
    }

    if (id) {
      const prevStoredId = await AsyncStorage.getItem(storageKeyForRole(role)).catch(() => null);
      if (prevStoredId && prevStoredId === id) {
        handledNotificationIds.add(scopedKey);
        return false;
      }
      handledNotificationIds.add(scopedKey);
      await AsyncStorage.setItem(storageKeyForRole(role), id).catch(() => {});
    }

    try {
      const clearFn = (Notifications as any).clearLastNotificationResponseAsync;
      if (typeof clearFn === 'function') {
        await clearFn();
      }
    } catch {}

    const data = extractNotificationResponseData(response);
    onNavigate(data);
    return true;
  } catch (err: any) {
    console.warn('[NotificationDeepLink] Cold-start check note:', err?.message);
    return false;
  }
}
