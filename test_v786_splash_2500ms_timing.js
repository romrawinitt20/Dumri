const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const splashComp = read('src/components/DumriOrbitSplashWordmark.tsx');
const splashIdx = read('app/index.tsx');
const rootLayout = read('app/_layout.tsx');
const pkg = JSON.parse(read('package.json'));

function extractConstMs(src, name) {
  const match = src.match(new RegExp(`export const ${name}\\s*=\\s*(\\d+);`));
  assert.ok(match, `Missing exported constant ${name}`);
  return Number(match[1]);
}

check('1. Splash timing constants sum to exact 2500ms (2.50s)', () => {
  const assembleMs = extractConstMs(splashComp, 'SPLASH_ASSEMBLE_MS');
  const holdMs = extractConstMs(splashComp, 'SPLASH_HOLD_MS');
  const fadeOutMs = extractConstMs(splashComp, 'SPLASH_FADE_OUT_MS');
  const holdEndMs = assembleMs + holdMs;
  const totalMs = holdEndMs + fadeOutMs;

  assert.strictEqual(assembleMs, 1150, `Expected SPLASH_ASSEMBLE_MS=1150, got ${assembleMs}`);
  assert.strictEqual(holdMs, 1170, `Expected SPLASH_HOLD_MS=1170, got ${holdMs}`);
  assert.strictEqual(fadeOutMs, 180, `Expected SPLASH_FADE_OUT_MS=180, got ${fadeOutMs}`);
  assert.strictEqual(holdEndMs, 2320, `Expected SPLASH_HOLD_END_MS=2320, got ${holdEndMs}`);
  assert.strictEqual(totalMs, 2500, `Expected SPLASH_TOTAL_MS=2500, got ${totalMs}`);
  assert.ok(
    splashComp.includes('export const SPLASH_HOLD_END_MS = SPLASH_ASSEMBLE_MS + SPLASH_HOLD_MS;'),
    'SPLASH_HOLD_END_MS must derive from SPLASH_ASSEMBLE_MS + SPLASH_HOLD_MS'
  );
  assert.ok(
    splashComp.includes('export const SPLASH_TOTAL_MS = SPLASH_HOLD_END_MS + SPLASH_FADE_OUT_MS;'),
    'SPLASH_TOTAL_MS must derive from SPLASH_HOLD_END_MS + SPLASH_FADE_OUT_MS'
  );
});

check('2. Every letter, dot, and glint animation completes cleanly inside the 2.50s schedule', () => {
  const letterBlockMatch = splashComp.match(/const LETTER_SPECS[\s\S]*?\n\];/);
  assert.ok(letterBlockMatch, 'Missing LETTER_SPECS array');
  const pairRegex = /key:\s*'([Dumri])'[\s\S]*?delay:\s*(\d+),[\s\S]*?duration:\s*(\d+)/g;
  const foundKeys = [];
  let m;
  while ((m = pairRegex.exec(letterBlockMatch[0])) !== null) {
    const key = m[1];
    const delay = Number(m[2]);
    const duration = Number(m[3]);
    foundKeys.push(key);
    assert.ok(
      delay + duration <= 1150,
      `Letter '${key}' finishes at ${delay + duration}ms (> 1150ms assemble window)`
    );
  }
  assert.deepStrictEqual(foundKeys, ['D', 'u', 'm', 'r', 'i'], 'All 5 letters D-u-m-r-i must be checked');

  const dotBlockMatch = splashComp.match(/const DOT_SPEC\s*=\s*\{[\s\S]*?\};/);
  assert.ok(dotBlockMatch, 'Missing DOT_SPEC object');
  const dotDelay = Number(dotBlockMatch[0].match(/delay:\s*(\d+)/)[1]);
  const dotDuration = Number(dotBlockMatch[0].match(/duration:\s*(\d+)/)[1]);
  assert.strictEqual(dotDelay, 810, `Expected DOT_SPEC delay=810, got ${dotDelay}`);
  assert.strictEqual(dotDuration, 340, `Expected DOT_SPEC duration=340, got ${dotDuration}`);
  assert.strictEqual(dotDelay + dotDuration, 1150, 'DOT_SPEC must finish cleanly at 1150ms');

  const glintBlockMatch = splashComp.match(/const glintAnim\s*=\s*Animated\.sequence\(\[[\s\S]*?\]\);/);
  assert.ok(glintBlockMatch, 'Missing glintAnim sequence');
  const glintDelay = Number(glintBlockMatch[0].match(/Animated\.delay\((\d+)\)/)[1]);
  const glintDuration = Number(glintBlockMatch[0].match(/duration:\s*(\d+)/)[1]);
  assert.strictEqual(glintDelay, 1090, `Expected glintAnim delay=1090, got ${glintDelay}`);
  assert.strictEqual(glintDuration, 360, `Expected glintAnim duration=360, got ${glintDuration}`);
  assert.ok(
    glintDelay + glintDuration < 2320,
    `glintAnim finishes at ${glintDelay + glintDuration}ms (must finish before hold end 2320ms)`
  );
});

check('3. app/index.tsx wires SPLASH_HOLD_END_MS & SPLASH_FADE_OUT_MS while keeping parallel startup intact', () => {
  assert.ok(
    splashIdx.includes('SPLASH_HOLD_END_MS') &&
      splashIdx.includes('setTimeout(() => {') &&
      splashIdx.includes('}, SPLASH_HOLD_END_MS);'),
    'app/index.tsx setTimeout must use SPLASH_HOLD_END_MS'
  );
  assert.ok(
    splashIdx.includes('SPLASH_FADE_OUT_MS') &&
      splashIdx.includes('duration: SPLASH_FADE_OUT_MS,'),
    'app/index.tsx fade-out Animated.timing must use SPLASH_FADE_OUT_MS'
  );
  assert.ok(
    splashIdx.includes('checkPartnerProfileSubmitted('),
    'app/index.tsx must preserve checkPartnerProfileSubmitted check'
  );
  assert.ok(
    splashIdx.includes('onPress={navigateAway}'),
    'app/index.tsx must preserve tap-to-continue once Auth is ready'
  );
  assert.ok(
    rootLayout.includes('const fontsReady =') &&
      rootLayout.indexOf('<AuthProvider>') < rootLayout.indexOf('!fontsReady'),
    'app/_layout.tsx must keep parallel <AuthProvider> hydration before fontsReady check'
  );
});

check('4. OTA native dependency lock remains at exact 33 packages', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL PASS (${passed}/4) — test_v786_splash_2500ms_timing.js`);
