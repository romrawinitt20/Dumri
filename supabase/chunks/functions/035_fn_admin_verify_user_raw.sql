CREATE OR REPLACE FUNCTION public.fn_admin_verify_user_raw(p_user_id bigint, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin(); v_role user_role;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้'; END IF;

  IF p_approve THEN
    UPDATE users SET status='active' WHERE id = p_user_id;
    IF v_role='merchant' THEN
      UPDATE merchant_profiles SET is_verified=true WHERE user_id = p_user_id;
    ELSIF v_role='rider' THEN
      UPDATE rider_profiles SET is_verified=true WHERE user_id = p_user_id;
    END IF;
    INSERT INTO notifications (user_id, title, body)
    VALUES (p_user_id, 'บัญชีได้รับการอนุมัติแล้ว', 'ยินดีต้อนรับสู่ดำริ เริ่มใช้งานได้ทันที');
  ELSE
    UPDATE users SET status='suspended' WHERE id = p_user_id;
    INSERT INTO notifications (user_id, title, body)
    VALUES (p_user_id, 'บัญชีไม่ผ่านการตรวจสอบ', 'กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม');
  END IF;

  PERFORM fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END,
                 v_role::TEXT, p_user_id, 'ตรวจสอบสมาชิกใหม่');
END;
$function$
;
