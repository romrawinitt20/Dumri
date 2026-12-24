import { getAppNameForRole } from '../config/appVariant';
import type { AppRole } from '../types/database.types';

function normalizeRoleToken(token?: string | null): AppRole | null {
  const clean = String(token || '')
    .trim()
    .toLowerCase()
    .replace(/["'().,]/g, '');
  if (!clean) return null;
  if (clean === 'customer' || clean === 'ลูกค้า' || clean === 'บัญชีลูกค้า') {
    return 'customer';
  }
  if (clean === 'merchant' || clean === 'ร้านค้า' || clean === 'ร้านอาหาร' || clean === 'บัญชีร้านค้า') {
    return 'merchant';
  }
  if (clean === 'rider' || clean === 'ไรเดอร์' || clean === 'ไรเดอร์ส่งอาหาร' || clean === 'บัญชีไรเดอร์') {
    return 'rider';
  }
  if (
    clean === 'admin' ||
    clean === 'แอดมิน' ||
    clean === 'ผู้ดูแลระบบ' ||
    clean === 'บัญชีผู้ดูแลระบบ'
  ) {
    return 'admin';
  }
  return null;
}

/**
 * Returns formal Grab / LINE MAN style Thai account-type wording
 * without using the robotic word "บทบาท".
 */
export function getAccountTypeLabel(role?: AppRole | string | null): string {
  const normalized = normalizeRoleToken(role);
  switch (normalized) {
    case 'customer':
      return 'บัญชีลูกค้า';
    case 'merchant':
      return 'บัญชีร้านค้า';
    case 'rider':
      return 'บัญชีไรเดอร์';
    case 'admin':
      return 'บัญชีผู้ดูแลระบบ';
    default:
      return 'บัญชีผู้ใช้';
  }
}

/**
 * Returns short Thai label for an account type.
 */
export function getAccountShortLabel(role?: AppRole | string | null): string {
  const normalized = normalizeRoleToken(role);
  switch (normalized) {
    case 'customer':
      return 'ลูกค้า';
    case 'merchant':
      return 'ร้านค้า';
    case 'rider':
      return 'ไรเดอร์';
    case 'admin':
      return 'ผู้ดูแลระบบ';
    default:
      return 'ผู้ใช้';
  }
}

export interface FormatAuthErrorOptions {
  expectedRole?: AppRole | string | null;
  isSingleRoleApp?: boolean;
  availableRoles?: string[] | null;
  roleMismatch?: boolean;
}

/**
 * Normalizes auth RPC, Edge Function, and registration error messages
 * into natural Grab / LINE MAN Thai copy, eliminating "บทบาท" and preventing
 * admin account enumeration on public login screens.
 */
export function formatAuthErrorMessage(
  rawMessage?: string | null,
  options?: FormatAuthErrorOptions
): string {
  const msg = String(rawMessage || '').trim();
  const fallbackDefault = 'อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง';
  if (!msg && !options?.roleMismatch) return fallbackDefault;

  const expectedNormalized = normalizeRoleToken(options?.expectedRole);

  // Case 0: Apple Sign-In inside Expo Go on iPhone (id_token audience is host.exp.Exponent)
  if (/unacceptable audience in id_token/i.test(msg) && /host\.exp\.exponent/i.test(msg)) {
    return (
      'ขณะนี้คุณกำลังทดสอบ Apple ID ผ่านแอป Expo Go (รหัส host.exp.Exponent)\n\n' +
      'วิธีเปิดให้เทสใน Expo Go ได้ทันที:\n' +
      'ไปที่ Supabase Dashboard → Authentication → Providers → Apple → ช่อง Client IDs แล้วเพิ่ม ,host.exp.Exponent ต่อท้ายเป็น:\n' +
      'com.dumri.app,com.dumri.rider,com.dumri.merchant,host.exp.Exponent\n' +
      'จากนั้นกด Save แล้วกลับมาแตะปุ่ม Apple อีกครั้งได้เลยครับ (เมื่อบิลด์ไฟล์ .ipa จริงค่อยลบ ,host.exp.Exponent ออก)'
    );
  }

  // Case A: Account mismatch across roles (e.g. legacy fn_auth_login_v3 or role_mismatch flag)
  const legacyMismatchMatch = msg.match(
    /ไม่พบบัญชี(?:บทบาท)?\s*["']?([^"'\s()]+)["']?/
  );
  if (options?.roleMismatch || legacyMismatchMatch) {
    const targetRole =
      expectedNormalized || normalizeRoleToken(legacyMismatchMatch?.[1]) || 'customer';

    if (targetRole === 'admin') {
      return 'ไม่พบบัญชีผู้ดูแลระบบสำหรับข้อมูลนี้ กรุณาตรวจสอบอีเมลหรือเบอร์โทรศัพท์อีกครั้ง';
    }

    const collectedRoles: AppRole[] = [];
    if (Array.isArray(options?.availableRoles)) {
      for (const r of options.availableRoles) {
        const parsed = normalizeRoleToken(r);
        if (parsed) collectedRoles.push(parsed);
      }
    }

    const existingListMatch =
      msg.match(/บัญชีนี้มีบทบาท:\s*([^)]+)\)/) ||
      msg.match(/ข้อมูลนี้ใช้งานอยู่ใน\s*([^)]+)\)/);
    if (existingListMatch?.[1]) {
      for (const part of existingListMatch[1].split(',')) {
        const parsed = normalizeRoleToken(part);
        if (parsed) collectedRoles.push(parsed);
      }
    }

    // Security guard: never expose admin account existence in public mismatch hints
    const visibleOtherRoles = Array.from(new Set(collectedRoles)).filter(
      (r) => r !== 'admin' && r !== targetRole
    );
    const otherAppLabels = visibleOtherRoles.map((r) => getAppNameForRole(r)).filter(Boolean);
    const otherHint =
      otherAppLabels.length > 0 ? ` (ข้อมูลนี้ใช้งานอยู่ใน ${otherAppLabels.join(', ')})` : '';

    const accountLabel = getAccountTypeLabel(targetRole);
    if (options?.isSingleRoleApp === false) {
      return `ไม่พบ${accountLabel}สำหรับข้อมูลนี้${otherHint} กรุณาเลือกประเภทบัญชีด้านบนให้ตรง หรือกด "สมัครสมาชิกใหม่" เพื่อเปิด${accountLabel}ด้วยเบอร์เดิมได้ทันที`;
    }

    if (targetRole === 'rider') {
      return `ไม่พบบัญชีไรเดอร์สำหรับข้อมูลนี้${otherHint} กรุณาตรวจสอบข้อมูล หรือกด "สมัครสมาชิกใหม่" เพื่อสมัครไรเดอร์ด้วยเบอร์เดิมได้ทันที`;
    }
    if (targetRole === 'merchant') {
      return `ไม่พบบัญชีร้านค้าสำหรับข้อมูลนี้${otherHint} กรุณาตรวจสอบข้อมูล หรือกด "สมัครสมาชิกใหม่" เพื่อเปิดบัญชีร้านค้าด้วยเบอร์เดิมได้ทันที`;
    }
    return `ไม่พบบัญชีลูกค้าสำหรับข้อมูลนี้${otherHint} กรุณาตรวจสอบข้อมูล หรือกด "สมัครสมาชิกใหม่" เพื่อเปิดบัญชีลูกค้าด้วยเบอร์เดิมได้ทันที`;
  }

  // Case B: OAuth cross-role mismatch
  const oauthMismatchMatch = msg.match(/บัญชี\s*Google\s*นี้ผูกกับบทบาท\s*([^\s]+)\s*อยู่แล้ว/);
  if (oauthMismatchMatch?.[1]) {
    const matchedRole = normalizeRoleToken(oauthMismatchMatch[1]) || 'customer';
    const appName = getAppNameForRole(matchedRole);
    return `บัญชี Google นี้ผูกกับแอป ${appName} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${appName}`;
  }

  // Case C: Duplicate phone within same account type
  if (
    msg.includes('หมายเลขโทรศัพท์นี้ลงทะเบียนในบทบาทนี้แล้ว') ||
    msg.includes('เบอร์โทรศัพท์นี้ถูกใช้งานในบัญชีบทบาทนี้แล้ว') ||
    msg.includes('หมายเลขโทรศัพท์นี้มีบัญชีประเภทนี้อยู่แล้ว')
  ) {
    if (expectedNormalized) {
      return `หมายเลขโทรศัพท์นี้มี${getAccountTypeLabel(expectedNormalized)}อยู่แล้ว กรุณาเข้าสู่ระบบ`;
    }
    return 'หมายเลขโทรศัพท์นี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบ หรือใช้เบอร์อื่น';
  }

  // Case D: Duplicate email within same account type
  if (
    msg.includes('อีเมลนี้ลงทะเบียนในบทบาทนี้แล้ว') ||
    msg.includes('อีเมลนี้ถูกใช้งานในบัญชีบทบาทนี้แล้ว') ||
    msg.includes('อีเมลนี้มีบัญชีประเภทนี้อยู่แล้ว')
  ) {
    if (expectedNormalized) {
      return `อีเมลนี้มี${getAccountTypeLabel(expectedNormalized)}อยู่แล้ว กรุณาเข้าสู่ระบบ`;
    }
    return 'อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบ หรือใช้อีเมลอื่น';
  }

  // Case E: Partner link / invalid role / withdrawal legacy errors
  if (msg.includes('บทบาทผู้ใช้ไม่ถูกต้อง')) {
    return 'ประเภทบัญชีไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง';
  }
  if (msg.includes('อนุญาตเฉพาะการสมัครบทบาทร้านค้า')) {
    return 'อนุญาตเฉพาะการสมัครบัญชีร้านค้า หรือบัญชีไรเดอร์เท่านั้น';
  }
  if (msg.includes('บัญชีผู้ดูแลระบบแยกอิสระจากพาร์ทเนอร์')) {
    return 'บัญชีผู้ดูแลระบบไม่สามารถใช้สมัครพาร์ทเนอร์ร่วมกันได้ กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีพาร์ทเนอร์แยกต่างหาก';
  }
  if (msg.includes('บัญชีที่ล็อกอินอยู่เป็นคนละบทบาท')) {
    return 'บัญชีที่เข้าสู่ระบบอยู่เป็นบัญชีประเภทอื่น กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีใหม่';
  }
  if (msg.includes('บทบาทบัญชีไม่ตรงกับประเภทคำขอถอนเงิน')) {
    return 'ประเภทบัญชีไม่ตรงกับรายการขอถอนเงิน';
  }

  // Case F: Safety net replacing any stray literal occurrence
  if (msg.includes('บทบาท')) {
    return msg.replace(/บทบาท/g, 'ประเภทบัญชี');
  }

  return msg;
}
