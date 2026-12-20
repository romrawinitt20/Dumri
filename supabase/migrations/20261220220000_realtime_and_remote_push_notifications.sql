-- ============================================================================
-- Migration: 20261220220000_realtime_and_remote_push_notifications.sql
-- Purpose:
--   1. Enable Supabase Realtime + REPLICA IDENTITY FULL for orders, laundry_orders, notifications
--   2. Create user_push_tokens table with strict per-user RLS + register/unregister RPCs
--   3. Add privacy-safe order-event notification trigger (PromptPay paid -> merchant,
--      new available job -> online verified riders, food ready -> assigned rider)
--   4. Add zero-waste remote push trigger calling Edge Function `dumri-send-push` via pg_net
-- ============================================================================

-- 1. Enable Supabase Realtime publication & REPLICA IDENTITY FULL (idempotent)
DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['orders', 'laundry_orders', 'notifications'] LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = v_table
    ) THEN
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_table);

      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END IF;
  END LOOP;
END;
$$;

-- 2. Create public.user_push_tokens with strict RLS
CREATE TABLE IF NOT EXISTS public.user_push_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expo_push_token TEXT NOT NULL,
  app_variant TEXT NOT NULL DEFAULT 'customer'
    CHECK (app_variant IN ('customer', 'merchant', 'rider', 'admin')),
  platform TEXT NOT NULL DEFAULT 'android'
    CHECK (platform IN ('android', 'ios', 'web')),
  device_name TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, expo_push_token)
);

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_active
  ON public.user_push_tokens (user_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_token
  ON public.user_push_tokens (expo_push_token);

ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_push_tokens_select_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_select_own
  ON public.user_push_tokens
  FOR SELECT
  TO authenticated
  USING (user_id = public.fn_my_user_id());

DROP POLICY IF EXISTS user_push_tokens_insert_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_insert_own
  ON public.user_push_tokens
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = public.fn_my_user_id());

DROP POLICY IF EXISTS user_push_tokens_update_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_update_own
  ON public.user_push_tokens
  FOR UPDATE
  TO authenticated
  USING (user_id = public.fn_my_user_id())
  WITH CHECK (user_id = public.fn_my_user_id());

DROP POLICY IF EXISTS user_push_tokens_delete_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_delete_own
  ON public.user_push_tokens
  FOR DELETE
  TO authenticated
  USING (user_id = public.fn_my_user_id());

