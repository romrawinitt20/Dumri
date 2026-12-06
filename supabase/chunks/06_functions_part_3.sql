SET check_function_bodies = false;
CREATE OR REPLACE FUNCTION public.fn_complaint_assign(p_complaint_id bigint, p_priority smallint DEFAULT NULL::smallint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;

  UPDATE complaints
     SET assigned_to = v_me,
         priority    = COALESCE(p_priority, priority),
         status      = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
         updated_at  = now()
   WHERE id = p_complaint_id
   RETURNING ticket_code INTO v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;
  RETURN jsonb_build_object('ok', true, 'ticket_code', v_code);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_create(p_subject character varying, p_detail text, p_category complaint_category DEFAULT 'other'::complaint_category, p_order_id bigint DEFAULT NULL::bigint, p_against_id bigint DEFAULT NULL::bigint, p_images text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20); v_id BIGINT;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  -- อ้างออเดอร์ได้เฉพาะออเดอร์ที่ตัวเองเกี่ยวข้องจริง
  IF p_order_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM orders
       WHERE id = p_order_id
         AND v_me IN (customer_id, merchant_id, rider_id)
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;

  v_code := 'DR-' || to_char(now(),'YYMMDD') || '-' ||
            lpad((floor(random()*10000))::TEXT, 4, '0');

  INSERT INTO complaints (ticket_code, order_id, reporter_id, against_id,
                          category, subject, detail, images)
  VALUES (v_code, p_order_id, v_me, p_against_id,
          p_category, p_subject, p_detail, COALESCE(p_images,'{}'))
  RETURNING id INTO v_id;

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images)
  VALUES (v_id, v_me, p_detail, COALESCE(p_images,'{}'));

  PERFORM fn_notify(v_me, 'complaint', 'รับเรื่องร้องเรียนแล้ว',
    'เลขที่ตั๋ว ' || v_code || ' ทีมงานกำลังตรวจสอบให้ครับ',
    jsonb_build_object('complaint_id', v_id, 'ticket_code', v_code));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ticket_code', v_code);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_detail(p_complaint_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin(); v JSONB;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT jsonb_build_object(
    'ok', true, 'is_admin_view', v_admin,
    'complaint', jsonb_build_object(
      'id', c.id, 'ticket_code', c.ticket_code, 'subject', c.subject,
      'detail', c.detail, 'category', c.category, 'status', c.status,
      'priority', c.priority, 'images', c.images,
      'order_id', c.order_id, 'order_no', o.order_no,
      'order_total',   CASE WHEN v_admin THEN o.total_amount END,
      'reporter_id',   CASE WHEN v_admin THEN c.reporter_id END,
      'reporter_name', CASE WHEN v_admin THEN ru.full_name END,
      'reporter_role', CASE WHEN v_admin THEN ru.role::TEXT END,
      'against_id',    CASE WHEN v_admin THEN c.against_id END,
      'against_name',  CASE WHEN v_admin THEN au.full_name END,
      'assigned_to',   CASE WHEN v_admin THEN c.assigned_to END,
      'resolution', c.resolution, 'refund_amount', c.refund_amount,
      'resolved_at', c.resolved_at, 'created_at', c.created_at
    ),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', m.id, 'sender_id', m.sender_id, 'sender_name', su.full_name,
               'sender_role', su.role::TEXT, 'message', m.message,
               'images', m.images, 'is_internal', m.is_internal,
               'created_at', m.created_at
             ) ORDER BY m.created_at)
      FROM complaint_messages m
      JOIN users su ON su.id = m.sender_id
      WHERE m.complaint_id = c.id
        AND (v_admin OR m.is_internal = false)      -- 🔒 บันทึกภายในไม่หลุด
    ), '[]'::jsonb)
  ) INTO v
  FROM complaints c
  JOIN users ru ON ru.id = c.reporter_id
  LEFT JOIN users  au ON au.id = c.against_id
  LEFT JOIN orders o  ON o.id  = c.order_id
  WHERE c.id = p_complaint_id
    AND (v_admin OR c.reporter_id = v_me);          -- 🔒 ไม่ใช่ของตัวเอง = ไม่เห็น

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  RETURN v;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_reply(p_complaint_id bigint, p_message text, p_images text[] DEFAULT '{}'::text[], p_internal boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin();
  v_owner BIGINT; v_status complaint_status; v_assigned BIGINT; v_code VARCHAR(20);
  v_internal BOOLEAN;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF p_message IS NULL OR length(trim(p_message)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'EMPTY_MESSAGE');
  END IF;

  SELECT reporter_id, status, assigned_to, ticket_code
    INTO v_owner, v_status, v_assigned, v_code
  FROM complaints WHERE id = p_complaint_id;

  IF NOT FOUND OR NOT (v_admin OR v_owner = v_me) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  IF NOT v_admin AND v_status IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CASE_CLOSED');
  END IF;

  v_internal := v_admin AND COALESCE(p_internal, false);   -- 🔒 ผู้ใช้ตั้ง internal ไม่ได้

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images, is_internal)
  VALUES (p_complaint_id, v_me, p_message, COALESCE(p_images,'{}'), v_internal);

  UPDATE complaints
     SET status = CASE WHEN v_admin AND status = 'open' THEN 'in_progress' ELSE status END,
         updated_at = now()
   WHERE id = p_complaint_id;

  IF NOT v_internal THEN
    IF v_admin AND v_owner <> v_me THEN
      PERFORM fn_notify(v_owner, 'complaint', 'มีข้อความใหม่ในเรื่องร้องเรียน',
        'ตั๋ว ' || v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    ELSIF NOT v_admin AND v_assigned IS NOT NULL THEN
      PERFORM fn_notify(v_assigned, 'complaint', 'ลูกค้าตอบกลับในเคส',
        v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_resolve(p_complaint_id bigint, p_status complaint_status, p_resolution text, p_refund numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_reporter BIGINT; v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;
  IF p_status NOT IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
  END IF;

  UPDATE complaints
     SET status = p_status, resolution = p_resolution,
         refund_amount = GREATEST(COALESCE(p_refund, 0), 0),
         assigned_to = v_me, resolved_at = now(), updated_at = now()
   WHERE id = p_complaint_id
   RETURNING reporter_id, ticket_code INTO v_reporter, v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;

  PERFORM fn_notify(v_reporter, 'complaint', 'เรื่องร้องเรียนได้ข้อสรุปแล้ว',
    'ตั๋ว ' || v_code || ' : ' || COALESCE(p_resolution, '-'),
    jsonb_build_object('complaint_id', p_complaint_id, 'refund', p_refund));

  RETURN jsonb_build_object('ok', true);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_create_merchant_profile(p_shop_name text, p_shop_slug text, p_phone text, p_address_text text, p_lat numeric, p_lng numeric, p_category text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_zone_id bigint DEFAULT NULL::bigint)
 RETURNS merchant_profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id bigint;
  v_role user_role;
  v_status user_status;
  v_profile public.merchant_profiles%ROWTYPE;
  v_slug text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: กรุณาเข้าสู่ระบบก่อน';
  END IF;

  v_user_id := public.fn_my_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND: ไม่พบบัญชีผู้ใช้ที่เชื่อมกับการเข้าสู่ระบบ';
  END IF;

  SELECT u.role, u.status
    INTO v_role, v_status
  FROM public.users u
  WHERE u.id = v_user_id
    AND u.auth_uid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_role <> 'merchant' THEN
    RAISE EXCEPTION 'MERCHANT_ONLY: ฟังก์ชันนี้สำหรับบัญชีร้านอาหารเท่านั้น';
  END IF;

  IF v_status IN ('suspended', 'banned') THEN
    RAISE EXCEPTION 'ACCOUNT_RESTRICTED: บัญชีนี้ถูกระงับหรือแบน';
  END IF;

  IF EXISTS (SELECT 1 FROM public.merchant_profiles m WHERE m.user_id = v_user_id) THEN
    RAISE EXCEPTION 'PROFILE_EXISTS: บัญชีนี้มีโปรไฟล์ร้านแล้ว';
  END IF;

  IF length(trim(coalesce(p_shop_name, ''))) < 2 OR length(trim(p_shop_name)) > 120 THEN
    RAISE EXCEPTION 'INVALID_SHOP_NAME: ชื่อร้านต้องมี 2-120 ตัวอักษร';
  END IF;

  v_slug := lower(trim(coalesce(p_shop_slug, '')));
  IF length(v_slug) < 3 OR length(v_slug) > 80 OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'INVALID_SHOP_SLUG: รหัสร้านต้องเป็น a-z, 0-9 และขีดกลาง โดยไม่มีช่องว่าง';
  END IF;

  IF length(regexp_replace(coalesce(p_phone, ''), '\s', '', 'g')) < 9
     OR length(regexp_replace(coalesce(p_phone, ''), '\s', '', 'g')) > 20 THEN
    RAISE EXCEPTION 'INVALID_PHONE: กรุณากรอกเบอร์โทรร้านให้ถูกต้อง';
  END IF;

  IF length(trim(coalesce(p_address_text, ''))) < 5 OR length(trim(p_address_text)) > 500 THEN
    RAISE EXCEPTION 'INVALID_ADDRESS: ที่อยู่ร้านต้องมี 5-500 ตัวอักษร';
  END IF;

  IF p_lat IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng IS NULL OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'INVALID_COORDINATES: พิกัดละติจูด/ลองจิจูดไม่ถูกต้อง';
  END IF;

  IF p_category IS NOT NULL AND length(trim(p_category)) > 80 THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: หมวดหมู่ยาวเกินไป';
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 2000 THEN
    RAISE EXCEPTION 'INVALID_DESCRIPTION: รายละเอียดร้านยาวเกินไป';
  END IF;

  IF p_zone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.zones z WHERE z.id = p_zone_id AND z.is_active = true
  ) THEN
    RAISE EXCEPTION 'INVALID_ZONE: ไม่พบโซนที่เปิดใช้งาน';
  END IF;

  INSERT INTO public.merchant_profiles (
    user_id, shop_name, shop_slug, phone, address_text, lat, lng,
    category, description, zone_id, is_open, is_verified
  ) VALUES (
    v_user_id, trim(p_shop_name), v_slug, trim(p_phone), trim(p_address_text),
    p_lat, p_lng, nullif(trim(coalesce(p_category, '')), ''),
    nullif(trim(coalesce(p_description, '')), ''), p_zone_id, false, false
  )
  RETURNING * INTO v_profile;

  RETURN v_profile;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'SHOP_SLUG_TAKEN: รหัสร้านนี้มีผู้ใช้แล้ว กรุณาเลือกชื่ออื่น';
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_create_rider_profile(p_national_id text, p_license_no text, p_vehicle_type text, p_vehicle_plate text, p_bank_name text, p_bank_account text, p_zone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_uid bigint; v_role public.user_role; v_status public.user_status;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  v_uid := public.fn_my_user_id();
  select role,status into v_role,v_status from public.users where id=v_uid and auth_uid=auth.uid();
  if v_uid is null or v_role is distinct from 'rider'::public.user_role then raise exception 'ฟังก์ชันนี้ใช้ได้เฉพาะบัญชีไรเดอร์'; end if;
  if v_status in ('suspended'::public.user_status,'banned'::public.user_status) then raise exception 'บัญชีนี้ถูกระงับการใช้งาน'; end if;
  if exists(select 1 from public.rider_profiles where user_id=v_uid) then raise exception 'บัญชีนี้ส่งข้อมูลไรเดอร์แล้ว'; end if;
  if coalesce(p_national_id,'') !~ '^[0-9]{13}$' then raise exception 'กรุณากรอกเลขบัตรประชาชน 13 หลัก'; end if;
  if coalesce(length(trim(p_vehicle_type)),0)<2 or coalesce(length(trim(p_vehicle_plate)),0)<2 then raise exception 'กรุณากรอกประเภทรถและทะเบียนรถ'; end if;
  if coalesce(length(trim(p_bank_name)),0)<2 or coalesce(length(trim(p_bank_account)),0)<4 then raise exception 'กรุณากรอกธนาคารและเลขบัญชีรับเงิน'; end if;
  insert into public.rider_profiles(user_id,national_id,license_no,vehicle_type,vehicle_plate,bank_name,bank_account,zone,is_online,is_verified)
  values(v_uid,p_national_id,nullif(trim(p_license_no),''),trim(p_vehicle_type),trim(p_vehicle_plate),trim(p_bank_name),trim(p_bank_account),nullif(trim(p_zone),''),false,false);
end; $function$;

CREATE OR REPLACE FUNCTION public.fn_customer_payment_due(p_order_id bigint)
 RETURNS TABLE(payment_part text, amount numeric, total_amount numeric, payment_plan text, payment_pending boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_o public.orders%ROWTYPE;
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN
    RETURN QUERY SELECT 'paid'::text,0::numeric,v_o.total_amount,v_o.payment_plan,false;
    RETURN;
  END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part='deposit' AND p.status='paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount/2,2),2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount/2,2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount,2);
  END IF;
  RETURN QUERY SELECT v_part,v_amount,v_o.total_amount,v_o.payment_plan,
    EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part=v_part AND p.status='pending');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_customer_refund_status(p_order_id bigint)
 RETURNS TABLE(refund_id bigint, order_id bigint, amount numeric, reason text, refund_status text, requested_at timestamp with time zone, resolved_at timestamp with time zone, external_reference text, admin_note text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id AND o.customer_id = v_customer_id
  ) THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  RETURN QUERY
  SELECT rr.id, rr.order_id, rr.amount, rr.reason, rr.status,
         rr.requested_at, rr.resolved_at, rr.external_reference,
         NULL::text AS admin_note
  FROM public.refund_requests rr
  WHERE rr.order_id = p_order_id
    AND rr.customer_id = v_customer_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_customer_request_refund(p_order_id bigint, p_reason text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
  v_refund_id bigint;
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และเหตุผล 3–500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;

  IF v_order.payment_status <> 'paid'::public.payment_status
     OR v_order.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ขอคืนเงินได้เฉพาะออเดอร์ที่ชำระแบบไม่ใช่เงินสดและสถานะชำระแล้ว';
  END IF;

  IF v_order.status NOT IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ต้องถูกยกเลิกหรือร้านค้าปฏิเสธก่อนจึงขอคืนเงินได้';
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'paid'
  ORDER BY paid_at DESC NULLS LAST, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบรายการชำระเงินจริงที่ยืนยันแล้ว';
  END IF;

  INSERT INTO public.refund_requests(order_id,payment_id,customer_id,amount,reason)
  VALUES (p_order_id,v_payment.id,v_customer_id,v_payment.amount,v_reason)
  RETURNING id INTO v_refund_id;

  PERFORM public.fn_log('REFUND_REQUEST','refund_request',v_refund_id,
    'ลูกค้าขอคืนเงินออเดอร์ ' || COALESCE(v_order.order_no,p_order_id::text));

  RETURN v_refund_id;
END;
$function$;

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
