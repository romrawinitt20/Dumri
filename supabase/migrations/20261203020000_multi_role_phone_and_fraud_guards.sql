-- =============================================================================
-- Migration: 20261203020000_multi_role_phone_and_fraud_guards.sql
-- Purpose:
--   Option A (Grab / LINE MAN / Uber Standard):
--   1. Allow ONE phone number (and email) to hold separate independent accounts
--      across roles: customer, merchant, rider, admin via UNIQUE(phone, role)
--      and UNIQUE(lower(email), role), while keeping UNIQUE(auth_uid) 1:1 per role
--      for strict RLS and Admin privilege isolation.
--   2. Guard #1 (Admin Protection): Public registration strictly blocks admin;
--      existing admins can register separate customer/merchant/rider accounts.
--   3. Guard #2 (Anti-Self-Order Coin Farming): fn_customer_coin_summary excludes
--      orders where customer phone matches merchant phone or rider phone.
--   4. Guard #3 (Banned Phone Visibility & Protection): Blocks banned phones from
--      re-registering as customer, and surfaces is_phone_banned + other_roles
--      inside fn_admin_pending_details() for Admin KYC review.
-- =============================================================================

-- 1. Replace table-wide unique phone/email with role-scoped composite unique indexes
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_phone_key;
DROP INDEX IF EXISTS public.users_phone_key;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_email_key;
DROP INDEX IF EXISTS public.users_email_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone_role
  ON public.users (phone, role)
  WHERE phone IS NOT NULL AND btrim(phone) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_role
  ON public.users (lower(email), role)
  WHERE email IS NOT NULL AND btrim(email) <> '';

CREATE INDEX IF NOT EXISTS idx_users_phone_lookup
  ON public.users (phone);

-- 2. Upgrade fn_auth_register: per-role uniqueness + admin block + banned customer block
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
    RAISE EXCEPTION 'บทบาทผู้ใช้ไม่ถูกต้อง' USING ERRCODE = '22023';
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

    -- Multi-role check: duplicate phone blocked ONLY within the SAME role!
    IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.role = v_role) THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ลงทะเบียนในบทบาทนี้แล้ว กรุณาเข้าสู่ระบบ หรือเลือกบทบาทอื่น' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_clean_email IS NOT NULL AND NOT v_has_valid_email THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' USING ERRCODE = '22023';
  END IF;

  IF p_password IS NULL OR length(p_password) < 6 THEN
    RAISE EXCEPTION 'รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  -- Multi-role check: duplicate email blocked ONLY within the SAME role!
  IF v_clean_email IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.users u WHERE lower(u.email) = v_clean_email AND u.role = v_role
  ) THEN
    RAISE EXCEPTION 'อีเมลนี้ลงทะเบียนในบทบาทนี้แล้ว กรุณาเข้าสู่ระบบ หรือเลือกบทบาทอื่น' USING ERRCODE = '23505';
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

