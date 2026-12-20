/**
 * Static + Behavioral Verification for Strict Least-Privilege RBAC & Support Super-Admin (area_supervisor).
 * Checks:
 *  1. Migration SQL defines strict RBAC RPCs, fail-closed checks, and revokes anon execution.
 *  2. Edge Function dumri-admin-auth enforces subset area scope, anti-escalation, and own-subordinate ownership.
 *  3. thaiGeography supports MAX_SUPERVISOR_PROVINCES = 5 and isAreaScopeSubsetOf logic.
 *  4. adminRoleGuard enforces strict pathname allowlists and default routes per role.
 *  5. adminManagementService enforces strict least-privilege defaults and dual-role manager actions.
 *  6. Admin screens (_layout, index, verify, complaints, app-usage, settings, compliance, hq, community-sos, investors-manage, admins)
 *     enforce strict route isolation, revision-only RPC without KYC purge, and dual-mode Support Super-Admin UI.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
let passed = 0;
let failed = 0;

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function assertCheck(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS: ${name}`);
    passed++;
  } else {
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

function assertValidTsSyntax(rel) {
  const fullPath = path.join(root, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    fileName: rel,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
    },
    reportDiagnostics: true,
  });
  const errors = (transpiled.diagnostics || []).filter(
    (d) => d.category === ts.DiagnosticCategory.Error
  );
  assertCheck(
    `TS syntax valid: ${rel}`,
    errors.length === 0,
    errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, '\n')).join(' | ')
  );
  return src;
}

// 1. Migration SQL checks
const mig = read('supabase/migrations/20261220183000_strict_rbac_and_support_super_admin.sql');
assertCheck('migration updates fn_my_admin_profile with area_supervisor', mig.includes('fn_my_admin_profile') && mig.includes("'area_supervisor'"));
assertCheck('migration updates fn_has_admin_permission with strict allowlist', mig.includes('fn_has_admin_permission') && mig.includes('admins.manage_area'));
assertCheck('migration updates fn_owner_list_admins_v2 for area_supervisor', mig.includes('fn_owner_list_admins_v2') && mig.includes("'area_supervisor'"));
const revFnStart = mig.indexOf('fn_admin_request_application_revision');
const revFnBlock = revFnStart >= 0 ? mig.slice(revFnStart, mig.indexOf('REVOKE ALL ON FUNCTION public.fn_admin_request_application_revision', revFnStart)) : '';
assertCheck('migration adds fn_admin_request_application_revision keeping pending', revFnStart >= 0 && mig.includes("'pending'::public.user_status") && !/SET\s+status\s*=/.test(revFnBlock));
assertCheck('migration adds fn_admin_list_managed_admins & fn_admin_list_managed_audit', mig.includes('fn_admin_list_managed_admins') && mig.includes('fn_admin_list_managed_audit'));
assertCheck('migration revokes anon from new RPCs', /REVOKE ALL ON FUNCTION public\.fn_admin_request_application_revision[\s\S]*?FROM PUBLIC, anon/i.test(mig) && /REVOKE ALL ON FUNCTION public\.fn_admin_list_managed_admins[\s\S]*?FROM PUBLIC, anon/i.test(mig) && /REVOKE ALL ON FUNCTION public\.fn_admin_list_managed_audit[\s\S]*?FROM PUBLIC, anon/i.test(mig));

// 2. Edge Function checks
const edgeFn = assertValidTsSyntax('supabase/functions/dumri-admin-auth/index.ts');
assertCheck('edge fn defines normalizeScopeCodes & isAreaScopeSubset', edgeFn.includes('function normalizeScopeCodes') && edgeFn.includes('function isAreaScopeSubset'));
assertCheck('edge fn defines resolveAdminManagerCaller & sanitizeStaffPermissions', edgeFn.includes('function resolveAdminManagerCaller') && edgeFn.includes('function sanitizeStaffPermissions'));
assertCheck('edge fn routes staff CRUD through STAFF_MANAGER_ACTIONS', edgeFn.includes('STAFF_MANAGER_ACTIONS') && edgeFn.includes('owner_create_staff_admin') && edgeFn.includes('owner_delete_staff_admin'));
assertCheck('edge fn prevents area_supervisor from creating area_supervisor or cross-area staff', edgeFn.includes('!manager.isOwner && subRole === "area_supervisor"') && edgeFn.includes('!isAreaScopeSubset('));
assertCheck('edge fn preserves owner-only investor & credential actions', edgeFn.includes('sanitizeInvestorPermissions') && edgeFn.includes('sanitizeInvestorAreaScope') && edgeFn.includes('resolveOwnerCaller'));

// 3. Shared types & geography
const dbTypes = assertValidTsSyntax('src/types/database.types.ts');
assertCheck('database types include area_supervisor & admins.manage_area', dbTypes.includes("'area_supervisor'") && dbTypes.includes("'admins.manage_area'?: boolean") && dbTypes.includes("'manage_area_admins'"));

const geoSrc = assertValidTsSyntax('src/constants/thaiGeography.ts');
assertCheck('thaiGeography defines MAX_SUPERVISOR_PROVINCES = 5', /MAX_SUPERVISOR_PROVINCES\s*=\s*5/.test(geoSrc));
assertCheck('thaiGeography defines getMaxProvincesForSubRole & isAreaScopeSubsetOf', geoSrc.includes('export function getMaxProvincesForSubRole') && geoSrc.includes('export function isAreaScopeSubsetOf'));

// Transpile & unit-test thaiGeography.isAreaScopeSubsetOf and adminRoleGuard
function loadTsModule(rel, extraMocks = {}) {
  const fullPath = path.join(root, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(src, {
    fileName: rel,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fakeRequire = (id) => {
    if (extraMocks[id]) return extraMocks[id];
    if (id.startsWith('.')) {
      const candidate = path.resolve(path.dirname(fullPath), id);
      if (fs.existsSync(candidate + '.ts')) return loadTsModule(path.relative(root, candidate + '.ts'), extraMocks);
    }
    throw new Error(`Unexpected require in unit test: ${id}`);
  };
  const fn = new Function('require', 'module', 'exports', outputText);
  fn(fakeRequire, mod, mod.exports);
  return mod.exports;
}

const geoMod = loadTsModule('src/constants/thaiGeography.ts');
assertCheck('unit: supervisor province cap is 5, verifier cap is 2', geoMod.getMaxProvincesForSubRole('area_supervisor') === 5 && geoMod.getMaxProvincesForSubRole('verifier') === 2);
assertCheck('unit: subset districts inside province allowed', geoMod.isAreaScopeSubsetOf(
  { mode: 'districts', province_codes: ['41'], district_codes: ['4117'] },
  { mode: 'province', province_codes: ['41'] }
) === true);
assertCheck('unit: subset outside province rejected', geoMod.isAreaScopeSubsetOf(
  { mode: 'districts', province_codes: ['46'], district_codes: ['4614'] },
  { mode: 'province', province_codes: ['41'] }
) === false);
assertCheck('unit: province scope cannot fit inside district supervisor scope', geoMod.isAreaScopeSubsetOf(
  { mode: 'province', province_codes: ['41'] },
  { mode: 'districts', province_codes: ['41'], district_codes: ['4117'] }
) === false);
assertCheck('unit: supervisor cannot have all scope', geoMod.isAreaScopeSubsetOf(
  { mode: 'all' },
  { mode: 'province', province_codes: ['41'] }
) === false);

// 4. adminRoleGuard checks + unit tests
const guardSrc = assertValidTsSyntax('src/utils/adminRoleGuard.ts');
assertCheck('adminRoleGuard defines isAllowedAdminPathname', guardSrc.includes('export function isAllowedAdminPathname'));

const guardMod = loadTsModule('src/utils/adminRoleGuard.ts');
assertCheck('unit: fail-closed unknown sub_role returns null', guardMod.parseAdminSubRoleFailClosed({ sub_role: 'unknown_role' }) === null);
assertCheck('unit: parses area_supervisor cleanly', guardMod.parseAdminSubRoleFailClosed({ sub_role: 'area_supervisor' }) === 'area_supervisor');
assertCheck('unit: parses owner as super_admin cleanly', guardMod.parseAdminSubRoleFailClosed({ admin_level: 'owner' }) === 'super_admin');

const verifierOnly = {
  sub_role: 'verifier',
  is_active: true,
  permissions: { 'users.verify': true, 'complaints.manage': false, 'usage.read': false, 'payments.verify': false },
};
const supportOnly = {
  sub_role: 'support',
  is_active: true,
  permissions: { 'users.verify': false, 'complaints.manage': true, 'usage.read': false, 'payments.verify': false },
};
const investorVerifyOnly = {
  sub_role: 'investor',
  is_active: true,
  permissions: { 'users.verify': true, 'complaints.manage': false, 'usage.read': false },
};
const supervisorVerify = {
  sub_role: 'area_supervisor',
  is_active: true,
  permissions: { 'admins.manage_area': true, 'users.verify': true, 'complaints.manage': false, 'usage.read': false },
};
const ownerAdmin = {
  sub_role: 'super_admin',
  is_active: true,
  permissions: { 'admins.manage': true, 'withdrawals.approve': true, 'ledger.read': true, 'settings.manage': true, 'users.verify': true, 'complaints.manage': true, 'usage.read': true },
};

assertCheck('unit: verifier default route is /(admin)/verify', guardMod.getDefaultAdminRoute(verifierOnly) === '/(admin)/verify');
assertCheck('unit: verifier blocked from /(admin)/ & /(admin)/ledger & /(admin)/complaints', !guardMod.isAllowedAdminPathname('/', verifierOnly) && !guardMod.isAllowedAdminPathname('/ledger', verifierOnly) && !guardMod.isAllowedAdminPathname('/complaints', verifierOnly));
assertCheck('unit: verifier allowed on /(admin)/verify', guardMod.isAllowedAdminPathname('/verify', verifierOnly) === true);
assertCheck('unit: support default route is /(admin)/complaints & blocked from /verify', guardMod.getDefaultAdminRoute(supportOnly) === '/(admin)/complaints' && !guardMod.isAllowedAdminPathname('/verify', supportOnly) && guardMod.isAllowedAdminPathname('/complaints', supportOnly));
assertCheck('unit: investor verify-only lands on /investor, allows /verify, blocks /, /complaints, /app-usage, /ledger, /admins, /settings', guardMod.getDefaultAdminRoute(investorVerifyOnly) === '/(admin)/investor' && guardMod.isAllowedAdminPathname('/investor', investorVerifyOnly) === true && guardMod.isAllowedAdminPathname('/verify', investorVerifyOnly) === true && !guardMod.isAllowedAdminPathname('/', investorVerifyOnly) && !guardMod.isAllowedAdminPathname('/complaints', investorVerifyOnly) && !guardMod.isAllowedAdminPathname('/app-usage', investorVerifyOnly) && !guardMod.isAllowedAdminPathname('/ledger', investorVerifyOnly) && !guardMod.isAllowedAdminPathname('/admins', investorVerifyOnly) && !guardMod.isAllowedAdminPathname('/settings', investorVerifyOnly));
assertCheck('unit: area_supervisor allowed on /admins and /verify, blocked from / & /ledger & /settings', guardMod.isAllowedAdminPathname('/admins', supervisorVerify) && guardMod.isAllowedAdminPathname('/verify', supervisorVerify) && !guardMod.isAllowedAdminPathname('/', supervisorVerify) && !guardMod.isAllowedAdminPathname('/ledger', supervisorVerify) && !guardMod.isAllowedAdminPathname('/settings', supervisorVerify));
assertCheck('unit: super_admin allowed everywhere', guardMod.isAllowedAdminPathname('/', ownerAdmin) && guardMod.isAllowedAdminPathname('/ledger', ownerAdmin) && guardMod.isAllowedAdminPathname('/settings', ownerAdmin));

// 5. adminManagementService strict least-privilege defaults
const svcSrc = assertValidTsSyntax('src/services/adminManagementService.ts');
assertCheck('service calls fn_admin_list_managed_admins & fn_admin_list_managed_audit', svcSrc.includes('fn_admin_list_managed_admins') && svcSrc.includes('fn_admin_list_managed_audit'));
assertCheck('service defines manage_area_admins capability', svcSrc.includes("case 'manage_area_admins':"));
assertCheck('service maps created_by_name', svcSrc.includes('created_by_name'));

// 6. Screen isolation checks
const layoutUi = assertValidTsSyntax('app/(admin)/_layout.tsx');
assertCheck('_layout enforces global isAllowedAdminPathname guard', layoutUi.includes('isAllowedAdminPathname') && layoutUi.includes('isAreaSupervisor'));

const indexUi = assertValidTsSyntax('app/(admin)/index.tsx');
assertCheck('index.tsx redirects all non-super-admins to getDefaultAdminRoute', indexUi.includes('isNotSuperAdmin') && indexUi.includes('getDefaultAdminRoute(adminAccess)'));

const verifyUi = assertValidTsSyntax('app/(admin)/verify.tsx');
assertCheck('verify.tsx gates edit requests & disqualify buttons strictly', verifyUi.includes('canSeeEditRequests') && verifyUi.includes('canDisqualifyApps') && verifyUi.includes("adminAccess?.permissions?.['payments.verify'] === true"));
assertCheck('verify.tsx calls fn_admin_request_application_revision without KYC purge on revision', verifyUi.includes('fn_admin_request_application_revision') && !verifyUi.includes("p_reason: 'rule_16a_reject'"));
assertCheck('verify.tsx provides signOut button when own home route', verifyUi.includes('isOwnHomeRoute') && verifyUi.includes('ออกจากระบบ'));

const complaintsUi = assertValidTsSyntax('app/(admin)/complaints.tsx');
assertCheck('complaints.tsx provides signOut when own home route', complaintsUi.includes('isOwnHomeRoute') && complaintsUi.includes('signOut'));

const usageUi = assertValidTsSyntax('app/(admin)/app-usage.tsx');
assertCheck('app-usage.tsx provides signOut when own home route', usageUi.includes('isOwnHomeRoute') && usageUi.includes('signOut'));

for (const screen of ['settings.tsx', 'compliance.tsx', 'hq.tsx', 'community-sos.tsx', 'investors-manage.tsx']) {
  const s = assertValidTsSyntax(`app/(admin)/${screen}`);
  assertCheck(`${screen} redirects via getDefaultAdminRoute`, s.includes('getDefaultAdminRoute(adminAccess)'));
}

const geoDdUi = assertValidTsSyntax('src/components/GeoScopeSelectDropdown.tsx');
assertCheck('GeoScopeSelectDropdown supports allowedProvinceCodes & allowedDistrictCodes', geoDdUi.includes('allowedProvinceCodes') && geoDdUi.includes('allowedDistrictCodes'));

const adminsUi = assertValidTsSyntax('app/(admin)/admins.tsx');
assertCheck('admins.tsx supports dual-mode manage_area_admins & Support Super-Admin', adminsUi.includes('manage_area_admins') && adminsUi.includes('area_supervisor') && adminsUi.includes('SUPPORT SUPER-ADMIN'));
assertCheck('admins.tsx renders granular DumriSwitch permission toggles', adminsUi.includes('DumriSwitch') && adminsUi.includes('formPermVerify') && adminsUi.includes('formPermComplaints') && adminsUi.includes('formPermUsage') && adminsUi.includes('formPermPayments'));
assertCheck('admins.tsx enforces subset geo dropdowns for area_supervisor', adminsUi.includes('allowedProvinceCodes={allowedProvinceCodes}') && adminsUi.includes('allowedDistrictCodes={allowedDistrictCodes}') && adminsUi.includes('isAreaScopeSubsetOf'));
assertCheck('admins.tsx gates owner-only cards behind isSuperAdmin', adminsUi.includes('{isSuperAdmin && <AdminBannedPhonesPanel') && adminsUi.includes('isSuperAdmin ? AdminManagementService.getOwnerBankConfig()'));
assertCheck('admins.tsx uses own-home signOut for area_supervisor', adminsUi.includes('isOwnHomeRoute') && adminsUi.includes('headerLogoutBtn'));

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
