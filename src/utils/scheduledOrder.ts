import type { MerchantDaySchedule } from '../services/merchantHoursService';
import type { AppLanguage } from '../i18n/customerTranslations';

export const SCHEDULED_RIDER_DISPATCH_BEFORE_MIN = 40;
export const SCHEDULED_MERCHANT_ALERT_BEFORE_RIDER_MIN = 15;
export const SCHEDULED_MERCHANT_ALERT_BEFORE_DELIVERY_MIN =
  SCHEDULED_RIDER_DISPATCH_BEFORE_MIN + SCHEDULED_MERCHANT_ALERT_BEFORE_RIDER_MIN; // 55 min
export const MERCHANT_PREP_LEAD_MIN = SCHEDULED_MERCHANT_ALERT_BEFORE_DELIVERY_MIN; // 55 min
export const SCHEDULED_MIN_LEAD_TIME_MIN = 60;
export const SCHEDULED_SERVER_GRACE_MIN = 55;
export const SCHEDULED_MAX_LEAD_TIME_HOURS = 72;
export const SCHEDULED_SLOT_STEP_MIN = 15;

export interface ScheduledOrderTimestamps {
  scheduledForIso: string;
  riderDispatchAtIso: string;
  merchantAlertAtIso: string;
}

export interface ScheduledTimeSlotOption {
  value: string;
  label: string;
  sublabel: string;
  scheduledForIso: string;
  riderDispatchHHMM: string;
  merchantAlertHHMM: string;
}

export interface ScheduledOrderLike {
  is_scheduled?: boolean | null;
  status?: string | null;
  scheduled_for?: string | null;
  merchant_alert_at?: string | null;
  rider_dispatch_at?: string | null;
  merchant_scheduled_notified_at?: string | null;
  rider_scheduled_dispatched_at?: string | null;
  accepted_at?: string | null;
  rider_id?: number | null;
}

