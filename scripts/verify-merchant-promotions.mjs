import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd());
let passed = 0;
let failed = 0;

function check(label, cond, detail = '') {
  if (cond) {
    console.log(`PASS  ${label}`);
    passed++;
  } else {
    console.error(`FAIL  ${label}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

const migration = read('supabase/migrations/20261220170000_merchant_promotions_and_view_tracking.sql');
check('migration creates merchant_promotions table', /CREATE TABLE IF NOT EXISTS public\.merchant_promotions/.test(migration));
check('migration creates merchant_promotion_views table', /CREATE TABLE IF NOT EXISTS public\.merchant_promotion_views/.test(migration));
check('migration enables RLS on both promo tables', /merchant_promotions ENABLE ROW LEVEL SECURITY/.test(migration) && /merchant_promotion_views ENABLE ROW LEVEL SECURITY/.test(migration));
check('migration guards promo counters via trigger', /trg_guard_merchant_promo_counters/.test(migration) && /dumri\.allow_promo_counter_update/.test(migration));
check('migration adds 4 promo columns to orders', ['merchant_promotion_id', 'merchant_discount_amount', 'merchant_promotion_title', 'merchant_free_item_name'].every((c) => migration.includes(c)));
check('migration creates fn_track_promotion_view with anti-self-view', /fn_track_promotion_view/.test(migration) && /v_uid\s*=\s*v_promo\.merchant_id/.test(migration));
check('migration revokes anon exec on promo RPCs', /REVOKE ALL ON FUNCTION public\.fn_track_promotion_view/.test(migration) && /REVOKE ALL ON FUNCTION public\.fn_calc_merchant_promo_discount/.test(migration));
check('migration updates fn_place_food_order_v2 server-side', /fn_place_food_order_v2/.test(migration) && /fn_calc_merchant_promo_discount/.test(migration));
check('migration updates fn_run_daily_db_maintenance to prune view logs > 30 days', /fn_run_daily_db_maintenance/.test(migration) && /merchant_promotion_views/.test(migration) && /30/.test(migration));

const types = read('src/types/database.types.ts');
check('StorePromotion has view analytics & schedule window fields', ['starts_at', 'ends_at', 'view_count', 'unique_viewer_count', 'order_used_count', 'updated_at'].every((f) => types.includes(f)));

const service = read('src/services/promotionService.ts');
check('PromotionService uses live Supabase merchant_promotions (zero AsyncStorage)', service.includes(".from('merchant_promotions')") && !service.includes('AsyncStorage'));
check('PromotionService exposes trackPromotionView RPC', service.includes("rpc('fn_track_promotion_view'"));
check('PromotionService exposes getAllActivePromotionsMap', service.includes('getAllActivePromotionsMap'));
check('PromotionService exports calculateDiscount without promo code dependency', service.includes('static calculateDiscount(') && service.includes('freeGiftText'));
check('PromotionService exports helpers', service.includes('export function getPromotionSummaryText') && service.includes('export function getPromotionTypeLabel'));

const menu = read('app/(merchant)/menu.tsx');
check('merchant menu adds 3rd tab promotions', /'promotions'/.test(menu) && menu.includes('โปรโมชั่น'));
check('merchant menu imports PromotionService', menu.includes('PromotionService'));
check('merchant menu shows live KPI counters (views, unique, orders)', menu.includes('view_count') && menu.includes('unique_viewer_count') && menu.includes('order_used_count'));
check('merchant menu uses CompactSelectDropdown for duration picker (Rule #53)', menu.includes('CompactSelectDropdown'));
check('merchant menu supports edit, toggle, and confirm delete', menu.includes('toggleActive') && menu.includes('deletePromotion') && menu.includes('showAlert'));
check('merchant menu has item_special_price multi-select picker', menu.includes('item_special_price') && menu.includes('target_menu_ids'));

const shop = read('app/shop.tsx');
check('shop.tsx renders merchant promotions strip', shop.includes('promoStripWrap') && shop.includes('activePromotions.length > 0'));
check('shop.tsx filters subscribe updates by merchantId', shop.includes('updatedMerchantId') && shop.includes('updatedMerchantId === numericShopId'));
check('shop.tsx tracks view on promo pill tap and promo menu item open', shop.includes('trackPromotionView(promo.id)') && shop.includes('trackPromotionView(itemPromo.id)'));
check('shop.tsx shows promo detail modal', shop.includes('selectedPromo') && shop.includes('promoModalCard'));
check('shop.tsx shows item discount badge on menu cards', shop.includes('menuPromoBadge'));

const promotions = read('app/promotions.tsx');
check('promotions.tsx loads live merchant promo map', promotions.includes('getAllActivePromotionsMap'));
check('promotions.tsx adds has_promo filter chip', promotions.includes("'has_promo'") && promotions.includes('มีโปรร้าน'));
check('promotions.tsx tracks view when tapping promo shop card', promotions.includes('trackPromotionView(shop.featuredPromoId)'));

const checkout = read('app/checkout.tsx');
check('checkout.tsx computes live discount via PromotionService.calculateDiscount', checkout.includes('PromotionService.calculateDiscount(') && !checkout.includes('const discountAmount = 0;'));
check('checkout.tsx recalculates VAT/platformFee from netSubtotal when discount > 0', checkout.includes('hasPromoDiscount') && checkout.includes('vatBreakdown.vatAmount') && checkout.includes('const displayPlatformFee = hasPromoDiscount ? platformFee'));
check('checkout.tsx keeps delivery fee untouched (100% rider fee)', checkout.includes('const displayDeliveryFee = isPickup ? 0 : (quote ? quote.delivery_fee : deliveryFee);'));
check('checkout.tsx renders discount row and free gift row without promo code input', checkout.includes('ส่วนลดโปรโมชั่นร้านค้า') && checkout.includes('แถมฟรีจากร้าน') && !checkout.includes('กรอกโค้ดส่วนลด'));

const orderService = read('src/services/orderService.ts');
check('orderService keeps fn_place_food_order_v2 authoritative while computing cash-cap pre-flight discount', orderService.includes('const safeDiscount =') && orderService.includes("rpc('fn_place_food_order_v2'"));

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
