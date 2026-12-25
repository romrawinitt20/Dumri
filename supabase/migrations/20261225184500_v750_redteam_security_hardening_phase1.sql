-- ============================================================================
-- Migration: v7.50 Red-Team / Blue-Team Comprehensive Security Hardening (Phase 1)
-- Covers:
--  C-2: Cross-tenant laundromat_spots IDOR hijack lock + trg_guard_merchant_privileged_columns
--  H-1: Strict RBAC on fn_laundry_cancel_order & fn_sos_responder_action + paid laundry refund_requests queue
--  H-2: Multi-shop bundle all-shops-accepted dispatch gate + self-dealing bonus-farming block
--  H-3: DB-backed per-user sliding-window rate limiter for paid SlipOK API calls
--  H-4: 4-way SHA-256 slip_hash & bank_trans_ref replay prevention on laundry_orders (main & -DIFF)
--  M-1: Canonical fn_pos_set_order_status for external POS webhooks (bundle rebalance, refunds & notifications)
--  M-2: PostgreSQL 'NaN'::numeric defense, internal helper RPC lockdown, laundry blacklist/GPS bounds & auto-schedule open, final-unit stock fix
--  L-1: Finance admin RBAC parity on fn_admin_list_rider_bonus_wallets + admin push notification on fn_request_withdrawal
-- ============================================================================

-- 1. Paid SlipOK Per-User Sliding-Window Rate Limiter (H-3)
CREATE TABLE IF NOT EXISTS public.slip_verify_rate_limits (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES public.users(id),
  context text NOT NULL DEFAULT 'slip_verify',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_slip_verify_rate_limits_user_created
  ON public.slip_verify_rate_limits (user_id, created_at DESC);

ALTER TABLE public.slip_verify_rate_limits ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'slip_verify_rate_limits'
      AND policyname = 'slip_verify_rate_limits_admin_select'
  ) THEN
    CREATE POLICY slip_verify_rate_limits_admin_select
      ON public.slip_verify_rate_limits
      FOR SELECT
      TO authenticated
      USING (public.fn_is_admin());
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_check_and_record_slip_rate_limit(
  p_user_id bigint,
  p_context text DEFAULT 'slip_verify',
  p_max_10m integer DEFAULT 8,
  p_max_1h integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cnt_10m integer := 0;
  v_cnt_1h integer := 0;
BEGIN
  IF p_user_id IS NULL OR p_user_id <= 0 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_user');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('slip_rate:' || p_user_id::text));

  SELECT
    COUNT(*) FILTER (WHERE created_at >= now() - interval '10 minutes')::int,
    COUNT(*)::int
    INTO v_cnt_10m, v_cnt_1h
  FROM public.slip_verify_rate_limits
  WHERE user_id = p_user_id
    AND created_at >= now() - interval '1 hour';

  IF v_cnt_10m >= GREATEST(1, COALESCE(p_max_10m, 8)) THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'rate_limit_10m',
      'count_10m', v_cnt_10m,
      'count_1h', v_cnt_1h
    );
  END IF;

  IF v_cnt_1h >= GREATEST(1, COALESCE(p_max_1h, 20)) THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'rate_limit_1h',
      'count_10m', v_cnt_10m,
      'count_1h', v_cnt_1h
    );
  END IF;

  INSERT INTO public.slip_verify_rate_limits (user_id, context, created_at)
  VALUES (p_user_id, COALESCE(NULLIF(btrim(p_context), ''), 'slip_verify'), now());

  RETURN jsonb_build_object(
    'allowed', true,
    'count_10m', v_cnt_10m + 1,
    'count_1h', v_cnt_1h + 1
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_check_and_record_slip_rate_limit(bigint, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_check_and_record_slip_rate_limit(bigint, text, integer, integer) TO service_role;


-- 2. PostgreSQL 'NaN'::numeric Poisoning Defense & Laundry Slip Hash Columns (H-4 & M-2)
ALTER TABLE public.laundry_orders
  ADD COLUMN IF NOT EXISTS payment_slip_hash text,
  ADD COLUMN IF NOT EXISTS payment_bank_trans_ref text,
  ADD COLUMN IF NOT EXISTS extra_charge_slip_hash text,
  ADD COLUMN IF NOT EXISTS extra_charge_bank_trans_ref text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_laundry_machine_tiers_finite_bounds') THEN
    ALTER TABLE public.laundry_machine_tiers
      ADD CONSTRAINT chk_laundry_machine_tiers_finite_bounds
      CHECK (
        wash_price <> 'NaN'::numeric AND wash_price >= 0 AND wash_price <= 10000
        AND dry_price <> 'NaN'::numeric AND dry_price >= 0 AND dry_price <= 10000
        AND max_weight_kg <> 'NaN'::numeric AND max_weight_kg > 0 AND max_weight_kg <= 200
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_laundry_orders_finite_amounts') THEN
    ALTER TABLE public.laundry_orders
      ADD CONSTRAINT chk_laundry_orders_finite_amounts
      CHECK (
        total_amount <> 'NaN'::numeric AND total_amount >= 0
        AND paid_amount <> 'NaN'::numeric AND paid_amount >= 0
        AND extra_charge_amount <> 'NaN'::numeric AND extra_charge_amount >= 0
        AND extra_charge_manual_fee <> 'NaN'::numeric AND extra_charge_manual_fee >= 0
        AND merchant_payout <> 'NaN'::numeric AND merchant_payout >= 0
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_merchant_profiles_finite_sachet_and_vat') THEN
    ALTER TABLE public.merchant_profiles
      ADD CONSTRAINT chk_merchant_profiles_finite_sachet_and_vat
      CHECK (
        COALESCE(detergent_sachet_price, 0) <> 'NaN'::numeric AND COALESCE(detergent_sachet_price, 0) >= 0 AND COALESCE(detergent_sachet_price, 0) <= 1000
        AND COALESCE(softener_sachet_price, 0) <> 'NaN'::numeric AND COALESCE(softener_sachet_price, 0) >= 0 AND COALESCE(softener_sachet_price, 0) <= 1000
        AND COALESCE(vat_rate, 0) <> 'NaN'::numeric
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_menu_items_finite_price') THEN
    ALTER TABLE public.menu_items
      ADD CONSTRAINT chk_menu_items_finite_price
      CHECK (price <> 'NaN'::numeric AND price >= 0 AND price <= 500000);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_options_finite_extra_price') THEN
    ALTER TABLE public.options
      ADD CONSTRAINT chk_options_finite_extra_price
      CHECK (extra_price <> 'NaN'::numeric AND extra_price >= 0 AND extra_price <= 100000);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_no_nan_amounts') THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT chk_orders_no_nan_amounts
      CHECK (
        subtotal <> 'NaN'::numeric
        AND total_amount <> 'NaN'::numeric
        AND gp_amount <> 'NaN'::numeric
        AND merchant_payout <> 'NaN'::numeric
        AND distance_km <> 'NaN'::numeric
      );
  END IF;
END $$;


-- 3. Dedicated Paid Laundry Refund Queue + Unified Admin Refund RPCs (H-1, Zero Destructive Statements)
CREATE TABLE IF NOT EXISTS public.laundry_refund_requests (
  id bigserial PRIMARY KEY,
  laundry_order_id bigint NOT NULL REFERENCES public.laundry_orders(id),
  customer_id bigint NOT NULL REFERENCES public.users(id),
  amount numeric(10,2) NOT NULL CHECK (amount <> 'NaN'::numeric AND amount > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3 AND length(btrim(reason)) <= 500),
  status text NOT NULL DEFAULT 'requested' CHECK (status = ANY (ARRAY['requested'::text, 'refunded'::text, 'rejected'::text])),
  requested_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by bigint REFERENCES public.users(id),
  external_reference text,
  admin_note text
);

CREATE INDEX IF NOT EXISTS idx_laundry_refund_requests_status_requested
  ON public.laundry_refund_requests (status, requested_at DESC);

ALTER TABLE public.laundry_refund_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'laundry_refund_requests'
      AND policyname = 'laundry_refund_requests_select_owner_or_admin'
  ) THEN
    CREATE POLICY laundry_refund_requests_select_owner_or_admin
      ON public.laundry_refund_requests
      FOR SELECT
      TO authenticated
      USING (
        customer_id = public.fn_my_user_id()
        OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('refunds.view'))
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_admin_list_refund_requests_v2(
  p_status text DEFAULT NULL::text,
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('refunds.view');
  IF p_status IS NOT NULL AND p_status NOT IN ('requested', 'refunded', 'rejected') THEN
    RAISE EXCEPTION 'สถานะคำขอคืนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'จำนวนรายการต้องอยู่ระหว่าง 1 ถึง 200' USING ERRCODE = '22023';
  END IF;

  WITH combined AS (
    SELECT
      rr.id AS refund_id,
      rr.order_id AS order_id,
      NULL::bigint AS laundry_order_id,
      COALESCE(o.order_no, '#' || rr.order_id::text) AS order_no,
      o.status::text AS order_status,
      COALESCE(NULLIF(btrim(mp.shop_name), ''), o.pickup_address, 'บริการ Dumri') AS shop_name,
      rr.payment_id AS payment_id,
      o.payment_method::text AS payment_method,
      rr.customer_id AS customer_id,
      COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri') AS customer_name,
      COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone, '') AS customer_phone,
      rr.amount AS amount,
      rr.reason AS reason,
      rr.status AS refund_status,
      rr.requested_at AS requested_at,
      rr.resolved_at AS resolved_at,
      rr.resolved_by AS resolved_by,
      ru.full_name AS resolved_by_name,
      rr.external_reference AS external_reference,
      rr.admin_note AS admin_note
    FROM public.refund_requests rr
    JOIN public.orders o ON o.id = rr.order_id
    JOIN public.users cu ON cu.id = rr.customer_id
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
    LEFT JOIN public.users ru ON ru.id = rr.resolved_by
    WHERE p_status IS NULL OR rr.status = p_status

    UNION ALL

    SELECT
      (1000000000::bigint + lrr.id) AS refund_id,
      lrr.laundry_order_id AS order_id,
      lrr.laundry_order_id AS laundry_order_id,
      COALESCE(lo.order_no, 'LD-' || lrr.laundry_order_id::text) AS order_no,
      lo.status AS order_status,
      COALESCE(NULLIF(btrim(mp2.shop_name), ''), NULLIF(btrim(lo.shop_name), ''), 'บริการซัก-อบผ้า DUMRI') AS shop_name,
      NULL::bigint AS payment_id,
      'promptpay'::text AS payment_method,
      lrr.customer_id AS customer_id,
      COALESCE(NULLIF(btrim(cu2.full_name), ''), NULLIF(btrim(lo.customer_name), ''), 'ลูกค้า Dumri') AS customer_name,
      COALESCE(NULLIF(btrim(lo.customer_phone), ''), cu2.phone, '') AS customer_phone,
      lrr.amount AS amount,
      lrr.reason AS reason,
      lrr.status AS refund_status,
      lrr.requested_at AS requested_at,
      lrr.resolved_at AS resolved_at,
      lrr.resolved_by AS resolved_by,
      ru2.full_name AS resolved_by_name,
      lrr.external_reference AS external_reference,
      lrr.admin_note AS admin_note
    FROM public.laundry_refund_requests lrr
    JOIN public.laundry_orders lo ON lo.id = lrr.laundry_order_id
    JOIN public.users cu2 ON cu2.id = lrr.customer_id
    LEFT JOIN public.merchant_profiles mp2 ON mp2.user_id = lo.merchant_id
    LEFT JOIN public.users ru2 ON ru2.id = lrr.resolved_by
    WHERE p_status IS NULL OR lrr.status = p_status
  ),
  limited AS (
    SELECT * FROM combined
    ORDER BY requested_at DESC, refund_id DESC
    LIMIT p_limit
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'refund_id', l.refund_id,
    'order_id', l.order_id,
    'laundry_order_id', l.laundry_order_id,
    'order_no', l.order_no,
    'order_status', l.order_status,
    'shop_name', l.shop_name,
    'payment_id', l.payment_id,
    'payment_method', l.payment_method,
    'customer_id', l.customer_id,
    'customer_name', l.customer_name,
    'customer_phone', l.customer_phone,
    'amount', l.amount,
    'reason', l.reason,
    'refund_status', l.refund_status,
    'requested_at', l.requested_at,
    'resolved_at', l.resolved_at,
    'resolved_by', l.resolved_by,
    'resolved_by_name', l.resolved_by_name,
    'external_reference', l.external_reference,
    'admin_note', l.admin_note
  ) ORDER BY l.requested_at DESC, l.refund_id DESC), '[]'::jsonb)
  INTO v_result
  FROM limited l;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_refund(
  p_refund_id bigint,
  p_refunded boolean,
  p_external_reference text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin_permission('refunds.resolve');
  v_refund public.refund_requests%ROWTYPE;
  v_laundry_refund public.laundry_refund_requests%ROWTYPE;
  v_laundry_id bigint;
  v_order_no text;
  v_reference text := btrim(COALESCE(p_external_reference, ''));
  v_note text := btrim(COALESCE(p_note, ''));
BEGIN
  IF p_refund_id IS NULL OR p_refunded IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการดำเนินการคืนเงินไม่ครบ' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  -- Branch 1: Paid Laundry Refund Queue (synthetic offset ID > 1,000,000,000)
  IF p_refund_id > 1000000000 THEN
    v_laundry_id := p_refund_id - 1000000000;
    SELECT * INTO v_laundry_refund
    FROM public.laundry_refund_requests
    WHERE id = v_laundry_id
    FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบคำขอคืนเงินซัก-อบผ้า'; END IF;
    IF v_laundry_refund.status <> 'requested' THEN RAISE EXCEPTION 'คำขอคืนเงินนี้ถูกดำเนินการไปแล้ว'; END IF;

    SELECT COALESCE(order_no, 'LD-' || id::text) INTO v_order_no
    FROM public.laundry_orders
    WHERE id = v_laundry_refund.laundry_order_id;

    IF p_refunded THEN
      IF length(v_reference) < 5 OR length(v_reference) > 250 THEN
        RAISE EXCEPTION 'ต้องบันทึกเลขอ้างอิงการโอนคืนเงินที่ตรวจสอบย้อนหลังได้ (อย่างน้อย 5 ตัวอักษร)';
      END IF;
      UPDATE public.laundry_refund_requests
      SET status = 'refunded',
          resolved_at = now(),
          resolved_by = v_admin_id,
          external_reference = v_reference,
          admin_note = NULLIF(v_note, '')
      WHERE id = v_laundry_id;

      UPDATE public.laundry_orders
      SET payment_status = 'refunded',
          updated_at = now()
      WHERE id = v_laundry_refund.laundry_order_id;

      INSERT INTO public.notifications (user_id, type, title, body, data)
      VALUES (
        v_laundry_refund.customer_id,
        'payment'::public.notif_type,
        '💰 โอนเงินคืนงานซัก-อบผ้าเรียบร้อยแล้ว ฿' || to_char(v_laundry_refund.amount, 'FM999,999,990.00'),
        'ออเดอร์ #' || COALESCE(v_order_no, v_laundry_refund.laundry_order_id::text) || ' โอนคืนเงินแล้ว อ้างอิง: ' || v_reference,
        jsonb_build_object(
          'event', 'refund_completed',
          'refund_id', p_refund_id,
          'laundry_order_id', v_laundry_refund.laundry_order_id,
          'external_reference', v_reference,
          'target_app_variant', 'customer'
        )
      );
      PERFORM public.fn_log('REFUND_RECORDED', 'laundry_refund_request', v_laundry_id, 'บันทึกคืนเงินซัก-อบผ้าแล้ว เลขอ้างอิง: ' || v_reference);
    ELSE
      IF length(v_note) < 3 THEN
        RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธอย่างน้อย 3 ตัวอักษร';
      END IF;
      UPDATE public.laundry_refund_requests
      SET status = 'rejected',
          resolved_at = now(),
          resolved_by = v_admin_id,
          admin_note = v_note
      WHERE id = v_laundry_id;

      INSERT INTO public.notifications (user_id, type, title, body, data)
      VALUES (
        v_laundry_refund.customer_id,
        'payment'::public.notif_type,
        '⚠️ คำขอคืนเงินซัก-อบผ้าไม่ผ่านเกณฑ์',
        'ออเดอร์ #' || COALESCE(v_order_no, v_laundry_refund.laundry_order_id::text) || ' เหตุผล: ' || v_note,
        jsonb_build_object(
          'event', 'refund_rejected',
          'refund_id', p_refund_id,
          'laundry_order_id', v_laundry_refund.laundry_order_id,
          'target_app_variant', 'customer'
        )
      );
      PERFORM public.fn_log('REFUND_REJECTED', 'laundry_refund_request', v_laundry_id, v_note);
    END IF;
    RETURN;
  END IF;

  -- Branch 2: Standard Food / Service Order Refund Queue
  SELECT * INTO v_refund FROM public.refund_requests WHERE id = p_refund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบคำขอคืนเงิน'; END IF;
  IF v_refund.status <> 'requested' THEN RAISE EXCEPTION 'คำขอคืนเงินนี้ถูกดำเนินการไปแล้ว'; END IF;

  SELECT COALESCE(order_no, '#' || id::text) INTO v_order_no
  FROM public.orders WHERE id = v_refund.order_id;

  IF p_refunded THEN
    IF length(v_reference) < 5 OR length(v_reference) > 250 THEN
      RAISE EXCEPTION 'ต้องบันทึกเลขอ้างอิงการโอนคืนเงินที่ตรวจสอบย้อนหลังได้ (อย่างน้อย 5 ตัวอักษร)';
    END IF;
    UPDATE public.refund_requests
    SET status = 'refunded',
        resolved_at = now(),
        resolved_by = v_admin_id,
        external_reference = v_reference,
        admin_note = NULLIF(v_note, '')
    WHERE id = p_refund_id;

    UPDATE public.payments SET status = 'refunded' WHERE id = v_refund.payment_id AND status = 'paid';
    -- Only mark whole order refunded when order itself is cancelled/rejected (not partial surviving bundle)
    UPDATE public.orders
    SET payment_status = 'refunded'::public.payment_status
    WHERE id = v_refund.order_id
      AND payment_status = 'paid'::public.payment_status
      AND status IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_refund.customer_id,
      'payment'::public.notif_type,
      '💰 โอนเงินคืนเรียบร้อยแล้ว ฿' || to_char(v_refund.amount, 'FM999,999,990.00'),
      'ออเดอร์ ' || COALESCE(v_order_no, '#' || v_refund.order_id::text) || ' โอนคืนเงินแล้ว อ้างอิง: ' || v_reference,
      v_refund.order_id,
      jsonb_build_object(
        'event', 'refund_completed',
        'refund_id', p_refund_id,
        'order_id', v_refund.order_id,
        'external_reference', v_reference,
        'target_app_variant', 'customer'
      )
    );
    PERFORM public.fn_log('REFUND_RECORDED', 'refund_request', p_refund_id, 'บันทึกคืนเงินภายนอกแล้ว เลขอ้างอิง: ' || v_reference);
  ELSE
    IF length(v_note) < 3 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธอย่างน้อย 3 ตัวอักษร';
    END IF;
    UPDATE public.refund_requests
    SET status = 'rejected',
        resolved_at = now(),
        resolved_by = v_admin_id,
        admin_note = v_note
    WHERE id = p_refund_id;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_refund.customer_id,
      'payment'::public.notif_type,
      '⚠️ คำขอคืนเงินไม่ผ่านเกณฑ์',
      'ออเดอร์ ' || COALESCE(v_order_no, '#' || v_refund.order_id::text) || ' เหตุผล: ' || v_note,
      v_refund.order_id,
      jsonb_build_object(
        'event', 'refund_rejected',
        'refund_id', p_refund_id,
        'order_id', v_refund.order_id,
        'target_app_variant', 'customer'
      )
    );
    PERFORM public.fn_log('REFUND_REJECTED', 'refund_request', p_refund_id, v_note);
  END IF;
END;
$function$;


-- 4. Lock business_type, laundromat_spot_id & laundry_provider_mode on verified merchants + Block Cross-Tenant Spot Hijack (C-2)
CREATE OR REPLACE FUNCTION public.trg_guard_merchant_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role public.user_role;
  v_trusted_laundry text := COALESCE(current_setting('dumri.trusted_laundry_setup', true), '');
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
        IF v_trusted_laundry <> '1' AND NEW.laundromat_spot_id IS DISTINCT FROM OLD.laundromat_spot_id THEN
          RAISE EXCEPTION 'forbidden: laundromat_spot_id can only be updated via verified laundry setup'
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
           OR (v_trusted_laundry <> '1' AND (
                NEW.business_type IS DISTINCT FROM OLD.business_type
                OR NEW.laundry_provider_mode IS DISTINCT FROM OLD.laundry_provider_mode
              ))
        ) THEN
          RAISE EXCEPTION 'forbidden: verified merchant store location, type, bank, and KYC details require admin approval'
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
  v_existing_spot public.laundromat_spots%ROWTYPE;
  v_has_spot boolean := false;
  v_mode text := CASE WHEN p_provider_mode = 'owner_managed' THEN 'owner_managed' ELSE 'open_self_service' END;
  v_lock record;
  v_spot_id bigint;
  v_item jsonb;
  v_idx integer := 0;
  v_code text;
  v_label text;
  v_raw_kg numeric;
  v_raw_wp numeric;
  v_raw_dp numeric;
  v_max_kg numeric(6,2);
  v_wash_p numeric(10,2);
  v_wash_m integer;
  v_dry_p numeric(10,2);
  v_dry_m integer;
  v_det_p numeric(10,2);
  v_soft_p numeric(10,2);
  v_saved_count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนบันทึกตั้งค่าถังซัก-อบผ้า' USING ERRCODE = '42501';
  END IF;

  IF p_detergent_sachet_price = 'NaN'::numeric OR p_softener_sachet_price = 'NaN'::numeric THEN
    RAISE EXCEPTION 'ราคาซองน้ำยาไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_mp
  FROM public.merchant_profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ร้านค้าของคุณ กรุณาบันทึกข้อมูลร้านก่อนตั้งค่าถังซัก' USING ERRCODE = 'P0002';
  END IF;

  -- Prevent an already-approved food restaurant from silently morphing into a laundry shop
  IF COALESCE(v_mp.is_verified, false) = true AND COALESCE(v_mp.business_type, 'food') <> 'laundry' THEN
    RAISE EXCEPTION 'บัญชีร้านอาหารที่อนุมัติแล้วไม่สามารถเปลี่ยนประเภทเป็นร้านซัก-อบผ้าเองได้ กรุณาติดต่อแอดมิน'
      USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_tiers) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_tiers) < 1
     OR jsonb_array_length(p_tiers) > 12 THEN
    RAISE EXCEPTION 'กรุณาตั้งค่าขนาดถังซัก-อบอย่างน้อย 1 ขนาด (สูงสุดไม่เกิน 12 ขนาด)' USING ERRCODE = '22023';
  END IF;

  -- Always enforce spot-lock check for BOTH owner_managed and open_self_service against OTHER owners
  IF COALESCE(v_mp.lat, 0) <> 0 OR COALESCE(v_mp.lng, 0) <> 0 THEN
    SELECT * INTO v_lock
    FROM public.fn_check_laundromat_spot_lock(v_mp.lat, v_mp.lng, NULL)
    LIMIT 1;
    IF FOUND AND COALESCE(v_lock.locked, false) AND v_lock.owner_merchant_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'จุดซัก "%" มีเจ้าของร้านดูแลเองล็อกพิกัดอยู่แล้ว ไม่สามารถตั้งค่าทับพิกัดร้านนี้ได้',
        COALESCE(v_lock.spot_name, 'บริเวณพิกัดนี้')
        USING ERRCODE = '23514';
    END IF;
  END IF;

  v_spot_id := v_mp.laundromat_spot_id;
  IF v_spot_id IS NOT NULL THEN
    SELECT * INTO v_existing_spot
    FROM public.laundromat_spots
    WHERE id = v_spot_id
    FOR UPDATE;
    v_has_spot := FOUND;
    -- If linked spot belongs to ANOTHER owner, detach immediately so we never hijack or overwrite another tenant's spot!
    IF v_has_spot AND v_existing_spot.owner_merchant_id IS NOT NULL AND v_existing_spot.owner_merchant_id <> v_uid THEN
      v_spot_id := NULL;
      v_has_spot := false;
    END IF;
  END IF;

  IF COALESCE(v_mp.is_verified, false) = true THEN
    IF v_has_spot AND v_existing_spot.owner_merchant_id = v_uid THEN
      -- Caller is the verified owner of this exact spot -> safe to update
      UPDATE public.laundromat_spots
      SET name = COALESCE(NULLIF(btrim(v_mp.shop_name), ''), name),
          address_text = COALESCE(NULLIF(btrim(v_mp.address_text), ''), address_text),
          lat = CASE WHEN COALESCE(v_mp.lat, 0) <> 0 THEN v_mp.lat ELSE lat END,
          lng = CASE WHEN COALESCE(v_mp.lng, 0) <> 0 THEN v_mp.lng ELSE lng END,
          zone_id = COALESCE(v_mp.zone_id, zone_id),
          management_mode = v_mode,
          owner_merchant_id = CASE WHEN v_mode = 'owner_managed' THEN v_uid ELSE NULL END,
          is_active = true,
          updated_at = now()
      WHERE id = v_spot_id;
    ELSIF v_has_spot AND v_existing_spot.owner_merchant_id IS NULL AND v_mode = 'open_self_service' THEN
      -- Shared unowned self-service spot: keep v_spot_id linked WITHOUT mutating shared spot metadata
      NULL;
    ELSIF COALESCE(v_mp.lat, 0) <> 0 OR COALESCE(v_mp.lng, 0) <> 0 THEN
      -- Create a dedicated spot row for this merchant (never overwriting shared or foreign spots)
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

  v_det_p := ROUND(GREATEST(0, LEAST(500, COALESCE(p_detergent_sachet_price, 5))), 2);
  v_soft_p := ROUND(GREATEST(0, LEAST(500, COALESCE(p_softener_sachet_price, 5))), 2);

  PERFORM set_config('dumri.trusted_laundry_setup', '1', true);

  UPDATE public.merchant_profiles
  SET business_type = 'laundry',
      category = 'บริการรับซัก-อบผ้า',
      laundry_provider_mode = v_mode,
      laundromat_spot_id = v_spot_id,
      detergent_sachet_price = v_det_p,
      softener_sachet_price = v_soft_p,
      laundry_supports_fold = COALESCE(p_supports_fold, true)
  WHERE user_id = v_uid;

  UPDATE public.laundry_machine_tiers
  SET is_active = false,
      updated_at = now()
  WHERE merchant_id = v_uid;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_tiers)
  LOOP
    v_idx := v_idx + 1;
    v_raw_kg := COALESCE((v_item->>'max_weight_kg')::numeric, 14);
    v_raw_wp := COALESCE((v_item->>'wash_price')::numeric, 40);
    v_raw_dp := COALESCE((v_item->>'dry_price')::numeric, 30);
    IF v_raw_kg = 'NaN'::numeric OR v_raw_wp = 'NaN'::numeric OR v_raw_dp = 'NaN'::numeric THEN
      RAISE EXCEPTION 'ข้อมูลน้ำหนักหรือราคาถังซักไม่ถูกต้อง' USING ERRCODE = '22023';
    END IF;

    v_max_kg := ROUND(GREATEST(1, LEAST(100, v_raw_kg)), 2);
    v_code := NULLIF(regexp_replace(lower(btrim(COALESCE(v_item->>'tier_code', ''))), '[^a-z0-9_-]', '', 'g'), '');
    IF v_code IS NULL THEN
      v_code := 'drum_' || replace(v_max_kg::text, '.', '_') || 'kg_' || v_idx::text;
    END IF;
    v_label := COALESCE(NULLIF(btrim(COALESCE(v_item->>'label', '')), ''), 'ถังซักไม่เกิน ' || v_max_kg::text || ' กก.');
    v_wash_p := ROUND(GREATEST(0, LEAST(5000, v_raw_wp)), 2);
    v_wash_m := GREATEST(5, LEAST(240, COALESCE((v_item->>'wash_duration_min')::integer, 30)));
    v_dry_p := ROUND(GREATEST(0, LEAST(5000, v_raw_dp)), 2);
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
  v_existing_spot public.laundromat_spots%ROWTYPE;
  v_has_spot boolean := false;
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

        SELECT * INTO v_lock
        FROM public.fn_check_laundromat_spot_lock(v_mp.lat, v_mp.lng, NULL)
        LIMIT 1;
        IF FOUND AND COALESCE(v_lock.locked, false) AND v_lock.owner_merchant_id IS DISTINCT FROM p_user_id THEN
          RAISE EXCEPTION 'จุดซัก "%" มีเจ้าของร้านดูแลเองล็อกพิกัดอยู่แล้ว ไม่สามารถอนุมัติทับจุดนี้ได้',
            COALESCE(v_lock.spot_name, 'บริเวณพิกัดนี้')
            USING ERRCODE = '23514';
        END IF;

        v_spot_id := v_mp.laundromat_spot_id;
        IF v_spot_id IS NOT NULL THEN
          SELECT * INTO v_existing_spot
          FROM public.laundromat_spots
          WHERE id = v_spot_id
          FOR UPDATE;
          v_has_spot := FOUND;
          IF v_has_spot AND v_existing_spot.owner_merchant_id IS NOT NULL AND v_existing_spot.owner_merchant_id <> p_user_id THEN
            v_spot_id := NULL;
            v_has_spot := false;
          END IF;
        END IF;

        IF v_has_spot AND v_existing_spot.owner_merchant_id = p_user_id THEN
          UPDATE public.laundromat_spots
          SET name = COALESCE(NULLIF(btrim(v_mp.shop_name), ''), name),
              address_text = COALESCE(NULLIF(btrim(v_mp.address_text), ''), address_text),
              lat = COALESCE(NULLIF(v_mp.lat, 0), lat),
              lng = COALESCE(NULLIF(v_mp.lng, 0), lng),
              zone_id = COALESCE(v_mp.zone_id, zone_id),
              management_mode = v_mode,
              owner_merchant_id = CASE WHEN v_mode = 'owner_managed' THEN p_user_id ELSE NULL END,
              is_active = true,
              updated_at = now()
          WHERE id = v_spot_id;
        ELSIF v_has_spot AND v_existing_spot.owner_merchant_id IS NULL AND v_mode = 'open_self_service' THEN
          NULL;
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
      PERFORM set_config('dumri.trusted_laundry_setup', '1', true);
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


