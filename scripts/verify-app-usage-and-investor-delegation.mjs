import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
let passed = 0;
let failed = 0;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function assertCheck(label, condition, detail = '') {
  if (condition) {
    console.log(`PASS: ${label}`);
    passed += 1;
  } else {
    console.error(`FAIL: ${label}${detail ? ` -> ${detail}` : ''}`);
    failed += 1;
  }
}

function assertValidTsSyntax(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const kind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fullPath, src, ts.ScriptTarget.Latest, true, kind);
  const diags = sf.parseDiagnostics || [];
  assertCheck(
    `TS syntax clean: ${relPath}`,
    diags.length === 0,
    diags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join('; ')
  );
  return src;
}

// 1. Live migration verification
const migPath = 'supabase/migrations/20261220140000_app_usage_and_investor_delegation.sql';
assertCheck('Migration file exists', fs.existsSync(path.join(ROOT, migPath)));
const migSql = read(migPath);
for (const [label, pattern] of [
  ['Creates app_usage_daily_active table', /CREATE TABLE IF NOT EXISTS public\.app_usage_daily_active/i],
  ['Enables RLS on app_usage_daily_active', /ALTER TABLE public\.app_usage_daily_active ENABLE ROW LEVEL SECURITY/i],
  ['Defines fn_has_admin_permission', /CREATE OR REPLACE FUNCTION public\.fn_has_admin_permission/i],
  ['Defines fn_record_app_usage_ping', /CREATE OR REPLACE FUNCTION public\.fn_record_app_usage_ping/i],
  ['Defines fn_get_app_usage_report', /CREATE OR REPLACE FUNCTION public\.fn_get_app_usage_report/i],
  ['Defines fn_owner_update_investor_permissions', /CREATE OR REPLACE FUNCTION public\.fn_owner_update_investor_permissions/i],
  ['Defines fn_owner_list_investors_with_permissions', /CREATE OR REPLACE FUNCTION public\.fn_owner_list_investors_with_permissions/i],
  ['Complaint RPCs check complaints.manage', /complaints\.manage/i],
  ['kyc-documents policy checks users.verify', /fn_has_admin_permission\('users\.verify'\)/i],
]) {
  assertCheck(`Migration: ${label}`, pattern.test(migSql));
}

// 2. Edge Function parity & TS syntax
for (const ef of [
  'supabase/functions/dumri-admin-auth/index.ts',
  'supabase/functions/dumri-autonomous-hq/index.ts',
  'supabase/functions/sos-ai-triage/index.ts',
]) {
  const src = assertValidTsSyntax(ef);
  if (ef.includes('dumri-admin-auth')) {
    assertCheck(
      'dumri-admin-auth sanitizes investor permissions',
      src.includes('sanitizeInvestorPermissions') && src.includes('sanitizeInvestorAreaScope')
    );
  }
  if (ef.includes('dumri-autonomous-hq')) {
    assertCheck(
      'dumri-autonomous-hq preserves investor exclusion from isActiveAdmin',
      src.includes('String(adminProfile.sub_role || "") !== "investor"') &&
        src.includes('isDelegatedComplaintsInvestor')
    );
  }
  if (ef.includes('sos-ai-triage')) {
    assertCheck(
      'sos-ai-triage allows investor only with complaints.manage',
      src.includes('complaints.manage')
    );
  }
}

// 3. Client types, RBAC, services, telemetry
const dbTypes = assertValidTsSyntax('src/types/database.types.ts');
assertCheck('database.types includes view_app_usage & usage.read', dbTypes.includes("'view_app_usage'") && dbTypes.includes("'usage.read'"));

const geo = assertValidTsSyntax('src/constants/thaiGeography.ts');
assertCheck('thaiGeography allows investor zone scope', geo.includes("subRole === 'investor' && rawScope.mode === 'all'") && geo.includes("params.subRole !== 'investor'"));

const invRules = assertValidTsSyntax('src/utils/investorDividendRules.ts');
assertCheck('investorDividendRules defines delegated permissions helper', invRules.includes('DEFAULT_INVESTOR_DELEGATED_PERMISSIONS') && invRules.includes('normalizeInvestorDelegatedPermissions'));

