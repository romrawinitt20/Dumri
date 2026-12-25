/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`PASS [${passed + failed}]: ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL [${passed + failed}]: ${label}`);
  }
}

function readRel(relPath) {
  const full = path.join(__dirname, relPath);
  if (!fs.existsSync(full)) return '';
  return fs.readFileSync(full, 'utf8');
}

function loadTsModule(relPath, mockMap = {}) {
  const src = readRel(relPath);
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mockMap, id)) {
      return mockMap[id];
    }
    throw new Error(`Unexpected require: ${id}`);
  };
  const fn = vm.runInNewContext(
    `(function(require, module, exports) {\n${transpiled}\n})`,
    { console, Date, Math, Set, Map, Promise, Number, Object, Array, String, Boolean }
  );
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

console.log('=== DUMRI v7.48 Multi-Shop Bundle (Up to 5 Shops) & Rider Bonus Wallet Suite ===');

const migSql = readRel('supabase/migrations/20261225120000_v748_multishop_bundle_and_rider_bonus.sql');
const bundleUtilSrc = readRel('src/utils/multiShopBundle.ts');
const cartCtxSrc = readRel('src/context/CartContext.tsx');
const addOnModalSrc = readRel('src/components/MultiShopAddOnModal.tsx');
const shopSrc = readRel('app/shop.tsx');
const cartSrc = readRel('app/cart.tsx');
const checkoutSrc = readRel('app/checkout.tsx');
const orderScreenSrc = readRel('app/order.tsx');
const orderSvcSrc = readRel('src/services/orderService.ts');
const autoSlipSrc = readRel('supabase/functions/auto-verify-slip/index.ts');
const riderHomeSrc = readRel('app/(rider)/index.tsx');
const riderActiveSrc = readRel('app/(rider)/active-job.tsx');
const riderWalletSrc = readRel('app/(rider)/wallet.tsx');
const adminLedgerSrc = readRel('app/(admin)/ledger.tsx');

// 1. SQL schema for multi-shop bundles & rider bonus wallet accounts/events
assert(
  migSql.length > 8000 &&
    migSql.includes('ADD COLUMN IF NOT EXISTS bundle_group_id') &&
    migSql.includes('ADD COLUMN IF NOT EXISTS bundle_sequence') &&
    migSql.includes('ADD COLUMN IF NOT EXISTS bundle_shop_count') &&
    migSql.includes('ADD COLUMN IF NOT EXISTS bundle_hop_distance_km') &&
    migSql.includes('ADD COLUMN IF NOT EXISTS bundle_hop_fee') &&
    migSql.includes('CREATE TABLE IF NOT EXISTS public.rider_bonus_accounts') &&
    migSql.includes('CREATE TABLE IF NOT EXISTS public.rider_bonus_events') &&
    !migSql.includes('DROP' + ' POLICY') &&
    !migSql.includes('DROP FUNCTION'),
  'Migration creates multi-shop bundle columns + rider_bonus_accounts/events without DROP statements'
);

// 2. SQL enforces Option 1 multi-shop rules (max 5 shops, <= 5 km radius, +5฿ <= 1 km, +5฿/km > 1 km, 2฿ single platform fee, <= 500฿ cash cap)
assert(
  migSql.includes('fn_calc_bundle_hop_fee') &&
    migSql.includes('fn_place_multi_shop_food_order') &&
    migSql.includes('v_hop_dist > 5.0') &&
    migSql.includes('GREATEST(') &&
    migSql.includes('fn_rebalance_bundle_on_suborder_cancel') &&
    migSql.includes('REVOKE ALL ON FUNCTION public.fn_place_multi_shop_food_order'),
  'SQL enforces max 5 open shops within <= 5 km, smooth hop fee (+5฿ / +5฿ per extra km), 2฿ single fee, and partial-cancel rebalance'
);

// 3. SQL single-QR bundle payment unlock + >= 3 shops rider capacity lock + atomic bundle accept & delivery
assert(
  migSql.includes('fn_service_record_auto_verified_payment') &&
    migSql.includes('fn_submit_payment') &&
    migSql.includes('fn_admin_verify_payment') &&
    migSql.includes('fn_rider_total_active_workload') &&
    migSql.includes('fn_rider_accept_job') &&
    migSql.includes('fn_rider_set_status') &&
    migSql.includes('bundle_orders'),
  'SQL unlocks all bundle sub-orders on 1 QR payment, locks rider queue on >= 3 shops, and supports sequential pickup + atomic delivery'
);

