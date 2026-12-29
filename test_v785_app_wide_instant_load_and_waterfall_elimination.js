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

const rootLayout = read('app/_layout.tsx');
const splashComp = read('src/components/DumriOrbitSplashWordmark.tsx');
const splashIdx = read('app/index.tsx');
const audioHost = read('src/components/DumriNativeAudioHost.tsx');
const authCtx = read('src/context/AuthContext.tsx');
const storageSvc = read('src/services/storageUploadService.ts');
const withdrawalSvc = read('src/services/withdrawalService.ts');
const adminAttnSvc = read('src/services/adminAttentionService.ts');
const menuSvc = read('src/services/menuService.ts');
const merchProfSvc = read('src/services/merchantProfileService.ts');
const riderProfSvc = read('src/services/riderProfileService.ts');
const printerSvc = read('src/services/merchantPrinterPosService.ts');
const settingsSvc = read('src/services/platformSettingsService.ts');
const fleetSvc = read('src/services/fleetService.ts');
const orderSvc = read('src/services/orderService.ts');
const laundrySvc = read('src/services/laundryService.ts');
const addressSvc = read('src/services/addressService.ts');
const coinSvc = read('src/services/dumriCoinService.ts');
const complaintSvc = read('src/services/complaintService.ts');

const custLayout = read('app/(customer)/_layout.tsx');
const custIdx = read('app/(customer)/index.tsx');
const custOrders = read('app/(customer)/orders.tsx');
const shopSrc = read('app/shop.tsx');
const checkoutSrc = read('app/checkout.tsx');
const orderSrc = read('app/order.tsx');
const laundrySrc = read('app/laundry.tsx');

const merchLayout = read('app/(merchant)/_layout.tsx');
const merchIdx = read('app/(merchant)/index.tsx');
const merchOrders = read('app/(merchant)/orders.tsx');
const merchMenu = read('app/(merchant)/menu.tsx');
const merchReports = read('app/(merchant)/reports.tsx');
const merchProfile = read('app/(merchant)/profile.tsx');
const merchSettings = read('app/(merchant)/settings.tsx');
const merchLaundry = read('app/(merchant)/laundry.tsx');

const riderLayout = read('app/(rider)/_layout.tsx');
const riderIdx = read('app/(rider)/index.tsx');
const riderActive = read('app/(rider)/active-job.tsx');
const riderWallet = read('app/(rider)/wallet.tsx');
const riderProfile = read('app/(rider)/profile.tsx');

const adminLayout = read('app/(admin)/_layout.tsx');
const adminIdx = read('app/(admin)/index.tsx');
const adminVerify = read('app/(admin)/verify.tsx');
const adminLedger = read('app/(admin)/ledger.tsx');
const pkg = JSON.parse(read('package.json'));

check('1. Startup runs fonts in parallel with Auth, scales Splash to 2.50s (v7.86), and defers hidden audio WebView', () => {
  assert.ok(
    rootLayout.includes('const fontsReady =') &&
      rootLayout.indexOf('<AuthProvider>') < rootLayout.indexOf('!fontsReady'),
    'app/_layout.tsx must mount <AuthProvider> before checking fontsReady so Auth hydrates in parallel with fonts'
  );
  assert.ok(
    splashComp.includes('SPLASH_ASSEMBLE_MS = 1150') &&
      splashComp.includes('SPLASH_HOLD_MS = 1170') &&
      splashComp.includes('SPLASH_FADE_OUT_MS = 180'),
    'DumriOrbitSplashWordmark must scale to 1150 + 1170 + 180 = 2500ms (2.50s per v7.86)'
  );
  assert.ok(splashIdx.includes('SPLASH_HOLD_END_MS'), 'app/index.tsx must consume SPLASH_HOLD_END_MS');
  assert.ok(splashIdx.includes('checkPartnerProfileSubmitted('), 'app/index.tsx must preserve checkPartnerProfileSubmitted');
  assert.ok(audioHost.includes('readyToMountWebView') && audioHost.includes('350'), 'DumriNativeAudioHost must defer native WebView mount by 350ms');
});

