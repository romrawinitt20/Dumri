/**
 * DUMRI (ดำริ) Optional Merchant VAT & Thai Revenue Department ABB Engine
 *
 * Rules (GrabFood / LINE MAN Wongnai standard + Fair DUMRI GP Policy):
 *  - 100% Optional for non-VAT shops (default vatEnabled = false).
 *  - Default rate = 7% (merchant-editable 0–20%); default mode = 'exclusive'
 *    (adds VAT on top of food price), with optional 'inclusive' (VAT included in price).
 *  - VAT applies STRICTLY to food subtotal ONLY — NEVER to Rider delivery fee or 2 THB platform fee.
 *  - Fair DUMRI GP rule: GP (5% / tier) is computed strictly on pre-VAT food subtotal (`preVatAmount`),
 *    and 100% of collected VAT is passed through to the merchant for PorPor30 (ภ.พ.30) filing.
 *  - Enabling VAT requires a valid 13-digit Thai Tax ID (Mod-11 Checksum) + PorPor20 confirmation.
 */

export type VatMode = 'exclusive' | 'inclusive';

export interface MerchantVatConfig {
  vatEnabled: boolean;
  vatRate: number;
  vatMode: VatMode;
  taxId: string;
  taxRegisteredName: string;
  taxBranchCode: string;
}

export interface FoodVatBreakdown {
  vatEnabled: boolean;
  vatRate: number;
  vatMode: VatMode;
  preVatAmount: number;
  vatAmount: number;
  foodTotalWithVat: number;
}

export interface FairMerchantSettlementResult {
  preVatAmount: number;
  vatAmount: number;
  foodTotalWithVat: number;
  gpAmount: number;
  merchantPlatformFee: number;
  merchantPayout: number;
  customerTotal: number;
}

export const DEFAULT_MERCHANT_VAT_CONFIG: MerchantVatConfig = {
  vatEnabled: false,
  vatRate: 7,
  vatMode: 'exclusive',
  taxId: '',
  taxRegisteredName: '',
  taxBranchCode: 'สำนักงานใหญ่',
};

function round2(val: number): number {
  return Number((Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100).toFixed(2));
}

export function cleanThaiTaxIdDigits(raw?: string | null): string {
  return String(raw || '').replace(/[^0-9]/g, '').slice(0, 13);
}

/**
 * Validates Thai 13-digit Tax ID / Juristic Person ID using official Mod-11 checksum.
 */
export function isValidThaiTaxId(raw?: string | null): boolean {
  const digits = cleanThaiTaxIdDigits(raw);
  if (digits.length !== 13) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += parseInt(digits.charAt(i), 10) * (13 - i);
  }
  const checkDigit = (11 - (sum % 11)) % 10;
  return checkDigit === parseInt(digits.charAt(12), 10);
}

export function formatThaiTaxId(raw?: string | null): string {
  const d = cleanThaiTaxIdDigits(raw);
  if (d.length !== 13) return d;
  return `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}`;
}

export function sanitizeVatRate(raw: number | string | null | undefined): number {
  const parsed = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  if (parsed > 20) return 20;
  return round2(parsed);
}

export function calculateFoodVat(
  foodSubtotal: number,
  config?: Partial<Pick<MerchantVatConfig, 'vatEnabled' | 'vatRate' | 'vatMode'>> | null
): FoodVatBreakdown {
  const cleanSubtotal = Math.max(0, round2(Number(foodSubtotal || 0)));
  const mode: VatMode = config?.vatMode === 'inclusive' ? 'inclusive' : 'exclusive';
  const rate = sanitizeVatRate(config?.vatRate ?? 0);
  const enabled = Boolean(config?.vatEnabled) && rate > 0 && cleanSubtotal > 0;

  if (!enabled) {
    return {
      vatEnabled: false,
      vatRate: 0,
      vatMode: mode,
      preVatAmount: cleanSubtotal,
      vatAmount: 0,
      foodTotalWithVat: cleanSubtotal,
    };
  }

  if (mode === 'inclusive') {
    const preVatAmount = round2(cleanSubtotal / (1 + rate / 100));
    const vatAmount = round2(cleanSubtotal - preVatAmount);
    return {
      vatEnabled: true,
      vatRate: rate,
      vatMode: 'inclusive',
      preVatAmount,
      vatAmount,
      foodTotalWithVat: cleanSubtotal,
    };
  }

  // Default: 'exclusive' (adds VAT on top of food menu price)
  const vatAmount = round2((cleanSubtotal * rate) / 100);
  const foodTotalWithVat = round2(cleanSubtotal + vatAmount);
  return {
    vatEnabled: true,
    vatRate: rate,
    vatMode: 'exclusive',
    preVatAmount: cleanSubtotal,
    vatAmount,
    foodTotalWithVat,
  };
}

