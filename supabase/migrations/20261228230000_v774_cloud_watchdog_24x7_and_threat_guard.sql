-- ============================================================================
-- Migration: v7.74 DUMRI 24/7 Cloud Watchdog & Threat Guard
-- Layer 1 of Option 1 (24/7 Autonomous Cloud Protection even when laptop is off)
--
-- Capabilities:
--   1. Threat signal logging (429 rate-limit hits & suspicious slip probes)
--   2. Safe deterministic auto-healing under existing Founder rules:
--      - Unlock stuck 'busy' community technicians/volunteers with 0 active jobs/SOS
--      - Kick off stalled unscheduled multi-shop bundle rider wave dispatch
--      - Clear 12h+ stale ghost-online riders with 0 active food/laundry jobs
--   3. Automatic temporary suspension (status = 'suspended') of abusive non-admin
--      accounts hitting >= 10 rate_limit_429 blocks in 10m or rapid failed slip probes
--      + immutable forensic record in public.audit_logs + critical Admin Push alert
--   4. Deduplicated 24/7 Push Alerts to Admin mobile for unanswered SOS (>3m),
--      pending slips (>15m), pending rider top-ups (>15m), pending refunds (>2h),
--      pending withdrawals (>12h), recent pg_cron failures, and DB/Storage capacity
--   5. Super Admin read RPC (fn_admin_get_cloud_watchdog_status) + 5m pg_cron job
-- ============================================================================

-- 1. Tables (all strictly RLS-enabled, Super Admin SELECT only)
CREATE TABLE IF NOT EXISTS public.security_rate_limit_blocks (
  id bigserial PRIMARY KEY,
  user_id bigint REFERENCES public.users(id) ON DELETE CASCADE,
  signal_type text NOT NULL CHECK (
    signal_type = ANY (
      ARRAY[
        'rate_limit_429'::text,
        'duplicate_slip_attempt'::text,
        'unauthorized_rpc_attempt'::text,
        'suspicious_burst'::text
      ]
    )
  ),
  context text NOT NULL DEFAULT 'general',
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sec_rl_blocks_user_signal_created
  ON public.security_rate_limit_blocks (user_id, signal_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sec_rl_blocks_created
  ON public.security_rate_limit_blocks (created_at DESC);

ALTER TABLE public.security_rate_limit_blocks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'security_rate_limit_blocks'
      AND policyname = 'security_rate_limit_blocks_admin_select'
  ) THEN
    CREATE POLICY security_rate_limit_blocks_admin_select
      ON public.security_rate_limit_blocks
      FOR SELECT
      TO authenticated
      USING (public.fn_is_admin());
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.cloud_watchdog_runs (
  id bigserial PRIMARY KEY,
  ran_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (
    status = ANY (ARRAY['healthy'::text, 'healed'::text, 'warning'::text, 'critical'::text])
  ),
  auto_healed_count integer NOT NULL DEFAULT 0 CHECK (auto_healed_count >= 0),
  threats_blocked_count integer NOT NULL DEFAULT 0 CHECK (threats_blocked_count >= 0),
  alerts_sent_count integer NOT NULL DEFAULT 0 CHECK (alerts_sent_count >= 0),
  db_size_mb numeric(10,2) NOT NULL DEFAULT 0 CHECK (db_size_mb <> 'NaN'::numeric AND db_size_mb >= 0),
  storage_size_mb numeric(10,2) NOT NULL DEFAULT 0 CHECK (storage_size_mb <> 'NaN'::numeric AND storage_size_mb >= 0),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_cloud_watchdog_runs_ran_at
  ON public.cloud_watchdog_runs (ran_at DESC);

ALTER TABLE public.cloud_watchdog_runs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'cloud_watchdog_runs'
      AND policyname = 'cloud_watchdog_runs_admin_select'
  ) THEN
    CREATE POLICY cloud_watchdog_runs_admin_select
      ON public.cloud_watchdog_runs
      FOR SELECT
      TO authenticated
      USING (public.fn_is_admin());
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.security_watchdog_alerts (
  alert_key text PRIMARY KEY,
  category text NOT NULL,
  severity text NOT NULL CHECK (
    severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text])
  ),
  last_alerted_at timestamptz NOT NULL DEFAULT now(),
  hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE public.security_watchdog_alerts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'security_watchdog_alerts'
      AND policyname = 'security_watchdog_alerts_admin_select'
  ) THEN
    CREATE POLICY security_watchdog_alerts_admin_select
      ON public.security_watchdog_alerts
      FOR SELECT
      TO authenticated
      USING (public.fn_is_admin());
  END IF;
