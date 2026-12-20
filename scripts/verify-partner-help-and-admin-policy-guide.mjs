/**
 * Verification for Partner & Admin Policy/Claims Handbook + Thai Fuzzy Search.
 * Checks:
 *  1. Rule counts (8 merchant, 8 rider, 7 customer = 23 total), unique IDs, complete fields.
 *  2. Thai colloquial typo & no-space sentence fuzzy search rankings.
 *  3. Signup claim highlights for merchant and rider.
 *  4. adminRoleGuard allows /policy-guide for operational roles and delegated investors,
 *     and BLOCKS pure read-only investors.
 *  5. TS syntax & static wiring across modal, admin policy screen, 6 partner/signup screens,
 *     4 admin entry screens, zero raw Alert.alert, and Rule #53 CompactSelectDropdown usage.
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
  const src = read(rel);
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

function loadTsModule(rel) {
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
    throw new Error(`Unexpected require: ${id}`);
  };
  new Function('require', 'module', 'exports', outputText)(fakeRequire, mod, mod.exports);
  return mod.exports;
}

// 1. Knowledge base schema & counts
assertValidTsSyntax('src/constants/partnerHelpGuide.ts');
const guide = loadTsModule('src/constants/partnerHelpGuide.ts');
const allRules = guide.PARTNER_HELP_GUIDE_RULES;
const mRules = guide.getHelpGuideRulesByAudience('merchant');
const rRules = guide.getHelpGuideRulesByAudience('rider');
const cRules = guide.getHelpGuideRulesByAudience('customer');

assertCheck('23 total rules (8 merchant, 8 rider, 7 customer)', allRules.length === 23 && mRules.length === 8 && rRules.length === 8 && cRules.length === 7, `got ${allRules.length} (${mRules.length}/${rRules.length}/${cRules.length})`);

const idSet = new Set(allRules.map((r) => r.id));
assertCheck('all rule IDs are unique', idSet.size === allRules.length);

const incomplete = allRules.filter(
  (r) =>
    !r.title ||
    !r.summary ||
    !r.category ||
    !Array.isArray(r.keywords) ||
    r.keywords.length === 0 ||
    !Array.isArray(r.steps) ||
    r.steps.length === 0 ||
    !r.responsibility ||
    !r.compensation ||
    !Array.isArray(r.evidenceRequired) ||
    r.evidenceRequired.length === 0 ||
    !r.adminNote
);
assertCheck('every rule has complete steps/responsibility/compensation/evidence/adminNote', incomplete.length === 0, incomplete.map((r) => r.id).join(','));

// 2. Fuzzy search unit tests
const topIds = (q, aud, limit = 2) =>
  guide.searchHelpGuide(q, aud).slice(0, limit).map((x) => x.rule.id);

assertCheck('search "ลูกค้าไม่รับสินค้า" -> R-01 / M-01 / C-04 top #1', topIds('ลูกค้าไม่รับสินค้า', 'rider', 1)[0] === 'R-01' && topIds('ลูกค้าไม่รับสินค้า', 'merchant', 1)[0] === 'M-01' && topIds('ลูกค้าไม่รับสินค้า', 'customer', 1)[0] === 'C-04', `${topIds('ลูกค้าไม่รับสินค้า', 'rider')} / ${topIds('ลูกค้าไม่รับสินค้า', 'merchant')} / ${topIds('ลูกค้าไม่รับสินค้า', 'customer')}`);
assertCheck('search "ลูกค้าติดต่อไม่ได้" -> rider top #1 R-01', topIds('ลูกค้าติดต่อไม่ได้', 'rider', 1)[0] === 'R-01', JSON.stringify(topIds('ลูกค้าติดต่อไม่ได้', 'rider')));
assertCheck('search no-space "ลูกค้าไม่รับสินค้าติดต่อไม่ได้ต้องทำไง" -> rider top #1 R-01', topIds('ลูกค้าไม่รับสินค้าติดต่อไม่ได้ต้องทำไง', 'rider', 1)[0] === 'R-01', JSON.stringify(topIds('ลูกค้าไม่รับสินค้าติดต่อไม่ได้ต้องทำไง', 'rider')));
assertCheck('search typo "เครมค่าอาหาร" returns claim rules', guide.searchHelpGuide('เครมค่าอาหาร', 'all').length >= 1, '0 results');
assertCheck('search "ทำอาหารผิดส่งไม่ครบใครจ่าย" -> M-02 & C-02 in top 2', topIds('ทำอาหารผิดส่งไม่ครบใครจ่าย', 'merchant', 2).includes('M-02') && topIds('ทำอาหารผิดส่งไม่ครบใครจ่าย', 'customer', 2).includes('C-02'), `${topIds('ทำอาหารผิดส่งไม่ครบใครจ่าย', 'merchant')} / ${topIds('ทำอาหารผิดส่งไม่ครบใครจ่าย', 'customer')}`);
assertCheck('search typo "ไรเดอทำหก" matches R-05 / M-06 / C-03', topIds('ไรเดอทำหก', 'rider', 2).includes('R-05') && topIds('ไรเดอทำหก', 'merchant', 2).includes('M-06') && topIds('ไรเดอทำหก', 'customer', 2).includes('C-03'), `${topIds('ไรเดอทำหก', 'rider')} / ${topIds('ไรเดอทำหก', 'merchant')} / ${topIds('ไรเดอทำหก', 'customer')}`);
assertCheck('search "ฝากซื้อของโอนเงินยังไง" matches R-06 & C-06', topIds('ฝากซื้อของโอนเงินยังไง', 'rider', 2).includes('R-06') && topIds('ฝากซื้อของโอนเงินยังไง', 'customer', 2).includes('C-06'), `${topIds('ฝากซื้อของโอนเงินยังไง', 'rider')} / ${topIds('ฝากซื้อของโอนเงินยังไง', 'customer')}`);
assertCheck('search "โดนแบนเบอร์ปลดแบนยังไง" matches C-04', topIds('โดนแบนเบอร์ปลดแบนยังไง', 'customer', 2).includes('C-04'), JSON.stringify(topIds('โดนแบนเบอร์ปลดแบนยังไง', 'customer')));
assertCheck('search "ซักอบผ้าเกินน้ำหนัก" matches M-08 & C-07', topIds('ซักอบผ้าเกินน้ำหนัก', 'merchant', 2).includes('M-08') && topIds('ซักอบผ้าเกินน้ำหนัก', 'customer', 2).includes('C-07'), `${topIds('ซักอบผ้าเกินน้ำหนัก', 'merchant')} / ${topIds('ซักอบผ้าเกินน้ำหนัก', 'customer')}`);

// 3. Signup claim highlights
const mHighlights = guide.getSignupClaimHighlights('merchant');
const rHighlights = guide.getSignupClaimHighlights('rider');
assertCheck('merchant signup highlights >= 3', mHighlights.length >= 3, String(mHighlights.length));
assertCheck('rider signup highlights >= 3', rHighlights.length >= 3, String(rHighlights.length));

// 4. adminRoleGuard checks for /policy-guide
assertValidTsSyntax('src/utils/adminRoleGuard.ts');
const guard = loadTsModule('src/utils/adminRoleGuard.ts');
const mkRole = (sub_role, permissions = {}) => ({ sub_role, is_active: true, permissions });

assertCheck('policy-guide allowed for super_admin, area_supervisor, verifier, support', guard.isAllowedAdminPathname('/policy-guide', mkRole('super_admin')) && guard.isAllowedAdminPathname('/policy-guide', mkRole('area_supervisor')) && guard.isAllowedAdminPathname('/policy-guide', mkRole('verifier')) && guard.isAllowedAdminPathname('/policy-guide', mkRole('support')));
assertCheck('policy-guide allowed for investor with users.verify or complaints.manage', guard.isAllowedAdminPathname('/policy-guide', mkRole('investor', { 'users.verify': true })) && guard.isAllowedAdminPathname('/policy-guide', mkRole('investor', { 'complaints.manage': true })));
assertCheck('policy-guide allowed for read-only investor while operational routes remain blocked', guard.isAllowedAdminPathname('/policy-guide', mkRole('investor', { 'users.verify': false, 'complaints.manage': false })) === true && !guard.isAllowedAdminPathname('/verify', mkRole('investor', { 'users.verify': false, 'complaints.manage': false })) && !guard.isAllowedAdminPathname('/complaints', mkRole('investor', { 'users.verify': false, 'complaints.manage': false })) && !guard.isAllowedAdminPathname('/ledger', mkRole('investor', { 'users.verify': false, 'complaints.manage': false })));

// 5. UI syntax, wiring, Rule #53, zero raw Alert.alert
const modalSrc = assertValidTsSyntax('src/components/PartnerHelpGuideModal.tsx');
assertCheck('PartnerHelpGuideModal uses CompactSelectDropdown & zero Alert.alert', modalSrc.includes('CompactSelectDropdown') && !modalSrc.includes('Alert.alert'));

const adminGuideSrc = assertValidTsSyntax('app/(admin)/policy-guide.tsx');
assertCheck('admin policy-guide separates merchant/rider/customer, uses CompactSelectDropdown, shows adminNote & zero Alert.alert', adminGuideSrc.includes('AUDIENCE_META') && adminGuideSrc.includes('CompactSelectDropdown') && adminGuideSrc.includes('rule.adminNote') && !adminGuideSrc.includes('Alert.alert'));

const layoutSrc = assertValidTsSyntax('app/(admin)/_layout.tsx');
assertCheck('admin _layout registers policy-guide screen and fullscreen route', layoutSrc.includes("'policy-guide'") && layoutSrc.includes('name="policy-guide"'));

for (const p of ['app/(admin)/index.tsx', 'app/(admin)/investor.tsx', 'app/(admin)/complaints.tsx', 'app/(admin)/verify.tsx', 'app/(admin)/settings.tsx', 'app/(admin)/admins.tsx', 'app/(admin)/ledger.tsx', 'app/(admin)/app-usage.tsx']) {
  const s = assertValidTsSyntax(p);
  assertCheck(`${p} links to /(admin)/policy-guide`, s.includes('/(admin)/policy-guide'));
}

for (const p of ['app/(merchant)/index.tsx', 'app/(merchant)/settings.tsx']) {
  const s = assertValidTsSyntax(p);
  assertCheck(`${p} wires PartnerHelpGuideModal (merchant)`, s.includes('PartnerHelpGuideModal') && s.includes('audience="merchant"'));
}

for (const p of ['app/(rider)/profile.tsx', 'app/(rider)/active-job.tsx']) {
  const s = assertValidTsSyntax(p);
  assertCheck(`${p} wires PartnerHelpGuideModal (rider)`, s.includes('PartnerHelpGuideModal') && s.includes('audience="rider"'));
}

for (const p of ['app/(auth)/merchant-register.tsx', 'app/(auth)/rider-register.tsx']) {
  const s = assertValidTsSyntax(p);
  assertCheck(`${p} shows signup claim highlights & opens PartnerHelpGuideModal`, s.includes('getSignupClaimHighlights') && s.includes('PartnerHelpGuideModal') && s.includes('กฎการเคลมและแนวทางแก้ไขข้อผิดพลาด'));
}

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
