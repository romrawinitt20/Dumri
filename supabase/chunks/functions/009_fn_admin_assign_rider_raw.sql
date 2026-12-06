CREATE OR REPLACE FUNCTION public.fn_admin_assign_rider_raw(p_order_id bigint, p_rider_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin(); v_busy INT;
BEGIN
  SELECT COUNT(*) INTO v_busy FROM orders
   WHERE rider_id = p_rider_id AND status IN ('rider_assigned','picked_up','delivering');
  IF v_busy > 0 THEN RAISE EXCEPTION 'ไรเดอร์รายนี้มีงานค้างอยู่'; END IF;

  UPDATE orders SET rider_id = p_rider_id, status = 'rider_assigned'
   WHERE id = p_order_id AND status = 'ready_for_pickup';
  IF NOT FOUND THEN RAISE EXCEPTION 'ออเดอร์นี้ไม่อยู่ในสถานะรอไรเดอร์'; END IF;

  INSERT INTO notifications (user_id, title, body, order_id)
  VALUES (p_rider_id, 'ได้รับมอบหมายงานใหม่', 'แอดมินจ่ายงานให้คุณ กรุณาตรวจสอบหน้างานปัจจุบัน', p_order_id);

  PERFORM fn_log('ASSIGN_RIDER','order',p_order_id,'จ่ายงานให้ไรเดอร์ ID ' || p_rider_id);
END;
$function$
;
