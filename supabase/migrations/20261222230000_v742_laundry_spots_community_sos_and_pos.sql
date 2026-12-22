-- ============================================================================
-- DUMRI v7.42 (Round 3): DUMRI Laundry RLS & Lifecycle, Community Services
--                        KYC/Cancel/Busy-Unlock & Notifications
-- ============================================================================

-- 1) Laundromat Spots PERMISSIVE INSERT RLS (fixes 42501 on 50m owner_managed spot-lock)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'laundromat_spots'
      AND policyname = 'laundromat_spots_verified_merchant_or_admin_insert_v742'
  ) THEN
    CREATE POLICY laundromat_spots_verified_merchant_or_admin_insert_v742
      ON public.laundromat_spots
      AS PERMISSIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (
        public.fn_is_admin()
        OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('users.verify'))
        OR (
          public.fn_my_role() = 'merchant'::public.user_role
          AND EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.merchant_profiles mp ON mp.user_id = u.id
            WHERE u.id = public.fn_my_user_id()
              AND u.status = 'active'::public.user_status
              AND mp.is_verified = true
          )
          AND (owner_merchant_id IS NULL OR owner_merchant_id = public.fn_my_user_id())
        )
      );
  END IF;
END
$$;

-- 2) LAUNDRY_SERVICE_ENABLED feature flag (default ON so existing service stays live, pauseable by Super Admin)
INSERT INTO public.system_feature_flags (
  flag_key, title_th, description_th, is_enabled, rollout_scope, allowed_provinces, allowed_districts
) VALUES (
  'LAUNDRY_SERVICE_ENABLED',
  'บริการรับ-ส่งซัก-อบ-พับ (DUMRI Laundry)',
  'เปิดให้บริการรับ-ส่งตะกร้าผ้า 2 ขาอิสระ (GP 0% ค่าตู้/ซอง • Super Admin ปิดชั่วคราวหรือเปิดเฉพาะพื้นที่ได้)',
  true,
  'global',
  '{}',
  '{}'
)
ON CONFLICT (flag_key) DO NOTHING;

-- 3) Internal helper: notify online motorcycle riders when a laundry leg opens
CREATE OR REPLACE FUNCTION public.fn_laundry_notify_online_motorcycle_riders(p_order_id bigint, p_leg text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_lo public.laundry_orders%ROWTYPE;
  v_fee numeric(10,2);
  v_cnt integer := 0;
BEGIN
  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN 0; END IF;

  v_fee := CASE WHEN p_leg = 'leg2' THEN COALESCE(v_lo.leg2_delivery_fee, 15) ELSE COALESCE(v_lo.leg1_delivery_fee, 15) END;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  SELECT
    rp.user_id,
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
      'service_type', 'laundry',
      'target_app_variant', 'rider'
    )
  FROM public.rider_profiles rp
  JOIN public.users u ON u.id = rp.user_id
  WHERE rp.is_online = true
    AND rp.is_verified = true
    AND u.status = 'active'::public.user_status
    AND COALESCE(public.fn_rider_active_vehicle(rp.user_id), 'motorcycle') = 'motorcycle'
    AND rp.user_id IS DISTINCT FROM v_lo.customer_id
    AND rp.user_id IS DISTINCT FROM v_lo.merchant_id;

  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RETURN v_cnt;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_notify_online_motorcycle_riders(bigint, text) FROM PUBLIC, anon, authenticated;

-- 4) Laundry Merchant Accept -> alert online motorcycle riders + notify customer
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

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_lo.customer_id,
    'order'::public.notif_type,
    '🧺 ร้านรับงานซักผ้าแล้ว #' || v_lo.order_no,
    'กำลังเรียกไรเดอร์ขาที่ 1 เข้ารับตะกร้าผ้าที่จุดนัดรับของคุณ',
    jsonb_build_object('event', 'laundry_accepted', 'laundry_order_id', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'customer')
  );

  PERFORM public.fn_laundry_notify_online_motorcycle_riders(p_order_id, 'leg1');
  RETURN v_out;
END;
$function$;

-- 5) Laundry Merchant Stage -> alert online motorcycle riders + customer when ready_for_return
CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_stage(p_order_id bigint, p_action text, p_photo_url text DEFAULT NULL::text, p_extra_min integer DEFAULT 10)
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

