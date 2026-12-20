import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
let passed = 0;
let failed = 0;

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function assertCheck(label, condition, detail = '') {
  if (condition) {
    console.log(`PASS: ${label}`);
    passed += 1;
  } else {
    console.error(`FAIL: ${label}${detail ? ` -> ${detail}` : ''}`);
    failed += 1;
  }
}

function assertValidTsSyntax(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const kind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fullPath, src, ts.ScriptTarget.Latest, true, kind);
  const diags = sf.parseDiagnostics || [];
  assertCheck(
    `TS syntax clean: ${relPath}`,
    diags.length === 0,
    diags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join('; ')
  );
  return src;
}

// 1. Migration checks
const mig = read('supabase/migrations/20261220160000_storage_compression_retention_and_daily_cleanup.sql');
for (const [label, pattern] of [
  ['Lowers avatars limit to 1 MB', /avatars.*1048576|1048576.*avatars/i],
  ['Lowers delivery-proofs limit to 1.5 MB', /delivery-proofs.*1572864|1572864.*delivery-proofs/i],
  ['Lowers menu-items/payment-slips/kyc limits to 2 MB', /2097152/],
  ['Creates review-photos bucket (512 KB)', /'review-photos'[\s\S]{0,120}524288/i],
  ['Adds reviews.photo_url column', /ALTER TABLE public\.reviews ADD COLUMN IF NOT EXISTS photo_url/i],
  ['Creates fn_submit_review_v2', /CREATE OR REPLACE FUNCTION public\.fn_submit_review_v2/i],
  ['Creates storage_cleanup_queue with RLS', /CREATE TABLE IF NOT EXISTS public\.storage_cleanup_queue/i],
  ['Creates fn_admin_purge_user_kyc_photos', /CREATE OR REPLACE FUNCTION public\.fn_admin_purge_user_kyc_photos/i],
  ['fn_admin_verify_user runs Rule 16A KYC purge', /fn_internal_enqueue_and_clear_user_kyc\(p_user_id, 'rule_16a_approve'\)/i],
  ['fn_admin_review_community_provider clears selfie & id_card', /selfie_photo_path = NULL/i],
  ['Creates fn_run_daily_db_maintenance', /CREATE OR REPLACE FUNCTION public\.fn_run_daily_db_maintenance/i],
  ['Adjusts dispatcher cron to */5 * * * *', /\*\/5 \* \* \* \*/],
  ['Schedules daily 03:00 BKK cleanup cron (0 20 * * *)', /dumri-daily-cleanup-0300-bkk[\s\S]{0,80}0 20 \* \* \*/i],
]) {
  assertCheck(`Migration: ${label}`, pattern.test(mig));
}

// 2. Edge Function checks
const efSrc = assertValidTsSyntax('supabase/functions/dumri-daily-cleanup/index.ts');
assertCheck('dumri-daily-cleanup enforces cron key or super_admin auth', efSrc.includes('verifyVaultCron') && efSrc.includes('verifySuperAdmin'));
assertCheck('dumri-daily-cleanup protects payment-slips, menu-items, review-photos', efSrc.includes('PROTECTED_BUCKETS = new Set(["payment-slips", "menu-items", "review-photos"])'));
assertCheck('dumri-daily-cleanup enforces open/in_progress complaint legal hold', efSrc.includes('legalHoldOrderIds') && efSrc.includes('"in_progress"'));
assertCheck('dumri-daily-cleanup never nulls laundry payment_slip_url', !efSrc.includes('payment_slip_url: null'));

// 3. Client compression & storage services
const compSrc = assertValidTsSyntax('src/utils/imageCompression.ts');
assertCheck('imageCompression defines Option 1 presets (q=0.45, q=0.4, q=0.58, q=0.6)', compSrc.includes('0.45') && compSrc.includes('0.4') && compSrc.includes('0.58') && compSrc.includes('0.6'));
assertCheck('imageCompression avoids static require(expo-image-manipulator)', !compSrc.includes("require('expo-image-manipulator')") && !compSrc.includes('require("expo-image-manipulator")'));
assertCheck('imageCompression exports getNameInitials', compSrc.includes('export function getNameInitials'));

