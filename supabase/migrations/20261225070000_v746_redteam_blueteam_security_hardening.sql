-- =============================================================================
-- DUMRI v7.46: Full-System Red-Team Audit & Blue-Team Security Hardening
-- Closes RT-DB-01..RT-DB-06, RT-EF-05, RT-EF-07, RT-CLIENT-01, and RT-CLIENT-04
-- NOTE: Strictly uses ALTER POLICY on existing RLS policies.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Trusted Media URL & Admin Order-Read RBAC Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_is_trusted_media_url(p_url text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_u text := btrim(COALESCE(p_url, ''));
BEGIN
  IF v_u = '' THEN
    RETURN true;
  END IF;
  IF length(v_u) > 1500 OR position('..' in v_u) > 0 OR v_u ~ E'[\\r\\n\\x00]' THEN
    RETURN false;
  END IF;
  -- Inline base64 image preview (strictly image/*)
  IF v_u ~* '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$' THEN
    RETURN true;
  END IF;
  -- Relative Supabase Storage object path (<owner_or_folder>/<file...>)
  IF v_u ~ '^[A-Za-z0-9_-]+(/[A-Za-z0-9._-]+)+$' THEN
    RETURN true;
  END IF;
  -- Official DUMRI Supabase Storage URL
  IF v_u ~ '^https://yenzejmpdxbocgqpvogu\.supabase\.co/storage/v1/object/(public|sign|authenticated)/[a-z0-9-]+/[A-Za-z0-9._/%-]+(\?[A-Za-z0-9._~:/?#\[\]@!$&''()*+,;=%-]*)?$' THEN
    RETURN true;
  END IF;
  -- Trusted OAuth avatar & menu template CDNs
  IF v_u ~ '^https://(lh[0-9]*\.googleusercontent\.com|images\.unsplash\.com)/[A-Za-z0-9._~:/?#\[\]@!$&''()*+,;=%-]+$' THEN
    RETURN true;
  END IF;
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_can_admin_read_orders()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT (
    public.fn_is_admin()
    OR public.fn_has_admin_permission('complaints.manage')
    OR (
      public.fn_is_non_investor_admin()
      AND (
        public.fn_has_admin_permission('orders.view')
        OR public.fn_has_admin_permission('orders.cancel')
        OR public.fn_has_admin_permission('payments.verify')
        OR public.fn_has_admin_permission('refunds.view')
        OR public.fn_has_admin_permission('refunds.resolve')
        OR public.fn_has_admin_permission('finance.read')
      )
    )
  );
$function$;

-- -----------------------------------------------------------------------------
-- 2. RT-DB-01 & RT-DB-03: Harden Privileged Column Guard Triggers
--    (Enforces email/phone verification reset even across SECURITY DEFINER RPCs)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_trusted_verify text := COALESCE(current_setting('dumri.trusted_identity_verify', true), '');
  v_jwt_email text := lower(btrim(COALESCE(auth.jwt() ->> 'email', '')));
  v_jwt_email_verified boolean := COALESCE((auth.jwt() -> 'user_metadata' ->> 'email_verified')::boolean, false);
  v_old_norm_phone text;
  v_new_norm_phone text;
  v_old_norm_email text;
  v_new_norm_email text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.id = 1 THEN
      RAISE EXCEPTION 'forbidden: founder super admin id=1 cannot be deleted' USING ERRCODE = '42501';
    END IF;
    IF current_user IN ('authenticated', 'anon') THEN
      IF OLD.role = 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
        RAISE EXCEPTION 'forbidden: user deletion restricted and admin accounts cannot be deleted' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  v_new_norm_phone := public.fn_normalize_thai_phone(COALESCE(NEW.phone, ''));
  v_new_norm_email := lower(btrim(COALESCE(NEW.email, '')));

  IF TG_OP = 'UPDATE' THEN
    v_old_norm_phone := public.fn_normalize_thai_phone(COALESCE(OLD.phone, ''));
    v_old_norm_email := lower(btrim(COALESCE(OLD.email, '')));
  END IF;

  -- Direct PostgREST client guard
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: cannot self-assign admin role' USING ERRCODE = '42501';
        END IF;
        NEW.email_verified_at := NULL;
        NEW.phone_verified_at := NULL;
      ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.id = 1 OR OLD.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: admin account protected' USING ERRCODE = '42501';
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
           OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
          RAISE EXCEPTION 'forbidden: privileged user columns cannot be modified directly' USING ERRCODE = '42501';
        END IF;

        IF NEW.avatar_url IS DISTINCT FROM OLD.avatar_url
           AND NULLIF(btrim(COALESCE(NEW.avatar_url, '')), '') IS NOT NULL
           AND NOT public.fn_is_trusted_media_url(NEW.avatar_url) THEN
          RAISE EXCEPTION 'ลิงก์รูปโปรไฟล์ไม่อยู่ในแหล่งจัดเก็บที่ระบบอนุญาต' USING ERRCODE = '22023';
        END IF;

        -- Verified partner lock (v7.43/v7.46): phone/name/email changes require approval or verified OAuth match
        IF OLD.role = 'merchant'::public.user_role
           AND EXISTS (SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = OLD.id AND mp.is_verified = true) THEN
          IF v_new_norm_phone IS DISTINCT FROM v_old_norm_phone THEN
            RAISE EXCEPTION 'กรุณาส่งคำขอแก้ไขเบอร์โทรศัพท์ผ่านระบบให้แอดมินอนุมัติ' USING ERRCODE = '42501';
          END IF;
          IF v_new_norm_email IS DISTINCT FROM v_old_norm_email
             AND v_new_norm_email <> ''
             AND v_new_norm_email IS DISTINCT FROM v_jwt_email THEN
            RAISE EXCEPTION 'บัญชีร้านค้าที่อนุมัติแล้วไม่สามารถเปลี่ยนอีเมลเข้าสู่ระบบโดยไม่ผ่านการยืนยันตัวตนได้' USING ERRCODE = '42501';
          END IF;
        ELSIF OLD.role = 'rider'::public.user_role
           AND EXISTS (SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = OLD.id AND rp.is_verified = true) THEN
          IF v_new_norm_phone IS DISTINCT FROM v_old_norm_phone
             OR btrim(COALESCE(NEW.full_name, '')) IS DISTINCT FROM btrim(COALESCE(OLD.full_name, '')) THEN
            RAISE EXCEPTION 'กรุณาส่งคำขอแก้ไขชื่อหรือเบอร์โทรศัพท์ผ่านระบบให้แอดมินอนุมัติ' USING ERRCODE = '42501';
          END IF;
          IF v_new_norm_email IS DISTINCT FROM v_old_norm_email
             AND v_new_norm_email <> ''
             AND v_new_norm_email IS DISTINCT FROM v_jwt_email THEN
            RAISE EXCEPTION 'บัญชีไรเดอร์ที่อนุมัติแล้วไม่สามารถเปลี่ยนอีเมลเข้าสู่ระบบโดยไม่ผ่านการยืนยันตัวตนได้' USING ERRCODE = '42501';
          END IF;
        END IF;

        IF v_new_norm_email IS DISTINCT FROM v_old_norm_email THEN
          NEW.email_verified_at := NULL;
        ELSE
          NEW.email_verified_at := OLD.email_verified_at;
        END IF;

        IF v_new_norm_phone IS DISTINCT FROM v_old_norm_phone THEN
          IF EXISTS (
            SELECT 1 FROM public.banned_phones bp
            WHERE bp.normalized_phone IN (v_old_norm_phone, v_new_norm_phone)
              AND (bp.is_banned = true OR bp.cash_restricted = true)
          ) THEN
            RAISE EXCEPTION 'ไม่สามารถเปลี่ยนเบอร์โทรศัพท์ได้เนื่องจากเบอร์อยู่ภายใต้เงื่อนไขระงับหรือบังคับชำระพร้อมเพย์ QR กรุณาติดต่อฝ่ายสนับสนุน'
              USING ERRCODE = '42501';
          END IF;
          NEW.phone_verified_at := NULL;
        ELSE
          NEW.phone_verified_at := OLD.phone_verified_at;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Defense-in-depth across SECURITY DEFINER RPCs called by authenticated/anon JWTs:
  -- Never allow mutating email or phone while keeping stale verification timestamps!
  IF TG_OP = 'UPDATE'
     AND v_jwt_role IN ('authenticated', 'anon')
     AND v_trusted_verify <> '1'
     AND NOT public.fn_is_admin() THEN
    IF v_new_norm_email IS DISTINCT FROM v_old_norm_email THEN
      IF NOT (v_new_norm_email <> '' AND v_new_norm_email = v_jwt_email AND v_jwt_email_verified) THEN
        NEW.email_verified_at := NULL;
      END IF;
    END IF;
    IF v_new_norm_phone IS DISTINCT FROM v_old_norm_phone THEN
      NEW.phone_verified_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_rider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role public.user_role;
  v_policy record;
  v_vtype text := lower(btrim(COALESCE(NEW.vehicle_type, '')));
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        SELECT role INTO v_user_role FROM public.users WHERE id = NEW.user_id;
        IF v_user_role IS DISTINCT FROM 'rider'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: only rider accounts can create rider profiles' USING ERRCODE = '42501';
        END IF;
        NEW.is_verified := false;
        NEW.is_online := false;
        NEW.approved_by := NULL;
        NEW.approved_at := NULL;
        NEW.rating_avg := 0;
        NEW.rating_count := 0;
        NEW.completed_jobs := 0;
        NEW.total_earned := 0;
        IF v_vtype <> 'dual' THEN
          IF v_vtype IN ('car', 'รถยนต์') THEN
            NEW.motorcycle_plate := NULL;
            NEW.motorcycle_model := NULL;
            NEW.motorcycle_license_no := NULL;
            NEW.motorcycle_photo_url := NULL;
            NEW.motorcycle_license_photo_url := NULL;
          ELSE
            NEW.car_plate := NULL;
            NEW.car_model := NULL;
            NEW.car_license_no := NULL;
            NEW.car_photo_url := NULL;
            NEW.car_license_photo_url := NULL;
          END IF;
        END IF;
      ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
           OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
           OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
           OR NEW.rating_avg IS DISTINCT FROM OLD.rating_avg
           OR NEW.rating_count IS DISTINCT FROM OLD.rating_count
           OR NEW.completed_jobs IS DISTINCT FROM OLD.completed_jobs
           OR NEW.total_earned IS DISTINCT FROM OLD.total_earned THEN
          RAISE EXCEPTION 'forbidden: rider verification, earnings, and rating fields are system-managed'
            USING ERRCODE = '42501';
        END IF;
        IF COALESCE(OLD.is_verified, false) = false AND v_vtype <> 'dual' THEN
          IF v_vtype IN ('car', 'รถยนต์') THEN
            NEW.motorcycle_plate := NULL;
            NEW.motorcycle_model := NULL;
            NEW.motorcycle_license_no := NULL;
            NEW.motorcycle_photo_url := NULL;
            NEW.motorcycle_license_photo_url := NULL;
          ELSE
            NEW.car_plate := NULL;
            NEW.car_model := NULL;
            NEW.car_license_no := NULL;
            NEW.car_photo_url := NULL;
            NEW.car_license_photo_url := NULL;
          END IF;
        END IF;
        IF OLD.is_verified = true AND (
           NEW.bank_name IS DISTINCT FROM OLD.bank_name
           OR NEW.bank_account IS DISTINCT FROM OLD.bank_account
           OR NEW.bank_account_name IS DISTINCT FROM OLD.bank_account_name
           OR NEW.national_id IS DISTINCT FROM OLD.national_id
           OR NEW.id_card IS DISTINCT FROM OLD.id_card
           OR NEW.license_no IS DISTINCT FROM OLD.license_no
           OR NEW.vehicle_type IS DISTINCT FROM OLD.vehicle_type
           OR NEW.vehicle_plate IS DISTINCT FROM OLD.vehicle_plate
           OR NEW.vehicle_model IS DISTINCT FROM OLD.vehicle_model
           OR NEW.vehicle_photo_url IS DISTINCT FROM OLD.vehicle_photo_url
           OR NEW.motorcycle_plate IS DISTINCT FROM OLD.motorcycle_plate
           OR NEW.motorcycle_model IS DISTINCT FROM OLD.motorcycle_model
           OR NEW.motorcycle_photo_url IS DISTINCT FROM OLD.motorcycle_photo_url
           OR NEW.motorcycle_license_no IS DISTINCT FROM OLD.motorcycle_license_no
           OR NEW.motorcycle_license_photo_url IS DISTINCT FROM OLD.motorcycle_license_photo_url
           OR NEW.car_plate IS DISTINCT FROM OLD.car_plate
           OR NEW.car_model IS DISTINCT FROM OLD.car_model
           OR NEW.car_photo_url IS DISTINCT FROM OLD.car_photo_url
           OR NEW.car_license_no IS DISTINCT FROM OLD.car_license_no
           OR NEW.car_license_photo_url IS DISTINCT FROM OLD.car_license_photo_url
           OR NEW.id_card_photo_url IS DISTINCT FROM OLD.id_card_photo_url
           OR NEW.driver_license_photo_url IS DISTINCT FROM OLD.driver_license_photo_url
           OR NEW.passbook_photo_url IS DISTINCT FROM OLD.passbook_photo_url
        ) THEN
          RAISE EXCEPTION 'forbidden: verified rider vehicle, KYC, and bank details require admin approval'
            USING ERRCODE = '42501';
        END IF;
        IF OLD.is_verified = true
           AND NEW.active_vehicle_type IS DISTINCT FROM OLD.active_vehicle_type
           AND lower(btrim(COALESCE(OLD.vehicle_type, ''))) <> 'dual' THEN
          RAISE EXCEPTION 'forbidden: only approved dual-vehicle riders can switch active vehicle mode'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.is_online = true AND OLD.is_verified IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'forbidden: unverified rider cannot go online'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.is_online = true AND OLD.is_online IS DISTINCT FROM true THEN
          SELECT * INTO v_policy FROM public.fn_rider_credit_policy(NEW.user_id);
          IF COALESCE(v_policy.is_debt_overdue, false) THEN
            RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
              v_policy.debt_amount, v_policy.lock_hours
              USING ERRCODE = 'P0001';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 3. RT-DB-01 & RT-DB-02: Harden Identity & Partner Application RPCs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_update_my_profile(
  p_full_name text,
  p_phone text,
  p_email text DEFAULT NULL::text,
  p_avatar_url text DEFAULT NULL::text
)
RETURNS TABLE(
  user_id bigint,
  full_name character varying,
  phone character varying,
  email character varying,
  avatar_url text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_full_name text := btrim(p_full_name);
  v_phone text := btrim(p_phone);
  v_email text := NULLIF(lower(btrim(p_email)), '');
  v_avatar text := NULLIF(btrim(p_avatar_url), '');
  v_existing public.users%ROWTYPE;
  v_old_norm text;
  v_new_norm text;
  v_jwt_email text := lower(btrim(COALESCE(auth.jwt() ->> 'email', '')));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแก้ไขโปรไฟล์' USING ERRCODE = '42501';
  END IF;
  IF v_full_name IS NULL OR length(v_full_name) < 2 OR length(v_full_name) > 120 THEN
    RAISE EXCEPTION 'ชื่อต้องมีความยาว 2–120 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NULL OR length(v_phone) < 9 OR length(v_phone) > 20 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_email IS NOT NULL AND
     (length(v_email) > 254 OR v_email !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$') THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_avatar IS NOT NULL AND (length(v_avatar) > 1000 OR NOT public.fn_is_trusted_media_url(v_avatar)) THEN
    RAISE EXCEPTION 'ลิงก์รูปโปรไฟล์ไม่ถูกต้องหรือไม่อยู่ในแหล่งจัดเก็บที่ระบบอนุญาต' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing FROM public.users u WHERE u.auth_uid = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ที่เชื่อมกับบัญชีนี้' USING ERRCODE = 'P0002';
  END IF;
  IF v_existing.role = 'admin'::public.user_role AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'บัญชีผู้ดูแลระบบไม่สามารถแก้ไขผ่านช่องทางนี้ได้' USING ERRCODE = '42501';
  END IF;

  v_old_norm := public.fn_normalize_thai_phone(COALESCE(v_existing.phone, ''));
  v_new_norm := public.fn_normalize_thai_phone(v_phone);
  IF v_new_norm = '' OR length(v_new_norm) < 9 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  IF v_existing.role = 'merchant'::public.user_role
     AND EXISTS (SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = v_existing.id AND mp.is_verified = true) THEN
    IF v_new_norm IS DISTINCT FROM v_old_norm THEN
      RAISE EXCEPTION 'กรุณาส่งคำขอแก้ไขเบอร์โทรศัพท์ร้านค้าผ่านระบบให้แอดมินอนุมัติ' USING ERRCODE = '42501';
    END IF;
    IF COALESCE(v_email, '') IS DISTINCT FROM lower(btrim(COALESCE(v_existing.email, '')))
       AND COALESCE(v_email, '') <> ''
       AND v_email IS DISTINCT FROM v_jwt_email THEN
      RAISE EXCEPTION 'บัญชีร้านค้าที่อนุมัติแล้วไม่สามารถเปลี่ยนอีเมลเข้าสู่ระบบโดยไม่ผ่านการยืนยันตัวตนได้' USING ERRCODE = '42501';
    END IF;
  ELSIF v_existing.role = 'rider'::public.user_role
     AND EXISTS (SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = v_existing.id AND rp.is_verified = true) THEN
    IF v_new_norm IS DISTINCT FROM v_old_norm OR v_full_name IS DISTINCT FROM btrim(COALESCE(v_existing.full_name, '')) THEN
      RAISE EXCEPTION 'กรุณาส่งคำขอแก้ไขชื่อหรือเบอร์โทรศัพท์ไรเดอร์ผ่านระบบให้แอดมินอนุมัติ' USING ERRCODE = '42501';
    END IF;
    IF COALESCE(v_email, '') IS DISTINCT FROM lower(btrim(COALESCE(v_existing.email, '')))
       AND COALESCE(v_email, '') <> ''
       AND v_email IS DISTINCT FROM v_jwt_email THEN
      RAISE EXCEPTION 'บัญชีไรเดอร์ที่อนุมัติแล้วไม่สามารถเปลี่ยนอีเมลเข้าสู่ระบบโดยไม่ผ่านการยืนยันตัวตนได้' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_new_norm <> v_old_norm THEN
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.normalized_phone IN (v_old_norm, v_new_norm)
        AND (bp.is_banned = true OR bp.cash_restricted = true)
    ) THEN
      RAISE EXCEPTION 'ไม่สามารถเปลี่ยนเบอร์โทรศัพท์ได้เนื่องจากบัญชีอยู่ภายใต้ข้อจำกัดของระบบ กรุณาติดต่อแอดมิน'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN QUERY
  UPDATE public.users u
  SET full_name = v_full_name,
      phone = v_new_norm,
      phone_verified_at = CASE WHEN v_new_norm IS DISTINCT FROM v_old_norm THEN NULL ELSE u.phone_verified_at END,
      email = v_email,
      email_verified_at = CASE
        WHEN COALESCE(v_email, '') IS DISTINCT FROM lower(btrim(COALESCE(u.email, ''))) THEN NULL
        ELSE u.email_verified_at
      END,
      avatar_url = v_avatar,
      updated_at = now()
  WHERE u.id = v_existing.id
  RETURNING u.id, u.full_name, u.phone, u.email, u.avatar_url;
END;
$function$;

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
  v_clean_phone text := public.fn_normalize_thai_phone(coalesce(btrim(p_phone), ''));
  v_clean_name text := btrim(coalesce(p_full_name, ''));
  v_clean_email text := NULLIF(lower(btrim(coalesce(p_email, ''))), '');
  v_jwt_email text := NULLIF(lower(btrim(coalesce(auth.jwt() ->> 'email', ''))), '');
  v_target_role public.user_role;
  v_existing public.users%ROWTYPE;
  v_was_revision boolean := false;
  v_next_email text;
BEGIN
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนส่งใบสมัครพาร์ทเนอร์' USING ERRCODE = '42501';
  END IF;
  IF p_role NOT IN ('merchant', 'rider') THEN
    RAISE EXCEPTION 'อนุญาตเฉพาะการสมัครบัญชีร้านค้า (merchant) หรือไรเดอร์ (rider) เท่านั้น' USING ERRCODE = '42501';
  END IF;
  v_target_role := p_role::public.user_role;
  IF length(v_clean_name) < 2 OR length(v_clean_name) > 120 THEN
    RAISE EXCEPTION 'กรุณาระบุชื่อ-นามสกุลจริงให้ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 15 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง (กรุณากรอก 9-15 หลัก)' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.banned_phones bp
    WHERE bp.normalized_phone = v_clean_phone AND bp.is_banned = true
  ) THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ถูกระงับในระบบ ไม่สามารถใช้สมัครพาร์ทเนอร์ได้' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_existing FROM public.users WHERE auth_uid = v_auth_uid LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบบัญชีผู้ใช้ที่เชื่อมต่ออยู่ กรุณาเข้าสู่ระบบใหม่อีกครั้ง' USING ERRCODE = 'P0002';
  END IF;
  IF v_existing.id = 1 OR v_existing.role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'บัญชีผู้ดูแลระบบไม่สามารถใช้สมัครพาร์ทเนอร์ร่วมกันได้ กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีพาร์ทเนอร์แยกต่างหาก' USING ERRCODE = '42501';
  END IF;
  IF v_existing.role <> v_target_role THEN
    RAISE EXCEPTION 'บัญชีที่เข้าสู่ระบบอยู่เป็นบัญชีประเภทอื่น กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีใหม่' USING ERRCODE = '42501';
  END IF;
  IF v_existing.status IN ('suspended'::public.user_status, 'banned'::public.user_status) THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับหรือไม่ผ่านคุณสมบัติ ไม่สามารถส่งใบสมัครซ้ำได้ กรุณาติดต่อผู้ดูแลระบบ' USING ERRCODE = '42501';
  END IF;

  -- Block already-verified active partners from abusing fn_link_partner_application to bypass admin profile edit locks
  IF v_existing.status = 'active'::public.user_status AND (
    (v_target_role = 'merchant'::public.user_role AND EXISTS (SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = v_existing.id AND mp.is_verified = true))
    OR
    (v_target_role = 'rider'::public.user_role AND EXISTS (SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = v_existing.id AND rp.is_verified = true))
  ) THEN
    RAISE EXCEPTION 'บัญชีพาร์ทเนอร์ของคุณได้รับการอนุมัติแล้ว หากต้องการแก้ไขข้อมูลสำคัญกรุณาส่งคำขอแก้ไขในหน้าโปรไฟล์' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.role = v_target_role AND u.id <> v_existing.id) THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้มีบัญชีประเภทนี้อยู่แล้ว' USING ERRCODE = '23505';
  END IF;

  v_next_email := COALESCE(v_clean_email, lower(btrim(v_existing.email)));
  IF v_next_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE lower(u.email) = v_next_email AND u.role = v_target_role AND u.id <> v_existing.id) THEN
    RAISE EXCEPTION 'อีเมลนี้มีบัญชีประเภทนี้อยู่แล้ว' USING ERRCODE = '23505';
  END IF;

  v_was_revision := (v_existing.application_revision_reason IS NOT NULL);

  UPDATE public.users
  SET full_name = v_clean_name,
      phone = v_clean_phone,
      phone_verified_at = CASE
        WHEN v_clean_phone IS DISTINCT FROM public.fn_normalize_thai_phone(COALESCE(v_existing.phone, '')) THEN NULL
        ELSE v_existing.phone_verified_at
      END,
      email = v_next_email,
      email_verified_at = CASE
        WHEN COALESCE(v_next_email, '') IS DISTINCT FROM lower(btrim(COALESCE(v_existing.email, ''))) THEN
          CASE WHEN v_next_email IS NOT NULL AND v_next_email = v_jwt_email THEN now() ELSE NULL END
        ELSE v_existing.email_verified_at
      END,
      role = v_target_role,
      status = CASE WHEN role = v_target_role AND status = 'active'::public.user_status THEN 'active'::public.user_status ELSE 'pending'::public.user_status END,
      application_revision_reason = NULL,
      application_revision_requested_at = NULL,
      updated_at = now()
  WHERE id = v_existing.id;

  IF v_target_role = 'rider'::public.user_role THEN
    INSERT INTO public.rider_profiles (user_id, national_id, vehicle_type, vehicle_plate, bank_name, bank_account, is_online, is_verified, zone, rating_avg, rating_count, completed_jobs, total_earned)
    VALUES (v_existing.id, '0000000000000', 'รถจักรยานยนต์', 'รอระบุทะเบียน', 'รอระบุธนาคาร', 'รอระบุเลขบัญชี', false, false, 'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)', 0, 0, 0, 0)
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.rider_wallet_accounts (rider_id, balance)
    VALUES (v_existing.id, 0.00)
    ON CONFLICT (rider_id) DO NOTHING;
  ELSIF v_target_role = 'merchant'::public.user_role THEN
    INSERT INTO public.merchant_profiles (user_id, shop_name, shop_slug, phone, address_text, lat, lng, is_open, is_verified, zone_id, rating_avg, rating_count)
    VALUES (v_existing.id, v_clean_name, 'shop-' || v_existing.id || '-' || floor(random() * 8999 + 1000)::text, v_clean_phone, 'รอระบุที่อยู่ร้าน', 16.9688, 103.2185, false, false, NULL, 0, 0)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  PERFORM public.fn_notify_active_admins(
    'users.verify',
    'approval'::public.notif_type,
    CASE
      WHEN v_target_role = 'merchant'::public.user_role AND v_was_revision THEN '📝 ร้านค้าส่งเอกสารแก้ไขใหม่รออนุมัติ'
      WHEN v_target_role = 'merchant'::public.user_role THEN '🏪 มีร้านค้าใหม่สมัครรออนุมัติ'
      WHEN v_was_revision THEN '📝 ไรเดอร์ส่งเอกสารแก้ไขใหม่รออนุมัติ'
      ELSE '🛵 มีไรเดอร์ใหม่สมัครรออนุมัติ'
    END,
    v_clean_name || ' (' || v_clean_phone || ') ส่งใบสมัครเรียบร้อย กรุณาตรวจสอบเอกสารและอนุมัติ',
    NULL,
    jsonb_build_object(
      'event', CASE WHEN v_target_role = 'merchant'::public.user_role THEN 'admin_merchant_application' ELSE 'admin_rider_application' END,
      'applicant_user_id', v_existing.id,
      'applicant_role', v_target_role::text,
      'action_url', CASE WHEN v_target_role = 'merchant'::public.user_role THEN '/(admin)/verify?tab=merchants' ELSE '/(admin)/verify?tab=riders' END
    )
  );

  RETURN v_existing.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_register_profile(
  p_phone character varying,
  p_full_name character varying,
  p_role user_role,
  p_email character varying DEFAULT NULL::character varying
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id bigint;
  v_status public.user_status;
  v_clean_phone text := public.fn_normalize_thai_phone(COALESCE(p_phone, ''));
  v_clean_name text := btrim(COALESCE(p_full_name, ''));
  v_clean_email text := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
  v_jwt_email text := NULLIF(lower(btrim(COALESCE(auth.jwt() ->> 'email', ''))), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ไม่พบการเข้าสู่ระบบ' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_user_id FROM public.users WHERE auth_uid = auth.uid() LIMIT 1;
  IF FOUND THEN
    RETURN v_user_id;
  END IF;

  IF p_role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้สมัครเป็นผู้ดูแลระบบ' USING ERRCODE = '42501';
  END IF;
  IF length(v_clean_name) < 2 OR length(v_clean_name) > 120 THEN
    RAISE EXCEPTION 'กรุณาระบุชื่อ-นามสกุลจริงให้ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 15 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.banned_phones bp
    WHERE bp.normalized_phone = v_clean_phone AND bp.is_banned = true
  ) THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ถูกระงับในระบบ' USING ERRCODE = '42501';
  END IF;

  -- Never store an unverified third-party email that does not match the caller's verified JWT email
  IF v_clean_email IS NOT NULL
     AND v_clean_email NOT LIKE '%@dumri.app'
     AND v_clean_email NOT LIKE '%@phone.dumri.%'
     AND v_clean_email IS DISTINCT FROM v_jwt_email THEN
    v_clean_email := v_jwt_email;
  END IF;

  v_status := CASE WHEN p_role = 'customer'::public.user_role THEN 'active'::public.user_status ELSE 'pending'::public.user_status END;

  INSERT INTO public.users (
    phone, email, email_verified_at, password_hash, full_name, role, status, auth_uid
  )
  VALUES (
    v_clean_phone,
    v_clean_email,
    CASE WHEN v_clean_email IS NOT NULL AND v_clean_email = v_jwt_email THEN now() ELSE NULL END,
    '',
    v_clean_name,
    p_role,
    v_status,
    auth.uid()
  )
  RETURNING id INTO v_user_id;

  IF p_role = 'customer'::public.user_role THEN
    INSERT INTO public.customer_profiles (user_id) VALUES (v_user_id)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN v_user_id;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 4. RT-DB-03 & RT-DB-05: Lock Dual-Vehicle Switch & No-Show Treasury Claims
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_switch_active_vehicle(p_target_vehicle text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_target text := lower(btrim(COALESCE(p_target_vehicle, '')));
  v_rp public.rider_profiles%ROWTYPE;
  v_active_orders int := 0;
  v_active_laundry int := 0;
  v_new_plate text;
  v_new_model text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีไรเดอร์' USING ERRCODE = '42501';
  END IF;
  IF v_target NOT IN ('motorcycle', 'car') THEN
    RAISE EXCEPTION 'ประเภทรถที่เลือกไม่ถูกต้อง (ต้องเป็น motorcycle หรือ car)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_rp FROM public.rider_profiles WHERE user_id = v_me FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ไรเดอร์' USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_rp.is_verified, false) = false
     OR lower(btrim(COALESCE(v_rp.vehicle_type, ''))) <> 'dual' THEN
    RAISE EXCEPTION 'บัญชีของคุณยังไม่ได้รับอนุมัติโหมดรถ 2 คัน (Dual) จากแอดมิน หากต้องการเพิ่มรถคันที่ 2 กรุณายื่นคำขอแก้ไขข้อมูลยานพาหนะในหน้าโปรไฟล์'
      USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)::int INTO v_active_orders
  FROM public.orders o
  WHERE o.rider_id = v_me
    AND COALESCE(o.delivery_mode, 'delivery') <> 'pickup'
    AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status);

  SELECT COUNT(*)::int INTO v_active_laundry
  FROM public.laundry_orders lo
  WHERE lo.status NOT IN ('completed', 'cancelled')
    AND (
      (lo.leg1_rider_id = v_me AND lo.leg1_status IN ('assigned', 'picked_up'))
      OR (lo.leg2_rider_id = v_me AND lo.leg2_status IN ('assigned', 'picked_up'))
    );

  IF (v_active_orders + v_active_laundry) > 0 THEN
    RAISE EXCEPTION 'ไม่สามารถสลับประเภทรถระหว่างมีงานค้างอยู่ (% งาน) กรุณาส่งงานปัจจุบันให้เสร็จสิ้นก่อนครับ',
      (v_active_orders + v_active_laundry) USING ERRCODE = '22023';
  END IF;

  v_new_plate := CASE
    WHEN v_target = 'car' THEN COALESCE(NULLIF(btrim(v_rp.car_plate), ''), v_rp.vehicle_plate)
    ELSE COALESCE(NULLIF(btrim(v_rp.motorcycle_plate), ''), v_rp.vehicle_plate)
  END;
  v_new_model := CASE
    WHEN v_target = 'car' THEN COALESCE(NULLIF(btrim(v_rp.car_model), ''), v_rp.vehicle_model)
    ELSE COALESCE(NULLIF(btrim(v_rp.motorcycle_model), ''), v_rp.vehicle_model)
  END;

  UPDATE public.rider_profiles
  SET active_vehicle_type = v_target,
      vehicle_plate = v_new_plate,
      vehicle_model = v_new_model
  WHERE user_id = v_me;

  RETURN jsonb_build_object(
    'ok', true,
    'vehicle_type', 'dual',
    'active_vehicle_type', v_target,
    'vehicle_plate', v_new_plate,
    'vehicle_model', v_new_model
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_complete_no_show_return(
  p_order_id bigint,
  p_return_photo_url text,
  p_rider_lat double precision,
  p_rider_lng double precision,
  p_call_count integer DEFAULT 3,
  p_waited_seconds integer DEFAULT 600
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_verified boolean := false;
  v_user_status public.user_status;
  v_rider_name text := 'Rider';
  v_o public.orders%ROWTYPE;
  v_cust_phone text;
  v_norm_ban_phone text;
  v_disp_ban_phone text;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_dist_km numeric;
  v_photo text := btrim(COALESCE(p_return_photo_url, ''));
  v_rel_photo text := '';
  v_rider_fee numeric(12,2) := 0;
  v_rider_food numeric(12,2) := 0;
  v_merchant_comp numeric(12,2) := 0;
  v_collected numeric(12,2) := 0;
  v_total_payout numeric(12,2) := 0;
  v_net_impact numeric(12,2) := 0;
  v_claim_id bigint;
  v_claim_code text;
  v_reason text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีไรเดอร์ที่ยืนยันตัวตนแล้ว' USING ERRCODE = '42501';
  END IF;
  SELECT u.status, COALESCE(NULLIF(btrim(u.full_name), ''), 'Rider #' || v_me::text), rp.is_verified
  INTO v_user_status, v_rider_name, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid();
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR COALESCE(v_verified, false) = false THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN RAISE EXCEPTION 'ไม่พบรหัสออเดอร์' USING ERRCODE = '22023'; END IF;
  IF COALESCE(p_call_count, 0) < 3 OR COALESCE(p_waited_seconds, 0) < 600 THEN
    RAISE EXCEPTION 'ต้องโทรหาลูกค้าอย่างน้อย 3 สายและรอ ณ จุดส่งครบ 10 นาที (600 วินาที)' USING ERRCODE = '22023';
  END IF;
  IF v_photo = '' OR position('..' in v_photo) > 0 OR NOT public.fn_is_trusted_media_url(v_photo) THEN
    RAISE EXCEPTION 'หลักฐานรูปคืนอาหารต้องอัปโหลดผ่านระบบถ่ายภาพของแอปเท่านั้น' USING ERRCODE = '22023';
  END IF;

  IF v_photo ~ '/storage/v1/object/(public|sign|authenticated)/delivery-proofs/' THEN
    v_rel_photo := regexp_replace(
      split_part(v_photo, '?', 1),
      '^.*/storage/v1/object/(public|sign|authenticated)/delivery-proofs/',
      ''
    );
  ELSIF v_photo !~* '^https?://' THEN
    v_rel_photo := ltrim(split_part(v_photo, '?', 1), '/');
  END IF;

  IF v_rel_photo = ''
     OR split_part(v_rel_photo, '/', 1) <> v_me::text
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects so
       WHERE so.bucket_id = 'delivery-proofs'
         AND so.name = v_rel_photo
         AND (storage.foldername(so.name))[1] = v_me::text
     ) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์รูปถ่ายหลักฐานคืนอาหารของไรเดอร์ในระบบจัดเก็บ กรุณาถ่ายรูปคืนร้านใหม่อีกครั้ง'
      USING ERRCODE = '22023';
  END IF;

  IF p_rider_lat IS NULL OR p_rider_lng IS NULL OR NOT (p_rider_lat BETWEEN -90 AND 90) OR NOT (p_rider_lng BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'พิกัด GPS ไม่ถูกต้อง กรุณาเปิด GPS จริงก่อนทำรายการ' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ' USING ERRCODE = '42501'; END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่สามารถทำรายการคืนสินค้าได้' USING ERRCODE = '22023';
  END IF;
  IF now() < COALESCE(v_o.picked_up_at, v_o.placed_at) + interval '10 minutes' THEN
    RAISE EXCEPTION 'ต้องรอครบ 10 นาทีจริงนับจากเวลารับอาหารก่อนจึงจะส่งคืนร้านและเบิกเคลมได้' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_claim_payouts WHERE order_id = v_o.id AND claim_type = 'no_show_return_shop') THEN
    RAISE EXCEPTION 'ออเดอร์นี้บันทึกการเคลมไปแล้ว' USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(v_o.pickup_lat, mp.lat), COALESCE(v_o.pickup_lng, mp.lng)
  INTO v_shop_lat, v_shop_lng
  FROM public.merchant_profiles mp WHERE mp.user_id = v_o.merchant_id;
  IF v_shop_lat IS NULL OR v_shop_lng IS NULL THEN
    v_shop_lat := v_o.pickup_lat;
    v_shop_lng := v_o.pickup_lng;
  END IF;

  -- Rule #26 Dual-GPS Anti-Collusion Gate:
  -- 1) Rider must have recorded at least one real GPS checkpoint near customer drop-off (<= 400m)
  IF v_o.drop_lat IS NOT NULL AND v_o.drop_lng IS NOT NULL
     AND (v_shop_lat IS NULL OR v_shop_lng IS NULL OR public.fn_distance_km(v_shop_lat, v_shop_lng, v_o.drop_lat, v_o.drop_lng) > 0.35) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.rider_locations rl
      WHERE rl.rider_id = v_me
        AND (rl.order_id = v_o.id OR rl.order_id IS NULL)
        AND rl.recorded_at >= COALESCE(v_o.picked_up_at, v_o.accepted_at, v_o.placed_at) - interval '2 minutes'
        AND public.fn_distance_km(v_o.drop_lat, v_o.drop_lng, rl.lat::numeric, rl.lng::numeric) <= 0.40
    ) THEN
      RAISE EXCEPTION 'ไม่พบประวัติพิกัด GPS ว่าไรเดอร์เดินทางไปถึงจุดส่งลูกค้าจริง (รัศมี 400 เมตร) ตามกฎข้อ 26 ไม่สามารถเบิกเคลมคืนร้านได้'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 2) Rider must currently be back at the merchant shop (<= 250m)
  IF v_shop_lat IS NOT NULL AND v_shop_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_shop_lat, v_shop_lng, p_rider_lat::numeric, p_rider_lng::numeric);
    IF v_dist_km > 0.25 THEN
      RAISE EXCEPTION 'พิกัด GPS ของคุณยังไม่ถึงร้านค้า (ห่าง % กม. • ต้องอยู่ภายใน 250 เมตร)', round(v_dist_km, 2) USING ERRCODE = '22023';
    END IF;
  END IF;

  v_rider_fee := GREATEST(0, COALESCE(v_o.rider_payout, v_o.delivery_fee, 0))::numeric(12,2);

  IF v_o.payment_method = 'cash'::public.payment_method AND COALESCE(v_o.service_type, 'food') = 'food' THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  ELSIF v_o.payment_method = 'cash'::public.payment_method THEN
    v_rider_food := LEAST(500, GREATEST(0, COALESCE(v_o.subtotal, 0)))::numeric(12,2);
    v_merchant_comp := 0;
    v_collected := 0;
  ELSIF v_o.payment_status = 'paid'::public.payment_status THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := GREATEST(0, COALESCE(v_o.total_amount, 0))::numeric(12,2);
  ELSE
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  END IF;

  v_total_payout := ROUND(v_rider_fee + v_rider_food + v_merchant_comp, 2);
  v_net_impact := ROUND(v_collected - v_total_payout, 2);
  v_claim_code := 'CLM-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
  v_reason := format('ลูกค้าไม่รับสายครบ %s สาย และรอครบ %s นาที (GPS ถึงจุดส่ง + GPS ถึงร้าน + รูปถ่ายยืนยันแล้ว • เลขเคลม %s)', p_call_count, GREATEST(10, floor(p_waited_seconds / 60.0)::int), v_claim_code);

  INSERT INTO public.platform_claim_payouts (
    claim_code, claim_date, order_id, order_no, claim_type, fault_party,
    payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
    merchant_id, merchant_food_payout_comp, customer_refund_amount, evidence_photo_url, reason, status, created_by
  ) VALUES (
    v_claim_code, (now() AT TIME ZONE 'Asia/Bangkok')::date, v_o.id, v_o.order_no, 'no_show_return_shop', 'customer',
    v_collected, v_me, v_rider_fee, v_rider_food,
    v_o.merchant_id, v_merchant_comp, 0, v_photo, v_reason, 'credited', v_me
  ) RETURNING id INTO v_claim_id;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      return_shop_photo_url = v_photo,
      cancelled_by = v_me,
      cancelled_at = now(),
      gp_excluded = true,
      gp_exclusion_reason = 'Customer no-show return to shop',
      cancel_reason = v_reason
  WHERE id = v_o.id;

  SELECT COALESCE(NULLIF(btrim(v_o.contact_phone), ''), u.phone)
  INTO v_cust_phone
  FROM public.users u
  WHERE u.id = v_o.customer_id;

  v_norm_ban_phone := public.fn_normalize_thai_phone(COALESCE(v_cust_phone, v_o.contact_phone, ''));
  IF v_norm_ban_phone <> '' AND length(v_norm_ban_phone) >= 9 THEN
    v_disp_ban_phone := COALESCE(NULLIF(btrim(v_cust_phone), ''), v_norm_ban_phone);
    INSERT INTO public.banned_phones (
      normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
      last_order_no, last_reason, banned_at, banned_by_name, updated_at
    ) VALUES (
      v_norm_ban_phone, v_disp_ban_phone, true, true, 1,
      COALESCE(v_o.order_no, '#' || v_o.id::text), v_reason, now(), v_rider_name, now()
    )
    ON CONFLICT (normalized_phone) DO UPDATE
    SET is_banned = true,
        cash_restricted = true,
        ban_count = COALESCE(public.banned_phones.ban_count, 0) + 1,
        last_order_no = EXCLUDED.last_order_no,
        last_reason = EXCLUDED.last_reason,
        banned_at = now(),
        banned_by_name = EXCLUDED.banned_by_name,
        updated_at = now();
  END IF;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (order_id, account_code, entry_type, amount, description, created_by)
    VALUES (v_o.id, 'platform_wallet', 'claim_payout', ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลมลูกค้าไม่รับของ (%s) ออเดอร์ #%s — ค่ารอบไรเดอร์ ฿%s / คืนทุนไรเดอร์ ฿%s / ค่าอาหารร้าน ฿%s', v_claim_code, COALESCE(v_o.order_no, v_o.id::text), v_rider_fee, v_rider_food, v_merchant_comp), v_me);
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 THEN
    PERFORM public.fn_notify(v_me, 'payment'::public.notif_type, '💰 ได้รับเงินเคลม/ค่ารอบเข้ากระเป๋าแล้ว',
      format('ออเดอร์ #%s (%s): ค่ารอบ ฿%s + คืนทุนค่าอาหาร ฿%s รวม ฿%s เข้ากระเป๋าเงินแล้ว (ถอนได้พรุ่งนี้หลัง 00:00 น.)', COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_rider_fee, v_rider_food, ROUND(v_rider_fee + v_rider_food, 2)),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'rider'));
  END IF;

  IF v_merchant_comp > 0 AND v_o.merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(v_o.merchant_id, 'payment'::public.notif_type, '💰 ชดเชยค่าอาหารเข้ากระเป๋าร้านแล้ว',
      format('ออเดอร์ #%s (%s): ลูกค้าไม่รับของ ระบบโอนค่าอาหารชดเชย ฿%s เข้ากระเป๋าร้านค้าเรียบร้อยแล้ว', COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_merchant_comp),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'merchant'));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', v_claim_id,
    'claim_code', v_claim_code,
    'order_id', v_o.id,
    'phone_banned', (v_norm_ban_phone <> ''),
    'rider_delivery_fee_comp', v_rider_fee,
    'rider_food_reimbursement', v_rider_food,
    'merchant_food_payout_comp', v_merchant_comp,
    'payment_collected_by_platform', v_collected,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 5. RT-CLIENT-01: Partner Profile Change Request KYC Ownership & Cleanup Guard
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_partner_submit_profile_change_request(
  p_partner_role text,
  p_current_data jsonb,
  p_requested_data jsonb,
  p_changed_fields text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_my_role public.user_role := public.fn_my_role();
  v_role text := lower(btrim(COALESCE(p_partner_role, '')));
  v_display_name text := '';
  v_zone_id integer := NULL;
  v_zone_name text := NULL;
  v_req_phone text;
  v_photo_key text;
  v_photo_val text;
  v_code text;
  v_row public.partner_profile_change_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนส่งคำขอแก้ไขข้อมูล' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('merchant', 'rider') OR v_my_role::text IS DISTINCT FROM v_role THEN
    RAISE EXCEPTION 'บัญชีของคุณไม่ตรงกับประเภทพาร์ทเนอร์ที่ส่งคำขอ' USING ERRCODE = '42501';
  END IF;
  IF p_requested_data IS NULL OR jsonb_typeof(p_requested_data) <> 'object' THEN
    RAISE EXCEPTION 'ข้อมูลที่ขอแก้ไขไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  -- Validate all attached document/photo paths belong to caller v_me and use trusted storage URLs
  FOREACH v_photo_key IN ARRAY ARRAY[
    'supporting_photo_url', 'driver_license_photo_url', 'motorcycle_license_photo_url',
    'car_license_photo_url', 'passbook_photo_url', 'vehicle_photo_url',
    'motorcycle_photo_url', 'car_photo_url', 'storefront_photo_url'
  ] LOOP
    v_photo_val := NULLIF(btrim(COALESCE(p_requested_data->>v_photo_key, '')), '');
    IF v_photo_val IS NOT NULL THEN
      IF NOT public.fn_is_trusted_media_url(v_photo_val) THEN
        RAISE EXCEPTION 'ไฟล์เอกสารแนบ (% ) ไม่อยู่ในระบบจัดเก็บที่อนุญาต', v_photo_key USING ERRCODE = '22023';
      END IF;
      IF v_photo_val !~* '^https?://' AND v_photo_val !~* '^data:image/' THEN
        IF split_part(ltrim(v_photo_val, '/'), '/', 1) <> v_me::text THEN
          RAISE EXCEPTION 'ไม่อนุญาตให้อ้างอิงไฟล์เอกสารของผู้ใช้งานรายอื่น' USING ERRCODE = '42501';
        END IF;
      ELSIF v_photo_val ~ '/storage/v1/object/(public|sign|authenticated)/(kyc-documents|menu-items)/' THEN
        IF regexp_replace(
             split_part(v_photo_val, '?', 1),
             '^.*/storage/v1/object/(public|sign|authenticated)/(kyc-documents|menu-items)/([^/]+)/.*$',
             '\3'
           ) <> v_me::text THEN
          RAISE EXCEPTION 'ไม่อนุญาตให้อ้างอิงไฟล์เอกสารของผู้ใช้งานรายอื่น' USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END LOOP;

  v_req_phone := public.fn_normalize_thai_phone(COALESCE(p_requested_data->>'phone', ''));
  IF length(v_req_phone) >= 9 THEN
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.normalized_phone = v_req_phone AND bp.is_banned = true
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรศัพท์ที่ระบุถูกระงับในระบบ ไม่สามารถใช้เปลี่ยนได้' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_role = 'merchant' THEN
    SELECT COALESCE(mp.shop_name, u.full_name, 'ร้านค้า #' || v_me::text), mp.zone_id
      INTO v_display_name, v_zone_id
    FROM public.users u
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = u.id
    WHERE u.id = v_me;
  ELSE
    SELECT COALESCE(u.full_name, 'ไรเดอร์ #' || v_me::text), rp.zone_id, rp.zone
      INTO v_display_name, v_zone_id, v_zone_name
    FROM public.users u
    LEFT JOIN public.rider_profiles rp ON rp.user_id = u.id
    WHERE u.id = v_me;
  END IF;

  SELECT * INTO v_row
  FROM public.partner_profile_change_requests
  WHERE partner_user_id = v_me AND partner_role = v_role AND status = 'pending'
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.partner_profile_change_requests
    SET display_name = v_display_name,
        zone_id = v_zone_id,
        zone_name = v_zone_name,
        current_data = COALESCE(p_current_data, '{}'::jsonb),
        requested_data = p_requested_data,
        changed_fields = COALESCE(p_changed_fields, '{}'::text[]),
        updated_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSE
    v_code := CASE WHEN v_role = 'merchant' THEN 'MCR-' ELSE 'RCR-' END
              || to_char(now(), 'YYMMDD') || '-' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');
    INSERT INTO public.partner_profile_change_requests (
      request_code, partner_user_id, partner_role, display_name, zone_id, zone_name,
      current_data, requested_data, changed_fields, status
    ) VALUES (
      v_code, v_me, v_role, v_display_name, v_zone_id, v_zone_name,
      COALESCE(p_current_data, '{}'::jsonb), p_requested_data, COALESCE(p_changed_fields, '{}'::text[]), 'pending'
    )
    RETURNING * INTO v_row;
  END IF;

  PERFORM public.fn_notify_active_admins(
    'users.verify',
    'approval'::public.notif_type,
    CASE WHEN v_role = 'merchant'
      THEN '🏪 คำขอแก้ไขข้อมูลสำคัญร้านค้า (' || v_display_name || ')'
      ELSE '🛵 คำขอแก้ไขข้อมูลสำคัญไรเดอร์ (' || v_display_name || ')'
    END,
    'รหัสคำขอ ' || v_row.request_code || ' รอแอดมินตรวจสอบและอนุมัติ',
    NULL,
    jsonb_build_object(
      'event', CASE WHEN v_role = 'merchant' THEN 'merchant_profile_edit_requested' ELSE 'rider_profile_edit_requested' END,
      'request_id', v_row.id,
      'request_code', v_row.request_code,
      'partner_user_id', v_me,
      'action_url', CASE WHEN v_role = 'merchant' THEN '/(admin)/verify?tab=merchant_edits' ELSE '/(admin)/verify?tab=rider_edits' END,
      'target_app_variant', 'admin'
    )
  );

  RETURN row_to_json(v_row)::jsonb;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_partner_change_request(
  p_request_id bigint,
  p_approve boolean,
  p_reject_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_admin_name text := 'Admin';
  v_req public.partner_profile_change_requests%ROWTYPE;
  v_rd jsonb;
  v_reason text := btrim(COALESCE(p_reject_reason, ''));
  v_new_phone text;
  v_new_name text;
  v_support_path text;
  v_next_vtype text;
  v_next_lat numeric;
  v_next_lng numeric;
  v_next_addr text;
BEGIN
  IF NOT public.fn_is_non_investor_admin() THEN
    RAISE EXCEPTION 'เฉพาะแอดมินเท่านั้นที่สามารถอนุมัติการแก้ไขข้อมูลสำคัญได้' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการพิจารณาคำขอไม่ครบถ้วน' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'Admin #' || v_me::text)
    INTO v_admin_name
  FROM public.users WHERE id = v_me;

  SELECT * INTO v_req
  FROM public.partner_profile_change_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบคำขอแก้ไขข้อมูลนี้' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'คำขอนี้ได้รับการพิจารณาไปแล้ว' USING ERRCODE = '22023';
  END IF;

  v_rd := COALESCE(v_req.requested_data, '{}'::jsonb);

  IF NOT p_approve THEN
    IF length(v_reason) < 3 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลที่ไม่อนุมัติอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
    END IF;

    UPDATE public.partner_profile_change_requests
    SET status = 'rejected',
        rejection_reason = v_reason,
        reviewed_by = v_me,
        reviewed_by_name = v_admin_name,
        reviewed_at = now(),
        updated_at = now()
    WHERE id = p_request_id;

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_req.partner_user_id,
      'approval'::public.notif_type,
      '❌ คำขอแก้ไขข้อมูลสำคัญไม่ผ่านการอนุมัติ',
      'รหัสคำขอ ' || v_req.request_code || ' ไม่อนุมัติเนื่องจาก: ' || v_reason,
      jsonb_build_object(
        'event', 'partner_profile_edit_rejected',
        'request_id', p_request_id,
        'request_code', v_req.request_code,
        'reason', v_reason,
        'target_app_variant', v_req.partner_role
      )
    );

    PERFORM public.fn_log('REJECT_PARTNER_EDIT', v_req.partner_role, v_req.partner_user_id, v_req.request_code || ': ' || left(v_reason, 200));
    RETURN jsonb_build_object('ok', true, 'id', p_request_id, 'status', 'rejected');
  END IF;

  IF v_req.partner_role = 'merchant' THEN
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'owner_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');
    v_next_addr := NULLIF(btrim(COALESCE(v_rd->>'address_text', '')), '');
    v_next_lat := CASE
      WHEN (v_rd ? 'lat') AND NULLIF(btrim(v_rd->>'lat'), '') IS NOT NULL AND (v_rd->>'lat')::numeric <> 0
      THEN (v_rd->>'lat')::numeric
      ELSE NULL
    END;
    v_next_lng := CASE
      WHEN (v_rd ? 'lng') AND NULLIF(btrim(v_rd->>'lng'), '') IS NOT NULL AND (v_rd->>'lng')::numeric <> 0
      THEN (v_rd->>'lng')::numeric
      ELSE NULL
    END;

    UPDATE public.merchant_profiles mp
    SET phone = COALESCE(v_new_phone, mp.phone),
        bank_name = COALESCE(NULLIF(btrim(v_rd->>'bank_name'), ''), mp.bank_name),
        bank_account = COALESCE(NULLIF(btrim(v_rd->>'bank_account'), ''), mp.bank_account),
        bank_account_name = COALESCE(NULLIF(btrim(v_rd->>'bank_account_name'), ''), mp.bank_account_name),
        address_text = COALESCE(v_next_addr, mp.address_text),
        lat = COALESCE(v_next_lat, mp.lat),
        lng = COALESCE(v_next_lng, mp.lng),
        storefront_image_url = CASE
          WHEN NULLIF(btrim(v_rd->>'storefront_photo_url'), '') IS NOT NULL
               AND public.fn_is_trusted_media_url(v_rd->>'storefront_photo_url')
          THEN btrim(v_rd->>'storefront_photo_url')
          ELSE mp.storefront_image_url
        END
    WHERE mp.user_id = v_req.partner_user_id;

    IF v_next_lat IS NOT NULL AND v_next_lng IS NOT NULL THEN
      UPDATE public.laundromat_spots ls
      SET lat = v_next_lat,
          lng = v_next_lng,
          address_text = COALESCE(v_next_addr, ls.address_text),
          updated_at = now()
      WHERE ls.owner_merchant_id = v_req.partner_user_id
        AND ls.management_mode = 'owner_managed';
    END IF;
  ELSE
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'full_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');
    v_next_vtype := lower(btrim(COALESCE(NULLIF(btrim(v_rd->>'vehicle_type'), ''), '')));

    UPDATE public.rider_profiles rp
    SET license_no = COALESCE(NULLIF(btrim(v_rd->>'license_no'), ''), rp.license_no),
        vehicle_plate = COALESCE(NULLIF(btrim(v_rd->>'vehicle_plate'), ''), rp.vehicle_plate),
        vehicle_type = COALESCE(NULLIF(v_next_vtype, ''), rp.vehicle_type),
        vehicle_model = COALESCE(NULLIF(btrim(v_rd->>'vehicle_model'), ''), rp.vehicle_model),
        motorcycle_plate = COALESCE(NULLIF(btrim(v_rd->>'motorcycle_plate'), ''), rp.motorcycle_plate),
        motorcycle_model = COALESCE(NULLIF(btrim(v_rd->>'motorcycle_model'), ''), rp.motorcycle_model),
        motorcycle_license_no = COALESCE(NULLIF(btrim(v_rd->>'motorcycle_license_no'), ''), rp.motorcycle_license_no),
        motorcycle_photo_url = CASE
          WHEN NULLIF(btrim(v_rd->>'motorcycle_photo_url'), '') IS NOT NULL
               AND public.fn_is_trusted_media_url(v_rd->>'motorcycle_photo_url')
          THEN btrim(v_rd->>'motorcycle_photo_url')
          ELSE rp.motorcycle_photo_url
        END,
        car_plate = COALESCE(NULLIF(btrim(v_rd->>'car_plate'), ''), rp.car_plate),
        car_model = COALESCE(NULLIF(btrim(v_rd->>'car_model'), ''), rp.car_model),
        car_license_no = COALESCE(NULLIF(btrim(v_rd->>'car_license_no'), ''), rp.car_license_no),
        car_photo_url = CASE
          WHEN NULLIF(btrim(v_rd->>'car_photo_url'), '') IS NOT NULL
               AND public.fn_is_trusted_media_url(v_rd->>'car_photo_url')
          THEN btrim(v_rd->>'car_photo_url')
          ELSE rp.car_photo_url
        END,
        active_vehicle_type = CASE
          WHEN COALESCE(NULLIF(v_next_vtype, ''), lower(btrim(COALESCE(rp.vehicle_type, '')))) = 'dual'
          THEN COALESCE(NULLIF(btrim(v_rd->>'active_vehicle_type'), ''), rp.active_vehicle_type, 'motorcycle')
          WHEN COALESCE(NULLIF(v_next_vtype, ''), lower(btrim(COALESCE(rp.vehicle_type, '')))) IN ('car', 'รถยนต์')
          THEN 'car'
          ELSE 'motorcycle'
        END,
        bank_name = COALESCE(NULLIF(btrim(v_rd->>'bank_name'), ''), rp.bank_name),
        bank_account = COALESCE(NULLIF(btrim(v_rd->>'bank_account'), ''), rp.bank_account),
        bank_account_name = COALESCE(NULLIF(btrim(v_rd->>'bank_account_name'), ''), rp.bank_account_name),
        vehicle_photo_url = CASE
          WHEN NULLIF(btrim(v_rd->>'vehicle_photo_url'), '') IS NOT NULL
               AND public.fn_is_trusted_media_url(v_rd->>'vehicle_photo_url')
          THEN btrim(v_rd->>'vehicle_photo_url')
          ELSE rp.vehicle_photo_url
        END
    WHERE rp.user_id = v_req.partner_user_id;
  END IF;

  UPDATE public.users u
  SET full_name = COALESCE(v_new_name, u.full_name),
      phone = CASE
        WHEN v_new_phone IS NOT NULL AND length(v_new_phone) >= 9
             AND NOT EXISTS (
               SELECT 1 FROM public.users u2
               WHERE u2.id <> u.id AND u2.role = u.role AND u2.phone = v_new_phone
             )
        THEN v_new_phone
        ELSE u.phone
      END,
      updated_at = now()
  WHERE u.id = v_req.partner_user_id;

  -- Strictly enqueue ONLY paths belonging to v_req.partner_user_id (prevents Rule 16A victim KYC deletion!)
  FOR v_support_path IN
    SELECT DISTINCT ltrim(val, '/')
    FROM unnest(ARRAY[
      NULLIF(btrim(COALESCE(v_rd->>'supporting_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'driver_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'motorcycle_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'car_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'passbook_photo_url', '')), '')
    ]) AS val
    WHERE val IS NOT NULL
      AND val !~* '^https?://'
      AND val !~* '^file://'
      AND position('..' in val) = 0
      AND split_part(ltrim(val, '/'), '/', 1) = v_req.partner_user_id::text
  LOOP
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('kyc-documents', v_support_path, 'rule_16a_partner_edit_approved')
    ON CONFLICT DO NOTHING;
  END LOOP;

  UPDATE public.partner_profile_change_requests
  SET status = 'approved',
      reviewed_by = v_me,
      reviewed_by_name = v_admin_name,
      reviewed_at = now(),
      updated_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_req.partner_user_id,
    'approval'::public.notif_type,
    '✅ อนุมัติการแก้ไขข้อมูลสำคัญเรียบร้อยแล้ว',
    'รหัสคำขอ ' || v_req.request_code || ' ได้รับการอนุมัติจากแอดมินแล้ว ข้อมูลใหม่มีผลใช้งานทันที',
    jsonb_build_object(
      'event', 'partner_profile_edit_approved',
      'request_id', p_request_id,
      'request_code', v_req.request_code,
      'target_app_variant', v_req.partner_role
    )
  );

  PERFORM public.fn_log('APPROVE_PARTNER_EDIT', v_req.partner_role, v_req.partner_user_id, v_req.request_code);
  RETURN jsonb_build_object('ok', true, 'id', p_request_id, 'status', 'approved');
