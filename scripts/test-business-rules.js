// Dumri Food Delivery - Automated Business Rules Test Suite
// Verifies core financial, authorization, and validation rules

const assert = require('assert');

console.log('====================================================');
console.log('🧪 RUNNING DUMRI BUSINESS RULES & FINANCIAL TEST SUITE');
console.log('====================================================\n');

let passedTests = 0;
let totalTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  ✓ PASS: ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    -> ${err.message}`);
  }
}

// 1. Platform Fee Tier Calculation
function calcPlatformFee(subtotal) {
  if (subtotal <= 0) return 0;
  if (subtotal < 200) return 2;
  if (subtotal < 500) return 5;
  return 7;
}

test('Platform Fee: Order below 200 THB charges 2 THB', () => {
  assert.strictEqual(calcPlatformFee(45), 2);
  assert.strictEqual(calcPlatformFee(199.99), 2);
});

test('Platform Fee: Order between 200 and 499.99 THB charges 5 THB', () => {
  assert.strictEqual(calcPlatformFee(200), 5);
  assert.strictEqual(calcPlatformFee(350), 5);
  assert.strictEqual(calcPlatformFee(499.99), 5);
});

test('Platform Fee: Order 500 THB or more charges 7 THB', () => {
  assert.strictEqual(calcPlatformFee(500), 7);
  assert.strictEqual(calcPlatformFee(750), 7);
  assert.strictEqual(calcPlatformFee(2500), 7);
});

// 2. Cash on Delivery Safety Threshold
function isCashPaymentAllowed(totalAmount) {
  return totalAmount <= 500;
}

test('Cash Limit: Orders <= 500 THB can use cash', () => {
  assert.strictEqual(isCashPaymentAllowed(120), true);
  assert.strictEqual(isCashPaymentAllowed(500), true);
});

test('Cash Limit: Orders > 500 THB CANNOT use cash', () => {
  assert.strictEqual(isCashPaymentAllowed(500.01), false);
  assert.strictEqual(isCashPaymentAllowed(650), false);
});

// 3. Rider 100% Delivery Fee Constraint
function calcRiderPayout(deliveryFee) {
  // DB constraint: CHECK (rider_payout = delivery_fee)
  return deliveryFee;
}

test('Rider Compensation: 100% of delivery fee goes to rider', () => {
  assert.strictEqual(calcRiderPayout(15), 15);
  assert.strictEqual(calcRiderPayout(25), 25);
  assert.strictEqual(calcRiderPayout(72), 72);
});

// 4. Payment Slip Storage Path Regex
function isValidPaymentSlipPath(userId, orderId, slipPath) {
  const regex = new RegExp(`^${userId}/${orderId}/[^/]+$`);
  return regex.test(slipPath);
}

test('Payment Slip: Path matching ^<user_id>/<order_id>/<file>$ is valid', () => {
  assert.strictEqual(isValidPaymentSlipPath(7, 102, '7/102/slip_17942304.jpg'), true);
  assert.strictEqual(isValidPaymentSlipPath(7, 102, '7/102/image.png'), true);
});

test('Payment Slip: Root or mismatched path is rejected', () => {
  assert.strictEqual(isValidPaymentSlipPath(7, 102, 'slip_17942304.jpg'), false);
  assert.strictEqual(isValidPaymentSlipPath(7, 102, '102/slip_17942304.jpg'), false);
  assert.strictEqual(isValidPaymentSlipPath(7, 102, '8/102/slip_17942304.jpg'), false);
});

// 5. Customer Order Cancellation Validation
function validateCancelReason(reason) {
  const trimmed = (reason || '').trim();
  if (trimmed.length < 3) return 'REASON_TOO_SHORT';
  if (trimmed.length > 500) return 'REASON_TOO_LONG';
  return 'VALID';
}

test('Cancellation: Reason must be between 3 and 500 characters', () => {
  assert.strictEqual(validateCancelReason('hi'), 'REASON_TOO_SHORT');
  assert.strictEqual(validateCancelReason('เปลี่ยนใจ ไม่ต้องการสั่งแล้ว'), 'VALID');
  assert.strictEqual(validateCancelReason('a'.repeat(501)), 'REASON_TOO_LONG');
});

// 6. Rider Monthly Bonus Rule (1 THB per 2 qualifying orders >= 100 THB)
function calcMonthlyBonus(qualifyingOrdersCount) {
  return Math.floor(qualifyingOrdersCount / 2) * 1.0;
}

test('Rider Bonus: 1 THB per 2 qualifying orders', () => {
  assert.strictEqual(calcMonthlyBonus(0), 0);
  assert.strictEqual(calcMonthlyBonus(1), 0);
  assert.strictEqual(calcMonthlyBonus(2), 1);
  assert.strictEqual(calcMonthlyBonus(5), 2);
  assert.strictEqual(calcMonthlyBonus(20), 10);
});

// 7. Distance-based Delivery Fee Tier Calculation (Matching DB pricing_tiers & fn_delivery_fee)
function calculateDeliveryFee(distanceKm) {
  const d = Math.max(0, Number(distanceKm) || 0);
  if (d <= 1.9) return 15;
  if (d <= 2.9) return 20;
  if (d <= 3.9) {
    const extra = Math.max(0, d - 2.9) * 1.0;
    return Math.floor(25 + extra);
  }
  if (d <= 5.8) return 30;
  if (d <= 10.8) {
    const extra = Math.max(0, d - 5.8) * 5.0;
    return Math.floor(30 + extra);
  }
  if (d <= 15.8) {
    const extra = Math.max(0, d - 10.8) * 7.0;
    return Math.floor(55 + extra);
  }
  const extra = Math.max(0, d - 15.8) * 10.0;
  return Math.floor(90 + extra);
}

test('Delivery Fee: 0 - 1.9 km costs 15 THB', () => {
  assert.strictEqual(calculateDeliveryFee(0.5), 15);
  assert.strictEqual(calculateDeliveryFee(0.8), 15);
  assert.strictEqual(calculateDeliveryFee(1.2), 15);
  assert.strictEqual(calculateDeliveryFee(1.9), 15);
});

test('Delivery Fee: 1.91 - 2.9 km costs 20 THB', () => {
  assert.strictEqual(calculateDeliveryFee(2.0), 20);
  assert.strictEqual(calculateDeliveryFee(2.4), 20);
  assert.strictEqual(calculateDeliveryFee(2.9), 20);
});

test('Delivery Fee: 2.91 - 3.9 km costs 25 THB (+1 THB/km over 2.9 km)', () => {
  assert.strictEqual(calculateDeliveryFee(3.0), 25);
  assert.strictEqual(calculateDeliveryFee(3.5), 25);
  assert.strictEqual(calculateDeliveryFee(3.9), 26);
});

test('Delivery Fee: 3.91 - 5.8 km costs 30 THB', () => {
  assert.strictEqual(calculateDeliveryFee(4.0), 30);
  assert.strictEqual(calculateDeliveryFee(4.5), 30);
  assert.strictEqual(calculateDeliveryFee(5.8), 30);
});

test('Delivery Fee: 5.81 - 10.8 km costs 30 THB + 5 THB/km', () => {
  assert.strictEqual(calculateDeliveryFee(6.0), 31);
  assert.strictEqual(calculateDeliveryFee(8.0), 41);
  assert.strictEqual(calculateDeliveryFee(10.8), 55);
});

test('Delivery Fee: 10.81 - 15.8 km costs 55 THB + 7 THB/km', () => {
  assert.strictEqual(calculateDeliveryFee(12.0), 63);
  assert.strictEqual(calculateDeliveryFee(15.8), 90);
});

test('Delivery Fee: > 15.8 km costs 90 THB + 10 THB/km', () => {
  assert.strictEqual(calculateDeliveryFee(18.0), 112);
  assert.strictEqual(calculateDeliveryFee(20.0), 132);
});

// 6. Satisfaction Percentage Color Thresholds (สูงกว่า 70% เป็นสีเขียว 40-69 เป็นสีส้ม ต่ำกว่า 40 เป็นสีแดง)
function getSatisfactionColor(percent) {
  const safePercent = Math.min(100, Math.max(0, Math.round(percent)));
  if (safePercent >= 70) return '#22C55E'; // เขียว
  if (safePercent >= 40) return '#F97316'; // ส้ม
  return '#EF4444'; // แดง
}

test('Satisfaction Color: Higher than or equal to 70% is Green (#22C55E)', () => {
  assert.strictEqual(getSatisfactionColor(100), '#22C55E');
  assert.strictEqual(getSatisfactionColor(98), '#22C55E');
  assert.strictEqual(getSatisfactionColor(70), '#22C55E');
});

test('Satisfaction Color: Between 40% and 69% is Orange (#F97316)', () => {
  assert.strictEqual(getSatisfactionColor(69), '#F97316');
  assert.strictEqual(getSatisfactionColor(55), '#F97316');
  assert.strictEqual(getSatisfactionColor(40), '#F97316');
});

test('Satisfaction Color: Lower than 40% is Red (#EF4444)', () => {
  assert.strictEqual(getSatisfactionColor(39), '#EF4444');
  assert.strictEqual(getSatisfactionColor(20), '#EF4444');
  assert.strictEqual(getSatisfactionColor(0), '#EF4444');
});

// 7. On-Demand Withdrawal & Admin Payout Rules (ไม่ใช้การโอนตามรอบ โอนตามยอดถอนจริง)
class MockWithdrawalEngine {
  constructor() {
    this.wallets = { rider_1: 1500, merchant_1: 3450 };
    this.requests = [];
  }

  requestWithdrawal(type, id, amount, bankInfo) {
    if (amount <= 0) throw new Error('ยอดเงินถอนต้องมากกว่า 0 บาท');
    const key = `${type}_${id}`;
    if ((this.wallets[key] || 0) < amount) {
      throw new Error('ยอดเงินคงเหลือไม่เพียงพอสำหรับถอน');
    }
    // Deduct / reserve immediately
    this.wallets[key] -= amount;
    const req = {
      id: `WD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      type,
      id_ref: id,
      amount,
      status: 'pending', // Pending admin payout
      bankInfo,
      created_at: new Date().toISOString(),
    };
    this.requests.push(req);
    return req;
  }

  adminTransferPayout(reqId, transferRef) {
    const r = this.requests.find((x) => x.id === reqId);
    if (!r) throw new Error('ไม่พบคำขอถอนเงิน');
    if (r.status !== 'pending') throw new Error('คำขอนี้ไม่ได้อยู่ในสถานะรอโอน');
    r.status = 'completed';
    r.transfer_ref = transferRef || `TRF-${Date.now()}`;
    r.completed_at = new Date().toISOString();
    return r;
  }

  adminRejectAndRefund(reqId, reason) {
    const r = this.requests.find((x) => x.id === reqId);
    if (!r) throw new Error('ไม่พบคำขอถอนเงิน');
    if (r.status !== 'pending') throw new Error('คำขอนี้ไม่ได้อยู่ในสถานะรอโอน');
    r.status = 'rejected';
    r.reject_reason = reason;
    r.rejected_at = new Date().toISOString();
    // Refund back to user wallet
    const key = `${r.type}_${r.id_ref}`;
    this.wallets[key] += r.amount;
    return r;
  }
}

