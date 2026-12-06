CREATE OR REPLACE FUNCTION public.fn_rider_set_online(p_is_online boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_status public.user_status;
  v_verified boolean;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น' USING ERRCODE = '42501';
  END IF;
  IF p_is_online IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุสถานะออนไลน์' USING ERRCODE = '22023';
  END IF;
  SELECT u.status, rp.is_verified INTO v_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF NOT p_is_online AND EXISTS (
    SELECT 1 FROM public.orders o WHERE o.rider_id = v_me
      AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
  ) THEN
    RAISE EXCEPTION 'ยังมีงานที่กำลังดำเนินการ กรุณาส่งงานให้เสร็จก่อนปิดสถานะออนไลน์';
  END IF;
  UPDATE public.rider_profiles SET is_online = p_is_online WHERE user_id = v_me;
  PERFORM public.fn_log(CASE WHEN p_is_online THEN 'RIDER_ONLINE' ELSE 'RIDER_OFFLINE' END, 'rider', v_me, CASE WHEN p_is_online THEN 'ไรเดอร์เปิดรับงาน' ELSE 'ไรเดอร์ปิดรับงาน' END);
  RETURN p_is_online;
END;
$function$
;
