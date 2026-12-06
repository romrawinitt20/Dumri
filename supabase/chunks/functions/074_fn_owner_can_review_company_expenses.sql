CREATE OR REPLACE FUNCTION public.fn_owner_can_review_company_expenses()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN true;
END;
$function$
;
