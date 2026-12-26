#!/usr/bin/env node
/**
 * DUMRI v7.56 Regression Test: Warm Gold Floating Sheet Login UI
 *
 * Verifies:
 * 1. Top pixel rider parallax banner & 7 retired source/asset files are completely removed.
 * 2. app/(auth)/login.tsx implements Design 2 ("Warm Gold Floating Sheet"):
 *    - Official Dumri wordmark with yellow dot (#FACC15) on 'i' + 24K Gold Lotus Coin badge
 *    - SVG LinearGradient warm-gold backdrop (#FEF3C7 -> #FFFBEB -> #F8FAFC)
 *    - Animated Login/Register mode morph switch
 *    - FloatingField animated label inputs + GoldShimmerButton CTA
 *    - Time-of-day dynamic greeting & fair-platform value capsule
 * 3. Zero raw OS emojis in app/(auth)/login.tsx and app/admin/login.tsx.
 * 4. app/admin/login.tsx is harmonized with warm-gold backdrop & vector eye icons.
 * 5. All auth capabilities, Apple HIG ordering, no-Facebook rule & partner check remain intact.
 * 6. package.json stays OTA-compatible (no new native packages added).
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;

// [1/6] Retired pixel rider banner & unused sprite assets
const retiredFiles = [
  'src/components/LoginRiderParallaxBanner.tsx',
  'src/utils/loginRiderAnimation.ts',
  'src/utils/pixelRobotSprites.ts',
  'assets/images/login-street-pixel-robot.jpg',
  'assets/images/login-rider-pixel-robot.png',
  'assets/images/login-rider-pixel-robot-thumbsup.png',
  'assets/images/dumri-coin-gold-pixel.png',
];
for (const rel of retiredFiles) {
  assert.strictEqual(exists(rel), false, `Retired file must be deleted: ${rel}`);
}
const loginSrc = read('app/(auth)/login.tsx');
assert.ok(
  !loginSrc.includes('LoginRiderParallaxBanner') &&
    !loginSrc.includes('login-street-pixel-robot'),
  'app/(auth)/login.tsx must not reference LoginRiderParallaxBanner or pixel street banner'
);
console.log('PASS [1/6]: Top pixel rider banner & 7 retired files/assets completely removed');

// [2/6] Design 2 Warm Gold Floating Sheet + Wordmark-only Dumri logo (yellow dot on 'i', no coin image)
for (const token of [
  '<DumriLogoWordmark',
  'dotColor="#FACC15"',
  'LinearGradient',
  '#FEF3C7',
  '#FFFBEB',
  '#F8FAFC',
  'function FloatingField(',
  'function GoldShimmerButton(',
  'modeSwitchTrack',
  'modeSlideAnim',
  'floatingSheet',
  'getTimeGreeting',
  'ValidCheckBadge',
  'PinVectorIcon',
  'ค่าส่งเริ่ม 15฿',
]) {
  assert.ok(loginSrc.includes(token), `app/(auth)/login.tsx missing Design 2 token: ${token}`);
}
for (const loginRel of [
  'app/(auth)/login.tsx',
  'app/(auth)/verify-otp.tsx',
  'app/(auth)/forgot-password.tsx',
  'app/admin/login.tsx',
]) {
  const src = read(loginRel);
  assert.ok(
    !src.includes('DUMRI_COIN_GOLD_IMAGE_SOURCE') && !src.includes('brandCoinBadge'),
    `${loginRel} must not display the coin logo image (wordmark Dumri only)`
  );
}
console.log("PASS [2/6]: Warm Gold Floating Sheet UI, animations & wordmark-only yellow-dot 'i' Dumri logo verified across all login screens");

// [3/6] Zero raw OS emojis in login.tsx & admin/login.tsx
const adminLoginSrc = read('app/admin/login.tsx');
const loginEmoji = loginSrc.match(EMOJI_RE);
const adminEmoji = adminLoginSrc.match(EMOJI_RE);
assert.strictEqual(loginEmoji, null, `app/(auth)/login.tsx contains raw OS emoji: ${loginEmoji && loginEmoji[0]}`);
assert.strictEqual(adminEmoji, null, `app/admin/login.tsx contains raw OS emoji: ${adminEmoji && adminEmoji[0]}`);
console.log('PASS [3/6]: Zero raw OS emojis in app/(auth)/login.tsx and app/admin/login.tsx');

// [4/6] Admin login screen harmonized per Founder Rule #43
for (const token of [
  'LinearGradient',
  '#FEF3C7',
  '#FFFBEB',
  'ADMIN_LOGIN_ICONS.eye',
  'ADMIN_LOGIN_ICONS.eyeOff',
  'topGradientBackdrop',
]) {
  assert.ok(adminLoginSrc.includes(token), `app/admin/login.tsx missing harmonized token: ${token}`);
}
console.log('PASS [4/6]: app/admin/login.tsx harmonized with Warm Gold backdrop & icon assets');

// [5/6] Preserve 100% of auth handlers, Apple HIG order, no Facebook, partner onboarding checks
for (const token of [
  'handleLogin',
  'handlePhoneOtpLogin',
  'handleAppleLogin',
  "handleOAuthLogin('google')",
  "setLoginMethod(loginMethod === 'phone' ? 'email' : 'phone')",
  'handleRegister',
  'canShowAppleAuth',
  'canShowGoogleAuth',
  'DumriPolicyModal',
  'checkPartnerProfileSubmitted(',
]) {
  assert.ok(loginSrc.includes(token), `app/(auth)/login.tsx missing critical auth logic: ${token}`);
}
assert.ok(
  loginSrc.indexOf('ดำเนินการต่อด้วย Apple') < loginSrc.indexOf('ดำเนินการต่อด้วย Google'),
  'Apple HIG: Apple button must precede Google button'
);
assert.ok(
  !/facebook/i.test(loginSrc),
  'app/(auth)/login.tsx must contain zero Facebook references'
);
assert.ok(
  (loginSrc.match(/checkPartnerProfileSubmitted\(/g) || []).length >= 2,
  'app/(auth)/login.tsx must retain checkPartnerProfileSubmitted across login flows'
);
console.log('PASS [5/6]: All auth flows, Apple HIG ordering, no-Facebook & partner onboarding checks intact');

// [6/6] OTA binary compatibility (no new native dependencies added)
const pkg = JSON.parse(read('package.json'));
const depCount = Object.keys(pkg.dependencies || {}).length;
assert.strictEqual(
  depCount,
  33,
  `Expected 33 dependencies for OTA binary compatibility, found ${depCount}`
);
assert.ok(
  !pkg.dependencies['expo-linear-gradient'] && !pkg.dependencies['react-native-reanimated'],
  'Must use react-native-svg & built-in Animated (no new native deps for OTA)'
);
console.log('PASS [6/6]: package.json OTA compatibility verified (33 deps, zero new native libs)');

console.log('\nALL v7.56 WARM GOLD FLOATING LOGIN UI CHECKS PASSED (6/6)!');