check('2. AuthContext hydrates unexpired JWT profiles immediately, deduplicates fn_my_profile & clears SWR caches on signOut', () => {
  assert.ok(authCtx.includes('function getJwtExpSeconds('), 'AuthContext must decode JWT exp locally');
  assert.ok(authCtx.includes('fetchProfileInFlightRef'), 'AuthContext must deduplicate concurrent fetchProfile calls');
  assert.ok(authCtx.includes("event === 'INITIAL_SESSION'"), 'AuthContext must skip duplicate INITIAL_SESSION event');
  assert.ok(authCtx.includes('adminAccessResolvedForRef.current === profile.id'), 'AuthContext syncAdmin must skip duplicate fn_my_admin_profile');
  for (const clearCall of [
    'WithdrawalService.clearMemoryCache()',
    'AdminAttentionService.clearMemoryCache()',
    'MerchantProfileService.clearMemoryCache()',
    'RiderProfileService.clearMemoryCache()',
    'MenuService.clearMemoryCache()',
    'AddressService.clearMemoryCache()',
    'DumriCoinService.clearMemoryCache()',
    'ComplaintService.clearMemoryCache()',
    'LaundryService.clearMemoryCache()',
    'FleetService.clearMemoryCache()',
    'PlatformSettingsService.clearMemoryCache()',
    'MerchantPrinterPosService.clearMemoryCache()',
    'PromotionService.clearMemoryCache()',
    'clearOrderSummaryCache()',
  ]) {
    assert.ok(authCtx.includes(clearCall), `AuthContext signOut() missing cache clear: ${clearCall}`);
  }
});

check('3. Batch createSignedUrls & lazy on-tap slip/KYC signing eliminate 60-200 HTTP loops', () => {
  assert.ok(
    storageSvc.includes('extractCleanBucketPath') &&
      storageSvc.includes('primeBatchSignedUrls') &&
      storageSvc.includes('.createSignedUrls('),
    'StorageUploadService must implement safe batch createSignedUrls priming'
  );
  assert.ok(
    withdrawalSvc.includes('signSlips?: boolean') &&
      withdrawalSvc.includes('resolveTransferSlipUrl') &&
      withdrawalSvc.includes('resolvePrivateSlipUrl') &&
      withdrawalSvc.includes("this.getAllRequests(undefined, { signSlips: false })"),
    'WithdrawalService must default to lazy slip signing and expose resolveTransferSlipUrl'
  );
  assert.ok(
    adminAttnSvc.includes('countsOnly?: boolean') &&
      adminAttnSvc.includes('primeBatchSignedUrls') &&
      adminAttnSvc.includes('resolveKycPhotoUrl(raw, 3600, item.user_id)'),
    'AdminAttentionService must support countsOnly + batch KYC priming while preserving owner-prefix verification'
  );
  assert.ok(merchProfSvc.includes('primeBatchSignedUrls') && merchProfSvc.includes('signPhotos: false'), 'MerchantProfileService must batch-prime & skip unused signing');
  assert.ok(riderProfSvc.includes('primeBatchSignedUrls') && riderProfSvc.includes('signPhotos: false'), 'RiderProfileService must batch-prime & skip unused signing');
});

check('4. Core services implement SWR sync caches, in-flight dedup & bounded queries', () => {
  assert.ok(menuSvc.includes('getCachedMenuItemsSync') && menuSvc.includes('getMenuStockAlertCounts') && menuSvc.includes('inFlightMenuItems'), 'MenuService cache/dedup/alert-counts missing');
  assert.ok(settingsSvc.includes('effectiveTierCache') && settingsSvc.includes('inFlightEffectiveTier'), 'PlatformSettingsService tier cache missing');
  assert.ok(printerSvc.includes('getCachedPrinterStatusSync') && printerSvc.includes('1200'), 'MerchantPrinterPosService cache/1.2s timeout missing');
  assert.ok(fleetSvc.includes('_getActiveFleetOrderMaps'), 'FleetService must coalesce active orders across riders & shops');
  assert.ok(orderSvc.includes('primeOrderSummaryCache') && orderSvc.includes('getCachedOrderSummarySync'), 'orderService summary cache missing');
  assert.ok(laundrySvc.includes('getCachedPublicProvidersSync') && laundrySvc.includes('.limit(80)'), 'LaundryService cache & limit(80) missing');
  assert.ok(addressSvc.includes('getCachedUserAddressesSync'), 'addressService cache missing');
  assert.ok(coinSvc.includes('getCachedCoinSummarySync'), 'dumriCoinService cache missing');
  assert.ok(complaintSvc.includes('clearMemoryCache'), 'complaintService cache missing');
});

