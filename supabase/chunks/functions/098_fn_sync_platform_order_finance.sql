CREATE OR REPLACE FUNCTION public.fn_sync_platform_order_finance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old_wallet numeric(12,2) := 0;
  v_old_tax numeric(12,2) := 0;
  v_old_pending numeric(12,2) := 0;
  v_old_gp numeric(12,2) := 0;
  v_desired_gp numeric(12,2) := 0;
  v_desired_wallet numeric(12,2) := 0;
  v_desired_tax numeric(12,2) := 0;
  v_desired_pending numeric(12,2) := 0;
  v_tax_percent numeric(5,2);
  v_wallet_delta numeric(12,2);
  v_tax_delta numeric(12,2);
  v_pending_delta numeric(12,2);
  v_entry_type text;
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND NEW.payment_status = 'paid'::public.payment_status
     AND NEW.gp_excluded = false THEN
    v_desired_gp := GREATEST(ROUND(COALESCE(NEW.gp_amount, 0), 2), 0);
  END IF;

  SELECT tax_reserve_percent INTO v_tax_percent
  FROM public.platform_finance_settings WHERE id = 1;

  IF v_tax_percent IS NULL THEN
    v_desired_pending := v_desired_gp;
  ELSE
    v_desired_tax := ROUND(v_desired_gp * v_tax_percent / 100, 2);
    v_desired_wallet := v_desired_gp - v_desired_tax;
  END IF;

  INSERT INTO public.platform_order_financials(order_id)
  VALUES (NEW.id)
  ON CONFLICT (order_id) DO NOTHING;

  SELECT gp_recorded, wallet_recorded, tax_reserve_recorded, unallocated_recorded
    INTO v_old_gp, v_old_wallet, v_old_tax, v_old_pending
  FROM public.platform_order_financials
  WHERE order_id = NEW.id
  FOR UPDATE;

  v_wallet_delta := v_desired_wallet - v_old_wallet;
  v_tax_delta := v_desired_tax - v_old_tax;
  v_pending_delta := v_desired_pending - v_old_pending;

  v_entry_type := CASE
    WHEN v_desired_gp < v_old_gp THEN 'gp_reversal'
    WHEN v_old_gp = 0 THEN 'gp_allocation'
    ELSE 'allocation_adjustment'
  END;

  IF v_wallet_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'platform_wallet', v_entry_type, v_wallet_delta,
      CASE WHEN v_wallet_delta < 0 THEN 'ปรับลด/กลับรายการ GP ของออเดอร์' ELSE 'จัดสรร GP เข้าเงินบริษัท' END);
  END IF;

  IF v_tax_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'tax_reserve', v_entry_type, v_tax_delta,
      CASE WHEN v_tax_delta < 0 THEN 'ปรับลดเงินสำรองภาษีของออเดอร์' ELSE 'จัดสรรเงินสำรองภาษีจาก GP' END);
  END IF;

  IF v_pending_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'gp_pending_allocation', v_entry_type, v_pending_delta,
      CASE WHEN v_pending_delta < 0 THEN 'ปรับลด GP ที่รอจัดสรร' ELSE 'พัก GP ไว้รอตั้งค่าสำรองภาษี' END);
  END IF;

  UPDATE public.platform_order_financials
  SET gp_recorded = v_desired_gp,
      wallet_recorded = v_desired_wallet,
      tax_reserve_recorded = v_desired_tax,
      unallocated_recorded = v_desired_pending,
      last_synced_at = now()
  WHERE order_id = NEW.id;

  RETURN NEW;
END;
$function$
;
