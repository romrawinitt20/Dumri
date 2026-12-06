-- ============================================================================
-- Migration: Allow Email-Only Registration (Grab / LINE MAN Standard) &
--            Authenticated Partner Application Linking
-- Date: 2026-12-02
-- Non-destructive: CREATE OR REPLACE FUNCTION only (zero DROP statements)
-- ============================================================================

-- 1. Update fn_auth_register so users can register with EITHER:
--    (a) Valid Email + Password (p_phone optional -> synthesizes unique 'e...' placeholder)
--    (b) Valid Phone (9-15 digits) + Password (p_email optional)
--    (c) Both Phone and Email + Password
--    Strictly preserves admin self-registration block (ERRCODE 42501).
CREATE OR REPLACE FUNCTION public.fn_auth_register(
  p_phone text,
  p_full_name text,
  p_role text,
  p_password text,
  p_email text DEFAULT NULL::text,
  p_shop_name text DEFAULT NULL::text
)
RETURNS TABLE(
  id bigint,
  phone character varying,
  email character varying,
  full_name character varying,
  role public.user_role,
  status public.user_status,
  created_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_clean_phone text := regexp_replace(coalesce(btrim(p_phone), ''), '[^0-9]', '', 'g');
  v_clean_email text := NULLIF(lower(btrim(coalesce(p_email, ''))), '');
  v_clean_name text := btrim(coalesce(p_full_name, ''));
  v_role public.user_role;
  v_status public.user_status;
  v_pwd_hash text;
  v_user_id bigint;
  v_slug text;
  v_has_valid_email boolean := (
    v_clean_email IS NOT NULL
    AND position('@' IN v_clean_email) > 1
    AND position('.' IN split_part(v_clean_email, '@', 2)) > 1
  );
BEGIN
  IF length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'กรุณาระบุชื่อ-นามสกุลให้ถูกต้อง (อย่างน้อย 2 ตัวอักษร)' USING ERRCODE = '22023';
  END IF;

  IF v_clean_phone = '' THEN
    IF NOT v_has_valid_email THEN
      RAISE EXCEPTION 'กรุณาระบุอีเมลหรือเบอร์โทรศัพท์ที่ถูกต้องอย่างน้อย 1 ช่องทาง' USING ERRCODE = '22023';
    END IF;
    -- Synthesize non-colliding placeholder matching OAuth 'g...' pattern (12 chars, fits varchar(20))
    v_clean_phone := 'e' || substr(md5(v_clean_email || clock_timestamp()::text || random()::text), 1, 11);
  ELSE
    IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 15 THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง (กรุณากรอก 9-15 หลัก)' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone) THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ถูกใช้งานในระบบแล้ว' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_clean_email IS NOT NULL AND NOT v_has_valid_email THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' USING ERRCODE = '22023';
  END IF;

  IF p_password IS NULL OR length(p_password) < 6 THEN
    RAISE EXCEPTION 'รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้ลงทะเบียนบัญชีผู้ดูแลระบบผ่านช่องทางนี้' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_role := p_role::public.user_role;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'บทบาทผู้ใช้ไม่ถูกต้อง' USING ERRCODE = '22023';
  END;

  IF v_clean_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE lower(u.email) = v_clean_email) THEN
    RAISE EXCEPTION 'อีเมลนี้ถูกใช้งานในระบบแล้ว' USING ERRCODE = '23505';
  END IF;

  v_pwd_hash := extensions.crypt(p_password, extensions.gen_salt('bf'));
  v_status := CASE WHEN v_role = 'customer' THEN 'active'::public.user_status ELSE 'pending'::public.user_status END;

  INSERT INTO public.users (phone, email, password_hash, full_name, role, status, created_at, updated_at)
  VALUES (v_clean_phone, v_clean_email, v_pwd_hash, v_clean_name, v_role, v_status, now(), now())
  RETURNING users.id INTO v_user_id;

  IF v_role = 'customer' THEN
    INSERT INTO public.customer_profiles (user_id)
    VALUES (v_user_id)
    ON CONFLICT (user_id) DO NOTHING;
  ELSIF v_role = 'merchant' THEN
    v_slug := 'shop-' || v_user_id || '-' || floor(random() * 8999 + 1000)::text;
    INSERT INTO public.merchant_profiles (
      user_id, shop_name, shop_slug, phone, address_text, lat, lng, is_open, is_verified, zone_id
    ) VALUES (
      v_user_id,
      COALESCE(NULLIF(btrim(p_shop_name), ''), v_clean_name),
      v_slug,
      v_clean_phone,
      'รอระบุที่อยู่ร้าน',
      16.9688,
      103.2185,
      false,
      false,
      NULL
    )
    ON CONFLICT (user_id) DO NOTHING;
  ELSIF v_role = 'rider' THEN
    INSERT INTO public.rider_profiles (
      user_id, national_id, vehicle_type, vehicle_plate, bank_name, bank_account, is_online, is_verified, zone
    ) VALUES (
      v_user_id,
      '0000000000000',
      'รถจักรยานยนต์',
      'รอระบุทะเบียน',
      'รอระบุธนาคาร',
      'รอระบุเลขบัญชี',
      false,
      false,
      'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)'
    )
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.rider_wallet_accounts (rider_id, balance)
    VALUES (v_user_id, 0.00)
    ON CONFLICT (rider_id) DO NOTHING;
  END IF;

  RETURN QUERY
  SELECT u.id, u.phone, u.email, u.full_name, u.role, u.status, u.created_at
  FROM public.users u
  WHERE u.id = v_user_id;
