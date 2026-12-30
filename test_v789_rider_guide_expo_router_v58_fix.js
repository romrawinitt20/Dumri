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

const TAB_GROUPS = ['(customer)', '(merchant)', '(rider)', '(admin)'];
const riderLayout = read('app/(rider)/_layout.tsx');
const riderGuide = read('app/(rider)/guide.tsx');
const helpBtn = read('src/components/ScreenGuideHelpButton.tsx');
const pkg = JSON.parse(read('package.json'));

function stripComments(src) {
  return src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

check('1. Zero href: null or hidden: true across all 4 Expo Router v58 tab layouts', () => {
  for (const group of TAB_GROUPS) {
    const codeOnly = stripComments(read(`app/${group}/_layout.tsx`));
    assert.ok(
      !/href\s*:\s*null/.test(codeOnly),
      `app/${group}/_layout.tsx must NOT use href: null (Expo Router v58 redirects hidden tabs back to index)`
    );
    assert.ok(
      !/hidden\s*:\s*true/.test(codeOnly),
      `app/${group}/_layout.tsx must NOT set hidden: true on Tabs.Screen`
    );
  }
});

check('2. Every route .tsx file in all 4 tab groups is declared as <Tabs.Screen name="...">', () => {
  for (const group of TAB_GROUPS) {
    const dir = path.join(ROOT, 'app', group);
    const layoutSrc = read(`app/${group}/_layout.tsx`);
    const routeFiles = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && f !== '_layout.tsx')
      .map((f) => f.replace(/\.tsx$/, ''));

    for (const routeName of routeFiles) {
      const re = new RegExp(`<Tabs\\.Screen[\\s\\S]{0,120}name="${routeName}"`);
      assert.ok(
        re.test(layoutSrc),
        `Route app/${group}/${routeName}.tsx is missing <Tabs.Screen name="${routeName}" /> in _layout.tsx`
      );
    }
  }
});

check('3. Rider _layout uses custom tabBar hiding guide full-screen with all 4 visible tabs & backBehavior="history"', () => {
  assert.ok(
    riderLayout.includes("const RIDER_SUB_PAGE_ROUTES = new Set(['guide']);"),
    'Rider layout must declare RIDER_SUB_PAGE_ROUTES containing guide'
  );
  assert.ok(
    riderLayout.includes('backBehavior="history"'),
    'Rider Tabs must set backBehavior="history" so back returns to the originating tab'
  );
  assert.ok(
    riderLayout.includes('if (RIDER_SUB_PAGE_ROUTES.has(focusedName))') &&
      riderLayout.includes('return null;'),
    'Rider custom tabBar must hide bottom bar on full-screen guide route'
  );
  for (const tab of ['index', 'active-job', 'wallet', 'profile']) {
    assert.ok(
      riderLayout.includes(`name: '${tab}'`),
      `Rider visibleBottomTabs missing ${tab}`
    );
  }
  assert.ok(
    riderLayout.includes('badge: unreadChatCount > 0 ? unreadChatCount : undefined'),
    'Rider active-job tab must preserve unreadChatCount badge'
  );
  assert.ok(
    riderLayout.includes('<Tabs.Screen name="guide" options={{ title: \'คู่มือไรเดอร์\' }} />'),
    'Rider layout must declare guide screen cleanly without href: null'
  );
});

check('4. Rider guide.tsx handles params.topic, params.q, and params.from === "hub" cleanly', () => {
  assert.ok(
    (riderGuide.includes("params.from === 'hub'") &&
      riderGuide.includes('[params.topic, params.q, params.from]')) ||
      (riderGuide.includes('[normalizedTopic, params.q, params.from]') &&
        riderGuide.includes("setActiveTab('visual');") &&
        riderGuide.includes("setQuery('');")),
    'guide.tsx useEffect must reset to visual tab when opened without topic/q (or with from=hub)'
  );
  assert.ok(
    helpBtn.includes("pathname: '/(rider)/guide'"),
    'ScreenGuideHelpButton must route rider clicks to /(rider)/guide'
  );
});

check('5. OTA native dependency lock remains at exact 33 packages', () => {
  const count = Object.keys(pkg.dependencies || {}).length;
  assert.strictEqual(count, 33, `Expected 33 dependencies, got ${count}`);
});

console.log(`\nALL PASS (${passed}/5) — test_v789_rider_guide_expo_router_v58_fix.js`);