-- 5. 4-Way Cross-Service Slip Replay Prevention + Laundry Order Creation & Cancellation Hardening (H-1, H-4, M-2)
CREATE OR REPLACE FUNCTION public.fn_assert_slip_not_replayed(
  p_slip_hash text,
  p_bank_trans_ref text,
  p_exclude_table text DEFAULT NULL::text,
  p_exclude_id bigint DEFAULT NULL::bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_hash text := NULLIF(lower(btrim(COALESCE(p_slip_hash, ''))), '');
  v_ref text := NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), '');
  v_ex_tbl text := COALESCE(p_exclude_table, '');
  v_ex_id bigint := COALESCE(p_exclude_id, -1);
BEGIN
  IF v_hash IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('slip_hash:' || v_hash));
    IF EXISTS (
      SELECT 1 FROM public.payments p
      WHERE lower(p.slip_hash) = v_hash AND p.status IN ('pending', 'paid')
        AND NOT (v_ex_tbl = 'payments' AND p.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.rider_credit_topup_requests r
      WHERE lower(r.slip_hash) = v_hash AND r.status IN ('pending', 'approved')
        AND NOT (v_ex_tbl = 'rider_credit_topup_requests' AND r.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.verified_standalone_slips s
      WHERE lower(s.slip_hash) = v_hash
        AND NOT (v_ex_tbl = 'verified_standalone_slips' AND s.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.laundry_orders lo
      WHERE lower(lo.payment_slip_hash) = v_hash
        AND (lo.payment_status = 'paid' OR lo.slip_verify_status = 'pending_admin')
        AND NOT (v_ex_tbl = 'laundry_orders_init' AND lo.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.laundry_orders lo
      WHERE lower(lo.extra_charge_slip_hash) = v_hash
        AND lo.extra_charge_status IN ('paid', 'pending_admin')
        AND NOT (v_ex_tbl = 'laundry_orders_diff' AND lo.id = v_ex_id)
    ) THEN
      RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำข้ามรายการในระบบ กรุณาแนบสลิปโอนเงินฉบับจริงใบใหม่'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('slip_ref:' || v_ref));
    IF EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.bank_trans_ref = v_ref AND p.status IN ('pending', 'paid')
        AND NOT (v_ex_tbl = 'payments' AND p.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.rider_credit_topup_requests r
      WHERE r.bank_trans_ref = v_ref AND r.status IN ('pending', 'approved')
        AND NOT (v_ex_tbl = 'rider_credit_topup_requests' AND r.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.verified_standalone_slips s
      WHERE s.bank_trans_ref = v_ref
        AND NOT (v_ex_tbl = 'verified_standalone_slips' AND s.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.laundry_orders lo
      WHERE lo.payment_bank_trans_ref = v_ref
        AND (lo.payment_status = 'paid' OR lo.slip_verify_status = 'pending_admin')
        AND NOT (v_ex_tbl = 'laundry_orders_init' AND lo.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.laundry_orders lo
      WHERE lo.extra_charge_bank_trans_ref = v_ref
        AND lo.extra_charge_status IN ('paid', 'pending_admin')
        AND NOT (v_ex_tbl = 'laundry_orders_diff' AND lo.id = v_ex_id)
    ) THEN
      RAISE EXCEPTION 'ตรวจพบการใช้รหัสอ้างอิงสลิปธนาคารซ้ำข้ามรายการในระบบ'
        USING ERRCODE = '23505';
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_assert_slip_not_replayed(text, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_assert_slip_not_replayed(text, text, text, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_list_public_laundry_providers(
  p_limit integer DEFAULT 50,
  p_only_open boolean DEFAULT false
)
RETURNS TABLE(
  user_id bigint,
  shop_name character varying,
  category character varying,
  description text,
  phone character varying,
  address_text text,
  lat numeric,
  lng numeric,
  zone_id bigint,
  is_open boolean,
  is_verified boolean,
  rating_avg numeric,
  rating_count integer,
  laundry_provider_mode text,
  laundromat_spot_id bigint,
  spot_name text,
  spot_management_mode text,
  detergent_sachet_price numeric,
  softener_sachet_price numeric,
  laundry_supports_fold boolean,
  tiers jsonb
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH evaluated AS (
    SELECT
      mp.user_id,
      mp.shop_name,
      mp.category,
      mp.description,
      mp.phone,
      mp.address_text,
      COALESCE(ls.lat, mp.lat) AS lat,
      COALESCE(ls.lng, mp.lng) AS lng,
      COALESCE(ls.zone_id, mp.zone_id) AS zone_id,
      public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS eff_is_open,
      mp.is_verified,
      mp.rating_avg,
      mp.rating_count,
      COALESCE(mp.laundry_provider_mode, ls.management_mode, 'open_self_service') AS laundry_provider_mode,
      mp.laundromat_spot_id,
      ls.name AS spot_name,
      ls.management_mode AS spot_management_mode,
      COALESCE(mp.detergent_sachet_price, 5) AS detergent_sachet_price,
      COALESCE(mp.softener_sachet_price, 5) AS softener_sachet_price,
      COALESCE(mp.laundry_supports_fold, true) AS laundry_supports_fold,
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', t.id,
              'tier_code', t.tier_code,
              'label', t.label,
              'max_weight_kg', t.max_weight_kg,
              'wash_price', t.wash_price,
              'wash_duration_min', t.wash_duration_min,
              'dry_price', t.dry_price,
              'dry_duration_min', t.dry_duration_min,
              'sort_order', t.sort_order
            ) ORDER BY t.sort_order ASC, t.max_weight_kg ASC
          )
          FROM public.laundry_machine_tiers t
          WHERE t.merchant_id = mp.user_id AND t.is_active = true
        ),
        '[]'::jsonb
      ) AS tiers
    FROM public.merchant_profiles mp
    LEFT JOIN public.laundromat_spots ls ON ls.id = mp.laundromat_spot_id
    WHERE mp.is_verified = true
      AND mp.business_type = 'laundry'
  )
  SELECT
    e.user_id, e.shop_name, e.category, e.description, e.phone, e.address_text,
    e.lat, e.lng, e.zone_id, e.eff_is_open AS is_open, e.is_verified,
    e.rating_avg, e.rating_count, e.laundry_provider_mode, e.laundromat_spot_id,
    e.spot_name, e.spot_management_mode, e.detergent_sachet_price, e.softener_sachet_price,
    e.laundry_supports_fold, e.tiers
  FROM evaluated e
  WHERE (NOT COALESCE(p_only_open, false) OR e.eff_is_open = true)
  ORDER BY e.eff_is_open DESC, e.rating_avg DESC NULLS LAST, e.user_id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$function$;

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
  v_cust_role public.user_role;
  v_cust_status public.user_status;
  v_user_phone text;
  v_is_blacklisted boolean := false;
  v_norm_user_phone text;
  v_norm_contact_phone text;
  v_ban public.banned_phones%ROWTYPE;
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

  SELECT u.role, u.status, u.phone
    INTO v_cust_role, v_cust_status, v_user_phone
  FROM public.users u
  WHERE u.id = v_uid AND u.auth_uid = auth.uid();

  IF NOT FOUND OR v_cust_status <> 'active'::public.user_status OR v_cust_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซัก-อบผ้าได้' USING ERRCODE = '42501';
  END IF;

  IF v_uid = p_merchant_id THEN
    RAISE EXCEPTION 'ไม่สามารถสั่งซัก-อบผ้ากับร้านของตนเองได้' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp
  WHERE cp.user_id = v_uid;
  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การใช้บริการ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_contact_phone := public.fn_normalize_thai_phone(COALESCE(NULLIF(btrim(p_customer_phone), ''), v_user_phone));
  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  IF p_pickup_lat IS NULL OR p_pickup_lng IS NULL
     OR p_pickup_lat = 'NaN'::numeric OR p_pickup_lng = 'NaN'::numeric
     OR p_pickup_lat < 5.5 OR p_pickup_lat > 20.6
     OR p_pickup_lng < 97.3 OR p_pickup_lng > 105.7 THEN
    RAISE EXCEPTION 'พิกัดจุดรับ-ส่งตะกร้าผ้าไม่ถูกต้อง กรุณาเปิด GPS หรือปักหมุดภายในประเทศไทย' USING ERRCODE = '22023';
  END IF;

  IF p_estimated_weight_kg = 'NaN'::numeric THEN
    RAISE EXCEPTION 'น้ำหนักถังผ้าไม่ถูกต้อง' USING ERRCODE = '22023';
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
    public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS eff_is_open,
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
    AND mp.business_type = 'laundry';

  IF NOT FOUND OR NOT COALESCE(v_mp.eff_is_open, false) THEN
    RAISE EXCEPTION 'พาร์ทเนอร์รับซักนี้ยังไม่เปิดรับงานในขณะนี้หรือยังไม่ผ่านการยืนยัน KYC' USING ERRCODE = '23514';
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
  IF v_distance_km > 25.0 THEN
    RAISE EXCEPTION 'จุดรับผ้าอยู่ห่างจากร้านซักเกินระยะให้บริการ 25 กม. (ระยะจริง % กม.) กรุณาเลือกร้านซักใกล้บ้าน', v_distance_km
      USING ERRCODE = '22023';
  END IF;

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

  v_order_no := 'LD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 5));

  INSERT INTO public.laundry_orders (
    order_no, customer_id, merchant_id, laundromat_spot_id,
    customer_name, customer_phone, pickup_address, pickup_lat, pickup_lng,
    shop_name, shop_address, shop_lat, shop_lng,
    distance_km, estimated_weight_kg, estimated_tier_code,
    service_mode, detergent_sachet_qty, softener_sachet_qty, sachet_total,
    wash_coin_fee, dry_coin_fee, wash_duration_min, dry_duration_min,
    service_fee, overweight_kg, leg1_delivery_fee, leg2_delivery_fee,
    customer_platform_fee, merchant_platform_fee, total_amount, merchant_payout,
    paid_amount, extra_charge_amount, extra_charge_manual_fee, extra_charge_status,
    payment_status, qr_requested_at, status, leg1_status, leg2_status,
    basket_photo_url, pocket_checked_confirmed, customer_note
  ) VALUES (
    v_order_no, v_uid, p_merchant_id, v_mp.laundromat_spot_id,
    COALESCE(NULLIF(btrim(p_customer_name), ''), 'ลูกค้า DUMRI'),
    COALESCE(NULLIF(btrim(p_customer_phone), ''), v_user_phone, '-'),
    COALESCE(NULLIF(btrim(p_pickup_address), ''), 'พิกัดรับผ้าตามหมุด GPS'),
    p_pickup_lat, p_pickup_lng,
    COALESCE(v_mp.shop_name, 'ร้านซัก-อบผ้า DUMRI'),
    COALESCE(v_mp.address_text, '-'),
    v_mp.eff_lat, v_mp.eff_lng,
    v_distance_km, v_safe_weight, COALESCE(NULLIF(btrim(p_estimated_tier_code), ''), '14kg'),
    p_service_mode, COALESCE(p_detergent_qty, 0), COALESCE(p_softener_qty, 0), v_sachet_total,
    v_wash_price, v_dry_price, v_wash_min, v_dry_min,
    v_service_fee, v_overweight_kg, v_leg1_fee, v_leg2_fee,
    v_settings.platform_fee, v_settings.platform_fee, v_total, v_merchant_payout,
    0, 0, 0, 'none',
    'awaiting_qr_payment', now(), 'pending_washer', 'waiting', 'waiting',
    btrim(p_basket_photo_url), true, NULLIF(btrim(COALESCE(p_customer_note, '')), '')
  )
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    v_out.id,
    'pending_washer',
    v_uid,
    'customer',
    'ส่งคำสั่งซัก-อบผ้า (' || v_tier_label || ' ~' || v_safe_weight::text || ' กก.) ยอดชำระสุทธิ ฿' || ROUND(v_total, 2)::text || ' (เปิด QR พร้อมชำระทันที)',
    btrim(p_basket_photo_url)
  );

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    p_merchant_id,
    'order'::public.notif_type,
    '🧺 มีงานซัก-อบผ้าใหม่ #' || v_out.order_no,
    COALESCE(NULLIF(btrim(p_customer_name), ''), 'ลูกค้า') || ' เลือก ' || v_tier_label || ' (ยอดรวม ฿' || ROUND(v_total, 2)::text || ') กดรับงานเพื่อเรียกไรเดอร์ขา 1 ไปรับผ้าได้เลย',
    jsonb_build_object(
      'event', 'laundry_new_order',
      'laundry_order_id', v_out.id,
      'laundryOrderId', v_out.id,
      'order_no', v_out.order_no,
      'channel_id', 'dumri-orders-alert-v3',
      'target_app_variant', 'merchant'
    )
  );

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_create_order(bigint, text, text, text, numeric, numeric, numeric, text, text, integer, integer, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_create_order(bigint, text, text, text, numeric, numeric, numeric, text, text, integer, integer, text, boolean, text) TO authenticated, service_role;

-- Backward-compatible 4-arg v2 + 2-arg wrapper (zero function removal)
CREATE OR REPLACE FUNCTION public.fn_laundry_submit_payment_proof_v2(
  p_order_id bigint,
  p_slip_url text,
  p_slip_hash text DEFAULT NULL::text,
  p_bank_trans_ref text DEFAULT NULL::text
)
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
  v_input_hash text := NULLIF(lower(btrim(COALESCE(p_slip_hash, ''))), '');
  v_input_ref text := NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), '');
  v_standalone record;
  v_eff_hash text := NULL;
  v_eff_ref text := NULL;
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
  IF v_input_hash IS NOT NULL AND v_input_hash !~ '^[0-9a-f]{64}$' THEN
    v_input_hash := NULL;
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

  -- MODE A: Extra-Weight Difference QR Payment
  IF v_lo.payment_status = 'paid' THEN
    IF COALESCE(v_lo.extra_charge_status, 'none') = 'pending_admin' THEN
      RAISE EXCEPTION 'คุณได้ส่งสลิปส่วนต่างแล้ว ขณะนี้อยู่ระหว่างรอแอดมินตรวจสอบยอดเงิน' USING ERRCODE = '23514';
    END IF;
    IF COALESCE(v_lo.extra_charge_status, 'none') NOT IN ('awaiting_qr', 'rejected')
       OR COALESCE(v_lo.extra_charge_amount, 0) <= 0 THEN
      RETURN v_lo;
    END IF;

    SELECT s.id, s.slip_hash, s.bank_trans_ref
      INTO v_standalone
    FROM public.verified_standalone_slips s
    WHERE s.order_ref = v_lo.order_no || '-DIFF'
      AND s.service_type = 'laundry'
      AND s.customer_user_id = v_uid
      AND ROUND(s.amount, 2) >= ROUND(v_lo.extra_charge_amount, 2) - 0.01
    ORDER BY s.id DESC
    LIMIT 1;

    v_bank_verified := FOUND;
    v_eff_hash := COALESCE(NULLIF(lower(btrim(COALESCE(v_standalone.slip_hash, ''))), ''), v_input_hash);
    v_eff_ref := COALESCE(NULLIF(btrim(COALESCE(v_standalone.bank_trans_ref, '')), ''), v_input_ref);

    IF NOT v_bank_verified AND v_eff_hash IS NULL THEN
      RAISE EXCEPTION 'ไม่สามารถคำนวณรหัสตรวจสอบภาพสลิป (SHA-256) ได้ กรุณาเลือกรูปสลิปใหม่อีกครั้ง' USING ERRCODE = '22023';
    END IF;

    PERFORM public.fn_assert_slip_not_replayed(
      v_eff_hash,
      v_eff_ref,
      CASE WHEN v_bank_verified THEN 'verified_standalone_slips' ELSE 'laundry_orders_diff' END,
      CASE WHEN v_bank_verified THEN v_standalone.id ELSE p_order_id END
    );

    IF v_bank_verified THEN
      UPDATE public.laundry_orders
      SET extra_charge_status = 'paid',
          extra_charge_slip_url = v_rel_slip,
          extra_charge_slip_hash = v_eff_hash,
          extra_charge_bank_trans_ref = v_eff_ref,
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
        extra_charge_slip_hash = v_eff_hash,
        extra_charge_bank_trans_ref = v_eff_ref,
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

  -- MODE B: Initial PromptPay QR Payment
  IF v_lo.slip_verify_status = 'pending_admin' THEN
    RAISE EXCEPTION 'คุณได้ส่งสลิปแล้ว ขณะนี้อยู่ระหว่างรอแอดมินตรวจสอบยอดเงิน' USING ERRCODE = '23514';
  END IF;

  IF v_lo.payment_status NOT IN ('awaiting_qr_payment', 'awaiting_inspection') THEN
    RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์นี้ไม่รองรับการส่งสลิปใหม่' USING ERRCODE = '23514';
  END IF;

  v_was_leg1_settled := COALESCE(v_lo.leg1_payout_settled, false);
  v_at_washer := (v_lo.status = 'received_inspecting_payment' OR v_lo.leg1_status = 'delivered');

  SELECT s.id, s.slip_hash, s.bank_trans_ref
    INTO v_standalone
  FROM public.verified_standalone_slips s
  WHERE s.order_ref = v_lo.order_no
    AND s.service_type = 'laundry'
    AND s.customer_user_id = v_uid
    AND ROUND(s.amount, 2) >= ROUND(v_lo.total_amount, 2) - 0.01
  ORDER BY s.id DESC
  LIMIT 1;

  v_bank_verified := FOUND;
  v_eff_hash := COALESCE(NULLIF(lower(btrim(COALESCE(v_standalone.slip_hash, ''))), ''), v_input_hash);
  v_eff_ref := COALESCE(NULLIF(btrim(COALESCE(v_standalone.bank_trans_ref, '')), ''), v_input_ref);

  IF NOT v_bank_verified AND v_eff_hash IS NULL THEN
    RAISE EXCEPTION 'ไม่สามารถคำนวณรหัสตรวจสอบภาพสลิป (SHA-256) ได้ กรุณาเลือกรูปสลิปใหม่อีกครั้ง' USING ERRCODE = '22023';
  END IF;

  PERFORM public.fn_assert_slip_not_replayed(
    v_eff_hash,
    v_eff_ref,
    CASE WHEN v_bank_verified THEN 'verified_standalone_slips' ELSE 'laundry_orders_init' END,
    CASE WHEN v_bank_verified THEN v_standalone.id ELSE p_order_id END
  );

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
        payment_slip_hash = v_eff_hash,
        payment_bank_trans_ref = v_eff_ref,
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
      payment_slip_hash = v_eff_hash,
      payment_bank_trans_ref = v_eff_ref,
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

REVOKE ALL ON FUNCTION public.fn_laundry_submit_payment_proof_v2(bigint, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_submit_payment_proof_v2(bigint, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_laundry_submit_payment_proof(
  p_order_id bigint,
  p_slip_url text
)
RETURNS laundry_orders
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT * FROM public.fn_laundry_submit_payment_proof_v2(p_order_id, p_slip_url, NULL::text, NULL::text);
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_submit_payment_proof(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_submit_payment_proof(bigint, text) TO authenticated, service_role;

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
  v_eff_hash text := NULL;
  v_eff_ref text := NULL;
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
      IF NULLIF(btrim(COALESCE(v_lo.extra_charge_slip_url, '')), '') IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.laundry_orders lo2
        WHERE (lo2.id <> p_order_id AND lo2.extra_charge_slip_url = v_lo.extra_charge_slip_url AND lo2.extra_charge_status = 'paid')
           OR (lo2.payment_slip_url = v_lo.extra_charge_slip_url AND lo2.payment_status = 'paid')
      ) THEN
        RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปส่วนต่างซ้ำกับรายการที่ชำระแล้ว' USING ERRCODE = '23505';
      END IF;

      SELECT s.id, s.slip_hash, s.bank_trans_ref
        INTO v_standalone
      FROM public.verified_standalone_slips s
      WHERE s.order_ref = v_lo.order_no || '-DIFF'
        AND s.service_type = 'laundry'
      ORDER BY s.id DESC
      LIMIT 1;

      IF FOUND THEN
        v_eff_hash := COALESCE(NULLIF(lower(btrim(COALESCE(v_standalone.slip_hash, ''))), ''), v_lo.extra_charge_slip_hash);
        v_eff_ref := COALESCE(NULLIF(btrim(COALESCE(v_standalone.bank_trans_ref, '')), ''), v_lo.extra_charge_bank_trans_ref);
        PERFORM public.fn_assert_slip_not_replayed(
          v_eff_hash,
          v_eff_ref,
          'verified_standalone_slips',
          v_standalone.id
        );
      ELSE
        v_eff_hash := v_lo.extra_charge_slip_hash;
        v_eff_ref := v_lo.extra_charge_bank_trans_ref;
        PERFORM public.fn_assert_slip_not_replayed(
          v_eff_hash,
          v_eff_ref,
          'laundry_orders_diff',
          p_order_id
        );
      END IF;

      UPDATE public.laundry_orders
      SET extra_charge_status = 'paid',
          extra_charge_slip_hash = COALESCE(v_eff_hash, extra_charge_slip_hash),
          extra_charge_bank_trans_ref = COALESCE(v_eff_ref, extra_charge_bank_trans_ref),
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
        extra_charge_slip_hash = NULL,
        extra_charge_bank_trans_ref = NULL,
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
      WHERE (lo2.id <> p_order_id AND lo2.payment_slip_url = v_lo.payment_slip_url AND lo2.payment_status = 'paid')
         OR (lo2.extra_charge_slip_url = v_lo.payment_slip_url AND lo2.extra_charge_status = 'paid')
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
      v_eff_hash := COALESCE(NULLIF(lower(btrim(COALESCE(v_standalone.slip_hash, ''))), ''), v_lo.payment_slip_hash);
      v_eff_ref := COALESCE(NULLIF(btrim(COALESCE(v_standalone.bank_trans_ref, '')), ''), v_lo.payment_bank_trans_ref);
      PERFORM public.fn_assert_slip_not_replayed(
        v_eff_hash,
        v_eff_ref,
        'verified_standalone_slips',
        v_standalone.id
      );
    ELSE
      v_eff_hash := v_lo.payment_slip_hash;
      v_eff_ref := v_lo.payment_bank_trans_ref;
      PERFORM public.fn_assert_slip_not_replayed(
        v_eff_hash,
        v_eff_ref,
        'laundry_orders_init',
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
        payment_slip_hash = COALESCE(v_eff_hash, payment_slip_hash),
        payment_bank_trans_ref = COALESCE(v_eff_ref, payment_bank_trans_ref),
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
      payment_slip_hash = NULL,
      payment_bank_trans_ref = NULL,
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
  IF p_actual_weight_kg IS NULL OR p_actual_weight_kg = 'NaN'::numeric OR p_actual_weight_kg <= 0 OR p_actual_weight_kg > 100 THEN
    RAISE EXCEPTION 'น้ำหนักผ้าจริงต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;
  IF p_extra_manual_fee = 'NaN'::numeric OR COALESCE(p_extra_manual_fee, 0) < 0 OR COALESCE(p_extra_manual_fee, 0) > 3000 THEN
    RAISE EXCEPTION 'ค่าซัก/อบส่วนเพิ่มต้องอยู่ระหว่าง 0 ถึง 3,000 บาท' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.merchant_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้าสำหรับพาร์ทเนอร์นี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.status NOT IN ('pickup_in_progress', 'received_inspecting_payment', 'waiting_machine', 'washing', 'drying') THEN
    RAISE EXCEPTION 'สามารถแจ้งปรับขนาดถังหรือน้ำหนักผ้าเพิ่มได้เฉพาะก่อนแพ็กผ้าเตรียมส่งคืนเท่านั้น' USING ERRCODE = '23514';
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
      '⚖️ แจ้งปรับน้ำหนัก/ขนาดถังซัก #' || v_lo.order_no,
      'น้ำหนักผ้าจริง ' || v_safe_weight::text || ' กก. (' || v_tier_label || ') • ยอดชำระ QR ใหม่ ฿' || ROUND(v_new_total, 2)::text || ' กรุณาสแกนชำระในแอป',
      jsonb_build_object('event', 'laundry_price_updated', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'customer')
    );

    RETURN v_out;
  END IF;

  v_already_paid := GREATEST(0, COALESCE(NULLIF(v_lo.paid_amount, 0), v_lo.total_amount));
  v_diff := ROUND(GREATEST(0, v_new_total - v_already_paid), 2);

  IF v_diff <= 0 THEN
    UPDATE public.laundry_orders
    SET actual_weight_kg = v_safe_weight,
        actual_tier_code = p_actual_tier_code,
        wash_duration_min = v_wash_min,
        dry_duration_min = v_dry_min,
        extra_charge_note = v_clean_note,
        updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_out;

    RETURN v_out;
  END IF;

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
      paid_amount = v_already_paid,
      extra_charge_amount = v_diff,
      extra_charge_status = 'awaiting_qr',
      extra_charge_note = v_clean_note,
      extra_charge_reject_reason = NULL,
      extra_charge_requested_at = now(),
      total_amount = v_new_total,
      merchant_payout = v_new_merchant_payout,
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
    'แจ้งยอดส่วนต่างน้ำหนักผ้าเพิ่ม (' || v_safe_weight::text || ' กก. · ' || v_tier_label || ') ส่วนต่าง +฿' || ROUND(v_diff, 2)::text || ' (คนซักเริ่มซักได้เลย ชำระส่วนต่างก่อนไรเดอร์ขา 2 ส่งมอบผ้าคืน)' || COALESCE(' • ' || v_clean_note, '')
  );

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_lo.customer_id,
    'payment'::public.notif_type,
    '⚖️ แจ้งยอดส่วนต่างน้ำหนักผ้าเพิ่ม #' || v_lo.order_no,
    'น้ำหนักจริง ' || v_safe_weight::text || ' กก. (' || v_tier_label || ') มียอดส่วนต่าง +฿' || ROUND(v_diff, 2)::text || ' • พาร์ทเนอร์เริ่มซักผ้าให้ทันที กรุณาสแกนชำระส่วนต่างในแอปก่อนรับผ้าคืน',
    jsonb_build_object('event', 'laundry_extra_charge_requested', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'extra_amount', v_diff, 'target_app_variant', 'customer')
  );

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_cancel_order(
  p_order_id bigint,
  p_reason text DEFAULT NULL::text
)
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

  -- Strict Admin RBAC: read-only investors & unprivileged staff cannot cancel laundry orders!
  IF public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('orders.cancel') THEN
    v_actor_type := 'admin';
  ELSIF v_role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'บัญชีผู้ดูแลหรือผู้ลงทุนของคุณไม่มีสิทธิ์ยกเลิกคำสั่งซัก-อบผ้า (ต้องได้รับสิทธิ์ orders.cancel)'
      USING ERRCODE = '42501';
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
    WHEN v_lo.payment_status = 'paid' THEN
      GREATEST(0, COALESCE(NULLIF(v_lo.paid_amount, 0), v_lo.total_amount))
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
    v_clean_reason || CASE WHEN v_paid_amt > 0 THEN ' (มียอดชำระล่วงหน้า ฿' || ROUND(v_paid_amt, 2)::text || ' สร้างคำขอคืนเงินเข้าคิวแอดมินแล้ว)' ELSE '' END
  );

  IF v_paid_amt > 0 THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.laundry_refund_requests lrr
      WHERE lrr.laundry_order_id = p_order_id
        AND lrr.status IN ('requested', 'refunded')
    ) THEN
      INSERT INTO public.laundry_refund_requests (
        laundry_order_id, customer_id, amount, reason, status, requested_at
      ) VALUES (
        p_order_id,
        v_lo.customer_id,
        ROUND(v_paid_amt, 2),
        'คืนเงินออเดอร์ซัก-อบผ้า #' || v_lo.order_no || ' (' || v_clean_reason || ')',
        'requested',
        now()
      );
    END IF;

    PERFORM public.fn_notify_active_admins(
      'refunds.resolve',
      'payment'::public.notif_type,
      '💸 คิวคืนเงินซัก-อบผ้า #' || v_lo.order_no || ' (฿' || ROUND(v_paid_amt, 2)::text || ')',
      'ออเดอร์ #' || v_lo.order_no || ' ชำระ QR แล้ว ฿' || ROUND(v_paid_amt, 2)::text || ' ถูกยกเลิก (' || v_clean_reason || ') กรุณาโอนคืนในแท็บคืนเงินลูกค้า',
      NULL,
      jsonb_build_object(
        'event', 'admin_refund_requested',
        'laundry_order_id', p_order_id,
        'order_no', v_lo.order_no,
        'amount', v_paid_amt,
        'action_url', '/(admin)/ledger?tab=refunds'
      )
    );
  END IF;

  IF v_actor_type <> 'customer' AND v_lo.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.customer_id,
      'order'::public.notif_type,
      '❌ ยกเลิกออเดอร์ซัก-อบผ้า #' || v_lo.order_no,
      v_clean_reason || CASE WHEN v_paid_amt > 0 THEN ' • ระบบสร้างคิวโอนคืนเงิน ฿' || ROUND(v_paid_amt, 2)::text || ' ให้แอดมินดำเนินการแล้ว' ELSE '' END,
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


-- 6. SOS Responder RBAC & Terminal State Lock (H-1 / 5.3)
CREATE OR REPLACE FUNCTION public.fn_sos_responder_action(p_incident_id bigint, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_sos RECORD;
  v_is_volunteer boolean := FALSE;
  v_is_sos_admin boolean := FALSE;
  v_resp_sec integer;
  v_resp_name text;
  v_title text;
  v_body text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.community_providers cp
    WHERE cp.user_id = v_uid
      AND cp.verification_status = 'approved'
      AND cp.provider_kind IN ('rescue_volunteer', 'both')
  ) INTO v_is_volunteer;

  -- Strictly exclude read-only/delegated investor accounts from operational SOS responder actions
  v_is_sos_admin := public.fn_is_admin() OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('complaints.manage'));
  IF NOT v_is_volunteer AND NOT v_is_sos_admin THEN
    RAISE EXCEPTION 'เฉพาะอาสาสมัครกู้ชีพที่ผ่านการอนุมัติหรือแอดมินฝ่ายร้องเรียนเท่านั้นที่ตอบรับเคส SOS ได้' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;
  IF v_sos.status IN ('resolved', 'cancelled', 'false_alarm') THEN
    RAISE EXCEPTION 'เคส SOS นี้ปิดไปแล้ว (สถานะ: %)', v_sos.status USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'เจ้าหน้าที่กู้ชีพ') INTO v_resp_name FROM public.users WHERE id = v_uid;

  IF p_action = 'accept' THEN
    IF v_sos.status <> 'open' THEN RAISE EXCEPTION 'เคสนี้ถูกรับงานหรือปิดไปแล้ว'; END IF;
    UPDATE public.sos_incidents SET status = 'accepted', responder_user_id = v_uid, accepted_at = NOW() WHERE id = v_sos.id;
    v_title := '🚑 รับเคส SOS แล้ว (' || v_sos.incident_code || ')';
    v_body := v_resp_name || ' รับเรื่องและกำลังเดินทางเข้าช่วยเหลือคุณแล้ว';
  ELSIF p_action = 'arrive' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    v_resp_sec := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int);
    UPDATE public.sos_incidents SET status = 'arrived', arrived_at = NOW(), response_seconds = v_resp_sec WHERE id = v_sos.id;
    v_title := '📍 ผู้ช่วยเหลือถึงจุดเกิดเหตุแล้ว (' || v_sos.incident_code || ')';
    v_body := v_resp_name || ' เดินทางถึงจุดเกิดเหตุแล้ว';
  ELSIF p_action = 'resolve' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents SET status = 'resolved', resolved_at = NOW(), response_seconds = COALESCE(response_seconds, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int)) WHERE id = v_sos.id;
    v_title := '✅ ปิดเคส SOS เรียบร้อย (' || v_sos.incident_code || ')';
    v_body := 'ดำเนินการช่วยเหลือเสร็จสิ้นแล้ว';
  ELSIF p_action = 'false_alarm' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents SET status = 'false_alarm', resolved_at = NOW(), legal_hold = TRUE WHERE id = v_sos.id;
    v_title := '⚠️ เคส SOS ถูกบันทึกเป็นเหตุไม่พบเหตุ/แจ้งเท็จ (' || v_sos.incident_code || ')';
    v_body := 'เจ้าหน้าที่ตรวจสอบแล้วไม่พบเหตุการณ์ตามที่แจ้ง';
  ELSE
    RAISE EXCEPTION 'คำสั่งไม่ถูกต้อง';
  END IF;

  IF v_sos.reporter_user_id IS NOT NULL AND v_sos.reporter_user_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_sos.reporter_user_id,
      'system'::public.notif_type,
      v_title,
      v_body,
      jsonb_build_object('event', 'sos_status_update', 'incident_id', v_sos.id, 'incident_code', v_sos.incident_code, 'action', p_action, 'target_app_variant', 'customer')
    );
  END IF;
  RETURN jsonb_build_object('ok', TRUE, 'action', p_action);
