/**
 * Verification for v7.10:
 *  1. Live migration SQL adds merchant_promotions.discount_unit ('baht' | 'percent')
 *     and updates fn_calc_merchant_promo_discount for item_special_price %/baht.
 *  2. PromotionService unit tests for item_special_price Baht vs Percent calculations & badges.
 *  3. shopRanking.ts unit tests for open-first hard partition, in-range partition,
 *     50/25/25 scoring, new-shop Bayesian fairness, promo boost, and splitOpenAndClosedShops.
 *  4. imageCompression.ts unit tests for banner/vehicle presets & IMAGE_UPLOAD_SPECS.
 *  5. TS syntax & static wiring across menu.tsx, shop.tsx, (customer)/index.tsx, promotions.tsx,
 *     (merchant)/profile.tsx, (rider)/profile.tsx, merchant-register.tsx, rider-register.tsx.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
let passed = 0;
let failed = 0;

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function assertCheck(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS: ${name}`);
    passed++;
  } else {
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

function assertValidTsSyntax(rel) {
  const src = read(rel);
  const transpiled = ts.transpileModule(src, {
    fileName: rel,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
    },
    reportDiagnostics: true,
  });
  const errors = (transpiled.diagnostics || []).filter(
    (d) => d.category === ts.DiagnosticCategory.Error
  );
  assertCheck(
    `TS syntax valid: ${rel}`,
    errors.length === 0,
    errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, '\n')).join(' | ')
  );
  return src;
}

function loadTsModule(rel, mocks = {}) {
  const fullPath = path.join(root, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(src, {
    fileName: rel,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fakeRequire = (id) => {
    if (mocks[id]) return mocks[id];
    if (id.startsWith('.')) {
      const candidate = path.resolve(path.dirname(fullPath), id);
      if (fs.existsSync(candidate + '.ts')) {
        return loadTsModule(path.relative(root, candidate + '.ts'), mocks);
      }
    }
    throw new Error(`Unexpected require: ${id}`);
  };
  new Function('require', 'module', 'exports', outputText)(fakeRequire, mod, mod.exports);
  return mod.exports;
}

// 1. Migration SQL
const mig = read('supabase/migrations/20261220210000_item_promo_percent_and_baht.sql');
assertCheck(
  'migration adds discount_unit with baht/percent check',
  mig.includes('discount_unit') &&
    mig.includes("CHECK (discount_unit IN ('baht', 'percent'))")
);
assertCheck(
  'migration updates fn_calc_merchant_promo_discount for item percent calculation',
  mig.includes('fn_calc_merchant_promo_discount') &&
    mig.includes("COALESCE(v_p.discount_unit, 'baht') = 'percent'") &&
    mig.includes('mi.price * LEAST(100, GREATEST(0, COALESCE(v_p.discount_value, 0))) / 100.0')
);

// 2. PromotionService unit tests
assertValidTsSyntax('src/services/promotionService.ts');
const fakeSupabase = { from: () => ({}), rpc: async () => ({ data: null, error: null }) };
const promoMod = loadTsModule('src/services/promotionService.ts', {
  '../lib/supabase': { supabase: fakeSupabase },
});

const itemBahtPromo = {
  id: 1,
  merchant_id: 10,
  title: 'ลดบาทเมนู',
  description: '',
  promo_type: 'item_special_price',
  discount_value: 15,
  discount_unit: 'baht',
  min_order_amount: 0,
  target_menu_ids: [101],
  is_active: true,
  created_at: new Date().toISOString(),
};
const itemPctPromo = {
  ...itemBahtPromo,
  id: 2,
  title: 'ลด 20% เมนู',
  discount_value: 20,
  discount_unit: 'percent',
};

assertCheck(
  'unit: getItemPromoDiscountAmount baht (฿60 - ฿15 = ฿15 off)',
  promoMod.getItemPromoDiscountAmount(60, itemBahtPromo) === 15
);
assertCheck(
  'unit: getItemPromoDiscountAmount percent (20% of ฿60 = ฿12 off)',
  promoMod.getItemPromoDiscountAmount(60, itemPctPromo) === 12
);
assertCheck(
  'unit: getItemPromoShortBadge returns ลด ฿15 and ลด 20%',
  promoMod.getItemPromoShortBadge(itemBahtPromo) === 'ลด ฿15' &&
    promoMod.getItemPromoShortBadge(itemPctPromo) === 'ลด 20%'
);
assertCheck(
  'unit: getPromotionSummaryText formats % and ฿ cleanly',
  promoMod.getPromotionSummaryText(itemPctPromo).includes('ลด 20%/ชิ้น') &&
    promoMod.getPromotionSummaryText(itemBahtPromo).includes('ลด ฿15/ชิ้น')
);
const calcPct = promoMod.PromotionService.calculateDiscount({
  subtotal: 120,
  cartItems: [{ item_id: 101, unit_price: 60, quantity: 2 }],
  promotions: [itemPctPromo],
});
assertCheck(
  'unit: calculateDiscount computes 20% off × 2 pcs = ฿24 off',
  calcPct.discountAmount === 24 && calcPct.netSubtotal === 96
);

// 3. shopRanking unit tests
assertValidTsSyntax('src/utils/shopRanking.ts');
const rankMod = loadTsModule('src/utils/shopRanking.ts', {
  '../lib/supabase': { supabase: fakeSupabase },
});

const openFar = { isOpen: true, distanceKm: 8, ratingAvg: 4.0, reviewCount: 10, promotions: [] };
const closedNearHigh = {
  isOpen: false,
  distanceKm: 0.2,
  ratingAvg: 5.0,
  reviewCount: 200,
  promotions: [itemPctPromo],
};
assertCheck(
  'unit: open store ALWAYS ranks ahead of closer higher-rated closed store',
  rankMod.compareRankedShops(openFar, closedNearHigh) < 0
);

const nearNoPromo = { isOpen: true, distanceKm: 1.0, ratingAvg: 4.2, reviewCount: 10, promotions: [] };
const nearStrongPromo = {
  isOpen: true,
  distanceKm: 1.0,
  ratingAvg: 4.2,
  reviewCount: 10,
  promotions: [{ ...itemPctPromo, discount_value: 25 }],
};
assertCheck(
  'unit: stronger promo lifts equal-distance equal-rating open store',
  rankMod.compareRankedShops(nearStrongPromo, nearNoPromo) < 0
);

const newShopScore = rankMod.computeShopRankingScore({
  isOpen: true,
  distanceKm: 1.0,
  ratingAvg: 0,
  reviewCount: 0,
  promotions: [],
});
assertCheck(
  'unit: new shop gets fair 3.8★ Bayesian prior (ratingScore = 19/25)',
  Math.abs(newShopScore.bayesianRating - 3.8) < 0.001 && Math.abs(newShopScore.ratingScore - 19) < 0.01
);

const farHighPromo = {
  isOpen: true,
  distanceKm: 15,
  ratingAvg: 4.5,
  reviewCount: 10,
  promotions: [{ ...itemPctPromo, discount_value: 25 }],
};
assertCheck(
  'unit: very close store (1 km, 50% weight) beats distant promo store (15 km)',
  rankMod.compareRankedShops(nearNoPromo, farHighPromo) < 0
);

const outOfRange = { isOpen: true, distanceKm: 28, isOutOfRange: true, ratingAvg: 5, reviewCount: 100, promotions: [itemPctPromo] };
assertCheck(
  'unit: in-range open store beats out-of-range open store',
  rankMod.compareRankedShops(openFar, outOfRange) < 0
);

const split = rankMod.splitOpenAndClosedShops([closedNearHigh, openFar]);
assertCheck(
  'unit: splitOpenAndClosedShops keeps only open stores in homeHighlightShops when open exists',
  split.openShops.length === 1 &&
    split.closedShops.length === 1 &&
    split.homeHighlightShops.every((s) => s.isOpen)
);
const splitAllClosed = rankMod.splitOpenAndClosedShops([closedNearHigh]);
assertCheck(
  'unit: splitOpenAndClosedShops falls back to closedShops when zero open stores',
  splitAllClosed.homeHighlightShops.length === 1 && !splitAllClosed.homeHighlightShops[0].isOpen
);

// 4. imageCompression specs
assertValidTsSyntax('src/utils/imageCompression.ts');
const imgMod = loadTsModule('src/utils/imageCompression.ts', {
  'react-native': { Platform: { OS: 'web' } },
});
assertCheck(
  'imageCompression defines banner (1200) and vehicle (1024) presets',
  imgMod.IMAGE_COMPRESSION_PRESETS.banner?.maxDimension === 1200 &&
    imgMod.IMAGE_COMPRESSION_PRESETS.vehicle?.maxDimension === 1024
);
assertCheck(
  'IMAGE_UPLOAD_SPECS defines avatar/banner/menu/vehicle/kyc labels',
  ['avatar', 'banner', 'menu', 'vehicle', 'kyc'].every(
    (k) => Boolean(imgMod.IMAGE_UPLOAD_SPECS?.[k]?.label)
  )
);

// 5. Screen wiring & TS syntax
const menuUi = assertValidTsSyntax('app/(merchant)/menu.tsx');
assertCheck(
  'merchant menu supports Baht/Percent item promo toggle and auto-compresses menu photos',
  menuUi.includes('promoDiscountUnit') &&
    menuUi.includes('ลดเป็นเปอร์เซ็นต์ (%)') &&
    menuUi.includes('compressImageIfPossible') &&
    menuUi.includes('IMAGE_UPLOAD_SPECS.menu.label')
);

const shopUi = assertValidTsSyntax('app/shop.tsx');
assertCheck(
  'shop.tsx uses getItemPromoShortBadge & getItemPromoDiscountAmount',
  shopUi.includes('getItemPromoShortBadge') && shopUi.includes('getItemPromoDiscountAmount')
);

const custIdx = assertValidTsSyntax('app/(customer)/index.tsx');
assertCheck(
  'customer index loads promos, ranks via compareRankedShops, hides closed from front rows',
  custIdx.includes('PromotionService.getAllActivePromotionsMap()') &&
    custIdx.includes('compareRankedShops') &&
    custIdx.includes('splitOpenAndClosedShops') &&
    custIdx.includes('homeHighlightShops.slice(0, 5)') &&
    custIdx.includes('ร้านที่ปิดอยู่ขณะนี้')
);

const promoUi = assertValidTsSyntax('app/promotions.tsx');
assertCheck(
  'promotions.tsx loads p_only_open: false and sorts with compareRankedShops',
  promoUi.includes('p_only_open: false') &&
    promoUi.includes('compareRankedShops') &&
    promoUi.includes("tr('ปิด', 'Closed')")
);

const merchProf = assertValidTsSyntax('app/(merchant)/profile.tsx');
assertCheck(
  'merchant profile uses banner preset & displays avatar/banner specs',
  merchProf.includes("preset: kind === 'avatar' ? 'avatar' : 'banner'") &&
    merchProf.includes('IMAGE_UPLOAD_SPECS.banner.label') &&
    merchProf.includes('IMAGE_UPLOAD_SPECS.avatar.label')
);

const riderProf = assertValidTsSyntax('app/(rider)/profile.tsx');
assertCheck(
  'rider profile uses vehicle preset & displays avatar/vehicle specs',
  riderProf.includes("preset: 'vehicle'") &&
    riderProf.includes('IMAGE_UPLOAD_SPECS.vehicle.label') &&
    riderProf.includes('IMAGE_UPLOAD_SPECS.avatar.label')
);

const merchReg = assertValidTsSyntax('app/(auth)/merchant-register.tsx');
assertCheck(
  'merchant-register uses banner/kyc presets & displays banner spec',
  merchReg.includes("preset: 'banner'") &&
    merchReg.includes("preset: 'kyc'") &&
    merchReg.includes('IMAGE_UPLOAD_SPECS.banner.label')
);

const riderReg = assertValidTsSyntax('app/(auth)/rider-register.tsx');
assertCheck(
  'rider-register uses vehicle/kyc presets & displays vehicle spec',
  riderReg.includes("'vehicle'") &&
    riderReg.includes("'kyc'") &&
    riderReg.includes('IMAGE_UPLOAD_SPECS.vehicle.label')
);

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
