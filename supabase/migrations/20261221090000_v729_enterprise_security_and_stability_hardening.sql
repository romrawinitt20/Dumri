-- =============================================================================
-- DUMRI v7.29 (Round 152): Enterprise Security, Anti-Fraud, VAT & Performance Hardening
-- =============================================================================

-- 1. P0-3: Chat Evidence Immutability Trigger (order_chat_messages)
-- Only allow updating `is_read` (false -> true); block tampering with message, image_url, sender, or timestamps.
CREATE OR REPLACE FUNCTION public.fn_guard_order_chat_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.message IS DISTINCT FROM OLD.message
       OR NEW.image_url IS DISTINCT FROM OLD.image_url
       OR NEW.sender_role IS DISTINCT FROM OLD.sender_role
       OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
       OR NEW.sender_user_id IS DISTINCT FROM OLD.sender_user_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'forbidden: order chat content is immutable (only is_read may be updated)'
        USING ERRCODE = '42501';
    END IF;
    IF COALESCE(OLD.is_read, false) = true AND COALESCE(NEW.is_read, false) = false THEN
      RAISE EXCEPTION 'forbidden: cannot revert read receipt'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_guard_order_chat_immutable ON public.order_chat_messages;
CREATE TRIGGER trg_guard_order_chat_immutable
  BEFORE UPDATE ON public.order_chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_order_chat_immutable();

-- 2. P0-3: Anti-Double-Credit Partial UNIQUE Index + Atomic Cross-Table Slip Lock in fn_service_approve_rider_topup
CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_topups_bank_trans_ref_active
  ON public.rider_credit_topup_requests (bank_trans_ref)
  WHERE bank_trans_ref IS NOT NULL AND status IN ('pending', 'approved');

