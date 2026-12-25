-- =============================================================================
-- DUMRI v7.52 Phase 3: End-to-End Business Loop Connections & Multi-Shop Polish
-- Rules:
--   1. Atomic Multi-Shop bundle rider cancel & immediate Smart-Wave re-dispatch
--   2. DUMRI Coin support for ShopeeFood 'placed' PromptPay orders + Multi-Shop bundles
--      + Bundle rebalancing coin transfer + 1-checkout logical bundle coin eligibility
--   3. Smart-Wave dispatch full bundle cash credit & incoming bundle slot check
--   4. Multi-Shop bundle customer bulk cancel of unaccepted sub-orders
--   5. Rule #26 No-Show Return shared bundle GPS checkpoint & wait-time gate
--   6. DUMRI Laundry > 20 kg car-mode visibility in fn_laundry_open_rider_legs
--   7. Rule #55 Cross-Role Verified Rider KYC reuse for Community Technicians
-- =============================================================================

-- 1. Helper: Cross-role verified Rider KYC check (Defense-in-Depth against phone spoofing)
CREATE OR REPLACE FUNCTION public.fn_my_verified_rider_kyc_status(
  p_national_id text DEFAULT NULL::text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_auth_uid uuid := auth.uid();
  v_user public.users%ROWTYPE;
  v_auth_phone text := '';
  v_user_norm_phone text := '';
  v_auth_norm_phone text := '';
  v_user_email text := '';
  v_clean_nid text := regexp_replace(COALESCE(p_national_id, ''), '\D', '', 'g');
BEGIN
  IF v_auth_uid IS NULL OR v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  IF NOT FOUND OR v_user.status IN ('banned'::public.user_status, 'suspended'::public.user_status, 'disqualified'::public.user_status) THEN
    RETURN false;
  END IF;

  -- Direct same-user verified rider check
  IF EXISTS (
    SELECT 1
    FROM public.rider_profiles rp
    WHERE rp.user_id = v_uid
      AND rp.is_verified = true
  ) AND v_user.status = 'active'::public.user_status THEN
    RETURN true;
  END IF;

  SELECT COALESCE(au.phone, '') INTO v_auth_phone
  FROM auth.users au
  WHERE au.id = v_auth_uid;

  v_user_norm_phone := public.fn_normalize_thai_phone(COALESCE(v_user.phone, ''));
  v_auth_norm_phone := public.fn_normalize_thai_phone(COALESCE(v_auth_phone, ''));
  v_user_email := lower(btrim(COALESCE(v_user.email, '')));

  -- Cross-role verified rider match (requires cryptographic auth link or phone+13-digit National ID match)
  RETURN EXISTS (
    SELECT 1
    FROM public.users ru
    JOIN public.rider_profiles rp ON rp.user_id = ru.id
    WHERE ru.role = 'rider'::public.user_role
      AND ru.status = 'active'::public.user_status
      AND rp.is_verified = true
      AND (
        ru.auth_uid = v_auth_uid
        OR (
          length(v_auth_norm_phone) >= 9
          AND public.fn_normalize_thai_phone(COALESCE(ru.phone, '')) = v_auth_norm_phone
        )
        OR (
          v_user_email <> ''
          AND v_user_email NOT LIKE '%@phone.dumri.app'
          AND lower(btrim(COALESCE(ru.email, ''))) = v_user_email
        )
        OR (
          length(v_user_norm_phone) >= 9
          AND public.fn_normalize_thai_phone(COALESCE(ru.phone, '')) = v_user_norm_phone
          AND v_user_email = (regexp_replace(v_user_norm_phone, '^66', '0') || '@phone.dumri.app')
        )
        OR (
          length(v_clean_nid) = 13
          AND length(v_user_norm_phone) >= 9
          AND public.fn_normalize_thai_phone(COALESCE(ru.phone, '')) = v_user_norm_phone
          AND regexp_replace(COALESCE(rp.national_id, ''), '\D', '', 'g') = v_clean_nid
        )
      )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_my_verified_rider_kyc_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_my_verified_rider_kyc_status(text) TO authenticated, service_role;


-- 2. Upgrade fn_community_register_or_update_provider to use fn_my_verified_rider_kyc_status
CREATE OR REPLACE FUNCTION public.fn_community_register_or_update_provider(
  p_provider_kind text,
  p_category text,
  p_sub_skills text[],
  p_display_name text,
  p_phone text,
  p_bio text,
  p_starting_rate_baht numeric,
  p_rate_unit_label text,
  p_province_code text,
  p_district_code text,
  p_base_address_text text,
  p_base_lat double precision,
  p_base_lng double precision,
  p_national_id text DEFAULT NULL::text,
  p_id_card_photo_path text DEFAULT NULL::text,
  p_selfie_photo_path text DEFAULT NULL::text,
  p_training_cert_path text DEFAULT NULL::text,
  p_no_deposit_pledge_accepted boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_user RECORD;
  v_existing public.community_providers%ROWTYPE;
  v_has_existing BOOLEAN := FALSE;
  v_is_verified_rider BOOLEAN := FALSE;
  v_clean_nid TEXT := regexp_replace(COALESCE(p_national_id, ''), '\D', '', 'g');
  v_nid_hash TEXT;
  v_requires_cert BOOLEAN := FALSE;
  v_is_rescue_kind BOOLEAN := (p_provider_kind IN ('rescue_volunteer', 'both'));
  v_cert_path TEXT := NULLIF(btrim(COALESCE(p_training_cert_path, '')), '');
  v_point extensions.geography(Point, 4326);
  v_nominee_conflict BOOLEAN := FALSE;
  v_nominee_name TEXT := NULL;
  v_provider_id BIGINT;
  v_status TEXT := 'pending';
  v_was_approved_rescue BOOLEAN := FALSE;
  v_escalating_category BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนลงทะเบียนผู้ให้บริการ';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  IF NOT FOUND OR v_user.status IN ('banned', 'suspended', 'disqualified') THEN
    RAISE EXCEPTION 'บัญชีของคุณไม่สามารถสมัครให้บริการได้ในขณะนี้';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.community_user_sanctions s
    WHERE s.user_id = v_uid
      AND s.is_active = TRUE
      AND s.sanction_type IN ('deposit_permanent_ban', 'sos_false_alarm_ban')
      AND (s.banned_until IS NULL OR s.banned_until > NOW())
  ) THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์จากข้อร้องเรียนหรือการละเมิดกติกาแพลตฟอร์ม';
  END IF;

  IF p_no_deposit_pledge_accepted IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ต้องกดยอมรับคำมั่นห้ามเรียกเก็บเงินมัดจำล่วงหน้าก่อนบันทึกข้อมูล (กฎข้อ 24)';
  END IF;

  IF p_base_lat IS NULL OR p_base_lng IS NULL OR abs(p_base_lat) < 0.01 OR abs(p_base_lng) < 0.01 THEN
    RAISE EXCEPTION 'กรุณาปักหมุดพิกัดฐานปฏิบัติงานบนแผนที่ให้ถูกต้อง (กฎข้อ 18)';
  END IF;

  SELECT * INTO v_existing FROM public.community_providers WHERE user_id = v_uid;
  v_has_existing := FOUND;
  IF v_has_existing AND v_existing.verification_status = 'banned_deposit_violation' THEN
    RAISE EXCEPTION 'บัญชีผู้ให้บริการนี้ถูกระงับสิทธิ์ถาวรเนื่องจากฝ่าฝืนกฎห้ามเก็บมัดจำ';
  END IF;

  -- Rule #55: Support both same-user and cross-role verified DUMRI Rider KYC reuse
  v_is_verified_rider := public.fn_my_verified_rider_kyc_status(p_national_id);

  IF NOT v_is_verified_rider AND COALESCE(v_existing.verification_status, '') IS DISTINCT FROM 'approved' THEN
    IF length(btrim(COALESCE(p_id_card_photo_path, COALESCE(v_existing.id_card_photo_path, '')))) = 0 THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปบัตรประชาชน (กฎข้อ 15)';
    END IF;
    IF length(btrim(COALESCE(p_selfie_photo_path, COALESCE(v_existing.selfie_photo_path, '')))) = 0 THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปเซลฟี่ใบหน้าตรงโดยไม่ต้องถือบัตร (กฎข้อ 15)';
    END IF;
  END IF;

  IF v_cert_path IS NOT NULL THEN
    IF v_cert_path !~ ('^' || v_uid::text || '/community_training_cert_[^/]+$') THEN
      RAISE EXCEPTION 'ตำแหน่งไฟล์ใบรับรองการอบรมไม่ถูกต้อง';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM storage.objects so
      WHERE so.bucket_id = 'community-sos-media' AND so.name = v_cert_path
    ) THEN
      RAISE EXCEPTION 'ไม่พบไฟล์ใบรับรองการอบรมในระบบ กรุณาอัปโหลดใหม่';
    END IF;
  END IF;

  v_requires_cert := (v_is_rescue_kind OR p_category IN ('auto_emergency', 'ac_appliance', 'rescue_volunteer'));
  IF v_requires_cert AND COALESCE(v_cert_path, COALESCE(v_existing.training_cert_path, '')) = '' THEN
    RAISE EXCEPTION 'หมวดงานเฉพาะทางหรืออาสาสมัครกู้ชีพ ต้องแนบใบอบรมหรือหนังสือรับรองการทำงานที่เกี่ยวข้อง (กฎข้อ 10)';
  END IF;

  IF length(v_clean_nid) = 13 THEN
    v_nid_hash := encode(extensions.digest(convert_to(v_clean_nid, 'UTF8'), 'sha256'), 'hex');
  ELSE
    v_nid_hash := COALESCE(v_existing.national_id_hash, '');
  END IF;

  v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_base_lng, p_base_lat), 4326)::extensions.geography;
  SELECT cp.display_name INTO v_nominee_name
  FROM public.community_providers cp
  WHERE cp.user_id <> v_uid
    AND cp.category = p_category
    AND cp.verification_status IN ('approved', 'pending')
    AND cp.is_online = TRUE
    AND cp.base_geog IS NOT NULL
    AND extensions.ST_DWithin(cp.base_geog, v_point, 200)
  LIMIT 1;
  v_nominee_conflict := (v_nominee_name IS NOT NULL);

  v_was_approved_rescue := (
    v_has_existing
    AND v_existing.verification_status = 'approved'
    AND v_existing.provider_kind IN ('rescue_volunteer', 'both')
  );
  v_escalating_category := (
    v_requires_cert
    AND (
      NOT v_has_existing
      OR v_existing.verification_status IS DISTINCT FROM 'approved'
      OR (v_is_rescue_kind AND NOT v_was_approved_rescue)
      OR (p_category IS DISTINCT FROM v_existing.category)
    )
  );

  IF v_is_rescue_kind OR v_escalating_category THEN
    IF v_has_existing AND v_existing.verification_status = 'approved' AND v_was_approved_rescue AND p_category = v_existing.category THEN
      v_status := 'approved';
    ELSE
      v_status := 'pending';
    END IF;
  ELSIF v_is_verified_rider AND NOT v_has_existing AND NOT v_requires_cert THEN
    v_status := 'approved';
  ELSIF v_has_existing AND v_existing.verification_status = 'approved' THEN
    v_status := 'approved';
  ELSE
    v_status := 'pending';
  END IF;

  INSERT INTO public.community_providers (
    user_id, provider_kind, category, sub_skills, display_name, phone, bio,
    starting_rate_baht, rate_unit_label, province_code, district_code,
    base_address_text, base_lat, base_lng, base_geog,
    verification_status, reused_rider_kyc, national_id_hash,
    id_card_photo_path, selfie_photo_path, training_cert_path,
    no_deposit_pledge_accepted, nominee_flagged, nominee_flag_note,
    approved_at
  ) VALUES (
    v_uid, p_provider_kind, p_category, COALESCE(p_sub_skills, '{}'),
    btrim(p_display_name), btrim(COALESCE(NULLIF(p_phone, ''), v_user.phone)), COALESCE(p_bio, ''),
    p_starting_rate_baht, COALESCE(NULLIF(p_rate_unit_label, ''), 'งาน'),
    COALESCE(p_province_code, ''), COALESCE(p_district_code, ''),
    COALESCE(p_base_address_text, ''), p_base_lat, p_base_lng, v_point,
    v_status, v_is_verified_rider, NULLIF(v_nid_hash, ''),
    CASE WHEN v_status = 'approved' THEN NULL ELSE NULLIF(btrim(COALESCE(p_id_card_photo_path, '')), '') END,
    CASE WHEN v_status = 'approved' THEN NULL ELSE NULLIF(btrim(COALESCE(p_selfie_photo_path, '')), '') END,
    v_cert_path,
    TRUE, v_nominee_conflict,
    CASE WHEN v_nominee_conflict THEN 'พบผู้ให้บริการหมวดเดียวกันในระยะต่ำกว่า 200 ม. (' || v_nominee_name || ')' ELSE NULL END,
    CASE WHEN v_status = 'approved' THEN NOW() ELSE NULL END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    provider_kind = EXCLUDED.provider_kind,
    category = EXCLUDED.category,
    sub_skills = EXCLUDED.sub_skills,
    display_name = EXCLUDED.display_name,
    phone = EXCLUDED.phone,
    bio = EXCLUDED.bio,
    starting_rate_baht = EXCLUDED.starting_rate_baht,
    rate_unit_label = EXCLUDED.rate_unit_label,
    province_code = EXCLUDED.province_code,
    district_code = EXCLUDED.district_code,
    base_address_text = EXCLUDED.base_address_text,
    base_lat = EXCLUDED.base_lat,
    base_lng = EXCLUDED.base_lng,
    base_geog = EXCLUDED.base_geog,
    reused_rider_kyc = v_is_verified_rider OR community_providers.reused_rider_kyc,
    national_id_hash = COALESCE(NULLIF(v_nid_hash, ''), community_providers.national_id_hash),
    id_card_photo_path = CASE
      WHEN v_status = 'approved' THEN NULL
      ELSE COALESCE(NULLIF(btrim(COALESCE(p_id_card_photo_path, '')), ''), community_providers.id_card_photo_path)
    END,
    selfie_photo_path = CASE
      WHEN v_status = 'approved' THEN NULL
      ELSE COALESCE(NULLIF(btrim(COALESCE(p_selfie_photo_path, '')), ''), community_providers.selfie_photo_path)
    END,
    training_cert_path = COALESCE(v_cert_path, community_providers.training_cert_path),
    no_deposit_pledge_accepted = TRUE,
    nominee_flagged = v_nominee_conflict,
    nominee_flag_note = CASE WHEN v_nominee_conflict THEN 'พบผู้ให้บริการหมวดเดียวกันในระยะต่ำกว่า 200 ม. (' || v_nominee_name || ')' ELSE NULL END,
    verification_status = v_status,
    approved_at = CASE WHEN v_status = 'approved' THEN COALESCE(community_providers.approved_at, NOW()) ELSE NULL END
  RETURNING id INTO v_provider_id;

  IF v_status = 'pending' AND (NOT v_has_existing OR v_existing.verification_status IS DISTINCT FROM 'pending') THEN
    PERFORM public.fn_notify_active_admins(
      'users.verify',
      'system'::public.notif_type,
      '🛠️ ผู้สมัครช่าง/อาสาใหม่: ' || btrim(p_display_name),
      'หมวด ' || COALESCE(p_category, '-') || ' — แตะเพื่อตรวจสอบเอกสาร KYC',
      NULL,
      jsonb_build_object('event', 'community_provider_pending', 'provider_id', v_provider_id, 'action_url', '/(admin)/community-sos')
    );
  END IF;

  RETURN jsonb_build_object(
    'provider_id', v_provider_id,
    'verification_status', v_status,
    'reused_rider_kyc', v_is_verified_rider,
    'nominee_flagged', v_nominee_conflict
  );
END;
$function$;


-- 3. Upgrade fn_laundry_open_rider_legs to show > 20 kg laundry legs to car-mode riders
CREATE OR REPLACE FUNCTION public.fn_laundry_open_rider_legs()
RETURNS SETOF laundry_orders
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT lo.*
  FROM public.laundry_orders lo
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = lo.merchant_id
  JOIN public.users u ON u.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  CROSS JOIN LATERAL (
    SELECT
      CASE WHEN lo.leg1_status = 'open' AND lo.status = 'pickup_in_progress' THEN lo.pickup_lat ELSE lo.shop_lat END AS orig_lat,
      CASE WHEN lo.leg1_status = 'open' AND lo.status = 'pickup_in_progress' THEN lo.pickup_lng ELSE lo.shop_lng END AS orig_lng,
      CASE WHEN lo.leg1_status = 'open' AND lo.status = 'pickup_in_progress' THEN lo.pickup_address ELSE lo.shop_address END AS orig_addr
  ) leg_pt
  WHERE auth.uid() IS NOT NULL
    AND u.auth_uid = auth.uid()
    AND u.role = 'rider'::public.user_role
    AND u.status = 'active'::public.user_status
    AND rp.is_verified = true
    AND rp.is_online = true
    AND (
      COALESCE(public.fn_rider_active_vehicle(u.id), 'motorcycle') = 'motorcycle'
      OR (
        COALESCE(public.fn_rider_active_vehicle(u.id), 'motorcycle') = 'car'
        AND COALESCE(lo.actual_weight_kg, lo.estimated_weight_kg, 0) > 20
      )
    )
    AND lo.customer_id IS DISTINCT FROM u.id
    AND lo.merchant_id IS DISTINCT FROM u.id
    AND (
      (lo.leg1_status = 'open' AND lo.leg1_rider_id IS NULL AND lo.status = 'pickup_in_progress')
      OR (lo.leg2_status = 'open' AND lo.leg2_rider_id IS NULL AND lo.status = 'ready_for_return')
    )
    AND public.fn_is_rider_in_local_district_wave2(
      leg_pt.orig_lat,
      leg_pt.orig_lng,
      mp.zone_id,
      COALESCE(leg_pt.orig_addr, ''),
      rp.last_lat,
      rp.last_lng,
      rp.last_location_at,
      rp.zone_id,
      rp.zone
    )
  ORDER BY
    CASE
      WHEN leg_pt.orig_lat IS NOT NULL AND leg_pt.orig_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
        THEN public.fn_distance_km(leg_pt.orig_lat, leg_pt.orig_lng, rp.last_lat, rp.last_lng)
      ELSE NULL
    END ASC NULLS LAST,
    lo.created_at ASC;
$function$;


-- 4. Upgrade fn_dispatch_order_smart_wave for Multi-Shop Bundle slots, credit & total payout
CREATE OR REPLACE FUNCTION public.fn_dispatch_order_smart_wave(
  p_order_id bigint,
  p_exclude_rider_id bigint DEFAULT NULL::bigint,
  p_is_ready_alert boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_shop_name text := NULL;
  v_shop_lat numeric := NULL;
  v_shop_lng numeric := NULL;
  v_shop_zone_id bigint := NULL;
  v_shop_addr text := '';
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_origin_addr text;
  v_order_no text;
  v_service text;
  v_req_vehicle text;
  v_req_credit numeric(12,2) := 0;
  v_bundle_slots integer := 1;
  v_display_payout numeric(12,2) := 0;
  v_job_title text;
  v_job_body text;
  v_wave1_ids bigint[] := '{}'::bigint[];
  v_notified_cnt integer := 0;
  v_rec record;
BEGIN
  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR v_o.rider_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_unassigned');
  END IF;

  IF v_o.merchant_id IS NOT NULL THEN
    SELECT mp.shop_name, mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
      INTO v_shop_name, v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_o.merchant_id
    LIMIT 1;
  END IF;

  v_origin_lat := COALESCE(v_o.pickup_lat, v_shop_lat);
  v_origin_lng := COALESCE(v_o.pickup_lng, v_shop_lng);
  v_origin_addr := COALESCE(NULLIF(btrim(v_shop_addr), ''), v_o.pickup_address, '');
  v_order_no := COALESCE(v_o.order_no, '#' || v_o.id::text);
  v_service := lower(COALESCE(v_o.service_type, 'food'));
  v_req_vehicle := public.fn_order_required_vehicle(v_service, v_o.vehicle_type);

  IF v_o.bundle_group_id IS NOT NULL THEN
    SELECT
      GREATEST(1, COUNT(*)::int),
      COALESCE(SUM(public.fn_required_rider_cash_credit(
        lower(COALESCE(bo.service_type, 'food')),
        bo.subtotal,
        bo.platform_fee,
        bo.payment_method::text
      )), 0)::numeric(12,2),
      COALESCE(SUM(COALESCE(bo.rider_payout, 0)), COALESCE(v_o.rider_payout, 15))::numeric(12,2)
    INTO v_bundle_slots, v_req_credit, v_display_payout
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);
  ELSE
    v_bundle_slots := 1;
    v_req_credit := public.fn_required_rider_cash_credit(
      v_service,
      v_o.subtotal,
      v_o.platform_fee,
      v_o.payment_method::text
    );
    v_display_payout := COALESCE(v_o.rider_payout, 15);
  END IF;

  IF p_is_ready_alert THEN
    v_job_title := CASE WHEN v_bundle_slots >= 2 THEN '🍽️ งานสั่งพ่วง (' || v_bundle_slots::text || ' ร้าน) พร้อมรับ!' ELSE '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!' END;
    v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' พร้อมรับแล้ว ค่ารอบ ฿' || v_display_payout::text;
  ELSIF v_service = 'ride' THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚗 มีงานเรียกรถยนต์ใหม่!' ELSE '🛵 มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSIF v_service IN ('mart', 'parcel', 'express') THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚚 มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSIF v_bundle_slots >= 2 THEN
    v_job_title := '🛍️ มีงานสั่งพ่วง ' || v_bundle_slots::text || ' ร้าน (โบนัส +฿1)!';
    v_job_body := 'เริ่มที่ ' || COALESCE(NULLIF(btrim(v_shop_name), ''), v_order_no) ||
      ' ค่ารอบรวม ฿' || v_display_payout::text;
  ELSE
    v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
    v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' ค่ารอบ ฿' || v_display_payout::text;
  END IF;

  IF p_is_ready_alert
     AND p_exclude_rider_id IS NULL
     AND v_o.rider_wave2_at IS NOT NULL
     AND now() >= v_o.rider_wave2_at THEN
    UPDATE public.orders
    SET rider_wave2_notified = true
    WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
       OR id = v_o.id;

    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        CASE
          WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
            THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
          ELSE NULL
        END AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND u.id IS DISTINCT FROM v_o.customer_id
        AND u.id IS DISTINCT FROM v_o.merchant_id
        AND (
          v_o.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_o.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
        AND public.fn_is_rider_in_local_district_wave2(
          v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
          rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
        )
      ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        v_job_title,
        v_job_body,
        v_o.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 2,
          'order_id', v_o.id,
          'order_no', v_o.order_no,
          'bundle_group_id', v_o.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_o.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_o.payment_method::text,
          'subtotal', v_o.subtotal,
          'platform_fee', COALESCE(v_o.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_notified_cnt := v_notified_cnt + 1;
    END LOOP;

    RETURN jsonb_build_object('ok', true, 'wave', 2, 'notified', v_notified_cnt);
  END IF;

  IF v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL THEN
    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng) AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
        AND u.id IS DISTINCT FROM v_o.customer_id
        AND u.id IS DISTINCT FROM v_o.merchant_id
        AND (
          v_o.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_o.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND rp.last_lat IS NOT NULL
        AND rp.last_lng IS NOT NULL
        AND rp.last_location_at IS NOT NULL
        AND rp.last_location_at >= now() - interval '15 minutes'
        AND rp.last_lat BETWEEN (v_origin_lat - 0.035) AND (v_origin_lat + 0.035)
        AND rp.last_lng BETWEEN (v_origin_lng - 0.035) AND (v_origin_lng + 0.035)
        AND public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng) <= 3.0
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
      ORDER BY dist_km ASC, active_load ASC, u.id ASC
      LIMIT 5
    LOOP
      v_wave1_ids := array_append(v_wave1_ids, v_rec.rider_uid);
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        '⚡ ' || v_job_title,
        'สิทธิ์ใกล้ร้าน (' || COALESCE(v_rec.dist_km::text, '0') || ' กม.) • ' || v_job_body,
        v_o.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 1,
          'wave_window_sec', 20,
          'order_id', v_o.id,
          'order_no', v_o.order_no,
          'bundle_group_id', v_o.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_o.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_o.payment_method::text,
          'subtotal', v_o.subtotal,
          'platform_fee', COALESCE(v_o.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_notified_cnt := v_notified_cnt + 1;
    END LOOP;
  END IF;

  IF COALESCE(cardinality(v_wave1_ids), 0) > 0 THEN
    UPDATE public.orders
    SET rider_wave1_started_at = now(),
        rider_wave2_at = now() + interval '20 seconds',
        rider_wave2_notified = false,
        rider_wave1_rider_ids = v_wave1_ids
    WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
       OR id = v_o.id;

    RETURN jsonb_build_object(
      'ok', true,
      'wave', 1,
      'wave1_riders', v_wave1_ids,
      'notified', v_notified_cnt
    );
  END IF;

  UPDATE public.orders
  SET rider_wave1_started_at = now(),
      rider_wave2_at = now(),
      rider_wave2_notified = true,
      rider_wave1_rider_ids = '{}'::bigint[]
  WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
     OR id = v_o.id;

  FOR v_rec IN
    SELECT
      u.id AS rider_uid,
      CASE
        WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
          THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
        ELSE NULL
      END AS dist_km,
      public.fn_rider_total_active_workload(u.id) AS active_load
    FROM public.users u
    JOIN public.rider_profiles rp ON rp.user_id = u.id
    CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
    WHERE u.role = 'rider'::public.user_role
      AND u.status = 'active'::public.user_status
      AND rp.is_verified = true
      AND rp.is_online = true
      AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
      AND u.id IS DISTINCT FROM v_o.customer_id
      AND u.id IS DISTINCT FROM v_o.merchant_id
      AND (
        v_o.bundle_group_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.orders bo
          WHERE bo.bundle_group_id = v_o.bundle_group_id
            AND bo.merchant_id = u.id
        )
      )
      AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
      AND (
        CASE
          WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
          ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
        END
      )
      AND COALESCE(pol.is_debt_overdue, false) = false
      AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
      AND public.fn_is_rider_in_local_district_wave2(
        v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
        rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
      )
    ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
    LIMIT 30
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_rec.rider_uid,
      'order'::public.notif_type,
      v_job_title,
      v_job_body,
      v_o.id,
      jsonb_build_object(
        'event', 'rider_new_job',
        'dispatch_wave', 2,
        'order_id', v_o.id,
        'order_no', v_o.order_no,
        'bundle_group_id', v_o.bundle_group_id,
        'bundle_shop_count', v_bundle_slots,
        'service_type', v_service,
        'vehicle_type', v_req_vehicle,
        'shop_name', COALESCE(v_shop_name, ''),
        'rider_payout', v_display_payout,
        'distance_km', v_o.distance_km,
        'rider_to_shop_km', v_rec.dist_km,
        'payment_method', v_o.payment_method::text,
        'subtotal', v_o.subtotal,
        'platform_fee', COALESCE(v_o.platform_fee, 2),
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'rider'
      )
    );
    v_notified_cnt := v_notified_cnt + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'wave', 2, 'notified', v_notified_cnt);
