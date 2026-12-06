CREATE OR REPLACE FUNCTION public.fn_distance_km(a_lat numeric, a_lng numeric, b_lat numeric, b_lng numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT ROUND((6371 * acos(LEAST(1,
      cos(radians(a_lat)) * cos(radians(b_lat)) *
      cos(radians(b_lng) - radians(a_lng)) +
      sin(radians(a_lat)) * sin(radians(b_lat))
  )))::NUMERIC, 2);
$function$
;
