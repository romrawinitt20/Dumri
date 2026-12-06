CREATE OR REPLACE FUNCTION public.fn_list_shops(p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric)
 RETURNS TABLE(user_id bigint, shop_name character varying, shop_slug character varying, category character varying, cover_url text, is_open boolean, prep_time_min integer, rating_avg numeric, rating_count integer, distance_km numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT * FROM (
    SELECT m.user_id, m.shop_name, m.shop_slug, m.category,
           m.cover_url, m.is_open, m.prep_time_min,
           m.rating_avg, m.rating_count,
           CASE WHEN p_lat IS NULL OR p_lng IS NULL THEN NULL
                ELSE fn_distance_km(p_lat, p_lng, m.lat, m.lng) END AS distance_km
    FROM merchant_profiles m
    WHERE m.is_verified = true
  ) q
  ORDER BY q.is_open DESC, q.distance_km ASC NULLS LAST, q.rating_avg DESC;
$function$
;
