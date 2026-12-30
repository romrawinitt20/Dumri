import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';

export type MerchantDaySchedule = {
  weekday: number; // 0 = Sunday, 1 = Monday ... 6 = Saturday (matches DB CHECK weekday >= 0 AND weekday <= 6)
  label: string;
  shortLabel: string;
  is_open: boolean;
  open_time: string; // HH:MM
  close_time: string; // HH:MM
};

const STORAGE_KEY_PREFIX = 'dumri_merchant_hours_v1_';
const HOURS_CACHE_TTL_MS = 60_000;
const hoursCache = new Map<number, { data: MerchantDaySchedule[]; fetchedAt: number }>();
const inFlightHours = new Map<number, Promise<MerchantDaySchedule[]>>();

/** Display order: Monday (1) -> Sunday (0), matching ShopeeFood / Thai business week */
export const THAI_WEEKDAY_ORDER: Array<{ weekday: number; label: string; shortLabel: string }> = [
  { weekday: 1, label: 'จันทร์', shortLabel: 'จ.' },
  { weekday: 2, label: 'อังคาร', shortLabel: 'อ.' },
  { weekday: 3, label: 'พุธ', shortLabel: 'พ.' },
  { weekday: 4, label: 'พฤหัสบดี', shortLabel: 'พฤ.' },
  { weekday: 5, label: 'ศุกร์', shortLabel: 'ศ.' },
  { weekday: 6, label: 'เสาร์', shortLabel: 'ส.' },
  { weekday: 0, label: 'อาทิตย์', shortLabel: 'อา.' },
];

export function getDefaultMerchantHours(): MerchantDaySchedule[] {
  return THAI_WEEKDAY_ORDER.map((d) => ({
    weekday: d.weekday,
    label: d.label,
    shortLabel: d.shortLabel,
    is_open: true,
    open_time: '08:00',
    close_time: '17:00',
  }));
}