const roleGuard = assertValidTsSyntax('src/utils/adminRoleGuard.ts');
assertCheck('adminRoleGuard dynamically checks app-usage, verify, complaints', roleGuard.includes("'/app-usage'") && roleGuard.includes("'users.verify'") && roleGuard.includes("'complaints.manage'"));

const adminMgmt = assertValidTsSyntax('src/services/adminManagementService.ts');
assertCheck('adminManagementService handles view_app_usage and investor allowlist', adminMgmt.includes("'view_app_usage'") && adminMgmt.includes("'usage.read': true"));

const appUsageSvc = assertValidTsSyntax('src/services/appUsageService.ts');
assertCheck('appUsageService calls live usage RPCs', appUsageSvc.includes('fn_record_app_usage_ping') && appUsageSvc.includes('fn_get_app_usage_report'));

const authCtx = assertValidTsSyntax('src/context/AuthContext.tsx');
assertCheck('AuthContext triggers AppUsageService ping', authCtx.includes('AppUsageService.recordAppUsagePing') && authCtx.includes('AppState'));

const invSvc = assertValidTsSyntax('src/services/investorDividendService.ts');
assertCheck('investorDividendService wires permissions RPC and audit logs', invSvc.includes('fn_owner_list_investors_with_permissions') && invSvc.includes('fn_owner_update_investor_permissions') && invSvc.includes('listPermissionAuditLogs'));

// 4. Admin UI screens
const appUsageUi = assertValidTsSyntax('app/(admin)/app-usage.tsx');
assertCheck('app-usage UI uses InvestorPeriodBar, live guard, and no raw Alert.alert', appUsageUi.includes('InvestorPeriodBar') && appUsageUi.includes('view_app_usage') && !appUsageUi.includes('Alert.alert('));

const layoutUi = assertValidTsSyntax('app/(admin)/_layout.tsx');
assertCheck('_layout passes adminAccess to isAllowedInvestorPathname and mounts app-usage tab', layoutUi.includes('isAllowedInvestorPathname(pathname, adminAccess)') && layoutUi.includes('name="app-usage"') && layoutUi.includes('investorDelegatedTabs'));

const adminIndexUi = assertValidTsSyntax('app/(admin)/index.tsx');
assertCheck('admin index links to app-usage', adminIndexUi.includes("id: 'app-usage'") && adminIndexUi.includes('/(admin)/app-usage'));

const settingsUi = assertValidTsSyntax('app/(admin)/settings.tsx');
assertCheck('admin settings links to app-usage', settingsUi.includes("id: 'app_usage'") && settingsUi.includes('/(admin)/app-usage'));

const investorUi = assertValidTsSyntax('app/(admin)/investor.tsx');
assertCheck('investor home exposes gated shortcuts', investorUi.includes('/(admin)/investor-daily') && investorUi.includes('/(admin)/app-usage') && investorUi.includes('/(admin)/verify') && investorUi.includes('/(admin)/complaints'));

const verifyUi = assertValidTsSyntax('app/(admin)/verify.tsx');
assertCheck('verify screen gates slips/withdrawals/expenses from delegated investors', verifyUi.includes('canSeeSlips') && verifyUi.includes('!isInvestorUser') && verifyUi.includes('getDefaultAdminRoute(adminAccess)'));

const complaintsUi = assertValidTsSyntax('app/(admin)/complaints.tsx');
assertCheck('complaints screen guards focus effect and uses getDefaultAdminRoute', complaintsUi.includes('if (!canHandleComplaints) return;') && complaintsUi.includes('getDefaultAdminRoute(adminAccess)'));

const invManageUi = assertValidTsSyntax('app/(admin)/investors-manage.tsx');
assertCheck('investors-manage includes 3 DumriSwitch toggles, searchable Geo dropdowns, audit log, and no raw Alert.alert', invManageUi.includes('invPermUsage') && invManageUi.includes('invPermVerify') && invManageUi.includes('invPermComplaints') && invManageUi.includes('ProvinceMultiSelectDropdown') && invManageUi.includes('DistrictMultiSelectDropdown') && invManageUi.includes('listPermissionAuditLogs') && invManageUi.includes('router.canGoBack()') && !invManageUi.includes('Alert.alert('));

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
