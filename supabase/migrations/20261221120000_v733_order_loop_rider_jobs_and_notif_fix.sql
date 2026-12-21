-- v7.33: Full Order-to-Rider Loop Fix + Phone Fallback + Structured Customer/Merchant/Rider Notifications
-- 1) fn_order_detail: fallback shop_phone to merchant users.phone when merchant_profiles.phone is blank
-- 2) fn_rider_available_jobs:
--    - LEFT JOIN merchant_profiles so Ride/Parcel/Express/Mart orders (merchant_id IS NULL, status = 'placed') appear
--    - Remove silent cash-credit WHERE filter so riders ALWAYS see waiting cash jobs with required_credit, can_accept_now, shortfall_amount
--    - Preserve columns 1-13 identically and append 7 columns
-- 3) fn_rider_accept_job:
--    - Allow status = 'placed' for non-food services (ride/parcel/express/mart)
--    - Guard merchant notification with IF v_o.merchant_id IS NOT NULL
--    - Include type = 'order' + structured data JSONB on customer & merchant notifications
-- 4) fn_merchant_set_order_status:
--    - Include type = 'order' + structured data JSONB (event, order_id, order_no, status, target_app_variant='customer') on all 5 customer notifications
-- 5) fn_trg_orders_notify_events:
--    - Include payment_method, subtotal, platform_fee in rider_new_job data payload

CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', COALESCE(NULLIF(btrim(m.phone), ''), mu.phone),
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'rider_model', rp.vehicle_model,
      'rider_avatar_url', ru.avatar_url,
      'rider_rating_avg', COALESCE(rp.rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name,
          'quantity', oi.quantity,
          'line_total', oi.line_total,
          'note', oi.note,
          'options', COALESCE((
            SELECT jsonb_agg(oo.option_name)
            FROM public.order_item_options oo
            WHERE oo.order_item_id = oi.id
          ), '[]'::jsonb)
        ))
        FROM public.order_items oi
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_my_role() = 'admin'
    );
$function$;

REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated;

DROP FUNCTION IF EXISTS public.fn_rider_available_jobs();

