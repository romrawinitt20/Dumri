import type { AdminSubRole } from '../types/database.types';

export const ALLOWED_INVESTOR_PATHNAMES = [
  '/(admin)/investor',
  '/(admin)/investor-daily',
  '/(admin)/investor-summary',
  '/investor',
  '/investor-daily',
  '/investor-summary',
] as const;

/**
 * Parse admin sub-role fail-closed: unknown or missing sub_role NEVER escalates
 * or falls back to an operational role such as 'verifier'.
 */
export function parseAdminSubRoleFailClosed(
  input: { admin_level?: unknown; sub_role?: unknown } | null | undefined
): AdminSubRole | null {
  if (!input || typeof input !== 'object') {
    return null;
  }

  const level = typeof input.admin_level === 'string' ? input.admin_level.trim().toLowerCase() : '';
  const raw = typeof input.sub_role === 'string' ? input.sub_role.trim().toLowerCase() : '';

  if (level === 'owner' || raw === 'super_admin') {
    return 'super_admin';
  }
  if (raw === 'investor' || raw === 'verifier' || raw === 'support') {
    return raw;
  }
  return null;
}

/**
 * Strict allowlist check for Read-Only Investor routes.
 * Avoids loose suffix matching so operational routes can never match.
 */
export function isAllowedInvestorPathname(
  pathname: string | null | undefined,
  adminAccess?: { permissions?: Record<string, any> | null } | null
): boolean {
  if (typeof pathname !== 'string') {
    return false;
  }
  const withoutQuery = pathname.split('?')[0].trim();
  if (!withoutQuery) {
    return false;
  }
  const normalized = withoutQuery.replace(/\/+$/, '');
  if (!normalized) {
    return false;
  }
  if ((ALLOWED_INVESTOR_PATHNAMES as readonly string[]).includes(normalized)) {
    return true;
  }
  if (normalized === '/(admin)/app-usage' || normalized === '/app-usage') {
    return !adminAccess || adminAccess.permissions?.['usage.read'] !== false;
  }
  if (normalized === '/(admin)/verify' || normalized === '/verify') {
    return adminAccess?.permissions?.['users.verify'] === true;
  }
  if (normalized === '/(admin)/complaints' || normalized === '/complaints') {
    return adminAccess?.permissions?.['complaints.manage'] === true;
  }
  return false;
}

/**
 * Resolve the landing route inside DUMRI BACK strictly by verified admin sub-role.
 */
export function getDefaultAdminRoute(
  adminAccess: { sub_role?: string | null } | null | undefined
): '/(admin)/investor' | '/(admin)' {
  return adminAccess?.sub_role === 'investor' ? '/(admin)/investor' : '/(admin)';
}
