import type { DepartmentKey } from '../services/dailyWorkReportService';

export type OfficeCharacterId = 'ceo' | DepartmentKey;
export type OfficeRoomKey = OfficeCharacterId | 'meeting';
export type FacingDirection = 'up' | 'down' | 'left' | 'right';
export type OfficeCommandIntent = 'call_meeting' | 'end_meeting' | 'chat';

export interface OfficePoint {
  x: number; // 0..100 percentage of 16:9 stage width
  y: number; // 0..100 percentage of 16:9 stage height
}

export interface OfficeSeat extends OfficePoint {
  face: FacingDirection;
  seated: boolean;
}

export interface CeoGuestSeat extends OfficeSeat {
  slotIndex: number;
}

export interface OfficeRoomConfig {
  side: 'left' | 'right' | 'center';
  seat: OfficeSeat;
  visit: OfficeSeat;
  door: OfficePoint;
  laneX: number;
  guestSeats?: OfficeSeat[];
}

export interface OfficeCharacterProfile {
  id: OfficeCharacterId;
  name: string;
  short: string;
  role: string;
  room: OfficeCharacterId;
  color: string;
  hair: string;
  hairHi: string;
  outfit: string;
  inner: string;
  tie?: string;
  skin: string;
  isFemale: boolean;
  crown?: boolean;
  glasses?: boolean;
  hoodie?: boolean;
  jacket?: boolean;
  headset?: boolean;
}

export interface OfficeCharacterRuntime {
  id: OfficeCharacterId;
  x: number;
  y: number;
  currentRoom: OfficeRoomKey;
  targetRoom: OfficeRoomKey;
  path: OfficePoint[];
  state: 'working' | 'studying' | 'walking' | 'talking' | 'meeting';
  seated: boolean;
  facing: FacingDirection;
  walkFrame: number;
  arrivalFacing?: FacingDirection;
  arrivalSeated?: boolean;
  arrivalState?: 'working' | 'studying' | 'talking' | 'meeting';
}

/**
 * Exact 2.5D coordinate anchors calibrated to src/assets/dumri-hq-office-25d.jpg (16:9):
 * - Top-Center: Sunlit glass-walled CEO executive office with golden CEO chair + 2 guest visitor chairs
 * - Mid-Center: 6-chair oval walnut conference table (plus CEO at head of table)
 * - Left Wing: CTO (top), COO (mid), CX/RX (bottom)
 * - Right Wing: CFO (top), CMO (mid), LEGAL (bottom)
 */
export const OFFICE_ROOMS: Record<OfficeCharacterId, OfficeRoomConfig> & {
  ceo: OfficeRoomConfig & { guestSeats: OfficeSeat[] };
} = {
  ceo: {
    side: 'center',
    seat: { x: 50.0, y: 32.8, face: 'down', seated: true },
    visit: { x: 42.8, y: 40.5, face: 'up', seated: true },
    door: { x: 50.0, y: 45.2 },
    laneX: 50.0,
    guestSeats: [
      { x: 42.8, y: 40.5, face: 'up', seated: true },
      { x: 57.2, y: 40.5, face: 'up', seated: true },
    ],
  },
  cto: {
    side: 'left',
    seat: { x: 8.6, y: 35.8, face: 'right', seated: true },
    visit: { x: 20.5, y: 36.2, face: 'left', seated: false },
    door: { x: 34.8, y: 37.8 },
    laneX: 40.4,
  },
  coo: {
    side: 'left',
    seat: { x: 8.0, y: 63.8, face: 'right', seated: true },
    visit: { x: 21.5, y: 65.2, face: 'left', seated: false },
    door: { x: 34.8, y: 66.2 },
    laneX: 40.4,
  },
  cx: {
    side: 'left',
    seat: { x: 8.8, y: 89.2, face: 'right', seated: true },
    visit: { x: 20.8, y: 90.2, face: 'left', seated: true },
    door: { x: 35.0, y: 86.2 },
    laneX: 40.4,
  },
  cfo: {
    side: 'right',
    seat: { x: 71.4, y: 34.8, face: 'right', seated: true },
    visit: { x: 82.8, y: 35.5, face: 'left', seated: false },
    door: { x: 65.2, y: 37.8 },
    laneX: 59.6,
  },
  cmo: {
    side: 'right',
    seat: { x: 68.5, y: 63.8, face: 'right', seated: true },
    visit: { x: 81.2, y: 65.0, face: 'left', seated: false },
    door: { x: 65.2, y: 66.2 },
    laneX: 59.6,
  },
  legal: {
    side: 'right',
    seat: { x: 73.2, y: 90.0, face: 'right', seated: true },
    visit: { x: 86.0, y: 90.5, face: 'left', seated: true },
    door: { x: 65.0, y: 86.2 },
    laneX: 59.6,
  },
};

