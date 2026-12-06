/**
 * Rider SLA & Auto-Reassignment Architecture
 * Modeled after industry standards (Grab, LINE MAN, ShopeeFood)
 * Governs pickup timelines, late movement warnings, and automatic job reassignment.
 */

export interface RiderSlaConfig {
  /** เวลารอไรเดอร์กดรับงานเมื่อมีออเดอร์เด้งเข้าแอป (วินาที) */
  ACCEPT_TIMEOUT_SEC: number;
  /** ระยะเวลาตรวจจับพิกัดนิ่ง ไม่เคลื่อนที่ไปร้านอาหาร (นาที) */
  STATIONARY_ALERT_MINUTES: number;
  /** ระยะเวลาเตือนฉุกเฉินระดับวิกฤต พร้อมเสียงแตรและนับถอยหลัง (นาที) */
  CRITICAL_WARNING_MINUTES: number;
  /** เวลากำหนดตัดงานอัตโนมัติ (Auto-Unassign Deadline) (นาที) */
  AUTO_UNASSIGN_DEADLINE_MINUTES: number;
  /** เวลาจับคู่ไรเดอร์รายใหม่ด่วน (วินาที) */
  FAST_REDISPATCH_WINDOW_SEC: number;
  /** ระยะเวลาพักงานไรเดอร์ชั่วคราวเมื่อถูกระบบตัดงาน (นาที) */
  RIDER_COOLDOWN_PENALTY_MINUTES: number;
  /** ระยะเคลื่อนที่ขั้นต่ำเพื่อพิสูจน์ว่าเริ่มเดินทาง (เมตร) */
  MIN_DISPLACEMENT_METERS: number;
}

export const DEFAULT_RIDER_SLA_CONFIG: RiderSlaConfig = {
  ACCEPT_TIMEOUT_SEC: 30, // ออเดอร์เด้ง: มีเวลาตัดสินใจ 30 วินาที
  STATIONARY_ALERT_MINUTES: 3, // 3 นาที: ไม่ขยับ แจ้งเตือนระดับที่ 1 (Soft Nudge)
  CRITICAL_WARNING_MINUTES: 5, // 5 นาที: ไม่ขยับ แจ้งเตือนระดับที่ 2 (แตรฉุกเฉิน + นับถอยหลัง)
  AUTO_UNASSIGN_DEADLINE_MINUTES: 7, // 7 นาที: ตัดงานอัตโนมัติ และยิงหาไรเดอร์คนใหม่ทันที
  FAST_REDISPATCH_WINDOW_SEC: 30, // ยิงหาไรเดอร์รายใหม่ที่ใกล้ที่สุดภายใน 30 วินาที
  RIDER_COOLDOWN_PENALTY_MINUTES: 15, // พักงานชั่วคราว 15 นาที
  MIN_DISPLACEMENT_METERS: 50, // ต้องขยับเกิน 50 เมตร
};

export type SlaAlertStage = 
  | 'NORMAL' // กำลังเดินทางปกติ
  | 'LEVEL_1_SOFT_NUDGE' // 3 นาที: เตือนข้อความ "อาหารพร้อมแล้ว รีบออกเดินทาง"
  | 'LEVEL_2_CRITICAL_ALARM' // 5 นาที: เตือนแตรดัง + เคานต์ดาวน์ 120 วิ
  | 'LEVEL_3_AUTO_UNASSIGN'; // 7 นาที: ตัดงานทันที และสลับไรเดอร์ใหม่

export interface SlaEvaluationResult {
  stage: SlaAlertStage;
  minutesElapsed: number;
  secondsRemainingToAutoDrop: number;
  shouldPlayUrgentHorn: boolean;
  shouldAutoUnassign: boolean;
  messageToRider: string;
  messageToMerchant: string;
  messageToCustomer: string;
}

