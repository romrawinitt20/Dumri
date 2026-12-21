-- Enrich fn_get_orders_participant_meta with shop_phone, shop_lat, shop_lng
-- so riders/customers see real shop names, phone numbers, and coordinates
-- without relaxing RLS on public.merchant_profiles.

DROP FUNCTION IF EXISTS public.fn_get_orders_participant_meta(bigint[]);

CREATE FUNCTION public.fn_get_orders_participant_meta(p_order_ids bigint[])
RETURNS TABLE(
  order_id bigint,
  shop_name text,
  shop_address text,
  shop_phone text,
  shop_lat numeric,
  shop_lng numeric,
  merchant_avatar_url text,
  rider_name text,
  rider_phone text,
  rider_plate text,
  rider_model text,
  rider_avatar_url text,
  rider_rating_avg numeric,
  rider_rating_count integer,
  customer_name text,
  customer_avatar_url text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    o.id AS order_id,
    COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address) AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address) AS shop_address,
    COALESCE(NULLIF(btrim(m.phone), ''), mu.phone) AS shop_phone,
    m.lat AS shop_lat,
    m.lng AS shop_lng,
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
$function$;

REVOKE ALL ON FUNCTION public.fn_get_orders_participant_meta(bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_orders_participant_meta(bigint[]) TO authenticated;
