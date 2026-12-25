export type RiderJobPhase = 'idle' | 'en_route_pickup' | 'delivering';

export type RiderGpsPhase =
  | 'offline'
  | 'online_idle'
  | 'online_background'
  | 'en_route_pickup'
  | 'delivering';

export type RiderAppState = 'active' | 'background' | 'inactive' | 'unknown';

export interface RiderGpsSchedule {
  phase: RiderGpsPhase;
  intervalMs: number | null;
  intervalMinutes: number;
  label: string;
  shortLabel: string;
  shouldSyncImmediatelyOnEnter: boolean;
}

export interface MinimalRiderOrder {
  status?: string | null;
  delivery_mode?: string | null;
}

export interface MinimalLaundryLeg {
  leg?: string | null;
  order?: {
    status?: string | null;
  } | null;
}

export const RIDER_GPS_INTERVAL_MINUTES = {
  ONLINE_IDLE: 12,
  ONLINE_BACKGROUND: 15,
  EN_ROUTE_PICKUP: 10,
  DELIVERING: 2,
} as const;

export const RIDER_GPS_INTERVAL_MS = {
  ONLINE_IDLE: RIDER_GPS_INTERVAL_MINUTES.ONLINE_IDLE * 60 * 1000,
  ONLINE_BACKGROUND: RIDER_GPS_INTERVAL_MINUTES.ONLINE_BACKGROUND * 60 * 1000,
  EN_ROUTE_PICKUP: RIDER_GPS_INTERVAL_MINUTES.EN_ROUTE_PICKUP * 60 * 1000,
  DELIVERING: RIDER_GPS_INTERVAL_MINUTES.DELIVERING * 60 * 1000,
} as const;

const DELIVERING_ORDER_STATUSES = new Set(['picked_up', 'delivering']);
const EN_ROUTE_ORDER_STATUSES = new Set([
  'rider_assigned',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
  'placed',
]);

const DELIVERING_LAUNDRY_STATUSES = new Set(['picked_up_from_customer', 'delivering_to_customer']);
const EN_ROUTE_LAUNDRY_STATUSES = new Set(['pickup_assigned', 'return_assigned']);

const JOB_PHASE_PRIORITY: Record<RiderJobPhase, number> = {
  idle: 0,
  en_route_pickup: 1,
  delivering: 2,
};

/**
 * Resolves a rider's active job stage with priority: delivering (2m) > en_route_pickup (10m) > idle.
 * Self-pickup customer orders never count as active delivery work.
 */
export function resolveRiderJobPhase(
  orders: readonly MinimalRiderOrder[] = [],
  laundryLegs: readonly MinimalLaundryLeg[] = []
): RiderJobPhase {
  let highest: RiderJobPhase = 'idle';

  for (const order of orders) {
    if (!order || order.delivery_mode === 'pickup') continue;
    const status = String(order.status || '').trim();
    if (DELIVERING_ORDER_STATUSES.has(status)) {
      return 'delivering';
    }
    if (EN_ROUTE_ORDER_STATUSES.has(status)) {
      highest = 'en_route_pickup';
    }
  }

  for (const item of laundryLegs) {
    const status = String(item?.order?.status || '').trim();
    if (DELIVERING_LAUNDRY_STATUSES.has(status)) {
      return 'delivering';
    }
    if (EN_ROUTE_LAUNDRY_STATUSES.has(status)) {
      highest = 'en_route_pickup';
    }
  }

  return highest;
}

/**
 * Returns the highest-priority phase across multiple active rider hook consumers.
 */
export function mergeRiderJobPhases(phases: readonly RiderJobPhase[]): RiderJobPhase {
  let highest: RiderJobPhase = 'idle';
  for (const phase of phases) {
    if (JOB_PHASE_PRIORITY[phase] > JOB_PHASE_PRIORITY[highest]) {
      highest = phase;
    }
  }
  return highest;
}

/**
 * Computes the Option 1 Play-Store-safe GPS schedule for the rider's current state.
 */
