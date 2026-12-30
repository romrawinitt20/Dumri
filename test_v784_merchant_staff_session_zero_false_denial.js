const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(require, mod, mod.exports);
  return mod.exports;
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const rbac = loadTsModule('src/utils/merchantStaffRbac.ts');
const staffSvcSrc = read('src/services/merchantStaffService.ts');
const hookSrc = read('src/hooks/useMerchantStaffSession.ts');
const authCtxSrc = read('src/context/AuthContext.tsx');
const reportsSrc = read('app/(merchant)/reports.tsx');
const indexSrc = read('app/(merchant)/index.tsx');
const staffSrc = read('app/(merchant)/staff.tsx');
const reviewsSrc = read('app/(merchant)/reviews.tsx');
const settingsSrc = read('app/(merchant)/settings.tsx');
const profileSrc = read('app/(merchant)/profile.tsx');
const pkg = JSON.parse(read('package.json'));

check('useMerchantStaffSession hydrates synchronously and gates isStaff/isOwner/can behind isCurrentMerchantLoaded', () => {
  assert.ok(
    hookSrc.includes('MerchantStaffService.getCachedActiveSessionSync(ownerMerchantId)'),
    'Hook must hydrate synchronously from MerchantStaffService memory cache'
  );
  assert.ok(
    hookSrc.includes('const isCurrentMerchantLoaded ='),
    'Hook must compute isCurrentMerchantLoaded to prevent cross-account cache bleed'
  );
  assert.ok(
    hookSrc.includes('isOwner: isCurrentMerchantLoaded && session.mode === \'owner\''),
    'isOwner must be gated by isCurrentMerchantLoaded'
  );
  assert.ok(
    hookSrc.includes('isStaff: isCurrentMerchantLoaded && session.mode === \'staff\''),
    'isStaff MUST be gated by isCurrentMerchantLoaded (root cause of false staff denial flash)'
  );
  assert.ok(
    hookSrc.includes('isCurrentMerchantLoaded && hasMerchantPermission(session, perm)'),
    'can() must remain fail-closed until isCurrentMerchantLoaded'
  );
  assert.ok(
    hookSrc.includes('MerchantStaffService.getCachedShopNameSync(ownerMerchantId)') ||
      (hookSrc.includes('MerchantStaffService.preloadActiveSession(') &&
        staffSvcSrc.includes('shopNameMemoryCache.has(safeId)') &&
        staffSvcSrc.includes('setCachedShopNameSync(safeId')),
    'Hook (or MerchantStaffService.preloadActiveSession) should reuse cached shop_name to avoid redundant DB lookups'
  );
});

check('MerchantStaffService implements memory cache, in-flight dedup, invalidation & logout clear', () => {
  assert.ok(staffSvcSrc.includes('const activeSessionMemoryCache = new Map<number, MerchantActiveSession>()'));
  assert.ok(staffSvcSrc.includes('const inFlightActiveSession = new Map<number, Promise<MerchantActiveSession>>()'));
  assert.ok(staffSvcSrc.includes('getCachedActiveSessionSync(ownerMerchantId: number)'));
  assert.ok(staffSvcSrc.includes('clearSessionMemoryCache(ownerMerchantId?: number)'));
  assert.ok(staffSvcSrc.includes('activeSessionMemoryCache.set(session.ownerMerchantId, session)'));
  assert.ok(staffSvcSrc.includes('activeSessionMemoryCache.set(safeId, locked)'));
  assert.ok(staffSvcSrc.includes('activeSessionMemoryCache.set(safeId, staffSession)'));
  assert.ok(staffSvcSrc.includes('activeSessionMemoryCache.set(safeId, ownerSession)'));
  assert.ok(staffSvcSrc.includes('activeSessionMemoryCache.set(safeId, initial)'));
  assert.ok(
    staffSvcSrc.includes('cached.mode === \'staff\' && cached.staffId === staffId'),
    'Suspending or deleting active staff must immediately invalidate memory cache'
  );
  // Ensure v746 SecureStore Owner PIN invariant stays intact
  assert.ok(
    staffSvcSrc.includes('expo-secure-store') && !staffSvcSrc.includes('AsyncStorage.setItem(KEY_OWNER_PIN('),
    'Owner PIN must remain stored in expo-secure-store'
  );
  // Logout clears memory cache
  assert.ok(
    authCtxSrc.includes('MerchantStaffService.clearSessionMemoryCache()'),
    'AuthContext signOut() must clear MerchantStaffService session memory cache'
  );
});

