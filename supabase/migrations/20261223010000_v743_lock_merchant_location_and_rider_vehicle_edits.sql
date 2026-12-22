-- ============================================================================
-- DUMRI v7.43: Lock Verified Merchant Store Location & Rider Vehicle Edits
-- Behind Admin Verification (GrabMerchant / GrabDriver / LINE MAN Standard)
-- ============================================================================

-- 1. Harden merchant_profiles trigger: verified merchants cannot directly alter
--    store location (address_text, lat, lng, zone_id) without Admin approval.
CREATE OR REPLACE FUNCTION public.trg_guard_merchant_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role public.user_role;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        SELECT role INTO v_user_role FROM public.users WHERE id = NEW.user_id;
        IF v_user_role IS DISTINCT FROM 'merchant'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: only merchant accounts can create merchant profiles' USING ERRCODE = '42501';
        END IF;
        NEW.is_verified := false;
        NEW.is_open := false;
        NEW.approved_by := NULL;
        NEW.approved_at := NULL;
        NEW.gp_tier_id := NULL;
        NEW.rating_avg := 0;
        NEW.rating_count := 0;
      ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
           OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
           OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
           OR NEW.gp_tier_id IS DISTINCT FROM OLD.gp_tier_id
           OR NEW.rating_avg IS DISTINCT FROM OLD.rating_avg
           OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
          RAISE EXCEPTION 'forbidden: merchant verification and rating fields are admin-managed'
            USING ERRCODE = '42501';
        END IF;
        IF OLD.is_verified = true AND (
           NEW.bank_name IS DISTINCT FROM OLD.bank_name
           OR NEW.bank_account IS DISTINCT FROM OLD.bank_account
           OR NEW.bank_account_name IS DISTINCT FROM OLD.bank_account_name
           OR NEW.national_id IS DISTINCT FROM OLD.national_id
           OR NEW.id_card_photo_url IS DISTINCT FROM OLD.id_card_photo_url
           OR NEW.passbook_photo_url IS DISTINCT FROM OLD.passbook_photo_url
           OR NEW.tax_id IS DISTINCT FROM OLD.tax_id
           OR NEW.address_text IS DISTINCT FROM OLD.address_text
           OR NEW.lat IS DISTINCT FROM OLD.lat
           OR NEW.lng IS DISTINCT FROM OLD.lng
           OR NEW.zone_id IS DISTINCT FROM OLD.zone_id
        ) THEN
          RAISE EXCEPTION 'forbidden: verified merchant store location, bank, and KYC details require admin approval'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.is_open = true AND OLD.is_verified IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'forbidden: unverified merchant cannot open storefront'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- 2. Harden rider_profiles trigger: verified riders cannot directly alter
--    any vehicle make/model/color/type/plate/photo without Admin approval
--    (while approved dual-vehicle riders can still switch active_vehicle_type).
CREATE OR REPLACE FUNCTION public.trg_guard_rider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role public.user_role;
  v_policy record;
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

-- 3. Upgrade fn_admin_resolve_partner_change_request:
--    - Applies storefront_photo_url & syncs owner-managed laundromat_spots on merchant location approval
--    - Applies full single + dual vehicle fields & syncs active_vehicle_type on rider vehicle approval
--    - Strictly restricts approval to non-investor admins with users.verify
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
        storefront_image_url = COALESCE(NULLIF(btrim(v_rd->>'storefront_photo_url'), ''), mp.storefront_image_url)
    WHERE mp.user_id = v_req.partner_user_id;

    -- Sync owner-managed laundromat spot coordinates when laundry store relocation is approved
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
        motorcycle_photo_url = COALESCE(NULLIF(btrim(v_rd->>'motorcycle_photo_url'), ''), rp.motorcycle_photo_url),
        car_plate = COALESCE(NULLIF(btrim(v_rd->>'car_plate'), ''), rp.car_plate),
        car_model = COALESCE(NULLIF(btrim(v_rd->>'car_model'), ''), rp.car_model),
        car_license_no = COALESCE(NULLIF(btrim(v_rd->>'car_license_no'), ''), rp.car_license_no),
        car_photo_url = COALESCE(NULLIF(btrim(v_rd->>'car_photo_url'), ''), rp.car_photo_url),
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
        vehicle_photo_url = COALESCE(NULLIF(btrim(v_rd->>'vehicle_photo_url'), ''), rp.vehicle_photo_url)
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

  FOR v_support_path IN
    SELECT DISTINCT val
    FROM unnest(ARRAY[
      NULLIF(btrim(COALESCE(v_rd->>'supporting_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'driver_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'motorcycle_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'car_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'passbook_photo_url', '')), '')
    ]) AS val
    WHERE val IS NOT NULL AND val !~* '^https?://' AND val !~* '^file://'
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

REVOKE ALL ON FUNCTION public.fn_admin_resolve_partner_change_request(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_resolve_partner_change_request(bigint, boolean, text) TO authenticated, service_role;