export const MEETING_SEATS: Record<OfficeCharacterId, OfficeSeat> = {
  ceo: { x: 50.0, y: 46.8, face: 'down', seated: false },
  cto: { x: 44.2, y: 52.2, face: 'right', seated: true },
  coo: { x: 43.8, y: 57.5, face: 'right', seated: true },
  cx: { x: 44.0, y: 62.6, face: 'right', seated: true },
  cfo: { x: 55.8, y: 52.2, face: 'left', seated: true },
  cmo: { x: 56.2, y: 57.5, face: 'left', seated: true },
  legal: { x: 56.0, y: 62.6, face: 'left', seated: true },
};

export const OFFICE_CHARACTERS: OfficeCharacterProfile[] = [
  {
    id: 'ceo',
    name: 'ดำริ',
    short: 'CEO',
    role: 'ผู้ก่อตั้ง',
    room: 'ceo',
    color: '#FACC15',
    hair: '#1C1917',
    hairHi: '#44403C',
    outfit: '#0F172A',
    inner: '#FFFFFF',
    tie: '#FACC15',
    skin: '#FDD5B1',
    isFemale: false,
    crown: true,
  },
  {
    id: 'cto',
    name: 'ก้องภพ',
    short: 'CTO',
    role: 'ฝ่ายเทคโนโลยี',
    room: 'cto',
    color: '#60A5FA',
    hair: '#18181B',
    hairHi: '#3F3F46',
    outfit: '#1E293B',
    inner: '#334155',
    tie: '#FACC15',
    skin: '#FAD0A8',
    isFemale: false,
    glasses: true,
    hoodie: true,
  },
  {
    id: 'cfo',
    name: 'พิมพ์ใจ',
    short: 'CFO',
    role: 'ฝ่ายการเงิน',
    room: 'cfo',
    color: '#34D399',
    hair: '#5C3A21',
    hairHi: '#8B5A2B',
    outfit: '#F8FAFC',
    inner: '#10B981',
    tie: '#059669',
    skin: '#FFE0C4',
    isFemale: true,
  },
  {
    id: 'coo',
    name: 'ธีรพงษ์',
    short: 'COO',
    role: 'ฝ่ายปฏิบัติการ',
    room: 'coo',
    color: '#FBBF24',
    hair: '#291D16',
    hairHi: '#573D2E',
    outfit: '#FACC15',
    inner: '#1E293B',
    tie: '#0F172A',
    skin: '#F2C59B',
    isFemale: false,
    jacket: true,
  },
  {
    id: 'cmo',
    name: 'ศศิธร',
    short: 'CMO',
    role: 'ฝ่ายการตลาด',
    room: 'cmo',
    color: '#F472B6',
    hair: '#3B1F14',
    hairHi: '#6B3E26',
    outfit: '#FFFFFF',
    inner: '#FFFFFF',
    tie: '#EF4444',
    skin: '#FFE2C8',
    isFemale: true,
  },
  {
    id: 'cx',
    name: 'วาสนา',
    short: 'CX',
    role: 'ฝ่ายบริการลูกค้า',
    room: 'cx',
    color: '#A78BFA',
    hair: '#3D271D',
    hairHi: '#6D4C3D',
    outfit: '#FFFFFF',
    inner: '#8B5CF6',
    tie: '#7C3AED',
    skin: '#FCD7B6',
    isFemale: true,
    glasses: true,
    headset: true,
  },
  {
    id: 'legal',
    name: 'ทนายกฤษดา',
    short: 'Legal',
    role: 'ฝ่ายกฎหมาย',
    room: 'legal',
    color: '#818CF8',
    hair: '#1E1B18',
    hairHi: '#44403C',
    outfit: '#1E3A5F',
    inner: '#FFFFFF',
    tie: '#DC2626',
    skin: '#F5CB9F',
    isFemale: false,
  },
];

