const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(__dirname, rel));

console.log('=== Running v7.53 Complete Dumri HQ Decommission Verification ===');

// 1. All 13 Dumri HQ UI, service, engine, and heavy image asset files must be deleted
const removedFiles = [
  'app/(admin)/hq.tsx',
  'src/components/DumriHQLiveCommandCenter.tsx',
  'src/components/DumriOffice25DRpgView.tsx',
  'src/components/ExecutiveVoiceChatView.tsx',
  'src/utils/dumriOfficeEngine.ts',
  'src/services/productionAutonomousEnterpriseDaemon.ts',
  'src/services/autonomousWorkerEngine.ts',
  'src/services/ceoRealCommandEngine.ts',
  'src/services/dailyWorkReportService.ts',
  'src/services/departmentLearningService.ts',
  'src/services/executiveVoiceChatService.ts',
  'src/services/cloudAutonomousClient.ts',
  'src/assets/dumri-hq-office-25d.jpg',
  'src/assets/dumri-hq-office.jpg',
];
for (const rel of removedFiles) {
  assert.strictEqual(exists(rel), false, `Removed HQ file still exists: ${rel}`);
}
console.log('PASS [1/5]: All 13 Dumri HQ screen, service, engine, and 1.34MB image files removed');

// 2. Admin UI screens & tab layout have zero HQ buttons, routes, or background daemons
const adminIndex = read('app/(admin)/index.tsx');
const adminSettings = read('app/(admin)/settings.tsx');
const adminLayout = read('app/(admin)/_layout.tsx');
const adminGuard = read('src/utils/adminRoleGuard.ts');

assert.ok(!adminIndex.includes('/(admin)/hq') && !adminIndex.includes('สำนักงานใหญ่ AI'), 'app/(admin)/index.tsx must not render HQ tile');
assert.ok(!adminSettings.includes('/(admin)/hq') && !adminSettings.includes("'Dumri HQ'"), 'app/(admin)/settings.tsx must not render HQ tile');
assert.ok(
  !adminLayout.includes('ProductionAutonomousEnterpriseDaemon') &&
    !adminLayout.includes('name="hq"') &&
    !adminLayout.includes("'hq'"),
  'app/(admin)/_layout.tsx must not run HQ daemon or register hq tab screen'
);
assert.ok(
  adminGuard.includes("normalized === '/(admin)/hq' || normalized === '/hq'"),
  'adminRoleGuard.ts must fail-closed on any legacy /(admin)/hq deep link'
);
console.log('PASS [2/5]: Admin Hub, Settings, Layout, and Role Guard scrubbed of all HQ entry points');

// 3. Shared production features cleanly decoupled (Merchant Store Deletion -> dumri-account-wallet, GP Settings -> app_settings, Complaints -> human queue)
const merchantProfSvc = read('src/services/merchantProfileService.ts');
const platformSetSvc = read('src/services/platformSettingsService.ts');
const complaintSvc = read('src/services/complaintService.ts');

assert.ok(
  !merchantProfSvc.includes('cloudAutonomousClient') &&
    merchantProfSvc.includes('/functions/v1/dumri-account-wallet'),
  'merchantProfileService.ts must call dumri-account-wallet directly for delete_merchant_store'
);
assert.ok(
  !platformSetSvc.includes('cloudAutonomousClient') &&
    !platformSetSvc.includes('invokeDumriAutonomousHQ') &&
    (platformSetSvc.includes(".rpc('fn_admin_upsert_app_setting'") ||
      platformSetSvc.includes(".from('app_settings').upsert(")),
  'platformSettingsService.ts must sync GP/fees directly to public.app_settings via Super Admin RPC'
);
assert.ok(
  !complaintSvc.includes('CeoRealCommandEngine') &&
    !complaintSvc.includes('askSupportAiBrain') &&
    !complaintSvc.includes('คุณวาสนา'),
  'complaintService.ts must route tickets directly to human admins without HQ AI bot override'
);
console.log('PASS [3/5]: Merchant PDPA store deletion, GP settings sync, and Complaint queue cleanly decoupled');

// 4. Edge Functions: canonical delete_merchant_store in dumri-account-wallet + legacy compatibility forwarder in dumri-autonomous-hq
const walletFn = read('supabase/functions/dumri-account-wallet/index.ts');
const hqStubFn = read('supabase/functions/dumri-autonomous-hq/index.ts');

assert.ok(
  walletFn.includes('if (action === "delete_merchant_store")') &&
    walletFn.includes('ACCOUNT_RESTRICTED_CONTACT_DPO') &&
    walletFn.includes('tax_registered_name: null') &&
    !walletFn.includes('hq_autopilot_logs'),
  'dumri-account-wallet must implement full PDPA delete_merchant_store with zero hq_* writes'
);
assert.ok(
  hqStubFn.includes('retired: true') &&
    hqStubFn.includes('410') &&
    hqStubFn.includes('/functions/v1/dumri-account-wallet') &&
    !hqStubFn.includes('hq_autopilot_logs') &&
    !hqStubFn.includes('hq_tasks') &&
    !hqStubFn.includes('hq_department_learnings'),
  'dumri-autonomous-hq stub must return 410 Gone for HQ actions, touch zero hq_* tables, and forward legacy deletion calls'
);
console.log('PASS [4/5]: Edge Functions verified (dumri-account-wallet canonical + legacy-safe 410 stub)');

// 5. SQL Migration unschedules cron, updates fn_run_daily_db_maintenance, and drops all 8 hq_* tables
const sqlMig = read('supabase/migrations/20261226094000_v753_remove_dumri_hq.sql');
assert.ok(sqlMig.includes("cron.unschedule('dumri-autonomous-enterprise-24x7')"), 'Migration must unschedule HQ cron job');
assert.ok(
  sqlMig.includes('CREATE OR REPLACE FUNCTION public.fn_run_daily_db_maintenance()') &&
    !sqlMig.includes('DELETE FROM public.hq_autopilot_logs'),
  'Migration must remove hq_autopilot_logs from fn_run_daily_db_maintenance'
);
for (const tbl of [
  'hq_antigravity_queue',
  'hq_autopilot_logs',
  'hq_ceo_directives',
  'hq_ceo_escalations',
  'hq_department_learnings',
  'hq_project_knowledge',
  'hq_tasks',
  'hq_training_playbooks',
]) {
  assert.ok(sqlMig.includes(`DROP TABLE IF EXISTS public.${tbl}`), `Migration must drop ${tbl}`);
}
console.log('PASS [5/5]: SQL migration verified for cron unschedule, daily maintenance update, and all 8 hq_* table drops');
console.log('=== ALL 5/5 v7.53 CHECKS PASSED ===');
