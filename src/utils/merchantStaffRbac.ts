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

/** Deterministic lightweight salted PIN hash (works identically across RN & Web) */
export function hashStaffPin(rawPin: string): string {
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

export function verifyStaffPin(rawPin: string, storedHash: string): boolean {
  if (!storedHash) return false;
  return hashStaffPin(rawPin) === storedHash;
}
