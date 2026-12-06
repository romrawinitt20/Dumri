CREATE OR REPLACE FUNCTION public.fn_platform_fee(p_subtotal numeric)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE v_fee INT;
BEGIN
  SELECT fee_amount INTO v_fee FROM platform_fee_rules
  WHERE is_active AND p_subtotal >= min_subtotal
    AND (max_subtotal IS NULL OR p_subtotal <= max_subtotal)
  ORDER BY min_subtotal DESC LIMIT 1;
  RETURN COALESCE(v_fee, 0);
END;
$function$
;
