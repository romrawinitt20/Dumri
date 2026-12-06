CREATE OR REPLACE FUNCTION public.fn_cancel_order_by_customer(p_order_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_ord public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิก 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ord
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;

  IF v_ord.status NOT IN ('placed'::public.order_status, 'pending_payment'::public.order_status) THEN
    RAISE EXCEPTION 'ร้านค้ารับออเดอร์แล้ว หรือออเดอร์ไม่อยู่ในสถานะที่ยกเลิกได้';
  END IF;

  IF v_ord.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์ชำระเงินแล้ว ต้องให้แอดมินตรวจสอบการคืนเงินก่อน';
  END IF;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      cancel_reason = v_reason,
      cancelled_by = v_me,
      cancelled_at = now()
  WHERE id = p_order_id;

  -- A pending slip must not remain in the admin payment queue after cancellation.
  UPDATE public.payments
  SET status = 'rejected', paid_at = NULL
  WHERE order_id = p_order_id AND status = 'pending';

  INSERT INTO public.notifications(user_id, title, body, order_id)
  VALUES (
    v_ord.merchant_id,
    'ลูกค้ายกเลิกออเดอร์',
    'ออเดอร์ ' || COALESCE(v_ord.order_no, p_order_id::text) || ' ถูกยกเลิก เหตุผล: ' || v_reason,
    p_order_id
  );

  PERFORM public.fn_log('CANCEL_ORDER', 'order', p_order_id,
    COALESCE(v_ord.order_no, p_order_id::text) || ' : ' || v_reason);
END;
$function$
;