CREATE OR REPLACE FUNCTION public.fn_service_approve_rider_topup(
  p_topup_id bigint,
  p_decision text,
  p_reviewer_id bigint,
  p_reject_reason text DEFAULT NULL::text,
  p_bank_trans_ref text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_req public.rider_credit_topup_requests%ROWTYPE;
  v_credit_amt numeric(12,2);
  v_next_bal numeric(12,2);
  v_tx_id bigint;
  v_now timestamptz := now();
  v_ref text;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'decision must be approved or rejected' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_req
  FROM public.rider_credit_topup_requests
  WHERE id = p_topup_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 404, 'error', 'ไม่พบคำขอเติมเครดิตนี้');
  END IF;

  IF v_req.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกดำเนินการไปแล้ว (สถานะ: ' || v_req.status || ')');
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.rider_credit_topup_requests
    SET status = 'rejected',
        reject_reason = COALESCE(NULLIF(btrim(p_reject_reason), ''), 'สลิปไม่ถูกต้องหรือไม่พบยอดเงินโอนเข้าบัญชี'),
        reviewed_by = p_reviewer_id,
        reviewed_at = v_now
    WHERE id = p_topup_id AND status = 'pending';

    INSERT INTO public.notifications(user_id, type, title, body)
    VALUES (
      v_req.rider_id,
      'payment'::public.notif_type,
      '❌ คำขอเติมเครดิตไม่ผ่านการอนุมัติ',
      'คำขอ ' || v_req.request_code || ' (฿' || to_char(v_req.amount, 'FM999,999,990.00') || ') ถูกปฏิเสธ: ' ||
        COALESCE(NULLIF(btrim(p_reject_reason), ''), 'กรุณาตรวจสอบสลิปและส่งใหม่อีกครั้ง')
    );

    RETURN jsonb_build_object('ok', true, 'id', p_topup_id, 'status', 'rejected');
  END IF;

  -- Atomic cross-table bank_trans_ref anti-replay lock
  v_ref := COALESCE(NULLIF(btrim(p_bank_trans_ref), ''), NULLIF(btrim(v_req.bank_trans_ref), ''));
  IF v_ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('slip_ref:' || v_ref));
    IF EXISTS (
      SELECT 1 FROM public.payments WHERE bank_trans_ref = v_ref AND status IN ('pending', 'paid')
    ) OR EXISTS (
      SELECT 1 FROM public.verified_standalone_slips WHERE bank_trans_ref = v_ref
    ) OR EXISTS (
      SELECT 1 FROM public.rider_credit_topup_requests WHERE bank_trans_ref = v_ref AND status = 'approved' AND id <> p_topup_id
    ) THEN
      RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'สลิปอ้างอิงนี้ถูกใช้งานไปแล้วในระบบ');
    END IF;
  END IF;

  v_credit_amt := ROUND(GREATEST(0, COALESCE(v_req.amount, 0)), 2);

  UPDATE public.rider_credit_topup_requests
  SET status = 'approved',
      bank_trans_ref = COALESCE(v_ref, v_req.bank_trans_ref),
      reviewed_by = p_reviewer_id,
      reviewed_at = v_now
  WHERE id = p_topup_id AND status = 'pending';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกอนุมัติไปแล้ว');
  END IF;

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since, updated_at)
  VALUES (v_req.rider_id, v_credit_amt, NULL, v_now)
  ON CONFLICT (rider_id) DO UPDATE
    SET balance = ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2),
        negative_since = CASE
          WHEN ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2) >= 0 THEN NULL
          ELSE public.rider_wallet_accounts.negative_since
        END,
        updated_at = v_now
  RETURNING balance INTO v_next_bal;

  INSERT INTO public.rider_wallet_transactions (
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  ) VALUES (
    v_req.rider_id,
    NULL,
    'wallet_topup',
    v_credit_amt,
    v_next_bal,
    'เติมเครดิตรับงานผ่านพร้อมเพย์ (' || v_req.request_code || ')' ||
      CASE WHEN v_ref IS NOT NULL THEN ' อ้างอิง ' || v_ref ELSE '' END,
    p_reviewer_id,
    v_req.request_code
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.rider_credit_topup_requests
  SET wallet_tx_id = v_tx_id
  WHERE id = p_topup_id;

  INSERT INTO public.notifications(user_id, type, title, body)
  VALUES (
    v_req.rider_id,
    'payment'::public.notif_type,
    '✅ เติมเครดิตสำเร็จ +฿' || to_char(v_credit_amt, 'FM999,999,990.00'),
    'คำขอ ' || v_req.request_code || ' ได้รับอนุมัติแล้ว ยอดเครดิตรับงานคงเหลือ ฿' || to_char(v_next_bal, 'FM999,999,990.00')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_topup_id,
    'status', 'approved',
    'newCreditBalance', v_next_bal,
    'walletTxId', v_tx_id
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_service_approve_rider_topup(bigint, text, bigint, text, text) FROM PUBLIC, anon, authenticated;

-- 3. P0-2: Server-Side Anti-Fraud Gates on Rule #26 No-Show Return (fn_rider_complete_no_show_return)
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
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_verified boolean := false;
  v_user_status public.user_status;
  v_o public.orders%ROWTYPE;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_dist_km numeric;
  v_photo text := btrim(COALESCE(p_return_photo_url, ''));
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

  SELECT u.status, rp.is_verified
    INTO v_user_status, v_verified
  FROM public.users u
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid();
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR COALESCE(v_verified, false) = false THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'ไม่พบรหัสออเดอร์' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_call_count, 0) < 3 OR COALESCE(p_waited_seconds, 0) < 600 THEN
    RAISE EXCEPTION 'ต้องโทรหาลูกค้าอย่างน้อย 3 สายและรอ ณ จุดส่งครบ 10 นาที (600 วินาที)' USING ERRCODE = '22023';
  END IF;
  IF v_photo = '' OR (v_photo !~ '/storage/v1/object/(public|sign)/delivery-proofs/' AND v_photo !~ '^[0-9]+/') THEN
    RAISE EXCEPTION 'หลักฐานรูปคืนอาหารต้องอัปโหลดผ่านระบบถ่ายภาพของแอปเท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF p_rider_lat IS NULL OR p_rider_lng IS NULL
     OR NOT (p_rider_lat BETWEEN -90 AND 90)
     OR NOT (p_rider_lng BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'พิกัด GPS ไม่ถูกต้อง กรุณาเปิด GPS จริงก่อนทำรายการ' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND rider_id = v_me
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ' USING ERRCODE = '42501';
  END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่สามารถทำรายการคืนสินค้าได้' USING ERRCODE = '22023';
  END IF;

  -- Server-clock 10-minute wait enforcement (cannot be spoofed by client timer)
  IF now() < COALESCE(v_o.picked_up_at, v_o.placed_at) + interval '10 minutes' THEN
    RAISE EXCEPTION 'ต้องรอครบ 10 นาทีจริงนับจากเวลารับอาหารก่อนจึงจะส่งคืนร้านและเบิกเคลมได้' USING ERRCODE = '22023';
  END IF;

  -- Prevent duplicate no-show claims on the same order
  IF EXISTS (
    SELECT 1 FROM public.platform_claim_payouts
    WHERE order_id = v_o.id AND claim_type = 'no_show_return_shop'
  ) THEN
    RAISE EXCEPTION 'ออเดอร์นี้บันทึกการเคลมไปแล้ว' USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(v_o.pickup_lat, mp.lat), COALESCE(v_o.pickup_lng, mp.lng)
    INTO v_shop_lat, v_shop_lng
  FROM public.merchant_profiles mp
  WHERE mp.user_id = v_o.merchant_id;

  IF v_shop_lat IS NULL OR v_shop_lng IS NULL THEN
    v_shop_lat := v_o.pickup_lat;
    v_shop_lng := v_o.pickup_lng;
  END IF;

  IF v_shop_lat IS NOT NULL AND v_shop_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_shop_lat, v_shop_lng, p_rider_lat::numeric, p_rider_lng::numeric);
    IF v_dist_km > 0.25 THEN
      RAISE EXCEPTION 'พิกัด GPS ของคุณยังไม่ถึงร้านค้า (ห่าง % กม. • ต้องอยู่ภายใน 250 เมตร)', round(v_dist_km, 2)
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_rider_fee := GREATEST(0, COALESCE(v_o.rider_payout, v_o.delivery_fee, 0))::numeric(12,2);

  IF v_o.payment_method = 'cash'::public.payment_method THEN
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
  v_reason := format(
    'ลูกค้าไม่รับสายครบ %s สาย และรอครบ %s นาที (GPS ถึงร้าน + รูปถ่ายยืนยันแล้ว • เลขเคลม %s)',
    p_call_count,
    GREATEST(10, floor(p_waited_seconds / 60.0)::int),
    v_claim_code
  );

  INSERT INTO public.platform_claim_payouts (
    claim_code, claim_date, order_id, order_no, claim_type, fault_party,
    payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
    merchant_id, merchant_food_payout_comp, customer_refund_amount, evidence_photo_url,
    reason, status, created_by
  ) VALUES (
    v_claim_code, (now() AT TIME ZONE 'Asia/Bangkok')::date, v_o.id, v_o.order_no, 'no_show_return_shop', 'customer',
    v_collected, v_me, v_rider_fee, v_rider_food,
    v_o.merchant_id, v_merchant_comp, 0, v_photo,
    v_reason, 'credited', v_me
  )
  RETURNING id INTO v_claim_id;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      return_shop_photo_url = v_photo,
      cancelled_by = v_me,
      cancelled_at = now(),
      gp_excluded = true,
      gp_exclusion_reason = 'Customer no-show return to shop',
      cancel_reason = v_reason
  WHERE id = v_o.id;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (
      order_id, account_code, entry_type, amount, description, created_by
    ) VALUES (
      v_o.id, 'platform_wallet', 'claim_payout', ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลมลูกค้าไม่รับของ (%s) ออเดอร์ #%s — ค่ารอบไรเดอร์ ฿%s / คืนทุนไรเดอร์ ฿%s / ค่าอาหารร้าน ฿%s',
        v_claim_code, COALESCE(v_o.order_no, v_o.id::text), v_rider_fee, v_rider_food, v_merchant_comp),
      v_me
    );
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 THEN
    PERFORM public.fn_notify(
      v_me, 'wallet', '💰 ได้รับเงินเคลม/ค่ารอบเข้ากระเป๋าแล้ว',
      format('ออเดอร์ #%s (%s): ค่ารอบ ฿%s + คืนทุนค่าอาหาร ฿%s รวม ฿%s เข้ากระเป๋าเงินแล้ว (ถอนได้พรุ่งนี้หลัง 00:00 น.)',
        COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_rider_fee, v_rider_food, ROUND(v_rider_fee + v_rider_food, 2)),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code)
    );
  END IF;

  IF v_merchant_comp > 0 AND v_o.merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_o.merchant_id, 'wallet', '💰 ชดเชยค่าอาหารเข้ากระเป๋าร้านแล้ว',
      format('ออเดอร์ #%s (%s): ลูกค้าไม่รับของ ระบบโอนค่าอาหารชดเชย ฿%s เข้ากระเป๋าร้านค้าเรียบร้อยแล้ว',
        COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_merchant_comp),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', v_claim_id,
    'claim_code', v_claim_code,
    'order_id', v_o.id,
    'rider_delivery_fee_comp', v_rider_fee,
    'rider_food_reimbursement', v_rider_food,
    'merchant_food_payout_comp', v_merchant_comp,
    'payment_collected_by_platform', v_collected,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$fn$;

