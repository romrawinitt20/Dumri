-- ============================================================================
-- Migration: v7.79 Enterprise 4-Pillar Security & Speed Upgrade (Pure SQL)
-- Inspired by enterprise SIEM/SOC architecture (0 AGPL code, 100% native Postgres)
--
-- Pillar 1: CCA Sec. 26 Legal Retention (90 days) + WORM Append-Only + SHA-256 Hash-Chain
--           - Immutable audit_logs & admin_audit_logs with advisory-locked linear SHA-256 chain
--           - 90-day WORM guard on security_rate_limit_blocks (zero hard-delete of users in DUMRI)
--           - 90-day retention alignment on auth_login_attempts & security_rate_limit_blocks
--           - Non-destructive Watchdog restore (audit-marker cutoff instead of DELETE)
--           - Super Admin verification RPC: public.fn_verify_audit_hash_chain(text)
-- Pillar 2: Flash Crowd & Inventory-Lock DoS Governor
--           - Cap concurrent unpaid checkout sessions (<= 3 per customer in 30m, bundle=1 session)
--           - Cap checkout burst (< 5 distinct sessions per customer in 2m)
--           - Enforced in BOTH fn_place_food_order_v2 (keeping v7.77 merchant_hours fix)
--             AND fn_place_multi_shop_food_order
-- Pillar 3: Sigma-Style Behavioral Threat Rules (S1-S5) in fn_run_cloud_watchdog_5m()
--           - S1: Unpaid inventory-lock DoS churn (>= 5 in 15m, 0 paid) -> auto-suspend non-admin
--           - S2: Auth brute-force / credential stuffing (>= 5 failing IDs/10m or >= 3 locked)
--           - S3: Wash-trading / coin-farming pair (>= 5/2h or >= 3 rapid <3m) -> alert ONLY
--           - S4: Sub-admin insider mutation burst (>= 20 actions/10m) -> critical alert ONLY
--           - S5: Continuous SHA-256 audit hash-chain integrity check -> critical tamper alert
--           - Expose additive hash_chain_integrity in fn_admin_get_cloud_watchdog_status()
-- Pillar 4: 12 High-Throughput Partial & Composite Indexes (< 5 ms hot paths at scale)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION 1: Audit Hash-Chain Columns, Pure SHA-256 Helper & Idempotent Backfill
-- ----------------------------------------------------------------------------
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS prev_hash text,
  ADD COLUMN IF NOT EXISTS entry_hash text;

-- Allow automated Cloud Watchdog (v7.74 + v7.79 Sigma S1) to log system actions with admin_id = NULL
-- while human admin actions retain their explicit admin_id
ALTER TABLE public.audit_logs
  ALTER COLUMN admin_id DROP NOT NULL;

ALTER TABLE public.admin_audit_logs
  ADD COLUMN IF NOT EXISTS prev_hash text,
  ADD COLUMN IF NOT EXISTS entry_hash text;

CREATE OR REPLACE FUNCTION public.fn_compute_audit_entry_hash(
  p_table text,
  p_id bigint,
  p_admin_id bigint,
  p_action text,
  p_target_type text,
  p_target_id bigint,
  p_payload_text text,
  p_created_at timestamptz,
  p_prev_hash text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT encode(
    pg_catalog.sha256(
      convert_to(
        COALESCE(p_table, '') || '|' ||
        COALESCE(p_id::text, '') || '|' ||
        COALESCE(p_admin_id::text, '') || '|' ||
        COALESCE(p_action, '') || '|' ||
        COALESCE(p_target_type, '') || '|' ||
        COALESCE(p_target_id::text, '') || '|' ||
        COALESCE(p_payload_text, '') || '|' ||
        to_char(
          COALESCE(p_created_at, '1970-01-01 00:00:00+00'::timestamptz) AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
        ) || '|' ||
        COALESCE(p_prev_hash, 'GENESIS'),
        'UTF8'
      )
    ),
    'hex'
  );
$function$;

REVOKE ALL ON FUNCTION public.fn_compute_audit_entry_hash(text, bigint, bigint, text, text, bigint, text, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compute_audit_entry_hash(text, bigint, bigint, text, text, bigint, text, timestamptz, text) TO authenticated, service_role;

-- Backfill existing rows sequentially in strict id ASC linear hash chain
-- (runs atomically in migration transaction BEFORE WORM triggers are attached)
DO $$
DECLARE
  v_prev text := 'GENESIS';
  v_hash text;
  r record;
BEGIN
  FOR r IN
    SELECT id, admin_id, action, target_type, target_id, old_value, new_value, ip_address, created_at
    FROM public.audit_logs
    ORDER BY id ASC
  LOOP
    v_hash := public.fn_compute_audit_entry_hash(
      'audit_logs',
      r.id,
      r.admin_id,
      r.action::text,
      r.target_type::text,
      r.target_id,
      COALESCE(r.old_value::text, '') || '|' || COALESCE(r.new_value::text, '') || '|' || COALESCE(r.ip_address::text, ''),
      r.created_at,
      v_prev
    );
    UPDATE public.audit_logs
    SET prev_hash = v_prev,
        entry_hash = v_hash
    WHERE id = r.id;
    v_prev := v_hash;
  END LOOP;

  v_prev := 'GENESIS';
  FOR r IN
    SELECT id, admin_id, action, target_type, target_id, details, created_at
    FROM public.admin_audit_logs
    ORDER BY id ASC
  LOOP
    v_hash := public.fn_compute_audit_entry_hash(
      'admin_audit_logs',
      r.id,
      r.admin_id,
      r.action::text,
      r.target_type::text,
      r.target_id,
      COALESCE(r.details, ''),
      r.created_at,
      v_prev
    );
    UPDATE public.admin_audit_logs
    SET prev_hash = v_prev,
        entry_hash = v_hash
    WHERE id = r.id;
    v_prev := v_hash;
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- SECTION 2: Linear Hash-Chain & WORM Append-Only Triggers (CCA Sec. 26)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_trg_audit_logs_hash_chain()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_prev text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('dumri_hash_chain_audit_logs'));
  -- Re-draw ID strictly inside the advisory lock so concurrent inserts never break id-order chain linkage
  NEW.id := nextval('public.audit_logs_id_seq'::regclass);
  NEW.created_at := COALESCE(NEW.created_at, now());

  SELECT entry_hash
    INTO v_prev
  FROM public.audit_logs
  ORDER BY id DESC
  LIMIT 1;

  NEW.prev_hash := COALESCE(NULLIF(v_prev, ''), 'GENESIS');
  NEW.entry_hash := public.fn_compute_audit_entry_hash(
    'audit_logs',
    NEW.id,
    NEW.admin_id,
    NEW.action::text,
    NEW.target_type::text,
    NEW.target_id,
    COALESCE(NEW.old_value::text, '') || '|' || COALESCE(NEW.new_value::text, '') || '|' || COALESCE(NEW.ip_address::text, ''),
    NEW.created_at,
    NEW.prev_hash
  );
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_audit_logs_hash_chain() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_trg_admin_audit_logs_hash_chain()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_prev text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('dumri_hash_chain_admin_audit_logs'));
  -- Re-draw ID strictly inside the advisory lock so concurrent inserts never break id-order chain linkage
  NEW.id := nextval('public.admin_audit_logs_id_seq'::regclass);
  NEW.created_at := COALESCE(NEW.created_at, now());

  SELECT entry_hash
    INTO v_prev
  FROM public.admin_audit_logs
  ORDER BY id DESC
  LIMIT 1;

  NEW.prev_hash := COALESCE(NULLIF(v_prev, ''), 'GENESIS');
  NEW.entry_hash := public.fn_compute_audit_entry_hash(
    'admin_audit_logs',
    NEW.id,
    NEW.admin_id,
    NEW.action::text,
    NEW.target_type::text,
    NEW.target_id,
    COALESCE(NEW.details, ''),
    NEW.created_at,
    NEW.prev_hash
  );
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_admin_audit_logs_hash_chain() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_trg_enforce_audit_worm()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'WORM_VIOLATION: Immutable audit log (%) cannot be modified or deleted (CCA Sec. 26)', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_enforce_audit_worm() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_hash_chain_audit_logs
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_audit_logs_hash_chain();

CREATE OR REPLACE TRIGGER trg_worm_audit_logs
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_enforce_audit_worm();

CREATE OR REPLACE TRIGGER trg_hash_chain_admin_audit_logs
  BEFORE INSERT ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_admin_audit_logs_hash_chain();

CREATE OR REPLACE TRIGGER trg_worm_admin_audit_logs
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_enforce_audit_worm();

-- Note: DUMRI never executes DELETE FROM public.users (strict soft-delete/anonymization).
-- This 90-day WORM trigger preserves all forensic security_rate_limit_blocks rows under CCA Sec. 26.
CREATE OR REPLACE FUNCTION public.fn_trg_enforce_90d_security_log_worm()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Allow ONLY FK ON DELETE SET NULL cascade if an account is ever purged directly
    IF NEW.user_id IS NULL
       AND OLD.user_id IS NOT NULL
       AND NEW.signal_type IS NOT DISTINCT FROM OLD.signal_type
       AND NEW.context IS NOT DISTINCT FROM OLD.context
       AND NEW.meta IS NOT DISTINCT FROM OLD.meta
       AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'WORM_VIOLATION: Security log (%) cannot be altered (CCA Sec. 26)', TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.created_at >= now() - interval '90 days' THEN
      RAISE EXCEPTION 'WORM_VIOLATION: Security log rows younger than 90 days cannot be deleted (CCA Sec. 26)'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_enforce_90d_security_log_worm() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_worm_security_rate_limit_blocks
  BEFORE UPDATE OR DELETE ON public.security_rate_limit_blocks
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_enforce_90d_security_log_worm();

