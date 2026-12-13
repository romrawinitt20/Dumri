-- ============================================================================
-- Migration: 20261213150000_phase2_community_services_and_sos_postgis.sql
-- Purpose:
--   Phase 2 (Option A: DUMRI Clean Classic) Behind Feature Flags:
--   1. Enable PostGIS in extensions schema
--   2. Create private storage bucket community-sos-media + strict RLS
--      and Rule 16A admin DELETE policy on kyc-documents
--   3. Create 7 tables + GIST spatial indexes + strict RLS:
--      - public.community_providers (0 THB intermediary, no bank info, Rule 16A hash + auto-delete ID photo)
--      - public.community_job_agreements (0 THB, dumri_coin_eligible = FALSE, blind review, Rule 24/25)
--      - public.community_agreement_messages
--      - public.community_customer_strikes
--      - public.community_user_sanctions (no_show_3m_ban, deposit_permanent_ban, sos_false_alarm_ban)
--      - public.sos_incidents (accident Phase 1 + 39B crime_police DB/silent schema, Rule 31-46)
--      - public.sos_location_tracks (5-sec foreground live GPS trail)
--   4. Create 18 SECURITY DEFINER RPCs (REVOKE ALL FROM PUBLIC, anon)
-- Strictly additive & idempotent (ZERO DROP statements).
-- ============================================================================

-- 1) PostGIS Extension
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;

-- 2) Private Storage Bucket for Community Work Photos, Training Certs & SOS Evidence
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'community-sos-media',
  'community-sos-media',
  FALSE,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Users upload own community-sos-media'
  ) THEN
    CREATE POLICY "Users upload own community-sos-media"
      ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'community-sos-media'
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Users update own community-sos-media'
  ) THEN
    CREATE POLICY "Users update own community-sos-media"
      ON storage.objects
      FOR UPDATE TO authenticated
      USING (
        bucket_id = 'community-sos-media'
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
      WITH CHECK (
        bucket_id = 'community-sos-media'
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Participants and admins read community-sos-media'
  ) THEN
    CREATE POLICY "Participants and admins read community-sos-media"
      ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'community-sos-media'
        AND (
          (storage.foldername(name))[1] = (public.fn_my_user_id())::text
          OR public.fn_my_role() = 'admin'::public.user_role
          OR EXISTS (
            SELECT 1 FROM public.community_job_agreements a
            WHERE (a.customer_id = public.fn_my_user_id() OR a.provider_user_id = public.fn_my_user_id())
              AND (
                a.before_photo_path = name
                OR a.after_photo_path = name
                OR name LIKE (a.customer_id::text || '/agreement_' || a.id::text || '_%')
                OR name LIKE (a.provider_user_id::text || '/agreement_' || a.id::text || '_%')
              )
          )
          OR EXISTS (
            SELECT 1 FROM public.sos_incidents s
            WHERE s.photo_path = name
              AND (
                s.reporter_user_id = public.fn_my_user_id()
                OR s.responder_user_id = public.fn_my_user_id()
                OR (
                  s.status IN ('open', 'accepted', 'arrived')
                  AND EXISTS (
                    SELECT 1 FROM public.community_providers cp
                    WHERE cp.user_id = public.fn_my_user_id()
                      AND cp.verification_status = 'approved'
                      AND cp.provider_kind IN ('rescue_volunteer', 'both')
                  )
                )
              )
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Admins delete kyc-documents for Rule 16A'
  ) THEN
    CREATE POLICY "Admins delete kyc-documents for Rule 16A"
      ON storage.objects
      FOR DELETE TO authenticated
      USING (
        bucket_id = 'kyc-documents'
        AND (
          public.fn_is_admin()
          OR EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.admin_profiles ap ON ap.user_id = u.id
            WHERE u.auth_uid = auth.uid()
              AND u.role = 'admin'::public.user_role
              AND u.status = 'active'::public.user_status
              AND ap.is_active = TRUE
              AND (COALESCE(ap.permissions->>'all', 'false') = 'true' OR COALESCE(ap.permissions->>'users.verify', 'false') = 'true')
          )
        )
      );
  END IF;
END $$;

-- 3) Phase 2 Tables
CREATE TABLE IF NOT EXISTS public.community_providers (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  provider_kind TEXT NOT NULL DEFAULT 'technician'
    CHECK (provider_kind IN ('technician', 'rescue_volunteer', 'both')),
  category TEXT NOT NULL
    CHECK (category IN (
      'auto_emergency',
      'home_repair',
      'ac_appliance',
      'agriculture_urgent',
      'tech_it',
      'general_labor',
      'rescue_volunteer'
    )),
  sub_skills TEXT[] NOT NULL DEFAULT '{}',
  display_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  starting_rate_baht NUMERIC(10, 2) CHECK (starting_rate_baht IS NULL OR starting_rate_baht >= 0),
  rate_unit_label TEXT NOT NULL DEFAULT 'งาน',
  province_code TEXT NOT NULL DEFAULT '',
  district_code TEXT NOT NULL DEFAULT '',
  base_address_text TEXT NOT NULL DEFAULT '',
  base_lat DOUBLE PRECISION NOT NULL,
  base_lng DOUBLE PRECISION NOT NULL,
  base_geog extensions.geography(Point, 4326),
  availability_status TEXT NOT NULL DEFAULT 'available'
    CHECK (availability_status IN ('available', 'busy')),
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  verification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'approved', 'rejected', 'banned_deposit_violation')),
  reused_rider_kyc BOOLEAN NOT NULL DEFAULT FALSE,
  national_id_hash TEXT,
  id_card_photo_path TEXT,
  selfie_photo_path TEXT,
  training_cert_path TEXT,
  no_deposit_pledge_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  nominee_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  nominee_flag_note TEXT,
  rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 5.00,
  rating_count INTEGER NOT NULL DEFAULT 0,
  completed_jobs_count INTEGER NOT NULL DEFAULT 0,
  approved_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_providers_geog
  ON public.community_providers USING GIST (base_geog);
CREATE INDEX IF NOT EXISTS idx_community_providers_status_cat
  ON public.community_providers (verification_status, is_online, availability_status, category);

