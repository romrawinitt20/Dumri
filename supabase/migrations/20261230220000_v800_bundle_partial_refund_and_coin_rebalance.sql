-- DUMRI v8.00: Penny- & Coin-Exact Multi-Shop Bundle Partial Refund & <100 THB Coin Return (Option 1)
-- Fixes 4 audit gaps:
--   1. fn_rebalance_bundle_on_suborder_cancel sums payments.status IN ('paid', 'refunded') so prior resolved partial refunds never zero out later refunds.
--   2. Option 1 DUMRI Coin threshold rule: if surviving stops' gross total drops < min_order_amount_for_redeem (100 THB) or 0 stops survive,
--      auto-restore un-restored coins idempotently via dumri_coin_policy_and_ledger ('adjust') and return exact cash difference.
--   3. fn_order_detail exposes exact refund_amount (top-level + per bundle stop) & bundle_coins_restored; notifications include exact THB & coin status.
--   4. fn_customer_request_refund enforces bundle conservation (paid - already_refunded - surviving_net) so manual requests never exceed refundable cash.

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
  v_surv_gross_sum numeric(12,2) := 0;
  v_new_total numeric := 0;
  v_paid_before numeric(12,2) := 0;
  v_surv_new_sum numeric(12,2) := 0;
  v_already_refunded numeric(12,2) := 0;
  v_refund_amt numeric(12,2) := 0;
  v_payment_id bigint := NULL;
  v_first_surv_id bigint := NULL;
  v_all_bundle_ids bigint[] := '{}'::bigint[];
  v_policy jsonb := '{}'::jsonb;
  v_min_redeem numeric(12,2) := 100.00;
  v_coin_cap numeric(12,2) := 5.00;
  v_ledger_net_coins integer := 0;
  v_ledger_net_disc numeric(12,2) := 0;
  v_bundle_coins_total integer := 0;
  v_bundle_coin_disc_pool numeric(12,2) := 0;
  v_apply_coin_disc numeric(12,2) := 0;
  v_coins_restored_now integer := 0;
  v_coin_note text := '';
