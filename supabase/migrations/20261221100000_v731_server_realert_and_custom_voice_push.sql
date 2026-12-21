-- ============================================================================
-- Migration: 20261221100000_v731_server_realert_and_custom_voice_push.sql
-- Purpose:
--   1. Track per-device native custom voice capability (`supports_custom_sound`)
--      on `public.user_push_tokens` and upgrade `fn_register_push_token` (single
--      5-arg signature with DEFAULT false so legacy v7 builds remain 100% compatible).
--   2. Add Server Re-Alert columns & partial index on `public.orders` for
--      pending merchant orders waiting acceptance (45s interval, max 2 rounds).
--   3. Create `fn_dispatch_pending_merchant_realerts()` (cron/service_role only)
--      and schedule pg_cron job `dumri-merchant-order-realert` every 30 seconds.
-- ============================================================================

-- 1. Custom Thai voice channel capability on public.user_push_tokens
ALTER TABLE public.user_push_tokens
  ADD COLUMN IF NOT EXISTS supports_custom_sound BOOLEAN NOT NULL DEFAULT false;

DROP FUNCTION IF EXISTS public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.fn_register_push_token(
  p_token TEXT,
  p_app_variant TEXT DEFAULT 'customer',
  p_platform TEXT DEFAULT 'android',
  p_device_name TEXT DEFAULT NULL,
  p_supports_custom_sound BOOLEAN DEFAULT false
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_uid BIGINT;
  v_token TEXT := btrim(COALESCE(p_token, ''));
  v_variant TEXT := lower(btrim(COALESCE(p_app_variant, 'customer')));
  v_platform TEXT := lower(btrim(COALESCE(p_platform, 'android')));
  v_device TEXT := NULLIF(left(btrim(COALESCE(p_device_name, '')), 120), '');
  v_custom_sound BOOLEAN := COALESCE(p_supports_custom_sound, false);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  v_uid := public.fn_my_user_id();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'user profile not found' USING ERRCODE = '42501';
  END IF;

  IF length(v_token) < 20 OR length(v_token) > 255 THEN
    RETURN false;
  END IF;

  IF NOT (v_token LIKE 'ExponentPushToken[%' OR v_token LIKE 'ExpoPushToken[%') THEN
    RETURN false;
  END IF;

  IF v_variant NOT IN ('customer', 'merchant', 'rider', 'admin') THEN
    v_variant := 'customer';
  END IF;

  IF v_platform NOT IN ('android', 'ios', 'web') THEN
    v_platform := 'android';
  END IF;

  -- Prevent push leakage across accounts sharing the same device
  UPDATE public.user_push_tokens
  SET is_active = false,
      updated_at = now()
  WHERE expo_push_token = v_token
    AND user_id <> v_uid
    AND is_active = true;

  INSERT INTO public.user_push_tokens (
    user_id,
    expo_push_token,
    app_variant,
    platform,
    device_name,
    supports_custom_sound,
    is_active,
    last_seen_at,
    created_at,
    updated_at
  )
  VALUES (
    v_uid,
    v_token,
    v_variant,
    v_platform,
    v_device,
    v_custom_sound,
    true,
    now(),
    now(),
    now()
  )
  ON CONFLICT (user_id, expo_push_token)
  DO UPDATE SET
    app_variant = EXCLUDED.app_variant,
    platform = EXCLUDED.platform,
    device_name = COALESCE(EXCLUDED.device_name, public.user_push_tokens.device_name),
    supports_custom_sound = COALESCE(EXCLUDED.supports_custom_sound, false),
    is_active = true,
    last_seen_at = now(),
    updated_at = now();

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated;

-- 2. Server Re-Alert columns & zero-cost partial index on public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS merchant_realert_count SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS merchant_last_realert_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_orders_pending_merchant_realert
  ON public.orders (placed_at)
  WHERE status = 'placed'::public.order_status
    AND merchant_id IS NOT NULL
    AND merchant_realert_count < 2;

-- 3. Server Re-Alert dispatcher (45s interval, max 2 rounds per pending merchant order)
CREATE OR REPLACE FUNCTION public.fn_dispatch_pending_merchant_realerts()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_rec RECORD;
  v_last_alert_at TIMESTAMPTZ;
  v_next_attempt SMALLINT;
  v_order_no TEXT;
  v_sent INTEGER := 0;
BEGIN
  -- Prevent overlapping cron ticks from double-alerting the same order
  IF NOT pg_try_advisory_xact_lock(73145001) THEN
    RETURN 0;
  END IF;

  FOR v_rec IN
    SELECT
      o.id,
      o.order_no,
      o.merchant_id,
      o.total_amount,
      o.subtotal,
      o.placed_at,
      o.merchant_scheduled_notified_at,
      o.merchant_alert_at,
      o.merchant_realert_count,
      o.merchant_last_realert_at
    FROM public.orders o
    JOIN public.users u
      ON u.id = o.merchant_id
     AND u.status = 'active'::public.user_status
    WHERE o.status = 'placed'::public.order_status
      AND o.merchant_id IS NOT NULL
      AND o.merchant_realert_count < 2
      AND (
        o.payment_method = 'cash'::public.payment_method
        OR o.payment_status = 'paid'::public.payment_status
      )
      AND (
        COALESCE(o.is_scheduled, false) = false
        OR o.merchant_scheduled_notified_at IS NOT NULL
        OR (o.merchant_alert_at IS NOT NULL AND now() >= o.merchant_alert_at)
      )
      AND COALESCE(o.merchant_scheduled_notified_at, o.merchant_alert_at, o.placed_at) >= now() - interval '30 minutes'
    ORDER BY o.placed_at ASC
    LIMIT 50
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    -- Measure 45s from the last actual merchant alert (handles PromptPay paid delay & scheduled dispatch accurately)
    SELECT COALESCE(
      v_rec.merchant_last_realert_at,
      (
        SELECT MAX(n.created_at)
        FROM public.notifications n
        WHERE n.order_id = v_rec.id
          AND n.user_id = v_rec.merchant_id
          AND n.type = 'order'::public.notif_type
      ),
      v_rec.merchant_scheduled_notified_at,
      v_rec.placed_at
    ) INTO v_last_alert_at;

    IF v_last_alert_at IS NULL
       OR now() < v_last_alert_at + interval '45 seconds'
       OR v_last_alert_at < now() - interval '15 minutes' THEN
      CONTINUE;
    END IF;

    v_next_attempt := v_rec.merchant_realert_count + 1;

    UPDATE public.orders
    SET merchant_realert_count = v_next_attempt,
        merchant_last_realert_at = now()
    WHERE id = v_rec.id
      AND status = 'placed'::public.order_status
      AND merchant_realert_count = v_rec.merchant_realert_count;

    IF FOUND THEN
      v_order_no := COALESCE(v_rec.order_no, '#' || v_rec.id::TEXT);
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.merchant_id,
        'order'::public.notif_type,
        '🔔 แจ้งเตือนซ้ำรอบที่ ' || v_next_attempt::TEXT || '/2: ออเดอร์ดำริยังรอรับ!',
        'ออเดอร์ ' || v_order_no || ' ยอด ฿' || round(COALESCE(v_rec.total_amount, 0))::TEXT || ' ยังรอร้านกดรับ กรุณาเปิดแอปตรวจสอบทันที',
        v_rec.id,
        jsonb_build_object(
          'event', 'merchant_order_realert',
          'realert_attempt', v_next_attempt,
          'max_realerts', 2,
          'order_id', v_rec.id,
          'order_no', v_rec.order_no,
          'total_amount', v_rec.total_amount,
          'subtotal', v_rec.subtotal,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
      v_sent := v_sent + 1;
    END IF;
  END LOOP;

  RETURN v_sent;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_dispatch_pending_merchant_realerts() FROM PUBLIC, anon, authenticated;

-- 4. Schedule pg_cron job every 30 seconds (idempotent)
DO $$
DECLARE
  v_jid BIGINT;
BEGIN
  FOR v_jid IN
    SELECT jobid FROM cron.job WHERE jobname = 'dumri-merchant-order-realert'
  LOOP
    PERFORM cron.unschedule(v_jid);
  END LOOP;

  PERFORM cron.schedule(
    'dumri-merchant-order-realert',
    '30 seconds',
    'SELECT public.fn_dispatch_pending_merchant_realerts();'
  );
END;
$$;