check('reports.tsx waits for sessionLoaded before switching mode or showing RBAC denial', () => {
  assert.ok(
    reportsSrc.includes('loaded: sessionLoaded } = useMerchantStaffSession()'),
    'reports.tsx must destructure loaded: sessionLoaded'
  );
  assert.ok(
    /if\s*\(!sessionLoaded\)\s*return;[\s\S]{0,160}setMode\(params\.mode\s*===\s*'insights'\s*\?\s*'insights'\s*:\s*'wallet'\)/.test(reportsSrc),
    'reports.tsx mode-sync effect must wait for sessionLoaded and default owner back to wallet'
  );
  assert.ok(
    reportsSrc.includes('if (!sessionLoaded) {') && reportsSrc.includes('if (!isOwner && !can(\'can_view_insights\')) {'),
    'reports.tsx must render loading spinner before sessionLoaded and enforce fail-closed !isOwner && !can(can_view_insights)'
  );
  assert.ok(
    !reportsSrc.includes("if (isStaff && !can('can_view_insights'))"),
    'Old loose guard if (isStaff && ...) must be tightened to fail-closed !isOwner'
  );
});

check('All 5 sibling merchant screens prevent false staff denial / lock flashes before hydration', () => {
  assert.ok(
    indexSrc.includes('loading || !sessionLoaded') && indexSrc.includes('กำลังโหลดข้อมูลยอดขาย...'),
    'index.tsx hero card must not flash hidden-sales staff message before sessionLoaded'
  );
  assert.ok(
    staffSrc.includes('loaded: sessionLoaded') && staffSrc.indexOf('if (!sessionLoaded)') < staffSrc.indexOf("if (!can('can_manage_staff'))"),
    'staff.tsx must show loading spinner before staff permission denial'
  );
  assert.ok(
    reviewsSrc.includes('loaded: sessionLoaded') && reviewsSrc.indexOf('if (!sessionLoaded)') < reviewsSrc.indexOf("if (!can('can_view_reply_reviews'))"),
    'reviews.tsx must show loading spinner before reviews permission denial'
  );
  assert.ok(
    settingsSrc.includes('loaded: sessionLoaded') &&
      (settingsSrc.includes('{loading || !platformTierLoaded || !sessionLoaded ? (') ||
        settingsSrc.includes('{loading || !sessionLoaded ? (')),
    'settings.tsx must wait for sessionLoaded before rendering locked grid'
  );
  assert.ok(
    profileSrc.includes('loaded: sessionLoaded') && profileSrc.includes('if (loading || !sessionLoaded) {'),
    'profile.tsx must wait for sessionLoaded before rendering owner/staff controls'
  );
});

check('RBAC invariants remain unbypassable for Owner vs Manager vs Supervisor vs Staff vs Locked', () => {
  const ownerSess = rbac.createOwnerSession(10, 'เจ้าของร้าน', 1, 'สาขาหลัก');
  const managerSess = rbac.createStaffSession(
    {
      id: 1,
      owner_merchant_id: 10,
      staff_name: 'ผจก.',
      staff_phone: '0811111111',
      pin_hash: 'v2:aa:bb',
      role_preset: 'manager',
      branch_scope: 'all',
      allowed_branch_ids: [],
      // Attempt privilege escalation override for owner-only keys
      permissions: {
        ...rbac.getDefaultPermissionsForRole('manager'),
        access_wallet_withdraw: true,
        edit_bank_account: true,
        delete_store: true,
        manage_owner: true,
      },
      status: 'active',
    },
    1,
    'สาขาหลัก'
  );
  const staffSess = rbac.createStaffSession(
    {
      id: 2,
      owner_merchant_id: 10,
      staff_name: 'พนักงาน',
      staff_phone: '0822222222',
      pin_hash: 'v2:aa:bb',
      role_preset: 'staff',
      branch_scope: 'selected',
      allowed_branch_ids: [1],
      permissions: rbac.getDefaultPermissionsForRole('staff'),
      status: 'active',
    },
    1,
    'สาขาหลัก'
  );
  const lockedSess = rbac.createLockedStaffSession(10);

  for (const key of rbac.OWNER_ONLY_PERMISSIONS) {
    assert.strictEqual(rbac.hasMerchantPermission(ownerSess, key), true, `Owner must hold ${key}`);
    assert.strictEqual(rbac.hasMerchantPermission(managerSess, key), false, `Manager MUST NOT hold ${key}`);
    assert.strictEqual(rbac.hasMerchantPermission(staffSess, key), false, `Staff MUST NOT hold ${key}`);
    assert.strictEqual(rbac.hasMerchantPermission(lockedSess, key), false, `Locked session MUST NOT hold ${key}`);
    assert.strictEqual(rbac.hasMerchantPermission(null, key), false, `null session MUST NOT hold ${key}`);
  }
  assert.strictEqual(rbac.hasMerchantPermission(managerSess, 'can_view_insights'), true);
  assert.strictEqual(rbac.hasMerchantPermission(staffSess, 'can_view_insights'), false);
  assert.strictEqual(rbac.hasMerchantPermission(lockedSess, 'can_manage_orders'), false);
});

check('package.json stays locked at exact 33 dependencies for OTA safety', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL PASS (${passed}/6) — test_v784_merchant_staff_session_zero_false_denial.js`);
