CREATE OR REPLACE FUNCTION public.fn_submit_review(p_order_id bigint, p_merchant_rating smallint DEFAULT NULL::smallint, p_merchant_comment text DEFAULT NULL::text, p_rider_rating smallint DEFAULT NULL::smallint, p_rider_comment text DEFAULT NULL::text, p_tags text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_o RECORD; v_n INT := 0;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT * INTO v_o FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  END IF;
  IF v_o.customer_id <> v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;
  IF v_o.status <> 'delivered' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED');
  END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id,
            p_merchant_rating, p_merchant_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.merchant_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_merchant_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id,
            p_rider_rating, p_rider_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.rider_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_rider_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END; $function$
;
