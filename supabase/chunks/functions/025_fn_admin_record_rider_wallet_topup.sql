CREATE OR REPLACE FUNCTION public.fn_admin_record_rider_wallet_topup(p_rider_id bigint, p_amount numeric, p_reference text, p_note text DEFAULT NULL::text)
 RETURNS TABLE(rider_id bigint, balance numeric, transaction_id bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_balance numeric(12,2);
  v_tx_id bigint;
  v_reference text := btrim(COALESCE(p_reference,''));
  v_note text := btrim(COALESCE(p_note,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_rider_id IS NULL OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000 THEN
    RAISE EXCEPTION 'ยอดเติมเงินต้องมากกว่า 0 และไม่เกิน 100000 บาท' USING ERRCODE = '22023';
  END IF;

  IF length(v_reference) < 3 OR length(v_reference) > 200 THEN
    RAISE EXCEPTION 'เลขอ้างอิงต้องมีความยาว 3 ถึง 200 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'หมายเหตุต้องไม่เกิน 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id
      AND u.role = 'rider'::public.user_role
  ) THEN
    RAISE EXCEPTION 'ไม่พบไรเดอร์';
  END IF;

  INSERT INTO public.rider_wallet_accounts(rider_id,balance)
  VALUES (p_rider_id,0)
  ON CONFLICT (rider_id) DO NOTHING;

  SELECT a.balance INTO v_balance
  FROM public.rider_wallet_accounts a
  WHERE a.rider_id = p_rider_id
  FOR UPDATE;

  UPDATE public.rider_wallet_accounts a
  SET balance = a.balance + ROUND(p_amount,2),
      updated_at = now()
  WHERE a.rider_id = p_rider_id
  RETURNING a.balance INTO v_balance;

  INSERT INTO public.rider_wallet_transactions(
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  )
  VALUES (
    p_rider_id, NULL, 'wallet_topup', ROUND(p_amount,2), v_balance,
    CASE WHEN v_note = '' THEN 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference
         ELSE 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference || ' | ' || v_note
    END,
    v_me, v_reference
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT p_rider_id, v_balance, v_tx_id;
END;
$function$
;
