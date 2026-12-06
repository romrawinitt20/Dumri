CREATE OR REPLACE FUNCTION public.fn_complaint_assign(p_complaint_id bigint, p_priority smallint DEFAULT NULL::smallint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;

  UPDATE complaints
     SET assigned_to = v_me,
         priority    = COALESCE(p_priority, priority),
         status      = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
         updated_at  = now()
   WHERE id = p_complaint_id
   RETURNING ticket_code INTO v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;
  RETURN jsonb_build_object('ok', true, 'ticket_code', v_code);
END; $function$
;
