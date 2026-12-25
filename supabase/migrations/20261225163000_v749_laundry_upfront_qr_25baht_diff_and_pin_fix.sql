-- ============================================================================
-- Migration: v7.49 DUMRI Laundry Upfront Drum Selection, Immediate PromptPay QR,
--            25฿/35฿ Service Fee + 2฿ Washer Platform Fee, Extra-Weight Difference QR,
--            and Partner Registration Unpinned Sentinel (0, 0)
-- ============================================================================

-- 1. Upgrade live platform_finance_settings_v1 defaults for Laundry (25฿ wash_dry / 35฿ wash_dry_fold / 2฿ platform fee)
DO $$
DECLARE
  v_raw text;
  v_json jsonb := '{}'::jsonb;
BEGIN
  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = 'platform_finance_settings_v1'
  FOR UPDATE;

  IF FOUND AND v_raw IS NOT NULL AND btrim(v_raw) <> '' THEN
    BEGIN
      v_json := v_raw::jsonb;
    EXCEPTION WHEN OTHERS THEN
      v_json := '{}'::jsonb;
    END;

    IF COALESCE((v_json->>'laundry_wash_dry_fee')::numeric, 20) <= 20 THEN
      v_json := jsonb_set(v_json, '{laundry_wash_dry_fee}', '25'::jsonb, true);
    END IF;
    IF COALESCE((v_json->>'laundry_wash_dry_fold_fee')::numeric, 30) <= 30 THEN
      v_json := jsonb_set(v_json, '{laundry_wash_dry_fold_fee}', '35'::jsonb, true);
    END IF;
    IF v_json->>'laundry_platform_fee' IS NULL THEN
      v_json := jsonb_set(v_json, '{laundry_platform_fee}', '2'::jsonb, true);
    END IF;
    IF v_json->>'laundry_overweight_per_kg' IS NULL THEN
      v_json := jsonb_set(v_json, '{laundry_overweight_per_kg}', '5'::jsonb, true);
    END IF;

    UPDATE public.app_settings
    SET value = v_json::text
    WHERE key = 'platform_finance_settings_v1';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_laundry_platform_settings()
RETURNS TABLE(wash_dry_fee numeric, wash_dry_fold_fee numeric, platform_fee numeric, overweight_per_kg numeric)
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

  wash_dry_fee := GREATEST(0, COALESCE((v_json->>'laundry_wash_dry_fee')::numeric, 25));
  wash_dry_fold_fee := GREATEST(0, COALESCE((v_json->>'laundry_wash_dry_fold_fee')::numeric, 35));
  platform_fee := GREATEST(0, COALESCE((v_json->>'laundry_platform_fee')::numeric, 2));
  overweight_per_kg := GREATEST(0, COALESCE((v_json->>'laundry_overweight_per_kg')::numeric, 5));
  RETURN NEXT;
END;
$function$;

-- 2. Add Extra-Weight / Difference QR columns to public.laundry_orders
ALTER TABLE public.laundry_orders
  ALTER COLUMN service_fee SET DEFAULT 25,
  ALTER COLUMN payment_status SET DEFAULT 'awaiting_qr_payment';

ALTER TABLE public.laundry_orders
  ADD COLUMN IF NOT EXISTS paid_amount numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_charge_amount numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_charge_manual_fee numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_charge_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS extra_charge_note text,
  ADD COLUMN IF NOT EXISTS extra_charge_slip_url text,
  ADD COLUMN IF NOT EXISTS extra_charge_reject_reason text,
  ADD COLUMN IF NOT EXISTS extra_charge_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS extra_charge_paid_at timestamptz;

ALTER TABLE public.laundry_orders
  DROP CONSTRAINT IF EXISTS laundry_orders_extra_charge_status_check;

ALTER TABLE public.laundry_orders
  ADD CONSTRAINT laundry_orders_extra_charge_status_check
  CHECK (extra_charge_status = ANY (ARRAY['none'::text, 'awaiting_qr'::text, 'pending_admin'::text, 'paid'::text, 'rejected'::text]));

UPDATE public.laundry_orders
SET paid_amount = total_amount
WHERE payment_status = 'paid' AND paid_amount = 0;

UPDATE public.laundry_orders
SET payment_status = 'awaiting_qr_payment',
    qr_requested_at = COALESCE(qr_requested_at, created_at)
WHERE payment_status = 'awaiting_inspection'
  AND status NOT IN ('completed', 'cancelled');

