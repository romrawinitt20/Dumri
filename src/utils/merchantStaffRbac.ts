export type MerchantStaffRolePreset = 'manager' | 'supervisor' | 'staff';
export type MerchantActorRole = 'owner' | MerchantStaffRolePreset;
export type MerchantBranchScope = 'all' | 'selected';
export type MerchantStaffStatus = 'invited' | 'active' | 'suspended';

export type ToggleableMerchantPermissionKey =
  | 'can_manage_orders'
  | 'can_cancel_orders'
  | 'can_toggle_open_hours'
  | 'can_toggle_menu_stock'
  | 'can_edit_menu_catalog'
  | 'can_view_reply_reviews'
  | 'can_view_insights'
  | 'can_manage_staff';

export type OwnerOnlyMerchantPermissionKey =
  | 'access_wallet_withdraw'
  | 'edit_bank_account'
  | 'delete_store'
  | 'manage_owner';

export type MerchantPermissionKey =
  | ToggleableMerchantPermissionKey
  | OwnerOnlyMerchantPermissionKey;

export type MerchantStaffPermissions = Record<MerchantPermissionKey, boolean>;

export type MerchantBranch = {
  id: number;
  owner_merchant_id: number;
  branch_name: string;
  branch_code?: string | null;
  address_text?: string | null;
  phone?: string | null;
  is_primary: boolean;
  is_open: boolean;
  prep_time_min: number;
  auto_accept_orders: boolean;
  status: 'active' | 'pending_approval' | 'closed';
  created_at?: string;
};

export type MerchantStaffMember = {
  id: number;
  owner_merchant_id: number;
  staff_name: string;
  staff_phone: string;
  staff_email?: string | null;
  pin_hash: string;
  role_preset: MerchantStaffRolePreset;
  branch_scope: MerchantBranchScope;
  allowed_branch_ids: number[];
  permissions: MerchantStaffPermissions;
  status: MerchantStaffStatus;
  created_by_name?: string | null;
  created_at?: string;
};

export type MerchantActiveSession = {
  ownerMerchantId: number;
  mode: 'owner' | 'staff';
  staffId: number | null;
  actorName: string;
  role: MerchantActorRole;
  branchScope: MerchantBranchScope;
  allowedBranchIds: number[];
  activeBranchId: number | null;
  activeBranchName: string;
  permissions: MerchantStaffPermissions;
};

export const OWNER_ONLY_PERMISSIONS: OwnerOnlyMerchantPermissionKey[] = [
  'access_wallet_withdraw',
  'edit_bank_account',
  'delete_store',
  'manage_owner',
];

export const MERCHANT_PERMISSION_CATALOG: Array<{
  key: ToggleableMerchantPermissionKey;
  label: string;
  description: string;
}> = [
  {
    key: 'can_manage_orders',
    label: 'รับออเดอร์ / เตรียมเสร็จ / พิมพ์ใบเสร็จ',
    description: 'กดรับคำสั่งซื้อ กดเตรียมอาหารเสร็จ และพิมพ์บิลเครื่องปริ้นความร้อน',
  },
  {
    key: 'can_cancel_orders',
    label: 'ยกเลิก / ปฏิเสธคำสั่งซื้อ',
    description: 'สามารถกดยกเลิกหรือปฏิเสธออเดอร์พร้อมระบุเหตุผล',
  },
  {
    key: 'can_toggle_open_hours',
    label: 'เปิด-ปิดร้านชั่วคราว & เวลาทำการ',
    description: 'สลับสถานะเปิด-ปิดร้านหน้าร้านและปรับเวลาเปิด-ปิดประจำวัน',
  },
  {
    key: 'can_toggle_menu_stock',
    label: 'เปิด-ปิดเมนู & ปรับจำนวนสต็อก',
    description: 'เปิด/ปิดรายการอาหารที่หมด และกด + / − ปรับจำนวนสต็อกคงเหลือ',
  },
  {
    key: 'can_edit_menu_catalog',
    label: 'เพิ่ม / แก้ราคา / ลบเมนู และตัวเลือกเสริม',
    description: 'สร้างเมนูใหม่ แก้ไขราคาขาย จัดหมวดหมู่ และตั้งกลุ่มตัวเลือกเสริม',
  },
  {
    key: 'can_view_reply_reviews',
    label: 'ดูและตอบกลับคะแนนรีวิวลูกค้า',
    description: 'อ่านรีวิวร้านค้าและส่งข้อความตอบกลับลูกค้า',
  },
  {
    key: 'can_view_insights',
    label: 'ดูยอดขายวันนี้ & ข้อมูลเชิงลึก',
    description: 'ดูสรุปยอดขายวันนี้ จำนวนออเดอร์ และรายงานเมนูขายดี',
  },
  {
    key: 'can_manage_staff',
    label: 'จัดการพนักงาน (เฉพาะตำแหน่งต่ำกว่าตน)',
    description: 'เพิ่ม แก้ไข หรือระงับสิทธิ์พนักงานที่ตำแหน่งต่ำกว่า (ไม่สามารถแตะเจ้าของร้านได้)',
  },
];

