import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
let passed = 0;
let failed = 0;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function check(label, cond, detail = '') {
  if (cond) {
    console.log(`PASS  ${label}`);
    passed += 1;
  } else {
    console.error(`FAIL  ${label}${detail ? ` -> ${detail}` : ''}`);
    failed += 1;
  }
}

function checkTsSyntax(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const kind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fullPath, src, ts.ScriptTarget.Latest, true, kind);
  const diags = sf.parseDiagnostics || [];
  check(
    `TS syntax clean: ${relPath}`,
    diags.length === 0,
    diags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join('; ')
  );
  return src;
}

function loadTranspiledModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', out.outputText);
  fn(() => ({}), mod, mod.exports);
  return mod.exports;
}

// 1. TS Syntax checks across all v7.11 touched files
const touchedFiles = [
  'src/utils/foodOptionTranslator.ts',
  'src/context/CartContext.tsx',
  'src/services/promotionService.ts',
  'src/utils/shopRanking.ts',
  'src/services/orderService.ts',
  'src/services/claimsAccountingService.ts',
  'src/services/platformFinanceService.ts',
  'src/services/appUsageService.ts',
  'src/components/AdminClaimsReportPanel.tsx',
  'app/shop.tsx',
  'app/cart.tsx',
  'app/order.tsx',
  'app/promotions.tsx',
  'app/(customer)/index.tsx',
  'app/(customer)/profile.tsx',
  'app/(rider)/active-job.tsx',
  'app/(rider)/wallet.tsx',
  'app/(admin)/ledger.tsx',
  'app/(admin)/complaints.tsx',
  'app/(admin)/app-usage.tsx',
  'app/(merchant)/menu.tsx',
];

const sources = Object.fromEntries(touchedFiles.map((f) => [f, checkTsSyntax(f)]));

// 2. Runtime tests: foodOptionTranslator.ts
const translator = loadTranspiledModule('src/utils/foodOptionTranslator.ts');
check('translateFoodOptionText: ระดับความหวาน -> EN', translator.translateFoodOptionText('ระดับความหวาน', 'en') === 'Sweetness Level', translator.translateFoodOptionText('ระดับความหวาน', 'en'));
check('translateFoodOptionText: ไม่หวาน0% -> EN', translator.translateFoodOptionText('ไม่หวาน0%', 'en') === 'No Sugar (0%)', translator.translateFoodOptionText('ไม่หวาน0%', 'en'));
check('translateFoodOptionText: หวานน้อยมาก25% -> EN', translator.translateFoodOptionText('หวานน้อยมาก25%', 'en') === 'Very Less Sweet (25%)', translator.translateFoodOptionText('หวานน้อยมาก25%', 'en'));
check('translateFoodOptionText: หวานน้อย50% -> EN', translator.translateFoodOptionText('หวานน้อย50%', 'en') === 'Less Sweet (50%)', translator.translateFoodOptionText('หวานน้อย50%', 'en'));
check('translateFoodOptionText: หวานปกติ100% -> EN', translator.translateFoodOptionText('หวานปกติ100%', 'en') === 'Normal Sweet (100%)', translator.translateFoodOptionText('หวานปกติ100%', 'en'));
check('translateFoodOptionText: หวานมาก125% -> EN', translator.translateFoodOptionText('หวานมาก125%', 'en') === 'Extra Sweet (125%)', translator.translateFoodOptionText('หวานมาก125%', 'en'));
check('translateFoodOptionText: TH passthrough', translator.translateFoodOptionText('หวานน้อย50%', 'th') === 'หวานน้อย50%');

// 3. Store Promotions end-to-end checks
const promoSvcSrc = sources['src/services/promotionService.ts'];
check('promotionService supports all 5 promo types', ['item_special_price', 'min_spend_discount', 'fixed_discount', 'percent_discount', 'buy_x_get_free'].every((t) => promoSvcSrc.includes(t)));
check('promotionService localizes label/badge/summary by lang', promoSvcSrc.includes("lang: AppLanguage = 'th'") && promoSvcSrc.includes('getPromotionTypeLabel(') && promoSvcSrc.includes('getItemPromoShortBadge(') && promoSvcSrc.includes('getPromotionSummaryText('));

const cartCtxSrc = sources['src/context/CartContext.tsx'];
check('CartContext addItem accepts merchantNameOverride and upgrades default name', cartCtxSrc.includes('merchantNameOverride?: string') && cartCtxSrc.includes("merchantNameOverride || prev || 'ร้านอาหาร'"));

const shopSrc = sources['app/shop.tsx'];
check('shop.tsx passes liveMerchant.name to addItem', shopSrc.includes('liveMerchant?.name') || shopSrc.includes('liveMerchant.name'));
check('shop.tsx computes discounted modal total & cart bar netSubtotal', shopSrc.includes('modalDiscountedTotal') && shopSrc.includes('shopCartPromoResult') && shopSrc.includes('netSubtotal'));
check('shop.tsx wraps option labels with translateFoodOptionText', shopSrc.includes('translateFoodOptionText('));