-- 3. Authoritative RPC for Washer Drum Tiers & Sachet Setup (works both during registration & post-approval)
CREATE OR REPLACE FUNCTION public.fn_save_merchant_laundry_setup(
  p_provider_mode text,
  p_detergent_sachet_price numeric,
  p_softener_sachet_price numeric,
  p_supports_fold boolean,
  p_tiers jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_mp public.merchant_profiles%ROWTYPE;
  v_mode text := CASE WHEN p_provider_mode = 'owner_managed' THEN 'owner_managed' ELSE 'open_self_service' END;
  v_lock record;
  v_spot_id bigint;
  v_item jsonb;
  v_idx integer := 0;
  v_code text;
  v_label text;
  v_max_kg numeric(6,2);
  v_wash_p numeric(10,2);
  v_wash_m integer;
  v_dry_p numeric(10,2);
  v_dry_m integer;
  v_saved_count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนบันทึกตั้งค่าถังซัก-อบผ้า' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_mp
  FROM public.merchant_profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ร้านค้าของคุณ กรุณาบันทึกข้อมูลร้านก่อนตั้งค่าถังซัก' USING ERRCODE = 'P0002';
  END IF;

  IF jsonb_typeof(p_tiers) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_tiers) < 1
     OR jsonb_array_length(p_tiers) > 12 THEN
    RAISE EXCEPTION 'กรุณาตั้งค่าขนาดถังซัก-อบอย่างน้อย 1 ขนาด (สูงสุดไม่เกิน 12 ขนาด)' USING ERRCODE = '22023';
  END IF;

  IF v_mode = 'open_self_service' AND (COALESCE(v_mp.lat, 0) <> 0 OR COALESCE(v_mp.lng, 0) <> 0) THEN
    SELECT * INTO v_lock
    FROM public.fn_check_laundromat_spot_lock(v_mp.lat, v_mp.lng, v_mp.laundromat_spot_id)
    LIMIT 1;
    IF FOUND AND COALESCE(v_lock.locked, false) AND v_lock.owner_merchant_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'จุดซัก "%" มีเจ้าของร้านดูแลเองล็อกพิกัดอยู่แล้ว พาร์ทเนอร์อิสระไม่สามารถสมัครทับร้านนี้ได้',
        COALESCE(v_lock.spot_name, 'บริเวณพิกัดนี้')
        USING ERRCODE = '23514';
    END IF;
  END IF;

  v_spot_id := v_mp.laundromat_spot_id;
  IF COALESCE(v_mp.is_verified, false) = true THEN
    IF v_spot_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.laundromat_spots WHERE id = v_spot_id) THEN
      UPDATE public.laundromat_spots
      SET name = COALESCE(NULLIF(btrim(v_mp.shop_name), ''), name),
          address_text = COALESCE(NULLIF(btrim(v_mp.address_text), ''), address_text),
          lat = CASE WHEN COALESCE(v_mp.lat, 0) <> 0 THEN v_mp.lat ELSE lat END,
          lng = CASE WHEN COALESCE(v_mp.lng, 0) <> 0 THEN v_mp.lng ELSE lng END,
          zone_id = COALESCE(v_mp.zone_id, zone_id),
          management_mode = v_mode,
          owner_merchant_id = CASE WHEN v_mode = 'owner_managed' THEN v_uid ELSE owner_merchant_id END,
          is_active = true,
          updated_at = now()
      WHERE id = v_spot_id;
    ELSIF COALESCE(v_mp.lat, 0) <> 0 OR COALESCE(v_mp.lng, 0) <> 0 THEN
      INSERT INTO public.laundromat_spots (
        name, address_text, lat, lng, zone_id, management_mode, owner_merchant_id, is_active
      ) VALUES (
        COALESCE(NULLIF(btrim(v_mp.shop_name), ''), 'จุดซัก-อบผ้า DUMRI'),
        COALESCE(NULLIF(btrim(v_mp.address_text), ''), '-'),
        v_mp.lat,
        v_mp.lng,
        v_mp.zone_id,
        v_mode,
        CASE WHEN v_mode = 'owner_managed' THEN v_uid ELSE NULL END,
        true
      )
      RETURNING id INTO v_spot_id;
    END IF;
  END IF;

  UPDATE public.merchant_profiles
  SET business_type = 'laundry',
      category = 'บริการรับซัก-อบผ้า',
      laundry_provider_mode = v_mode,
      laundromat_spot_id = COALESCE(v_spot_id, laundromat_spot_id),
      detergent_sachet_price = GREATEST(0, LEAST(500, COALESCE(p_detergent_sachet_price, 5))),
      softener_sachet_price = GREATEST(0, LEAST(500, COALESCE(p_softener_sachet_price, 5))),
      laundry_supports_fold = COALESCE(p_supports_fold, true)
  WHERE user_id = v_uid;

  UPDATE public.laundry_machine_tiers
  SET is_active = false,
      updated_at = now()
  WHERE merchant_id = v_uid;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_tiers)
  LOOP
    v_idx := v_idx + 1;
    v_max_kg := ROUND(GREATEST(1, LEAST(100, COALESCE((v_item->>'max_weight_kg')::numeric, 14))), 2);
    v_code := NULLIF(regexp_replace(lower(btrim(COALESCE(v_item->>'tier_code', ''))), '[^a-z0-9_-]', '', 'g'), '');
    IF v_code IS NULL THEN
      v_code := 'drum_' || replace(v_max_kg::text, '.', '_') || 'kg_' || v_idx::text;
    END IF;
    v_label := COALESCE(NULLIF(btrim(COALESCE(v_item->>'label', '')), ''), 'ถังซักไม่เกิน ' || v_max_kg::text || ' กก.');
    v_wash_p := ROUND(GREATEST(0, LEAST(5000, COALESCE((v_item->>'wash_price')::numeric, 40))), 2);
    v_wash_m := GREATEST(5, LEAST(240, COALESCE((v_item->>'wash_duration_min')::integer, 30)));
    v_dry_p := ROUND(GREATEST(0, LEAST(5000, COALESCE((v_item->>'dry_price')::numeric, 30))), 2);
    v_dry_m := GREATEST(5, LEAST(240, COALESCE((v_item->>'dry_duration_min')::integer, 30)));

    INSERT INTO public.laundry_machine_tiers (
      merchant_id, tier_code, label, max_weight_kg, wash_price, wash_duration_min, dry_price, dry_duration_min, is_active, sort_order, updated_at
    ) VALUES (
      v_uid, v_code, v_label, v_max_kg, v_wash_p, v_wash_m, v_dry_p, v_dry_m, true, v_idx, now()
    )
    ON CONFLICT (merchant_id, tier_code) DO UPDATE
    SET label = EXCLUDED.label,
        max_weight_kg = EXCLUDED.max_weight_kg,
        wash_price = EXCLUDED.wash_price,
        wash_duration_min = EXCLUDED.wash_duration_min,
        dry_price = EXCLUDED.dry_price,
        dry_duration_min = EXCLUDED.dry_duration_min,
        is_active = true,
        sort_order = EXCLUDED.sort_order,
        updated_at = now();

    v_saved_count := v_saved_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'merchant_id', v_uid,
    'spot_id', v_spot_id,
    'saved_tiers', v_saved_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_save_merchant_laundry_setup(text, numeric, numeric, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_save_merchant_laundry_setup(text, numeric, numeric, boolean, jsonb) TO authenticated, service_role;

-- 4. Update fn_admin_verify_user so custom drum tiers configured at registration are NEVER overwritten
CREATE OR REPLACE FUNCTION public.fn_admin_verify_user(p_user_id bigint, p_approve boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_role public.user_role;
  v_mp public.merchant_profiles%ROWTYPE;
  v_mode text;
  v_spot_id bigint;
  v_lock record;
BEGIN
  IF p_user_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลอนุมัติไม่ครบ' USING ERRCODE = '22023';
  END IF;

  SELECT role INTO v_role FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้';
  END IF;
  IF v_role IS NULL OR v_role NOT IN ('merchant'::public.user_role, 'rider'::public.user_role) THEN
    RAISE EXCEPTION 'อนุมัติได้เฉพาะร้านอาหารหรือไรเดอร์';
  END IF;

  IF p_approve THEN
    IF v_role = 'merchant'::public.user_role THEN
      SELECT * INTO v_mp FROM public.merchant_profiles WHERE user_id = p_user_id FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'ร้านต้องกรอกข้อมูลร้านก่อนอนุมัติ';
      END IF;

      IF COALESCE(v_mp.business_type, 'food') = 'laundry' THEN
        v_mode := CASE
          WHEN v_mp.laundry_provider_mode = 'owner_managed' THEN 'owner_managed'
          ELSE 'open_self_service'
        END;

        IF v_mode = 'open_self_service' THEN
          SELECT * INTO v_lock
          FROM public.fn_check_laundromat_spot_lock(v_mp.lat, v_mp.lng, v_mp.laundromat_spot_id)
          LIMIT 1;
          IF FOUND AND COALESCE(v_lock.locked, false) AND v_lock.owner_merchant_id IS DISTINCT FROM p_user_id THEN
            RAISE EXCEPTION 'จุดซัก "%" มีเจ้าของร้านดูแลเองล็อกพิกัดอยู่แล้ว พาร์ทเนอร์อิสระไม่สามารถอนุมัติทับจุดนี้ได้',
              COALESCE(v_lock.spot_name, 'บริเวณพิกัดนี้')
              USING ERRCODE = '23514';
          END IF;
        END IF;

        v_spot_id := v_mp.laundromat_spot_id;
        IF v_spot_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.laundromat_spots WHERE id = v_spot_id) THEN
          UPDATE public.laundromat_spots
          SET name = COALESCE(NULLIF(btrim(v_mp.shop_name), ''), name),
              address_text = COALESCE(NULLIF(btrim(v_mp.address_text), ''), address_text),
              lat = COALESCE(NULLIF(v_mp.lat, 0), lat),
              lng = COALESCE(NULLIF(v_mp.lng, 0), lng),
              zone_id = COALESCE(v_mp.zone_id, zone_id),
              management_mode = v_mode,
              owner_merchant_id = CASE WHEN v_mode = 'owner_managed' THEN p_user_id ELSE owner_merchant_id END,
              is_active = true,
              updated_at = now()
          WHERE id = v_spot_id;
        ELSE
          INSERT INTO public.laundromat_spots (
            name, address_text, lat, lng, zone_id, management_mode, owner_merchant_id, is_active
          ) VALUES (
            COALESCE(NULLIF(btrim(v_mp.shop_name), ''), 'จุดซัก-อบผ้า DUMRI'),
            COALESCE(NULLIF(btrim(v_mp.address_text), ''), '-'),
            COALESCE(NULLIF(v_mp.lat, 0), 16.4322),
            COALESCE(NULLIF(v_mp.lng, 0), 103.2586),
            v_mp.zone_id,
            v_mode,
            CASE WHEN v_mode = 'owner_managed' THEN p_user_id ELSE NULL END,
            true
          )
          RETURNING id INTO v_spot_id;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM public.laundry_machine_tiers
          WHERE merchant_id = p_user_id AND is_active = true
        ) THEN
          INSERT INTO public.laundry_machine_tiers (
            merchant_id, tier_code, label, max_weight_kg, wash_price, wash_duration_min, dry_price, dry_duration_min, is_active, sort_order
          ) VALUES
            (p_user_id, '9kg',  'ถังเล็ก ไม่เกิน 9 กก.', 9,  40, 25, 30, 25, true, 1),
            (p_user_id, '14kg', 'ถังกลาง 10–14 กก.',    14, 50, 30, 40, 30, true, 2),
            (p_user_id, '18kg', 'ถังใหญ่ 15–18 กก.',    18, 60, 35, 50, 35, true, 3),
            (p_user_id, '20kg', 'ถังจัมโบ้ 19–20 กก.',  20, 70, 35, 50, 40, true, 4)
          ON CONFLICT (merchant_id, tier_code) DO UPDATE
          SET is_active = true, updated_at = now();
        END IF;
      END IF;
    ELSIF v_role = 'rider'::public.user_role THEN
      IF NOT EXISTS (SELECT 1 FROM public.rider_profiles WHERE user_id = p_user_id) THEN
        RAISE EXCEPTION 'ผู้ส่งอาหารต้องกรอกข้อมูลก่อนอนุมัติ';
      END IF;
    END IF;

    UPDATE public.users
    SET status = 'active'::public.user_status,
        application_revision_reason = NULL,
        application_revision_requested_at = NULL,
        updated_at = now()
    WHERE id = p_user_id;

    IF v_role = 'merchant'::public.user_role THEN
      UPDATE public.merchant_profiles
      SET is_verified = true,
          laundromat_spot_id = COALESCE(v_spot_id, laundromat_spot_id)
      WHERE user_id = p_user_id;
    ELSE
      UPDATE public.rider_profiles SET is_verified = true WHERE user_id = p_user_id;
    END IF;

    PERFORM public.fn_internal_enqueue_and_clear_user_kyc(p_user_id, 'rule_16a_approve');
    INSERT INTO public.notifications(user_id, type, title, body, data)
    VALUES (
      p_user_id,
      'approval'::public.notif_type,
      '🎉 บัญชีได้รับการอนุมัติแล้ว',
      'ยินดีต้อนรับสู่ Dumri เริ่มใช้งานได้ทันที (ระบบได้ลบรูปเอกสารส่วนตัวออกเพื่อความปลอดภัยแล้ว)',
      jsonb_build_object('event', 'application_approved', 'target_app_variant', v_role::text)
    );
  ELSE
    UPDATE public.users
    SET status = 'suspended'::public.user_status,
        application_revision_reason = NULL,
        application_revision_requested_at = NULL,
        updated_at = now()
    WHERE id = p_user_id;
    PERFORM public.fn_internal_enqueue_and_clear_user_kyc(p_user_id, 'rule_16a_reject');
    INSERT INTO public.notifications(user_id, type, title, body, data)
    VALUES (
      p_user_id,
      'approval'::public.notif_type,
      '❌ บัญชีไม่ผ่านการตรวจสอบ',
      'กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม (ระบบได้ลบรูปเอกสารส่วนตัวออกเพื่อความปลอดภัยแล้ว)',
      jsonb_build_object('event', 'application_rejected', 'target_app_variant', v_role::text)
    );
  END IF;

  PERFORM public.fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END, v_role::text, p_user_id, 'ตรวจสอบสมาชิกใหม่และลบเอกสาร KYC ตาม Rule 16A');
