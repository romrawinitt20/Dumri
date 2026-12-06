-- ============================================================================
-- Migration: 20261206233000_dumri_laundry_security_hardening.sql
-- Purpose:
--   Zero-DROP Security & Financial Integrity Hardening for DUMRI Laundry:
--   1. Additive slip verification columns on public.laundry_orders
--   2. RESTRICTIVE RLS policies (mathematically AND-ed) blocking all raw client
--      INSERT/UPDATE mutations & blocking unverified rider reads
--   3. Spot-lock hardening: active + KYC-verified owner_managed merchants only
--   4. Include laundry fields inside fn_admin_pending_details()
--   5. Server-side Food 7-tier quote, SlipOK bank proof verification gate,
--      internal-only idempotent Rider Wallet crediting (Leg 1 & Leg 2),
--      and trigger-safe ledger sync to public.orders (service_type='parcel' + LD- order_no)
-- Strictly additive & idempotent (ZERO DROP statements).
-- ============================================================================

-- 1) Additive slip verification tracking columns on public.laundry_orders
ALTER TABLE public.laundry_orders
  ADD COLUMN IF NOT EXISTS slip_submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS slip_verify_status text NOT NULL DEFAULT 'none'
    CHECK (slip_verify_status IN ('none', 'pending_admin', 'auto_verified', 'admin_verified', 'rejected')),
  ADD COLUMN IF NOT EXISTS slip_reject_reason text;

CREATE INDEX IF NOT EXISTS idx_laundry_orders_pending_slips
  ON public.laundry_orders (slip_verify_status, updated_at)
  WHERE slip_verify_status = 'pending_admin';