-- 3. Create role-aware multi-role login RPC fn_auth_login_v3 (single anon login entrypoint)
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
  v_other_roles_th text;
  v_req_role_th text;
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

    -- Helpful role-mismatch hint when this phone/email exists under OTHER roles
    IF NOT FOUND THEN
      SELECT ARRAY(
        SELECT u2.role::text
        FROM public.users u2
        WHERE u2.phone = v_id_clean
           OR (length(v_phone_digits) >= 9 AND u2.phone = v_phone_digits)
           OR lower(u2.email) = lower(v_id_clean)
        ORDER BY u2.role
      ) INTO v_other_roles;

      IF array_length(v_other_roles, 1) > 0 THEN
        v_req_role_th := CASE v_requested_role::text
          WHEN 'customer' THEN 'ลูกค้า'
          WHEN 'merchant' THEN 'ร้านค้า'
          WHEN 'rider' THEN 'ไรเดอร์'
          WHEN 'admin' THEN 'แอดมิน'
          ELSE v_requested_role::text
        END;
        SELECT string_agg(
          CASE r
            WHEN 'customer' THEN 'ลูกค้า'
            WHEN 'merchant' THEN 'ร้านค้า'
            WHEN 'rider' THEN 'ไรเดอร์'
            WHEN 'admin' THEN 'แอดมิน'
            ELSE r
          END, ', '
        ) INTO v_other_roles_th
        FROM unnest(v_other_roles) AS r;

        RETURN jsonb_build_object(
          'ok', false,
          'role_mismatch', true,
          'available_roles', to_jsonb(v_other_roles),
          'error', 'ไม่พบบัญชีบทบาท "' || v_req_role_th || '" สำหรับข้อมูลนี้ (บัญชีนี้มีบทบาท: ' || v_other_roles_th || ') — กรุณาเลือกบทบาทให้ตรง หรือสมัครบทบาท "' || v_req_role_th || '" เพิ่มด้วยเบอร์เดิมได้ทันที'
        );
      END IF;
    END IF;
  ELSE
    -- Legacy lookup (no role specified): prefer exact password match across roles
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

  -- 5. Success: clear attempts, collect all roles sharing this phone, update last_login_at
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

CREATE OR REPLACE FUNCTION public.fn_auth_login_v2(
  p_identifier text,
  p_password text
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
  SELECT public.fn_auth_login_v3(p_identifier, p_password, NULL);
$function$;

REVOKE ALL ON FUNCTION public.fn_auth_login_v2(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_auth_login_v2(text, text) TO authenticated;

-- 4. Upgrade fn_link_partner_application: check duplicates ONLY within same role & never overwrite another role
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
    RAISE EXCEPTION 'บัญชีผู้ดูแลระบบแยกอิสระจากพาร์ทเนอร์ กรุณากรอกเบอร์โทรและรหัสผ่านเพื่อสร้างบัญชีพาร์ทเนอร์แยกบทบาท' USING ERRCODE = '42501';
  END IF;

  -- Never silently overwrite an existing active account in a DIFFERENT role!
  IF v_existing.role <> v_target_role THEN
    RAISE EXCEPTION 'บัญชีที่ล็อกอินอยู่เป็นคนละบทบาท กรุณากรอกเบอร์โทรและรหัสผ่านเพื่อสร้างบัญชีแยกบทบาทใหม่' USING ERRCODE = '42501';
  END IF;

  -- Multi-role duplicate checks scoped strictly to the SAME target role
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.role = v_target_role AND u.id <> v_existing.id) THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ลงทะเบียนในบทบาทนี้แล้ว' USING ERRCODE = '23505';
  END IF;

  IF v_clean_email IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.users u WHERE lower(u.email) = v_clean_email AND u.role = v_target_role AND u.id <> v_existing.id
  ) THEN
    RAISE EXCEPTION 'อีเมลนี้ลงทะเบียนในบทบาทนี้แล้ว' USING ERRCODE = '23505';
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

