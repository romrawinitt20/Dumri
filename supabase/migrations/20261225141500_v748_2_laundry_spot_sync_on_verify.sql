-- ============================================================================
-- DUMRI v7.48.2: Auto-provision & sync laundromat_spots + default tiers when
--                Admin verifies a laundry merchant (fn_admin_verify_user)
-- ============================================================================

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

      -- If this is a DUMRI Laundry partner, enforce owner_managed spot-lock & auto-sync laundromat_spots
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
              lat = COALESCE(v_mp.lat, lat),
              lng = COALESCE(v_mp.lng, lng),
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
            COALESCE(v_mp.lat, 16.9688),
            COALESCE(v_mp.lng, 103.2185),
            v_mp.zone_id,
            v_mode,
            CASE WHEN v_mode = 'owner_managed' THEN p_user_id ELSE NULL END,
            true
          )
          RETURNING id INTO v_spot_id;
        END IF;

        -- Seed default drum tiers if the applicant could not insert before verification
        INSERT INTO public.laundry_machine_tiers (
          merchant_id, tier_code, label, max_weight_kg, wash_price, wash_duration_min, dry_price, dry_duration_min, is_active, sort_order
        ) VALUES
          (p_user_id, '9kg',  'ถังเล็ก ไม่เกิน 9 กก.', 9,  40, 25, 30, 25, true, 1),
          (p_user_id, '14kg', 'ถังกลาง 10–14 กก.',    14, 50, 30, 40, 30, true, 2),
          (p_user_id, '18kg', 'ถังใหญ่ 15–18 กก.',    18, 60, 35, 50, 35, true, 3),
          (p_user_id, '20kg', 'ถังจัมโบ้ 19–20 กก.',  20, 70, 35, 50, 40, true, 4)
        ON CONFLICT (merchant_id, tier_code) DO NOTHING;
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

REVOKE ALL ON FUNCTION public.fn_admin_verify_user(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_verify_user(bigint, boolean) TO authenticated;
