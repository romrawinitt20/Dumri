/**
 * dailyWorkReportService.ts
 * บริการข้อมูลการปฏิบัติการจริงของแพลตฟอร์ม Dumri (Live Production Operations Service)
 * ปราศจากข้อมูลจำลอง (Zero Mock Data) — ดึงข้อมูลจากฐานข้อมูลจริง Supabase PostgreSQL
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { invokeDumriAutonomousHQ } from './cloudAutonomousClient';

export type DepartmentKey = 'cto' | 'cfo' | 'coo' | 'cmo' | 'cx' | 'legal';

export interface DepartmentTask {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  time: string;
  badge?: string;
}

export interface DepartmentMetric {
  label: string;
  value: string;
  unit?: string;
  change?: string;
  isPositive?: boolean;
}

export interface DepartmentReport {
  key: DepartmentKey;
  name: string;
  roleTitle: string;
  avatarIcon: string;
  badgeColor: string;
  humanStaffStatus: 'ยังไม่มีพนักงานจริง (รอเปิดรับสมัคร)' | 'เตรียมเปิดรับสมัคร' | 'มีคนรับผิดชอบ' | 'ยังไม่มีพนักงานจริง (รอว่าจ้างที่ปรึกษาภายนอก)';
  assignedPersonnel: string;
  operationalReality: string;
  activeTaskText: string;
  speechBubbleText: string;
  metrics: DepartmentMetric[];
  tasks: DepartmentTask[];
  recentLogs: { time: string; action: string; target?: string }[];
}

export interface DepartmentCommunicationEvent {
  id: string;
  from: DepartmentKey;
  to: DepartmentKey;
  fromName: string;
  toName: string;
  subject: string;
  message: string;
  timestamp: string;
  status: 'sent' | 'processing' | 'acknowledged';
}

export interface ProductionLiveCounts {
  ordersCount: number;
  ridersCount: number;
  merchantsCount: number;
  customersCount: number;
  reviewsCount: number;
  complaintsCount: number;
  totalRevenueThb: number;
  databaseStatus: 'Online (Connected)' | 'Offline';
}

const STORAGE_KEY_REPORTS = 'dumri_production_work_reports_v2';
const STORAGE_KEY_COMMUNICATIONS = 'dumri_production_dept_comms_v2';

export const INITIAL_DEPARTMENT_REPORTS: Record<DepartmentKey, DepartmentReport> = {
  cto: {
    key: 'cto',
    name: 'CTO (ฝ่ายเทคโนโลยี - ก้องภพ)',
    roleTitle: 'Chief Technology Officer',
    avatarIcon: 'computer',
    badgeColor: '#3B82F6',
    humanStaffStatus: 'ยังไม่มีพนักงานจริง (รอเปิดรับสมัคร)',
    assignedPersonnel: '🤖 AI Agent ฝ่ายเทคโนโลยี (เชื่อมต่อ Supabase จริง)',
    operationalReality: 'ติดตามสุขภาพฐานข้อมูล Supabase และบล็อกเกอร์ P0 ก่อนขึ้น Google Play Store ธ.ค. 2569 ตามความจริง',
    activeTaskText: 'รอซิงค์สถานะงานจริงจาก Supabase — หากว่างงานจะศึกษาสถาปัตยกรรมเจ้าใหญ่ออนไลน์',
    speechBubbleText: 'ยังไม่มีงานหน้างานเข้าฝ่าย CTO กำลังศึกษาสถาปัตยกรรมของ Grab / DoorDash ออนไลน์เพื่อพัฒนาความสามารถครับ',
    metrics: [
      { label: 'ฐานข้อมูล Supabase', value: 'รอซิงค์สด', isPositive: true },
      { label: 'สถานะงานจริง', value: '0 งาน', unit: 'โหมดศึกษาออนไลน์', isPositive: true },
    ],
    tasks: [],
    recentLogs: [],
  },
  cfo: {
    key: 'cfo',
    name: 'CFO (ฝ่ายการเงิน - พิมพ์ใจ)',
    roleTitle: 'Chief Financial Officer',
    avatarIcon: 'cash',
    badgeColor: '#10B981',
    humanStaffStatus: 'ยังไม่มีพนักงานจริง (รอเปิดรับสมัคร)',
    assignedPersonnel: '🤖 AI Agent ฝ่ายการเงิน (เชื่อมต่อ Supabase จริง)',
    operationalReality: 'ยึดกฎส่งอาหารเริ่ม 15฿ (ขั้นบันได DB) / เรียกรถ-ซื้อของ-พัสดุ มอเตอร์ไซค์ 20฿ (+5/กม.) รถยนต์ 35฿ (+10/กม.), GP 5%, ค่าระบบ 2฿, ไรเดอร์ 0฿, ถอน T+1 และจำกัดเงินสดอาหาร/ส่งของ 500฿',
    activeTaskText: 'รอซิงค์คำขอถอนเงินและยอดขายจริงจาก Supabase — หากว่างงานจะศึกษา Unit Economics เจ้าใหญ่ออนไลน์',
    speechBubbleText: 'ยังไม่มีคำขอถอนเงินหรือออเดอร์จริงเข้ามาค่ะ ช่วงว่างกำลังศึกษา Unit Economics ของ Meituan / LINE MAN ค่ะ',
    metrics: [
      { label: 'รายได้จากออเดอร์จริง', value: '0.00', unit: '฿', isPositive: true },
      { label: 'GP ร้านค้าเปิดใหม่', value: '5.0', unit: '%', isPositive: true },
    ],
    tasks: [],
    recentLogs: [],
  },
  coo: {
    key: 'coo',
    name: 'COO (ฝ่ายปฏิบัติการ - ธีรพงษ์)',
    roleTitle: 'Chief Operating Officer',
    avatarIcon: 'scooter',
    badgeColor: '#EAB308',
    humanStaffStatus: 'ยังไม่มีพนักงานจริง (รอเปิดรับสมัคร)',
    assignedPersonnel: '🤖 AI Agent ฝ่ายปฏิบัติการ อ.ศรีธาตุ–อ.ท่าคันโท',
    operationalReality: 'ติดตามออเดอร์จริง กองยานไรเดอร์ และร้านค้าใน อ.ศรีธาตุ (อุดรธานี) และ อ.ท่าคันโท (กาฬสินธุ์) โควตา ≤ 3 งาน',
    activeTaskText: 'รอซิงค์ออเดอร์จริงจาก Supabase — หากยังไม่มีออเดอร์จะศึกษาระบบ Dispatch เจ้าใหญ่ออนไลน์',
    speechBubbleText: 'ขณะนี้ยังไม่มีออเดอร์จริงใน อ.ศรีธาตุ–อ.ท่าคันโท ครับ กำลังศึกษาวิธีจัดคิวของ Meituan / Grab เพิ่มเติมครับ',
    metrics: [
      { label: 'ออเดอร์จริงในระบบ', value: '0', unit: 'งาน', isPositive: true },
      { label: 'กฎจำกัดรับงาน', value: '≤ 3 งาน', unit: '/ ไรเดอร์', isPositive: true },
    ],
    tasks: [],
    recentLogs: [],
  },
  cmo: {
    key: 'cmo',
    name: 'CMO (ฝ่ายการตลาด - ศศิธร)',
    roleTitle: 'Chief Marketing Officer',
    avatarIcon: 'megaphone',
    badgeColor: '#EC4899',
    humanStaffStatus: 'ยังไม่มีพนักงานจริง (รอเปิดรับสมัคร)',
    assignedPersonnel: '🤖 AI Agent ฝ่ายการตลาดท้องถิ่น อ.ศรีธาตุ–อ.ท่าคันโท',
    operationalReality: 'โฟกัสการเติบโตแบบไม่แจกโค้ดส่วนลด/ไม่ส่งฟรี ชู GP 5%, ไรเดอร์ 0฿ และเหรียญ DUMRI 1 ล้านเหรียญ',
    activeTaskText: 'รอคำสั่งแคมเปญจริงจาก CEO — ช่วงว่างศึกษาการตลาดท้องถิ่นของ LINE MAN / GrabFood ออนไลน์',
    speechBubbleText: 'ยังไม่มีงานแคมเปญจริงค้างค่ะ กำลังศึกษากลยุทธ์ดึงร้านท้องถิ่นของเจ้าใหญ่ออนไลน์เพื่อเตรียมแผนให้ 2 อำเภอค่ะ',
    metrics: [
      { label: 'อัตรา GP ร้านเปิดใหม่', value: '5.0', unit: '%', isPositive: true },
      { label: 'นโยบายโค้ดส่วนลด', value: 'ไม่มี', unit: 'ไม่แจกส่วนลด', isPositive: true },
    ],
    tasks: [],
    recentLogs: [],
  },
  cx: {
    key: 'cx',
    name: 'Head of CX/RX (ฝ่ายบริการ - วาสนา)',
    roleTitle: 'Head of Customer & Rider Experience',
    avatarIcon: 'star',
    badgeColor: '#8B5CF6',
    humanStaffStatus: 'ยังไม่มีพนักงานจริง (รอเปิดรับสมัคร)',
    assignedPersonnel: '🤖 AI Agent ฝ่ายดูแลลูกค้า-ไรเดอร์ 24 ชม.',
    operationalReality: 'ตรวจเคสร้องเรียน รีวิว คำขอคืนเงิน และเคสแบน/ปลดแบน QR Probation จากฐานข้อมูลจริงเท่านั้น',
    activeTaskText: 'รอซิงค์เรื่องร้องเรียนจริงจาก Supabase — หากไม่มีเคสค้างจะศึกษา SOP บริการลูกค้าของเจ้าใหญ่ออนไลน์',
    speechBubbleText: 'ยังไม่มีเคสร้องเรียนจริงเข้ามาค่ะ กำลังศึกษามาตรฐานแก้ปัญหาลูกค้าของ Grab / DoorDash ออนไลน์ค่ะ',
    metrics: [
      { label: 'เรื่องร้องเรียนเปิดค้าง', value: '0', unit: 'เคส', isPositive: true },
      { label: 'รีวิวจริงในฐานข้อมูล', value: '0', unit: 'รีวิว', isPositive: true },
    ],
    tasks: [],
    recentLogs: [],
  },
  legal: {
    key: 'legal',
    name: 'Head of Legal (ฝ่ายกฎหมาย - ทนายกฤษดา)',
    roleTitle: 'Head of Legal & Compliance',
    avatarIcon: 'scale',
    badgeColor: '#6366F1',
    humanStaffStatus: 'ยังไม่มีพนักงานจริง (รอว่าจ้างที่ปรึกษาภายนอก)',
    assignedPersonnel: '🤖 AI Agent ฝ่ายกฎหมาย PDPA / ETDA / Play Store',
    operationalReality: 'ติดตาม KYC ร้านค้า/ไรเดอร์จริง, Audit Log การปลดแบน และปิดรายการกฎหมาย P0 ก่อนขึ้น Play Store ธ.ค. 2569',
    activeTaskText: 'รอซิงค์รายการตรวจ KYC จริง — ช่วงว่างศึกษาประกาศ ETDA / PDPA / Google Play ออนไลน์',
    speechBubbleText: 'ยังไม่มีข้อพิพาทหรือเคสเร่งด่วนเข้าฝ่ายครับ กำลังติดตามประกาศ ETDA และเกณฑ์ Google Play ล่าสุดออนไลน์ครับ',
    metrics: [
      { label: 'ขอบเขตกำกับ', value: 'PDPA / ETDA', unit: 'Store Policy', isPositive: true },
      { label: 'สถานะกฎหมาย Store', value: 'กำลังปิด P0', unit: 'ตามความจริง', isPositive: false },
    ],
    tasks: [],
    recentLogs: [],
  },
};

export const DailyWorkReportService = {
  /**
   * ดึงสถิติจริงจากฐานข้อมูล Supabase PostgreSQL แบบสดๆ
   */
  async getLiveProductionCounts(): Promise<ProductionLiveCounts> {
    // 1. Authoritative Cloud snapshot via Edge Function (bypasses client RLS read gaps accurately)
    try {
      const cloud = await invokeDumriAutonomousHQ<{ ok?: boolean; snapshot?: any }>(
        { action: 'get_hq_state' },
        10000
      );
      if (cloud?.ok && cloud.snapshot) {
        const s = cloud.snapshot;
        return {
          ordersCount: Number(s.ordersCount || 0),
          ridersCount: Number(s.ridersCount || 0),
          merchantsCount: Number(s.merchantsCount || 0),
          customersCount: Number(s.customersCount || 0),
          reviewsCount: Number(s.reviewsCount || 0),
          complaintsCount: Number(s.complaintsCount || 0),
          totalRevenueThb: Number(s.totalRevenueThb || 0),
          databaseStatus: s.databaseStatus === 'Online (Connected)' ? 'Online (Connected)' : 'Offline',
        };
      }
    } catch {}

    // 2. Direct Supabase query fallback
    try {
      const [
        ordersRes,
        ridersRes,
        merchantsRes,
        customersRes,
        reviewsRes,
        complaintsRes,
      ] = await Promise.all([
        supabase.from('orders').select('*', { count: 'exact', head: true }),
        supabase.from('rider_profiles').select('*', { count: 'exact', head: true }),
        supabase.from('merchant_profiles').select('*', { count: 'exact', head: true }),
        supabase.from('customer_profiles').select('*', { count: 'exact', head: true }),
        supabase.from('reviews').select('*', { count: 'exact', head: true }),
        supabase.from('complaints').select('*', { count: 'exact', head: true }),
      ]);

      return {
        ordersCount: ordersRes.count || 0,
        ridersCount: ridersRes.count || 0,
        merchantsCount: merchantsRes.count || 0,
        customersCount: customersRes.count || 0,
        reviewsCount: reviewsRes.count || 0,
        complaintsCount: complaintsRes.count || 0,
        totalRevenueThb: 0.0,
        databaseStatus: ordersRes.error ? 'Offline' : 'Online (Connected)',
      };
    } catch (e) {
      console.warn('[DailyWorkReportService] Error querying Supabase counts:', e);
      return {
        ordersCount: 0,
        ridersCount: 0,
        merchantsCount: 0,
        customersCount: 0,
        reviewsCount: 0,
        complaintsCount: 0,
        totalRevenueThb: 0.0,
        databaseStatus: 'Offline',
      };
    }
  },

  /**
   * ประกอบรายงานความจริงเชิงปฏิบัติการ (Ground Truth — กฎข้อ 52: ห้ามเมคงาน)
   * ดึงงานจริง + ผลการค้นคว้าออนไลน์จริงจาก Supabase Cloud 100%
   */
  async getReports(): Promise<Record<DepartmentKey, DepartmentReport>> {
    const [liveCounts, cloud] = await Promise.all([
      this.getLiveProductionCounts(),
      invokeDumriAutonomousHQ<{
        ok?: boolean;
        realWorkload?: Record<
          DepartmentKey,
          {
            hasRealWork: boolean;
            realWorkItems: string[];
            studyCount: number;
            latestStudyTopic?: string;
            latestStudySummary?: string;
          }
        >;
        tasks?: Array<{
          id: string;
          dept_key: DepartmentKey;
          title: string;
          result_summary?: string;
          status: string;
          created_at?: string;
        }>;
        logs?: Array<{
          dept_key: DepartmentKey;
          action_title: string;
          details: string;
          created_at?: string;
        }>;
      }>({ action: 'get_hq_state' }, 12000).catch(() => null),
    ]);

    const realWorkload = cloud?.realWorkload;
    const allTasks = cloud?.tasks || [];
    const allLogs = cloud?.logs || [];

    const buildDept = (dk: DepartmentKey): DepartmentReport => {
      const base = INITIAL_DEPARTMENT_REPORTS[dk];
      const w = realWorkload?.[dk];
      const hasWork = Boolean(w?.hasRealWork && w.realWorkItems.length > 0);
      const studyCount = Number(w?.studyCount || 0);
      const deptTasks: DepartmentTask[] = allTasks
        .filter((t) => t.dept_key === dk)
        .slice(0, 5)
        .map((t) => ({
          id: t.id,
          title: t.title,
          description: t.result_summary || t.title,
          completed: t.status === 'completed',
          time: t.created_at
            ? new Date(t.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
            : '-',
          badge: t.status === 'completed' ? 'เสร็จแล้ว' : t.status === 'blocked' ? 'ติดขัด' : 'งานจริง',
        }));

      const deptLogs = allLogs
        .filter((l) => l.dept_key === dk)
        .slice(0, 4)
        .map((l) => ({
          time: l.created_at
            ? new Date(l.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
            : 'สด',
          action: `${l.action_title}${l.details ? ` — ${l.details.slice(0, 90)}` : ''}`,
        }));

      const activeTaskText = hasWork
        ? `⚡ งานจริงในระบบ: ${w!.realWorkItems.join(' • ')}`
        : w?.latestStudyTopic
        ? `📚 ไม่มีงานหน้างานจริง • กำลังศึกษาเจ้าใหญ่ออนไลน์: ${w.latestStudyTopic}`
        : '📚 ไม่มีงานหน้างานจริงในระบบ • พร้อมศึกษาการทำงานเจ้าใหญ่ออนไลน์';

      const speechBubbleText = hasWork
        ? `มีงานจริงเข้าฝ่าย ${dk.toUpperCase()}: ${w!.realWorkItems[0]}`
        : w?.latestStudyTopic
        ? `ยังไม่มีงานหน้างานเข้าฝ่ายครับ/ค่ะ ช่วงว่างกำลังศึกษาเรื่อง "${w.latestStudyTopic}" เพื่อพัฒนาความสามารถ`
        : base.speechBubbleText;

      const metrics: DepartmentMetric[] = [
        {
          label: 'สถานะงานจริง',
          value: hasWork ? `${w!.realWorkItems.length} รายการ` : 'ว่าง (0 งาน)',
          unit: hasWork ? 'กำลังดำเนินการ' : 'โหมดศึกษาออนไลน์',
          isPositive: true,
        },
        {
          label: 'ความรู้ที่ศึกษาออนไลน์',
          value: `${studyCount}`,
          unit: 'เรื่อง (บันทึกจริง)',
          isPositive: studyCount > 0,
        },
      ];

      if (dk === 'cto') {
        metrics.unshift({ label: 'ฐานข้อมูล Supabase', value: liveCounts.databaseStatus, isPositive: liveCounts.databaseStatus !== 'Offline' });
      } else if (dk === 'cfo') {
        metrics.unshift({ label: 'ยอดขายจริงรวม', value: `฿${liveCounts.totalRevenueThb.toFixed(2)}`, unit: 'GP 5%', isPositive: true });
      } else if (dk === 'coo') {
        metrics.unshift({ label: 'ออเดอร์ / ไรเดอร์จริง', value: `${liveCounts.ordersCount} / ${liveCounts.ridersCount}`, unit: 'ศรีธาตุ–ท่าคันโท', isPositive: true });
      } else if (dk === 'cmo') {
        metrics.unshift({ label: 'ร้านค้า / ลูกค้าจริง', value: `${liveCounts.merchantsCount} / ${liveCounts.customersCount}`, unit: 'ในระบบ', isPositive: true });
      } else if (dk === 'cx') {
        metrics.unshift({ label: 'ร้องเรียน / รีวิวจริง', value: `${liveCounts.complaintsCount} / ${liveCounts.reviewsCount}`, unit: 'รายการ', isPositive: true });
      }

      return {
        ...base,
        activeTaskText,
        speechBubbleText,
        metrics,
        tasks: deptTasks,
        recentLogs: deptLogs,
      };
    };

    return {
      cto: buildDept('cto'),
      cfo: buildDept('cfo'),
      coo: buildDept('coo'),
      cmo: buildDept('cmo'),
      cx: buildDept('cx'),
      legal: buildDept('legal'),
    };
  },

  /**
   * กฎข้อ 52: แสดงเฉพาะเหตุการณ์ประสานงานข้ามแผนกที่เกิดขึ้นจริงบน Supabase เท่านั้น (ไม่มีงาน = คืนค่าว่าง ห้ามเมค)
   */
  async getCommunications(): Promise<DepartmentCommunicationEvent[]> {
    try {
      const cloud = await invokeDumriAutonomousHQ<{
        ok?: boolean;
        logs?: Array<{
          id: string;
          dept_key: DepartmentKey;
          dept_name: string;
          action_title: string;
          details: string;
          source_mode: string;
          created_at?: string;
        }>;
      }>({ action: 'get_hq_state' }, 10000);

      const realLogs = (cloud?.logs || []).filter(
        (l) =>
          String(l.source_mode || '').includes('handoff') ||
          String(l.source_mode || '').includes('huddle')
      );

      return realLogs.slice(0, 10).map((l) => ({
        id: l.id,
        from: l.dept_key,
        to: l.dept_key,
        fromName: l.dept_name,
        toName: 'ทีมบริหาร HQ',
        subject: l.action_title,
        message: l.details,
        timestamp: l.created_at
          ? new Date(l.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
          : 'สด',
        status: 'acknowledged' as const,
      }));
    } catch {
      return [];
    }
  },

  async saveReports(reports: Record<DepartmentKey, DepartmentReport>): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEY_REPORTS, JSON.stringify(reports));
    } catch (e) {}
  },

  async addCommunication(event: Omit<DepartmentCommunicationEvent, 'id' | 'timestamp'>): Promise<DepartmentCommunicationEvent> {
    const list = await this.getCommunications();
    const newEvent: DepartmentCommunicationEvent = {
      ...event,
      id: `comm-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
    };
    return newEvent;
  },

  async broadcastCeoDirective(directive: string): Promise<void> {
    try {
      await AsyncStorage.setItem('dumri_last_ceo_directive', JSON.stringify({
        directive,
        timestamp: new Date().toISOString(),
      }));
    } catch (e) {}
  },
};
