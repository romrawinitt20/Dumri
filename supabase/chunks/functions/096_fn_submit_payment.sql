CREATE OR REPLACE FUNCTION public.fn_submit_payment(p_order_id bigint, p_method payment_method, p_slip_url text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_payment_id bigint;
  v_slip text := btrim(COALESCE(p_slip_url,''));
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  IF p_order_id IS NULL OR p_method IS NULL THEN RAISE EXCEPTION 'ข้อมูลการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  IF p_method NOT IN ('transfer'::public.payment_method,'promptpay'::public.payment_method) THEN
    RAISE EXCEPTION 'ขณะนี้รองรับการส่งหลักฐานโอนเงินหรือพร้อมเพย์เท่านั้น' USING ERRCODE='22023';
  END IF;
  IF length(v_slip)<5 OR length(v_slip)>500 THEN RAISE EXCEPTION 'กรุณาแนบหลักฐานการชำระเงินที่ถูกต้อง' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status NOT IN ('pending_payment'::public.order_status,'placed'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่รองรับการส่งหลักฐานชำระเงิน';
  END IF;
  IF v_o.payment_method IS DISTINCT FROM p_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN RAISE EXCEPTION 'ออเดอร์นี้ชำระครบแล้ว'; END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part='deposit' AND status='paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount/2,2),2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount/2,2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount,2);
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part=v_part AND status IN ('pending','paid')) THEN
    RAISE EXCEPTION 'งวดนี้มีรายการชำระเงินที่กำลังตรวจสอบหรือชำระแล้ว';
  END IF;
  IF v_slip !~ ('^' || v_me::text || '/' || p_order_id::text || '/[^/]+$') THEN
    RAISE EXCEPTION 'ตำแหน่งไฟล์หลักฐานไม่ถูกต้อง' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id='payment-slips' AND so.name=v_slip) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์หลักฐานในระบบ กรุณาอัปโหลดใหม่' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.payments(order_id,method,amount,status,slip_url,payment_part)
  VALUES(p_order_id,p_method,v_amount,'pending',v_slip,v_part) RETURNING id INTO v_payment_id;
  PERFORM public.fn_log('SUBMIT_PAYMENT','payment',v_payment_id,
    'ส่งหลักฐานงวด '||v_part||' สำหรับออเดอร์ '||COALESCE(v_o.order_no,p_order_id::text));
  RETURN v_payment_id;
END;
$function$
;
