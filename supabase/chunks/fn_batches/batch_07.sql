SET check_function_bodies = false;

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

