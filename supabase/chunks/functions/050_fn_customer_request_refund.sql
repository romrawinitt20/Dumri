CREATE OR REPLACE FUNCTION public.fn_customer_request_refund(p_order_id bigint, p_reason text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
  v_refund_id bigint;
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และเหตุผล 3–500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;

  IF v_order.payment_status <> 'paid'::public.payment_status
     OR v_order.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ขอคืนเงินได้เฉพาะออเดอร์ที่ชำระแบบไม่ใช่เงินสดและสถานะชำระแล้ว';
  END IF;

  IF v_order.status NOT IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ต้องถูกยกเลิกหรือร้านค้าปฏิเสธก่อนจึงขอคืนเงินได้';
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'paid'
  ORDER BY paid_at DESC NULLS LAST, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบรายการชำระเงินจริงที่ยืนยันแล้ว';
  END IF;

  INSERT INTO public.refund_requests(order_id,payment_id,customer_id,amount,reason)
  VALUES (p_order_id,v_payment.id,v_customer_id,v_payment.amount,v_reason)
  RETURNING id INTO v_refund_id;

  PERFORM public.fn_log('REFUND_REQUEST','refund_request',v_refund_id,
    'ลูกค้าขอคืนเงินออเดอร์ ' || COALESCE(v_order.order_no,p_order_id::text));

  RETURN v_refund_id;
END;
$function$
;
