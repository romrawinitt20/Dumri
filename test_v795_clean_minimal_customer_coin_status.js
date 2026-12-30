/**
 * v7.95 Regression Test — Minimal, Clutter-Free Customer DUMRI Coin Status Screen
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const profileSrc = read('app/(customer)/profile.tsx');
const indexSrc = read('app/(customer)/index.tsx');
const pkg = JSON.parse(read('package.json'));

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

console.log('=== v7.95 Minimal Customer DUMRI Coin Status Screen Verification ===');

check('profile.tsx removes all earning-rule clutter from coin card & status modal', () => {
  const forbidden = [
    'แนวคิดและเงื่อนไขการสะสมเหรียญดำริ',
    'สะสมรอบนี้:',
    '10 ออเดอร์ (ยอด 200฿+)',
    'สะสมเฉพาะออเดอร์ร้านค้าที่มี GP',
    '1 เหรียญ ลดได้สูงสุด',
    'รับทราบแนวคิดเหรียญดำริ',
    'styles.coinProgressSection',
    'styles.coinRulesBox',
  ];
  for (const token of forbidden) {
    assert.ok(!profileSrc.includes(token), `profile.tsx must NOT render "${token}"`);
  }
});

check('profile.tsx preserves clean status essentials & ledger history without equity claims', () => {
  assert.ok(profileSrc.includes('<GoldOdometerCounter'), 'Must keep GoldOdometerCounter');
  assert.ok(profileSrc.includes('coinSummary.systemIssuedCoins'), 'Must keep system issued counter');
  assert.ok(profileSrc.includes('1,000,000'), 'Must keep 1,000,000 system cap label');
  assert.ok(profileSrc.includes('coinLedger'), 'Must keep coin history ledger');
  assert.ok(!profileSrc.includes('หุ้น') || !/เหรียญ.*หุ้น/.test(profileSrc), 'Must never claim coin is equity');
});

check('index.tsx removes earning-rule text from notif_coin notification', () => {
  assert.ok(!indexSrc.includes('สะสมครบ 10 ออเดอร์'), 'index.tsx must NOT show 10-order earning rule in notif_coin');
  assert.ok(indexSrc.includes('ใช้เหรียญดำริเป็นส่วนลดค่าอาหาร/ค่าส่ง'), 'index.tsx must keep concise status copy');
});

check('package.json remains locked at exactly 33 dependencies', () => {
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33);
});

console.log(`\nALL ${passed}/${passed} CHECKS PASSED — test_v795_clean_minimal_customer_coin_status.js`);
