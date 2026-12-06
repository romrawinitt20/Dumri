CREATE OR REPLACE FUNCTION public.fn_admin_platform_finance_summary()
 RETURNS TABLE(tax_reserve_percent numeric, platform_wallet_balance numeric, tax_reserve_balance numeric, gp_pending_allocation_balance numeric, total_gp_recorded numeric, last_ledger_entry_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role := public.fn_my_role();
BEGIN
  IF public.fn_my_user_id() IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.tax_reserve_percent,
    COALESCE(a.platform_wallet_balance,0)::numeric,
    COALESCE(a.tax_reserve_balance,0)::numeric,
    COALESCE(a.gp_pending_balance,0)::numeric,
    COALESCE(f.total_gp_recorded,0)::numeric,
    a.last_ledger_entry_at
  FROM public.platform_finance_settings s
  CROSS JOIN LATERAL (
    SELECT
      SUM(l.amount) FILTER (WHERE l.account_code = 'platform_wallet') AS platform_wallet_balance,
      SUM(l.amount) FILTER (WHERE l.account_code = 'tax_reserve') AS tax_reserve_balance,
      SUM(l.amount) FILTER (WHERE l.account_code = 'gp_pending_allocation') AS gp_pending_balance,
      MAX(l.created_at) AS last_ledger_entry_at
    FROM public.platform_financial_ledger l
  ) a
  CROSS JOIN LATERAL (
    SELECT SUM(pof.gp_recorded) AS total_gp_recorded
    FROM public.platform_order_financials pof
  ) f
  WHERE s.id = 1;
END;
$function$
;
