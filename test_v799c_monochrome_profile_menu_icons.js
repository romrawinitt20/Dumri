/**
 * Regression test v799c (v8.01):
 * Verifies customer profile menu guide & language rows use monochrome black-and-white
 * CleanLineIcon SVG vectors without yellow background pills or colored emojis.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const iconsSrc = read('src/components/CustomerGrabIcons.tsx');
const profileSrc = read('app/(customer)/profile.tsx');
const pkg = JSON.parse(read('package.json'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

check('1. CleanLineIcon defines monochrome book and globe SVG cases', () => {
  const idx = iconsSrc.indexOf('export function CleanLineIcon(');
  assert(idx !== -1, 'CleanLineIcon export not found');
  const section = iconsSrc.slice(idx);

  assert(section.includes("| 'book'"), "Missing 'book' in CleanLineIcon union type");
  assert(section.includes("| 'globe'"), "Missing 'globe' in CleanLineIcon union type");

  const bookStart = section.indexOf("case 'book':");
  const globeStart = section.indexOf("case 'globe':");
  const userStart = section.indexOf("case 'user':");
  assert(bookStart !== -1 && globeStart !== -1 && userStart !== -1, 'Missing book/globe/user cases');

  const bookBlock = section.slice(bookStart, globeStart);
  const globeBlock = section.slice(globeStart, userStart);

  assert(bookBlock.includes('stroke={color}') && bookBlock.includes('fillOpacity={0.12}'), 'book icon must match monochrome stroke/fill style');
  assert(!/#[0-9A-Fa-f]{6}/.test(bookBlock), 'book icon must not hardcode colored hex fills/strokes');

  assert(globeBlock.includes('stroke={color}') && globeBlock.includes('fillOpacity={0.12}'), 'globe icon must match monochrome stroke/fill style');
  assert(!/#[0-9A-Fa-f]{6}/.test(globeBlock), 'globe icon must not hardcode colored hex fills/strokes');
});

check('2. Customer profile menu list uses monochrome CleanLineIcon for guide, language, and community rows', () => {
  const start = profileSrc.indexOf('styles.menuListContainer');
  const end = profileSrc.indexOf('styles.signOutButton');
  assert(start !== -1 && end > start, 'Could not locate menuListContainer block');
  const menuBlock = profileSrc.slice(start, end);

  assert(
    menuBlock.includes('<CleanLineIcon name="book" size={20} color="#111827" />'),
    'User guide row must render CleanLineIcon book in #111827'
  );
  assert(
    menuBlock.includes('<CleanLineIcon name="globe" size={20} color="#111827" />'),
    'Language row must render CleanLineIcon globe in #111827'
  );
  assert(
    menuBlock.includes('<CleanLineIcon name="user" size={20} color="#111827" />'),
    'Community/SOS profile row must render CleanLineIcon user in #111827'
  );
  assert(!menuBlock.includes('#FEF9C3'), 'menuIconWrap must not use #FEF9C3 yellow background pill');
  assert(!menuBlock.includes('📖'), 'Guide row must not use colored book emoji');
  assert(!menuBlock.includes('🌐'), 'Language row must not use colored globe emoji');
});

check('3. Existing profile routes, language pill, and coin counter invariants remain intact', () => {
  assert(profileSrc.includes("/user-guide?app=customer"), 'User guide route must remain intact');
  assert(profileSrc.includes('<LanguageTogglePill compact />'), 'LanguageTogglePill must remain intact');
  assert(profileSrc.includes('isSavingAddressRef'), 'isSavingAddressRef invariant must remain intact');
  assert(profileSrc.includes('<GoldOdometerCounter'), 'GoldOdometerCounter invariant must remain intact');
});

check('4. package.json maintains exactly 33 runtime dependencies', () => {
  const depCount = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(depCount, 33, `Expected 33 dependencies, found ${depCount}`);
});

console.log(`\n[test_v799c_monochrome_profile_menu_icons] ${passed}/4 checks passed.`);
