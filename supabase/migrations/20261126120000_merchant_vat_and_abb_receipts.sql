-- ============================================================================
-- DUMRI (ดำริ) Optional Merchant VAT (7% / Custom %) & ABB Tax Invoice Support
-- Migration: 20261126120000_merchant_vat_and_abb_receipts.sql
--
-- Standards:
--   - 100% Optional (vat_enabled DEFAULT false) so non-VAT shops need zero setup.
--   - Default mode: 'exclusive' (adds VAT on top of food price); supports 'inclusive'.
--   - Fair DUMRI GP rule: GP 5% calculated on pre_vat_subtotal only; 100% VAT returned
--     to merchant for Thai Revenue Department filing (ภ.พ.30).
--   - Per-order immutable VAT snapshot on public.orders so historical ABB receipts
--     never drift if a shop changes VAT rate/name later.
-- ============================================================================

ALTER TABLE public.merchant_profiles
  ADD COLUMN IF NOT EXISTS vat_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5,2) NOT NULL DEFAULT 7.00 CHECK (vat_rate >= 0 AND vat_rate <= 20),
  ADD COLUMN IF NOT EXISTS vat_mode TEXT NOT NULL DEFAULT 'exclusive' CHECK (vat_mode IN ('exclusive', 'inclusive')),
  ADD COLUMN IF NOT EXISTS tax_id TEXT,
  ADD COLUMN IF NOT EXISTS tax_registered_name TEXT,
  ADD COLUMN IF NOT EXISTS tax_branch_code TEXT DEFAULT 'สำนักงานใหญ่';

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS vat_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vat_mode TEXT NOT NULL DEFAULT 'exclusive',
  ADD COLUMN IF NOT EXISTS pre_vat_subtotal NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS vat_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS merchant_tax_id TEXT,
  ADD COLUMN IF NOT EXISTS merchant_tax_name TEXT,
  ADD COLUMN IF NOT EXISTS merchant_tax_branch TEXT;

INSERT INTO public.hq_project_knowledge (key, category, owner_dept, title, summary, details, updated_by)
VALUES (
  'merchant_vat_abb_policy',
  'finance_tax',
  'cfo',
  'Optional Merchant VAT & ABB Tax Invoice Policy',
  'ระบบ VAT ร้านค้าแบบตัวเลือกเสริม (ค่าเริ่มต้น 7% บวกเพิ่ม ปรับ % ได้) + ใบกำกับภาษีอย่างย่อ (ABB) + คิด GP ก่อน VAT คืน VAT 100% ให้ร้าน',
  jsonb_build_object(
    'optional_for_non_vat_shops', true,
    'default_vat_rate', 7,
    'default_vat_mode', 'exclusive',
    'supported_vat_modes', jsonb_build_array('exclusive', 'inclusive'),
    'vat_base', 'food_subtotal_only_never_delivery_or_platform_fee',
    'gp_base', 'pre_vat_subtotal_fair_dumri_rule',
    'vat_passthrough_to_merchant_percent', 100,
    'tax_id_validation', 'thai_13_digit_mod11_checksum'
  ),
  'system_migration'
)
ON CONFLICT (key) DO UPDATE SET
  category = EXCLUDED.category,
  title = EXCLUDED.title,
  summary = EXCLUDED.summary,
  details = EXCLUDED.details,
  updated_by = EXCLUDED.updated_by,
  updated_at = now();