END;
$function$;

-- -----------------------------------------------------------------------------
-- 6. RT-DB-04, RT-DB-06 & RT-EF-07: Scoped Order/SOS/Usage RPCs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', COALESCE(NULLIF(btrim(m.phone), ''), mu.phone),
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'rider_model', rp.vehicle_model,
      'rider_avatar_url', ru.avatar_url,
      'rider_rating_avg', COALESCE(rp.rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'is_approaching', (o.approaching_at IS NOT NULL),
      'approaching_at', o.approaching_at,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'review_rating', (
        SELECT COALESCE(MAX(rv.rating) FILTER (WHERE rv.target_type = 'merchant'), MAX(rv.rating))
        FROM public.reviews rv WHERE rv.order_id = o.id
      ),
      'has_pending_payment', EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.status = 'pending'),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
      'items', COALESCE(
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', oi.item_name, 'quantity', oi.quantity, 'line_total', oi.line_total, 'note', oi.note,
            'options', COALESCE((SELECT jsonb_agg(oo.option_name) FROM public.order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
          ))
          FROM public.order_items oi WHERE oi.order_id = o.id
        ),
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', COALESCE(NULLIF(btrim(si->>'name'), ''), NULLIF(btrim(si->>'item_name'), ''), 'สินค้าฝากซื้อ'),
            'quantity', GREATEST(1, COALESCE(NULLIF(si->>'quantity', '')::numeric, NULLIF(si->>'qty', '')::numeric, 1))::int,
            'line_total', 0,
            'note', NULLIF(btrim(COALESCE(si->>'note', '')), ''),
            'options', '[]'::jsonb
          ))
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.shopping_items) = 'array' THEN o.shopping_items ELSE '[]'::jsonb END) si
        ),
        '[]'::jsonb
      )
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_can_admin_read_orders()
    );
