-- ============================================================================
-- DUMRI Play Store Launch — Founder-Approved Mock Data Cleanup Script
-- Run directly in Supabase Dashboard -> SQL Editor (Project: yenzejmpdxbocgqpvogu)
-- Safety Guarantee: Strictly preserves Super Admin id = 1 (Romrawin Itthiyaphirom)
--                   and all system config/tariff/zone/policy tables 100%.
-- ============================================================================

BEGIN;

-- 0. Safety Gate: Abort immediately if Super Admin id = 1 is missing
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = 1 AND role = 'admin' AND email = 'romrawin.itt20@gmail.com'
  ) THEN
    RAISE EXCEPTION 'SAFETY ABORT: Super Admin id = 1 not found!';
  END IF;
END;
$$;

-- 1. Delete financial & order child rows belonging to mock users (2, 3, 4, 11)
DELETE FROM public.platform_financial_ledger
WHERE order_id IN (
  SELECT id FROM public.orders
  WHERE customer_id IN (2, 3, 4, 11) OR merchant_id IN (2, 3, 4, 11) OR rider_id IN (2, 3, 4, 11)
);

DELETE FROM public.platform_order_financials
WHERE order_id IN (
  SELECT id FROM public.orders
  WHERE customer_id IN (2, 3, 4, 11) OR merchant_id IN (2, 3, 4, 11) OR rider_id IN (2, 3, 4, 11)
);

DELETE FROM public.order_status_history
WHERE order_id IN (
  SELECT id FROM public.orders
  WHERE customer_id IN (2, 3, 4, 11) OR merchant_id IN (2, 3, 4, 11) OR rider_id IN (2, 3, 4, 11)
);

DELETE FROM public.order_item_options
WHERE order_item_id IN (
  SELECT oi.id FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE o.customer_id IN (2, 3, 4, 11) OR o.merchant_id IN (2, 3, 4, 11) OR o.rider_id IN (2, 3, 4, 11)
);

DELETE FROM public.order_items
WHERE order_id IN (
  SELECT id FROM public.orders
  WHERE customer_id IN (2, 3, 4, 11) OR merchant_id IN (2, 3, 4, 11) OR rider_id IN (2, 3, 4, 11)
);

DELETE FROM public.payments
WHERE order_id IN (
  SELECT id FROM public.orders
  WHERE customer_id IN (2, 3, 4, 11) OR merchant_id IN (2, 3, 4, 11) OR rider_id IN (2, 3, 4, 11)
);

DELETE FROM public.orders
WHERE customer_id IN (2, 3, 4, 11) OR merchant_id IN (2, 3, 4, 11) OR rider_id IN (2, 3, 4, 11);

-- 2. Delete mock merchant, rider, and customer profiles + child data
DELETE FROM public.merchant_pos_webhook_logs WHERE merchant_id IN (2, 3, 4, 11);
DELETE FROM public.merchant_pos_integrations WHERE merchant_id IN (2, 3, 4, 11);
DELETE FROM public.merchant_print_jobs WHERE merchant_id IN (2, 3, 4, 11);
DELETE FROM public.merchant_printer_configs WHERE merchant_id IN (2, 3, 4, 11);
DELETE FROM public.menu_items WHERE merchant_id IN (2, 3, 4, 11);
DELETE FROM public.menu_categories WHERE merchant_id IN (2, 3, 4, 11);
DELETE FROM public.merchant_hours WHERE merchant_id IN (2, 3, 4, 11);
DELETE FROM public.addresses WHERE user_id IN (2, 3, 4, 11);
DELETE FROM public.notifications WHERE user_id IN (2, 3, 4, 11);
DELETE FROM public.rider_wallet_transactions WHERE rider_id IN (2, 3, 4, 11);
DELETE FROM public.rider_wallet_accounts WHERE rider_id IN (2, 3, 4, 11);
DELETE FROM public.merchant_profiles WHERE user_id IN (2, 3, 4, 11);
DELETE FROM public.rider_profiles WHERE user_id IN (2, 3, 4, 11);
DELETE FROM public.customer_profiles WHERE user_id IN (2, 3, 4, 11);
DELETE FROM public.auth_login_attempts
WHERE identifier IN (
  '0898765432', '0812345678', '0855555555',
  'merchant@dumri.app', 'rider@dumri.app', 'customer@dumri.app'
);

-- 3. Delete legacy HQ tasks & escalations referencing mock merchant/rider/customer
DELETE FROM public.hq_tasks t
WHERE to_jsonb(t)::text ~* '(ข้าวมันไก่|สมชาย|กิตติพงษ์|สมเกียรติ|DUMRI-2570|DUMRI-20261127)';

DELETE FROM public.hq_ceo_escalations e
WHERE to_jsonb(e)::text ~* '(ข้าวมันไก่|สมชาย|กิตติพงษ์|สมเกียรติ|DUMRI-2570|DUMRI-20261127)';

-- 4. Delete mock users in public.users (STRICTLY id IN (2, 3, 4, 11), NEVER id = 1)
DELETE FROM public.users WHERE id IN (2, 3, 4, 11) AND id <> 1;

-- 5. Delete mock Supabase Auth identities (STRICTLY 0002..0004, NEVER 0001)
DELETE FROM auth.users
WHERE id IN (
  '00000000-0000-0000-0000-000000000002'::uuid,
  '00000000-0000-0000-0000-000000000003'::uuid,
  '00000000-0000-0000-0000-000000000004'::uuid
)
AND email IN ('merchant@dumri.app', 'rider@dumri.app', 'customer@dumri.app');

COMMIT;

-- 6. Verification Query (Expected: total_users = 1, total_auth_users = 1, all mock counts = 0)
SELECT
  (SELECT count(*) FROM public.users) AS total_users,
  (SELECT jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'email', email, 'role', role)) FROM public.users) AS remaining_users,
  (SELECT count(*) FROM auth.users) AS total_auth_users,
  (SELECT count(*) FROM public.orders) AS total_orders,
  (SELECT count(*) FROM public.merchant_profiles) AS total_merchants,
  (SELECT count(*) FROM public.rider_profiles) AS total_riders,
  (SELECT count(*) FROM public.menu_items) AS total_menus,
  (SELECT count(*) FROM public.hq_tasks t WHERE to_jsonb(t)::text ~* '(ข้าวมันไก่|สมชาย|กิตติพงษ์|สมเกียรติ|DUMRI-2570|DUMRI-20261127)') AS remaining_mock_hq_tasks;
