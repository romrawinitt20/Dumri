CREATE OR REPLACE FUNCTION public.fn_get_merchant_monthly_gp_rate(p_merchant_id bigint, p_check_time timestamp with time zone DEFAULT now())
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_order_seq integer;
  v_gp numeric;
BEGIN
  v_month_start := date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_next_month := (date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

  SELECT COUNT(*)::integer + 1
    INTO v_order_seq
  FROM public.orders
  WHERE merchant_id = p_merchant_id
    AND status = 'delivered'
    AND payment_status = 'paid'
    AND delivered_at >= v_month_start
    AND delivered_at < v_next_month
    AND gp_excluded = false;

  SELECT gp_percent INTO v_gp
  FROM public.gp_tiers
  WHERE is_active AND min_monthly_orders <= v_order_seq
  ORDER BY min_monthly_orders DESC
  LIMIT 1;

  IF v_gp IS NULL THEN
    SELECT gp_percent INTO v_gp
    FROM public.gp_tiers
    WHERE is_active
    ORDER BY min_monthly_orders ASC
    LIMIT 1;
  END IF;

  RETURN COALESCE(v_gp, 5.00);
END;
$function$
;