END;
$function$;


-- 7. Multi-Shop Bundle All-Shops-Accepted Gate + Self-Dealing Block + Final-Unit Stock Fix (H-2 & M-2)
CREATE OR REPLACE FUNCTION public.fn_place_food_order_v2(
  p_merchant_id bigint,
  p_address_id bigint,
  p_items jsonb,
  p_payment_method payment_method,
  p_note text DEFAULT NULL::text,
  p_delivery_mode text DEFAULT 'delivery'::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text,
  p_scheduled_for timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_role public.user_role;
  v_user_phone TEXT;
  v_is_blacklisted BOOLEAN := false;
  v_norm_user_phone TEXT;
  v_norm_addr_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_is_scheduled BOOLEAN := (p_scheduled_for IS NOT NULL);
  v_merchant_alert_at TIMESTAMPTZ := NULL;
  v_rider_dispatch_at TIMESTAMPTZ := NULL;
  v_sched_bkk TIMESTAMP;
  v_sched_min INT;
  v_open_min INT;
  v_close_min INT;
  v_drop_lat NUMERIC;
  v_drop_lng NUMERIC;
  v_drop_addr TEXT;
  v_drop_detail TEXT;
  v_contact_phone TEXT;
  v_dist NUMERIC := 0;
  v_fee INTEGER := 0;
  v_sub NUMERIC;
  v_promo record;
  v_promo_id BIGINT := NULL;
  v_promo_discount NUMERIC := 0;
  v_promo_title TEXT := NULL;
  v_promo_gift TEXT := NULL;
  v_net_sub NUMERIC;
  v_final_note TEXT;
  v_pre_vat NUMERIC;
  v_vat_amt NUMERIC := 0;
  v_food_total NUMERIC;
  v_pf INTEGER;
  v_merch_pf NUMERIC := 2.00;
  v_fin_cfg JSONB := '{}'::jsonb;
  v_gp NUMERIC;
  v_gp_amt NUMERIC;
  v_merch_payout NUMERIC;
  v_ver INTEGER;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_oi_id BIGINT;
  it JSONB;
  v_price NUMERIC;
  v_name VARCHAR;
  v_qty INTEGER;
  v_extra NUMERIC;
  v_stock_payload JSONB;
  v_stock_res JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;
  SELECT u.role, u.phone INTO v_user_role, v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซื้อได้' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF v_is_pickup AND p_payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์รับเองที่ร้านต้องชำระผ่านพร้อมเพย์ QR ล่วงหน้าเท่านั้น';
  END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;

  IF v_is_scheduled THEN
    IF p_scheduled_for < now() + INTERVAL '55 minutes' THEN
      RAISE EXCEPTION 'กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย 60 นาทีจากเวลาปัจจุบัน' USING ERRCODE = '22023';
    END IF;
    IF p_scheduled_for > now() + INTERVAL '72 hours' THEN
      RAISE EXCEPTION 'สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน 72 ชั่วโมง' USING ERRCODE = '22023';
    END IF;
    v_rider_dispatch_at := CASE WHEN v_is_pickup THEN NULL ELSE p_scheduled_for - INTERVAL '40 minutes' END;
    v_merchant_alert_at := p_scheduled_for - INTERVAL '55 minutes';

    IF m.open_time IS NOT NULL AND m.close_time IS NOT NULL AND m.open_time ~ '^[0-9]{1,2}:[0-9]{2}' AND m.close_time ~ '^[0-9]{1,2}:[0-9]{2}' THEN
      v_sched_bkk := p_scheduled_for AT TIME ZONE 'Asia/Bangkok';
      v_sched_min := EXTRACT(HOUR FROM v_sched_bkk)::int * 60 + EXTRACT(MINUTE FROM v_sched_bkk)::int;
      v_open_min := split_part(m.open_time, ':', 1)::int * 60 + split_part(m.open_time, ':', 2)::int;
      v_close_min := split_part(m.close_time, ':', 1)::int * 60 + split_part(m.close_time, ':', 2)::int;
      IF v_close_min > v_open_min AND v_sched_min < (v_open_min + 55) THEN
        RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key)
     AND NOT v_is_scheduled THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้';
  END IF;

  IF v_is_pickup THEN
    v_drop_lat := m.lat;
    v_drop_lng := m.lng;
    v_drop_addr := 'รับอาหารเองที่ร้าน: ' || COALESCE(m.shop_name, '');
    v_drop_detail := NULL;
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  ELSIF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat;
      v_drop_lng := a.lng;
      v_drop_addr := a.address_text;
      v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;

  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  IF v_drop_lat = 'NaN'::numeric OR v_drop_lng = 'NaN'::numeric
     OR v_drop_lat < -90 OR v_drop_lat > 90 OR v_drop_lng < -180 OR v_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);
  SELECT * INTO v_ban FROM public.banned_phones bp
   WHERE bp.is_banned = true
     AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
       OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);
  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN
      RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist USING ERRCODE = '22023';
    END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  -- Calculate subtotal BEFORE deducting stock so purchasing the final remaining unit (stock 1 -> 0) succeeds!
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'menu_item_id', (elem->>'item_id')::bigint,
    'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
  )), '[]'::jsonb) INTO v_stock_payload
  FROM jsonb_array_elements(p_items) AS elem
  WHERE (elem->>'item_id') ~ '^[0-9]+$'
    AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = p_merchant_id);

  v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
  IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
    RAISE EXCEPTION '%', COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ') USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(p_merchant_id, p_items, v_sub) LIMIT 1;
  IF FOUND THEN
    v_promo_id := v_promo.promotion_id;
    v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
    v_promo_title := v_promo.promo_title;
    v_promo_gift := v_promo.free_item_name;
  END IF;
  v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);
  v_pf := public.fn_platform_fee(v_net_sub);

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
      INTO v_fin_cfg
    FROM public.app_settings
    WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_fin_cfg := '{}'::jsonb;
  END;

  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN
    v_merch_pf := 0;
  ELSE
    v_merch_pf := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00));
  END IF;

  IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
    IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
      v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2);
      v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2);
      v_food_total := v_net_sub;
    ELSE
      v_pre_vat := v_net_sub;
      v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2);
      v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
    END IF;
  ELSE
    v_pre_vat := v_net_sub;
    v_vat_amt := 0;
    v_food_total := v_net_sub;
  END IF;

  v_total := ROUND(v_food_total + v_fee + v_pf, 2);
  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf, 2));
  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  v_final_note := NULLIF(trim(COALESCE(p_note, '')), '');
  IF v_promo_gift IS NOT NULL THEN
    v_final_note := CASE
      WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
      ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
    END;
  END IF;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, delivery_mode, status,
    pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee, total_amount,
    gp_percent, gp_amount, merchant_payout, rider_payout, payment_method, payment_status, note,
    vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
    merchant_tax_id, merchant_tax_name, merchant_tax_branch,
    is_scheduled, scheduled_for, merchant_alert_at, rider_dispatch_at,
    merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_net_sub, v_pf, v_merch_pf, v_total,
    v_gp, v_gp_amt, v_merch_payout, v_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
    v_is_scheduled, p_scheduled_for, v_merchant_alert_at, v_rider_dispatch_at,
    v_promo_id, v_promo_discount, v_promo_title, v_promo_gift
  ) RETURNING id INTO v_order_id;

  IF v_promo_id IS NOT NULL THEN
    PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
    UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id;
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::BIGINT AND mi.merchant_id = p_merchant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;
    v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::INTEGER, 1)));
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

    INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES (v_order_id, (it->>'item_id')::BIGINT, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;

  IF v_status = 'placed'::public.order_status THEN
    IF v_is_scheduled THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        '📅 มีออเดอร์สั่งล่วงหน้าใหม่',
        'นัดรับ ' || to_char(p_scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') || ' น. (ระบบจะแจ้งเตือนให้เริ่มทำเวลา ' || to_char(v_merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.) • ฿' || round(v_food_total)::TEXT,
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_scheduled_booked',
          'order_id', v_order_id,
          'is_scheduled', true,
          'scheduled_for', p_scheduled_for,
          'merchant_alert_at', v_merchant_alert_at,
          'total_amount', v_total,
          'subtotal', v_net_sub,
          'target_app_variant', 'merchant'
        )
      );
    ELSE
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_cash',
          'order_id', v_order_id,
          'total_amount', v_total,
          'subtotal', v_net_sub,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;
  END IF;

  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_place_multi_shop_food_order(
  p_shops jsonb,
  p_address_id bigint,
  p_payment_method payment_method,
  p_note text DEFAULT NULL::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  v_user_role public.user_role;
  v_user_phone text;
  v_is_blacklisted boolean := false;
  v_norm_user_phone text;
  v_norm_addr_phone text;
  v_ban public.banned_phones%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_drop_lat numeric;
  v_drop_lng numeric;
  v_drop_addr text;
  v_drop_detail text;
  v_contact_phone text;
  v_shop_cnt integer;
  v_bundle_group_id text;
  v_ver integer;
  v_fin_cfg jsonb := '{}'::jsonb;
  v_merch_pf_cfg numeric := 2.00;
  v_status public.order_status;

  v_visited bigint[] := '{}'::bigint[];
  v_ordered_mids bigint[] := '{}'::bigint[];
  v_cur_lat numeric := NULL;
  v_cur_lng numeric := NULL;
  v_best_mid bigint;
  v_cand record;

  v_first_lat numeric;
  v_first_lng numeric;
  v_last_lat numeric;
  v_last_lng numeric;
  v_base_dist numeric;
  v_base_fee integer;

  v_idx integer;
  v_mid bigint;
  v_shop_elem jsonb;
  v_items jsonb;
  v_shop_note text;
  m public.merchant_profiles%ROWTYPE;
  v_dist_to_cust numeric;
  v_hop_dist numeric;
  v_hop_fee integer;
  v_pf integer;
  v_sub numeric;
  v_promo record;
  v_promo_id bigint;
  v_promo_discount numeric;
  v_promo_title text;
  v_promo_gift text;
  v_net_sub numeric;
  v_pre_vat numeric;
  v_vat_amt numeric;
  v_food_total numeric;
  v_gp numeric;
  v_gp_amt numeric;
  v_merch_payout numeric;
  v_sub_total_amt numeric;
  v_final_note text;
  v_stock_payload jsonb;
  v_stock_res jsonb;

  v_grand_total numeric := 0;
  v_total_delivery_fee integer := 0;
  v_total_food_amount numeric := 0;
  v_order_id bigint;
  v_primary_order_id bigint := NULL;
  v_order_ids bigint[] := '{}'::bigint[];
  v_stops_out jsonb := '[]'::jsonb;
  v_oi_id bigint;
  it jsonb;
  v_name varchar;
  v_price numeric;
  v_qty integer;
  v_extra numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.role, u.phone INTO v_user_role, v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซื้อได้' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  IF p_shops IS NULL OR jsonb_typeof(p_shops) <> 'array' THEN
    RAISE EXCEPTION 'รูปแบบรายการร้านค้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  v_shop_cnt := jsonb_array_length(p_shops);
  IF v_shop_cnt < 1 OR v_shop_cnt > 5 THEN
    RAISE EXCEPTION 'สามารถเลือกซื้ออาหาร/สินค้าได้ตั้งแต่ 1 ถึงสูงสุด 5 ร้านค้าต่อครั้งเท่านั้น' USING ERRCODE = '22023';
  END IF;

  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกพร้อมเพย์ QR หรือเงินสด';
  END IF;

  IF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat;
      v_drop_lng := a.lng;
      v_drop_addr := a.address_text;
      v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;

  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  IF v_drop_lat = 'NaN'::numeric OR v_drop_lng = 'NaN'::numeric
     OR v_drop_lat < -90 OR v_drop_lat > 90 OR v_drop_lng < -180 OR v_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);
  SELECT * INTO v_ban FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  IF (
    SELECT COUNT(DISTINCT (elem->>'merchant_id')::bigint)
    FROM jsonb_array_elements(p_shops) elem
    WHERE (elem->>'merchant_id') ~ '^[0-9]+$'
  ) <> v_shop_cnt THEN
    RAISE EXCEPTION 'พบร้านค้าซ้ำกันหรือรหัสร้านค้าไม่ถูกต้องในชุดคำสั่งซื้อ' USING ERRCODE = '22023';
  END IF;

  FOR v_cand IN
    SELECT
      (elem->>'merchant_id')::bigint AS mid,
      elem->'items' AS items,
      ord::int AS orig_idx
    FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
  LOOP
    IF v_cand.mid = v_cust THEN
      RAISE EXCEPTION 'ไม่สามารถสั่งซื้อสินค้าจากร้านค้าของตนเองได้' USING ERRCODE = '42501';
    END IF;
    IF v_cand.items IS NULL OR jsonb_typeof(v_cand.items) <> 'array' OR jsonb_array_length(v_cand.items) = 0 THEN
      RAISE EXCEPTION 'มีร้านค้าที่ยังไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_cand.mid;
    IF NOT FOUND OR NOT m.is_verified THEN
      RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน (ID %)', v_cand.mid USING ERRCODE = '22023';
    END IF;
    IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key) THEN
      RAISE EXCEPTION 'ร้าน "%" ปิดทำการชั่วคราวแล้ว กรุณานำออกจากตะกร้าพ่วงหรือเลือกร้านที่เปิดอยู่', COALESCE(m.shop_name, '#' || m.user_id::text)
        USING ERRCODE = '22023';
    END IF;
    IF m.lat IS NULL OR m.lng IS NULL THEN
      RAISE EXCEPTION 'ร้าน "%" ยังไม่ได้ปักหมุดพิกัดร้านค้า ไม่สามารถคำนวณระยะทางพ่วงได้', COALESCE(m.shop_name, '#' || m.user_id::text)
        USING ERRCODE = '22023';
    END IF;
    v_dist_to_cust := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist_to_cust > 25.0 THEN
      RAISE EXCEPTION 'ร้าน "%" อยู่นอกพื้นที่จัดส่ง 25 กม. (ห่าง % กม.)', COALESCE(m.shop_name, '#' || m.user_id::text), v_dist_to_cust
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT mp.user_id, mp.lat, mp.lng
    INTO v_best_mid, v_cur_lat, v_cur_lng
  FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
  JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
  ORDER BY public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC, ord ASC
  LIMIT 1;

  v_ordered_mids := array_append(v_ordered_mids, v_best_mid);
  v_visited := array_append(v_visited, v_best_mid);
  v_first_lat := v_cur_lat;
  v_first_lng := v_cur_lng;
  v_last_lat := v_cur_lat;
  v_last_lng := v_cur_lng;

  WHILE cardinality(v_ordered_mids) < v_shop_cnt LOOP
    FOR v_cand IN
      SELECT
        mp.user_id AS mid,
        mp.lat,
        mp.lng
      FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
      JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
      WHERE NOT (mp.user_id = ANY(v_visited))
      ORDER BY
        public.fn_distance_km(v_cur_lat, v_cur_lng, mp.lat, mp.lng) ASC,
        public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC,
        ord ASC
      LIMIT 1
    LOOP
      v_best_mid := v_cand.mid;
      v_cur_lat := v_cand.lat;
      v_cur_lng := v_cand.lng;
      v_last_lat := v_cand.lat;
      v_last_lng := v_cand.lng;
    END LOOP;

    v_ordered_mids := array_append(v_ordered_mids, v_best_mid);
    v_visited := array_append(v_visited, v_best_mid);
  END LOOP;

  v_ver := COALESCE((SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'), 1);
  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
      INTO v_fin_cfg
    FROM public.app_settings
    WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_fin_cfg := '{}'::jsonb;
  END;

  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN
    v_merch_pf_cfg := 0;
  ELSE
    v_merch_pf_cfg := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00));
  END IF;

  v_base_dist := GREATEST(
    public.fn_distance_km(v_first_lat, v_first_lng, v_drop_lat, v_drop_lng),
    public.fn_distance_km(v_last_lat, v_last_lng, v_drop_lat, v_drop_lng)
  );
  v_base_fee := public.fn_delivery_fee(v_base_dist, v_ver);

  v_bundle_group_id := CASE
    WHEN v_shop_cnt >= 2 THEN
      'DB' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || lpad(nextval('public.seq_bundle_group_no')::text, 6, '0')
    ELSE NULL
  END;

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  v_cur_lat := NULL;
  v_cur_lng := NULL;

  FOR v_idx IN 1..v_shop_cnt LOOP
    v_mid := v_ordered_mids[v_idx];

    SELECT elem INTO v_shop_elem
    FROM jsonb_array_elements(p_shops) elem
    WHERE (elem->>'merchant_id')::bigint = v_mid
    LIMIT 1;

    v_items := v_shop_elem->'items';
    v_shop_note := NULLIF(btrim(COALESCE(v_shop_elem->>'note', p_note, '')), '');

    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_mid;

    IF v_idx = 1 THEN
      v_hop_dist := 0;
      v_hop_fee := v_base_fee;
      v_pf := 2;
    ELSE
      v_hop_dist := public.fn_distance_km(v_cur_lat, v_cur_lng, m.lat, m.lng);
      IF v_hop_dist > 5.0 THEN
        RAISE EXCEPTION 'ร้าน "%" อยู่ห่างจากร้านก่อนหน้าเกินรัศมีสั่งพ่วง 5 กม. (ระยะจริง % กม.) กรุณาเลือกร้านในรัศมีไม่เกิน 5 กม.',
          COALESCE(m.shop_name, '#' || m.user_id::text), v_hop_dist
          USING ERRCODE = '22023';
      END IF;
      v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist);
      v_pf := 0;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(v_mid::text));

    -- Calculate subtotal BEFORE deducting stock so buying the final remaining unit (stock 1 -> 0) works cleanly!
    v_sub := public.fn_calc_subtotal(v_mid, v_items);

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'menu_item_id', (elem->>'item_id')::bigint,
      'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
    )), '[]'::jsonb)
      INTO v_stock_payload
    FROM jsonb_array_elements(v_items) AS elem
    WHERE (elem->>'item_id') ~ '^[0-9]+$'
      AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = v_mid);

    v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
    IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
      RAISE EXCEPTION 'ร้าน "%": %', COALESCE(m.shop_name, '#' || v_mid::text), COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ')
        USING ERRCODE = '22023';
    END IF;

    v_promo_id := NULL;
    v_promo_discount := 0;
    v_promo_title := NULL;
    v_promo_gift := NULL;

    SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(v_mid, v_items, v_sub) LIMIT 1;
    IF FOUND THEN
      v_promo_id := v_promo.promotion_id;
      v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
      v_promo_title := v_promo.promo_title;
      v_promo_gift := v_promo.free_item_name;
    END IF;

    v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);

    IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
      IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
        v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2);
        v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2);
        v_food_total := v_net_sub;
      ELSE
        v_pre_vat := v_net_sub;
        v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2);
        v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
      END IF;
    ELSE
      v_pre_vat := v_net_sub;
      v_vat_amt := 0;
      v_food_total := v_net_sub;
    END IF;

    IF v_idx = 1 AND v_shop_cnt = 1 THEN
      v_pf := public.fn_platform_fee(v_net_sub);
    END IF;

    v_sub_total_amt := ROUND(v_food_total + v_hop_fee + v_pf, 2);
    v_grand_total := ROUND(v_grand_total + v_sub_total_amt, 2);
    v_total_delivery_fee := v_total_delivery_fee + v_hop_fee;
    v_total_food_amount := ROUND(v_total_food_amount + v_food_total, 2);

    v_gp := public.fn_get_merchant_monthly_gp_rate(v_mid, now());
    v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
    v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf_cfg, 2));

    v_final_note := v_shop_note;
    IF v_promo_gift IS NOT NULL THEN
      v_final_note := CASE
        WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
        ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
      END;
    END IF;

    INSERT INTO public.orders (
      customer_id, merchant_id, service_type, delivery_mode, status,
      pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
      distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee, total_amount,
      gp_percent, gp_amount, merchant_payout, rider_payout, payment_method, payment_status, note,
      vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
      merchant_tax_id, merchant_tax_name, merchant_tax_branch,
      merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name,
      bundle_group_id, bundle_sequence, bundle_shop_count, bundle_hop_distance_km, bundle_hop_fee
    ) VALUES (
      v_cust, v_mid, 'food', 'delivery', v_status,
      m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
      CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END,
      v_ver, v_hop_fee, v_net_sub, v_pf, v_merch_pf_cfg, v_sub_total_amt,
      v_gp, v_gp_amt, v_merch_payout, v_hop_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
      COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
      v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
      v_promo_id, v_promo_discount, v_promo_title, v_promo_gift,
      v_bundle_group_id,
      CASE WHEN v_shop_cnt >= 2 THEN v_idx ELSE NULL END,
      v_shop_cnt,
      CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_dist END,
      CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_fee END
    ) RETURNING id INTO v_order_id;

    IF v_idx = 1 THEN
      v_primary_order_id := v_order_id;
    END IF;
    v_order_ids := array_append(v_order_ids, v_order_id);

    IF v_promo_id IS NOT NULL THEN
      PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
      UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id;
    END IF;

    FOR it IN SELECT value FROM jsonb_array_elements(v_items) AS x(value) LOOP
      SELECT mi.name, GREATEST(0, mi.price) INTO v_name, v_price
      FROM public.menu_items mi
      WHERE mi.id = (it->>'item_id')::bigint AND mi.merchant_id = v_mid;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายในร้าน "%"', COALESCE(m.shop_name, '#' || v_mid::text);
      END IF;
      v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::integer, 1)));
      SELECT COALESCE(SUM(GREATEST(0, o.extra_price)), 0) INTO v_extra
      FROM public.options o
      JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint
        AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

      INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
      VALUES (v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
      RETURNING id INTO v_oi_id;

      INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
      SELECT v_oi_id, o.name, GREATEST(0, o.extra_price)
      FROM public.options o
      JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint
        AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
    END LOOP;

    IF v_status = 'placed'::public.order_status THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_mid,
        'order'::public.notif_type,
        CASE WHEN v_shop_cnt >= 2 THEN '🛍️ มีออเดอร์สั่งพ่วงใหม่ (เงินสด)' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดอาหารร้านคุณ ฿' || round(v_food_total)::text ||
          CASE WHEN v_shop_cnt >= 2 THEN ' (จุดแวะที่ ' || v_idx::text || '/' || v_shop_cnt::text || ')' ELSE '' END,
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_cash',
          'order_id', v_order_id,
          'bundle_group_id', v_bundle_group_id,
          'bundle_sequence', v_idx,
          'bundle_shop_count', v_shop_cnt,
          'total_amount', v_sub_total_amt,
          'subtotal', v_net_sub,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;

    v_stops_out := v_stops_out || jsonb_build_array(
      jsonb_build_object(
        'order_id', v_order_id,
        'merchant_id', v_mid,
        'shop_name', COALESCE(m.shop_name, 'ร้านค้า'),
        'sequence', v_idx,
        'hop_distance_km', CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END,
        'delivery_fee', v_hop_fee,
        'food_total', v_food_total,
        'platform_fee', v_pf,
        'sub_total_amount', v_sub_total_amt
      )
    );

    v_cur_lat := m.lat;
    v_cur_lng := m.lng;
  END LOOP;

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_grand_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อรวมทุกร้าน (฿%) เกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์ QR (สแกนจ่ายครั้งเดียวครบทุกร้าน)',
        v_grand_total USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'bundle_group_id', v_bundle_group_id,
    'primary_order_id', v_primary_order_id,
    'order_ids', to_jsonb(v_order_ids),
    'shop_count', v_shop_cnt,
    'base_distance_km', v_base_dist,
    'base_delivery_fee', v_base_fee,
    'total_delivery_fee', v_total_delivery_fee,
    'total_food_amount', v_total_food_amount,
    'platform_fee', 2,
    'grand_total', v_grand_total,
    'stops', v_stops_out
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_trg_orders_notify_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_service text := COALESCE(NEW.service_type, 'food');
  v_delivery_mode text := COALESCE(NEW.delivery_mode, 'delivery');
  v_order_no text := COALESCE(NEW.order_no, '#' || NEW.id::text);
  v_is_paid_or_cash boolean := (
    NEW.payment_method = 'cash'::public.payment_method
    OR NEW.payment_status = 'paid'::public.payment_status
  );
  v_sched_ready boolean := (
    COALESCE(NEW.is_scheduled, false) = false
    OR (NEW.rider_dispatch_at IS NOT NULL AND now() >= NEW.rider_dispatch_at)
    OR NEW.rider_scheduled_dispatched_at IS NOT NULL
  );
  v_emit_rider_pool boolean := false;
  v_is_ready_pool boolean := false;
  v_exclude_rider bigint := NULL;
  v_shop_name text := NULL;
BEGIN
  IF TG_OP = 'UPDATE'
     AND v_service = 'food'
     AND NEW.merchant_id IS NOT NULL
     AND NEW.status = 'placed'::public.order_status
     AND NEW.payment_status = 'paid'::public.payment_status
     AND (
       OLD.status = 'pending_payment'::public.order_status
       OR OLD.payment_status IS DISTINCT FROM 'paid'::public.payment_status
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
          NEW.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status)
          AND (OLD.status NOT IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status) OR OLD.rider_id IS NOT NULL)
        )
        OR (
          NEW.status = 'ready_for_pickup'::public.order_status
          AND (OLD.status IS DISTINCT FROM 'ready_for_pickup'::public.order_status OR OLD.rider_id IS NOT NULL)
        )
      ) THEN
        -- For multi-shop bundles, dispatch to riders ONLY once every surviving shop has accepted!
        IF NEW.bundle_group_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM public.orders bo
          WHERE bo.bundle_group_id = NEW.bundle_group_id
            AND bo.id <> NEW.id
            AND bo.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
        ) THEN
          v_emit_rider_pool := true;
          IF NEW.status = 'ready_for_pickup'::public.order_status THEN
            v_is_ready_pool := true;
          END IF;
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
  v_new_total numeric := 0;
  v_paid_before numeric := 0;
  v_surv_new_sum numeric := 0;
  v_already_refunded numeric := 0;
  v_refund_amt numeric := 0;
  v_payment_id bigint := NULL;
  v_first_surv_id bigint := NULL;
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

      v_new_total := GREATEST(0, ROUND(v_food_total + v_hop_fee + v_pf - COALESCE(v_surv.coin_discount_amount, 0), 2));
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
          total_amount = v_new_total
      WHERE id = v_surv.id;

      v_prev_lat := v_surv.pickup_lat;
      v_prev_lng := v_surv.pickup_lng;
    END LOOP;

    -- If the cancelled sub-order was the last 'placed' holdout and all surviving shops are already accepted without a rider, dispatch now!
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

