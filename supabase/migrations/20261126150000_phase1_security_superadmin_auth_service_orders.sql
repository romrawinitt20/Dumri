-- ============================================================================
-- DUMRI Phase 1 Production Security, Super Admin DB Sync, Owner Bank Config,
-- Real Service Orders (Ride / Express Parcel / Mart) & Storage Hardening
-- ============================================================================

-- 1. Extend admin_profiles & admin_access_audit for 100% Supabase-backed Admin Management
ALTER TABLE public.admin_profiles
  ADD COLUMN IF NOT EXISTS sub_role TEXT NOT NULL DEFAULT 'staff',
  ADD COLUMN IF NOT EXISTS area_scope JSONB NOT NULL DEFAULT '{"mode":"all","province_code":null,"province_name":null,"province_codes":[],"province_names":[],"district_codes":[],"district_names":[],"zone_ids":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_by_id BIGINT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE public.admin_profiles
SET sub_role = 'super_admin'
WHERE admin_level = 'owner' AND (sub_role IS NULL OR sub_role = 'staff');

ALTER TABLE public.admin_access_audit
  ADD COLUMN IF NOT EXISTS actor_name TEXT,
  ADD COLUMN IF NOT EXISTS target_name TEXT,
  ADD COLUMN IF NOT EXISTS old_summary TEXT,
  ADD COLUMN IF NOT EXISTS new_summary TEXT;

-- 2. Seed owner_personal_bank_v1 in public.app_settings if absent (never overwrites real data)
INSERT INTO public.app_settings (key, value)
VALUES (
  'owner_personal_bank_v1',
  '{"bank_name":"ธนาคารกสิกรไทย (KBank)","account_number":"","account_holder_name":"กรุณาตั้งค่าบัญชีรับเงิน Super Admin","promptpay_id":"","note":"ช่วงเริ่มต้น: โอนเงินผ่านบัญชีส่วนตัวของ Super Admin พร้อมแนบสลิปทุกครั้ง","is_configured":false,"updated_at":"2026-11-26T00:00:00.000Z","updated_by_name":"ระบบเริ่มต้น"}'
)
ON CONFLICT (key) DO NOTHING;

-- 3. Public-safe read RPC for Owner Bank Config (used by PromptPay QR card & slip verifier)
CREATE OR REPLACE FUNCTION public.fn_get_owner_bank_config()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_raw TEXT;
  v_json JSONB;
BEGIN
  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = 'owner_personal_bank_v1'
  LIMIT 1;

  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    RETURN jsonb_build_object(
      'bank_name', 'ธนาคารกสิกรไทย (KBank)',
      'account_number', '',
      'account_holder_name', 'กรุณาตั้งค่าบัญชีรับเงิน Super Admin',
      'promptpay_id', '',
      'note', '',
      'is_configured', false,
      'updated_at', now()
    );
  END IF;

  BEGIN
    v_json := v_raw::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_json := jsonb_build_object('is_configured', false);
  END;

  RETURN v_json;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_get_owner_bank_config() TO anon, authenticated;