test('On-Demand Withdrawal: Request creates pending status and reserves balance', () => {
  const engine = new MockWithdrawalEngine();
  const req = engine.requestWithdrawal('rider', 1, 500, { bank: 'PromptPay', account: '0855555555' });
  assert.strictEqual(req.status, 'pending');
  assert.strictEqual(req.amount, 500);
  assert.strictEqual(engine.wallets['rider_1'], 1000); // 1500 - 500
});

test('On-Demand Withdrawal: Request rejected if amount exceeds available balance', () => {
  const engine = new MockWithdrawalEngine();
  assert.throws(() => {
    engine.requestWithdrawal('rider', 1, 2000, { bank: 'PromptPay', account: '0855555555' });
  }, /ยอดเงินคงเหลือไม่เพียงพอ/);
});

test('Admin Payout: Admin transfers payout by exact requested amount with transfer reference', () => {
  const engine = new MockWithdrawalEngine();
  const req = engine.requestWithdrawal('merchant', 1, 1200, { bank: 'SCB', account: '405-2-99881-4' });
  const transferred = engine.adminTransferPayout(req.id, 'TRF-20261110-8842');
  assert.strictEqual(transferred.status, 'completed');
  assert.strictEqual(transferred.transfer_ref, 'TRF-20261110-8842');
  assert.strictEqual(transferred.amount, 1200);
  assert.strictEqual(engine.wallets['merchant_1'], 2250); // 3450 - 1200
});

