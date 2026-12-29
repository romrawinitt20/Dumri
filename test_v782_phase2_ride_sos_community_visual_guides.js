const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = __dirname;
let passed = 0;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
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

function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}/6]: ${name}`);
}

const guide = loadTsModule('src/constants/appVisualUserGuide.ts');
const svgSrc = read('src/components/VisualGuideIllustrationSvg.tsx');
const viewSrc = read('src/components/VisualUserGuideView.tsx');
const pkg = JSON.parse(read('package.json'));

const NEW_PHASE2_TOPICS = [
  'customer_passenger_ride',
  'customer_sos_emergency',
  'customer_community_services',
  'customer_volunteer_sos',
  'rider_passenger_ride',
  'rider_volunteer_sos',
];

check('All 6 Phase-2 / paused-system visual guides exist with phaseBadge & 4 callouts', () => {
  for (const id of NEW_PHASE2_TOPICS) {
    const topic = guide.getVisualGuideTopicById(id);
    assert.ok(topic, `Missing topic: ${id}`);
    assert.ok(topic.phaseBadgeTh && topic.phaseBadgeEn, `Missing phaseBadge on ${id}`);
    assert.strictEqual(topic.callouts.length, 4, `Topic ${id} must have 4 callouts`);
    assert.ok(svgSrc.includes(`case '${id}':`), `SVG mockup missing for ${id}`);
    assert.ok(svgSrc.includes(`${id}: [`), `SVG PIN_POSITIONS missing for ${id}`);
  }
  assert.ok(viewSrc.includes('selectedTopic.phaseBadgeTh'), 'VisualUserGuideView must render phaseBadge');
});

check('Phase-2 business rules accuracy (Ride, SOS, Community, Volunteer KYC)', () => {
  const ride = JSON.stringify(guide.getVisualGuideTopicById('customer_passenger_ride'));
  assert.ok(ride.includes('20฿') && ride.includes('35฿') && ride.includes('ไม่จำกัดเพดาน') && ride.includes('DLT'));

  const sos = JSON.stringify(guide.getVisualGuideTopicById('customer_sos_emergency'));
  assert.ok(sos.includes('1669') && sos.includes('191') && sos.includes('5 วินาที') && sos.includes('10 กม.') && sos.includes('30 กม.') && sos.includes('โทรตรง'));

  const comm = JSON.stringify(guide.getVisualGuideTopicById('customer_community_services'));
  assert.ok(comm.includes('0 บาท') && comm.includes('มัดจำ') && comm.includes('Blind Review') && comm.includes('15 กม.'));

  const vol = JSON.stringify(guide.getVisualGuideTopicById('customer_volunteer_sos'));
  assert.ok(vol.includes('KYC') && vol.includes('200 ม.') && vol.includes('5 วินาที'));

  const riderRide = JSON.stringify(guide.getVisualGuideTopicById('rider_passenger_ride'));
  assert.ok(riderRide.includes('100%') && riderRide.includes('ไม่จำกัดเพดาน') && riderRide.includes('ผู้โดยสารขึ้นรถแล้ว'));

  const riderVol = JSON.stringify(guide.getVisualGuideTopicById('rider_volunteer_sos'));
  assert.ok(riderVol.includes('KYC ไรเดอร์') && riderVol.includes('ไซเรน') && riderVol.includes('0฿'));
});

check('In-screen ? คู่มือ & paused-gate guide buttons wired on all 6 target screens', () => {
  const rideSrc = read('app/ride.tsx');
  assert.ok(rideSrc.includes('rideGuideTopic'), 'ride.tsx must resolve dynamic rideGuideTopic');
  assert.ok(rideSrc.includes('/user-guide?app=customer&topic=customer_ride_parcel&from=inline'), 'ride.tsx parcel gate must link to guide');
  assert.ok(rideSrc.includes('/user-guide?app=customer&topic=customer_passenger_ride&from=inline'), 'ride.tsx passenger ride gate must link to guide');

  const sosSrc = read('app/sos.tsx');
  assert.ok(sosSrc.includes('ScreenGuideHelpButton') && sosSrc.includes('customer_sos_emergency'), 'sos.tsx must embed SOS guide button');
  assert.ok(sosSrc.includes('/user-guide?app=customer&topic=customer_sos_emergency&from=inline'), 'sos.tsx paused gate must link to guide');

  const commSrc = read('app/community.tsx');
  assert.ok(commSrc.includes('ScreenGuideHelpButton') && commSrc.includes('customer_community_services'), 'community.tsx must embed guide button');
  assert.ok(commSrc.includes('/user-guide?app=customer&topic=customer_community_services&from=inline'), 'community.tsx paused gate must link to guide');

  const chatSrc = read('app/community-chat.tsx');
  assert.ok(chatSrc.includes('ScreenGuideHelpButton') && chatSrc.includes('customer_community_services'), 'community-chat.tsx must embed guide button');

  const profSrc = read('app/community-profile.tsx');
  assert.ok(profSrc.includes('ScreenGuideHelpButton') && profSrc.includes('customer_volunteer_sos'), 'community-profile.tsx must embed guide button');
  assert.ok(profSrc.includes('/user-guide?app=customer&topic=customer_volunteer_sos&from=inline'), 'community-profile.tsx paused gate must link to guide');

  const activeJobSrc = read('app/(rider)/active-job.tsx');
  assert.ok(activeJobSrc.includes("'rider_passenger_ride'"), 'active-job.tsx must route isRideJob guide to rider_passenger_ride');
  assert.ok(activeJobSrc.includes('คู่มือ</Text>'), 'active-job.tsx must preserve existing คู่มือ button');
});

check('Rule 39B SOS scope, Stay-Dead Guard, and strict zero-Modal addition', () => {
  const guideSrc = read('src/constants/appVisualUserGuide.ts');
  for (const banned of ['ฝากซื้อ', 'MART_SERVICE_ENABLED', 'martPlacesHelper', '/mart', 'Dumri HQ', 'hq_', 'SOS_CRIME_POLICE']) {
    assert.ok(!guideSrc.includes(banned), `Forbidden token in guide data: ${banned}`);
  }
  assert.ok(!/<Modal\b/.test(svgSrc) && !/<Modal\b/.test(viewSrc), 'No raw Modal tags in SVG or guide view');
});

check('Admin exclusion remains 100% intact', () => {
  const adminDir = path.join(ROOT, 'app', '(admin)');
  for (const f of fs.readdirSync(adminDir)) {
    if (!/\.(ts|tsx)$/.test(f)) continue;
    const c = fs.readFileSync(path.join(adminDir, f), 'utf8');
    assert.ok(!c.includes('ScreenGuideHelpButton') && !c.includes('/user-guide'), `Admin file ${f} must remain excluded`);
  }
});

check('OTA native lock: package.json remains at exact 33 dependencies', () => {
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 33);
});

console.log(`\nALL ${passed}/6 v7.82 CHECKS PASSED`);
