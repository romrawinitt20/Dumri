CREATE OR REPLACE FUNCTION public.fn_admin_chart(p_days integer DEFAULT 7)
 RETURNS TABLE(d date, orders integer, gmv numeric, revenue numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin();
  RETURN QUERY
  SELECT g.day::date, COUNT(o.id)::integer,
         COALESCE(SUM(o.total_amount),0), COALESCE(SUM(o.platform_fee + o.gp_amount),0)
  FROM generate_series(
    CURRENT_DATE - (GREATEST(1,LEAST(COALESCE(p_days,7),90)) - 1),
    CURRENT_DATE, interval '1 day'
  ) AS g(day)
  LEFT JOIN public.orders o
    ON (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date = g.day::date
   AND o.status = 'delivered'
  GROUP BY g.day ORDER BY g.day;
END;
$function$
;