END;
$function$;

-- 5. Shopee Food-style Immediate Order Placement + Immediate Open PromptPay QR (fn_laundry_create_order)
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
  v_tier_label text;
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
    v_tier_label := COALESCE(NULLIF(btrim(v_tier.label), ''), p_estimated_tier_code);
    v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), v_tier.max_weight_kg, 14), 2);
  ELSE
    CASE p_estimated_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25; v_tier_label := 'ถังเล็ก ไม่เกิน 9 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 9), 2);
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35; v_tier_label := 'ถังใหญ่ 15–18 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 18), 2);
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40; v_tier_label := 'ถังจัมโบ้ 19–20 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 20), 2);
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30; v_tier_label := 'ถังกลาง 10–14 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 14), 2);
    END CASE;
  END IF;

  IF v_safe_weight <= 0 OR v_safe_weight > 100 THEN
    RAISE EXCEPTION 'น้ำหนักถังผ้าต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;

  v_detergent_price := GREATEST(0, COALESCE(v_mp.detergent_sachet_price, 0));
  v_softener_price := GREATEST(0, COALESCE(v_mp.softener_sachet_price, 0));

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_distance_km := public.fn_laundry_haversine_km(v_mp.eff_lat, v_mp.eff_lng, p_pickup_lat, p_pickup_lng);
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
    total_amount, merchant_payout, payment_method, payment_status, qr_requested_at,
    paid_amount, extra_charge_amount, extra_charge_manual_fee, extra_charge_status,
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
    v_total, v_merchant_payout, 'promptpay', 'awaiting_qr_payment', now(),
    0, 0, 0, 'none',
    v_wash_min, v_dry_min, btrim(p_basket_photo_url), true,
    'waiting', 'waiting', NULLIF(btrim(COALESCE(p_customer_note, '')), '')
  )
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    v_out.id, 'pending_washer', v_uid, 'customer',
    'ลูกค้าส่งคำสั่งซัก-อบผ้า (' || v_tier_label || ' · ยอด ฿' || ROUND(v_total, 2)::text || ') พร้อมเปิด PromptPay QR ชำระผ่านระบบทันที',
    v_out.basket_photo_url
  );

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    p_merchant_id,
    'order'::public.notif_type,
    '🧺 งานซัก-อบผ้าใหม่ #' || v_out.order_no,
    v_tier_label || ' (' || CASE WHEN p_service_mode = 'wash_dry_fold' THEN 'ซัก-อบ-พับ ' || ROUND(v_service_fee, 0)::text || '฿' ELSE 'ซัก-อบ ' || ROUND(v_service_fee, 0)::text || '฿' END || ') รับสุทธิ ฿' || ROUND(v_merchant_payout, 2)::text || ' กดรับงานได้เลย',
    jsonb_build_object(
      'event', 'laundry_new_order',
      'laundry_order_id', v_out.id,
      'laundryOrderId', v_out.id,
      'order_no', v_out.order_no,
      'target_app_variant', 'merchant'
    )
  );

  RETURN v_out;
END;
$function$;

-- 6. Rider Leg 1 Dropoff: if Customer ALREADY paid QR, unlock waiting_machine & settle Leg 1 immediately!
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg1_dropoff(p_order_id bigint, p_photo_url text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_was_leg1_settled boolean := false;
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

  v_was_leg1_settled := COALESCE(v_lo.leg1_payout_settled, false);

  IF v_lo.payment_status = 'paid' THEN
    PERFORM set_config('dumri.internal_laundry_tx', '1', true);

    UPDATE public.laundry_orders
    SET status = 'waiting_machine',
        leg1_status = 'delivered',
        leg1_dropoff_photo_url = btrim(p_photo_url),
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
      SET total_earned = COALESCE(total_earned, 0) + COALESCE(v_lo.leg1_delivery_fee, 0),
          completed_jobs = COALESCE(completed_jobs, 0) + 1
      WHERE user_id = v_lo.leg1_rider_id;
    END IF;

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note, photo_url
    ) VALUES (
      p_order_id,
      'waiting_machine',
      v_uid,
      'rider',
      'ส่งตะกร้าผ้าถึงพาร์ทเนอร์แล้ว (ลูกค้าชำระ QR แล้ว 100% โอนค่ารอบขา 1 แล้ว) พร้อมนำผ้าเข้าถังซักทันที',
      v_out.leg1_dropoff_photo_url
    );

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.merchant_id,
      'order'::public.notif_type,
      '🧺 ผ้าถึงร้านแล้ว (ชำระ QR แล้ว) #' || v_lo.order_no,
      'กดถ่ายรูปนำผ้าลงถังเริ่มซักได้ทันที (หากน้ำหนักผ้าเกินถังที่ลูกค้าเลือก กดแจ้งปรับเพิ่มราคาได้ก่อนเริ่มซัก)',
      jsonb_build_object('event', 'laundry_arrived_paid', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'merchant')
    );

    RETURN v_out;
  END IF;

  UPDATE public.laundry_orders
  SET status = 'received_inspecting_payment',
      leg1_status = 'delivered',
      leg1_dropoff_photo_url = btrim(p_photo_url),
      payment_status = 'awaiting_qr_payment',
      qr_requested_at = COALESCE(qr_requested_at, now()),
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    p_order_id,
    'received_inspecting_payment',
    v_uid,
    'rider',
    'ส่งตะกร้าผ้าถึงพาร์ทเนอร์แล้ว รอลูกค้าสแกนชำระ PromptPay QR ก่อนหยอดเหรียญเริ่มซัก',
    v_out.leg1_dropoff_photo_url
  );

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES
    (
      v_lo.customer_id,
      'payment'::public.notif_type,
      '💳 ผ้าถึงจุดซักแล้ว กรุณาสแกนจ่าย QR #' || v_lo.order_no,
      'ยอดชำระ ฿' || ROUND(COALESCE(v_lo.total_amount, 0), 2)::text || ' กรุณาสแกนชำระ PromptPay QR ในแอปเพื่อให้พาร์ทเนอร์เริ่มซักผ้าทันที',
      jsonb_build_object('event', 'laundry_awaiting_qr_at_shop', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'customer')
    ),
    (
      v_lo.merchant_id,
      'order'::public.notif_type,
      '🧺 ผ้าถึงร้านแล้ว (รอชำระ QR) #' || v_lo.order_no,
      'ระบบล็อกปุ่มหยอดเหรียญไว้รอลูกค้าชำระ QR ก่อน (สามารถกดแจ้งเตือนลูกค้าหรือแจ้งปรับเพิ่มน้ำหนัก/ราคาได้)',
      jsonb_build_object('event', 'laundry_arrived_unpaid', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'merchant')
    );

  RETURN v_out;
END;
$function$;

