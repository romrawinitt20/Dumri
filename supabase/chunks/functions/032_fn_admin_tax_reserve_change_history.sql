CREATE OR REPLACE FUNCTION public.fn_admin_tax_reserve_change_history(p_limit integer DEFAULT 50)
 RETURNS TABLE(change_id bigint, old_rate numeric, new_rate numeric, orders_reprocessed integer, changed_by bigint, changed_at timestamp with time zone, note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'limit must be between 1 and 200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT a.id, a.old_tax_reserve_percent, a.new_tax_reserve_percent,
         a.qualifying_orders_reprocessed, a.changed_by, a.changed_at, a.note
  FROM public.platform_finance_setting_changes a
  ORDER BY a.changed_at DESC, a.id DESC
  LIMIT p_limit;
END;
$function$
;