check('5. Customer & Rider apps collapse waterfalls and hydrate instantly via SWR', () => {
  assert.ok(custLayout.includes('Promise.all('), 'customer/_layout.tsx must parallelize orders & complaints');
  assert.ok(custIdx.includes('cachedHomeRestaurants') && custIdx.includes('useState(false)') && custIdx.includes('showHomeMapPin'), 'customer/index.tsx SWR cache & default-closed map missing');
  assert.ok(shopSrc.includes('getCachedPublicMerchantSync') && shopSrc.includes('primePublicMerchantCache') && shopSrc.includes("activeTab !== 'reviews'"), 'shop.tsx SWR cache, primePublicMerchantCache & lazy reviews missing');
  assert.ok(custOrders.includes('customerOrdersCache') && custOrders.includes('.limit(80)') && custOrders.includes('Promise.all('), 'customer/orders.tsx SWR & parallel fetch missing');
  assert.ok(checkoutSrc.includes('getCachedUserAddressesSync') && checkoutSrc.includes('Promise.all('), 'checkout.tsx must hydrate cached addresses in parallel with GPS');
  assert.ok(orderSrc.includes('getCachedOrderSummarySync'), 'order.tsx must seed from summary cache');
  assert.ok(laundrySrc.includes('getCachedPublicProvidersSync'), 'laundry.tsx must seed from cached providers');

  assert.ok(riderLayout.includes('fn_rider_available_jobs_v2') && riderLayout.includes('Promise.all('), 'rider/_layout.tsx must parallelize badge queries with v2 RPC');
  assert.ok(riderIdx.includes('riderJobBoardCache') && !riderIdx.includes('await FleetService.setRiderOnlineStatus(riderId, currentOnlineState)'), 'rider/index.tsx SWR cache & removal of mount DB UPDATE missing');
  assert.ok(riderActive.includes('riderActiveJobCache') && riderActive.includes('Promise.all('), 'rider/active-job.tsx SWR & awaited laundry Promise.all missing');
  assert.ok(riderWallet.includes('riderWalletCache') && riderWallet.includes('resolveTransferSlipUrl') && riderWallet.includes('signSlips: false'), 'rider/wallet.tsx SWR, parallel load & lazy slip signing missing');
  assert.ok(riderProfile.includes('getCachedRiderProfileSync') && riderProfile.includes('Promise.all('), 'rider/profile.tsx SWR & parallel load missing');
});

check('6. Merchant & Admin apps eliminate reload blanking, non-blocking printer, and lazy-load tabs/modals', () => {
  assert.ok(merchLayout.includes('merchantBizTypeCache'), 'merchant/_layout.tsx business_type cache missing');
  assert.ok(merchIdx.includes('merchantHomeSnapshotCache') && merchIdx.includes('getMenuStockAlertCounts') && merchIdx.includes('getCachedPrinterStatusSync'), 'merchant/index.tsx SWR, stock counts & non-blocking printer missing');
  assert.ok(merchOrders.includes('merchantOrdersSnapshotCache') && merchOrders.includes('auto_accept_orders'), 'merchant/orders.tsx SWR & merged auto_accept_orders missing');
  assert.ok(merchMenu.includes('getCachedMenuItemsSync') && merchMenu.includes('promotionsLoadedForRef'), 'merchant/menu.tsx SWR & lazy promotions missing');
  assert.ok(merchReports.includes('merchantReportsSnapshotCache') && merchReports.includes('loadWalletFast') && merchReports.includes('resolveTransferSlipUrl'), 'merchant/reports.tsx SWR, Wallet fast-path & lazy slip missing');
  assert.ok(merchProfile.includes('getCachedMerchantProfileSync'), 'merchant/profile.tsx SWR missing');
  assert.ok(merchSettings.includes('getCachedMerchantProfileSync'), 'merchant/settings.tsx SWR missing');
  assert.ok(merchLaundry.includes('merchantLaundrySnapshotCache'), 'merchant/laundry.tsx SWR missing');

  assert.ok(adminLayout.includes('countsOnly: true') && adminLayout.includes("from('rider_credit_topup_requests')"), 'admin/_layout.tsx must use countsOnly & direct head count');
  assert.ok(adminIdx.includes('adminDashboardCache') && adminIdx.includes('countsOnly: true') && adminIdx.includes('hasLoadedDashboardOnceRef'), 'admin/index.tsx SWR & countsOnly missing');
  assert.ok(adminVerify.includes('hasLoadedSnapshotRef') && adminVerify.includes("activeTab === 'expenses'") && adminVerify.includes('resolveTransferSlipUrl'), 'admin/verify.tsx tab caching, lazy expenses & lazy slip missing');
  assert.ok(adminLedger.includes('loadedSubTabsRef') && adminLedger.includes('resolveTransferSlipUrl'), 'admin/ledger.tsx sub-tab scoping & lazy slip missing');
});

check('7. OTA lock: package.json remains locked at exact 33 dependencies', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL PASS (${passed}/7) — test_v785_app_wide_instant_load_and_waterfall_elimination.js`);
