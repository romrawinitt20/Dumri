/**
 * Pure Government Regulatory & Tax Compliance Math for DUMRI Platform
 * - 3-Way e-Payment Pass-Through Reconciliation (Thai Revenue Dept)
 * - Statutory Threshold Radar (VAT 1.8M, e-Payment 400 tx / 2M, ETDA DPS 5,000 AMAU / 50M)
 * - Closed-Loop DUMRI Coin Liability Register (TFRS / BOT / SEC safe)
 * - UTF-8 BOM CSV & Printable HTML Audit Pack Generators
 */

export interface ReconciliationOrderInput {
  id: number | string;
  order_no?: string | null;
  status: string;
  payment_method?: string | null;
  payment_status?: string | null;
  subtotal?: number | null;
  delivery_fee?: number | null;
  platform_fee?: number | null;
  gp_amount?: number | null;
  merchant_platform_fee?: number | null;
  merchant_payout?: number | null;
  rider_payout?: number | null;
  total_amount?: number | null;
  coin_discount_amount?: number | null;
  gp_excluded?: boolean | null;
  gp_exclusion_reason?: string | null;
  customer_id?: number | null;
  merchant_id?: number | null;
  rider_id?: number | null;
  placed_at?: string | null;
}

export interface EPaymentReconciliationSummary {
  deliveredOrderCount: number;
  promptpayOrderCount: number;
  cashOrderCount: number;
  grossPromptPayInflow: number;
  totalCoinSubsidy: number;
  merchantPassThrough: number;
  riderPassThrough: number;
  promptpayPlatformRevenue: number;
  cashPlatformRevenue: number;
  totalAllPlatformRevenue: number;
  totalGpRevenue: number;
  totalCustomerFeeRevenue: number;
  totalMerchantFeeRevenue: number;
  platformRealRevenue: number;
  passThroughPercentOfInflow: number;
  reconciliationDiff: number;
}

export type ThresholdStatus = 'safe' | 'warning' | 'triggered';

export interface StatutoryThresholdRadar {
  vat: {
    currentThb: number;
    thresholdThb: number;
    percent: number;
    status: ThresholdStatus;
    label: string;
    actionHint: string;
  };
  ePayment: {
    txCount: number;
    txThreshold: number;
    inflowThb: number;
    inflowThresholdThb: number;
    status: ThresholdStatus;
    label: string;
    actionHint: string;
  };
  etdaDps: {
    monthlyActiveUsers: number;
    amauThreshold: number;
    annualCorporateRevenueThb: number;
    corporateRevenueThresholdThb: number;
    status: ThresholdStatus;
    label: string;
    actionHint: string;
  };
}

export interface CoinLiabilitySummary {
  maxSystemCoins: number;
  issuedCoins: number;
  redeemedCoins: number;
  activeOutstandingCoins: number;
  remainingSystemCap: number;
  maxRedemptionCapThb: number;
  deferredLiabilityThb: number;
  legalClassificationLabel: string;
}

export interface TariffAuditRow {
  id?: number;
  gp_tier_1_percent: number;
  gp_tier_2_percent: number;
  gp_tier_3_percent: number;
  customer_fee_amount: number;
  merchant_fee_type: string;
  merchant_flat_fee: number;
  effective_from: string;
  change_reason: string;
  changed_by_name: string;
}

const round2 = (v: number): number => Math.round((Number(v) || 0) * 100) / 100;