END;
$function$;

-- 2. Authenticated-only RPC for OAuth-linked users submitting Merchant or Rider KYC
--    Updates their real public.users row (full_name, phone, email) and sets role='merchant'|'rider',
--    status='pending' (NEVER admin, NEVER active). Protected against Super Admin id=1 modification.
CREATE OR REPLACE FUNCTION public.fn_link_partner_application(
  p_role text,
  p_full_name text,
  p_phone text,
  p_email text DEFAULT NULL::text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_clean_phone text := regexp_replace(coalesce(btrim(p_phone), ''), '[^0-9]', '', 'g');
  v_clean_name text := btrim(coalesce(p_full_name, ''));
  v_clean_email text := NULLIF(lower(btrim(coalesce(p_email, ''))), '');
  v_target_role public.user_role;
  v_existing public.users%ROWTYPE;
BEGIN
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนส่งใบสมัครพาร์ทเนอร์' USING ERRCODE = '42501';
  END IF;

  IF p_role NOT IN ('merchant', 'rider') THEN
    RAISE EXCEPTION 'อนุญาตเฉพาะการสมัครบทบาทร้านค้า (merchant) หรือไรเดอร์ (rider) เท่านั้น' USING ERRCODE = '42501';
  END IF;
  v_target_role := p_role::public.user_role;

  IF length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'กรุณาระบุชื่อ-นามสกุลจริงให้ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 15 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง (กรุณากรอก 9-15 หลัก)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM public.users
  WHERE auth_uid = v_auth_uid
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบบัญชีผู้ใช้ที่เชื่อมต่ออยู่ กรุณาเข้าสู่ระบบใหม่อีกครั้ง' USING ERRCODE = 'P0002';
  END IF;

  IF v_existing.id = 1 OR v_existing.role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'บัญชีผู้ดูแลระบบไม่สามารถเปลี่ยนบทบาทผ่านหน้าสมัครพาร์ทเนอร์ได้' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.id <> v_existing.id) THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ถูกใช้งานโดยบัญชีอื่นในระบบแล้ว' USING ERRCODE = '23505';
  END IF;

  IF v_clean_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE lower(u.email) = v_clean_email AND u.id <> v_existing.id) THEN
    RAISE EXCEPTION 'อีเมลนี้ถูกใช้งานโดยบัญชีอื่นในระบบแล้ว' USING ERRCODE = '23505';
  END IF;

  UPDATE public.users
  SET
    full_name = v_clean_name,
    phone = v_clean_phone,
    email = COALESCE(v_clean_email, email),
    role = v_target_role,
    status = CASE
      WHEN role = v_target_role AND status = 'active'::public.user_status THEN 'active'::public.user_status
      ELSE 'pending'::public.user_status
    END,
    updated_at = now()
  WHERE id = v_existing.id;

  IF v_target_role = 'rider'::public.user_role THEN
    INSERT INTO public.rider_wallet_accounts (rider_id, balance)
    VALUES (v_existing.id, 0.00)
    ON CONFLICT (rider_id) DO NOTHING;
  END IF;

  RETURN v_existing.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_link_partner_application(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_link_partner_application(text, text, text, text) TO authenticated, service_role;