END;
$function$;


-- 5. Upgrade fn_rider_cancel_job_with_reason for atomic Multi-Shop bundle unassign & immediate re-dispatch
CREATE OR REPLACE FUNCTION public.fn_rider_cancel_job_with_reason(
  p_order_id bigint,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_o public.orders%ROWTYPE;
  v_sib record;
  v_next_status public.order_status;
  v_lead_id bigint := NULL;
  v_lead_ready boolean := false;
  v_unassigned_ids bigint[] := '{}'::bigint[];
  v_order_no text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิกงานอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานที่อยู่ในความดูแลของคุณ';
  END IF;

  IF v_o.bundle_group_id IS NOT NULL THEN
    -- Lock all surviving sub-orders in the bundle atomically
    IF EXISTS (
      SELECT 1 FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.rider_id = v_me
        AND bo.status IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status)
    ) THEN
      RAISE EXCEPTION 'ไม่สามารถยกเลิกชุดงานสั่งพ่วงหลังรับอาหารจากร้านแรกแล้วได้ หากมีเหตุฉุกเฉินกรุณาติดต่อแอดมิน';
    END IF;

    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.rider_id = v_me
        AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
      FOR UPDATE
    LOOP
      v_next_status := CASE
        WHEN v_sib.ready_at IS NOT NULL THEN 'ready_for_pickup'::public.order_status
        ELSE 'preparing'::public.order_status
      END;

      UPDATE public.orders
      SET rider_id = NULL,
          status = v_next_status,
          cancel_reason = 'ไรเดอร์ขอยกเลิกงานและส่งต่อให้ไรเดอร์ท่านอื่น: ' || v_reason
      WHERE id = v_sib.id;

      v_unassigned_ids := array_append(v_unassigned_ids, v_sib.id);
      IF v_lead_id IS NULL THEN
        v_lead_id := v_sib.id;
        v_lead_ready := (v_sib.ready_at IS NOT NULL);
      END IF;

      IF v_sib.merchant_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
        VALUES (
          v_sib.merchant_id,
          'system'::public.notif_type,
          '🔄 เปลี่ยนไรเดอร์เข้ารับออเดอร์',
          'ออเดอร์ ' || COALESCE(v_sib.order_no, '#' || v_sib.id::text) || ' ไรเดอร์เดิมขอยกเลิก ระบบกำลังจัดหาไรเดอร์ท่านใหม่เข้ารับอาหาร',
          v_sib.id,
          jsonb_build_object('event', 'rider_cancelled_requeued', 'order_id', v_sib.id, 'order_no', v_sib.order_no, 'bundle_group_id', v_o.bundle_group_id, 'target_app_variant', 'merchant')
        );
      END IF;
    END LOOP;

    v_order_no := COALESCE(v_o.order_no, '#' || p_order_id::text);
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'system'::public.notif_type,
      '🔄 กำลังจัดหาไรเดอร์ท่านใหม่สำหรับชุดงานพ่วง',
      'ชุดคำสั่งซื้อ ' || v_order_no || ' ไรเดอร์เดิมติดเหตุจำเป็น ระบบกำลังส่งต่อให้ไรเดอร์ท่านอื่นเข้ารับทันที',
      COALESCE(v_lead_id, p_order_id),
      jsonb_build_object('event', 'rider_cancelled_requeued', 'order_id', COALESCE(v_lead_id, p_order_id), 'bundle_group_id', v_o.bundle_group_id, 'target_app_variant', 'customer')
    );

    IF v_lead_id IS NOT NULL THEN
      PERFORM public.fn_dispatch_order_smart_wave(v_lead_id, v_me, v_lead_ready);
    END IF;

    PERFORM public.fn_log('RIDER_CANCEL_REQUEUE', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' ยกเลิกส่งต่อชุดงานพ่วง (' || v_o.bundle_group_id || '): ' || v_reason);
    RETURN jsonb_build_object(
      'ok', true,
      'order_id', p_order_id,
      'bundle_group_id', v_o.bundle_group_id,
      'unassigned_order_ids', v_unassigned_ids,
      'requeued_status', COALESCE(v_next_status::text, 'preparing')
    );
  END IF;

  IF v_o.status NOT IN ('rider_assigned'::public.order_status) THEN
    RAISE EXCEPTION 'สามารถยกเลิกเพื่อส่งต่องานได้เฉพาะก่อนรับอาหารออกจากร้านเท่านั้น หากมีเหตุฉุกเฉินกรุณาติดต่อแอดมิน';
  END IF;

  IF COALESCE(v_o.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart') THEN
    v_next_status := 'placed'::public.order_status;
  ELSIF v_o.ready_at IS NOT NULL THEN
    v_next_status := 'ready_for_pickup'::public.order_status;
  ELSE
    v_next_status := 'preparing'::public.order_status;
  END IF;

  UPDATE public.orders
  SET rider_id = NULL,
      status = v_next_status,
      cancel_reason = 'ไรเดอร์ขอยกเลิกงานและส่งต่อให้ไรเดอร์ท่านอื่น: ' || v_reason
  WHERE id = p_order_id;

  v_order_no := COALESCE(v_o.order_no, '#' || p_order_id::text);

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id,
    'system'::public.notif_type,
    '🔄 กำลังจัดหาไรเดอร์ท่านใหม่',
    'ออเดอร์ ' || v_order_no || ' ไรเดอร์เดิมติดเหตุจำเป็น ระบบกำลังส่งต่อให้ไรเดอร์ท่านอื่นเข้ารับทันที',
    p_order_id,
    jsonb_build_object('event', 'rider_cancelled_requeued', 'order_id', p_order_id, 'order_no', v_o.order_no, 'target_app_variant', 'customer')
  );

  IF v_o.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.merchant_id,
      'system'::public.notif_type,
      '🔄 เปลี่ยนไรเดอร์เข้ารับออเดอร์',
      'ออเดอร์ ' || v_order_no || ' ไรเดอร์เดิมขอยกเลิก ระบบกำลังจัดหาไรเดอร์ท่านใหม่เข้ารับอาหาร',
      p_order_id,
      jsonb_build_object('event', 'rider_cancelled_requeued', 'order_id', p_order_id, 'order_no', v_o.order_no, 'target_app_variant', 'merchant')
    );
  END IF;

  PERFORM public.fn_dispatch_order_smart_wave(p_order_id, v_me, (v_o.ready_at IS NOT NULL));
  PERFORM public.fn_log('RIDER_CANCEL_REQUEUE', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' ยกเลิกส่งต่องาน: ' || v_reason);
  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'requeued_status', v_next_status::text);
