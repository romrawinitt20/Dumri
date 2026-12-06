CREATE OR REPLACE FUNCTION public.fn_quote_order(p_merchant_id bigint, p_address_id bigint, p_items jsonb)
 RETURNS TABLE(distance_km numeric, subtotal numeric, delivery_fee integer, platform_fee integer, total_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cust BIGINT := fn_uid();
  m merchant_profiles%ROWTYPE; a addresses%ROWTYPE;
  d NUMERIC; s NUMERIC; f INT; p INT;
BEGIN
  IF v_cust IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อน'; END IF;

  SELECT * INTO m FROM merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบร้านค้า'; END IF;

  SELECT * INTO a FROM addresses
   WHERE id = p_address_id AND user_id = v_cust;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่ง'; END IF;

  d := fn_distance_km(m.lat, m.lng, a.lat, a.lng);
  f := fn_delivery_fee(d, COALESCE(
        (SELECT value::INT FROM app_settings WHERE key='pricing_version'), 1));
  s := fn_calc_subtotal(p_merchant_id, p_items);
  p := fn_platform_fee(s);

  RETURN QUERY SELECT d, s, f, p, ROUND(s + f + p, 2);
END;
$function$
;
