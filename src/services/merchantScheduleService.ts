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
  private static lastSyncedDbOpen = new Map<number, boolean>();

  static clearMemoryCache(): void {
    this.lastSyncedDbOpen.clear();
  }

  private static getStorageKey(merchantId: number) {
    return `dumri_merchant_schedule_${merchantId}`;
  }

  private static getIsOpenKey(merchantId: number) {
    return `dumri_merchant_is_open_${merchantId}`;
  }

  /**
   * Authoritatively persist merchant open/close status to Supabase (`merchant_profiles.is_open`).
   * Tries `fn_merchant_set_open` RPC first, falling back to direct UPDATE, and checks `{ error }`.
   */
  static async syncIsOpenToSupabase(
    merchantId: number,
    isOpen: boolean,
    options?: { throwOnFailure?: boolean }
  ): Promise<boolean> {
    if (!Number.isFinite(merchantId) || merchantId <= 0) return false;
    try {
      const { error: rpcErr } = await supabase.rpc('fn_merchant_set_open', {
        p_is_open: isOpen,
      });
      if (!rpcErr) {
        this.lastSyncedDbOpen.set(merchantId, isOpen);
        return true;
      }

      const { data: updRows, error: updErr } = await supabase
        .from('merchant_profiles')
        .update({ is_open: isOpen })
        .eq('user_id', merchantId)
        .select('user_id, is_open');

      if (!updErr && Array.isArray(updRows) && updRows.length > 0) {
        this.lastSyncedDbOpen.set(merchantId, isOpen);
        return true;
      }

      const msg =
        rpcErr?.message ||
        updErr?.message ||
        'ไม่สามารถอัปเดตสถานะเปิด-ปิดร้านบนเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง';
      console.warn('MerchantScheduleService.syncIsOpenToSupabase failed:', msg);
      if (options?.throwOnFailure) {
        throw new Error(msg);
      }
      return false;
    } catch (e: any) {
      const msg =
        e?.message || 'ไม่สามารถอัปเดตสถานะเปิด-ปิดร้านบนเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง';
      console.warn('MerchantScheduleService.syncIsOpenToSupabase exception:', msg);
      if (options?.throwOnFailure) {
        throw new Error(msg);
      }
      return false;
    }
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
    await this.syncIsOpenToSupabase(merchantId, isOpen, { throwOnFailure: false });
    return { schedule: updated, isOpen, statusMessage };
  }

  /**
   * Explicitly toggle open/close status manually
   * When manualOverride is set to 'closed', it GUARANTEES the store remains closed across refresh!
   */
  static async setManualIsOpen(merchantId: number, isOpen: boolean): Promise<boolean> {
    // 1. Authoritatively sync to Supabase FIRST so failures never leave local state lying
    await this.syncIsOpenToSupabase(merchantId, isOpen, { throwOnFailure: true });

    try {
      const boolStr = isOpen ? 'true' : 'false';

      // 2. Save persistent boolean state in both AsyncStorage and window.localStorage
      await AsyncStorage.setItem(this.getIsOpenKey(merchantId), boolStr);
      await AsyncStorage.setItem('dumri_merchant_is_open', boolStr);

      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          window.localStorage.setItem(this.getIsOpenKey(merchantId), boolStr);
          window.localStorage.setItem('dumri_merchant_is_open', boolStr);
        } catch {}
      }

      // 3. Update merchant profile cache if present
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

      // 4. Scope manual override to the current device-clock schedule window so it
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

      // 5. Update voice alert service
      await OrderVoiceAlertService.setMerchantOpen(isOpen);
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
    providedHours?: MerchantDaySchedule[],
    serverOverride?: {
      state?: 'open' | 'closed' | null;
      windowKey?: string | null;
      isOpen?: boolean | null;
    }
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

    // Reconcile local override with authoritative server override when provided
    const hasServerOverrideArg = serverOverride !== undefined;
    const effectiveOverrideState = hasServerOverrideArg
      ? serverOverride?.state === 'open' || serverOverride?.state === 'closed'
        ? serverOverride.state
        : 'none'
      : schedule.manualOverride;
    const effectiveOverrideWindow = hasServerOverrideArg
      ? serverOverride?.windowKey || null
      : schedule.manualOverrideWindowKey || null;

    if (
      hasServerOverrideArg &&
      (schedule.manualOverride !== effectiveOverrideState ||
        (schedule.manualOverrideWindowKey || null) !== effectiveOverrideWindow)
    ) {
      const reconciled: MerchantDailySchedule = {
        ...schedule,
        manualOverride: effectiveOverrideState,
        manualOverrideWindowKey: effectiveOverrideWindow,
      };
      const serialized = JSON.stringify(reconciled);
      void AsyncStorage.setItem(this.getStorageKey(merchantId), serialized).catch(() => {});
      if (typeof window !== 'undefined' && window?.localStorage) {
        try {
          window.localStorage.setItem(this.getStorageKey(merchantId), serialized);
        } catch {}
      }
    }

    if (hasServerOverrideArg && typeof serverOverride?.isOpen === 'boolean') {
      this.lastSyncedDbOpen.set(merchantId, serverOverride.isOpen);
    }

    // Check if an explicit manual override applies strictly to the CURRENT schedule window
    const overrideMatchesCurrentWindow =
      Boolean(effectiveOverrideWindow) &&
      effectiveOverrideWindow === clockEval.windowKey;

    if (overrideMatchesCurrentWindow && effectiveOverrideState === 'closed') {
      void OrderVoiceAlertService.setMerchantOpen(false).catch(() => {});
      if (this.lastSyncedDbOpen.get(merchantId) !== false) {
        void this.syncIsOpenToSupabase(merchantId, false, { throwOnFailure: false });
      }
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

    if (overrideMatchesCurrentWindow && effectiveOverrideState === 'open') {
      void OrderVoiceAlertService.setMerchantOpen(true).catch(() => {});
      if (this.lastSyncedDbOpen.get(merchantId) !== true) {
        void this.syncIsOpenToSupabase(merchantId, true, { throwOnFailure: false });
      }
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
    if (this.lastSyncedDbOpen.get(merchantId) !== effectiveOpen) {
      void this.syncIsOpenToSupabase(merchantId, effectiveOpen, { throwOnFailure: false });
    }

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