END;
$function$;


-- 6. Upgrade DUMRI Coin redemption, bundle rebalancing & bundle eligibility
CREATE OR REPLACE FUNCTION public.fn_customer_redeem_coins_on_order(
  p_order_id bigint,
  p_coins integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_o public.orders%ROWTYPE;
  v_sib record;
  v_balance int;
  v_cap numeric;
  v_discount numeric(12,2);
  v_remaining_discount numeric(12,2);
  v_apply_here numeric(12,2);
  v_bundle_total numeric(12,2) := 0;
  v_surv_cnt int := 0;
  v_lead_id bigint := NULL;
  v_new_total numeric(12,2);
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีลูกค้า' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_coins IS NULL OR p_coins < 1 OR p_coins > 5 THEN
    RAISE EXCEPTION 'ใช้เหรียญได้ครั้งละ 1-5 เหรียญต่อออเดอร์' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_user:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND customer_id = v_me FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้' USING ERRCODE = '42501';
  END IF;
  IF v_o.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ใช้เหรียญดำริได้เฉพาะออเดอร์ที่ชำระผ่านพร้อมเพย์ QR' USING ERRCODE = '22023';
  END IF;

  v_balance := public.fn_coin_balance(v_me);
  IF v_balance < p_coins THEN
    RAISE EXCEPTION 'เหรียญดำริไม่พอ (มี % เหรียญ)', v_balance USING ERRCODE = '22023';
  END IF;

  v_cap := public.fn_coin_cap_per_coin();

  IF v_o.bundle_group_id IS NOT NULL THEN
    -- Lock all sub-orders in the bundle to prevent double redemption across sibling order IDs
    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.customer_id = v_me
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
      FOR UPDATE
    LOOP
      IF COALESCE(v_sib.coin_redeemed, 0) > 0 OR COALESCE(v_sib.coin_discount_amount, 0) > 0 THEN
        RAISE EXCEPTION 'ชุดคำสั่งซื้อนี้ใช้เหรียญดำริไปแล้ว' USING ERRCODE = '22023';
      END IF;
      IF v_sib.payment_status <> 'unpaid'::public.payment_status THEN
        RAISE EXCEPTION 'ใช้เหรียญได้เฉพาะก่อนชำระเงินเท่านั้น' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.payments p
        WHERE p.order_id = v_sib.id AND p.status IN ('pending', 'verified', 'paid')
      ) THEN
        RAISE EXCEPTION 'มีการแนบสลิปแล้ว ไม่สามารถใช้เหรียญเพิ่มได้' USING ERRCODE = '22023';
      END IF;

      IF v_sib.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status) THEN
        IF v_sib.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status) THEN
          RAISE EXCEPTION 'ใช้เหรียญได้เฉพาะก่อนร้านรับออเดอร์และก่อนชำระเงินเท่านั้น' USING ERRCODE = '22023';
        END IF;
        v_surv_cnt := v_surv_cnt + 1;
        v_bundle_total := ROUND(v_bundle_total + COALESCE(v_sib.total_amount, 0), 2);
        IF v_lead_id IS NULL THEN
          v_lead_id := v_sib.id;
        END IF;
      END IF;
    END LOOP;

    IF v_surv_cnt = 0 OR v_lead_id IS NULL THEN
      RAISE EXCEPTION 'ไม่พบออเดอร์ที่ยังเปิดอยู่ในชุดคำสั่งซื้อนี้' USING ERRCODE = '22023';
    END IF;

    v_discount := LEAST(ROUND(p_coins * v_cap, 2), GREATEST(0, ROUND(v_bundle_total - v_surv_cnt, 2)));
    IF v_discount <= 0 THEN
      RAISE EXCEPTION 'ยอดออเดอร์ต่ำเกินกว่าจะใช้เหรียญได้' USING ERRCODE = '22023';
    END IF;

    v_remaining_discount := v_discount;
    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.customer_id = v_me
        AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
    LOOP
      v_apply_here := LEAST(v_remaining_discount, GREATEST(0, ROUND(COALESCE(v_sib.total_amount, 0) - 1, 2)));
      v_remaining_discount := ROUND(v_remaining_discount - v_apply_here, 2);

      UPDATE public.orders
      SET total_amount = ROUND(COALESCE(v_sib.total_amount, 0) - v_apply_here, 2),
          coin_redeemed = CASE WHEN v_sib.id = v_lead_id THEN p_coins ELSE 0 END,
          coin_discount_amount = v_apply_here
      WHERE id = v_sib.id;
    END LOOP;

    v_new_total := ROUND(v_bundle_total - v_discount, 2);

    INSERT INTO public.dumri_coin_policy_and_ledger (
      entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note, created_by
    ) VALUES (
      'redeem', v_me, v_lead_id, -p_coins, v_cap, -v_discount,
      'ใช้เหรียญเป็นส่วนลด ชุดสั่งพ่วง ' || v_o.bundle_group_id, v_me
    );

    RETURN jsonb_build_object(
      'ok', true,
      'coins_redeemed', p_coins,
      'discount_amount', v_discount,
      'new_total_amount', v_new_total,
      'balance_after', v_balance - p_coins
    );
  END IF;

  -- Single order (supports both legacy 'pending_payment' and ShopeeFood 'placed' unpaid PromptPay orders)
  IF v_o.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
     OR v_o.payment_status <> 'unpaid'::public.payment_status THEN
    RAISE EXCEPTION 'ใช้เหรียญได้เฉพาะก่อนชำระเงินเท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(v_o.coin_redeemed, 0) > 0 OR COALESCE(v_o.coin_discount_amount, 0) > 0 THEN
    RAISE EXCEPTION 'ออเดอร์นี้ใช้เหรียญไปแล้ว' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = p_order_id AND p.status IN ('pending', 'verified', 'paid')) THEN
    RAISE EXCEPTION 'มีการแนบสลิปแล้ว ไม่สามารถใช้เหรียญเพิ่มได้' USING ERRCODE = '22023';
  END IF;

  v_discount := LEAST(ROUND(p_coins * v_cap, 2), GREATEST(0, ROUND(COALESCE(v_o.total_amount, 0) - 1, 2)));
  IF v_discount <= 0 THEN
    RAISE EXCEPTION 'ยอดออเดอร์ต่ำเกินกว่าจะใช้เหรียญได้' USING ERRCODE = '22023';
  END IF;
  v_new_total := ROUND(v_o.total_amount - v_discount, 2);

  UPDATE public.orders
  SET total_amount = v_new_total,
      coin_redeemed = p_coins,
      coin_discount_amount = v_discount
  WHERE id = p_order_id;

  INSERT INTO public.dumri_coin_policy_and_ledger (
    entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note, created_by
  ) VALUES (
    'redeem', v_me, p_order_id, -p_coins, v_cap, -v_discount,
    'ใช้เหรียญเป็นส่วนลด ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text), v_me
  );

  RETURN jsonb_build_object(
    'ok', true,
    'coins_redeemed', p_coins,
    'discount_amount', v_discount,
    'new_total_amount', v_new_total,
    'balance_after', v_balance - p_coins
  );
