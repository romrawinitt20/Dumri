-- ============================================================================
-- Migration: 20261216110500_mourning_logo_mode_flag.sql
-- Purpose:
--   Add MOURNING_LOGO_MODE feature flag (fail-closed FALSE, global rollout_scope)
--   so Super Admin can switch all 4 DUMRI apps' Home Screen icons and in-app
--   brand logos to crisp monochrome Black & White during national mourning
--   periods without touching any other in-app colors or content.
-- Strictly additive & idempotent (ZERO DROP statements).
-- ============================================================================

INSERT INTO public.system_feature_flags (
  flag_key,
  title_th,
  description_th,
  is_enabled,
  rollout_scope,
  allowed_provinces,
  allowed_districts
)
VALUES (
  'MOURNING_LOGO_MODE',
  'โหมดโลโก้และไอคอนขาว-ดำ (ช่วงไว้ทุกข์)',
  'เปลี่ยนเฉพาะไอคอนแอปหน้าโฮมและโลโก้ Dumri เป็นสีขาว-ดำทั่วประเทศ (เนื้อหาและสีในแอปยังคงเดิม)',
  FALSE,
  'global',
  '[]'::jsonb,
  '[]'::jsonb
)
ON CONFLICT (flag_key) DO NOTHING;