-- 4. P1-3: Fix VAT-Registered Merchant Payout Calculation in trg_set_order_gp & fn_rider_set_status (+ Rule #36 Delivery Photo Gate)
CREATE OR REPLACE FUNCTION public.trg_set_order_gp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_rate NUMERIC;
  v_gp_base NUMERIC;
  v_merchant_gross NUMERIC;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(COALESCE(NEW.merchant_id, 0)::text));

  IF NEW.merchant_platform_fee IS NULL OR NEW.merchant_platform_fee = 0 THEN
    NEW.merchant_platform_fee := public.fn_merchant_platform_fee(NEW.subtotal);
  END IF;

  v_rate := public.fn_get_merchant_monthly_gp_rate(NEW.merchant_id, COALESCE(NEW.placed_at, NOW()));
  v_gp_base := COALESCE(NEW.pre_vat_subtotal, NEW.subtotal, 0);
  v_merchant_gross := CASE
    WHEN COALESCE(NEW.vat_enabled, false) AND COALESCE(NEW.vat_mode, 'exclusive') = 'exclusive'
      THEN COALESCE(NEW.subtotal, 0) + COALESCE(NEW.vat_amount, 0)
    ELSE COALESCE(NEW.subtotal, 0)
  END;

  NEW.gp_percent := v_rate;
  NEW.gp_amount  := ROUND(v_gp_base * v_rate / 100.0, 2);
  NEW.merchant_payout := GREATEST(0, ROUND(v_merchant_gross - NEW.gp_amount - COALESCE(NEW.merchant_platform_fee, 0), 2));

  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.fn_rider_set_status(
  p_order_id bigint,
  p_new order_status,
  p_photo_url text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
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

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES (
    v_o.customer_id, 'อัปเดตออเดอร์ ' || v_o.order_no,
    CASE p_new WHEN 'picked_up' THEN 'ไรเดอร์รับอาหารแล้ว กำลังไปส่ง'
      WHEN 'delivering' THEN 'ไรเดอร์กำลังเดินทางถึงคุณ'
      ELSE 'ส่งสำเร็จแล้ว ขอบคุณที่ใช้บริการ DUMRI' END,
    p_order_id
  );
END;
$fn$;

-- 5. P1-1: Admin Privilege Isolation on fn_admin_record_claim_payout & Partner Profile UPDATE Policies
CREATE OR REPLACE FUNCTION public.fn_admin_record_claim_payout(
  p_order_id bigint DEFAULT NULL::bigint,
  p_order_no text DEFAULT NULL::text,
  p_complaint_id bigint DEFAULT NULL::bigint,
  p_claim_type text DEFAULT 'wrong_or_damaged_food'::text,
  p_fault_party text DEFAULT 'platform'::text,
  p_rider_id bigint DEFAULT NULL::bigint,
  p_rider_delivery_fee_comp numeric DEFAULT 0,
  p_rider_food_reimbursement numeric DEFAULT 0,
  p_merchant_id bigint DEFAULT NULL::bigint,
  p_merchant_food_payout_comp numeric DEFAULT 0,
  p_customer_refund_amount numeric DEFAULT 0,
  p_payment_collected numeric DEFAULT 0,
  p_reason text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_admin_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_has_order boolean := false;
  v_order_id bigint := p_order_id;
  v_order_no text := NULLIF(btrim(COALESCE(p_order_no, '')), '');
  v_rider_id bigint := p_rider_id;
  v_merchant_id bigint := p_merchant_id;
  v_rider_fee numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_rider_delivery_fee_comp, 0)), 2);
  v_rider_food numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_rider_food_reimbursement, 0)), 2);
  v_merchant_comp numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_merchant_food_payout_comp, 0)), 2);
  v_cust_refund numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_customer_refund_amount, 0)), 2);
  v_collected numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_payment_collected, 0)), 2);
  v_total_payout numeric(12,2);
  v_net_impact numeric(12,2);
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_claim_id bigint;
  v_claim_code text;
  v_claim_type text := COALESCE(NULLIF(btrim(p_claim_type), ''), 'wrong_or_damaged_food');
  v_fault_party text := COALESCE(NULLIF(btrim(p_fault_party), ''), 'platform');