CREATE TABLE IF NOT EXISTS public.community_job_agreements (
  id BIGSERIAL PRIMARY KEY,
  agreement_no TEXT NOT NULL UNIQUE,
  customer_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider_user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider_id BIGINT NOT NULL REFERENCES public.community_providers(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  is_emergency BOOLEAN NOT NULL DEFAULT FALSE,
  scheduled_date DATE,
  agreed_price_note TEXT NOT NULL DEFAULT '',
  customer_address_text TEXT NOT NULL DEFAULT '',
  customer_lat DOUBLE PRECISION NOT NULL,
  customer_lng DOUBLE PRECISION NOT NULL,
  customer_geog extensions.geography(Point, 4326),
  platform_fee_baht INTEGER NOT NULL DEFAULT 0 CHECK (platform_fee_baht = 0),
  dumri_coin_eligible BOOLEAN NOT NULL DEFAULT FALSE CHECK (dumri_coin_eligible = FALSE),
  status TEXT NOT NULL DEFAULT 'negotiating'
    CHECK (status IN ('negotiating', 'accepted_busy', 'work_submitted', 'reviewed', 'cancelled', 'no_show_reported', 'disputed')),
  provider_called_before_travel BOOLEAN NOT NULL DEFAULT FALSE,
  before_photo_path TEXT,
  after_photo_path TEXT,
  customer_rating INTEGER CHECK (customer_rating IS NULL OR (customer_rating >= 1 AND customer_rating <= 5)),
  customer_review TEXT,
  customer_reviewed_at TIMESTAMPTZ,
  provider_rating INTEGER CHECK (provider_rating IS NULL OR (provider_rating >= 1 AND provider_rating <= 5)),
  provider_review TEXT,
  provider_reviewed_at TIMESTAMPTZ,
  deposit_violation_reported BOOLEAN NOT NULL DEFAULT FALSE,
  accepted_at TIMESTAMPTZ,
  work_submitted_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_agreements_participants
  ON public.community_job_agreements (customer_id, provider_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.community_agreement_messages (
  id BIGSERIAL PRIMARY KEY,
  agreement_id BIGINT NOT NULL REFERENCES public.community_job_agreements(id) ON DELETE CASCADE,
  sender_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  message_type TEXT NOT NULL DEFAULT 'text'
    CHECK (message_type IN ('text', 'photo', 'agreement_card', 'system_warning', 'evidence_photo')),
  body TEXT NOT NULL DEFAULT '',
  media_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_messages_agreement_time
  ON public.community_agreement_messages (agreement_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.community_customer_strikes (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  agreement_id BIGINT NOT NULL UNIQUE REFERENCES public.community_job_agreements(id) ON DELETE CASCADE,
  reported_by_provider_user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider_lat DOUBLE PRECISION NOT NULL,
  provider_lng DOUBLE PRECISION NOT NULL,
  distance_to_customer_m DOUBLE PRECISION NOT NULL,
  called_before_travel BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_user_sanctions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  phone TEXT,
  device_id TEXT,
  sanction_type TEXT NOT NULL
    CHECK (sanction_type IN ('no_show_3m_ban', 'deposit_permanent_ban', 'sos_false_alarm_ban')),
  reason TEXT NOT NULL,
  strike_count INTEGER NOT NULL DEFAULT 1,
  banned_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_sanctions_lookup
  ON public.community_user_sanctions (user_id, sanction_type, is_active);

CREATE TABLE IF NOT EXISTS public.sos_incidents (
  id BIGSERIAL PRIMARY KEY,
  incident_code TEXT NOT NULL UNIQUE,
  reporter_user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reporter_phone TEXT,
  reporter_device_id TEXT,
  incident_kind TEXT NOT NULL DEFAULT 'accident'
    CHECK (incident_kind IN ('accident', 'crime_police')),
  is_bystander BOOLEAN NOT NULL DEFAULT FALSE,
  is_silent_mode BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL DEFAULT '',
  photo_path TEXT,
  vehicle_count_estimate INTEGER,
  injured_count_estimate INTEGER,
  province_code TEXT NOT NULL DEFAULT '',
  district_code TEXT NOT NULL DEFAULT '',
  address_text TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  location_geog extensions.geography(Point, 4326),
  search_radius_meters INTEGER NOT NULL DEFAULT 10000,
  expanded_at TIMESTAMPTZ,
  admin_alerted_timeout_at TIMESTAMPTZ,
  ai_triage_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (ai_triage_status IN ('pending', 'gemini_ok', 'fallback_direct')),
  ai_severity TEXT NOT NULL DEFAULT 'high'
    CHECK (ai_severity IN ('critical', 'high', 'medium', 'low')),
  ai_summary_th TEXT,
  voice_brief_th TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'accepted', 'arrived', 'resolved', 'false_alarm', 'cancelled')),
  responder_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  response_seconds INTEGER,
  cancelled_via_direct_call BOOLEAN NOT NULL DEFAULT FALSE,
  cancel_reason TEXT,
  legal_hold BOOLEAN NOT NULL DEFAULT FALSE,
  pdpa_expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_sos_text_or_photo
    CHECK (length(btrim(description)) > 0 OR (photo_path IS NOT NULL AND length(btrim(photo_path)) > 0))
);

CREATE INDEX IF NOT EXISTS idx_sos_incidents_geog
  ON public.sos_incidents USING GIST (location_geog);
CREATE INDEX IF NOT EXISTS idx_sos_incidents_status_time
  ON public.sos_incidents (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sos_location_tracks (
  id BIGSERIAL PRIMARY KEY,
  incident_id BIGINT NOT NULL REFERENCES public.sos_incidents(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_meters DOUBLE PRECISION,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sos_location_tracks_incident_time
  ON public.sos_location_tracks (incident_id, recorded_at DESC);

-- 4) Spatial Geography Sync Triggers (avoids PostGIS generated-column immutability limits)
CREATE OR REPLACE FUNCTION public.fn_phase2_sync_point_geog()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF TG_TABLE_NAME = 'community_providers' THEN
    IF NEW.base_lat IS NOT NULL AND NEW.base_lng IS NOT NULL THEN
      NEW.base_geog := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.base_lng, NEW.base_lat), 4326)::extensions.geography;
    END IF;
    NEW.updated_at := NOW();
  ELSIF TG_TABLE_NAME = 'community_job_agreements' THEN
    IF NEW.customer_lat IS NOT NULL AND NEW.customer_lng IS NOT NULL THEN
      NEW.customer_geog := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.customer_lng, NEW.customer_lat), 4326)::extensions.geography;
    END IF;
    NEW.updated_at := NOW();
  ELSIF TG_TABLE_NAME = 'sos_incidents' THEN
    IF NEW.lat IS NOT NULL AND NEW.lng IS NOT NULL THEN
      NEW.location_geog := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.lng, NEW.lat), 4326)::extensions.geography;
    END IF;
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_community_providers_geog') THEN
    CREATE TRIGGER trg_community_providers_geog
      BEFORE INSERT OR UPDATE ON public.community_providers
      FOR EACH ROW EXECUTE FUNCTION public.fn_phase2_sync_point_geog();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_community_agreements_geog') THEN
    CREATE TRIGGER trg_community_agreements_geog
      BEFORE INSERT OR UPDATE ON public.community_job_agreements
      FOR EACH ROW EXECUTE FUNCTION public.fn_phase2_sync_point_geog();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_sos_incidents_geog') THEN
    CREATE TRIGGER trg_sos_incidents_geog
      BEFORE INSERT OR UPDATE ON public.sos_incidents
      FOR EACH ROW EXECUTE FUNCTION public.fn_phase2_sync_point_geog();
  END IF;
END $$;

-- 5) Enable Row Level Security & Least-Privilege Policies on ALL 7 Tables
ALTER TABLE public.community_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_job_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_agreement_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_customer_strikes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_user_sanctions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sos_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sos_location_tracks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- community_providers: direct table read restricted to owner or admin (public discovery uses safe RPC without PII/hash)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_providers' AND policyname='Owner or admin reads community_providers') THEN
    CREATE POLICY "Owner or admin reads community_providers"
      ON public.community_providers
      FOR SELECT TO authenticated
      USING (user_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin'::public.user_role);
  END IF;

  -- community_job_agreements: participant customer/provider or admin
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_job_agreements' AND policyname='Participants or admin reads community_job_agreements') THEN
    CREATE POLICY "Participants or admin reads community_job_agreements"
      ON public.community_job_agreements
      FOR SELECT TO authenticated
      USING (
        customer_id = public.fn_my_user_id()
        OR provider_user_id = public.fn_my_user_id()
        OR public.fn_my_role() = 'admin'::public.user_role
      );
  END IF;

  -- community_agreement_messages: participant can read & insert into their own agreements
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_agreement_messages' AND policyname='Participants or admin reads community_agreement_messages') THEN
    CREATE POLICY "Participants or admin reads community_agreement_messages"
      ON public.community_agreement_messages
      FOR SELECT TO authenticated
      USING (
        public.fn_my_role() = 'admin'::public.user_role
        OR EXISTS (
          SELECT 1 FROM public.community_job_agreements a
          WHERE a.id = agreement_id
            AND (a.customer_id = public.fn_my_user_id() OR a.provider_user_id = public.fn_my_user_id())
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_agreement_messages' AND policyname='Participants insert community_agreement_messages') THEN
    CREATE POLICY "Participants insert community_agreement_messages"
      ON public.community_agreement_messages
      FOR INSERT TO authenticated
      WITH CHECK (
        sender_id = public.fn_my_user_id()
        AND message_type IN ('text', 'photo', 'agreement_card', 'evidence_photo')
        AND EXISTS (
          SELECT 1 FROM public.community_job_agreements a
          WHERE a.id = agreement_id
            AND (a.customer_id = public.fn_my_user_id() OR a.provider_user_id = public.fn_my_user_id())
        )
      );
  END IF;

  -- community_customer_strikes: customer sees own strikes, provider sees strikes they filed, admin sees all
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_customer_strikes' AND policyname='Participants or admin reads community_customer_strikes') THEN
    CREATE POLICY "Participants or admin reads community_customer_strikes"
      ON public.community_customer_strikes
      FOR SELECT TO authenticated
      USING (
        customer_id = public.fn_my_user_id()
        OR reported_by_provider_user_id = public.fn_my_user_id()
        OR public.fn_my_role() = 'admin'::public.user_role
      );
  END IF;

  -- community_user_sanctions: owner sees own sanctions, admin sees all
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_user_sanctions' AND policyname='Owner or admin reads community_user_sanctions') THEN
    CREATE POLICY "Owner or admin reads community_user_sanctions"
      ON public.community_user_sanctions
      FOR SELECT TO authenticated
      USING (user_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin'::public.user_role);
  END IF;

  -- sos_incidents: reporter, responder, approved rescue volunteers (active queue), or admin
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='sos_incidents' AND policyname='Authorized users read sos_incidents') THEN
    CREATE POLICY "Authorized users read sos_incidents"
      ON public.sos_incidents
      FOR SELECT TO authenticated
      USING (
        reporter_user_id = public.fn_my_user_id()
        OR responder_user_id = public.fn_my_user_id()
        OR public.fn_my_role() = 'admin'::public.user_role
        OR (
          status IN ('open', 'accepted', 'arrived')
          AND incident_kind = 'accident'
          AND EXISTS (
            SELECT 1 FROM public.community_providers cp
            WHERE cp.user_id = public.fn_my_user_id()
              AND cp.verification_status = 'approved'
              AND cp.provider_kind IN ('rescue_volunteer', 'both')
          )
        )
      );
  END IF;

  -- sos_location_tracks: reporter, responder, or admin
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='sos_location_tracks' AND policyname='Authorized users read sos_location_tracks') THEN
    CREATE POLICY "Authorized users read sos_location_tracks"
      ON public.sos_location_tracks
      FOR SELECT TO authenticated
      USING (
        user_id = public.fn_my_user_id()
        OR public.fn_my_role() = 'admin'::public.user_role
        OR EXISTS (
          SELECT 1 FROM public.sos_incidents s
          WHERE s.id = incident_id
            AND (s.reporter_user_id = public.fn_my_user_id() OR s.responder_user_id = public.fn_my_user_id())
        )
      );
  END IF;
END $$;

-- 6) Internal Helpers
CREATE OR REPLACE FUNCTION public.fn_phase2_is_feature_enabled(
  p_flag_key TEXT,
  p_province_code TEXT DEFAULT NULL,
  p_district_code TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_flag RECORD;
  v_dist TEXT := COALESCE(NULLIF(btrim(p_district_code), ''), '');
  v_prov TEXT := COALESCE(NULLIF(btrim(p_province_code), ''), '');
BEGIN
  IF v_dist = '4119' THEN v_dist := '4109'; END IF;
  IF v_dist = '4610' THEN v_dist := '4611'; END IF;
  IF v_prov = '' AND length(v_dist) >= 2 THEN
    v_prov := substr(v_dist, 1, 2);
  END IF;

  SELECT * INTO v_flag FROM public.system_feature_flags WHERE flag_key = p_flag_key;
  IF NOT FOUND OR v_flag.is_enabled IS DISTINCT FROM TRUE THEN
    RETURN FALSE;
  END IF;
  IF v_flag.rollout_scope = 'global' THEN
    RETURN TRUE;
  END IF;
  IF v_dist <> '' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(v_flag.allowed_districts) d
    WHERE (CASE WHEN d = '4119' THEN '4109' WHEN d = '4610' THEN '4611' ELSE d END) = v_dist
  ) THEN
    RETURN TRUE;
  END IF;
  IF v_prov <> '' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(v_flag.allowed_provinces) p WHERE p = v_prov
  ) THEN
    RETURN TRUE;
  END IF;
  RETURN FALSE;