const cartSrc = sources['app/cart.tsx'];
check('cart.tsx wires live PromotionService and displays discount + free gift', cartSrc.includes('PromotionService.getActivePromotions') && cartSrc.includes('promoResult') && cartSrc.includes('discountAmount') && cartSrc.includes('freeGiftText'));
check('cart.tsx fetches real shop name when missing/default', cartSrc.includes('displayShopName') && cartSrc.includes('getPublicMerchant('));
check('cart.tsx translates option names via translateFoodOptionText', cartSrc.includes('translateFoodOptionText('));

const orderSvcSrc = sources['src/services/orderService.ts'];
check('orderService keeps fn_place_food_order_v2 authoritative while computing cash-cap pre-flight discount', orderSvcSrc.includes("rpc('fn_place_food_order_v2'") && orderSvcSrc.includes('safeDiscount'));
check('orderService preserves merchant promo fields in getOrderDetail', ['merchant_promotion_id', 'merchant_discount_amount', 'merchant_promotion_title', 'merchant_free_item_name'].every((f) => orderSvcSrc.includes(f)));

const orderSrc = sources['app/order.tsx'];
check('order.tsx renders promo discount & free gift and translates option names', orderSrc.includes('merchantDiscount') && orderSrc.includes('merchantFreeGift') && orderSrc.includes('translateFoodOptionText('));

const menuSrc = sources['app/(merchant)/menu.tsx'];
check('menu.tsx avoids client-vs-server clock skew on new promo starts_at', menuSrc.includes('const startsAt = editingPromo?.starts_at ?? null;'));

// 4. EN localization checks in promotions.tsx, index.tsx, shopRanking.ts
const rankingSrc = sources['src/utils/shopRanking.ts'];
check('shopRanking.ts supports language parameter on badge & ranking score', rankingSrc.includes("lang: AppLanguage = 'th'") && rankingSrc.includes('buildPromoBadge('));

const promotionsSrc = sources['app/promotions.tsx'];
check('promotions.tsx uses useLanguage and recomputes promo labels on language change', promotionsSrc.includes('useLanguage()') && promotionsSrc.includes('getPromotionSummaryText(topPromo, language)') && promotionsSrc.includes('getPromotionTypeLabel(topPromo.promo_type, language)') && promotionsSrc.includes('language, tr]'));
check('promotions.tsx localizes header, hero, filters, and CTA', promotionsSrc.includes("'Stores with Deals Nearby'") && promotionsSrc.includes("'Order now ›'") && promotionsSrc.includes("'✕ Clear search & filters'"));

const indexSrc = sources['app/(customer)/index.tsx'];
check('index.tsx recomputes localized promoBadge dynamically in computedRestaurants', indexSrc.includes('localizedRank') && /Date\.now\(\),\s*language/.test(indexSrc));
check('index.tsx guards home card promoBadge behind shop.isOpen', indexSrc.includes('{shop.isOpen && shop.promoBadge && ('));

// 5. Customer avatar upload & PDPA text removal
const profileSrc = sources['app/(customer)/profile.tsx'];
check('profile.tsx restores avatar upload and removes PDPA initials notice', profileSrc.includes('handlePickAvatar') && profileSrc.includes('uploadAvatar') && profileSrc.includes("preset: 'avatar'") && !profileSrc.includes('ใช้ตัวอักษรย่อแทนรูปโปรไฟล์เพื่อความเป็นส่วนตัว (PDPA)'));

// 6. Migration SQL checks (claims ledger + usage fix)
const mig = read('supabase/migrations/20261221000000_claims_payout_ledger_and_usage_fix.sql');
for (const [label, pattern] of [
  ['Expands platform_financial_ledger entry_type with claim_payout', /'claim_payout'/],
  ['Stores positive ABS() amount in ledger to satisfy amount > 0 CHECK', /ABS\(v_net_impact\)|abs\(v_net_impact\)/i],
  ['Creates platform_claim_payouts with RLS enabled', /CREATE TABLE IF NOT EXISTS public\.platform_claim_payouts/i],
  ['Enables RLS on platform_claim_payouts', /platform_claim_payouts ENABLE ROW LEVEL SECURITY/i],
  ['Creates partial unique index uq_claim_order_noshow', /uq_claim_order_noshow/i],
  ['Creates fn_rider_complete_no_show_return', /CREATE OR REPLACE FUNCTION public\.fn_rider_complete_no_show_return/i],
  ['Creates fn_admin_record_claim_payout', /CREATE OR REPLACE FUNCTION public\.fn_admin_record_claim_payout/i],
  ['Creates fn_admin_claims_report', /CREATE OR REPLACE FUNCTION public\.fn_admin_claims_report/i],
  ['Updates fn_compute_rider_earnings_summary & fn_get_t_plus_one_summary', /fn_compute_rider_earnings_summary[\s\S]+fn_get_t_plus_one_summary/i],
  ['Updates fn_admin_accounting_report with platform_absorbed_loss', /fn_admin_accounting_report[\s\S]+platform_absorbed_loss/i],
  ['Updates fn_get_investor_realtime_dashboard with Claims Loss category', /fn_get_investor_realtime_dashboard[\s\S]+Claims Loss/i],
  ['Updates fn_record_app_usage_ping & fn_get_app_usage_report for active verified only', /fn_record_app_usage_ping[\s\S]+fn_get_app_usage_report[\s\S]+pending_unverified/i],
]) {
  check(`Migration: ${label}`, pattern.test(mig));
}

