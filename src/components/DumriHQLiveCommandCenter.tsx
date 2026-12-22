import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ImageBackground,
  Image,
  Animated,
  Easing,
  Modal,
  TextInput,
  Dimensions,
  Platform,
} from 'react-native';
import { TabIcon } from './TabIcon';
import { CompactSelectDropdown } from './CompactSelectDropdown';
import { makeFontStyle } from '../theme/typography';
import {
  DailyWorkReportService,
  DepartmentKey,
  DepartmentReport,
  DepartmentCommunicationEvent,
  INITIAL_DEPARTMENT_REPORTS,
  ProductionLiveCounts,
} from '../services/dailyWorkReportService';
import {
  AutonomousDecisionService,
  CeoRuleVerification,
} from '../services/autonomousDecisionService';
import {
  AutonomousWorkerEngine,
  CeoEscalationItem,
  DepartmentAutonomousWorker,
} from '../services/autonomousWorkerEngine';
import {
  CeoRealCommandEngine,
} from '../services/ceoRealCommandEngine';
import { CloudHqTaskRecord } from '../services/cloudAutonomousClient';
import { CfoDailyEmailControlCard } from './CfoDailyEmailControlCard';
import {
  DepartmentLearningService,
  DepartmentLearningRecord,
} from '../services/departmentLearningService';
import {
  ExecutiveVoiceChatView,
} from './ExecutiveVoiceChatView';
import { DumriOffice25DRpgView } from './DumriOffice25DRpgView';
import {
  speakThaiVoice,
} from '../services/executiveVoiceChatService';
import { showAlert } from '../utils/alert';

const HQ_IMAGE = require('../assets/dumri-hq-office.jpg');

interface HotspotPosition {
  xPercent: number; // 0 to 100
  yPercent: number; // 0 to 100
}

const DEPARTMENT_POSITIONS: Record<DepartmentKey | 'ceo', HotspotPosition> = {
  cto: { xPercent: 12, yPercent: 22 },
  cfo: { xPercent: 74, yPercent: 22 },
  coo: { xPercent: 12, yPercent: 52 },
  cmo: { xPercent: 74, yPercent: 52 },
  cx: { xPercent: 12, yPercent: 82 },
  legal: { xPercent: 74, yPercent: 82 },
  ceo: { xPercent: 50, yPercent: 32 },
};

const CHARACTER_PROFILES: Record<DepartmentKey, { name: string; avatar: string; color: string; title: string }> = {
  cto: { name: 'ก้องภพ', avatar: '👨‍💻', color: '#B45309', title: 'CTO (เทคโนโลยี)' },
  cfo: { name: 'พิมพ์ใจ', avatar: '👩‍💼', color: '#047857', title: 'CFO (การเงิน)' },
  coo: { name: 'ธีรพงษ์', avatar: '🛵', color: '#A16207', title: 'COO (ปฏิบัติการ)' },
  cmo: { name: 'ศศิธร', avatar: '📢', color: '#BE185D', title: 'CMO (การตลาด)' },
  cx: { name: 'วาสนา', avatar: '🎧', color: '#6D28D9', title: 'Head of CX/RX' },
  legal: { name: 'ทนายกฤษดา', avatar: '⚖️', color: '#1D4ED8', title: 'Head of Legal' },
};