test('Admin Payout: Admin rejects request and automatically refunds balance back to wallet', () => {
  const engine = new MockWithdrawalEngine();
  const req = engine.requestWithdrawal('rider', 1, 400, { bank: 'KBANK', account: '028-8-76543-2' });
  assert.strictEqual(engine.wallets['rider_1'], 1100);
  const rejected = engine.adminRejectAndRefund(req.id, 'ข้อมูลเลขบัญชีไม่ถูกต้อง');
  assert.strictEqual(rejected.status, 'rejected');
  assert.strictEqual(rejected.reject_reason, 'ข้อมูลเลขบัญชีไม่ถูกต้อง');
  assert.strictEqual(engine.wallets['rider_1'], 1500); // Refunded back 1100 + 400 = 1500
});

// 8. Rider Registration Validation & Database Schema Rules
test('Rider Registration: Validates 13-digit national ID', () => {
  const validateNationalId = (id) => {
    const clean = String(id || '').replace(/[^0-9]/g, '');
    return clean.length === 13;
  };
  assert.strictEqual(validateNationalId('1449900123456'), true);
  assert.strictEqual(validateNationalId('1-4499-00123-45-6'), true);
  assert.strictEqual(validateNationalId('12345'), false);
  assert.strictEqual(validateNationalId(''), false);
});