$function$;

CREATE OR REPLACE FUNCTION public.fn_sos_get_incident_detail(p_incident_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_sos record;
  v_resp_name text := NULL;
  v_resp_phone text := NULL;
  v_is_volunteer boolean := FALSE;
  v_tracks jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.community_providers cp
    WHERE cp.user_id = v_uid AND cp.verification_status = 'approved' AND cp.provider_kind IN ('rescue_volunteer', 'both')
  ) INTO v_is_volunteer;

  IF v_sos.reporter_user_id <> v_uid
     AND v_sos.responder_user_id IS DISTINCT FROM v_uid
     AND NOT (public.fn_is_admin() OR public.fn_has_admin_permission('complaints.manage'))
     AND NOT (v_is_volunteer AND v_sos.status IN ('open', 'accepted', 'arrived') AND v_sos.incident_kind = 'accident') THEN
    RAISE EXCEPTION 'คุณไม่มีสิทธิ์เข้าถึงเคส SOS นี้' USING ERRCODE = '42501';
  END IF;

  IF v_sos.responder_user_id IS NOT NULL THEN
    SELECT COALESCE(cp.display_name, u.full_name), COALESCE(cp.phone, u.phone)
      INTO v_resp_name, v_resp_phone
    FROM public.users u LEFT JOIN public.community_providers cp ON cp.user_id = u.id
    WHERE u.id = v_sos.responder_user_id;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'user_id', t.user_id, 'lat', t.lat, 'lng', t.lng,
    'accuracy_meters', t.accuracy_meters, 'recorded_at', t.recorded_at
  ) ORDER BY t.recorded_at DESC), '[]'::jsonb)
  INTO v_tracks
  FROM (SELECT * FROM public.sos_location_tracks WHERE incident_id = v_sos.id ORDER BY recorded_at DESC LIMIT 80) t;

  RETURN jsonb_build_object(
    'incident', to_jsonb(v_sos) - 'location_geog',
    'responder_name', v_resp_name,
    'responder_phone', v_resp_phone,
    'tracks', v_tracks
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_sos_responder_action(p_incident_id bigint, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_sos record;
  v_is_volunteer boolean := FALSE;
  v_is_sos_admin boolean := FALSE;
  v_resp_sec integer;
  v_resp_name text;
  v_title text;
  v_body text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.community_providers cp
    WHERE cp.user_id = v_uid AND cp.verification_status = 'approved' AND cp.provider_kind IN ('rescue_volunteer', 'both')
  ) INTO v_is_volunteer;

  v_is_sos_admin := public.fn_is_admin() OR public.fn_has_admin_permission('complaints.manage');
  IF NOT v_is_volunteer AND NOT v_is_sos_admin THEN
    RAISE EXCEPTION 'เฉพาะอาสาสมัครกู้ชีพที่ผ่านการอนุมัติหรือแอดมินฝ่ายร้องเรียนเท่านั้นที่ตอบรับเคส SOS ได้';
  END IF;

  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;
  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'เจ้าหน้าที่กู้ชีพ') INTO v_resp_name FROM public.users WHERE id = v_uid;

  IF p_action = 'accept' THEN
    IF v_sos.status <> 'open' THEN RAISE EXCEPTION 'เคสนี้ถูกรับงานหรือปิดไปแล้ว'; END IF;
    IF v_sos.reporter_user_id = v_uid AND NOT v_is_sos_admin THEN
      RAISE EXCEPTION 'ไม่สามารถกดรับเคส SOS ที่ตนเองเป็นผู้แจ้งเหตุได้' USING ERRCODE = '42501';
    END IF;
    UPDATE public.sos_incidents SET status = 'accepted', responder_user_id = v_uid, accepted_at = NOW() WHERE id = v_sos.id;
    v_title := '🚑 รับเคส SOS แล้ว (' || v_sos.incident_code || ')';
    v_body := v_resp_name || ' รับเรื่องและกำลังเดินทางเข้าช่วยเหลือคุณแล้ว';
  ELSIF p_action = 'arrive' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    v_resp_sec := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int);
    UPDATE public.sos_incidents SET status = 'arrived', arrived_at = NOW(), response_seconds = v_resp_sec WHERE id = v_sos.id;
    v_title := '📍 ผู้ช่วยเหลือถึงจุดเกิดเหตุแล้ว (' || v_sos.incident_code || ')';
    v_body := v_resp_name || ' เดินทางถึงจุดเกิดเหตุแล้ว';
  ELSIF p_action = 'resolve' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents SET status = 'resolved', resolved_at = NOW(), response_seconds = COALESCE(response_seconds, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int)) WHERE id = v_sos.id;
    v_title := '✅ ปิดเคส SOS เรียบร้อย (' || v_sos.incident_code || ')';
    v_body := 'ดำเนินการช่วยเหลือเสร็จสิ้นแล้ว';
  ELSIF p_action = 'false_alarm' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents SET status = 'false_alarm', resolved_at = NOW(), legal_hold = TRUE WHERE id = v_sos.id;
    v_title := '⚠️ เคส SOS ถูกบันทึกเป็นเหตุไม่พบเหตุ/แจ้งเท็จ (' || v_sos.incident_code || ')';
    v_body := 'เจ้าหน้าที่ตรวจสอบแล้วไม่พบเหตุการณ์ตามที่แจ้ง';
  ELSE
    RAISE EXCEPTION 'คำสั่งไม่ถูกต้อง';
  END IF;

  IF v_sos.reporter_user_id IS NOT NULL AND v_sos.reporter_user_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_sos.reporter_user_id,
      'system'::public.notif_type,
      v_title,
      v_body,
      jsonb_build_object('event', 'sos_status_update', 'incident_id', v_sos.id, 'incident_code', v_sos.incident_code, 'action', p_action, 'target_app_variant', 'customer')
    );
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'action', p_action);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_get_app_usage_report(
  p_period text DEFAULT 'monthly'::text,
  p_year integer DEFAULT NULL::integer,
  p_month integer DEFAULT NULL::integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me             bigint := public.fn_my_user_id();
  v_mode           text := lower(btrim(COALESCE(p_period, 'monthly')));
  v_today          date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  v_year           integer := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer);
  v_month          integer := GREATEST(1, LEAST(12, COALESCE(p_month, EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer)));
  v_start_date     date;
  v_end_date       date;
  v_scope_json     jsonb := NULL;
  v_scope_mode     text := 'all';
  v_zone_ids       integer[] := '{}'::integer[];
  v_prov_names     text[] := '{}'::text[];
  v_dist_names     text[] := '{}'::text[];
  v_use_scope      boolean := false;
  v_result         jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('usage.read');

  SELECT to_jsonb(ap)->'area_scope'
    INTO v_scope_json
  FROM public.admin_profiles ap
  WHERE ap.user_id = v_me
    AND ap.is_active = true
    AND ap.admin_level <> 'owner'
    AND COALESCE(ap.sub_role, '') <> 'super_admin'
  LIMIT 1;

  IF v_scope_json IS NOT NULL AND jsonb_typeof(v_scope_json) = 'object' THEN
    v_scope_mode := COALESCE(v_scope_json->>'mode', 'all');
    IF v_scope_mode <> 'all' THEN
      -- Fail closed: non-global scope ALWAYS filters (never falls back to nationwide if arrays are empty!)
      v_use_scope := true;

      SELECT COALESCE(array_agg((x)::integer), '{}'::integer[])
        INTO v_zone_ids
      FROM jsonb_array_elements_text(COALESCE(v_scope_json->'zone_ids', '[]'::jsonb)) AS x
      WHERE x ~ '^[0-9]+$';

      SELECT COALESCE(array_agg(btrim(x)), '{}'::text[])
        INTO v_prov_names
      FROM jsonb_array_elements_text(COALESCE(v_scope_json->'province_names', '[]'::jsonb)) AS x
      WHERE length(btrim(x)) > 0;

      SELECT COALESCE(array_agg(btrim(x)), '{}'::text[])
        INTO v_dist_names
      FROM jsonb_array_elements_text(COALESCE(v_scope_json->'district_names', '[]'::jsonb)) AS x
      WHERE length(btrim(x)) > 0;
    END IF;
  END IF;

  IF v_mode NOT IN ('daily', 'monthly', 'yearly') THEN v_mode := 'monthly'; END IF;

  IF v_mode = 'daily' THEN
    IF v_year = EXTRACT(YEAR FROM v_today)::integer AND v_month = EXTRACT(MONTH FROM v_today)::integer THEN
      v_end_date := v_today; v_start_date := v_today - 29;
    ELSE
      v_end_date := (make_date(v_year, v_month, 1) + interval '1 month - 1 day')::date;
      v_start_date := v_end_date - 29;
    END IF;
  ELSIF v_mode = 'yearly' THEN
    v_start_date := make_date(v_year, 1, 1); v_end_date := make_date(v_year, 12, 31);
  ELSE
    v_start_date := make_date(v_year, v_month, 1);
    v_end_date := (v_start_date + interval '1 month - 1 day')::date;
  END IF;

  WITH eligible_users AS MATERIALIZED (
    SELECT
      u.id,
      u.role,
      (u.created_at AT TIME ZONE 'Asia/Bangkok')::date AS created_date
    FROM public.users u
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = u.id AND u.role = 'merchant'::public.user_role
    LEFT JOIN public.rider_profiles rp ON rp.user_id = u.id AND u.role = 'rider'::public.user_role
    WHERE u.status = 'active'::public.user_status
      AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        u.role = 'customer'::public.user_role
        OR (u.role = 'rider'::public.user_role AND COALESCE(rp.is_verified, false) = true)
        OR (u.role = 'merchant'::public.user_role AND COALESCE(mp.is_verified, false) = true)
      )
      AND (
        NOT v_use_scope
        OR (
          u.role = 'merchant'::public.user_role AND (
            (cardinality(v_zone_ids) > 0 AND mp.zone_id = ANY(v_zone_ids))
            OR EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(mp.address_text, '') ILIKE '%' || dn || '%')
            OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(mp.address_text, '') ILIKE '%' || pn || '%'))
          )
        )
        OR (
          u.role = 'rider'::public.user_role AND (
            (cardinality(v_zone_ids) > 0 AND rp.zone_id = ANY(v_zone_ids))
            OR EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(rp.zone, '') ILIKE '%' || dn || '%')
            OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(rp.zone, '') ILIKE '%' || pn || '%'))
          )
        )
        OR (
          u.role = 'customer'::public.user_role AND (
            EXISTS (
              SELECT 1 FROM public.addresses ad
              WHERE ad.user_id = u.id
                AND (
                  EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(ad.address_text, '') ILIKE '%' || dn || '%')
                  OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(ad.address_text, '') ILIKE '%' || pn || '%'))
                )
            )
            OR EXISTS (
              SELECT 1 FROM public.orders ord
              WHERE ord.customer_id = u.id
                AND (
                  EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE (COALESCE(ord.drop_address, '') || ' ' || COALESCE(ord.pickup_address, '')) ILIKE '%' || dn || '%')
                  OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE (COALESCE(ord.drop_address, '') || ' ' || COALESCE(ord.pickup_address, '')) ILIKE '%' || pn || '%'))
                )
            )
          )
        )
      )
  ),
  raw_activity AS (
    SELECT a.usage_date, a.app_type, a.user_id, GREATEST(COALESCE(a.open_count, 1), 1)::integer AS ping_cnt, 0::integer AS ord_cnt
    FROM public.app_usage_daily_active a
    JOIN eligible_users eu ON eu.id = a.user_id AND eu.role::text = a.app_type
    WHERE a.usage_date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date, 'customer', o.customer_id, 0, 1
    FROM public.orders o
    JOIN eligible_users eu ON eu.id = o.customer_id AND eu.role = 'customer'::public.user_role
    WHERE o.status <> 'pending_payment'::public.order_status
      AND (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date, 'merchant', o.merchant_id, 0, 1
    FROM public.orders o
    JOIN eligible_users eu ON eu.id = o.merchant_id AND eu.role = 'merchant'::public.user_role
    WHERE o.merchant_id IS NOT NULL
      AND o.status <> 'pending_payment'::public.order_status
      AND (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (COALESCE(o.delivered_at, o.picked_up_at, o.accepted_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date, 'rider', o.rider_id, 0, 1
    FROM public.orders o
    JOIN eligible_users eu ON eu.id = o.rider_id AND eu.role = 'rider'::public.user_role
    WHERE o.rider_id IS NOT NULL
      AND o.status <> 'pending_payment'::public.order_status
      AND (COALESCE(o.delivered_at, o.picked_up_at, o.accepted_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date, 'customer', lo.customer_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.customer_id AND eu.role = 'customer'::public.user_role
    WHERE (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date, 'merchant', lo.merchant_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.merchant_id AND eu.role = 'merchant'::public.user_role
    WHERE lo.merchant_id IS NOT NULL
      AND (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date, 'rider', lo.leg1_rider_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.leg1_rider_id AND eu.role = 'rider'::public.user_role
    WHERE lo.leg1_rider_id IS NOT NULL
      AND (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (COALESCE(lo.completed_at, lo.updated_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date, 'rider', lo.leg2_rider_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.leg2_rider_id AND eu.role = 'rider'::public.user_role
    WHERE lo.leg2_rider_id IS NOT NULL
      AND (COALESCE(lo.completed_at, lo.updated_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)
  ),
  usage_events AS MATERIALIZED (
    SELECT
      usage_date,
      app_type,
      user_id,
      GREATEST(COALESCE(SUM(ping_cnt), 0), COALESCE(SUM(ord_cnt), 0), 1)::integer AS open_count
    FROM raw_activity
    GROUP BY usage_date, app_type, user_id
  ),
  tot_reg AS (
    SELECT jsonb_build_object(
      'total', COUNT(*),
      'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
      'rider', COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
      'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
    ) AS val FROM eligible_users
  ),
  per_act AS (
    SELECT jsonb_build_object(
      'total', COUNT(DISTINCT (app_type, user_id)),
      'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
      'rider', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
      'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
    ) AS val FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date
  ),
  per_new AS (
    SELECT jsonb_build_object(
      'total', COUNT(*),
      'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
      'rider', COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
      'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
    ) AS val FROM eligible_users WHERE created_date BETWEEN v_start_date AND v_end_date
  ),
  per_opens AS (
    SELECT jsonb_build_object(
      'total', COALESCE(SUM(open_count), 0),
      'customer', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'customer'), 0),
      'rider', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'rider'), 0),
      'merchant', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'merchant'), 0)
    ) AS val FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date
  ),
  td_dau AS (
    SELECT jsonb_build_object(
      'total', COUNT(DISTINCT (app_type, user_id)),
      'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
      'rider', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
      'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
    ) AS val FROM usage_events WHERE usage_date = v_today
  ),
  onl_now AS (
    SELECT jsonb_build_object(
      'riders_online', (
        SELECT COUNT(*)
        FROM public.rider_profiles rp
        JOIN eligible_users eu ON eu.id = rp.user_id AND eu.role = 'rider'::public.user_role
        WHERE rp.is_online = true
      ),
      'open_merchants', (
        SELECT COUNT(*)
        FROM public.merchant_profiles mp
        JOIN eligible_users eu ON eu.id = mp.user_id AND eu.role = 'merchant'::public.user_role
        WHERE public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) = true
      )
    ) AS val
  ),
  pend_unv AS (
    SELECT jsonb_build_object(
      'total', COUNT(*),
      'rider', COUNT(*) FILTER (WHERE u.role = 'rider'::public.user_role),
      'merchant', COUNT(*) FILTER (WHERE u.role = 'merchant'::public.user_role)
    ) AS val
    FROM public.users u
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = u.id AND u.role = 'merchant'::public.user_role
    LEFT JOIN public.rider_profiles rp ON rp.user_id = u.id AND u.role = 'rider'::public.user_role
    WHERE COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        (u.role = 'rider'::public.user_role AND (
          u.status = 'pending'::public.user_status
          OR (u.status = 'active'::public.user_status AND COALESCE(rp.is_verified, false) = false)
        ))
        OR (u.role = 'merchant'::public.user_role AND (
          u.status = 'pending'::public.user_status
          OR (u.status = 'active'::public.user_status AND COALESCE(mp.is_verified, false) = false)
        ))
      )
      AND (
        NOT v_use_scope
        OR (
          u.role = 'merchant'::public.user_role AND (
            (cardinality(v_zone_ids) > 0 AND mp.zone_id = ANY(v_zone_ids))
            OR EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(mp.address_text, '') ILIKE '%' || dn || '%')
            OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(mp.address_text, '') ILIKE '%' || pn || '%'))
          )
        )
        OR (
          u.role = 'rider'::public.user_role AND (
            (cardinality(v_zone_ids) > 0 AND rp.zone_id = ANY(v_zone_ids))
            OR EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(rp.zone, '') ILIKE '%' || dn || '%')
            OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(rp.zone, '') ILIKE '%' || pn || '%'))
          )
        )
      )
  ),
  yearly_series AS (
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key', format('%s-%s', v_year, lpad(months.m::text, 2, '0')),
        'label', format('%s/%s', lpad(months.m::text, 2, '0'), v_year + 543),
        'customer_active', COALESCE(act.customer_active, 0), 'rider_active', COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0), 'total_active', COALESCE(act.total_active, 0),
        'customer_new', COALESCE(sgn.customer_new, 0), 'rider_new', COALESCE(sgn.rider_new, 0),
        'merchant_new', COALESCE(sgn.merchant_new, 0), 'total_new', COALESCE(sgn.total_new, 0),
        'total_opens', COALESCE(act.total_opens, 0)
      ) ORDER BY months.m ASC
    ), '[]'::jsonb) AS val
    FROM (SELECT generate_series(1, 12) AS m WHERE v_mode = 'yearly') months
    LEFT JOIN (
      SELECT EXTRACT(MONTH FROM usage_date)::integer AS m,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider') AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id)) AS total_active,
        COALESCE(SUM(open_count), 0) AS total_opens
      FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) act ON act.m = months.m
    LEFT JOIN (
      SELECT EXTRACT(MONTH FROM created_date)::integer AS m,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role) AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*) AS total_new
      FROM eligible_users WHERE created_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) sgn ON sgn.m = months.m
  ),
  daily_series AS (
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key', to_char(days.d, 'YYYY-MM-DD'), 'label', to_char(days.d, 'DD/MM'),
        'customer_active', COALESCE(act.customer_active, 0), 'rider_active', COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0), 'total_active', COALESCE(act.total_active, 0),
        'customer_new', COALESCE(sgn.customer_new, 0), 'rider_new', COALESCE(sgn.rider_new, 0),
        'merchant_new', COALESCE(sgn.merchant_new, 0), 'total_new', COALESCE(sgn.total_new, 0),
        'total_opens', COALESCE(act.total_opens, 0)
      ) ORDER BY days.d DESC
    ), '[]'::jsonb) AS val
    FROM (SELECT generate_series(v_start_date, v_end_date, interval '1 day')::date AS d WHERE v_mode <> 'yearly') days
    LEFT JOIN (
      SELECT usage_date AS d,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider') AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id)) AS total_active,
        COALESCE(SUM(open_count), 0) AS total_opens
      FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) act ON act.d = days.d
    LEFT JOIN (
      SELECT created_date AS d,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role) AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*) AS total_new
      FROM eligible_users WHERE created_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) sgn ON sgn.d = days.d
  )
  SELECT jsonb_build_object(
    'period', jsonb_build_object(
      'mode', v_mode, 'year', v_year, 'month', v_month,
      'start_date', to_char(v_start_date, 'YYYY-MM-DD'), 'end_date', to_char(v_end_date, 'YYYY-MM-DD')
    ),
    'summary', jsonb_build_object(
      'total_registered', tot_reg.val,
      'period_active_users', per_act.val,
      'period_new_signups', per_new.val,
      'period_total_opens', per_opens.val,
      'today_dau', td_dau.val,
      'online_now', onl_now.val,
      'pending_unverified', pend_unv.val
    ),
    'series', CASE WHEN v_mode = 'yearly' THEN yearly_series.val ELSE daily_series.val END,
    'generated_at', now()
  )
  INTO v_result
  FROM tot_reg, per_act, per_new, per_opens, td_dau, onl_now, pend_unv, yearly_series, daily_series;

  RETURN v_result;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 7. RT-DB-06: Trusted Media URLs & Anti-Spam on Reviews, Complaints, Rider & Laundry
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_submit_review(
  p_order_id bigint,
  p_merchant_rating smallint DEFAULT NULL::smallint,
  p_merchant_comment text DEFAULT NULL::text,
  p_rider_rating smallint DEFAULT NULL::smallint,
  p_rider_comment text DEFAULT NULL::text,
  p_tags text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_uid();
  v_o record;
  v_n int := 0;
  v_had_merchant boolean := false;
  v_had_rider boolean := false;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF (p_merchant_rating IS NOT NULL AND NOT (p_merchant_rating BETWEEN 1 AND 5))
     OR (p_rider_rating IS NOT NULL AND NOT (p_rider_rating BETWEEN 1 AND 5)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_RATING');
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF v_o.customer_id <> v_me THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER'); END IF;
  IF v_o.status <> 'delivered' THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED'); END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'merchant'
    ) INTO v_had_merchant;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id, p_merchant_rating, left(COALESCE(p_merchant_comment, ''), 1000), COALESCE(p_tags, '{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    IF NOT v_had_merchant THEN
      PERFORM public.fn_notify(v_o.merchant_id, 'order', 'ได้รับรีวิวใหม่', 'ลูกค้าให้ ' || p_merchant_rating || ' ดาว', jsonb_build_object('order_id', p_order_id));
    END IF;
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'rider'
    ) INTO v_had_rider;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id, p_rider_rating, left(COALESCE(p_rider_comment, ''), 1000), COALESCE(p_tags, '{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    IF NOT v_had_rider THEN
      PERFORM public.fn_notify(v_o.rider_id, 'order', 'ได้รับรีวิวใหม่', 'ลูกค้าให้ ' || p_rider_rating || ' ดาว', jsonb_build_object('order_id', p_order_id));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_review_v2(
  p_order_id bigint,
  p_merchant_rating smallint DEFAULT NULL::smallint,
  p_merchant_comment text DEFAULT NULL::text,
  p_rider_rating smallint DEFAULT NULL::smallint,
  p_rider_comment text DEFAULT NULL::text,
  p_tags text[] DEFAULT '{}'::text[],
  p_photo_url text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_uid();
  v_o record;
  v_n int := 0;
  v_clean_photo text := NULLIF(btrim(COALESCE(p_photo_url, '')), '');
  v_had_merchant boolean := false;
  v_had_rider boolean := false;
BEGIN
  IF v_me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED'); END IF;
  IF (p_merchant_rating IS NOT NULL AND NOT (p_merchant_rating BETWEEN 1 AND 5))
     OR (p_rider_rating IS NOT NULL AND NOT (p_rider_rating BETWEEN 1 AND 5)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_RATING');
  END IF;
  IF v_clean_photo IS NOT NULL AND NOT public.fn_is_trusted_media_url(v_clean_photo) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'UNTRUSTED_PHOTO_URL');
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF v_o.customer_id <> v_me THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER'); END IF;
  IF v_o.status <> 'delivered' THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED'); END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'merchant'
    ) INTO v_had_merchant;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags, photo_url)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id, p_merchant_rating, left(COALESCE(p_merchant_comment, ''), 1000), COALESCE(p_tags, '{}'), v_clean_photo)
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags,
          photo_url = COALESCE(EXCLUDED.photo_url, public.reviews.photo_url);
    v_n := v_n + 1;
    IF NOT v_had_merchant THEN
      PERFORM public.fn_notify(v_o.merchant_id, 'order', 'ได้รับรีวิวใหม่', 'ลูกค้าให้ ' || p_merchant_rating || ' ดาว', jsonb_build_object('order_id', p_order_id));
    END IF;
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.reviews WHERE order_id = p_order_id AND target_type = 'rider'
    ) INTO v_had_rider;

    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id, p_rider_rating, left(COALESCE(p_rider_comment, ''), 1000), COALESCE(p_tags, '{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    IF NOT v_had_rider THEN
      PERFORM public.fn_notify(v_o.rider_id, 'order', 'ได้รับรีวิวใหม่', 'ลูกค้าให้ ' || p_rider_rating || ' ดาว', jsonb_build_object('order_id', p_order_id));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_create(
  p_subject character varying,
  p_detail text,
  p_category complaint_category DEFAULT 'other'::complaint_category,
  p_order_id bigint DEFAULT NULL::bigint,
  p_against_id bigint DEFAULT NULL::bigint,
  p_images text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_me_role text;
  v_me_name text;
  v_code varchar(20);
  v_id bigint;
  v_imgs text[] := COALESCE(p_images, '{}'::text[]);
  v_img text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF cardinality(v_imgs) > 6 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'TOO_MANY_IMAGES');
  END IF;
  FOREACH v_img IN ARRAY v_imgs LOOP
    IF NOT public.fn_is_trusted_media_url(v_img) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'UNTRUSTED_IMAGE_URL');
    END IF;
  END LOOP;

  IF p_order_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.orders
      WHERE id = p_order_id AND v_me IN (customer_id, merchant_id, rider_id)
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
    END IF;
    IF p_against_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.orders
      WHERE id = p_order_id AND p_against_id IN (customer_id, merchant_id, rider_id)
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_AGAINST_PARTICIPANT');
    END IF;
  END IF;

  SELECT role::text, COALESCE(NULLIF(btrim(full_name), ''), 'ผู้ใช้งาน') INTO v_me_role, v_me_name
  FROM public.users WHERE id = v_me;

  v_code := 'DR-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || lpad((floor(random()*10000))::text, 4, '0');

  INSERT INTO public.complaints (ticket_code, order_id, reporter_id, against_id, category, subject, detail, images)
  VALUES (v_code, p_order_id, v_me, p_against_id, p_category, btrim(p_subject), btrim(p_detail), v_imgs)
  RETURNING id INTO v_id;

  INSERT INTO public.complaint_messages (complaint_id, sender_id, message, images)
  VALUES (v_id, v_me, btrim(p_detail), v_imgs);

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_me,
    'complaint'::public.notif_type,
    'รับเรื่องร้องเรียนแล้ว (' || v_code || ')',
    'ทีมงานได้รับเรื่อง "' || left(btrim(p_subject), 80) || '" แล้ว กำลังตรวจสอบให้ครับ',
    p_order_id,
    jsonb_build_object('event', 'complaint_received', 'complaint_id', v_id, 'ticket_code', v_code, 'target_app_variant', COALESCE(v_me_role, 'customer'))
  );

  PERFORM public.fn_notify_active_admins(
    'complaints.manage',
    'complaint'::public.notif_type,
    '🎧 เรื่องร้องเรียนใหม่ (' || v_code || ')',
    v_me_name || ': ' || left(btrim(p_subject), 100),
    p_order_id,
    jsonb_build_object(
      'event', 'admin_complaint_new',
      'complaint_id', v_id,
      'ticket_code', v_code,
      'action_url', '/(admin)/complaints'
    )
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ticket_code', v_code);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_reply(
  p_complaint_id bigint,
  p_message text,
  p_images text[] DEFAULT '{}'::text[],
  p_internal boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin boolean := public.fn_has_admin_permission('complaints.manage');
  v_owner bigint;
  v_owner_role text;
  v_status public.complaint_status;
  v_assigned bigint;
  v_code varchar(20);
  v_internal boolean;
  v_imgs text[] := COALESCE(p_images, '{}'::text[]);
  v_img text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED'); END IF;
  IF p_message IS NULL OR length(btrim(p_message)) = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'EMPTY_MESSAGE'); END IF;
  IF cardinality(v_imgs) > 6 THEN RETURN jsonb_build_object('ok', false, 'error', 'TOO_MANY_IMAGES'); END IF;
  FOREACH v_img IN ARRAY v_imgs LOOP
    IF NOT public.fn_is_trusted_media_url(v_img) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'UNTRUSTED_IMAGE_URL');
    END IF;
  END LOOP;

  SELECT reporter_id, status, assigned_to, ticket_code INTO v_owner, v_status, v_assigned, v_code
  FROM public.complaints WHERE id = p_complaint_id;

  IF NOT FOUND OR NOT (v_admin OR v_owner = v_me) THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED'); END IF;
  IF NOT v_admin AND v_status IN ('resolved'::public.complaint_status,'rejected'::public.complaint_status,'closed'::public.complaint_status) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CASE_CLOSED');
  END IF;

  v_internal := v_admin AND COALESCE(p_internal, false);

  INSERT INTO public.complaint_messages (complaint_id, sender_id, message, images, is_internal)
  VALUES (p_complaint_id, v_me, btrim(p_message), v_imgs, v_internal);

  UPDATE public.complaints
     SET status = CASE WHEN v_admin AND status = 'open'::public.complaint_status THEN 'in_progress'::public.complaint_status ELSE status END,
         assigned_to = CASE WHEN v_admin AND assigned_to IS NULL THEN v_me ELSE assigned_to END,
         updated_at = now()
   WHERE id = p_complaint_id;

  IF NOT v_internal THEN
    IF v_admin AND v_owner <> v_me THEN
      SELECT role::text INTO v_owner_role FROM public.users WHERE id = v_owner;
      INSERT INTO public.notifications (user_id, type, title, body, data)
      VALUES (
        v_owner,
        'complaint'::public.notif_type,
        '💬 เจ้าหน้าที่ตอบกลับเคส ' || v_code,
        left(btrim(p_message), 120),
        jsonb_build_object('event', 'complaint_reply', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'target_app_variant', COALESCE(v_owner_role, 'customer'))
      );
    ELSIF NOT v_admin THEN
      IF v_assigned IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, body, data)
        VALUES (
          v_assigned,
          'complaint'::public.notif_type,
          '💬 ผู้ร้องเรียนตอบกลับเคส ' || v_code,
          left(btrim(p_message), 120),
          jsonb_build_object('event', 'admin_complaint_reply', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'target_app_variant', 'admin', 'action_url', '/(admin)/complaints')
        );
      ELSE
        PERFORM public.fn_notify_active_admins(
          'complaints.manage',
          'complaint'::public.notif_type,
          '💬 ผู้ร้องเรียนตอบกลับเคส ' || v_code,
          left(btrim(p_message), 120),
          NULL,
          jsonb_build_object('event', 'admin_complaint_reply', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'action_url', '/(admin)/complaints')
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_set_status(
  p_order_id bigint,
  p_new order_status,
  p_photo_url text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_order_seq integer;
  v_gp numeric;
  v_gp_base numeric;
  v_merchant_gross numeric;
  v_gp_amt numeric;
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_photo_url text := NULLIF(left(btrim(COALESCE(p_photo_url, '')), 1000), '');
  v_order_no text;
  v_service_type text;
  v_notif_title text;
  v_notif_body text;
  v_notif_event text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501'; END IF;
  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider role required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_new IS NULL THEN RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023'; END IF;
  IF p_new NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status) THEN
    RAISE EXCEPTION 'ไรเดอร์ไม่สามารถเปลี่ยนสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;
  IF v_photo_url IS NOT NULL THEN
    IF NOT public.fn_is_trusted_media_url(v_photo_url)
       OR (
         v_photo_url !~ ('^' || v_me::text || '/')
         AND v_photo_url !~ ('/delivery-proofs/' || v_me::text || '/')
       ) THEN
      v_photo_url := NULL;
    END IF;
  END IF;

  SELECT u.status, rp.is_verified INTO v_user_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ'; END IF;
  v_service_type := COALESCE(v_o.service_type::text, 'food');

  IF p_new = 'picked_up' AND v_o.status <> 'rider_assigned'::public.order_status THEN
    RAISE EXCEPTION 'รับอาหารได้หลังจากรับงานแล้วเท่านั้น';
  END IF;
  IF p_new = 'delivering' AND v_o.status NOT IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องรับงานหรือรับอาหารจากร้านก่อนจึงจะเริ่มจัดส่งได้';
  END IF;
  IF p_new = 'delivered' AND v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  IF v_service_type = 'mart'
     AND p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status)
     AND v_o.status = 'rider_assigned'::public.order_status
     AND NOT EXISTS (
       SELECT 1 FROM public.order_chat_messages cm
       WHERE cm.order_id = v_o.id
         AND cm.sender_user_id = v_me
         AND cm.sender_role = 'rider'
         AND cm.chat_channel = 'customer_rider'
         AND NULLIF(btrim(COALESCE(cm.image_url, '')), '') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'กฎข้อ 29: กรุณาถ่ายรูปสดสินค้าคู่ป้าย QR พร้อมเพย์ของร้าน แล้วส่งในแชทลูกค้าก่อนกดรับของ' USING ERRCODE = '22023';
  END IF;

  IF p_new = 'delivered' AND v_service_type <> 'ride' AND v_photo_url IS NULL
     AND NULLIF(btrim(COALESCE(v_o.delivery_photo_url, '')), '') IS NULL THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปยืนยันการส่งมอบก่อนปิดงาน' USING ERRCODE = '22023';
  END IF;

  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || COALESCE(v_o.merchant_id, 0)::text));
  END IF;

  UPDATE public.orders
  SET status = p_new,
      picked_up_at = CASE WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN COALESCE(picked_up_at, now()) ELSE picked_up_at END,
      delivered_at = CASE WHEN p_new = 'delivered'::public.order_status THEN now() ELSE delivered_at END,
      pickup_photo_url = CASE WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) AND v_photo_url IS NOT NULL THEN v_photo_url ELSE pickup_photo_url END,
      delivery_photo_url = CASE WHEN p_new = 'delivered'::public.order_status AND v_photo_url IS NOT NULL THEN v_photo_url ELSE delivery_photo_url END,
      payment_status = CASE WHEN p_new = 'delivered'::public.order_status AND payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END
  WHERE id = p_order_id;

  IF p_new = 'delivered' THEN
    IF v_o.merchant_id IS NOT NULL THEN
      v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
      v_next_month := (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';
      SELECT COUNT(*)::integer + 1 INTO v_order_seq FROM public.orders
      WHERE merchant_id = v_o.merchant_id AND id <> p_order_id
        AND status = 'delivered'::public.order_status AND payment_status = 'paid'::public.payment_status
        AND delivered_at >= v_month_start AND delivered_at < v_next_month AND gp_excluded = false;

      IF NOT v_o.gp_excluded AND COALESCE(v_o.subtotal, 0) > 0 THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active AND min_monthly_orders <= v_order_seq
        ORDER BY min_monthly_orders DESC LIMIT 1;
        IF v_gp IS NULL THEN
          SELECT gp_percent INTO v_gp FROM public.gp_tiers WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
        END IF;
        v_gp := COALESCE(v_gp, 5.00);
        v_gp_base := COALESCE(v_o.pre_vat_subtotal, v_o.subtotal, 0);
        v_merchant_gross := CASE
          WHEN COALESCE(v_o.vat_enabled, false) AND COALESCE(v_o.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(v_o.subtotal, 0) + COALESCE(v_o.vat_amount, 0)
          ELSE COALESCE(v_o.subtotal, 0)
        END;
        v_gp_amt := ROUND(v_gp_base * v_gp / 100.0, 2);
        UPDATE public.orders
        SET gp_percent = v_gp, gp_amount = v_gp_amt,
            merchant_payout = GREATEST(0, ROUND(v_merchant_gross - v_gp_amt - COALESCE(merchant_platform_fee, 0), 2))
        WHERE id = p_order_id;
      END IF;
    END IF;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + COALESCE(v_o.rider_payout, 0), completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  v_order_no := COALESCE(v_o.order_no, '#' || p_order_id::text);

  IF p_new = 'delivered' THEN
    v_notif_event := 'order_delivered';
    v_notif_title := '🎉 จัดส่งสำเร็จแล้ว! ออเดอร์ ' || v_order_no;
    v_notif_body := CASE
      WHEN v_service_type = 'ride' THEN 'ถึงจุดหมายปลายทางเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ DUMRI ครับ'
      WHEN v_service_type IN ('parcel', 'express') THEN 'ไรเดอร์จัดส่งพัสดุเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนน'
      WHEN v_service_type = 'mart' THEN 'ไรเดอร์ส่งของที่ฝากซื้อถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนน'
      ELSE 'ไรเดอร์ส่งอาหารถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนนร้านค้า/ไรเดอร์'
    END;
  ELSIF p_new = 'picked_up' THEN
    v_notif_event := 'order_picked_up';
    v_notif_title := '🛵 อัปเดตออเดอร์ ' || v_order_no;
    v_notif_body := CASE
      WHEN v_service_type = 'ride' THEN 'รับผู้โดยสารแล้ว กำลังเดินทางไปปลายทาง'
      WHEN v_service_type IN ('parcel', 'express') THEN 'ไรเดอร์รับพัสดุแล้ว กำลังนำส่ง'
      WHEN v_service_type = 'mart' THEN 'ไรเดอร์ซื้อของครบแล้ว กำลังนำส่งถึงคุณ'
      ELSE 'ไรเดอร์รับอาหารจากร้านแล้ว กำลังออกเดินทางไปส่งคุณ' END;
  ELSE
    v_notif_event := 'order_delivering';
    v_notif_title := '🛵 อัปเดตออเดอร์ ' || v_order_no;
    v_notif_body := CASE WHEN v_service_type = 'ride' THEN 'กำลังเดินทางไปปลายทาง' ELSE 'ไรเดอร์กำลังนำส่งถึงคุณ' END;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id, 'order'::public.notif_type, v_notif_title, v_notif_body, p_order_id,
    jsonb_build_object(
      'event', v_notif_event, 'status', p_new::text, 'order_id', p_order_id, 'order_no', v_o.order_no,
      'service_type', v_service_type,
      'delivery_photo_url', CASE WHEN p_new = 'delivered' THEN COALESCE(v_photo_url, v_o.delivery_photo_url) ELSE NULL END,
      'target_app_variant', 'customer'
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_create_order(
  p_merchant_id bigint,
  p_customer_name text,
  p_customer_phone text,
  p_pickup_address text,
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_estimated_weight_kg numeric,
  p_estimated_tier_code text,
  p_service_mode text,
  p_detergent_qty integer,
  p_softener_qty integer,
  p_basket_photo_url text,
  p_pocket_checked boolean,
  p_customer_note text DEFAULT NULL::text
)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_cust_status public.user_status;
  v_mp record;
  v_tier record;
  v_settings record;
  v_wash_price numeric(10,2);
  v_wash_min integer;
  v_dry_price numeric(10,2);
  v_dry_min integer;
  v_detergent_price numeric(10,2);
  v_softener_price numeric(10,2);
  v_distance_km numeric(8,2);
  v_safe_weight numeric(6,2);
  v_overweight_kg numeric(6,2);
  v_overweight_fee integer;
  v_base_leg_fee integer;
  v_leg1_fee numeric(10,2);
  v_leg2_fee numeric(10,2);
  v_sachet_total numeric(10,2);
  v_service_fee numeric(10,2);
  v_total numeric(10,2);
  v_merchant_payout numeric(10,2);
  v_order_no text;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนส่งคำสั่งซัก-อบผ้า' USING ERRCODE = '42501';
  END IF;

  SELECT status INTO v_cust_status FROM public.users WHERE id = v_uid;
  IF NOT FOUND OR v_cust_status <> 'active'::public.user_status THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(p_pocket_checked, false) = false THEN
    RAISE EXCEPTION 'กรุณายืนยันการตรวจกระเป๋าเสื้อและแยกผ้าสีตกก่อนส่งคำสั่งซัก' USING ERRCODE = '22023';
  END IF;
  IF btrim(COALESCE(p_basket_photo_url, '')) = '' OR NOT public.fn_is_trusted_media_url(p_basket_photo_url) THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปตะกร้าผ้าจริงผ่านระบบอัปโหลดของแอปก่อนส่งคำสั่งซัก' USING ERRCODE = '22023';
  END IF;
  IF p_estimated_weight_kg IS NULL OR p_estimated_weight_kg <= 0 OR p_estimated_weight_kg > 100 THEN
    RAISE EXCEPTION 'น้ำหนักผ้าประมาณการต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;
  IF p_service_mode NOT IN ('wash_dry', 'wash_dry_fold') THEN
    RAISE EXCEPTION 'รูปแบบบริการซัก-อบผ้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_detergent_qty, 0) < 0 OR COALESCE(p_detergent_qty, 0) > 10
     OR COALESCE(p_softener_qty, 0) < 0 OR COALESCE(p_softener_qty, 0) > 10 THEN
    RAISE EXCEPTION 'จำนวนซองน้ำยาต้องอยู่ระหว่าง 0 ถึง 10 ซอง' USING ERRCODE = '22023';
  END IF;

  SELECT
    mp.user_id,
    mp.shop_name,
    mp.address_text,
    COALESCE(ls.lat, mp.lat) AS eff_lat,
    COALESCE(ls.lng, mp.lng) AS eff_lng,
    mp.laundromat_spot_id,
    GREATEST(0, COALESCE(mp.detergent_sachet_price, 5)) AS detergent_sachet_price,
    GREATEST(0, COALESCE(mp.softener_sachet_price, 5)) AS softener_sachet_price,
    COALESCE(mp.laundry_supports_fold, true) AS laundry_supports_fold
  INTO v_mp
  FROM public.merchant_profiles mp
  JOIN public.users u ON u.id = mp.user_id
  LEFT JOIN public.laundromat_spots ls ON ls.id = mp.laundromat_spot_id
  WHERE mp.user_id = p_merchant_id
    AND u.status = 'active'::public.user_status
    AND mp.is_verified = true
    AND mp.is_open = true
    AND mp.business_type = 'laundry';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'พาร์ทเนอร์รับซักนี้ยังไม่เปิดรับงานหรือยังไม่ผ่านการยืนยัน KYC' USING ERRCODE = '23514';
  END IF;

  IF p_service_mode = 'wash_dry_fold' AND NOT v_mp.laundry_supports_fold THEN
    RAISE EXCEPTION 'พาร์ทเนอร์นี้ยังไม่เปิดบริการพับผ้า กรุณาเลือกซัก-อบมาตรฐาน' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_tier
  FROM public.laundry_machine_tiers t
  WHERE t.merchant_id = p_merchant_id
    AND t.tier_code = p_estimated_tier_code
    AND t.is_active = true
  LIMIT 1;

  IF FOUND THEN
    v_wash_price := GREATEST(0, COALESCE(v_tier.wash_price, 0));
    v_wash_min := GREATEST(5, v_tier.wash_duration_min);
    v_dry_price := GREATEST(0, COALESCE(v_tier.dry_price, 0));
    v_dry_min := GREATEST(5, v_tier.dry_duration_min);
  ELSE
    CASE p_estimated_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25;
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35;
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40;
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30;
    END CASE;
  END IF;

  v_detergent_price := GREATEST(0, COALESCE(v_mp.detergent_sachet_price, 0));
  v_softener_price := GREATEST(0, COALESCE(v_mp.softener_sachet_price, 0));

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_distance_km := public.fn_laundry_haversine_km(v_mp.eff_lat, v_mp.eff_lng, p_pickup_lat, p_pickup_lng);
  v_safe_weight := ROUND(p_estimated_weight_kg, 2);
  v_overweight_kg := CASE WHEN v_safe_weight > 20 THEN CEIL(v_safe_weight - 20) ELSE 0 END;
  v_overweight_fee := (v_overweight_kg * v_settings.overweight_per_kg)::integer;
  v_base_leg_fee := public.fn_laundry_calc_food_delivery_fee(v_distance_km);
  v_leg1_fee := v_base_leg_fee + v_overweight_fee;
  v_leg2_fee := v_base_leg_fee + v_overweight_fee;

  v_sachet_total := ROUND(
    (COALESCE(p_detergent_qty, 0) * v_detergent_price) +
    (COALESCE(p_softener_qty, 0) * v_softener_price),
    2
  );
  v_service_fee := CASE
    WHEN p_service_mode = 'wash_dry_fold' THEN GREATEST(0, v_settings.wash_dry_fold_fee)
    ELSE GREATEST(0, v_settings.wash_dry_fee)
  END;

  v_total := ROUND(v_wash_price + v_dry_price + v_sachet_total + v_service_fee + v_leg1_fee + v_leg2_fee + v_settings.platform_fee, 2);
  IF v_total < (v_leg1_fee + v_leg2_fee + v_settings.platform_fee) THEN
    RAISE EXCEPTION 'ยอดค่าบริการซัก-อบผ้าไม่ถูกต้อง (ต่ำกว่าค่าส่งและค่าระบบ)' USING ERRCODE = '22023';
  END IF;
  v_merchant_payout := GREATEST(0, ROUND(v_wash_price + v_dry_price + v_sachet_total + v_service_fee - v_settings.platform_fee, 2));

  v_order_no := 'LD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' ||
    lpad((floor(random() * 9000 + 1000))::integer::text, 4, '0') ||
    upper(substr(md5(clock_timestamp()::text || v_uid::text), 1, 2));

  INSERT INTO public.laundry_orders (
    order_no, customer_id, merchant_id, laundromat_spot_id, status,
    customer_name, customer_phone, pickup_address, pickup_lat, pickup_lng,
    shop_name, shop_address, shop_lat, shop_lng, distance_km,
    estimated_weight_kg, estimated_tier_code, service_mode,
    detergent_qty, softener_qty, detergent_unit_price, softener_unit_price,
    wash_coin_fee, dry_coin_fee, sachet_total, service_fee, overweight_kg,
    leg1_delivery_fee, leg2_delivery_fee, customer_platform_fee, merchant_platform_fee,
    total_amount, merchant_payout, payment_method, payment_status,
    wash_duration_min, dry_duration_min, basket_photo_url, pocket_checked,
    leg1_status, leg2_status, customer_note
  ) VALUES (
    v_order_no, v_uid, p_merchant_id, v_mp.laundromat_spot_id, 'pending_washer',
    COALESCE(btrim(p_customer_name), 'ลูกค้า DUMRI'), COALESCE(btrim(p_customer_phone), ''),
    COALESCE(NULLIF(btrim(p_pickup_address), ''), 'ที่อยู่ลูกค้า'), p_pickup_lat, p_pickup_lng,
    COALESCE(v_mp.shop_name, 'บริการรับซัก-อบผ้า'), COALESCE(v_mp.address_text, ''),
    v_mp.eff_lat, v_mp.eff_lng, v_distance_km,
    v_safe_weight, p_estimated_tier_code, p_service_mode,
    COALESCE(p_detergent_qty, 0), COALESCE(p_softener_qty, 0), v_detergent_price, v_softener_price,
    v_wash_price, v_dry_price, v_sachet_total, v_service_fee, v_overweight_kg,
    v_leg1_fee, v_leg2_fee, v_settings.platform_fee, v_settings.platform_fee,
    v_total, v_merchant_payout, 'promptpay', 'awaiting_inspection',
    v_wash_min, v_dry_min, btrim(p_basket_photo_url), true,
    'waiting', 'waiting', NULLIF(btrim(COALESCE(p_customer_note, '')), '')
  )
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    v_out.id, 'pending_washer', v_uid, 'customer',
    'ลูกค้าส่งคำสั่งซัก-อบผ้า (~' || v_safe_weight::text || ' กก.) พร้อมรูปตะกร้า',
    v_out.basket_photo_url
  );

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_stage(
  p_order_id bigint,
  p_action text,
  p_photo_url text DEFAULT NULL::text,
  p_extra_min integer DEFAULT 10
)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_dur integer;
  v_extra integer;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(btrim(COALESCE(p_photo_url, '')), '') IS NOT NULL
     AND NOT public.fn_is_trusted_media_url(p_photo_url) THEN
    RAISE EXCEPTION 'รูปภาพหลักฐานไม่อยู่ในระบบจัดเก็บที่อนุญาต' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.merchant_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้าสำหรับพาร์ทเนอร์นี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'ลูกค้ายังไม่ได้รับการยืนยันชำระ PromptPay QR ห้ามเริ่มหยอดเหรียญหรือซักผ้า' USING ERRCODE = '23514';
  END IF;

  IF p_action = 'waiting_machine' THEN
    IF v_lo.status <> 'waiting_machine' THEN
      RAISE EXCEPTION 'ไม่สามารถย้อนกลับสถานะรอเครื่องได้' USING ERRCODE = '23514';
    END IF;
    UPDATE public.laundry_orders SET updated_at = now() WHERE id = p_order_id RETURNING * INTO v_out;
    RETURN v_out;
  ELSIF p_action = 'start_wash' THEN
    IF v_lo.status <> 'waiting_machine' THEN
      RAISE EXCEPTION 'สถานะปัจจุบันไม่พร้อมกดเริ่มซัก' USING ERRCODE = '23514';
    END IF;
    IF btrim(COALESCE(p_photo_url, '')) = '' THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปผ้าขณะลงถังซักก่อนกดเริ่มซัก' USING ERRCODE = '22023';
    END IF;
    v_dur := GREATEST(5, COALESCE(v_lo.wash_duration_min, 30));
    UPDATE public.laundry_orders
    SET
      status = 'washing',
      washer_load_photo_url = btrim(p_photo_url),
      wash_started_at = now(),
      wash_ends_at = now() + make_interval(mins => v_dur),
      updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note, photo_url)
    VALUES (p_order_id, 'washing', v_uid, 'merchant', 'เริ่มซักผ้า (' || v_dur::text || ' นาที)', v_out.washer_load_photo_url);
    RETURN v_out;
  ELSIF p_action = 'start_dry' THEN
    IF v_lo.status <> 'washing' THEN
      RAISE EXCEPTION 'ต้องอยู่ในสถานะกำลังซักจึงจะเปลี่ยนเป็นกำลังอบได้' USING ERRCODE = '23514';
    END IF;
    v_dur := GREATEST(5, COALESCE(v_lo.dry_duration_min, 30) + COALESCE(v_lo.dry_extra_min, 0));
    UPDATE public.laundry_orders
    SET
      status = 'drying',
      dry_started_at = now(),
      dry_ends_at = now() + make_interval(mins => v_dur),
      updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
    VALUES (p_order_id, 'drying', v_uid, 'merchant', 'กำลังอบผ้า (' || v_dur::text || ' นาที)');
    RETURN v_out;
  ELSIF p_action = 'extend_dry' THEN
    IF v_lo.status <> 'drying' THEN
      RAISE EXCEPTION 'ต้องอยู่ในสถานะกำลังอบจึงจะต่อเวลาอบได้' USING ERRCODE = '23514';
    END IF;
    v_extra := GREATEST(5, LEAST(60, COALESCE(p_extra_min, 10)));
    UPDATE public.laundry_orders
    SET
      dry_extra_min = COALESCE(dry_extra_min, 0) + v_extra,
      dry_ends_at = GREATEST(now(), COALESCE(dry_ends_at, now())) + make_interval(mins => v_extra),
      updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
    VALUES (p_order_id, 'drying', v_uid, 'merchant', 'เพิ่มเวลาอบผ้าอีก +' || v_extra::text || ' นาที (ผ้าหนา)');
    RETURN v_out;
  ELSIF p_action = 'ready_for_return' THEN
    IF v_lo.status <> 'drying' THEN
      RAISE EXCEPTION 'ต้องอบผ้าเสร็จก่อนจึงจะกดพร้อมส่งคืนได้' USING ERRCODE = '23514';
    END IF;
    IF btrim(COALESCE(p_photo_url, '')) = '' THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปถุงผ้าที่แพ็กเรียบร้อยก่อนเรียกไรเดอร์ขา 2' USING ERRCODE = '22023';
    END IF;
    UPDATE public.laundry_orders
    SET
      status = 'ready_for_return',
      leg2_status = 'open',
      washer_ready_photo_url = btrim(p_photo_url),
      updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note, photo_url)
    VALUES (p_order_id, 'ready_for_return', v_uid, 'merchant', 'ผ้าเสร็จและแพ็กถุงเรียบร้อย กำลังเรียกไรเดอร์ขาที่ 2 ไปส่งคืนลูกค้า', v_out.washer_ready_photo_url);

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.customer_id,
      'order'::public.notif_type,
      '✨ ซัก-อบผ้าเสร็จแล้ว #' || v_lo.order_no,
      'พาร์ทเนอร์แพ็กผ้าสะอาดเรียบร้อยแล้ว กำลังเรียกไรเดอร์ขาที่ 2 นำส่งคืนถึงบ้านคุณ',
      jsonb_build_object('event', 'laundry_ready_for_return', 'laundry_order_id', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'customer')
    );

    PERFORM public.fn_laundry_notify_online_motorcycle_riders(p_order_id, 'leg2');
    RETURN v_out;
  ELSE
    RAISE EXCEPTION 'คำสั่งเปลี่ยนสถานะไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg1_pickup(p_order_id bigint, p_photo_url text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_photo_url, '')) = '' OR NOT public.fn_is_trusted_media_url(p_photo_url) THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปหลักฐานรับผ้าจากลูกค้าผ่านระบบอัปโหลดของแอปก่อน' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.leg1_rider_id <> v_uid OR v_lo.leg1_status <> 'assigned' THEN
    RAISE EXCEPTION 'ไม่พบงานขา 1 ที่พร้อมถ่ายรูปรับผ้า' USING ERRCODE = '23514';
  END IF;

  UPDATE public.laundry_orders
  SET leg1_status = 'picked_up', leg1_pickup_photo_url = btrim(p_photo_url), updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    p_order_id, 'pickup_in_progress', v_uid, 'rider', 'ไรเดอร์ถ่ายรูปรับตะกร้าผ้าจากลูกค้าแล้ว', v_out.leg1_pickup_photo_url
  );

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg1_dropoff(p_order_id bigint, p_photo_url text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_photo_url, '')) = '' OR NOT public.fn_is_trusted_media_url(p_photo_url) THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปส่งมอบผ้าถึงจุดซักผ่านระบบอัปโหลดของแอปก่อน' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.leg1_rider_id <> v_uid OR v_lo.leg1_status <> 'picked_up' THEN
    RAISE EXCEPTION 'ต้องบันทึกการรับผ้าจากลูกค้าก่อนจึงจะส่งมอบถึงจุดซักได้' USING ERRCODE = '23514';
  END IF;

  UPDATE public.laundry_orders
  SET status = 'received_inspecting_payment', leg1_status = 'delivered', leg1_dropoff_photo_url = btrim(p_photo_url), updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    p_order_id, 'received_inspecting_payment', v_uid, 'rider', 'ส่งตะกร้าผ้าถึงพาร์ทเนอร์รับซักแล้ว รอตรวจน้ำหนัก/ถังจริง', v_out.leg1_dropoff_photo_url
  );

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg2_deliver(p_order_id bigint, p_photo_url text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_was_leg2_settled boolean := false;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_photo_url, '')) = '' OR NOT public.fn_is_trusted_media_url(p_photo_url) THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปส่งมอบผ้าถึงมือลูกค้าผ่านระบบอัปโหลดของแอปก่อนปิดงาน' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.leg2_rider_id <> v_uid OR v_lo.status <> 'returning' OR v_lo.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'ไม่พบงานส่งผ้าคืนขา 2 ที่พร้อมปิดงาน' USING ERRCODE = '23514';
  END IF;

  v_was_leg2_settled := COALESCE(v_lo.leg2_payout_settled, false);

  UPDATE public.laundry_orders
  SET
    status = 'completed',
    leg2_status = 'delivered',
    leg2_delivery_photo_url = btrim(p_photo_url),
    leg2_payout_settled = true,
    completed_at = now(),
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  IF NOT v_was_leg2_settled THEN
    UPDATE public.rider_profiles
    SET
      total_earned = COALESCE(total_earned, 0) + COALESCE(v_lo.leg2_delivery_fee, 0),
      completed_jobs = COALESCE(completed_jobs, 0) + 1
    WHERE user_id = v_uid;
  END IF;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    p_order_id, 'completed', v_uid, 'rider', 'ไรเดอร์ขา 2 ส่งผ้าสะอาดถึงมือลูกค้าเรียบร้อย', v_out.leg2_delivery_photo_url
  );

  PERFORM public.fn_sync_laundry_order_to_merchant_ledger(p_order_id);

  SELECT * INTO v_out FROM public.laundry_orders WHERE id = p_order_id;
  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_submit_payment_proof(p_order_id bigint, p_slip_url text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_clean_slip text := btrim(COALESCE(p_slip_url, ''));
  v_rel_slip text := '';
  v_bank_verified boolean := false;
  v_was_leg1_settled boolean := false;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนชำระเงิน' USING ERRCODE = '42501';
  END IF;
  IF v_clean_slip = '' OR NOT public.fn_is_trusted_media_url(v_clean_slip) THEN
    RAISE EXCEPTION 'กรุณาแนบรูปสลิปการโอน PromptPay ผ่านระบบอัปโหลดของแอปก่อนยืนยัน' USING ERRCODE = '22023';
  END IF;

  IF v_clean_slip ~ '/storage/v1/object/(public|sign|authenticated)/payment-slips/' THEN
    v_rel_slip := regexp_replace(
      split_part(v_clean_slip, '?', 1),
      '^.*/storage/v1/object/(public|sign|authenticated)/payment-slips/',
      ''
    );
  ELSIF v_clean_slip !~* '^https?://' AND v_clean_slip !~* '^data:image/' THEN
    v_rel_slip := ltrim(split_part(v_clean_slip, '?', 1), '/');
  END IF;

  IF v_rel_slip = ''
     OR split_part(v_rel_slip, '/', 1) <> v_uid::text
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects so
       WHERE so.bucket_id = 'payment-slips'
         AND so.name = v_rel_slip
         AND (storage.foldername(so.name))[1] = v_uid::text
     ) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์สลิปการโอนของคุณในระบบจัดเก็บ กรุณาอัปโหลดสลิปใหม่อีกครั้ง' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.customer_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้าของคุณ' USING ERRCODE = '42501';
  END IF;

  IF v_lo.payment_status = 'paid' THEN
    RETURN v_lo;
  END IF;

  IF v_lo.slip_verify_status = 'pending_admin' THEN
    RAISE EXCEPTION 'คุณได้ส่งสลิปแล้ว ขณะนี้อยู่ระหว่างรอแอดมินตรวจสอบยอดเงิน' USING ERRCODE = '23514';
  END IF;

  IF v_lo.status <> 'received_inspecting_payment' OR v_lo.payment_status <> 'awaiting_qr_payment' THEN
    RAISE EXCEPTION 'กรุณารอให้พาร์ทเนอร์ตรวจสอบขนาดถังจริงและส่งแจ้งเตือน QR ก่อนชำระเงิน' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.laundry_orders lo2
    WHERE lo2.id <> p_order_id
      AND lo2.payment_slip_url IN (v_clean_slip, v_rel_slip)
      AND lo2.payment_status = 'paid'
  ) THEN
    RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำกับออเดอร์ซัก-อบผ้ารายการอื่น' USING ERRCODE = '23505';
  END IF;

  v_was_leg1_settled := COALESCE(v_lo.leg1_payout_settled, false);

  SELECT EXISTS (
    SELECT 1
    FROM public.verified_standalone_slips s
    WHERE s.order_ref = v_lo.order_no
      AND s.service_type = 'laundry'
      AND s.customer_user_id = v_uid
      AND ROUND(s.amount, 2) >= ROUND(v_lo.total_amount, 2) - 0.01
  ) INTO v_bank_verified;

  IF v_bank_verified THEN
    PERFORM set_config('dumri.internal_laundry_tx', '1', true);

    UPDATE public.laundry_orders
    SET
      payment_status = 'paid',
      slip_verify_status = 'auto_verified',
      slip_submitted_at = now(),
      slip_reject_reason = NULL,
      paid_at = now(),
      payment_slip_url = v_rel_slip,
      status = 'waiting_machine',
      leg1_payout_settled = true,
      updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    PERFORM public.fn_credit_laundry_rider_wallet(
      v_lo.leg1_rider_id,
      v_lo.id,
      'leg1',
      v_lo.leg1_delivery_fee,
      v_lo.order_no
    );

    IF NOT v_was_leg1_settled AND v_lo.leg1_rider_id IS NOT NULL THEN
      UPDATE public.rider_profiles
      SET
        total_earned = COALESCE(total_earned, 0) + COALESCE(v_lo.leg1_delivery_fee, 0),
        completed_jobs = COALESCE(completed_jobs, 0) + 1
      WHERE user_id = v_lo.leg1_rider_id;
    END IF;

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note, photo_url
    ) VALUES (
      p_order_id,
      'waiting_machine',
      v_uid,
      'customer',
      'ชำระ PromptPay QR 100% ผ่านการตรวจสลิปธนาคารอัตโนมัติ (โอนค่ารอบไรเดอร์ขา 1 แล้ว) พร้อมนำผ้าเข้าเครื่อง',
      v_out.payment_slip_url
    );
    RETURN v_out;
  END IF;

  UPDATE public.laundry_orders
  SET
    slip_verify_status = 'pending_admin',
    slip_submitted_at = now(),
    slip_reject_reason = NULL,
    payment_slip_url = v_rel_slip,
    leg1_payout_settled = false,
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    p_order_id,
    'received_inspecting_payment',
    v_uid,
    'customer',
    'ลูกค้าแนบสลิป PromptPay แล้ว กำลังรอแอดมินตรวจสอบยอดก่อนเริ่มซัก',
    v_out.payment_slip_url
  );

  PERFORM public.fn_notify_active_admins(
    'payments.verify',
    'payment'::public.notif_type,
    '🧾 รอตรวจสลิปซัก-อบผ้า #' || v_lo.order_no,
    'ยอด ฿' || ROUND(COALESCE(v_lo.total_amount, 0), 2)::text || ' จาก ' || COALESCE(v_lo.customer_name, 'ลูกค้า') || ' — แตะเพื่อตรวจสอบสลิป',
    NULL,
    jsonb_build_object(
      'event', 'laundry_slip_pending',
      'laundry_order_id', p_order_id,
      'order_no', v_lo.order_no,
      'amount', v_lo.total_amount,
      'action_url', '/(admin)/verify'
    )
  );

  RETURN v_out;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 8. RT-EF-05: Transactional Advisory-Locked Auto-Verified Slip Persistence RPCs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_service_record_auto_verified_payment(
  p_order_id bigint,
  p_method text,
  p_amount numeric,
  p_slip_url text,
  p_slip_hash text,
  p_bank_trans_ref text,
  p_verified_provider text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_now timestamptz := now();
  v_next_status public.order_status;
  v_method public.payment_method;
  v_pay_id bigint;
BEGIN
  PERFORM public.fn_assert_slip_not_replayed(p_slip_hash, p_bank_trans_ref, NULL, NULL);

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND', 'status_code', 404, 'error', 'ไม่พบคำสั่งซื้อ');
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status
     OR v_o.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ORDER_STATE_CONFLICT',
      'status_code', 409,
      'error', 'สถานะออเดอร์เปลี่ยนแปลงระหว่างตรวจสลิป (อาจถูกยกเลิกหรือชำระเงินไปแล้ว)'
    );
  END IF;

  v_method := COALESCE(v_o.payment_method, 'promptpay'::public.payment_method);
  v_next_status := CASE
    WHEN v_o.status = 'pending_payment'::public.order_status THEN 'placed'::public.order_status
    ELSE v_o.status
  END;

  INSERT INTO public.payments (
    order_id, method, amount, status, slip_url, slip_hash,
    bank_trans_ref, verified_provider, verified_at, paid_at, payment_part
  ) VALUES (
    v_o.id,
    v_method,
    ROUND(COALESCE(p_amount, 0), 2),
    'paid',
    COALESCE(NULLIF(btrim(p_slip_url), ''), 'inline/' || v_o.id::text || '/' || extract(epoch from v_now)::bigint::text || '.jpg'),
    NULLIF(btrim(COALESCE(p_slip_hash, '')), ''),
    NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), ''),
    NULLIF(btrim(COALESCE(p_verified_provider, '')), ''),
    v_now,
    v_now,
    'full'
  )
  RETURNING id INTO v_pay_id;

  UPDATE public.orders
  SET payment_status = 'paid'::public.payment_status,
      status = v_next_status
  WHERE id = v_o.id;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id,
    'payment'::public.notif_type,
    '✅ ยืนยันการชำระเงินอัตโนมัติสำเร็จ',
    'ระบบตรวจสลิปกับธนาคารเรียบร้อยแล้ว (฿' || to_char(ROUND(COALESCE(p_amount, 0), 2), 'FM999,999,990.00') || ')',
    v_o.id,
    jsonb_build_object(
      'event', 'payment_approved',
      'order_id', v_o.id,
      'order_no', v_o.order_no,
      'target_app_variant', 'customer'
    )
  );

  RETURN jsonb_build_object('ok', true, 'payment_id', v_pay_id, 'order_id', v_o.id, 'status', v_next_status::text);
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNIQUE_VIOLATION', 'status_code', 409, 'error', SQLERRM);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_record_auto_verified_payment(bigint, text, numeric, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_service_record_auto_verified_payment(bigint, text, numeric, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_service_record_standalone_slip(
  p_order_ref text,
  p_service_type text,
  p_amount numeric,
  p_slip_hash text,
  p_bank_trans_ref text,
  p_verified_provider text,
  p_customer_user_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_id bigint;