export const MERCHANT_ROLE_LABELS: Record<
  MerchantActorRole,
  { title: string; subtitle: string; badgeBg: string; badgeText: string }
> = {
  owner: {
    title: 'เจ้าของร้าน',
    subtitle: 'สิทธิ์สูงสุดเต็มรูปแบบ รวมกระเป๋าเงิน ถอนเงิน แก้บัญชี และจัดการทุกสาขา',
    badgeBg: '#FEF9C3',
    badgeText: '#854D0E',
  },
  manager: {
    title: 'ผู้จัดการ',
    subtitle: 'ดูแลภาพรวมหน้าร้าน เมนู สต็อก รีวิว ข้อมูลเชิงลึก และพนักงานระดับรองลงไป',
    badgeBg: '#DBEAFE',
    badgeText: '#1E40AF',
  },
  supervisor: {
    title: 'หัวหน้าพนักงาน',
    subtitle: 'รับ/ยกเลิกออเดอร์ เปิด-ปิดร้าน ปรับสต็อก และตอบรีวิวลูกค้า (ไม่เห็นยอดขายรวม)',
    badgeBg: '#ECFDF5',
    badgeText: '#065F46',
  },
  staff: {
    title: 'พนักงานทั่วไป',
    subtitle: 'รับออเดอร์ เตรียมอาหาร พิมพ์ใบเสร็จ และเปิด-ปิดสต็อกเมนูหน้าร้านเท่านั้น',
    badgeBg: '#F1F5F9',
    badgeText: '#334155',
  },
};

const ROLE_HIERARCHY_RANK: Record<MerchantActorRole, number> = {
  owner: 4,
  manager: 3,
  supervisor: 2,
  staff: 1,
};

export function getDefaultPermissionsForRole(
  role: MerchantActorRole
): MerchantStaffPermissions {
  if (role === 'owner') {
    return {
      can_manage_orders: true,
      can_cancel_orders: true,
      can_toggle_open_hours: true,
      can_toggle_menu_stock: true,
      can_edit_menu_catalog: true,
      can_view_reply_reviews: true,
      can_view_insights: true,
      can_manage_staff: true,
      access_wallet_withdraw: true,
      edit_bank_account: true,
      delete_store: true,
      manage_owner: true,
    };
  }
  if (role === 'manager') {
    return {
      can_manage_orders: true,
      can_cancel_orders: true,
      can_toggle_open_hours: true,
      can_toggle_menu_stock: true,
      can_edit_menu_catalog: true,
      can_view_reply_reviews: true,
      can_view_insights: true,
      can_manage_staff: true,
      access_wallet_withdraw: false,
      edit_bank_account: false,
      delete_store: false,
      manage_owner: false,
    };
  }
  if (role === 'supervisor') {
    return {
      can_manage_orders: true,
      can_cancel_orders: true,
      can_toggle_open_hours: true,
      can_toggle_menu_stock: true,
      can_edit_menu_catalog: false,
      can_view_reply_reviews: true,
      can_view_insights: false,
      can_manage_staff: false,
      access_wallet_withdraw: false,
      edit_bank_account: false,
      delete_store: false,
      manage_owner: false,
    };
  }
  return {
    can_manage_orders: true,
    can_cancel_orders: false,
    can_toggle_open_hours: false,
    can_toggle_menu_stock: true,
    can_edit_menu_catalog: false,
    can_view_reply_reviews: false,
    can_view_insights: false,
    can_manage_staff: false,
    access_wallet_withdraw: false,
    edit_bank_account: false,
    delete_store: false,
    manage_owner: false,
  };
}

/**
 * Merges role preset with optional owner overrides while PERMANENTLY stripping
 * all owner-only capabilities for any non-owner staff account.
 */
export function sanitizeStaffPermissions(
  role: MerchantStaffRolePreset,
  overrides?: Partial<Record<string, boolean>> | null
): MerchantStaffPermissions {
  const base = getDefaultPermissionsForRole(role);
  const merged: MerchantStaffPermissions = { ...base };
  if (overrides && typeof overrides === 'object') {
    for (const item of MERCHANT_PERMISSION_CATALOG) {
      if (typeof overrides[item.key] === 'boolean') {
        merged[item.key] = Boolean(overrides[item.key]);
      }
    }
  }
  // Unbypassable security invariant: staff can NEVER hold owner-only powers
  for (const locked of OWNER_ONLY_PERMISSIONS) {
    merged[locked] = false;
  }
  return merged;
}

export function createOwnerSession(
  ownerMerchantId: number,
  ownerName: string,
  activeBranchId: number | null,
  activeBranchName: string
): MerchantActiveSession {
  return {
    ownerMerchantId,
    mode: 'owner',
    staffId: null,
    actorName: ownerName || 'เจ้าของร้าน',
    role: 'owner',
    branchScope: 'all',
    allowedBranchIds: [],
    activeBranchId,
    activeBranchName: activeBranchName || 'สาขาหลัก',
    permissions: getDefaultPermissionsForRole('owner'),
  };
}

