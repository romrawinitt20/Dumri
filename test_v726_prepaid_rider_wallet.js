const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, relPath);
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
  fn(require, mod, mod.exports);
  return mod.exports;
}

// 1. ZERO stale emergency negative float strings across all updated UI/policy/guide/founder-mindset files
const forbiddenPhrases = [
  'วงเงินติดลบฉุกเฉิน',
  '-฿300',
  '-300฿',
  '-300 บาท',
  'ตั้งค่าวงเงินเครดิตติดลบฉุกเฉิน',
];
const checkedFiles = [
  'src/constants/partnerHelpGuide.ts',
  'src/components/DumriPolicyModal.tsx',
  'src/components/PartnerHelpGuideModal.tsx',
  'app/(rider)/wallet.tsx',
  'app/(rider)/index.tsx',
  'app/(rider)/guide.tsx',
  'app/(rider)/profile.tsx',
  'app/(auth)/rider-register.tsx',
  'app/(admin)/policy-guide.tsx',
  'app/(admin)/ledger.tsx',
  'founder-mindset/01-founder-profile-and-working-style.md',
];
for (const rel of checkedFiles) {
  const txt = read(rel);
  for (const phrase of forbiddenPhrases) {
    assert.ok(
      !txt.includes(phrase),
      `Stale negative-float phrase "${phrase}" still found in ${rel}`
    );
  }
}
console.log('PASS [1/6]: Zero stale emergency negative-float copy across all 11 files');

// 2. partnerHelpGuide Prepaid search accuracy (Admin A-01 & Rider R-07 + audience isolation)
const guide = loadTsModule('src/constants/partnerHelpGuide.ts');
for (const q of ['เติมเงิน', 'เติมเงินล่วงหน้า', 'ไม่มีเครดิตฉุกเฉิน', 'รับงานเงินสด', 'prepaid']) {
  const riderHits = guide.searchHelpGuide(q, 'rider');
  assert.ok(
    riderHits.length > 0 && riderHits[0].rule.id === 'R-07',
    `Expected R-07 top hit for rider query "${q}", got ${riderHits[0]?.rule?.id}`
  );
  const adminHits = guide.searchHelpGuide(q, 'admin');
  assert.ok(
    adminHits.length > 0 && adminHits[0].rule.id === 'A-01',
    `Expected A-01 top hit for admin query "${q}", got ${adminHits[0]?.rule?.id}`
  );
}
console.log('PASS [2/6]: partnerHelpGuide Prepaid search hits R-07 (rider) & A-01 (admin)');

// 3. RiderCreditWalletService evaluateCashAcceptance with negativeLimit = 0 (Prepaid 100%)
const walletSvcPath = path.join(__dirname, 'src/services/riderCreditWalletService.ts');
const walletSvcSrc = fs.readFileSync(walletSvcPath, 'utf8');
// Extract pure static helpers by stubbing supabase + storageUploadService
const stubRequire = (id) => {
  if (id.includes('lib/supabase')) {
    return { supabase: {}, SUPABASE_ANON_KEY: 'anon', SUPABASE_URL: 'https://example.supabase.co' };
  }
  if (id.includes('storageUploadService')) {
    return { StorageUploadService: {} };
  }
  return require(id);
};
const walletTranspiled = ts.transpileModule(walletSvcSrc, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
  },
  fileName: walletSvcPath,
}).outputText;
const walletMod = { exports: {} };
new Function('require', 'module', 'exports', walletTranspiled)(stubRequire, walletMod, walletMod.exports);
const { RiderCreditWalletService } = walletMod.exports;

// 3a. PromptPay order (required = 0) with 0฿ prepaid -> ALLOWED
const qrEval = RiderCreditWalletService.evaluateCashAcceptance({
  balance: 0,
  negativeLimit: 0,
  activeCashReserved: 0,
  requiredCredit: RiderCreditWalletService.calculateRequiredCashCredit({
    paymentMethod: 'promptpay',
    serviceType: 'food',
    subtotal: 250,
    platformFee: 2,
  }),
  isDebtOverdue: false,
});
assert.strictEqual(qrEval.allowed, true, 'PromptPay job must be allowed at 0฿ balance');

// 3b. Cash Food order (subtotal 120 + fee 2 = 122) with 0฿ prepaid -> BLOCKED
const cashBlockedZero = RiderCreditWalletService.evaluateCashAcceptance({
  balance: 0,
  negativeLimit: 0,
  activeCashReserved: 0,
  requiredCredit: RiderCreditWalletService.calculateRequiredCashCredit({
    paymentMethod: 'cash',
    serviceType: 'food',
    subtotal: 120,
    platformFee: 2,
  }),
  isDebtOverdue: false,
});
assert.strictEqual(cashBlockedZero.allowed, false, 'Cash job must be blocked at 0฿ balance with no float');
assert.strictEqual(cashBlockedZero.reason, 'insufficient_credit');