-- 6) Rider Cancel & Requeue Laundry Leg (before picking up clothes)
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_cancel_leg(p_order_id bigint, p_leg text, p_reason text DEFAULT NULL::text)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_lo public.laundry_orders%ROWTYPE;
  v_clean_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'ไรเดอร์ขอยกเลิกขางานและส่งต่อให้ไรเดอร์ท่านอื่น');
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL OR v_role <> 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์เท่านั้นที่ยกเลิกขางานซักผ้าได้' USING ERRCODE = '42501';
  END IF;
  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF p_leg NOT IN ('leg1', 'leg2') THEN
    RAISE EXCEPTION 'ระบุขาจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้า #% ในระบบ', p_order_id;
  END IF;

  IF p_leg = 'leg1' THEN
    IF v_lo.leg1_rider_id IS DISTINCT FROM v_uid OR v_lo.leg1_status <> 'assigned' THEN
      RAISE EXCEPTION 'ยกเลิกขาที่ 1 ได้เฉพาะก่อนถ่ายรูปรับตะกร้าผ้าจากลูกค้าเท่านั้น' USING ERRCODE = '23514';
    END IF;
    UPDATE public.laundry_orders
    SET leg1_rider_id = NULL, leg1_status = 'open', updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
    VALUES (p_order_id, 'pickup_in_progress', v_uid, 'rider', 'ไรเดอร์ขา 1 ส่งต่องานเข้าคิวกลาง: ' || v_clean_reason);

    PERFORM public.fn_laundry_notify_online_motorcycle_riders(p_order_id, 'leg1');
    RETURN v_out;
  END IF;

  IF v_lo.leg2_rider_id IS DISTINCT FROM v_uid OR v_lo.leg2_status <> 'assigned' OR v_lo.status <> 'returning' THEN
    RAISE EXCEPTION 'ยกเลิกขาที่ 2 ได้เฉพาะก่อนส่งมอบผ้าคืนลูกค้าเท่านั้น' USING ERRCODE = '23514';
  END IF;

  UPDATE public.laundry_orders
  SET leg2_rider_id = NULL, leg2_status = 'open', status = 'ready_for_return', updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
  VALUES (p_order_id, 'ready_for_return', v_uid, 'rider', 'ไรเดอร์ขา 2 ส่งต่องานเข้าคิวกลาง: ' || v_clean_reason);

  PERFORM public.fn_laundry_notify_online_motorcycle_riders(p_order_id, 'leg2');
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_rider_cancel_leg(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_rider_cancel_leg(bigint, text, text) TO authenticated;

-- 7) Laundry Submit Payment Proof -> notify admins when pending_admin + increment Leg 1 rider stats when auto_verified
CREATE OR REPLACE FUNCTION public.fn_laundry_submit_payment_proof(p_order_id bigint, p_slip_url text)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_bank_verified boolean := false;
  v_was_leg1_settled boolean := false;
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

  IF EXISTS (
    SELECT 1 FROM public.laundry_orders lo2
    WHERE lo2.id <> p_order_id
      AND lo2.payment_slip_url = btrim(p_slip_url)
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

-- 8) Admin Verify Laundry Payment -> cross-table slip replay check + Leg 1 rider stats increment
CREATE OR REPLACE FUNCTION public.fn_admin_verify_laundry_payment(p_order_id bigint, p_approve boolean, p_note text DEFAULT NULL::text)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_uid bigint := public.fn_assert_admin_permission('payments.verify');
  v_lo public.laundry_orders%ROWTYPE;
  v_reject_note text;
  v_was_leg1_settled boolean := false;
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

  IF v_lo.slip_verify_status <> 'pending_admin' THEN
    RAISE EXCEPTION 'รายการสลิปนี้ถูกตรวจสอบไปแล้วหรือไม่อยู่ในสถานะรอตรวจ' USING ERRCODE = '23514';
  END IF;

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

    IF NOT v_was_leg1_settled AND v_lo.leg1_rider_id IS NOT NULL THEN
      UPDATE public.rider_profiles
      SET
        total_earned = COALESCE(total_earned, 0) + COALESCE(v_lo.leg1_delivery_fee, 0),
        completed_jobs = COALESCE(completed_jobs, 0) + 1
      WHERE user_id = v_lo.leg1_rider_id;
    END IF;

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