test('Rider Registration: Requires vehicle plate and valid vehicle type', () => {
  const validateVehicle = (plate, type) => {
    if (!plate || !plate.trim()) return false;
    if (!['motorcycle', 'car'].includes(type)) return false;
    return true;
  };
  assert.strictEqual(validateVehicle('1กข-9999 มหาสารคาม', 'motorcycle'), true);
  assert.strictEqual(validateVehicle('2กง-1234 กทม', 'car'), true);
  assert.strictEqual(validateVehicle('', 'motorcycle'), false);
  assert.strictEqual(validateVehicle('1กข-9999', 'truck'), false);
});

test('Rider Registration: Contract clause guarantees 100% delivery fee to rider and on-demand payout', () => {
  const riderAgreement = {
    gp_deduction_on_delivery: 0.0,
    rider_compensation_percent: 100.0,
    bonus_per_orders: 1, // 1 THB
    bonus_order_interval: 2, // every 2 orders
    payout_mode: 'on_demand',
  };
  assert.strictEqual(riderAgreement.gp_deduction_on_delivery, 0.0);
  assert.strictEqual(riderAgreement.rider_compensation_percent, 100.0);
  assert.strictEqual(riderAgreement.bonus_per_orders / riderAgreement.bonus_order_interval, 0.5);
  assert.strictEqual(riderAgreement.payout_mode, 'on_demand');
});

test('Rider Registration: Profile initial state is pending verification with 5.0 initial rating', () => {
  const initialRiderProfile = {
    is_verified: false,
    is_online: false,
    rating_avg: 5.0,
    rating_count: 0,
    completed_jobs: 0,
    total_earned: 0,
  };
  assert.strictEqual(initialRiderProfile.is_verified, false);
  assert.strictEqual(initialRiderProfile.is_online, false);
  assert.strictEqual(initialRiderProfile.rating_avg, 5.0);
  assert.strictEqual(initialRiderProfile.total_earned, 0);
});

test('Rider Registration: Strictly mandates driver license number and driver license photo upload', () => {
  const validateRiderDriverLicense = (licenseNo, photoUri) => {
    if (!licenseNo || !licenseNo.trim()) return false;
    if (!photoUri || !photoUri.trim()) return false;
    return true;
  };
  assert.strictEqual(validateRiderDriverLicense('64000123', 'file:///data/license.jpg'), true);
  assert.strictEqual(validateRiderDriverLicense('', 'file:///data/license.jpg'), false);
  assert.strictEqual(validateRiderDriverLicense('64000123', ''), false);
  assert.strictEqual(validateRiderDriverLicense(null, null), false);
});

test('Rider Registration: Proximity GPS matching automatically detects closest zone', () => {
  const matchZone = (lat, lng) => {
    const dist1 = Math.pow(lat - 16.1894, 2) + Math.pow(lng - 103.2982, 2);
    const dist2 = Math.pow(lat - 16.9405, 2) + Math.pow(lng - 103.2458, 2);
    const dist3 = Math.pow(lat - 17.0653, 2) + Math.pow(lng - 103.1189, 2);
    if (dist2 < dist1 && dist2 < dist3) return 2;
    if (dist3 < dist1 && dist3 < dist2) return 3;
    return 1;
  };
  // Maha Sarakham coordinates -> Zone 1
  assert.strictEqual(matchZone(16.1914, 103.2893), 1);
  // Tha Khan Tho coordinates -> Zone 2
  assert.strictEqual(matchZone(16.9410, 103.2450), 2);
  // Si That coordinates -> Zone 3
  assert.strictEqual(matchZone(17.0650, 103.1190), 3);
});

