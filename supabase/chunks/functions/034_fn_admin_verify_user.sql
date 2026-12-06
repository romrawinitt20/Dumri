CREATE OR REPLACE FUNCTION public.fn_admin_verify_user(p_user_id bigint, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_role public.user_role;
BEGIN
  IF p_user_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลอนุมัติไม่ครบ' USING ERRCODE = '22023';
  END IF;
  SELECT role INTO v_role FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้'; END IF;
  IF v_role = 'merchant'::public.user_role THEN
    IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles WHERE user_id=p_user_id) THEN
      RAISE EXCEPTION 'ร้านต้องกรอกข้อมูลร้านก่อนอนุมัติ';
    END IF;
  ELSIF v_role = 'rider'::public.user_role THEN
    IF NOT EXISTS (SELECT 1 FROM public.rider_profiles WHERE user_id=p_user_id) THEN
      RAISE EXCEPTION 'ผู้ส่งอาหารต้องกรอกข้อมูลก่อนอนุมัติ';
    END IF;
  ELSE
    RAISE EXCEPTION 'อนุมัติได้เฉพาะร้านอาหารหรือไรเดอร์';
  END IF;

  IF p_approve THEN
    UPDATE public.users SET status='active'::public.user_status, updated_at=now() WHERE id=p_user_id;
    IF v_role='merchant'::public.user_role THEN
      UPDATE public.merchant_profiles SET is_verified=true WHERE user_id=p_user_id;
    ELSE
      UPDATE public.rider_profiles SET is_verified=true WHERE user_id=p_user_id;
    END IF;
    INSERT INTO public.notifications(user_id,title,body)
    VALUES (p_user_id,'บัญชีได้รับการอนุมัติแล้ว','ยินดีต้อนรับสู่ Dumri เริ่มใช้งานได้ทันที');
  ELSE
    UPDATE public.users SET status='suspended'::public.user_status, updated_at=now() WHERE id=p_user_id;
    INSERT INTO public.notifications(user_id,title,body)
    VALUES (p_user_id,'บัญชีไม่ผ่านการตรวจสอบ','กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม');
  END IF;
  PERFORM public.fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END,v_role::text,p_user_id,'ตรวจสอบสมาชิกใหม่');
END;
$function$
;