-- 9) Laundry Leg 2 Deliver -> increment Leg 2 rider stats idempotently
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_leg2_deliver(p_order_id bigint, p_photo_url text)
RETURNS public.laundry_orders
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
  IF btrim(COALESCE(p_photo_url, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปส่งมอบผ้าถึงมือลูกค้าก่อนปิดงาน' USING ERRCODE = '22023';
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

-- 10) Laundry Cancel Order -> notify customer/merchant + allow merchant unpaid-QR timeout cancel (>= 30 min)
CREATE OR REPLACE FUNCTION public.fn_laundry_cancel_order(p_order_id bigint, p_reason text DEFAULT NULL::text)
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
  v_clean_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'ยกเลิกคำสั่งซัก-อบผ้า');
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
      v_clean_reason := COALESCE(NULLIF(btrim(p_reason), ''), 'ลูกค้าไม่ชำระ PromptPay QR ภายใน 30 นาทีหลังแจ้งน้ำหนักจริง (ลูกค้ารับผ้าคืนที่ร้าน)');
    ELSE
      RAISE EXCEPTION 'ยกเลิกหลังรับงานได้เฉพาะกรณีลูกค้าไม่ชำระ QR เกิน 30 นาที (และไม่มีสลิปรอตรวจ) หรือติดต่อศูนย์ช่วยเหลือแอดมิน' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'ไม่มีสิทธิ์ยกเลิกคำสั่งซัก-อบผ้านี้' USING ERRCODE = '42501';
  END IF;

  UPDATE public.laundry_orders
  SET
    status = 'cancelled',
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
    v_clean_reason
  );

  IF v_actor_type <> 'customer' AND v_lo.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.customer_id,
      'order'::public.notif_type,
      '❌ ยกเลิกออเดอร์ซัก-อบผ้า #' || v_lo.order_no,
      v_clean_reason,
      jsonb_build_object('event', 'laundry_cancelled', 'laundry_order_id', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'customer')
    );
  END IF;

  IF v_actor_type = 'customer' AND v_lo.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.merchant_id,
      'order'::public.notif_type,
      '❌ ลูกค้ายกเลิกงานซัก-อบผ้า #' || v_lo.order_no,
      v_clean_reason,
      jsonb_build_object('event', 'laundry_cancelled', 'laundry_order_id', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'merchant')
    );
  END IF;

  RETURN v_out;
END;
$function$;

-- ============================================================================
-- PART B: COMMUNITY SERVICES & SMART STAGED SOS
-- ============================================================================

-- 11) Allow already-approved non-rider providers to update profile after Rule 16A selfie purge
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
    RAISE EXCEPTION 'บัญชีผู้ให้บริการนี้ถูกลบสิทธิ์ถาวรเนื่องจากฝ่าฝืนกฎห้ามเก็บมัดจำ';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.rider_profiles rp
    WHERE rp.user_id = v_uid AND rp.is_verified = TRUE
  ) AND v_user.status = 'active'
  INTO v_is_verified_rider;

  -- Already-approved providers had their ID card & selfie purged by Rule 16A; do NOT force re-upload on profile edits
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