BEGIN
  PERFORM public.fn_assert_slip_not_replayed(p_slip_hash, p_bank_trans_ref, NULL, NULL);

  INSERT INTO public.verified_standalone_slips (
    order_ref, service_type, amount, slip_hash, bank_trans_ref,
    verified_provider, customer_user_id, verified_at
  ) VALUES (
    COALESCE(NULLIF(btrim(p_order_ref), ''), 'QR-' || extract(epoch from now())::bigint::text),
    COALESCE(NULLIF(btrim(p_service_type), ''), 'standalone'),
    ROUND(COALESCE(p_amount, 0), 2),
    NULLIF(btrim(COALESCE(p_slip_hash, '')), ''),
    NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), ''),
    NULLIF(btrim(COALESCE(p_verified_provider, '')), ''),
    p_customer_user_id,
    now()
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNIQUE_VIOLATION', 'status_code', 409, 'error', SQLERRM);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_record_standalone_slip(text, text, numeric, text, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_service_record_standalone_slip(text, text, numeric, text, text, text, bigint) TO service_role;

-- -----------------------------------------------------------------------------
-- 9. RT-CLIENT-04: Order Chat Insert Validation Trigger
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_validate_order_chat_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_canonical_name text;
  v_img text := NULLIF(btrim(COALESCE(NEW.image_url, '')), '');
  v_rel text := '';