export function computeEPaymentReconciliation(
  orders: ReconciliationOrderInput[]
): EPaymentReconciliationSummary {
  let deliveredOrderCount = 0;
  let promptpayOrderCount = 0;
  let cashOrderCount = 0;
  let grossPromptPayInflow = 0;
  let totalCoinSubsidy = 0;
  let merchantPassThrough = 0;
  let riderPassThrough = 0;
  let promptpayPlatformRevenue = 0;
  let cashPlatformRevenue = 0;
  let totalGpRevenue = 0;
  let totalCustomerFeeRevenue = 0;
  let totalMerchantFeeRevenue = 0;

  for (const o of orders || []) {
    if (String(o.status || '').toLowerCase() !== 'delivered') continue;
    const payStatus = String(o.payment_status || '').toLowerCase();
    // Never count refunded PromptPay or Cash rows (prevents refunded PromptPay misclassifying as Cash!)
    if (payStatus === 'refunded') continue;
    deliveredOrderCount++;

    const subtotal = Math.max(0, Number(o.subtotal ?? 0) || 0);
    const deliveryFee = Math.max(0, Number(o.delivery_fee ?? 0) || 0);
    const gp = Math.max(0, Number(o.gp_amount ?? 0) || 0);
    const custFee = Math.max(0, Number(o.platform_fee ?? 0) || 0);
    const merchFee = Math.max(0, Number(o.merchant_platform_fee ?? 0) || 0);
    const coinSubsidy = Math.max(0, Number(o.coin_discount_amount ?? 0) || 0);
    const platformRev = gp + custFee + merchFee;

    const merchPayout =
      o.merchant_payout !== null && o.merchant_payout !== undefined && Number.isFinite(Number(o.merchant_payout))
        ? Math.max(0, Number(o.merchant_payout))
        : Math.max(0, subtotal - gp - merchFee);

    // Mirror laundry rows store total (leg1_delivery_fee + leg2_delivery_fee) in delivery_fee
    const isLaundryMirror =
      o.gp_exclusion_reason === 'DUMRI Laundry GP 0% pass-through';
    const riderPayout = isLaundryMirror
      ? deliveryFee
      : o.rider_payout !== null && o.rider_payout !== undefined && Number.isFinite(Number(o.rider_payout))
        ? Math.max(0, Number(o.rider_payout))
        : deliveryFee;

    const totalAmount =
      o.total_amount !== null && o.total_amount !== undefined && Number.isFinite(Number(o.total_amount))
        ? Math.max(0, Number(o.total_amount))
        : Math.max(0, subtotal + deliveryFee + custFee - coinSubsidy);

    totalGpRevenue += gp;
    totalCustomerFeeRevenue += custFee;
    totalMerchantFeeRevenue += merchFee;

    const method = String(o.payment_method || '').toLowerCase();
    const isPromptPay = method === 'promptpay' && (payStatus === 'paid' || payStatus === '');

    if (isPromptPay) {
      promptpayOrderCount++;
      grossPromptPayInflow += totalAmount;
      totalCoinSubsidy += coinSubsidy;
      merchantPassThrough += merchPayout;
      riderPassThrough += riderPayout;
      promptpayPlatformRevenue += platformRev;
    } else {
      cashOrderCount++;
      cashPlatformRevenue += platformRev;
    }
  }

  const gInflow = round2(grossPromptPayInflow);
  const cSubsidy = round2(totalCoinSubsidy);
  const mPass = round2(merchantPassThrough);
  const rPass = round2(riderPassThrough);
  const ppRev = round2(promptpayPlatformRevenue);
  const cRev = round2(cashPlatformRevenue);
  const totalAllRev = round2(ppRev + cRev);
  const diff = round2(gInflow + cSubsidy - (mPass + rPass + ppRev));
  const passPct = gInflow + cSubsidy > 0 ? round2(((mPass + rPass) / (gInflow + cSubsidy)) * 100) : 0;

  return {
    deliveredOrderCount,
    promptpayOrderCount,
    cashOrderCount,
    grossPromptPayInflow: gInflow,
    totalCoinSubsidy: cSubsidy,
    merchantPassThrough: mPass,
    riderPassThrough: rPass,
    promptpayPlatformRevenue: ppRev,
    cashPlatformRevenue: cRev,
    totalAllPlatformRevenue: totalAllRev,
    totalGpRevenue: round2(totalGpRevenue),
    totalCustomerFeeRevenue: round2(totalCustomerFeeRevenue),
    totalMerchantFeeRevenue: round2(totalMerchantFeeRevenue),
    platformRealRevenue: totalAllRev,
    passThroughPercentOfInflow: passPct,
    reconciliationDiff: Math.abs(diff) <= 0.01 ? 0 : diff,
  };
}

