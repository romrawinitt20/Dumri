CREATE OR REPLACE FUNCTION public.fn_resync_platform_finance_on_tax_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_reprocessed integer := 0;
  v_actor_id bigint;
BEGIN
  IF NEW.tax_reserve_percent IS DISTINCT FROM OLD.tax_reserve_percent THEN
    UPDATE public.orders
       SET gp_amount = gp_amount
     WHERE status = 'delivered'::public.order_status
       AND payment_status = 'paid'::public.payment_status;
    GET DIAGNOSTICS v_reprocessed = ROW_COUNT;
    v_actor_id := public.fn_my_user_id();
    INSERT INTO public.platform_finance_setting_changes(
      old_tax_reserve_percent, new_tax_reserve_percent,
      qualifying_orders_reprocessed, changed_by, note
    )
    VALUES (
      OLD.tax_reserve_percent, NEW.tax_reserve_percent,
      v_reprocessed, v_actor_id,
      'Tax reserve percentage changed; qualifying paid orders were reallocated.'
    );
  END IF;
  RETURN NEW;
END;
$function$
;
