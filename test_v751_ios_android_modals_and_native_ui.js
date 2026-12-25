const fs = require('fs');
const path = require('path');

const ROOT = __dirname;

function walk(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (['node_modules', '.git', 'dist', '.expo', '.spannercg'].includes(ent.name)) continue;
      walk(full, acc);
    } else if (/\.(ts|tsx)$/.test(ent.name)) {
      acc.push(full);
    }
  }
  return acc;
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

console.log('=== Running v7.51 iOS/Android Modal, Dropdown, Camera, Phone & SafeArea Test Suite ===');

const files = [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'src'))];

// 1. Verify ZERO files import deprecated SafeAreaView from 'react-native'
const rnSafeAreaFiles = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const rnImports = src.match(/import\s*\{[^}]*\}\s*from\s*['"]react-native['"]/gs) || [];
  for (const imp of rnImports) {
    if (/\bSafeAreaView\b/.test(imp)) {
      rnSafeAreaFiles.push(path.relative(ROOT, f));
    }
  }
}
assert(
  rnSafeAreaFiles.length === 0,
  `Expected 0 files importing SafeAreaView from react-native, found: ${rnSafeAreaFiles.join(', ')}`
);
console.log('✓ [1/7] 0 files import deprecated SafeAreaView from react-native (Android 15+ edge-to-edge ready)');