const pickerSrc = assertValidTsSyntax('src/utils/imagePickerHelper.ts');
assertCheck('imagePickerHelper defaults lower quality (not 0.85) and calls compressImageIfPossible', !pickerSrc.includes('?? 0.85') && pickerSrc.includes('compressImageIfPossible'));

const mediaSrc = assertValidTsSyntax('src/utils/storageMedia.ts');
assertCheck('storageMedia exports extractStorageObjectPath and removes hardcoded 10 MB error', mediaSrc.includes('export function extractStorageObjectPath') && !mediaSrc.includes('(10 MB)'));

const uploadSrc = assertValidTsSyntax('src/services/storageUploadService.ts');
assertCheck('storageUploadService enforces BUCKET_MAX_BYTES, review-photos, purgeKycStoragePaths, and replaceOldUrl', uploadSrc.includes('BUCKET_MAX_BYTES') && uploadSrc.includes('uploadReviewPhoto') && uploadSrc.includes('purgeKycStoragePaths') && uploadSrc.includes('replaceOldUrl'));

// 4. UI & Service wiring
const custProf = assertValidTsSyntax('app/(customer)/profile.tsx');
assertCheck('customer profile supports avatar upload with auto-compression and drops PDPA initials notice', custProf.includes('uploadAvatar') && custProf.includes("preset: 'avatar'") && custProf.includes('profile.avatar_url || null') && !custProf.includes('ใช้ตัวอักษรย่อแทนรูปโปรไฟล์เพื่อความเป็นส่วนตัว (PDPA)'));

const orderUi = assertValidTsSyntax('app/order.tsx');
assertCheck('order.tsx supports optional compressed review photo via fn_submit_review_v2', orderUi.includes('uploadReviewPhoto') && orderUi.includes('fn_submit_review_v2') && orderUi.includes("preset: 'review'"));

const verifyUi = assertValidTsSyntax('app/(admin)/verify.tsx');
assertCheck('verify.tsx triggers immediate Rule 16A KYC purge on verify & reject', verifyUi.includes('fn_admin_purge_user_kyc_photos') && verifyUi.includes('purgeKycStoragePaths'));

const commSvc = assertValidTsSyntax('src/services/communityService.ts');
assertCheck('communityService purges both id_card and selfie KYC paths', commSvc.includes('deleted_id_card_photo_path') && commSvc.includes('deleted_selfie_photo_path') && commSvc.includes('purgeKycStoragePaths'));

const chatUi = assertValidTsSyntax('app/chat.tsx');
assertCheck('chat.tsx uses chat compression preset', chatUi.includes("preset: 'chat'") && chatUi.includes("compressionPreset: 'chat'"));

const riderJob = assertValidTsSyntax('app/(rider)/active-job.tsx');
assertCheck('rider active-job lowers camera capture quality to 0.45', riderJob.includes('quality: 0.45'));

const merchMenu = assertValidTsSyntax('app/(merchant)/menu.tsx');
assertCheck('merchant menu lowers quality to 0.58 and replaces old URL', merchMenu.includes('quality: 0.58') && merchMenu.includes('itemImageUrl || null'));

const merchProf = assertValidTsSyntax('app/(merchant)/profile.tsx');
assertCheck('merchant profile uses presets and replaceOldUrl', (merchProf.includes("preset: kind === 'avatar' ? 'avatar' : 'banner'") || merchProf.includes("preset: kind === 'avatar' ? 'avatar' : 'menu'")) && merchProf.includes('coverUrl || null') && merchProf.includes('bannerUrl || null'));

const riderProf = assertValidTsSyntax('app/(rider)/profile.tsx');
assertCheck('rider profile uses avatar & kyc presets and replaceOldUrl', riderProf.includes("preset: 'avatar'") && riderProf.includes("preset: 'kyc'") && riderProf.includes('avatarUrl || null'));

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
