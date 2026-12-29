#!/usr/bin/env node
/**
 * DUMRI v7.80 Verification Suite
 * 1. Standalone Mart permanently removed (files, route, feature flag, SQL RPCs, app/src code)
 * 2. Expanded Partner Store categories (fresh produce, grocery, hardware, household) via Rule #53 CompactSelectDropdown
 * 3. SMS OTP Smart Auto-Gate (AuthContext + login.tsx + forgot-password.tsx)
 * 4. Founder GP Tier defaults locked to 3% / 7% / 10% across SQL, services, modal, and policy
 * 5. Legal web & Store Submission Guides aligned (0 Mart claims, inclusive store categories)
 * 6. OTA Lock: package.json remains at exact 33 dependencies
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { auditSqlMigrationContent } from './scripts/security-gate.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(__dirname, rel));

function walk(dir, exts, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (['node_modules', '.git', 'dist', '.expo', '.spannercg'].includes(ent.name)) continue;
      walk(full, exts, acc);
    } else if (exts.test(ent.name)) {
      acc.push(full);
    }
  }
  return acc;
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}/6] ${name}`);
}

check('Standalone Mart permanently removed across files, routes, flags, SQL & app/src', () => {
  for (const rel of ['app/mart.tsx', 'src/utils/martPlacesHelper.ts', 'src/utils/martItemSearch.ts']) {
    assert.equal(exists(rel), false, `Deleted Mart file must not exist: ${rel}`);
  }
  const layout = read('app/_layout.tsx');
  assert.doesNotMatch(layout, /name="mart"/, '_layout.tsx must not register mart route');

  const files = [...walk(path.join(__dirname, 'app'), /\.(ts|tsx)$/), ...walk(path.join(__dirname, 'src'), /\.(ts|tsx)$/)];
  for (const f of files) {
    const rel = path.relative(__dirname, f).replace(/\\/g, '/');
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!src.includes('MART_SERVICE_ENABLED'), `MART_SERVICE_ENABLED left in ${rel}`);
    assert.ok(!/router\.push\(['"`]\/mart/.test(src), `Route push to /mart left in ${rel}`);
    assert.ok(!src.includes('martPlacesHelper') && !src.includes('martItemSearch'), `Mart helper import left in ${rel}`);
  }

  const migName = '20261229110000_v780_remove_mart_gp_3_7_10_and_store_categories.sql';
  const sql = read(`supabase/migrations/${migName}`);
  assert.match(sql, /IF v_svc NOT IN \('ride', 'parcel'\)/, 'fn_place_service_order must allow only ride/parcel');
  assert.match(sql, /DELETE FROM public\.system_feature_flags[\s\S]*MART_SERVICE_ENABLED/i, 'Must remove MART_SERVICE_ENABLED row');
  assert.deepEqual(auditSqlMigrationContent(migName, sql), [], 'v7.80 SQL migration must pass security gate');
});

check('Expanded Partner Store categories runtime & Rule #53 CompactSelectDropdown wiring', () => {
  const src = read('src/constants/storeCategories.ts');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(transpiled, { module: mod, exports: mod.exports });
  const {
    PARTNER_STORE_CATEGORIES,
    CUSTOMER_SHOP_CATEGORY_FILTERS,
    inferStoreCategoryGroup,
    buildStoreCategoryDropdownOptions,
  } = mod.exports;

  assert.ok(PARTNER_STORE_CATEGORIES.length >= 10, 'Must include expanded food + fresh + grocery + hardware categories');
  assert.ok(CUSTOMER_SHOP_CATEGORY_FILTERS.length >= 5, 'Customer filter list >= 5 options (Rule #53)');
  assert.equal(inferStoreCategoryGroup('ร้านขายของสด / ผักผลไม้ / เนื้อสัตว์'), 'Fresh');
  assert.equal(inferStoreCategoryGroup('ร้านขายของชำ / มินิมาร์ท'), 'Grocery');
  assert.equal(inferStoreCategoryGroup('ร้านวัสดุก่อสร้าง / อุปกรณ์ช่าง / ฮาร์ดแวร์'), 'Hardware');
  assert.equal(inferStoreCategoryGroup('เครื่องดื่ม / ชา-กาแฟ'), 'Dessert');
  assert.equal(inferStoreCategoryGroup('อาหารญี่ปุ่น ซูชิ'), 'International');
  assert.equal(inferStoreCategoryGroup('ส้มตำ / ยำ / อาหารอีสาน'), 'Thai');
  const legacyOpts = buildStoreCategoryDropdownOptions('หมวดเดิมเฉพาะร้าน');
  assert.equal(legacyOpts[0].value, 'หมวดเดิมเฉพาะร้าน', 'Must preserve legacy custom categories');

  assert.match(read('app/(auth)/merchant-register.tsx'), /buildStoreCategoryDropdownOptions/);
  assert.match(read('app/(merchant)/profile.tsx'), /buildStoreCategoryDropdownOptions/);
  assert.match(read('app/(customer)/index.tsx'), /CUSTOMER_SHOP_CATEGORY_FILTERS/);
});

check('SMS OTP Smart Auto-Gate hides dead OTP buttons until Supabase Phone OTP is enabled', () => {
  const auth = read('src/context/AuthContext.tsx');
  assert.match(auth, /phoneOtpEnabled/);
  assert.match(auth, /canShowPhoneOtp:\s*phoneOtpEnabled/);
  assert.match(auth, /Boolean\(settingsJson\?\.external\?\.phone\)/);

  const login = read('app/(auth)/login.tsx');
  assert.match(login, /effectiveRole !== 'admin' && canShowPhoneOtp/);
  assert.match(login, /handlePhoneOtpLogin/, 'Must keep OTP handler ready for post-New-Year activation');

  const forgot = read('app/(auth)/forgot-password.tsx');
  assert.match(forgot, /useState<'phone' \| 'email'>\(canShowPhoneOtp \? 'phone' : 'email'\)/);
  assert.match(forgot, /\{canShowPhoneOtp && \(/);
});

check('Founder GP default tiers locked to 3% / 7% / 10% (editable by Super Admin)', () => {
  const settings = read('src/services/platformSettingsService.ts');
  assert.match(settings, /gp_percent:\s*3\b/);
  assert.match(settings, /gp_tier_1_percent:\s*3\b/);
  assert.match(settings, /gp_tier_2_percent:\s*7\b/);
  assert.match(settings, /gp_tier_3_percent:\s*10\b/);

  const sql = read('supabase/migrations/20261229110000_v780_remove_mart_gp_3_7_10_and_store_categories.sql');
  assert.match(sql, /RETURN COALESCE\(v_gp,\s*3\.00\)/);

  const feeModal = read('src/components/SuperAdminFeeSettingsModal.tsx');
  assert.match(feeModal, /gp_percent: t1Gp/);
  assert.match(feeModal, /ค่าเริ่มต้น \(3% \/ 7% \/ 10%\)/);

  const merchSettings = read('app/(merchant)/settings.tsx');
  assert.match(merchSettings, /gp_tier_1_percent \?\? 3/);
  const merchReg = read('app/(auth)/merchant-register.tsx');
  assert.match(merchReg, /3% \/ 7% \/ 10%/);
});

check('Store guides & legal web aligned with live services (0 Mart claims)', () => {
  for (const rel of [
    'play-store-assets/PLAY_STORE_SUBMISSION_GUIDE_4_APPS.md',
    'ios-store-assets/IOS_TEST_AND_APP_STORE_GUIDE_4_APPS.md',
    'legal-web/index.html',
    'legal-web/terms/index.html',
    'legal-web/privacy/index.html',
  ]) {
    const content = read(rel);
    assert.ok(!/ฝากซื้อของ|Dumri Mart|\(Mart\)/i.test(content), `Stale Mart claim in ${rel}`);
  }
  assert.match(read('play-store-assets/PLAY_STORE_SUBMISSION_GUIDE_4_APPS.md'), /3% \/ 7% \/ 10%/);
  assert.match(read('play-store-assets/PLAY_STORE_SUBMISSION_GUIDE_4_APPS.md'), /ของสด/);
});

check('OTA Lock: package.json remains at exact 33 dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(Object.keys(pkg.dependencies || {}).length, 33);
});

console.log(`\nALL ${passed}/6 v7.80 CHECKS PASSED`);
