-- ============================================================================
-- Migration: 20261213093000_system_feature_flags.sql
-- Purpose:
--   Phase 1 (Play Store Gate & Regional Staged Rollout):
--   1. Create public.system_feature_flags (fail-closed defaults, per-province/district control)
--   2. Create public.system_feature_flag_audit_logs (append-only Super Admin audit trail)
--   3. Enforce RLS locked to public.fn_is_admin() for all writes & audit log reads
--   4. Seed initial 4 flags (all is_enabled = FALSE) covering:
--      - RIDE_SERVICE_ENABLED (hidden pending DLT transport permit; Express parcel stays active)
--      - COMMUNITY_SERVICE_ENABLED (prepared behind regional flags)
--      - SOS_ACCIDENT_MODULE (prepared behind regional flags)
--      - SOS_CRIME_POLICE (Phase 2 staged behind regional flags)
-- Strictly additive & idempotent (ZERO DROP statements).
-- ============================================================================

-- 1) Master Regional Feature Flags Table
CREATE TABLE IF NOT EXISTS public.system_feature_flags (
  flag_key TEXT PRIMARY KEY,
  title_th TEXT NOT NULL,
  description_th TEXT NOT NULL DEFAULT '',
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  rollout_scope TEXT NOT NULL DEFAULT 'regional'
    CHECK (rollout_scope IN ('global', 'regional')),
  allowed_provinces JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_districts JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2) Append-only Audit Logs for Super Admin Flag Toggles
CREATE TABLE IF NOT EXISTS public.system_feature_flag_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  flag_key TEXT NOT NULL REFERENCES public.system_feature_flags(flag_key) ON DELETE CASCADE,
  previous_enabled BOOLEAN,
  new_enabled BOOLEAN NOT NULL,
  previous_scope TEXT,
  new_scope TEXT NOT NULL,
  allowed_provinces JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_districts JSONB NOT NULL DEFAULT '[]'::jsonb,
  changed_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  changed_by_name TEXT,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_feature_flag_audit_logs_flag_time
  ON public.system_feature_flag_audit_logs (flag_key, created_at DESC);

-- 3) Enable Row Level Security
ALTER TABLE public.system_feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_feature_flag_audit_logs ENABLE ROW LEVEL SECURITY;

-- 4) RLS Policies (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_feature_flags'
      AND policyname = 'Public read system_feature_flags'
  ) THEN
    CREATE POLICY "Public read system_feature_flags"
      ON public.system_feature_flags
      FOR SELECT
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_feature_flags'
      AND policyname = 'Super Admin insert system_feature_flags'
  ) THEN
    CREATE POLICY "Super Admin insert system_feature_flags"
      ON public.system_feature_flags
      FOR INSERT TO authenticated
      WITH CHECK (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_feature_flags'
      AND policyname = 'Super Admin update system_feature_flags'
  ) THEN
    CREATE POLICY "Super Admin update system_feature_flags"
      ON public.system_feature_flags
      FOR UPDATE TO authenticated
      USING (public.fn_is_admin())
      WITH CHECK (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_feature_flags'
      AND policyname = 'Super Admin delete system_feature_flags'
  ) THEN
    CREATE POLICY "Super Admin delete system_feature_flags"
      ON public.system_feature_flags
      FOR DELETE TO authenticated
      USING (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_feature_flag_audit_logs'
      AND policyname = 'Super Admin read feature flag audit logs'
  ) THEN
    CREATE POLICY "Super Admin read feature flag audit logs"
      ON public.system_feature_flag_audit_logs
      FOR SELECT TO authenticated
      USING (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_feature_flag_audit_logs'
      AND policyname = 'Super Admin insert feature flag audit logs'
  ) THEN
    CREATE POLICY "Super Admin insert feature flag audit logs"
      ON public.system_feature_flag_audit_logs
      FOR INSERT TO authenticated
      WITH CHECK (public.fn_is_admin());
  END IF;
END $$;

-- 5) Explicit Role Grants (least-privilege)
GRANT SELECT ON public.system_feature_flags TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.system_feature_flags TO authenticated;
GRANT SELECT, INSERT ON public.system_feature_flag_audit_logs TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.system_feature_flag_audit_logs_id_seq TO authenticated;

-- 6) Seed All 4 Flags Safely Disabled (is_enabled = FALSE)
INSERT INTO public.system_feature_flags (
  flag_key,
  title_th,
  description_th,
  is_enabled,
  rollout_scope,
  allowed_provinces,
  allowed_districts
)
VALUES
  (
    'RIDE_SERVICE_ENABLED',
    'บริการเรียกรถรับ-ส่งผู้โดยสาร (Ride)',
    'ปิดชั่วคราวระหว่างขออนุญาตกรมการขนส่งทางบก (ไม่รวมบริการส่งพัสดุ Express)',
    FALSE,
    'regional',
    '[]'::jsonb,
    '[]'::jsonb
  ),
  (
    'COMMUNITY_SERVICE_ENABLED',
    'ตลาดบริการชุมชนและช่างประจำถิ่น (จบในวันเดียว)',
    'ตัวกลางฟรี 0 บาท ค้นหาช่างประจำถิ่นระยะ 15 กม. สถานะว่าง/ไม่ว่าง ห้ามเรียกเก็บมัดจำเด็ดขาด',
    FALSE,
    'regional',
    '["44"]'::jsonb,
    '["4109","4611"]'::jsonb
  ),
  (
    'SOS_ACCIDENT_MODULE',
    'ระบบแจ้งเหตุฉุกเฉินอุบัติเหตุ (SOS กู้ชีพ เฟส 1)',
    'ปุ่มแจ้งเหตุฉุกเฉินพร้อม AI คัดกรองและพิกัด GPS ต่อเนื่องทุก 5 วินาทีถึงอาสาสมัครกู้ชีพในพื้นที่',
    FALSE,
    'regional',
    '["44"]'::jsonb,
    '["4109","4611"]'::jsonb
  ),
  (
    'SOS_CRIME_POLICE',
    'ระบบแจ้งเหตุร้ายและสายตรวจตำรวจ (SOS ตำรวจ เฟส 2)',
    'ซ่อนปุ่มรอเปิดใช้งานจากส่วนกลางหลังประสานข้อตกลงกับสถานีตำรวจในพื้นที่เสร็จสิ้น',
    FALSE,
    'regional',
    '[]'::jsonb,
    '[]'::jsonb
  )
ON CONFLICT (flag_key) DO NOTHING;