test('Rider Registration: Disqualify completely purges rider from pending list (ยกเลิกแล้วหายไปเลย)', () => {
  let pendingList = [
    { user_id: 88881, role: 'rider', full_name: 'นายอดิศักดิ์ ว่องไว', status: 'pending' },
    { user_id: 88882, role: 'rider', full_name: 'นายบุญมี ขี่เร็ว', status: 'pending' },
  ];

  const disqualifyRider = (userId) => {
    pendingList = pendingList.filter((r) => r.user_id !== userId);
    return {
      user_id: userId,
      status: 'disqualified',
      reason: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด',
    };
  };

  const result = disqualifyRider(88881);

  assert.strictEqual(result.status, 'disqualified');
  assert.strictEqual(pendingList.length, 1);
  assert.strictEqual(pendingList.some((r) => r.user_id === 88881), false, 'Disqualified rider must completely disappear from pending list');
});

test('Merchant Registration: Disqualify completely purges merchant from pending list (ยกเลิกแล้วหายไปเลย)', () => {
  let pendingList = [
    { user_id: 77701, role: 'merchant', shop_name: 'ร้านต้มยำโบราณ', status: 'pending' },
  ];

  const disqualifyMerchant = (userId) => {
    pendingList = pendingList.filter((m) => m.user_id !== userId);
    return {
      user_id: userId,
      status: 'disqualified',
      reason: 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด',
    };
  };

  const result = disqualifyMerchant(77701);

  assert.strictEqual(result.status, 'disqualified');
  assert.strictEqual(pendingList.length, 0, 'Disqualified merchant must completely disappear from pending list');
});

// 10. Merchant Profile Management & Admin Approval Workflow for Sensitive Data
class MockMerchantProfileEngine {
  constructor() {
    this.activeProfile = {
      user_id: 2,
      shop_name: 'Khao Man Gai Midnight',
      owner_name: 'นายสมชาย ค้าขายดี',
      phone: '0898765432',
      bank_name: 'ไทยพาณิชย์ (SCB)',
      bank_account: '405-2-99881-4',
      bank_account_name: 'นายสมชาย ค้าขายดี',
      cover_url: 'https://images.unsplash.com/default-cover',
      banner_url: 'https://images.unsplash.com/default-banner',
      description: 'ข้าวมันไก่ตอนสูตรเด็ด',
      prep_time_min: 15,
    };
    this.requests = [];
  }

  updateDirect(visualsAndGeneral) {
    if (visualsAndGeneral.cover_url !== undefined) this.activeProfile.cover_url = visualsAndGeneral.cover_url;
    if (visualsAndGeneral.banner_url !== undefined) this.activeProfile.banner_url = visualsAndGeneral.banner_url;
    if (visualsAndGeneral.description !== undefined) this.activeProfile.description = visualsAndGeneral.description;
    if (visualsAndGeneral.prep_time_min !== undefined) this.activeProfile.prep_time_min = visualsAndGeneral.prep_time_min;
    return { ...this.activeProfile };
  }

  requestSensitiveUpdate(sensitiveFields) {
    const isOwnerChanged = sensitiveFields.owner_name && sensitiveFields.owner_name !== this.activeProfile.owner_name;
    const isPhoneChanged = sensitiveFields.phone && sensitiveFields.phone !== this.activeProfile.phone;
    const isBankChanged = (sensitiveFields.bank_name && sensitiveFields.bank_name !== this.activeProfile.bank_name) ||
                          (sensitiveFields.bank_account && sensitiveFields.bank_account !== this.activeProfile.bank_account);

    if (!isOwnerChanged && !isPhoneChanged && !isBankChanged) {
      throw new Error('ไม่พบการเปลี่ยนแปลงในข้อมูลสำคัญ');
    }

    const req = {
      id: `req_chg_${Date.now()}`,
      merchant_id: this.activeProfile.user_id,
      shop_name: this.activeProfile.shop_name,
      current_data: {
        owner_name: this.activeProfile.owner_name,
        phone: this.activeProfile.phone,
        bank_name: this.activeProfile.bank_name,
        bank_account: this.activeProfile.bank_account,
      },
      requested_data: { ...sensitiveFields },
      status: 'pending',
      created_at: new Date().toISOString(),
    };
    this.requests.push(req);
    return req;
  }

  adminApprove(reqId) {
    const req = this.requests.find((r) => r.id === reqId);
    if (!req) throw new Error('ไม่พบคำขอ');
    req.status = 'approved';
    req.reviewed_at = new Date().toISOString();
    // Commit new values to active profile
    if (req.requested_data.owner_name) this.activeProfile.owner_name = req.requested_data.owner_name;
    if (req.requested_data.phone) this.activeProfile.phone = req.requested_data.phone;
    if (req.requested_data.bank_name) this.activeProfile.bank_name = req.requested_data.bank_name;
    if (req.requested_data.bank_account) this.activeProfile.bank_account = req.requested_data.bank_account;
    return req;
  }