REVOKE ALL ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) TO service_role;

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
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    o.id,
    COALESCE(o.bundle_group_id, o.order_no)::varchar AS order_no,
    CASE
      WHEN b_agg.shop_cnt >= 2 THEN
        ('🛍️ งานพ่วง ' || b_agg.shop_cnt::text || ' ร้าน: ' || COALESCE(NULLIF(btrim(m.shop_name), ''), 'ร้านที่ 1') || ' (+อีก ' || (b_agg.shop_cnt - 1)::text || ' ร้าน)')::varchar
      ELSE
        COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address, 'จุดรับงาน')::varchar
    END AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address, '')::text AS shop_address,
    COALESCE(o.pickup_lat, m.lat) AS shop_lat,
    COALESCE(o.pickup_lng, m.lng) AS shop_lng,
    COALESCE(NULLIF(split_part(COALESCE(o.drop_address, ''), ' ', 1), ''), 'ปลายทาง') || ' (พื้นที่ส่ง)' AS drop_zone,
    b_agg.sum_distance_km AS distance_km,
    b_agg.sum_rider_payout AS rider_payout,
    b_agg.sum_total_amount AS total_amount,
    o.payment_method::varchar,
    b_agg.sum_item_count AS item_count,
    COALESCE(o.ready_at, o.accepted_at, o.placed_at) AS ready_at,
    b_agg.sum_subtotal AS subtotal,
    b_agg.sum_platform_fee AS platform_fee,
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
      COUNT(*)::int AS shop_cnt,
      COALESCE(SUM(COALESCE(bo.distance_km, 0)), 0)::numeric AS sum_distance_km,
      COALESCE(SUM(COALESCE(bo.rider_payout, 0)), 0)::numeric AS sum_rider_payout,
      COALESCE(SUM(COALESCE(bo.total_amount, 0)), 0)::numeric AS sum_total_amount,
      COALESCE(SUM(COALESCE(bo.subtotal, 0)), 0)::numeric AS sum_subtotal,
      COALESCE(SUM(COALESCE(bo.platform_fee, 0)), 0)::numeric AS sum_platform_fee,
      COALESCE(SUM(
        GREATEST(
          (SELECT COUNT(*)::int FROM public.order_items oi WHERE oi.order_id = bo.id),
          CASE WHEN jsonb_typeof(bo.shopping_items) = 'array' THEN jsonb_array_length(bo.shopping_items) ELSE 0 END
        )
      ), 0)::int AS sum_item_count,
      COALESCE(SUM(
        public.fn_required_rider_cash_credit(bo.service_type, bo.subtotal, bo.platform_fee, bo.payment_method::text)
      ), 0)::numeric AS sum_req_credit
    FROM public.orders bo
    WHERE (
      (o.bundle_group_id IS NOT NULL AND bo.bundle_group_id = o.bundle_group_id)
      OR (o.bundle_group_id IS NULL AND bo.id = o.id)
    )
      AND bo.rider_id IS NULL
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status)
  ) b_agg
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
      b_agg.sum_req_credit AS req_credit,
      (
        (b_agg.sum_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= b_agg.sum_req_credit)
        AND (
          public.fn_rider_total_active_workload(rider_user.id)
          + CASE WHEN b_agg.shop_cnt >= 3 THEN 3 ELSE GREATEST(1, b_agg.shop_cnt) END
        ) <= 3
      ) AS can_accept,
      CASE
        WHEN b_agg.sum_req_credit <= 0 THEN 0::numeric
        ELSE GREATEST(0::numeric, ROUND(b_agg.sum_req_credit - GREATEST(COALESCE(pol.effective_available_credit, 0), 0), 2))
      END AS shortfall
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
    AND (
      o.bundle_group_id IS NULL
      OR (
        NOT EXISTS (
          SELECT 1 FROM public.orders bo_wait
          WHERE bo_wait.bundle_group_id = o.bundle_group_id
            AND (
              bo_wait.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
              OR bo_wait.customer_id = rider_user.id
              OR bo_wait.merchant_id = rider_user.id
            )
        )
        AND o.id = (
          SELECT bo2.id
          FROM public.orders bo2
          WHERE bo2.bundle_group_id = o.bundle_group_id
            AND bo2.rider_id IS NULL
            AND bo2.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
          ORDER BY COALESCE(bo2.bundle_sequence, 1) ASC, bo2.id ASC
          LIMIT 1
        )
      )
    )
    AND public.fn_order_required_vehicle(o.service_type, o.vehicle_type) = public.fn_rider_active_vehicle(rider_user.id)
    AND (
      (COALESCE(o.service_type, 'food') = 'food'
        AND COALESCE(o.delivery_mode, 'delivery') = 'delivery'
        AND o.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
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
  v_sib record;
  v_shop_lat numeric := NULL;
  v_shop_lng numeric := NULL;
  v_shop_zone_id bigint := NULL;
  v_shop_addr text := '';
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_dist_km numeric := NULL;
  v_total_busy integer := 0;
  v_bundle_cnt integer := 1;
  v_incoming_slots integer := 1;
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

  SELECT u.status INTO v_user_status
  FROM public.users u
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT rp.* INTO v_rp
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

  -- Strict Self-Dealing Block (prevents rider bonus / coin farming)
  IF v_o.customer_id = v_me OR v_o.merchant_id = v_me THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้กดรับออเดอร์ของบัญชีตนเอง' USING ERRCODE = '42501';
  END IF;

  v_svc := COALESCE(v_o.service_type, 'food');

  IF v_o.rider_id IS NOT NULL OR NOT (
       (v_svc = 'food' AND COALESCE(v_o.delivery_mode, 'delivery') = 'delivery'
         AND v_o.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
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

  IF v_o.bundle_group_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('bundle_accept:' || v_o.bundle_group_id));

    IF EXISTS (
      SELECT 1 FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND (bo.customer_id = v_me OR bo.merchant_id = v_me)
    ) THEN
      RAISE EXCEPTION 'ไม่อนุญาตให้กดรับงานพ่วงที่มีบัญชีตนเองเกี่ยวข้อง' USING ERRCODE = '42501';
    END IF;

    -- Prevent premature rider_assigned overwrite while any surviving shop is still placed/pending_payment!
    IF EXISTS (
      SELECT 1 FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
    ) THEN
      RAISE EXCEPTION 'ชุดงานสั่งพ่วงนี้กำลังรอร้านค้าที่เหลือกดยืนยันรับออเดอร์ กรุณารอสักครู่'
        USING ERRCODE = '23514';
    END IF;

    SELECT
      COUNT(*)::int,
      COALESCE(SUM(public.fn_required_rider_cash_credit(bo.service_type, bo.subtotal, bo.platform_fee, bo.payment_method::text)), 0)::numeric(12,2)
      INTO v_bundle_cnt, v_required_credit
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id IS NULL
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status);
  ELSE
    v_bundle_cnt := 1;
    v_required_credit := public.fn_required_rider_cash_credit(v_o.service_type, v_o.subtotal, v_o.platform_fee, v_o.payment_method::text);
  END IF;

  v_incoming_slots := CASE
    WHEN v_bundle_cnt >= 3 THEN 3
    ELSE GREATEST(1, v_bundle_cnt)
  END;

  v_total_busy := public.fn_rider_total_active_workload(v_me);
  IF v_total_busy >= 3 THEN
    RAISE EXCEPTION 'คุณมีงานค้างในคิวครบสูงสุดแล้ว (งานพ่วง ≥ 3 ร้านจะล็อกคิวจนกว่าจะส่งเสร็จ) กรุณาปิดงานเดิมก่อนรับงานใหม่';
  END IF;
  IF (v_total_busy + v_incoming_slots) > 3 THEN
    RAISE EXCEPTION 'งานพ่วง % ร้านต้องใช้ความจุคิว % ช่อง (ขณะนี้คุณมีงานค้างอยู่ % งาน) กรุณาส่งงานเดิมให้เสร็จก่อนรับงานพ่วงชุดนี้',
      v_bundle_cnt, v_incoming_slots, v_total_busy;
  END IF;

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);
  IF COALESCE(v_policy.is_debt_overdue, false) THEN
    RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
      v_policy.debt_amount, v_policy.lock_hours USING ERRCODE = 'P0001';
  END IF;

  IF v_required_credit > 0 AND COALESCE(v_policy.effective_available_credit, 0) < v_required_credit THEN
    v_shortfall := GREATEST(0, ROUND(v_required_credit - GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), 2));
    RAISE EXCEPTION 'ยอดเงินเติมรับงานเงินสดไม่เพียงพอ (งานนี้ใช้ ฿% | ยอดเติมใช้ได้ ฿% | ขาดอีก ฿%) กรุณาเติมเงินผ่านพร้อมเพย์ QR หรือโยกโบนัส/รายได้เข้ากระเป๋าเครดิตก่อนครับ',
      v_required_credit, GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), v_shortfall USING ERRCODE = 'P0001';
  END IF;

  IF v_o.bundle_group_id IS NOT NULL THEN
    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.rider_id IS NULL
        AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status)
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
      FOR UPDATE
    LOOP
      UPDATE public.orders
      SET rider_id = v_me,
          status = 'rider_assigned'::public.order_status,
          accepted_at = COALESCE(accepted_at, now()),
          rider_wave2_notified = true
      WHERE id = v_sib.id AND rider_id IS NULL;

      IF v_sib.merchant_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
        VALUES (
          v_sib.merchant_id, 'order'::public.notif_type, 'ไรเดอร์รับงานพ่วงแล้ว',
          'มีไรเดอร์รับงานจัดส่งชุดสั่งพ่วงแล้ว (จุดแวะที่ ' || COALESCE(v_sib.bundle_sequence, 1)::text || '/' || v_bundle_cnt::text || ')',
          v_sib.id,
          jsonb_build_object('event', 'rider_assigned', 'order_id', v_sib.id, 'order_no', v_sib.order_no, 'bundle_group_id', v_o.bundle_group_id, 'rider_id', v_me, 'target_app_variant', 'merchant')
        );
      END IF;
    END LOOP;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id, 'order'::public.notif_type, '🛵 ไรเดอร์รับงานชุดสั่งพ่วงแล้ว!',
      'ไรเดอร์กำลังเดินทางไปรับอาหารตามลำดับครบทั้ง ' || v_bundle_cnt::text || ' ร้านมาส่งให้คุณในรอบเดียว',
      p_order_id,
      jsonb_build_object('event', 'rider_assigned', 'order_id', p_order_id, 'bundle_group_id', v_o.bundle_group_id, 'rider_id', v_me, 'service_type', v_svc, 'target_app_variant', 'customer')
    );

    PERFORM public.fn_log('RIDER_ACCEPT_BUNDLE', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงานพ่วง ' || v_o.bundle_group_id || ' (' || v_bundle_cnt || ' ร้าน)');
    RETURN;
  END IF;

  UPDATE public.orders
  SET rider_id = v_me,
      status = 'rider_assigned'::public.order_status,
      rider_wave2_notified = true
  WHERE id = p_order_id
    AND status IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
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

CREATE OR REPLACE FUNCTION public.fn_laundry_rider_accept_leg(p_order_id bigint, p_leg text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_total_busy integer := 0;
  v_active_vehicle text;
  v_lo public.laundry_orders%ROWTYPE;
  v_weight_kg numeric := 0;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL OR v_role <> 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่ผ่านการยืนยันแล้วเท่านั้นที่รับงานได้' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
    WHERE u.id = v_uid AND u.status = 'active'::public.user_status AND rp.is_verified = true
  ) THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ของคุณยังไม่เปิดใช้งานหรือยังไม่ผ่าน KYC' USING ERRCODE = '42501';
  END IF;
  IF p_leg NOT IN ('leg1', 'leg2') THEN RAISE EXCEPTION 'ระบุขาจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023'; END IF;

  v_total_busy := public.fn_rider_total_active_workload(v_uid);
  IF v_total_busy >= 3 THEN
    RAISE EXCEPTION 'คิวงานของคุณเต็ม 3/3 งานแล้ว กรุณาปิดงานปัจจุบันก่อนรับงานใหม่' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้า #% ในระบบ', p_order_id; END IF;

  IF v_lo.customer_id = v_uid OR v_lo.merchant_id = v_uid THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้กดรับงานซัก-อบผ้าของบัญชีตนเอง' USING ERRCODE = '42501';
  END IF;

  v_active_vehicle := COALESCE(public.fn_rider_active_vehicle(v_uid), 'motorcycle');
  v_weight_kg := COALESCE(v_lo.actual_weight_kg, v_lo.estimated_weight_kg, 0);
  -- Allow car mode specifically for overweight laundry (> 20 kg), while standard <= 20 kg uses motorcycle
  IF v_active_vehicle <> 'motorcycle' AND NOT (v_active_vehicle = 'car' AND v_weight_kg > 20) THEN
    RAISE EXCEPTION 'งานรับ-ส่งผ้าน้ำหนักปกติ (≤ 20 กก.) ใช้รถมอเตอร์ไซค์ กรุณาสลับเป็นโหมดมอเตอร์ไซค์ก่อนรับงาน' USING ERRCODE = '42501';
  END IF;

  IF p_leg = 'leg1' THEN
    IF v_lo.status <> 'pickup_in_progress' OR v_lo.leg1_status <> 'open' OR v_lo.leg1_rider_id IS NOT NULL THEN
      RAISE EXCEPTION 'งานขาที่ 1 ถูกรับไปแล้วหรือไม่อยู่ในสถานะเปิดรับ' USING ERRCODE = '23514';
    END IF;
    UPDATE public.laundry_orders SET leg1_rider_id = v_uid, leg1_status = 'assigned', updated_at = now()
    WHERE id = p_order_id RETURNING * INTO v_out;
    INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
    VALUES (p_order_id, 'pickup_in_progress', v_uid, 'rider', 'ไรเดอร์ขา 1 รับงานไปรับตะกร้าผ้าแล้ว');
    RETURN v_out;
  END IF;

  IF v_lo.status <> 'ready_for_return' OR v_lo.leg2_status <> 'open' OR v_lo.leg2_rider_id IS NOT NULL OR v_lo.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'งานขาที่ 2 ถูกรับไปแล้วหรือยังไม่พร้อมส่ง' USING ERRCODE = '23514';
  END IF;
  UPDATE public.laundry_orders SET leg2_rider_id = v_uid, leg2_status = 'assigned', status = 'returning', updated_at = now()
  WHERE id = p_order_id RETURNING * INTO v_out;
  INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
  VALUES (p_order_id, 'returning', v_uid, 'rider', 'ไรเดอร์ขา 2 รับงานส่งผ้าสะอาดคืนลูกค้าแล้ว');
  RETURN v_out;
END;
$function$;


-- 8. Canonical POS Order Status RPC (M-1)
CREATE OR REPLACE FUNCTION public.fn_pos_set_order_status(
  p_merchant_id bigint,
  p_order_id bigint,
  p_new public.order_status,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'ร้านค้าปฏิเสธออเดอร์ผ่านระบบ POS');
  v_restore_payload jsonb;
  v_shop_name text;
  v_paid_payment_id bigint;
  v_paid_amount numeric(12,2);
BEGIN
  IF p_merchant_id IS NULL OR p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุร้านค้า ออเดอร์ และสถานะใหม่' USING ERRCODE = '22023';
  END IF;

  IF p_new NOT IN (
    'merchant_accepted'::public.order_status,
    'merchant_rejected'::public.order_status,
    'preparing'::public.order_status,
    'ready_for_pickup'::public.order_status
  ) THEN
    RAISE EXCEPTION 'ระบบ POS ไม่สามารถเปลี่ยนเป็นสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT mp.shop_name INTO v_shop_name
  FROM public.merchant_profiles mp
  WHERE mp.user_id = p_merchant_id;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้สำหรับร้านค้าของคุณ' USING ERRCODE = 'P0002';
  END IF;

  IF p_new IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
     AND v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน ไม่สามารถกดรับออเดอร์ได้' USING ERRCODE = '23514';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะสถานะ placed เท่านั้น' USING ERRCODE = '23514';
    END IF;
    UPDATE public.orders SET status = 'merchant_accepted'::public.order_status, accepted_at = COALESCE(accepted_at, now()) WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ารับออเดอร์แล้ว',
      'ร้าน ' || COALESCE(v_shop_name, '') || ' รับออเดอร์ของคุณแล้ว', p_order_id,
      jsonb_build_object('event', 'merchant_accepted', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'merchant_accepted', 'target_app_variant', 'customer'));

  ELSIF p_new = 'preparing' THEN
    IF v_o.status NOT IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status) THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้เฉพาะสถานะ placed หรือ merchant_accepted' USING ERRCODE = '23514';
    END IF;
    UPDATE public.orders SET status = 'preparing'::public.order_status, accepted_at = COALESCE(accepted_at, now()) WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ากำลังเตรียมอาหาร',
      'ร้าน ' || COALESCE(v_shop_name, '') || ' เริ่มเตรียมอาหารให้คุณแล้ว', p_order_id,
      jsonb_build_object('event', 'order_preparing', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'preparing', 'target_app_variant', 'customer'));

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status = 'rider_assigned'::public.order_status THEN
      UPDATE public.orders SET ready_at = COALESCE(ready_at, now()) WHERE id = p_order_id;
      IF v_o.rider_id IS NOT NULL THEN
        INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
        VALUES (v_o.rider_id, 'order'::public.notif_type, '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
          'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
          p_order_id, jsonb_build_object('event', 'rider_food_ready', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'shop_name', COALESCE(v_shop_name, ''), 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'rider'));
      END IF;
    ELSIF v_o.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status) THEN
      UPDATE public.orders SET status = 'ready_for_pickup'::public.order_status, ready_at = COALESCE(ready_at, now()) WHERE id = p_order_id;
    ELSE
      RAISE EXCEPTION 'ไม่อนุญาตให้เปลี่ยนสถานะจาก % เป็น ready_for_pickup', v_o.status USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'อาหารพร้อมรับแล้ว',
      'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จเรียบร้อยแล้ว', p_order_id,
      jsonb_build_object('event', 'order_ready_for_pickup', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'ready_for_pickup', 'target_app_variant', 'customer'));

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยันเท่านั้น' USING ERRCODE = '23514';
    END IF;
    UPDATE public.orders
    SET status = 'merchant_rejected'::public.order_status,
        cancel_reason = v_reason,
        cancelled_by = p_merchant_id,
        cancelled_at = now()
    WHERE id = p_order_id;

    UPDATE public.payments SET status = 'rejected', paid_at = NULL WHERE order_id = p_order_id AND status = 'pending';

    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
      INTO v_restore_payload
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN
      PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
    END IF;

    IF v_o.bundle_group_id IS NOT NULL THEN
      PERFORM public.fn_rebalance_bundle_on_suborder_cancel(
        v_o.bundle_group_id,
        p_order_id,
        'ร้าน "' || COALESCE(v_shop_name, '') || '" ปฏิเสธรับออเดอร์ผ่าน POS: ' || v_reason
      );
    ELSIF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status = 'paid'::public.payment_status THEN
      SELECT p.id, p.amount INTO v_paid_payment_id, v_paid_amount
      FROM public.payments p
      WHERE p.order_id = p_order_id AND p.status = 'paid'
      ORDER BY p.paid_at DESC NULLS LAST, p.id DESC LIMIT 1;

      IF v_paid_payment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.refund_requests rr WHERE rr.order_id = p_order_id) THEN
        INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason)
        VALUES (p_order_id, v_paid_payment_id, v_o.customer_id, COALESCE(v_paid_amount, v_o.total_amount), 'ร้านค้าปฏิเสธรับออเดอร์ผ่าน POS: ' || v_reason);

        PERFORM public.fn_notify_active_admins(
          'refunds.resolve',
          'payment'::public.notif_type,
          '💸 คิวคืนเงินอัตโนมัติ ฿' || to_char(COALESCE(v_paid_amount, v_o.total_amount), 'FM999,999,990.00'),
          'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || ' ร้านปฏิเสธรับออเดอร์ — กรุณาโอนคืนลูกค้า',
          p_order_id,
          jsonb_build_object('event', 'admin_refund_requested', 'order_id', p_order_id, 'order_no', v_o.order_no, 'amount', COALESCE(v_paid_amount, v_o.total_amount), 'action_url', '/(admin)/ledger?tab=refunds')
        );
      END IF;
    END IF;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      CASE WHEN v_o.bundle_group_id IS NOT NULL
        THEN 'ร้าน ' || COALESCE(v_shop_name, '') || ' ไม่สามารถรับออเดอร์ได้ (ร้านอื่นในชุดยังจัดส่งปกติ)'
        ELSE 'ร้านค้าไม่สามารถรับออเดอร์ได้'
      END,
      'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status THEN ' • ระบบสร้างคิวคืนเงินให้อัตโนมัติแล้ว' ELSE '' END,
      p_order_id,
      jsonb_build_object('event', 'merchant_rejected', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'merchant_rejected', 'target_app_variant', 'customer')
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'status', p_new::text);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pos_set_order_status(bigint, bigint, public.order_status, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pos_set_order_status(bigint, bigint, public.order_status, text) TO service_role;


-- 9. Numeric NaN Guards on Service Orders, Withdrawals (+ Admin Push Alert), Rider Bonus Conversion, Bank Config Note Redaction & Finance RBAC (M-2 & L-1)
CREATE OR REPLACE FUNCTION public.fn_place_service_order(
  p_service_type text,
  p_vehicle_type text,
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_pickup_address text,
  p_drop_lat numeric,
  p_drop_lng numeric,
  p_drop_address text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text,
  p_payment_method payment_method DEFAULT 'cash'::payment_method,
  p_distance_km numeric DEFAULT NULL::numeric,
  p_parcel_weight_kg numeric DEFAULT 0,
  p_shopping_items jsonb DEFAULT '[]'::jsonb,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE(order_id bigint, order_no text, distance_km numeric, delivery_fee integer, platform_fee integer, total_amount numeric, status order_status)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_role public.user_role;
  v_user_phone TEXT;
  v_is_blacklisted BOOLEAN := false;
  v_norm_user_phone TEXT;
  v_norm_contact_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  v_svc TEXT := lower(btrim(COALESCE(p_service_type, '')));
  v_veh TEXT := lower(btrim(COALESCE(p_vehicle_type, 'motorcycle')));
  v_is_car BOOLEAN;
  v_straight_km NUMERIC;
  v_max_allowed_km NUMERIC;
  v_dist_km NUMERIC;
  v_cfg JSONB := '{}'::jsonb;
  v_base_fare INTEGER;
  v_per_km INTEGER;
  v_extra_km INTEGER;
  v_weight_kg NUMERIC;
  v_weight_surcharge INTEGER := 0;
  v_fee INTEGER;
  v_pf INTEGER := 2;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_order_no TEXT;
  v_flag_key TEXT;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนใช้บริการ' USING ERRCODE = '42501';
  END IF;
  SELECT u.role, u.phone INTO v_user_role, v_user_phone FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่ใช้บริการนี้ได้' USING ERRCODE = '42501';
  END IF;

  IF p_pickup_lat IS NULL OR p_pickup_lng IS NULL OR p_drop_lat IS NULL OR p_drop_lng IS NULL
     OR p_pickup_lat = 'NaN'::numeric OR p_pickup_lng = 'NaN'::numeric
     OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric
     OR p_pickup_lat < -90 OR p_pickup_lat > 90 OR p_pickup_lng < -180 OR p_pickup_lng > 180
     OR p_drop_lat < -90 OR p_drop_lat > 90 OR p_drop_lng < -180 OR p_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดรับหรือจุดส่งไม่ถูกต้อง กรุณาปักหมุดใหม่อีกครั้ง' USING ERRCODE = '22023';
  END IF;

  IF p_distance_km = 'NaN'::numeric OR p_parcel_weight_kg = 'NaN'::numeric THEN
    RAISE EXCEPTION 'ข้อมูลระยะทางหรือน้ำหนักพัสดุไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_weight_kg := GREATEST(0, LEAST(200, COALESCE(p_parcel_weight_kg, 0)));

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การใช้บริการ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501'; END IF;

  IF v_svc NOT IN ('ride', 'parcel', 'mart') THEN
    RAISE EXCEPTION 'ประเภทบริการไม่ถูกต้อง (รองรับ ride / parcel / mart)' USING ERRCODE = '22023';
  END IF;

  v_flag_key := CASE v_svc WHEN 'mart' THEN 'MART_SERVICE_ENABLED' WHEN 'ride' THEN 'RIDE_SERVICE_ENABLED' ELSE 'PARCEL_SERVICE_ENABLED' END;
  IF NOT EXISTS (SELECT 1 FROM public.system_feature_flags f WHERE f.flag_key = v_flag_key AND f.is_enabled = true) THEN
    RAISE EXCEPTION '%', CASE v_svc
      WHEN 'mart' THEN 'บริการฝากซื้อของ (Mart) ปิดให้บริการชั่วคราว'
      WHEN 'ride' THEN 'บริการเรียกรถยังไม่เปิดให้บริการ (รอใบอนุญาตกรมการขนส่งทางบก)'
      ELSE 'บริการส่งพัสดุปิดให้บริการชั่วคราว' END
      USING ERRCODE = '42501';
  END IF;

  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกเงินสดหรือพร้อมเพย์' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_contact_phone := public.fn_normalize_thai_phone(COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone));

  SELECT * INTO v_ban FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  v_straight_km := public.fn_distance_km(p_pickup_lat, p_pickup_lng, p_drop_lat, p_drop_lng);
  v_max_allowed_km := LEAST(100.0, GREATEST(v_straight_km * 2.5 + 3.0, 5.0));
  v_dist_km := LEAST(v_max_allowed_km, GREATEST(v_straight_km, ROUND(GREATEST(0, COALESCE(p_distance_km, v_straight_km)), 1)));

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb) INTO v_cfg FROM public.app_settings WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN v_cfg := '{}'::jsonb;
  END;
  v_cfg := COALESCE(v_cfg, '{}'::jsonb);

  v_is_car := v_veh IN ('car', 'sedan', 'pickup', 'suv', 'รถยนต์') OR (v_svc IN ('parcel', 'mart') AND v_weight_kg > 20);
  v_base_fare := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_base_fare')::numeric ELSE (v_cfg->>'ride_bike_base_fare')::numeric END, CASE WHEN v_is_car THEN 35 ELSE 20 END))::integer;
  v_per_km := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_km_rate')::numeric ELSE (v_cfg->>'ride_bike_km_rate')::numeric END, CASE WHEN v_is_car THEN 10 ELSE 5 END))::integer;
  v_pf := GREATEST(0, COALESCE((v_cfg->>'ride_platform_fee')::numeric, 2))::integer;
  v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::INTEGER;

  IF v_svc IN ('parcel', 'mart') AND v_weight_kg > 20 THEN
    v_weight_surcharge := (CEIL(v_weight_kg - 20.0)::INTEGER) * 5;
  END IF;

  v_fee := v_base_fare + (v_extra_km * v_per_km) + v_weight_surcharge;
  v_total := ROUND((v_fee + v_pf)::NUMERIC, 2);

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_svc <> 'ride' AND v_total > 500 THEN
      RAISE EXCEPTION 'ยอดค่าบริการเกิน 500 บาท ไม่อนุญาตให้ชำระเงินสด กรุณาเลือกพร้อมเพย์ QR' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถใช้เงินสดได้ (รวมงานเรียกรถ)' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, vehicle_type, parcel_weight_kg, shopping_items,
    status, delivery_mode, pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note
  ) VALUES (
    v_cust, NULL, v_svc, CASE WHEN v_is_car THEN 'car' ELSE 'motorcycle' END, v_weight_kg,
    COALESCE(p_shopping_items, '[]'::jsonb),
    v_status, 'delivery', p_pickup_lat, p_pickup_lng, btrim(COALESCE(p_pickup_address, 'จุดรับ')),
    p_drop_lat, p_drop_lng, btrim(COALESCE(p_drop_address, 'จุดส่ง')), NULLIF(btrim(COALESCE(p_drop_detail, '')), ''),
    COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone),
    v_dist_km, 1, v_fee, 0, v_pf, 0,
    v_total, 0, 0, 0, v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(btrim(COALESCE(p_note, '')), '')
  )
  RETURNING id, orders.order_no INTO v_order_id, v_order_no;

  RETURN QUERY SELECT v_order_id, v_order_no, v_dist_km, v_fee, v_pf, v_total, v_status;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_request_withdrawal(
  p_requester_type text,
  p_amount numeric,
  p_bank_name text,
  p_account_number text,
  p_account_holder_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user public.users%ROWTYPE;
  v_amount numeric;
  v_summary jsonb;
  v_withdrawable numeric;
  v_locked_today numeric;
  v_total_bal numeric;
  v_rider_credit_bal numeric(12,2) := 0;
  v_code text;
  v_req_id bigint;
  v_is_verified boolean := false;
  v_prof_bank_name text := '';
  v_prof_bank_account text := '';
  v_prof_holder_name text := '';
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแจ้งถอนเงิน' USING ERRCODE = '42501';
  END IF;
  IF p_amount IS NULL OR p_amount = 'NaN'::numeric THEN
    RAISE EXCEPTION 'จำนวนเงินที่ขอถอนไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  v_amount := ROUND(p_amount, 2);

  IF p_requester_type NOT IN ('rider', 'merchant') THEN
    RAISE EXCEPTION 'ประเภทผู้ขอถอนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF (p_requester_type = 'rider' AND v_role IS DISTINCT FROM 'rider'::public.user_role)
     OR (p_requester_type = 'merchant' AND v_role IS DISTINCT FROM 'merchant'::public.user_role) THEN
    RAISE EXCEPTION 'บทบาทบัญชีไม่ตรงกับประเภทคำขอถอนเงิน' USING ERRCODE = '42501';
  END IF;
  IF v_amount <= 0 OR v_amount > 5000000 THEN
    RAISE EXCEPTION 'จำนวนเงินที่ขอถอนต้องมากกว่า 0 บาท' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_requester_type || '_ledger:' || v_me::text));

  SELECT * INTO v_user FROM public.users WHERE id = v_me AND status = 'active'::public.user_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF p_requester_type = 'rider' THEN
    SELECT COALESCE(wa.balance, 0) INTO v_rider_credit_bal
    FROM public.rider_wallet_accounts wa
    WHERE wa.rider_id = v_me;

    IF COALESCE(v_rider_credit_bal, 0) < 0 THEN
      RAISE EXCEPTION 'ไม่สามารถถอนเงินรายได้ได้ เนื่องจากมียอดเงินสดค้างส่งคืนระบบ ฿% กรุณาเคลียร์ยอดเครดิต (โอนผ่าน QR หรือโยกจากรายได้) ให้เป็น ฿0 ก่อนถอนเงิน',
        ROUND(ABS(v_rider_credit_bal), 2)
        USING ERRCODE = 'P0001';
    END IF;

    SELECT rp.is_verified,
           btrim(COALESCE(rp.bank_name, '')),
           btrim(COALESCE(rp.bank_account, '')),
           btrim(COALESCE(rp.bank_account_name, ''))
      INTO v_is_verified, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name
    FROM public.rider_profiles rp
    WHERE rp.user_id = v_me;
  ELSE
    SELECT mp.is_verified,
           btrim(COALESCE(mp.bank_name, '')),
           btrim(COALESCE(mp.bank_account, '')),
           btrim(COALESCE(mp.bank_account_name, ''))
      INTO v_is_verified, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_me;
  END IF;

  IF NOT COALESCE(v_is_verified, false) THEN
    RAISE EXCEPTION 'บัญชีของคุณยังไม่ผ่านการยืนยันตัวตน (KYC) จึงยังไม่สามารถถอนเงินได้' USING ERRCODE = '42501';
  END IF;
  IF v_prof_bank_name = '' OR v_prof_bank_name = 'รอระบุธนาคาร'
     OR v_prof_bank_account = '' OR v_prof_bank_account = 'รอระบุเลขบัญชี' THEN
    RAISE EXCEPTION 'กรุณาตั้งค่าและยืนยันบัญชีธนาคารรับเงินกับแอดมินก่อนแจ้งถอนเงิน' USING ERRCODE = '22023';
  END IF;

  v_prof_holder_name := COALESCE(NULLIF(v_prof_holder_name, ''), NULLIF(btrim(COALESCE(v_user.full_name, '')), ''), 'พาร์ทเนอร์ DUMRI');

  v_summary := public.fn_get_t_plus_one_summary(p_requester_type, v_me);
  v_total_bal := (v_summary->>'total_balance')::numeric;
  v_withdrawable := (v_summary->>'withdrawable_amount')::numeric;
  v_locked_today := (v_summary->>'locked_today_amount')::numeric;

  IF v_amount > v_withdrawable THEN
    IF v_locked_today > 0 AND v_amount <= v_total_bal THEN
      RAISE EXCEPTION 'ตามกฎสรุปรายวัน (T+1): ยอดพร้อมถอนก่อนสรุปรายวันคือ ฿% (ยอดของวันนี้ ฿% จะปลดล็อกให้ถอนได้ในวันพรุ่งนี้หลัง 00:00 น.)',
        v_withdrawable, v_locked_today
        USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'ยอดเงินพร้อมถอนไม่เพียงพอ (พร้อมถอน ฿% / ยอดรวม ฿%)', v_withdrawable, v_total_bal
      USING ERRCODE = 'P0001';
  END IF;

  v_code := 'WD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  INSERT INTO public.withdrawal_requests (
    request_code, requester_type, requester_id, requester_name, requester_phone,
    amount, bank_name, account_number, account_holder_name, status
  ) VALUES (
    v_code, p_requester_type, v_me, v_user.full_name, v_user.phone,
    v_amount, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name, 'pending'
  ) RETURNING id INTO v_req_id;

  -- Push & Bell Notification to Super Admin immediately when a Merchant or Rider requests withdrawal!
  PERFORM public.fn_notify_active_admins(
    'withdrawals.approve',
    'payment'::public.notif_type,
    '🏦 แจ้งถอนเงินใหม่ ฿' || to_char(v_amount, 'FM999,999,990.00') || ' (' || CASE WHEN p_requester_type = 'rider' THEN 'ไรเดอร์' ELSE 'ร้านค้า' END || ')',
    COALESCE(v_user.full_name, 'พาร์ทเนอร์') || ' แจ้งถอนเข้า ' || v_prof_bank_name || ' (' || v_code || ')',
    NULL,
    jsonb_build_object(
      'event', 'admin_withdrawal_requested',
      'withdrawal_id', v_req_id,
      'request_code', v_code,
      'requester_type', p_requester_type,
      'amount', v_amount,
      'action_url', '/(admin)/verify?tab=withdrawals'
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_req_id,
    'request_code', v_code,
    'amount', v_amount,
    'bank_name', v_prof_bank_name,
    'account_number', v_prof_bank_account,
    'account_holder_name', v_prof_holder_name,
    'status', 'pending'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_convert_bonus_to_credit(p_amount numeric DEFAULT NULL::numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_acc public.rider_bonus_accounts%ROWTYPE;
  v_amt numeric(12,2);
  v_new_bonus numeric(12,2);
  v_new_credit numeric(12,2);
  v_ref text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;
  IF p_amount = 'NaN'::numeric THEN
    RAISE EXCEPTION 'จำนวนเงินโบนัสไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_bonus:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

  SELECT * INTO v_acc
  FROM public.rider_bonus_accounts
  WHERE rider_id = v_me
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_acc.available_balance, 0) < 1.00 THEN
    RAISE EXCEPTION 'ยอดโบนัสสะสมคงเหลือยังไม่ถึงขั้นต่ำ ฿1.00 สำหรับโยกเข้ากระเป๋าเครดิต' USING ERRCODE = '22023';
  END IF;

  v_amt := CASE
    WHEN p_amount IS NULL OR p_amount <= 0 THEN ROUND(v_acc.available_balance, 2)
    ELSE ROUND(p_amount, 2)
  END;

  IF v_amt < 1.00 OR v_amt > v_acc.available_balance THEN
    RAISE EXCEPTION 'จำนวนโบนัสที่ต้องการโยกต้องอยู่ระหว่าง ฿1.00 ถึง ฿%', v_acc.available_balance
      USING ERRCODE = '22023';
  END IF;

  v_new_bonus := ROUND(v_acc.available_balance - v_amt, 2);
  UPDATE public.rider_bonus_accounts
  SET available_balance = v_new_bonus,
      converted_to_credit = ROUND(converted_to_credit + v_amt, 2),
      updated_at = now()
  WHERE rider_id = v_me;

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since)
  VALUES (v_me, 0, NULL)
  ON CONFLICT (rider_id) DO NOTHING;

  UPDATE public.rider_wallet_accounts
  SET balance = ROUND(balance + v_amt, 2),
      negative_since = CASE WHEN ROUND(balance + v_amt, 2) >= 0 THEN NULL ELSE negative_since END,
      updated_at = now()
  WHERE rider_id = v_me
  RETURNING balance INTO v_new_credit;

  v_ref := 'RBONUS-CRED-' || v_me::text || '-' || extract(epoch from clock_timestamp())::bigint::text;

  INSERT INTO public.rider_bonus_events (
    rider_id, event_type, amount, balance_after, description, external_reference, created_by
  ) VALUES (
    v_me,
    'convert_to_credit',
    -v_amt,
    v_new_bonus,
    'โยกโบนัสสะสมเข้ากระเป๋าเครดิตรับงานเงินสด ฿' || to_char(v_amt, 'FM999,990.00'),
    v_ref,
    v_me
  );

  INSERT INTO public.rider_wallet_transactions (
    rider_id, order_id, transaction_type, amount, balance_after, description, created_by, external_reference
  ) VALUES (
    v_me,
    NULL,
    'bonus_to_credit',
    v_amt,
    v_new_credit,
    'รับโอนจากกระเป๋าโบนัสสะสมไรเดอร์ (+฿' || to_char(v_amt, 'FM999,990.00') || ' ไว้รับงานเงินสด)',
    v_me,
    v_ref
  );

  INSERT INTO public.system_operating_expenses (
    title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail
  ) VALUES (
    'โบนัสไรเดอร์ #' || v_me::text || ' (แลกเป็นเครดิตรับงานเงินสด)',
    'marketing_ops',
    v_amt,
    'one_time',
    'paid',
    (now() AT TIME ZONE 'Asia/Bangkok')::date,
    'DUMRI Rider Bonus',
    v_ref,
    'ไรเดอร์กดโยกโบนัสสะสมเข้ากระเป๋าเครดิตรับงานเงินสดจำนวน ฿' || to_char(v_amt, 'FM999,990.00')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'converted_amount', v_amt,
    'available_bonus', v_new_bonus,
    'new_credit_balance', v_new_credit
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_get_owner_bank_config()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_raw TEXT;
  v_json JSONB;
  v_is_staff_admin BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ' USING ERRCODE = '42501';
  END IF;

  v_is_staff_admin := public.fn_is_non_investor_admin();

  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = 'owner_personal_bank_v1'
  LIMIT 1;

  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    RETURN jsonb_build_object(
      'bank_name', 'ธนาคารกสิกรไทย (KBank)',
      'account_number', '',
      'account_holder_name', 'กรุณาตั้งค่าบัญชีรับเงิน Super Admin',
      'promptpay_id', '',
      'note', '',
      'is_configured', false,
      'updated_at', now()
    );
  END IF;

  BEGIN
    v_json := v_raw::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_json := jsonb_build_object('is_configured', false);
  END;

  -- Redact internal admin memo & audit fields for non-admin callers
  IF NOT COALESCE(v_is_staff_admin, false) THEN
    v_json := v_json - 'note' - 'updated_by_name';
  END IF;

  RETURN v_json;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_list_rider_bonus_wallets()
RETURNS TABLE(
  rider_id bigint,
  full_name text,
  phone text,
  vehicle_plate text,
  bank_name text,
  bank_account text,
  bank_account_name text,
  total_earned numeric,
  converted_to_credit numeric,
  paid_monthly numeric,
  available_balance numeric,
  qualifying_single_count integer,
  unpaired_single_count integer,
  multishop_jobs_count integer,
  updated_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin record;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'forbidden: admin login required' USING ERRCODE = '42501';
  END IF;

  SELECT ap.admin_level, ap.sub_role, ap.is_active, ap.permissions
    INTO v_admin
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  WHERE ap.user_id = v_me
    AND u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status;

  IF NOT FOUND
     OR v_admin.is_active IS DISTINCT FROM true
     OR COALESCE(v_admin.sub_role, '') = 'investor'
     OR NOT (
       public.fn_is_admin()
       OR COALESCE(v_admin.sub_role, '') IN ('super_admin', 'finance')
       OR COALESCE((v_admin.permissions->>'finance.read')::boolean, false) = true
     ) THEN
    RAISE EXCEPTION 'forbidden: finance or super admin required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    rp.user_id AS rider_id,
    COALESCE(NULLIF(btrim(u.full_name), ''), 'ไรเดอร์ #' || rp.user_id::text)::text AS full_name,
    COALESCE(u.phone, '')::text AS phone,
    COALESCE(rp.vehicle_plate, '')::text AS vehicle_plate,
    COALESCE(rp.bank_name, 'พร้อมเพย์')::text AS bank_name,
    COALESCE(rp.bank_account, COALESCE(u.phone, ''))::text AS bank_account,
    COALESCE(rp.bank_account_name, COALESCE(u.full_name, ''))::text AS bank_account_name,
    COALESCE(ba.total_earned, 0)::numeric AS total_earned,
    COALESCE(ba.converted_to_credit, 0)::numeric AS converted_to_credit,
    COALESCE(ba.paid_monthly, 0)::numeric AS paid_monthly,
    COALESCE(ba.available_balance, 0)::numeric AS available_balance,
    COALESCE(ba.qualifying_single_count, 0)::integer AS qualifying_single_count,
    COALESCE(ba.unpaired_single_count, 0)::integer AS unpaired_single_count,
    COALESCE(ba.multishop_jobs_count, 0)::integer AS multishop_jobs_count,
    COALESCE(ba.updated_at, rp.approved_at, now()) AS updated_at
  FROM public.rider_profiles rp
  JOIN public.users u ON u.id = rp.user_id
  LEFT JOIN public.rider_bonus_accounts ba ON ba.rider_id = rp.user_id
  WHERE u.role = 'rider'::public.user_role
    AND (rp.is_verified = true OR COALESCE(ba.total_earned, 0) > 0)
  ORDER BY COALESCE(ba.available_balance, 0) DESC, COALESCE(ba.total_earned, 0) DESC, rp.user_id ASC;
END;
$function$;

-- 10. Revoke external authenticated EXECUTE on internal SQL-only calculation helpers (M-2)
REVOKE ALL ON FUNCTION public.fn_get_merchant_monthly_gp_rate(bigint, timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_get_merchant_monthly_gp_rate(bigint, timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.fn_rider_total_active_workload(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rider_total_active_workload(bigint) TO service_role;

REVOKE ALL ON FUNCTION public.fn_is_rider_in_local_district_wave2(numeric, numeric, bigint, text, numeric, numeric, timestamp with time zone, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_is_rider_in_local_district_wave2(numeric, numeric, bigint, text, numeric, numeric, timestamp with time zone, bigint, text) TO service_role;

REVOKE ALL ON FUNCTION public.fn_eval_merchant_schedule_bkk(bigint, timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_eval_merchant_schedule_bkk(bigint, timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.fn_effective_merchant_is_open(bigint, boolean, text, text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_effective_merchant_is_open(bigint, boolean, text, text, timestamp with time zone) TO service_role;
