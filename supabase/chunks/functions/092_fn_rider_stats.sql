CREATE OR REPLACE FUNCTION public.fn_rider_stats()
 RETURNS TABLE(today_jobs integer, today_earn numeric, week_earn numeric, month_earn numeric, total_earn numeric, rating_avg numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT fn_my_user_id() AS uid)
  SELECT
    COUNT(*) FILTER (WHERE o.delivered_at >= CURRENT_DATE)::INT,
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= CURRENT_DATE),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('week', now())),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('month', now())),0),
    COALESCE(SUM(o.rider_payout),0),
    (SELECT r.rating_avg FROM rider_profiles r, me WHERE r.user_id = me.uid)
  FROM orders o, me
  WHERE o.rider_id = me.uid AND o.status = 'delivered';
$function$
;