BEGIN
  IF NEW.sender_role = 'system' AND current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบคำสั่งซื้อของห้องแชทนี้' USING ERRCODE = 'P0002';
  END IF;

  IF current_user IN ('authenticated', 'anon') AND NOT public.fn_is_admin() THEN
    IF v_order.status IN (
      'delivered'::public.order_status,
      'cancelled'::public.order_status,
      'merchant_rejected'::public.order_status
    ) THEN
      RAISE EXCEPTION 'ออเดอร์นี้จบงานหรือยกเลิกแล้ว ไม่สามารถส่งข้อความใหม่ในห้องแชทได้'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Enforce canonical sender_name from DB to prevent impersonation
  IF NEW.sender_role = 'merchant' THEN
    SELECT COALESCE(NULLIF(btrim(mp.shop_name), ''), NULLIF(btrim(u.full_name), ''), 'ร้านค้า')
      INTO v_canonical_name
    FROM public.users u
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = u.id
    WHERE u.id = NEW.sender_user_id;
  ELSE
    SELECT COALESCE(NULLIF(btrim(u.full_name), ''), CASE WHEN NEW.sender_role = 'rider' THEN 'ไรเดอร์' ELSE 'ลูกค้า' END)
      INTO v_canonical_name
    FROM public.users u
    WHERE u.id = NEW.sender_user_id;
  END IF;
  NEW.sender_name := COALESCE(v_canonical_name, left(btrim(COALESCE(NEW.sender_name, 'ผู้ใช้งาน')), 120));

  -- Validate image_url strictly belongs to sender in delivery-proofs
  IF v_img IS NOT NULL THEN
    IF NOT public.fn_is_trusted_media_url(v_img) THEN
      RAISE EXCEPTION 'รูปภาพในแชทต้องอัปโหลดผ่านระบบของแอป DUMRI เท่านั้น' USING ERRCODE = '22023';
    END IF;
    IF v_img ~ '/storage/v1/object/(public|sign|authenticated)/delivery-proofs/' THEN
      v_rel := regexp_replace(
        split_part(v_img, '?', 1),
        '^.*/storage/v1/object/(public|sign|authenticated)/delivery-proofs/',
        ''
      );
    ELSIF v_img !~* '^https?://' AND v_img !~* '^data:image/' THEN
      v_rel := ltrim(split_part(v_img, '?', 1), '/');
    END IF;
    IF v_rel = ''
       OR split_part(v_rel, '/', 1) <> NEW.sender_user_id::text
       OR NOT EXISTS (
         SELECT 1 FROM storage.objects so
         WHERE so.bucket_id = 'delivery-proofs'
           AND so.name = v_rel
           AND (storage.foldername(so.name))[1] = NEW.sender_user_id::text
       ) THEN
      RAISE EXCEPTION 'ไม่อนุญาตให้แนบลิงก์รูปภาพภายนอกหรือไฟล์ของผู้อื่นในห้องแชท'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_validate_order_chat_insert'
      AND tgrelid = 'public.order_chat_messages'::regclass
  ) THEN
    CREATE TRIGGER trg_validate_order_chat_insert
      BEFORE INSERT ON public.order_chat_messages
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_validate_order_chat_insert();
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 10. RT-DB-06: Numeric Safety Constraints & Missing Column Grants
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'options_extra_price_non_negative_chk'
      AND conrelid = 'public.options'::regclass
  ) THEN
    ALTER TABLE public.options
      ADD CONSTRAINT options_extra_price_non_negative_chk CHECK (extra_price >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'merchant_promotions_percent_max_100_chk'
      AND conrelid = 'public.merchant_promotions'::regclass
  ) THEN
    ALTER TABLE public.merchant_promotions
      ADD CONSTRAINT merchant_promotions_percent_max_100_chk
      CHECK (discount_unit <> 'percent' OR discount_value <= 100);
  END IF;
