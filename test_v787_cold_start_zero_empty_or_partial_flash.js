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

const preloadSvc = read('src/services/homePreloadService.ts');
const authCtx = read('src/context/AuthContext.tsx');
const splashIdx = read('app/index.tsx');
const custIdx = read('app/(customer)/index.tsx');
const staffSvc = read('src/services/merchantStaffService.ts');
const staffHook = read('src/hooks/useMerchantStaffSession.ts');
const merchLayout = read('app/(merchant)/_layout.tsx');
const merchIdx = read('app/(merchant)/index.tsx');
const pkg = JSON.parse(read('package.json'));

check('1. HomePreloadService implements deduped Customer/Merchant preloaders, bounded wait & logout wipe', () => {
  assert.ok(preloadSvc.includes('preloadCustomerPublicCatalog('), 'Missing preloadCustomerPublicCatalog');
  assert.ok(preloadSvc.includes('preloadCustomerHome('), 'Missing preloadCustomerHome');
  assert.ok(preloadSvc.includes('preloadMerchantHome('), 'Missing preloadMerchantHome');
  assert.ok(
    preloadSvc.includes('waitForDestinationPreload(') && preloadSvc.includes('Promise.race(['),
    'waitForDestinationPreload must use bounded Promise.race'
  );
  assert.ok(
    preloadSvc.includes('inFlightCustomerCatalog') && preloadSvc.includes('inFlightMerchantPreload'),
    'HomePreloadService must deduplicate in-flight preloads'
  );
  assert.ok(
    preloadSvc.includes('clearMemoryCache()') &&
      authCtx.includes('HomePreloadService.clearMemoryCache()'),
    'AuthContext signOut() must clear HomePreloadService memory cache'
  );
});

check('2. app/index.tsx triggers Splash-time preload at t=0ms and awaits bounded preload before fade', () => {
  assert.ok(
    splashIdx.includes("APP_VARIANT === 'customer'") &&
      splashIdx.includes('HomePreloadService.preloadCustomerPublicCatalog()'),
    'app/index.tsx must trigger customer public catalog preload immediately on mount'
  );
  assert.ok(
    splashIdx.includes("HomePreloadService.preloadCustomerHome(profile?.id)") &&
      splashIdx.includes('HomePreloadService.preloadMerchantHome(profile.id, profile.full_name)'),
    'app/index.tsx must trigger role-specific preload once authPending clears'
  );
  assert.ok(
    splashIdx.includes('HomePreloadService.waitForDestinationPreload(destination, 650, profile?.id)'),
    'app/index.tsx must wait up to 650ms for destination preload before fading out'
  );
});

check('3. Customer Home seeds from HomePreloadService and never flashes empty-store card while loading', () => {
  assert.ok(
    custIdx.includes('HomePreloadService.getCachedCustomerRestaurantsSync()') &&
      custIdx.includes('HomePreloadService.getInFlightCustomerPreload()'),
    'customer/index.tsx must consume preloaded restaurants and await in-flight preload'
  );
  assert.ok(
    custIdx.includes('merchantsLoading && filteredRestaurants.length === 0'),
    'customer/index.tsx must gate empty-store states behind !merchantsLoading'
  );
  const foodLoadingIdx = custIdx.indexOf("tr('กำลังโหลดร้านค้าใกล้คุณ...', 'Loading nearby stores...')");
  const foodEmptyIdx = custIdx.indexOf("tr('ยังไม่มีร้านค้าในตัวกรองนี้', 'No restaurants match this filter')");
  assert.ok(foodLoadingIdx > 0 && foodLoadingIdx < foodEmptyIdx, 'Food sub-view must show loading state before empty state');

  const homeLoadingIdx = custIdx.lastIndexOf("tr('กำลังโหลดร้านค้าใกล้คุณ...', 'Loading nearby stores...')");
  const homeEmptyIdx = custIdx.indexOf("tr('พร้อมต้อนรับร้านอาหารของคุณ', 'Ready to welcome local restaurants')");
  assert.ok(homeLoadingIdx > foodEmptyIdx && homeLoadingIdx < homeEmptyIdx, 'Main home view must show loading state before empty-store CTA');
});

check('4. MerchantStaffService parallelizes preloadActiveSession and caches business_type', () => {
  assert.ok(
    staffSvc.includes('businessTypeMemoryCache') &&
      staffSvc.includes('getCachedBusinessTypeSync(') &&
      staffSvc.includes('setCachedBusinessTypeSync(') &&
      staffSvc.includes('preloadActiveSession(') &&
      staffSvc.includes('prefetchedBranches?: MerchantBranch[]'),
    'MerchantStaffService must cache business_type and implement parallel preloadActiveSession'
  );
  assert.ok(
    staffHook.includes('MerchantStaffService.preloadActiveSession(ownerMerchantId, ownerName)'),
    'useMerchantStaffSession must consume MerchantStaffService.preloadActiveSession'
  );
});

check('5. Merchant layout & home prevent partial 3-tab / 8-tile / placeholder flash before hydration', () => {
  assert.ok(
    merchLayout.includes('loaded: staffSessionLoaded') &&
      merchLayout.includes('!staffSessionLoaded ||'),
    'merchant/_layout.tsx must wait for staffSessionLoaded before mounting bottom tab bar'
  );
  assert.ok(
    merchIdx.includes('HomePreloadService.getCachedMerchantHomeSnapshotSync(merchantId)') &&
      merchIdx.includes('HomePreloadService.getInFlightMerchantPreload(merchantId)') &&
      merchIdx.includes('if ((loading && !initialSnap) || !sessionLoaded) {') &&
      merchIdx.includes('กำลังเตรียมข้อมูลหน้าร้าน...'),
    'merchant/index.tsx must hydrate from HomePreloadService and block placeholder/partial grid render until loaded'
  );
});

check('6. OTA native dependency lock remains at exact 33 packages', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL PASS (${passed}/6) — test_v787_cold_start_zero_empty_or_partial_flash.js`);
