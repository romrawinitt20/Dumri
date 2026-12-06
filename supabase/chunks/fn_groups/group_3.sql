SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_delivery_fee(p_distance numeric, p_version integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  t   pricing_tiers%ROWTYPE;
  fee NUMERIC;
  extra_km NUMERIC;
  step_meters INTEGER;
BEGIN
  IF p_distance IS NULL OR p_distance < 0 THEN
    RAISE EXCEPTION 'ระยะทางไม่ถูกต้อง';
  END IF;

  SELECT * INTO t FROM pricing_tiers
  WHERE is_active AND version = p_version
    AND (max_km IS NULL OR p_distance <= max_km)
  ORDER BY min_km ASC LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบเรทค่าส่งสำหรับระยะ % กม.', p_distance;
  END IF;

  fee := t.base_fare;
  IF t.base_at_km IS NOT NULL THEN
    extra_km := GREATEST(p_distance - t.base_at_km, 0);
    IF t.min_km = 1.00 AND t.max_km = 1.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 100.0)::INT;
      fee := fee + step_meters;
    ELSIF t.min_km = 1.50 AND t.max_km = 2.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 200.0)::INT;
      fee := fee + step_meters;
    ELSE
      fee := fee + extra_km * t.per_km_rate;
    END IF;
  END IF;

  RETURN TRUNC(fee)::INT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_distance_km(a_lat numeric, a_lng numeric, b_lat numeric, b_lng numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT ROUND((6371 * acos(LEAST(1,
      cos(radians(a_lat)) * cos(radians(b_lat)) *
      cos(radians(b_lng) - radians(a_lng)) +
      sin(radians(a_lat)) * sin(radians(b_lat))
  )))::NUMERIC, 2);
$function$;

CREATE OR REPLACE FUNCTION public.fn_gen_order_no()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.order_no IS NULL OR NEW.order_no = '' THEN
    NEW.order_no := 'DR' || to_char(now() AT TIME ZONE 'Asia/Bangkok','YYMMDD')
                    || '-' || lpad(nextval('seq_order_no')::TEXT, 6, '0');
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_get_merchant_monthly_gp_rate(p_merchant_id bigint, p_check_time timestamp with time zone DEFAULT now())
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_order_seq integer;
  v_gp numeric;
BEGIN
  v_month_start := date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_next_month := (date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

  SELECT COUNT(*)::integer + 1
    INTO v_order_seq
  FROM public.orders
  WHERE merchant_id = p_merchant_id
    AND status = 'delivered'
    AND payment_status = 'paid'
    AND delivered_at >= v_month_start
    AND delivered_at < v_next_month
    AND gp_excluded = false;

  SELECT gp_percent INTO v_gp
  FROM public.gp_tiers
  WHERE is_active AND min_monthly_orders <= v_order_seq
  ORDER BY min_monthly_orders DESC
  LIMIT 1;

  IF v_gp IS NULL THEN
    SELECT gp_percent INTO v_gp
    FROM public.gp_tiers
    WHERE is_active
    ORDER BY min_monthly_orders ASC
    LIMIT 1;
  END IF;

  RETURN COALESCE(v_gp, 5.00);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_guard_high_value_cash_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.total_amount > 500 AND NEW.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์ยอดรวมเกิน 500 บาท ต้องชำระผ่านการโอน/ช่องทางออนไลน์ก่อน ไม่รองรับเงินสดปลายทาง';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.auth_uid = auth.uid()
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND ap.admin_level = 'owner'
      AND COALESCE(ap.permissions->>'all','false') = 'true'
  );
$function$;

CREATE OR REPLACE FUNCTION public.fn_link_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.users
     SET auth_uid = NEW.id
   WHERE auth_uid IS NULL
     AND lower(email) = lower(NEW.email);
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_list_shops(p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric)
 RETURNS TABLE(user_id bigint, shop_name character varying, shop_slug character varying, category character varying, cover_url text, is_open boolean, prep_time_min integer, rating_avg numeric, rating_count integer, distance_km numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT * FROM (
    SELECT m.user_id, m.shop_name, m.shop_slug, m.category,
           m.cover_url, m.is_open, m.prep_time_min,
           m.rating_avg, m.rating_count,
           CASE WHEN p_lat IS NULL OR p_lng IS NULL THEN NULL
                ELSE fn_distance_km(p_lat, p_lng, m.lat, m.lng) END AS distance_km
    FROM merchant_profiles m
    WHERE m.is_verified = true
  ) q
  ORDER BY q.is_open DESC, q.distance_km ASC NULLS LAST, q.rating_avg DESC;
$function$;

CREATE OR REPLACE FUNCTION public.fn_log(p_action text, p_type text, p_id bigint, p_detail text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
  VALUES (fn_my_user_id(), p_action, p_type, p_id, p_detail);
$function$;

CREATE OR REPLACE FUNCTION public.fn_log_status()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO order_status_history(order_id, from_status, to_status)
    VALUES (NEW.id, OLD.status, NEW.status);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_me()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v JSONB;
BEGIN
  SELECT jsonb_build_object(
    'ok',          true,
    'id',          u.id,
    'full_name',   u.full_name,
    'email',       u.email,
    'role',        u.role,
    'is_admin',    (u.role = 'admin'),
    'is_rider',    EXISTS (SELECT 1 FROM rider_profiles    rp WHERE rp.user_id = u.id),
    'is_merchant', EXISTS (SELECT 1 FROM merchant_profiles mp WHERE mp.user_id = u.id),
    'unread',      (SELECT COUNT(*)::INT FROM notifications n
                     WHERE n.user_id = u.id AND n.is_read = false)
  ) INTO v
  FROM public.users u
  WHERE u.auth_uid = auth.uid();

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_LINKED');
  END IF;
  RETURN v;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_merchant_set_open(p_is_open boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id bigint;
  v_verified boolean;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  if public.fn_my_role() <> 'merchant'::public.user_role then
    raise exception 'เฉพาะบัญชีร้านค้าเท่านั้นที่เปลี่ยนสถานะร้านได้';
  end if;
  v_user_id := public.fn_my_user_id();
  if v_user_id is null then
    raise exception 'ไม่พบบัญชีผู้ใช้';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = v_user_id and u.status = 'active'::public.user_status
  ) then
    raise exception 'บัญชีร้านค้ายังไม่ได้รับอนุมัติหรือไม่ได้เปิดใช้งาน';
  end if;
  select m.is_verified into v_verified
  from public.merchant_profiles m where m.user_id = v_user_id;
  if coalesce(v_verified, false) = false then
    raise exception 'ร้านค้ายังไม่ได้รับการอนุมัติ';
  end if;
  update public.merchant_profiles
  set is_open = p_is_open
  where user_id = v_user_id;
  if not found then
    raise exception 'ไม่พบข้อมูลร้านค้า';
  end if;
  return p_is_open;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fn_merchant_set_order_status(p_order_id bigint, p_new order_status, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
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
    'ready_for_pickup'::public.order_status
  ) THEN
    RAISE EXCEPTION 'ร้านค้าไม่สามารถเปลี่ยนเป็นสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, mp.is_verified
    INTO v_user_status, v_verified
  FROM public.users u
  JOIN public.merchant_profiles mp ON mp.user_id = u.id
  WHERE u.id = v_me
    AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, mp;

  IF NOT FOUND
     OR v_user_status IS DISTINCT FROM 'active'::public.user_status
     OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_o
  FROM public.orders
  WHERE id = p_order_id
    AND merchant_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้หรือออเดอร์ไม่ได้เป็นของร้านคุณ' USING ERRCODE = '42501';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะออเดอร์ที่รอร้านยืนยัน';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method
       AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_accepted'::public.order_status,
        accepted_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'ร้านค้ารับออเดอร์แล้ว', 'ร้านค้ากำลังเตรียมออเดอร์ของคุณ', p_order_id);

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

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (
      v_o.customer_id,
      'ร้านค้าไม่สามารถรับออเดอร์ได้',
      'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status
        THEN ' หากชำระเงินแล้ว กรุณาส่งคำขอคืนเงินในแอป' ELSE '' END,
      p_order_id
    );

    PERFORM public.fn_log('MERCHANT_REJECT_ORDER', 'order', p_order_id,
      COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);

  ELSIF p_new = 'preparing' THEN
    IF v_o.status <> 'merchant_accepted'::public.order_status THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้หลังจากรับออเดอร์แล้วเท่านั้น';
    END IF;

    UPDATE public.orders
    SET status = 'preparing'::public.order_status
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'ร้านค้ากำลังเตรียมอาหาร', 'ร้านค้าเริ่มเตรียมออเดอร์ของคุณแล้ว', p_order_id);

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status <> 'preparing'::public.order_status THEN
      RAISE EXCEPTION 'แจ้งอาหารพร้อมรับได้หลังเริ่มเตรียมอาหารแล้วเท่านั้น';
    END IF;

    UPDATE public.orders
    SET status = 'ready_for_pickup'::public.order_status,
        ready_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'อาหารพร้อมรับแล้ว', 'ร้านค้าเตรียมอาหารเสร็จแล้ว กำลังรอไรเดอร์', p_order_id);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_complaints(p_limit integer DEFAULT 30)
 RETURNS TABLE(id bigint, ticket_code character varying, subject character varying, category complaint_category, status complaint_status, order_id bigint, refund_amount numeric, created_at timestamp with time zone, msg_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id, c.ticket_code, c.subject, c.category, c.status,
         c.order_id, c.refund_amount, c.created_at,
         (SELECT COUNT(*)::INT FROM complaint_messages m
           WHERE m.complaint_id = c.id AND m.is_internal = false)
  FROM complaints c
  WHERE c.reporter_id = fn_uid()
  ORDER BY c.created_at DESC
  LIMIT LEAST(COALESCE(p_limit, 30), 100);
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_profile()
 RETURNS TABLE(id bigint, full_name character varying, role user_role, status user_status, auth_uid uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select u.id, u.full_name, u.role, u.status, u.auth_uid
  from public.users as u
  where u.auth_uid = auth.uid()
    and auth.uid() is not null
  limit 1
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT role FROM users WHERE auth_uid = auth.uid() LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_user_id()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM users WHERE auth_uid = auth.uid() LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify(p_user_id bigint, p_type notif_type, p_title character varying, p_body text DEFAULT NULL::text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO notifications (user_id, type, title, body, data)
  VALUES (p_user_id, p_type, p_title, p_body, COALESCE(p_data,'{}'::jsonb))
  RETURNING id;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_list(p_limit integer DEFAULT 30)
 RETURNS TABLE(id bigint, type notif_type, title character varying, body text, data jsonb, is_read boolean, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT n.id, n.type, n.title, n.body, n.data, n.is_read, n.created_at
  FROM notifications n
  WHERE n.user_id = fn_uid()
  ORDER BY n.created_at DESC
  LIMIT LEAST(COALESCE(p_limit, 30), 100);
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_read(p_id bigint DEFAULT NULL::bigint)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH upd AS (
    UPDATE notifications
       SET is_read = true, read_at = now()
     WHERE user_id = fn_uid()
       AND is_read = false
       AND (p_id IS NULL OR id = p_id)
    RETURNING 1
  ) SELECT COUNT(*)::INT FROM upd;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_unread()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)::INT FROM notifications
  WHERE user_id = fn_uid() AND is_read = false;
$function$;

CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name',  m.shop_name,
      'shop_phone', m.phone,
      'shop_slug',  m.shop_slug,
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'has_review', EXISTS (SELECT 1 FROM reviews WHERE order_id = o.id),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name, 'quantity', oi.quantity,
          'line_total', oi.line_total, 'note', oi.note,
          'options', COALESCE((SELECT jsonb_agg(oo.option_name)
                       FROM order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
        )) FROM order_items oi WHERE oi.order_id = o.id), '[]'::jsonb)
    )
  FROM orders o
  JOIN merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN users ru ON ru.id = o.rider_id
  LEFT JOIN rider_profiles rp ON rp.user_id = o.rider_id
  WHERE o.id = p_order_id
    AND (o.customer_id = fn_my_user_id() OR o.merchant_id = fn_my_user_id()
         OR o.rider_id = fn_my_user_id() OR fn_my_role() = 'admin');
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_admin_access_audit(p_limit integer DEFAULT 100)
 RETURNS TABLE(audit_id bigint, actor_id bigint, actor_name character varying, target_user_id bigint, target_name character varying, action text, old_permissions jsonb, new_permissions jsonb, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'limit must be between 1 and 500' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT a.id,a.actor_id,actor.full_name,a.target_user_id,target.full_name,
         a.action,a.old_permissions,a.new_permissions,a.created_at
  FROM public.admin_access_audit a
  JOIN public.users actor ON actor.id=a.actor_id
  JOIN public.users target ON target.id=a.target_user_id
  ORDER BY a.created_at DESC,a.id DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_can_review_company_expenses()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_list_admins()
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, admin_level character varying, permissions jsonb, is_active boolean, account_status user_status, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT u.id,u.full_name,u.phone,u.email,ap.admin_level,ap.permissions,ap.is_active,u.status,u.created_at
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id=ap.user_id
  ORDER BY CASE WHEN ap.admin_level='owner' THEN 0 ELSE 1 END, u.id;
END;
$function$;

