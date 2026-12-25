-- =============================================================================
-- DUMRI v7.47 — Smart 2-Wave Radius Rider Dispatch & Low-End Device Shield
-- =============================================================================
-- 1. Denormalized Rider GPS Cache on public.rider_profiles (last_lat, last_lng,
--    last_location_at) synced via AFTER INSERT trigger on public.rider_locations
--    + RAM partial index (< 1 ms lookup, 0 extra table scans).
-- 2. Wave 1 (0–20s): Exclusive priority to Top <= 5 nearest eligible riders
--    within <= 3.0 km (fresh GPS <= 15m). If 0 riders exist within <= 3.0 km,
--    immediately opens Wave 2 at 0s (zero dead wait).
-- 3. Wave 2 (after 20s): Opens to all eligible riders within <= 15.0 km local
--    district (blocks cross-district 30–40 km spam, while preserving local-zone
--    visibility for riders whose GPS dropped for > 15 minutes).
-- 4. Fixes all 4 live dispatch flaws:
--    - Orders notifications by nearest distance to pickup (replaces ORDER BY u.id)
--    - Sorts rider available board by nearest shop first (rider_to_shop_km ASC)
--    - Counts orders + laundry_orders < 3 total active workload
--    - Never sends cash-job Push siren to riders with insufficient prepaid balance
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schema Additions & Backfill
-- -----------------------------------------------------------------------------
ALTER TABLE public.rider_profiles
  ADD COLUMN IF NOT EXISTS last_lat numeric,
  ADD COLUMN IF NOT EXISTS last_lng numeric,
  ADD COLUMN IF NOT EXISTS last_location_at timestamptz;

WITH latest_loc AS (
  SELECT DISTINCT ON (rl.rider_id)
    rl.rider_id,
    rl.lat,
    rl.lng,
    rl.recorded_at
  FROM public.rider_locations rl
  WHERE rl.lat BETWEEN -90 AND 90
    AND rl.lng BETWEEN -180 AND 180
  ORDER BY rl.rider_id, rl.recorded_at DESC
)
UPDATE public.rider_profiles rp
SET last_lat = ll.lat,
    last_lng = ll.lng,
    last_location_at = ll.recorded_at
FROM latest_loc ll
WHERE rp.user_id = ll.rider_id
  AND (rp.last_location_at IS NULL OR ll.recorded_at >= rp.last_location_at);

CREATE OR REPLACE FUNCTION public.fn_trg_sync_rider_last_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.rider_id IS NOT NULL
     AND NEW.lat IS NOT NULL
     AND NEW.lng IS NOT NULL
     AND NEW.lat BETWEEN -90 AND 90
     AND NEW.lng BETWEEN -180 AND 180 THEN
    UPDATE public.rider_profiles
    SET last_lat = NEW.lat,
        last_lng = NEW.lng,
        last_location_at = COALESCE(NEW.recorded_at, now())
    WHERE user_id = NEW.rider_id
      AND (last_location_at IS NULL OR COALESCE(NEW.recorded_at, now()) >= last_location_at);
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_sync_rider_last_location() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_sync_rider_last_location'
      AND tgrelid = 'public.rider_locations'::regclass
  ) THEN
    CREATE TRIGGER trg_sync_rider_last_location
      AFTER INSERT ON public.rider_locations
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_trg_sync_rider_last_location();
  END IF;
END $$;

-- Guard system-managed GPS cache columns on rider_profiles against direct client spoofing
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
        NEW.last_lat := NULL;
        NEW.last_lng := NULL;
        NEW.last_location_at := NULL;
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
           OR NEW.total_earned IS DISTINCT FROM OLD.total_earned
           OR NEW.last_lat IS DISTINCT FROM OLD.last_lat
           OR NEW.last_lng IS DISTINCT FROM OLD.last_lng
           OR NEW.last_location_at IS DISTINCT FROM OLD.last_location_at THEN
          RAISE EXCEPTION 'forbidden: rider verification, earnings, rating, and GPS cache fields are system-managed'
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

CREATE INDEX IF NOT EXISTS idx_rider_profiles_online_dispatch
  ON public.rider_profiles (is_online, is_verified, last_lat, last_lng)
  WHERE (is_online = true AND is_verified = true);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS rider_wave1_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS rider_wave2_at timestamptz,
  ADD COLUMN IF NOT EXISTS rider_wave2_notified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rider_wave1_rider_ids bigint[] NOT NULL DEFAULT '{}'::bigint[];

CREATE INDEX IF NOT EXISTS idx_orders_pending_wave2_dispatch
  ON public.orders (rider_wave2_at)
  WHERE (
    rider_id IS NULL
    AND rider_wave2_notified = false
    AND rider_wave2_at IS NOT NULL
    AND status IN (
      'placed'::public.order_status,
      'preparing'::public.order_status,
      'ready_for_pickup'::public.order_status
    )
  );