-- 2) Lock down client RLS using AS RESTRICTIVE policies (zero DROP POLICY needed)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'laundry_orders'
      AND policyname = 'Restrict raw laundry order updates to admin'
  ) THEN
    CREATE POLICY "Restrict raw laundry order updates to admin"
      ON public.laundry_orders AS RESTRICTIVE
      FOR UPDATE TO authenticated
      USING (public.fn_my_role() = 'admin'::public.user_role)
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'laundry_orders'
      AND policyname = 'Restrict raw laundry order inserts to admin'
  ) THEN
    CREATE POLICY "Restrict raw laundry order inserts to admin"
      ON public.laundry_orders AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'laundry_orders'
      AND policyname = 'Restrict open laundry order reads to verified active riders'
  ) THEN
    CREATE POLICY "Restrict open laundry order reads to verified active riders"
      ON public.laundry_orders AS RESTRICTIVE
      FOR SELECT TO authenticated
      USING (
        customer_id = public.fn_my_user_id()
        OR merchant_id = public.fn_my_user_id()
        OR leg1_rider_id = public.fn_my_user_id()
        OR leg2_rider_id = public.fn_my_user_id()
        OR public.fn_my_role() = 'admin'::public.user_role
        OR (
          public.fn_my_role() = 'rider'::public.user_role
          AND (leg1_status = 'open' OR leg2_status = 'open')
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
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'laundromat_spots'
      AND policyname = 'Restrict laundromat spot owner forgery'
  ) THEN
    CREATE POLICY "Restrict laundromat spot owner forgery"
      ON public.laundromat_spots AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (
        public.fn_my_role() = 'admin'::public.user_role
        OR (
          public.fn_my_role() = 'merchant'::public.user_role
          AND (
            owner_merchant_id IS NULL
            OR owner_merchant_id = public.fn_my_user_id()
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'laundry_status_logs'
      AND policyname = 'Restrict laundry log inserts to participants'
  ) THEN
    CREATE POLICY "Restrict laundry log inserts to participants"
      ON public.laundry_status_logs AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (
        public.fn_my_role() = 'admin'::public.user_role
        OR (
          actor_user_id = public.fn_my_user_id()
          AND EXISTS (
            SELECT 1
            FROM public.laundry_orders lo
            WHERE lo.id = laundry_order_id
              AND public.fn_my_user_id() IN (
                lo.customer_id,
                lo.merchant_id,
                COALESCE(lo.leg1_rider_id, -1),
                COALESCE(lo.leg2_rider_id, -1)
              )
          )
        )
      );
  END IF;
END $$;

-- 3) Fix Spot-Lock anti-abuse: only ACTIVE & VERIFIED owner_managed accounts can lock a spot
CREATE OR REPLACE FUNCTION public.fn_check_laundromat_spot_lock(
  p_lat numeric,
  p_lng numeric,
  p_spot_id bigint DEFAULT NULL
)
RETURNS TABLE(
  locked boolean,
  spot_id bigint,
  spot_name text,
  owner_merchant_id bigint
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    true AS locked,
    ls.id AS spot_id,
    ls.name AS spot_name,
    ls.owner_merchant_id
  FROM public.laundromat_spots ls
  JOIN public.users u ON u.id = ls.owner_merchant_id
  JOIN public.merchant_profiles mp ON mp.user_id = ls.owner_merchant_id
  WHERE ls.is_active = true
    AND ls.management_mode = 'owner_managed'
    AND ls.owner_merchant_id IS NOT NULL
    AND u.status = 'active'::public.user_status
    AND mp.is_verified = true
    AND mp.business_type = 'laundry'
    AND (
      (p_spot_id IS NOT NULL AND ls.id = p_spot_id)
      OR (
        p_lat IS NOT NULL AND p_lng IS NOT NULL
        AND abs(ls.lat - p_lat) < 0.00075
        AND abs(ls.lng - p_lng) < 0.00075
      )
    )
  LIMIT 1;
$function$;

-- 4) Include laundry fields in fn_admin_pending_details() for KYC badges & audit
CREATE OR REPLACE FUNCTION public.fn_admin_pending_details()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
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
          'tax_branch_code', m.tax_branch_code,
          'business_type', COALESCE(m.business_type, 'food'),
          'laundry_provider_mode', m.laundry_provider_mode,
          'laundromat_spot_id', m.laundromat_spot_id,
          'detergent_sachet_price', COALESCE(m.detergent_sachet_price, 5),
          'softener_sachet_price', COALESCE(m.softener_sachet_price, 5),
          'laundry_supports_fold', COALESCE(m.laundry_supports_fold, true)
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

-- 5) Server-side Food 7-tier delivery fee (100% parity with src/utils/pricing.ts)
CREATE OR REPLACE FUNCTION public.fn_laundry_calc_food_delivery_fee(p_distance_km numeric)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_d numeric := GREATEST(0, COALESCE(p_distance_km, 0));
  v_meters numeric;
BEGIN
  IF v_d <= 1.0 THEN
    RETURN 15;
  ELSIF v_d <= 1.5 THEN
    v_meters := ROUND((v_d - 1.0) * 1000.0);
    RETURN LEAST(20, 15 + CEIL(v_meters / 100.0)::integer);
  ELSIF v_d <= 2.5 THEN
    v_meters := ROUND((v_d - 1.5) * 1000.0);
    RETURN LEAST(25, 20 + CEIL(v_meters / 200.0)::integer);
  ELSIF v_d <= 5.0 THEN
    v_meters := ROUND((v_d - 2.5) * 1000.0);
    RETURN LEAST(30, 25 + CEIL(v_meters / 500.0)::integer);
  ELSIF v_d <= 10.0 THEN
    RETURN 30 + (CEIL(v_d - 5.0)::integer * 5);
  ELSIF v_d <= 15.0 THEN
    RETURN 55 + (CEIL(v_d - 10.0)::integer * 7);
  ELSE
    RETURN 90 + (CEIL(v_d - 15.0)::integer * 10);
  END IF;
END;
$function$;

-- Internal helper: Haversine distance in km (rounded to 1 decimal place >= 0.5 km)
CREATE OR REPLACE FUNCTION public.fn_laundry_haversine_km(
  p_lat1 numeric,
  p_lng1 numeric,
  p_lat2 numeric,
  p_lng2 numeric
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_r numeric := 6371.0;
  v_dlat double precision;
  v_dlng double precision;
  v_a double precision;
  v_c double precision;
  v_dist numeric;
BEGIN
  IF p_lat1 IS NULL OR p_lng1 IS NULL OR p_lat2 IS NULL OR p_lng2 IS NULL THEN
    RETURN 1.0;
  END IF;
  v_dlat := radians((p_lat2 - p_lat1)::double precision);
  v_dlng := radians((p_lng2 - p_lng1)::double precision);
  v_a := power(sin(v_dlat / 2.0), 2) + cos(radians(p_lat1::double precision)) * cos(radians(p_lat2::double precision)) * power(sin(v_dlng / 2.0), 2);
  v_c := 2.0 * atan2(sqrt(v_a), sqrt(GREATEST(0.0, 1.0 - v_a)));
  v_dist := ROUND((v_r * v_c)::numeric, 1);
  RETURN GREATEST(0.5, LEAST(100.0, v_dist));
END;
$function$;

-- Internal helper: Read platform_finance_settings_v1 from app_settings
CREATE OR REPLACE FUNCTION public.fn_laundry_platform_settings()
RETURNS TABLE(
  wash_dry_fee numeric,
  wash_dry_fold_fee numeric,
  platform_fee numeric,
  overweight_per_kg numeric
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_raw text;
  v_json jsonb := '{}'::jsonb;
BEGIN
  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = 'platform_finance_settings_v1'
  LIMIT 1;

  IF v_raw IS NOT NULL AND btrim(v_raw) <> '' THEN
    BEGIN
      v_json := v_raw::jsonb;
    EXCEPTION WHEN OTHERS THEN
      v_json := '{}'::jsonb;
    END;
  END IF;

  wash_dry_fee := GREATEST(0, COALESCE((v_json->>'laundry_wash_dry_fee')::numeric, 20));
  wash_dry_fold_fee := GREATEST(0, COALESCE((v_json->>'laundry_wash_dry_fold_fee')::numeric, 30));
  platform_fee := GREATEST(0, COALESCE((v_json->>'laundry_platform_fee')::numeric, 2));
  overweight_per_kg := GREATEST(0, COALESCE((v_json->>'laundry_overweight_per_kg')::numeric, 5));
  RETURN NEXT;
END;
$function$;

-- 6) Atomic Idempotent Rider Wallet Credit Helper (INTERNAL TX GUARDED!)
CREATE OR REPLACE FUNCTION public.fn_credit_laundry_rider_wallet(
  p_rider_id bigint,
  p_laundry_order_id bigint,
  p_leg text,
  p_amount numeric,
  p_order_no text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_ref text;
  v_amt numeric(12,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_new_bal numeric(12,2);
BEGIN
  IF current_setting('dumri.internal_laundry_tx', true) IS DISTINCT FROM '1'
     AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้เรียกใช้ฟังก์ชันเครดิตกระเป๋าไรเดอร์โดยตรง' USING ERRCODE = '42501';
  END IF;

  IF p_rider_id IS NULL OR v_amt <= 0 THEN
    RETURN;
  END IF;

  v_ref := 'laundry_' || p_leg || '_payout_' || p_laundry_order_id::text;

  IF EXISTS (
    SELECT 1 FROM public.rider_wallet_transactions
    WHERE rider_id = p_rider_id AND external_reference = v_ref
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.rider_wallet_accounts (rider_id, balance)
  VALUES (p_rider_id, 0)
  ON CONFLICT (rider_id) DO NOTHING;

  UPDATE public.rider_wallet_accounts
  SET balance = ROUND(balance + v_amt, 2),
      updated_at = now()
  WHERE rider_id = p_rider_id
  RETURNING balance INTO v_new_bal;

  INSERT INTO public.rider_wallet_transactions (
    rider_id,
    transaction_type,
    amount,
    balance_after,
    description,
    created_by,
    external_reference
  ) VALUES (
    p_rider_id,
    'laundry_delivery_payout',
    v_amt,
    v_new_bal,
    CASE WHEN p_leg = 'leg1'
      THEN 'ค่ารอบซัก-อบผ้า ขา 1 (รับผ้า) #' || COALESCE(p_order_no, p_laundry_order_id::text)
      ELSE 'ค่ารอบซัก-อบผ้า ขา 2 (ส่งคืน) #' || COALESCE(p_order_no, p_laundry_order_id::text)
    END,
    p_rider_id,
    v_ref
  );
END;
$function$;

-- 7) Trigger-safe & T+1-accurate sync from completed laundry_orders into public.orders
CREATE OR REPLACE FUNCTION public.fn_sync_laundry_order_to_merchant_ledger(p_laundry_order_id bigint)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_lo public.laundry_orders%ROWTYPE;
  v_uid bigint;
  v_role public.user_role;
  v_order_id bigint;
  v_subtotal numeric(10,2);
  v_delivery integer;
  v_ledger_rider_payout integer;
BEGIN
  v_uid := public.fn_my_user_id();
  v_role := public.fn_my_role();

  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนบันทึกบัญชีออเดอร์' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_laundry_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้า #% ในระบบ', p_laundry_order_id;
  END IF;

  IF v_role <> 'admin'::public.user_role
     AND v_uid NOT IN (
       v_lo.customer_id,
       v_lo.merchant_id,
       COALESCE(v_lo.leg1_rider_id, -1),
       COALESCE(v_lo.leg2_rider_id, -1)
     ) THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์บันทึกบัญชีออเดอร์ซัก-อบผ้านี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.status <> 'completed' OR v_lo.payment_status <> 'paid' THEN
    RETURN v_lo.ledger_order_id;
  END IF;

  PERFORM set_config('dumri.internal_laundry_tx', '1', true);

  IF v_lo.leg1_rider_id IS NOT NULL THEN
    PERFORM public.fn_credit_laundry_rider_wallet(v_lo.leg1_rider_id, v_lo.id, 'leg1', v_lo.leg1_delivery_fee, v_lo.order_no);
  END IF;
  IF v_lo.leg2_rider_id IS NOT NULL THEN
    PERFORM public.fn_credit_laundry_rider_wallet(v_lo.leg2_rider_id, v_lo.id, 'leg2', v_lo.leg2_delivery_fee, v_lo.order_no);
  END IF;

  v_subtotal := COALESCE(v_lo.wash_coin_fee, 0) + COALESCE(v_lo.dry_coin_fee, 0) + COALESCE(v_lo.sachet_total, 0) + COALESCE(v_lo.service_fee, 0);
  v_delivery := COALESCE(v_lo.leg1_delivery_fee, 0)::integer + COALESCE(v_lo.leg2_delivery_fee, 0)::integer;
  v_ledger_rider_payout := CASE
    WHEN v_lo.leg1_rider_id IS NOT NULL AND v_lo.leg1_rider_id = v_lo.leg2_rider_id THEN v_delivery
    WHEN v_lo.leg2_rider_id IS NOT NULL THEN COALESCE(v_lo.leg2_delivery_fee, 0)::integer
    ELSE COALESCE(v_lo.leg1_delivery_fee, 0)::integer
  END;

  IF v_lo.ledger_order_id IS NOT NULL THEN
    UPDATE public.orders
    SET
      status = 'delivered'::public.order_status,
      payment_method = 'promptpay'::public.payment_method,
      payment_status = 'paid'::public.payment_status,
      subtotal = v_subtotal,
      delivery_fee = v_delivery,
      platform_fee = COALESCE(v_lo.customer_platform_fee, 2)::integer,
      merchant_platform_fee = COALESCE(v_lo.merchant_platform_fee, 2),
      total_amount = COALESCE(v_lo.total_amount, v_subtotal + v_delivery + COALESCE(v_lo.customer_platform_fee, 2)),
      gp_percent = 0,
      gp_amount = 0,
      gp_excluded = true,
      gp_exclusion_reason = 'DUMRI Laundry GP 0% pass-through',
      merchant_payout = COALESCE(v_lo.merchant_payout, GREATEST(0, v_subtotal - COALESCE(v_lo.merchant_platform_fee, 2))),
      rider_payout = v_ledger_rider_payout,
      delivered_at = COALESCE(v_lo.completed_at, now())
    WHERE id = v_lo.ledger_order_id;
    RETURN v_lo.ledger_order_id;
  END IF;

  -- Insert using service_type='parcel' (validates orders_service_type_check without DROP)
  -- and order_no='LD-...' + gp_exclusion_reason='DUMRI Laundry GP 0% pass-through'
  INSERT INTO public.orders (
    order_no,
    customer_id,
    merchant_id,
    rider_id,
    status,
    pickup_lat,
    pickup_lng,
    pickup_address,
    drop_lat,
    drop_lng,
    drop_address,
    contact_phone,
    distance_km,
    pricing_version,
    delivery_fee,
    subtotal,
    platform_fee,
    merchant_platform_fee,
    total_amount,
    gp_percent,
    gp_amount,
    gp_excluded,
    gp_exclusion_reason,
    merchant_payout,
    rider_payout,
    payment_method,
    payment_status,
    service_type,
    delivery_mode,
    placed_at,
    picked_up_at
  ) VALUES (
    v_lo.order_no,
    v_lo.customer_id,
    v_lo.merchant_id,
    COALESCE(v_lo.leg2_rider_id, v_lo.leg1_rider_id),
    'delivering'::public.order_status,
    v_lo.shop_lat,
    v_lo.shop_lng,
    COALESCE(NULLIF(v_lo.shop_address, ''), v_lo.shop_name, 'จุดซักผ้า'),
    v_lo.pickup_lat,
    v_lo.pickup_lng,
    COALESCE(NULLIF(v_lo.pickup_address, ''), 'ที่อยู่ลูกค้า'),
    COALESCE(v_lo.customer_phone, ''),
    COALESCE(v_lo.distance_km, 0),
    1,
    v_delivery,
    v_subtotal,
    COALESCE(v_lo.customer_platform_fee, 2)::integer,
    COALESCE(v_lo.merchant_platform_fee, 2),
    COALESCE(v_lo.total_amount, v_subtotal + v_delivery + COALESCE(v_lo.customer_platform_fee, 2)),
    0,
    0,
    true,
    'DUMRI Laundry GP 0% pass-through',
    COALESCE(v_lo.merchant_payout, GREATEST(0, v_subtotal - COALESCE(v_lo.merchant_platform_fee, 2))),
    v_ledger_rider_payout,
    'promptpay'::public.payment_method,
    'unpaid'::public.payment_status,
    'parcel',
    'delivery',
    v_lo.created_at,
    COALESCE(v_lo.paid_at, v_lo.created_at)
  )
  RETURNING id INTO v_order_id;

  UPDATE public.orders
  SET
    payment_status = 'paid'::public.payment_status,
    status = 'delivered'::public.order_status,
    delivered_at = COALESCE(v_lo.completed_at, now())
  WHERE id = v_order_id;

  UPDATE public.laundry_orders
  SET ledger_order_id = v_order_id, updated_at = now()
  WHERE id = p_laundry_order_id;

  RETURN v_order_id;
END;
$function$;

-- 8) State-Machine RPC #1: Create Laundry Order (100% server-computed totals)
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
  p_customer_note text DEFAULT NULL
)
RETURNS public.laundry_orders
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
  IF btrim(COALESCE(p_basket_photo_url, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปตะกร้าผ้าจริงก่อนส่งคำสั่งซัก' USING ERRCODE = '22023';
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
    COALESCE(mp.detergent_sachet_price, 5) AS detergent_sachet_price,
    COALESCE(mp.softener_sachet_price, 5) AS softener_sachet_price,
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
    v_wash_price := v_tier.wash_price;
    v_wash_min := GREATEST(5, v_tier.wash_duration_min);
    v_dry_price := v_tier.dry_price;
    v_dry_min := GREATEST(5, v_tier.dry_duration_min);
  ELSE
    CASE p_estimated_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25;
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35;
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40;
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30;
    END CASE;
  END IF;

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_distance_km := public.fn_laundry_haversine_km(v_mp.eff_lat, v_mp.eff_lng, p_pickup_lat, p_pickup_lng);
  v_safe_weight := ROUND(p_estimated_weight_kg, 2);
  v_overweight_kg := CASE WHEN v_safe_weight > 20 THEN CEIL(v_safe_weight - 20) ELSE 0 END;
  v_overweight_fee := (v_overweight_kg * v_settings.overweight_per_kg)::integer;
  v_base_leg_fee := public.fn_laundry_calc_food_delivery_fee(v_distance_km);
  v_leg1_fee := v_base_leg_fee + v_overweight_fee;
  v_leg2_fee := v_base_leg_fee + v_overweight_fee;

  v_sachet_total := ROUND(
    (COALESCE(p_detergent_qty, 0) * v_mp.detergent_sachet_price) +
    (COALESCE(p_softener_qty, 0) * v_mp.softener_sachet_price),
    2
  );
  v_service_fee := CASE
    WHEN p_service_mode = 'wash_dry_fold' THEN v_settings.wash_dry_fold_fee
    ELSE v_settings.wash_dry_fee
  END;

  v_total := ROUND(v_wash_price + v_dry_price + v_sachet_total + v_service_fee + v_leg1_fee + v_leg2_fee + v_settings.platform_fee, 2);
  v_merchant_payout := GREATEST(0, ROUND(v_wash_price + v_dry_price + v_sachet_total + v_service_fee - v_settings.platform_fee, 2));

  v_order_no := 'LD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' ||
    lpad((floor(random() * 9000 + 1000))::integer::text, 4, '0') ||
    upper(substr(md5(clock_timestamp()::text || v_uid::text), 1, 2));

  INSERT INTO public.laundry_orders (
    order_no,
    customer_id,
    merchant_id,
    laundromat_spot_id,
    status,
    customer_name,
    customer_phone,
    pickup_address,
    pickup_lat,
    pickup_lng,
    shop_name,
    shop_address,
    shop_lat,
    shop_lng,
    distance_km,
    estimated_weight_kg,
    estimated_tier_code,
    service_mode,
    detergent_qty,
    softener_qty,
    detergent_unit_price,
    softener_unit_price,
    wash_coin_fee,
    dry_coin_fee,
    sachet_total,
    service_fee,
    overweight_kg,
    leg1_delivery_fee,
    leg2_delivery_fee,
    customer_platform_fee,
    merchant_platform_fee,
    total_amount,
    merchant_payout,
    payment_method,
    payment_status,
    wash_duration_min,
    dry_duration_min,
    basket_photo_url,
    pocket_checked,
    leg1_status,
    leg2_status,
    customer_note
  ) VALUES (
    v_order_no,
    v_uid,
    p_merchant_id,
    v_mp.laundromat_spot_id,
    'pending_washer',
    COALESCE(btrim(p_customer_name), 'ลูกค้า DUMRI'),
    COALESCE(btrim(p_customer_phone), ''),
    COALESCE(NULLIF(btrim(p_pickup_address), ''), 'ที่อยู่ลูกค้า'),
    p_pickup_lat,
    p_pickup_lng,
    COALESCE(v_mp.shop_name, 'บริการรับซัก-อบผ้า'),
    COALESCE(v_mp.address_text, ''),
    v_mp.eff_lat,
    v_mp.eff_lng,
    v_distance_km,
    v_safe_weight,
    p_estimated_tier_code,
    p_service_mode,
    COALESCE(p_detergent_qty, 0),
    COALESCE(p_softener_qty, 0),
    v_mp.detergent_sachet_price,
    v_mp.softener_sachet_price,
    v_wash_price,
    v_dry_price,
    v_sachet_total,
    v_service_fee,
    v_overweight_kg,
    v_leg1_fee,
    v_leg2_fee,
    v_settings.platform_fee,
    v_settings.platform_fee,
    v_total,
    v_merchant_payout,
    'promptpay',
    'awaiting_inspection',
    v_wash_min,
    v_dry_min,
    btrim(p_basket_photo_url),
    true,
    'waiting',
    'waiting',
    NULLIF(btrim(COALESCE(p_customer_note, '')), '')
  )
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    v_out.id,
    'pending_washer',
    v_uid,
    'customer',
    'ลูกค้าส่งคำสั่งซัก-อบผ้า (~' || v_safe_weight::text || ' กก.) พร้อมรูปตะกร้า',
    v_out.basket_photo_url
  );

  RETURN v_out;
END;
$function$;

-- 9) State-Machine RPC #2: Cancel Laundry Order (before merchant accepts, or admin)
CREATE OR REPLACE FUNCTION public.fn_laundry_cancel_order(
  p_order_id bigint,
  p_reason text DEFAULT NULL
)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_lo public.laundry_orders%ROWTYPE;
  v_actor_type text;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้า #% ในระบบ', p_order_id;
  END IF;

  IF v_lo.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'ออเดอร์นี้ปิดงานหรือถูกยกเลิกไปแล้ว' USING ERRCODE = '23514';
  END IF;

  IF v_role = 'admin'::public.user_role THEN
    v_actor_type := 'admin';
  ELSIF v_uid = v_lo.customer_id THEN
    IF v_lo.status <> 'pending_washer' THEN
      RAISE EXCEPTION 'ไม่สามารถยกเลิกได้เนื่องจากพาร์ทเนอร์รับงานไปแล้ว (ยกเลิกได้ก่อนร้านรับออเดอร์เท่านั้น)' USING ERRCODE = '23514';
    END IF;
    v_actor_type := 'customer';
  ELSIF v_uid = v_lo.merchant_id THEN
    IF v_lo.status <> 'pending_washer' THEN
      RAISE EXCEPTION 'ไม่สามารถปฏิเสธงานหลังจากกดรับงานแล้ว กรุณาติดต่อศูนย์ช่วยเหลือแอดมิน' USING ERRCODE = '23514';
    END IF;
    v_actor_type := 'merchant';
  ELSE
    RAISE EXCEPTION 'ไม่มีสิทธิ์ยกเลิกคำสั่งซัก-อบผ้านี้' USING ERRCODE = '42501';
  END IF;

  UPDATE public.laundry_orders
  SET
    status = 'cancelled',
    leg1_status = CASE WHEN leg1_status IN ('waiting', 'open') THEN 'cancelled' ELSE leg1_status END,
    leg2_status = CASE WHEN leg2_status IN ('waiting', 'open') THEN 'cancelled' ELSE leg2_status END,
    cancel_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'ยกเลิกก่อนรับออเดอร์'),
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id,
    'cancelled',
    v_uid,
    v_actor_type,
    COALESCE(NULLIF(btrim(p_reason), ''), 'ยกเลิกคำสั่งซัก-อบผ้า')
  );

  RETURN v_out;
