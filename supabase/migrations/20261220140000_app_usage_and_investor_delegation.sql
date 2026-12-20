-- =============================================================================
-- Migration: 20261220140000_app_usage_and_investor_delegation.sql
-- Purpose:
--   1. Real 3-app daily active usage telemetry (customer / rider / merchant)
--      + fn_record_app_usage_ping + fn_get_app_usage_report (daily/monthly/yearly)
--   2. Strict investor delegable permission allowlist:
--      ONLY ('investor.read', 'usage.read', 'users.verify', 'complaints.manage')
--      via fn_has_admin_permission + fn_assert_admin_permission
--   3. Super Admin owner RPCs:
--      - fn_owner_update_investor_permissions (strictly sanitized + Audit Log)
--      - fn_owner_list_investors_with_permissions
--   4. Tighten complaint RPCs to require complaints.manage
--   5. Tighten kyc-documents Storage SELECT/UPDATE policies to require users.verify
--      (blocks unpermitted investors while allowing delegated investors)
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. 3-App Daily Active Usage Table (100% real data, RPC-only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_usage_daily_active (
  usage_date    date        NOT NULL,
  app_type      text        NOT NULL CHECK (app_type IN ('customer', 'rider', 'merchant')),
  user_id       bigint      NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  open_count    integer     NOT NULL DEFAULT 1 CHECK (open_count >= 1),
  platform      text        NOT NULL DEFAULT 'unknown',
  PRIMARY KEY (usage_date, app_type, user_id)
);

CREATE INDEX IF NOT EXISTS idx_app_usage_daily_active_date_app
  ON public.app_usage_daily_active (usage_date DESC, app_type);

ALTER TABLE public.app_usage_daily_active ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_usage_daily_active FROM PUBLIC, anon, authenticated;

-- Backfill real historical presence strictly from existing public.users rows
INSERT INTO public.app_usage_daily_active (
  usage_date, app_type, user_id, first_seen_at, last_seen_at, open_count, platform
)
SELECT
  ((COALESCE(u.last_login_at, u.created_at)) AT TIME ZONE 'Asia/Bangkok')::date,
  u.role::text,
  u.id,
  COALESCE(u.last_login_at, u.created_at),
  COALESCE(u.last_login_at, u.created_at),
  1,
  'backfill'
FROM public.users u
WHERE u.role IN ('customer'::public.user_role, 'rider'::public.user_role, 'merchant'::public.user_role)
  AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
ON CONFLICT (usage_date, app_type, user_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Strict Admin / Delegated Investor Permission Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_has_admin_permission(p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_sub_role    text;
  v_admin_level text;
  v_permissions jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_permission IS NULL OR length(btrim(p_permission)) = 0 THEN
    RETURN false;
  END IF;

  SELECT
    COALESCE(ap.sub_role, ''),
    COALESCE(ap.admin_level, ''),
    COALESCE(ap.permissions, '{}'::jsonb)
    INTO v_sub_role, v_admin_level, v_permissions
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Owner / Super Admin
  IF v_admin_level = 'owner' OR (v_sub_role <> 'investor' AND COALESCE(v_permissions->>'all', 'false') = 'true') THEN
    RETURN true;
  END IF;

  -- Strictly scoped Investor delegation allowlist (4 keys max; NEVER finance/withdrawals/payments/admins)
  IF v_sub_role = 'investor' THEN
    IF p_permission NOT IN ('investor.read', 'usage.read', 'users.verify', 'complaints.manage') THEN
      RETURN false;
    END IF;
    IF p_permission IN ('investor.read', 'usage.read') THEN
      RETURN COALESCE(v_permissions->>p_permission, 'true') = 'true';
    END IF;
    RETURN COALESCE(v_permissions->>p_permission, 'false') = 'true';
  END IF;

  -- Standard operational admin (verifier / support)
  IF p_permission = 'usage.read' THEN
    RETURN COALESCE(v_permissions->>'usage.read', 'true') = 'true';
  END IF;
  RETURN COALESCE(v_permissions->>p_permission, 'false') = 'true';
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_has_admin_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_has_admin_permission(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_assert_admin_permission(p_permission text)
RETURNS bigint
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
BEGIN
  IF NOT public.fn_has_admin_permission(p_permission) THEN
    RAISE EXCEPTION 'forbidden: missing admin permission %', p_permission USING ERRCODE = '42501';
  END IF;

  SELECT u.id
    INTO v_me
  FROM public.users u
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
  LIMIT 1;

  IF v_me IS NULL THEN
    RAISE EXCEPTION 'forbidden: authenticated admin permission required' USING ERRCODE = '42501';
  END IF;

  RETURN v_me;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_assert_admin_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_assert_admin_permission(text) TO authenticated;

-- Preserve investor delegated allowlist & default usage.read=true in fn_my_admin_profile
CREATE OR REPLACE FUNCTION public.fn_my_admin_profile()
RETURNS TABLE(
  user_id bigint,
  full_name text,
  phone text,
  email text,
  admin_level text,
  sub_role text,
  permissions jsonb,
  area_scope jsonb,
  is_active boolean,
  account_status user_status,
  created_at timestamp with time zone,
  updated_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me BIGINT := public.fn_uid();
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    u.id,
    u.full_name::TEXT,
    u.phone::TEXT,
    COALESCE(u.email, '')::TEXT,
    ap.admin_level::TEXT,
    CASE
      WHEN ap.admin_level = 'owner' THEN 'super_admin'
      WHEN ap.sub_role IN ('verifier', 'support', 'super_admin', 'investor') THEN ap.sub_role
      WHEN COALESCE((ap.permissions->>'users.verify')::BOOLEAN, false) THEN 'verifier'
      ELSE 'support'
    END::TEXT,
    CASE
      WHEN ap.sub_role = 'investor' THEN jsonb_build_object(
        'investor.read', true,
        'usage.read', COALESCE(ap.permissions->>'usage.read', 'true') = 'true',
        'users.verify', COALESCE(ap.permissions->>'users.verify', 'false') = 'true',
        'complaints.manage', COALESCE(ap.permissions->>'complaints.manage', 'false') = 'true'
      )
      ELSE COALESCE(ap.permissions, '{}'::jsonb)
    END,
    COALESCE(ap.area_scope, '{"mode":"all"}'::jsonb),
    ap.is_active,
    u.status,
    u.created_at,
    COALESCE(ap.updated_at, u.updated_at)
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  WHERE u.id = v_me AND u.role = 'admin'::public.user_role
  LIMIT 1;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 3. 3-App Telemetry Ping RPC & Report RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_record_app_usage_ping(
  p_app_type text,
  p_platform text DEFAULT 'unknown'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id  bigint;
  v_role     text;
  v_status   text;
  v_app      text := lower(btrim(COALESCE(p_app_type, '')));
  v_platform text := left(COALESCE(NULLIF(btrim(p_platform), ''), 'unknown'), 32);
  v_today    date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_app NOT IN ('customer', 'rider', 'merchant') THEN
    RAISE EXCEPTION 'invalid app_type: %', v_app USING ERRCODE = '22023';
  END IF;

  SELECT u.id, u.role::text, u.status::text
    INTO v_user_id, v_role, v_status
  FROM public.users u
  WHERE u.auth_uid = auth.uid()
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'user_not_found');
  END IF;
  IF v_role <> v_app THEN
    RAISE EXCEPTION 'app_type mismatch for user role' USING ERRCODE = '42501';
  END IF;
  IF v_status = 'banned' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'banned');
  END IF;

  INSERT INTO public.app_usage_daily_active (
    usage_date, app_type, user_id, first_seen_at, last_seen_at, open_count, platform
  ) VALUES (
    v_today, v_app, v_user_id, now(), now(), 1, v_platform
  )
  ON CONFLICT (usage_date, app_type, user_id) DO UPDATE
  SET last_seen_at = now(),
      open_count   = public.app_usage_daily_active.open_count + 1,
      platform     = CASE
                       WHEN EXCLUDED.platform <> 'unknown' THEN EXCLUDED.platform
                       ELSE public.app_usage_daily_active.platform
                     END;

  UPDATE public.users
     SET last_login_at = now()
   WHERE id = v_user_id;

  RETURN jsonb_build_object(
    'ok', true,
    'usage_date', v_today,
    'app_type', v_app
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_record_app_usage_ping(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_record_app_usage_ping(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_get_app_usage_report(
  p_period text DEFAULT 'monthly',
  p_year   integer DEFAULT NULL,
  p_month  integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_mode           text := lower(btrim(COALESCE(p_period, 'monthly')));
  v_today          date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  v_year           integer := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer);
  v_month          integer := GREATEST(1, LEAST(12, COALESCE(p_month, EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer)));
  v_start_date     date;
  v_end_date       date;
  v_total_reg      jsonb;
  v_period_active  jsonb;
  v_period_new     jsonb;
  v_period_opens   jsonb;
  v_today_dau      jsonb;
  v_online_now     jsonb;
  v_series         jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('usage.read');

  IF v_mode NOT IN ('daily', 'monthly', 'yearly') THEN
    v_mode := 'monthly';
  END IF;

  IF v_mode = 'daily' THEN
    IF v_year = EXTRACT(YEAR FROM v_today)::integer AND v_month = EXTRACT(MONTH FROM v_today)::integer THEN
      v_end_date := v_today;
      v_start_date := v_today - 29;
    ELSE
      v_end_date := (make_date(v_year, v_month, 1) + interval '1 month - 1 day')::date;
      v_start_date := v_end_date - 29;
    END IF;
  ELSIF v_mode = 'yearly' THEN
    v_start_date := make_date(v_year, 1, 1);
    v_end_date := make_date(v_year, 12, 31);
  ELSE
    v_start_date := make_date(v_year, v_month, 1);
    v_end_date := (v_start_date + interval '1 month - 1 day')::date;
  END IF;

  -- Registered users (real non-deleted rows)
  SELECT jsonb_build_object(
    'total',    COUNT(*),
    'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
    'rider',    COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
    'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
  ) INTO v_total_reg
  FROM public.users
  WHERE role IN ('customer'::public.user_role, 'rider'::public.user_role, 'merchant'::public.user_role)
    AND COALESCE(full_name, '') NOT LIKE '[บัญชีถูกลบ%';

  -- Distinct active users in selected window
  SELECT jsonb_build_object(
    'total',    COUNT(DISTINCT (app_type, user_id)),
    'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
    'rider',    COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
    'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
  ) INTO v_period_active
  FROM public.app_usage_daily_active
  WHERE usage_date BETWEEN v_start_date AND v_end_date;

  -- New signups in selected window
  SELECT jsonb_build_object(
    'total',    COUNT(*),
    'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
    'rider',    COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
    'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
  ) INTO v_period_new
  FROM public.users
  WHERE role IN ('customer'::public.user_role, 'rider'::public.user_role, 'merchant'::public.user_role)
    AND COALESCE(full_name, '') NOT LIKE '[บัญชีถูกลบ%'
    AND (created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date;

  -- Total app opens (SUM open_count) in selected window
  SELECT jsonb_build_object(
    'total',    COALESCE(SUM(open_count), 0),
    'customer', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'customer'), 0),
    'rider',    COALESCE(SUM(open_count) FILTER (WHERE app_type = 'rider'), 0),
    'merchant', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'merchant'), 0)
  ) INTO v_period_opens
  FROM public.app_usage_daily_active
  WHERE usage_date BETWEEN v_start_date AND v_end_date;

  -- Today's DAU (Bangkok date)
  SELECT jsonb_build_object(
    'total',    COUNT(DISTINCT (app_type, user_id)),
    'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
    'rider',    COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
    'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
  ) INTO v_today_dau
  FROM public.app_usage_daily_active
  WHERE usage_date = v_today;

  -- Real-time operational pulse
  SELECT jsonb_build_object(
    'riders_online',  (SELECT COUNT(*) FROM public.rider_profiles WHERE is_online = true),
    'open_merchants', (SELECT COUNT(*) FROM public.merchant_profiles WHERE is_open = true)
  ) INTO v_online_now;

  -- Bucketed timeline series
  IF v_mode = 'yearly' THEN
    WITH months AS (
      SELECT generate_series(1, 12) AS m
    ),
    act AS (
      SELECT
        EXTRACT(MONTH FROM usage_date)::integer AS m,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider')    AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id))                          AS total_active,
        COALESCE(SUM(open_count), 0)                                 AS total_opens
      FROM public.app_usage_daily_active
      WHERE usage_date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    ),
    sgn AS (
      SELECT
        EXTRACT(MONTH FROM (created_at AT TIME ZONE 'Asia/Bangkok'))::integer AS m,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role)    AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*)                                                    AS total_new
      FROM public.users
      WHERE role IN ('customer'::public.user_role, 'rider'::public.user_role, 'merchant'::public.user_role)
        AND COALESCE(full_name, '') NOT LIKE '[บัญชีถูกลบ%'
        AND (created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key',      format('%s-%s', v_year, lpad(months.m::text, 2, '0')),
        'label',           format('%s/%s', lpad(months.m::text, 2, '0'), v_year + 543),
        'customer_active', COALESCE(act.customer_active, 0),
        'rider_active',    COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0),
        'total_active',    COALESCE(act.total_active, 0),
        'customer_new',    COALESCE(sgn.customer_new, 0),
        'rider_new',       COALESCE(sgn.rider_new, 0),
        'merchant_new',    COALESCE(sgn.merchant_new, 0),
        'total_new',       COALESCE(sgn.total_new, 0),
        'total_opens',     COALESCE(act.total_opens, 0)
      ) ORDER BY months.m ASC
    ), '[]'::jsonb)
    INTO v_series
    FROM months
    LEFT JOIN act ON act.m = months.m
    LEFT JOIN sgn ON sgn.m = months.m;
  ELSE
    WITH days AS (
      SELECT generate_series(v_start_date, v_end_date, interval '1 day')::date AS d
    ),
    act AS (
      SELECT
        usage_date AS d,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider')    AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id))                          AS total_active,
        COALESCE(SUM(open_count), 0)                                 AS total_opens
      FROM public.app_usage_daily_active
      WHERE usage_date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    ),
    sgn AS (
      SELECT
        (created_at AT TIME ZONE 'Asia/Bangkok')::date AS d,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role)    AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*)                                                    AS total_new
      FROM public.users
      WHERE role IN ('customer'::public.user_role, 'rider'::public.user_role, 'merchant'::public.user_role)
        AND COALESCE(full_name, '') NOT LIKE '[บัญชีถูกลบ%'
        AND (created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key',      to_char(days.d, 'YYYY-MM-DD'),
        'label',           to_char(days.d, 'DD/MM'),
        'customer_active', COALESCE(act.customer_active, 0),
        'rider_active',    COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0),
        'total_active',    COALESCE(act.total_active, 0),
        'customer_new',    COALESCE(sgn.customer_new, 0),
        'rider_new',       COALESCE(sgn.rider_new, 0),
        'merchant_new',    COALESCE(sgn.merchant_new, 0),
        'total_new',       COALESCE(sgn.total_new, 0),
        'total_opens',     COALESCE(act.total_opens, 0)
      ) ORDER BY days.d DESC
    ), '[]'::jsonb)
    INTO v_series
    FROM days
    LEFT JOIN act ON act.d = days.d
    LEFT JOIN sgn ON sgn.d = days.d;
  END IF;

  RETURN jsonb_build_object(
    'period', jsonb_build_object(
      'mode',       v_mode,
      'year',       v_year,
      'month',      v_month,
      'start_date', to_char(v_start_date, 'YYYY-MM-DD'),
      'end_date',   to_char(v_end_date, 'YYYY-MM-DD')
    ),
    'summary', jsonb_build_object(
      'total_registered',    v_total_reg,
      'period_active_users', v_period_active,
      'period_new_signups',  v_period_new,
      'period_total_opens',  v_period_opens,
      'today_dau',           v_today_dau,
      'online_now',          v_online_now
    ),
    'series',       v_series,
    'generated_at', now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_app_usage_report(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_app_usage_report(text, integer, integer) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. Super Admin Per-Investor Delegable Permissions RPCs (+ Audit Log)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_owner_update_investor_permissions(
  p_target_user_id bigint,
  p_permissions    jsonb,
  p_area_scope     jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner         bigint := public.fn_assert_owner();
  v_actor_name    text;
  v_target_name   text;
  v_sub_role      text;
  v_admin_level   text;
  v_old_perms     jsonb;
  v_old_scope     jsonb;
  v_clean_perms   jsonb;
  v_clean_scope   jsonb;
  v_scope_mode    text;
  v_summary_parts text[] := ARRAY[]::text[];
  v_scope_label   text := 'ทั้งประเทศ';
BEGIN
  IF p_target_user_id IS NULL OR p_target_user_id = v_owner THEN
    RAISE EXCEPTION 'ไม่สามารถปรับสิทธิ์ผู้ถือหุ้นให้กับบัญชีเจ้าของระบบผ่านเมนูนี้ได้' USING ERRCODE = '22023';
  END IF;

  SELECT u.full_name::text INTO v_actor_name
  FROM public.users u WHERE u.id = v_owner;

  SELECT u.full_name::text, COALESCE(ap.sub_role, ''), COALESCE(ap.admin_level, ''), ap.permissions, ap.area_scope
    INTO v_target_name, v_sub_role, v_admin_level, v_old_perms, v_old_scope
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  WHERE ap.user_id = p_target_user_id
  FOR UPDATE OF ap;

  IF NOT FOUND OR v_admin_level = 'owner' OR v_sub_role <> 'investor' THEN
    RAISE EXCEPTION 'ไม่พบบัญชีผู้ลงทุนที่ต้องการปรับสิทธิ์' USING ERRCODE = 'P0002';
  END IF;

  -- Strict 4-key allowlist: investor can NEVER obtain all / finance.read / withdrawals.approve / payments.verify / admins.manage
  v_clean_perms := jsonb_build_object(
    'investor.read',     true,
    'usage.read',        CASE WHEN p_permissions ? 'usage.read' THEN COALESCE((p_permissions->>'usage.read')::boolean, true) ELSE COALESCE((v_old_perms->>'usage.read')::boolean, true) END,
    'users.verify',      CASE WHEN p_permissions ? 'users.verify' THEN COALESCE((p_permissions->>'users.verify')::boolean, false) ELSE COALESCE((v_old_perms->>'users.verify')::boolean, false) END,
    'complaints.manage', CASE WHEN p_permissions ? 'complaints.manage' THEN COALESCE((p_permissions->>'complaints.manage')::boolean, false) ELSE COALESCE((v_old_perms->>'complaints.manage')::boolean, false) END
  );

  -- Validate area scope when supplied
  IF p_area_scope IS NOT NULL AND jsonb_typeof(p_area_scope) = 'object' THEN
    v_scope_mode := lower(btrim(COALESCE(p_area_scope->>'mode', 'all')));
    IF v_scope_mode NOT IN ('all', 'province', 'districts') THEN
      RAISE EXCEPTION 'รูปแบบพื้นที่รับผิดชอบไม่ถูกต้อง (%)' , v_scope_mode USING ERRCODE = '22023';
    END IF;
    IF v_scope_mode = 'province' AND COALESCE(jsonb_array_length(COALESCE(p_area_scope->'province_codes', '[]'::jsonb)), 0) = 0 THEN
      RAISE EXCEPTION 'กรุณาเลือกอย่างน้อย 1 จังหวัดสำหรับพื้นที่รับผิดชอบ' USING ERRCODE = '22023';
    END IF;
    IF v_scope_mode = 'districts' AND COALESCE(jsonb_array_length(COALESCE(p_area_scope->'district_codes', '[]'::jsonb)), 0) = 0 THEN
      RAISE EXCEPTION 'กรุณาเลือกอย่างน้อย 1 อำเภอสำหรับพื้นที่รับผิดชอบ' USING ERRCODE = '22023';
    END IF;
    v_clean_scope := p_area_scope;
  ELSE
    v_clean_scope := COALESCE(v_old_scope, '{"mode":"all"}'::jsonb);
  END IF;

  UPDATE public.admin_profiles
     SET permissions = v_clean_perms,
         area_scope  = v_clean_scope,
         updated_at  = now()
   WHERE user_id = p_target_user_id;

  IF COALESCE((v_clean_perms->>'usage.read')::boolean, false) THEN
    v_summary_parts := array_append(v_summary_parts, 'คนใช้3แอป');
  END IF;
  IF COALESCE((v_clean_perms->>'users.verify')::boolean, false) THEN
    v_summary_parts := array_append(v_summary_parts, 'ตรวจอนุมัติ');
  END IF;
  IF COALESCE((v_clean_perms->>'complaints.manage')::boolean, false) THEN
    v_summary_parts := array_append(v_summary_parts, 'ร้องเรียน');
  END IF;

  v_scope_mode := COALESCE(v_clean_scope->>'mode', 'all');
  IF v_scope_mode = 'province' THEN
    v_scope_label := 'รายจังหวัด (' || COALESCE(jsonb_array_length(COALESCE(v_clean_scope->'province_codes', '[]'::jsonb))::text, '0') || ')';
  ELSIF v_scope_mode = 'districts' THEN
    v_scope_label := 'รายอำเภอ (' || COALESCE(jsonb_array_length(COALESCE(v_clean_scope->'district_codes', '[]'::jsonb))::text, '0') || ')';
  END IF;

  INSERT INTO public.admin_access_audit (
    actor_id,
    actor_name,
    target_user_id,
    target_name,
    action,
    old_permissions,
    new_permissions,
    old_summary,
    new_summary
  ) VALUES (
    v_owner,
    COALESCE(v_actor_name, 'Super Admin'),
    p_target_user_id,
    COALESCE(v_target_name, 'ผู้ลงทุน'),
    'ADMIN_PERMISSIONS_UPDATED',
    COALESCE(v_old_perms, '{"investor.read":true}'::jsonb),
    v_clean_perms,
    'พื้นที่เดิม: ' || COALESCE(v_old_scope->>'mode', 'all'),
    'สิทธิ์ผู้ถือหุ้น: ' || COALESCE(NULLIF(array_to_string(v_summary_parts, ', '), ''), 'ปันผลอย่างเดียว') || ' • พื้นที่: ' || v_scope_label
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_target_user_id,
    'permissions', v_clean_perms,
    'area_scope', v_clean_scope
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_owner_update_investor_permissions(bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_owner_update_investor_permissions(bigint, jsonb, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_owner_list_investors_with_permissions()
RETURNS TABLE(
  user_id bigint,
  display_name text,
  full_name text,
  phone text,
  email text,
  share_percent numeric,
  invested_capital_baht numeric,
  is_active boolean,
  account_status text,
  note text,
  permissions jsonb,
  area_scope jsonb,
  created_at timestamp with time zone,
  updated_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT
    s.user_id,
    COALESCE(s.display_name, u.full_name)::text,
    COALESCE(u.full_name, s.display_name)::text,
    COALESCE(u.phone, '')::text,
    COALESCE(u.email, '')::text,
    s.share_percent::numeric,
    COALESCE(s.invested_capital_baht, 0)::numeric,
    COALESCE(s.is_active, false)::boolean,
    COALESCE(u.status::text, CASE WHEN s.is_active THEN 'active' ELSE 'suspended' END),
    s.note::text,
    jsonb_build_object(
      'investor.read', true,
      'usage.read', COALESCE(ap.permissions->>'usage.read', 'true') = 'true',
      'users.verify', COALESCE(ap.permissions->>'users.verify', 'false') = 'true',
      'complaints.manage', COALESCE(ap.permissions->>'complaints.manage', 'false') = 'true'
    ),
    COALESCE(ap.area_scope, '{"mode":"all"}'::jsonb),
    s.created_at,
    s.updated_at
  FROM public.investor_shareholders s
  JOIN public.users u ON u.id = s.user_id
  LEFT JOIN public.admin_profiles ap ON ap.user_id = s.user_id
  ORDER BY s.share_percent DESC, s.user_id ASC;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_owner_list_investors_with_permissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_owner_list_investors_with_permissions() TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. Tighten Complaint RPCs to require complaints.manage (preserving reporter self-access)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_complaints(p_status complaint_status DEFAULT NULL::complaint_status)
RETURNS TABLE(id bigint, ticket_code character varying, subject character varying, category complaint_category, status complaint_status, priority smallint, reporter_name character varying, order_id bigint, created_at timestamp with time zone, msg_count integer)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('complaints.manage');
  RETURN QUERY
    SELECT c.id, c.ticket_code, c.subject, c.category, c.status, c.priority,
           u.full_name, c.order_id, c.created_at,
           (SELECT COUNT(*)::INT FROM complaint_messages m WHERE m.complaint_id = c.id)
    FROM complaints c
    JOIN users u ON u.id = c.reporter_id
    WHERE (p_status IS NULL OR c.status = p_status)
    ORDER BY c.priority ASC, c.created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_complaint_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v JSONB;
BEGIN
  PERFORM public.fn_assert_admin_permission('complaints.manage');
  SELECT jsonb_build_object(
    'open',         COUNT(*) FILTER (WHERE status = 'open'),
    'in_progress',  COUNT(*) FILTER (WHERE status = 'in_progress'),
    'resolved',     COUNT(*) FILTER (WHERE status = 'resolved'),
    'rejected',     COUNT(*) FILTER (WHERE status = 'rejected'),
    'closed',       COUNT(*) FILTER (WHERE status = 'closed'),
    'urgent',       COUNT(*) FILTER (WHERE priority = 1 AND status IN ('open','in_progress')),
    'today',        COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now())),
    'refund_total', COALESCE(SUM(refund_amount), 0)
  ) INTO v FROM complaints;
  RETURN v;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_assign(p_complaint_id bigint, p_priority smallint DEFAULT NULL::smallint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT; v_code VARCHAR(20);
BEGIN
  IF NOT public.fn_has_admin_permission('complaints.manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;
  v_me := public.fn_uid();

  UPDATE complaints
     SET assigned_to = v_me,
         priority    = COALESCE(p_priority, priority),
         status      = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
         updated_at  = now()
   WHERE id = p_complaint_id
   RETURNING ticket_code INTO v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;
  RETURN jsonb_build_object('ok', true, 'ticket_code', v_code);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_resolve(p_complaint_id bigint, p_status complaint_status, p_resolution text, p_refund numeric DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT; v_reporter BIGINT; v_code VARCHAR(20);
BEGIN
  IF NOT public.fn_has_admin_permission('complaints.manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;
  v_me := public.fn_uid();

  IF p_status NOT IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
  END IF;

  UPDATE complaints
     SET status = p_status, resolution = p_resolution,
         refund_amount = GREATEST(COALESCE(p_refund, 0), 0),
         assigned_to = v_me, resolved_at = now(), updated_at = now()
   WHERE id = p_complaint_id
   RETURNING reporter_id, ticket_code INTO v_reporter, v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;

  PERFORM fn_notify(v_reporter, 'complaint', 'เรื่องร้องเรียนได้ข้อสรุปแล้ว',
    'ตั๋ว ' || v_code || ' : ' || COALESCE(p_resolution, '-'),
    jsonb_build_object('complaint_id', p_complaint_id, 'refund', p_refund));

  RETURN jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_detail(p_complaint_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_me    BIGINT := fn_uid();
  v_admin BOOLEAN := public.fn_has_admin_permission('complaints.manage');
  v       JSONB;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT jsonb_build_object(
    'ok', true, 'is_admin_view', v_admin,
    'complaint', jsonb_build_object(
      'id', c.id, 'ticket_code', c.ticket_code, 'subject', c.subject,
      'detail', c.detail, 'category', c.category, 'status', c.status,
      'priority', c.priority, 'images', c.images,
      'order_id', c.order_id, 'order_no', o.order_no,
      'order_total',   CASE WHEN v_admin THEN o.total_amount END,
      'reporter_id',   CASE WHEN v_admin THEN c.reporter_id END,
      'reporter_name', CASE WHEN v_admin THEN ru.full_name END,
      'reporter_role', CASE WHEN v_admin THEN ru.role::TEXT END,
      'against_id',    CASE WHEN v_admin THEN c.against_id END,
      'against_name',  CASE WHEN v_admin THEN au.full_name END,
      'assigned_to',   CASE WHEN v_admin THEN c.assigned_to END,
      'resolution', c.resolution, 'refund_amount', c.refund_amount,
      'resolved_at', c.resolved_at, 'created_at', c.created_at
    ),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', m.id, 'sender_id', m.sender_id, 'sender_name', su.full_name,
               'sender_role', su.role::TEXT, 'message', m.message,
               'images', m.images, 'is_internal', m.is_internal,
               'created_at', m.created_at
             ) ORDER BY m.created_at)
      FROM complaint_messages m
      JOIN users su ON su.id = m.sender_id
      WHERE m.complaint_id = c.id
        AND (v_admin OR m.is_internal = false)
    ), '[]'::jsonb)
  ) INTO v
  FROM complaints c
  JOIN users ru ON ru.id = c.reporter_id
  LEFT JOIN users  au ON au.id = c.against_id
  LEFT JOIN orders o  ON o.id  = c.order_id
  WHERE c.id = p_complaint_id
    AND (v_admin OR c.reporter_id = v_me);

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  RETURN v;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_reply(p_complaint_id bigint, p_message text, p_images text[] DEFAULT '{}'::text[], p_internal boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_me       BIGINT := fn_uid();
  v_admin    BOOLEAN := public.fn_has_admin_permission('complaints.manage');
  v_owner    BIGINT;
  v_status   complaint_status;
  v_assigned BIGINT;
  v_code     VARCHAR(20);
  v_internal BOOLEAN;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF p_message IS NULL OR length(trim(p_message)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'EMPTY_MESSAGE');
  END IF;

  SELECT reporter_id, status, assigned_to, ticket_code
    INTO v_owner, v_status, v_assigned, v_code
  FROM complaints WHERE id = p_complaint_id;

  IF NOT FOUND OR NOT (v_admin OR v_owner = v_me) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  IF NOT v_admin AND v_status IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CASE_CLOSED');
  END IF;

  v_internal := v_admin AND COALESCE(p_internal, false);

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images, is_internal)
  VALUES (p_complaint_id, v_me, p_message, COALESCE(p_images,'{}'), v_internal);

  UPDATE complaints
     SET status = CASE WHEN v_admin AND status = 'open' THEN 'in_progress' ELSE status END,
         updated_at = now()
   WHERE id = p_complaint_id;

  IF NOT v_internal THEN
    IF v_admin AND v_owner <> v_me THEN
      PERFORM fn_notify(v_owner, 'complaint', 'มีข้อความใหม่ในเรื่องร้องเรียน',
        'ตั๋ว ' || v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    ELSIF NOT v_admin AND v_assigned IS NOT NULL THEN
      PERFORM fn_notify(v_assigned, 'complaint', 'ลูกค้าตอบกลับในเคส',
        v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$function$;

-- -----------------------------------------------------------------------------
-- 6. Tighten kyc-documents Storage SELECT / UPDATE to require users.verify
--    (keeps self-access for owners; blocks unpermitted investors; allows delegated investors)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users and admins read kyc documents" ON storage.objects;
CREATE POLICY "Users and admins read kyc documents"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'kyc-documents'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_has_admin_permission('users.verify')
    )
  );

DROP POLICY IF EXISTS "Users and admins update kyc documents" ON storage.objects;
CREATE POLICY "Users and admins update kyc documents"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'kyc-documents'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_has_admin_permission('users.verify')
    )
  )
  WITH CHECK (
    bucket_id = 'kyc-documents'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_has_admin_permission('users.verify')
    )
  );

COMMIT;