function toValidDate(raw?: string | Date | null): Date | null {
  if (!raw) return null;
  const d = raw instanceof Date ? new Date(raw.getTime()) : new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatClockHHMM(raw?: string | Date | null): string {
  const d = toValidDate(raw);
  if (!d) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatScheduledTimeThai(
  raw?: string | Date | null,
  now: Date = new Date(),
  lang: AppLanguage = 'th'
): string {
  const d = toValidDate(raw);
  if (!d) return '';
  const hhmm = formatClockHHMM(d);

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((targetStart - todayStart) / 86_400_000);

  if (lang === 'en') {
    if (diffDays === 0) return `Today ${hhmm}`;
    if (diffDays === 1) return `Tomorrow ${hhmm}`;
    const datePartEn = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    return `${datePartEn} ${hhmm}`;
  }

  if (diffDays === 0) return `วันนี้ ${hhmm} น.`;
  if (diffDays === 1) return `พรุ่งนี้ ${hhmm} น.`;

  const datePart = d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
  return `${datePart} ${hhmm} น.`;
}

/**
 * Given target receive timestamp `T`:
 * - riderDispatchAt = T - 40 min
 * - merchantAlertAt = T - 55 min (15 min before rider pickup dispatch)
 */
export function computeScheduledOrderTimestamps(
  scheduledFor: string | Date
): ScheduledOrderTimestamps | null {
  const target = toValidDate(scheduledFor);
  if (!target) return null;

  const targetMs = target.getTime();
  const riderMs = targetMs - SCHEDULED_RIDER_DISPATCH_BEFORE_MIN * 60_000;
  const merchantMs = targetMs - SCHEDULED_MERCHANT_ALERT_BEFORE_DELIVERY_MIN * 60_000;

  return {
    scheduledForIso: new Date(targetMs).toISOString(),
    riderDispatchAtIso: new Date(riderMs).toISOString(),
    merchantAlertAtIso: new Date(merchantMs).toISOString(),
  };
}

export function validateScheduledOrderTime(
  scheduledFor?: string | Date | null,
  nowMs: number = Date.now()
): {
  valid: boolean;
  error?: string;
  timestamps?: ScheduledOrderTimestamps;
} {
  const target = toValidDate(scheduledFor);
  if (!target) {
    return { valid: false, error: 'กรุณาเลือกวันและเวลาที่ต้องการรับอาหารล่วงหน้า' };
  }

  const diffMs = target.getTime() - nowMs;
  if (diffMs < SCHEDULED_SERVER_GRACE_MIN * 60_000) {
    return {
      valid: false,
      error: `กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย ${SCHEDULED_MIN_LEAD_TIME_MIN} นาทีจากเวลาปัจจุบัน`,
    };
  }
  if (diffMs > SCHEDULED_MAX_LEAD_TIME_HOURS * 3_600_000) {
    return {
      valid: false,
      error: `สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน ${SCHEDULED_MAX_LEAD_TIME_HOURS} ชั่วโมง`,
    };
  }

  const timestamps = computeScheduledOrderTimestamps(target);
  if (!timestamps) {
    return { valid: false, error: 'รูปแบบเวลานัดรับไม่ถูกต้อง' };
  }

  return { valid: true, timestamps };
}

function parseMinutesOfDay(hhmm?: string | null, fallbackMin = 8 * 60): number {
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return fallbackMin;
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return hh * 60 + mm;
}

/**
 * Generates 15-minute `CompactSelectDropdown` slots for a target day (`0` = today, `1` = tomorrow)
 * bounded by merchant opening hours and minimum 60-minute lead time.
 */
export function buildScheduledTimeSlots(params: {
  dayOffset: 0 | 1;
  now?: Date;
  schedules?: MerchantDaySchedule[] | null;
  stepMin?: number;
  lang?: AppLanguage;
}): ScheduledTimeSlotOption[] {
  const lang: AppLanguage = params.lang === 'en' ? 'en' : 'th';
  const now = params.now ? new Date(params.now.getTime()) : new Date();
  const stepMin = Math.max(5, Math.floor(params.stepMin || SCHEDULED_SLOT_STEP_MIN));
  const minTargetMs = now.getTime() + SCHEDULED_MIN_LEAD_TIME_MIN * 60_000;
  const maxTargetMs = now.getTime() + SCHEDULED_MAX_LEAD_TIME_HOURS * 3_600_000;

  const targetDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + params.dayOffset);
  const weekday = targetDay.getDay();
  const schedules = Array.isArray(params.schedules) ? params.schedules : [];
  const daySched = schedules.find((s) => s.weekday === weekday);

  if (schedules.length > 0 && daySched && daySched.is_open === false) {
    return [];
  }

  const openMin = daySched ? parseMinutesOfDay(daySched.open_time, 8 * 60) : 8 * 60;
  let closeMin = daySched ? parseMinutesOfDay(daySched.close_time, 21 * 60) : 21 * 60;
  if (closeMin <= openMin) {
    // Overnight closing (e.g. 18:00 - 02:00) extends into next morning
    closeMin += 24 * 60;
  }

  // Earliest selectable slot must be at least openMin + 55 (MERCHANT_PREP_LEAD_MIN)
  // so merchant_alert_at (scheduled_for - 55m) NEVER fires before store open_time.
  const earliestOpenSlotMin = openMin + MERCHANT_PREP_LEAD_MIN;
  const firstCandidateMin = Math.ceil(earliestOpenSlotMin / stepMin) * stepMin;
  const results: ScheduledTimeSlotOption[] = [];

  for (let m = firstCandidateMin; m <= closeMin; m += stepMin) {
    const slotDate = new Date(
      targetDay.getFullYear(),
      targetDay.getMonth(),
      targetDay.getDate(),
      Math.floor(m / 60),
      m % 60,
      0,
      0
    );
    const slotMs = slotDate.getTime();
    if (slotMs < minTargetMs || slotMs > maxTargetMs) continue;

    const ts = computeScheduledOrderTimestamps(slotDate);
    if (!ts) continue;

    const hhmm = formatClockHHMM(slotDate);
    const riderDispatchHHMM = formatClockHHMM(ts.riderDispatchAtIso);
    const merchantAlertHHMM = formatClockHHMM(ts.merchantAlertAtIso);

    results.push({
      value: ts.scheduledForIso,
      label: lang === 'en' ? `Receive ${hhmm}` : `รับ ${hhmm} น.`,
      sublabel:
        lang === 'en'
          ? `Shop alert ${merchantAlertHHMM} • Rider pickup ${riderDispatchHHMM}`
          : `แจ้งร้าน ${merchantAlertHHMM} • ไรเดอร์เข้ารับ ${riderDispatchHHMM} น.`,
      scheduledForIso: ts.scheduledForIso,
      riderDispatchHHMM,
      merchantAlertHHMM,
    });
  }

  return results;
}

export interface EarliestScheduledSlotResult {
  dayOffset: 0 | 1;
  slotIso: string | null;
  slots: ScheduledTimeSlotOption[];
  hasAnySlot: boolean;
}

/**
 * Picks the earliest valid scheduled receive slot (today if available, else tomorrow),
 * keeping `preferredIso` if it is still valid for either day.
 */
export function pickEarliestScheduledSlot(params: {
  schedules?: MerchantDaySchedule[] | null;
  now?: Date;
  stepMin?: number;
  lang?: AppLanguage;
  preferredIso?: string | null;
}): EarliestScheduledSlotResult {
  const todaySlots = buildScheduledTimeSlots({
    dayOffset: 0,
    now: params.now,
    schedules: params.schedules,
    stepMin: params.stepMin,
    lang: params.lang,
  });
  const tomorrowSlots = buildScheduledTimeSlots({
    dayOffset: 1,
    now: params.now,
    schedules: params.schedules,
    stepMin: params.stepMin,
    lang: params.lang,
  });

  if (params.preferredIso && todaySlots.some((s) => s.value === params.preferredIso)) {
    return {
      dayOffset: 0,
      slotIso: params.preferredIso,
      slots: todaySlots,
      hasAnySlot: true,
    };
  }
  if (params.preferredIso && tomorrowSlots.some((s) => s.value === params.preferredIso)) {
    return {
      dayOffset: 1,
      slotIso: params.preferredIso,
      slots: tomorrowSlots,
      hasAnySlot: true,
    };
  }
  if (todaySlots.length > 0) {
    return {
      dayOffset: 0,
      slotIso: todaySlots[0].value,
      slots: todaySlots,
      hasAnySlot: true,
    };
  }
  if (tomorrowSlots.length > 0) {
    return {
      dayOffset: 1,
      slotIso: tomorrowSlots[0].value,
      slots: tomorrowSlots,
      hasAnySlot: true,
    };
  }
  return {
    dayOffset: 1,
    slotIso: null,
    slots: [],
    hasAnySlot: false,
  };
}

export type ClosedShopScheduleDecision =
  | { action: 'keep_for_multi_shop' }
  | { action: 'auto_scheduled'; dayOffset: 0 | 1; slotIso: string | null; hasAnySlot: boolean }
  | { action: 'reset_to_now' }
  | { action: 'noop' };

/**
 * Decides whether entering a store should auto-switch into scheduled pre-order mode,
 * protect an existing multi-shop open-store cart, or clear stale scheduled mode.
 */
export function resolveClosedShopScheduleAction(params: {
  merchantId: number;
  isMerchantOpen: boolean;
  shopBuckets: ReadonlyArray<{ merchantId: number }>;
  currentMode: 'now' | 'scheduled';
  preferredIso?: string | null;
  schedules?: MerchantDaySchedule[] | null;
  now?: Date;
  lang?: AppLanguage;
}): ClosedShopScheduleDecision {
  const hasOtherShopInCart = params.shopBuckets.some(
    (b) => Number(b.merchantId) !== Number(params.merchantId)
  );
  if (!params.isMerchantOpen && hasOtherShopInCart) {
    return { action: 'keep_for_multi_shop' };
  }
  if (!params.isMerchantOpen && !hasOtherShopInCart) {
    const earliest = pickEarliestScheduledSlot({
      schedules: params.schedules,
      now: params.now,
      lang: params.lang,
      preferredIso: params.preferredIso,
    });
    return {
      action: 'auto_scheduled',
      dayOffset: earliest.dayOffset,
      slotIso: earliest.slotIso,
      hasAnySlot: earliest.hasAnySlot,
    };
  }
  if (params.isMerchantOpen && params.shopBuckets.length === 0 && params.currentMode === 'scheduled') {
    return { action: 'reset_to_now' };
  }
  return { action: 'noop' };
}

/**
 * True once a scheduled order reaches `merchant_alert_at` (`T - 55m` = 15m before rider dispatch)
 * or is already accepted/notified. Always true for normal immediate orders.
 */
export function isScheduledOrderReadyForMerchantAlert(
  order: ScheduledOrderLike | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!order?.is_scheduled) return true;
  if (order.merchant_scheduled_notified_at || order.accepted_at) return true;

  const st = String(order.status || '').toLowerCase();
  if (st && st !== 'placed' && st !== 'pending_payment') return true;

  let alertMs = toValidDate(order.merchant_alert_at)?.getTime() ?? null;
  if (alertMs === null && order.scheduled_for) {
    const computed = computeScheduledOrderTimestamps(order.scheduled_for);
    alertMs = computed ? new Date(computed.merchantAlertAtIso).getTime() : null;
  }
  if (alertMs === null) return true;

  return nowMs >= alertMs;
}

/**
 * True once a scheduled order reaches `rider_dispatch_at` (`T - 40m`)
 * or `pg_cron` marked `rider_scheduled_dispatched_at`. Always true for immediate orders.
 */
export function isScheduledOrderReadyForRiderDispatch(
  order: ScheduledOrderLike | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!order?.is_scheduled) return true;
  if (order.rider_scheduled_dispatched_at || order.rider_id) return true;

  let dispatchMs = toValidDate(order.rider_dispatch_at)?.getTime() ?? null;
  if (dispatchMs === null && order.scheduled_for) {
    const computed = computeScheduledOrderTimestamps(order.scheduled_for);
    dispatchMs = computed ? new Date(computed.riderDispatchAtIso).getTime() : null;
  }
  if (dispatchMs === null) return true;

  return nowMs >= dispatchMs;
}
