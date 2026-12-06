CREATE OR REPLACE FUNCTION public.fn_register_profile(p_phone character varying, p_full_name character varying, p_role user_role, p_email character varying DEFAULT NULL::character varying)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id BIGINT;
  v_status  user_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ไม่พบการเข้าสู่ระบบ';
  END IF;

  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้สมัครเป็นผู้ดูแลระบบ';
  END IF;

  -- ลูกค้าใช้งานได้ทันที / ร้านค้า+ไรเดอร์ต้องรออนุมัติ
  v_status := CASE WHEN p_role = 'customer' THEN 'active' ELSE 'pending' END;

  INSERT INTO users (phone, email, password_hash, full_name, role, status, auth_uid)
  VALUES (p_phone, p_email, '', p_full_name, p_role, v_status, auth.uid())
  RETURNING id INTO v_user_id;

  IF p_role = 'customer' THEN
    INSERT INTO customer_profiles (user_id) VALUES (v_user_id);
  END IF;

  RETURN v_user_id;
END;
$function$
;