END $$;

GRANT SELECT (application_revision_reason, application_revision_requested_at)
  ON public.users TO authenticated;

-- -----------------------------------------------------------------------------
-- 11. RT-DB-04, RT-DB-06 & RT-CLIENT-04: Permission-Scoped RLS Policies (ALTER POLICY)
-- -----------------------------------------------------------------------------
ALTER POLICY "แอดมินอ่าน log" ON public.admin_audit_logs
  USING (public.fn_is_admin());

ALTER POLICY "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders
  USING (
    (customer_id = public.fn_my_user_id())
    OR (merchant_id = public.fn_my_user_id())
    OR (rider_id = public.fn_my_user_id())
    OR public.fn_can_admin_read_orders()
  );

ALTER POLICY "ดูรายการอาหารในออเดอร" ON public.order_items
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          o.customer_id = public.fn_my_user_id()
          OR o.merchant_id = public.fn_my_user_id()
          OR o.rider_id = public.fn_my_user_id()
          OR public.fn_can_admin_read_orders()
        )
    )
  );

ALTER POLICY "ดูตัวเลือกเสริมในออเด" ON public.order_item_options
  USING (
    EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_options.order_item_id
        AND (
          o.customer_id = public.fn_my_user_id()
          OR o.merchant_id = public.fn_my_user_id()
          OR o.rider_id = public.fn_my_user_id()
          OR public.fn_can_admin_read_orders()
        )
    )
  );