-- 7. Submit PromptPay Slip Proof: supports BOTH Immediate Upfront QR (at any active stage) AND Extra-Weight Difference QR!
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
  v_at_washer boolean := false;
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

  IF v_lo.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'ออเดอร์นี้ปิดงานหรือถูกยกเลิกไปแล้ว ไม่สามารถแนบสลิปได้' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.laundry_orders lo2
    WHERE (
      (lo2.id <> p_order_id AND lo2.payment_slip_url IN (v_clean_slip, v_rel_slip) AND lo2.payment_status = 'paid')
      OR (lo2.extra_charge_slip_url IN (v_clean_slip, v_rel_slip) AND lo2.extra_charge_status = 'paid')
      OR (lo2.id = p_order_id AND lo2.payment_slip_url IN (v_clean_slip, v_rel_slip) AND lo2.payment_status = 'paid')
    )
  ) THEN
    RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำกับรายการที่ชำระแล้ว' USING ERRCODE = '23505';
  END IF;

  -- MODE A: Extra-Weight Difference QR Payment (after initial QR was already paid)
  IF v_lo.payment_status = 'paid' THEN
    IF COALESCE(v_lo.extra_charge_status, 'none') = 'pending_admin' THEN
      RAISE EXCEPTION 'คุณได้ส่งสลิปส่วนต่างแล้ว ขณะนี้อยู่ระหว่างรอแอดมินตรวจสอบยอดเงิน' USING ERRCODE = '23514';
    END IF;
    IF COALESCE(v_lo.extra_charge_status, 'none') NOT IN ('awaiting_qr', 'rejected')
       OR COALESCE(v_lo.extra_charge_amount, 0) <= 0 THEN
      RETURN v_lo;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.verified_standalone_slips s
      WHERE s.order_ref = v_lo.order_no || '-DIFF'
        AND s.service_type = 'laundry'
        AND s.customer_user_id = v_uid
        AND ROUND(s.amount, 2) >= ROUND(v_lo.extra_charge_amount, 2) - 0.01
    ) INTO v_bank_verified;

    IF v_bank_verified THEN
      UPDATE public.laundry_orders
      SET extra_charge_status = 'paid',
          extra_charge_slip_url = v_rel_slip,
          extra_charge_reject_reason = NULL,
          extra_charge_paid_at = now(),
          paid_amount = total_amount,
          updated_at = now()
      WHERE id = p_order_id
      RETURNING * INTO v_out;

      INSERT INTO public.laundry_status_logs (
        laundry_order_id, status, actor_user_id, actor_type, note, photo_url
      ) VALUES (
        p_order_id,
        v_lo.status,
        v_uid,
        'customer',
        'ชำระยอดส่วนต่างน้ำหนักผ้าเพิ่ม +฿' || ROUND(v_lo.extra_charge_amount, 2)::text || ' ผ่านการตรวจสลิปอัตโนมัติเรียบร้อย',
        v_rel_slip
      );

      INSERT INTO public.notifications (user_id, type, title, body, data)
      VALUES (
        v_lo.merchant_id,
        'payment'::public.notif_type,
        '✅ ลูกค้าชำระส่วนต่างผ้าเพิ่มแล้ว #' || v_lo.order_no,
        'รับชำระส่วนต่าง +฿' || ROUND(v_lo.extra_charge_amount, 2)::text || ' ครบถ้วนแล้ว',
        jsonb_build_object('event', 'laundry_diff_paid', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'merchant')
      );

      IF v_lo.leg2_rider_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, body, data)
        VALUES (
          v_lo.leg2_rider_id,
          'payment'::public.notif_type,
          '✅ ลูกค้าชำระส่วนต่างครบแล้ว #' || v_lo.order_no,
          'ส่งมอบผ้าสะอาดคืนลูกค้าและถ่ายรูปปิดงานขาที่ 2 ได้ทันที',
          jsonb_build_object('event', 'laundry_diff_paid_rider', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'rider')
        );
      END IF;

      RETURN v_out;
    END IF;

    UPDATE public.laundry_orders
    SET extra_charge_status = 'pending_admin',
        extra_charge_slip_url = v_rel_slip,
        extra_charge_reject_reason = NULL,
        slip_submitted_at = now(),
        updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note, photo_url
    ) VALUES (
      p_order_id,
      v_lo.status,
      v_uid,
      'customer',
      'ลูกค้าแนบสลิปยอดส่วนต่าง +฿' || ROUND(v_lo.extra_charge_amount, 2)::text || ' แล้ว กำลังรอแอดมินตรวจสอบยอด',
      v_rel_slip
    );

    PERFORM public.fn_notify_active_admins(
      'payments.verify',
      'payment'::public.notif_type,
      '🧾 รอตรวจสลิปส่วนต่างซัก-อบผ้า #' || v_lo.order_no,
      'ยอดส่วนต่าง +฿' || ROUND(COALESCE(v_lo.extra_charge_amount, 0), 2)::text || ' จาก ' || COALESCE(v_lo.customer_name, 'ลูกค้า') || ' — แตะเพื่อตรวจสอบสลิป',
      NULL,
      jsonb_build_object(
        'event', 'laundry_diff_slip_pending',
        'laundry_order_id', p_order_id,
        'order_no', v_lo.order_no,
        'amount', v_lo.extra_charge_amount,
        'action_url', '/(admin)/verify?tab=slips'
      )
    );

    RETURN v_out;
  END IF;

  -- MODE B: Initial PromptPay QR Payment (allowed immediately from pending_washer onward!)
  IF v_lo.slip_verify_status = 'pending_admin' THEN
    RAISE EXCEPTION 'คุณได้ส่งสลิปแล้ว ขณะนี้อยู่ระหว่างรอแอดมินตรวจสอบยอดเงิน' USING ERRCODE = '23514';
  END IF;

  IF v_lo.payment_status NOT IN ('awaiting_qr_payment', 'awaiting_inspection') THEN
    RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์นี้ไม่รองรับการส่งสลิปใหม่' USING ERRCODE = '23514';
  END IF;

  v_was_leg1_settled := COALESCE(v_lo.leg1_payout_settled, false);
  v_at_washer := (v_lo.status = 'received_inspecting_payment' OR v_lo.leg1_status = 'delivered');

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
    SET payment_status = 'paid',
        paid_amount = total_amount,
        slip_verify_status = 'auto_verified',
        slip_submitted_at = now(),
        slip_reject_reason = NULL,
        paid_at = now(),
        payment_slip_url = v_rel_slip,
        status = CASE WHEN v_lo.status = 'received_inspecting_payment' THEN 'waiting_machine' ELSE v_lo.status END,
        leg1_payout_settled = CASE WHEN v_at_washer THEN true ELSE leg1_payout_settled END,
        updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    IF v_at_washer THEN
      PERFORM public.fn_credit_laundry_rider_wallet(
        v_lo.leg1_rider_id,
        v_lo.id,
        'leg1',
        v_lo.leg1_delivery_fee,
        v_lo.order_no
      );

      IF NOT v_was_leg1_settled AND v_lo.leg1_rider_id IS NOT NULL THEN
        UPDATE public.rider_profiles
        SET total_earned = COALESCE(total_earned, 0) + COALESCE(v_lo.leg1_delivery_fee, 0),
            completed_jobs = COALESCE(completed_jobs, 0) + 1
        WHERE user_id = v_lo.leg1_rider_id;
      END IF;
    END IF;

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note, photo_url
    ) VALUES (
      p_order_id,
      v_out.status,
      v_uid,
      'customer',
      CASE
        WHEN v_at_washer THEN 'ชำระ PromptPay QR 100% ผ่านการตรวจสลิปอัตโนมัติ (โอนค่ารอบไรเดอร์ขา 1 แล้ว) พร้อมนำผ้าเข้าเครื่องทันที'
        ELSE 'ชำระ PromptPay QR ล่วงหน้า 100% ผ่านการตรวจสลิปอัตโนมัติแล้ว เมื่อผ้าถึงร้านพาร์ทเนอร์เริ่มซักได้ทันที'
      END,
      v_out.payment_slip_url
    );

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.merchant_id,
      'payment'::public.notif_type,
      '✅ ลูกค้าชำระ QR แล้ว #' || v_lo.order_no,
      CASE
        WHEN v_at_washer THEN 'ชำระ ฿' || ROUND(v_lo.total_amount, 2)::text || ' เรียบร้อย กดถ่ายรูปนำผ้าลงถังเริ่มซักได้ทันที'
        ELSE 'ชำระ ฿' || ROUND(v_lo.total_amount, 2)::text || ' เรียบร้อยแล้ว เมื่อไรเดอร์ส่งผ้าถึงร้านกดเริ่มซักได้ทันที'
      END,
      jsonb_build_object('event', 'laundry_paid', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'merchant')
    );

    RETURN v_out;
  END IF;

  UPDATE public.laundry_orders
  SET payment_status = 'awaiting_qr_payment',
      slip_verify_status = 'pending_admin',
      slip_submitted_at = now(),
      slip_reject_reason = NULL,
      payment_slip_url = v_rel_slip,
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    p_order_id,
    v_lo.status,
    v_uid,
    'customer',
    'ลูกค้าแนบสลิป PromptPay แล้ว กำลังรอแอดมินตรวจสอบยอดเงิน',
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
      'action_url', '/(admin)/verify?tab=slips'
    )
  );

  RETURN v_out;
END;
$function$;