BEGIN
  IF auth.uid() IS NULL OR v_admin_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนทำรายการ' USING ERRCODE = '42501';
  END IF;

  -- Strictly block investor accounts from issuing financial claim payouts
  IF EXISTS (
    SELECT 1 FROM public.admin_profiles ap
    WHERE ap.user_id = v_admin_id AND ap.sub_role = 'investor'
  ) THEN
    RAISE EXCEPTION 'บัญชีผู้ถือหุ้นไม่มีสิทธิ์สั่งจ่ายเงินเคลมหรือชดเชย' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.fn_is_admin()
    OR public.fn_has_admin_permission('refunds.resolve')
    OR public.fn_has_admin_permission('complaints.manage')
  ) THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์บันทึกการจ่ายเคลมหรือชดเชยพาร์ทเนอร์' USING ERRCODE = '42501';
  END IF;

  IF length(v_reason) < 3 OR length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการจ่ายเคลม 3–1,000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF v_claim_type NOT IN ('no_show_return_shop','wrong_or_damaged_food','rider_fault_comp','merchant_fault_comp','platform_goodwill','mart_fraud_comp','other_claim') THEN
    RAISE EXCEPTION 'ประเภทการเคลมไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_fault_party NOT IN ('customer','merchant','rider','platform','shared') THEN
    RAISE EXCEPTION 'ผู้รับผิดชอบไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_rider_fee > 50000 OR v_rider_food > 50000 OR v_merchant_comp > 50000 OR v_cust_refund > 50000 OR v_collected > 100000 THEN
    RAISE EXCEPTION 'ยอดเงินเกินขอบเขตที่ระบบอนุญาตต่อรายการ' USING ERRCODE = '22023';
  END IF;

  v_total_payout := ROUND(v_rider_fee + v_rider_food + v_merchant_comp + v_cust_refund, 2);
  IF v_total_payout <= 0 THEN
    RAISE EXCEPTION 'ยอดเงินจ่ายเคลมรวมต้องมากกว่า 0 บาท' USING ERRCODE = '22023';
  END IF;

  IF v_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id;
    v_has_order := FOUND;
  ELSIF v_order_no IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE order_no = v_order_no LIMIT 1;
    v_has_order := FOUND;
  END IF;

  -- Non-Super-Admin staff may ONLY issue order-linked claims <= 500 baht
  IF NOT public.fn_is_admin() AND (NOT v_has_order OR v_total_payout > 500) THEN
    RAISE EXCEPTION 'การจ่ายเคลมเกิน 500 บาทหรือไม่มีหมายเลขออเดอร์อ้างอิง สงวนสิทธิ์เฉพาะ Super Admin เท่านั้น' USING ERRCODE = '42501';
  END IF;

  IF v_has_order THEN
    v_order_id := v_order.id;
    v_order_no := COALESCE(v_order_no, v_order.order_no);
    v_rider_id := COALESCE(v_rider_id, v_order.rider_id);
    v_merchant_id := COALESCE(v_merchant_id, v_order.merchant_id);
  END IF;

  v_net_impact := ROUND(v_collected - v_total_payout, 2);
  v_claim_code := 'CLM-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  INSERT INTO public.platform_claim_payouts (
    claim_code, claim_date, order_id, order_no, complaint_id, claim_type, fault_party,
    payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
    merchant_id, merchant_food_payout_comp, customer_refund_amount, reason, status, created_by
  ) VALUES (
    v_claim_code, (now() AT TIME ZONE 'Asia/Bangkok')::date, v_order_id, v_order_no, p_complaint_id, v_claim_type, v_fault_party,
    v_collected, v_rider_id, v_rider_fee, v_rider_food,
    v_merchant_id, v_merchant_comp, v_cust_refund, v_reason, 'credited', v_admin_id
  )
  RETURNING id INTO v_claim_id;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (
      order_id, account_code, entry_type, amount, description, created_by
    ) VALUES (
      v_order_id, 'platform_wallet', 'claim_payout', ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลม/เยียวยา (%s) %s — %s', v_claim_code, COALESCE(v_order_no, 'ไม่ระบุออเดอร์'), v_reason),
      v_admin_id
    );
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 AND v_rider_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_rider_id, 'wallet', '💰 ได้รับเงินชดเชย/เคลมเข้ากระเป๋า',
      format('เลขเคลม %s: ค่ารอบ ฿%s + คืนทุน ฿%s (%s)', v_claim_code, v_rider_fee, v_rider_food, v_reason),
      jsonb_build_object('claim_id', v_claim_id, 'claim_code', v_claim_code)
    );
  END IF;

  IF v_merchant_comp > 0 AND v_merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_merchant_id, 'wallet', '💰 ได้รับค่าอาหารชดเชย/เคลมเข้ากระเป๋าร้าน',
      format('เลขเคลม %s: ยอดชดเชย ฿%s (%s)', v_claim_code, v_merchant_comp, v_reason),
      jsonb_build_object('claim_id', v_claim_id, 'claim_code', v_claim_code)
    );
  END IF;

  PERFORM public.fn_log(
    'CLAIM_PAYOUT_RECORDED', 'claim_payout', v_claim_id,
    format('%s | %s | Payout=฿%s | NetImpact=฿%s | %s', v_claim_code, v_claim_type, v_total_payout, v_net_impact, v_reason)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_claim_id,
    'claim_code', v_claim_code,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$fn$;

-- Restrict direct table UPDATE on merchant_profiles & rider_profiles to Super Admin only (staff admins use audited RPCs)
DROP POLICY IF EXISTS "แอดมินแก้ไขโปรไฟล์ร้า" ON public.merchant_profiles;
CREATE POLICY "แอดมินแก้ไขโปรไฟล์ร้า" ON public.merchant_profiles
  FOR UPDATE TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

DROP POLICY IF EXISTS "admin_update_rider_profiles" ON public.rider_profiles;
CREATE POLICY "admin_update_rider_profiles" ON public.rider_profiles
  FOR UPDATE TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

-- 6. P1-5: Close Rule #26 Ban & Cash-Probation Evasion via fn_update_my_profile + fn_ban_customer_phone
CREATE OR REPLACE FUNCTION public.fn_ban_customer_phone(
  p_phone text,
  p_order_no text DEFAULT NULL::text,
  p_reason text DEFAULT NULL::text,
  p_order_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_admin_mgr boolean := public.fn_can_manage_phone_bans();
  v_actor_name text := 'ระบบอัตโนมัติ';
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_order_contact_norm text := '';
  v_order_cust_norm text := '';
  v_order_no_actual text := NULL;
  v_reason text := btrim(COALESCE(p_reason, 'ไม่รับสายครบ 3 สายและไม่มารับสินค้า'));
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนทำรายการ' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin_mgr THEN
    IF p_order_id IS NULL THEN
      RAISE EXCEPTION 'กรุณาระบุรหัสออเดอร์ที่ได้รับมอบหมายเพื่อดำเนินการแบน' USING ERRCODE = '42501';
    END IF;

    SELECT
      public.fn_normalize_thai_phone(o.contact_phone),
      public.fn_normalize_thai_phone(cu.phone),
      o.order_no
      INTO v_order_contact_norm, v_order_cust_norm, v_order_no_actual
    FROM public.orders o
    JOIN public.users ru ON ru.id = v_me
    LEFT JOIN public.users cu ON cu.id = o.customer_id
    WHERE o.id = p_order_id
      AND o.rider_id = v_me
      AND ru.role = 'rider'::public.user_role
      AND ru.status = 'active'::public.user_status
      AND o.status IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'cancelled'::public.order_status);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ไม่มีสิทธิ์ระงับเบอร์โทรนี้ (เฉพาะแอดมินหรือไรเดอร์ผู้รับผิดชอบออเดอร์เท่านั้น)'
        USING ERRCODE = '42501';
    END IF;

    IF v_norm = '' OR (v_norm <> v_order_contact_norm AND v_norm <> v_order_cust_norm) THEN
      RAISE EXCEPTION 'เบอร์โทรที่ระบุไม่ตรงกับเบอร์ลูกค้าของออเดอร์นี้ (ป้องกันการแบนผิดบุคคล)'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF length(v_norm) < 9 OR length(v_norm) > 10 THEN
    RAISE EXCEPTION 'กรุณาระบุเบอร์โทรศัพท์ให้ถูกต้อง (9–10 หลัก)' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการแบนอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), v_actor_name)
    INTO v_actor_name
  FROM public.users
  WHERE id = v_me;

  INSERT INTO public.banned_phones (
    normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
    last_order_no, last_reason, banned_at, banned_by_admin_id, banned_by_name,
    unbanned_at, unbanned_by_admin_id, unbanned_by_name, unban_reason, updated_at
  ) VALUES (
    v_norm, btrim(p_phone), true, false, 1,
    COALESCE(v_order_no_actual, NULLIF(btrim(COALESCE(p_order_no, '')), '')), v_reason, now(),
    CASE WHEN v_is_admin_mgr THEN v_me ELSE NULL END, v_actor_name,
    NULL, NULL, NULL, NULL, now()
  )
  ON CONFLICT (normalized_phone) DO UPDATE SET
    display_phone = EXCLUDED.display_phone,
    is_banned = true,
    ban_count = public.banned_phones.ban_count + 1,
    last_order_no = COALESCE(EXCLUDED.last_order_no, public.banned_phones.last_order_no),
    last_reason = EXCLUDED.last_reason,
    banned_at = now(),
    banned_by_admin_id = EXCLUDED.banned_by_admin_id,
    banned_by_name = EXCLUDED.banned_by_name,
    unbanned_at = NULL,
    unbanned_by_admin_id = NULL,
    unbanned_by_name = NULL,
    unban_reason = NULL,
    updated_at = now()
  RETURNING * INTO v_rec;

  -- Also mark matching customer accounts as blacklisted so changing phone cannot bypass ban
  UPDATE public.customer_profiles
  SET is_blacklisted = true
  WHERE user_id IN (
    SELECT id FROM public.users WHERE public.fn_normalize_thai_phone(phone) = v_norm
  );

  INSERT INTO public.banned_phone_audit_logs (
    action, normalized_phone, display_phone, order_no, reason,
    acted_by_admin_id, acted_by_name
  ) VALUES (
    'ban', v_norm, v_rec.display_phone, v_rec.last_order_no, v_reason,
    CASE WHEN v_is_admin_mgr THEN v_me ELSE NULL END, v_actor_name
  );

  RETURN jsonb_build_object(
    'ok', true,
    'normalized_phone', v_rec.normalized_phone,
    'display_phone', v_rec.display_phone,
    'is_banned', v_rec.is_banned,
    'ban_count', v_rec.ban_count
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.fn_update_my_profile(
  p_full_name text,
  p_phone text,
  p_email text DEFAULT NULL::text,
  p_avatar_url text DEFAULT NULL::text
)
RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, avatar_url text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_full_name text := btrim(p_full_name);
  v_phone text := btrim(p_phone);
  v_email text := NULLIF(btrim(p_email), '');
  v_avatar text := NULLIF(btrim(p_avatar_url), '');
  v_old_phone text;
  v_old_norm text;
  v_new_norm text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแก้ไขโปรไฟล์' USING ERRCODE = '42501';
  END IF;

  IF v_full_name IS NULL OR length(v_full_name) < 2 OR length(v_full_name) > 120 THEN
    RAISE EXCEPTION 'ชื่อต้องมีความยาว 2–120 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF v_phone IS NULL OR length(v_phone) < 9 OR length(v_phone) > 20 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  IF v_email IS NOT NULL AND
     (length(v_email) > 254 OR v_email !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$') THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  IF v_avatar IS NOT NULL AND length(v_avatar) > 1000 THEN
    RAISE EXCEPTION 'ลิงก์รูปโปรไฟล์ยาวเกินกำหนด' USING ERRCODE = '22023';
  END IF;

  SELECT u.phone INTO v_old_phone FROM public.users u WHERE u.auth_uid = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ที่เชื่อมกับบัญชีนี้' USING ERRCODE = 'P0002';
  END IF;

  v_old_norm := public.fn_normalize_thai_phone(COALESCE(v_old_phone, ''));
  v_new_norm := public.fn_normalize_thai_phone(v_phone);

  -- Block phone change if current or target phone is banned or under cash_restricted probation
  IF v_old_norm <> '' AND v_new_norm <> v_old_norm THEN
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.normalized_phone IN (v_old_norm, v_new_norm)
        AND (bp.is_banned = true OR bp.cash_restricted = true)
    ) THEN
      RAISE EXCEPTION 'ไม่สามารถเปลี่ยนเบอร์โทรศัพท์ได้เนื่องจากบัญชีอยู่ภายใต้ข้อจำกัดของระบบ กรุณาติดต่อแอดมิน'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN QUERY
  UPDATE public.users u
  SET full_name = v_full_name,
      phone = v_phone,
      email = v_email,
      avatar_url = v_avatar,
      updated_at = now()
  WHERE u.auth_uid = auth.uid()
  RETURNING u.id, u.full_name, u.phone, u.email, u.avatar_url;
END;
$fn$;

-- 7. P1-6: Make fn_owner_revoke_admin idempotent for already-suspended admins/investors
CREATE OR REPLACE FUNCTION public.fn_owner_revoke_admin(p_user_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_old_permissions jsonb;
BEGIN
  IF p_user_id IS NULL OR p_user_id = v_owner OR p_user_id = 1 THEN
    RAISE EXCEPTION 'ไม่สามารถถอดสิทธิ์เจ้าของระบบได้' USING ERRCODE = '42501';
  END IF;

  SELECT permissions INTO v_old_permissions
  FROM public.admin_profiles
  WHERE user_id = p_user_id AND admin_level <> 'owner'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบข้อมูลบัญชีแอดมินหรือผู้ถือหุ้นนี้' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.admin_profiles SET is_active = false WHERE user_id = p_user_id;
  UPDATE public.users
  SET role = 'customer'::public.user_role,
      status = 'active'::public.user_status,
      updated_at = now()
  WHERE id = p_user_id AND role = 'admin'::public.user_role;

  INSERT INTO public.admin_access_audit(actor_id, target_user_id, action, old_permissions, new_permissions)
  VALUES (v_owner, p_user_id, 'ADMIN_REVOKED', v_old_permissions, NULL);
END;
$fn$;

-- 8. P1-4: Auto-expire stale unpaid `pending_payment` orders (> 20 min, no payment submitted) & restore menu stock
CREATE OR REPLACE FUNCTION public.fn_expire_stale_pending_payment_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_ord record;
  v_items jsonb;
  v_expired_count integer := 0;
BEGIN
  FOR v_ord IN
    SELECT o.id
    FROM public.orders o
    WHERE o.status = 'pending_payment'::public.order_status
      AND o.payment_status = 'unpaid'::public.payment_status
      AND o.placed_at < now() - interval '20 minutes'
      AND NOT EXISTS (
        SELECT 1 FROM public.payments p
        WHERE p.order_id = o.id AND p.status IN ('pending', 'paid')
      )
    ORDER BY o.placed_at ASC
    LIMIT 50
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET status = 'cancelled'::public.order_status,
        cancelled_at = now(),
        cancel_reason = 'หมดเวลาชำระเงินอัตโนมัติ (เกิน 20 นาที)'
    WHERE id = v_ord.id
      AND status = 'pending_payment'::public.order_status;

    IF FOUND THEN
      SELECT COALESCE(
        jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)),
        '[]'::jsonb
      )
      INTO v_items
      FROM public.order_items oi
      WHERE oi.order_id = v_ord.id AND oi.item_id IS NOT NULL AND oi.quantity > 0;

      IF jsonb_array_length(v_items) > 0 THEN
        PERFORM public.fn_restore_menu_item_stock(v_items);
      END IF;
      v_expired_count := v_expired_count + 1;
    END IF;
  END LOOP;

  RETURN v_expired_count;
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_expire_stale_pending_payment_orders() FROM PUBLIC, anon, authenticated;

DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'dumri-expire-pending-payments-5m') THEN
    PERFORM cron.unschedule('dumri-expire-pending-payments-5m');
  END IF;

  PERFORM cron.schedule(
    'dumri-expire-pending-payments-5m',
    '*/5 * * * *',
    $job$SELECT public.fn_expire_stale_pending_payment_orders();$job$
  );
END $outer$;

-- 9. P1-8: Hot Foreign Key Performance Indexes
CREATE INDEX IF NOT EXISTS idx_orders_merchant_promo
  ON public.orders (merchant_promotion_id)
  WHERE merchant_promotion_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_order_chat_sender
  ON public.order_chat_messages (sender_user_id);

CREATE INDEX IF NOT EXISTS idx_sos_incidents_reporter
  ON public.sos_incidents (reporter_user_id);

CREATE INDEX IF NOT EXISTS idx_app_usage_user
  ON public.app_usage_daily_active (user_id);

CREATE INDEX IF NOT EXISTS idx_laundry_orders_leg1_rider
  ON public.laundry_orders (leg1_rider_id)
  WHERE leg1_rider_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_laundry_orders_leg2_rider
  ON public.laundry_orders (leg2_rider_id)
  WHERE leg2_rider_id IS NOT NULL;