-- 3. RPCs: Register / Unregister Expo Push Tokens
CREATE OR REPLACE FUNCTION public.fn_register_push_token(
  p_token TEXT,
  p_app_variant TEXT DEFAULT 'customer',
  p_platform TEXT DEFAULT 'android',
  p_device_name TEXT DEFAULT NULL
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
    is_active = true,
    last_seen_at = now(),
    updated_at = now();

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_unregister_push_token(
  p_token TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_uid BIGINT;
  v_token TEXT := NULLIF(btrim(COALESCE(p_token, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  v_uid := public.fn_my_user_id();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'user profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_token IS NOT NULL THEN
    UPDATE public.user_push_tokens
    SET is_active = false,
        updated_at = now()
    WHERE user_id = v_uid
      AND expo_push_token = v_token;
  ELSE
    UPDATE public.user_push_tokens
    SET is_active = false,
        updated_at = now()
    WHERE user_id = v_uid
      AND is_active = true;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_unregister_push_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_unregister_push_token(TEXT) TO authenticated;

-- 4. Order-Event Notification Trigger (privacy-safe notifications without loosening orders RLS)
CREATE OR REPLACE FUNCTION public.fn_trg_orders_notify_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_order_no TEXT;
  v_shop_name TEXT;
  v_service TEXT;
  v_delivery_mode TEXT;
  v_is_paid_or_cash BOOLEAN;
  v_sched_ready BOOLEAN;
  v_emit_rider_pool BOOLEAN := false;
  v_job_title TEXT;
  v_job_body TEXT;
  v_rider_rec RECORD;
BEGIN
  v_order_no := COALESCE(NEW.order_no, '#' || NEW.id::TEXT);
  v_service := lower(COALESCE(NEW.service_type, 'food'));
  v_delivery_mode := lower(COALESCE(NEW.delivery_mode, 'delivery'));
  v_is_paid_or_cash := (
    NEW.payment_method = 'cash'::public.payment_method
    OR NEW.payment_status = 'paid'::public.payment_status
  );
  v_sched_ready := (
    COALESCE(NEW.is_scheduled, false) = false
    OR (NEW.rider_dispatch_at IS NOT NULL AND now() >= NEW.rider_dispatch_at)
    OR NEW.rider_scheduled_dispatched_at IS NOT NULL
  );

  -- Case A: Merchant PromptPay Paid (pending_payment -> placed, or payment_status becomes paid while placed)
  IF TG_OP = 'UPDATE'
     AND NEW.merchant_id IS NOT NULL
     AND NEW.status = 'placed'::public.order_status
     AND (
       OLD.status = 'pending_payment'::public.order_status
       OR (
         OLD.payment_status IS DISTINCT FROM 'paid'::public.payment_status
         AND NEW.payment_status = 'paid'::public.payment_status
       )
     ) THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      NEW.merchant_id,
      'order'::public.notif_type,
      '🔔 ออเดอร์ชำระเงินแล้ว! พร้อมรับงาน',
      'ออเดอร์ ' || v_order_no || ' ยอด ฿' || round(COALESCE(NEW.total_amount, 0))::TEXT || ' ชำระพร้อมเพย์เรียบร้อย กดรับออเดอร์ได้เลย',
      NEW.id,
      jsonb_build_object(
        'event', 'merchant_new_order_paid',
        'order_id', NEW.id,
        'order_no', NEW.order_no,
        'total_amount', NEW.total_amount,
        'subtotal', NEW.subtotal,
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'merchant'
      )
    );
  END IF;

  -- Case B: Online Verified Riders New Job Pool (privacy-safe — no phone or exact address)
  IF NEW.rider_id IS NULL AND v_is_paid_or_cash AND v_sched_ready THEN
    IF v_service = 'food' AND v_delivery_mode = 'delivery' THEN
      IF TG_OP = 'UPDATE' AND (
        (
          NEW.status = 'preparing'::public.order_status
          AND OLD.status IS DISTINCT FROM 'preparing'::public.order_status
        )
        OR (
          NEW.status = 'ready_for_pickup'::public.order_status
          AND OLD.status NOT IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
        )
      ) THEN
        v_emit_rider_pool := true;
      ELSIF TG_OP = 'INSERT' AND NEW.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status) THEN
        v_emit_rider_pool := true;
      END IF;
    ELSIF v_service IN ('ride', 'mart', 'parcel', 'express') THEN
      IF (TG_OP = 'INSERT' AND NEW.status = 'placed'::public.order_status)
         OR (
           TG_OP = 'UPDATE'
           AND NEW.status = 'placed'::public.order_status
           AND OLD.status IS DISTINCT FROM 'placed'::public.order_status
         ) THEN
        v_emit_rider_pool := true;
      END IF;
    END IF;
  END IF;

  IF v_emit_rider_pool THEN
    IF NEW.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name INTO v_shop_name
      FROM public.merchant_profiles mp
      WHERE mp.user_id = NEW.merchant_id
      LIMIT 1;
    END IF;

    IF v_service = 'ride' THEN
      v_job_title := '🛵 มีงานเรียกรถรับ-ส่งใหม่!';
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 20)::TEXT || ' กดเปิดรับงานได้ทันที';
    ELSIF v_service IN ('mart', 'parcel', 'express') THEN
      v_job_title := '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!';
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 20)::TEXT || ' กดเปิดรับงานได้ทันที';
    ELSE
      v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
      v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 15)::TEXT;
    END IF;

    FOR v_rider_rec IN
      SELECT u.id AS rider_uid
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND (
          SELECT COUNT(*)
          FROM public.orders ao
          WHERE ao.rider_id = u.id
            AND COALESCE(ao.delivery_mode, 'delivery') <> 'pickup'
            AND ao.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
        ) < 3
      ORDER BY u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rider_rec.rider_uid,
        'order'::public.notif_type,
        v_job_title,
        v_job_body,
        NEW.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'order_id', NEW.id,
          'order_no', NEW.order_no,
          'service_type', v_service,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', NEW.rider_payout,
          'distance_km', NEW.distance_km,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
    END LOOP;
  END IF;

  -- Case C: Assigned Rider Food Ready
  IF TG_OP = 'UPDATE'
     AND NEW.rider_id IS NOT NULL
     AND NEW.status = 'ready_for_pickup'::public.order_status
     AND OLD.status IS DISTINCT FROM 'ready_for_pickup'::public.order_status THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      NEW.rider_id,
      'order'::public.notif_type,
      '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
      'ออเดอร์ ' || v_order_no || ' ร้านเตรียมเสร็จแล้ว เข้ารับได้เลย',
      NEW.id,
      jsonb_build_object(
        'event', 'rider_food_ready',
        'order_id', NEW.id,
        'order_no', NEW.order_no,
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'rider'
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_notify_events ON public.orders;
CREATE TRIGGER trg_orders_notify_events
  AFTER INSERT OR UPDATE OF status, payment_status
  ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_orders_notify_events();

-- 5. Zero-waste Remote Push Dispatch Trigger calling Edge Function `dumri-send-push`
CREATE OR REPLACE FUNCTION public.fn_dispatch_remote_push_on_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_cron_key TEXT;
BEGIN
  -- Zero-waste guard: skip HTTP call if user has no active push token registered
  IF NOT EXISTS (
    SELECT 1
    FROM public.user_push_tokens
    WHERE user_id = NEW.user_id
      AND is_active = true
  ) THEN
    RETURN NEW;
  END IF;

  v_cron_key := COALESCE(
    (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1),
    ''
  );

  IF v_cron_key = '' THEN
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM net.http_post(
      url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-send-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-dumri-cron-key', v_cron_key
      ),
      body := jsonb_build_object(
        'notification_id', NEW.id,
        'user_id', NEW.user_id,
        'type', NEW.type::TEXT,
        'title', NEW.title,
        'body', COALESCE(NEW.body, ''),
        'order_id', NEW.order_id,
        'data', COALESCE(NEW.data, '{}'::jsonb)
      ),
      timeout_milliseconds := 10000
    );
  EXCEPTION
    WHEN OTHERS THEN
      RETURN NEW;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispatch_remote_push ON public.notifications;
CREATE TRIGGER trg_dispatch_remote_push
  AFTER INSERT
  ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_dispatch_remote_push_on_notification();