END;
$function$;


-- 7. Upgrade fn_rebalance_bundle_on_suborder_cancel + fn_trg_mint_dumri_coins so bundle coins transfer cleanly to surviving sub-orders
CREATE OR REPLACE FUNCTION public.fn_trg_mint_dumri_coins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_eligible int;
  v_target int;
  v_issued int;
  v_global int;
  v_mint int;
  v_cap numeric;
  v_has_surviving_bundle_siblings boolean := false;
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND OLD.status IS DISTINCT FROM 'delivered'::public.order_status
     AND NEW.customer_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_mint'));
    v_eligible := public.fn_coin_eligible_orders(NEW.customer_id);
    v_target := floor(v_eligible / 10.0)::int;
    SELECT COALESCE(SUM(coins_delta), 0)::int INTO v_issued FROM public.dumri_coin_policy_and_ledger
    WHERE user_id = NEW.customer_id AND entry_type = 'issue';
    IF v_target > v_issued THEN
      SELECT COALESCE(SUM(coins_delta), 0)::int INTO v_global FROM public.dumri_coin_policy_and_ledger WHERE entry_type = 'issue';
      v_mint := LEAST(v_target - v_issued, GREATEST(0, 1000000 - v_global));
      IF v_mint > 0 THEN
        v_cap := public.fn_coin_cap_per_coin();
        INSERT INTO public.dumri_coin_policy_and_ledger (entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note)
        VALUES ('issue', NEW.customer_id, NEW.id, v_mint, v_cap, ROUND(v_mint * v_cap, 2),
          'สะสมครบ ' || (v_target * 10)::text || ' ออเดอร์ (ยอด >= 200 บาท) ได้รับเหรียญดำริ ' || v_mint::text || ' เหรียญ');
        INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
        VALUES (NEW.customer_id, 'system'::public.notif_type, '🪙 ได้รับเหรียญดำริใหม่!',
          'ยินดีด้วย คุณได้รับเหรียญดำริ ' || v_mint::text || ' เหรียญ ใช้เป็นส่วนลดค่าส่ง/ค่าอาหารได้ (ชำระพร้อมเพย์ QR)', NEW.id,
          jsonb_build_object('event', 'dumri_coin_issued', 'coins', v_mint, 'order_id', NEW.id, 'target_app_variant', 'customer'));
      END IF;
    END IF;

    IF COALESCE(NEW.coin_discount_amount, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM public.system_operating_expenses se WHERE se.reference_no = 'COIN-ORDER-' || NEW.id::text) THEN
      INSERT INTO public.system_operating_expenses (title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail)
      VALUES ('ส่วนลดเหรียญดำริ ออเดอร์ ' || COALESCE(NEW.order_no, '#' || NEW.id::text), 'marketing_ops',
        ROUND(NEW.coin_discount_amount, 2), 'one_time', 'paid', (now() AT TIME ZONE 'Asia/Bangkok')::date,
        'DUMRI Coin', 'COIN-ORDER-' || NEW.id::text,
        'แพลตฟอร์มรับภาระส่วนลดเหรียญ ' || COALESCE(NEW.coin_redeemed, 0)::text || ' เหรียญ (ไม่หักร้านค้า/ไรเดอร์)');
    END IF;
  END IF;

  IF NEW.status IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
     AND OLD.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status)
     AND COALESCE(NEW.coin_redeemed, 0) > 0 THEN
    IF NEW.bundle_group_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.orders bo
        WHERE bo.bundle_group_id = NEW.bundle_group_id
          AND bo.id <> NEW.id
          AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ) INTO v_has_surviving_bundle_siblings;
    END IF;

    -- Only refund coins automatically when NO surviving sibling shop remains in the bundle (fn_rebalance_bundle_on_suborder_cancel transfers coins to surviving shops)
    IF NOT v_has_surviving_bundle_siblings
       AND NOT EXISTS (
         SELECT 1 FROM public.dumri_coin_policy_and_ledger l
         WHERE l.order_id = NEW.id AND l.entry_type = 'adjust' AND l.coins_delta > 0
       ) THEN
      INSERT INTO public.dumri_coin_policy_and_ledger (entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note)
      VALUES ('adjust', NEW.customer_id, NEW.id, NEW.coin_redeemed, public.fn_coin_cap_per_coin(),
        ROUND(COALESCE(NEW.coin_discount_amount, 0), 2), 'คืนเหรียญอัตโนมัติ เนื่องจากออเดอร์ถูกยกเลิก');
    END IF;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'fn_trg_mint_dumri_coins skipped for order %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$function$;


