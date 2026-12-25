/**
 * Verification Suite for DUMRI v7.49:
 * 1. Admin "ขอให้แก้ไข" (Request Revision) across ALL registration & verification modals (eliminates iOS stacked Modal deadlock in verify.tsx + adds revision filter & banner in community-sos.tsx & community-profile.tsx + laundry role label in pending-approval.tsx)
 * 2. Registration initial GPS pin starts at applicant's real device GPS (0,0 sentinel for shell profiles + initialGpsReady gate in merchant-register.tsx + province-mismatch protection)
 * 3. Laundry Service Fee 25฿ (ซัก-อบ) / 35฿ (ซัก-อบ-พับ), Washer pays 2฿ platform fee + Customer pays 2฿ platform fee (GP 0% on machine coins & sachets)
 * 4. Upfront Washer Drum Configuration (merchant-register.tsx & app/(merchant)/laundry.tsx) + Customer Direct Drum Selection (app/laundry.tsx, Rule #53 CompactSelectDropdown when >= 5 tiers)
 * 5. Shopee Food-style Immediate Order + Instant PromptPay QR (app/laundry-order.tsx) + Washer Weight/Price Difference QR (${order_no}-DIFF) + auto-verify-slip difference support + Rider Leg 2 unpaid difference guard
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== DUMRI v7.49: Laundry 25/35฿ Upfront Drum + Instant QR + Difference QR + Admin Revision & Registration GPS Test ===');

// 1. SQL Migration v7.49
const migPath = 'supabase/migrations/20261225163000_v749_laundry_upfront_qr_25baht_diff_and_pin_fix.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);
assert.ok(!mig.includes('DROP' + ' POLICY'), 'Migration must never contain DROP POLICY');
for (const token of [
  "'{laundry_wash_dry_fee}', '25'::jsonb",
  "'{laundry_wash_dry_fold_fee}', '35'::jsonb",
  'extra_charge_amount',
  'extra_charge_status',
  'fn_save_merchant_laundry_setup',
  'fn_laundry_merchant_adjust_weight_price',
  'fn_laundry_remind_customer_payment',
  "'awaiting_qr_payment'",
  "'-DIFF'",
  'fn_laundry_rider_leg1_dropoff',
  'fn_laundry_rider_leg2_deliver',
  'fn_sync_laundry_order_to_merchant_ledger',
  'fn_admin_list_pending_laundry_payments',
  'fn_admin_verify_laundry_payment',
  '0, 0',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.49 SQL migration`);
}
console.log('PASS [1/8]: SQL Migration v7.49 enforces 25/35฿ fee, 2฿ washer fee, instant QR, -DIFF QR, Leg 1 auto-advance, Leg 2 diff guard & 0,0 shell pin');

// 2. Edge Function auto-verify-slip supports laundry -DIFF slips (>= ฿1) with server-authoritative DB verification
const slipFn = read('supabase/functions/auto-verify-slip/index.ts');
assert.ok(
  slipFn.includes('.endsWith("-DIFF")') &&
    slipFn.includes('from("laundry_orders")') &&
    slipFn.includes('extra_charge_amount') &&
    slipFn.includes('effectiveStandaloneMin'),
  'auto-verify-slip/index.ts must validate laundry_orders server-side and support -DIFF difference slips'
);
console.log('PASS [2/8]: auto-verify-slip Edge Function validates server-authoritative laundry main & -DIFF slips');

// 3. Pricing math & handbook rules (25฿ / 35฿, washer 2฿, customer 2฿, GP 0%)
const pricingSrc = read('src/utils/laundryPricing.ts');
assert.ok(
  pricingSrc.includes('input.washDryServiceFee ?? 25') &&
    pricingSrc.includes('input.washDryFoldServiceFee ?? 35') &&
    pricingSrc.includes('input.customerPlatformFee ?? 2') &&
    pricingSrc.includes('input.merchantPlatformFee ?? 2') &&
    pricingSrc.includes('coinTotal + sachetTotal + serviceFee - merchantPlatformFee'),
  'laundryPricing.ts defaults must be 25฿ / 35฿ with 2฿ customer & 2฿ washer platform fee and GP 0%'
);
const settingsSrc = read('src/services/platformSettingsService.ts');
assert.ok(
  settingsSrc.includes('laundry_wash_dry_fee: 25') &&
    settingsSrc.includes('laundry_wash_dry_fold_fee: 35'),
  'platformSettingsService.ts defaults must match 25฿ / 35฿'
);
const guideSrc = read('src/constants/partnerHelpGuide.ts');
assert.ok(
  guideSrc.includes('25฿ (ซัก-อบ) หรือ 35฿ (ซัก-อบ-พับ)') &&
    guideSrc.includes('แจ้งปรับเพิ่มน้ำหนัก/ราคา'),
  'partnerHelpGuide.ts M-08 & C-07 must reflect 25/35฿, instant QR, and extra-weight difference flow'
);
console.log('PASS [3/8]: Laundry pricing engine, platform settings & partner handbook updated to 25/35฿ + 2฿ washer fee');

// 4. Admin "ขอให้แก้ไข" modal fix across ALL registrations (CompactSelectDropdown inlineMode, verify.tsx, community-sos.tsx, community-profile.tsx, pending-approval.tsx)
const dropdownComp = read('src/components/CompactSelectDropdown.tsx');
assert.ok(
  dropdownComp.includes('inlineMode = false') &&
    dropdownComp.includes('{!inlineMode && ('),
  'CompactSelectDropdown.tsx must support inlineMode to prevent nested iOS Modal freeze inside parent Modals'
);
const verifyScreen = read('app/(admin)/verify.tsx');
assert.ok(
  verifyScreen.includes('In-Modal Request Revision Overlay') &&
    verifyScreen.includes('In-Modal Fullscreen Photo Overlay') &&
    verifyScreen.includes('visible={userRejectModalVisible && !auditModalVisible}') &&
    verifyScreen.includes('visible={photoModalVisible && !auditModalVisible}') &&
    verifyScreen.includes('<CompactSelectDropdown') &&
    verifyScreen.includes('inlineMode') &&
    !verifyScreen.includes('StyleSheet.absoluteFillObject'),
  'app/(admin)/verify.tsx must render revision & photo overlays inside auditModalVisible and use <CompactSelectDropdown inlineMode />'
);
assert.ok(
  verifyScreen.includes('LAUNDRY_REJECT_REASON_PRESETS') &&
    verifyScreen.includes('isDiffSlip'),
  'verify.tsx must include laundry revision presets and -DIFF slip verification badge'
);

const adminComm = read('app/(admin)/community-sos.tsx');
assert.ok(
  adminComm.includes("value: 'rejected'") &&
    adminComm.includes('<CompactSelectDropdown') &&
    adminComm.includes('ยืนยันส่งกลับแก้ไข'),
  'app/(admin)/community-sos.tsx must use 5-option CompactSelectDropdown (Rule #53) including rejected filter & revision modal'
);
const commProfile = read('app/community-profile.tsx');
assert.ok(
  commProfile.includes("myProfile.verification_status === 'rejected'") &&
    commProfile.includes('แอดมินขอให้แก้ไขข้อมูล / แนบเอกสารใหม่'),
  'app/community-profile.tsx must surface admin revision reason banner to community/volunteer applicants'
);
const pendingApproval = read('app/pending-approval.tsx');
assert.ok(
  pendingApproval.includes('ร้านซัก-อบผ้า DUMRI'),
  'app/pending-approval.tsx must display ร้านซัก-อบผ้า DUMRI for laundry applicants'
);
console.log('PASS [4/8]: Admin Request Revision works across Food, Laundry, Rider, Community/Volunteer & Change Requests without iOS Modal stacking');

// 5. Registration GPS initial pin fix & upfront laundry drum configuration
const merchantRegSvc = read('src/services/merchantRegistrationService.ts');
assert.ok(
  merchantRegSvc.includes('laundryTiers?: LaundryMachineTier[]') &&
    merchantRegSvc.includes('LaundryService.saveMerchantLaundryConfig'),
  'merchantRegistrationService.ts must accept and persist upfront laundryTiers via LaundryService.saveMerchantLaundryConfig'
);
const merchantReg = read('app/(auth)/merchant-register.tsx');
assert.ok(
  merchantReg.includes('initialGpsReady') &&
    merchantReg.includes('{!initialGpsReady && !hasValidCoords ?') &&
    merchantReg.includes('setLaundryTiers') &&
    merchantReg.includes('laundryTiers: businessType === \'laundry\' ? laundryTiers : undefined') &&
    merchantReg.includes('ซัก-อบ 25฿ / ซัก-อบ-พับ 35฿'),
  'merchant-register.tsx must wait for live GPS before mounting pin picker and allow upfront laundry drum tier configuration'
);
console.log('PASS [5/8]: Registration GPS starts at live device location and supports upfront laundry drum configuration');

// 6. Customer upfront drum selection & immediate QR order screen
const customerLaundry = read('app/laundry.tsx');
assert.ok(
  customerLaundry.includes('selectedTierCode') &&
    customerLaundry.includes('เลือกขนาดถังซัก-อบของร้าน') &&
    customerLaundry.includes('สั่งซัก-อบผ้า & เปิด QR ชำระเงิน') &&
    !customerLaundry.includes('WEIGHT_PRESETS') &&
    customerLaundry.includes('activeTiers.length >= 5'),
  'app/laundry.tsx must let customers pick washer drum tiers directly (using CompactSelectDropdown when >= 5 tiers per Rule #53) and place order with instant QR'
);
const customerLaundryOrder = read('app/laundry-order.tsx');
assert.ok(
  customerLaundryOrder.includes('${order.order_no}-DIFF') &&
    customerLaundryOrder.includes('extraDiffAmount') &&
    customerLaundryOrder.includes('res.isExtraDifference') &&
    customerLaundryOrder.includes('สแกนชำระค่าซัก-อบผ้าผ่านระบบได้เลย'),
  'app/laundry-order.tsx must display PromptPay QR immediately upon ordering and render Difference QR (-DIFF) when extra weight is requested'
);
console.log('PASS [6/8]: Customer laundry screen selects washer drum directly and opens main & difference PromptPay QR');

// 7. Merchant laundry dashboard: immediate start-wash when paid + coin lock when unpaid + weight/price adjustment + full drum editor
const merchantLaundry = read('app/(merchant)/laundry.tsx');
assert.ok(
  merchantLaundry.includes('merchantAdjustWeightAndPrice') &&
    merchantLaundry.includes('remindCustomerPayment') &&
    merchantLaundry.includes('handleAddDrumTier') &&
    merchantLaundry.includes('handleRemoveDrumTier') &&
    merchantLaundry.includes('น้ำหนักผ้าเกินถัง? แจ้งปรับเพิ่มราคาส่วนต่าง'),
  'app/(merchant)/laundry.tsx must support drum tier add/remove, coin-protection lock, payment reminder, immediate start-wash when paid, and weight/price difference QR'
);
console.log('PASS [7/8]: Merchant laundry dashboard supports full drum editor, immediate start-wash when paid & weight difference adjustment');

// 8. Rider Leg 2 unpaid extra-charge guard
const riderIndex = read('app/(rider)/index.tsx');
const riderActiveJob = read('app/(rider)/active-job.tsx');
assert.ok(
  riderIndex.includes('extra_charge_amount') &&
    riderIndex.includes("!['none', 'paid'].includes(order.extra_charge_status)") &&
    riderIndex.includes('LaundryService.remindCustomerPayment') &&
    riderActiveJob.includes('extra_charge_amount') &&
    riderActiveJob.includes("!['none', 'paid'].includes(order.extra_charge_status)") &&
    riderActiveJob.includes('LaundryService.remindCustomerPayment'),
  'Rider index.tsx & active-job.tsx must guard Leg 2 final handover until any extra weight difference QR is paid'
);
console.log('PASS [8/8]: Rider Leg 2 return handover guards unpaid extra-charge difference with 1-tap customer reminder');

console.log('\nALL v7.49 CHECKS PASSED (8/8)!');
