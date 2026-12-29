const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const custIdx = read('app/(customer)/index.tsx');
const custProfile = read('app/(customer)/profile.tsx');
const custSupport = read('app/(customer)/support.tsx');
const riderIdx = read('app/(rider)/index.tsx');
const merchIdx = read('app/(merchant)/index.tsx');
const pkg = JSON.parse(read('package.json'));

check('1. Customer Home keeps top-header Hub & Food sub-view ? คู่มือ buttons intact', () => {
  assert.ok(
    custIdx.includes('<ScreenGuideHelpButton app="customer" mode="hub" compact />'),
    'Main Home top header must retain ScreenGuideHelpButton mode="hub"'
  );
  assert.ok(
    custIdx.includes('<ScreenGuideHelpButton app="customer" topic="customer_home" compact />'),
    'Food sub-view header must retain ScreenGuideHelpButton topic="customer_home"'
  );
});

check('2. Duplicate middle user-guide banner is completely removed from Customer Home', () => {
  assert.ok(
    !custIdx.includes('Visual User Guide Hub Entry Card'),
    'Customer Home must not contain Visual User Guide Hub Entry Card comment'
  );
  assert.ok(
    !custIdx.includes('คู่มือการใช้งานแอป Dumri (ภาพประกอบครบทุกหน้า)'),
    'Customer Home must not render the duplicate middle guide banner text'
  );
  assert.ok(
    !custIdx.includes('/user-guide?app=customer'),
    'Customer Home must rely on top ScreenGuideHelpButton instead of duplicate /user-guide?app=customer card'
  );
});

check('3. Sibling screens stay clean: profile/support retain links, Rider/Merchant have no duplicate middle banner', () => {
  assert.ok(
    custProfile.includes('/user-guide?app=customer'),
    'customer/profile.tsx should keep menu link to user guide'
  );
  assert.ok(
    custSupport.includes('/user-guide?app=customer'),
    'customer/support.tsx should keep support link to user guide'
  );
  assert.ok(
    !riderIdx.includes('Visual User Guide Hub Entry Card') &&
      !riderIdx.includes('คู่มือการใช้งานแอป Dumri (ภาพประกอบครบทุกหน้า)'),
    'rider/index.tsx must not have duplicate middle guide banner'
  );
  assert.ok(
    !merchIdx.includes('Visual User Guide Hub Entry Card') &&
      !merchIdx.includes('คู่มือการใช้งานแอป Dumri (ภาพประกอบครบทุกหน้า)'),
    'merchant/index.tsx must not have duplicate middle guide banner'
  );
});

check('4. OTA native dependency lock remains at exact 33 packages', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL PASS (${passed}/4) — test_v788_remove_duplicate_customer_home_guide_banner.js`);
