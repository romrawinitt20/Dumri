#!/usr/bin/env node
/**
 * DUMRI v7.78 Verification Suite
 * Feature: Auto-switch closed store to Scheduled Pre-order (`สั่งล่วงหน้า`)
 *
 * Tests:
 *  1. Runtime behavior of pickEarliestScheduledSlot & resolveClosedShopScheduleAction (transpiled directly from TS)
 *  2. app/shop.tsx auto-switch effect, hoursLoadedShopId, closed 'now' alert + muted style, updated banner, v7.12 & v7.66 guards intact
 *  3. app/checkout.tsx live isMerchantOpen check, auto-switch effect, closed notice banner & 'now' guard
 *  4. app/cart.tsx scheduled summary strip + multi-shop gate & app/(customer)/index.tsx empty-cart scheduled reset
 *  5. OTA lock: package.json remains at exactly 33 dependencies & zero new <Modal> added
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadScheduledOrderModule() {
  const tsSrc = read('src/utils/scheduledOrder.ts');
  const transpiled = ts.transpileModule(tsSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: () => ({}),
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Boolean,
  };
  vm.runInNewContext(transpiled.outputText, sandbox, { filename: 'scheduledOrder.js' });
  return mod.exports;
}

const schedMod = loadScheduledOrderModule();
const shopSrc = read('app/shop.tsx');
const checkoutSrc = read('app/checkout.tsx');
const cartSrc = read('app/cart.tsx');
const homeSrc = read('app/(customer)/index.tsx');
const pkg = JSON.parse(read('package.json'));

function makeWeekSchedules(overrides = {}) {
  const days = [];
  for (let weekday = 0; weekday <= 6; weekday++) {
    days.push({
      weekday,
      label: String(weekday),
      shortLabel: String(weekday),
      is_open: true,
      open_time: '08:00',
      close_time: '17:00',
      ...(overrides[weekday] || {}),
    });
  }
  return days;
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}/5] ${name}`);
}

check('Runtime pickEarliestScheduledSlot & resolveClosedShopScheduleAction cover all 6 scenarios', () => {
  assert.strictEqual(typeof schedMod.pickEarliestScheduledSlot, 'function');
  assert.strictEqual(typeof schedMod.resolveClosedShopScheduleAction, 'function');

  const week = makeWeekSchedules();

  // 1. Closed shop + empty cart before today's last slot (Tue 07:30 -> Tue 09:00 earliest >= open+55 & >= now+60)
  const morningNow = new Date(2026, 11, 29, 7, 30, 0, 0);
  const d1 = schedMod.resolveClosedShopScheduleAction({
    merchantId: 12,
    isMerchantOpen: false,
    shopBuckets: [],
    currentMode: 'now',
    schedules: week,
    now: morningNow,
    lang: 'th',
  });
  assert.strictEqual(d1.action, 'auto_scheduled');
  assert.strictEqual(d1.dayOffset, 0);
  assert.strictEqual(d1.hasAnySlot, true);
  assert.ok(d1.slotIso);
  const d1Date = new Date(d1.slotIso);
  assert.strictEqual(d1Date.getHours(), 9);
  assert.strictEqual(d1Date.getMinutes(), 0);

  // 2. Closed shop + empty cart late at night (Tue 18:00 -> Wed 09:00)
  const nightNow = new Date(2026, 11, 29, 18, 0, 0, 0);
  const d2 = schedMod.resolveClosedShopScheduleAction({
    merchantId: 12,
    isMerchantOpen: false,
    shopBuckets: [],
    currentMode: 'now',
    schedules: week,
    now: nightNow,
    lang: 'th',
  });
  assert.strictEqual(d2.action, 'auto_scheduled');
  assert.strictEqual(d2.dayOffset, 1);
  assert.strictEqual(d2.hasAnySlot, true);
  const d2Date = new Date(d2.slotIso);
  assert.strictEqual(d2Date.getDate(), 30);
  assert.strictEqual(d2Date.getHours(), 9);
  assert.strictEqual(d2Date.getMinutes(), 0);

  // 3. Closed shop + existing cart from another open shop -> protect multi-shop cart
  const d3 = schedMod.resolveClosedShopScheduleAction({
    merchantId: 99,
    isMerchantOpen: false,
    shopBuckets: [{ merchantId: 12 }],
    currentMode: 'now',
    schedules: week,
    now: morningNow,
    lang: 'th',
  });
  assert.deepStrictEqual({ ...d3 }, { action: 'keep_for_multi_shop' });

  // 4. Open shop + empty cart with leftover 'scheduled' -> reset_to_now
  const d4 = schedMod.resolveClosedShopScheduleAction({
    merchantId: 12,
    isMerchantOpen: true,
    shopBuckets: [],
    currentMode: 'scheduled',
    schedules: week,
    now: morningNow,
    lang: 'th',
  });
  assert.deepStrictEqual({ ...d4 }, { action: 'reset_to_now' });

  // 5. Open shop + non-empty cart with intentional 'scheduled' -> noop
  const d5 = schedMod.resolveClosedShopScheduleAction({
    merchantId: 12,
    isMerchantOpen: true,
    shopBuckets: [{ merchantId: 12 }],
    currentMode: 'scheduled',
    schedules: week,
    now: morningNow,
    lang: 'th',
  });
  assert.deepStrictEqual({ ...d5 }, { action: 'noop' });

  // 6. Closed both today (Tue=2) and tomorrow (Wed=3) -> no slots available
  const closedTwoDays = makeWeekSchedules({
    2: { is_open: false },
    3: { is_open: false },
  });
  const d6 = schedMod.resolveClosedShopScheduleAction({
    merchantId: 12,
    isMerchantOpen: false,
    shopBuckets: [],
    currentMode: 'now',
    schedules: closedTwoDays,
    now: morningNow,
    lang: 'th',
  });
  assert.deepStrictEqual(
    { ...d6 },
    {
      action: 'auto_scheduled',
      dayOffset: 1,
      slotIso: null,
      hasAnySlot: false,
    }
  );
});

check('app/shop.tsx auto-switches closed store safely and preserves v7.12 & v7.66 guards', () => {
  assert.ok(shopSrc.includes('pickEarliestScheduledSlot'), 'shop.tsx must import pickEarliestScheduledSlot');
  assert.ok(shopSrc.includes('resolveClosedShopScheduleAction'), 'shop.tsx must import resolveClosedShopScheduleAction');
  assert.ok(shopSrc.includes('hoursLoadedShopId'), 'shop.tsx must wait for merchantHours before auto-switching');
  assert.ok(shopSrc.includes('autoScheduleAppliedKeyRef'), 'shop.tsx must guard against overriding manual tab toggle');
  assert.ok(shopSrc.includes('hasOtherShopInCart'), 'shop.tsx must protect multi-shop carts');
  assert.ok(shopSrc.includes('!shop.isOpen && { opacity: 0.45 }'), 'shop.tsx must visually mute Order Now button when closed');
  assert.ok(shopSrc.includes('ระบบสลับเป็นโหมด "สั่งล่วงหน้า" ให้อัตโนมัติแล้ว'), 'shop.tsx closed banner must inform auto-switch');
  assert.ok(shopSrc.includes("tr('ร้านปิดให้บริการขณะนี้', 'Store is Currently Closed')"), 'shop.tsx must keep v7.12 closed banner title');
  assert.ok(shopSrc.includes("if (!liveMerchant.isOpen && orderScheduleMode === 'now')"), 'shop.tsx must keep instant-order guard');
  assert.ok(shopSrc.includes("deliveryMode !== 'pickup' && orderScheduleMode === 'now'"), 'shop.tsx must keep v7.66 MultiShopAddOnBanner gate');
});

check('app/checkout.tsx checks live isMerchantOpen, auto-switches closed store & blocks Order Now', () => {
  assert.ok(checkoutSrc.includes('PlatformSecurityGuard.isMerchantOpen(merchantId)'), 'checkout.tsx must check live isMerchantOpen');
  assert.ok(checkoutSrc.includes('merchantHoursLoadedId'), 'checkout.tsx must wait for hours + open status before auto-switch');
  assert.ok(checkoutSrc.includes('pickEarliestScheduledSlot'), 'checkout.tsx must reuse pickEarliestScheduledSlot');
  assert.ok(checkoutSrc.includes("merchantIsOpen === false && orderScheduleMode === 'now'"), 'checkout.tsx must auto-switch closed single-store checkout');
  assert.ok(checkoutSrc.includes('ระบบสลับเป็น "สั่งล่วงหน้า" ให้อัตโนมัติ'), 'checkout.tsx must show closed-store auto-switch notice');
  assert.ok(checkoutSrc.includes('!isMultiShop && merchantIsOpen === false && { opacity: 0.45 }'), 'checkout.tsx must mute Order Now button when closed');
});

check('app/cart.tsx shows scheduled strip + gates multi-shop banner; home resets empty scheduled state', () => {
  assert.ok(cartSrc.includes('orderScheduleMode'), 'cart.tsx must read orderScheduleMode');
  assert.ok(cartSrc.includes('formatScheduledTimeThai'), 'cart.tsx must format scheduled receive time');
  assert.ok(cartSrc.includes("{!isPickup && orderScheduleMode === 'now' && ("), 'cart.tsx must hide MultiShopAddOnBanner in scheduled mode');
  assert.ok(cartSrc.includes('โหมดสั่งล่วงหน้า • นัดรับ'), 'cart.tsx must display scheduled-order summary strip');
  assert.ok(homeSrc.includes("if (viewMode === 'home' && itemCount === 0 && deliveryMode === 'pickup')"), 'index.tsx must keep v7.66 empty pickup reset');
  assert.ok(homeSrc.includes("if (itemCount === 0 && orderScheduleMode === 'scheduled')"), 'index.tsx must reset empty scheduled mode on focus return');
  assert.ok(homeSrc.includes("setOrderSchedule('now', null);"), 'index.tsx must reset scheduled mode to now');
});

check('OTA lock: package.json remains at 33 dependencies & zero new <Modal> tags added', () => {
  const depCount = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(depCount, 33, `Expected 33 dependencies, got ${depCount}`);
  assert.strictEqual((shopSrc.match(/<Modal\b/g) || []).length, 2, 'shop.tsx modal count must remain unchanged');
  assert.strictEqual((checkoutSrc.match(/<Modal\b/g) || []).length, 1, 'checkout.tsx modal count must remain unchanged');
  assert.strictEqual((cartSrc.match(/<Modal\b/g) || []).length, 0, 'cart.tsx modal count must remain unchanged');
});

console.log(`\nALL ${passed}/5 v7.78 CHECKS PASSED`);