export function createStaffSession(
  staff: MerchantStaffMember,
  activeBranchId: number | null,
  activeBranchName: string
): MerchantActiveSession {
  const safePerms = sanitizeStaffPermissions(staff.role_preset, staff.permissions);
  return {
    ownerMerchantId: staff.owner_merchant_id,
    mode: 'staff',
    staffId: staff.id,
    actorName: staff.staff_name,
    role: staff.role_preset,
    branchScope: staff.branch_scope,
    allowedBranchIds: Array.isArray(staff.allowed_branch_ids) ? staff.allowed_branch_ids : [],
    activeBranchId,
    activeBranchName: activeBranchName || 'สาขาหลัก',
    permissions: safePerms,
  };
}

export function createLockedStaffSession(
  ownerMerchantId: number,
  actorName = 'เซสชันพนักงานถูกล็อก',
  activeBranchId: number | null = null,
  activeBranchName = 'สาขาหลัก'
): MerchantActiveSession {
  return {
    ownerMerchantId,
    mode: 'staff',
    staffId: null,
    actorName,
    role: 'staff',
    branchScope: 'selected',
    allowedBranchIds: [],
    activeBranchId,
    activeBranchName,
    permissions: {
      can_manage_orders: false,
      can_cancel_orders: false,
      can_toggle_open_hours: false,
      can_toggle_menu_stock: false,
      can_edit_menu_catalog: false,
      can_view_reply_reviews: false,
      can_view_insights: false,
      can_manage_staff: false,
      access_wallet_withdraw: false,
      edit_bank_account: false,
      delete_store: false,
      manage_owner: false,
    },
  };
}

export function hasMerchantPermission(
  session: MerchantActiveSession | null | undefined,
  permission: MerchantPermissionKey
): boolean {
  if (!session) return false; // Fail closed before hydration or when session is absent
  if (session.mode === 'owner' || session.role === 'owner') return true;
  if ((OWNER_ONLY_PERMISSIONS as string[]).includes(permission)) return false;
  return Boolean(session.permissions?.[permission]);
}

export function canAccessBranch(
  session: MerchantActiveSession | null | undefined,
  branchId: number
): boolean {
  if (!session) return false;
  if (session.mode === 'owner' || session.branchScope === 'all') return true;
  return session.allowedBranchIds.includes(Number(branchId));
}

export function canManageTargetStaff(
  actorRole: MerchantActorRole,
  targetRole: MerchantActorRole
): boolean {
  if (actorRole === 'owner') return targetRole !== 'owner';
  if (actorRole === 'manager') {
    return ROLE_HIERARCHY_RANK[actorRole] > ROLE_HIERARCHY_RANK[targetRole];
  }
  return false;
}

/** Pure-JS FIPS 180-4 SHA-256 (synchronous, zero native deps; works identically on RN/Hermes/Web/Node) */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256HexSync(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  bytes.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < bytes.length; i += 64) {
    for (let j = 0; j < 16; j++) {
      w[j] = ((bytes[i + j * 4] << 24) | (bytes[i + j * 4 + 1] << 16) | (bytes[i + j * 4 + 2] << 8) | bytes[i + j * 4 + 3]) >>> 0;
    }
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[j] + w[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

function legacyHashStaffPinV1(rawPin: string): string {
  const clean = String(rawPin || '').replace(/\D/g, '').slice(0, 6);
  const salted = `dumri_staff_pin_v1::${clean}::${clean.length * 37}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < salted.length; i++) {
    const ch = salted.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i * 17);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `pinv1_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}

function generateSaltHex(): string {
  const partA = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  const partB = (Date.now() ^ Math.floor(Math.random() * 0xffffffff) >>> 0).toString(16).padStart(8, '0');
  return `${partA}${partB}`.slice(0, 16);
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const PIN_KDF_ROUNDS = 512;

/** Salted iterated SHA-256 PIN hash (`v2:<salt>:<hex>`) */
export function hashStaffPin(rawPin: string, explicitSalt?: string): string {
  const clean = String(rawPin || '').replace(/\D/g, '').slice(0, 6);
  const salt = (explicitSalt || generateSaltHex()).replace(/[^a-f0-9]/gi, '').slice(0, 32) || generateSaltHex();
  let digest = sha256HexSync(`dumri_staff_pin_v2::${salt}::${clean}`);
  for (let i = 1; i < PIN_KDF_ROUNDS; i++) {
    digest = sha256HexSync(`${digest}::${salt}::${i}`);
  }
  return `v2:${salt}:${digest}`;
}

export function isLegacyStaffPinHash(storedHash: string): boolean {
  return Boolean(storedHash) && storedHash.startsWith('pinv1_');
}

export function verifyStaffPin(rawPin: string, storedHash: string): boolean {
  if (!storedHash) return false;
  if (storedHash.startsWith('v2:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return false;
    const expected = hashStaffPin(rawPin, parts[1]);
    return constantTimeHexEqual(expected, storedHash);
  }
  if (storedHash.startsWith('pinv1_')) {
    return constantTimeHexEqual(legacyHashStaffPinV1(rawPin), storedHash);
  }
  return false;
}
