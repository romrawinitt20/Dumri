-- Strict Least-Privilege Grants for Laundry SECURITY DEFINER RPCs
REVOKE ALL ON FUNCTION public.fn_credit_laundry_rider_wallet(bigint, bigint, text, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_laundry_platform_settings() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.fn_list_public_laundry_providers(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_list_public_laundry_providers(integer, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_check_laundromat_spot_lock(numeric, numeric, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_check_laundromat_spot_lock(numeric, numeric, bigint) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_sync_laundry_order_to_merchant_ledger(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sync_laundry_order_to_merchant_ledger(bigint) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_calc_food_delivery_fee(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_calc_food_delivery_fee(numeric) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_create_order(bigint, text, text, text, numeric, numeric, numeric, text, text, integer, integer, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_create_order(bigint, text, text, text, numeric, numeric, numeric, text, text, integer, integer, text, boolean, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_cancel_order(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_cancel_order(bigint, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_merchant_accept(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_merchant_accept(bigint) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_rider_accept_leg(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_rider_accept_leg(bigint, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_rider_leg1_pickup(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_rider_leg1_pickup(bigint, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_rider_leg1_dropoff(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_rider_leg1_dropoff(bigint, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_merchant_request_qr(bigint, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_merchant_request_qr(bigint, numeric, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_submit_payment_proof(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_submit_payment_proof(bigint, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_admin_list_pending_laundry_payments(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_pending_laundry_payments(integer) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_admin_verify_laundry_payment(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_verify_laundry_payment(bigint, boolean, text) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_merchant_stage(bigint, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_merchant_stage(bigint, text, text, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_laundry_rider_leg2_deliver(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_rider_leg2_deliver(bigint, text) TO authenticated;
