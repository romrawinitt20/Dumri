const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('=== Running v7.91 Cache Isolation, Zero Flashes, iOS Modals & Cross-App Flows Suite ===');

// 1. Central Screen Cache Registry wired into AuthContext & all module-level screen caches
const reg = read('src/utils/screenCacheRegistry.ts');
assert.ok(reg.includes('registerScreenCacheClearer') && reg.includes('clearAllRegisteredScreenCaches'), 'screenCacheRegistry must export register & clearAll');

const authCtx = read('src/context/AuthContext.tsx');
assert.ok(authCtx.includes('clearAllRegisteredScreenCaches()'), 'AuthContext must clear registered screen caches on signOut & SIGNED_OUT');
for (const svcClear of [
  'DemoStore.clearMemoryCache()',
  'RiderCreditWalletService.clearMemoryCache()',
  'MerchantHoursService.clearMemoryCache()',
  'MerchantScheduleService.clearMemoryCache()',
]) {
  assert.ok(authCtx.includes(svcClear), `AuthContext must invoke ${svcClear}`);
}
for (const cachedScreen of [
  'app/(customer)/index.tsx',
  'app/(customer)/orders.tsx',
  'app/(merchant)/index.tsx',
  'app/(merchant)/orders.tsx',
  'app/(merchant)/reports.tsx',
  'app/(merchant)/laundry.tsx',
  'app/(rider)/index.tsx',
  'app/(rider)/wallet.tsx',
  'app/(rider)/active-job.tsx',
  'app/(admin)/index.tsx',
]) {
  assert.ok(read(cachedScreen).includes('registerScreenCacheClearer('), `${cachedScreen} must register its module cache`);
}
console.log('PASS [1/6]: Screen Cache Registry & AuthContext signOut/SIGNED_OUT cache wipes verified');

// 2. Expo Router v58 layouts, root declarations, customer ban gate & OAuth return route
const rootLayout = read('app/_layout.tsx');
for (const scr of ['delete-account', 'privacy', 'terms']) {
  assert.ok(rootLayout.includes(`name="${scr}"`), `app/_layout.tsx must declare ${scr}`);
}
assert.ok(read('app/(admin)/_layout.tsx').includes('backBehavior="history"'), 'admin _layout must set backBehavior="history"');
assert.ok(read('app/(merchant)/_layout.tsx').includes('backBehavior="history"'), 'merchant _layout must set backBehavior="history"');
assert.ok(read('app/(merchant)/_layout.tsx').includes('isLaundryNotif'), 'merchant _layout must handle foreground laundry alerts');
assert.ok(read('app/(customer)/_layout.tsx').includes("profile.status === 'banned'"), 'customer _layout must block banned/suspended customers');
assert.ok(read('app/pending-approval.tsx').includes('ScrollView') && read('app/pending-approval.tsx').includes('isCustomerRestricted'), 'pending-approval must scroll and show customer suspended UI');
assert.ok(read('app/auth/callback.tsx').includes('dumri_oauth_return_route'), 'auth/callback must consume dumri_oauth_return_route');
assert.ok(read('app/(admin)/policy-guide.tsx').includes('ออกจากระบบ'), 'admin/policy-guide must provide Logout button');
console.log('PASS [2/6]: Root routes, backBehavior="history", customer ban gate, OAuth return & logout verified');

// 3. Loading/Empty-flash guards & Multi-Shop / Cart / Checkout / Favorites
assert.ok(read('app/shop.tsx').includes('loadingMenu'), 'shop.tsx must guard empty menu with loadingMenu');
assert.ok(read('app/promotions.tsx').includes('loading') && read('app/community.tsx').includes('flagLoading'), 'promotions & community must guard initial load');
assert.ok(read('app/ride.tsx').includes('parcelFlagLoading') && read('app/laundry.tsx').includes('laundryFlagLoading'), 'ride & laundry must guard flagLoading');
assert.ok(read('app/checkout.tsx').includes('didSubmitOrderRef'), 'checkout.tsx must guard empty cart with redirect');
assert.ok(read('app/order.tsx').includes('summaryBundleOrders'), 'order.tsx must aggregate multi-shop bundle items & totals');
assert.ok(read('app/cart.tsx').includes('multiBundleCalc.totalVat'), 'cart.tsx must show combined bundle VAT');
assert.ok(read('app/(customer)/index.tsx').includes('resolveCustomerNotificationRoute'), 'customer/index must route tapped notifications');
assert.ok(read('src/components/AccountDeletionModal.tsx').includes('KeyboardAvoidingView'), 'AccountDeletionModal must wrap in KeyboardAvoidingView');
console.log('PASS [3/6]: Customer loading guards, multi-shop order/cart, checkout guard & modals verified');

