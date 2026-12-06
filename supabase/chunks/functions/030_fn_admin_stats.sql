CREATE OR REPLACE FUNCTION public.fn_admin_stats()
 RETURNS TABLE(today_orders integer, today_gmv numeric, today_revenue numeric, month_gmv numeric, month_revenue numeric, online_riders integer, open_merchants integer, pending_approvals integer, problem_orders integer, unpaid_slips integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin();
  RETURN QUERY
  SELECT
    COUNT(*) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date)::integer,
    COALESCE(SUM(total_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(platform_fee + gp_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(total_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(platform_fee + gp_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    (SELECT COUNT(*)::integer FROM public.rider_profiles WHERE is_online AND is_verified),
    (SELECT COUNT(*)::integer FROM public.merchant_profiles WHERE is_open AND is_verified),
    (SELECT COUNT(*)::integer FROM public.users WHERE status='pending'),
    COUNT(*) FILTER (WHERE status='ready_for_pickup' AND ready_at < now() - interval '15 minutes')::integer,
    (SELECT COUNT(*)::integer FROM public.payments WHERE status='pending' AND slip_url IS NOT NULL)
  FROM public.orders;
END;
$function$
;
