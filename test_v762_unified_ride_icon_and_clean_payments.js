#!/usr/bin/env node
/**
 * DUMRI v7.62 Verification Suite:
 * 1. Unified Ride Icon (`ServiceTileSvgIcon type="ride"`) draws BOTH Car + Motorcycle
 *    inside a single icon while preserving `bike` and `car` variants.
 * 2. Customer Home (`app/(customer)/index.tsx`) merges `เรียกวิน` + `เรียกรถยนต์` into a
 *    single `เรียกรถ` / `Transport` tile routing to `/ride` (gated by `rideEnabled`).
 * 3. `PromptPayQRCodeCard.tsx` and `PromptPaySlipUploader.tsx` remove verbose boilerplate
 *    (`EMVCo Validated`, long banking instructions, `JPG / PNG / WEBP`) while keeping
 *    iOS `Share.dismissedAction`, bilingual `useLanguage()`/`tr()`, and save-QR intact.
 * 4. `app/checkout.tsx` replaces duplicate delivery/payment modal rows with 1-tap inline
 *    payment cards (`พร้อมเพย์ QR` | `เงินสด`) while preserving COD ฿500 cap, Pick-up QR
 *    lock, phone QR probation, Multi-Shop bundle, DUMRI Coin redemption & unattended drop-off.
 * 5. All payment modals/summaries across `cart.tsx`, `order.tsx`, `ride.tsx`, `mart.tsx`,
 *    `laundry.tsx`, `laundry-order.tsx`, `customer/profile.tsx`, `rider/wallet.tsx` stay concise
 *    and keep official `<BankLogo bankId="PROMPTPAY" />`.
 * 6. `package.json` stays at 33 approved dependencies for OTA compatibility.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// [1/6] Unified Ride SVG icon (Car + Motorcycle)
const iconsSrc = read('src/components/CustomerGrabIcons.tsx');
assert.ok(iconsSrc.includes("'ride'"), 'ServiceTileSvgIcon type union must include "ride"');
assert.ok(iconsSrc.includes("if (type === 'ride')"), 'ServiceTileSvgIcon must render type="ride"');
assert.ok(
  iconsSrc.includes('Passenger Car (Right-Back)') &&
    iconsSrc.includes('Passenger Motorcycle / Scooter (Left-Front)'),
  'Unified ride SVG must draw both passenger car and motorcycle'
);
assert.ok(
  iconsSrc.includes("if (type === 'bike')") && iconsSrc.includes("if (type === 'car')"),
  'bike and car variants must remain intact for internal screens'
);
console.log('PASS [1/6]: Unified ride icon draws both car and motorcycle while keeping bike/car intact');

// [2/6] Customer Home single merged ride tile
const custHomeSrc = read('app/(customer)/index.tsx');
assert.ok(
  custHomeSrc.includes('<ServiceTileSvgIcon type="ride"') &&
    custHomeSrc.includes("router.push('/ride')") &&
    custHomeSrc.includes("tr('เรียกรถ', 'Transport')"),
  'Customer Home must render a single unified ride tile routing to /ride'
);
assert.ok(
  !custHomeSrc.includes("tr('เรียกวิน', 'Bike')") &&
    !custHomeSrc.includes("tr('เรียกรถยนต์', 'Car')"),
  'Customer Home must NOT render duplicate separate bike/car tiles'
);
console.log('PASS [2/6]: Customer Home merges bike + car tiles into one Transport tile');

// [3/6] Clean PromptPayQRCodeCard & PromptPaySlipUploader
const qrCardSrc = read('src/components/PromptPayQRCodeCard.tsx');
for (const clutter of [
  'EMVCo Validated',
  'ยอดที่ต้องชำระ (ผูกกับ QR อัตโนมัติ):',
  'KBank, SCB, KTB, BBL',
  'footerInstruction',
]) {
  assert.ok(!qrCardSrc.includes(clutter), `PromptPayQRCodeCard must remove clutter: ${clutter}`);
}
assert.ok(qrCardSrc.includes('headerAmountPill') && qrCardSrc.includes('Share.dismissedAction'));
assert.ok(qrCardSrc.includes('useLanguage') && qrCardSrc.includes('tr('));

const slipSrc = read('src/components/PromptPaySlipUploader.tsx');
for (const clutter of ['JPG / PNG / WEBP', 'ห้ามตัด QR มุมขวาล่าง', 'บังคับแนบ']) {
  assert.ok(!slipSrc.includes(clutter), `PromptPaySlipUploader must remove clutter: ${clutter}`);
}
assert.ok(slipSrc.includes('useLanguage') && slipSrc.includes('tr(') && slipSrc.includes('height: 132'));
console.log('PASS [3/6]: PromptPayQRCodeCard & PromptPaySlipUploader are compact, clean, and bilingual');

// [4/6] Checkout 1-tap inline payment cards & business invariants
const checkoutSrc = read('app/checkout.tsx');
for (const removed of [
  'showPaymentModal',
  'รูปแบบการจัดส่ง (คิดตามระยะทาง)',
  'เปลี่ยนช่องทางการชำระเงิน',
  'กฎการรับเองที่ร้าน (Grab Standard):',
]) {
  assert.ok(!checkoutSrc.includes(removed), `checkout.tsx must remove redundant block: ${removed}`);
}
for (const required of [
  'paymentInlineRow',
  'paymentInlineCard',
  'bankId="PROMPTPAY"',
  'isCashDisabled',
  'isOverCashLimit',
  'isCashRestrictedAfterUnban',
  'redeemCoinsOnOrder',
  'useCoin',
  'MultiShopAddOnModal',
  "handoverMode === 'dropoff_chat'",
  '[ฝากวาง-ส่งรูปแชท:',
]) {
  assert.ok(checkoutSrc.includes(required), `checkout.tsx missing required invariant: ${required}`);
}
console.log('PASS [4/6]: Checkout uses 1-tap inline payment cards with all business rules preserved');

// [5/6] Payment copy concise across all sibling screens
assert.ok(!read('app/cart.tsx').includes('ไม่เกี่ยวกับไรเดอร์'));
assert.ok(!read('app/order.tsx').includes('ไม่ต้องโอนเงินซ้ำ ระบบได้รับสลิปของคุณแล้ว เมื่อแอดมินยืนยันยอด'));
assert.ok(read('app/order.tsx').includes('bankId="PROMPTPAY"'));
assert.ok(!read('app/ride.tsx').includes('กรุณาสแกนชำระเงินและแนบสลิปเพื่อให้ระบบตรวจอัตโนมัติ'));
assert.ok(!read('app/mart.tsx').includes('สแกนโอนและแนบสลิปเพื่อให้ระบบตรวจอัตโนมัติและยืนยันออเดอร์'));
assert.ok(!read('app/laundry.tsx').includes('กดสั่งแล้วงานเข้าคนซักทันที พร้อมเปิด QR พร้อมเพย์ให้สแกนจ่ายผ่านระบบได้เลย'));
assert.ok(read('app/laundry-order.tsx').includes('${order.order_no}-DIFF') && read('app/laundry-order.tsx').includes('extraDiffAmount'));
assert.ok(!read('app/(customer)/profile.tsx').includes('โอนตรงตามยอดบิล ตรวจสลิปอัตโนมัติใน 1–3 วินาที'));
assert.ok(!read('app/(rider)/wallet.tsx').includes('ห้ามใช้สลิปเดิมซ้ำ'));
console.log('PASS [5/6]: Concise payment copy verified across cart, order, ride, mart, laundry, profile & rider wallet');

// [6/6] OTA native dependency lock
const pkg = JSON.parse(read('package.json'));
assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33, 'package.json must stay at 33 dependencies');
console.log('PASS [6/6]: package.json OTA compatibility preserved (33 deps)');

console.log('V762_ASSERTIONS_PASSED (6/6)');
