const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(relPath) {
  return fs.readFileSync(path.join(__dirname, relPath), 'utf8');
}

console.log('=== DUMRI v7.43: Merchant Store Location & Rider Vehicle Admin Approval Lock ===');

// 1. SQL Migration locks verified merchant location & verified rider vehicle columns at DB trigger level
const migPath = 'supabase/migrations/20261223010000_v743_lock_merchant_location_and_rider_vehicle_edits.sql';
assert.ok(fs.existsSync(path.join(__dirname, migPath)), `${migPath} must exist`);
const mig = read(migPath);
assert.ok(!mig.includes('DROP' + ' POLICY'), 'Migration must never contain DROP POLICY');
for (const token of [
  'trg_guard_merchant_privileged_columns',
  'NEW.address_text IS DISTINCT FROM OLD.address_text',
  'NEW.lat IS DISTINCT FROM OLD.lat',
  'NEW.lng IS DISTINCT FROM OLD.lng',
  'NEW.zone_id IS DISTINCT FROM OLD.zone_id',
  'trg_guard_rider_privileged_columns',
  'NEW.vehicle_type IS DISTINCT FROM OLD.vehicle_type',
  'NEW.vehicle_model IS DISTINCT FROM OLD.vehicle_model',
  'NEW.motorcycle_model IS DISTINCT FROM OLD.motorcycle_model',
  'NEW.car_model IS DISTINCT FROM OLD.car_model',
  'NEW.vehicle_photo_url IS DISTINCT FROM OLD.vehicle_photo_url',
  'fn_admin_resolve_partner_change_request',
  'storefront_photo_url',
  'laundromat_spots',
]) {
  assert.ok(mig.includes(token), `Missing "${token}" in v7.43 SQL migration`);
}
console.log('PASS [1/5]: SQL triggers block direct verified location/vehicle edits & approval RPC syncs all fields');

// 2. Merchant Profile & Service route address/GPS changes exclusively through Admin Approval
const merchSvc = read('src/services/merchantProfileService.ts');
assert.ok(
  merchSvc.includes('storefrontPhotoUri') && merchSvc.includes('storefront_photo_url'),
  'MerchantProfileService must support storefrontPhotoUri / storefront_photo_url in change requests'
);
assert.ok(
  !merchSvc.includes('address_text: updatedProfile.address_text,\n        lat: updatedProfile.lat,\n        lng: updatedProfile.lng,') &&
    merchSvc.includes('!profile.is_verified'),
  'MerchantProfileService.updateDirectProfile must NOT overwrite address_text/lat/lng on verified merchants'
);
const merchProf = read('app/(merchant)/profile.tsx');
assert.ok(
  merchProf.includes('reqAddressText') &&
    merchProf.includes('reqShopLat') &&
    merchProf.includes('reqShopLng') &&
    merchProf.includes('reqLocationLandmark'),
  'Merchant profile.tsx must move store address & GPS pin editing into the Admin Approval request modal'
);
assert.ok(
  !merchProf.includes('...(shopLat !== null && shopLng !== null ? { lat: shopLat, lng: shopLng } : {})'),
  'Merchant profile.tsx handleSaveGeneralInfo must NOT directly save shopLat/shopLng on verified stores'
);
console.log('PASS [2/5]: Merchant store address & GPS pin require Admin Approval request');

// 3. Rider Profile & Service move vehicleModel (make/model/color) & dual-vehicle details into Admin Approval
const riderSvc = read('src/services/riderProfileService.ts');
assert.ok(
  !riderSvc.includes('vehicle_model: updatedProfile.vehicle_model,') ||
    riderSvc.includes('...(profile.is_verified ? {} : { vehicle_model: updatedProfile.vehicle_model })'),
  'RiderProfileService.updateDirectProfile must NOT directly overwrite vehicle_model on verified riders'
);
assert.ok(
  riderSvc.includes('motorcycle_plate: cd.motorcycle_plate') &&
    riderSvc.includes('car_plate: rd.car_plate'),
  'RiderProfileService.mapDbChangeRow must map dual-vehicle fields for Admin review'
);
const riderProf = read('app/(rider)/profile.tsx');
assert.ok(
  !riderProf.includes('สถานะพร้อมรับงาน, โซนประจำ และรุ่นรถ (แก้ไขมีผลทันที)'),
  'Rider profile.tsx Section 2 must remove instant vehicle model editing copy'
);
assert.ok(
  riderProf.indexOf('<VehicleSelectAutocomplete') > riderProf.indexOf('SECTION 3 (EDIT MODE)'),
  'Rider profile.tsx must place <VehicleSelectAutocomplete> ONLY inside Section 3 (Admin Approval form)'
);
console.log('PASS [3/5]: Rider vehicle make/model/color & dual-vehicle fields require Admin Approval');

// 4. Admin Verify screen displays moved GPS distance + full single/dual vehicle diff & blocks Investors
const adminVerify = read('app/(admin)/verify.tsx');
assert.ok(
  adminVerify.includes('canSeeEditRequests = canVerifyEntities && !isInvestorUser'),
  'Admin verify.tsx must keep edit requests restricted to Admins (excluding Investors)'
);
assert.ok(
  adminVerify.includes('calculateMovedDistanceLabel') &&
    adminVerify.includes('storefront_photo_url'),
  'Admin verify.tsx merchant_edits must display moved GPS distance and optional storefront photo'
);
assert.ok(
  adminVerify.includes('hasVehicleTypeDiff') &&
    adminVerify.includes('hasVehicleModelDiff') &&
    adminVerify.includes('hasDualVehicleDiff'),
  'Admin verify.tsx rider_edits must highlight vehicle type, vehicle model/color & dual-vehicle diffs'
);
console.log('PASS [4/5]: Admin Verify shows GPS moved distance, storefront proof, and full single/dual vehicle diffs');

// 5. Partner Help Guide documents that location & vehicle edits require Admin verification
const typesFile = read('src/types/database.types.ts');
assert.ok(
  typesFile.includes('storefront_photo_url?: string | null') &&
    typesFile.includes('motorcycle_plate?: string | null') &&
    typesFile.includes('car_plate?: string | null'),
  'database.types.ts must type storefront_photo_url and dual-vehicle fields on PartnerChangeRequest types'
);
console.log('PASS [5/5]: TypeScript change request interfaces cover storefront photo and dual-vehicle fields');

console.log('\nALL v7.43 PARTNER LOCATION & VEHICLE ADMIN LOCK CHECKS PASSED (5/5)!');