export const OFFICE_CHARACTER_MAP: Record<OfficeCharacterId, OfficeCharacterProfile> =
  OFFICE_CHARACTERS.reduce((acc, item) => {
    acc[item.id] = item;
    return acc;
  }, {} as Record<OfficeCharacterId, OfficeCharacterProfile>);

export function createInitialOfficeRuntime(): Record<OfficeCharacterId, OfficeCharacterRuntime> {
  const out = {} as Record<OfficeCharacterId, OfficeCharacterRuntime>;
  for (const ch of OFFICE_CHARACTERS) {
    const seat = OFFICE_ROOMS[ch.room].seat;
    out[ch.id] = {
      id: ch.id,
      x: seat.x,
      y: seat.y,
      currentRoom: ch.room,
      targetRoom: ch.room,
      path: [],
      state: 'working',
      seated: true,
      facing: seat.face,
      walkFrame: 0,
    };
  }
  return out;
}

export const ALL_EXECUTIVE_ORDER: DepartmentKey[] = ['cto', 'cfo', 'coo', 'cmo', 'cx', 'legal'];

export interface ExecutiveRoutingResult {
  mode: 'single' | 'multi' | 'round_table' | 'remaining';
  targets: DepartmentKey[];
}

export function formatCharacterDisplayName(profile: OfficeCharacterProfile): string {
  const short = (profile.short || '').trim();
  const name = (profile.name || '').trim();
  if (!short) return name;
  if (!name) return short;
  if (name.toLowerCase().startsWith(short.toLowerCase())) return name;
  return `${short} ${name}`;
}

export function detectOfficeCommand(rawText: string): OfficeCommandIntent {
  const t = (rawText || '').trim();
  if (!t) return 'chat';
  if (/เลิกประชุม|แยกย้าย|กลับห้อง/.test(t)) return 'end_meeting';
  if (/เรียกประชุม|เข้าประชุม|ประชุม/.test(t)) return 'call_meeting';
  return 'chat';
}

const EXPLICIT_EXEC_PATTERNS: Array<{ dept: DepartmentKey; regex: RegExp }> = [
  { dept: 'cto', regex: /(?:^|[^a-z])cto(?:[^a-z]|$)|ซีทีโอ|ก้องภพ|ฝ่ายเทคโนโลยี|ฝ่ายเทค/i },
  { dept: 'cfo', regex: /(?:^|[^a-z])cfo(?:[^a-z]|$)|ซีเอฟโอ|พิมพ์ใจ|ฝ่ายการเงิน/i },
  { dept: 'coo', regex: /(?:^|[^a-z])coo(?:[^a-z]|$)|ซีโอโอ|ธีรพงษ์|ฝ่ายปฏิบัติการ/i },
  { dept: 'cmo', regex: /(?:^|[^a-z])cmo(?:[^a-z]|$)|ซีเอ็มโอ|ศศิธร|ฝ่ายการตลาด/i },
  { dept: 'cx', regex: /(?:^|[^a-z])(?:cx|rx)(?:[^a-z]|$)|วาสนา|ฝ่ายบริการลูกค้า|ฝ่ายบริการ/i },
  { dept: 'legal', regex: /(?:^|[^a-z])legal(?:[^a-z]|$)|ทนายกฤษดา|กฤษดา|ทนาย|ฝ่ายกฎหมาย/i },
];

export function extractExplicitExecutives(rawText: string): DepartmentKey[] {
  const t = (rawText || '').trim();
  if (!t) return [];
  const found: Array<{ dept: DepartmentKey; idx: number }> = [];
  for (const item of EXPLICIT_EXEC_PATTERNS) {
    const m = item.regex.exec(t);
    if (m) {
      found.push({ dept: item.dept, idx: m.index });
    }
  }
  found.sort((a, b) => a.idx - b.idx);
  return found.map((f) => f.dept);
}

