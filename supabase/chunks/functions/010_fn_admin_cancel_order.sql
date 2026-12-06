CREATE OR REPLACE FUNCTION public.fn_admin_cancel_order(p_order_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('orders.cancel');
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
BEGIN
  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิก 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status IN ('delivered'::public.order_status,'cancelled'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ส่งสำเร็จหรือถูกยกเลิกแล้ว ไม่สามารถยกเลิกซ้ำได้';
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์ชำระเงินแล้ว ห้ามยกเลิกโดยตรง ต้องมีขั้นตอนคืนเงินที่ตรวจสอบได้ก่อน';
  END IF;
  UPDATE public.orders SET status='cancelled'::public.order_status,cancel_reason=v_reason,
    cancelled_by=v_me,cancelled_at=now() WHERE id=p_order_id;
  UPDATE public.payments SET status='rejected',paid_at=NULL WHERE order_id=p_order_id AND status='pending';
  INSERT INTO public.notifications(user_id,title,body,order_id)
  SELECT uid,'ออเดอร์ถูกยกเลิกโดยผู้ดูแลระบบ','เหตุผล: '||v_reason,p_order_id
  FROM unnest(ARRAY[v_o.customer_id,v_o.merchant_id,v_o.rider_id]) AS uid
  WHERE uid IS NOT NULL;
  PERFORM public.fn_log('CANCEL_ORDER','order',p_order_id,COALESCE(v_o.order_no,p_order_id::text)||' : '||v_reason);
END;
$function$
;