function normalizeTimeHHMM(raw?: string | null, fallback = '08:00'): string {
  if (!raw) return fallback;
  const match = String(raw).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return fallback;
  const hh = Math.min(23, Math.max(0, Number(match[1])));
  const mm = Math.min(59, Math.max(0, Number(match[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function getTodaySchedule(
  schedules: MerchantDaySchedule[],
  now: Date = new Date()
): MerchantDaySchedule {
  const todayWeekday = now.getDay();
  return (
    schedules.find((s) => s.weekday === todayWeekday) || {
      weekday: todayWeekday,
      label: THAI_WEEKDAY_ORDER.find((d) => d.weekday === todayWeekday)?.label || 'วันนี้',
      shortLabel: THAI_WEEKDAY_ORDER.find((d) => d.weekday === todayWeekday)?.shortLabel || '',
      is_open: true,
      open_time: '08:00',
      close_time: '17:00',
    }
  );
}

export type DeviceClockHoursEvaluation = {
  isWithinHours: boolean;
  reason: 'within_hours' | 'outside_hours' | 'day_off';
  todaySchedule: MerchantDaySchedule;
  activeRangeText: string;
  nextOpenText: string;
  statusLabel: string;
  deviceTimeHHMM: string;
  windowKey: string;
};

function parseMinutes(hhmm: string): number {
  const [h, m] = normalizeTimeHHMM(hhmm, '08:00')
    .split(':')
    .map((v) => parseInt(v, 10) || 0);
  return h * 60 + m;
}

function formatLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function findNextOpenLabel(schedules: MerchantDaySchedule[], now: Date): string {
  const todayWeekday = now.getDay();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const todaySched = getTodaySchedule(schedules, now);

  if (todaySched.is_open) {
    const openMin = parseMinutes(todaySched.open_time);
    if (nowMin < openMin) {
      return `เปิด ${todaySched.open_time} น.`;
    }
  }

  for (let offset = 1; offset <= 7; offset++) {
    const targetWeekday = (todayWeekday + offset) % 7;
    const sched = schedules.find((s) => s.weekday === targetWeekday);
    if (sched && sched.is_open) {
      if (offset === 1) {
        return `เปิดพรุ่งนี้ ${sched.open_time} น.`;
      }
      return `เปิด${sched.shortLabel} ${sched.open_time} น.`;
    }
  }
  return 'ปิดให้บริการ';
}

/**
 * Evaluates whether the merchant store is currently OPEN or CLOSED strictly
 * against the device's local clock (`now`) and the 7-day operating schedule.
 * Supports daytime hours (e.g. 08:00-17:00) AND overnight hours (e.g. 18:00-02:00).
 */
export function evaluateMerchantOpenByDeviceClock(
  schedules: MerchantDaySchedule[],
  now: Date = new Date()
): DeviceClockHoursEvaluation {
  const safeSchedules =
    Array.isArray(schedules) && schedules.length === 7 ? schedules : getDefaultMerchantHours();
  const todaySchedule = getTodaySchedule(safeSchedules, now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const deviceTimeHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;
  const dateKey = formatLocalDateKey(now);

  // 1. Check overnight spillover from yesterday (e.g., yesterday was 18:00 - 02:00 and now is 01:15)
  const yesterdayWeekday = (now.getDay() + 6) % 7;
  const yesterdaySched = safeSchedules.find((s) => s.weekday === yesterdayWeekday);
  if (yesterdaySched && yesterdaySched.is_open) {
    const yOpen = parseMinutes(yesterdaySched.open_time);
    const yClose = parseMinutes(yesterdaySched.close_time);
    if (yOpen > yClose && nowMin < yClose) {
      const range = `${yesterdaySched.open_time} - ${yesterdaySched.close_time}`;
      return {
        isWithinHours: true,
        reason: 'within_hours',
        todaySchedule: yesterdaySched,
        activeRangeText: range,
        nextOpenText: '',
        statusLabel: `เปิดร้าน • ${range}`,
        deviceTimeHHMM,
        windowKey: `${dateKey}:overnight_prev:${range}`,
      };
    }
  }

  // 2. Today marked closed (day off)
  if (!todaySchedule.is_open) {
    const nextOpenText = findNextOpenLabel(safeSchedules, now);
    return {
      isWithinHours: false,
      reason: 'day_off',
      todaySchedule,
      activeRangeText: 'ปิดประจำวัน',
      nextOpenText,
      statusLabel: `ปิดประจำวัน • ${nextOpenText}`,
      deviceTimeHHMM,
      windowKey: `${dateKey}:day_off`,
    };
  }

  const openMin = parseMinutes(todaySchedule.open_time);
  const closeMin = parseMinutes(todaySchedule.close_time);
  const range = `${todaySchedule.open_time} - ${todaySchedule.close_time}`;

  const isWithinHours =
    openMin < closeMin
      ? nowMin >= openMin && nowMin < closeMin
      : openMin > closeMin
      ? nowMin >= openMin
      : true; // Equal times (e.g. 00:00 - 00:00) = 24 hrs

  if (isWithinHours) {
    return {
      isWithinHours: true,
      reason: 'within_hours',
      todaySchedule,
      activeRangeText: range,
      nextOpenText: '',
      statusLabel: `เปิดร้าน • ${range}`,
      deviceTimeHHMM,
      windowKey: `${dateKey}:open:${range}`,
    };
  }

  const nextOpenText = findNextOpenLabel(safeSchedules, now);
  const phase = nowMin < openMin ? `before_${todaySchedule.open_time}` : `after_${todaySchedule.close_time}`;
  return {
    isWithinHours: false,
    reason: 'outside_hours',
    todaySchedule,
    activeRangeText: range,
    nextOpenText,
    statusLabel: `ปิดร้าน (นอกเวลา) • ${nextOpenText}`,
    deviceTimeHHMM,
    windowKey: `${dateKey}:closed:${phase}`,
  };
}

export const MerchantHoursService = {
  async getHours(merchantId: number): Promise<MerchantDaySchedule[]> {
    const defaults = getDefaultMerchantHours();
    const safeId = Number(merchantId);
    if (!Number.isFinite(safeId) || safeId <= 0) return defaults;

    const cached = hoursCache.get(safeId);
    if (cached && Date.now() - cached.fetchedAt < HOURS_CACHE_TTL_MS) {
      return cached.data;
    }
    const inFlight = inFlightHours.get(safeId);
    if (inFlight) {
      return inFlight;
    }

    const flight = (async (): Promise<MerchantDaySchedule[]> => {
      // 1. Online-first: public.merchant_hours
      try {
        const { data, error } = await supabase
          .from('merchant_hours')
          .select('weekday, open_time, close_time, is_open')
          .eq('merchant_id', safeId);

        if (!error && Array.isArray(data) && data.length > 0) {
          const byDay = new Map<number, any>();
          data.forEach((row: any) => {
            byDay.set(Number(row.weekday), row);
          });
          const merged = THAI_WEEKDAY_ORDER.map((d) => {
            const r = byDay.get(d.weekday);
            return {
              weekday: d.weekday,
              label: d.label,
              shortLabel: d.shortLabel,
              is_open: r ? r.is_open !== false : true,
              open_time: normalizeTimeHHMM(r?.open_time, '08:00'),
              close_time: normalizeTimeHHMM(r?.close_time, '17:00'),
            };
          });
          hoursCache.set(safeId, { data: merged, fetchedAt: Date.now() });
          await AsyncStorage.setItem(`${STORAGE_KEY_PREFIX}${safeId}`, JSON.stringify(merged)).catch(() => {});
          return merged;
        }
      } catch (e) {
        console.warn('MerchantHoursService.getHours warning:', e);
      }

      // 2. Local cache fallback
      try {
        const cachedRaw = await AsyncStorage.getItem(`${STORAGE_KEY_PREFIX}${safeId}`);
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw) as MerchantDaySchedule[];
          if (Array.isArray(parsed) && parsed.length === 7) {
            hoursCache.set(safeId, { data: parsed, fetchedAt: Date.now() });
            return parsed;
          }
        }
      } catch {}

      hoursCache.set(safeId, { data: defaults, fetchedAt: Date.now() });
      return defaults;
    })().finally(() => {
      inFlightHours.delete(safeId);
    });
    inFlightHours.set(safeId, flight);
    return flight;
  },

  async saveDaySchedule(
    merchantId: number,
    day: { weekday: number; is_open: boolean; open_time: string; close_time: string }
  ): Promise<MerchantDaySchedule[]> {
    const safeId = Number(merchantId);
    const current = await this.getHours(safeId);
    hoursCache.delete(safeId);
    const openTime = normalizeTimeHHMM(day.open_time, '08:00');
    const closeTime = normalizeTimeHHMM(day.close_time, '17:00');

    const updated = current.map((row) =>
      row.weekday === day.weekday
        ? {
            ...row,
            is_open: Boolean(day.is_open),
            open_time: openTime,
            close_time: closeTime,
          }
        : row
    );

    await AsyncStorage.setItem(`${STORAGE_KEY_PREFIX}${safeId}`, JSON.stringify(updated)).catch(() => {});

    try {
      const { data: existingRows } = await supabase
        .from('merchant_hours')
        .select('id, weekday')
        .eq('merchant_id', safeId);

      const idByWeekday = new Map<number, number>();
      if (Array.isArray(existingRows)) {
        for (const r of existingRows) {
          idByWeekday.set(Number(r.weekday), Number(r.id));
        }
      }

      // Ensure all 7 days exist in public.merchant_hours so server-side auto-open stays complete
      const toInsert: Array<{
        merchant_id: number;
        weekday: number;
        open_time: string;
        close_time: string;
        is_open: boolean;
      }> = [];
      for (const row of updated) {
        if (!idByWeekday.has(row.weekday)) {
          toInsert.push({
            merchant_id: safeId,
            weekday: row.weekday,
            open_time: `${row.open_time}:00`,
            close_time: `${row.close_time}:00`,
            is_open: Boolean(row.is_open),
          });
        }
      }
      if (toInsert.length > 0) {
        await supabase.from('merchant_hours').insert(toInsert);
      }

      const existingEditedId = idByWeekday.get(day.weekday);
      if (existingEditedId) {
        await supabase
          .from('merchant_hours')
          .update({
            open_time: `${openTime}:00`,
            close_time: `${closeTime}:00`,
            is_open: Boolean(day.is_open),
          })
          .eq('id', existingEditedId);
      }
    } catch (e) {
      console.warn('MerchantHoursService.saveDaySchedule sync warning:', e);
    }

    hoursCache.set(safeId, { data: updated, fetchedAt: Date.now() });
    return updated;
  },

  clearMemoryCache(): void {
    hoursCache.clear();
    inFlightHours.clear();
  },
};