-- 4. Owner-only write RPC for Owner Bank Config (persists to app_settings + audit log)
CREATE OR REPLACE FUNCTION public.fn_owner_update_bank_config(
  p_bank_name TEXT,
  p_account_number TEXT,
  p_account_holder_name TEXT,
  p_promptpay_id TEXT DEFAULT '',
  p_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner BIGINT := public.fn_assert_owner();
  v_owner_name TEXT;
  v_old_raw TEXT;
  v_old_summary TEXT;
  v_payload JSONB;
  v_clean_bank TEXT := btrim(COALESCE(p_bank_name, ''));
  v_clean_acct TEXT := btrim(COALESCE(p_account_number, ''));
  v_clean_holder TEXT := btrim(COALESCE(p_account_holder_name, ''));
  v_clean_pp TEXT := regexp_replace(COALESCE(p_promptpay_id, ''), '[^0-9]', '', 'g');
  v_clean_note TEXT := btrim(COALESCE(p_note, ''));
BEGIN
  IF length(v_clean_bank) < 2 OR length(v_clean_acct) < 6 OR length(v_clean_holder) < 2 THEN
    RAISE EXCEPTION 'กรุณากรอกชื่อธนาคาร เลขที่บัญชี และชื่อเจ้าของบัญชีให้ครบถ้วน' USING ERRCODE = '22023';
  END IF;

  SELECT full_name INTO v_owner_name FROM public.users WHERE id = v_owner;
  SELECT value INTO v_old_raw FROM public.app_settings WHERE key = 'owner_personal_bank_v1';

  BEGIN
    IF v_old_raw IS NOT NULL THEN
      v_old_summary := COALESCE((v_old_raw::jsonb)->>'bank_name', '-') || ' (' || COALESCE((v_old_raw::jsonb)->>'account_number', '-') || ')';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_old_summary := NULL;
  END;

  v_payload := jsonb_build_object(
    'bank_name', v_clean_bank,
    'account_number', v_clean_acct,
    'account_holder_name', v_clean_holder,
    'promptpay_id', v_clean_pp,
    'note', CASE WHEN v_clean_note <> '' THEN v_clean_note ELSE 'ช่วงเริ่มต้น: โอนเงินผ่านบัญชีส่วนตัวของ Super Admin พร้อมแนบหลักฐานทุกครั้ง' END,
    'is_configured', true,
    'updated_at', now(),
    'updated_by_id', v_owner,
    'updated_by_name', COALESCE(v_owner_name, 'Super Admin')
  );

  INSERT INTO public.app_settings (key, value)
  VALUES ('owner_personal_bank_v1', v_payload::text)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  INSERT INTO public.admin_access_audit (
    actor_id, target_user_id, action, actor_name, target_name, old_summary, new_summary
  ) VALUES (
    v_owner,
    v_owner,
    'PAYOUT_BANK_UPDATED',
    COALESCE(v_owner_name, 'Super Admin'),
    v_clean_holder,
    v_old_summary,
    v_clean_bank || ' (' || v_clean_acct || ')' || CASE WHEN v_clean_pp <> '' THEN ' • PromptPay ' || v_clean_pp ELSE '' END
  );

  RETURN v_payload;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_owner_update_bank_config(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 5. Owner-only RPC to update Super Admin profile & bcrypt password in public.users
--    (Called atomically alongside auth.admin.updateUserById inside Edge Function dumri-admin-auth)
CREATE OR REPLACE FUNCTION public.fn_owner_update_super_admin_credentials(
  p_full_name TEXT,
  p_phone TEXT,
  p_email TEXT,
  p_new_password TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_owner BIGINT := public.fn_assert_owner();
  v_prev public.users%ROWTYPE;
  v_clean_name TEXT := btrim(COALESCE(p_full_name, ''));
  v_clean_phone TEXT := regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  v_clean_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_clean_pwd TEXT := btrim(COALESCE(p_new_password, ''));
  v_changes TEXT := '';
BEGIN
  IF length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'กรุณากรอกชื่อ-นามสกุลให้ถูกต้อง (อย่างน้อย 2 ตัวอักษร)' USING ERRCODE = '22023';
  END IF;
  IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 10 THEN
    RAISE EXCEPTION 'กรุณากรอกเบอร์โทรศัพท์ 9-10 หลักให้ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF position('@' IN v_clean_email) < 2 THEN
    RAISE EXCEPTION 'กรุณากรอกอีเมลให้ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF length(v_clean_pwd) > 0 AND length(v_clean_pwd) < 6 THEN
    RAISE EXCEPTION 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prev FROM public.users WHERE id = v_owner FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบบัญชี Super Admin ในระบบ' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id <> v_owner AND u.phone = v_clean_phone) THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์นี้ถูกใช้งานโดยบัญชีอื่นแล้ว' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id <> v_owner AND lower(u.email) = v_clean_email) THEN
    RAISE EXCEPTION 'อีเมลนี้ถูกใช้งานโดยบัญชีอื่นแล้ว' USING ERRCODE = '23505';
  END IF;

  UPDATE public.users
  SET
    full_name = v_clean_name,
    phone = v_clean_phone,
    email = v_clean_email,
    password_hash = CASE
      WHEN length(v_clean_pwd) >= 6 THEN extensions.crypt(v_clean_pwd, extensions.gen_salt('bf'))
      ELSE password_hash
    END,
    updated_at = now()
  WHERE id = v_owner;

  UPDATE public.admin_profiles
  SET updated_at = now(), sub_role = 'super_admin'
  WHERE user_id = v_owner;

  IF v_clean_name <> COALESCE(v_prev.full_name, '') THEN v_changes := v_changes || 'ชื่อ, '; END IF;
  IF v_clean_email <> lower(COALESCE(v_prev.email, '')) THEN v_changes := v_changes || 'อีเมล (' || v_clean_email || '), '; END IF;
  IF v_clean_phone <> COALESCE(v_prev.phone, '') THEN v_changes := v_changes || 'เบอร์โทร (' || v_clean_phone || '), '; END IF;
  IF length(v_clean_pwd) >= 6 THEN v_changes := v_changes || 'รหัสผ่านใหม่, '; END IF;
  v_changes := rtrim(v_changes, ', ');

  INSERT INTO public.admin_access_audit (
    actor_id, target_user_id, action, actor_name, target_name, old_summary, new_summary
  ) VALUES (
    v_owner,
    v_owner,
    'SUPER_ADMIN_CREDENTIALS_UPDATED',
    v_clean_name,
    v_clean_name,
    COALESCE(v_prev.email, '-') || ' • ' || COALESCE(v_prev.phone, '-'),
    'อัปเดตบัญชี Super Admin (Supabase): ' || CASE WHEN v_changes <> '' THEN v_changes ELSE 'บันทึกข้อมูลเดิม' END
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', v_owner,
    'auth_uid', v_prev.auth_uid,
    'full_name', v_clean_name,
    'phone', v_clean_phone,
    'email', v_clean_email,
    'password_changed', (length(v_clean_pwd) >= 6),
    'updated_at', now()
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_owner_update_super_admin_credentials(TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 6. Rich Owner Admin Listing & Audit RPCs (never exposes password hashes)
CREATE OR REPLACE FUNCTION public.fn_owner_list_admins_v2()
RETURNS TABLE(
  user_id BIGINT,
  full_name TEXT,
  phone TEXT,
  email TEXT,
  admin_level TEXT,
  sub_role TEXT,
  permissions JSONB,
  area_scope JSONB,
  is_active BOOLEAN,
  account_status public.user_status,
  created_by_id BIGINT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT
    u.id,
    u.full_name::TEXT,
    u.phone::TEXT,
    COALESCE(u.email, '')::TEXT,
    ap.admin_level::TEXT,
    CASE
      WHEN ap.admin_level = 'owner' THEN 'super_admin'
      WHEN ap.sub_role IN ('verifier', 'support', 'super_admin') THEN ap.sub_role
      WHEN COALESCE((ap.permissions->>'users.verify')::BOOLEAN, false) THEN 'verifier'
      ELSE 'support'
    END::TEXT,
    ap.permissions,
    ap.area_scope,
    ap.is_active,
    u.status,
    ap.created_by_id,
    u.created_at,
    COALESCE(ap.updated_at, u.updated_at)
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  ORDER BY CASE WHEN ap.admin_level = 'owner' THEN 0 ELSE 1 END, u.id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_owner_list_admins_v2() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_my_admin_profile()
RETURNS TABLE(
  user_id BIGINT,
  full_name TEXT,
  phone TEXT,
  email TEXT,
  admin_level TEXT,
  sub_role TEXT,
  permissions JSONB,
  area_scope JSONB,
  is_active BOOLEAN,
  account_status public.user_status,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me BIGINT := public.fn_uid();
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    u.id,
    u.full_name::TEXT,
    u.phone::TEXT,
    COALESCE(u.email, '')::TEXT,
    ap.admin_level::TEXT,
    CASE
      WHEN ap.admin_level = 'owner' THEN 'super_admin'
      WHEN ap.sub_role IN ('verifier', 'support', 'super_admin') THEN ap.sub_role
      WHEN COALESCE((ap.permissions->>'users.verify')::BOOLEAN, false) THEN 'verifier'
      ELSE 'support'
    END::TEXT,
    ap.permissions,
    ap.area_scope,
    ap.is_active,
    u.status,
    u.created_at,
    COALESCE(ap.updated_at, u.updated_at)
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  WHERE u.id = v_me AND u.role = 'admin'::public.user_role
  LIMIT 1;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_my_admin_profile() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_owner_admin_access_audit_v2(p_limit INTEGER DEFAULT 100)
RETURNS TABLE(
  id BIGINT,
  actor_id BIGINT,
  actor_name TEXT,
  target_user_id BIGINT,
  target_name TEXT,
  action TEXT,
  old_summary TEXT,
  new_summary TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT
    a.id,
    a.actor_id,
    COALESCE(a.actor_name, ua.full_name::TEXT, 'Super Admin'),
    a.target_user_id,
    COALESCE(a.target_name, ut.full_name::TEXT, 'ผู้ดูแลระบบ #' || a.target_user_id::TEXT),
    a.action,
    a.old_summary,
    COALESCE(a.new_summary, a.new_permissions::TEXT),
    a.created_at
  FROM public.admin_access_audit a
  LEFT JOIN public.users ua ON ua.id = a.actor_id
  LEFT JOIN public.users ut ON ut.id = a.target_user_id
  ORDER BY a.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 300);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_owner_admin_access_audit_v2(INTEGER) TO authenticated;

-- 7. Support Ride, Express Parcel & Mart Orders in public.orders (service_type + nullable merchant_id)
ALTER TABLE public.orders
  ALTER COLUMN merchant_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS service_type TEXT NOT NULL DEFAULT 'food',
  ADD COLUMN IF NOT EXISTS vehicle_type TEXT DEFAULT 'motorcycle',
  ADD COLUMN IF NOT EXISTS parcel_weight_kg NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shopping_items JSONB DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass AND conname = 'orders_service_type_check'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_service_type_check
      CHECK (service_type IN ('food', 'ride', 'parcel', 'mart'));
  END IF;
END $$;

-- Update cash & checkout guard triggers to respect Founder Rule #25 (unlimited cash for passenger rides!)
CREATE OR REPLACE FUNCTION public.fn_guard_high_value_cash_order()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(NEW.service_type, 'food') <> 'ride'
     AND NEW.total_amount > 500
     AND NEW.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์ยอดรวมเกิน 500 บาท ต้องชำระผ่านการโอน/พร้อมเพย์ก่อน ไม่รองรับเงินสดปลายทาง';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_order_checkout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_merchant_status public.user_status;
  v_verified BOOLEAN;
  v_open BOOLEAN;
  v_service TEXT := COALESCE(NEW.service_type, 'food');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_service = 'food' THEN
      SELECT u.status, mp.is_verified, mp.is_open
        INTO v_merchant_status, v_verified, v_open
      FROM public.users u
      JOIN public.merchant_profiles mp ON mp.user_id = u.id
      WHERE u.id = NEW.merchant_id;

      IF NOT FOUND OR v_merchant_status IS DISTINCT FROM 'active'::public.user_status
         OR v_verified IS DISTINCT FROM true OR v_open IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'ร้านค้านี้ยังไม่พร้อมรับออเดอร์' USING ERRCODE = '23514';
      END IF;
    END IF;

    IF v_service <> 'ride'
       AND NEW.payment_method = 'cash'::public.payment_method
       AND round(NEW.total_amount, 2) > 500 THEN
      RAISE EXCEPTION 'ยอดออเดอร์เกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์' USING ERRCODE = '23514';
    END IF;

    IF NEW.payment_method <> 'cash'::public.payment_method
       AND NEW.payment_status <> 'unpaid'::public.payment_status THEN
      RAISE EXCEPTION 'ออเดอร์ที่ไม่ใช่เงินสดต้องเริ่มจากสถานะรอชำระเงิน' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- 8. Server-authoritative RPC for Ride / Express Parcel / Mart orders
CREATE OR REPLACE FUNCTION public.fn_place_service_order(
  p_service_type TEXT,
  p_vehicle_type TEXT,
  p_pickup_lat NUMERIC,
  p_pickup_lng NUMERIC,
  p_pickup_address TEXT,
  p_drop_lat NUMERIC,
  p_drop_lng NUMERIC,
  p_drop_address TEXT,
  p_drop_detail TEXT DEFAULT NULL,
  p_contact_phone TEXT DEFAULT NULL,
  p_payment_method public.payment_method DEFAULT 'cash',
  p_distance_km NUMERIC DEFAULT NULL,
  p_parcel_weight_kg NUMERIC DEFAULT 0,
  p_shopping_items JSONB DEFAULT '[]'::jsonb,
  p_note TEXT DEFAULT NULL
)
RETURNS TABLE(
  order_id BIGINT,
  order_no TEXT,
  distance_km NUMERIC,
  delivery_fee INTEGER,
  platform_fee INTEGER,
  total_amount NUMERIC,
  status public.order_status
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_phone TEXT;
  v_norm_user_phone TEXT;
  v_norm_contact_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  v_svc TEXT := lower(btrim(COALESCE(p_service_type, '')));
  v_veh TEXT := lower(btrim(COALESCE(p_vehicle_type, 'motorcycle')));
  v_is_car BOOLEAN;
  v_straight_km NUMERIC;
  v_dist_km NUMERIC;
  v_base_fare INTEGER;
  v_per_km INTEGER;
  v_extra_km INTEGER;
  v_weight_kg NUMERIC := GREATEST(0, COALESCE(p_parcel_weight_kg, 0));
  v_weight_surcharge INTEGER := 0;
  v_fee INTEGER;
  v_pf INTEGER := 2;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_order_no TEXT;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนใช้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone INTO v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีผู้ใช้ยังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF v_svc NOT IN ('ride', 'parcel', 'mart') THEN
    RAISE EXCEPTION 'ประเภทบริการไม่ถูกต้อง (รองรับ ride / parcel / mart)' USING ERRCODE = '22023';
  END IF;

  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกเงินสดหรือพร้อมเพย์' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_contact_phone := public.fn_normalize_thai_phone(COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone));

  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND (
      (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  v_straight_km := public.fn_distance_km(p_pickup_lat, p_pickup_lng, p_drop_lat, p_drop_lng);
  v_dist_km := GREATEST(v_straight_km, ROUND(GREATEST(0, COALESCE(p_distance_km, 0)), 1));

  v_is_car := v_veh IN ('car', 'sedan', 'pickup', 'suv', 'รถยนต์');
  v_base_fare := CASE WHEN v_is_car THEN 35 ELSE 20 END;
  v_per_km := CASE WHEN v_is_car THEN 10 ELSE 5 END;
  v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::INTEGER;

  IF v_svc IN ('parcel', 'mart') AND v_weight_kg > 20 THEN
    v_weight_surcharge := (CEIL(v_weight_kg - 20.0)::INTEGER) * 5;
  END IF;

  v_fee := v_base_fare + (v_extra_km * v_per_km) + v_weight_surcharge;
  v_total := ROUND((v_fee + v_pf)::NUMERIC, 2);

  -- Founder Rule #25: Passenger rides have NO cash cap; Parcel & Mart enforce <= 500 THB & unban cash restriction
  IF v_svc <> 'ride' AND p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดค่าบริการเกิน 500 บาท ไม่อนุญาตให้ชำระเงินสด กรุณาเลือกพร้อมเพย์ QR' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND (
          (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone)
        )
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, vehicle_type, parcel_weight_kg, shopping_items,
    status, delivery_mode,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note
  ) VALUES (
    v_cust, NULL, v_svc, CASE WHEN v_is_car THEN 'car' ELSE 'motorcycle' END, v_weight_kg,
    COALESCE(p_shopping_items, '[]'::jsonb),
    v_status, 'delivery',
    p_pickup_lat, p_pickup_lng, btrim(COALESCE(p_pickup_address, 'จุดรับ')),
    p_drop_lat, p_drop_lng, btrim(COALESCE(p_drop_address, 'จุดส่ง')), NULLIF(btrim(COALESCE(p_drop_detail, '')), ''),
    COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone),
    v_dist_km, 1, v_fee, 0, v_pf,
    v_total, 0, 0, 0, v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(btrim(COALESCE(p_note, '')), '')
  )
  RETURNING id, orders.order_no INTO v_order_id, v_order_no;

  RETURN QUERY SELECT v_order_id, v_order_no, v_dist_km, v_fee, v_pf, v_total, v_status;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_place_service_order(
  TEXT, TEXT, NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, public.payment_method, NUMERIC, NUMERIC, JSONB, TEXT
) TO authenticated;

-- 9. Food Order v2 RPC supporting direct GPS coordinates (fixes id=999999), Pickup mode, and atomic Merchant VAT
CREATE OR REPLACE FUNCTION public.fn_place_food_order_v2(
  p_merchant_id BIGINT,
  p_address_id BIGINT,
  p_items JSONB,
  p_payment_method public.payment_method,
  p_note TEXT DEFAULT NULL,
  p_delivery_mode TEXT DEFAULT 'delivery',
  p_drop_lat NUMERIC DEFAULT NULL,
  p_drop_lng NUMERIC DEFAULT NULL,
  p_drop_address TEXT DEFAULT NULL,
  p_drop_detail TEXT DEFAULT NULL,
  p_contact_phone TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_phone TEXT;
  v_norm_user_phone TEXT;
  v_norm_addr_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  v_has_delivered BOOLEAN := false;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_drop_lat NUMERIC;
  v_drop_lng NUMERIC;
  v_drop_addr TEXT;
  v_drop_detail TEXT;
  v_contact_phone TEXT;
  v_dist NUMERIC := 0;
  v_fee INTEGER := 0;
  v_sub NUMERIC;
  v_pre_vat NUMERIC;
  v_vat_amt NUMERIC := 0;
  v_food_total NUMERIC;
  v_pf INTEGER;
  v_gp NUMERIC;
  v_gp_amt NUMERIC;
  v_ver INTEGER;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_oi_id BIGINT;
  it JSONB;
  v_price NUMERIC;
  v_name VARCHAR;
  v_qty INTEGER;
  v_extra NUMERIC;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone INTO v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF v_is_pickup AND p_payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์รับเองที่ร้านต้องชำระผ่านพร้อมเพย์ QR ล่วงหน้าเท่านั้น';
  END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;
  IF NOT m.is_open THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้';
  END IF;

  IF v_is_pickup THEN
    v_drop_lat := m.lat;
    v_drop_lng := m.lng;
    v_drop_addr := 'รับอาหารเองที่ร้าน: ' || COALESCE(m.shop_name, '');
    v_drop_detail := NULL;
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  ELSIF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat;
      v_drop_lng := a.lng;
      v_drop_addr := a.address_text;
      v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;

  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);

  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND (
      (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);

  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN
      RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist
        USING ERRCODE = '22023';
    END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  v_pf := public.fn_platform_fee(v_sub);

  -- Atomic server-side Merchant VAT calculation (matches src/utils/vat.ts)
  IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
    IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
      v_pre_vat := ROUND(v_sub / (1 + (m.vat_rate / 100.0)), 2);
      v_vat_amt := ROUND(v_sub - v_pre_vat, 2);
      v_food_total := v_sub;
    ELSE
      v_pre_vat := v_sub;
      v_vat_amt := ROUND(v_sub * (m.vat_rate / 100.0), 2);
      v_food_total := ROUND(v_sub + v_vat_amt, 2);
    END IF;
  ELSE
    v_pre_vat := v_sub;
    v_vat_amt := 0;
    v_food_total := v_sub;
  END IF;

  v_total := ROUND(v_food_total + v_fee + v_pf, 2);

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND (
          (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
        )
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM public.orders prev
      WHERE prev.status = 'delivered'::public.order_status
        AND (
          prev.customer_id = v_cust
          OR (v_norm_user_phone <> '' AND public.fn_normalize_thai_phone(prev.contact_phone) = v_norm_user_phone)
        )
    ) INTO v_has_delivered;
    IF NOT v_has_delivered THEN
      RAISE EXCEPTION 'ลูกค้าใหม่ที่ยังไม่เคยมีประวัติสั่งซื้อสำเร็จ บังคับชำระผ่านพร้อมเพย์ QR เท่านั้น';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, delivery_mode, status,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note,
    vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
    merchant_tax_id, merchant_tax_name, merchant_tax_branch
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text,
    v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_sub, v_pf,
    v_total, v_gp, v_gp_amt, ROUND(v_food_total - v_gp_amt, 2), v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(trim(p_note), ''),
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code
  )
  RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::BIGINT AND mi.merchant_id = p_merchant_id AND mi.is_available = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;
    v_qty := COALESCE((it->>'quantity')::INTEGER, 1);
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

    INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES (v_order_id, (it->>'item_id')::BIGINT, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    WHERE o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;

  PERFORM public.fn_notify(
    p_merchant_id,
    'order',
    CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา' END,
    'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
    jsonb_build_object('order_id', v_order_id)
  );

  RETURN v_order_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.fn_place_food_order_v2(
  BIGINT, BIGINT, JSONB, public.payment_method, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT
) TO authenticated;

-- 10. Storage Bucket & RLS Support for Admin Payout Slips + User Avatars
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Admins upload payout slips'
  ) THEN
    CREATE POLICY "Admins upload payout slips" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'payment-slips' AND public.fn_my_role() = 'admin'::public.user_role);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Public read avatars'
  ) THEN
    CREATE POLICY "Public read avatars" ON storage.objects
    FOR SELECT TO public
    USING (bucket_id = 'avatars');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users upload own avatars'
  ) THEN
    CREATE POLICY "Users upload own avatars" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users update own avatars'
  ) THEN
    CREATE POLICY "Users update own avatars" ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text)
    WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text);
  END IF;
END $$;

-- 11. Service-role-only helper to bcrypt-hash passwords when Edge Function provisions/updates staff admins
CREATE OR REPLACE FUNCTION public.fn_service_set_user_password(
  p_user_id BIGINT,
  p_password TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_password IS NULL OR length(btrim(p_password)) < 6 THEN
    RAISE EXCEPTION 'Invalid user_id or password' USING ERRCODE = '22023';
  END IF;
  UPDATE public.users
  SET password_hash = extensions.crypt(btrim(p_password), extensions.gen_salt('bf')),
      updated_at = now()
  WHERE id = p_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_set_user_password(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_service_set_user_password(BIGINT, TEXT) TO service_role;
