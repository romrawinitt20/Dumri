CREATE OR REPLACE FUNCTION public.fn_reviews_list(p_target_type review_target, p_target_id bigint, p_limit integer DEFAULT 20)
 RETURNS TABLE(id bigint, rating smallint, comment text, tags text[], customer_name character varying, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    r.id,
    r.rating,
    r.comment,
    r.tags,
    'ลูกค้า Dumri'::varchar AS customer_name,
    r.created_at
  FROM public.reviews r
  WHERE r.target_type = p_target_type
    AND r.target_id = p_target_id
    AND r.is_hidden = false
  ORDER BY r.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
$function$
;