export function routeExecutiveForMessage(
  rawText: string,
  forcedTarget: 'auto' | DepartmentKey = 'auto'
): DepartmentKey {
  const explicit = extractExplicitExecutives(rawText);
  if (explicit.length > 0) return explicit[0];
  if (forcedTarget !== 'auto') return forcedTarget;
  const t = (rawText || '').toLowerCase();
  if (/กฎหมาย|pdpa|etda|สัญญา|ลบบัญชี|นโยบาย|คดี|ฟ้อง|kyc/.test(t)) return 'legal';
  if (/แอป|gps|นำทาง|store|play|บั๊ก|เซิร์ฟ|ระบบ|otp|โค้ด|เสียง|เทคนิค|supabase/.test(t)) return 'cto';
  if (/เงิน|(?:^|[^a-z])gp(?:[^a-z]|$)|สลิป|ถอน|ต้นทุน|กำไร|พร้อมเพย์|บัญชี|ยอด|ราคา|20|35|งบ/.test(t)) return 'cfo';
  if (/ไรเดอร์|ศรีธาตุ|ท่าคันโท|ส่งของ|คืนร้าน|ขับ|ออเดอร์|กระจายงาน|คิวงาน|หน้างาน|ฝากซื้อ|โซน/.test(t)) return 'coo';
  if (/ตลาด|ร้านค้า|เหรียญ|โปรโมท|ลูกค้าใหม่|แบรนด์|โฆษณา|โบรชัวร์|แคมเปญ/.test(t)) return 'cmo';
  if (/ร้องเรียน|แบน|ปลดแบน|บริการ|รีวิว|แชท|ดูแล|คืนเงิน|เคลม/.test(t)) return 'cx';
  return 'coo';
}

export function resolveExecutiveTargets(
  rawText: string,
  forcedTarget: 'auto' | DepartmentKey = 'auto',
  alreadySpoken: DepartmentKey[] = []
): ExecutiveRoutingResult {
  const t = (rawText || '').trim();
  const lower = t.toLowerCase();

  // 1) Round-table: CEO asks everyone / each executive to report
  if (/แต่ละคน|ทุกคน|ทั้งทีม|ทุกฝ่าย|ทุกแผนก|ทั้ง\s*6|ทีละคน|เรียงคน|ครบทุกคน|รายงานทุก/.test(lower)) {
    return { mode: 'round_table', targets: [...ALL_EXECUTIVE_ORDER] };
  }

  // 2) Remaining unreported executives ("งานของคนอื่นๆละ", "คนอื่นละ", "ฝ่ายอื่นละ")
  if (/คนอื่น|ที่เหลือ|ฝ่ายอื่น|แผนกอื่น|อีก\s*[1-5]\s*คน/.test(lower)) {
    const spokenSet = new Set(alreadySpoken);
    const remaining = ALL_EXECUTIVE_ORDER.filter((d) => !spokenSet.has(d));
    return {
      mode: 'remaining',
      targets: remaining.length > 0 ? remaining : [...ALL_EXECUTIVE_ORDER],
    };
  }

  // 3) Explicit executive names/roles (1 or multiple)
  const explicit = extractExplicitExecutives(t);
  if (explicit.length >= 2) {
    return { mode: 'multi', targets: explicit };
  }
  if (explicit.length === 1) {
    return { mode: 'single', targets: [explicit[0]] };
  }

  // 4) Forced selection or topic keyword auto-routing
  return { mode: 'single', targets: [routeExecutiveForMessage(t, forcedTarget)] };
}

/**
 * Allocates one of the 2 empty black-and-gold guest visitor chairs inside the CEO's glass office.
 * Keeps existing slot if the executive is already seated there, otherwise picks an unoccupied chair.
 */
export function allocateCeoGuestSeat(
  occupiedSlots: Partial<Record<DepartmentKey, number>>,
  execId: DepartmentKey
): CeoGuestSeat {
  const guestSeats = OFFICE_ROOMS.ceo.guestSeats;
  const existing = occupiedSlots[execId];
  if (typeof existing === 'number' && guestSeats[existing]) {
    return { ...guestSeats[existing], slotIndex: existing };
  }

  const used = new Set<number>(
    Object.values(occupiedSlots).filter((v): v is number => typeof v === 'number')
  );
  let chosenIdx = guestSeats.findIndex((_, idx) => !used.has(idx));
  if (chosenIdx === -1) {
    // Prefer left chair (0) for left-wing execs, right chair (1) for right-wing execs
    chosenIdx = OFFICE_ROOMS[execId].side === 'right' ? 1 : 0;
  }
  return { ...guestSeats[chosenIdx], slotIndex: chosenIdx };
}