-- 8. Washer Extra-Weight / Larger-Drum Price Adjustment RPC (fn_laundry_merchant_adjust_weight_price)
CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_adjust_weight_price(
  p_order_id bigint,
  p_actual_weight_kg numeric,
  p_actual_tier_code text,
  p_extra_manual_fee numeric DEFAULT 0,
  p_note text DEFAULT NULL::text
)
RETURNS laundry_orders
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
  v_tier_label text;
  v_safe_weight numeric(6,2);
  v_overweight_kg numeric(6,2);
  v_overweight_fee integer;
  v_base_leg_fee integer;
  v_leg1_fee numeric(10,2);
  v_leg2_fee numeric(10,2);
  v_extra_manual numeric(10,2);
  v_new_subtotal numeric(10,2);
  v_new_total numeric(10,2);
  v_new_merchant_payout numeric(10,2);
  v_already_paid numeric(10,2);
  v_diff numeric(10,2);
  v_clean_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;
  IF p_actual_weight_kg IS NULL OR p_actual_weight_kg <= 0 OR p_actual_weight_kg > 100 THEN
    RAISE EXCEPTION 'น้ำหนักผ้าจริงต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_extra_manual_fee, 0) < 0 OR COALESCE(p_extra_manual_fee, 0) > 3000 THEN
    RAISE EXCEPTION 'ค่าซัก/อบส่วนเพิ่มต้องอยู่ระหว่าง 0 ถึง 3,000 บาท' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.merchant_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้าสำหรับพาร์ทเนอร์นี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.status NOT IN ('pickup_in_progress', 'received_inspecting_payment', 'waiting_machine') THEN
    RAISE EXCEPTION 'สามารถแจ้งปรับขนาดถังหรือน้ำหนักผ้าเพิ่มได้เฉพาะก่อนกดเริ่มซักเท่านั้น' USING ERRCODE = '23514';
  END IF;

  IF v_lo.slip_verify_status = 'pending_admin' OR COALESCE(v_lo.extra_charge_status, 'none') = 'pending_admin' THEN
    RAISE EXCEPTION 'มีสลิปของลูกค้ารอแอดมินตรวจสอบอยู่ กรุณารอผลตรวจสลิปก่อนปรับยอด' USING ERRCODE = '23514';
  END IF;

  IF COALESCE(v_lo.extra_charge_status, 'none') = 'paid' THEN
    RAISE EXCEPTION 'ลูกค้าชำระยอดส่วนต่างรอบก่อนหน้าเรียบร้อยแล้ว ไม่สามารถเรียกเก็บส่วนต่างซ้ำได้' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_tier
  FROM public.laundry_machine_tiers t
  WHERE t.merchant_id = v_uid
    AND t.tier_code = p_actual_tier_code
    AND t.is_active = true
  LIMIT 1;

  IF FOUND THEN
    v_wash_price := GREATEST(0, COALESCE(v_tier.wash_price, 0));
    v_wash_min := GREATEST(5, v_tier.wash_duration_min);
    v_dry_price := GREATEST(0, COALESCE(v_tier.dry_price, 0));
    v_dry_min := GREATEST(5, v_tier.dry_duration_min);
    v_tier_label := COALESCE(NULLIF(btrim(v_tier.label), ''), p_actual_tier_code);
  ELSE
    CASE p_actual_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25; v_tier_label := 'ถังเล็ก ไม่เกิน 9 กก.';
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35; v_tier_label := 'ถังใหญ่ 15–18 กก.';
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40; v_tier_label := 'ถังจัมโบ้ 19–20 กก.';
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30; v_tier_label := 'ถังกลาง 10–14 กก.';
    END CASE;
  END IF;

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_safe_weight := ROUND(p_actual_weight_kg, 2);
  v_overweight_kg := CASE WHEN v_safe_weight > 20 THEN CEIL(v_safe_weight - 20) ELSE 0 END;
  v_overweight_fee := (v_overweight_kg * v_settings.overweight_per_kg)::integer;
  v_base_leg_fee := public.fn_laundry_calc_food_delivery_fee(v_lo.distance_km);

  IF COALESCE(v_lo.leg1_payout_settled, false) THEN
    v_leg1_fee := v_lo.leg1_delivery_fee;
  ELSE
    v_leg1_fee := v_base_leg_fee + v_overweight_fee;
  END IF;
  v_leg2_fee := v_base_leg_fee + v_overweight_fee;

  v_extra_manual := ROUND(GREATEST(0, COALESCE(p_extra_manual_fee, 0)), 2);
  v_new_subtotal := ROUND(
    v_wash_price + v_dry_price
    + GREATEST(0, COALESCE(v_lo.sachet_total, 0))
    + GREATEST(0, COALESCE(v_lo.service_fee, 25))
    + v_extra_manual,
    2
  );
  v_new_total := ROUND(
    v_new_subtotal + v_leg1_fee + v_leg2_fee + GREATEST(0, COALESCE(v_lo.customer_platform_fee, 2)),
    2
  );
  IF v_new_total < (v_leg1_fee + v_leg2_fee + GREATEST(0, COALESCE(v_lo.customer_platform_fee, 2))) THEN
    RAISE EXCEPTION 'ยอดค่าบริการซัก-อบผ้าไม่ถูกต้อง (ต่ำกว่าค่าส่งและค่าระบบ)' USING ERRCODE = '22023';
  END IF;
  v_new_merchant_payout := GREATEST(
    0,
    ROUND(v_new_subtotal - GREATEST(0, COALESCE(v_lo.merchant_platform_fee, 2)), 2)
  );

  -- CASE 1: Customer has NOT paid initial QR yet -> update the single QR total immediately!
  IF v_lo.payment_status <> 'paid' THEN
    UPDATE public.laundry_orders
    SET actual_weight_kg = v_safe_weight,
        actual_tier_code = p_actual_tier_code,
        wash_coin_fee = v_wash_price,
        dry_coin_fee = v_dry_price,
        wash_duration_min = v_wash_min,
        dry_duration_min = v_dry_min,
        overweight_kg = v_overweight_kg,
        leg1_delivery_fee = v_leg1_fee,
        leg2_delivery_fee = v_leg2_fee,
        extra_charge_manual_fee = v_extra_manual,
        extra_charge_amount = 0,
        extra_charge_status = 'none',
        extra_charge_note = v_clean_note,
        total_amount = v_new_total,
        merchant_payout = v_new_merchant_payout,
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
      v_lo.status,
      v_uid,
      'merchant',
      'พาร์ทเนอร์แจ้งปรับขนาดถัง/น้ำหนักจริง ' || v_safe_weight::text || ' กก. (' || v_tier_label || ') ยอด QR สุทธิใหม่ ฿' || ROUND(v_new_total, 2)::text || COALESCE(' • ' || v_clean_note, '')
    );

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.customer_id,
      'payment'::public.notif_type,
      '⚖️ แจ้งปรับน้ำหนัก/ราคาซักผ้า #' || v_lo.order_no || ' (฿' || ROUND(v_new_total, 2)::text || ')',
      'น้ำหนักจริง ' || v_safe_weight::text || ' กก. (' || v_tier_label || ')' || COALESCE(' • ' || v_clean_note, '') || ' กรุณาสแกนชำระ QR ยอดใหม่เพื่อให้ร้านเริ่มซักทันที',
      jsonb_build_object(
        'event', 'laundry_price_updated',
        'laundry_order_id', p_order_id,
        'laundryOrderId', p_order_id,
        'order_no', v_lo.order_no,
        'new_total', v_new_total,
        'target_app_variant', 'customer'
      )
    );

    RETURN v_out;
  END IF;

  -- CASE 2: Customer ALREADY paid initial QR -> keep payment_status = 'paid' so washer can start_wash immediately,
  --         and open a Difference QR (extra_charge_amount) to be paid before Rider Leg 2 returns the laundry!
  v_already_paid := GREATEST(0, COALESCE(NULLIF(v_lo.paid_amount, 0), v_lo.total_amount));
  IF v_new_total < v_already_paid THEN
    RAISE EXCEPTION 'ยอดใหม่ (฿%) ต่ำกว่ายอดที่ลูกค้าชำระมาแล้ว (฿%) กรุณาเลือกขนาดถังที่ใหญ่ขึ้นหรือระบุยอดค่าซัก/อบส่วนเพิ่มให้ถูกต้อง',
      ROUND(v_new_total, 2), ROUND(v_already_paid, 2)
      USING ERRCODE = '22023';
  END IF;

  v_diff := GREATEST(0, ROUND(v_new_total - v_already_paid, 2));

  UPDATE public.laundry_orders
  SET actual_weight_kg = v_safe_weight,
      actual_tier_code = p_actual_tier_code,
      wash_coin_fee = v_wash_price,
      dry_coin_fee = v_dry_price,
      wash_duration_min = v_wash_min,
      dry_duration_min = v_dry_min,
      overweight_kg = v_overweight_kg,
      leg1_delivery_fee = v_leg1_fee,
      leg2_delivery_fee = v_leg2_fee,
      paid_amount = v_already_paid,
      extra_charge_manual_fee = v_extra_manual,
      extra_charge_amount = v_diff,
      extra_charge_status = CASE WHEN v_diff > 0 THEN 'awaiting_qr' ELSE 'none' END,
      extra_charge_note = v_clean_note,
      extra_charge_reject_reason = NULL,
      extra_charge_requested_at = CASE WHEN v_diff > 0 THEN now() ELSE NULL END,
      total_amount = v_already_paid + v_diff,
      merchant_payout = v_new_merchant_payout,
      status = CASE WHEN v_lo.status = 'received_inspecting_payment' THEN 'waiting_machine' ELSE v_lo.status END,
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id,
    v_out.status,
    v_uid,
    'merchant',
    CASE
      WHEN v_diff > 0 THEN 'พาร์ทเนอร์แจ้งน้ำหนักผ้าเพิ่ม ' || v_safe_weight::text || ' กก. (' || v_tier_label || ') เปิด QR ส่วนต่าง +฿' || ROUND(v_diff, 2)::text || ' (เริ่มซักได้ทันทีโดยไม่ต้องรอ)' || COALESCE(' • ' || v_clean_note, '')
      ELSE 'พาร์ทเนอร์บันทึกน้ำหนักผ้าจริง ' || v_safe_weight::text || ' กก. (' || v_tier_label || ') ไม่มียอดส่วนต่างเพิ่ม'
    END
  );

  IF v_diff > 0 THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.customer_id,
      'payment'::public.notif_type,
      '⚖️ แจ้งยอดส่วนต่างน้ำหนักผ้าเพิ่ม +฿' || ROUND(v_diff, 2)::text || ' (#' || v_lo.order_no || ')',
      'น้ำหนักผ้าจริง ' || v_safe_weight::text || ' กก. (' || v_tier_label || ')' || COALESCE(' • ' || v_clean_note, '') || ' พาร์ทเนอร์เริ่มซักให้ทันที กรุณาสแกนชำระส่วนต่างในแอปก่อนไรเดอร์ส่งผ้าคืน',
      jsonb_build_object(
        'event', 'laundry_extra_charge_requested',
        'laundry_order_id', p_order_id,
        'laundryOrderId', p_order_id,
        'order_no', v_lo.order_no,
        'extra_charge_amount', v_diff,
        'target_app_variant', 'customer'
      )
    );
  END IF;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_merchant_adjust_weight_price(bigint, numeric, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_merchant_adjust_weight_price(bigint, numeric, text, numeric, text) TO authenticated, service_role;

-- Backward-compatible wrapper so older OTA clients calling fn_laundry_merchant_request_qr seamlessly use the new flow!
CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_request_qr(
  p_order_id bigint,
  p_actual_weight_kg numeric,
  p_actual_tier_code text
)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RETURN public.fn_laundry_merchant_adjust_weight_price(
    p_order_id,
    p_actual_weight_kg,
    p_actual_tier_code,
    0,
    NULL
  );
END;
$function$;

-- 9. 1-Tap Polite Payment Reminder RPC for Washer & Rider Leg 2
CREATE OR REPLACE FUNCTION public.fn_laundry_remind_customer_payment(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_is_diff boolean := false;
  v_due numeric(10,2) := 0;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้าในระบบ' USING ERRCODE = 'P0002';
  END IF;

  IF v_uid NOT IN (v_lo.merchant_id, COALESCE(v_lo.leg1_rider_id, -1), COALESCE(v_lo.leg2_rider_id, -1))
     AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ส่งแจ้งเตือนชำระเงินสำหรับออเดอร์นี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.payment_status <> 'paid' THEN
    v_is_diff := false;
    v_due := ROUND(COALESCE(v_lo.total_amount, 0), 2);
  ELSIF COALESCE(v_lo.extra_charge_status, 'none') IN ('awaiting_qr', 'rejected')
        AND COALESCE(v_lo.extra_charge_amount, 0) > 0 THEN
    v_is_diff := true;
    v_due := ROUND(COALESCE(v_lo.extra_charge_amount, 0), 2);
  ELSE
    RETURN jsonb_build_object('ok', true, 'already_paid', true);
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_lo.customer_id,
    'payment'::public.notif_type,
    CASE
      WHEN v_is_diff THEN '🔔 แจ้งเตือนชำระส่วนต่างซัก-อบผ้า +฿' || v_due::text || ' (#' || v_lo.order_no || ')'
      ELSE '🔔 แจ้งเตือนสแกนจ่าย QR ซัก-อบผ้า ฿' || v_due::text || ' (#' || v_lo.order_no || ')'
    END,
    CASE
      WHEN v_is_diff THEN 'ไรเดอร์/ร้านซักพร้อมส่งมอบผ้าสะอาดแล้ว กรุณาเปิดแอปสแกนชำระส่วนต่าง +฿' || v_due::text || ' ก่อนรับมอบผ้าคืนครับ'
      ELSE 'ผ้าของคุณถึงจุดซักแล้ว กรุณาเปิดแอปสแกนชำระ PromptPay QR ฿' || v_due::text || ' เพื่อให้พาร์ทเนอร์หยอดเหรียญเริ่มซักได้ทันทีครับ'
    END,
    jsonb_build_object(
      'event', CASE WHEN v_is_diff THEN 'laundry_diff_payment_reminder' ELSE 'laundry_qr_payment_reminder' END,
      'laundry_order_id', p_order_id,
      'laundryOrderId', p_order_id,
      'order_no', v_lo.order_no,
      'amount', v_due,
      'target_app_variant', 'customer'
    )
  );

  RETURN jsonb_build_object('ok', true, 'is_diff', v_is_diff, 'amount_due', v_due);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_remind_customer_payment(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_remind_customer_payment(bigint) TO authenticated, service_role;

-- 10. Rider Leg 2 Delivery Gate: block final return handover if extra_charge_amount is still unpaid!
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

  IF COALESCE(v_lo.extra_charge_status, 'none') NOT IN ('none', 'paid')
     AND COALESCE(v_lo.extra_charge_amount, 0) > 0 THEN
    RAISE EXCEPTION 'ลูกค้ามียอดส่วนต่างน้ำหนักผ้าเพิ่มค้างชำระ ฿% กรุณาแจ้งลูกค้าสแกนชำระส่วนต่างในแอปให้ครบก่อนส่งมอบผ้าคืน',
      ROUND(COALESCE(v_lo.extra_charge_amount, 0), 2)
      USING ERRCODE = '23514';
  END IF;

  v_was_leg2_settled := COALESCE(v_lo.leg2_payout_settled, false);

  UPDATE public.laundry_orders
  SET status = 'completed',
      leg2_status = 'delivered',
      leg2_delivery_photo_url = btrim(p_photo_url),
      leg2_payout_settled = true,
      completed_at = now(),
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  IF NOT v_was_leg2_settled THEN
    UPDATE public.rider_profiles
    SET total_earned = COALESCE(total_earned, 0) + COALESCE(v_lo.leg2_delivery_fee, 0),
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

-- 11. Ledger Sync: include extra_charge_manual_fee in subtotal so total_amount & merchant_payout reconcile 100%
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

  v_subtotal := COALESCE(v_lo.wash_coin_fee, 0)
    + COALESCE(v_lo.dry_coin_fee, 0)
    + COALESCE(v_lo.sachet_total, 0)
    + COALESCE(v_lo.service_fee, 0)
    + COALESCE(v_lo.extra_charge_manual_fee, 0);
  v_delivery := COALESCE(v_lo.leg1_delivery_fee, 0)::integer + COALESCE(v_lo.leg2_delivery_fee, 0)::integer;
  v_ledger_rider_payout := CASE
    WHEN v_lo.leg1_rider_id IS NOT NULL AND v_lo.leg1_rider_id = v_lo.leg2_rider_id THEN v_delivery
    WHEN v_lo.leg2_rider_id IS NOT NULL THEN COALESCE(v_lo.leg2_delivery_fee, 0)::integer
    ELSE COALESCE(v_lo.leg1_delivery_fee, 0)::integer
  END;

  IF v_lo.ledger_order_id IS NOT NULL THEN
    UPDATE public.orders
    SET status = 'delivered'::public.order_status,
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

  INSERT INTO public.orders (
    order_no, customer_id, merchant_id, rider_id, status,
    pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address,
    contact_phone, distance_km, pricing_version, delivery_fee, subtotal,
    platform_fee, merchant_platform_fee, total_amount,
    gp_percent, gp_amount, gp_excluded, gp_exclusion_reason,
    merchant_payout, rider_payout, payment_method, payment_status,
    service_type, delivery_mode, placed_at, picked_up_at
  ) VALUES (
    v_lo.order_no, v_lo.customer_id, v_lo.merchant_id,
    COALESCE(v_lo.leg2_rider_id, v_lo.leg1_rider_id),
    'delivering'::public.order_status,
    v_lo.shop_lat, v_lo.shop_lng, COALESCE(NULLIF(v_lo.shop_address, ''), v_lo.shop_name, 'จุดซักผ้า'),
    v_lo.pickup_lat, v_lo.pickup_lng, COALESCE(NULLIF(v_lo.pickup_address, ''), 'ที่อยู่ลูกค้า'),
    COALESCE(v_lo.customer_phone, ''), COALESCE(v_lo.distance_km, 0), 1, v_delivery, v_subtotal,
    COALESCE(v_lo.customer_platform_fee, 2)::integer,
    COALESCE(v_lo.merchant_platform_fee, 2),
    COALESCE(v_lo.total_amount, v_subtotal + v_delivery + COALESCE(v_lo.customer_platform_fee, 2)),
    0, 0, true, 'DUMRI Laundry GP 0% pass-through',
    COALESCE(v_lo.merchant_payout, GREATEST(0, v_subtotal - COALESCE(v_lo.merchant_platform_fee, 2))),
    v_ledger_rider_payout, 'promptpay'::public.payment_method, 'unpaid'::public.payment_status,
    'parcel', 'delivery', v_lo.created_at, COALESCE(v_lo.paid_at, v_lo.created_at)
  )
  RETURNING id INTO v_order_id;

  UPDATE public.orders
  SET payment_status = 'paid'::public.payment_status,
      status = 'delivered'::public.order_status,
      delivered_at = COALESCE(v_lo.completed_at, now())
  WHERE id = v_order_id;

  UPDATE public.laundry_orders
  SET ledger_order_id = v_order_id, updated_at = now()
  WHERE id = p_laundry_order_id;

  RETURN v_order_id;
END;
$function$;

-- 12. Admin Pending Laundry Slips & Verification (supports early QR slips & extra-charge difference slips)
CREATE OR REPLACE FUNCTION public.fn_admin_list_pending_laundry_payments(p_limit integer DEFAULT 50)
RETURNS SETOF laundry_orders
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('payments.verify');
  RETURN QUERY
  SELECT *
  FROM public.laundry_orders
  WHERE status NOT IN ('completed', 'cancelled')
    AND (
      (slip_verify_status = 'pending_admin' AND payment_status IN ('awaiting_qr_payment', 'awaiting_inspection'))
      OR (extra_charge_status = 'pending_admin' AND extra_charge_amount > 0)
    )
  ORDER BY COALESCE(slip_submitted_at, updated_at) ASC, id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_laundry_payment(
  p_order_id bigint,
  p_approve boolean,
  p_note text DEFAULT NULL::text
)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_uid bigint := public.fn_assert_admin_permission('payments.verify');
  v_lo public.laundry_orders%ROWTYPE;
  v_reject_note text;
  v_was_leg1_settled boolean := false;
  v_at_washer boolean := false;
  v_standalone record;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF v_admin_uid IS NULL THEN
    RAISE EXCEPTION 'ต้องเป็นแอดมินที่มีสิทธิ์ตรวจสลิปเท่านั้น' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้า #% ในระบบ', p_order_id;
  END IF;

  -- Branch A: Extra-charge difference slip review
  IF COALESCE(v_lo.extra_charge_status, 'none') = 'pending_admin' THEN
    IF COALESCE(p_approve, false) THEN
      SELECT s.id, s.slip_hash, s.bank_trans_ref
      INTO v_standalone
      FROM public.verified_standalone_slips s
      WHERE s.order_ref = v_lo.order_no || '-DIFF'
        AND s.service_type = 'laundry'
      ORDER BY s.id DESC
      LIMIT 1;

      IF FOUND THEN
        PERFORM public.fn_assert_slip_not_replayed(
          v_standalone.slip_hash,
          v_standalone.bank_trans_ref,
          'verified_standalone_slips',
          v_standalone.id
        );
      END IF;

      UPDATE public.laundry_orders
      SET extra_charge_status = 'paid',
          extra_charge_reject_reason = NULL,
          extra_charge_paid_at = now(),
          paid_amount = total_amount,
          updated_at = now()
      WHERE id = p_order_id
      RETURNING * INTO v_out;

      INSERT INTO public.laundry_status_logs (
        laundry_order_id, status, actor_user_id, actor_type, note
      ) VALUES (
        p_order_id,
        v_lo.status,
        v_admin_uid,
        'admin',
        'แอดมินยืนยันสลิปส่วนต่างน้ำหนักผ้าเพิ่ม +฿' || ROUND(COALESCE(v_lo.extra_charge_amount, 0), 2)::text || ' เรียบร้อย'
      );

      IF v_lo.leg2_rider_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, body, data)
        VALUES (
          v_lo.leg2_rider_id,
          'payment'::public.notif_type,
          '✅ แอดมินยืนยันส่วนต่างครบแล้ว #' || v_lo.order_no,
          'ส่งมอบผ้าสะอาดคืนลูกค้าและถ่ายรูปปิดงานขาที่ 2 ได้ทันที',
          jsonb_build_object('event', 'laundry_diff_paid_rider', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'rider')
        );
      END IF;

      RETURN v_out;
    END IF;

    v_reject_note := COALESCE(NULLIF(btrim(p_note), ''), 'สลิปส่วนต่างไม่ผ่านการตรวจสอบ กรุณาแนบสลิป PromptPay ที่ถูกต้องใหม่อีกครั้ง');
    UPDATE public.laundry_orders
    SET extra_charge_status = 'rejected',
        extra_charge_reject_reason = v_reject_note,
        extra_charge_slip_url = NULL,
        updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note
    ) VALUES (
      p_order_id,
      v_lo.status,
      v_admin_uid,
      'admin',
      v_reject_note
    );

    RETURN v_out;
  END IF;

  -- Branch B: Initial QR slip review
  IF v_lo.slip_verify_status <> 'pending_admin' THEN
    RAISE EXCEPTION 'รายการสลิปนี้ถูกตรวจสอบไปแล้วหรือไม่อยู่ในสถานะรอตรวจ' USING ERRCODE = '23514';
  END IF;

  v_at_washer := (v_lo.status = 'received_inspecting_payment' OR v_lo.leg1_status = 'delivered');

  IF COALESCE(p_approve, false) THEN
    IF NULLIF(btrim(COALESCE(v_lo.payment_slip_url, '')), '') IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.laundry_orders lo2
      WHERE lo2.id <> p_order_id
        AND lo2.payment_slip_url = v_lo.payment_slip_url
        AND lo2.payment_status = 'paid'
    ) THEN
      RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำกับออเดอร์ซัก-อบผ้ารายการอื่น' USING ERRCODE = '23505';
    END IF;

    SELECT s.id, s.slip_hash, s.bank_trans_ref
    INTO v_standalone
    FROM public.verified_standalone_slips s
    WHERE s.order_ref = v_lo.order_no
      AND s.service_type = 'laundry'
    ORDER BY s.id DESC
    LIMIT 1;

    IF FOUND THEN
      PERFORM public.fn_assert_slip_not_replayed(
        v_standalone.slip_hash,
        v_standalone.bank_trans_ref,
        'verified_standalone_slips',
        v_standalone.id
      );
    ELSE
      PERFORM public.fn_assert_slip_not_replayed(
        NULLIF(btrim(COALESCE(v_lo.payment_slip_url, '')), ''),
        NULL,
        'laundry_orders',
        p_order_id
      );
    END IF;

    v_was_leg1_settled := COALESCE(v_lo.leg1_payout_settled, false);
    PERFORM set_config('dumri.internal_laundry_tx', '1', true);

    UPDATE public.laundry_orders
    SET payment_status = 'paid',
        paid_amount = total_amount,
        slip_verify_status = 'admin_verified',
        slip_reject_reason = NULL,
        paid_at = now(),
        status = CASE WHEN v_lo.status = 'received_inspecting_payment' THEN 'waiting_machine' ELSE v_lo.status END,
        leg1_payout_settled = CASE WHEN v_at_washer THEN true ELSE leg1_payout_settled END,
        updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    IF v_at_washer THEN
      PERFORM public.fn_credit_laundry_rider_wallet(
        v_lo.leg1_rider_id,
        v_lo.id,
        'leg1',
        v_lo.leg1_delivery_fee,
        v_lo.order_no
      );

      IF NOT v_was_leg1_settled AND v_lo.leg1_rider_id IS NOT NULL THEN
        UPDATE public.rider_profiles
        SET total_earned = COALESCE(total_earned, 0) + COALESCE(v_lo.leg1_delivery_fee, 0),
            completed_jobs = COALESCE(completed_jobs, 0) + 1
        WHERE user_id = v_lo.leg1_rider_id;
      END IF;
    END IF;

    INSERT INTO public.laundry_status_logs (
      laundry_order_id, status, actor_user_id, actor_type, note
    ) VALUES (
      p_order_id,
      v_out.status,
      v_admin_uid,
      'admin',
      CASE
        WHEN v_at_washer THEN 'แอดมินยืนยันสลิปชำระเงินเรียบร้อย (โอนค่ารอบไรเดอร์ขา 1 แล้ว) พร้อมนำผ้าเข้าเครื่อง'
        ELSE 'แอดมินยืนยันสลิปชำระเงินล่วงหน้าเรียบร้อยแล้ว เมื่อผ้าถึงร้านพาร์ทเนอร์เริ่มซักได้ทันที'
      END
    );
    RETURN v_out;
  END IF;

  v_reject_note := COALESCE(NULLIF(btrim(p_note), ''), 'สลิปไม่ผ่านการตรวจสอบ กรุณาแนบสลิป PromptPay ที่ถูกต้องใหม่อีกครั้ง');

  UPDATE public.laundry_orders
  SET payment_status = 'awaiting_qr_payment',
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
    v_lo.status,
    v_admin_uid,
    'admin',
    v_reject_note
  );

  RETURN v_out;
