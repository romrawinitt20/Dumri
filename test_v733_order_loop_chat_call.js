const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const ROOT = __dirname;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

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
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    return require(id);
  };
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`,
    { filename: fullPath }
  );
  fn(mod.exports, customRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

(async () => {
  console.log('=== v7.33 Order-to-Rider Loop, Android 11+ Real Phone Call & Bidirectional Chat/Call Tests ===');

  await test('1. phoneCall.ts calls Linking.openURL(tel:...) directly on Android 11+ even when canOpenURL returns false', async () => {
    const openedUrls = [];
    const alerts = [];
    let canOpenCalled = false;
    const phoneMod = loadTsModule('src/utils/phoneCall.ts', {
      'react-native': {
        Platform: { OS: 'android' },
        Linking: {
          canOpenURL: async () => {
            canOpenCalled = true;
            return false;
          },
          openURL: async (url) => {
            openedUrls.push(url);
          },
        },
      },
      './alert': {
        showAlert: (title, msg) => alerts.push({ title, msg }),
      },
    });

    assert.strictEqual(phoneMod.cleanPhoneNumber('062-762-7202'), '0627627202');
    assert.strictEqual(phoneMod.cleanPhoneNumber('+66 98-182-9767'), '+66981829767');

    const ok = await phoneMod.callPhoneNumber('062-762-7202', 'ลูกค้า');
    assert.strictEqual(ok, true, 'callPhoneNumber must succeed on Android 11+');
    assert.strictEqual(canOpenCalled, false, 'Must NOT call Linking.canOpenURL on Android 11+');
    assert.deepStrictEqual(openedUrls, ['tel:0627627202']);
    assert.strictEqual(alerts.length, 0);
  });

  await test('2. phoneCall.ts validates empty/short numbers and falls back cleanly if Linking.openURL throws', async () => {
    const alerts = [];
    const phoneMod = loadTsModule('src/utils/phoneCall.ts', {
      'react-native': {
        Platform: { OS: 'android' },
        Linking: {
          canOpenURL: async () => false,
          openURL: async () => {
            throw new Error('No dialer activity');
          },
        },
      },
      './alert': {
        showAlert: (title, msg) => alerts.push({ title, msg }),
      },
    });

    assert.strictEqual(await phoneMod.callPhoneNumber('', 'ร้านค้า'), false);
    assert.strictEqual(await phoneMod.callPhoneNumber('12345', 'ร้านค้า'), false);
    assert.strictEqual(await phoneMod.callPhoneNumber('0981829767', 'ร้านค้า'), false);
    assert.strictEqual(alerts.length, 3);
    assert.ok(alerts[2].msg.includes('0981829767'));
  });

  await test('3. phoneCall.ts source has zero Linking.canOpenURL gating', () => {
    const src = read('src/utils/phoneCall.ts');
    assert.ok(!src.includes('await Linking.canOpenURL'), 'Must NOT gate tel: on Linking.canOpenURL');
    assert.ok(src.includes('await Linking.openURL(telUri)'));
  });

  await test('4. v7.33 SQL migration fixes fn_rider_available_jobs, fn_rider_accept_job, fn_merchant_set_order_status, fn_order_detail, and trigger', () => {
    const sql = read('supabase/migrations/20261221120000_v733_order_loop_rider_jobs_and_notif_fix.sql');
    assert.ok(sql.includes("COALESCE(NULLIF(btrim(m.phone), ''), mu.phone)"), 'fn_order_detail must fallback shop_phone to users.phone');
    assert.ok(sql.includes('DROP FUNCTION IF EXISTS public.fn_rider_available_jobs();'));
    assert.ok(sql.includes('LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id'), 'Must LEFT JOIN merchant_profiles for Ride/Parcel/Express');
    assert.ok(sql.includes('can_accept_now boolean'), 'Must return can_accept_now column');
    assert.ok(sql.includes('shortfall_amount numeric'), 'Must return shortfall_amount column');
    assert.ok(sql.includes('required_credit numeric'), 'Must return required_credit column');
    assert.ok(sql.includes("IN ('ride', 'parcel', 'express', 'mart')"), 'Must dispatch non-food placed orders');
    assert.ok(sql.includes('IF v_o.merchant_id IS NOT NULL THEN'), 'fn_rider_accept_job must guard NULL merchant_id notifications');
    assert.ok(sql.includes("'target_app_variant', 'customer'"), 'Customer status notifications must set target_app_variant');
    assert.ok(sql.includes("'payment_method', NEW.payment_method::text"), 'Trigger must include payment_method in rider_new_job payload');
    assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_rider_available_jobs() FROM PUBLIC, anon;'));
    assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_rider_accept_job(bigint) FROM PUBLIC, anon;'));
    assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) FROM PUBLIC, anon;'));
    assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;'));
  });

  await test('5. app/chat.tsx supports target param and renders multi-party real call pills', () => {
    const src = read('app/chat.tsx');
    assert.ok(src.includes('target?: string'), 'chat.tsx must accept target query param');
    assert.ok(src.includes('directCallBar'), 'chat.tsx must render directCallBar');
    assert.ok(src.includes('📞 โทรร้าน'));
    assert.ok(src.includes('📞 โทรไรเดอร์'));
    assert.ok(src.includes('📞 โทรลูกค้า'));
  });

  await test('6. app/order.tsx provides both Chat and Call on BOTH Shop and Rider cards', () => {
    const src = read('app/order.tsx');
    assert.ok(src.includes('/chat?orderId=${orderId}&target=merchant'), 'Shop card must have direct Chat button');
    assert.ok(src.includes('/chat?orderId=${orderId}&target=rider'), 'Rider card must have direct Chat button');
    assert.ok(src.includes('callPhoneNumber(shopPhone'), 'Shop card must call real shopPhone');
    assert.ok(src.includes('callPhoneNumber(resolvedRiderPhone'), 'Rider card must call real riderPhone');
  });

  await test('7. app/(customer)/support.tsx hydrates phones and offers both Shop & Rider Chat and Call', () => {
    const src = read('app/(customer)/support.tsx');
    assert.ok(src.includes('const initiateShopCall = async'));
    assert.ok(src.includes('const initiateRiderCall = async'));
    assert.ok(src.includes('/chat?orderId=${order.id}&target=merchant'));
    assert.ok(src.includes("tr('📞 โทรร้านค้า', '📞 Call Store')"));
    assert.ok(src.includes("tr('📞 โทรไรเดอร์', '📞 Call Rider')"));
  });

  await test('8. app/(merchant)/orders.tsx and app/(rider)/active-job.tsx offer both Chat & Call for counterparts', () => {
    const merchantOrders = read('app/(merchant)/orders.tsx');
    assert.ok(merchantOrders.includes('/chat?orderId=${detailOrder.id}&target=rider'), 'Merchant must be able to chat with rider');
    assert.ok(merchantOrders.includes('/chat?orderId=${detailOrder.id}&target=customer'), 'Merchant must be able to chat with customer');
    assert.ok(merchantOrders.includes('detailOrder.contact_phone || detailOrder.customer_phone'));

    const riderActive = read('app/(rider)/active-job.tsx');
    assert.ok(riderActive.includes('/chat?orderId=${activeOrder.id}&target=merchant'), 'Rider must be able to chat with merchant');
    assert.ok(riderActive.includes('💬 แชทร้าน'));
    assert.ok(riderActive.includes('activeOrder?.contact_phone || activeOrder?.customer_phone'));
  });

  await test('9. app/(rider)/index.tsx & _layout.tsx show waiting cash jobs with shortfall CTA and no siren spam', () => {
    const riderHome = read('app/(rider)/index.tsx');
    assert.ok(riderHome.includes('can_accept_now?: boolean'));
    assert.ok(riderHome.includes('shortfall_amount?: number'));
    assert.ok(riderHome.includes('isCashBlocked = job.payment_method === \'cash\' && job.can_accept_now === false'));
    assert.ok(riderHome.includes('เพื่อรับงานเงินสดนี้ →'));
    assert.ok(!riderHome.includes('กันคิวงานเงินสดอยู่'), 'Must NOT re-introduce removed v7.32 box wording');

    const riderLayout = read('app/(rider)/_layout.tsx');
    assert.ok(riderLayout.includes('if (job?.can_accept_now === false) continue;'), 'Rider layout must skip siren spam for unaffordable cash jobs');
  });

  console.log(`\nALL ${passed} v7.33 TESTS PASSED!`);
})().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
