#!/usr/bin/env node
/**
 * DUMRI v7.65 Regression & Cross-System Fraud Test:
 * 1. Express Parcel Bike (<= 20 kg) uses 7-tier smooth Food Delivery table + configurable weight surcharge.
 *    Express Parcel Car (or > 20 kg safety lock) uses dedicated Car Express rate + configurable weight surcharge.
 *    Passenger Ride (`ride`) remains untouched on 20 THB / +5 km (Bike) & 35 THB / +10 km (Car).
 * 2. Custom Admin 7-tier Food Delivery cascading rates preserve zero jumps at every boundary.
 * 3. Admin UI (`SuperAdminFeeSettingsModal.tsx` & `app/(admin)/settings.tsx`) exposes unified
 *    `ปรับแก้ค่าส่งทุกบริการ`, 3-tab filter, Live Fare Simulator, 0 nested Modals, and fixes
 *    Laundry reset bug (20/30 -> 25/35 THB).
 * 4. SQL migration passes Pillar 1/2 security gate audit, non-destructively merges `app_settings`,
 *    syncs `pricing_tiers`, delegates `fn_laundry_calc_food_delivery_fee`, and locks >20 kg parcels to Car.
 * 5. `app/ride.tsx` uses dynamic parcel settings and enforces Car for parcels > 20 kg.
 * 6. `package.json` stays at 33 approved dependencies for OTA compatibility.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { pathToFileURL } = require('url');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(
    (id) => {
      if (id in mocks) return mocks[id];
      return require(id);
    },
    mod,
    mod.exports
  );
  return mod.exports;
}

(async () => {
  console.log('=== Running v7.65 Express Parcel 7-Tier & Admin Delivery Rate Controls Tests ===');

  let mockSettings = {
    food_base_fare: 15,
    food_tier2_per_km: 10,
    food_tier3_per_km: 5,
    food_tier4_per_km: 2,
    food_tier5_per_km: 5,
    food_tier6_per_km: 7,
    food_tier7_per_km: 10,
    bundle_hop_base_fee: 5,
    bundle_hop_per_km_rate: 5,
    parcel_free_weight_kg: 20,
    parcel_overweight_per_kg: 5,
    parcel_car_base_fare: 35,
    parcel_car_km_rate: 10,
    ride_bike_base_fare: 20,
    ride_bike_km_rate: 5,
    ride_car_base_fare: 35,
    ride_car_km_rate: 10,
    ride_fee_enabled: true,
    ride_platform_fee: 2,
    laundry_wash_dry_fee: 25,
    laundry_wash_dry_fold_fee: 35,
    laundry_platform_fee: 2,
    laundry_overweight_per_kg: 5,
  };

  const settingsMock = {
    PlatformSettingsService: {
      getSettingsSync: () => mockSettings,
      calculateCustomerPlatformFee: () => 2,
      calculateMerchantPlatformFee: () => 2,
      calculateMerchantPayout: () => ({ gpPercent: 5, gpAmount: 0, merchantPlatformFee: 2, merchantPayout: 0 }),
      getMerchantGpTier: () => ({ tier: 1, tierName: 'ร้านใหม่', gpPercent: 5 }),
    },
  };

  const pricingMod = loadTsModule('src/utils/pricing.ts', {
    '../services/platformSettingsService': settingsMock,
  });
  const ridePricingMod = loadTsModule('src/utils/ridePricing.ts', {
    '../services/platformSettingsService': settingsMock,
    './pricing': pricingMod,
  });
  const bundleMod = loadTsModule('src/utils/multiShopBundle.ts', {
    './pricing': pricingMod,
  });

  // [1/6] Default Parcel Bike == Food 7-Tier + Weight; Car == Dedicated Car Express + Weight; Ride untouched
  const foodSamples = [
    [0.8, 15],
    [1.0, 15],
    [1.3, 18],
    [1.5, 20],
    [2.1, 23],
    [2.5, 25],
    [4.0, 28],
    [5.0, 30],
    [7.0, 40],
    [12.0, 69],
    [18.0, 120],
  ];
  for (const [km, expected] of foodSamples) {
    assert.strictEqual(pricingMod.calculateFoodDeliveryFee(km), expected, `Food fee mismatch at ${km} km`);
    assert.strictEqual(
      pricingMod.calculateDeliveryFee(km, 'bike', 5, 'parcel'),
      expected,
      `Parcel Bike (5kg) must match Food 7-tier at ${km} km`
    );
    const rf = ridePricingMod.calculateRideFare(km, 'bike', 5, 'parcel');
    assert.strictEqual(rf.rideFare, expected, `calculateRideFare parcel bike must match Food 7-tier at ${km} km`);
    assert.strictEqual(rf.totalAmountToPay, expected + 2, `Parcel total must add 2 THB platform fee at ${km} km`);
  }

  // Weight > 20 kg locks calculateDeliveryFee parcel to Car rate (35 + 10/km) + weight surcharge
  assert.strictEqual(
    pricingMod.calculateDeliveryFee(3.0, 'bike', 25, 'parcel'),
    35 + 2 * 10 + 5 * 5, // 35 + 20 + 25 = 80
    'Parcel >20kg in calculateDeliveryFee must charge Car rate + overweight surcharge'
  );
  assert.strictEqual(
    pricingMod.calculateDeliveryFee(3.0, 'car', 10, 'parcel'),
    35 + 2 * 10, // 55
    'Parcel Car (10kg, 3km) must use Car Express rate (55 THB)'
  );
  // Passenger Ride Bike stays 20 + 5/km untouched
  assert.strictEqual(
    ridePricingMod.calculateRideFare(3.0, 'bike', 0, 'ride').rideFare,
    30,
    'Passenger Ride Bike (3km) must stay 20 + 2*5 = 30 THB'
  );
  // Custom parcel free weight & rate + custom car express rate + custom hop fee
  mockSettings = {
    ...mockSettings,
    parcel_free_weight_kg: 10,
    parcel_overweight_per_kg: 8,
    parcel_car_base_fare: 45,
    parcel_car_km_rate: 12,
    bundle_hop_base_fee: 7,
    bundle_hop_per_km_rate: 6,
  };
  assert.strictEqual(
    pricingMod.calculateDeliveryFee(2.5, 'bike', 15, 'parcel'),
    25 + 5 * 8, // 65
    'Custom parcel free weight 10kg + 8 THB/kg must apply to Bike Express'
  );
  assert.strictEqual(
    ridePricingMod.calculateRideFare(2.5, 'car', 15, 'parcel').rideFare,
    45 + 2 * 12 + 5 * 8, // 45 + 24 + 40 = 109
    'Custom Car Express rate + weight surcharge must apply in calculateRideFare'
  );
  assert.strictEqual(bundleMod.calculateBundleHopFee(0.8), 7, 'Custom hop base <= 1km must be 7 THB');
  assert.strictEqual(bundleMod.calculateBundleHopFee(1.6), 13, 'Custom hop 1.6km must be 7 + 1*6 = 13 THB');
  console.log('PASS [1/6]: Express Parcel Bike=7-tier+weight, Car=dedicated+weight, Ride untouched & custom hop verified');

  // [2/6] Custom Admin Food 7-Tier Cascading Continuity (Zero Jumps)
  const customFoodCfg = {
    food_base_fare: 18,
    food_tier2_per_km: 12,
    food_tier3_per_km: 6,
    food_tier4_per_km: 4,
    food_tier5_per_km: 6,
    food_tier6_per_km: 8,
    food_tier7_per_km: 12,
  };
  const b = pricingMod.resolveFoodTierBoundaries(customFoodCfg);
  assert.strictEqual(b.b1, 18);
  assert.strictEqual(b.b3, 24); // 18 + ceil(0.5*12)
  assert.strictEqual(b.b4, 30); // 24 + ceil(1.0*6)
  assert.strictEqual(b.b5, 40); // 30 + ceil(2.5*4)
  assert.strictEqual(b.b6, 70); // 40 + trunc(5*6)
  assert.strictEqual(b.b7, 110); // 70 + trunc(5*8)
  let prev = 0;
  for (const km of [0.5, 1.0, 1.1, 1.5, 1.6, 2.5, 2.6, 5.0, 5.1, 10.0, 10.1, 15.0, 15.1, 20.0]) {
    const val = pricingMod.computeFoodTierFeeWithConfig(km, customFoodCfg);
    assert.ok(val >= prev, `Food 7-tier must be monotonic at ${km} km (${val} < ${prev})`);
    prev = val;
  }
  console.log('PASS [2/6]: Custom Admin Food 7-tier cascading continuity verified (zero jumps)');

  // [3/6] Admin UI, Live Fare Simulator, 0 Nested Modals & Laundry Reset Fix (25/35)
  const modalSrc = read('src/components/SuperAdminFeeSettingsModal.tsx');
  const adminSetSrc = read('app/(admin)/settings.tsx');
  for (const token of [
    'ปรับแก้ค่าส่งทุกบริการ',
    'ตัวคำนวณตัวอย่างราคาสดก่อนกดบันทึก',
    'food_base_fare',
    'food_tier2_per_km',
    'bundle_hop_base_fee',
    'parcel_free_weight_kg',
    'parcel_overweight_per_kg',
    'parcel_car_base_fare',
    'parcel_car_km_rate',
    'computeFoodTierFeeWithConfig',
    'resolveFoodTierBoundaries',
    "setLaundryWashDryFee('25')",
    "setLaundryWashDryFoldFee('35')",
    '<KeyboardAvoidingView',
  ]) {
    assert.ok(modalSrc.includes(token), `SuperAdminFeeSettingsModal.tsx missing required token: ${token}`);
  }
  assert.ok(
    !modalSrc.includes("setLaundryWashDryFee('20')") && !modalSrc.includes("setLaundryWashDryFoldFee('30')"),
    'SuperAdminFeeSettingsModal.tsx must NOT reset Laundry to stale 20/30 THB'
  );
  let modalOpens = 0;
  for (const m of modalSrc.matchAll(/<Modal\b/g)) modalOpens += 1;
  assert.strictEqual(modalOpens, 1, `SuperAdminFeeSettingsModal must have strictly 1 <Modal> (found ${modalOpens})`);
  assert.ok(
    adminSetSrc.includes("id: 'delivery_rates'") && adminSetSrc.includes("setFeeModalTab('delivery')"),
    'app/(admin)/settings.tsx must expose dedicated ปรับแก้ค่าส่งทุกบริการ tile'
  );
  console.log('PASS [3/6]: Admin delivery rate controls, Live Simulator, 0 nested Modals & 25/35 reset fix verified');

  // [4/6] SQL Migration Security Gate Audit & Parity Checks
  const migRel = 'supabase/migrations/20261228130000_v765_parcel_food_tiers_and_admin_delivery_rates.sql';
  const migSql = read(migRel);
  const gateMod = await import(pathToFileURL(path.join(ROOT, 'scripts/security-gate.mjs')).href);
  const gateErrs = gateMod.auditSqlMigrationContent(path.basename(migRel), migSql, { enforcePillar2: true });
  assert.strictEqual(gateErrs.length, 0, `v7.65 SQL failed security gate: ${gateErrs.join('; ')}`);
  for (const token of [
    "|| COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)",
    "IF v_svc = 'parcel' THEN",
    'public.fn_delivery_fee(v_dist_km, v_ver)',
    'parcel_free_weight_kg',
    'parcel_overweight_per_kg',
    'parcel_car_base_fare',
    'parcel_car_km_rate',
    'bundle_hop_base_fee',
    'bundle_hop_per_km_rate',
    'food_base_fare',
    'RETURN public.fn_delivery_fee(v_d, COALESCE(v_ver, 1));',
  ]) {
    assert.ok(migSql.includes(token), `v7.65 SQL migration missing token: ${token}`);
  }
  console.log('PASS [4/6]: SQL migration passes 4-pillar security gate & non-destructive backfill verified');

  // [5/6] Customer app/ride.tsx uses dynamic parcel rates & enforces Car for > 20 kg
  const rideSrc = read('app/ride.tsx');
  assert.ok(
    rideSrc.includes("getServiceVehicleOptions(isParcel ? 'parcel' : 'ride')") &&
      rideSrc.includes("isParcel ? 'parcel' : 'ride'") &&
      rideSrc.includes('liveParcelCfg.freeWeightKg') &&
      rideSrc.includes('liveParcelCfg.overweightPerKg') &&
      rideSrc.includes('if (isParcel && parcelWeightKg > 20)'),
    'app/ride.tsx must wire parcel 7-tier pricing, dynamic weight thresholds & >20kg Car safety lock'
  );
  console.log('PASS [5/6]: app/ride.tsx dynamic parcel pricing & >20kg Car safety lock verified');

  // [6/6] OTA dependency lock (33 packages)
  const pkg = JSON.parse(read('package.json'));
  const depCount = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(depCount, 33, `package.json must keep 33 approved dependencies for OTA (found ${depCount})`);
  console.log('PASS [6/6]: package.json OTA compatibility verified (33 deps)');

  console.log('=== ALL 6/6 v7.65 TESTS PASSED ===');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