END;
$function$;

-- 13. Cancel Laundry Order: alert Admin & Customer for refund if customer paid upfront before washer accepted
CREATE OR REPLACE FUNCTION public.fn_laundry_cancel_order(p_order_id bigint, p_reason text DEFAULT NULL::text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_lo public.laundry_orders%ROWTYPE;
  v_actor_type text;
  v_clean_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'ยกเลิกคำสั่งซัก-อบผ้า');
  v_paid_amt numeric(10,2) := 0;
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
    IF v_lo.status = 'pending_washer' THEN
      v_actor_type := 'merchant';
    ELSIF v_lo.status = 'received_inspecting_payment'
          AND v_lo.payment_status = 'awaiting_qr_payment'
          AND COALESCE(v_lo.slip_verify_status, 'none') <> 'pending_admin'
          AND v_lo.qr_requested_at IS NOT NULL
          AND now() >= v_lo.qr_requested_at + interval '30 minutes' THEN
      v_actor_type := 'merchant';
      v_clean_reason := COALESCE(NULLIF(btrim(p_reason), ''), 'ลูกค้าไม่ชำระ PromptPay QR ภายใน 30 นาทีหลังผ้าถึงร้าน (ลูกค้ารับผ้าคืนที่ร้าน)');
    ELSE
      RAISE EXCEPTION 'ยกเลิกหลังรับงานได้เฉพาะกรณีลูกค้าไม่ชำระ QR เกิน 30 นาที (และไม่มีสลิปรอตรวจ) หรือติดต่อศูนย์ช่วยเหลือแอดมิน' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'ไม่มีสิทธิ์ยกเลิกคำสั่งซัก-อบผ้านี้' USING ERRCODE = '42501';
  END IF;

  v_paid_amt := CASE
    WHEN v_lo.payment_status = 'paid' THEN GREATEST(0, COALESCE(NULLIF(v_lo.paid_amount, 0), v_lo.total_amount))
    ELSE 0
  END;

  UPDATE public.laundry_orders
  SET status = 'cancelled',
      leg1_status = CASE WHEN leg1_status IN ('waiting', 'open') THEN 'cancelled' ELSE leg1_status END,
      leg2_status = CASE WHEN leg2_status IN ('waiting', 'open') THEN 'cancelled' ELSE leg2_status END,
      cancel_reason = v_clean_reason,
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
    v_clean_reason || CASE WHEN v_paid_amt > 0 THEN ' (มียอดชำระล่วงหน้า ฿' || ROUND(v_paid_amt, 2)::text || ' ส่งแจ้งแอดมินโอนคืน)' ELSE '' END
  );

  IF v_paid_amt > 0 THEN
    PERFORM public.fn_notify_active_admins(
      'payments.verify',
      'payment'::public.notif_type,
      '💸 คืนเงินซัก-อบผ้ายกเลิกก่อนรับงาน #' || v_lo.order_no,
      'ออเดอร์ #' || v_lo.order_no || ' ชำระ QR แล้ว ฿' || ROUND(v_paid_amt, 2)::text || ' ถูกยกเลิก (' || v_clean_reason || ') กรุณาตรวจสอบและโอนคืนลูกค้า ' || COALESCE(v_lo.customer_name, '') || ' (' || COALESCE(v_lo.customer_phone, '-') || ')',
      NULL,
      jsonb_build_object(
        'event', 'laundry_paid_cancelled_refund',
        'laundry_order_id', p_order_id,
        'order_no', v_lo.order_no,
        'amount', v_paid_amt,
        'action_url', '/(admin)/ledger'
      )
    );
  END IF;

  IF v_actor_type <> 'customer' AND v_lo.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.customer_id,
      'order'::public.notif_type,
      '❌ ยกเลิกออเดอร์ซัก-อบผ้า #' || v_lo.order_no,
      v_clean_reason || CASE WHEN v_paid_amt > 0 THEN ' • ระบบแจ้งแอดมินดำเนินการโอนคืนยอด ฿' || ROUND(v_paid_amt, 2)::text || ' ให้คุณแล้ว' ELSE '' END,
      jsonb_build_object('event', 'laundry_cancelled', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'customer')
    );
  END IF;

  IF v_actor_type = 'customer' AND v_lo.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.merchant_id,
      'order'::public.notif_type,
      '❌ ลูกค้ายกเลิกงานซัก-อบผ้า #' || v_lo.order_no,
      v_clean_reason,
      jsonb_build_object('event', 'laundry_cancelled', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'merchant')
    );
  END IF;

  RETURN v_out;