// 7. Claims UI, Rule #53, fail-closed rider return, and usage report UI
const claimsPanelSrc = sources['src/components/AdminClaimsReportPanel.tsx'];
check('AdminClaimsReportPanel uses CompactSelectDropdown (Rule #53)', claimsPanelSrc.includes('CompactSelectDropdown'));
check('AdminClaimsReportPanel uses InvestorPeriodBar and allows negative net display', claimsPanelSrc.includes('InvestorPeriodBar') && claimsPanelSrc.includes('net_after_claims'));

const complaintsSrc = sources['app/(admin)/complaints.tsx'];
check('complaints.tsx uses CompactSelectDropdown for claimType/faultParty (Rule #53)', complaintsSrc.includes('CompactSelectDropdown') && complaintsSrc.includes('recordClaimPayout'));

const activeJobSrc = sources['app/(rider)/active-job.tsx'];
check('active-job.tsx calls authoritative completeNoShowReturn fail-closed', activeJobSrc.includes('ClaimsAccountingService.completeNoShowReturn') && activeJobSrc.includes('claim_code'));

const ledgerSrc = sources['app/(admin)/ledger.tsx'];
check('ledger.tsx adds claims sub-tab and renders AdminClaimsReportPanel', ledgerSrc.includes("'claims'") && ledgerSrc.includes('AdminClaimsReportPanel') && ledgerSrc.includes('รายงานเคลม'));

const financeSvcSrc = sources['src/services/platformFinanceService.ts'];
check('platformFinanceService fetches fn_admin_claims_report into AnnualFinanceSummary', financeSvcSrc.includes("rpc('fn_admin_claims_report'") && financeSvcSrc.includes('claims_loss_total') && financeSvcSrc.includes('net_after_claims'));

const walletSrc = sources['app/(rider)/wallet.tsx'];
check('rider wallet displays credited claims summary banner', walletSrc.includes('getMyPartnerClaims') && walletSrc.includes('claimPayouts'));

const appUsageSrc = sources['app/(admin)/app-usage.tsx'];
const appUsageSvcSrc = sources['src/services/appUsageService.ts'];
check('appUsageService parses pending_unverified breakdown', appUsageSvcSrc.includes('pending_unverified'));
check('app-usage.tsx renders pending_unverified footnote separately', appUsageSrc.includes('pending_unverified'));

// 8. Check no new native package added to package.json (OTA safe)
const pkg = JSON.parse(read('package.json'));
check('package.json keeps pure-JS OTA compatibility (no expo-image-manipulator added)', !pkg.dependencies['expo-image-manipulator']);

// 9. v7.12: Red bilingual Closed badge (ปิด / Closed) across customer store cards & store pages
const laundrySrc = checkTsSyntax('app/laundry.tsx');
check(
  'index.tsx renders red #DC2626 bilingual Closed stamp & inline pill on closed cards',
  indexSrc.includes("tr('ปิด', 'Closed')") && indexSrc.includes('closedCoverOverlay') && indexSrc.includes('closedInlinePill') && indexSrc.includes('#DC2626')
);
check(
  'shop.tsx renders red Closed stamp on cover, title badge, closed banner & blocks instant add when closed',
  shopSrc.includes("tr('ปิด', 'Closed')") &&
    shopSrc.includes("tr('ร้านปิดให้บริการขณะนี้', 'Store is Currently Closed')") &&
    shopSrc.includes("if (!liveMerchant.isOpen && orderScheduleMode === 'now')")
);
check(
  'promotions.tsx hides promo badge when closed and shows red bilingual Closed stamp',
  promotionsSrc.includes('{shop.isOpen && (') && promotionsSrc.includes("tr('ปิด', 'Closed')") && promotionsSrc.includes('#DC2626')
);
check(
  'laundry.tsx shows red bilingual Closed badge when selectedProvider is closed',
  laundrySrc.includes('!selectedProvider.is_open && (') && laundrySrc.includes("tr('ปิด', 'Closed')") && laundrySrc.includes('#DC2626')
);

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