CREATE FUNCTION public.fn_rider_available_jobs()
 RETURNS TABLE(
   id bigint,
   order_no character varying,
   shop_name character varying,
   shop_address text,
   shop_lat numeric,
   shop_lng numeric,
   drop_zone text,
   distance_km numeric,
   rider_payout numeric,
   total_amount numeric,
   payment_method character varying,
   item_count integer,
   ready_at timestamp with time zone,
   subtotal numeric,
   platform_fee numeric,
   service_type character varying,
   vehicle_type character varying,
   required_credit numeric,
   can_accept_now boolean,
   shortfall_amount numeric
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    o.id,
    o.order_no,
    COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address, 'จุดรับงาน')::varchar AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address, '')::text AS shop_address,
    COALESCE(m.lat, o.pickup_lat) AS shop_lat,
    COALESCE(m.lng, o.pickup_lng) AS shop_lng,
    COALESCE(NULLIF(split_part(COALESCE(o.drop_address, ''), ' ', 1), ''), 'ปลายทาง') || ' (พื้นที่ส่ง)' AS drop_zone,
    o.distance_km,
    o.rider_payout::numeric,
    o.total_amount,
    o.payment_method::varchar,
    (SELECT COUNT(*)::INT FROM public.order_items oi WHERE oi.order_id = o.id) AS item_count,
    COALESCE(o.ready_at, o.accepted_at, o.placed_at) AS ready_at,
    COALESCE(o.subtotal, 0)::numeric AS subtotal,
    COALESCE(o.platform_fee, 0)::numeric AS platform_fee,
    COALESCE(o.service_type, 'food')::varchar AS service_type,
    COALESCE(o.vehicle_type, 'bike')::varchar AS vehicle_type,
    calc.req_credit AS required_credit,
    calc.can_accept AS can_accept_now,
    calc.shortfall AS shortfall_amount
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  JOIN public.users rider_user ON rider_user.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = rider_user.id
  CROSS JOIN LATERAL public.fn_rider_credit_policy(rider_user.id) pol
  CROSS JOIN LATERAL (
    SELECT
      rc.req_credit,
      (rc.req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= rc.req_credit) AS can_accept,
      CASE
        WHEN rc.req_credit <= 0 THEN 0::numeric
        ELSE GREATEST(0::numeric, ROUND(rc.req_credit - GREATEST(COALESCE(pol.effective_available_credit, 0), 0), 2))
      END AS shortfall
    FROM (
      SELECT public.fn_required_rider_cash_credit(
        o.service_type,
        o.subtotal,
        o.platform_fee,
        o.payment_method::text
      ) AS req_credit
    ) rc
  ) calc
  WHERE auth.uid() IS NOT NULL
    AND public.fn_my_role() = 'rider'::public.user_role
    AND rider_user.auth_uid = auth.uid()
    AND rider_user.role = 'rider'::public.user_role
    AND rider_user.status = 'active'::public.user_status
    AND rp.is_verified = true
    AND rp.is_online = true
    AND pol.is_debt_overdue = false
    AND o.rider_id IS NULL
    AND (
      (
        COALESCE(o.service_type, 'food') = 'food'
        AND COALESCE(o.delivery_mode, 'delivery') = 'delivery'
        AND o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
      )
      OR (
        COALESCE(o.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart')
        AND o.status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
      )
    )
    AND (
      COALESCE(o.is_scheduled, false) = false
      OR (o.rider_dispatch_at IS NOT NULL AND now() >= o.rider_dispatch_at)
      OR o.rider_scheduled_dispatched_at IS NOT NULL
    )
    AND (
      o.payment_method = 'cash'::public.payment_method
      OR o.payment_status = 'paid'::public.payment_status
    )
  ORDER BY calc.can_accept DESC, COALESCE(o.ready_at, o.accepted_at, o.placed_at) ASC;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_available_jobs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_available_jobs() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_rider_accept_job(p_order_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user_status public.user_status;
  v_verified boolean;
  v_is_online boolean;
  v_o public.orders%ROWTYPE;
  v_busy integer;
  v_required_credit numeric(12,2) := 0;
  v_shortfall numeric(12,2) := 0;
  v_policy record;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL
     OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุงานที่ต้องการรับ' USING ERRCODE = '22023';
  END IF;

  SELECT u.status, rp.is_verified, rp.is_online
    INTO v_user_status, v_verified, v_is_online
  FROM public.users u
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;

  IF NOT FOUND
     OR v_user_status IS DISTINCT FROM 'active'::public.user_status
     OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ'
      USING ERRCODE = '42501';
  END IF;

  IF v_is_online IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'กรุณาเปิดรับงานก่อนรับออเดอร์' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้'; END IF;

  IF v_o.rider_id IS NOT NULL
     OR NOT (
       (
         COALESCE(v_o.service_type, 'food') = 'food'
         AND COALESCE(v_o.delivery_mode, 'delivery') = 'delivery'
         AND v_o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
       )
       OR (
         COALESCE(v_o.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart')
         AND v_o.status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
       )
     ) THEN
    RAISE EXCEPTION 'งานนี้ไม่พร้อมรับ หรือมีไรเดอร์ท่านอื่นรับไปแล้ว';
  END IF;

  IF v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'งานนี้ยังไม่ได้ยืนยันการชำระเงิน';
  END IF;

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);

  IF COALESCE(v_policy.is_debt_overdue, false) THEN
    RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
      v_policy.debt_amount, v_policy.lock_hours
      USING ERRCODE = 'P0001';
  END IF;

  v_required_credit := public.fn_required_rider_cash_credit(
    v_o.service_type,
    v_o.subtotal,
    v_o.platform_fee,
    v_o.payment_method::text
  );

  IF v_required_credit > 0 AND COALESCE(v_policy.effective_available_credit, 0) < v_required_credit THEN
    v_shortfall := GREATEST(0, ROUND(v_required_credit - GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), 2));
    RAISE EXCEPTION 'ยอดเงินเติมรับงานเงินสดไม่เพียงพอ (งานนี้ใช้ ฿% | ยอดเติมใช้ได้ ฿% | ขาดอีก ฿%) กรุณาเติมเงินผ่านพร้อมเพย์ QR หรือโยกจากกระเป๋ารายได้ก่อนครับ',
      v_required_credit,
      GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0),
      v_shortfall
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_busy
  FROM public.orders
  WHERE rider_id = v_me
    AND status IN ('rider_assigned'::public.order_status,
                   'picked_up'::public.order_status,
                   'delivering'::public.order_status);
  IF v_busy >= 3 THEN
    RAISE EXCEPTION 'คุณมีงานค้างในคิวครบสูงสุด 3 งานแล้ว กรุณาปิดงานเดิมก่อนรับงานใหม่';
  END IF;

  UPDATE public.orders
  SET rider_id = v_me, status = 'rider_assigned'::public.order_status
  WHERE id = p_order_id
    AND status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND rider_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว'; END IF;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id,
    'order'::public.notif_type,
    'ไรเดอร์รับงานแล้ว',
    'ไรเดอร์กำลังเดินทางไปรับอาหารที่ร้าน',
    p_order_id,
    jsonb_build_object(
      'event', 'rider_assigned',
      'order_id', p_order_id,
      'order_no', v_o.order_no,
      'rider_id', v_me,
      'target_app_variant', 'customer'
    )
  );

  IF v_o.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.merchant_id,
      'order'::public.notif_type,
      'ไรเดอร์รับงานแล้ว',
      'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว',
      p_order_id,
      jsonb_build_object(
        'event', 'rider_assigned',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'rider_id', v_me,
        'target_app_variant', 'merchant'
      )
    );
  END IF;

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_accept_job(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_accept_job(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_merchant_set_order_status(p_order_id bigint, p_new order_status, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_restore_payload jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: merchant login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();

  IF v_me IS NULL OR v_role IS DISTINCT FROM 'merchant'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: merchant role required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023';
  END IF;

  IF p_new NOT IN (
    'merchant_accepted'::public.order_status,
    'merchant_rejected'::public.order_status,
    'preparing'::public.order_status,
    'ready_for_pickup'::public.order_status,
    'delivered'::public.order_status
  ) THEN
    RAISE EXCEPTION 'ร้านค้าไม่สามารถเปลี่ยนเป็นสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, mp.is_verified
    INTO v_user_status, v_verified
  FROM public.users u
  JOIN public.merchant_profiles mp ON mp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, mp;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND merchant_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้หรือออเดอร์ไม่ได้เป็นของร้านคุณ' USING ERRCODE = '42501';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะออเดอร์ที่รอร้านยืนยัน';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_accepted'::public.order_status,
        accepted_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'ร้านค้ารับออเดอร์แล้ว',
      'ร้านค้ากำลังเตรียมออเดอร์ของคุณ',
      p_order_id,
      jsonb_build_object(
        'event', 'merchant_accepted',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'merchant_accepted',
        'target_app_variant', 'customer'
      )
    );

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยัน';
    END IF;
    IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธ 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_rejected'::public.order_status,
        cancel_reason = v_reason,
        cancelled_by = v_me,
        cancelled_at = now()
    WHERE id = p_order_id;

    UPDATE public.payments
    SET status = 'rejected', paid_at = NULL
    WHERE order_id = p_order_id AND status = 'pending';

    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
    INTO v_restore_payload
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN
      PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
    END IF;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'ร้านค้าไม่สามารถรับออเดอร์ได้',
      'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status
        THEN ' หากชำระเงินแล้ว กรุณาส่งคำขอคืนเงินในแอป' ELSE '' END,
      p_order_id,
      jsonb_build_object(
        'event', 'merchant_rejected',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'merchant_rejected',
        'target_app_variant', 'customer'
      )
    );

    PERFORM public.fn_log('MERCHANT_REJECT_ORDER', 'order', p_order_id,
      COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);

  ELSIF p_new = 'preparing' THEN
    IF v_o.status NOT IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status) THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้เฉพาะออเดอร์ที่รอร้านรับหรือรับออเดอร์แล้วเท่านั้น';
    END IF;
    IF v_o.status = 'placed'::public.order_status
       AND v_o.payment_method <> 'cash'::public.payment_method
       AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'preparing'::public.order_status,
        accepted_at = COALESCE(accepted_at, now())
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'ร้านค้ากำลังเตรียมอาหาร',
      'ร้านค้ารับออเดอร์และเริ่มเตรียมอาหารให้คุณแล้ว',
      p_order_id,
      jsonb_build_object(
        'event', 'order_preparing',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'preparing',
        'target_app_variant', 'customer'
      )
    );

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status <> 'preparing'::public.order_status THEN
      RAISE EXCEPTION 'แจ้งอาหารพร้อมรับได้หลังเริ่มเตรียมอาหารแล้วเท่านั้น';
    END IF;

    UPDATE public.orders
    SET status = 'ready_for_pickup'::public.order_status,
        ready_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'อาหารพร้อมรับแล้ว',
      'ร้านค้าเตรียมอาหารเสร็จแล้ว',
      p_order_id,
      jsonb_build_object(
        'event', 'order_ready_for_pickup',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'ready_for_pickup',
        'target_app_variant', 'customer'
      )
    );

  ELSIF p_new = 'delivered' THEN
    IF COALESCE(v_o.delivery_mode, 'delivery') <> 'pickup' THEN
      RAISE EXCEPTION 'ร้านค้าไม่สามารถกดส่งสำเร็จให้ออเดอร์จัดส่งโดยไรเดอร์ได้' USING ERRCODE = '42501';
    END IF;
    IF v_o.status <> 'ready_for_pickup'::public.order_status THEN
      RAISE EXCEPTION 'ลูกค้ารับอาหารได้เมื่อสถานะพร้อมรับเท่านั้น';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ออเดอร์รับเองต้องยืนยันการชำระเงินก่อนส่งมอบ';
    END IF;

    UPDATE public.orders
    SET status = 'delivered'::public.order_status,
        delivered_at = now(),
        payment_status = CASE WHEN payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'รับอาหารสำเร็จแล้ว',
      'ขอบคุณที่ใช้บริการ DUMRI',
      p_order_id,
      jsonb_build_object(
        'event', 'order_delivered',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'delivered',
        'target_app_variant', 'customer'
      )
    );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_trg_orders_notify_events()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order_no TEXT;
  v_shop_name TEXT;
  v_service TEXT;
  v_delivery_mode TEXT;
  v_is_paid_or_cash BOOLEAN;
  v_sched_ready BOOLEAN;
  v_emit_rider_pool BOOLEAN := false;
  v_is_ready_pool BOOLEAN := false;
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
          AND OLD.status IS DISTINCT FROM 'ready_for_pickup'::public.order_status
        )
      ) THEN
        v_emit_rider_pool := true;
        IF NEW.status = 'ready_for_pickup'::public.order_status THEN
          v_is_ready_pool := true;
        END IF;
      ELSIF TG_OP = 'INSERT' AND NEW.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status) THEN
        v_emit_rider_pool := true;
        IF NEW.status = 'ready_for_pickup'::public.order_status THEN
          v_is_ready_pool := true;
        END IF;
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

    IF v_is_ready_pool THEN
      v_job_title := '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!';
      v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' พร้อมรับแล้ว ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 15)::TEXT;
    ELSIF v_service = 'ride' THEN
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
          'payment_method', NEW.payment_method::text,
          'subtotal', NEW.subtotal,
          'platform_fee', COALESCE(NEW.platform_fee, 2),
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
    IF v_shop_name IS NULL AND NEW.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name INTO v_shop_name
      FROM public.merchant_profiles mp
      WHERE mp.user_id = NEW.merchant_id
      LIMIT 1;
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      NEW.rider_id,
      'order'::public.notif_type,
      '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
      'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
      NEW.id,
      jsonb_build_object(
        'event', 'rider_food_ready',
        'order_id', NEW.id,
        'order_no', NEW.order_no,
        'shop_name', COALESCE(v_shop_name, ''),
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
$function$;
