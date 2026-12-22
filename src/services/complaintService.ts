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

  private static mapDbComplaintRow(row: any): ComplaintTicket {
    const resolvedGeo = resolveGeographyFromInput({
      zone_id: row.zone_id ?? null,
      zone_name: row.zone_name ?? null,
      address: row.address_text ?? null,
      lat: row.lat ?? null,
      lng: row.lng ?? null,
    });
    const rawMsgs = Array.isArray(row.messages) ? row.messages : [];
    const messages: ComplaintMessage[] = rawMsgs.map((m: any) => ({
      id: String(m.id || `cmsg_${row.id}_${Date.now()}`),
      complaint_id: Number(m.complaint_id || row.id),
      sender_id: Number(m.sender_id || 0),
      sender_name: String(m.sender_name || 'ผู้ใช้งาน'),
      sender_role: (m.sender_role || 'customer') as any,
      message: String(m.message || ''),
      images: Array.isArray(m.images) ? m.images : [],
      is_internal: Boolean(m.is_internal),
      created_at: String(m.created_at || row.created_at || new Date().toISOString()),
    }));

    return {
      id: Number(row.id),
      ticket_code: String(row.ticket_code || `DR-${row.id}`),
      order_id: row.order_id != null ? Number(row.order_id) : null,
      order_no: row.order_no ? String(row.order_no) : null,
      reporter_id: Number(row.reporter_id || 0),
      reporter_name: String(row.reporter_name || 'ผู้ใช้งาน Dumri'),
      reporter_phone: String(row.reporter_phone || ''),
      reporter_role: (row.reporter_role || 'customer') as any,
      against_id: row.against_id != null ? Number(row.against_id) : null,
      against_name: row.against_name ? String(row.against_name) : null,
      against_phone: row.against_phone ? String(row.against_phone) : null,
      against_role: (row.against_role || null) as any,
      merchant_id: row.merchant_id != null ? Number(row.merchant_id) : null,
      merchant_name: row.merchant_name ? String(row.merchant_name) : null,
      merchant_phone: row.merchant_phone ? String(row.merchant_phone) : null,
      rider_id: row.rider_id != null ? Number(row.rider_id) : null,
      rider_name: row.rider_name ? String(row.rider_name) : null,
      rider_phone: row.rider_phone ? String(row.rider_phone) : null,
      zone_id: resolvedGeo.zone_id ?? (row.zone_id != null ? Number(row.zone_id) : null),
      zone_name: resolvedGeo.zone_name || row.zone_name || 'ทุกพื้นที่',
      province_name: resolvedGeo.province_name || null,
      district_name: resolvedGeo.district_name || null,
      category: (row.category || 'other') as ComplaintCategory,
      subject: String(row.subject || ''),
      detail: String(row.detail || ''),
      images: Array.isArray(row.images) ? row.images : [],
      status: (row.status || 'open') as ComplaintStatus,
      priority: (Number(row.priority) === 1 ? 1 : Number(row.priority) === 3 ? 3 : 2) as 1 | 2 | 3,
      assigned_to: row.assigned_to != null ? Number(row.assigned_to) : null,
      assigned_to_name: row.assigned_to_name ? String(row.assigned_to_name) : null,
      resolution: row.resolution ? String(row.resolution) : null,
      refund_amount: Number(row.refund_amount || 0),
      resolved_at: row.resolved_at || null,
      created_at: String(row.created_at || new Date().toISOString()),
      updated_at: String(row.updated_at || row.created_at || new Date().toISOString()),
      messages,
    };
  }

  static async getAllComplaints(): Promise<ComplaintTicket[]> {
    try {
      const { data, error } = await supabase.rpc('fn_complaint_list', {
        p_status: null,
        p_limit: 150,
      });
      if (!error && Array.isArray(data)) {
        const mapped = data.map((row: any) => this.mapDbComplaintRow(row));
        await AsyncStorage.setItem(STORAGE_KEY_COMPLAINTS, JSON.stringify(mapped)).catch(() => {});
        return mapped;
      }
    } catch {}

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

    const now = new Date().toISOString();
    let dbId: number | null = null;
    let dbTicketCode: string | null = null;
    const { data: rpcData, error: rpcErr } = await supabase.rpc('fn_complaint_create', {
      p_subject: input.subject.trim(),
      p_detail: input.detail.trim(),
      p_category: input.category,
      p_order_id: input.orderId ?? null,
      p_against_id: input.merchantId ?? input.riderId ?? null,
      p_images: input.images || [],
    });
    if (rpcErr) {
      throw new Error(rpcErr.message || 'ไม่สามารถส่งเรื่องร้องเรียนขึ้นระบบได้ กรุณาลองใหม่อีกครั้ง');
    }
    if (rpcData && typeof rpcData === 'object') {
      if ((rpcData as any).ok === false) {
        const errCode = String((rpcData as any).error || '');
        if (errCode === 'NOT_YOUR_ORDER') {
          throw new Error('ไม่พบสิทธิ์ในการร้องเรียนออเดอร์นี้');
        }
        throw new Error('ไม่สามารถสร้างเรื่องร้องเรียนได้ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
      }
      if (Number((rpcData as any).id) > 0) dbId = Number((rpcData as any).id);
      if ((rpcData as any).ticket_code) dbTicketCode = String((rpcData as any).ticket_code);
    }

    const list = await this.getAllComplaints();
    const id = dbId || Math.max(0, ...list.map((c) => c.id)) + 1;
    const dateStamp = now.slice(0, 10).replace(/-/g, '');
    const ticketCode = dbTicketCode || `DR-${dateStamp}-${String(list.length + 1).padStart(4, '0')}`;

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

    const next = [ticket, ...list.filter((c) => c.id !== ticket.id)];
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

    const { data: assignRes, error: assignErr } = await supabase.rpc('fn_complaint_assign', {
      p_complaint_id: complaintId,
    });
    if (assignErr) {
      throw new Error(assignErr.message || 'ไม่สามารถรับเรื่องร้องเรียนบนเซิร์ฟเวอร์ได้');
    }
    if (assignRes && typeof assignRes === 'object' && (assignRes as any).ok === false) {
      throw new Error(String((assignRes as any).error || 'ไม่สามารถรับเรื่องร้องเรียนได้'));
    }

    const refreshed = await this.getAllComplaints();
    const updated = refreshed.find((c) => c.id === complaintId) || {
      ...list[idx],
      status: list[idx].status === 'open' ? ('in_progress' as ComplaintStatus) : list[idx].status,
      assigned_to: admin!.user_id,
      assigned_to_name: admin!.full_name,
      updated_at: new Date().toISOString(),
    };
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

    const { data: replyRes, error: replyErr } = await supabase.rpc('fn_complaint_reply', {
      p_complaint_id: complaintId,
      p_message: message.trim(),
      p_images: [],
      p_internal: isInternal,
    });
    if (replyErr) {
      throw new Error(replyErr.message || 'ไม่สามารถส่งข้อความตอบกลับบนเซิร์ฟเวอร์ได้');
    }
    if (replyRes && typeof replyRes === 'object' && (replyRes as any).ok === false) {
      throw new Error(String((replyRes as any).error || 'ไม่สามารถส่งข้อความตอบกลับได้'));
    }

    const refreshed = await this.getAllComplaints();
    const updated = refreshed.find((c) => c.id === complaintId) || list[idx];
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
    const { data: replyRes, error: replyErr } = await supabase.rpc('fn_complaint_reply', {
      p_complaint_id: complaintId,
      p_message: message.trim(),
      p_images: [],
      p_internal: false,
    });
    if (replyErr) {
      throw new Error(replyErr.message || 'ไม่สามารถส่งข้อความถึงแอดมินได้');
    }
    if (replyRes && typeof replyRes === 'object' && (replyRes as any).ok === false) {
      const code = String((replyRes as any).error || '');
      if (code === 'CASE_CLOSED') {
        throw new Error('เคสนี้ปิดเรื่องแล้ว ไม่สามารถส่งข้อความเพิ่มเติมได้');
      }
      throw new Error(code || 'ไม่สามารถส่งข้อความได้');
    }

    const refreshed = await this.getAllComplaints();
    const updated = refreshed.find((c) => c.id === complaintId);
    this.notifyChange();
    if (!updated) throw new Error('ไม่พบรายการเรื่องร้องเรียนนี้');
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

    const refund = Math.max(0, Number(payload.refundAmount || 0));
    const { data: resData, error: resErr } = await supabase.rpc('fn_complaint_resolve', {
      p_complaint_id: complaintId,
      p_status: payload.status,
      p_resolution: payload.resolution.trim(),
      p_refund: refund,
    });
    if (resErr) {
      throw new Error(resErr.message || 'ไม่สามารถปิดเรื่องร้องเรียนบนเซิร์ฟเวอร์ได้');
    }
    if (resData && typeof resData === 'object' && (resData as any).ok === false) {
      throw new Error(String((resData as any).error || 'ไม่สามารถปิดเรื่องร้องเรียนได้'));
    }

    const refreshed = await this.getAllComplaints();
    const updated = refreshed.find((c) => c.id === complaintId) || {
      ...list[idx],
      status: payload.status,
      resolution: payload.resolution.trim(),
      refund_amount: refund,
      resolved_at: new Date().toISOString(),
    };
    this.notifyChange();
    return updated;
  }

  /**
   * Atomically record claim payout (if > 0) AND resolve complaint inside a single PostgreSQL transaction.
   * Prevents partial state where a complaint closes even though claim payout failed permissions or validation.
   */
  static async resolveComplaintWithClaim(
    admin: AdminAccountRecord | null | undefined,
    complaintId: number,
    payload: {
      status: 'resolved' | 'rejected' | 'closed';
      resolution: string;
      refundAmount?: number;
      orderId?: number | null;
      orderNo?: string | null;
      claimType?: string;
      faultParty?: string;
      riderId?: number | null;
      riderDeliveryFeeComp?: number;
      riderFoodReimbursement?: number;
      merchantId?: number | null;
      merchantFoodPayoutComp?: number;
      paymentCollected?: number;
      claimReason?: string;
    }
  ): Promise<{ ticket: ComplaintTicket; claim: any | null }> {
    if (!payload.resolution.trim()) {
      throw new Error('กรุณากรอกสรุปผลการประสานงาน / การแก้ไขปัญหา');
    }
    const list = await this.getAllComplaints();
    const idx = list.findIndex((c) => c.id === complaintId);
    if (idx === -1) throw new Error('ไม่พบรายการเรื่องร้องเรียนนี้');
    this.assertAdminCanHandleTicket(admin, list[idx]);

    const refund = Math.max(0, Number(payload.refundAmount || 0));
    const riderFee = Math.max(0, Number(payload.riderDeliveryFeeComp || 0));
    const riderFood = Math.max(0, Number(payload.riderFoodReimbursement || 0));
    const merchantComp = Math.max(0, Number(payload.merchantFoodPayoutComp || 0));

    const { data: resData, error: resErr } = await supabase.rpc(
      'fn_admin_resolve_complaint_with_claim',
      {
        p_complaint_id: complaintId,
        p_status: payload.status,
        p_resolution: payload.resolution.trim(),
        p_refund: refund,
        p_order_id: payload.orderId ?? null,
        p_order_no: payload.orderNo ?? null,
        p_claim_type: payload.claimType || 'wrong_or_damaged_food',
        p_fault_party: payload.faultParty || 'platform',
        p_rider_id: payload.riderId ?? null,
        p_rider_delivery_fee_comp: riderFee,
        p_rider_food_reimbursement: riderFood,
        p_merchant_id: payload.merchantId ?? null,
        p_merchant_food_payout_comp: merchantComp,
        p_payment_collected: Math.max(0, Number(payload.paymentCollected || 0)),
        p_claim_reason: payload.claimReason || payload.resolution.trim(),
      }
    );

    if (resErr) {
      throw new Error(resErr.message || 'ไม่สามารถบันทึกเคลมและปิดเคสร้องเรียนได้');
    }
    if (resData && typeof resData === 'object' && (resData as any).ok === false) {
      throw new Error(String((resData as any).error || 'ไม่สามารถปิดเรื่องร้องเรียนได้'));
    }

    const refreshed = await this.getAllComplaints();
    const updated = refreshed.find((c) => c.id === complaintId) || {
      ...list[idx],
      status: payload.status,
      resolution: payload.resolution.trim(),
      refund_amount: refund,
      resolved_at: new Date().toISOString(),
    };
    this.notifyChange();
    return {
      ticket: updated,
      claim: resData && typeof resData === 'object' ? (resData as any).claim ?? null : null,
    };
  }
}
