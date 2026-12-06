CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name',  m.shop_name,
      'shop_phone', m.phone,
      'shop_slug',  m.shop_slug,
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'has_review', EXISTS (SELECT 1 FROM reviews WHERE order_id = o.id),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name, 'quantity', oi.quantity,
          'line_total', oi.line_total, 'note', oi.note,
          'options', COALESCE((SELECT jsonb_agg(oo.option_name)
                       FROM order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
        )) FROM order_items oi WHERE oi.order_id = o.id), '[]'::jsonb)
    )
  FROM orders o
  JOIN merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN users ru ON ru.id = o.rider_id
  LEFT JOIN rider_profiles rp ON rp.user_id = o.rider_id
  WHERE o.id = p_order_id
    AND (o.customer_id = fn_my_user_id() OR o.merchant_id = fn_my_user_id()
         OR o.rider_id = fn_my_user_id() OR fn_my_role() = 'admin');
$function$
;
