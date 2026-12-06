CREATE OR REPLACE FUNCTION public.fn_admin_platform_finance_ledger(p_limit integer DEFAULT 50, p_account_code text DEFAULT NULL::text)
 RETURNS TABLE(ledger_id bigint, order_id bigint, account_code text, entry_type text, amount numeric, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role := public.fn_my_role();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit,50),1),100);
BEGIN
  IF public.fn_my_user_id() IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_account_code IS NOT NULL AND p_account_code NOT IN
    ('platform_wallet','tax_reserve','gp_pending_allocation') THEN
    RAISE EXCEPTION 'invalid account code' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT l.id, l.order_id, l.account_code, l.entry_type, l.amount, l.description, l.created_at
  FROM public.platform_financial_ledger l
  WHERE p_account_code IS NULL OR l.account_code = p_account_code
  ORDER BY l.created_at DESC, l.id DESC
  LIMIT v_limit;
END;
$function$
;
