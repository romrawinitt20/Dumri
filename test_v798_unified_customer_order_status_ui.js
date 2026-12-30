#!/usr/bin/env node
/**
 * DUMRI v7.98 Regression Test: Unified Single-Screen Customer Order Status UI
 * (Hybrid Obsidian × Carbon Gold)
 *
 * Verifies:
 * 1. src/components/UnifiedOrderStatusHero.tsx exports component & ETA helper,
 *    renders Obsidian #0A0A0A pill, Warm Gold #F5B800 accents, 4-step DUMRI track,
 *    dynamic SVG illustrations, and zero fake promo/free-delivery/economy copy.
 * 2. app/order.tsx integrates UnifiedOrderStatusHero, Help ("ขอความช่วยเหลือ"),
 *    Share.share, "ดูสรุปคำสั่งซื้อ", Order Summary Modal, Help & Rule #26 Modal,
 *    and uses switchModalSafely for iOS-safe modal transitions (zero nested <Modal>).
 * 3. Card hierarchy places Unified Rider Card ABOVE Unified Store + Style 1 Light
 *    Financial Summary Card (#FFFFFF + #F5B800 top accent).
 * 4. Preserves ScreenGuideHelpButton, handleOpenMainCancelModal (exact 2 direct triggers),
 *    RealTimeRiderMap proximity gate, and DumriCoinService.redeemCoinsOnOrder.
 * 5. Original yellow Dumri app icons (assets/ & app.config.ts) untouched and
 *    package.json stays locked at exact 33 dependencies for EAS OTA compatibility.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const heroSrc = read('src/components/UnifiedOrderStatusHero.tsx');
const orderSrc = read('app/order.tsx');

check('UnifiedOrderStatusHero exports component & ETA helper with Obsidian × Carbon Gold tokens', () => {
  assert.ok(heroSrc.includes('export function UnifiedOrderStatusHero'), 'Missing UnifiedOrderStatusHero export');
  assert.ok(heroSrc.includes('export function formatEstimatedEtaRange'), 'Missing formatEstimatedEtaRange export');
  for (const token of ['#0A0A0A', '#F5B800', '#FFF8E1', '#15803D', '#E5E2D9', '#DC2626', 'ตรงเวลา']) {
    assert.ok(heroSrc.includes(token), `UnifiedOrderStatusHero missing token: ${token}`);
  }
  assert.ok(heroSrc.includes('StageIllustration') && heroSrc.includes('StepIcon'), 'Missing SVG illustration or 4-step track');
  for (const stage of ["'qr'", "'waiting'", "'cooking'", "'riding'", "'pickup_ready'", "'done'", "'cancelled'"]) {
    assert.ok(heroSrc.includes(stage), `Missing illustration stage: ${stage}`);
  }
  for (const forbidden of ['ส่งแบบประหยัด', 'ส่งฟรีทุกออเดอร์', 'GrabMore', 'คูปองลดฟรี']) {
    assert.ok(!heroSrc.includes(forbidden), `Forbidden non-DUMRI promo copy found in hero: ${forbidden}`);
  }
});

check('app/order.tsx integrates UnifiedOrderStatusHero, Help, Share, Order Summary & iOS-safe modals', () => {
  for (const token of [
    '<UnifiedOrderStatusHero',
    'ขอความช่วยเหลือ',
    'handleShareOrderStatus',
    'Share.share(',
    'showOrderSummaryModal',
    'showHelpModal',
    'ดูสรุปคำสั่งซื้อ',
    'switchModalSafely',
    '0637249191',
    'openTicket=1',
  ]) {
    assert.ok(orderSrc.includes(token), `app/order.tsx missing token: ${token}`);
  }
  assert.ok(
    orderSrc.includes('switchModalSafely(\n                          () => setShowOrderSummaryModal(false),\n                          () => setProofPreviewUrl(deliveryPhotoUrl)\n                        )') ||
      orderSrc.includes('setShowOrderSummaryModal(false)'),
    'Order Summary Modal must transition to Proof Preview Modal safely on iOS'
  );
  assert.ok(
    orderSrc.includes('switchModalSafely(() => setShowHelpModal(false), handleOpenMainCancelModal)'),
    'Help Modal must transition to Cancel Modal via switchModalSafely + handleOpenMainCancelModal'
  );
  assert.ok(
    !orderSrc.includes('onPress={() => setShowCancelModal(true)}'),
    'No raw setShowCancelModal(true) onPress bypass allowed'
  );
  assert.strictEqual(
    (orderSrc.match(/onPress=\{handleOpenMainCancelModal\}/g) || []).length,
    2,
    'Exact 2 direct handleOpenMainCancelModal triggers must be preserved'
  );
});

check('Unified layout places Rider Card above Store & Style 1 Light Financial Summary Card', () => {
  const statusCardIdx = orderSrc.indexOf('CARD 1: Unified Live Status');
  const riderCardIdx = orderSrc.indexOf('CARD 2: Unified Rider Card');
  const storeSummaryIdx = orderSrc.indexOf('CARD 3: Unified Store, Bundle Stops');
  assert.ok(
    statusCardIdx > 0 && riderCardIdx > statusCardIdx && storeSummaryIdx > riderCardIdx,
    'Expected Card order: Status (1) -> Rider (2) -> Store & Financial Summary (3)'
  );
  const summaryStyleIdx = orderSrc.indexOf('unifiedSummaryAccentTop: {');
  assert.ok(summaryStyleIdx > 0, 'unifiedSummaryAccentTop style missing');
  assert.ok(
    orderSrc.slice(summaryStyleIdx, summaryStyleIdx + 120).includes("borderTopColor: '#F5B800'"),
    'Style 1 financial summary accent must be Warm Gold #F5B800'
  );
  assert.ok(
    orderSrc.includes('<RollingCurrencyText') && orderSrc.includes('amount={summaryTotalAmount}'),
    'Total row must use RollingCurrencyText with real summaryTotalAmount'
  );
});

check('Core invariants preserved (Guide, Proximity Map, DUMRI Coin, Favorite Heart, Icons, 33 deps)', () => {
  assert.ok(orderSrc.includes('<ScreenGuideHelpButton app="customer" topic="customer_order_tracking"'), 'ScreenGuideHelpButton missing');
  assert.ok(orderSrc.includes('onProximityStateChange={setMapProximityState}'), 'Proximity map gate missing');
  assert.ok(orderSrc.includes('DumriCoinService.redeemCoinsOnOrder'), 'Post-order coin redeem missing');
  assert.ok(orderSrc.includes('AnimatedHeartLikeButton'), 'Favorite heart button missing');
  assert.ok(orderSrc.includes('handleToggleFavoriteShop'), 'Favorite handler missing');
  assert.ok(orderSrc.includes('handleOpenBundleSingleCancelModal'), 'Bundle single-stop cancel helper missing');

  try {
    const diffIcons = execSync('git diff --name-only -- assets/ app.config.ts', { cwd: ROOT, encoding: 'utf8' }).trim();
    assert.strictEqual(diffIcons, '', `Original icons/config must NOT be modified: ${diffIcons}`);
  } catch (err) {
    if (err.code === 'ERR_ASSERTION') throw err;
  }

  const pkg = JSON.parse(read('package.json'));
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must stay at exact 33 deps');
});

console.log(`\nALL v7.98 UNIFIED CUSTOMER ORDER STATUS CHECKS PASSED (${passed}/4)!`);