BEGIN
  IF p_bundle_group_id IS NULL OR btrim(p_bundle_group_id) = '' THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('bundle_rebalance:' || p_bundle_group_id));

  SELECT * INTO v_canc FROM public.orders WHERE id = p_cancelled_order_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_user:' || v_canc.customer_id::text));

  SELECT COALESCE(array_agg(o.id), '{}'::bigint[])
    INTO v_all_bundle_ids
  FROM public.orders o
  WHERE o.bundle_group_id = p_bundle_group_id;

  -- Fix #1: Include both 'paid' and already-'refunded' payments so later partial refunds never double-subtract to 0.
  SELECT COALESCE(SUM(p.amount), 0)::numeric(12,2)
    INTO v_paid_before
  FROM public.payments p
  JOIN public.orders o ON o.id = p.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND p.status IN ('paid', 'refunded');

  SELECT COALESCE(SUM(rr.amount), 0)::numeric(12,2)
    INTO v_already_refunded
  FROM public.refund_requests rr
  JOIN public.orders o ON o.id = rr.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed');

  v_policy := public.fn_coin_budget_policy();
  v_min_redeem := COALESCE((v_policy->>'min_order_amount_for_redeem')::numeric, 100.00);
  v_coin_cap := COALESCE((v_policy->>'max_redemption_baht_per_coin')::numeric, 5.00);

  -- Authoritative un-restored coin balance & liability across the entire bundle group.
  SELECT
    GREATEST(0, -COALESCE(SUM(l.coins_delta), 0))::int,
    GREATEST(0.00, ROUND(-COALESCE(SUM(l.liability_delta_thb), 0), 2))::numeric(12,2)
  INTO v_ledger_net_coins, v_ledger_net_disc
  FROM public.dumri_coin_policy_and_ledger l
  WHERE l.user_id = v_canc.customer_id
    AND l.order_id = ANY(v_all_bundle_ids)
    AND l.entry_type IN ('redeem', 'adjust');

  -- Clear coin fields from the cancelled stop first so it never retains discount state.
  IF COALESCE(v_canc.coin_redeemed, 0) > 0 OR COALESCE(v_canc.coin_discount_amount, 0) > 0 THEN
    UPDATE public.orders
    SET coin_redeemed = 0,
        coin_discount_amount = 0
    WHERE id = p_cancelled_order_id;
  END IF;

  SELECT COUNT(*)::int
    INTO v_surv_cnt
  FROM public.orders o
  WHERE o.bundle_group_id = p_bundle_group_id
    AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);

  IF v_surv_cnt = 0 THEN
    v_surv_new_sum := 0;

    IF v_ledger_net_coins > 0 THEN
      INSERT INTO public.dumri_coin_policy_and_ledger (
        entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note
      ) VALUES (
        'adjust',
        v_canc.customer_id,
        p_cancelled_order_id,
        v_ledger_net_coins,
        v_coin_cap,
        v_ledger_net_disc,
        'คืนเหรียญอัตโนมัติ เนื่องจากชุดคำสั่งซื้อพ่วง #' || p_bundle_group_id || ' ถูกยกเลิกครบทุกร้าน'
      );
      v_coins_restored_now := v_ledger_net_coins;
    ELSE
      -- Check if trg_mint_dumri_coins already restored coins earlier in this same transaction.
      SELECT COALESCE(SUM(l.coins_delta), 0)::int
        INTO v_coins_restored_now
      FROM public.dumri_coin_policy_and_ledger l
      WHERE l.user_id = v_canc.customer_id
        AND l.order_id = ANY(v_all_bundle_ids)
        AND l.entry_type = 'adjust'
        AND l.coins_delta > 0
        AND l.created_at = now();
    END IF;
  ELSE
    SELECT o.id, o.pickup_lat, o.pickup_lng, o.drop_lat, o.drop_lng, COALESCE(o.pricing_version, 1)
      INTO v_first_surv_id, v_first_lat, v_first_lng, v_drop_lat, v_drop_lng, v_ver
    FROM public.orders o
    WHERE o.bundle_group_id = p_bundle_group_id
      AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
    ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
    LIMIT 1;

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

    -- Pass 1: Compute exact surviving gross total before coin discounts.
    v_seq := 0;
    v_prev_lat := NULL;
    v_prev_lng := NULL;
    v_surv_gross_sum := 0;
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

      v_surv_gross_sum := ROUND(v_surv_gross_sum + v_food_total + v_hop_fee + v_pf, 2);
      v_prev_lat := v_surv.pickup_lat;
      v_prev_lng := v_surv.pickup_lng;
    END LOOP;

    -- Fix #2 (Option 1): Enforce min_order_amount_for_redeem (100 THB) across surviving stops.
    v_bundle_coins_total := v_ledger_net_coins;
    v_bundle_coin_disc_pool := v_ledger_net_disc;

    IF v_ledger_net_coins > 0 AND v_min_redeem > 0 AND v_surv_gross_sum < v_min_redeem THEN
      INSERT INTO public.dumri_coin_policy_and_ledger (
        entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note
      ) VALUES (
        'adjust',
        v_canc.customer_id,
        p_cancelled_order_id,
        v_ledger_net_coins,
        v_coin_cap,
        v_ledger_net_disc,
        'คืนเหรียญอัตโนมัติ เนื่องจากยอดร้านที่เหลือในชุดสั่งพ่วง #' || p_bundle_group_id ||
          ' (฿' || to_char(v_surv_gross_sum, 'FM999,999,990.00') || ') ต่ำกว่าเกณฑ์ขั้นต่ำ ' || ROUND(v_min_redeem)::text || ' บาท'
      );
      v_coins_restored_now := v_ledger_net_coins;
      v_bundle_coins_total := 0;
      v_bundle_coin_disc_pool := 0;
    ELSIF v_ledger_net_coins > 0 AND v_first_surv_id IS NOT NULL THEN
      -- Keep coins on surviving bundle and re-point redeem ledger row off the cancelled stop.
      UPDATE public.dumri_coin_policy_and_ledger
      SET order_id = v_first_surv_id
      WHERE order_id = p_cancelled_order_id
        AND entry_type = 'redeem';
    END IF;

    -- Pass 2: Persist rebalanced delivery fees, platform fee, coin allocation, and net totals.
    v_seq := 0;
    v_prev_lat := NULL;
    v_prev_lng := NULL;
    v_surv_new_sum := 0;
    FOR v_surv IN
      SELECT o.*
      FROM public.orders o
      WHERE o.bundle_group_id = p_bundle_group_id
        AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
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
      v_surv_new_sum := ROUND(v_surv_new_sum + v_new_total, 2);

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

  IF v_coins_restored_now > 0 THEN
    v_coin_note := ' • คืนเหรียญดำริ +' || v_coins_restored_now::text || ' เหรียญเข้ากระเป๋าแล้ว';
  ELSIF v_bundle_coins_total > 0 THEN
    v_coin_note := ' • คงส่วนลดเหรียญดำริ ' || v_bundle_coins_total::text || ' เหรียญกับร้านที่เหลือ';
  END IF;

  -- Exact cash conservation refund & customer/admin notifications
  IF v_canc.payment_method <> 'cash'::public.payment_method AND v_paid_before > 0 THEN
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
        AND p.status IN ('paid', 'refunded')
      ORDER BY (p.order_id = p_cancelled_order_id) DESC, (p.status = 'paid') DESC, p.id DESC
      LIMIT 1;

      INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason, status, requested_at)
      VALUES (
        p_cancelled_order_id,
        v_payment_id,
        v_canc.customer_id,
        v_refund_amt,
        COALESCE(NULLIF(btrim(p_reason), ''), 'คืนเงินส่วนร้านค้าที่ถูกยกเลิกในชุดสั่งพ่วง #' || p_bundle_group_id) || v_coin_note,
        'requested',
        now()
      );

      PERFORM public.fn_notify_active_admins(
        'refunds.resolve',
        'payment'::public.notif_type,
        '💸 คิวคืนเงินเฉพาะร้านที่ยกเลิก (งานพ่วง) ฿' || to_char(v_refund_amt, 'FM999,999,990.00'),
        'ชุดงานพ่วง ' || p_bundle_group_id || ' ออเดอร์ ' || COALESCE(v_canc.order_no, '#' || p_cancelled_order_id::text) ||
          CASE WHEN v_surv_cnt > 0 THEN ' ถูกยกเลิก (ร้านที่เหลือยังจัดส่งปกติ)' ELSE ' ถูกยกเลิกครบทุกร้าน' END || v_coin_note,
        p_cancelled_order_id,
        jsonb_build_object(
          'event', 'admin_refund_requested',
          'order_id', p_cancelled_order_id,
          'bundle_group_id', p_bundle_group_id,
          'amount', v_refund_amt,
          'coins_restored', v_coins_restored_now,
          'action_url', '/(admin)/ledger?tab=refunds',
          'target_app_variant', 'admin'
        )
      );

      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_canc.customer_id,
        'payment'::public.notif_type,
        '💸 สร้างคำขอคืนเงินอัตโนมัติ ฿' || to_char(v_refund_amt, 'FM999,999,990.00'),
        'ออเดอร์ ' || COALESCE(v_canc.order_no, '#' || p_cancelled_order_id::text) ||
          ' ยอดคืนเงินส่วนต่างจริง ฿' || to_char(v_refund_amt, 'FM999,999,990.00') ||
          v_coin_note ||
          CASE WHEN v_surv_cnt > 0 THEN ' (ร้านที่เหลือยังจัดส่งต่อตามปกติ)' ELSE ' (ยกเลิกครบทุกร้านแล้ว)' END,
        p_cancelled_order_id,
        jsonb_build_object(
          'event', 'customer_refund_queued',
          'order_id', p_cancelled_order_id,
          'bundle_group_id', p_bundle_group_id,
          'amount', v_refund_amt,
          'coins_restored', v_coins_restored_now,
          'target_app_variant', 'customer'
        )
      );
    END IF;
  ELSIF v_coins_restored_now > 0 THEN
    -- Unpaid bundle where cancelling/rejecting dropped surviving total < 100 THB (or 0 stops)
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_canc.customer_id,
      'system'::public.notif_type,
      '🪙 คืนเหรียญดำริ +' || v_coins_restored_now::text || ' เหรียญเข้ากระเป๋าแล้ว',
      CASE
        WHEN v_surv_cnt > 0 THEN
          'ยอดร้านที่เหลือในชุดสั่งพ่วงต่ำกว่าเกณฑ์ขั้นต่ำ ' || ROUND(v_min_redeem)::text || ' บาท ระบบคืนเหรียญเข้ากระเป๋าและอัปเดตยอดพร้อมเพย์ QR เป็น ฿' || to_char(v_surv_new_sum, 'FM999,999,990.00') || ' แล้วครับ'
        ELSE
          'ชุดสั่งพ่วงถูกยกเลิกครบทุกร้าน ระบบคืนเหรียญเข้ากระเป๋าเรียบร้อยแล้วครับ'
      END,
      p_cancelled_order_id,
      jsonb_build_object(
        'event', 'dumri_coin_restored',
        'order_id', p_cancelled_order_id,
        'bundle_group_id', p_bundle_group_id,
        'coins_restored', v_coins_restored_now,
        'target_app_variant', 'customer'
      )
    );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) TO service_role;


