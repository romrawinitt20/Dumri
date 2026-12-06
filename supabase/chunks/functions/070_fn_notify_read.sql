CREATE OR REPLACE FUNCTION public.fn_notify_read(p_id bigint DEFAULT NULL::bigint)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH upd AS (
    UPDATE notifications
       SET is_read = true, read_at = now()
     WHERE user_id = fn_uid()
       AND is_read = false
       AND (p_id IS NULL OR id = p_id)
    RETURNING 1
  ) SELECT COUNT(*)::INT FROM upd;
$function$
;
