import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { OrderVoiceAlertService } from './orderVoiceAlertService';
import {
  MerchantHoursService,
  evaluateMerchantOpenByDeviceClock,
  type MerchantDaySchedule,
} from './merchantHoursService';

export interface DayScheduleConfig {
  dayOfWeek: number; // 0 = Sun, 1 = Mon, 2 = Tue, 3 = Wed, 4 = Thu, 5 = Fri, 6 = Sat
  dayName: string;   // 'วันจันทร์', 'วันอังคาร', ...
  dayShort: string;  // 'จ.', 'อ.', ...
  isEnabled: boolean;// true = เปิด, false = ปิดประจำวัน
  openTime: string;  // '08:00'
  closeTime: string; // '17:00'
}

export interface MerchantDailySchedule {
  isScheduleEnabled: boolean; // เปิด-ปิดอัตโนมัติตามเวลาเครื่องและตารางเวลาทำการเสมอ
  manualOverride: 'open' | 'closed' | 'none';
  manualOverrideWindowKey?: string | null; // ล็อก override เฉพาะรอบเวลาปัจจุบันเท่านั้น พอเปลี่ยนรอบจะกลับไปอิงเวลาเครื่องอัตโนมัติ
  openTimeCommon: string;
  closeTimeCommon: string;
  days: DayScheduleConfig[];
  updatedAt: string;
}

const DEFAULT_DAYS: DayScheduleConfig[] = [
  { dayOfWeek: 1, dayName: 'วันจันทร์', dayShort: 'จ.', isEnabled: true, openTime: '08:00', closeTime: '17:00' },
  { dayOfWeek: 2, dayName: 'วันอังคาร', dayShort: 'อ.', isEnabled: true, openTime: '08:00', closeTime: '17:00' },
  { dayOfWeek: 3, dayName: 'วันพุธ', dayShort: 'พ.', isEnabled: true, openTime: '08:00', closeTime: '17:00' },
  { dayOfWeek: 4, dayName: 'วันพฤหัสบดี', dayShort: 'พฤ.', isEnabled: true, openTime: '08:00', closeTime: '17:00' },
  { dayOfWeek: 5, dayName: 'วันศุกร์', dayShort: 'ศ.', isEnabled: true, openTime: '08:00', closeTime: '17:00' },
  { dayOfWeek: 6, dayName: 'วันเสาร์', dayShort: 'ส.', isEnabled: true, openTime: '08:00', closeTime: '17:00' },
  { dayOfWeek: 0, dayName: 'วันอาทิตย์', dayShort: 'อา.', isEnabled: true, openTime: '08:00', closeTime: '17:00' },
];

export const DEFAULT_SCHEDULE: MerchantDailySchedule = {
  isScheduleEnabled: true,
  manualOverride: 'none',
  manualOverrideWindowKey: null,
  openTimeCommon: '08:00',
  closeTimeCommon: '17:00',
  days: DEFAULT_DAYS,
  updatedAt: new Date().toISOString(),
};

export class MerchantScheduleService {
  private static getStorageKey(merchantId: number) {
    return `dumri_merchant_schedule_${merchantId}`;
  }

  private static getIsOpenKey(merchantId: number) {
    return `dumri_merchant_is_open_${merchantId}`;
  }