-- Fix #4: Guard manual customer refund requests on multi-shop bundles with exact bundle conservation math
CREATE OR REPLACE FUNCTION public.fn_customer_request_refund(p_order_id bigint, p_reason text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_refund_id bigint;
  v_refund_amt numeric(12,2) := 0;
  v_paid_before numeric(12,2) := 0;
  v_already_refunded numeric(12,2) := 0;
  v_surv_sum numeric(12,2) := 0;
  v_order_no text;
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และเหตุผล 3–500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND customer_id = v_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_order.payment_status <> 'paid'::public.payment_status OR v_order.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ขอคืนเงินได้เฉพาะออเดอร์ที่ชำระแบบไม่ใช่เงินสดและสถานะชำระแล้ว';
  END IF;
  IF v_order.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ต้องถูกยกเลิกหรือร้านค้าปฏิเสธก่อนจึงขอคืนเงินได้';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.refund_requests
    WHERE order_id = p_order_id
      AND status IN ('requested', 'approved', 'paid', 'refunded', 'completed')
  ) THEN
    RAISE EXCEPTION 'ออเดอร์นี้มีคำขอคืนเงินรอดำเนินการหรือดำเนินการแล้ว';
  END IF;

  IF v_order.bundle_group_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('bundle_rebalance:' || v_order.bundle_group_id));

    SELECT p.* INTO v_payment
    FROM public.payments p
    JOIN public.orders o ON o.id = p.order_id
    WHERE o.bundle_group_id = v_order.bundle_group_id
      AND p.status IN ('paid', 'refunded')
    ORDER BY (p.order_id = p_order_id) DESC, (p.status = 'paid') DESC, p.paid_at DESC NULLS LAST, p.id DESC
    LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงินจริงที่ยืนยันแล้ว'; END IF;

    SELECT COALESCE(SUM(p.amount), 0)::numeric(12,2)
      INTO v_paid_before
    FROM public.payments p
    JOIN public.orders o ON o.id = p.order_id
    WHERE o.bundle_group_id = v_order.bundle_group_id
      AND p.status IN ('paid', 'refunded');

    SELECT COALESCE(SUM(rr.amount), 0)::numeric(12,2)
      INTO v_already_refunded
    FROM public.refund_requests rr
    JOIN public.orders o ON o.id = rr.order_id
    WHERE o.bundle_group_id = v_order.bundle_group_id
      AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed');

    SELECT COALESCE(SUM(ROUND(o.total_amount, 2)), 0)::numeric(12,2)
      INTO v_surv_sum
    FROM public.orders o
    WHERE o.bundle_group_id = v_order.bundle_group_id
      AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);

    v_refund_amt := GREATEST(0, ROUND(v_paid_before - v_already_refunded - v_surv_sum, 2));
    IF v_refund_amt <= 0 THEN
      RAISE EXCEPTION 'ไม่มียอดส่วนต่างคงเหลือสำหรับขอคืนเงินในชุดสั่งพ่วงนี้' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT * INTO v_payment
    FROM public.payments
    WHERE order_id = p_order_id AND status = 'paid'
    ORDER BY paid_at DESC NULLS LAST, id DESC
    LIMIT 1
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงินจริงที่ยืนยันแล้ว'; END IF;
    v_refund_amt := ROUND(v_payment.amount, 2);
  END IF;

  INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason)
  VALUES (p_order_id, v_payment.id, v_customer_id, v_refund_amt, v_reason)
  RETURNING id INTO v_refund_id;

  v_order_no := COALESCE(v_order.order_no, '#' || p_order_id::text);
  PERFORM public.fn_notify_active_admins(
    'refunds.resolve',
    'payment'::public.notif_type,
    '💸 ลูกค้าแจ้งขอคืนเงิน ฿' || to_char(v_refund_amt, 'FM999,999,990.00'),
    'ออเดอร์ ' || v_order_no || ' — ' || left(v_reason, 120),
    p_order_id,
    jsonb_build_object(
      'event', 'admin_refund_requested',
      'refund_id', v_refund_id,
      'order_id', p_order_id,
      'order_no', v_order.order_no,
      'amount', v_refund_amt,
      'action_url', '/(admin)/ledger?tab=refunds'
    )
  );

  PERFORM public.fn_log('REFUND_REQUEST', 'refund_request', v_refund_id, 'ลูกค้าขอคืนเงินออเดอร์ ' || v_order_no || ' ยอด ฿' || v_refund_amt::text);
  RETURN v_refund_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_customer_request_refund(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_customer_request_refund(bigint, text) TO authenticated, service_role;


-- Fix #3 (DB side): Expose exact refund_amount (top-level + per-stop) and bundle_coins_restored in fn_order_detail
CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', COALESCE(NULLIF(btrim(m.phone), ''), mu.phone),
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_id', COALESCE(o.rider_id, sbr.rider_id),
      'rider_name', COALESCE(ru.full_name, sbr.rider_name),
      'rider_phone', COALESCE(ru.phone, sbr.rider_phone),
      'rider_plate', COALESCE(rp.vehicle_plate, sbr.rider_plate),
      'rider_model', COALESCE(rp.vehicle_model, sbr.rider_model),
      'rider_avatar_url', COALESCE(ru.avatar_url, sbr.rider_avatar_url),
      'rider_rating_avg', COALESCE(rp.rating_avg, sbr.rider_rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, sbr.rider_rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'is_approaching', (o.approaching_at IS NOT NULL),
      'approaching_at', o.approaching_at,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'review_rating', (
        SELECT COALESCE(MAX(rv.rating) FILTER (WHERE rv.target_type = 'merchant'), MAX(rv.rating))
        FROM public.reviews rv WHERE rv.order_id = o.id
      ),
      'has_pending_payment', EXISTS (
        SELECT 1 FROM public.payments p
        WHERE (
          p.order_id = o.id
          OR (o.bundle_group_id IS NOT NULL AND p.order_id IN (SELECT bo.id FROM public.orders bo WHERE bo.bundle_group_id = o.bundle_group_id))
        )
          AND p.status = 'pending'
      ),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
      'refund_amount', COALESCE((SELECT rr.amount FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1), 0),
      'bundle_coins_restored', CASE
        WHEN o.bundle_group_id IS NOT NULL THEN COALESCE((
          SELECT SUM(l.coins_delta)::int
          FROM public.dumri_coin_policy_and_ledger l
          WHERE l.order_id IN (SELECT bo2.id FROM public.orders bo2 WHERE bo2.bundle_group_id = o.bundle_group_id)
            AND l.entry_type = 'adjust'
            AND l.coins_delta > 0
        ), 0)
        ELSE COALESCE((
          SELECT SUM(l.coins_delta)::int
          FROM public.dumri_coin_policy_and_ledger l
          WHERE l.order_id = o.id
            AND l.entry_type = 'adjust'
            AND l.coins_delta > 0
        ), 0)
      END,
      'bundle_payable_total', CASE
        WHEN o.bundle_group_id IS NOT NULL THEN (
          SELECT COALESCE(SUM(ROUND(bo.total_amount, 2)), ROUND(o.total_amount, 2))
          FROM public.orders bo
          WHERE bo.bundle_group_id = o.bundle_group_id
            AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
        )
        ELSE ROUND(o.total_amount, 2)
      END,
      'bundle_orders', CASE
        WHEN o.bundle_group_id IS NOT NULL AND (
          o.customer_id = public.fn_my_user_id()
          OR o.rider_id = public.fn_my_user_id()
          OR sbr.rider_id = public.fn_my_user_id()
          OR public.fn_can_admin_read_orders()
        ) THEN (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'id', bo.id,
              'order_no', bo.order_no,
              'merchant_id', bo.merchant_id,
              'shop_name', COALESCE(NULLIF(btrim(bm.shop_name), ''), bo.pickup_address, 'ร้านค้า'),
              'shop_phone', COALESCE(NULLIF(btrim(bm.phone), ''), bmu.phone),
              'pickup_address', COALESCE(NULLIF(btrim(bm.address_text), ''), bo.pickup_address),
              'pickup_lat', COALESCE(bo.pickup_lat, bm.lat),
              'pickup_lng', COALESCE(bo.pickup_lng, bm.lng),
              'rider_id', bo.rider_id,
              'rider_name', bru.full_name,
              'rider_phone', bru.phone,
              'rider_plate', brp.vehicle_plate,
              'rider_model', brp.vehicle_model,
              'rider_avatar_url', bru.avatar_url,
              'bundle_sequence', COALESCE(bo.bundle_sequence, 1),
              'bundle_hop_distance_km', COALESCE(bo.bundle_hop_distance_km, 0),
              'bundle_hop_fee', COALESCE(bo.bundle_hop_fee, 0),
              'status', bo.status,
              'payment_status', bo.payment_status,
              'payment_method', bo.payment_method,
              'merchant_discount_amount', COALESCE(bo.merchant_discount_amount, 0),
              'coin_redeemed', COALESCE(bo.coin_redeemed, 0),
              'coin_discount_amount', COALESCE(bo.coin_discount_amount, 0),
              'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = bo.id ORDER BY rr.id DESC LIMIT 1),
              'refund_amount', COALESCE((SELECT rr.amount FROM public.refund_requests rr WHERE rr.order_id = bo.id ORDER BY rr.id DESC LIMIT 1), 0),
              'subtotal', bo.subtotal,
              'delivery_fee', bo.delivery_fee,
              'rider_payout', bo.rider_payout,
              'platform_fee', bo.platform_fee,
              'total_amount', bo.total_amount,
              'pickup_photo_url', bo.pickup_photo_url,
              'delivery_photo_url', bo.delivery_photo_url,
              'cancel_reason', bo.cancel_reason,
              'items', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'item_name', boi.item_name,
                  'quantity', boi.quantity,
                  'line_total', boi.line_total,
                  'note', boi.note,
                  'options', COALESCE((SELECT jsonb_agg(boo.option_name) FROM public.order_item_options boo WHERE boo.order_item_id = boi.id), '[]'::jsonb)
                ))
                FROM public.order_items boi WHERE boi.order_id = bo.id
              ), '[]'::jsonb)
            ) ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
          ), '[]'::jsonb)
          FROM public.orders bo
          LEFT JOIN public.merchant_profiles bm ON bm.user_id = bo.merchant_id
          LEFT JOIN public.users bmu ON bmu.id = bo.merchant_id
          LEFT JOIN public.users bru ON bru.id = bo.rider_id
          LEFT JOIN public.rider_profiles brp ON brp.user_id = bo.rider_id
          WHERE bo.bundle_group_id = o.bundle_group_id
        )
        ELSE '[]'::jsonb
      END,
      'items', COALESCE(
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', oi.item_name, 'quantity', oi.quantity, 'line_total', oi.line_total, 'note', oi.note,
            'options', COALESCE((SELECT jsonb_agg(oo.option_name) FROM public.order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
          ))
          FROM public.order_items oi WHERE oi.order_id = o.id
        ),
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', COALESCE(NULLIF(btrim(si->>'name'), ''), NULLIF(btrim(si->>'item_name'), ''), 'รายการสินค้า'),
            'quantity', GREATEST(1, COALESCE(NULLIF(si->>'quantity', '')::numeric, NULLIF(si->>'qty', '')::numeric, 1))::int,
            'line_total', 0,
            'note', NULLIF(btrim(COALESCE(si->>'note', '')), ''),
            'options', '[]'::jsonb
          ))
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.shopping_items) = 'array' THEN o.shopping_items ELSE '[]'::jsonb END) si
        ),
        '[]'::jsonb
      )
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  LEFT JOIN LATERAL (
    SELECT
      sbo.rider_id,
      sru.full_name AS rider_name,
      sru.phone AS rider_phone,
      srp.vehicle_plate AS rider_plate,
      srp.vehicle_model AS rider_model,
      sru.avatar_url AS rider_avatar_url,
      srp.rating_avg AS rider_rating_avg,
      srp.rating_count AS rider_rating_count
    FROM public.orders sbo
    LEFT JOIN public.users sru ON sru.id = sbo.rider_id
    LEFT JOIN public.rider_profiles srp ON srp.user_id = sbo.rider_id
    WHERE o.bundle_group_id IS NOT NULL
      AND o.rider_id IS NULL
      AND sbo.bundle_group_id = o.bundle_group_id
      AND sbo.rider_id IS NOT NULL
      AND sbo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
    ORDER BY COALESCE(sbo.bundle_sequence, 1) ASC, sbo.id ASC
    LIMIT 1
  ) sbr ON true
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR sbr.rider_id = public.fn_my_user_id()
      OR public.fn_can_admin_read_orders()
    );
$function$;

REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated, service_role;
