/**
 * v7.93 Regression Test — Dedicated ?mode=edit Revision UX & Safe Pending-Approval Back Fallback
 * + Cross-system GP Tier 1 Copy Consistency (3% / 7% / 10%) in merchant-register.tsx
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const merchantReg = read('app/(auth)/merchant-register.tsx');
const riderReg = read('app/(auth)/rider-register.tsx');
const pendingApproval = read('app/pending-approval.tsx');
const pkg = JSON.parse(read('package.json'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS [${passed}] ${name}`);
}

console.log('=== v7.93 Partner Register Edit Mode UX & GP Tier 1 Copy Verification ===');

// 1. Both screens read ?mode=edit via useLocalSearchParams and derive isEditMode
check('merchant-register & rider-register read mode=edit via useLocalSearchParams', () => {
  for (const [label, src] of [
    ['merchant-register.tsx', merchantReg],
    ['rider-register.tsx', riderReg],
  ]) {
    assert.ok(src.includes('useLocalSearchParams'), `${label} must import/use useLocalSearchParams`);
    assert.ok(
      src.includes("const isEditMode = rawMode === 'edit' || Boolean(revisionReason);"),
      `${label} must compute isEditMode from rawMode === 'edit' || Boolean(revisionReason)`
    );
  }
});

// 2. Back fallback & navbar right button route logged-in/edit partners to /pending-approval
check('Back button fallback and navbar right button route to /pending-approval in edit/OAuth mode', () => {
  for (const [label, src] of [
    ['merchant-register.tsx', merchantReg],
    ['rider-register.tsx', riderReg],
  ]) {
    assert.ok(
      src.includes("else if (isEditMode || isOAuthLinked) {\n              router.replace('/pending-approval');") ||
        src.includes("else if (isEditMode || isOAuthLinked) {\r\n              router.replace('/pending-approval');"),
      `${label} back button must fall back to /pending-approval when isEditMode || isOAuthLinked`
    );
    assert.ok(
      src.includes("isEditMode || isOAuthLinked ? 'สถานะคำขอ' : 'เข้าสู่ระบบ'"),
      `${label} navbar right button must show สถานะคำขอ when isEditMode || isOAuthLinked`
    );
    assert.ok(
      src.includes("isEditMode || isOAuthLinked ? 'กลับหน้าสถานะอนุมัติ →' : 'เข้าสู่ระบบที่นี่ →'"),
      `${label} bottom link must return to /pending-approval when isEditMode || isOAuthLinked`
    );
  }
});

// 3. Dedicated edit-mode titles, hero tag, CTA, and top-level revisionReason notice
check('Both screens render dedicated edit-mode copy & single top-level revisionReason banner', () => {
  assert.ok(merchantReg.includes('แก้ไขเอกสารใบสมัครร้านค้า'), 'merchant-register navbar title');
  assert.ok(riderReg.includes('แก้ไขเอกสารใบสมัครไรเดอร์'), 'rider-register navbar title');
  for (const [label, src] of [
    ['merchant-register.tsx', merchantReg],
    ['rider-register.tsx', riderReg],
  ]) {
    assert.ok(src.includes('แก้ไขเอกสาร / ส่งตรวจสอบใหม่'), `${label} must show edit hero tag`);
    assert.ok(
      src.includes('บันทึกการแก้ไขและส่งตรวจสอบใหม่'),
      `${label} must show edit submit CTA`
    );
    const matches = src.match(/รายการที่แอดมินขอให้แก้ไขเอกสาร/g) || [];
    assert.strictEqual(matches.length, 1, `${label} must render revisionReason banner exactly once`);
    const heroIdx = src.indexOf('</KeyboardAvoidingView>') > -1 ? src.indexOf('styles.heroBanner') : -1;
    const revIdx = src.indexOf('รายการที่แอดมินขอให้แก้ไขเอกสาร');
    const sec1Idx = src.indexOf('ข้อมูลผู้สมัคร & บัญชีเข้าสู่ระบบ');
    assert.ok(heroIdx > -1 && revIdx > heroIdx && revIdx < sec1Idx, `${label} revisionReason banner must appear above Section 1`);
  }
});

// 4. pending-approval.tsx still links to ?mode=edit for both roles
check('pending-approval.tsx links to merchant-register?mode=edit & rider-register?mode=edit', () => {
  assert.ok(pendingApproval.includes('/(auth)/merchant-register?mode=edit'));
  assert.ok(pendingApproval.includes('/(auth)/rider-register?mode=edit'));
});

// 5. Cross-system GP Tier 1 copy fix (3% / 7% / 10%, 97% net) in merchant-register.tsx
check('merchant-register.tsx uses GP Tier 1 3% (3% / 7% / 10%, net 97%) with zero leftover 5% copy', () => {
  assert.ok(merchantReg.includes('3% / 7% / 10%'));
  assert.ok(merchantReg.includes('หัก GP 3.0%'));
  assert.ok(merchantReg.includes('ร้านรับสุทธิ 97%'));
  assert.ok(merchantReg.includes('Tier 1 (3%)'));
  assert.ok(!merchantReg.includes('5% / 7% / 10%'), 'must not contain leftover 5% / 7% / 10%');
  assert.ok(!merchantReg.includes('หัก GP 5.0%'), 'must not contain leftover หัก GP 5.0%');
  assert.ok(!merchantReg.includes('ร้านรับสุทธิ 95%'), 'must not contain leftover ร้านรับสุทธิ 95%');
  assert.ok(!merchantReg.includes('Tier 1 (5%)'), 'must not contain leftover Tier 1 (5%)');
});

// 6. package.json dependency lock (33 dependencies for EAS OTA safety)
check('package.json remains locked at exactly 33 dependencies', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `expected 33 dependencies, got ${count}`);
});

console.log(`\nALL ${passed}/${passed} CHECKS PASSED!`);