END;
$function$;

-- 14. Fix Registration Shell Coordinates (use 0, 0 sentinel instead of Si That / Tha Khantho)
--     so Merchant Register ALWAYS opens at the applicant's real live device GPS!
CREATE OR REPLACE FUNCTION public.fn_auth_register(
  p_phone text,
  p_full_name text,
  p_role text,
  p_password text,
  p_email text DEFAULT NULL::text,
  p_shop_name text DEFAULT NULL::text
)
RETURNS TABLE(id bigint, phone character varying, email character varying, full_name character varying, role user_role, status user_status, created_at timestamp with time zone)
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

  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้ลงทะเบียนบัญชีผู้ดูแลระบบผ่านช่องทางนี้' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_role := p_role::public.user_role;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'ประเภทบัญชีผู้ใช้ไม่ถูกต้อง' USING ERRCODE = '22023';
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

    IF v_role = 'customer'::public.user_role AND EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.normalized_phone = v_clean_phone
        AND bp.is_banned = true
    ) THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้ถูกระงับสิทธิ์การสั่งอาหารชั่วคราว กรุณาติดต่อฝ่ายสนับสนุน' USING ERRCODE = '42501';
    END IF;

    IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.role = v_role) THEN
      RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้มีบัญชีประเภทนี้อยู่แล้ว กรุณาเข้าสู่ระบบ หรือใช้เบอร์อื่น' USING ERRCODE = '23505';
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
    RAISE EXCEPTION 'อีเมลนี้มีบัญชีประเภทนี้อยู่แล้ว กรุณาเข้าสู่ระบบ หรือใช้อีเมลอื่น' USING ERRCODE = '23505';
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
      user_id, shop_name, shop_slug, phone, address_text, lat, lng, is_open, is_verified, zone_id, rating_avg, rating_count
    ) VALUES (
      v_user_id,
      COALESCE(NULLIF(btrim(p_shop_name), ''), v_clean_name),
      v_slug,
      v_clean_phone,
      'รอระบุที่อยู่ร้าน',
      0,
      0,
      false,
      false,
      NULL,
      0,
      0
    )
    ON CONFLICT (user_id) DO NOTHING;
  ELSIF v_role = 'rider'::public.user_role THEN
    INSERT INTO public.rider_profiles (
      user_id, national_id, vehicle_type, vehicle_plate, bank_name, bank_account, is_online, is_verified, zone,
      rating_avg, rating_count, completed_jobs, total_earned
    ) VALUES (
      v_user_id,
      '0000000000000',
      'รถจักรยานยนต์',
      'รอระบุทะเบียน',
      'รอระบุธนาคาร',
      'รอระบุเลขบัญชี',
      false,
      false,
      'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)',
      0,
      0,
      0,
      0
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
    VALUES (v_existing.id, v_clean_name, 'shop-' || v_existing.id || '-' || floor(random() * 8999 + 1000)::text, v_clean_phone, 'รอระบุที่อยู่ร้าน', 0, 0, false, false, NULL, 0, 0)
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

-- Clean up stale placeholder coordinates on unsubmitted shell rows & pending Kantharawichai test laundry row
UPDATE public.merchant_profiles
SET lat = 0, lng = 0
WHERE is_verified = false
  AND address_text = 'รอระบุที่อยู่ร้าน';

UPDATE public.merchant_profiles
SET lat = 16.2442, lng = 103.2614
WHERE is_verified = false
  AND address_text ILIKE '%กันทรวิชัย%'
  AND ABS(lat - 16.945) < 0.05
  AND ABS(lng - 103.238) < 0.05;

-- Lock internal ledger sync helper to service_role / internal SECURITY DEFINER callers only
REVOKE ALL ON FUNCTION public.fn_sync_laundry_order_to_merchant_ledger(BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sync_laundry_order_to_merchant_ledger(BIGINT) TO service_role;