END;
$function$;

-- 10) State-Machine RPC #3: Merchant Accept Laundry Order
CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_accept(p_order_id bigint)
RETURNS public.laundry_orders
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

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.merchant_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้าสำหรับพาร์ทเนอร์นี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.status <> 'pending_washer' THEN
    RAISE EXCEPTION 'ออเดอร์นี้ไม่ได้อยู่ในสถานะรอรับงานแล้ว' USING ERRCODE = '23514';
  END IF;

  UPDATE public.laundry_orders
  SET
    status = 'pickup_in_progress',
    leg1_status = 'open',
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id,
    'pickup_in_progress',
    v_uid,
    'merchant',
    'พาร์ทเนอร์รับงานแล้ว กำลังประกาศหาไรเดอร์ขาที่ 1 ไปรับผ้า'
  );

  RETURN v_out;
END;
$function$;

-- 11) State-Machine RPC #4: Atomic Rider Leg Accept (max 3 concurrent across food+ride+laundry)
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_accept_leg(
  p_order_id bigint,
  p_leg text
)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_active_orders integer := 0;
  v_active_laundry integer := 0;
  v_lo public.laundry_orders%ROWTYPE;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL OR v_role <> 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่ผ่านการยืนยันแล้วเท่านั้นที่รับงานได้' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    JOIN public.rider_profiles rp ON rp.user_id = u.id
    WHERE u.id = v_uid AND u.status = 'active'::public.user_status AND rp.is_verified = true
  ) THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ของคุณยังไม่เปิดใช้งานหรือยังไม่ผ่าน KYC' USING ERRCODE = '42501';
  END IF;

  IF p_leg NOT IN ('leg1', 'leg2') THEN
    RAISE EXCEPTION 'ระบุขาจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*) INTO v_active_orders
  FROM public.orders
  WHERE rider_id = v_uid
    AND status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status);

  SELECT COUNT(*) INTO v_active_laundry
  FROM public.laundry_orders
  WHERE status NOT IN ('completed', 'cancelled')
    AND (
      (leg1_rider_id = v_uid AND leg1_status IN ('assigned', 'picked_up'))
      OR (leg2_rider_id = v_uid AND leg2_status IN ('assigned', 'picked_up'))
    );

  IF (v_active_orders + v_active_laundry) >= 3 THEN
    RAISE EXCEPTION 'คิวงานของคุณเต็ม 3/3 งานแล้ว กรุณาปิดงานปัจจุบันก่อนรับงานใหม่' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้า #% ในระบบ', p_order_id;
  END IF;

  IF p_leg = 'leg1' THEN
    IF v_lo.status <> 'pickup_in_progress' OR v_lo.leg1_status <> 'open' OR v_lo.leg1_rider_id IS NOT NULL THEN
      RAISE EXCEPTION 'งานขาที่ 1 ถูกรับไปแล้วหรือไม่อยู่ในสถานะเปิดรับ' USING ERRCODE = '23514';
    END IF;
    UPDATE public.laundry_orders
    SET leg1_rider_id = v_uid, leg1_status = 'assigned', updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note
    ) VALUES (
      p_order_id, 'pickup_in_progress', v_uid, 'rider', 'ไรเดอร์ขา 1 รับงานไปรับตะกร้าผ้าแล้ว'
    );
    RETURN v_out;
  END IF;

  IF v_lo.status <> 'ready_for_return' OR v_lo.leg2_status <> 'open' OR v_lo.leg2_rider_id IS NOT NULL OR v_lo.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'งานขาที่ 2 ถูกรับไปแล้วหรือยังไม่พร้อมส่ง' USING ERRCODE = '23514';
  END IF;

  UPDATE public.laundry_orders
  SET leg2_rider_id = v_uid, leg2_status = 'assigned', status = 'returning', updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id, 'returning', v_uid, 'rider', 'ไรเดอร์ขา 2 รับงานส่งผ้าสะอาดคืนลูกค้าแล้ว'
  );

  RETURN v_out;
