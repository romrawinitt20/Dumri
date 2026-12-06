-- Migration: 20261123122000_founder_ride_fares_and_coin_cap.sql
-- Description: Persist Founder's base fare rules (Bike: 20 THB first 1 km, Car: 35 THB first 1 km)
--              and Dumri Coin total system supply cap (1,000,000 coins) in public.app_settings.

INSERT INTO public.app_settings (key, value)
VALUES
  (
    'platform_finance_settings_v1',
    '{"gp_percent":7,"gp_tier_1_max_orders":500,"gp_tier_1_percent":5,"gp_tier_2_max_orders":1000,"gp_tier_2_percent":7,"gp_tier_3_percent":10,"customer_fee_enabled":true,"customer_fee_type":"flat","customer_fee_amount":2,"merchant_fee_enabled":true,"merchant_fee_type":"tiered","merchant_flat_fee":5,"merchant_tier_1_max":200,"merchant_tier_1_fee":2,"merchant_tier_2_max":500,"merchant_tier_2_fee":5,"merchant_tier_3_fee":7,"delivery_fee_payer":"customer","ride_fee_enabled":true,"ride_platform_fee":2,"ride_bike_base_fare":20,"ride_bike_km_rate":5,"ride_car_base_fare":35,"ride_car_km_rate":10,"driver_credit_limit":100,"updated_by":"Super Admin"}'
  ),
  ('dumri_coin_max_supply', '1000000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
