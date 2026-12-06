-- =============================================================================
-- Migration: polish_auth_copy_no_role_jargon_20261206.sql
-- Purpose:
--   Replace robotic role-jargon phrasing inside auth RPC error messages
--   with natural Grab / LINE MAN style Thai copy ("บัญชีลูกค้า", "บัญชีร้านค้า",
--   "บัญชีไรเดอร์", "บัญชีผู้ดูแลระบบ", "ประเภทบัญชี"), and hide admin accounts
--   from public mismatch hints to prevent account enumeration.
-- =============================================================================

-- 1. Upgrade fn_auth_register: clean Grab / LINE MAN Thai copy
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

  -- Guard #1: Strictly block public admin registration
  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้ลงทะเบียนบัญชีผู้ดูแลระบบผ่านช่องทางนี้' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_role := p_role::public.user_role;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'ประเภทบัญชีไม่ถูกต้อง' USING ERRCODE = '22023';
  END;

  IF v_clean_phone = '' THEN
    IF NOT v_has_valid_email THEN
      RAISE EXCEPTION 'กรุณาระบุอีเมลหรือเบอร์โทรศัพท์ที่ถูกต้องอย่างน้อย 1 ช่องทาง' USING ERRCODE = '22023';
    END IF;
    v_clean_phone := 'e' || substr(md5(v_clean_email || v_role::text || clock_timestamp()::text || random()::text), 1, 11);
  ELSE
    IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 15 THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง (กรุณากรอก 9-15 หลัก)' USING ERRCODE = '22023';
    END IF;

    -- Guard #3: Block actively banned phones from creating a new customer account
    IF v_role = 'customer'::public.user_role AND EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.normalized_phone = v_clean_phone
        AND bp.is_banned = true
    ) THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ถูกระงับสิทธิ์การสั่งอาหารชั่วคราว กรุณาติดต่อฝ่ายสนับสนุน' USING ERRCODE = '42501';
    END IF;

    -- Per-account-type uniqueness check
    IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.role = v_role) THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้มีบัญชีประเภทนี้อยู่แล้ว กรุณาเข้าสู่ระบบ' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_clean_email IS NOT NULL AND NOT v_has_valid_email THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' USING ERRCODE = '22023';
  END IF;

  IF p_password IS NULL OR length(p_password) < 6 THEN
    RAISE EXCEPTION 'รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF v_clean_email IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.users u WHERE lower(u.email) = v_clean_email AND u.role = v_role
  ) THEN
    RAISE EXCEPTION 'อีเมลนี้มีบัญชีประเภทนี้อยู่แล้ว กรุณาเข้าสู่ระบบ' USING ERRCODE = '23505';
  END IF;

  v_pwd_hash := extensions.crypt(p_password, extensions.gen_salt('bf'));
  v_status := CASE WHEN v_role = 'customer'::public.user_role THEN 'active'::public.user_status ELSE 'pending'::public.user_status END;

  INSERT INTO public.users (phone, email, password_hash, full_name, role, status, created_at, updated_at)
  VALUES (v_clean_phone, v_clean_email, v_pwd_hash, v_clean_name, v_role, v_status, now(), now())
  RETURNING users.id INTO v_user_id;

  IF v_role = 'customer'::public.user_role THEN
    INSERT INTO public.customer_profiles (user_id)
    VALUES (v_user_id)
    ON CONFLICT (user_id) DO NOTHING;
  ELSIF v_role = 'merchant'::public.user_role THEN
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
  ELSIF v_role = 'rider'::public.user_role THEN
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

GRANT EXECUTE ON FUNCTION public.fn_auth_register(text, text, text, text, text, text) TO anon, authenticated;