END;
$function$;

-- 12) State-Machine RPC #5: Rider Leg 1 Pickup Proof
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg1_pickup(
  p_order_id bigint,
  p_photo_url text
)
RETURNS public.laundry_orders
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
  IF btrim(COALESCE(p_photo_url, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปหลักฐานรับผ้าจากลูกค้าก่อน' USING ERRCODE = '22023';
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

-- 13) State-Machine RPC #6: Rider Leg 1 Dropoff at Laundromat Proof
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg1_dropoff(
  p_order_id bigint,
  p_photo_url text
)
RETURNS public.laundry_orders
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
  IF btrim(COALESCE(p_photo_url, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปส่งมอบผ้าถึงจุดซักก่อน' USING ERRCODE = '22023';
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

-- 14) State-Machine RPC #7: Washer Confirm-Before-Wash Real Weight & Drum -> Server Quote
CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_request_qr(
  p_order_id bigint,
  p_actual_weight_kg numeric,
  p_actual_tier_code text
)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_tier record;
  v_settings record;
  v_wash_price numeric(10,2);
  v_wash_min integer;
  v_dry_price numeric(10,2);
  v_dry_min integer;
  v_safe_weight numeric(6,2);
  v_overweight_kg numeric(6,2);
  v_overweight_fee integer;
  v_base_leg_fee integer;
  v_leg1_fee numeric(10,2);
  v_leg2_fee numeric(10,2);
  v_total numeric(10,2);
  v_merchant_payout numeric(10,2);
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;
  IF p_actual_weight_kg IS NULL OR p_actual_weight_kg <= 0 OR p_actual_weight_kg > 100 THEN
    RAISE EXCEPTION 'น้ำหนักผ้าจริงต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.merchant_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้าสำหรับพาร์ทเนอร์นี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.status <> 'received_inspecting_payment'
     OR v_lo.payment_status NOT IN ('awaiting_inspection', 'awaiting_qr_payment')
     OR v_lo.slip_verify_status = 'pending_admin' THEN
    RAISE EXCEPTION 'ไม่สามารถแก้ไขขนาดถังได้หลังลูกค้าแนบสลิปหรือชำระเงินแล้ว' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_tier
  FROM public.laundry_machine_tiers t
  WHERE t.merchant_id = v_uid
    AND t.tier_code = p_actual_tier_code
    AND t.is_active = true
  LIMIT 1;

  IF FOUND THEN
    v_wash_price := v_tier.wash_price;
    v_wash_min := GREATEST(5, v_tier.wash_duration_min);
    v_dry_price := v_tier.dry_price;
    v_dry_min := GREATEST(5, v_tier.dry_duration_min);
  ELSE
    CASE p_actual_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25;
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35;
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40;
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30;
    END CASE;
  END IF;

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_safe_weight := ROUND(p_actual_weight_kg, 2);
  v_overweight_kg := CASE WHEN v_safe_weight > 20 THEN CEIL(v_safe_weight - 20) ELSE 0 END;
  v_overweight_fee := (v_overweight_kg * v_settings.overweight_per_kg)::integer;
  v_base_leg_fee := public.fn_laundry_calc_food_delivery_fee(v_lo.distance_km);
  v_leg1_fee := v_base_leg_fee + v_overweight_fee;
  v_leg2_fee := v_base_leg_fee + v_overweight_fee;

  v_total := ROUND(
    v_wash_price + v_dry_price + COALESCE(v_lo.sachet_total, 0) + COALESCE(v_lo.service_fee, 20)
    + v_leg1_fee + v_leg2_fee + COALESCE(v_lo.customer_platform_fee, 2),
    2
  );
  v_merchant_payout := GREATEST(
    0,
    ROUND(v_wash_price + v_dry_price + COALESCE(v_lo.sachet_total, 0) + COALESCE(v_lo.service_fee, 20) - COALESCE(v_lo.merchant_platform_fee, 2), 2)
  );

  UPDATE public.laundry_orders
  SET
    actual_weight_kg = v_safe_weight,
    actual_tier_code = p_actual_tier_code,
    wash_coin_fee = v_wash_price,
    dry_coin_fee = v_dry_price,
    wash_duration_min = v_wash_min,
    dry_duration_min = v_dry_min,
    overweight_kg = v_overweight_kg,
    leg1_delivery_fee = v_leg1_fee,
    leg2_delivery_fee = v_leg2_fee,
    total_amount = v_total,
    merchant_payout = v_merchant_payout,
    payment_status = 'awaiting_qr_payment',
    slip_verify_status = 'none',
    slip_reject_reason = NULL,
    qr_requested_at = now(),
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id,
    'received_inspecting_payment',
    v_uid,
    'merchant',
    'ตรวจน้ำหนักจริง ' || v_safe_weight::text || ' กก. (ถัง ' || p_actual_tier_code || ') ยอดสุทธิ ฿' || v_total::text || ' ส่ง PromptPay QR ให้ลูกค้าแล้ว'
  );

  RETURN v_out;
END;
$function$;

-- 15) State-Machine RPC #8: Submit PromptPay Slip (FAIL-CLOSED against verified_standalone_slips!)
CREATE OR REPLACE FUNCTION public.fn_laundry_submit_payment_proof(
  p_order_id bigint,
  p_slip_url text
)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_bank_verified boolean := false;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนชำระเงิน' USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_slip_url, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาแนบรูปสลิปการโอน PromptPay ก่อนยืนยัน' USING ERRCODE = '22023';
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
      payment_slip_url = btrim(p_slip_url),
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
    payment_slip_url = btrim(p_slip_url),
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

  RETURN v_out;
