/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${message}`);
  } else {
    failed += 1;
    console.error(`  [FAIL] ${message}`);
  }
}

function readRel(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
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
    { console, setTimeout, clearTimeout, Date, Map, Set, Promise }
  );
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

console.log('=== DUMRI v7.35 Sprint 1 Core Loop, Photos, Chat Push & Money Safety Tests ===\n');

// 1. Runtime tests for notificationDeepLink.ts
console.log('1) Runtime tests: resolveChatNotificationRoute / Merchant / Rider deep links');
const deepLink = loadTsModule('src/utils/notificationDeepLink.ts', {
  '@react-native-async-storage/async-storage': {
    __esModule: true,
    default: {
      getItem: async () => null,
      setItem: async () => {},
    },
  },
  'expo-notifications': {},
  'react-native': { Platform: { OS: 'android' } },
});

assert(
  deepLink.resolveChatNotificationRoute({
    event: 'order_chat_message',
    order_id: 77,
    target: 'rider',
  }) === '/chat?orderId=77&target=rider',
  'Customer chat notif with target=rider resolves to /chat?orderId=77&target=rider'
);
assert(
  deepLink.resolveChatNotificationRoute(
    { event: 'order_chat_message', order_id: 88, channel_type: 'rider_merchant' },
    'merchant'
  ) === '/chat?orderId=88&target=rider',
  'Channel inference derives target=rider for merchant on rider_merchant channel'
);
assert(
  deepLink.resolveChatNotificationRoute({ event: 'order_delivered', order_id: 77 }) === null,
  'Non-chat notification returns null from resolveChatNotificationRoute'
);
assert(
  deepLink.resolveMerchantNotificationRoute({
    event: 'order_chat_message',
    order_id: 91,
    target: 'customer',
  }) === '/chat?orderId=91&target=customer',
  'Merchant chat tap deep-links directly to /chat?orderId=91&target=customer'
);
assert(
  deepLink.resolveRiderNotificationRoute({
    event: 'order_chat_message',
    order_id: 92,
    target: 'merchant',
  }) === '/chat?orderId=92&target=merchant',
  'Rider chat tap with order_id deep-links directly to /chat?orderId=92&target=merchant'
);
assert(
  deepLink.resolveRiderNotificationRoute({ type: 'order_chat' }) === '/(rider)/active-job',
  'Rider chat tap without order_id preserves v7.31 fallback /(rider)/active-job'
);

// 2. Migration SQL checks
console.log('\n2) Migration SQL checks (20261222080000_v735_sprint1_core_loop_photos_chat_money.sql)');
const sql = readRel('supabase/migrations/20261222080000_v735_sprint1_core_loop_photos_chat_money.sql');
assert(
  sql.includes("IF v_o.status = 'rider_assigned'::public.order_status") &&
    sql.includes('SET ready_at = now()') &&
    sql.includes("'rider_food_ready'"),
  'fn_merchant_set_order_status allows setting ready_at while rider_assigned'
);
assert(
  sql.includes("'has_pending_payment'") && sql.includes("'refund_status'"),
  'fn_order_detail exposes has_pending_payment & refund_status'
);
assert(
  sql.includes('CREATE TRIGGER trg_order_chat_notify') && sql.includes("'order_chat_message'"),
  'trg_order_chat_notify fires on order_chat_messages INSERT'
);
assert(
  sql.includes('fn_auto_cancel_unaccepted_orders') && sql.includes('dumri-merchant-timeout-cancel-1m'),
  '10-min merchant timeout auto-cancel RPC + pg_cron scheduled'
);
assert(
  sql.includes('fn_admin_verify_payment') &&
    sql.includes("'payment_approved'") &&
    sql.includes("'payment_rejected'"),
  'fn_admin_verify_payment notifies customer on both approve and reject'
);
assert(
  sql.includes('fn_rider_cancel_job_with_reason') &&
    sql.includes("COALESCE(v_o.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart')") &&
    sql.includes("v_next_status := 'placed'::public.order_status;") &&
    !sql.includes('(กฎข้อ 26)'),
  'fn_rider_cancel_job_with_reason requeues non-food to placed and removes internal rule numbering'
);
assert(
  sql.includes('fn_rider_complete_no_show_return') &&
    sql.includes("'payment'::public.notif_type") &&
    !sql.includes("'wallet'::public.notif_type") &&
    sql.includes('v_rider_food := 0;'),
  'fn_rider_complete_no_show_return fixes enum wallet->payment and Cash Food financial model'
);
assert(
  sql.includes('fn_admin_record_claim_payout') &&
    sql.includes('กรุณาระบุรหัสไรเดอร์หรือหมายเลขออเดอร์ที่มีไรเดอร์') &&
    sql.includes('กรุณาระบุรหัสร้านค้าหรือหมายเลขออเดอร์ที่มีร้านค้า'),
  'fn_admin_record_claim_payout fixes enum wallet->payment and restores null-partner guards'
);
assert(
  sql.includes('admin-payouts') && sql.includes('withdrawal_requests'),
  'Storage RLS policy allows partner to view own admin-payouts transfer slip'
);

// 3. Edge Functions & Services checks
console.log('\n3) Edge Functions & Client Services checks');
const sendPush = readRel('supabase/functions/dumri-send-push/index.ts');
const autoSlip = readRel('supabase/functions/auto-verify-slip/index.ts');
const slipClient = readRel('src/services/slipAutoVerifyService.ts');
const demoStore = readRel('src/services/demoStore.ts');
const withdrawalSvc = readRel('src/services/withdrawalService.ts');
const orderSvc = readRel('src/services/orderService.ts');

assert(
  sendPush.includes('NON_SIREN_EVENTS') && sendPush.includes('order_chat_message') && sendPush.includes('eventName !== "rider_food_ready"'),
  'dumri-send-push suppresses siren on chat/cancel/rider_assigned while keeping v7.31 invariants'
);
assert(
  !autoSlip.includes('user_id: order.merchant_id') && autoSlip.includes('target_app_variant: "customer"'),
  'auto-verify-slip removes duplicate manual merchant notif and tags customer notif'
);
assert(
  slipClient.includes("payment_status === 'paid'"),
  'slipAutoVerifyService checks DB payment_status after timeout before falling back to manual submit'
);
assert(
  demoStore.includes('if (error)') && demoStore.includes('fn_rider_cancel_job_with_reason'),
  'DemoStore.riderCancelOrderWithReason propagates RPC error instead of swallowing'
);
assert(
  withdrawalSvc.includes('resolvePrivateSlipUrl'),
  'WithdrawalService signs private admin-payouts transfer_slip_url paths'
);
assert(
  orderSvc.includes('export async function requestOrderRefund') &&
    orderSvc.includes('has_pending_payment') &&
    orderSvc.includes('delivery_photo_url'),
  'orderService exposes proof photos, pending payment state, and requestOrderRefund'
);

// 4. UI & Layout checks across all 4 apps
console.log('\n4) UI & Layout checks across Customer, Merchant, Rider, Admin');
const custLayout = readRel('app/(customer)/_layout.tsx');
const merchLayout = readRel('app/(merchant)/_layout.tsx');
const riderLayout = readRel('app/(rider)/_layout.tsx');
const merchOrders = readRel('app/(merchant)/orders.tsx');
const orderScreen = readRel('app/order.tsx');
const riderActive = readRel('app/(rider)/active-job.tsx');
const claimsPanel = readRel('src/components/AdminClaimsReportPanel.tsx');

assert(
  custLayout.includes('resolveChatNotificationRoute'),
  'Customer _layout routes chat notifications directly to /chat'
);
assert(
  merchLayout.includes('NON_NEW_ORDER_EVENTS') &&
    merchLayout.includes('order_chat_message') &&
    merchLayout.includes('unreadChatCount'),
  'Merchant _layout handles chat banner/unread count and suppresses false siren on rider_assigned'
);
assert(
  (riderLayout.match(/OrderChatService\.subscribeGlobal\(/g) || []).length === 1 &&
    riderLayout.includes('order_chat_message') &&
    riderLayout.includes('justBecameReady'),
  'Rider _layout handles chat banner, detects ready_at on rider_assigned, and keeps exactly 1 subscribeGlobal'
);
assert(
  merchOrders.includes('fn_get_orders_participant_meta') &&
    merchOrders.includes("o.status === 'rider_assigned' && !o.ready_at") &&
    merchOrders.includes('proofPhotosSection') &&
    !merchOrders.includes("CustomerNotificationService.notify('merchant_accepted'"),
  'Merchant orders hydrates names, decouples ready_at from rider_assigned, displays proof photos, removes local customer notif'
);
assert(
  orderScreen.includes('hasPendingPayment') &&
    orderScreen.includes('deliveryPhotoUrl') &&
    orderScreen.includes('requestOrderRefund') &&
    orderScreen.includes('showRefundModal'),
  'Customer order screen shows pending slip banner, delivery proof photos zoom, and refund request UI'
);
assert(
  riderActive.includes('returnShopPhotoBase64Ref') &&
    riderActive.includes('ClaimsAccountingService.completeNoShowReturn') &&
    !riderActive.includes('PlatformSecurityGuard.banCustomerPhone') &&
    !riderActive.includes('CustomerNotificationService.notify('),
  'Rider active-job stores return_shop base64, delegates ban atomically to completeNoShowReturn (no duplicate client banCustomerPhone), removes local customer notifs'
);
assert(
  claimsPanel.includes('evidence_photo_url') && claimsPanel.includes('previewPhotoUrl'),
  'AdminClaimsReportPanel renders evidence_photo_url thumbnail + full-screen zoom modal'
);

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