/**
 * Fair DUMRI Settlement:
 *  - GP is applied ONLY to pre-VAT food revenue (`preVatAmount`).
 *  - 100% of collected VAT is returned to the merchant for Revenue Department remittance.
 *  - Delivery fee & platform fee are NEVER taxed by merchant VAT.
 */
export function calculateFairMerchantSettlement(params: {
  foodSubtotal: number;
  gpPercent: number;
  merchantPlatformFee: number;
  deliveryFee?: number;
  customerPlatformFee?: number;
  vatConfig?: Partial<Pick<MerchantVatConfig, 'vatEnabled' | 'vatRate' | 'vatMode'>> | null;
}): FairMerchantSettlementResult {
  const vat = calculateFoodVat(params.foodSubtotal, params.vatConfig);
  const gpPercent = Math.max(0, Number(params.gpPercent || 0));
  const merchantPlatformFee = Math.max(0, round2(Number(params.merchantPlatformFee || 0)));
  const deliveryFee = Math.max(0, round2(Number(params.deliveryFee || 0)));
  const customerPlatformFee = Math.max(0, round2(Number(params.customerPlatformFee || 0)));

  const gpAmount = round2((vat.preVatAmount * gpPercent) / 100);
  const merchantPayout = round2(
    Math.max(0, vat.preVatAmount - gpAmount - merchantPlatformFee + vat.vatAmount)
  );
  const customerTotal = round2(vat.foodTotalWithVat + deliveryFee + customerPlatformFee);

  return {
    preVatAmount: vat.preVatAmount,
    vatAmount: vat.vatAmount,
    foodTotalWithVat: vat.foodTotalWithVat,
    gpAmount,
    merchantPlatformFee,
    merchantPayout,
    customerTotal,
  };
}

/**
 * Anti-illegal-VAT validator (Thai Revenue Code Section 86/13):
 * Non-VAT shops pass immediately with zero fields; VAT-enabled shops must supply a valid
 * 13-digit Thai Tax ID and explicitly confirm ภ.พ.20 VAT registration.
 */
export function validateMerchantVatConfig(
  cfg: MerchantVatConfig,
  confirmedPorPor20: boolean
): { ok: boolean; error?: string } {
  if (!cfg.vatEnabled) {
    return { ok: true };
  }
  const rate = sanitizeVatRate(cfg.vatRate);
  if (rate <= 0 || rate > 20) {
    return { ok: false, error: 'กรุณาระบุอัตราภาษีมูลค่าเพิ่ม (VAT) ระหว่าง 0.1% – 20% (ปกติ 7%)' };
  }
  if (!isValidThaiTaxId(cfg.taxId)) {
    return {
      ok: false,
      error: 'กรุณาระบุเลขประจำตัวผู้เสียภาษี 13 หลักให้ถูกต้องตามมาตรฐานกรมสรรพากร',
    };
  }
  if (!confirmedPorPor20) {
    return {
      ok: false,
      error: 'กรุณาติ๊กยืนยันว่าร้านจดทะเบียนภาษีมูลค่าเพิ่ม (ภ.พ.20) จริงตามกฎหมาย',
    };
  }
  return { ok: true };
}
