CREATE OR REPLACE FUNCTION public.fn_admin_accounting_export_orders(p_period_start date, p_period_end date, p_limit integer DEFAULT 5000)
 RETURNS TABLE(order_no character varying, delivered_local timestamp without time zone, merchant_name character varying, payment_method text, subtotal numeric, delivery_fee numeric, platform_fee numeric, customer_total numeric, gp_percent numeric, gp_amount numeric, merchant_payout numeric, rider_payout numeric, tax_reserve_recorded numeric, platform_wallet_recorded numeric, gp_excluded boolean, gp_exclusion_reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'จำนวนแถวต้องอยู่ระหว่าง 1 ถึง 5000' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT o.order_no,
    o.delivered_at AT TIME ZONE 'Asia/Bangkok',
    m.shop_name,
    o.payment_method::text,
    o.subtotal,
    o.delivery_fee::numeric,
    o.platform_fee::numeric,
    o.total_amount,
    o.gp_percent,
    o.gp_amount,
    o.merchant_payout,
    o.rider_payout::numeric,
    COALESCE(f.tax_reserve_recorded,0),
    COALESCE(f.wallet_recorded,0),
    COALESCE(o.gp_excluded,false),
    o.gp_exclusion_reason
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id=o.merchant_id
  LEFT JOIN public.platform_order_financials f ON f.order_id=o.id
  WHERE o.delivered_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND o.delivered_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND o.status='delivered'::public.order_status
    AND o.payment_status='paid'::public.payment_status
  ORDER BY o.delivered_at,o.id
  LIMIT p_limit;
END;
$function$
;
