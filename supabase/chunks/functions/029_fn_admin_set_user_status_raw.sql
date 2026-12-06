CREATE OR REPLACE FUNCTION public.fn_admin_set_user_status_raw(p_user_id bigint, p_status user_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin();
BEGIN
  IF p_user_id = v_me THEN RAISE EXCEPTION 'ไม่สามารถเปลี่ยนสถานะบัญชีตัวเองได้'; END IF;
  UPDATE users SET status = p_status WHERE id = p_user_id;
  IF p_status <> 'active' THEN
    UPDATE rider_profiles SET is_online=false WHERE user_id = p_user_id;
    UPDATE merchant_profiles SET is_open=false WHERE user_id = p_user_id;
  END IF;
  PERFORM fn_log('SET_STATUS','user',p_user_id,'เปลี่ยนสถานะเป็น ' || p_status);
END;
$function$
;