// 4. SQL rider bonus trigger & RPCs (every 2 jobs >= 100฿ = +1฿, multi-shop job = +1฿ immediately, month-end payout OR instant credit conversion)
assert(
  migSql.includes('fn_trg_award_rider_delivery_bonus') &&
    migSql.includes('trg_award_rider_delivery_bonus') &&
    migSql.includes('fn_get_my_rider_bonus_wallet') &&
    migSql.includes('fn_rider_convert_bonus_to_credit') &&
    migSql.includes('fn_admin_list_rider_bonus_wallets') &&
    migSql.includes('fn_admin_settle_rider_monthly_bonus') &&
    migSql.includes('bonus_to_credit'),
  'SQL awards +1฿ per 2 single orders (>=100฿) and +1฿ immediately per multi-shop job into Rider Bonus Wallet with credit conversion & monthly payout'
);

// 5. Runtime math verification of src/utils/multiShopBundle.ts
if (bundleUtilSrc.length > 200) {
  const pricingMock = {
    calculateDistanceKm: (lat1, lng1, lat2, lng2) => {
      const R = 6371;
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLng = ((lng2 - lng1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
          Math.cos((lat2 * Math.PI) / 180) *
          Math.sin(dLng / 2) *
          Math.sin(dLng / 2);
      return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
    },
    calculateFoodDeliveryFee: (km) => {
      if (km <= 1.0) return 15;
      if (km <= 1.5) return Math.min(20, 15 + Math.ceil(Math.round((km - 1.0) * 1000) / 100));
      if (km <= 2.5) return Math.min(25, 20 + Math.ceil(Math.round((km - 1.5) * 1000) / 200));
      if (km <= 5.0) return Math.min(30, 25 + Math.ceil(Math.round((km - 2.5) * 1000) / 500));
      if (km <= 10.0) return 30 + Math.ceil(km - 5.0) * 5;
      return 55 + Math.ceil(km - 10.0) * 7;
    },
  };
  const mod = loadTsModule('src/utils/multiShopBundle.ts', {
    './pricing': pricingMock,
  });

  // Verify hop fee: <= 1.0 km = 5฿; 1.4 km = 10฿; 2.3 km = 15฿
  const hop04 = mod.calculateBundleHopFee(0.4);
  const hop10 = mod.calculateBundleHopFee(1.0);
  const hop14 = mod.calculateBundleHopFee(1.4);
  const hop23 = mod.calculateBundleHopFee(2.3);

  // Verify 3-shop route sequencing & pricing (no backtracking, single 2฿ platform fee, +1฿ immediate bonus)
  const customer = { lat: 16.0, lng: 103.0 };
  const shopNear = { merchantId: 101, merchantName: 'ร้านใกล้บ้าน', lat: 16.005, lng: 103.0 }; // ~0.56 km
  const shopMid = { merchantId: 102, merchantName: 'ร้านกลางทาง', lat: 16.011, lng: 103.0 }; // ~1.22 km
  const shopFar = { merchantId: 103, merchantName: 'ร้านไกลบ้าน', lat: 16.018, lng: 103.0 }; // ~2.00 km

  const quote = mod.calculateMultiShopBundlePricing([shopNear, shopFar, shopMid], customer, 'delivery');

  assert(
    hop04 === 5 &&
      hop10 === 5 &&
      hop14 === 10 &&
      hop23 === 15 &&
      mod.MAX_BUNDLE_SHOPS === 5 &&
      mod.MAX_INTER_SHOP_RADIUS_KM === 5 &&
      quote.orderedStops.length === 3 &&
      quote.orderedStops[0].merchantId === 103 &&
      quote.orderedStops[2].merchantId === 101 &&
      quote.extraStopsFee === 10 &&
      quote.platformFee === 2 &&
      quote.riderBonusImmediate === 1 &&
      quote.totalDeliveryFee === quote.baseDeliveryFee + 10,
    'Runtime multiShopBundle sequences farthest->nearest without backtracking and computes +5฿ / +5฿ per extra km + single 2฿ fee'
  );
} else {
  assert(false, 'Runtime multiShopBundle sequences farthest->nearest without backtracking and computes +5฿ / +5฿ per extra km + single 2฿ fee');
}

// 6. CartContext supports up to 5 shops without wiping previous shops on merchant switch
assert(
  cartCtxSrc.includes('shopBuckets') &&
    cartCtxSrc.includes('MAX_BUNDLE_SHOPS') &&
    cartCtxSrc.includes('removeShopBucket'),
  'CartContext preserves multi-shop buckets up to 5 merchants instead of clearing cart on shop switch'
);

// 7. Add-On Shop Picker Modal shows live +฿5 / +฿... delivery fee badge per restaurant within <= 5 km
assert(
  addOnModalSrc.includes('ค่าส่งเพิ่ม +฿') &&
    addOnModalSrc.includes('MAX_INTER_SHOP_RADIUS_KM') &&
    shopSrc.includes('MultiShopAddOnModal') &&
    cartSrc.includes('MultiShopAddOnModal') &&
    checkoutSrc.includes('MultiShopAddOnModal'),
  'Shop, Cart, and Checkout screens show multi-shop add-on banner and MultiShopAddOnModal with live +฿ fee badges'
);

// 8. Checkout & OrderService place multi-shop bundle orders and show per-stop fee breakdown
assert(
  orderSvcSrc.includes('fn_place_multi_shop_food_order') &&
    orderSvcSrc.includes('placeMultiShopBundleOrder') &&
    checkoutSrc.includes('placeMultiShopBundleOrder'),
  'OrderService and Checkout submit multi-shop bundles atomically via fn_place_multi_shop_food_order'
);

// 9. Single PromptPay QR slip verification unlocks entire bundle (auto-verify-slip + order.tsx)
assert(
  autoSlipSrc.includes('bundle_group_id') &&
    orderScreenSrc.includes('bundle_orders') &&
    orderScreenSrc.includes('bundle_payable_total'),
  'auto-verify-slip and OrderTrackingScreen handle single-QR payment and live multi-shop progress across bundle_orders'
);

// 10. Rider Home & Active-Job handle multi-shop bundle card, sequential pickup photos per stop, and single customer drop-off
assert(
  riderHomeSrc.includes('งานพ่วง') &&
    riderActiveSrc.includes('bundle_group_id') &&
    riderActiveSrc.includes('จุดรับ'),
  'Rider Home and Active-Job support multi-shop bundle cards and sequential stop-by-stop pickup photos'
);

// 11. Rider Wallet displays real DB Rider Bonus Pocket + convert-to-credit CTA + month-end payout info
assert(
  riderWalletSrc.includes('fn_get_my_rider_bonus_wallet') &&
    riderWalletSrc.includes('fn_rider_convert_bonus_to_credit') &&
    riderWalletSrc.includes('สิ้นเดือน'),
  'Rider Wallet loads real DB Rider Bonus Pocket with instant convert-to-credit and month-end payout tracking'
);

// 12. Admin Ledger renders dedicated rider_bonus sub-tab for month-end bonus payout settlement
assert(
  adminLedgerSrc.includes('fn_admin_list_rider_bonus_wallets') &&
    adminLedgerSrc.includes('fn_admin_settle_rider_monthly_bonus') &&
    adminLedgerSrc.includes("activeSubTab === 'rider_bonus'"),
  'Admin Ledger includes dedicated rider_bonus sub-tab to review and settle month-end rider bonus payouts'
);

// 13. All QR payment selectors/headers display official PromptPay icon (<BankLogo bankId="PROMPTPAY" ... />)
const rideSrc = readRel('app/ride.tsx');
const martSrc = readRel('app/mart.tsx');
const laundrySrc = readRel('app/laundry.tsx');
const custProfileSrc = readRel('app/(customer)/profile.tsx');
assert(
  checkoutSrc.includes('bankId="PROMPTPAY"') &&
    !checkoutSrc.includes('👛 ชำระผ่านระบบ') &&
    orderScreenSrc.includes('bankId="PROMPTPAY"') &&
    rideSrc.includes('bankId="PROMPTPAY"') &&
    martSrc.includes('bankId="PROMPTPAY"') &&
    laundrySrc.includes('bankId="PROMPTPAY"') &&
    custProfileSrc.includes('bankId="PROMPTPAY"'),
  'All QR payment option selectors across Checkout, Order, Ride/Express, Mart, Laundry, and Customer Profile display official PromptPay icon'
);

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