-- -----------------------------------------------------------------------------
-- 2. Combined Workload & Local District Radius / Stale-GPS Fallback Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_total_active_workload(p_rider_id bigint)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT (
    (
      SELECT COUNT(*)::int
      FROM public.orders ao
      WHERE ao.rider_id = p_rider_id
        AND COALESCE(ao.delivery_mode, 'delivery') <> 'pickup'
        AND ao.status IN (
          'rider_assigned'::public.order_status,
          'picked_up'::public.order_status,
          'delivering'::public.order_status
        )
    )
    +
    (
      SELECT COUNT(*)::int
      FROM public.laundry_orders lo
      WHERE lo.status NOT IN ('completed', 'cancelled')
        AND (
          (lo.leg1_rider_id = p_rider_id AND lo.leg1_status IN ('assigned', 'picked_up'))
          OR (lo.leg2_rider_id = p_rider_id AND lo.leg2_status IN ('assigned', 'picked_up'))
        )
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_total_active_workload(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_total_active_workload(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_is_rider_in_local_district_wave2(
  p_origin_lat numeric,
  p_origin_lng numeric,
  p_origin_zone_id bigint,
  p_origin_addr text,
  p_rider_lat numeric,
  p_rider_lng numeric,
  p_rider_loc_at timestamptz,
  p_rider_zone_id bigint,
  p_rider_zone text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_dist numeric := NULL;
  v_clean_zone text := btrim(COALESCE(p_rider_zone, ''));
  v_addr text := COALESCE(p_origin_addr, '');
BEGIN
  IF p_origin_lat IS NULL OR p_origin_lng IS NULL THEN
    RETURN true;
  END IF;

  IF p_rider_lat IS NOT NULL AND p_rider_lng IS NOT NULL THEN
    v_dist := public.fn_distance_km(p_origin_lat, p_origin_lng, p_rider_lat, p_rider_lng);
  END IF;

  -- Fresh GPS fix within <= 15 minutes: strict <= 15.0 km local district radius (blocks cross-district 30-40 km spam)
  IF v_dist IS NOT NULL
     AND p_rider_loc_at IS NOT NULL
     AND p_rider_loc_at >= now() - interval '15 minutes' THEN
    RETURN (v_dist <= 15.0);
  END IF;

  -- Stale GPS (> 15 minutes) or missing GPS: fallback to rider's local district/zone so jobs are never missed
  IF v_dist IS NOT NULL AND v_dist <= 15.0 THEN
    RETURN true;
  END IF;

  IF p_rider_zone_id IS NOT NULL AND p_origin_zone_id IS NOT NULL THEN
    RETURN (p_rider_zone_id = p_origin_zone_id);
  END IF;

  IF v_clean_zone <> '' AND v_clean_zone NOT LIKE '%ทุกโซน%' THEN
    IF (v_clean_zone ILIKE '%ศรีธาตุ%' AND v_addr ILIKE '%ศรีธาตุ%')
       OR (v_clean_zone ILIKE '%ท่าคันโท%' AND v_addr ILIKE '%ท่าคันโท%')
       OR (v_clean_zone ILIKE '%กันทรวิชัย%' AND v_addr ILIKE '%กันทรวิชัย%')
       OR (v_clean_zone ILIKE '%มหาสารคาม%' AND v_addr ILIKE '%มหาสารคาม%')
       OR (v_addr <> '' AND v_addr ILIKE '%' || v_clean_zone || '%') THEN
      RETURN true;
    END IF;
    IF v_dist IS NULL THEN
      RETURN false;
    END IF;
  END IF;

  IF v_dist IS NOT NULL AND v_dist > 15.0 THEN
    RETURN false;
  END IF;

  -- Brand-new online rider with no recorded GPS fix yet and unrestricted default zone
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_is_rider_in_local_district_wave2(numeric, numeric, bigint, text, numeric, numeric, timestamptz, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_is_rider_in_local_district_wave2(numeric, numeric, bigint, text, numeric, numeric, timestamptz, bigint, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Core 2-Wave Smart Dispatcher & 10-Second Wave-2 Expander
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_dispatch_order_smart_wave(
  p_order_id bigint,
  p_exclude_rider_id bigint DEFAULT NULL,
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
  v_req_credit := public.fn_required_rider_cash_credit(
    v_service,
    v_o.subtotal,
    v_o.platform_fee,
    v_o.payment_method::text
  );

  IF p_is_ready_alert THEN
    v_job_title := '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!';
    v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' พร้อมรับแล้ว ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 15)::text;
  ELSIF v_service = 'ride' THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚗 มีงานเรียกรถยนต์ใหม่!' ELSE '🛵 มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSIF v_service IN ('mart', 'parcel', 'express') THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚚 มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSE
    v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
    v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 15)::text;
  END IF;

  -- If this is a ready_for_pickup alert on an order whose 20s Wave-1 window already passed,
  -- keep Wave 2 open and alert nearest local-district riders without re-locking to 3 km.
  IF p_is_ready_alert
     AND p_exclude_rider_id IS NULL
     AND v_o.rider_wave2_at IS NOT NULL
     AND now() >= v_o.rider_wave2_at THEN
    UPDATE public.orders
    SET rider_wave2_notified = true
    WHERE id = v_o.id;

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
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND public.fn_rider_total_active_workload(u.id) < 3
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
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_o.rider_payout,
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

  -- Wave 1 Candidate Selection: Top <= 5 nearest eligible riders within <= 3.0 km (fresh GPS <= 15 minutes)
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
        AND rp.last_lat IS NOT NULL
        AND rp.last_lng IS NOT NULL
        AND rp.last_location_at IS NOT NULL
        AND rp.last_location_at >= now() - interval '15 minutes'
        AND rp.last_lat BETWEEN (v_origin_lat - 0.035) AND (v_origin_lat + 0.035)
        AND rp.last_lng BETWEEN (v_origin_lng - 0.035) AND (v_origin_lng + 0.035)
        AND public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng) <= 3.0
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND public.fn_rider_total_active_workload(u.id) < 3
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
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_o.rider_payout,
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
    WHERE id = v_o.id;

    RETURN jsonb_build_object(
      'ok', true,
      'wave', 1,
      'wave1_riders', v_wave1_ids,
      'notified', v_notified_cnt
    );
  END IF;

  -- Zero-Wait Fallback: 0 riders within <= 3.0 km -> open Wave 2 (<= 15.0 km local district) immediately!
  UPDATE public.orders
  SET rider_wave1_started_at = now(),
      rider_wave2_at = now(),
      rider_wave2_notified = true,
      rider_wave1_rider_ids = '{}'::bigint[]
  WHERE id = v_o.id;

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
      AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
      AND public.fn_rider_total_active_workload(u.id) < 3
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
        'service_type', v_service,
        'vehicle_type', v_req_vehicle,
        'shop_name', COALESCE(v_shop_name, ''),
        'rider_payout', v_o.rider_payout,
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

REVOKE ALL ON FUNCTION public.fn_dispatch_order_smart_wave(bigint, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_order_smart_wave(bigint, bigint, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_dispatch_rider_wave2_expansions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_ord record;
  v_rec record;
  v_shop_name text;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_shop_zone_id bigint;
  v_shop_addr text;
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_origin_addr text;
  v_order_no text;
  v_service text;
  v_req_vehicle text;
  v_req_credit numeric(12,2);
  v_job_title text;
  v_job_body text;
  v_expanded_orders integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(74720001) THEN
    RETURN 0;
  END IF;

  FOR v_ord IN
    SELECT o.*
    FROM public.orders o
    WHERE o.rider_id IS NULL
      AND o.rider_wave2_notified = false
      AND o.rider_wave2_at IS NOT NULL
      AND o.rider_wave2_at <= now()
      AND o.status IN (
        'placed'::public.order_status,
        'preparing'::public.order_status,
        'ready_for_pickup'::public.order_status
      )
    ORDER BY o.rider_wave2_at ASC
    LIMIT 30
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET rider_wave2_notified = true
    WHERE id = v_ord.id
      AND rider_id IS NULL
      AND rider_wave2_notified = false;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_expanded_orders := v_expanded_orders + 1;

    IF NOT (
      v_ord.payment_method = 'cash'::public.payment_method
      OR v_ord.payment_status = 'paid'::public.payment_status
    ) THEN
      CONTINUE;
    END IF;

    v_shop_name := NULL;
    v_shop_lat := NULL;
    v_shop_lng := NULL;
    v_shop_zone_id := NULL;
    v_shop_addr := '';

    IF v_ord.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name, mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
        INTO v_shop_name, v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
      FROM public.merchant_profiles mp
      WHERE mp.user_id = v_ord.merchant_id
      LIMIT 1;
    END IF;

    v_origin_lat := COALESCE(v_ord.pickup_lat, v_shop_lat);
    v_origin_lng := COALESCE(v_ord.pickup_lng, v_shop_lng);
    v_origin_addr := COALESCE(NULLIF(btrim(v_shop_addr), ''), v_ord.pickup_address, '');
    v_order_no := COALESCE(v_ord.order_no, '#' || v_ord.id::text);
    v_service := lower(COALESCE(v_ord.service_type, 'food'));
    v_req_vehicle := public.fn_order_required_vehicle(v_service, v_ord.vehicle_type);
    v_req_credit := public.fn_required_rider_cash_credit(
      v_service,
      v_ord.subtotal,
      v_ord.platform_fee,
      v_ord.payment_method::text
    );

    IF v_ord.status = 'ready_for_pickup'::public.order_status THEN
      v_job_title := '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!';
      v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
        ' พร้อมรับแล้ว ค่ารอบ ฿' || COALESCE(v_ord.rider_payout, 15)::text;
    ELSIF v_service = 'ride' THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚗 มีงานเรียกรถยนต์ใหม่!' ELSE '🛵 มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_ord.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
    ELSIF v_service IN ('mart', 'parcel', 'express') THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚚 มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_ord.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
    ELSE
      v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
      v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
        ' ค่ารอบ ฿' || COALESCE(v_ord.rider_payout, 15)::text;
    END IF;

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
        AND NOT (u.id = ANY(COALESCE(v_ord.rider_wave1_rider_ids, '{}'::bigint[])))
        AND u.id IS DISTINCT FROM v_ord.customer_id
        AND u.id IS DISTINCT FROM v_ord.merchant_id
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND public.fn_rider_total_active_workload(u.id) < 3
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
        v_ord.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 2,
          'order_id', v_ord.id,
          'order_no', v_ord.order_no,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_ord.rider_payout,
          'distance_km', v_ord.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_ord.payment_method::text,
          'subtotal', v_ord.subtotal,
          'platform_fee', COALESCE(v_ord.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
    END LOOP;
  END LOOP;

  RETURN v_expanded_orders;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_dispatch_rider_wave2_expansions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_rider_wave2_expansions() TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Wire Smart Wave Dispatch into Order Trigger & Scheduled Orders
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_trg_orders_notify_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order_no TEXT;
  v_shop_name TEXT;
  v_service TEXT;
  v_delivery_mode TEXT;
  v_is_paid_or_cash BOOLEAN;
  v_sched_ready BOOLEAN;
  v_emit_rider_pool BOOLEAN := false;
  v_is_ready_pool BOOLEAN := false;
  v_exclude_rider BIGINT := NULL;
BEGIN
  v_order_no := COALESCE(NEW.order_no, '#' || NEW.id::TEXT);
  v_service := lower(COALESCE(NEW.service_type, 'food'));
  v_delivery_mode := lower(COALESCE(NEW.delivery_mode, 'delivery'));
  v_is_paid_or_cash := (
    NEW.payment_method = 'cash'::public.payment_method
    OR NEW.payment_status = 'paid'::public.payment_status
  );
  v_sched_ready := (
    COALESCE(NEW.is_scheduled, false) = false
    OR (NEW.rider_dispatch_at IS NOT NULL AND now() >= NEW.rider_dispatch_at)
    OR NEW.rider_scheduled_dispatched_at IS NOT NULL
  );

  IF TG_OP = 'UPDATE'
     AND NEW.merchant_id IS NOT NULL
     AND NEW.status = 'placed'::public.order_status
     AND (
       OLD.status = 'pending_payment'::public.order_status
       OR (
         OLD.payment_status IS DISTINCT FROM 'paid'::public.payment_status
         AND NEW.payment_status = 'paid'::public.payment_status
       )
     ) THEN
    IF COALESCE(NEW.is_scheduled, false) = true
       AND NEW.merchant_alert_at IS NOT NULL
       AND now() < NEW.merchant_alert_at THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        NEW.merchant_id,
        'order'::public.notif_type,
        '📅 ชำระเงินออเดอร์สั่งล่วงหน้าแล้ว',
        'ออเดอร์ ' || v_order_no || ' นัดรับ ' || to_char(NEW.scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') ||
          ' น. (ระบบจะส่งเสียงเตือนให้เริ่มทำเวลา ' || to_char(NEW.merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.)',
        NEW.id,
        jsonb_build_object(
          'event', 'merchant_scheduled_order_paid_booked',
          'order_id', NEW.id,
          'order_no', NEW.order_no,
          'is_scheduled', true,
          'scheduled_for', NEW.scheduled_for,
          'merchant_alert_at', NEW.merchant_alert_at,
          'target_app_variant', 'merchant'
        )
      );
    ELSE
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        NEW.merchant_id,
        'order'::public.notif_type,
        '🔔 ออเดอร์ชำระเงินแล้ว! พร้อมรับงาน',
        'ออเดอร์ ' || v_order_no || ' ยอด ฿' || round(COALESCE(NEW.total_amount, 0))::TEXT || ' ชำระพร้อมเพย์เรียบร้อย กดรับออเดอร์ได้เลย',
        NEW.id,
        jsonb_build_object(
          'event', 'merchant_new_order_paid',
          'order_id', NEW.id,
          'order_no', NEW.order_no,
          'total_amount', NEW.total_amount,
          'subtotal', NEW.subtotal,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;
  END IF;

  IF NEW.rider_id IS NULL AND v_is_paid_or_cash AND v_sched_ready THEN
    IF TG_OP = 'UPDATE' AND OLD.rider_id IS NOT NULL THEN
      v_exclude_rider := OLD.rider_id;
    END IF;

    IF v_service = 'food' AND v_delivery_mode = 'delivery' THEN
      IF TG_OP = 'UPDATE' AND (
        (
          NEW.status = 'preparing'::public.order_status
          AND (OLD.status IS DISTINCT FROM 'preparing'::public.order_status OR OLD.rider_id IS NOT NULL)
        )
        OR (
          NEW.status = 'ready_for_pickup'::public.order_status
          AND (OLD.status IS DISTINCT FROM 'ready_for_pickup'::public.order_status OR OLD.rider_id IS NOT NULL)
        )
      ) THEN
        v_emit_rider_pool := true;
        IF NEW.status = 'ready_for_pickup'::public.order_status THEN
          v_is_ready_pool := true;
        END IF;
      ELSIF TG_OP = 'INSERT' AND NEW.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status) THEN
        v_emit_rider_pool := true;
        IF NEW.status = 'ready_for_pickup'::public.order_status THEN
          v_is_ready_pool := true;
        END IF;
      END IF;
    ELSIF v_service IN ('ride', 'mart', 'parcel', 'express') THEN
      IF (TG_OP = 'INSERT' AND NEW.status = 'placed'::public.order_status)
         OR (
           TG_OP = 'UPDATE'
           AND NEW.status = 'placed'::public.order_status
           AND (OLD.status IS DISTINCT FROM 'placed'::public.order_status OR OLD.rider_id IS NOT NULL)
         ) THEN
        v_emit_rider_pool := true;
      END IF;
    END IF;
  END IF;

  IF v_emit_rider_pool THEN
    PERFORM public.fn_dispatch_order_smart_wave(NEW.id, v_exclude_rider, v_is_ready_pool);
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.rider_id IS NOT NULL
     AND NEW.status = 'ready_for_pickup'::public.order_status
     AND OLD.status IS DISTINCT FROM 'ready_for_pickup'::public.order_status THEN
    IF NEW.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name INTO v_shop_name
      FROM public.merchant_profiles mp
      WHERE mp.user_id = NEW.merchant_id
      LIMIT 1;
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      NEW.rider_id,
      'order'::public.notif_type,
      '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
      'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
      NEW.id,
      jsonb_build_object(
        'event', 'rider_food_ready',
        'order_id', NEW.id,
        'order_no', NEW.order_no,
        'shop_name', COALESCE(v_shop_name, ''),
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'rider'
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_orders_notify_events() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_process_scheduled_orders()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  r RECORD;
  d RECORD;
  v_m_cnt INT := 0;
  v_r_cnt INT := 0;
BEGIN
  FOR r IN
    SELECT id, order_no, merchant_id, scheduled_for, rider_dispatch_at, delivery_mode, total_amount, subtotal
    FROM public.orders
    WHERE is_scheduled = true
      AND status = 'placed'::public.order_status
      AND (payment_method = 'cash'::public.payment_method OR payment_status = 'paid'::public.payment_status)
      AND merchant_scheduled_notified_at IS NULL
      AND merchant_alert_at IS NOT NULL
      AND merchant_alert_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET merchant_scheduled_notified_at = now()
    WHERE id = r.id;

    v_m_cnt := v_m_cnt + 1;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      r.merchant_id,
      'order'::public.notif_type,
      '⏰ ถึงเวลาเตรียมออเดอร์สั่งล่วงหน้า #' || COALESCE(r.order_no, r.id::text),
      'ลูกค้านัดรับ ' || to_char(r.scheduled_for AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.' ||
        CASE
          WHEN r.delivery_mode = 'delivery'
            THEN ' • ไรเดอร์เข้ารับเวลา ' || to_char(r.rider_dispatch_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.'
          ELSE ' • ลูกค้ารับเองที่ร้าน'
        END,
      r.id,
      jsonb_build_object(
        'event', 'merchant_new_order_paid',
        'order_id', r.id,
        'order_no', r.order_no,
        'scheduled_alert', true,
        'total_amount', r.total_amount,
        'subtotal', r.subtotal,
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'merchant'
      )
    );
  END LOOP;

  FOR d IN
    SELECT id, status
    FROM public.orders
    WHERE is_scheduled = true
      AND delivery_mode = 'delivery'
      AND (payment_method = 'cash'::public.payment_method OR payment_status = 'paid'::public.payment_status)
      AND status IN (
        'merchant_accepted'::public.order_status,
        'preparing'::public.order_status,
        'ready_for_pickup'::public.order_status
      )
      AND rider_id IS NULL
      AND rider_scheduled_dispatched_at IS NULL
      AND rider_dispatch_at IS NOT NULL
      AND rider_dispatch_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET rider_scheduled_dispatched_at = now()
    WHERE id = d.id;

    v_r_cnt := v_r_cnt + 1;
    PERFORM public.fn_dispatch_order_smart_wave(
      d.id,
      NULL,
      (d.status = 'ready_for_pickup'::public.order_status)
    );
  END LOOP;

  RETURN jsonb_build_object(
    'merchant_alerted', v_m_cnt,
    'rider_dispatched', v_r_cnt,
    'ran_at', now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_process_scheduled_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_process_scheduled_orders() TO service_role;

-- -----------------------------------------------------------------------------
-- 5. Wave-Aware & Nearest-Sorted fn_rider_available_jobs_v2 & fn_rider_accept_job
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs_v2()
RETURNS TABLE(
  id bigint,
  order_no character varying,
  shop_name character varying,
  shop_address text,
  shop_lat numeric,
  shop_lng numeric,
  drop_zone text,
  distance_km numeric,
  rider_payout numeric,
  total_amount numeric,
  payment_method character varying,
  item_count integer,
  ready_at timestamp with time zone,
  subtotal numeric,
  platform_fee numeric,
  service_type character varying,
  vehicle_type character varying,
  required_credit numeric,
  can_accept_now boolean,
  shortfall_amount numeric,
  rider_to_shop_km numeric,
  dispatch_wave integer,
  wave2_opens_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    o.id,
    o.order_no,
    COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address, 'จุดรับงาน')::varchar AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address, '')::text AS shop_address,
    COALESCE(o.pickup_lat, m.lat) AS shop_lat,
    COALESCE(o.pickup_lng, m.lng) AS shop_lng,
    COALESCE(NULLIF(split_part(COALESCE(o.drop_address, ''), ' ', 1), ''), 'ปลายทาง') || ' (พื้นที่ส่ง)' AS drop_zone,
    o.distance_km,
    o.rider_payout::numeric,
    o.total_amount,
    o.payment_method::varchar,
    GREATEST(
      (SELECT COUNT(*)::INT FROM public.order_items oi WHERE oi.order_id = o.id),
      CASE WHEN jsonb_typeof(o.shopping_items) = 'array' THEN jsonb_array_length(o.shopping_items) ELSE 0 END
    ) AS item_count,
    COALESCE(o.ready_at, o.accepted_at, o.placed_at) AS ready_at,
    COALESCE(o.subtotal, 0)::numeric AS subtotal,
    COALESCE(o.platform_fee, 0)::numeric AS platform_fee,
    COALESCE(o.service_type, 'food')::varchar AS service_type,
    public.fn_order_required_vehicle(o.service_type, o.vehicle_type)::varchar AS vehicle_type,
    calc.req_credit AS required_credit,
    calc.can_accept AS can_accept_now,
    calc.shortfall AS shortfall_amount,
    dist_calc.rider_to_shop_km,
    CASE
      WHEN o.rider_wave2_at IS NOT NULL AND now() < o.rider_wave2_at THEN 1
      ELSE 2
    END::integer AS dispatch_wave,
    o.rider_wave2_at AS wave2_opens_at
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  JOIN public.users rider_user ON rider_user.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = rider_user.id
  CROSS JOIN LATERAL public.fn_rider_credit_policy(rider_user.id) pol
  CROSS JOIN LATERAL (
    SELECT
      CASE
        WHEN COALESCE(o.pickup_lat, m.lat) IS NOT NULL
         AND COALESCE(o.pickup_lng, m.lng) IS NOT NULL
         AND rp.last_lat IS NOT NULL
         AND rp.last_lng IS NOT NULL
          THEN public.fn_distance_km(
            COALESCE(o.pickup_lat, m.lat),
            COALESCE(o.pickup_lng, m.lng),
            rp.last_lat,
            rp.last_lng
          )
        ELSE NULL::numeric
      END AS rider_to_shop_km
  ) dist_calc
  CROSS JOIN LATERAL (
    SELECT
      rc.req_credit,
      (rc.req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= rc.req_credit) AS can_accept,
      CASE
        WHEN rc.req_credit <= 0 THEN 0::numeric
        ELSE GREATEST(0::numeric, ROUND(rc.req_credit - GREATEST(COALESCE(pol.effective_available_credit, 0), 0), 2))
      END AS shortfall
    FROM (
      SELECT public.fn_required_rider_cash_credit(o.service_type, o.subtotal, o.platform_fee, o.payment_method::text) AS req_credit
    ) rc
  ) calc
  WHERE auth.uid() IS NOT NULL
    AND public.fn_my_role() = 'rider'::public.user_role
    AND rider_user.auth_uid = auth.uid()
    AND rider_user.role = 'rider'::public.user_role
    AND rider_user.status = 'active'::public.user_status
    AND rp.is_verified = true
    AND rp.is_online = true
    AND pol.is_debt_overdue = false
    AND o.rider_id IS NULL
    AND o.customer_id IS DISTINCT FROM rider_user.id
    AND o.merchant_id IS DISTINCT FROM rider_user.id
    AND public.fn_order_required_vehicle(o.service_type, o.vehicle_type) = public.fn_rider_active_vehicle(rider_user.id)
    AND (
      (COALESCE(o.service_type, 'food') = 'food'
        AND COALESCE(o.delivery_mode, 'delivery') = 'delivery'
        AND o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
      OR (COALESCE(o.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart')
        AND o.status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
    )
    AND (
      COALESCE(o.is_scheduled, false) = false
      OR (o.rider_dispatch_at IS NOT NULL AND now() >= o.rider_dispatch_at)
      OR o.rider_scheduled_dispatched_at IS NOT NULL
    )
    AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
    AND (
      CASE
        WHEN o.rider_wave2_at IS NOT NULL AND now() < o.rider_wave2_at THEN
          (
            rider_user.id = ANY(COALESCE(o.rider_wave1_rider_ids, '{}'::bigint[]))
            OR (
              COALESCE(cardinality(o.rider_wave1_rider_ids), 0) < 5
              AND dist_calc.rider_to_shop_km IS NOT NULL
              AND dist_calc.rider_to_shop_km <= 3.0
              AND rp.last_location_at IS NOT NULL
              AND rp.last_location_at >= now() - interval '15 minutes'
            )
          )
        ELSE
          public.fn_is_rider_in_local_district_wave2(
            COALESCE(o.pickup_lat, m.lat),
            COALESCE(o.pickup_lng, m.lng),
            m.zone_id,
            COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address, ''),
            rp.last_lat,
            rp.last_lng,
            rp.last_location_at,
            rp.zone_id,
            rp.zone
          )
      END
    )
  ORDER BY
    calc.can_accept DESC,
    dist_calc.rider_to_shop_km ASC NULLS LAST,
    COALESCE(o.ready_at, o.accepted_at, o.placed_at) ASC;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_available_jobs_v2() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_available_jobs_v2() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs()
RETURNS TABLE(
  id bigint,
  order_no character varying,
  shop_name character varying,
  shop_address text,
  shop_lat numeric,
  shop_lng numeric,
  drop_zone text,
  distance_km numeric,
  rider_payout numeric,
  total_amount numeric,
  payment_method character varying,
  item_count integer,
  ready_at timestamp with time zone,
  subtotal numeric,
  platform_fee numeric,
  service_type character varying,
  vehicle_type character varying,
  required_credit numeric,
  can_accept_now boolean,
  shortfall_amount numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    v.id,
    v.order_no,
    v.shop_name,
    v.shop_address,
    v.shop_lat,
    v.shop_lng,
    v.drop_zone,
    v.distance_km,
    v.rider_payout,
    v.total_amount,
    v.payment_method,
    v.item_count,
    v.ready_at,
    v.subtotal,
    v.platform_fee,
    v.service_type,
    v.vehicle_type,
    v.required_credit,
    v.can_accept_now,
    v.shortfall_amount
  FROM public.fn_rider_available_jobs_v2() v;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_available_jobs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_available_jobs() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_rider_accept_job(p_order_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user_status public.user_status;
  v_rp public.rider_profiles%ROWTYPE;
  v_o public.orders%ROWTYPE;
  v_shop_lat numeric := NULL;
  v_shop_lng numeric := NULL;
  v_shop_zone_id bigint := NULL;
  v_shop_addr text := '';
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_dist_km numeric := NULL;
  v_total_busy integer := 0;
  v_required_credit numeric(12,2) := 0;
  v_shortfall numeric(12,2) := 0;
  v_policy record;
  v_need_vehicle text;
  v_my_vehicle text;
  v_svc text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุงานที่ต้องการรับ' USING ERRCODE = '22023';
  END IF;

  SELECT u.status
    INTO v_user_status
  FROM public.users u
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT rp.*
    INTO v_rp
  FROM public.rider_profiles rp
  WHERE rp.user_id = v_me
  FOR UPDATE;

  IF NOT FOUND OR v_rp.is_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF v_rp.is_online IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'กรุณาเปิดรับงานก่อนรับออเดอร์' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานนี้';
  END IF;
  v_svc := COALESCE(v_o.service_type, 'food');

  IF v_o.rider_id IS NOT NULL OR NOT (
       (v_svc = 'food' AND COALESCE(v_o.delivery_mode, 'delivery') = 'delivery'
         AND v_o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
       OR (v_svc IN ('ride', 'parcel', 'express', 'mart')
         AND v_o.status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
     ) THEN
    RAISE EXCEPTION 'งานนี้ไม่พร้อมรับ หรือมีไรเดอร์ท่านอื่นรับไปแล้ว';
  END IF;

  v_need_vehicle := public.fn_order_required_vehicle(v_svc, v_o.vehicle_type);
  v_my_vehicle := COALESCE(public.fn_rider_active_vehicle(v_me), 'motorcycle');
  IF v_need_vehicle <> v_my_vehicle THEN
    RAISE EXCEPTION '%', CASE WHEN v_need_vehicle = 'car'
      THEN 'งานนี้ต้องใช้รถยนต์ กรุณาสลับเป็นโหมดรถยนต์ก่อนรับงาน'
      ELSE 'งานนี้ต้องใช้รถมอเตอร์ไซค์ (ส่งอาหาร/พัสดุเล็ก) กรุณาสลับเป็นโหมดมอเตอร์ไซค์ก่อนรับงาน' END
      USING ERRCODE = '42501';
  END IF;

  IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'งานนี้ยังไม่ได้ยืนยันการชำระเงิน';
  END IF;

  -- Enforce Wave-1 (20s near-shop <= 3 km priority) & Wave-2 (<= 15 km local district) server-side
  IF v_o.merchant_id IS NOT NULL THEN
    SELECT mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
      INTO v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_o.merchant_id
    LIMIT 1;
  END IF;
  v_origin_lat := COALESCE(v_o.pickup_lat, v_shop_lat);
  v_origin_lng := COALESCE(v_o.pickup_lng, v_shop_lng);

  IF v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND v_rp.last_lat IS NOT NULL AND v_rp.last_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_origin_lat, v_origin_lng, v_rp.last_lat, v_rp.last_lng);
  END IF;

  IF v_o.rider_wave2_at IS NOT NULL AND now() < v_o.rider_wave2_at THEN
    IF NOT (
      v_me = ANY(COALESCE(v_o.rider_wave1_rider_ids, '{}'::bigint[]))
      OR (
        COALESCE(cardinality(v_o.rider_wave1_rider_ids), 0) < 5
        AND v_dist_km IS NOT NULL
        AND v_dist_km <= 3.0
        AND v_rp.last_location_at IS NOT NULL
        AND v_rp.last_location_at >= now() - interval '15 minutes'
      )
    ) THEN
      RAISE EXCEPTION 'ออเดอร์นี้อยู่ในช่วง 20 วินาทีแรกสำหรับไรเดอร์ใกล้ร้าน (≤ 3 กม.) กรุณารอสักครู่'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NOT public.fn_is_rider_in_local_district_wave2(
      v_origin_lat,
      v_origin_lng,
      v_shop_zone_id,
      COALESCE(NULLIF(btrim(v_shop_addr), ''), v_o.pickup_address, ''),
      v_rp.last_lat,
      v_rp.last_lng,
      v_rp.last_location_at,
      v_rp.zone_id,
      v_rp.zone
    ) THEN
      RAISE EXCEPTION 'จุดรับงานอยู่นอกรัศมีพื้นที่ให้บริการของคุณ (เกิน 15 กม.) ไม่สามารถรับงานข้ามพื้นที่ได้'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);
  IF COALESCE(v_policy.is_debt_overdue, false) THEN
    RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
      v_policy.debt_amount, v_policy.lock_hours USING ERRCODE = 'P0001';
  END IF;

  v_required_credit := public.fn_required_rider_cash_credit(v_o.service_type, v_o.subtotal, v_o.platform_fee, v_o.payment_method::text);
  IF v_required_credit > 0 AND COALESCE(v_policy.effective_available_credit, 0) < v_required_credit THEN
    v_shortfall := GREATEST(0, ROUND(v_required_credit - GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), 2));
    RAISE EXCEPTION 'ยอดเงินเติมรับงานเงินสดไม่เพียงพอ (งานนี้ใช้ ฿% | ยอดเติมใช้ได้ ฿% | ขาดอีก ฿%) กรุณาเติมเงินผ่านพร้อมเพย์ QR หรือโยกจากกระเป๋ารายได้ก่อนครับ',
      v_required_credit, GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), v_shortfall USING ERRCODE = 'P0001';
  END IF;

  v_total_busy := public.fn_rider_total_active_workload(v_me);
  IF v_total_busy >= 3 THEN
    RAISE EXCEPTION 'คุณมีงานค้างในคิวครบสูงสุด 3 งานแล้ว (รวมงานซักผ้า) กรุณาปิดงานเดิมก่อนรับงานใหม่';
  END IF;

  UPDATE public.orders
  SET rider_id = v_me,
      status = 'rider_assigned'::public.order_status,
      rider_wave2_notified = true
  WHERE id = p_order_id
    AND status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND rider_id IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว';
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id, 'order'::public.notif_type, 'ไรเดอร์รับงานแล้ว',
    CASE v_svc
      WHEN 'ride' THEN 'คนขับกำลังเดินทางไปรับคุณที่จุดนัดรับ'
      WHEN 'parcel' THEN 'ไรเดอร์กำลังเดินทางไปรับพัสดุที่จุดรับ'
      WHEN 'express' THEN 'ไรเดอร์กำลังเดินทางไปรับพัสดุที่จุดรับ'
      WHEN 'mart' THEN 'ไรเดอร์กำลังเดินทางไปร้านที่ฝากซื้อ'
      ELSE 'ไรเดอร์กำลังเดินทางไปรับอาหารที่ร้าน' END,
    p_order_id,
    jsonb_build_object('event', 'rider_assigned', 'order_id', p_order_id, 'order_no', v_o.order_no, 'rider_id', v_me, 'service_type', v_svc, 'target_app_variant', 'customer')
  );

  IF v_o.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.merchant_id, 'order'::public.notif_type, 'ไรเดอร์รับงานแล้ว', 'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว', p_order_id,
      jsonb_build_object('event', 'rider_assigned', 'order_id', p_order_id, 'order_no', v_o.order_no, 'rider_id', v_me, 'target_app_variant', 'merchant')
    );
  END IF;

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน (' || v_my_vehicle || ')');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_accept_job(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_accept_job(bigint) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Upgrade 2-Leg Laundry Dispatch to Local Radius <= 15 km & Nearest-First
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_laundry_notify_online_motorcycle_riders(p_order_id bigint, p_leg text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_lo public.laundry_orders%ROWTYPE;
  v_fee numeric(10,2);
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_origin_addr text;
  v_shop_zone_id bigint := NULL;
  v_rec record;
  v_cnt integer := 0;
BEGIN
  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  IF v_lo.merchant_id IS NOT NULL THEN
    SELECT mp.zone_id INTO v_shop_zone_id
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_lo.merchant_id
    LIMIT 1;
  END IF;

  IF p_leg = 'leg2' THEN
    v_fee := COALESCE(v_lo.leg2_delivery_fee, 15);
    v_origin_lat := v_lo.shop_lat;
    v_origin_lng := v_lo.shop_lng;
    v_origin_addr := COALESCE(v_lo.shop_address, '');
  ELSE
    v_fee := COALESCE(v_lo.leg1_delivery_fee, 15);
    v_origin_lat := v_lo.pickup_lat;
    v_origin_lng := v_lo.pickup_lng;
    v_origin_addr := COALESCE(v_lo.pickup_address, '');
  END IF;

  FOR v_rec IN
    SELECT
      rp.user_id AS rider_uid,
      CASE
        WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
          THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
        ELSE NULL
      END AS dist_km,
      public.fn_rider_total_active_workload(rp.user_id) AS active_load
    FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    CROSS JOIN LATERAL public.fn_rider_credit_policy(rp.user_id) pol
    WHERE rp.is_online = true
      AND rp.is_verified = true
      AND u.status = 'active'::public.user_status
      AND COALESCE(public.fn_rider_active_vehicle(rp.user_id), 'motorcycle') = 'motorcycle'
      AND rp.user_id IS DISTINCT FROM v_lo.customer_id
      AND rp.user_id IS DISTINCT FROM v_lo.merchant_id
      AND public.fn_rider_total_active_workload(rp.user_id) < 3
      AND COALESCE(pol.is_debt_overdue, false) = false
      AND public.fn_is_rider_in_local_district_wave2(
        v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
        rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
      )
    ORDER BY dist_km ASC NULLS LAST, active_load ASC, rp.user_id ASC
    LIMIT 30
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_rec.rider_uid,
      'order'::public.notif_type,
      CASE WHEN p_leg = 'leg2'
        THEN '🧺 งานส่งผ้าสะอาดคืนลูกค้า #' || v_lo.order_no
        ELSE '🧺 งานรับตะกร้าผ้าไปจุดซัก #' || v_lo.order_no
      END,
      COALESCE(v_lo.shop_name, 'ร้านซัก-อบผ้า') || ' • ค่ารอบ ฿' || ROUND(v_fee, 0)::text || ' (รับ 100%) — แตะเพื่อรับงาน',
      jsonb_build_object(
        'event', 'laundry_new_leg',
        'laundry_order_id', v_lo.id,
        'order_no', v_lo.order_no,
        'leg', p_leg,
        'shop_name', v_lo.shop_name,
        'rider_payout', v_fee,
        'distance_km', v_lo.distance_km,
        'rider_to_shop_km', v_rec.dist_km,
        'service_type', 'laundry',
        'target_app_variant', 'rider'
      )
    );
    v_cnt := v_cnt + 1;
  END LOOP;

  RETURN v_cnt;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_notify_online_motorcycle_riders(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_laundry_notify_online_motorcycle_riders(bigint, text) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_laundry_open_rider_legs()
RETURNS SETOF public.laundry_orders
LANGUAGE sql
STABLE
SECURITY DEFINER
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
    AND COALESCE(public.fn_rider_active_vehicle(u.id), 'motorcycle') = 'motorcycle'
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

REVOKE ALL ON FUNCTION public.fn_laundry_open_rider_legs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_open_rider_legs() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. Schedule 10-Second Wave-2 Expander & Keep cron.job_run_details Compact
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'dumri-rider-wave2-dispatch-10s') THEN
    PERFORM cron.unschedule('dumri-rider-wave2-dispatch-10s');
  END IF;
  PERFORM cron.schedule(
    'dumri-rider-wave2-dispatch-10s',
    '10 seconds',
    'SELECT public.fn_dispatch_rider_wave2_expansions();'
  );

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'dumri-prune-cron-succeeded-daily') THEN
    PERFORM cron.unschedule('dumri-prune-cron-succeeded-daily');
  END IF;
  PERFORM cron.schedule(
    'dumri-prune-cron-succeeded-daily',
    '20 20 * * *',
    $cron$DELETE FROM cron.job_run_details WHERE status = 'succeeded' AND end_time < now() - interval '24 hours';$cron$
  );
END $$;
