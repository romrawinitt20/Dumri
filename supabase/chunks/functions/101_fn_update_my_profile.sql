CREATE OR REPLACE FUNCTION public.fn_update_my_profile(p_full_name text, p_phone text, p_email text DEFAULT NULL::text, p_avatar_url text DEFAULT NULL::text)
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_full_name text := btrim(p_full_name);
  v_phone text := btrim(p_phone);
  v_email text := NULLIF(btrim(p_email), '');
  v_avatar text := NULLIF(btrim(p_avatar_url), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแก้ไขโปรไฟล์'
      USING ERRCODE = '42501';
  END IF;

  IF v_full_name IS NULL OR length(v_full_name) < 2 OR length(v_full_name) > 120 THEN
    RAISE EXCEPTION 'ชื่อต้องมีความยาว 2–120 ตัวอักษร'
      USING ERRCODE = '22023';
  END IF;

  IF v_phone IS NULL OR length(v_phone) < 9 OR length(v_phone) > 20 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_email IS NOT NULL AND
     (length(v_email) > 254 OR v_email !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$') THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_avatar IS NOT NULL AND length(v_avatar) > 1000 THEN
    RAISE EXCEPTION 'ลิงก์รูปโปรไฟล์ยาวเกินกำหนด'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  UPDATE public.users u
  SET full_name = v_full_name,
      phone = v_phone,
      email = v_email,
      avatar_url = v_avatar,
      updated_at = now()
  WHERE u.auth_uid = auth.uid()
  RETURNING u.id, u.full_name, u.phone, u.email, u.avatar_url;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ที่เชื่อมกับบัญชีนี้'
      USING ERRCODE = 'P0002';
  END IF;
END;
$function$
;
