const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('=== Running v7.90 Critical DB/Edge Fixes & Rule #26 3-Consecutive No-Show Suite ===');

// 1. SQL migration: FK ON DELETE SET NULL + Rule #26 3-consecutive no-show ban + reset trigger
const mig = read('supabase/migrations/20261230080000_v790_fk_set_null_and_3_consecutive_no_show_ban.sql');
assert.ok(mig.includes('FOREIGN KEY (item_id) REFERENCES public.menu_items(id) ON DELETE SET NULL'), 'order_items.item_id FK must use ON DELETE SET NULL');
assert.ok(mig.includes('consecutive_no_shows integer NOT NULL DEFAULT 0'), 'banned_phones must add consecutive_no_shows');
assert.ok(mig.includes("'no_show_warning'"), 'banned_phone_audit_logs must allow no_show_warning');
assert.ok(mig.includes('v_should_ban := (v_streak >= 3)'), 'fn_rider_complete_no_show_return must ban only at >= 3 consecutive no-shows');
assert.ok(mig.includes('ครั้งที่ 1/3 ติดต่อกัน') && mig.includes('ครั้งที่ 2/3') && mig.includes('ครบ 3 ครั้งติดต่อกัน'), 'Must emit 1/3, 2/3, 3/3 notifications');
assert.ok(mig.includes('v_o.merchant_id IS NULL AND COALESCE(v_o.service_type'), 'Express/Parcel branch must be handled in fn_rider_complete_no_show_return');
assert.ok(mig.includes("'deferred_until_3_consecutive', true"), 'fn_ban_customer_phone must defer premature Rider bans');
assert.ok(mig.includes('trg_reset_consecutive_no_shows_on_delivery') && mig.includes('trg_reset_consecutive_no_shows_on_laundry_delivery'), 'Must attach delivery reset triggers on orders & laundry_orders');
assert.ok(mig.includes("'warning_phones'"), 'fn_admin_list_banned_phones must expose warning_phones');
assert.ok(mig.includes('REVOKE ALL ON FUNCTION public.fn_rider_complete_no_show_return') && mig.includes('REVOKE ALL ON FUNCTION public.fn_admin_unban_phone'), 'Must revoke PUBLIC/anon on SECURITY DEFINER RPCs');
console.log('PASS [1/6]: v7.90 SQL migration (FK SET NULL + 3-consecutive no-show + triggers + Express support)');