export function resolveRiderGpsSchedule(params: {
  isOnline: boolean;
  jobPhase: RiderJobPhase;
  appState?: RiderAppState;
}): RiderGpsSchedule {
  if (!params.isOnline) {
    return {
      phase: 'offline',
      intervalMs: null,
      intervalMinutes: 0,
      label: 'ปิดรับงาน (หยุดส่งพิกัด GPS 100%)',
      shortLabel: 'ปิดส่งพิกัด',
      shouldSyncImmediatelyOnEnter: false,
    };
  }

  if (params.jobPhase === 'delivering') {
    return {
      phase: 'delivering',
      intervalMs: RIDER_GPS_INTERVAL_MS.DELIVERING,
      intervalMinutes: RIDER_GPS_INTERVAL_MINUTES.DELIVERING,
      label: 'กำลังไปส่งอาหาร (ส่งพิกัดทุก 2 นาที)',
      shortLabel: 'ส่งพิกัดทุก 2 นาที',
      shouldSyncImmediatelyOnEnter: true,
    };
  }

  if (params.jobPhase === 'en_route_pickup') {
    return {
      phase: 'en_route_pickup',
      intervalMs: RIDER_GPS_INTERVAL_MS.EN_ROUTE_PICKUP,
      intervalMinutes: RIDER_GPS_INTERVAL_MINUTES.EN_ROUTE_PICKUP,
      label: 'ได้งานแล้ว • กำลังไปรับของ (ส่งพิกัดทุก 10 นาที)',
      shortLabel: 'ส่งพิกัดทุก 10 นาที',
      shouldSyncImmediatelyOnEnter: true,
    };
  }

  const appState = params.appState ?? 'active';
  if (appState !== 'active') {
    return {
      phase: 'online_background',
      intervalMs: RIDER_GPS_INTERVAL_MS.ONLINE_BACKGROUND,
      intervalMinutes: RIDER_GPS_INTERVAL_MINUTES.ONLINE_BACKGROUND,
      label: 'พับแอปขณะเปิดรับงาน (จับพิกัดทันที + ทุก 15 นาที)',
      shortLabel: 'พับแอป • ทุก 15 นาที',
      shouldSyncImmediatelyOnEnter: true,
    };
  }

  return {
    phase: 'online_idle',
    intervalMs: RIDER_GPS_INTERVAL_MS.ONLINE_IDLE,
    intervalMinutes: RIDER_GPS_INTERVAL_MINUTES.ONLINE_IDLE,
    label: 'เปิดรับงาน (ว่าง • ส่งพิกัดทุก 12 นาที เพื่อรับสิทธิ์ใกล้ร้าน)',
    shortLabel: 'ส่งพิกัดทุก 12 นาที',
    shouldSyncImmediatelyOnEnter: true,
  };
}

/**
 * Returns the elapsed threshold required before a resume or notification wakeup pulls fresh GPS.
 */
export function getWakeupThresholdMs(jobPhase: RiderJobPhase): number {
  if (jobPhase === 'delivering') return RIDER_GPS_INTERVAL_MS.DELIVERING;
  if (jobPhase === 'en_route_pickup') return RIDER_GPS_INTERVAL_MS.EN_ROUTE_PICKUP;
  return RIDER_GPS_INTERVAL_MS.ONLINE_BACKGROUND;
}

/**
 * Fires 1-shot GPS capture immediately when an online rider folds or backgrounds the app.
 */
export function shouldTriggerBackgroundImmediateSync(params: {
  isOnline: boolean;
  prevAppState: RiderAppState;
  nextAppState: RiderAppState;
}): boolean {
  if (!params.isOnline) return false;
  return (
    params.prevAppState === 'active' &&
    (params.nextAppState === 'background' || params.nextAppState === 'inactive')
  );
}

function hasExceededWakeupThreshold(params: {
  isOnline: boolean;
  jobPhase: RiderJobPhase;
  lastSyncAtMs: number | null | undefined;
  nowMs?: number;
}): boolean {
  if (!params.isOnline) return false;
  if (!params.lastSyncAtMs || !Number.isFinite(params.lastSyncAtMs)) return true;
  const nowMs = params.nowMs ?? Date.now();
  return nowMs - params.lastSyncAtMs >= getWakeupThresholdMs(params.jobPhase);
}

export function shouldTriggerForegroundResumeSync(params: {
  isOnline: boolean;
  jobPhase: RiderJobPhase;
  lastSyncAtMs: number | null | undefined;
  nowMs?: number;
}): boolean {
  return hasExceededWakeupThreshold(params);
}

export function shouldTriggerNotificationWakeupSync(params: {
  isOnline: boolean;
  jobPhase: RiderJobPhase;
  lastSyncAtMs: number | null | undefined;
  nowMs?: number;
}): boolean {
  return hasExceededWakeupThreshold(params);
}
