const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const ROOT = __dirname;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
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
  console.log('=== v7.34 Strict 3-Channel Isolated Order Chat Tests ===');

  const store = new Map();
  const dbRows = [];
  const queryLog = [];
  let nextId = 1;
  const rtCallbacks = [];

  const mockSupabase = {
    from(table) {
      assert.strictEqual(table, 'order_chat_messages');
      const state = { filters: {}, inFilters: {}, neqFilters: {}, op: 'select', payload: null };
      const api = {
        select(cols, opts) {
          state.selectOpts = opts;
          return api;
        },
        eq(k, v) {
          state.filters[k] = v;
          return api;
        },
        neq(k, v) {
          state.neqFilters[k] = v;
          return api;
        },
        in(k, arr) {
          state.inFilters[k] = arr;
          return api;
        },
        order() {
          return api;
        },
        limit() {
          queryLog.push({ op: 'select', filters: { ...state.filters } });
          const matched = dbRows
            .filter(
              (r) =>
                (state.filters.order_id == null || r.order_id === state.filters.order_id) &&
                (state.filters.chat_channel == null || r.chat_channel === state.filters.chat_channel)
            )
            .slice()
            .reverse();
          return Promise.resolve({ data: matched, error: null });
        },
        insert(row) {
          state.op = 'insert';
          state.payload = row;
          return {
            select() {
              return {
                single() {
                  const rec = {
                    id: nextId++,
                    created_at: new Date().toISOString(),
                    ...row,
                  };
                  dbRows.push(rec);
                  queryLog.push({ op: 'insert', chat_channel: rec.chat_channel, order_id: rec.order_id });
                  return Promise.resolve({ data: rec, error: null });
                },
              };
            },
          };
        },
        update(patch) {
          state.op = 'update';
          state.payload = patch;
          return api;
        },
        then(resolve) {
          // Used for head:true count queries (getUnreadCountForRole) or update().select()
          if (state.op === 'update') {
            queryLog.push({ op: 'update', filters: { ...state.filters }, neq: { ...state.neqFilters } });
            const updated = [];
            for (const r of dbRows) {
              if (
                r.order_id === state.filters.order_id &&
                r.chat_channel === state.filters.chat_channel &&
                r.sender_role !== state.neqFilters.sender_role &&
                r.is_read === false
              ) {
                r.is_read = true;
                updated.push({ id: r.id });
              }
            }
            return resolve({ data: updated, error: null });
          }
          queryLog.push({ op: 'count', inFilters: { ...state.inFilters }, neq: { ...state.neqFilters } });
          const count = dbRows.filter(
            (r) =>
              state.inFilters.order_id.includes(r.order_id) &&
              state.inFilters.chat_channel.includes(r.chat_channel) &&
              r.sender_role !== state.neqFilters.sender_role &&
              r.is_read === false
          ).length;
          return resolve({ count, error: null });
        },
      };
      return api;
    },
    channel(name) {
      const ch = {
        name,
        on(_type, _filter, cb) {
          rtCallbacks.push({ name, cb });
          return ch;
        },
        subscribe() {
          return ch;
        },
      };
      return ch;
    },
    removeChannel() {},
  };

  const chatMod = loadTsModule('src/services/orderChatService.ts', {
    '@react-native-async-storage/async-storage': {
      __esModule: true,
      default: {
        getItem: async (k) => (store.has(k) ? store.get(k) : null),
        setItem: async (k, v) => {
          store.set(k, v);
        },
      },
    },
    '../lib/supabase': { supabase: mockSupabase },
  });

  await test('1. resolveOrderChatChannel & getChannelsForRole isolate all 3 pairs deterministically', () => {
    assert.strictEqual(chatMod.resolveOrderChatChannel('customer', 'rider'), 'customer_rider');
    assert.strictEqual(chatMod.resolveOrderChatChannel('customer', 'merchant'), 'customer_merchant');
    assert.strictEqual(chatMod.resolveOrderChatChannel('customer', 'shop'), 'customer_merchant');
    assert.strictEqual(chatMod.resolveOrderChatChannel('merchant', 'customer'), 'customer_merchant');
    assert.strictEqual(chatMod.resolveOrderChatChannel('merchant', 'rider'), 'rider_merchant');
    assert.strictEqual(chatMod.resolveOrderChatChannel('rider', 'customer'), 'customer_rider');
    assert.strictEqual(chatMod.resolveOrderChatChannel('rider', 'merchant'), 'rider_merchant');

    assert.deepStrictEqual(chatMod.getChannelsForRole('customer'), ['customer_rider', 'customer_merchant']);
    assert.deepStrictEqual(chatMod.getChannelsForRole('merchant'), ['customer_merchant', 'rider_merchant']);
    assert.deepStrictEqual(chatMod.getChannelsForRole('rider'), ['customer_rider', 'rider_merchant']);
  });

  await test('2. OrderChatService isolates customer_rider vs customer_merchant messages, caches & unread counts', async () => {
    await chatMod.OrderChatService.sendMessage(3, 'รับงานยัง', 'customer', 'Romrawin', {
      senderUserId: 16,
      channel: 'customer_rider',
    });
    await chatMod.OrderChatService.sendMessage(3, 'ไม่ใส่ผักนะครับ', 'customer', 'Romrawin', {
      senderUserId: 16,
      channel: 'customer_merchant',
    });
    await chatMod.OrderChatService.sendMessage(3, 'รับทราบครับร้านกำลังทำ', 'merchant', 'DUMRI Coffee', {
      senderUserId: 12,
      channel: 'customer_merchant',
    });

    const riderMsgs = await chatMod.OrderChatService.getMessages(3, { channel: 'customer_rider' });
    const merchantMsgs = await chatMod.OrderChatService.getMessages(3, { channel: 'customer_merchant' });

    assert.strictEqual(riderMsgs.length, 1, 'Rider room must ONLY contain customer_rider messages');
    assert.strictEqual(riderMsgs[0].text, 'รับงานยัง');
    assert.strictEqual(riderMsgs[0].chat_channel, 'customer_rider');

    assert.strictEqual(merchantMsgs.length, 2, 'Merchant room must ONLY contain customer_merchant messages');
    assert.ok(merchantMsgs.every((m) => m.chat_channel === 'customer_merchant'));
    assert.ok(!merchantMsgs.some((m) => m.text === 'รับงานยัง'), 'Merchant must NEVER see Customer->Rider message');

    // Merchant unread count should ONLY count customer_merchant message from customer (1), NOT customer_rider
    const merchantUnread = await chatMod.OrderChatService.getUnreadCountForRole([3], 'merchant');
    assert.strictEqual(merchantUnread, 1);

    // Rider unread count should ONLY count customer_rider message from customer (1), NOT customer_merchant
    const riderUnread = await chatMod.OrderChatService.getUnreadCountForRole([3], 'rider');
    assert.strictEqual(riderUnread, 1);

    // Marking customer_merchant read as merchant must NOT touch customer_rider unread state
    await chatMod.OrderChatService.markAsRead(3, 'merchant', 'customer_merchant');
    assert.strictEqual(await chatMod.OrderChatService.getUnreadCountForRole([3], 'merchant'), 0);
    assert.strictEqual(await chatMod.OrderChatService.getUnreadCountForRole([3], 'rider'), 1);
  });

  await test('3. Realtime subscribe filters incoming INSERT events by chat_channel', async () => {
    const receivedRider = [];
    const unsub = chatMod.OrderChatService.subscribe(
      3,
      (msgs) => receivedRider.push(msgs.length),
      'customer_rider'
    );
    const riderSub = rtCallbacks[rtCallbacks.length - 1];
    assert.ok(riderSub && riderSub.name.includes('customer_rider'));

    // Event for customer_merchant must be ignored by customer_rider subscriber
    await riderSub.cb({ new: { order_id: 3, chat_channel: 'customer_merchant' } });
    assert.strictEqual(receivedRider.length, 0, 'Must ignore realtime events from another channel');

    // Event for customer_rider must refresh subscriber
    await riderSub.cb({ new: { order_id: 3, chat_channel: 'customer_rider' } });
    assert.strictEqual(receivedRider.length, 1);
    unsub();
  });

  await test('4. v7.34 SQL migration enforces chat_channel column, check constraint, backfill, index, immutability & strict 2-party RLS', () => {
    const sql = read('supabase/migrations/20261221140000_v734_isolated_chat_channels.sql');
    assert.ok(sql.includes("ADD COLUMN IF NOT EXISTS chat_channel text NOT NULL DEFAULT 'customer_rider'"));
    assert.ok(sql.includes("CHECK (chat_channel IN ('customer_rider', 'customer_merchant', 'rider_merchant'))"));
    assert.ok(sql.includes("SET chat_channel = 'customer_merchant'"));
    assert.ok(sql.includes('idx_order_chat_messages_order_channel_created'));
    assert.ok(sql.includes('OR NEW.chat_channel IS DISTINCT FROM OLD.chat_channel'));
    assert.ok(sql.includes('CREATE POLICY order_chat_select_participants'));
    assert.ok(sql.includes('CREATE POLICY order_chat_insert_participants'));
    assert.ok(sql.includes('CREATE POLICY order_chat_mark_read_participants'));
    assert.ok(sql.includes("chat_channel = 'customer_rider'\n            AND o.rider_id IS NOT NULL"));
    assert.ok(sql.includes("chat_channel = 'rider_merchant'\n            AND o.rider_id IS NOT NULL"));
  });

  await test('5. app/chat.tsx renders 2-tab channel switcher, passes chatChannel everywhere & locks rider room until assigned', () => {
    const src = read('app/chat.tsx');
    assert.ok(src.includes('resolveOrderChatChannel(senderRole, activeTarget)'));
    assert.ok(src.includes('channelSwitchBar'));
    assert.ok(src.includes('canChatInActiveChannel'));
    assert.ok(src.includes('{ channel: chatChannel }'));
    assert.ok(src.includes('OrderChatService.markAsRead(orderIdNum, senderRole, chatChannel)'));
    assert.ok(src.includes('สลับไปแชทกับร้านค้าแทน'));
    assert.ok(src.includes('editable={canChatInActiveChannel}'));
  });

  await test('6. app/(customer)/support.tsx isolates Rider Chat modal to customer_rider and locks composer when rider_id is null', () => {
    const src = read('app/(customer)/support.tsx');
    assert.ok(src.includes("channel: 'customer_rider'"));
    assert.ok(src.includes("'customer_rider'"));
    assert.ok(src.includes('const hasAssignedRider = Boolean(order.rider_id);'));
    assert.ok(src.includes('const hasModalRider = Boolean(selectedRiderOrder?.rider_id);'));
    assert.ok(src.includes('editable={hasModalRider}'));
    assert.ok(src.includes('เปิดแชทกับร้านค้าแทน'));
  });

  console.log(`\nALL ${passed} v7.34 TESTS PASSED!`);
})().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