/**
 * Builds doorway-aware 2.5D atrium corridor waypoints so characters walk cleanly through
 * doors (including entering/exiting the glass-walled CEO room via its front glass doorway)
 * and never cut diagonally across walls or furniture.
 */
export function buildOfficePath(
  currentRoom: OfficeRoomKey,
  currentPos: OfficePoint,
  targetRoom: OfficeRoomKey,
  targetPos: OfficePoint
): OfficePoint[] {
  const pts: OfficePoint[] = [];
  const pushPoint = (p: OfficePoint) => {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(prev.x - p.x, prev.y - p.y) > 0.4) {
      pts.push({ x: p.x, y: p.y });
    }
  };

  if (currentRoom === targetRoom) {
    pushPoint(targetPos);
    return pts;
  }

  const curCfg = currentRoom === 'meeting' ? null : OFFICE_ROOMS[currentRoom];
  const dstCfg = targetRoom === 'meeting' ? null : OFFICE_ROOMS[targetRoom];

  // Step 1: Exit current room through its doorway into the sunlit central atrium aisle
  if (currentRoom === 'ceo') {
    pushPoint(OFFICE_ROOMS.ceo.door);
  } else if (curCfg) {
    pushPoint(curCfg.door);
    pushPoint({ x: curCfg.laneX, y: curCfg.door.y });
  }

  const curLaneX =
    currentRoom === 'meeting'
      ? currentPos.x < 48
        ? 40.4
        : currentPos.x > 52
        ? 59.6
        : 50.0
      : curCfg
      ? curCfg.laneX
      : 50.0;

  const dstLaneX =
    targetRoom === 'meeting'
      ? targetPos.x < 48
        ? 40.4
        : targetPos.x > 52
        ? 59.6
        : 50.0
      : dstCfg
      ? dstCfg.laneX
      : 50.0;

  // Step 2: Cross the sunlit central lobby cleanly above or below the conference table
  if (Math.abs(curLaneX - dstLaneX) > 3.5) {
    const crossY = currentPos.y > 68 && targetPos.y > 68 ? 72.0 : 45.2;
    pushPoint({ x: curLaneX, y: crossY });
    pushPoint({ x: dstLaneX, y: crossY });
  }

  // Step 3: Enter destination doorway (including CEO glass room front door!)
  if (targetRoom === 'ceo') {
    pushPoint({ x: OFFICE_ROOMS.ceo.door.x, y: OFFICE_ROOMS.ceo.door.y });
  } else if (targetRoom === 'meeting') {
    pushPoint({ x: dstLaneX, y: targetPos.y });
  } else if (dstCfg) {
    pushPoint({ x: dstCfg.laneX, y: dstCfg.door.y });
    pushPoint(dstCfg.door);
  }

  pushPoint(targetPos);
  return pts;
}

/**
 * Advances one character along their waypoint path by dtSec (at speedPctPerSec in 0..100 coordinates).
 * Returns true if the character finished arriving on this tick.
 */
export function advanceCharacterStep(
  ch: OfficeCharacterRuntime,
  dtSec: number,
  speedPctPerSec = 24
): boolean {
  if (!ch.path.length) return false;
  const next = ch.path[0];
  const dx = next.x - ch.x;
  const dy = next.y - ch.y;
  const dist = Math.hypot(dx, dy);
  const stepDist = speedPctPerSec * dtSec;

  if (dist <= stepDist + 0.25) {
    ch.x = next.x;
    ch.y = next.y;
    ch.path.shift();
    if (ch.path.length === 0) {
      ch.currentRoom = ch.targetRoom;
      if (ch.arrivalFacing) ch.facing = ch.arrivalFacing;
      if (typeof ch.arrivalSeated === 'boolean') ch.seated = ch.arrivalSeated;
      if (ch.arrivalState) ch.state = ch.arrivalState;
      return true;
    }
    return false;
  }

  ch.x += (dx / dist) * stepDist;
  ch.y += (dy / dist) * stepDist;
  ch.walkFrame += dtSec * 18;
  if (Math.abs(dx) >= Math.abs(dy)) {
    ch.facing = dx >= 0 ? 'right' : 'left';
  } else {
    ch.facing = dy >= 0 ? 'down' : 'up';
  }
  return false;
}

