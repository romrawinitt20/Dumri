-- v8.05: Multi-app iOS push token isolation, chat alert channel metadata,
-- merchant_accepted Wave 2 fix, cash job credit shortfall alert & unassigned rider re-alerts.

-- 1. Deduplicate any accidental (user_id, app_variant, expo_push_token) rows before swapping UNIQUE constraint.
DELETE FROM public.user_push_tokens a
USING public.user_push_tokens b
WHERE a.id < b.id
  AND a.user_id = b.user_id
  AND a.app_variant = b.app_variant
  AND a.expo_push_token = b.expo_push_token;

ALTER TABLE public.user_push_tokens
  DROP CONSTRAINT IF EXISTS user_push_tokens_user_id_expo_push_token_key;

ALTER TABLE public.user_push_tokens
  DROP CONSTRAINT IF EXISTS user_push_tokens_user_variant_token_key;

ALTER TABLE public.user_push_tokens
  ADD CONSTRAINT user_push_tokens_user_variant_token_key
  UNIQUE (user_id, app_variant, expo_push_token);

-- 2. Variant-scoped push token registration (so 4 DUMRI apps sharing 1 iPhone APNs/Expo token never wipe each other out).
CREATE OR REPLACE FUNCTION public.fn_register_push_token(
  p_token text,
  p_app_variant text DEFAULT 'customer'::text,
  p_platform text DEFAULT 'android'::text,
  p_device_name text DEFAULT NULL::text,
  p_supports_custom_sound boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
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

  -- Only deactivate previous owner of the SAME app_variant on this device.
  UPDATE public.user_push_tokens
  SET is_active = false,
      updated_at = now()
  WHERE expo_push_token = v_token
    AND app_variant = v_variant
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
  ON CONFLICT (user_id, app_variant, expo_push_token)
  DO UPDATE SET
    platform = EXCLUDED.platform,
    device_name = COALESCE(EXCLUDED.device_name, public.user_push_tokens.device_name),
    supports_custom_sound = COALESCE(EXCLUDED.supports_custom_sound, false),
    is_active = true,
    last_seen_at = now(),
    updated_at = now();

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_register_push_token(text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_register_push_token(text, text, text, text, boolean) TO authenticated, service_role;

-- 3. Variant-scoped push token unregistration (backward-compatible 1-arg or 2-arg call).
DROP FUNCTION IF EXISTS public.fn_unregister_push_token(text);

CREATE OR REPLACE FUNCTION public.fn_unregister_push_token(
  p_token text DEFAULT NULL::text,
  p_app_variant text DEFAULT NULL::text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid BIGINT;
  v_token TEXT := NULLIF(btrim(COALESCE(p_token, '')), '');
  v_variant TEXT := NULLIF(lower(btrim(COALESCE(p_app_variant, ''))), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  v_uid := public.fn_my_user_id();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'user profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_variant IS NOT NULL AND v_variant NOT IN ('customer', 'merchant', 'rider', 'admin') THEN
    v_variant := NULL;
  END IF;

  IF v_token IS NOT NULL THEN
    UPDATE public.user_push_tokens
    SET is_active = false,
        updated_at = now()
    WHERE user_id = v_uid
      AND expo_push_token = v_token
      AND (v_variant IS NULL OR app_variant = v_variant);
  ELSE
    UPDATE public.user_push_tokens
    SET is_active = false,
        updated_at = now()
    WHERE user_id = v_uid
      AND is_active = true
      AND (v_variant IS NULL OR app_variant = v_variant);
  END IF;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_unregister_push_token(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_unregister_push_token(text, text) TO authenticated, service_role;

-- 4. Route order chat notifications to MAX-importance chat channel with message_id for dedup.
CREATE OR REPLACE FUNCTION public.fn_trg_order_chat_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_recipient_id bigint := NULL;
  v_target_variant text := NULL;
  v_reply_target text := NULL;
  v_sender_label text := 'คู่สนทนา';
  v_preview text;
BEGIN
  IF NEW.sender_role = 'system' THEN RETURN NEW; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  IF NEW.chat_channel = 'customer_rider' THEN
    IF NEW.sender_role = 'customer' THEN
      v_recipient_id := v_order.rider_id; v_target_variant := 'rider'; v_reply_target := 'customer'; v_sender_label := 'ลูกค้า';
    ELSIF NEW.sender_role = 'rider' THEN
      v_recipient_id := v_order.customer_id; v_target_variant := 'customer'; v_reply_target := 'rider'; v_sender_label := 'ไรเดอร์';
    END IF;
  ELSIF NEW.chat_channel = 'customer_merchant' THEN
    IF NEW.sender_role = 'customer' THEN
      v_recipient_id := v_order.merchant_id; v_target_variant := 'merchant'; v_reply_target := 'customer'; v_sender_label := 'ลูกค้า';
    ELSIF NEW.sender_role = 'merchant' THEN
      v_recipient_id := v_order.customer_id; v_target_variant := 'customer'; v_reply_target := 'merchant'; v_sender_label := 'ร้านค้า';
    END IF;
  ELSIF NEW.chat_channel = 'rider_merchant' THEN
    IF NEW.sender_role = 'rider' THEN
      v_recipient_id := v_order.merchant_id; v_target_variant := 'merchant'; v_reply_target := 'rider'; v_sender_label := 'ไรเดอร์';
    ELSIF NEW.sender_role = 'merchant' THEN
      v_recipient_id := v_order.rider_id; v_target_variant := 'rider'; v_reply_target := 'merchant'; v_sender_label := 'ร้านค้า';
    END IF;
  END IF;

  IF v_recipient_id IS NULL OR v_recipient_id = NEW.sender_user_id THEN RETURN NEW; END IF;

  v_preview := CASE
    WHEN NULLIF(btrim(COALESCE(NEW.message, '')), '') IS NOT NULL THEN left(btrim(NEW.message), 140)
    WHEN NULLIF(btrim(COALESCE(NEW.image_url, '')), '') IS NOT NULL THEN '📷 ส่งรูปภาพใหม่'
    ELSE 'มีข้อความใหม่'
  END;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_recipient_id,
    'system'::public.notif_type,
    '💬 ข้อความใหม่จาก' || v_sender_label || ' (' || COALESCE(v_order.order_no, '#' || NEW.order_id::text) || ')',
    v_preview,
    NEW.order_id,
    jsonb_build_object(
      'event', 'order_chat_message',
      'order_id', NEW.order_id,
      'order_no', v_order.order_no,
      'message_id', NEW.id,
      'chat_channel', NEW.chat_channel,
      'target', v_reply_target,
      'sender_role', NEW.sender_role,
      'sender_name', NEW.sender_name,
      'channel_id', 'dumri-chat-alert-v1',
      'target_app_variant', v_target_variant
    )
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_order_chat_notify() FROM PUBLIC, anon;

-- 5. Fix Wave 2 expansion: include merchant_accepted, skip self-pickup, bundle/VAT-aware credit calculation.
CREATE OR REPLACE FUNCTION public.fn_dispatch_rider_wave2_expansions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_ord record;
  v_rec record;
  v_shop_name text;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_shop_zone_id bigint;
  v_shop_addr text;
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_origin_addr text;
  v_order_no text;
  v_service text;
  v_req_vehicle text;
  v_req_credit numeric(12,2);
  v_bundle_slots integer := 1;
  v_display_payout numeric(12,2) := 0;
  v_job_title text;
  v_job_body text;
  v_expanded_orders integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(74720001) THEN
    RETURN 0;
  END IF;

  FOR v_ord IN
    SELECT o.*
    FROM public.orders o
    WHERE o.rider_id IS NULL
      AND COALESCE(o.delivery_mode, 'delivery') <> 'pickup'
      AND o.rider_wave2_notified = false
      AND o.rider_wave2_at IS NOT NULL
      AND o.rider_wave2_at <= now()
      AND o.status IN (
        'placed'::public.order_status,
        'merchant_accepted'::public.order_status,
        'preparing'::public.order_status,
        'ready_for_pickup'::public.order_status
      )
      AND (
        (
          lower(COALESCE(o.service_type, 'food')) = 'food'
          AND o.status IN (
            'merchant_accepted'::public.order_status,
            'preparing'::public.order_status,
            'ready_for_pickup'::public.order_status
          )
        )
        OR (
          lower(COALESCE(o.service_type, 'food')) IN ('ride', 'mart', 'parcel', 'express')
          AND o.status = 'placed'::public.order_status
        )
      )
    ORDER BY o.rider_wave2_at ASC
    LIMIT 30
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET rider_wave2_notified = true
    WHERE (
      (
        v_ord.bundle_group_id IS NOT NULL
        AND bundle_group_id = v_ord.bundle_group_id
        AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      )
      OR id = v_ord.id
    )
      AND rider_id IS NULL
      AND rider_wave2_notified = false;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_expanded_orders := v_expanded_orders + 1;

    IF NOT (
      v_ord.payment_method = 'cash'::public.payment_method
      OR v_ord.payment_status = 'paid'::public.payment_status
    ) THEN
      CONTINUE;
    END IF;

    v_shop_name := NULL;
    v_shop_lat := NULL;
    v_shop_lng := NULL;
    v_shop_zone_id := NULL;
    v_shop_addr := '';

    IF v_ord.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name, mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
        INTO v_shop_name, v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
      FROM public.merchant_profiles mp
      WHERE mp.user_id = v_ord.merchant_id
      LIMIT 1;
    END IF;

    v_origin_lat := COALESCE(v_ord.pickup_lat, v_shop_lat);
    v_origin_lng := COALESCE(v_ord.pickup_lng, v_shop_lng);
    v_origin_addr := COALESCE(NULLIF(btrim(v_shop_addr), ''), v_ord.pickup_address, '');
    v_order_no := COALESCE(v_ord.order_no, '#' || v_ord.id::text);
    v_service := lower(COALESCE(v_ord.service_type, 'food'));
    v_req_vehicle := public.fn_order_required_vehicle(v_service, v_ord.vehicle_type);

    IF v_ord.bundle_group_id IS NOT NULL THEN
      SELECT
        GREATEST(1, COUNT(*)::int),
        COALESCE(SUM(public.fn_required_rider_cash_credit(
          lower(COALESCE(bo.service_type, 'food')),
          (CASE
            WHEN COALESCE(bo.vat_enabled, false) AND COALESCE(bo.vat_mode, 'exclusive') = 'exclusive'
              THEN COALESCE(bo.subtotal, 0) + COALESCE(bo.vat_amount, 0)
            ELSE COALESCE(bo.subtotal, 0)
          END),
          bo.platform_fee,
          bo.payment_method::text
        )), 0)::numeric(12,2),
        COALESCE(SUM(COALESCE(bo.rider_payout, 0)), COALESCE(v_ord.rider_payout, 15))::numeric(12,2)
      INTO v_bundle_slots, v_req_credit, v_display_payout
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_ord.bundle_group_id
        AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);
    ELSE
      v_bundle_slots := 1;
      v_req_credit := public.fn_required_rider_cash_credit(
        v_service,
        (CASE
          WHEN COALESCE(v_ord.vat_enabled, false) AND COALESCE(v_ord.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(v_ord.subtotal, 0) + COALESCE(v_ord.vat_amount, 0)
          ELSE COALESCE(v_ord.subtotal, 0)
        END),
        v_ord.platform_fee,
        v_ord.payment_method::text
      );
      v_display_payout := COALESCE(v_ord.rider_payout, 15);
    END IF;

    IF v_ord.status = 'ready_for_pickup'::public.order_status THEN
      v_job_title := CASE WHEN v_bundle_slots >= 2 THEN '🍽️ งานสั่งพ่วง (' || v_bundle_slots::text || ' ร้าน) พร้อมรับ!' ELSE '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!' END;
      v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
        ' พร้อมรับแล้ว ค่ารอบ ฿' || v_display_payout::text;
    ELSIF v_service = 'ride' THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚗 มีงานเรียกรถยนต์ใหม่!' ELSE '🛵 มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_ord.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
    ELSIF v_service IN ('mart', 'parcel', 'express') THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚚 มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_ord.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
    ELSIF v_bundle_slots >= 2 THEN
      v_job_title := '🛍️ มีงานสั่งพ่วง ' || v_bundle_slots::text || ' ร้าน (โบนัส +฿1)!';
      v_job_body := 'เริ่มที่ ' || COALESCE(NULLIF(btrim(v_shop_name), ''), v_order_no) ||
        ' ค่ารอบรวม ฿' || v_display_payout::text;
    ELSE
      v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
      v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
        ' ค่ารอบ ฿' || v_display_payout::text;
    END IF;

    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        CASE
          WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
            THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
          ELSE NULL
        END AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND NOT (u.id = ANY(COALESCE(v_ord.rider_wave1_rider_ids, '{}'::bigint[])))
        AND u.id IS DISTINCT FROM v_ord.customer_id
        AND u.id IS DISTINCT FROM v_ord.merchant_id
        AND (
          v_ord.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_ord.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
        AND public.fn_is_rider_in_local_district_wave2(
          v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
          rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
        )
      ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        v_job_title,
        v_job_body,
        v_ord.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 2,
          'order_id', v_ord.id,
          'order_no', v_ord.order_no,
          'bundle_group_id', v_ord.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_ord.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_ord.payment_method::text,
          'subtotal', v_ord.subtotal,
          'platform_fee', COALESCE(v_ord.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
    END LOOP;
  END LOOP;

  RETURN v_expanded_orders;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_dispatch_rider_wave2_expansions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_rider_wave2_expansions() TO service_role;

-- 6. Enhance fn_dispatch_order_smart_wave with 1-time cash credit shortfall alert for nearby riders.
CREATE OR REPLACE FUNCTION public.fn_dispatch_order_smart_wave(
  p_order_id bigint,
  p_exclude_rider_id bigint DEFAULT NULL::bigint,
  p_is_ready_alert boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_shop_name text := NULL;
  v_shop_lat numeric := NULL;
  v_shop_lng numeric := NULL;
  v_shop_zone_id bigint := NULL;
  v_shop_addr text := '';
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_origin_addr text;
  v_order_no text;
  v_service text;
  v_req_vehicle text;
  v_req_credit numeric(12,2) := 0;
  v_bundle_slots integer := 1;
  v_display_payout numeric(12,2) := 0;
  v_job_title text;
  v_job_body text;
  v_wave1_ids bigint[] := '{}'::bigint[];
  v_notified_cnt integer := 0;
  v_shortfall_cnt integer := 0;
  v_rec record;
BEGIN
  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR v_o.rider_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_unassigned');
  END IF;

  IF v_o.merchant_id IS NOT NULL THEN
    SELECT mp.shop_name, mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
      INTO v_shop_name, v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_o.merchant_id
    LIMIT 1;
  END IF;

  v_origin_lat := COALESCE(v_o.pickup_lat, v_shop_lat);
  v_origin_lng := COALESCE(v_o.pickup_lng, v_shop_lng);
  v_origin_addr := COALESCE(NULLIF(btrim(v_shop_addr), ''), v_o.pickup_address, '');
  v_order_no := COALESCE(v_o.order_no, '#' || v_o.id::text);
  v_service := lower(COALESCE(v_o.service_type, 'food'));
  v_req_vehicle := public.fn_order_required_vehicle(v_service, v_o.vehicle_type);

  IF v_o.bundle_group_id IS NOT NULL THEN
    SELECT
      GREATEST(1, COUNT(*)::int),
      COALESCE(SUM(public.fn_required_rider_cash_credit(
        lower(COALESCE(bo.service_type, 'food')),
        (CASE
          WHEN COALESCE(bo.vat_enabled, false) AND COALESCE(bo.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(bo.subtotal, 0) + COALESCE(bo.vat_amount, 0)
          ELSE COALESCE(bo.subtotal, 0)
        END),
        bo.platform_fee,
        bo.payment_method::text
      )), 0)::numeric(12,2),
      COALESCE(SUM(COALESCE(bo.rider_payout, 0)), COALESCE(v_o.rider_payout, 15))::numeric(12,2)
    INTO v_bundle_slots, v_req_credit, v_display_payout
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);
  ELSE
    v_bundle_slots := 1;
    v_req_credit := public.fn_required_rider_cash_credit(
      v_service,
      (CASE
        WHEN COALESCE(v_o.vat_enabled, false) AND COALESCE(v_o.vat_mode, 'exclusive') = 'exclusive'
          THEN COALESCE(v_o.subtotal, 0) + COALESCE(v_o.vat_amount, 0)
        ELSE COALESCE(v_o.subtotal, 0)
      END),
      v_o.platform_fee,
      v_o.payment_method::text
    );
    v_display_payout := COALESCE(v_o.rider_payout, 15);
  END IF;

  IF p_is_ready_alert THEN
    v_job_title := CASE WHEN v_bundle_slots >= 2 THEN '🍽️ งานสั่งพ่วง (' || v_bundle_slots::text || ' ร้าน) พร้อมรับ!' ELSE '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!' END;
    v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' พร้อมรับแล้ว ค่ารอบ ฿' || v_display_payout::text;
  ELSIF v_service = 'ride' THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚗 มีงานเรียกรถยนต์ใหม่!' ELSE '🛵 มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSIF v_service IN ('mart', 'parcel', 'express') THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚚 มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSIF v_bundle_slots >= 2 THEN
    v_job_title := '🛍️ มีงานสั่งพ่วง ' || v_bundle_slots::text || ' ร้าน (โบนัส +฿1)!';
    v_job_body := 'เริ่มที่ ' || COALESCE(NULLIF(btrim(v_shop_name), ''), v_order_no) ||
      ' ค่ารอบรวม ฿' || v_display_payout::text;
  ELSE
    v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
    v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' ค่ารอบ ฿' || v_display_payout::text;
  END IF;

  IF p_is_ready_alert
     AND p_exclude_rider_id IS NULL
     AND v_o.rider_wave2_at IS NOT NULL
     AND now() >= v_o.rider_wave2_at THEN
    UPDATE public.orders
    SET rider_wave2_notified = true
    WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
       OR id = v_o.id;

    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        CASE
          WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
            THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
          ELSE NULL
        END AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND u.id IS DISTINCT FROM v_o.customer_id
        AND u.id IS DISTINCT FROM v_o.merchant_id
        AND (
          v_o.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_o.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
        AND public.fn_is_rider_in_local_district_wave2(
          v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
          rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
        )
      ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        v_job_title,
        v_job_body,
        v_o.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 2,
          'order_id', v_o.id,
          'order_no', v_o.order_no,
          'bundle_group_id', v_o.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_o.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_o.payment_method::text,
          'subtotal', v_o.subtotal,
          'platform_fee', COALESCE(v_o.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_notified_cnt := v_notified_cnt + 1;
    END LOOP;

    IF v_req_credit > 0 THEN
      FOR v_rec IN
        SELECT
          u.id AS rider_uid,
          CASE
            WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
              THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
            ELSE NULL
          END AS dist_km
        FROM public.users u
        JOIN public.rider_profiles rp ON rp.user_id = u.id
        CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
        WHERE u.role = 'rider'::public.user_role
          AND u.status = 'active'::public.user_status
          AND rp.is_verified = true
          AND rp.is_online = true
          AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
          AND u.id IS DISTINCT FROM v_o.customer_id
          AND u.id IS DISTINCT FROM v_o.merchant_id
          AND (
            v_o.bundle_group_id IS NULL
            OR NOT EXISTS (
              SELECT 1 FROM public.orders bo
              WHERE bo.bundle_group_id = v_o.bundle_group_id
                AND bo.merchant_id = u.id
            )
          )
          AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
          AND (
            CASE
              WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
              ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
            END
          )
          AND COALESCE(pol.is_debt_overdue, false) = false
          AND COALESCE(pol.effective_available_credit, 0) < v_req_credit
          AND public.fn_is_rider_in_local_district_wave2(
            v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
            rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.notifications n
            WHERE n.user_id = u.id
              AND (
                n.order_id = v_o.id
                OR (v_o.bundle_group_id IS NOT NULL AND n.data->>'bundle_group_id' = v_o.bundle_group_id)
              )
              AND n.data->>'event' IN ('rider_cash_job_shortfall', 'rider_new_job')
          )
        ORDER BY dist_km ASC NULLS LAST, u.id ASC
        LIMIT 10
      LOOP
        INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
        VALUES (
          v_rec.rider_uid,
          'order'::public.notif_type,
          '💵 มีงานเงินสดใหม่ใกล้คุณ (เครดิตไม่พอรับงาน)',
          'งาน ' || v_order_no || ' ค่ารอบ ฿' || v_display_payout::text || ' ต้องใช้เครดิต ฿' || ceil(v_req_credit)::text || ' — เติมเครดิตเพื่อกดรับงานได้ทันที',
          v_o.id,
          jsonb_build_object(
            'event', 'rider_cash_job_shortfall',
            'order_id', v_o.id,
            'order_no', v_o.order_no,
            'bundle_group_id', v_o.bundle_group_id,
            'required_credit', ceil(v_req_credit),
            'rider_payout', v_display_payout,
            'payment_method', v_o.payment_method::text,
            'channel_id', 'dumri-orders-alert-v2',
            'target_app_variant', 'rider'
          )
        );
        v_shortfall_cnt := v_shortfall_cnt + 1;
      END LOOP;
    END IF;

    RETURN jsonb_build_object('ok', true, 'wave', 2, 'notified', v_notified_cnt, 'shortfall_notified', v_shortfall_cnt);
  END IF;

  IF v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL THEN
    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng) AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
        AND u.id IS DISTINCT FROM v_o.customer_id
        AND u.id IS DISTINCT FROM v_o.merchant_id
        AND (
          v_o.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_o.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND rp.last_lat IS NOT NULL
        AND rp.last_lng IS NOT NULL
        AND rp.last_location_at IS NOT NULL
        AND rp.last_location_at >= now() - interval '15 minutes'
        AND rp.last_lat BETWEEN (v_origin_lat - 0.035) AND (v_origin_lat + 0.035)
        AND rp.last_lng BETWEEN (v_origin_lng - 0.035) AND (v_origin_lng + 0.035)
        AND public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng) <= 3.0
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
      ORDER BY dist_km ASC, active_load ASC, u.id ASC
      LIMIT 5
    LOOP
      v_wave1_ids := array_append(v_wave1_ids, v_rec.rider_uid);
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        '⚡ ' || v_job_title,
        'สิทธิ์ใกล้ร้าน (' || COALESCE(v_rec.dist_km::text, '0') || ' กม.) • ' || v_job_body,
        v_o.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 1,
          'wave_window_sec', 20,
          'order_id', v_o.id,
          'order_no', v_o.order_no,
          'bundle_group_id', v_o.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_o.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_o.payment_method::text,
          'subtotal', v_o.subtotal,
          'platform_fee', COALESCE(v_o.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_notified_cnt := v_notified_cnt + 1;
    END LOOP;
  END IF;

  IF COALESCE(cardinality(v_wave1_ids), 0) > 0 THEN
    UPDATE public.orders
    SET rider_wave1_started_at = now(),
        rider_wave2_at = now() + interval '20 seconds',
        rider_wave2_notified = false,
        rider_wave1_rider_ids = v_wave1_ids
    WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
       OR id = v_o.id;

    IF v_req_credit > 0 THEN
      FOR v_rec IN
        SELECT
          u.id AS rider_uid,
          CASE
            WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
              THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
            ELSE NULL
          END AS dist_km
        FROM public.users u
        JOIN public.rider_profiles rp ON rp.user_id = u.id
        CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
        WHERE u.role = 'rider'::public.user_role
          AND u.status = 'active'::public.user_status
          AND rp.is_verified = true
          AND rp.is_online = true
          AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
          AND u.id IS DISTINCT FROM v_o.customer_id
          AND u.id IS DISTINCT FROM v_o.merchant_id
          AND (
            v_o.bundle_group_id IS NULL
            OR NOT EXISTS (
              SELECT 1 FROM public.orders bo
              WHERE bo.bundle_group_id = v_o.bundle_group_id
                AND bo.merchant_id = u.id
            )
          )
          AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
          AND (
            CASE
              WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
              ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
            END
          )
          AND COALESCE(pol.is_debt_overdue, false) = false
          AND COALESCE(pol.effective_available_credit, 0) < v_req_credit
          AND public.fn_is_rider_in_local_district_wave2(
            v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
            rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.notifications n
            WHERE n.user_id = u.id
              AND (
                n.order_id = v_o.id
                OR (v_o.bundle_group_id IS NOT NULL AND n.data->>'bundle_group_id' = v_o.bundle_group_id)
              )
              AND n.data->>'event' IN ('rider_cash_job_shortfall', 'rider_new_job')
          )
        ORDER BY dist_km ASC NULLS LAST, u.id ASC
        LIMIT 10
      LOOP
        INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
        VALUES (
          v_rec.rider_uid,
          'order'::public.notif_type,
          '💵 มีงานเงินสดใหม่ใกล้คุณ (เครดิตไม่พอรับงาน)',
          'งาน ' || v_order_no || ' ค่ารอบ ฿' || v_display_payout::text || ' ต้องใช้เครดิต ฿' || ceil(v_req_credit)::text || ' — เติมเครดิตเพื่อกดรับงานได้ทันที',
          v_o.id,
          jsonb_build_object(
            'event', 'rider_cash_job_shortfall',
            'order_id', v_o.id,
            'order_no', v_o.order_no,
            'bundle_group_id', v_o.bundle_group_id,
            'required_credit', ceil(v_req_credit),
            'rider_payout', v_display_payout,
            'payment_method', v_o.payment_method::text,
            'channel_id', 'dumri-orders-alert-v2',
            'target_app_variant', 'rider'
          )
        );
        v_shortfall_cnt := v_shortfall_cnt + 1;
      END LOOP;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'wave', 1,
      'wave1_riders', v_wave1_ids,
      'notified', v_notified_cnt,
      'shortfall_notified', v_shortfall_cnt
    );
  END IF;

  UPDATE public.orders
  SET rider_wave1_started_at = now(),
      rider_wave2_at = now(),
      rider_wave2_notified = true,
      rider_wave1_rider_ids = '{}'::bigint[]
  WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
     OR id = v_o.id;

  FOR v_rec IN
    SELECT
      u.id AS rider_uid,
      CASE
        WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
          THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
        ELSE NULL
      END AS dist_km,
      public.fn_rider_total_active_workload(u.id) AS active_load
    FROM public.users u
    JOIN public.rider_profiles rp ON rp.user_id = u.id
    CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
    WHERE u.role = 'rider'::public.user_role
      AND u.status = 'active'::public.user_status
      AND rp.is_verified = true
      AND rp.is_online = true
      AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
      AND u.id IS DISTINCT FROM v_o.customer_id
      AND u.id IS DISTINCT FROM v_o.merchant_id
      AND (
        v_o.bundle_group_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.orders bo
          WHERE bo.bundle_group_id = v_o.bundle_group_id
            AND bo.merchant_id = u.id
        )
      )
      AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
      AND (
        CASE
          WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
          ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
        END
      )
      AND COALESCE(pol.is_debt_overdue, false) = false
      AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
      AND public.fn_is_rider_in_local_district_wave2(
        v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
        rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
      )
    ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
    LIMIT 30
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_rec.rider_uid,
      'order'::public.notif_type,
      v_job_title,
      v_job_body,
      v_o.id,
      jsonb_build_object(
        'event', 'rider_new_job',
        'dispatch_wave', 2,
        'order_id', v_o.id,
        'order_no', v_o.order_no,
        'bundle_group_id', v_o.bundle_group_id,
        'bundle_shop_count', v_bundle_slots,
        'service_type', v_service,
        'vehicle_type', v_req_vehicle,
        'shop_name', COALESCE(v_shop_name, ''),
        'rider_payout', v_display_payout,
        'distance_km', v_o.distance_km,
        'rider_to_shop_km', v_rec.dist_km,
        'payment_method', v_o.payment_method::text,
        'subtotal', v_o.subtotal,
        'platform_fee', COALESCE(v_o.platform_fee, 2),
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'rider'
      )
    );
    v_notified_cnt := v_notified_cnt + 1;
  END LOOP;

  IF v_req_credit > 0 THEN
    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        CASE
          WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
            THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
          ELSE NULL
        END AS dist_km
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
        AND u.id IS DISTINCT FROM v_o.customer_id
        AND u.id IS DISTINCT FROM v_o.merchant_id
        AND (
          v_o.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_o.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND COALESCE(pol.effective_available_credit, 0) < v_req_credit
        AND public.fn_is_rider_in_local_district_wave2(
          v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
          rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.user_id = u.id
            AND (
              n.order_id = v_o.id
              OR (v_o.bundle_group_id IS NOT NULL AND n.data->>'bundle_group_id' = v_o.bundle_group_id)
            )
            AND n.data->>'event' IN ('rider_cash_job_shortfall', 'rider_new_job')
        )
      ORDER BY dist_km ASC NULLS LAST, u.id ASC
      LIMIT 10
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        '💵 มีงานเงินสดใหม่ใกล้คุณ (เครดิตไม่พอรับงาน)',
        'งาน ' || v_order_no || ' ค่ารอบ ฿' || v_display_payout::text || ' ต้องใช้เครดิต ฿' || ceil(v_req_credit)::text || ' — เติมเครดิตเพื่อกดรับงานได้ทันที',
        v_o.id,
        jsonb_build_object(
          'event', 'rider_cash_job_shortfall',
          'order_id', v_o.id,
          'order_no', v_o.order_no,
          'bundle_group_id', v_o.bundle_group_id,
          'required_credit', ceil(v_req_credit),
          'rider_payout', v_display_payout,
          'payment_method', v_o.payment_method::text,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_shortfall_cnt := v_shortfall_cnt + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('ok', true, 'wave', 2, 'notified', v_notified_cnt, 'shortfall_notified', v_shortfall_cnt);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_dispatch_order_smart_wave(bigint, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_order_smart_wave(bigint, bigint, boolean) TO service_role;

-- 7. Unassigned rider job re-alert columns, RPC & 30s pg_cron schedule (max 2 re-alerts, 45s spacing, 25m window).
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS rider_realert_count SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rider_last_realert_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.fn_dispatch_pending_rider_realerts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_ord RECORD;
  v_rec RECORD;
  v_shop_name text;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_shop_zone_id bigint;
  v_shop_addr text;
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_origin_addr text;
  v_order_no text;
  v_service text;
  v_req_vehicle text;
  v_req_credit numeric(12,2);
  v_bundle_slots integer := 1;
  v_display_payout numeric(12,2) := 0;
  v_job_title text;
  v_job_body text;
  v_last_alert_at TIMESTAMPTZ;
  v_next_attempt SMALLINT;
  v_sent INTEGER := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(74720002) THEN
    RETURN 0;
  END IF;

  FOR v_ord IN
    SELECT o.*
    FROM public.orders o
    WHERE o.rider_id IS NULL
      AND COALESCE(o.delivery_mode, 'delivery') <> 'pickup'
      AND o.rider_wave2_notified = true
      AND o.rider_realert_count < 2
      AND (
        o.payment_method = 'cash'::public.payment_method
        OR o.payment_status = 'paid'::public.payment_status
      )
      AND (
        COALESCE(o.is_scheduled, false) = false
        OR (o.rider_dispatch_at IS NOT NULL AND now() >= o.rider_dispatch_at)
        OR o.rider_scheduled_dispatched_at IS NOT NULL
      )
      AND COALESCE(o.accepted_at, o.rider_wave2_at, o.placed_at) >= now() - interval '25 minutes'
      AND (
        (
          lower(COALESCE(o.service_type, 'food')) = 'food'
          AND o.status IN (
            'merchant_accepted'::public.order_status,
            'preparing'::public.order_status,
            'ready_for_pickup'::public.order_status
          )
        )
        OR (
          lower(COALESCE(o.service_type, 'food')) IN ('ride', 'parcel', 'express')
          AND o.status = 'placed'::public.order_status
        )
      )
      AND (
        o.bundle_group_id IS NULL
        OR (
          NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = o.bundle_group_id
              AND bo.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
          )
          AND o.id = (
            SELECT MIN(bo2.id) FROM public.orders bo2
            WHERE bo2.bundle_group_id = o.bundle_group_id
              AND bo2.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
          )
        )
      )
    ORDER BY COALESCE(o.accepted_at, o.placed_at) ASC
    LIMIT 30
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    v_last_alert_at := COALESCE(
      v_ord.rider_last_realert_at,
      v_ord.rider_wave2_at,
      v_ord.accepted_at,
      v_ord.placed_at
    );

    IF v_last_alert_at IS NULL OR v_last_alert_at > now() - interval '45 seconds' THEN
      CONTINUE;
    END IF;

    v_next_attempt := v_ord.rider_realert_count + 1;

    UPDATE public.orders
    SET rider_realert_count = v_next_attempt,
        rider_last_realert_at = now()
    WHERE (
      (
        v_ord.bundle_group_id IS NOT NULL
        AND bundle_group_id = v_ord.bundle_group_id
        AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      )
      OR id = v_ord.id
    )
      AND rider_id IS NULL
      AND rider_realert_count = v_ord.rider_realert_count;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_shop_name := NULL;
    v_shop_lat := NULL;
    v_shop_lng := NULL;
    v_shop_zone_id := NULL;
    v_shop_addr := '';

    IF v_ord.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name, mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
        INTO v_shop_name, v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
      FROM public.merchant_profiles mp
      WHERE mp.user_id = v_ord.merchant_id
      LIMIT 1;
    END IF;

    v_origin_lat := COALESCE(v_ord.pickup_lat, v_shop_lat);
    v_origin_lng := COALESCE(v_ord.pickup_lng, v_shop_lng);
    v_origin_addr := COALESCE(NULLIF(btrim(v_shop_addr), ''), v_ord.pickup_address, '');
    v_order_no := COALESCE(v_ord.order_no, '#' || v_ord.id::text);
    v_service := lower(COALESCE(v_ord.service_type, 'food'));
    v_req_vehicle := public.fn_order_required_vehicle(v_service, v_ord.vehicle_type);

    IF v_ord.bundle_group_id IS NOT NULL THEN
      SELECT
        GREATEST(1, COUNT(*)::int),
        COALESCE(SUM(public.fn_required_rider_cash_credit(
          lower(COALESCE(bo.service_type, 'food')),
          (CASE
            WHEN COALESCE(bo.vat_enabled, false) AND COALESCE(bo.vat_mode, 'exclusive') = 'exclusive'
              THEN COALESCE(bo.subtotal, 0) + COALESCE(bo.vat_amount, 0)
            ELSE COALESCE(bo.subtotal, 0)
          END),
          bo.platform_fee,
          bo.payment_method::text
        )), 0)::numeric(12,2),
        COALESCE(SUM(COALESCE(bo.rider_payout, 0)), COALESCE(v_ord.rider_payout, 15))::numeric(12,2)
      INTO v_bundle_slots, v_req_credit, v_display_payout
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_ord.bundle_group_id
        AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);
    ELSE
      v_bundle_slots := 1;
      v_req_credit := public.fn_required_rider_cash_credit(
        v_service,
        (CASE
          WHEN COALESCE(v_ord.vat_enabled, false) AND COALESCE(v_ord.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(v_ord.subtotal, 0) + COALESCE(v_ord.vat_amount, 0)
          ELSE COALESCE(v_ord.subtotal, 0)
        END),
        v_ord.platform_fee,
        v_ord.payment_method::text
      );
      v_display_payout := COALESCE(v_ord.rider_payout, 15);
    END IF;

    IF v_ord.status = 'ready_for_pickup'::public.order_status THEN
      v_job_title := CASE WHEN v_bundle_slots >= 2 THEN 'งานสั่งพ่วง (' || v_bundle_slots::text || ' ร้าน) พร้อมรับ!' ELSE 'อาหารทำเสร็จแล้ว พร้อมรับทันที!' END;
      v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
        ' พร้อมรับแล้ว ค่ารอบ ฿' || v_display_payout::text;
    ELSIF v_service = 'ride' THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN 'มีงานเรียกรถยนต์ใหม่!' ELSE 'มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || v_display_payout::text || ' กดเปิดรับงานได้ทันที';
    ELSIF v_service IN ('parcel', 'express') THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN 'มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE 'มีงานส่งพัสดุใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || v_display_payout::text || ' กดเปิดรับงานได้ทันที';
    ELSIF v_bundle_slots >= 2 THEN
      v_job_title := 'มีงานสั่งพ่วง ' || v_bundle_slots::text || ' ร้าน (โบนัส +฿1)!';
      v_job_body := 'เริ่มที่ ' || COALESCE(NULLIF(btrim(v_shop_name), ''), v_order_no) ||
        ' ค่ารอบรวม ฿' || v_display_payout::text;
    ELSE
      v_job_title := 'ออเดอดำริมาแล้วนะครับ!';
      v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
        ' ค่ารอบ ฿' || v_display_payout::text;
    END IF;

    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        CASE
          WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
            THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
          ELSE NULL
        END AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND u.id IS DISTINCT FROM v_ord.customer_id
        AND u.id IS DISTINCT FROM v_ord.merchant_id
        AND (
          v_ord.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_ord.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
        AND public.fn_is_rider_in_local_district_wave2(
          v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
          rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
        )
      ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        '🔔 แจ้งเตือนงานว่างรอบที่ ' || v_next_attempt::text || '/2: ' || v_job_title,
        v_job_body,
        v_ord.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 2,
          'realert_attempt', v_next_attempt,
          'max_realerts', 2,
          'order_id', v_ord.id,
          'order_no', v_ord.order_no,
          'bundle_group_id', v_ord.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_ord.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_ord.payment_method::text,
          'subtotal', v_ord.subtotal,
          'platform_fee', COALESCE(v_ord.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_sent := v_sent + 1;
    END LOOP;
  END LOOP;

  RETURN v_sent;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_dispatch_pending_rider_realerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_pending_rider_realerts() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'dumri-rider-unassigned-realert') THEN
    PERFORM cron.unschedule('dumri-rider-unassigned-realert');
  END IF;
  PERFORM cron.schedule(
    'dumri-rider-unassigned-realert',
    '30 seconds',
    $cron$SELECT public.fn_dispatch_pending_rider_realerts();$cron$
  );
END $$;
