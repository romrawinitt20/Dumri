import type { AdminSubRole } from '../types/database.types';

export const ALLOWED_INVESTOR_PATHNAMES = [
  '/(admin)/investor',
  '/(admin)/investor-daily',
  '/(admin)/investor-summary',
  '/(admin)/policy-guide',
  '/investor',
  '/investor-daily',
  '/investor-summary',
  '/policy-guide',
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
  if (
    raw === 'area_supervisor' ||
    raw === 'investor' ||
    raw === 'verifier' ||
    raw === 'support'
  ) {
    return raw;
  }
  return null;
}

export const KNOWN_ADMIN_ROUTE_PATHNAMES: ReadonlySet<string> = new Set([
  '/(admin)',
  '/(admin)/index',
  '/(admin)/admins',
  '/(admin)/app-usage',
  '/(admin)/community-sos',
  '/(admin)/complaints',
  '/(admin)/compliance',
  '/(admin)/investor',
  '/(admin)/investor-daily',
  '/(admin)/investor-summary',
  '/(admin)/investors-manage',
  '/(admin)/ledger',
  '/(admin)/policy-guide',
  '/(admin)/settings',
  '/(admin)/verify',
  '/admins',
  '/app-usage',
  '/community-sos',
  '/complaints',
  '/compliance',
  '/investor',
  '/investor-daily',
  '/investor-summary',
  '/investors-manage',
  '/ledger',
  '/policy-guide',
  '/settings',
  '/verify',
]);

function normalizeAdminPathname(pathname: string | null | undefined): string {
  if (typeof pathname !== 'string') return '';
  const withoutQuery = pathname.split('?')[0].trim();
  if (!withoutQuery) return '';
  const normalized = withoutQuery.replace(/\/+$/, '');
  return normalized || '/';
}

export function isKnownAdminRoutePathname(pathname: string | null | undefined): boolean {
  const normalized = normalizeAdminPathname(pathname);
  if (!normalized || normalized === '/(admin)/hq' || normalized === '/hq') {
    return false;
  }
  return KNOWN_ADMIN_ROUTE_PATHNAMES.has(normalized);
}

/**
 * Strict allowlist check for Read-Only Investor routes.
 * Avoids loose suffix matching so operational routes can never match.
 */
export function isAllowedInvestorPathname(
  pathname: string | null | undefined,
  adminAccess?: { permissions?: Record<string, any> | null } | null
): boolean {
  const normalized = normalizeAdminPathname(pathname);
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
 * Strict least-privilege route allowlist for EVERY admin role inside DUMRI BACK.
 * Only Super Admin (`owner`) can access the full control center (`/(admin)` / `index`),
 * ledger, settings, compliance, community-sos, or investors-manage.
 */
export function isAllowedAdminPathname(
  pathname: string | null | undefined,
  adminAccess?: {
    sub_role?: string | null;
    admin_level?: string | null;
    permissions?: Record<string, any> | null;
  } | null
): boolean {
  if (!adminAccess) return false;
  const subRole = parseAdminSubRoleFailClosed(adminAccess);
  if (!subRole) return false;

  const normalized = normalizeAdminPathname(pathname);
  if (normalized === '/(admin)/hq' || normalized === '/hq') {
    return false;
  }

  if (subRole === 'super_admin') {
    return true;
  }

  if (subRole === 'investor') {
    return isAllowedInvestorPathname(pathname, adminAccess);
  }

  if (!normalized) return false;

  const perms = adminAccess.permissions && typeof adminAccess.permissions === 'object'
    ? adminAccess.permissions
    : {};

  if (subRole === 'area_supervisor') {
    if (normalized === '/(admin)/admins' || normalized === '/admins') {
      return perms['admins.manage_area'] === true;
    }
    if (normalized === '/(admin)/verify' || normalized === '/verify') {
      return perms['users.verify'] === true || perms['payments.verify'] === true;
    }
    if (normalized === '/(admin)/complaints' || normalized === '/complaints') {
      return perms['complaints.manage'] === true;
    }
    if (normalized === '/(admin)/community-sos' || normalized === '/community-sos') {
      return perms['complaints.manage'] === true || perms['users.verify'] === true;
    }
    if (normalized === '/(admin)/app-usage' || normalized === '/app-usage') {
      return perms['usage.read'] === true;
    }
    if (normalized === '/(admin)/policy-guide' || normalized === '/policy-guide') {
      return true;
    }
    return false;
  }

  if (subRole === 'verifier' || subRole === 'support') {
    if (normalized === '/(admin)/verify' || normalized === '/verify') {
      return perms['users.verify'] === true || perms['payments.verify'] === true;
    }
    if (normalized === '/(admin)/complaints' || normalized === '/complaints') {
      return perms['complaints.manage'] === true;
    }
    if (normalized === '/(admin)/community-sos' || normalized === '/community-sos') {
      return perms['complaints.manage'] === true || perms['users.verify'] === true;
    }
    if (normalized === '/(admin)/app-usage' || normalized === '/app-usage') {
      return perms['usage.read'] === true;
    }
    if (normalized === '/(admin)/policy-guide' || normalized === '/policy-guide') {
      return true;
    }
    return false;
  }

  return false;
}

/**
 * Resolve the landing (home) route inside DUMRI BACK strictly by verified role & permissions.
 * Non-Super-Admin roles NEVER land on the full Super Admin dashboard `/(admin)`.
 */
export function getDefaultAdminRoute(
  adminAccess: {
    sub_role?: string | null;
    admin_level?: string | null;
    permissions?: Record<string, any> | null;
  } | null | undefined
):
  | '/(admin)'
  | '/(admin)/investor'
  | '/(admin)/admins'
  | '/(admin)/verify'
  | '/(admin)/complaints'
  | '/(admin)/app-usage'
  | '/(admin)/policy-guide'
  | '/admin/login' {
  const subRole = parseAdminSubRoleFailClosed(adminAccess);
  const perms = adminAccess?.permissions && typeof adminAccess.permissions === 'object'
    ? adminAccess.permissions
    : {};

  if (subRole === 'super_admin') return '/(admin)';
  if (subRole === 'investor') return '/(admin)/investor';

  if (subRole === 'area_supervisor') {
    if (perms['admins.manage_area'] === true) return '/(admin)/admins';
    if (perms['users.verify'] === true || perms['payments.verify'] === true) return '/(admin)/verify';
    if (perms['complaints.manage'] === true) return '/(admin)/complaints';
    if (perms['usage.read'] === true) return '/(admin)/app-usage';
    return '/(admin)/policy-guide';
  }

  if (subRole === 'support') {
    if (perms['complaints.manage'] === true) return '/(admin)/complaints';
    if (perms['users.verify'] === true || perms['payments.verify'] === true) return '/(admin)/verify';
    if (perms['usage.read'] === true) return '/(admin)/app-usage';
    return '/(admin)/policy-guide';
  }

  if (subRole === 'verifier') {
    if (perms['users.verify'] === true || perms['payments.verify'] === true) return '/(admin)/verify';
    if (perms['complaints.manage'] === true) return '/(admin)/complaints';
    if (perms['usage.read'] === true) return '/(admin)/app-usage';
    return '/(admin)/policy-guide';
  }

  return '/admin/login';
}