export interface DepartmentRealWorkloadItem {
  hasRealWork: boolean;
  realWorkItems: string[];
  studyCount: number;
  latestStudyTopic?: string;
}

export type DepartmentRealWorkloadMap = Record<DepartmentKey, DepartmentRealWorkloadItem>;

export interface DepartmentRealityDecision {
  deptKey: DepartmentKey;
  mode: 'real_work' | 'idle_studying';
  statusLabel: string;
  activeSummary: string;
  studyCount: number;
  latestStudyTopic?: string;
}

/**
 * Founder Rule #52: 100% reality-driven status per department.
 * Zero fake work — if a department has no real live operational items or active tasks,
 * it MUST enter 'idle_studying' (online benchmark study of major platforms).
 */
export function evaluateDepartmentRealityState(
  workload: Partial<DepartmentRealWorkloadMap>
): Record<DepartmentKey, DepartmentRealityDecision> {
  const out = {} as Record<DepartmentKey, DepartmentRealityDecision>;
  for (const dk of ALL_EXECUTIVE_ORDER) {
    const item = workload[dk];
    const items = Array.isArray(item?.realWorkItems) ? item!.realWorkItems.filter(Boolean) : [];
    const studyCount = Number(item?.studyCount || 0);
    const latestTopic = item?.latestStudyTopic;

    if (item?.hasRealWork && items.length > 0) {
      out[dk] = {
        deptKey: dk,
        mode: 'real_work',
        statusLabel: '⚡ งานจริง',
        activeSummary: items[0],
        studyCount,
        latestStudyTopic: latestTopic,
      };
    } else {
      out[dk] = {
        deptKey: dk,
        mode: 'idle_studying',
        statusLabel: '📚 ว่าง • ศึกษาออนไลน์',
        activeSummary: latestTopic
          ? `ไม่มีงานหน้างาน • ศึกษา: ${latestTopic}`
          : 'ไม่มีงานจริงในระบบ • ศึกษาเจ้าใหญ่ออนไลน์',
        studyCount,
        latestStudyTopic: latestTopic,
      };
    }
  }
  return out;
}

/**
 * Picks the next idle executive (zero active real work) for real online benchmark study,
 * rotating cleanly after lastStudiedDept and NEVER interrupting an executive with real work.
 */
export function selectNextIdleStudyDept(
  workload: Partial<DepartmentRealWorkloadMap>,
  lastStudiedDept?: DepartmentKey | null
): DepartmentKey | null {
  const states = evaluateDepartmentRealityState(workload);
  const startIdx = lastStudiedDept ? (ALL_EXECUTIVE_ORDER.indexOf(lastStudiedDept) + 1) % ALL_EXECUTIVE_ORDER.length : 0;
  for (let offset = 0; offset < ALL_EXECUTIVE_ORDER.length; offset += 1) {
    const dk = ALL_EXECUTIVE_ORDER[(startIdx + offset) % ALL_EXECUTIVE_ORDER.length];
    if (states[dk].mode === 'idle_studying') return dk;
  }
  return null;
}

const HANDOFF_SOURCE_RE = /\[(?:รับต่อจาก|ประสาน)\s*(CTO|CFO|COO|CMO|CX|LEGAL)/i;

/**
 * Only returns a cross-room walk when a real open/queued cross-department handoff record
 * actually exists in Supabase hq_tasks — returns null when idle (zero fake walks).
 */
export function findRealCrossDeptWalk(
  tasks: Array<{ dept_key: DepartmentKey; title: string; status: string }>
): { from: DepartmentKey; to: DepartmentKey; taskTitle: string } | null {
  for (const t of tasks || []) {
    if (t.status !== 'queued' && t.status !== 'in_progress') continue;
    const m = HANDOFF_SOURCE_RE.exec(t.title || '');
    if (!m) continue;
    const from = m[1].toLowerCase() as DepartmentKey;
    const to = t.dept_key;
    if (ALL_EXECUTIVE_ORDER.includes(from) && ALL_EXECUTIVE_ORDER.includes(to) && from !== to) {
      return { from, to, taskTitle: t.title };
    }
  }
  return null;
}