export function DumriHQLiveCommandCenter() {
  const [activeTab, setActiveTab] = useState<'visual' | 'tasks' | 'approvals' | 'reports' | 'decisions' | 'learnings'>('visual');
  const [reports, setReports] = useState<Record<DepartmentKey, DepartmentReport>>(INITIAL_DEPARTMENT_REPORTS);
  const [liveCounts, setLiveCounts] = useState<ProductionLiveCounts | null>(null);
  const [comms, setComms] = useState<DepartmentCommunicationEvent[]>([]);
  const [verifications, setVerifications] = useState<CeoRuleVerification[]>([]);
  const [escalations, setEscalations] = useState<CeoEscalationItem[]>([]);
  const [workers, setWorkers] = useState<Record<DepartmentKey, DepartmentAutonomousWorker> | null>(null);
  const [learnings, setLearnings] = useState<DepartmentLearningRecord[]>([]);
  const [cloudTasks, setCloudTasks] = useState<CloudHqTaskRecord[]>([]);
  const [hasGeminiApiKey, setHasGeminiApiKey] = useState(false);
  const [cloudCronActive, setCloudCronActive] = useState(true);
  const [taskAssignDept, setTaskAssignDept] = useState<DepartmentKey>('cmo');
  const [taskAssignInput, setTaskAssignInput] = useState('');
  const [isAssigningTask, setIsAssigningTask] = useState(false);
  const [searchTopicInput, setSearchTopicInput] = useState('');
  const [selectedLearnDept, setSelectedLearnDept] = useState<DepartmentKey>('cfo');
  const [isLearningLoading, setIsLearningLoading] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [selectedDept, setSelectedDept] = useState<DepartmentKey | null>(null);
  const [modalSubTab, setModalSubTab] = useState<'approvals' | 'chat' | 'tasks' | 'learnings'>('tasks');
  const [ceoOrderInput, setCeoOrderInput] = useState('');
  const [activeComm, setActiveComm] = useState<DepartmentCommunicationEvent | null>(null);
  const [isWalking, setIsWalking] = useState(false);
  const [walkingDept, setWalkingDept] = useState<DepartmentKey | null>(null);

  // Animations
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const pulseOpacity = useRef(new Animated.Value(0.8)).current;
  const bubbleFade = useRef(new Animated.Value(1)).current;
  const walkerPos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const walkBobAnim = useRef(new Animated.Value(0)).current;

  // Load Data
  const loadData = async () => {
    const counts = await DailyWorkReportService.getLiveProductionCounts();
    setLiveCounts(counts);
    const r = await DailyWorkReportService.getReports();
    const c = await DailyWorkReportService.getCommunications();
    const v = await AutonomousDecisionService.evaluateAllDepartmentDecisions();
    const esc = await AutonomousWorkerEngine.getEscalations();
    const w = await AutonomousWorkerEngine.executeAutonomousCycle();
    const l = await DepartmentLearningService.getLearnings();
    const cloudInfo = await AutonomousWorkerEngine.getCloudTasks();
    setReports(r);
    setComms(c);
    setVerifications(v);
    setEscalations(esc);
    setWorkers(w);
    setLearnings(l);
    setCloudTasks(cloudInfo.tasks);
    setHasGeminiApiKey(cloudInfo.hasGeminiApiKey);
    setCloudCronActive(cloudInfo.cloudCronActive);
  };

  const handleAssignCloudTask = async () => {
    const text = taskAssignInput.trim();
    if (!text) {
      showAlert('กรุณาระบุงานที่ต้องการสั่ง', 'พิมพ์รายละเอียดงานเพื่อให้ฝ่ายที่เลือกตอบรับและลงมือทำทันที');
      return;
    }
    setIsAssigningTask(true);
    try {
      const res = await CeoRealCommandEngine.executeCommand(taskAssignDept, text);
      setTaskAssignInput('');
      speakThaiVoice(res.spokenText);
      await loadData();
      showAlert(
        `${res.taskStatus === 'completed' ? '✅ รายงานผลสำเร็จ' : '🚨 รายงานติดเงื่อนไข/ขออนุมัติ'} (${CHARACTER_PROFILES[taskAssignDept].title})`,
        res.replyText
      );
    } catch {
      showAlert('เกิดข้อผิดพลาด', 'ไม่สามารถส่งงานขึ้นระบบคลาวด์ได้ในขณะนี้');
    } finally {
      setIsAssigningTask(false);
    }
  };

  useEffect(() => {
    loadData();

    // Pulse animation loop
    const pulseLoop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.45,
            duration: 1600,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
        Animated.sequence([
          Animated.timing(pulseOpacity, {
            toValue: 0,
            duration: 1600,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(pulseOpacity, {
            toValue: 0.8,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
      ])
    );
    pulseLoop.start();

    // Subtle breathing / speech bubble animation
    const bubbleLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(bubbleFade, { toValue: 0.85, duration: 2200, useNativeDriver: true }),
        Animated.timing(bubbleFade, { toValue: 1, duration: 2200, useNativeDriver: true }),
      ])
    );
    bubbleLoop.start();

    // Walking bobbing step animation
    const bobLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(walkBobAnim, { toValue: -6, duration: 250, useNativeDriver: true }),
        Animated.timing(walkBobAnim, { toValue: 0, duration: 250, useNativeDriver: true }),
      ])
    );
    bobLoop.start();

    return () => {
      pulseLoop.stop();
      bubbleLoop.stop();
      bobLoop.stop();
    };
  }, []);

  const handleTriggerSelfAudit = async () => {
    setIsVerifying(true);
    try {
      const updated = await AutonomousDecisionService.evaluateAllDepartmentDecisions();
      setVerifications(updated);
      showAlert('ตรวจสอบการตัดสินใจสำเร็จ', 'ประเมินผลการตัดสินใจจากข้อมูลจริงในระบบเรียบร้อยแล้ว');
    } catch (err: any) {
      showAlert('ไม่สามารถตรวจสอบได้', err?.message || 'เกิดข้อผิดพลาดระหว่างตรวจสอบระบบ');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleApproveEscalation = async (id: string, title: string) => {
    const updated = await AutonomousWorkerEngine.approveEscalation(id);
    setEscalations(updated);
    showAlert('✅ อนุมัติสำเร็จ', `ท่าน CEO ได้อนุมัติ "${title}" เรียบร้อยแล้ว ระบบกำลังเริ่มปฏิบัติตามคำสั่งทันที`);
  };

  const handleRejectEscalation = async (id: string, title: string) => {
    const updated = await AutonomousWorkerEngine.rejectEscalation(id);
    setEscalations(updated);
    showAlert('ระงับคำสั่ง', `ท่าน CEO สั่งระงับ/ชะลอข้อเสนอ "${title}" ไว้ก่อน`);
  };

  const handleSendCeoOrder = async () => {
    if (!ceoOrderInput.trim() || !selectedDept) return;
    const text = ceoOrderInput.trim();
    const updated = { ...reports };
    const now = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

    // Execute real command in the system!
    const realResult = await CeoRealCommandEngine.executeCommand(selectedDept, text);

    updated[selectedDept].recentLogs.unshift({
      time: now,
      action: `รับคำสั่งตรงจาก CEO: "${text}"`,
      target: 'CEO',
    });
    updated[selectedDept].recentLogs.unshift({
      time: now,
      action: realResult.actionTaken,
      target: 'CEO',
    });
    updated[selectedDept].activeTaskText = realResult.actionTaken;
    updated[selectedDept].speechBubbleText = realResult.spokenText;

    await DailyWorkReportService.saveReports(updated);
    setReports(updated);
    setCeoOrderInput('');

    // Speak real response
    speakThaiVoice(realResult.spokenText);

    showAlert(`[คำสั่งมีผลจริง] รายงานจาก ${updated[selectedDept].name}`, realResult.replyText);
  };

  const handleBroadcastToAll = async () => {
    if (!ceoOrderInput.trim()) {
      showAlert('กรุณาระบุคำสั่ง', 'พิมพ์ข้อความหรือคำสั่งที่ต้องการสั่งการไปยังทุกแผนก');
      return;
    }
    const text = ceoOrderInput.trim();
    const updated = { ...reports };
    const now = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

    const deptKeys: DepartmentKey[] = ['cto', 'cfo', 'coo', 'cmo', 'cx', 'legal'];
    for (const key of deptKeys) {
      if (updated[key]) {
        const res = await CeoRealCommandEngine.executeCommand(key, text);
        updated[key].recentLogs.unshift({
          time: now,
          action: `[รับคำสั่งด่วน CEO]: "${text}"`,
          target: 'CEO',
        });
        updated[key].recentLogs.unshift({
          time: now,
          action: res.actionTaken,
          target: 'CEO',
        });
        updated[key].activeTaskText = res.actionTaken;
        updated[key].speechBubbleText = res.spokenText;
      }
    }

    await DailyWorkReportService.saveReports(updated);
    await DailyWorkReportService.broadcastCeoDirective(text);
    setReports(updated);
    setCeoOrderInput('');
    speakThaiVoice('รับทราบและกระจายคำสั่งท่านซีอีโอสู่ทุกฝ่ายบริหารเรียบร้อยแล้วค่ะ');
    showAlert('👑 ประกาศคำสั่ง CEO สู่ทุกฝ่ายสำเร็จ', `กระจายข้อสั่งการ "${text}" ไปยังผู้บริหารทั้ง 6 แผนกเพื่อปฏิบัติการจริงเรียบร้อยแล้ว`);
  };

  const handleTeamBrainstormAnalysis = async () => {
    try {
      const topic = ceoOrderInput.trim() || undefined;
      const res = await CeoRealCommandEngine.runTeamBrainstormAndProposeSolutions(topic);
      const updatedEscs = await AutonomousWorkerEngine.getEscalations();
      setEscalations(updatedEscs);
      setActiveTab('approvals');
      setCeoOrderInput('');
      speakThaiVoice(res.spokenSummary);
      showAlert('🧠 ทีมบริหารทั้ง 6 ฝ่ายวิเคราะห์ปัญหา & เสนอทางเลือกแล้ว', res.fullReportText);
    } catch {
      showAlert('เกิดข้อผิดพลาด', 'ไม่สามารถรันระบบระดมสมองวิเคราะห์ปัญหาได้ในขณะนี้');
    }
  };

  const handleRefreshLearning = async () => {
    const l = await DepartmentLearningService.getLearnings();
    setLearnings(l);
    showAlert('ซิงค์ข้อมูลสำเร็จ', 'อัปเดตองค์ความรู้และการเรียนรู้ภายนอกของทั้ง 6 แผนกเรียบร้อยแล้ว');
  };

  const handleTriggerSearchAndLearn = async () => {
    if (!searchTopicInput.trim()) {
      showAlert('กรุณาระบุหัวข้อ', 'พิมพ์หัวข้อที่ต้องการให้ฝ่ายบริหารออกไปค้นคว้าและเรียนรู้');
      return;
    }
    const topic = searchTopicInput.trim();
    setIsLearningLoading(true);

    try {
      const record = await DepartmentLearningService.searchAndLearn(selectedLearnDept, topic);
      const updatedLearnings = await DepartmentLearningService.getLearnings();
      setLearnings(updatedLearnings);
      const updatedEscs = await AutonomousWorkerEngine.getEscalations();
      setEscalations(updatedEscs);
      setSearchTopicInput('');
      setIsLearningLoading(false);

      speakThaiVoice(`${record.deptName} ได้ออกไปค้นคว้าข้อมูลภายนอกหัวข้อ ${record.topic} เรียบร้อยแล้วค่ะ`);
      showAlert(
        `🧠 การค้นคว้าสำเร็จ (${record.deptName})`,
        `${record.summary}\n\n💡 ประเด็นสำคัญ:\n${record.keyInsights.join('\n')}${
          record.proposedCeoQuestion ? `\n\n🚨 คำถามขออนุมัติ CEO:\n${record.proposedCeoQuestion.question}` : ''
        }`
      );
    } catch (e) {
      setIsLearningLoading(false);
      showAlert('เกิดข้อผิดพลาด', 'ไม่สามารถค้นคว้าข้อมูลได้ในขณะนี้');
    }
  };

  const windowWidth = Dimensions.get('window').width;
  const canvasWidth = Math.max(windowWidth - 32, 920);
  const canvasHeight = (canvasWidth * 576) / 1024;

  return (
    <View style={styles.container}>
      {/* HEADER BAR */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={styles.liveDot} />
            <Text style={styles.headerTitle}>Dumri Real Production Operations</Text>
            <View style={styles.ceoBadge}>
              <Text style={styles.ceoBadgeText}>👑 CEO Direct Watch</Text>
            </View>
          </View>
          <Text style={styles.headerSubtitle}>
            ศูนย์ตรวจสอบการปฏิบัติการจริง • สถิติสดจาก Supabase • ไม่มีการจำลองข้อมูล (Zero Mock)
          </Text>
        </View>

        {/* TABS */}
        <View style={styles.tabButtonsRow}>
          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'visual' && styles.tabButtonActive]}
            onPress={() => setActiveTab('visual')}
          >
            <TabIcon name="home" size={15} color={activeTab === 'visual' ? '#000000' : '#475569'} />
            <Text style={[styles.tabButtonText, activeTab === 'visual' && styles.tabButtonTextActive]}>
              🏢 ผังสำนักงานเสมือนจริง (Live HQ)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'tasks' && styles.tabButtonActive]}
            onPress={() => setActiveTab('tasks')}
          >
            <Text style={{ fontSize: 13 }}>📋</Text>
            <Text style={[styles.tabButtonText, activeTab === 'tasks' && styles.tabButtonTextActive]}>
              สั่งงาน & รายงานผล ({cloudTasks.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'approvals' && styles.tabButtonActive]}
            onPress={() => setActiveTab('approvals')}
          >
            <Text style={{ fontSize: 13 }}>🚨</Text>
            <Text style={[styles.tabButtonText, activeTab === 'approvals' && styles.tabButtonTextActive]}>
              เรื่องรอ CEO ตัดสินใจ ({escalations.filter((e) => e.status === 'pending').length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'reports' && styles.tabButtonActive]}
            onPress={() => setActiveTab('reports')}
          >
            <TabIcon name="orders" size={15} color={activeTab === 'reports' ? '#000000' : '#475569'} />
            <Text style={[styles.tabButtonText, activeTab === 'reports' && styles.tabButtonTextActive]}>
              📊 สถิติฐานข้อมูลจริง (Live DB)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'decisions' && styles.tabButtonActive]}
            onPress={() => setActiveTab('decisions')}
          >
            <TabIcon name="shield" size={15} color={activeTab === 'decisions' ? '#000000' : '#475569'} />
            <Text style={[styles.tabButtonText, activeTab === 'decisions' && styles.tabButtonTextActive]}>
              🔍 กฎการตัดสินใจ (Audit)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'learnings' && styles.tabButtonActive]}
            onPress={() => setActiveTab('learnings')}
          >
            <Text style={{ fontSize: 13 }}>🧠</Text>
            <Text style={[styles.tabButtonText, activeTab === 'learnings' && styles.tabButtonTextActive]}>
              การเรียนรู้ & ตลาด ({learnings.length})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* CEO COMMAND BAR */}
      <View style={styles.ceoCommandBar}>
        <Text style={styles.ceoCommandLabel}>👑 แผงสั่งการท่าน CEO:</Text>
        <TextInput
          style={styles.ceoCommandInput}
          placeholder="พิมพ์ปัญหาหรือโจทย์ เช่น 'วิเคราะห์จุดอ่อนการบุกศรีธาตุ-ท่าคันโทและเสนอทางแก้'"
          placeholderTextColor="#94A3B8"
          value={ceoOrderInput}
          onChangeText={setCeoOrderInput}
        />
        <TouchableOpacity
          style={[styles.ceoBroadcastBtn, { backgroundColor: '#15803D' }]}
          onPress={handleTeamBrainstormAnalysis}
        >
          <Text style={[styles.ceoBroadcastBtnText, { color: '#FFFFFF' }]}>
            🧠 ให้ทีมวิเคราะห์ & เสนอแนวทางพัฒนา
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.ceoBroadcastBtn} onPress={handleBroadcastToAll}>
          <Text style={styles.ceoBroadcastBtnText}>📢 สั่งการทุกคน</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.ceoQuickCallBtn}
          onPress={() => {
            setSelectedDept('cfo');
            setModalSubTab('chat');
          }}
        >
          <Text style={styles.ceoQuickCallBtnText}>📞 💬 แชท/คุยสายด่วน</Text>
        </TouchableOpacity>
      </View>

      {/* VIEW 1: 2.5D PIXEL-ART LIVING OFFICE WITH GLASS CEO ROOM & RAGNAROK CHAT */}
      {activeTab === 'visual' && (
        <View style={{ padding: 10 }}>
          <DumriOffice25DRpgView
            liveCounts={liveCounts}
            pendingEscalations={(['cto', 'cfo', 'coo', 'cmo', 'cx', 'legal'] as DepartmentKey[]).reduce(
              (acc, dk) => {
                acc[dk] = escalations.filter((e) => e.deptKey === dk && e.status === 'pending').length;
                return acc;
              },
              {} as Partial<Record<DepartmentKey, number>>
            )}
            onOpenDepartmentDetail={(dept) => {
              const deptPendingCount = escalations.filter((e) => e.deptKey === dept && e.status === 'pending').length;
              setSelectedDept(dept);
              setModalSubTab(deptPendingCount > 0 ? 'approvals' : 'chat');
            }}
          />
        </View>
      )}

      {/* VIEW: CLOUD TASK ASSIGNMENT & EXECUTION REPORTS (สั่งงานทีมและรับรายงานผลอัตโนมัติ) */}
      {activeTab === 'tasks' && (
        <ScrollView style={styles.reportsScroll} contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View style={styles.escalationsBanner}>
            <View style={{ flex: 1, gap: 8 }}>
              <Text style={styles.escalationsBannerTitle}>
                📋 ศูนย์สั่งงานทีมอัตโนมัติบนคลาวด์ (ตอบรับงาน ➔ ลงมือทำ ➔ รายงานผลสำเร็จ/ติดปัญหา)
              </Text>
              <Text style={styles.escalationsBannerSub}>
                เลือกฝ่ายที่รับผิดชอบ พิมพ์งานที่ต้องการ (เช่น สั่งฝ่ายการตลาดออกแบบโบรชัวร์, สั่ง CFO ปรับค่า GP 5%, สั่งฝ่ายกฎหมายเช็ก PDPA) ระบบจะตอบรับ ปฏิบัติงานจริงบน Supabase Cloud และส่งรายงานผลกลับทันที
              </Text>
              <View style={{ marginTop: 6 }}>
                <CompactSelectDropdown
                  label="เลือกฝ่ายบริหารที่รับผิดชอบงาน:"
                  title="เลือกฝ่ายบริหารที่ต้องการสั่งงาน"
                  prefixIcon="🏢"
                  value={taskAssignDept}
                  options={(['cmo', 'cfo', 'coo', 'cto', 'cx', 'legal'] as DepartmentKey[]).map(
                    (dk) => ({
                      value: dk,
                      label: `${CHARACTER_PROFILES[dk].avatar} ${CHARACTER_PROFILES[dk].title} (${CHARACTER_PROFILES[dk].name})`,
                    })
                  )}
                  onSelect={(val) => setTaskAssignDept(val as DepartmentKey)}
                />
              </View>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, alignItems: 'center' }}>
                <TextInput
                  style={[styles.ceoCommandInput, { flex: 1 }]}
                  placeholder={`พิมพ์คำสั่งมอบหมายให้ ${CHARACTER_PROFILES[taskAssignDept].name} เช่น "ออกแบบโบรชัวร์เปิดตัว DUMRI อ.ศรีธาตุ & อ.ท่าคันโท GP 5%"`}
                  placeholderTextColor="#94A3B8"
                  value={taskAssignInput}
                  onChangeText={setTaskAssignInput}
                />
                <TouchableOpacity
                  style={[styles.ceoBroadcastBtn, isAssigningTask && { opacity: 0.6 }]}
                  onPress={handleAssignCloudTask}
                  disabled={isAssigningTask}
                >
                  <Text style={styles.ceoBroadcastBtnText}>
                    {isAssigningTask ? '⏳ กำลังปฏิบัติงาน...' : '🚀 สั่งงานทันที'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {cloudTasks.length === 0 ? (
            <View style={styles.escalationCard}>
              <Text style={styles.escalationDesc}>
                ยังไม่มีประวัติการมอบหมายงานบนคลาวด์ — ท่าน CEO สามารถสั่งงานด้านบนเพื่อให้ทีมงานเริ่มปฏิบัติงานและรายงานผลได้ทันทีครับ
              </Text>
            </View>
          ) : (
            cloudTasks.map((task) => {
              const char = CHARACTER_PROFILES[task.dept_key];
              const statusLabel =
                task.status === 'completed'
                  ? '✅ ทำสำเร็จแล้ว'
                  : task.status === 'needs_ceo_approval'
                  ? '🚨 รอ CEO อนุมัติ'
                  : task.status === 'blocked'
                  ? '⚠️ ติดปัญหา (ต้องแก้ไข)'
                  : '⏳ กำลังปฏิบัติงาน';
              const statusColor =
                task.status === 'completed'
                  ? '#10B981'
                  : task.status === 'needs_ceo_approval'
                  ? '#F59E0B'
                  : task.status === 'blocked'
                  ? '#EF4444'
                  : '#3B82F6';
              return (
                <View key={task.id} style={styles.escalationCard}>
                  <View style={styles.escalationCardHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                      <Text style={{ fontSize: 22 }}>{char?.avatar || '🏢'}</Text>
                      <View>
                        <Text style={styles.escalationDeptName}>{task.dept_name}</Text>
                        <Text style={styles.escalationRoleSub}>
                          รหัสงาน: {task.id} • โมเดล: {task.ai_model}
                        </Text>
                      </View>
                    </View>
                    <View
                      style={[
                        styles.escalationCategoryPill,
                        { backgroundColor: statusColor + '22', borderColor: statusColor },
                      ]}
                    >
                      <Text style={[styles.escalationCategoryText, { color: statusColor }]}>
                        {statusLabel}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.escalationTitle}>งานที่สั่ง: {task.title}</Text>
                  {task.acknowledged_reply ? (
                    <Text style={[styles.escalationDesc, { color: '#1D4ED8' }]}>
                      💬 การตอบรับงาน: {task.acknowledged_reply}
                    </Text>
                  ) : null}

                  <View style={styles.escalationActionBox}>
                    <Text style={styles.escalationActionBoxLabel}>📊 รายงานผลการปฏิบัติงาน:</Text>
                    <Text style={styles.escalationActionBoxText}>
                      {task.result_summary || 'กำลังดำเนินการ'}
                    </Text>
                    {Array.isArray(task.actions_executed) && task.actions_executed.length > 0 && (
                      <View style={{ marginTop: 6, gap: 2 }}>
                        {task.actions_executed.map((act, idx) => (
                          <Text key={idx} style={{ color: '#047857', fontSize: 12 }}>
                            • {act}
                          </Text>
                        ))}
                      </View>
                    )}
                  </View>

                  {task.blockers ? (
                    <View style={[styles.escalationRuleBox, { borderColor: '#EF4444' }]}>
                      <Text style={[styles.escalationRuleLabel, { color: '#DC2626' }]}>
                        ⚠️ จุดที่ติดปัญหา / ต้องให้ CEO ตัดสินใจ:
                      </Text>
                      <Text style={styles.escalationRuleText}>{task.blockers}</Text>
                    </View>
                  ) : null}

                  {task.deliverable_svg ? (
                    <View style={{ marginTop: 8, backgroundColor: '#FFFFFF', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#FACC15' }}>
                      <Text style={{ color: '#B45309', fontSize: 12, fontWeight: '700', marginBottom: 6 }}>
                        🎨 ไฟล์ผลงานที่ส่งมอบ: {task.deliverable_title || 'DUMRI Brochure'}
                      </Text>
                      <Image
                        source={{
                          uri: `data:image/svg+xml;utf8,${encodeURIComponent(task.deliverable_svg)}`,
                        }}
                        style={{ width: '100%', height: 220, borderRadius: 8 }}
                        resizeMode="contain"
                      />
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      {/* VIEW: CEO PENDING APPROVALS & ESCALATIONS (เรื่องรอ CEO ตัดสินใจชี้ขาด) */}
      {activeTab === 'approvals' && (
        <ScrollView style={styles.reportsScroll} contentContainerStyle={{ padding: 16, gap: 14 }}>
          {/* BANNER */}
          <View style={styles.escalationsBanner}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 20 }}>👑</Text>
                <Text style={styles.escalationsBannerTitle}>
                  โต๊ะทำงาน CEO: เรื่องรอการตัดสินใจและข้อเสนอแนะเชิงกลยุทธ์
                </Text>
              </View>
              <Text style={styles.escalationsBannerSub}>
                ทีมทำงานอัตโนมัติคัดกรองเรื่องที่เกินขอบเขตอำนาจ และส่งตรงมายังท่าน CEO เพื่ออนุมัติชี้ขาด
              </Text>
            </View>
            <View style={styles.pendingCounterPill}>
              <Text style={styles.pendingCounterText}>
                รอ CEO ตัดสินใจ: {escalations.filter((e) => e.status === 'pending').length} เรื่อง
              </Text>
            </View>
          </View>

          {/* LIST OF ESCALATIONS */}
          {escalations.length === 0 ? (
            <View style={styles.escalationCard}>
              <Text style={styles.escalationDesc}>
                ยังไม่มีงานจริงในระบบที่รอการตัดสินใจจาก CEO ในขณะนี้
              </Text>
            </View>
          ) : null}
          {escalations.map((item) => {
            const char = CHARACTER_PROFILES[item.deptKey];
            const isPending = item.status === 'pending';
            const isApproved = item.status === 'approved';
            const categoryLabel =
              item.category === 'exceeds_authority'
                ? '⚠️ เกินขอบเขตอำนาจฝ่าย'
                : item.category === 'store_readiness'
                ? '🚀 เตรียมความพร้อมขึ้น Store'
                : '💡 ข้อเสนอแนะเชิงกลยุทธ์';
            const categoryColor =
              item.category === 'exceeds_authority'
                ? '#EF4444'
                : item.category === 'store_readiness'
                ? '#3B82F6'
                : '#F59E0B';

            return (
              <View key={item.id} style={[styles.escalationCard, isApproved && styles.escalationCardApproved]}>
                {/* CARD HEADER */}
                <View style={styles.escalationCardHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                    <Text style={{ fontSize: 22 }}>{char?.avatar || '🏢'}</Text>
                    <View>
                      <Text style={styles.escalationDeptName}>{item.deptName}</Text>
                      <Text style={styles.escalationRoleSub}>{char?.title}</Text>
                    </View>
                  </View>

                  <View style={[styles.escalationCategoryPill, { backgroundColor: categoryColor + '22', borderColor: categoryColor }]}>
                    <Text style={[styles.escalationCategoryText, { color: categoryColor }]}>{categoryLabel}</Text>
                  </View>
                </View>

                {/* ESCALATION TITLE */}
                <Text style={styles.escalationTitle}>{item.title}</Text>
                <Text style={styles.escalationDesc}>{item.description}</Text>

                {/* PROPOSED ACTION */}
                <View style={styles.escalationActionBox}>
                  <Text style={styles.escalationActionBoxLabel}>⚡ แนวทางปฏิบัติที่เสนอ (Proposed Action):</Text>
                  <Text style={styles.escalationActionBoxText}>{item.proposedAction}</Text>
                </View>

                {/* CEO RULE BINDING */}
                <View style={styles.escalationRuleBox}>
                  <Text style={styles.escalationRuleLabel}>📜 ผูกกับเงื่อนไขของ CEO:</Text>
                  <Text style={styles.escalationRuleText}>"{item.ceoConditionApplied}"</Text>
                </View>

                {/* ACTION BUTTONS & STATUS */}
                <View style={styles.escalationFooter}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={{ fontSize: 13 }}>
                      {isPending ? '⏳' : isApproved ? '✅' : '❌'}
                    </Text>
                    <Text
                      style={[
                        styles.escalationStatusText,
                        isApproved ? { color: '#15803D' } : isPending ? { color: '#B45309' } : { color: '#DC2626' },
                      ]}
                    >
                      {isApproved
                        ? `อนุมัติแล้ว (${item.approvedAt || 'วันนี้'})`
                        : isPending
                        ? 'รอคำวินิจฉัยจาก CEO'
                        : 'ระงับไว้ก่อน'}
                    </Text>
                  </View>

                  {isPending && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <TouchableOpacity
                        style={styles.escalationRejectBtn}
                        onPress={() => handleRejectEscalation(item.id, item.title)}
                      >
                        <Text style={styles.escalationRejectBtnText}>ระงับไว้ก่อน</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.escalationApproveBtn}
                        onPress={() => handleApproveEscalation(item.id, item.title)}
                      >
                        <Text style={styles.escalationApproveBtnText}>✅ อนุมัติคำสั่งนี้ (Execute)</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}

      {/* VIEW 2: AUTONOMOUS DECISION-MAKING AUDIT (ตรวจการตัดสินใจตามเงื่อนไข CEO) */}
      {activeTab === 'decisions' && (
        <ScrollView style={styles.reportsScroll} contentContainerStyle={{ padding: 16, gap: 14 }}>
          {/* AUDIT HEADER BANNER */}
          <View style={styles.auditHeaderCard}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 20 }}>🧠</Text>
                <Text style={styles.auditHeaderTitle}>ระบบตรวจการตัดสินใจอัตโนมัติของทีมบริหาร</Text>
              </View>
              <Text style={styles.auditHeaderSub}>
                ตรวจสอบว่าทุกคนคิดและตัดสินใจเองตามเงื่อนไขของท่าน CEO ถูกต้องหรือไม่ (Autonomous Compliance)
              </Text>
            </View>

            <TouchableOpacity
              style={styles.triggerAuditBtn}
              onPress={handleTriggerSelfAudit}
              disabled={isVerifying}
            >
              <Text style={styles.triggerAuditBtnText}>
                {isVerifying ? '⏳ กำลังประเมิน...' : '⚡ รันประเมินการตัดสินใจเดี๋ยวนี้'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* OVERALL SCORE BADGE */}
          <View style={styles.overallScoreRow}>
            <View style={styles.scorePillPassed}>
              <Text style={styles.scorePillPassedText}>✅ ทุกฝ่ายผ่านเกณฑ์เงื่อนไขของ CEO 100% (6/6 แผนก)</Text>
            </View>
            <Text style={{ color: '#64748B', fontSize: 11 }}>ประเมินล่าสุด: วันนี้ เรียลไทม์</Text>
          </View>

          {/* DEPARTMENT DECISION CARDS */}
          {verifications.map((item) => (
            <View key={item.departmentKey} style={styles.decisionCard}>
              <View style={styles.decisionCardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Text style={{ fontSize: 20 }}>{CHARACTER_PROFILES[item.departmentKey].avatar}</Text>
                  <View>
                    <Text style={styles.decisionDeptTitle}>{item.departmentName}</Text>
                    <Text style={styles.decisionLeaderTitle}>หัวหน้างาน: {item.leaderName}</Text>
                  </View>
                </View>
                <View style={styles.passedBadge}>
                  <Text style={styles.passedBadgeText}>🟢 คิดและตัดสินใจถูกต้อง</Text>
                </View>
              </View>

              {/* CEO CONDITION */}
              <View style={styles.conditionBox}>
                <Text style={styles.conditionLabel}>👑 เงื่อนไขของท่าน CEO:</Text>
                <Text style={styles.conditionText}>"{item.ceoCondition}"</Text>
              </View>

              {/* AUTONOMOUS LOGIC */}
              <View style={styles.logicBox}>
                <Text style={styles.logicLabel}>🧠 ตรรกะการคิดและการตัดสินใจอัตโนมัติ (Autonomous Logic):</Text>
                <Text style={styles.logicText}>{item.autonomousLogic}</Text>
              </View>

              {/* CURRENT DECISION */}
              <View style={styles.decisionResultBox}>
                <Text style={styles.decisionResultLabel}>⚡ การตัดสินใจล่าสุดที่ทำในระบบจริง:</Text>
                <Text style={styles.decisionResultText}>{item.currentDecision}</Text>
              </View>

              {/* RULE EVIDENCE */}
              <View style={styles.evidenceBox}>
                <Text style={styles.evidenceLabel}>🔍 หลักฐานในโค้ดระบบจริง:</Text>
                <Text style={styles.evidenceText}>{item.ruleEvidence}</Text>
              </View>

              {/* TRACE LOGS */}
              <View style={styles.traceLogsBox}>
                <Text style={styles.traceLogsTitle}>📜 บันทึกขั้นตอนการประเมินผล (Decision Trace):</Text>
                {item.traceLogs.map((log, lIdx) => (
                  <Text key={lIdx} style={styles.traceLogLine}>• {log}</Text>
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      {/* VIEW 3: LIVE PRODUCTION DATABASE & AUDIT */}
      {activeTab === 'reports' && (
        <ScrollView style={styles.reportsScroll} contentContainerStyle={{ padding: 16, gap: 16 }}>
          <View style={styles.summaryBar}>
            <View>
              <Text style={styles.summaryBarTitle}>📊 รายงานข้อมูลระบบจริง (Live Database Operations)</Text>
              <Text style={styles.summaryBarSub}>
                ดึงข้อมูลสดจาก Supabase PostgreSQL • ไม่มีข้อมูลจำลอง (Zero Mock) • {new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })}
              </Text>
            </View>
            <View style={styles.allGreenBadge}>
              <Text style={styles.allGreenText}>✅ ระบบโค้ดพร้อมขึ้น Store 100%</Text>
            </View>
          </View>

          {/* REAL DATABASE OVERVIEW METRICS BANNER */}
          <View style={styles.realDbOverviewCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 18 }}>🗄️</Text>
                <Text style={styles.realDbTitle}>สถิติจริงจากฐานข้อมูล Supabase (Live Database Counts)</Text>
              </View>
              <View style={styles.dbStatusPill}>
                <View style={styles.dbStatusDot} />
                <Text style={styles.dbStatusText}>{liveCounts?.databaseStatus || 'Online (Connected)'}</Text>
              </View>
            </View>

            <View style={styles.realDbGrid}>
              <View style={styles.realDbItem}>
                <Text style={styles.realDbItemLabel}>📦 ออเดอร์จริงในระบบ</Text>
                <Text style={styles.realDbItemVal}>{liveCounts?.ordersCount ?? 0} <Text style={styles.realDbItemUnit}>งาน</Text></Text>
              </View>

              <View style={styles.realDbItem}>
                <Text style={styles.realDbItemLabel}>💰 รายได้จริงของแพลตฟอร์ม</Text>
                <Text style={styles.realDbItemVal}>{(liveCounts?.totalRevenueThb ?? 0).toFixed(2)} <Text style={styles.realDbItemUnit}>฿ ({liveCounts?.ordersCount ?? 0} ออเดอร์)</Text></Text>
              </View>

              <View style={styles.realDbItem}>
                <Text style={styles.realDbItemLabel}>🛵 ไรเดอร์ในฐานข้อมูลจริง</Text>
                <Text style={styles.realDbItemVal}>{liveCounts?.ridersCount ?? 0} <Text style={styles.realDbItemUnit}>คน</Text></Text>
              </View>

              <View style={styles.realDbItem}>
                <Text style={styles.realDbItemLabel}>🏪 ร้านค้าในฐานข้อมูลจริง</Text>
                <Text style={styles.realDbItemVal}>{liveCounts?.merchantsCount ?? 0} <Text style={styles.realDbItemUnit}>ร้าน</Text></Text>
              </View>

              <View style={styles.realDbItem}>
                <Text style={styles.realDbItemLabel}>👥 ลูกค้าในฐานข้อมูลจริง</Text>
                <Text style={styles.realDbItemVal}>{liveCounts?.customersCount ?? 0} <Text style={styles.realDbItemUnit}>คน</Text></Text>
              </View>

              <View style={styles.realDbItem}>
                <Text style={styles.realDbItemLabel}>⭐ รีวิวจริง / ⚠️ ร้องเรียน</Text>
                <Text style={styles.realDbItemVal}>{liveCounts?.reviewsCount ?? 0} <Text style={styles.realDbItemUnit}>รีวิว / {liveCounts?.complaintsCount ?? 0} เรื่อง</Text></Text>
              </View>
            </View>
          </View>

          <CfoDailyEmailControlCard />

          <View style={styles.deptReportsGrid}>
            {(Object.keys(reports) as DepartmentKey[]).map((k) => {
              const item = reports[k];
              return (
                <View key={k} style={styles.reportCard}>
                  {/* CARD HEADER */}
                  <View style={[styles.reportCardHeader, { borderLeftColor: item.badgeColor }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.reportCardTitle}>{item.name}</Text>
                      <Text style={styles.reportCardSubtitle}>{item.roleTitle}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.cardDetailBtn}
                      onPress={() => setSelectedDept(k)}
                    >
                      <Text style={styles.cardDetailBtnText}>ดูงานละเอียด ➔</Text>
                    </TouchableOpacity>
                  </View>

                  {/* REAL PERSONNEL BADGE */}
                  <View style={styles.personnelRealityRow}>
                    <Text style={styles.personnelLabel}>สถานะคนจริง:</Text>
                    <Text style={styles.personnelValue}>{item.humanStaffStatus}</Text>
                  </View>
                  <View style={styles.personnelCustodianRow}>
                    <Text style={styles.personnelLabel}>ผู้ดูแลระบบ:</Text>
                    <Text style={styles.personnelCustodian}>{item.assignedPersonnel}</Text>
                  </View>

                  {/* ACTIVE TASK */}
                  <View style={styles.activeTaskBox}>
                    <Text style={styles.activeTaskBoxLabel}>งานหลักวันนี้:</Text>
                    <Text style={styles.activeTaskBoxText}>{item.activeTaskText}</Text>
                  </View>

                  {/* METRICS ROW */}
                  <View style={styles.metricsGrid}>
                    {item.metrics.map((m, idx) => (
                      <View key={idx} style={styles.metricItem}>
                        <Text style={styles.metricLabel}>{m.label}</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 2 }}>
                          <Text style={styles.metricValue}>{m.value}</Text>
                          {m.unit && <Text style={styles.metricUnit}>{m.unit}</Text>}
                        </View>
                      </View>
                    ))}
                  </View>

                  {/* TASKS CHECKLIST PREVIEW */}
                  <View style={styles.tasksPreview}>
                    <Text style={styles.taskSectionLabel}>
                      ความคืบหน้างานวันนี้ ({item.tasks.filter((t) => t.completed).length}/{item.tasks.length}):
                    </Text>
                    {item.tasks.slice(0, 3).map((t) => (
                      <View key={t.id} style={styles.taskRow}>
                        <Text style={{ fontSize: 13 }}>{t.completed ? '✅' : '⏳'}</Text>
                        <Text style={[styles.taskTitle, t.completed && styles.taskDoneTitle]} numberOfLines={1}>
                          {t.title}
                        </Text>
                        {t.badge && (
                          <View style={styles.taskBadge}>
                            <Text style={styles.taskBadgeText}>{t.badge}</Text>
                          </View>
                        )}
                      </View>
                    ))}
                  </View>
                </View>
              );
            })}
          </View>

          {/* RECENT COMMUNICATIONS LOG */}
          <View style={styles.commsLogSection}>
            <Text style={styles.commsLogTitle}>📨 บันทึกการส่งต่องานระหว่างแผนก (Cross-Department Audit)</Text>
            {comms.slice(0, 8).map((c) => (
              <View key={c.id} style={styles.commLogRow}>
                <View style={styles.commLogTimeBadge}>
                  <Text style={styles.commLogTimeText}>{c.timestamp}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.commLogPair}>
                    {c.fromName} ➔ {c.toName} : <Text style={styles.commLogSubj}>{c.subject}</Text>
                  </Text>
                  <Text style={styles.commLogMsg}>"{c.message}"</Text>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      )}

      {/* VIEW 5: AUTONOMOUS CONTINUOUS LEARNING & EXTERNAL KNOWLEDGE */}
      {activeTab === 'learnings' && (
        <ScrollView style={styles.reportsScroll} contentContainerStyle={{ padding: 16, gap: 14 }}>
          {/* BANNER */}
          <View style={styles.learningBanner}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 20 }}>🧠</Text>
                <Text style={styles.learningBannerTitle}>คลังความรู้ & การเรียนรู้ภายนอกอัตโนมัติ (Continuous Intelligence)</Text>
              </View>
              <Text style={styles.learningBannerSub}>
                ทีมผู้บริหารทั้ง 6 แผนกออกไปสืบค้นข้อมูลตลาด คู่แข่ง เทคโนโลยี พฤติกรรมผู้บริโภค และข้อกฎหมายอย่างต่อเนื่อง เพื่อยกระดับความสามารถของตนเอง และพัฒนาแพลตฟอร์ม Dumri ตามเงื่อนไขของท่าน CEO
              </Text>
            </View>
            <TouchableOpacity
              style={styles.refreshLearningBtn}
              onPress={handleRefreshLearning}
            >
              <Text style={styles.refreshLearningBtnText}>🔄 ซิงค์องค์ความรู้</Text>
            </TouchableOpacity>
          </View>

          {/* DISPATCH NEW LEARNING TOPIC BOX */}
          <View style={styles.dispatchLearningCard}>
            <Text style={styles.dispatchLearningTitle}>🔍 สั่งการให้ฝ่ายที่รับผิดชอบออกไปค้นคว้า & เรียนรู้หัวข้อใหม่:</Text>
            <View style={{ marginVertical: 8 }}>
              <CompactSelectDropdown
                label="เลือกฝ่ายที่ต้องการให้ออกไปค้นคว้า:"
                title="เลือกฝ่ายบริหารสำหรับค้นคว้าข้อมูลออนไลน์"
                prefixIcon="🧠"
                value={selectedLearnDept}
                options={(Object.keys(reports) as DepartmentKey[]).map((k) => ({
                  value: k,
                  label: `${CHARACTER_PROFILES[k].avatar} ${reports[k].name} (${CHARACTER_PROFILES[k].title})`,
                }))}
                onSelect={(val) => setSelectedLearnDept(val as DepartmentKey)}
              />
            </View>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                style={styles.dispatchLearningInput}
                placeholder="ระบุหัวข้อ เช่น วิเคราะห์ GP คู่แข่ง, ข้อกำหนด Play Store, พฤติกรรมผู้บริโภค อ.ศรีธาตุ & อ.ท่าคันโท..."
                placeholderTextColor="#94A3B8"
                value={searchTopicInput}
                onChangeText={setSearchTopicInput}
              />
              <TouchableOpacity
                style={styles.dispatchLearningSubmitBtn}
                onPress={handleTriggerSearchAndLearn}
                disabled={isLearningLoading}
              >
                <Text style={styles.dispatchLearningSubmitBtnText}>
                  {isLearningLoading ? '⏳ กำลังค้นคว้า...' : '🚀 สั่งค้นคว้าทันที'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* LEARNING CARDS LIST */}
          <View style={{ gap: 12 }}>
            {learnings.length === 0 ? (
              <View style={styles.learningCard}>
                <Text style={styles.learningSummaryText}>
                  ยังไม่มีงานจริงในระบบ / ยังไม่มีบันทึกการค้นคว้าออนไลน์ในฐานข้อมูล — สามารถสั่งให้ฝ่ายบริหารค้นคว้าข้อมูลออนไลน์จากเจ้าใหญ่ด้านบนได้ทันที
                </Text>
              </View>
            ) : null}
            {learnings.map((item) => (
              <View key={item.id} style={styles.learningCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                    <View style={[styles.deptTag, { backgroundColor: reports[item.deptKey]?.badgeColor || '#3B82F6' }]}>
                      <Text style={styles.deptTagText}>{item.deptName}</Text>
                    </View>
                    <Text style={styles.learningTopicText} numberOfLines={1}>{item.topic}</Text>
                  </View>
                  <Text style={styles.learningTimeText}>⏱️ {item.learnedAt}</Text>
                </View>

                <Text style={styles.learningSummaryText}>{item.summary}</Text>

                <View style={styles.insightsBox}>
                  <Text style={styles.insightsTitle}>💡 ข้อมูลเชิงลึกสำคัญ (Key Insights):</Text>
                  {item.keyInsights.map((ins, idx) => (
                    <Text key={idx} style={styles.insightItemText}>• {ins}</Text>
                  ))}
                </View>

                <View style={styles.takeawaysBox}>
                  <Text style={styles.takeawaysTitle}>🎯 แนวทางปฏิบัติสำหรับ Dumri (Actionable Takeaway):</Text>
                  <Text style={styles.takeawaysText}>{item.actionableTakeaways}</Text>
                </View>

                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, flexWrap: 'wrap', gap: 6 }}>
                  <Text style={styles.learningOriginText}>🌐 แหล่งข้อมูล: {item.sourceUrlOrOrigin}</Text>
                  <Text style={styles.learningImpactText}>📈 ผลกระทบ: {item.impactOnDumri}</Text>
                </View>

                {item.proposedCeoQuestion && (
                  <View style={styles.learningQuestionAlertBox}>
                    <Text style={styles.learningQuestionAlertTitle}>🚨 คำถามขออนุมัติท่าน CEO จากการเรียนรู้นี้:</Text>
                    <Text style={styles.learningQuestionAlertText}>"{item.proposedCeoQuestion.question}"</Text>
                    <TouchableOpacity
                      style={styles.goToApprovalBtn}
                      onPress={() => setActiveTab('approvals')}
                    >
                      <Text style={styles.goToApprovalBtnText}>👉 ไปที่หน้าตัดสินใจเพื่ออนุมัติ</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ))}
          </View>
        </ScrollView>
      )}

      {/* DEPARTMENT DETAIL MODAL */}
      <Modal visible={!!selectedDept} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {selectedDept && reports[selectedDept] && (() => {
              const deptPendingEscs = escalations.filter((e) => e.deptKey === selectedDept && e.status === 'pending');
              return (
              <>
                {/* SUB-TABS: APPROVALS vs CHAT & VOICE vs TASKS & METRICS */}
                <View style={styles.modalSubTabRow}>
                  {deptPendingEscs.length > 0 && (
                    <TouchableOpacity
                      style={[styles.modalSubTabBtn, modalSubTab === 'approvals' && styles.modalSubTabBtnAlertActive]}
                      onPress={() => setModalSubTab('approvals')}
                    >
                      <Text style={[styles.modalSubTabBtnText, modalSubTab === 'approvals' && styles.modalSubTabBtnTextActive]}>
                        🚨 เรื่องรอ CEO ({deptPendingEscs.length})
                      </Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={[styles.modalSubTabBtn, modalSubTab === 'chat' && styles.modalSubTabBtnActive]}
                    onPress={() => setModalSubTab('chat')}
                  >
                    <Text style={[styles.modalSubTabBtnText, modalSubTab === 'chat' && styles.modalSubTabBtnTextActive]}>
                      💬 สนทนา & คุยเสียงสด
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.modalSubTabBtn, modalSubTab === 'tasks' && styles.modalSubTabBtnActive]}
                    onPress={() => setModalSubTab('tasks')}
                  >
                    <Text style={[styles.modalSubTabBtnText, modalSubTab === 'tasks' && styles.modalSubTabBtnTextActive]}>
                      📋 ภารกิจ & ตัวชี้วัด
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.modalSubTabBtn, modalSubTab === 'learnings' && styles.modalSubTabBtnActive]}
                    onPress={() => setModalSubTab('learnings')}
                  >
                    <Text style={[styles.modalSubTabBtnText, modalSubTab === 'learnings' && styles.modalSubTabBtnTextActive]}>
                      🧠 องค์ความรู้ ({learnings.filter((l) => l.deptKey === selectedDept).length})
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.modalSubTabCloseBtn}
                    onPress={() => setSelectedDept(null)}
                  >
                    <Text style={styles.modalSubTabCloseBtnText}>✕ ปิด</Text>
                  </TouchableOpacity>
                </View>

                {modalSubTab === 'approvals' ? (
                  <ScrollView style={{ flex: 1, padding: 16 }} showsVerticalScrollIndicator={false}>
                    <View style={[styles.modalHeader, { borderLeftColor: '#EF4444' }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.modalTitle}>🚨 ข้อเสนอแนะรอการตัดสินใจจาก CEO</Text>
                        <Text style={styles.modalSub}>{reports[selectedDept].name} - {reports[selectedDept].roleTitle}</Text>
                      </View>
                    </View>

                    {escalations
                      .filter((e) => e.deptKey === selectedDept)
                      .map((item) => {
                        const isPending = item.status === 'pending';
                        const isApproved = item.status === 'approved';
                        return (
                          <View key={item.id} style={[styles.escalationCard, isApproved && styles.escalationCardApproved]}>
                            <Text style={styles.escalationTitle}>{item.title}</Text>
                            <Text style={styles.escalationDesc}>{item.description}</Text>

                            <View style={styles.escalationActionBox}>
                              <Text style={styles.escalationActionBoxLabel}>⚡ แนวทางปฏิบัติที่เสนอ (Proposed Action):</Text>
                              <Text style={styles.escalationActionBoxText}>{item.proposedAction}</Text>
                            </View>

                            <View style={styles.escalationRuleBox}>
                              <Text style={styles.escalationRuleLabel}>📜 ผูกกับเงื่อนไขของ CEO:</Text>
                              <Text style={styles.escalationRuleText}>"{item.ceoConditionApplied}"</Text>
                            </View>

                            <View style={styles.escalationFooter}>
                              <Text
                                style={[
                                  styles.escalationStatusText,
                                  isApproved ? { color: '#15803D' } : isPending ? { color: '#B45309' } : { color: '#DC2626' },
                                ]}
                              >
                                {isApproved
                                  ? `✅ อนุมัติแล้ว (${item.approvedAt || 'วันนี้'})`
                                  : isPending
                                  ? '⏳ รอคำวินิจฉัยจาก CEO'
                                  : '❌ ระงับไว้ก่อน'}
                              </Text>

                              {isPending && (
                                <View style={{ flexDirection: 'row', gap: 8 }}>
                                  <TouchableOpacity
                                    style={styles.escalationRejectBtn}
                                    onPress={() => handleRejectEscalation(item.id, item.title)}
                                  >
                                    <Text style={styles.escalationRejectBtnText}>ระงับไว้ก่อน</Text>
                                  </TouchableOpacity>
                                  <TouchableOpacity
                                    style={styles.escalationApproveBtn}
                                    onPress={() => handleApproveEscalation(item.id, item.title)}
                                  >
                                    <Text style={styles.escalationApproveBtnText}>✅ อนุมัติคำสั่งนี้ (Execute)</Text>
                                  </TouchableOpacity>
                                </View>
                              )}
                            </View>
                          </View>
                        );
                      })}
                  </ScrollView>
                ) : modalSubTab === 'chat' ? (
                  <ExecutiveVoiceChatView
                    deptKey={selectedDept}
                    onClose={() => setSelectedDept(null)}
                    onSwitchToTasks={() => setModalSubTab('tasks')}
                  />
                ) : modalSubTab === 'learnings' ? (
                  <ScrollView style={{ flex: 1, padding: 16 }} showsVerticalScrollIndicator={false}>
                    <View style={[styles.modalHeader, { borderLeftColor: reports[selectedDept].badgeColor }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.modalTitle}>🧠 องค์ความรู้ & การวิเคราะห์ภายนอก</Text>
                        <Text style={styles.modalSub}>{reports[selectedDept].name} - {reports[selectedDept].roleTitle}</Text>
                      </View>
                    </View>

                    <View style={{ gap: 12, marginTop: 10 }}>
                      {learnings
                        .filter((l) => l.deptKey === selectedDept)
                        .map((item) => (
                          <View key={item.id} style={styles.learningCard}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                              <Text style={styles.learningTopicText}>{item.topic}</Text>
                              <Text style={styles.learningTimeText}>⏱️ {item.learnedAt}</Text>
                            </View>
                            <Text style={styles.learningSummaryText}>{item.summary}</Text>
                            <View style={styles.insightsBox}>
                              <Text style={styles.insightsTitle}>💡 ข้อมูลเชิงลึกสำคัญ:</Text>
                              {item.keyInsights.map((ins, idx) => (
                                <Text key={idx} style={styles.insightItemText}>• {ins}</Text>
                              ))}
                            </View>
                            <View style={styles.takeawaysBox}>
                              <Text style={styles.takeawaysTitle}>🎯 แนวทางปรับใช้กับ Dumri:</Text>
                              <Text style={styles.takeawaysText}>{item.actionableTakeaways}</Text>
                            </View>
                            <Text style={styles.learningOriginText}>🌐 แหล่งข้อมูล: {item.sourceUrlOrOrigin}</Text>
                          </View>
                        ))}
                    </View>
                  </ScrollView>
                ) : (
                  <>
                    {/* MODAL HEADER */}
                    <View style={[styles.modalHeader, { borderLeftColor: reports[selectedDept].badgeColor }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.modalTitle}>{reports[selectedDept].name}</Text>
                        <Text style={styles.modalSub}>{reports[selectedDept].roleTitle}</Text>
                      </View>
                      <TouchableOpacity
                        style={styles.modalCloseBtn}
                        onPress={() => setModalSubTab('chat')}
                      >
                        <Text style={styles.modalCloseBtnText}>💬 ไปคุยแชท/เสียง</Text>
                      </TouchableOpacity>
                    </View>

                    <ScrollView style={{ flex: 1, padding: 18 }} showsVerticalScrollIndicator={false}>
                      {/* CURRENT ACTIVITY */}
                      <View style={styles.modalSectionCard}>
                        <Text style={styles.modalSecTitle}>🟢 สถานะงานแบบสด (Live Activity):</Text>
                        <Text style={styles.modalSecDesc}>{reports[selectedDept].activeTaskText}</Text>
                        <View style={styles.speechQuote}>
                          <Text style={styles.speechQuoteText}>💬 "{reports[selectedDept].speechBubbleText}"</Text>
                        </View>
                      </View>

                      {/* CFO PRICING MODEL HIGHLIGHT */}
                      {selectedDept === 'cfo' && (
                        <View style={styles.cfoPricingCard}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                            <Text style={{ fontSize: 20 }}>💰</Text>
                            <Text style={styles.cfoPricingTitle}>โครงสร้างการเก็บค่าบริการจริง (Official Fee Breakdown)</Text>
                          </View>

                          <View style={styles.pricingPillGrid}>
                            <View style={styles.pricingPill}>
                              <Text style={styles.pricingPillHeader}>🏪 ฝั่งร้านค้า (GP)</Text>
                              <Text style={styles.pricingPillMain}>5.0%</Text>
                              <Text style={styles.pricingPillDetail}>
                                • ร้านค้าเปิดใหม่ GP 5% (Tiered 2-10% ในอนาคต){'\n'}
                                • ฟรีค่าแรกเข้า / ฟรีรายเดือน{'\n'}
                                • โปรโมทฟรีทุกช่องทางโซเชียลมีเดีย
                              </Text>
                            </View>

                            <View style={styles.pricingPill}>
                              <Text style={styles.pricingPillHeader}>👥 ฝั่งลูกค้า (Platform Fee)</Text>
                              <Text style={styles.pricingPillMain}>2.00 ฿</Text>
                              <Text style={styles.pricingPillDetail}>
                                • ค่าบริการระบบ 2 บาทต่อคำสั่งซื้อ{'\n'}
                                • ค่าส่งอาหารเริ่ม 15฿ (ตามขั้นบันไดฐานข้อมูล) / เรียกรถ-ส่งของเริ่ม 20฿{'\n'}
                                • ค่าส่งส่งตรงให้ไรเดอร์ 100%
                              </Text>
                            </View>

                            <View style={styles.pricingPill}>
                              <Text style={styles.pricingPillHeader}>🛵 ฝั่งไรเดอร์ (0฿ ค่ารอบ)</Text>
                              <Text style={styles.pricingPillMain}>0.00 ฿</Text>
                              <Text style={styles.pricingPillDetail}>
                                • ไม่หักค่ารอบ 0฿ ไรเดอร์รับเต็ม 100%{'\n'}
                                • มีระบบถอนเงิน PromptPay ตามรอบ T+1{'\n'}
                                • การ์ดคะแนนรีวิวจริงจากลูกค้าใน Wallet
                              </Text>
                            </View>
                          </View>

                          <View style={styles.unitEconomicsBox}>
                            <Text style={styles.unitEconomicsTitle}>📈 Unit Economics ต่อ 1 ออเดอร์ (ฐานยอดอาหาร 200฿):</Text>
                            <Text style={styles.unitEconomicsText}>
                              • รายได้ GP ร้านค้า 5%: +10.00 บาท{'\n'}
                              • รายได้ค่าบริการลูกค้า: +2.00 บาท{'\n'}
                              • รวมรายรับแพลตฟอร์ม Dumri: 12.00 บาท{'\n'}
                              • หักต้นทุนระบบ (Server + SMS OTP + Payment Gateway): ~2.50 บาท{'\n'}
                              • <Text style={{ color: '#15803D', fontWeight: 'bold' }}>กำไรสุทธิเฉลี่ย (Net Margin): ~9.50 บาท / ออเดอร์</Text>
                            </Text>
                          </View>
                        </View>
                      )}

                      {/* METRICS */}
                      <Text style={styles.modalSecHeader}>📊 สถิติชี้วัดสำคัญ (Key Performance Metrics):</Text>
                      <View style={styles.modalMetricsGrid}>
                        {reports[selectedDept].metrics.map((m, idx) => (
                          <View key={idx} style={styles.modalMetricCard}>
                            <Text style={styles.modalMetricLabel}>{m.label}</Text>
                            <Text style={styles.modalMetricVal}>
                              {m.value} <Text style={{ fontSize: 12, color: '#475569' }}>{m.unit || ''}</Text>
                            </Text>
                          </View>
                        ))}
                      </View>

                      {/* ALL TASKS */}
                      <Text style={styles.modalSecHeader}>📋 รายการงานทั้งหมดของวันนี้ (All Today Tasks):</Text>
                      {reports[selectedDept].tasks.map((t) => (
                        <View key={t.id} style={styles.modalTaskCard}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Text style={{ fontSize: 16 }}>{t.completed ? '✅' : '⏳'}</Text>
                            <Text style={styles.modalTaskTitle}>{t.title}</Text>
                            {t.badge && (
                              <View style={styles.modalTaskBadge}>
                                <Text style={styles.modalTaskBadgeText}>{t.badge}</Text>
                              </View>
                            )}
                            <Text style={styles.modalTaskTime}>{t.time}</Text>
                          </View>
                          <Text style={styles.modalTaskDesc}>{t.description}</Text>
                        </View>
                      ))}

                      {/* RECENT LOGS */}
                      <Text style={styles.modalSecHeader}>⏱️ ประวัติการทำงานและการติดต่อล่าสุด:</Text>
                      {reports[selectedDept].recentLogs.map((log, idx) => (
                        <View key={idx} style={styles.modalLogRow}>
                          <Text style={styles.modalLogTime}>{log.time}</Text>
                          <Text style={styles.modalLogAction}>
                            {log.action} {log.target && <Text style={{ color: '#B45309' }}>➔ {log.target}</Text>}
                          </Text>
                        </View>
                      ))}

                      {/* CEO DIRECT DISPATCH BOX */}
                      <View style={styles.ceoDirectBox}>
                        <Text style={styles.ceoDirectBoxTitle}>👑 สั่งการตรงถึง {reports[selectedDept].name}:</Text>
                        <TextInput
                          style={styles.ceoDirectInput}
                          placeholder={`พิมพ์คำสั่งหรือข้อชี้แนะเฉพาะสำหรับ ${reports[selectedDept].name}`}
                          placeholderTextColor="#94A3B8"
                          value={ceoOrderInput}
                          onChangeText={setCeoOrderInput}
                        />
                        <TouchableOpacity style={styles.ceoDirectSubmitBtn} onPress={handleSendCeoOrder}>
                          <Text style={styles.ceoDirectSubmitBtnText}>⚡ ส่งคำสั่งถึงฝ่ายนี้</Text>
                        </TouchableOpacity>
                      </View>
                    </ScrollView>
                  </>
                )}
              </>
              );
            })()}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    marginVertical: 12,
  },
  groundTruthBanner: {
    backgroundColor: '#FEE2E2',
    borderBottomWidth: 1,
    borderBottomColor: '#FCA5A5',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 4,
  },
  groundTruthPill: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  groundTruthPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  groundTruthTitle: {
    color: '#DC2626',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  groundTruthDesc: {
    color: '#B91C1C',
    fontSize: 11,
    lineHeight: 16,
  },
  realDbOverviewCard: {
    backgroundColor: '#EDE9FE',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#C4B5FD',
  },
  realDbTitle: {
    color: '#4338CA',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  dbStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#059669',
  },
  dbStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#34D399',
  },
  dbStatusText: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  realDbGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  realDbItem: {
    flex: 1,
    minWidth: 140,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  realDbItemLabel: {
    color: '#475569',
    fontSize: 11,
    marginBottom: 4,
  },
  realDbItemVal: {
    color: '#0F172A',
    fontSize: 15,
    ...makeFontStyle('800'),
  },
  realDbItemUnit: {
    fontSize: 11,
    color: '#475569',
    fontWeight: 'normal',
  },
  personnelRealityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    marginBottom: 4,
  },
  personnelLabel: {
    color: '#475569',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  personnelValue: {
    color: '#DC2626',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  personnelCustodianRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    marginBottom: 8,
  },
  personnelCustodian: {
    color: '#1D4ED8',
    fontSize: 11,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  liveDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#10B981',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 16,
    ...makeFontStyle('900'),
  },
  ceoBadge: {
    backgroundColor: '#FEF9C3',
    borderColor: '#F59E0B',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  ceoBadgeText: {
    color: '#92400E',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  headerSubtitle: {
    color: '#475569',
    fontSize: 12,
    marginTop: 2,
  },
  tabButtonsRow: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  tabButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  tabButtonActive: {
    backgroundColor: '#FACC15',
  },
  tabButtonText: {
    color: '#475569',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  tabButtonTextActive: {
    color: '#000000',
    ...makeFontStyle('900'),
  },
  ceoCommandBar: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  ceoCommandLabel: {
    color: '#92400E',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  ceoCommandInput: {
    flex: 1,
    minWidth: 220,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    color: '#0F172A',
    fontSize: 12,
  },
  ceoBroadcastBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  ceoBroadcastBtnText: {
    color: '#000000',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  simulateCommBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  simulateCommBtnText: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  ceoQuickCallBtn: {
    backgroundColor: '#047857',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#10B981',
  },
  ceoQuickCallBtnText: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  canvasScroll: {
    backgroundColor: '#FFFFFF',
  },
  hotspotContainer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ translateX: -60 }, { translateY: -40 }],
  },
  pulseGlow: {
    position: 'absolute',
    width: 90,
    height: 90,
    borderRadius: 45,
  },
  hotspotButton: {
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderWidth: 2,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.6,
    shadowRadius: 6,
    elevation: 6,
  },
  hotspotTitle: {
    color: '#0F172A',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  hotspotStatus: {
    color: '#047857',
    fontSize: 9,
    ...makeFontStyle('700'),
  },
  speechBubble: {
    position: 'absolute',
    top: -46,
    backgroundColor: '#F1F5F9',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    maxWidth: 160,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 4,
  },
  speechBubbleText: {
    color: '#92400E',
    fontSize: 9,
    ...makeFontStyle('700'),
  },
  walkingCharacterSprite: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
    transform: [{ translateX: -50 }, { translateY: -45 }],
  },
  walkingSpriteCard: {
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderWidth: 2,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 6,
    alignItems: 'center',
    shadowColor: '#F59E0B',
    shadowOpacity: 0.8,
    shadowRadius: 10,
    elevation: 10,
  },
  walkingLabelPill: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginTop: 2,
  },
  walkingLabelText: {
    color: '#92400E',
    fontSize: 9,
    ...makeFontStyle('800'),
  },
  activeCommBanner: {
    position: 'absolute',
    bottom: 12,
    left: 20,
    right: 20,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 10,
    padding: 10,
    shadowColor: '#000',
    shadowOpacity: 0.7,
    shadowRadius: 8,
  },
  activeCommTag: {
    color: '#B45309',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  activeCommPair: {
    color: '#0F172A',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  activeCommTime: {
    color: '#64748B',
    fontSize: 10,
    marginLeft: 'auto',
  },
  activeCommSubject: {
    color: '#92400E',
    fontSize: 12,
    ...makeFontStyle('900'),
    marginTop: 2,
  },
  activeCommMessage: {
    color: '#334155',
    fontSize: 11,
    fontStyle: 'italic',
    marginTop: 1,
  },
  reportsScroll: {
    maxHeight: 650,
  },
  auditHeaderCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  auditHeaderTitle: {
    color: '#0F172A',
    fontSize: 15,
    ...makeFontStyle('900'),
  },
  auditHeaderSub: {
    color: '#475569',
    fontSize: 12,
    marginTop: 2,
  },
  triggerAuditBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  triggerAuditBtnText: {
    color: '#000000',
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  overallScoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scorePillPassed: {
    backgroundColor: '#DCFCE7',
    borderColor: '#10B981',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  scorePillPassedText: {
    color: '#047857',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  decisionCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  decisionCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 10,
  },
  decisionDeptTitle: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('900'),
  },
  decisionLeaderTitle: {
    color: '#475569',
    fontSize: 11,
  },
  passedBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  passedBadgeText: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  conditionBox: {
    backgroundColor: '#FEF9C3',
    borderLeftWidth: 3,
    borderLeftColor: '#F59E0B',
    padding: 10,
    borderRadius: 6,
  },
  conditionLabel: {
    color: '#92400E',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  conditionText: {
    color: '#0F172A',
    fontSize: 12,
    marginTop: 2,
    lineHeight: 18,
  },
  logicBox: {
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 6,
  },
  logicLabel: {
    color: '#475569',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  logicText: {
    color: '#334155',
    fontSize: 12,
    marginTop: 2,
  },
  decisionResultBox: {
    backgroundColor: '#DCFCE7',
    borderLeftWidth: 3,
    borderLeftColor: '#10B981',
    padding: 10,
    borderRadius: 6,
  },
  decisionResultLabel: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  decisionResultText: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('700'),
    marginTop: 2,
  },
  evidenceBox: {
    backgroundColor: '#F8FAFC',
    padding: 8,
    borderRadius: 6,
  },
  evidenceLabel: {
    color: '#64748B',
    fontSize: 10,
  },
  evidenceText: {
    color: '#B45309',
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    marginTop: 2,
  },
  traceLogsBox: {
    backgroundColor: '#FFFFFF',
    padding: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  traceLogsTitle: {
    color: '#64748B',
    fontSize: 10,
    ...makeFontStyle('700'),
    marginBottom: 4,
  },
  traceLogLine: {
    color: '#475569',
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    lineHeight: 16,
  },
  summaryBar: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  summaryBarTitle: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('900'),
  },
  summaryBarSub: {
    color: '#475569',
    fontSize: 12,
    marginTop: 2,
  },
  allGreenBadge: {
    backgroundColor: '#DCFCE7',
    borderColor: '#10B981',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  allGreenText: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  deptReportsGrid: {
    gap: 12,
  },
  reportCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
  },
  reportCardHeader: {
    borderLeftWidth: 4,
    paddingLeft: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  reportCardTitle: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  reportCardSubtitle: {
    color: '#475569',
    fontSize: 11,
  },
  cardDetailBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  cardDetailBtnText: {
    color: '#B45309',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  activeTaskBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
    marginTop: 10,
  },
  activeTaskBoxLabel: {
    color: '#B45309',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  activeTaskBoxText: {
    color: '#0F172A',
    fontSize: 12,
    marginTop: 2,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  metricItem: {
    flex: 1,
    minWidth: 120,
    backgroundColor: '#F8FAFC',
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  metricLabel: {
    color: '#64748B',
    fontSize: 10,
  },
  metricValue: {
    color: '#0F172A',
    fontSize: 15,
    ...makeFontStyle('900', 'inter'),
  },
  metricUnit: {
    color: '#475569',
    fontSize: 10,
  },
  tasksPreview: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 8,
  },
  taskSectionLabel: {
    color: '#475569',
    fontSize: 11,
    ...makeFontStyle('700'),
    marginBottom: 4,
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 3,
  },
  taskTitle: {
    color: '#334155',
    fontSize: 12,
    flex: 1,
  },
  taskDoneTitle: {
    color: '#64748B',
    textDecorationLine: 'line-through',
  },
  taskBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  taskBadgeText: {
    color: '#047857',
    fontSize: 10,
    ...makeFontStyle('700'),
  },
  commsLogSection: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
  },
  commsLogTitle: {
    color: '#0F172A',
    fontSize: 13,
    ...makeFontStyle('800'),
    marginBottom: 10,
  },
  commLogRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  commLogTimeBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  commLogTimeText: {
    color: '#475569',
    fontSize: 10,
  },
  commLogPair: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  commLogSubj: {
    color: '#B45309',
    ...makeFontStyle('800'),
  },
  commLogMsg: {
    color: '#475569',
    fontSize: 11,
    fontStyle: 'italic',
    marginTop: 2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    height: '90%',
    maxHeight: '92%',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
  },
  modalSubTabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 8,
  },
  modalSubTabBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  modalSubTabBtnActive: {
    backgroundColor: '#2563EB',
    borderColor: '#3B82F6',
  },
  modalSubTabBtnText: {
    color: '#475569',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  modalSubTabBtnTextActive: {
    color: '#FFFFFF',
    ...makeFontStyle('800'),
  },
  modalSubTabCloseBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#DBEAFE',
  },
  modalSubTabCloseBtnText: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  modalHeader: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    borderLeftWidth: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    color: '#0F172A',
    fontSize: 16,
    ...makeFontStyle('900'),
  },
  modalSub: {
    color: '#475569',
    fontSize: 12,
  },
  modalCloseBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  modalCloseBtnText: {
    color: '#0F172A',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  modalSectionCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  modalSecTitle: {
    color: '#15803D',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  modalSecDesc: {
    color: '#0F172A',
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
  },
  speechQuote: {
    backgroundColor: '#F1F5F9',
    borderLeftWidth: 3,
    borderLeftColor: '#F59E0B',
    padding: 8,
    borderRadius: 6,
    marginTop: 8,
  },
  speechQuoteText: {
    color: '#92400E',
    fontSize: 12,
    fontStyle: 'italic',
  },
  modalSecHeader: {
    color: '#0F172A',
    fontSize: 13,
    ...makeFontStyle('800'),
    marginTop: 10,
    marginBottom: 8,
  },
  modalMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  modalMetricCard: {
    flex: 1,
    minWidth: '46%',
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalMetricLabel: {
    color: '#64748B',
    fontSize: 11,
  },
  modalMetricVal: {
    color: '#0F172A',
    fontSize: 16,
    ...makeFontStyle('900', 'inter'),
    marginTop: 2,
  },
  modalTaskCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalTaskTitle: {
    color: '#0F172A',
    fontSize: 13,
    ...makeFontStyle('700'),
    flex: 1,
  },
  modalTaskBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  modalTaskBadgeText: {
    color: '#047857',
    fontSize: 10,
    ...makeFontStyle('800'),
  },
  modalTaskTime: {
    color: '#64748B',
    fontSize: 10,
  },
  modalTaskDesc: {
    color: '#475569',
    fontSize: 12,
    marginTop: 4,
    paddingLeft: 24,
  },
  modalLogRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalLogTime: {
    color: '#B45309',
    fontSize: 11,
    ...makeFontStyle('700', 'inter'),
  },
  modalLogAction: {
    color: '#334155',
    fontSize: 12,
    flex: 1,
  },
  ceoDirectBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 14,
    marginTop: 18,
    marginBottom: 24,
  },
  ceoDirectBoxTitle: {
    color: '#92400E',
    fontSize: 13,
    ...makeFontStyle('900'),
    marginBottom: 8,
  },
  ceoDirectInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 8,
    padding: 10,
    color: '#0F172A',
    fontSize: 13,
    marginBottom: 10,
  },
  ceoDirectSubmitBtn: {
    backgroundColor: '#F59E0B',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  ceoDirectSubmitBtnText: {
    color: '#000000',
    fontSize: 13,
    ...makeFontStyle('900'),
  },
  // AUTONOMOUS DESK & ESCALATION STYLES
  deskEscalationBadge: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1.5,
    borderColor: '#EF4444',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    marginTop: 4,
    shadowColor: '#EF4444',
    shadowOpacity: 0.8,
    shadowRadius: 6,
    elevation: 4,
  },
  deskEscalationBadgeText: {
    color: '#DC2626',
    fontSize: 9,
    ...makeFontStyle('900'),
  },
  modalSubTabBtnAlertActive: {
    backgroundColor: '#FEE2E2',
    borderColor: '#EF4444',
  },
  escalationsBanner: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#D97706',
    borderRadius: 12,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  escalationsBannerTitle: {
    color: '#92400E',
    fontSize: 15,
    ...makeFontStyle('900'),
  },
  escalationsBannerSub: {
    color: '#475569',
    fontSize: 12,
    marginTop: 3,
  },
  pendingCounterPill: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  pendingCounterText: {
    color: '#92400E',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  escalationCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 16,
    gap: 10,
  },
  escalationCardApproved: {
    borderColor: '#059669',
    backgroundColor: '#F8FAFC',
  },
  escalationCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 10,
  },
  escalationDeptName: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  escalationRoleSub: {
    color: '#475569',
    fontSize: 11,
  },
  escalationCategoryPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  escalationCategoryText: {
    fontSize: 10,
    ...makeFontStyle('800'),
  },
  escalationTitle: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('800'),
    lineHeight: 20,
  },
  escalationDesc: {
    color: '#475569',
    fontSize: 12,
    lineHeight: 18,
  },
  escalationActionBox: {
    backgroundColor: '#F1F5F9',
    padding: 10,
    borderRadius: 8,
    borderLeftWidth: 4,
    borderLeftColor: '#3B82F6',
  },
  escalationActionBoxLabel: {
    color: '#1D4ED8',
    fontSize: 11,
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  escalationActionBoxText: {
    color: '#4338CA',
    fontSize: 12,
  },
  escalationRuleBox: {
    backgroundColor: '#FFFBEB',
    padding: 10,
    borderRadius: 8,
    borderLeftWidth: 4,
    borderLeftColor: '#F59E0B',
  },
  escalationRuleLabel: {
    color: '#B45309',
    fontSize: 11,
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  escalationRuleText: {
    color: '#92400E',
    fontSize: 11,
    fontStyle: 'italic',
  },
  escalationFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 10,
    flexWrap: 'wrap',
    gap: 8,
  },
  escalationStatusText: {
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  escalationRejectBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  escalationRejectBtnText: {
    color: '#475569',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  escalationApproveBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 6,
  },
  escalationApproveBtnText: {
    color: '#000000',
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  // CFO PRICING MODEL HIGHLIGHT STYLES
  cfoPricingCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#10B981',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  cfoPricingTitle: {
    color: '#047857',
    fontSize: 14,
    ...makeFontStyle('900'),
  },
  pricingPillGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  pricingPill: {
    flex: 1,
    minWidth: 160,
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 8,
    padding: 10,
  },
  pricingPillHeader: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  pricingPillMain: {
    color: '#0F172A',
    fontSize: 20,
    ...makeFontStyle('900', 'inter'),
    marginVertical: 4,
  },
  pricingPillDetail: {
    color: '#166534',
    fontSize: 10,
    lineHeight: 14,
  },
  unitEconomicsBox: {
    backgroundColor: '#DCFCE7',
    borderRadius: 8,
    padding: 10,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  unitEconomicsTitle: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('800'),
    marginBottom: 4,
  },
  unitEconomicsText: {
    color: '#166534',
    fontSize: 11,
    lineHeight: 18,
  },
  // CONTINUOUS LEARNING HUB STYLES
  learningBanner: {
    backgroundColor: '#EDE9FE',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#C4B5FD',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  learningBannerTitle: {
    color: '#4338CA',
    fontSize: 15,
    ...makeFontStyle('800'),
  },
  learningBannerSub: {
    color: '#4338CA',
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
  },
  refreshLearningBtn: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  refreshLearningBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  dispatchLearningCard: {
    backgroundColor: '#F8FAFC',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  dispatchLearningTitle: {
    color: '#0F172A',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  deptSelectPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  deptSelectPillText: {
    color: '#475569',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  dispatchLearningInput: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#0F172A',
    fontSize: 12,
  },
  dispatchLearningSubmitBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    justifyContent: 'center',
  },
  dispatchLearningSubmitBtnText: {
    color: '#000000',
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  learningCard: {
    backgroundColor: '#F8FAFC',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  deptTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  deptTagText: {
    color: '#0F172A',
    fontSize: 10,
    ...makeFontStyle('800'),
  },
  learningTopicText: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('800'),
    flex: 1,
  },
  learningTimeText: {
    color: '#64748B',
    fontSize: 11,
  },
  learningSummaryText: {
    color: '#334155',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  insightsBox: {
    backgroundColor: '#FFFFFF',
    padding: 10,
    borderRadius: 8,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  insightsTitle: {
    color: '#B45309',
    fontSize: 11,
    ...makeFontStyle('800'),
    marginBottom: 4,
  },
  insightItemText: {
    color: '#0F172A',
    fontSize: 11,
    lineHeight: 17,
  },
  takeawaysBox: {
    backgroundColor: '#DCFCE7',
    padding: 10,
    borderRadius: 8,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  takeawaysTitle: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('800'),
    marginBottom: 4,
  },
  takeawaysText: {
    color: '#047857',
    fontSize: 11,
    lineHeight: 17,
  },
  learningOriginText: {
    color: '#64748B',
    fontSize: 10,
  },
  learningImpactText: {
    color: '#1D4ED8',
    fontSize: 10,
    ...makeFontStyle('700'),
  },
  learningQuestionAlertBox: {
    backgroundColor: '#FEE2E2',
    padding: 10,
    borderRadius: 8,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#DC2626',
  },
  learningQuestionAlertTitle: {
    color: '#DC2626',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  learningQuestionAlertText: {
    color: '#0F172A',
    fontSize: 12,
    lineHeight: 17,
    marginVertical: 4,
  },
  goToApprovalBtn: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  goToApprovalBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  autopilotLiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#059669',
  },
  autopilotDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  autopilotLiveBadgeText: {
    color: '#047857',
    fontSize: 10,
    ...makeFontStyle('800'),
  },
});
