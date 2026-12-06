CREATE OR REPLACE FUNCTION public.fn_rider_wallet_summary()
 RETURNS TABLE(rider_id bigint, balance numeric, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT v_me, COALESCE(a.balance, 0::numeric), COALESCE(a.updated_at, now())
  FROM (SELECT 1) seed
  LEFT JOIN public.rider_wallet_accounts a ON a.rider_id = v_me;
END;
$function$
;
