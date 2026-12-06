CREATE OR REPLACE FUNCTION public.fn_admin_generate_merchant_invoices(p_period_start date, p_period_end date)
 RETURNS TABLE(invoice_id bigint, merchant_id bigint, total_orders integer, total_sales numeric, gp_amount numeric, merchant_payout numeric, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role;
BEGIN
  SELECT public.fn_my_role() INTO v_role;
  IF v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'invalid invoice period' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.merchant_invoices (
    merchant_id, period_start, period_end, total_orders, total_sales,
    gp_amount, merchant_payout, status
  )
  SELECT o.merchant_id, p_period_start, p_period_end, 0, 0, 0, 0, 'unpaid'
  FROM public.orders o
  WHERE o.status = 'delivered'::public.order_status
    AND o.payment_status = 'paid'::public.payment_status
    AND o.gp_excluded = false
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
    AND NOT EXISTS (
      SELECT 1 FROM public.merchant_invoice_orders mio WHERE mio.order_id = o.id
    )
  GROUP BY o.merchant_id
  ON CONFLICT (merchant_id, period_start, period_end) DO NOTHING;

  INSERT INTO public.merchant_invoice_orders (
    invoice_id, order_id, merchant_id, order_subtotal, gp_percent,
    gp_amount, merchant_payout, delivered_at
  )
  SELECT mi.id, o.id, o.merchant_id, GREATEST(o.subtotal,0),
         GREATEST(o.gp_percent,0), GREATEST(o.gp_amount,0),
         GREATEST(o.merchant_payout,0), o.delivered_at
  FROM public.orders o
  JOIN public.merchant_invoices mi
    ON mi.merchant_id = o.merchant_id
   AND mi.period_start = p_period_start
   AND mi.period_end = p_period_end
   AND mi.status <> 'paid'
  WHERE o.status = 'delivered'::public.order_status
    AND o.payment_status = 'paid'::public.payment_status
    AND o.gp_excluded = false
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
    AND NOT EXISTS (
      SELECT 1 FROM public.merchant_invoice_orders mio WHERE mio.order_id = o.id
    )
  ON CONFLICT (order_id) DO NOTHING;

  UPDATE public.merchant_invoices mi
  SET total_orders = totals.total_orders,
      total_sales = totals.total_sales,
      gp_amount = totals.gp_amount,
      merchant_payout = totals.merchant_payout,
      updated_at = now()
  FROM (
    SELECT mio.invoice_id,
           count(*)::integer AS total_orders,
           COALESCE(sum(mio.order_subtotal),0)::numeric(12,2) AS total_sales,
           COALESCE(sum(mio.gp_amount),0)::numeric(12,2) AS gp_amount,
           COALESCE(sum(mio.merchant_payout),0)::numeric(12,2) AS merchant_payout
    FROM public.merchant_invoice_orders mio
    JOIN public.merchant_invoices mi2 ON mi2.id = mio.invoice_id
    WHERE mi2.period_start = p_period_start AND mi2.period_end = p_period_end
    GROUP BY mio.invoice_id
  ) totals
  WHERE mi.id = totals.invoice_id AND mi.status <> 'paid';

  RETURN QUERY
  SELECT mi.id, mi.merchant_id, mi.total_orders, mi.total_sales,
         mi.gp_amount, mi.merchant_payout, mi.status::text
  FROM public.merchant_invoices mi
  WHERE mi.period_start = p_period_start AND mi.period_end = p_period_end
  ORDER BY mi.merchant_id;
END;
$function$
;