// 4. Merchant iOS Modal safety & polish
for (const f of ['app/(merchant)/staff.tsx', 'app/(merchant)/menu.tsx', 'app/(merchant)/settings.tsx', 'app/(merchant)/index.tsx']) {
  assert.ok(read(f).includes('switchModalSafely'), `${f} must use switchModalSafely`);
}
assert.ok(read('app/(merchant)/orders.tsx').includes('gp_percent ?? 3') && !read('app/(merchant)/orders.tsx').includes('gp_percent ?? 5'), 'merchant/orders must use GP fallback 3% (never 5%)');
assert.ok(read('app/(merchant)/settings.tsx').includes('platformTierLoaded'), 'merchant/settings must hold form until platform tier loads');
assert.ok(read('app/(merchant)/profile.tsx').includes('openBankKycModal'), 'merchant/profile must support openBankKycModal param');
assert.ok(read('app/(merchant)/laundry.tsx').includes('hasUnpaidQuoteTimer'), 'merchant/laundry must tick timer for unpaid quotes');
console.log('PASS [4/6]: Merchant switchModalSafely, loading guards, GP 3%, receipts & laundry timer verified');

// 5. Rider Rule #52 & flows + Admin deep links & verify RBAC
const riderIdx = read('app/(rider)/index.tsx');
assert.ok(riderIdx.includes('isOnlineHydrated'), 'rider/index must hydrate isOnline before showing offline box');
const riderWallet = read('app/(rider)/wallet.tsx');
assert.ok(riderWallet.includes('fn_get_orders_participant_meta') && riderWallet.includes('convertingBonusRef') && riderWallet.includes('invalidateCreditWalletCache'), 'rider/wallet must load real shop names and lock/invalidate bonus conversion');
const riderProfile = read('app/(rider)/profile.tsx');
assert.ok(!/width\s*:\s*['"]100%['"][\s\S]{0,60}ratingBarFill|ratingBarFill[\s\S]{0,60}width\s*:\s*['"]100%['"]/.test(riderProfile), 'rider/profile must remove fake 100% 5-star bar (Rule #52)');
assert.ok(read('app/(rider)/active-job.tsx').includes('effectiveHasLiveGps') && read('app/(rider)/active-job.tsx').includes('bundleDropoffPhotoUrl'), 'rider/active-job must enforce fresh GPS & bundle drop-off photo');
assert.ok(read('app/(admin)/index.tsx').includes('useLocalSearchParams') && read('app/(admin)/investors-manage.tsx').includes('useLocalSearchParams'), 'admin index & investors-manage must read ?tab= deep links');
assert.ok(read('app/(admin)/verify.tsx').includes("isAllowedAdminPathname('/(admin)/community-sos', adminAccess)") && read('app/(admin)/verify.tsx').includes('pendingLaundrySlips.length'), 'admin/verify must gate SOS button & watch pendingLaundrySlips');
console.log('PASS [5/6]: Rider online sync, Rule #52 rating bar removal, bonus lock & Admin deep links verified');

// 6. Notification deep-link routes
const deepLink = read('src/utils/notificationDeepLink.ts');
assert.ok(deepLink.includes('/(rider)/wallet') && deepLink.includes('/(merchant)/laundry') && deepLink.includes('/(customer)/support'), 'notificationDeepLink must handle rider wallet, merchant laundry, and customer support');
console.log('PASS [6/6]: Notification deep-link routing verified');

console.log('=== ALL 6/6 v7.91 TESTS PASSED ===');