ALTER POLICY "Restrict open laundry order reads to verified active riders" ON public.laundry_orders
  USING (
    (customer_id = public.fn_my_user_id())
    OR (merchant_id = public.fn_my_user_id())
    OR (leg1_rider_id = public.fn_my_user_id())
    OR (leg2_rider_id = public.fn_my_user_id())
    OR public.fn_can_admin_read_orders()
    OR (
      (public.fn_my_role() = 'rider'::public.user_role)
      AND ((leg1_status = 'open'::text) OR (leg2_status = 'open'::text))
      AND EXISTS (
        SELECT 1
        FROM public.users u
        JOIN public.rider_profiles rp ON rp.user_id = u.id
        WHERE u.id = public.fn_my_user_id()
          AND u.status = 'active'::public.user_status
          AND rp.is_verified = true
      )
    )
  );

ALTER POLICY "Participants read laundry status logs" ON public.laundry_status_logs
  USING (
    EXISTS (
      SELECT 1 FROM public.laundry_orders lo
      WHERE lo.id = laundry_status_logs.laundry_order_id
        AND (
          lo.customer_id = public.fn_my_user_id()
          OR lo.merchant_id = public.fn_my_user_id()
          OR lo.leg1_rider_id = public.fn_my_user_id()
          OR lo.leg2_rider_id = public.fn_my_user_id()
          OR public.fn_can_admin_read_orders()
        )
    )
  );

