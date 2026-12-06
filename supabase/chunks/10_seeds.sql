
INSERT INTO public.zones (id, name, is_active)
VALUES 
  (1, 'โซนหลัก', true),
  (2, 'ท่าคันโท', true),
  (3, 'ศรีธาตุ', true)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_active = EXCLUDED.is_active;

INSERT INTO public.gp_tiers (id, name, min_monthly_orders, gp_percent, is_active)
VALUES 
  (4, 'ร้านใหม่', 0, 5, true),
  (5, 'ร้านทั่วไป', 500, 7, true),
  (6, 'ร้านยอดนิยม', 1000, 10, true)
ON CONFLICT (id) DO UPDATE SET min_monthly_orders = EXCLUDED.min_monthly_orders, gp_percent = EXCLUDED.gp_percent, is_active = EXCLUDED.is_active;

INSERT INTO public.pricing_tiers (id, version, min_km, max_km, base_fare, base_at_km, per_km_rate, is_active)
VALUES 
  (182, 1, 0, 1.0, 15, null, 0, true),
  (188, 1, 1.0, 1.5, 15, 1.0, 10, true),
  (189, 1, 1.5, 2.5, 20, 1.5, 5, true),
  (183, 1, 2.5, 3.9, 25, 2.9, 1, true),
  (184, 1, 3.9, 5.8, 30, null, 0, true),
  (185, 1, 5.8, 10.8, 30, 5.8, 5, true),
  (186, 1, 10.8, 15.8, 55, 10.8, 7, true),
  (187, 1, 15.8, null, 90, 15.8, 10, true)
ON CONFLICT (id) DO UPDATE SET 
  version = EXCLUDED.version, 
  min_km = EXCLUDED.min_km, 
  max_km = EXCLUDED.max_km, 
  base_fare = EXCLUDED.base_fare, 
  base_at_km = EXCLUDED.base_at_km, 
  per_km_rate = EXCLUDED.per_km_rate, 
  is_active = EXCLUDED.is_active;

INSERT INTO public.platform_fee_rules (id, min_subtotal, max_subtotal, fee_amount, is_active)
VALUES 
  (1, 0, 199.99, 2, true),
  (3, 200, 499.99, 5, true),
  (2, 500, null, 7, true)
ON CONFLICT (id) DO UPDATE SET 
  min_subtotal = EXCLUDED.min_subtotal, 
  max_subtotal = EXCLUDED.max_subtotal, 
  fee_amount = EXCLUDED.fee_amount, 
  is_active = EXCLUDED.is_active;

INSERT INTO public.platform_finance_settings (id, tax_reserve_percent)
VALUES (1, 7)
ON CONFLICT (id) DO UPDATE SET tax_reserve_percent = EXCLUDED.tax_reserve_percent;

INSERT INTO public.app_settings (key, value)
VALUES
  (
    'platform_finance_settings_v1',
    '{"gp_percent":7,"gp_tier_1_max_orders":500,"gp_tier_1_percent":5,"gp_tier_2_max_orders":1000,"gp_tier_2_percent":7,"gp_tier_3_percent":10,"customer_fee_enabled":true,"customer_fee_type":"flat","customer_fee_amount":2,"merchant_fee_enabled":true,"merchant_fee_type":"tiered","merchant_flat_fee":5,"merchant_tier_1_max":200,"merchant_tier_1_fee":2,"merchant_tier_2_max":500,"merchant_tier_2_fee":5,"merchant_tier_3_fee":7,"delivery_fee_payer":"customer","ride_fee_enabled":true,"ride_platform_fee":2,"ride_bike_base_fare":20,"ride_bike_km_rate":5,"ride_car_base_fare":35,"ride_car_km_rate":10,"driver_credit_limit":100,"updated_by":"Super Admin"}'
  ),
  ('dumri_coin_max_supply', '1000000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

SELECT setval('public.zones_id_seq', (SELECT COALESCE(MAX(id), 1) FROM public.zones));
SELECT setval('public.gp_tiers_id_seq', (SELECT COALESCE(MAX(id), 1) FROM public.gp_tiers));
SELECT setval('public.pricing_tiers_id_seq', (SELECT COALESCE(MAX(id), 1) FROM public.pricing_tiers));
SELECT setval('public.platform_fee_rules_id_seq', (SELECT COALESCE(MAX(id), 1) FROM public.platform_fee_rules));
