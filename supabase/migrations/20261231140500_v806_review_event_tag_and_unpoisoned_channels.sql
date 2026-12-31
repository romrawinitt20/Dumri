-- v8.06: Tag review notifications cleanly as merchant_new_review / rider_new_review
-- on default unpoisoned channel, and route chat alerts to dumri-chat-alert-v2.

-- 1. Update public.fn_submit_review with explicit review event tags & default channel
CREATE OR REPLACE FUNCTION public.fn_submit_review(
  p_order_id bigint,
  p_merchant_rating smallint DEFAULT NULL::smallint,
  p_merchant_comment text DEFAULT NULL::text,
  p_rider_rating smallint DEFAULT NULL::smallint,
  p_rider_comment text DEFAULT NULL::text,
  p_tags text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_uid();
  v_o record;
  v_n int := 0;
  v_had_merchant boolean := false;
  v_had_rider boolean := false;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF (p_merchant_rating IS NOT NULL AND NOT (p_merchant_rating BETWEEN 1 AND 5))
     OR (p_rider_rating IS NOT NULL AND NOT (p_rider_rating BETWEEN 1 AND 5)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_RATING');
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF v_o.customer_id <> v_me THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER'); END IF;
  IF v_o.status <> 'delivered' THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED'); END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'merchant'
    ) INTO v_had_merchant;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id, p_merchant_rating, left(COALESCE(p_merchant_comment, ''), 1000), COALESCE(p_tags, '{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    IF NOT v_had_merchant THEN
      PERFORM public.fn_notify(
        v_o.merchant_id,
        'order',
        'ได้รับรีวิวใหม่',
        'ลูกค้าให้ ' || p_merchant_rating || ' ดาว',
        jsonb_build_object(
          'event', 'merchant_new_review',
          'order_id', p_order_id,
          'rating', p_merchant_rating,
          'channel_id', 'default',
          'target_app_variant', 'merchant'
        )
      );
    END IF;
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'rider'
    ) INTO v_had_rider;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id, p_rider_rating, left(COALESCE(p_rider_comment, ''), 1000), COALESCE(p_tags, '{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    IF NOT v_had_rider THEN
      PERFORM public.fn_notify(
        v_o.rider_id,
        'order',
        'ได้รับรีวิวใหม่',
        'ลูกค้าให้ ' || p_rider_rating || ' ดาว',
        jsonb_build_object(
          'event', 'rider_new_review',
          'order_id', p_order_id,
          'rating', p_rider_rating,
          'channel_id', 'default',
          'target_app_variant', 'rider'
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_submit_review(bigint, smallint, text, smallint, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_submit_review(bigint, smallint, text, smallint, text, text[]) TO authenticated, service_role;

-- 2. Update public.fn_submit_review_v2 with explicit review event tags & default channel
CREATE OR REPLACE FUNCTION public.fn_submit_review_v2(
  p_order_id bigint,
  p_merchant_rating smallint DEFAULT NULL::smallint,
  p_merchant_comment text DEFAULT NULL::text,
  p_rider_rating smallint DEFAULT NULL::smallint,
  p_rider_comment text DEFAULT NULL::text,
  p_tags text[] DEFAULT '{}'::text[],
  p_photo_url text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_uid();
  v_o record;
  v_n int := 0;
  v_clean_photo text := NULLIF(btrim(COALESCE(p_photo_url, '')), '');
  v_had_merchant boolean := false;
  v_had_rider boolean := false;
BEGIN
  IF v_me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED'); END IF;
  IF (p_merchant_rating IS NOT NULL AND NOT (p_merchant_rating BETWEEN 1 AND 5))
     OR (p_rider_rating IS NOT NULL AND NOT (p_rider_rating BETWEEN 1 AND 5)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_RATING');
  END IF;
  IF v_clean_photo IS NOT NULL AND NOT public.fn_is_trusted_media_url(v_clean_photo) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'UNTRUSTED_PHOTO_URL');
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF v_o.customer_id <> v_me THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER'); END IF;
  IF v_o.status <> 'delivered' THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED'); END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'merchant'
    ) INTO v_had_merchant;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags, photo_url)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id, p_merchant_rating, left(COALESCE(p_merchant_comment, ''), 1000), COALESCE(p_tags, '{}'), v_clean_photo)
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags,
          photo_url = COALESCE(EXCLUDED.photo_url, public.reviews.photo_url);
    v_n := v_n + 1;
    IF NOT v_had_merchant THEN
      PERFORM public.fn_notify(
        v_o.merchant_id,
        'order',
        'ได้รับรีวิวใหม่',
        'ลูกค้าให้ ' || p_merchant_rating || ' ดาว',
        jsonb_build_object(
          'event', 'merchant_new_review',
          'order_id', p_order_id,
          'rating', p_merchant_rating,
          'channel_id', 'default',
          'target_app_variant', 'merchant'
        )
      );
    END IF;
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'rider'
    ) INTO v_had_rider;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id, p_rider_rating, left(COALESCE(p_rider_comment, ''), 1000), COALESCE(p_tags, '{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    IF NOT v_had_rider THEN
      PERFORM public.fn_notify(
        v_o.rider_id,
        'order',
        'ได้รับรีวิวใหม่',
        'ลูกค้าให้ ' || p_rider_rating || ' ดาว',
        jsonb_build_object(
          'event', 'rider_new_review',
          'order_id', p_order_id,
          'rating', p_rider_rating,
          'channel_id', 'default',
          'target_app_variant', 'rider'
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_submit_review_v2(bigint, smallint, text, smallint, text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_submit_review_v2(bigint, smallint, text, smallint, text, text[], text) TO authenticated, service_role;

-- 3. Route order chat notifications to unpoisoned dumri-chat-alert-v2 channel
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
      'channel_id', 'dumri-chat-alert-v2',
      'target_app_variant', v_target_variant
    )
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_order_chat_notify() FROM PUBLIC, anon;
