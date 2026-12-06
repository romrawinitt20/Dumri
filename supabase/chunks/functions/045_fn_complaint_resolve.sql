CREATE OR REPLACE FUNCTION public.fn_complaint_resolve(p_complaint_id bigint, p_status complaint_status, p_resolution text, p_refund numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_reporter BIGINT; v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;
  IF p_status NOT IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
  END IF;

  UPDATE complaints
     SET status = p_status, resolution = p_resolution,
         refund_amount = GREATEST(COALESCE(p_refund, 0), 0),
         assigned_to = v_me, resolved_at = now(), updated_at = now()
   WHERE id = p_complaint_id
   RETURNING reporter_id, ticket_code INTO v_reporter, v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;

  PERFORM fn_notify(v_reporter, 'complaint', 'เรื่องร้องเรียนได้ข้อสรุปแล้ว',
    'ตั๋ว ' || v_code || ' : ' || COALESCE(p_resolution, '-'),
    jsonb_build_object('complaint_id', p_complaint_id, 'refund', p_refund));

  RETURN jsonb_build_object('ok', true);
END; $function$
;