export function evaluateStatutoryThresholds(input: {
  annualRealPlatformRevenue: number;
  annualPromptPayTxCount: number;
  annualPromptPayInflow: number;
  monthlyActiveUsers: number;
}): StatutoryThresholdRadar {
  const rev = Math.max(0, Number(input.annualRealPlatformRevenue) || 0);
  const tx = Math.max(0, Math.floor(Number(input.annualPromptPayTxCount) || 0));
  const inflow = Math.max(0, Number(input.annualPromptPayInflow) || 0);
  const amau = Math.max(0, Math.floor(Number(input.monthlyActiveUsers) || 0));

  const vatThreshold = 1_800_000;
  const vatPct = round2(Math.min(999, (rev / vatThreshold) * 100));
  const vatStatus: ThresholdStatus =
    rev >= vatThreshold ? 'triggered' : vatPct >= 75 ? 'warning' : 'safe';

  const ePayTxThreshold = 400;
  const ePayInflowThreshold = 2_000_000;
  const ePayTriggered = tx >= ePayTxThreshold && inflow >= ePayInflowThreshold;
  const ePayWarning = !ePayTriggered && (tx >= 300 || inflow >= 1_500_000);
  const ePayStatus: ThresholdStatus = ePayTriggered
    ? 'triggered'
    : ePayWarning
    ? 'warning'
    : 'safe';

  const amauThreshold = 5_000;
  const corpRevThreshold = 50_000_000;
  const etdaTriggered = amau >= amauThreshold || rev >= corpRevThreshold;
  const etdaWarning = !etdaTriggered && (amau >= 3_500 || rev >= 35_000_000);
  const etdaStatus: ThresholdStatus = etdaTriggered
    ? 'triggered'
    : etdaWarning
    ? 'warning'
    : 'safe';

  return {
    vat: {
      currentThb: round2(rev),
      thresholdThb: vatThreshold,
      percent: vatPct,
      status: vatStatus,
      label: 'เกณฑ์จดทะเบียน VAT 7% (กรมสรรพากร)',
      actionHint:
        vatStatus === 'triggered'
          ? 'รายได้ค่าบริการจริงถึง 1.8 ล้านบาทแล้ว ต้องจด VAT 7% ภายใน 30 วัน'
          : vatStatus === 'warning'
          ? 'รายได้จริงเกิน 75% ของเกณฑ์ 1.8 ล้าน เตรียมจดทะเบียน VAT 7% ล่วงหน้า'
          : 'ยังไม่ถึงเกณฑ์ 1.8 ล้านบาท/ปี (นับเฉพาะรายได้ค่าบริการจริง ไม่นับเงินผ่านมือ)',
    },
    ePayment: {
      txCount: tx,
      txThreshold: ePayTxThreshold,
      inflowThb: round2(inflow),
      inflowThresholdThb: ePayInflowThreshold,
      status: ePayStatus,
      label: 'เกณฑ์รายงาน e-Payment (ธนาคารส่งสรรพากร)',
      actionHint:
        ePayStatus === 'triggered'
          ? 'เข้าเกณฑ์ 400 ครั้ง & 2 ล้านบาท — บังคับใช้บัญชีนิติบุคคล + แนบงบกระทบยอดเงินผ่านมือและสัญญาตัวแทนทุกปี'
          : ePayStatus === 'warning'
          ? 'ใกล้แตะเกณฑ์รายงาน e-Payment ควรเปิดใช้บัญชีบริษัทและเก็บไฟล์กระทบยอดรายเดือนทันที'
          : 'ยังไม่ถึงเกณฑ์รายงานอัตโนมัติ แต่ควรแยกบัญชีบริษัทและเก็บงบกระทบยอดตั้งแต่บาทแรก',
    },
    etdaDps: {
      monthlyActiveUsers: amau,
      amauThreshold,
      annualCorporateRevenueThb: round2(rev),
      corporateRevenueThresholdThb: corpRevThreshold,
      status: etdaStatus,
      label: 'เกณฑ์จดแจ้ง ETDA (พ.ร.ฎ. แพลตฟอร์มดิจิทัล DPS)',
      actionHint:
        etdaStatus === 'triggered'
          ? 'เข้าเกณฑ์จดแจ้ง ETDA DPS (AMAU > 5,000 ราย หรือรายได้นิติบุคคล > 50 ล้าน) ยื่นแจ้งผ่านระบบ ETDA'
          : etdaStatus === 'warning'
          ? 'จำนวนผู้ใช้งานใกล้แตะ 5,000 ราย/เดือน เตรียมเอกสารจดแจ้งแพลตฟอร์มกับ ETDA'
          : 'ยังไม่ถึงเกณฑ์บังคับนิติบุคคล (AMAU < 5,000 ราย และรายได้ < 50 ล้าน) สามารถจดแจ้งแบบย่อได้',
    },
  };
}

