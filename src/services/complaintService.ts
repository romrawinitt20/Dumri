import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  doesLocationMatchZoneFilter,
  isLocationInAdminScope,
  resolveGeographyFromInput,
} from '../constants/thaiGeography';
import { AdminManagementService } from './adminManagementService';
import { AdminNotificationService } from './adminNotificationService';
import { sendUserNotification } from './notificationService';
import { CeoRealCommandEngine } from './ceoRealCommandEngine';
import type {
  AdminAccountRecord,
  ComplaintCategory,
  ComplaintMessage,
  ComplaintStatus,
  ComplaintTicket,
  SuperAdminZoneFilter,
} from '../types/database.types';

const STORAGE_KEY_COMPLAINTS = 'dumri_complaints_v2';

export type ComplaintListener = () => void;
const complaintListeners: Set<ComplaintListener> = new Set();

export function getComplaintCategoryLabel(cat: ComplaintCategory): string {
  switch (cat) {
    case 'food_quality':
      return 'คุณภาพอาหาร / อาหารไม่ครบ';
    case 'late_delivery':
      return 'จัดส่งล่าช้า';
    case 'wrong_order':
      return 'ได้รับอาหารผิดรายการ';
    case 'rider_behavior':
      return 'ประสานงานไรเดอร์';
    case 'merchant_behavior':
      return 'ประสานงานร้านค้า';
    case 'payment':
      return 'ปัญหาการชำระเงิน / สลิป';
    case 'app_bug':
      return 'ปัญหาการใช้งานแอป';
    default:
      return 'เรื่องร้องเรียนอื่นๆ';
  }
}

export function getComplaintStatusLabel(status: ComplaintStatus): string {
  switch (status) {
    case 'open':
      return 'เปิดเรื่องใหม่';
    case 'in_progress':
      return 'กำลังประสานงาน';
    case 'resolved':
      return 'แก้ไขสำเร็จแล้ว';
    case 'rejected':
      return 'ไม่รับเรื่อง / ยกเลิก';
    case 'closed':
      return 'ปิดเรื่องแล้ว';
  }
}

/**
 * Production clean slate: zero seeded mock complaints.
 */
export const INITIAL_COMPLAINTS: ComplaintTicket[] = [];

