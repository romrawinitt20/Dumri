CREATE OR REPLACE FUNCTION public.fn_complaint_reply(p_complaint_id bigint, p_message text, p_images text[] DEFAULT '{}'::text[], p_internal boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin();
  v_owner BIGINT; v_status complaint_status; v_assigned BIGINT; v_code VARCHAR(20);
  v_internal BOOLEAN;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF p_message IS NULL OR length(trim(p_message)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'EMPTY_MESSAGE');
  END IF;

  SELECT reporter_id, status, assigned_to, ticket_code
    INTO v_owner, v_status, v_assigned, v_code
  FROM complaints WHERE id = p_complaint_id;

  IF NOT FOUND OR NOT (v_admin OR v_owner = v_me) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  IF NOT v_admin AND v_status IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CASE_CLOSED');
  END IF;

  v_internal := v_admin AND COALESCE(p_internal, false);   -- 🔒 ผู้ใช้ตั้ง internal ไม่ได้

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images, is_internal)
  VALUES (p_complaint_id, v_me, p_message, COALESCE(p_images,'{}'), v_internal);

  UPDATE complaints
     SET status = CASE WHEN v_admin AND status = 'open' THEN 'in_progress' ELSE status END,
         updated_at = now()
   WHERE id = p_complaint_id;

  IF NOT v_internal THEN
    IF v_admin AND v_owner <> v_me THEN
      PERFORM fn_notify(v_owner, 'complaint', 'มีข้อความใหม่ในเรื่องร้องเรียน',
        'ตั๋ว ' || v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    ELSIF NOT v_admin AND v_assigned IS NOT NULL THEN
      PERFORM fn_notify(v_assigned, 'complaint', 'ลูกค้าตอบกลับในเคส',
        v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END; $function$
;
