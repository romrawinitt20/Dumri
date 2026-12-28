-- ============================================================================
-- Migration: v7.75 Mobile Admin Cloud Watchdog Control Panel & Suspend Actions
-- Upgrades fn_admin_get_cloud_watchdog_status() with suspended account list +
-- user details on recent 429 security blocks, adds 10s-throttled instant trigger
-- RPC (fn_admin_trigger_cloud_watchdog_now), and Super Admin account resolution
-- RPC (fn_admin_resolve_watchdog_suspended_user) with immutable audit logging.
-- ============================================================================

-- 1. Upgrade fn_admin_get_cloud_watchdog_status() with user metadata & suspended list
CREATE OR REPLACE FUNCTION public.fn_admin_get_cloud_watchdog_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_latest jsonb;
  v_24h jsonb;
  v_blocks jsonb;
  v_suspended jsonb;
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

-- 2. Super Admin instant manual Watchdog scan (10-second cooldown prevents spam)
CREATE OR REPLACE FUNCTION public.fn_admin_trigger_cloud_watchdog_now()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_recent_run boolean := false;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin required';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.cloud_watchdog_runs
    WHERE ran_at >= now() - interval '10 seconds'
  ) INTO v_recent_run;

  IF v_recent_run THEN
    RETURN public.fn_admin_get_cloud_watchdog_status()
      || jsonb_build_object('throttled', true, 'triggered_now', false);
  END IF;

  PERFORM public.fn_run_cloud_watchdog_5m();

  RETURN public.fn_admin_get_cloud_watchdog_status()
    || jsonb_build_object('throttled', false, 'triggered_now', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_trigger_cloud_watchdog_now() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_trigger_cloud_watchdog_now() TO authenticated, service_role;

-- 3. Super Admin resolution RPC for suspended accounts (restore_active / ban_permanent)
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

    -- Clear the recent burst window & dedup alert so the next 5m Watchdog run doesn't re-suspend immediately
    DELETE FROM public.security_rate_limit_blocks
    WHERE user_id = p_target_user_id
      AND created_at >= now() - interval '20 minutes';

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