CREATE OR REPLACE FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(
  p_bundle_group_id text,
  p_cancelled_order_id bigint,
  p_reason text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_canc public.orders%ROWTYPE;
  v_surv record;
  v_prev_lat numeric := NULL;
  v_prev_lng numeric := NULL;
  v_first_lat numeric := NULL;
  v_first_lng numeric := NULL;
  v_last_lat numeric := NULL;
  v_last_lng numeric := NULL;
  v_drop_lat numeric := NULL;
  v_drop_lng numeric := NULL;
  v_ver integer := 1;
  v_surv_cnt integer := 0;
  v_seq integer := 0;
  v_base_dist numeric := 0;
  v_base_fee integer := 0;
  v_hop_dist numeric := 0;
  v_hop_fee integer := 0;
  v_pf integer := 0;
  v_food_total numeric := 0;
  v_gross_total numeric := 0;
  v_new_total numeric := 0;
  v_paid_before numeric := 0;
  v_surv_new_sum numeric := 0;
  v_already_refunded numeric := 0;
  v_refund_amt numeric := 0;
  v_payment_id bigint := NULL;
  v_first_surv_id bigint := NULL;
  v_bundle_coins_total integer := 0;
  v_bundle_coin_disc_pool numeric(12,2) := 0;
  v_apply_coin_disc numeric(12,2) := 0;
BEGIN
  IF p_bundle_group_id IS NULL OR btrim(p_bundle_group_id) = '' THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('bundle_rebalance:' || p_bundle_group_id));

  SELECT * INTO v_canc FROM public.orders WHERE id = p_cancelled_order_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(p.amount), 0)::numeric(12,2)
    INTO v_paid_before
  FROM public.payments p
  JOIN public.orders o ON o.id = p.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND p.status = 'paid';

  SELECT COALESCE(SUM(rr.amount), 0)::numeric(12,2)
    INTO v_already_refunded
  FROM public.refund_requests rr
  JOIN public.orders o ON o.id = rr.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed');

  SELECT COUNT(*)::int
    INTO v_surv_cnt
  FROM public.orders o
  WHERE o.bundle_group_id = p_bundle_group_id
    AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);

  IF v_surv_cnt > 0 THEN
    -- Pool any unrefunded coin redemption across the bundle (including from the just-cancelled sub-order)
    SELECT
      COALESCE(SUM(COALESCE(o.coin_redeemed, 0)), 0)::int,
      COALESCE(SUM(COALESCE(o.coin_discount_amount, 0)), 0)::numeric(12,2)
    INTO v_bundle_coins_total, v_bundle_coin_disc_pool
    FROM public.orders o
    WHERE o.bundle_group_id = p_bundle_group_id
      AND (
        o.id = p_cancelled_order_id
        OR o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      );

    IF COALESCE(v_canc.coin_redeemed, 0) > 0 OR COALESCE(v_canc.coin_discount_amount, 0) > 0 THEN
      UPDATE public.orders
      SET coin_redeemed = 0,
          coin_discount_amount = 0
      WHERE id = p_cancelled_order_id;
    END IF;

    SELECT o.id, o.pickup_lat, o.pickup_lng, o.drop_lat, o.drop_lng, COALESCE(o.pricing_version, 1)
      INTO v_first_surv_id, v_first_lat, v_first_lng, v_drop_lat, v_drop_lng, v_ver
    FROM public.orders o
    WHERE o.bundle_group_id = p_bundle_group_id
      AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
    ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
    LIMIT 1;

    IF v_first_surv_id IS NOT NULL AND v_bundle_coins_total > 0 THEN
      UPDATE public.dumri_coin_policy_and_ledger
      SET order_id = v_first_surv_id
      WHERE order_id = p_cancelled_order_id
        AND entry_type = 'redeem';
    END IF;

    SELECT o.pickup_lat, o.pickup_lng
      INTO v_last_lat, v_last_lng
    FROM public.orders o
    WHERE o.bundle_group_id = p_bundle_group_id
      AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
    ORDER BY COALESCE(o.bundle_sequence, 1) DESC, o.id DESC
    LIMIT 1;

    IF v_first_lat IS NOT NULL AND v_drop_lat IS NOT NULL THEN
      v_base_dist := GREATEST(
        public.fn_distance_km(v_first_lat, v_first_lng, v_drop_lat, v_drop_lng),
        public.fn_distance_km(COALESCE(v_last_lat, v_first_lat), COALESCE(v_last_lng, v_first_lng), v_drop_lat, v_drop_lng)
      );
      v_base_fee := public.fn_delivery_fee(v_base_dist, v_ver);
    END IF;

    FOR v_surv IN
      SELECT o.*
      FROM public.orders o
      WHERE o.bundle_group_id = p_bundle_group_id
        AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
      FOR UPDATE
    LOOP
      v_seq := v_seq + 1;
      v_food_total := CASE
        WHEN COALESCE(v_surv.vat_enabled, false) AND COALESCE(v_surv.vat_mode, 'exclusive') = 'exclusive'
          THEN ROUND(COALESCE(v_surv.subtotal, 0) + COALESCE(v_surv.vat_amount, 0), 2)
        ELSE ROUND(COALESCE(v_surv.subtotal, 0), 2)
      END;

      IF v_seq = 1 THEN
        v_hop_dist := 0;
        v_hop_fee := v_base_fee;
        v_pf := 2;
      ELSE
        IF v_prev_lat IS NOT NULL AND v_surv.pickup_lat IS NOT NULL THEN
          v_hop_dist := public.fn_distance_km(v_prev_lat, v_prev_lng, v_surv.pickup_lat, v_surv.pickup_lng);
        ELSE
          v_hop_dist := 0.5;
        END IF;
        v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist);
        v_pf := 0;
      END IF;

      v_gross_total := ROUND(v_food_total + v_hop_fee + v_pf, 2);
      v_apply_coin_disc := LEAST(v_bundle_coin_disc_pool, GREATEST(0, ROUND(v_gross_total - 1, 2)));
      v_bundle_coin_disc_pool := ROUND(v_bundle_coin_disc_pool - v_apply_coin_disc, 2);

      v_new_total := GREATEST(0, ROUND(v_gross_total - v_apply_coin_disc, 2));
      v_surv_new_sum := v_surv_new_sum + v_new_total;

      UPDATE public.orders
      SET bundle_sequence = v_seq,
          bundle_shop_count = v_surv_cnt,
          bundle_hop_distance_km = CASE WHEN v_seq = 1 THEN 0 ELSE v_hop_dist END,
          bundle_hop_fee = CASE WHEN v_seq = 1 THEN 0 ELSE v_hop_fee END,
          distance_km = CASE WHEN v_seq = 1 THEN v_base_dist ELSE v_hop_dist END,
          delivery_fee = v_hop_fee,
          rider_payout = v_hop_fee,
          platform_fee = v_pf,
          coin_redeemed = CASE WHEN v_seq = 1 THEN v_bundle_coins_total ELSE 0 END,
          coin_discount_amount = v_apply_coin_disc,
          total_amount = v_new_total
      WHERE id = v_surv.id;

      v_prev_lat := v_surv.pickup_lat;
      v_prev_lng := v_surv.pickup_lng;
    END LOOP;

    IF v_first_surv_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.orders bo
         WHERE bo.bundle_group_id = p_bundle_group_id
           AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
           AND (bo.rider_id IS NOT NULL OR bo.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status))
       ) THEN
      PERFORM public.fn_dispatch_order_smart_wave(v_first_surv_id, NULL, false);
    END IF;
  END IF;

  IF v_canc.payment_method <> 'cash'::public.payment_method
     AND v_paid_before > 0 THEN
    v_refund_amt := GREATEST(0, ROUND(v_paid_before - v_already_refunded - v_surv_new_sum, 2));
    IF v_refund_amt > 0
       AND NOT EXISTS (
         SELECT 1 FROM public.refund_requests rr
         WHERE rr.order_id = p_cancelled_order_id
           AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed')
       ) THEN
      SELECT p.id INTO v_payment_id
      FROM public.payments p
      JOIN public.orders o ON o.id = p.order_id
      WHERE o.bundle_group_id = p_bundle_group_id
        AND p.status = 'paid'
      ORDER BY (p.order_id = p_cancelled_order_id) DESC, p.id DESC
      LIMIT 1;

      INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason, status, requested_at)
      VALUES (
        p_cancelled_order_id,
        v_payment_id,
        v_canc.customer_id,
        v_refund_amt,
        COALESCE(NULLIF(btrim(p_reason), ''), 'คืนเงินส่วนร้านค้าที่ถูกยกเลิกในชุดสั่งพ่วง #' || p_bundle_group_id),
        'requested',
        now()
      );

      PERFORM public.fn_notify_active_admins(
        'refunds.resolve',
        'payment'::public.notif_type,
        '💸 คิวคืนเงินเฉพาะร้านที่ยกเลิก (งานพ่วง) ฿' || to_char(v_refund_amt, 'FM999,999,990.00'),
        'ชุดงานพ่วง ' || p_bundle_group_id || ' ออเดอร์ ' || COALESCE(v_canc.order_no, '#' || p_cancelled_order_id::text) || ' ถูกยกเลิก (ร้านที่เหลือยังจัดส่งปกติ)',
        p_cancelled_order_id,
        jsonb_build_object(
          'event', 'admin_refund_requested',
          'order_id', p_cancelled_order_id,
          'bundle_group_id', p_bundle_group_id,
          'amount', v_refund_amt,
          'action_url', '/(admin)/ledger?tab=refunds',
          'target_app_variant', 'admin'
        )
      );
    END IF;
  END IF;