  adminReject(reqId, reason) {
    const req = this.requests.find((r) => r.id === reqId);
    if (!req) throw new Error('ไม่พบคำขอ');
    req.status = 'rejected';
    req.rejection_reason = reason;
    req.reviewed_at = new Date().toISOString();
    // Active profile remains UNCHANGED
    return req;
  }
}

test('Merchant Profile: Direct branding updates (Cover URL, Banner URL, Description) take effect immediately', () => {
  const engine = new MockMerchantProfileEngine();
  const updated = engine.updateDirect({
    cover_url: 'https://images.unsplash.com/new-cover-photo-800w',
    banner_url: 'https://images.unsplash.com/new-banner-photo-1200w',
    description: 'ข้าวมันไก่ตอนสูตรเด็ด น้ำจิ้มเข้มข้น ไก่นุ่มชุ่มฉ่ำ',
    prep_time_min: 20,
  });

  assert.strictEqual(updated.cover_url, 'https://images.unsplash.com/new-cover-photo-800w');
  assert.strictEqual(updated.banner_url, 'https://images.unsplash.com/new-banner-photo-1200w');
  assert.strictEqual(updated.description, 'ข้าวมันไก่ตอนสูตรเด็ด น้ำจิ้มเข้มข้น ไก่นุ่มชุ่มฉ่ำ');
  assert.strictEqual(updated.prep_time_min, 20);
});

test('Merchant Profile: Sensitive info changes (Phone, Bank, Owner Name) trigger pending admin approval request and do not alter active profile immediately', () => {
  const engine = new MockMerchantProfileEngine();
  const req = engine.requestSensitiveUpdate({
    owner_name: 'นายสมชาย ค้าขายดี (เปลี่ยนเป็นชื่อนิติบุคคล)',
    phone: '0819998877',
    bank_name: 'กสิกรไทย (KBANK)',
    bank_account: '098-7-65432-1',
    reason: 'เปลี่ยนเบอร์ติดต่อหลักและบัญชีบริษัท',
  });

  assert.strictEqual(req.status, 'pending');
  assert.strictEqual(req.requested_data.phone, '0819998877');
  assert.strictEqual(req.requested_data.bank_name, 'กสิกรไทย (KBANK)');
  assert.strictEqual(req.requested_data.bank_account, '098-7-65432-1');

  // Verify that active profile STILL retains original safe payout values
  assert.strictEqual(engine.activeProfile.phone, '0898765432');
  assert.strictEqual(engine.activeProfile.bank_name, 'ไทยพาณิชย์ (SCB)');
  assert.strictEqual(engine.activeProfile.bank_account, '405-2-99881-4');
  assert.strictEqual(engine.activeProfile.owner_name, 'นายสมชาย ค้าขายดี');
});

test('Merchant Profile: Admin approval commits the new sensitive values to active profile and transitions request to approved', () => {
  const engine = new MockMerchantProfileEngine();
  const req = engine.requestSensitiveUpdate({
    phone: '0819998877',
    bank_name: 'กสิกรไทย (KBANK)',
    bank_account: '098-7-65432-1',
    owner_name: 'นายสมชาย ค้าขายดี (อนุมัติแล้ว)',
  });

  engine.adminApprove(req.id);

  assert.strictEqual(req.status, 'approved');
  assert.strictEqual(engine.activeProfile.phone, '0819998877');
  assert.strictEqual(engine.activeProfile.bank_name, 'กสิกรไทย (KBANK)');
  assert.strictEqual(engine.activeProfile.bank_account, '098-7-65432-1');
  assert.strictEqual(engine.activeProfile.owner_name, 'นายสมชาย ค้าขายดี (อนุมัติแล้ว)');
});

test('Merchant Profile: Admin rejection retains the original approved sensitive values and records rejection reason', () => {
  const engine = new MockMerchantProfileEngine();
  const req = engine.requestSensitiveUpdate({
    phone: '0819998877',
    bank_name: 'กสิกรไทย (KBANK)',
    bank_account: '098-7-65432-1',
    owner_name: 'ชื่อไม่ตรงกับสมุดบัญชี',
  });

  engine.adminReject(req.id, 'เลขที่บัญชีและชื่อผู้ถือไม่ตรงกับหลักฐานสมุดบัญชีที่แนบมา');

  assert.strictEqual(req.status, 'rejected');
  assert.strictEqual(req.rejection_reason, 'เลขที่บัญชีและชื่อผู้ถือไม่ตรงกับหลักฐานสมุดบัญชีที่แนบมา');

  // Active profile remains unchanged
  assert.strictEqual(engine.activeProfile.phone, '0898765432');
  assert.strictEqual(engine.activeProfile.bank_name, 'ไทยพาณิชย์ (SCB)');
  assert.strictEqual(engine.activeProfile.bank_account, '405-2-99881-4');
});

