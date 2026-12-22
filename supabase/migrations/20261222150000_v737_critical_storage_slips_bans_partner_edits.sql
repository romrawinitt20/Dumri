-- ============================================================================
-- DUMRI v7.37 — Critical Audit Fixes (Storage RLS, Cross-Service Slip Replay,
-- Rule #26 Phone Bans & Probation Lock, Cross-Device Partner Change Requests)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. CRITICAL #1: Storage `delivery-proofs` RLS
--    - Allow active customer, merchant, and rider to upload/update strictly
--      under their own `<user_id>/...` folder (chat, complaints, laundry, proof)
--    - Remove unauthenticated `FOR SELECT TO public` directory-enumeration
--      policy while keeping direct `/object/public/delivery-proofs/...` rendering
-- ----------------------------------------------------------------------------
ALTER POLICY "Public Access Delivery Proofs"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'delivery-proofs'::text
    AND auth.uid() IS NOT NULL
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_is_admin()
      OR public.fn_has_admin_permission('complaints.manage'::text)
      OR public.fn_has_admin_permission('finance.read'::text)
    )
  );

ALTER POLICY "Public Insert Delivery Proofs"
  ON storage.objects
  TO authenticated
  WITH CHECK (
    bucket_id = 'delivery-proofs'::text
    AND auth.uid() IS NOT NULL
    AND (
      public.fn_is_admin()
      OR (
        public.fn_my_role() IN ('customer'::public.user_role, 'merchant'::public.user_role, 'rider'::public.user_role)
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  );

ALTER POLICY "Users and admins update delivery proofs"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'delivery-proofs'::text
    AND auth.uid() IS NOT NULL
    AND (
      public.fn_is_admin()
      OR (
        public.fn_my_role() IN ('customer'::public.user_role, 'merchant'::public.user_role, 'rider'::public.user_role)
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  )
  WITH CHECK (
    bucket_id = 'delivery-proofs'::text
    AND auth.uid() IS NOT NULL
    AND (
      public.fn_is_admin()
      OR (
        public.fn_my_role() IN ('customer'::public.user_role, 'merchant'::public.user_role, 'rider'::public.user_role)
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 2. CRITICAL #3: Unified Cross-Service PromptPay Slip Replay Guard
--    Locks & verifies uniqueness of `slip_hash` and `bank_trans_ref` across:
--    `payments`, `rider_credit_topup_requests`, and `verified_standalone_slips`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_assert_slip_not_replayed(
  p_slip_hash text,
  p_bank_trans_ref text,
  p_exclude_table text DEFAULT NULL,
  p_exclude_id bigint DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_hash text := NULLIF(btrim(COALESCE(p_slip_hash, '')), '');
  v_ref text := NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), '');
  v_ex_tbl text := COALESCE(p_exclude_table, '');
  v_ex_id bigint := COALESCE(p_exclude_id, -1);
BEGIN
  IF v_hash IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('slip_hash:' || v_hash));

    IF EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.slip_hash = v_hash
        AND p.status IN ('pending', 'paid')
        AND NOT (v_ex_tbl = 'payments' AND p.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.rider_credit_topup_requests r
      WHERE r.slip_hash = v_hash
        AND r.status IN ('pending', 'approved')
        AND NOT (v_ex_tbl = 'rider_credit_topup_requests' AND r.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.verified_standalone_slips s
      WHERE s.slip_hash = v_hash
        AND NOT (v_ex_tbl = 'verified_standalone_slips' AND s.id = v_ex_id)
    ) THEN
      RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำข้ามรายการในระบบ กรุณาแนบสลิปโอนเงินฉบับจริงใบใหม่'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('slip_ref:' || v_ref));

    IF EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.bank_trans_ref = v_ref
        AND p.status IN ('pending', 'paid')
        AND NOT (v_ex_tbl = 'payments' AND p.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.rider_credit_topup_requests r
      WHERE r.bank_trans_ref = v_ref
        AND r.status IN ('pending', 'approved')
        AND NOT (v_ex_tbl = 'rider_credit_topup_requests' AND r.id = v_ex_id)
    ) OR EXISTS (
      SELECT 1 FROM public.verified_standalone_slips s
      WHERE s.bank_trans_ref = v_ref
        AND NOT (v_ex_tbl = 'verified_standalone_slips' AND s.id = v_ex_id)
    ) THEN
      RAISE EXCEPTION 'ตรวจพบการใช้รหัสอ้างอิงสลิปธนาคารซ้ำข้ามรายการในระบบ'
        USING ERRCODE = '23505';
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_assert_slip_not_replayed(text, text, text, bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_submit_payment(
  p_order_id bigint,
  p_method public.payment_method,
  p_slip_url text,
  p_slip_hash text,
  p_bank_trans_ref text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_payment_id bigint;
  v_slip text := btrim(COALESCE(p_slip_url, ''));
  v_slip_hash text := NULLIF(btrim(COALESCE(p_slip_hash, '')), '');
  v_trans_ref text := NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), '');
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_method IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการชำระเงินไม่ครบ' USING ERRCODE = '22023';
  END IF;
  IF p_method NOT IN ('transfer'::public.payment_method, 'promptpay'::public.payment_method) THEN
    RAISE EXCEPTION 'ขณะนี้รองรับการส่งหลักฐานโอนเงินหรือพร้อมเพย์เท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF length(v_slip) < 5 OR length(v_slip) > 500 THEN
    RAISE EXCEPTION 'กรุณาแนบหลักฐานการชำระเงินที่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_slip_hash IS NULL OR length(v_slip_hash) < 16 THEN
    RAISE EXCEPTION 'ไม่พบรหัสตรวจสอบความถูกต้องของรูปสลิป กรุณาเลือกรูปสลิปใหม่อีกครั้ง' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;
  IF v_o.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่รองรับการส่งหลักฐานชำระเงิน';
  END IF;
  IF v_o.payment_method IS DISTINCT FROM p_method THEN
    RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์';
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ชำระครบแล้ว';
  END IF;

  IF v_o.payment_plan = 'deposit' THEN
    IF EXISTS (SELECT 1 FROM public.payments WHERE order_id = p_order_id AND payment_part = 'deposit' AND status = 'paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount / 2, 2), 2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount / 2, 2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount, 2);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments
    WHERE order_id = p_order_id AND payment_part = v_part AND status IN ('pending', 'paid')
  ) THEN
    RAISE EXCEPTION 'งวดนี้มีรายการชำระเงินที่กำลังตรวจสอบหรือชำระแล้ว';
  END IF;

  IF v_slip !~ ('^' || v_me::text || '/' || p_order_id::text || '/[^/]+$') THEN
    RAISE EXCEPTION 'ตำแหน่งไฟล์หลักฐานไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id = 'payment-slips' AND so.name = v_slip) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์หลักฐานในระบบ กรุณาอัปโหลดใหม่' USING ERRCODE = '22023';
  END IF;

  -- Cross-table slip replay check across payments, rider_credit_topup_requests, and verified_standalone_slips
  PERFORM public.fn_assert_slip_not_replayed(v_slip_hash, v_trans_ref, NULL, NULL);

  BEGIN
    INSERT INTO public.payments (order_id, method, amount, status, slip_url, payment_part, slip_hash, bank_trans_ref)
    VALUES (p_order_id, p_method, v_amount, 'pending', v_slip, v_part, v_slip_hash, v_trans_ref)
    RETURNING id INTO v_payment_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำกับรายการอื่น ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ กรุณาแนบสลิปโอนเงินฉบับจริง'
      USING ERRCODE = '23505';
  END;

  PERFORM public.fn_notify_active_admins(
    'payments.verify',
    'payment'::public.notif_type,
    '🧾 มีสลิปรอตรวจสอบยอด',
    'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || ' ยอด ฿' || round(v_amount)::text || ' รอแอดมินยืนยันสลิป',
    p_order_id,
    jsonb_build_object(
      'event', 'admin_pending_slip',
      'order_id', p_order_id,
      'payment_id', v_payment_id,
      'amount', v_amount,
      'action_url', '/(admin)/verify?tab=slips',
      'target_app_variant', 'admin'
    )
  );

  PERFORM public.fn_log(
    'SUBMIT_PAYMENT',
    'payment',
    v_payment_id,
    'ส่งหลักฐานงวด ' || v_part || ' สำหรับออเดอร์ ' || COALESCE(v_o.order_no, p_order_id::text)
  );
  RETURN v_payment_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_submit_payment(bigint, public.payment_method, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_submit_payment(bigint, public.payment_method, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_payment(p_payment_id bigint, p_ok boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('payments.verify');
  v_payment public.payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_order_no text;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE='42501'; END IF;
  IF p_payment_id IS NULL OR p_ok IS NULL THEN RAISE EXCEPTION 'ข้อมูลตรวจสอบการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงิน'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id=v_payment.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ที่ผูกกับรายการชำระเงิน'; END IF;
  IF v_payment.status <> 'pending' THEN RAISE EXCEPTION 'รายการชำระเงินนี้ถูกตรวจสอบไปแล้ว'; END IF;
  v_order_no := COALESCE(v_order.order_no, '#' || v_order.id::text);

  IF p_ok THEN
    IF v_order.status IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status,'delivered'::public.order_status) THEN
      RAISE EXCEPTION 'ไม่สามารถยืนยันการชำระเงินของออเดอร์ที่ยกเลิก ร้านปฏิเสธ หรือส่งสำเร็จแล้ว';
    END IF;
    IF v_order.payment_method='cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์เงินสดไม่ควรยืนยันผ่านรายการโอนเงิน'; END IF;
    IF v_payment.method IS DISTINCT FROM v_order.payment_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
    IF v_order.payment_status <> 'unpaid'::public.payment_status THEN RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์ไม่ใช่รอชำระ'; END IF;

    -- Prevent cross-service slip replay right before marking paid
    PERFORM public.fn_assert_slip_not_replayed(v_payment.slip_hash, v_payment.bank_trans_ref, 'payments', p_payment_id);

    IF v_payment.payment_part='full' THEN
      IF round(v_payment.amount,2)<>round(v_order.total_amount,2) OR v_order.payment_plan<>'full' THEN RAISE EXCEPTION 'ยอดชำระหรือแผนการชำระเงินไม่ตรงกับออเดอร์'; END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status, status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END WHERE id=v_order.id;
    ELSIF v_payment.payment_part='deposit' THEN
      IF v_order.payment_plan<>'deposit' OR round(v_payment.amount,2)<>round(v_order.total_amount/2,2) THEN RAISE EXCEPTION 'ยอดมัดจำไม่ตรงกับออเดอร์'; END IF;
      IF EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN RAISE EXCEPTION 'ออเดอร์นี้ชำระมัดจำแล้ว'; END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
    ELSIF v_payment.payment_part='balance' THEN
      IF v_order.payment_plan<>'deposit' OR round(v_payment.amount,2)<>round(v_order.total_amount - round(v_order.total_amount/2,2),2) OR NOT EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ยอดคงเหลือไม่ถูกต้อง หรือยังไม่ยืนยันมัดจำ';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status, status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END WHERE id=v_order.id;
    ELSE
      RAISE EXCEPTION 'ประเภทการชำระเงินไม่ถูกต้อง';
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_order.customer_id, 'payment'::public.notif_type, '✅ แอดมินยืนยันยอดโอนแล้ว',
      'ออเดอร์ ' || v_order_no || ' ยอด ฿' || round(v_payment.amount, 2)::text || ' ยืนยันการชำระเงินเรียบร้อย ระบบส่งออเดอร์ให้ร้านแล้ว',
      v_order.id, jsonb_build_object('event', 'payment_approved', 'order_id', v_order.id, 'order_no', v_order.order_no, 'target_app_variant', 'customer'));
  ELSE
    UPDATE public.payments SET status='rejected',verified_by=v_me,paid_at=NULL WHERE id=p_payment_id;
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_order.customer_id, 'payment'::public.notif_type, '❌ สลิปโอนเงินไม่ผ่านการตรวจสอบ',
      'ออเดอร์ ' || v_order_no || ' กรุณาตรวจสอบยอดโอนและแนบหลักฐานสลิปโอนเงินใหม่อีกครั้ง',
      v_order.id, jsonb_build_object('event', 'payment_rejected', 'order_id', v_order.id, 'order_no', v_order.order_no, 'target_app_variant', 'customer'));
  END IF;

  PERFORM public.fn_log(CASE WHEN p_ok THEN 'VERIFY_PAYMENT' ELSE 'REJECT_PAYMENT' END, 'payment', p_payment_id, 'ออเดอร์ ID '||v_order.id||' งวด '||v_payment.payment_part);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_verify_payment(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_verify_payment(bigint, boolean) TO authenticated;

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
SET search_path TO 'pg_catalog', 'public'
AS $function$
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

  SELECT * INTO v_req FROM public.rider_credit_topup_requests WHERE id = p_topup_id FOR UPDATE;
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

    INSERT INTO public.notifications(user_id, type, title, body, data)
    VALUES (
      v_req.rider_id,
      'payment'::public.notif_type,
      '❌ คำขอเติมเงินรับงานไม่ผ่านการอนุมัติ',
      'คำขอ ' || v_req.request_code || ' (฿' || to_char(v_req.amount, 'FM999,999,990.00') || ') ถูกปฏิเสธ: ' ||
        COALESCE(NULLIF(btrim(p_reject_reason), ''), 'กรุณาตรวจสอบสลิปและส่งใหม่อีกครั้ง'),
      jsonb_build_object(
        'event', 'rider_topup_rejected',
        'topup_id', p_topup_id,
        'request_code', v_req.request_code,
        'target_app_variant', 'rider'
      )
    );
    RETURN jsonb_build_object('ok', true, 'id', p_topup_id, 'status', 'rejected');
  END IF;

  v_ref := COALESCE(NULLIF(btrim(p_bank_trans_ref), ''), NULLIF(btrim(v_req.bank_trans_ref), ''));
  BEGIN
    PERFORM public.fn_assert_slip_not_replayed(v_req.slip_hash, v_ref, 'rider_credit_topup_requests', p_topup_id);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', SQLERRM);
  END;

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
        negative_since = CASE WHEN ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2) >= 0 THEN NULL ELSE public.rider_wallet_accounts.negative_since END,
        updated_at = v_now
  RETURNING balance INTO v_next_bal;

  INSERT INTO public.rider_wallet_transactions (rider_id, order_id, transaction_type, amount, balance_after, description, created_by, external_reference)
  VALUES (
    v_req.rider_id, NULL, 'wallet_topup', v_credit_amt, v_next_bal,
    'เติมเงินรับงานผ่านพร้อมเพย์ (' || v_req.request_code || ')' || CASE WHEN v_ref IS NOT NULL THEN ' อ้างอิง ' || v_ref ELSE '' END,
    p_reviewer_id, v_req.request_code
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.rider_credit_topup_requests SET wallet_tx_id = v_tx_id WHERE id = p_topup_id;

  INSERT INTO public.notifications(user_id, type, title, body, data)
  VALUES (
    v_req.rider_id,
    'payment'::public.notif_type,
    '✅ เติมเงินรับงานสำเร็จ +฿' || to_char(v_credit_amt, 'FM999,999,990.00'),
    'คำขอ ' || v_req.request_code || ' ได้รับอนุมัติแล้ว ยอดคงเหลือ ฿' || to_char(v_next_bal, 'FM999,999,990.00'),
    jsonb_build_object(
      'event', 'rider_topup_approved',
      'topup_id', p_topup_id,
      'request_code', v_req.request_code,
      'new_balance', v_next_bal,
      'target_app_variant', 'rider'
    )
  );

  RETURN jsonb_build_object('ok', true, 'id', p_topup_id, 'status', 'approved', 'newCreditBalance', v_next_bal, 'walletTxId', v_tx_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_approve_rider_topup(bigint, text, bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_service_approve_rider_topup(bigint, text, bigint, text, text) TO service_role;

-- ----------------------------------------------------------------------------
-- 3. CRITICAL #4: Rule #26 Phone Blacklist RBAC, Cross-Device Listing RPC &
--    PostgreSQL Trigger Guard Blocking Direct `users.phone` Probation Bypass
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_can_manage_phone_bans()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT public.fn_is_admin() AND public.fn_has_admin_permission('complaints.manage');
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_list_banned_phones(p_audit_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_limit integer := GREATEST(1, LEAST(300, COALESCE(p_audit_limit, 100)));
BEGIN
  IF NOT public.fn_can_manage_phone_bans() THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ดูรายการเบอร์โทรศัพท์ที่ถูกระงับ' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'banned_phones', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'phone', COALESCE(NULLIF(bp.display_phone, ''), bp.normalized_phone),
        'normalizedPhone', bp.normalized_phone,
        'orderNo', COALESCE(bp.last_order_no, '-'),
        'bannedAt', COALESCE(bp.banned_at, bp.updated_at, bp.created_at),
        'reason', COALESCE(bp.last_reason, 'ไม่รับสายครบ 3 สายและไม่มารับสินค้า ณ จุดส่ง'),
        'bannedBy', COALESCE(bp.banned_by_name, 'ระบบอัตโนมัติ'),
        'banCount', COALESCE(bp.ban_count, 1)
      ) ORDER BY COALESCE(bp.banned_at, bp.updated_at) DESC)
      FROM public.banned_phones bp
      WHERE bp.is_banned = true
    ), '[]'::jsonb),
    'cash_restricted_phones', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'phone', COALESCE(NULLIF(bp.display_phone, ''), bp.normalized_phone),
        'normalizedPhone', bp.normalized_phone,
        'reason', COALESCE(bp.unban_reason, bp.last_reason, 'ปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น'),
        'restrictedAt', COALESCE(bp.unbanned_at, bp.updated_at, bp.created_at),
        'actedByAdminName', COALESCE(bp.unbanned_by_name, 'Admin')
      ) ORDER BY COALESCE(bp.unbanned_at, bp.updated_at) DESC)
      FROM public.banned_phones bp
      WHERE bp.is_banned = false AND bp.cash_restricted = true
    ), '[]'::jsonb),
    'audit_logs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', 'BANLOG-' || al.id::text,
        'action', al.action,
        'phone', COALESCE(NULLIF(al.display_phone, ''), al.normalized_phone),
        'normalizedPhone', al.normalized_phone,
        'orderNo', al.order_no,
        'reason', COALESCE(al.reason, '-'),
        'requirePromptPayOnly', al.require_promptpay_only,
        'actedByAdminId', al.acted_by_admin_id,
        'actedByAdminName', COALESCE(al.acted_by_name, 'Admin'),
        'actedAt', al.acted_at
      ) ORDER BY al.acted_at DESC)
      FROM (
        SELECT * FROM public.banned_phone_audit_logs
        ORDER BY acted_at DESC
        LIMIT v_limit
      ) al
    ), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_banned_phones(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_banned_phones(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.id = 1 THEN
      RAISE EXCEPTION 'forbidden: founder super admin id=1 cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    IF current_user IN ('authenticated', 'anon') THEN
      IF OLD.role = 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
        RAISE EXCEPTION 'forbidden: user deletion restricted and admin accounts cannot be deleted'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: cannot self-assign admin role' USING ERRCODE = '42501';
        END IF;
      ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.id = 1 OR OLD.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: admin account protected' USING ERRCODE = '42501';
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
           OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
          RAISE EXCEPTION 'forbidden: privileged user columns cannot be modified directly'
            USING ERRCODE = '42501';
        END IF;
        -- Prevent QR-only probation / banned phone bypass via direct users.phone update
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN
          IF EXISTS (
            SELECT 1
            FROM public.banned_phones bp
            WHERE bp.normalized_phone IN (
              public.fn_normalize_thai_phone(COALESCE(OLD.phone, '')),
              public.fn_normalize_thai_phone(COALESCE(NEW.phone, ''))
            )
            AND (bp.is_banned = true OR bp.cash_restricted = true)
          ) THEN
            RAISE EXCEPTION 'ไม่สามารถเปลี่ยนเบอร์โทรศัพท์ได้เนื่องจากเบอร์อยู่ภายใต้เงื่อนไขระงับหรือบังคับชำระพร้อมเพย์ QR กรุณาติดต่อฝ่ายสนับสนุน'
              USING ERRCODE = '42501';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ----------------------------------------------------------------------------
-- 4. CRITICAL #5B: Cross-Device Partner Sensitive Profile / Bank / Plate / GPS
--    Change Requests (`public.partner_profile_change_requests` + 4 RPCs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.partner_profile_change_requests (
  id bigserial PRIMARY KEY,
  request_code text NOT NULL UNIQUE,
  partner_user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  partner_role text NOT NULL CHECK (partner_role IN ('merchant', 'rider')),
  display_name text NOT NULL DEFAULT '',
  zone_id integer,
  zone_name text,
  current_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  requested_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  changed_fields text[] NOT NULL DEFAULT '{}'::text[],
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason text,
  reviewed_by bigint REFERENCES public.users(id),
  reviewed_by_name text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_change_req_status_role
  ON public.partner_profile_change_requests (status, partner_role, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_change_req_user
  ON public.partner_profile_change_requests (partner_user_id, created_at DESC);

ALTER TABLE public.partner_profile_change_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'partner_profile_change_requests'
      AND policyname = 'Partners read own profile change requests'
  ) THEN
    CREATE POLICY "Partners read own profile change requests"
      ON public.partner_profile_change_requests
      FOR SELECT
      TO authenticated
      USING (
        partner_user_id = public.fn_my_user_id()
        OR (public.fn_is_admin() AND public.fn_has_admin_permission('users.verify'))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'partner_profile_change_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.partner_profile_change_requests;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_partner_submit_profile_change_request(
  p_partner_role text,
  p_current_data jsonb,
  p_requested_data jsonb,
  p_changed_fields text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_my_role public.user_role := public.fn_my_role();
  v_role text := lower(btrim(COALESCE(p_partner_role, '')));
  v_display_name text := '';
  v_zone_id integer := NULL;
  v_zone_name text := NULL;
  v_req_phone text;
  v_code text;
  v_row public.partner_profile_change_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนส่งคำขอแก้ไขข้อมูล' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('merchant', 'rider') OR v_my_role::text IS DISTINCT FROM v_role THEN
    RAISE EXCEPTION 'บัญชีของคุณไม่ตรงกับประเภทพาร์ทเนอร์ที่ส่งคำขอ' USING ERRCODE = '42501';
  END IF;
  IF p_requested_data IS NULL OR jsonb_typeof(p_requested_data) <> 'object' THEN
    RAISE EXCEPTION 'ข้อมูลที่ขอแก้ไขไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_req_phone := public.fn_normalize_thai_phone(COALESCE(p_requested_data->>'phone', ''));
  IF length(v_req_phone) >= 9 THEN
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.normalized_phone = v_req_phone AND bp.is_banned = true
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรศัพท์ที่ระบุถูกระงับในระบบ ไม่สามารถใช้เปลี่ยนได้' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_role = 'merchant' THEN
    SELECT COALESCE(mp.shop_name, u.full_name, 'ร้านค้า #' || v_me::text), mp.zone_id
      INTO v_display_name, v_zone_id
    FROM public.users u
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = u.id
    WHERE u.id = v_me;
  ELSE
    SELECT COALESCE(u.full_name, 'ไรเดอร์ #' || v_me::text), rp.zone_id, rp.zone
      INTO v_display_name, v_zone_id, v_zone_name
    FROM public.users u
    LEFT JOIN public.rider_profiles rp ON rp.user_id = u.id
    WHERE u.id = v_me;
  END IF;

  -- Reuse existing pending row if present, else insert new
  SELECT * INTO v_row
  FROM public.partner_profile_change_requests
  WHERE partner_user_id = v_me AND partner_role = v_role AND status = 'pending'
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.partner_profile_change_requests
    SET display_name = v_display_name,
        zone_id = v_zone_id,
        zone_name = v_zone_name,
        current_data = COALESCE(p_current_data, '{}'::jsonb),
        requested_data = p_requested_data,
        changed_fields = COALESCE(p_changed_fields, '{}'::text[]),
        updated_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSE
    v_code := CASE WHEN v_role = 'merchant' THEN 'MCR-' ELSE 'RCR-' END
              || to_char(now(), 'YYMMDD') || '-' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');
    INSERT INTO public.partner_profile_change_requests (
      request_code, partner_user_id, partner_role, display_name, zone_id, zone_name,
      current_data, requested_data, changed_fields, status
    ) VALUES (
      v_code, v_me, v_role, v_display_name, v_zone_id, v_zone_name,
      COALESCE(p_current_data, '{}'::jsonb), p_requested_data, COALESCE(p_changed_fields, '{}'::text[]), 'pending'
    )
    RETURNING * INTO v_row;
  END IF;

  PERFORM public.fn_notify_active_admins(
    'users.verify',
    'approval'::public.notif_type,
    CASE WHEN v_role = 'merchant'
      THEN '🏪 คำขอแก้ไขข้อมูลสำคัญร้านค้า (' || v_display_name || ')'
      ELSE '🛵 คำขอแก้ไขข้อมูลสำคัญไรเดอร์ (' || v_display_name || ')'
    END,
    'รหัสคำขอ ' || v_row.request_code || ' รอแอดมินตรวจสอบและอนุมัติ',
    NULL,
    jsonb_build_object(
      'event', CASE WHEN v_role = 'merchant' THEN 'merchant_profile_edit_requested' ELSE 'rider_profile_edit_requested' END,
      'request_id', v_row.id,
      'request_code', v_row.request_code,
      'partner_user_id', v_me,
      'action_url', CASE WHEN v_role = 'merchant' THEN '/(admin)/verify?tab=merchant_edits' ELSE '/(admin)/verify?tab=rider_edits' END,
      'target_app_variant', 'admin'
    )
  );

  RETURN row_to_json(v_row)::jsonb;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_partner_submit_profile_change_request(text, jsonb, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_partner_submit_profile_change_request(text, jsonb, jsonb, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_partner_list_my_change_requests(p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_limit integer := GREATEST(1, LEAST(100, COALESCE(p_limit, 20)));
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(row_to_json(r)::jsonb ORDER BY r.created_at DESC)
    FROM (
      SELECT *
      FROM public.partner_profile_change_requests
      WHERE partner_user_id = v_me
      ORDER BY created_at DESC
      LIMIT v_limit
    ) r
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_partner_list_my_change_requests(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_partner_list_my_change_requests(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_list_partner_change_requests(
  p_partner_role text DEFAULT NULL,
  p_status text DEFAULT 'pending',
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_role text := NULLIF(lower(btrim(COALESCE(p_partner_role, ''))), '');
  v_status text := NULLIF(lower(btrim(COALESCE(p_status, ''))), '');
  v_limit integer := GREATEST(1, LEAST(250, COALESCE(p_limit, 100)));
BEGIN
  IF NOT (public.fn_is_admin() AND public.fn_has_admin_permission('users.verify')) THEN
    RAISE EXCEPTION 'เฉพาะแอดมินที่ได้รับสิทธิ์ตรวจสอบเท่านั้น' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(row_to_json(r)::jsonb ORDER BY r.created_at DESC)
    FROM (
      SELECT *
      FROM public.partner_profile_change_requests
      WHERE (v_role IS NULL OR v_role = 'all' OR partner_role = v_role)
        AND (v_status IS NULL OR v_status = 'all' OR status = v_status)
      ORDER BY created_at DESC
      LIMIT v_limit
    ) r
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_partner_change_requests(text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_partner_change_requests(text, text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_partner_change_request(
  p_request_id bigint,
  p_approve boolean,
  p_reject_reason text DEFAULT NULL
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
BEGIN
  IF NOT public.fn_is_admin() THEN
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

  -- Approve & apply updates atomically
  IF v_req.partner_role = 'merchant' THEN
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'owner_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');

    UPDATE public.merchant_profiles mp
    SET phone = COALESCE(v_new_phone, mp.phone),
        bank_name = COALESCE(NULLIF(btrim(v_rd->>'bank_name'), ''), mp.bank_name),
        bank_account = COALESCE(NULLIF(btrim(v_rd->>'bank_account'), ''), mp.bank_account),
        bank_account_name = COALESCE(NULLIF(btrim(v_rd->>'bank_account_name'), ''), mp.bank_account_name),
        address_text = COALESCE(NULLIF(btrim(v_rd->>'address_text'), ''), mp.address_text),
        lat = CASE
          WHEN (v_rd ? 'lat') AND NULLIF(btrim(v_rd->>'lat'), '') IS NOT NULL AND (v_rd->>'lat')::numeric <> 0
          THEN (v_rd->>'lat')::numeric
          ELSE mp.lat
        END,
        lng = CASE
          WHEN (v_rd ? 'lng') AND NULLIF(btrim(v_rd->>'lng'), '') IS NOT NULL AND (v_rd->>'lng')::numeric <> 0
          THEN (v_rd->>'lng')::numeric
          ELSE mp.lng
        END
    WHERE mp.user_id = v_req.partner_user_id;
  ELSE
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'full_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');

    UPDATE public.rider_profiles rp
    SET license_no = COALESCE(NULLIF(btrim(v_rd->>'license_no'), ''), rp.license_no),
        vehicle_plate = COALESCE(NULLIF(btrim(v_rd->>'vehicle_plate'), ''), rp.vehicle_plate),
        vehicle_type = COALESCE(NULLIF(btrim(v_rd->>'vehicle_type'), ''), rp.vehicle_type),
        vehicle_model = COALESCE(NULLIF(btrim(v_rd->>'vehicle_model'), ''), rp.vehicle_model),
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

  -- Rule 16A: Enqueue supporting KYC document paths for immediate storage purge after approval
  FOR v_support_path IN
    SELECT DISTINCT val
    FROM unnest(ARRAY[
      NULLIF(btrim(COALESCE(v_rd->>'supporting_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'driver_license_photo_url', '')), ''),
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
GRANT EXECUTE ON FUNCTION public.fn_admin_resolve_partner_change_request(bigint, boolean, text) TO authenticated;