export class ComplaintService {
  static subscribe(listener: ComplaintListener): () => void {
    complaintListeners.add(listener);
    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === 'dumri_cross_tab_sync_complaints') listener();
      };
      handleCustom = () => listener();
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_complaints_event' as any, handleCustom);
    }

    return () => {
      complaintListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) window.removeEventListener('dumri_complaints_event' as any, handleCustom);
      }
    };
  }

  private static notifyChange() {
    complaintListeners.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.warn('Complaint listener error:', e);
      }
    });
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('dumri_complaints_event'));
        window.localStorage.setItem('dumri_cross_tab_sync_complaints', String(Date.now()));
      } catch {}
    }
  }

  static async getAllComplaints(): Promise<ComplaintTicket[]> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY_COMPLAINTS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  }

  /**
   * Returns all complaints submitted by a specific user / reporter.
   */
  static async getComplaintsByReporter(
    reporterId: number,
    reporterPhone?: string
  ): Promise<ComplaintTicket[]> {
    const all = await this.getAllComplaints();
    return all.filter(
      (c) =>
        c.reporter_id === reporterId ||
        (reporterPhone && c.reporter_phone && c.reporter_phone === reporterPhone)
    );
  }

  /**
   * Returns only complaints matching the admin's role and Option A geographic scope.
   */
  static async getComplaintsForAdmin(
    admin: AdminAccountRecord | null | undefined,
    statusFilter?: ComplaintStatus | 'all',
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<ComplaintTicket[]> {
    if (!AdminManagementService.hasCapability(admin, 'handle_complaints')) {
      return [];
    }

    const useSuperAdminZoneFilter =
      admin?.sub_role === 'super_admin' && Boolean(zoneFilter && zoneFilter.mode !== 'all');

    const list = await this.getAllComplaints();
    return list
      .filter((ticket) => {
        const loc = {
          zone_id: ticket.zone_id,
          zone_name: ticket.zone_name,
          province_name: ticket.province_name,
          district_name: ticket.district_name,
        };
        const inZone = isLocationInAdminScope(admin, loc);
        if (!inZone) return false;
        if (useSuperAdminZoneFilter && !doesLocationMatchZoneFilter(zoneFilter, loc)) {
          return false;
        }
        if (statusFilter && statusFilter !== 'all' && ticket.status !== statusFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.status === 'open' && b.status !== 'open') return -1;
        if (b.status === 'open' && a.status !== 'open') return 1;
        if (a.priority !== b.priority) return a.priority - b.priority;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }

  static async createComplaint(input: {
    orderId?: number | null;
    orderNo?: string | null;
    reporterId: number;
    reporterName: string;
    reporterPhone: string;
    reporterRole: 'customer' | 'merchant' | 'rider';
    merchantId?: number | null;
    merchantName?: string | null;
    merchantPhone?: string | null;
    riderId?: number | null;
    riderName?: string | null;
    riderPhone?: string | null;
    zoneId?: number | null;
    zoneName?: string | null;
    addressText?: string | null;
    lat?: number | null;
    lng?: number | null;
    category: ComplaintCategory;
    subject: string;
    detail: string;
    priority?: 1 | 2 | 3;
    images?: string[];
  }): Promise<ComplaintTicket> {
    if (!input.subject.trim() || !input.detail.trim()) {
      throw new Error('กรุณาระบุหัวข้อและรายละเอียดปัญหาที่ต้องการแจ้ง');
    }

    const resolvedGeo = resolveGeographyFromInput({
      zone_id: input.zoneId,
      zone_name: input.zoneName,
      address: input.addressText,
      lat: input.lat,
      lng: input.lng,
    });

    const list = await this.getAllComplaints();
    const now = new Date().toISOString();
    const id = Math.max(0, ...list.map((c) => c.id)) + 1;
    const dateStamp = now.slice(0, 10).replace(/-/g, '');
    const ticketCode = `CMP-${dateStamp}-${String(list.length + 1).padStart(3, '0')}`;

    const initialMessage: ComplaintMessage = {
      id: `cmsg_${id}_1`,
      complaint_id: id,
      sender_id: input.reporterId,
      sender_name: input.reporterName,
      sender_role: input.reporterRole,
      message: input.detail.trim(),
      is_internal: false,
      created_at: now,
    };

    const ticket: ComplaintTicket = {
      id,
      ticket_code: ticketCode,
      order_id: input.orderId ?? null,
      order_no: input.orderNo ?? null,
      reporter_id: input.reporterId,
      reporter_name: input.reporterName.trim(),
      reporter_phone: input.reporterPhone.trim(),
      reporter_role: input.reporterRole,
      against_id: input.merchantId ?? input.riderId ?? null,
      against_name: input.merchantName ?? input.riderName ?? null,
      against_phone: input.merchantPhone ?? input.riderPhone ?? null,
      against_role: input.merchantId ? 'merchant' : input.riderId ? 'rider' : null,
      merchant_id: input.merchantId ?? null,
      merchant_name: input.merchantName ?? null,
      merchant_phone: input.merchantPhone ?? null,
      rider_id: input.riderId ?? null,
      rider_name: input.riderName ?? null,
      rider_phone: input.riderPhone ?? null,
      zone_id: resolvedGeo.zone_id ?? null,
      zone_name: resolvedGeo.zone_name || input.zoneName || 'รอระบุโซน',
      province_name: resolvedGeo.province_name || null,
      district_name: resolvedGeo.district_name || null,
      category: input.category,
      subject: input.subject.trim(),
      detail: input.detail.trim(),
      images: input.images || [],
      status: 'open',
      priority: input.priority || (input.category === 'payment' || input.category === 'wrong_order' ? 1 : 2),
      assigned_to: null,
      assigned_to_name: null,
      resolution: null,
      refund_amount: 0,
      resolved_at: null,
      created_at: now,
      updated_at: now,
      messages: [initialMessage],
    };

    const next = [ticket, ...list];
    await AsyncStorage.setItem(STORAGE_KEY_COMPLAINTS, JSON.stringify(next));

    try {
      await AdminNotificationService.notifyNewComplaint({
        complaintId: id,
        ticketCode,
        subject: ticket.subject,
        categoryLabel: getComplaintCategoryLabel(ticket.category),
        reporterName: ticket.reporter_name,
        orderNo: ticket.order_no,
        zoneId: ticket.zone_id,
        zoneName: ticket.zone_name,
        provinceName: ticket.province_name,
        districtName: ticket.district_name,
        addressText: input.addressText || ticket.zone_name,
        lat: input.lat ?? undefined,
        lng: input.lng ?? undefined,
      });
    } catch {}

    try {
      await supabase.rpc('fn_complaint_create', {
        p_subject: ticket.subject,
        p_detail: ticket.detail,
        p_category: ticket.category,
        p_order_id: ticket.order_id,
        p_against_id: ticket.against_id,
        p_images: ticket.images,
      });
    } catch {}

    // Autonomous CX/RX Cloud Support Brain: analyze issue, reply immediately in Thai, and escalate to CEO if out of authority
    const supportRole =
      ticket.reporter_role === 'rider' || ticket.reporter_role === 'merchant'
        ? ticket.reporter_role
        : 'customer';
    CeoRealCommandEngine.askSupportAiBrain({
      role: supportRole,
      message: `${ticket.subject}: ${ticket.detail}`,
      orderId: ticket.order_id,
    })
      .then(async (aiRes) => {
        if (!aiRes?.replyText) return;
        const current = await this.getAllComplaints();
        const updatedList = current.map((t) => {
          if (t.id !== ticket.id) return t;
          const aiMsg: ComplaintMessage = {
            id: `cmsg_${ticket.id}_ai_${Date.now()}`,
            complaint_id: ticket.id,
            sender_id: 0,
            sender_name: aiRes.needsCeo
              ? 'คุณวาสนา (CX/RX • ส่งต่อ CEO แล้ว)'
              : 'คุณวาสนา (CX/RX ทีมดูแลอัตโนมัติ)',
            sender_role: 'admin',
            message: aiRes.replyText,
            is_internal: false,
            created_at: new Date().toISOString(),
          };
          return {
            ...t,
            status: 'in_progress' as ComplaintStatus,
            assigned_to_name: 'คุณวาสนา (AI Support 24 ชม.)',
            updated_at: new Date().toISOString(),
            messages: [...(t.messages || []), aiMsg],
          };
        });
        await AsyncStorage.setItem(STORAGE_KEY_COMPLAINTS, JSON.stringify(updatedList));
        this.notifyChange();
      })
      .catch(() => {});

    this.notifyChange();
    return ticket;
  }

  private static assertAdminCanHandleTicket(
    admin: AdminAccountRecord | null | undefined,
    ticket: ComplaintTicket
  ) {
    if (!AdminManagementService.hasCapability(admin, 'handle_complaints')) {
      throw new Error('เฉพาะแอดมินรับเรื่องร้องเรียนแก้ปัญหา หรือ Super Admin เท่านั้นที่จัดการเรื่องร้องเรียนได้');
    }
    const allowed = isLocationInAdminScope(admin, {
      zone_id: ticket.zone_id,
      zone_name: ticket.zone_name,
      province_name: ticket.province_name,
      district_name: ticket.district_name,
    });
    if (!allowed) {
      throw new Error('เรื่องร้องเรียนนี้อยู่นอกขอบเขตพื้นที่โซนที่คุณดูแล ไม่สามารถดำเนินการข้ามโซนได้');
    }
  }

  static async claimComplaint(
    admin: AdminAccountRecord | null | undefined,
    complaintId: number
  ): Promise<ComplaintTicket> {
    const list = await this.getAllComplaints();
    const idx = list.findIndex((c) => c.id === complaintId);
    if (idx === -1) throw new Error('ไม่พบรายการเรื่องร้องเรียนนี้');
    this.assertAdminCanHandleTicket(admin, list[idx]);

    const now = new Date().toISOString();
    const claimMsg: ComplaintMessage = {
      id: `cmsg_${complaintId}_${Date.now()}`,
      complaint_id: complaintId,
      sender_id: admin!.user_id,
      sender_name: admin!.full_name,
      sender_role: 'admin',
      message: `${admin!.full_name} รับเรื่องเพื่อประสานงานและแก้ไขปัญหาแล้ว`,
      is_internal: false,
      created_at: now,
    };

    const updated: ComplaintTicket = {
      ...list[idx],
      status: list[idx].status === 'open' ? 'in_progress' : list[idx].status,
      assigned_to: admin!.user_id,
      assigned_to_name: admin!.full_name,
      updated_at: now,
      messages: [...list[idx].messages, claimMsg],
    };

    list[idx] = updated;
    await AsyncStorage.setItem(STORAGE_KEY_COMPLAINTS, JSON.stringify(list));

    try {
      await sendUserNotification(updated.reporter_id, {
        type: 'complaint',
        title: `🎧 เจ้าหน้าที่รับเรื่อง ${updated.ticket_code} แล้ว`,
        body: `${admin!.full_name} กำลังประสานงานแก้ไขปัญหา "${updated.subject}" ให้คุณ`,
        data: { complaint_id: updated.id, ticket_code: updated.ticket_code },
      });
    } catch {}

    this.notifyChange();
    return updated;
  }

  static async addCoordinationMessage(
    admin: AdminAccountRecord | null | undefined,
    complaintId: number,
    message: string,
    isInternal: boolean = false
  ): Promise<ComplaintTicket> {
    if (!message.trim()) {
      throw new Error('กรุณากรอกข้อความประสานงานก่อนส่ง');
    }
    const list = await this.getAllComplaints();
    const idx = list.findIndex((c) => c.id === complaintId);
    if (idx === -1) throw new Error('ไม่พบรายการเรื่องร้องเรียนนี้');
    this.assertAdminCanHandleTicket(admin, list[idx]);

    const now = new Date().toISOString();
    const newMsg: ComplaintMessage = {
      id: `cmsg_${complaintId}_${Date.now()}`,
      complaint_id: complaintId,
      sender_id: admin!.user_id,
      sender_name: admin!.full_name,
      sender_role: 'admin',
      message: message.trim(),
      is_internal: isInternal,
      created_at: now,
    };

    const updated: ComplaintTicket = {
      ...list[idx],
      status: list[idx].status === 'open' ? 'in_progress' : list[idx].status,
      assigned_to: list[idx].assigned_to || admin!.user_id,
      assigned_to_name: list[idx].assigned_to_name || admin!.full_name,
      updated_at: now,
      messages: [...list[idx].messages, newMsg],
    };

    list[idx] = updated;
    await AsyncStorage.setItem(STORAGE_KEY_COMPLAINTS, JSON.stringify(list));

    if (!isInternal) {
      try {
        await sendUserNotification(updated.reporter_id, {
          type: 'complaint',
          title: `💬 ความคืบหน้าเรื่อง ${updated.ticket_code}`,
          body: `${admin!.full_name}: ${message.trim()}`,
          data: { complaint_id: updated.id },
        });
      } catch {}
    }

    this.notifyChange();
    return updated;
  }

  static async addCustomerReply(
    complaintId: number,
    senderId: number,
    senderName: string,
    message: string
  ): Promise<ComplaintTicket> {
    if (!message.trim()) {
      throw new Error('กรุณากรอกข้อความก่อนส่ง');
    }
    const list = await this.getAllComplaints();
    const idx = list.findIndex((c) => c.id === complaintId);
    if (idx === -1) throw new Error('ไม่พบรายการเรื่องร้องเรียนนี้');

    const now = new Date().toISOString();
    const newMsg: ComplaintMessage = {
      id: `cmsg_${complaintId}_${Date.now()}`,
      complaint_id: complaintId,
      sender_id: Number(senderId) || 0,
      sender_name: senderName,
      sender_role: 'customer',
      message: message.trim(),
      is_internal: false,
      created_at: now,
    };

    const updated: ComplaintTicket = {
      ...list[idx],
      updated_at: now,
      messages: [...(list[idx].messages || []), newMsg],
    };

    list[idx] = updated;
    await AsyncStorage.setItem(STORAGE_KEY_COMPLAINTS, JSON.stringify(list));
    this.notifyChange();
    return updated;
  }

  static async resolveComplaint(
    admin: AdminAccountRecord | null | undefined,
    complaintId: number,
    payload: {
      status: 'resolved' | 'rejected' | 'closed';
      resolution: string;
      refundAmount?: number;
    }
  ): Promise<ComplaintTicket> {
    if (!payload.resolution.trim()) {
      throw new Error('กรุณากรอกสรุปผลการประสานงาน / การแก้ไขปัญหา');
    }
    const list = await this.getAllComplaints();
    const idx = list.findIndex((c) => c.id === complaintId);
    if (idx === -1) throw new Error('ไม่พบรายการเรื่องร้องเรียนนี้');
    this.assertAdminCanHandleTicket(admin, list[idx]);

    const now = new Date().toISOString();
    const refund = Math.max(0, Number(payload.refundAmount || 0));
    const closeMsg: ComplaintMessage = {
      id: `cmsg_${complaintId}_${Date.now()}`,
      complaint_id: complaintId,
      sender_id: admin!.user_id,
      sender_name: admin!.full_name,
      sender_role: 'admin',
      message: `สรุปผลดำเนินการ (${getComplaintStatusLabel(payload.status)}): ${payload.resolution.trim()}${refund > 0 ? ` · เสนอคืนเงิน ฿${refund.toLocaleString()}` : ''}`,
      is_internal: false,
      created_at: now,
    };

    const updated: ComplaintTicket = {
      ...list[idx],
      status: payload.status,
      assigned_to: list[idx].assigned_to || admin!.user_id,
      assigned_to_name: list[idx].assigned_to_name || admin!.full_name,
      resolution: payload.resolution.trim(),
      refund_amount: refund,
      resolved_at: now,
      updated_at: now,
      messages: [...list[idx].messages, closeMsg],
    };

    list[idx] = updated;
    await AsyncStorage.setItem(STORAGE_KEY_COMPLAINTS, JSON.stringify(list));

    try {
      await sendUserNotification(updated.reporter_id, {
        type: 'complaint',
        title:
          payload.status === 'resolved'
            ? `✅ เรื่อง ${updated.ticket_code} ได้รับการแก้ไขแล้ว`
            : `📋 อัปเดตสถานะเรื่อง ${updated.ticket_code}`,
        body: payload.resolution.trim(),
        data: { complaint_id: updated.id, status: payload.status, refund_amount: refund },
      });
    } catch {}

    this.notifyChange();
    return updated;
  }
}
