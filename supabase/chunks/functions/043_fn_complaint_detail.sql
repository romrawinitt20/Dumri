CREATE OR REPLACE FUNCTION public.fn_complaint_detail(p_complaint_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin(); v JSONB;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT jsonb_build_object(
    'ok', true, 'is_admin_view', v_admin,
    'complaint', jsonb_build_object(
      'id', c.id, 'ticket_code', c.ticket_code, 'subject', c.subject,
      'detail', c.detail, 'category', c.category, 'status', c.status,
      'priority', c.priority, 'images', c.images,
      'order_id', c.order_id, 'order_no', o.order_no,
      'order_total',   CASE WHEN v_admin THEN o.total_amount END,
      'reporter_id',   CASE WHEN v_admin THEN c.reporter_id END,
      'reporter_name', CASE WHEN v_admin THEN ru.full_name END,
      'reporter_role', CASE WHEN v_admin THEN ru.role::TEXT END,
      'against_id',    CASE WHEN v_admin THEN c.against_id END,
      'against_name',  CASE WHEN v_admin THEN au.full_name END,
      'assigned_to',   CASE WHEN v_admin THEN c.assigned_to END,
      'resolution', c.resolution, 'refund_amount', c.refund_amount,
      'resolved_at', c.resolved_at, 'created_at', c.created_at
    ),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', m.id, 'sender_id', m.sender_id, 'sender_name', su.full_name,
               'sender_role', su.role::TEXT, 'message', m.message,
               'images', m.images, 'is_internal', m.is_internal,
               'created_at', m.created_at
             ) ORDER BY m.created_at)
      FROM complaint_messages m
      JOIN users su ON su.id = m.sender_id
      WHERE m.complaint_id = c.id
        AND (v_admin OR m.is_internal = false)      -- 🔒 บันทึกภายในไม่หลุด
    ), '[]'::jsonb)
  ) INTO v
  FROM complaints c
  JOIN users ru ON ru.id = c.reporter_id
  LEFT JOIN users  au ON au.id = c.against_id
  LEFT JOIN orders o  ON o.id  = c.order_id
  WHERE c.id = p_complaint_id
    AND (v_admin OR c.reporter_id = v_me);          -- 🔒 ไม่ใช่ของตัวเอง = ไม่เห็น

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  RETURN v;
END; $function$
;