END;
$$;

-- 7) RPCs — Community Services
CREATE OR REPLACE FUNCTION public.fn_community_register_or_update_provider(
  p_provider_kind TEXT,
  p_category TEXT,
  p_sub_skills TEXT[],
  p_display_name TEXT,
  p_phone TEXT,
  p_bio TEXT,
  p_starting_rate_baht NUMERIC,
  p_rate_unit_label TEXT,
  p_province_code TEXT,
  p_district_code TEXT,
  p_base_address_text TEXT,
  p_base_lat DOUBLE PRECISION,
  p_base_lng DOUBLE PRECISION,
  p_national_id TEXT DEFAULT NULL,
  p_id_card_photo_path TEXT DEFAULT NULL,
  p_selfie_photo_path TEXT DEFAULT NULL,
  p_training_cert_path TEXT DEFAULT NULL,
  p_no_deposit_pledge_accepted BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_user RECORD;
  v_existing public.community_providers%ROWTYPE;
  v_is_verified_rider BOOLEAN := FALSE;
  v_clean_nid TEXT := regexp_replace(COALESCE(p_national_id, ''), '\D', '', 'g');
  v_nid_hash TEXT;
  v_requires_cert BOOLEAN := FALSE;
  v_point extensions.geography(Point, 4326);
  v_nominee_conflict BOOLEAN := FALSE;
  v_nominee_name TEXT := NULL;
  v_provider_id BIGINT;
  v_status TEXT := 'pending';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนลงทะเบียนผู้ให้บริการ';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  IF NOT FOUND OR v_user.status IN ('banned', 'suspended', 'disqualified') THEN
    RAISE EXCEPTION 'บัญชีของคุณไม่สามารถสมัครให้บริการได้ในขณะนี้';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.community_user_sanctions s
    WHERE s.user_id = v_uid
      AND s.is_active = TRUE
      AND s.sanction_type IN ('deposit_permanent_ban', 'sos_false_alarm_ban')
      AND (s.banned_until IS NULL OR s.banned_until > NOW())
  ) THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์จากข้อร้องเรียนหรือการละเมิดกติกาแพลตฟอร์ม';
  END IF;

  IF p_no_deposit_pledge_accepted IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ต้องกดยอมรับคำมั่นห้ามเรียกเก็บเงินมัดจำล่วงหน้าก่อนบันทึกข้อมูล (กฎข้อ 24)';
  END IF;

  IF p_base_lat IS NULL OR p_base_lng IS NULL OR abs(p_base_lat) < 0.01 OR abs(p_base_lng) < 0.01 THEN
    RAISE EXCEPTION 'กรุณาปักหมุดพิกัดฐานปฏิบัติงานบนแผนที่ให้ถูกต้อง (กฎข้อ 18)';
  END IF;

  SELECT * INTO v_existing FROM public.community_providers WHERE user_id = v_uid;
  IF FOUND AND v_existing.verification_status = 'banned_deposit_violation' THEN
    RAISE EXCEPTION 'บัญชีผู้ให้บริการนี้ถูกลบสิทธิ์ถาวรเนื่องจากฝ่าฝืนกฎห้ามเก็บมัดจำ';
  END IF;

  -- Rule 5: Dumri Rider reuses verified KYC automatically without uploading ID card + selfie again
  SELECT EXISTS (
    SELECT 1 FROM public.rider_profiles rp
    WHERE rp.user_id = v_uid AND rp.is_verified = TRUE
  ) AND v_user.status = 'active'
  INTO v_is_verified_rider;

  IF NOT v_is_verified_rider THEN
    IF length(btrim(COALESCE(p_id_card_photo_path, COALESCE(v_existing.id_card_photo_path, '')))) = 0
       AND v_existing.verification_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปบัตรประชาชน (กฎข้อ 15)';
    END IF;
    IF length(btrim(COALESCE(p_selfie_photo_path, COALESCE(v_existing.selfie_photo_path, '')))) = 0 THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปเซลฟี่ใบหน้าตรงโดยไม่ต้องถือบัตร (กฎข้อ 15)';
    END IF;
  END IF;

  -- Rule 10: Hazardous / rescue requires training cert or work letter
  v_requires_cert := (p_provider_kind IN ('rescue_volunteer', 'both') OR p_category IN ('auto_emergency', 'ac_appliance', 'rescue_volunteer'));
  IF v_requires_cert AND length(btrim(COALESCE(p_training_cert_path, COALESCE(v_existing.training_cert_path, '')))) = 0 THEN
    RAISE EXCEPTION 'หมวดงานเฉพาะทางหรืออาสาสมัครกู้ชีพ ต้องแนบใบอบรมหรือหนังสือรับรองการทำงานที่เกี่ยวข้อง (กฎข้อ 10)';
  END IF;

  IF length(v_clean_nid) = 13 THEN
    v_nid_hash := encode(extensions.digest(convert_to(v_clean_nid, 'UTF8'), 'sha256'), 'hex');
  ELSE
    v_nid_hash := COALESCE(v_existing.national_id_hash, '');
  END IF;

  -- Rule 17: Anti-nominee check (< 200m same category with another approved/online provider)
  v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_base_lng, p_base_lat), 4326)::extensions.geography;
  SELECT cp.display_name INTO v_nominee_name
  FROM public.community_providers cp
  WHERE cp.user_id <> v_uid
    AND cp.category = p_category
    AND cp.verification_status IN ('approved', 'pending')
    AND cp.is_online = TRUE
    AND cp.base_geog IS NOT NULL
    AND extensions.ST_DWithin(cp.base_geog, v_point, 200)
  LIMIT 1;
  v_nominee_conflict := (v_nominee_name IS NOT NULL);

  IF v_is_verified_rider AND v_existing.id IS NULL THEN
    v_status := 'approved';
  ELSIF v_existing.verification_status = 'approved' THEN
    v_status := 'approved';
  ELSE
    v_status := 'pending';
  END IF;

  INSERT INTO public.community_providers (
    user_id, provider_kind, category, sub_skills, display_name, phone, bio,
    starting_rate_baht, rate_unit_label, province_code, district_code,
    base_address_text, base_lat, base_lng, base_geog,
    verification_status, reused_rider_kyc, national_id_hash,
    id_card_photo_path, selfie_photo_path, training_cert_path,
    no_deposit_pledge_accepted, nominee_flagged, nominee_flag_note,
    approved_at
  ) VALUES (
    v_uid, p_provider_kind, p_category, COALESCE(p_sub_skills, '{}'),
    btrim(p_display_name), btrim(COALESCE(NULLIF(p_phone, ''), v_user.phone)), COALESCE(p_bio, ''),
    p_starting_rate_baht, COALESCE(NULLIF(p_rate_unit_label, ''), 'งาน'),
    COALESCE(p_province_code, ''), COALESCE(p_district_code, ''),
    COALESCE(p_base_address_text, ''), p_base_lat, p_base_lng, v_point,
    v_status, v_is_verified_rider, NULLIF(v_nid_hash, ''),
    CASE WHEN v_status = 'approved' THEN NULL ELSE NULLIF(btrim(COALESCE(p_id_card_photo_path, '')), '') END,
    NULLIF(btrim(COALESCE(p_selfie_photo_path, '')), ''),
    NULLIF(btrim(COALESCE(p_training_cert_path, '')), ''),
    TRUE, v_nominee_conflict,
    CASE WHEN v_nominee_conflict THEN 'พบผู้ให้บริการหมวดเดียวกันในระยะต่ำกว่า 200 ม. (' || v_nominee_name || ')' ELSE NULL END,
    CASE WHEN v_status = 'approved' THEN NOW() ELSE NULL END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    provider_kind = EXCLUDED.provider_kind,
    category = EXCLUDED.category,
    sub_skills = EXCLUDED.sub_skills,
    display_name = EXCLUDED.display_name,
    phone = EXCLUDED.phone,
    bio = EXCLUDED.bio,
    starting_rate_baht = EXCLUDED.starting_rate_baht,
    rate_unit_label = EXCLUDED.rate_unit_label,
    province_code = EXCLUDED.province_code,
    district_code = EXCLUDED.district_code,
    base_address_text = EXCLUDED.base_address_text,
    base_lat = EXCLUDED.base_lat,
    base_lng = EXCLUDED.base_lng,
    base_geog = EXCLUDED.base_geog,
    reused_rider_kyc = v_is_verified_rider OR community_providers.reused_rider_kyc,
    national_id_hash = COALESCE(NULLIF(v_nid_hash, ''), community_providers.national_id_hash),
    id_card_photo_path = CASE
      WHEN community_providers.verification_status = 'approved' THEN NULL
      ELSE COALESCE(NULLIF(btrim(COALESCE(p_id_card_photo_path, '')), ''), community_providers.id_card_photo_path)
    END,
    selfie_photo_path = COALESCE(NULLIF(btrim(COALESCE(p_selfie_photo_path, '')), ''), community_providers.selfie_photo_path),
    training_cert_path = COALESCE(NULLIF(btrim(COALESCE(p_training_cert_path, '')), ''), community_providers.training_cert_path),
    no_deposit_pledge_accepted = TRUE,
    nominee_flagged = v_nominee_conflict,
    nominee_flag_note = CASE WHEN v_nominee_conflict THEN 'พบผู้ให้บริการหมวดเดียวกันในระยะต่ำกว่า 200 ม. (' || v_nominee_name || ')' ELSE NULL END,
    verification_status = CASE
      WHEN community_providers.verification_status = 'rejected' THEN 'pending'
      ELSE community_providers.verification_status
    END
  RETURNING id INTO v_provider_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider_id,
    'verification_status', v_status,
    'reused_rider_kyc', v_is_verified_rider,
    'nominee_flagged', v_nominee_conflict
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_toggle_online(p_is_online BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_cp RECORD;
  v_conflict_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ';
  END IF;

  SELECT * INTO v_cp FROM public.community_providers WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ยังไม่พบโปรไฟล์ผู้ให้บริการของคุณ';
  END IF;
  IF v_cp.verification_status <> 'approved' THEN
    RAISE EXCEPTION 'โปรไฟล์ยังไม่ได้รับการอนุมัติจากแอดมิน (สถานะ: %)', v_cp.verification_status;
  END IF;

  IF p_is_online = TRUE THEN
    -- Rule 17: Block same-category nominee cluster within < 200m
    SELECT cp.display_name INTO v_conflict_name
    FROM public.community_providers cp
    WHERE cp.user_id <> v_uid
      AND cp.category = v_cp.category
      AND cp.verification_status = 'approved'
      AND cp.is_online = TRUE
      AND cp.base_geog IS NOT NULL
      AND v_cp.base_geog IS NOT NULL
      AND extensions.ST_DWithin(cp.base_geog, v_cp.base_geog, 200)
    LIMIT 1;

    IF v_conflict_name IS NOT NULL THEN
      UPDATE public.community_providers
      SET nominee_flagged = TRUE,
          nominee_flag_note = 'ตรวจพบผู้ให้บริการหมวดเดียวกันออนไลน์ในระยะต่ำกว่า 200 ม. (' || v_conflict_name || ')'
      WHERE id = v_cp.id;
      RAISE EXCEPTION 'ตรวจพบผู้ให้บริการหมวดเดียวกันออนไลน์ในจุดเดียวกัน (< 200 ม.) ไม่สามารถเปิดรับงานซ้อนในพิกัดนี้ได้ (กฎข้อ 17)';
    END IF;
  END IF;

  UPDATE public.community_providers
  SET is_online = COALESCE(p_is_online, FALSE)
  WHERE id = v_cp.id;

  RETURN jsonb_build_object(
    'is_online', COALESCE(p_is_online, FALSE),
    'availability_status', v_cp.availability_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_search_providers(
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_category TEXT DEFAULT NULL,
  p_emergency BOOLEAN DEFAULT FALSE,
  p_radius_m INTEGER DEFAULT 15000,
  p_search_text TEXT DEFAULT NULL,
  p_province_code TEXT DEFAULT NULL,
  p_district_code TEXT DEFAULT NULL
)
RETURNS TABLE (
  id BIGINT,
  user_id BIGINT,
  provider_kind TEXT,
  category TEXT,
  sub_skills TEXT[],
  display_name TEXT,
  phone TEXT,
  bio TEXT,
  starting_rate_baht NUMERIC,
  rate_unit_label TEXT,
  base_address_text TEXT,
  base_lat DOUBLE PRECISION,
  base_lng DOUBLE PRECISION,
  availability_status TEXT,
  is_online BOOLEAN,
  reused_rider_kyc BOOLEAN,
  rating_avg NUMERIC,
  rating_count INTEGER,
  completed_jobs_count INTEGER,
  distance_meters DOUBLE PRECISION
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_origin extensions.geography(Point, 4326);
  v_q TEXT := lower(btrim(COALESCE(p_search_text, '')));
  v_cat TEXT := NULLIF(btrim(COALESCE(p_category, '')), '');
  v_effective_radius INTEGER := CASE WHEN p_emergency THEN 50000 ELSE COALESCE(p_radius_m, 15000) END;
BEGIN
  IF NOT public.fn_phase2_is_feature_enabled('COMMUNITY_SERVICE_ENABLED', p_province_code, p_district_code) THEN
    RETURN;
  END IF;

  IF v_cat = 'all' THEN v_cat := NULL; END IF;
  v_origin := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;

  RETURN QUERY
  SELECT
    cp.id,
    cp.user_id,
    cp.provider_kind,
    cp.category,
    cp.sub_skills,
    cp.display_name,
    cp.phone,
    cp.bio,
    cp.starting_rate_baht,
    cp.rate_unit_label,
    cp.base_address_text,
    cp.base_lat,
    cp.base_lng,
    cp.availability_status,
    cp.is_online,
    cp.reused_rider_kyc,
    cp.rating_avg,
    cp.rating_count,
    cp.completed_jobs_count,
    ROUND(extensions.ST_Distance(cp.base_geog, v_origin)::numeric, 1)::double precision AS distance_meters
  FROM public.community_providers cp
  WHERE cp.verification_status = 'approved'
    AND cp.is_online = TRUE
    AND cp.provider_kind IN ('technician', 'both')
    AND cp.base_geog IS NOT NULL
    AND extensions.ST_DWithin(cp.base_geog, v_origin, v_effective_radius)
    AND (v_cat IS NULL OR cp.category = v_cat)
    AND (
      v_q = ''
      OR lower(cp.display_name) LIKE ('%' || v_q || '%')
      OR lower(cp.bio) LIKE ('%' || v_q || '%')
      OR lower(cp.base_address_text) LIKE ('%' || v_q || '%')
      OR EXISTS (SELECT 1 FROM unnest(cp.sub_skills) sk WHERE lower(sk) LIKE ('%' || v_q || '%'))
    )
  ORDER BY
    CASE WHEN p_emergency THEN 0 ELSE (CASE WHEN cp.availability_status = 'available' THEN 0 ELSE 1 END) END ASC,
    extensions.ST_Distance(cp.base_geog, v_origin) ASC,
    cp.rating_avg DESC
  LIMIT 60;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_create_agreement(
  p_provider_user_id BIGINT,
  p_category TEXT,
  p_is_emergency BOOLEAN,
  p_scheduled_date DATE,
  p_agreed_price_note TEXT,
  p_customer_address_text TEXT,
  p_customer_lat DOUBLE PRECISION,
  p_customer_lng DOUBLE PRECISION,
  p_initial_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_provider RECORD;
  v_ban RECORD;
  v_agreement_id BIGINT;
  v_agreement_no TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสร้างข้อตกลง';
  END IF;
  IF v_uid = p_provider_user_id THEN
    RAISE EXCEPTION 'ไม่สามารถสร้างข้อตกลงจ้างตัวเองได้';
  END IF;

  -- Rule 25: Block users under active 3-month no-show ban or deposit ban
  SELECT * INTO v_ban
  FROM public.community_user_sanctions s
  WHERE s.user_id = v_uid
    AND s.is_active = TRUE
    AND (s.banned_until IS NULL OR s.banned_until > NOW())
  ORDER BY s.created_at DESC
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับสิทธิ์ใช้งานบริการชุมชนชั่วคราว (%)', v_ban.reason;
  END IF;

  SELECT * INTO v_provider
  FROM public.community_providers
  WHERE user_id = p_provider_user_id
    AND verification_status = 'approved';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบผู้ให้บริการที่ผ่านการอนุมัติ';
  END IF;

  IF NOT public.fn_phase2_is_feature_enabled('COMMUNITY_SERVICE_ENABLED', v_provider.province_code, v_provider.district_code) THEN
    RAISE EXCEPTION 'บริการชุมชนยังไม่เปิดใช้งานในพื้นที่นี้';
  END IF;

  v_agreement_no := 'CM-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');

  INSERT INTO public.community_job_agreements (
    agreement_no, customer_id, provider_user_id, provider_id, category,
    is_emergency, scheduled_date, agreed_price_note,
    customer_address_text, customer_lat, customer_lng,
    platform_fee_baht, dumri_coin_eligible, status
  ) VALUES (
    v_agreement_no, v_uid, v_provider.user_id, v_provider.id, COALESCE(NULLIF(p_category, ''), v_provider.category),
    COALESCE(p_is_emergency, FALSE), p_scheduled_date, COALESCE(p_agreed_price_note, ''),
    COALESCE(p_customer_address_text, ''), COALESCE(p_customer_lat, v_provider.base_lat), COALESCE(p_customer_lng, v_provider.base_lng),
    0, FALSE, 'negotiating'
  )
  RETURNING id INTO v_agreement_id;

  -- Rule 24 mandatory warning inside digital agreement chat
  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_agreement_id,
    v_uid,
    'system_warning',
    '⚠️ ข้อควรระวังสำคัญ (กฎข้อ 24): DUMRI เป็นเพียงตัวกลางฟรี 0 บาท ห้ามโอนเงินมัดจำล่วงหน้าให้ช่างเด็ดขาด จ่ายค่าจ้างและค่าอะไหล่ตามตกลงกันเองเมื่อเสร็จงานเท่านั้น หากพบผู้เรียกเก็บมัดจำกรุณากดปุ่ม "แจ้งเก็บมัดจำ" ทันที (ลบบัญชีถาวร)'
  );

  IF length(btrim(COALESCE(p_initial_message, ''))) > 0 THEN
    INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
    VALUES (v_agreement_id, v_uid, 'agreement_card', btrim(p_initial_message));
  END IF;

  RETURN jsonb_build_object(
    'agreement_id', v_agreement_id,
    'agreement_no', v_agreement_no,
    'platform_fee_baht', 0
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_provider_accept_job(
  p_agreement_id BIGINT,
  p_agreed_price_note TEXT DEFAULT NULL,
  p_called_before_travel BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_prov RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ';
  END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND OR v_ag.provider_user_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบรายการข้อตกลงของช่างรายนี้';
  END IF;
  IF v_ag.status <> 'negotiating' THEN
    RAISE EXCEPTION 'ข้อตกลงนี้ไม่อยู่ในสถานะรอรับงาน';
  END IF;

  SELECT * INTO v_prov FROM public.community_providers WHERE id = v_ag.provider_id FOR UPDATE;
  IF v_prov.availability_status = 'busy' THEN
    RAISE EXCEPTION 'สถานะของคุณกำลัง "ไม่ว่าง" กรุณาปิดงานและรอรีวิวงานเดิมให้เสร็จก่อนรับงานใหม่ (กฎข้อ 14/19)';
  END IF;

  UPDATE public.community_providers
  SET availability_status = 'busy'
  WHERE id = v_prov.id;

  UPDATE public.community_job_agreements
  SET status = 'accepted_busy',
      agreed_price_note = COALESCE(NULLIF(btrim(p_agreed_price_note), ''), agreed_price_note),
      provider_called_before_travel = COALESCE(p_called_before_travel, FALSE),
      accepted_at = NOW()
  WHERE id = v_ag.id;

  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_ag.id,
    v_uid,
    'system_warning',
    '🛠️ ช่างกดรับงานในระบบแล้ว — สถานะโปรไฟล์เปลี่ยนเป็น "ไม่ว่าง (Busy)" จนกว่าจะจบงานและรีวิวเสร็จสิ้น'
  );

  RETURN jsonb_build_object('status', 'accepted_busy', 'availability_status', 'busy');
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_provider_submit_work(
  p_agreement_id BIGINT,
  p_before_photo_path TEXT,
  p_after_photo_path TEXT,
  p_called_before_travel BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND OR v_ag.provider_user_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบงานของช่างรายนี้';
  END IF;
  IF v_ag.status NOT IN ('accepted_busy', 'work_submitted') THEN
    RAISE EXCEPTION 'กรุณากดรับงานก่อนส่งหลักฐานการทำงาน';
  END IF;

  UPDATE public.community_job_agreements
  SET status = 'work_submitted',
      before_photo_path = COALESCE(NULLIF(btrim(p_before_photo_path), ''), before_photo_path),
      after_photo_path = COALESCE(NULLIF(btrim(p_after_photo_path), ''), after_photo_path),
      provider_called_before_travel = provider_called_before_travel OR COALESCE(p_called_before_travel, FALSE),
      work_submitted_at = COALESCE(work_submitted_at, NOW())
  WHERE id = v_ag.id;

  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_ag.id,
    v_uid,
    'evidence_photo',
    '📸 ช่างแนบภาพหลักฐานการทำงานแล้ว — กรุณาลูกค้าตรวจสอบงานและกด "รีวิวเพื่อจบงานและคืนสถานะว่าง"'
  );

  RETURN jsonb_build_object('status', 'work_submitted');
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_submit_blind_review(
  p_agreement_id BIGINT,
  p_rating INTEGER,
  p_review TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_is_customer BOOLEAN := FALSE;
  v_is_provider BOOLEAN := FALSE;
  v_avg NUMERIC(3,2);
  v_cnt INTEGER;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'กรุณาให้คะแนนระหว่าง 1 ถึง 5 ดาว';
  END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบข้อตกลงงาน'; END IF;

  v_is_customer := (v_ag.customer_id = v_uid);
  v_is_provider := (v_ag.provider_user_id = v_uid);
  IF NOT v_is_customer AND NOT v_is_provider THEN
    RAISE EXCEPTION 'คุณไม่มีสิทธิ์รีวิวข้อตกลงนี้';
  END IF;

  IF v_is_customer THEN
    IF v_ag.customer_reviewed_at IS NOT NULL THEN
      RAISE EXCEPTION 'คุณได้ส่งรีวิวสำหรับงานนี้แล้ว';
    END IF;
    UPDATE public.community_job_agreements
    SET customer_rating = p_rating,
        customer_review = COALESCE(p_review, ''),
        customer_reviewed_at = NOW(),
        status = 'reviewed',
        completed_at = COALESCE(completed_at, NOW())
    WHERE id = v_ag.id;

    -- Recompute provider aggregate rating & return provider to 'available'
    SELECT
      ROUND(COALESCE(AVG(customer_rating), 5.0)::numeric, 2),
      COUNT(customer_rating)::int
    INTO v_avg, v_cnt
    FROM public.community_job_agreements
    WHERE provider_id = v_ag.provider_id AND customer_rating IS NOT NULL;

    UPDATE public.community_providers
    SET availability_status = 'available',
        rating_avg = COALESCE(v_avg, 5.00),
        rating_count = COALESCE(v_cnt, 0),
        completed_jobs_count = completed_jobs_count + 1
    WHERE id = v_ag.provider_id;
  ELSE
    IF v_ag.provider_reviewed_at IS NOT NULL THEN
      RAISE EXCEPTION 'คุณได้ส่งรีวิวลูกค้าสำหรับงานนี้แล้ว';
    END IF;
    UPDATE public.community_job_agreements
    SET provider_rating = p_rating,
        provider_review = COALESCE(p_review, ''),
        provider_reviewed_at = NOW()
    WHERE id = v_ag.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'provider_released_available', v_is_customer
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_report_customer_no_show(
  p_agreement_id BIGINT,
  p_provider_lat DOUBLE PRECISION,
  p_provider_lng DOUBLE PRECISION,
  p_called_before_travel BOOLEAN,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_prov_point extensions.geography(Point, 4326);
  v_dist_m DOUBLE PRECISION;
  v_strike_count INTEGER;
  v_banned BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  IF p_called_before_travel IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ตามกติกาข้อ 25 ช่างต้องโทรยืนยันกับลูกค้าก่อนออกเดินทางและติดต่อไม่ได้หน้างานจึงแจ้งบันทึกเตือนได้';
  END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND OR v_ag.provider_user_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบข้อตกลงงานของช่างรายนี้';
  END IF;

  v_prov_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_provider_lng, p_provider_lat), 4326)::extensions.geography;
  v_dist_m := COALESCE(extensions.ST_Distance(v_prov_point, v_ag.customer_geog), 0);

  IF v_dist_m > 300 THEN
    RAISE EXCEPTION 'พิกัด GPS ของคุณอยู่ห่างจุดนัดหมาย % เมตร (ต้องถึงหน้างานภายในระยะ 300 ม. ก่อนแจ้งเตือน)', ROUND(v_dist_m);
  END IF;

  INSERT INTO public.community_customer_strikes (
    customer_id, agreement_id, reported_by_provider_user_id,
    provider_lat, provider_lng, distance_to_customer_m,
    called_before_travel, notes
  ) VALUES (
    v_ag.customer_id, v_ag.id, v_uid,
    p_provider_lat, p_provider_lng, v_dist_m,
    TRUE, COALESCE(p_notes, '')
  );

  UPDATE public.community_job_agreements
  SET status = 'no_show_reported',
      completed_at = NOW()
  WHERE id = v_ag.id;

  -- Release provider back to available
  UPDATE public.community_providers
  SET availability_status = 'available'
  WHERE id = v_ag.provider_id;

  SELECT COUNT(*)::int INTO v_strike_count
  FROM public.community_customer_strikes
  WHERE customer_id = v_ag.customer_id
    AND created_at >= NOW() - INTERVAL '90 days';

  IF v_strike_count >= 3 THEN
    v_banned := TRUE;
    INSERT INTO public.community_user_sanctions (
      user_id, sanction_type, reason, strike_count, banned_until, is_active, created_by
    ) VALUES (
      v_ag.customer_id,
      'no_show_3m_ban',
      'ไม่รับสาย/ไม่ยกเลิกงานก่อนช่างเดินทางถึงหน้างานสะสมครบ 3 ครั้ง (แบนอัตโนมัติ 3 เดือน ตามกฎข้อ 25)',
      v_strike_count,
      NOW() + INTERVAL '3 months',
      TRUE,
      v_uid
    );
  END IF;

  INSERT INTO public.notifications (user_id, title, body)
  VALUES (
    v_ag.customer_id,
    CASE WHEN v_banned THEN 'บัญชีถูกระงับบริการชุมชน 3 เดือน' ELSE 'แจ้งเตือนกรณีไม่รับสาย/ยกเลิกช้า (' || v_strike_count || '/3)' END,
    CASE WHEN v_banned
      THEN 'คุณไม่รับสายช่างหน้างานครบ 3 ครั้ง ระบบระงับการใช้บริการชุมชน 3 เดือน'
      ELSE 'ช่างเดินทางถึงจุดนัดแล้วไม่สามารถติดต่อคุณได้ หากสะสมเกิน 3 ครั้งระบบจะแบนบริการชุมชน 3 เดือน'
    END
  );

  RETURN jsonb_build_object(
    'strike_count', v_strike_count,
    'banned_3_months', v_banned,
    'distance_meters', ROUND(v_dist_m::numeric, 1)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_community_report_deposit_violation(
  p_agreement_id BIGINT,
  p_note TEXT DEFAULT 'ผู้ให้บริการเรียกเก็บเงินมัดจำล่วงหน้า (ฝ่าฝืนกฎข้อ 24)'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND OR v_ag.customer_id <> v_uid THEN
    RAISE EXCEPTION 'เฉพาะลูกค้าเจ้าของข้อตกลงเท่านั้นที่แจ้งรายงานมัดจำได้';
  END IF;

  UPDATE public.community_job_agreements
  SET deposit_violation_reported = TRUE,
      status = CASE WHEN status IN ('negotiating', 'accepted_busy') THEN 'disputed' ELSE status END
  WHERE id = v_ag.id;

  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_ag.id,
    v_uid,
    'system_warning',
    '🚨 ลูกค้ารายงานการเรียกเก็บมัดจำ: ' || COALESCE(NULLIF(btrim(p_note), ''), 'ฝ่าฝืนกฎข้อ 24 (ส่งเรื่องให้แอดมินตรวจสอบลบบัญชีทันที)')
  );

  RETURN jsonb_build_object('ok', TRUE, 'reported', TRUE);
END;
$$;

-- 8) RPCs — Smart Staged SOS
CREATE OR REPLACE FUNCTION public.fn_sos_create_incident(
  p_incident_kind TEXT,
  p_is_bystander BOOLEAN,
  p_is_silent_mode BOOLEAN,
  p_description TEXT,
  p_photo_path TEXT,
  p_vehicle_count_estimate INTEGER,
  p_injured_count_estimate INTEGER,
  p_province_code TEXT,
  p_district_code TEXT,
  p_address_text TEXT,
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_device_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_user RECORD;
  v_flag_key TEXT := CASE WHEN p_incident_kind = 'crime_police' THEN 'SOS_CRIME_POLICE' ELSE 'SOS_ACCIDENT_MODULE' END;
  v_clean_desc TEXT := btrim(COALESCE(p_description, ''));
  v_clean_photo TEXT := NULLIF(btrim(COALESCE(p_photo_path, '')), '');
  v_point extensions.geography(Point, 4326);
  v_incident_id BIGINT;
  v_code TEXT;
  v_nearby_volunteers INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแจ้งเหตุ SOS'; END IF;

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบบัญชีผู้ใช้'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.community_user_sanctions s
    WHERE s.is_active = TRUE
      AND s.sanction_type = 'sos_false_alarm_ban'
      AND (s.banned_until IS NULL OR s.banned_until > NOW())
      AND (
        s.user_id = v_uid
        OR (p_device_id IS NOT NULL AND s.device_id = p_device_id)
        OR (v_user.phone IS NOT NULL AND s.phone = v_user.phone)
      )
  ) THEN
    RAISE EXCEPTION 'บัญชีหรืออุปกรณ์นี้ถูกระงับสิทธิ์ใช้งาน SOS เนื่องจากการแจ้งเหตุเท็จ (กฎข้อ 43)';
  END IF;

  IF NOT public.fn_phase2_is_feature_enabled(v_flag_key, p_province_code, p_district_code) THEN
    RAISE EXCEPTION 'ระบบแจ้งเหตุฉุกเฉินยังไม่เปิดให้บริการในพื้นที่นี้';
  END IF;

  IF v_clean_desc = '' AND v_clean_photo IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุรายละเอียดเหตุการณ์หรือถ่ายภาพอย่างน้อย 1 อย่างก่อนส่ง SOS (กฎข้อ 31/34)';
  END IF;

  v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;
  v_code := 'SOS-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');

  INSERT INTO public.sos_incidents (
    incident_code, reporter_user_id, reporter_phone, reporter_device_id,
    incident_kind, is_bystander, is_silent_mode,
    description, photo_path, vehicle_count_estimate, injured_count_estimate,
    province_code, district_code, address_text, lat, lng, location_geog,
    search_radius_meters, ai_triage_status, ai_severity,
    ai_summary_th, voice_brief_th, pdpa_expires_at
  ) VALUES (
    v_code, v_uid, v_user.phone, NULLIF(btrim(COALESCE(p_device_id, '')), ''),
    COALESCE(NULLIF(p_incident_kind, ''), 'accident'),
    COALESCE(p_is_bystander, FALSE),
    COALESCE(p_is_silent_mode, FALSE),
    v_clean_desc, v_clean_photo, p_vehicle_count_estimate, p_injured_count_estimate,
    COALESCE(p_province_code, ''), COALESCE(p_district_code, ''), COALESCE(p_address_text, ''),
    p_lat, p_lng, v_point,
    10000, 'fallback_direct',
    CASE WHEN COALESCE(p_injured_count_estimate, 0) >= 2 THEN 'critical' ELSE 'high' END,
    COALESCE(NULLIF(v_clean_desc, ''), 'แจ้งเหตุฉุกเฉินพร้อมภาพถ่ายจากจุดเกิดเหตุ'),
    'แจ้งเหตุฉุกเฉินดำริ บริเวณ ' || COALESCE(NULLIF(p_address_text, ''), 'พิกัด GPS ผู้แจ้ง'),
    NOW() + INTERVAL '90 days'
  )
  RETURNING id INTO v_incident_id;

  -- Record initial GPS point
  INSERT INTO public.sos_location_tracks (incident_id, user_id, lat, lng)
  VALUES (v_incident_id, v_uid, p_lat, p_lng);

  SELECT COUNT(*)::int INTO v_nearby_volunteers
  FROM public.community_providers cp
  WHERE cp.verification_status = 'approved'
    AND cp.is_online = TRUE
    AND cp.provider_kind IN ('rescue_volunteer', 'both')
    AND cp.base_geog IS NOT NULL
    AND extensions.ST_DWithin(cp.base_geog, v_point, 10000);

  RETURN jsonb_build_object(
    'id', v_incident_id,
    'incident_code', v_code,
    'nearby_online_volunteers', v_nearby_volunteers
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sos_expand_radius_if_due(p_incident_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_sos RECORD;
  v_elapsed DOUBLE PRECISION;
  v_expanded BOOLEAN := FALSE;
  v_nearby INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;
  IF v_sos.reporter_user_id <> v_uid AND NOT public.fn_my_role() = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์อัปเดตเคส SOS นี้';
  END IF;

  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_sos.created_at));
  IF v_sos.status = 'open' AND v_elapsed >= 120 AND v_sos.search_radius_meters < 30000 THEN
    UPDATE public.sos_incidents
    SET search_radius_meters = 30000,
        expanded_at = NOW(),
        admin_alerted_timeout_at = COALESCE(admin_alerted_timeout_at, NOW())
    WHERE id = v_sos.id;
    v_expanded := TRUE;
  END IF;

  SELECT COUNT(*)::int INTO v_nearby
  FROM public.community_providers cp
  WHERE cp.verification_status = 'approved'
    AND cp.is_online = TRUE
    AND cp.provider_kind IN ('rescue_volunteer', 'both')
    AND cp.base_geog IS NOT NULL
    AND v_sos.location_geog IS NOT NULL
    AND extensions.ST_DWithin(cp.base_geog, v_sos.location_geog, CASE WHEN v_expanded THEN 30000 ELSE v_sos.search_radius_meters END);

  RETURN jsonb_build_object(
    'expanded', v_expanded,
    'search_radius_meters', CASE WHEN v_expanded THEN 30000 ELSE v_sos.search_radius_meters END,
    'nearby_online_volunteers', v_nearby
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sos_responder_action(
  p_incident_id BIGINT,
  p_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_sos RECORD;
  v_is_volunteer BOOLEAN := FALSE;
  v_resp_sec INTEGER;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.community_providers cp
    WHERE cp.user_id = v_uid
      AND cp.verification_status = 'approved'
      AND cp.provider_kind IN ('rescue_volunteer', 'both')
  ) INTO v_is_volunteer;

  IF NOT v_is_volunteer AND public.fn_my_role() <> 'admin'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะอาสาสมัครกู้ชีพที่ผ่านการอนุมัติแล้วเท่านั้นที่ตอบรับเคส SOS ได้';
  END IF;

  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;

  IF p_action = 'accept' THEN
    IF v_sos.status <> 'open' THEN
      RAISE EXCEPTION 'เคสนี้ถูกรับงานหรือปิดไปแล้ว';
    END IF;
    UPDATE public.sos_incidents
    SET status = 'accepted',
        responder_user_id = v_uid,
        accepted_at = NOW()
    WHERE id = v_sos.id;
  ELSIF p_action = 'arrive' THEN
    IF v_sos.responder_user_id <> v_uid AND public.fn_my_role() <> 'admin'::public.user_role THEN
      RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้';
    END IF;
    v_resp_sec := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int);
    UPDATE public.sos_incidents
    SET status = 'arrived',
        arrived_at = NOW(),
        response_seconds = v_resp_sec
    WHERE id = v_sos.id;
  ELSIF p_action = 'resolve' THEN
    IF v_sos.responder_user_id <> v_uid AND public.fn_my_role() <> 'admin'::public.user_role THEN
      RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้';
    END IF;
    UPDATE public.sos_incidents
    SET status = 'resolved',
        resolved_at = NOW(),
        response_seconds = COALESCE(response_seconds, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int))
    WHERE id = v_sos.id;
  ELSIF p_action = 'false_alarm' THEN
    IF v_sos.responder_user_id <> v_uid AND public.fn_my_role() <> 'admin'::public.user_role THEN
      RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้';
    END IF;
    UPDATE public.sos_incidents
    SET status = 'false_alarm',
        resolved_at = NOW(),
        legal_hold = TRUE
    WHERE id = v_sos.id;
  ELSE
    RAISE EXCEPTION 'คำสั่งไม่ถูกต้อง';
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'action', p_action);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sos_cancel_after_call(
  p_incident_id BIGINT,
  p_called_responder_directly BOOLEAN,
  p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_sos RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND OR v_sos.reporter_user_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบเคส SOS ของคุณ';
  END IF;
  IF v_sos.status IN ('resolved', 'cancelled', 'false_alarm') THEN
    RAISE EXCEPTION 'เคสนี้ปิดไปแล้ว';
  END IF;
  IF v_sos.status IN ('accepted', 'arrived') AND COALESCE(p_called_responder_directly, FALSE) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'มีอาสาสมัครกำลังเข้าช่วยเหลือ กรุณากดโทรตรงติดต่อผู้รับเคสก่อนยืนยันยกเลิก (กฎข้อ 31)';
  END IF;

  UPDATE public.sos_incidents
  SET status = 'cancelled',
      cancelled_via_direct_call = COALESCE(p_called_responder_directly, FALSE),
      cancel_reason = COALESCE(p_reason, ''),
      resolved_at = NOW()
  WHERE id = v_sos.id;

  RETURN jsonb_build_object('status', 'cancelled');
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sos_push_location_track(
  p_incident_id BIGINT,
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_accuracy_meters DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_sos RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;
  IF v_sos.status NOT IN ('open', 'accepted', 'arrived') THEN
    RETURN jsonb_build_object('stopped', TRUE, 'reason', 'incident_closed');
  END IF;
  IF v_sos.reporter_user_id <> v_uid AND v_sos.responder_user_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์อัปเดตพิกัดของเคสนี้';
  END IF;

  INSERT INTO public.sos_location_tracks (incident_id, user_id, lat, lng, accuracy_meters)
  VALUES (v_sos.id, v_uid, p_lat, p_lng, p_accuracy_meters);

  IF v_sos.reporter_user_id = v_uid THEN
    UPDATE public.sos_incidents SET lat = p_lat, lng = p_lng WHERE id = v_sos.id;
  END IF;

  RETURN jsonb_build_object('stopped', FALSE);
END;
$$;

-- Helper read RPCs (server-enforced Blind Review & SOS Responder contact for Rule 31/30)
CREATE OR REPLACE FUNCTION public.fn_community_get_agreement_detail(p_agreement_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_cust RECORD;
  v_prov RECORD;
  v_both_reviewed BOOLEAN := FALSE;
  v_is_admin BOOLEAN := (public.fn_my_role() = 'admin'::public.user_role);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบข้อตกลงงาน'; END IF;
  IF v_ag.customer_id <> v_uid AND v_ag.provider_user_id <> v_uid AND NOT v_is_admin THEN
    RAISE EXCEPTION 'คุณไม่มีสิทธิ์ดูข้อตกลงงานนี้';
  END IF;

  SELECT id, full_name, phone INTO v_cust FROM public.users WHERE id = v_ag.customer_id;
  SELECT cp.id, cp.user_id, cp.display_name, cp.phone, cp.category, cp.starting_rate_baht, cp.rate_unit_label, cp.availability_status, cp.rating_avg
    INTO v_prov
  FROM public.community_providers cp WHERE cp.id = v_ag.provider_id;

  v_both_reviewed := (v_ag.customer_reviewed_at IS NOT NULL AND v_ag.provider_reviewed_at IS NOT NULL);

  RETURN jsonb_build_object(
    'agreement', jsonb_build_object(
      'id', v_ag.id,
      'agreement_no', v_ag.agreement_no,
      'customer_id', v_ag.customer_id,
      'provider_user_id', v_ag.provider_user_id,
      'provider_id', v_ag.provider_id,
      'category', v_ag.category,
      'is_emergency', v_ag.is_emergency,
      'scheduled_date', v_ag.scheduled_date,
      'agreed_price_note', v_ag.agreed_price_note,
      'customer_address_text', v_ag.customer_address_text,
      'customer_lat', v_ag.customer_lat,
      'customer_lng', v_ag.customer_lng,
      'platform_fee_baht', v_ag.platform_fee_baht,
      'dumri_coin_eligible', v_ag.dumri_coin_eligible,
      'status', v_ag.status,
      'provider_called_before_travel', v_ag.provider_called_before_travel,
      'before_photo_path', v_ag.before_photo_path,
      'after_photo_path', v_ag.after_photo_path,
      'customer_rating', CASE WHEN v_ag.customer_id = v_uid OR v_both_reviewed OR v_is_admin THEN v_ag.customer_rating ELSE NULL END,
      'customer_review', CASE WHEN v_ag.customer_id = v_uid OR v_both_reviewed OR v_is_admin THEN v_ag.customer_review ELSE NULL END,
      'customer_reviewed_at', v_ag.customer_reviewed_at,
      'provider_rating', CASE WHEN v_ag.provider_user_id = v_uid OR v_both_reviewed OR v_is_admin THEN v_ag.provider_rating ELSE NULL END,
      'provider_review', CASE WHEN v_ag.provider_user_id = v_uid OR v_both_reviewed OR v_is_admin THEN v_ag.provider_review ELSE NULL END,
      'provider_reviewed_at', v_ag.provider_reviewed_at,
      'deposit_violation_reported', v_ag.deposit_violation_reported,
      'accepted_at', v_ag.accepted_at,
      'work_submitted_at', v_ag.work_submitted_at,
      'completed_at', v_ag.completed_at,
      'created_at', v_ag.created_at
    ),
    'customer', jsonb_build_object('id', v_cust.id, 'full_name', v_cust.full_name, 'phone', v_cust.phone),
    'provider', jsonb_build_object(
      'id', v_prov.id,
      'user_id', v_prov.user_id,
      'display_name', v_prov.display_name,
      'phone', v_prov.phone,
      'category', v_prov.category,
      'starting_rate_baht', v_prov.starting_rate_baht,
      'rate_unit_label', v_prov.rate_unit_label,
      'availability_status', v_prov.availability_status,
      'rating_avg', v_prov.rating_avg
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sos_get_incident_detail(p_incident_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_sos RECORD;
  v_resp_name TEXT := NULL;
  v_resp_phone TEXT := NULL;
  v_is_volunteer BOOLEAN := FALSE;
  v_tracks JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.community_providers cp
    WHERE cp.user_id = v_uid
      AND cp.verification_status = 'approved'
      AND cp.provider_kind IN ('rescue_volunteer', 'both')
  ) INTO v_is_volunteer;

  IF v_sos.reporter_user_id <> v_uid
     AND v_sos.responder_user_id IS DISTINCT FROM v_uid
     AND public.fn_my_role() <> 'admin'::public.user_role
     AND NOT (v_is_volunteer AND v_sos.status IN ('open', 'accepted', 'arrived') AND v_sos.incident_kind = 'accident') THEN
    RAISE EXCEPTION 'คุณไม่มีสิทธิ์เข้าถึงเคส SOS นี้';
  END IF;

  IF v_sos.responder_user_id IS NOT NULL THEN
    SELECT COALESCE(cp.display_name, u.full_name), COALESCE(cp.phone, u.phone)
      INTO v_resp_name, v_resp_phone
    FROM public.users u
    LEFT JOIN public.community_providers cp ON cp.user_id = u.id
    WHERE u.id = v_sos.responder_user_id;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'user_id', t.user_id,
    'lat', t.lat,
    'lng', t.lng,
    'accuracy_meters', t.accuracy_meters,
    'recorded_at', t.recorded_at
  ) ORDER BY t.recorded_at DESC), '[]'::jsonb)
  INTO v_tracks
  FROM (SELECT * FROM public.sos_location_tracks WHERE incident_id = v_sos.id ORDER BY recorded_at DESC LIMIT 80) t;

  RETURN jsonb_build_object(
    'incident', to_jsonb(v_sos) - 'location_geog',
    'responder_name', v_resp_name,
    'responder_phone', v_resp_phone,
    'tracks', v_tracks
  );
END;
$$;

-- 9) RPCs — DUMRI BACK Admin Oversight
CREATE OR REPLACE FUNCTION public.fn_admin_list_community_providers(p_status TEXT DEFAULT NULL)
RETURNS TABLE (
  id BIGINT,
  user_id BIGINT,
  provider_kind TEXT,
  category TEXT,
  display_name TEXT,
  phone TEXT,
  base_address_text TEXT,
  province_code TEXT,
  district_code TEXT,
  starting_rate_baht NUMERIC,
  verification_status TEXT,
  reused_rider_kyc BOOLEAN,
  id_card_photo_path TEXT,
  selfie_photo_path TEXT,
  training_cert_path TEXT,
  no_deposit_pledge_accepted BOOLEAN,
  nominee_flagged BOOLEAN,
  nominee_flag_note TEXT,
  deposit_reports_count BIGINT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin_uid BIGINT := public.fn_assert_admin_permission('users.verify');
BEGIN
  RETURN QUERY
  SELECT
    cp.id, cp.user_id, cp.provider_kind, cp.category, cp.display_name, cp.phone,
    cp.base_address_text, cp.province_code, cp.district_code, cp.starting_rate_baht,
    cp.verification_status, cp.reused_rider_kyc, cp.id_card_photo_path, cp.selfie_photo_path,
    cp.training_cert_path, cp.no_deposit_pledge_accepted, cp.nominee_flagged, cp.nominee_flag_note,
    (SELECT COUNT(*) FROM public.community_job_agreements a WHERE a.provider_id = cp.id AND a.deposit_violation_reported = TRUE) AS deposit_reports_count,
    cp.created_at
  FROM public.community_providers cp
  WHERE (p_status IS NULL OR p_status = 'all' OR cp.verification_status = p_status)
  ORDER BY
    CASE cp.verification_status WHEN 'pending' THEN 0 WHEN 'banned_deposit_violation' THEN 1 ELSE 2 END,
    cp.created_at DESC
  LIMIT 150;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_admin_review_community_provider(
  p_provider_id BIGINT,
  p_decision TEXT,
  p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin_uid BIGINT := public.fn_assert_admin_permission('users.verify');
  v_cp RECORD;
  v_old_id_photo TEXT;
BEGIN
  SELECT * INTO v_cp FROM public.community_providers WHERE id = p_provider_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบโปรไฟล์ผู้ให้บริการ'; END IF;
  v_old_id_photo := v_cp.id_card_photo_path;

  IF p_decision = 'approve' THEN
    -- Rule 16A: Purge id_card_photo_path immediately upon approval; keep only SHA-256 national_id_hash
    UPDATE public.community_providers
    SET verification_status = 'approved',
        id_card_photo_path = NULL,
        approved_by = v_admin_uid,
        approved_at = NOW(),
        rejection_reason = NULL
    WHERE id = v_cp.id;

    INSERT INTO public.notifications (user_id, title, body)
    VALUES (v_cp.user_id, 'อนุมัติโปรไฟล์บริการชุมชน/อาสาแล้ว', 'คุณสามารถเปิดสวิตช์ออนไลน์รับงานได้ทันที และระบบได้ลบรูปบัตรประชาชนออกเพื่อความปลอดภัยแล้ว');
  ELSIF p_decision = 'reject' THEN
    UPDATE public.community_providers
    SET verification_status = 'rejected',
        rejection_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'เอกสารยังไม่ชัดเจน กรุณาส่งใหม่')
    WHERE id = v_cp.id;

    INSERT INTO public.notifications (user_id, title, body)
    VALUES (v_cp.user_id, 'โปรไฟล์ไม่ผ่านการตรวจสอบ', COALESCE(NULLIF(btrim(p_reason), ''), 'กรุณาแก้ไขเอกสารและส่งตรวจสอบใหม่'));
  ELSIF p_decision = 'ban_deposit' THEN
    -- Rule 24: Permanent ban & immediate account deletion/suspension for deposit extortion
    UPDATE public.community_providers
    SET verification_status = 'banned_deposit_violation',
        is_online = FALSE,
        id_card_photo_path = NULL,
        rejection_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'ละเมิดกฎเหล็กห้ามเก็บเงินมัดจำล่วงหน้า (ข้อ 24)')
    WHERE id = v_cp.id;

    INSERT INTO public.community_user_sanctions (
      user_id, phone, sanction_type, reason, strike_count, banned_until, is_active, created_by
    ) VALUES (
      v_cp.user_id, v_cp.phone, 'deposit_permanent_ban',
      COALESCE(NULLIF(btrim(p_reason), ''), 'เรียกเก็บมัดจำล่วงหน้า (ฝ่าฝืนกฎข้อ 24)'),
      1, NULL, TRUE, v_admin_uid
    );
  ELSE
    RAISE EXCEPTION 'คำสั่งตรวจสอบไม่ถูกต้อง';
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'deleted_id_card_photo_path', CASE WHEN p_decision IN ('approve', 'ban_deposit') THEN v_old_id_photo ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_admin_sos_oversight_list(p_status TEXT DEFAULT NULL)
RETURNS TABLE (
  id BIGINT,
  incident_code TEXT,
  reporter_user_id BIGINT,
  reporter_phone TEXT,
  reporter_device_id TEXT,
  incident_kind TEXT,
  is_bystander BOOLEAN,
  is_silent_mode BOOLEAN,
  description TEXT,
  photo_path TEXT,
  vehicle_count_estimate INTEGER,
  injured_count_estimate INTEGER,
  address_text TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  search_radius_meters INTEGER,
  expanded_at TIMESTAMPTZ,
  admin_alerted_timeout_at TIMESTAMPTZ,
  ai_triage_status TEXT,
  ai_severity TEXT,
  ai_summary_th TEXT,
  status TEXT,
  responder_user_id BIGINT,
  accepted_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  response_seconds INTEGER,
  legal_hold BOOLEAN,
  pdpa_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin_uid BIGINT;
BEGIN
  SELECT u.id INTO v_admin_uid
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = TRUE
  LIMIT 1;

  IF v_admin_uid IS NULL THEN
    RAISE EXCEPTION 'forbidden: active admin access required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.id, s.incident_code, s.reporter_user_id, s.reporter_phone, s.reporter_device_id,
    s.incident_kind, s.is_bystander, s.is_silent_mode, s.description, s.photo_path,
    s.vehicle_count_estimate, s.injured_count_estimate, s.address_text, s.lat, s.lng,
    s.search_radius_meters, s.expanded_at, s.admin_alerted_timeout_at, s.ai_triage_status,
    s.ai_severity, s.ai_summary_th, s.status, s.responder_user_id, s.accepted_at,
    s.arrived_at, s.resolved_at, s.response_seconds, s.legal_hold, s.pdpa_expires_at,
    s.created_at
  FROM public.sos_incidents s
  WHERE (p_status IS NULL OR p_status = 'all' OR s.status = p_status)
  ORDER BY s.created_at DESC
  LIMIT 150;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_admin_sos_flag_false_alarm_ban(
  p_incident_id BIGINT,
  p_reason TEXT DEFAULT 'แจ้งเหตุเท็จ/ป่วนระบบ (กฎข้อ 43)'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin_uid BIGINT := public.fn_assert_admin_permission('complaints.manage');
  v_sos RECORD;
BEGIN
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;

  UPDATE public.sos_incidents
  SET status = 'false_alarm',
      resolved_at = COALESCE(resolved_at, NOW()),
      legal_hold = TRUE
  WHERE id = v_sos.id;

  INSERT INTO public.community_user_sanctions (
    user_id, phone, device_id, sanction_type, reason, strike_count, banned_until, is_active, created_by
  ) VALUES (
    v_sos.reporter_user_id,
    v_sos.reporter_phone,
    v_sos.reporter_device_id,
    'sos_false_alarm_ban',
    COALESCE(NULLIF(btrim(p_reason), ''), 'แจ้งเหตุเท็จซ้ำ/ป่วนระบบฉุกเฉิน'),
    1,
    NULL,
    TRUE,
    v_admin_uid
  );

  RETURN jsonb_build_object('ok', TRUE, 'legal_hold', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_admin_purge_expired_sos_pdpa()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_deleted_count INTEGER := 0;
BEGIN
  IF NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: super_admin required for PDPA purge' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.sos_incidents
  WHERE legal_hold = FALSE
    AND pdpa_expires_at < NOW()
    AND status IN ('resolved', 'cancelled');

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
  RETURN v_deleted_count;
END;
$$;

-- 10) Least-Privilege Execution Grants (ZERO anon/PUBLIC access to SECURITY DEFINER RPCs)
REVOKE ALL ON FUNCTION public.fn_phase2_sync_point_geog() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_phase2_is_feature_enabled(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_register_or_update_provider(TEXT, TEXT, TEXT[], TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_toggle_online(BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_search_providers(DOUBLE PRECISION, DOUBLE PRECISION, TEXT, BOOLEAN, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_create_agreement(BIGINT, TEXT, BOOLEAN, DATE, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_provider_accept_job(BIGINT, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_provider_submit_work(BIGINT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_submit_blind_review(BIGINT, INTEGER, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_report_customer_no_show(BIGINT, DOUBLE PRECISION, DOUBLE PRECISION, BOOLEAN, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_report_deposit_violation(BIGINT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_sos_create_incident(TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_sos_expand_radius_if_due(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_sos_responder_action(BIGINT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_sos_cancel_after_call(BIGINT, BOOLEAN, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_sos_push_location_track(BIGINT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_community_get_agreement_detail(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_sos_get_incident_detail(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_admin_list_community_providers(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_admin_review_community_provider(BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_admin_sos_oversight_list(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_admin_sos_flag_false_alarm_ban(BIGINT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_admin_purge_expired_sos_pdpa() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_phase2_is_feature_enabled(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_register_or_update_provider(TEXT, TEXT, TEXT[], TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_toggle_online(BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_search_providers(DOUBLE PRECISION, DOUBLE PRECISION, TEXT, BOOLEAN, INTEGER, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_create_agreement(BIGINT, TEXT, BOOLEAN, DATE, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_provider_accept_job(BIGINT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_provider_submit_work(BIGINT, TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_submit_blind_review(BIGINT, INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_report_customer_no_show(BIGINT, DOUBLE PRECISION, DOUBLE PRECISION, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_report_deposit_violation(BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sos_create_incident(TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sos_expand_radius_if_due(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sos_responder_action(BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sos_cancel_after_call(BIGINT, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sos_push_location_track(BIGINT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_community_get_agreement_detail(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sos_get_incident_detail(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_community_providers(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_review_community_provider(BIGINT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_sos_oversight_list(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_sos_flag_false_alarm_ban(BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_purge_expired_sos_pdpa() TO authenticated;
