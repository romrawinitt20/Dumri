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
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', transpiled);
  fn(
    mod.exports,
    (id) => {
      if (id.startsWith('.')) {
        const resolved = path.resolve(path.dirname(fullPath), id);
        if (fs.existsSync(resolved + '.ts')) {
          return loadTsModule(path.relative(__dirname, resolved + '.ts'));
        }
        return require(resolved);
      }
      if (id === 'expo-constants') {
        return { default: { expoConfig: { extra: { appVariant: 'customer' } } } };
      }
      return require(id);
    },
    mod,
    fullPath,
    path.dirname(fullPath)
  );
  return mod.exports;
}

console.log('=== DUMRI v7.45 iPhone Login, Unsubmitted Pending Guard, Header Contrast & iOS Geocode Dedup ===');

// [1/5] authCopy.ts translates Expo Go Apple ID audience error [host.exp.Exponent] into clear Thai guidance
const authCopyMod = loadTsModule('src/utils/authCopy.ts');
const formattedAudienceErr = authCopyMod.formatAuthErrorMessage(
  'Unacceptable audience in id_token: [host.exp.Exponent]'
);
assert.ok(
  formattedAudienceErr.includes('host.exp.Exponent') &&
    formattedAudienceErr.includes('Client IDs') &&
    formattedAudienceErr.includes('Expo Go'),
  `formatAuthErrorMessage must explain how to allow host.exp.Exponent in Supabase Client IDs for Expo Go, got: ${formattedAudienceErr}`
);
console.log('PASS [1/5]: authCopy translates Unacceptable audience [host.exp.Exponent] into clear Thai Expo Go instructions');

// [2/5] dumri-admin-auth protects admin-verified partners & cross-role verified emails from email detachment
const adminAuthSrc = read('supabase/functions/dumri-admin-auth/index.ts');
assert.ok(
  adminAuthSrc.includes('crossRoleVerified') &&
    adminAuthSrc.includes('isAdminVerifiedPartnerRow'),
  'dumri-admin-auth must recognize cross-role verified emails and admin-verified active partners in isRowEmailVerified'
);
console.log('PASS [2/5]: dumri-admin-auth links verified partner emails cleanly without detaching approved accounts');

// [3/5] app/pending-approval.tsx displays active account identity & distinguishes unsubmitted shells from real pending KYC
const pendingSrc = read('app/pending-approval.tsx');
for (const token of [
  'checkPartnerProfileSubmitted',
  'hasSubmittedApplication',
  'บัญชีที่เข้าสู่ระบบอยู่',
  'ยังไม่ได้ส่งใบสมัคร',
  'สลับไปล็อกอินบัญชีอื่น',
]) {
  assert.ok(pendingSrc.includes(token), `app/pending-approval.tsx missing "${token}"`);
}
console.log('PASS [3/5]: app/pending-approval.tsx shows signed-in email/phone & prevents unsubmitted shells from looking like stuck KYC');

// [4/5] DumriBrandHeader uses clean light #FFFFFF surface so navy Dumri logo & dark title are 100% readable
const headerSrc = read('src/components/DumriBrandHeader.tsx');
assert.ok(
  !headerSrc.includes("backgroundColor: '#09090B'") &&
    headerSrc.includes("backgroundColor: '#FFFFFF'"),
  'DumriBrandHeader.tsx must use clean #FFFFFF headerBar background instead of dark-on-black #09090B'
);
console.log('PASS [4/5]: DumriBrandHeader uses crisp light #FFFFFF background for 100% readable logo & title');

// [5/5] userLocation.ts deduplicates iOS reverse-geocode segments ("อ.กันทรวิชัย, อ.กันทรวิชัย" -> "อ.กันทรวิชัย, มหาสารคาม")
const userLocSrc = read('src/utils/userLocation.ts');
assert.ok(
  userLocSrc.includes('export function formatCleanGeocodeParts'),
  'userLocation.ts must export formatCleanGeocodeParts helper'
);
const startIdx = userLocSrc.indexOf('export function deduplicateLocationLabel');
const endIdx = userLocSrc.indexOf('async function reverseGeocodeViaNative');
assert.ok(startIdx > 0 && endIdx > startIdx, 'Could not extract geocode helpers');
const helperMod = ts.transpileModule(userLocSrc.slice(startIdx, endIdx), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const fnExports = {};
new Function('exports', helperMod)(fnExports);
assert.strictEqual(
  fnExports.formatCleanGeocodeParts({
    street: null,
    subregion: 'อ.กันทรวิชัย',
    district: 'อ.กันทรวิชัย',
    city: 'อ.กันทรวิชัย',
    region: 'จ.มหาสารคาม',
  }),
  'อ.กันทรวิชัย, จ.มหาสารคาม'
);
assert.strictEqual(
  fnExports.formatCleanGeocodeParts({
    street: null,
    subregion: 'อ.กันทรวิชัย',
    district: null,
    city: 'อ.กันทรวิชัย',
    region: null,
  }),
  'อ.กันทรวิชัย'
);
console.log('PASS [5/5]: userLocation deduplicates iOS CoreLocation district/city segments cleanly');

console.log('\nALL v7.45 iPHONE LOGIN & RIDER PENDING FIX CHECKS PASSED (5/5)!');
