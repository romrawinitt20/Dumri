-- =============================================================================
-- Migration: 20261126090000_plan_a_smooth_food_delivery_tiers.sql
-- Founder Approved Plan A — Smooth Continuous 7-Tier Food Delivery Pricing:
--   1. 0.00 - 1.00 km  : 15 THB flat
--   2. 1.01 - 1.50 km  : 15 THB + 1 THB per 100m (1.1=16 .. 1.5=20)
--   3. 1.51 - 2.50 km  : 20 THB + 1 THB per 200m (1.7=21, 1.9=22, 2.1=23, 2.3=24, 2.5=25)
--   4. 2.51 - 5.00 km  : 25 THB + 1 THB per 500m (3.0=26, 3.5=27, 4.0=28, 4.5=29, 5.0=30)
--   5. 5.01 - 10.00 km : 30 THB + 5 THB/km (6.0=35, 7.0=40, 10.0=55)
--   6. 10.01 - 15.00 km: 55 THB + 7 THB/km (12.0=69, 15.0=90)
--   7. > 15.00 km      : 90 THB + 10 THB/km (16.0=100, 20.0=140)
-- =============================================================================

UPDATE public.pricing_tiers
SET is_active = false
WHERE version = 1;

UPDATE public.pricing_tiers
SET is_active = true
WHERE version = 1
  AND (
    (min_km = 0 AND max_km = 1 AND base_fare = 15) OR
    (min_km = 1 AND max_km = 1.5 AND base_fare = 15) OR
    (min_km = 1.5 AND max_km = 2.5 AND base_fare = 20)
  );

INSERT INTO public.pricing_tiers (version, min_km, max_km, base_fare, base_at_km, per_km_rate, is_active)
SELECT 1, 2.50, 5.00, 25.00, 2.50, 2.00, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.pricing_tiers WHERE version = 1 AND min_km = 2.50 AND max_km = 5.00
);
UPDATE public.pricing_tiers
SET base_fare = 25.00, base_at_km = 2.50, per_km_rate = 2.00, is_active = true
WHERE version = 1 AND min_km = 2.50 AND max_km = 5.00;

INSERT INTO public.pricing_tiers (version, min_km, max_km, base_fare, base_at_km, per_km_rate, is_active)
SELECT 1, 5.00, 10.00, 30.00, 5.00, 5.00, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.pricing_tiers WHERE version = 1 AND min_km = 5.00 AND max_km = 10.00
);
UPDATE public.pricing_tiers
SET base_fare = 30.00, base_at_km = 5.00, per_km_rate = 5.00, is_active = true
WHERE version = 1 AND min_km = 5.00 AND max_km = 10.00;

INSERT INTO public.pricing_tiers (version, min_km, max_km, base_fare, base_at_km, per_km_rate, is_active)
SELECT 1, 10.00, 15.00, 55.00, 10.00, 7.00, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.pricing_tiers WHERE version = 1 AND min_km = 10.00 AND max_km = 15.00
);
UPDATE public.pricing_tiers
SET base_fare = 55.00, base_at_km = 10.00, per_km_rate = 7.00, is_active = true
WHERE version = 1 AND min_km = 10.00 AND max_km = 15.00;

INSERT INTO public.pricing_tiers (version, min_km, max_km, base_fare, base_at_km, per_km_rate, is_active)
SELECT 1, 15.00, NULL, 90.00, 15.00, 10.00, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.pricing_tiers WHERE version = 1 AND min_km = 15.00 AND max_km IS NULL
);
UPDATE public.pricing_tiers
SET base_fare = 90.00, base_at_km = 15.00, per_km_rate = 10.00, is_active = true
WHERE version = 1 AND min_km = 15.00 AND max_km IS NULL;

CREATE OR REPLACE FUNCTION public.fn_delivery_fee(p_distance numeric, p_version integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  t           public.pricing_tiers%ROWTYPE;
  fee         NUMERIC;
  extra_km    NUMERIC;
  step_meters INTEGER;
BEGIN
  IF p_distance IS NULL OR p_distance < 0 THEN
    RAISE EXCEPTION 'ระยะทางไม่ถูกต้อง';
  END IF;

  SELECT * INTO t FROM public.pricing_tiers
  WHERE is_active = true
    AND version = p_version
    AND (max_km IS NULL OR p_distance <= max_km)
  ORDER BY min_km ASC
  LIMIT 1;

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
    ELSIF t.min_km = 2.50 AND t.max_km = 5.00 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 500.0)::INT;
      fee := fee + step_meters;
    ELSE
      fee := fee + extra_km * t.per_km_rate;
    END IF;
  END IF;

  RETURN TRUNC(fee)::INT;
END;
$function$;
