CREATE OR REPLACE FUNCTION public.fn_rider_wallet_history(p_limit integer DEFAULT 50)
 RETURNS TABLE(id bigint, order_id bigint, transaction_type text, amount numeric, balance_after numeric, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit,50),1),100);
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT t.id, t.order_id, t.transaction_type, t.amount,
         t.balance_after, t.description, t.created_at
  FROM public.rider_wallet_transactions t
  WHERE t.rider_id = v_me
  ORDER BY t.created_at DESC, t.id DESC
  LIMIT v_limit;
END;
$function$
;
