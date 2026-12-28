const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const orderPath = path.join(ROOT, 'app', 'order.tsx');
const laundryOrderPath = path.join(ROOT, 'app', 'laundry-order.tsx');
const pkgPath = path.join(ROOT, 'package.json');

const orderSrc = fs.readFileSync(orderPath, 'utf8');
const laundrySrc = fs.readFileSync(laundryOrderPath, 'utf8');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

check('Duplicate prominentCancelCard and "กดยกเลิกคำสั่งซื้อได้ฟรี" title are removed from app/order.tsx', () => {
  assert.ok(!orderSrc.includes('prominentCancelCard'), 'prominentCancelCard must be removed');
  assert.ok(!orderSrc.includes('prominentCancelActionBtn'), 'prominentCancelActionBtn must be removed');
  assert.ok(!orderSrc.includes('prominentCancelHeaderRow'), 'prominentCancelHeaderRow must be removed');
  assert.ok(!orderSrc.includes('prominentCancelBadge'), 'prominentCancelBadge must be removed');
  assert.ok(!orderSrc.includes('prominentCancelTitle'), 'prominentCancelTitle must be removed');
  assert.ok(!orderSrc.includes('prominentCancelSub'), 'prominentCancelSub must be removed');
  assert.ok(!orderSrc.includes('prominentCancelActionText'), 'prominentCancelActionText must be removed');
  assert.ok(
    !orderSrc.includes("tr('กดยกเลิกคำสั่งซื้อได้ฟรี', 'Free Cancellation')"),
    'Duplicate card title "กดยกเลิกคำสั่งซื้อได้ฟรี" must be removed'
  );
  const preModalSrc = orderSrc.split('{/* Cancel Order Modal */}')[0] || orderSrc;
  assert.ok(
    !preModalSrc.includes('กดยกเลิกคำสั่งซื้อได้ฟรี'),
    'No "กดยกเลิกคำสั่งซื้อได้ฟรี" text should remain on the order summary screen outside the confirm modal'
  );
});

check('Upper canCancelNoticeRow and statusCancelBtn remain with non-overlapping layout guards', () => {
  assert.ok(orderSrc.includes('styles.canCancelNoticeRow'), 'canCancelNoticeRow must remain inside statusCard');
  assert.ok(orderSrc.includes('styles.statusCancelBtn'), 'statusCancelBtn must remain inside statusCard');
  assert.ok(
    /flex:\s*1,\s*minWidth:\s*0,\s*marginRight:\s*10/.test(orderSrc),
    'canCancelNoticeRow text container must set minWidth: 0 to prevent narrow-screen overlap'
  );
  const rowStyleMatch = orderSrc.match(/canCancelNoticeRow:\s*\{[\s\S]*?\n\s*\},/);
  assert.ok(rowStyleMatch && /gap:\s*8/.test(rowStyleMatch[0]), 'canCancelNoticeRow style must include gap: 8');
  const btnStyleMatch = orderSrc.match(/statusCancelBtn:\s*\{[\s\S]*?\n\s*\},/);
  assert.ok(
    btnStyleMatch && /flexShrink:\s*0/.test(btnStyleMatch[0]) && /alignSelf:\s*'center'/.test(btnStyleMatch[0]),
    'statusCancelBtn style must include flexShrink: 0 and alignSelf: center'
  );
  const footerTextMatch = orderSrc.match(/cancelOrderBtnText:\s*\{[\s\S]*?\n\s*\},/);
  assert.ok(
    footerTextMatch && /textAlign:\s*'center'/.test(footerTextMatch[0]),
    'cancelOrderBtnText style must include textAlign: center'
  );
});

check('handleOpenMainCancelModal preserves multi-shop bundle cancel scope and wires to both cancel triggers', () => {
  const fnMatch = orderSrc.match(/const handleOpenMainCancelModal = \(\) => \{[\s\S]*?\n\s*\};/);
  assert.ok(fnMatch, 'handleOpenMainCancelModal must exist in app/order.tsx');
  assert.ok(fnMatch[0].includes('setBundleCancelScope('), 'must initialize bundleCancelScope');
  assert.ok(fnMatch[0].includes('setBundleCancelTargetId('), 'must initialize bundleCancelTargetId');
  assert.ok(fnMatch[0].includes('setShowCancelModal(true)'), 'must open cancel modal');

  const wiredCount = (orderSrc.match(/onPress=\{handleOpenMainCancelModal\}/g) || []).length;
  assert.strictEqual(
    wiredCount,
    2,
    `Expected both statusCancelBtn and cancelOrderBtn to wire onPress={handleOpenMainCancelModal}, found ${wiredCount}`
  );
  assert.ok(
    !orderSrc.includes('onPress={() => setShowCancelModal(true)}'),
    'No raw setShowCancelModal(true) onPress bypass should remain in app/order.tsx'
  );
});

check('Sibling app/laundry-order.tsx has a single cancel button and package.json stays at 33 deps', () => {
  const laundryCancelBtns = (laundrySrc.match(/styles\.cancelOrderBtn\b/g) || []).length;
  assert.strictEqual(
    laundryCancelBtns,
    1,
    `Expected 1 cancel button in app/laundry-order.tsx, found ${laundryCancelBtns}`
  );
  assert.ok(
    laundrySrc.includes("order.status === 'pending_washer'"),
    'app/laundry-order.tsx must restrict cancel to pending_washer'
  );
  const depCount = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(depCount, 33, `package.json dependencies must remain 33 for OTA, found ${depCount}`);
});

console.log(`\nALL PASS (${passed}/4) — test_v769_remove_duplicate_order_cancel_card.js`);
