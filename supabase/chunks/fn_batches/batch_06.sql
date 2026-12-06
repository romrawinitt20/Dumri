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

