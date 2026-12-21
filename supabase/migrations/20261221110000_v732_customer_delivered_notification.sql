-- ============================================================================
-- Migration: 20261221110000_v732_customer_delivered_notification.sql
-- Purpose:
--   Upgrade `public.fn_rider_set_status` (preserving all v7.29 security, VAT,
--   GP, advisory lock & Rule #36 mandatory delivery-photo checks) so that when
--   a rider marks an order `picked_up`, `delivering`, or `delivered`, the
--   customer receives a properly typed `order` notification with rich Thai
--   copy and structured JSONB `data` (`event`, `order_id`, `order_no`,
--   `service_type`, `delivery_photo_url`, `target_app_variant = 'customer'`).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_rider_set_status(
  p_order_id bigint,
  p_new public.order_status,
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
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider role required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023';
  END IF;
  IF p_new NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status) THEN
    RAISE EXCEPTION 'ไรเดอร์ไม่สามารถเปลี่ยนสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  IF v_photo_url IS NOT NULL AND v_photo_url !~ '^(https?://|[0-9]+/)' THEN
    v_photo_url := NULL;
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

  IF p_new = 'picked_up' AND v_o.status <> 'rider_assigned'::public.order_status THEN
    RAISE EXCEPTION 'รับอาหารได้หลังจากรับงานแล้วเท่านั้น';
  END IF;
  IF p_new = 'delivering' AND v_o.status NOT IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องรับงานหรือรับอาหารจากร้านก่อนจึงจะเริ่มจัดส่งได้';
  END IF;
  IF p_new = 'delivered' AND v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  -- Rule #36: Require proof photo before closing delivery orders (Food/Parcel/Mart)
  IF p_new = 'delivered'
     AND COALESCE(v_o.service_type::text, 'food') <> 'ride'
     AND v_photo_url IS NULL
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
      pickup_photo_url = CASE
        WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) AND v_photo_url IS NOT NULL
          THEN v_photo_url
        ELSE pickup_photo_url
      END,
      delivery_photo_url = CASE
        WHEN p_new = 'delivered'::public.order_status AND v_photo_url IS NOT NULL
          THEN v_photo_url
        ELSE delivery_photo_url
      END,
      payment_status = CASE
        WHEN p_new = 'delivered'::public.order_status AND payment_method = 'cash'::public.payment_method
          THEN 'paid'::public.payment_status
        ELSE payment_status
      END
  WHERE id = p_order_id;

  IF p_new = 'delivered' THEN
    v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
    v_next_month := (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

    SELECT COUNT(*)::integer + 1 INTO v_order_seq
    FROM public.orders
    WHERE merchant_id = v_o.merchant_id AND id <> p_order_id
      AND status = 'delivered'::public.order_status
      AND payment_status = 'paid'::public.payment_status
      AND delivered_at >= v_month_start AND delivered_at < v_next_month
      AND gp_excluded = false;

    IF NOT v_o.gp_excluded AND COALESCE(v_o.subtotal, 0) > 0 THEN
      SELECT gp_percent INTO v_gp FROM public.gp_tiers
      WHERE is_active AND min_monthly_orders <= v_order_seq
      ORDER BY min_monthly_orders DESC LIMIT 1;
      IF v_gp IS NULL THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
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
      SET gp_percent = v_gp,
          gp_amount = v_gp_amt,
          merchant_payout = GREATEST(0, ROUND(v_merchant_gross - v_gp_amt - COALESCE(merchant_platform_fee, 0), 2))
      WHERE id = p_order_id;
    END IF;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + COALESCE(v_o.rider_payout, 0),
        completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  -- v7.32: Rich typed notification + structured payload for Customer App Realtime & Remote Push
  v_order_no := COALESCE(v_o.order_no, '#' || p_order_id::text);
  v_service_type := COALESCE(v_o.service_type::text, 'food');

  IF p_new = 'delivered' THEN
    v_notif_event := 'order_delivered';
    v_notif_title := '🎉 จัดส่งสำเร็จแล้ว! ออเดอร์ ' || v_order_no;
    v_notif_body := CASE
      WHEN v_service_type = 'ride' THEN 'ถึงจุดหมายปลายทางเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ DUMRI ครับ'
      WHEN v_service_type = 'parcel' THEN 'ไรเดอร์จัดส่งพัสดุเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนน'
      ELSE 'ไรเดอร์ส่งอาหารถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนนร้านค้า/ไรเดอร์'
    END;
  ELSIF p_new = 'picked_up' THEN
    v_notif_event := 'order_picked_up';
    v_notif_title := '🛵 อัปเดตออเดอร์ ' || v_order_no;
    v_notif_body := 'ไรเดอร์รับอาหารจากร้านแล้ว กำลังออกเดินทางไปส่งคุณ';
  ELSE
    v_notif_event := 'order_delivering';
    v_notif_title := '🛵 อัปเดตออเดอร์ ' || v_order_no;
    v_notif_body := 'ไรเดอร์กำลังนำส่งอาหารถึงคุณ';
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id,
    'order'::public.notif_type,
    v_notif_title,
    v_notif_body,
    p_order_id,
    jsonb_build_object(
      'event', v_notif_event,
      'status', p_new::text,
      'order_id', p_order_id,
      'order_no', v_o.order_no,
      'service_type', v_service_type,
      'delivery_photo_url', CASE WHEN p_new = 'delivered' THEN COALESCE(v_photo_url, v_o.delivery_photo_url) ELSE NULL END,
      'target_app_variant', 'customer'
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_set_status(bigint, public.order_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_set_status(bigint, public.order_status, text) TO authenticated;