// 3c. Cash Food order (122) with 200฿ prepaid and 0 reserved -> ALLOWED
const cashAllowedTopup = RiderCreditWalletService.evaluateCashAcceptance({
  balance: 200,
  negativeLimit: 0,
  activeCashReserved: 0,
  requiredCredit: 122,
  isDebtOverdue: false,
});
assert.strictEqual(cashAllowedTopup.allowed, true, 'Cash job must be allowed when prepaid >= required');
assert.strictEqual(cashAllowedTopup.effectiveAvailable, 200);

// 3d. Concurrent cash job guard: 200฿ prepaid, 122฿ reserved, second cash job 122฿ -> BLOCKED (avail 78 < 122)
const cashBlockedReserved = RiderCreditWalletService.evaluateCashAcceptance({
  balance: 200,
  negativeLimit: 0,
  activeCashReserved: 122,
  requiredCredit: 122,
  isDebtOverdue: false,
});
assert.strictEqual(cashBlockedReserved.allowed, false, 'Second concurrent cash job exceeding prepaid must be blocked');
assert.strictEqual(cashBlockedReserved.effectiveAvailable, 78);
console.log('PASS [3/6]: evaluateCashAcceptance enforces 100% Prepaid + active cash queue reserve');

// 4. Migration & Edge Function enforce negativeLimit = 0 and reject legacy limit mutations
const migSrc = read('supabase/migrations/20261221070000_rider_prepaid_wallet_no_negative_float.sql');
assert.ok(migSrc.includes('v_default_limit := 0;'), 'Migration must hard-set v_default_limit := 0');
assert.ok(migSrc.includes('v_trusted_limit := 0;'), 'Migration must hard-set v_trusted_limit := 0');
assert.ok(migSrc.includes('v_neg_limit := 0;'), 'Migration must hard-set v_neg_limit := 0');
assert.ok(migSrc.includes('v_effective := ROUND(v_balance - v_reserved, 2);'), 'Effective available must be balance - reserved');
assert.ok(migSrc.includes('REVOKE ALL ON FUNCTION public.fn_rider_credit_policy(bigint) FROM PUBLIC, anon, authenticated;'), 'Must preserve REVOKE on fn_rider_credit_policy');
assert.ok(migSrc.includes('GRANT EXECUTE ON FUNCTION public.fn_rider_accept_job(bigint) TO authenticated;'), 'Must preserve GRANT on fn_rider_accept_job');

const efSrc = read('supabase/functions/dumri-account-wallet/index.ts');
assert.ok(efSrc.includes('ระบบยกเลิกวงเงินติดลบฉุกเฉินแล้ว ไรเดอร์ใช้ระบบเติมเงินล่วงหน้า (Prepaid) เท่านั้น'), 'Edge function must reject legacy limit mutations with 400');
assert.ok(!efSrc.includes('credit_limit_override: parsedLimit'), 'Edge function must not mutate credit_limit_override');
console.log('PASS [4/6]: DB migration & dumri-account-wallet Edge Function enforce Prepaid 100%');

// 5. Rider UI: Prepaid wallet card + profile.tsx dark refresh icon fix
const riderWalletSrc = read('app/(rider)/wallet.tsx');
assert.ok(riderWalletSrc.includes('กระเป๋าเติมเงินรับงานเงินสด (Prepaid)'), 'Rider wallet card must display Prepaid title');
assert.ok(riderWalletSrc.includes('ไม่มีวงเงินติดลบ'), 'Rider wallet badge must state ไม่มีวงเงินติดลบ');
assert.ok(!riderWalletSrc.includes('กันคิวงานเงินสดอยู่'), 'Rider wallet card must hide cash-queue metric boxes per founder v7.32 request');

const riderProfileSrc = read('app/(rider)/profile.tsx');
assert.ok(riderProfileSrc.includes('<WhiteRefreshIcon size={18} color="#0F172A" />'), 'profile.tsx refresh icon must be dark #0F172A on light bg');
assert.ok(!riderProfileSrc.includes('<WhiteRefreshIcon size={18} color="#FFFFFF" />'), 'profile.tsx must not render invisible white-on-white refresh icon');
console.log('PASS [5/6]: Rider wallet Prepaid UI & profile.tsx dark refresh icon fix verified');

// 6. Admin UI: Global policy editor & per-rider override modal removed
const adminLedgerSrc = read('app/(admin)/ledger.tsx');
assert.ok(adminLedgerSrc.includes('กฎการเงินรับงานเงินสดสำหรับแอดมิน (Prepaid 100%)'), 'Admin ledger must display Prepaid 100% summary');
assert.ok(!adminLedgerSrc.includes('handleSaveCreditPolicy'), 'Admin ledger must remove handleSaveCreditPolicy');
assert.ok(!adminLedgerSrc.includes('handleSaveRiderLimit'), 'Admin ledger must remove handleSaveRiderLimit');
assert.ok(!adminLedgerSrc.includes('ปรับวงเงิน'), 'Admin ledger must remove ปรับวงเงิน button');
console.log('PASS [6/6]: Admin ledger removed negative-float policy editor & override modal');

console.log('V726_PREPAID_ASSERTIONS_PASSED (6/6)');