export class RiderSlaService {
  /**
   * ประเมินสถานะความเร็วและการเดินทางของไรเดอร์เมื่อร้านค้าทำเสร็จแล้ว (Ready for Pickup)
   */
  static evaluatePickupLatency(
    minutesElapsed: number,
    distanceMovedMeters: number = 0,
    config: RiderSlaConfig = DEFAULT_RIDER_SLA_CONFIG
  ): SlaEvaluationResult {
    const isStationary = distanceMovedMeters < config.MIN_DISPLACEMENT_METERS;
    const remainingSeconds = Math.max(0, Math.round((config.AUTO_UNASSIGN_DEADLINE_MINUTES - minutesElapsed) * 60));

    if (minutesElapsed >= config.AUTO_UNASSIGN_DEADLINE_MINUTES && isStationary) {
      return {
        stage: 'LEVEL_3_AUTO_UNASSIGN',
        minutesElapsed,
        secondsRemainingToAutoDrop: 0,
        shouldPlayUrgentHorn: false,
        shouldAutoUnassign: true,
        messageToRider: '⚠️ ท่านใช้เวลานานเกินกำหนดโดยไม่เคลื่อนที่ ระบบได้ทำการถอดงานออกแล้ว',
        messageToMerchant: '🔄 ระบบกำลังประสานงานจัดส่งไรเดอร์คนใหม่ที่ใกล้ที่สุด เพื่อมารับอาหารโดยเร็ว',
        messageToCustomer: '🚀 อาหารของท่านปรุงเสร็จแล้ว ระบบกำลังจัดคิวไรเดอร์ที่ใกล้ที่สุดเพื่อนำส่งให้เร็วที่สุด',
      };
    }

    if (minutesElapsed >= config.CRITICAL_WARNING_MINUTES && isStationary) {
      return {
        stage: 'LEVEL_2_CRITICAL_ALARM',
        minutesElapsed,
        secondsRemainingToAutoDrop: remainingSeconds,
        shouldPlayUrgentHorn: true,
        shouldAutoUnassign: false,
        messageToRider: `🚨 ด่วน! อาหารที่ร้านพร้อมแล้ว กรุณาออกเดินทางทันที (ตัดงานอัตโนมัติในอีก ${Math.ceil(remainingSeconds / 60)} นาที)`,
        messageToMerchant: '⏳ ไรเดอร์กำลังเดินทางเข้ามารับอาหารที่ร้าน',
        messageToCustomer: '🛵 ไรเดอร์กำลังเดินทางไปยังร้านอาหารเพื่อรับสินค้า',
      };
    }

    if (minutesElapsed >= config.STATIONARY_ALERT_MINUTES && isStationary) {
      return {
        stage: 'LEVEL_1_SOFT_NUDGE',
        minutesElapsed,
        secondsRemainingToAutoDrop: remainingSeconds,
        shouldPlayUrgentHorn: false,
        shouldAutoUnassign: false,
        messageToRider: '🔔 ร้านค้าปรุงอาหารเสร็จแล้ว กรุณาเริ่มออกเดินทางไปยังร้านค้า',
        messageToMerchant: '🛵 ไรเดอร์รับงานแล้ว กำลังเดินทางมารับอาหาร',
        messageToCustomer: '🍳 ร้านค้ากำลังเตรียมส่งมอบอาหารให้ไรเดอร์',
      };
    }

    return {
      stage: 'NORMAL',
      minutesElapsed,
      secondsRemainingToAutoDrop: remainingSeconds,
      shouldPlayUrgentHorn: false,
      shouldAutoUnassign: false,
      messageToRider: '🧭 กำลังนำทางไปร้านค้าด้วย Google Maps',
      messageToMerchant: '🛵 ไรเดอร์กำลังเดินทางมาถึงร้าน',
      messageToCustomer: '🛵 ไรเดอร์กำลังเดินทางไปรับอาหาร',
    };
  }

  /**
   * ดึงไทม์ไลน์เปรียบเทียบมาตรฐานแพลตฟอร์มใหญ่สำหรับแสดงผลในระบบ
   */
  static getIndustryTimelineOverview() {
    return [
      {
        step: 1,
        time: 'T + 0 วิ',
        event: 'ร้านค้ากดอาหารพร้อมส่ง (Ready for Pickup)',
        action: 'ระบบยิงแจ้งเตือนไรเดอร์ในรัศมี 1 - 3 กม. (มีเวลาตัดสินใจ 30 วินาที)',
      },
      {
        step: 2,
        time: 'T + 3 นาที',
        event: 'ตรวจจับพิกัดนิ่ง (Stationary Geofence)',
        action: 'ไรเดอร์ไม่ขยับเกิน 50 เมตร → ส่งการแจ้งเตือนระดับที่ 1 (เตือนเบา/สั่น)',
      },
      {
        step: 3,
        time: 'T + 5 นาที',
        event: 'เลยกำหนดรับอาหารขั้นวิกฤต (Critical SLA Warning)',
        action: 'ส่งเสียงแตรฉุกเฉิน (High Priority Alarm) + แถบนับถอยหลังสีแดง 120 วินาที',
      },
      {
        step: 4,
        time: 'T + 7 นาที',
        event: 'ตัดงานอัตโนมัติ (Auto-Unassign / Job Drop)',
        action: 'ปลดงานออกจากไรเดอร์เดิม พักงาน 15 นาที และยิงออเดอร์ให้ไรเดอร์คนใหม่ที่ใกล้ร้านทันที',
      },
    ];
  }
}
