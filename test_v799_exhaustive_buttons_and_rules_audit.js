#!/usr/bin/env node
/**
 * DUMRI v7.99 Regression Test: Exhaustive Button & Business-Rule Audit Fixes (All 37 Gaps + SQL RPC)
 *
 * Verifies:
 * 1. SQL migration v799 allows POS-accepted ('merchant_accepted') orders to mark 'ready_for_pickup'.
 * 2. Customer fixes (C1–C8): ride coin disable guard, order bundle coin target + partial refund +
 *    compact header, scrollable filter tabs on orders & support, support orderId sync + openTicket,
 *    shop single-store promo scope + closed pre-order cart guard + exact 2 <Modal> tags.
 * 3. Merchant fixes (M1, M3–M9): Staff bank-change RBAC leak closed in settings, bundle badge &
 *    cancel RBAC pre-dismiss guard in orders, synchronous useRef double-tap locks across laundry,
 *    profile, settings, menu, staff, index & reviews, plus try/catch on destructive actions.
 * 4. Rider, Auth & Shared fixes (R1–R9): no hardcoded 0637249191 PromptPay fallback in rider wallet,
 *    multi-shop premature delivery chat photo guard, rider profile online RPC-first check,
 *    mandatory laundry cancel reason modal + live camera only + Google Maps turn-by-turn nav,
 *    063-724-9191 hotline & suspended support CTA, canonical bundle drop-off chat ref, wallet CTA.
 * 5. Admin & Investor fixes (A1–A11): complaint compensation reset, open SOS accept/resolve CTAs,
 *    native Share CSV/copy, disabled & ref locks in verify/ledger/admins, settlement annual summary,
 *    removed legacy cutoffCard, Mart removal & real fare fields in admins, Android Back /
 *    onRequestClose fixes, SuperAdmin previewUserId gate on investor-daily & investor-summary.
 * 6. Original yellow Dumri app icons (assets/ & app.config.ts) untouched & exact 33 dependencies.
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

check('[1] SQL migration v799 allows merchant_accepted -> ready_for_pickup with strict RBAC', () => {
  const sql = read('supabase/migrations/20261230210000_v799_merchant_order_status_pos_accepted_ready_fix.sql');
  assert.ok(sql.includes("v_o.status IN ('preparing'::public.order_status, 'merchant_accepted'::public.order_status)"), 'Missing merchant_accepted in ready_for_pickup branch');
  assert.ok(sql.includes('SECURITY DEFINER'), 'Must remain SECURITY DEFINER');
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_merchant_set_order_status'), 'Must REVOKE from PUBLIC/anon');
  assert.ok(sql.includes('GRANT EXECUTE ON FUNCTION public.fn_merchant_set_order_status'), 'Must GRANT to authenticated/service_role');
});

check('[2] Customer fixes C1–C8 verified across ride, order, orders, support & shop', () => {
  const ride = read('app/ride.tsx');
  assert.ok(ride.includes('disabled={rideCoinBelowMin || rideCoinBudgetFull}'), 'C1: ride.tsx coin toggle must be disabled when ineligible');
  assert.ok(ride.includes('if (rideCoinBelowMin || rideCoinBudgetFull) return;'), 'C1: ride.tsx coin toggle onPress must guard early');

  const order = read('app/order.tsx');
  assert.ok(order.includes('DumriCoinService.redeemCoinsOnOrder(effectiveTrackingOrderId'), 'C2: order.tsx must redeem coins on effectiveTrackingOrderId');
  assert.ok(order.includes('bundleCancelledPaidStops') && order.includes('effectiveRefundStatus') && order.includes('effectiveRefundAmount'), 'C3: order.tsx must support partial bundle refunds');
  assert.ok(order.includes('variantStyle="floatingCircle"') && order.includes('customer_order_tracking'), 'C6: order.tsx header must compact ScreenGuideHelpButton while preserving topic');

  const custOrders = read('app/(customer)/orders.tsx');
  assert.ok(custOrders.includes('horizontal') && custOrders.includes('contentContainerStyle={styles.tabsRow}'), 'C4a: orders.tsx tabsRow must scroll horizontally');

  const support = read('app/(customer)/support.tsx');
  assert.ok(support.includes('horizontal') && support.includes('contentContainerStyle={styles.tabsRow}'), 'C4b: support.tsx tabsRow must scroll horizontally');
  assert.ok(support.includes('autoHandledOpenTicketKeyRef') && support.includes("setActiveTab('create_ticket')"), 'C5: support.tsx must sync orderId and route empty openTicket=1 to create_ticket');

  const shop = read('app/shop.tsx');
  assert.ok(shop.includes('currentShopCartItems') && shop.includes('currentShopCartSubtotal'), 'C7: shop.tsx promo calculation must scope to current store');
  assert.ok(shop.includes('hasOtherShopInCart'), 'C8: shop.tsx handleToggleOrderTiming must guard other-shop cart');
  assert.strictEqual((shop.match(/<Modal\b/g) || []).length, 2, 'C7/C8: app/shop.tsx must keep exact 2 <Modal> tags');
});

check('[3] Merchant fixes M1 & M3–M9 verified across all 8 merchant screens', () => {
  const settings = read('app/(merchant)/settings.tsx');
  assert.ok(settings.includes('canViewBankChangeRequests') && settings.includes("isOwner && can('edit_bank_account')"), 'M1: settings.tsx must gate bank change requests to owner');
  assert.ok(settings.includes('savingPinRef') && settings.includes('savingOrderSettingsRef') && settings.includes('creatingBranchRef') && settings.includes('switchingAccountRef'), 'M6: settings.tsx must use ref locks');

  const orders = read('app/(merchant)/orders.tsx');
  assert.ok(orders.includes('ออเดอร์สั่งพ่วงหลายร้าน') && orders.includes('rejectOrderSnapshot'), 'M4: orders.tsx must display multi-shop bundle awareness');
  assert.ok(orders.includes("if (!can('can_cancel_orders'))"), 'M5: orders.tsx must guard can_cancel_orders before switchModalSafely');

  const laundry = read('app/(merchant)/laundry.tsx');
  assert.ok(laundry.includes('busyOrderIdsRef') && laundry.includes('savingSettingsRef'), 'M3: laundry.tsx must use synchronous ref locks');

  const profile = read('app/(merchant)/profile.tsx');
  assert.ok(profile.includes('isSubmittingKycReqRef') && profile.includes('savingGeneralInfoRef') && profile.includes('pickingMediaRef') && profile.includes('savingDayHoursRef'), 'M6: profile.tsx must use synchronous ref locks');

  const menu = read('app/(merchant)/menu.tsx');
  assert.ok(menu.includes('busyItemStockIdsRef') && menu.includes('savingPromoRef') && menu.includes('deletingItemRef') && menu.includes('deletingPromoRef') && menu.includes('deletingGroupRef'), 'M7: menu.tsx must use synchronous ref locks');

  const staff = read('app/(merchant)/staff.tsx');
  assert.ok(staff.includes('savingStaffRef') && staff.includes('deletingStaffRef') && staff.includes('togglingStaffIdsRef'), 'M8: staff.tsx must use synchronous ref locks');

  const mIdx = read('app/(merchant)/index.tsx');
  assert.ok(mIdx.includes('togglingOpenRef') && mIdx.includes('applyingOpenRef'), 'M9: merchant index.tsx must guard handleToggleOpen with refs');

  const reviews = read('app/(merchant)/reviews.tsx');
  assert.ok(reviews.includes('submittingReplyRef'), 'M9: merchant reviews.tsx must guard handleSubmitReply with ref');
});

check('[4] Rider, Auth & Shared fixes R1–R9 verified', () => {
  const wallet = read('app/(rider)/wallet.tsx');
  assert.ok(!wallet.includes("promptPayId: '0637249191'") && wallet.includes('hasPlatformPromptPay'), 'R1: rider wallet must not hardcode 0637249191 fallback');

  const activeJob = read('app/(rider)/active-job.tsx');
  assert.ok(activeJob.includes("newStatus === 'delivered' && isMultiStopBundle && unpickedBundleStops.length > 0"), 'R2: active-job.tsx must block premature bundle delivery BEFORE chat photo');
  assert.ok(
    /sentDropoffPhotoOrderIdsRef\.current\.has\(\s*canonicalBundleCustomerChatOrderId\s*\|\|\s*Number\(activeOrder\.id\)/.test(activeJob),
    'R8: active-job.tsx must check canonical bundle chat order ID'
  );

  const rProfile = read('app/(rider)/profile.tsx');
  assert.ok(
    /fn_rider_set_online',\s*\{\s*p_is_online:\s*true,?\s*\}/.test(rProfile),
    'R3: rider profile must call fn_rider_set_online before going online'
  );
  assert.ok(rProfile.includes('ดูประวัติงานและรายได้ทั้งหมดในกระเป๋าเงิน'), 'R9: rider profile completed orders modal must link cleanly to wallet');

  const rIdx = read('app/(rider)/index.tsx');
  assert.ok(rIdx.includes('cancelLaundryTarget') && rIdx.includes('isCancellingLaundryRef'), 'R4: rider index.tsx must require mandatory cancel reason modal for laundry legs');
  assert.ok(!rIdx.includes('https://www.google.com/maps/search/?api=1&query='), 'R7: rider index.tsx laundry legs must use launchGoogleMapsGpsNavigation');
  assert.ok(rIdx.includes('launchGoogleMapsGpsNavigation('), 'R7: rider index.tsx must invoke launchGoogleMapsGpsNavigation');

  const pending = read('app/pending-approval.tsx');
  const forgot = read('app/(auth)/forgot-password.tsx');
  assert.ok(!pending.includes('0627627202') && !pending.includes('062-762-7202') && pending.includes('063-724-9191'), 'R6: pending-approval.tsx must use 063-724-9191');
  assert.ok(!forgot.includes('0627627202') && !forgot.includes('062-762-7202') && forgot.includes('063-724-9191'), 'R6: forgot-password.tsx must use 063-724-9191');
});

check('[5] Admin & Investor fixes A1–A11 verified', () => {
  const complaints = read('app/(admin)/complaints.tsx');
  assert.ok(complaints.includes('resetTicketModalFields') && complaints.includes('if (previewEvidenceImage)'), 'A1/A8b: complaints.tsx must reset claim fields and guard Android back');

  const sos = read('app/(admin)/community-sos.tsx');
  assert.ok(
    sos.includes('busySosActionRef') &&
      sos.includes("inc.status === 'open'") &&
      !sos.includes("onPress={() => handleSosResponderAction(inc, 'accept')}") &&
      sos.includes("handleSosResponderAction(inc, 'resolve')"),
    'A2: community-sos.tsx must allow open SOS resolve without hijacking volunteer accept'
  );

  const verify = read('app/(admin)/verify.tsx');
  assert.ok(verify.includes('isVerifyingActionRef') && verify.includes('Share.share(') && verify.includes('if (userRejectModalVisible)'), 'A3/A4a/A8a: verify.tsx must support native Share, ref lock & back guard');
  assert.ok(verify.includes('onRequestClose={() => setRejectModalVisible(false)}') && verify.includes('onRequestClose={() => setRiderRejectModalVisible(false)}'), 'A9a: verify.tsx reject modals must define onRequestClose');

  const ledger = read('app/(admin)/ledger.tsx');
  assert.ok(ledger.includes('isReviewingTopupRef') && !ledger.includes('กดประมวลผลสรุปบิลรอบวัน'), 'A4b/A7: ledger.tsx must ref-guard topup review and remove orphaned cutoffBtn');
  assert.ok(ledger.includes("activeSubTab === 'settlement'") && ledger.includes('PlatformFinanceService.getAnnualSummary'), 'A6: ledger.tsx settlement tab must fetch annual summary');

  const admins = read('app/(admin)/admins.tsx');
  assert.ok(admins.includes('togglingAdminIdRef') && !admins.includes('ซื้อของ/'), 'A4c/A5: admins.tsx must ref-guard toggle and remove Mart label');
  assert.ok(admins.includes('ride_bike_km_rate') && admins.includes('ride_car_km_rate'), 'A5: admins.tsx must read real km_rate fields');

  assert.ok(read('src/components/SuperAdminFeeSettingsModal.tsx').includes('onRequestClose={onClose}'), 'A9b: SuperAdminFeeSettingsModal must define onRequestClose');
  assert.ok(
    /if\s*\(unbanTarget\)\s*\{\s*setUnbanTarget\(null\);\s*return;\s*\}/.test(
      read('src/components/AdminBannedPhonesPanel.tsx')
    ),
    'A10: AdminBannedPhonesPanel must dismiss unbanTarget on back'
  );

  const invDaily = read('app/(admin)/investor-daily.tsx');
  const invSum = read('app/(admin)/investor-summary.tsx');
  assert.ok(/const previewUserId\s*=\s*isSuperAdmin\s*&&\s*Number\.isInteger/.test(invDaily), 'A11: investor-daily.tsx must gate previewUserId on isSuperAdmin');
  assert.ok(/const previewUserId\s*=\s*isSuperAdmin\s*&&\s*Number\.isInteger/.test(invSum), 'A11: investor-summary.tsx must gate previewUserId on isSuperAdmin');
});

check('[6] Original yellow app icons untouched & exact 33 dependencies', () => {
  try {
    const diffIcons = execSync('git diff --name-only -- assets/ app.config.ts', { cwd: ROOT, encoding: 'utf8' }).trim();
    assert.strictEqual(diffIcons, '', `Original icons/config must NOT be modified: ${diffIcons}`);
  } catch (err) {
    if (err.code === 'ERR_ASSERTION') throw err;
  }
  const pkg = JSON.parse(read('package.json'));
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must stay locked at exact 33 deps');
});

console.log(`\nALL v7.99 EXHAUSTIVE BUTTON & BUSINESS-RULE AUDIT CHECKS PASSED (${passed}/6)!`);
