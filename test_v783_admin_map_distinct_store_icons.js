const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadTsModule(relPath) {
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
  fn((spec) => {
    if (spec.endsWith('CompactSelectDropdown')) return {};
    return require(spec);
  }, mod, mod.exports);
  return mod.exports;
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const storeCats = loadTsModule('src/constants/storeCategories.ts');
const fleetSrc = read('src/services/fleetService.ts');
const adminIdxSrc = read('app/(admin)/index.tsx');
const pkg = JSON.parse(read('package.json'));

check('5 distinct store visual kinds have unique icons, labels, and non-rider pin colors', () => {
  const kinds = ['food', 'drink', 'laundry', 'grocery', 'hardware'];
  const visuals = storeCats.ADMIN_MAP_SHOP_VISUALS;
  const icons = new Set();
  const colors = new Set();
  const forbiddenColors = new Set(['#16A34A', '#D97706', '#DC2626', '#4B5563']);

  for (const kind of kinds) {
    const meta = visuals[kind];
    assert.ok(meta, `Missing visual meta for ${kind}`);
    assert.strictEqual(meta.kind, kind);
    assert.ok(meta.icon && meta.labelTh && meta.pinBgColor && meta.badgeBgColor && meta.badgeBorderColor);
    assert.ok(!icons.has(meta.icon), `Duplicate icon ${meta.icon}`);
    assert.ok(!colors.has(meta.pinBgColor), `Duplicate pin color ${meta.pinBgColor}`);
    assert.ok(!forbiddenColors.has(meta.pinBgColor.toUpperCase()), `Pin color collides with rider/closed: ${meta.pinBgColor}`);
    icons.add(meta.icon);
    colors.add(meta.pinBgColor);
  }

  assert.strictEqual(visuals.food.icon, '🍽️');
  assert.strictEqual(visuals.drink.icon, '🧋');
  assert.strictEqual(visuals.laundry.icon, '🧺');
  assert.strictEqual(visuals.grocery.icon, '🛒');
  assert.strictEqual(visuals.hardware.icon, '🛠️');
});

check('resolveAdminMapShopVisual maps all 12 PARTNER_STORE_CATEGORIES + laundry + prevents description hijacking', () => {
  const expectedByCategory = {
    'อาหารตามสั่ง': 'food',
    'ข้าวมันไก่ / อาหารจานเดียว': 'food',
    'ก๋วยเตี๋ยว / บะหมี่': 'food',
    'ส้มตำ / ยำ / อาหารอีสาน': 'food',
    'เครื่องดื่ม / ชา-กาแฟ': 'drink',
    'เบเกอรี่ / ของหวาน': 'drink',
    'อาหารว่าง / ทานเล่น': 'food',
    'ร้านขายของสด / ผักผลไม้ / เนื้อสัตว์': 'grocery',
    'ร้านขายของชำ / มินิมาร์ท': 'grocery',
    'ร้านวัสดุก่อสร้าง / อุปกรณ์ช่าง / ฮาร์ดแวร์': 'hardware',
    'ของใช้ในครัวเรือน / เครื่องเขียน / เบ็ดเตล็ด': 'grocery',
    'อื่นๆ': 'food',
  };

  assert.strictEqual(storeCats.PARTNER_STORE_CATEGORIES.length, 12);
  for (const cat of storeCats.PARTNER_STORE_CATEGORIES) {
    const res = storeCats.resolveAdminMapShopVisual({ category: cat });
    assert.strictEqual(res.kind, expectedByCategory[cat], `Category "${cat}" expected ${expectedByCategory[cat]}, got ${res.kind}`);
  }

  // Laundry via businessType or category
  assert.strictEqual(storeCats.resolveAdminMapShopVisual({ businessType: 'laundry', category: 'อื่นๆ' }).kind, 'laundry');
  assert.strictEqual(storeCats.resolveAdminMapShopVisual({ category: 'บริการรับซัก-อบผ้า' }).kind, 'laundry');
  assert.strictEqual(storeCats.resolveAdminMapShopVisual({ category: 'ร้านซักอบรีด' }).kind, 'laundry');

  // Fallback inspection on name/description when category is generic or empty
  assert.strictEqual(storeCats.resolveAdminMapShopVisual({ category: 'อื่นๆ', name: 'ร้านป้าศรีของชำ' }).kind, 'grocery');
  assert.strictEqual(storeCats.resolveAdminMapShopVisual({ category: '', name: 'ช่างเอกอุปกรณ์การเกษตร' }).kind, 'hardware');
  assert.strictEqual(storeCats.resolveAdminMapShopVisual({ category: 'ร้านค้า', name: 'ชานมไข่มุกศรีธาตุ' }).kind, 'drink');
  assert.strictEqual(storeCats.resolveAdminMapShopVisual({ category: '', description: 'บริการซักอบด่วน 24 ชม.' }).kind, 'laundry');

  // Anti-hijack: explicit food/drink category must NOT be hijacked by incidental words in description
  assert.strictEqual(
    storeCats.resolveAdminMapShopVisual({
      category: 'อาหารตามสั่ง',
      description: 'ใช้วัตถุดิบของสดใหม่ทุกวัน ใกล้ร้านซักอบรีดและร้านอุปกรณ์ช่าง',
      name: 'ครัวคุณแม่',
    }).kind,
    'food'
  );
  assert.strictEqual(
    storeCats.resolveAdminMapShopVisual({
      category: 'เครื่องดื่ม / ชา-กาแฟ',
      description: 'เสิร์ฟแก้วหนา ใกล้มินิมาร์ท ซักอบรีด และฮาร์ดแวร์',
      name: 'บ้านกาแฟ',
    }).kind,
    'drink'
  );
});

check('fleetService.ts enriches FleetShop with laundryProviderIds, business_type & shop_kind', () => {
  assert.ok(fleetSrc.includes('business_type?: string;'), 'FleetShop missing business_type');
  assert.ok(fleetSrc.includes('description?: string;'), 'FleetShop missing description');
  assert.ok(fleetSrc.includes('shop_kind?: AdminMapShopVisualKind;'), 'FleetShop missing shop_kind');
  assert.ok(fleetSrc.includes('const laundryProviderIds = new Set<number>()'), 'getPartnerShops must build laundryProviderIds set');
  assert.ok(fleetSrc.includes("laundryProviderIds.has(id)"), 'getPartnerShops must cross-mark overlapping laundry providers');
  assert.ok(fleetSrc.includes('resolveAdminMapShopVisual({'), 'getPartnerShops must resolve shop visual kind');
  assert.ok(fleetSrc.includes('shop_kind: visual.kind'), 'getPartnerShops must attach shop_kind');
});

check('generateMultiMarkerMapHtml renders 5 distinct pin classes, icons, popups, and preserves icon when closed', () => {
  for (const kind of ['food', 'drink', 'laundry', 'grocery', 'hardware']) {
    assert.ok(fleetSrc.includes(`.pin-shop-${kind}`), `Missing CSS class .pin-shop-${kind}`);
  }
  assert.ok(fleetSrc.includes('.pin-shop {'), 'Must retain .pin-shop base class');
  assert.ok(fleetSrc.includes('function resolveShopVisual(s)'), 'Missing inline JS resolveShopVisual');
  assert.ok(
    fleetSrc.includes("isShopOpen ? ('pin-shop pin-shop-' + shopVis.kind) : 'pin-shop-closed'"),
    'Shop markers must attach .pin-shop + .pin-shop-<kind> when open and .pin-shop-closed when closed'
  );
  assert.ok(
    fleetSrc.includes("'<div class=\"pin-circle ' + shopPinCls + '\">' + shopVis.icon + '</div>'"),
    'Shop marker pin-circle must render shopVis.icon for both open and closed shops'
  );

  // Extract inline script helper & test runtime classification for 5 open + 1 closed laundry store
  const helperStart = fleetSrc.indexOf('var SHOP_VISUAL_MAP = {');
  const helperEnd = fleetSrc.indexOf('function rebuildMarkers(', helperStart);
  assert.ok(helperStart > 0 && helperEnd > helperStart, 'Could not locate inline SHOP_VISUAL_MAP block');
  const helperCode = fleetSrc.slice(helperStart, helperEnd);
  const ctx = {};
  vm.runInNewContext(helperCode, ctx);

  const samples = [
    { id: 1, name: 'ครัวป้าแดง', category: 'อาหารตามสั่ง', description: 'ใกล้ร้านซักผ้า', is_open: true, expectKind: 'food', expectIcon: '🍽️' },
    { id: 2, name: 'คาเฟ่ริมทาง', category: 'เครื่องดื่ม / ชา-กาแฟ', description: 'ใกล้มินิมาร์ท', is_open: true, expectKind: 'drink', expectIcon: '🧋' },
    { id: 3, name: 'สะอาดดีวอช', category: 'อื่นๆ', business_type: 'laundry', is_open: false, expectKind: 'laundry', expectIcon: '🧺' },
    { id: 4, name: 'โชห่วยท่าคันโท', category: 'ร้านขายของชำ / มินิมาร์ท', is_open: true, expectKind: 'grocery', expectIcon: '🛒' },
    { id: 5, name: 'รุ่งเรืองการช่าง', category: 'ร้านวัสดุก่อสร้าง / อุปกรณ์ช่าง / ฮาร์ดแวร์', is_open: true, expectKind: 'hardware', expectIcon: '🛠️' },
    { id: 6, name: 'ตลาดสดแม่สม', category: 'ร้านขายของสด / ผักผลไม้ / เนื้อสัตว์', is_open: true, expectKind: 'grocery', expectIcon: '🛒' },
  ];

  for (const s of samples) {
    const resolved = ctx.resolveShopVisual(s);
    assert.strictEqual(resolved.kind, s.expectKind, `Inline resolveShopVisual mismatch for ${s.name}`);
    assert.strictEqual(resolved.icon, s.expectIcon, `Inline icon mismatch for ${s.name}`);
    // Confirm parity with TS resolveAdminMapShopVisual
    const tsResolved = storeCats.resolveAdminMapShopVisual({
      category: s.category,
      businessType: s.business_type,
      description: s.description,
      name: s.name,
    });
    assert.strictEqual(resolved.kind, tsResolved.kind, `TS vs inline JS drift for ${s.name}`);
    assert.strictEqual(resolved.icon, tsResolved.icon, `TS vs inline JS icon drift for ${s.name}`);
  }
});

check('app/(admin)/index.tsx uses distinct icons in search & shop cards without adding category filters or nested Modals', () => {
  assert.ok(
    adminIdxSrc.includes("import { resolveAdminMapShopVisual } from '../../src/constants/storeCategories';"),
    'admin/index.tsx must import resolveAdminMapShopVisual'
  );

  const mapModalStart = adminIdxSrc.indexOf('visible={showMapModal}');
  assert.ok(mapModalStart > 0, 'showMapModal not found');
  const mapModalEnd = adminIdxSrc.indexOf('</Modal>', mapModalStart);
  assert.ok(mapModalEnd > mapModalStart, 'showMapModal closing tag not found');
  const mapModalSlice = adminIdxSrc.slice(mapModalStart, mapModalEnd);

  // No nested <Modal>
  assert.ok(!mapModalSlice.includes('<Modal'), 'Nested <Modal> detected inside showMapModal!');

  // Search suggestions and shop cards must use shopVis
  assert.ok(
    mapModalSlice.includes("isRider ? '🛵' : shopVis?.icon || '🍽️'"),
    'Search suggestions must render distinct store icons'
  );
  assert.ok(
    mapModalSlice.includes('<Text style={styles.riderAvatarText}>{shopVis.icon}</Text>'),
    'Shop cards must render distinct store icons'
  );

  // Verify zero hardcoded generic store icon in search suggestions or shop avatar
  assert.ok(!mapModalSlice.includes("isRider ? '🛵' : '🏪'"), 'Hardcoded 🏪 remains in search suggestions');
  assert.ok(!mapModalSlice.includes('<Text style={styles.riderAvatarText}>🏪</Text>'), 'Hardcoded 🏪 remains in shop card avatar');

  // Strict UI constraint: ONLY 3 map filter tabs (riders / shops / all), ZERO store-category filter tabs/dropdowns
  const tabMatches = [...mapModalSlice.matchAll(/handleTabChange\('([^']+)'\)/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabMatches, ['riders', 'shops', 'all'], `Expected strictly ['riders','shops','all'], got ${JSON.stringify(tabMatches)}`);

  const dropdownCount = (mapModalSlice.match(/<CompactSelectDropdown\b/g) || []).length;
  assert.strictEqual(dropdownCount, 2, `Expected strictly 2 geography dropdowns in showMapModal, got ${dropdownCount}`);
  assert.ok(!mapModalSlice.includes('CUSTOMER_SHOP_CATEGORY_FILTERS'), 'Must NOT add store-category filter dropdown inside showMapModal');
  assert.ok(!mapModalSlice.includes('shopCategoryFilter'), 'Must NOT add shopCategoryFilter state/UI inside showMapModal');
  assert.ok(!mapModalSlice.includes('PARTNER_STORE_CATEGORIES'), 'Must NOT add PARTNER_STORE_CATEGORIES filter inside showMapModal');
});

check('package.json stays locked at exact 33 dependencies for OTA safety', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL PASS (${passed}/6) — test_v783_admin_map_distinct_store_icons.js`);
