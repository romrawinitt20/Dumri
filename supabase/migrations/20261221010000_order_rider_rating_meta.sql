-- v7.19: Expose rider_rating_avg and rider_rating_count in fn_order_detail and fn_get_orders_participant_meta

CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id BIGINT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', m.phone,
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'rider_model', rp.vehicle_model,
      'rider_avatar_url', ru.avatar_url,
      'rider_rating_avg', COALESCE(rp.rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name,
          'quantity', oi.quantity,
          'line_total', oi.line_total,
          'note', oi.note,
          'options', COALESCE((
            SELECT jsonb_agg(oo.option_name)
            FROM public.order_item_options oo
            WHERE oo.order_item_id = oi.id
          ), '[]'::jsonb)
        ))
        FROM public.order_items oi
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_my_role() = 'admin'
    );
$$;

REVOKE ALL ON FUNCTION public.fn_order_detail(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(BIGINT) TO authenticated;

DROP FUNCTION IF EXISTS public.fn_get_orders_participant_meta(BIGINT[]);

CREATE FUNCTION public.fn_get_orders_participant_meta(p_order_ids BIGINT[])
RETURNS TABLE (
  order_id BIGINT,
  shop_name TEXT,
  shop_address TEXT,
  merchant_avatar_url TEXT,
  rider_name TEXT,
  rider_phone TEXT,
  rider_plate TEXT,
  rider_model TEXT,
  rider_avatar_url TEXT,
  rider_rating_avg NUMERIC,
  rider_rating_count INTEGER,
  customer_name TEXT,
  customer_avatar_url TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    o.id AS order_id,
    COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address) AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address) AS shop_address,
    COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')) AS merchant_avatar_url,
    ru.full_name AS rider_name,
    ru.phone AS rider_phone,
    rp.vehicle_plate AS rider_plate,
    rp.vehicle_model AS rider_model,
    ru.avatar_url AS rider_avatar_url,
    COALESCE(rp.rating_avg, 0)::NUMERIC AS rider_rating_avg,
    COALESCE(rp.rating_count, 0)::INTEGER AS rider_rating_count,
    COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri') AS customer_name,
    cu.avatar_url AS customer_avatar_url
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = ANY(COALESCE(p_order_ids, ARRAY[]::BIGINT[]))
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_is_admin()
    );
$$;

REVOKE ALL ON FUNCTION public.fn_get_orders_participant_meta(BIGINT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_orders_participant_meta(BIGINT[]) TO authenticated;
