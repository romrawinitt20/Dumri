CREATE OR REPLACE FUNCTION public.fn_admin_orders(p_q text DEFAULT ''::text, p_status text DEFAULT ''::text)
 RETURNS TABLE(id bigint, order_no character varying, status order_status, shop_name character varying, customer_name character varying, rider_name character varying, subtotal numeric, delivery_fee numeric, platform_fee numeric, gp_amount numeric, merchant_payout numeric, rider_payout numeric, total_amount numeric, distance_km numeric, payment_method character varying, payment_status character varying, placed_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('orders.view');
  RETURN QUERY
  SELECT o.id, o.order_no, o.status, m.shop_name, c.full_name, r.full_name,
         o.subtotal, o.delivery_fee, o.platform_fee, o.gp_amount,
         o.merchant_payout, o.rider_payout, o.total_amount, o.distance_km,
         o.payment_method::varchar, o.payment_status::varchar, o.placed_at
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users c ON c.id = o.customer_id
  LEFT JOIN public.users r ON r.id = o.rider_id
  WHERE (COALESCE(p_q,'') = '' OR o.order_no ILIKE '%'||p_q||'%' OR m.shop_name ILIKE '%'||p_q||'%'
         OR c.full_name ILIKE '%'||p_q||'%' OR c.phone ILIKE '%'||p_q||'%')
    AND (COALESCE(p_status,'') = '' OR o.status::text = p_status)
  ORDER BY o.placed_at DESC LIMIT 100;
END;
$function$
;
