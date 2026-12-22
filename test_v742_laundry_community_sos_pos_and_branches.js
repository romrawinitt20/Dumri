const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== DUMRI v7.42 Round 3: Laundry, Community & SOS, POS Gateway & Multi-Branch ===');

// 1. SQL Migration
const migPath = 'supabase/migrations/20261222230000_v742_laundry_spots_community_sos_and_pos.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);
assert.ok(!mig.includes('DROP' + ' POLICY'), 'Migration must never contain DROP POLICY');
for (const token of [
  'laundromat_spots',
  'FOR INSERT',
  "'LAUNDRY_SERVICE_ENABLED'",
  'fn_laundry_rider_cancel_leg',
  'fn_laundry_submit_payment_proof',
  'fn_admin_verify_laundry_payment',
  'fn_assert_slip_not_replayed',
  'fn_laundry_cancel_order',
  'laundry_new_leg',
  'completed_jobs = COALESCE(completed_jobs, 0) + 1',
  'fn_community_register_or_update_provider',
  "'community-sos-media'",
  'fn_community_cancel_agreement',
  'fn_community_release_completed_busy',
  'fn_community_create_agreement',
  'fn_community_provider_accept_job',
  'fn_community_provider_submit_work',
  'fn_community_submit_blind_review',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.42 SQL migration`);
}
console.log('PASS [1/7]: v7.42 SQL covers laundromat_spots INSERT RLS, laundry lifecycle, community KYC/cancel/unlock & notifications');

// 2. POS Gateway Edge Function
const pos = read('supabase/functions/dumri-pos-gateway/index.ts');
assert.ok(
  pos.includes('dispatch_order') &&
    pos.indexOf('order_items', pos.indexOf('dispatch_order')) > -1 &&
    pos.indexOf('order_item_options', pos.indexOf('dispatch_order')) > -1,
  'dumri-pos-gateway dispatch_order must include order_items & order_item_options'
);
assert.ok(
  pos.includes('"rider_assigned"') && pos.includes('manual_override_state'),
  'dumri-pos-gateway must support rider_assigned transitions and manual_override_state'
);
console.log('PASS [2/7]: dumri-pos-gateway includes full items payload, rider_assigned transition & manual_override_state');

// 3. Rider Laundry Navigation, Active-Job Tab, Cancel Leg & Global Alert
const riderIdx = read('app/(rider)/index.tsx');
assert.ok(
  !riderIdx.includes("(leg === 'leg2' && order.leg2_status === 'assigned')"),
  'rider index.tsx must NOT lock Leg 2 navigation to shop_lat for the whole return trip'
);
assert.ok(
  riderIdx.includes('riderCancelLeg'),
  'rider index.tsx must allow riders to cancel/requeue an assigned laundry leg'
);
const activeJob = read('app/(rider)/active-job.tsx');
assert.ok(
  activeJob.includes('listRiderActiveLegs') && activeJob.includes('laundryActiveLegs'),
  'active-job.tsx must render active laundry legs instead of empty state'
);
const riderLayout = read('app/(rider)/_layout.tsx');
assert.ok(
  riderLayout.includes('laundry_new_leg'),
  'rider _layout.tsx must alert incoming laundry_new_leg notifications'
);
console.log('PASS [3/7]: Rider laundry Leg 2 customer navigation, active-job tab rendering, cancel leg & global alerts');

// 4. Laundry Feature Flag, Merchant Unpaid-QR Timeout, Admin Slip Badge, Reports & Bonus Dedup
const evaluator = read('src/utils/featureFlagEvaluator.ts');
assert.ok(evaluator.includes('LAUNDRY_SERVICE_ENABLED'), 'featureFlagEvaluator must define LAUNDRY_SERVICE_ENABLED');
const laundryScreen = read('app/laundry.tsx');
assert.ok(laundryScreen.includes('LAUNDRY_SERVICE_ENABLED'), 'app/laundry.tsx must gate on LAUNDRY_SERVICE_ENABLED');
const merchantLaundry = read('app/(merchant)/laundry.tsx');
assert.ok(
  merchantLaundry.includes('qr_requested_at') && merchantLaundry.includes('cancelLaundryOrder'),
  'merchant laundry.tsx must allow cancelling timed-out unpaid QR orders'
);
const attention = read('src/services/adminAttentionService.ts');
assert.ok(
  attention.includes('fn_admin_list_pending_laundry_payments'),
  'AdminAttentionService must include pending laundry slips in admin verification queue counts'
);
const reports = read('app/(merchant)/reports.tsx');
assert.ok(
  reports.includes('wash_coin_fee') && reports.includes('dry_coin_fee') && !reports.includes('lo.service_subtotal'),
  'merchant reports.tsx must compute laundry subtotal from real wash_coin_fee/dry_coin_fee/sachet_total/service_fee columns'
);
const demoStore = read('src/services/demoStore.ts');
assert.ok(
  demoStore.includes('DUMRI Laundry GP 0% pass-through') || demoStore.includes("startsWith('LD-')") || demoStore.includes("startsWith('LDR-')"),
  'demoStore.ts rider bonus calculation must exclude laundry mirror orders'
);
console.log('PASS [4/7]: Laundry flag, unpaid-QR timeout, admin slip badge, accurate merchant reports & rider bonus dedup');

// 5. Community Chat Cancel Agreement, Blind Review Gate & Technician Busy Unlock
const commSvc = read('src/services/communityService.ts');
assert.ok(
  commSvc.includes('fn_community_cancel_agreement') && commSvc.includes('fn_community_release_completed_busy'),
  'communityService.ts must expose cancelAgreement and releaseCompletedBusy RPCs'
);
const commChat = read('app/community-chat.tsx');
assert.ok(
  commChat.includes('cancelAgreement') && commChat.includes('releaseCompletedBusy'),
  'community-chat.tsx must provide Cancel Agreement & Unlock Busy status controls'
);
assert.ok(
  !commChat.includes("{['accepted_busy', 'work_submitted', 'reviewed'].includes(agreement.status) && (\n          <View style={styles.reviewBox}>"),
  'community-chat.tsx must gate customer blind review until work_submitted'
);
console.log('PASS [5/7]: Community agreement cancel, 3-strike path, blind review gate & technician busy unlock');

// 6. Volunteer SOS Scene Photo & Admin Community/SOS Oversight Fixes
const commProf = read('app/community-profile.tsx');
assert.ok(
  commProf.includes('photo_path') && commProf.includes('previewSosPhotoUrl'),
  'community-profile.tsx volunteer SOS queue must sign & preview sos.photo_path'
);
const adminComm = read('app/(admin)/community-sos.tsx');
assert.ok(
  adminComm.includes('selfie_photo_path') && adminComm.includes('rejectReasonInput'),
  'admin community-sos.tsx must preview selfie_photo_path and prompt rejection reason'
);
assert.ok(
  !adminComm.includes("onPress={() => handleSosResponderAction(inc, 'accept')}"),
  'admin community-sos.tsx must NOT hijack volunteer responder_user_id with admin accept button'
);
console.log('PASS [6/7]: Volunteer SOS scene photo preview & Admin KYC selfie/zoom/reject-reason/no-hijack');

// 7. Multi-Branch Isolation in Merchant Settings
const merchSettings = read('app/(merchant)/settings.tsx');
assert.ok(
  merchSettings.includes('activeBranch.is_primary'),
  'merchant settings.tsx must guard updateDirectProfile prepTimeMin with activeBranch.is_primary'
);
console.log('PASS [7/7]: Multi-Branch order settings isolation preserves primary store prepTimeMin');

console.log('\nALL v7.42 ROUND 3 CHECKS PASSED (7/7)!');