// 2. 3 Edge Functions fixed
const adminAuth = read('supabase/functions/dumri-admin-auth/index.ts');
assert.ok(!/banned_phones[\s\S]{0,80}\.select\(["']id["']\)/.test(adminAuth), 'dumri-admin-auth must not select banned_phones.id');
assert.strictEqual((adminAuth.match(/banned_phones[\s\S]{0,80}\.select\(["']normalized_phone["']\)/g) || []).length, 2, 'Both banned_phones queries must select normalized_phone');
assert.ok(adminAuth.includes('action === "prepare_email_password_reset"') && adminAuth.includes('action === "complete_email_password_reset"'), 'dumri-admin-auth must support prepare/complete email OTP password reset');

const cleanup = read('supabase/functions/dumri-daily-cleanup/index.ts');
assert.ok(!cleanup.includes('is_verified, approved_at, created_at, id_card_photo_url'), 'dumri-daily-cleanup must not select merchant_profiles.created_at');
assert.ok(!cleanup.includes('is_verified, approved_at, created_at, id_card_photo_url, driver_license_photo_url'), 'dumri-daily-cleanup must not select rider_profiles.created_at');
assert.ok(cleanup.includes('const stalePending = Boolean(createdIso && createdIso < cutoff14dIso)'), 'stalePending must ignore empty created_at');

const posGw = read('supabase/functions/dumri-pos-gateway/index.ts');
assert.ok(posGw.includes('drop_address, contact_phone, placed_at,'), 'dumri-pos-gateway must select placed_at instead of created_at');
assert.ok(posGw.includes('.order("placed_at", { ascending: false })'), 'dumri-pos-gateway must order by placed_at');
console.log('PASS [2/6]: 3 Edge Functions (dumri-admin-auth, dumri-daily-cleanup, dumri-pos-gateway) fixed');

// 3. Services & Components (MultiShopAddOnModal, MenuService, Regulatory, AdminNotification, Claims, SecurityGuard)
const multiModal = read('src/components/MultiShopAddOnModal.tsx');
assert.ok(multiModal.includes("fn_list_public_merchants") && !multiModal.includes('fn_list_open_merchants_public'), 'MultiShopAddOnModal must call fn_list_public_merchants');

const menuSvc = read('src/services/menuService.ts');
assert.ok(menuSvc.includes('บันทึกเมนูไม่สำเร็จ'), 'MenuService must check and throw on DB error');

const regSvc = read('src/services/regulatoryComplianceService.ts');
assert.ok(regSvc.includes('transfer_ref') && !regSvc.includes('transfer_reference'), 'regulatoryComplianceService must query transfer_ref');

const adminNotif = read('src/services/adminNotificationService.ts');
const adminNotifNoComments = adminNotif.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
assert.ok(!adminNotifNoComments.includes('license_expiry_date') && !adminNotifNoComments.includes('id_card_expiry_date'), 'adminNotificationService must not query non-existent expiry cols');

const claimsSvc = read('src/services/claimsAccountingService.ts');
assert.ok(claimsSvc.includes('phone_banned') && claimsSvc.includes('consecutive_no_shows') && claimsSvc.includes('no_show_ban_threshold'), 'claimsAccountingService must expose no-show streak fields');

const secGuard = read('src/services/platformSecurityGuard.ts');
assert.ok(secGuard.includes('getWarningPhones') && secGuard.includes('no_show_warning'), 'platformSecurityGuard must support warning_phones & no_show_warning');
console.log('PASS [3/6]: Services & MultiShopAddOnModal critical DB fixes verified');

// 4. Rider Criticals
const demoStore = read('src/services/demoStore.ts');
assert.ok(demoStore.includes('countDistinctRiderActiveTasks') && demoStore.includes('invalidateRiderActiveOrdersCache'), 'DemoStore must count distinct bundle tasks and expose cache invalidation');

const riderIdx = read('app/(rider)/index.tsx');
assert.ok(
  riderIdx.includes('computeRiderWorkloadSlots') && riderIdx.includes('canAcceptBundleSlots'),
  'rider/index must use shared computeRiderWorkloadSlots & canAcceptBundleSlots matching SQL'
);
assert.ok(!/\.from\(['"]orders['"]\)[\s\S]{0,160}\bshop_name\b/.test(riderIdx), 'rider/index must not select non-existent orders.shop_name');

const activeJob = read('app/(rider)/active-job.tsx');
assert.ok(activeJob.includes('lastConsumedParamKeyRef'), 'active-job must consume route params only once per navigation');
assert.ok(activeJob.includes('claimRes.phone_banned === true'), 'active-job must ban locally only when server confirms phone_banned === true');
assert.ok(activeJob.includes('bundleCombinedCashTotal') && activeJob.includes('bundleCombinedPayout'), 'active-job must display combined bundle cash/payout');
assert.ok(activeJob.includes('renderLaundryActiveLegsSection'), 'active-job must render laundryActiveLegs even when activeOrders.length > 0');
assert.ok(activeJob.includes('จุดรับพัสดุต้นทาง'), 'active-job must support Express/Parcel Rule #26 copy');

const riderWallet = read('app/(rider)/wallet.tsx');
assert.ok(!/\.from\(['"]orders['"]\)[\s\S]{0,200}\bcreated_at\b/.test(riderWallet), 'rider/wallet must not select non-existent orders.created_at');
console.log('PASS [4/6]: Rider critical bugs (bundle cap, cache race, params snapback, laundry legs, Rule #26) verified');

// 5. Merchant, Auth & Admin Criticals
const merchantIdx = read('app/(merchant)/index.tsx');
assert.ok(/businessType === 'laundry'\s*\?\s*'\/\(merchant\)\/laundry'\s*:\s*'\/\(merchant\)\/orders'/.test(merchantIdx), 'merchant/index bell must route laundry shops to laundry screen');

const merchantOrders = read('app/(merchant)/orders.tsx');
assert.ok(merchantOrders.includes("router.replace('/(merchant)/laundry'") && merchantOrders.includes("can('can_manage_orders')"), 'merchant/orders must redirect laundry shops and enforce can_manage_orders');

const merchantLaundry = read('app/(merchant)/laundry.tsx');
assert.ok(merchantLaundry.includes("can('can_manage_orders')"), 'merchant/laundry must enforce can_manage_orders');

const merchantMenu = read('app/(merchant)/menu.tsx');
assert.ok(merchantMenu.includes("can('can_toggle_menu_stock')") && merchantMenu.includes('handleToggleItemAvailability'), 'merchant/menu must enforce can_toggle_menu_stock and auto-restock tracked zero-stock items');

const riderReg = read('app/(auth)/rider-register.tsx');
assert.ok(riderReg.includes('isPreservedMaskedId ? nationalId.trim() : cleanNationalId'), 'rider-register must preserve masked National ID on needs_revision');

const forgotPw = read('app/(auth)/forgot-password.tsx');
assert.ok(forgotPw.includes('prepare_email_password_reset') && forgotPw.includes('complete_email_password_reset'), 'forgot-password must wire prepare/complete email OTP reset');
assert.ok(forgotPw.includes('establishedTempSession') && forgotPw.includes('6–8 หลัก'), 'forgot-password must support 6-8 digit Email OTP and sign out temp session in finally');

const complaints = read('app/(admin)/complaints.tsx');
assert.ok(!complaints.includes('if (unseenOpenCount === 0) return;'), 'admin/complaints must not skip loading when unseenOpenCount === 0');

const verify = read('app/(admin)/verify.tsx');
assert.ok(!/\.from\(['"]orders['"]\)[\s\S]{0,180}\bcreated_at\b/.test(verify), 'admin/verify must not select non-existent orders.created_at');
assert.ok(verify.includes('if (!isScreenFocused) return;'), 'admin/verify must guard unseenVerifyCount clear by focus');
console.log('PASS [5/6]: Merchant, Auth & Admin critical bugs verified');

// 6. Rule #26 3-consecutive copy sync
for (const docRel of [
  'AGENTS.md',
  'founder-mindset/01-founder-profile-and-working-style.md',
  'src/components/DumriPolicyModal.tsx',
  'src/constants/partnerHelpGuide.ts',
  'src/constants/appVisualUserGuide.ts',
  'src/components/AdminBannedPhonesPanel.tsx',
  'app/(auth)/merchant-register.tsx',
  'app/(auth)/rider-register.tsx',
]) {
  const txt = read(docRel);
  assert.ok(txt.includes('3 ครั้งติดต่อกัน') || txt.includes('ติดต่อกันครบ 3') || txt.includes('ติดต่อกัน 3 ครั้ง'), `Missing 3-consecutive no-show rule copy in ${docRel}`);
}
console.log('PASS [6/6]: Rule #26 3-consecutive no-show copy synced across rules, guides, and apps');
console.log('=== ALL 6/6 v7.90 TESTS PASSED ===');
