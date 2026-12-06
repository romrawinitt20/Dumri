CREATE OR REPLACE FUNCTION public.fn_admin_set_gp_exclusion(p_order_id bigint, p_excluded boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
  v_order public.orders%ROWTYPE;
BEGIN
  IF COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลสำหรับการเปลี่ยนสถานะการนับ GP';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  UPDATE public.orders
  SET gp_excluded = p_excluded,
      gp_exclusion_reason = trim(p_reason)
  WHERE id = p_order_id;

  PERFORM public.fn_log(
    CASE WHEN p_excluded THEN 'GP_ORDER_EXCLUDED' ELSE 'GP_ORDER_INCLUDED' END,
    'order',
    p_order_id,
    trim(p_reason)
  );
END;
$function$
;