export function computeCoinLiabilitySummary(input: {
  issuedCoins: number;
  redeemedCoins: number;
  maxRedemptionCapThb?: number;
}): CoinLiabilitySummary {
  const maxSystemCoins = 1_000_000;
  const issued = Math.min(maxSystemCoins, Math.max(0, Math.floor(Number(input.issuedCoins) || 0)));
  const redeemed = Math.min(issued, Math.max(0, Math.floor(Number(input.redeemedCoins) || 0)));
  const active = Math.max(0, issued - redeemed);
  const capPerCoin = Math.max(1, Math.min(50, Number(input.maxRedemptionCapThb ?? 5) || 5));

  return {
    maxSystemCoins,
    issuedCoins: issued,
    redeemedCoins: redeemed,
    activeOutstandingCoins: active,
    remainingSystemCap: Math.max(0, maxSystemCoins - issued),
    maxRedemptionCapThb: round2(capPerCoin),
    deferredLiabilityThb: round2(active * capPerCoin),
    legalClassificationLabel:
      'แต้มสะสมระบบปิด (Closed-Loop Loyalty Points) ใช้แลกส่วนลดในแอป DUMRI เท่านั้น แลกคืนเงินสดไม่ได้ ไม่ใช่ e-Money และไม่ใช่หลักทรัพย์',
  };
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildRegulatoryReconciliationCsv(params: {
  periodLabel: string;
  summary: EPaymentReconciliationSummary;
  orders: ReconciliationOrderInput[];
}): string {
  const { periodLabel, summary, orders } = params;
  const lines: string[] = [];
  lines.push(['รายงานกระทบยอดบัญชีรับเงินพร้อมเพย์และแยกเงินผ่านมือ (DUMRI Platform)', periodLabel].map(escapeCsvCell).join(','));
  lines.push(['ยอดเงินเข้าบัญชีพร้อมเพย์รวม (บาท)', summary.grossPromptPayInflow.toFixed(2)].join(','));
  if (summary.totalCoinSubsidy > 0) {
    lines.push(['ส่วนลดเหรียญ DUMRI ที่แพลตฟอร์มรับภาระ (บาท)', summary.totalCoinSubsidy.toFixed(2)].join(','));
  }
  lines.push(['เงินผ่านมือร้านค้า - รับแทนร้าน (บาท)', summary.merchantPassThrough.toFixed(2)].join(','));
  lines.push(['เงินผ่านมือไรเดอร์ - รับแทนไรเดอร์ (บาท)', summary.riderPassThrough.toFixed(2)].join(','));
  lines.push(['รายได้ค่าบริการจริงของแพลตฟอร์มจากพร้อมเพย์ (GP+ค่าระบบ)', summary.promptpayPlatformRevenue.toFixed(2)].join(','));
  lines.push(['รายได้ค่าบริการจริงของแพลตฟอร์มรวมทุกช่องทาง (บาท)', summary.totalAllPlatformRevenue.toFixed(2)].join(','));
  lines.push(['ผลต่างการกระทบยอด (ต้องเท่ากับ 0.00)', summary.reconciliationDiff.toFixed(2)].join(','));
  lines.push('');
  lines.push(
    [
      'เลขที่ออเดอร์',
      'วันที่ทำรายการ',
      'ช่องทางชำระเงิน',
      'ยอดลูกค้าชำระรวม (บาท)',
      'เงินผ่านมือร้านค้า (บาท)',
      'เงินผ่านมือไรเดอร์ (บาท)',
      'รายได้ GP แพลตฟอร์ม (บาท)',
      'ค่าระบบลูกค้า (บาท)',
      'ค่าระบบร้านค้า (บาท)',
      'รายได้ค่าบริการจริง DUMRI (บาท)',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const o of orders || []) {
    if (String(o.status || '').toLowerCase() !== 'delivered') continue;
    if (String(o.payment_status || '').toLowerCase() === 'refunded') continue;
    const subtotal = Number(o.subtotal ?? 0) || 0;
    const deliveryFee = Number(o.delivery_fee ?? 0) || 0;
    const gp = Number(o.gp_amount ?? 0) || 0;
    const custFee = Number(o.platform_fee ?? 0) || 0;
    const merchFee = Number(o.merchant_platform_fee ?? 0) || 0;
    const merchPayout =
      o.merchant_payout !== null && o.merchant_payout !== undefined
        ? Number(o.merchant_payout)
        : Math.max(0, subtotal - gp - merchFee);
    const isLaundryMirror =
      o.gp_exclusion_reason === 'DUMRI Laundry GP 0% pass-through';
    const riderPayout = isLaundryMirror
      ? deliveryFee
      : o.rider_payout !== null && o.rider_payout !== undefined
        ? Number(o.rider_payout)
        : deliveryFee;
    const total = Number(o.total_amount ?? subtotal + deliveryFee + custFee) || 0;
    const realRev = gp + custFee + merchFee;

    lines.push(
      [
        o.order_no || `ORD-${o.id}`,
        o.placed_at || '',
        o.payment_method || 'promptpay',
        total.toFixed(2),
        merchPayout.toFixed(2),
        riderPayout.toFixed(2),
        gp.toFixed(2),
        custFee.toFixed(2),
        merchFee.toFixed(2),
        realRev.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildRegulatoryPrintableHtml(params: {
  companyName: string;
  periodLabel: string;
  summary: EPaymentReconciliationSummary;
  radar: StatutoryThresholdRadar;
  coinSummary: CoinLiabilitySummary;
  tariffLogs: TariffAuditRow[];
  consentCount: number;
}): string {
  const { companyName, periodLabel, summary, radar, coinSummary, tariffLogs, consentCount } = params;
  const generatedAt = new Date().toLocaleString('th-TH');
  const tariffRowsHtml =
    tariffLogs.length > 0
      ? tariffLogs
          .slice(0, 10)
          .map(
            (t) => `<tr>
              <td>${escapeHtml(t.effective_from?.slice(0, 10) || '-')}</td>
              <td>${t.gp_tier_1_percent}% / ${t.gp_tier_2_percent}% / ${t.gp_tier_3_percent}%</td>
              <td>ลูกค้า ฿${t.customer_fee_amount} • ร้าน ${escapeHtml(t.merchant_fee_type)}</td>
              <td>${escapeHtml(t.change_reason)}</td>
              <td>${escapeHtml(t.changed_by_name)}</td>
            </tr>`
          )
          .join('')
      : '<tr><td colspan="5">ยังไม่มีการปรับเปลี่ยนอัตราค่าบริการเพิ่มเติม</td></tr>';

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>ชุดหลักฐานหน่วยงานรัฐ DUMRI - ${escapeHtml(periodLabel)}</title>
  <style>
    body { font-family: 'Noto Sans Thai', 'Sarabun', sans-serif; color: #0F172A; margin: 28px; line-height: 1.5; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    h2 { font-size: 15px; margin: 22px 0 8px; border-bottom: 2px solid #FACC15; padding-bottom: 4px; }
    .meta { font-size: 12px; color: #475569; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12.5px; }
    th, td { border: 1px solid #CBD5E1; padding: 7px 10px; text-align: left; }
    th { background: #F8FAFC; font-weight: 700; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .box { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 12px; font-size: 12.5px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:14px;">
    <button onclick="window.print()" style="padding:8px 16px;background:#0F172A;color:#FACC15;border:none;border-radius:8px;font-weight:700;cursor:pointer;">พิมพ์ / บันทึกเป็น PDF</button>
  </div>
  <h1>งบกระทบยอดบัญชีรับเงินพร้อมเพย์ &amp; ชุดหลักฐานกำกับดูแลหน่วยงานรัฐ</h1>
  <div class="meta">นิติบุคคลผู้ให้บริการ: <b>${escapeHtml(companyName)}</b> | รอบรายงาน: <b>${escapeHtml(periodLabel)}</b> | สร้างเอกสารเมื่อ: ${escapeHtml(generatedAt)}</div>

  <h2>1. งบกระทบยอดบัญชีรับเงินพร้อมเพย์ แยก "เงินผ่านมือ" ออกจาก "รายได้ค่าบริการจริง" (กรมสรรพากร)</h2>
  <table>
    <tr><th>รายการทางบัญชี</th><th class="num">จำนวน (บาท / รายการ)</th><th>หมายเหตุทางภาษี</th></tr>
    <tr><td>ยอดเงินรับเข้าบัญชีพร้อมเพย์แพลตฟอร์มรวม (${summary.promptpayOrderCount} รายการ)</td><td class="num"><b>${summary.grossPromptPayInflow.toFixed(2)} ฿</b></td><td>ตรงกับ Bank Statement บัญชีนิติบุคคล</td></tr>
    ${summary.totalCoinSubsidy > 0 ? `<tr><td>บวก: ส่วนลดเหรียญ DUMRI ที่แพลตฟอร์มรับภาระ</td><td class="num">${summary.totalCoinSubsidy.toFixed(2)} ฿</td><td>ส่วนลดแต้มสะสมระบบปิด</td></tr>` : ''}
    <tr><td>หัก: เงินผ่านมือรับแทนร้านค้า (Agency Payable - Merchant)</td><td class="num">${summary.merchantPassThrough.toFixed(2)} ฿</td><td>ไม่ใช่รายได้บริษัท โอนคืนร้านตามสัญญาตัวแทน</td></tr>
    <tr><td>หัก: เงินผ่านมือรับแทนไรเดอร์ (Agency Payable - Rider)</td><td class="num">${summary.riderPassThrough.toFixed(2)} ฿</td><td>ค่ารอบ 100% โอนให้ไรเดอร์</td></tr>
    <tr><td><b>รายได้ค่าบริการจริงจากพร้อมเพย์ (GP + ค่าระบบ)</b></td><td class="num"><b>${summary.promptpayPlatformRevenue.toFixed(2)} ฿</b></td><td>ฐานรายได้จริงสำหรับยื่นภาษีเงินได้และตรวจเกณฑ์ VAT</td></tr>
    <tr><td>รายได้ค่าบริการจริงรวมทุกช่องทาง (พร้อมเพย์ + เงินสด)</td><td class="num"><b>${summary.totalAllPlatformRevenue.toFixed(2)} ฿</b></td><td>GP ${summary.totalGpRevenue.toFixed(2)} + ค่าระบบลูกค้า ${summary.totalCustomerFeeRevenue.toFixed(2)} + ค่าระบบร้าน ${summary.totalMerchantFeeRevenue.toFixed(2)}</td></tr>
    <tr><td>ผลต่างการกระทบยอด (Reconciliation Difference)</td><td class="num">${summary.reconciliationDiff.toFixed(2)} ฿</td><td>ต้องเท่ากับ 0.00 บาท</td></tr>
  </table>

  <h2>2. สถานะเกณฑ์กฎหมาย (สรรพากร • e-Payment • ETDA DPS) และหลักฐานสัญญาตัวแทน</h2>
  <div class="box">
    • <b>${escapeHtml(radar.vat.label)}:</b> ${radar.vat.currentThb.toLocaleString()} / ${radar.vat.thresholdThb.toLocaleString()} ฿ (${radar.vat.percent}%) — ${escapeHtml(radar.vat.actionHint)}<br/>
    • <b>${escapeHtml(radar.ePayment.label)}:</b> ${radar.ePayment.txCount} ครั้ง / ${radar.ePayment.inflowThb.toLocaleString()} ฿ — ${escapeHtml(radar.ePayment.actionHint)}<br/>
    • <b>${escapeHtml(radar.etdaDps.label)}:</b> AMAU ${radar.etdaDps.monthlyActiveUsers.toLocaleString()} ราย — ${escapeHtml(radar.etdaDps.actionHint)}<br/>
    • <b>หลักฐานการกดยอมรับสัญญาตัวแทนรับชำระเงินแทน (user_legal_consents):</b> บันทึกในฐานข้อมูลแล้ว <b>${consentCount}</b> รายการ
  </div>

  <h2>3. ทะเบียนหนี้สินและเพดานเหรียญ DUMRI Coin (Closed-Loop Loyalty Points — ก.ล.ต. / ธปท. / TFRS)</h2>
  <div class="box">
    • <b>สถานะทางกฎหมาย:</b> ${escapeHtml(coinSummary.legalClassificationLabel)}<br/>
    • <b>เพดานเหรียญทั้งระบบ:</b> ${coinSummary.maxSystemCoins.toLocaleString()} เหรียญ | ออกแล้ว ${coinSummary.issuedCoins.toLocaleString()} เหรียญ | คงเหลือในมือลูกค้า ${coinSummary.activeOutstandingCoins.toLocaleString()} เหรียญ<br/>
    • <b>เพดานมูลค่าส่วนลดสูงสุด:</b> ${coinSummary.maxRedemptionCapThb.toFixed(2)} บาท/เหรียญ | <b>ยอดตั้งสำรองหนี้สินเหรียญ (Deferred Liability):</b> ${coinSummary.deferredLiabilityThb.toLocaleString(undefined, { minimumFractionDigits: 2 })} บาท
  </div>

  <h2>4. ประวัติอัตราค่าบริการ GP และค่าระบบ (Tariff Audit Log — กขค. / ETDA)</h2>
  <table>
    <tr><th>วันที่มีผล</th><th>อัตรา GP ขั้นบันได</th><th>ค่าระบบ</th><th>เหตุผล</th><th>ผู้ลงนาม</th></tr>
    ${tariffRowsHtml}
  </table>
</body>
</html>`;
}