END;
$function$;

-- 16) State-Machine RPC #9 & #10: Admin Pending Laundry Slips + Admin Verify Laundry Payment
CREATE OR REPLACE FUNCTION public.fn_admin_list_pending_laundry_payments(p_limit integer DEFAULT 50)
RETURNS SETOF public.laundry_orders
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('payments.verify');
  RETURN QUERY
  SELECT *
  FROM public.laundry_orders
  WHERE slip_verify_status = 'pending_admin'
    AND payment_status = 'awaiting_qr_payment'
    AND status = 'received_inspecting_payment'
  ORDER BY COALESCE(slip_submitted_at, updated_at) ASC, id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_laundry_payment(
  p_order_id bigint,
  p_approve boolean,
  p_note text DEFAULT NULL
)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_uid bigint := public.fn_assert_admin_permission('payments.verify');
  v_lo public.laundry_orders%ROWTYPE;
  v_reject_note text;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF v_admin_uid IS NULL THEN
    RAISE EXCEPTION 'ต้องเป็นแอดมินที่มีสิทธิ์ตรวจสลิปเท่านั้น' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้า #% ในระบบ', p_order_id;
  END IF;

  IF v_lo.slip_verify_status <> 'pending_admin' THEN
    RAISE EXCEPTION 'รายการสลิปนี้ถูกตรวจสอบไปแล้วหรือไม่อยู่ในสถานะรอตรวจ' USING ERRCODE = '23514';
  END IF;

  IF COALESCE(p_approve, false) THEN
    PERFORM set_config('dumri.internal_laundry_tx', '1', true);

    UPDATE public.laundry_orders
    SET
      payment_status = 'paid',
      slip_verify_status = 'admin_verified',
      slip_reject_reason = NULL,
      paid_at = now(),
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

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note
    ) VALUES (
      p_order_id,
      'waiting_machine',
      v_admin_uid,
      'admin',
      'แอดมินยืนยันสลิปชำระเงินเรียบร้อย (โอนค่ารอบไรเดอร์ขา 1 แล้ว) พร้อมนำผ้าเข้าเครื่อง'
    );
    RETURN v_out;
  END IF;

  v_reject_note := COALESCE(NULLIF(btrim(p_note), ''), 'สลิปไม่ผ่านการตรวจสอบ กรุณาแนบสลิป PromptPay ที่ถูกต้องใหม่อีกครั้ง');

  UPDATE public.laundry_orders
  SET
    payment_status = 'awaiting_qr_payment',
    slip_verify_status = 'rejected',
    slip_reject_reason = v_reject_note,
    payment_slip_url = NULL,
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id,
    'received_inspecting_payment',
    v_admin_uid,
    'admin',
    v_reject_note
  );

  RETURN v_out;
END;
$function$;

-- 17) State-Machine RPC #11: Merchant Wash / Dry / Extend / Ready-for-Return Stages
CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_stage(
  p_order_id bigint,
  p_action text,
  p_photo_url text DEFAULT NULL,
  p_extra_min integer DEFAULT 10
)
RETURNS public.laundry_orders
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
    RETURN v_out;
  ELSE
    RAISE EXCEPTION 'คำสั่งเปลี่ยนสถานะไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
END;
$function$;

-- 18) State-Machine RPC #12: Rider Leg 2 Delivery Proof + Atomic Wallet Credit + Ledger Sync
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg2_deliver(
  p_order_id bigint,
  p_photo_url text
)
RETURNS public.laundry_orders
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
  IF btrim(COALESCE(p_photo_url, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปส่งมอบผ้าถึงมือลูกค้าก่อนปิดงาน' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.leg2_rider_id <> v_uid OR v_lo.status <> 'returning' OR v_lo.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'ไม่พบงานส่งผ้าคืนขา 2 ที่พร้อมปิดงาน' USING ERRCODE = '23514';
  END IF;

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
