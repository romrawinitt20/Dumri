-- Organic Mart places discovery strictly derived from real completed/active Mart orders (zero hardcoded mock markets)
CREATE OR REPLACE FUNCTION public.fn_get_popular_mart_places(
  p_limit integer DEFAULT 12
)
RETURNS TABLE(
  place_key text,
  name text,
  address text,
  lat numeric,
  lng numeric,
  order_count bigint,
  first_ordered_at timestamp with time zone,
  last_ordered_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH cleaned AS (
    SELECT
      o.placed_at,
      o.pickup_lat,
      o.pickup_lng,
      NULLIF(
        btrim(
          COALESCE(
            NULLIF(substring(o.pickup_address FROM '^บริการฝากซื้อของ \(([^)]+)\)'), ''),
            NULLIF(split_part(o.pickup_address, ' — ', 1), ''),
            o.pickup_address
          )
        ),
        ''
      ) AS clean_name,
      regexp_replace(
        btrim(
          COALESCE(
            NULLIF(split_part(o.pickup_address, ' — ', 2), ''),
            o.pickup_address
          )
        ),
        '\s*\(จุดสังเกต/แผง:.*\)$',
        ''
      ) AS clean_addr
    FROM public.orders o
    WHERE o.service_type = 'mart'
      AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      AND o.pickup_lat IS NOT NULL
      AND o.pickup_lng IS NOT NULL
      AND btrim(COALESCE(o.pickup_address, '')) <> ''
  )
  SELECT
    (
      lower(c.clean_name) || '|' ||
      round(c.pickup_lat::numeric, 3)::text || '|' ||
      round(c.pickup_lng::numeric, 3)::text
    ) AS place_key,
    MIN(c.clean_name) AS name,
    MAX(c.clean_addr) AS address,
    ROUND(AVG(c.pickup_lat)::numeric, 6) AS lat,
    ROUND(AVG(c.pickup_lng)::numeric, 6) AS lng,
    COUNT(*)::bigint AS order_count,
    MIN(c.placed_at) AS first_ordered_at,
    MAX(c.placed_at) AS last_ordered_at
  FROM cleaned c
  WHERE c.clean_name IS NOT NULL
  GROUP BY 1
  ORDER BY order_count DESC, first_ordered_at ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 12), 50));
$function$;

REVOKE ALL ON FUNCTION public.fn_get_popular_mart_places(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_get_popular_mart_places(integer) TO authenticated, anon;