-- ----------------------------------------------------------------------------
-- SECTION 3: Super Admin Hash-Chain Verification RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_verify_audit_hash_chain(p_table text DEFAULT 'all')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_mode text := lower(btrim(COALESCE(p_table, 'all')));
  v_prev text;
  v_expected text;
  r record;
  v_al_checked integer := 0;
  v_al_broken integer := 0;
  v_al_first_broken bigint := NULL;
  v_aal_checked integer := 0;
  v_aal_broken integer := 0;
  v_aal_first_broken bigint := NULL;
  v_ok boolean := true;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin required' USING ERRCODE = '42501';
  END IF;

  IF v_mode IN ('all', 'audit_logs') THEN
    v_prev := 'GENESIS';
    FOR r IN
      SELECT id, admin_id, action, target_type, target_id, old_value, new_value, ip_address, created_at, prev_hash, entry_hash
      FROM public.audit_logs
      ORDER BY id ASC
    LOOP
      v_al_checked := v_al_checked + 1;
      v_expected := public.fn_compute_audit_entry_hash(
        'audit_logs',
        r.id,
        r.admin_id,
        r.action::text,
        r.target_type::text,
        r.target_id,
        COALESCE(r.old_value::text, '') || '|' || COALESCE(r.new_value::text, '') || '|' || COALESCE(r.ip_address::text, ''),
        r.created_at,
        v_prev
      );
      IF r.prev_hash IS DISTINCT FROM v_prev OR r.entry_hash IS DISTINCT FROM v_expected THEN
        v_al_broken := v_al_broken + 1;
        IF v_al_first_broken IS NULL THEN
          v_al_first_broken := r.id;
        END IF;
      END IF;
      v_prev := COALESCE(r.entry_hash, v_expected);
    END LOOP;
  END IF;

  IF v_mode IN ('all', 'admin_audit_logs') THEN
    v_prev := 'GENESIS';
    FOR r IN
      SELECT id, admin_id, action, target_type, target_id, details, created_at, prev_hash, entry_hash
      FROM public.admin_audit_logs
      ORDER BY id ASC
    LOOP
      v_aal_checked := v_aal_checked + 1;
      v_expected := public.fn_compute_audit_entry_hash(
        'admin_audit_logs',
        r.id,
        r.admin_id,
        r.action::text,
        r.target_type::text,
        r.target_id,
        COALESCE(r.details, ''),
        r.created_at,
        v_prev
      );
      IF r.prev_hash IS DISTINCT FROM v_prev OR r.entry_hash IS DISTINCT FROM v_expected THEN
        v_aal_broken := v_aal_broken + 1;
        IF v_aal_first_broken IS NULL THEN
          v_aal_first_broken := r.id;
        END IF;
      END IF;
      v_prev := COALESCE(r.entry_hash, v_expected);
    END LOOP;
  END IF;

  v_ok := (v_al_broken = 0 AND v_aal_broken = 0);

  RETURN jsonb_build_object(
    'ok', v_ok,
    'checked_at', now(),
    'audit_logs', jsonb_build_object(
      'checked', v_al_checked,
      'broken', v_al_broken,
      'first_broken_id', v_al_first_broken
    ),
    'admin_audit_logs', jsonb_build_object(
      'checked', v_aal_checked,
      'broken', v_aal_broken,
      'first_broken_id', v_aal_first_broken
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_verify_audit_hash_chain(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_verify_audit_hash_chain(text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 4: 90-Day Retention Alignment & Non-Destructive Watchdog Restore
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_run_daily_db_maintenance()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cron_deleted int := 0;
  v_net_deleted int := 0;
  v_notif_deleted int := 0;
  v_login_attempts_deleted int := 0;
  v_print_jobs_deleted int := 0;
  v_webhook_logs_deleted int := 0;
  v_sos_tracks_deleted int := 0;
  v_laundry_logs_deleted int := 0;
  v_promo_views_deleted int := 0;
BEGIN
  BEGIN
    DELETE FROM cron.job_run_details WHERE start_time < now() - interval '3 days';
    GET DIAGNOSTICS v_cron_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    v_cron_deleted := -1;
  END;

  BEGIN
    DELETE FROM net._http_response WHERE created < now() - interval '3 days';
    GET DIAGNOSTICS v_net_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    v_net_deleted := -1;
  END;

  DELETE FROM public.notifications
  WHERE (COALESCE(is_read, false) = true AND COALESCE(read_at, created_at) < now() - interval '14 days')
     OR created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_notif_deleted = ROW_COUNT;

  -- CCA Sec. 26: retain authentication failure telemetry for 90 days (upgraded from 14d)
  DELETE FROM public.auth_login_attempts
  WHERE COALESCE(last_attempt_at, first_failed_at) < now() - interval '90 days';
  GET DIAGNOSTICS v_login_attempts_deleted = ROW_COUNT;

  DELETE FROM public.merchant_print_jobs
  WHERE status IN ('printed', 'completed', 'failed', 'cancelled')
    AND created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_print_jobs_deleted = ROW_COUNT;

  DELETE FROM public.merchant_pos_webhook_logs
  WHERE created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_webhook_logs_deleted = ROW_COUNT;

  DELETE FROM public.sos_location_tracks t
  WHERE t.recorded_at < now() - interval '14 days'
    AND NOT EXISTS (
      SELECT 1
      FROM public.sos_incidents si
      WHERE si.id = t.incident_id
        AND (COALESCE(si.legal_hold, false) = true OR si.status NOT IN ('resolved', 'cancelled'))
    );
  GET DIAGNOSTICS v_sos_tracks_deleted = ROW_COUNT;

  DELETE FROM public.laundry_status_logs l
  WHERE l.created_at < now() - interval '30 days'
    AND EXISTS (
      SELECT 1
      FROM public.laundry_orders lo
      WHERE lo.id = l.laundry_order_id
        AND lo.status IN ('completed', 'cancelled')
        AND COALESCE(lo.completed_at, lo.updated_at, lo.created_at) < now() - interval '30 days'
    );
  GET DIAGNOSTICS v_laundry_logs_deleted = ROW_COUNT;

  DELETE FROM public.merchant_promotion_views
  WHERE view_date_bkk < ((now() AT TIME ZONE 'Asia/Bangkok')::date - 30);
  GET DIAGNOSTICS v_promo_views_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'ran_at', now(),
    'deleted', jsonb_build_object(
      'cron_job_run_details', v_cron_deleted,
      'net_http_response', v_net_deleted,
      'notifications', v_notif_deleted,
      'auth_login_attempts', v_login_attempts_deleted,
      'merchant_print_jobs', v_print_jobs_deleted,
      'merchant_pos_webhook_logs', v_webhook_logs_deleted,
      'sos_location_tracks', v_sos_tracks_deleted,
      'laundry_status_logs', v_laundry_logs_deleted,
      'merchant_promotion_views', v_promo_views_deleted
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_run_daily_db_maintenance() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_run_daily_db_maintenance() TO service_role;

-- Non-destructive restore: preserves WORM security_rate_limit_blocks (90d legal evidence)
-- Watchdog ignores signals older than the latest WATCHDOG_ADMIN_RESTORE_USER audit timestamp
CREATE OR REPLACE FUNCTION public.fn_admin_resolve_watchdog_suspended_user(
  p_target_user_id bigint,
  p_decision text,
  p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_my_user_id();
  v_user record;
  v_clean_note text := left(btrim(COALESCE(p_note, '')), 400);
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_new_status public.user_status;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin required';
  END IF;

  IF p_target_user_id IS NULL OR p_target_user_id <= 0 THEN
    RAISE EXCEPTION 'Invalid target user ID';
  END IF;

  IF v_decision NOT IN ('restore_active', 'ban_permanent') THEN
    RAISE EXCEPTION 'Invalid decision: must be restore_active or ban_permanent';
  END IF;

  SELECT id, role, status, full_name, phone
    INTO v_user
  FROM public.users
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user not found';
  END IF;

  IF v_user.role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Cannot modify admin accounts through Watchdog resolver';
  END IF;

  IF v_decision = 'restore_active' THEN
    v_new_status := 'active'::public.user_status;

    UPDATE public.users
    SET status = v_new_status,
        updated_at = now()
    WHERE id = p_target_user_id;

    -- Keep security_rate_limit_blocks intact (90-day WORM evidence); Watchdog uses WATCHDOG_ADMIN_RESTORE_USER cutoff
    DELETE FROM public.security_watchdog_alerts
    WHERE alert_key = 'threat_user_' || p_target_user_id::text;

    INSERT INTO public.audit_logs (admin_id, action, target_type, target_id, old_value, new_value)
    VALUES (
      v_admin_id,
      'WATCHDOG_ADMIN_RESTORE_USER',
      'user',
      p_target_user_id,
      jsonb_build_object('status', v_user.status::text, 'role', v_user.role::text),
      jsonb_build_object('status', v_new_status::text, 'note', v_clean_note)
    );

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      p_target_user_id,
      'system'::public.notif_type,
      '✅ บัญชีของคุณกลับมาใช้งานได้ตามปกติแล้ว',
      CASE
        WHEN v_clean_note <> '' THEN 'ผู้ดูแลระบบได้ตรวจสอบและปลดล็อกบัญชีของคุณแล้ว: ' || v_clean_note
        ELSE 'ผู้ดูแลระบบได้ตรวจสอบและปลดล็อกบัญชีของคุณเรียบร้อยแล้ว'
      END,
      NULL,
      jsonb_build_object('event', 'watchdog_account_restored')
    );
  ELSE
    v_new_status := 'banned'::public.user_status;

    UPDATE public.users
    SET status = v_new_status,
        updated_at = now()
    WHERE id = p_target_user_id;

    UPDATE public.rider_profiles
    SET is_online = false
    WHERE user_id = p_target_user_id;

    UPDATE public.merchant_profiles
    SET is_open = false
    WHERE user_id = p_target_user_id;

    INSERT INTO public.audit_logs (admin_id, action, target_type, target_id, old_value, new_value)
    VALUES (
      v_admin_id,
      'WATCHDOG_ADMIN_BAN_USER',
      'user',
      p_target_user_id,
      jsonb_build_object('status', v_user.status::text, 'role', v_user.role::text),
      jsonb_build_object('status', v_new_status::text, 'note', v_clean_note, 'reason', COALESCE(NULLIF(v_clean_note, ''), 'admin_confirmed_ban'))
    );

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      p_target_user_id,
      'system'::public.notif_type,
      '🚫 บัญชีของคุณถูกระงับถาวร',
      CASE
        WHEN v_clean_note <> '' THEN 'ผู้ดูแลระบบยืนยันระงับบัญชีถาวร เนื่องจาก: ' || v_clean_note
        ELSE 'ผู้ดูแลระบบยืนยันระงับบัญชีถาวรเนื่องจากพบพฤติกรรมผิดเงื่อนไขการใช้งาน'
      END,
      NULL,
      jsonb_build_object('event', 'watchdog_account_banned')
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_target_user_id,
    'decision', v_decision,
    'new_status', v_new_status::text
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_resolve_watchdog_suspended_user(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_resolve_watchdog_suspended_user(bigint, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 5: Flash Crowd & Inventory-Lock DoS Governor
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_place_food_order_v2(
  p_merchant_id bigint,
  p_address_id bigint,
  p_items jsonb,
  p_payment_method public.payment_method,
  p_note text DEFAULT NULL::text,
  p_delivery_mode text DEFAULT 'delivery'::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text,
  p_scheduled_for timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_role public.user_role;
  v_user_phone TEXT;
  v_is_blacklisted BOOLEAN := false;
  v_unpaid_sessions INTEGER := 0;
  v_recent_order_burst INTEGER := 0;
  v_norm_user_phone TEXT;
  v_norm_addr_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_is_scheduled BOOLEAN := (p_scheduled_for IS NOT NULL);
  v_merchant_alert_at TIMESTAMPTZ := NULL;
  v_rider_dispatch_at TIMESTAMPTZ := NULL;
  v_sched_bkk TIMESTAMP;
  v_sched_dow SMALLINT;
  v_sched_min INT;
  v_mh_is_open BOOLEAN;
  v_mh_open_time TIME;
  v_mh_close_time TIME;
  v_eval_open BOOLEAN := false;
  v_eval_alert BOOLEAN := false;
  v_open_min INT;
  v_close_min INT;
  v_drop_lat NUMERIC;
  v_drop_lng NUMERIC;
  v_drop_addr TEXT;
  v_drop_detail TEXT;
  v_contact_phone TEXT;
  v_dist NUMERIC := 0;
  v_fee INTEGER := 0;
  v_sub NUMERIC;
  v_promo record;
  v_promo_id BIGINT := NULL;
  v_promo_discount NUMERIC := 0;
  v_promo_title TEXT := NULL;
  v_promo_gift TEXT := NULL;
  v_net_sub NUMERIC;
  v_final_note TEXT;
  v_pre_vat NUMERIC;
  v_vat_amt NUMERIC := 0;
  v_food_total NUMERIC;
  v_pf INTEGER;
  v_merch_pf NUMERIC := 2.00;
  v_fin_cfg JSONB := '{}'::jsonb;
  v_gp NUMERIC;
  v_gp_amt NUMERIC;
  v_merch_payout NUMERIC;
  v_ver INTEGER;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_oi_id BIGINT;
  it JSONB;
  v_price NUMERIC;
  v_name VARCHAR;
  v_qty INTEGER;
  v_extra NUMERIC;
  v_stock_payload JSONB;
  v_stock_res JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;
  SELECT u.role, u.phone INTO v_user_role, v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซื้อได้' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  -- [v7.79 Pillar 2] Flash Crowd & Inventory-Lock DoS Governor
  PERFORM pg_advisory_xact_lock(hashtext('order_burst:' || v_cust::text));
  IF p_payment_method <> 'cash'::public.payment_method THEN
    SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int
      INTO v_unpaid_sessions
    FROM public.orders o
    WHERE o.customer_id = v_cust
      AND o.status = 'pending_payment'::public.order_status
      AND o.placed_at >= now() - interval '30 minutes';
    IF v_unpaid_sessions >= 3 THEN
      RAISE EXCEPTION 'คุณมีคำสั่งซื้อรอชำระเงินค้างอยู่ % รายการ กรุณาชำระเงินหรือยกเลิกรายการเดิมก่อนสั่งซื้อเพิ่ม', v_unpaid_sessions
        USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int
    INTO v_recent_order_burst
  FROM public.orders o
  WHERE o.customer_id = v_cust
    AND o.placed_at >= now() - interval '2 minutes';
  IF v_recent_order_burst >= 5 THEN
    RAISE EXCEPTION 'ทำรายการสั่งซื้อถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
      USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF v_is_pickup AND p_payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์รับเองที่ร้านต้องชำระผ่านพร้อมเพย์ QR ล่วงหน้าเท่านั้น';
  END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;

  IF v_is_scheduled THEN
    IF p_scheduled_for < now() + INTERVAL '55 minutes' THEN
      RAISE EXCEPTION 'กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย 60 นาทีจากเวลาปัจจุบัน' USING ERRCODE = '22023';
    END IF;
    IF p_scheduled_for > now() + INTERVAL '72 hours' THEN
      RAISE EXCEPTION 'สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน 72 ชั่วโมง' USING ERRCODE = '22023';
    END IF;
    v_rider_dispatch_at := CASE WHEN v_is_pickup THEN NULL ELSE p_scheduled_for - INTERVAL '40 minutes' END;
    v_merchant_alert_at := p_scheduled_for - INTERVAL '55 minutes';

    v_sched_bkk := timezone('Asia/Bangkok', p_scheduled_for);
    v_sched_dow := EXTRACT(DOW FROM v_sched_bkk)::smallint;
    v_sched_min := EXTRACT(HOUR FROM v_sched_bkk)::int * 60 + EXTRACT(MINUTE FROM v_sched_bkk)::int;

    SELECT mh.is_open, mh.open_time, mh.close_time
      INTO v_mh_is_open, v_mh_open_time, v_mh_close_time
    FROM public.merchant_hours mh
    WHERE mh.merchant_id = p_merchant_id
      AND mh.weekday = v_sched_dow
    LIMIT 1;

    IF FOUND THEN
      IF NOT COALESCE(v_mh_is_open, true) THEN
        SELECT is_within_hours INTO v_eval_alert
        FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, v_merchant_alert_at)
        LIMIT 1;
        SELECT is_within_hours INTO v_eval_open
        FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, p_scheduled_for - INTERVAL '1 minute')
        LIMIT 1;
        IF NOT COALESCE(v_eval_alert, false) OR NOT COALESCE(v_eval_open, false) THEN
          RAISE EXCEPTION 'ร้านค้าปิดทำการในวันและเวลาที่เลือก กรุณาเลือกวันหรือเวลานัดรับอื่น' USING ERRCODE = '22023';
        END IF;
      ELSE
        v_open_min := EXTRACT(HOUR FROM v_mh_open_time)::int * 60 + EXTRACT(MINUTE FROM v_mh_open_time)::int;
        v_close_min := EXTRACT(HOUR FROM v_mh_close_time)::int * 60 + EXTRACT(MINUTE FROM v_mh_close_time)::int;
        IF v_open_min = v_close_min THEN
          -- Equal open/close (e.g. 00:00 - 00:00) = 24h shop
          NULL;
        ELSIF v_close_min > v_open_min THEN
          IF v_sched_min < (v_open_min + 55) THEN
            RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
          END IF;
          IF v_sched_min > v_close_min THEN
            RAISE EXCEPTION 'เวลานัดรับเกินเวลาปิดทำการของร้าน กรุณาเลือกเวลานัดรับภายในเวลาเปิดร้าน' USING ERRCODE = '22023';
          END IF;
        ELSE
          -- Overnight schedule (e.g. 18:00 - 02:00 or 08:00 - 00:00)
          SELECT is_within_hours INTO v_eval_alert
          FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, v_merchant_alert_at)
          LIMIT 1;
          SELECT is_within_hours INTO v_eval_open
          FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, p_scheduled_for - INTERVAL '1 minute')
          LIMIT 1;
          IF NOT COALESCE(v_eval_alert, false) OR NOT COALESCE(v_eval_open, false) THEN
            RAISE EXCEPTION 'เวลานัดรับต้องอยู่ในช่วงเวลาเปิดร้านและห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
          END IF;
        END IF;
      END IF;
    ELSE
      -- Default fallback matching client src/utils/scheduledOrder.ts (08:00 - 21:00)
      IF v_sched_min < (8 * 60 + 55) THEN
        RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
      END IF;
      IF v_sched_min > (21 * 60) THEN
        RAISE EXCEPTION 'เวลานัดรับเกินเวลาปิดทำการของร้าน กรุณาเลือกเวลานัดรับภายในเวลาเปิดร้าน' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key)
     AND NOT v_is_scheduled THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้';
  END IF;

  IF v_is_pickup THEN
    v_drop_lat := m.lat;
    v_drop_lng := m.lng;
    v_drop_addr := 'รับอาหารเองที่ร้าน: ' || COALESCE(m.shop_name, '');
    v_drop_detail := NULL;
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  ELSIF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat;
      v_drop_lng := a.lng;
      v_drop_addr := a.address_text;
      v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;

  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  IF v_drop_lat = 'NaN'::numeric OR v_drop_lng = 'NaN'::numeric
     OR v_drop_lat < -90 OR v_drop_lat > 90 OR v_drop_lng < -180 OR v_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);
  SELECT * INTO v_ban FROM public.banned_phones bp
   WHERE bp.is_banned = true
     AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
       OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);
  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN
      RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist USING ERRCODE = '22023';
    END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  -- Calculate subtotal BEFORE deducting stock so purchasing the final remaining unit (stock 1 -> 0) succeeds!
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'menu_item_id', (elem->>'item_id')::bigint,
    'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
  )), '[]'::jsonb) INTO v_stock_payload
  FROM jsonb_array_elements(p_items) AS elem
  WHERE (elem->>'item_id') ~ '^[0-9]+$'
    AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = p_merchant_id);

  v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
  IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
    RAISE EXCEPTION '%', COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ') USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(p_merchant_id, p_items, v_sub) LIMIT 1;
  IF FOUND THEN
    v_promo_id := v_promo.promotion_id;
    v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
    v_promo_title := v_promo.promo_title;
    v_promo_gift := v_promo.free_item_name;
  END IF;
  v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);
  v_pf := public.fn_platform_fee(v_net_sub);

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
      INTO v_fin_cfg
    FROM public.app_settings
    WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_fin_cfg := '{}'::jsonb;
  END;

  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN
    v_merch_pf := 0;
  ELSE
    v_merch_pf := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00));
  END IF;

  IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
    IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
      v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2);
      v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2);
      v_food_total := v_net_sub;
    ELSE
      v_pre_vat := v_net_sub;
      v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2);
      v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
    END IF;
  ELSE
    v_pre_vat := v_net_sub;
    v_vat_amt := 0;
    v_food_total := v_net_sub;
  END IF;

  v_total := ROUND(v_food_total + v_fee + v_pf, 2);
  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf, 2));
  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  v_final_note := NULLIF(trim(COALESCE(p_note, '')), '');
  IF v_promo_gift IS NOT NULL THEN
    v_final_note := CASE
      WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
      ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
    END;
  END IF;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, delivery_mode, status,
    pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee, total_amount,
    gp_percent, gp_amount, merchant_payout, rider_payout, payment_method, payment_status, note,
    vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
    merchant_tax_id, merchant_tax_name, merchant_tax_branch,
    is_scheduled, scheduled_for, merchant_alert_at, rider_dispatch_at,
    merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_net_sub, v_pf, v_merch_pf, v_total,
    v_gp, v_gp_amt, v_merch_payout, v_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
    v_is_scheduled, p_scheduled_for, v_merchant_alert_at, v_rider_dispatch_at,
    v_promo_id, v_promo_discount, v_promo_title, v_promo_gift
  ) RETURNING id INTO v_order_id;

  IF v_promo_id IS NOT NULL THEN
    PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
    UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id;
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::BIGINT AND mi.merchant_id = p_merchant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;
    v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::INTEGER, 1)));
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

    INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES (v_order_id, (it->>'item_id')::BIGINT, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;

  IF v_status = 'placed'::public.order_status THEN
    IF v_is_scheduled THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        '📅 มีออเดอร์สั่งล่วงหน้าใหม่',
        'นัดรับ ' || to_char(p_scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') || ' น. (ระบบจะแจ้งเตือนให้เริ่มทำเวลา ' || to_char(v_merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.) • ฿' || round(v_food_total)::TEXT,
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_scheduled_booked',
          'order_id', v_order_id,
          'is_scheduled', true,
          'scheduled_for', p_scheduled_for,
          'merchant_alert_at', v_merchant_alert_at,
          'total_amount', v_total,
          'subtotal', v_net_sub,
          'target_app_variant', 'merchant'
        )
      );
    ELSE
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_cash',
          'order_id', v_order_id,
          'total_amount', v_total,
          'subtotal', v_net_sub,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;
  END IF;

  RETURN v_order_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_food_order_v2(
  bigint,
  bigint,
  jsonb,
  public.payment_method,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  text,
  timestamp with time zone
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_place_food_order_v2(
  bigint,
  bigint,
  jsonb,
  public.payment_method,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  text,
  timestamp with time zone
) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_place_multi_shop_food_order(
  p_shops jsonb,
  p_address_id bigint,
  p_payment_method public.payment_method,
  p_note text DEFAULT NULL::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  v_user_role public.user_role;
  v_user_phone text;
  v_is_blacklisted boolean := false;
  v_unpaid_sessions integer := 0;
  v_recent_order_burst integer := 0;
  v_norm_user_phone text;
  v_norm_addr_phone text;
  v_ban public.banned_phones%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_drop_lat numeric;
  v_drop_lng numeric;
  v_drop_addr text;
  v_drop_detail text;
  v_contact_phone text;
  v_shop_cnt integer;
  v_bundle_group_id text;
  v_ver integer;
  v_fin_cfg jsonb := '{}'::jsonb;
  v_merch_pf_cfg numeric := 2.00;
  v_status public.order_status;

  v_visited bigint[] := '{}'::bigint[];
  v_ordered_mids bigint[] := '{}'::bigint[];
  v_cur_lat numeric := NULL;
  v_cur_lng numeric := NULL;
  v_best_mid bigint;
  v_cand record;

  v_first_lat numeric;
  v_first_lng numeric;
  v_last_lat numeric;
  v_last_lng numeric;
  v_base_dist numeric;
  v_base_fee integer;

  v_idx integer;
  v_mid bigint;
  v_shop_elem jsonb;
  v_items jsonb;
  v_shop_note text;
  m public.merchant_profiles%ROWTYPE;
  v_dist_to_cust numeric;
  v_hop_dist numeric;
  v_hop_fee integer;
  v_pf integer;
  v_sub numeric;
  v_promo record;
  v_promo_id bigint;
  v_promo_discount numeric;
  v_promo_title text;
  v_promo_gift text;
  v_net_sub numeric;
  v_pre_vat numeric;
  v_vat_amt numeric;
  v_food_total numeric;
  v_gp numeric;
  v_gp_amt numeric;
  v_merch_payout numeric;
  v_sub_total_amt numeric;
  v_final_note text;
  v_stock_payload jsonb;
  v_stock_res jsonb;

  v_grand_total numeric := 0;
  v_total_delivery_fee integer := 0;
  v_total_food_amount numeric := 0;
  v_order_id bigint;
  v_primary_order_id bigint := NULL;
  v_order_ids bigint[] := '{}'::bigint[];
  v_stops_out jsonb := '[]'::jsonb;
  v_oi_id bigint;
  it jsonb;
  v_name varchar;
  v_price numeric;
  v_qty integer;
  v_extra numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.role, u.phone INTO v_user_role, v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซื้อได้' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  -- [v7.79 Pillar 2] Flash Crowd & Inventory-Lock DoS Governor (1 bundle = 1 session)
  PERFORM pg_advisory_xact_lock(hashtext('order_burst:' || v_cust::text));
  IF p_payment_method <> 'cash'::public.payment_method THEN
    SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int
      INTO v_unpaid_sessions
    FROM public.orders o
    WHERE o.customer_id = v_cust
      AND o.status = 'pending_payment'::public.order_status
      AND o.placed_at >= now() - interval '30 minutes';
    IF v_unpaid_sessions >= 3 THEN
      RAISE EXCEPTION 'คุณมีคำสั่งซื้อรอชำระเงินค้างอยู่ % รายการ กรุณาชำระเงินหรือยกเลิกรายการเดิมก่อนสั่งซื้อเพิ่ม', v_unpaid_sessions
        USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int
    INTO v_recent_order_burst
  FROM public.orders o
  WHERE o.customer_id = v_cust
    AND o.placed_at >= now() - interval '2 minutes';
  IF v_recent_order_burst >= 5 THEN
    RAISE EXCEPTION 'ทำรายการสั่งซื้อถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
      USING ERRCODE = '42501';
  END IF;

  IF p_shops IS NULL OR jsonb_typeof(p_shops) <> 'array' THEN
    RAISE EXCEPTION 'รูปแบบรายการร้านค้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  v_shop_cnt := jsonb_array_length(p_shops);
  IF v_shop_cnt < 1 OR v_shop_cnt > 5 THEN
    RAISE EXCEPTION 'สามารถเลือกซื้ออาหาร/สินค้าได้ตั้งแต่ 1 ถึงสูงสุด 5 ร้านค้าต่อครั้งเท่านั้น' USING ERRCODE = '22023';
  END IF;

  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกพร้อมเพย์ QR หรือเงินสด';
  END IF;

  IF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat;
      v_drop_lng := a.lng;
      v_drop_addr := a.address_text;
      v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;

  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  IF v_drop_lat = 'NaN'::numeric OR v_drop_lng = 'NaN'::numeric
     OR v_drop_lat < -90 OR v_drop_lat > 90 OR v_drop_lng < -180 OR v_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);
  SELECT * INTO v_ban FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  IF (
    SELECT COUNT(DISTINCT (elem->>'merchant_id')::bigint)
    FROM jsonb_array_elements(p_shops) elem
    WHERE (elem->>'merchant_id') ~ '^[0-9]+$'
  ) <> v_shop_cnt THEN
    RAISE EXCEPTION 'พบร้านค้าซ้ำกันหรือรหัสร้านค้าไม่ถูกต้องในชุดคำสั่งซื้อ' USING ERRCODE = '22023';
  END IF;

  FOR v_cand IN
    SELECT
      (elem->>'merchant_id')::bigint AS mid,
      elem->'items' AS items,
      ord::int AS orig_idx
    FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
  LOOP
    IF v_cand.mid = v_cust THEN
      RAISE EXCEPTION 'ไม่สามารถสั่งซื้อสินค้าจากร้านค้าของตนเองได้' USING ERRCODE = '42501';
    END IF;
    IF v_cand.items IS NULL OR jsonb_typeof(v_cand.items) <> 'array' OR jsonb_array_length(v_cand.items) = 0 THEN
      RAISE EXCEPTION 'มีร้านค้าที่ยังไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_cand.mid;
    IF NOT FOUND OR NOT m.is_verified THEN
      RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน (ID %)', v_cand.mid USING ERRCODE = '22023';
    END IF;
    IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key) THEN
      RAISE EXCEPTION 'ร้าน "%" ปิดทำการชั่วคราวแล้ว กรุณานำออกจากตะกร้าพ่วงหรือเลือกร้านที่เปิดอยู่', COALESCE(m.shop_name, '#' || m.user_id::text)
        USING ERRCODE = '22023';
    END IF;
    IF m.lat IS NULL OR m.lng IS NULL THEN
      RAISE EXCEPTION 'ร้าน "%" ยังไม่ได้ปักหมุดพิกัดร้านค้า ไม่สามารถคำนวณระยะทางพ่วงได้', COALESCE(m.shop_name, '#' || m.user_id::text)
        USING ERRCODE = '22023';
    END IF;
    v_dist_to_cust := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist_to_cust > 25.0 THEN
      RAISE EXCEPTION 'ร้าน "%" อยู่นอกพื้นที่จัดส่ง 25 กม. (ห่าง % กม.)', COALESCE(m.shop_name, '#' || m.user_id::text), v_dist_to_cust
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT mp.user_id, mp.lat, mp.lng
    INTO v_best_mid, v_cur_lat, v_cur_lng
  FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
  JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
  ORDER BY public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC, ord ASC
  LIMIT 1;

  v_ordered_mids := array_append(v_ordered_mids, v_best_mid);
  v_visited := array_append(v_visited, v_best_mid);
  v_first_lat := v_cur_lat;
  v_first_lng := v_cur_lng;
  v_last_lat := v_cur_lat;
  v_last_lng := v_cur_lng;

  WHILE cardinality(v_ordered_mids) < v_shop_cnt LOOP
    FOR v_cand IN
      SELECT
        mp.user_id AS mid,
        mp.lat,
        mp.lng
      FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
      JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
      WHERE NOT (mp.user_id = ANY(v_visited))
      ORDER BY
        public.fn_distance_km(v_cur_lat, v_cur_lng, mp.lat, mp.lng) ASC,
        public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC,
        ord ASC
      LIMIT 1
    LOOP
      v_best_mid := v_cand.mid;
      v_cur_lat := v_cand.lat;
      v_cur_lng := v_cand.lng;
      v_last_lat := v_cand.lat;
      v_last_lng := v_cand.lng;
    END LOOP;

    v_ordered_mids := array_append(v_ordered_mids, v_best_mid);
    v_visited := array_append(v_visited, v_best_mid);
  END LOOP;

  v_ver := COALESCE((SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'), 1);
  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
      INTO v_fin_cfg
    FROM public.app_settings
    WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_fin_cfg := '{}'::jsonb;
  END;

  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN
    v_merch_pf_cfg := 0;
  ELSE
    v_merch_pf_cfg := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00));
  END IF;

  v_base_dist := GREATEST(
    public.fn_distance_km(v_first_lat, v_first_lng, v_drop_lat, v_drop_lng),
    public.fn_distance_km(v_last_lat, v_last_lng, v_drop_lat, v_drop_lng)
  );
  v_base_fee := public.fn_delivery_fee(v_base_dist, v_ver);

  v_bundle_group_id := CASE
    WHEN v_shop_cnt >= 2 THEN
      'DB' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || lpad(nextval('public.seq_bundle_group_no')::text, 6, '0')
    ELSE NULL
  END;

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  v_cur_lat := NULL;
  v_cur_lng := NULL;

  FOR v_idx IN 1..v_shop_cnt LOOP
    v_mid := v_ordered_mids[v_idx];

    SELECT elem INTO v_shop_elem
    FROM jsonb_array_elements(p_shops) elem
    WHERE (elem->>'merchant_id')::bigint = v_mid
    LIMIT 1;

    v_items := v_shop_elem->'items';
    v_shop_note := NULLIF(btrim(COALESCE(v_shop_elem->>'note', p_note, '')), '');

    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_mid;

    IF v_idx = 1 THEN
      v_hop_dist := 0;
      v_hop_fee := v_base_fee;
      v_pf := 2;
    ELSE
      v_hop_dist := public.fn_distance_km(v_cur_lat, v_cur_lng, m.lat, m.lng);
      IF v_hop_dist > 5.0 THEN
        RAISE EXCEPTION 'ร้าน "%" อยู่ห่างจากร้านก่อนหน้าเกินรัศมีสั่งพ่วง 5 กม. (ระยะจริง % กม.) กรุณาเลือกร้านในรัศมีไม่เกิน 5 กม.',
          COALESCE(m.shop_name, '#' || m.user_id::text), v_hop_dist
          USING ERRCODE = '22023';
      END IF;
      v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist);
      v_pf := 0;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(v_mid::text));

    -- Calculate subtotal BEFORE deducting stock so buying the final remaining unit (stock 1 -> 0) works cleanly!
    v_sub := public.fn_calc_subtotal(v_mid, v_items);

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'menu_item_id', (elem->>'item_id')::bigint,
      'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
    )), '[]'::jsonb)
      INTO v_stock_payload
    FROM jsonb_array_elements(v_items) AS elem
    WHERE (elem->>'item_id') ~ '^[0-9]+$'
      AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = v_mid);

    v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
    IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
      RAISE EXCEPTION 'ร้าน "%": %', COALESCE(m.shop_name, '#' || v_mid::text), COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ')
        USING ERRCODE = '22023';
    END IF;

    v_promo_id := NULL;
    v_promo_discount := 0;
    v_promo_title := NULL;
    v_promo_gift := NULL;

    SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(v_mid, v_items, v_sub) LIMIT 1;
    IF FOUND THEN
      v_promo_id := v_promo.promotion_id;
      v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
      v_promo_title := v_promo.promo_title;
      v_promo_gift := v_promo.free_item_name;
    END IF;

    v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);

    IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
      IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
        v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2);
        v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2);
        v_food_total := v_net_sub;
      ELSE
        v_pre_vat := v_net_sub;
        v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2);
        v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
      END IF;
    ELSE
      v_pre_vat := v_net_sub;
      v_vat_amt := 0;
      v_food_total := v_net_sub;
    END IF;

    IF v_idx = 1 AND v_shop_cnt = 1 THEN
      v_pf := public.fn_platform_fee(v_net_sub);
    END IF;

    v_sub_total_amt := ROUND(v_food_total + v_hop_fee + v_pf, 2);
    v_grand_total := ROUND(v_grand_total + v_sub_total_amt, 2);
    v_total_delivery_fee := v_total_delivery_fee + v_hop_fee;
    v_total_food_amount := ROUND(v_total_food_amount + v_food_total, 2);

    v_gp := public.fn_get_merchant_monthly_gp_rate(v_mid, now());
    v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
    v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf_cfg, 2));

    v_final_note := v_shop_note;
    IF v_promo_gift IS NOT NULL THEN
      v_final_note := CASE
        WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
        ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
      END;
    END IF;

    INSERT INTO public.orders (
      customer_id, merchant_id, service_type, delivery_mode, status,
      pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
      distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee, total_amount,
      gp_percent, gp_amount, merchant_payout, rider_payout, payment_method, payment_status, note,
      vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
      merchant_tax_id, merchant_tax_name, merchant_tax_branch,
      merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name,
      bundle_group_id, bundle_sequence, bundle_shop_count, bundle_hop_distance_km, bundle_hop_fee
    ) VALUES (
      v_cust, v_mid, 'food', 'delivery', v_status,
      m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
      CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END,
      v_ver, v_hop_fee, v_net_sub, v_pf, v_merch_pf_cfg, v_sub_total_amt,
      v_gp, v_gp_amt, v_merch_payout, v_hop_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
      COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
      v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
      v_promo_id, v_promo_discount, v_promo_title, v_promo_gift,
      v_bundle_group_id,
      CASE WHEN v_shop_cnt >= 2 THEN v_idx ELSE NULL END,
      v_shop_cnt,
      CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_dist END,
      CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_fee END
    ) RETURNING id INTO v_order_id;

    IF v_idx = 1 THEN
      v_primary_order_id := v_order_id;
    END IF;
    v_order_ids := array_append(v_order_ids, v_order_id);

    IF v_promo_id IS NOT NULL THEN
      PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
      UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id;
    END IF;

    FOR it IN SELECT value FROM jsonb_array_elements(v_items) AS x(value) LOOP
      SELECT mi.name, GREATEST(0, mi.price) INTO v_name, v_price
      FROM public.menu_items mi
      WHERE mi.id = (it->>'item_id')::bigint AND mi.merchant_id = v_mid;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายในร้าน "%"', COALESCE(m.shop_name, '#' || v_mid::text);
      END IF;
      v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::integer, 1)));
      SELECT COALESCE(SUM(GREATEST(0, o.extra_price)), 0) INTO v_extra
      FROM public.options o
      JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint
        AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

      INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
      VALUES (v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
      RETURNING id INTO v_oi_id;

      INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
      SELECT v_oi_id, o.name, GREATEST(0, o.extra_price)
      FROM public.options o
      JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint
        AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
    END LOOP;

    IF v_status = 'placed'::public.order_status THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_mid,
        'order'::public.notif_type,
        CASE WHEN v_shop_cnt >= 2 THEN '🛍️ มีออเดอร์สั่งพ่วงใหม่ (เงินสด)' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดอาหารร้านคุณ ฿' || round(v_food_total)::text ||
          CASE WHEN v_shop_cnt >= 2 THEN ' (จุดแวะที่ ' || v_idx::text || '/' || v_shop_cnt::text || ')' ELSE '' END,
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_cash',
          'order_id', v_order_id,
          'bundle_group_id', v_bundle_group_id,
          'bundle_sequence', v_idx,
          'bundle_shop_count', v_shop_cnt,
          'total_amount', v_sub_total_amt,
          'subtotal', v_net_sub,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;

    v_stops_out := v_stops_out || jsonb_build_array(
      jsonb_build_object(
        'order_id', v_order_id,
        'merchant_id', v_mid,
        'shop_name', COALESCE(m.shop_name, 'ร้านค้า'),
        'sequence', v_idx,
        'hop_distance_km', CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END,
        'delivery_fee', v_hop_fee,
        'food_total', v_food_total,
        'platform_fee', v_pf,
        'sub_total_amount', v_sub_total_amt
      )
    );

    v_cur_lat := m.lat;
    v_cur_lng := m.lng;
  END LOOP;

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_grand_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อรวมทุกร้าน (฿%) เกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์ QR (สแกนจ่ายครั้งเดียวครบทุกร้าน)',
        v_grand_total USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'bundle_group_id', v_bundle_group_id,
    'primary_order_id', v_primary_order_id,
    'order_ids', to_jsonb(v_order_ids),
    'shop_count', v_shop_cnt,
    'base_distance_km', v_base_dist,
    'base_delivery_fee', v_base_fee,
    'total_delivery_fee', v_total_delivery_fee,
    'total_food_amount', v_total_food_amount,
    'platform_fee', 2,
    'grand_total', v_grand_total,
    'stops', v_stops_out
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_multi_shop_food_order(
  jsonb,
  bigint,
  public.payment_method,
  text,
  numeric,
  numeric,
  text,
  text,
  text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_place_multi_shop_food_order(
  jsonb,
  bigint,
  public.payment_method,
  text,
  numeric,
  numeric,
  text,
  text,
  text
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 6: Upgrade Cloud Watchdog with Sigma Rules S1-S5 & 90d Self-Prune
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_run_cloud_watchdog_5m()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_locked boolean := false;
  v_healed_providers integer := 0;
  v_healed_bundles integer := 0;
  v_healed_riders integer := 0;
  v_auto_healed integer := 0;
  v_threats_blocked integer := 0;
  v_alerts_sent integer := 0;
  v_abuser record;
  v_s1_dos record;
  v_s3_pair record;
  v_s4_adm record;
  v_auth_fail_ids integer := 0;
  v_auth_locked_ids integer := 0;
  v_s1_blocked integer := 0;
  v_s2_triggered boolean := false;
  v_s3_flagged integer := 0;
  v_s4_flagged integer := 0;
  v_hash_chain jsonb;
  v_hash_chain_ok boolean := true;
  v_open_sos integer := 0;
  v_pending_food_slips integer := 0;
  v_pending_laundry_slips integer := 0;
  v_pending_slips integer := 0;
  v_pending_topups integer := 0;
  v_pending_refunds integer := 0;
  v_pending_withdrawals integer := 0;
  v_failed_crons integer := 0;
  v_db_size_mb numeric(10,2) := 0;
  v_storage_size_mb numeric(10,2) := 0;
  v_pruned_rows integer := 0;
  v_status text := 'healthy';
  v_summary jsonb;
BEGIN
  v_locked := pg_try_advisory_xact_lock(hashtext('dumri_cloud_watchdog_5m'));
  IF NOT v_locked THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'lock_held');
  END IF;

  -- [AUTO-HEAL 1] Unlock community technicians / rescue volunteers stuck 'busy' with 0 active jobs/SOS (>15m)
  UPDATE public.community_providers cp
  SET availability_status = 'available',
      updated_at = now()
  WHERE cp.availability_status = 'busy'
    AND cp.updated_at < now() - interval '15 minutes'
    AND NOT EXISTS (
      SELECT 1
      FROM public.community_job_agreements cja
      WHERE cja.provider_user_id = cp.user_id
        AND cja.status = 'accepted_busy'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.sos_incidents si
      WHERE si.responder_user_id = cp.user_id
        AND si.status IN ('accepted', 'arrived')
    );
  GET DIAGNOSTICS v_healed_providers = ROW_COUNT;

  -- [AUTO-HEAL 2] Kick off stalled unscheduled multi-shop bundle rider wave dispatch (>2m after all shops accepted)
  UPDATE public.orders o
  SET rider_wave1_started_at = now(),
      rider_wave2_at = now() + interval '20 seconds'
  WHERE o.bundle_group_id IS NOT NULL
    AND o.rider_id IS NULL
    AND COALESCE(o.delivery_mode, 'delivery') <> 'pickup'
    AND COALESCE(o.is_scheduled, false) = false
    AND o.status IN ('merchant_accepted', 'preparing', 'ready_for_pickup')
    AND o.rider_wave1_started_at IS NULL
    AND o.accepted_at IS NOT NULL
    AND o.accepted_at < now() - interval '2 minutes'
    AND NOT EXISTS (
      SELECT 1
      FROM public.orders sib
      WHERE sib.bundle_group_id = o.bundle_group_id
        AND sib.status NOT IN ('merchant_accepted', 'preparing', 'ready_for_pickup', 'cancelled', 'merchant_rejected')
    );
  GET DIAGNOSTICS v_healed_bundles = ROW_COUNT;

  -- [AUTO-HEAL 3] Clear 12h+ stale ghost-online riders with zero active food/laundry jobs
  UPDATE public.rider_profiles rp
  SET is_online = false
  WHERE rp.is_online = true
    AND rp.last_location_at IS NOT NULL
    AND rp.last_location_at < now() - interval '12 hours'
    AND NOT EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.rider_id = rp.user_id
        AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.laundry_orders lo
      WHERE (lo.leg1_rider_id = rp.user_id AND lo.status = 'pickup_in_progress')
         OR (lo.leg2_rider_id = rp.user_id AND lo.status = 'returning')
    );
  GET DIAGNOSTICS v_healed_riders = ROW_COUNT;

  v_auto_healed := v_healed_providers + v_healed_bundles + v_healed_riders;

  -- [THREAT DEFENSE — Existing 429 & Slip Flood] Uses WORM-safe WATCHDOG_ADMIN_RESTORE_USER cutoff
  FOR v_abuser IN
    SELECT
      u.id AS user_id,
      u.role::text AS user_role,
      u.phone,
      COALESCE(
        (
          SELECT MAX(al.created_at)
          FROM public.audit_logs al
          WHERE al.target_type = 'user'
            AND al.target_id = u.id
            AND al.action = 'WATCHDOG_ADMIN_RESTORE_USER'
        ),
        '-infinity'::timestamptz
      ) AS restore_cutoff
    FROM public.users u
    WHERE u.status = 'active'::public.user_status
      AND u.role <> 'admin'::public.user_role
      AND EXISTS (
        SELECT 1
        FROM public.security_rate_limit_blocks b0
        WHERE b0.user_id = u.id
          AND b0.signal_type = 'rate_limit_429'
          AND b0.created_at >= now() - interval '15 minutes'
      )
  LOOP
    DECLARE
      v_blocks_10m integer := 0;
      v_blocks_15m integer := 0;
      v_slip_calls_15m integer := 0;
      v_should_suspend boolean := false;
      v_reason text := '';
      v_verified_15m integer := 0;
    BEGIN
      SELECT
        COUNT(*) FILTER (WHERE b.created_at >= now() - interval '10 minutes')::int,
        COUNT(*)::int
        INTO v_blocks_10m, v_blocks_15m
      FROM public.security_rate_limit_blocks b
      WHERE b.user_id = v_abuser.user_id
        AND b.signal_type = 'rate_limit_429'
        AND b.created_at >= now() - interval '15 minutes'
        AND b.created_at > v_abuser.restore_cutoff;

      SELECT COUNT(*)::int
        INTO v_slip_calls_15m
      FROM public.slip_verify_rate_limits sr
      WHERE sr.user_id = v_abuser.user_id
        AND sr.context IN ('slip_verify', 'auto_verify_slip', 'rider_topup_slip', 'laundry_slip')
        AND sr.created_at >= now() - interval '15 minutes'
        AND sr.created_at > v_abuser.restore_cutoff;

      IF v_blocks_10m >= 10 THEN
        v_should_suspend := true;
        v_reason := 'flood_rate_limit_429_' || v_blocks_10m::text || '_in_10m';
      ELSIF v_slip_calls_15m >= 6 AND v_blocks_15m >= 3 THEN
        SELECT (
          (SELECT COUNT(*)::int
           FROM public.payments p
           JOIN public.orders o ON o.id = p.order_id
           WHERE o.customer_id = v_abuser.user_id
             AND p.paid_at >= now() - interval '15 minutes')
          +
          (SELECT COUNT(*)::int
           FROM public.rider_credit_topup_requests t
           WHERE t.rider_id = v_abuser.user_id
             AND t.status = 'approved'
             AND t.reviewed_at >= now() - interval '15 minutes')
        ) INTO v_verified_15m;

        IF v_verified_15m = 0 THEN
          v_should_suspend := true;
          v_reason := 'rapid_failed_slip_probe_' || v_slip_calls_15m::text || '_calls_' || v_blocks_15m::text || '_blocks';
        END IF;
      END IF;

      IF v_should_suspend THEN
        UPDATE public.users
        SET status = 'suspended'::public.user_status,
            updated_at = now()
        WHERE id = v_abuser.user_id
          AND role <> 'admin'::public.user_role
          AND status = 'active'::public.user_status;

        IF FOUND THEN
          UPDATE public.rider_profiles
          SET is_online = false
          WHERE user_id = v_abuser.user_id;

          INSERT INTO public.audit_logs (admin_id, action, target_type, target_id, old_value, new_value)
          VALUES (
            NULL,
            'WATCHDOG_AUTO_SUSPEND_ABUSE',
            'user',
            v_abuser.user_id,
            jsonb_build_object('status', 'active', 'role', v_abuser.user_role),
            jsonb_build_object(
              'status', 'suspended',
              'reason', v_reason,
              'blocks_10m', v_blocks_10m,
              'blocks_15m', v_blocks_15m,
              'slip_calls_15m', v_slip_calls_15m
            )
          );

          v_threats_blocked := v_threats_blocked + 1;
          v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
            'threat_user_' || v_abuser.user_id::text,
            'threat',
            'critical',
            30,
            'system.watchdog',
            'system'::public.notif_type,
            '🛡️ Watchdog ระงับบัญชีต้องสงสัยอัตโนมัติ',
            'ระบบระงับบัญชี #' || v_abuser.user_id::text || ' (' || v_abuser.user_role || ') ชั่วคราว เนื่องจากยิงถี่ผิดปกติ: ' || v_reason,
            jsonb_build_object(
              'event', 'watchdog_threat_suspended',
              'target_user_id', v_abuser.user_id,
              'reason', v_reason,
              'action_url', '/(admin)/verify'
            )
          );
        END IF;
      END IF;
    END;
  END LOOP;

  -- [SIGMA S1] Inventory-Lock DoS churn: >= 5 unpaid/cancelled-unpaid order sessions in 15m with 0 paid
  FOR v_s1_dos IN
    SELECT
      u.id AS user_id,
      u.role::text AS user_role,
      COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int AS unpaid_churn_15m
    FROM public.orders o
    JOIN public.users u ON u.id = o.customer_id
    WHERE u.status = 'active'::public.user_status
      AND u.role <> 'admin'::public.user_role
      AND o.payment_status = 'unpaid'::public.payment_status
      AND o.status IN ('pending_payment'::public.order_status, 'cancelled'::public.order_status)
      AND o.placed_at >= GREATEST(
        now() - interval '15 minutes',
        COALESCE(
          (
            SELECT MAX(al.created_at)
            FROM public.audit_logs al
            WHERE al.target_type = 'user'
              AND al.target_id = u.id
              AND al.action = 'WATCHDOG_ADMIN_RESTORE_USER'
          ),
          '-infinity'::timestamptz
        )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.orders op
        WHERE op.customer_id = u.id
          AND op.payment_status = 'paid'::public.payment_status
          AND op.placed_at >= now() - interval '15 minutes'
      )
    GROUP BY u.id, u.role
    HAVING COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text)) >= 5
  LOOP
    PERFORM public.fn_record_security_signal(
      v_s1_dos.user_id,
      'suspicious_burst',
      'sigma_s1_inventory_dos',
      jsonb_build_object('unpaid_churn_15m', v_s1_dos.unpaid_churn_15m)
    );

    UPDATE public.users
    SET status = 'suspended'::public.user_status,
        updated_at = now()
    WHERE id = v_s1_dos.user_id
      AND role <> 'admin'::public.user_role
      AND status = 'active'::public.user_status;

    IF FOUND THEN
      INSERT INTO public.audit_logs (admin_id, action, target_type, target_id, old_value, new_value)
      VALUES (
        NULL,
        'WATCHDOG_AUTO_SUSPEND_ABUSE',
        'user',
        v_s1_dos.user_id,
        jsonb_build_object('status', 'active', 'role', v_s1_dos.user_role),
        jsonb_build_object(
          'status', 'suspended',
          'reason', 'sigma_s1_inventory_dos_' || v_s1_dos.unpaid_churn_15m::text || '_in_15m',
          'unpaid_churn_15m', v_s1_dos.unpaid_churn_15m
        )
      );
      v_s1_blocked := v_s1_blocked + 1;
      v_threats_blocked := v_threats_blocked + 1;
      v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
        'threat_user_' || v_s1_dos.user_id::text,
        'threat',
        'critical',
        30,
        'system.watchdog',
        'system'::public.notif_type,
        '🛡️ Sigma S1: ระงับบัญชีล็อกสต็อกร้านค้าอัตโนมัติ',
        'ระงับบัญชี #' || v_s1_dos.user_id::text || ' ชั่วคราว เนื่องจากสร้างออเดอร์ค้างจ่าย/ยกเลิกถี่ ' || v_s1_dos.unpaid_churn_15m::text || ' ครั้งใน 15 นาที',
        jsonb_build_object(
          'event', 'watchdog_sigma_s1_inventory_dos',
          'target_user_id', v_s1_dos.user_id,
          'unpaid_churn_15m', v_s1_dos.unpaid_churn_15m
        )
      );
    END IF;
  END LOOP;

  -- [SIGMA S2] Auth brute-force / credential stuffing burst across identifiers
  SELECT
    COUNT(*) FILTER (WHERE failed_count >= 3 AND last_attempt_at >= now() - interval '10 minutes')::int,
    COUNT(*) FILTER (WHERE locked_until > now())::int
    INTO v_auth_fail_ids, v_auth_locked_ids
  FROM public.auth_login_attempts
  WHERE last_attempt_at >= now() - interval '10 minutes'
     OR locked_until > now();

  IF v_auth_fail_ids >= 5 OR v_auth_locked_ids >= 3 THEN
    v_s2_triggered := true;
    PERFORM public.fn_record_security_signal(
      NULL,
      'suspicious_burst',
      'sigma_s2_auth_bruteforce',
      jsonb_build_object('failing_identifiers_10m', v_auth_fail_ids, 'locked_identifiers', v_auth_locked_ids)
    );
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'sigma_auth_bruteforce',
      'threat',
      'critical',
      30,
      'system.watchdog',
      'system'::public.notif_type,
      '🔐 Sigma S2: ตรวจพบการสุ่มรหัสผ่าน/ล็อกอินผิดถี่ผิดปกติ',
      'พบไอดีที่ล็อกอินผิด >= 3 ครั้งจำนวน ' || v_auth_fail_ids::text || ' รายการ (ถูกล็อก ' || v_auth_locked_ids::text || ' รายการ)',
      jsonb_build_object(
        'event', 'watchdog_sigma_s2_auth_bruteforce',
        'failing_identifiers_10m', v_auth_fail_ids,
        'locked_identifiers', v_auth_locked_ids
      )
    );
  END IF;

  -- [SIGMA S3] Wash-trading / coin-farming pair detection (ALERT ONLY — NEVER auto-suspend merchants/riders)
  FOR v_s3_pair IN
    SELECT
      o.customer_id,
      o.merchant_id,
      COUNT(*)::int AS delivered_2h,
      COUNT(*) FILTER (WHERE o.delivered_at - o.placed_at < interval '3 minutes')::int AS rapid_lt_3m
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND o.delivered_at >= now() - interval '2 hours'
      AND o.customer_id IS NOT NULL
      AND o.merchant_id IS NOT NULL
    GROUP BY o.customer_id, o.merchant_id
    HAVING COUNT(*) >= 5
        OR COUNT(*) FILTER (WHERE o.delivered_at - o.placed_at < interval '3 minutes') >= 3
  LOOP
    v_s3_flagged := v_s3_flagged + 1;
    PERFORM public.fn_record_security_signal(
      v_s3_pair.customer_id,
      'suspicious_burst',
      'sigma_s3_wash_trading',
      jsonb_build_object(
        'customer_id', v_s3_pair.customer_id,
        'merchant_id', v_s3_pair.merchant_id,
        'delivered_2h', v_s3_pair.delivered_2h,
        'rapid_lt_3m', v_s3_pair.rapid_lt_3m
      )
    );
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'sigma_wash_pair_' || v_s3_pair.customer_id::text || '_' || v_s3_pair.merchant_id::text,
      'fraud',
      'warning',
      120,
      'system.watchdog',
      'system'::public.notif_type,
      '⚠️ Sigma S3: พบคู่ลูกค้า-ร้านจบงานซ้ำถี่ผิดปกติ',
      'ลูกค้า #' || v_s3_pair.customer_id::text || ' กับร้าน #' || v_s3_pair.merchant_id::text ||
        ' จบงาน ' || v_s3_pair.delivered_2h::text || ' รอบใน 2 ชม. (ไว <3 นาที: ' || v_s3_pair.rapid_lt_3m::text || ' รอบ) — แจ้งเตือนเพื่อตรวจสอบเท่านั้น ยังไม่ระงับอัตโนมัติ',
      jsonb_build_object(
        'event', 'watchdog_sigma_s3_wash_trading',
        'customer_id', v_s3_pair.customer_id,
        'merchant_id', v_s3_pair.merchant_id,
        'delivered_2h', v_s3_pair.delivered_2h,
        'rapid_lt_3m', v_s3_pair.rapid_lt_3m
      )
    );
  END LOOP;

  -- [SIGMA S4] Sub-admin insider mutation burst (ALERT ONLY — NEVER auto-suspend admin accounts)
  FOR v_s4_adm IN
    SELECT
      ap.user_id AS admin_id,
      (
        (SELECT COUNT(*)::int FROM public.admin_audit_logs aal WHERE aal.admin_id = ap.user_id AND aal.created_at >= now() - interval '10 minutes')
        +
        (SELECT COUNT(*)::int FROM public.audit_logs al WHERE al.admin_id = ap.user_id AND al.created_at >= now() - interval '10 minutes')
      ) AS actions_10m
    FROM public.admin_profiles ap
    WHERE ap.admin_level <> 'owner'
      AND ap.is_active = true
  LOOP
    IF v_s4_adm.actions_10m >= 20 THEN
      v_s4_flagged := v_s4_flagged + 1;
      PERFORM public.fn_record_security_signal(
        v_s4_adm.admin_id,
        'suspicious_burst',
        'sigma_s4_subadmin_burst',
        jsonb_build_object('actions_10m', v_s4_adm.actions_10m)
      );
      v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
        'sigma_subadmin_burst_' || v_s4_adm.admin_id::text,
        'insider',
        'critical',
        30,
        'system.watchdog',
        'system'::public.notif_type,
        '🚨 Sigma S4: แอดมินย่อยทำรายการอ่อนไหวถี่ผิดปกติ',
        'แอดมิน #' || v_s4_adm.admin_id::text || ' บันทึกคำสั่ง ' || v_s4_adm.actions_10m::text || ' รายการใน 10 นาที กรุณาตรวจสอบทันที',
        jsonb_build_object(
          'event', 'watchdog_sigma_s4_subadmin_burst',
          'admin_id', v_s4_adm.admin_id,
          'actions_10m', v_s4_adm.actions_10m
        )
      );
    END IF;
  END LOOP;

  -- [SIGMA S5] Verify SHA-256 hash chain integrity across audit_logs & admin_audit_logs
  v_hash_chain := public.fn_verify_audit_hash_chain('all');
  v_hash_chain_ok := COALESCE((v_hash_chain->>'ok')::boolean, false);
  IF NOT v_hash_chain_ok THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'sigma_audit_hash_tamper',
      'integrity',
      'critical',
      15,
      'system.watchdog',
      'system'::public.notif_type,
      '🚨 วิกฤต: ตรวจพบโซ่รหัส SHA-256 ของ Audit Log ผิดปกติ!',
      'โซ่หลักฐาน audit_logs / admin_audit_logs ไม่ตรงกัน กรุณาตรวจสอบทันที',
      jsonb_build_object(
        'event', 'watchdog_sigma_audit_hash_tamper',
        'hash_chain', v_hash_chain
      )
    );
  END IF;

  -- [OPS & CAPACITY WATCHES]
  SELECT COUNT(*)::int
    INTO v_open_sos
  FROM public.sos_incidents
  WHERE status = 'open'
    AND created_at < now() - interval '3 minutes';

  IF v_open_sos > 0 THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'ops_open_sos_unanswered',
      'sos',
      'critical',
      10,
      'complaints.manage',
      'system'::public.notif_type,
      '🚨 SOS ค้างเกิน 3 นาที ยังไม่มีผู้รับเคส!',
      'มีเหตุฉุกเฉิน SOS รอรับเคส ' || v_open_sos::text || ' รายการ กรุณาเปิดตรวจสอบทันที',
      jsonb_build_object('event', 'watchdog_open_sos', 'count', v_open_sos, 'action_url', '/(admin)/community-sos')
    );
  END IF;

  SELECT COUNT(*)::int
    INTO v_pending_food_slips
  FROM public.payments p
  JOIN public.orders o ON o.id = p.order_id
  WHERE p.status = 'pending'
    AND p.slip_url IS NOT NULL
    AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status)
    AND p.created_at < now() - interval '15 minutes';

  SELECT COUNT(*)::int
    INTO v_pending_laundry_slips
  FROM public.laundry_orders lo
  WHERE lo.status <> 'cancelled'
    AND (
      (lo.slip_verify_status = 'pending_admin' AND COALESCE(lo.slip_submitted_at, lo.updated_at, lo.created_at) < now() - interval '15 minutes')
      OR (lo.extra_charge_status = 'pending_admin' AND COALESCE(lo.extra_charge_requested_at, lo.updated_at, lo.created_at) < now() - interval '15 minutes')
    );

  v_pending_slips := v_pending_food_slips + v_pending_laundry_slips;
  IF v_pending_slips > 0 THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'ops_pending_slips_stale',
      'payments',
      'warning',
      30,
      'payments.verify',
      'payment'::public.notif_type,
      '🧾 สลิปรอตรวจสอบค้างเกิน 15 นาที',
      'พบสลิปอาหาร/ซักผ้าค้างรอตรวจสอบ ' || v_pending_slips::text || ' รายการ',
      jsonb_build_object('event', 'watchdog_pending_slips', 'count', v_pending_slips, 'action_url', '/(admin)/verify')
    );
  END IF;

  SELECT COUNT(*)::int
    INTO v_pending_topups
  FROM public.rider_credit_topup_requests
  WHERE status = 'pending'
    AND created_at < now() - interval '15 minutes';

  IF v_pending_topups > 0 THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'ops_pending_topups_stale',
      'topups',
      'warning',
      30,
      'topups.review',
      'payment'::public.notif_type,
      '💳 สลิปเติมเครดิตไรเดอร์ค้างเกิน 15 นาที',
      'พบรายการเติมเครดิตไรเดอร์รอตรวจ ' || v_pending_topups::text || ' รายการ',
      jsonb_build_object('event', 'watchdog_pending_topups', 'count', v_pending_topups, 'action_url', '/(admin)/ledger')
    );
  END IF;

  SELECT (
    (SELECT COUNT(*)::int FROM public.refund_requests WHERE status = 'requested' AND requested_at < now() - interval '2 hours')
    +
    (SELECT COUNT(*)::int FROM public.laundry_refund_requests WHERE status = 'requested' AND requested_at < now() - interval '2 hours')
  ) INTO v_pending_refunds;

  IF v_pending_refunds > 0 THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'ops_pending_refunds_stale',
      'refunds',
      'warning',
      60,
      'refunds.resolve',
      'payment'::public.notif_type,
      '💸 คำขอคืนเงินลูกค้าค้างเกิน 2 ชั่วโมง',
      'มีคำขอคืนเงินรอดำเนินการ ' || v_pending_refunds::text || ' รายการ',
      jsonb_build_object('event', 'watchdog_pending_refunds', 'count', v_pending_refunds, 'action_url', '/(admin)/ledger')
    );
  END IF;

  SELECT COUNT(*)::int
    INTO v_pending_withdrawals
  FROM public.withdrawal_requests
  WHERE status = 'pending'
    AND created_at < now() - interval '12 hours';

  IF v_pending_withdrawals > 0 THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'ops_pending_withdrawals_stale',
      'withdrawals',
      'warning',
      120,
      'payments.verify',
      'payment'::public.notif_type,
      '🏦 คำขอถอนเงินค้างเกิน 12 ชั่วโมง',
      'มีรายการแจ้งถอนเงินรอโอน ' || v_pending_withdrawals::text || ' รายการ',
      jsonb_build_object('event', 'watchdog_pending_withdrawals', 'count', v_pending_withdrawals, 'action_url', '/(admin)/verify?tab=withdrawals')
    );
  END IF;

  BEGIN
    SELECT COUNT(*)::int
      INTO v_failed_crons
    FROM cron.job_run_details
    WHERE status = 'failed'
      AND end_time >= now() - interval '10 minutes';
  EXCEPTION WHEN OTHERS THEN
    v_failed_crons := 0;
  END;

  IF v_failed_crons > 0 THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'ops_cron_failures',
      'cron',
      'warning',
      30,
      'system.watchdog',
      'system'::public.notif_type,
      '⚠️ พบงานอัตโนมัติ (Cron) ล้มเหลวบนเซิร์ฟเวอร์',
      'มีงานตั้งเวลา Supabase ล้มเหลว ' || v_failed_crons::text || ' ครั้งในช่วง 10 นาทีล่าสุด',
      jsonb_build_object('event', 'watchdog_cron_failure', 'count', v_failed_crons)
    );
  END IF;

  v_db_size_mb := round((pg_database_size(current_database()) / (1024.0 * 1024.0))::numeric, 2);
  BEGIN
    SELECT round((COALESCE(SUM((metadata->>'size')::bigint), 0) / (1024.0 * 1024.0))::numeric, 2)
      INTO v_storage_size_mb
    FROM storage.objects;
  EXCEPTION WHEN OTHERS THEN
    v_storage_size_mb := 0;
  END;

  IF v_db_size_mb >= 5600 OR v_storage_size_mb >= 70000 THEN
    v_alerts_sent := v_alerts_sent + public.fn_watchdog_emit_deduped_admin_alert(
      'capacity_high_usage',
      'capacity',
      'warning',
      360,
      'system.watchdog',
      'system'::public.notif_type,
      '💾 พื้นที่ Supabase ใกล้ถึงเกณฑ์เฝ้าระวัง',
      'DB: ' || v_db_size_mb::text || ' MB | Storage: ' || v_storage_size_mb::text || ' MB กรุณาวางแผนอัปเกรดหรือล้างข้อมูล',
      jsonb_build_object('event', 'watchdog_capacity_warning', 'db_size_mb', v_db_size_mb, 'storage_size_mb', v_storage_size_mb)
    );
  END IF;

  -- CCA Sec. 26: Self-prune security logs ONLY after 90 full days
  IF EXTRACT(MINUTE FROM now()) < 5 THEN
    DELETE FROM public.security_rate_limit_blocks WHERE created_at < now() - interval '90 days';
    DELETE FROM public.security_watchdog_alerts WHERE last_alerted_at < now() - interval '30 days';
    DELETE FROM public.cloud_watchdog_runs WHERE status = 'healthy' AND ran_at < now() - interval '7 days';
    GET DIAGNOSTICS v_pruned_rows = ROW_COUNT;
    DELETE FROM public.cloud_watchdog_runs WHERE status <> 'healthy' AND ran_at < now() - interval '90 days';
  END IF;

  IF v_threats_blocked > 0 OR v_open_sos > 0 OR NOT v_hash_chain_ok THEN
    v_status := 'critical';
  ELSIF v_failed_crons > 0
     OR v_s2_triggered
     OR v_s3_flagged > 0
     OR v_s4_flagged > 0
     OR v_pending_slips > 0
     OR v_pending_topups > 0
     OR v_pending_refunds > 0
     OR v_pending_withdrawals > 0
     OR v_db_size_mb >= 5600
     OR v_storage_size_mb >= 70000 THEN
    v_status := 'warning';
  ELSIF v_auto_healed > 0 THEN
    v_status := 'healed';
  ELSE
    v_status := 'healthy';
  END IF;

  v_summary := jsonb_build_object(
    'ok', true,
    'status', v_status,
    'hash_chain_ok', v_hash_chain_ok,
    'healed', jsonb_build_object(
      'community_providers_unlocked', v_healed_providers,
      'bundle_waves_kicked', v_healed_bundles,
      'ghost_riders_offlined', v_healed_riders
    ),
    'sigma', jsonb_build_object(
      's1_inventory_dos_blocked', v_s1_blocked,
      's2_auth_bruteforce_triggered', v_s2_triggered,
      's2_failing_identifiers_10m', v_auth_fail_ids,
      's2_locked_identifiers', v_auth_locked_ids,
      's3_wash_trading_flagged', v_s3_flagged,
      's4_subadmin_burst_flagged', v_s4_flagged,
      's5_hash_chain', v_hash_chain
    ),
    'threats_blocked_count', v_threats_blocked,
    'alerts_sent_count', v_alerts_sent,
    'queues', jsonb_build_object(
      'open_sos_gt_3m', v_open_sos,
      'pending_slips_gt_15m', v_pending_slips,
      'pending_topups_gt_15m', v_pending_topups,
      'pending_refunds_gt_2h', v_pending_refunds,
      'pending_withdrawals_gt_12h', v_pending_withdrawals,
      'failed_crons_10m', v_failed_crons
    ),
    'capacity', jsonb_build_object(
      'db_size_mb', v_db_size_mb,
      'storage_size_mb', v_storage_size_mb
    ),
    'pruned_healthy_runs', v_pruned_rows
  );

  INSERT INTO public.cloud_watchdog_runs (
    ran_at, status, auto_healed_count, threats_blocked_count, alerts_sent_count, db_size_mb, storage_size_mb, summary
  ) VALUES (
    now(), v_status, v_auto_healed, v_threats_blocked, v_alerts_sent, v_db_size_mb, v_storage_size_mb, v_summary
  );

  RETURN v_summary;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_run_cloud_watchdog_5m() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_run_cloud_watchdog_5m() TO service_role;