// 2. Verify ZERO raw Linking.openURL(\`tel:...\`) or Linking.canOpenURL('tel:...') outside src/utils/phoneCall.ts
const rawTelFiles = [];
for (const f of files) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  if (rel === 'src/utils/phoneCall.ts') continue;
  const src = fs.readFileSync(f, 'utf8');
  if (/Linking\.(openURL|canOpenURL)\s*\(\s*[`'"]tel:/m.test(src)) {
    rawTelFiles.push(rel);
  }
}
assert(
  rawTelFiles.length === 0,
  `Expected 0 raw Linking tel: calls outside phoneCall.ts, found: ${rawTelFiles.join(', ')}`
);
console.log('✓ [2/7] All tel: phone calls route through Android 11+/iOS universal callPhoneNumber helper');

// 3. Verify ZERO dropdowns physically inside <Modal>...</Modal> lack inlineMode, and ZERO nested <Modal>
const unInlinedInModal = [];
const nestedModals = [];
for (const f of files) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const src = fs.readFileSync(f, 'utf8');
  if (!src.includes('<Modal')) continue;
  const lines = src.split(/\r?\n/);
  let modalDepth = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('{/*') || trimmed.startsWith('*')) continue;

    const opens = (line.match(/<Modal\b/g) || []).length;
    const selfCloses = (line.match(/<Modal\b[^>]*\/>/g) || []).length;
    const closes = (line.match(/<\/Modal>/g) || []).length;

    if (opens > selfCloses) {
      if (modalDepth > 0) {
        nestedModals.push(`${rel}:${i + 1}`);
      }
      modalDepth += opens - selfCloses;
    }

    if (
      modalDepth > 0 &&
      /<(CompactSelectDropdown|BankSelectDropdown|TimeSelectDropdown|PrepTimeSelectDropdown|ProvinceMultiSelectDropdown|DistrictMultiSelectDropdown)\b/.test(
        line
      )
    ) {
      const windowText = lines.slice(i, Math.min(lines.length, i + 25)).join('\n');
      const endIdx = windowText.indexOf('/>');
      const tagBlock = endIdx >= 0 ? windowText.slice(0, endIdx + 2) : windowText;
      if (!/\binlineMode\b/.test(tagBlock)) {
        unInlinedInModal.push(`${rel}:${i + 1}`);
      }
    }

    if (closes > 0) {
      modalDepth = Math.max(0, modalDepth - closes);
    }
  }
}
assert(
  nestedModals.length === 0,
  `Expected 0 nested <Modal> elements, found: ${nestedModals.join(', ')}`
);
assert(
  unInlinedInModal.length === 0,
  `Expected 0 un-inlined dropdowns inside <Modal>, found: ${unInlinedInModal.join(', ')}`
);
console.log('✓ [3/7] 0 nested <Modal> tags and 0 un-inlined dropdowns inside <Modal> across entire codebase');

// 4. Verify inlineMode support in TimeSelectDropdown, BankSelectDropdown, GeoScopeSelectDropdown, and switchModalSafely
const modalTransitionSrc = fs.readFileSync(path.join(ROOT, 'src/utils/modalTransition.ts'), 'utf8');
assert(
  modalTransitionSrc.includes('export function switchModalSafely') &&
    modalTransitionSrc.includes("Platform.OS === 'ios'"),
  'switchModalSafely missing iOS transition delay'
);
for (const ddRel of [
  'src/components/TimeSelectDropdown.tsx',
  'src/components/BankSelectDropdown.tsx',
  'src/components/GeoScopeSelectDropdown.tsx',
]) {
  const ddSrc = fs.readFileSync(path.join(ROOT, ddRel), 'utf8');
  assert(ddSrc.includes('inlineMode'), `${ddRel} must support inlineMode`);
}
console.log('✓ [4/7] switchModalSafely + inlineMode verified on TimeSelectDropdown, BankSelectDropdown & GeoScopeSelectDropdown');

// 5. Verify LiveCameraModal native camera launch, imagePickerHelper iOS Alert settle delay, and PromptPayQRCodeCard iOS share dismiss check
const liveCamSrc = fs.readFileSync(path.join(ROOT, 'src/components/LiveCameraModal.tsx'), 'utf8');
assert(
  liveCamSrc.includes('launchNativeCamera') &&
    liveCamSrc.includes("if (Platform.OS !== 'web')") &&
    !liveCamSrc.includes('onPress={startWebCamera}'),
  'LiveCameraModal must call launchNativeCamera on native shutter/retry'
);
const pickerSrc = fs.readFileSync(path.join(ROOT, 'src/utils/imagePickerHelper.ts'), 'utf8');
assert(
  pickerSrc.includes("Platform.OS === 'ios'") && pickerSrc.includes('380'),
  'imagePickerHelper must wait 380ms on iOS after Alert dismiss before launching native picker'
);
const qrCardSrc = fs.readFileSync(path.join(ROOT, 'src/components/PromptPayQRCodeCard.tsx'), 'utf8');
assert(
  qrCardSrc.includes('Share.dismissedAction'),
  'PromptPayQRCodeCard must check Share.dismissedAction on iOS'
);
console.log('✓ [5/7] LiveCameraModal native launch, imagePickerHelper iOS Alert delay & PromptPayQRCodeCard dismiss check verified');

// 6. Verify app/_layout.tsx pending-approval headerShown: false & shop.tsx TDZ duplicate modal removal & rider/profile.tsx single AlertReadinessGateModal
const rootLayoutSrc = fs.readFileSync(path.join(ROOT, 'app/_layout.tsx'), 'utf8');
assert(
  /name="pending-approval"[\s\S]{0,120}headerShown:\s*false/.test(rootLayoutSrc),
  'app/_layout.tsx must set headerShown: false on pending-approval'
);
const shopSrc = fs.readFileSync(path.join(ROOT, 'app/shop.tsx'), 'utf8');
assert(
  (shopSrc.match(/<MultiShopAddOnModal\b/g) || []).length === 1,
  'app/shop.tsx must render exactly 1 <MultiShopAddOnModal> after const shop = liveMerchant'
);
const riderProfileSrc = fs.readFileSync(path.join(ROOT, 'app/(rider)/profile.tsx'), 'utf8');
assert(
  (riderProfileSrc.match(/<AlertReadinessGateModal\b/g) || []).length === 1,
  'app/(rider)/profile.tsx must render exactly 1 <AlertReadinessGateModal>'
);
console.log('✓ [6/7] Single pending-approval header, single MultiShopAddOnModal (no TDZ), and single AlertReadinessGateModal verified');

// 7. Verify KeyboardAvoidingView on community-chat.tsx, support.tsx, ride.tsx, order.tsx, and customer/profile.tsx
for (const kavRel of [
  'app/community-chat.tsx',
  'app/(customer)/support.tsx',
  'app/ride.tsx',
  'app/order.tsx',
  'app/(customer)/profile.tsx',
]) {
  const kavSrc = fs.readFileSync(path.join(ROOT, kavRel), 'utf8');
  assert(kavSrc.includes('<KeyboardAvoidingView'), `${kavRel} must wrap input/modal in <KeyboardAvoidingView>`);
}
console.log('✓ [7/7] iOS KeyboardAvoidingView verified across all chat & review screens/modals');
console.log('ALL v7.51 TESTS PASSED (7/7)!');