-- 5. Guard #3: Update fn_admin_pending_details() to surface banned phone alert & shared roles
CREATE OR REPLACE FUNCTION public.fn_admin_pending_details()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('users.verify');

  SELECT COALESCE(jsonb_agg(row_obj ORDER BY created_at ASC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      u.created_at,
      jsonb_build_object(
        'user_id', u.id,
        'full_name', u.full_name,
        'phone', u.phone,
        'email', COALESCE(u.email, ''),
        'role', u.role::text,
        'status', u.status::text,
        'created_at', u.created_at,
        'is_phone_banned', (bp.normalized_phone IS NOT NULL),
        'phone_ban_reason', COALESCE(bp.last_reason, ''),
        'phone_ban_count', COALESCE(bp.ban_count, 0),
        'other_roles', COALESCE(
          (
            SELECT jsonb_agg(u2.role::text ORDER BY u2.role)
            FROM public.users u2
            WHERE u.phone ~ '^[0-9]{9,15}$'
              AND u2.phone = u.phone
              AND u2.id <> u.id
          ),
          '[]'::jsonb
        ),
        'title', COALESCE(m.shop_name, u.full_name),
        'info', CASE
          WHEN u.role = 'merchant'::public.user_role THEN
            'หมวด: ' || COALESCE(m.category, '-') || ' · ' || COALESCE(m.address_text, '-')
          ELSE
            'บัตร ' || COALESCE(r.national_id, r.id_card, '-') || ' · ' ||
            COALESCE(r.vehicle_model, r.vehicle_type, '-') || ' (' || COALESCE(r.vehicle_plate, '-') || ')' ||
            ' · โซน ' || COALESCE(r.zone, '-')
        END,
        'bank_name', COALESCE(m.bank_name, r.bank_name, ''),
        'bank_account', COALESCE(m.bank_account, r.bank_account, ''),
        'bank_account_name', COALESCE(m.bank_account_name, r.bank_account_name, ''),
        'bank', trim(both ' ' from (COALESCE(m.bank_name, r.bank_name, '-') || ' (' || COALESCE(m.bank_account, r.bank_account, '-') || ')')),
        'national_id', COALESCE(m.national_id, r.national_id, r.id_card, ''),
        'id_card', COALESCE(m.national_id, r.national_id, r.id_card, ''),
        'storefront_image_url', COALESCE(m.storefront_image_url, m.cover_url),
        'id_card_photo_url', COALESCE(m.id_card_photo_url, r.id_card_photo_url),
        'passbook_photo_url', COALESCE(m.passbook_photo_url, r.passbook_photo_url),
        'driver_license_photo_url', r.driver_license_photo_url,
        'vehicle_photo_url', r.vehicle_photo_url,
        'gps_lat', m.lat,
        'gps_lng', m.lng,
        'detected_address', m.address_text,
        'zone', r.zone,
        'zone_id', COALESCE(m.zone_id, r.zone_id),
        'license_no', r.license_no,
        'vehicle_type', r.vehicle_type,
        'vehicle_plate', r.vehicle_plate,
        'vehicle_model', r.vehicle_model,
        'motorcycle_plate', r.motorcycle_plate,
        'motorcycle_model', r.motorcycle_model,
        'motorcycle_photo_url', r.motorcycle_photo_url,
        'motorcycle_license_no', r.motorcycle_license_no,
        'motorcycle_license_photo_url', r.motorcycle_license_photo_url,
        'car_plate', r.car_plate,
        'car_model', r.car_model,
        'car_photo_url', r.car_photo_url,
        'car_license_no', r.car_license_no,
        'car_license_photo_url', r.car_license_photo_url,
        'merchant_profile', CASE WHEN u.role = 'merchant'::public.user_role AND m.user_id IS NOT NULL THEN jsonb_build_object(
          'user_id', m.user_id,
          'shop_name', m.shop_name,
          'shop_slug', m.shop_slug,
          'category', m.category,
          'description', m.description,
          'phone', m.phone,
          'address_text', m.address_text,
          'lat', m.lat,
          'lng', m.lng,
          'zone_id', m.zone_id,
          'prep_time_min', m.prep_time_min,
          'bank_name', m.bank_name,
          'bank_account', m.bank_account,
          'bank_account_name', m.bank_account_name,
          'national_id', m.national_id,
          'storefront_image_url', COALESCE(m.storefront_image_url, m.cover_url),
          'id_card_photo_url', m.id_card_photo_url,
          'passbook_photo_url', m.passbook_photo_url,
          'vat_enabled', m.vat_enabled,
          'vat_rate', m.vat_rate,
          'vat_mode', m.vat_mode,
          'tax_id', m.tax_id,
          'tax_registered_name', m.tax_registered_name,
          'tax_branch_code', m.tax_branch_code
        ) ELSE NULL END,
        'rider_profile', CASE WHEN u.role = 'rider'::public.user_role AND r.user_id IS NOT NULL THEN jsonb_build_object(
          'user_id', r.user_id,
          'national_id', COALESCE(r.national_id, r.id_card),
          'license_no', r.license_no,
          'vehicle_type', r.vehicle_type,
          'active_vehicle_type', r.active_vehicle_type,
          'vehicle_plate', r.vehicle_plate,
          'vehicle_model', r.vehicle_model,
          'zone', r.zone,
          'zone_id', r.zone_id,
          'bank_name', r.bank_name,
          'bank_account', r.bank_account,
          'bank_account_name', r.bank_account_name,
          'id_card_photo_url', r.id_card_photo_url,
          'driver_license_photo_url', r.driver_license_photo_url,
          'vehicle_photo_url', r.vehicle_photo_url,
          'passbook_photo_url', r.passbook_photo_url,
          'motorcycle_plate', r.motorcycle_plate,
          'motorcycle_model', r.motorcycle_model,
          'motorcycle_photo_url', r.motorcycle_photo_url,
          'motorcycle_license_no', r.motorcycle_license_no,
          'motorcycle_license_photo_url', r.motorcycle_license_photo_url,
          'car_plate', r.car_plate,
          'car_model', r.car_model,
          'car_photo_url', r.car_photo_url,
          'car_license_no', r.car_license_no,
          'car_license_photo_url', r.car_license_photo_url
        ) ELSE NULL END
      ) AS row_obj
    FROM public.users u
    LEFT JOIN public.merchant_profiles m ON m.user_id = u.id
    LEFT JOIN public.rider_profiles r ON r.user_id = u.id
    LEFT JOIN public.banned_phones bp
      ON bp.normalized_phone = regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g')
     AND bp.is_banned = true
    WHERE u.status = 'pending'::public.user_status
      AND u.role IN ('merchant'::public.user_role, 'rider'::public.user_role)
  ) sub;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_pending_details() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_pending_details() TO authenticated;

-- 6. Guard #2: Server-side Dumri Coin Summary with Same-Phone Self-Dealing Exclusion (Rule #6: 1,000,000 Coin Cap)
CREATE OR REPLACE FUNCTION public.fn_customer_coin_summary(p_customer_id bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_id bigint := public.fn_my_user_id();
  v_target_id bigint := COALESCE(p_customer_id, v_caller_id);
  v_is_admin boolean := public.fn_is_admin();
  v_eligible int := 0;
  v_excluded_self_dealing int := 0;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin AND v_target_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: cannot inspect another customer coin balance' USING ERRCODE = '42501';
  END IF;

  WITH evaluated AS (
    SELECT
      o.id,
      (
        (
          regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') ~ '^[0-9]{9,15}$'
          AND (
            regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(mu.phone, ''), '[^0-9]', '', 'g')
            OR regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(mp.phone, ''), '[^0-9]', '', 'g')
            OR regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(ru.phone, ''), '[^0-9]', '', 'g')
          )
        )
        OR o.customer_id = o.merchant_id
        OR (o.rider_id IS NOT NULL AND o.customer_id = o.rider_id)
      ) AS is_self_dealing
    FROM public.orders o
    LEFT JOIN public.users cu ON cu.id = o.customer_id
    LEFT JOIN public.users mu ON mu.id = o.merchant_id
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
    LEFT JOIN public.users ru ON ru.id = o.rider_id
    WHERE o.customer_id = v_target_id
      AND o.status = 'delivered'::public.order_status
      AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
      AND COALESCE(o.total_amount, o.subtotal, 0) >= 200
  )
  SELECT
    COUNT(*) FILTER (WHERE NOT is_self_dealing)::int,
    COUNT(*) FILTER (WHERE is_self_dealing)::int
  INTO v_eligible, v_excluded_self_dealing
  FROM evaluated;

  RETURN jsonb_build_object(
    'customer_id', v_target_id,
    'total_eligible_orders', COALESCE(v_eligible, 0),
    'excluded_self_dealing_orders', COALESCE(v_excluded_self_dealing, 0),
    'coins', floor(COALESCE(v_eligible, 0) / 10.0)::int
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_customer_coin_summary(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_customer_coin_summary(bigint) TO authenticated;