-- 2. Upgrade fn_auth_login_v3: Grab/LINE MAN Thai mismatch copy + hide admin accounts from public hints
CREATE OR REPLACE FUNCTION public.fn_auth_login_v3(
  p_identifier text,
  p_password text,
  p_role text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_id_clean text := btrim(coalesce(p_identifier, ''));
  v_phone_digits text := CASE WHEN position('@' IN btrim(coalesce(p_identifier, ''))) = 0
                              THEN regexp_replace(btrim(coalesce(p_identifier, '')), '[^0-9]', '', 'g')
                              ELSE '' END;
  v_role_raw text := NULLIF(lower(btrim(coalesce(p_role, ''))), '');
  v_requested_role public.user_role := NULL;
  v_attempt_key text;
  v_user public.users%ROWTYPE;
  v_attempt public.auth_login_attempts%ROWTYPE;
  v_lock_mins int := 15;
  v_max_attempts int := 5;
  v_curr_failed int;
  v_locked_until timestamptz;
  v_other_roles text[];
  v_other_apps_th text;
  v_req_account_th text;
  v_available_roles text[];
BEGIN
  IF length(v_id_clean) = 0 OR p_password IS NULL OR length(p_password) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'กรุณาระบุอีเมล/เบอร์โทรศัพท์และรหัสผ่าน');
  END IF;

  IF v_role_raw IS NOT NULL THEN
    BEGIN
      v_requested_role := v_role_raw::public.user_role;
    EXCEPTION WHEN OTHERS THEN
      v_requested_role := NULL;
    END;
  END IF;

  v_attempt_key := lower(CASE WHEN length(v_phone_digits) >= 9 THEN v_phone_digits ELSE v_id_clean END)
                   || COALESCE(':' || v_requested_role::text, '');

  -- 1. Check lockout state
  SELECT * INTO v_attempt FROM public.auth_login_attempts WHERE identifier = v_attempt_key;
  IF FOUND AND v_attempt.locked_until IS NOT NULL AND v_attempt.locked_until > now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'locked', true,
      'locked_until', v_attempt.locked_until,
      'error', 'บัญชีนี้ถูกระงับชั่วคราวเนื่องจากใส่รหัสผ่านผิดเกินกำหนด กรุณารอ 15 นาที'
    );
  END IF;

  -- 2. Role-aware user lookup
  IF v_requested_role IS NOT NULL THEN
    SELECT * INTO v_user
    FROM public.users u
    WHERE (
      u.phone = v_id_clean
      OR (length(v_phone_digits) >= 9 AND u.phone = v_phone_digits)
      OR lower(u.email) = lower(v_id_clean)
    )
    AND u.role = v_requested_role
    LIMIT 1;

    IF NOT FOUND THEN
      -- Public mismatch hint excludes admin accounts to prevent admin enumeration
      IF v_requested_role = 'admin'::public.user_role THEN
        RETURN jsonb_build_object(
          'ok', false,
          'role_mismatch', true,
          'available_roles', '[]'::jsonb,
          'error', 'ไม่พบบัญชีผู้ดูแลระบบสำหรับข้อมูลนี้ กรุณาตรวจสอบอีเมลหรือเบอร์โทรศัพท์อีกครั้ง'
        );
      END IF;

      SELECT ARRAY(
        SELECT DISTINCT u2.role::text
        FROM public.users u2
        WHERE (
          u2.phone = v_id_clean
          OR (length(v_phone_digits) >= 9 AND u2.phone = v_phone_digits)
          OR lower(u2.email) = lower(v_id_clean)
        )
        AND u2.role <> 'admin'::public.user_role
        AND u2.role <> v_requested_role
        ORDER BY u2.role::text
      ) INTO v_other_roles;

      IF array_length(v_other_roles, 1) > 0 THEN
        v_req_account_th := CASE v_requested_role::text
          WHEN 'customer' THEN 'บัญชีลูกค้า'
          WHEN 'merchant' THEN 'บัญชีร้านค้า'
          WHEN 'rider' THEN 'บัญชีไรเดอร์'
          ELSE 'บัญชีผู้ใช้'
        END;
        SELECT string_agg(
          CASE r
            WHEN 'customer' THEN 'Dumri (ลูกค้า)'
            WHEN 'merchant' THEN 'Dumri Merchant'
            WHEN 'rider' THEN 'Dumri Rider'
            ELSE r
          END, ', '
        ) INTO v_other_apps_th
        FROM unnest(v_other_roles) AS r;

        RETURN jsonb_build_object(
          'ok', false,
          'role_mismatch', true,
          'available_roles', to_jsonb(v_other_roles),
          'error', 'ไม่พบ' || v_req_account_th || 'สำหรับข้อมูลนี้ (ข้อมูลนี้ใช้งานอยู่ใน ' || v_other_apps_th || ') กรุณาตรวจสอบข้อมูล หรือกด "สมัครสมาชิกใหม่" เพื่อเปิด' || v_req_account_th || 'ด้วยเบอร์เดิมได้ทันที'
        );
      END IF;
    END IF;
  ELSE
    SELECT * INTO v_user
    FROM public.users u
    WHERE (
      u.phone = v_id_clean
      OR (length(v_phone_digits) >= 9 AND u.phone = v_phone_digits)
      OR lower(u.email) = lower(v_id_clean)
    )
    ORDER BY
      CASE WHEN u.password_hash IS NOT NULL AND u.password_hash <> '' AND u.password_hash = extensions.crypt(p_password, u.password_hash) THEN 0 ELSE 1 END,
      u.id ASC
    LIMIT 1;
  END IF;

  -- 3. Verify password
  IF NOT FOUND OR v_user.password_hash IS NULL OR v_user.password_hash = '' OR v_user.password_hash <> extensions.crypt(p_password, v_user.password_hash) THEN
    INSERT INTO public.auth_login_attempts (identifier, failed_count, first_failed_at, last_attempt_at, locked_until)
    VALUES (v_attempt_key, 1, now(), now(), NULL)
    ON CONFLICT (identifier) DO UPDATE SET
      failed_count = CASE
        WHEN public.auth_login_attempts.last_attempt_at < now() - interval '15 minutes' THEN 1
        ELSE public.auth_login_attempts.failed_count + 1
      END,
      last_attempt_at = now()
    RETURNING failed_count INTO v_curr_failed;

    IF v_curr_failed >= v_max_attempts THEN
      v_locked_until := now() + (v_lock_mins || ' minutes')::interval;
      UPDATE public.auth_login_attempts SET locked_until = v_locked_until WHERE identifier = v_attempt_key;
      RETURN jsonb_build_object(
        'ok', false,
        'locked', true,
        'locked_until', v_locked_until,
        'error', 'รหัสผ่านไม่ถูกต้อง บัญชีนี้ถูกระงับชั่วคราวเป็นเวลา 15 นาทีเพื่อความปลอดภัย'
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', false,
      'locked', false,
      'remaining_attempts', v_max_attempts - v_curr_failed,
      'error', 'อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง (เหลือโอกาสอีก ' || (v_max_attempts - v_curr_failed) || ' ครั้ง)'
    );
  END IF;

  -- 4. Check account status
  IF v_user.status = 'suspended' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'บัญชีของคุณถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  ELSIF v_user.status = 'banned' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'บัญชีของคุณถูกแบนถาวร');
  END IF;

  -- 5. Success
  UPDATE public.auth_login_attempts
  SET failed_count = 0, locked_until = NULL, last_attempt_at = now()
  WHERE identifier = v_attempt_key;
  UPDATE public.users SET last_login_at = now() WHERE public.users.id = v_user.id;

  SELECT COALESCE(ARRAY(
    SELECT DISTINCT u3.role::text
    FROM public.users u3
    WHERE (v_user.phone ~ '^[0-9]{9,15}$' AND u3.phone = v_user.phone)
       OR u3.id = v_user.id
    ORDER BY u3.role::text
  ), ARRAY[v_user.role::text])
  INTO v_available_roles;

  RETURN jsonb_build_object(
    'ok', true,
    'available_roles', to_jsonb(v_available_roles),
    'user', jsonb_build_object(
      'id', v_user.id,
      'phone', v_user.phone,
      'email', v_user.email,
      'full_name', v_user.full_name,
      'role', v_user.role,
      'status', v_user.status,
      'created_at', v_user.created_at,
      'auth_uid', v_user.auth_uid,
      'avatar_url', v_user.avatar_url
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_auth_login_v3(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_auth_login_v3(text, text, text) TO anon, authenticated;

-- 3. Upgrade fn_link_partner_application: clean Grab / LINE MAN Thai copy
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
    RAISE EXCEPTION 'อนุญาตเฉพาะการสมัครบัญชีร้านค้า หรือบัญชีไรเดอร์เท่านั้น' USING ERRCODE = '42501';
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
    RAISE EXCEPTION 'บัญชีผู้ดูแลระบบไม่สามารถใช้สมัครพาร์ทเนอร์ร่วมกันได้ กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีพาร์ทเนอร์แยกต่างหาก' USING ERRCODE = '42501';
  END IF;

  IF v_existing.role <> v_target_role THEN
    RAISE EXCEPTION 'บัญชีที่เข้าสู่ระบบอยู่เป็นบัญชีประเภทอื่น กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีใหม่' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.role = v_target_role AND u.id <> v_existing.id) THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้มีบัญชีประเภทนี้อยู่แล้ว' USING ERRCODE = '23505';
  END IF;

  IF v_clean_email IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.users u WHERE lower(u.email) = v_clean_email AND u.role = v_target_role AND u.id <> v_existing.id
  ) THEN
    RAISE EXCEPTION 'อีเมลนี้มีบัญชีประเภทนี้อยู่แล้ว' USING ERRCODE = '23505';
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
GRANT EXECUTE ON FUNCTION public.fn_link_partner_application(text, text, text, text) TO authenticated;