-- Additive upgrade: keep all v7.75 mobile response keys intact + add hash_chain_integrity
CREATE OR REPLACE FUNCTION public.fn_admin_get_cloud_watchdog_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_latest jsonb;
  v_24h jsonb;
  v_blocks jsonb;
  v_suspended jsonb;
  v_hash_integrity jsonb;
  v_cron_active boolean := false;
  v_failed_crons_24h integer := 0;
  v_db_mb numeric(10,2) := 0;
  v_storage_mb numeric(10,2) := 0;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin required';
  END IF;

  SELECT to_jsonb(r)
    INTO v_latest
  FROM (
    SELECT id, ran_at, status, auto_healed_count, threats_blocked_count, alerts_sent_count, db_size_mb, storage_size_mb, summary
    FROM public.cloud_watchdog_runs
    ORDER BY ran_at DESC
    LIMIT 1
  ) r;

  SELECT jsonb_build_object(
    'runs', COUNT(*)::int,
    'total_auto_heals', COALESCE(SUM(auto_healed_count), 0)::int,
    'total_threats_blocked', COALESCE(SUM(threats_blocked_count), 0)::int,
    'total_alerts_sent', COALESCE(SUM(alerts_sent_count), 0)::int,
    'critical_runs', COUNT(*) FILTER (WHERE status = 'critical')::int,
    'warning_runs', COUNT(*) FILTER (WHERE status = 'warning')::int
  ) INTO v_24h
  FROM public.cloud_watchdog_runs
  WHERE ran_at >= now() - interval '24 hours';

  SELECT COALESCE(jsonb_agg(to_jsonb(b) ORDER BY b.created_at DESC), '[]'::jsonb)
    INTO v_blocks
  FROM (
    SELECT
      rl.id,
      rl.user_id,
      u.full_name AS user_name,
      u.phone AS user_phone,
      u.role::text AS user_role,
      u.status::text AS user_status,
      rl.signal_type,
      rl.context,
      rl.meta,
      rl.created_at
    FROM public.security_rate_limit_blocks rl
    LEFT JOIN public.users u ON u.id = rl.user_id
    ORDER BY rl.created_at DESC
    LIMIT 10
  ) b;

  SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.updated_at DESC), '[]'::jsonb)
    INTO v_suspended
  FROM (
    SELECT
      u.id AS user_id,
      COALESCE(NULLIF(btrim(u.full_name), ''), 'ผู้ใช้ #' || u.id::text) AS full_name,
      u.phone,
      u.role::text AS role,
      u.updated_at,
      (
        SELECT jsonb_build_object(
          'action', al.action,
          'reason', COALESCE(al.new_value->>'reason', al.new_value->>'note', ''),
          'blocks_10m', al.new_value->'blocks_10m',
          'blocks_15m', al.new_value->'blocks_15m',
          'slip_calls_15m', al.new_value->'slip_calls_15m',
          'created_at', al.created_at
        )
        FROM public.audit_logs al
        WHERE al.target_type = 'user'
          AND al.target_id = u.id
          AND al.action IN ('WATCHDOG_AUTO_SUSPEND_ABUSE', 'WATCHDOG_ADMIN_BAN_USER')
        ORDER BY al.created_at DESC
        LIMIT 1
      ) AS suspend_audit
    FROM public.users u
    WHERE u.status = 'suspended'::public.user_status
      AND u.role <> 'admin'::public.user_role
    ORDER BY u.updated_at DESC
    LIMIT 30
  ) s;

  v_hash_integrity := public.fn_verify_audit_hash_chain('all');

  BEGIN
    SELECT COALESCE(bool_or(active), false)
      INTO v_cron_active
    FROM cron.job
    WHERE jobname = 'dumri-cloud-watchdog-5m';

    SELECT COUNT(*)::int
      INTO v_failed_crons_24h
    FROM cron.job_run_details
    WHERE status = 'failed'
      AND end_time >= now() - interval '24 hours';
  EXCEPTION WHEN OTHERS THEN
    v_cron_active := false;
    v_failed_crons_24h := 0;
  END;

  v_db_mb := round((pg_database_size(current_database()) / (1024.0 * 1024.0))::numeric, 2);
  BEGIN
    SELECT round((COALESCE(SUM((metadata->>'size')::bigint), 0) / (1024.0 * 1024.0))::numeric, 2)
      INTO v_storage_mb
    FROM storage.objects;
  EXCEPTION WHEN OTHERS THEN
    v_storage_mb := 0;
  END;

  RETURN jsonb_build_object(
    'watchdog_cron_active', v_cron_active,
    'latest_run', v_latest,
    'last_24h_summary', v_24h,
    'recent_security_blocks', v_blocks,
    'suspended_accounts', v_suspended,
    'hash_chain_integrity', v_hash_integrity,
    'live_queues', jsonb_build_object(
      'open_sos', (SELECT COUNT(*)::int FROM public.sos_incidents WHERE status = 'open'),
      'pending_slips', (
        (SELECT COUNT(*)::int FROM public.payments p JOIN public.orders o ON o.id = p.order_id WHERE p.status = 'pending' AND p.slip_url IS NOT NULL AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status))
        +
        (SELECT COUNT(*)::int FROM public.laundry_orders WHERE status <> 'cancelled' AND (slip_verify_status = 'pending_admin' OR extra_charge_status = 'pending_admin'))
      ),
      'pending_topups', (SELECT COUNT(*)::int FROM public.rider_credit_topup_requests WHERE status = 'pending'),
      'pending_refunds', (
        (SELECT COUNT(*)::int FROM public.refund_requests WHERE status = 'requested')
        +
        (SELECT COUNT(*)::int FROM public.laundry_refund_requests WHERE status = 'requested')
      ),
      'pending_withdrawals', (SELECT COUNT(*)::int FROM public.withdrawal_requests WHERE status = 'pending'),
      'failed_crons_24h', v_failed_crons_24h
    ),
    'db_size_mb', v_db_mb,
    'storage_size_mb', v_storage_mb
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_get_cloud_watchdog_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_get_cloud_watchdog_status() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 7: 12 High-Throughput Partial & Composite Indexes
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_orders_customer_pending_payment_v779
  ON public.orders (customer_id, placed_at DESC)
  WHERE (status = 'pending_payment'::public.order_status);

