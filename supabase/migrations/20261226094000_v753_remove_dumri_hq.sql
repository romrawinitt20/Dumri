-- v7.53: Permanently decommission Dumri HQ (Autonomous AI Virtual Office)
-- 1. Unschedule cron job `dumri-autonomous-enterprise-24x7`
-- 2. Update `public.fn_run_daily_db_maintenance()` to remove `hq_autopilot_logs`
-- 3. Drop all 8 `public.hq_*` tables cleanly

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'dumri-autonomous-enterprise-24x7'
  ) THEN
    PERFORM cron.unschedule('dumri-autonomous-enterprise-24x7');
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'cron.unschedule notice: %', SQLERRM;
END;
$$;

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

  DELETE FROM public.auth_login_attempts
  WHERE COALESCE(last_attempt_at, first_failed_at) < now() - interval '14 days';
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

DROP TABLE IF EXISTS public.hq_antigravity_queue CASCADE;
DROP TABLE IF EXISTS public.hq_autopilot_logs CASCADE;
DROP TABLE IF EXISTS public.hq_ceo_directives CASCADE;
DROP TABLE IF EXISTS public.hq_ceo_escalations CASCADE;
DROP TABLE IF EXISTS public.hq_department_learnings CASCADE;
DROP TABLE IF EXISTS public.hq_project_knowledge CASCADE;
DROP TABLE IF EXISTS public.hq_tasks CASCADE;
DROP TABLE IF EXISTS public.hq_training_playbooks CASCADE;
