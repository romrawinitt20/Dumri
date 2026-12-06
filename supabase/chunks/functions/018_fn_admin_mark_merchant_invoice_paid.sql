CREATE OR REPLACE FUNCTION public.fn_admin_mark_merchant_invoice_paid(p_invoice_id bigint, p_payout_reference text, p_note text DEFAULT NULL::text)
 RETURNS merchant_invoices
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role;
  v_invoice public.merchant_invoices%ROWTYPE;
BEGIN
  SELECT public.fn_my_role() INTO v_role;
  IF v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_invoice_id IS NULL OR NULLIF(btrim(p_payout_reference), '') IS NULL THEN
    RAISE EXCEPTION 'invoice id and payout reference are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invoice
  FROM public.merchant_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_invoice.status = 'paid' THEN
    RAISE EXCEPTION 'invoice already marked paid' USING ERRCODE = '55000';
  END IF;

  IF v_invoice.total_orders <= 0 THEN
    RAISE EXCEPTION 'cannot pay an empty invoice' USING ERRCODE = '22023';
  END IF;

  UPDATE public.merchant_invoices
  SET status = 'paid',
      paid_at = now(),
      payout_reference = btrim(p_payout_reference),
      payout_note = NULLIF(btrim(p_note), ''),
      updated_at = now()
  WHERE id = p_invoice_id
  RETURNING * INTO v_invoice;

  RETURN v_invoice;
END;
$function$
;