END $$;

-- 2. Internal throttled security signal recorder (service_role / internal only)
CREATE OR REPLACE FUNCTION public.fn_record_security_signal(
  p_user_id bigint,
  p_signal_type text,
  p_context text DEFAULT 'general',
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_signal text := COALESCE(NULLIF(btrim(p_signal_type), ''), 'suspicious_burst');
  v_ctx text := COALESCE(NULLIF(btrim(p_context), ''), 'general');
  v_recent_10m integer := 0;
BEGIN
  IF v_signal NOT IN ('rate_limit_429', 'duplicate_slip_attempt', 'unauthorized_rpc_attempt', 'suspicious_burst') THEN
    v_signal := 'suspicious_burst';
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id > 0 THEN
    -- Anti-DB-bloat throttle: max 1 row per 2s per (user, signal, context) & max 60 rows / 10m per user
    IF EXISTS (
      SELECT 1
      FROM public.security_rate_limit_blocks b
      WHERE b.user_id = p_user_id
        AND b.signal_type = v_signal
        AND b.context = v_ctx
        AND b.created_at >= now() - interval '2 seconds'
    ) THEN
      RETURN;
    END IF;

    SELECT COUNT(*)::int
      INTO v_recent_10m
    FROM public.security_rate_limit_blocks b
    WHERE b.user_id = p_user_id
      AND b.created_at >= now() - interval '10 minutes';

    IF v_recent_10m >= 60 THEN
      RETURN;
    END IF;
  END IF;

  INSERT INTO public.security_rate_limit_blocks (user_id, signal_type, context, meta, created_at)
  VALUES (
    CASE WHEN p_user_id IS NOT NULL AND p_user_id > 0 THEN p_user_id ELSE NULL END,
    v_signal,
    left(v_ctx, 100),
    COALESCE(p_meta, '{}'::jsonb),
    now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_record_security_signal(bigint, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_record_security_signal(bigint, text, text, jsonb) TO service_role;

-- 3. Upgrade fn_check_and_record_slip_rate_limit to record rate_limit_429 blocks
CREATE OR REPLACE FUNCTION public.fn_check_and_record_slip_rate_limit(
  p_user_id bigint,
  p_context text DEFAULT 'slip_verify',
  p_max_10m integer DEFAULT 8,
  p_max_1h integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cnt_10m integer := 0;
  v_cnt_1h integer := 0;
  v_ctx text := COALESCE(NULLIF(btrim(p_context), ''), 'slip_verify');
BEGIN
  IF p_user_id IS NULL OR p_user_id <= 0 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_user');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('slip_rate:' || p_user_id::text));

  SELECT
    COUNT(*) FILTER (WHERE created_at >= now() - interval '10 minutes')::int,
    COUNT(*)::int
    INTO v_cnt_10m, v_cnt_1h
  FROM public.slip_verify_rate_limits
  WHERE user_id = p_user_id
    AND created_at >= now() - interval '1 hour';

  IF v_cnt_10m >= GREATEST(1, COALESCE(p_max_10m, 8)) THEN
    PERFORM public.fn_record_security_signal(
      p_user_id,
      'rate_limit_429',
      v_ctx,
      jsonb_build_object('reason', 'rate_limit_10m', 'count_10m', v_cnt_10m, 'count_1h', v_cnt_1h)
    );
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'rate_limit_10m',
      'count_10m', v_cnt_10m,
      'count_1h', v_cnt_1h
    );
  END IF;

  IF v_cnt_1h >= GREATEST(1, COALESCE(p_max_1h, 20)) THEN
    PERFORM public.fn_record_security_signal(
      p_user_id,
      'rate_limit_429',
      v_ctx,
      jsonb_build_object('reason', 'rate_limit_1h', 'count_10m', v_cnt_10m, 'count_1h', v_cnt_1h)
    );
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'rate_limit_1h',
      'count_10m', v_cnt_10m,
      'count_1h', v_cnt_1h
    );
  END IF;

  INSERT INTO public.slip_verify_rate_limits (user_id, context, created_at)
  VALUES (p_user_id, v_ctx, now());

  RETURN jsonb_build_object(
    'allowed', true,
    'count_10m', v_cnt_10m + 1,
    'count_1h', v_cnt_1h + 1
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_check_and_record_slip_rate_limit(bigint, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_check_and_record_slip_rate_limit(bigint, text, integer, integer) TO service_role;

-- 4. Deduplicated admin mobile Push alert helper (prevents notification spam)
CREATE OR REPLACE FUNCTION public.fn_watchdog_emit_deduped_admin_alert(
  p_alert_key text,
  p_category text,
  p_severity text,
  p_cooldown_minutes integer,
  p_permission text,
  p_notif_type public.notif_type,
  p_title text,
  p_body text,
  p_data jsonb DEFAULT '{}'::jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_last_at timestamptz;
  v_cooldown integer := GREATEST(1, COALESCE(p_cooldown_minutes, 30));
  v_sev text := CASE WHEN p_severity IN ('info', 'warning', 'critical') THEN p_severity ELSE 'warning' END;
  v_notified integer := 0;
BEGIN
  IF NULLIF(btrim(p_alert_key), '') IS NULL THEN
    RETURN 0;
  END IF;

  SELECT last_alerted_at
    INTO v_last_at
  FROM public.security_watchdog_alerts
  WHERE alert_key = p_alert_key;

  IF v_last_at IS NOT NULL AND v_last_at >= now() - make_interval(mins => v_cooldown) THEN
    UPDATE public.security_watchdog_alerts
    SET hit_count = hit_count + 1,
        payload = COALESCE(p_data, payload)
    WHERE alert_key = p_alert_key;
    RETURN 0;
  END IF;

  INSERT INTO public.security_watchdog_alerts (alert_key, category, severity, last_alerted_at, hit_count, payload)
  VALUES (p_alert_key, COALESCE(NULLIF(btrim(p_category), ''), 'ops'), v_sev, now(), 1, COALESCE(p_data, '{}'::jsonb))
  ON CONFLICT (alert_key) DO UPDATE
    SET category = EXCLUDED.category,
        severity = EXCLUDED.severity,
        last_alerted_at = now(),
        hit_count = public.security_watchdog_alerts.hit_count + 1,
        payload = EXCLUDED.payload;

  SELECT public.fn_notify_active_admins(
    p_permission,
    p_notif_type,
    p_title,
    p_body,
    NULL,
    COALESCE(p_data, '{}'::jsonb) || jsonb_build_object(
      'event', COALESCE(p_data->>'event', 'cloud_watchdog_alert'),
      'watchdog_alert_key', p_alert_key,
      'severity', v_sev
    )
  ) INTO v_notified;

  IF COALESCE(v_notified, 0) > 0 THEN
    RETURN 1;
  END IF;
  RETURN 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_watchdog_emit_deduped_admin_alert(text, text, text, integer, text, public.notif_type, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_watchdog_emit_deduped_admin_alert(text, text, text, integer, text, public.notif_type, text, text, jsonb) TO service_role;

-- 5. Core 24/7 Cloud Watchdog (runs every 5 minutes via pg_cron, even when laptop is off)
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

  -- [THREAT DEFENSE] Auto-suspend active non-admin accounts flooding rate_limit_429 or rapid failed slip probes
  FOR v_abuser IN
    SELECT
      u.id AS user_id,
      u.role::text AS user_role,
      u.phone,
      (
        SELECT COUNT(*)::int
        FROM public.security_rate_limit_blocks b
        WHERE b.user_id = u.id
          AND b.signal_type = 'rate_limit_429'
          AND b.created_at >= now() - interval '10 minutes'
      ) AS blocks_10m,
      (
        SELECT COUNT(*)::int
        FROM public.security_rate_limit_blocks b
        WHERE b.user_id = u.id
          AND b.signal_type = 'rate_limit_429'
          AND b.created_at >= now() - interval '15 minutes'
      ) AS blocks_15m,
      (
        SELECT COUNT(*)::int
        FROM public.slip_verify_rate_limits sr
        WHERE sr.user_id = u.id
          AND sr.context IN ('slip_verify', 'auto_verify_slip', 'rider_topup_slip', 'laundry_slip')
          AND sr.created_at >= now() - interval '15 minutes'
      ) AS slip_calls_15m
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
      v_should_suspend boolean := false;
      v_reason text := '';
      v_verified_15m integer := 0;
    BEGIN
      IF v_abuser.blocks_10m >= 10 THEN
        v_should_suspend := true;
        v_reason := 'flood_rate_limit_429_' || v_abuser.blocks_10m::text || '_in_10m';
      ELSIF v_abuser.slip_calls_15m >= 6 AND v_abuser.blocks_15m >= 3 THEN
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
          v_reason := 'rapid_failed_slip_probe_' || v_abuser.slip_calls_15m::text || '_calls_' || v_abuser.blocks_15m::text || '_blocks';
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
              'blocks_10m', v_abuser.blocks_10m,
              'blocks_15m', v_abuser.blocks_15m,
              'slip_calls_15m', v_abuser.slip_calls_15m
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

  -- Self-prune old logs once per hour to keep DB lean forever
  IF EXTRACT(MINUTE FROM now()) < 5 THEN
    DELETE FROM public.security_rate_limit_blocks WHERE created_at < now() - interval '30 days';
    DELETE FROM public.security_watchdog_alerts WHERE last_alerted_at < now() - interval '30 days';
    DELETE FROM public.cloud_watchdog_runs WHERE status = 'healthy' AND ran_at < now() - interval '7 days';
    GET DIAGNOSTICS v_pruned_rows = ROW_COUNT;
    DELETE FROM public.cloud_watchdog_runs WHERE status <> 'healthy' AND ran_at < now() - interval '90 days';
  END IF;

  IF v_threats_blocked > 0 OR v_open_sos > 0 THEN
    v_status := 'critical';
  ELSIF v_failed_crons > 0 OR v_pending_slips > 0 OR v_pending_topups > 0 OR v_pending_refunds > 0 OR v_pending_withdrawals > 0 OR v_db_size_mb >= 5600 OR v_storage_size_mb >= 70000 THEN
    v_status := 'warning';
  ELSIF v_auto_healed > 0 THEN
    v_status := 'healed';
  ELSE
    v_status := 'healthy';
  END IF;

  v_summary := jsonb_build_object(
    'ok', true,
    'status', v_status,
    'healed', jsonb_build_object(
      'community_providers_unlocked', v_healed_providers,
      'bundle_waves_kicked', v_healed_bundles,
      'ghost_riders_offlined', v_healed_riders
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

-- 6. Super Admin Read RPC for Mobile App / AI Guardian inspection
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
    SELECT id, user_id, signal_type, context, meta, created_at
    FROM public.security_rate_limit_blocks
    ORDER BY created_at DESC
    LIMIT 10
  ) b;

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

-- 7. Schedule pg_cron job every 5 minutes (idempotent)
DO $$
DECLARE
  v_jid bigint;
BEGIN
  FOR v_jid IN
    SELECT jobid FROM cron.job WHERE jobname = 'dumri-cloud-watchdog-5m'
  LOOP
    PERFORM cron.unschedule(v_jid);
  END LOOP;

  PERFORM cron.schedule(
    'dumri-cloud-watchdog-5m',
    '*/5 * * * *',
    'SELECT public.fn_run_cloud_watchdog_5m();'
  );
END;
$$;
