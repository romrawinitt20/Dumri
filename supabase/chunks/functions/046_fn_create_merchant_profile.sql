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
$function$
;