CREATE INDEX IF NOT EXISTS idx_orders_active_inflight_v779
  ON public.orders (status, placed_at DESC)
  WHERE (status NOT IN ('delivered'::public.order_status, 'cancelled'::public.order_status, 'merchant_rejected'::public.order_status));

CREATE INDEX IF NOT EXISTS idx_orders_delivered_pair_sigma_v779
  ON public.orders (delivered_at DESC, customer_id, merchant_id, rider_id)
  WHERE (status = 'delivered'::public.order_status AND delivered_at IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_orders_bundle_wave_heal_v779
  ON public.orders (accepted_at)
  WHERE (bundle_group_id IS NOT NULL AND rider_id IS NULL AND rider_wave1_started_at IS NULL AND COALESCE(is_scheduled, false) = false);

CREATE INDEX IF NOT EXISTS idx_payments_pending_slip_watch_v779
  ON public.payments (created_at)
  WHERE (status = 'pending' AND slip_url IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_rider_topup_pending_v779
  ON public.rider_credit_topup_requests (created_at)
  WHERE (status = 'pending');

CREATE INDEX IF NOT EXISTS idx_withdrawal_pending_v779
  ON public.withdrawal_requests (created_at)
  WHERE (status = 'pending');

CREATE INDEX IF NOT EXISTS idx_sos_incidents_open_v779
  ON public.sos_incidents (created_at)
  WHERE (status = 'open');

CREATE INDEX IF NOT EXISTS idx_audit_logs_target_action_time_v779
  ON public.audit_logs (target_type, target_id, action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_v779
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_admin_time_v779
  ON public.admin_audit_logs (admin_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_login_attempts_recent_fail_v779
  ON public.auth_login_attempts (last_attempt_at DESC)
  WHERE (failed_count >= 3);