  /**
   * Get store schedule configuration
   */
  static async getSchedule(merchantId: number): Promise<MerchantDailySchedule> {
    try {
      let raw: string | null = null;
      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          raw = window.localStorage.getItem(this.getStorageKey(merchantId));
        } catch {}
      }
      if (!raw) {
        raw = await AsyncStorage.getItem(this.getStorageKey(merchantId));
      }
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_SCHEDULE,
          ...parsed,
          days: Array.isArray(parsed.days) && parsed.days.length === 7 ? parsed.days : DEFAULT_DAYS,
        };
      }
    } catch (e) {
      console.warn('Error reading schedule from AsyncStorage:', e);
    }
    return { ...DEFAULT_SCHEDULE };
  }

  /**
   * Save store schedule configuration and re-evaluate open status
   */
  static async saveSchedule(
    merchantId: number,
    schedule: MerchantDailySchedule
  ): Promise<{ schedule: MerchantDailySchedule; isOpen: boolean; statusMessage: string }> {
    const updated: MerchantDailySchedule = {
      ...schedule,
      updatedAt: new Date().toISOString(),
    };

    try {
      const serialized = JSON.stringify(updated);
      await AsyncStorage.setItem(this.getStorageKey(merchantId), serialized);
      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          window.localStorage.setItem(this.getStorageKey(merchantId), serialized);
        } catch {}
      }

      // If auto schedule is enabled and not manually closed, clear stale manual closed flags
      if (updated.isScheduleEnabled && updated.manualOverride !== 'closed') {
        try {
          await AsyncStorage.removeItem(this.getIsOpenKey(merchantId));
          await AsyncStorage.removeItem('dumri_merchant_is_open');
          if (typeof window !== 'undefined' && window?.localStorage) {
            window.localStorage.removeItem(this.getIsOpenKey(merchantId));
            window.localStorage.removeItem('dumri_merchant_is_open');
          }
        } catch {}
      }
    } catch (e) {
      console.warn('Error saving schedule:', e);
    }

    const { isOpen, statusMessage } = await this.evaluateStatus(merchantId, updated);
    return { schedule: updated, isOpen, statusMessage };
  }

  /**
   * Explicitly toggle open/close status manually
   * When manualOverride is set to 'closed', it GUARANTEES the store remains closed across refresh!
   */
  static async setManualIsOpen(merchantId: number, isOpen: boolean): Promise<boolean> {
    try {
      const boolStr = isOpen ? 'true' : 'false';

      // 1. Save persistent boolean state in both AsyncStorage and window.localStorage
      await AsyncStorage.setItem(this.getIsOpenKey(merchantId), boolStr);
      await AsyncStorage.setItem('dumri_merchant_is_open', boolStr);

      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          window.localStorage.setItem(this.getIsOpenKey(merchantId), boolStr);
          window.localStorage.setItem('dumri_merchant_is_open', boolStr);
        } catch {}
      }

      // 2. Update merchant profile cache if present
      const profRaw = await AsyncStorage.getItem(`dumri_merchant_profile_${merchantId}`);
      if (profRaw) {
        try {
          const prof = JSON.parse(profRaw);
          prof.is_open = isOpen;
          const updatedProf = JSON.stringify(prof);
          await AsyncStorage.setItem(`dumri_merchant_profile_${merchantId}`, updatedProf);
          if (typeof window !== 'undefined' && window?.localStorage) {
            window.localStorage.setItem(`dumri_merchant_profile_${merchantId}`, updatedProf);
          }
        } catch {}
      } else {
        const minimalProf = JSON.stringify({
          user_id: merchantId,
          is_open: isOpen,
          shop_name: '',
        });
        await AsyncStorage.setItem(`dumri_merchant_profile_${merchantId}`, minimalProf);
        if (typeof window !== 'undefined' && window?.localStorage) {
          window.localStorage.setItem(`dumri_merchant_profile_${merchantId}`, minimalProf);
        }
      }

      // 3. Scope manual override to the current device-clock schedule window so it
      // automatically returns to real device-clock schedule on the next window/day!
      const liveHours = await MerchantHoursService.getHours(merchantId);
      const clockEval = evaluateMerchantOpenByDeviceClock(liveHours, new Date());
      const currentSchedule = await this.getSchedule(merchantId);
      currentSchedule.isScheduleEnabled = true;
      // If merchant matches the natural schedule again, clear override; otherwise scope it to this window
      if (isOpen === clockEval.isWithinHours) {
        currentSchedule.manualOverride = 'none';
        currentSchedule.manualOverrideWindowKey = null;
      } else {
        currentSchedule.manualOverride = isOpen ? 'open' : 'closed';
        currentSchedule.manualOverrideWindowKey = clockEval.windowKey;
      }
      const schedJson = JSON.stringify(currentSchedule);
      await AsyncStorage.setItem(this.getStorageKey(merchantId), schedJson);
      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          window.localStorage.setItem(this.getStorageKey(merchantId), schedJson);
        } catch {}
      }

      // 4. Update voice alert service
      await OrderVoiceAlertService.setMerchantOpen(isOpen);

      // 5. Sync to Supabase
      try {
        await supabase
          .from('merchant_profiles')
          .update({ is_open: isOpen })
          .eq('user_id', merchantId);

        // Also try RPC fallback if defined
        await supabase.rpc('fn_merchant_set_open', { p_is_open: isOpen });
      } catch (e) {
        console.warn('Supabase toggleOpen sync notice:', e);
      }
    } catch (err) {
      console.warn('Error in setManualIsOpen:', err);
    }

    return isOpen;
  }

  /**
   * Clear any temporary manual override (called when merchant updates operating hours)
   */
  static async clearManualOverride(merchantId: number): Promise<void> {
    try {
      const currentSchedule = await this.getSchedule(merchantId);
      currentSchedule.isScheduleEnabled = true;
      currentSchedule.manualOverride = 'none';
      currentSchedule.manualOverrideWindowKey = null;
      const schedJson = JSON.stringify(currentSchedule);
      await AsyncStorage.setItem(this.getStorageKey(merchantId), schedJson);
      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          window.localStorage.setItem(this.getStorageKey(merchantId), schedJson);
        } catch {}
      }
    } catch {}
  }

  /**
   * Evaluate the real effective open/close status of the store strictly using
   * the device's local clock (`new Date()`) against live `MerchantHoursService` 7-day hours,
   * with optional temporary window-scoped manual override (GrabMerchant / LINE MAN standard).
   */
  static async evaluateStatus(
    merchantId: number,
    providedSchedule?: MerchantDailySchedule,
    providedHours?: MerchantDaySchedule[]
  ): Promise<{
    isOpen: boolean;
    statusMessage: string;
    statusLabel: string;
    isAutoScheduled: boolean;
    isWithinScheduledHours: boolean;
    isManualOverride: boolean;
    activeRangeText: string;
    nextOpenText: string;
    deviceTimeHHMM: string;
  }> {
    const now = new Date();
    const hours = providedHours || (await MerchantHoursService.getHours(merchantId));
    const clockEval = evaluateMerchantOpenByDeviceClock(hours, now);
    const schedule = providedSchedule || (await this.getSchedule(merchantId));

    // Check if an explicit manual override applies strictly to the CURRENT schedule window
    const overrideMatchesCurrentWindow =
      Boolean(schedule.manualOverrideWindowKey) &&
      schedule.manualOverrideWindowKey === clockEval.windowKey;

    if (overrideMatchesCurrentWindow && schedule.manualOverride === 'closed') {
      return {
        isOpen: false,
        statusMessage: 'ปิดรับออเดอร์ชั่วคราว (กำหนดโดยร้านค้า)',
        statusLabel: 'ปิดรับออเดอร์ชั่วคราว',
        isAutoScheduled: false,
        isWithinScheduledHours: clockEval.isWithinHours,
        isManualOverride: true,
        activeRangeText: clockEval.activeRangeText,
        nextOpenText: clockEval.nextOpenText,
        deviceTimeHHMM: clockEval.deviceTimeHHMM,
      };
    }

    if (overrideMatchesCurrentWindow && schedule.manualOverride === 'open') {
      return {
        isOpen: true,
        statusMessage: `เปิดรับออเดอร์พิเศษ (นอกเวลาทำการ • เวลาเครื่อง ${clockEval.deviceTimeHHMM} น.)`,
        statusLabel: `เปิดพิเศษ (นอกเวลา) • ${clockEval.deviceTimeHHMM}`,
        isAutoScheduled: false,
        isWithinScheduledHours: clockEval.isWithinHours,
        isManualOverride: true,
        activeRangeText: clockEval.activeRangeText,
        nextOpenText: clockEval.nextOpenText,
        deviceTimeHHMM: clockEval.deviceTimeHHMM,
      };
    }

    // Default: strictly follow device local clock against merchant operating hours!
    const effectiveOpen = clockEval.isWithinHours;
    void OrderVoiceAlertService.setMerchantOpen(effectiveOpen).catch(() => {});

    return {
      isOpen: effectiveOpen,
      statusMessage: effectiveOpen
        ? `เปิดทำการตามเวลาเครื่อง (${clockEval.activeRangeText} น.)`
        : `ปิดทำการตามเวลาเครื่อง (${clockEval.nextOpenText})`,
      statusLabel: clockEval.statusLabel,
      isAutoScheduled: true,
      isWithinScheduledHours: clockEval.isWithinHours,
      isManualOverride: false,
      activeRangeText: clockEval.activeRangeText,
      nextOpenText: clockEval.nextOpenText,
      deviceTimeHHMM: clockEval.deviceTimeHHMM,
    };
  }
}