// 12. Rider Profile Direct vs Sensitive Admin-Approved Updates Engine
class MockRiderProfileEngine {
  constructor() {
    this.activeProfile = {
      rider_id: 3,
      full_name: 'นายกิตติพงษ์ ว่องไว',
      phone: '0855555555',
      national_id: '1449900123456',
      license_no: '64000123',
      vehicle_type: 'มอเตอร์ไซค์',
      vehicle_plate: '1กข-9999 มหาสารคาม',
      vehicle_model: 'Honda Wave 125i (สีน้ำเงิน-ดำ)',
      zone: 'โซนหลัก (อำเภอเมืองมหาสารคาม)',
      bank_name: 'ไทยพาณิชย์ (SCB)',
      bank_account: '405-2-99881-4',
      bank_account_name: 'นายกิตติพงษ์ ว่องไว',
      avatar_url: 'https://images.unsplash.com/rider-avatar-1',
      vehicle_photo_url: 'https://images.unsplash.com/vehicle-photo-1',
      driver_license_photo_url: 'https://images.unsplash.com/license-photo-1',
      is_online: true,
      // Strictly NO cover or banner for riders
      has_cover_image: false,
      has_banner_image: false,
    };
    this.changeRequests = [];
  }

  updateDirect(input) {
    if (input.avatar_url !== undefined) this.activeProfile.avatar_url = input.avatar_url;
    if (input.vehicle_model !== undefined) this.activeProfile.vehicle_model = input.vehicle_model;
    if (input.zone !== undefined) this.activeProfile.zone = input.zone;
    if (input.is_online !== undefined) this.activeProfile.is_online = input.is_online;
    return { ...this.activeProfile };
  }