-- 12) Rule 16A Cleanup: purge selfie_photo_path from 'community-sos-media' bucket (and id_card from 'kyc-documents')
CREATE OR REPLACE FUNCTION public.fn_admin_review_community_provider(p_provider_id bigint, p_decision text, p_reason text DEFAULT ''::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_admin_uid bigint := public.fn_assert_admin_permission('users.verify');
  v_cp record;
  v_old_id_photo text;
  v_old_selfie text;
  v_ext_id text;
  v_ext_selfie text;
BEGIN
  SELECT * INTO v_cp FROM public.community_providers WHERE id = p_provider_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบโปรไฟล์ผู้ให้บริการ'; END IF;
  v_old_id_photo := v_cp.id_card_photo_path;
  v_old_selfie := v_cp.selfie_photo_path;
  v_ext_id := public.fn_extract_storage_object_path('kyc-documents', v_old_id_photo);
  v_ext_selfie := public.fn_extract_storage_object_path('community-sos-media', v_old_selfie);

  IF p_decision = 'approve' THEN
    UPDATE public.community_providers
    SET verification_status = 'approved', id_card_photo_path = NULL, selfie_photo_path = NULL,
        approved_by = v_admin_uid, approved_at = now(), rejection_reason = NULL
    WHERE id = v_cp.id;
    INSERT INTO public.notifications (user_id, title, body, data)
    VALUES (
      v_cp.user_id,
      '✅ อนุมัติโปรไฟล์บริการชุมชน/อาสาแล้ว',
      'คุณสามารถเปิดสวิตช์ออนไลน์รับงานได้ทันที และระบบได้ลบรูปบัตรประชาชน/เซลฟี่ออกเพื่อความปลอดภัยแล้ว (กฎ 16A)',
      jsonb_build_object('event', 'community_provider_approved', 'provider_id', v_cp.id, 'action_url', '/community-profile')
    );
  ELSIF p_decision = 'reject' THEN
    UPDATE public.community_providers
    SET verification_status = 'rejected', id_card_photo_path = NULL, selfie_photo_path = NULL,
        rejection_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'เอกสารยังไม่ชัดเจน กรุณาส่งใหม่')
    WHERE id = v_cp.id;
    INSERT INTO public.notifications (user_id, title, body, data)
    VALUES (
      v_cp.user_id,
      '⚠️ โปรไฟล์ช่าง/อาสาต้องแก้ไขเอกสาร',
      COALESCE(NULLIF(btrim(p_reason), ''), 'กรุณาแก้ไขเอกสารและส่งตรวจสอบใหม่ (ระบบได้ลบรูปเอกสารเดิมออกแล้ว)'),
      jsonb_build_object('event', 'community_provider_rejected', 'provider_id', v_cp.id, 'action_url', '/community-profile')
    );
  ELSIF p_decision = 'ban_deposit' THEN
    UPDATE public.community_providers
    SET verification_status = 'banned_deposit_violation', is_online = FALSE, availability_status = 'available',
        id_card_photo_path = NULL, selfie_photo_path = NULL,
        rejection_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'ละเมิดกฎเหล็กห้ามเก็บเงินมัดจำล่วงหน้า (ข้อ 24)')
    WHERE id = v_cp.id;
    INSERT INTO public.community_user_sanctions (user_id, phone, sanction_type, reason, strike_count, banned_until, is_active, created_by)
    VALUES (v_cp.user_id, v_cp.phone, 'deposit_permanent_ban', COALESCE(NULLIF(btrim(p_reason), ''), 'เรียกเก็บมัดจำล่วงหน้า (ฝ่าฝืนกฎข้อ 24)'), 1, NULL, TRUE, v_admin_uid);
  ELSE
    RAISE EXCEPTION 'คำสั่งตรวจสอบไม่ถูกต้อง';
  END IF;

  IF v_ext_id IS NOT NULL THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('kyc-documents', v_ext_id, 'community_' || p_decision);
  END IF;
  IF v_ext_selfie IS NOT NULL THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('community-sos-media', v_ext_selfie, 'community_selfie_' || p_decision);
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'deleted_id_card_photo_path', v_old_id_photo, 'deleted_selfie_photo_path', v_old_selfie);
END;
$function$;

