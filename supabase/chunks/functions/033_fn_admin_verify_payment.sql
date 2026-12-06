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
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE='42501'; END IF;
  IF p_payment_id IS NULL OR p_ok IS NULL THEN RAISE EXCEPTION 'ข้อมูลตรวจสอบการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงิน'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id=v_payment.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ที่ผูกกับรายการชำระเงิน'; END IF;
  IF v_payment.status <> 'pending' THEN RAISE EXCEPTION 'รายการชำระเงินนี้ถูกตรวจสอบไปแล้ว'; END IF;

  IF p_ok THEN
    IF v_order.status IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status,'delivered'::public.order_status) THEN
      RAISE EXCEPTION 'ไม่สามารถยืนยันการชำระเงินของออเดอร์ที่ยกเลิก ร้านปฏิเสธ หรือส่งสำเร็จแล้ว';
    END IF;
    IF v_order.payment_method='cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์เงินสดไม่ควรยืนยันผ่านรายการโอนเงิน'; END IF;
    IF v_payment.method IS DISTINCT FROM v_order.payment_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
    IF v_order.payment_status <> 'unpaid'::public.payment_status THEN RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์ไม่ใช่รอชำระ'; END IF;

    IF v_payment.payment_part='full' THEN
      IF round(v_payment.amount,2)<>round(v_order.total_amount,2) OR v_order.payment_plan<>'full' THEN
        RAISE EXCEPTION 'ยอดชำระหรือแผนการชำระเงินไม่ตรงกับออเดอร์';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSIF v_payment.payment_part='deposit' THEN
      IF v_order.payment_plan<>'deposit' OR round(v_payment.amount,2)<>round(v_order.total_amount/2,2) THEN
        RAISE EXCEPTION 'ยอดมัดจำไม่ตรงกับออเดอร์';
      END IF;
      IF EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ออเดอร์นี้ชำระมัดจำแล้ว';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      -- Keep order unpaid and unavailable to merchant/rider until balance is confirmed.
    ELSIF v_payment.payment_part='balance' THEN
      IF v_order.payment_plan<>'deposit'
        OR round(v_payment.amount,2)<>round(v_order.total_amount - round(v_order.total_amount/2,2),2)
        OR NOT EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ยอดคงเหลือไม่ถูกต้อง หรือยังไม่ยืนยันมัดจำ';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSE
      RAISE EXCEPTION 'ประเภทการชำระเงินไม่ถูกต้อง';
    END IF;
  ELSE
    UPDATE public.payments SET status='rejected',verified_by=v_me,paid_at=NULL WHERE id=p_payment_id;
  END IF;
  PERFORM public.fn_log(CASE WHEN p_ok THEN 'VERIFY_PAYMENT' ELSE 'REJECT_PAYMENT' END,
    'payment',p_payment_id,'ออเดอร์ ID '||v_order.id||' งวด '||v_payment.payment_part);
END;
$function$
;