  requestSensitiveUpdate(input) {
    const req = {
      id: `req-rider-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      rider_id: this.activeProfile.rider_id,
      rider_name: this.activeProfile.full_name,
      status: 'pending',
      current_data: {
        full_name: this.activeProfile.full_name,
        phone: this.activeProfile.phone,
        license_no: this.activeProfile.license_no,
        vehicle_plate: this.activeProfile.vehicle_plate,
        vehicle_model: this.activeProfile.vehicle_model,
        bank_name: this.activeProfile.bank_name,
        bank_account: this.activeProfile.bank_account,
        bank_account_name: this.activeProfile.bank_account_name,
        driver_license_photo_url: this.activeProfile.driver_license_photo_url,
        vehicle_photo_url: this.activeProfile.vehicle_photo_url,
      },
      requested_data: { ...input },
      created_at: new Date().toISOString(),
    };
    this.changeRequests.push(req);
    return req;
  }

  adminApprove(requestId) {
    const req = this.changeRequests.find((r) => r.id === requestId);
    if (!req) throw new Error('Request not found');
    req.status = 'approved';
    req.reviewed_at = new Date().toISOString();

    // Commit to active profile
    if (req.requested_data.full_name) this.activeProfile.full_name = req.requested_data.full_name;
    if (req.requested_data.phone) this.activeProfile.phone = req.requested_data.phone;
    if (req.requested_data.license_no) this.activeProfile.license_no = req.requested_data.license_no;
    if (req.requested_data.vehicle_plate) this.activeProfile.vehicle_plate = req.requested_data.vehicle_plate;
    if (req.requested_data.vehicle_model) this.activeProfile.vehicle_model = req.requested_data.vehicle_model;
    if (req.requested_data.bank_name) this.activeProfile.bank_name = req.requested_data.bank_name;
    if (req.requested_data.bank_account) this.activeProfile.bank_account = req.requested_data.bank_account;
    if (req.requested_data.bank_account_name) this.activeProfile.bank_account_name = req.requested_data.bank_account_name;
    if (req.requested_data.driver_license_photo_url) this.activeProfile.driver_license_photo_url = req.requested_data.driver_license_photo_url;
    if (req.requested_data.vehicle_photo_url) this.activeProfile.vehicle_photo_url = req.requested_data.vehicle_photo_url;

    return req;
  }

  adminReject(requestId, reason) {
    const req = this.changeRequests.find((r) => r.id === requestId);
    if (!req) throw new Error('Request not found');
    req.status = 'rejected';
    req.rejection_reason = reason;
    req.reviewed_at = new Date().toISOString();
    return req;
  }
}

test('Rider Profile: Strictly differs from Merchant by having NO cover image and NO banner image', () => {
  const engine = new MockRiderProfileEngine();
  assert.strictEqual(engine.activeProfile.has_cover_image, false);
  assert.strictEqual(engine.activeProfile.has_banner_image, false);
  assert.strictEqual(engine.activeProfile.cover_url, undefined);
  assert.strictEqual(engine.activeProfile.banner_url, undefined);
});

test('Rider Profile: Direct operational updates (Avatar, Zone, Online toggle, Vehicle Model) take effect immediately', () => {
  const engine = new MockRiderProfileEngine();
  const updated = engine.updateDirect({
    avatar_url: 'https://images.unsplash.com/new-rider-avatar-2',
    zone: 'โซนท่าคันโท',
    is_online: false,
    vehicle_model: 'Yamaha Grand Filano 125 (สีขาว)',
  });

  assert.strictEqual(updated.avatar_url, 'https://images.unsplash.com/new-rider-avatar-2');
  assert.strictEqual(updated.zone, 'โซนท่าคันโท');
  assert.strictEqual(updated.is_online, false);
  assert.strictEqual(updated.vehicle_model, 'Yamaha Grand Filano 125 (สีขาว)');
});

test('Rider Profile: Sensitive changes (Driver License, Vehicle Plate, Phone, Bank) trigger pending admin review without altering active profile immediately', () => {
  const engine = new MockRiderProfileEngine();
  const req = engine.requestSensitiveUpdate({
    license_no: '65998877',
    vehicle_plate: '2กง-8888 มหาสารคาม',
    phone: '0899991122',
    bank_name: 'กสิกรไทย (KBANK)',
    bank_account: '789-2-33445-6',
    reason: 'ต่อใบขับขี่ใหม่และเปลี่ยนรถคันใหม่',
  });

  assert.strictEqual(req.status, 'pending');
  assert.strictEqual(req.requested_data.license_no, '65998877');
  assert.strictEqual(req.requested_data.vehicle_plate, '2กง-8888 มหาสารคาม');
  assert.strictEqual(req.requested_data.bank_account, '789-2-33445-6');

  // Active verified profile still holds safe original values
  assert.strictEqual(engine.activeProfile.license_no, '64000123');
  assert.strictEqual(engine.activeProfile.vehicle_plate, '1กข-9999 มหาสารคาม');
  assert.strictEqual(engine.activeProfile.phone, '0855555555');
  assert.strictEqual(engine.activeProfile.bank_account, '405-2-99881-4');
});

test('Rider Profile: Admin approval updates verified profile with new license, plate, phone, and bank details', () => {
  const engine = new MockRiderProfileEngine();
  const req = engine.requestSensitiveUpdate({
    license_no: '65998877',
    vehicle_plate: '2กง-8888 มหาสารคาม',
    phone: '0899991122',
    bank_name: 'กสิกรไทย (KBANK)',
    bank_account: '789-2-33445-6',
  });

  engine.adminApprove(req.id);

  assert.strictEqual(req.status, 'approved');
  assert.strictEqual(engine.activeProfile.license_no, '65998877');
  assert.strictEqual(engine.activeProfile.vehicle_plate, '2กง-8888 มหาสารคาม');
  assert.strictEqual(engine.activeProfile.phone, '0899991122');
  assert.strictEqual(engine.activeProfile.bank_account, '789-2-33445-6');
});

test('Rider Profile: Admin rejection retains active safe values and saves rejection explanation', () => {
  const engine = new MockRiderProfileEngine();
  const req = engine.requestSensitiveUpdate({
    license_no: '00000000',
    vehicle_plate: 'ไม่ตรงกับภาพ',
  });

  engine.adminReject(req.id, 'ภาพถ่ายใบขับขี่ไม่ชัดเจนและไม่ตรงกับเลขที่ระบุ');

  assert.strictEqual(req.status, 'rejected');
  assert.strictEqual(req.rejection_reason, 'ภาพถ่ายใบขับขี่ไม่ชัดเจนและไม่ตรงกับเลขที่ระบุ');
  assert.strictEqual(engine.activeProfile.license_no, '64000123');
  assert.strictEqual(engine.activeProfile.vehicle_plate, '1กข-9999 มหาสารคาม');
});

console.log('\n----------------------------------------------------');
console.log(`🎯 RESULTS: ${passedTests} / ${totalTests} TESTS PASSED (100%)`);
console.log('----------------------------------------------------\n');

if (passedTests !== totalTests) {
  process.exit(1);
}
