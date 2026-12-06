-- =============================================================================
-- Migration: 20261126081500_restore_food_tiered_pricing_and_car_rate.sql
-- Founder Approved Rate Policy (Round 32):
--   1. Food Delivery (ส่งอาหาร):
--      - 0.00 - 1.00 km : 15 THB
--      - 1.01 - 1.50 km : 15 THB + 1 THB per 100m (1.1=16 .. 1.5=20)
--      - 1.51 - 2.50 km : 20 THB + 1 THB per 200m (1.7=21, 1.9=22, 2.1=23, 2.3=24, 2.5=25)
--      - 2.51 - 3.90 km : 25 THB (+1 THB/km over 2.9 km -> 25-26 THB)
--      - 3.91 - 5.80 km : 30 THB
--      - 5.81 - 10.80 km: 30 THB + 5 THB/km
--      - 10.81 - 15.80 km: 55 THB + 7 THB/km
--      - > 15.80 km     : 90 THB + 10 THB/km
--   2. Ride / Mart / Parcel (เรียกรถ, ฝากซื้อของ, ส่งพัสดุ):
--      - Bike: 20 THB (0-1.0 km) + 5 THB/km
--      - Car : 35 THB (0-1.0 km) + 10 THB/km (aligned from stale 15 THB/km)
--      - Overweight (> 20 kg): +5 THB/kg (ceil)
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
    (min_km = 1.5 AND max_km = 2.5 AND base_fare = 20) OR
    (min_km = 2.5 AND max_km = 3.9 AND base_fare = 25) OR
    (min_km = 3.9 AND max_km = 5.8 AND base_fare = 30) OR
    (min_km = 5.8 AND max_km = 10.8 AND base_fare = 30) OR
    (min_km = 10.8 AND max_km = 15.8 AND base_fare = 55) OR
    (min_km = 15.8 AND max_km IS NULL AND base_fare = 90)
  );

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
    ELSE
      fee := fee + extra_km * t.per_km_rate;
    END IF;
  END IF;

  RETURN TRUNC(fee)::INT;
END;
$function$;

UPDATE public.app_settings
SET value = (
      (value::jsonb)
      || '{"ride_bike_base_fare":20,"ride_bike_km_rate":5,"ride_car_base_fare":35,"ride_car_km_rate":10,"customer_fee_amount":2,"ride_platform_fee":2}'::jsonb
    )::text,
    updated_at = now()
WHERE key = 'platform_finance_settings_v1';
