-- Migration: 20261115103000_standardize_distance_pricing_and_delivery_completion.sql
-- Description: Standardize delivery pricing tiers:
--              - 0.0 - 1.0 km: 15 THB
--              - 1.0 - 1.5 km: 15 THB + 1 THB per 100 meters (1.1 km = 16B ... 1.5 km = 20B)
--              - 1.5 - 2.5 km: 20 THB + 1 THB per 200 meters (1.7 km = 21B, 1.9 km = 22B, 2.1 km = 23B, 2.3 km = 24B, 2.5 km = 25B)
--              - 2.5 - 3.9 km: 25 THB (+1 THB/km over 2.9 km)
--              - 3.91 - 5.8 km: 30 THB
--              - 5.81 - 10.8 km: 30 THB + 5 THB/km
--              - 10.81 - 15.8 km: 55 THB + 7 THB/km
--              - > 15.8 km: 90 THB + 10 THB/km
--              and ensure rider profile job/earning completion is strictly locked to status = 'delivered'.

-- 1. Update pricing_tiers to reflect the refined 1.0-1.5km (100m) and 1.5-2.5km (200m) tiered rates
UPDATE public.pricing_tiers
SET max_km = 1.00
WHERE version = 1 AND min_km = 0.00;

UPDATE public.pricing_tiers
SET min_km = 1.00, max_km = 1.50, base_fare = 15.00, base_at_km = 1.00, per_km_rate = 10.00
WHERE version = 1 AND min_km = 1.00;

INSERT INTO public.pricing_tiers (version, min_km, max_km, base_fare, base_at_km, per_km_rate, is_active)
SELECT 1, 1.50, 2.50, 20.00, 1.50, 5.00, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.pricing_tiers WHERE version = 1 AND min_km = 1.50 AND max_km = 2.50
);

UPDATE public.pricing_tiers
SET min_km = 2.50
WHERE version = 1 AND max_km = 3.90;

-- 2. Update fn_delivery_fee with 100m and 200m increments
CREATE OR REPLACE FUNCTION public.fn_delivery_fee(p_distance numeric, p_version integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  t   pricing_tiers%ROWTYPE;
  fee NUMERIC;
  extra_km NUMERIC;
  step_meters INTEGER;
BEGIN
  IF p_distance IS NULL OR p_distance < 0 THEN
    RAISE EXCEPTION 'ระยะทางไม่ถูกต้อง';
  END IF;

  SELECT * INTO t FROM pricing_tiers
  WHERE is_active AND version = p_version
    AND (max_km IS NULL OR p_distance <= max_km)
  ORDER BY min_km ASC LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบเรทค่าส่งสำหรับระยะ % กม.', p_distance;
  END IF;

  fee := t.base_fare;
  IF t.base_at_km IS NOT NULL THEN
    extra_km := GREATEST(p_distance - t.base_at_km, 0);
    IF t.min_km = 1.00 AND t.max_km = 1.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 100.0)::INT;
      fee := fee + step_meters;
    ELSIF t.min_km = 1.50 AND t.max_km = 2.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 200.0)::INT;
      fee := fee + step_meters;
    ELSE
      fee := fee + extra_km * t.per_km_rate;
    END IF;
  END IF;

  RETURN TRUNC(fee)::INT;
END;
$function$;

-- 3. Ensure fn_rider_set_status updates completed_jobs and total_earned upon delivered status
CREATE OR REPLACE FUNCTION public.fn_rider_set_status(p_order_id bigint, p_new order_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_order_seq integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_wallet_balance numeric(12,2);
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
  IF p_new = 'delivering' AND v_o.status <> 'picked_up'::public.order_status THEN
    RAISE EXCEPTION 'ต้องรับอาหารจากร้านก่อน';
  END IF;
  IF p_new = 'delivered' AND v_o.status <> 'delivering'::public.order_status THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || v_o.merchant_id::text));
  END IF;

  UPDATE public.orders
  SET status = p_new,
      delivered_at = CASE WHEN p_new = 'delivered' THEN now() ELSE delivered_at END,
      payment_status = CASE
        WHEN p_new = 'delivered' AND payment_method = 'cash'::public.payment_method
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

    IF NOT v_o.gp_excluded THEN
      SELECT gp_percent INTO v_gp FROM public.gp_tiers
      WHERE is_active AND min_monthly_orders <= v_order_seq
      ORDER BY min_monthly_orders DESC LIMIT 1;
      IF v_gp IS NULL THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
      END IF;
      v_gp := COALESCE(v_gp, 5.00);
      v_gp_amt := ROUND(v_o.subtotal * v_gp / 100, 2);

      UPDATE public.orders SET gp_percent = v_gp, gp_amount = v_gp_amt,
        merchant_payout = ROUND(subtotal - v_gp_amt, 2)
      WHERE id = p_order_id;

      IF v_o.payment_method = 'cash'::public.payment_method AND v_gp_amt > 0 THEN
        INSERT INTO public.rider_wallet_accounts(rider_id, balance)
        VALUES (v_me, 0) ON CONFLICT (rider_id) DO NOTHING;
        SELECT balance INTO v_wallet_balance FROM public.rider_wallet_accounts
        WHERE rider_id = v_me FOR UPDATE;

        IF NOT EXISTS (
          SELECT 1 FROM public.rider_wallet_transactions
          WHERE order_id = p_order_id AND transaction_type = 'cash_order_gp_debit'
        ) THEN
          UPDATE public.rider_wallet_accounts
          SET balance = balance - ROUND(v_gp_amt, 2), updated_at = now()
          WHERE rider_id = v_me RETURNING balance INTO v_wallet_balance;
          INSERT INTO public.rider_wallet_transactions
            (rider_id, order_id, transaction_type, amount, balance_after, description)
          VALUES
            (v_me, p_order_id, 'cash_order_gp_debit', -ROUND(v_gp_amt, 2), v_wallet_balance,
             'หักเฉพาะ GP ที่ไรเดอร์ต้องนำส่งจากออเดอร์เงินสด')
          ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + v_o.rider_payout,
        completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES (
    v_o.customer_id, 'อัปเดตออเดอร์ ' || v_o.order_no,
    CASE p_new WHEN 'picked_up' THEN 'ไรเดอร์รับอาหารแล้ว กำลังไปส่ง'
      WHEN 'delivering' THEN 'ไรเดอร์กำลังเดินทางถึงคุณ'
      ELSE 'ส่งสำเร็จแล้ว ขอบคุณที่ใช้บริการ Dumri' END,
    p_order_id
  );
END;
$function$;
