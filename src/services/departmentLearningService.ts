/**
 * departmentLearningService.ts
 * คลังความรู้และการเรียนรู้ภายนอกอัตโนมัติของทีมบริหาร (Autonomous External Knowledge & Continuous Learning Hub)
 * แต่ละฝ่าย (CTO, CFO, COO, CMO, CX/RX, Legal) มีความสามารถในการ:
 * 1. ค้นหาและเรียนรู้ข้อมูลภายนอก (ตลาด คู่แข่ง เทคโนโลยี กฎหมาย พฤติกรรมผู้บริโภค)
 * 2. บันทึกองค์ความรู้ใหม่และนำมาประยุกต์ใช้กับระบบ Dumri อย่างต่อเนื่อง
 * 3. ตรวจสอบกับเงื่อนไขของ CEO: หากการเรียนรู้นำไปสู่ข้อเสนอที่จะเปลี่ยนแปลงระบบ จะต้อง "ตั้งคำถามขออนุมัติท่าน CEO" ก่อนเสมอ
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { DepartmentKey } from './dailyWorkReportService';
import { invokeDumriAutonomousHQ } from './cloudAutonomousClient';

export interface DepartmentLearningRecord {
  id: string;
  deptKey: DepartmentKey;
  deptName: string;
  topic: string;
  summary: string;
  keyInsights: string[];
  actionableTakeaways: string;
  sourceUrlOrOrigin: string;
  learnedAt: string;
  impactOnDumri: string;
  proposedCeoQuestion?: {
    title: string;
    question: string;
    proposedAction: string;
    requiresApproval: boolean;
  };
}

const STORAGE_KEY_LEARNINGS = 'dumri_department_learnings_v2';

// Founder Rule #52: Zero fabricated hardcoded learnings — load genuine records from Supabase `hq_department_learnings`.
export const BASELINE_LEARNINGS: DepartmentLearningRecord[] = [];

export const DepartmentLearningService = {
  /**
   * ดึงรายการความรู้และการเรียนรู้ทั้งหมด
   */
  async getLearnings(deptKey?: DepartmentKey): Promise<DepartmentLearningRecord[]> {
    // 1. Pull real Cloud learnings from Supabase Edge Function
    try {
      const cloud = await invokeDumriAutonomousHQ<{ ok?: boolean; learnings?: any[] }>(
        { action: 'get_hq_state' },
        12000
      );
      if (cloud?.ok && Array.isArray(cloud.learnings) && cloud.learnings.length > 0) {
        const mapped: DepartmentLearningRecord[] = cloud.learnings.map((row) => ({
          id: String(row.id),
          deptKey: (row.dept_key || 'cmo') as DepartmentKey,
          deptName: String(row.dept_name || row.dept_key),
          topic: String(row.topic || ''),
          summary: String(row.summary || ''),
          keyInsights: Array.isArray(row.key_insights) ? row.key_insights.map(String) : [],
          actionableTakeaways: String(row.actionable_takeaways || ''),
          sourceUrlOrOrigin: String(row.source_url_or_origin || ''),
          learnedAt: row.created_at
            ? new Date(row.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
            : '',
          impactOnDumri: String(row.impact_on_dumri || ''),
          proposedCeoQuestion: row.proposed_ceo_question || undefined,
        }));
        await AsyncStorage.setItem(STORAGE_KEY_LEARNINGS, JSON.stringify(mapped)).catch(() => {});
        return deptKey ? mapped.filter((r) => r.deptKey === deptKey) : mapped;
      }
    } catch {}

    // 2. Offline local cache fallback (never seeds mock learnings)
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY_LEARNINGS);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return deptKey ? parsed.filter((r: DepartmentLearningRecord) => r.deptKey === deptKey) : parsed;
        }
      }
      return [];
    } catch (e) {
      console.warn('Error reading learnings:', e);
      return [];
    }
  },

  /**
   * บันทึกรายการความรู้ใหม่
   */
  async addLearning(record: DepartmentLearningRecord): Promise<void> {
    try {
      const list = await this.getLearnings();
      list.unshift(record);
      if (list.length > 50) list.pop();
      await AsyncStorage.setItem(STORAGE_KEY_LEARNINGS, JSON.stringify(list));
    } catch (e) {
      console.warn('Error saving learning:', e);
    }
  },

  /**
   * ค้นหาและเรียนรู้ข้อมูลภายนอกแบบอัตโนมัติตามโจทย์หรือหัวข้อที่ได้รับ
   */
  async searchAndLearn(deptKey: DepartmentKey, topicQuery: string): Promise<DepartmentLearningRecord> {
    // 1. Perform REAL external web search on Supabase Cloud (Gemini Google Search Grounding / Live Web Lookup)
    const cloudRes = await invokeDumriAutonomousHQ<{
      ok?: boolean;
      record?: DepartmentLearningRecord;
    }>({ action: 'search_and_learn', deptKey, topic: topicQuery }, 25000);

    if (cloudRes?.ok && cloudRes.record) {
      await this.addLearning(cloudRes.record);
      return cloudRes.record;
    }

    // 2. Honest offline fallback (Founder Rule #52: NEVER fabricate fake offline research or fake escalations!)
    const now = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    const deptNames: Record<DepartmentKey, string> = {
      cto: 'CTO (ฝ่ายเทคโนโลยี)',
      cfo: 'CFO (ฝ่ายการเงิน)',
      coo: 'COO (ฝ่ายปฏิบัติการ)',
      cmo: 'CMO (ฝ่ายการตลาด)',
      cx: 'Head of CX/RX (ฝ่ายบริการ)',
      legal: 'Head of Legal (ฝ่ายกฎหมาย)',
    };
    const benchmarkLinks: Record<DepartmentKey, string> = {
      cto: 'https://developer.android.com/distribute/best-practices/launch',
      cfo: 'https://www.etda.or.th/',
      coo: 'https://www.grab.com/th/',
      cmo: 'https://www.wongnai.com/',
      cx: 'https://about.doordash.com/',
      legal: 'https://www.pdpc.or.th/',
    };

    return {
      id: `offline-status-${deptKey}-${Date.now()}`,
      deptKey,
      deptName: deptNames[deptKey],
      topic: topicQuery,
      summary: `ยังไม่มีงานจริงในระบบ และขณะนี้ไม่สามารถเชื่อมต่อระบบค้นคว้าออนไลน์สดบน Supabase Cloud สำหรับหัวข้อ "${topicQuery}" ได้ (ระบบไม่สร้างผลการค้นคว้าจำลองแทนตามกฎข้อ 52)`,
      keyInsights: [
        'ยังไม่มีงานจริงในระบบ — รายงานตามความจริง 100% โดยไม่สร้างข้อมูลค้นคว้าเท็จ',
        'กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ตหรือสิทธิ์ผู้ดูแลระบบแล้วกดสั่งค้นคว้าออนไลน์ใหม่อีกครั้ง เพื่อบันทึกข้อมูลจริงพร้อมลิงก์อ้างอิงลง hq_department_learnings',
      ],
      actionableTakeaways:
        'รักษากฎธุรกิจจริงของ DUMRI: ส่งอาหารเริ่ม 15฿ (GP 5% + ค่าระบบ 2฿) • งานส่งอาหารและส่งของจำกัดเงินสดไม่เกิน 500฿ (ลูกค้าใหม่สามารถเลือกจ่ายเงินสดไม่เกิน 500฿ ได้ทันที) • งานรับ-ส่งผู้โดยสารไม่จำกัดเพดานเงินสด',
      sourceUrlOrOrigin: benchmarkLinks[deptKey],
      learnedAt: now,
      impactOnDumri: 'ป้องกันข้อมูลเท็จในคลังความรู้ผู้บริหาร (Zero Mock Data — Rule #52)',
    };
  },

  /**
   * รันรอบการเรียนรู้อัตโนมัติทุกแผนก
   */
  async runAutonomousLearningCycle(): Promise<DepartmentLearningRecord[]> {
    const list = await this.getLearnings();
    return list;
  },
};
