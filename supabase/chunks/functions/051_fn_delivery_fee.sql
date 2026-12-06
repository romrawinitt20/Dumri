CREATE OR REPLACE FUNCTION public.fn_delivery_fee(p_distance numeric, p_version integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  t   pricing_tiers%ROWTYPE;
  fee NUMERIC;
  extra_km NUMERIC;
  step_meters INTEGER;
BEGIN
  IF p_distance IS NULL OR p_distance < 0 THEN
    RAISE EXCEPTION 'ระยะทางไม่ถูกต้อง';
  END IF;

  SELECT * INTO t FROM pricing_tiers
  WHERE is_active AND version = p_version
    AND (max_km IS NULL OR p_distance <= max_km)
  ORDER BY min_km ASC LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบเรทค่าส่งสำหรับระยะ % กม.', p_distance;
  END IF;

  fee := t.base_fare;
  IF t.base_at_km IS NOT NULL THEN
    extra_km := GREATEST(p_distance - t.base_at_km, 0);
    IF t.min_km = 1.00 AND t.max_km = 1.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 100.0)::INT;
      fee := fee + step_meters;
    ELSIF t.min_km = 1.50 AND t.max_km = 2.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 200.0)::INT;
      fee := fee + step_meters;
    ELSE
      fee := fee + extra_km * t.per_km_rate;
    END IF;
  END IF;

  RETURN TRUNC(fee)::INT;
END;
$function$
;