END;
$function$;


CREATE OR REPLACE FUNCTION public.fn_coin_eligible_orders(p_user_id bigint)
RETURNS integer
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COUNT(*)::int
  FROM (
    SELECT
      COALESCE(NULLIF(btrim(o.bundle_group_id), ''), 'single:' || o.id::text) AS logical_order_key,
      SUM(COALESCE(o.total_amount, o.subtotal, 0) + COALESCE(o.coin_discount_amount, 0)) AS combined_order_gross
    FROM public.orders o
    LEFT JOIN public.users cu ON cu.id = o.customer_id
    LEFT JOIN public.users mu ON mu.id = o.merchant_id
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
    LEFT JOIN public.users ru ON ru.id = o.rider_id
    WHERE o.customer_id = p_user_id
      AND o.status = 'delivered'::public.order_status
      AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
      AND NOT (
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
      )
    GROUP BY COALESCE(NULLIF(btrim(o.bundle_group_id), ''), 'single:' || o.id::text)
  ) grouped_orders
  WHERE grouped_orders.combined_order_gross >= 200;
$function$;


-- 8. Bulk cancel all still-unaccepted shops in a Multi-Shop bundle for customer
CREATE OR REPLACE FUNCTION public.fn_cancel_bundle_unaccepted_orders_by_customer(
  p_bundle_group_id text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_grp text := btrim(COALESCE(p_bundle_group_id, ''));
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_rec record;
  v_cancelled_ids bigint[] := '{}'::bigint[];
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;
  IF v_grp = '' THEN
    RAISE EXCEPTION 'ไม่พบรหัสชุดคำสั่งซื้อพ่วง' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิก 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  FOR v_rec IN
    SELECT o.id
    FROM public.orders o
    WHERE o.bundle_group_id = v_grp
      AND o.customer_id = v_me
      AND o.status IN ('placed'::public.order_status, 'pending_payment'::public.order_status)
      AND o.rider_id IS NULL
    ORDER BY COALESCE(o.bundle_sequence, 1) DESC, o.id DESC
  LOOP
    PERFORM public.fn_cancel_order_by_customer(v_rec.id, v_reason);
    v_cancelled_ids := array_append(v_cancelled_ids, v_rec.id);
  END LOOP;

  IF COALESCE(cardinality(v_cancelled_ids), 0) = 0 THEN
    RAISE EXCEPTION 'ไม่มีร้านค้าในชุดคำสั่งซื้อนี้ที่ยังรอกดรับ (ร้านค้ากดรับออเดอร์ไปแล้ว)' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'bundle_group_id', v_grp,
    'cancelled_order_ids', v_cancelled_ids,
    'cancelled_count', cardinality(v_cancelled_ids)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_cancel_bundle_unaccepted_orders_by_customer(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_cancel_bundle_unaccepted_orders_by_customer(text, text) TO authenticated, service_role;


-- 9. Upgrade fn_rider_complete_no_show_return to share bundle dropoff GPS checkpoint & earliest bundle pickup timestamp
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
  v_earliest_pickup_at timestamptz;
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

  IF v_o.bundle_group_id IS NOT NULL THEN
    SELECT MIN(COALESCE(bo.picked_up_at, bo.placed_at))
      INTO v_earliest_pickup_at
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id = v_me;
  ELSE
    v_earliest_pickup_at := COALESCE(v_o.picked_up_at, v_o.placed_at);
  END IF;

  IF now() < COALESCE(v_earliest_pickup_at, v_o.picked_up_at, v_o.placed_at) + interval '10 minutes' THEN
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

  -- Rule #26 Dual-GPS Anti-Collusion Gate (shares dropoff GPS proof across sibling orders in the same Multi-Shop bundle)
  IF v_o.drop_lat IS NOT NULL AND v_o.drop_lng IS NOT NULL
     AND (v_shop_lat IS NULL OR v_shop_lng IS NULL OR public.fn_distance_km(v_shop_lat, v_shop_lng, v_o.drop_lat, v_o.drop_lng) > 0.35) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.rider_locations rl
      WHERE rl.rider_id = v_me
        AND (
          rl.order_id = v_o.id
          OR rl.order_id IS NULL
          OR (
            v_o.bundle_group_id IS NOT NULL
            AND rl.order_id IN (
              SELECT bo.id FROM public.orders bo WHERE bo.bundle_group_id = v_o.bundle_group_id
            )
          )
        )
        AND rl.recorded_at >= COALESCE(v_earliest_pickup_at, v_o.picked_up_at, v_o.accepted_at, v_o.placed_at) - interval '2 minutes'
        AND public.fn_distance_km(v_o.drop_lat, v_o.drop_lng, rl.lat::numeric, rl.lng::numeric) <= 0.40
    ) THEN
      RAISE EXCEPTION 'ไม่พบประวัติพิกัด GPS ว่าไรเดอร์เดินทางไปถึงจุดส่งลูกค้าจริง (รัศมี 400 เมตร) ตามกฎข้อ 26 ไม่สามารถเบิกเคลมคืนร้านได้'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Rider must currently be back at THIS sub-order's merchant shop (<= 250m)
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