-- 13) Community Agreement Lifecycle Notifications + Cancel Agreement (3-strike 3m ban) + Technician Busy Unlock
CREATE OR REPLACE FUNCTION public.fn_community_create_agreement(
  p_provider_user_id bigint,
  p_category text,
  p_is_emergency boolean,
  p_scheduled_date date,
  p_agreed_price_note text,
  p_customer_address_text text,
  p_customer_lat double precision,
  p_customer_lng double precision,
  p_initial_message text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_provider RECORD;
  v_ban RECORD;
  v_agreement_id BIGINT;
  v_agreement_no TEXT;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสร้างข้อตกลง'; END IF;
  IF v_uid = p_provider_user_id THEN RAISE EXCEPTION 'ไม่สามารถสร้างข้อตกลงจ้างตัวเองได้'; END IF;

  SELECT * INTO v_ban
  FROM public.community_user_sanctions s
  WHERE s.user_id = v_uid AND s.is_active = TRUE AND (s.banned_until IS NULL OR s.banned_until > NOW())
  ORDER BY s.created_at DESC LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับสิทธิ์ใช้งานบริการชุมชนชั่วคราว (%)', v_ban.reason;
  END IF;

  SELECT * INTO v_provider FROM public.community_providers WHERE user_id = p_provider_user_id AND verification_status = 'approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ให้บริการที่ผ่านการอนุมัติ'; END IF;

  IF NOT public.fn_phase2_is_feature_enabled('COMMUNITY_SERVICE_ENABLED', v_provider.province_code, v_provider.district_code) THEN
    RAISE EXCEPTION 'บริการชุมชนยังไม่เปิดใช้งานในพื้นที่นี้';
  END IF;

  v_agreement_no := 'CM-' || to_char(NOW(), 'YYYYMMDD') || '-' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');

  INSERT INTO public.community_job_agreements (
    agreement_no, customer_id, provider_user_id, provider_id, category,
    is_emergency, scheduled_date, agreed_price_note,
    customer_address_text, customer_lat, customer_lng,
    platform_fee_baht, dumri_coin_eligible, status
  ) VALUES (
    v_agreement_no, v_uid, v_provider.user_id, v_provider.id, COALESCE(NULLIF(p_category, ''), v_provider.category),
    COALESCE(p_is_emergency, FALSE), p_scheduled_date, COALESCE(p_agreed_price_note, ''),
    COALESCE(p_customer_address_text, ''), COALESCE(p_customer_lat, v_provider.base_lat), COALESCE(p_customer_lng, v_provider.base_lng),
    0, FALSE, 'negotiating'
  ) RETURNING id INTO v_agreement_id;

  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_agreement_id, v_uid, 'system_warning',
    '⚠️ ข้อควรระวังสำคัญ (กฎข้อ 24): DUMRI เป็นเพียงตัวกลางฟรี 0 บาท ห้ามโอนเงินมัดจำล่วงหน้าให้ช่างเด็ดขาด จ่ายค่าจ้างและค่าอะไหล่ตามตกลงกันเองเมื่อเสร็จงานเท่านั้น หากพบผู้เรียกเก็บมัดจำกรุณากดปุ่ม "แจ้งเก็บมัดจำ" ทันที (ลบบัญชีถาวร)'
  );

  IF length(btrim(COALESCE(p_initial_message, ''))) > 0 THEN
    INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
    VALUES (v_agreement_id, v_uid, 'agreement_card', btrim(p_initial_message));
  END IF;

  INSERT INTO public.notifications (user_id, title, body, data)
  VALUES (
    v_provider.user_id,
    '🛠️ มีลูกค้าติดต่อขอนัดงานใหม่ #' || v_agreement_no,
    COALESCE(NULLIF(btrim(p_initial_message), ''), COALESCE(NULLIF(btrim(p_customer_address_text), ''), 'แตะเพื่อเปิดห้องพูดคุยตกลงราคา')),
    jsonb_build_object('event', 'community_new_agreement', 'agreement_id', v_agreement_id, 'agreement_no', v_agreement_no, 'action_url', '/community-chat?id=' || v_agreement_id::text)
  );

  RETURN jsonb_build_object('agreement_id', v_agreement_id, 'agreement_no', v_agreement_no, 'platform_fee_baht', 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_community_provider_accept_job(
  p_agreement_id bigint,
  p_agreed_price_note text DEFAULT NULL::text,
  p_called_before_travel boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_prov RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND OR v_ag.provider_user_id <> v_uid THEN RAISE EXCEPTION 'ไม่พบรายการข้อตกลงของช่างรายนี้'; END IF;
  IF v_ag.status <> 'negotiating' THEN RAISE EXCEPTION 'ข้อตกลงนี้ไม่อยู่ในสถานะรอรับงาน'; END IF;

  SELECT * INTO v_prov FROM public.community_providers WHERE id = v_ag.provider_id FOR UPDATE;
  IF v_prov.availability_status = 'busy' THEN
    RAISE EXCEPTION 'สถานะของคุณกำลัง "ไม่ว่าง" กรุณาปิดงานเดิมให้เสร็จก่อนรับงานใหม่ (กฎข้อ 14/19)';
  END IF;

  UPDATE public.community_providers SET availability_status = 'busy' WHERE id = v_prov.id;

  UPDATE public.community_job_agreements
  SET status = 'accepted_busy',
      agreed_price_note = COALESCE(NULLIF(btrim(p_agreed_price_note), ''), agreed_price_note),
      provider_called_before_travel = COALESCE(p_called_before_travel, FALSE),
      accepted_at = NOW()
  WHERE id = v_ag.id;

  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_ag.id, v_uid, 'system_warning',
    '🛠️ ช่างกดรับงานในระบบแล้ว — สถานะโปรไฟล์เปลี่ยนเป็น "ไม่ว่าง (Busy)" จนกว่าจะจบงานและรีวิวเสร็จสิ้น'
  );

  INSERT INTO public.notifications (user_id, title, body, data)
  VALUES (
    v_ag.customer_id,
    '✅ ช่างกดรับงานแล้ว #' || v_ag.agreement_no,
    COALESCE(v_prov.display_name, 'ช่างชุมชน') || ' รับงานของคุณแล้ว (ห้ามโอนมัดจำล่วงหน้า จ่ายเมื่อเสร็จงานเท่านั้น)',
    jsonb_build_object('event', 'community_job_accepted', 'agreement_id', v_ag.id, 'agreement_no', v_ag.agreement_no, 'action_url', '/community-chat?id=' || v_ag.id::text)
  );

  RETURN jsonb_build_object('status', 'accepted_busy', 'availability_status', 'busy');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_community_provider_submit_work(
  p_agreement_id bigint,
  p_before_photo_path text,
  p_after_photo_path text,
  p_called_before_travel boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND OR v_ag.provider_user_id <> v_uid THEN RAISE EXCEPTION 'ไม่พบงานของช่างรายนี้'; END IF;
  IF v_ag.status NOT IN ('accepted_busy', 'work_submitted') THEN
    RAISE EXCEPTION 'กรุณากดรับงานก่อนส่งหลักฐานการทำงาน';
  END IF;

  UPDATE public.community_job_agreements
  SET status = 'work_submitted',
      before_photo_path = COALESCE(NULLIF(btrim(p_before_photo_path), ''), before_photo_path),
      after_photo_path = COALESCE(NULLIF(btrim(p_after_photo_path), ''), after_photo_path),
      provider_called_before_travel = provider_called_before_travel OR COALESCE(p_called_before_travel, FALSE),
      work_submitted_at = COALESCE(work_submitted_at, NOW())
  WHERE id = v_ag.id;

  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_ag.id, v_uid, 'evidence_photo',
    '📸 ช่างแนบภาพหลักฐานการทำงานแล้ว — กรุณาลูกค้าตรวจสอบงานและกด "รีวิวเพื่อจบงานและคืนสถานะว่าง"'
  );

  INSERT INTO public.notifications (user_id, title, body, data)
  VALUES (
    v_ag.customer_id,
    '📸 ช่างส่งหลักฐานจบงานแล้ว #' || v_ag.agreement_no,
    'กรุณาตรวจสอบผลงานและกดให้คะแนนรีวิวในห้องข้อตกลง',
    jsonb_build_object('event', 'community_work_submitted', 'agreement_id', v_ag.id, 'agreement_no', v_ag.agreement_no, 'action_url', '/community-chat?id=' || v_ag.id::text)
  );

  RETURN jsonb_build_object('status', 'work_submitted');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_community_submit_blind_review(
  p_agreement_id bigint,
  p_rating integer,
  p_review text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_is_customer BOOLEAN := FALSE;
  v_is_provider BOOLEAN := FALSE;
  v_avg NUMERIC(3,2);
  v_cnt INTEGER;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN RAISE EXCEPTION 'กรุณาให้คะแนนระหว่าง 1 ถึง 5 ดาว'; END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบข้อตกลงงาน'; END IF;

  v_is_customer := (v_ag.customer_id = v_uid);
  v_is_provider := (v_ag.provider_user_id = v_uid);
  IF NOT v_is_customer AND NOT v_is_provider THEN RAISE EXCEPTION 'คุณไม่มีสิทธิ์รีวิวข้อตกลงนี้'; END IF;

  IF v_is_customer THEN
    IF v_ag.status NOT IN ('work_submitted', 'reviewed') THEN
      RAISE EXCEPTION 'รีวิวได้หลังจากผู้ให้บริการส่งมอบงานแล้วเท่านั้น';
    END IF;
    IF v_ag.customer_reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'คุณได้ส่งรีวิวสำหรับงานนี้แล้ว'; END IF;
    UPDATE public.community_job_agreements
    SET customer_rating = p_rating, customer_review = COALESCE(p_review, ''),
        customer_reviewed_at = NOW(), status = 'reviewed', completed_at = COALESCE(completed_at, NOW())
    WHERE id = v_ag.id;

    SELECT ROUND(COALESCE(AVG(customer_rating), 5.0)::numeric, 2), COUNT(customer_rating)::int
      INTO v_avg, v_cnt
    FROM public.community_job_agreements WHERE provider_id = v_ag.provider_id AND customer_rating IS NOT NULL;

    UPDATE public.community_providers
    SET availability_status = 'available', rating_avg = COALESCE(v_avg, 5.00),
        rating_count = COALESCE(v_cnt, 0), completed_jobs_count = completed_jobs_count + 1
    WHERE id = v_ag.provider_id;

    INSERT INTO public.notifications (user_id, title, body, data)
    VALUES (
      v_ag.provider_user_id,
      '⭐ ลูกค้าส่งรีวิวงานแล้ว #' || v_ag.agreement_no,
      'สถานะโปรไฟล์ของคุณกลับมาเป็น "ว่าง (รับงานได้)" เรียบร้อยแล้ว',
      jsonb_build_object('event', 'community_reviewed', 'agreement_id', v_ag.id, 'agreement_no', v_ag.agreement_no, 'action_url', '/community-chat?id=' || v_ag.id::text)
    );
  ELSE
    IF v_ag.status NOT IN ('work_submitted', 'reviewed') THEN
      RAISE EXCEPTION 'ให้คะแนนลูกค้าได้หลังจากส่งมอบงานแล้วเท่านั้น';
    END IF;
    IF v_ag.provider_reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'คุณได้ส่งรีวิวลูกค้าสำหรับงานนี้แล้ว'; END IF;
    UPDATE public.community_job_agreements
    SET provider_rating = p_rating, provider_review = COALESCE(p_review, ''), provider_reviewed_at = NOW()
    WHERE id = v_ag.id;

    INSERT INTO public.notifications (user_id, title, body, data)
    VALUES (
      v_ag.customer_id,
      '⭐ ช่างส่งรีวิวงานแล้ว #' || v_ag.agreement_no,
      'คะแนนรีวิวสองทางจะแสดงพร้อมกันเมื่อทั้งสองฝ่ายรีวิวครบ',
      jsonb_build_object('event', 'community_reviewed', 'agreement_id', v_ag.id, 'agreement_no', v_ag.agreement_no, 'action_url', '/community-chat?id=' || v_ag.id::text)
    );
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'provider_released_available', v_is_customer);
END;
$function$;

-- 14) Cancel Community Agreement (restores provider available + tracks late customer cancel strikes -> 3 strikes = 3m ban)
CREATE OR REPLACE FUNCTION public.fn_community_cancel_agreement(p_agreement_id bigint, p_reason text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_is_admin BOOLEAN := public.fn_is_admin();
  v_ag RECORD;
  v_clean_reason TEXT := COALESCE(NULLIF(btrim(p_reason), ''), 'ยกเลิกข้อตกลงงานบริการชุมชน');
  v_is_customer BOOLEAN := FALSE;
  v_is_provider BOOLEAN := FALSE;
  v_late_strike BOOLEAN := FALSE;
  v_strike_count INTEGER := 0;
  v_banned BOOLEAN := FALSE;
  v_counterpart_id BIGINT;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบข้อตกลงงานบริการชุมชน'; END IF;

  v_is_customer := (v_ag.customer_id = v_uid);
  v_is_provider := (v_ag.provider_user_id = v_uid);
  IF NOT v_is_customer AND NOT v_is_provider AND NOT v_is_admin THEN
    RAISE EXCEPTION 'คุณไม่มีสิทธิ์ยกเลิกข้อตกลงนี้' USING ERRCODE = '42501';
  END IF;

  IF v_ag.status NOT IN ('negotiating', 'accepted_busy') THEN
    RAISE EXCEPTION 'ยกเลิกข้อตกลงได้เฉพาะก่อนช่างส่งมอบงานเท่านั้น' USING ERRCODE = '23514';
  END IF;

  UPDATE public.community_job_agreements
  SET status = 'cancelled', completed_at = NOW(), updated_at = NOW()
  WHERE id = v_ag.id;

  IF v_ag.status = 'accepted_busy' THEN
    UPDATE public.community_providers
    SET availability_status = 'available'
    WHERE id = v_ag.provider_id;
  END IF;

  -- Late customer cancellation after provider accepted & >= 10 min travel window counts toward 3-strike 3-month ban (Rule 25)
  IF v_is_customer
     AND v_ag.status = 'accepted_busy'
     AND v_ag.accepted_at IS NOT NULL
     AND NOW() >= v_ag.accepted_at + INTERVAL '10 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.community_customer_strikes WHERE agreement_id = v_ag.id) THEN
    v_late_strike := TRUE;
    INSERT INTO public.community_customer_strikes (
      customer_id, agreement_id, reported_by_provider_user_id,
      provider_lat, provider_lng, distance_to_customer_m, called_before_travel, notes
    ) VALUES (
      v_ag.customer_id, v_ag.id, v_ag.provider_user_id,
      v_ag.customer_lat, v_ag.customer_lng, 0, COALESCE(v_ag.provider_called_before_travel, FALSE),
      'ลูกค้ากดยกเลิกช้าเกิน 10 นาทีหลังช่างรับงาน: ' || v_clean_reason
    );

    SELECT COUNT(*)::int INTO v_strike_count
    FROM public.community_customer_strikes
    WHERE customer_id = v_ag.customer_id AND created_at >= NOW() - INTERVAL '90 days';

    IF v_strike_count >= 3 THEN
      v_banned := TRUE;
      INSERT INTO public.community_user_sanctions (
        user_id, sanction_type, reason, strike_count, banned_until, is_active, created_by
      ) VALUES (
        v_ag.customer_id, 'no_show_3m_ban',
        'ยกเลิกงานช้าหลังช่างออกเดินทาง/ไม่รับสายสะสมครบ 3 ครั้ง (ระงับบริการชุมชน 3 เดือน ตามกฎข้อ 25)',
        v_strike_count, NOW() + INTERVAL '3 months', TRUE, v_ag.provider_user_id
      );
    END IF;
  END IF;

  INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
  VALUES (
    v_ag.id, v_uid, 'system_warning',
    '❌ ข้อตกลงถูกยกเลิก (' || CASE WHEN v_is_customer THEN 'โดยลูกค้า' WHEN v_is_provider THEN 'โดยช่าง' ELSE 'โดยแอดมิน' END || '): ' || v_clean_reason
  );

  v_counterpart_id := CASE WHEN v_is_customer THEN v_ag.provider_user_id ELSE v_ag.customer_id END;
  IF v_counterpart_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, body, data)
    VALUES (
      v_counterpart_id,
      '❌ ยกเลิกข้อตกลงงาน #' || v_ag.agreement_no,
      v_clean_reason,
      jsonb_build_object('event', 'community_cancelled', 'agreement_id', v_ag.id, 'agreement_no', v_ag.agreement_no, 'action_url', '/community-chat?id=' || v_ag.id::text)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'status', 'cancelled',
    'provider_released_available', (v_ag.status = 'accepted_busy'),
    'late_cancel_strike', v_late_strike,
    'strike_count', v_strike_count,
    'banned_3_months', v_banned
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_community_cancel_agreement(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_community_cancel_agreement(bigint, text) TO authenticated;

-- 15) Technician Self-Unlock Busy Status after Work Proof Submitted (prevents permanent 'busy' deadlock if customer never taps review)
CREATE OR REPLACE FUNCTION public.fn_community_release_completed_busy(p_agreement_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_is_admin BOOLEAN := public.fn_is_admin();
  v_ag RECORD;
  v_prov RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบข้อตกลงงาน'; END IF;
  IF v_ag.provider_user_id <> v_uid AND NOT v_is_admin THEN
    RAISE EXCEPTION 'เฉพาะช่างเจ้าของงานเท่านั้นที่ปลดล็อกสถานะว่างได้' USING ERRCODE = '42501';
  END IF;
  IF v_ag.status NOT IN ('work_submitted', 'reviewed') THEN
    RAISE EXCEPTION 'ต้องกดส่งหลักฐานจบงานก่อนจึงจะปลดล็อกสถานะว่างได้' USING ERRCODE = '23514';
  END IF;
  IF NOT v_is_admin
     AND NULLIF(btrim(COALESCE(v_ag.after_photo_path, '')), '') IS NULL
     AND (v_ag.work_submitted_at IS NULL OR NOW() < v_ag.work_submitted_at + INTERVAL '15 minutes') THEN
    RAISE EXCEPTION 'กรุณาแนบรูปหลังทำงาน (รูปหลังทำ) แล้วกดส่งหลักฐานจบงาน เพื่อปลดล็อกสถานะว่างได้ทันที' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prov FROM public.community_providers WHERE id = v_ag.provider_id FOR UPDATE;
  IF FOUND AND v_prov.availability_status = 'busy' THEN
    UPDATE public.community_providers
    SET availability_status = 'available',
        completed_jobs_count = CASE
          WHEN v_ag.completed_at IS NULL THEN completed_jobs_count + 1
          ELSE completed_jobs_count
        END
    WHERE id = v_prov.id;

    UPDATE public.community_job_agreements
    SET completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
    WHERE id = v_ag.id;

    INSERT INTO public.community_agreement_messages (agreement_id, sender_id, message_type, body)
    VALUES (
      v_ag.id, v_uid, 'system_warning',
      '✅ ช่างยืนยันส่งมอบงานพร้อมรูปหลักฐานครบถ้วน — คืนสถานะโปรไฟล์เป็น "ว่าง (รับงานได้)" แล้ว (ลูกค้ายังสามารถส่งคะแนนรีวิวได้ตามปกติ)'
    );
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'availability_status', 'available');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_community_release_completed_busy(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_community_release_completed_busy(bigint) TO authenticated;