ALTER POLICY "Restrict laundry log inserts to participants" ON public.laundry_status_logs
  WITH CHECK (
    public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND (public.fn_has_admin_permission('payments.verify') OR public.fn_has_admin_permission('orders.cancel') OR public.fn_has_admin_permission('complaints.manage')))
    OR (
      (actor_user_id = public.fn_my_user_id())
      AND EXISTS (
        SELECT 1 FROM public.laundry_orders lo
        WHERE lo.id = laundry_status_logs.laundry_order_id
          AND (
            public.fn_my_user_id() = lo.customer_id
            OR public.fn_my_user_id() = lo.merchant_id
            OR public.fn_my_user_id() = COALESCE(lo.leg1_rider_id, -1)
            OR public.fn_my_user_id() = COALESCE(lo.leg2_rider_id, -1)
          )
      )
    )
  );

ALTER POLICY "อ่านพิกัดไรเดอร์" ON public.rider_locations
  USING (
    (rider_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND (public.fn_has_admin_permission('orders.view') OR public.fn_has_admin_permission('complaints.manage')))
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = rider_locations.order_id
        AND o.customer_id = public.fn_my_user_id()
    )
  );

ALTER POLICY "อ่านข้อมูลตัวเองได้" ON public.users
  USING (
    (auth_uid = (SELECT auth.uid() AS uid))
    OR public.fn_is_admin()
    OR public.fn_has_admin_permission('users.verify')
    OR public.fn_has_admin_permission('complaints.manage')
    OR (
      public.fn_is_non_investor_admin()
      AND (
        public.fn_has_admin_permission('orders.view')
        OR public.fn_has_admin_permission('payments.verify')
        OR public.fn_has_admin_permission('refunds.view')
        OR public.fn_has_admin_permission('admins.manage_area')
      )
    )
  );

ALTER POLICY "โปรไฟล์ลูกค้าของตัวเอ" ON public.customer_profiles
  USING ((user_id = public.fn_my_user_id()) OR public.fn_is_admin())
  WITH CHECK ((user_id = public.fn_my_user_id()) OR public.fn_is_admin());

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'customer_profiles'
      AND policyname = 'admin_read_customer_profiles_scoped'
  ) THEN
    CREATE POLICY "admin_read_customer_profiles_scoped"
      ON public.customer_profiles
      FOR SELECT
      TO authenticated
      USING (
        public.fn_is_admin()
        OR public.fn_has_admin_permission('complaints.manage')
        OR (
          public.fn_is_non_investor_admin()
          AND (
            public.fn_has_admin_permission('orders.view')
            OR public.fn_has_admin_permission('refunds.view')
            OR public.fn_has_admin_permission('users.verify')
          )
        )
      );
  END IF;
END $$;

ALTER POLICY "ดูร้านที่อนุมัติแล้ว" ON public.merchant_profiles
  USING (
    (user_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR public.fn_has_admin_permission('users.verify')
    OR public.fn_has_admin_permission('complaints.manage')
    OR (
      public.fn_is_non_investor_admin()
      AND (
        public.fn_has_admin_permission('orders.view')
        OR public.fn_has_admin_permission('payments.verify')
        OR public.fn_has_admin_permission('finance.read')
      )
    )
  );

ALTER POLICY "ร้านและแอดมินสร้างโปร" ON public.merchant_profiles
  WITH CHECK ((user_id = public.fn_my_user_id()) OR public.fn_is_admin());

ALTER POLICY "rider_self_or_admin_insert" ON public.rider_profiles
  WITH CHECK ((user_id = public.fn_my_user_id()) OR public.fn_is_admin());

ALTER POLICY "Owner or admin reads community_providers" ON public.community_providers
  USING (
    (user_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR (
      public.fn_is_non_investor_admin()
      AND (
        public.fn_has_admin_permission('users.verify')
        OR public.fn_has_admin_permission('complaints.manage')
      )
    )
  );

ALTER POLICY "Participants or admin reads community_job_agreements" ON public.community_job_agreements
  USING (
    (customer_id = public.fn_my_user_id())
    OR (provider_user_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR public.fn_has_admin_permission('complaints.manage')
  );

ALTER POLICY "Participants or admin reads community_agreement_messages" ON public.community_agreement_messages
  USING (
    public.fn_is_admin()
    OR public.fn_has_admin_permission('complaints.manage')
    OR EXISTS (
      SELECT 1 FROM public.community_job_agreements a
      WHERE a.id = community_agreement_messages.agreement_id
        AND (a.customer_id = public.fn_my_user_id() OR a.provider_user_id = public.fn_my_user_id())
    )
  );

ALTER POLICY "Participants insert community_agreement_messages" ON public.community_agreement_messages
  WITH CHECK (
    (sender_id = public.fn_my_user_id())
    AND (message_type = ANY (ARRAY['text'::text, 'photo'::text, 'agreement_card'::text, 'evidence_photo'::text]))
    AND (
      media_path IS NULL
      OR (
        position('..' in media_path) = 0
        AND media_path !~* '^https?://'
        AND split_part(ltrim(media_path, '/'), '/', 1) = (public.fn_my_user_id())::text
      )
    )
    AND EXISTS (
      SELECT 1 FROM public.community_job_agreements a
      WHERE a.id = community_agreement_messages.agreement_id
        AND (a.customer_id = public.fn_my_user_id() OR a.provider_user_id = public.fn_my_user_id())
        AND a.status IN ('negotiating', 'accepted_busy', 'work_submitted', 'disputed')
    )
  );

ALTER POLICY "Participants or admin reads community_customer_strikes" ON public.community_customer_strikes
  USING (
    (customer_id = public.fn_my_user_id())
    OR (reported_by_provider_user_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR public.fn_has_admin_permission('complaints.manage')
  );

ALTER POLICY "Owner or admin reads community_user_sanctions" ON public.community_user_sanctions
  USING (
    (user_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR public.fn_has_admin_permission('complaints.manage')
  );

ALTER POLICY "legal_consents_self_or_admin_insert" ON public.user_legal_consents
  WITH CHECK ((user_id = public.fn_my_user_id()) OR public.fn_is_admin());

ALTER POLICY "legal_consents_self_or_admin_read" ON public.user_legal_consents
  USING (
    (user_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('users.verify'))
  );

ALTER POLICY "user_push_tokens_insert_own" ON public.user_push_tokens
  WITH CHECK (public.fn_is_admin());

ALTER POLICY "user_push_tokens_update_own" ON public.user_push_tokens
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

ALTER POLICY "Public Insert Menu Items" ON storage.objects
  WITH CHECK (
    (bucket_id = 'menu-items'::text)
    AND (
      public.fn_is_admin()
      OR ((public.fn_my_role() = 'merchant'::public.user_role) AND ((storage.foldername(name))[1] = (public.fn_my_user_id())::text))
    )
  );

ALTER POLICY "Public Update Menu Items" ON storage.objects
  USING (
    (bucket_id = 'menu-items'::text)
    AND (
      public.fn_is_admin()
      OR ((public.fn_my_role() = 'merchant'::public.user_role) AND ((storage.foldername(name))[1] = (public.fn_my_user_id())::text))
    )
  )
  WITH CHECK (
    (bucket_id = 'menu-items'::text)
    AND (
      public.fn_is_admin()
      OR ((public.fn_my_role() = 'merchant'::public.user_role) AND ((storage.foldername(name))[1] = (public.fn_my_user_id())::text))
    )
  );

ALTER POLICY "Merchants delete own menu-items" ON storage.objects
  USING (
    (bucket_id = 'menu-items'::text)
    AND (
      public.fn_is_admin()
      OR ((public.fn_my_role() = 'merchant'::public.user_role) AND ((storage.foldername(name))[1] = (public.fn_my_user_id())::text))
    )
  );

REVOKE ALL ON FUNCTION public.fn_can_admin_read_orders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_can_admin_read_orders() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_validate_order_chat_insert() FROM PUBLIC, anon, authenticated;
