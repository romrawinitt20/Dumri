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

const sched = read('src/services/merchantScheduleService.ts');
check('merchantScheduleService defines syncIsOpenToSupabase', sched.includes('static async syncIsOpenToSupabase('));
check('syncIsOpenToSupabase checks fn_merchant_set_open RPC error explicitly', /rpc\('fn_merchant_set_open'/.test(sched) && /error:\s*rpcErr/.test(sched) && /if \(!rpcErr\)/.test(sched));
check('syncIsOpenToSupabase falls back to direct update and checks error/rows', /from\('merchant_profiles'\)/.test(sched) && /error:\s*updErr/.test(sched) && /updRows\.length > 0/.test(sched));
check('setManualIsOpen syncs to Supabase FIRST with throwOnFailure: true', sched.indexOf('syncIsOpenToSupabase(merchantId, isOpen, { throwOnFailure: true })') > 0 && sched.indexOf('syncIsOpenToSupabase(merchantId, isOpen, { throwOnFailure: true })') < sched.indexOf('AsyncStorage.setItem(this.getIsOpenKey'));
check('saveSchedule syncs effective status to Supabase', /await this\.syncIsOpenToSupabase\(merchantId, isOpen, \{ throwOnFailure: false \}\)/.test(sched));
check('evaluateStatus syncs drift on all 3 branches (closed, open, default)', (sched.match(/syncIsOpenToSupabase\(merchantId,/g) || []).length >= 5);

const merchantIdx = read('app/(merchant)/index.tsx');
check('merchant index self-heals DB drift when mProf.is_open !== evalStatus.isOpen', merchantIdx.includes('mProf.is_open !== evalStatus.isOpen') && merchantIdx.includes('syncIsOpenToSupabase(merchantId, evalStatus.isOpen'));

const fleet = read('src/services/fleetService.ts');
check('fleetService defines .pin-shop-closed and .badge-red CSS', fleet.includes('.pin-shop-closed') && fleet.includes('.badge-red'));
check('fleetService checks isShopOpen dynamically', fleet.includes('var isShopOpen = s.is_open !== false;'));
check('fleetService removes hardcoded badge-blue เปิดร้านค้า', !fleet.includes('badge-blue">เปิดร้านค้า'));
check('fleetService shows closed indicator & popup message when closed', fleet.includes("(ปิดร้าน)") && fleet.includes('🔴 ปิดร้าน') && fleet.includes('ร้านค้าปิดรับออเดอร์อยู่ในขณะนี้'));

const adminIdx = read('app/(admin)/index.tsx');
check('admin index imports AppState and refreshes on active foreground', adminIdx.includes('AppState,') && adminIdx.includes("AppState.addEventListener('change'"));
check('admin index refreshes dashboard when opening fleet modal', /if \(showMapModal && !(isInvestorOnly|isNotSuperAdmin)\)/.test(adminIdx));
check('admin index computes openShopsCount from s.is_open', adminIdx.includes('const openShopsCount = useMemo') && adminIdx.includes('shops.filter((s) => s.is_open).length'));
check('admin index sets stats.open_merchants from openShopsLiveCount', adminIdx.includes('open_merchants: openShopsLiveCount') && !adminIdx.includes('open_merchants: shopsList.length'));
check('admin index displays openShopsCount in morning card and modal tabs/headers', adminIdx.includes('{openShopsCount} <Text style={styles.hubMorningUnit}>ร้าน</Text>') && adminIdx.includes('ร้านค้า ({openShopsCount}/{shops.length})') && adminIdx.includes('({openShopsCount}/{shops.length} เปิดร้าน)'));
check('admin index renders conditional ปิดร้าน vs เปิดให้บริการ pill on shop cards', adminIdx.includes('const isClosed = !s.is_open;') && adminIdx.includes("isClosed ? 'ปิดร้าน' : 'เปิดให้บริการ'") && adminIdx.includes('isClosed ? styles.statusPillRed : styles.statusPillGreen'));

const secGuard = read('src/services/platformSecurityGuard.ts');
check('platformSecurityGuard.isMerchantOpen queries fn_get_public_merchant online-first and self-heals scopedKey', secGuard.includes("rpc('fn_get_public_merchant'") && secGuard.includes("typeof row.is_open === 'boolean'") && secGuard.includes('AsyncStorage.setItem(scopedKey, boolStr)'));

const merchProf = read('src/services/merchantProfileService.ts');
check('merchantProfileService trusts live Boolean(mData.is_open) and heals localStorage', merchProf.includes('const effectiveIsOpen = Boolean(mData.is_open);') && !merchProf.includes("if (localSaved === 'false') effectiveIsOpen = false;"));

const custIdx = read('app/(customer)/index.tsx');
check('customer index imports AppState and refreshes loadLiveMerchantsAndOrders on active', custIdx.includes('AppState,') && custIdx.includes("AppState.addEventListener('change'") && custIdx.includes('loadLiveMerchantsAndOrders()'));

const shopUi = read('app/shop.tsx');
check('shop.tsx imports AppState and refreshes live shop status silently on active', shopUi.includes('AppState,') && shopUi.includes("AppState.addEventListener('change'") && shopUi.includes('shopRefreshTick') && shopUi.includes('loadedShopIdRef'));

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
